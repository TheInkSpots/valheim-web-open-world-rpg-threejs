// TSL Biome Terrain Texture Splatting & Horizon LOD Material (Tech_spec.md Part 2 §1)
import * as THREE from "three/webgpu";
import {
  Fn,
  attribute,
  float,
  vec2,
  texture,
  mix,
  smoothstep,
  positionWorld,
  normalWorld,
} from "three/tsl";

export function createBiomeTerrainMaterial(
  biomeAlbedoArray: THREE.DataArrayTexture
): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: 0.92,
    metalness: 0.0,
  });

  // Tile every 4 meters in world space so adjacent 64m chunks align seamlessly
  const worldUV = positionWorld.xz.mul(0.25);

  const terrainColor = Fn(() => {
    // aBiomeData: vec4(biomeA_idx, biomeB_idx, biomeBlend 0..1, hoePath 0..1)
    const biomeData = attribute("aBiomeData", "vec4");
    const layerA = biomeData.x.round();
    const layerB = biomeData.y.round();
    const biomeBlend = biomeData.z.clamp(0.0, 1.0);
    const pathWeight = biomeData.w.clamp(0.0, 1.0);

    // 1. Sample primary and secondary biome layers from DataArrayTexture
    const colA = texture(biomeAlbedoArray, worldUV).depth(layerA).rgb;
    const colB = texture(biomeAlbedoArray, worldUV).depth(layerB).rgb;
    let baseColor = mix(colA, colB, biomeBlend);

    // 2. Blend player-created Hoe dirt paths (Layer 10)
    const pathCol = texture(biomeAlbedoArray, worldUV).depth(float(10)).rgb;
    baseColor = mix(baseColor, pathCol, pathWeight);

    // 3. Anti-stretch slope cliff rock blending (Layer 9)
    const cliffUV = vec2(
      positionWorld.x.add(positionWorld.z).mul(0.2),
      positionWorld.y.mul(0.25)
    );
    const cliffCol = texture(biomeAlbedoArray, cliffUV).depth(float(9)).rgb;

    const slopeMask = float(1.0).sub(smoothstep(0.55, 0.82, normalWorld.y));
    baseColor = mix(baseColor, cliffCol, slopeMask);

    // 4. Subtle macro tint variation to break up 4m tiling repetition
    const macroTint = float(0.92).add(
      positionWorld.x.mul(0.05).sin().mul(positionWorld.z.mul(0.05).cos()).mul(0.08)
    );

    return baseColor.mul(macroTint);
  });

  material.colorNode = terrainColor();
  return material;
}

export function createHorizonTerrainMaterial(
  biomeAlbedoArray: THREE.DataArrayTexture
): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: 0.95,
    metalness: 0.0,
  });

  const worldUV = positionWorld.xz.mul(0.125);
  material.colorNode = Fn(() => {
    const biomeData = attribute("aBiomeData", "vec4");
    const layerA = biomeData.x.round();
    const col = texture(biomeAlbedoArray, worldUV).depth(layerA).rgb;
    const cliffCol = texture(biomeAlbedoArray, worldUV).depth(float(9)).rgb;
    const slopeMask = float(1.0).sub(smoothstep(0.55, 0.82, normalWorld.y));
    return mix(col, cliffCol, slopeMask);
  })();
  return material;
}
