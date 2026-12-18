// TSL Gerstner Ocean Shader synchronized with shared/oceanCpu.ts (Tech_spec.md Part 2 §2)
import * as THREE from "three/webgpu";
import {
  Fn,
  uniform,
  float,
  vec3,
  sin,
  cos,
  dot,
  normalize,
  cross,
  mix,
  smoothstep,
  pow,
  positionLocal,
  positionWorld,
  cameraPosition,
} from "three/tsl";
import { OCEAN_WAVES } from "../shared/oceanWaves";

export interface OceanMaterialHandle {
  material: THREE.MeshStandardNodeMaterial;
  uWorldTime: { value: number };
  uStormIntensity: { value: number };
}

export function createOceanMaterial(): OceanMaterialHandle {
  const uWorldTime = uniform(0.0);
  const uStormIntensity = uniform(0.35);

  const material = new THREE.MeshStandardNodeMaterial({
    roughness: 0.18,
    metalness: 0.06,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });

  const dispXParts = [];
  const dispYParts = [];
  const dispZParts = [];
  const tangentParts = [vec3(1.0, 0.0, 0.0) as ReturnType<typeof cross>];
  const binormalParts = [vec3(0.0, 0.0, 1.0) as ReturnType<typeof cross>];

  const wx = positionWorld.x;
  const wz = positionWorld.z;

  for (const w of OCEAN_WAVES) {
    const kVal = (Math.PI * 2) / w.wavelength;
    const cVal = Math.sqrt(9.81 / kVal) * w.speed;
    const k = float(kVal);
    const c = float(cVal);
    const dX = float(w.dirX);
    const dZ = float(w.dirZ);
    const q = float(w.steepness).mul(uStormIntensity);
    const a = q.div(k);

    const phase = k.mul(dX.mul(wx).add(dZ.mul(wz)).sub(c.mul(uWorldTime)));
    const cosP = cos(phase);
    const sinP = sin(phase);

    dispXParts.push(dX.mul(a.mul(cosP)));
    dispYParts.push(a.mul(sinP));
    dispZParts.push(dZ.mul(a.mul(cosP)));

    tangentParts.push(
      vec3(
        dX.mul(dX).mul(q.mul(sinP)).negate(),
        dX.mul(q.mul(cosP)),
        dX.mul(dZ).mul(q.mul(sinP)).negate()
      )
    );
    binormalParts.push(
      vec3(
        dX.mul(dZ).mul(q.mul(sinP)).negate(),
        dZ.mul(q.mul(cosP)),
        dZ.mul(dZ).mul(q.mul(sinP)).negate()
      )
    );
  }

  const dispX = dispXParts.reduce((acc, n) => acc.add(n));
  const dispY = dispYParts.reduce((acc, n) => acc.add(n));
  const dispZ = dispZParts.reduce((acc, n) => acc.add(n));
  const tangent = tangentParts.reduce((acc, n) => acc.add(n));
  const binormal = binormalParts.reduce((acc, n) => acc.add(n));

  const waveNormal = normalize(cross(binormal, tangent));
  const crestHeight = dispY;

  material.positionNode = positionLocal.add(vec3(dispX, dispY, dispZ));
  material.normalNode = waveNormal;

  material.colorNode = Fn(() => {
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(float(1.0).sub(dot(viewDir, waveNormal).clamp(0.0, 1.0)), 4.0);

    const deepColor = vec3(0.03, 0.14, 0.22);
    const skyTint = vec3(0.28, 0.48, 0.58);
    const foamColor = vec3(0.88, 0.93, 0.96);

    const foamMask = smoothstep(
      float(0.85).mul(uStormIntensity).add(0.25),
      float(1.9).mul(uStormIntensity).add(0.45),
      crestHeight
    );

    const waterCol = mix(deepColor, skyTint, fresnel.mul(0.75));
    return mix(waterCol, foamColor, foamMask.mul(0.82));
  })();

  return { material, uWorldTime, uStormIntensity };
}
