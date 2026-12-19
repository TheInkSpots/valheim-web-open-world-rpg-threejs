## 1. Network Topology & Connection Lifecycle
https://theinkspots.github.io/valheim-web-open-world-rpg-threejs/?ws=wss://kent-she-naturally-cardiac.trycloudflare.com

To support 10 players in the browser without dedicated game-server hosting costs, Valheim Web Edition uses a **Host-Authoritative Star Topology** over WebRTC.

* **Why Star over Full Mesh:** A 10-player full mesh requires 45 peer-to-peer connections (9 per client) and creates split-brain authority conflicts over AI, chests, and falling trees. A star topology limits the Host to **9 WebRTC connections** and every joining client to **1 connection**, keeping authority centralized and CPU overhead predictable.
* **Signaling Server Role:** The Node.js server **never processes gameplay packets**. It operates strictly as a lightweight WebSocket (WSS) matchmaker that manages room codes, relays WebRTC SDP/ICE handshakes, issues short-lived TURN credentials, and coordinates host migration if the Host disconnects.

### Connection Flow

1. **Room Creation:** The Host opens a WSS connection to Node.js and sends `CREATE_ROOM` with the World Seed and player name. The server generates a 6-character code (e.g., `ODIN74`) and returns ephemeral STUN/TURN credentials.
2. **Peer Join:** A joining client connects via WSS and sends `JOIN_ROOM` with the code. The server assigns a compact `peerId` (`1`–`9`, since Host is always `0`) and notifies the Host.
3. **WebRTC Handshake:** The Host creates an `RTCPeerConnection` and both `RTCDataChannel`s, generates an SDP Offer, and sends it through Node.js to the joining peer. Both sides exchange ICE candidates over WSS until direct UDP/SCTP transport is established.
4. **Handoff:** Once DataChannels open, all gameplay traffic flows peer-to-host. The WSS connection remains idle (30-second keepalive pings) solely to handle new joiners or host failover.

---

## 2. Node.js Signaling Server Architecture

### Stack & Runtime

* **Runtime:** Node.js 22+ (TypeScript) using **`ws`** (or `uWebSockets.js` for high concurrency) behind a TLS reverse proxy (Caddy/Nginx/Cloudflare).
* **TURN Integration:** Generates time-limited HMAC-SHA1 credentials (RFC 5389 / Coturn REST API) valid for 12 hours so players behind symmetric NATs or strict firewalls can connect reliably.
* **Memory Footprint:** Each room holds less than 2 KB of state in an in-memory `Map<string, Room>`, allowing a single 512 MB Node.js instance to coordinate thousands of concurrent 10-player worlds.

### Signaling Protocol (JSON over WSS)

| Message Type | Direction | Payload Fields | Purpose |
| --- | --- | --- | --- |
| `CREATE_ROOM` | Host → Server | `worldSeed`, `maxPlayers` (10), `passwordHash?` | Registers a new room and returns `roomCode` + ICE servers. |
| `JOIN_ROOM` | Client → Server | `roomCode`, `passwordHash?` | Validates capacity, assigns `peerId` (1–9), notifies Host. |
| `SIGNAL_OFFER` | Host → Client | `targetPeerId`, `sdp` | Relays WebRTC SDP offer from Host to joining peer. |
| `SIGNAL_ANSWER` | Client → Host | `targetPeerId`, `sdp` | Relays WebRTC SDP answer back to Host. |
| `SIGNAL_ICE` | Bidirectional | `targetPeerId`, `candidate` | Trickle ICE candidate exchange for NAT traversal. |
| `PEER_LEFT` | Server → Room | `peerId`, `reason` | Cleans up disconnected peer state on Host or triggers failover. |
| `HOST_MIGRATE` | Server → Room | `newHostPeerId` | Instructs remaining peers to re-handshake with the newly elected Host. |

### Core Server Implementation (TypeScript)

```typescript
import { WebSocketServer, WebSocket } from "ws";
import crypto from "crypto";

interface Peer {
  peerId: number; // 0 = Host, 1..9 = Clients
  ws: WebSocket;
  isAlive: boolean;
}

interface Room {
  code: string;
  worldSeed: string;
  hostId: number;
  peers: Map<number, Peer>;
}

const rooms = new Map<string, Room>();
const wss = new WebSocketServer({ port: 8080, maxPayload: 16 * 1024 });

function generateTurnCredentials(secret: string, username: string) {
  const ttl = Math.floor(Date.now() / 1000) + 43200; // 12h
  const turnUser = `${ttl}:${username}`;
  const credential = crypto
    .createHmac("sha1", secret)
    .update(turnUser)
    .digest("base64");
  return { urls: ["turn:turn.valheimweb.gg:3478"], username: turnUser, credential };
}

function allocatePeerId(room: Room): number | null {
  for (let id = 1; id < 10; id++) {
    if (!room.peers.has(id)) return id;
  }
  return null; // Room full (10/10)
}

wss.on("connection", (ws) => {
  let activeRoom: Room | null = null;
  let myPeerId = -1;

  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());

    if (msg.type === "CREATE_ROOM") {
      const code = crypto.randomBytes(3).toString("hex").toUpperCase();
      myPeerId = 0;
      activeRoom = {
        code,
        worldSeed: msg.worldSeed,
        hostId: 0,
        peers: new Map([[0, { peerId: 0, ws, isAlive: true }]]),
      };
      rooms.set(code, activeRoom);
      ws.send(JSON.stringify({
        type: "ROOM_CREATED",
        roomCode: code,
        peerId: 0,
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          generateTurnCredentials(process.env.TURN_SECRET!, `host-${code}`),
        ],
      }));
      return;
    }

    if (msg.type === "JOIN_ROOM") {
      const room = rooms.get(msg.roomCode?.toUpperCase());
      if (!room) return ws.send(JSON.stringify({ type: "ERROR", code: "NOT_FOUND" }));

      const assignedId = allocatePeerId(room);
      if (assignedId === null) return ws.send(JSON.stringify({ type: "ERROR", code: "ROOM_FULL" }));

      myPeerId = assignedId;
      activeRoom = room;
      room.peers.set(assignedId, { peerId: assignedId, ws, isAlive: true });

      ws.send(JSON.stringify({
        type: "ROOM_JOINED",
        peerId: assignedId,
        worldSeed: room.worldSeed,
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          generateTurnCredentials(process.env.TURN_SECRET!, `p${assignedId}-${room.code}`),
        ],
      }));

      // Prompt Host to initiate WebRTC Offer for the new peer
      room.peers.get(room.hostId)?.ws.send(
        JSON.stringify({ type: "PEER_JOINED", peerId: assignedId })
      );
      return;
    }

    // Relay SDP Offers, Answers, and ICE Candidates directly to targetPeerId
    if (
      activeRoom &&
      ["SIGNAL_OFFER", "SIGNAL_ANSWER", "SIGNAL_ICE"].includes(msg.type)
    ) {
      const target = activeRoom.peers.get(msg.targetPeerId);
      if (target && target.ws.readyState === WebSocket.OPEN) {
        target.ws.send(JSON.stringify({ ...msg, fromPeerId: myPeerId }));
      }
    }
  });

  ws.on("close", () => {
    if (!activeRoom || myPeerId === -1) return;
    activeRoom.peers.delete(myPeerId);

    if (activeRoom.peers.size === 0) {
      rooms.delete(activeRoom.code);
      return;
    }

    // Trigger Host Migration if the Host dropped
    if (myPeerId === activeRoom.hostId) {
      const nextHostId = Math.min(...activeRoom.peers.keys());
      activeRoom.hostId = nextHostId;
      for (const peer of activeRoom.peers.values()) {
        peer.ws.send(JSON.stringify({ type: "HOST_MIGRATE", newHostPeerId: nextHostId }));
      }
    } else {
      activeRoom.peers.get(activeRoom.hostId)?.ws.send(
        JSON.stringify({ type: "PEER_LEFT", peerId: myPeerId })
      );
    }
  });
});

```

---

## 3. WebRTC DataChannel Transport Strategy

Every Host-to-Peer connection opens **two distinct binary `RTCDataChannel`s** (`binaryType = "arraybuffer"`):

| Channel Name | Configuration | Tick / Trigger | Payload Types |
| --- | --- | --- | --- |
| **`state-unreliable`** | `ordered: false`, `maxRetransmits: 0` | 20 Hz fixed | Player movement inputs, world state snapshots (players, enemies, ships, falling logs). Drops stale packets instead of stalling on retransmits. |
| **`events-reliable`** | `ordered: true` | Event-driven | Combat hits/parries, building piece placement/collapse, chest transactions, boss summons, PvP toggle, chat, zone delta sync on join. |

* **MTU Discipline:** Keep every `state-unreliable` `ArrayBuffer` strictly **less than 1,200 bytes** to avoid SCTP/UDP packet fragmentation. If a player stands in a crowded zone with more than 35 active enemies, split the entity list across two consecutive snapshots using round-robin priority (closest entities update at 20 Hz, distant ones at 10 Hz).

---

## 4. Binary `ArrayBuffer` Packet Schema

All packets use **Little-Endian** byte ordering via `DataView`. Floating-point positions use `Float32` (4 bytes, sub-millimeter precision near origin and ~1 mm at the 10 km world edge), while velocities and angles are quantized into integers to halve bandwidth.

### Common Packet Header (5 Bytes)

| Byte Offset | Field | Type | Size | Description |
| --- | --- | --- | --- | --- |
| `0` | `opcode` | `Uint8` | 1 B | Packet type identifier (`0x01`–`0xFF`). |
| `1..2` | `sequence` | `Uint16` | 2 B | Wrapping packet counter (0–65535); clients drop out-of-order unreliable packets. |
| `3..4` | `ackTick` | `Uint16` | 2 B | Last received simulation tick from the remote side (used for RTT & reconciliation). |

---

### Packet `0x01`: `C2H_PLAYER_INPUT` (Unreliable — 27 Bytes)

Sent by each client to the Host at 20 Hz. Contains the client's locally predicted transform (from Rapier's `KinematicCharacterController`) and action bitmask.

| Byte Offset | Field | Type | Size | Encoding / Notes |
| --- | --- | --- | --- | --- |
| `0..4` | *Header* | — | 5 B | `opcode = 0x01` |
| `5..16` | `posX, posY, posZ` | `3 × Float32` | 12 B | World position in meters. |
| `17..22` | `velX, velY, velZ` | `3 × Int16` | 6 B | Velocity in cm/s (`vel * 100`, range ±327.67 m/s). |
| `23..24` | `yaw` | `Uint16` | 2 B | Facing angle mapped `0..65535` → `0..2π`. |
| `25` | `flags` | `Uint8` | 1 B | Bitmask: `0:Sprint`, `1:Crouch`, `2:Block`, `3:Jump`, `4:Dodge`, `5:Swim`, `6:PvP`, `7:OnShip`. |
| `26` | `animState` | `Uint8` | 1 B | Enum ID (`0:Idle`, `1:Run`, `2:Swing1`, `3:BowDraw`, `4:Cast`, etc.). |

---

### Packet `0x02`: `H2C_WORLD_SNAPSHOT` (Unreliable — Variable, Max ~1,015 Bytes)

Broadcast by the Host at 20 Hz, tailored per client to include only entities inside that client's active **3×3 Zone Grid** (192m × 192m).

**Snapshot Prefix (11 Bytes):**

| Byte Offset | Field | Type | Size | Description |
| --- | --- | --- | --- | --- |
| `0..4` | *Header* | — | 5 B | `opcode = 0x02` |
| `5..8` | `worldTime` | `Float32` | 4 B | Synced server clock in seconds (drives day/night cycle & Gerstner wave phase). |
| `9` | `playerCount` | `Uint8` | 1 B | Number of remote players in this packet (`0..9`). |
| `10` | `entityCount` | `Uint8` | 1 B | Number of dynamic entities (enemies, ships, falling logs) (`0..35`). |

**Repeated `playerCount` Times — Player Record (26 Bytes each):**

| Rel. Offset | Field | Type | Size | Description |
| --- | --- | --- | --- | --- |
| `+0` | `peerId` | `Uint8` | 1 B | Player slot (`0..9`). |
| `+1..12` | `posX, posY, posZ` | `3 × Float32` | 12 B | Authoritative world position. |
| `+13..18` | `velX, velY, velZ` | `3 × Int16` | 6 B | Velocity in cm/s (for dead-reckoning interpolation). |
| `+19..20` | `yaw` | `Uint16` | 2 B | Quantized facing angle. |
| `+21..22` | `hp` | `Uint16` | 2 B | Current HP (for overhead co-op health bars). |
| `+23` | `flags` | `Uint8` | 1 B | Status & PvP bitmask. |
| `+24` | `animState` | `Uint8` | 1 B | Active animation enum. |
| `+25` | `equippedId` | `Uint8` | 1 B | Active weapon/tool mesh ID. |

**Repeated `entityCount` Times — Entity Record (22 Bytes each):**

| Rel. Offset | Field | Type | Size | Description |
| --- | --- | --- | --- | --- |
| `+0..3` | `netId` | `Uint32` | 4 B | Unique Zone Data Object (ZDO) entity ID. |
| `+4` | `typeId` | `Uint8` | 1 B | Prefab enum (e.g., `1:Greydwarf`, `2:Troll`, `40:Longship`, `90:FallingLog`). |
| `+5..16` | `posX, posY, posZ` | `3 × Float32` | 12 B | World position. |
| `+17..18` | `yaw` | `Uint16` | 2 B | Quantized heading (ships pack pitch/roll into `state` or a separate ship opcode). |
| `+19..20` | `hp` | `Uint16` | 2 B | Current entity HP. |
| `+21` | `state` | `Uint8` | 1 B | AI state / stagger flag / ship rudder+sail byte. |

---

### Reliable Event Packets (`events-reliable` Channel)

| Opcode | Packet Name | Size | Fields & Purpose |
| --- | --- | --- | --- |
| **`0x10`** | `EVENT_COMBAT_HIT` | 21 B | `attackerId (u32)`, `targetId (u32)`, `damageType (u8)`, `amount (u16)`, `stagger (u8)`, `hitPos (3×i16 cm offset)`. Host validates PvP flags, parry windows, and stamina before broadcasting. |
| **`0x11`** | `EVENT_BUILD_MUTATE` | 25 B | `action (u8: 0=Place, 1=Destroy, 2=Repair)`, `zdoId (u32)`, `pieceTypeId (u16)`, `pos (3×f32)`, `rotStep (u8: 0..15)`, `stability (u8: 0..100)`. |
| **`0x12`** | `EVENT_CONTAINER_TX` | 16 B | `chestZdoId (u32)`, `revision (u16)`, `slotIndex (u8)`, `itemId (u16)`, `stackDelta (i16)`. Uses optimistic `revision` locking so two players looting the same chest cannot duplicate items. |
| **`0x13`** | `EVENT_ZONE_DELTA` | Var. | Sent when a player enters a new 64m×64m zone; streams compressed binary deltas (chopped trees, terrain height edits, placed structures) for that zone. |

---

### Zero-Allocation Encoder / Decoder (TypeScript)

Reusing a single pre-allocated scratch `ArrayBuffer` prevents garbage collection spikes during the 60 FPS WebGPU render loop:

```typescript
const SCRATCH_BUFFER = new ArrayBuffer(1200);
const SCRATCH_VIEW = new DataView(SCRATCH_BUFFER);
const TWO_PI = Math.PI * 2;

export function encodePlayerInput(
  seq: number,
  ackTick: number,
  pos: { x: number; y: number; z: number },
  vel: { x: number; y: number; z: number },
  yawRad: number,
  flags: number,
  animState: number
): Uint8Array {
  SCRATCH_VIEW.setUint8(0, 0x01); // Opcode: C2H_PLAYER_INPUT
  SCRATCH_VIEW.setUint16(1, seq & 0xffff, true);
  SCRATCH_VIEW.setUint16(3, ackTick & 0xffff, true);

  SCRATCH_VIEW.setFloat32(5, pos.x, true);
  SCRATCH_VIEW.setFloat32(9, pos.y, true);
  SCRATCH_VIEW.setFloat32(13, pos.z, true);

  SCRATCH_VIEW.setInt16(17, Math.round(vel.x * 100), true);
  SCRATCH_VIEW.setInt16(19, Math.round(vel.y * 100), true);
  SCRATCH_VIEW.setInt16(21, Math.round(vel.z * 100), true);

  // Wrap yaw to [0, 2π) and quantize to Uint16
  const normYaw = ((yawRad % TWO_PI) + TWO_PI) % TWO_PI;
  SCRATCH_VIEW.setUint16(23, Math.round((normYaw / TWO_PI) * 65535), true);

  SCRATCH_VIEW.setUint8(25, flags);
  SCRATCH_VIEW.setUint8(26, animState);

  // Return a sliced view (27 bytes) for RTCDataChannel.send()
  return new Uint8Array(SCRATCH_BUFFER, 0, 27);
}

```

---

## 5. Bandwidth Budget (10-Player Stress Profile)

Assuming worst-case clustering where all **10 players** are in the same 3×3 zone fighting **15 active enemies** at a **20 Hz** snapshot rate:

* **Client Upload (Client → Host):**
* `27 bytes × 20 Hz` = **540 B/s** (~4.3 kbps raw; ~15 kbps with DTLS/SCTP/UDP headers).


* **Single Snapshot Size (Host → 1 Client):**
* `11 B (prefix) + (9 × 26 B players) + (15 × 22 B entities)` = **575 bytes** (well under the 1,200-byte MTU).


* **Host Total Upload (Host → 9 Clients):**
* `575 B × 20 Hz × 9 clients` = **103.5 KB/s (~0.83 Mbps)** raw payload.
* Including protocol headers and reliable combat/building events: **~1.0–1.2 Mbps total upload**, easily sustained by standard residential internet without throttling.



---

## 6. Host Migration & Persistence Safeguards

Because the Host runs inside a browser tab, closing the tab or losing Wi-Fi would terminate the session unless mitigated:

1. **Shadow World-Delta Replication:** Every 30 seconds, the Host streams a compact compressed binary checkpoint of modified ZDOs (buildings, chests, defeated bosses) over `events-reliable` to the **Backup Peer** (the lowest-numbered connected `peerId`, typically Peer `1`), which caches it in memory/OPFS.
2. **Failover Execution:** When the Host's WSS socket drops, the Node.js server broadcasts `HOST_MIGRATE { newHostPeerId: 1 }`. Peer `1` promotes its cached ZDO state to authoritative, spins up Rapier AI simulation for active zones, and sends WebRTC Offers to Peers `2`–`9`.
3. **Graceful Pause:** Clients freeze simulation and show a *"Migrating World Host..."* banner for ~1.5–2 seconds while new WebRTC DataChannels open, then resume seamlessly without losing progress.
