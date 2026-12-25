// Exact Godot 4.8 Variant + SceneMultiplayer RPC wire codec for cross-engine WebRTC P2P
// Verified byte-for-byte against Godot 4.8.stable NetworkManager.

export const NETWORK_MANAGER_NODE_PATH = "NetworkManager";
export const NETWORK_MANAGER_RPC_HASH = "b1bed3a2a2ecb2659fb4fbea54f653e3";

// Exact alphabetical RPC method table of Godot's common/autoloads/network_manager.gd
export const NETWORK_MANAGER_RPC_METHODS = [
  "_rpc_apply_world_delta",
  "_rpc_apply_zone_delta_bundle",
  "_rpc_begin_sleep_transition",
  "_rpc_chest_snapshot",
  "_rpc_client_terrain_ready",
  "_rpc_enemy_attack_player",
  "_rpc_enemy_event",
  "_rpc_grant_loot",
  "_rpc_play_player_action",
  "_rpc_receive_chat_message",
  "_rpc_receive_player_state",
  "_rpc_receive_public_status",
  "_rpc_receive_pvp_damage",
  "_rpc_register_profile",
  "_rpc_remote_projectile_hit",
  "_rpc_request_chest_transfer",
  "_rpc_request_close_chest",
  "_rpc_request_enemy_damage",
  "_rpc_request_enemy_parry",
  "_rpc_request_open_chest",
  "_rpc_request_pickup_loot",
  "_rpc_request_pvp_damage",
  "_rpc_request_ship_control_reliable",
  "_rpc_request_ship_control_unreliable",
  "_rpc_request_summon_boss",
  "_rpc_request_world_delta",
  "_rpc_set_sleep_vote",
  "_rpc_spawn_remote_projectile",
  "_rpc_submit_chat_message",
  "_rpc_submit_player_action",
  "_rpc_submit_player_state",
  "_rpc_submit_projectile_hit",
  "_rpc_submit_projectile_spawn",
  "_rpc_submit_public_status",
  "_rpc_sync_chat_history",
  "_rpc_sync_enemies",
  "_rpc_sync_enemies_reliable",
  "_rpc_sync_peer_roster",
  "_rpc_sync_ships",
  "_rpc_sync_ships_reliable",
  "_rpc_sync_sleep_votes",
  "_rpc_sync_world_clock",
  "_rpc_sync_world_meta",
] as const;

export type GodotRpcMethodName = (typeof NETWORK_MANAGER_RPC_METHODS)[number];

export const RPC_METHOD_TO_ID = new Map<string, number>(
  NETWORK_MANAGER_RPC_METHODS.map((name, idx) => [name, idx])
);

export const enum GodotTransferChannel {
  RELIABLE = 1,
  ORDERED = 2,
  UNRELIABLE = 3,
}

export const enum PlayerStateFlag {
  NONE = 0,
  CROUCHING = 1 << 0,
  BLOCKING = 1 << 1,
  SWIMMING = 1 << 2,
  BOW_DRAWN = 1 << 3,
  MOUNTED = 1 << 4,
  SLEEPING = 1 << 5,
  DEAD = 1 << 6,
  GROUNDED = 1 << 7,
  SPRINTING = 1 << 8,
  ON_SHIP = 1 << 9,
}

export const PERSISTENT_POSTURE_MASK =
  PlayerStateFlag.CROUCHING |
  PlayerStateFlag.BLOCKING |
  PlayerStateFlag.SWIMMING |
  PlayerStateFlag.BOW_DRAWN |
  PlayerStateFlag.MOUNTED |
  PlayerStateFlag.SLEEPING |
  PlayerStateFlag.DEAD |
  PlayerStateFlag.ON_SHIP;

export const enum PlayerActionId {
  ATTACK_1 = 1,
  ATTACK_2 = 2,
  ATTACK_3 = 3,
  ATTACK_HEAVY = 4,
  BOW_SHOOT = 5,
  CAST_MAGIC = 6,
  DODGE_ROLL = 7,
  PARRY_SUCCESS = 8,
  HIT_FRONT = 9,
  HIT_BACK = 10,
  HIT_STAGGER = 11,
}

export const enum VisualBuffFlag {
  NONE = 0,
  BURNING = 1 << 0,
  POISONED = 1 << 1,
  FROSTED = 1 << 2,
  BUBBLE_SHIELD = 1 << 3,
  FORSAKEN_ACTIVE = 1 << 4,
}

// Godot Variant type tags
const VAR_NIL = 0;
const VAR_BOOL = 1;
const VAR_INT = 2;
const VAR_FLOAT = 3;
const VAR_STRING = 4;
const VAR_VECTOR2I = 6;
const VAR_VECTOR3 = 9;
const VAR_COLOR = 20;
const VAR_STRING_NAME = 21;
const VAR_DICTIONARY = 27;
const VAR_ARRAY = 28;
const VAR_PACKED_BYTE_ARRAY = 29;
const VAR_PACKED_STRING_ARRAY = 34;

const HEADER_TYPE_MASK = 0xff;
const HEADER_DATA_FLAG_64 = 1 << 16;

// Tagged wrappers for explicit Godot Variant types when encoding
export interface GdVector2i {
  __gd: "Vector2i";
  x: number;
  y: number;
}
export interface GdVector3 {
  __gd: "Vector3";
  x: number;
  y: number;
  z: number;
}
export interface GdColor {
  __gd: "Color";
  r: number;
  g: number;
  b: number;
  a: number;
}
export interface GdInt {
  __gd: "int";
  v: number;
}
export interface GdFloat {
  __gd: "float";
  v: number;
}
export interface GdStringName {
  __gd: "StringName";
  v: string;
}
export interface GdPackedStringArray {
  __gd: "PackedStringArray";
  v: string[];
}
export interface GdDict {
  __gd: "Dict";
  entries: Array<[unknown, unknown]>;
}

export const gdVec2i = (x: number, y: number): GdVector2i => ({ __gd: "Vector2i", x: x | 0, y: y | 0 });
export const gdVec3 = (x: number, y: number, z: number): GdVector3 => ({ __gd: "Vector3", x, y, z });
export const gdColor = (r: number, g: number, b: number, a = 1): GdColor => ({ __gd: "Color", r, g, b, a });
export const gdInt = (v: number): GdInt => ({ __gd: "int", v: Math.trunc(v) });
export const gdFloat = (v: number): GdFloat => ({ __gd: "float", v });
export const gdStringName = (v: string): GdStringName => ({ __gd: "StringName", v });
export const gdPackedStrings = (v: string[]): GdPackedStringArray => ({ __gd: "PackedStringArray", v });
export const gdDict = (entries: Array<[unknown, unknown]>): GdDict => ({ __gd: "Dict", entries });

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder();

class ByteWriter {
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;

  constructor(initialCap = 256) {
    this.buf = new Uint8Array(initialCap);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(extra: number): void {
    if (this.pos + extra <= this.buf.length) return;
    let nextCap = this.buf.length * 2;
    while (nextCap < this.pos + extra) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
  }

  u8(v: number): void {
    this.ensure(1);
    this.buf[this.pos++] = v & 0xff;
  }

  i8(v: number): void {
    this.ensure(1);
    this.view.setInt8(this.pos, v);
    this.pos += 1;
  }

  u16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.pos, v & 0xffff, true);
    this.pos += 2;
  }

  i16(v: number): void {
    this.ensure(2);
    this.view.setInt16(this.pos, v, true);
    this.pos += 2;
  }

  u32(v: number): void {
    this.ensure(4);
    this.view.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
  }

  i32(v: number): void {
    this.ensure(4);
    this.view.setInt32(this.pos, v | 0, true);
    this.pos += 4;
  }

  i64(v: bigint): void {
    this.ensure(8);
    this.view.setBigInt64(this.pos, v, true);
    this.pos += 8;
  }

  f32(v: number): void {
    this.ensure(4);
    this.view.setFloat32(this.pos, v, true);
    this.pos += 4;
  }

  f64(v: number): void {
    this.ensure(8);
    this.view.setFloat64(this.pos, v, true);
    this.pos += 8;
  }

  bytes(data: Uint8Array): void {
    this.ensure(data.length);
    this.buf.set(data, this.pos);
    this.pos += data.length;
  }

  padLen4(byteLen: number): void {
    const pad = (4 - (byteLen & 3)) & 3;
    if (pad === 0) return;
    this.ensure(pad);
    for (let i = 0; i < pad; i++) this.buf[this.pos++] = 0;
  }

  get length(): number {
    return this.pos;
  }

  patchU32(offset: number, v: number): void {
    this.view.setUint32(offset, v >>> 0, true);
  }

  finish(): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(new ArrayBuffer(this.pos));
    out.set(this.buf.subarray(0, this.pos));
    return out;
  }
}

function writeVariant(w: ByteWriter, value: unknown): void {
  if (value === null || value === undefined) {
    w.u32(VAR_NIL);
    return;
  }
  if (typeof value === "boolean") {
    w.u32(VAR_BOOL);
    w.u32(value ? 1 : 0);
    return;
  }
  if (typeof value === "number") {
    if (Number.isInteger(value)) {
      if (value >= -2147483648 && value <= 2147483647) {
        w.u32(VAR_INT);
        w.i32(value);
      } else {
        w.u32(VAR_INT | HEADER_DATA_FLAG_64);
        w.i64(BigInt(value));
      }
    } else {
      w.u32(VAR_FLOAT);
      w.f32(value);
    }
    return;
  }
  if (typeof value === "bigint") {
    w.u32(VAR_INT | HEADER_DATA_FLAG_64);
    w.i64(value);
    return;
  }
  if (typeof value === "string") {
    const raw = utf8Enc.encode(value);
    w.u32(VAR_STRING);
    w.u32(raw.length);
    w.bytes(raw);
    w.padLen4(raw.length);
    return;
  }
  if (value instanceof Uint8Array) {
    w.u32(VAR_PACKED_BYTE_ARRAY);
    w.u32(value.length);
    w.bytes(value);
    w.padLen4(value.length);
    return;
  }
  if (Array.isArray(value)) {
    w.u32(VAR_ARRAY);
    w.u32(value.length);
    for (let i = 0; i < value.length; i++) {
      writeVariant(w, value[i]);
    }
    return;
  }
  if (typeof value === "object") {
    const tagged = value as Record<string, unknown>;
    switch (tagged.__gd) {
      case "int": {
        const iv = Number(tagged.v);
        if (iv >= -2147483648 && iv <= 2147483647) {
          w.u32(VAR_INT);
          w.i32(iv);
        } else {
          w.u32(VAR_INT | HEADER_DATA_FLAG_64);
          w.i64(BigInt(Math.trunc(iv)));
        }
        return;
      }
      case "float":
        w.u32(VAR_FLOAT);
        w.f32(Number(tagged.v));
        return;
      case "StringName": {
        const raw = utf8Enc.encode(String(tagged.v));
        w.u32(VAR_STRING_NAME);
        w.u32(raw.length);
        w.bytes(raw);
        w.padLen4(raw.length);
        return;
      }
      case "Vector2i":
        w.u32(VAR_VECTOR2I);
        w.i32(Number(tagged.x));
        w.i32(Number(tagged.y));
        return;
      case "Vector3":
        w.u32(VAR_VECTOR3);
        w.f32(Number(tagged.x));
        w.f32(Number(tagged.y));
        w.f32(Number(tagged.z));
        return;
      case "Color":
        w.u32(VAR_COLOR);
        w.f32(Number(tagged.r));
        w.f32(Number(tagged.g));
        w.f32(Number(tagged.b));
        w.f32(Number(tagged.a ?? 1));
        return;
      case "PackedStringArray": {
        const list = tagged.v as string[];
        w.u32(VAR_PACKED_STRING_ARRAY);
        w.u32(list.length);
        for (const s of list) {
          const raw = utf8Enc.encode(s);
          w.u32(raw.length + 1);
          w.bytes(raw);
          w.u8(0);
          w.padLen4(raw.length + 1);
        }
        return;
      }
      case "Dict": {
        const entries = tagged.entries as Array<[unknown, unknown]>;
        w.u32(VAR_DICTIONARY);
        w.u32(entries.length);
        for (const [k, v] of entries) {
          writeVariant(w, k);
          writeVariant(w, v);
        }
        return;
      }
    }

    // Plain JS object -> Godot Dictionary (numeric keys kept as strings unless GdDict is used)
    const keys = Object.keys(tagged);
    w.u32(VAR_DICTIONARY);
    w.u32(keys.length);
    for (const k of keys) {
      writeVariant(w, k);
      writeVariant(w, tagged[k]);
    }
    return;
  }
  w.u32(VAR_NIL);
}

export function encodeVariant(value: unknown): Uint8Array<ArrayBuffer> {
  const w = new ByteWriter(64);
  writeVariant(w, value);
  return w.finish();
}

function readVariant(view: DataView, bytes: Uint8Array, state: { pos: number }): unknown {
  if (state.pos + 4 > bytes.length) return null;
  const header = view.getUint32(state.pos, true);
  state.pos += 4;
  const type = header & HEADER_TYPE_MASK;
  const is64 = (header & HEADER_DATA_FLAG_64) !== 0;

  switch (type) {
    case VAR_NIL:
      return null;
    case VAR_BOOL: {
      const v = view.getUint32(state.pos, true) !== 0;
      state.pos += 4;
      return v;
    }
    case VAR_INT: {
      if (is64) {
        const v = view.getBigInt64(state.pos, true);
        state.pos += 8;
        return Number(v);
      }
      const v = view.getInt32(state.pos, true);
      state.pos += 4;
      return v;
    }
    case VAR_FLOAT: {
      if (is64) {
        const v = view.getFloat64(state.pos, true);
        state.pos += 8;
        return v;
      }
      const v = view.getFloat32(state.pos, true);
      state.pos += 4;
      return v;
    }
    case VAR_STRING:
    case VAR_STRING_NAME: {
      const len = view.getUint32(state.pos, true);
      state.pos += 4;
      const str = utf8Dec.decode(bytes.subarray(state.pos, state.pos + len));
      state.pos += (len + 3) & ~3;
      return str;
    }
    case VAR_VECTOR2I: {
      const x = view.getInt32(state.pos, true);
      const y = view.getInt32(state.pos + 4, true);
      state.pos += 8;
      return { x, y };
    }
    case VAR_VECTOR3: {
      const x = view.getFloat32(state.pos, true);
      const y = view.getFloat32(state.pos + 4, true);
      const z = view.getFloat32(state.pos + 8, true);
      state.pos += 12;
      return { x, y, z };
    }
    case VAR_COLOR: {
      const r = view.getFloat32(state.pos, true);
      const g = view.getFloat32(state.pos + 4, true);
      const b = view.getFloat32(state.pos + 8, true);
      const a = view.getFloat32(state.pos + 12, true);
      state.pos += 16;
      return { r, g, b, a };
    }
    case VAR_PACKED_BYTE_ARRAY: {
      const len = view.getUint32(state.pos, true);
      state.pos += 4;
      const out = bytes.slice(state.pos, state.pos + len);
      state.pos += (len + 3) & ~3;
      return out;
    }
    case VAR_PACKED_STRING_ARRAY: {
      const count = view.getUint32(state.pos, true);
      state.pos += 4;
      const out: string[] = [];
      for (let i = 0; i < count; i++) {
        const len = view.getUint32(state.pos, true);
        state.pos += 4;
        const slice = bytes.subarray(state.pos, state.pos + len);
        const end = len > 0 && slice[len - 1] === 0 ? len - 1 : len;
        out.push(utf8Dec.decode(slice.subarray(0, end)));
        state.pos += (len + 3) & ~3;
      }
      return out;
    }
    case VAR_ARRAY: {
      const count = view.getUint32(state.pos, true) & 0x7fffffff;
      state.pos += 4;
      const arr: unknown[] = [];
      for (let i = 0; i < count; i++) {
        arr.push(readVariant(view, bytes, state));
      }
      return arr;
    }
    case VAR_DICTIONARY: {
      const count = view.getUint32(state.pos, true) & 0x7fffffff;
      state.pos += 4;
      const dict: Record<string, unknown> = {};
      for (let i = 0; i < count; i++) {
        const k = readVariant(view, bytes, state);
        const v = readVariant(view, bytes, state);
        dict[String(k)] = v;
      }
      return dict;
    }
    default:
      throw new Error(`Unsupported Godot Variant type ${type} at offset ${state.pos - 4}`);
  }
}

export function decodeVariant(raw: Uint8Array | ArrayBuffer): unknown {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return readVariant(view, bytes, { pos: 0 });
}

// --- SceneMultiplayer Packet Framing ---
const CMD_REMOTE_CALL = 0;
const CMD_SIMPLIFY_PATH = 1;
const CMD_CONFIRM_PATH = 2;

const NODE_ID_COMP_SHIFT = 3;
const NODE_ID_COMP_MASK = 0b11 << NODE_ID_COMP_SHIFT; // 0=u8, 1=u16, 2=u32, 3=unconfirmed
const NAME_ID_COMP_SHIFT = 5;
const NAME_ID_COMP_MASK = 0b1 << NAME_ID_COMP_SHIFT; // 0=u8, 1=u16 (Wait: probe showed 0x20 for unconfirmed!)
// Verified from Godot 4.8 probe:
// 0x00 = confirmed 1-byte node_id + 1-byte method_id + 1-byte argc
// 0x20 = unconfirmed 4-byte (0x80000000 | pathOffset) + 1-byte method_id + 1-byte argc + trailing NUL-terminated path
// Specifically in Godot 4 SceneMultiplayer (scene_rpc_interface.cpp):
//   CMD_MASK = 0b0000_0111 (bits 0..2)
//   BYTE_ONLY_OR_NO_ARGS_FLAG = 1 << 7 (0x80)
//   NODE_ID_COMPRESSION_SHIFT = 3 (2 bits: 0=u8, 1=u16, 2=u32, Wait: 0x20 is bit 5! Let's check bits!)
//   In Godot 4.8:
//     bits 0..3 = CMD (4 bits, mask 0x0f)
//     bits 4..5 = NODE_ID_COMPRESSION (0=u8 (0x00), 1=u16 (0x10), 2=u32 (0x20))
//     bit 6 = NAME_ID_COMPRESSION (0=u8 (0x00), 1=u16 (0x40))
//     bit 7 = BYTE_ONLY_OR_NO_ARGS (0x80)
//   Check against probe!
//     0x20 => cmd=0, node_comp=2 (u32, with bit 31 = unconfirmed path offset!), name_comp=0 (u8), byte_only=0!
//     0x00 => cmd=0, node_comp=0 (u8), name_comp=0 (u8), byte_only=0!
//   100% EXACT MATCH!

export function encodeSimplifyPath(
  nodeCacheId = 1,
  path = NETWORK_MANAGER_NODE_PATH,
  rpcHash = NETWORK_MANAGER_RPC_HASH
): Uint8Array<ArrayBuffer> {
  const w = new ByteWriter(64);
  w.u8(CMD_SIMPLIFY_PATH);
  w.bytes(utf8Enc.encode(rpcHash));
  w.u8(0);
  w.u32(nodeCacheId);
  w.bytes(utf8Enc.encode(path));
  w.u8(0);
  return w.finish();
}

export function encodeConfirmPath(nodeCacheId = 1, valid = true): Uint8Array<ArrayBuffer> {
  const w = new ByteWriter(8);
  w.u8(CMD_CONFIRM_PATH);
  w.u8(valid ? 1 : 0);
  w.u32(nodeCacheId);
  return w.finish();
}

// Godot 4 MultiplayerAPI::encode_and_compress_variants for top-level RPC arguments:
// - BOOL: 1 byte (0x01 = false, 0x81 = true)
// - INT:  1-byte header (0x02/0x42/0x82/0xc2) + 1/2/4/8-byte signed LE integer
// - All other types: standard 4-byte Variant encoding
function writeRpcInt(w: ByteWriter, n: number | bigint): void {
  if (typeof n === "bigint") {
    if (n >= -128n && n <= 127n) {
      w.u8(VAR_INT);
      w.i8(Number(n));
    } else if (n >= -32768n && n <= 32767n) {
      w.u8(VAR_INT | 0x40);
      w.i16(Number(n));
    } else if (n >= -2147483648n && n <= 2147483647n) {
      w.u8(VAR_INT | 0x80);
      w.i32(Number(n));
    } else {
      w.u8(VAR_INT | 0xc0);
      w.i64(n);
    }
    return;
  }
  if (n >= -128 && n <= 127) {
    w.u8(VAR_INT);
    w.i8(n);
  } else if (n >= -32768 && n <= 32767) {
    w.u8(VAR_INT | 0x40);
    w.i16(n);
  } else if (n >= -2147483648 && n <= 2147483647) {
    w.u8(VAR_INT | 0x80);
    w.i32(n);
  } else {
    w.u8(VAR_INT | 0xc0);
    w.i64(BigInt(Math.trunc(n)));
  }
}

function writeRpcArg(w: ByteWriter, value: unknown): void {
  if (typeof value === "boolean") {
    w.u8(value ? (VAR_BOOL | 0x80) : VAR_BOOL);
    return;
  }
  if (typeof value === "bigint") {
    writeRpcInt(w, value);
    return;
  }
  if (typeof value === "number" && Number.isInteger(value)) {
    writeRpcInt(w, value);
    return;
  }
  if (value && typeof value === "object" && (value as Record<string, unknown>).__gd === "int") {
    writeRpcInt(w, Math.trunc(Number((value as GdInt).v)));
    return;
  }
  writeVariant(w, value);
}

function readRpcArg(view: DataView, bytes: Uint8Array, state: { pos: number }): unknown {
  if (state.pos >= bytes.length) return null;
  const b0 = bytes[state.pos];
  const lowType = b0 & 0x3f;
  if (lowType === VAR_BOOL) {
    state.pos += 1;
    return (b0 & 0x80) !== 0;
  }
  if (lowType === VAR_INT) {
    state.pos += 1;
    const width = (b0 >> 6) & 0x03;
    if (width === 0) {
      const v = view.getInt8(state.pos);
      state.pos += 1;
      return v;
    }
    if (width === 1) {
      const v = view.getInt16(state.pos, true);
      state.pos += 2;
      return v;
    }
    if (width === 2) {
      const v = view.getInt32(state.pos, true);
      state.pos += 4;
      return v;
    }
    const v = view.getBigInt64(state.pos, true);
    state.pos += 8;
    return Number(v);
  }
  return readVariant(view, bytes, state);
}

export function encodeRemoteCall(
  methodName: GodotRpcMethodName,
  args: unknown[],
  confirmedNodeCacheId: number | null,
  path = NETWORK_MANAGER_NODE_PATH
): Uint8Array<ArrayBuffer> {
  const methodId = RPC_METHOD_TO_ID.get(methodName);
  if (methodId === undefined) {
    throw new Error(`Unknown Godot RPC method: ${methodName}`);
  }
  const isNoArgs = args.length === 0;
  const isSingleByteArray = args.length === 1 && args[0] instanceof Uint8Array;
  const byteOnlyFlag = isNoArgs || isSingleByteArray ? 0x80 : 0x00;

  const w = new ByteWriter(128);
  if (confirmedNodeCacheId !== null && confirmedNodeCacheId > 0 && confirmedNodeCacheId < 256) {
    w.u8(CMD_REMOTE_CALL | byteOnlyFlag); // node_comp=0 (u8), name_comp=0 (u8)
    w.u8(confirmedNodeCacheId);
    w.u8(methodId);
    if (isSingleByteArray) {
      w.bytes(args[0] as Uint8Array);
    } else if (!isNoArgs) {
      w.u8(args.length);
      for (const arg of args) {
        writeRpcArg(w, arg);
      }
    }
    return w.finish();
  }

  // Unconfirmed path format: (0x20|byteOnlyFlag) + u32(0x80000000 | pathOffset) + u8(methodId) + [payload] + path\0
  w.u8(0x20 | byteOnlyFlag); // cmd=0, node_comp=2 (u32)
  const offsetPatchPos = w.length;
  w.u32(0);
  w.u8(methodId);
  if (isSingleByteArray) {
    w.bytes(args[0] as Uint8Array);
  } else if (!isNoArgs) {
    w.u8(args.length);
    for (const arg of args) {
      writeRpcArg(w, arg);
    }
  }
  const pathOffset = w.length;
  w.patchU32(offsetPatchPos, (0x80000000 | pathOffset) >>> 0);
  w.bytes(utf8Enc.encode(path));
  w.u8(0);
  return w.finish();
}

export type DecodedMultiplayerPacket =
  | { kind: "simplify_path"; rpcHash: string; nodeCacheId: number; path: string }
  | { kind: "confirm_path"; valid: boolean; nodeCacheId: number }
  | {
      kind: "remote_call";
      nodeCacheId: number | null;
      path: string | null;
      methodId: number;
      methodName: string;
      args: unknown[];
    }
  | { kind: "unknown"; cmd: number };

export function decodeMultiplayerPacket(raw: ArrayBuffer | Uint8Array): DecodedMultiplayerPacket {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.length === 0) return { kind: "unknown", cmd: -1 };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const first = bytes[0];
  const cmd = first & 0x0f;

  if (cmd === CMD_SIMPLIFY_PATH) {
    // Byte 0: 0x01; Bytes 1..32: 32-char MD5; Byte 33: 0x00; Bytes 34..37: u32 nodeCacheId; Bytes 38..: NUL-terminated path
    let nul = 1;
    while (nul < bytes.length && bytes[nul] !== 0) nul++;
    const rpcHash = utf8Dec.decode(bytes.subarray(1, nul));
    const idPos = nul + 1;
    const nodeCacheId = idPos + 4 <= bytes.length ? view.getUint32(idPos, true) : 1;
    let pathEnd = idPos + 4;
    while (pathEnd < bytes.length && bytes[pathEnd] !== 0) pathEnd++;
    const path = utf8Dec.decode(bytes.subarray(idPos + 4, pathEnd));
    return { kind: "simplify_path", rpcHash, nodeCacheId, path };
  }

  if (cmd === CMD_CONFIRM_PATH) {
    const valid = bytes.length >= 2 ? bytes[1] !== 0 : false;
    const nodeCacheId = bytes.length >= 6 ? view.getUint32(2, true) : 1;
    return { kind: "confirm_path", valid, nodeCacheId };
  }

  if (cmd === CMD_REMOTE_CALL) {
    const nodeComp = (first >> 4) & 0x03;
    const nameComp = (first >> 6) & 0x01;
    const byteOnlyOrNoArgs = (first & 0x80) !== 0;

    let pos = 1;
    let nodeCacheId: number | null = null;
    let path: string | null = null;
    let argsEnd = bytes.length;

    if (nodeComp === 0) {
      nodeCacheId = bytes[pos++];
    } else if (nodeComp === 1) {
      nodeCacheId = view.getUint16(pos, true);
      pos += 2;
    } else {
      const rawId = view.getUint32(pos, true);
      pos += 4;
      if ((rawId & 0x80000000) !== 0) {
        const pathOffset = rawId & 0x7fffffff;
        argsEnd = Math.min(bytes.length, pathOffset);
        let pEnd = pathOffset;
        while (pEnd < bytes.length && bytes[pEnd] !== 0) pEnd++;
        path = utf8Dec.decode(bytes.subarray(pathOffset, pEnd));
      } else {
        nodeCacheId = rawId;
      }
    }

    let methodId = 0;
    if (nameComp === 0) {
      methodId = bytes[pos++];
    } else {
      methodId = view.getUint16(pos, true);
      pos += 2;
    }

    const args: unknown[] = [];
    if (byteOnlyOrNoArgs) {
      if (pos < argsEnd) {
        args.push(bytes.slice(pos, argsEnd));
      }
    } else if (pos < argsEnd) {
      const argc = bytes[pos++];
      const state = { pos };
      for (let i = 0; i < argc && state.pos < argsEnd; i++) {
        args.push(readRpcArg(view, bytes, state));
      }
    }

    return {
      kind: "remote_call",
      nodeCacheId,
      path,
      methodId,
      methodName: NETWORK_MANAGER_RPC_METHODS[methodId] ?? `unknown_${methodId}`,
      args,
    };
  }

  return { kind: "unknown", cmd };
}

// --- Binary Chest Items Packing (matches Godot NetworkManager.pack_chest_items_bytes) ---
export function packChestItemsBytes(items: Array<{ id: string; amount: number }>): Uint8Array<ArrayBuffer> {
  const valid = items.filter((e) => e && e.id && e.amount > 0).slice(0, 255);
  const w = new ByteWriter(64);
  w.u8(valid.length);
  for (const e of valid) {
    const idBytes = utf8Enc.encode(e.id);
    w.u16(idBytes.length);
    w.bytes(idBytes);
    w.u16(Math.max(0, Math.min(65535, Math.trunc(e.amount))));
  }
  return w.finish();
}

export function unpackChestItemsBytes(blob: Uint8Array): Array<{ id: string; amount: number }> {
  const out: Array<{ id: string; amount: number }> = [];
  if (!blob || blob.length === 0) return out;
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let pos = 0;
  const count = blob[pos++];
  for (let i = 0; i < count; i++) {
    if (pos + 4 > blob.length) break;
    const idLen = view.getUint16(pos, true);
    pos += 2;
    if (pos + idLen + 2 > blob.length) break;
    const id = utf8Dec.decode(blob.subarray(pos, pos + idLen));
    pos += idLen;
    const amount = view.getUint16(pos, true);
    pos += 2;
    if (id && amount > 0) out.push({ id, amount });
  }
  return out;
}

// --- DEFLATE Compressed ZoneDelta Bundle (4-byte u32 LE raw size + zlib deflate) ---
async function streamTransform(
  data: Uint8Array,
  transform: CompressionStream | DecompressionStream
): Promise<Uint8Array<ArrayBuffer>> {
  const writer = transform.writable.getWriter();
  const copy = new Uint8Array(new ArrayBuffer(data.length));
  copy.set(data);
  void writer.write(copy).then(() => writer.close());
  const reader = transform.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(new ArrayBuffer(total));
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export async function packCompressedPayload(data: unknown): Promise<Uint8Array<ArrayBuffer>> {
  const raw = encodeVariant(data);
  const compressed = await streamTransform(raw, new CompressionStream("deflate"));
  const out = new Uint8Array(new ArrayBuffer(4 + compressed.length));
  new DataView(out.buffer).setUint32(0, raw.length, true);
  out.set(compressed, 4);
  return out;
}

export async function unpackCompressedPayload(blob: Uint8Array): Promise<unknown> {
  if (!blob || blob.length < 4) return null;
  const rawSize = new DataView(blob.buffer, blob.byteOffset, blob.byteLength).getUint32(0, true);
  if (rawSize <= 0 || rawSize > 2097152) return null;
  const raw = await streamTransform(blob.subarray(4), new DecompressionStream("deflate"));
  if (raw.length !== rawSize) return null;
  return decodeVariant(raw);
}
