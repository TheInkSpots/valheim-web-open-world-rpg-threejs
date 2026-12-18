import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  MAX_MTU_BYTES,
  PLAYER_FLAG,
  decodeBuildMutate,
  decodeCombatHit,
  decodeContainerTx,
  decodeOreCarve,
  decodePlayerInput,
  decodeWorldSnapshot,
  encodeBuildMutate,
  encodeCombatHit,
  encodeContainerTx,
  encodeOreCarve,
  encodePlayerInput,
  encodeWorldSnapshots,
} from "../src/net/PacketCodec";
import { startSignalingServer } from "../server/signalingServer";

function nextMsg(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    ws.once("message", (raw) => resolve(JSON.parse(raw.toString())));
  });
}

function waitForType(ws: WebSocket, type: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const onMsg = (raw: Buffer | ArrayBuffer | Buffer[]) => {
      const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (parsed.type === type) {
        ws.off("message", onMsg);
        resolve(parsed);
      }
    };
    ws.on("message", onMsg);
  });
}

describe("WebRTC Binary ArrayBuffer Codec & Node.js Signaling Server", () => {
  it("encodes 0x01 in 27 bytes and splits 0x02 snapshots strictly under 1200 bytes MTU", () => {
    const pkt = encodePlayerInput(
      42,
      19,
      { x: 123.5, y: 12.25, z: -456.75 },
      { x: 3.5, y: -1.2, z: 2.8 },
      Math.PI * 1.25,
      PLAYER_FLAG.SPRINT | PLAYER_FLAG.PVP,
      1
    );
    expect(pkt.byteLength).toBe(27);
    const decoded = decodePlayerInput(pkt);
    expect(decoded.sequence).toBe(42);
    expect(decoded.ackTick).toBe(19);
    expect(decoded.pos.x).toBeCloseTo(123.5, 3);
    expect(decoded.vel.x).toBeCloseTo(3.5, 1);
    expect(decoded.yawRad).toBeCloseTo(Math.PI * 1.25, 3);
    expect(decoded.flags).toBe(PLAYER_FLAG.SPRINT | PLAYER_FLAG.PVP);

    // 9 remote players + 60 dynamic entities -> must split into multiple < 1200B packets
    const players = Array.from({ length: 9 }, (_, i) => ({
      peerId: i + 1,
      posX: i * 5,
      posY: 8,
      posZ: 0,
      velX: 1,
      velY: 0,
      velZ: -1,
      yawRad: 1.1,
      hp: 100,
      flags: 0,
      animState: 1,
      equippedId: 53,
    }));
    const entities = Array.from({ length: 60 }, (_, i) => ({
      netId: 1000 + i,
      typeId: 1,
      posX: i * 2,
      posY: 8,
      posZ: 5,
      yawRad: 0.5,
      hp: 40,
      state: 2,
    }));
    const { packets } = encodeWorldSnapshots(10, 5, 1234.5, players, entities, 0);
    expect(packets.length).toBeGreaterThanOrEqual(2);
    let totalEntities = 0;
    for (const p of packets) {
      expect(p.byteLength).toBeLessThan(MAX_MTU_BYTES);
      const dec = decodeWorldSnapshot(p);
      expect(dec.players.length).toBe(9);
      totalEntities += dec.entities.length;
    }
    expect(totalEntities).toBe(60);
  });

  it("round-trips reliable event packets 0x10, 0x11, 0x12, 0x14", () => {
    const hit = decodeCombatHit(
      encodeCombatHit({
        sequence: 7,
        ackTick: 3,
        attackerId: 0,
        targetId: 5001,
        damageType: 1,
        amount: 78,
        stagger: 1,
        hitOffsetX: 0.35,
        hitOffsetY: 1.2,
        hitOffsetZ: -0.4,
      })
    );
    expect(hit.amount).toBe(78);
    expect(hit.stagger).toBe(1);
    expect(hit.hitOffsetZ).toBeCloseTo(-0.4, 2);

    const build = decodeBuildMutate(
      encodeBuildMutate({
        sequence: 8,
        ackTick: 4,
        action: 0,
        zdoId: 100042,
        pieceTypeId: 4,
        posX: 12,
        posY: 8.5,
        posZ: -4,
        rotStep: 4,
        stability: 88,
      })
    );
    expect(build.zdoId).toBe(100042);
    expect(build.stability).toBe(88);

    const tx = decodeContainerTx(
      encodeContainerTx({
        sequence: 9,
        ackTick: 4,
        chestZdoId: 2001,
        revision: 3,
        slotIndex: 5,
        itemId: 9,
        stackDelta: -4,
      })
    );
    expect(tx.revision).toBe(3);
    expect(tx.stackDelta).toBe(-4);

    const carve = decodeOreCarve(
      encodeOreCarve({
        sequence: 10,
        ackTick: 4,
        zdoId: 3001,
        vx: -2,
        vy: 1,
        vz: 3,
        radiusCm: 100,
      })
    );
    expect(carve.zdoId).toBe(3001);
    expect(carve.radiusCm).toBe(100);
  });

  it("runs signaling room lifecycle, 10-peer limit, SDP/ICE relay, and HOST_MIGRATE", async () => {
    const srv = await startSignalingServer(0, "127.0.0.1");
    const url = `ws://127.0.0.1:${srv.port}`;

    const hostWs = new WebSocket(url);
    await new Promise<void>((r) => hostWs.once("open", r));
    hostWs.send(JSON.stringify({ type: "CREATE_ROOM", worldSeed: "ODIN99", playerName: "Ragnar", maxPlayers: 10 }));
    const created = await waitForType(hostWs, "ROOM_CREATED");
    expect(created.type).toBe("ROOM_CREATED");
    const roomCode = String(created.roomCode);

    const peer1Ws = new WebSocket(url);
    await new Promise<void>((r) => peer1Ws.once("open", r));
    const hostPeerJoinedP = waitForType(hostWs, "PEER_JOINED");
    const hostRosterP = waitForType(hostWs, "ROOM_PLAYERS");
    peer1Ws.send(JSON.stringify({ type: "JOIN_ROOM", roomCode, playerName: "Freya" }));
    const joined1 = await waitForType(peer1Ws, "ROOM_JOINED");
    expect(joined1.type).toBe("ROOM_JOINED");
    expect(joined1.peerId).toBe(1);
    const hostNotif = await hostPeerJoinedP;
    expect(hostNotif.type).toBe("PEER_JOINED");
    expect(hostNotif.peerId).toBe(1);
    expect(hostNotif.playerName).toBe("Freya");
    const roster = await hostRosterP;
    expect(Array.isArray(roster.players)).toBe(true);
    expect((roster.players as unknown[]).length).toBe(2);

    // Chat broadcast to all peers in room
    const chatOnHost = waitForType(hostWs, "CHAT_MSG");
    const chatOnPeer = waitForType(peer1Ws, "CHAT_MSG");
    peer1Ws.send(JSON.stringify({ type: "CHAT_MSG", text: "Skol!" }));
    const cHost = await chatOnHost;
    const cPeer = await chatOnPeer;
    expect(cHost.senderName).toBe("Freya");
    expect(cHost.text).toBe("Skol!");
    expect(cPeer.text).toBe("Skol!");

    // WSS fallback state relay peer1 -> host
    const relayOnHost = waitForType(hostWs, "RELAY_STATE");
    peer1Ws.send(JSON.stringify({ type: "RELAY_STATE", state: { pos: { x: 3, y: 8, z: 4 }, yawRad: 1, hp: 25, flags: 0, animState: 0 } }));
    const relayed = await relayOnHost;
    expect(relayed.fromPeerId).toBe(1);

    // Relay offer host -> peer1
    const offerWait = waitForType(peer1Ws, "SIGNAL_OFFER");
    hostWs.send(JSON.stringify({ type: "SIGNAL_OFFER", targetPeerId: 1, sdp: { type: "offer", sdp: "dummy" } }));
    const offer = await offerWait;
    expect(offer.type).toBe("SIGNAL_OFFER");
    expect(offer.fromPeerId).toBe(0);

    // Fill remaining 8 slots (total 10), verify 11th gets ROOM_FULL
    const extraClients: WebSocket[] = [];
    for (let i = 2; i < 10; i++) {
      const c = new WebSocket(url);
      await new Promise<void>((r) => c.once("open", r));
      c.send(JSON.stringify({ type: "JOIN_ROOM", roomCode }));
      const m = await waitForType(c, "ROOM_JOINED");
      expect(m.peerId).toBe(i);
      extraClients.push(c);
    }
    const overflow = new WebSocket(url);
    await new Promise<void>((r) => overflow.once("open", r));
    overflow.send(JSON.stringify({ type: "JOIN_ROOM", roomCode }));
    const fullMsg = await nextMsg(overflow);
    expect(fullMsg.type).toBe("ERROR");
    expect(fullMsg.code).toBe("ROOM_FULL");
    overflow.close();

    // Host disconnects -> Peer 1 elected new host via HOST_MIGRATE
    const migrateWait = waitForType(peer1Ws, "HOST_MIGRATE");
    hostWs.close();
    const migrate = await migrateWait;
    expect(migrate.type).toBe("HOST_MIGRATE");
    expect(migrate.newHostPeerId).toBe(1);

    peer1Ws.close();
    for (const c of extraClients) c.close();
    await srv.close();
  });
});
