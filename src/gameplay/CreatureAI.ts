// Layered Enemy/Wildlife AI: 8Hz Blackboard Perception -> Hierarchical FSM + Hysteresis + Steering (game-ai)
import * as THREE from "three/webgpu";
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import type { RapierModule } from "../physics/rapier";
import { GROUP_BUILDING, GROUP_TERRAIN, packCollisionGroups } from "../physics/PhysicsWorld";
import { CREATURES, CreatureDef } from "../shared/gameData";
import { AnimatedCharacterRig } from "../engine/AssetLibrary";
import { ZoneStreamer } from "../world/ZoneStreamer";
import type { GodotEnemySnapshot } from "../net/NetworkManager";

export enum AIState {
  Idle = 0,
  Alert = 1,
  Chase = 2,
  Telegraph = 3,
  Recover = 4,
  Staggered = 5,
  Flee = 6,
}

export interface AIBlackboard {
  canSeePlayer: boolean;
  distSq: number;
  lastKnownPos: { x: number; y: number; z: number } | null;
  reactionDelay: number;
  stateTime: number;
  stuckTimer: number;
  lastPosSample: { x: number; z: number };
}

export interface ActiveCreature {
  netId: number;
  def: CreatureDef;
  stars: 0 | 1 | 2;
  hp: number;
  maxHp: number;
  pos: { x: number; y: number; z: number };
  yawRad: number;
  state: AIState;
  staggerTimer: number;
  attackCooldown: number;
  telegraphDuration: number;
  homePos: { x: number; y: number; z: number };
  wanderTarget: { x: number; z: number } | null;
  bb: AIBlackboard;
  mesh: THREE.Group;
  rig: AnimatedCharacterRig;
  isNetworkPuppet?: boolean;
  targetPos?: { x: number; y: number; z: number };
  onAttackLand?: (c: ActiveCreature) => void;
}

const LOS_MASK = packCollisionGroups(0xffff, GROUP_TERRAIN | GROUP_BUILDING);

export class CreatureManager {
  public creatures = new Map<number, ActiveCreature>();
  private perceptionAccum = 0;
  private spawnSyncAccum = 0;
  private nextNetId = 500000;

  // Shared GPU geometries, materials & reusable Rapier Ray (eliminates GPU leaks & WASM FinalizationRegistry spikes)
  private sharedBodyGeo = new THREE.BoxGeometry(0.9, 0.9, 1.2);
  private sharedHeadGeo = new THREE.BoxGeometry(0.55, 0.5, 0.55);
  private sharedStarGeo = new THREE.OctahedronGeometry(0.2, 0);
  private star1Mat = new THREE.MeshBasicMaterial({ color: 0xffd145 });
  private star2Mat = new THREE.MeshBasicMaterial({ color: 0xff4560 });
  private creatureMats = new Map<string, THREE.MeshStandardMaterial>();
  private losRay: RAPIER_TYPES.Ray;
  private toRemoveIds: number[] = [];

  constructor(
    private R: RapierModule,
    private world: RAPIER_TYPES.World,
    private scene: THREE.Scene,
    private streamer: ZoneStreamer
  ) {
    this.losRay = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  }

  private getCreatureMaterial(def: CreatureDef): THREE.MeshStandardMaterial {
    let mat = this.creatureMats.get(def.id);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color: def.color,
        roughness: 0.78,
      });
      this.creatureMats.set(def.id, mat);
    }
    return mat;
  }

  public spawnCreature(
    creatureId: string,
    pos: { x: number; y: number; z: number },
    stars: 0 | 1 | 2 = 0,
    forcedNetId?: number
  ): ActiveCreature | null {
    const def = CREATURES[creatureId];
    if (!def) return null;
    const netId = forcedNetId ?? this.nextNetId++;
    if (this.creatures.has(netId)) return this.creatures.get(netId)!;

    const starHpMult = stars === 2 ? 2.0 : stars === 1 ? 1.5 : 1.0;
    const maxHp = Math.round(def.hp * starHpMult);

    const grp = new THREE.Group();
    const fallback = new THREE.Group();
    const mat = this.getCreatureMaterial(def);
    const body = new THREE.Mesh(this.sharedBodyGeo, mat);
    body.scale.setScalar(def.scale);
    body.position.y = 0.65 * def.scale;
    body.castShadow = true;
    fallback.add(body);

    const head = new THREE.Mesh(this.sharedHeadGeo, mat);
    head.scale.setScalar(def.scale);
    head.position.set(0, 1.05 * def.scale, -0.65 * def.scale);
    head.castShadow = true;
    fallback.add(head);
    grp.add(fallback);

    const rigScale = 1 + stars * 0.14;
    const rig = new AnimatedCharacterRig(def.glbPath, fallback, {
      scale: rigScale,
      tintHex: stars === 2 ? 0xff4560 : stars === 1 ? 0xffd145 : undefined,
      reuseHumanoidClips: true,
    });
    grp.add(rig.root);

    // Give weapon-bearing humanoid bots their signature weapon in Hand.R (matches Godot)
    const botWeaponMap: Record<string, string> = {
      skeleton: "./assets/models/weapons/bronze_sword.glb",
      draugr: "./assets/models/weapons/bronze_axe.glb",
      fuling: "./assets/models/weapons/club.glb",
      charred: "./assets/models/weapons/blackmetal_sword.glb",
      frost_giant: "./assets/models/weapons/iron_mace.glb",
    };
    if (botWeaponMap[def.id]) {
      void rig.equipSocket("rightHand", botWeaponMap[def.id]);
    }

    if (stars > 0) {
      const starBadge = new THREE.Mesh(
        this.sharedStarGeo,
        stars === 2 ? this.star2Mat : this.star1Mat
      );
      starBadge.scale.setScalar(def.scale);
      starBadge.position.set(0, 1.65 * def.scale, 0);
      grp.add(starBadge);
    }

    grp.position.set(pos.x, pos.y, pos.z);
    this.scene.add(grp);

    const creature: ActiveCreature = {
      netId,
      def,
      stars,
      hp: maxHp,
      maxHp,
      pos: { ...pos },
      yawRad: 0,
      state: AIState.Idle,
      staggerTimer: 0,
      attackCooldown: 0,
      telegraphDuration: 0.55,
      homePos: { ...pos },
      wanderTarget: null,
      bb: {
        canSeePlayer: false,
        distSq: 9999,
        lastKnownPos: null,
        reactionDelay: 0.25,
        stateTime: 0,
        stuckTimer: 0,
        lastPosSample: { x: pos.x, z: pos.z },
      },
      mesh: grp,
      rig,
    };

    this.creatures.set(netId, creature);
    return creature;
  }

  public removeCreature(netId: number): void {
    const c = this.creatures.get(netId);
    if (!c) return;
    c.rig.dispose();
    this.scene.remove(c.mesh);
    this.creatures.delete(netId);
  }

  public applyNetworkSnapshot(enemies: GodotEnemySnapshot[], isFullSync: boolean): void {
    const seen = new Set<number>();
    for (const e of enemies) {
      if (e.boss) continue;
      seen.add(e.id);
      let c = this.creatures.get(e.id);
      if (!c) {
        const archId = CREATURES[e.arch] ? e.arch : "greyling";
        c = this.spawnCreature(archId, { x: e.x, y: e.y, z: e.z }, Math.min(2, Math.max(0, e.stars)) as 0 | 1 | 2, e.id) ?? undefined;
        if (!c) continue;
        c.isNetworkPuppet = true;
        c.targetPos = { x: e.x, y: e.y, z: e.z };
      }
      c.hp = e.hp;
      c.maxHp = Math.max(1, e.mhp);
      c.yawRad = e.yaw;
      c.state = e.st as AIState;
      c.targetPos = { x: e.x, y: e.y, z: e.z };
    }
    if (isFullSync) {
      for (const [id, c] of [...this.creatures.entries()]) {
        if (c.isNetworkPuppet && !seen.has(id)) {
          this.removeCreature(id);
        }
      }
    }
  }

  public staggerCreature(netId: number, durationSec = 1.5): void {
    const c = this.creatures.get(netId);
    if (!c) return;
    c.state = AIState.Staggered;
    c.staggerTimer = durationSec;
    c.bb.stateTime = 0;
    c.rig.playOneShot("Hit_Stagger");
  }

  private transitionState(c: ActiveCreature, next: AIState): void {
    if (c.state === next) return;
    c.state = next;
    c.bb.stateTime = 0;
  }

  public step(
    dt: number,
    playerPos: { x: number; y: number; z: number },
    playerSneaking: boolean,
    firePositions: Array<{ x: number; z: number }>,
    isNight: boolean,
    onAttackPlayer: (c: ActiveCreature, damage: number) => void,
    isAuthority = true,
    allowWildSpawns = true,
    flatGroundY: number | null = null
  ): void {
    if (!isAuthority) {
      // Smoothly interpolate Host-synced network puppets
      const k = 1 - Math.exp(-12 * dt);
      for (const c of this.creatures.values()) {
        if (c.targetPos) {
          const dx = c.targetPos.x - c.pos.x;
          const dz = c.targetPos.z - c.pos.z;
          c.pos.x += dx * k;
          c.pos.y += (c.targetPos.y - c.pos.y) * k;
          c.pos.z += dz * k;
          const spd = Math.hypot(dx, dz) / Math.max(0.016, dt);
          c.rig.update(dt, spd);
        }
        c.mesh.position.set(c.pos.x, c.pos.y, c.pos.z);
        c.mesh.rotation.y = c.yawRad;
      }
      return;
    }

    // Spawn creatures from active detail zones
    this.spawnSyncAccum += dt;
    if (allowWildSpawns && this.spawnSyncAccum >= 1.5) {
      this.spawnSyncAccum = 0;
      for (const chunk of this.streamer.getAllDetailChunks()) {
        if (!chunk.placements) continue;
        for (const sp of chunk.placements.spawns) {
          if (this.creatures.size >= 36) break;
          if (this.creatures.has(sp.zdoId)) continue;
          const dist = Math.hypot(sp.x - playerPos.x, sp.z - playerPos.z);
          if (dist > 95 || dist < 16) continue;
          const stars = isNight && sp.stars === 0 && (sp.zdoId % 3 === 0) ? 1 : sp.stars;
          this.spawnCreature(sp.creatureId, { x: sp.x, y: sp.y, z: sp.z }, stars, sp.zdoId);
        }
      }
    }

    // 1. Perception Sensor (8 Hz = every 0.125s)
    this.perceptionAccum += dt;
    const runPerception = this.perceptionAccum >= 0.125;
    if (runPerception) this.perceptionAccum %= 0.125;

    this.toRemoveIds.length = 0;
    for (const c of this.creatures.values()) {
      const pdx = playerPos.x - c.pos.x;
      const pdz = playerPos.z - c.pos.z;
      const distPlayerSq = pdx * pdx + pdz * pdz;
      if (distPlayerSq > 19600) {
        this.toRemoveIds.push(c.netId);
        continue;
      }

      if (runPerception) {
        const dx = pdx;
        const dz = pdz;
        const d2 = distPlayerSq;
        c.bb.distSq = d2;
        const detectRange = c.def.aggroRange * (playerSneaking ? 0.55 : 1.0);

        let sees = false;
        if (d2 <= detectRange * detectRange) {
          // Raycast to player chest to avoid seeing through walls/terrain (reuses preallocated WASM Ray)
          const dist = Math.max(0.1, Math.sqrt(d2));
          this.losRay.origin.x = c.pos.x;
          this.losRay.origin.y = c.pos.y + 1.1;
          this.losRay.origin.z = c.pos.z;
          this.losRay.dir.x = dx / dist;
          this.losRay.dir.y = (playerPos.y + 1.1 - (c.pos.y + 1.1)) / dist;
          this.losRay.dir.z = dz / dist;
          const hit = this.world.castRay(
            this.losRay,
            dist - 0.5,
            true,
            undefined,
            LOS_MASK
          );
          sees = !hit;
        }
        c.bb.canSeePlayer = sees;
        if (sees) {
          if (!c.bb.lastKnownPos) {
            c.bb.lastKnownPos = { x: playerPos.x, y: playerPos.y, z: playerPos.z };
          } else {
            c.bb.lastKnownPos.x = playerPos.x;
            c.bb.lastKnownPos.y = playerPos.y;
            c.bb.lastKnownPos.z = playerPos.z;
          }
        }
      }

      // Check fire fear
      let nearFire = false;
      if (c.def.fearsFire && firePositions.length > 0) {
        for (let fi = 0; fi < firePositions.length; fi++) {
          const f = firePositions[fi];
          const fdx = f.x - c.pos.x;
          const fdz = f.z - c.pos.z;
          if (fdx * fdx + fdz * fdz < 42.25) {
            nearFire = true;
            break;
          }
        }
      }

      // 2. Hierarchical FSM Decisions
      c.bb.stateTime += dt;
      c.attackCooldown = Math.max(0, c.attackCooldown - dt);

      if (c.state === AIState.Staggered) {
        c.staggerTimer -= dt;
        if (c.staggerTimer <= 0) {
          this.transitionState(c, AIState.Chase);
        }
        c.mesh.position.set(c.pos.x, c.pos.y, c.pos.z);
        c.mesh.rotation.y = c.yawRad + Math.sin(c.bb.stateTime * 24) * 0.25;
        continue;
      }

      if (nearFire) {
        this.transitionState(c, AIState.Flee);
      }

      const dist = Math.sqrt(c.bb.distSq);
      const attackRange = 1.9 + c.def.scale * 0.6;

      switch (c.state) {
        case AIState.Idle:
          if (c.bb.canSeePlayer && c.bb.stateTime > 0.3) {
            this.transitionState(c, c.def.hostile ? AIState.Alert : AIState.Flee);
          } else {
            // Gentle wander
            const wdx = c.wanderTarget ? c.wanderTarget.x - c.pos.x : 0;
            const wdz = c.wanderTarget ? c.wanderTarget.z - c.pos.z : 0;
            if (!c.wanderTarget || wdx * wdx + wdz * wdz < 1.44) {
              const ang = ((c.netId * 137 + Math.floor(c.bb.stateTime)) % 628) / 100;
              if (!c.wanderTarget) {
                c.wanderTarget = {
                  x: c.homePos.x + Math.cos(ang) * 7,
                  z: c.homePos.z + Math.sin(ang) * 7,
                };
              } else {
                c.wanderTarget.x = c.homePos.x + Math.cos(ang) * 7;
                c.wanderTarget.z = c.homePos.z + Math.sin(ang) * 7;
              }
            }
            this.steerToward(c, c.wanderTarget.x, c.wanderTarget.z, c.def.speed * 0.35, dt, runPerception || distPlayerSq < 1225, flatGroundY);
          }
          break;

        case AIState.Alert:
          if (c.bb.stateTime >= c.bb.reactionDelay) {
            this.transitionState(c, AIState.Chase);
          }
          break;

        case AIState.Chase:
          if (dist > c.def.giveUpRange && c.bb.stateTime > 0.5) {
            this.transitionState(c, AIState.Idle);
          } else if (dist <= attackRange && c.attackCooldown <= 0) {
            this.transitionState(c, AIState.Telegraph);
          } else if (c.bb.lastKnownPos) {
            this.steerToward(c, c.bb.lastKnownPos.x, c.bb.lastKnownPos.z, c.def.speed, dt, true, flatGroundY);
          }
          break;

        case AIState.Telegraph:
          // Face player while winding up melee strike so player can read & parry!
          c.yawRad = Math.atan2(-(playerPos.x - c.pos.x), -(playerPos.z - c.pos.z));
          if (c.bb.stateTime <= dt * 1.5) {
            c.rig.playOneShot("Attack_1");
          }
          if (c.bb.stateTime >= c.telegraphDuration) {
            if (dist <= attackRange + 0.9) {
              const starDmgMult = c.stars === 2 ? 1.6 : c.stars === 1 ? 1.3 : 1.0;
              onAttackPlayer(c, Math.round(c.def.damage * starDmgMult));
            }
            c.attackCooldown = 1.45;
            this.transitionState(c, AIState.Recover);
          }
          break;

        case AIState.Recover:
          if (c.bb.stateTime >= 0.45) {
            this.transitionState(c, AIState.Chase);
          }
          break;

        case AIState.Flee: {
          const fx = c.pos.x - playerPos.x;
          const fz = c.pos.z - playerPos.z;
          const fl = Math.max(0.1, Math.hypot(fx, fz));
          this.steerToward(
            c,
            c.pos.x + (fx / fl) * 14,
            c.pos.z + (fz / fl) * 14,
            c.def.speed * 1.15,
            dt,
            true,
            flatGroundY
          );
          if (dist > c.def.giveUpRange + 4 && !nearFire) {
            this.transitionState(c, AIState.Idle);
          }
          break;
        }
      }

      // Stuck detection every 2s
      c.bb.stuckTimer += dt;
      if (c.bb.stuckTimer >= 2.0) {
        c.bb.stuckTimer = 0;
        const mdx = c.pos.x - c.bb.lastPosSample.x;
        const mdz = c.pos.z - c.bb.lastPosSample.z;
        c.bb.lastPosSample.x = c.pos.x;
        c.bb.lastPosSample.z = c.pos.z;
        if (mdx * mdx + mdz * mdz < 0.16 && c.state === AIState.Chase) {
          c.wanderTarget = null;
          c.pos.x += (Math.random() - 0.5) * 1.5;
          c.pos.z += (Math.random() - 0.5) * 1.5;
        }
      }

      c.mesh.position.set(c.pos.x, c.pos.y, c.pos.z);
      c.mesh.rotation.y = c.yawRad;
      // Telegraph visual windup lean (procedural fallback only; GLB uses Attack_1)
      c.mesh.rotation.x = !c.rig.loaded && c.state === AIState.Telegraph ? -0.32 : 0;
      const animSpeed =
        c.state === AIState.Chase || c.state === AIState.Flee
          ? c.def.speed
          : c.state === AIState.Idle && c.wanderTarget
            ? c.def.speed * 0.35
            : 0;
      c.rig.update(dt, animSpeed);
    }

    for (let i = 0; i < this.toRemoveIds.length; i++) {
      this.removeCreature(this.toRemoveIds[i]);
    }
  }

  private steerToward(
    c: ActiveCreature,
    tx: number,
    tz: number,
    speed: number,
    dt: number,
    snapHeight = true,
    flatGroundY: number | null = null
  ): void {
    const dx = tx - c.pos.x;
    const dz = tz - c.pos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq < 0.0225) return;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const nz = dz / dist;
    c.pos.x += nx * speed * dt;
    c.pos.z += nz * speed * dt;

    if (snapHeight) {
      c.pos.y = flatGroundY !== null ? flatGroundY : c.def.biome === 5 ? 0 : this.streamer.sampler.sampleHeightOnly(c.pos.x, c.pos.z);
    }
    c.yawRad = Math.atan2(-nx, -nz);
  }
}
