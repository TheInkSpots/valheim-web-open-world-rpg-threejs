// Event-Driven HUD, Fog-of-War Minimap, Title/Co-op Lobby, Inventory/Crafting, Hammer Build, World Map & Pause Settings (game-ui-ux)
import * as THREE from "three/webgpu";
import {
  BIOME_NAMES,
  BUILD_PIECES,
  BiomeId,
  BuildCategory,
  BuildPieceDef,
  FORSAKEN_BOSSES,
  ITEMS,
  RECIPES,
  StationType,
} from "../shared/gameData";
import { PlayerController } from "../gameplay/PlayerController";
import { ChestContainerState } from "../gameplay/InventoryAndCrafting";
import { MapPin } from "../persistence/SaveManager";
import { AudioBusName, AudioEngine } from "../engine/AudioEngine";
import { WorldSampler } from "../shared/terrainMath";
import { ActiveCreature } from "../gameplay/CreatureAI";
import { FloatingDamageNumber } from "../gameplay/CombatSystem";
import { ActiveBoss } from "../gameplay/BossSystem";
import {
  ChatMessage,
  DEFAULT_ROOM_CODE,
  defaultSignalingUrl,
  normalizeSignalingUrl,
  saveSignalingUrl,
} from "../net/SignalingClient";
import { SAGA_PHASE_NAMES, SAGA_TASKS, SagaTaskDef } from "../shared/progressionTasks";

export type ActiveModal =
  | "title"
  | "none"
  | "inventory"
  | "build"
  | "map"
  | "chest"
  | "players"
  | "saga"
  | "pause";

export interface RemotePlayerHudInfo {
  peerId: number;
  name: string;
  pos: { x: number; y: number; z: number };
  hp: number;
  maxHp: number;
  isHost: boolean;
  transport: "webrtc" | "relay" | "solo";
  pvp: boolean;
}

export interface HudCallbacks {
  onStartSolo: (name: string, seed: string, loadExisting: boolean) => Promise<void>;
  onHostOnline: (name: string, seed: string, wsUrl?: string, roomCode?: string) => Promise<string>;
  onJoinOnline: (name: string, roomCode: string, wsUrl?: string) => Promise<void>;
  onImportVWeb: (file: File) => Promise<void>;
  onExportVWeb: () => void;
  onSaveNow: () => Promise<void>;
  onCraft: (recipeId: string) => void;
  onSelectHotbar: (idx: number) => void;
  onClickBagSlot: (idx: number) => void;
  onSelectBuildPiece: (piece: BuildPieceDef) => void;
  onTogglePvP: () => void;
  onActivateForsakenPower: () => void;
  onAddMapPin: (label: string, x: number, z: number) => void;
  onChestDeposit: (chest: ChestContainerState, bagIdx: number) => void;
  onChestWithdraw: (chest: ChestContainerState, chestIdx: number) => void;
  onOpenPlayersBoard: () => void;
  onOpenSagaJournal: () => void;
  onSendChat: (text: string) => void;
  onModalChanged: (modal: ActiveModal) => void;
  onPixelRatioChange: (cap: number) => void;
  onShakeStrengthChange: (val: number) => void;
  onReduceFlashChange: (val: boolean) => void;
}

export class HudAndMenus {
  public activeModal: ActiveModal = "title";
  private toastList: Array<{ id: number; text: string; ttl: number }> = [];
  private nextToastId = 1;
  private controlsHelpVisible = true;
  private selectedBuildCategory: BuildCategory = "Misc";
  private activeChest: ChestContainerState | null = null;
  private exploredZones = new Set<string>();
  private mapPins: MapPin[] = [];
  private mapZoom = 0.28; // px per meter

  // Root containers
  private hudEl!: HTMLDivElement;
  private modalEl!: HTMLDivElement;
  private hotbarEl!: HTMLDivElement;
  private foodSlotsEl!: HTMLDivElement;
  private hpFillEl!: HTMLDivElement;
  private hpTextEl!: HTMLDivElement;
  private stamTrackEl!: HTMLDivElement;
  private stamFillEl!: HTMLDivElement;
  private stamTextEl!: HTMLDivElement;
  private eitrRowEl!: HTMLDivElement;
  private eitrFillEl!: HTMLDivElement;
  private eitrTextEl!: HTMLDivElement;
  private biomeEl!: HTMLDivElement;
  private windArrowEl!: HTMLDivElement;
  private statusPillsEl!: HTMLDivElement;
  private forsakenBadgeEl!: HTMLButtonElement;
  private playersBadgeEl!: HTMLButtonElement;
  private taskTrackerEl!: HTMLDivElement;
  private taskTrackerVisible = true;
  private lastTaskSig = "";
  private chatMessagesEl!: HTMLDivElement;
  private chatInputEl!: HTMLInputElement;
  private chatHistory: ChatMessage[] = [];
  private latestRemotePlayers: RemotePlayerHudInfo[] = [];
  private promptEl!: HTMLDivElement;
  private bossBarWrapEl!: HTMLDivElement;
  private bossNameEl!: HTMLDivElement;
  private bossFillEl!: HTMLDivElement;
  private sailHudEl!: HTMLDivElement;
  private toastFeedEl!: HTMLDivElement;
  private floatingLayerEl!: HTMLDivElement;
  private smokeVignetteEl!: HTMLDivElement;
  private freezeVignetteEl!: HTMLDivElement;
  private migrationBannerEl!: HTMLDivElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private minimapImageCanvas: HTMLCanvasElement;
  private minimapImageCtx: CanvasRenderingContext2D;
  private minimapBackCanvas: HTMLCanvasElement;
  private minimapBackCtx: CanvasRenderingContext2D;
  private lastMinimapZone = "";
  private minimapRenderRow = -1;
  private minimapRenderCx = 0;
  private minimapRenderCz = 0;
  private lastMinimapDrawKey = "";
  private minimapSampleBuf: [number, BiomeId] = [0, BiomeId.Meadows];
  private projVec = new THREE.Vector3();

  // Dirty-check HUD caches (eliminates 60 Hz Blink Style/Layout & Oilpan DOM GC churn)
  private hudCache = {
    hotbarSig: "",
    hpPct: -1,
    hpText: "",
    stamPct: -1,
    stamText: "",
    stamOp: "",
    eitrShown: false,
    eitrPct: -1,
    eitrText: "",
    foodSig: "",
    biomeText: "",
    playersText: "",
    windDeg: -999,
    pillsSig: "",
    smoked: false,
    freezing: false,
    forsakenText: "",
    promptText: "",
    promptVisible: false,
    bossVisible: false,
    bossName: "",
    bossPct: -1,
    sailVisible: false,
    sailSig: "",
  };

  // Pooled floating overlay DOM elements (zero innerHTML allocation per frame)
  private playerPlatePool: Array<{
    root: HTMLDivElement;
    nameEl: HTMLDivElement;
    fillEl: HTMLDivElement;
    lastName: string;
    lastPct: number;
    visible: boolean;
  }> = [];
  private enemyPlatePool: Array<{
    root: HTMLDivElement;
    nameEl: HTMLDivElement;
    fillEl: HTMLDivElement;
    lastName: string;
    lastColor: string;
    lastPct: number;
    visible: boolean;
  }> = [];
  private dmgFloatPool: Array<{
    root: HTMLDivElement;
    lastText: string;
    lastColor: string;
    visible: boolean;
  }> = [];

  constructor(
    private root: HTMLElement,
    private audio: AudioEngine,
    private cb: HudCallbacks
  ) {
    this.minimapImageCanvas = document.createElement("canvas");
    this.minimapImageCanvas.width = 156;
    this.minimapImageCanvas.height = 156;
    this.minimapImageCtx = this.minimapImageCanvas.getContext("2d")!;

    this.minimapBackCanvas = document.createElement("canvas");
    this.minimapBackCanvas.width = 156;
    this.minimapBackCanvas.height = 156;
    this.minimapBackCtx = this.minimapBackCanvas.getContext("2d")!;

    this.buildDomSkeleton();
    this.renderTitleModal(false);
  }

  public setHasSavedWorld(hasSave: boolean): void {
    if (this.activeModal === "title") {
      this.renderTitleModal(hasSave);
    }
  }

  private buildDomSkeleton(): void {
    this.root.innerHTML = "";

    this.smokeVignetteEl = document.createElement("div");
    this.smokeVignetteEl.className = "smoke-vignette hidden";
    this.root.appendChild(this.smokeVignetteEl);

    this.freezeVignetteEl = document.createElement("div");
    this.freezeVignetteEl.className = "freeze-vignette hidden";
    this.root.appendChild(this.freezeVignetteEl);

    this.hudEl = document.createElement("div");
    this.hudEl.className = "hud-layer hidden";
    this.hudEl.innerHTML = `
      <div class="floating-labels" id="floating-labels"></div>
      <div class="hotbar" id="hud-hotbar"></div>
      <div class="boss-bar-wrap hidden" id="boss-bar-wrap">
        <div class="boss-name" id="boss-name"></div>
        <div class="boss-track"><div class="boss-fill" id="boss-fill" style="width:100%"></div></div>
      </div>
      <div class="minimap-cluster">
        <div class="minimap-ring">
          <canvas id="minimap-canvas" width="156" height="156"></canvas>
          <div class="wind-arrow" id="wind-arrow" title="Wind Direction">↑</div>
        </div>
        <div class="biome-readout" id="biome-readout">Meadows • Day 1</div>
        <button class="players-badge" id="players-badge">👥 Online: 1 [P]</button>
        <button class="forsaken-badge" id="forsaken-badge">[F] No Power</button>
        <div class="status-pills" id="status-pills"></div>
        <div class="task-tracker" id="task-tracker" style="margin-top:6px;width:228px;background:rgba(16,13,11,0.82);border:1px solid #594b34;border-radius:6px;padding:6px 8px;font-size:11px;color:#eadfc9;pointer-events:auto;"></div>
      </div>
      <div class="vitals-cluster">
        <div class="food-slots" id="food-slots"></div>
        <div class="bar-row">
          <div class="bar-track" id="hp-track" style="width:180px">
            <div class="bar-fill hp" id="hp-fill" style="width:100%"></div>
            <div class="bar-text" id="hp-text">25 / 25</div>
          </div>
        </div>
        <div class="bar-row">
          <div class="bar-track" id="stam-track" style="width:180px">
            <div class="bar-fill stamina" id="stam-fill" style="width:100%"></div>
            <div class="bar-text" id="stam-text">50 / 50</div>
          </div>
        </div>
        <div class="bar-row hidden" id="eitr-row">
          <div class="bar-track" id="eitr-track" style="width:160px">
            <div class="bar-fill eitr" id="eitr-fill" style="width:100%"></div>
            <div class="bar-text" id="eitr-text">0 / 0</div>
          </div>
        </div>
      </div>
      <div class="center-reticle"></div>
      <div class="interact-prompt hidden" id="interact-prompt"></div>
      <div class="sail-hud hidden" id="sail-hud"></div>
      <div class="chat-box" id="chat-box">
        <div class="chat-messages" id="chat-messages">
          <div class="chat-line system">Press T or Enter to chat • P for Online Players</div>
        </div>
        <form class="chat-form" id="chat-form">
          <input id="chat-input" class="chat-input" type="text" maxlength="300" placeholder="Say something... [T / Enter]" autocomplete="off" />
          <button id="chat-send-btn" class="chat-send-btn" type="submit">Send</button>
        </form>
      </div>
      <div class="toast-feed" id="toast-feed"></div>
      <div id="controls-pill" style="position:absolute;bottom:0;left:50%;transform:translateX(-50%);background:rgba(16,13,11,0.78);border:1px solid #4d4741;border-radius:4px;padding:4px 10px;font-size:12px;color:#d6c9b4;">
        WASD Move • Shift Sprint • Space Jump • LClick Attack/Build • E Interact • Tab Bag • B Build • M Map • J Saga • P/O Players • T Chat • H Hide
      </div>
    `;
    this.root.appendChild(this.hudEl);

    this.migrationBannerEl = document.createElement("div");
    this.migrationBannerEl.className = "interact-prompt hidden";
    this.migrationBannerEl.style.top = "14%";
    this.migrationBannerEl.textContent = "Migrating World Host...";
    this.root.appendChild(this.migrationBannerEl);

    this.modalEl = document.createElement("div");
    this.modalEl.className = "modal-backdrop";
    this.root.appendChild(this.modalEl);

    this.hotbarEl = this.hudEl.querySelector("#hud-hotbar")!;
    this.foodSlotsEl = this.hudEl.querySelector("#food-slots")!;
    this.hpFillEl = this.hudEl.querySelector("#hp-fill")!;
    this.hpTextEl = this.hudEl.querySelector("#hp-text")!;
    this.stamTrackEl = this.hudEl.querySelector("#stam-track")!;
    this.stamFillEl = this.hudEl.querySelector("#stam-fill")!;
    this.stamTextEl = this.hudEl.querySelector("#stam-text")!;
    this.eitrRowEl = this.hudEl.querySelector("#eitr-row")!;
    this.eitrFillEl = this.hudEl.querySelector("#eitr-fill")!;
    this.eitrTextEl = this.hudEl.querySelector("#eitr-text")!;
    this.biomeEl = this.hudEl.querySelector("#biome-readout")!;
    this.windArrowEl = this.hudEl.querySelector("#wind-arrow")!;
    this.statusPillsEl = this.hudEl.querySelector("#status-pills")!;
    this.forsakenBadgeEl = this.hudEl.querySelector("#forsaken-badge")!;
    this.playersBadgeEl = this.hudEl.querySelector("#players-badge")!;
    this.taskTrackerEl = this.hudEl.querySelector("#task-tracker")!;
    this.chatMessagesEl = this.hudEl.querySelector("#chat-messages")!;
    this.chatInputEl = this.hudEl.querySelector("#chat-input")!;
    this.promptEl = this.hudEl.querySelector("#interact-prompt")!;
    this.bossBarWrapEl = this.hudEl.querySelector("#boss-bar-wrap")!;
    this.bossNameEl = this.hudEl.querySelector("#boss-name")!;
    this.bossFillEl = this.hudEl.querySelector("#boss-fill")!;
    this.sailHudEl = this.hudEl.querySelector("#sail-hud")!;
    this.toastFeedEl = this.hudEl.querySelector("#toast-feed")!;
    this.floatingLayerEl = this.hudEl.querySelector("#floating-labels")!;
    this.minimapCanvas = this.hudEl.querySelector("#minimap-canvas")!;
    this.minimapCtx = this.minimapCanvas.getContext("2d")!;

    this.forsakenBadgeEl.addEventListener("click", () => this.cb.onActivateForsakenPower());
    this.playersBadgeEl.addEventListener("click", () => this.cb.onOpenPlayersBoard());

    const chatForm = this.hudEl.querySelector("#chat-form") as HTMLFormElement;
    chatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = this.chatInputEl.value.trim();
      if (text) {
        this.cb.onSendChat(text);
        this.chatInputEl.value = "";
      }
      this.chatInputEl.blur();
    });
    this.chatInputEl.addEventListener("keydown", (e) => {
      if (e.code === "Escape") {
        e.preventDefault();
        this.chatInputEl.blur();
      }
    });
  }

  public isChatFocused(): boolean {
    return document.activeElement === this.chatInputEl;
  }

  public focusChatInput(): void {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.chatInputEl.focus();
  }

  public get chatMessageCount(): number {
    return this.chatHistory.length;
  }

  public addChatMessage(msg: ChatMessage): void {
    this.chatHistory.push(msg);
    if (this.chatHistory.length > 50) this.chatHistory.shift();
    this.renderChatMessages();
  }

  private renderChatMessages(): void {
    const html = this.chatHistory
      .map((m) => {
        const d = new Date(m.timestamp);
        const hh = String(d.getHours()).padStart(2, "0");
        const mm = String(d.getMinutes()).padStart(2, "0");
        if (m.system) {
          return `<div class="chat-line system"><span class="chat-time">${hh}:${mm}</span>${this.escapeHtml(m.text)}</div>`;
        }
        return `<div class="chat-line"><span class="chat-time">${hh}:${mm}</span><span class="chat-sender">${this.escapeHtml(m.senderName)}:</span> ${this.escapeHtml(m.text)}</div>`;
      })
      .join("");
    this.chatMessagesEl.innerHTML = html;
    this.chatMessagesEl.scrollTop = this.chatMessagesEl.scrollHeight;
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  public addToast(text: string): void {
    this.toastList.push({ id: this.nextToastId++, text, ttl: 2.8 });
    if (this.toastList.length > 3) this.toastList.shift();
    this.renderToasts();
  }

  public setMigrationBanner(active: boolean): void {
    this.migrationBannerEl.classList.toggle("hidden", !active);
  }

  public toggleControlsHint(): void {
    this.controlsHelpVisible = !this.controlsHelpVisible;
    const el = this.hudEl.querySelector("#controls-pill");
    el?.classList.toggle("hidden", !this.controlsHelpVisible);
  }

  public toggleTaskTracker(): void {
    this.taskTrackerVisible = !this.taskTrackerVisible;
    this.taskTrackerEl.classList.toggle("hidden", !this.taskTrackerVisible);
  }

  public updateTaskTracker(activeTasks: SagaTaskDef[], completedCount: number, totalCount: number): void {
    const sig = `${completedCount}|${activeTasks.map((t) => t.id).join(",")}`;
    if (sig === this.lastTaskSig) return;
    this.lastTaskSig = sig;
    const rows = activeTasks
      .map(
        (t) => `<div style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(255,255,255,0.08)">
          <div style="font-weight:700;color:${t.priority === "primary" ? "#f4c96b" : "#d8cebb"}">${this.escapeHtml(t.title)}</div>
          <div style="color:#a89c86;font-size:10px">${this.escapeHtml(t.hint)}</div>
        </div>`
      )
      .join("");
    this.taskTrackerEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <strong style="color:#f0c26b">Viking Saga (${completedCount}/${totalCount})</strong>
        <button id="btn-saga-all" style="background:#3a2f22;color:#f0c26b;border:1px solid #6c5736;border-radius:3px;padding:1px 6px;font-size:10px;cursor:pointer">All</button>
      </div>
      ${rows || '<div style="margin-top:4px;color:#8ee38e">All Saga tasks complete!</div>'}
    `;
    this.taskTrackerEl.querySelector("#btn-saga-all")?.addEventListener("click", () => {
      this.cb.onOpenSagaJournal();
    });
  }

  public renderSagaJournalModal(completedIds: Set<string>): void {
    let sectionsHtml = "";
    for (let ph = 0; ph < SAGA_PHASE_NAMES.length; ph++) {
      const tasks = SAGA_TASKS.filter((t) => t.phase === ph);
      const doneInPhase = tasks.filter((t) => completedIds.has(t.id)).length;
      const itemsHtml = tasks
        .map((t) => {
          const done = completedIds.has(t.id);
          return `<div style="display:flex;justify-content:space-between;gap:8px;padding:5px 8px;border-bottom:1px solid rgba(255,255,255,0.07);opacity:${done ? 0.65 : 1}">
            <div>
              <div style="font-weight:700;color:${done ? "#8ee38e" : t.priority === "primary" ? "#f4c96b" : "#ece2cf"}">${done ? "[OK] " : ""}${this.escapeHtml(t.title)}</div>
              <div style="font-size:11px;color:#a89c86">${this.escapeHtml(t.hint)}</div>
            </div>
            <span style="font-size:11px;color:${done ? "#8ee38e" : "#8c8273"}">${done ? "Done" : "Active"}</span>
          </div>`;
        })
        .join("");
      sectionsHtml += `<div style="margin-bottom:10px">
        <div style="font-weight:700;color:#f0c26b;margin-bottom:4px">${this.escapeHtml(SAGA_PHASE_NAMES[ph])} (${doneInPhase}/${tasks.length})</div>
        <div style="background:rgba(0,0,0,0.28);border:1px solid #493f32;border-radius:4px">${itemsHtml}</div>
      </div>`;
    }
    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(760px,94vw);max-height:84vh;overflow:auto">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2>Viking Saga Quest Journal (${completedIds.size}/${SAGA_TASKS.length})</h2>
          <button id="btn-close-saga" class="btn">Close [Esc]</button>
        </div>
        ${sectionsHtml}
      </div>
    `;
    this.modalEl.querySelector("#btn-close-saga")?.addEventListener("click", () => this.setModal("none"));
  }

  private renderItemIconHtml(def: { icon: string; iconUrl?: string } | null, sizePx = 28): string {
    if (!def) return "";
    if (def.iconUrl) {
      return `<img src="${def.iconUrl}" alt="" style="width:${sizePx}px;height:${sizePx}px;object-fit:contain;image-rendering:pixelated" onerror="this.style.display='none';this.nextElementSibling.style.display='inline'" /><span class="hotbar-icon" style="display:none">${def.icon}</span>`;
    }
    return `<span class="hotbar-icon">${def.icon}</span>`;
  }

  public setModal(
    modal: ActiveModal,
    player?: PlayerController,
    stations?: Set<StationType>,
    sampler?: WorldSampler,
    roomCode?: string,
    connectedPeers?: number,
    chest?: ChestContainerState,
    playersList?: RemotePlayerHudInfo[],
    worldSeed?: string
  ): void {
    this.activeModal = modal;
    if (chest) this.activeChest = chest;
    this.cb.onModalChanged(modal);

    if (modal === "none") {
      this.modalEl.classList.add("hidden");
      this.hudEl.classList.remove("hidden");
      return;
    }

    this.modalEl.classList.remove("hidden");
    if (modal === "title") {
      this.hudEl.classList.add("hidden");
      this.renderTitleModal(false);
    } else {
      this.hudEl.classList.remove("hidden");
      if (modal === "inventory" && player && stations) {
        this.renderInventoryModal(player, stations);
      } else if (modal === "build" && player) {
        this.renderBuildModal(player);
      } else if (modal === "map" && player && sampler) {
        this.renderMapModal(player, sampler);
      } else if (modal === "chest" && player && this.activeChest) {
        this.renderChestModal(player, this.activeChest);
      } else if (modal === "players" && player) {
        this.renderPlayersBoardModal(player, playersList || this.latestRemotePlayers, roomCode || "", worldSeed || "");
      } else if (modal === "pause") {
        this.renderPauseModal(roomCode || "", connectedPeers || 0);
      }
    }
  }

  private renderTitleModal(hasSave: boolean): void {
    const defaultWs = defaultSignalingUrl();
    const urlParams =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const prefillRoom = (urlParams?.get("room") || DEFAULT_ROOM_CODE).toUpperCase();

    this.modalEl.innerHTML = `
      <div class="panel title-panel">
        <h1>VALHEIM WEB EDITION</h1>
        <p style="color:var(--text-muted);margin-top:0">
          Open-world Norse survival, 3D WebGPU/WebGL2 world, sailing &amp; cross-engine Godot/Three.js WebRTC P2P co-op.
        </p>
        <div class="grid-2" style="margin-bottom:12px">
          <label style="display:flex;flex-direction:column;gap:4px;font-size:14px">
            Viking Name
            <input id="lobby-name" class="input-field" value="Ragnar" maxlength="24" />
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:14px">
            World Seed
            <div style="display:flex;gap:6px">
              <input id="lobby-seed" class="input-field" value="MIDGARD" style="flex:1" />
              <button id="btn-rand-seed" class="btn" type="button">🎲</button>
            </div>
          </label>
        </div>
        <div style="margin-bottom:14px">
          <label style="display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--text-muted)">
            Co-op Signaling URL (shared with Godot Web Edition: wss://valheim.298787.xyz or ws://127.0.0.1:8012)
            <input id="lobby-ws-url" class="input-field" value="${defaultWs}" placeholder="wss://valheim.298787.xyz" />
          </label>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px">
          <button id="btn-play-solo" class="btn btn-primary">Enter Tenth World (Solo)</button>
          ${hasSave ? '<button id="btn-continue-save" class="btn">Continue Saved World</button>' : ""}
          <button id="btn-host-coop" class="btn">Host Online Co-op (WebRTC)</button>
          <label class="btn" style="display:inline-flex;align-items:center;cursor:pointer">
            Import .vweb
            <input id="input-import-vweb" type="file" accept=".vweb,.json" style="display:none" />
          </label>
        </div>
        <div style="border-top:1px solid var(--border-iron);padding-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <input id="lobby-room-code" class="input-field" value="${prefillRoom}" placeholder="Room Code (e.g. MIDGARD)" style="width:240px;text-transform:uppercase" />
          <button id="btn-join-coop" class="btn">Join Co-op Room</button>
          <span id="lobby-status" style="font-size:13px;color:var(--accent-gold)"></span>
        </div>
      </div>
    `;

    const nameInput = this.modalEl.querySelector("#lobby-name") as HTMLInputElement;
    const seedInput = this.modalEl.querySelector("#lobby-seed") as HTMLInputElement;
    const wsInput = this.modalEl.querySelector("#lobby-ws-url") as HTMLInputElement;
    const codeInput = this.modalEl.querySelector("#lobby-room-code") as HTMLInputElement;
    const statusEl = this.modalEl.querySelector("#lobby-status") as HTMLSpanElement;

    this.modalEl.querySelector("#btn-rand-seed")?.addEventListener("click", () => {
      seedInput.value = `ODIN${Math.floor(100 + Math.random() * 899)}`;
    });

    this.modalEl.querySelector("#btn-play-solo")?.addEventListener("click", async () => {
      this.audio.ensureStarted();
      this.audio.playSfx("ui");
      await this.cb.onStartSolo(nameInput.value || "Viking", seedInput.value || "VALHEIM", false);
    });

    this.modalEl.querySelector("#btn-continue-save")?.addEventListener("click", async () => {
      this.audio.ensureStarted();
      this.audio.playSfx("ui");
      await this.cb.onStartSolo(nameInput.value || "Viking", seedInput.value || "VALHEIM", true);
    });

    this.modalEl.querySelector("#btn-host-coop")?.addEventListener("click", async () => {
      this.audio.ensureStarted();
      const wsUrl = normalizeSignalingUrl(wsInput.value || defaultWs);
      wsInput.value = wsUrl;
      saveSignalingUrl(wsUrl);
      const roomCode = (codeInput.value.trim() || DEFAULT_ROOM_CODE).toUpperCase();
      statusEl.textContent = `Hosting ${roomCode} on ${wsUrl}...`;
      try {
        const code = await this.cb.onHostOnline(
          nameInput.value || "Viking",
          seedInput.value || "MIDGARD",
          wsUrl,
          roomCode
        );
        statusEl.textContent = `Room: ${code}`;
      } catch (err) {
        statusEl.textContent = String((err as Error).message);
      }
    });

    this.modalEl.querySelector("#btn-join-coop")?.addEventListener("click", async () => {
      this.audio.ensureStarted();
      const code = codeInput.value.trim().toUpperCase();
      if (!code) {
        statusEl.textContent = "Enter a room code";
        return;
      }
      const wsUrl = normalizeSignalingUrl(wsInput.value || defaultWs);
      wsInput.value = wsUrl;
      saveSignalingUrl(wsUrl);
      statusEl.textContent = `Joining ${code}...`;
      try {
        await this.cb.onJoinOnline(nameInput.value || "Viking", code, wsUrl);
      } catch (err) {
        statusEl.textContent = String((err as Error).message);
      }
    });

    this.modalEl.querySelector("#input-import-vweb")?.addEventListener("change", async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) await this.cb.onImportVWeb(f);
    });
  }

  public renderInventoryModal(player: PlayerController, stations: Set<StationType>): void {
    const inv = player.inventory;
    const weight = inv.getTotalWeight();
    const maxWeight = Math.round(player.stats.getStat("carryWeight"));

    const bagHtml = inv.slots
      .map((s, idx) => {
        const def = s ? ITEMS[s.itemId] : null;
        const equipped =
          s &&
          (inv.equippedWeaponId === s.itemId ||
            inv.equippedShieldId === s.itemId ||
            inv.equippedHeadId === s.itemId ||
            inv.equippedChestId === s.itemId ||
            inv.equippedCapeId === s.itemId ||
            inv.equippedUtilityId === s.itemId);
        return `<button class="inv-slot" data-slot="${idx}" title="${def ? `${def.name} (${def.category})` : "Empty"}" style="${equipped ? "border-color:#f0c26b;background:#3a2c1c" : ""}">
          ${idx < 8 ? `<span class="hotbar-key">${idx + 1}</span>` : ""}
          ${def ? `${this.renderItemIconHtml(def, 30)}<span class="hotbar-qty">${s!.qty > 1 ? s!.qty : ""}</span>` : ""}
        </button>`;
      })
      .join("");

    const recipesHtml = RECIPES.filter((r) => inv.discoveredRecipes.has(r.id))
      .map((r) => {
        const outDef = ITEMS[r.outputItem];
        const hasStation = r.station === "hand" || stations.has(r.station);
        const canAfford = Object.entries(r.inputs).every(
          ([k, n]) => inv.countItem(k) >= n
        );
        const reqStr = Object.entries(r.inputs)
          .map(([k, n]) => `${ITEMS[k]?.name || k} ${inv.countItem(k)}/${n}`)
          .join(", ");
        return `<div class="recipe-row">
          <div>
            <div style="font-weight:700">${outDef?.icon || ""} ${outDef?.name || r.outputItem} ×${r.outputQty} <span style="font-size:12px;color:var(--text-muted)">(${r.station})</span></div>
            <div style="font-size:12px;color:${canAfford ? "#a4d48e" : "#e3948a"}">${reqStr}</div>
          </div>
          <button class="btn" data-craft="${r.id}" ${hasStation && canAfford ? "" : "disabled"}>Craft</button>
        </div>`;
      })
      .join("");

    const skillsHtml = Object.entries(player.stats.skills)
      .slice(0, 12)
      .map(([k, v]) => `<div style="display:flex;justify-content:space-between;font-size:13px"><span>${k}</span><span>Lv ${v.level}</span></div>`)
      .join("");

    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(920px, 94vw)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2>Viking Inventory &amp; Crafting</h2>
          <div style="display:flex;gap:8px;align-items:center">
            <button id="btn-pvp-toggle" class="btn ${player.status.pvpEnabled ? "btn-danger" : ""}">
              ⚔️ PvP: ${player.status.pvpEnabled ? "ON" : "OFF"}
            </button>
            <button id="btn-close-modal" class="btn">Close [Tab]</button>
          </div>
        </div>
        <div class="grid-2">
          <div>
            <div style="margin-bottom:6px;font-size:13px;color:var(--text-muted)">
              Carry Weight: <strong style="color:${weight > maxWeight ? "#ff6868" : "#fff"}">${weight} / ${maxWeight}</strong> • Armor: <strong>${Math.round(player.stats.getStat("armor"))}</strong> • Click item to Eat / Equip
            </div>
            <div class="inv-grid">${bagHtml}</div>
            <h3 style="margin-top:14px">Skills (0–100)</h3>
            <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:4px 16px">${skillsHtml}</div>
          </div>
          <div>
            <h3>Crafting (${[...stations].join(", ")})</h3>
            <div class="recipe-list">${recipesHtml}</div>
          </div>
        </div>
      </div>
    `;

    this.modalEl.querySelector("#btn-close-modal")?.addEventListener("click", () => {
      this.setModal("none");
    });
    this.modalEl.querySelector("#btn-pvp-toggle")?.addEventListener("click", () => {
      this.cb.onTogglePvP();
      this.renderInventoryModal(player, stations);
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-slot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.slot);
        this.cb.onClickBagSlot(idx);
        this.renderInventoryModal(player, stations);
      });
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-craft]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.cb.onCraft(btn.dataset.craft!);
        this.renderInventoryModal(player, stations);
      });
    });
  }

  private renderBuildModal(player: PlayerController): void {
    const categories: BuildCategory[] = ["Misc", "Crafting", "Building", "Furniture", "Ships"];
    const tabsHtml = categories
      .map(
        (c) =>
          `<button class="btn ${this.selectedBuildCategory === c ? "btn-primary" : ""}" data-cat="${c}">${c}</button>`
      )
      .join("");

    const pieces = BUILD_PIECES.filter((p) => p.category === this.selectedBuildCategory);
    const cardsHtml = pieces
      .map((p) => {
        const canAfford = Object.entries(p.cost).every(
          ([k, n]) => player.inventory.countItem(k) >= n
        );
        const costText = Object.entries(p.cost)
          .map(([k, n]) => `${ITEMS[k]?.name || k}: ${n}`)
          .join(", ");
        const iconImg = p.iconUrl
          ? `<img src="${p.iconUrl}" alt="" style="width:42px;height:42px;object-fit:contain;margin-bottom:4px" onerror="this.style.display='none'" />`
          : "";
        return `<button class="build-card" data-piece="${p.id}" style="opacity:${canAfford ? 1 : 0.6};display:flex;flex-direction:column;align-items:center;text-align:center">
          ${iconImg}
          <div style="font-weight:700">${p.name}</div>
          <div style="font-size:12px;color:${canAfford ? "#b2e39a" : "#e3948a"}">${costText}</div>
        </button>`;
      })
      .join("");

    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(740px, 92vw)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2>Hammer Construction Blueprints</h2>
          <button id="btn-close-build" class="btn">Close [B]</button>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">${tabsHtml}</div>
        <div class="build-menu-grid">${cardsHtml}</div>
      </div>
    `;

    this.modalEl.querySelector("#btn-close-build")?.addEventListener("click", () => this.setModal("none"));
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.selectedBuildCategory = btn.dataset.cat as BuildCategory;
        this.renderBuildModal(player);
      });
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-piece]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const piece = BUILD_PIECES.find((x) => x.id === btn.dataset.piece);
        if (piece) {
          this.cb.onSelectBuildPiece(piece);
          this.setModal("none");
        }
      });
    });
  }

  private renderMapModal(player: PlayerController, sampler: WorldSampler): void {
    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(700px, 94vw)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2>World Map &amp; Exploration</h2>
          <div style="display:flex;gap:6px">
            <button id="btn-map-in" class="btn">+</button>
            <button id="btn-map-out" class="btn">-</button>
            <button id="btn-close-map" class="btn">Close [M]</button>
          </div>
        </div>
        <canvas id="world-map-canvas" width="620" height="440" style="width:100%;border:2px solid var(--border-gold);background:#0c141c;cursor:crosshair"></canvas>
        <div style="margin-top:8px;font-size:13px;color:var(--text-muted)">
          Click map to place a custom waypoint pin. Golden circles = Boss Altars revealed by Vegvisir stones.
        </div>
      </div>
    `;
    const canvas = this.modalEl.querySelector("#world-map-canvas") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const px = player.meshGroup.position.x;
    const pz = player.meshGroup.position.z;

    const draw = () => {
      ctx.fillStyle = "#0e1720";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const step = 10;
      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      for (let sy = 0; sy < canvas.height; sy += step) {
        for (let sx = 0; sx < canvas.width; sx += step) {
          const wx = px + (sx - cx) / this.mapZoom;
          const wz = pz + (sy - cy) / this.mapZoom;
          const zx = Math.floor(wx / 64);
          const zz = Math.floor(wz / 64);
          if (!this.exploredZones.has(`${zx},${zz}`)) continue;
          const [h, biome] = sampler.sampleBiomeAndHeight(wx, wz);
          ctx.fillStyle = this.biomeColor(h, biome);
          ctx.fillRect(sx, sy, step, step);
        }
      }

      // Pins
      for (const pin of this.mapPins) {
        const sx = cx + (pin.x - px) * this.mapZoom;
        const sy = cy + (pin.z - pz) * this.mapZoom;
        ctx.fillStyle =
          pin.kind === "boss" ? "#ffd154" : pin.kind === "death" ? "#ff5252" : "#8ce8ff";
        ctx.beginPath();
        ctx.arc(sx, sy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = "12px sans-serif";
        ctx.fillText(pin.label, sx + 8, sy + 4);
      }

      // Remote Vikings on World Map
      for (const rp of this.latestRemotePlayers) {
        const sx = cx + (rp.pos.x - px) * this.mapZoom;
        const sy = cy + (rp.pos.z - pz) * this.mapZoom;
        ctx.fillStyle = "#5ce1ff";
        ctx.beginPath();
        ctx.arc(sx, sy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "#b8f0ff";
        ctx.font = "bold 12px sans-serif";
        ctx.fillText(rp.name, sx + 8, sy + 4);
      }

      // Player triangle
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();
    };
    draw();

    canvas.addEventListener("click", (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = ((e.clientX - rect.left) / rect.width) * canvas.width;
      const sy = ((e.clientY - rect.top) / rect.height) * canvas.height;
      const wx = px + (sx - canvas.width / 2) / this.mapZoom;
      const wz = pz + (sy - canvas.height / 2) / this.mapZoom;
      this.cb.onAddMapPin("Marker", Math.round(wx), Math.round(wz));
      draw();
    });

    this.modalEl.querySelector("#btn-map-in")?.addEventListener("click", () => {
      this.mapZoom = Math.min(1.6, this.mapZoom * 1.4);
      draw();
    });
    this.modalEl.querySelector("#btn-map-out")?.addEventListener("click", () => {
      this.mapZoom = Math.max(0.05, this.mapZoom / 1.4);
      draw();
    });
    this.modalEl.querySelector("#btn-close-map")?.addEventListener("click", () => this.setModal("none"));
  }

  private renderChestModal(player: PlayerController, chest: ChestContainerState): void {
    const chestHtml = chest.slots
      .map((s, idx) => {
        const def = s ? ITEMS[s.itemId] : null;
        return `<button class="inv-slot" data-cslot="${idx}">
          ${def ? `<span class="hotbar-icon">${def.icon}</span><span class="hotbar-qty">${s!.qty}</span>` : ""}
        </button>`;
      })
      .join("");
    const bagHtml = player.inventory.slots
      .map((s, idx) => {
        const def = s ? ITEMS[s.itemId] : null;
        return `<button class="inv-slot" data-bslot="${idx}">
          ${def ? `<span class="hotbar-icon">${def.icon}</span><span class="hotbar-qty">${s!.qty}</span>` : ""}
        </button>`;
      })
      .join("");

    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(760px,94vw)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2>Storage Chest (Click to Transfer)</h2>
          <button id="btn-close-chest" class="btn">Close [E]</button>
        </div>
        <div class="grid-2">
          <div><h3>Chest</h3><div class="inv-grid" style="grid-template-columns:repeat(4,54px)">${chestHtml}</div></div>
          <div><h3>Backpack</h3><div class="inv-grid">${bagHtml}</div></div>
        </div>
      </div>
    `;

    this.modalEl.querySelector("#btn-close-chest")?.addEventListener("click", () => this.setModal("none"));
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-cslot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.cb.onChestWithdraw(chest, Number(btn.dataset.cslot));
        this.renderChestModal(player, chest);
      });
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-bslot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.cb.onChestDeposit(chest, Number(btn.dataset.bslot));
        this.renderChestModal(player, chest);
      });
    });
  }

  public renderPlayersBoardModal(
    player: PlayerController,
    remotePlayers: RemotePlayerHudInfo[],
    roomCode: string,
    worldSeed: string
  ): void {
    const myPos = player.meshGroup.position;
    const myMaxHp = Math.round(player.stats.getStat("maxHp"));
    const wsUrl = defaultSignalingUrl();
    const inviteUrl =
      typeof window !== "undefined" && roomCode
        ? `${window.location.origin}${window.location.pathname}?ws=${encodeURIComponent(wsUrl)}&room=${encodeURIComponent(roomCode)}`
        : "";

    const rowsHtml = [
      `<tr>
        <td><strong>${this.escapeHtml(player.name)}</strong> <span style="color:var(--accent-gold);font-size:12px">(You)</span></td>
        <td>${Math.ceil(player.hp)} / ${myMaxHp}</td>
        <td>${Math.round(myPos.x)}, ${Math.round(myPos.z)}</td>
        <td>0m</td>
        <td><span class="transport-pill">Local</span></td>
      </tr>`,
      ...remotePlayers.map((rp) => {
        const dist = Math.round(Math.hypot(rp.pos.x - myPos.x, rp.pos.z - myPos.z));
        const linkLabel = rp.transport === "webrtc" ? "WebRTC P2P" : "WSS Relay";
        const linkClass = rp.transport === "webrtc" ? "transport-pill" : "transport-pill relay";
        return `<tr>
          <td><strong>${this.escapeHtml(rp.name)}</strong> ${rp.isHost ? '<span style="color:var(--accent-gold);font-size:12px">👑 Host</span>' : ""}</td>
          <td>${Math.ceil(rp.hp)} / ${Math.round(rp.maxHp)}</td>
          <td>${Math.round(rp.pos.x)}, ${Math.round(rp.pos.z)}</td>
          <td>${dist}m</td>
          <td><span class="${linkClass}">${linkLabel}</span></td>
        </tr>`;
      }),
    ].join("");

    this.modalEl.innerHTML = `
      <div class="panel" id="players-board-panel" style="width:min(680px, 94vw)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2>Online Vikings (${1 + remotePlayers.length})</h2>
          <button id="btn-close-players" class="btn">Close [P]</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:8px 10px;background:var(--bg-card);border:1px solid var(--border-gold);border-radius:5px;font-size:13px">
          <span>World Seed: <strong>${this.escapeHtml(worldSeed || "VALHEIM")}</strong></span>
          ${
            roomCode
              ? `<span>• Room Code: <strong id="board-room-code">${this.escapeHtml(roomCode)}</strong></span>
                 <button id="btn-copy-invite" class="btn" style="padding:4px 10px;font-size:12px;margin-left:auto">📋 Copy Invite Link</button>`
              : `<span style="color:var(--text-muted)">• Solo Mode</span>`
          }
        </div>
        <table class="players-table">
          <thead>
            <tr>
              <th>Viking</th>
              <th>Health</th>
              <th>Coords (X, Z)</th>
              <th>Distance</th>
              <th>Connection</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    this.modalEl.querySelector("#btn-close-players")?.addEventListener("click", () => this.setModal("none"));
    this.modalEl.querySelector("#btn-copy-invite")?.addEventListener("click", async () => {
      if (!inviteUrl) return;
      try {
        await navigator.clipboard.writeText(inviteUrl);
        this.addToast("Invite link copied to clipboard!");
      } catch {
        this.addToast(`Invite: ${inviteUrl}`);
      }
    });
  }

  private renderPauseModal(roomCode: string, connectedPeers: number): void {
    const busSliders = (["Master", "Music", "SFX", "Ambience", "UI"] as AudioBusName[])
      .map(
        (b) => `<label style="display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:14px">
          <span>${b} Volume</span>
          <input type="range" min="0" max="1" step="0.05" value="${this.audio.getBusVolume(b)}" data-bus="${b}" />
        </label>`
      )
      .join("");

    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(540px, 92vw)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2>Pause &amp; Settings</h2>
          <button id="btn-resume" class="btn btn-primary">Resume [Esc]</button>
        </div>
        ${roomCode ? `<div style="margin-bottom:10px;padding:8px;background:var(--bg-card);border:1px solid var(--border-gold);border-radius:4px">Co-op Room Code: <strong id="pause-room-code">${roomCode}</strong> • Connected Peers: <strong id="pause-peers">${connectedPeers}</strong></div>` : ""}
        <h3>Audio Mix</h3>
        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px">${busSliders}</div>
        <h3>Graphics &amp; Accessibility</h3>
        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;font-size:14px">
          <label style="display:flex;justify-content:space-between">
            Resolution Pixel Ratio
            <select id="sel-dpr" class="input-field">
              <option value="1.0">1.0x (Fastest)</option>
              <option value="1.5" selected>1.5x (Balanced)</option>
              <option value="2.0">2.0x (Crisp)</option>
            </select>
          </label>
          <label style="display:flex;justify-content:space-between">
            Screen Shake Strength
            <input id="rng-shake" type="range" min="0" max="1" step="0.1" value="0.7" />
          </label>
          <label style="display:flex;gap:8px;align-items:center">
            <input id="chk-flash" type="checkbox" /> Reduce Flashing Effects
          </label>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button id="btn-save-now" class="btn btn-primary">Save World</button>
          <button id="btn-export-vweb" class="btn">Export .vweb Backup</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector("#btn-resume")?.addEventListener("click", () => this.setModal("none"));
    this.modalEl.querySelectorAll<HTMLInputElement>("[data-bus]").forEach((el) => {
      el.addEventListener("input", () => {
        this.audio.setBusVolume(el.dataset.bus as AudioBusName, Number(el.value));
      });
    });
    this.modalEl.querySelector("#sel-dpr")?.addEventListener("change", (e) => {
      this.cb.onPixelRatioChange(Number((e.target as HTMLSelectElement).value));
    });
    this.modalEl.querySelector("#rng-shake")?.addEventListener("input", (e) => {
      this.cb.onShakeStrengthChange(Number((e.target as HTMLInputElement).value));
    });
    this.modalEl.querySelector("#chk-flash")?.addEventListener("change", (e) => {
      this.cb.onReduceFlashChange((e.target as HTMLInputElement).checked);
    });
    this.modalEl.querySelector("#btn-save-now")?.addEventListener("click", async () => {
      await this.cb.onSaveNow();
      this.addToast("World & Viking saved to OPFS");
    });
    this.modalEl.querySelector("#btn-export-vweb")?.addEventListener("click", () => {
      this.cb.onExportVWeb();
    });
  }

  public syncExploredAndPins(explored: Set<string>, pins: MapPin[]): void {
    this.exploredZones = explored;
    this.mapPins = pins;
  }

  public updateHud(
    dt: number,
    player: PlayerController,
    biome: BiomeId,
    dayCount: number,
    windAngleRad: number,
    contextPrompt: string | null,
    activeBoss: ActiveBoss | null,
    creatures: Iterable<ActiveCreature>,
    floatingNumbers: FloatingDamageNumber[],
    camera: THREE.Camera,
    sampler: WorldSampler,
    roomCode: string,
    connectedPeers: number,
    remotePlayers: RemotePlayerHudInfo[] = []
  ): void {
    this.latestRemotePlayers = remotePlayers;
    if (this.activeModal === "title") return;

    const c = this.hudCache;

    // 1. Hotbar (cheap signature check avoids string building when unchanged)
    let hotbarSig = `${player.inventory.selectedHotbar}|`;
    for (let i = 0; i < 8; i++) {
      const s = player.inventory.slots[i];
      hotbarSig += s ? `${s.itemId}:${s.qty},` : ",";
    }
    if (c.hotbarSig !== hotbarSig) {
      c.hotbarSig = hotbarSig;
      const hotbarHtml = player.inventory.slots
        .slice(0, 8)
        .map((s, idx) => {
          const def = s ? ITEMS[s.itemId] : null;
          const active = idx === player.inventory.selectedHotbar;
          return `<button class="hotbar-slot ${active ? "active" : ""}" data-hb="${idx}">
            <span class="hotbar-key">${idx + 1}</span>
            ${def ? `${this.renderItemIconHtml(def, 28)}<span class="hotbar-label">${def.name}</span>${s!.qty > 1 ? `<span class="hotbar-qty">${s!.qty}</span>` : ""}` : ""}
          </button>`;
        })
        .join("");
      this.hotbarEl.innerHTML = hotbarHtml;
      this.hotbarEl.querySelectorAll<HTMLButtonElement>("[data-hb]").forEach((btn) => {
        btn.addEventListener("click", () => this.cb.onSelectHotbar(Number(btn.dataset.hb)));
      });
    }

    // 2. Vitals (dirty-checked to prevent 60Hz Blink layout invalidation)
    const maxHp = Math.round(player.stats.getStat("maxHp"));
    const maxStam = Math.round(player.stats.getStat("maxStamina"));
    const maxEitr = Math.round(player.stats.getStat("maxEitr"));

    const hpPct = Math.round(Math.max(0, Math.min(100, (player.hp / maxHp) * 100)) * 2) / 2;
    if (c.hpPct !== hpPct) {
      c.hpPct = hpPct;
      this.hpFillEl.style.width = `${hpPct}%`;
    }
    const hpText = `${Math.ceil(player.hp)} / ${maxHp}`;
    if (c.hpText !== hpText) {
      c.hpText = hpText;
      this.hpTextEl.textContent = hpText;
    }

    const stamPct = Math.round(Math.max(0, Math.min(100, (player.stamina / maxStam) * 100)) * 2) / 2;
    if (c.stamPct !== stamPct) {
      c.stamPct = stamPct;
      this.stamFillEl.style.width = `${stamPct}%`;
    }
    const stamText = `${Math.round(player.stamina)} / ${maxStam}`;
    if (c.stamText !== stamText) {
      c.stamText = stamText;
      this.stamTextEl.textContent = stamText;
    }
    const stamOp = player.stamina >= maxStam - 0.5 ? "0.45" : "1.0";
    if (c.stamOp !== stamOp) {
      c.stamOp = stamOp;
      this.stamTrackEl.style.opacity = stamOp;
    }

    const eitrShown = maxEitr > 0;
    if (c.eitrShown !== eitrShown) {
      c.eitrShown = eitrShown;
      this.eitrRowEl.classList.toggle("hidden", !eitrShown);
    }
    if (eitrShown) {
      const eitrPct = Math.round(Math.max(0, Math.min(100, (player.eitr / maxEitr) * 100)) * 2) / 2;
      if (c.eitrPct !== eitrPct) {
        c.eitrPct = eitrPct;
        this.eitrFillEl.style.width = `${eitrPct}%`;
      }
      const eitrText = `${Math.round(player.eitr)} / ${maxEitr}`;
      if (c.eitrText !== eitrText) {
        c.eitrText = eitrText;
        this.eitrTextEl.textContent = eitrText;
      }
    }

    // 3. 3 Food slots (dirty-checked: updates only when food changes or minute ticks)
    let foodSig = "";
    for (let i = 0; i < 3; i++) {
      const f = player.foods[i];
      foodSig += f ? `${f.itemId}:${Math.ceil(f.remainingSec / 60)}|` : "-|";
    }
    if (c.foodSig !== foodSig) {
      c.foodSig = foodSig;
      this.foodSlotsEl.innerHTML = [0, 1, 2]
        .map((i) => {
          const f = player.foods[i];
          const def = f ? ITEMS[f.itemId] : null;
          return `<div class="food-slot ${f ? "filled" : ""}">
            ${def && f ? `${this.renderItemIconHtml(def, 22)}<span class="food-timer">${Math.ceil(f.remainingSec / 60)}m</span>` : `<span style="font-size:10px">Food</span>`}
          </div>`;
        })
        .join("");
    }

    // 4. Biome & Wind & Room Info
    const roomTag = roomCode ? ` • Room ${roomCode}` : "";
    const biomeText = `${BIOME_NAMES[biome]} • Day ${dayCount}${roomTag}`;
    if (c.biomeText !== biomeText) {
      c.biomeText = biomeText;
      this.biomeEl.textContent = biomeText;
    }
    const totalOnline = 1 + Math.max(remotePlayers.length, connectedPeers);
    const playersText = `👥 Online: ${totalOnline} [P]`;
    if (c.playersText !== playersText) {
      c.playersText = playersText;
      this.playersBadgeEl.textContent = playersText;
    }
    const windDeg = Math.round((windAngleRad * 180) / Math.PI);
    if (c.windDeg !== windDeg) {
      c.windDeg = windDeg;
      this.windArrowEl.style.transform = `rotate(${windDeg}deg)`;
    }

    // 5. Status Pills & Vignettes (dirty-checked)
    const pillsSig = `${player.status.restedSec > 0 ? player.status.comfortLevel : 0}|${player.status.wetSec > 0 ? 1 : 0}|${player.status.cold ? 1 : 0}|${player.status.freezing ? 1 : 0}|${player.status.smoked ? 1 : 0}|${player.status.corpseRunSec > 0 ? 1 : 0}|${Math.round(player.magicShieldHp)}`;
    if (c.pillsSig !== pillsSig) {
      c.pillsSig = pillsSig;
      const pills: string[] = [];
      if (player.status.restedSec > 0) {
        pills.push(`<div class="status-pill">Rested (Comfort ${player.status.comfortLevel})</div>`);
      }
      if (player.status.wetSec > 0) pills.push(`<div class="status-pill debuff">Wet</div>`);
      if (player.status.cold) pills.push(`<div class="status-pill debuff">Cold</div>`);
      if (player.status.freezing) pills.push(`<div class="status-pill debuff">Freezing!</div>`);
      if (player.status.smoked) pills.push(`<div class="status-pill debuff">Smoked</div>`);
      if (player.status.corpseRunSec > 0) pills.push(`<div class="status-pill">Corpse Run</div>`);
      if (player.magicShieldHp > 0) pills.push(`<div class="status-pill">Barrier ${Math.round(player.magicShieldHp)}</div>`);
      this.statusPillsEl.innerHTML = pills.join("");
    }

    if (c.smoked !== player.status.smoked) {
      c.smoked = player.status.smoked;
      this.smokeVignetteEl.classList.toggle("hidden", !c.smoked);
    }
    if (c.freezing !== player.status.freezing) {
      c.freezing = player.status.freezing;
      this.freezeVignetteEl.classList.toggle("hidden", !c.freezing);
    }

    // 6. Forsaken Power badge
    let forsakenText = "[F] No Power";
    if (player.activeForsakenPowerIdx !== null) {
      const b = FORSAKEN_BOSSES[player.activeForsakenPowerIdx];
      const state =
        player.forsakenPowerActiveSec > 0
          ? `ACTIVE ${Math.ceil(player.forsakenPowerActiveSec)}s`
          : player.forsakenPowerCooldownSec > 0
            ? `CD ${Math.ceil(player.forsakenPowerCooldownSec)}s`
            : "READY";
      forsakenText = `[F] ${b.powerName}: ${state}`;
    }
    if (c.forsakenText !== forsakenText) {
      c.forsakenText = forsakenText;
      this.forsakenBadgeEl.textContent = forsakenText;
    }

    // 7. Context prompt & Boss Bar & Ship Sail HUD
    const promptVisible = Boolean(contextPrompt);
    if (c.promptVisible !== promptVisible) {
      c.promptVisible = promptVisible;
      this.promptEl.classList.toggle("hidden", !promptVisible);
    }
    if (promptVisible && contextPrompt && c.promptText !== contextPrompt) {
      c.promptText = contextPrompt;
      this.promptEl.textContent = contextPrompt;
    }

    const bossVisible = Boolean(activeBoss);
    if (c.bossVisible !== bossVisible) {
      c.bossVisible = bossVisible;
      this.bossBarWrapEl.classList.toggle("hidden", !bossVisible);
    }
    if (activeBoss) {
      const bossName = activeBoss.def.name.toUpperCase();
      if (c.bossName !== bossName) {
        c.bossName = bossName;
        this.bossNameEl.textContent = bossName;
      }
      const bossPct = Math.round(Math.max(0, (activeBoss.hp / activeBoss.maxHp) * 100) * 2) / 2;
      if (c.bossPct !== bossPct) {
        c.bossPct = bossPct;
        this.bossFillEl.style.width = `${bossPct}%`;
      }
    }

    const sailVisible = Boolean(player.activeShip);
    if (c.sailVisible !== sailVisible) {
      c.sailVisible = sailVisible;
      this.sailHudEl.classList.toggle("hidden", !sailVisible);
    }
    if (player.activeShip) {
      const diag = player.activeShip.controller.lastDiagnostics;
      const sailSig = `${player.activeShip.controller.config.name}|${player.activeShip.controller.sailState}|${diag.isHeadwindDeadzone ? 1 : 0}`;
      if (c.sailSig !== sailSig) {
        c.sailSig = sailSig;
        const chevrons = ["ANCHOR (0)", "OARS (1)", "HALF SAIL (2)", "FULL SAIL (3)"][
          player.activeShip.controller.sailState
        ];
        this.sailHudEl.innerHTML = `
          <div style="font-weight:700;color:var(--accent-gold)">⛵ ${player.activeShip.controller.config.name}</div>
          <div style="font-size:13px">${chevrons}</div>
          <div style="font-size:12px;color:${diag.isHeadwindDeadzone ? "#ff7b7b" : "#b8e6b8"}">
            ${diag.isHeadwindDeadzone ? "Headwind! Use Oars (S/W)" : "Wind Catching"}
          </div>
          <div style="font-size:11px;color:var(--text-muted)">W/S Sail • A/D Rudder • E Leave</div>
        `;
      }
    }

    // 8. Toasts decay
    if (this.toastList.length > 0) {
      let dirty = false;
      for (let i = this.toastList.length - 1; i >= 0; i--) {
        this.toastList[i].ttl -= dt;
        if (this.toastList[i].ttl <= 0) {
          this.toastList.splice(i, 1);
          dirty = true;
        }
      }
      if (dirty) this.renderToasts();
    }

    // 9. Minimap update
    this.updateMinimap(player, sampler, remotePlayers);

    // 10. Floating enemy health plates, remote player nameplates & damage numbers
    this.renderFloatingOverlays(creatures, floatingNumbers, camera, remotePlayers);
  }

  private renderToasts(): void {
    this.toastFeedEl.innerHTML = this.toastList
      .map((t) => `<div class="toast-item">${t.text}</div>`)
      .join("");
  }

  private updateMinimap(
    player: PlayerController,
    sampler: WorldSampler,
    remotePlayers: RemotePlayerHudInfo[]
  ): void {
    const px = player.meshGroup.position.x;
    const pz = player.meshGroup.position.z;
    const zx = Math.floor(px / 64);
    const zz = Math.floor(pz / 64);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        this.exploredZones.add(`${zx + dx},${zz + dz}`);
      }
    }

    const size = 156;
    const scale = 1.6; // meters per pixel
    const step = 4;
    let imageUpdated = false;

    const zKey = `${Math.round(px / 8)},${Math.round(pz / 8)}`;
    if (zKey !== this.lastMinimapZone) {
      const firstDraw = this.lastMinimapZone === "";
      this.lastMinimapZone = zKey;
      this.minimapRenderCx = px;
      this.minimapRenderCz = pz;
      this.minimapRenderRow = 0;

      if (firstDraw) {
        // Render full minimap once immediately on world entry
        this.renderMinimapRows(sampler, size, scale, step, size);
        this.minimapImageCtx.drawImage(this.minimapBackCanvas, 0, 0);
        this.minimapRenderRow = -1;
        imageUpdated = true;
      }
    }

    // Time-slice subsequent minimap updates: 5 rows/frame (~195 samples instead of 1,521 in one frame)
    if (this.minimapRenderRow >= 0) {
      this.renderMinimapRows(sampler, size, scale, step, 5);
      if (this.minimapRenderRow >= size) {
        this.minimapImageCtx.drawImage(this.minimapBackCanvas, 0, 0);
        this.minimapRenderRow = -1;
        imageUpdated = true;
      }
    }

    const yawBucket = Math.round((player.yawRad * 180) / Math.PI / 2);
    let drawKey = `${yawBucket}|${remotePlayers.length}`;
    for (let i = 0; i < remotePlayers.length; i++) {
      const rp = remotePlayers[i];
      drawKey += `|${Math.round(rp.pos.x - px)},${Math.round(rp.pos.z - pz)}`;
    }
    if (!imageUpdated && drawKey === this.lastMinimapDrawKey) return;
    this.lastMinimapDrawKey = drawKey;

    this.minimapCtx.clearRect(0, 0, size, size);
    this.minimapCtx.drawImage(this.minimapImageCanvas, 0, 0);

    // Draw remote Vikings on circular minimap
    for (const rp of remotePlayers) {
      const dx = (rp.pos.x - px) / scale;
      const dz = (rp.pos.z - pz) / scale;
      const dist = Math.hypot(dx, dz);
      const maxR = 68;
      const clampedX = dist > maxR ? (dx / dist) * maxR : dx;
      const clampedZ = dist > maxR ? (dz / dist) * maxR : dz;
      this.minimapCtx.fillStyle = "#5ce1ff";
      this.minimapCtx.beginPath();
      this.minimapCtx.arc(78 + clampedX, 78 + clampedZ, 4.5, 0, Math.PI * 2);
      this.minimapCtx.fill();
      this.minimapCtx.strokeStyle = "#ffffff";
      this.minimapCtx.lineWidth = 1.5;
      this.minimapCtx.stroke();
    }

    // Center Viking arrow
    this.minimapCtx.save();
    this.minimapCtx.translate(78, 78);
    this.minimapCtx.rotate(-player.yawRad);
    this.minimapCtx.fillStyle = "#ffffff";
    this.minimapCtx.beginPath();
    this.minimapCtx.moveTo(0, -6);
    this.minimapCtx.lineTo(5, 5);
    this.minimapCtx.lineTo(-5, 5);
    this.minimapCtx.closePath();
    this.minimapCtx.fill();
    this.minimapCtx.restore();
  }

  private renderMinimapRows(
    sampler: WorldSampler,
    size: number,
    scale: number,
    step: number,
    maxRows: number
  ): void {
    const mCtx = this.minimapBackCtx;
    const cx = this.minimapRenderCx;
    const cz = this.minimapRenderCz;
    let rowsDone = 0;
    while (this.minimapRenderRow < size && rowsDone < maxRows) {
      const y = this.minimapRenderRow;
      const wz = cz + (y - size / 2) * scale;
      const czz = Math.floor(wz / 64);
      for (let x = 0; x < size; x += step) {
        const wx = cx + (x - size / 2) * scale;
        const czx = Math.floor(wx / 64);
        if (!this.exploredZones.has(`${czx},${czz}`)) {
          mCtx.fillStyle = "#0e1318";
        } else {
          sampler.sampleBiomeAndHeightInto(wx, wz, this.minimapSampleBuf);
          mCtx.fillStyle = this.biomeColor(this.minimapSampleBuf[0], this.minimapSampleBuf[1]);
        }
        mCtx.fillRect(x, y, step, step);
      }
      this.minimapRenderRow += step;
      rowsDone++;
    }
  }

  private acquirePlayerPlate(idx: number) {
    let entry = this.playerPlatePool[idx];
    if (!entry) {
      const root = document.createElement("div");
      root.className = "player-hp-plate";
      root.style.left = "0px";
      root.style.top = "0px";
      root.style.willChange = "transform";
      const nameEl = document.createElement("div");
      nameEl.className = "p-name";
      const track = document.createElement("div");
      track.className = "p-track";
      const fillEl = document.createElement("div");
      fillEl.className = "p-fill";
      track.appendChild(fillEl);
      root.appendChild(nameEl);
      root.appendChild(track);
      this.floatingLayerEl.appendChild(root);
      entry = { root, nameEl, fillEl, lastName: "", lastPct: -1, visible: true };
      this.playerPlatePool[idx] = entry;
    }
    return entry;
  }

  private acquireEnemyPlate(idx: number) {
    let entry = this.enemyPlatePool[idx];
    if (!entry) {
      const root = document.createElement("div");
      root.className = "enemy-hp-plate";
      root.style.left = "0px";
      root.style.top = "0px";
      root.style.willChange = "transform";
      const nameEl = document.createElement("div");
      nameEl.className = "e-name";
      const track = document.createElement("div");
      track.className = "e-track";
      const fillEl = document.createElement("div");
      fillEl.className = "e-fill";
      track.appendChild(fillEl);
      root.appendChild(nameEl);
      root.appendChild(track);
      this.floatingLayerEl.appendChild(root);
      entry = { root, nameEl, fillEl, lastName: "", lastColor: "", lastPct: -1, visible: true };
      this.enemyPlatePool[idx] = entry;
    }
    return entry;
  }

  private acquireDmgFloat(idx: number) {
    let entry = this.dmgFloatPool[idx];
    if (!entry) {
      const root = document.createElement("div");
      root.className = "float-dmg";
      root.style.left = "0px";
      root.style.top = "0px";
      root.style.willChange = "transform";
      this.floatingLayerEl.appendChild(root);
      entry = { root, lastText: "", lastColor: "", visible: true };
      this.dmgFloatPool[idx] = entry;
    }
    return entry;
  }

  private renderFloatingOverlays(
    creatures: Iterable<ActiveCreature>,
    floatingNumbers: FloatingDamageNumber[],
    camera: THREE.Camera,
    remotePlayers: RemotePlayerHudInfo[]
  ): void {
    const w = window.innerWidth;
    const h = window.innerHeight;

    let pIdx = 0;
    for (const rp of remotePlayers) {
      this.projVec.set(rp.pos.x, rp.pos.y + 2.35, rp.pos.z).project(camera);
      if (this.projVec.z > 1) continue;
      const sx = Math.round((this.projVec.x * 0.5 + 0.5) * w);
      const sy = Math.round((-this.projVec.y * 0.5 + 0.5) * h);
      const pct = Math.round(Math.max(0, Math.min(100, (rp.hp / Math.max(1, rp.maxHp)) * 100)));
      const label = `${rp.isHost ? "👑 " : ""}${rp.name}`;

      const entry = this.acquirePlayerPlate(pIdx++);
      if (!entry.visible) {
        entry.root.style.display = "";
        entry.visible = true;
      }
      entry.root.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
      if (entry.lastName !== label) {
        entry.lastName = label;
        entry.nameEl.textContent = label;
      }
      if (entry.lastPct !== pct) {
        entry.lastPct = pct;
        entry.fillEl.style.width = `${pct}%`;
      }
    }
    for (let i = pIdx; i < this.playerPlatePool.length; i++) {
      const e = this.playerPlatePool[i];
      if (e.visible) {
        e.root.style.display = "none";
        e.visible = false;
      }
    }

    let eIdx = 0;
    for (const c of creatures) {
      if (c.hp >= c.maxHp && c.staggerTimer <= 0) continue;
      if (c.bb.distSq > 900) continue;
      this.projVec.set(c.pos.x, c.pos.y + 1.8 * c.def.scale, c.pos.z).project(camera);
      if (this.projVec.z > 1) continue;
      const sx = Math.round((this.projVec.x * 0.5 + 0.5) * w);
      const sy = Math.round((-this.projVec.y * 0.5 + 0.5) * h);
      const pct = Math.round(Math.max(0, Math.min(100, (c.hp / c.maxHp) * 100)));
      const label = `${c.def.name}${c.stars > 0 ? "★".repeat(c.stars) : ""}`;
      const color = c.staggerTimer > 0 ? "#ffd93b" : "#fff";

      const entry = this.acquireEnemyPlate(eIdx++);
      if (!entry.visible) {
        entry.root.style.display = "";
        entry.visible = true;
      }
      entry.root.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
      if (entry.lastName !== label) {
        entry.lastName = label;
        entry.nameEl.textContent = label;
      }
      if (entry.lastColor !== color) {
        entry.lastColor = color;
        entry.nameEl.style.color = color;
      }
      if (entry.lastPct !== pct) {
        entry.lastPct = pct;
        entry.fillEl.style.width = `${pct}%`;
      }
    }
    for (let i = eIdx; i < this.enemyPlatePool.length; i++) {
      const e = this.enemyPlatePool[i];
      if (e.visible) {
        e.root.style.display = "none";
        e.visible = false;
      }
    }

    let dIdx = 0;
    for (const f of floatingNumbers) {
      this.projVec.set(f.x, f.y, f.z).project(camera);
      if (this.projVec.z > 1) continue;
      const sx = Math.round((this.projVec.x * 0.5 + 0.5) * w);
      const sy = Math.round((-this.projVec.y * 0.5 + 0.5) * h);

      const entry = this.acquireDmgFloat(dIdx++);
      if (!entry.visible) {
        entry.root.style.display = "";
        entry.visible = true;
      }
      entry.root.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%)`;
      if (entry.lastText !== f.text) {
        entry.lastText = f.text;
        entry.root.textContent = f.text;
      }
      if (entry.lastColor !== f.color) {
        entry.lastColor = f.color;
        entry.root.style.color = f.color;
      }
    }
    for (let i = dIdx; i < this.dmgFloatPool.length; i++) {
      const e = this.dmgFloatPool[i];
      if (e.visible) {
        e.root.style.display = "none";
        e.visible = false;
      }
    }
  }

  private biomeColor(h: number, biome: BiomeId): string {
    if (h < -0.5 || biome === BiomeId.Ocean) return "#1e4b6e";
    switch (biome) {
      case BiomeId.Meadows:
        return "#5a8c42";
      case BiomeId.BlackForest:
        return "#2e4d29";
      case BiomeId.Swamp:
        return "#40452e";
      case BiomeId.Mountain:
        return "#cfd9e3";
      case BiomeId.Plains:
        return "#b39947";
      case BiomeId.Mistlands:
        return "#4d4c6e";
      case BiomeId.Ashlands:
        return "#6b281c";
      case BiomeId.DeepNorth:
        return "#a6d2eb";
      default:
        return "#5a8c42";
    }
  }
}
