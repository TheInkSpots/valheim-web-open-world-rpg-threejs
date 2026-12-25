// Node.js 22+ WebRTC Star-Topology Signaling Server — 100% protocol-identical to Godot server/signaling-server.js
import { WebSocketServer, WebSocket } from "ws";
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export interface Peer {
  peerId: number; // 1 = Host, 2..10 = Guests (matches Godot WebRTCMultiplayerPeer)
  name: string;
  ws: WebSocket;
  isAlive: boolean;
}

export interface Room {
  roomId: string;
  code: string;
  createdAt: string;
  maxPlayers: number;
  peers: Map<number, Peer>;
}

export interface TurnIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const DEFAULT_ROOM_CODE = "MIDGARD";
const DEFAULT_ICE_SERVERS: TurnIceServer[] = [
  {
    urls: [
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
      "stun:stun.cloudflare.com:3478",
    ],
  },
];

export function normalizeRoomCode(raw: unknown): string {
  const cleaned = String(raw || DEFAULT_ROOM_CODE)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 24);
  return cleaned || DEFAULT_ROOM_CODE;
}

export function allocatePeerId(room: Room): number | null {
  if (room.peers.size >= room.maxPlayers) return null;
  for (let id = 2; id <= 1000; id++) {
    if (!room.peers.has(id)) return id;
  }
  return null;
}

export interface SignalingServerHandle {
  httpServer: http.Server;
  wss: WebSocketServer;
  rooms: Map<string, Room>;
  port: number;
  close: () => Promise<void>;
}

export function startSignalingServer(
  port = Number(process.env.PORT || 8012),
  host = "127.0.0.1"
): Promise<SignalingServerHandle> {
  const rooms = new Map<string, Room>();

  const send = (ws: WebSocket, payload: Record<string, unknown>) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const findRoom = (codeOrId: string): Room | null => {
    const key = normalizeRoomCode(codeOrId);
    if (rooms.has(key)) return rooms.get(key)!;
    for (const room of rooms.values()) {
      if (room.roomId.toUpperCase() === key) return room;
    }
    return null;
  };

  const pruneDeadPeers = (room: Room) => {
    for (const [id, peer] of room.peers.entries()) {
      if (peer.ws.readyState !== WebSocket.OPEN) {
        room.peers.delete(id);
      }
    }
  };

  const httpServer = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Content-Type", "application/json; charset=utf-8");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/" || urlPath === "/health") {
      const roomList = Array.from(rooms.values()).map((r) => ({
        roomId: r.roomId,
        roomCode: r.code,
        players: r.peers.size,
        maxPlayers: r.maxPlayers,
        createdAt: r.createdAt,
      }));
      res.writeHead(200);
      res.end(
        JSON.stringify({
          status: "ok",
          service: "valheim-webrtc-signaling",
          activeRooms: rooms.size,
          rooms: roomList,
        })
      );
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: "Not found" }));
  });

  const wss = new WebSocketServer({ server: httpServer, maxPayload: 32 * 1024 });

  const heartbeatInterval = setInterval(() => {
    for (const room of rooms.values()) {
      for (const peer of room.peers.values()) {
        if (!peer.isAlive) {
          peer.ws.terminate();
          continue;
        }
        peer.isAlive = false;
        peer.ws.ping();
      }
    }
  }, 30000);
  heartbeatInterval.unref();

  wss.on("connection", (ws) => {
    let activeRoom: Room | null = null;
    let myPeerId = -1;
    let myName = "Viking";

    ws.on("pong", () => {
      if (activeRoom && myPeerId !== -1) {
        const p = activeRoom.peers.get(myPeerId);
        if (p) p.isAlive = true;
      }
    });

    const leaveCurrentRoom = () => {
      if (!activeRoom || myPeerId === -1) return;
      const room = activeRoom;
      const prevId = myPeerId;
      const prevName = myName;
      activeRoom = null;
      myPeerId = -1;

      const cur = room.peers.get(prevId);
      if (!cur || cur.ws !== ws) return;
      room.peers.delete(prevId);

      if (prevId === 1) {
        for (const peer of room.peers.values()) {
          send(peer.ws, { type: "host_disconnected", room: room.code, roomId: room.roomId });
          try {
            peer.ws.close();
          } catch {
            // ignore
          }
        }
        rooms.delete(room.code);
      } else {
        const hostPeer = room.peers.get(1);
        if (hostPeer) {
          send(hostPeer.ws, { type: "peer_left", id: prevId, name: prevName });
        }
        if (room.peers.size === 0) {
          rooms.delete(room.code);
        }
      }
    };

    const hostRoom = (code: string, rawName: unknown) => {
      leaveCurrentRoom();
      const existing = rooms.get(code);
      if (existing) {
        pruneDeadPeers(existing);
        if (existing.peers.has(1)) {
          send(ws, {
            type: "error",
            message: `Room '${code}' already has an active host (roomId=${existing.roomId}).`,
          });
          return;
        }
        rooms.delete(code);
      }
      const roomId = `RM-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
      const name = String(rawName || "Host").replace(/[\r\n]+/g, " ").trim().slice(0, 24) || "Host";
      const room: Room = {
        roomId,
        code,
        createdAt: new Date().toISOString(),
        maxPlayers: 10,
        peers: new Map([[1, { peerId: 1, name, ws, isAlive: true }]]),
      };
      rooms.set(code, room);
      activeRoom = room;
      myPeerId = 1;
      myName = name;

      send(ws, {
        type: "hosted",
        room: code,
        roomId,
        id: 1,
        iceServers: DEFAULT_ICE_SERVERS,
      });
    };

    const joinRoom = (codeOrId: string, rawName: unknown) => {
      leaveCurrentRoom();
      const name = String(rawName || "Viking").replace(/[\r\n]+/g, " ").trim().slice(0, 24) || "Viking";
      const room = findRoom(codeOrId);
      if (!room) {
        send(ws, { type: "error", message: `Room '${codeOrId}' not found.` });
        return;
      }
      pruneDeadPeers(room);
      const hostPeer = room.peers.get(1);
      if (!hostPeer) {
        rooms.delete(room.code);
        send(ws, { type: "error", message: `Host for room '${room.code}' is no longer online.` });
        return;
      }
      const assignedId = allocatePeerId(room);
      if (assignedId === null) {
        send(ws, { type: "error", message: `Room '${room.code}' is full (${room.maxPlayers}/${room.maxPlayers}).` });
        return;
      }

      myPeerId = assignedId;
      myName = name;
      activeRoom = room;
      room.peers.set(assignedId, { peerId: assignedId, name, ws, isAlive: true });

      send(ws, {
        type: "joined",
        room: room.code,
        roomId: room.roomId,
        id: assignedId,
        host_id: 1,
        iceServers: DEFAULT_ICE_SERVERS,
      });
      send(hostPeer.ws, { type: "peer_joined", id: assignedId, name });
    };

    ws.on("message", (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      switch (msg.type) {
        case "ping":
          if (activeRoom && myPeerId !== -1) {
            const p = activeRoom.peers.get(myPeerId);
            if (p) p.isAlive = true;
          }
          send(ws, { type: "pong" });
          return;

        case "host":
          hostRoom(normalizeRoomCode(msg.room), msg.name);
          return;

        case "join":
          joinRoom(normalizeRoomCode(msg.room), msg.name);
          return;

        case "join_or_host": {
          const code = normalizeRoomCode(msg.room);
          const existing = findRoom(code);
          if (existing) pruneDeadPeers(existing);
          if (!existing || !existing.peers.has(1)) {
            hostRoom(code, msg.name);
          } else {
            joinRoom(existing.code, msg.name);
          }
          return;
        }

        case "p2p_connected":
          return;

        case "offer":
        case "answer":
        case "candidate": {
          if (!activeRoom) return;
          const targetPeer = activeRoom.peers.get(Number(msg.to));
          if (targetPeer) {
            send(targetPeer.ws, { ...msg, from: myPeerId });
          }
          return;
        }
      }
    });

    ws.on("close", leaveCurrentRoom);
  });

  return new Promise((resolve) => {
    httpServer.listen(port, host, () => {
      const addr = httpServer.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        httpServer,
        wss,
        rooms,
        port: boundPort,
        close: async () => {
          clearInterval(heartbeatInterval);
          for (const client of wss.clients) {
            client.terminate();
          }
          await new Promise<void>((res) => wss.close(() => res()));
          await new Promise<void>((res) => httpServer.close(() => res()));
        },
      });
    });
  });
}

const isEntry =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isEntry) {
  const port = Number(process.env.PORT || 8012);
  const host = process.env.HOST || "0.0.0.0";
  startSignalingServer(port, host).then((handle) => {
    console.log(`[Signaling] Valheim WebRTC Signaling Server listening on ws://${host}:${handle.port}`);
  });
}
