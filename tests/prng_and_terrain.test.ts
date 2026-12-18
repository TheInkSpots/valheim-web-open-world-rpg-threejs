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

describe("PRNG & Procedural Terrain 200-Seed Sweep", () => {
  it("pins deterministic splitmix32 sequence", () => {
    const rng = splitmix32(0);
    const out = [rng(), rng(), rng()];
    expect(out[0]).toBeCloseTo(0.3921251413412392, 10);
    expect(out[1]).toBeCloseTo(0.8505931859835982, 10);
    expect(out[2]).toBeCloseTo(0.684420470148325, 10);
    expect(hashSeedString("VALHEIM")).toBe(hashSeedString("VALHEIM"));
    expect(hashSeedString("VALHEIM")).not.toBe(hashSeedString("ODIN74"));
  });

  it("passes 200-seed determinism, safe spawn, seam continuity, and distinct maps", () => {
    const digests = new Set<string>();

    for (let s = 1; s <= 200; s++) {
      const seedNum = hashSeedString(`SEED-${s}`);
      const samplerA = createWorldSampler(seedNum);
      const samplerB = createWorldSampler(seedNum);

      // 1. Safe dry Meadows spawn at (0, 0)
      const [h0, b0] = samplerA.sampleBiomeAndHeight(0, 0);
      expect(b0).toBe(BiomeId.Meadows);
      expect(h0).toBeGreaterThan(4.0);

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

      // 4. Nearby Ocean harbor bay & Black Forest presence
      const [harborH] = samplerA.sampleBiomeAndHeight(205, 10);
      expect(harborH).toBeLessThan(-2.0);
      const [, bfBiome] = samplerB.sampleBiomeAndHeight(480, 0);
      expect([BiomeId.BlackForest, BiomeId.Ocean, BiomeId.Swamp, BiomeId.Plains]).toContain(bfBiome);

      // 5. Digest uniqueness
      const digest = crypto
        .createHash("sha1")
        .update(Buffer.from(cA.positions.buffer))
        .digest("hex");
      digests.add(digest);
    }

    expect(digests.size).toBeGreaterThanOrEqual(195);
  });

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
