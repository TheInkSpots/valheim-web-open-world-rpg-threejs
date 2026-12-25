// Structural Integrity Max-Heap Graph + Building Snapping, Workbenches, Portals & Ship Placement (Tech_spec Part 3 §1)
import * as THREE from "three/webgpu";
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import type { RapierModule } from "../physics/rapier";
import {
  GROUP_BUILDING,
  GROUP_ENEMY,
  GROUP_PLAYER,
  GROUP_PROJECTILE,
  GROUP_SHIP,
  GROUP_SMOKE,
  GROUP_TERRAIN,
  GROUP_TREE_ORE,
  packCollisionGroups,
} from "../physics/PhysicsWorld";
import {
  BUILD_PIECES,
  BUILD_PIECE_BY_TYPE_ID,
  BuildPieceDef,
  MaterialTier,
  StationType,
} from "../shared/gameData";
import { GameTextureSet } from "../engine/TextureFactory";
import { cloneStaticGlb } from "../engine/AssetLibrary";
import { createBuildGhostMaterial } from "../materials/FoliageMaterial";
import { SHIP_CONFIGS, ShipBuoyancyController, ShipKind } from "../physics/ShipBuoyancy";
import { SmokeSimulationManager } from "../physics/SmokeSimulation";
import { ChestContainerState, InventoryAndCrafting } from "./InventoryAndCrafting";

export interface MaterialSpec {
  maxSupport: number;
  minSupport: number;
  verticalLoss: number;
  horizontalLoss: number;
}

export const MATERIAL_SPECS: Record<MaterialTier, MaterialSpec> = {
  [MaterialTier.Wood]: { maxSupport: 100, minSupport: 10, verticalLoss: 0.125, horizontalLoss: 0.2 },
  [MaterialTier.CoreWood]: { maxSupport: 140, minSupport: 10, verticalLoss: 0.1, horizontalLoss: 0.167 },
  [MaterialTier.Stone]: { maxSupport: 1000, minSupport: 100, verticalLoss: 0.125, horizontalLoss: 1.0 },
  [MaterialTier.WoodIron]: { maxSupport: 1500, minSupport: 20, verticalLoss: 0.077, horizontalLoss: 0.077 },
  [MaterialTier.BlackMarble]: { maxSupport: 1500, minSupport: 100, verticalLoss: 0.1, horizontalLoss: 0.5 },
};

export interface BuildNode {
  zdoId: number;
  tier: MaterialTier;
  pos: { x: number; y: number; z: number };
  isGrounded: boolean;
  support: number;
  neighbors: Set<number>;
  collapseTimer: number; // -1 = stable, >= 0 = seconds until crumble
}

class BinaryMaxHeap<T> {
  private items: T[] = [];
  constructor(private score: (item: T) => number) {}
  get size(): number {
    return this.items.length;
  }
  push(item: T): void {
    this.items.push(item);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.score(this.items[idx]) <= this.score(this.items[parent])) break;
      [this.items[idx], this.items[parent]] = [this.items[parent], this.items[idx]];
      idx = parent;
    }
  }
  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let idx = 0;
      const n = this.items.length;
      while (true) {
        const l = idx * 2 + 1;
        const r = l + 1;
        let best = idx;
        if (l < n && this.score(this.items[l]) > this.score(this.items[best])) best = l;
        if (r < n && this.score(this.items[r]) > this.score(this.items[best])) best = r;
        if (best === idx) break;
        [this.items[idx], this.items[best]] = [this.items[best], this.items[idx]];
        idx = best;
      }
    }
    return top;
  }
}

export class StructuralIntegrityGraph {
  private nodes = new Map<number, BuildNode>();

  public getNode(zdoId: number): BuildNode | undefined {
    return this.nodes.get(zdoId);
  }

  public getAllNodes(): IterableIterator<BuildNode> {
    return this.nodes.values();
  }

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

    const unstable: number[] = [];
    const visitedGlobal = new Set<number>();
    for (const seedId of affectedSeeds) {
      if (!visitedGlobal.has(seedId)) {
        unstable.push(...this.recomputeComponent(seedId, visitedGlobal));
      }
    }
    return unstable;
  }

  public stepCollapseTimers(dt: number): number[] {
    const collapsed: number[] = [];
    for (const node of this.nodes.values()) {
      if (node.collapseTimer >= 0) {
        node.collapseTimer -= dt;
        if (node.collapseTimer <= 0) {
          collapsed.push(node.zdoId);
        }
      }
    }
    return collapsed;
  }

  public static stabilityColorHex(node: BuildNode): number {
    if (node.isGrounded) return 0x3a9cff; // Blue
    const spec = MATERIAL_SPECS[node.tier];
    const ratio = (node.support - spec.minSupport) / Math.max(1, spec.maxSupport - spec.minSupport);
    if (ratio >= 0.72) return 0x45c445; // Green
    if (ratio >= 0.45) return 0xe3cf3b; // Yellow
    if (ratio >= 0.18) return 0xeb8423; // Orange
    return 0xb82222; // Dark Red
  }

  private recomputeComponent(startId: number, visitedGlobal?: Set<number>): number[] {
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

    const pq = new BinaryMaxHeap<BuildNode>((n) => n.support);
    for (const node of component) {
      if (node.isGrounded) {
        node.support = MATERIAL_SPECS[node.tier].maxSupport;
        pq.push(node);
      } else {
        node.support = 0;
      }
    }

    while (pq.size > 0) {
      const u = pq.pop()!;
      for (const vId of u.neighbors) {
        const v = this.nodes.get(vId);
        if (!v || v.isGrounded) continue;

        const matV = MATERIAL_SPECS[v.tier];
        const dy = v.pos.y - u.pos.y;
        const horizDist = Math.hypot(v.pos.x - u.pos.x, v.pos.z - u.pos.z);

        const isVerticalLoad = dy > 0 && dy >= horizDist * 0.75;
        const loss = isVerticalLoad ? matV.verticalLoss : matV.horizontalLoss;
        const transferred = Math.min(matV.maxSupport, u.support * (1.0 - loss));

        if (transferred > v.support + 0.01) {
          v.support = transferred;
          pq.push(v);
        }
      }
    }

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

export interface PlacedBuildingZdo {
  zdoId: number;
  uid?: string;
  pieceTypeId: number;
  pos: { x: number; y: number; z: number };
  rotStep: number;
  hp: number;
  stability: number;
  portalTag?: string;
  fireLit?: boolean;
  fireSmothered?: boolean;
  doorOpen?: boolean;
  doorAnimT?: number;
  doorLeaves?: THREE.Object3D[];
  // Zero-tick timestamp catch-up queue for processors & beehives (matches Godot)
  procQueued?: number;
  procOutput?: number;
  procOutputItem?: string;
  procLastTime?: number;
  collider: RAPIER_TYPES.Collider;
  mesh: THREE.Object3D;
  fallbackMesh: THREE.Mesh;
  fireLight?: THREE.PointLight;
}

export interface ActiveShipZdo {
  zdoId: number;
  kind: ShipKind;
  body: RAPIER_TYPES.RigidBody;
  controller: ShipBuoyancyController;
  mesh: THREE.Group;
  cargo: ChestContainerState;
}

export class BuildingSystem {
  public graph = new StructuralIntegrityGraph();
  public buildings = new Map<number, PlacedBuildingZdo>();
  public chests = new Map<number, ChestContainerState>();
  public ships = new Map<number, ActiveShipZdo>();
  public nextZdoId = 100000;

  public selectedPiece: BuildPieceDef = BUILD_PIECES[0]; // Workbench
  public rotStep = 0; // 0..15 (22.5 deg steps)
  public ghostHandle = createBuildGhostMaterial();
  public ghostRoot = new THREE.Group();
  public ghostMesh: THREE.Mesh;
  private ghostGlbCache = new Map<string, THREE.Object3D>();
  private ghostActivePieceId = "";
  private colliderHandleToZdo = new Map<number, number>();
  private smokeAccum = 0;
  private smotherCheckAccum = 0;

  constructor(
    private R: RapierModule,
    private world: RAPIER_TYPES.World,
    private scene: THREE.Scene,
    private textures: GameTextureSet,
    private smokeSim: SmokeSimulationManager,
    private sampleGroundY?: (wx: number, wz: number) => number
  ) {
    this.ghostMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      this.ghostHandle.material
    );
    this.ghostRoot.add(this.ghostMesh);
    this.ghostRoot.visible = false;
    this.scene.add(this.ghostRoot);
  }

  public rotatePiece(delta: number): void {
    this.rotStep = (this.rotStep + delta + 16) % 16;
  }

  public getNearbyStations(x: number, y: number, z: number): Set<StationType> {
    const out = new Set<StationType>(["hand"]);
    for (const b of this.buildings.values()) {
      const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
      if (!def) continue;
      const dist = Math.hypot(b.pos.x - x, b.pos.y - y, b.pos.z - z);
      if (def.isWorkbench && dist <= 20) out.add("workbench");
      if (def.isForge && dist <= 20) out.add("forge");
      if (def.isCauldron && dist <= 14) out.add("cauldron");
      if (def.isStonecutter && dist <= 20) out.add("stonecutter");
      if (def.isArtisan && dist <= 20) out.add("artisan");
      if (def.isBlackForge && dist <= 20) {
        out.add("black_forge");
        out.add("galdr");
      }
      if (def.isFire && !b.fireSmothered && dist <= 10) out.add("campfire");
    }
    return out;
  }

  public getNearbyChests(x: number, y: number, z: number): ChestContainerState[] {
    const res: ChestContainerState[] = [];
    for (const b of this.buildings.values()) {
      const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
      if (!def?.isChest) continue;
      if (Math.hypot(b.pos.x - x, b.pos.y - y, b.pos.z - z) <= 8.0) {
        const chest = this.chests.get(b.zdoId);
        if (chest) res.push(chest);
      }
    }
    return res;
  }

  public computePlacementPreview(
    cameraOrigin: { x: number; y: number; z: number },
    cameraDir: { x: number; y: number; z: number },
    sampleGroundY: (wx: number, wz: number) => number,
    oceanYAt: (wx: number, wz: number) => number,
    playerPos?: { x: number; y: number; z: number },
    noCost = false
  ): {
    pos: { x: number; y: number; z: number };
    rotRad: number;
    valid: boolean;
    reason?: string;
  } {
    const def = this.selectedPiece;
    const rotRad = (this.rotStep * Math.PI) / 8;
    const pRef = playerPos ?? cameraOrigin;

    // Normalize ray direction and cast from camera crosshair (matches Godot build_system.gd)
    const dLen = Math.max(1e-4, Math.hypot(cameraDir.x, cameraDir.y, cameraDir.z));
    const dx = cameraDir.x / dLen;
    const dy = cameraDir.y / dLen;
    const dz = cameraDir.z / dLen;

    const hit = this.world.castRay(
      new this.R.Ray(cameraOrigin, { x: dx, y: dy, z: dz }),
      14.5,
      true,
      this.R.QueryFilterFlags.EXCLUDE_SENSORS,
      packCollisionGroups(0xffff, GROUP_TERRAIN | GROUP_BUILDING)
    );

    const flatLen = Math.max(1e-4, Math.hypot(dx, dz));
    let px = pRef.x + (dx / flatLen) * 4.2;
    let pz = pRef.z + (dz / flatLen) * 4.2;
    let py = sampleGroundY(px, pz) + def.size[1] * 0.5;
    let hitBuilding: PlacedBuildingZdo | null = null;

    if (hit) {
      const hx = cameraOrigin.x + dx * hit.timeOfImpact;
      const hy = cameraOrigin.y + dy * hit.timeOfImpact;
      const hz = cameraOrigin.z + dz * hit.timeOfImpact;
      const hitZdo = this.colliderHandleToZdo.get(hit.collider.handle);
      if (hitZdo !== undefined) {
        hitBuilding = this.buildings.get(hitZdo) ?? null;
      }

      if (hitBuilding) {
        // Snap cleanly onto the aimed building piece (matches Godot _snap_to_piece)
        const bDef = BUILD_PIECE_BY_TYPE_ID.get(hitBuilding.pieceTypeId);
        if (bDef) {
          const bBottomY = hitBuilding.pos.y - bDef.size[1] * 0.5;
          const relY = hy - bBottomY;
          if (relY > bDef.size[1] * 0.65) {
            px = hitBuilding.pos.x;
            pz = hitBuilding.pos.z;
            py = bBottomY + bDef.size[1] + def.size[1] * 0.5;
          } else {
            // Rotate local hit vector into building's own orientation so angled walls snap accurately!
            const bRot = (hitBuilding.rotStep * Math.PI) / 8;
            const cosR = Math.cos(-bRot);
            const sinR = Math.sin(-bRot);
            const rx = hx - hitBuilding.pos.x;
            const rz = hz - hitBuilding.pos.z;
            const localX = rx * cosR - rz * sinR;
            const localZ = rx * sinR + rz * cosR;
            let offLocalX = 0;
            let offLocalZ = 0;
            if (Math.abs(localX) >= Math.abs(localZ)) {
              offLocalX = Math.sign(localX || 1) * (bDef.size[0] * 0.5 + def.size[0] * 0.5);
            } else {
              offLocalZ = Math.sign(localZ || 1) * (bDef.size[2] * 0.5 + def.size[2] * 0.5);
            }
            const cosF = Math.cos(bRot);
            const sinF = Math.sin(bRot);
            px = hitBuilding.pos.x + (offLocalX * cosF - offLocalZ * sinF);
            pz = hitBuilding.pos.z + (offLocalX * sinF + offLocalZ * cosF);
            py = bBottomY + def.size[1] * 0.5;
          }
        }
      } else {
        // Terrain hit: clamp max distance from player to 10m and sit bottom-flush on terrain
        const toHitX = hx - pRef.x;
        const toHitZ = hz - pRef.z;
        const hDist = Math.hypot(toHitX, toHitZ);
        if (hDist > 10.0) {
          px = pRef.x + (toHitX / hDist) * 10.0;
          pz = pRef.z + (toHitZ / hDist) * 10.0;
          py = sampleGroundY(px, pz) + def.size[1] * 0.5;
        } else {
          px = hx;
          pz = hz;
          py = hy + def.size[1] * 0.5;
        }
      }
    }

    if (def.isShip) {
      const wy = oceanYAt(px, pz);
      const groundH = sampleGroundY(px, pz);
      py = Math.max(wy + 0.35, groundH + 0.5);
      const stations = this.getNearbyStations(pRef.x, pRef.y, pRef.z);
      const valid = wy > groundH + 0.4 && (noCost || !def.requiresStation || stations.has("workbench"));
      return {
        pos: { x: px, y: py, z: pz },
        rotRad,
        valid,
        reason: valid ? undefined : "Must place ship in water near a Workbench",
      };
    }

    if (!noCost && def.requiresStation) {
      const stations = this.getNearbyStations(px, py, pz);
      const reqMap: Record<string, StationType> = {
        workbench: "workbench",
        forge: "forge",
        stonecutter: "stonecutter",
        artisan_table: "artisan",
        black_forge: "black_forge",
      };
      const reqSt = reqMap[def.requiresStation];
      if (reqSt && !stations.has(reqSt)) {
        const label = def.requiresStation.replace(/_/g, " ");
        return {
          pos: { x: px, y: py, z: pz },
          rotRad,
          valid: false,
          reason: `Requires ${label} within 20m`,
        };
      }
    }

    return { pos: { x: px, y: py, z: pz }, rotRad, valid: true };
  }

  public updateGhostVisual(
    active: boolean,
    preview?: { pos: { x: number; y: number; z: number }; rotRad: number; valid: boolean }
  ): void {
    this.ghostRoot.visible = active && Boolean(preview);
    if (!active || !preview) return;
    const def = this.selectedPiece;
    this.ghostRoot.position.set(preview.pos.x, preview.pos.y, preview.pos.z);
    this.ghostRoot.rotation.set(0, preview.rotRad, 0);
    this.ghostHandle.setStabilityColor(0x47e08f, preview.valid);

    if (this.ghostActivePieceId !== def.id) {
      this.ghostActivePieceId = def.id;
      for (const ch of this.ghostGlbCache.values()) ch.visible = false;
      const cached = this.ghostGlbCache.get(def.id);
      if (cached) {
        cached.visible = true;
        this.ghostMesh.visible = false;
      } else {
        this.ghostMesh.visible = true;
        this.ghostMesh.scale.set(def.size[0], def.size[1], def.size[2]);
        if (def.glbPath) {
          const pieceIdSnap = def.id;
          void cloneStaticGlb(def.glbPath).then((glb) => {
            if (!glb) return;
            glb.position.y = -def.size[1] * 0.5;
            glb.traverse((o) => {
              if ((o as THREE.Mesh).isMesh) {
                const m = o as THREE.Mesh;
                m.castShadow = false;
                m.receiveShadow = false;
                m.material = this.ghostHandle.material;
              }
            });
            glb.visible = this.ghostActivePieceId === pieceIdSnap;
            this.ghostRoot.add(glb);
            this.ghostGlbCache.set(pieceIdSnap, glb);
            if (glb.visible) this.ghostMesh.visible = false;
          });
        }
      }
    }
  }

  public placePiece(
    pieceTypeId: number,
    pos: { x: number; y: number; z: number },
    rotStep: number,
    forcedZdoId?: number
  ): { zdoId: number; stability: number; isShip: boolean } | null {
    const def = BUILD_PIECE_BY_TYPE_ID.get(pieceTypeId);
    if (!def) return null;

    const zdoId = forcedZdoId ?? this.nextZdoId++;
    if (forcedZdoId && forcedZdoId >= this.nextZdoId) {
      this.nextZdoId = forcedZdoId + 1;
    }

    if (def.isShip) {
      this.spawnShip(zdoId, def.isShip, pos, (rotStep * Math.PI) / 8);
      return { zdoId, stability: 100, isShip: true };
    }

    const rotRad = (rotStep * Math.PI) / 8;
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotRad);

    // 1. Rapier Grounding check (+0.08m expanded AABB vs terrain/ore/trees) + analytical ground fallback for out-of-ring loaded ZDOs
    const expand = 0.08;
    const shape = new this.R.Cuboid(
      def.size[0] * 0.5 + expand,
      def.size[1] * 0.5 + expand,
      def.size[2] * 0.5 + expand
    );
    let isGrounded = false;
    this.world.intersectionsWithShape(
      pos,
      { x: quat.x, y: quat.y, z: quat.z, w: quat.w },
      shape,
      () => {
        isGrounded = true;
        return false;
      },
      undefined,
      packCollisionGroups(0xffff, GROUP_TERRAIN | GROUP_TREE_ORE)
    );
    if (!isGrounded && this.sampleGroundY) {
      const gy = this.sampleGroundY(pos.x, pos.z);
      if (pos.y - def.size[1] * 0.5 <= gy + 0.15) {
        isGrounded = true;
      }
    }

    // 2. Discover neighbor buildings within expanded AABB (both Rapier BVH + live ZDO AABB for same-frame/load batching)
    const neighborSet = new Set<number>();
    const colliderToZdo = new Map<number, number>();
    for (const b of this.buildings.values()) {
      colliderToZdo.set(b.collider.handle, b.zdoId);
      const bDef = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
      if (bDef) {
        const reachX = (def.size[0] + bDef.size[0]) * 0.5 + expand + 0.06;
        const reachY = (def.size[1] + bDef.size[1]) * 0.5 + expand + 0.06;
        const reachZ = (def.size[2] + bDef.size[2]) * 0.5 + expand + 0.06;
        if (
          Math.abs(b.pos.x - pos.x) <= reachX &&
          Math.abs(b.pos.y - pos.y) <= reachY &&
          Math.abs(b.pos.z - pos.z) <= reachZ
        ) {
          neighborSet.add(b.zdoId);
        }
      }
    }
    this.world.intersectionsWithShape(
      pos,
      { x: quat.x, y: quat.y, z: quat.z, w: quat.w },
      shape,
      (col) => {
        const nz = colliderToZdo.get(col.handle);
        if (nz !== undefined) neighborSet.add(nz);
        return true;
      },
      undefined,
      packCollisionGroups(0xffff, GROUP_BUILDING)
    );
    const neighborIds = [...neighborSet];

    const colDesc = this.R.ColliderDesc.cuboid(
      def.size[0] * 0.5,
      def.size[1] * 0.5,
      def.size[2] * 0.5
    )
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })
      .setFriction(0.85)
      .setCollisionGroups(
        packCollisionGroups(
          GROUP_BUILDING,
          GROUP_PLAYER | GROUP_ENEMY | GROUP_SMOKE | GROUP_PROJECTILE | GROUP_BUILDING
        )
      );
    const collider = this.world.createCollider(colDesc);
    this.colliderHandleToZdo.set(collider.handle, zdoId);

    const node: BuildNode = {
      zdoId,
      tier: def.tier,
      pos: { ...pos },
      isGrounded,
      support: 0,
      neighbors: new Set(),
      collapseTimer: -1,
    };
    this.graph.addNode(node, neighborIds);

    const rootGroup = new THREE.Group();
    rootGroup.position.set(pos.x, pos.y, pos.z);
    rootGroup.quaternion.copy(quat);

    const tex =
      def.tier === MaterialTier.Stone || def.tier === MaterialTier.BlackMarble
        ? this.textures.stoneTex
        : def.id.startsWith("wood_roof")
          ? this.textures.thatchTex
          : this.textures.woodTex;
    const mat = new THREE.MeshStandardMaterial({
      color: def.color,
      map: tex,
      roughness: 0.85,
    });
    const fallbackMesh = new THREE.Mesh(
      new THREE.BoxGeometry(def.size[0], def.size[1], def.size[2]),
      mat
    );
    fallbackMesh.castShadow = true;
    fallbackMesh.receiveShadow = true;
    if (def.id === "wood_roof") {
      fallbackMesh.rotation.x = 0.42;
    }
    rootGroup.add(fallbackMesh);
    this.scene.add(rootGroup);

    if (def.glbPath) {
      void cloneStaticGlb(def.glbPath).then((glb) => {
        const rec = this.buildings.get(zdoId);
        if (!glb || !rec) return;
        // Godot GLBs have origin at bottom center (0, 0, 0); align to cuboid center
        glb.position.y = -def.size[1] * 0.5;
        rootGroup.add(glb);
        fallbackMesh.visible = false;
        if (def.isDoor) {
          const leaves: THREE.Object3D[] = [];
          glb.traverse((o) => {
            if (o.name && o.name.startsWith("DoorLeaf")) {
              leaves.push(o);
            }
          });
          rec.doorLeaves = leaves;
          const openAngle = (95 * Math.PI) / 180;
          const t = rec.doorOpen ? 1 : 0;
          rec.doorAnimT = t;
          for (const leaf of leaves) {
            const sign = leaf.name.endsWith("_R") ? -1 : 1;
            leaf.rotation.y = sign * openAngle * t;
          }
        }
      });
    }

    let fireLight: THREE.PointLight | undefined;
    if (def.isFire) {
      fireLight = new THREE.PointLight(0xff8e36, 5.5, 16);
      fireLight.position.set(pos.x, pos.y + 0.65, pos.z);
      this.scene.add(fireLight);
    }

    if (def.isChest) {
      this.chests.set(zdoId, {
        zdoId,
        revision: 0,
        slots: new Array(16).fill(null),
      });
    }

    const spec = MATERIAL_SPECS[def.tier];
    const stability = Math.max(
      0,
      Math.min(100, Math.round((node.support / spec.maxSupport) * 100))
    );

    this.buildings.set(zdoId, {
      zdoId,
      uid: `b_${zdoId}`,
      pieceTypeId,
      pos: { ...pos },
      rotStep,
      hp: spec.maxSupport,
      stability,
      portalTag: def.isPortal ? "HOME" : undefined,
      fireLit: Boolean(def.isFire),
      fireSmothered: false,
      doorOpen: false,
      doorAnimT: 0,
      doorLeaves: [],
      procQueued: 0,
      procOutput: 0,
      procLastTime: 0,
      collider,
      mesh: rootGroup,
      fallbackMesh,
      fireLight,
    });

    return { zdoId, stability, isShip: false };
  }

  public toggleDoor(zdoId: number, forcedOpen?: boolean): boolean | null {
    const b = this.buildings.get(zdoId);
    if (!b) return null;
    const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
    if (!def?.isDoor) return null;
    b.doorOpen = forcedOpen !== undefined ? forcedOpen : !b.doorOpen;
    // Disable solid door leaf collision cleanly so player & bots walk straight through (matches Godot V12)
    b.collider.setSensor(b.doorOpen);
    b.collider.setEnabled(!b.doorOpen);
    // Fallback box visual swings on side hinge only if GLB DoorLeaf nodes aren't loaded yet
    if (!b.doorLeaves || b.doorLeaves.length === 0) {
      b.fallbackMesh.visible = !b.doorOpen;
    }
    return b.doorOpen;
  }

  public interactProcessorOrBeehive(
    zdoId: number,
    inventory: InventoryAndCrafting,
    worldTimeSec: number
  ): string | null {
    const b = this.buildings.get(zdoId);
    if (!b) return null;
    const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
    if (!def) return null;

    if (def.isBeehive) {
      const elapsed = Math.max(0, worldTimeSec - (b.procLastTime || 0));
      const ready = Math.min(4, Math.floor(elapsed / 90) + (b.procOutput || 0));
      if (ready > 0) {
        inventory.addItem("honey", ready);
        b.procOutput = 0;
        b.procLastTime = worldTimeSec;
        return `Harvested ${ready}x Honey from Beehive!`;
      }
      if (!b.procLastTime) b.procLastTime = worldTimeSec;
      return "The bees are happy (making Honey...)";
    }

    if (!def.isProcessor) return null;
    // Catch-up simulation (0 B/s idle, matches Godot ProcessingStation.simulate_to_time)
    const cycleSec = 15;
    if ((b.procQueued || 0) > 0 && b.procLastTime) {
      const done = Math.min(b.procQueued || 0, Math.floor((worldTimeSec - b.procLastTime) / cycleSec));
      if (done > 0) {
        b.procQueued = (b.procQueued || 0) - done;
        b.procOutput = (b.procOutput || 0) + done;
        b.procLastTime = (b.procLastTime || 0) + done * cycleSec;
      }
    }
    if ((b.procOutput || 0) > 0 && b.procOutputItem) {
      const outQty = b.procOutput!;
      inventory.addItem(b.procOutputItem, outQty);
      b.procOutput = 0;
      return `Collected ${outQty}x ${b.procOutputItem.replace(/_/g, " ")}`;
    }
    const rules: Record<string, Array<[string, string]>> = {
      charcoal_kiln: [["wood", "coal"]],
      smelter: [["copper_ore", "copper"], ["tin_ore", "tin"], ["scrap_iron", "iron"], ["silver_ore", "silver"]],
      blast_furnace: [["black_metal_scrap", "black_metal"], ["flametal_ore", "flametal"]],
      spinning_wheel: [["flax", "linen_thread"]],
      windmill: [["barley", "barley_flour"]],
    };
    for (const [inp, out] of rules[def.isProcessor] || []) {
      if (inventory.countItem(inp) > 0) {
        inventory.removeItem(inp, 1);
        b.procQueued = (b.procQueued || 0) + 1;
        b.procOutputItem = out;
        if (!b.procLastTime || b.procQueued === 1) b.procLastTime = worldTimeSec;
        return `Loaded ${inp.replace(/_/g, " ")} -> ${out.replace(/_/g, " ")} (${b.procQueued} queued)`;
      }
    }
    return `No matching input material for ${def.name}`;
  }

  public removePiece(zdoId: number): BuildPieceDef | null {
    const b = this.buildings.get(zdoId);
    if (!b) return null;
    const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId) || null;

    this.colliderHandleToZdo.delete(b.collider.handle);
    this.world.removeCollider(b.collider, false);
    this.scene.remove(b.mesh);
    b.fallbackMesh.geometry.dispose();
    if (b.fireLight) this.scene.remove(b.fireLight);
    this.chests.delete(zdoId);
    this.buildings.delete(zdoId);
    this.graph.removeNode(zdoId);
    return def;
  }

  public spawnShip(
    zdoId: number,
    kind: ShipKind,
    pos: { x: number; y: number; z: number },
    yawRad: number
  ): ActiveShipZdo {
    const cfg = SHIP_CONFIGS[kind];
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    const bodyDesc = this.R.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })
      .setAdditionalMass(cfg.mass)
      .setLinearDamping(0.25)
      .setAngularDamping(1.8);
    const body = this.world.createRigidBody(bodyDesc);

    const colDesc = this.R.ColliderDesc.cuboid(
      cfg.halfExtents[0],
      cfg.halfExtents[1],
      cfg.halfExtents[2]
    )
      .setTranslation(0, -0.15, 0)
      .setDensity(0.01)
      .setFriction(0.6)
      .setCollisionGroups(
        packCollisionGroups(GROUP_SHIP, GROUP_TERRAIN | GROUP_PLAYER | GROUP_BUILDING | GROUP_SHIP)
      );
    this.world.createCollider(colDesc, body);

    const grp = new THREE.Group();
    const fallbackShip = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(cfg.halfExtents[0] * 2, cfg.halfExtents[1] * 2, cfg.halfExtents[2] * 2),
      new THREE.MeshStandardMaterial({ map: this.textures.woodTex, color: 0x7c532e, roughness: 0.85 })
    );
    hull.castShadow = true;
    hull.receiveShadow = true;
    fallbackShip.add(hull);

    if (kind !== "raft") {
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.16, cfg.halfExtents[2] * 1.15, 6),
        new THREE.MeshStandardMaterial({ color: 0x4f341b })
      );
      mast.position.set(0, cfg.halfExtents[2] * 0.58, -cfg.halfExtents[2] * 0.12);
      fallbackShip.add(mast);

      const sail = new THREE.Mesh(
        new THREE.PlaneGeometry(cfg.halfExtents[0] * 1.85, cfg.halfExtents[2] * 0.65),
        new THREE.MeshStandardMaterial({
          map: this.textures.sailTex,
          side: THREE.DoubleSide,
          roughness: 0.8,
        })
      );
      sail.position.set(0, cfg.halfExtents[2] * 0.72, -cfg.halfExtents[2] * 0.12 + 0.2);
      fallbackShip.add(sail);
    }
    grp.add(fallbackShip);

    void cloneStaticGlb(`./assets/models/world/ships/ship_${kind}.glb`).then((glb) => {
      if (!glb || !this.ships.has(zdoId)) return;
      glb.position.y = -cfg.halfExtents[1] * 0.7;
      grp.add(glb);
      fallbackShip.visible = false;
    });

    grp.position.set(pos.x, pos.y, pos.z);
    grp.quaternion.copy(quat);
    this.scene.add(grp);

    const ship: ActiveShipZdo = {
      zdoId,
      kind,
      body,
      controller: new ShipBuoyancyController(body, cfg),
      mesh: grp,
      cargo: {
        zdoId,
        revision: 0,
        slots: new Array(Math.max(1, cfg.cargoSlots)).fill(null),
      },
    };
    this.ships.set(zdoId, ship);
    return ship;
  }

  public findMatchingPortal(sourceZdoId: number): PlacedBuildingZdo | null {
    const src = this.buildings.get(sourceZdoId);
    if (!src || !src.portalTag) return null;
    for (const b of this.buildings.values()) {
      if (b.zdoId !== sourceZdoId && b.portalTag === src.portalTag) {
        return b;
      }
    }
    return null;
  }

  public stepFixed(
    fixedDt: number,
    worldTime: number,
    stormIntensity: number,
    windDirX: number,
    windDirZ: number
  ): void {
    // Free architecture (matches Godot build_system.gd: no structural collapse decay)
    // 1. Step ships buoyancy
    for (const ship of this.ships.values()) {
      ship.controller.step(worldTime, stormIntensity, windDirX, windDirZ);
    }

    // 3. Campfire smoke emission (every 2s) & smother check (every 1.5s)
    this.smokeAccum += fixedDt;
    if (this.smokeAccum >= 2.0) {
      this.smokeAccum = 0;
      for (const b of this.buildings.values()) {
        const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
        if (def?.isFire && b.fireLit && !b.fireSmothered) {
          this.smokeSim.spawnPuff(b.pos.x, b.pos.y, b.pos.z);
        }
      }
    }

    this.smotherCheckAccum += fixedDt;
    if (this.smotherCheckAccum >= 1.5) {
      this.smotherCheckAccum = 0;
      for (const b of this.buildings.values()) {
        const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
        if (def?.isFire) {
          b.fireSmothered = this.smokeSim.isFireSmothered(b.pos.x, b.pos.y, b.pos.z);
          if (b.fireLight) {
            b.fireLight.intensity = b.fireLit && !b.fireSmothered ? 5.5 : 0;
          }
        }
      }
    }
  }

  public syncVisuals(dt = 0.016): void {
    for (const ship of this.ships.values()) {
      const t = ship.body.translation();
      const r = ship.body.rotation();
      ship.mesh.position.set(t.x, t.y, t.z);
      ship.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
    // Smooth 0.22s hinge swing on GLB DoorLeaf / DoorLeaf_L / DoorLeaf_R nodes (matches Godot build_piece.gd)
    const openRad = (95 * Math.PI) / 180;
    const step = dt / 0.22;
    for (const b of this.buildings.values()) {
      if (!b.doorLeaves || b.doorLeaves.length === 0) continue;
      const target = b.doorOpen ? 1 : 0;
      const cur = b.doorAnimT ?? 0;
      if (Math.abs(target - cur) < 0.001) continue;
      const next = target > cur ? Math.min(1, cur + step) : Math.max(0, cur - step);
      b.doorAnimT = next;
      // Ease-out quad
      const eased = 1 - (1 - next) * (1 - next);
      for (const leaf of b.doorLeaves) {
        const sign = leaf.name.endsWith("_R") ? -1 : 1;
        leaf.rotation.y = sign * openRad * eased;
      }
    }
  }
}
