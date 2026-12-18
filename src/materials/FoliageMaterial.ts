// TSL Wind-Swaying Foliage & Building Ghost Stability Materials
import * as THREE from "three/webgpu";
import {
  uniform,
  float,
  vec3,
  sin,
  positionLocal,
  positionWorld,
  uv,
  smoothstep,
} from "three/tsl";

export function createFoliageCanopyMaterial(
  colorHex: number
): { material: THREE.MeshStandardNodeMaterial; uTime: { value: number } } {
  const uTime = uniform(0.0);
  const mat = new THREE.MeshStandardNodeMaterial({
    color: colorHex,
    roughness: 0.85,
    metalness: 0.0,
  });

  // Gentle wind sway driven by world position + uTime
  const heightMask = smoothstep(0.0, 1.0, uv().y);
  const sway = sin(
    positionWorld.x.mul(0.35).add(positionWorld.z.mul(0.25)).add(uTime.mul(2.2))
  ).mul(0.14).mul(heightMask);

  mat.positionNode = positionLocal.add(vec3(sway, float(0.0), sway.mul(0.5)));
  return { material: mat, uTime: uTime as unknown as { value: number } };
}

export interface BuildGhostMaterialHandle {
  material: THREE.MeshStandardNodeMaterial;
  setStabilityColor: (hex: number, valid: boolean) => void;
}

export function createBuildGhostMaterial(): BuildGhostMaterialHandle {
  const uColor = uniform(new THREE.Color(0x3a9cff));
  const uOpacity = uniform(0.55);

  const material = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    depthWrite: false,
    roughness: 0.4,
    metalness: 0.1,
  });

  material.colorNode = uColor;
  material.opacityNode = uOpacity;

  return {
    material,
    setStabilityColor(hex: number, valid: boolean) {
      uColor.value.setHex(valid ? hex : 0xd92b2b);
      uOpacity.value = valid ? 0.56 : 0.45;
    },
  };
}
