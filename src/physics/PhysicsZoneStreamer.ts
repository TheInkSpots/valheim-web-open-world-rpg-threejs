// Rapier3D Heightfield & Destructible Voxels Zone Streamer (Tech_spec.md Part 1 §3)
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import type { RapierModule } from "./rapier";
import {
  GROUP_BUILDING,
  GROUP_ENEMY,
  GROUP_PICKUP,
  GROUP_PLAYER,
  GROUP_PROJECTILE,
  GROUP_SHIP,
  GROUP_SMOKE,
  GROUP_TERRAIN,
  GROUP_TREE_ORE,
  packCollisionGroups,
} from "./PhysicsWorld";
import { ZONE_SIZE } from "../shared/terrainMath";

export interface ActivePhysicsZone {
  key: string;
  terrainCollider: RAPIER_TYPES.Collider;
  oreColliders: Map<number, RAPIER_TYPES.Collider>;
}

export class PhysicsZoneStreamer {
  public zones = new Map<string, ActivePhysicsZone>();

  constructor(
    private R: RapierModule,
    private world: RAPIER_TYPES.World
  ) {}

  public mountTerrainZone(
    zoneX: number,
    zoneZ: number,
    rapierHeights: Float32Array
  ): ActivePhysicsZone {
    const key = `${zoneX},${zoneZ}`;
    const existing = this.zones.get(key);
    const preservedOres = existing ? new Map(existing.oreColliders) : new Map<number, RAPIER_TYPES.Collider>();

    if (existing) {
      this.world.removeCollider(existing.terrainCollider, false);
    }

    const scaleVec = new this.R.Vector3(ZONE_SIZE, 1.0, ZONE_SIZE);
    const colliderDesc = this.R.ColliderDesc.heightfield(
      ZONE_SIZE,
      ZONE_SIZE,
      rapierHeights,
      scaleVec
    )
      .setTranslation(
        zoneX * ZONE_SIZE + ZONE_SIZE * 0.5,
        0,
        zoneZ * ZONE_SIZE + ZONE_SIZE * 0.5
      )
      .setFriction(0.85)
      .setRestitution(0.0)
      .setCollisionGroups(
        packCollisionGroups(
          GROUP_TERRAIN,
          GROUP_PLAYER | GROUP_ENEMY | GROUP_BUILDING | GROUP_SMOKE | GROUP_PROJECTILE | GROUP_SHIP | GROUP_TREE_ORE | GROUP_PICKUP
        )
      );

    const terrainCollider = this.world.createCollider(colliderDesc);
    if (typeof (scaleVec as unknown as { free?: () => void }).free === "function") {
      (scaleVec as unknown as { free: () => void }).free();
    }
    const zone: ActivePhysicsZone = {
      key,
      terrainCollider,
      oreColliders: preservedOres,
    };
    this.zones.set(key, zone);
    return zone;
  }

  public mountOreVoxels(
    zoneKey: string,
    zdoId: number,
    origin: { x: number; y: number; z: number },
    occupiedGridCoords: Int32Array,
    voxelSize = 0.5
  ): RAPIER_TYPES.Collider | null {
    const zone = this.zones.get(zoneKey);
    if (!zone) return null;

    const existing = zone.oreColliders.get(zdoId);
    if (existing) {
      this.world.removeCollider(existing, false);
    }

    if (occupiedGridCoords.length === 0) {
      zone.oreColliders.delete(zdoId);
      return null;
    }

    const voxelScale = new this.R.Vector3(voxelSize, voxelSize, voxelSize);
    const voxelDesc = this.R.ColliderDesc.voxels(occupiedGridCoords, voxelScale)
      .setTranslation(origin.x, origin.y, origin.z)
      .setFriction(0.8)
      .setCollisionGroups(
        packCollisionGroups(
          GROUP_TREE_ORE,
          GROUP_PLAYER | GROUP_ENEMY | GROUP_BUILDING | GROUP_PROJECTILE
        )
      );

    const collider = this.world.createCollider(voxelDesc);
    if (typeof (voxelScale as unknown as { free?: () => void }).free === "function") {
      (voxelScale as unknown as { free: () => void }).free();
    }
    zone.oreColliders.set(zdoId, collider);
    return collider;
  }

  public unmountZone(key: string): void {
    const zone = this.zones.get(key);
    if (!zone) return;

    this.world.removeCollider(zone.terrainCollider, false);
    for (const oreCollider of zone.oreColliders.values()) {
      this.world.removeCollider(oreCollider, false);
    }
    this.zones.delete(key);
  }

  public hasZone(key: string): boolean {
    return this.zones.has(key);
  }
}
