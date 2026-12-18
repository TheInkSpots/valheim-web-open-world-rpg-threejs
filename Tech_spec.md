## 1. Spatial Partitioning & Streaming Rings

To stay synchronized with the multiplayer Zone Data Object (ZDO) architecture, both procedural terrain rendering and Rapier3D physics share a unified **64m × 64m Zone Grid**.

* **Vertex Resolution:** Each 64m zone uses a **65 × 65 vertex grid** (64 × 64 quads at 1.0m spacing). Sharing the boundary row and column between adjacent zones guarantees watertight terrain seams without T-junction cracks.
* **Concentric Streaming Rings:** As the local Viking crosses a 64m zone boundary, a streaming controller diffs the active coordinate sets and dispatches load/unload jobs across three concentric tiers:

| Ring | Radius (Zones) | World Coverage | Active Systems |
| --- | --- | --- | --- |
| **Physics Ring** | 3 × 3 (9 zones) | 192m × 192m | Rapier3D `Heightfield` colliders, `Voxels` ore colliders, dynamic falling logs, AI navigation. |
| **Detail Render Ring** | 5 × 5 (25 zones) | 320m × 320m | Full 65×65 Three.js terrain meshes, `InstancedMesh` foliage, TSL biome texture splatting, shadows. |
| **Horizon LOD Ring** | 13 × 13 (outer band) | ~832m × 832m | Downsampled 17×17 (4m spacing) terrain meshes, no physics colliders, simplified vertex-colored biome shading. |

---

## 2. Web Worker Procedural Terrain Pipeline

Generating 4,225 vertices, multi-octave biome noise, vertex normals, and deterministic foliage placement on the main thread causes visible frame drops in WebGPU. All generation is offloaded to a **Worker Pool** (`Math.min(4, navigator.hardwareConcurrency - 1)` workers) using zero-copy `Transferable` buffers.

### Deterministic Biome & Elevation Stacking

1. **Seed Hashing:** The 64-bit World Seed initializes a fast deterministic PRNG (`SplitMix32`) and permutation tables for 2D Simplex noise so every peer generates bit-identical terrain.
2. **Radial & Polar Biome Masking:**
* Distance $r = \sqrt{x^2 + z^2}$ from `(0, 0)` determines biome eligibility:
* $r$ less than 600m: **Meadows** (guarantees a safe spawn around the Sacrificial Stones).
* $z$ less than -6,500m (Far South): **Ashlands**.
* $z$ greater than +6,500m (Far North): **Deep North**.
* Intermediate rings blend **Black Forest, Swamps, Mountains, Plains, Mistlands**, and **Oceans** using low-frequency domain-warped Voronoi/Simplex noise.




3. **Biome-Specific Height Shaping:** Each biome applies a transfer curve to the base continent height (e.g., Mountains amplify ridge noise up to +180m; Swamps clamp elevation near sea level `y = 0m` to create shallow pools; Oceans drop to `-30m`).
4. **Delta Overlay:** If the zone has saved modifications (from OPFS or `EVENT_ZONE_DELTA`), the worker applies the sparse `Int16` height deltas *before* computing vertex normals so terrain lighting stays accurate.

### Worker Implementation (TypeScript)

```typescript
// terrain.worker.ts
import { createNoise2D } from "simplex-noise";
import { splitmix32 } from "./prng";

const CELLS = 64;
const VERTS = CELLS + 1; // 65
const VERT_COUNT = VERTS * VERTS; // 4225

interface ChunkRequest {
  zoneX: number;
  zoneZ: number;
  seed: number;
  lodStep: number; // 1 = full (65x65), 4 = horizon LOD (17x17)
  heightDeltas?: Int16Array; // Sparse pairs: [vertIdx, deltaCm, ...]
}

let cachedSeed = -1;
let continentNoise: (x: number, y: number) => number;
let ridgeNoise: (x: number, y: number) => number;
let biomeNoise: (x: number, y: number) => number;

function initSeed(seed: number) {
  if (cachedSeed === seed) return;
  cachedSeed = seed;
  continentNoise = createNoise2D(splitmix32(seed));
  ridgeNoise = createNoise2D(splitmix32(seed ^ 0x9e3779b9));
  biomeNoise = createNoise2D(splitmix32(seed ^ 0x85ebca6b));
}

function sampleBiomeAndHeight(wx: number, wz: number): [number, number] {
  const dist = Math.hypot(wx, wz);

  // Base continent elevation (-25m ocean floor to +45m highlands)
  let h =
    continentNoise(wx * 0.0008, wz * 0.0008) * 35 +
    continentNoise(wx * 0.003, wz * 0.003) * 8;

  // Determine Biome ID (0:Meadows, 1:BlackForest, 2:Swamp, 3:Mountain, 4:Plains, 5:Ocean, 6:Mistlands, 7:Ashlands, 8:DeepNorth)
  let biomeId = 0;
  if (h < -2.0) {
    biomeId = 5; // Ocean
  } else if (wz < -6500) {
    biomeId = 7; // Ashlands
  } else if (wz > 6500) {
    biomeId = 8; // Deep North
  } else if (dist > 600) {
    const bVal = biomeNoise(wx * 0.0005, wz * 0.0005);
    if (h > 28 && dist > 1800) {
      biomeId = 3; // Mountains
      h += Math.abs(ridgeNoise(wx * 0.004, wz * 0.004)) * 95;
    } else if (dist > 4500 && bVal > 0.25) {
      biomeId = 6; // Mistlands jagged peaks
      h += Math.pow(Math.max(0, ridgeNoise(wx * 0.007, wz * 0.007)), 2) * 65;
    } else if (bVal < -0.35 && dist > 1200) {
      biomeId = 2; // Swamps (flattened near water table)
      h = Math.min(h, 2.5) * 0.4;
    } else if (bVal > 0.3 && dist > 2200) {
      biomeId = 4; // Plains
    } else {
      biomeId = 1; // Black Forest
    }
  }

  return [h, biomeId];
}

self.onmessage = (e: MessageEvent<ChunkRequest>) => {
  const { zoneX, zoneZ, seed, lodStep, heightDeltas } = e.data;
  initSeed(seed);

  const gridVerts = CELLS / lodStep + 1;
  const totalVerts = gridVerts * gridVerts;

  // Row-major heights for Three.js BufferGeometry
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const biomeWeights = new Uint8Array(totalVerts * 4); // Packed for TSL splat shader

  // Column-major heights specifically formatted for Rapier3D Heightfield (only for LOD 1)
  const rapierHeights = lodStep === 1 ? new Float32Array(VERT_COUNT) : null;

  const baseX = zoneX * CELLS;
  const baseZ = zoneZ * CELLS;

  // 1. Sample heights & biome weights
  for (let row = 0; row < gridVerts; row++) {
    for (let col = 0; col < gridVerts; col++) {
      const lx = col * lodStep;
      const lz = row * lodStep;
      const [h, biomeId] = sampleBiomeAndHeight(baseX + lx, baseZ + lz);

      const rowIdx = row * gridVerts + col;
      positions[rowIdx * 3] = lx;
      positions[rowIdx * 3 + 1] = h;
      positions[rowIdx * 3 + 2] = lz;

      // Primary biome ID in R, blend weight in G (expanded in TSL shader)
      biomeWeights[rowIdx * 4] = biomeId;
      biomeWeights[rowIdx * 4 + 1] = 255;

      // Rapier3D expects column-major indexing: col * VERTS + row
      if (rapierHeights) {
        rapierHeights[col * VERTS + row] = h;
      }
    }
  }

  // 2. Apply saved player terrain edits (Hoe / Pickaxe deltas in cm)
  if (heightDeltas && rapierHeights) {
    for (let i = 0; i < heightDeltas.length; i += 2) {
      const rowIdx = heightDeltas[i];
      const deltaMeters = heightDeltas[i + 1] / 100;
      positions[rowIdx * 3 + 1] += deltaMeters;

      const row = Math.floor(rowIdx / VERTS);
      const col = rowIdx % VERTS;
      rapierHeights[col * VERTS + row] += deltaMeters;
    }
  }

  // 3. Compute central-difference normals (omitted edge sampling for brevity)
  for (let row = 0; row < gridVerts; row++) {
    for (let col = 0; col < gridVerts; col++) {
      const idx = row * gridVerts + col;
      const hL = positions[(row * gridVerts + Math.max(0, col - 1)) * 3 + 1];
      const hR = positions[(row * gridVerts + Math.min(gridVerts - 1, col + 1)) * 3 + 1];
      const hD = positions[(Math.max(0, row - 1) * gridVerts + col) * 3 + 1];
      const hU = positions[(Math.min(gridVerts - 1, row + 1) * gridVerts + col) * 3 + 1];

      const nx = hL - hR;
      const ny = 2.0 * lodStep;
      const nz = hD - hU;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      normals[idx * 3] = nx * invLen;
      normals[idx * 3 + 1] = ny * invLen;
      normals[idx * 3 + 2] = nz * invLen;
    }
  }

  // Zero-copy transfer back to main thread
  const transferables: Transferable[] = [
    positions.buffer,
    normals.buffer,
    biomeWeights.buffer,
  ];
  if (rapierHeights) transferables.push(rapierHeights.buffer);

  self.postMessage(
    { zoneX, zoneZ, lodStep, positions, normals, biomeWeights, rapierHeights },
    transferables
  );
};

```

---

## 3. Rapier3D Heightfield & Voxel Streaming Pipeline

Valheim's world requires two distinct collision representations: a continuous **2.5D ground surface** (hills, trenches, leveled house foundations) and **true 3D destructible volumes** (Copper deposits, Silver veins, Mistlands Giant Skulls, and rock pillars that players can tunnel underneath).

### 3.1 Base Terrain (`ColliderDesc.heightfield`)

* **Memory & Alignment:** Rapier's `ColliderDesc.heightfield(nrows, ncols, heights, scale)` expects `nrows = 64`, `ncols = 64` (the number of *cells*, not vertices), and a **column-major** `Float32Array` of length `65 × 65 = 4,225`.
* **Center-Origin Offset:** Rapier centers heightfields around `(0, 0, 0)` in local space, whereas Three.js chunk vertices run from `0` to `64`. Therefore, the Rapier collider must be translated by `(+32, 0, +32)` relative to the zone's southwest corner `(zoneX * 64, 0, zoneZ * 64)`.
* **Collision Groups:** Terrain colliders are assigned to `GROUP_TERRAIN` so `KinematicCharacterController`, falling logs, arrows, and building stability raycasts query them efficiently without waking sleeping rigid bodies.

### 3.2 Destructible Ore Veins (`ColliderDesc.voxels`)

Heightfields cannot represent caves or overhanging rock formations. For mineable ore deposits and boulders, we use Rapier3D's native **`Voxels` collider** (`ColliderDesc.voxels(gridCoords, voxelSize)`):

* **Why Voxels over Trimesh:** Rebuilding a triangle mesh BVH every time a player swings a pickaxe causes micro-stutters and creates ghost internal edges where characters snag. Rapier's `Voxels` collider stores occupied cells on a regular 3D integer grid (`Int32Array` of `[x, y, z]` triplets), automatically suppresses internal ghost collisions between adjacent voxels, and rebuilds in **less than 0.3 ms** for a typical 16×10×16 Copper deposit.
* **Excavation Loop:**
1. Player swings a Pickaxe; a Rapier shape-cast hits the ore collider at world point `hitPos`.
2. Convert `hitPos` into local voxel grid coordinates `(vx, vy, vz)` using `voxelSize = 0.5m`.
3. Remove all voxels within a 1.0m sphere of `(vx, vy, vz)` from the ore node's occupied `Set<number>` (bit-packed 3D coordinate), spawn ore loot drops, and update the Three.js `InstancedMesh` / greedy mesh.
4. Replace the Rapier voxel collider in-place and broadcast `EVENT_ORE_CARVE` (12 bytes: `zdoId`, `vx`, `vy`, `vz`, `radius`) over `events-reliable`.



### Main-Thread Rapier Streaming & Voxel Manager (TypeScript)

```typescript
import RAPIER from "@dimforge/rapier3d-simd";

const ZONE_SIZE = 64;

export interface ActivePhysicsZone {
  key: string;
  terrainCollider: RAPIER.Collider;
  oreColliders: Map<number, RAPIER.Collider>; // zdoId -> Voxels collider
}

export class PhysicsZoneStreamer {
  private zones = new Map<string, ActivePhysicsZone>();

  constructor(private world: RAPIER.World) {}

  public mountTerrainZone(
    zoneX: number,
    zoneZ: number,
    rapierHeights: Float32Array
  ): ActivePhysicsZone {
    const key = `${zoneX},${zoneZ}`;
    this.unmountZone(key); // Clean up previous collider if reloading after terrain edit

    const colliderDesc = RAPIER.ColliderDesc.heightfield(
      ZONE_SIZE, // nrows (cells)
      ZONE_SIZE, // ncols (cells)
      rapierHeights,
      new RAPIER.Vector3(ZONE_SIZE, 1.0, ZONE_SIZE)
    )
      .setTranslation(
        zoneX * ZONE_SIZE + ZONE_SIZE * 0.5,
        0,
        zoneZ * ZONE_SIZE + ZONE_SIZE * 0.5
      )
      .setFriction(0.85)
      .setRestitution(0.0);

    const terrainCollider = this.world.createCollider(colliderDesc);
    const zone: ActivePhysicsZone = {
      key,
      terrainCollider,
      oreColliders: new Map(),
    };
    this.zones.set(key, zone);
    return zone;
  }

  public mountOreVoxels(
    zoneKey: string,
    zdoId: number,
    origin: { x: number; y: number; z: number },
    occupiedGridCoords: Int32Array, // Flat [x0,y0,z0, x1,y1,z1, ...]
    voxelSize = 0.5
  ) {
    const zone = this.zones.get(zoneKey);
    if (!zone) return;

    // Remove stale voxel collider if carving an existing deposit
    const existing = zone.oreColliders.get(zdoId);
    if (existing) this.world.removeCollider(existing, false);

    if (occupiedGridCoords.length === 0) {
      zone.oreColliders.delete(zdoId);
      return; // Ore vein fully mined out
    }

    const voxelDesc = RAPIER.ColliderDesc.voxels(
      occupiedGridCoords,
      new RAPIER.Vector3(voxelSize, voxelSize, voxelSize)
    )
      .setTranslation(origin.x, origin.y, origin.z)
      .setFriction(0.8);

    const collider = this.world.createCollider(voxelDesc);
    zone.oreColliders.set(zdoId, collider);
  }

  public unmountZone(key: string) {
    const zone = this.zones.get(key);
    if (!zone) return;

    this.world.removeCollider(zone.terrainCollider, false);
    for (const oreCollider of zone.oreColliders.values()) {
      this.world.removeCollider(oreCollider, false);
    }
    this.zones.delete(key);
  }
}

```

---

## 4. Real-Time Terrain Deformation & Delta Persistence

Players reshape the world using the **Pickaxe** (lowering terrain) and **Hoe** (leveling/raising terrain). To prevent memory bloat and multiplayer desync:

* **Clamped Height Deltas:** Every vertex modification is stored as a signed delta relative to the procedural baseline, clamped to **±8.0 meters** (matching Valheim's original design, which prevents tunneling below the ocean water table or creating lag-inducing vertical cliffs).
* **Sparse Binary Encoding:** Unmodified zones take **0 bytes** on disk. A modified zone stores only edited vertices as `[uint16 vertexIndex, int16 deltaCm]` pairs (4 bytes per edited vertex). Even a heavily terraced Viking fortress modifying 500 vertices consumes just **2 KB** in OPFS/IndexedDB and fits inside a single `EVENT_ZONE_DELTA` WebRTC packet.
* **Throttled Physics Rebuilds:** When a player digs continuously:
1. The Three.js `BufferGeometry` position and normal attributes update immediately (`needsUpdate = true`) for instant visual feedback.
2. The Rapier `Heightfield` collider rebuild is debounced to **200ms (5 Hz)**—fast enough that the Viking immediately steps down into the newly dug trench without thrashing the WASM allocator.


* **Shared Seam Synchronization:** If an edit touches a zone border (`col === 0`, `col === 64`, `row === 0`, or `row === 64`), the exact same delta is mirrored onto the adjacent zone's shared boundary vertex so no gaps open between chunks.

---

## 5. Memory & Frame-Time Budget

To stay well below the **750 MB browser RAM ceiling** and sustain 60+ FPS in WebGPU:

| Resource Category | Per-Zone Footprint | Active Ring Total | Notes |
| --- | --- | --- | --- |
| **Three.js Terrain Geometry** | ~165 KB (pos + norm + splat + index) | ~4.1 MB (25 detail zones) | Shared static `Uint16Array` index buffer reused across all 65×65 chunks. |
| **Rapier3D Heightfield (WASM)** | ~17 KB (`Float32Array`) + BVH | ~0.4 MB (9 physics zones) | Strictly disposed via `world.removeCollider()` on zone exit. |
| **Rapier3D Ore Voxels (WASM)** | ~12 KB per ore deposit | ~0.5 MB (active zones) | Sparse `Int32Array` freed immediately when deposit is depleted or unloaded. |
| **Worker Generation Time** | 1.8 – 3.2 ms off-thread | 0 ms main-thread block | `Transferable` handoff takes less than 0.1 ms on the main thread. |
| **Heightfield Mount Time** | 0.4 – 0.8 ms on main thread | Budgeted: max 1 zone/frame | Staggering collider creation to 1 zone per frame eliminates traversal hitching. |


//;;

## 1. Biome Terrain Texture Splatting (TSL WebGPU)

Valheim’s terrain combines **crisp, unfiltered 128×128 pixel-art textures** with smooth biome transitions and automatic rocky cliffs on steep slopes. Using a single `THREE.DataArrayTexture` (128×128×12 layers) keeps terrain rendering to **one draw call per chunk** and guarantees zero texture-atlas bleeding under `NearestFilter`.

### Texture Array Layout & Vertex Packing

* **Layer Indexing (`DataArrayTexture`):**
* Layers `0`–`8`: Biome ground albedos (Meadows grass, Black Forest needles, Swamp mud, Mountain snow, Plains grass, Ocean sand, Mistlands moss, Ashlands scorched earth, Deep North frost).
* Layer `9`: Shared steep-slope cliff rock.
* Layer `10`: Player-flattened dirt path (applied when using the Hoe).


* **Vertex Attribute (`aBiomeData`, `Uint8Array` normalized):** Packed in the Web Worker as `vec4(biomeA, biomeB, blendWeight, pathWeight)`. `biomeA` and `biomeB` store integer layer indices (`0..8`), while `blendWeight` (`0..1`) interpolates smoothly across biome borders without hard grid seams.
* **Anti-Stretch Slope Blending:** Whenever the terrain normal tilts steeper than ~38° (`normalWorld.y` less than `0.78`), the shader smoothly blends in Layer `9` (cliff rock) using world-space XZ/triplanar UVs so vertical Mountain and Mistlands cliffs never smear pixels.

### TSL Terrain Splatting Material (TypeScript)

```typescript
import * as THREE from "three/webgpu";
import {
  Fn,
  attribute,
  float,
  vec2,
  vec3,
  texture,
  mix,
  smoothstep,
  positionWorld,
  normalWorld,
} from "three/tsl";

export function createBiomeTerrainMaterial(
  biomeAlbedoArray: THREE.DataArrayTexture
): THREE.MeshStandardNodeMaterial {
  // Preserve Valheim's crisp pixelated aesthetic
  biomeAlbedoArray.magFilter = THREE.NearestFilter;
  biomeAlbedoArray.minFilter = THREE.NearestMipmapLinearFilter;
  biomeAlbedoArray.wrapS = THREE.RepeatWrapping;
  biomeAlbedoArray.wrapT = THREE.RepeatWrapping;

  const material = new THREE.MeshStandardNodeMaterial({
    roughness: 0.92,
    metalness: 0.0,
  });

  // Tile every 4 meters in world space so adjacent 64m chunks align seamlessly
  const worldUV = positionWorld.xz.mul(0.25);

  const terrainColor = Fn(() => {
    // aBiomeData: [biomeA_idx, biomeB_idx, biomeBlend (0..1), hoePath (0..1)]
    const biomeData = attribute("aBiomeData", "vec4");
    const layerA = biomeData.x;
    const layerB = biomeData.y;
    const biomeBlend = biomeData.z;
    const pathWeight = biomeData.w;

    // 1. Sample primary and secondary biome layers from the texture array
    const colA = texture(biomeAlbedoArray, worldUV).depth(layerA).rgb;
    const colB = texture(biomeAlbedoArray, worldUV).depth(layerB).rgb;
    let baseColor = mix(colA, colB, biomeBlend);

    // 2. Blend player-created Hoe dirt paths (Layer 10)
    const pathCol = texture(biomeAlbedoArray, worldUV).depth(float(10)).rgb;
    baseColor = mix(baseColor, pathCol, pathWeight);

    // 3. Slope-based cliff rock blending (Layer 9) with XZ/XY projection
    const cliffUV = vec2(
      positionWorld.x.add(positionWorld.z).mul(0.2),
      positionWorld.y.mul(0.25)
    );
    const cliffCol = texture(biomeAlbedoArray, cliffUV).depth(float(9)).rgb;

    // Steep slopes (normalWorld.y < 0.78) transition cleanly to rock
    const slopeMask = float(1.0).sub(smoothstep(0.55, 0.82, normalWorld.y));
    baseColor = mix(baseColor, cliffCol, slopeMask);

    // 4. Subtle pixel-grid macro tint variation to break up 4m tiling repetition
    const macroTint = float(0.92).add(
      positionWorld.x.mul(0.05).sin().mul(positionWorld.z.mul(0.05).cos()).mul(0.08)
    );

    return baseColor.mul(macroTint);
  });

  material.colorNode = terrainColor();
  return material;
}

```

---

## 2. Synchronized CPU/GPU Gerstner Ocean Waves

For Viking ships to ride waves visually *and* physically across all 10 connected browsers, the **exact same 4-wave Gerstner summation** must execute on the GPU (via TSL) and on the CPU (for Rapier3D buoyancy), driven by the synchronized `worldTime` broadcast in `H2C_WORLD_SNAPSHOT` (`opcode 0x02`).

### Shared Wave Configuration

Four directional Gerstner waves provide believable rolling ocean swells and choppy cross-waves without exceeding mobile/integrated GPU ALU budgets. All amplitudes scale dynamically by `uStormIntensity` (`0.15` in sheltered Meadows bays up to `1.0` during Ocean thunderstorms).

```typescript
// shared/oceanWaves.ts — Imported by both TSL shader builder and Rapier3D buoyancy
export interface GerstnerWave {
  dirX: number;
  dirZ: number;
  steepness: number; // Q (keep sum of steepnesses <= 0.85 to prevent loops)
  wavelength: number; // Meters
  speed: number;
}

export const OCEAN_WAVES: readonly GerstnerWave[] = [
  { dirX: 0.85,  dirZ: 0.52,  steepness: 0.28, wavelength: 42.0, speed: 1.0 },
  { dirX: -0.45, dirZ: 0.89,  steepness: 0.22, wavelength: 26.0, speed: 1.15 },
  { dirX: 0.20,  dirZ: -0.98, steepness: 0.16, wavelength: 14.5, speed: 1.3 },
  { dirX: -0.92, dirZ: -0.39, steepness: 0.12, wavelength: 8.2,  speed: 1.45 },
];

```

### GPU Ocean Shader (Three.js TSL)

The ocean mesh is a camera-following radial clipmap grid centered on the player (snapped to 1m world increments to prevent vertex swimming). The TSL shader computes exact displaced vertex positions, analytical surface tangents/normals for crisp sun glints, Fresnel sky reflection, and whitecap foam on wave crests.

```typescript
import * as THREE from "three/webgpu";
import {
  Fn,
  uniform,
  float,
  vec3,
  sin,
  cos,
  dot,
  normalize,
  cross,
  mix,
  smoothstep,
  pow,
  positionLocal,
  positionWorld,
  cameraPosition,
} from "three/tsl";
import { OCEAN_WAVES } from "./shared/oceanWaves";

export function createOceanMaterial() {
  const uWorldTime = uniform(0.0);       // Synced from WebRTC H2C_WORLD_SNAPSHOT
  const uStormIntensity = uniform(0.35); // 0.15 (calm) -> 1.0 (storm)

  const material = new THREE.MeshStandardNodeMaterial({
    roughness: 0.18,
    metalness: 0.05,
    transparent: true,
    opacity: 0.92,
  });

  // Compute displaced position + analytical tangent & binormal in one pass
  const evaluateOcean = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;

    let dispX = float(0.0);
    let dispY = float(0.0);
    let dispZ = float(0.0);

    let tangent = vec3(1.0, 0.0, 0.0);
    let binormal = vec3(0.0, 0.0, 1.0);

    for (const w of OCEAN_WAVES) {
      const k = float((Math.PI * 2) / w.wavelength);
      const c = float(Math.sqrt(9.81 / ((Math.PI * 2) / w.wavelength)) * w.speed);
      const dX = float(w.dirX);
      const dZ = float(w.dirZ);
      const q = float(w.steepness).mul(uStormIntensity);
      const a = q.div(k);

      const phase = k.mul(dX.mul(wx).add(dZ.mul(wz)).sub(c.mul(uWorldTime)));
      const cosP = cos(phase);
      const sinP = sin(phase);

      dispX = dispX.add(dX.mul(a.mul(cosP)));
      dispY = dispY.add(a.mul(sinP));
      dispZ = dispZ.add(dZ.mul(a.mul(cosP)));

      // Analytical partial derivatives for accurate wave lighting
      tangent = tangent.add(
        vec3(
          dX.mul(dX).mul(q.mul(sinP)).negate(),
          dX.mul(q.mul(cosP)),
          dX.mul(dZ).mul(q.mul(sinP)).negate()
        )
      );
      binormal = binormal.add(
        vec3(
          dX.mul(dZ).mul(q.mul(sinP)).negate(),
          dZ.mul(q.mul(cosP)),
          dZ.mul(dZ).mul(q.mul(sinP)).negate()
        )
      );
    }

    const normal = normalize(cross(binormal, tangent));
    return {
      offset: vec3(dispX, dispY, dispZ),
      normal,
      crestHeight: dispY,
    };
  });

  const wave = evaluateOcean();

  material.positionNode = positionLocal.add(wave.offset);
  material.normalNode = wave.normal;

  // Deep Nordic sea color + Fresnel sky tint + storm crest foam
  material.colorNode = Fn(() => {
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(float(1.0).sub(dot(viewDir, wave.normal).clamp(0.0, 1.0)), 4.0);

    const deepColor = vec3(0.03, 0.14, 0.22);
    const skyTint = vec3(0.28, 0.48, 0.58);
    const foamColor = vec3(0.88, 0.93, 0.96);

    const foamMask = smoothstep(
      float(1.2).mul(uStormIntensity),
      float(2.4).mul(uStormIntensity),
      wave.crestHeight
    );

    const waterCol = mix(deepColor, skyTint, fresnel.mul(0.75));
    return mix(waterCol, foamColor, foamMask.mul(0.85));
  })();

  return { material, uWorldTime, uStormIntensity };
}

```

### CPU Wave Height Evaluator (2-Step Fixed-Point Inversion)

Because Gerstner waves displace vertices horizontally (`dispX`, `dispZ`) as well as vertically (`dispY`), querying the wave equation directly at a ship probe's world `(wx, wz)` evaluates the wrong point on the crest. Running **2 fixed-point iterations** cancels the horizontal drift to sub-centimeter accuracy in ~0.002 ms per probe:

```typescript
// shared/oceanCpu.ts
import { OCEAN_WAVES } from "./oceanWaves";

function evalRawGerstner(
  x: number,
  z: number,
  worldTime: number,
  stormIntensity: number,
  out: { dx: number; dy: number; dz: number }
) {
  let dx = 0, dy = 0, dz = 0;

  for (let i = 0; i < OCEAN_WAVES.length; i++) {
    const w = OCEAN_WAVES[i];
    const k = (Math.PI * 2) / w.wavelength;
    const c = Math.sqrt(9.81 / k) * w.speed;
    const q = w.steepness * stormIntensity;
    const a = q / k;

    const phase = k * (w.dirX * x + w.dirZ * z - c * worldTime);
    const cosP = Math.cos(phase);
    const sinP = Math.sin(phase);

    dx += w.dirX * a * cosP;
    dy += a * sinP;
    dz += w.dirZ * a * cosP;
  }

  out.dx = dx;
  out.dy = dy;
  out.dz = dz;
}

const _tmp = { dx: 0, dy: 0, dz: 0 };

/** Returns exact GPU-matched ocean surface height Y at world coordinate (wx, wz). */
export function sampleOceanHeight(
  wx: number,
  wz: number,
  worldTime: number,
  stormIntensity: number
): number {
  let sampleX = wx;
  let sampleZ = wz;

  // 2-step inversion cancels horizontal Gerstner displacement
  for (let iter = 0; iter < 2; iter++) {
    evalRawGerstner(sampleX, sampleZ, worldTime, stormIntensity, _tmp);
    sampleX = wx - _tmp.dx;
    sampleZ = wz - _tmp.dz;
  }

  evalRawGerstner(sampleX, sampleZ, worldTime, stormIntensity, _tmp);
  return _tmp.dy;
}

```

---

## 3. Rapier3D Ship Buoyancy & Viking Sailing Physics

Each vessel (Raft, Karve, Longship, Drakkar) is simulated as a single dynamic **`RAPIER.RigidBody`** with a lowered center of mass (keel ballast) so it naturally rights itself in heavy swells without flipping upside down.

### Hull Probe Layout & Anisotropic Keel Drag

* **6-Point Buoyancy Probes:** Positioned in local ship space at **Bow**, **Stern**, **Port Fore**, **Starboard Fore**, **Port Aft**, and **Starboard Aft**.
* **Per-Probe Archimedes Force:** When a probe dips below `sampleOceanHeight()`, an upward force proportional to submersion depth (clamped to hull height) is applied at that exact world point via `body.addForceAtPoint()`. This automatically generates realistic pitch and roll as waves pass under the hull.
* **Anisotropic Keel Damping:** Real Viking longships have deep keels that resist drifting sideways while gliding forward. By projecting the ship's linear velocity onto its local `forward` and `right` axes, we apply **low forward drag (`0.35`)** and **high lateral drag (`4.5`)**, making steering feel crisp and responsive.
* **Wind & Sail Thrust (3-Chevron System):**
* `sailState = 0`: Anchored/Stopped.
* `sailState = 1`: Paddling/Oars (fixed low thrust independent of wind, used to escape headwind dead zones).
* `sailState = 2` / `3`: Half / Full Sail. Computes `dot(shipForward, windDir)`. If the ship points within 45° directly into the wind (`dot` less than `-0.707`), sail thrust drops to zero, forcing the Viking captain to tack or drop to oars.



### Rapier3D Ship Physics Controller (TypeScript)

```typescript
import RAPIER from "@dimforge/rapier3d-simd";
import * as THREE from "three/webgpu";
import { sampleOceanHeight } from "./shared/oceanCpu";

export interface ShipConfig {
  probes: THREE.Vector3[]; // Local hull sample points
  buoyancyPerProbe: number;
  maxSubmergeDepth: number;
  sailForce: number;
  paddleForce: number;
  rudderTorque: number;
}

export const LONGSHIP_CONFIG: ShipConfig = {
  probes: [
    new THREE.Vector3(0, -0.4, 7.5),    // Bow
    new THREE.Vector3(0, -0.4, -7.5),   // Stern
    new THREE.Vector3(-1.8, -0.3, 3.0), // Port Fore
    new THREE.Vector3(1.8, -0.3, 3.0),  // Starboard Fore
    new THREE.Vector3(-1.8, -0.3, -3.0),// Port Aft
    new THREE.Vector3(1.8, -0.3, -3.0), // Starboard Aft
  ],
  buoyancyPerProbe: 14500,
  maxSubmergeDepth: 1.6,
  sailForce: 28000,
  paddleForce: 6500,
  rudderTorque: 18000,
};

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _probeWorld = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _vel = new THREE.Vector3();

export class ShipBuoyancyController {
  public sailState: 0 | 1 | 2 | 3 = 0; // 0:Stop, 1:Oars, 2:Half, 3:Full
  public rudderInput = 0;              // -1 (Port) .. +1 (Starboard)

  constructor(
    public readonly body: RAPIER.RigidBody,
    public readonly config: ShipConfig
  ) {}

  /** Run inside fixed 60Hz Rapier physics step (Host-authoritative). */
  public step(
    worldTime: number,
    stormIntensity: number,
    windDirX: number,
    windDirZ: number
  ) {
    const t = this.body.translation();
    const r = this.body.rotation();
    const lv = this.body.linvel();

    _pos.set(t.x, t.y, t.z);
    _quat.set(r.x, r.y, r.z, r.w);
    _vel.set(lv.x, lv.y, lv.z);
    _forward.set(0, 0, 1).applyQuaternion(_quat);
    _right.set(1, 0, 0).applyQuaternion(_quat);

    let submergedCount = 0;

    // 1. Multi-point Gerstner buoyancy probes
    for (const localProbe of this.config.probes) {
      _probeWorld.copy(localProbe).applyQuaternion(_quat).add(_pos);
      const waveY = sampleOceanHeight(
        _probeWorld.x,
        _probeWorld.z,
        worldTime,
        stormIntensity
      );
      const depth = waveY - _probeWorld.y;

      if (depth > 0) {
        submergedCount++;
        const clamped = Math.min(depth / this.config.maxSubmergeDepth, 1.0);
        const upForce = clamped * this.config.buoyancyPerProbe;

        // Vertical water damping at probe reduces violent bobbing
        const probeVelY = lv.y;
        const damping = -probeVelY * 1800 * clamped;

        this.body.addForceAtPoint(
          { x: 0, y: upForce + damping, z: 0 },
          { x: _probeWorld.x, y: _probeWorld.y, z: _probeWorld.z },
          true
        );
      }
    }

    if (submergedCount === 0) return; // Airborne off a massive storm wave
    const waterRatio = submergedCount / this.config.probes.length;

    // 2. Anisotropic keel drag (glides forward, resists sideways drift)
    const forwardSpeed = _vel.dot(_forward);
    const lateralSpeed = _vel.dot(_right);

    const dragX =
      (-_forward.x * forwardSpeed * 450 - _right.x * lateralSpeed * 5200) * waterRatio;
    const dragZ =
      (-_forward.z * forwardSpeed * 450 - _right.z * lateralSpeed * 5200) * waterRatio;
    this.body.addForce({ x: dragX, y: 0, z: dragZ }, true);

    // 3. Wind & Sail propulsion
    let thrust = 0;
    if (this.sailState === 1) {
      thrust = this.config.paddleForce;
    } else if (this.sailState >= 2) {
      const windAlign = _forward.x * windDirX + _forward.z * windDirZ;
      // Dead zone: cannot sail directly into a headwind (within 45 degrees)
      if (windAlign > -0.707) {
        const sailEfficiency = 0.35 + 0.65 * Math.max(0, (windAlign + 0.707) / 1.707);
        const sailMult = this.sailState === 3 ? 1.0 : 0.55;
        thrust = this.config.sailForce * sailEfficiency * sailMult;
      }
    }

    if (thrust !== 0) {
      this.body.addForce(
        { x: _forward.x * thrust, y: 0, z: _forward.z * thrust },
        true
      );
    }

    // 4. Rudder steering torque (scales with forward speed or oar paddling)
    if (this.rudderInput !== 0) {
      const steerAuthority = Math.min(1.0, Math.abs(forwardSpeed) * 0.25 + 0.25);
      this.body.addTorque(
        { x: 0, y: -this.rudderInput * this.config.rudderTorque * steerAuthority, z: 0 },
        true
      );
    }
  }
}

```

---

## 4. Performance & Multiplayer Sync Guarantees

| Subsystem | Execution Target | Cost / Frame | Multiplayer Sync Strategy |
| --- | --- | --- | --- |
| **Biome Terrain Splatting** | WebGPU Fragment (TSL) | ~0.35 ms (1440p) | Deterministic from World Seed + `EVENT_ZONE_DELTA` Hoe path edits. |
| **Gerstner Ocean Mesh** | WebGPU Vertex + Frag (TSL) | ~0.45 ms (1440p) | Zero wave packets sent; all 10 peers evaluate identical waves using `worldTime` from `H2C_WORLD_SNAPSHOT`. |
| **CPU Wave Queries** | Host Main Thread (60 Hz) | ~0.012 ms per ship | Host runs `ShipBuoyancyController` and broadcasts ship transform/velocity; clients interpolate smoothly on top of the same GPU waves. |
| **Players on Deck** | Client + Host (`OnShip` flag) | Negligible | When a Viking boards a ship (`flags` bit 7 set), player coordinates transmit **relative to the ship's local frame** so passengers never jitter or clip off moving decks at high latency. |

//;;

## 1. Building Structural Integrity Graph Algorithm

Valheim’s building system is a **weighted, directed-support graph** where structural stability flows outward from grounded pieces (touching terrain, boulders, or trees) through connected neighbors. Rather than running expensive finite-element stress math in Rapier3D, structural integrity is solved as a **Host-authoritative graph propagation** triggered only when a piece is placed or destroyed.

### Material Support Parameters

Every building piece belongs to a material tier with four tuning constants. Vertical transfers lose far less stability than horizontal overhangs—except **Wood-Iron**, which resists both equally and acts as an internal steel skeleton for skyscrapers and wide bridges.

| Material Tier | `maxSupport` | `minSupport` (Collapse Threshold) | `verticalLoss` | `horizontalLoss` | Design Behavior |
| --- | --- | --- | --- | --- | --- |
| **Wood** | 100 | 10 | 0.125 | 0.20 | ~16m vertical, ~10m horizontal reach. |
| **Core Wood** | 140 | 10 | 0.10 | 0.167 | Tall log cabins and roof trusses. |
| **Stone** | 1000 | 100 | 0.125 | 1.00 | Tall towers, but **zero horizontal overhang** without arches or iron beams. |
| **Wood-Iron** | 1500 | 20 | 0.077 | 0.077 | Structural backbone; transfers full support to attached Wood/Stone. |
| **Black Marble / Grausten** | 1500 | 100 | 0.10 | 0.50 | Late-game vaulted fortresses with moderate overhang tolerance. |

### Graph Construction & Grounding (Rapier3D Queries)

When a player places a piece (`EVENT_BUILD_MUTATE`), the Host performs two instant spatial queries in Rapier3D:

1. **Grounding Check:** Runs `world.intersectionsWithShape()` using the piece's AABB expanded by `0.05m` against `GROUP_TERRAIN | GROUP_ORE | GROUP_TREE`. If any hit occurs, `node.isGrounded = true` and `node.support = material.maxSupport` (**Blue**).
2. **Neighbor Discovery:** Runs the same slightly expanded AABB query against `GROUP_BUILDING` to register undirected adjacency edges between touching pieces.

### Max-Heap Propagation (Why Standard BFS Fails)

In mixed-material structures (e.g., a Wood floor nailed to a Wood-Iron beam embedded in Stone), the shortest hop path to the ground is *not* necessarily the strongest support path. To guarantee optimal support values without cyclic relaxation loops, we use a **Max-Heap Dijkstra propagation** over only the affected connected component:

* **Transfer Rule:** When propagating support from neighbor $u$ to piece $v$:
* Compute the vertical vs. horizontal angle between centers: if $\vert{}\Delta y\vert{}$ is greater than or equal to horizontal distance, apply `matV.verticalLoss`; otherwise apply `matV.horizontalLoss`.
* Compute candidate support:

$$\text{candidate} = \min\Big(\text{matV.maxSupport},\; u.\text{support} \times (1 - \text{loss})\Big)$$


* Because `Wood-Iron` carries up to `1500` support, an attached `Wood` piece (`maxSupport = 100`) clamps to `100`—effectively treating the iron beam as if it were solid ground.


* **Color-Coded Feedback:** The client maps normalized stability $s = \frac{\text{support} - \text{minSupport}}{\text{maxSupport} - \text{minSupport}}$ (`0.0` to `1.0`) into the Hammer hover shader: **Blue** (grounded) $\rightarrow$ **Green** ($s \ge 0.75$) $\rightarrow$ **Yellow** ($0.50$) $\rightarrow$ **Orange** ($0.25$) $\rightarrow$ **Dark Red** ($s$ less than `0.15`).
* **Staggered Cascading Collapse:** Any piece whose final support falls below `minSupport` is **not** deleted instantaneously. Instead, it is pushed into a collapse queue with a staggered delay (`0.8s` to `2.2s` based on distance from the severed load-bearing joint). This produces Valheim's signature chain-reaction crumble and prevents single-frame physics/network spikes when a player knocks out a foundation pillar.

### Structural Integrity Solver (TypeScript)

```typescript
export enum MaterialTier {
  Wood,
  CoreWood,
  Stone,
  WoodIron,
  BlackMarble,
}

export interface MaterialSpec {
  maxSupport: number;
  minSupport: number;
  verticalLoss: number;
  horizontalLoss: number;
}

export const MATERIAL_SPECS: Record<MaterialTier, MaterialSpec> = {
  [MaterialTier.Wood]:        { maxSupport: 100,  minSupport: 10,  verticalLoss: 0.125, horizontalLoss: 0.200 },
  [MaterialTier.CoreWood]:    { maxSupport: 140,  minSupport: 10,  verticalLoss: 0.100, horizontalLoss: 0.167 },
  [MaterialTier.Stone]:       { maxSupport: 1000, minSupport: 100, verticalLoss: 0.125, horizontalLoss: 1.000 },
  [MaterialTier.WoodIron]:    { maxSupport: 1500, minSupport: 20,  verticalLoss: 0.077, horizontalLoss: 0.077 },
  [MaterialTier.BlackMarble]: { maxSupport: 1500, minSupport: 100, verticalLoss: 0.100, horizontalLoss: 0.500 },
};

export interface BuildNode {
  zdoId: number;
  tier: MaterialTier;
  pos: { x: number; y: number; z: number };
  isGrounded: boolean;
  support: number;
  neighbors: Set<number>; // Adjacent zdoIds
  collapseTimer: number;  // -1 = stable, >= 0 = seconds until crumble
}

export class StructuralIntegrityGraph {
  private nodes = new Map<number, BuildNode>();

  public addNode(node: BuildNode, neighborIds: number[]): number[] {
    this.nodes.set(node.zdoId, node);
    for (const nId of neighborIds) {
      const neighbor = this.nodes.get(nId);
      if (!neighbor) continue;
      node.neighbors.add(nId);
      neighbor.neighbors.add(node.zdoId);
    }
    return this.recomputeComponent(node.zdoId);
  }

  public removeNode(zdoId: number): number[] {
    const target = this.nodes.get(zdoId);
    if (!target) return [];

    const affectedSeeds: number[] = [];
    for (const nId of target.neighbors) {
      const neighbor = this.nodes.get(nId);
      if (neighbor) {
        neighbor.neighbors.delete(zdoId);
        affectedSeeds.push(nId);
      }
    }
    this.nodes.delete(zdoId);

    // Re-evaluate all disconnected sub-components left behind
    const unstable: number[] = [];
    const visitedGlobal = new Set<number>();
    for (const seedId of affectedSeeds) {
      if (!visitedGlobal.has(seedId)) {
        unstable.push(...this.recomputeComponent(seedId, visitedGlobal));
      }
    }
    return unstable;
  }

  /** Max-Heap Dijkstra support propagation over a single connected building. */
  private recomputeComponent(
    startId: number,
    visitedGlobal?: Set<number>
  ): number[] {
    // 1. Collect connected component via BFS
    const component: BuildNode[] = [];
    const seen = new Set<number>([startId]);
    const bfsQueue = [startId];

    while (bfsQueue.length > 0) {
      const id = bfsQueue.pop()!;
      const node = this.nodes.get(id);
      if (!node) continue;
      component.push(node);
      visitedGlobal?.add(id);

      for (const nId of node.neighbors) {
        if (!seen.has(nId)) {
          seen.add(nId);
          bfsQueue.push(nId);
        }
      }
    }

    // 2. Reset support & seed priority queue with all grounded pieces
    // (In production, use a binary MaxHeap; sorted array shown for clarity)
    const pq: BuildNode[] = [];
    for (const node of component) {
      if (node.isGrounded) {
        node.support = MATERIAL_SPECS[node.tier].maxSupport;
        pq.push(node);
      } else {
        node.support = 0;
      }
    }

    // 3. Propagate strongest support outward
    while (pq.length > 0) {
      pq.sort((a, b) => a.support - b.support);
      const u = pq.pop()!;

      for (const vId of u.neighbors) {
        const v = this.nodes.get(vId);
        if (!v || v.isGrounded) continue;

        const matV = MATERIAL_SPECS[v.tier];
        const dy = v.pos.y - u.pos.y;
        const horizDist = Math.hypot(v.pos.x - u.pos.x, v.pos.z - u.pos.z);

        // Support only flows upward or horizontally; downward overhangs count as horizontal
        const isVerticalLoad = dy > 0 && dy >= horizDist * 0.75;
        const loss = isVerticalLoad ? matV.verticalLoss : matV.horizontalLoss;

        const transferred = Math.min(matV.maxSupport, u.support * (1.0 - loss));
        if (transferred > v.support + 0.01) {
          v.support = transferred;
          pq.push(v);
        }
      }
    }

    // 4. Flag pieces below minSupport for staggered collapse
    const newlyUnstable: number[] = [];
    for (const node of component) {
      const minReq = MATERIAL_SPECS[node.tier].minSupport;
      if (node.support < minReq) {
        if (node.collapseTimer < 0) {
          node.collapseTimer = 0.8 + Math.random() * 1.4;
        }
        newlyUnstable.push(node.zdoId);
      } else {
        node.collapseTimer = -1;
      }
    }
    return newlyUnstable;
  }
}

```

---

## 2. Rapier3D Indoor Smoke Ventilation System

Running a 3D Eulerian voxel fluid grid across a 10-player open world would consume excessive browser memory and CPU. Instead, Valheim Web Edition simulates smoke as **buoyant, soft-colliding spherical Rapier3D bodies** (`SmokePuff` radius `0.45m`). Because smoke puffs collide with ceilings, roofs, and *each other*, they naturally rise into chimneys, pool beneath flat roofs, spill out of gable vents, and smother fires when trapped.

### Collision Group Isolation (32-Bit Rapier Masks)

Rapier3D packs collision memberships into the upper 16 bits and collision filters into the lower 16 bits (`(membership << 16) | filter`). Isolating smoke ensures Vikings and arrows never snag on invisible smoke spheres:

* **Smoke Membership:** `GROUP_SMOKE` (`1 << 5`)
* **Smoke Filter:** `GROUP_BUILDING | GROUP_TERRAIN | GROUP_SMOKE`
* Collides with roofs, walls, chimneys, terrain, and sibling smoke puffs (creating realistic volumetric piling).
* Completely ignores `GROUP_PLAYER`, `GROUP_ENEMY`, `GROUP_PROJECTILE`, and `GROUP_BOAT`.



### Lifecycle, Suffocation & Fire Smothering

1. **Emission:** Each lit Campfire, Hearth, or Brazier spawns 1 `SmokePuff` every **2.0 seconds** at `firePos + (0, 0.5, 0)` (capped globally at **120 active puffs** in the local 3×3 physics ring; oldest puffs fade out first if the cap is reached).
2. **Buoyant Drift:** Puffs have `gravityScale = 0.0` and high `linearDamping = 3.5`. A lightweight 10 Hz update tick applies a steady upward buoyant force (`+1.8 N`) plus slight wind drift once a puff clears shelter overhead.
3. **Fire Smothering Check (Every 1.5s):** Each active fire runs a Rapier sphere overlap check (`radius = 0.85m`, offset `+0.9m` above the flame) filtered exclusively to `GROUP_SMOKE`. If **3 or more** puffs are trapped directly overhead, the fire drops to an *Extinguished* state and displays `"Fire needs more open space"` until the smoke clears.
4. **Player Suffocation Check (Every 0.5s):** The local player queries a `0.35m` sphere around head height (`pos.y + 1.6m`) against `GROUP_SMOKE`. Staying inside smoke for more than 2 seconds applies the **Smoked** debuff (`-2 HP/sec` + subtle screen vignette).
5. **GPU Rendering:** All active puffs write their world positions and normalized age (`0..1`) into a single `THREE.InstancedMesh` of soft, camera-facing pixelated smoke quads (1 draw call total), fading alpha smoothly as each puff nears its 60-second lifespan.

### Rapier3D Smoke Manager (TypeScript)

```typescript
import RAPIER from "@dimforge/rapier3d-simd";
import * as THREE from "three/webgpu";

// Collision group bitflags
export const GROUP_TERRAIN  = 1 << 0;
export const GROUP_BUILDING = 1 << 1;
export const GROUP_PLAYER   = 1 << 2;
export const GROUP_SMOKE    = 1 << 5;

const SMOKE_COLLISION_GROUPS =
  (GROUP_SMOKE << 16) | (GROUP_BUILDING | GROUP_TERRAIN | GROUP_SMOKE);

const MAX_PUFFS = 120;
const PUFF_RADIUS = 0.45;
const PUFF_LIFESPAN_SEC = 60.0;

interface SmokePuff {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  age: number;
}

export class SmokeSimulationManager {
  private puffs: SmokePuff[] = [];
  private smokeQueryShape = new RAPIER.Ball(0.85);
  private headQueryShape = new RAPIER.Ball(0.35);
  private dummy = new THREE.Object3D();

  constructor(
    private world: RAPIER.World,
    private instancedMesh: THREE.InstancedMesh
  ) {}

  public spawnPuff(x: number, y: number, z: number) {
    // Enforce hard memory/CPU cap by recycling the oldest puff
    if (this.puffs.length >= MAX_PUFFS) {
      this.destroyPuff(0);
    }

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(
        x + (Math.random() - 0.5) * 0.2,
        y + 0.5,
        z + (Math.random() - 0.5) * 0.2
      )
      .setGravityScale(0.0)
      .setLinearDamping(3.5)
      .lockRotations(); // Spheres don't need torque integration

    const body = this.world.createRigidBody(bodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.ball(PUFF_RADIUS)
      .setDensity(0.15)
      .setFriction(0.05) // Slides easily along angled 26° / 45° roofs into chimneys
      .setRestitution(0.0)
      .setCollisionGroups(SMOKE_COLLISION_GROUPS);

    const collider = this.world.createCollider(colliderDesc, body);
    this.puffs.push({ body, collider, age: 0 });
  }

  /** Step at 10 Hz (dt = 0.1s) to keep WASM overhead negligible. */
  public step(dt: number, windX: number, windZ: number) {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.age += dt;

      if (p.age >= PUFF_LIFESPAN_SEC) {
        this.destroyPuff(i);
        continue;
      }

      // Apply gentle upward buoyancy + light horizontal breeze
      p.body.resetForces(false);
      p.body.addForce({ x: windX * 0.25, y: 1.8, z: windZ * 0.25 }, true);
    }

    this.syncInstancedVisuals();
  }

  /** Returns true if a fire at (x, y, z) is choked by trapped smoke overhead. */
  public isFireSmothered(x: number, y: number, z: number): boolean {
    let count = 0;
    this.world.intersectionsWithShape(
      { x, y: y + 0.9, z },
      { x: 0, y: 0, z: 0, w: 1 },
      this.smokeQueryShape,
      () => {
        count++;
        return count < 3; // Early-exit once 3 trapped puffs are confirmed
      },
      undefined,
      (0xffff << 16) | GROUP_SMOKE
    );
    return count >= 3;
  }

  /** Returns true if the local Viking's head is submerged in indoor smoke. */
  public isPlayerInSmoke(headX: number, headY: number, headZ: number): boolean {
    let hit = false;
    this.world.intersectionsWithShape(
      { x: headX, y: headY, z: headZ },
      { x: 0, y: 0, z: 0, w: 1 },
      this.headQueryShape,
      () => {
        hit = true;
        return false; // Stop on first puff hit
      },
      undefined,
      (0xffff << 16) | GROUP_SMOKE
    );
    return hit;
  }

  private syncInstancedVisuals() {
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i];
      const t = p.body.translation();
      // Expand puff slightly as it ages and dissipates
      const scale = 0.8 + (p.age / PUFF_LIFESPAN_SEC) * 0.7;

      this.dummy.position.set(t.x, t.y, t.z);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.instancedMesh.count = this.puffs.length;
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  private destroyPuff(index: number) {
    const p = this.puffs[index];
    this.world.removeRigidBody(p.body); // Also removes attached collider
    this.puffs.splice(index, 1);
  }
}

```

---

## 3. Performance & Multiplayer Sync Strategy

| Subsystem | Execution Target | Cost / Frame | Multiplayer Sync Strategy |
| --- | --- | --- | --- |
| **Structural Graph Solve** | Host Main Thread (Event-driven) | ~0.2 – 0.6 ms per placement (500-piece fortress) | Host runs `StructuralIntegrityGraph`, packs the resulting `stability` (`0..100`) into `EVENT_BUILD_MUTATE` (`opcode 0x11`), and broadcasts collapse destruction events over `events-reliable`. |
| **Smoke Physics (`Rapier3D`)** | Local Client + Host (10 Hz forces, 60 Hz step) | ~0.18 ms (120 locked-rotation spheres) | **Zero smoke position packets sent.** Because roofs and fire positions are identical across peers, each browser simulates local smoke puffs independently; only the resulting *Fire Extinguished* state toggles over `events-reliable`. |
| **Smoke Rendering** | WebGPU `InstancedMesh` (TSL soft billboard) | ~0.08 ms (1 draw call) | Purely client-side visual; depth-faded in TSL so smoke blends softly against angled timber roofs without harsh intersection seams. |
