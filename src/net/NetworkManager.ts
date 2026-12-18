// Star-Topology WebRTC DataChannel Manager + Host Migration (WebRTC.md §1, §3–6)
import {
  BuildMutateEvent,
  CombatHitEvent,
  ContainerTxEvent,
  OreCarveEvent,
  OPCODE,
  PlayerInputPacket,
  SnapshotEntityRecord,
  SnapshotPlayerRecord,
  WorldSnapshotPacket,
  decodeBuildMutate,
  decodeCombatHit,
  decodeContainerTx,
  decodeOreCarve,
  decodePlayerInput,
  decodeReliableJson,
  decodeWorldSnapshot,
  encodeBuildMutate,
  encodeCombatHit,
  encodeContainerTx,
  encodeOreCarve,
  encodePlayerInput,
  encodeReliableJson,
  encodeWorldSnapshots,
  readPacketOpcode,
} from "./PacketCodec";
import {
  ChatMessage,
  RelayedPlayerState,
  RoomPlayerInfo,
  SignalingClient,
  SignalingMessage,
  defaultSignalingUrl,
} from "./SignalingClient";
import { ZONE_SIZE } from "../shared/terrainMath";

export type NetworkRole = "solo" | "host" | "client";

export interface PeerLink {
  peerId: number;
  name: string;
  pc: RTCPeerConnection;
  unreliable: RTCDataChannel | null;
  reliable: RTCDataChannel | null;
  lastSeqReceived: number;
  entityCursor: number;
  lastPos: { x: number; y: number; z: number };
  pendingIce: RTCIceCandidateInit[];
}

export interface NetworkCallbacks {
  onSnapshot?: (snapshot: WorldSnapshotPacket) => void;
  onClientInput?: (peerId: number, input: PlayerInputPacket) => void;
  onCombatHit?: (fromPeerId: number, ev: CombatHitEvent) => void;
  onBuildMutate?: (fromPeerId: number, ev: BuildMutateEvent) => void;
  onContainerTx?: (fromPeerId: number, ev: ContainerTxEvent) => void;
  onOreCarve?: (fromPeerId: number, ev: OreCarveEvent) => void;
  onZoneDelta?: (fromPeerId: number, payload: unknown) => void;
  onBossAndPower?: (fromPeerId: number, payload: unknown) => void;
  onShadowCheckpoint?: (checkpoint: unknown) => void;
  getShadowCheckpoint?: () => unknown;
  onPeerJoined?: (peerId: number, name: string) => void;
  onPeerLeft?: (peerId: number, name?: string) => void;
  onPlayersUpdated?: (players: RoomPlayerInfo[]) => void;
  onChatMessage?: (msg: ChatMessage) => void;
  onPeerStateRelay?: (peerId: number, state: RelayedPlayerState) => void;
  onMigrationState?: (migrating: boolean, newHostPeerId?: number) => void;
  onConnectedCountChanged?: (count: number) => void;
}

export class NetworkManager {
  public role: NetworkRole = "solo";
  public myPeerId = 0;
  public hostId = 0;
  public roomCode = "";
  public worldSeed = "VALHEIM";
  public localPlayerName = "Viking";
  public onlinePlayers: RoomPlayerInfo[] = [];
  public iceServers: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
  public migrating = false;

  private signaling: SignalingClient | null = null;
  private peers = new Map<number, PeerLink>();
  private peerNames = new Map<number, string>();
  private clientToHost: PeerLink | null = null;
  private seq = 0;
  private ackTick = 0;
  private snapshotAccum = 0;
  private relayAccum = 0;
  private checkpointAccum = 0;
  private callbacks: NetworkCallbacks = {};
  private cachedShadowCheckpoint: unknown = null;
  private pendingClientIce = new Map<number, RTCIceCandidateInit[]>();

  public setCallbacks(cb: NetworkCallbacks): void {
    this.callbacks = cb;
  }

  public getPeerName(peerId: number): string {
    return this.peerNames.get(peerId) || `Viking ${peerId}`;
  }

  public getTransportMode(peerId?: number): "webrtc" | "relay" | "solo" {
    if (this.role === "solo") return "solo";
    if (this.role === "client") {
      return this.clientToHost?.unreliable?.readyState === "open" ? "webrtc" : "relay";
    }
    if (peerId !== undefined) {
      const link = this.peers.get(peerId);
      return link?.unreliable?.readyState === "open" ? "webrtc" : "relay";
    }
    for (const link of this.peers.values()) {
      if (link.unreliable?.readyState === "open") return "webrtc";
    }
    return "relay";
  }

  public get connectedPeerCount(): number {
    if (this.role === "solo") return 0;
    const rosterOthers = Math.max(0, this.onlinePlayers.length - 1);
    if (this.role === "host") {
      let open = 0;
      for (const p of this.peers.values()) {
        if (p.unreliable?.readyState === "open" || p.reliable?.readyState === "open") {
          open++;
        }
      }
      return Math.max(open, rosterOthers);
    }
    if (this.role === "client") {
      const direct = this.clientToHost?.reliable?.readyState === "open" ? 1 : 0;
      return Math.max(direct, rosterOthers);
    }
    return 0;
  }

  public startSolo(worldSeed: string, playerName = "Viking"): void {
    this.disconnect();
    this.role = "solo";
    this.myPeerId = 0;
    this.hostId = 0;
    this.roomCode = "";
    this.worldSeed = worldSeed;
    this.localPlayerName = playerName;
    this.onlinePlayers = [{ peerId: 0, name: playerName, isHost: true }];
    this.peerNames.set(0, playerName);
    this.callbacks.onPlayersUpdated?.(this.onlinePlayers);
  }

  public sendChat(text: string): void {
    const trimmed = text.trim().slice(0, 300);
    if (!trimmed) return;
    if (this.role === "solo" || !this.signaling) {
      this.callbacks.onChatMessage?.({
        fromPeerId: this.myPeerId,
        senderName: this.localPlayerName,
        text: trimmed,
        timestamp: Date.now(),
      });
      return;
    }
    this.signaling.send({ type: "CHAT_MSG", text: trimmed });
  }

  public async hostOnlineRoom(
    worldSeed: string,
    playerName: string,
    wsUrl = defaultSignalingUrl()
  ): Promise<{ roomCode: string; peerId: number }> {
    this.disconnect();
    this.role = "host";
    this.worldSeed = worldSeed;
    this.localPlayerName = playerName;

    const sig = new SignalingClient();
    this.signaling = sig;
    this.wireSignalingHandlers(sig);
    await sig.connect(wsUrl);

    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error("Timed out creating room")), 10000);
      const prevHandler = sig.onMessage;
      sig.onMessage = (msg) => {
        prevHandler?.(msg);
        if (msg.type === "ROOM_CREATED") {
          window.clearTimeout(timeout);
          this.roomCode = msg.roomCode;
          this.myPeerId = msg.peerId;
          this.hostId = msg.hostId;
          this.iceServers = msg.iceServers;
          resolve({ roomCode: msg.roomCode, peerId: msg.peerId });
        } else if (msg.type === "ERROR") {
          window.clearTimeout(timeout);
          reject(new Error(`Signaling error: ${msg.code}`));
        }
      };
      sig.send({
        type: "CREATE_ROOM",
        worldSeed,
        playerName,
        maxPlayers: 10,
      });
    });
  }

  public async joinOnlineRoom(
    roomCode: string,
    playerName: string,
    wsUrl = defaultSignalingUrl()
  ): Promise<{ peerId: number; worldSeed: string }> {
    this.disconnect();
    this.role = "client";
    this.localPlayerName = playerName;

    const sig = new SignalingClient();
    this.signaling = sig;
    this.wireSignalingHandlers(sig);
    await sig.connect(wsUrl);

    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error("Timed out joining room")), 10000);
      const prevHandler = sig.onMessage;
      sig.onMessage = (msg) => {
        prevHandler?.(msg);
        if (msg.type === "ROOM_JOINED") {
          window.clearTimeout(timeout);
          this.roomCode = msg.roomCode;
          this.myPeerId = msg.peerId;
          this.hostId = msg.hostId;
          this.worldSeed = msg.worldSeed;
          this.iceServers = msg.iceServers;
          resolve({ peerId: msg.peerId, worldSeed: msg.worldSeed });
        } else if (msg.type === "ERROR") {
          window.clearTimeout(timeout);
          reject(new Error(`Signaling error: ${msg.code}`));
        }
      };
      sig.send({
        type: "JOIN_ROOM",
        roomCode: roomCode.trim().toUpperCase(),
        playerName,
      });
    });
  }

  private wireSignalingHandlers(sig: SignalingClient): void {
    sig.onMessage = (msg: SignalingMessage) => {
      switch (msg.type) {
        case "ROOM_PLAYERS":
          this.hostId = msg.hostId;
          this.onlinePlayers = msg.players;
          this.peerNames.clear();
          for (const p of msg.players) {
            this.peerNames.set(p.peerId, p.name);
          }
          this.callbacks.onPlayersUpdated?.(msg.players);
          this.callbacks.onConnectedCountChanged?.(this.connectedPeerCount);
          break;

        case "PEER_JOINED":
          this.peerNames.set(msg.peerId, msg.playerName);
          if (this.role === "host") {
            this.initiateHostConnection(msg.peerId, msg.playerName).catch(console.error);
          }
          this.callbacks.onPeerJoined?.(msg.peerId, msg.playerName);
          this.callbacks.onConnectedCountChanged?.(this.connectedPeerCount);
          break;

        case "PEER_LEFT": {
          const leftName = msg.playerName || this.peerNames.get(msg.peerId) || `Viking ${msg.peerId}`;
          if (this.role === "host") {
            this.closePeer(msg.peerId);
          }
          this.peerNames.delete(msg.peerId);
          this.callbacks.onPeerLeft?.(msg.peerId, leftName);
          this.callbacks.onConnectedCountChanged?.(this.connectedPeerCount);
          break;
        }

        case "CHAT_MSG":
          this.callbacks.onChatMessage?.({
            fromPeerId: msg.fromPeerId,
            senderName: msg.senderName,
            text: msg.text,
            timestamp: msg.timestamp,
          });
          break;

        case "RELAY_STATE":
          this.callbacks.onPeerStateRelay?.(msg.fromPeerId, msg.state);
          break;

        case "RELAY_EVENT":
          this.handleRelayedEvent(msg.fromPeerId, msg.eventType, msg.payload);
          break;

        case "SIGNAL_OFFER":
          if (this.role === "client") {
            this.handleClientOffer(msg.fromPeerId, msg.sdp).catch(console.error);
          }
          break;

        case "SIGNAL_ANSWER":
          if (this.role === "host") {
            const link = this.peers.get(msg.fromPeerId);
            if (link) {
              link.pc
                .setRemoteDescription(msg.sdp)
                .then(async () => {
                  for (const c of link.pendingIce.splice(0)) {
                    await link.pc.addIceCandidate(c).catch(console.error);
                  }
                })
                .catch(console.error);
            }
          }
          break;

        case "SIGNAL_ICE":
          if (this.role === "host") {
            const link = this.peers.get(msg.fromPeerId);
            if (link) {
              if (link.pc.remoteDescription) {
                link.pc.addIceCandidate(msg.candidate).catch(console.error);
              } else {
                link.pendingIce.push(msg.candidate);
              }
            }
          } else if (this.role === "client") {
            if (this.clientToHost && this.clientToHost.pc.remoteDescription) {
              this.clientToHost.pc.addIceCandidate(msg.candidate).catch(console.error);
            } else {
              const q = this.pendingClientIce.get(msg.fromPeerId) || [];
              q.push(msg.candidate);
              this.pendingClientIce.set(msg.fromPeerId, q);
            }
          }
          break;

        case "HOST_MIGRATE":
          this.handleHostMigration(msg.newHostPeerId, msg.peerIds);
          break;
      }
    };
  }

  private async initiateHostConnection(peerId: number, name: string): Promise<void> {
    this.closePeer(peerId);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });

    const unreliable = pc.createDataChannel("state-unreliable", {
      ordered: false,
      maxRetransmits: 0,
    });
    unreliable.binaryType = "arraybuffer";

    const reliable = pc.createDataChannel("events-reliable", {
      ordered: true,
    });
    reliable.binaryType = "arraybuffer";

    const link: PeerLink = {
      peerId,
      name,
      pc,
      unreliable,
      reliable,
      lastSeqReceived: -1,
      entityCursor: 0,
      lastPos: { x: 0, y: 8, z: 0 },
      pendingIce: [],
    };
    this.peers.set(peerId, link);

    const notifyCount = () => this.callbacks.onConnectedCountChanged?.(this.connectedPeerCount);
    unreliable.onopen = notifyCount;
    reliable.onopen = () => {
      notifyCount();
    };
    unreliable.onclose = notifyCount;
    reliable.onclose = notifyCount;

    unreliable.onmessage = (ev) => this.handleIncomingPacket(peerId, ev.data as ArrayBuffer, false);
    reliable.onmessage = (ev) => this.handleIncomingPacket(peerId, ev.data as ArrayBuffer, true);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.signaling?.send({
          type: "SIGNAL_ICE",
          targetPeerId: peerId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.signaling?.send({
      type: "SIGNAL_OFFER",
      targetPeerId: peerId,
      sdp: offer,
    });
  }

  private async handleClientOffer(
    fromHostId: number,
    sdp: RTCSessionDescriptionInit
  ): Promise<void> {
    if (this.clientToHost) {
      this.clientToHost.pc.close();
      this.clientToHost = null;
    }

    this.hostId = fromHostId;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const link: PeerLink = {
      peerId: fromHostId,
      name: "Host",
      pc,
      unreliable: null,
      reliable: null,
      lastSeqReceived: -1,
      entityCursor: 0,
      lastPos: { x: 0, y: 8, z: 0 },
      pendingIce: [],
    };
    this.clientToHost = link;

    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      dc.binaryType = "arraybuffer";
      if (dc.label === "state-unreliable") {
        link.unreliable = dc;
        dc.onmessage = (m) => this.handleIncomingPacket(fromHostId, m.data as ArrayBuffer, false);
      } else if (dc.label === "events-reliable") {
        link.reliable = dc;
        dc.onmessage = (m) => this.handleIncomingPacket(fromHostId, m.data as ArrayBuffer, true);
      }
      dc.onopen = () => {
        if (this.migrating && link.reliable?.readyState === "open") {
          this.migrating = false;
          this.callbacks.onMigrationState?.(false, fromHostId);
        }
        this.callbacks.onConnectedCountChanged?.(this.connectedPeerCount);
      };
      dc.onclose = () => this.callbacks.onConnectedCountChanged?.(this.connectedPeerCount);
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.signaling?.send({
          type: "SIGNAL_ICE",
          targetPeerId: fromHostId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    await pc.setRemoteDescription(sdp);
    const queued = this.pendingClientIce.get(fromHostId) || [];
    this.pendingClientIce.delete(fromHostId);
    for (const c of queued) {
      await pc.addIceCandidate(c).catch(console.error);
    }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.signaling?.send({
      type: "SIGNAL_ANSWER",
      targetPeerId: fromHostId,
      sdp: answer,
    });
  }

  private handleHostMigration(newHostPeerId: number, remainingPeers: number[]): void {
    this.migrating = true;
    this.hostId = newHostPeerId;
    this.callbacks.onMigrationState?.(true, newHostPeerId);

    if (this.clientToHost) {
      this.clientToHost.pc.close();
      this.clientToHost = null;
    }

    if (this.myPeerId === newHostPeerId) {
      this.role = "host";
      if (this.cachedShadowCheckpoint) {
        this.callbacks.onShadowCheckpoint?.(this.cachedShadowCheckpoint);
      }
      for (const pid of remainingPeers) {
        if (pid !== this.myPeerId) {
          this.initiateHostConnection(pid, `Viking ${pid}`).catch(console.error);
        }
      }
      this.migrating = false;
      this.callbacks.onMigrationState?.(false, newHostPeerId);
    }
  }

  private handleIncomingPacket(fromPeerId: number, raw: ArrayBuffer, reliable: boolean): void {
    const opcode = readPacketOpcode(raw);

    if (opcode === OPCODE.C2H_PLAYER_INPUT && this.role === "host") {
      const pkt = decodePlayerInput(raw);
      const link = this.peers.get(fromPeerId);
      if (link) {
        // Drop out-of-order unreliable packets (wrapping u16 difference check)
        const diff = (pkt.sequence - link.lastSeqReceived) & 0xffff;
        if (link.lastSeqReceived !== -1 && diff > 32768) return;
        link.lastSeqReceived = pkt.sequence;
        link.lastPos = { ...pkt.pos };
      }
      this.callbacks.onClientInput?.(fromPeerId, pkt);
      return;
    }

    if (opcode === OPCODE.H2C_WORLD_SNAPSHOT && this.role === "client") {
      const snap = decodeWorldSnapshot(raw);
      if (this.clientToHost) {
        const diff = (snap.sequence - this.clientToHost.lastSeqReceived) & 0xffff;
        if (this.clientToHost.lastSeqReceived !== -1 && diff > 32768) return;
        this.clientToHost.lastSeqReceived = snap.sequence;
      }
      this.ackTick = snap.sequence;
      this.callbacks.onSnapshot?.(snap);
      return;
    }

    if (!reliable) return;

    switch (opcode) {
      case OPCODE.EVENT_COMBAT_HIT:
        this.callbacks.onCombatHit?.(fromPeerId, decodeCombatHit(raw));
        break;
      case OPCODE.EVENT_BUILD_MUTATE:
        this.callbacks.onBuildMutate?.(fromPeerId, decodeBuildMutate(raw));
        break;
      case OPCODE.EVENT_CONTAINER_TX:
        this.callbacks.onContainerTx?.(fromPeerId, decodeContainerTx(raw));
        break;
      case OPCODE.EVENT_ORE_CARVE:
        this.callbacks.onOreCarve?.(fromPeerId, decodeOreCarve(raw));
        break;
      case OPCODE.EVENT_ZONE_DELTA:
        this.callbacks.onZoneDelta?.(fromPeerId, decodeReliableJson(raw).payload);
        break;
      case OPCODE.EVENT_BOSS_AND_POWER:
        this.callbacks.onBossAndPower?.(fromPeerId, decodeReliableJson(raw).payload);
        break;
      case OPCODE.EVENT_SHADOW_CHECKPOINT: {
        const data = decodeReliableJson(raw).payload;
        this.cachedShadowCheckpoint = data;
        this.callbacks.onShadowCheckpoint?.(data);
        break;
      }
    }
  }

  public step(
    dt: number,
    worldTime: number,
    getLocalInput: () => {
      pos: { x: number; y: number; z: number };
      vel: { x: number; y: number; z: number };
      yawRad: number;
      flags: number;
      animState: number;
    },
    getSnapshotState: () => {
      players: SnapshotPlayerRecord[];
      entities: SnapshotEntityRecord[];
    }
  ): void {
    if (this.role === "solo" || this.migrating) return;

    this.snapshotAccum += dt;
    if (this.snapshotAccum >= 0.05) {
      // Fixed 20 Hz tick
      this.snapshotAccum %= 0.05;
      this.seq = (this.seq + 1) & 0xffff;

      if (this.role === "client" && this.clientToHost?.unreliable?.readyState === "open") {
        const inp = getLocalInput();
        const bytes = encodePlayerInput(
          this.seq,
          this.ackTick,
          inp.pos,
          inp.vel,
          inp.yawRad,
          inp.flags,
          inp.animState
        );
        this.clientToHost.unreliable.send(bytes);
      } else if (this.role === "host" && this.peers.size > 0) {
        const { players, entities } = getSnapshotState();
        for (const link of this.peers.values()) {
          if (link.unreliable?.readyState !== "open") continue;

          // Filter entities to peer's 3x3 Zone Grid (192m x 192m)
          const pZoneX = Math.floor(link.lastPos.x / ZONE_SIZE);
          const pZoneZ = Math.floor(link.lastPos.z / ZONE_SIZE);
          const relevantEntities = entities.filter((e) => {
            const ezX = Math.floor(e.posX / ZONE_SIZE);
            const ezZ = Math.floor(e.posZ / ZONE_SIZE);
            return Math.abs(ezX - pZoneX) <= 1 && Math.abs(ezZ - pZoneZ) <= 1;
          });

          const { packets, nextCursor } = encodeWorldSnapshots(
            this.seq,
            link.lastSeqReceived & 0xffff,
            worldTime,
            players,
            relevantEntities,
            link.entityCursor
          );
          link.entityCursor = nextCursor;
          if (packets.length > 0) {
            link.unreliable.send(packets[0]);
          }
        }
      }
    }

    // Every 30 seconds, stream Shadow World Checkpoint to lowest connected Backup Peer
    if (this.role === "host" && this.peers.size > 0) {
      this.checkpointAccum += dt;
      if (this.checkpointAccum >= 30) {
        this.checkpointAccum = 0;
        const checkpoint = this.callbacks.getShadowCheckpoint?.();
        if (checkpoint) {
          const backupId = Math.min(...this.peers.keys());
          const backup = this.peers.get(backupId);
          if (backup?.reliable?.readyState === "open") {
            const pkt = encodeReliableJson(
              OPCODE.EVENT_SHADOW_CHECKPOINT,
              this.seq,
              0,
              checkpoint
            );
            backup.reliable.send(pkt);
          }
        }
      }
    }

    // WSS fallback state relay (10 Hz) whenever direct WebRTC P2P is not open
    // Ensures players behind strict NAT/firewalls see each other smoothly over WSS.
    this.relayAccum += dt;
    if (this.relayAccum >= 0.1 && this.signaling && this.onlinePlayers.length > 1) {
      this.relayAccum %= 0.1;
      const inp = getLocalInput();
      const { players } = getSnapshotState();
      const me = players.find((p) => p.peerId === this.myPeerId);
      const state: RelayedPlayerState = {
        pos: {
          x: Math.round(inp.pos.x * 100) / 100,
          y: Math.round(inp.pos.y * 100) / 100,
          z: Math.round(inp.pos.z * 100) / 100,
        },
        yawRad: Math.round(inp.yawRad * 1000) / 1000,
        hp: me ? me.hp : 100,
        flags: inp.flags,
        animState: inp.animState,
      };

      if (this.role === "client") {
        if (this.clientToHost?.unreliable?.readyState !== "open") {
          this.signaling.send({ type: "RELAY_STATE", state });
        }
      } else if (this.role === "host") {
        let needsRelay = false;
        for (const p of this.onlinePlayers) {
          if (p.peerId === this.myPeerId) continue;
          if (this.peers.get(p.peerId)?.unreliable?.readyState !== "open") {
            needsRelay = true;
            break;
          }
        }
        if (needsRelay) {
          // Relay host state and any relayed peer states to peers without open WebRTC
          for (const p of this.onlinePlayers) {
            if (p.peerId === this.myPeerId) continue;
            if (this.peers.get(p.peerId)?.unreliable?.readyState !== "open") {
              this.signaling.send({ type: "RELAY_STATE", targetPeerId: p.peerId, state });
            }
          }
        }
      }
    }
  }

  private handleRelayedEvent(fromPeerId: number, eventType: string, payload: unknown): void {
    switch (eventType) {
      case "build":
        this.callbacks.onBuildMutate?.(fromPeerId, payload as BuildMutateEvent);
        break;
      case "combat":
        this.callbacks.onCombatHit?.(fromPeerId, payload as CombatHitEvent);
        break;
      case "ore":
        this.callbacks.onOreCarve?.(fromPeerId, payload as OreCarveEvent);
        break;
      case "container":
        this.callbacks.onContainerTx?.(fromPeerId, payload as ContainerTxEvent);
        break;
      case "zone":
        this.callbacks.onZoneDelta?.(fromPeerId, payload);
        break;
      case "boss":
        this.callbacks.onBossAndPower?.(fromPeerId, payload);
        break;
    }
  }

  private sendRelayFallback(eventType: string, payload: unknown, targetPeerId?: number): void {
    if (!this.signaling || this.role === "solo") return;
    if (this.role === "client") {
      if (this.clientToHost?.reliable?.readyState !== "open") {
        this.signaling.send({ type: "RELAY_EVENT", eventType, payload });
      }
      return;
    }
    for (const p of this.onlinePlayers) {
      if (p.peerId === this.myPeerId) continue;
      if (targetPeerId !== undefined && p.peerId !== targetPeerId) continue;
      if (this.peers.get(p.peerId)?.reliable?.readyState !== "open") {
        this.signaling.send({
          type: "RELAY_EVENT",
          targetPeerId: p.peerId,
          eventType,
          payload,
        });
      }
    }
  }

  public sendReliablePacket(bytes: Uint8Array<ArrayBuffer>, targetPeerId?: number): void {
    if (this.role === "solo") return;
    if (this.role === "client") {
      if (this.clientToHost?.reliable?.readyState === "open") {
        this.clientToHost.reliable.send(bytes);
      }
      return;
    }
    for (const link of this.peers.values()) {
      if (targetPeerId !== undefined && link.peerId !== targetPeerId) continue;
      if (link.reliable?.readyState === "open") {
        link.reliable.send(bytes);
      }
    }
  }

  public broadcastBuildMutate(ev: Omit<BuildMutateEvent, "sequence" | "ackTick">): void {
    this.seq = (this.seq + 1) & 0xffff;
    const full = { ...ev, sequence: this.seq, ackTick: this.ackTick };
    this.sendReliablePacket(encodeBuildMutate(full));
    this.sendRelayFallback("build", full);
  }

  public broadcastCombatHit(ev: Omit<CombatHitEvent, "sequence" | "ackTick">): void {
    this.seq = (this.seq + 1) & 0xffff;
    const full = { ...ev, sequence: this.seq, ackTick: this.ackTick };
    this.sendReliablePacket(encodeCombatHit(full));
    this.sendRelayFallback("combat", full);
  }

  public broadcastOreCarve(ev: Omit<OreCarveEvent, "sequence" | "ackTick">): void {
    this.seq = (this.seq + 1) & 0xffff;
    const full = { ...ev, sequence: this.seq, ackTick: this.ackTick };
    this.sendReliablePacket(encodeOreCarve(full));
    this.sendRelayFallback("ore", full);
  }

  public broadcastContainerTx(ev: Omit<ContainerTxEvent, "sequence" | "ackTick">): void {
    this.seq = (this.seq + 1) & 0xffff;
    const full = { ...ev, sequence: this.seq, ackTick: this.ackTick };
    this.sendReliablePacket(encodeContainerTx(full));
    this.sendRelayFallback("container", full);
  }

  public broadcastZoneDelta(payload: unknown, targetPeerId?: number): void {
    this.seq = (this.seq + 1) & 0xffff;
    this.sendReliablePacket(
      encodeReliableJson(OPCODE.EVENT_ZONE_DELTA, this.seq, this.ackTick, payload),
      targetPeerId
    );
    this.sendRelayFallback("zone", payload, targetPeerId);
  }

  public broadcastBossAndPower(payload: unknown): void {
    this.seq = (this.seq + 1) & 0xffff;
    this.sendReliablePacket(
      encodeReliableJson(OPCODE.EVENT_BOSS_AND_POWER, this.seq, this.ackTick, payload)
    );
    this.sendRelayFallback("boss", payload);
  }

  private closePeer(peerId: number): void {
    const link = this.peers.get(peerId);
    if (!link) return;
    link.unreliable?.close();
    link.reliable?.close();
    link.pc.close();
    this.peers.delete(peerId);
  }

  public disconnect(): void {
    for (const pid of [...this.peers.keys()]) {
      this.closePeer(pid);
    }
    if (this.clientToHost) {
      this.clientToHost.unreliable?.close();
      this.clientToHost.reliable?.close();
      this.clientToHost.pc.close();
      this.clientToHost = null;
    }
    this.signaling?.close();
    this.signaling = null;
    this.onlinePlayers = [];
    this.peerNames.clear();
  }
}
