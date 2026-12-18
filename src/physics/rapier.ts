// Universal Rapier3D loader using @dimforge/rapier3d-compat (clean ES exports across Browser, Workers & Node)
import * as RAPIER from "@dimforge/rapier3d-compat";

export type RapierModule = typeof RAPIER;

let initialized = false;

export async function loadRapier(): Promise<RapierModule> {
  if (!initialized) {
    await RAPIER.init();
    initialized = true;
  }
  return RAPIER;
}
