// Complete data-driven registry: Items, Foods, Recipes, Building Pieces, Bosses, Creatures

export enum BiomeId {
  Meadows = 0,
  BlackForest = 1,
  Swamp = 2,
  Mountain = 3,
  Plains = 4,
  Ocean = 5,
  Mistlands = 6,
  Ashlands = 7,
  DeepNorth = 8,
}

export const BIOME_NAMES: Record<BiomeId, string> = {
  [BiomeId.Meadows]: "Meadows",
  [BiomeId.BlackForest]: "Black Forest",
  [BiomeId.Swamp]: "Swamp",
  [BiomeId.Mountain]: "Mountain",
  [BiomeId.Plains]: "Plains",
  [BiomeId.Ocean]: "Ocean",
  [BiomeId.Mistlands]: "Mistlands",
  [BiomeId.Ashlands]: "Ashlands",
  [BiomeId.DeepNorth]: "Deep North",
};

export enum DamageType {
  Blunt = 0,
  Slash = 1,
  Pierce = 2,
  Fire = 3,
  Frost = 4,
  Lightning = 5,
  Poison = 6,
  Spirit = 7,
  Chop = 8,
  Pickaxe = 9,
}

export enum SkillId {
  Swords = "Swords",
  Axes = "Axes",
  Clubs = "Clubs",
  Spears = "Spears",
  Polearms = "Polearms",
  Knives = "Knives",
  Bows = "Bows",
  Crossbows = "Crossbows",
  ElementalMagic = "ElementalMagic",
  BloodMagic = "BloodMagic",
  Unarmed = "Unarmed",
  Blocking = "Blocking",
  Running = "Running",
  Jumping = "Jumping",
  Sneaking = "Sneaking",
  Swimming = "Swimming",
  WoodCutting = "WoodCutting",
  Pickaxes = "Pickaxes",
}

export type ItemCategory =
  | "resource"
  | "food"
  | "weapon"
  | "shield"
  | "tool"
  | "ammo"
  | "armor"
  | "accessory"
  | "trophy"
  | "key"
  | "mead";

export interface FoodStats {
  hpBonus: number;
  staminaBonus: number;
  eitrBonus: number;
  hpRegen: number;
  durationSec: number;
}

export interface WeaponStats {
  damage: number;
  damageType: DamageType;
  chopDamage?: number;
  pickaxeDamage?: number;
  staminaCost: number;
  eitrCost?: number;
  range: number;
  arcDeg: number;
  skill: SkillId;
  twoHanded?: boolean;
  isBow?: boolean;
  isCrossbow?: boolean;
  isStaff?: boolean;
  isHammer?: boolean;
  isHoe?: boolean;
  knockback: number;
}

export interface ShieldStats {
  blockArmor: number;
  parryBonus: number;
}

export interface ArmorStats {
  slot: "head" | "chest" | "legs" | "cape" | "utility";
  armor: number;
  frostResist?: boolean;
  wisplight?: boolean;
  carryBonus?: number;
}

export interface ItemDef {
  id: string;
  numId: number;
  name: string;
  icon: string;
  category: ItemCategory;
  maxStack: number;
  weight: number;
  teleportable: boolean;
  food?: FoodStats;
  weapon?: WeaponStats;
  shield?: ShieldStats;
  armor?: ArmorStats;
  meadEffect?: "frost_resist" | "poison_resist" | "healing";
}

export const ITEMS: Record<string, ItemDef> = {
  wood: { id: "wood", numId: 1, name: "Wood", icon: "🪵", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  stone: { id: "stone", numId: 2, name: "Stone", icon: "🪨", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  flint: { id: "flint", numId: 3, name: "Flint", icon: "🔪", category: "resource", maxStack: 30, weight: 1.5, teleportable: true },
  resin: { id: "resin", numId: 4, name: "Resin", icon: "🟠", category: "resource", maxStack: 50, weight: 0.3, teleportable: true },
  feathers: { id: "feathers", numId: 5, name: "Feathers", icon: "🪶", category: "resource", maxStack: 50, weight: 0.1, teleportable: true },
  leather_scraps: { id: "leather_scraps", numId: 6, name: "Leather Scraps", icon: "🟫", category: "resource", maxStack: 50, weight: 0.5, teleportable: true },
  deer_hide: { id: "deer_hide", numId: 7, name: "Deer Hide", icon: "🦌", category: "resource", maxStack: 50, weight: 1, teleportable: true },
  core_wood: { id: "core_wood", numId: 8, name: "Core Wood", icon: "🌲", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  copper_ore: { id: "copper_ore", numId: 9, name: "Copper Ore", icon: "🟤", category: "resource", maxStack: 30, weight: 10, teleportable: false },
  tin_ore: { id: "tin_ore", numId: 10, name: "Tin Ore", icon: "⚪", category: "resource", maxStack: 30, weight: 8, teleportable: false },
  bronze: { id: "bronze", numId: 11, name: "Bronze", icon: "🟧", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  scrap_iron: { id: "scrap_iron", numId: 12, name: "Scrap Iron", icon: "⛓️", category: "resource", maxStack: 30, weight: 10, teleportable: false },
  iron: { id: "iron", numId: 13, name: "Iron", icon: "⚙️", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  silver_ore: { id: "silver_ore", numId: 14, name: "Silver Ore", icon: "🩶", category: "resource", maxStack: 30, weight: 14, teleportable: false },
  silver: { id: "silver", numId: 15, name: "Silver", icon: "🥈", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  black_metal_scrap: { id: "black_metal_scrap", numId: 16, name: "Black Metal Scrap", icon: "⬛", category: "resource", maxStack: 30, weight: 10, teleportable: false },
  black_metal: { id: "black_metal", numId: 17, name: "Black Metal", icon: "🛡️", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  black_marble: { id: "black_marble", numId: 18, name: "Black Marble", icon: "🪨", category: "resource", maxStack: 50, weight: 5, teleportable: true },
  refined_eitr: { id: "refined_eitr", numId: 19, name: "Refined Eitr", icon: "🟣", category: "resource", maxStack: 30, weight: 2, teleportable: true },
  flametal_ore: { id: "flametal_ore", numId: 20, name: "Flametal Ore", icon: "🔥", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  flametal: { id: "flametal", numId: 21, name: "Flametal", icon: "🔶", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  ancient_ice: { id: "ancient_ice", numId: 22, name: "Ancient Ice", icon: "❄️", category: "resource", maxStack: 50, weight: 4, teleportable: true },
  coal: { id: "coal", numId: 23, name: "Coal", icon: "🪨", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  wolf_pelt: { id: "wolf_pelt", numId: 24, name: "Wolf Pelt", icon: "🐺", category: "resource", maxStack: 50, weight: 1, teleportable: true },
  chitin: { id: "chitin", numId: 25, name: "Chitin", icon: "🐚", category: "resource", maxStack: 30, weight: 2, teleportable: true },

  // Foods (3-Slot Buff Model)
  raspberry: { id: "raspberry", numId: 30, name: "Raspberries", icon: "🍓", category: "food", maxStack: 50, weight: 0.1, teleportable: true, food: { hpBonus: 7, staminaBonus: 20, eitrBonus: 0, hpRegen: 1, durationSec: 600 } },
  mushroom: { id: "mushroom", numId: 31, name: "Mushroom", icon: "🍄", category: "food", maxStack: 50, weight: 0.1, teleportable: true, food: { hpBonus: 15, staminaBonus: 15, eitrBonus: 0, hpRegen: 1, durationSec: 900 } },
  honey: { id: "honey", numId: 32, name: "Honey", icon: "🍯", category: "food", maxStack: 50, weight: 0.2, teleportable: true, food: { hpBonus: 8, staminaBonus: 35, eitrBonus: 0, hpRegen: 1, durationSec: 900 } },
  raw_meat: { id: "raw_meat", numId: 33, name: "Raw Boar Meat", icon: "🥩", category: "resource", maxStack: 20, weight: 1, teleportable: true },
  cooked_meat: { id: "cooked_meat", numId: 34, name: "Cooked Boar Meat", icon: "🍖", category: "food", maxStack: 20, weight: 1, teleportable: true, food: { hpBonus: 30, staminaBonus: 10, eitrBonus: 0, hpRegen: 2, durationSec: 1200 } },
  queens_jam: { id: "queens_jam", numId: 35, name: "Queen's Jam", icon: "🫐", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 14, staminaBonus: 40, eitrBonus: 0, hpRegen: 2, durationSec: 1200 } },
  sausage: { id: "sausage", numId: 36, name: "Sausages", icon: "🌭", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 55, staminaBonus: 18, eitrBonus: 0, hpRegen: 3, durationSec: 1500 } },
  serpent_stew: { id: "serpent_stew", numId: 37, name: "Serpent Stew", icon: "🍲", category: "food", maxStack: 10, weight: 1, teleportable: true, food: { hpBonus: 80, staminaBonus: 26, eitrBonus: 0, hpRegen: 4, durationSec: 1800 } },
  stuffed_mushroom: { id: "stuffed_mushroom", numId: 38, name: "Stuffed Mushroom", icon: "🫕", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 25, staminaBonus: 12, eitrBonus: 75, hpRegen: 3, durationSec: 1500 } },

  // Meads
  frost_mead: { id: "frost_mead", numId: 40, name: "Frost Resistance Mead", icon: "🧪", category: "mead", maxStack: 10, weight: 1, teleportable: true, meadEffect: "frost_resist" },
  healing_mead: { id: "healing_mead", numId: 41, name: "Minor Healing Mead", icon: "❤️", category: "mead", maxStack: 10, weight: 1, teleportable: true, meadEffect: "healing" },

  // Tools & Weapons
  torch: { id: "torch", numId: 50, name: "Torch", icon: "🔥", category: "tool", maxStack: 1, weight: 1, teleportable: true, weapon: { damage: 12, damageType: DamageType.Fire, staminaCost: 6, range: 2.2, arcDeg: 75, skill: SkillId.Clubs, knockback: 2 } },
  hammer: { id: "hammer", numId: 51, name: "Hammer", icon: "🔨", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 8, damageType: DamageType.Blunt, staminaCost: 6, range: 2.2, arcDeg: 65, skill: SkillId.Clubs, isHammer: true, knockback: 2 } },
  hoe: { id: "hoe", numId: 52, name: "Hoe", icon: "⛏️", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 6, damageType: DamageType.Blunt, staminaCost: 6, range: 2.2, arcDeg: 60, skill: SkillId.Clubs, isHoe: true, knockback: 1 } },
  club: { id: "club", numId: 53, name: "Wood Club", icon: "🏏", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 16, damageType: DamageType.Blunt, staminaCost: 8, range: 2.3, arcDeg: 85, skill: SkillId.Clubs, knockback: 5 } },
  stone_axe: { id: "stone_axe", numId: 54, name: "Stone Axe", icon: "🪓", category: "tool", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 18, damageType: DamageType.Slash, chopDamage: 24, staminaCost: 9, range: 2.4, arcDeg: 85, skill: SkillId.Axes, knockback: 4 } },
  flint_spear: { id: "flint_spear", numId: 55, name: "Flint Spear", icon: "🔱", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 24, damageType: DamageType.Pierce, staminaCost: 8, range: 2.8, arcDeg: 55, skill: SkillId.Spears, knockback: 3 } },
  antler_pickaxe: { id: "antler_pickaxe", numId: 56, name: "Antler Pickaxe", icon: "⛏️", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 18, damageType: DamageType.Pierce, pickaxeDamage: 25, staminaCost: 10, range: 2.5, arcDeg: 70, skill: SkillId.Pickaxes, knockback: 3 } },
  crude_bow: { id: "crude_bow", numId: 57, name: "Crude Bow", icon: "🏹", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 26, damageType: DamageType.Pierce, staminaCost: 12, range: 45, arcDeg: 20, skill: SkillId.Bows, twoHanded: true, isBow: true, knockback: 3 } },
  wood_arrow: { id: "wood_arrow", numId: 58, name: "Wood Arrow", icon: "🏹", category: "ammo", maxStack: 100, weight: 0.1, teleportable: true },
  bronze_sword: { id: "bronze_sword", numId: 59, name: "Bronze Sword", icon: "⚔️", category: "weapon", maxStack: 1, weight: 1, teleportable: true, weapon: { damage: 38, damageType: DamageType.Slash, staminaCost: 10, range: 2.6, arcDeg: 95, skill: SkillId.Swords, knockback: 4 } },
  bronze_pickaxe: { id: "bronze_pickaxe", numId: 60, name: "Bronze Pickaxe", icon: "⛏️", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 25, damageType: DamageType.Pierce, pickaxeDamage: 40, staminaCost: 10, range: 2.6, arcDeg: 75, skill: SkillId.Pickaxes, knockback: 4 } },
  iron_mace: { id: "iron_mace", numId: 61, name: "Iron Mace", icon: "🔨", category: "weapon", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 55, damageType: DamageType.Blunt, staminaCost: 12, range: 2.6, arcDeg: 90, skill: SkillId.Clubs, knockback: 7 } },
  silver_sword: { id: "silver_sword", numId: 62, name: "Silver Sword", icon: "🗡️", category: "weapon", maxStack: 1, weight: 1.2, teleportable: true, weapon: { damage: 78, damageType: DamageType.Slash, staminaCost: 12, range: 2.7, arcDeg: 95, skill: SkillId.Swords, knockback: 5 } },
  arbalest: { id: "arbalest", numId: 63, name: "Arbalest Crossbow", icon: "🏹", category: "weapon", maxStack: 1, weight: 2.5, teleportable: true, weapon: { damage: 110, damageType: DamageType.Pierce, staminaCost: 14, range: 60, arcDeg: 15, skill: SkillId.Crossbows, twoHanded: true, isCrossbow: true, knockback: 8 } },
  staff_of_embers: { id: "staff_of_embers", numId: 64, name: "Staff of Embers", icon: "🪄", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 115, damageType: DamageType.Fire, staminaCost: 2, eitrCost: 35, range: 45, arcDeg: 35, skill: SkillId.ElementalMagic, twoHanded: true, isStaff: true, knockback: 8 } },
  staff_of_protection: { id: "staff_of_protection", numId: 65, name: "Staff of Protection", icon: "🔮", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 40, damageType: DamageType.Spirit, staminaCost: 2, eitrCost: 45, range: 12, arcDeg: 360, skill: SkillId.BloodMagic, twoHanded: true, isStaff: true, knockback: 2 } },

  // Shields
  wood_shield: { id: "wood_shield", numId: 70, name: "Wood Shield", icon: "🛡️", category: "shield", maxStack: 1, weight: 3, teleportable: true, shield: { blockArmor: 20, parryBonus: 1.5 } },
  bronze_buckler: { id: "bronze_buckler", numId: 71, name: "Bronze Buckler", icon: "🔰", category: "shield", maxStack: 1, weight: 2, teleportable: true, shield: { blockArmor: 36, parryBonus: 2.5 } },

  // Armor & Utility
  leather_tunic: { id: "leather_tunic", numId: 75, name: "Leather Tunic", icon: "🦺", category: "armor", maxStack: 1, weight: 3, teleportable: true, armor: { slot: "chest", armor: 6 } },
  bronze_cuirass: { id: "bronze_cuirass", numId: 76, name: "Bronze Plate Cuirass", icon: "🛡️", category: "armor", maxStack: 1, weight: 8, teleportable: true, armor: { slot: "chest", armor: 16 } },
  wolf_cape: { id: "wolf_cape", numId: 77, name: "Wolf Fur Cape", icon: "🧥", category: "armor", maxStack: 1, weight: 4, teleportable: true, armor: { slot: "cape", armor: 4, frostResist: true } },
  wisplight: { id: "wisplight", numId: 78, name: "Wisplight", icon: "✨", category: "accessory", maxStack: 1, weight: 0.5, teleportable: true, armor: { slot: "utility", armor: 0, wisplight: true } },
  megingjord: { id: "megingjord", numId: 79, name: "Megingjord Belt", icon: "🪢", category: "accessory", maxStack: 1, weight: 1, teleportable: true, armor: { slot: "utility", armor: 0, carryBonus: 150 } },

  // Trophies, Offerings & Boss Keys
  deer_trophy: { id: "deer_trophy", numId: 80, name: "Deer Trophy", icon: "🦌", category: "trophy", maxStack: 20, weight: 2, teleportable: true },
  ancient_seed: { id: "ancient_seed", numId: 81, name: "Ancient Seed", icon: "🌰", category: "trophy", maxStack: 20, weight: 1, teleportable: true },
  withered_bone: { id: "withered_bone", numId: 82, name: "Withered Bone", icon: "🦴", category: "trophy", maxStack: 20, weight: 1, teleportable: true },
  dragon_egg: { id: "dragon_egg", numId: 83, name: "Dragon Egg", icon: "🥚", category: "trophy", maxStack: 5, weight: 200, teleportable: false },
  fuling_totem: { id: "fuling_totem", numId: 84, name: "Fuling Totem", icon: "🗿", category: "trophy", maxStack: 20, weight: 2, teleportable: true },
  sealbreaker: { id: "sealbreaker", numId: 85, name: "Sealbreaker", icon: "🗝️", category: "trophy", maxStack: 1, weight: 2, teleportable: true },
  fader_bell: { id: "fader_bell", numId: 86, name: "Fader's Bell", icon: "🔔", category: "trophy", maxStack: 5, weight: 5, teleportable: true },
  jotunn_heart: { id: "jotunn_heart", numId: 87, name: "Jotunn Heart", icon: "💠", category: "trophy", maxStack: 5, weight: 3, teleportable: true },

  // Boss Drops & Trophies
  hard_antler: { id: "hard_antler", numId: 90, name: "Hard Antler", icon: "🦌", category: "key", maxStack: 10, weight: 2, teleportable: true },
  swamp_key: { id: "swamp_key", numId: 91, name: "Swamp Key", icon: "🗝️", category: "key", maxStack: 5, weight: 1, teleportable: true },
  wishbone: { id: "wishbone", numId: 92, name: "Wishbone", icon: "🪄", category: "key", maxStack: 1, weight: 1, teleportable: true },
  dragon_tears: { id: "dragon_tears", numId: 93, name: "Dragon Tears", icon: "💧", category: "key", maxStack: 10, weight: 1, teleportable: true },
  torn_spirit: { id: "torn_spirit", numId: 94, name: "Torn Spirit", icon: "👻", category: "key", maxStack: 10, weight: 1, teleportable: true },
  queen_drop: { id: "queen_drop", numId: 95, name: "Majestic Carapace", icon: "👑", category: "key", maxStack: 5, weight: 2, teleportable: true },
  ashlands_relic: { id: "ashlands_relic", numId: 96, name: "Charred Emerald", icon: "💎", category: "key", maxStack: 5, weight: 2, teleportable: true },
  crown_of_valheim: { id: "crown_of_valheim", numId: 97, name: "Crown of Valheim", icon: "👑", category: "key", maxStack: 1, weight: 1, teleportable: true },

  trophy_eikthyr: { id: "trophy_eikthyr", numId: 101, name: "Eikthyr Trophy", icon: "⚡", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_elder: { id: "trophy_elder", numId: 102, name: "The Elder Trophy", icon: "🌳", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_bonemass: { id: "trophy_bonemass", numId: 103, name: "Bonemass Trophy", icon: "☠️", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_moder: { id: "trophy_moder", numId: 104, name: "Moder Trophy", icon: "🐉", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_yagluth: { id: "trophy_yagluth", numId: 105, name: "Yagluth Trophy", icon: "🔥", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_queen: { id: "trophy_queen", numId: 106, name: "The Queen Trophy", icon: "🪲", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_fader: { id: "trophy_fader", numId: 107, name: "Fader Trophy", icon: "🐲", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_sovereign: { id: "trophy_sovereign", numId: 108, name: "Frost Sovereign Trophy", icon: "❄️", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
};

export const ITEM_BY_NUM_ID = new Map<number, ItemDef>(
  Object.values(ITEMS).map((it) => [it.numId, it])
);

export type StationType =
  | "hand"
  | "workbench"
  | "forge"
  | "campfire"
  | "cauldron"
  | "artisan"
  | "galdr";

export interface RecipeDef {
  id: string;
  outputItem: string;
  outputQty: number;
  station: StationType;
  inputs: Record<string, number>;
  starterUnlocked?: boolean;
}

export const RECIPES: RecipeDef[] = [
  { id: "club", outputItem: "club", outputQty: 1, station: "hand", inputs: { wood: 6 }, starterUnlocked: true },
  { id: "stone_axe", outputItem: "stone_axe", outputQty: 1, station: "hand", inputs: { wood: 5, stone: 4 }, starterUnlocked: true },
  { id: "hammer", outputItem: "hammer", outputQty: 1, station: "hand", inputs: { wood: 3, stone: 2 }, starterUnlocked: true },
  { id: "torch", outputItem: "torch", outputQty: 1, station: "hand", inputs: { wood: 1, resin: 1 }, starterUnlocked: true },
  { id: "hoe", outputItem: "hoe", outputQty: 1, station: "workbench", inputs: { wood: 5, stone: 2 }, starterUnlocked: true },
  { id: "wood_shield", outputItem: "wood_shield", outputQty: 1, station: "workbench", inputs: { wood: 10, resin: 4 }, starterUnlocked: true },
  { id: "crude_bow", outputItem: "crude_bow", outputQty: 1, station: "workbench", inputs: { wood: 10, leather_scraps: 8 }, starterUnlocked: true },
  { id: "wood_arrow", outputItem: "wood_arrow", outputQty: 20, station: "workbench", inputs: { wood: 8, feathers: 2 }, starterUnlocked: true },
  { id: "flint_spear", outputItem: "flint_spear", outputQty: 1, station: "workbench", inputs: { wood: 5, flint: 10, leather_scraps: 2 }, starterUnlocked: true },
  { id: "leather_tunic", outputItem: "leather_tunic", outputQty: 1, station: "workbench", inputs: { deer_hide: 6 } },
  { id: "antler_pickaxe", outputItem: "antler_pickaxe", outputQty: 1, station: "workbench", inputs: { wood: 10, hard_antler: 1 } },
  { id: "cooked_meat", outputItem: "cooked_meat", outputQty: 1, station: "campfire", inputs: { raw_meat: 1 }, starterUnlocked: true },
  { id: "queens_jam", outputItem: "queens_jam", outputQty: 4, station: "cauldron", inputs: { raspberry: 8 } },
  { id: "bronze_alloy", outputItem: "bronze", outputQty: 1, station: "forge", inputs: { copper_ore: 2, tin_ore: 1, coal: 2 } },
  { id: "bronze_sword", outputItem: "bronze_sword", outputQty: 1, station: "forge", inputs: { wood: 2, bronze: 8, leather_scraps: 2 } },
  { id: "bronze_pickaxe", outputItem: "bronze_pickaxe", outputQty: 1, station: "forge", inputs: { core_wood: 3, bronze: 10 } },
  { id: "bronze_buckler", outputItem: "bronze_buckler", outputQty: 1, station: "forge", inputs: { wood: 4, bronze: 10 } },
  { id: "bronze_cuirass", outputItem: "bronze_cuirass", outputQty: 1, station: "forge", inputs: { bronze: 5, deer_hide: 2 } },
  { id: "iron_smelt", outputItem: "iron", outputQty: 1, station: "forge", inputs: { scrap_iron: 1, coal: 1 } },
  { id: "iron_mace", outputItem: "iron_mace", outputQty: 1, station: "forge", inputs: { wood: 4, iron: 16, leather_scraps: 3 } },
  { id: "silver_smelt", outputItem: "silver", outputQty: 1, station: "forge", inputs: { silver_ore: 1, coal: 2 } },
  { id: "wolf_cape", outputItem: "wolf_cape", outputQty: 1, station: "workbench", inputs: { wolf_pelt: 6, silver: 4 } },
  { id: "silver_sword", outputItem: "silver_sword", outputQty: 1, station: "forge", inputs: { wood: 2, silver: 20, iron: 5 } },
  { id: "frost_mead", outputItem: "frost_mead", outputQty: 4, station: "cauldron", inputs: { honey: 10, raspberry: 5 } },
  { id: "healing_mead", outputItem: "healing_mead", outputQty: 4, station: "cauldron", inputs: { honey: 10, raspberry: 10 } },
  { id: "black_metal_smelt", outputItem: "black_metal", outputQty: 1, station: "forge", inputs: { black_metal_scrap: 1, coal: 2 } },
  { id: "wisplight", outputItem: "wisplight", outputQty: 1, station: "workbench", inputs: { torn_spirit: 1, silver: 1 } },
  { id: "arbalest", outputItem: "arbalest", outputQty: 1, station: "artisan", inputs: { wood: 10, iron: 8, black_metal: 4 } },
  { id: "stuffed_mushroom", outputItem: "stuffed_mushroom", outputQty: 2, station: "cauldron", inputs: { mushroom: 4, refined_eitr: 2 } },
  { id: "staff_of_embers", outputItem: "staff_of_embers", outputQty: 1, station: "galdr", inputs: { core_wood: 10, refined_eitr: 8 } },
  { id: "staff_of_protection", outputItem: "staff_of_protection", outputQty: 1, station: "galdr", inputs: { core_wood: 10, refined_eitr: 8 } },
  { id: "flametal_smelt", outputItem: "flametal", outputQty: 1, station: "forge", inputs: { flametal_ore: 1, coal: 2 } },
];

export enum MaterialTier {
  Wood = 0,
  CoreWood = 1,
  Stone = 2,
  WoodIron = 3,
  BlackMarble = 4,
}

export type BuildCategory = "Misc" | "Crafting" | "Building" | "Furniture" | "Ships";

export interface BuildPieceDef {
  id: string;
  pieceTypeId: number;
  name: string;
  category: BuildCategory;
  tier: MaterialTier;
  size: [number, number, number];
  cost: Record<string, number>;
  requiresStation?: "workbench" | "stonecutter";
  isWorkbench?: boolean;
  isForge?: boolean;
  isCauldron?: boolean;
  isFire?: boolean;
  isBed?: boolean;
  isChest?: boolean;
  isPortal?: boolean;
  isShip?: "raft" | "karve" | "longship" | "drakkar";
  comfortBonus?: number;
  color: number;
}

export const BUILD_PIECES: BuildPieceDef[] = [
  { id: "workbench", pieceTypeId: 1, name: "Workbench", category: "Crafting", tier: MaterialTier.Wood, size: [2.0, 1.1, 1.0], cost: { wood: 10 }, isWorkbench: true, color: 0x8b5a2b },
  { id: "campfire", pieceTypeId: 2, name: "Campfire", category: "Misc", tier: MaterialTier.Wood, size: [1.2, 0.45, 1.2], cost: { stone: 5, wood: 2 }, isFire: true, comfortBonus: 1, color: 0x5d5852 },
  { id: "wood_floor", pieceTypeId: 3, name: "Wood Floor 2x2", category: "Building", tier: MaterialTier.Wood, size: [2.0, 0.2, 2.0], cost: { wood: 2 }, requiresStation: "workbench", color: 0x9c6e3b },
  { id: "wood_wall", pieceTypeId: 4, name: "Wood Wall 2x2", category: "Building", tier: MaterialTier.Wood, size: [2.0, 2.0, 0.22], cost: { wood: 2 }, requiresStation: "workbench", color: 0x885c30 },
  { id: "wood_pole", pieceTypeId: 5, name: "Wood Pole 2m", category: "Building", tier: MaterialTier.Wood, size: [0.25, 2.0, 0.25], cost: { wood: 1 }, requiresStation: "workbench", color: 0x764f28 },
  { id: "wood_roof", pieceTypeId: 6, name: "Thatch Roof 2x2", category: "Building", tier: MaterialTier.Wood, size: [2.0, 0.25, 2.2], cost: { wood: 2 }, requiresStation: "workbench", color: 0xa6894b },
  { id: "wood_door", pieceTypeId: 7, name: "Wood Doorway", category: "Building", tier: MaterialTier.Wood, size: [2.0, 2.0, 0.24], cost: { wood: 2 }, requiresStation: "workbench", color: 0x6f4b27 },
  { id: "core_beam", pieceTypeId: 8, name: "Core Wood Beam 4m", category: "Building", tier: MaterialTier.CoreWood, size: [0.35, 4.0, 0.35], cost: { core_wood: 2 }, requiresStation: "workbench", color: 0x5e3c1f },
  { id: "stone_wall", pieceTypeId: 9, name: "Stone Wall 2x2", category: "Building", tier: MaterialTier.Stone, size: [2.0, 2.0, 0.8], cost: { stone: 6 }, requiresStation: "workbench", color: 0x7a7f85 },
  { id: "iron_beam", pieceTypeId: 10, name: "Wood-Iron Beam", category: "Building", tier: MaterialTier.WoodIron, size: [0.3, 2.0, 0.3], cost: { wood: 2, iron: 1 }, requiresStation: "workbench", color: 0x3b3f47 },
  { id: "marble_block", pieceTypeId: 11, name: "Black Marble Block", category: "Building", tier: MaterialTier.BlackMarble, size: [2.0, 1.0, 2.0], cost: { black_marble: 4 }, requiresStation: "workbench", color: 0x262930 },
  { id: "chest", pieceTypeId: 12, name: "Wood Chest", category: "Furniture", tier: MaterialTier.Wood, size: [1.3, 0.8, 0.8], cost: { wood: 10 }, requiresStation: "workbench", isChest: true, color: 0x7c4e24 },
  { id: "bed", pieceTypeId: 13, name: "Bed", category: "Furniture", tier: MaterialTier.Wood, size: [1.4, 0.7, 2.2], cost: { wood: 8, deer_hide: 2 }, requiresStation: "workbench", isBed: true, comfortBonus: 2, color: 0x8f5b34 },
  { id: "rug", pieceTypeId: 14, name: "Deer Rug", category: "Furniture", tier: MaterialTier.Wood, size: [2.0, 0.08, 2.0], cost: { deer_hide: 4 }, requiresStation: "workbench", comfortBonus: 1, color: 0x9b7049 },
  { id: "forge", pieceTypeId: 15, name: "Forge", category: "Crafting", tier: MaterialTier.Stone, size: [1.8, 1.4, 1.4], cost: { stone: 4, coal: 4, wood: 10, copper_ore: 6 }, requiresStation: "workbench", isForge: true, color: 0x4b4744 },
  { id: "cauldron", pieceTypeId: 16, name: "Cauldron", category: "Crafting", tier: MaterialTier.WoodIron, size: [1.0, 0.9, 1.0], cost: { tin_ore: 5 }, requiresStation: "workbench", isCauldron: true, color: 0x2f3339 },
  { id: "portal", pieceTypeId: 17, name: "Runic Portal", category: "Misc", tier: MaterialTier.CoreWood, size: [2.4, 3.0, 0.7], cost: { wood: 20, resin: 10, copper_ore: 2 }, requiresStation: "workbench", isPortal: true, color: 0x3f2d5e },
  { id: "raft", pieceTypeId: 18, name: "Raft", category: "Ships", tier: MaterialTier.Wood, size: [3.2, 0.6, 4.8], cost: { wood: 20, leather_scraps: 6, resin: 6 }, requiresStation: "workbench", isShip: "raft", color: 0x93693a },
  { id: "karve", pieceTypeId: 19, name: "Karve", category: "Ships", tier: MaterialTier.Wood, size: [3.4, 1.2, 9.0], cost: { wood: 30, bronze: 10, deer_hide: 10, resin: 20 }, requiresStation: "workbench", isShip: "karve", color: 0x7b522c },
  { id: "longship", pieceTypeId: 20, name: "Longship", category: "Ships", tier: MaterialTier.CoreWood, size: [4.2, 1.5, 16.0], cost: { wood: 40, iron: 10, deer_hide: 10, resin: 20 }, requiresStation: "workbench", isShip: "longship", color: 0x623f21 },
  { id: "drakkar", pieceTypeId: 21, name: "Drakkar", category: "Ships", tier: MaterialTier.BlackMarble, size: [5.4, 1.8, 20.0], cost: { core_wood: 40, flametal: 15, iron: 20 }, requiresStation: "workbench", isShip: "drakkar", color: 0x432a24 },
];

export const BUILD_PIECE_BY_TYPE_ID = new Map<number, BuildPieceDef>(
  BUILD_PIECES.map((p) => [p.pieceTypeId, p])
);

export interface BossDef {
  id: string;
  index: number;
  name: string;
  biome: BiomeId;
  hp: number;
  damage: number;
  damageType: DamageType;
  offeringItem: string;
  offeringCount: number;
  unlockDrop: string;
  trophyItem: string;
  powerName: string;
  powerDesc: string;
  color: number;
  scale: number;
}

export const FORSAKEN_BOSSES: BossDef[] = [
  { id: "eikthyr", index: 0, name: "Eikthyr", biome: BiomeId.Meadows, hp: 500, damage: 20, damageType: DamageType.Lightning, offeringItem: "deer_trophy", offeringCount: 2, unlockDrop: "hard_antler", trophyItem: "trophy_eikthyr", powerName: "Eikthyr", powerDesc: "-60% Sprint & Jump stamina cost", color: 0x68d4ff, scale: 2.3 },
  { id: "elder", index: 1, name: "The Elder", biome: BiomeId.BlackForest, hp: 1800, damage: 38, damageType: DamageType.Pierce, offeringItem: "ancient_seed", offeringCount: 3, unlockDrop: "swamp_key", trophyItem: "trophy_elder", powerName: "The Elder", powerDesc: "+60% Wood-chopping damage", color: 0x478c41, scale: 3.4 },
  { id: "bonemass", index: 2, name: "Bonemass", biome: BiomeId.Swamp, hp: 3600, damage: 60, damageType: DamageType.Poison, offeringItem: "withered_bone", offeringCount: 10, unlockDrop: "wishbone", trophyItem: "trophy_bonemass", powerName: "Bonemass", powerDesc: "Resistance to Blunt, Slash & Pierce", color: 0x6da63c, scale: 3.6 },
  { id: "moder", index: 3, name: "Moder", biome: BiomeId.Mountain, hp: 5500, damage: 85, damageType: DamageType.Frost, offeringItem: "dragon_egg", offeringCount: 3, unlockDrop: "dragon_tears", trophyItem: "trophy_moder", powerName: "Moder", powerDesc: "Guaranteed tailwind while sailing", color: 0x99d9f5, scale: 4.0 },
  { id: "yagluth", index: 4, name: "Yagluth", biome: BiomeId.Plains, hp: 7500, damage: 110, damageType: DamageType.Fire, offeringItem: "fuling_totem", offeringCount: 5, unlockDrop: "torn_spirit", trophyItem: "trophy_yagluth", powerName: "Yagluth", powerDesc: "Resistance to Fire, Frost & Lightning", color: 0xff6e38, scale: 3.8 },
  { id: "queen", index: 5, name: "The Queen", biome: BiomeId.Mistlands, hp: 9500, damage: 135, damageType: DamageType.Slash, offeringItem: "sealbreaker", offeringCount: 1, unlockDrop: "queen_drop", trophyItem: "trophy_queen", powerName: "The Queen", powerDesc: "+100% Eitr regen & faster mining", color: 0xb266ff, scale: 4.2 },
  { id: "fader", index: 6, name: "Fader", biome: BiomeId.Ashlands, hp: 12000, damage: 160, damageType: DamageType.Fire, offeringItem: "fader_bell", offeringCount: 3, unlockDrop: "ashlands_relic", trophyItem: "trophy_fader", powerName: "Fader", powerDesc: "+300 Carry Weight & +10% Move Speed", color: 0x35d47d, scale: 4.3 },
  { id: "sovereign", index: 7, name: "The Frost Sovereign", biome: BiomeId.DeepNorth, hp: 15000, damage: 190, damageType: DamageType.Frost, offeringItem: "jotunn_heart", offeringCount: 3, unlockDrop: "crown_of_valheim", trophyItem: "trophy_sovereign", powerName: "Frost Sovereign", powerDesc: "Freezing immunity & +25% Melee/Magic Damage", color: 0xc2f0ff, scale: 4.5 },
];

export interface CreatureDef {
  id: string;
  typeId: number;
  name: string;
  biome: BiomeId;
  hp: number;
  damage: number;
  damageType: DamageType;
  speed: number;
  aggroRange: number;
  giveUpRange: number;
  hostile: boolean;
  weaknesses: DamageType[];
  resistances: DamageType[];
  drops: Array<{ item: string; min: number; max: number; chance: number }>;
  color: number;
  scale: number;
  fearsFire?: boolean;
}

export const CREATURES: Record<string, CreatureDef> = {
  boar: { id: "boar", typeId: 1, name: "Boar", biome: BiomeId.Meadows, hp: 20, damage: 10, damageType: DamageType.Blunt, speed: 4.6, aggroRange: 9, giveUpRange: 18, hostile: true, weaknesses: [], resistances: [], drops: [{ item: "raw_meat", min: 1, max: 2, chance: 1 }, { item: "leather_scraps", min: 1, max: 2, chance: 1 }], color: 0x704a32, scale: 0.75, fearsFire: true },
  deer: { id: "deer", typeId: 2, name: "Deer", biome: BiomeId.Meadows, hp: 15, damage: 0, damageType: DamageType.Blunt, speed: 6.2, aggroRange: 12, giveUpRange: 24, hostile: false, weaknesses: [], resistances: [], drops: [{ item: "raw_meat", min: 1, max: 2, chance: 1 }, { item: "deer_hide", min: 1, max: 2, chance: 1 }, { item: "deer_trophy", min: 1, max: 1, chance: 0.65 }], color: 0x9c673b, scale: 0.95 },
  neck: { id: "neck", typeId: 3, name: "Neck", biome: BiomeId.Meadows, hp: 15, damage: 8, damageType: DamageType.Blunt, speed: 4.0, aggroRange: 10, giveUpRange: 18, hostile: true, weaknesses: [], resistances: [], drops: [{ item: "raw_meat", min: 1, max: 1, chance: 0.8 }], color: 0x4ca64c, scale: 0.6 },
  greyling: { id: "greyling", typeId: 4, name: "Greyling", biome: BiomeId.Meadows, hp: 25, damage: 8, damageType: DamageType.Slash, speed: 4.4, aggroRange: 12, giveUpRange: 20, hostile: true, weaknesses: [DamageType.Fire], resistances: [], drops: [{ item: "resin", min: 1, max: 2, chance: 1 }], color: 0x4d5a46, scale: 0.95, fearsFire: true },
  greydwarf: { id: "greydwarf", typeId: 5, name: "Greydwarf", biome: BiomeId.BlackForest, hp: 50, damage: 18, damageType: DamageType.Slash, speed: 4.8, aggroRange: 16, giveUpRange: 26, hostile: true, weaknesses: [DamageType.Fire], resistances: [], drops: [{ item: "stone", min: 1, max: 2, chance: 1 }, { item: "resin", min: 1, max: 2, chance: 1 }, { item: "ancient_seed", min: 1, max: 1, chance: 0.3 }], color: 0x3b4d44, scale: 1.05, fearsFire: true },
  troll: { id: "troll", typeId: 6, name: "Troll", biome: BiomeId.BlackForest, hp: 420, damage: 60, damageType: DamageType.Blunt, speed: 4.3, aggroRange: 20, giveUpRange: 34, hostile: true, weaknesses: [DamageType.Pierce], resistances: [DamageType.Blunt], drops: [{ item: "deer_hide", min: 5, max: 8, chance: 1 }, { item: "ancient_seed", min: 1, max: 2, chance: 0.6 }], color: 0x446d91, scale: 2.5 },
  draugr: { id: "draugr", typeId: 7, name: "Draugr", biome: BiomeId.Swamp, hp: 110, damage: 45, damageType: DamageType.Slash, speed: 4.7, aggroRange: 16, giveUpRange: 26, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Poison], drops: [{ item: "withered_bone", min: 1, max: 2, chance: 0.55 }, { item: "scrap_iron", min: 1, max: 2, chance: 0.45 }], color: 0x3f5e48, scale: 1.15 },
  wolf: { id: "wolf", typeId: 8, name: "Wolf", biome: BiomeId.Mountain, hp: 120, damage: 65, damageType: DamageType.Slash, speed: 7.4, aggroRange: 18, giveUpRange: 28, hostile: true, weaknesses: [], resistances: [DamageType.Frost], drops: [{ item: "wolf_pelt", min: 1, max: 2, chance: 1 }, { item: "dragon_egg", min: 1, max: 1, chance: 0.25 }], color: 0x9ca4ad, scale: 0.9 },
  fuling: { id: "fuling", typeId: 9, name: "Fuling", biome: BiomeId.Plains, hp: 200, damage: 85, damageType: DamageType.Slash, speed: 5.8, aggroRange: 18, giveUpRange: 28, hostile: true, weaknesses: [], resistances: [], drops: [{ item: "black_metal_scrap", min: 1, max: 3, chance: 1 }, { item: "fuling_totem", min: 1, max: 1, chance: 0.35 }], color: 0x62803a, scale: 0.95 },
  serpent: { id: "serpent", typeId: 10, name: "Sea Serpent", biome: BiomeId.Ocean, hp: 400, damage: 70, damageType: DamageType.Pierce, speed: 7.8, aggroRange: 30, giveUpRange: 50, hostile: true, weaknesses: [DamageType.Frost], resistances: [DamageType.Fire], drops: [{ item: "raw_meat", min: 4, max: 6, chance: 1 }], color: 0x20687d, scale: 2.2 },
  seeker: { id: "seeker", typeId: 11, name: "Seeker", biome: BiomeId.Mistlands, hp: 320, damage: 95, damageType: DamageType.Pierce, speed: 6.2, aggroRange: 18, giveUpRange: 30, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Blunt, DamageType.Slash, DamageType.Pierce], drops: [{ item: "refined_eitr", min: 1, max: 2, chance: 0.7 }, { item: "sealbreaker", min: 1, max: 1, chance: 0.2 }], color: 0x4b3b69, scale: 1.3 },
  charred: { id: "charred", typeId: 12, name: "Charred Warrior", biome: BiomeId.Ashlands, hp: 450, damage: 115, damageType: DamageType.Slash, speed: 5.6, aggroRange: 18, giveUpRange: 30, hostile: true, weaknesses: [DamageType.Spirit, DamageType.Frost], resistances: [DamageType.Fire], drops: [{ item: "flametal_ore", min: 1, max: 2, chance: 0.6 }, { item: "fader_bell", min: 1, max: 1, chance: 0.25 }], color: 0x3b1f1c, scale: 1.2 },
  frost_giant: { id: "frost_giant", typeId: 13, name: "Frost Giant", biome: BiomeId.DeepNorth, hp: 650, damage: 135, damageType: DamageType.Blunt, speed: 4.5, aggroRange: 20, giveUpRange: 34, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Frost], drops: [{ item: "ancient_ice", min: 2, max: 4, chance: 1 }, { item: "jotunn_heart", min: 1, max: 1, chance: 0.3 }], color: 0x8cc8eb, scale: 2.3 },
};
