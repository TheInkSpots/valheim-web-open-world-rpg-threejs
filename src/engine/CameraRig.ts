// Third-Person Orbit Camera, Raycast Deocclusion, Trauma Shake & Hit-Stop (camera-systems & game-feel)
import * as THREE from "three/webgpu";
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import type { RapierModule } from "../physics/rapier";
import { GROUP_BUILDING, GROUP_TERRAIN, packCollisionGroups } from "../physics/PhysicsWorld";

const CAM_OCCLUDE_FILTER = packCollisionGroups(0xffff, GROUP_TERRAIN | GROUP_BUILDING);

export class CameraRig {
  public yaw = 0;
  public pitch = -0.34;
  public distance = 6.2;
  public minDistance = 2.0;
  public maxDistance = 12.0;
  public sensitivity = 0.0024;
  public shakeStrength = 0.7;
  public reduceFlashing = false;

  // Bow aim over-the-shoulder zoom & FOV narrowing (matches Godot player_controller.gd _update_aim_camera)
  private baseFov = 68;
  private curFov = 68;
  private curSpringDist = 6.2;
  private curShoulderX = 0;
  private curPivotY = 1.45;

  private focus = new THREE.Vector3(0, 10, 4);
  private trauma = 0;
  private shakeClock = 0;
  private hitStopUntilMs = 0;
  private hitStopScale = 1.0;
  private occludeRay: RAPIER_TYPES.Ray;

  constructor(
    private R: RapierModule,
    private world: RAPIER_TYPES.World,
    private camera: THREE.PerspectiveCamera
  ) {
    this.occludeRay = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    this.baseFov = camera.fov || 68;
    this.curFov = this.baseFov;
    this.curSpringDist = this.distance;
  }

  public addYawPitch(dyaw: number, dpitch: number): void {
    this.yaw -= dyaw;
    this.pitch = Math.max(-1.32, Math.min(0.82, this.pitch - dpitch));
  }

  public addZoom(delta: number): void {
    this.distance = Math.max(
      this.minDistance,
      Math.min(this.maxDistance, this.distance + delta * 0.55)
    );
  }

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + Math.max(0, amount));
  }

  /** Single-owner real-time hit-stop (game-feel Pattern 2) */
  public triggerHitStop(durationSec = 0.05, slowScale = 0.08): void {
    if (durationSec <= 0) return;
    const now = performance.now();
    this.hitStopUntilMs = Math.max(this.hitStopUntilMs, now + durationSec * 1000);
    this.hitStopScale = Math.min(this.hitStopScale, Math.max(0.02, slowScale));
  }

  public getTimeScale(): number {
    if (this.hitStopUntilMs <= 0) return 1.0;
    if (performance.now() >= this.hitStopUntilMs) {
      this.hitStopUntilMs = 0;
      this.hitStopScale = 1.0;
      return 1.0;
    }
    return this.hitStopScale;
  }

  public snapTo(targetPos: { x: number; y: number; z: number }): void {
    this.focus.set(targetPos.x, targetPos.y + 1.45, targetPos.z);
  }

  public update(
    realDt: number,
    targetPos: { x: number; y: number; z: number },
    aimOpts?: { aiming: boolean; charge01: number }
  ): void {
    const aiming = Boolean(aimOpts?.aiming);
    const chargeT = aiming ? Math.min(1, Math.max(0, 0.45 + (aimOpts?.charge01 ?? 0) * 0.55)) : 0;
    const aimK = 1 - Math.exp(-(aiming ? 11.0 : 9.0) * realDt);

    const targetSpring = aiming ? this.distance + (1.65 - this.distance) * chargeT : this.distance;
    const targetFov = aiming ? this.baseFov + (36.0 - this.baseFov) * chargeT : this.baseFov;
    const targetShoulderX = aiming ? 0.62 : 0.0;
    const targetPivotY = aiming ? 1.68 : 1.45;

    this.curSpringDist += (targetSpring - this.curSpringDist) * aimK;
    this.curShoulderX += (targetShoulderX - this.curShoulderX) * aimK;
    this.curPivotY += (targetPivotY - this.curPivotY) * aimK;
    this.curFov += (targetFov - this.curFov) * aimK;
    if (Math.abs(this.camera.fov - this.curFov) > 0.02) {
      this.camera.fov = this.curFov;
      this.camera.updateProjectionMatrix();
    }

    // Frame-rate independent exponential smoothing (camera-systems Pattern 2)
    const t = 1 - Math.exp(-14 * realDt);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const goalX = targetPos.x + rightX * this.curShoulderX;
    const goalY = targetPos.y + this.curPivotY;
    const goalZ = targetPos.z + rightZ * this.curShoulderX;
    this.focus.x += (goalX - this.focus.x) * t;
    this.focus.y += (goalY - this.focus.y) * t;
    this.focus.z += (goalZ - this.focus.z) * t;

    const cosPitch = Math.cos(this.pitch);
    const dirX = Math.sin(this.yaw) * cosPitch;
    const dirY = -Math.sin(this.pitch);
    const dirZ = Math.cos(this.yaw) * cosPitch;

    let actualDist = this.curSpringDist;
    this.occludeRay.origin.x = this.focus.x;
    this.occludeRay.origin.y = this.focus.y;
    this.occludeRay.origin.z = this.focus.z;
    this.occludeRay.dir.x = dirX;
    this.occludeRay.dir.y = dirY;
    this.occludeRay.dir.z = dirZ;
    const hit = this.world.castRay(
      this.occludeRay,
      this.curSpringDist,
      true,
      undefined,
      CAM_OCCLUDE_FILTER
    );
    if (hit && hit.timeOfImpact > 0.6) {
      actualDist = Math.max(0.75, hit.timeOfImpact - 0.3);
    }

    let shakeX = 0;
    let shakeY = 0;
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - 1.6 * realDt);
      this.shakeClock += realDt * 34;
      const mag = this.trauma * this.trauma * this.shakeStrength * 0.32;
      shakeX = Math.sin(this.shakeClock * 1.7) * mag;
      shakeY = Math.sin(this.shakeClock * 2.3) * mag;
    }

    this.camera.position.set(
      this.focus.x + dirX * actualDist + shakeX,
      this.focus.y + dirY * actualDist + shakeY,
      this.focus.z + dirZ * actualDist
    );
    this.camera.lookAt(this.focus.x, this.focus.y, this.focus.z);
  }

  public getForwardVectorXZ(): { x: number; z: number } {
    // Player faces away from camera (along -dirXZ)
    return {
      x: -Math.sin(this.yaw),
      z: -Math.cos(this.yaw),
    };
  }

  public getRightVectorXZ(): { x: number; z: number } {
    return {
      x: Math.cos(this.yaw),
      z: -Math.sin(this.yaw),
    };
  }
}
