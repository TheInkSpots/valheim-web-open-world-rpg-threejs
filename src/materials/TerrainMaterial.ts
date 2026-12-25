// TSL Biome Terrain Texture Splatting & Horizon LOD Material (matches Godot terrain_stylized.gdshader)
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
    roughness: 0.88,
    metalness: 0.0,
  });

  // Dual-scale rotated anti-tiling (matches Godot terrain_stylized.gdshader sample_dual)
  const worldUV1 = positionWorld.xz.mul(0.14);
  const worldUV2 = vec2(
    positionWorld.x.mul(0.7986).sub(positionWorld.z.mul(0.6018)).mul(0.041).add(0.37),
    positionWorld.x.mul(0.6018).add(positionWorld.z.mul(0.7986)).mul(0.041).add(0.19)
  );

  const terrainColor = Fn(() => {
    // aBiomeData: vec4(biomeA_idx, biomeB_idx, biomeBlend 0..1, hoePath 0..1)
    const biomeData = attribute("aBiomeData", "vec4");
    const layerA = biomeData.x.round();
    const layerB = biomeData.y.round();
    const biomeBlend = biomeData.z.clamp(0.0, 1.0);
    const pathWeight = biomeData.w.clamp(0.0, 1.0);

    const dualMix = smoothstep(
      0.25,
      0.75,
      positionWorld.x.mul(0.028).sin().mul(positionWorld.z.mul(0.024).cos()).mul(0.5).add(0.5)
    ).mul(0.42);

    // 1. Sample primary and secondary biome layers with dual-scale anti-tiling
    const colA = mix(
      texture(biomeAlbedoArray, worldUV1).depth(layerA).rgb,
      texture(biomeAlbedoArray, worldUV2).depth(layerA).rgb,
      dualMix
    );
    const colB = mix(
      texture(biomeAlbedoArray, worldUV1).depth(layerB).rgb,
      texture(biomeAlbedoArray, worldUV2).depth(layerB).rgb,
      dualMix
    );
    let baseColor = mix(colA, colB, biomeBlend);

    // 2. Shoreline sand rim (y in -0.5..1.5)
    const sandCol = texture(biomeAlbedoArray, worldUV1).depth(float(5)).rgb;
    const sandBand = float(1.0).sub(smoothstep(0.0, 1.6, positionWorld.y.sub(0.15).abs())).mul(0.65);
    baseColor = mix(baseColor, sandCol, sandBand);

    // 3. Snow hills cap above alpine snow line (y > 24m) on non-cliff slopes
    const snowCol = mix(
      texture(biomeAlbedoArray, worldUV1.mul(0.9)).depth(float(3)).rgb,
      texture(biomeAlbedoArray, worldUV2.mul(0.9)).depth(float(3)).rgb,
      dualMix
    );
    const alpineSnow = smoothstep(24.0, 32.0, positionWorld.y).mul(smoothstep(0.54, 0.80, normalWorld.y));
    baseColor = mix(baseColor, snowCol, alpineSnow);

    // 4. Blend player-created Hoe dirt paths (Layer 10)
    const pathCol = texture(biomeAlbedoArray, worldUV1.mul(1.15)).depth(float(10)).rgb;
    baseColor = mix(baseColor, pathCol, pathWeight);

    // 5. Anti-stretch steep cliff rock blending (Layer 9)
    const cliffUV = vec2(
      positionWorld.x.add(positionWorld.z).mul(0.14),
      positionWorld.y.mul(0.18)
    );
    const cliffCol = texture(biomeAlbedoArray, cliffUV).depth(float(9)).rgb;
    const slopeMask = float(1.0).sub(smoothstep(0.54, 0.78, normalWorld.y));
    baseColor = mix(baseColor, cliffCol, slopeMask.mul(0.94));

    // 6. Gentle macro variation & wet shoreline darkening
    const macroTint = float(0.92).add(
      positionWorld.x.mul(0.021).sin().mul(positionWorld.z.mul(0.019).cos()).mul(0.08)
    );
    const shoreWet = float(1.0).sub(smoothstep(-0.25, 1.5, positionWorld.y));
    const wetScale = mix(float(1.0), float(0.68), shoreWet);

    return baseColor.mul(macroTint).mul(wetScale);
  });

  material.colorNode = terrainColor();
  return material;
}

export function createHorizonTerrainMaterial(
  biomeAlbedoArray: THREE.DataArrayTexture
): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: 0.94,
    metalness: 0.0,
  });

  const worldUV = positionWorld.xz.mul(0.1);
  material.colorNode = Fn(() => {
    const biomeData = attribute("aBiomeData", "vec4");
    const layerA = biomeData.x.round();
    let col = texture(biomeAlbedoArray, worldUV).depth(layerA).rgb;
    const snowCol = texture(biomeAlbedoArray, worldUV).depth(float(3)).rgb;
    const alpineSnow = smoothstep(24.0, 32.0, positionWorld.y).mul(smoothstep(0.54, 0.80, normalWorld.y));
    col = mix(col, snowCol, alpineSnow);
    const cliffCol = texture(biomeAlbedoArray, worldUV).depth(float(9)).rgb;
    const slopeMask = float(1.0).sub(smoothstep(0.54, 0.78, normalWorld.y));
    return mix(col, cliffCol, slopeMask.mul(0.92));
  })();
  return material;
}
