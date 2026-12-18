// shared/oceanWaves.ts — Imported by both TSL shader builder and Rapier3D buoyancy
export interface GerstnerWave {
  dirX: number;
  dirZ: number;
  steepness: number; // Q (keep sum of steepnesses <= 0.85 to prevent loops)
  wavelength: number; // Meters
  speed: number;
}

export const OCEAN_WAVES: readonly GerstnerWave[] = [
  { dirX: 0.85, dirZ: 0.52, steepness: 0.28, wavelength: 42.0, speed: 1.0 },
  { dirX: -0.45, dirZ: 0.89, steepness: 0.22, wavelength: 26.0, speed: 1.15 },
  { dirX: 0.20, dirZ: -0.98, steepness: 0.16, wavelength: 14.5, speed: 1.3 },
  { dirX: -0.92, dirZ: -0.39, steepness: 0.12, wavelength: 8.2, speed: 1.45 },
];
