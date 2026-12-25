// Concentric 3x3 Physics / 5x5 Detail / 13x13 Horizon Zone Streamer, Ocean Mesh, Instanced Props, Trees, Ores & Sacrificial Stones
import * as THREE from "three/webgpu";
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import type { RapierModule } from "../physics/rapier";
import { PhysicsZoneStreamer } from "../physics/PhysicsZoneStreamer";
import {
  GROUP_PLAYER,
  GROUP_TERRAIN,
  GROUP_TREE_ORE,
  packCollisionGroups,
} from "../physics/PhysicsWorld";
import {
  WorldSampler,
  ZONE_SIZE,
  ZONE_VERTS,
  ZoneAltarPlacement,
  ZoneDungeonPlacement,
  ZoneOrePlacement,
  ZonePickupPlacement,
  ZonePlacementData,
  ZoneTreePlacement,
  ZoneVegvisirPlacement,
  createWorldSampler,
  generateZonePlacements,
} from "../shared/terrainMath";
import { buildChunkData, ChunkResult } from "../workers/terrain.worker";
import { GameTextureSet } from "../engine/TextureFactory";
import { cloneStaticGlb } from "../engine/AssetLibrary";
import {
  createBiomeTerrainMaterial,
  createHorizonTerrainMaterial,
} from "../materials/TerrainMaterial";
import { createOceanMaterial, OceanMaterialHandle } from "../materials/OceanMaterial";
import { createFoliageCanopyMaterial } from "../materials/FoliageMaterial";
import { BiomeId, FORSAKEN_BOSSES } from "../shared/gameData";

export interface ActiveTreeState {
  data: ZoneTreePlacement;
  zoneKey: string;
  hp: number;
  maxHp: number;
  chopped: boolean;
  collider: RAPIER_TYPES.Collider | null;
  trunkInstIdx: number;
  canopyInstIdx: number;
  canopyKind: "beech" | "pine";
  glbMesh?: THREE.Object3D;
}

export interface ActiveFallingLog {
  zdoId: number;
  body: RAPIER_TYPES.RigidBody;
  mesh: THREE.Mesh;
  hp: number;
  ttl: number;
  woodType: ZoneTreePlacement["woodType"];
  qty: number;
}

export interface ActivePickupState {
  data: ZonePickupPlacement;
  zoneKey: string;
  collected: boolean;
  instIdx: number;
  glbMesh?: THREE.Object3D;
}

export interface ActiveOreState {
  data: ZoneOrePlacement;
  zoneKey: string;
  voxels: Map<string, [number, number, number]>;
  mesh: THREE.InstancedMesh;
  glbMesh?: THREE.Object3D;
}

export interface ZoneHeightDeltaRecord {
  deltas: Map<number, number>; // vertIdx -> deltaCm
  pathWeights: Float32Array;
}

interface LoadedChunk {
  key: string;
  zoneX: number;
  zoneZ: number;
  lodStep: 1 | 4;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  rapierHeights: Float32Array | null;
  placements: ZonePlacementData | null;
  trees: ActiveTreeState[];
  pickups: ActivePickupState[];
  ores: ActiveOreState[];
  altars: Array<{ data: ZoneAltarPlacement; mesh: THREE.Group }>;
  vegvisirs: Array<{ data: ZoneVegvisirPlacement; mesh: THREE.Object3D }>;
  dungeons: Array<{ data: ZoneDungeonPlacement; mesh: THREE.Object3D }>;
  trunkInst: THREE.InstancedMesh | null;
  beechInst: THREE.InstancedMesh | null;
  pineInst: THREE.InstancedMesh | null;
  pickupInst: THREE.InstancedMesh | null;
}

function buildSharedGridIndexBuffer(vertsPerSide: number): Uint16Array {
  const cells = vertsPerSide - 1;
  const indices = new Uint16Array(cells * cells * 6);
  let ptr = 0;
  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      const i00 = row * vertsPerSide + col;
      const i10 = i00 + 1;
      const i01 = (row + 1) * vertsPerSide + col;
      const i11 = i01 + 1;
      indices[ptr++] = i00;
      indices[ptr++] = i01;
      indices[ptr++] = i10;
      indices[ptr++] = i10;
      indices[ptr++] = i01;
      indices[ptr++] = i11;
    }
  }
  return indices;
}

export class ZoneStreamer {
  public sampler: WorldSampler;
  public physicsStreamer: PhysicsZoneStreamer;
  public oceanHandle: OceanMaterialHandle;
  public oceanMesh: THREE.Mesh;

  private detailMaterial: THREE.MeshStandardNodeMaterial;
  private horizonMaterial: THREE.MeshStandardNodeMaterial;
  private foliageMaterials: {
    beech: ReturnType<typeof createFoliageCanopyMaterial>;
    pine: ReturnType<typeof createFoliageCanopyMaterial>;
  };

  private detailIndices = new THREE.BufferAttribute(buildSharedGridIndexBuffer(ZONE_VERTS), 1);
  private horizonIndices = new THREE.BufferAttribute(
    buildSharedGridIndexBuffer(ZONE_SIZE / 4 + 1),
    1
  );

  private detailChunks = new Map<string, LoadedChunk>();
  private horizonChunks = new Map<string, LoadedChunk>();
  private pendingRequests = new Map<string, { zoneX: number; zoneZ: number; lodStep: 1 | 4 }>();
  private incomingChunkQueue: ChunkResult[] = [];
  private colliderMountQueue: Array<{
    zoneX: number;
    zoneZ: number;
    rapierHeights: Float32Array;
    key: string;
  }> = [];

  private workers: Worker[] = [];
  private workerCursor = 0;
  private nextReqId = 1;
  private lastCenterZoneX = 999999;
  private lastCenterZoneZ = 999999;

  // Persistent world deltas
  public choppedTreeIds = new Set<number>();
  public collectedPickupIds = new Set<number>();
  public carvedOreVoxels = new Map<number, Set<string>>();
  public zoneHeightDeltas = new Map<string, ZoneHeightDeltaRecord>();
  public fallingLogs: ActiveFallingLog[] = [];
  public sacrificialStonesGroup = new THREE.Group();
  public trophyHookMeshes: THREE.Mesh[] = [];

  // Shared geometries & materials for instancing (zero per-chunk GPU material/geometry leaks)
  private trunkGeo = new THREE.CylinderGeometry(0.24, 0.38, 6.2, 6);
  private canopyGeo = new THREE.ConeGeometry(2.3, 5.0, 6);
  private fallingLogGeo = new THREE.CylinderGeometry(0.32, 0.38, 5.5, 6);
  private trunkMat: THREE.MeshStandardMaterial;
  private pickupGeo = new THREE.DodecahedronGeometry(0.28, 0);
  private pickupMat = new THREE.MeshStandardMaterial({ roughness: 0.72 });
  private oreCubeGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  private oreMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private altarBaseGeo = new THREE.CylinderGeometry(3.5, 4.0, 0.7, 8);
  private altarBowlGeo = new THREE.CylinderGeometry(0.9, 0.6, 1.3, 8);
  private altarBaseMat = new THREE.MeshStandardMaterial({ color: 0x5c6066, roughness: 0.85 });
  private altarBowlMats = new Map<number, THREE.MeshStandardMaterial>();
  private vegvisirGeo = new THREE.BoxGeometry(0.9, 2.5, 0.45);
  private vegvisirMat = new THREE.MeshStandardMaterial({
    color: 0x5e6268,
    emissive: 0x99281d,
    emissiveIntensity: 0.65,
  });
  private dummy = new THREE.Object3D();
  private colorTmp = new THREE.Color();

  // 4 Global InstancedMeshes + 1 Global Grass Tuft InstancedMesh (1 draw call for all grass tufts!)
  private globalTrunkInst!: THREE.InstancedMesh;
  private globalBeechInst!: THREE.InstancedMesh;
  private globalPineInst!: THREE.InstancedMesh;
  private globalPickupInst!: THREE.InstancedMesh;
  private globalGrassInst!: THREE.InstancedMesh;
  private grassTuftGeo: THREE.BufferGeometry;
  private grassTuftMat = new THREE.MeshStandardMaterial({
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  private globalPropsDirty = false;
  private readonly MAX_GLOBAL_TREES = 560;
  private readonly MAX_GLOBAL_PICKUPS = 480;
  private readonly MAX_GLOBAL_GRASS = 2000;
  private readonly HORIZON_RADIUS = 4; // 9x9 ring (576m x 576m) = 56 meshes vs 144

  constructor(
    public seed: number,
    private R: RapierModule,
    private world: RAPIER_TYPES.World,
    private scene: THREE.Scene,
    private textures: GameTextureSet
  ) {
    this.sampler = createWorldSampler(seed);
    this.physicsStreamer = new PhysicsZoneStreamer(R, world);

    this.detailMaterial = createBiomeTerrainMaterial(textures.biomeArray);
    this.horizonMaterial = createHorizonTerrainMaterial(textures.biomeArray);
    this.foliageMaterials = {
      beech: createFoliageCanopyMaterial(0x3a6e2d),
      pine: createFoliageCanopyMaterial(0x1f4725),
    };

    this.trunkMat = new THREE.MeshStandardMaterial({
      map: textures.barkTex,
      roughness: 0.9,
    });

    this.globalTrunkInst = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, this.MAX_GLOBAL_TREES);
    this.globalTrunkInst.castShadow = true;
    this.globalTrunkInst.receiveShadow = true;
    this.globalTrunkInst.frustumCulled = false;
    this.globalTrunkInst.count = 0;
    this.scene.add(this.globalTrunkInst);

    this.globalBeechInst = new THREE.InstancedMesh(
      this.canopyGeo,
      this.foliageMaterials.beech.material,
      this.MAX_GLOBAL_TREES
    );
    this.globalBeechInst.castShadow = true;
    this.globalBeechInst.frustumCulled = false;
    this.globalBeechInst.count = 0;
    this.scene.add(this.globalBeechInst);

    this.globalPineInst = new THREE.InstancedMesh(
      this.canopyGeo,
      this.foliageMaterials.pine.material,
      this.MAX_GLOBAL_TREES
    );
    this.globalPineInst.castShadow = true;
    this.globalPineInst.frustumCulled = false;
    this.globalPineInst.count = 0;
    this.scene.add(this.globalPineInst);

    this.globalPickupInst = new THREE.InstancedMesh(
      this.pickupGeo,
      this.pickupMat,
      this.MAX_GLOBAL_PICKUPS
    );
    this.globalPickupInst.castShadow = false;
    this.globalPickupInst.frustumCulled = false;
    this.globalPickupInst.count = 0;
    this.scene.add(this.globalPickupInst);

    this.grassTuftGeo = this.buildGrassTuftGeometry();
    this.globalGrassInst = new THREE.InstancedMesh(
      this.grassTuftGeo,
      this.grassTuftMat,
      this.MAX_GLOBAL_GRASS
    );
    this.globalGrassInst.castShadow = false;
    this.globalGrassInst.receiveShadow = true;
    this.globalGrassInst.frustumCulled = false;
    this.globalGrassInst.count = 0;
    this.scene.add(this.globalGrassInst);

    this.oceanHandle = createOceanMaterial();
    const oceanGeo = new THREE.PlaneGeometry(460, 460, 64, 64);
    oceanGeo.rotateX(-Math.PI / 2);
    this.oceanMesh = new THREE.Mesh(oceanGeo, this.oceanHandle.material);
    this.oceanMesh.receiveShadow = true;
    this.oceanMesh.name = "GerstnerOcean";
    this.scene.add(this.oceanMesh);

    this.buildSacrificialStonesMonument();
    this.initWorkerPool();
  }

  private buildGrassTuftGeometry(): THREE.BufferGeometry {
    // 3-blade curved tapered grass tuft (matches Godot TerrainChunk._get_grass_tuft_mesh)
    const verts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const yaw = (i * Math.PI * 2) / 3 + 0.25;
      const fx = Math.cos(yaw);
      const fz = Math.sin(yaw);
      const sx = -fz;
      const sz = fx;
      const h = i === 0 ? 0.54 : i === 1 ? 0.46 : 0.4;
      const lean = i === 0 ? 0.14 : 0.19;
      const b0x = fx * 0.05;
      const b0z = fz * 0.05;
      const bl = [b0x - sx * 0.075, 0, b0z - sz * 0.075];
      const br = [b0x + sx * 0.075, 0, b0z + sz * 0.075];
      const ml = [b0x + fx * lean * 0.45 - sx * 0.048, h * 0.55, b0z + fz * lean * 0.45 - sz * 0.048];
      const mr = [b0x + fx * lean * 0.45 + sx * 0.048, h * 0.55, b0z + fz * lean * 0.45 + sz * 0.048];
      const tip = [b0x + fx * lean, h, b0z + fz * lean];
      verts.push(...bl, ...br, ...mr, ...bl, ...mr, ...ml, ...ml, ...mr, ...tip);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private initWorkerPool(): void {
    if (typeof Worker === "undefined") return;
    // Cap at 2 workers to minimize V8 isolate RAM overhead while keeping streaming async
    const count = Math.min(2, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    for (let i = 0; i < count; i++) {
      try {
        const w = new Worker(new URL("../workers/terrain.worker.ts", import.meta.url), {
          type: "module",
        });
        w.onmessage = (e: MessageEvent<ChunkResult>) => {
          this.incomingChunkQueue.push(e.data);
        };
        this.workers.push(w);
      } catch {
        // Fallback to synchronous buildChunkData
      }
    }
  }

  private buildSacrificialStonesMonument(): void {
    const [originY] = this.sampler.sampleBiomeAndHeight(0, 0);
    this.sacrificialStonesGroup.position.set(0, originY, 0);
    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.textures.stoneTex,
      roughness: 0.85,
    });

    const floorRing = new THREE.Mesh(
      new THREE.CylinderGeometry(11.5, 12.2, 0.35, 16),
      stoneMat
    );
    floorRing.position.y = 0.12;
    floorRing.receiveShadow = true;
    this.sacrificialStonesGroup.add(floorRing);

    const centralBrazier = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.4, 0.9, 8),
      stoneMat
    );
    centralBrazier.position.y = 0.55;
    centralBrazier.castShadow = true;
    this.sacrificialStonesGroup.add(centralBrazier);
    const emberOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.48, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffaa44 })
    );
    emberOrb.position.y = 1.15;
    this.sacrificialStonesGroup.add(emberOrb);
    const centerLight = new THREE.PointLight(0xff9d42, 4.5, 22);
    centerLight.position.y = 1.8;
    this.sacrificialStonesGroup.add(centerLight);

    const pillarGeo = new THREE.BoxGeometry(1.7, 5.2, 0.9);
    const hookGeo = new THREE.OctahedronGeometry(0.42, 0);

    for (let i = 0; i < FORSAKEN_BOSSES.length; i++) {
      const boss = FORSAKEN_BOSSES[i];
      // Offset ring by PI/8 so no stone pillar blocks the initial camera behind spawn (0, 4)
      const ang = ((i + 0.5) / FORSAKEN_BOSSES.length) * Math.PI * 2;
      const r = 9.5;
      const px = Math.cos(ang) * r;
      const pz = Math.sin(ang) * r;

      const pillar = new THREE.Mesh(pillarGeo, stoneMat);
      pillar.position.set(px, 2.5, pz);
      pillar.rotation.y = -ang + Math.PI / 2;
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      this.sacrificialStonesGroup.add(pillar);

      void cloneStaticGlb("./assets/models/world/altars/sacrificial_stone.glb").then((glb) => {
        if (!glb) return;
        glb.position.set(px, 0, pz);
        glb.rotation.y = -ang + Math.PI / 2;
        this.sacrificialStonesGroup.add(glb);
        pillar.visible = false;
      });

      const hookMat = new THREE.MeshStandardMaterial({
        color: boss.color,
        emissive: 0x000000,
        roughness: 0.5,
      });
      const hook = new THREE.Mesh(hookGeo, hookMat);
      hook.position.set(Math.cos(ang) * (r - 0.65), 2.7, Math.sin(ang) * (r - 0.65));
      hook.visible = false;
      this.sacrificialStonesGroup.add(hook);
      this.trophyHookMeshes.push(hook);
    }

    this.scene.add(this.sacrificialStonesGroup);
  }

  public setHungBosses(hungIndices: Set<number>): void {
    for (let i = 0; i < this.trophyHookMeshes.length; i++) {
      const mesh = this.trophyHookMeshes[i];
      const hung = hungIndices.has(i);
      mesh.visible = hung;
      if (hung) {
        (mesh.material as THREE.MeshStandardMaterial).emissive.setHex(
          FORSAKEN_BOSSES[i].color
        );
      }
    }
  }

  public update(playerX: number, playerZ: number, worldTime: number, stormIntensity: number): void {
    this.oceanHandle.uWorldTime.value = worldTime;
    this.oceanHandle.uStormIntensity.value = stormIntensity;
    this.foliageMaterials.beech.uTime.value = worldTime;
    this.foliageMaterials.pine.uTime.value = worldTime;

    this.oceanMesh.position.set(Math.floor(playerX), 0, Math.floor(playerZ));

    for (let i = this.fallingLogs.length - 1; i >= 0; i--) {
      const log = this.fallingLogs[i];
      const t = log.body.translation();
      const r = log.body.rotation();
      log.mesh.position.set(t.x, t.y, t.z);
      log.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      log.ttl -= 1 / 60;
      if (log.ttl <= 0) {
        this.world.removeRigidBody(log.body);
        this.scene.remove(log.mesh);
        this.fallingLogs.splice(i, 1);
      }
    }

    // Time-slice incoming worker chunks: mount at most 1 detail chunk + 4 horizon chunks per frame
    const initialBoot = this.detailChunks.size < 9;
    let detailBudget = initialBoot ? 4 : 1;
    let horizonBudget = initialBoot ? 12 : 4;
    for (let i = 0; i < this.incomingChunkQueue.length && (detailBudget > 0 || horizonBudget > 0); ) {
      const res = this.incomingChunkQueue[i];
      if (res.lodStep === 1 && detailBudget > 0) {
        this.incomingChunkQueue.splice(i, 1);
        this.applyWorkerChunk(res);
        detailBudget--;
      } else if (res.lodStep === 4 && horizonBudget > 0) {
        this.incomingChunkQueue.splice(i, 1);
        this.applyWorkerChunk(res);
        horizonBudget--;
      } else {
        i++;
      }
    }

    // Time-slice Rapier heightfield, tree & ore voxel BVH mounting: 1 per frame during exploration
    let budget = this.physicsStreamer.zones.size < 4 ? 9 : 1;
    while (this.colliderMountQueue.length > 0 && budget > 0) {
      const item = this.colliderMountQueue.shift()!;
      const chunk = this.detailChunks.get(item.key);
      if (chunk) {
        this.mountZonePhysics(chunk, item.rapierHeights);
        budget--;
      }
    }

    if (this.globalPropsDirty) {
      this.rebuildGlobalPropInstances();
    }

    // 12m zone-boundary hysteresis deadzone: prevents flip-flopping on 64m seams (e.g. x = 0)
    if (this.lastCenterZoneX !== 999999) {
      const centerX = (this.lastCenterZoneX + 0.5) * ZONE_SIZE;
      const centerZ = (this.lastCenterZoneZ + 0.5) * ZONE_SIZE;
      const deadzoneLimit = ZONE_SIZE * 0.5 + 12;
      if (
        Math.abs(playerX - centerX) <= deadzoneLimit &&
        Math.abs(playerZ - centerZ) <= deadzoneLimit
      ) {
        return;
      }
    }

    const czX = Math.floor(playerX / ZONE_SIZE);
    const czZ = Math.floor(playerZ / ZONE_SIZE);
    if (czX === this.lastCenterZoneX && czZ === this.lastCenterZoneZ) return;
    this.lastCenterZoneX = czX;
    this.lastCenterZoneZ = czZ;

    this.reconcileRings(czX, czZ);
    if (this.globalPropsDirty) {
      this.rebuildGlobalPropInstances();
    }
  }

  private mountZonePhysics(chunk: LoadedChunk, rapierHeights: Float32Array): void {
    this.physicsStreamer.mountTerrainZone(chunk.zoneX, chunk.zoneZ, rapierHeights);
    for (const ore of chunk.ores) {
      this.remountOrePhysics(ore);
    }
    for (const tree of chunk.trees) {
      if (tree.chopped || tree.collider) continue;
      const colDesc = this.R.ColliderDesc.cylinder(3.0 * tree.data.scale, 0.36 * tree.data.scale)
        .setTranslation(tree.data.x, tree.data.y + 3.0 * tree.data.scale, tree.data.z)
        .setCollisionGroups(
          packCollisionGroups(GROUP_TREE_ORE, GROUP_PLAYER | GROUP_TERRAIN | 0xffff)
        );
      tree.collider = this.world.createCollider(colDesc);
    }
  }

  private unmountZoneTreeColliders(key: string): void {
    const chunk = this.detailChunks.get(key);
    if (!chunk) return;
    for (const tree of chunk.trees) {
      if (tree.collider) {
        this.world.removeCollider(tree.collider, false);
        tree.collider = null;
      }
    }
  }

  private rebuildGlobalPropInstances(): void {
    this.globalPropsDirty = false;
    let tIdx = 0;
    let bIdx = 0;
    let pIdx = 0;
    let pickIdx = 0;

    for (const chunk of this.detailChunks.values()) {
      for (let i = 0; i < chunk.trees.length; i++) {
        const tree = chunk.trees[i];
        if (tree.chopped || tree.glbMesh || tIdx >= this.MAX_GLOBAL_TREES) continue;
        const d = tree.data;
        this.dummy.position.set(d.x, d.y + 3.0 * d.scale, d.z);
        this.dummy.rotation.set(0, (d.zdoId % 7) * 0.9, 0);
        this.dummy.scale.setScalar(d.scale);
        this.dummy.updateMatrix();
        this.globalTrunkInst.setMatrixAt(tIdx, this.dummy.matrix);
        tree.trunkInstIdx = tIdx++;

        this.dummy.position.set(d.x, d.y + 6.4 * d.scale, d.z);
        this.dummy.scale.set(d.scale, d.scale * 1.15, d.scale);
        this.dummy.updateMatrix();
        if (tree.canopyKind === "pine") {
          this.globalPineInst.setMatrixAt(pIdx, this.dummy.matrix);
          tree.canopyInstIdx = pIdx++;
        } else {
          this.globalBeechInst.setMatrixAt(bIdx, this.dummy.matrix);
          tree.canopyInstIdx = bIdx++;
        }
      }

      for (let i = 0; i < chunk.pickups.length; i++) {
        const p = chunk.pickups[i];
        if (p.collected || p.glbMesh || pickIdx >= this.MAX_GLOBAL_PICKUPS) continue;
        const d = p.data;
        const hex =
          d.item === "raspberry"
            ? 0xd62b3d
            : d.item === "mushroom" || d.item === "red_mushroom"
              ? 0xd96426
              : d.item === "honey"
                ? 0xf0be32
                : d.item === "blueberry"
                  ? 0x3b67d9
                  : d.item === "flint"
                    ? 0xa2acb8
                    : 0x7a7e85;
        this.dummy.position.set(d.x, d.y + 0.22, d.z);
        this.dummy.rotation.set(0, (d.zdoId % 11) * 0.7, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.globalPickupInst.setMatrixAt(pickIdx, this.dummy.matrix);
        this.globalPickupInst.setColorAt(pickIdx, this.colorTmp.setHex(hex));
        p.instIdx = pickIdx++;
      }
    }

    // Populate instanced 3-blade grass tufts across nearby detail chunks
    let gIdx = 0;
    const grassSample: [number, number] = [0, 0];
    for (const chunk of this.detailChunks.values()) {
      const originX = chunk.zoneX * ZONE_SIZE;
      const originZ = chunk.zoneZ * ZONE_SIZE;
      let s = ((chunk.zoneX * 73856093) ^ (chunk.zoneZ * 19349663) ^ this.seed) >>> 0;
      for (let i = 0; i < 64 && gIdx < this.MAX_GLOBAL_GRASS; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const lx = 2 + ((s & 0xffff) / 65536) * (ZONE_SIZE - 4);
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const lz = 2 + ((s & 0xffff) / 65536) * (ZONE_SIZE - 4);
        const wx = originX + lx;
        const wz = originZ + lz;
        if (wx * wx + wz * wz < 196) continue; // keep Sacrificial Stones plaza clean
        this.sampler.sampleBiomeAndHeightInto(wx, wz, grassSample as [number, BiomeId]);
        const gy = grassSample[0];
        const b = grassSample[1];
        if (gy < 1.0 || b === 5 || b === 3 || b === 8) continue;
        const sc = 0.8 + ((s >>> 16) / 65536) * 0.65;
        this.dummy.position.set(wx, gy - 0.03, wz);
        this.dummy.rotation.set(0, ((s >>> 8) & 255) * 0.025, 0);
        this.dummy.scale.setScalar(sc);
        this.dummy.updateMatrix();
        this.globalGrassInst.setMatrixAt(gIdx, this.dummy.matrix);
        const gHex = b === 4 ? 0xb89e48 : b === 1 ? 0x3b6331 : b === 2 ? 0x455234 : b === 6 ? 0x5c686e : 0x5c8f3d;
        this.globalGrassInst.setColorAt(gIdx, this.colorTmp.setHex(gHex));
        gIdx++;
      }
    }

    this.globalTrunkInst.count = tIdx;
    this.globalTrunkInst.instanceMatrix.needsUpdate = true;
    this.globalBeechInst.count = bIdx;
    this.globalBeechInst.instanceMatrix.needsUpdate = true;
    this.globalPineInst.count = pIdx;
    this.globalPineInst.instanceMatrix.needsUpdate = true;
    this.globalPickupInst.count = pickIdx;
    this.globalPickupInst.instanceMatrix.needsUpdate = true;
    if (this.globalPickupInst.instanceColor) {
      this.globalPickupInst.instanceColor.needsUpdate = true;
    }
    this.globalGrassInst.count = gIdx;
    this.globalGrassInst.instanceMatrix.needsUpdate = true;
    if (this.globalGrassInst.instanceColor) {
      this.globalGrassInst.instanceColor.needsUpdate = true;
    }
  }

  private reconcileRings(czX: number, czZ: number): void {
    const wantedDetail = new Set<string>();
    const wantedHorizon = new Set<string>();
    const wantedPhysics = new Set<string>();
    const hr = this.HORIZON_RADIUS;

    for (let dz = -hr; dz <= hr; dz++) {
      for (let dx = -hr; dx <= hr; dx++) {
        const zx = czX + dx;
        const zz = czZ + dz;
        const key = `${zx},${zz}`;
        if (Math.abs(dx) <= 2 && Math.abs(dz) <= 2) {
          wantedDetail.add(key);
          if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) {
            wantedPhysics.add(key);
          }
        } else {
          wantedHorizon.add(key);
        }
      }
    }

    for (const key of [...this.physicsStreamer.zones.keys()]) {
      if (!wantedPhysics.has(key)) {
        this.physicsStreamer.unmountZone(key);
        this.unmountZoneTreeColliders(key);
      }
    }

    for (const [key, chunk] of this.detailChunks) {
      if (!wantedDetail.has(key)) {
        this.unloadChunk(chunk);
        this.detailChunks.delete(key);
      }
    }

    for (const [key, chunk] of this.horizonChunks) {
      if (!wantedHorizon.has(key)) {
        this.unloadChunk(chunk);
        this.horizonChunks.delete(key);
      }
    }

    const detailJobs: Array<{ zx: number; zz: number; dist: number }> = [];
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const zx = czX + dx;
        const zz = czZ + dz;
        const key = `${zx},${zz}`;
        if (!this.detailChunks.has(key)) {
          detailJobs.push({ zx, zz, dist: dx * dx + dz * dz });
        } else if (wantedPhysics.has(key) && !this.physicsStreamer.hasZone(key)) {
          const existing = this.detailChunks.get(key)!;
          if (existing.rapierHeights) {
            this.colliderMountQueue.push({
              zoneX: zx,
              zoneZ: zz,
              rapierHeights: existing.rapierHeights,
              key,
            });
          }
        }
      }
    }
    detailJobs.sort((a, b) => a.dist - b.dist);
    for (const j of detailJobs) {
      this.requestChunk(j.zx, j.zz, 1);
    }

    for (let dz = -hr; dz <= hr; dz++) {
      for (let dx = -hr; dx <= hr; dx++) {
        if (Math.abs(dx) <= 2 && Math.abs(dz) <= 2) continue;
        const zx = czX + dx;
        const zz = czZ + dz;
        const key = `${zx},${zz}`;
        if (!this.horizonChunks.has(key)) {
          this.requestChunk(zx, zz, 4);
        }
      }
    }
  }

  public requestChunk(zoneX: number, zoneZ: number, lodStep: 1 | 4): void {
    const reqKey = `${zoneX},${zoneZ}:${lodStep}`;
    if (this.pendingRequests.has(reqKey)) return;
    this.pendingRequests.set(reqKey, { zoneX, zoneZ, lodStep });

    const zKey = `${zoneX},${zoneZ}`;
    const deltaRec = this.zoneHeightDeltas.get(zKey);
    let heightDeltas: Int16Array | undefined;
    if (deltaRec && deltaRec.deltas.size > 0 && lodStep === 1) {
      heightDeltas = new Int16Array(deltaRec.deltas.size * 2);
      let idx = 0;
      for (const [vIdx, cm] of deltaRec.deltas) {
        heightDeltas[idx++] = vIdx;
        heightDeltas[idx++] = cm;
      }
    }

    const req = {
      reqId: this.nextReqId++,
      zoneX,
      zoneZ,
      seed: this.seed,
      lodStep,
      heightDeltas,
      pathWeights: deltaRec?.pathWeights,
    };

    const isInitialSpawn =
      this.detailChunks.size < 4 &&
      lodStep === 1 &&
      Math.abs(zoneX) <= 1 &&
      Math.abs(zoneZ) <= 1;
    if (this.workers.length > 0 && !isInitialSpawn) {
      const worker = this.workers[this.workerCursor % this.workers.length];
      this.workerCursor++;
      const transfer: Transferable[] = [];
      if (heightDeltas) transfer.push(heightDeltas.buffer);
      worker.postMessage(req, transfer);
    } else {
      const res = buildChunkData(req);
      this.applyWorkerChunk(res);
    }
  }

  private applyWorkerChunk(res: ChunkResult): void {
    const reqKey = `${res.zoneX},${res.zoneZ}:${res.lodStep}`;
    this.pendingRequests.delete(reqKey);
    const key = `${res.zoneX},${res.zoneZ}`;

    const dx = Math.abs(res.zoneX - this.lastCenterZoneX);
    const dz = Math.abs(res.zoneZ - this.lastCenterZoneZ);
    if (res.lodStep === 1 && (dx > 2 || dz > 2)) return;
    if (res.lodStep === 4 && (dx > this.HORIZON_RADIUS || dz > this.HORIZON_RADIUS || (dx <= 2 && dz <= 2))) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(res.positions, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(res.normals, 3));
    geo.setAttribute("aBiomeData", new THREE.BufferAttribute(res.biomeData, 4));
    geo.setIndex(res.lodStep === 1 ? this.detailIndices : this.horizonIndices);
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(
      geo,
      res.lodStep === 1 ? this.detailMaterial : this.horizonMaterial
    );
    mesh.position.set(res.zoneX * ZONE_SIZE, 0, res.zoneZ * ZONE_SIZE);
    mesh.receiveShadow = res.lodStep === 1;
    mesh.castShadow = false;
    this.scene.add(mesh);

    const chunk: LoadedChunk = {
      key,
      zoneX: res.zoneX,
      zoneZ: res.zoneZ,
      lodStep: res.lodStep,
      mesh,
      geometry: geo,
      rapierHeights: res.rapierHeights,
      placements: null,
      trees: [],
      pickups: [],
      ores: [],
      altars: [],
      vegvisirs: [],
      dungeons: [],
      trunkInst: null,
      beechInst: null,
      pineInst: null,
      pickupInst: null,
    };

    if (res.lodStep === 4) {
      const old = this.horizonChunks.get(key);
      if (old) this.unloadChunk(old);
      this.horizonChunks.set(key, chunk);
      return;
    }

    const oldDetail = this.detailChunks.get(key);
    if (oldDetail) this.unloadChunk(oldDetail);
    this.detailChunks.set(key, chunk);

    this.populateDetailChunkProps(chunk, res.placements);

    if (dx <= 1 && dz <= 1 && res.rapierHeights) {
      this.colliderMountQueue.push({
        zoneX: res.zoneX,
        zoneZ: res.zoneZ,
        rapierHeights: res.rapierHeights,
        key,
      });
      if (this.physicsStreamer.zones.size < 4) {
        const item = this.colliderMountQueue.shift()!;
        this.mountZonePhysics(chunk, item.rapierHeights);
      }
    }
  }

  private getOreMaterial(oreKind: string): THREE.MeshStandardMaterial {
    let mat = this.oreMaterials.get(oreKind);
    if (!mat) {
      const oreColor =
        oreKind === "copper_ore"
          ? 0xb87333
          : oreKind === "tin_ore"
            ? 0xc8d0d8
            : oreKind === "silver_ore"
              ? 0xe2ebff
              : oreKind === "black_marble"
                ? 0x2c303a
                : 0xd95626;
      mat = new THREE.MeshStandardMaterial({ color: oreColor, roughness: 0.65, metalness: 0.35 });
      this.oreMaterials.set(oreKind, mat);
    }
    return mat;
  }

  private getAltarBowlMaterial(bossIndex: number): THREE.MeshStandardMaterial {
    let mat = this.altarBowlMats.get(bossIndex);
    if (!mat) {
      const boss = FORSAKEN_BOSSES[bossIndex];
      mat = new THREE.MeshStandardMaterial({
        color: boss.color,
        emissive: boss.color,
        emissiveIntensity: 0.45,
      });
      this.altarBowlMats.set(bossIndex, mat);
    }
    return mat;
  }

  private populateDetailChunkProps(
    chunk: LoadedChunk,
    precomputedPlacements?: ZonePlacementData | null
  ): void {
    const placements =
      precomputedPlacements ?? generateZonePlacements(chunk.zoneX, chunk.zoneZ, this.sampler);
    chunk.placements = placements;

    const treeGlbMap: Record<ZoneTreePlacement["kind"], string> = {
      beech: "./assets/models/world/trees/beech_tree.glb",
      oak: "./assets/models/world/trees/beech_tree.glb",
      birch: "./assets/models/world/trees/birch_tree.glb",
      pine: "./assets/models/world/trees/pine_tree.glb",
      fir: "./assets/models/world/trees/pine_tree.glb",
      swamp_tree: "./assets/models/world/trees/ancient_tree.glb",
      yggdrasil_shoot: "./assets/models/world/trees/yggdrasil_shoot.glb",
      ash_tree: "./assets/models/world/trees/ashwood_tree.glb",
    };

    const liveTrees = placements.trees.filter((t) => !this.choppedTreeIds.has(t.zdoId));
    for (let i = 0; i < liveTrees.length; i++) {
      const tree = liveTrees[i];
      const isPine = tree.kind === "pine" || tree.kind === "fir";
      const treeState: ActiveTreeState = {
        data: tree,
        zoneKey: chunk.key,
        hp: tree.hp,
        maxHp: tree.hp,
        chopped: false,
        collider: null,
        trunkInstIdx: -1,
        canopyInstIdx: -1,
        canopyKind: isPine ? "pine" : "beech",
      };
      chunk.trees.push(treeState);
      void cloneStaticGlb(treeGlbMap[tree.kind]).then((glb) => {
        if (!glb || treeState.chopped || !this.detailChunks.has(chunk.key)) return;
        glb.position.set(tree.x, tree.y, tree.z);
        glb.rotation.y = (tree.zdoId % 7) * 0.9;
        glb.scale.setScalar(tree.scale);
        this.scene.add(glb);
        treeState.glbMesh = glb;
        this.globalPropsDirty = true;
      });
    }

    const pickupGlbMap: Partial<Record<ZonePickupPlacement["item"], { path: string; scale: number }>> = {
      raspberry: { path: "./assets/models/world/bushes/berry_bush.glb", scale: 0.95 },
      blueberry: { path: "./assets/models/world/bushes/berry_bush.glb", scale: 0.95 },
      cloudberry: { path: "./assets/models/world/bushes/berry_bush.glb", scale: 0.9 },
      flax: { path: "./assets/models/world/bushes/flax_patch.glb", scale: 1.0 },
      barley: { path: "./assets/models/world/bushes/barley_patch.glb", scale: 1.0 },
      ancient_seed: { path: "./assets/models/world/bushes/ancient_sapling.glb", scale: 1.0 },
      honey: { path: "./assets/models/buildings/processors/beehive.glb", scale: 0.75 },
      withered_bone: { path: "./assets/models/world/rocks/bone_pile.glb", scale: 0.9 },
      dragon_egg: { path: "./assets/models/world/rocks/dragon_nest.glb", scale: 0.9 },
      jotunn_heart: { path: "./assets/models/world/rocks/jotunn_shrine.glb", scale: 0.9 },
    };

    const livePickups = placements.pickups.filter((p) => !this.collectedPickupIds.has(p.zdoId));
    for (let i = 0; i < livePickups.length; i++) {
      const pData = livePickups[i];
      const pState: ActivePickupState = {
        data: pData,
        zoneKey: chunk.key,
        collected: false,
        instIdx: -1,
      };
      chunk.pickups.push(pState);
      const glbSpec = pickupGlbMap[pData.item];
      if (glbSpec) {
        void cloneStaticGlb(glbSpec.path).then((glb) => {
          if (!glb || pState.collected || !this.detailChunks.has(chunk.key)) return;
          glb.position.set(pData.x, pData.y, pData.z);
          glb.rotation.y = (pData.zdoId % 11) * 0.7;
          glb.scale.setScalar(glbSpec.scale);
          this.scene.add(glb);
          pState.glbMesh = glb;
          this.globalPropsDirty = true;
        });
      }
    }
    this.globalPropsDirty = true;

    const oreGlbMap: Record<ZoneOrePlacement["oreKind"], string> = {
      stone: "./assets/models/world/ores/ore_boulder.glb",
      copper_ore: "./assets/models/world/ores/ore_boulder.glb",
      tin_ore: "./assets/models/world/ores/ore_boulder.glb",
      scrap_iron: "./assets/models/world/ores/ore_boulder.glb",
      silver_ore: "./assets/models/world/ores/ore_boulder.glb",
      black_metal_scrap: "./assets/models/world/ores/ore_boulder.glb",
      black_marble: "./assets/models/world/ores/ore_boulder.glb",
      flametal_ore: "./assets/models/world/ores/flametal_spire.glb",
      frost_alloy: "./assets/models/world/ores/frost_glacier.glb",
    };

    for (const ore of placements.ores) {
      const removed = this.carvedOreVoxels.get(ore.zdoId);
      const voxels = new Map<string, [number, number, number]>();
      for (let i = 0; i < ore.gridCoords.length; i += 3) {
        const vx = ore.gridCoords[i];
        const vy = ore.gridCoords[i + 1];
        const vz = ore.gridCoords[i + 2];
        const k = `${vx},${vy},${vz}`;
        if (!removed?.has(k)) {
          voxels.set(k, [vx, vy, vz]);
        }
      }
      if (voxels.size === 0) continue;

      const im = new THREE.InstancedMesh(
        this.oreCubeGeo,
        this.getOreMaterial(ore.oreKind),
        voxels.size
      );
      im.castShadow = true;
      im.receiveShadow = true;
      this.scene.add(im);

      const oreState: ActiveOreState = { data: ore, zoneKey: chunk.key, voxels, mesh: im };
      this.syncOreInstancedMesh(oreState);
      chunk.ores.push(oreState);

      void cloneStaticGlb(oreGlbMap[ore.oreKind]).then((glb) => {
        if (!glb || oreState.voxels.size === 0 || !this.detailChunks.has(chunk.key)) return;
        glb.position.set(ore.originX, ore.originY - 0.15, ore.originZ);
        glb.rotation.y = (ore.zdoId % 13) * 0.5;
        glb.scale.setScalar(ore.oreKind === "copper_ore" ? 1.85 : 1.25);
        this.scene.add(glb);
        oreState.glbMesh = glb;
        im.visible = false;
      });
    }

    for (const alt of placements.altars) {
      const grp = new THREE.Group();
      grp.position.set(alt.x, alt.y, alt.z);
      const base = new THREE.Mesh(this.altarBaseGeo, this.altarBaseMat);
      base.position.y = 0.35;
      grp.add(base);
      const bowl = new THREE.Mesh(
        this.altarBowlGeo,
        this.getAltarBowlMaterial(alt.bossIndex)
      );
      bowl.position.y = 1.1;
      grp.add(bowl);
      this.scene.add(grp);
      chunk.altars.push({ data: alt, mesh: grp });
      void cloneStaticGlb("./assets/models/world/altars/forsaken_altar.glb").then((glb) => {
        if (!glb || !this.detailChunks.has(chunk.key)) return;
        grp.add(glb);
        base.visible = false;
        bowl.visible = false;
      });
    }

    for (const veg of placements.vegvisirs) {
      const grp = new THREE.Group();
      grp.position.set(veg.x, veg.y, veg.z);
      const mesh = new THREE.Mesh(this.vegvisirGeo, this.vegvisirMat);
      mesh.position.y = 1.25;
      mesh.castShadow = true;
      grp.add(mesh);
      this.scene.add(grp);
      chunk.vegvisirs.push({ data: veg, mesh: grp });
      void cloneStaticGlb("./assets/models/world/altars/vegvisir.glb").then((glb) => {
        if (!glb || !this.detailChunks.has(chunk.key)) return;
        grp.add(glb);
        mesh.visible = false;
      });
    }

    const dungeonGlbMap: Record<ZoneDungeonPlacement["dungeonType"], string> = {
      burial_chamber: "./assets/models/dungeons/burial_entrance.glb",
      sunken_crypt: "./assets/models/dungeons/sunken_crypt_entrance.glb",
      frost_cave: "./assets/models/dungeons/frost_cave_entrance.glb",
      infested_mine: "./assets/models/dungeons/infested_mine_entrance.glb",
    };
    for (const dng of placements.dungeons || []) {
      const grp = new THREE.Group();
      grp.position.set(dng.x, dng.y, dng.z);
      grp.rotation.y = dng.rotY;
      this.scene.add(grp);
      chunk.dungeons.push({ data: dng, mesh: grp });
      void cloneStaticGlb(dungeonGlbMap[dng.dungeonType]).then((glb) => {
        if (!glb || !this.detailChunks.has(chunk.key)) return;
        grp.add(glb);
      });
    }
  }

  private syncOreInstancedMesh(ore: ActiveOreState): void {
    let idx = 0;
    const vs = ore.data.voxelSize;
    for (const [vx, vy, vz] of ore.voxels.values()) {
      this.dummy.position.set(
        ore.data.originX + vx * vs,
        ore.data.originY + vy * vs,
        ore.data.originZ + vz * vs
      );
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      ore.mesh.setMatrixAt(idx++, this.dummy.matrix);
    }
    ore.mesh.count = idx;
    ore.mesh.instanceMatrix.needsUpdate = true;
  }

  private remountOrePhysics(ore: ActiveOreState): void {
    const coords = new Int32Array(ore.voxels.size * 3);
    let idx = 0;
    for (const [vx, vy, vz] of ore.voxels.values()) {
      coords[idx++] = vx;
      coords[idx++] = vy;
      coords[idx++] = vz;
    }
    this.physicsStreamer.mountOreVoxels(
      ore.zoneKey,
      ore.data.zdoId,
      { x: ore.data.originX, y: ore.data.originY, z: ore.data.originZ },
      coords,
      ore.data.voxelSize
    );
  }

  public carveOreAtPoint(
    ore: ActiveOreState,
    hitX: number,
    hitY: number,
    hitZ: number,
    radiusMeters = 1.0
  ): number {
    const vs = ore.data.voxelSize;
    let removedCount = 0;
    let removedSet = this.carvedOreVoxels.get(ore.data.zdoId);
    if (!removedSet) {
      removedSet = new Set();
      this.carvedOreVoxels.set(ore.data.zdoId, removedSet);
    }

    for (const [k, [vx, vy, vz]] of [...ore.voxels.entries()]) {
      const wx = ore.data.originX + vx * vs;
      const wy = ore.data.originY + vy * vs;
      const wz = ore.data.originZ + vz * vs;
      if (Math.hypot(wx - hitX, wy - hitY, wz - hitZ) <= radiusMeters) {
        ore.voxels.delete(k);
        removedSet.add(k);
        removedCount++;
      }
    }

    if (removedCount > 0) {
      this.syncOreInstancedMesh(ore);
      this.remountOrePhysics(ore);
      if (ore.glbMesh) {
        const remainRatio = Math.max(0.28, ore.voxels.size / Math.max(1, ore.data.gridCoords.length / 3));
        const baseScale = ore.data.oreKind === "copper_ore" ? 1.85 : 1.25;
        ore.glbMesh.scale.setScalar(baseScale * Math.cbrt(remainRatio));
      }
      if (ore.voxels.size === 0) {
        this.scene.remove(ore.mesh);
        if (ore.glbMesh) {
          this.scene.remove(ore.glbMesh);
          ore.glbMesh = undefined;
        }
      }
    }
    return removedCount;
  }

  public damageTree(
    tree: ActiveTreeState,
    dmg: number,
    hitDirX: number,
    hitDirZ: number
  ): boolean {
    if (tree.chopped) return false;
    tree.hp -= dmg;
    if (tree.hp > 0) {
      // Crisp hit-shake feedback matching Godot harvestable_node.gd
      if (tree.glbMesh) {
        const m = tree.glbMesh;
        m.rotation.z = 0.09;
        setTimeout(() => {
          if (!tree.chopped && tree.glbMesh === m) m.rotation.z = -0.05;
        }, 55);
        setTimeout(() => {
          if (!tree.chopped && tree.glbMesh === m) m.rotation.z = 0;
        }, 115);
      }
      return false;
    }

    tree.chopped = true;
    this.choppedTreeIds.add(tree.data.zdoId);
    if (tree.glbMesh) {
      this.scene.remove(tree.glbMesh);
      tree.glbMesh = undefined;
    }
    if (tree.collider) {
      this.world.removeCollider(tree.collider, false);
      tree.collider = null;
    }

    this.globalPropsDirty = true;

    const logLen = 5.5 * tree.data.scale;
    const logBodyDesc = this.R.RigidBodyDesc.dynamic()
      .setTranslation(tree.data.x, tree.data.y + logLen * 0.52, tree.data.z)
      .setLinearDamping(0.35)
      .setAngularDamping(0.45);
    const logBody = this.world.createRigidBody(logBodyDesc);
    const logColDesc = this.R.ColliderDesc.cylinder(logLen * 0.5, 0.34 * tree.data.scale)
      .setDensity(0.6)
      .setFriction(0.8)
      .setCollisionGroups(
        packCollisionGroups(GROUP_TREE_ORE, GROUP_TERRAIN | GROUP_PLAYER | GROUP_TREE_ORE)
      );
    this.world.createCollider(logColDesc, logBody);

    const len = Math.max(0.01, Math.hypot(hitDirX, hitDirZ));
    logBody.applyImpulseAtPoint(
      { x: (hitDirX / len) * 24, y: 2, z: (hitDirZ / len) * 24 },
      { x: tree.data.x, y: tree.data.y + logLen * 0.85, z: tree.data.z },
      true
    );

    const logMesh = new THREE.Mesh(this.fallingLogGeo, this.trunkMat);
    logMesh.scale.setScalar(tree.data.scale);
    logMesh.castShadow = true;
    logMesh.receiveShadow = true;
    this.scene.add(logMesh);

    this.fallingLogs.push({
      zdoId: tree.data.zdoId,
      body: logBody,
      mesh: logMesh,
      hp: 45,
      ttl: 12,
      woodType: tree.data.woodType,
      qty: tree.data.qty,
    });
    return true;
  }

  public collectPickup(p: ActivePickupState): boolean {
    if (p.collected) return false;
    p.collected = true;
    this.collectedPickupIds.add(p.data.zdoId);
    if (p.glbMesh) {
      this.scene.remove(p.glbMesh);
      p.glbMesh = undefined;
    }
    this.globalPropsDirty = true;
    return true;
  }

  public getDetailChunk(key: string): LoadedChunk | undefined {
    return this.detailChunks.get(key);
  }

  public getAllDetailChunks(): IterableIterator<LoadedChunk> {
    return this.detailChunks.values();
  }

  public getLoadedPhysicsCount(): number {
    return this.physicsStreamer.zones.size;
  }

  private unloadChunk(chunk: LoadedChunk): void {
    this.scene.remove(chunk.mesh);
    chunk.geometry.dispose();
    for (const t of chunk.trees) {
      if (t.glbMesh) {
        this.scene.remove(t.glbMesh);
        t.glbMesh = undefined;
      }
      if (t.collider) {
        this.world.removeCollider(t.collider, false);
        t.collider = null;
      }
    }
    for (const p of chunk.pickups) {
      if (p.glbMesh) {
        this.scene.remove(p.glbMesh);
        p.glbMesh = undefined;
      }
    }
    if (chunk.lodStep === 1) {
      this.globalPropsDirty = true;
    }
    for (const o of chunk.ores) {
      this.scene.remove(o.mesh);
      o.mesh.dispose();
      if (o.glbMesh) {
        this.scene.remove(o.glbMesh);
        o.glbMesh = undefined;
      }
    }
    for (const a of chunk.altars) {
      this.scene.remove(a.mesh);
    }
    for (const v of chunk.vegvisirs) {
      this.scene.remove(v.mesh);
    }
    for (const d of chunk.dungeons) {
      this.scene.remove(d.mesh);
    }
  }

  public dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
    this.incomingChunkQueue = [];
    for (const c of this.detailChunks.values()) this.unloadChunk(c);
    for (const c of this.horizonChunks.values()) this.unloadChunk(c);
    this.detailChunks.clear();
    this.horizonChunks.clear();
    this.scene.remove(
      this.globalTrunkInst,
      this.globalBeechInst,
      this.globalPineInst,
      this.globalPickupInst,
      this.globalGrassInst
    );
    this.globalTrunkInst.dispose();
    this.globalBeechInst.dispose();
    this.globalPineInst.dispose();
    this.globalPickupInst.dispose();
    this.globalGrassInst.dispose();
    this.grassTuftGeo.dispose();
    this.grassTuftMat.dispose();
    this.trunkGeo.dispose();
    this.canopyGeo.dispose();
    this.fallingLogGeo.dispose();
    this.pickupGeo.dispose();
    this.oreCubeGeo.dispose();
    this.altarBaseGeo.dispose();
    this.altarBowlGeo.dispose();
    this.vegvisirGeo.dispose();
    this.trunkMat.dispose();
    this.pickupMat.dispose();
    this.altarBaseMat.dispose();
    this.vegvisirMat.dispose();
    for (const m of this.oreMaterials.values()) m.dispose();
    for (const m of this.altarBowlMats.values()) m.dispose();
    this.oreMaterials.clear();
    this.altarBowlMats.clear();
  }
}
