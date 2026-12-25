// Tactile Combat: 3-Hit Combo, Secondary Attacks, 0.25s Timed Parry, Bows, Magic & Destruction
import * as THREE from "three/webgpu";
import { DamageType, ITEMS, SkillId } from "../shared/gameData";
import { computeTypedDamage } from "./StatsAndSkills";
import { PlayerController } from "./PlayerController";
import { ActiveCreature, CreatureManager } from "./CreatureAI";
import { BossSystem } from "./BossSystem";
import { ZoneStreamer } from "../world/ZoneStreamer";
import { TerrainEditor } from "../world/TerrainEditor";
import { CameraRig } from "../engine/CameraRig";
import { AudioEngine } from "../engine/AudioEngine";

export interface ActiveProjectile {
  mesh: THREE.Mesh;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  gravity: number;
  damage: number;
  damageType: DamageType;
  isFireball: boolean;
  ttl: number;
}

export interface FloatingDamageNumber {
  id: number;
  x: number;
  y: number;
  z: number;
  text: string;
  color: string;
  ttl: number;
}

export class CombatSystem {
  public projectiles: ActiveProjectile[] = [];
  public floatingNumbers: FloatingDamageNumber[] = [];
  private nextFloatId = 1;

  public comboStep = 0; // 0, 1, 2 (3rd hit = 2x)
  private comboResetTimer = 0;
  private attackCooldown = 0;
  public bowDrawing = false;
  public bowCharge = 0;

  // Network hooks for Guest -> Host authoritative bot damage/parry (matches Godot pack_damage_data)
  public isAuthorityFn: () => boolean = () => true;
  public onNetworkEnemyDamage?: (netId: number, payload: {
    amount: number;
    damageType: DamageType;
    stagger: number;
    knockback: number;
    dirX: number;
    dirZ: number;
    isRanged: boolean;
    isChop: boolean;
    isPickaxe: boolean;
    toolTier: number;
    isCrit: boolean;
    sourceName: string;
  }) => void;
  public onNetworkEnemyParry?: (netId: number, duration: number) => void;

  // Shared projectile geometries & materials (zero GPU buffer leaks)
  private fireballGeo = new THREE.SphereGeometry(0.28, 8, 8);
  private arrowGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.75, 5);
  private fireballMat = new THREE.MeshBasicMaterial({ color: 0xff6224 });
  private arrowMat = new THREE.MeshBasicMaterial({ color: 0xe3d2b4 });

  constructor(
    private scene: THREE.Scene,
    private streamer: ZoneStreamer,
    private terrainEditor: TerrainEditor,
    private creatures: CreatureManager,
    private bossSystem: BossSystem,
    private cameraRig: CameraRig,
    private audio: AudioEngine
  ) {}

  public spawnDamageNumber(
    x: number,
    y: number,
    z: number,
    text: string,
    color = "#ffffff"
  ): void {
    this.floatingNumbers.push({
      id: this.nextFloatId++,
      x,
      y,
      z,
      text,
      color,
      ttl: 1.0,
    });
  }

  public performPrimaryOrSecondaryAttack(
    player: PlayerController,
    playerPos: { x: number; y: number; z: number },
    forwardXZ: { x: number; z: number },
    secondary: boolean,
    onOreCarveBroadcast?: (zdoId: number, vx: number, vy: number, vz: number, rCm: number) => void
  ): void {
    if (this.attackCooldown > 0) return;
    const itemId = player.inventory.equippedWeaponId || "unarmed";
    const def = ITEMS[itemId];
    const weapon = def?.weapon ?? {
      damage: 8,
      damageType: DamageType.Blunt,
      staminaCost: 6,
      range: 2.1,
      arcDeg: 80,
      skill: SkillId.Unarmed,
      knockback: 3,
    };

    const stamCost =
      weapon.staminaCost *
      player.stats.getSkillStaminaCostScale(weapon.skill) *
      (secondary ? 1.5 : 1.0);
    if (player.stamina < stamCost) {
      player.onToast?.("Not enough Stamina");
      return;
    }
    if (weapon.eitrCost && player.eitr < weapon.eitrCost) {
      player.onToast?.("Not enough Eitr");
      return;
    }

    player.stamina -= stamCost;
    if (weapon.eitrCost) player.eitr -= weapon.eitrCost;
    player.swingAnimTimer = 0.25;
    this.attackCooldown = secondary ? 0.65 : 0.36;

    // Staff of Protection bubble
    if (itemId === "staff_of_protection") {
      player.magicShieldHp = 140;
      player.stats.gainSkillXp(SkillId.BloodMagic, 4, player.status.restedSec > 0);
      this.audio.playSfx("pickup", playerPos);
      player.onToast?.("Blood Barrier active (+140 Shield)");
      return;
    }

    // Ranged Crossbow / Fire Staff launch
    if (weapon.isCrossbow || weapon.isStaff || weapon.isBow) {
      this.fireProjectile(
        player,
        playerPos,
        forwardXZ,
        weapon.isBow ? 0.75 : 1.0,
        weapon.damage,
        weapon.damageType,
        weapon.isBow ? 11.5 : weapon.isCrossbow ? 2.5 : 6.0,
        itemId === "staff_of_embers",
        weapon.skill
      );
      return;
    }

    // Hoe terrain leveling/raising
    if (weapon.isHoe) {
      const targetX = playerPos.x + forwardXZ.x * 2.4;
      const targetZ = playerPos.z + forwardXZ.z * 2.4;
      const mode = secondary ? "path" : "level";
      this.terrainEditor.applyEdit(targetX, targetZ, playerPos.y, mode, 2.5);
      this.audio.playSfx("chop", playerPos);
      return;
    }

    const comboMult = secondary ? 1.85 : this.comboStep === 2 ? 2.0 : 1.0;
    if (!secondary) {
      this.comboStep = (this.comboStep + 1) % 3;
      this.comboResetTimer = 1.1;
    }

    const skillScale = player.stats.getSkillDamageScale(weapon.skill);
    const meleeMult = player.stats.getStat("meleeDamageMult");
    const baseDmg = weapon.damage * skillScale * meleeMult;
    const hitX = playerPos.x + forwardXZ.x * (weapon.range * 0.65);
    const hitY = playerPos.y + 1.0;
    const hitZ = playerPos.z + forwardXZ.z * (weapon.range * 0.65);

    let landedHit = false;

    // 1. Check enemies
    const isAuthority = this.isAuthorityFn();
    for (const c of [...this.creatures.creatures.values()]) {
      const dist = Math.hypot(c.pos.x - hitX, c.pos.z - hitZ);
      if (dist <= weapon.range * 0.75 + c.def.scale * 0.6) {
        const staggered = c.staggerTimer > 0;
        const { finalDamage, modifierLabel } = computeTypedDamage(
          baseDmg,
          weapon.damageType,
          0,
          c.def.weaknesses,
          c.def.resistances,
          staggered,
          comboMult
        );

        const color = staggered ? "#ffd93b" : modifierLabel === "weak" ? "#ff9f3b" : modifierLabel === "resist" ? "#9ca3af" : "#ffffff";
        this.spawnDamageNumber(c.pos.x, c.pos.y + 1.7, c.pos.z, `${finalDamage}${staggered ? "!" : ""}`, color);
        player.stats.gainSkillXp(weapon.skill, 2.5, player.status.restedSec > 0);
        landedHit = true;

        if (!isAuthority && this.onNetworkEnemyDamage) {
          // Guest sends authoritative damage RPC to Host (Godot or Three.js) + immediate local visual hit feedback
          c.rig.playOneShot(comboMult >= 1.8 ? "Hit_Stagger" : "Hit_Front");
          c.hp = Math.max(1, c.hp - finalDamage);
          this.onNetworkEnemyDamage(c.netId, {
            amount: finalDamage,
            damageType: weapon.damageType,
            stagger: comboMult >= 1.8 ? finalDamage * 1.5 : finalDamage * 0.5,
            knockback: weapon.knockback,
            dirX: forwardXZ.x,
            dirZ: forwardXZ.z,
            isRanged: false,
            isChop: Boolean(weapon.chopDamage),
            isPickaxe: Boolean(weapon.pickaxeDamage),
            toolTier: weapon.toolTier ?? 0,
            isCrit: staggered || comboMult >= 1.8,
            sourceName: player.name,
          });
        } else {
          c.hp -= finalDamage;
          c.pos.x += forwardXZ.x * weapon.knockback * 0.14;
          c.pos.z += forwardXZ.z * weapon.knockback * 0.14;
          if (comboMult >= 1.8 && c.hp > 0) {
            this.creatures.staggerCreature(c.netId, 1.5);
          } else if (c.hp > 0) {
            c.rig.playOneShot("Hit_Front");
          }
          if (c.hp <= 0) {
            this.grantCreatureLoot(c, player);
            this.creatures.removeCreature(c.netId);
          }
        }
      }
    }

    // 2. Check active Boss
    if (this.bossSystem.activeBoss) {
      const b = this.bossSystem.activeBoss;
      const dist = Math.hypot(b.pos.x - hitX, b.pos.z - hitZ);
      if (dist <= weapon.range + b.def.scale) {
        const staggered = b.staggerTimer > 0;
        const { finalDamage } = computeTypedDamage(
          baseDmg,
          weapon.damageType,
          8,
          [],
          [],
          staggered,
          comboMult
        );
        this.spawnDamageNumber(
          b.pos.x,
          b.pos.y + 2.4,
          b.pos.z,
          `${finalDamage}`,
          staggered ? "#ffd93b" : "#ffcf66"
        );
        player.stats.gainSkillXp(weapon.skill, 3.5, player.status.restedSec > 0);
        landedHit = true;

        if (!isAuthority && this.onNetworkEnemyDamage) {
          b.rig.playOneShot("Hit_Front");
          this.onNetworkEnemyDamage(b.netId, {
            amount: finalDamage,
            damageType: weapon.damageType,
            stagger: finalDamage * 0.5,
            knockback: weapon.knockback,
            dirX: forwardXZ.x,
            dirZ: forwardXZ.z,
            isRanged: false,
            isChop: Boolean(weapon.chopDamage),
            isPickaxe: Boolean(weapon.pickaxeDamage),
            toolTier: weapon.toolTier ?? 0,
            isCrit: staggered,
            sourceName: player.name,
          });
        } else {
          const res = this.bossSystem.damageBoss(finalDamage);
          if (!res.killed) b.rig.playOneShot("Hit_Front");
          if (res.killed && res.def) {
            player.inventory.addItem(res.def.unlockDrop, 1);
            player.inventory.addItem(res.def.trophyItem, 1);
            this.audio.playSfx("boss", playerPos);
            player.onToast?.(`Defeated ${res.def.name}! Obtained ${res.def.unlockDrop.replace("_", " ")} & Trophy!`);
          }
        }
      }
    }

    // 3. Tree chopping & falling log splitting (Godot harvestable_node.gd tool-tier & axe bonus rules)
    const isAxe = Boolean(weapon.chopDamage && weapon.chopDamage > 0);
    const toolTier = weapon.toolTier ?? 0;
    const rawChop = isAxe
      ? (weapon.chopDamage! * 1.85) * player.stats.getStat("chopDamageMult")
      : Math.max(4, weapon.damage * 0.4);
    for (const chunk of this.streamer.getAllDetailChunks()) {
      let hitTree = false;
      for (const tree of chunk.trees) {
        if (tree.chopped) continue;
        if (Math.hypot(tree.data.x - hitX, tree.data.z - hitZ) <= weapon.range + 0.7) {
          const reqTier = tree.data.requiredTier ?? 0;
          if (reqTier > 0 && !isAxe) {
            player.onToast?.(`Need an Axe to chop ${tree.data.kind.replace("_", " ")}!`);
            hitTree = true;
            break;
          }
          if (toolTier < reqTier) {
            player.onToast?.(`Axe tier too low for ${tree.data.kind.replace("_", " ")}!`);
            hitTree = true;
            break;
          }
          if (!isAxe && reqTier === 0) {
            player.onToast?.("Tip: Equip an Axe to chop trees much faster!");
          }
          const dealt = Math.round(rawChop);
          const felled = this.streamer.damageTree(tree, dealt, forwardXZ.x, forwardXZ.z);
          this.spawnDamageNumber(tree.data.x, tree.data.y + 2.2, tree.data.z, `${dealt}`, isAxe ? "#b8e986" : "#e5e5e5");
          this.audio.playSfx(felled ? "treefall" : "chop", tree.data);
          player.stats.gainSkillXp(SkillId.WoodCutting, 2.5, player.status.restedSec > 0);
          if (felled) {
            player.inventory.addItem(tree.data.woodType, tree.data.qty);
            player.inventory.addItem("resin", 2);
            player.inventory.addItem("feathers", 2);
            this.cameraRig.addTrauma(0.45);
          }
          landedHit = true;
          hitTree = true;
          break;
        }
      }
      if (hitTree) break;
    }

    // 3b. Split fallen logs with an Axe for bonus wood
    if (isAxe) {
      for (let i = this.streamer.fallingLogs.length - 1; i >= 0; i--) {
        const log = this.streamer.fallingLogs[i];
        const lp = log.body.translation();
        if (Math.hypot(lp.x - hitX, lp.z - hitZ) <= weapon.range + 1.4) {
          const dealt = Math.round(rawChop);
          log.hp -= dealt;
          this.spawnDamageNumber(lp.x, lp.y + 0.8, lp.z, `${dealt}`, "#b8e986");
          this.audio.playSfx("chop", lp);
          landedHit = true;
          if (log.hp <= 0) {
            player.inventory.addItem(log.woodType, Math.max(4, Math.round(log.qty * 0.6)));
            this.scene.remove(log.mesh);
            this.streamer.fallingLogs.splice(i, 1);
            this.spawnDamageNumber(lp.x, lp.y + 1.2, lp.z, `+${Math.max(4, Math.round(log.qty * 0.6))} ${log.woodType}`, "#ffd166");
          }
          break;
        }
      }
    }

    // 4. Pickaxe ore/mineral mining & terrain digging (with Godot tool-tier checks)
    const isPickaxe = Boolean(weapon.pickaxeDamage && weapon.pickaxeDamage > 0);
    let carvedOre = false;
    for (const chunk of this.streamer.getAllDetailChunks()) {
      for (const ore of chunk.ores) {
        if (ore.voxels.size === 0) continue;
        if (Math.hypot(ore.data.originX - hitX, ore.data.originZ - hitZ) <= 4.2) {
          const reqTier = ore.data.requiredTier ?? 1;
          if (reqTier > 0 && !isPickaxe) {
            player.onToast?.(`Need a Pickaxe to mine ${ore.data.oreKind.replace(/_/g, " ")}!`);
            carvedOre = true;
            break;
          }
          if (toolTier < reqTier) {
            player.onToast?.(`Pickaxe tier too low for ${ore.data.oreKind.replace(/_/g, " ")}!`);
            carvedOre = true;
            break;
          }
          const carveR = isPickaxe ? 1.25 : 0.85;
          const carved = this.streamer.carveOreAtPoint(ore, hitX, hitY, hitZ, carveR);
          if (carved > 0) {
            carvedOre = true;
            const yieldQty = Math.max(1, Math.min(4, Math.ceil(carved / 2)));
            player.inventory.addItem(ore.data.oreKind, yieldQty);
            if (ore.data.oreKind !== "stone") player.inventory.addItem("stone", 1);
            this.spawnDamageNumber(hitX, hitY + 0.5, hitZ, `+${yieldQty} ${ore.data.oreKind.replace(/_/g, " ")}`, "#ffd166");
            onOreCarveBroadcast?.(ore.data.zdoId, Math.round(hitX), Math.round(hitY), Math.round(hitZ), Math.round(carveR * 100));
            this.audio.playSfx("mine", playerPos);
            player.stats.gainSkillXp(SkillId.Pickaxes, 2.5, player.status.restedSec > 0);
            this.cameraRig.addTrauma(0.28);
            return;
          }
        }
      }
      if (carvedOre) break;
    }

    if (isPickaxe && !carvedOre) {
      this.terrainEditor.applyEdit(hitX, hitZ, playerPos.y, "lower", 2.2);
      player.inventory.addItem("stone", 1);
      this.audio.playSfx("mine", playerPos);
      player.stats.gainSkillXp(SkillId.Pickaxes, 2.5, player.status.restedSec > 0);
      this.cameraRig.addTrauma(0.28);
      return;
    }

    if (landedHit) {
      this.audio.playSfx("hit", playerPos);
      this.cameraRig.addTrauma(comboMult >= 1.8 ? 0.55 : 0.28);
      this.cameraRig.triggerHitStop(comboMult >= 1.8 ? 0.055 : 0.032, 0.08);
    } else {
      this.audio.playSfx("footstep", playerPos);
    }
  }

  public fireProjectile(
    player: PlayerController,
    playerPos: { x: number; y: number; z: number },
    forwardXZ: { x: number; z: number },
    charge01: number,
    baseDmg: number,
    damageType: DamageType,
    gravity: number,
    isFireball: boolean,
    skill: SkillId
  ): void {
    if (skill === SkillId.Bows) {
      if (player.inventory.countItem("wood_arrow") <= 0) {
        player.onToast?.("No Wood Arrows!");
        return;
      }
      player.inventory.removeItem("wood_arrow", 1);
    }

    const speed = isFireball ? 24 : 32 * (0.45 + 0.55 * charge01);
    const dmg = Math.round(baseDmg * (0.5 + 0.5 * charge01) * player.stats.getSkillDamageScale(skill));

    const mesh = new THREE.Mesh(
      isFireball ? this.fireballGeo : this.arrowGeo,
      isFireball ? this.fireballMat : this.arrowMat
    );
    if (!isFireball) mesh.rotation.x = Math.PI / 2;

    const startPos = {
      x: playerPos.x + forwardXZ.x * 0.7,
      y: playerPos.y + 1.4,
      z: playerPos.z + forwardXZ.z * 0.7,
    };
    mesh.position.set(startPos.x, startPos.y, startPos.z);
    this.scene.add(mesh);

    this.projectiles.push({
      mesh,
      pos: startPos,
      vel: {
        x: forwardXZ.x * speed,
        y: isFireball ? 1.8 : 2.6,
        z: forwardXZ.z * speed,
      },
      gravity,
      damage: dmg,
      damageType,
      isFireball,
      ttl: 3.5,
    });
    this.audio.playSfx("bow", playerPos);
    player.stats.gainSkillXp(skill, 2.0, player.status.restedSec > 0);
  }

  public resolveIncomingAttack(
    player: PlayerController,
    rawDmg: number,
    attackerCreature?: ActiveCreature,
    attackerPos?: { x: number; y: number; z: number }
  ): void {
    if (player.iFramesTimer > 0) {
      this.spawnDamageNumber(player.meshGroup.position.x, player.meshGroup.position.y + 2, player.meshGroup.position.z, "DODGE", "#9be7ff");
      return;
    }

    const shieldDef = player.inventory.equippedShieldId
      ? ITEMS[player.inventory.equippedShieldId]?.shield
      : null;

    if (player.blocking && shieldDef) {
      const elapsedSinceBlock = (performance.now() - player.blockStartMs) / 1000;
      const isParry = elapsedSinceBlock <= 0.25;
      const effectiveBlockArmor =
        shieldDef.blockArmor *
        player.stats.getBlockArmorScale() *
        (isParry ? shieldDef.parryBonus : 1.0);

      if (isParry && attackerCreature) {
        this.creatures.staggerCreature(attackerCreature.netId, 1.5);
        if (!this.isAuthorityFn() && this.onNetworkEnemyParry) {
          this.onNetworkEnemyParry(attackerCreature.netId, 1.5);
        }
        this.audio.playSfx("parry", attackerPos || player.meshGroup.position);
        this.cameraRig.addTrauma(0.5);
        this.cameraRig.triggerHitStop(0.06, 0.06);
        this.spawnDamageNumber(
          attackerCreature.pos.x,
          attackerCreature.pos.y + 2.0,
          attackerCreature.pos.z,
          "PARRY!",
          "#ffd93b"
        );
      } else {
        this.audio.playSfx("hit", player.meshGroup.position);
      }

      player.stats.gainSkillXp(SkillId.Blocking, 3.0, player.status.restedSec > 0);
      const leftover = Math.max(0, rawDmg - effectiveBlockArmor);
      if (leftover <= 0) return;
      rawDmg = leftover;
    }

    const armor = player.stats.getStat("armor");
    const { finalDamage } = computeTypedDamage(
      rawDmg,
      DamageType.Blunt,
      armor,
      [],
      [],
      false
    );
    const dealt = player.applyDamage(finalDamage);
    if (dealt > 0) {
      this.cameraRig.addTrauma(0.35);
      this.audio.playSfx("hit", player.meshGroup.position);
      this.spawnDamageNumber(
        player.meshGroup.position.x,
        player.meshGroup.position.y + 2.0,
        player.meshGroup.position.z,
        `-${dealt}`,
        "#ff5252"
      );
    }
  }

  private grantCreatureLoot(c: ActiveCreature, player: PlayerController): void {
    for (const drop of c.def.drops) {
      if (Math.random() <= drop.chance) {
        const qty = drop.min + Math.floor(Math.random() * (drop.max - drop.min + 1));
        player.inventory.addItem(drop.item, qty);
      }
    }
    player.onToast?.(`Slain ${c.def.name}`);
  }

  public step(dt: number, player: PlayerController): void {
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) this.comboStep = 0;
    }

    // Update floating damage numbers
    for (let i = this.floatingNumbers.length - 1; i >= 0; i--) {
      const f = this.floatingNumbers[i];
      f.y += dt * 1.1;
      f.ttl -= dt;
      if (f.ttl <= 0) this.floatingNumbers.splice(i, 1);
    }

    // Update projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.ttl -= dt;
      p.vel.y -= p.gravity * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;
      p.mesh.position.set(p.pos.x, p.pos.y, p.pos.z);

      const isAuth = this.isAuthorityFn();
      let hitSomething = false;
      for (const c of [...this.creatures.creatures.values()]) {
        const radius = (p.isFireball ? 3.2 : 0.9) + c.def.scale * 0.5;
        if (Math.hypot(c.pos.x - p.pos.x, c.pos.z - p.pos.z) <= radius && Math.abs(c.pos.y + 1 - p.pos.y) <= 2.2) {
          const { finalDamage } = computeTypedDamage(
            p.damage,
            p.damageType,
            0,
            c.def.weaknesses,
            c.def.resistances,
            c.staggerTimer > 0
          );
          this.spawnDamageNumber(c.pos.x, c.pos.y + 1.8, c.pos.z, `${finalDamage}`, "#ffdd55");
          if (!isAuth && this.onNetworkEnemyDamage) {
            c.rig.playOneShot("Hit_Front");
            const vLen = Math.max(0.01, Math.hypot(p.vel.x, p.vel.z));
            this.onNetworkEnemyDamage(c.netId, {
              amount: finalDamage,
              damageType: p.damageType,
              stagger: finalDamage * 0.4,
              knockback: 3,
              dirX: p.vel.x / vLen,
              dirZ: p.vel.z / vLen,
              isRanged: true,
              isChop: false,
              isPickaxe: false,
              toolTier: 0,
              isCrit: false,
              sourceName: player.name,
            });
          } else {
            c.hp -= finalDamage;
            if (c.hp <= 0) {
              this.grantCreatureLoot(c, player);
              this.creatures.removeCreature(c.netId);
            }
          }
          hitSomething = true;
          if (!p.isFireball) break;
        }
      }

      if (this.bossSystem.activeBoss) {
        const b = this.bossSystem.activeBoss;
        if (Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z) <= b.def.scale + 1.2) {
          this.spawnDamageNumber(b.pos.x, b.pos.y + 2.4, b.pos.z, `${p.damage}`, "#ffd166");
          if (!isAuth && this.onNetworkEnemyDamage) {
            b.rig.playOneShot("Hit_Front");
            this.onNetworkEnemyDamage(b.netId, {
              amount: p.damage,
              damageType: p.damageType,
              stagger: p.damage * 0.4,
              knockback: 3,
              dirX: 0,
              dirZ: -1,
              isRanged: true,
              isChop: false,
              isPickaxe: false,
              toolTier: 0,
              isCrit: false,
              sourceName: player.name,
            });
          } else {
            const res = this.bossSystem.damageBoss(p.damage);
            if (res.killed && res.def) {
              player.inventory.addItem(res.def.unlockDrop, 1);
              player.inventory.addItem(res.def.trophyItem, 1);
            }
          }
          hitSomething = true;
        }
      }

      const [groundY] = this.streamer.sampler.sampleBiomeAndHeight(p.pos.x, p.pos.z);
      if (p.pos.y <= groundY || p.ttl <= 0 || hitSomething) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }
}
