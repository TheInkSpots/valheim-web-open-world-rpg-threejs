// 8 Forsaken Boss Encounters, Sacrificial Stones Trophy Hooks & Forsaken Powers (README §4)
import * as THREE from "three/webgpu";
import { BossDef, FORSAKEN_BOSSES } from "../shared/gameData";
import { AnimatedCharacterRig } from "../engine/AssetLibrary";
import { ZoneStreamer } from "../world/ZoneStreamer";
import { InventoryAndCrafting } from "./InventoryAndCrafting";
import { PlayerController } from "./PlayerController";

export interface ActiveBoss {
  netId: number;
  def: BossDef;
  hp: number;
  maxHp: number;
  pos: { x: number; y: number; z: number };
  yawRad: number;
  staggerTimer: number;
  attackTimer: number;
  mesh: THREE.Group;
  rig: AnimatedCharacterRig;
}

export class BossSystem {
  public activeBoss: ActiveBoss | null = null;
  public defeatedBosses = new Set<number>();
  public hungBosses = new Set<number>();
  public discoveredBossAltars = new Set<number>();

  constructor(
    private scene: THREE.Scene,
    private streamer: ZoneStreamer
  ) {}

  public discoverBossAltar(bossIndex: number): { x: number; y: number; z: number } {
    this.discoveredBossAltars.add(bossIndex);
    return this.streamer.sampler.getBossAltarLocation(bossIndex);
  }

  public summonBoss(
    bossIndex: number,
    altarPos: { x: number; y: number; z: number },
    inventory: InventoryAndCrafting,
    bypassOffering = false
  ): { ok: boolean; reason?: string; boss?: ActiveBoss } {
    if (this.activeBoss) {
      return { ok: false, reason: `${this.activeBoss.def.name} is already active!` };
    }
    const def = FORSAKEN_BOSSES[bossIndex];
    if (!def) return { ok: false, reason: "Unknown boss" };

    if (!bypassOffering) {
      if (inventory.countItem(def.offeringItem) < def.offeringCount) {
        return {
          ok: false,
          reason: `Requires ${def.offeringCount}x ${def.offeringItem.replace("_", " ")}`,
        };
      }
      inventory.removeItem(def.offeringItem, def.offeringCount);
    }

    const grp = new THREE.Group();
    const fallback = new THREE.Group();
    const s = def.scale * 0.62;
    const hideMat = new THREE.MeshStandardMaterial({
      color: 0x2d241e,
      roughness: 0.75,
    });
    const auraMat = new THREE.MeshStandardMaterial({
      color: def.color,
      emissive: def.color,
      emissiveIntensity: 0.75,
      roughness: 0.35,
    });

    // Stylized fallback body + real Boss GLB rig
    const torso = new THREE.Mesh(new THREE.BoxGeometry(1.1 * s, 1.15 * s, 2.1 * s), hideMat);
    torso.position.y = 1.55 * s;
    torso.castShadow = true;
    fallback.add(torso);

    const legGeo = new THREE.BoxGeometry(0.28 * s, 1.25 * s, 0.28 * s);
    for (const [lx, lz] of [[-0.4, 0.75], [0.4, 0.75], [-0.4, -0.75], [0.4, -0.75]]) {
      const leg = new THREE.Mesh(legGeo, hideMat);
      leg.position.set(lx * s, 0.65 * s, lz * s);
      leg.castShadow = true;
      fallback.add(leg);
    }

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.72 * s, 0.68 * s, 0.9 * s), hideMat);
    head.position.set(0, 2.85 * s, -1.35 * s);
    head.castShadow = true;
    fallback.add(head);

    const eyeGeo = new THREE.SphereGeometry(0.11 * s, 6, 6);
    for (const ex of [-0.22, 0.22]) {
      const eye = new THREE.Mesh(eyeGeo, auraMat);
      eye.position.set(ex * s, 2.9 * s, -1.78 * s);
      fallback.add(eye);
    }
    grp.add(fallback);

    const rig = new AnimatedCharacterRig(def.glbPath, fallback, {
      scale: 1.0,
      reuseHumanoidClips: true,
    });
    grp.add(rig.root);

    const spawnPos = { x: altarPos.x, y: altarPos.y, z: altarPos.z - 6 };
    grp.position.set(spawnPos.x, spawnPos.y, spawnPos.z);
    this.scene.add(grp);

    this.activeBoss = {
      netId: 950000 + bossIndex,
      def,
      hp: def.hp,
      maxHp: def.hp,
      pos: spawnPos,
      yawRad: 0,
      staggerTimer: 0,
      attackTimer: 1.8,
      mesh: grp,
      rig,
    };
    return { ok: true, boss: this.activeBoss };
  }

  public stepBoss(
    dt: number,
    playerPos: { x: number; y: number; z: number },
    onBossAttack: (boss: ActiveBoss, dmg: number) => void,
    flatGroundY: number | null = null
  ): void {
    const b = this.activeBoss;
    if (!b) return;

    if (b.staggerTimer > 0) {
      b.staggerTimer -= dt;
      b.mesh.rotation.y += dt * 4;
      return;
    }

    const dx = playerPos.x - b.pos.x;
    const dz = playerPos.z - b.pos.z;
    const dist = Math.hypot(dx, dz);
    b.yawRad = Math.atan2(-dx, -dz);

    if (dist > 3.8) {
      const speed = 5.4;
      b.pos.x += (dx / dist) * speed * dt;
      b.pos.z += (dz / dist) * speed * dt;
      b.pos.y = flatGroundY !== null ? flatGroundY : this.streamer.sampler.sampleHeightOnly(b.pos.x, b.pos.z);
    }

    b.attackTimer -= dt;
    if (b.attackTimer <= 0) {
      b.attackTimer = 2.6;
      if (dist <= 6.5) {
        b.rig.playOneShot("Attack_Heavy");
        onBossAttack(b, b.def.damage);
      }
    }

    b.rig.update(dt, dist > 3.8 ? 5.4 : 0);
    b.mesh.position.set(b.pos.x, b.pos.y, b.pos.z);
    b.mesh.rotation.y = b.yawRad;
  }

  public damageBoss(amount: number): { killed: boolean; def?: BossDef } {
    const b = this.activeBoss;
    if (!b) return { killed: false };
    b.hp = Math.max(0, b.hp - amount);
    if (b.hp > 0) return { killed: false };

    const def = b.def;
    this.defeatedBosses.add(def.index);
    b.rig.dispose();
    this.scene.remove(b.mesh);
    this.activeBoss = null;
    return { killed: true, def };
  }

  public hangTrophyAtSacrificialStones(
    bossIndex: number,
    inventory: InventoryAndCrafting,
    player: PlayerController
  ): { ok: boolean; reason?: string } {
    const def = FORSAKEN_BOSSES[bossIndex];
    if (!def) return { ok: false, reason: "Invalid altar" };

    if (this.hungBosses.has(bossIndex)) {
      player.activeForsakenPowerIdx = bossIndex;
      player.syncStatusAndPowerModifiers();
      return { ok: true };
    }

    if (inventory.countItem(def.trophyItem) < 1) {
      return { ok: false, reason: `Needs ${def.name} Trophy` };
    }
    inventory.removeItem(def.trophyItem, 1);
    this.hungBosses.add(bossIndex);
    this.streamer.setHungBosses(this.hungBosses);
    player.activeForsakenPowerIdx = bossIndex;
    player.syncStatusAndPowerModifiers();
    return { ok: true };
  }
}
