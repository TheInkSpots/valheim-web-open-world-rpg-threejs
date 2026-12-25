// Complete 45-Task / 9-Phase Viking Saga Progression (ported directly from Godot common/data/progression_tasks.gd)

export interface SagaTaskDef {
  id: string;
  phase: number;
  priority: "primary" | "hint";
  title: string;
  hint: string;
  condition:
    | "own_items"
    | "item_crafted"
    | "piece_placed"
    | "status_gained"
    | "station_opened"
    | "food_slots_full"
    | "vegvisir_read"
    | "boss_defeated"
    | "trophy_hung"
    | "creature_tamed"
    | "mount_ridden";
  target: string;
  prereqs: string[];
}

export const SAGA_PHASE_NAMES: string[] = [
  "I. Awakening",
  "II. Meadows & Eikthyr",
  "III. Black Forest & Bronze",
  "IV. Swamps & Iron",
  "V. Mountains & Silver",
  "VI. Plains & Black Metal",
  "VII. Mistlands & Magic",
  "VIII. Ashlands & Flametal",
  "IX. Deep North & Odin's Crown",
];

export const SAGA_TASKS: SagaTaskDef[] = [
  // Phase 0: Awakening (4)
  { id: "t_gather_basics", phase: 0, priority: "primary", title: "Gather Wood & Stone", hint: "Chop trees or pick up branches & stones ([E]).", condition: "own_items", target: "wood:6,stone:4", prereqs: [] },
  { id: "t_craft_tools", phase: 0, priority: "primary", title: "Craft Hammer & Stone Axe", hint: "Press [Tab] -> Craft tab to make starter tools.", condition: "own_items", target: "hammer:1,stone_axe:1", prereqs: ["t_gather_basics"] },
  { id: "t_build_shelter", phase: 0, priority: "hint", title: "Build a Sheltered Camp", hint: "Equip Hammer (1-8), press [B] to place a Campfire.", condition: "piece_placed", target: "campfire", prereqs: ["t_craft_tools"] },
  { id: "t_claim_bed_rested", phase: 0, priority: "hint", title: "Gain the Rested Buff", hint: "Sit near a lit Campfire under a roof for shelter comfort.", condition: "status_gained", target: "rested", prereqs: ["t_build_shelter"] },
  // Phase 1: Meadows & Eikthyr (8)
  { id: "t_use_workbench", phase: 1, priority: "primary", title: "Build a Workbench", hint: "Place walls + roof over Workbench for crafting.", condition: "piece_placed", target: "workbench", prereqs: ["t_craft_tools"] },
  { id: "t_eat_three", phase: 1, priority: "hint", title: "Fill All 3 Food Slots", hint: "Eat 3 different foods from hotbar or [Tab] Bag.", condition: "food_slots_full", target: "3", prereqs: [] },
  { id: "t_upgrade_workbench", phase: 1, priority: "hint", title: "Upgrade Workbench (Lv. 2)", hint: "Place a Chopping Block within 5m of your Workbench.", condition: "piece_placed", target: "chopping_block", prereqs: ["t_use_workbench"] },
  { id: "t_build_chest_beehive", phase: 1, priority: "hint", title: "Place a Wooden Chest", hint: "Store spare timber and trophies inside a Wooden Chest.", condition: "piece_placed", target: "chest", prereqs: ["t_use_workbench"] },
  { id: "t_read_vegvisir", phase: 1, priority: "hint", title: "Read a Vegvisir Runestone", hint: "Press [E] on a glowing runestone to mark a Boss Altar.", condition: "vegvisir_read", target: "*", prereqs: ["t_use_workbench"] },
  { id: "t_prep_eikthyr", phase: 1, priority: "hint", title: "Hunt Deer & Gear Up", hint: "Hunt deer for 2x Deer Trophy + craft bow/shield.", condition: "own_items", target: "deer_trophy:2", prereqs: ["t_use_workbench"] },
  { id: "t_kill_eikthyr", phase: 1, priority: "primary", title: "Defeat Eikthyr", hint: "Offer 2x Deer Trophy at the glowing deer altar.", condition: "boss_defeated", target: "eikthyr", prereqs: ["t_use_workbench"] },
  { id: "t_hang_trophy_power", phase: 1, priority: "hint", title: "Hang Eikthyr's Trophy", hint: "Return to Sacrificial Stones and hang the trophy for [F] power.", condition: "trophy_hung", target: "eikthyr", prereqs: ["t_kill_eikthyr"] },
  // Phase 2: Black Forest & Bronze (8)
  { id: "t_antler_pick", phase: 2, priority: "primary", title: "Craft Antler Pickaxe", hint: "Use Hard Antler at Workbench to mine Copper & Tin.", condition: "item_crafted", target: "antler_pickaxe", prereqs: ["t_kill_eikthyr"] },
  { id: "t_build_kiln", phase: 2, priority: "hint", title: "Build a Charcoal Kiln", hint: "Feed Wood into a Charcoal Kiln to make Coal fuel.", condition: "piece_placed", target: "charcoal_kiln", prereqs: ["t_antler_pick"] },
  { id: "t_build_smelters", phase: 2, priority: "hint", title: "Build a Smelter", hint: "Loot Surtling Cores from Skeletons/Blobs; place via [B].", condition: "piece_placed", target: "smelter", prereqs: ["t_antler_pick"] },
  { id: "t_build_forge", phase: 2, priority: "hint", title: "Build a Roofed Forge", hint: "Place a Forge under shelter to alloy Bronze & weapons.", condition: "piece_placed", target: "forge", prereqs: ["t_build_smelters"] },
  { id: "t_smelt_bronze", phase: 2, priority: "primary", title: "Smelt & Alloy Bronze", hint: "Smelt Copper+Tin in Smelter, alloy Bronze at Forge.", condition: "own_items", target: "bronze:1", prereqs: ["t_antler_pick"] },
  { id: "t_build_karve", phase: 2, priority: "hint", title: "Launch a Karve", hint: "Build a Karve in deep water ([B] -> Ships) for ocean travel.", condition: "piece_placed", target: "karve", prereqs: ["t_smelt_bronze"] },
  { id: "t_tame_animal", phase: 2, priority: "hint", title: "Tame a Wild Creature", hint: "Drop berries/meat near a calm Boar, Wolf, or Lox away from fire.", condition: "creature_tamed", target: "*", prereqs: ["t_build_shelter"] },
  { id: "t_kill_elder", phase: 2, priority: "primary", title: "Defeat The Elder", hint: "Offer 3x Ancient Seed at The Elder's altar.", condition: "boss_defeated", target: "the_elder", prereqs: ["t_smelt_bronze"] },
  // Phase 3: Swamps & Iron (5)
  { id: "t_cauldron_mead", phase: 3, priority: "hint", title: "Brew Poison Resist Mead", hint: "Hang Cauldron over a lit Campfire, then craft Mead.", condition: "item_crafted", target: "poison_resist_mead", prereqs: ["t_kill_elder"] },
  { id: "t_swamp_iron", phase: 3, priority: "primary", title: "Mine & Smelt Iron", hint: "Smelt Scrap Iron from Swamps inside a Smelter.", condition: "own_items", target: "iron:5", prereqs: ["t_kill_elder"] },
  { id: "t_build_portal", phase: 3, priority: "hint", title: "Construct a Runic Portal", hint: "Build paired Portals for fast travel (ores cannot teleport).", condition: "piece_placed", target: "portal", prereqs: ["t_kill_elder"] },
  { id: "t_forge_iron_gear", phase: 3, priority: "hint", title: "Forge an Iron Mace", hint: "Blunt crushes Bonemass & Blobs.", condition: "item_crafted", target: "iron_mace", prereqs: ["t_swamp_iron"] },
  { id: "t_kill_bonemass", phase: 3, priority: "primary", title: "Defeat Bonemass", hint: "Bring Blunt weapon + Poison Resist; offer 10x Withered Bone.", condition: "boss_defeated", target: "bonemass", prereqs: ["t_swamp_iron"] },
  // Phase 4: Mountains & Silver (4)
  { id: "t_stonecutter", phase: 4, priority: "primary", title: "Build Stonecutter & Find Silver", hint: "Mine Silver veins in the Mountains.", condition: "own_items", target: "silver:1", prereqs: ["t_kill_bonemass"] },
  { id: "t_frost_gear", phase: 4, priority: "hint", title: "Craft a Wolf Fur Cape", hint: "Stay immune to Freezing winds at a Workbench.", condition: "item_crafted", target: "wolf_fur_cape", prereqs: ["t_stonecutter"] },
  { id: "t_silver_blade", phase: 4, priority: "hint", title: "Forge a Silver Sword", hint: "Spirit-infused steel built at a Forge.", condition: "item_crafted", target: "silver_sword", prereqs: ["t_stonecutter"] },
  { id: "t_kill_moder", phase: 4, priority: "primary", title: "Defeat Moder", hint: "Offer 3x Dragon Egg high in the Mountains for Dragon Tears.", condition: "boss_defeated", target: "moder", prereqs: ["t_stonecutter"] },
  // Phase 5: Plains & Black Metal (5)
  { id: "t_artisan_queues", phase: 5, priority: "primary", title: "Build an Artisan Table", hint: "Use Dragon Tears to unlock Windmill, Spinning Wheel & Blast Furnace.", condition: "piece_placed", target: "artisan_table", prereqs: ["t_stonecutter"] },
  { id: "t_plains_processors", phase: 5, priority: "hint", title: "Build a Blast Furnace", hint: "Refines Black Metal Scrap & Flametal Ore.", condition: "piece_placed", target: "blast_furnace", prereqs: ["t_artisan_queues"] },
  { id: "t_smelt_blackmetal", phase: 5, priority: "primary", title: "Refine Black Metal", hint: "Process 5x Black Metal Scrap in your Blast Furnace.", condition: "own_items", target: "black_metal:5", prereqs: ["t_plains_processors"] },
  { id: "t_ride_lox", phase: 5, priority: "hint", title: "Ride a Saddled Lox", hint: "Craft a Lox Saddle, equip it on a tame Lox, and mount ([E]).", condition: "mount_ridden", target: "lox", prereqs: ["t_artisan_queues"] },
  { id: "t_kill_yagluth", phase: 5, priority: "primary", title: "Defeat Yagluth", hint: "Offer 5x Fuling Totem in the Plains for Torn Spirit.", condition: "boss_defeated", target: "yagluth", prereqs: ["t_smelt_blackmetal"] },
  // Phase 6: Mistlands & Magic (5)
  { id: "t_mistlands", phase: 6, priority: "primary", title: "Craft a Wisplight", hint: "Use Torn Spirit at Artisan Table to dispel Mistlands fog.", condition: "own_items", target: "wisplight:1", prereqs: ["t_artisan_queues"] },
  { id: "t_black_forge", phase: 6, priority: "primary", title: "Build a Black Forge", hint: "Assemble with Black Marble & Yggdrasil Wood under a roof.", condition: "piece_placed", target: "black_forge", prereqs: ["t_mistlands"] },
  { id: "t_unlock_eitr", phase: 6, priority: "hint", title: "Harvest Refined Eitr", hint: "Collect Refined Eitr in Mistlands to fuel staves & foods.", condition: "own_items", target: "refined_eitr:4", prereqs: ["t_mistlands"] },
  { id: "t_blood_magic", phase: 6, priority: "hint", title: "Craft the Dead Raiser", hint: "Summon skeletal allies at a Black Forge with Blood Magic.", condition: "item_crafted", target: "dead_raiser", prereqs: ["t_black_forge", "t_unlock_eitr"] },
  { id: "t_kill_queen", phase: 6, priority: "primary", title: "Defeat The Queen", hint: "Offer the Sealbreaker at The Queen's Mistlands altar.", condition: "boss_defeated", target: "the_queen", prereqs: ["t_black_forge"] },
  // Phase 7: Ashlands & Flametal (3)
  { id: "t_launch_drakkar", phase: 7, priority: "primary", title: "Launch the Drakkar", hint: "Boiling-water warship built with Ashwood & Flametal.", condition: "piece_placed", target: "drakkar", prereqs: ["t_kill_queen"] },
  { id: "t_ashlands_flametal", phase: 7, priority: "primary", title: "Forge Flametal", hint: "Refine 5x Flametal from volcanic Ashlands spires.", condition: "own_items", target: "flametal:5", prereqs: ["t_launch_drakkar"] },
  { id: "t_kill_fader", phase: 7, priority: "primary", title: "Defeat Fader", hint: "Ring 3x Fader's Bell at the Ashlands altar.", condition: "boss_defeated", target: "fader", prereqs: ["t_ashlands_flametal"] },
  // Phase 8: Deep North & Odin's Crown (3)
  { id: "t_deep_north_alloy", phase: 8, priority: "primary", title: "Mine Frost-Forged Alloy", hint: "Gather 5x Frost-Forged Alloy from Deep North glaciers.", condition: "own_items", target: "frost_alloy:5", prereqs: ["t_kill_fader"] },
  { id: "t_kill_frost_sovereign", phase: 8, priority: "primary", title: "Defeat The Frost Sovereign", hint: "Offer 3x Jotunn Heart at the northern polar altar.", condition: "boss_defeated", target: "frost_sovereign", prereqs: ["t_deep_north_alloy"] },
  { id: "t_crown_of_valheim", phase: 8, priority: "primary", title: "Claim the Crown of Valheim", hint: "Loot Odin's final proof from The Frost Sovereign!", condition: "own_items", target: "crown_of_valheim:1", prereqs: ["t_kill_frost_sovereign"] },
];

export class SagaTaskTracker {
  public completedIds = new Set<string>();
  public craftedItems = new Set<string>();
  public placedPieces = new Set<string>();
  public events = new Set<string>();

  public recordEvent(cond: SagaTaskDef["condition"], target: string): void {
    if (cond === "item_crafted") this.craftedItems.add(target);
    else if (cond === "piece_placed") this.placedPieces.add(target);
    else this.events.add(`${cond}:${target}`);
  }

  public evaluate(state: {
    countItem: (id: string) => number;
    foodCount: number;
    rested: boolean;
    defeatedBossIds: Set<string>;
    hungBossIds: Set<string>;
    discoveredAltarCount: number;
  }): SagaTaskDef[] {
    const newlyCompleted: SagaTaskDef[] = [];
    for (const task of SAGA_TASKS) {
      if (this.completedIds.has(task.id)) continue;
      let done = false;
      switch (task.condition) {
        case "own_items": {
          const parts = task.target.split(",");
          done = parts.every((p) => {
            const [itemId, qtyStr] = p.split(":");
            return state.countItem(itemId) >= Number(qtyStr || 1);
          });
          break;
        }
        case "item_crafted":
          done = this.craftedItems.has(task.target) || state.countItem(task.target) > 0;
          break;
        case "piece_placed":
          done = this.placedPieces.has(task.target);
          break;
        case "status_gained":
          done = (task.target === "rested" && state.rested) || this.events.has(`status_gained:${task.target}`);
          break;
        case "food_slots_full":
          done = state.foodCount >= Number(task.target || 3);
          break;
        case "vegvisir_read":
          done = state.discoveredAltarCount > 0 || this.events.has("vegvisir_read:*");
          break;
        case "boss_defeated":
          done = state.defeatedBossIds.has(task.target);
          break;
        case "trophy_hung":
          done = state.hungBossIds.has(task.target);
          break;
        default:
          done = this.events.has(`${task.condition}:${task.target}`) || this.events.has(`${task.condition}:*`);
      }
      if (done) {
        this.completedIds.add(task.id);
        newlyCompleted.push(task);
      }
    }
    return newlyCompleted;
  }

  public getActiveTasks(maxCount = 3): SagaTaskDef[] {
    const active: SagaTaskDef[] = [];
    for (const task of SAGA_TASKS) {
      if (this.completedIds.has(task.id)) continue;
      if (task.prereqs.every((pr) => this.completedIds.has(pr))) {
        active.push(task);
        if (active.length >= maxCount) break;
      }
    }
    return active;
  }
}
