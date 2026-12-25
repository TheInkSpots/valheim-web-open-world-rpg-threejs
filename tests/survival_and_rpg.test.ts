import { describe, expect, it } from "vitest";
import {
  CREATURES,
  DamageType,
  FORSAKEN_BOSSES,
  ITEMS,
  RECIPES,
  SkillId,
} from "../src/shared/gameData";
import {
  StatsAndSkills,
  computeArmorMitigation,
  computeTypedDamage,
} from "../src/gameplay/StatsAndSkills";
import { InventoryAndCrafting } from "../src/gameplay/InventoryAndCrafting";
import { PlayerController } from "../src/gameplay/PlayerController";
import * as THREE from "three/webgpu";

describe("Survival Crafting DAG, 3-Slot Food, RPG Modifier Stack & Combat Balance", () => {
  it("verifies all recipes are reachable from gatherable world resources without self-loops", () => {
    const obtainable = new Set<string>([
      "wood",
      "stone",
      "flint",
      "resin",
      "feathers",
      "leather_scraps",
      "deer_hide",
      "core_wood",
      "copper_ore",
      "tin_ore",
      "scrap_iron",
      "silver_ore",
      "black_metal_scrap",
      "black_marble",
      "refined_eitr",
      "flametal_ore",
      "ancient_ice",
      "coal",
      "wolf_pelt",
      "raspberry",
      "mushroom",
      "honey",
      "raw_meat",
      "raw_deer_meat",
      "raw_lox_meat",
      "red_mushroom",
      "fine_wood",
      "yggdrasil_wood",
      "barley_flour",
      "withered_bone",
      "hard_antler",
      "torn_spirit",
    ]);

    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const r of RECIPES) {
        expect(r.inputs[r.outputItem]).toBeUndefined(); // No self-consuming loop
        if (obtainable.has(r.outputItem)) continue;
        if (Object.keys(r.inputs).every((inp) => obtainable.has(inp))) {
          obtainable.add(r.outputItem);
          progressed = true;
        }
      }
    }

    for (const r of RECIPES) {
      expect(obtainable.has(r.outputItem)).toBe(true);
    }
  });

  it("enforces atomic crafting on full inventory (never loses inputs or overflows)", () => {
    const inv = new InventoryAndCrafting();
    // Fill all 32 slots with non-stackable torches except slot 0 has 6 wood
    inv.slots[0] = { itemId: "wood", qty: 6 };
    for (let i = 1; i < 32; i++) {
      inv.slots[i] = { itemId: "torch", qty: 1 };
    }
    // Crafting club consumes all 6 wood in slot 0, freeing slot 0 for club -> succeeds
    const okRes = inv.craftAtomic("club", new Set(["hand"]));
    expect(okRes.ok).toBe(true);
    expect(inv.countItem("club")).toBe(1);

    // Now test impossible craft on full bag: 20 wood in slot 0, club costs 6 (leaves 14 wood, 0 free slots!)
    inv.slots[0] = { itemId: "wood", qty: 20 };
    const failRes = inv.craftAtomic("club", new Set(["hand"]));
    expect(failRes.ok).toBe(false);
    expect(inv.countItem("wood")).toBe(20); // Inputs untouched!
  });

  it("enforces 3-slot non-duplicate food & decays bonuses below 50% duration", () => {
    const scene = new THREE.Scene();
    const stats = new StatsAndSkills();
    const inv = new InventoryAndCrafting();
    const player = new PlayerController(scene, stats, inv);

    inv.addItem("raspberry", 5);
    inv.addItem("mushroom", 5);
    inv.addItem("honey", 5);
    inv.addItem("cooked_meat", 5);

    expect(player.eatFood("raspberry").ok).toBe(true);
    expect(player.eatFood("raspberry").ok).toBe(false); // Reject duplicate
    expect(player.eatFood("mushroom").ok).toBe(true);
    expect(player.eatFood("honey").ok).toBe(true);
    expect(player.eatFood("cooked_meat").ok).toBe(false); // 3 slots full & fresh

    const peakMaxHp = stats.getStat("maxHp");
    expect(peakMaxHp).toBeGreaterThan(25);

    // Decay raspberry below 50% (e.g. 20% remaining) -> maxHp diminishes
    player.foods[0].remainingSec = player.foods[0].maxDurationSec * 0.2;
    player.syncFoodModifiers();
    expect(stats.getStat("maxHp")).toBeLessThan(peakMaxHp);
  });

  it("restores exact derived stats after equipping & unequipping every equipment item", () => {
    const stats = new StatsAndSkills();
    const inv = new InventoryAndCrafting();

    const baseHp = stats.getStat("maxHp");
    const baseArmor = stats.getStat("armor");
    const baseCarry = stats.getStat("carryWeight");

    for (const def of Object.values(ITEMS)) {
      if (!def.armor && !def.shield && !def.weapon) continue;
      inv.toggleEquipItem(def.id, stats);
      inv.toggleEquipItem(def.id, stats);
    }

    expect(stats.getStat("maxHp")).toBe(baseHp);
    expect(stats.getStat("armor")).toBe(baseArmor);
    expect(stats.getStat("carryWeight")).toBe(baseCarry);
  });

  it("validates ratio armor mitigation, 2x stagger criticals, and hits-to-kill balance table", () => {
    expect(computeArmorMitigation(100, 100)).toBe(50);
    expect(computeArmorMitigation(100, 10000)).toBeGreaterThan(0); // Never immune

    const normal = computeTypedDamage(30, DamageType.Pierce, 0, [DamageType.Pierce], [], false);
    const crit = computeTypedDamage(30, DamageType.Pierce, 0, [DamageType.Pierce], [], true);
    expect(normal.finalDamage).toBe(45);
    expect(crit.finalDamage).toBe(90);

    // Biome progression hits-to-kill check
    const boar = CREATURES.boar;
    const clubHits = Math.ceil(boar.hp / computeTypedDamage(16, DamageType.Blunt, 0, boar.weaknesses, boar.resistances, false).finalDamage);
    expect(clubHits).toBeGreaterThanOrEqual(1);
    expect(clubHits).toBeLessThanOrEqual(4);

    const eikthyr = FORSAKEN_BOSSES[0];
    const bossHits = Math.ceil(eikthyr.hp / computeTypedDamage(18, DamageType.Slash, 8, [], [], false).finalDamage);
    expect(bossHits).toBeGreaterThanOrEqual(20);
    expect(bossHits).toBeLessThanOrEqual(65);
  });
});
