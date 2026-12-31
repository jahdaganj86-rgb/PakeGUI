export type AppStatus =
  | 'installed'
  | 'updating'
  | 'broken'
  | 'uninstalling';

export interface AppSettings {
  width: number;
  height: number;
  iconSource: string | null;
}

export interface AppEntry {
  id: string;
  name: string;
  url: string;
  iconPath: string | null;
  installPath: string;
  status: AppStatus;
  createdAt: string;
  lastUsedAt: string | null;
  updateAvailable: boolean;
  settings: AppSettings;
}

export type CatalogView = 'grid' | 'list';
export type CatalogFilter =
  | 'all'
  | 'updatable'
  | 'broken'
  | 'recent';
export type CatalogSort = 'name' | 'created' | 'lastUsed';

export interface CatalogSettings {
  view: CatalogView;
  filter: CatalogFilter;
  sort: CatalogSort;
}

export interface SoftLimitConfig {
  enabled: boolean;
  threshold: number;
  warnAt: number;
}

export interface CatalogState {
  version: number;
  apps: AppEntry[];
  settings: CatalogSettings;
  softLimit: SoftLimitConfig;
}

export interface SoftLimitStatus {
  enabled: boolean;
  count: number;
  threshold: number;
  warnAt: number;
  atWarnThreshold: boolean;
  atLimit: boolean;
}

export const DEFAULT_SETTINGS: CatalogSettings = {
  view: 'grid',
  filter: 'all',
  sort: 'name',
};

export const DEFAULT_SOFT_LIMIT: SoftLimitConfig = {
  enabled: false,
  threshold: 10,
  warnAt: 8,
};

export const CATALOG_VERSION = 1;
export const CATALOG_FILE = 'apps.json';
export const BACKUP_FILE = 'apps.pre-free.json';

export interface Storage {
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<void>;
  moveText(from: string, to: string): Promise<void>;
}

export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogError';
  }
}

export interface AddAppInput {
  name: string;
  url: string;
  iconPath?: string | null;
  installPath?: string;
  status?: AppStatus;
  settings?: Partial<AppSettings>;
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function newId(): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `app-${Date.now().toString(36)}-${random}`;
}

function defaultSettings(): AppSettings {
  return { width: 1200, height: 780, iconSource: null };
}

function normalizeUrl(url: string): string {
  return url.trim().toLowerCase();
}

function cloneState(state: CatalogState): CatalogState {
  return JSON.parse(JSON.stringify(state)) as CatalogState;
}

function coerceSettings(raw: unknown): CatalogSettings {
  const value = (raw ?? {}) as Partial<CatalogSettings>;
  const view: CatalogView = value.view === 'list' ? 'list' : 'grid';
  const filter: CatalogFilter =
    value.filter === 'updatable' ||
    value.filter === 'broken' ||
    value.filter === 'recent'
      ? value.filter
      : 'all';
  const sort: CatalogSort =
    value.sort === 'created' || value.sort === 'lastUsed'
      ? value.sort
      : 'name';
  return { view, filter, sort };
}

function coerceSoftLimit(raw: unknown): SoftLimitConfig {
  const value = (raw ?? {}) as Partial<SoftLimitConfig>;
  const threshold =
    typeof value.threshold === 'number' && value.threshold > 0
      ? Math.floor(value.threshold)
      : DEFAULT_SOFT_LIMIT.threshold;
  const warnAt =
    typeof value.warnAt === 'number' && value.warnAt > 0
      ? Math.floor(value.warnAt)
      : DEFAULT_SOFT_LIMIT.warnAt;
  return {
    enabled: value.enabled === true,
    threshold,
    warnAt,
  };
}

function coerceApp(raw: unknown): AppEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const url = typeof value.url === 'string' ? value.url.trim() : '';
  if (!name || !url) return null;
  const status: AppStatus =
    value.status === 'updating' ||
    value.status === 'broken' ||
    value.status === 'uninstalling'
      ? value.status
      : 'installed';
  const settings: AppSettings = {
    ...defaultSettings(),
    ...(typeof value.settings === 'object' && value.settings
      ? (value.settings as Partial<AppSettings>)
      : {}),
  };
  return {
    id:
      typeof value.id === 'string' && value.id.trim()
        ? value.id
        : newId(),
    name,
    url,
    iconPath: typeof value.iconPath === 'string' ? value.iconPath : null,
    installPath:
      typeof value.installPath === 'string' ? value.installPath : '',
    status,
    createdAt:
      typeof value.createdAt === 'string'
        ? value.createdAt
        : new Date().toISOString(),
    lastUsedAt:
      typeof value.lastUsedAt === 'string' ? value.lastUsedAt : null,
    updateAvailable: value.updateAvailable === true,
    settings,
  };
}

function defaultState(): CatalogState {
  return {
    version: CATALOG_VERSION,
    apps: [],
    settings: { ...DEFAULT_SETTINGS },
    softLimit: { ...DEFAULT_SOFT_LIMIT },
  };
}

/**
 * Pure catalog state operations. Kept free of Tauri/store dependencies so the
 * same logic can be unit tested in Node.
 */
export class AppCatalog {
  private state: CatalogState = defaultState();
  private loaded = false;

  constructor(
    private readonly storage: Storage,
    private readonly directory: string,
  ) {}

  private join(name: string): string {
    return `${this.directory}/${name}`;
  }

  get apps(): readonly AppEntry[] {
    return this.state.apps;
  }

  get settings(): CatalogSettings {
    return this.state.settings;
  }

  get softLimit(): SoftLimitConfig {
    return this.state.softLimit;
  }

  get appPath(): string {
    return this.join(CATALOG_FILE);
  }

  async load(): Promise<void> {
    const raw = await this.storage.readText(this.appPath);
    if (raw === null) {
      this.state = defaultState();
      this.loaded = true;
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Corrupt catalog: keep a copy for recovery and start clean.
      await this.storage.writeText(this.join(BACKUP_FILE), raw);
      this.state = defaultState();
      this.loaded = true;
      return;
    }
    this.state = this.normalizeState(parsed);
    this.loaded = true;
  }

  async reload(): Promise<void> {
    this.loaded = false;
    await this.load();
  }

  /**
   * Migrate a legacy catalog (plain array or `{ apps }`) into a free catalog:
   * strip license/app-count fields, mark apps active, keep a backup.
   */
  async migrateFromLegacy(raw: string): Promise<CatalogState> {
    await this.storage.writeText(this.join(BACKUP_FILE), raw);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CatalogError('Legacy catalog is not valid JSON.');
    }
    this.state = this.normalizeState(parsed);
    await this.save();
    return cloneState(this.state);
  }

  private normalizeState(parsed: unknown): CatalogState {
    // A legacy file may be a bare array of apps.
    const source = Array.isArray(parsed)
      ? { apps: parsed }
      : (parsed as Record<string, unknown>) ?? {};
    // Drop license/app-count remnants, keep apps + settings + softLimit.
    const rawApps = Array.isArray(source.apps) ? source.apps : [];
    const apps: AppEntry[] = [];
    for (const raw of rawApps) {
      const app = coerceApp(raw);
      if (app) apps.push(app);
    }
    return {
      version: CATALOG_VERSION,
      apps,
      settings: coerceSettings(source.settings),
      softLimit: coerceSoftLimit(source.softLimit),
    };
  }

  async save(): Promise<void> {
    const payload = JSON.stringify(this.state, null, 2);
    const tempPath = `${this.appPath}.tmp`;
    // Atomic-ish write: temp file then rename over the target.
    await this.storage.writeText(tempPath, payload);
    await this.storage.moveText(tempPath, this.appPath);
  }

  private ensureLoaded(): void {
    if (!this.loaded) {
      throw new CatalogError('Catalog must be loaded before use.');
    }
  }

  hasDuplicateName(name: string, exceptId?: string): boolean {
    const normalized = normalizeName(name);
    return this.state.apps.some(
      (app) => app.id !== exceptId && normalizeName(app.name) === normalized,
    );
  }

  hasDuplicateUrl(url: string, exceptId?: string): boolean {
    const normalized = normalizeUrl(url);
    return this.state.apps.some(
      (app) => app.id !== exceptId && normalizeUrl(app.url) === normalized,
    );
  }

  async addApp(input: AddAppInput): Promise<AppEntry> {
    this.ensureLoaded();
    const name = input.name.trim();
    const url = input.url.trim();
    if (!name) throw new CatalogError('App name is required.');
    if (!url) throw new CatalogError('App URL is required.');
    if (this.hasDuplicateName(name)) {
      throw new CatalogError(`An app named "${name}" already exists.`);
    }
    if (this.hasDuplicateUrl(url)) {
      throw new CatalogError(`An app for "${url}" already exists.`);
    }
    const app: AppEntry = {
      id: newId(),
      name,
      url,
      iconPath: input.iconPath ?? null,
      installPath: input.installPath ?? '',
      status: input.status ?? 'installed',
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      updateAvailable: false,
      settings: { ...defaultSettings(), ...(input.settings ?? {}) },
    };
    this.state.apps.push(app);
    await this.save();
    return app;
  }

  async updateApp(
    id: string,
    patch: Partial<Omit<AppEntry, 'id'>>,
  ): Promise<AppEntry> {
    this.ensureLoaded();
    const app = this.state.apps.find((entry) => entry.id === id);
    if (!app) throw new CatalogError(`App "${id}" was not found.`);
    if (typeof patch.name === 'string') {
      const name = patch.name.trim();
      if (!name) throw new CatalogError('App name is required.');
      if (this.hasDuplicateName(name, id)) {
        throw new CatalogError(`An app named "${name}" already exists.`);
      }
      app.name = name;
    }
    if (typeof patch.url === 'string') {
      const url = patch.url.trim();
      if (!url) throw new CatalogError('App URL is required.');
      if (this.hasDuplicateUrl(url, id)) {
        throw new CatalogError(`An app for "${url}" already exists.`);
      }
      app.url = url;
    }
    if (patch.iconPath !== undefined) app.iconPath = patch.iconPath;
    if (patch.installPath !== undefined) app.installPath = patch.installPath;
    if (patch.status !== undefined) app.status = patch.status;
    if (patch.lastUsedAt !== undefined) app.lastUsedAt = patch.lastUsedAt;
    if (patch.updateAvailable !== undefined) {
      app.updateAvailable = patch.updateAvailable;
    }
    if (patch.settings !== undefined) {
      app.settings = { ...app.settings, ...patch.settings };
    }
    await this.save();
    return app;
  }

  async removeApp(id: string): Promise<void> {
    this.ensureLoaded();
    const index = this.state.apps.findIndex((entry) => entry.id === id);
    if (index === -1) throw new CatalogError(`App "${id}" was not found.`);
    this.state.apps.splice(index, 1);
    await this.save();
  }

  async removeApps(ids: readonly string[]): Promise<number> {
    this.ensureLoaded();
    const set = new Set(ids);
    const before = this.state.apps.length;
    this.state.apps = this.state.apps.filter((app) => !set.has(app.id));
    await this.save();
    return before - this.state.apps.length;
  }

  async setSettings(settings: Partial<CatalogSettings>): Promise<void> {
    this.ensureLoaded();
    this.state.settings = coerceSettings({
      ...this.state.settings,
      ...settings,
    });
    await this.save();
  }

  async setSoftLimit(config: Partial<SoftLimitConfig>): Promise<void> {
    this.ensureLoaded();
    this.state.softLimit = coerceSoftLimit({
      ...this.state.softLimit,
      ...config,
    });
    await this.save();
  }

  getApp(id: string): AppEntry | undefined {
    return this.state.apps.find((entry) => entry.id === id);
  }

  search(apps: readonly AppEntry[], query: string): AppEntry[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [...apps];
    return apps.filter(
      (app) =>
        app.name.toLowerCase().includes(needle) ||
        app.url.toLowerCase().includes(needle),
    );
  }

  filterApps(
    apps: readonly AppEntry[],
    filter: CatalogFilter,
  ): AppEntry[] {
    switch (filter) {
      case 'updatable':
        return apps.filter((app) => app.updateAvailable);
      case 'broken':
        return apps.filter((app) => app.status === 'broken');
      case 'recent':
        return apps.filter((app) => app.lastUsedAt !== null);
      case 'all':
      default:
        return [...apps];
    }
  }

  sortApps(apps: readonly AppEntry[], sort: CatalogSort): AppEntry[] {
    const copy = [...apps];
    switch (sort) {
      case 'created':
        copy.sort(
          (a, b) =>
            new Date(b.createdAt).getTime() -
            new Date(a.createdAt).getTime(),
        );
        break;
      case 'lastUsed':
        copy.sort((a, b) => {
          const at = a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : 0;
          const bt = b.lastUsedAt ? new Date(b.lastUsedAt).getTime() : 0;
          return bt - at;
        });
        break;
      case 'name':
      default:
        copy.sort((a, b) => a.name.localeCompare(b.name));
        break;
    }
    return copy;
  }

  /** Apply search, filter and sort in the plan's intended order. */
  query(
    query: string,
    filter: CatalogFilter,
    sort: CatalogSort,
  ): AppEntry[] {
    const filtered = this.filterApps(this.state.apps, filter);
    const searched = this.search(filtered, query);
    return this.sortApps(searched, sort);
  }

  softLimitStatus(): SoftLimitStatus {
    const count = this.state.apps.length;
    const { enabled, threshold, warnAt } = this.state.softLimit;
    return {
      enabled,
      count,
      threshold,
      warnAt,
      atWarnThreshold: enabled && count >= warnAt,
      atLimit: enabled && count >= threshold,
    };
  }
}
