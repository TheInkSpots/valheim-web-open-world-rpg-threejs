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
import { StatsAndSkills } from "./gameplay/StatsAndSkills";
import { ChestContainerState, InventoryAndCrafting } from "./gameplay/InventoryAndCrafting";
import { BuildingSystem } from "./gameplay/BuildingSystem";
import { PlayerController } from "./gameplay/PlayerController";
import { CreatureManager } from "./gameplay/CreatureAI";
import { BossSystem } from "./gameplay/BossSystem";
import { CombatSystem } from "./gameplay/CombatSystem";
import { NetworkManager } from "./net/NetworkManager";
import {
  AnimState,
  PLAYER_FLAG,
  SnapshotEntityRecord,
  SnapshotPlayerRecord,
} from "./net/PacketCodec";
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
  BUILD_PIECE_BY_TYPE_ID,
  BiomeId,
  FORSAKEN_BOSSES,
  ITEMS,
  SkillId,
} from "./shared/gameData";
import { hashSeedString } from "./shared/prng";
import { sampleOceanHeight } from "./shared/oceanCpu";
import { ZONE_SIZE } from "./shared/terrainMath";

interface RemotePeerVisual {
  peerId: number;
  name: string;
  mesh: THREE.Group;
  targetPos: THREE.Vector3;
  pos: THREE.Vector3;
  yawRad: number;
  hp: number;
  pvp: boolean;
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

  private remotePeers = new Map<number, RemotePeerVisual>();
  private worldSeedStr = "VALHEIM";
  private worldTime = 600; // Crisp sunlit morning start (dayProgress = 0.33)
  private dayLengthSec = 1800; // 30-min real-time day (README §2)
  private stormIntensity = 0.25;
  private windAngleRad = 0.65;
  private exploredZones = new Set<string>();
  private mapPins: MapPin[] = [];
  private started = false;

  private smokeTickAccum = 0;
  private smokeHeadCheckAccum = 0;
  private footstepAccum = 0;
  private inSmokeNow = false;
  private lastBuildPos: { x: number; y: number; z: number } | null = null;
  private firePositionsBuf: Array<{ x: number; z: number }> = [];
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
      onHostOnline: async (name, seed, wsUrl) => {
        const res = await this.network.hostOnlineRoom(seed, name, wsUrl);
        await this.enterWorld(name, seed, false);
        return res.roomCode;
      },
      onJoinOnline: async (name, roomCode, wsUrl) => {
        const res = await this.network.joinOnlineRoom(roomCode, name, wsUrl);
        await this.enterWorld(name, res.worldSeed, false);
      },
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
          this.audio.playSfx("build", pos);
          this.hud.addToast(`Crafted ${recipeId.replace("_", " ")}`);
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
          this.network.broadcastBossAndPower({
            kind: "power",
            powerIdx: this.player.activeForsakenPowerIdx,
          });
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
              this.network.broadcastContainerTx({
                chestZdoId: chest.zdoId,
                revision: rev,
                slotIndex: i,
                itemId: ITEMS[s.itemId].numId,
                stackDelta: s.qty,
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
          this.network.broadcastContainerTx({
            chestZdoId: chest.zdoId,
            revision: rev,
            slotIndex: chestIdx,
            itemId: ITEMS[s.itemId].numId,
            stackDelta: -s.qty,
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

    this.wireNetworkCallbacks();
    this.exposeTestApis();

    this.canvas.addEventListener("click", () => {
      if (this.started && this.hud.activeModal === "none") {
        this.audio.ensureStarted();
        this.input.requestPointerLock();
      }
    });

    this.gameRenderer.startLoop((dt) => this.frame(dt));
  }

  private async enterWorld(
    playerName: string,
    seedStr: string,
    loadExisting: boolean
  ): Promise<void> {
    this.worldSeedStr = seedStr || "VALHEIM";
    const seedNum = hashSeedString(this.worldSeedStr);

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

    const offsetAngle = this.network.myPeerId * 1.1;
    const offsetRadius = this.network.myPeerId === 0 ? 0 : 2.8;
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

    // Clear any stale remote peer meshes and spawn visuals for everyone already in the room
    for (const rp of this.remotePeers.values()) {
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
      this.inventory.grantStarterLoadout();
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

  private wireNetworkCallbacks(): void {
    this.network.setCallbacks({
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
          }
        }
        for (const [pid, rp] of [...this.remotePeers.entries()]) {
          if (!activeIds.has(pid)) {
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
          this.hud.addToast(`⚔️ ${displayName} entered the server!`);
          this.hud.addChatMessage({
            fromPeerId: -1,
            senderName: "System",
            text: `⚔️ ${displayName} entered the server.`,
            timestamp: Date.now(),
            system: true,
          });
          if (this.network.role === "host") {
            this.network.broadcastZoneDelta(this.captureWorldDelta(), peerId);
          }
        }
      },
      onPeerLeft: (peerId, name) => {
        const rp = this.remotePeers.get(peerId);
        const displayName = name || rp?.name || `Viking ${peerId}`;
        if (rp) {
          this.gameRenderer.scene.remove(rp.mesh);
          this.remotePeers.delete(peerId);
        }
        if (this.started) {
          this.hud.addToast(`${displayName} left the server`);
          this.hud.addChatMessage({
            fromPeerId: -1,
            senderName: "System",
            text: `${displayName} left the server.`,
            timestamp: Date.now(),
            system: true,
          });
        }
      },
      onChatMessage: (msg) => {
        this.hud.addChatMessage(msg);
        if (msg.fromPeerId !== this.network.myPeerId && !msg.system) {
          this.audio.playSfx("ui");
        }
      },
      onPeerStateRelay: (peerId, state) => {
        if (!this.started || peerId === this.network.myPeerId) return;
        let rp = this.remotePeers.get(peerId);
        if (!rp) {
          rp = this.createRemotePeerVisual(peerId, this.network.getPeerName(peerId));
        }
        rp.targetPos.set(state.pos.x, state.pos.y, state.pos.z);
        rp.yawRad = state.yawRad;
        rp.hp = state.hp;
        rp.pvp = Boolean(state.flags & PLAYER_FLAG.PVP);
      },
      onClientInput: (peerId, pkt) => {
        let rp = this.remotePeers.get(peerId);
        if (!rp) {
          rp = this.createRemotePeerVisual(peerId, this.network.getPeerName(peerId));
        }
        rp.targetPos.set(pkt.pos.x, pkt.pos.y, pkt.pos.z);
        rp.yawRad = pkt.yawRad;
        rp.pvp = Boolean(pkt.flags & PLAYER_FLAG.PVP);
      },
      onSnapshot: (snap) => {
        this.worldTime = snap.worldTime;
        for (const p of snap.players) {
          if (p.peerId === this.network.myPeerId) continue;
          let rp = this.remotePeers.get(p.peerId);
          if (!rp) rp = this.createRemotePeerVisual(p.peerId, this.network.getPeerName(p.peerId));
          rp.targetPos.set(p.posX, p.posY, p.posZ);
          rp.yawRad = p.yawRad;
          rp.hp = p.hp;
          rp.pvp = Boolean(p.flags & PLAYER_FLAG.PVP);
        }
      },
      onBuildMutate: (_from, ev) => {
        if (ev.action === 0) {
          if (!this.building.buildings.has(ev.zdoId) && !this.building.ships.has(ev.zdoId)) {
            this.building.placePiece(
              ev.pieceTypeId,
              { x: ev.posX, y: ev.posY, z: ev.posZ },
              ev.rotStep,
              ev.zdoId
            );
          }
        } else if (ev.action === 1) {
          this.building.removePiece(ev.zdoId);
        }
        if (this.network.role === "host") {
          this.network.broadcastBuildMutate(ev);
        }
      },
      onContainerTx: (_from, ev) => {
        const chest = this.building.chests.get(ev.chestZdoId);
        if (!chest) return;
        const item = Array.from(Object.values(ITEMS)).find((i) => i.numId === ev.itemId);
        if (!item) return;
        InventoryAndCrafting.applyContainerTransaction(
          chest,
          ev.revision,
          ev.slotIndex,
          item.id,
          ev.stackDelta
        );
      },
      onZoneDelta: (_from, payload) => {
        if (payload && typeof payload === "object" && "buildings" in payload) {
          this.applyWorldDelta(payload as WorldDeltaSaveData);
        }
      },
      onShadowCheckpoint: (checkpoint) => {
        if (checkpoint && typeof checkpoint === "object" && "buildings" in checkpoint) {
          this.applyWorldDelta(checkpoint as WorldDeltaSaveData);
        }
      },
      getShadowCheckpoint: () => this.captureWorldDelta(),
      onMigrationState: (migrating, newHostId) => {
        this.hud.setMigrationBanner(migrating);
        if (!migrating && newHostId !== undefined) {
          this.hud.addToast(`Host migrated to Viking ${newHostId}`);
        }
      },
    });
  }

  private createRemotePeerVisual(peerId: number, name = `Viking ${peerId}`): RemotePeerVisual {
    const grp = new THREE.Group();
    const capePalette = [0x2a6fb8, 0xb83b2a, 0x2f8f54, 0x8f4bb8, 0xc98b24, 0x2499a8];
    const capeColor = capePalette[peerId % capePalette.length];

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.85 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe3b896, roughness: 0.8 });
    const helmMat = new THREE.MeshStandardMaterial({ color: 0x87909c, metalness: 0.65, roughness: 0.35 });
    const capeMat = new THREE.MeshStandardMaterial({ color: capeColor, roughness: 0.85 });

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.78, 0.38), bodyMat);
    torso.position.y = 1.08;
    torso.castShadow = true;
    grp.add(torso);

    // Distinct colored Viking cape
    const cape = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.92, 0.08), capeMat);
    cape.position.set(0, 1.02, -0.24);
    cape.castShadow = true;
    grp.add(cape);

    // Head & Norse helmet with horns
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 0.38), skinMat);
    head.position.y = 1.68;
    head.castShadow = true;
    grp.add(head);

    const helm = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.2, 8), helmMat);
    helm.position.y = 1.84;
    grp.add(helm);

    const hornGeo = new THREE.ConeGeometry(0.06, 0.28, 5);
    const hornMat = new THREE.MeshStandardMaterial({ color: 0xe6dec8 });
    const leftHorn = new THREE.Mesh(hornGeo, hornMat);
    leftHorn.position.set(-0.26, 1.94, 0);
    leftHorn.rotation.z = 0.65;
    grp.add(leftHorn);

    const rightHorn = new THREE.Mesh(hornGeo, hornMat);
    rightHorn.position.set(0.26, 1.94, 0);
    rightHorn.rotation.z = -0.65;
    grp.add(rightHorn);

    // Limbs & Axe
    const armGeo = new THREE.BoxGeometry(0.18, 0.64, 0.18);
    const leftArm = new THREE.Mesh(armGeo, bodyMat);
    leftArm.position.set(-0.42, 1.05, 0);
    leftArm.castShadow = true;
    grp.add(leftArm);

    const rightArm = new THREE.Mesh(armGeo, bodyMat);
    rightArm.position.set(0.42, 1.05, 0);
    rightArm.castShadow = true;
    grp.add(rightArm);

    const axe = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.72, 0.16),
      new THREE.MeshStandardMaterial({ color: 0xaab4bf, metalness: 0.7, roughness: 0.3 })
    );
    axe.position.set(0.42, 0.9, 0.35);
    axe.rotation.x = Math.PI * 0.35;
    grp.add(axe);

    const legGeo = new THREE.BoxGeometry(0.22, 0.68, 0.22);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x3b2c20, roughness: 0.9 });
    const leftLeg = new THREE.Mesh(legGeo, legMat);
    leftLeg.position.set(-0.17, 0.34, 0);
    leftLeg.castShadow = true;
    grp.add(leftLeg);

    const rightLeg = new THREE.Mesh(legGeo, legMat);
    rightLeg.position.set(0.17, 0.34, 0);
    rightLeg.castShadow = true;
    grp.add(rightLeg);

    const ang = peerId * 1.1;
    const rad = peerId === 0 ? 0 : 2.8;
    const initX = Math.cos(ang) * rad;
    const initZ = 4 + Math.sin(ang) * rad;
    const initY = this.streamer
      ? this.streamer.sampler.sampleBiomeAndHeight(initX, initZ)[0] + 0.5
      : 8;

    grp.position.set(initX, initY, initZ);
    this.gameRenderer.scene.add(grp);

    const rp: RemotePeerVisual = {
      peerId,
      name,
      mesh: grp,
      targetPos: new THREE.Vector3(initX, initY, initZ),
      pos: new THREE.Vector3(initX, initY, initZ),
      yawRad: 0,
      hp: 25,
      pvp: false,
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
    if (!this.started || this.network.migrating) return;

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
    if (this.input.consumePressed("KeyP")) {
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
      const arrowYaw =
        (this.input.isDown("ArrowRight") ? 1 : 0) -
        (this.input.isDown("ArrowLeft") ? 1 : 0);
      this.cameraRig.addYawPitch(
        look.dx * this.cameraRig.sensitivity + arrowYaw * realDt * 2.2,
        look.dy * this.cameraRig.sensitivity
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
        this.player.blocking =
          this.input.isMouseDown(2) || this.input.isDown("KeyK");
        if (this.input.consumeMousePressed(2) || this.input.consumePressed("KeyK")) {
          this.player.blockStartMs = performance.now();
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
      const fwd = this.cameraRig.getForwardVectorXZ();
      this.charPhysics.teleport(
        this.charPhysics.currPos.x + fwd.x * 2.2,
        this.charPhysics.currPos.y + 0.15,
        this.charPhysics.currPos.z + fwd.z * 2.2
      );
      this.hud.addToast("Dodge Roll!");
    }

    const pos = this.charPhysics.currPos;
    const [curGroundY, curBiome] = this.streamer.sampler.sampleBiomeAndHeight(pos.x, pos.z);
    const moveSpeedBase = sneaking ? 3.0 : sprinting ? 8.2 : 5.2;
    const speedMult =
      this.stats.getStat("moveSpeedMult") *
      (1 + (this.stats.skills[SkillId.Running].level / 100) * 0.25);
    const moveSpeed = moveSpeedBase * speedMult;

    // Hammer Build Preview + Left/Right Click Actions
    const isHammer = this.isHammerEquipped();
    const fwdXZ = this.cameraRig.getForwardVectorXZ();
    const rayDir = {
      x: fwdXZ.x * Math.cos(this.cameraRig.pitch),
      y: Math.sin(this.cameraRig.pitch),
      z: fwdXZ.z * Math.cos(this.cameraRig.pitch),
    };
    const preview =
      isHammer && this.hud.activeModal === "none"
        ? this.building.computePlacementPreview(
            { x: pos.x, y: pos.y + 1.5, z: pos.z },
            rayDir,
            (wx, wz) => this.streamer.sampler.sampleBiomeAndHeight(wx, wz)[0],
            (wx, wz) => sampleOceanHeight(wx, wz, this.worldTime, this.stormIntensity)
          )
        : undefined;
    this.building.updateGhostVisual(isHammer && this.hud.activeModal === "none", preview);

    if (this.hud.activeModal === "none") {
      const primaryClick =
        this.input.consumeMousePressed(0) || this.input.consumePressed("KeyJ");
      const secondaryClick = this.input.consumeMousePressed(1);

      if (primaryClick) {
        if (isHammer && preview) {
          this.tryPlaceBuildingPiece(preview);
        } else {
          this.combat.performPrimaryOrSecondaryAttack(
            this.player,
            pos,
            fwdXZ,
            false,
            (zdoId, vx, vy, vz, rCm) =>
              this.network.broadcastOreCarve({ zdoId, vx, vy, vz, radiusCm: rCm })
          );
        }
      } else if (secondaryClick) {
        this.combat.performPrimaryOrSecondaryAttack(this.player, pos, fwdXZ, true);
      }

      if (isHammer && (this.input.consumeMousePressed(2) || this.input.consumePressed("KeyX"))) {
        this.tryDismantleNearestPiece(pos);
      }
    }

    // Interact [E] Check
    const prompt = this.computeContextPrompt(pos);
    if (this.hud.activeModal === "none" && this.input.consumePressed("KeyE")) {
      this.handleInteract(pos);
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
        const ready = this.streamer.physicsStreamer.hasZone(zoneKey);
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

    if (this.charPhysics.lastFallDamage > 0) {
      this.player.applyDamage(this.charPhysics.lastFallDamage);
      this.combat.spawnDamageNumber(pos.x, pos.y + 1.8, pos.z, `-${this.charPhysics.lastFallDamage}`, "#ff6655");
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
    this.creatures.step(simDt, pos, sneaking, this.firePositionsBuf, isNight, (c, dmg) => {
      this.combat.resolveIncomingAttack(this.player, dmg, c, c.pos);
    });
    this.bossSystem.stepBoss(simDt, pos, (boss, dmg) => {
      this.combat.resolveIncomingAttack(this.player, dmg, undefined, boss.pos);
    });
    this.combat.step(simDt, this.player);

    // Interpolated render transforms
    const interpPos = this.charPhysics.getInterpolatedFeetPos(this.physicsWorld.alpha);
    this.player.updateVisualRig(realDt, interpPos, Math.hypot(this.charPhysics.velocity.x, this.charPhysics.velocity.z));
    this.building.syncVisuals();

    // Footstep SFX
    if (Math.hypot(wishDirX, wishDirZ) > 0.2 && this.charPhysics.grounded) {
      this.footstepAccum += realDt * (sprinting ? 2.6 : 1.7);
      if (this.footstepAccum >= 1) {
        this.footstepAccum = 0;
        this.audio.playSfx("footstep", interpPos);
      }
    }

    // Remote WebRTC peer visual interpolation
    for (const rp of this.remotePeers.values()) {
      rp.pos.lerp(rp.targetPos, 1 - Math.exp(-15 * realDt));
      rp.mesh.position.copy(rp.pos);
      rp.mesh.rotation.y = rp.yawRad;
    }

    // Stream Terrain & Update Atmosphere
    this.streamer.update(interpPos.x, interpPos.z, this.worldTime, this.stormIntensity);
    this.terrainEditor.update();
    this.cameraRig.update(realDt, interpPos);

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

    // WebRTC 20Hz sync
    let flags = 0;
    if (sprinting) flags |= PLAYER_FLAG.SPRINT;
    if (sneaking) flags |= PLAYER_FLAG.CROUCH;
    if (this.player.blocking) flags |= PLAYER_FLAG.BLOCK;
    if (this.charPhysics.swimming) flags |= PLAYER_FLAG.SWIM;
    if (this.player.status.pvpEnabled) flags |= PLAYER_FLAG.PVP;
    if (this.player.activeShip) flags |= PLAYER_FLAG.ON_SHIP;

    this.network.step(
      realDt,
      this.worldTime,
      () => ({
        pos: this.charPhysics.currPos,
        vel: this.charPhysics.velocity,
        yawRad: this.player.yawRad,
        flags,
        animState: this.player.swingAnimTimer > 0 ? AnimState.Swing1 : Math.hypot(wishDirX, wishDirZ) > 0.1 ? AnimState.Run : AnimState.Idle,
      }),
      () => this.buildHostSnapshotPayload()
    );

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
    for (const [itemId, need] of Object.entries(piece.cost)) {
      if (this.inventory.countItem(itemId) < need) {
        this.hud.addToast(`Missing ${ITEMS[itemId]?.name || itemId}`);
        return;
      }
    }
    for (const [itemId, need] of Object.entries(piece.cost)) {
      this.inventory.removeItem(itemId, need);
    }

    const res = this.building.placePiece(
      piece.pieceTypeId,
      preview.pos,
      this.building.rotStep
    );
    if (res) {
      this.lastBuildPos = { ...preview.pos };
      this.audio.playSfx("build", preview.pos);
      this.network.broadcastBuildMutate({
        action: 0,
        zdoId: res.zdoId,
        pieceTypeId: piece.pieceTypeId,
        posX: preview.pos.x,
        posY: preview.pos.y,
        posZ: preview.pos.z,
        rotStep: this.building.rotStep,
        stability: res.stability,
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
    const removed = this.building.removePiece(bestId);
    if (removed) {
      for (const [itemId, qty] of Object.entries(removed.cost)) {
        this.inventory.addItem(itemId, qty);
      }
      this.audio.playSfx("build", pos);
      this.network.broadcastBuildMutate({
        action: 1,
        zdoId: bestId,
        pieceTypeId: removed.pieceTypeId,
        posX: pos.x,
        posY: pos.y,
        posZ: pos.z,
        rotStep: 0,
        stability: 0,
      });
    }
  }

  private computeContextPrompt(pos: { x: number; y: number; z: number }): string | null {
    if (this.player.activeShip) return "[E] Disembark Ship";

    for (const g of this.player.gravestones) {
      if (Math.hypot(g.pos.x - pos.x, g.pos.z - pos.z) <= 3.2) {
        return "[E] Recover Gravestone";
      }
    }
    for (const ship of this.building.ships.values()) {
      const st = ship.body.translation();
      if (Math.hypot(st.x - pos.x, st.z - pos.z) <= 4.5) {
        return `[E] Take Helm (${ship.controller.config.name})`;
      }
    }
    for (const chunk of this.streamer.getAllDetailChunks()) {
      for (const p of chunk.pickups) {
        if (!p.collected && Math.hypot(p.data.x - pos.x, p.data.z - pos.z) <= 2.6) {
          return `[E] Pick ${ITEMS[p.data.item]?.name || p.data.item}`;
        }
      }
      for (const v of chunk.vegvisirs) {
        if (Math.hypot(v.data.x - pos.x, v.data.z - pos.z) <= 3.2) {
          const boss = FORSAKEN_BOSSES[v.data.targetBossIndex];
          return `[E] Read Vegvisir (${boss.name})`;
        }
      }
      for (const a of chunk.altars) {
        if (Math.hypot(a.data.x - pos.x, a.data.z - pos.z) <= 4.5) {
          const boss = FORSAKEN_BOSSES[a.data.bossIndex];
          return `[E] Summon ${boss.name} (${boss.offeringCount}x ${ITEMS[boss.offeringItem]?.name})`;
        }
      }
    }
    for (const b of this.building.buildings.values()) {
      if (Math.hypot(b.pos.x - pos.x, b.pos.y - pos.y, b.pos.z - pos.z) <= 3.0) {
        const def = BUILD_PIECE_BY_TYPE_ID.get(b.pieceTypeId);
        if (def?.isChest) return "[E] Open Chest";
        if (def?.isBed) return "[E] Claim Bed & Sleep";
        if (def?.isPortal) return `[E] Step Through Portal (${b.portalTag || "HOME"})`;
      }
    }
    if (Math.hypot(pos.x, pos.z) <= 13) {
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

  private buildHostSnapshotPayload(): {
    players: SnapshotPlayerRecord[];
    entities: SnapshotEntityRecord[];
  } {
    const pos = this.charPhysics.currPos;
    const vel = this.charPhysics.velocity;
    const players: SnapshotPlayerRecord[] = [
      {
        peerId: this.network.myPeerId,
        posX: pos.x,
        posY: pos.y,
        posZ: pos.z,
        velX: vel.x,
        velY: vel.y,
        velZ: vel.z,
        yawRad: this.player.yawRad,
        hp: this.player.hp,
        flags: this.player.status.pvpEnabled ? PLAYER_FLAG.PVP : 0,
        animState: this.player.swingAnimTimer > 0 ? AnimState.Swing1 : AnimState.Idle,
        equippedId: this.inventory.equippedWeaponId
          ? ITEMS[this.inventory.equippedWeaponId]?.numId || 0
          : 0,
      },
    ];
    for (const rp of this.remotePeers.values()) {
      players.push({
        peerId: rp.peerId,
        posX: rp.pos.x,
        posY: rp.pos.y,
        posZ: rp.pos.z,
        velX: 0,
        velY: 0,
        velZ: 0,
        yawRad: rp.yawRad,
        hp: rp.hp,
        flags: rp.pvp ? PLAYER_FLAG.PVP : 0,
        animState: AnimState.Idle,
        equippedId: 0,
      });
    }

    const entities: SnapshotEntityRecord[] = [];
    for (const c of this.creatures.creatures.values()) {
      entities.push({
        netId: c.netId,
        typeId: c.def.typeId,
        posX: c.pos.x,
        posY: c.pos.y,
        posZ: c.pos.z,
        yawRad: c.yawRad,
        hp: c.hp,
        state: c.state,
      });
    }
    for (const s of this.building.ships.values()) {
      const t = s.body.translation();
      entities.push({
        netId: s.zdoId,
        typeId: 40,
        posX: t.x,
        posY: t.y,
        posZ: t.z,
        yawRad: 0,
        hp: s.controller.config.maxHp,
        state: s.controller.sailState,
      });
    }
    return { players, entities };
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
    // web-game-playtest skill contract: window.render_game_to_text()
    (window as unknown as Record<string, unknown>).render_game_to_text = () => {
      if (!this.started) {
        return JSON.stringify({ mode: "title", started: false, modal: this.hud.activeModal });
      }
      const pos = this.charPhysics.currPos;
      const [, biome] = this.streamer.sampler.sampleBiomeAndHeight(pos.x, pos.z);
      return JSON.stringify({
        mode: "playing",
        started: true,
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
