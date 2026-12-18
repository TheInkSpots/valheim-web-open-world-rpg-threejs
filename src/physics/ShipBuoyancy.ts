// Rapier3D 6-Point Ship Buoyancy, Anisotropic Keel Drag & 3-Chevron Sailing (Tech_spec.md Part 2 §3)
import * as THREE from "three/webgpu";
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import { sampleOceanHeight } from "../shared/oceanCpu";

export type ShipKind = "raft" | "karve" | "longship" | "drakkar";

export interface ShipConfig {
  kind: ShipKind;
  name: string;
  cargoSlots: number;
  maxHp: number;
  mass: number;
  halfExtents: [number, number, number];
  probes: THREE.Vector3[];
  buoyancyPerProbe: number;
  maxSubmergeDepth: number;
  sailForce: number;
  paddleForce: number;
  rudderTorque: number;
  forwardDrag: number;
  lateralDrag: number;
  boilResistant?: boolean;
}

export const SHIP_CONFIGS: Record<ShipKind, ShipConfig> = {
  raft: {
    kind: "raft",
    name: "Raft",
    cargoSlots: 0,
    maxHp: 300,
    mass: 600,
    halfExtents: [1.5, 0.28, 2.2],
    probes: [
      new THREE.Vector3(0, -0.2, 2.0),
      new THREE.Vector3(0, -0.2, -2.0),
      new THREE.Vector3(-1.3, -0.2, 1.0),
      new THREE.Vector3(1.3, -0.2, 1.0),
      new THREE.Vector3(-1.3, -0.2, -1.0),
      new THREE.Vector3(1.3, -0.2, -1.0),
    ],
    buoyancyPerProbe: 3920,
    maxSubmergeDepth: 1.0,
    sailForce: 5200,
    paddleForce: 2200,
    rudderTorque: 3500,
    forwardDrag: 180,
    lateralDrag: 1900,
  },
  karve: {
    kind: "karve",
    name: "Karve",
    cargoSlots: 4,
    maxHp: 500,
    mass: 1100,
    halfExtents: [1.5, 0.45, 4.2],
    probes: [
      new THREE.Vector3(0, -0.3, 4.0),
      new THREE.Vector3(0, -0.3, -4.0),
      new THREE.Vector3(-1.3, -0.25, 1.8),
      new THREE.Vector3(1.3, -0.25, 1.8),
      new THREE.Vector3(-1.3, -0.25, -1.8),
      new THREE.Vector3(1.3, -0.25, -1.8),
    ],
    buoyancyPerProbe: 7200,
    maxSubmergeDepth: 1.3,
    sailForce: 14500,
    paddleForce: 3800,
    rudderTorque: 9200,
    forwardDrag: 260,
    lateralDrag: 3100,
  },
  longship: {
    kind: "longship",
    name: "Longship",
    cargoSlots: 18,
    maxHp: 1000,
    mass: 2220,
    halfExtents: [2.0, 0.55, 7.8],
    probes: [
      new THREE.Vector3(0, -0.4, 7.5),
      new THREE.Vector3(0, -0.4, -7.5),
      new THREE.Vector3(-1.8, -0.3, 3.0),
      new THREE.Vector3(1.8, -0.3, 3.0),
      new THREE.Vector3(-1.8, -0.3, -3.0),
      new THREE.Vector3(1.8, -0.3, -3.0),
    ],
    buoyancyPerProbe: 14500,
    maxSubmergeDepth: 1.6,
    sailForce: 28000,
    paddleForce: 6500,
    rudderTorque: 18000,
    forwardDrag: 450,
    lateralDrag: 5200,
  },
  drakkar: {
    kind: "drakkar",
    name: "Drakkar",
    cargoSlots: 32,
    maxHp: 3000,
    mass: 3300,
    halfExtents: [2.5, 0.65, 9.6],
    probes: [
      new THREE.Vector3(0, -0.45, 9.0),
      new THREE.Vector3(0, -0.45, -9.0),
      new THREE.Vector3(-2.2, -0.35, 4.0),
      new THREE.Vector3(2.2, -0.35, 4.0),
      new THREE.Vector3(-2.2, -0.35, -4.0),
      new THREE.Vector3(2.2, -0.35, -4.0),
    ],
    buoyancyPerProbe: 21500,
    maxSubmergeDepth: 1.9,
    sailForce: 38000,
    paddleForce: 8500,
    rudderTorque: 26000,
    forwardDrag: 560,
    lateralDrag: 6800,
    boilResistant: true,
  },
};

export interface ShipForceSnapshot {
  submergedCount: number;
  thrust: number;
  dragForward: number;
  dragLateral: number;
  isHeadwindDeadzone: boolean;
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _probeWorld = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _vel = new THREE.Vector3();

export function computeSailThrust(
  sailState: 0 | 1 | 2 | 3,
  forwardX: number,
  forwardZ: number,
  windDirX: number,
  windDirZ: number,
  config: ShipConfig
): { thrust: number; isDeadzone: boolean } {
  if (sailState === 0) return { thrust: 0, isDeadzone: false };
  if (sailState === 1) return { thrust: config.paddleForce, isDeadzone: false };

  const windAlign = forwardX * windDirX + forwardZ * windDirZ;
  if (windAlign <= -0.707) {
    return { thrust: 0, isDeadzone: true };
  }
  const sailEfficiency = 0.35 + 0.65 * Math.max(0, (windAlign + 0.707) / 1.707);
  const sailMult = sailState === 3 ? 1.0 : 0.55;
  return {
    thrust: config.sailForce * sailEfficiency * sailMult,
    isDeadzone: false,
  };
}

export class ShipBuoyancyController {
  public sailState: 0 | 1 | 2 | 3 = 0; // 0:Stop, 1:Oars, 2:Half, 3:Full
  public rudderInput = 0; // -1 (Port) .. +1 (Starboard)
  public lastDiagnostics: ShipForceSnapshot = {
    submergedCount: 0,
    thrust: 0,
    dragForward: 0,
    dragLateral: 0,
    isHeadwindDeadzone: false,
  };

  constructor(
    public readonly body: RAPIER_TYPES.RigidBody,
    public readonly config: ShipConfig
  ) {}

  public step(
    worldTime: number,
    stormIntensity: number,
    windDirX: number,
    windDirZ: number
  ): void {
    this.body.resetForces(false);
    this.body.resetTorques(false);
    const t = this.body.translation();
    const r = this.body.rotation();
    const lv = this.body.linvel();
    const av = this.body.angvel();

    _pos.set(t.x, t.y, t.z);
    _quat.set(r.x, r.y, r.z, r.w);
    _vel.set(lv.x, lv.y, lv.z);
    _forward.set(0, 0, 1).applyQuaternion(_quat);
    _right.set(1, 0, 0).applyQuaternion(_quat);

    let submergedCount = 0;

    for (const localProbe of this.config.probes) {
      _probeWorld.copy(localProbe).applyQuaternion(_quat).add(_pos);
      const waveY = sampleOceanHeight(_probeWorld.x, _probeWorld.z, worldTime, stormIntensity);
      const depth = waveY - _probeWorld.y;

      if (depth > 0) {
        submergedCount++;
        const clamped = Math.min(depth / this.config.maxSubmergeDepth, 1.0);
        const upForce = clamped * this.config.buoyancyPerProbe;
        // Include rotational pitch/roll contribution to vertical probe velocity
        const rx = _probeWorld.x - _pos.x;
        const rz = _probeWorld.z - _pos.z;
        const probeVelY = lv.y + (av.z * rx - av.x * rz);
        const damping = -probeVelY * (this.config.mass * 1.4) * clamped;

        this.body.addForceAtPoint(
          { x: 0, y: upForce + damping, z: 0 },
          { x: _probeWorld.x, y: _probeWorld.y, z: _probeWorld.z },
          true
        );
      }
    }

    if (submergedCount === 0) {
      this.lastDiagnostics = {
        submergedCount: 0,
        thrust: 0,
        dragForward: 0,
        dragLateral: 0,
        isHeadwindDeadzone: false,
      };
      return;
    }

    const waterRatio = submergedCount / this.config.probes.length;
    const forwardSpeed = _vel.dot(_forward);
    const lateralSpeed = _vel.dot(_right);

    const dragF = -forwardSpeed * this.config.forwardDrag * waterRatio;
    const dragL = -lateralSpeed * this.config.lateralDrag * waterRatio;

    const dragX = _forward.x * dragF + _right.x * dragL;
    const dragZ = _forward.z * dragF + _right.z * dragL;
    this.body.addForce({ x: dragX, y: 0, z: dragZ }, true);

    const { thrust, isDeadzone } = computeSailThrust(
      this.sailState,
      _forward.x,
      _forward.z,
      windDirX,
      windDirZ,
      this.config
    );

    if (thrust !== 0) {
      this.body.addForce(
        { x: _forward.x * thrust, y: 0, z: _forward.z * thrust },
        true
      );
    }

    if (this.rudderInput !== 0) {
      const steerAuthority = Math.min(1.0, Math.abs(forwardSpeed) * 0.25 + 0.25);
      this.body.addTorque(
        { x: 0, y: -this.rudderInput * this.config.rudderTorque * steerAuthority, z: 0 },
        true
      );
    }

    this.lastDiagnostics = {
      submergedCount,
      thrust,
      dragForward: Math.abs(dragF),
      dragLateral: Math.abs(dragL),
      isHeadwindDeadzone: isDeadzone,
    };
  }
}
