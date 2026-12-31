import { describe, expect, it } from 'vitest';
import {
  AppCatalog,
  CATALOG_FILE,
  BACKUP_FILE,
  type Storage,
} from './catalog';

class MemoryStorage implements Storage {
  files = new Map<string, string>();
  writes: string[] = [];

  async readText(path: string): Promise<string | null> {
    return this.files.has(path) ? (this.files.get(path) as string) : null;
  }

  async writeText(path: string, text: string): Promise<void> {
    this.files.set(path, text);
    this.writes.push(path);
  }

  async moveText(from: string, to: string): Promise<void> {
    const value = this.files.get(from);
    if (value === undefined) return;
    this.files.set(to, value);
    this.files.delete(from);
  }
}

async function makeCatalog(storage = new MemoryStorage()) {
  const catalog = new AppCatalog(storage, 'catalog');
  await catalog.load();
  return { catalog, storage };
}

describe('AppCatalog CRUD', () => {
  it('adds apps and persists them', async () => {
    const { catalog, storage } = await makeCatalog();
    const app = await catalog.addApp({ name: 'Notion', url: 'https://notion.so' });
    expect(app.id).toBeTruthy();
    expect(catalog.apps).toHaveLength(1);
    expect(storage.files.get('catalog/' + CATALOG_FILE)).toContain('Notion');
  });

  it('rejects duplicate names and urls', async () => {
    const { catalog } = await makeCatalog();
    await catalog.addApp({ name: 'Notion', url: 'https://notion.so' });
    await expect(
      catalog.addApp({ name: 'notion ', url: 'https://other.example' }),
    ).rejects.toThrow(/already exists/i);
    await expect(
      catalog.addApp({ name: 'Other', url: 'https://NOTION.so' }),
    ).rejects.toThrow(/already exists/i);
  });

  it('updates and keeps uniqueness', async () => {
    const { catalog } = await makeCatalog();
    const a = await catalog.addApp({ name: 'A', url: 'https://a.example' });
    await catalog.addApp({ name: 'B', url: 'https://b.example' });
    await catalog.updateApp(a.id, { name: 'A2', status: 'broken' });
    expect(catalog.getApp(a.id)?.name).toBe('A2');
    expect(catalog.getApp(a.id)?.status).toBe('broken');
    await expect(catalog.updateApp(a.id, { name: 'B' })).rejects.toThrow(
      /already exists/i,
    );
  });

  it('removes apps individually and in bulk', async () => {
    const { catalog } = await makeCatalog();
    const a = await catalog.addApp({ name: 'A', url: 'https://a.example' });
    const b = await catalog.addApp({ name: 'B', url: 'https://b.example' });
    const c = await catalog.addApp({ name: 'C', url: 'https://c.example' });
    await catalog.removeApp(a.id);
    expect(catalog.apps.map((x) => x.id)).toEqual([b.id, c.id]);
    const removed = await catalog.removeApps([b.id, c.id]);
    expect(removed).toBe(2);
    expect(catalog.apps).toHaveLength(0);
  });
});

describe('AppCatalog migration', () => {
  it('migrates a legacy array, marks apps active, keeps a backup', async () => {
    const storage = new MemoryStorage();
    const legacy = JSON.stringify([
      {
        name: 'Legacy',
        url: 'https://legacy.example',
        license: 'pro',
        appCount: 2,
        status: undefined,
      },
    ]);
    const catalog = new AppCatalog(storage, 'catalog');
    await catalog.migrateFromLegacy(legacy);
    expect(storage.files.get('catalog/' + BACKUP_FILE)).toBe(legacy);
    expect(catalog.apps).toHaveLength(1);
    expect(catalog.apps[0].name).toBe('Legacy');
    expect(catalog.apps[0].status).toBe('installed');
    expect(JSON.stringify(catalog.apps[0])).not.toContain('license');
    expect(JSON.stringify(catalog.apps[0])).not.toContain('appCount');
  });

  it('does not restrict the app count after migration', async () => {
    const storage = new MemoryStorage();
    const legacy = JSON.stringify(
      Array.from({ length: 5 }, (_, i) => ({
        name: `App ${i}`,
        url: `https://app${i}.example`,
      })),
    );
    const { catalog } = await makeCatalog(storage);
    await catalog.migrateFromLegacy(legacy);
    expect(catalog.apps).toHaveLength(5);
    await catalog.addApp({ name: 'Sixth', url: 'https://six.example' });
    expect(catalog.apps).toHaveLength(6);
  });

  it('recovers from a corrupt catalog on load', async () => {
    const storage = new MemoryStorage();
    storage.files.set('catalog/' + CATALOG_FILE, '{not json');
    const catalog = new AppCatalog(storage, 'catalog');
    await catalog.load();
    expect(catalog.apps).toHaveLength(0);
    expect(storage.files.get('catalog/' + BACKUP_FILE)).toBe('{not json');
  });
});

describe('AppCatalog search, filter, sort', () => {
  async function seed() {
    const { catalog } = await makeCatalog();
    const alpha = await catalog.addApp({ name: 'Alpha', url: 'https://alpha.example' });
    const beta = await catalog.addApp({ name: 'Beta', url: 'https://beta.example' });
    const gamma = await catalog.addApp({ name: 'Gamma', url: 'https://gamma.example' });
    await catalog.updateApp(beta.id, {
      updateAvailable: true,
      status: 'broken',
      lastUsedAt: '2026-01-02T00:00:00.000Z',
    });
    await catalog.updateApp(alpha.id, { lastUsedAt: '2026-01-01T00:00:00.000Z' });
    return { catalog, alpha, beta, gamma };
  }

  it('searches by name and url', async () => {
    const { catalog, beta } = await seed();
    expect(catalog.search(catalog.apps, 'beta').map((a) => a.id)).toEqual([beta.id]);
    expect(catalog.search(catalog.apps, 'gamma.example').map((a) => a.name)).toEqual(['Gamma']);
    expect(catalog.search(catalog.apps, '')).toHaveLength(3);
  });

  it('filters by updatable, broken and recent', async () => {
    const { catalog, beta } = await seed();
    expect(catalog.filterApps(catalog.apps, 'updatable').map((a) => a.id)).toEqual([beta.id]);
    expect(catalog.filterApps(catalog.apps, 'broken').map((a) => a.id)).toEqual([beta.id]);
    expect(catalog.filterApps(catalog.apps, 'recent')).toHaveLength(2);
    expect(catalog.filterApps(catalog.apps, 'all')).toHaveLength(3);
  });

  it('sorts by name, created and last used', async () => {
    const { catalog } = await seed();
    expect(catalog.sortApps(catalog.apps, 'name').map((a) => a.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
    ]);
    const lastUsed = catalog.sortApps(catalog.apps, 'lastUsed');
    expect(lastUsed[0].name).toBe('Beta');
    const created = catalog.sortApps(catalog.apps, 'created');
    expect(created).toHaveLength(3);
  });

  it('combines filter, search and sort via query()', async () => {
    const { catalog } = await seed();
    const result = catalog.query('beta', 'updatable', 'name');
    expect(result.map((a) => a.name)).toEqual(['Beta']);
  });
});

describe('AppCatalog settings and soft limit', () => {
  it('persists view, filter and sort settings', async () => {
    const storage = new MemoryStorage();
    const { catalog } = await makeCatalog(storage);
    await catalog.setSettings({ view: 'list', filter: 'broken', sort: 'lastUsed' });
    const restored = new AppCatalog(storage, 'catalog');
    await restored.load();
    expect(restored.settings).toEqual({
      view: 'list',
      filter: 'broken',
      sort: 'lastUsed',
    });
  });

  it('has soft limit disabled by default and warns without blocking', async () => {
    const { catalog } = await makeCatalog();
    expect(catalog.softLimit).toEqual({ enabled: false, threshold: 10, warnAt: 8 });
    for (let i = 0; i < 11; i += 1) {
      await catalog.addApp({ name: `App ${i}`, url: `https://app${i}.example` });
    }
    const status = catalog.softLimitStatus();
    expect(status.enabled).toBe(false);
    expect(status.atLimit).toBe(false);
    expect(catalog.apps).toHaveLength(11);
  });

  it('warns at warnAt and flags limit when enabled, still allowing creation', async () => {
    const { catalog } = await makeCatalog();
    await catalog.setSoftLimit({ enabled: true, threshold: 3, warnAt: 2 });
    await catalog.addApp({ name: 'One', url: 'https://one.example' });
    expect(catalog.softLimitStatus().atWarnThreshold).toBe(false);
    await catalog.addApp({ name: 'Two', url: 'https://two.example' });
    expect(catalog.softLimitStatus().atWarnThreshold).toBe(true);
    await catalog.addApp({ name: 'Three', url: 'https://three.example' });
    expect(catalog.softLimitStatus().atLimit).toBe(true);
    // Creation is never blocked by the soft limit.
    await catalog.addApp({ name: 'Four', url: 'https://four.example' });
    expect(catalog.apps).toHaveLength(4);
  });
});
