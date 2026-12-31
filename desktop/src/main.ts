import { createIcons, Github, ArrowUpRight, Check, CircleAlert, Download, LoaderCircle, LogOut, X } from "lucide";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  beginDeviceLogin,
  cancelRun,
  dispatchBuild,
  findDispatchedRun,
  getArtifact,
  getJobs,
  getRepository,
  getRun,
  saveMsi,
  type WorkflowInputs,
  type WorkflowJob,
  type WorkflowRun,
} from "./github";
import "@fontsource/dm-mono/400.css";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/manrope/500.css";
import "@fontsource/manrope/600.css";
import "@fontsource/manrope/700.css";
import "@fontsource/manrope/800.css";
import "./style.css";

interface AppState {
  token: string | null;
  login: string | null;
  run: WorkflowRun | null;
  busy: boolean;
  loginAbort: AbortController | null;
}

const state: AppState = { token: null, login: null, run: null, busy: false, loginAbort: null };
const app = document.querySelector<HTMLDivElement>("#app")!;
const storedClientId = localStorage.getItem("pake-actions-client-id") ?? "";
const storedRepository = localStorage.getItem("pake-actions-repository") ?? "jahdaganj86-rgb/PakeGUI";

app.innerHTML = `
  <header class="topbar">
    <a class="brand" href="#" aria-label="Pake Actions Startseite"><span class="brand-mark">P</span><span>PAKE <b>ACTIONS</b></span></a>
    <div class="account" id="account"></div>
  </header>
  <main>
    <section class="intro">
      <div><p class="eyebrow"><span></span> WINDOWS BUILD SERVICE</p><h1>Deine Website.<br /><em>Als Desktop-App.</em></h1><p class="lede">Konfiguration eingeben, Build starten, Installer laden. Der Build läuft sicher in GitHub Actions.</p></div>
      <div class="build-stamp" aria-hidden="true"><span>BUILD</span><strong>WIN</strong><span>01 / CLOUD</span></div>
    </section>
    <div class="workspace">
      <section class="form-panel">
        <div class="section-heading"><div class="step-number">01</div><div><h2>App konfigurieren</h2><p>Windows Installer erstellen</p></div></div>
        <form id="build-form">
          <label class="field field-wide"><span>Website-Adresse <i>ERFORDERLICH</i></span><input name="url" type="url" placeholder="https://example.com" required /></label>
          <div class="field-row"><label class="field"><span>App-Name <i>ERFORDERLICH</i></span><input name="name" type="text" placeholder="My App" maxlength="64" required /></label><label class="field"><span>Windows-Ziel</span><select name="platform"><option value="windows-latest">Windows x64</option><option value="windows-11-arm">Windows ARM64</option></select></label></div>
          <label class="field field-wide"><span>Icon-URL <i>OPTIONAL</i></span><input name="icon" type="url" placeholder="Automatisch von der Website laden" /></label>
          <div class="field-row dimensions"><label class="field"><span>Fensterbreite</span><div class="input-unit"><input name="width" type="number" min="320" max="10000" value="1200" /><b>PX</b></div></label><label class="field"><span>Fensterhöhe</span><div class="input-unit"><input name="height" type="number" min="240" max="10000" value="780" /><b>PX</b></div></label><label class="field"><span>Min. Breite</span><div class="input-unit"><input name="min_width" type="number" min="240" max="10000" placeholder="–" /><b>PX</b></div></label><label class="field"><span>Min. Höhe</span><div class="input-unit"><input name="min_height" type="number" min="180" max="10000" placeholder="–" /><b>PX</b></div></label></div>
          <div class="field-row lower-fields"><label class="field"><span>App-Version</span><input name="app_version" type="text" value="1.0.0" pattern="[0-9]+\\.[0-9]+\\.[0-9]+" /></label><div class="toggle-stack"><label class="toggle"><input name="fullscreen" type="checkbox" /><span class="switch"></span><span>Im Vollbild starten</span></label><label class="toggle"><input name="new_window" type="checkbox" /><span class="switch"></span><span>Pop-up-Fenster erlauben</span></label></div></div>
          <button class="run-button" type="submit" id="run-button" disabled><span>Build starten</span><i data-lucide="arrow-up-right"></i></button>
          <p class="form-footnote">Anmeldung und Actions-Schreibzugriff im Ziel-Repository erforderlich.</p>
        </form>
      </section>
      <aside class="side-column">
        <section class="repo-panel"><div class="section-heading compact"><div class="step-number">GH</div><div><h2>GitHub-Ziel</h2><p>Repository mit Pake Workflow</p></div></div><label class="field"><span>Repository <i>OWNER/NAME</i></span><input id="repository" type="text" value="${escapeHtml(storedRepository)}" spellcheck="false" /></label><label class="field"><span>OAuth App Client ID</span><input id="client-id" type="text" value="${escapeHtml(storedClientId)}" placeholder="Für die GitHub-Anmeldung" spellcheck="false" /></label><p class="quiet-note">Die Client ID ist öffentlich. Das Zugriffstoken bleibt im Arbeitsspeicher.</p></section>
        <section class="activity-panel" aria-live="polite"><div class="activity-top"><span class="activity-label">BUILD STATUS</span><span class="status-pill idle" id="status-pill">BEREIT</span></div><div class="activity-body" id="activity-body"><div class="empty-mark"><i data-lucide="arrow-up-right"></i></div><h3>Noch kein Build</h3><p>Nach dem Start erscheinen hier Laufstatus und Installer.</p></div><div class="job-list" id="job-list"></div><div class="activity-actions" id="activity-actions"></div></section>
        <p class="service-note"><span>●</span> BUILDS LAUFEN IN DEINEM GITHUB-REPOSITORY</p>
      </aside>
    </div>
  </main>
  <dialog id="login-dialog"><div class="dialog-kicker">GITHUB DEVICE FLOW</div><h2>Gerät autorisieren</h2><p>Öffne GitHub und gib diesen einmaligen Code ein:</p><div class="device-code" id="device-code"></div><div class="dialog-actions"><button class="secondary-button" id="copy-code" type="button">Code kopieren</button><button class="primary-small" id="open-github" type="button">GitHub öffnen <i data-lucide="arrow-up-right"></i></button></div><p class="waiting-copy" id="login-state">Verbindung wird hergestellt …</p><button class="text-button" id="cancel-login" type="button"><i data-lucide="x"></i> Abbrechen</button></dialog>
  <div class="toast" id="toast" role="status"></div>
`;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return entities[character]!;
  });
}

const form = document.querySelector<HTMLFormElement>("#build-form")!;
const runButton = document.querySelector<HTMLButtonElement>("#run-button")!;
const loginDialog = document.querySelector<HTMLDialogElement>("#login-dialog")!;
const toast = document.querySelector<HTMLDivElement>("#toast")!;
let toastTimer = 0;

function refreshIcons(): void {
  createIcons({ icons: { Github, ArrowUpRight, Check, CircleAlert, Download, LoaderCircle, LogOut, X } });
}

function toastMessage(message: string, isError = false): void {
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 4500);
}

function setBusy(busy: boolean): void {
  state.busy = busy;
  runButton.disabled = busy || !state.token;
  runButton.classList.toggle("loading", busy);
  runButton.querySelector("span")!.textContent = busy ? "Build wird ausgeführt …" : "Build starten";
}

function setStatus(label: string, tone: "idle" | "running" | "success" | "failure"): void {
  const pill = document.querySelector<HTMLSpanElement>("#status-pill")!;
  pill.textContent = label;
  pill.className = `status-pill ${tone}`;
}

function setActivity(title: string, detail: string, tone: "idle" | "running" | "success" | "failure" = "running"): void {
  const icon = tone === "success" ? "check" : tone === "failure" ? "circle-alert" : "loader-circle";
  document.querySelector<HTMLDivElement>("#activity-body")!.innerHTML = `<div class="activity-icon ${tone}"><i data-lucide="${icon}"></i></div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(detail)}</p>`;
  refreshIcons();
}

function repositoryName(): string { return document.querySelector<HTMLInputElement>("#repository")!.value.trim(); }
function clientId(): string { return document.querySelector<HTMLInputElement>("#client-id")!.value.trim(); }

async function openExternal(url: string): Promise<void> {
  if (!url.startsWith("https://github.com/")) return;
  if (isTauri()) await openUrl(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

function updateAccount(): void {
  const account = document.querySelector<HTMLDivElement>("#account")!;
  if (state.login) {
    account.innerHTML = `<span class="online-dot"></span><span class="account-name">${escapeHtml(state.login)}</span><button class="logout-button" id="logout" type="button" title="Abmelden"><i data-lucide="log-out"></i></button>`;
    document.querySelector<HTMLButtonElement>("#logout")!.addEventListener("click", () => { state.token = null; state.login = null; updateAccount(); });
  } else {
    account.innerHTML = `<button class="login-button" id="login" type="button"><i data-lucide="github"></i><span>Mit GitHub anmelden</span><i data-lucide="arrow-up-right"></i></button>`;
    document.querySelector<HTMLButtonElement>("#login")!.addEventListener("click", () => void login());
  }
  runButton.disabled = !state.token || state.busy;
  refreshIcons();
}

function setJobs(jobs: WorkflowJob[]): void {
  document.querySelector<HTMLDivElement>("#job-list")!.innerHTML = jobs.map((job) => {
    const stateName = job.conclusion ?? job.status;
    const className = stateName === "success" ? "done" : stateName === "failure" || stateName === "cancelled" ? "failed" : stateName === "in_progress" ? "current" : "pending";
    return `<div class="job-row"><span class="job-indicator ${className}"></span><span>${escapeHtml(job.name)}</span><i>${escapeHtml(stateName.replaceAll("_", " "))}</i></div>`;
  }).join("");
}

function wireRunButton(run: WorkflowRun): void {
  document.querySelector<HTMLButtonElement>("#open-run")?.addEventListener("click", () => void openExternal(run.html_url));
}

async function login(): Promise<void> {
  const id = clientId();
  if (!id) { document.querySelector<HTMLInputElement>("#client-id")!.focus(); toastMessage("Bitte zuerst die OAuth App Client ID eintragen.", true); return; }
  state.loginAbort = new AbortController();
  document.querySelector<HTMLParagraphElement>("#login-state")!.textContent = "Verbindung zu GitHub wird hergestellt …";
  document.querySelector<HTMLDivElement>("#device-code")!.textContent = "····-····";
  loginDialog.showModal();
  try {
    const result = await beginDeviceLogin(id, (prompt) => {
      document.querySelector<HTMLDivElement>("#device-code")!.textContent = prompt.code;
      document.querySelector<HTMLParagraphElement>("#login-state")!.textContent = `Code läuft in ${Math.ceil(prompt.expiresIn / 60)} Minuten ab. Warte auf Bestätigung …`;
      document.querySelector<HTMLButtonElement>("#open-github")!.onclick = () => void openExternal(prompt.verificationUrl);
      document.querySelector<HTMLButtonElement>("#copy-code")!.onclick = async () => { await navigator.clipboard.writeText(prompt.code); toastMessage("Code kopiert."); };
    }, state.loginAbort.signal);
    state.token = result.token;
    state.login = result.login;
    localStorage.setItem("pake-actions-client-id", id);
    localStorage.setItem("pake-actions-repository", repositoryName());
    loginDialog.close();
    updateAccount();
    toastMessage(`Angemeldet als ${result.login}.`);
  } catch (error) {
    loginDialog.close();
    if (!state.loginAbort.signal.aborted) toastMessage(error instanceof Error ? error.message : "GitHub-Anmeldung fehlgeschlagen.", true);
  } finally { state.loginAbort = null; }
}

async function followRun(fullName: string, run: WorkflowRun, inputs: WorkflowInputs): Promise<void> {
  const actions = document.querySelector<HTMLDivElement>("#activity-actions")!;
  actions.innerHTML = `<button class="secondary-button" id="open-run" type="button">Lauf in GitHub öffnen <i data-lucide="arrow-up-right"></i></button><button class="text-button" id="cancel-run" type="button">Build abbrechen</button>`;
  wireRunButton(run);
  refreshIcons();
  document.querySelector<HTMLButtonElement>("#cancel-run")!.addEventListener("click", async () => {
    if (!state.token) return;
    try { await cancelRun(state.token, fullName, run.id); toastMessage("Abbruch angefordert."); }
    catch (error) { toastMessage(error instanceof Error ? error.message : "Build-Abbruch fehlgeschlagen.", true); }
  });
  let current = run;
  while (current.status !== "completed") {
    const jobs = await getJobs(state.token!, fullName, run.id);
    setJobs(jobs);
    const activeJob = jobs.find((job) => job.status === "in_progress");
    setStatus("LÄUFT", "running");
    setActivity(activeJob?.name ?? "Build läuft", "GitHub Actions erstellt deinen Windows-Installer.");
    await delay(7000);
    current = await getRun(state.token!, fullName, run.id);
  }
  setJobs(await getJobs(state.token!, fullName, run.id));
  if (current.conclusion !== "success") {
    setStatus(current.conclusion === "cancelled" ? "ABGEBROCHEN" : "FEHLGESCHLAGEN", "failure");
    setActivity("Build nicht erfolgreich", "Öffne den Lauf in GitHub, um die Fehlerdetails anzusehen.", "failure");
    actions.innerHTML = `<button class="secondary-button" id="open-run" type="button">Lauf in GitHub öffnen <i data-lucide="arrow-up-right"></i></button>`;
    wireRunButton(current); refreshIcons(); return;
  }
  setStatus("ERFOLGREICH", "success");
  setActivity("Installer ist bereit", `${inputs.name} · ${inputs.platform === "windows-11-arm" ? "ARM64" : "x64"}`, "success");
  actions.innerHTML = `<button class="download-button" id="download-msi" type="button"><span>MSI speichern</span><i data-lucide="download"></i></button><button class="secondary-button" id="open-run" type="button">Lauf ansehen <i data-lucide="arrow-up-right"></i></button>`;
  wireRunButton(current); refreshIcons();
  document.querySelector<HTMLButtonElement>("#download-msi")!.addEventListener("click", async () => {
    try {
      const artifact = await getArtifact(state.token!, fullName, run.id, inputs.name, inputs.platform === "windows-11-arm");
      if (await saveMsi(state.token!, artifact, inputs.name)) toastMessage("Windows-Installer gespeichert.");
    } catch (error) { toastMessage(error instanceof Error ? error.message : "Download fehlgeschlagen.", true); }
  });
}

function delay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Abgebrochen", "AbortError"));
    const timer = window.setTimeout(resolve, milliseconds);
    signal?.addEventListener("abort", () => { window.clearTimeout(timer); reject(new DOMException("Abgebrochen", "AbortError")); }, { once: true });
  });
}

async function startBuild(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (!state.token) return;
  const data = new FormData(form);
  const fullName = repositoryName();
  if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) { toastMessage("Repository im Format owner/name angeben.", true); return; }
  const inputs: WorkflowInputs = {
    platform: String(data.get("platform")) as WorkflowInputs["platform"],
    url: String(data.get("url") ?? "").trim(), name: String(data.get("name") ?? "").trim(), icon: String(data.get("icon") ?? "").trim(),
    width: String(data.get("width") ?? "1200"), height: String(data.get("height") ?? "780"), min_width: String(data.get("min_width") ?? ""), min_height: String(data.get("min_height") ?? ""),
    app_version: String(data.get("app_version") ?? "1.0.0"), fullscreen: data.has("fullscreen"), new_window: data.has("new_window"),
  };
  setBusy(true);
  document.querySelector<HTMLDivElement>("#job-list")!.innerHTML = "";
  document.querySelector<HTMLDivElement>("#activity-actions")!.innerHTML = "";
  setStatus("STARTET", "running"); setActivity("Repository wird geprüft", fullName);
  try {
    localStorage.setItem("pake-actions-repository", fullName);
    const repository = await getRepository(state.token, fullName);
    const dispatchedAt = Date.now();
    await dispatchBuild(state.token, fullName, repository.default_branch, inputs);
    setActivity("Build eingereiht", "Warte auf den Windows-Runner von GitHub Actions.");
    const run = await findDispatchedRun(state.token, fullName, state.login!, dispatchedAt);
    await followRun(fullName, run, inputs);
  } catch (error) {
    setStatus("FEHLER", "failure");
    setActivity("Build konnte nicht fortgesetzt werden", error instanceof Error ? error.message : "Unbekannter Fehler.", "failure");
    toastMessage(error instanceof Error ? error.message : "Build fehlgeschlagen.", true);
  } finally { setBusy(false); }
}

document.querySelector<HTMLInputElement>("#client-id")!.addEventListener("change", (event) => localStorage.setItem("pake-actions-client-id", (event.currentTarget as HTMLInputElement).value.trim()));
document.querySelector<HTMLInputElement>("#repository")!.addEventListener("change", (event) => localStorage.setItem("pake-actions-repository", (event.currentTarget as HTMLInputElement).value.trim()));
document.querySelector<HTMLButtonElement>("#cancel-login")!.addEventListener("click", () => { state.loginAbort?.abort(); loginDialog.close(); });
loginDialog.addEventListener("cancel", () => state.loginAbort?.abort());
form.addEventListener("submit", (event) => void startBuild(event));
refreshIcons(); updateAccount();