// Web Worker Procedural Terrain Pipeline (Tech_spec.md Part 1 §2)
import {
  createWorldSampler,
  generateZonePlacements,
  ZONE_SIZE,
  ZONE_VERTS,
  VERT_COUNT,
  WorldSampler,
  ZonePlacementData,
} from "../shared/terrainMath";

export interface ChunkRequest {
  reqId: number;
  zoneX: number;
  zoneZ: number;
  seed: number;
  lodStep: 1 | 4;
  heightDeltas?: Int16Array; // Sparse pairs: [vertIdx, deltaCm, ...]
  pathWeights?: Float32Array; // Optional sparse/full hoe path weights
}

export interface ChunkResult {
  reqId: number;
  zoneX: number;
  zoneZ: number;
  lodStep: 1 | 4;
  positions: Float32Array;
  normals: Float32Array;
  biomeData: Float32Array; // vec4(biomeA, biomeB, blendWeight, pathWeight)
  rapierHeights: Float32Array | null;
  placements: ZonePlacementData | null;
}

let cachedSeed = -1;
let cachedSampler: WorldSampler | null = null;

function getSampler(seed: number): WorldSampler {
  if (cachedSeed !== seed || !cachedSampler) {
    cachedSeed = seed;
    cachedSampler = createWorldSampler(seed);
  }
  return cachedSampler;
}

export function buildChunkData(req: ChunkRequest): ChunkResult {
  const { zoneX, zoneZ, seed, lodStep, heightDeltas, pathWeights } = req;
  const sampler = getSampler(seed);

  const gridVerts = ZONE_SIZE / lodStep + 1;
  const totalVerts = gridVerts * gridVerts;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const biomeData = new Float32Array(totalVerts * 4);
  const rapierHeights = lodStep === 1 ? new Float32Array(VERT_COUNT) : null;

  const baseX = zoneX * ZONE_SIZE;
  const baseZ = zoneZ * ZONE_SIZE;

  for (let row = 0; row < gridVerts; row++) {
    for (let col = 0; col < gridVerts; col++) {
      const lx = col * lodStep;
      const lz = row * lodStep;
      const wx = baseX + lx;
      const wz = baseZ + lz;
      const [h] = sampler.sampleBiomeAndHeight(wx, wz);
      const blend = sampler.sampleBiomeBlend(wx, wz);

      const rowIdx = row * gridVerts + col;
      positions[rowIdx * 3] = lx;
      positions[rowIdx * 3 + 1] = h;
      positions[rowIdx * 3 + 2] = lz;

      biomeData[rowIdx * 4] = blend.biomeA;
      biomeData[rowIdx * 4 + 1] = blend.biomeB;
      biomeData[rowIdx * 4 + 2] = blend.blend;
      biomeData[rowIdx * 4 + 3] = pathWeights && rowIdx < pathWeights.length ? pathWeights[rowIdx] : 0;

      // Rapier Heightfield expects column-major: col * VERTS + row
      if (rapierHeights) {
        rapierHeights[col * ZONE_VERTS + row] = h;
      }
    }
  }

  // Apply sparse player terrain height deltas (clamped +-8.0m) BEFORE computing normals
  if (heightDeltas && rapierHeights) {
    for (let i = 0; i < heightDeltas.length; i += 2) {
      const rowIdx = heightDeltas[i];
      if (rowIdx < 0 || rowIdx >= VERT_COUNT) continue;
      const deltaMeters = Math.max(-8.0, Math.min(8.0, heightDeltas[i + 1] / 100));
      positions[rowIdx * 3 + 1] += deltaMeters;
      const row = Math.floor(rowIdx / ZONE_VERTS);
      const col = rowIdx % ZONE_VERTS;
      rapierHeights[col * ZONE_VERTS + row] += deltaMeters;
    }
  }

  // Compute central-difference normals sampling outside chunk boundary for seamless seams
  for (let row = 0; row < gridVerts; row++) {
    for (let col = 0; col < gridVerts; col++) {
      const idx = row * gridVerts + col;
      const wx = baseX + col * lodStep;
      const wz = baseZ + row * lodStep;

      const hL =
        col > 0
          ? positions[(row * gridVerts + (col - 1)) * 3 + 1]
          : sampler.sampleBiomeAndHeight(wx - lodStep, wz)[0];
      const hR =
        col < gridVerts - 1
          ? positions[(row * gridVerts + (col + 1)) * 3 + 1]
          : sampler.sampleBiomeAndHeight(wx + lodStep, wz)[0];
      const hD =
        row > 0
          ? positions[((row - 1) * gridVerts + col) * 3 + 1]
          : sampler.sampleBiomeAndHeight(wx, wz - lodStep)[0];
      const hU =
        row < gridVerts - 1
          ? positions[((row + 1) * gridVerts + col) * 3 + 1]
          : sampler.sampleBiomeAndHeight(wx, wz + lodStep)[0];

      const nx = hL - hR;
      const ny = 2.0 * lodStep;
      const nz = hD - hU;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      normals[idx * 3] = nx * invLen;
      normals[idx * 3 + 1] = ny * invLen;
      normals[idx * 3 + 2] = nz * invLen;
    }
  }

  const placements = lodStep === 1 ? generateZonePlacements(zoneX, zoneZ, sampler) : null;

  return {
    reqId: req.reqId,
    zoneX,
    zoneZ,
    lodStep,
    positions,
    normals,
    biomeData,
    rapierHeights,
    placements,
  };
}

if (typeof self !== "undefined" && typeof (self as unknown as Worker).postMessage === "function") {
  self.onmessage = (e: MessageEvent<ChunkRequest>) => {
    const result = buildChunkData(e.data);
    const transferables: Transferable[] = [
      result.positions.buffer,
      result.normals.buffer,
      result.biomeData.buffer,
    ];
    if (result.rapierHeights) transferables.push(result.rapierHeights.buffer);
    if (result.placements) {
      for (const ore of result.placements.ores) {
        transferables.push(ore.gridCoords.buffer);
      }
    }
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(result, transferables);
  };
}
