// Game Master (GM) Testing & Debug Arena (120m x 120m flat grid — matches Godot scenes/debug/gm_test_map.gd)
import * as THREE from "three/webgpu";
import type * as RAPIER_TYPES from "@dimforge/rapier3d-compat";
import type { RapierModule } from "../physics/rapier";
import { GROUP_TERRAIN, packCollisionGroups } from "../physics/PhysicsWorld";
import { AnimatedCharacterRig } from "../engine/AssetLibrary";
import { BuildingSystem } from "../gameplay/BuildingSystem";
import { BUILD_PIECE_BY_ID } from "../shared/gameData";

export interface GmInteractPad {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  prompt: string;
  onInteract: () => void;
}

export interface GmArenaHostHooks {
  onGrantItems: (title: string, items: Array<[string, number]>) => void;
  onTeleport: (x: number, y: number, z: number) => void;
  onSpawnEnemy: (creatureId: string, stars: 0 | 1 | 2, x: number, y: number, z: number) => void;
  onSpawnBoss: (bossId: string, x: number, y: number, z: number) => void;
  onSpawnShip: (kind: "raft" | "karve" | "longship", x: number, y: number, z: number) => void;
  onDamagePlayer: (amount: number) => void;
  onApplyClimateEffect: (effect: "rested" | "wet" | "freezing" | "cold" | "burning") => void;
  onSkipTime: (seconds: number) => void;
  onToast: (msg: string) => void;
}

export class GmTestArena {
  public group = new THREE.Group();
  public pads: GmInteractPad[] = [];
  private floorBody: RAPIER_TYPES.RigidBody | null = null;
  private showcaseRigs: AnimatedCharacterRig[] = [];
  private rigAnimIdx = 0;
  private rigUseGltf = true;
  private zoneBRoof: THREE.Group | null = null;
  private zoneBUpgrades: THREE.Group | null = null;

  constructor(
    private R: RapierModule,
    private world: RAPIER_TYPES.World,
    private scene: THREE.Scene,
    private building: BuildingSystem,
    private hooks: GmArenaHostHooks
  ) {
    this.group.name = "GmTestArena";
    this.scene.add(this.group);
    this.buildFloor();
    this.buildZoneASupplyHub();
    this.buildZoneBStations();
    this.buildZoneCProcessors();
    this.buildZoneDArchitecture();
    this.buildZoneECombatArena();
    this.buildZoneFWaterAndBiomes();
    this.buildZoneGRigGallery();
  }

  private buildFloor(): void {
    // 120m x 120m high-contrast flat grid texture
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#3f464a";
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = "#596369";
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 252);
    ctx.strokeStyle = "#4b5358";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(128, 0); ctx.lineTo(128, 256);
    ctx.moveTo(0, 128); ctx.lineTo(256, 128);
    ctx.stroke();

    const gridTex = new THREE.CanvasTexture(canvas);
    gridTex.wrapS = THREE.RepeatWrapping;
    gridTex.wrapT = THREE.RepeatWrapping;
    gridTex.repeat.set(60, 60);
    gridTex.colorSpace = THREE.SRGBColorSpace;

    const floorMesh = new THREE.Mesh(
      new THREE.BoxGeometry(120, 1, 120),
      new THREE.MeshStandardMaterial({ map: gridTex, roughness: 0.92 })
    );
    floorMesh.position.set(0, -0.5, 0);
    floorMesh.receiveShadow = true;
    this.group.add(floorMesh);

    const bodyDesc = this.R.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0);
    this.floorBody = this.world.createRigidBody(bodyDesc);
    const colDesc = this.R.ColliderDesc.cuboid(60, 0.5, 60).setCollisionGroups(
      packCollisionGroups(GROUP_TERRAIN, 0xffff)
    );
    this.world.createCollider(colDesc, this.floorBody);
  }

  private addSign(x: number, y: number, z: number, text: string): void {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "rgba(16, 14, 12, 0.85)";
    ctx.fillRect(4, 12, 504, 72);
    ctx.strokeStyle = "#d9a94e";
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 12, 504, 72);
    ctx.fillStyle = "#fce488";
    ctx.font = "bold 24px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 256, 48);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    sp.position.set(x, y, z);
    sp.scale.set(6.5, 1.25, 1);
    this.group.add(sp);
  }

  private addPad(
    id: string,
    x: number,
    y: number,
    z: number,
    size: [number, number, number],
    colorHex: number,
    prompt: string,
    onInteract: () => void
  ): void {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(size[0], size[1], size[2]),
      new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.72 })
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    this.pads.push({
      id,
      x,
      y,
      z,
      radius: Math.max(size[0], size[2]) * 0.7 + 1.5,
      prompt,
      onInteract,
    });
  }

  private placeBuild(pieceId: string, x: number, y: number, z: number, rotStep = 0): void {
    const def = BUILD_PIECE_BY_ID.get(pieceId);
    if (!def) return;
    this.building.placePiece(def.pieceTypeId, { x, y: y + def.size[1] * 0.5, z }, rotStep);
  }

  private buildZoneASupplyHub(): void {
    this.addSign(0, 3.6, -5.0, "ZONE A — SPAWN & SUPPLY HUB");
    const chests: Array<{ title: string; col: number; items: Array<[string, number]> }> = [
      { title: "Wood / Stone / Cores", col: 0x946b3d, items: [["wood", 50], ["core_wood", 50], ["fine_wood", 50], ["stone", 50], ["flint", 30], ["coal", 50], ["surtling_core", 10], ["resin", 30]] },
      { title: "Bronze & Iron", col: 0xc28f42, items: [["copper_ore", 20], ["tin_ore", 20], ["bronze", 30], ["scrap_iron", 20], ["iron", 30], ["bronze_pickaxe", 1], ["bronze_axe", 1], ["iron_mace", 1]] },
      { title: "Silver / Black Metal", col: 0x94a8b8, items: [["silver_ore", 20], ["silver", 30], ["black_metal_scrap", 20], ["black_metal", 30], ["flametal_ore", 20], ["flax", 30], ["barley", 30], ["wolf_fur_cape", 1]] },
      { title: "Mistlands / Eitr", col: 0x7557b8, items: [["refined_eitr", 30], ["black_marble", 50], ["yggdrasil_wood", 50], ["wisplight", 1], ["staff_of_embers", 1], ["staff_of_protection", 1], ["seeker_aspic", 10], ["lox_meat_pie", 10]] },
      { title: "Foods & Meads", col: 0xb84d42, items: [["raw_meat", 10], ["raspberry", 20], ["blueberry", 20], ["cooked_boar_meat", 10], ["honey", 20], ["poison_resist_mead", 5], ["frost_mead", 5], ["healing_mead", 5]] },
      { title: "Boss Trophies & Keys", col: 0xe0bd3d, items: [["deer_trophy", 4], ["hard_antler", 2], ["ancient_seed", 4], ["swamp_key", 2], ["withered_bone", 10], ["wishbone", 1], ["dragon_tear", 4], ["antler_pickaxe", 1]] },
    ];
    chests.forEach((c, i) => {
      const px = -7.5 + i * 3.0;
      this.addPad(`supply_${i}`, px, 0.45, -3.5, [1.2, 0.9, 0.9], c.col, `[E] Supply: ${c.title}`, () => {
        this.hooks.onGrantItems(c.title, c.items);
      });
    });

    const tps: Array<{ lbl: string; pos: [number, number, number] }> = [
      { lbl: "Zone B (Stations)", pos: [20, 1.1, -10] },
      { lbl: "Zone C (Processors)", pos: [-20, 1.1, -10] },
      { lbl: "Zone D (Doors/Arch)", pos: [25, 1.1, 16] },
      { lbl: "Zone E (Combat/Dummy)", pos: [-25, 1.1, 16] },
      { lbl: "Zone F (Water/Biomes)", pos: [0, 1.1, 38] },
      { lbl: "Zone G (GLTF Rigs)", pos: [0, 1.1, -38] },
    ];
    tps.forEach((tp, i) => {
      this.addPad(`tp_${i}`, -7.5 + i * 3.0, 0.25, -7.0, [1.4, 0.5, 1.4], 0x3d94eb, `[E] TP -> ${tp.lbl}`, () => {
        this.hooks.onTeleport(tp.pos[0], tp.pos[1], tp.pos[2]);
      });
    });
  }

  private buildZoneBStations(): void {
    const bx = 20;
    const bz = -15;
    this.addSign(bx, 4.4, bz - 3.5, "ZONE B — CRAFTING STATIONS & LEVERS");
    const ids = ["workbench", "forge", "stonecutter", "black_forge", "cauldron", "artisan_table", "cooking_station"];
    ids.forEach((sid, i) => {
      const sx = bx - 9.0 + i * 3.0;
      if (sid === "cauldron" || sid === "cooking_station") {
        this.placeBuild("campfire", sx, 0, bz);
      }
      this.placeBuild(sid, sx, sid === "cauldron" ? 0.55 : 0, bz);
    });

    // Toggleable Roof over Zone B
    this.zoneBRoof = new THREE.Group();
    const roofMesh = new THREE.Mesh(
      new THREE.BoxGeometry(22, 0.35, 6),
      new THREE.MeshStandardMaterial({ color: 0x8c6138, roughness: 0.88 })
    );
    roofMesh.position.set(bx, 3.4, bz);
    this.zoneBRoof.add(roofMesh);
    this.group.add(this.zoneBRoof);

    // Toggleable Upgrade Props
    this.zoneBUpgrades = new THREE.Group();
    this.zoneBUpgrades.visible = false;
    this.group.add(this.zoneBUpgrades);

    this.addPad("zb_roof", bx - 3, 0.6, bz + 3.6, [0.9, 1.2, 0.9], 0xad7a38, "[E] Toggle Zone B Roof", () => {
      if (this.zoneBRoof) {
        this.zoneBRoof.visible = !this.zoneBRoof.visible;
        this.hooks.onToast(`Zone B Roof: ${this.zoneBRoof.visible ? "ON" : "OFF"}`);
      }
    });
    this.addPad("zb_upg", bx + 3, 0.6, bz + 3.6, [0.9, 1.2, 0.9], 0x52b8eb, "[E] Place Station Upgrades", () => {
      for (const [uid, ox] of [["chopping_block", -9], ["tanning_rack", -6], ["forge_cooler", -3], ["smiths_anvil", 0], ["spice_rack", 3]] as const) {
        this.placeBuild(uid, bx + ox, 0, bz - 2.2);
      }
      this.hooks.onToast("Spawned Crafting Station Upgrades!");
    });
  }

  private buildZoneCProcessors(): void {
    const bx = -20;
    const bz = -15;
    this.addSign(bx, 5.0, bz - 3.5, "ZONE C — PROCESSORS & TIME SKIP");
    const procs = ["charcoal_kiln", "smelter", "blast_furnace", "spinning_wheel", "windmill"];
    procs.forEach((pid, i) => {
      this.placeBuild(pid, bx - 8 + i * 4, 0, bz);
    });
    for (const [label, sec, ox] of [["+60s", 60, -4], ["+5m", 300, 0], ["+15m", 900, 4]] as const) {
      this.addPad(`zc_skip_${sec}`, bx + ox, 0.6, bz + 4.0, [0.9, 1.2, 0.9], 0xe0b84d, `[E] Skip Time ${label}`, () => {
        this.hooks.onSkipTime(sec);
      });
    }
  }

  private buildZoneDArchitecture(): void {
    const bx = 25;
    const bz = 20;
    this.addSign(bx, 5.2, bz - 4.0, "ZONE D — DOORS, WINDOWS & BED");
    for (let ix = 0; ix < 3; ix++) {
      this.placeBuild("wood_floor", bx - 2 + ix * 2, 2.8, bz);
    }
    const showcase = ["wood_door", "iron_gate", "darkwood_gate", "wood_window", "glass_window", "stone_arch_window"];
    showcase.forEach((sid, i) => {
      this.placeBuild(sid, bx - 6.2 + i * 2.5, 0, bz + 4.5);
    });
    this.placeBuild("bed", bx + 6.0, 0, bz);
  }

  private buildZoneECombatArena(): void {
    const bx = -25;
    const bz = 20;
    this.addSign(bx, 4.4, bz - 4.0, "ZONE E — COMBAT, DPS DUMMY & SPAWNERS");
    this.addPad("ze_dummy", bx, 0.5, bz - 1.5, [1.4, 1.0, 1.4], 0xc29e4d, "[E] Spawn 2★ Greydwarf Target", () => {
      this.hooks.onSpawnEnemy("greydwarf", 2, bx, 0.2, bz + 1.0);
    });
    this.addPad("ze_dmg", bx - 5, 0.2, bz, [2.2, 0.4, 2.2], 0xe03833, "[E] Damage Pad (-25 HP)", () => {
      this.hooks.onDamagePlayer(25);
    });

    const spawners = ["greydwarf", "skeleton", "draugr", "wolf", "fuling", "eikthyr"];
    spawners.forEach((eid, i) => {
      const px = bx - 6.25 + i * 2.5;
      this.addPad(`ze_sp_${eid}`, px, 0.5, bz + 5.0, [1.1, 1.0, 1.1], 0xb3525c, `[E] Spawn ${eid}`, () => {
        if (eid === "eikthyr") {
          this.hooks.onSpawnBoss("eikthyr", bx, 0.2, bz + 1.0);
        } else {
          this.hooks.onSpawnEnemy(eid, 1, bx, 0.2, bz + 1.0);
        }
      });
    });
  }

  private buildZoneFWaterAndBiomes(): void {
    const bx = 0;
    const bz = 45;
    this.addSign(bx, 4.0, bz - 7.0, "ZONE F — WATER, BOATS & CLIMATE PADS");
    const water = new THREE.Mesh(
      new THREE.BoxGeometry(24, 0.2, 12),
      new THREE.MeshStandardMaterial({ color: 0x2470b8, transparent: true, opacity: 0.78, roughness: 0.2 })
    );
    water.position.set(bx, 0.05, bz + 5.0);
    this.group.add(water);

    for (const [kind, ox] of [["raft", -5], ["karve", 0], ["longship", 5]] as const) {
      this.addPad(`zf_ship_${kind}`, bx + ox, 0.5, bz - 2.5, [1.3, 1.0, 1.3], 0x3d8fcc, `[E] Spawn ${kind}`, () => {
        this.hooks.onSpawnShip(kind, bx + ox, 0.4, bz + 5.0);
      });
    }

    const climates: Array<{ name: string; col: number; fx: "rested" | "wet" | "freezing" | "cold" | "burning" }> = [
      { name: "Meadows (Rested)", col: 0x52ad47, fx: "rested" },
      { name: "Swamp (Wet)", col: 0x3d6b5c, fx: "wet" },
      { name: "Mountain (Freezing)", col: 0xc2e0fa, fx: "freezing" },
      { name: "Plains (Cold)", col: 0xd6b857, fx: "cold" },
      { name: "Ashlands (Burning)", col: 0xe04724, fx: "burning" },
    ];
    climates.forEach((c, i) => {
      this.addPad(`zf_cli_${c.fx}`, bx - 8 + i * 4, 0.15, bz - 5.2, [2.2, 0.3, 2.2], c.col, `[E] Apply ${c.name}`, () => {
        this.hooks.onApplyClimateEffect(c.fx);
      });
    });
  }

  private buildZoneGRigGallery(): void {
    const bx = 0;
    const bz = -45;
    this.addSign(bx, 5.0, bz - 6.0, "ZONE G — GLTF RIG & ANIMATION GALLERY");
    const rigDefs: Array<{ name: string; url: string; tint?: number }> = [
      { name: "Viking", url: "./assets/models/characters/viking.glb" },
      { name: "Skeleton", url: "./assets/models/creatures/skeleton_minion.glb", tint: 0x8cebff },
      { name: "Boar", url: "./assets/models/creatures/boar.glb" },
      { name: "Wolf", url: "./assets/models/creatures/wolf.glb" },
      { name: "Lox", url: "./assets/models/creatures/lox.glb" },
    ];
    rigDefs.forEach((rd, i) => {
      const px = bx - 6 + i * 3.0;
      const fallback = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.7, 1.2, 0.7),
        new THREE.MeshStandardMaterial({ color: 0xb39980 })
      );
      box.position.y = 0.6;
      fallback.add(box);
      const holder = new THREE.Group();
      holder.position.set(px, 0, bz - 2.0);
      holder.add(fallback);
      const rig = new AnimatedCharacterRig(rd.url, fallback, { tintHex: rd.tint, reuseHumanoidClips: true });
      holder.add(rig.root);
      this.group.add(holder);
      this.showcaseRigs.push(rig);
    });

    this.placeBuild("beehive", bx - 2, 0, bz + 3.0);
    this.placeBuild("beehive", bx + 2, 0, bz + 3.0);

    const animStates = ["Idle", "Run", "Attack_1", "Hit_Stagger", "Death"];
    this.addPad("zg_anim", bx - 2.0, 0.6, bz - 6.5, [1.1, 1.2, 1.1], 0x52c7eb, "[E] Cycle Rig Anim (Idle/Run/Attack/Hit/Death)", () => {
      this.rigAnimIdx = (this.rigAnimIdx + 1) % animStates.length;
      const st = animStates[this.rigAnimIdx];
      for (const r of this.showcaseRigs) {
        if (st === "Idle") r.playLocomotion("Idle", 0.12);
        else if (st === "Run") r.playLocomotion("Run", 0.12);
        else r.playOneShot(st);
      }
      this.hooks.onToast(`Rig Gallery Animation -> ${st}`);
    });
    this.addPad("zg_gltf", bx + 2.0, 0.6, bz - 6.5, [1.1, 1.2, 1.1], 0xe09e47, "[E] Toggle glTF vs Fallback", () => {
      this.rigUseGltf = !this.rigUseGltf;
      for (const r of this.showcaseRigs) r.setUseGltf(this.rigUseGltf);
      this.hooks.onToast(`Rig Mode -> ${this.rigUseGltf ? "glTF 2.0" : "Primitive Fallback"}`);
    });
  }

  public update(dt: number): void {
    const speed = this.rigAnimIdx === 1 ? 5.2 : 0;
    for (const r of this.showcaseRigs) {
      r.update(dt, speed);
    }
  }

  public findNearestPad(x: number, z: number): GmInteractPad | null {
    let best: GmInteractPad | null = null;
    let bestDist = Infinity;
    for (const pad of this.pads) {
      const d = Math.hypot(pad.x - x, pad.z - z);
      if (d <= pad.radius && d < bestDist) {
        bestDist = d;
        best = pad;
      }
    }
    return best;
  }

  public dispose(): void {
    for (const r of this.showcaseRigs) r.dispose();
    this.showcaseRigs = [];
    if (this.floorBody) {
      this.world.removeRigidBody(this.floorBody);
      this.floorBody = null;
    }
    this.scene.remove(this.group);
    this.pads = [];
  }
}
