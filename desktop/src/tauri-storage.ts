import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Storage } from "./catalog";

function assertSafeName(name: string): void {
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) {
    throw new Error(`Unsafe catalog file name: ${name}`);
  }
}

/**
 * Storage backed by Tauri commands. The Rust side resolves the catalog
 * directory (app local data) and performs the file reads/writes.
 */
export class TauriStorage implements Storage {
  async readText(path: string): Promise<string | null> {
    assertSafeName(path);
    return invoke<string | null>("catalog_read", { name: path });
  }

  async writeText(path: string, text: string): Promise<void> {
    assertSafeName(path);
    await invoke("catalog_write", { name: path, contents: text });
  }

  async moveText(from: string, to: string): Promise<void> {
    assertSafeName(from);
    assertSafeName(to);
    await invoke("catalog_move", { from, to });
  }
}

/** In-memory storage used when running outside Tauri (browser dev). */
export class MemoryStorage implements Storage {
  private readonly files = new Map<string, string>();

  async readText(path: string): Promise<string | null> {
    return this.files.has(path) ? (this.files.get(path) as string) : null;
  }

  async writeText(path: string, text: string): Promise<void> {
    this.files.set(path, text);
  }

  async moveText(from: string, to: string): Promise<void> {
    const value = this.files.get(from);
    if (value === undefined) return;
    this.files.set(to, value);
    this.files.delete(from);
  }
}

export function createStorage(): Storage {
  return isTauri() ? new TauriStorage() : new MemoryStorage();
}
