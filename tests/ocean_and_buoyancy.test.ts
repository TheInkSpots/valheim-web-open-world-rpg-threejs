import { describe, expect, it } from "vitest";
import { evalRawGerstner, sampleOceanHeight } from "../src/shared/oceanCpu";
import {
  SHIP_CONFIGS,
  ShipBuoyancyController,
  computeSailThrust,
} from "../src/physics/ShipBuoyancy";
import { loadRapier } from "../src/physics/rapier";

describe("Synchronized Gerstner Waves & Ship Buoyancy Physics", () => {
  it("2-step fixed-point inversion matches forward displaced GPU Gerstner wave height within 0.02m", () => {
    const out = { dx: 0, dy: 0, dz: 0 };
    for (const storm of [0.2, 0.55, 1.0]) {
      for (const t of [0, 3.7, 19.4]) {
        for (const [ux, uz] of [
          [10, 15],
          [-42, 88],
          [120, -64],
        ]) {
          // GPU evaluates at undisplaced (ux, uz) and renders crest at (ux + dx, dy, uz + dz)
          evalRawGerstner(ux, uz, t, storm, out);
          const worldX = ux + out.dx;
          const worldZ = uz + out.dz;
          const sampledY = sampleOceanHeight(worldX, worldZ, t, storm);
          expect(Math.abs(sampledY - out.dy)).toBeLessThan(0.02);
        }
      }
    }
  });

  it("zeroes sail thrust in 45-degree headwind dead-zone while oars still propel forward", () => {
    const cfg = SHIP_CONFIGS.longship;
    // Ship pointing +Z (0, 1), wind blowing from +Z toward -Z (0, -1) -> headwind dot = -1
    const dead = computeSailThrust(3, 0, 1, 0, -1, cfg);
    expect(dead.isDeadzone).toBe(true);
    expect(dead.thrust).toBe(0);

    // Oars work even directly into headwind
    const oars = computeSailThrust(1, 0, 1, 0, -1, cfg);
    expect(oars.isDeadzone).toBe(false);
    expect(oars.thrust).toBe(cfg.paddleForce);

    // Tailwind (0, 1) gives full sail thrust
    const tail = computeSailThrust(3, 0, 1, 0, 1, cfg);
    expect(tail.isDeadzone).toBe(false);
    expect(tail.thrust).toBeCloseTo(cfg.sailForce, 1);

    // Lateral keel drag > 8x forward drag
    expect(cfg.lateralDrag / cfg.forwardDrag).toBeGreaterThan(8);
  });

  it("simulates stable Rapier3D Longship buoyancy over Gerstner waves", async () => {
    const R = await loadRapier();
    const world = new R.World({ x: 0, y: -19.6, z: 0 });
    const cfg = SHIP_CONFIGS.longship;

    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(0, 0.2, 0)
        .setAdditionalMass(cfg.mass)
        .setLinearDamping(0.25)
        .setAngularDamping(1.8)
    );
    world.createCollider(
      R.ColliderDesc.cuboid(cfg.halfExtents[0], cfg.halfExtents[1], cfg.halfExtents[2]).setDensity(0.01),
      body
    );

    const ctrl = new ShipBuoyancyController(body, cfg);
    ctrl.sailState = 3;

    let time = 0;
    for (let step = 0; step < 180; step++) {
      time += 1 / 60;
      ctrl.step(time, 0.4, 0, 1);
      world.step();
    }

    const finalPos = body.translation();
    expect(finalPos.y).toBeGreaterThan(-2.0);
    expect(finalPos.y).toBeLessThan(3.0);
    expect(finalPos.z).toBeGreaterThan(1.0); // Moved forward with tailwind
    expect(ctrl.lastDiagnostics.submergedCount).toBeGreaterThan(0);
    world.free();
  });
});
