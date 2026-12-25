// Deterministic World Terrain, Biome Masking & Zone Prop/Resource/Altar/Dungeon Placements
// Matches Godot 4.8 features/world/world_seed_generator.gd heightfield & biomes!
import { BiomeId, FORSAKEN_BOSSES, CREATURES } from "./gameData";
import { GodotFastNoiseLite } from "./godotNoise";
import { hashCoords, splitmix32 } from "./prng";

export const ZONE_SIZE = 64;
export const ZONE_VERTS = 65;
export const VERT_COUNT = ZONE_VERTS * ZONE_VERTS; // 4225
export const WORLD_RADIUS = 10000;
export const WATERFALL_START = 9650;
export const WATER_LEVEL = 0.0;

export interface ZoneTreePlacement {
  zdoId: number;
  kind: "beech" | "oak" | "birch" | "pine" | "fir" | "swamp_tree" | "yggdrasil_shoot" | "ash_tree";
  x: number;
  y: number;
  z: number;
  scale: number;
  hp: number;
  woodType: "wood" | "core_wood" | "fine_wood" | "ancient_bark" | "yggdrasil_wood" | "ashwood";
  qty: number;
  requiredTier?: number;
}

export interface ZonePickupPlacement {
  zdoId: number;
  item: "raspberry" | "mushroom" | "red_mushroom" | "stone" | "flint" | "honey" | "blueberry" | "thistle" | "cloudberry" | "flax" | "barley" | "ancient_seed" | "withered_bone" | "dragon_egg" | "jotunn_heart";
  x: number;
  y: number;
  z: number;
  qty: number;
}

export interface ZoneOrePlacement {
  zdoId: number;
  oreKind: "stone" | "copper_ore" | "tin_ore" | "scrap_iron" | "silver_ore" | "black_metal_scrap" | "black_marble" | "flametal_ore" | "frost_alloy";
  originX: number;
  originY: number;
  originZ: number;
  voxelSize: number;
  requiredTier?: number;
  gridCoords: Int32Array;
}

export interface ZoneAltarPlacement {
  zdoId: number;
  bossIndex: number;
  x: number;
  y: number;
  z: number;
}

export interface ZoneVegvisirPlacement {
  zdoId: number;
  targetBossIndex: number;
  x: number;
  y: number;
  z: number;
}

export interface ZoneDungeonPlacement {
  zdoId: number;
  dungeonType: "burial_chamber" | "sunken_crypt" | "frost_cave" | "infested_mine";
  x: number;
  y: number;
  z: number;
  rotY: number;
}

export interface ZoneEnemySpawn {
  zdoId: number;
  creatureId: string;
  x: number;
  y: number;
  z: number;
  stars: 0 | 1 | 2;
}

export interface ZonePlacementData {
  zoneX: number;
  zoneZ: number;
  trees: ZoneTreePlacement[];
  pickups: ZonePickupPlacement[];
  ores: ZoneOrePlacement[];
  altars: ZoneAltarPlacement[];
  vegvisirs: ZoneVegvisirPlacement[];
  dungeons: ZoneDungeonPlacement[];
  spawns: ZoneEnemySpawn[];
}

export interface WorldSampler {
  seed: number;
  sampleBiomeAndHeight: (wx: number, wz: number) => [number, BiomeId];
  sampleBiomeAndHeightInto: (wx: number, wz: number, out: [number, BiomeId]) => void;
  sampleHeightOnly: (wx: number, wz: number) => number;
  sampleBiomeBlend: (wx: number, wz: number) => {
    biomeA: BiomeId;
    biomeB: BiomeId;
    blend: number;
  };
  getBossAltarLocation: (bossIndex: number) => { x: number; y: number; z: number };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function createWorldSampler(seed: number): WorldSampler {
  // Exact 7 decorrelated FastNoiseLite layers matching Godot world_seed_generator.gd
  const continentNoise = new GodotFastNoiseLite(seed, "simplex_smooth", 0.0012, 5);
  const warpNoise = new GodotFastNoiseLite(seed + 53, "simplex_smooth", 0.0022, 2);
  const detailNoise = new GodotFastNoiseLite(seed + 101, "perlin", 0.015, 4);
  const mountainNoise = new GodotFastNoiseLite(seed + 207, "simplex_smooth", 0.0011, 3);
  const biomeNoise = new GodotFastNoiseLite(seed + 313, "simplex_smooth", 0.0011, 3);
  const riverNoise = new GodotFastNoiseLite(seed + 419, "simplex_smooth", 0.0018, 2);
  const tempNoise = new GodotFastNoiseLite(seed + 521, "simplex_smooth", 0.0013, 2);

  const sampleHeightOnly = (x: number, z: number): number => {
    const dist = Math.sqrt(x * x + z * z);
    // Waterfall edge drop-off at rim of the 10km disc
    if (dist > WATERFALL_START) {
      const edgeT = clamp((dist - WATERFALL_START) / (WORLD_RADIUS - WATERFALL_START), 0, 1);
      return lerp(-6.0, -90.0, edgeT * edgeT);
    }

    // Flat central Sacrificial Stones clearing (r < 24m)
    if (dist < 24.0) return 6.0;

    const spawnIslandBoost = clamp(1.0 - dist / 240.0, 0, 1) * 11.5;
    const sx = x + warpNoise.getNoise2D(x, z) * 95.0;
    const sz = z + warpNoise.getNoise2D(x + 731.7, z - 519.3) * 95.0;

    const continent = continentNoise.getNoise2D(sx, sz);
    const detail = detailNoise.getNoise2D(sx, sz) * 5.2;
    const mVal = (mountainNoise.getNoise2D(x, z) + 1.0) * 0.5;

    let baseH = continent * 24.0 + detail + spawnIslandBoost;

    // Subtle stepped plateau bluffs on mid-elevation hills
    if (dist > 60.0 && baseH > 7.5 && baseH < 22.0) {
      const terraced = Math.round(baseH / 4.5) * 4.5;
      baseH = lerp(baseH, terraced, 0.22);
    }

    // Broad, walkable snow mountain massifs
    if (dist > 280.0 && baseH > 1.0 && mVal > 0.12) {
      const mT = clamp((mVal - 0.12) / 0.72, 0, 1);
      const mountainWeight = mT * mT * (3.0 - 2.0 * mT);
      const distBlend = clamp((dist - 280.0) / 140.0, 0, 1);
      const landBlend = clamp((baseH - 1.0) / 5.0, 0, 1);
      baseH += mountainWeight * 38.0 * distBlend * landBlend;
      baseH -= detail * (1.0 - lerp(1.0, 0.55, mountainWeight));
    }

    // Winding navigable river channels carved through lowlands
    if (dist > 56.0 && baseH < 14.0) {
      const rv = Math.abs(riverNoise.getNoise2D(sx, sz));
      if (rv < 0.085) {
        const bankT = 1.0 - rv / 0.085;
        const smoothBank = bankT * bankT * (3.0 - 2.0 * bankT);
        const fadeSpawn = clamp((dist - 56.0) / 48.0, 0, 1);
        const fadeAlt = clamp((14.0 - baseH) / 6.0, 0, 1);
        baseH = lerp(baseH, -2.4, smoothBank * fadeSpawn * fadeAlt);
      }
    }

    // Smooth blend out of Sacrificial Stones clearing
    if (dist < 44.0) {
      const blend = clamp((dist - 24.0) / 20.0, 0, 1);
      baseH = lerp(6.0, baseH, blend * blend * (3.0 - 2.0 * blend));
    }

    return baseH;
  };

  const sampleBiomeWithWarp = (x: number, z: number, h: number, sx: number, sz: number): BiomeId => {
    if (h < WATER_LEVEL - 0.6) return BiomeId.Ocean;

    const dist = Math.sqrt(x * x + z * z);
    if (dist < 140.0) return BiomeId.Meadows;

    // Polar caps: Deep North (-Z) and Ashlands (+Z) matching Godot
    if (dist > 4800.0 && z < -2800.0) return BiomeId.DeepNorth;
    if (dist > 4800.0 && z > 2800.0) return BiomeId.Ashlands;

    if (h > 20.0 && dist > 280.0) return BiomeId.Mountain;

    const moisture = biomeNoise.getNoise2D(sx, sz);
    const temp = tempNoise.getNoise2D(sx + 191.3, sz + 377.9);

    if (dist < 460.0) {
      return moisture + temp * 0.35 > -0.08 ? BiomeId.BlackForest : BiomeId.Meadows;
    }
    if (dist < 1350.0) {
      if (h < 4.5 && moisture > 0.08) return BiomeId.Swamp;
      if (moisture < -0.28 && temp > -0.15) return BiomeId.Meadows;
      if (moisture > 0.30 && temp < 0.25) return BiomeId.Swamp;
      return BiomeId.BlackForest;
    }
    if (dist < 2700.0) {
      if (h < 4.2 && moisture > 0.12) return BiomeId.Swamp;
      if (moisture > 0.28 && temp < 0.05) return BiomeId.BlackForest;
      if (moisture < -0.18 || temp > 0.12) return BiomeId.Plains;
      return temp < -0.12 ? BiomeId.Swamp : BiomeId.Plains;
    }
    return moisture > -0.10 || temp < 0.08 ? BiomeId.Mistlands : BiomeId.Plains;
  };

  const sampleBiomeAndHeightInto = (wx: number, wz: number, out: [number, BiomeId]): void => {
    const dist = Math.sqrt(wx * wx + wz * wz);
    if (dist < 24.0) {
      out[0] = 6.0;
      out[1] = BiomeId.Meadows;
      return;
    }
    if (dist > WATERFALL_START) {
      const edgeT = clamp((dist - WATERFALL_START) / (WORLD_RADIUS - WATERFALL_START), 0, 1);
      out[0] = lerp(-6.0, -90.0, edgeT * edgeT);
      out[1] = BiomeId.Ocean;
      return;
    }
    const sx = wx + warpNoise.getNoise2D(wx, wz) * 95.0;
    const sz = wz + warpNoise.getNoise2D(wx + 731.7, wz - 519.3) * 95.0;
    const spawnIslandBoost = clamp(1.0 - dist / 240.0, 0, 1) * 11.5;
    const continent = continentNoise.getNoise2D(sx, sz);
    const detail = detailNoise.getNoise2D(sx, sz) * 5.2;
    let baseH = continent * 24.0 + detail + spawnIslandBoost;

    if (dist > 60.0 && baseH > 7.5 && baseH < 22.0) {
      const terraced = Math.round(baseH / 4.5) * 4.5;
      baseH = lerp(baseH, terraced, 0.22);
    }
    if (dist > 280.0 && baseH > 1.0) {
      const mVal = (mountainNoise.getNoise2D(wx, wz) + 1.0) * 0.5;
      if (mVal > 0.12) {
        const mT = clamp((mVal - 0.12) / 0.72, 0, 1);
        const mountainWeight = mT * mT * (3.0 - 2.0 * mT);
        const distBlend = clamp((dist - 280.0) / 140.0, 0, 1);
        const landBlend = clamp((baseH - 1.0) / 5.0, 0, 1);
        baseH += mountainWeight * 38.0 * distBlend * landBlend;
        baseH -= detail * (1.0 - lerp(1.0, 0.55, mountainWeight));
      }
    }
    if (dist > 56.0 && baseH < 14.0) {
      const rv = Math.abs(riverNoise.getNoise2D(sx, sz));
      if (rv < 0.085) {
        const bankT = 1.0 - rv / 0.085;
        const smoothBank = bankT * bankT * (3.0 - 2.0 * bankT);
        const fadeSpawn = clamp((dist - 56.0) / 48.0, 0, 1);
        const fadeAlt = clamp((14.0 - baseH) / 6.0, 0, 1);
        baseH = lerp(baseH, -2.4, smoothBank * fadeSpawn * fadeAlt);
      }
    }
    if (dist < 44.0) {
      const blend = clamp((dist - 24.0) / 20.0, 0, 1);
      baseH = lerp(6.0, baseH, blend * blend * (3.0 - 2.0 * blend));
    }

    out[0] = baseH;
    out[1] = sampleBiomeWithWarp(wx, wz, baseH, sx, sz);
  };

  const sampleBiomeAndHeight = (wx: number, wz: number): [number, BiomeId] => {
    const out: [number, BiomeId] = [0, BiomeId.Meadows];
    sampleBiomeAndHeightInto(wx, wz, out);
    return out;
  };

  const sampleBiomeBlend = (
    wx: number,
    wz: number
  ): { biomeA: BiomeId; biomeB: BiomeId; blend: number } => {
    const [, centerBiome] = sampleBiomeAndHeight(wx, wz);
    const step = 10;
    const neighbors: BiomeId[] = [
      sampleBiomeAndHeight(wx + step, wz)[1],
      sampleBiomeAndHeight(wx - step, wz)[1],
      sampleBiomeAndHeight(wx, wz + step)[1],
      sampleBiomeAndHeight(wx, wz - step)[1],
    ];
    let diffBiome = centerBiome;
    let diffCount = 0;
    for (const nb of neighbors) {
      if (nb !== centerBiome) {
        diffBiome = nb;
        diffCount++;
      }
    }
    return {
      biomeA: centerBiome,
      biomeB: diffBiome,
      blend: diffCount > 0 ? Math.min(0.45, diffCount * 0.12) : 0,
    };
  };

  // Precompute deterministic Forsaken Altar positions matching Godot's radial bands
  const altarPositions = new Map<number, { x: number; y: number; z: number }>();
  const ALTAR_BANDS: Array<{ rMin: number; rMax: number; aMin: number; aMax: number }> = [
    { rMin: 80, rMax: 135, aMin: 0, aMax: Math.PI * 2 },
    { rMin: 280, rMax: 440, aMin: 0, aMax: Math.PI * 2 },
    { rMin: 750, rMax: 1150, aMin: 0, aMax: Math.PI * 2 },
    { rMin: 1300, rMax: 1900, aMin: 0, aMax: Math.PI * 2 },
    { rMin: 2100, rMax: 2700, aMin: 0, aMax: Math.PI * 2 },
    { rMin: 3200, rMax: 4100, aMin: 0, aMax: Math.PI * 2 },
    { rMin: 5200, rMax: 6400, aMin: 0.9, aMax: 2.2 },
    { rMin: 5200, rMax: 6400, aMin: -2.2, aMax: -0.9 },
  ];

  const computeAltarPos = (bossIndex: number): { x: number; y: number; z: number } => {
    const existing = altarPositions.get(bossIndex);
    if (existing) return existing;

    const band = ALTAR_BANDS[bossIndex] ?? ALTAR_BANDS[0];
    const rng = splitmix32((seed ^ (0xb055 + bossIndex * 7919)) >>> 0);
    let best = { x: 0, y: 6, z: 0 };
    let found = false;

    for (let attempt = 0; attempt < 64; attempt++) {
      const r = band.rMin + rng() * (band.rMax - band.rMin);
      const ang = band.aMin + rng() * (band.aMax - band.aMin);
      const wx = Math.cos(ang) * r;
      const wz = Math.sin(ang) * r;
      const wy = sampleHeightOnly(wx, wz);
      if (wy >= WATER_LEVEL + 1.5) {
        best = { x: Math.round(wx), y: wy, z: Math.round(wz) };
        found = true;
        break;
      }
    }
    if (!found) {
      const wx = Math.cos(band.aMin) * band.rMin;
      const wz = Math.sin(band.aMin) * band.rMin;
      best = { x: Math.round(wx), y: Math.max(2.0, sampleHeightOnly(wx, wz)), z: Math.round(wz) };
    }
    altarPositions.set(bossIndex, best);
    return best;
  };

  for (let i = 0; i < FORSAKEN_BOSSES.length; i++) {
    computeAltarPos(i);
  }

  return {
    seed,
    sampleBiomeAndHeight,
    sampleBiomeAndHeightInto,
    sampleHeightOnly,
    sampleBiomeBlend,
    getBossAltarLocation: (bossIndex: number) => computeAltarPos(bossIndex),
  };
}

function buildOreVoxels(
  oreKind: ZoneOrePlacement["oreKind"],
  rng: () => number
): Int32Array {
  const rx = oreKind === "copper_ore" ? 5 : 3;
  const ry = oreKind === "copper_ore" ? 4 : 3;
  const rz = oreKind === "copper_ore" ? 5 : 3;
  const coords: number[] = [];
  for (let x = -rx; x <= rx; x++) {
    for (let y = -1; y <= ry; y++) {
      for (let z = -rz; z <= rz; z++) {
        const nx = x / rx;
        const ny = (y + 1) / (ry + 1);
        const nz = z / rz;
        if (nx * nx + ny * ny + nz * nz <= 0.95 + rng() * 0.25) {
          coords.push(x, y, z);
        }
      }
    }
  }
  return new Int32Array(coords);
}

export function generateZonePlacements(
  zoneX: number,
  zoneZ: number,
  sampler: WorldSampler
): ZonePlacementData {
  const zoneHash = hashCoords(sampler.seed, zoneX, zoneZ, 0x771);
  const rng = splitmix32(zoneHash);
  const baseX = zoneX * ZONE_SIZE;
  const baseZ = zoneZ * ZONE_SIZE;

  const trees: ZoneTreePlacement[] = [];
  const pickups: ZonePickupPlacement[] = [];
  const ores: ZoneOrePlacement[] = [];
  const altars: ZoneAltarPlacement[] = [];
  const vegvisirs: ZoneVegvisirPlacement[] = [];
  const dungeons: ZoneDungeonPlacement[] = [];
  const spawns: ZoneEnemySpawn[] = [];

  let localIdx = 1;
  const nextZdoId = () => (((zoneHash & 0xfffff) * 256) + localIdx++) >>> 0;

  // Check Forsaken Altars inside this zone
  for (let b = 0; b < FORSAKEN_BOSSES.length; b++) {
    const loc = sampler.getBossAltarLocation(b);
    if (
      loc.x >= baseX &&
      loc.x < baseX + ZONE_SIZE &&
      loc.z >= baseZ &&
      loc.z < baseZ + ZONE_SIZE
    ) {
      altars.push({
        zdoId: (900000 + b) >>> 0,
        bossIndex: b,
        x: loc.x,
        y: loc.y,
        z: loc.z,
      });
    }
  }

  // Vegvisir stone for Eikthyr right at Sacrificial Stones (zone 0,0)
  if (zoneX === 0 && zoneZ === 0) {
    const vx = 14;
    const vz = -12;
    const [vy] = sampler.sampleBiomeAndHeight(vx, vz);
    vegvisirs.push({ zdoId: 800000, targetBossIndex: 0, x: vx, y: vy, z: vz });
  }

  // Deterministic Dungeon Entrances (3x3 chunk grid >= 192m spacing, matching Godot)
  const modX = ((zoneX % 3) + 3) % 3;
  const modZ = ((zoneZ % 3) + 3) % 3;
  if (modX === 1 && modZ === 1) {
    const drng = splitmix32(hashCoords(sampler.seed, zoneX, zoneZ, 0xd106));
    if (drng() < 0.65) {
      const wx = baseX + 18 + drng() * (ZONE_SIZE - 36);
      const wz = baseZ + 18 + drng() * (ZONE_SIZE - 36);
      if (Math.hypot(wx, wz) >= 160) {
        const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
        if (wy >= 1.2) {
          let dtype: ZoneDungeonPlacement["dungeonType"] | null = null;
          if (biome === BiomeId.BlackForest) dtype = "burial_chamber";
          else if (biome === BiomeId.Swamp) dtype = "sunken_crypt";
          else if (biome === BiomeId.Mountain) dtype = "frost_cave";
          else if (biome === BiomeId.Mistlands) dtype = "infested_mine";
          if (dtype) {
            dungeons.push({
              zdoId: nextZdoId(),
              dungeonType: dtype,
              x: wx,
              y: wy,
              z: wz,
              rotY: drng() * Math.PI * 2,
            });
          }
        }
      }
    }
  }

  // Trees (16 attempts per land zone)
  for (let i = 0; i < 16; i++) {
    const wx = baseX + 4 + rng() * (ZONE_SIZE - 8);
    const wz = baseZ + 4 + rng() * (ZONE_SIZE - 8);
    if (Math.hypot(wx, wz) < 28) continue;

    const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
    if (wy < 1.0 || biome === BiomeId.Ocean || biome === BiomeId.DeepNorth) continue;

    let kind: ZoneTreePlacement["kind"] = "beech";
    let woodType: ZoneTreePlacement["woodType"] = "wood";
    let hp = 60;
    let qty = 8;
    let requiredTier = 0;

    if (biome === BiomeId.Meadows) {
      const r = rng();
      kind = r > 0.82 ? "birch" : "beech";
      woodType = kind === "birch" ? "fine_wood" : "wood";
      hp = kind === "birch" ? 95 : 55;
      qty = kind === "birch" ? 10 : 10;
      requiredTier = kind === "birch" ? 1 : 0;
    } else if (biome === BiomeId.BlackForest) {
      kind = rng() > 0.45 ? "pine" : "fir";
      woodType = kind === "pine" ? "core_wood" : "wood";
      hp = 80;
      qty = 10;
      requiredTier = 1;
    } else if (biome === BiomeId.Mountain) {
      if (rng() < 0.45) continue;
      kind = "fir";
      woodType = "core_wood";
      hp = 90;
      qty = 10;
      requiredTier = 1;
    } else if (biome === BiomeId.Swamp) {
      kind = "swamp_tree";
      woodType = "ancient_bark";
      hp = 95;
      requiredTier = 1;
    } else if (biome === BiomeId.Mistlands) {
      kind = "yggdrasil_shoot";
      woodType = "yggdrasil_wood";
      hp = 140;
      requiredTier = 2;
    } else if (biome === BiomeId.Ashlands) {
      kind = "ash_tree";
      woodType = "ashwood";
      hp = 140;
      requiredTier = 2;
    } else if (biome === BiomeId.Plains) {
      if (rng() < 0.72) continue;
      kind = "birch";
      woodType = "fine_wood";
      hp = 95;
      requiredTier = 1;
    } else {
      continue;
    }

    trees.push({
      zdoId: nextZdoId(),
      kind,
      x: wx,
      y: wy,
      z: wz,
      scale: 0.85 + rng() * 0.5,
      hp,
      woodType,
      qty,
      requiredTier,
    });
  }

  // Pickups (stones, flint near water, berries, mushrooms, honey/beehive, flax, barley, saplings, shrines)
  for (let i = 0; i < 14; i++) {
    const wx = baseX + 2 + rng() * (ZONE_SIZE - 4);
    const wz = baseZ + 2 + rng() * (ZONE_SIZE - 4);
    if (Math.hypot(wx, wz) < 18) continue;

    const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
    if (wy < -0.3 || biome === BiomeId.Ocean) continue;

    let item: ZonePickupPlacement["item"] = "stone";
    if (wy <= 1.6 && rng() < 0.6) {
      item = "flint";
    } else if (biome === BiomeId.Meadows) {
      const r = rng();
      if (r < 0.36) item = "raspberry";
      else if (r < 0.54) item = "red_mushroom";
      else if (r < 0.68) item = "honey";
      else item = "stone";
    } else if (biome === BiomeId.BlackForest) {
      const r = rng();
      item = r < 0.38 ? "blueberry" : r < 0.58 ? "ancient_seed" : r < 0.76 ? "thistle" : "stone";
    } else if (biome === BiomeId.Swamp) {
      item = rng() < 0.55 ? "withered_bone" : "stone";
    } else if (biome === BiomeId.Mountain) {
      item = rng() < 0.35 ? "dragon_egg" : "stone";
    } else if (biome === BiomeId.Plains) {
      const r = rng();
      item = r < 0.38 ? "cloudberry" : r < 0.62 ? "flax" : r < 0.85 ? "barley" : "stone";
    } else if (biome === BiomeId.DeepNorth) {
      item = rng() < 0.35 ? "jotunn_heart" : "stone";
    } else {
      item = "stone";
    }

    pickups.push({
      zdoId: nextZdoId(),
      item,
      x: wx,
      y: wy,
      z: wz,
      qty:
        item === "raspberry" || item === "blueberry"
          ? 4
          : item === "cloudberry" || item === "flax" || item === "barley"
            ? 5
            : item === "stone" || item === "flint" || item === "honey"
              ? 3
              : item === "ancient_seed"
                ? 2
                : 1,
    });
  }

  // Ore & Mineral Deposits (matching Godot terrain_chunk.gd)
  const oreCount = 1 + (rng() > 0.55 ? 1 : 0);
  for (let i = 0; i < oreCount; i++) {
    const wx = baseX + 12 + rng() * (ZONE_SIZE - 24);
    const wz = baseZ + 12 + rng() * (ZONE_SIZE - 24);
    if (Math.hypot(wx, wz) < 26) continue;
    const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
    if (wy < 1.5) continue;

    let oreKind: ZoneOrePlacement["oreKind"] | null = null;
    let requiredTier = 1;
    if (biome === BiomeId.Meadows) {
      oreKind = "stone";
      requiredTier = 0;
    } else if (biome === BiomeId.BlackForest) {
      oreKind = wy < 5.0 && rng() < 0.45 ? "tin_ore" : "copper_ore";
      requiredTier = 1;
    } else if (biome === BiomeId.Swamp) {
      oreKind = "scrap_iron";
      requiredTier = 1;
    } else if (biome === BiomeId.Mountain) {
      oreKind = "silver_ore";
      requiredTier = 2;
    } else if (biome === BiomeId.Plains) {
      oreKind = "black_metal_scrap";
      requiredTier = 2;
    } else if (biome === BiomeId.Mistlands) {
      oreKind = "black_marble";
      requiredTier = 2;
    } else if (biome === BiomeId.Ashlands) {
      oreKind = "flametal_ore";
      requiredTier = 2;
    } else if (biome === BiomeId.DeepNorth) {
      oreKind = "frost_alloy";
      requiredTier = 2;
    }
    if (!oreKind) continue;

    ores.push({
      zdoId: nextZdoId(),
      oreKind,
      originX: wx,
      originY: wy,
      originZ: wz,
      voxelSize: 0.5,
      requiredTier,
      gridCoords: buildOreVoxels(oreKind, rng),
    });
  }

  // Occasional Vegvisir stone in outer biomes
  if (rng() < 0.14 && (zoneX !== 0 || zoneZ !== 0)) {
    const wx = baseX + 32;
    const wz = baseZ + 32;
    const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
    if (wy > 1.5 && biome >= BiomeId.BlackForest && biome <= BiomeId.DeepNorth) {
      const targetBoss =
        biome === BiomeId.BlackForest
          ? 1
          : biome === BiomeId.Swamp
            ? 2
            : biome === BiomeId.Mountain
              ? 3
              : biome === BiomeId.Plains
                ? 4
                : biome === BiomeId.Mistlands
                  ? 5
                  : biome === BiomeId.Ashlands
                    ? 6
                    : 7;
      vegvisirs.push({ zdoId: nextZdoId(), targetBossIndex: targetBoss, x: wx, y: wy, z: wz });
    }
  }

  // Deterministic enemy & wildlife spawns matching all 19 Godot creatures
  const spawnCount = zoneX === 0 && zoneZ === 0 ? 4 : 3;
  for (let i = 0; i < spawnCount; i++) {
    const wx = baseX + 8 + rng() * (ZONE_SIZE - 16);
    const wz = baseZ + 8 + rng() * (ZONE_SIZE - 16);
    if (Math.hypot(wx, wz) < 34) continue;
    const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
    if (biome !== BiomeId.Ocean && wy < 0.5) continue;

    let creatureId = "boar";
    const r = rng();
    if (biome === BiomeId.Meadows) {
      creatureId = wy < 2.2 ? "neck" : r < 0.34 ? "greyling" : r < 0.62 ? "boar" : "deer";
    } else if (biome === BiomeId.BlackForest) {
      creatureId = r < 0.52 ? "greydwarf" : r < 0.84 ? "skeleton" : "troll";
    } else if (biome === BiomeId.Swamp) {
      creatureId = r < 0.52 ? "draugr" : r < 0.84 ? "blob" : "abomination";
    } else if (biome === BiomeId.Mountain) {
      creatureId = r < 0.65 ? "wolf" : "drake";
    } else if (biome === BiomeId.Plains) {
      creatureId = r < 0.55 ? "fuling" : r < 0.80 ? "deathsquito" : "lox";
    } else if (biome === BiomeId.Ocean) {
      if (r < 0.7) continue;
      creatureId = "sea_serpent";
    } else if (biome === BiomeId.Mistlands) {
      creatureId = "seeker";
    } else if (biome === BiomeId.Ashlands) {
      creatureId = "charred";
    } else if (biome === BiomeId.DeepNorth) {
      creatureId = "frost_giant";
    }

    if (!CREATURES[creatureId]) continue;
    const starsRoll = rng();
    const stars: 0 | 1 | 2 = starsRoll > 0.94 ? 2 : starsRoll > 0.82 ? 1 : 0;

    spawns.push({
      zdoId: nextZdoId(),
      creatureId,
      x: wx,
      y: biome === BiomeId.Ocean ? 0 : wy,
      z: wz,
      stars,
    });
  }

  return { zoneX, zoneZ, trees, pickups, ores, altars, vegvisirs, dungeons, spawns };
}
