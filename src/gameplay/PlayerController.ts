// Viking Player State, 3-Slot Food System, Comfort/Status Effects, Gravestone Death, Articulated Mesh & Ship Helm
import * as THREE from "three/webgpu";
import { ITEMS, SkillId, getGearGlbPath } from "../shared/gameData";
import { AnimatedCharacterRig } from "../engine/AssetLibrary";
import { StatsAndSkills } from "./StatsAndSkills";
import { InventoryAndCrafting, InventorySlot } from "./InventoryAndCrafting";
import { ActiveShipZdo, BuildingSystem } from "./BuildingSystem";
import { BUILD_PIECE_BY_TYPE_ID } from "../shared/gameData";

export interface ActiveFoodSlot {
  itemId: string;
  remainingSec: number;
  maxDurationSec: number;
}

export interface GravestoneZdo {
  zdoId: number;
  pos: { x: number; y: number; z: number };
  items: InventorySlot[];
  mesh: THREE.Mesh;
}

export interface StatusFlags {
  restedSec: number;
  comfortLevel: number;
  wetSec: number;
  cold: boolean;
  freezing: boolean;
  smoked: boolean;
  frostResistSec: number;
  corpseRunSec: number;
  pvpEnabled: boolean;
}

export class PlayerController {
  public name = "Viking";
  public hp = 25;
  public stamina = 100;
  public eitr = 0;
  public foods: ActiveFoodSlot[] = [];

  public status: StatusFlags = {
    restedSec: 0,
    comfortLevel: 0,
    wetSec: 0,
    cold: false,
    freezing: false,
    smoked: false,
    frostResistSec: 0,
    corpseRunSec: 0,
    pvpEnabled: false,
  };

  public spawnPoint = { x: 0, y: 10.5, z: 4 };
  public yawRad = 0;
  public animTime = 0;
  public swingAnimTimer = 0;
  public dodgeTimer = 0;
  public iFramesTimer = 0;
  public blocking = false;
  public blockStartMs = 0;

  public activeShip: ActiveShipZdo | null = null;
  public shipLocalOffset = { x: 0, y: 0.9, z: 0 };

  public activeForsakenPowerIdx: number | null = null;
  public forsakenPowerActiveSec = 0;
  public forsakenPowerCooldownSec = 0;

  public gravestones: GravestoneZdo[] = [];
  private nextGravestoneId = 700000;
  private regenAccum = 0;
  private smokedDuration = 0;
  private freezeDamageAccum = 0;

  // Articulated stylized Viking visual rig (real viking.glb + procedural fallback)
  public meshGroup = new THREE.Group();
  public glbRig!: AnimatedCharacterRig;
  private fallbackGroup = new THREE.Group();
  private rightArmPivot = new THREE.Group();
  private leftArmPivot = new THREE.Group();
  private leftLegPivot = new THREE.Group();
  private rightLegPivot = new THREE.Group();
  private weaponMesh: THREE.Mesh;
  private shieldMesh: THREE.Mesh;
  private capeMesh: THREE.Mesh;
  private bubbleMesh: THREE.Mesh;
  public torchLight: THREE.PointLight;
  private nockedArrowGroup: THREE.Group;
  private nockedTipMat: THREE.MeshStandardMaterial;
  private nockedArrowLight: THREE.PointLight;
  public magicShieldHp = 0;
  private lastEquipSig = "";

  public onDeath: ((gravestone: GravestoneZdo) => void) | null = null;
  public onToast: ((msg: string) => void) | null = null;

  constructor(
    private scene: THREE.Scene,
    public stats: StatsAndSkills,
    public inventory: InventoryAndCrafting
  ) {
    // Build stylized low-poly Viking
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.85 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe3b896, roughness: 0.8 });
    const helmMat = new THREE.MeshStandardMaterial({ color: 0x767c85, metalness: 0.6, roughness: 0.4 });
    const capeMat = new THREE.MeshStandardMaterial({ color: 0x7a2320, roughness: 0.9 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.78, 0.36), bodyMat);
    torso.position.y = 1.08;
    torso.castShadow = true;
    this.fallbackGroup.add(torso);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 0.38), skinMat);
    head.position.y = 1.68;
    head.castShadow = true;
    this.fallbackGroup.add(head);

    const helm = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.2, 8), helmMat);
    helm.position.y = 1.84;
    this.fallbackGroup.add(helm);

    // Viking helmet horns & Norse beard
    const hornGeo = new THREE.ConeGeometry(0.06, 0.28, 5);
    const leftHorn = new THREE.Mesh(hornGeo, new THREE.MeshStandardMaterial({ color: 0xe6dec8 }));
    leftHorn.position.set(-0.26, 1.94, 0);
    leftHorn.rotation.z = 0.65;
    this.fallbackGroup.add(leftHorn);
    const rightHorn = new THREE.Mesh(hornGeo, new THREE.MeshStandardMaterial({ color: 0xe6dec8 }));
    rightHorn.position.set(0.26, 1.94, 0);
    rightHorn.rotation.z = -0.65;
    this.fallbackGroup.add(rightHorn);
    const beard = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.28, 4),
      new THREE.MeshStandardMaterial({ color: 0x99532b, roughness: 0.9 })
    );
    beard.position.set(0, 1.48, -0.18);
    beard.rotation.x = Math.PI;
    this.fallbackGroup.add(beard);

    this.capeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.85, 0.08), capeMat);
    this.capeMesh.position.set(0, 1.02, 0.22);
    this.fallbackGroup.add(this.capeMesh);

    const legGeo = new THREE.BoxGeometry(0.22, 0.68, 0.24);
    const leftLeg = new THREE.Mesh(legGeo, bodyMat);
    leftLeg.position.y = -0.34;
    this.leftLegPivot.position.set(-0.16, 0.7, 0);
    this.leftLegPivot.add(leftLeg);
    this.fallbackGroup.add(this.leftLegPivot);

    const rightLeg = new THREE.Mesh(legGeo, bodyMat);
    rightLeg.position.y = -0.34;
    this.rightLegPivot.position.set(0.16, 0.7, 0);
    this.rightLegPivot.add(rightLeg);
    this.fallbackGroup.add(this.rightLegPivot);

    const armGeo = new THREE.BoxGeometry(0.18, 0.6, 0.18);
    const leftArm = new THREE.Mesh(armGeo, skinMat);
    leftArm.position.y = -0.25;
    this.leftArmPivot.position.set(-0.42, 1.4, 0);
    this.leftArmPivot.add(leftArm);
    this.fallbackGroup.add(this.leftArmPivot);

    const rightArm = new THREE.Mesh(armGeo, skinMat);
    rightArm.position.y = -0.25;
    this.rightArmPivot.position.set(0.42, 1.4, 0);
    this.rightArmPivot.add(rightArm);
    this.fallbackGroup.add(this.rightArmPivot);

    this.weaponMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.85, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x9aa2ad, metalness: 0.5, roughness: 0.45 })
    );
    this.weaponMesh.position.set(0, -0.5, -0.28);
    this.weaponMesh.rotation.x = -Math.PI * 0.35;
    this.rightArmPivot.add(this.weaponMesh);

    this.shieldMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 0.06, 10),
      new THREE.MeshStandardMaterial({ color: 0x8f5b2c, roughness: 0.8 })
    );
    this.shieldMesh.rotation.x = Math.PI / 2;
    this.shieldMesh.position.set(-0.14, -0.28, -0.22);
    this.leftArmPivot.add(this.shieldMesh);

    this.meshGroup.add(this.fallbackGroup);
    this.glbRig = new AnimatedCharacterRig("./assets/models/characters/viking.glb", this.fallbackGroup);
    this.meshGroup.add(this.glbRig.root);

    this.bubbleMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0xb659ff,
        transparent: true,
        opacity: 0.28,
        wireframe: true,
      })
    );
    this.bubbleMesh.position.y = 1.05;
    this.bubbleMesh.visible = false;
    this.meshGroup.add(this.bubbleMesh);

    // Warm handheld Torch light illuminating darkness around the Viking when Torch is equipped
    this.torchLight = new THREE.PointLight(0xff9638, 0, 18);
    this.torchLight.position.set(0.32, 1.55, -0.45);
    this.torchLight.visible = false;
    this.meshGroup.add(this.torchLight);

    // Nocked glowing arrow visual during Bow Draw (matches Godot player_controller.gd _update_nocked_arrow)
    this.nockedArrowGroup = new THREE.Group();
    this.nockedArrowGroup.visible = false;
    const nShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.92, 6),
      new THREE.MeshStandardMaterial({ color: 0x946638, roughness: 0.85 })
    );
    nShaft.rotation.x = Math.PI / 2;
    this.nockedArrowGroup.add(nShaft);
    this.nockedTipMat = new THREE.MeshStandardMaterial({
      color: 0xf2e0a6,
      emissive: 0xffc757,
      emissiveIntensity: 0.8,
      roughness: 0.3,
    });
    const nTip = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.19, 4), this.nockedTipMat);
    nTip.position.set(0, 0, -0.52);
    nTip.rotation.x = -Math.PI / 2;
    this.nockedArrowGroup.add(nTip);
    this.nockedArrowLight = new THREE.PointLight(0xffc454, 2.2, 6);
    this.nockedArrowLight.position.set(0, 0, -0.52);
    this.nockedArrowGroup.add(this.nockedArrowLight);
    this.nockedArrowGroup.position.set(0.16, 1.48, -0.42);
    this.meshGroup.add(this.nockedArrowGroup);

    this.scene.add(this.meshGroup);
  }

  public eatFood(itemId: string): { ok: boolean; reason?: string } {
    const def = ITEMS[itemId];
    if (!def) return { ok: false, reason: "Unknown item" };
    if (def.category === "mead") {
      if (!this.inventory.removeItem(itemId, 1)) return { ok: false, reason: "None left" };
      if (def.meadEffect === "frost_resist") {
        this.status.frostResistSec = 600;
        this.onToast?.("Frost Resistance Mead active (10m)");
      } else if (def.meadEffect === "healing") {
        this.hp = Math.min(this.stats.getStat("maxHp"), this.hp + 50);
        this.onToast?.("+50 HP from Healing Mead");
      }
      return { ok: true };
    }

    if (!def.food) return { ok: false, reason: "Not edible" };

    // Valheim 3-slot non-duplicate food rule
    if (this.foods.some((f) => f.itemId === itemId)) {
      return { ok: false, reason: `Already ate ${def.name}` };
    }
    if (this.foods.length >= 3) {
      // Allow replacing weakest/most expired slot only if < 50% remaining
      const replaceableIdx = this.foods.findIndex(
        (f) => f.remainingSec < f.maxDurationSec * 0.5
      );
      if (replaceableIdx === -1) {
        return { ok: false, reason: "Full (3 foods active)" };
      }
      this.foods.splice(replaceableIdx, 1);
    }

    if (!this.inventory.removeItem(itemId, 1)) {
      return { ok: false, reason: "None in inventory" };
    }

    this.foods.push({
      itemId,
      remainingSec: def.food.durationSec,
      maxDurationSec: def.food.durationSec,
    });
    this.syncFoodModifiers();
    this.onToast?.(`Ate ${def.name}`);
    return { ok: true };
  }

  public syncFoodModifiers(): void {
    const mods: Array<{ stat: "maxHp" | "maxStamina" | "maxEitr"; kind: "flat"; value: number }> = [];
    for (const f of this.foods) {
      const def = ITEMS[f.itemId];
      if (!def?.food) continue;
      // Decay below 50% duration (README §3.1)
      const halfDur = f.maxDurationSec * 0.5;
      const decayMult = f.remainingSec >= halfDur ? 1.0 : Math.max(0.1, f.remainingSec / halfDur);
      if (def.food.hpBonus > 0) {
        mods.push({ stat: "maxHp", kind: "flat", value: Math.round(def.food.hpBonus * decayMult) });
      }
      if (def.food.staminaBonus > 0) {
        mods.push({
          stat: "maxStamina",
          kind: "flat",
          value: Math.round(def.food.staminaBonus * decayMult),
        });
      }
      if (def.food.eitrBonus > 0) {
        mods.push({
          stat: "maxEitr",
          kind: "flat",
          value: Math.round(def.food.eitrBonus * decayMult),
        });
      }
    }
    this.stats.replaceSourceModifiers("food", mods);
    // Clamp current pools without free-heal exploit (rpg Gotcha #2)
    this.hp = Math.min(this.hp, this.stats.getStat("maxHp"));
    this.stamina = Math.min(this.stamina, this.stats.getStat("maxStamina"));
    this.eitr = Math.min(this.eitr, this.stats.getStat("maxEitr"));
  }

  public syncStatusAndPowerModifiers(): void {
    const mods: Array<{
      stat: "hpRegenMult" | "staminaRegenMult" | "eitrRegenMult" | "sprintJumpCostMult" | "moveSpeedMult" | "carryWeight" | "meleeDamageMult" | "chopDamageMult";
      kind: "flat" | "pct";
      value: number;
    }> = [];

    if (this.status.restedSec > 0) {
      mods.push({ stat: "hpRegenMult", kind: "pct", value: 0.5 });
      mods.push({ stat: "staminaRegenMult", kind: "pct", value: 1.0 });
      mods.push({ stat: "eitrRegenMult", kind: "pct", value: 1.0 });
    }
    if (this.status.wetSec > 0) {
      mods.push({ stat: "hpRegenMult", kind: "pct", value: -0.25 });
      mods.push({ stat: "staminaRegenMult", kind: "pct", value: -0.15 });
    }
    if (this.status.cold || this.status.freezing) {
      mods.push({ stat: "hpRegenMult", kind: "pct", value: -0.5 });
      mods.push({ stat: "staminaRegenMult", kind: "pct", value: -0.25 });
    }
    if (this.status.corpseRunSec > 0) {
      mods.push({ stat: "carryWeight", kind: "flat", value: 150 });
      mods.push({ stat: "sprintJumpCostMult", kind: "pct", value: -0.75 });
    }
    if (this.forsakenPowerActiveSec > 0 && this.activeForsakenPowerIdx !== null) {
      switch (this.activeForsakenPowerIdx) {
        case 0: // Eikthyr
          mods.push({ stat: "sprintJumpCostMult", kind: "pct", value: -0.6 });
          break;
        case 1: // Elder
          mods.push({ stat: "chopDamageMult", kind: "pct", value: 0.6 });
          break;
        case 5: // Queen
          mods.push({ stat: "eitrRegenMult", kind: "pct", value: 1.0 });
          break;
        case 6: // Fader
          mods.push({ stat: "carryWeight", kind: "flat", value: 300 });
          mods.push({ stat: "moveSpeedMult", kind: "pct", value: 0.1 });
          break;
        case 7: // Frost Sovereign
          mods.push({ stat: "meleeDamageMult", kind: "pct", value: 0.25 });
          break;
      }
    }
    this.stats.replaceSourceModifiers("status", mods);
  }

  public activateForsakenPower(): boolean {
    if (this.activeForsakenPowerIdx === null) {
      this.onToast?.("No Forsaken Power hung & equipped at Sacrificial Stones");
      return false;
    }
    if (this.forsakenPowerCooldownSec > 0) {
      this.onToast?.(`Forsaken Power cooling down (${Math.ceil(this.forsakenPowerCooldownSec)}s)`);
      return false;
    }
    this.forsakenPowerActiveSec = 300; // 5 minutes
    this.forsakenPowerCooldownSec = 1200; // 20 minutes
    this.syncStatusAndPowerModifiers();
    this.onToast?.("Forsaken Power activated!");
    return true;
  }

  public stepSurvival(
    dt: number,
    pos: { x: number; y: number; z: number },
    exerting: boolean,
    inWater: boolean,
    raining: boolean,
    isNight: boolean,
    inFreezingBiome: boolean,
    inSmoke: boolean,
    buildingSystem: BuildingSystem
  ): { died: boolean } {
    // 1. Tick food timers
    let foodChanged = false;
    for (let i = this.foods.length - 1; i >= 0; i--) {
      this.foods[i].remainingSec -= dt;
      if (this.foods[i].remainingSec <= 0) {
        this.foods.splice(i, 1);
        foodChanged = true;
      }
    }
    if (foodChanged) this.syncFoodModifiers();

    // Periodic food modifier refresh (for <50% decay curve)
    this.regenAccum += dt;
    if (this.regenAccum >= 1.0) {
      this.regenAccum -= 1.0;
      if (this.foods.length > 0) this.syncFoodModifiers();

      // Food HP/sec regen
      let hpTick = 0.25; // tiny base regen
      for (const f of this.foods) {
        const def = ITEMS[f.itemId];
        if (def?.food) hpTick += def.food.hpRegen;
      }
      hpTick *= this.stats.getStat("hpRegenMult");
      const maxHp = this.stats.getStat("maxHp");
      if (this.hp < maxHp) {
        this.hp = Math.min(maxHp, this.hp + hpTick);
      }
    }

    // 2. Stamina & Eitr regeneration (18/s base matches Godot)
    const maxStam = this.stats.getStat("maxStamina");
    if (!exerting && !this.blocking) {
      const stamRate = 18.0 * this.stats.getStat("staminaRegenMult");
      this.stamina = Math.min(maxStam, this.stamina + stamRate * dt);
    }

    const maxEitr = this.stats.getStat("maxEitr");
    if (maxEitr > 0) {
      const eitrRate = 6.0 * this.stats.getStat("eitrRegenMult");
      this.eitr = Math.min(maxEitr, this.eitr + eitrRate * dt);
    }

    // 3. Comfort & Shelter Rested check (holding a lit Torch also warms against Cold/Freezing)
    let nearLitFire = this.inventory.equippedWeaponId === "torch";
    let comfort = 1;
    let hasRoofCount = 0;
    for (const b of buildingSystem.buildings.values()) {
      const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
      if (!def) continue;
      const dist = Math.hypot(b.pos.x - pos.x, b.pos.y - pos.y, b.pos.z - pos.z);
      if (dist > 10) continue;
      if (def.isFire && b.fireLit && !b.fireSmothered) nearLitFire = true;
      if (def.comfortBonus) comfort += def.comfortBonus;
      if (def.id === "wood_roof" || def.id === "wood_floor") {
        if (b.pos.y > pos.y + 1.5 && dist < 5.0) hasRoofCount++;
      }
    }
    const sheltered = hasRoofCount > 0;
    if (nearLitFire && sheltered) {
      this.status.comfortLevel = comfort;
      this.status.restedSec = Math.max(this.status.restedSec, 480 + comfort * 60);
    } else if (this.status.restedSec > 0) {
      this.status.restedSec = Math.max(0, this.status.restedSec - dt);
    }

    // 4. Weather / Temperature / Smoke debuffs
    if (inWater || (raining && !sheltered)) {
      this.status.wetSec = 120;
    } else if (this.status.wetSec > 0) {
      this.status.wetSec = Math.max(0, this.status.wetSec - dt * (nearLitFire ? 6 : 1));
    }

    const hasFrostProtect =
      this.status.frostResistSec > 0 ||
      this.inventory.hasFrostResistGear() ||
      (this.forsakenPowerActiveSec > 0 && this.activeForsakenPowerIdx === 7);

    this.status.cold = isNight && !nearLitFire && !sheltered && !hasFrostProtect;
    this.status.freezing = inFreezingBiome && !nearLitFire && !hasFrostProtect;
    if (this.status.freezing) {
      this.freezeDamageAccum += dt;
      if (this.freezeDamageAccum >= 1.0) {
        this.freezeDamageAccum -= 1.0;
        this.hp = Math.max(0, this.hp - 4);
      }
    } else {
      this.freezeDamageAccum = 0;
    }

    // Smoke suffocation after >2s inside smoke
    if (inSmoke) {
      this.smokedDuration += dt;
      this.status.smoked = this.smokedDuration > 2.0;
      if (this.status.smoked) {
        this.hp = Math.max(0, this.hp - 2.0 * dt);
      }
    } else {
      this.smokedDuration = 0;
      this.status.smoked = false;
    }

    // Cooldowns
    this.status.frostResistSec = Math.max(0, this.status.frostResistSec - dt);
    this.status.corpseRunSec = Math.max(0, this.status.corpseRunSec - dt);
    this.stats.noSkillDrainSec = Math.max(0, this.stats.noSkillDrainSec - dt);
    this.forsakenPowerActiveSec = Math.max(0, this.forsakenPowerActiveSec - dt);
    this.forsakenPowerCooldownSec = Math.max(0, this.forsakenPowerCooldownSec - dt);
    this.dodgeTimer = Math.max(0, this.dodgeTimer - dt);
    this.iFramesTimer = Math.max(0, this.iFramesTimer - dt);
    this.swingAnimTimer = Math.max(0, this.swingAnimTimer - dt);

    this.syncStatusAndPowerModifiers();

    if (this.hp <= 0) {
      this.handleDeath(pos);
      return { died: true };
    }
    return { died: false };
  }

  public applyDamage(amount: number): number {
    if (this.iFramesTimer > 0) return 0; // Dodge roll i-frames
    let dmg = amount;
    if (this.magicShieldHp > 0) {
      const absorbed = Math.min(this.magicShieldHp, dmg);
      this.magicShieldHp -= absorbed;
      dmg -= absorbed;
    }
    this.hp = Math.max(0, this.hp - dmg);
    return dmg;
  }

  private handleDeath(deathPos: { x: number; y: number; z: number }): void {
    const dropped = this.inventory.drainAllToArray();
    const zdoId = this.nextGravestoneId++;
    const stone = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.95, 0.25),
      new THREE.MeshStandardMaterial({
        color: 0x5c6670,
        emissive: 0x4ca6ff,
        emissiveIntensity: 0.45,
      })
    );
    stone.position.set(deathPos.x, deathPos.y + 0.48, deathPos.z);
    stone.castShadow = true;
    this.scene.add(stone);

    const grave: GravestoneZdo = {
      zdoId,
      pos: { ...deathPos },
      items: dropped,
      mesh: stone,
    };
    this.gravestones.push(grave);
    this.stats.applyDeathSkillPenalty();
    this.foods = [];
    this.syncFoodModifiers();
    this.hp = 25;
    this.stamina = 100;
    this.eitr = 0;
    this.activeShip = null;
    this.onDeath?.(grave);
    this.onToast?.("You have died! Recover your Gravestone.");
  }

  public lootGravestone(zdoId: number): boolean {
    const idx = this.gravestones.findIndex((g) => g.zdoId === zdoId);
    if (idx === -1) return false;
    const g = this.gravestones[idx];
    for (const item of g.items) {
      this.inventory.addItem(item.itemId, item.qty);
    }
    this.scene.remove(g.mesh);
    this.gravestones.splice(idx, 1);
    this.status.corpseRunSec = 50;
    this.onToast?.("Recovered Gravestone! Corpse Run active.");
    return true;
  }

  public playActionAnim(clipName: string): void {
    this.glbRig?.playOneShot(clipName);
  }

  public syncEquipmentVisuals(): void {
    const wId = this.inventory.equippedWeaponId || "";
    const sId = this.inventory.equippedShieldId || "";
    const hId = this.inventory.equippedHeadId || "";
    const sig = `${wId}|${sId}|${hId}`;
    if (sig === this.lastEquipSig) return;
    this.lastEquipSig = sig;

    const wDef = wId ? ITEMS[wId] : null;
    if (wId === "torch") {
      void this.glbRig.equipSocket("rightHand", "__torch__");
      void this.glbRig.equipSocket("leftHand", getGearGlbPath(sId) || "");
    } else if (wDef?.weapon?.isBow) {
      void this.glbRig.equipSocket("rightHand", "");
      void this.glbRig.equipSocket("leftHand", getGearGlbPath(wId) || "");
    } else {
      void this.glbRig.equipSocket("rightHand", getGearGlbPath(wId) || "");
      void this.glbRig.equipSocket("leftHand", getGearGlbPath(sId) || "");
    }
    void this.glbRig.equipSocket("head", getGearGlbPath(hId) || "");
  }

  public updateNockedArrowVisual(active: boolean, charge01: number, aimPitch = 0): void {
    this.nockedArrowGroup.visible = active;
    if (!active) return;
    const c = Math.max(0, Math.min(1, charge01));
    // Pull back arrow smoothly as bow draws, brightening broadhead glow when >= 85% charged
    this.nockedArrowGroup.position.set(0.36, 1.52, -0.68 + c * 0.24);
    this.nockedArrowGroup.rotation.x = aimPitch;
    const charged = c >= 0.85;
    this.nockedTipMat.emissiveIntensity = 0.7 + c * (charged ? 2.6 : 1.4);
    this.nockedArrowLight.intensity = 1.4 + c * (charged ? 4.2 : 2.2);
  }

  public updateVisualRig(
    dt: number,
    pos: { x: number; y: number; z: number },
    speedHoriz: number,
    motionOpts: { swimming?: boolean; sprinting?: boolean; sneaking?: boolean; bowAiming?: boolean } = {}
  ): void {
    this.meshGroup.position.set(pos.x, pos.y, pos.z);
    this.meshGroup.rotation.y = this.yawRad;

    this.bubbleMesh.visible = this.magicShieldHp > 0;
    const holdingTorch = this.inventory.equippedWeaponId === "torch";
    this.torchLight.visible = holdingTorch;
    if (holdingTorch) {
      const t = performance.now() * 0.008;
      this.torchLight.intensity = 12.5 + Math.sin(t) * 1.6 + Math.sin(t * 2.3) * 0.8;
    }
    this.syncEquipmentVisuals();

    if (this.glbRig.loaded) {
      this.glbRig.update(dt, speedHoriz, {
        ...motionOpts,
        blocking: this.blocking,
      });
      return;
    }

    this.weaponMesh.visible = Boolean(this.inventory.equippedWeaponId);
    this.shieldMesh.visible = Boolean(this.inventory.equippedShieldId);
    this.capeMesh.visible = Boolean(this.inventory.equippedCapeId);

    if (speedHoriz > 0.3) {
      this.animTime += dt * Math.min(12, speedHoriz * 1.9);
      const legSwing = Math.sin(this.animTime) * 0.65;
      this.leftLegPivot.rotation.x = legSwing;
      this.rightLegPivot.rotation.x = -legSwing;
    } else {
      this.leftLegPivot.rotation.x *= 0.85;
      this.rightLegPivot.rotation.x *= 0.85;
    }

    if (this.swingAnimTimer > 0) {
      this.rightArmPivot.rotation.x = -Math.PI * 0.65 + (1 - this.swingAnimTimer / 0.25) * 1.7;
    } else {
      this.rightArmPivot.rotation.x = speedHoriz > 0.3 ? Math.sin(this.animTime) * 0.45 : 0;
    }

    this.leftArmPivot.rotation.x = this.blocking ? -1.1 : speedHoriz > 0.3 ? -Math.sin(this.animTime) * 0.45 : 0;
  }
}
