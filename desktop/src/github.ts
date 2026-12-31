import { isTauri } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

const API = "https://api.github.com";
const DEVICE_CODE_URL = "https://github.com/login/device/code";
const ACCESS_TOKEN_URL = "https://github.com/login/oauth/access_token";
const API_VERSION = "2022-11-28";
const request: typeof fetch = isTauri() ? tauriFetch as typeof fetch : fetch;

export interface DevicePrompt { code: string; verificationUrl: string; expiresIn: number }
export interface WorkflowInputs {
  platform: "windows-latest" | "windows-11-arm"; url: string; name: string; icon: string;
  width: string; height: string; min_width: string; min_height: string; app_version: string;
  fullscreen: boolean; new_window: boolean;
}
export interface WorkflowRun {
  id: number; html_url: string; status: string; conclusion: string | null; created_at: string; actor: { login: string };
}
export interface WorkflowJob { name: string; status: string; conclusion: string | null }
export interface Artifact { id: number; name: string; expired: boolean; archive_download_url: string }

function authHeaders(token: string): HeadersInit {
  return { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": API_VERSION };
}

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.message ?? `GitHub meldet HTTP ${response.status}.`);
  return body as T;
}

function wait(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Abgebrochen", "AbortError"));
    const timer = window.setTimeout(resolve, milliseconds);
    signal?.addEventListener("abort", () => { window.clearTimeout(timer); reject(new DOMException("Abgebrochen", "AbortError")); }, { once: true });
  });
}

export async function beginDeviceLogin(clientId: string, onPrompt: (prompt: DevicePrompt) => void, signal: AbortSignal): Promise<{ token: string; login: string }> {
  const code = await json<{ device_code: string; user_code: string; verification_uri: string; expires_in: number; interval: number }>(await request(DEVICE_CODE_URL, {
    method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, scope: "repo workflow" }), signal,
  }));
  onPrompt({ code: code.user_code, verificationUrl: code.verification_uri, expiresIn: code.expires_in });
  const deadline = Date.now() + code.expires_in * 1000;
  let interval = code.interval * 1000;
  while (Date.now() < deadline) {
    await wait(interval, signal);
    const result = await (await request(ACCESS_TOKEN_URL, {
      method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: clientId, device_code: code.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }), signal,
    })).json();
    if (result.access_token) {
      const user = await json<{ login: string }>(await request(`${API}/user`, { headers: authHeaders(result.access_token), signal }));
      return { token: result.access_token as string, login: user.login };
    }
    if (result.error === "slow_down") interval += 5000;
    else if (result.error === "access_denied") throw new Error("GitHub-Anmeldung wurde abgelehnt.");
    else if (result.error !== "authorization_pending") throw new Error(result.error_description ?? "GitHub-Anmeldung fehlgeschlagen.");
  }
  throw new Error("Der Gerätecode ist abgelaufen. Bitte starte die Anmeldung erneut.");
}

export async function getRepository(token: string, fullName: string): Promise<{ default_branch: string }> {
  return json(await request(`${API}/repos/${fullName}`, { headers: authHeaders(token) }));
}

export async function dispatchBuild(token: string, fullName: string, ref: string, inputs: WorkflowInputs): Promise<void> {
  const response = await request(`${API}/repos/${fullName}/actions/workflows/pake-cli.yaml/dispatches`, {
    method: "POST", headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ ref, inputs: { ...inputs, hide_title_bar: false, multi_arch: false, targets: "deb" } }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message ?? `Workflow konnte nicht gestartet werden (HTTP ${response.status}).`);
  }
}

export async function findDispatchedRun(token: string, fullName: string, login: string, dispatchedAt: number): Promise<WorkflowRun> {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const result = await json<{ workflow_runs: WorkflowRun[] }>(await request(`${API}/repos/${fullName}/actions/workflows/pake-cli.yaml/runs?event=workflow_dispatch&per_page=20`, { headers: authHeaders(token) }));
    const run = result.workflow_runs.find((entry) => entry.actor.login === login && Date.parse(entry.created_at) >= dispatchedAt - 15_000);
    if (run) return run;
    await wait(4000);
  }
  throw new Error("Der Build wurde gestartet, aber GitHub hat den Lauf nicht rechtzeitig angezeigt.");
}

export async function getRun(token: string, fullName: string, runId: number): Promise<WorkflowRun> {
  return json(await request(`${API}/repos/${fullName}/actions/runs/${runId}`, { headers: authHeaders(token) }));
}

export async function getJobs(token: string, fullName: string, runId: number): Promise<WorkflowJob[]> {
  const result = await json<{ jobs: WorkflowJob[] }>(await request(`${API}/repos/${fullName}/actions/runs/${runId}/jobs?per_page=100`, { headers: authHeaders(token) }));
  return result.jobs;
}

export async function cancelRun(token: string, fullName: string, runId: number): Promise<void> {
  const response = await request(`${API}/repos/${fullName}/actions/runs/${runId}/cancel`, { method: "POST", headers: authHeaders(token) });
  if (!response.ok && response.status !== 409) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message ?? `Build konnte nicht abgebrochen werden (HTTP ${response.status}).`);
  }
}

export async function getArtifact(token: string, fullName: string, runId: number, appName: string, arm64: boolean): Promise<Artifact> {
  const result = await json<{ artifacts: Artifact[] }>(await request(`${API}/repos/${fullName}/actions/runs/${runId}/artifacts`, { headers: authHeaders(token) }));
  const expected = `${appName}-Windows${arm64 ? "-arm64" : ""}`;
  const artifact = result.artifacts.find((entry) => entry.name === expected && !entry.expired);
  if (!artifact) throw new Error(`Das Artefakt „${expected}“ wurde nicht gefunden oder ist abgelaufen.`);
  return artifact;
}

export async function saveMsi(token: string, artifact: Artifact, appName: string): Promise<boolean> {
  const response = await request(artifact.archive_download_url, { headers: authHeaders(token) });
  if (!response.ok) throw new Error(`Artefakt-Download fehlgeschlagen (HTTP ${response.status}).`);
  const archive = new Uint8Array(await response.arrayBuffer());
  const { unzipSync } = await import("fflate");
  const files = unzipSync(archive);
  const msi = Object.entries(files).find(([name]) => name.toLowerCase().endsWith(".msi"));
  if (!msi) throw new Error("Im GitHub-Artefakt wurde keine MSI-Datei gefunden.");
  const safeName = appName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-");
  const [{ save }, { writeFile }] = await Promise.all([import("@tauri-apps/plugin-dialog"), import("@tauri-apps/plugin-fs")]);
  const path = await save({ defaultPath: `${safeName}.msi`, filters: [{ name: "Windows Installer", extensions: ["msi"] }] });
  if (!path) return false;
  await writeFile(path, msi[1]);
  return true;
}