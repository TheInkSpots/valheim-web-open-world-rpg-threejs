import { describe, expect, it } from "vitest";
import {
  MemoryStorageBackend,
  NewerSaveError,
  SAVE_VERSION,
  SaveManager,
  WorldDeltaSaveData,
  ProfileSaveData,
} from "../src/persistence/SaveManager";

describe("Versioned Atomic Save/Load, .bak Corruption Recovery & Migration", () => {
  it("round-trips world delta and profile saves, falls back to .bak on truncated primary, and rejects newer versions", async () => {
    const mem = new MemoryStorageBackend();
    const saver = new SaveManager(mem);

    const makeWorld = (chopped: number[]): WorldDeltaSaveData => ({
      version: SAVE_VERSION,
      worldSeed: "VALHEIM",
      worldTime: 480,
      dayCount: 1,
      defeatedBosses: [0],
      hungBosses: [0],
      discoveredBossAltars: [0, 1],
      choppedTreeIds: chopped,
      collectedPickupIds: [101],
      carvedOreVoxels: { "300": ["0,0,0"] },
      zoneHeightDeltas: [{ key: "0,0", deltas: [[120, -45]], pathIndices: [[50, 200]] }],
      buildings: [{ zdoId: 100001, pieceTypeId: 3, pos: { x: 2, y: 8, z: 4 }, rotStep: 2 }],
      chests: [{ zdoId: 100002, revision: 1, slots: [{ itemId: "wood", qty: 15 }] }],
      ships: [{ zdoId: 100003, kind: "karve", pos: { x: 205, y: 0.2, z: 10 }, yawRad: 0 }],
    });

    const makeProfile = (hp: number): ProfileSaveData => ({
      version: SAVE_VERSION,
      name: "Ragnar",
      pos: { x: 2, y: 8.5, z: 4 },
      spawnPoint: { x: 0, y: 8.5, z: 4 },
      hp,
      stamina: 50,
      eitr: 0,
      slots: [{ itemId: "stone_axe", qty: 1 }],
      equipped: { weapon: "stone_axe", shield: null, chest: null, cape: null, utility: null },
      foods: [{ itemId: "raspberry", remainingSec: 400, maxDurationSec: 600 }],
      skills: { Axes: { level: 12, xp: 3.5 } },
      discoveredRecipes: ["stone_axe", "hammer"],
      activeForsakenPowerIdx: 0,
      exploredZones: ["0,0", "1,0"],
      mapPins: [{ id: "p1", label: "Home", x: 0, z: 0, kind: "custom" }],
    });

    await saver.saveBundle(makeWorld([10]), makeProfile(40), "slot.json");
    await saver.saveBundle(makeWorld([10, 20]), makeProfile(75), "slot.json"); // First save moved to .bak

    const loaded = await saver.loadBundle("slot.json");
    expect(loaded).not.toBeNull();
    expect(loaded!.profile.hp).toBe(75);
    expect(loaded!.world.choppedTreeIds).toEqual([10, 20]);
    expect(loaded!.world.chests[0].slots[0]).toEqual({ itemId: "wood", qty: 15 });

    // Truncate primary save to simulate mid-write crash -> must recover .bak (hp=40)
    await mem.writeText("slot.json", '{"version":1,"world":{"broken');
    const recovered = await saver.loadBundle("slot.json");
    expect(recovered).not.toBeNull();
    expect(recovered!.profile.hp).toBe(40);
    expect(recovered!.world.choppedTreeIds).toEqual([10]);

    // Newer version must throw NewerSaveError rather than half-loading
    await mem.writeText("slot.json", JSON.stringify({ version: 99, world: {}, profile: {} }));
    await expect(saver.loadBundle("slot.json")).rejects.toBeInstanceOf(NewerSaveError);
  });
});
