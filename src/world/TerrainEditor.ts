// Real-Time Hoe / Pickaxe Terrain Deformation & 200ms Debounced Rapier Heightfield Rebuild (Tech_spec Part 1 §4)
import * as THREE from "three/webgpu";
import {
  VERT_COUNT,
  ZONE_SIZE,
  ZONE_VERTS,
} from "../shared/terrainMath";
import { ZoneStreamer } from "./ZoneStreamer";

export class TerrainEditor {
  private dirtyPhysicsZones = new Map<string, number>(); // key -> timestamp when marked dirty

  constructor(private streamer: ZoneStreamer) {}

  /**
   * Modifies terrain around (wx, wz):
   * mode "lower" (Pickaxe): lowers vertices toward targetY - 0.6m
   * mode "level" (Hoe): flattens vertices toward targetY
   * mode "raise" (Hoe): raises vertices toward targetY + 0.6m
   * mode "path" (Hoe): paints Layer 10 dirt path
   */
  public applyEdit(
    wx: number,
    wz: number,
    targetY: number,
    mode: "lower" | "level" | "raise" | "path",
    radius = 2.6
  ): number {
    // Pad zone bounds by +-1 so shared seam vertices at row/col 0 or 64 stay synchronized across chunks
    const minZoneX = Math.floor((wx - radius) / ZONE_SIZE) - 1;
    const maxZoneX = Math.floor((wx + radius) / ZONE_SIZE) + 1;
    const minZoneZ = Math.floor((wz - radius) / ZONE_SIZE) - 1;
    const maxZoneZ = Math.floor((wz + radius) / ZONE_SIZE) + 1;
    let modifiedVerts = 0;

    for (let zx = minZoneX; zx <= maxZoneX; zx++) {
      for (let zz = minZoneZ; zz <= maxZoneZ; zz++) {
        const key = `${zx},${zz}`;
        const chunk = this.streamer.getDetailChunk(key);
        if (!chunk) continue;

        let rec = this.streamer.zoneHeightDeltas.get(key);
        if (!rec) {
          rec = { deltas: new Map(), pathWeights: new Float32Array(VERT_COUNT) };
          this.streamer.zoneHeightDeltas.set(key, rec);
        }

        const posAttr = chunk.geometry.getAttribute("position") as THREE.BufferAttribute;
        const bioAttr = chunk.geometry.getAttribute("aBiomeData") as THREE.BufferAttribute;
        let touchedHeight = false;

        for (let row = 0; row < ZONE_VERTS; row++) {
          for (let col = 0; col < ZONE_VERTS; col++) {
            const vx = zx * ZONE_SIZE + col;
            const vz = zz * ZONE_SIZE + row;
            const d = Math.hypot(vx - wx, vz - wz);
            if (d > radius) continue;

            const falloff = 1 - d / radius;
            const rowIdx = row * ZONE_VERTS + col;

            if (mode === "path") {
              const prevW = rec.pathWeights[rowIdx];
              const nextW = Math.min(1, prevW + falloff * 0.85);
              rec.pathWeights[rowIdx] = nextW;
              bioAttr.setW(rowIdx, nextW);
              modifiedVerts++;
              continue;
            }

            const [baseH] = this.streamer.sampler.sampleBiomeAndHeight(vx, vz);
            const curH = posAttr.getY(rowIdx);
            const goalH =
              mode === "lower"
                ? curH - 0.55 * falloff
                : mode === "raise"
                  ? curH + 0.55 * falloff
                  : curH + (targetY - curH) * falloff * 0.75;

            const deltaMeters = Math.max(-8.0, Math.min(8.0, goalH - baseH));
            const deltaCm = Math.round(deltaMeters * 100);
            const clampedH = baseH + deltaCm / 100;

            rec.deltas.set(rowIdx, deltaCm);
            posAttr.setY(rowIdx, clampedH);
            if (chunk.rapierHeights) {
              chunk.rapierHeights[col * ZONE_VERTS + row] = clampedH;
            }
            touchedHeight = true;
            modifiedVerts++;
          }
        }

        if (mode === "path") {
          bioAttr.needsUpdate = true;
        }
        if (touchedHeight) {
          posAttr.needsUpdate = true;
          chunk.geometry.computeVertexNormals();
          if (!this.dirtyPhysicsZones.has(key)) {
            this.dirtyPhysicsZones.set(key, performance.now());
          }
        }
      }
    }

    return modifiedVerts;
  }

  /** Debounces Rapier Heightfield rebuilds to 200ms (5 Hz) while keeping visuals 60 FPS */
  public update(nowMs = performance.now()): void {
    for (const [key, markedAt] of [...this.dirtyPhysicsZones.entries()]) {
      if (nowMs - markedAt >= 200) {
        this.dirtyPhysicsZones.delete(key);
        const chunk = this.streamer.getDetailChunk(key);
        if (chunk?.rapierHeights && this.streamer.physicsStreamer.hasZone(key)) {
          this.streamer.physicsStreamer.mountTerrainZone(
            chunk.zoneX,
            chunk.zoneZ,
            chunk.rapierHeights
          );
        }
      }
    }
  }
}
