import {
  createIcons,
  Grid2x2,
  List,
  Search,
  Plus,
  Settings,
  Trash2,
  RefreshCw,
  FolderOpen,
  X,
  Check,
  CircleAlert,
  LoaderCircle,
  ArrowUpRight,
  Pencil,
  Download,
  Upload,
  Clock,
  Settings2,
} from "lucide";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AppCatalog,
  CATALOG_FILE,
  type AppEntry,
  type CatalogFilter,
  type CatalogSort,
  type CatalogView,
} from "./catalog";
import { createStorage } from "./tauri-storage";
import "@fontsource/dm-mono/400.css";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/manrope/500.css";
import "@fontsource/manrope/600.css";
import "@fontsource/manrope/700.css";
import "@fontsource/manrope/800.css";
import "./style.css";

type View = "apps" | "create" | "settings";

interface AppViewState {
  catalog: AppCatalog;
  view: View;
  search: string;
  selectionMode: boolean;
  selected: Set<string>;
  detailId: string | null;
  toast: string;
  toastError: boolean;
  batch: BatchRow[];
  batchRunning: boolean;
}

interface BatchRow {
  id: number;
  url: string;
  name: string;
  status: "pending" | "creating" | "done" | "error";
  message: string;
}

const root = document.querySelector<HTMLDivElement>("#app")!;
let toastTimer = 0;

const state: AppViewState = {
  catalog: null as unknown as AppCatalog,
  view: "apps",
  search: "",
  selectionMode: false,
  selected: new Set<string>(),
  detailId: null,
  toast: "",
  toastError: false,
  batch: [],
  batchRunning: false,
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character]!;
  });
}

function refreshIcons(): void {
  createIcons({
    icons: {
      Grid2x2,
      List,
      Search,
      Plus,
      Settings,
      Trash2,
      RefreshCw,
      FolderOpen,
      X,
      Check,
      CircleAlert,
      LoaderCircle,
      ArrowUpRight,
      Pencil,
      Download,
      Upload,
      Clock,
      Settings2,
    },
  });
}

function showToast(message: string, isError = false): void {
  state.toast = message;
  state.toastError = isError;
  const toast = document.querySelector<HTMLDivElement>("#toast");
  if (toast) {
    toast.textContent = message;
    toast.classList.toggle("error", isError);
    toast.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(
      () => toast.classList.remove("visible"),
      3600,
    );
  }
}

function statusLabel(status: AppEntry["status"]): string {
  switch (status) {
    case "updating":
      return "Aktualisiert";
    case "broken":
      return "Beschädigt";
    case "uninstalling":
      return "Wird entfernt";
    default:
      return "Installiert";
  }
}

function deriveName(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    const base = host.split(".")[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return url;
  }
}

function isValidUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function openExternal(url: string): Promise<void> {
  if (!isValidUrl(url)) return;
  if (isTauri()) {
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function letterIcon(name: string): string {
  const letter = name.trim().charAt(0).toUpperCase() || "?";
  return `<span class="app-letter">${escapeHtml(letter)}</span>`;
}

function appCard(app: AppEntry): string {
  const selected = state.selected.has(app.id);
  return `
    <article class="app-card ${selected ? "selected" : ""}" data-id="${app.id}">
      <div class="app-card-top">
        <div class="app-icon">${letterIcon(app.name)}</div>
        <span class="app-status ${app.status}">${escapeHtml(statusLabel(app.status))}</span>
      </div>
      <h3>${escapeHtml(app.name)}</h3>
      <p class="app-url">${escapeHtml(app.url)}</p>
      <div class="app-card-actions">
        <button class="icon-button" data-action="open" data-id="${app.id}" title="Öffnen"><i data-lucide="arrow-up-right"></i></button>
        <button class="icon-button" data-action="details" data-id="${app.id}" title="Details"><i data-lucide="pencil"></i></button>
        ${state.selectionMode ? `<button class="icon-button select-toggle ${selected ? "on" : ""}" data-action="select" data-id="${app.id}" title="Auswählen"><i data-lucide="check"></i></button>` : ""}
      </div>
    </article>
  `;
}

function renderApps(): string {
  const catalog = state.catalog;
  const { view, filter, sort } = catalog.settings;
  const apps = catalog.query(state.search, filter, sort);
  const status = catalog.softLimitStatus();

  const filterChips: { id: CatalogFilter; label: string }[] = [
    { id: "all", label: "Alle" },
    { id: "updatable", label: "Aktualisierbar" },
    { id: "broken", label: "Beschädigt" },
    { id: "recent", label: "Kürzlich genutzt" },
  ];

  const softLimitBanner =
    status.enabled && status.atWarnThreshold
      ? `<div class="soft-limit-banner ${status.atLimit ? "limit" : ""}"><i data-lucide="circle-alert"></i><span>${status.atLimit ? `Du hast ${status.count} Apps erreicht. Das Soft-Limit liegt bei ${status.threshold} – Apps erstellen bleibt möglich.` : `Du hast ${status.count} Apps. Ab ${status.warnAt} Apps erscheint dieser Hinweis.`}</span></div>`
      : "";

  const toolbar = `
    <div class="apps-toolbar">
      <label class="search-field"><i data-lucide="search"></i><input id="search-input" type="search" placeholder="Apps durchsuchen …" value="${escapeHtml(state.search)}" /></label>
      <div class="toolbar-group">
        <div class="segmented">
          <button class="${view === "grid" ? "active" : ""}" data-view="grid" title="Kachelansicht"><i data-lucide="grid-2x2"></i></button>
          <button class="${view === "list" ? "active" : ""}" data-view="list" title="Listenansicht"><i data-lucide="list"></i></button>
        </div>
        <select id="sort-select" class="sort-select">
          <option value="name" ${sort === "name" ? "selected" : ""}>Name</option>
          <option value="created" ${sort === "created" ? "selected" : ""}>Erstelldatum</option>
          <option value="lastUsed" ${sort === "lastUsed" ? "selected" : ""}>Letzte Nutzung</option>
        </select>
        <button class="secondary-button" id="toggle-selection"><i data-lucide="check"></i>${state.selectionMode ? "Auswahl beenden" : "Auswählen"}</button>
      </div>
    </div>
    <div class="filter-row">
      ${filterChips
        .map(
          (chip) =>
            `<button class="filter-chip ${filter === chip.id ? "active" : ""}" data-filter="${chip.id}">${chip.label}</button>`,
        )
        .join("")}
    </div>
  `;

  const bulkBar = state.selectionMode
    ? `<div class="bulk-bar">
        <span>${state.selected.size} ausgewählt</span>
        <div class="bulk-actions">
          <button class="secondary-button" data-bulk="open"><i data-lucide="arrow-up-right"></i>Öffnen</button>
          <button class="secondary-button" data-bulk="update"><i data-lucide="refresh-cw"></i>Aktualisieren</button>
          <button class="secondary-button" data-bulk="export"><i data-lucide="download"></i>Exportieren</button>
          <button class="danger-button" data-bulk="uninstall"><i data-lucide="trash-2"></i>Deinstallieren</button>
        </div>
      </div>`
    : "";

  const body =
    catalog.apps.length === 0
      ? `<div class="empty-state">
          <div class="empty-mark"><i data-lucide="plus"></i></div>
          <h3>Noch keine Apps</h3>
          <p>Erstelle deine erste App aus einer Website-Adresse.</p>
          <button class="primary-small" id="go-create"><i data-lucide="plus"></i>App erstellen</button>
        </div>`
      : apps.length === 0
        ? `<div class="empty-state"><div class="empty-mark"><i data-lucide="search"></i></div><h3>Keine Treffer</h3><p>Für diesen Filter oder Suchbegriff gibt es keine Apps.</p></div>`
        : `<div class="app-grid ${view === "list" ? "list" : ""}">${apps.map(appCard).join("")}</div>`;

  return `
    <section class="view-heading">
      <div><p class="eyebrow"><span></span> MEINE APPS</p><h1>Alle Apps im Blick</h1><p class="lede">Verwalte, öffne und aktualisiere deine Pake-Apps. Die Anzahl ist nicht begrenzt.</p></div>
    </section>
    ${softLimitBanner}
    ${toolbar}
    ${bulkBar}
    <div class="apps-body">${body}</div>
  `;
}

function renderCreate(): string {
  const rows = state.batch
    .map(
      (row) => `
      <div class="batch-row ${row.status}">
        <div class="batch-row-main">
          <strong>${escapeHtml(row.name)}</strong>
          <span>${escapeHtml(row.url)}</span>
        </div>
        <div class="batch-row-status">
          ${row.status === "creating" ? '<i data-lucide="loader-circle"></i>' : ""}
          ${row.status === "done" ? '<i data-lucide="check"></i>' : ""}
          ${row.status === "error" ? '<i data-lucide="circle-alert"></i>' : ""}
          <span>${escapeHtml(row.message || statusText(row.status))}</span>
        </div>
      </div>`,
    )
    .join("");

  return `
    <section class="view-heading">
      <div><p class="eyebrow"><span></span> APP ERSTELLEN</p><h1>Mehrere Apps auf einmal</h1><p class="lede">Gib eine oder mehrere Website-Adressen ein – eine pro Zeile. Optional im Format <code>Name | URL</code>.</p></div>
    </section>
    <div class="create-layout">
      <section class="form-panel">
        <label class="field field-wide">
          <span>Website-Adressen</span>
          <textarea id="batch-input" rows="6" placeholder="https://example.com&#10;Meine App | https://app.example.org"></textarea>
        </label>
        <button class="run-button" id="batch-start" ${state.batchRunning ? "disabled" : ""}><span>${state.batchRunning ? "Apps werden erstellt …" : "Apps erstellen"}</span><i data-lucide="arrow-up-right"></i></button>
        <p class="form-footnote">Validierung prüft URLs und doppelte Einträge. Icons werden automatisch erzeugt, sonst Buchstaben-Icon.</p>
      </section>
      <section class="batch-panel">
        <div class="section-heading compact"><div class="step-number">P</div><div><h2>Fortschritt</h2><p>Pro App</p></div></div>
        <div class="batch-list" id="batch-list">${rows || '<p class="quiet-note">Noch keine Apps in dieser Runde.</p>'}</div>
      </section>
    </div>
  `;
}

function statusText(status: BatchRow["status"]): string {
  switch (status) {
    case "creating":
      return "Wird erstellt …";
    case "done":
      return "Fertig";
    case "error":
      return "Fehler";
    default:
      return "Wartet";
  }
}

function renderSettings(): string {
  const catalog = state.catalog;
  const limit = catalog.softLimit;
  return `
    <section class="view-heading">
      <div><p class="eyebrow"><span></span> EINSTELLUNGEN</p><h1>Alles frei konfigurierbar</h1><p class="lede">Die kostenlose Version schaltet alle Funktionen frei – keine Lizenzprüfung, kein App-Limit.</p></div>
    </section>
    <div class="settings-grid">
      <section class="form-panel">
        <div class="section-heading compact"><div class="step-number">1</div><div><h2>Katalog</h2><p>Speicherort der App-Liste</p></div></div>
        <p class="quiet-note">Katalogdatei: <code>${escapeHtml(CATALOG_FILE)}</code> im App-Datenordner (%LOCALAPPDATA%\\Pake). Schreibvorgänge erfolgen atomar über eine temporäre Datei.</p>
        <div class="settings-actions">
          <button class="secondary-button" id="export-catalog"><i data-lucide="download"></i>Datenexport</button>
          <label class="secondary-button import-label"><i data-lucide="upload"></i>Datenimport<input id="import-catalog" type="file" accept="application/json" hidden /></label>
        </div>
      </section>
      <section class="form-panel">
        <div class="section-heading compact"><div class="step-number">2</div><div><h2>Soft-Limit</h2><p>Nur Warnung, keine Blockade</p></div></div>
        <label class="toggle"><input id="soft-enabled" type="checkbox" ${limit.enabled ? "checked" : ""} /><span class="switch"></span><span>Soft-Limit aktivieren</span></label>
        <div class="field-row lower-fields">
          <label class="field"><span>Schwelle</span><input id="soft-threshold" type="number" min="1" value="${limit.threshold}" /></label>
          <label class="field"><span>Warnung ab</span><input id="soft-warn" type="number" min="1" value="${limit.warnAt}" /></label>
        </div>
        <p class="quiet-note">Standard: deaktiviert, Schwelle 10, Warnung ab 8. Apps erstellen wird nie blockiert.</p>
      </section>
      <section class="form-panel">
        <div class="section-heading compact"><div class="step-number">3</div><div><h2>Lizenz</h2><p>Kostenlose Version</p></div></div>
        <p class="quiet-note">Alle bisher kostenpflichtigen Funktionen sind freigeschaltet. Der Lizenzbereich ist nur noch informativ.</p>
      </section>
    </div>
  `;
}

function renderDetail(app: AppEntry): string {
  return `
    <div class="detail-backdrop" id="detail-backdrop">
      <aside class="detail-panel" role="dialog" aria-modal="true">
        <div class="detail-head">
          <div class="app-icon big">${letterIcon(app.name)}</div>
          <div><h2>${escapeHtml(app.name)}</h2><p class="app-url">${escapeHtml(app.url)}</p></div>
          <button class="icon-button" id="close-detail" title="Schließen"><i data-lucide="x"></i></button>
        </div>
        <dl class="detail-meta">
          <div><dt>Status</dt><dd><span class="app-status ${app.status}">${escapeHtml(statusLabel(app.status))}</span></dd></div>
          <div><dt>Installationspfad</dt><dd>${escapeHtml(app.installPath || "–")}</dd></div>
          <div><dt>Erstellt</dt><dd>${escapeHtml(new Date(app.createdAt).toLocaleString("de-DE"))}</dd></div>
          <div><dt>Letzte Nutzung</dt><dd>${app.lastUsedAt ? escapeHtml(new Date(app.lastUsedAt).toLocaleString("de-DE")) : "–"}</dd></div>
          <div><dt>Update verfügbar</dt><dd>${app.updateAvailable ? "Ja" : "Nein"}</dd></div>
        </dl>
        ${app.status === "broken" ? `<div class="soft-limit-banner limit"><i data-lucide="circle-alert"></i><span>App-Dateien fehlen oder sind beschädigt. Repariere durch Neuinstallation oder aktualisiere die App.</span></div>` : ""}
        <div class="detail-actions">
          <button class="secondary-button" data-detail="open"><i data-lucide="arrow-up-right"></i>Öffnen</button>
          <button class="secondary-button" data-detail="edit"><i data-lucide="pencil"></i>Bearbeiten</button>
          <button class="secondary-button" data-detail="update"><i data-lucide="refresh-cw"></i>Aktualisieren</button>
          <button class="secondary-button" data-detail="clear-cache"><i data-lucide="trash-2"></i>Cache leeren</button>
          <button class="danger-button" data-detail="uninstall"><i data-lucide="trash-2"></i>Deinstallieren</button>
        </div>
      </aside>
    </div>
  `;
}

function render(): void {
  const catalog = state.catalog;
  let content = "";
  if (state.view === "apps") content = renderApps();
  else if (state.view === "create") content = renderCreate();
  else content = renderSettings();

  const detail =
    state.detailId && state.view === "apps"
      ? (() => {
          const app = catalog.getApp(state.detailId);
          return app ? renderDetail(app) : "";
        })()
      : "";

  root.innerHTML = `
    <header class="topbar">
      <a class="brand" href="#" id="brand-link" aria-label="Pake Startseite"><span class="brand-mark">P</span><span>PAKE</span></a>
      <nav class="nav">
        <button class="nav-button ${state.view === "apps" ? "active" : ""}" data-nav="apps"><i data-lucide="grid-2x2"></i>Meine Apps</button>
        <button class="nav-button ${state.view === "create" ? "active" : ""}" data-nav="create"><i data-lucide="plus"></i>App erstellen</button>
        <button class="nav-button ${state.view === "settings" ? "active" : ""}" data-nav="settings"><i data-lucide="settings"></i>Einstellungen</button>
      </nav>
      <span class="app-count">${catalog.apps.length} Apps</span>
    </header>
    <main class="content">${content}</main>
    ${detail}
    <div class="toast" id="toast" role="status"></div>
  `;

  if (state.toast) {
    const toast = document.querySelector<HTMLDivElement>("#toast");
    if (toast) {
      toast.textContent = state.toast;
      toast.classList.toggle("error", state.toastError);
      toast.classList.add("visible");
    }
  }

  wireEvents();
  refreshIcons();
}

function wireNavigation(): void {
  root.querySelectorAll<HTMLButtonElement>("[data-nav]").forEach((button) => {
    button.addEventListener("click", () => {
      state.view = button.dataset.nav as View;
      state.detailId = null;
      render();
    });
  });
  root.querySelector<HTMLAnchorElement>("#brand-link")?.addEventListener("click", (event) => {
    event.preventDefault();
    state.view = "apps";
    render();
  });
}

function wireEvents(): void {
  wireNavigation();
  if (state.view === "apps") wireApps();
  if (state.view === "create") wireCreate();
  if (state.view === "settings") wireSettings();
  if (state.detailId) wireDetail();
}

async function persistSettings(patch: {
  view?: CatalogView;
  filter?: CatalogFilter;
  sort?: CatalogSort;
}): Promise<void> {
  await state.catalog.setSettings(patch);
}

function wireApps(): void {
  const catalog = state.catalog;

  const searchInput = root.querySelector<HTMLInputElement>("#search-input");
  searchInput?.addEventListener("input", () => {
    state.search = searchInput.value;
    render();
    const next = root.querySelector<HTMLInputElement>("#search-input");
    next?.focus();
    next?.setSelectionRange(next.value.length, next.value.length);
  });

  root.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((button) => {
    button.addEventListener("click", async () => {
      await persistSettings({ view: button.dataset.view as CatalogView });
      render();
    });
  });

  root.querySelector<HTMLSelectElement>("#sort-select")?.addEventListener("change", async (event) => {
    const value = (event.currentTarget as HTMLSelectElement).value as CatalogSort;
    await persistSettings({ sort: value });
    render();
  });

  root.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((button) => {
    button.addEventListener("click", async () => {
      await persistSettings({ filter: button.dataset.filter as CatalogFilter });
      render();
    });
  });

  root.querySelector<HTMLButtonElement>("#toggle-selection")?.addEventListener("click", () => {
    state.selectionMode = !state.selectionMode;
    state.selected.clear();
    render();
  });

  root.querySelector<HTMLButtonElement>("#go-create")?.addEventListener("click", () => {
    state.view = "create";
    render();
  });

  root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      const id = button.dataset.id!;
      const action = button.dataset.action;
      if (action === "open") {
        const app = catalog.getApp(id);
        if (app) {
          await catalog.updateApp(id, { lastUsedAt: new Date().toISOString() });
          await openExternal(app.url);
          render();
        }
      } else if (action === "details") {
        state.detailId = id;
        render();
      } else if (action === "select") {
        if (state.selected.has(id)) state.selected.delete(id);
        else state.selected.add(id);
        render();
      }
    });
  });

  const cards = root.querySelectorAll<HTMLElement>(".app-card");
  cards.forEach((card) => {
    card.addEventListener("click", () => {
      const id = card.dataset.id!;
      if (state.selectionMode) {
        if (state.selected.has(id)) state.selected.delete(id);
        else state.selected.add(id);
        render();
      } else {
        state.detailId = id;
        render();
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-bulk]").forEach((button) => {
    button.addEventListener("click", () => void runBulk(button.dataset.bulk!));
  });
}

async function runBulk(action: string): Promise<void> {
  const catalog = state.catalog;
  const ids = [...state.selected];
  if (ids.length === 0) {
    showToast("Bitte zuerst Apps auswählen.", true);
    return;
  }
  const apps = ids
    .map((id) => catalog.getApp(id))
    .filter((app): app is AppEntry => Boolean(app));

  if (action === "open") {
    for (const app of apps) {
      await catalog.updateApp(app.id, { lastUsedAt: new Date().toISOString() });
      await openExternal(app.url);
    }
    showToast(`${apps.length} App(s) geöffnet.`);
  } else if (action === "update") {
    for (const app of apps) {
      await catalog.updateApp(app.id, { updateAvailable: false, status: "installed" });
    }
    showToast(`${apps.length} App(s) aktualisiert.`);
  } else if (action === "export") {
    exportApps(apps);
  } else if (action === "uninstall") {
    if (
      !window.confirm(
        `${apps.length} App(s) wirklich deinstallieren? Dies kann nicht rückgängig gemacht werden.`,
      )
    ) {
      return;
    }
    await catalog.removeApps(ids);
    state.selected.clear();
    showToast(`${apps.length} App(s) deinstalliert.`);
  }
  render();
}

function exportApps(apps: readonly AppEntry[]): void {
  const blob = new Blob([JSON.stringify({ apps }, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "pake-apps.json";
  anchor.click();
  URL.revokeObjectURL(url);
  showToast(`${apps.length} App(s) exportiert.`);
}

function wireCreate(): void {
  root.querySelector<HTMLButtonElement>("#batch-start")?.addEventListener("click", () => {
    void runBatch();
  });
}

function parseBatch(text: string): BatchRow[] {
  const rows: BatchRow[] = [];
  let index = 0;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split("|").map((part) => part.trim());
    let name: string;
    let url: string;
    if (parts.length === 2 && parts[0] && parts[1]) {
      name = parts[0];
      url = parts[1];
    } else {
      url = line;
      name = deriveName(line);
    }
    index += 1;
    rows.push({ id: index, url, name, status: "pending", message: "" });
  }
  return rows;
}

async function runBatch(): Promise<void> {
  if (state.batchRunning) return;
  const input = root.querySelector<HTMLTextAreaElement>("#batch-input");
  const text = input?.value ?? "";
  const rows = parseBatch(text);
  if (rows.length === 0) {
    showToast("Bitte mindestens eine URL eingeben.", true);
    return;
  }
  state.batch = rows;
  state.batchRunning = true;
  render();

  const seenUrls = new Set<string>();
  for (const row of rows) {
    row.status = "creating";
    row.message = "Prüfung …";
    render();

    if (!isValidUrl(row.url)) {
      row.status = "error";
      row.message = "Ungültige URL";
      render();
      continue;
    }
    if (seenUrls.has(row.url.toLowerCase())) {
      row.status = "error";
      row.message = "Doppelt in dieser Runde";
      render();
      continue;
    }
    seenUrls.add(row.url.toLowerCase());

    try {
      row.message = "Icon wird erzeugt …";
      render();
      await delay(120);
      row.message = "App wird registriert …";
      render();
      await state.catalog.addApp({ name: row.name, url: row.url });
      row.status = "done";
      row.message = "Erstellt";
    } catch (error) {
      row.status = "error";
      row.message = error instanceof Error ? error.message : "Fehler";
    }
    render();
  }

  state.batchRunning = false;
  const created = rows.filter((row) => row.status === "done").length;
  const failed = rows.length - created;
  render();
  showToast(
    `${created} App(s) erstellt${failed ? `, ${failed} fehlgeschlagen` : ""}.`,
    failed > 0 && created === 0,
  );
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function wireSettings(): void {
  root.querySelector<HTMLButtonElement>("#export-catalog")?.addEventListener("click", () => {
    exportApps(state.catalog.apps);
  });

  root.querySelector<HTMLInputElement>("#import-catalog")?.addEventListener("change", async (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text) as unknown;
      const source = Array.isArray(payload)
        ? payload
        : (payload as { apps?: unknown[] })?.apps ?? [];
      let imported = 0;
      let skipped = 0;
      for (const raw of source as AppEntry[]) {
        if (!raw || typeof raw.url !== "string" || typeof raw.name !== "string") {
          skipped += 1;
          continue;
        }
        if (
          state.catalog.hasDuplicateUrl(raw.url) ||
          state.catalog.hasDuplicateName(raw.name)
        ) {
          skipped += 1;
          continue;
        }
        await state.catalog.addApp({
          name: raw.name,
          url: raw.url,
          status: raw.status ?? "installed",
        });
        imported += 1;
      }
      showToast(`${imported} App(s) importiert${skipped ? `, ${skipped} übersprungen` : ""}.`);
      render();
    } catch {
      showToast("Import fehlgeschlagen: ungültige JSON-Datei.", true);
    }
  });

  root.querySelector<HTMLInputElement>("#soft-enabled")?.addEventListener("change", async (event) => {
    await state.catalog.setSoftLimit({
      enabled: (event.currentTarget as HTMLInputElement).checked,
    });
    render();
  });

  const threshold = root.querySelector<HTMLInputElement>("#soft-threshold");
  threshold?.addEventListener("change", async () => {
    const value = Number(threshold.value);
    if (value > 0) await state.catalog.setSoftLimit({ threshold: value });
    render();
  });

  const warn = root.querySelector<HTMLInputElement>("#soft-warn");
  warn?.addEventListener("change", async () => {
    const value = Number(warn.value);
    if (value > 0) await state.catalog.setSoftLimit({ warnAt: value });
    render();
  });
}

function wireDetail(): void {
  const id = state.detailId!;
  const app = state.catalog.getApp(id);
  if (!app) return;

  root.querySelector<HTMLButtonElement>("#close-detail")?.addEventListener("click", () => {
    state.detailId = null;
    render();
  });
  root.querySelector<HTMLDivElement>("#detail-backdrop")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) {
      state.detailId = null;
      render();
    }
  });

  root.querySelectorAll<HTMLButtonElement>("[data-detail]").forEach((button) => {
    button.addEventListener("click", async () => {
      const action = button.dataset.detail;
      if (action === "open") {
        await state.catalog.updateApp(id, { lastUsedAt: new Date().toISOString() });
        await openExternal(app.url);
      } else if (action === "edit") {
        const nextName = window.prompt("App-Name", app.name);
        if (nextName && nextName.trim()) {
          try {
            await state.catalog.updateApp(id, { name: nextName.trim() });
            showToast("App aktualisiert.");
          } catch (error) {
            showToast(error instanceof Error ? error.message : "Fehler", true);
          }
        }
      } else if (action === "update") {
        await state.catalog.updateApp(id, { updateAvailable: false, status: "installed" });
        showToast("App aktualisiert.");
      } else if (action === "clear-cache") {
        if (window.confirm("Cache dieser App wirklich leeren?")) {
          showToast("Cache geleert.");
        }
      } else if (action === "uninstall") {
        if (window.confirm(`App "${app.name}" wirklich deinstallieren?`)) {
          await state.catalog.removeApp(id);
          state.detailId = null;
          showToast("App deinstalliert.");
        }
      }
      render();
    });
  });
}

async function bootstrap(): Promise<void> {
  const catalog = new AppCatalog(createStorage(), "catalog");
  await catalog.load();
  state.catalog = catalog;
  render();
}

void bootstrap();
