// Rapier3D Indoor Smoke Ventilation Simulation (Tech_spec.md Part 3 §2)
import * as THREE from "three/webgpu";
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import type { RapierModule } from "./rapier";
import {
  GROUP_BUILDING,
  GROUP_SMOKE,
  GROUP_TERRAIN,
  packCollisionGroups,
} from "./PhysicsWorld";

export const MAX_PUFFS = 120;
export const PUFF_RADIUS = 0.45;
export const PUFF_LIFESPAN_SEC = 60.0;

const SMOKE_COLLISION_GROUPS = packCollisionGroups(
  GROUP_SMOKE,
  GROUP_BUILDING | GROUP_TERRAIN | GROUP_SMOKE
);
const SMOKE_QUERY_FILTER = packCollisionGroups(0xffff, GROUP_SMOKE);

interface SmokePuff {
  body: RAPIER_TYPES.RigidBody;
  collider: RAPIER_TYPES.Collider;
  age: number;
}

export class SmokeSimulationManager {
  private puffs: SmokePuff[] = [];
  private smokeQueryShape: RAPIER_TYPES.Ball;
  private headQueryShape: RAPIER_TYPES.Ball;
  private dummy = new THREE.Object3D();

  constructor(
    private R: RapierModule,
    private world: RAPIER_TYPES.World,
    private instancedMesh: THREE.InstancedMesh
  ) {
    this.smokeQueryShape = new R.Ball(0.85);
    this.headQueryShape = new R.Ball(0.35);
    this.instancedMesh.count = 0;
  }

  public get puffCount(): number {
    return this.puffs.length;
  }

  public spawnPuff(x: number, y: number, z: number): void {
    if (this.puffs.length >= MAX_PUFFS) {
      this.destroyPuff(0);
    }

    const bodyDesc = this.R.RigidBodyDesc.dynamic()
      .setTranslation(
        x + (Math.random() - 0.5) * 0.2,
        y + 0.5,
        z + (Math.random() - 0.5) * 0.2
      )
      .setGravityScale(0.0)
      .setLinearDamping(3.5)
      .lockRotations();

    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = this.R.ColliderDesc.ball(PUFF_RADIUS)
      .setDensity(0.15)
      .setFriction(0.05)
      .setRestitution(0.0)
      .setCollisionGroups(SMOKE_COLLISION_GROUPS);

    const collider = this.world.createCollider(colliderDesc, body);
    this.puffs.push({ body, collider, age: 0 });
  }

  public step(dt: number, windX: number, windZ: number, cameraPos?: THREE.Vector3): void {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.age += dt;
      if (p.age >= PUFF_LIFESPAN_SEC) {
        this.destroyPuff(i);
        continue;
      }

      p.body.resetForces(false);
      p.body.addForce({ x: windX * 0.25, y: 1.8, z: windZ * 0.25 }, true);
    }

    this.syncInstancedVisuals(cameraPos);
  }

  public isFireSmothered(x: number, y: number, z: number): boolean {
    let count = 0;
    this.world.intersectionsWithShape(
      { x, y: y + 0.9, z },
      { x: 0, y: 0, z: 0, w: 1 },
      this.smokeQueryShape,
      () => {
        count++;
        return count < 3;
      },
      undefined,
      SMOKE_QUERY_FILTER
    );
    return count >= 3;
  }

  public isPlayerInSmoke(headX: number, headY: number, headZ: number): boolean {
    let hit = false;
    this.world.intersectionsWithShape(
      { x: headX, y: headY, z: headZ },
      { x: 0, y: 0, z: 0, w: 1 },
      this.headQueryShape,
      () => {
        hit = true;
        return false;
      },
      undefined,
      SMOKE_QUERY_FILTER
    );
    return hit;
  }

  private syncInstancedVisuals(cameraPos?: THREE.Vector3): void {
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i];
      const t = p.body.translation();
      const lifeRatio = p.age / PUFF_LIFESPAN_SEC;
      const scale = (0.8 + lifeRatio * 0.7) * (1.0 - Math.max(0, (lifeRatio - 0.8) / 0.2) * 0.6);

      this.dummy.position.set(t.x, t.y, t.z);
      if (cameraPos) {
        this.dummy.lookAt(cameraPos);
      }
      this.dummy.scale.setScalar(Math.max(0.1, scale));
      this.dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.instancedMesh.count = this.puffs.length;
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  private destroyPuff(index: number): void {
    const p = this.puffs[index];
    this.world.removeRigidBody(p.body);
    this.puffs.splice(index, 1);
  }
}
