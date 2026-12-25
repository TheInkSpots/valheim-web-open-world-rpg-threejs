// Deterministic PRNG & Seed Hashing — matches Godot SaveManager.hash_seed_string() bit-for-bit

export function hashSeedString(seedStr: string): number {
  const trimmed = seedStr.trim() || "VALHEIM";
  if (/^-?\d+$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    if (Number.isSafeInteger(n)) return n;
  }
  // Exact match of Godot SaveManager.hash_seed_string() 64-bit signed FNV-1a
  let h = 1469598103934665603n;
  const prime = 1099511628211n;
  const mask64 = 0xffffffffffffffffn;
  for (let i = 0; i < trimmed.length; i++) {
    h = ((h ^ BigInt(trimmed.charCodeAt(i))) * prime) & mask64;
  }
  // Signed 64-bit abs(h) & 0x7FFFFFFF (matches Godot GDScript `absi(h) & 0x7FFFFFFF`)
  const signed = h >= 0x8000000000000000n ? h - 0x10000000000000000n : h;
  const absVal = signed < 0n ? -signed : signed;
  return Number(absVal & 0x7fffffffn);
}

export function splitmix32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let t = state ^ (state >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t = t ^ (t >>> 15);
    t = Math.imul(t, 0x735a2d97);
    t = t ^ (t >>> 15);
    return (t >>> 0) / 4294967296;
  };
}

export function hashCoords(seed: number, x: number, z: number, salt = 0): number {
  let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(salt, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
