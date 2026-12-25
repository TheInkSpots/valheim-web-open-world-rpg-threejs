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
  | "gm_console"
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
  onStartGmMap?: () => Promise<void>;
  onHostOnline: (name: string, seed: string, wsUrl?: string, roomCode?: string) => Promise<string>;
  onJoinOnline: (name: string, roomCode: string, wsUrl?: string) => Promise<void>;
  onQuickCoop?: (name: string, seed: string, roomCode: string, wsUrl?: string) => Promise<string>;
  onExitToMenu?: () => Promise<void>;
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
  onOpenGmConsole?: () => void;
  onExecuteGmCommand?: (cmd: string) => string;
  onSendChat: (text: string) => void;
  onModalChanged: (modal: ActiveModal) => void;
  onPixelRatioChange: (cap: number) => void;
  onShakeStrengthChange: (val: number) => void;
  onReduceFlashChange: (val: boolean) => void;
  onGetMapMetadata?: () => {
    worldSeed: string;
    altars: Array<{ bossIndex: number; name: string; x: number; z: number; discovered: boolean }>;
    bedsAndPortals: Array<{ id: string; x: number; z: number }>;
    lastDeath: { x: number; z: number } | null;
  };
  onGetSelectedBuildId?: () => string;
  onIsNoCost?: () => boolean;
}

export class HudAndMenus {
  public activeModal: ActiveModal = "title";
  private toastList: Array<{ id: number; text: string; ttl: number }> = [];
  private nextToastId = 1;
  private controlsHelpVisible = true;
  private selectedBuildCategory: BuildCategory | "All" = "All";
  private invFilter: "all" | "gear" | "food" | "mat" = "all";
  private invRightTab: "craft" | "skills" = "craft";
  private activeStationContext: { id: StationType; name: string } | null = null;
  private activeChest: ChestContainerState | null = null;
  private exploredZones = new Set<string>();
  private mapPins: MapPin[] = [];
  private mapZoomIndex = 0; // 1x, 2x, 4x, 8x, 16x matching Godot WorldMapOverlay
  private mapCenterWorld = { x: 0, z: 0 };
  private hasSavedWorld = false;
  private menuMuted = false;
  private gmLogs: string[] = [
    "Valheim GM Console ready. Type 'help' for commands (god, nocost, give, spawn, tp, heal, time, skip_queues).",
  ];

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
  private reticleWrapEl!: HTMLDivElement;
  private bowBarWrapEl!: HTMLDivElement;
  private bowBarFillEl!: HTMLDivElement;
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
    this.hasSavedWorld = hasSave;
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
      <div id="reticle-wrap" style="position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);pointer-events:none;z-index:12">
        <div id="ret-l" style="position:absolute;top:-1px;left:-11px;width:7px;height:2px;background:rgba(255,244,214,0.9);box-shadow:0 0 3px #000"></div>
        <div id="ret-r" style="position:absolute;top:-1px;left:4px;width:7px;height:2px;background:rgba(255,244,214,0.9);box-shadow:0 0 3px #000"></div>
        <div id="ret-t" style="position:absolute;left:-1px;top:-11px;width:2px;height:7px;background:rgba(255,244,214,0.9);box-shadow:0 0 3px #000"></div>
        <div id="ret-b" style="position:absolute;left:-1px;top:4px;width:2px;height:7px;background:rgba(255,244,214,0.9);box-shadow:0 0 3px #000"></div>
        <div id="bow-bar-wrap" class="hidden" style="position:absolute;left:-32px;top:22px;width:64px;height:6px;background:rgba(12,10,8,0.85);border:1px solid #a88743;border-radius:3px;overflow:hidden">
          <div id="bow-bar-fill" style="height:100%;width:0%;background:linear-gradient(90deg,#e6a832,#fff199)"></div>
        </div>
      </div>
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
    this.reticleWrapEl = this.hudEl.querySelector("#reticle-wrap")!;
    this.bowBarWrapEl = this.hudEl.querySelector("#bow-bar-wrap")!;
    this.bowBarFillEl = this.hudEl.querySelector("#bow-bar-fill")!;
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

  public updateBowCrosshair(active: boolean, charge01: number): void {
    const c = Math.max(0, Math.min(1, charge01));
    this.bowBarWrapEl.classList.toggle("hidden", !active);
    if (active) {
      this.bowBarFillEl.style.width = `${Math.round(c * 100)}%`;
      this.bowBarFillEl.style.background =
        c >= 0.85 ? "linear-gradient(90deg,#ffcf40,#ffffff)" : "linear-gradient(90deg,#d99226,#ffe07d)";
    }
    const gap = active ? 11 - c * 9.5 : 4;
    const l = this.reticleWrapEl.querySelector("#ret-l") as HTMLDivElement | null;
    const r = this.reticleWrapEl.querySelector("#ret-r") as HTMLDivElement | null;
    const t = this.reticleWrapEl.querySelector("#ret-t") as HTMLDivElement | null;
    const b = this.reticleWrapEl.querySelector("#ret-b") as HTMLDivElement | null;
    const col = active && c >= 0.85 ? "#ffe566" : "rgba(255,244,214,0.9)";
    if (l) { l.style.left = `${-(gap + 7)}px`; l.style.background = col; }
    if (r) { r.style.left = `${gap}px`; r.style.background = col; }
    if (t) { t.style.top = `${-(gap + 7)}px`; t.style.background = col; }
    if (b) { b.style.top = `${gap}px`; b.style.background = col; }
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
    worldSeed?: string,
    stationContext?: { id: StationType; name: string } | null
  ): void {
    this.activeModal = modal;
    if (chest) this.activeChest = chest;
    if (modal === "inventory") {
      this.activeStationContext = stationContext ?? null;
      if (stationContext) this.invRightTab = "craft";
    } else {
      this.activeStationContext = null;
    }
    this.cb.onModalChanged(modal);

    if (modal === "none") {
      this.modalEl.classList.add("hidden");
      this.hudEl.classList.remove("hidden");
      return;
    }

    this.modalEl.classList.remove("hidden");
    this.modalEl.style.background = modal === "title" ? "rgba(5, 8, 13, 0.14)" : "";
    this.modalEl.style.backdropFilter = modal === "title" ? "none" : "";
    if (modal === "title") {
      this.hudEl.classList.add("hidden");
      this.renderTitleModal(this.hasSavedWorld);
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
      } else if (modal === "gm_console") {
        this.renderGmConsoleModal();
      } else if (modal === "pause") {
        this.renderPauseModal(roomCode || "", connectedPeers || 0);
      }
    }
  }

  private renderTitleModal(hasSave: boolean): void {
    this.modalEl.style.background = "rgba(5, 8, 13, 0.14)";
    this.modalEl.style.backdropFilter = "none";
    const defaultWs = defaultSignalingUrl();
    const urlParams =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const hasWsParam = Boolean(urlParams?.get("ws"));
    const prefillRoom = (urlParams?.get("room") || DEFAULT_ROOM_CODE).toUpperCase();

    this.modalEl.innerHTML = `
      <div style="position:fixed;inset:0;pointer-events:none">
        <!-- Top-right version & audio bar (matches Godot MainMenu) -->
        <div style="position:absolute;top:14px;right:18px;display:flex;align-items:center;gap:8px;pointer-events:auto">
          <span style="font-size:12px;color:#d6ccb5;opacity:0.9;text-shadow:0 1px 3px #000">v8.0 WebGPU</span>
          <button id="btn-menu-mute" class="btn" style="padding:4px 10px;font-size:12px">Audio: ${this.menuMuted ? "OFF" : "ON"}</button>
        </div>

        <!-- Left-aligned Valheim obsidian-gold menu card (matches Godot MainMenu) -->
        <div class="panel" style="position:absolute;top:40px;left:32px;width:min(330px, 88vw);background:rgba(14,18,24,0.84);border:2px solid rgba(188,142,80,0.92);pointer-events:auto;padding:18px">
          <h1 style="margin:0 0 2px;font-size:30px;letter-spacing:2px;color:#f5cf75;text-shadow:0 2px 6px rgba(0,0,0,0.8)">VALHEIM</h1>
          <div style="font-size:11px;letter-spacing:1.2px;color:#d4cbb8;margin-bottom:10px">WEB EDITION | NORSE SURVIVAL RPG</div>
          <hr style="border:none;border-top:1px solid rgba(188,142,80,0.35);margin:8px 0 12px" />
          <div style="display:flex;flex-direction:column;gap:8px">
            ${
              hasSave
                ? `<button id="btn-continue-save" class="btn" style="text-align:left;color:#def5cc">CONTINUE (Saved World)</button>`
                : `<button class="btn" disabled style="text-align:left;opacity:0.48">CONTINUE (No Save)</button>`
            }
            <button id="btn-play-solo" class="btn btn-primary" style="text-align:left">PLAY WORLDS (Solo)</button>
            <div style="display:flex;gap:6px;align-items:center;padding:6px 8px;background:rgba(0,0,0,0.28);border:1px solid rgba(188,142,80,0.35);border-radius:4px">
              <span style="font-size:11px;color:#c2b59f;white-space:nowrap">Seed:</span>
              <input id="lobby-seed" class="input-field" value="MIDGARD" style="flex:1;padding:4px 6px;font-size:12px" />
              <button id="btn-rand-seed" class="btn" type="button" style="padding:3px 7px;font-size:12px" title="Random Seed">🎲</button>
            </div>
            <button id="btn-menu-settings" class="btn" style="text-align:left">SETTINGS</button>
            <button id="btn-gm-test-map" class="btn" style="text-align:left;color:#fad175;border-color:#9e7b3c">GM TEST MAP</button>
            <label class="btn" style="display:flex;align-items:center;cursor:pointer;font-size:13px">
              IMPORT .VWEB SAVE
              <input id="input-import-vweb" type="file" accept=".vweb,.json" style="display:none" />
            </label>
          </div>
          <div id="menu-settings-drawer" class="hidden" style="margin-top:10px;padding-top:10px;border-top:1px solid rgba(188,142,80,0.35);display:flex;flex-direction:column;gap:6px;font-size:12px">
            <label style="display:flex;justify-content:space-between;align-items:center">
              <span>Master Volume</span>
              <input id="menu-vol-master" type="range" min="0" max="1" step="0.05" value="${this.audio.getBusVolume("Master")}" />
            </label>
            <label style="display:flex;justify-content:space-between;align-items:center">
              <span>Resolution DPR</span>
              <select id="menu-sel-dpr" class="input-field" style="padding:2px 6px;font-size:12px">
                <option value="1.0">1.0x</option>
                <option value="1.5" selected>1.5x</option>
                <option value="2.0">2.0x</option>
              </select>
            </label>
          </div>
        </div>

        <!-- Bottom-right Quick Co-op (WebRTC P2P) card (matches Godot MainMenu) -->
        <div class="panel" style="position:absolute;bottom:20px;right:24px;width:min(436px, 92vw);background:rgba(14,18,26,0.88);border:2px solid rgba(188,142,80,0.9);pointer-events:auto;padding:12px 14px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <strong style="font-size:12px;color:#f3cf75;letter-spacing:0.6px">QUICK CO-OP (WebRTC P2P / Godot Compatible)</strong>
            <label style="font-size:11px;color:#c2b59f;display:flex;align-items:center;gap:4px;cursor:pointer">
              <input id="chk-custom-url" type="checkbox" ${hasWsParam ? "checked" : ""} /> Custom Server URL
            </label>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px">
            <input id="lobby-name" class="input-field" value="Ragnar" maxlength="24" placeholder="Your Name (empty = random Viking)" style="padding:6px 8px;font-size:13px" />
            <div id="custom-url-row" class="${hasWsParam ? "" : "hidden"}">
              <input id="lobby-ws-url" class="input-field" value="${defaultWs}" placeholder="wss://valheim.298787.xyz" style="width:100%;padding:5px 8px;font-size:12px" />
            </div>
            <div style="display:flex;gap:6px">
              <input id="lobby-room-code" class="input-field" value="${prefillRoom}" placeholder="Room Code (e.g. MIDGARD)" style="flex:1;padding:6px 8px;font-size:13px;text-transform:uppercase" />
              <button id="btn-rand-room" class="btn" type="button" style="padding:4px 10px;font-size:12px">Rnd</button>
            </div>
            <div style="display:flex;gap:6px">
              <button id="btn-quick-coop" class="btn btn-primary" style="flex:1;font-size:13px">Quick Co-op</button>
              <button id="btn-host-coop" class="btn" style="padding:6px 12px;font-size:13px">Host</button>
              <button id="btn-join-coop" class="btn" style="padding:6px 12px;font-size:13px">Join</button>
            </div>
            <div id="lobby-status" style="font-size:11px;color:#d6c9b0;min-height:15px">
              ${hasWsParam ? "Tunnel URL loaded from ?ws= parameter. Ready to connect." : `Shared signaling: ${defaultWs} — Godot &amp; Three.js cross-play ready.`}
            </div>
          </div>
        </div>
      </div>
    `;

    const nameInput = this.modalEl.querySelector("#lobby-name") as HTMLInputElement;
    const seedInput = this.modalEl.querySelector("#lobby-seed") as HTMLInputElement;
    const wsInput = this.modalEl.querySelector("#lobby-ws-url") as HTMLInputElement;
    const codeInput = this.modalEl.querySelector("#lobby-room-code") as HTMLInputElement;
    const statusEl = this.modalEl.querySelector("#lobby-status") as HTMLDivElement;

    this.modalEl.querySelector("#btn-menu-mute")?.addEventListener("click", (e) => {
      this.menuMuted = !this.menuMuted;
      this.audio.setBusVolume("Master", this.menuMuted ? 0 : 0.75);
      (e.currentTarget as HTMLButtonElement).textContent = `Audio: ${this.menuMuted ? "OFF" : "ON"}`;
    });

    this.modalEl.querySelector("#btn-menu-settings")?.addEventListener("click", () => {
      this.modalEl.querySelector("#menu-settings-drawer")?.classList.toggle("hidden");
    });
    this.modalEl.querySelector("#menu-vol-master")?.addEventListener("input", (e) => {
      this.audio.setBusVolume("Master", Number((e.target as HTMLInputElement).value));
    });
    this.modalEl.querySelector("#menu-sel-dpr")?.addEventListener("change", (e) => {
      this.cb.onPixelRatioChange(Number((e.target as HTMLSelectElement).value));
    });

    this.modalEl.querySelector("#chk-custom-url")?.addEventListener("change", (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.modalEl.querySelector("#custom-url-row")?.classList.toggle("hidden", !checked);
    });

    this.modalEl.querySelector("#btn-rand-seed")?.addEventListener("click", () => {
      seedInput.value = `ODIN-${Math.floor(100 + Math.random() * 899)}`;
    });

    this.modalEl.querySelector("#btn-rand-room")?.addEventListener("click", () => {
      const pref = ["ODIN", "THOR", "FREYA", "VALK", "TYR"];
      codeInput.value = `${pref[Math.floor(Math.random() * pref.length)]}-${Math.floor(100 + Math.random() * 899)}`;
    });

    this.modalEl.querySelector("#btn-play-solo")?.addEventListener("click", async () => {
      this.audio.ensureStarted();
      this.audio.playSfx("ui");
      await this.cb.onStartSolo(nameInput.value || "Viking", seedInput.value || "MIDGARD", false);
    });

    this.modalEl.querySelector("#btn-continue-save")?.addEventListener("click", async () => {
      this.audio.ensureStarted();
      this.audio.playSfx("ui");
      await this.cb.onStartSolo(nameInput.value || "Viking", seedInput.value || "MIDGARD", true);
    });

    this.modalEl.querySelector("#btn-gm-test-map")?.addEventListener("click", async () => {
      this.audio.ensureStarted();
      this.audio.playSfx("ui");
      await this.cb.onStartGmMap?.();
    });

    this.modalEl.querySelector("#btn-quick-coop")?.addEventListener("click", async () => {
      this.audio.ensureStarted();
      const wsUrl = normalizeSignalingUrl(wsInput.value || defaultWs);
      wsInput.value = wsUrl;
      saveSignalingUrl(wsUrl);
      const roomCode = (codeInput.value.trim() || DEFAULT_ROOM_CODE).toUpperCase();
      statusEl.textContent = `Connecting to ${roomCode}...`;
      try {
        if (this.cb.onQuickCoop) {
          const code = await this.cb.onQuickCoop(
            nameInput.value || `Viking_${Math.floor(1000 + Math.random() * 8999)}`,
            seedInput.value || "MIDGARD",
            roomCode,
            wsUrl
          );
          statusEl.textContent = `Room: ${code}`;
        } else {
          await this.cb.onHostOnline(nameInput.value || "Viking", seedInput.value || "MIDGARD", wsUrl, roomCode);
        }
      } catch (err) {
        statusEl.textContent = String((err as Error).message);
      }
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
    // 3-Column Valheim Inventory & Crafting UI matching Godot InventoryScreen with HTML5 Drag-and-Drop
    const inv = player.inventory;
    const weight = inv.getTotalWeight();
    const maxWeight = Math.round(player.stats.getStat("carryWeight"));
    const weightPct = Math.min(100, Math.round((weight / Math.max(1, maxWeight)) * 100));

    const equipDefs: Array<{ key: "head" | "chest" | "cape" | "utility" | "weapon" | "shield"; label: string; itemId: string | null }> = [
      { key: "head", label: "HEAD", itemId: inv.equippedHeadId },
      { key: "chest", label: "CHEST", itemId: inv.equippedChestId },
      { key: "cape", label: "CAPE", itemId: inv.equippedCapeId },
      { key: "weapon", label: "MAIN", itemId: inv.equippedWeaponId },
      { key: "shield", label: "OFF", itemId: inv.equippedShieldId },
      { key: "utility", label: "UTIL", itemId: inv.equippedUtilityId },
    ];
    const equipHtml = equipDefs
      .map((eq) => {
        const def = eq.itemId ? ITEMS[eq.itemId] : null;
        return `<button class="inv-slot" data-equip-slot="${eq.key}" title="${def ? `${def.name} (Click to unequip)` : `${eq.label} slot (Drag item here)`}" style="width:62px;height:62px;position:relative;border-color:${def ? "#f0c26b" : "#5a4d3a"};background:${def ? "rgba(60,44,24,0.92)" : "rgba(20,16,13,0.86)"}">
          <span style="position:absolute;top:2px;left:3px;font-size:9px;color:#b8a98e;font-weight:700">${eq.label}</span>
          ${def ? this.renderItemIconHtml(def, 32) : `<span style="font-size:10px;color:#6e6250">--</span>`}
        </button>`;
      })
      .join("");

    const matchesFilter = (itemId: string): boolean => {
      if (this.invFilter === "all") return true;
      const d = ITEMS[itemId];
      if (!d) return true;
      if (this.invFilter === "gear") return Boolean(d.weapon || d.shield || d.armor || d.category === "tool" || d.category === "ammo");
      if (this.invFilter === "food") return Boolean(d.food || d.category === "mead");
      return d.category === "resource" || d.category === "trophy" || d.category === "key";
    };

    const bagHtml = inv.slots
      .map((s, idx) => {
        const def = s ? ITEMS[s.itemId] : null;
        const dimmed = s && !matchesFilter(s.itemId);
        const equipped =
          s &&
          (inv.equippedWeaponId === s.itemId ||
            inv.equippedShieldId === s.itemId ||
            inv.equippedHeadId === s.itemId ||
            inv.equippedChestId === s.itemId ||
            inv.equippedCapeId === s.itemId ||
            inv.equippedUtilityId === s.itemId);
        const isHotbar = idx < 8;
        return `<button class="inv-slot" draggable="${s ? "true" : "false"}" data-slot="${idx}" title="${def ? `${def.name} — Drag to move/merge • Click to Eat/Equip • Shift+Click to Split` : isHotbar ? `Hotbar ${idx + 1} (Drop item here)` : "Empty Slot (Drop item here)"}" style="opacity:${dimmed ? 0.35 : 1};border-color:${equipped ? "#f0c26b" : isHotbar ? "#7d6440" : "#4a4035"};background:${equipped ? "rgba(62,46,24,0.94)" : isHotbar ? "rgba(32,26,20,0.92)" : "rgba(22,18,15,0.88)"}">
          ${isHotbar ? `<span class="hotbar-key">${idx + 1}</span>` : ""}
          ${def ? `${this.renderItemIconHtml(def, 30)}<span class="hotbar-qty">${s!.qty > 1 ? s!.qty : ""}</span>` : ""}
        </button>`;
      })
      .join("");

    const filterBtns = (["all", "gear", "food", "mat"] as const)
      .map((f) => {
        const label = f === "all" ? "All" : f === "gear" ? "Gear" : f === "food" ? "Food" : "Mat";
        return `<button class="btn ${this.invFilter === f ? "btn-primary" : ""}" data-inv-filter="${f}" style="padding:3px 9px;font-size:11px">${label}</button>`;
      })
      .join("");

    const stFilter = this.activeStationContext?.id ?? null;
    const allRecipes = RECIPES.filter((r) => {
      if (stFilter) {
        return r.station === stFilter || (stFilter === "workbench" && r.station === "hand");
      }
      return inv.discoveredRecipes.has(r.id) || stations.has(r.station);
    });
    const recipesHtml = allRecipes
      .map((r) => {
        const outDef = ITEMS[r.outputItem];
        const hasStation = r.station === "hand" || stations.has(r.station) || (stFilter !== null && r.station === stFilter);
        const canAfford = Object.entries(r.inputs).every(([k, n]) => inv.countItem(k) >= n);
        const costPills = Object.entries(r.inputs)
          .map(([k, n]) => {
            const have = inv.countItem(k);
            const matDef = ITEMS[k];
            const ok = have >= n;
            return `<span style="display:inline-flex;align-items:center;gap:2px;font-size:11px;color:${ok ? "#9ae89e" : "#f07c70"}">${this.renderItemIconHtml(matDef || null, 14)}${have}/${n}</span>`;
          })
          .join(" ");
        return `<div class="recipe-row" style="padding:6px 8px;gap:8px;border:1px solid rgba(138,104,64,0.45);background:rgba(24,19,14,0.88);border-radius:4px">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">
            ${this.renderItemIconHtml(outDef || null, 28)}
            <div style="min-width:0">
              <div style="font-weight:700;font-size:12px;color:#f5ebd6">${this.escapeHtml(outDef?.name || r.outputItem)} ×${r.outputQty} <span style="font-size:10px;color:#b8aa90">(${r.station})</span></div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:2px">${costPills}</div>
            </div>
          </div>
          <button class="btn ${hasStation && canAfford ? "btn-primary" : ""}" data-craft="${r.id}" style="padding:4px 10px;font-size:12px" ${hasStation && canAfford ? "" : "disabled"}>Craft</button>
        </div>`;
      })
      .join("");

    const skillsHtml = Object.entries(player.stats.skills)
      .map(([k, v]) => {
        const pct = Math.min(100, Math.round(v.level));
        return `<div style="margin-bottom:5px;font-size:12px">
          <div style="display:flex;justify-content:space-between"><span>${k}</span><strong style="color:#f0c26b">Lv ${v.level}</strong></div>
          <div style="height:5px;background:rgba(255,255,255,0.1);border-radius:3px;overflow:hidden"><div style="height:100%;width:${pct}%;background:#e6b85c"></div></div>
        </div>`;
      })
      .join("");

    const stationBanner = this.activeStationContext
      ? `${this.activeStationContext.name} Crafting`
      : `Crafting (${[...stations].join(", ")})`;

    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(1100px, 96vw);max-height:88vh;display:flex;flex-direction:column;border:2px solid rgba(188,142,80,0.92);padding:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap">
          <h2 style="margin:0;color:#f5d68a">${this.activeStationContext ? `${this.escapeHtml(this.activeStationContext.name)} — ` : ""}Viking Inventory &amp; Crafting</h2>
          <div style="display:flex;gap:6px;align-items:center">
            <button id="btn-pvp-toggle" class="btn ${player.status.pvpEnabled ? "btn-danger" : ""}" style="font-size:12px;padding:4px 10px">
              ⚔️ PvP: ${player.status.pvpEnabled ? "ON" : "OFF"}
            </button>
            <button id="btn-inv-save" class="btn" style="font-size:12px;padding:4px 10px">Save World</button>
            <button id="btn-close-modal" class="btn" style="font-size:12px;padding:4px 10px">Close [Tab]</button>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:168px 1fr 330px;gap:12px;min-height:0;flex:1;overflow:auto">
          <!-- Left: Equipment Paperdoll & Stats -->
          <div style="background:rgba(12,10,8,0.65);border:1px solid #594b34;border-radius:6px;padding:10px;display:flex;flex-direction:column;gap:8px">
            <div style="font-size:12px;font-weight:700;color:#f0c26b;text-align:center">${this.escapeHtml(player.name)}</div>
            <div style="display:grid;grid-template-columns:repeat(2,62px);gap:6px;justify-content:center">${equipHtml}</div>
            <div style="margin-top:auto;font-size:11px;color:#d6c9b4;border-top:1px solid rgba(255,255,255,0.1);padding-top:8px;display:flex;flex-direction:column;gap:3px">
              <div>Armor: <strong style="color:#fff">${Math.round(player.stats.getStat("armor"))}</strong></div>
              <div>HP: <strong style="color:#ff8a80">${Math.ceil(player.hp)}/${Math.round(player.stats.getStat("maxHp"))}</strong></div>
              <div>Stamina: <strong style="color:#ffd875">${Math.round(player.stamina)}/${Math.round(player.stats.getStat("maxStamina"))}</strong></div>
              <div>Comfort: <strong style="color:#9ee89e">${player.status.comfortLevel}</strong></div>
            </div>
          </div>

          <!-- Center: 32-Slot Drag-and-Drop Bag Grid -->
          <div style="display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
              <div style="display:flex;gap:4px">${filterBtns}</div>
              <button id="btn-sort-bag" class="btn" style="padding:3px 10px;font-size:11px">Sort Bag</button>
            </div>
            <div class="inv-grid" style="grid-template-columns:repeat(8, minmax(46px, 54px));gap:5px">${bagHtml}</div>
            <div style="margin-top:4px">
              <div style="display:flex;justify-content:space-between;font-size:11px;color:#c2b59f;margin-bottom:2px">
                <span>Carry Weight (Drag slots to swap/merge • Click to Eat/Equip • Shift+Click to Split)</span>
                <strong style="color:${weight > maxWeight ? "#ff6868" : "#fff"}">${weight} / ${maxWeight}</strong>
              </div>
              <div style="height:6px;background:rgba(0,0,0,0.5);border:1px solid #4d4741;border-radius:3px;overflow:hidden">
                <div style="height:100%;width:${weightPct}%;background:${weight > maxWeight ? "#e04444" : "#d9a926"}"></div>
              </div>
            </div>
          </div>

          <!-- Right: Station Crafting & Skills -->
          <div style="background:rgba(12,10,8,0.65);border:1px solid #594b34;border-radius:6px;padding:10px;display:flex;flex-direction:column;min-height:0">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px">
              <strong style="font-size:13px;color:#f0c26b">${this.escapeHtml(stationBanner)}</strong>
              ${this.activeStationContext ? `<button id="btn-show-all-recipes" class="btn" style="padding:2px 6px;font-size:10px">All</button>` : ""}
            </div>
            <div style="display:flex;gap:6px;margin-bottom:8px">
              <button class="btn ${this.invRightTab === "craft" ? "btn-primary" : ""}" data-inv-tab="craft" style="flex:1;padding:4px;font-size:12px">Craft (${allRecipes.length})</button>
              <button class="btn ${this.invRightTab === "skills" ? "btn-primary" : ""}" data-inv-tab="skills" style="flex:1;padding:4px;font-size:12px">Skills (18)</button>
            </div>
            <div class="recipe-list" style="flex:1;overflow:auto;max-height:420px;display:flex;flex-direction:column;gap:5px">
              ${this.invRightTab === "craft" ? recipesHtml || '<div style="font-size:12px;color:#a89c86;padding:8px">No recipes for this station yet.</div>' : skillsHtml}
            </div>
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
    this.modalEl.querySelector("#btn-inv-save")?.addEventListener("click", async () => {
      await this.cb.onSaveNow();
      this.addToast("World saved!");
    });
    this.modalEl.querySelector("#btn-sort-bag")?.addEventListener("click", () => {
      inv.sortBag();
      this.renderInventoryModal(player, stations);
    });
    this.modalEl.querySelector("#btn-show-all-recipes")?.addEventListener("click", () => {
      this.activeStationContext = null;
      this.renderInventoryModal(player, stations);
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-inv-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.invFilter = btn.dataset.invFilter as "all" | "gear" | "food" | "mat";
        this.renderInventoryModal(player, stations);
      });
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-inv-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.invRightTab = btn.dataset.invTab as "craft" | "skills";
        this.renderInventoryModal(player, stations);
      });
    });

    // Equipment slots: click to unequip, drop from bag to equip!
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-equip-slot]").forEach((btn) => {
      const eqKey = btn.dataset.equipSlot as "head" | "chest" | "cape" | "utility" | "weapon" | "shield";
      btn.addEventListener("click", () => {
        inv.unequipSlot(eqKey, player.stats);
        this.renderInventoryModal(player, stations);
      });
      btn.addEventListener("dragover", (e) => {
        e.preventDefault();
        btn.style.boxShadow = "0 0 10px #f0c26b";
      });
      btn.addEventListener("dragleave", () => {
        btn.style.boxShadow = "";
      });
      btn.addEventListener("drop", (e) => {
        e.preventDefault();
        btn.style.boxShadow = "";
        const raw = e.dataTransfer?.getData("text/plain");
        const fromIdx = Number(raw);
        if (Number.isInteger(fromIdx) && inv.slots[fromIdx]) {
          inv.toggleEquipItem(inv.slots[fromIdx]!.itemId, player.stats);
          this.renderInventoryModal(player, stations);
        }
      });
    });

    // Bag slots: full HTML5 Drag-and-Drop swap/merge + Click to Eat/Equip + Shift+Click Split!
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-slot]").forEach((btn) => {
      const idx = Number(btn.dataset.slot);
      btn.addEventListener("dragstart", (e) => {
        if (!inv.slots[idx]) {
          e.preventDefault();
          return;
        }
        e.dataTransfer?.setData("text/plain", String(idx));
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      });
      btn.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        btn.style.boxShadow = "0 0 10px #f0c26b";
      });
      btn.addEventListener("dragleave", () => {
        btn.style.boxShadow = "";
      });
      btn.addEventListener("drop", (e) => {
        e.preventDefault();
        btn.style.boxShadow = "";
        const raw = e.dataTransfer?.getData("text/plain");
        const fromIdx = Number(raw);
        if (Number.isInteger(fromIdx) && fromIdx !== idx) {
          inv.moveOrMergeSlot(fromIdx, idx);
          this.renderInventoryModal(player, stations);
        }
      });
      btn.addEventListener("click", (e) => {
        if (e.shiftKey) {
          if (inv.splitStack(idx)) this.renderInventoryModal(player, stations);
          return;
        }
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
    const categories: Array<{ id: BuildCategory | "All"; label: string }> = [
      { id: "All", label: "All" },
      { id: "Building", label: "Structure" },
      { id: "Crafting", label: "Crafting" },
      { id: "Furniture", label: "Furniture" },
      { id: "Ships", label: "Ships" },
      { id: "Misc", label: "Misc" },
    ];
    const noCost = Boolean(this.cb.onIsNoCost?.());
    const selId = this.cb.onGetSelectedBuildId?.() || "";
    const selPiece = BUILD_PIECES.find((x) => x.id === selId);

    const tabsHtml = categories
      .map(
        (c) =>
          `<button class="btn ${this.selectedBuildCategory === c.id ? "btn-primary" : ""}" data-cat="${c.id}" style="padding:5px 12px;font-size:13px">${c.label}</button>`
      )
      .join("");

    const pieces =
      this.selectedBuildCategory === "All"
        ? BUILD_PIECES
        : BUILD_PIECES.filter((p) => p.category === this.selectedBuildCategory);

    const cardsHtml = pieces
      .map((p) => {
        const isSel = p.id === selId;
        const canAfford =
          noCost ||
          Object.entries(p.cost).every(([k, n]) => player.inventory.countItem(k) >= n);
        const stationLabel = p.requiresStation
          ? p.requiresStation.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase())
          : "Free";
        const costPills = Object.entries(p.cost)
          .map(([k, n]) => {
            const ok = noCost || player.inventory.countItem(k) >= n;
            const matDef = ITEMS[k];
            const iconHtml = matDef?.iconUrl
              ? `<img src="${matDef.iconUrl}" alt="" style="width:14px;height:14px;object-fit:contain;image-rendering:pixelated" onerror="this.style.display='none'" />`
              : `<span>${matDef?.icon || ""}</span>`;
            return `<span style="display:inline-flex;align-items:center;gap:2px;font-size:11px;color:${ok ? "#8ef099" : "#f57061"}">${iconHtml}x${n}</span>`;
          })
          .join("");
        const iconImg = p.iconUrl
          ? `<img src="${p.iconUrl}" alt="" style="width:46px;height:46px;object-fit:contain;image-rendering:pixelated;flex-shrink:0" onerror="this.style.display='none'" />`
          : "";
        return `<button class="build-card" data-piece="${p.id}" style="opacity:${canAfford ? 1 : 0.72};border:${isSel ? "2px solid #fad157" : "1px solid rgba(138,104,64,0.75)"};background:${isSel ? "rgba(52,38,22,0.96)" : "rgba(26,20,15,0.92)"};display:flex;flex-direction:column;gap:6px;padding:8px;text-align:left">
          <div style="display:flex;align-items:center;gap:8px;width:100%">
            ${iconImg}
            <div style="min-width:0;flex:1">
              <div style="font-weight:700;font-size:12px;color:${isSel ? "#fcebc7" : "#f0e6d6"};line-height:1.2">${this.escapeHtml(p.name)}</div>
              <div style="font-size:10px;color:#b2a88f;margin-top:2px">${stationLabel}</div>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">${costPills}</div>
        </button>`;
      })
      .join("");

    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(880px, 94vw);max-height:86vh;display:flex;flex-direction:column">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px">
          <div>
            <h2 style="margin:0;color:#f5d68a">Hammer Construction (${pieces.length})</h2>
            <div style="font-size:12px;color:#c9beaa">Selected: <strong>${selPiece ? this.escapeHtml(selPiece.name) : "None"}</strong>${noCost ? " • <span style='color:#8ef099'>GM No-Cost Active</span>" : ""} • [Q/R] Rotate • [LClick] Place • [X] Dismantle</div>
          </div>
          <button id="btn-close-build" class="btn">Close [B]</button>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap">${tabsHtml}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(192px, 1fr));gap:8px;overflow:auto;padding-right:4px;max-height:62vh">${cardsHtml}</div>
      </div>
    `;

    this.modalEl.querySelector("#btn-close-build")?.addEventListener("click", () => this.setModal("none"));
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.selectedBuildCategory = btn.dataset.cat as BuildCategory | "All";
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
    // Topographic 10km disc World Map matching Godot WorldMapOverlay (1x-16x zoom, drag-pan, hillshading, contours, snow hills)
    const ZOOM_LEVELS = [1, 2, 4, 8, 16];
    const MAP_TEX_SIZE = 200;
    const MAP_WORLD_SPAN = 10000;
    const px = player.meshGroup.position.x;
    const pz = player.meshGroup.position.z;
    if (this.mapZoomIndex > 0) {
      this.mapCenterWorld = { x: px, z: pz };
    }

    const biomeLegend = [
      { id: BiomeId.Meadows, name: "Meadows", color: "#5a8c42" },
      { id: BiomeId.BlackForest, name: "Black Forest", color: "#2e4d29" },
      { id: BiomeId.Swamp, name: "Swamp", color: "#40452e" },
      { id: BiomeId.Mountain, name: "Mountains", color: "#dde7f0" },
      { id: BiomeId.Plains, name: "Plains", color: "#b39947" },
      { id: BiomeId.Mistlands, name: "Mistlands", color: "#4d4c6e" },
      { id: BiomeId.Ashlands, name: "Ashlands", color: "#6b281c" },
      { id: BiomeId.DeepNorth, name: "Deep North", color: "#a6d2eb" },
    ]
      .map(
        (b) =>
          `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#d6ccb8"><span style="width:9px;height:9px;background:${b.color};border:1px solid rgba(255,255,255,0.3);display:inline-block"></span>${b.name}</span>`
      )
      .join("");

    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(640px, 94vw);padding:12px 14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap">
          <h2 style="margin:0;font-size:17px;color:#f5d68a">World Map — Midgard</h2>
          <div style="display:flex;gap:5px;align-items:center">
            <button id="btn-map-out" class="btn" style="padding:3px 10px">-</button>
            <span id="map-zoom-label" style="min-width:34px;text-align:center;font-size:13px;font-weight:700">${ZOOM_LEVELS[this.mapZoomIndex]}x</span>
            <button id="btn-map-in" class="btn" style="padding:3px 10px">+</button>
            <button id="btn-map-center" class="btn" style="padding:4px 10px;font-size:12px">Center</button>
            <button id="btn-close-map" class="btn" style="padding:4px 10px;font-size:12px">Close [M]</button>
          </div>
        </div>
        <div style="display:flex;justify-content:center">
          <canvas id="world-map-canvas" width="480" height="480" style="width:min(480px, 86vw);height:min(480px, 60vh);border:2px solid var(--border-gold);background:#0c141c;cursor:grab;image-rendering:pixelated"></canvas>
        </div>
        <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:8px">${biomeLegend}</div>
        <div id="map-footer-info" style="margin-top:6px;text-align:center;font-size:12px;color:#e5dbc4"></div>
      </div>
    `;

    const canvas = this.modalEl.querySelector("#world-map-canvas") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const zoomLbl = this.modalEl.querySelector("#map-zoom-label") as HTMLSpanElement;
    const footerEl = this.modalEl.querySelector("#map-footer-info") as HTMLDivElement;

    const off = document.createElement("canvas");
    off.width = MAP_TEX_SIZE;
    off.height = MAP_TEX_SIZE;
    const offCtx = off.getContext("2d")!;
    const imgData = offCtx.createImageData(MAP_TEX_SIZE, MAP_TEX_SIZE);
    const heights = new Float32Array(MAP_TEX_SIZE * MAP_TEX_SIZE);
    const sampleBuf: [number, BiomeId] = [0, BiomeId.Meadows];

    const biomeRgb = (b: BiomeId): [number, number, number] => {
      switch (b) {
        case BiomeId.Meadows: return [90, 140, 66];
        case BiomeId.BlackForest: return [46, 77, 41];
        case BiomeId.Swamp: return [64, 69, 46];
        case BiomeId.Mountain: return [224, 234, 245];
        case BiomeId.Plains: return [179, 153, 71];
        case BiomeId.Mistlands: return [77, 76, 110];
        case BiomeId.Ashlands: return [107, 40, 28];
        case BiomeId.DeepNorth: return [166, 210, 235];
        default: return [40, 96, 144];
      }
    };

    const clampCenter = () => {
      const halfSpan = MAP_WORLD_SPAN / ZOOM_LEVELS[this.mapZoomIndex];
      const limit = Math.max(0, MAP_WORLD_SPAN - halfSpan * 0.5);
      this.mapCenterWorld.x = Math.max(-limit, Math.min(limit, this.mapCenterWorld.x));
      this.mapCenterWorld.z = Math.max(-limit, Math.min(limit, this.mapCenterWorld.z));
    };

    const draw = () => {
      const zoom = ZOOM_LEVELS[this.mapZoomIndex];
      const halfSpan = MAP_WORLD_SPAN / zoom;
      const halfPx = MAP_TEX_SIZE * 0.5;
      zoomLbl.textContent = `${zoom}x`;

      // Pass 1: Sample heights
      for (let py = 0; py < MAP_TEX_SIZE; py++) {
        const wz = this.mapCenterWorld.z + ((py - halfPx) / halfPx) * halfSpan;
        for (let pxI = 0; pxI < MAP_TEX_SIZE; pxI++) {
          const wx = this.mapCenterWorld.x + ((pxI - halfPx) / halfPx) * halfSpan;
          heights[py * MAP_TEX_SIZE + pxI] = sampler.sampleHeightOnly(wx, wz);
        }
      }

      // Pass 2: Shaded topographic pixels (hillshading, 8m contours, snow hills, shorelines, fog-of-war)
      const data = imgData.data;
      for (let py = 0; py < MAP_TEX_SIZE; py++) {
        const wz = this.mapCenterWorld.z + ((py - halfPx) / halfPx) * halfSpan;
        for (let pxI = 0; pxI < MAP_TEX_SIZE; pxI++) {
          const wx = this.mapCenterWorld.x + ((pxI - halfPx) / halfPx) * halfSpan;
          const off4 = (py * MAP_TEX_SIZE + pxI) * 4;
          if (wx * wx + wz * wz > MAP_WORLD_SPAN * MAP_WORLD_SPAN) {
            data[off4] = 13; data[off4 + 1] = 20; data[off4 + 2] = 36; data[off4 + 3] = 255;
            continue;
          }
          const idx = py * MAP_TEX_SIZE + pxI;
          const h = heights[idx];
          sampler.sampleBiomeAndHeightInto(wx, wz, sampleBuf);
          const biome = sampleBuf[1];
          let [r, g, b] = biomeRgb(biome);

          if (h < -0.6) {
            const depthT = Math.min(1, Math.max(0, (-h - 0.6) / 18));
            r = Math.round(41 * (1 - depthT) + 15 * depthT);
            g = Math.round(107 * (1 - depthT) + 43 * depthT);
            b = Math.round(163 * (1 - depthT) + 87 * depthT);
          } else {
            // Snow-capped high hills above y = 24m
            if (h > 24 && biome !== BiomeId.Ashlands) {
              const snowT = Math.min(1, (h - 24) / 10);
              r = Math.round(r * (1 - snowT) + 232 * snowT);
              g = Math.round(g * (1 - snowT) + 240 * snowT);
              b = Math.round(b * (1 - snowT) + 248 * snowT);
            }
            const hL = heights[py * MAP_TEX_SIZE + Math.max(0, pxI - 1)];
            const hR = heights[py * MAP_TEX_SIZE + Math.min(MAP_TEX_SIZE - 1, pxI + 1)];
            const hU = heights[Math.max(0, py - 1) * MAP_TEX_SIZE + pxI];
            const hD = heights[Math.min(MAP_TEX_SIZE - 1, py + 1) * MAP_TEX_SIZE + pxI];
            const shade = Math.max(-0.28, Math.min(0.28, (hL - hR + hU - hD) * 0.025));
            const sMult = 1 + shade;
            r = Math.min(255, Math.max(0, Math.round(r * sMult)));
            g = Math.min(255, Math.max(0, Math.round(g * sMult)));
            b = Math.min(255, Math.max(0, Math.round(b * sMult)));

            // 8m elevation contour bands
            if (h > 1.2 && ((h % 8) + 8) % 8 < 0.75) {
              r = Math.round(r * 0.86);
              g = Math.round(g * 0.86);
              b = Math.round(b * 0.86);
            }
            // Bright coastal shoreline rim
            if (h < 1.1) {
              r = Math.round(r * 0.45 + 214 * 0.55);
              g = Math.round(g * 0.45 + 194 * 0.55);
              b = Math.round(b * 0.45 + 143 * 0.55);
            }
          }

          // Fog-of-war parchment dim on unexplored zones (matching Godot WorldMapOverlay)
          const zx = Math.floor(wx / 64);
          const zz = Math.floor(wz / 64);
          if (!this.exploredZones.has(`${zx},${zz}`)) {
            r = Math.round(r * 0.44 * 0.78 + 36 * 0.22);
            g = Math.round(g * 0.44 * 0.78 + 31 * 0.22);
            b = Math.round(b * 0.44 * 0.78 + 26 * 0.22);
          }

          data[off4] = r;
          data[off4 + 1] = g;
          data[off4 + 2] = b;
          data[off4 + 3] = 255;
        }
      }

      offCtx.putImageData(imgData, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(off, 0, 0, canvas.width, canvas.height);

      const toCanvas = (wx: number, wz: number) => ({
        x: ((wx - this.mapCenterWorld.x) / halfSpan) * (canvas.width * 0.5) + canvas.width * 0.5,
        y: ((wz - this.mapCenterWorld.z) / halfSpan) * (canvas.height * 0.5) + canvas.height * 0.5,
      });

      // Sacrificial Stones origin cross (Gold)
      const orig = toCanvas(0, 0);
      ctx.strokeStyle = "#ffe040";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(orig.x - 6, orig.y); ctx.lineTo(orig.x + 6, orig.y);
      ctx.moveTo(orig.x, orig.y - 6); ctx.lineTo(orig.x, orig.y + 6);
      ctx.stroke();

      const meta = this.cb.onGetMapMetadata?.();
      // Player-built Beds & Portals (Cyan dots)
      for (const bp of meta?.bedsAndPortals || []) {
        const pt = toCanvas(bp.x, bp.z);
        ctx.fillStyle = "#48f0f5";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Discovered Boss Altars (Red/Gold diamonds)
      for (const alt of meta?.altars || []) {
        if (!alt.discovered) continue;
        const pt = toCanvas(alt.x, alt.z);
        ctx.fillStyle = "#fa332e";
        ctx.strokeStyle = "#ffd154";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - 6);
        ctx.lineTo(pt.x + 6, pt.y);
        ctx.lineTo(pt.x, pt.y + 6);
        ctx.lineTo(pt.x - 6, pt.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "11px sans-serif";
        ctx.fillText(alt.name, pt.x + 8, pt.y + 4);
      }

      // Last Death X Marker (Magenta)
      if (meta?.lastDeath) {
        const dp = toCanvas(meta.lastDeath.x, meta.lastDeath.z);
        ctx.strokeStyle = "#ff40b8";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(dp.x - 5, dp.y - 5); ctx.lineTo(dp.x + 5, dp.y + 5);
        ctx.moveTo(dp.x + 5, dp.y - 5); ctx.lineTo(dp.x - 5, dp.y + 5);
        ctx.stroke();
      }

      // Custom Pins
      for (const pin of this.mapPins) {
        const pt = toCanvas(pin.x, pin.z);
        ctx.fillStyle = pin.kind === "boss" ? "#ffd154" : pin.kind === "death" ? "#ff5252" : "#8ce8ff";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = "11px sans-serif";
        ctx.fillText(pin.label, pt.x + 7, pt.y + 4);
      }

      // Remote Co-op Vikings
      for (const rp of this.latestRemotePlayers) {
        const pt = toCanvas(rp.pos.x, rp.pos.z);
        ctx.fillStyle = "#5ce1ff";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "#b8f0ff";
        ctx.font = "bold 11px sans-serif";
        ctx.fillText(rp.name, pt.x + 7, pt.y + 4);
      }

      // Local Player marker (White with dark rim)
      const pp = toCanvas(px, pz);
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pp.x, pp.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const [, pBiome] = sampler.sampleBiomeAndHeight(px, pz);
      const altarCount = (meta?.altars || []).filter((a) => a.discovered).length;
      footerEl.textContent = `Pos (${Math.round(px)}, ${Math.round(pz)}) • ${BIOME_NAMES[pBiome]} • Seed: ${meta?.worldSeed || "MIDGARD"} • Discovered Altars: ${altarCount} • Drag to pan, wheel to zoom, dbl-click to pin`;
    };
    draw();

    // Drag-pan & Wheel-zoom & Double-click pin
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    canvas.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.style.cursor = "grabbing";
    });
    window.addEventListener("mouseup", () => {
      dragging = false;
      canvas.style.cursor = "grab";
    });
    canvas.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const rect = canvas.getBoundingClientRect();
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const worldPerPx = (MAP_WORLD_SPAN * 2 / ZOOM_LEVELS[this.mapZoomIndex]) / Math.max(1, rect.width);
      this.mapCenterWorld.x -= dx * worldPerPx;
      this.mapCenterWorld.z -= dy * worldPerPx;
      clampCenter();
      draw();
    });
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1 : -1;
      const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, this.mapZoomIndex + dir));
      if (next !== this.mapZoomIndex) {
        this.mapZoomIndex = next;
        if (this.mapZoomIndex === 0) this.mapCenterWorld = { x: 0, z: 0 };
        clampCenter();
        draw();
      }
    }, { passive: false });
    canvas.addEventListener("dblclick", (e) => {
      const rect = canvas.getBoundingClientRect();
      const halfSpan = MAP_WORLD_SPAN / ZOOM_LEVELS[this.mapZoomIndex];
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      const wx = Math.round(this.mapCenterWorld.x + nx * halfSpan);
      const wz = Math.round(this.mapCenterWorld.z + ny * halfSpan);
      this.cb.onAddMapPin("Marker", wx, wz);
      draw();
    });

    this.modalEl.querySelector("#btn-map-in")?.addEventListener("click", () => {
      if (this.mapZoomIndex < ZOOM_LEVELS.length - 1) {
        this.mapZoomIndex++;
        if (this.mapZoomIndex === 1) this.mapCenterWorld = { x: px, z: pz };
        clampCenter();
        draw();
      }
    });
    this.modalEl.querySelector("#btn-map-out")?.addEventListener("click", () => {
      if (this.mapZoomIndex > 0) {
        this.mapZoomIndex--;
        if (this.mapZoomIndex === 0) this.mapCenterWorld = { x: 0, z: 0 };
        clampCenter();
        draw();
      }
    });
    this.modalEl.querySelector("#btn-map-center")?.addEventListener("click", () => {
      this.mapCenterWorld = { x: px, z: pz };
      clampCenter();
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

  private renderPauseModal(roomCode: string, connectedPeers: number, showSettings = false): void {
    // Matches Godot PauseMenuOverlay: obsidian-gold stack with embedded Settings sub-panel
    if (showSettings) {
      const busSliders = (["Master", "Music", "SFX", "Ambience", "UI"] as AudioBusName[])
        .map(
          (b) => `<label style="display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:14px">
            <span>${b} Volume</span>
            <input type="range" min="0" max="1" step="0.05" value="${this.audio.getBusVolume(b)}" data-bus="${b}" />
          </label>`
        )
        .join("");
      this.modalEl.innerHTML = `
        <div class="panel" style="width:min(480px, 92vw);border:2px solid rgba(188,142,80,0.94)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <h2 style="margin:0;color:#f5d075">Settings</h2>
            <button id="btn-settings-back" class="btn">Back</button>
          </div>
          <h3 style="margin:8px 0 6px">Audio Mix</h3>
          <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">${busSliders}</div>
          <h3 style="margin:8px 0 6px">Graphics &amp; Accessibility</h3>
          <div style="display:flex;flex-direction:column;gap:8px;font-size:14px">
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
        </div>
      `;
      this.modalEl.querySelector("#btn-settings-back")?.addEventListener("click", () => {
        this.renderPauseModal(roomCode, connectedPeers, false);
      });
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
      return;
    }

    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(390px, 92vw);border:2px solid rgba(188,142,80,0.95);padding:18px">
        <h2 style="margin:0 0 8px;text-align:center;color:#f5d075;letter-spacing:1.2px">PAUSED</h2>
        <hr style="border:none;border-top:1px solid rgba(188,142,80,0.35);margin:0 0 12px" />
        ${roomCode ? `<div style="margin-bottom:10px;padding:7px 10px;background:var(--bg-card);border:1px solid var(--border-gold);border-radius:4px;font-size:13px;text-align:center">Room: <strong id="pause-room-code">${roomCode}</strong> • Connected Peers: <strong id="pause-peers">${connectedPeers}</strong></div>` : ""}
        <div style="display:flex;flex-direction:column;gap:8px">
          <button id="btn-resume" class="btn btn-primary">Resume [Esc]</button>
          <button id="btn-pause-settings" class="btn">Settings</button>
          <button id="btn-pause-players" class="btn">Online Players [P / O]</button>
          <button id="btn-pause-tasks" class="btn">Toggle Saga Tasks [J]</button>
          <button id="btn-pause-gm" class="btn" style="color:#fad175">GM Admin Console [~ / F5]</button>
          <button id="btn-save-now" class="btn" style="color:#d6ebc9">Save World Now</button>
          <button id="btn-export-vweb" class="btn">Export .vweb Backup</button>
          <button id="btn-pause-fullscreen" class="btn">Toggle Fullscreen</button>
          <button id="btn-exit-menu" class="btn" style="color:#f5c28d;border-color:#9e6b3c">Save &amp; Exit to Main Menu</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector("#btn-resume")?.addEventListener("click", () => this.setModal("none"));
    this.modalEl.querySelector("#btn-pause-settings")?.addEventListener("click", () => {
      this.renderPauseModal(roomCode, connectedPeers, true);
    });
    this.modalEl.querySelector("#btn-pause-players")?.addEventListener("click", () => {
      this.cb.onOpenPlayersBoard();
    });
    this.modalEl.querySelector("#btn-pause-tasks")?.addEventListener("click", () => {
      this.toggleTaskTracker();
      this.setModal("none");
    });
    this.modalEl.querySelector("#btn-pause-gm")?.addEventListener("click", () => {
      this.cb.onOpenGmConsole?.();
    });
    this.modalEl.querySelector("#btn-save-now")?.addEventListener("click", async () => {
      await this.cb.onSaveNow();
      this.addToast("World & Viking saved to OPFS");
    });
    this.modalEl.querySelector("#btn-export-vweb")?.addEventListener("click", () => {
      this.cb.onExportVWeb();
    });
    this.modalEl.querySelector("#btn-pause-fullscreen")?.addEventListener("click", () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        void document.exitFullscreen?.().catch(() => {});
      }
    });
    this.modalEl.querySelector("#btn-exit-menu")?.addEventListener("click", async () => {
      await this.cb.onExitToMenu?.();
    });
  }

  public renderGmConsoleModal(): void {
    const logHtml = this.gmLogs
      .slice(-24)
      .map((l) => `<div style="font-family:monospace;font-size:12px;color:#e8dfcc;margin-bottom:3px">${this.escapeHtml(l)}</div>`)
      .join("");
    this.modalEl.innerHTML = `
      <div class="panel" style="width:min(680px, 94vw);border:2px solid #c99d45">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h2 style="margin:0;color:#f5d075">GM Admin Console [~ / F5]</h2>
          <button id="btn-close-gm" class="btn">Close [Esc]</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">
          <button class="btn" data-gm-quick="god" style="font-size:12px;padding:4px 8px">Toggle God</button>
          <button class="btn" data-gm-quick="nocost" style="font-size:12px;padding:4px 8px">Toggle NoCost</button>
          <button class="btn" data-gm-quick="heal" style="font-size:12px;padding:4px 8px">Full Heal</button>
          <button class="btn" data-gm-quick="time 0.33" style="font-size:12px;padding:4px 8px">Morning</button>
          <button class="btn" data-gm-quick="time 0.88" style="font-size:12px;padding:4px 8px">Night</button>
          <button class="btn" data-gm-quick="give wood 50" style="font-size:12px;padding:4px 8px">+50 Wood</button>
          <button class="btn" data-gm-quick="give bronze_pickaxe 1" style="font-size:12px;padding:4px 8px">+Bronze Pickaxe</button>
          <button class="btn" data-gm-quick="clear_enemies" style="font-size:12px;padding:4px 8px">Clear Enemies</button>
        </div>
        <div id="gm-log-box" style="height:220px;overflow:auto;background:rgba(0,0,0,0.45);border:1px solid #4f4434;border-radius:4px;padding:8px;margin-bottom:8px">${logHtml}</div>
        <form id="gm-cmd-form" style="display:flex;gap:6px">
          <input id="gm-cmd-input" class="input-field" style="flex:1;font-family:monospace;font-size:13px" placeholder="Type command (e.g. give iron 20, spawn wolf 1, tp 0 20, help)..." autocomplete="off" />
          <button type="submit" class="btn btn-primary">Run</button>
        </form>
      </div>
    `;
    const input = this.modalEl.querySelector("#gm-cmd-input") as HTMLInputElement;
    const logBox = this.modalEl.querySelector("#gm-log-box") as HTMLDivElement;
    logBox.scrollTop = logBox.scrollHeight;
    input.focus();

    const runCmd = (cmd: string) => {
      const clean = cmd.trim();
      if (!clean) return;
      this.gmLogs.push(`> ${clean}`);
      const res = this.cb.onExecuteGmCommand?.(clean) || "OK";
      this.gmLogs.push(res);
      this.renderGmConsoleModal();
    };

    this.modalEl.querySelector("#btn-close-gm")?.addEventListener("click", () => this.setModal("none"));
    this.modalEl.querySelector("#gm-cmd-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      runCmd(input.value);
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>("[data-gm-quick]").forEach((btn) => {
      btn.addEventListener("click", () => runCmd(btn.dataset.gmQuick!));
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
