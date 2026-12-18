import { describe, expect, it } from "vitest";
import {
  MATERIAL_SPECS,
  StructuralIntegrityGraph,
} from "../src/gameplay/BuildingSystem";
import { MaterialTier } from "../src/shared/gameData";

describe("Structural Integrity Max-Heap Graph", () => {
  it("grounds foundation at maxSupport and collapses unsupported stone horizontal overhangs", () => {
    const graph = new StructuralIntegrityGraph();

    // Stone pillar grounded at y=0
    graph.addNode(
      {
        zdoId: 1,
        tier: MaterialTier.Stone,
        pos: { x: 0, y: 0, z: 0 },
        isGrounded: true,
        support: 0,
        neighbors: new Set(),
        collapseTimer: -1,
      },
      []
    );
    expect(graph.getNode(1)!.support).toBe(MATERIAL_SPECS[MaterialTier.Stone].maxSupport);

    // Unsupported stone block attached horizontally at x=2, y=0 (stone horizontalLoss = 1.0)
    const unstable = graph.addNode(
      {
        zdoId: 2,
        tier: MaterialTier.Stone,
        pos: { x: 2, y: 0, z: 0 },
        isGrounded: false,
        support: 0,
        neighbors: new Set(),
        collapseTimer: -1,
      },
      [1]
    );
    expect(unstable).toContain(2);
    expect(graph.getNode(2)!.support).toBe(0);
    expect(graph.getNode(2)!.collapseTimer).toBeGreaterThanOrEqual(0.8);
    expect(graph.getNode(2)!.collapseTimer).toBeLessThanOrEqual(2.2);
  });

  it("propagates optimal support across mixed Wood-Iron & Wood structures and triggers cascading collapse on pillar removal", () => {
    const graph = new StructuralIntegrityGraph();

    // Grounded Stone -> Wood-Iron beam -> Wood floor far from ground
    graph.addNode(
      {
        zdoId: 10,
        tier: MaterialTier.Stone,
        pos: { x: 0, y: 0, z: 0 },
        isGrounded: true,
        support: 0,
        neighbors: new Set(),
        collapseTimer: -1,
      },
      []
    );
    graph.addNode(
      {
        zdoId: 11,
        tier: MaterialTier.WoodIron,
        pos: { x: 0, y: 2, z: 0 },
        isGrounded: false,
        support: 0,
        neighbors: new Set(),
        collapseTimer: -1,
      },
      [10]
    );
    const unstableBefore = graph.addNode(
      {
        zdoId: 12,
        tier: MaterialTier.Wood,
        pos: { x: 2, y: 2, z: 0 },
        isGrounded: false,
        support: 0,
        neighbors: new Set(),
        collapseTimer: -1,
      },
      [11]
    );
    expect(unstableBefore.length).toBe(0);
    // Wood attached to Wood-Iron clamps to Wood maxSupport (100)
    expect(graph.getNode(12)!.support).toBe(100);

    // Knock out grounded base stone pillar 10 -> 11 & 12 become unstable
    const newlyUnstable = graph.removeNode(10);
    expect(newlyUnstable).toContain(11);
    expect(newlyUnstable).toContain(12);
    expect(graph.getNode(12)!.collapseTimer).toBeGreaterThanOrEqual(0.8);
  });
});
