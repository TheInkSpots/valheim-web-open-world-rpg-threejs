// Lightweight WebSocket signaling client (WebRTC.md §2)

export interface RoomPlayerInfo {
  peerId: number;
  name: string;
  isHost: boolean;
}

export interface ChatMessage {
  fromPeerId: number;
  senderName: string;
  text: string;
  timestamp: number;
  system?: boolean;
}

export interface RelayedPlayerState {
  pos: { x: number; y: number; z: number };
  yawRad: number;
  hp: number;
  flags: number;
  animState: number;
}

export type SignalingMessage =
  | {
      type: "ROOM_CREATED";
      roomCode: string;
      peerId: number;
      hostId: number;
      worldSeed: string;
      iceServers: RTCIceServer[];
    }
  | {
      type: "ROOM_JOINED";
      roomCode: string;
      peerId: number;
      hostId: number;
      worldSeed: string;
      iceServers: RTCIceServer[];
    }
  | { type: "ROOM_PLAYERS"; hostId: number; players: RoomPlayerInfo[] }
  | { type: "PEER_JOINED"; peerId: number; playerName: string }
  | { type: "PEER_LEFT"; peerId: number; playerName?: string; reason: string }
  | { type: "CHAT_MSG"; fromPeerId: number; senderName: string; text: string; timestamp: number }
  | { type: "RELAY_STATE"; fromPeerId: number; state: RelayedPlayerState }
  | { type: "RELAY_EVENT"; fromPeerId: number; eventType: string; payload: unknown }
  | { type: "SIGNAL_OFFER"; fromPeerId: number; targetPeerId: number; sdp: RTCSessionDescriptionInit }
  | { type: "SIGNAL_ANSWER"; fromPeerId: number; targetPeerId: number; sdp: RTCSessionDescriptionInit }
  | { type: "SIGNAL_ICE"; fromPeerId: number; targetPeerId: number; candidate: RTCIceCandidateInit }
  | { type: "HOST_MIGRATE"; newHostPeerId: number; peerIds: number[] }
  | { type: "PONG" }
  | { type: "ERROR"; code: string };

const STORAGE_WS_KEY = "valheim_signaling_url";

export function normalizeSignalingUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("https://")) return "wss://" + trimmed.slice("https://".length);
  if (trimmed.startsWith("http://")) return "ws://" + trimmed.slice("http://".length);
  if (!trimmed.startsWith("ws://") && !trimmed.startsWith("wss://")) {
    return `wss://${trimmed}`;
  }
  return trimmed;
}

export function saveSignalingUrl(url: string): void {
  if (typeof localStorage !== "undefined" && url) {
    localStorage.setItem(STORAGE_WS_KEY, normalizeSignalingUrl(url));
  }
}

export function defaultSignalingUrl(): string {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const qp = params.get("ws");
    if (qp) return normalizeSignalingUrl(qp);
    const saved = localStorage.getItem(STORAGE_WS_KEY);
    if (saved) return normalizeSignalingUrl(saved);
  }
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SIGNALING_URL;
  if (envUrl) return normalizeSignalingUrl(envUrl);
  if (typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}/ws`;
  }
  return "ws://127.0.0.1:8080";
}

export class SignalingClient {
  private ws: WebSocket | null = null;
  private keepaliveTimer: number | null = null;
  public onMessage: ((msg: SignalingMessage) => void) | null = null;
  public onClose: (() => void) | null = null;

  public async connect(url = defaultSignalingUrl()): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;

      const onOpen = () => {
        cleanup();
        this.startKeepalive();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error(`Unable to connect to signaling server at ${url}`));
      };
      const cleanup = () => {
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onError);
      };
      ws.addEventListener("open", onOpen);
      ws.addEventListener("error", onError);

      ws.addEventListener("message", (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as SignalingMessage;
          this.onMessage?.(parsed);
        } catch {
          // Ignore malformed JSON frames
        }
      });

      ws.addEventListener("close", () => {
        this.stopKeepalive();
        this.onClose?.();
      });
    });
  }

  public send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private startKeepalive(): void {
    this.stopKeepalive();
    if (typeof window !== "undefined") {
      this.keepaliveTimer = window.setInterval(() => {
        this.send({ type: "PING" });
      }, 25000);
    }
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer !== null && typeof window !== "undefined") {
      window.clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  public close(): void {
    this.stopKeepalive();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
