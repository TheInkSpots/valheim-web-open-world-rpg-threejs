// Versioned Atomic Delta Save & Load (OPFS + localStorage fallback + .vweb Export/Import) (save-systems)
import { InventoryArray } from "../gameplay/InventoryAndCrafting";
import { SkillEntry } from "../gameplay/StatsAndSkills";

export const SAVE_VERSION = 1;

export class NewerSaveError extends Error {
  constructor(public readonly foundVersion: number) {
    super(`Save file version ${foundVersion} is newer than supported version ${SAVE_VERSION}`);
    this.name = "NewerSaveError";
  }
}

export interface WorldDeltaSaveData {
  version: number;
  worldSeed: string;
  worldTime: number;
  dayCount: number;
  defeatedBosses: number[];
  hungBosses: number[];
  discoveredBossAltars: number[];
  choppedTreeIds: number[];
  collectedPickupIds: number[];
  carvedOreVoxels: Record<string, string[]>;
  zoneHeightDeltas: Array<{
    key: string;
    deltas: Array<[number, number]>;
    pathIndices: Array<[number, number]>;
  }>;
  buildings: Array<{
    zdoId: number;
    pieceTypeId: number;
    pos: { x: number; y: number; z: number };
    rotStep: number;
    portalTag?: string;
  }>;
  chests: Array<{
    zdoId: number;
    revision: number;
    slots: InventoryArray;
  }>;
  ships: Array<{
    zdoId: number;
    kind: string;
    pos: { x: number; y: number; z: number };
    yawRad: number;
  }>;
}

export interface MapPin {
  id: string;
  label: string;
  x: number;
  z: number;
  kind: "custom" | "boss" | "death" | "portal";
}

export interface ProfileSaveData {
  version: number;
  name: string;
  pos: { x: number; y: number; z: number };
  spawnPoint: { x: number; y: number; z: number };
  hp: number;
  stamina: number;
  eitr: number;
  slots: InventoryArray;
  equipped: {
    weapon: string | null;
    shield: string | null;
    chest: string | null;
    cape: string | null;
    utility: string | null;
  };
  foods: Array<{ itemId: string; remainingSec: number; maxDurationSec: number }>;
  skills: Record<string, SkillEntry>;
  discoveredRecipes: string[];
  activeForsakenPowerIdx: number | null;
  exploredZones: string[];
  mapPins: MapPin[];
}

export interface FullVWebBundle {
  version: number;
  world: WorldDeltaSaveData;
  profile: ProfileSaveData;
}

export interface StorageBackend {
  writeText(key: string, value: string): Promise<void>;
  readText(key: string): Promise<string | null>;
  rename(fromKey: string, toKey: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

export class MemoryStorageBackend implements StorageBackend {
  public files = new Map<string, string>();
  async writeText(key: string, value: string): Promise<void> {
    this.files.set(key, value);
  }
  async readText(key: string): Promise<string | null> {
    return this.files.get(key) ?? null;
  }
  async rename(fromKey: string, toKey: string): Promise<void> {
    const val = this.files.get(fromKey);
    if (val === undefined) return;
    this.files.set(toKey, val);
    this.files.delete(fromKey);
  }
  async exists(key: string): Promise<boolean> {
    return this.files.has(key);
  }
}

export class BrowserStorageBackend implements StorageBackend {
  private prefix = "valheim_web_";
  private opfsDir: FileSystemDirectoryHandle | null = null;

  private async getOpfs(): Promise<FileSystemDirectoryHandle | null> {
    if (this.opfsDir) return this.opfsDir;
    try {
      if (typeof navigator !== "undefined" && navigator.storage?.getDirectory) {
        this.opfsDir = await navigator.storage.getDirectory();
        return this.opfsDir;
      }
    } catch {
      // OPFS blocked or unavailable; fallback to localStorage
    }
    return null;
  }

  async writeText(key: string, value: string): Promise<void> {
    const dir = await this.getOpfs();
    if (dir) {
      const fh = await dir.getFileHandle(key, { create: true });
      const writable = await fh.createWritable();
      await writable.write(value);
      await writable.close();
      return;
    }
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(this.prefix + key, value);
    }
  }

  async readText(key: string): Promise<string | null> {
    const dir = await this.getOpfs();
    if (dir) {
      try {
        const fh = await dir.getFileHandle(key);
        const file = await fh.getFile();
        return await file.text();
      } catch {
        // Fallback check localStorage in case prior save landed there
      }
    }
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem(this.prefix + key);
    }
    return null;
  }

  async rename(fromKey: string, toKey: string): Promise<void> {
    const content = await this.readText(fromKey);
    if (content === null) return;
    await this.writeText(toKey, content);
    const dir = await this.getOpfs();
    if (dir) {
      try {
        await dir.removeEntry(fromKey);
      } catch {
        // ignore
      }
    }
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(this.prefix + fromKey);
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.readText(key)) !== null;
  }
}

const MIGRATIONS: Record<number, (d: Record<string, unknown>) => Record<string, unknown>> = {
  // Future migrations v1 -> v2 -> ... live here forever
};

export function parseAndMigrateSave<T extends { version: number }>(rawJson: string): T {
  const data = JSON.parse(rawJson) as Record<string, unknown>;
  if (!data || typeof data !== "object") {
    throw new Error("Invalid save payload");
  }
  let v = Math.floor(Number(data.version ?? 1));
  if (!Number.isFinite(v) || v < 1) {
    throw new Error("Missing save version");
  }
  if (v > SAVE_VERSION) {
    throw new NewerSaveError(v);
  }
  while (v < SAVE_VERSION) {
    const mig = MIGRATIONS[v];
    if (mig) {
      Object.assign(data, mig(data));
    }
    v++;
    data.version = v;
  }
  data.version = SAVE_VERSION;
  return data as unknown as T;
}

export class SaveManager {
  private autosaveCooldown = 60.0;

  constructor(private backend: StorageBackend = new BrowserStorageBackend()) {}

  public async saveAtomic(key: string, data: { version: number }): Promise<void> {
    const payload = JSON.stringify({ ...data, version: SAVE_VERSION });
    const tmpKey = `${key}.tmp`;
    const bakKey = `${key}.bak`;

    await this.backend.writeText(tmpKey, payload);
    if (await this.backend.exists(key)) {
      await this.backend.rename(key, bakKey);
    }
    await this.backend.rename(tmpKey, key);
  }

  public async loadAtomic<T extends { version: number }>(key: string): Promise<T | null> {
    for (const candidate of [key, `${key}.bak`]) {
      const raw = await this.backend.readText(candidate);
      if (!raw) continue;
      try {
        return parseAndMigrateSave<T>(raw);
      } catch (err) {
        if (err instanceof NewerSaveError) throw err;
        // Corrupted primary JSON: fall back to .bak!
      }
    }
    return null;
  }

  public async saveBundle(
    world: WorldDeltaSaveData,
    profile: ProfileSaveData,
    slotKey = "autosave_bundle.json"
  ): Promise<void> {
    const bundle: FullVWebBundle = {
      version: SAVE_VERSION,
      world,
      profile,
    };
    await this.saveAtomic(slotKey, bundle);
  }

  public async loadBundle(slotKey = "autosave_bundle.json"): Promise<FullVWebBundle | null> {
    return this.loadAtomic<FullVWebBundle>(slotKey);
  }

  public tickAutosave(dt: number, inCombat: boolean, onDue: () => void): void {
    this.autosaveCooldown -= dt;
    if (this.autosaveCooldown <= 0 && !inCombat) {
      this.autosaveCooldown = 60.0;
      onDue();
    }
  }

  public exportVWebFile(bundle: FullVWebBundle): void {
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `valheim-${bundle.world.worldSeed || "world"}.vweb`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
}
