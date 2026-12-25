import { describe, expect, it } from "vitest";
import {
  decodeMultiplayerPacket,
  decodeVariant,
  encodeConfirmPath,
  encodeRemoteCall,
  encodeSimplifyPath,
  encodeVariant,
  gdColor,
  gdInt,
  gdPackedStrings,
  gdStringName,
  gdVec2i,
  gdVec3,
  packChestItemsBytes,
  packCompressedPayload,
  unpackChestItemsBytes,
  unpackCompressedPayload,
} from "../src/net/GodotRpcCodec";

function toHex(u8: Uint8Array): string {
  return Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

describe("Godot 4.8 Variant & SceneMultiplayer RPC wire codec", () => {
  it("matches exact Godot 4.8 var_to_bytes() hex output across all Variant types", () => {
    expect(toHex(encodeVariant(null))).toBe("00000000");
    expect(toHex(encodeVariant(true))).toBe("0100000001000000");
    expect(toHex(encodeVariant(false))).toBe("0100000000000000");
    expect(toHex(encodeVariant(42))).toBe("020000002a000000");
    expect(toHex(encodeVariant(-1))).toBe("02000000ffffffff");
    expect(toHex(encodeVariant(3.5))).toBe("0300000000006040");
    expect(toHex(encodeVariant("hello"))).toBe("040000000500000068656c6c6f000000");
    expect(toHex(encodeVariant(gdStringName("wood")))).toBe("1500000004000000776f6f64");
    expect(toHex(encodeVariant(gdVec2i(2, -3)))).toBe("0600000002000000fdffffff");
    expect(toHex(encodeVariant(gdVec3(1.5, 6.0, -2.5)))).toBe("090000000000c03f0000c040000020c0");
    expect(toHex(encodeVariant(gdColor(0.5, 0.25, 1.0, 1.0)))).toBe("140000000000003f0000803e0000803f0000803f");
    expect(toHex(encodeVariant(new Uint8Array([1, 2, 3])))).toBe("1d0000000300000001020300");
    expect(toHex(encodeVariant(gdPackedStrings(["a", "b"])))).toBe(
      "220000000200000002000000610000000200000062000000"
    );
    expect(toHex(encodeVariant([1, "x"]))).toBe(
      "1c000000020000000200000001000000040000000100000078000000"
    );
    expect(toHex(encodeVariant({ k: 1, s: "v" }))).toBe(
      "1b0000000200000004000000010000006b0000000200000001000000040000000100000073000000040000000100000076000000"
    );
  });

  it("matches exact Godot 4.8 SIMPLIFY_PATH, CONFIRM_PATH, and REMOTE_CALL packets", () => {
    const simp = encodeSimplifyPath(1);
    expect(toHex(simp)).toBe(
      "01623162656433613261326563623236353966623466626561353466363533653300010000004e6574776f726b4d616e6167657200"
    );
    const decSimp = decodeMultiplayerPacket(simp);
    expect(decSimp).toEqual({
      kind: "simplify_path",
      rpcHash: "b1bed3a2a2ecb2659fb4fbea54f653e3",
      nodeCacheId: 1,
      path: "NetworkManager",
    });

    const conf = encodeConfirmPath(1, true);
    expect(toHex(conf)).toBe("020101000000");
    expect(decodeMultiplayerPacket(conf)).toEqual({
      kind: "confirm_path",
      valid: true,
      nodeCacheId: 1,
    });

    // Unconfirmed RPC packet (_rpc_register_profile("Bjorn", "cid_1"))
    const unconfRpc = encodeRemoteCall("_rpc_register_profile", ["Bjorn", "cid_1"], null);
    expect(toHex(unconfRpc)).toBe(
      "20270000800d020400000005000000426a6f726e00000004000000050000006369645f310000004e6574776f726b4d616e6167657200"
    );
    const decUnconf = decodeMultiplayerPacket(unconfRpc);
    expect(decUnconf).toMatchObject({
      kind: "remote_call",
      path: "NetworkManager",
      methodName: "_rpc_register_profile",
      args: ["Bjorn", "cid_1"],
    });

    // Confirmed RPC packet (_rpc_receive_chat_message({...}))
    const confRpc = encodeRemoteCall(
      "_rpc_receive_chat_message",
      [{ sender_id: gdInt(1), sender_name: "Host", text: "hi", time: "12:00", is_system: false }],
      1
    );
    expect(toHex(confRpc)).toBe(
      "000109011b00000005000000040000000900000073656e6465725f69640000000200000001000000040000000b00000073656e6465725f6e616d65000400000004000000486f7374040000000400000074657874040000000200000068690000040000000400000074696d65040000000500000031323a3030000000040000000900000069735f73797374656d0000000100000000000000"
    );
    const decConf = decodeMultiplayerPacket(confRpc);
    expect(decConf).toMatchObject({
      kind: "remote_call",
      nodeCacheId: 1,
      methodName: "_rpc_receive_chat_message",
      args: [{ sender_id: 1, sender_name: "Host", text: "hi", time: "12:00", is_system: false }],
    });

    // Multi-arg compressed INT + Dictionary (_rpc_receive_player_state(1, {"x": 1.5, "fl": 128}))
    const stateRpc = encodeRemoteCall("_rpc_receive_player_state", [gdInt(1), { x: 1.5, fl: 128 }], null);
    expect(toHex(stateRpc)).toBe(
      "20390000800a0202011b00000002000000040000000100000078000000030000000000c03f0400000002000000666c000002000000800000004e6574776f726b4d616e6167657200"
    );
    expect(decodeMultiplayerPacket(stateRpc)).toMatchObject({
      kind: "remote_call",
      methodName: "_rpc_receive_player_state",
      args: [1, { x: 1.5, fl: 128 }],
    });

    // Multi-arg compressed 16-bit & 32-bit INT + BOOL + single PackedByteArray (BYTE_ONLY flag 0x80)
    const state128 = encodeRemoteCall("_rpc_receive_player_state", [128, { x: 1.5 }], null);
    expect(toHex(state128)).toBe(
      "20260000800a024280001b00000001000000040000000100000078000000030000000000c03f4e6574776f726b4d616e6167657200"
    );
    const state100k = encodeRemoteCall("_rpc_receive_player_state", [100000, { x: 1.5 }], null);
    expect(toHex(state100k)).toBe(
      "20280000800a0282a08601001b00000001000000040000000100000078000000030000000000c03f4e6574776f726b4d616e6167657200"
    );
    const actionRpc = encodeRemoteCall("_rpc_play_player_action", [1, 7], null);
    expect(toHex(actionRpc)).toBe("200b0000800802020102074e6574776f726b4d616e6167657200");
    expect(decodeMultiplayerPacket(actionRpc)).toMatchObject({
      kind: "remote_call",
      methodName: "_rpc_play_player_action",
      args: [1, 7],
    });
    const boolRpc = encodeRemoteCall("_rpc_set_sleep_vote", [true], 1);
    expect(decodeMultiplayerPacket(boolRpc)).toMatchObject({
      kind: "remote_call",
      methodName: "_rpc_set_sleep_vote",
      args: [true],
    });
    const byteOnlyRpc = encodeRemoteCall("_rpc_apply_zone_delta_bundle", [new Uint8Array([1, 2, 3])], 1);
    expect(byteOnlyRpc[0]).toBe(0x80);
    expect(decodeMultiplayerPacket(byteOnlyRpc)).toMatchObject({
      kind: "remote_call",
      methodName: "_rpc_apply_zone_delta_bundle",
      args: [new Uint8Array([1, 2, 3])],
    });
  });

  it("unpacks Godot 4.8 DEFLATE ZoneDelta bundles and binary chest snapshots", async () => {
    // Exact hex produced by Godot 4.8 NetworkManager.pack_compressed_payload({"buildings": [], "removed_harvestables": {}})
    const godotDeflate = fromHex(
      "48000000789c936660606002621620e604e2a4d2cc9c94ccbcf462205b860102407222405c949a9b5f969a129f915854965a5c929894935a2c0d55030071a40c90"
    );
    const unpacked = await unpackCompressedPayload(godotDeflate);
    expect(unpacked).toEqual({ buildings: [], removed_harvestables: {} });

    const repacked = await packCompressedPayload({ buildings: [{ uid: "b1" }], removed_harvestables: { "0,0": ["t1"] } });
    expect(await unpackCompressedPayload(repacked)).toEqual({
      buildings: [{ uid: "b1" }],
      removed_harvestables: { "0,0": ["t1"] },
    });

    const chestBytes = packChestItemsBytes([
      { id: "wood", amount: 50 },
      { id: "bronze", amount: 12 },
    ]);
    expect(unpackChestItemsBytes(chestBytes)).toEqual([
      { id: "wood", amount: 50 },
      { id: "bronze", amount: 12 },
    ]);

    // Decode 64-bit float & int Variants sent by Godot
    expect(decodeVariant(fromHex("030001009a9999999999e13f"))).toBeCloseTo(0.55, 6);
  });
});
