// Fixed 60Hz Rapier3D World & Named 32-bit Collision Group Matrix (physics-tuning, Tech_spec Part 3)
import type { RapierModule } from "./rapier";
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";

export const FIXED_DT = 1 / 60;
export const MAX_PHYSICS_SUBSTEPS = 4;

// Named 16-bit collision group bits
export const GROUP_TERRAIN = 1 << 0;
export const GROUP_BUILDING = 1 << 1;
export const GROUP_PLAYER = 1 << 2;
export const GROUP_ENEMY = 1 << 3;
export const GROUP_PROJECTILE = 1 << 4;
export const GROUP_SMOKE = 1 << 5;
export const GROUP_TREE_ORE = 1 << 6;
export const GROUP_SHIP = 1 << 7;
export const GROUP_PICKUP = 1 << 8;

export function packCollisionGroups(membership: number, filter: number): number {
  return ((membership << 16) | (filter & 0xffff)) >>> 0;
}

export class PhysicsWorld {
  public world: RAPIER_TYPES.World;
  private accumulator = 0;
  public alpha = 0;

  constructor(public readonly R: RapierModule) {
    this.world = new R.World({ x: 0, y: -19.6, z: 0 }); // Crisp Valheim gravity feel
  }

  public stepFrame(dt: number, onFixedStep: (fixedDt: number) => void): number {
    this.accumulator += Math.min(dt, 0.1);
    let substeps = 0;
    while (this.accumulator >= FIXED_DT && substeps < MAX_PHYSICS_SUBSTEPS) {
      onFixedStep(FIXED_DT);
      this.world.step();
      this.accumulator -= FIXED_DT;
      substeps++;
    }
    if (substeps === MAX_PHYSICS_SUBSTEPS && this.accumulator > FIXED_DT) {
      this.accumulator = FIXED_DT * 0.5;
    }
    this.alpha = this.accumulator / FIXED_DT;
    return substeps;
  }

  public dispose(): void {
    this.world.free();
  }
}
