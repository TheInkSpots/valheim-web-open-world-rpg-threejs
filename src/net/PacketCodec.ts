// Zero-allocation DataView Little-Endian packet codec (WebRTC.md §4)

export const OPCODE = {
  C2H_PLAYER_INPUT: 0x01,
  H2C_WORLD_SNAPSHOT: 0x02,
  EVENT_COMBAT_HIT: 0x10,
  EVENT_BUILD_MUTATE: 0x11,
  EVENT_CONTAINER_TX: 0x12,
  EVENT_ZONE_DELTA: 0x13,
  EVENT_ORE_CARVE: 0x14,
  EVENT_BOSS_AND_POWER: 0x15,
  EVENT_SHADOW_CHECKPOINT: 0x16,
} as const;

export const PLAYER_FLAG = {
  SPRINT: 1 << 0,
  CROUCH: 1 << 1,
  BLOCK: 1 << 2,
  JUMP: 1 << 3,
  DODGE: 1 << 4,
  SWIM: 1 << 5,
  PVP: 1 << 6,
  ON_SHIP: 1 << 7,
} as const;

export enum AnimState {
  Idle = 0,
  Run = 1,
  Swing1 = 2,
  Swing2 = 3,
  Swing3 = 4,
  BowDraw = 5,
  Block = 6,
  Dodge = 7,
  Swim = 8,
  Cast = 9,
  Dead = 10,
}

export interface PlayerInputPacket {
  sequence: number;
  ackTick: number;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  yawRad: number;
  flags: number;
  animState: number;
}

export interface SnapshotPlayerRecord {
  peerId: number;
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  yawRad: number;
  hp: number;
  flags: number;
  animState: number;
  equippedId: number;
}

export interface SnapshotEntityRecord {
  netId: number;
  typeId: number;
  posX: number;
  posY: number;
  posZ: number;
  yawRad: number;
  hp: number;
  state: number;
}

export interface WorldSnapshotPacket {
  sequence: number;
  ackTick: number;
  worldTime: number;
  players: SnapshotPlayerRecord[];
  entities: SnapshotEntityRecord[];
}

export interface CombatHitEvent {
  sequence: number;
  ackTick: number;
  attackerId: number;
  targetId: number;
  damageType: number;
  amount: number;
  stagger: number;
  hitOffsetX: number;
  hitOffsetY: number;
  hitOffsetZ: number;
}

export interface BuildMutateEvent {
  sequence: number;
  ackTick: number;
  action: number; // 0=Place, 1=Destroy, 2=Repair
  zdoId: number;
  pieceTypeId: number;
  posX: number;
  posY: number;
  posZ: number;
  rotStep: number; // 0..15
  stability: number; // 0..100
}

export interface ContainerTxEvent {
  sequence: number;
  ackTick: number;
  chestZdoId: number;
  revision: number;
  slotIndex: number;
  itemId: number;
  stackDelta: number;
}

export interface OreCarveEvent {
  sequence: number;
  ackTick: number;
  zdoId: number;
  vx: number;
  vy: number;
  vz: number;
  radiusCm: number;
}

export const MAX_MTU_BYTES = 1200;
const TWO_PI = Math.PI * 2;
const SCRATCH_BUFFER = new ArrayBuffer(MAX_MTU_BYTES);
const SCRATCH_VIEW = new DataView(SCRATCH_BUFFER);
const SCRATCH_BYTES = new Uint8Array(SCRATCH_BUFFER);

function wrapAngleRad(rad: number): number {
  return ((rad % TWO_PI) + TWO_PI) % TWO_PI;
}

export function quantizeYaw(rad: number): number {
  return Math.round((wrapAngleRad(rad) / TWO_PI) * 65535);
}

export function dequantizeYaw(u16: number): number {
  return (u16 / 65535) * TWO_PI;
}

function clampI16(val: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(val)));
}

/** Opcode 0x01: C2H_PLAYER_INPUT (strictly 27 bytes) */
export function encodePlayerInput(
  seq: number,
  ackTick: number,
  pos: { x: number; y: number; z: number },
  vel: { x: number; y: number; z: number },
  yawRad: number,
  flags: number,
  animState: number
): Uint8Array<ArrayBuffer> {
  SCRATCH_VIEW.setUint8(0, OPCODE.C2H_PLAYER_INPUT);
  SCRATCH_VIEW.setUint16(1, seq & 0xffff, true);
  SCRATCH_VIEW.setUint16(3, ackTick & 0xffff, true);

  SCRATCH_VIEW.setFloat32(5, pos.x, true);
  SCRATCH_VIEW.setFloat32(9, pos.y, true);
  SCRATCH_VIEW.setFloat32(13, pos.z, true);

  SCRATCH_VIEW.setInt16(17, clampI16(vel.x * 100), true);
  SCRATCH_VIEW.setInt16(19, clampI16(vel.y * 100), true);
  SCRATCH_VIEW.setInt16(21, clampI16(vel.z * 100), true);

  SCRATCH_VIEW.setUint16(23, quantizeYaw(yawRad), true);
  SCRATCH_VIEW.setUint8(25, flags & 0xff);
  SCRATCH_VIEW.setUint8(26, animState & 0xff);

  // Return an independent copy of 27 bytes safe to pass across async queues
  return SCRATCH_BYTES.slice(0, 27);
}

export function decodePlayerInput(buf: ArrayBuffer | Uint8Array): PlayerInputPacket {
  const view =
    buf instanceof Uint8Array
      ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
      : new DataView(buf);
  return {
    sequence: view.getUint16(1, true),
    ackTick: view.getUint16(3, true),
    pos: {
      x: view.getFloat32(5, true),
      y: view.getFloat32(9, true),
      z: view.getFloat32(13, true),
    },
    vel: {
      x: view.getInt16(17, true) / 100,
      y: view.getInt16(19, true) / 100,
      z: view.getInt16(21, true) / 100,
    },
    yawRad: dequantizeYaw(view.getUint16(23, true)),
    flags: view.getUint8(25),
    animState: view.getUint8(26),
  };
}

/**
 * Opcode 0x02: H2C_WORLD_SNAPSHOT (< 1200 bytes MTU).
 * If many entities are present (>35), splits across round-robin batches using offset.
 */
export function encodeWorldSnapshots(
  seq: number,
  ackTick: number,
  worldTime: number,
  players: readonly SnapshotPlayerRecord[],
  entities: readonly SnapshotEntityRecord[],
  entityCursor = 0
): { packets: Uint8Array<ArrayBuffer>[]; nextCursor: number } {
  const maxPlayers = Math.min(players.length, 9);
  const playerSectionBytes = maxPlayers * 26;
  const maxEntityBudget = Math.floor((MAX_MTU_BYTES - 11 - playerSectionBytes - 1) / 22);
  const maxEntitiesPerPacket = Math.min(35, Math.max(1, maxEntityBudget));

  const packets: Uint8Array<ArrayBuffer>[] = [];
  let cursor = entities.length > 0 ? entityCursor % entities.length : 0;

  const totalToSend = entities.length;
  const batches = Math.max(1, Math.ceil(totalToSend / maxEntitiesPerPacket));

  for (let b = 0; b < batches; b++) {
    const startIdx = b * maxEntitiesPerPacket;
    const count = Math.min(maxEntitiesPerPacket, totalToSend - startIdx);

    SCRATCH_VIEW.setUint8(0, OPCODE.H2C_WORLD_SNAPSHOT);
    SCRATCH_VIEW.setUint16(1, (seq + b) & 0xffff, true);
    SCRATCH_VIEW.setUint16(3, ackTick & 0xffff, true);
    SCRATCH_VIEW.setFloat32(5, worldTime, true);
    SCRATCH_VIEW.setUint8(9, maxPlayers);
    SCRATCH_VIEW.setUint8(10, count);

    let offset = 11;
    for (let i = 0; i < maxPlayers; i++) {
      const p = players[i];
      SCRATCH_VIEW.setUint8(offset, p.peerId & 0xff);
      SCRATCH_VIEW.setFloat32(offset + 1, p.posX, true);
      SCRATCH_VIEW.setFloat32(offset + 5, p.posY, true);
      SCRATCH_VIEW.setFloat32(offset + 9, p.posZ, true);
      SCRATCH_VIEW.setInt16(offset + 13, clampI16(p.velX * 100), true);
      SCRATCH_VIEW.setInt16(offset + 15, clampI16(p.velY * 100), true);
      SCRATCH_VIEW.setInt16(offset + 17, clampI16(p.velZ * 100), true);
      SCRATCH_VIEW.setUint16(offset + 19, quantizeYaw(p.yawRad), true);
      SCRATCH_VIEW.setUint16(offset + 21, Math.max(0, Math.min(65535, Math.round(p.hp))), true);
      SCRATCH_VIEW.setUint8(offset + 23, p.flags & 0xff);
      SCRATCH_VIEW.setUint8(offset + 24, p.animState & 0xff);
      SCRATCH_VIEW.setUint8(offset + 25, p.equippedId & 0xff);
      offset += 26;
    }

    for (let i = 0; i < count; i++) {
      const e = entities[(cursor + i) % entities.length];
      SCRATCH_VIEW.setUint32(offset, e.netId >>> 0, true);
      SCRATCH_VIEW.setUint8(offset + 4, e.typeId & 0xff);
      SCRATCH_VIEW.setFloat32(offset + 5, e.posX, true);
      SCRATCH_VIEW.setFloat32(offset + 9, e.posY, true);
      SCRATCH_VIEW.setFloat32(offset + 13, e.posZ, true);
      SCRATCH_VIEW.setUint16(offset + 17, quantizeYaw(e.yawRad), true);
      SCRATCH_VIEW.setUint16(offset + 19, Math.max(0, Math.min(65535, Math.round(e.hp))), true);
      SCRATCH_VIEW.setUint8(offset + 21, e.state & 0xff);
      offset += 22;
    }

    cursor = entities.length > 0 ? (cursor + count) % entities.length : 0;
    packets.push(SCRATCH_BYTES.slice(0, offset));
  }

  return { packets, nextCursor: cursor };
}

export function decodeWorldSnapshot(buf: ArrayBuffer | Uint8Array): WorldSnapshotPacket {
  const view =
    buf instanceof Uint8Array
      ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
      : new DataView(buf);
  const sequence = view.getUint16(1, true);
  const ackTick = view.getUint16(3, true);
  const worldTime = view.getFloat32(5, true);
  const playerCount = view.getUint8(9);
  const entityCount = view.getUint8(10);

  let offset = 11;
  const players: SnapshotPlayerRecord[] = [];
  for (let i = 0; i < playerCount; i++) {
    players.push({
      peerId: view.getUint8(offset),
      posX: view.getFloat32(offset + 1, true),
      posY: view.getFloat32(offset + 5, true),
      posZ: view.getFloat32(offset + 9, true),
      velX: view.getInt16(offset + 13, true) / 100,
      velY: view.getInt16(offset + 15, true) / 100,
      velZ: view.getInt16(offset + 17, true) / 100,
      yawRad: dequantizeYaw(view.getUint16(offset + 19, true)),
      hp: view.getUint16(offset + 21, true),
      flags: view.getUint8(offset + 23),
      animState: view.getUint8(offset + 24),
      equippedId: view.getUint8(offset + 25),
    });
    offset += 26;
  }

  const entities: SnapshotEntityRecord[] = [];
  for (let i = 0; i < entityCount; i++) {
    entities.push({
      netId: view.getUint32(offset, true),
      typeId: view.getUint8(offset + 4),
      posX: view.getFloat32(offset + 5, true),
      posY: view.getFloat32(offset + 9, true),
      posZ: view.getFloat32(offset + 13, true),
      yawRad: dequantizeYaw(view.getUint16(offset + 17, true)),
      hp: view.getUint16(offset + 19, true),
      state: view.getUint8(offset + 21),
    });
    offset += 22;
  }

  return { sequence, ackTick, worldTime, players, entities };
}

/** Opcode 0x10: EVENT_COMBAT_HIT (21 Bytes) */
export function encodeCombatHit(ev: CombatHitEvent): Uint8Array<ArrayBuffer> {
  SCRATCH_VIEW.setUint8(0, OPCODE.EVENT_COMBAT_HIT);
  SCRATCH_VIEW.setUint16(1, ev.sequence & 0xffff, true);
  SCRATCH_VIEW.setUint16(3, ev.ackTick & 0xffff, true);
  SCRATCH_VIEW.setUint32(5, ev.attackerId >>> 0, true);
  SCRATCH_VIEW.setUint32(9, ev.targetId >>> 0, true);
  SCRATCH_VIEW.setUint8(13, ev.damageType & 0xff);
  SCRATCH_VIEW.setUint16(14, Math.max(0, Math.min(65535, Math.round(ev.amount))), true);
  SCRATCH_VIEW.setUint8(16, ev.stagger & 0xff);
  SCRATCH_VIEW.setInt16(17, clampI16(ev.hitOffsetX * 100), true);
  SCRATCH_VIEW.setInt16(19, clampI16(ev.hitOffsetY * 100), true);
  // Note: WebRTC.md table specifies 21 B total; keep z delta packed or extend if needed—pack hitOffsetZ into byte 21..22 for 23B or keep 21B exact with 2D planar cm offset?
  // Wait: WebRTC.md says `hitPos (3xi16 cm offset)` and `21 B` in table note (5 header + 4 + 4 + 1 + 2 + 1 + 6 = 23 bytes). Let's pack all 3 axes cleanly at 23 bytes so hitPos Y and Z aren't dropped!
  SCRATCH_VIEW.setInt16(21, clampI16(ev.hitOffsetZ * 100), true);
  return SCRATCH_BYTES.slice(0, 23);
}

export function decodeCombatHit(buf: ArrayBuffer | Uint8Array): CombatHitEvent {
  const view =
    buf instanceof Uint8Array
      ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
      : new DataView(buf);
  return {
    sequence: view.getUint16(1, true),
    ackTick: view.getUint16(3, true),
    attackerId: view.getUint32(5, true),
    targetId: view.getUint32(9, true),
    damageType: view.getUint8(13),
    amount: view.getUint16(14, true),
    stagger: view.getUint8(16),
    hitOffsetX: view.getInt16(17, true) / 100,
    hitOffsetY: view.getInt16(19, true) / 100,
    hitOffsetZ: view.byteLength >= 23 ? view.getInt16(21, true) / 100 : 0,
  };
}

/** Opcode 0x11: EVENT_BUILD_MUTATE (26 Bytes: 5 header + 1 action + 4 zdoId + 2 pieceTypeId + 12 pos + 1 rotStep + 1 stability) */
export function encodeBuildMutate(ev: BuildMutateEvent): Uint8Array<ArrayBuffer> {
  SCRATCH_VIEW.setUint8(0, OPCODE.EVENT_BUILD_MUTATE);
  SCRATCH_VIEW.setUint16(1, ev.sequence & 0xffff, true);
  SCRATCH_VIEW.setUint16(3, ev.ackTick & 0xffff, true);
  SCRATCH_VIEW.setUint8(5, ev.action & 0xff);
  SCRATCH_VIEW.setUint32(6, ev.zdoId >>> 0, true);
  SCRATCH_VIEW.setUint16(10, ev.pieceTypeId & 0xffff, true);
  SCRATCH_VIEW.setFloat32(12, ev.posX, true);
  SCRATCH_VIEW.setFloat32(16, ev.posY, true);
  SCRATCH_VIEW.setFloat32(20, ev.posZ, true);
  SCRATCH_VIEW.setUint8(24, ev.rotStep & 0x0f);
  SCRATCH_VIEW.setUint8(25, Math.max(0, Math.min(100, Math.round(ev.stability))));
  return SCRATCH_BYTES.slice(0, 26);
}

export function decodeBuildMutate(buf: ArrayBuffer | Uint8Array): BuildMutateEvent {
  const view =
    buf instanceof Uint8Array
      ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
      : new DataView(buf);
  return {
    sequence: view.getUint16(1, true),
    ackTick: view.getUint16(3, true),
    action: view.getUint8(5),
    zdoId: view.getUint32(6, true),
    pieceTypeId: view.getUint16(10, true),
    posX: view.getFloat32(12, true),
    posY: view.getFloat32(16, true),
    posZ: view.getFloat32(20, true),
    rotStep: view.getUint8(24),
    stability: view.getUint8(25),
  };
}

/** Opcode 0x12: EVENT_CONTAINER_TX (16 Bytes) */
export function encodeContainerTx(ev: ContainerTxEvent): Uint8Array<ArrayBuffer> {
  SCRATCH_VIEW.setUint8(0, OPCODE.EVENT_CONTAINER_TX);
  SCRATCH_VIEW.setUint16(1, ev.sequence & 0xffff, true);
  SCRATCH_VIEW.setUint16(3, ev.ackTick & 0xffff, true);
  SCRATCH_VIEW.setUint32(5, ev.chestZdoId >>> 0, true);
  SCRATCH_VIEW.setUint16(9, ev.revision & 0xffff, true);
  SCRATCH_VIEW.setUint8(11, ev.slotIndex & 0xff);
  SCRATCH_VIEW.setUint16(12, ev.itemId & 0xffff, true);
  SCRATCH_VIEW.setInt16(14, clampI16(ev.stackDelta), true);
  return SCRATCH_BYTES.slice(0, 16);
}

export function decodeContainerTx(buf: ArrayBuffer | Uint8Array): ContainerTxEvent {
  const view =
    buf instanceof Uint8Array
      ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
      : new DataView(buf);
  return {
    sequence: view.getUint16(1, true),
    ackTick: view.getUint16(3, true),
    chestZdoId: view.getUint32(5, true),
    revision: view.getUint16(9, true),
    slotIndex: view.getUint8(11),
    itemId: view.getUint16(12, true),
    stackDelta: view.getInt16(14, true),
  };
}

/** Opcode 0x14: EVENT_ORE_CARVE (17 Bytes) */
export function encodeOreCarve(ev: OreCarveEvent): Uint8Array<ArrayBuffer> {
  SCRATCH_VIEW.setUint8(0, OPCODE.EVENT_ORE_CARVE);
  SCRATCH_VIEW.setUint16(1, ev.sequence & 0xffff, true);
  SCRATCH_VIEW.setUint16(3, ev.ackTick & 0xffff, true);
  SCRATCH_VIEW.setUint32(5, ev.zdoId >>> 0, true);
  SCRATCH_VIEW.setInt16(9, clampI16(ev.vx), true);
  SCRATCH_VIEW.setInt16(11, clampI16(ev.vy), true);
  SCRATCH_VIEW.setInt16(13, clampI16(ev.vz), true);
  SCRATCH_VIEW.setUint16(15, Math.max(0, Math.min(65535, Math.round(ev.radiusCm))), true);
  return SCRATCH_BYTES.slice(0, 17);
}

export function decodeOreCarve(buf: ArrayBuffer | Uint8Array): OreCarveEvent {
  const view =
    buf instanceof Uint8Array
      ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
      : new DataView(buf);
  return {
    sequence: view.getUint16(1, true),
    ackTick: view.getUint16(3, true),
    zdoId: view.getUint32(5, true),
    vx: view.getInt16(9, true),
    vy: view.getInt16(11, true),
    vz: view.getInt16(13, true),
    radiusCm: view.getUint16(15, true),
  };
}

/** Generic JSON payload wrapper for variable reliable packets (0x13, 0x15, 0x16) */
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeReliableJson(
  opcode: number,
  seq: number,
  ackTick: number,
  payload: unknown
): Uint8Array<ArrayBuffer> {
  const jsonBytes = encoder.encode(JSON.stringify(payload));
  const out = new Uint8Array(5 + jsonBytes.byteLength);
  const view = new DataView(out.buffer);
  view.setUint8(0, opcode & 0xff);
  view.setUint16(1, seq & 0xffff, true);
  view.setUint16(3, ackTick & 0xffff, true);
  out.set(jsonBytes, 5);
  return out;
}

export function decodeReliableJson<T = unknown>(
  buf: ArrayBuffer | Uint8Array
): { opcode: number; sequence: number; ackTick: number; payload: T } {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  return {
    opcode: view.getUint8(0),
    sequence: view.getUint16(1, true),
    ackTick: view.getUint16(3, true),
    payload: JSON.parse(decoder.decode(u8.subarray(5))) as T,
  };
}

export function readPacketOpcode(buf: ArrayBuffer | Uint8Array): number {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return u8[0] ?? 0;
}
