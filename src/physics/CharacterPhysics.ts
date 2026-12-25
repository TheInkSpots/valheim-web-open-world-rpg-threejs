// Rapier3D KinematicCharacterController + Swimming + Interpolation (Tech_spec §6.2, physics-tuning)
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import type { RapierModule } from "./rapier";
import {
  GROUP_BUILDING,
  GROUP_PLAYER,
  GROUP_SHIP,
  GROUP_TERRAIN,
  GROUP_TREE_ORE,
  packCollisionGroups,
} from "./PhysicsWorld";
import { sampleOceanHeight } from "../shared/oceanCpu";

export const PLAYER_CAPSULE_HALF_HEIGHT = 0.55;
export const PLAYER_CAPSULE_RADIUS = 0.35;
export const PLAYER_CENTER_OFFSET = PLAYER_CAPSULE_HALF_HEIGHT + PLAYER_CAPSULE_RADIUS; // 0.9m above feet

const PLAYER_QUERY_FILTER = packCollisionGroups(
  GROUP_PLAYER,
  GROUP_TERRAIN | GROUP_BUILDING | GROUP_TREE_ORE | GROUP_SHIP
);

export class CharacterPhysics {
  public body: RAPIER_TYPES.RigidBody;
  public collider: RAPIER_TYPES.Collider;
  public controller: RAPIER_TYPES.KinematicCharacterController;

  public prevPos = { x: 0, y: 8.5, z: 0 };
  public currPos = { x: 0, y: 8.5, z: 0 };
  public velocity = { x: 0, y: 0, z: 0 };
  public grounded = false;
  public swimming = false;
  public fallStartY = 8.5;
  public lastFallDamage = 0;

  constructor(
    private R: RapierModule,
    private world: RAPIER_TYPES.World,
    spawnPos = { x: 0, y: 10.5, z: 4 }
  ) {
    const bodyDesc = R.RigidBodyDesc.kinematicPositionBased().setTranslation(
      spawnPos.x,
      spawnPos.y + PLAYER_CENTER_OFFSET,
      spawnPos.z
    );
    this.body = world.createRigidBody(bodyDesc);

    const colDesc = R.ColliderDesc.capsule(
      PLAYER_CAPSULE_HALF_HEIGHT,
      PLAYER_CAPSULE_RADIUS
    ).setCollisionGroups(
      packCollisionGroups(
        GROUP_PLAYER,
        GROUP_TERRAIN | GROUP_BUILDING | GROUP_TREE_ORE | GROUP_SHIP
      )
    );
    this.collider = world.createCollider(colDesc, this.body);

    this.controller = world.createCharacterController(0.05);
    this.controller.enableAutostep(0.55, 0.25, true);
    this.controller.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((58 * Math.PI) / 180);
    this.controller.enableSnapToGround(0.35);
    this.controller.setApplyImpulsesToDynamicBodies(true);

    this.prevPos = { ...spawnPos };
    this.currPos = { ...spawnPos };
    this.fallStartY = spawnPos.y;
  }

  public teleport(x: number, y: number, z: number): void {
    this.body.setNextKinematicTranslation({ x, y: y + PLAYER_CENTER_OFFSET, z });
    this.body.setTranslation({ x, y: y + PLAYER_CENTER_OFFSET, z }, true);
    this.velocity = { x: 0, y: 0, z: 0 };
    this.prevPos = { x, y, z };
    this.currPos = { x, y, z };
    this.fallStartY = y;
  }

  public step(
    dt: number,
    wishDirX: number,
    wishDirZ: number,
    moveSpeed: number,
    jumpPressed: boolean,
    worldTime: number,
    stormIntensity: number,
    fallbackGroundY: number,
    terrainColliderReady: boolean
  ): void {
    this.prevPos = { ...this.currPos };
    this.lastFallDamage = 0;

    const oceanY = sampleOceanHeight(this.currPos.x, this.currPos.z, worldTime, stormIntensity);
    const inDeepWater = this.currPos.y + 1.15 < oceanY;
    this.swimming = inDeepWater && !this.grounded;

    if (this.swimming) {
      const targetBuoyantY = oceanY - 1.1;
      const vertErr = targetBuoyantY - this.currPos.y;
      this.velocity.y = Math.max(-3.0, Math.min(4.0, vertErr * 6.0));
    } else if (this.grounded) {
      if (this.velocity.y < 0) this.velocity.y = -0.5;
      if (jumpPressed) {
        this.velocity.y = 8.4;
        this.grounded = false;
        this.fallStartY = this.currPos.y;
      }
    } else {
      this.velocity.y = Math.max(-36, this.velocity.y - 19.6 * dt);
    }

    const horizMult = this.swimming ? 0.55 : 1.0;
    this.velocity.x = wishDirX * moveSpeed * horizMult;
    this.velocity.z = wishDirZ * moveSpeed * horizMult;

    if (!terrainColliderReady) {
      // Keep player safely supported on analytical ground until heightfield mounts
      let nx = this.currPos.x + this.velocity.x * dt;
      let nz = this.currPos.z + this.velocity.z * dt;
      let ny = this.currPos.y + this.velocity.y * dt;
      if (ny <= fallbackGroundY) {
        ny = fallbackGroundY;
        this.velocity.y = 0;
        this.grounded = true;
      }
      this.teleport(nx, ny, nz);
      return;
    }

    const desired = {
      x: this.velocity.x * dt,
      y: this.velocity.y * dt,
      z: this.velocity.z * dt,
    };

    this.controller.computeColliderMovement(
      this.collider,
      desired,
      this.R.QueryFilterFlags.EXCLUDE_SENSORS,
      PLAYER_QUERY_FILTER
    );

    const corrected = this.controller.computedMovement();
    const curCenter = this.body.translation();
    let nextCenterX = curCenter.x + corrected.x;
    let nextCenterY = curCenter.y + corrected.y;
    let nextCenterZ = curCenter.z + corrected.z;

    const wasGrounded = this.grounded;
    this.grounded = this.controller.computedGrounded();

    // Prevent falling through analytical ground if near chunk edge during rebuild
    if (nextCenterY - PLAYER_CENTER_OFFSET < fallbackGroundY - 0.15) {
      nextCenterY = fallbackGroundY + PLAYER_CENTER_OFFSET;
      this.velocity.y = 0;
      this.grounded = true;
    }

    this.body.setNextKinematicTranslation({
      x: nextCenterX,
      y: nextCenterY,
      z: nextCenterZ,
    });

    const feetY = nextCenterY - PLAYER_CENTER_OFFSET;
    if (!wasGrounded && this.grounded && !this.swimming) {
      const fallDist = this.fallStartY - feetY;
      if (fallDist > 4.0) {
        this.lastFallDamage = Math.min(100, Math.round((fallDist - 4.0) * 12));
      }
    }
    if (this.grounded || this.swimming || feetY > this.fallStartY) {
      this.fallStartY = feetY;
    }

    this.currPos = {
      x: nextCenterX,
      y: feetY,
      z: nextCenterZ,
    };
  }

  public getInterpolatedFeetPos(alpha: number): { x: number; y: number; z: number } {
    return {
      x: this.prevPos.x + (this.currPos.x - this.prevPos.x) * alpha,
      y: this.prevPos.y + (this.currPos.y - this.prevPos.y) * alpha,
      z: this.prevPos.z + (this.currPos.z - this.prevPos.z) * alpha,
    };
  }
}
