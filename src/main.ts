// Valheim Web Edition — Main Entry & Simulation Orchestrator
import * as THREE from "three/webgpu";
import { GameRenderer } from "./engine/Renderer";
import { createGameTextureSet, GameTextureSet } from "./engine/TextureFactory";
import { AudioEngine } from "./engine/AudioEngine";
import { InputManager } from "./engine/InputManager";
import { CameraRig } from "./engine/CameraRig";
import { loadRapier, RapierModule } from "./physics/rapier";
import { PhysicsWorld } from "./physics/PhysicsWorld";
import { CharacterPhysics } from "./physics/CharacterPhysics";
import { SmokeSimulationManager } from "./physics/SmokeSimulation";
import { ZoneStreamer } from "./world/ZoneStreamer";
import { TerrainEditor } from "./world/TerrainEditor";
import { MenuBackdrop } from "./world/MenuBackdrop";
import { GmTestArena } from "./world/GmTestArena";
import { StatsAndSkills } from "./gameplay/StatsAndSkills";
import { ChestContainerState, InventoryAndCrafting } from "./gameplay/InventoryAndCrafting";
import { BuildingSystem } from "./gameplay/BuildingSystem";
import { PlayerController } from "./gameplay/PlayerController";
import { CreatureManager } from "./gameplay/CreatureAI";
import { BossSystem } from "./gameplay/BossSystem";
import { CombatSystem } from "./gameplay/CombatSystem";
import { NetworkManager, GodotEnemySnapshot, GodotShipSnapshot } from "./net/NetworkManager";
import {
  PERSISTENT_POSTURE_MASK,
  PlayerActionId,
  PlayerStateFlag,
  VisualBuffFlag,
  gdFloat,
  gdInt,
} from "./net/GodotRpcCodec";
import { AnimatedCharacterRig } from "./engine/AssetLibrary";
import { SAGA_TASKS, SagaTaskTracker } from "./shared/progressionTasks";
import {
  FullVWebBundle,
  MapPin,
  ProfileSaveData,
  SaveManager,
  SAVE_VERSION,
  WorldDeltaSaveData,
} from "./persistence/SaveManager";
import { ActiveModal, HudAndMenus, RemotePlayerHudInfo } from "./ui/HudAndMenus";
import {
  BUILD_PIECE_BY_ID,
  BUILD_PIECE_BY_TYPE_ID,
  BiomeId,
  FORSAKEN_BOSSES,
  ITEMS,
  SkillId,
  findBossById,
  getGearGlbPath,
} from "./shared/gameData";
import { hashSeedString } from "./shared/prng";
import { sampleOceanHeight } from "./shared/oceanCpu";
import { ZONE_SIZE } from "./shared/terrainMath";

interface RemotePeerVisual {
  peerId: number;
  name: string;
  mesh: THREE.Group;
  rig: AnimatedCharacterRig;
  bubbleMesh: THREE.Mesh;
  targetPos: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yawRad: number;
  hp: number;
  maxHp: number;
  pvp: boolean;
  flags: number;
  onShipUid: string;
  shipLocalPos: THREE.Vector3;
  shipLocalYaw: number;
  lastEquipSig: string;
}

class ValheimGameApp {
  private canvas: HTMLCanvasElement;
  private uiRoot: HTMLElement;
  private gameRenderer: GameRenderer;
  private textures: GameTextureSet;
  private audio = new AudioEngine();
  private input: InputManager;
  private saveManager = new SaveManager();
  private network = new NetworkManager();

  private R!: RapierModule;
  private physicsWorld!: PhysicsWorld;
  private charPhysics!: CharacterPhysics;
  private cameraRig!: CameraRig;
  private smokeSim!: SmokeSimulationManager;
  private streamer!: ZoneStreamer;
  private terrainEditor!: TerrainEditor;
  private stats = new StatsAndSkills();
  private inventory = new InventoryAndCrafting();
  private player!: PlayerController;
  private building!: BuildingSystem;
  private creatures!: CreatureManager;
  private bossSystem!: BossSystem;
  private combat!: CombatSystem;
  private hud!: HudAndMenus;
  private saga = new SagaTaskTracker();
  private menuBackdrop: MenuBackdrop | null = null;
  private gmArena: GmTestArena | null = null;
  private isGmMap = false;
  private godMode = false;
  private noCost = false;
  private lastDeathPos: { x: number; z: number } | null = null;
  private comboStep = 0;

  private remotePeers = new Map<number, RemotePeerVisual>();
  private worldSeedStr = "MIDGARD";
  private worldSeedNum = 158892459;
  private worldTime = 600; // Crisp sunlit morning start (dayProgress = 0.33)
  private dayLengthSec = 1800; // 30-min real-time day (README §2)
  private stormIntensity = 0.25;
  private windAngleRad = 0.65;
  private exploredZones = new Set<string>();
  private mapPins: MapPin[] = [];
  private started = false;
  private sagaEvalAccum = 0;

  private smokeTickAccum = 0;
  private smokeHeadCheckAccum = 0;
  private footstepAccum = 0;
  private promptAccum = 0;
  private cachedPrompt: string | null = null;
  private playerSampleBuf: [number, BiomeId] = [8, BiomeId.Meadows];
  private inSmokeNow = false;
  private lastBuildPos: { x: number; y: number; z: number } | null = null;
  private firePositionsBuf: Array<{ x: number; z: number }> = [];
  private camDirTmp = new THREE.Vector3();
  private lastAutosaveSig = "";

  constructor() {
    this.canvas = document.getElementById("game-canvas") as HTMLCanvasElement;
    this.uiRoot = document.getElementById("ui-root") as HTMLElement;
    this.gameRenderer = new GameRenderer(this.canvas);
    this.textures = createGameTextureSet();
    this.input = new InputManager(this.canvas);
  }

  public async boot(): Promise<void> {
    await this.gameRenderer.init(1.5);
    this.R = await loadRapier();

    this.hud = new HudAndMenus(this.uiRoot, this.audio, {
      onStartSolo: async (name, seed, loadExisting) => {
        this.network.startSolo(seed, name);
        await this.enterWorld(name, seed, loadExisting);
      },
      onStartGmMap: async () => {
        await this.enterGmTestArena();
      },
      onHostOnline: async (name, seed, wsUrl, roomCode) => {
        const res = await this.network.hostOnlineRoom(seed, name, wsUrl, roomCode);
        await this.enterWorld(name, seed, false);
        return res.roomCode;
      },
      onJoinOnline: async (name, roomCode, wsUrl) => {
        const res = await this.network.joinOnlineRoom(roomCode, name, wsUrl);
        await this.enterWorld(name, res.roomCode || "MIDGARD", false);
      },
      onQuickCoop: async (name, seed, roomCode, wsUrl) => {
        const res = await this.network.joinOnlineRoom(roomCode, name, wsUrl, "join_or_host");
        await this.enterWorld(name, res.isHost ? seed : res.roomCode || "MIDGARD", false);
        return res.roomCode;
      },
      onExitToMenu: async () => {
        await this.exitToMainMenu();
      },
      onOpenGmConsole: () => {
        if (!this.started) return;
        this.hud.setModal("gm_console");
      },
      onExecuteGmCommand: (cmd) => this.executeGmCommand(cmd),
      onGetMapMetadata: () => ({
        worldSeed: this.worldSeedStr,
        altars: FORSAKEN_BOSSES.map((b) => {
          const loc = this.streamer.sampler.getBossAltarLocation(b.index);
          return {
            bossIndex: b.index,
            name: b.name,
            x: loc.x,
            z: loc.z,
            discovered: this.bossSystem.discoveredBossAltars.has(b.index),
          };
        }),
        bedsAndPortals: [...this.building.buildings.values()]
          .filter((b) => {
            const d = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
            return Boolean(d?.isBed || d?.isPortal);
          })
          .map((b) => ({ id: `b_${b.zdoId}`, x: b.pos.x, z: b.pos.z })),
        lastDeath: this.lastDeathPos,
      }),
      onGetSelectedBuildId: () => this.building?.selectedPiece?.id || "",
      onIsNoCost: () => this.noCost,
      onImportVWeb: async (file) => {
        const text = await file.text();
        const bundle = JSON.parse(text) as FullVWebBundle;
        await this.saveManager.saveBundle(bundle.world, bundle.profile);
        this.network.startSolo(bundle.world.worldSeed, bundle.profile.name);
        await this.enterWorld(bundle.profile.name, bundle.world.worldSeed, true);
      },
      onExportVWeb: () => {
        this.saveManager.exportVWebFile({
          version: SAVE_VERSION,
          world: this.captureWorldDelta(),
          profile: this.captureProfile(),
        });
      },
      onSaveNow: async () => {
        await this.saveManager.saveBundle(
          this.captureWorldDelta(),
          this.captureProfile()
        );
      },
      onCraft: (recipeId) => {
        const pos = this.charPhysics.currPos;
        const stations = this.building.getNearbyStations(pos.x, pos.y, pos.z);
        const chests = this.building.getNearbyChests(pos.x, pos.y, pos.z);
        const res = this.inventory.craftAtomic(recipeId, stations, chests);
        if (res.ok) {
          this.saga.recordEvent("item_crafted", recipeId);
          this.audio.playSfx("build", pos);
          this.hud.addToast(`Crafted ${recipeId.replace(/_/g, " ")}`);
        } else if (res.reason) {
          this.hud.addToast(res.reason);
        }
      },
      onSelectHotbar: (idx) => {
        this.inventory.selectHotbar(idx);
      },
      onClickBagSlot: (idx) => {
        const s = this.inventory.slots[idx];
        if (!s) return;
        const def = ITEMS[s.itemId];
        if (def?.food || def?.category === "mead") {
          this.player.eatFood(s.itemId);
        } else if (def?.weapon || def?.shield || def?.armor) {
          this.inventory.toggleEquipItem(s.itemId, this.stats);
        }
      },
      onSelectBuildPiece: (piece) => {
        this.building.selectedPiece = piece;
        this.hud.addToast(`Blueprint: ${piece.name}`);
      },
      onTogglePvP: () => {
        this.player.status.pvpEnabled = !this.player.status.pvpEnabled;
      },
      onActivateForsakenPower: () => {
        if (this.player.activateForsakenPower()) {
          this.audio.playSfx("boss", this.charPhysics.currPos);
          const b = this.player.activeForsakenPowerIdx !== null ? FORSAKEN_BOSSES[this.player.activeForsakenPowerIdx] : null;
          if (b) {
            this.network.broadcastWorldDelta("forsaken_power_cast", {
              boss_id: b.godotId,
              pos: [this.charPhysics.currPos.x, this.charPhysics.currPos.y, this.charPhysics.currPos.z],
            });
          }
        }
      },
      onAddMapPin: (label, x, z) => {
        this.mapPins.push({
          id: `pin-${Date.now()}-${Math.random()}`,
          label,
          x,
          z,
          kind: "custom",
        });
      },
      onChestDeposit: (chest, bagIdx) => {
        const s = this.inventory.slots[bagIdx];
        if (!s) return;
        for (let i = 0; i < chest.slots.length; i++) {
          if (!chest.slots[i] || chest.slots[i]!.itemId === s.itemId) {
            const rev = chest.revision;
            const ok = InventoryAndCrafting.applyContainerTransaction(
              chest,
              rev,
              i,
              s.itemId,
              s.qty
            );
            if (ok) {
              this.inventory.removeItem(s.itemId, s.qty);
              this.network.requestChestTransfer(`b_${chest.zdoId}`, rev, "deposit", {
                item_id: s.itemId,
                amount: gdInt(s.qty),
              });
              break;
            }
          }
        }
      },
      onChestWithdraw: (chest, chestIdx) => {
        const s = chest.slots[chestIdx];
        if (!s) return;
        const rev = chest.revision;
        const ok = InventoryAndCrafting.applyContainerTransaction(
          chest,
          rev,
          chestIdx,
          s.itemId,
          -s.qty
        );
        if (ok) {
          this.inventory.addItem(s.itemId, s.qty);
          this.network.requestChestTransfer(`b_${chest.zdoId}`, rev, "withdraw", {
            slot: gdInt(chestIdx),
            amount: gdInt(s.qty),
          });
        }
      },
      onOpenPlayersBoard: () => {
        if (!this.started) return;
        if (this.hud.activeModal === "players") {
          this.hud.setModal("none");
        } else {
          this.hud.setModal(
            "players",
            this.player,
            undefined,
            undefined,
            this.network.roomCode,
            this.network.connectedPeerCount,
            undefined,
            this.buildRemotePlayerHudInfos(),
            this.worldSeedStr
          );
        }
      },
      onOpenSagaJournal: () => {
        if (!this.started) return;
        if (this.hud.activeModal === "saga") {
          this.hud.setModal("none");
        } else {
          this.hud.setModal("saga", this.player);
          this.hud.renderSagaJournalModal(this.saga.completedIds);
        }
      },
      onSendChat: (text) => {
        this.network.sendChat(text);
      },
      onModalChanged: (modal: ActiveModal) => {
        this.input.modalOpen = modal !== "none";
        if (modal !== "none") {
          this.input.releasePointerLock();
        }
      },
      onPixelRatioChange: (cap) => this.gameRenderer.setPixelRatioCap(cap),
      onShakeStrengthChange: (val) => {
        if (this.cameraRig) this.cameraRig.shakeStrength = val;
      },
      onReduceFlashChange: (val) => {
        if (this.cameraRig) this.cameraRig.reduceFlashing = val;
      },
    });

    const existing = await this.saveManager.loadBundle().catch(() => null);
    this.hud.setHasSavedWorld(Boolean(existing));

    this.menuBackdrop = new MenuBackdrop(this.gameRenderer.scene);
    this.gameRenderer.updateAtmosphere({ x: 0, y: 2, z: 0 }, {
      timeOfDay01: 0.78, // Atmospheric Nordic twilight for Main Menu campsite diorama
      stormIntensity: 0.15,
      biome: BiomeId.BlackForest,
      inMistlands: false,
      hasWisplight: false,
    });
    window.addEventListener("mousemove", (e) => {
      if (!this.started && this.menuBackdrop) {
        const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
        const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
        this.menuBackdrop.setMouseOffset(nx, ny);
      }
    });

    this.wireNetworkCallbacks();
    this.exposeTestApis();

    this.canvas.addEventListener("click", () => {
      if (this.started && this.hud.activeModal === "none") {
        this.audio.ensureStarted();
        this.input.requestPointerLock();
      }
    });

    this.gameRenderer.startLoop((dt) => this.frame(dt));

    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get("gm") === "1") {
      await this.enterGmTestArena();
    }
  }

  private async exitToMainMenu(): Promise<void> {
    if (this.started && !this.isGmMap) {
      await this.saveManager.saveBundle(this.captureWorldDelta(), this.captureProfile()).catch(() => {});
    }
    this.started = false;
    this.isGmMap = false;
    this.network.disconnect();
    for (const rp of this.remotePeers.values()) {
      rp.rig.dispose();
      this.gameRenderer.scene.remove(rp.mesh);
    }
    this.remotePeers.clear();
    if (this.gmArena) {
      this.gmArena.dispose();
      this.gmArena = null;
    }
    if (this.streamer) {
      this.streamer.dispose();
      this.streamer = null as unknown as ZoneStreamer;
    }
    if (this.physicsWorld) {
      this.physicsWorld.dispose();
      this.physicsWorld = null as unknown as PhysicsWorld;
    }
    // Clear scene meshes except lights before restoring Main Menu backdrop
    for (const child of [...this.gameRenderer.scene.children]) {
      if (!(child as THREE.Light).isLight) {
        this.gameRenderer.scene.remove(child);
      }
    }
    this.menuBackdrop = new MenuBackdrop(this.gameRenderer.scene);
    this.gameRenderer.updateAtmosphere({ x: 0, y: 2, z: 0 }, {
      timeOfDay01: 0.78,
      stormIntensity: 0.15,
      biome: BiomeId.BlackForest,
      inMistlands: false,
      hasWisplight: false,
    });
    const existing = await this.saveManager.loadBundle().catch(() => null);
    this.hud.setHasSavedWorld(Boolean(existing));
    this.hud.setModal("title");
  }

  private async enterGmTestArena(): Promise<void> {
    this.network.startSolo("GM-DEBUG", "GM_Viking");
    if (this.menuBackdrop) {
      this.menuBackdrop.dispose();
      this.menuBackdrop = null;
    }
    if (this.gmArena) {
      this.gmArena.dispose();
      this.gmArena = null;
    }
    if (this.physicsWorld) {
      this.streamer?.dispose();
      this.physicsWorld.dispose();
    }
    for (const child of [...this.gameRenderer.scene.children]) {
      if (!(child as THREE.Light).isLight) {
        this.gameRenderer.scene.remove(child);
      }
    }

    this.isGmMap = true;
    this.worldSeedStr = "GM-DEBUG";
    this.worldSeedNum = 4242;
    this.worldTime = 450; // Bright morning light
    this.physicsWorld = new PhysicsWorld(this.R);
    // Lightweight ZoneStreamer kept for sampler/map compatibility, but hidden in GM Arena
    this.streamer = new ZoneStreamer(
      4242,
      this.R,
      this.physicsWorld.world,
      this.gameRenderer.scene,
      this.textures
    );
    this.streamer.oceanMesh.visible = false;
    this.streamer.sacrificialStonesGroup.visible = false;
    this.terrainEditor = new TerrainEditor(this.streamer);

    const smokeGeo = new THREE.PlaneGeometry(0.95, 0.95);
    const smokeMat = new THREE.MeshBasicMaterial({
      map: this.textures.smokeTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, 120);
    smokeInst.frustumCulled = false;
    this.gameRenderer.scene.add(smokeInst);
    this.smokeSim = new SmokeSimulationManager(this.R, this.physicsWorld.world, smokeInst);

    this.building = new BuildingSystem(
      this.R,
      this.physicsWorld.world,
      this.gameRenderer.scene,
      this.textures,
      this.smokeSim,
      () => 0
    );
    this.stats = new StatsAndSkills();
    this.inventory = new InventoryAndCrafting();
    this.player = new PlayerController(this.gameRenderer.scene, this.stats, this.inventory);
    this.player.name = "GM_Viking";
    this.player.spawnPoint = { x: 0, y: 1.2, z: 4 };
    this.player.onToast = (m) => this.hud.addToast(m);
    this.creatures = new CreatureManager(this.R, this.physicsWorld.world, this.gameRenderer.scene, this.streamer);
    this.bossSystem = new BossSystem(this.gameRenderer.scene, this.streamer);
    this.cameraRig = new CameraRig(this.R, this.physicsWorld.world, this.gameRenderer.camera);
    this.combat = new CombatSystem(
      this.gameRenderer.scene,
      this.streamer,
      this.terrainEditor,
      this.creatures,
      this.bossSystem,
      this.cameraRig,
      this.audio
    );
    this.combat.flatGroundY = this.isGmMap ? 0 : null;
    this.wireCombatNetworkHooks();

    this.gmArena = new GmTestArena(this.R, this.physicsWorld.world, this.gameRenderer.scene, this.building, {
      onGrantItems: (title, items) => {
        for (const [id, qty] of items) this.inventory.addItem(id, qty);
        this.audio.playSfx("pickup");
        this.hud.addToast(`Granted ${title} supply pack!`);
      },
      onTeleport: (x, y, z) => {
        this.charPhysics.teleport(x, y, z);
        this.hud.addToast(`Teleported to (${x}, ${z})`);
      },
      onSpawnEnemy: (creatureId, stars, x, y, z) => {
        const c = this.creatures.spawnCreature(creatureId, { x, y, z }, stars);
        if (c) this.hud.addToast(`Spawned ${c.def.name}${stars > 0 ? "★".repeat(stars) : ""}`);
      },
      onSpawnBoss: (bossId, x, y, z) => {
        const b = findBossById(bossId);
        if (b) {
          const res = this.bossSystem.summonBoss(b.index, { x, y, z }, this.inventory, true);
          if (res.ok) this.hud.addToast(`Summoned ${b.name}!`);
          else if (res.reason) this.hud.addToast(res.reason);
        }
      },
      onSpawnShip: (kind, x, y, z) => {
        const s = this.building.spawnShip(Date.now() % 900000, kind, { x, y, z }, 0);
        if (s) this.hud.addToast(`Spawned ${kind}!`);
      },
      onDamagePlayer: (amt) => {
        this.player.applyDamage(amt);
        this.hud.addToast(`-${amt} HP (Damage Pad)`);
      },
      onApplyClimateEffect: (fx) => {
        if (fx === "rested") this.player.status.restedSec = 60;
        else if (fx === "wet") this.player.status.wetSec = 60;
        else if (fx === "freezing") this.player.status.freezing = true;
        else if (fx === "cold") this.player.status.cold = true;
        else if (fx === "burning") this.player.applyDamage(8);
        this.player.syncStatusAndPowerModifiers();
        this.hud.addToast(`Applied '${fx}' status effect!`);
      },
      onSkipTime: (sec) => {
        this.worldTime += sec;
        this.hud.addToast(`Skipped +${sec}s world time`);
      },
      onToast: (msg) => this.hud.addToast(msg),
    });

    const spawnPos = { x: 0, y: 1.2, z: 4 };
    this.charPhysics = new CharacterPhysics(this.R, this.physicsWorld.world, spawnPos);
    this.cameraRig.snapTo(spawnPos);
    this.inventory.grantStarterLoadout(this.stats);
    this.hud.syncExploredAndPins(this.exploredZones, this.mapPins);

    this.started = true;
    this.hud.setModal("none");
    this.hud.addToast("GM Test Map loaded! Press [~] or [F5] for GM Console, [B] Build, [Tab] Bag.");
  }

  private executeGmCommand(raw: string): string {
    const parts = raw.trim().split(/\s+/);
    const cmd = (parts[0] || "").toLowerCase();
    switch (cmd) {
      case "help":
        return "Commands: god | nocost | heal | give <itemId> [qty] | spawn <creature|boss> [stars] | tp <x> <z> | time <0..1> | skip_queues <sec> | clear_enemies";
      case "god":
        this.godMode = !this.godMode;
        if (this.godMode) this.player.hp = this.stats.getStat("maxHp");
        return `God Mode: ${this.godMode ? "ON" : "OFF"}`;
      case "nocost":
        this.noCost = !this.noCost;
        return `No-Cost Building: ${this.noCost ? "ON" : "OFF"}`;
      case "heal":
        this.player.hp = this.stats.getStat("maxHp");
        this.player.stamina = this.stats.getStat("maxStamina");
        this.player.eitr = this.stats.getStat("maxEitr");
        return "Player vitals restored to 100%.";
      case "give": {
        const itemId = (parts[1] || "").toLowerCase();
        const qty = Math.max(1, Number(parts[2] || 1) | 0);
        if (!ITEMS[itemId]) return `Unknown item '${itemId}'.`;
        this.inventory.addItem(itemId, qty);
        return `Granted ${qty}x ${ITEMS[itemId].name}.`;
      }
      case "spawn": {
        const target = (parts[1] || "").toLowerCase();
        const stars = Math.min(2, Math.max(0, Number(parts[2] || 0) | 0)) as 0 | 1 | 2;
        const p = this.charPhysics.currPos;
        const boss = findBossById(target);
        if (boss) {
          const res = this.bossSystem.summonBoss(boss.index, { x: p.x, y: p.y, z: p.z - 6 }, this.inventory, true);
          return res.ok ? `Summoned boss ${boss.name}.` : res.reason || "Failed to summon boss.";
        }
        const c = this.creatures.spawnCreature(target, { x: p.x, y: p.y, z: p.z - 5 }, stars);
        return c ? `Spawned ${c.def.name} (${stars}★).` : `Unknown creature '${target}'.`;
      }
      case "tp": {
        const x = Number(parts[1]);
        const z = Number(parts[2]);
        if (!Number.isFinite(x) || !Number.isFinite(z)) return "Usage: tp <x> <z>";
        const y = this.isGmMap ? 1.2 : this.streamer.sampler.sampleHeightOnly(x, z) + 1.2;
        this.charPhysics.teleport(x, y, z);
        return `Teleported to (${x}, ${Math.round(y)}, ${z}).`;
      }
      case "time": {
        const frac = Number(parts[1]);
        if (!Number.isFinite(frac)) return "Usage: time <0.0..0.99>";
        const day = Math.floor(this.worldTime / this.dayLengthSec);
        this.worldTime = (day + Math.max(0, Math.min(0.99, frac))) * this.dayLengthSec;
        return `Time of day set to ${Math.round(frac * 24)}:00.`;
      }
      case "skip_queues": {
        const sec = Math.max(1, Number(parts[1] || 60));
        this.worldTime += sec;
        return `Fast-forwarded world clock by +${sec}s.`;
      }
      case "clear_enemies": {
        const count = this.creatures.creatures.size;
        for (const id of [...this.creatures.creatures.keys()]) {
          this.creatures.removeCreature(id);
        }
        if (this.bossSystem.activeBoss) {
          this.bossSystem.damageBoss(999999);
        }
        return `Cleared ${count} creatures.`;
      }
      default:
        return `Unknown command '${cmd}'. Type 'help'.`;
    }
  }

  private async enterWorld(
    playerName: string,
    seedStr: string,
    loadExisting: boolean,
    forcedSeedNum?: number
  ): Promise<void> {
    this.worldSeedStr = seedStr || "MIDGARD";
    const seedNum = forcedSeedNum !== undefined ? forcedSeedNum : hashSeedString(this.worldSeedStr);
    this.worldSeedNum = seedNum;
    this.network.worldSeedInt = seedNum;
    this.isGmMap = false;

    if (this.menuBackdrop) {
      this.menuBackdrop.dispose();
      this.menuBackdrop = null;
    }
    if (this.gmArena) {
      this.gmArena.dispose();
      this.gmArena = null;
    }
    if (this.physicsWorld) {
      this.streamer?.dispose();
      this.physicsWorld.dispose();
    }

    this.physicsWorld = new PhysicsWorld(this.R);
    this.streamer = new ZoneStreamer(
      seedNum,
      this.R,
      this.physicsWorld.world,
      this.gameRenderer.scene,
      this.textures
    );
    this.terrainEditor = new TerrainEditor(this.streamer);

    // Instanced Smoke Mesh (1 draw call for up to 120 puffs)
    const smokeGeo = new THREE.PlaneGeometry(0.95, 0.95);
    const smokeMat = new THREE.MeshBasicMaterial({
      map: this.textures.smokeTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, 120);
    smokeInst.frustumCulled = false;
    this.gameRenderer.scene.add(smokeInst);
    this.smokeSim = new SmokeSimulationManager(this.R, this.physicsWorld.world, smokeInst);

    this.building = new BuildingSystem(
      this.R,
      this.physicsWorld.world,
      this.gameRenderer.scene,
      this.textures,
      this.smokeSim,
      (wx, wz) => this.streamer.sampler.sampleBiomeAndHeight(wx, wz)[0]
    );
    this.stats = new StatsAndSkills();
    this.inventory = new InventoryAndCrafting();
    this.inventory.onRecipeUnlocked = (r) => {
      this.hud.addToast(`New Recipe: ${ITEMS[r.outputItem]?.name || r.outputItem}`);
    };
    this.player = new PlayerController(this.gameRenderer.scene, this.stats, this.inventory);
    this.player.name = playerName;
    this.player.onToast = (m) => this.hud.addToast(m);
    this.player.onDeath = (grave) => {
      this.lastDeathPos = { x: Math.round(grave.pos.x), z: Math.round(grave.pos.z) };
      this.mapPins.push({
        id: `death-${grave.zdoId}`,
        label: "Death",
        x: Math.round(grave.pos.x),
        z: Math.round(grave.pos.z),
        kind: "death",
      });
      this.charPhysics.teleport(
        this.player.spawnPoint.x,
        this.player.spawnPoint.y,
        this.player.spawnPoint.z
      );
    };

    this.creatures = new CreatureManager(
      this.R,
      this.physicsWorld.world,
      this.gameRenderer.scene,
      this.streamer
    );
    this.bossSystem = new BossSystem(this.gameRenderer.scene, this.streamer);
    this.cameraRig = new CameraRig(
      this.R,
      this.physicsWorld.world,
      this.gameRenderer.camera
    );
    this.combat = new CombatSystem(
      this.gameRenderer.scene,
      this.streamer,
      this.terrainEditor,
      this.creatures,
      this.bossSystem,
      this.cameraRig,
      this.audio
    );
    this.combat.flatGroundY = this.isGmMap ? 0 : null;
    this.wireCombatNetworkHooks();

    const offsetAngle = (this.network.myPeerId - 1) * 1.1;
    const offsetRadius = this.network.myPeerId <= 1 ? 0 : 2.8;
    const spawnX = Math.cos(offsetAngle) * offsetRadius;
    const spawnZ = 4 + Math.sin(offsetAngle) * offsetRadius;
    const [spawnGroundY] = this.streamer.sampler.sampleBiomeAndHeight(spawnX, spawnZ);
    let spawnPos = { x: spawnX, y: spawnGroundY + 0.5, z: spawnZ };

    const loaded = loadExisting ? await this.saveManager.loadBundle().catch(() => null) : null;
    if (loaded) {
      spawnPos = { ...loaded.profile.pos };
    }

    this.charPhysics = new CharacterPhysics(this.R, this.physicsWorld.world, spawnPos);
    this.cameraRig.snapTo(spawnPos);
    this.streamer.update(spawnPos.x, spawnPos.z, this.worldTime, this.stormIntensity);
    this.network.notifyTerrainReady(spawnPos);

    // Clear any stale remote peer meshes and spawn visuals for everyone already in the room
    for (const rp of this.remotePeers.values()) {
      rp.rig.dispose();
      this.gameRenderer.scene.remove(rp.mesh);
    }
    this.remotePeers.clear();
    for (const p of this.network.onlinePlayers) {
      if (p.peerId !== this.network.myPeerId) {
        this.createRemotePeerVisual(p.peerId, p.name);
      }
    }

    if (loaded) {
      this.applyWorldDelta(loaded.world);
      this.applyProfile(loaded.profile);
    } else {
      this.inventory.grantStarterLoadout(this.stats);
    }
    this.hud.syncExploredAndPins(this.exploredZones, this.mapPins);

    this.started = true;
    this.hud.setModal("none");
    this.hud.addToast(`Welcome to Valheim, ${playerName}! Seed: ${this.worldSeedStr}`);
    this.hud.addChatMessage({
      fromPeerId: -1,
      senderName: "System",
      text: this.network.roomCode
        ? `Entered room ${this.network.roomCode} (${this.network.onlinePlayers.length} online).`
        : `Entered solo world (Seed: ${this.worldSeedStr}).`,
      timestamp: Date.now(),
      system: true,
    });
    if (this.network.roomCode) {
      this.hud.addToast(`Co-op Room Code: ${this.network.roomCode}`);
    }
  }

  private wireCombatNetworkHooks(): void {
    this.combat.isAuthorityFn = () => this.network.isWorldAuthority();
    this.combat.onNetworkEnemyDamage = (netId, p) => {
      this.network.requestEnemyDamage(netId, {
        amt: gdFloat(Math.round(p.amount * 20) / 20),
        type: gdInt(p.damageType),
        stg: gdFloat(Math.round(p.stagger * 20) / 20),
        kb: gdFloat(Math.round(p.knockback * 20) / 20),
        dx: gdFloat(Math.round(p.dirX * 100) / 100),
        dy: gdFloat(0),
        dz: gdFloat(Math.round(p.dirZ * 100) / 100),
        pl: true,
        rng: p.isRanged,
        chop: p.isChop,
        pick: p.isPickaxe,
        tier: gdInt(p.toolTier),
        crit: p.isCrit,
        src: p.sourceName,
      });
    };
    this.combat.onNetworkEnemyParry = (netId, duration) => {
      this.network.requestEnemyParry(netId, duration);
    };
    this.combat.onProjectileSpawned = (origin, vel, gravScale, colorRgb, aoe) => {
      this.network.broadcastProjectileSpawn(origin, vel, gravScale, colorRgb, aoe);
    };
  }

  private wireNetworkCallbacks(): void {
    this.network.setCallbacks({
      onWorldMeta: (meta) => {
        // Step 2 of Godot 4-step hydration: sync exact Host world seed & meta, then notify terrain ready
        const needRebuild = !this.started || this.worldSeedNum !== meta.worldSeed;
        const applyMeta = () => {
          for (const bid of meta.defeatedBosses) {
            const b = findBossById(bid);
            if (b) this.bossSystem.defeatedBosses.add(b.index);
          }
          for (const bid of meta.hungTrophies) {
            const b = findBossById(bid);
            if (b) this.bossSystem.hungBosses.add(b.index);
          }
          this.streamer?.setHungBosses(this.bossSystem.hungBosses);
          for (const bid of Object.keys(meta.discoveredBossAltars)) {
            const b = findBossById(bid);
            if (b) this.bossSystem.discoveredBossAltars.add(b.index);
          }
          if (this.charPhysics) {
            this.network.notifyTerrainReady(this.charPhysics.currPos);
          }
        };
        if (needRebuild) {
          void this.enterWorld(this.network.localPlayerName, meta.worldName || String(meta.worldSeed), false, meta.worldSeed).then(applyMeta);
        } else {
          applyMeta();
        }
      },
      onZoneDeltaBundle: (bundle) => {
        if (!this.started) return;
        for (const b of bundle.buildings || []) {
          this.applyGodotBuildingDelta(b);
        }
      },
      onWorldDelta: (deltaType, payload) => {
        if (!this.started) return;
        if (deltaType === "place_building") {
          this.applyGodotBuildingDelta(payload);
        } else if (deltaType === "remove_building") {
          const uid = String(payload.uid || "");
          for (const b of this.building.buildings.values()) {
            if (b.uid === uid || `b_${b.zdoId}` === uid) {
              this.building.removePiece(b.zdoId);
              break;
            }
          }
        } else if (deltaType === "toggle_door") {
          const uid = String(payload.uid || "");
          for (const b of this.building.buildings.values()) {
            if (b.uid === uid || `b_${b.zdoId}` === uid) {
              this.building.toggleDoor(b.zdoId, Boolean(payload.open));
              break;
            }
          }
        } else if (deltaType === "discover_altar") {
          const b = findBossById(String(payload.boss_id || ""));
          if (b) this.bossSystem.discoverBossAltar(b.index);
        } else if (deltaType === "hang_trophy") {
          const b = findBossById(String(payload.boss_id || ""));
          if (b) {
            this.bossSystem.hungBosses.add(b.index);
            this.streamer.setHungBosses(this.bossSystem.hungBosses);
          }
        }
      },
      getHostWorldMeta: () => ({
        worldSeed: this.worldSeedNum,
        worldName: this.worldSeedStr || "Midgard",
        worldId: `valheim-${this.worldSeedNum}`,
        saveEpoch: 0,
        defeatedBosses: [...this.bossSystem.defeatedBosses].map((i) => FORSAKEN_BOSSES[i]?.godotId).filter(Boolean),
        hungTrophies: [...this.bossSystem.hungBosses].map((i) => FORSAKEN_BOSSES[i]?.godotId).filter(Boolean),
        discoveredBossAltars: Object.fromEntries(
          [...this.bossSystem.discoveredBossAltars].map((i) => {
            const b = FORSAKEN_BOSSES[i];
            const loc = this.streamer.sampler.getBossAltarLocation(i);
            return [b.godotId, { x: loc.x, z: loc.z }];
          })
        ),
        clockData: this.buildWorldClockDict(),
      }),
      getHostZoneDeltaBundle: (zones) => {
        const zSet = new Set(zones.map((z) => `${z.x},${z.z}`));
        const buildings: Array<Record<string, unknown>> = [];
        for (const b of this.building.buildings.values()) {
          const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
          if (!def) continue;
          const zk = `${Math.floor(b.pos.x / ZONE_SIZE)},${Math.floor(b.pos.z / ZONE_SIZE)}`;
          if (!zSet.has(zk)) continue;
          buildings.push({
            uid: b.uid || `b_${b.zdoId}`,
            piece_id: def.godotId || def.id,
            pos: [gdFloat(b.pos.x), gdFloat(b.pos.y - def.size[1] * 0.5), gdFloat(b.pos.z)],
            rot_y: gdFloat((b.rotStep * Math.PI) / 8),
            door_open: Boolean(b.doorOpen),
          });
        }
        return { buildings, removed_harvestables: {} };
      },
      onHostHydratePeer: (peerId) => {
        if (!this.started) return;
        const { enemies, ships } = this.buildHostEntitySnapshots();
        if (enemies.length > 0) this.network.broadcastEnemySnapshot(enemies, peerId, true);
        if (ships.length > 0) this.network.broadcastShipSnapshot(ships, peerId, true);
      },
      onPlayersUpdated: (players) => {
        if (!this.started) return;
        const activeIds = new Set<number>();
        for (const p of players) {
          if (p.peerId === this.network.myPeerId) continue;
          activeIds.add(p.peerId);
          const existing = this.remotePeers.get(p.peerId);
          if (!existing) {
            this.createRemotePeerVisual(p.peerId, p.name);
          } else {
            existing.name = p.name;
            existing.pvp = Boolean(p.pvp);
          }
        }
        for (const [pid, rp] of [...this.remotePeers.entries()]) {
          if (!activeIds.has(pid)) {
            rp.rig.dispose();
            this.gameRenderer.scene.remove(rp.mesh);
            this.remotePeers.delete(pid);
          }
        }
        if (this.hud.activeModal === "players") {
          this.hud.renderPlayersBoardModal(
            this.player,
            this.buildRemotePlayerHudInfos(),
            this.network.roomCode,
            this.worldSeedStr
          );
        }
      },
      onPeerJoined: (peerId, name) => {
        const displayName = name || this.network.getPeerName(peerId);
        if (this.started && peerId !== this.network.myPeerId) {
          if (!this.remotePeers.has(peerId)) {
            this.createRemotePeerVisual(peerId, displayName);
          }
          this.audio.playSfx("ui");
          this.hud.addToast(`${displayName} entered Midgard!`);
        }
      },
      onPeerLeft: (peerId, name) => {
        const rp = this.remotePeers.get(peerId);
        const displayName = name || rp?.name || `Viking_${peerId}`;
        if (rp) {
          rp.rig.dispose();
          this.gameRenderer.scene.remove(rp.mesh);
          this.remotePeers.delete(peerId);
        }
        if (this.started) {
          this.hud.addToast(`${displayName} departed`);
        }
      },
      onChatMessage: (msg) => {
        this.hud.addChatMessage(msg);
        if (msg.fromPeerId !== this.network.myPeerId && !msg.system) {
          this.audio.playSfx("ui");
        }
      },
      onRemotePlayerState: (peerId, st) => {
        if (!this.started || peerId === this.network.myPeerId) return;
        let rp = this.remotePeers.get(peerId);
        if (!rp) {
          rp = this.createRemotePeerVisual(peerId, this.network.getPeerName(peerId));
        }
        rp.targetPos.set(st.x, st.y, st.z);
        rp.vel.set(st.vx ?? 0, st.vy ?? 0, st.vz ?? 0);
        rp.yawRad = st.yaw;
        rp.flags = st.fl;
        if ((st.fl & PlayerStateFlag.ON_SHIP) !== 0 && st.ship) {
          rp.onShipUid = st.ship;
          rp.shipLocalPos.set(st.lx ?? 0, st.ly ?? 0, st.lz ?? 0);
          rp.shipLocalYaw = st.lyaw ?? 0;
        } else {
          rp.onShipUid = "";
        }
        if (st.pvp !== undefined) rp.pvp = Boolean(st.pvp);
        rp.mesh.visible = (st.fl & PlayerStateFlag.DEAD) === 0;
      },
      onRemotePublicStatus: (peerId, st) => {
        if (!this.started || peerId === this.network.myPeerId) return;
        let rp = this.remotePeers.get(peerId);
        if (!rp) {
          rp = this.createRemotePeerVisual(peerId, this.network.getPeerName(peerId));
        }
        rp.hp = st.hp;
        rp.maxHp = Math.max(1, st.mhp);
        rp.pvp = st.pvp;
        rp.flags = (rp.flags & ~PERSISTENT_POSTURE_MASK) | (st.pfl & PERSISTENT_POSTURE_MASK);
        rp.bubbleMesh.visible = (st.bf & VisualBuffFlag.BUBBLE_SHIELD) !== 0;

        const eqSig = st.eq.join("|");
        if (eqSig !== rp.lastEquipSig) {
          rp.lastEquipSig = eqSig;
          const [wId, sId, hId] = st.eq;
          const wDef = wId ? ITEMS[wId] : null;
          if (wId === "torch") {
            void rp.rig.equipSocket("rightHand", "__torch__");
            void rp.rig.equipSocket("leftHand", getGearGlbPath(sId) || "");
          } else if (wDef?.weapon?.isBow) {
            void rp.rig.equipSocket("rightHand", "");
            void rp.rig.equipSocket("leftHand", getGearGlbPath(wId) || "");
          } else {
            void rp.rig.equipSocket("rightHand", getGearGlbPath(wId) || "");
            void rp.rig.equipSocket("leftHand", getGearGlbPath(sId) || "");
          }
          void rp.rig.equipSocket("head", getGearGlbPath(hId) || "");
        }
      },
      onRemotePlayerAction: (peerId, actionId) => {
        const rp = this.remotePeers.get(peerId);
        if (!rp) return;
        const clipMap: Record<number, string> = {
          [PlayerActionId.ATTACK_1]: "Attack_1",
          [PlayerActionId.ATTACK_2]: "Attack_2",
          [PlayerActionId.ATTACK_3]: "Attack_3",
          [PlayerActionId.ATTACK_HEAVY]: "Attack_Heavy",
          [PlayerActionId.BOW_SHOOT]: "Bow_Shoot",
          [PlayerActionId.CAST_MAGIC]: "Cast_Magic",
          [PlayerActionId.DODGE_ROLL]: "Dodge_Roll",
          [PlayerActionId.PARRY_SUCCESS]: "Block_Hold",
          [PlayerActionId.HIT_FRONT]: "Hit_Front",
          [PlayerActionId.HIT_BACK]: "Hit_Back",
          [PlayerActionId.HIT_STAGGER]: "Hit_Stagger",
        };
        const clip = clipMap[actionId];
        if (clip) rp.rig.playOneShot(clip);
      },
      onRemoteProjectileSpawn: (_shooterId, payload) => {
        if (!this.started) return;
        this.combat.spawnRemoteProjectileVisual(payload);
      },
      onEnemySnapshot: (enemies, isFullSync) => {
        if (!this.started || this.network.isWorldAuthority()) return;
        this.creatures.applyNetworkSnapshot(enemies, isFullSync);
      },
      onEnemyDamageRequested: (senderId, netId, dmg) => {
        if (!this.started || !this.network.isWorldAuthority()) return;
        const amt = Math.min(400, Math.max(1, Number(dmg.amt || 10)));
        const kb = Math.min(12, Math.max(0, Number(dmg.kb || 3)));
        const dx = Number(dmg.dx || 0);
        const dz = Number(dmg.dz || 0);
        const stg = Number(dmg.stg || 0);

        const c = this.creatures.creatures.get(netId);
        if (c) {
          c.hp -= amt;
          c.pos.x += dx * kb * 0.14;
          c.pos.z += dz * kb * 0.14;
          this.combat.spawnDamageNumber(c.pos.x, c.pos.y + 1.7, c.pos.z, `${Math.round(amt)}`, "#ffd93b");
          if (c.hp <= 0) {
            for (const drop of c.def.drops) {
              if (Math.random() <= drop.chance) {
                const qty = drop.min + Math.floor(Math.random() * (drop.max - drop.min + 1));
                this.network.grantLootToPeer(senderId, drop.item, qty);
              }
            }
            this.creatures.removeCreature(netId);
            const { enemies } = this.buildHostEntitySnapshots();
            this.network.broadcastEnemySnapshot(enemies, undefined, true);
          } else {
            if (stg >= c.maxHp * 0.35) this.creatures.staggerCreature(netId, 1.5);
            else c.rig.playOneShot("Hit_Front");
            const { enemies } = this.buildHostEntitySnapshots();
            this.network.broadcastEnemySnapshot(enemies, undefined, false);
          }
          return;
        }

        if (this.bossSystem.activeBoss && this.bossSystem.activeBoss.netId === netId) {
          const b = this.bossSystem.activeBoss;
          const res = this.bossSystem.damageBoss(amt);
          this.combat.spawnDamageNumber(b.pos.x, b.pos.y + 2.4, b.pos.z, `${Math.round(amt)}`, "#ffcf66");
          if (res.killed && res.def) {
            this.network.grantLootToPeer(senderId, res.def.unlockDrop, 1);
            this.network.grantLootToPeer(senderId, res.def.trophyItem, 1);
            const { enemies } = this.buildHostEntitySnapshots();
            this.network.broadcastEnemySnapshot(enemies, undefined, true);
          } else {
            b.rig.playOneShot("Hit_Front");
          }
        }
      },
      onEnemyParryRequested: (_senderId, netId, duration) => {
        if (!this.started || !this.network.isWorldAuthority()) return;
        this.creatures.staggerCreature(netId, Math.min(4, Math.max(0.4, duration)));
      },
      onLootGrant: (itemId, amount) => {
        if (!this.started || amount <= 0) return;
        this.inventory.addItem(itemId, amount);
        this.audio.playSfx("pickup");
        this.hud.addToast(`+${amount} ${ITEMS[itemId]?.name || itemId}`);
      },
      onWorldClockSynced: (clockData) => {
        const total = Number(clockData.total_world_seconds);
        if (Number.isFinite(total) && total >= 0) {
          this.worldTime = total;
        }
      },
      onHostDisconnected: () => {
        this.hud.addToast("Host disconnected from room");
      },
    });
  }

  private applyGodotBuildingDelta(payload: Record<string, unknown>): void {
    const pieceId = String(payload.piece_id || "");
    const def = BUILD_PIECE_BY_ID.get(pieceId);
    const posArr = payload.pos as number[] | undefined;
    if (!def || !Array.isArray(posArr) || posArr.length !== 3) return;
    const uid = String(payload.uid || "");
    for (const existing of this.building.buildings.values()) {
      if (uid && existing.uid === uid) return;
    }
    const rotY = Number(payload.rot_y || 0);
    const rotStep = ((Math.round((rotY * 8) / Math.PI) % 16) + 16) % 16;
    const placed = this.building.placePiece(
      def.pieceTypeId,
      { x: Number(posArr[0]), y: Number(posArr[1]) + def.size[1] * 0.5, z: Number(posArr[2]) },
      rotStep
    );
    if (placed && uid) {
      const ref = this.building.buildings.get(placed.zdoId);
      if (ref) {
        ref.uid = uid;
        if (payload.door_open) this.building.toggleDoor(placed.zdoId, true);
      }
    }
  }

  private buildWorldClockDict(): Record<string, unknown> {
    const dayNumber = Math.floor(this.worldTime / this.dayLengthSec) + 1;
    const timeOfDay = (this.worldTime % this.dayLengthSec) / this.dayLengthSec;
    return {
      day_number: gdInt(dayNumber),
      time_of_day: gdFloat(timeOfDay),
      total_world_seconds: gdFloat(this.worldTime),
      weather: gdInt(0),
      wind_x: gdFloat(Math.sin(this.windAngleRad)),
      wind_y: gdFloat(Math.cos(this.windAngleRad)),
      wind_strength: gdFloat(0.55),
    };
  }

  private buildHostEntitySnapshots(): {
    enemies: GodotEnemySnapshot[];
    ships: GodotShipSnapshot[];
  } {
    const enemies: GodotEnemySnapshot[] = [];
    for (const c of this.creatures.creatures.values()) {
      enemies.push({
        id: c.netId,
        arch: c.def.id,
        stars: c.stars,
        x: c.pos.x,
        y: c.pos.y,
        z: c.pos.z,
        yaw: c.yawRad,
        hp: c.hp,
        mhp: c.maxHp,
        st: c.state,
      });
    }
    if (this.bossSystem.activeBoss) {
      const b = this.bossSystem.activeBoss;
      enemies.push({
        id: b.netId,
        arch: b.def.godotId,
        boss: b.def.godotId,
        stars: 0,
        x: b.pos.x,
        y: b.pos.y,
        z: b.pos.z,
        yaw: b.yawRad,
        hp: b.hp,
        mhp: b.maxHp,
        st: 2,
      });
    }
    const ships: GodotShipSnapshot[] = [];
    for (const s of this.building.ships.values()) {
      const t = s.body.translation();
      ships.push({
        uid: `ship_${s.zdoId}`,
        type: s.kind,
        x: t.x,
        y: t.y,
        z: t.z,
        yaw: 0,
        hp: s.controller.config.maxHp,
        mhp: s.controller.config.maxHp,
        thr: s.controller.sailState,
        rud: s.controller.rudderInput,
        pilot: this.player.activeShip === s ? this.network.myPeerId : 0,
      });
    }
    return { enemies, ships };
  }

  private createRemotePeerVisual(peerId: number, name = `Viking_${peerId}`): RemotePeerVisual {
    const grp = new THREE.Group();
    const fallback = new THREE.Group();
    const capePalette = [0xae3833, 0x387ac7, 0x3d9e57, 0xd68f2e, 0x8f47b8, 0x2ea3a8];
    const capeColor = capePalette[peerId % capePalette.length];

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.85 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe3b896, roughness: 0.8 });
    const capeMat = new THREE.MeshStandardMaterial({ color: capeColor, roughness: 0.85 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.78, 0.38), bodyMat);
    torso.position.y = 1.08;
    torso.castShadow = true;
    fallback.add(torso);

    const cape = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.92, 0.08), capeMat);
    cape.position.set(0, 1.02, 0.24);
    fallback.add(cape);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 0.38), skinMat);
    head.position.y = 1.68;
    fallback.add(head);
    grp.add(fallback);

    const rig = new AnimatedCharacterRig("./assets/models/characters/viking.glb", fallback, {
      tintHex: capeColor,
    });
    grp.add(rig.root);

    const bubbleMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.1, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xf2408c, transparent: true, opacity: 0.25, wireframe: true })
    );
    bubbleMesh.position.y = 1.05;
    bubbleMesh.visible = false;
    grp.add(bubbleMesh);

    const ang = (peerId - 1) * 1.1;
    const rad = peerId <= 1 ? 0 : 2.8;
    const initX = Math.cos(ang) * rad;
    const initZ = 4 + Math.sin(ang) * rad;
    const initY = this.streamer ? this.streamer.sampler.sampleHeightOnly(initX, initZ) + 0.2 : 6;

    grp.position.set(initX, initY, initZ);
    this.gameRenderer.scene.add(grp);

    const rp: RemotePeerVisual = {
      peerId,
      name,
      mesh: grp,
      rig,
      bubbleMesh,
      targetPos: new THREE.Vector3(initX, initY, initZ),
      pos: new THREE.Vector3(initX, initY, initZ),
      vel: new THREE.Vector3(),
      yawRad: 0,
      hp: 25,
      maxHp: 25,
      pvp: false,
      flags: PlayerStateFlag.GROUNDED,
      onShipUid: "",
      shipLocalPos: new THREE.Vector3(),
      shipLocalYaw: 0,
      lastEquipSig: "",
    };
    this.remotePeers.set(peerId, rp);
    return rp;
  }

  private readonly emptyRemoteHudList: RemotePlayerHudInfo[] = [];

  private buildRemotePlayerHudInfos(): RemotePlayerHudInfo[] {
    if (this.remotePeers.size === 0 && this.network.onlinePlayers.length <= 1) {
      return this.emptyRemoteHudList;
    }
    const list: RemotePlayerHudInfo[] = [];
    const seen = new Set<number>();
    for (const p of this.network.onlinePlayers) {
      if (p.peerId === this.network.myPeerId) continue;
      seen.add(p.peerId);
      const rp = this.remotePeers.get(p.peerId);
      list.push({
        peerId: p.peerId,
        name: p.name,
        pos: rp
          ? { x: rp.pos.x, y: rp.pos.y, z: rp.pos.z }
          : { x: 0, y: 8, z: 4 },
        hp: rp ? rp.hp : 25,
        maxHp: 25,
        isHost: p.isHost,
        transport: this.network.getTransportMode(p.peerId),
        pvp: rp ? rp.pvp : false,
      });
    }
    for (const [pid, rp] of this.remotePeers.entries()) {
      if (seen.has(pid)) continue;
      list.push({
        peerId: pid,
        name: rp.name,
        pos: { x: rp.pos.x, y: rp.pos.y, z: rp.pos.z },
        hp: rp.hp,
        maxHp: 25,
        isHost: pid === this.network.hostId,
        transport: this.network.getTransportMode(pid),
        pvp: rp.pvp,
      });
    }
    return list;
  }

  private frame(realDt: number): void {
    if (!this.started) {
      if (this.menuBackdrop) {
        this.menuBackdrop.update(realDt, this.gameRenderer.camera);
      }
      return;
    }
    if (this.network.migrating) return;

    const timeScale = this.cameraRig.getTimeScale();
    const simDt = realDt * timeScale;

    this.worldTime += simDt;
    const dayProgress = (this.worldTime % this.dayLengthSec) / this.dayLengthSec;
    const dayCount = Math.floor(this.worldTime / this.dayLengthSec) + 1;
    const isNight = dayProgress < 0.2 || dayProgress > 0.85;
    this.windAngleRad = (this.worldTime * 0.015) % (Math.PI * 2);
    const windDirX = Math.sin(this.windAngleRad);
    const windDirZ = Math.cos(this.windAngleRad);

    // Handle Modal toggles
    if (this.input.consumePressed("Tab")) {
      if (this.hud.activeModal === "inventory") this.hud.setModal("none");
      else if (this.hud.activeModal === "none") {
        const p = this.charPhysics.currPos;
        this.hud.setModal(
          "inventory",
          this.player,
          this.building.getNearbyStations(p.x, p.y, p.z)
        );
      }
    }
    if (this.input.consumePressed("KeyB")) {
      if (this.hud.activeModal === "build") this.hud.setModal("none");
      else if (this.hud.activeModal === "none") this.hud.setModal("build", this.player);
    }
    if (this.input.consumePressed("KeyM")) {
      if (this.hud.activeModal === "map") this.hud.setModal("none");
      else if (this.hud.activeModal === "none") {
        this.hud.setModal("map", this.player, undefined, this.streamer.sampler);
      }
    }
    if (this.input.consumePressed("KeyP") || this.input.consumePressed("KeyO")) {
      if (this.hud.activeModal === "players") this.hud.setModal("none");
      else if (this.hud.activeModal === "none") {
        this.hud.setModal(
          "players",
          this.player,
          undefined,
          undefined,
          this.network.roomCode,
          this.network.connectedPeerCount,
          undefined,
          this.buildRemotePlayerHudInfos(),
          this.worldSeedStr
        );
      }
    }
    if (this.input.consumePressed("KeyJ") && this.hud.activeModal === "none") {
      this.hud.toggleTaskTracker();
    }
    if (this.input.consumePressed("Backquote") || this.input.consumePressed("F5")) {
      if (this.hud.activeModal === "gm_console") this.hud.setModal("none");
      else if (this.hud.activeModal === "none") this.hud.setModal("gm_console");
    }
    if (
      (this.input.consumePressed("KeyT") || this.input.consumePressed("Enter")) &&
      this.hud.activeModal === "none" &&
      !this.hud.isChatFocused()
    ) {
      this.hud.focusChatInput();
    }
    if (this.input.consumePressed("Escape")) {
      if (this.hud.activeModal === "none") {
        this.hud.setModal(
          "pause",
          this.player,
          undefined,
          undefined,
          this.network.roomCode,
          this.network.connectedPeerCount
        );
      } else if (this.hud.activeModal !== "title") {
        this.hud.setModal("none");
      }
    }
    if (this.input.consumePressed("KeyH") && this.hud.activeModal === "none") {
      this.hud.toggleControlsHint();
    }

    // Camera Look & Hotkeys when in active gameplay
    let wishDirX = 0;
    let wishDirZ = 0;
    let sprinting = false;
    let sneaking = false;
    let jumpQueued = false;
    let dodgeQueued = false;

    if (this.hud.activeModal === "none") {
      const look = this.input.consumeLook();
      const aimSensScale = this.combat.bowDrawing ? 0.55 : 1.0;
      const arrowYaw =
        (this.input.isDown("ArrowRight") ? 1 : 0) -
        (this.input.isDown("ArrowLeft") ? 1 : 0);
      this.cameraRig.addYawPitch(
        look.dx * this.cameraRig.sensitivity * aimSensScale + arrowYaw * realDt * 2.2 * aimSensScale,
        look.dy * this.cameraRig.sensitivity * aimSensScale
      );
      if (look.wheel !== 0) {
        if (this.isHammerEquipped() && this.input.isDown("ShiftLeft")) {
          this.building.rotatePiece(look.wheel > 0 ? 1 : -1);
        } else {
          this.cameraRig.addZoom(look.wheel);
        }
      }

      if (this.input.consumePressed("KeyQ")) this.building.rotatePiece(-1);
      if (this.input.consumePressed("KeyR")) this.building.rotatePiece(1);

      for (let i = 0; i < 8; i++) {
        if (this.input.consumePressed(`Digit${i + 1}`)) {
          const slot = this.inventory.slots[i];
          if (slot && (ITEMS[slot.itemId]?.food || ITEMS[slot.itemId]?.category === "mead")) {
            this.player.eatFood(slot.itemId);
          } else {
            this.inventory.selectHotbar(i);
          }
        }
      }

      if (this.input.consumePressed("KeyF")) {
        if (this.player.activateForsakenPower()) {
          this.audio.playSfx("boss", this.charPhysics.currPos);
        }
      }

      const fwd = this.cameraRig.getForwardVectorXZ();
      const right = this.cameraRig.getRightVectorXZ();

      if (this.player.activeShip) {
        // Sailing Helm Input
        if (this.input.consumePressed("KeyW")) {
          this.player.activeShip.controller.sailState = Math.min(
            3,
            this.player.activeShip.controller.sailState + 1
          ) as 0 | 1 | 2 | 3;
        }
        if (this.input.consumePressed("KeyS")) {
          this.player.activeShip.controller.sailState = Math.max(
            0,
            this.player.activeShip.controller.sailState - 1
          ) as 0 | 1 | 2 | 3;
        }
        const rud =
          (this.input.isDown("KeyD") ? 1 : 0) - (this.input.isDown("KeyA") ? 1 : 0);
        this.player.activeShip.controller.rudderInput = rud;
      } else {
        const moveF =
          (this.input.isDown("KeyW") || this.input.isDown("ArrowUp") ? 1 : 0) -
          (this.input.isDown("KeyS") || this.input.isDown("ArrowDown") ? 1 : 0);
        const moveR =
          (this.input.isDown("KeyD") ? 1 : 0) - (this.input.isDown("KeyA") ? 1 : 0);
        const rawX = fwd.x * moveF + right.x * moveR;
        const rawZ = fwd.z * moveF + right.z * moveR;
        const len = Math.hypot(rawX, rawZ);
        if (len > 0.01) {
          wishDirX = rawX / len;
          wishDirZ = rawZ / len;
          this.player.yawRad = Math.atan2(-wishDirX, -wishDirZ);
        }

        sneaking = this.input.isDown("ControlLeft") || this.input.isDown("ControlRight");
        sprinting =
          (this.input.isDown("ShiftLeft") || this.input.isDown("ShiftRight")) &&
          len > 0.1 &&
          this.player.stamina > 2;
        const rmbPressed = this.input.consumeMousePressed(2);
        if (this.combat.bowDrawing && rmbPressed) {
          this.combat.cancelBowDraw();
          this.player.blocking = false;
        } else {
          this.player.blocking =
            (!this.combat.bowDrawing && this.input.isMouseDown(2)) || this.input.isDown("KeyK");
          if (rmbPressed || this.input.consumePressed("KeyK")) {
            this.player.blockStartMs = performance.now();
          }
        }
        if (this.input.consumePressed("Space")) {
          if (this.player.blocking) dodgeQueued = true;
          else jumpQueued = true;
        }
        if (this.input.consumePressed("KeyV")) {
          dodgeQueued = true;
        }
      }
    }

    // Dodge roll burst
    if (dodgeQueued && this.player.dodgeTimer <= 0 && this.player.stamina >= 15) {
      this.player.stamina -= 15;
      this.player.dodgeTimer = 0.55;
      this.player.iFramesTimer = 0.35;
      this.player.playActionAnim("Dodge_Roll");
      this.network.broadcastPlayerAction(PlayerActionId.DODGE_ROLL);
      const fwd = this.cameraRig.getForwardVectorXZ();
      this.charPhysics.teleport(
        this.charPhysics.currPos.x + fwd.x * 2.2,
        this.charPhysics.currPos.y + 0.15,
        this.charPhysics.currPos.z + fwd.z * 2.2
      );
      this.hud.addToast("Dodge Roll!");
    }

    const pos = this.charPhysics.currPos;
    let curGroundY = 0;
    let curBiome = BiomeId.Meadows;
    if (!this.isGmMap) {
      this.streamer.sampler.sampleBiomeAndHeightInto(pos.x, pos.z, this.playerSampleBuf);
      curGroundY = this.playerSampleBuf[0];
      curBiome = this.playerSampleBuf[1];
    }
    const moveSpeedBase = sneaking ? 3.0 : sprinting ? 8.2 : 5.2;
    const speedMult =
      this.stats.getStat("moveSpeedMult") *
      (1 + (this.stats.skills[SkillId.Running].level / 100) * 0.25);
    const moveSpeed = moveSpeedBase * speedMult;

    // Hammer Build Preview + Left/Right Click Actions (cast ray from actual camera crosshair like Godot!)
    const isHammer = this.isHammerEquipped();
    const fwdXZ = this.cameraRig.getForwardVectorXZ();
    this.gameRenderer.camera.getWorldDirection(this.camDirTmp);
    const camOrigin = {
      x: this.gameRenderer.camera.position.x,
      y: this.gameRenderer.camera.position.y,
      z: this.gameRenderer.camera.position.z,
    };
    const camDir = {
      x: this.camDirTmp.x,
      y: this.camDirTmp.y,
      z: this.camDirTmp.z,
    };
    const preview =
      isHammer && this.hud.activeModal === "none"
        ? this.building.computePlacementPreview(
            camOrigin,
            camDir,
            (wx, wz) => (this.isGmMap ? 0 : this.streamer.sampler.sampleBiomeAndHeight(wx, wz)[0]),
            (wx, wz) => (this.isGmMap ? 0 : sampleOceanHeight(wx, wz, this.worldTime, this.stormIntensity)),
            pos,
            this.noCost
          )
        : undefined;
    this.building.updateGhostVisual(isHammer && this.hud.activeModal === "none", preview);

    const equippedWeaponDef = this.inventory.equippedWeaponId
      ? ITEMS[this.inventory.equippedWeaponId]?.weapon
      : null;
    const isBowEquipped = Boolean(equippedWeaponDef?.isBow);

    if (this.hud.activeModal === "none") {
      const primaryClick = this.input.consumeMousePressed(0);
      const secondaryClick = this.input.consumeMousePressed(1);

      if (isBowEquipped && !this.player.activeShip) {
        if (primaryClick && !this.combat.bowDrawing) {
          this.combat.beginBowDraw(this.player);
        }
        if (this.combat.bowDrawing) {
          if (this.charPhysics.swimming) {
            this.combat.cancelBowDraw();
          } else if (!this.input.isMouseDown(0)) {
            if (this.combat.releaseBowShot(this.player, pos, camOrigin, camDir)) {
              this.player.playActionAnim("Bow_Shoot");
              this.network.broadcastPlayerAction(PlayerActionId.BOW_SHOOT);
            }
          } else {
            this.player.yawRad = this.cameraRig.yaw;
            if (this.combat.stepBowDraw(simDt, this.player, pos, camOrigin, camDir)) {
              this.player.playActionAnim("Bow_Shoot");
              this.network.broadcastPlayerAction(PlayerActionId.BOW_SHOOT);
            }
          }
        }
      } else {
        if (this.combat.bowDrawing) this.combat.cancelBowDraw();
        if (primaryClick) {
          if (isHammer && preview) {
            this.tryPlaceBuildingPiece(preview);
          } else {
            if (equippedWeaponDef?.isCrossbow) {
              this.player.playActionAnim("Bow_Shoot");
              this.network.broadcastPlayerAction(PlayerActionId.BOW_SHOOT);
            } else if (equippedWeaponDef?.isStaff) {
              this.player.playActionAnim("Cast_Magic");
              this.network.broadcastPlayerAction(PlayerActionId.CAST_MAGIC);
            } else {
              this.comboStep = (this.comboStep % 3) + 1;
              this.player.playActionAnim(`Attack_${this.comboStep}`);
              this.network.broadcastPlayerAction(this.comboStep as PlayerActionId);
            }
            this.combat.performPrimaryOrSecondaryAttack(
              this.player,
              pos,
              fwdXZ,
              false,
              undefined,
              camOrigin,
              camDir
            );
          }
        } else if (secondaryClick) {
          this.player.playActionAnim("Attack_Heavy");
          this.network.broadcastPlayerAction(PlayerActionId.ATTACK_HEAVY);
          this.combat.performPrimaryOrSecondaryAttack(
            this.player,
            pos,
            fwdXZ,
            true,
            undefined,
            camOrigin,
            camDir
          );
        }
      }

      if (isHammer && (this.input.consumeMousePressed(2) || this.input.consumePressed("KeyX"))) {
        this.tryDismantleNearestPiece(pos);
      }
    } else if (this.combat.bowDrawing) {
      this.combat.cancelBowDraw();
    }

    // Interact [E] Check (throttled to 10Hz to avoid 60Hz world scanning allocations)
    this.promptAccum += realDt;
    if (this.promptAccum >= 0.1) {
      this.promptAccum %= 0.1;
      this.cachedPrompt = this.computeContextPrompt(pos);
    }
    const prompt = this.cachedPrompt;
    if (this.hud.activeModal === "none" && this.input.consumePressed("KeyE")) {
      this.handleInteract(pos);
      this.cachedPrompt = this.computeContextPrompt(pos);
      this.promptAccum = 0;
    }

    // Fixed 60Hz Rapier Physics Step
    this.physicsWorld.stepFrame(simDt, (fixedDt) => {
      if (this.player.activeShip) {
        const st = this.player.activeShip.body.translation();
        const sr = this.player.activeShip.body.rotation();
        const sternOffset = new THREE.Vector3(
          0,
          0.75,
          this.player.activeShip.controller.config.halfExtents[2] * 0.52
        ).applyQuaternion(new THREE.Quaternion(sr.x, sr.y, sr.z, sr.w));
        this.charPhysics.teleport(st.x + sternOffset.x, st.y + sternOffset.y, st.z + sternOffset.z);
      } else {
        let jumpOk = false;
        if (jumpQueued && this.charPhysics.grounded && this.player.stamina >= 8) {
          const jCost = 8 * this.stats.getStat("sprintJumpCostMult");
          this.player.stamina -= jCost;
          this.player.stats.gainSkillXp(SkillId.Jumping, 1.5, this.player.status.restedSec > 0);
          jumpOk = true;
          jumpQueued = false;
        }
        const zoneKey = `${Math.floor(pos.x / ZONE_SIZE)},${Math.floor(pos.z / ZONE_SIZE)}`;
        const ready = this.isGmMap || this.streamer.physicsStreamer.hasZone(zoneKey);
        this.charPhysics.step(
          fixedDt,
          wishDirX,
          wishDirZ,
          moveSpeed,
          jumpOk,
          this.worldTime,
          this.stormIntensity,
          curGroundY,
          ready
        );
      }

      this.building.stepFixed(
        fixedDt,
        this.worldTime,
        this.stormIntensity,
        windDirX,
        windDirZ
      );
    });

    if (this.charPhysics.lastFallDamage > 0 && !this.godMode) {
      this.player.applyDamage(this.charPhysics.lastFallDamage);
      this.combat.spawnDamageNumber(pos.x, pos.y + 1.8, pos.z, `-${this.charPhysics.lastFallDamage}`, "#ff6655");
    }
    if (this.godMode) {
      this.player.hp = this.stats.getStat("maxHp");
      this.player.stamina = this.stats.getStat("maxStamina");
    }

    // Exertion stamina drain
    const exerting = sprinting || this.charPhysics.swimming;
    if (sprinting) {
      const sCost = 9 * this.stats.getStat("sprintJumpCostMult") * simDt;
      this.player.stamina = Math.max(0, this.player.stamina - sCost);
      this.player.stats.gainSkillXp(SkillId.Running, simDt * 1.4, this.player.status.restedSec > 0);
    }
    if (this.charPhysics.swimming) {
      this.player.stamina = Math.max(0, this.player.stamina - 6 * simDt);
      this.player.stats.gainSkillXp(SkillId.Swimming, simDt * 1.6, this.player.status.restedSec > 0);
      if (this.player.stamina <= 0) {
        this.player.applyDamage(4 * simDt);
      }
    }

    // Smoke 10Hz step & 0.5s player suffocation check
    this.smokeTickAccum += simDt;
    if (this.smokeTickAccum >= 0.1) {
      this.smokeTickAccum %= 0.1;
      this.smokeSim.step(0.1, windDirX, windDirZ, this.gameRenderer.camera.position);
    }
    this.smokeHeadCheckAccum += simDt;
    if (this.smokeHeadCheckAccum >= 0.5) {
      this.smokeHeadCheckAccum %= 0.5;
      this.inSmokeNow = this.smokeSim.isPlayerInSmoke(pos.x, pos.y + 1.6, pos.z);
    }

    const inFreezingBiome =
      curBiome === BiomeId.Mountain || curBiome === BiomeId.DeepNorth;
    this.player.stepSurvival(
      simDt,
      pos,
      exerting,
      this.charPhysics.swimming,
      curBiome === BiomeId.Swamp,
      isNight,
      inFreezingBiome,
      this.inSmokeNow,
      this.building
    );

    // AI & Boss step (reuse firePositionsBuf to avoid per-frame array allocations)
    this.firePositionsBuf.length = 0;
    for (const b of this.building.buildings.values()) {
      if (b.fireLit && !b.fireSmothered) {
        this.firePositionsBuf.push({ x: b.pos.x, z: b.pos.z });
      }
    }
    this.creatures.step(
      simDt,
      pos,
      sneaking,
      this.firePositionsBuf,
      isNight,
      (c, dmg) => {
        if (!this.godMode) this.combat.resolveIncomingAttack(this.player, dmg, c, c.pos);
      },
      this.network.isWorldAuthority(),
      !this.isGmMap,
      this.isGmMap ? 0 : null
    );
    this.bossSystem.stepBoss(simDt, pos, (boss, dmg) => {
      if (!this.godMode) this.combat.resolveIncomingAttack(this.player, dmg, undefined, boss.pos);
    }, this.isGmMap ? 0 : null);
    this.combat.step(simDt, this.player);
    this.gmArena?.update(realDt);

    // Interpolated render transforms
    const interpPos = this.charPhysics.getInterpolatedFeetPos(this.physicsWorld.alpha);
    this.player.updateVisualRig(
      realDt,
      interpPos,
      Math.hypot(this.charPhysics.velocity.x, this.charPhysics.velocity.z),
      { swimming: this.charPhysics.swimming, sprinting, sneaking, bowAiming: this.combat.bowDrawing }
    );
    this.player.updateNockedArrowVisual(this.combat.bowDrawing, this.combat.bowCharge, this.cameraRig.pitch);
    this.hud.updateBowCrosshair(this.combat.bowDrawing, this.combat.bowCharge);
    this.building.syncVisuals(realDt);

    // Footstep SFX
    if (Math.hypot(wishDirX, wishDirZ) > 0.2 && this.charPhysics.grounded) {
      this.footstepAccum += realDt * (sprinting ? 2.6 : 1.7);
      if (this.footstepAccum >= 1) {
        this.footstepAccum = 0;
        this.audio.playSfx("footstep", interpPos);
      }
    }

    // Remote WebRTC peer visual interpolation + 3-tier GLB animations
    for (const rp of this.remotePeers.values()) {
      rp.pos.lerp(rp.targetPos, 1 - Math.exp(-15 * realDt));
      rp.mesh.position.copy(rp.pos);
      rp.mesh.rotation.y = rp.yawRad;
      const spd = Math.hypot(rp.vel.x, rp.vel.z);
      rp.rig.update(realDt, spd, {
        swimming: (rp.flags & PlayerStateFlag.SWIMMING) !== 0,
        sprinting: (rp.flags & PlayerStateFlag.SPRINTING) !== 0,
        sneaking: (rp.flags & PlayerStateFlag.CROUCHING) !== 0,
        blocking: (rp.flags & PlayerStateFlag.BLOCKING) !== 0,
        bowAiming: (rp.flags & PlayerStateFlag.BOW_DRAWN) !== 0,
      });
    }

    // Stream Terrain & Update Atmosphere (skip world terrain streaming in GM Test Arena)
    if (!this.isGmMap) {
      this.streamer.update(interpPos.x, interpPos.z, this.worldTime, this.stormIntensity);
      this.terrainEditor.update();
    }
    this.cameraRig.update(realDt, interpPos, {
      aiming: this.combat.bowDrawing,
      charge01: this.combat.bowCharge,
    });

    this.gameRenderer.updateAtmosphere(interpPos, {
      timeOfDay01: dayProgress,
      stormIntensity: this.stormIntensity,
      biome: curBiome,
      inMistlands: curBiome === BiomeId.Mistlands,
      hasWisplight: this.inventory.hasWisplight(),
    });
    this.audio.updateMusicContext(
      curBiome,
      Boolean(this.bossSystem.activeBoss),
      Boolean(this.player.activeShip)
    );

    // Godot V2 Wire-Compatible WebRTC 20Hz sync
    let stateFlags = PlayerStateFlag.NONE;
    if (this.charPhysics.grounded) stateFlags |= PlayerStateFlag.GROUNDED;
    if (sprinting) stateFlags |= PlayerStateFlag.SPRINTING;
    if (sneaking) stateFlags |= PlayerStateFlag.CROUCHING;
    if (this.player.blocking) stateFlags |= PlayerStateFlag.BLOCKING;
    if (this.combat.bowDrawing) stateFlags |= PlayerStateFlag.BOW_DRAWN;
    if (this.charPhysics.swimming) stateFlags |= PlayerStateFlag.SWIMMING;
    if (this.player.activeShip) stateFlags |= PlayerStateFlag.ON_SHIP;
    if (this.player.hp <= 0) stateFlags |= PlayerStateFlag.DEAD;

    let visualBuffs = VisualBuffFlag.NONE;
    if (this.player.magicShieldHp > 0) visualBuffs |= VisualBuffFlag.BUBBLE_SHIELD;
    if (this.player.forsakenPowerActiveSec > 0) visualBuffs |= VisualBuffFlag.FORSAKEN_ACTIVE;
    if (this.player.status.freezing) visualBuffs |= VisualBuffFlag.FROSTED;

    this.network.step(
      realDt,
      this.buildWorldClockDict(),
      () => ({
        state: {
          x: this.charPhysics.currPos.x,
          y: this.charPhysics.currPos.y,
          z: this.charPhysics.currPos.z,
          vx: this.charPhysics.velocity.x,
          vy: this.charPhysics.velocity.y,
          vz: this.charPhysics.velocity.z,
          yaw: this.player.yawRad,
          fl: stateFlags,
          zx: Math.floor(this.charPhysics.currPos.x / ZONE_SIZE),
          zy: Math.floor(this.charPhysics.currPos.z / ZONE_SIZE),
          ...(this.player.activeShip
            ? { ship: `ship_${this.player.activeShip.zdoId}`, lx: 0, ly: 0.8, lz: 0, lyaw: 0 }
            : {}),
        },
        publicStatus: {
          hp: Math.round(this.player.hp),
          mhp: Math.round(this.stats.getStat("maxHp")),
          eq: [
            this.inventory.equippedWeaponId || "",
            this.inventory.equippedShieldId || "",
            this.inventory.equippedHeadId || "",
          ],
          st: 0,
          pvp: this.player.status.pvpEnabled,
          bf: visualBuffs,
          pfl: stateFlags & PERSISTENT_POSTURE_MASK,
        },
      }),
      () => this.buildHostEntitySnapshots()
    );

    // Evaluate 45-task Viking Saga progression (2Hz)
    this.sagaEvalAccum += realDt;
    if (this.sagaEvalAccum >= 0.5) {
      this.sagaEvalAccum = 0;
      const defeatedIds = new Set([...this.bossSystem.defeatedBosses].map((i) => FORSAKEN_BOSSES[i]?.godotId || ""));
      const hungIds = new Set([...this.bossSystem.hungBosses].map((i) => FORSAKEN_BOSSES[i]?.godotId || ""));
      const newlyDone = this.saga.evaluate({
        countItem: (id) => this.inventory.countItem(id),
        foodCount: this.player.foods.length,
        rested: this.player.status.restedSec > 0,
        defeatedBossIds: defeatedIds,
        hungBossIds: hungIds,
        discoveredAltarCount: this.bossSystem.discoveredBossAltars.size,
      });
      for (const t of newlyDone) {
        this.hud.addToast(`Saga Complete: ${t.title}!`);
      }
      this.hud.updateTaskTracker(this.saga.getActiveTasks(3), this.saga.completedIds.size, SAGA_TASKS.length);
    }

    // Autosave throttled every 60s when not fighting a boss (skip redundant serialization if unchanged)
    this.saveManager.tickAutosave(
      realDt,
      Boolean(this.bossSystem.activeBoss),
      () => {
        const sig = `${Math.round(pos.x)}:${Math.round(pos.z)}:${this.building.buildings.size}:${this.building.ships.size}:${this.streamer.choppedTreeIds.size}:${this.streamer.collectedPickupIds.size}:${this.exploredZones.size}`;
        if (sig === this.lastAutosaveSig) return;
        this.lastAutosaveSig = sig;
        this.saveManager
          .saveBundle(this.captureWorldDelta(), this.captureProfile())
          .catch(() => {});
      }
    );

    // Update HUD
    this.hud.updateHud(
      realDt,
      this.player,
      curBiome,
      dayCount,
      this.windAngleRad,
      prompt,
      this.bossSystem.activeBoss,
      this.creatures.creatures.values(),
      this.combat.floatingNumbers,
      this.gameRenderer.camera,
      this.streamer.sampler,
      this.network.roomCode,
      this.network.connectedPeerCount,
      this.buildRemotePlayerHudInfos()
    );

    this.input.endFrame();
  }

  private isHammerEquipped(): boolean {
    return this.inventory.equippedWeaponId === "hammer";
  }

  private tryPlaceBuildingPiece(preview: {
    pos: { x: number; y: number; z: number };
    rotRad: number;
    valid: boolean;
    reason?: string;
  }): void {
    if (!preview.valid) {
      this.hud.addToast(preview.reason || "Cannot place here");
      return;
    }
    const piece = this.building.selectedPiece;
    if (!this.noCost) {
      for (const [itemId, need] of Object.entries(piece.cost)) {
        if (this.inventory.countItem(itemId) < need) {
          this.hud.addToast(`Missing ${ITEMS[itemId]?.name || itemId}`);
          return;
        }
      }
      for (const [itemId, need] of Object.entries(piece.cost)) {
        this.inventory.removeItem(itemId, need);
      }
    }

    const res = this.building.placePiece(
      piece.pieceTypeId,
      preview.pos,
      this.building.rotStep
    );
    if (res) {
      this.lastBuildPos = { ...preview.pos };
      this.saga.recordEvent("piece_placed", piece.id);
      this.audio.playSfx("build", preview.pos);
      this.network.broadcastWorldDelta("place_building", {
        uid: `b_${res.zdoId}`,
        piece_id: piece.godotId || piece.id,
        pos: [gdFloat(preview.pos.x), gdFloat(preview.pos.y - piece.size[1] * 0.5), gdFloat(preview.pos.z)],
        rot_y: gdFloat((this.building.rotStep * Math.PI) / 8),
      });
    }
  }

  private tryDismantleNearestPiece(pos: { x: number; y: number; z: number }): void {
    let bestId = -1;
    let bestDist = 5.0;
    for (const b of this.building.buildings.values()) {
      const d = Math.hypot(b.pos.x - pos.x, b.pos.y - pos.y, b.pos.z - pos.z);
      if (d < bestDist) {
        bestDist = d;
        bestId = b.zdoId;
      }
    }
    if (bestId === -1) return;
    const targetRef = this.building.buildings.get(bestId);
    const removedUid = targetRef?.uid || `b_${bestId}`;
    const removed = this.building.removePiece(bestId);
    if (removed) {
      for (const [itemId, qty] of Object.entries(removed.cost)) {
        this.inventory.addItem(itemId, qty);
      }
      this.audio.playSfx("build", pos);
      this.network.broadcastWorldDelta("remove_building", { uid: removedUid });
    }
  }

  private computeContextPrompt(pos: { x: number; y: number; z: number }): string | null {
    if (this.player.activeShip) return "[E] Disembark Ship";

    if (this.gmArena) {
      const pad = this.gmArena.findNearestPad(pos.x, pos.z);
      if (pad) return pad.prompt;
    }

    for (let i = 0; i < this.player.gravestones.length; i++) {
      const g = this.player.gravestones[i];
      const dx = g.pos.x - pos.x;
      const dz = g.pos.z - pos.z;
      if (dx * dx + dz * dz <= 10.24) {
        return "[E] Recover Gravestone";
      }
    }
    for (const ship of this.building.ships.values()) {
      const st = ship.body.translation();
      const dx = st.x - pos.x;
      const dz = st.z - pos.z;
      if (dx * dx + dz * dz <= 20.25) {
        return `[E] Take Helm (${ship.controller.config.name})`;
      }
    }
    const czX = Math.floor(pos.x / ZONE_SIZE);
    const czZ = Math.floor(pos.z / ZONE_SIZE);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.streamer.getDetailChunk(`${czX + dx},${czZ + dz}`);
        if (!chunk) continue;
        for (let i = 0; i < chunk.pickups.length; i++) {
          const p = chunk.pickups[i];
          if (p.collected) continue;
          const px = p.data.x - pos.x;
          const pz = p.data.z - pos.z;
          if (px * px + pz * pz <= 6.76) {
            return `[E] Pick ${ITEMS[p.data.item]?.name || p.data.item}`;
          }
        }
        for (let i = 0; i < chunk.vegvisirs.length; i++) {
          const v = chunk.vegvisirs[i];
          const vx = v.data.x - pos.x;
          const vz = v.data.z - pos.z;
          if (vx * vx + vz * vz <= 10.24) {
            const boss = FORSAKEN_BOSSES[v.data.targetBossIndex];
            return `[E] Read Vegvisir (${boss.name})`;
          }
        }
        for (let i = 0; i < chunk.altars.length; i++) {
          const a = chunk.altars[i];
          const ax = a.data.x - pos.x;
          const az = a.data.z - pos.z;
          if (ax * ax + az * az <= 20.25) {
            const boss = FORSAKEN_BOSSES[a.data.bossIndex];
            return `[E] Summon ${boss.name} (${boss.offeringCount}x ${ITEMS[boss.offeringItem]?.name})`;
          }
        }
      }
    }
    for (const b of this.building.buildings.values()) {
      const bx = b.pos.x - pos.x;
      const by = b.pos.y - pos.y;
      const bz = b.pos.z - pos.z;
      if (bx * bx + by * by + bz * bz <= 9.0) {
        const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
        if (def?.isDoor) return `[E] ${b.doorOpen ? "Close" : "Open"} ${def.name}`;
        if (def?.isWorkbench || def?.isForge || def?.isCauldron || def?.isStonecutter || def?.isBlackForge || def?.isArtisan || def?.id === "cooking_station") {
          return `[E] Use ${def.name}`;
        }
        if (def?.isProcessor) return `[E] Use ${def.name}`;
        if (def?.isBeehive) return "[E] Check Beehive";
        if (def?.isChest) return "[E] Open Chest";
        if (def?.isBed) return "[E] Claim Bed & Sleep";
        if (def?.isPortal) return `[E] Step Through Portal (${b.portalTag || "HOME"})`;
      }
    }
    if (pos.x * pos.x + pos.z * pos.z <= 169) {
      for (const boss of FORSAKEN_BOSSES) {
        if (
          this.inventory.countItem(boss.trophyItem) > 0 ||
          this.bossSystem.hungBosses.has(boss.index)
        ) {
          return `[E] Hang / Equip ${boss.name} Trophy`;
        }
      }
    }
    return null;
  }

  private handleInteract(pos: { x: number; y: number; z: number }): void {
    if (this.player.activeShip) {
      this.player.activeShip.controller.sailState = 0;
      this.player.activeShip = null;
      this.hud.addToast("Disembarked vessel");
      return;
    }

    if (this.gmArena) {
      const pad = this.gmArena.findNearestPad(pos.x, pos.z);
      if (pad) {
        pad.onInteract();
        return;
      }
    }

    for (const g of this.player.gravestones) {
      if (Math.hypot(g.pos.x - pos.x, g.pos.z - pos.z) <= 3.2) {
        this.player.lootGravestone(g.zdoId);
        return;
      }
    }

    for (const ship of this.building.ships.values()) {
      const st = ship.body.translation();
      if (Math.hypot(st.x - pos.x, st.z - pos.z) <= 4.5) {
        this.player.activeShip = ship;
        this.hud.addToast(`Commanding ${ship.controller.config.name}`);
        return;
      }
    }

    for (const chunk of this.streamer.getAllDetailChunks()) {
      for (const p of chunk.pickups) {
        if (!p.collected && Math.hypot(p.data.x - pos.x, p.data.z - pos.z) <= 2.6) {
          this.streamer.collectPickup(p);
          this.inventory.addItem(p.data.item, p.data.qty);
          this.audio.playSfx("pickup", p.data);
          this.hud.addToast(`+${p.data.qty} ${ITEMS[p.data.item]?.name || p.data.item}`);
          return;
        }
      }
      for (const v of chunk.vegvisirs) {
        if (Math.hypot(v.data.x - pos.x, v.data.z - pos.z) <= 3.2) {
          const loc = this.bossSystem.discoverBossAltar(v.data.targetBossIndex);
          const boss = FORSAKEN_BOSSES[v.data.targetBossIndex];
          this.mapPins.push({
            id: `boss-${boss.index}`,
            label: boss.name,
            x: Math.round(loc.x),
            z: Math.round(loc.z),
            kind: "boss",
          });
          this.audio.playSfx("ui");
          this.hud.addToast(`${boss.name} Altar marked on Map (${Math.round(loc.x)}, ${Math.round(loc.z)})`);
          return;
        }
      }
      for (const a of chunk.altars) {
        if (Math.hypot(a.data.x - pos.x, a.data.z - pos.z) <= 4.5) {
          const res = this.bossSystem.summonBoss(
            a.data.bossIndex,
            a.data,
            this.inventory
          );
          if (res.ok && res.boss) {
            this.audio.playSfx("boss", a.data);
            this.hud.addToast(`${res.boss.def.name} has been summoned!`);
          } else if (res.reason) {
            this.hud.addToast(res.reason);
          }
          return;
        }
      }
    }

    for (const b of this.building.buildings.values()) {
      if (Math.hypot(b.pos.x - pos.x, b.pos.y - pos.y, b.pos.z - pos.z) <= 3.0) {
        const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
        if (def?.isDoor) {
          const isOpen = this.building.toggleDoor(b.zdoId);
          if (isOpen !== null) {
            this.audio.playSfx("build", b.pos);
            this.network.broadcastWorldDelta("toggle_door", { uid: b.uid || `b_${b.zdoId}`, open: isOpen });
          }
          return;
        }
        if (def?.isWorkbench || def?.isForge || def?.isCauldron || def?.isStonecutter || def?.isBlackForge || def?.isArtisan || def?.id === "cooking_station") {
          const stId = def.isWorkbench
            ? "workbench"
            : def.isForge
              ? "forge"
              : def.isCauldron
                ? "cauldron"
                : def.isStonecutter
                  ? "stonecutter"
                  : def.isBlackForge
                    ? "black_forge"
                    : def.isArtisan
                      ? "artisan"
                      : "campfire";
          const nearby = this.building.getNearbyStations(pos.x, pos.y, pos.z);
          nearby.add(stId);
          this.audio.playSfx("ui");
          this.saga.recordEvent("station_opened", stId);
          this.hud.setModal("inventory", this.player, nearby, undefined, undefined, undefined, undefined, undefined, undefined, {
            id: stId,
            name: def.name,
          });
          return;
        }
        if (def?.isProcessor || def?.isBeehive) {
          const msg = this.building.interactProcessorOrBeehive(b.zdoId, this.inventory, this.worldTime);
          if (msg) {
            this.audio.playSfx("ui");
            this.hud.addToast(msg);
          }
          return;
        }
        if (def?.isChest) {
          const chest = this.building.chests.get(b.zdoId);
          if (chest) this.hud.setModal("chest", this.player, undefined, undefined, undefined, undefined, chest);
          return;
        }
        if (def?.isBed) {
          this.player.spawnPoint = { x: b.pos.x, y: b.pos.y + 0.7, z: b.pos.z };
          this.worldTime += 420; // Advance toward morning
          this.saveManager
            .saveBundle(this.captureWorldDelta(), this.captureProfile())
            .catch(() => {});
          this.hud.addToast("Spawn point set & world saved!");
          return;
        }
        if (def?.isPortal) {
          if (this.inventory.hasNonTeleportableItems()) {
            this.hud.addToast("An item prevents you from teleporting");
            return;
          }
          const dest = this.building.findMatchingPortal(b.zdoId);
          if (dest) {
            this.charPhysics.teleport(dest.pos.x, dest.pos.y + 0.6, dest.pos.z + 1.5);
            this.hud.addToast("Teleported!");
          } else {
            this.hud.addToast("No paired Portal found");
          }
          return;
        }
      }
    }

    if (Math.hypot(pos.x, pos.z) <= 13) {
      for (const boss of FORSAKEN_BOSSES) {
        if (
          this.inventory.countItem(boss.trophyItem) > 0 ||
          this.bossSystem.hungBosses.has(boss.index)
        ) {
          const res = this.bossSystem.hangTrophyAtSacrificialStones(
            boss.index,
            this.inventory,
            this.player
          );
          if (res.ok) {
            this.audio.playSfx("boss", pos);
            this.hud.addToast(`Equipped Forsaken Power: ${boss.powerName}`);
            return;
          }
        }
      }
    }
  }

  private captureWorldDelta(): WorldDeltaSaveData {
    const zoneHeightDeltas: WorldDeltaSaveData["zoneHeightDeltas"] = [];
    for (const [key, rec] of this.streamer.zoneHeightDeltas) {
      const pathIndices: Array<[number, number]> = [];
      for (let i = 0; i < rec.pathWeights.length; i++) {
        if (rec.pathWeights[i] > 0) pathIndices.push([i, Math.round(rec.pathWeights[i] * 255)]);
      }
      zoneHeightDeltas.push({
        key,
        deltas: [...rec.deltas.entries()],
        pathIndices,
      });
    }
    const carvedOreVoxels: Record<string, string[]> = {};
    for (const [zdoId, set] of this.streamer.carvedOreVoxels) {
      carvedOreVoxels[String(zdoId)] = [...set];
    }

    return {
      version: SAVE_VERSION,
      worldSeed: this.worldSeedStr,
      worldTime: this.worldTime,
      dayCount: Math.floor(this.worldTime / this.dayLengthSec) + 1,
      defeatedBosses: [...this.bossSystem.defeatedBosses],
      hungBosses: [...this.bossSystem.hungBosses],
      discoveredBossAltars: [...this.bossSystem.discoveredBossAltars],
      choppedTreeIds: [...this.streamer.choppedTreeIds],
      collectedPickupIds: [...this.streamer.collectedPickupIds],
      carvedOreVoxels,
      zoneHeightDeltas,
      buildings: [...this.building.buildings.values()].map((b) => ({
        zdoId: b.zdoId,
        pieceTypeId: b.pieceTypeId,
        pos: b.pos,
        rotStep: b.rotStep,
        portalTag: b.portalTag,
      })),
      chests: [...this.building.chests.values()],
      ships: [...this.building.ships.values()].map((s) => {
        const t = s.body.translation();
        return { zdoId: s.zdoId, kind: s.kind, pos: { x: t.x, y: t.y, z: t.z }, yawRad: 0 };
      }),
    };
  }

  private captureProfile(): ProfileSaveData {
    return {
      version: SAVE_VERSION,
      name: this.player.name,
      pos: { ...this.charPhysics.currPos },
      spawnPoint: { ...this.player.spawnPoint },
      hp: this.player.hp,
      stamina: this.player.stamina,
      eitr: this.player.eitr,
      slots: this.inventory.slots.map((s) => (s ? { ...s } : null)),
      equipped: {
        weapon: this.inventory.equippedWeaponId,
        shield: this.inventory.equippedShieldId,
        chest: this.inventory.equippedChestId,
        cape: this.inventory.equippedCapeId,
        utility: this.inventory.equippedUtilityId,
      },
      foods: this.player.foods.map((f) => ({ ...f })),
      skills: this.stats.exportSkills(),
      discoveredRecipes: [...this.inventory.discoveredRecipes],
      activeForsakenPowerIdx: this.player.activeForsakenPowerIdx,
      exploredZones: [...this.exploredZones],
      mapPins: [...this.mapPins],
    };
  }

  private applyWorldDelta(w: WorldDeltaSaveData): void {
    this.worldTime = w.worldTime || this.worldTime;
    this.bossSystem.defeatedBosses = new Set(w.defeatedBosses || []);
    this.bossSystem.hungBosses = new Set(w.hungBosses || []);
    this.bossSystem.discoveredBossAltars = new Set(w.discoveredBossAltars || []);
    this.streamer.setHungBosses(this.bossSystem.hungBosses);

    for (const id of w.choppedTreeIds || []) this.streamer.choppedTreeIds.add(id);
    for (const id of w.collectedPickupIds || []) this.streamer.collectedPickupIds.add(id);
    for (const [k, arr] of Object.entries(w.carvedOreVoxels || {})) {
      this.streamer.carvedOreVoxels.set(Number(k), new Set(arr));
    }
    for (const zhd of w.zoneHeightDeltas || []) {
      const pathWeights = new Float32Array(65 * 65);
      for (const [idx, val] of zhd.pathIndices || []) {
        if (idx >= 0 && idx < pathWeights.length) pathWeights[idx] = val / 255;
      }
      this.streamer.zoneHeightDeltas.set(zhd.key, {
        deltas: new Map(zhd.deltas || []),
        pathWeights,
      });
    }

    for (const b of w.buildings || []) {
      if (!this.building.buildings.has(b.zdoId)) {
        const placed = this.building.placePiece(b.pieceTypeId, b.pos, b.rotStep, b.zdoId);
        if (placed && b.portalTag) {
          const ref = this.building.buildings.get(b.zdoId);
          if (ref) ref.portalTag = b.portalTag;
        }
      }
    }
    for (const c of w.chests || []) {
      this.building.chests.set(c.zdoId, c);
    }
    for (const s of w.ships || []) {
      if (!this.building.ships.has(s.zdoId)) {
        this.building.spawnShip(s.zdoId, s.kind as "raft" | "karve" | "longship" | "drakkar", s.pos, s.yawRad);
      }
    }
  }

  private applyProfile(p: ProfileSaveData): void {
    this.player.name = p.name;
    this.player.spawnPoint = { ...p.spawnPoint };
    this.inventory.slots = p.slots.map((s) => (s ? { ...s } : null));
    this.inventory.equippedWeaponId = p.equipped.weapon;
    this.inventory.equippedShieldId = p.equipped.shield;
    this.inventory.equippedChestId = p.equipped.chest;
    this.inventory.equippedCapeId = p.equipped.cape;
    this.inventory.equippedUtilityId = p.equipped.utility;
    this.inventory.syncEquipmentModifiers(this.stats);
    this.stats.importSkills(p.skills);
    this.player.foods = p.foods.map((f) => ({ ...f }));
    this.player.syncFoodModifiers();
    this.player.hp = Math.min(this.stats.getStat("maxHp"), p.hp);
    this.player.stamina = Math.min(this.stats.getStat("maxStamina"), p.stamina);
    this.player.eitr = Math.min(this.stats.getStat("maxEitr"), p.eitr);
    this.player.activeForsakenPowerIdx = p.activeForsakenPowerIdx;
    for (const r of p.discoveredRecipes || []) this.inventory.discoveredRecipes.add(r);
    for (const z of p.exploredZones || []) this.exploredZones.add(z);
    this.mapPins = p.mapPins || [];
  }

  private exposeTestApis(): void {
    // threejs-scene-setup / threejs-gltf-loading / threejs-materials-lighting standard verification hooks
    Object.assign(window, {
      renderer: this.gameRenderer.renderer,
      scene: this.gameRenderer.scene,
    });
    Object.defineProperty(window, "mixer", {
      configurable: true,
      get: () => this.player?.glbRig?.mixer ?? null,
    });

    // web-game-playtest skill contract: window.render_game_to_text()
    (window as unknown as Record<string, unknown>).render_game_to_text = () => {
      if (!this.started) {
        return JSON.stringify({ mode: "title", started: false, modal: this.hud.activeModal });
      }
      const pos = this.charPhysics.currPos;
      const [, biome] = this.streamer.sampler.sampleBiomeAndHeight(pos.x, pos.z);
      return JSON.stringify({
        mode: this.isGmMap ? "gm_arena" : "playing",
        started: true,
        isGmMap: this.isGmMap,
        godMode: this.godMode,
        noCost: this.noCost,
        modal: this.hud.activeModal,
        role: this.network.role,
        peerId: this.network.myPeerId,
        roomCode: this.network.roomCode,
        connectedPeers: this.network.connectedPeerCount,
        onlinePlayers: this.network.onlinePlayers.length,
        remotePeerCount: this.remotePeers.size,
        chatCount: this.hud.chatMessageCount,
        biome: BIOME_NAMES_EXPORT[biome] || "Meadows",
        hp: Math.round(this.player.hp),
        maxHp: Math.round(this.stats.getStat("maxHp")),
        stamina: Math.round(this.player.stamina),
        eitr: Math.round(this.player.eitr),
        foodCount: this.player.foods.length,
        wood: this.inventory.countItem("wood"),
        stone: this.inventory.countItem("stone"),
        raspberry: this.inventory.countItem("raspberry"),
        buildingCount: this.building.buildings.size,
        shipCount: this.building.ships.size,
        fallingLogs: this.streamer.fallingLogs.length,
        discoveredAltars: this.bossSystem.discoveredBossAltars.size,
        activeBoss: this.bossSystem.activeBoss?.def.name || null,
        pvp: this.player.status.pvpEnabled,
        x: Math.round(pos.x * 10) / 10,
        y: Math.round(pos.y * 10) / 10,
        z: Math.round(pos.z * 10) / 10,
      });
    };

    (window as unknown as Record<string, unknown>).__VALHEIM_DEBUG__ = {
      getApp: () => this,
      grantItem: (id: string, qty: number) => this.inventory.addItem(id, qty),
      teleport: (x: number, y: number, z: number) => this.charPhysics.teleport(x, y, z),
      saveNow: () =>
        this.saveManager.saveBundle(this.captureWorldDelta(), this.captureProfile()),
      getStats: () => ({
        drawCalls: this.gameRenderer.renderer.info.render.calls,
        frame: this.gameRenderer.renderer.info.frame,
        physicsZones: this.streamer.getLoadedPhysicsCount(),
        lastBuildPos: this.lastBuildPos,
      }),
    };
  }
}

const BIOME_NAMES_EXPORT: Record<number, string> = {
  0: "Meadows",
  1: "Black Forest",
  2: "Swamp",
  3: "Mountain",
  4: "Plains",
  5: "Ocean",
  6: "Mistlands",
  7: "Ashlands",
  8: "Deep North",
};

const app = new ValheimGameApp();
app.boot().catch((err) => {
  console.error("Failed to boot Valheim Web Edition:", err);
});
