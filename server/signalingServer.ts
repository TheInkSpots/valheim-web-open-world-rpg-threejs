// Node.js 22+ WebRTC Star-Topology Signaling Server (WebRTC.md §2)
import { WebSocketServer, WebSocket } from "ws";
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export interface Peer {
  peerId: number; // 0 = Host (initially), 1..9 = Clients (lowest peerId becomes host on migration)
  name: string;
  ws: WebSocket;
  isAlive: boolean;
}

export interface Room {
  code: string;
  worldSeed: string;
  passwordHash?: string;
  maxPlayers: number;
  hostId: number;
  peers: Map<number, Peer>;
}

export interface TurnIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export function generateTurnCredentials(secret: string, username: string): TurnIceServer {
  const ttl = Math.floor(Date.now() / 1000) + 43200; // 12h
  const turnUser = `${ttl}:${username}`;
  const credential = crypto.createHmac("sha1", secret).update(turnUser).digest("base64");
  return {
    urls: ["turn:turn.valheimweb.gg:3478"],
    username: turnUser,
    credential,
  };
}

export function allocatePeerId(room: Room): number | null {
  for (let id = 1; id < room.maxPlayers; id++) {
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
  port = Number(process.env.PORT || 8080),
  host = "127.0.0.1"
): Promise<SignalingServerHandle> {
  const rooms = new Map<string, Room>();
  const turnSecret = process.env.TURN_SECRET || "valheim-web-dev-turn-secret";

  const httpServer = http.createServer((req, res) => {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(JSON.stringify({ ok: true, service: "valheim-signaling", rooms: rooms.size }));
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

  const buildIceServers = (username: string): TurnIceServer[] => {
    const servers: TurnIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
    if (process.env.TURN_SECRET) {
      servers.push(generateTurnCredentials(turnSecret, username));
    }
    return servers;
  };

  const broadcastRoomPlayers = (room: Room) => {
    const players = [...room.peers.values()].map((p) => ({
      peerId: p.peerId,
      name: p.name,
      isHost: p.peerId === room.hostId,
    }));
    const payload = JSON.stringify({
      type: "ROOM_PLAYERS",
      hostId: room.hostId,
      players,
    });
    for (const peer of room.peers.values()) {
      if (peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(payload);
      }
    }
  };

  wss.on("connection", (ws) => {
    let activeRoom: Room | null = null;
    let myPeerId = -1;

    ws.on("pong", () => {
      if (activeRoom && myPeerId !== -1) {
        const p = activeRoom.peers.get(myPeerId);
        if (p) p.isAlive = true;
      }
    });

    ws.on("message", (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        ws.send(JSON.stringify({ type: "ERROR", code: "INVALID_JSON" }));
        return;
      }

      if (msg.type === "PING") {
        if (activeRoom && myPeerId !== -1) {
          const p = activeRoom.peers.get(myPeerId);
          if (p) p.isAlive = true;
        }
        ws.send(JSON.stringify({ type: "PONG" }));
        return;
      }

      if (msg.type === "CREATE_ROOM") {
        let code = crypto.randomBytes(3).toString("hex").toUpperCase();
        while (rooms.has(code)) {
          code = crypto.randomBytes(3).toString("hex").toUpperCase();
        }
        const maxPlayers = Math.max(2, Math.min(10, Number(msg.maxPlayers || 10)));
        const worldSeed = String(msg.worldSeed || "VALHEIM").slice(0, 64);
        const name = String(msg.playerName || "Viking Host").slice(0, 32);
        const passwordHash =
          typeof msg.passwordHash === "string" ? msg.passwordHash : undefined;

        myPeerId = 0;
        activeRoom = {
          code,
          worldSeed,
          passwordHash,
          maxPlayers,
          hostId: 0,
          peers: new Map([[0, { peerId: 0, name, ws, isAlive: true }]]),
        };
        rooms.set(code, activeRoom);

        ws.send(
          JSON.stringify({
            type: "ROOM_CREATED",
            roomCode: code,
            peerId: 0,
            hostId: 0,
            worldSeed,
            iceServers: buildIceServers(`host-${code}`),
          })
        );
        broadcastRoomPlayers(activeRoom);
        return;
      }

      if (msg.type === "JOIN_ROOM") {
        const roomCode = String(msg.roomCode || "").trim().toUpperCase();
        const room = rooms.get(roomCode);
        if (!room) {
          ws.send(JSON.stringify({ type: "ERROR", code: "NOT_FOUND" }));
          return;
        }
        if (room.passwordHash && room.passwordHash !== msg.passwordHash) {
          ws.send(JSON.stringify({ type: "ERROR", code: "BAD_PASSWORD" }));
          return;
        }
        const assignedId = allocatePeerId(room);
        if (assignedId === null) {
          ws.send(JSON.stringify({ type: "ERROR", code: "ROOM_FULL" }));
          return;
        }

        const name = String(msg.playerName || `Viking ${assignedId}`).slice(0, 32);
        myPeerId = assignedId;
        activeRoom = room;
        room.peers.set(assignedId, { peerId: assignedId, name, ws, isAlive: true });

        ws.send(
          JSON.stringify({
            type: "ROOM_JOINED",
            roomCode: room.code,
            peerId: assignedId,
            hostId: room.hostId,
            worldSeed: room.worldSeed,
            iceServers: buildIceServers(`p${assignedId}-${room.code}`),
          })
        );

        // Notify ALL existing peers that a player entered (Host initiates WebRTC offer)
        for (const peer of room.peers.values()) {
          if (peer.peerId !== assignedId && peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(
              JSON.stringify({
                type: "PEER_JOINED",
                peerId: assignedId,
                playerName: name,
              })
            );
          }
        }
        broadcastRoomPlayers(room);
        return;
      }

      if (
        activeRoom &&
        typeof msg.type === "string" &&
        ["SIGNAL_OFFER", "SIGNAL_ANSWER", "SIGNAL_ICE"].includes(msg.type)
      ) {
        const targetId = Number(msg.targetPeerId);
        const target = activeRoom.peers.get(targetId);
        if (target && target.ws.readyState === WebSocket.OPEN) {
          target.ws.send(
            JSON.stringify({
              ...msg,
              fromPeerId: myPeerId,
            })
          );
        }
        return;
      }

      // Chatroom broadcast to all peers in room
      if (activeRoom && msg.type === "CHAT_MSG") {
        const text = String(msg.text || "").trim().slice(0, 300);
        if (!text) return;
        const sender = activeRoom.peers.get(myPeerId);
        const payload = JSON.stringify({
          type: "CHAT_MSG",
          fromPeerId: myPeerId,
          senderName: sender?.name || `Viking ${myPeerId}`,
          text,
          timestamp: Date.now(),
        });
        for (const peer of activeRoom.peers.values()) {
          if (peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(payload);
          }
        }
        return;
      }

      // WSS fallback relay for player state & reliable events when strict NAT blocks WebRTC P2P
      if (activeRoom && (msg.type === "RELAY_STATE" || msg.type === "RELAY_EVENT")) {
        const targetId = msg.targetPeerId !== undefined ? Number(msg.targetPeerId) : null;
        const payload = JSON.stringify({
          ...msg,
          fromPeerId: myPeerId,
        });
        for (const peer of activeRoom.peers.values()) {
          if (peer.peerId === myPeerId) continue;
          if (targetId !== null && peer.peerId !== targetId) continue;
          if (peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(payload);
          }
        }
        return;
      }
    });

    ws.on("close", () => {
      if (!activeRoom || myPeerId === -1) return;
      const leavingName = activeRoom.peers.get(myPeerId)?.name || `Viking ${myPeerId}`;
      activeRoom.peers.delete(myPeerId);

      if (activeRoom.peers.size === 0) {
        rooms.delete(activeRoom.code);
        return;
      }

      if (myPeerId === activeRoom.hostId) {
        const nextHostId = Math.min(...activeRoom.peers.keys());
        activeRoom.hostId = nextHostId;
        for (const peer of activeRoom.peers.values()) {
          if (peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(
              JSON.stringify({
                type: "HOST_MIGRATE",
                newHostPeerId: nextHostId,
                peerIds: [...activeRoom.peers.keys()],
              })
            );
          }
        }
      } else {
        for (const peer of activeRoom.peers.values()) {
          if (peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(
              JSON.stringify({
                type: "PEER_LEFT",
                peerId: myPeerId,
                playerName: leavingName,
                reason: "DISCONNECTED",
              })
            );
          }
        }
      }
      broadcastRoomPlayers(activeRoom);
    });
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

// Run standalone when invoked directly (`pnpm run server`)
const isEntry =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isEntry) {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || "127.0.0.1";
  startSignalingServer(port, host).then((handle) => {
    console.log(`[Signaling] Listening on ws://${host}:${handle.port}`);
  });
}
