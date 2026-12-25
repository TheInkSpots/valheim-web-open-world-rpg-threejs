// Procedural crisp 128x128 pixel-art textures & DataArrayTexture (README §5, Tech_spec Part 2 §1)
import * as THREE from "three/webgpu";
import { splitmix32 } from "../shared/prng";

const TEX_SIZE = 256;

function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function paintPixelLayer(
  dst: Uint8Array,
  offset: number,
  seed: number,
  baseHex: number,
  accentHex: number,
  pattern: "grass" | "forest" | "mud" | "snow" | "plains" | "sand" | "moss" | "ash" | "ice" | "cliff" | "path" | "stone"
): void {
  const rng = splitmix32(seed);
  const [br, bg, bb] = hexToRgb(baseHex);
  const [ar, ag, ab] = hexToRgb(accentHex);

  // Coarse 32x32 pixel-art blocks scaled cleanly into 128x128 (4x4 texels per art pixel)
  const blockSize = 4;
  const grid = TEX_SIZE / blockSize;
  const gridBuf = new Uint8Array(grid * grid * 4);

  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const i = (y * grid + x) * 4;
      const n = rng();
      let mixT = n * 0.28;

      if (pattern === "grass" || pattern === "plains" || pattern === "moss") {
        if ((x * 7 + y * 13) % 19 === 0 || n > 0.84) mixT = 0.72;
      } else if (pattern === "forest") {
        if ((x + y) % 5 === 0 && n > 0.55) mixT = 0.65;
      } else if (pattern === "cliff" || pattern === "stone") {
        const band = Math.abs(((y + ((x >> 2) % 3)) % 8) - 4) / 4;
        mixT = 0.25 + band * 0.45 + n * 0.2;
      } else if (pattern === "path") {
        mixT = n > 0.7 ? 0.68 : 0.2 + n * 0.2;
      } else if (pattern === "ash") {
        mixT = n > 0.91 ? 0.92 : n * 0.3;
      }

      const jitter = (rng() - 0.5) * 14;
      gridBuf[i] = Math.max(0, Math.min(255, Math.round(br * (1 - mixT) + ar * mixT + jitter)));
      gridBuf[i + 1] = Math.max(0, Math.min(255, Math.round(bg * (1 - mixT) + ag * mixT + jitter)));
      gridBuf[i + 2] = Math.max(0, Math.min(255, Math.round(bb * (1 - mixT) + ab * mixT + jitter)));
      gridBuf[i + 3] = 255;
    }
  }

  for (let y = 0; y < TEX_SIZE; y++) {
    const gy = Math.floor(y / blockSize);
    for (let x = 0; x < TEX_SIZE; x++) {
      const gx = Math.floor(x / blockSize);
      const srcI = (gy * grid + gx) * 4;
      const dstI = offset + (y * TEX_SIZE + x) * 4;
      dst[dstI] = gridBuf[srcI];
      dst[dstI + 1] = gridBuf[srcI + 1];
      dst[dstI + 2] = gridBuf[srcI + 2];
      dst[dstI + 3] = 255;
    }
  }
}

export interface GameTextureSet {
  biomeArray: THREE.DataArrayTexture;
  woodTex: THREE.DataTexture;
  barkTex: THREE.DataTexture;
  thatchTex: THREE.DataTexture;
  stoneTex: THREE.DataTexture;
  smokeTex: THREE.DataTexture;
  sailTex: THREE.DataTexture;
}

function makePixelTexture(
  seed: number,
  baseHex: number,
  accentHex: number,
  pattern: "planks" | "bark" | "thatch" | "stone" | "sail"
): THREE.DataTexture {
  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const rng = splitmix32(seed);
  const [br, bg, bb] = hexToRgb(baseHex);
  const [ar, ag, ab] = hexToRgb(accentHex);

  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const px = Math.floor(x / 4);
      const py = Math.floor(y / 4);
      const i = (y * TEX_SIZE + x) * 4;
      let t = ((px * 31 + py * 17) % 11) / 22;

      if (pattern === "planks") {
        const seam = y % 32 < 3;
        t = seam ? 0.95 : 0.15 + ((Math.sin(x * 0.15 + py) * 0.5 + 0.5) * 0.3);
      } else if (pattern === "bark") {
        t = x % 12 < 3 ? 0.85 : 0.2 + ((y * 5 + x) % 7) * 0.05;
      } else if (pattern === "thatch") {
        t = (x + y) % 8 < 3 ? 0.78 : 0.15;
      } else if (pattern === "stone") {
        const row = Math.floor(y / 32);
        const mort = y % 32 < 3 || (x + row * 16) % 32 < 3;
        t = mort ? 0.9 : 0.25 + (rng() * 0.15);
      } else if (pattern === "sail") {
        // Nordic red-and-cream vertical striped sail
        t = Math.floor(x / 32) % 2 === 0 ? 0.08 : 0.88;
      }

      data[i] = Math.round(br * (1 - t) + ar * t);
      data[i + 1] = Math.round(bg * (1 - t) + ag * t);
      data[i + 2] = Math.round(bb * (1 - t) + ab * t);
      data[i + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeSoftSmokeTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const dist = Math.hypot(dx, dy) * 2;
      const alpha = Math.max(0, 1 - dist * dist);
      // Slight pixel-art dither feel
      const quantized = Math.round(alpha * 8) / 8;
      const i = (y * size + x) * 4;
      data[i] = 175;
      data[i + 1] = 172;
      data[i + 2] = 168;
      data[i + 3] = Math.round(quantized * 170);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createGameTextureSet(): GameTextureSet {
  const layers = 12;
  const layerBytes = TEX_SIZE * TEX_SIZE * 4;
  const buffer = new Uint8Array(layerBytes * layers);

  const specs: Array<[number, number, Parameters<typeof paintPixelLayer>[5]]> = [
    [0x4f7a38, 0x6ea149, "grass"],   // 0: Meadows
    [0x2b4227, 0x3f5932, "forest"],  // 1: Black Forest
    [0x3a402c, 0x262b1f, "mud"],     // 2: Swamp
    [0xdde7ef, 0xb8cad8, "snow"],    // 3: Mountain
    [0xb09946, 0x8f7b30, "plains"],  // 4: Plains
    [0xc4b07e, 0xa89262, "sand"],    // 5: Ocean seabed / shore sand
    [0x434866, 0x5c6859, "moss"],    // 6: Mistlands
    [0x2b1d1b, 0xc94a1f, "ash"],     // 7: Ashlands
    [0xcce8f8, 0x8cb8d8, "ice"],     // 8: Deep North
    [0x595e66, 0x3d4147, "cliff"],   // 9: Steep cliff granite
    [0x6e5237, 0x543c26, "path"],    // 10: Hoe dirt path
    [0x767a80, 0x56595e, "stone"],   // 11: Stone road / plaza
  ];

  for (let i = 0; i < layers; i++) {
    const [baseHex, accentHex, pat] = specs[i];
    paintPixelLayer(buffer, i * layerBytes, 1000 + i * 77, baseHex, accentHex, pat);
  }

  const biomeArray = new THREE.DataArrayTexture(buffer, TEX_SIZE, TEX_SIZE, layers);
  biomeArray.format = THREE.RGBAFormat;
  biomeArray.type = THREE.UnsignedByteType;
  biomeArray.magFilter = THREE.LinearFilter;
  biomeArray.minFilter = THREE.LinearMipmapLinearFilter;
  biomeArray.generateMipmaps = true;
  biomeArray.wrapS = THREE.RepeatWrapping;
  biomeArray.wrapT = THREE.RepeatWrapping;
  biomeArray.colorSpace = THREE.SRGBColorSpace;
  biomeArray.needsUpdate = true;

  // Hydrate biome layers from Godot's photo-scanned PBR terrain PNGs (async, zero stall at boot)
  if (typeof window !== "undefined" && typeof Image !== "undefined" && typeof document !== "undefined") {
    hydrateTerrainArrayFromPngs(biomeArray, buffer, layerBytes);
  }

  return {
    biomeArray,
    woodTex: makePixelTexture(201, 0x916336, 0x623f1f, "planks"),
    barkTex: makePixelTexture(202, 0x543c29, 0x332215, "bark"),
    thatchTex: makePixelTexture(203, 0xa88a4a, 0x735b29, "thatch"),
    stoneTex: makePixelTexture(204, 0x777b80, 0x45484d, "stone"),
    smokeTex: makeSoftSmokeTexture(),
    sailTex: makePixelTexture(205, 0xf2e4cc, 0x9c2824, "sail"),
  };
}

function hydrateTerrainArrayFromPngs(
  biomeArray: THREE.DataArrayTexture,
  buffer: Uint8Array,
  layerBytes: number
): void {
  // Maps each biome DataArrayTexture slice to Godot's photo-scanned Poly Haven terrain PNG + biome tint
  const layerSources: Array<{
    file: string;
    tint: [number, number, number];
  }> = [
    { file: "grass_albedo.png", tint: [1.0, 1.04, 0.94] },      // 0: Meadows
    { file: "forest_albedo.png", tint: [0.88, 0.96, 0.84] },    // 1: Black Forest
    { file: "forest_albedo.png", tint: [0.58, 0.64, 0.46] },    // 2: Swamp
    { file: "snow_albedo.png", tint: [1.0, 1.02, 1.06] },       // 3: Mountain snow
    { file: "grass_albedo.png", tint: [1.26, 1.06, 0.62] },     // 4: Plains golden grass
    { file: "path_albedo.png", tint: [1.18, 1.08, 0.84] },      // 5: Shoreline sand
    { file: "forest_albedo.png", tint: [0.76, 0.72, 1.05] },    // 6: Mistlands
    { file: "rock_albedo.png", tint: [0.52, 0.34, 0.30] },      // 7: Ashlands
    { file: "snow_albedo.png", tint: [0.84, 0.96, 1.12] },      // 8: Deep North ice-snow
    { file: "rock_albedo.png", tint: [0.95, 0.96, 1.0] },       // 9: Steep cliff rock
    { file: "path_albedo.png", tint: [0.96, 0.90, 0.82] },      // 10: Hoe dirt path
    { file: "rock_albedo.png", tint: [1.05, 1.05, 1.06] },      // 11: Stone plaza
  ];

  const uniqueFiles = [...new Set(layerSources.map((s) => s.file))];
  const canvas = document.createElement("canvas");
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;

  for (const file of uniqueFiles) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
      ctx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
      const src = ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data;
      for (let layerIdx = 0; layerIdx < layerSources.length; layerIdx++) {
        const spec = layerSources[layerIdx];
        if (spec.file !== file) continue;
        const [tr, tg, tb] = spec.tint;
        const baseOff = layerIdx * layerBytes;
        for (let p = 0; p < layerBytes; p += 4) {
          buffer[baseOff + p] = Math.min(255, Math.round(src[p] * tr));
          buffer[baseOff + p + 1] = Math.min(255, Math.round(src[p + 1] * tg));
          buffer[baseOff + p + 2] = Math.min(255, Math.round(src[p + 2] * tb));
          buffer[baseOff + p + 3] = 255;
        }
      }
      biomeArray.needsUpdate = true;
    };
    img.src = `./assets/textures/terrain/${file}`;
  }
}
