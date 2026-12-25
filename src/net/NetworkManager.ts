// Godot 4.8 Wire-Compatible WebRTC Star-Topology NetworkManager
// Uses the exact same signaling server, 3 pre-negotiated DataChannels (id 1/2/3),
// SceneMultiplayer RPC framing, and NetworkManager V2 RPC API so Godot & Three.js
// players can cross-play seamlessly as Host or Guest.

import {
  GodotRpcMethodName,
  GodotTransferChannel,
  PERSISTENT_POSTURE_MASK,
  PlayerActionId,
  PlayerStateFlag,
  decodeMultiplayerPacket,
  encodeConfirmPath,
  encodeRemoteCall,
  encodeSimplifyPath,
  gdDict,
  gdFloat,
  gdInt,
  gdVec2i,
  packChestItemsBytes,
  packCompressedPayload,
  unpackChestItemsBytes,
  unpackCompressedPayload,
} from "./GodotRpcCodec";
import {
  ChatMessage,
  DEFAULT_ROOM_CODE,
  RoomPlayerInfo,
  SignalingClient,
  SignalingMessage,
  defaultSignalingUrl,
} from "./SignalingClient";
import { ZONE_SIZE } from "../shared/terrainMath";

export type NetworkRole = "solo" | "host" | "client";

export const INTEREST_RADIUS_ZONES = 2; // 5x5 chunks = 320m (matches Godot V2)

export interface GodotPlayerState {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  yaw: number;
  fl: number;
  zx: number;
  zy: number;
  ship?: string;
  lx?: number;
  ly?: number;
  lz?: number;
  lyaw?: number;
  pvp?: boolean;
}

export interface GodotPublicStatus {
  hp: number;
  mhp: number;
  eq: [string, string, string];
  st: number;
  pvp: boolean;
  bf: number;
  pfl: number;
}

export interface GodotWorldMeta {
  worldSeed: number;
  worldName: string;
  worldId: string;
  saveEpoch: number;
  defeatedBosses: string[];
  hungTrophies: string[];
  discoveredBossAltars: Record<string, { x: number; z: number }>;
  clockData: Record<string, unknown>;
}

export interface GodotZoneDeltaBundle {
  buildings: Array<Record<string, unknown>>;
  removed_harvestables: Record<string, string[]>;
  harvestable_regrow_at?: Record<string, Record<string, number>>;
}

export interface GodotEnemySnapshot {
  id: number;
  arch: string;
  boss?: string;
  stars: number;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  yaw: number;
  hp: number;
  mhp: number;
  st: number;
}

export interface GodotShipSnapshot {
  uid: string;
  type: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  mhp: number;
  thr: number;
  rud: number;
  pilot: number;
}

interface RtcPeerLink {
  peerId: number;
  name: string;
  pc: RTCPeerConnection;
  chReliable: RTCDataChannel;
  chOrdered: RTCDataChannel;
  chUnreliable: RTCDataChannel;
  remoteDescSet: boolean;
  pendingIce: RTCIceCandidateInit[];
  simplifySent: boolean;
  pathConfirmedByRemote: boolean;
  remoteNodeCacheId: number | null;
  connectedNotified: boolean;
}

export interface NetworkCallbacks {
  onWorldMeta?: (meta: GodotWorldMeta) => void;
  onZoneDeltaBundle?: (bundle: GodotZoneDeltaBundle) => void;
  onWorldDelta?: (deltaType: string, payload: Record<string, unknown>) => void;
  onRemotePlayerState?: (peerId: number, state: GodotPlayerState) => void;
  onRemotePublicStatus?: (peerId: number, status: GodotPublicStatus) => void;
  onRemotePlayerAction?: (peerId: number, actionId: number) => void;
  onRemoteProjectileSpawn?: (
    shooterPeerId: number,
    payload: { id: number; o: number[]; v: number[]; g: number; c: number[]; aoe: number }
  ) => void;
  onRemoteProjectileHit?: (projId: number, pos: [number, number, number]) => void;
  onEnemySnapshot?: (enemies: GodotEnemySnapshot[], isFullSync: boolean) => void;
  onEnemyEvent?: (eventType: string, payload: Record<string, unknown>) => void;
  onEnemyDamageRequested?: (senderId: number, netId: number, dmg: Record<string, unknown>) => void;
  onEnemyParryRequested?: (senderId: number, netId: number, duration: number) => void;
  onEnemyAttackPlayer?: (enemyNetId: number, dmg: Record<string, unknown>) => void;
  onPvpDamage?: (attackerPeerId: number, dmg: Record<string, unknown>) => void;
  onBossSummonRequested?: (senderId: number, bossId: string, pos: [number, number, number]) => void;
  onShipSnapshot?: (ships: GodotShipSnapshot[]) => void;
  onShipControlRequested?: (senderId: number, shipUid: string, control: Record<string, unknown>) => void;
  onChestOpenRequested?: (senderId: number, chestUid: string) => void;
  onChestCloseRequested?: (senderId: number, chestUid: string) => void;
  onChestTransferRequested?: (
    senderId: number,
    chestUid: string,
    expectedRev: number,
    action: string,
    payload: Record<string, unknown>
  ) => void;
  onChestSnapshot?: (
    chestUid: string,
    revision: number,
    items: Array<{ id: string; amount: number }>,
    ok: boolean,
    message: string,
    ackAction: string,
    ackPayload: Record<string, unknown>
  ) => void;
  onLootGrant?: (itemId: string, amount: number) => void;
  onWorldClockSynced?: (clockData: Record<string, unknown>) => void;
  onSleepVotesUpdated?: (sleepingCount: number, totalPlayers: number, peerIds: number[]) => void;
  onSleepTransition?: (nextDay: number, morningTime: number) => void;
  onPeerJoined?: (peerId: number, name: string) => void;
  onPeerLeft?: (peerId: number, name?: string) => void;
  onPlayersUpdated?: (players: RoomPlayerInfo[]) => void;
  onChatMessage?: (msg: ChatMessage) => void;
  onHostDisconnected?: () => void;
  onConnectedCountChanged?: (count: number) => void;
  // Host data providers for late-join hydration
  getHostWorldMeta?: () => GodotWorldMeta;
  getHostZoneDeltaBundle?: (zones: Array<{ x: number; z: number }>) => GodotZoneDeltaBundle;
  onHostHydratePeer?: (peerId: number) => void;
}

const ALLOWED_CLIENT_DELTAS = new Set([
  "place_building",
  "remove_building",
  "toggle_door",
  "set_fire_lit",
  "update_processor",
  "update_beehive",
  "upgrade_station",
  "update_cooking_station",
  "remove_harvestable",
  "damage_harvestable",
  "spawn_loot",
  "spawn_ship",
  "discover_altar",
  "hang_trophy",
  "forsaken_power_cast",
]);

function snap(v: number, step: number): number {
  return Math.round(v / step) * step;
}

function nowTimeStr(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export class NetworkManager {
  public role: NetworkRole = "solo";
  public myPeerId = 1;
  public hostId = 1;
  public roomCode = "";
  public roomId = "";
  public worldSeed = "MIDGARD";
  public worldSeedInt = 133742;
  public localPlayerName = "Viking";
  public localCharId = "threejs_viking";
  public onlinePlayers: RoomPlayerInfo[] = [];
  public iceServers: RTCIceServer[] = [
    {
      urls: [
        "stun:stun.l.google.com:19302",
        "stun:stun1.l.google.com:19302",
        "stun:stun.cloudflare.com:3478",
      ],
    },
  ];
  public migrating = false;

  private signaling: SignalingClient | null = null;
  private peers = new Map<number, RtcPeerLink>();
  private peerInfo = new Map<number, RoomPlayerInfo>();
  private lastPeerStates = new Map<number, GodotPlayerState>();
  private peerPublicStatus = new Map<number, GodotPublicStatus>();
  private hydratedPeers = new Set<number>();
  private hydrationTimers = new Map<number, number>();
  private peerZoneRevisions = new Map<number, Map<string, number>>();
  private zoneRevisions = new Map<string, number>();
  private chestWatchers = new Map<string, Set<number>>();
  private chatHistory: Array<{
    sender_id: number;
    sender_name: string;
    text: string;
    time: string;
    is_system: boolean;
  }> = [];

  private callbacks: NetworkCallbacks = {};
  private syncAccum = 0;
  private rosterAccum = 0;
  private clockAccum = 0;
  private lastEnemyCount = 0;
  private lastSentFlags = -1;
  private lastSentPublicSig = "";
  private localProjSeq = 0;
  private pendingTerrainReady = false;

  public setCallbacks(cb: NetworkCallbacks): void {
    this.callbacks = cb;
  }

  public getPeerName(peerId: number): string {
    return this.peerInfo.get(peerId)?.name || `Viking_${peerId}`;
  }

  public getTransportMode(peerId?: number): "webrtc" | "relay" | "solo" {
    if (this.role === "solo") return "solo";
    if (peerId !== undefined) {
      return this.peers.get(peerId)?.chReliable.readyState === "open" ? "webrtc" : "relay";
    }
    for (const p of this.peers.values()) {
      if (p.chReliable.readyState === "open") return "webrtc";
    }
    return "webrtc";
  }

  public get connectedPeerCount(): number {
    if (this.role === "solo") return 0;
    let open = 0;
    for (const p of this.peers.values()) {
      if (p.chReliable.readyState === "open") open++;
    }
    return Math.max(open, Math.max(0, this.onlinePlayers.length - 1));
  }

  public isWorldAuthority(): boolean {
    return this.role !== "client";
  }

  public startSolo(worldSeed: string, playerName = "Viking"): void {
    this.disconnect();
    this.role = "solo";
    this.myPeerId = 1;
    this.hostId = 1;
    this.roomCode = "";
    this.roomId = "";
    this.worldSeed = worldSeed;
    this.localPlayerName = playerName;
    const me: RoomPlayerInfo = { peerId: 1, name: playerName, isHost: true, pvp: false, zone: { x: 0, y: 0 } };
    this.peerInfo.set(1, me);
    this.onlinePlayers = [me];
    this.callbacks.onPlayersUpdated?.(this.onlinePlayers);
  }

  public async hostOnlineRoom(
    worldSeed: string,
    playerName: string,
    wsUrl = defaultSignalingUrl(),
    roomCode = DEFAULT_ROOM_CODE
  ): Promise<{ roomCode: string; roomId: string; peerId: number }> {
    this.disconnect();
    this.role = "host";
    this.worldSeed = worldSeed;
    this.localPlayerName = playerName;

    const sig = new SignalingClient();
    this.signaling = sig;
    this.wireSignalingHandlers(sig);
    await sig.connect(wsUrl);

    const cleanRoom = roomCode.trim().toUpperCase() || DEFAULT_ROOM_CODE;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out hosting room")), 10000);
      const prev = sig.onMessage;
      sig.onMessage = (msg) => {
        prev?.(msg);
        if (msg.type === "hosted") {
          clearTimeout(timeout);
          this.roomCode = msg.room;
          this.roomId = msg.roomId;
          this.myPeerId = msg.id || 1;
          this.hostId = 1;
          if (msg.iceServers?.length) this.iceServers = msg.iceServers;
          const me: RoomPlayerInfo = {
            peerId: 1,
            name: playerName,
            isHost: true,
            pvp: false,
            zone: { x: 0, y: 0 },
          };
          this.peerInfo.set(1, me);
          this.refreshOnlinePlayers();
          resolve({ roomCode: this.roomCode, roomId: this.roomId, peerId: this.myPeerId });
        } else if (msg.type === "error") {
          clearTimeout(timeout);
          reject(new Error(msg.message));
        }
      };
      sig.send({ type: "host", room: cleanRoom, name: playerName });
    });
  }

  public async joinOnlineRoom(
    roomCode: string,
    playerName: string,
    wsUrl = defaultSignalingUrl(),
    mode: "join" | "join_or_host" = "join"
  ): Promise<{ peerId: number; isHost: boolean; roomCode: string; roomId: string; worldMeta?: GodotWorldMeta }> {
    this.disconnect();
    this.role = "client";
    this.localPlayerName = playerName;

    const sig = new SignalingClient();
    this.signaling = sig;
    this.wireSignalingHandlers(sig);
    await sig.connect(wsUrl);

    const cleanRoom = roomCode.trim().toUpperCase() || DEFAULT_ROOM_CODE;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out joining room")), 12000);
      const prev = sig.onMessage;
      sig.onMessage = (msg) => {
        prev?.(msg);
        if (msg.type === "hosted") {
          clearTimeout(timeout);
          this.role = "host";
          this.roomCode = msg.room;
          this.roomId = msg.roomId;
          this.myPeerId = 1;
          this.hostId = 1;
          if (msg.iceServers?.length) this.iceServers = msg.iceServers;
          const me: RoomPlayerInfo = { peerId: 1, name: playerName, isHost: true, pvp: false, zone: { x: 0, y: 0 } };
          this.peerInfo.set(1, me);
          this.refreshOnlinePlayers();
          resolve({ peerId: 1, isHost: true, roomCode: this.roomCode, roomId: this.roomId });
        } else if (msg.type === "joined") {
          clearTimeout(timeout);
          this.role = "client";
          this.roomCode = msg.room;
          this.roomId = msg.roomId;
          this.myPeerId = msg.id;
          this.hostId = msg.host_id || 1;
          if (msg.iceServers?.length) this.iceServers = msg.iceServers;
          const me: RoomPlayerInfo = { peerId: this.myPeerId, name: playerName, isHost: false, pvp: false, zone: { x: 0, y: 0 } };
          this.peerInfo.set(this.myPeerId, me);
          this.refreshOnlinePlayers();
          // Pre-create RTCPeerConnection + 3 negotiated DataChannels awaiting Host's offer
          this.createRtcPeer(this.hostId, false).catch(console.error);
          resolve({ peerId: this.myPeerId, isHost: false, roomCode: this.roomCode, roomId: this.roomId });
        } else if (msg.type === "error") {
          clearTimeout(timeout);
          reject(new Error(msg.message));
        }
      };
      sig.send({ type: mode, room: cleanRoom, name: playerName });
    });
  }

  private wireSignalingHandlers(sig: SignalingClient): void {
    sig.onMessage = (msg: SignalingMessage) => {
      switch (msg.type) {
        case "peer_joined": {
          const pid = Number(msg.id);
          const name = msg.name || `Viking_${pid}`;
          if (this.role === "host" && pid > 1) {
            this.peerInfo.set(pid, { peerId: pid, name, isHost: false, pvp: false, zone: { x: 0, y: 0 } });
            this.refreshOnlinePlayers();
            this.createRtcPeer(pid, true).catch(console.error);
          }
          break;
        }
        case "peer_left": {
          const pid = Number(msg.id);
          this.handlePeerDisconnected(pid);
          break;
        }
        case "offer":
          this.handleOffer(Number(msg.from || 1), msg.sdp).catch(console.error);
          break;
        case "answer":
          this.handleAnswer(Number(msg.from || 1), msg.sdp).catch(console.error);
          break;
        case "candidate":
          this.handleIceCandidate(Number(msg.from || 1), {
            sdpMid: msg.media,
            sdpMLineIndex: msg.index,
            candidate: msg.name,
          }).catch(console.error);
          break;
        case "host_disconnected":
          this.callbacks.onHostDisconnected?.();
          break;
      }
    };
  }

  private async createRtcPeer(peerId: number, sendOffer: boolean): Promise<RtcPeerLink> {
    this.closePeer(peerId);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });

    // EXACT Godot 4.8 WebRTCMultiplayerPeer negotiated DataChannels (IDs 1, 2, 3)
    const chReliable = pc.createDataChannel("reliable", {
      negotiated: true,
      id: GodotTransferChannel.RELIABLE,
      ordered: true,
    });
    const chOrdered = pc.createDataChannel("ordered", {
      negotiated: true,
      id: GodotTransferChannel.ORDERED,
      ordered: true,
      maxPacketLifeTime: 1,
    });
    const chUnreliable = pc.createDataChannel("unreliable", {
      negotiated: true,
      id: GodotTransferChannel.UNRELIABLE,
      ordered: false,
      maxPacketLifeTime: 1,
    });
    chReliable.binaryType = "arraybuffer";
    chOrdered.binaryType = "arraybuffer";
    chUnreliable.binaryType = "arraybuffer";

    const link: RtcPeerLink = {
      peerId,
      name: this.getPeerName(peerId),
      pc,
      chReliable,
      chOrdered,
      chUnreliable,
      remoteDescSet: false,
      pendingIce: [],
      simplifySent: false,
      pathConfirmedByRemote: false,
      remoteNodeCacheId: null,
      connectedNotified: false,
    };
    this.peers.set(peerId, link);

    const onChannelOpen = () => {
      if (
        !link.connectedNotified &&
        chReliable.readyState === "open" &&
        chOrdered.readyState === "open" &&
        chUnreliable.readyState === "open"
      ) {
        link.connectedNotified = true;
        this.onPeerDataChannelsReady(link);
      }
    };
    chReliable.onopen = onChannelOpen;
    chOrdered.onopen = onChannelOpen;
    chUnreliable.onopen = onChannelOpen;

    chReliable.onmessage = (ev) => this.handleIncomingPacket(link, ev.data);
    chOrdered.onmessage = (ev) => this.handleIncomingPacket(link, ev.data);
    chUnreliable.onmessage = (ev) => this.handleIncomingPacket(link, ev.data);

    chReliable.onclose = () => {
      if (this.peers.get(peerId) === link) {
        this.handlePeerDisconnected(peerId);
      }
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate && ev.candidate.candidate) {
        this.signaling?.send({
          type: "candidate",
          to: peerId,
          media: ev.candidate.sdpMid ?? "0",
          index: ev.candidate.sdpMLineIndex ?? 0,
          name: ev.candidate.candidate,
        });
      }
    };

    if (sendOffer) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.signaling?.send({
        type: "offer",
        to: peerId,
        sdp: offer.sdp,
      });
    }
    return link;
  }

  private async handleOffer(fromId: number, sdp: string): Promise<void> {
    let link = this.peers.get(fromId);
    if (!link) {
      link = await this.createRtcPeer(fromId, false);
    }
    await link.pc.setRemoteDescription({ type: "offer", sdp });
    link.remoteDescSet = true;
    for (const c of link.pendingIce.splice(0)) {
      await link.pc.addIceCandidate(c).catch(() => {});
    }
    const answer = await link.pc.createAnswer();
    await link.pc.setLocalDescription(answer);
    this.signaling?.send({
      type: "answer",
      to: fromId,
      sdp: answer.sdp,
    });
  }

  private async handleAnswer(fromId: number, sdp: string): Promise<void> {
    const link = this.peers.get(fromId);
    if (!link) return;
    await link.pc.setRemoteDescription({ type: "answer", sdp });
    link.remoteDescSet = true;
    for (const c of link.pendingIce.splice(0)) {
      await link.pc.addIceCandidate(c).catch(() => {});
    }
  }

  private async handleIceCandidate(fromId: number, cand: RTCIceCandidateInit): Promise<void> {
    const link = this.peers.get(fromId);
    if (!link) return;
    if (link.remoteDescSet) {
      await link.pc.addIceCandidate(cand).catch(() => {});
    } else {
      link.pendingIce.push(cand);
    }
  }

  private onPeerDataChannelsReady(link: RtcPeerLink): void {
    this.signaling?.send({ type: "p2p_connected", remotePeerId: link.peerId });
    // Send SIMPLIFY_PATH immediately so Godot caches node_id=1 for /root/NetworkManager
    if (!link.simplifySent) {
      link.simplifySent = true;
      link.chReliable.send(encodeSimplifyPath(1));
    }
    this.callbacks.onConnectedCountChanged?.(this.connectedPeerCount);

    if (this.role === "client" && link.peerId === 1) {
      this.lastSentFlags = -1;
      this.lastSentPublicSig = "";
      // Step 0 of Godot 4-step hydration: register profile with Host
      this.sendRpc(link, "_rpc_register_profile", [this.localPlayerName, this.localCharId], GodotTransferChannel.RELIABLE);
    } else if (this.role === "host") {
      if (!this.peerInfo.has(link.peerId)) {
        this.peerInfo.set(link.peerId, {
          peerId: link.peerId,
          name: `Viking_${link.peerId}`,
          isHost: false,
          pvp: false,
          zone: { x: 0, y: 0 },
        });
      }
      this.hydrationTimers.set(link.peerId, 5.0);
      this.refreshOnlinePlayers();
    }
  }

  private sendRpc(
    link: RtcPeerLink,
    method: GodotRpcMethodName,
    args: unknown[],
    channel: GodotTransferChannel
  ): void {
    const dc =
      channel === GodotTransferChannel.RELIABLE
        ? link.chReliable
        : channel === GodotTransferChannel.ORDERED
          ? link.chOrdered
          : link.chUnreliable;
    if (dc.readyState !== "open") return;
    if (!link.simplifySent && link.chReliable.readyState === "open") {
      link.simplifySent = true;
      link.chReliable.send(encodeSimplifyPath(1));
    }
    const confirmedId = link.pathConfirmedByRemote ? 1 : null;
    dc.send(encodeRemoteCall(method, args, confirmedId));
  }

  private handleIncomingPacket(link: RtcPeerLink, raw: unknown): void {
    if (!(raw instanceof ArrayBuffer)) return;
    const pkt = decodeMultiplayerPacket(raw);

    if (pkt.kind === "simplify_path") {
      link.remoteNodeCacheId = pkt.nodeCacheId;
      if (link.chReliable.readyState === "open") {
        link.chReliable.send(encodeConfirmPath(pkt.nodeCacheId, true));
      }
      return;
    }

    if (pkt.kind === "confirm_path") {
      if (pkt.valid && pkt.nodeCacheId === 1) {
        link.pathConfirmedByRemote = true;
      }
      return;
    }

    if (pkt.kind === "remote_call") {
      this.dispatchRpc(link.peerId, pkt.methodName, pkt.args);
    }
  }

  private dispatchRpc(senderId: number, method: string, args: unknown[]): void {
    switch (method) {
      // --- Hydration & Roster ---
      case "_rpc_register_profile": {
        if (this.role !== "host") return;
        const name = String(args[0] || `Viking_${senderId}`).trim().slice(0, 20) || `Viking_${senderId}`;
        this.peerInfo.set(senderId, { peerId: senderId, name, isHost: false, pvp: false, zone: { x: 0, y: 0 } });
        this.hydratedPeers.delete(senderId);
        this.hydrationTimers.set(senderId, 3.0);
        this.peerZoneRevisions.set(senderId, new Map());
        this.refreshOnlinePlayers();
        this.callbacks.onPeerJoined?.(senderId, name);

        const meta = this.callbacks.getHostWorldMeta?.() ?? {
          worldSeed: this.worldSeedInt,
          worldName: "Midgard",
          worldId: `threejs-${this.roomCode}`,
          saveEpoch: 0,
          defeatedBosses: [],
          hungTrophies: [],
          discoveredBossAltars: {},
          clockData: { day_number: 1, time_of_day: 0.33, total_world_seconds: 600, weather: 0, wind_x: 0.7, wind_y: 0.7, wind_strength: 0.55 },
        };
        const link = this.peers.get(senderId);
        if (link) {
          this.sendRpc(
            link,
            "_rpc_sync_world_meta",
            [
              gdInt(meta.worldSeed),
              meta.worldName,
              {
                world_id: meta.worldId,
                save_epoch: gdInt(meta.saveEpoch),
                defeated_bosses: meta.defeatedBosses,
                hung_trophies: meta.hungTrophies,
                discovered_boss_altars: meta.discoveredBossAltars,
              },
              meta.clockData,
            ],
            GodotTransferChannel.RELIABLE
          );
        }
        return;
      }

      case "_rpc_sync_world_meta": {
        if (this.role !== "client") return;
        const worldSeed = Number(args[0] ?? 133742);
        const worldName = String(args[1] ?? "Midgard");
        const wm = (args[2] as Record<string, unknown>) || {};
        const clockData = (args[3] as Record<string, unknown>) || {};
        this.worldSeedInt = worldSeed;
        this.pendingTerrainReady = true;
        this.callbacks.onWorldMeta?.({
          worldSeed,
          worldName,
          worldId: String(wm.world_id || ""),
          saveEpoch: Number(wm.save_epoch || 0),
          defeatedBosses: Array.isArray(wm.defeated_bosses) ? wm.defeated_bosses.map(String) : [],
          hungTrophies: Array.isArray(wm.hung_trophies) ? wm.hung_trophies.map(String) : [],
          discoveredBossAltars: (wm.discovered_boss_altars as Record<string, { x: number; z: number }>) || {},
          clockData,
        });
        if (Object.keys(clockData).length > 0) {
          this.callbacks.onWorldClockSynced?.(clockData);
        }
        return;
      }

      case "_rpc_client_terrain_ready": {
        if (this.role !== "host") return;
        const zx = Number(args[0] || 0) | 0;
        const zy = Number(args[1] || 0) | 0;
        this.completePeerHydration(senderId, { x: zx, y: zy });
        return;
      }

      case "_rpc_apply_zone_delta_bundle": {
        const blob = args[0];
        if (blob instanceof Uint8Array) {
          unpackCompressedPayload(blob)
            .then((decoded) => {
              if (decoded && typeof decoded === "object") {
                this.callbacks.onZoneDeltaBundle?.(decoded as GodotZoneDeltaBundle);
              }
            })
            .catch(console.error);
        }
        return;
      }

      case "_rpc_sync_peer_roster": {
        const roster = (args[0] as Record<string, Record<string, unknown>>) || {};
        this.peerInfo.clear();
        for (const [k, v] of Object.entries(roster)) {
          const pid = Number(v?.id ?? k);
          if (!Number.isFinite(pid)) continue;
          const z = v?.zone as { x?: number; y?: number } | undefined;
          this.peerInfo.set(pid, {
            peerId: pid,
            name: String(v?.name || `Viking_${pid}`),
            isHost: Boolean(v?.is_host ?? pid === 1),
            pvp: Boolean(v?.pvp ?? false),
            zone: { x: Number(z?.x || 0), y: Number(z?.y || 0) },
          });
        }
        this.refreshOnlinePlayers();
        return;
      }

      // --- Player State, Public Status & One-Shot Actions ---
      case "_rpc_submit_player_state": {
        if (this.role !== "host") return;
        const st = args[0] as GodotPlayerState;
        if (!st || typeof st !== "object") return;
        if (!this.hydratedPeers.has(senderId) && (this.hydrationTimers.get(senderId) ?? 99) <= 2.5) {
          this.completePeerHydration(senderId, { x: Number(st.zx || 0), y: Number(st.zy || 0) });
        }
        this.relayPlayerState(senderId, st);
        return;
      }

      case "_rpc_receive_player_state": {
        const pid = Number(args[0]);
        const st = args[1] as GodotPlayerState;
        if (!st || typeof st !== "object" || pid === this.myPeerId) return;
        this.lastPeerStates.set(pid, st);
        this.callbacks.onRemotePlayerState?.(pid, st);
        return;
      }

      case "_rpc_submit_public_status": {
        if (this.role !== "host") return;
        const st = args[0] as Partial<GodotPublicStatus>;
        if (!st || typeof st !== "object") return;
        this.applyAndRelayPublicStatus(senderId, st);
        return;
      }

      case "_rpc_receive_public_status": {
        const pid = Number(args[0]);
        const st = args[1] as GodotPublicStatus;
        if (!st || typeof st !== "object" || pid === this.myPeerId) return;
        this.peerPublicStatus.set(pid, st);
        this.callbacks.onRemotePublicStatus?.(pid, st);
        return;
      }

      case "_rpc_submit_player_action": {
        if (this.role !== "host") return;
        const actionId = Number(args[0] || 0);
        if (actionId >= 1 && actionId <= 32) {
          this.relayPlayerAction(senderId, actionId);
        }
        return;
      }

      case "_rpc_play_player_action": {
        const pid = Number(args[0]);
        const actionId = Number(args[1] || 0);
        if (pid !== this.myPeerId && actionId >= 1) {
          this.callbacks.onRemotePlayerAction?.(pid, actionId);
        }
        return;
      }

      // --- Chat ---
      case "_rpc_submit_chat_message": {
        if (this.role !== "host") return;
        const text = String(args[0] || "").replace(/[\r\n]+/g, " ").trim().slice(0, 180);
        if (!text) return;
        this.broadcastHostChat(senderId, this.getPeerName(senderId), text, false);
        return;
      }

      case "_rpc_receive_chat_message": {
        const entry = args[0] as Record<string, unknown>;
        if (!entry) return;
        this.emitChatEntry(entry);
        return;
      }

      case "_rpc_sync_chat_history": {
        const entries = Array.isArray(args[0]) ? (args[0] as Array<Record<string, unknown>>) : [];
        for (const entry of entries) {
          this.emitChatEntry(entry);
        }
        return;
      }

      // --- World Deltas & Clock ---
      case "_rpc_request_world_delta": {
        if (this.role !== "host") return;
        const deltaType = String(args[0] || "");
        const payload = (args[1] as Record<string, unknown>) || {};
        if (!ALLOWED_CLIENT_DELTAS.has(deltaType)) return;
        this.callbacks.onWorldDelta?.(deltaType, payload);
        this.relayWorldDelta(senderId, deltaType, payload);
        return;
      }

      case "_rpc_apply_world_delta": {
        const deltaType = String(args[0] || "");
        const payload = (args[1] as Record<string, unknown>) || {};
        this.callbacks.onWorldDelta?.(deltaType, payload);
        return;
      }

      case "_rpc_sync_world_clock": {
        const clockData = (args[0] as Record<string, unknown>) || {};
        this.callbacks.onWorldClockSynced?.(clockData);
        return;
      }

      // --- Projectiles ---
      case "_rpc_submit_projectile_spawn": {
        if (this.role !== "host") return;
        const p = args[0] as { id: number; o: number[]; v: number[]; g: number; c: number[]; aoe: number };
        if (p) this.relayProjectileSpawn(senderId, p);
        return;
      }

      case "_rpc_spawn_remote_projectile": {
        const shooterId = Number(args[0]);
        const p = args[1] as { id: number; o: number[]; v: number[]; g: number; c: number[]; aoe: number };
        if (p && shooterId !== this.myPeerId) {
          this.callbacks.onRemoteProjectileSpawn?.(shooterId, p);
        }
        return;
      }

      case "_rpc_submit_projectile_hit": {
        if (this.role !== "host") return;
        const projId = Number(args[0] || 0);
        const pos = args[1] as [number, number, number];
        if (Array.isArray(pos) && pos.length === 3) this.relayProjectileHit(senderId, projId, pos);
        return;
      }

      case "_rpc_remote_projectile_hit": {
        const projId = Number(args[0] || 0);
        const pos = args[1] as [number, number, number];
        if (Array.isArray(pos) && pos.length === 3) {
          this.callbacks.onRemoteProjectileHit?.(projId, pos);
        }
        return;
      }

      // --- Enemies, Bosses & PvP ---
      case "_rpc_sync_enemies":
      case "_rpc_sync_enemies_reliable": {
        const enemies = Array.isArray(args[0]) ? (args[0] as GodotEnemySnapshot[]) : [];
        const isFull = method === "_rpc_sync_enemies_reliable" ? true : Boolean(args[1] ?? true);
        this.callbacks.onEnemySnapshot?.(enemies, isFull);
        return;
      }

      case "_rpc_enemy_event": {
        this.callbacks.onEnemyEvent?.(String(args[0] || ""), (args[1] as Record<string, unknown>) || {});
        return;
      }

      case "_rpc_request_enemy_damage": {
        if (this.role === "host") {
          this.callbacks.onEnemyDamageRequested?.(senderId, Number(args[0] || 0), (args[1] as Record<string, unknown>) || {});
        }
        return;
      }

      case "_rpc_request_enemy_parry": {
        if (this.role === "host") {
          this.callbacks.onEnemyParryRequested?.(senderId, Number(args[0] || 0), Number(args[1] || 1.5));
        }
        return;
      }

      case "_rpc_enemy_attack_player": {
        this.callbacks.onEnemyAttackPlayer?.(Number(args[0] || 0), (args[1] as Record<string, unknown>) || {});
        return;
      }

      case "_rpc_request_pvp_damage": {
        if (this.role !== "host") return;
        const targetId = Number(args[0] || 0);
        const dmg = (args[1] as Record<string, unknown>) || {};
        if (!this.peerInfo.get(senderId)?.pvp || !this.peerInfo.get(targetId)?.pvp) return;
        if (targetId === 1) {
          this.callbacks.onPvpDamage?.(senderId, dmg);
        } else {
          const tLink = this.peers.get(targetId);
          if (tLink) this.sendRpc(tLink, "_rpc_receive_pvp_damage", [gdInt(senderId), dmg], GodotTransferChannel.RELIABLE);
        }
        return;
      }

      case "_rpc_receive_pvp_damage": {
        this.callbacks.onPvpDamage?.(Number(args[0] || 0), (args[1] as Record<string, unknown>) || {});
        return;
      }

      case "_rpc_request_summon_boss": {
        if (this.role !== "host") return;
        const bossId = String(args[0] || "");
        const pos = args[1] as [number, number, number];
        if (bossId && Array.isArray(pos) && pos.length === 3) {
          this.callbacks.onBossSummonRequested?.(senderId, bossId, pos);
        }
        return;
      }

      // --- Ships ---
      case "_rpc_sync_ships":
      case "_rpc_sync_ships_reliable": {
        const ships = Array.isArray(args[0]) ? (args[0] as GodotShipSnapshot[]) : [];
        this.callbacks.onShipSnapshot?.(ships);
        return;
      }

      case "_rpc_request_ship_control_reliable":
      case "_rpc_request_ship_control_unreliable": {
        if (this.role === "host") {
          this.callbacks.onShipControlRequested?.(senderId, String(args[0] || ""), (args[1] as Record<string, unknown>) || {});
        }
        return;
      }

      // --- Chests & Loot ---
      case "_rpc_request_open_chest": {
        if (this.role !== "host") return;
        const uid = String(args[0] || "");
        if (!uid) return;
        let set = this.chestWatchers.get(uid);
        if (!set) {
          set = new Set();
          this.chestWatchers.set(uid, set);
        }
        set.add(senderId);
        this.callbacks.onChestOpenRequested?.(senderId, uid);
        return;
      }

      case "_rpc_request_close_chest": {
        if (this.role !== "host") return;
        const uid = String(args[0] || "");
        this.chestWatchers.get(uid)?.delete(senderId);
        this.callbacks.onChestCloseRequested?.(senderId, uid);
        return;
      }

      case "_rpc_request_chest_transfer": {
        if (this.role !== "host") return;
        this.callbacks.onChestTransferRequested?.(
          senderId,
          String(args[0] || ""),
          Number(args[1] || 0),
          String(args[2] || ""),
          (args[3] as Record<string, unknown>) || {}
        );
        return;
      }

      case "_rpc_chest_snapshot": {
        const uid = String(args[0] || "");
        const rev = Number(args[1] || 0);
        const bytes = args[2] instanceof Uint8Array ? args[2] : new Uint8Array();
        const items = unpackChestItemsBytes(bytes);
        this.callbacks.onChestSnapshot?.(
          uid,
          rev,
          items,
          Boolean(args[3]),
          String(args[4] || ""),
          String(args[5] || ""),
          (args[6] as Record<string, unknown>) || {}
        );
        return;
      }

      case "_rpc_request_pickup_loot": {
        if (this.role === "host") {
          this.callbacks.onWorldDelta?.("claim_loot", { uid: String(args[0] || ""), peer_id: senderId });
        }
        return;
      }

      case "_rpc_grant_loot": {
        const itemId = String(args[0] || "");
        const amount = Number(args[1] || 0);
        if (itemId && amount > 0) this.callbacks.onLootGrant?.(itemId, amount);
        return;
      }

      // --- Sleep ---
      case "_rpc_sync_sleep_votes": {
        this.callbacks.onSleepVotesUpdated?.(
          Number(args[0] || 0),
          Number(args[1] || 1),
          Array.isArray(args[2]) ? args[2].map(Number) : []
        );
        return;
      }

      case "_rpc_begin_sleep_transition": {
        this.callbacks.onSleepTransition?.(Number(args[0] || 2), Number(args[1] || 0.22));
        return;
      }
    }
  }

  // --- Host Hydration & Interest Culling ---
  private completePeerHydration(peerId: number, spawnZone: { x: number; y: number }): void {
    if (this.role !== "host" || peerId <= 1 || this.hydratedPeers.has(peerId)) return;
    const info = this.peerInfo.get(peerId) ?? {
      peerId,
      name: `Viking_${peerId}`,
      isHost: false,
      pvp: false,
      zone: spawnZone,
    };
    info.zone = spawnZone;
    this.peerInfo.set(peerId, info);
    this.hydrationTimers.delete(peerId);
    this.hydratedPeers.add(peerId);

    const link = this.peers.get(peerId);
    if (link) {
      // Step 3: stream compressed ZoneDelta bundle for 5x5 spawn grid
      void this.streamMissingZoneDeltasToPeer(peerId, spawnZone);
      // Step 4: broadcast roster, replay visible peers/status, entities, and chat history
      this.broadcastPeerRoster();

      for (const [pid, st] of this.lastPeerStates.entries()) {
        if (pid !== peerId && this.isInInterestGrid(spawnZone, this.getPeerZone(pid))) {
          this.sendRpc(link, "_rpc_receive_player_state", [gdInt(pid), this.encodeStateDict(st)], GodotTransferChannel.ORDERED);
          const pub = this.peerPublicStatus.get(pid);
          if (pub) {
            this.sendRpc(link, "_rpc_receive_public_status", [gdInt(pid), this.encodePublicStatusDict(pub)], GodotTransferChannel.RELIABLE);
          }
        }
      }

      this.callbacks.onHostHydratePeer?.(peerId);

      if (this.chatHistory.length > 0) {
        this.sendRpc(link, "_rpc_sync_chat_history", [this.chatHistory.slice(-30)], GodotTransferChannel.RELIABLE);
      }
    }

    this.broadcastHostChat(0, "Valheim", `${info.name} arrived in Midgard!`, true);
  }

  private async streamMissingZoneDeltasToPeer(peerId: number, center: { x: number; y: number }): Promise<void> {
    const link = this.peers.get(peerId);
    if (!link || !this.callbacks.getHostZoneDeltaBundle) return;
    let sentMap = this.peerZoneRevisions.get(peerId);
    if (!sentMap) {
      sentMap = new Map();
      this.peerZoneRevisions.set(peerId, sentMap);
    }
    const missing: Array<{ x: number; z: number }> = [];
    for (let dz = -INTEREST_RADIUS_ZONES; dz <= INTEREST_RADIUS_ZONES; dz++) {
      for (let dx = -INTEREST_RADIUS_ZONES; dx <= INTEREST_RADIUS_ZONES; dx++) {
        const zx = center.x + dx;
        const zz = center.y + dz;
        const key = `${zx},${zz}`;
        const curRev = this.zoneRevisions.get(key) ?? 0;
        if (!sentMap.has(key) || (sentMap.get(key) ?? -1) < curRev) {
          missing.push({ x: zx, z: zz });
          sentMap.set(key, curRev);
        }
      }
    }
    if (missing.length === 0) return;
    const bundle = this.callbacks.getHostZoneDeltaBundle(missing);
    if (bundle.buildings.length === 0 && Object.keys(bundle.removed_harvestables).length === 0) return;
    const compressed = await packCompressedPayload(bundle);
    this.sendRpc(link, "_rpc_apply_zone_delta_bundle", [compressed], GodotTransferChannel.RELIABLE);
  }

  private getPeerZone(peerId: number): { x: number; y: number } {
    return this.peerInfo.get(peerId)?.zone ?? { x: 0, y: 0 };
  }

  private isInInterestGrid(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
    return Math.abs(a.x - b.x) <= INTEREST_RADIUS_ZONES && Math.abs(a.y - b.y) <= INTEREST_RADIUS_ZONES;
  }

  private encodeStateDict(st: GodotPlayerState): Record<string, unknown> {
    const d: Record<string, unknown> = {
      x: gdFloat(snap(st.x, 0.02)),
      y: gdFloat(snap(st.y, 0.02)),
      z: gdFloat(snap(st.z, 0.02)),
      vx: gdFloat(snap(st.vx ?? 0, 0.05)),
      vy: gdFloat(snap(st.vy ?? 0, 0.05)),
      vz: gdFloat(snap(st.vz ?? 0, 0.05)),
      yaw: gdFloat(snap(st.yaw, 0.02)),
      fl: gdInt(st.fl),
      zx: gdInt(st.zx),
      zy: gdInt(st.zy),
    };
    if ((st.fl & PlayerStateFlag.ON_SHIP) !== 0 && st.ship) {
      d.ship = st.ship;
      d.lx = gdFloat(snap(st.lx ?? 0, 0.02));
      d.ly = gdFloat(snap(st.ly ?? 0, 0.02));
      d.lz = gdFloat(snap(st.lz ?? 0, 0.02));
      d.lyaw = gdFloat(snap(st.lyaw ?? 0, 0.02));
    }
    return d;
  }

  private encodePublicStatusDict(st: Partial<GodotPublicStatus>): Record<string, unknown> {
    const eq = Array.isArray(st.eq) ? st.eq : ["", "", ""];
    return {
      hp: gdInt(Math.max(0, Math.round(st.hp ?? 25))),
      mhp: gdInt(Math.max(1, Math.round(st.mhp ?? 25))),
      eq: [String(eq[0] || ""), String(eq[1] || ""), String(eq[2] || "")],
      st: gdInt(st.st ?? 0),
      pvp: Boolean(st.pvp),
      bf: gdInt((st.bf ?? 0) & 0x3f),
      pfl: gdInt((st.pfl ?? 0) & PERSISTENT_POSTURE_MASK),
    };
  }

  private relayPlayerState(senderId: number, st: GodotPlayerState): void {
    const senderZone = { x: Number(st.zx || 0) | 0, y: Number(st.zy || 0) | 0 };
    const prevZone = this.getPeerZone(senderId);
    const zoneChanged = prevZone.x !== senderZone.x || prevZone.y !== senderZone.y;
    this.lastPeerStates.set(senderId, st);
    const info = this.peerInfo.get(senderId);
    if (info) info.zone = senderZone;

    if (senderId > 1 && this.hydratedPeers.has(senderId) && zoneChanged) {
      void this.streamMissingZoneDeltasToPeer(senderId, senderZone);
    }

    if (senderId !== 1) {
      if (this.isInInterestGrid(senderZone, this.getPeerZone(1))) {
        this.callbacks.onRemotePlayerState?.(senderId, st);
      }
    }

    const encoded = this.encodeStateDict(st);
    for (const [pid, link] of this.peers.entries()) {
      if (pid === senderId || !this.hydratedPeers.has(pid)) continue;
      if (this.isInInterestGrid(senderZone, this.getPeerZone(pid))) {
        this.sendRpc(link, "_rpc_receive_player_state", [gdInt(senderId), encoded], GodotTransferChannel.ORDERED);
      }
    }
  }

  private applyAndRelayPublicStatus(senderId: number, raw: Partial<GodotPublicStatus>): void {
    const eq = Array.isArray(raw.eq) ? raw.eq : ["", "", ""];
    const clean: GodotPublicStatus = {
      hp: Math.max(0, Math.min(10000, Math.round(raw.hp ?? 25))),
      mhp: Math.max(1, Math.min(10000, Math.round(raw.mhp ?? 25))),
      eq: [String(eq[0] || ""), String(eq[1] || ""), String(eq[2] || "")],
      st: Math.max(0, Math.min(16, Math.round(raw.st ?? 0))),
      pvp: Boolean(raw.pvp),
      bf: (raw.bf ?? 0) & 0x3f,
      pfl: (raw.pfl ?? 0) & PERSISTENT_POSTURE_MASK,
    };
    this.peerPublicStatus.set(senderId, clean);
    const info = this.peerInfo.get(senderId);
    if (info) info.pvp = clean.pvp;

    if (senderId !== 1) {
      this.callbacks.onRemotePublicStatus?.(senderId, clean);
    }
    const senderZone = this.getPeerZone(senderId);
    const encoded = this.encodePublicStatusDict(clean);
    for (const [pid, link] of this.peers.entries()) {
      if (pid === senderId || !this.hydratedPeers.has(pid)) continue;
      if (this.isInInterestGrid(senderZone, this.getPeerZone(pid))) {
        this.sendRpc(link, "_rpc_receive_public_status", [gdInt(senderId), encoded], GodotTransferChannel.RELIABLE);
      }
    }
  }

  private relayPlayerAction(senderId: number, actionId: number): void {
    if (senderId !== 1) {
      this.callbacks.onRemotePlayerAction?.(senderId, actionId);
    }
    const senderZone = this.getPeerZone(senderId);
    for (const [pid, link] of this.peers.entries()) {
      if (pid === senderId || !this.hydratedPeers.has(pid)) continue;
      if (this.isInInterestGrid(senderZone, this.getPeerZone(pid))) {
        this.sendRpc(link, "_rpc_play_player_action", [gdInt(senderId), gdInt(actionId)], GodotTransferChannel.UNRELIABLE);
      }
    }
  }

  private relayWorldDelta(senderId: number, deltaType: string, payload: Record<string, unknown>): void {
    for (const [pid, link] of this.peers.entries()) {
      if (pid === senderId || !this.hydratedPeers.has(pid)) continue;
      this.sendRpc(link, "_rpc_apply_world_delta", [deltaType, payload], GodotTransferChannel.RELIABLE);
    }
  }

  private relayProjectileSpawn(
    senderId: number,
    payload: { id: number; o: number[]; v: number[]; g: number; c: number[]; aoe: number }
  ): void {
    if (senderId !== 1) {
      this.callbacks.onRemoteProjectileSpawn?.(senderId, payload);
    }
    for (const [pid, link] of this.peers.entries()) {
      if (pid === senderId || !this.hydratedPeers.has(pid)) continue;
      this.sendRpc(link, "_rpc_spawn_remote_projectile", [gdInt(senderId), payload], GodotTransferChannel.RELIABLE);
    }
  }

  private relayProjectileHit(senderId: number, projId: number, pos: [number, number, number]): void {
    if (senderId !== 1) {
      this.callbacks.onRemoteProjectileHit?.(projId, pos);
    }
    for (const [pid, link] of this.peers.entries()) {
      if (pid === senderId || !this.hydratedPeers.has(pid)) continue;
      this.sendRpc(link, "_rpc_remote_projectile_hit", [gdInt(projId), pos], GodotTransferChannel.UNRELIABLE);
    }
  }

  private broadcastPeerRoster(): void {
    if (this.role !== "host" || this.peers.size === 0) return;
    const entries: Array<[unknown, unknown]> = [];
    for (const info of this.peerInfo.values()) {
      entries.push([
        gdInt(info.peerId),
        {
          id: gdInt(info.peerId),
          name: info.name,
          char_id: "",
          zone: gdVec2i(info.zone?.x ?? 0, info.zone?.y ?? 0),
          pvp: Boolean(info.pvp),
          is_host: info.isHost,
        },
      ]);
    }
    const rosterDict = gdDict(entries);
    for (const link of this.peers.values()) {
      if (this.hydratedPeers.has(link.peerId)) {
        this.sendRpc(link, "_rpc_sync_peer_roster", [rosterDict], GodotTransferChannel.RELIABLE);
      }
    }
  }

  private broadcastHostChat(senderId: number, senderName: string, text: string, isSystem: boolean): void {
    const entry = {
      sender_id: gdInt(senderId),
      sender_name: senderName,
      text,
      time: nowTimeStr(),
      is_system: isSystem,
    };
    this.chatHistory.push({
      sender_id: senderId,
      sender_name: senderName,
      text,
      time: entry.time,
      is_system: isSystem,
    });
    if (this.chatHistory.length > 100) this.chatHistory.shift();
    this.emitChatEntry({
      sender_id: senderId,
      sender_name: senderName,
      text,
      time: entry.time,
      is_system: isSystem,
    });
    for (const link of this.peers.values()) {
      this.sendRpc(link, "_rpc_receive_chat_message", [entry], GodotTransferChannel.RELIABLE);
    }
  }

  private emitChatEntry(entry: Record<string, unknown>): void {
    this.callbacks.onChatMessage?.({
      fromPeerId: Number(entry.sender_id ?? 0),
      senderName: String(entry.sender_name || "Valheim"),
      text: String(entry.text || ""),
      timestamp: Date.now(),
      timeStr: String(entry.time || nowTimeStr()),
      system: Boolean(entry.is_system),
    });
  }

  // --- Public Outgoing Game API (matches Godot NetworkManager) ---
  public notifyTerrainReady(pos: { x: number; z: number }): void {
    if (!this.pendingTerrainReady || this.role !== "client") return;
    const hostLink = this.peers.get(1);
    if (!hostLink || hostLink.chReliable.readyState !== "open") return;
    this.pendingTerrainReady = false;
    const zx = Math.floor(pos.x / ZONE_SIZE);
    const zy = Math.floor(pos.z / ZONE_SIZE);
    this.sendRpc(hostLink, "_rpc_client_terrain_ready", [gdInt(zx), gdInt(zy)], GodotTransferChannel.RELIABLE);
  }

  public sendChat(rawText: string): void {
    const clean = rawText.replace(/[\r\n]+/g, " ").trim().slice(0, 180);
    if (!clean) return;
    if (this.role === "solo") {
      this.emitChatEntry({
        sender_id: 1,
        sender_name: this.localPlayerName,
        text: clean,
        time: nowTimeStr(),
        is_system: false,
      });
      return;
    }
    if (this.role === "host") {
      this.broadcastHostChat(1, this.localPlayerName, clean, false);
    } else {
      const hostLink = this.peers.get(1);
      if (hostLink) {
        this.sendRpc(hostLink, "_rpc_submit_chat_message", [clean], GodotTransferChannel.RELIABLE);
      }
    }
  }

  public broadcastPlayerAction(actionId: PlayerActionId): void {
    if (this.role === "solo") return;
    if (this.role === "host") {
      this.relayPlayerAction(1, actionId);
    } else {
      const hostLink = this.peers.get(1);
      if (hostLink) {
        this.sendRpc(hostLink, "_rpc_submit_player_action", [gdInt(actionId)], GodotTransferChannel.UNRELIABLE);
      }
    }
  }

  public broadcastPublicStatus(status: GodotPublicStatus): void {
    if (this.role === "solo") return;
    const sig = `${status.hp}|${status.mhp}|${status.eq.join(",")}|${status.st}|${status.pvp ? 1 : 0}|${status.bf}|${status.pfl & PERSISTENT_POSTURE_MASK}`;
    if (sig === this.lastSentPublicSig) return;
    this.lastSentPublicSig = sig;
    if (this.role === "host") {
      this.applyAndRelayPublicStatus(1, status);
    } else {
      const hostLink = this.peers.get(1);
      if (hostLink) {
        this.sendRpc(hostLink, "_rpc_submit_public_status", [this.encodePublicStatusDict(status)], GodotTransferChannel.RELIABLE);
      }
    }
  }

  public broadcastWorldDelta(deltaType: string, payload: Record<string, unknown>): void {
    if (this.role === "solo") return;
    if (this.role === "host") {
      const pos = payload.pos as number[] | undefined;
      if (Array.isArray(pos) && pos.length === 3) {
        const key = `${Math.floor(pos[0] / ZONE_SIZE)},${Math.floor(pos[2] / ZONE_SIZE)}`;
        this.zoneRevisions.set(key, (this.zoneRevisions.get(key) ?? 0) + 1);
      }
      this.relayWorldDelta(1, deltaType, payload);
    } else {
      const hostLink = this.peers.get(1);
      if (hostLink) {
        this.sendRpc(hostLink, "_rpc_request_world_delta", [deltaType, payload], GodotTransferChannel.RELIABLE);
      }
    }
  }

  public broadcastProjectileSpawn(
    origin: { x: number; y: number; z: number },
    vel: { x: number; y: number; z: number },
    gravityScale = 0.35,
    color: [number, number, number] = [1, 0.85, 0.45],
    aoeRadius = 0
  ): number {
    this.localProjSeq = (this.localProjSeq + 1) & 0xfffff;
    const projId = (Math.max(1, this.myPeerId) << 20) | this.localProjSeq;
    if (this.role === "solo") return projId;
    const payload = {
      id: gdInt(projId),
      o: [gdFloat(snap(origin.x, 0.02)), gdFloat(snap(origin.y, 0.02)), gdFloat(snap(origin.z, 0.02))],
      v: [gdFloat(snap(vel.x, 0.05)), gdFloat(snap(vel.y, 0.05)), gdFloat(snap(vel.z, 0.05))],
      g: gdFloat(gravityScale),
      c: color.map((v) => gdFloat(v)),
      aoe: gdFloat(aoeRadius),
    };
    if (this.role === "host") {
      this.relayProjectileSpawn(1, {
        id: projId,
        o: [origin.x, origin.y, origin.z],
        v: [vel.x, vel.y, vel.z],
        g: gravityScale,
        c: color,
        aoe: aoeRadius,
      });
    } else {
      const hostLink = this.peers.get(1);
      if (hostLink) this.sendRpc(hostLink, "_rpc_submit_projectile_spawn", [payload], GodotTransferChannel.RELIABLE);
    }
    return projId;
  }

  public broadcastEnemySnapshot(enemies: GodotEnemySnapshot[], targetPeerId?: number, reliable = false): void {
    if (this.role !== "host" || this.peers.size === 0) return;
    const encoded = enemies.map((e) => ({
      id: gdInt(e.id),
      arch: e.arch,
      ...(e.boss ? { boss: e.boss } : {}),
      stars: gdInt(e.stars),
      x: gdFloat(snap(e.x, 0.02)),
      y: gdFloat(snap(e.y, 0.02)),
      z: gdFloat(snap(e.z, 0.02)),
      yaw: gdFloat(snap(e.yaw, 0.02)),
      hp: gdFloat(e.hp),
      mhp: gdFloat(e.mhp),
      st: gdInt(e.st),
    }));
    for (const [pid, link] of this.peers.entries()) {
      if (targetPeerId !== undefined && pid !== targetPeerId) continue;
      if (!this.hydratedPeers.has(pid)) continue;
      if (reliable) {
        this.sendRpc(link, "_rpc_sync_enemies_reliable", [encoded], GodotTransferChannel.RELIABLE);
      } else {
        this.sendRpc(link, "_rpc_sync_enemies", [encoded, true], GodotTransferChannel.ORDERED);
      }
    }
  }

  public requestEnemyDamage(netId: number, dmgPayload: Record<string, unknown>): void {
    if (this.role !== "client") return;
    const hostLink = this.peers.get(1);
    if (hostLink) {
      this.sendRpc(hostLink, "_rpc_request_enemy_damage", [gdInt(netId), dmgPayload], GodotTransferChannel.RELIABLE);
    }
  }

  public requestEnemyParry(netId: number, duration = 1.5): void {
    if (this.role !== "client") return;
    const hostLink = this.peers.get(1);
    if (hostLink) {
      this.sendRpc(hostLink, "_rpc_request_enemy_parry", [gdInt(netId), gdFloat(duration)], GodotTransferChannel.RELIABLE);
    }
  }

  public grantLootToPeer(peerId: number, itemId: string, amount: number): void {
    if (this.role !== "host" || amount <= 0) return;
    const link = this.peers.get(peerId);
    if (link) {
      this.sendRpc(link, "_rpc_grant_loot", [itemId, gdInt(amount)], GodotTransferChannel.RELIABLE);
    }
  }

  public requestSummonBoss(bossId: string, pos: { x: number; y: number; z: number }): void {
    if (this.role !== "client") return;
    const hostLink = this.peers.get(1);
    if (hostLink) {
      this.sendRpc(hostLink, "_rpc_request_summon_boss", [bossId, [gdFloat(pos.x), gdFloat(pos.y), gdFloat(pos.z)]], GodotTransferChannel.RELIABLE);
    }
  }

  public broadcastShipSnapshot(ships: GodotShipSnapshot[], targetPeerId?: number, reliable = false): void {
    if (this.role !== "host" || this.peers.size === 0) return;
    const encoded = ships.map((s) => ({
      uid: s.uid,
      type: s.type,
      x: gdFloat(snap(s.x, 0.02)),
      y: gdFloat(snap(s.y, 0.02)),
      z: gdFloat(snap(s.z, 0.02)),
      yaw: gdFloat(snap(s.yaw, 0.02)),
      hp: gdFloat(s.hp),
      mhp: gdFloat(s.mhp),
      thr: gdInt(s.thr),
      rud: gdFloat(s.rud),
      pilot: gdInt(s.pilot),
    }));
    for (const [pid, link] of this.peers.entries()) {
      if (targetPeerId !== undefined && pid !== targetPeerId) continue;
      if (!this.hydratedPeers.has(pid)) continue;
      if (reliable) {
        this.sendRpc(link, "_rpc_sync_ships_reliable", [encoded], GodotTransferChannel.RELIABLE);
      } else {
        this.sendRpc(link, "_rpc_sync_ships", [encoded], GodotTransferChannel.ORDERED);
      }
    }
  }

  public sendChestSnapshotToPeer(
    peerId: number,
    chestUid: string,
    revision: number,
    items: Array<{ id: string; amount: number }>,
    ok: boolean,
    message: string,
    ackAction = "",
    ackPayload: Record<string, unknown> = {}
  ): void {
    if (this.role !== "host") return;
    const link = this.peers.get(peerId);
    if (!link) return;
    this.sendRpc(
      link,
      "_rpc_chest_snapshot",
      [chestUid, gdInt(revision), packChestItemsBytes(items), ok, message, ackAction, ackPayload],
      GodotTransferChannel.RELIABLE
    );
  }

  public requestOpenChest(chestUid: string): void {
    if (this.role !== "client") return;
    const hostLink = this.peers.get(1);
    if (hostLink) this.sendRpc(hostLink, "_rpc_request_open_chest", [chestUid], GodotTransferChannel.RELIABLE);
  }

  public requestCloseChest(chestUid: string): void {
    if (this.role !== "client") return;
    const hostLink = this.peers.get(1);
    if (hostLink) this.sendRpc(hostLink, "_rpc_request_close_chest", [chestUid], GodotTransferChannel.RELIABLE);
  }

  public requestChestTransfer(
    chestUid: string,
    expectedRev: number,
    action: "deposit" | "withdraw",
    payload: Record<string, unknown>
  ): void {
    if (this.role !== "client") return;
    const hostLink = this.peers.get(1);
    if (hostLink) {
      this.sendRpc(
        hostLink,
        "_rpc_request_chest_transfer",
        [chestUid, gdInt(expectedRev), action, payload],
        GodotTransferChannel.RELIABLE
      );
    }
  }

  public step(
    dt: number,
    clockData: Record<string, unknown>,
    getLocalState: () => {
      state: GodotPlayerState;
      publicStatus: GodotPublicStatus;
    },
    getHostEntities?: () => {
      enemies: GodotEnemySnapshot[];
      ships: GodotShipSnapshot[];
    }
  ): void {
    if (this.role === "solo") return;

    // Host hydration timeout fallback (matches Godot _hydration_wait_timers)
    if (this.role === "host" && this.hydrationTimers.size > 0) {
      for (const [pid, rem] of [...this.hydrationTimers.entries()]) {
        const next = rem - dt;
        if (next <= 0) {
          this.hydrationTimers.delete(pid);
          if (this.peers.has(pid) && !this.hydratedPeers.has(pid)) {
            this.completePeerHydration(pid, this.getPeerZone(pid));
          }
        } else {
          this.hydrationTimers.set(pid, next);
        }
      }
    }

    // 20 Hz player state sync (plus immediate on state flag change)
    const local = getLocalState();
    const flagChanged = local.state.fl !== this.lastSentFlags;
    this.syncAccum += dt;
    if (flagChanged || this.syncAccum >= 0.05) {
      this.syncAccum = 0;
      this.lastSentFlags = local.state.fl;
      if (this.role === "host") {
        const me = this.peerInfo.get(1);
        if (me) me.zone = { x: local.state.zx, y: local.state.zy };
        this.relayPlayerState(1, local.state);
      } else {
        const hostLink = this.peers.get(1);
        if (hostLink) {
          this.sendRpc(hostLink, "_rpc_submit_player_state", [this.encodeStateDict(local.state)], GodotTransferChannel.ORDERED);
        }
      }
    }

    // On-change public visual status (0 B/s idle)
    this.broadcastPublicStatus(local.publicStatus);

    if (this.role === "host" && this.peers.size > 0) {
      this.rosterAccum += dt;
      if (this.rosterAccum >= 2.0) {
        this.rosterAccum = 0;
        this.broadcastPeerRoster();
      }
      this.clockAccum += dt;
      if (this.clockAccum >= 5.0) {
        this.clockAccum = 0;
        for (const link of this.peers.values()) {
          if (this.hydratedPeers.has(link.peerId)) {
            this.sendRpc(link, "_rpc_sync_world_clock", [clockData], GodotTransferChannel.ORDERED);
          }
        }
      }
      if (getHostEntities && this.syncAccum === 0) {
        const { enemies, ships } = getHostEntities();
        if (enemies.length > 0 || this.lastEnemyCount > 0) {
          this.broadcastEnemySnapshot(enemies, undefined, enemies.length === 0);
          this.lastEnemyCount = enemies.length;
        }
        if (ships.length > 0) this.broadcastShipSnapshot(ships);
      }
    }
  }

  private handlePeerDisconnected(peerId: number): void {
    const leftName = this.peerInfo.get(peerId)?.name || `Viking_${peerId}`;
    this.closePeer(peerId);
    this.peerInfo.delete(peerId);
    this.lastPeerStates.delete(peerId);
    this.peerPublicStatus.delete(peerId);
    this.hydratedPeers.delete(peerId);
    this.hydrationTimers.delete(peerId);
    this.peerZoneRevisions.delete(peerId);
    for (const set of this.chestWatchers.values()) set.delete(peerId);
    this.refreshOnlinePlayers();
    this.callbacks.onPeerLeft?.(peerId, leftName);
    this.callbacks.onConnectedCountChanged?.(this.connectedPeerCount);
    if (this.role === "host") {
      this.broadcastPeerRoster();
      this.broadcastHostChat(0, "Valheim", `${leftName} departed.`, true);
    }
  }

  private refreshOnlinePlayers(): void {
    this.onlinePlayers = [...this.peerInfo.values()].sort((a, b) => a.peerId - b.peerId);
    this.callbacks.onPlayersUpdated?.(this.onlinePlayers);
  }

  private closePeer(peerId: number): void {
    const link = this.peers.get(peerId);
    if (!link) return;
    try {
      link.chReliable.close();
      link.chOrdered.close();
      link.chUnreliable.close();
      link.pc.close();
    } catch {
      // ignore
    }
    this.peers.delete(peerId);
  }

  public disconnect(): void {
    this.signaling?.close();
    this.signaling = null;
    for (const pid of [...this.peers.keys()]) this.closePeer(pid);
    this.peerInfo.clear();
    this.lastPeerStates.clear();
    this.peerPublicStatus.clear();
    this.hydratedPeers.clear();
    this.hydrationTimers.clear();
    this.peerZoneRevisions.clear();
    this.zoneRevisions.clear();
    this.chestWatchers.clear();
    this.chatHistory = [];
    this.onlinePlayers = [];
    this.lastSentFlags = -1;
    this.lastSentPublicSig = "";
    this.pendingTerrainReady = false;
    this.role = "solo";
  }
}
