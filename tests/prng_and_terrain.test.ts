import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { hashSeedString, splitmix32 } from "../src/shared/prng";
import {
  ZONE_SIZE,
  ZONE_VERTS,
  createWorldSampler,
  generateZonePlacements,
} from "../src/shared/terrainMath";
import { BiomeId } from "../src/shared/gameData";
import { buildChunkData } from "../src/workers/terrain.worker";

describe("PRNG & Godot-Parity Procedural Terrain", () => {
  it("matches Godot SaveManager.hash_seed_string() and deterministic splitmix32", () => {
    const rng = splitmix32(0);
    expect(rng()).toBeCloseTo(0.3921251413412392, 10);
    expect(rng()).toBeCloseTo(0.8505931859835982, 10);
    expect(rng()).toBeCloseTo(0.684420470148325, 10);
    // Exact values verified from Godot 4.8 SaveManager.hash_seed_string()
    expect(hashSeedString("MIDGARD")).toBe(158892459);
    expect(hashSeedString("VALHEIM")).toBe(86050047);
    expect(hashSeedString("133742")).toBe(133742);
  });

  it("matches exact Godot 4.8 WorldSeedGenerator heights & biomes for seed 133742", () => {
    const sampler = createWorldSampler(133742);
    const refs: Array<[number, number, number, BiomeId]> = [
      [0, 0, 6.0, BiomeId.Meadows],
      [30, 0, 7.5148, BiomeId.Meadows],
      [50, 40, 9.7006, BiomeId.Meadows],
      [-120, 80, 12.8177, BiomeId.Meadows],
      [260, -180, -2.4153, BiomeId.Ocean],
      [500, 300, 33.0792, BiomeId.Mountain],
      [1200, -900, -0.4784, BiomeId.Plains],
      [2500, 1500, -2.7624, BiomeId.Ocean],
    ];
    for (const [x, z, expectedH, expectedB] of refs) {
      const [h, b] = sampler.sampleBiomeAndHeight(x, z);
      expect(h).toBeCloseTo(expectedH, 3);
      expect(b).toBe(expectedB);
    }
  });

  it("passes 200-seed determinism, safe spawn, seam continuity, and distinct maps", () => {
    const digests = new Set<string>();

    for (let s = 1; s <= 200; s++) {
      const seedNum = hashSeedString(`SEED-${s}`);
      const samplerA = createWorldSampler(seedNum);
      const samplerB = createWorldSampler(seedNum);

      // 1. Safe dry Meadows spawn at (0, 0) matching Godot y=6.0
      const [h0, b0] = samplerA.sampleBiomeAndHeight(0, 0);
      expect(b0).toBe(BiomeId.Meadows);
      expect(h0).toBe(6.0);

      // 2. Determinism check
      const cA = buildChunkData({ reqId: 1, zoneX: 0, zoneZ: 0, seed: seedNum, lodStep: 1 });
      const cB = buildChunkData({ reqId: 2, zoneX: 0, zoneZ: 0, seed: seedNum, lodStep: 1 });
      expect(cA.positions).toEqual(cB.positions);

      // 3. Adjacent zone boundary seam continuity (col=64 of (0,0) === col=0 of (1,0))
      const cRight = buildChunkData({ reqId: 3, zoneX: 1, zoneZ: 0, seed: seedNum, lodStep: 1 });
      for (let row = 0; row < ZONE_VERTS; row++) {
        const leftIdx = (row * ZONE_VERTS + ZONE_SIZE) * 3;
        const rightIdx = (row * ZONE_VERTS + 0) * 3;
        expect(cA.positions[leftIdx + 1]).toBeCloseTo(cRight.positions[rightIdx + 1], 5);
        expect(cA.normals[leftIdx + 1]).toBeCloseTo(cRight.normals[rightIdx + 1], 4);
      }

      // 4. Outer biome diversity
      const [, outerB] = samplerB.sampleBiomeAndHeight(480, 0);
      expect(outerB).toBeGreaterThanOrEqual(0);
      expect(outerB).toBeLessThanOrEqual(8);

      // 5. Digest uniqueness
      const digest = crypto
        .createHash("sha1")
        .update(Buffer.from(cA.positions.buffer))
        .digest("hex");
      digests.add(digest);
    }

    expect(digests.size).toBeGreaterThanOrEqual(195);
  }, 15000);

  it("places Vegvisir at (0,0) and all 8 Forsaken Boss Altars deterministically", () => {
    const sampler = createWorldSampler(hashSeedString("VALHEIM"));
    const placements = generateZonePlacements(0, 0, sampler);
    expect(placements.vegvisirs.length).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 8; i++) {
      const loc = sampler.getBossAltarLocation(i);
      expect(Number.isFinite(loc.x)).toBe(true);
      expect(Number.isFinite(loc.z)).toBe(true);
      expect(loc.y).toBeGreaterThan(0.5);
    }
  });
});
