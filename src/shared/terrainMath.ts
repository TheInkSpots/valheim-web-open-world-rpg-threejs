// Deterministic World Terrain, Biome Masking & Zone Prop/Resource/Altar Placements
import { createNoise2D } from "simplex-noise";
import { BiomeId, FORSAKEN_BOSSES, CREATURES } from "./gameData";
import { hashCoords, splitmix32 } from "./prng";

export const ZONE_SIZE = 64;
export const ZONE_VERTS = 65;
export const VERT_COUNT = ZONE_VERTS * ZONE_VERTS; // 4225
export const WORLD_RADIUS = 10000;
export const WATER_LEVEL = 0.0;

export interface ZoneTreePlacement {
  zdoId: number;
  kind: "beech" | "oak" | "pine" | "fir" | "swamp_tree" | "yggdrasil_shoot" | "ash_tree";
  x: number;
  y: number;
  z: number;
  scale: number;
  hp: number;
  woodType: "wood" | "core_wood";
  qty: number;
}

export interface ZonePickupPlacement {
  zdoId: number;
  item: "raspberry" | "mushroom" | "stone" | "flint" | "honey" | "blueberry" | "thistle" | "cloudberry";
  x: number;
  y: number;
  z: number;
  qty: number;
}

export interface ZoneOrePlacement {
  zdoId: number;
  oreKind: "copper_ore" | "tin_ore" | "scrap_iron" | "silver_ore" | "black_marble" | "flametal_ore";
  originX: number;
  originY: number;
  originZ: number;
  voxelSize: number;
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
  spawns: ZoneEnemySpawn[];
}

export interface WorldSampler {
  seed: number;
  sampleBiomeAndHeight: (wx: number, wz: number) => [number, BiomeId];
  sampleBiomeBlend: (wx: number, wz: number) => {
    biomeA: BiomeId;
    biomeB: BiomeId;
    blend: number;
  };
  getBossAltarLocation: (bossIndex: number) => { x: number; y: number; z: number };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function createWorldSampler(seed: number): WorldSampler {
  const continentNoise = createNoise2D(splitmix32(seed));
  const ridgeNoise = createNoise2D(splitmix32(seed ^ 0x9e3779b9));
  const biomeNoise = createNoise2D(splitmix32(seed ^ 0x85ebca6b));
  const detailNoise = createNoise2D(splitmix32(seed ^ 0xc2b2ae35));

  const sampleBiomeAndHeight = (wx: number, wz: number): [number, BiomeId] => {
    const dist = Math.hypot(wx, wz);

    // Base continent elevation
    let h =
      continentNoise(wx * 0.0008, wz * 0.0008) * 35 +
      continentNoise(wx * 0.003, wz * 0.003) * 8 +
      detailNoise(wx * 0.014, wz * 0.014) * 1.4;

    // Guarantee a safe dry Sacrificial Stones plateau at (0, 0) and gentle Meadows around spawn
    if (dist < 140) {
      const spawnLift = 1 - smoothstep(32, 140, dist);
      const flatBase = 8.2 + detailNoise(wx * 0.02, wz * 0.02) * 0.4;
      const ringHeight = Math.max(h, 4.0);
      h = ringHeight * (1 - spawnLift) + flatBase * spawnLift;
    }

    // Guarantee a navigable eastern Meadows harbor bay with sandy beach slope around (205m, 10)
    const harborDist = Math.hypot(wx - 205, wz - 10);
    if (harborDist < 105) {
      const harborMask = 1 - smoothstep(18, 105, harborDist);
      h = h * (1 - harborMask) + -7.5 * harborMask;
    }

    // Outer world waterfall rim drop-off near 10,000m radius
    if (dist > WORLD_RADIUS - 200) {
      const edgeT = smoothstep(WORLD_RADIUS - 200, WORLD_RADIUS, dist);
      h -= edgeT * 65;
    }

    let biomeId = BiomeId.Meadows;
    if (h < -2.0) {
      biomeId = BiomeId.Ocean;
    } else if (wz < -6500) {
      biomeId = BiomeId.Ashlands;
      h = Math.max(h, 2.0) + Math.abs(ridgeNoise(wx * 0.005, wz * 0.005)) * 18;
    } else if (wz > 6500) {
      biomeId = BiomeId.DeepNorth;
      h = Math.max(h, 3.0) + Math.abs(ridgeNoise(wx * 0.0035, wz * 0.0035)) * 42;
    } else if (dist > 420) {
      const bVal = biomeNoise(wx * 0.0005, wz * 0.0005);
      if (h > 28 && dist > 1800) {
        biomeId = BiomeId.Mountain;
        h += Math.abs(ridgeNoise(wx * 0.004, wz * 0.004)) * 95;
      } else if (dist > 4500 && bVal > 0.25) {
        biomeId = BiomeId.Mistlands;
        h += Math.pow(Math.max(0, ridgeNoise(wx * 0.007, wz * 0.007)), 2) * 65;
      } else if (bVal < -0.35 && dist > 1200) {
        biomeId = BiomeId.Swamp;
        h = Math.min(h, 2.5) * 0.4;
      } else if (bVal > 0.3 && dist > 2200) {
        biomeId = BiomeId.Plains;
      } else {
        biomeId = BiomeId.BlackForest;
      }
    }

    return [h, biomeId];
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

  // Precompute deterministic Forsaken Altar positions for all 8 bosses
  const altarPositions = new Map<number, { x: number; y: number; z: number }>();
  const computeAltarPos = (bossIndex: number): { x: number; y: number; z: number } => {
    const existing = altarPositions.get(bossIndex);
    if (existing) return existing;

    const rng = splitmix32(seed ^ (0x51f0a11 + bossIndex * 7919));
    let targetDist = 115;
    let targetBiome = FORSAKEN_BOSSES[bossIndex].biome;
    if (bossIndex === 0) targetDist = 115; // Eikthyr close in Meadows
    else if (bossIndex === 1) targetDist = 520; // The Elder in Black Forest
    else if (bossIndex === 2) targetDist = 1550; // Bonemass in Swamp
    else if (bossIndex === 3) targetDist = 2150; // Moder in Mountain
    else if (bossIndex === 4) targetDist = 2700; // Yagluth in Plains
    else if (bossIndex === 5) targetDist = 4850; // The Queen in Mistlands
    else if (bossIndex === 6) targetDist = 6900; // Fader in Ashlands (south)
    else targetDist = 6900; // Frost Sovereign in Deep North (north)

    let bestX = 0;
    let bestZ = 0;
    let bestY = 8;

    for (let attempt = 0; attempt < 96; attempt++) {
      let ang = rng() * Math.PI * 2;
      if (bossIndex === 0) ang = -Math.PI * 0.65 + (rng() - 0.5) * 0.5;
      else if (bossIndex === 6) ang = -Math.PI * 0.5 + (rng() - 0.5) * 0.45;
      else if (bossIndex === 7) ang = Math.PI * 0.5 + (rng() - 0.5) * 0.45;

      const r = targetDist + (attempt * 18);
      const cx = Math.round(Math.cos(ang) * r);
      const cz = Math.round(Math.sin(ang) * r);
      const [cy, cb] = sampleBiomeAndHeight(cx, cz);
      if (cy > 1.2 && (attempt > 48 || cb === targetBiome)) {
        bestX = cx;
        bestZ = cz;
        bestY = cy;
        break;
      }
      if (cy > 1.2 && bestY === 8 && bestX === 0) {
        bestX = cx;
        bestZ = cz;
        bestY = cy;
      }
    }

    if (bestX === 0 && bestZ === 0) {
      bestX = Math.round(targetDist * 0.8);
      bestZ = -Math.round(targetDist * 0.6);
      bestY = Math.max(2.0, sampleBiomeAndHeight(bestX, bestZ)[0]);
    }
    const loc = { x: bestX, y: bestY, z: bestZ };
    altarPositions.set(bossIndex, loc);
    return loc;
  };

  for (let i = 0; i < FORSAKEN_BOSSES.length; i++) {
    computeAltarPos(i);
  }

  return {
    seed,
    sampleBiomeAndHeight,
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
        const d2 = nx * nx + ny * ny + nz * nz;
        if (d2 <= 0.95 + rng() * 0.25) {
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
    vegvisirs.push({
      zdoId: 800000,
      targetBossIndex: 0,
      x: vx,
      y: vy,
      z: vz,
    });
  }

  // Trees (16 attempts per land zone)
  for (let i = 0; i < 16; i++) {
    const wx = baseX + 4 + rng() * (ZONE_SIZE - 8);
    const wz = baseZ + 4 + rng() * (ZONE_SIZE - 8);
    const distFromOrigin = Math.hypot(wx, wz);
    if (distFromOrigin < 28) continue; // Keep Sacrificial Stones clear

    const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
    if (wy < 1.0 || biome === BiomeId.Ocean || biome === BiomeId.Mountain) continue;

    let kind: ZoneTreePlacement["kind"] = "beech";
    let woodType: "wood" | "core_wood" = "wood";
    let hp = 60;
    let qty = 8;

    if (biome === BiomeId.Meadows) {
      kind = rng() > 0.85 ? "oak" : "beech";
      hp = kind === "oak" ? 120 : 60;
      qty = kind === "oak" ? 16 : 8;
    } else if (biome === BiomeId.BlackForest) {
      kind = rng() > 0.45 ? "pine" : "fir";
      woodType = kind === "pine" ? "core_wood" : "wood";
      hp = 85;
      qty = 10;
    } else if (biome === BiomeId.Swamp) {
      kind = "swamp_tree";
      hp = 100;
    } else if (biome === BiomeId.Mistlands) {
      kind = "yggdrasil_shoot";
      hp = 140;
    } else if (biome === BiomeId.Ashlands) {
      kind = "ash_tree";
      hp = 150;
    } else {
      if (rng() < 0.7) continue;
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
    });
  }

  // Pickups (stones, flint near water, berries, mushrooms, honey hives)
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
      else if (r < 0.56) item = "mushroom";
      else if (r < 0.66) item = "honey";
      else item = "stone";
    } else if (biome === BiomeId.BlackForest) {
      item = rng() < 0.45 ? "blueberry" : rng() < 0.65 ? "thistle" : "stone";
    } else if (biome === BiomeId.Plains) {
      item = rng() < 0.55 ? "cloudberry" : "stone";
    } else {
      item = "stone";
    }

    pickups.push({
      zdoId: nextZdoId(),
      item,
      x: wx,
      y: wy,
      z: wz,
      qty: item === "raspberry" || item === "blueberry" ? 2 : 1,
    });
  }

  // Destructible Rapier Voxels Ore Deposits
  const oreCount = 1 + (rng() > 0.65 ? 1 : 0);
  for (let i = 0; i < oreCount; i++) {
    const wx = baseX + 12 + rng() * (ZONE_SIZE - 24);
    const wz = baseZ + 12 + rng() * (ZONE_SIZE - 24);
    const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
    if (wy < 1.5) continue;

    let oreKind: ZoneOrePlacement["oreKind"] | null = null;
    if (biome === BiomeId.BlackForest) {
      oreKind = wy < 5.0 && rng() < 0.45 ? "tin_ore" : "copper_ore";
    } else if (biome === BiomeId.Swamp) {
      oreKind = "scrap_iron";
    } else if (biome === BiomeId.Mountain) {
      oreKind = "silver_ore";
    } else if (biome === BiomeId.Mistlands) {
      oreKind = "black_marble";
    } else if (biome === BiomeId.Ashlands) {
      oreKind = "flametal_ore";
    }
    if (!oreKind) continue;

    ores.push({
      zdoId: nextZdoId(),
      oreKind,
      originX: wx,
      originY: wy,
      originZ: wz,
      voxelSize: 0.5,
      gridCoords: buildOreVoxels(oreKind, rng),
    });
  }

  // Occasional Vegvisir stone in Black Forest / Swamp / Mountain / Plains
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
      vegvisirs.push({
        zdoId: nextZdoId(),
        targetBossIndex: targetBoss,
        x: wx,
        y: wy,
        z: wz,
      });
    }
  }

  // Deterministic enemy & wildlife spawns (exclude Sacrificial Stones sanctuary r < 34m)
  const spawnCount = zoneX === 0 && zoneZ === 0 ? 4 : 3;
  for (let i = 0; i < spawnCount; i++) {
    const wx = baseX + 8 + rng() * (ZONE_SIZE - 16);
    const wz = baseZ + 8 + rng() * (ZONE_SIZE - 16);
    if (Math.hypot(wx, wz) < 34) continue;
    const [wy, biome] = sampler.sampleBiomeAndHeight(wx, wz);
    if (biome !== BiomeId.Ocean && wy < 0.5) continue;

    let creatureId = "boar";
    if (biome === BiomeId.Meadows) {
      const r = rng();
      creatureId = wy < 2.2 ? "neck" : r < 0.42 ? "boar" : r < 0.72 ? "deer" : "greyling";
    } else if (biome === BiomeId.BlackForest) {
      creatureId = rng() < 0.2 ? "troll" : "greydwarf";
    } else if (biome === BiomeId.Swamp) {
      creatureId = "draugr";
    } else if (biome === BiomeId.Mountain) {
      creatureId = "wolf";
    } else if (biome === BiomeId.Plains) {
      creatureId = "fuling";
    } else if (biome === BiomeId.Ocean) {
      if (rng() < 0.65) continue;
      creatureId = "serpent";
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

  return { zoneX, zoneZ, trees, pickups, ores, altars, vegvisirs, spawns };
}
