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

  it("runs Godot-compatible signaling room lifecycle, 10-peer limit, SDP/ICE relay, and host disconnect", async () => {
    const srv = await startSignalingServer(0, "127.0.0.1");
    const url = `ws://127.0.0.1:${srv.port}`;

    const hostWs = new WebSocket(url);
    await new Promise<void>((r) => hostWs.once("open", r));
    hostWs.send(JSON.stringify({ type: "host", room: "ODIN99", name: "Ragnar" }));
    const created = await waitForType(hostWs, "hosted");
    expect(created.type).toBe("hosted");
    expect(created.id).toBe(1);
    const roomCode = String(created.room);

    const peer2Ws = new WebSocket(url);
    await new Promise<void>((r) => peer2Ws.once("open", r));
    const hostPeerJoinedP = waitForType(hostWs, "peer_joined");
    peer2Ws.send(JSON.stringify({ type: "join", room: roomCode, name: "Freya" }));
    const joined2 = await waitForType(peer2Ws, "joined");
    expect(joined2.type).toBe("joined");
    expect(joined2.id).toBe(2);
    expect(joined2.host_id).toBe(1);
    const hostNotif = await hostPeerJoinedP;
    expect(hostNotif.type).toBe("peer_joined");
    expect(hostNotif.id).toBe(2);
    expect(hostNotif.name).toBe("Freya");

    // Relay offer host -> peer2 & candidate peer2 -> host
    const offerWait = waitForType(peer2Ws, "offer");
    hostWs.send(JSON.stringify({ type: "offer", to: 2, sdp: "v=0 dummy" }));
    const offer = await offerWait;
    expect(offer.type).toBe("offer");
    expect(offer.from).toBe(1);

    const iceWait = waitForType(hostWs, "candidate");
    peer2Ws.send(JSON.stringify({ type: "candidate", to: 1, media: "0", index: 0, name: "candidate:1" }));
    const ice = await iceWait;
    expect(ice.type).toBe("candidate");
    expect(ice.from).toBe(2);

    // Fill remaining 8 slots (total 10), verify 11th gets error
    const extraClients: WebSocket[] = [];
    for (let i = 3; i <= 10; i++) {
      const c = new WebSocket(url);
      await new Promise<void>((r) => c.once("open", r));
      c.send(JSON.stringify({ type: "join", room: roomCode, name: `Viking${i}` }));
      const m = await waitForType(c, "joined");
      expect(m.id).toBe(i);
      extraClients.push(c);
    }
    const overflow = new WebSocket(url);
    await new Promise<void>((r) => overflow.once("open", r));
    overflow.send(JSON.stringify({ type: "join", room: roomCode, name: "Overflow" }));
    const fullMsg = await nextMsg(overflow);
    expect(fullMsg.type).toBe("error");
    expect(String(fullMsg.message)).toContain("full");
    overflow.close();

    // Host disconnects -> peer2 receives host_disconnected
    const discWait = waitForType(peer2Ws, "host_disconnected");
    hostWs.close();
    const disc = await discWait;
    expect(disc.type).toBe("host_disconnected");

    peer2Ws.close();
    for (const c of extraClients) c.close();
    await srv.close();
  });
});
