// Godot-compatible WebSocket signaling client (matches valheim-web-open-world-rpg-godot/server/signaling-server.js)

export const DEFAULT_SIGNALING_URL = "wss://valheim.298787.xyz";
export const DEFAULT_ROOM_CODE = "MIDGARD";

export interface RoomPlayerInfo {
  peerId: number;
  name: string;
  isHost: boolean;
  pvp?: boolean;
  zone?: { x: number; y: number };
}

export interface ChatMessage {
  fromPeerId: number;
  senderName: string;
  text: string;
  timestamp: number;
  timeStr?: string;
  system?: boolean;
}

export type SignalingMessage =
  | { type: "hosted"; room: string; roomId: string; id: number; iceServers?: RTCIceServer[] }
  | { type: "joined"; room: string; roomId: string; id: number; host_id?: number; iceServers?: RTCIceServer[] }
  | { type: "peer_joined"; id: number; name?: string }
  | { type: "peer_left"; id: number; name?: string }
  | { type: "offer"; from: number; sdp: string }
  | { type: "answer"; from: number; sdp: string }
  | { type: "candidate"; from: number; media: string; index: number; name: string }
  | { type: "host_disconnected"; room: string; roomId?: string }
  | { type: "pong" }
  | { type: "error"; message: string };

const STORAGE_WS_KEY = "valheim_signaling_url";

export function normalizeSignalingUrl(raw: string): string {
  let trimmed = raw.trim();
  while (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    if (trimmed.length < 2) break;
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed) return "";
  if (trimmed.includes("?ws=") || trimmed.includes("&ws=")) {
    try {
      const u = new URL(trimmed);
      const extracted = u.searchParams.get("ws");
      if (extracted) return normalizeSignalingUrl(extracted);
    } catch {
      // fall through
    }
  }
  while (trimmed.endsWith("/")) trimmed = trimmed.slice(0, -1);
  if (trimmed.toLowerCase().endsWith("/health")) {
    trimmed = trimmed.slice(0, -7);
    while (trimmed.endsWith("/")) trimmed = trimmed.slice(0, -1);
  }
  if (!trimmed) return "";
  if (trimmed.startsWith("https://")) return "wss://" + trimmed.slice(8);
  if (trimmed.startsWith("http://")) return "ws://" + trimmed.slice(7);
  if (trimmed.startsWith("wss://") || trimmed.startsWith("ws://")) return trimmed;
  if (
    trimmed.startsWith("localhost") ||
    trimmed.startsWith("127.0.0.1") ||
    trimmed.startsWith("192.168.") ||
    trimmed.startsWith("10.")
  ) {
    return "ws://" + trimmed;
  }
  return "wss://" + trimmed;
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
  return DEFAULT_SIGNALING_URL;
}

export class SignalingClient {
  private ws: WebSocket | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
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
    this.keepaliveTimer = setInterval(() => {
      this.send({ type: "ping" });
    }, 25000);
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer !== null) {
      clearInterval(this.keepaliveTimer);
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
