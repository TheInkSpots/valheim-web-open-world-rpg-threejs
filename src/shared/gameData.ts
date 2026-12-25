// Complete data-driven registry synced with Godot ItemDatabase:
// Items (with 64x64 PNG icon paths & weapon GLBs), Recipes, 55+ Build Pieces (with GLB + Blender icon paths),
// 8 Forsaken Bosses, and all 19 Biome Creatures.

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
  toolTier?: number;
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
  iconUrl?: string;
  glbPath?: string;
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

export function getItemIconUrl(itemId: string): string {
  const alias: Record<string, string> = {
    mushroom: "red_mushroom",
    cooked_meat: "cooked_boar_meat",
    sausage: "sausages",
    scrap_iron: "iron_scrap",
    wolf_cape: "wolf_fur_cape",
    dragon_tears: "dragon_tear",
    fader_bell: "faders_bell",
    trophy_sovereign: "trophy_frost_sovereign",
  };
  const key = alias[itemId] || itemId;
  return `./assets/icons/items/${key}.png`;
}

export function getGearGlbPath(itemId: string): string | null {
  if (!itemId) return null;
  const map: Record<string, string> = {
    stone_axe: "weapon_axe",
    wood_shield: "shield_round",
    leather_helm: "helm_viking",
    hammer: "hammer",
    club: "club",
    flint_spear: "flint_spear",
    flint_knife: "flint_knife",
    antler_pickaxe: "antler_pickaxe",
    bronze_pickaxe: "antler_pickaxe",
    bronze_sword: "bronze_sword",
    bronze_axe: "bronze_axe",
    bronze_atgeir: "bronze_atgeir",
    bronze_buckler: "bronze_buckler",
    iron_mace: "iron_mace",
    iron_buckler: "iron_buckler",
    silver_sword: "silver_sword",
    silver_shield: "silver_shield",
    blackmetal_sword: "blackmetal_sword",
    crude_bow: "crude_bow",
    finewood_bow: "finewood_bow",
    arbalest: "arbalest",
    staff_of_embers: "staff_of_embers",
    staff_of_frost: "staff_of_frost",
    staff_of_protection: "staff_of_protection",
    butcher_knife: "butcher_knife",
    dead_raiser: "dead_raiser",
  };
  const file = map[itemId];
  return file ? `./assets/models/weapons/${file}.glb` : null;
}

export const ITEMS: Record<string, ItemDef> = {
  // --- RESOURCES ---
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
  copper: { id: "copper", numId: 109, name: "Copper Bar", icon: "🟧", category: "resource", maxStack: 30, weight: 10, teleportable: false },
  tin: { id: "tin", numId: 110, name: "Tin Bar", icon: "🔩", category: "resource", maxStack: 30, weight: 8, teleportable: false },
  bronze: { id: "bronze", numId: 11, name: "Bronze", icon: "🟧", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  scrap_iron: { id: "scrap_iron", numId: 12, name: "Scrap Iron", icon: "⛓️", category: "resource", maxStack: 30, weight: 10, teleportable: false },
  iron_scrap: { id: "iron_scrap", numId: 111, name: "Scrap Iron", icon: "⛓️", category: "resource", maxStack: 30, weight: 10, teleportable: false },
  iron: { id: "iron", numId: 13, name: "Iron", icon: "⚙️", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  ancient_bark: { id: "ancient_bark", numId: 112, name: "Ancient Bark", icon: "🌿", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  silver_ore: { id: "silver_ore", numId: 14, name: "Silver Ore", icon: "🩶", category: "resource", maxStack: 30, weight: 14, teleportable: false },
  silver: { id: "silver", numId: 15, name: "Silver", icon: "🥈", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  black_metal_scrap: { id: "black_metal_scrap", numId: 16, name: "Black Metal Scrap", icon: "⬛", category: "resource", maxStack: 30, weight: 10, teleportable: false },
  black_metal: { id: "black_metal", numId: 17, name: "Black Metal", icon: "🛡️", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  black_marble: { id: "black_marble", numId: 18, name: "Black Marble", icon: "🪨", category: "resource", maxStack: 50, weight: 5, teleportable: true },
  yggdrasil_wood: { id: "yggdrasil_wood", numId: 113, name: "Yggdrasil Wood", icon: "🌳", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  refined_eitr: { id: "refined_eitr", numId: 19, name: "Refined Eitr", icon: "🟣", category: "resource", maxStack: 30, weight: 2, teleportable: true },
  flametal_ore: { id: "flametal_ore", numId: 20, name: "Flametal Ore", icon: "🔥", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  flametal: { id: "flametal", numId: 21, name: "Flametal", icon: "🔶", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  ashwood: { id: "ashwood", numId: 114, name: "Ashwood", icon: "🪵", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  ancient_ice: { id: "ancient_ice", numId: 22, name: "Ancient Ice", icon: "❄️", category: "resource", maxStack: 50, weight: 4, teleportable: true },
  frost_alloy: { id: "frost_alloy", numId: 115, name: "Frost-Forged Alloy", icon: "❄️", category: "resource", maxStack: 30, weight: 12, teleportable: false },
  coal: { id: "coal", numId: 23, name: "Coal", icon: "🪨", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  surtling_core: { id: "surtling_core", numId: 116, name: "Surtling Core", icon: "☄️", category: "resource", maxStack: 20, weight: 1, teleportable: true },
  wolf_pelt: { id: "wolf_pelt", numId: 24, name: "Wolf Pelt", icon: "🐺", category: "resource", maxStack: 50, weight: 1, teleportable: true },
  chitin: { id: "chitin", numId: 25, name: "Chitin", icon: "🐚", category: "resource", maxStack: 30, weight: 2, teleportable: true },
  fine_wood: { id: "fine_wood", numId: 117, name: "Fine Wood", icon: "🪵", category: "resource", maxStack: 50, weight: 2, teleportable: true },
  flax: { id: "flax", numId: 118, name: "Flax", icon: "🌾", category: "resource", maxStack: 50, weight: 0.2, teleportable: true },
  linen_thread: { id: "linen_thread", numId: 119, name: "Linen Thread", icon: "🧵", category: "resource", maxStack: 50, weight: 0.2, teleportable: true },
  barley: { id: "barley", numId: 120, name: "Barley", icon: "🌾", category: "resource", maxStack: 50, weight: 0.2, teleportable: true },
  barley_flour: { id: "barley_flour", numId: 121, name: "Barley Flour", icon: "🥖", category: "resource", maxStack: 50, weight: 0.2, teleportable: true },
  queen_bee: { id: "queen_bee", numId: 122, name: "Queen Bee", icon: "🐝", category: "resource", maxStack: 10, weight: 0.5, teleportable: true },
  lox_saddle: { id: "lox_saddle", numId: 123, name: "Lox Saddle", icon: "🐴", category: "resource", maxStack: 1, weight: 8, teleportable: true },
  coins: { id: "coins", numId: 124, name: "Gold Coins", icon: "🪙", category: "resource", maxStack: 999, weight: 0.05, teleportable: true },
  amber: { id: "amber", numId: 125, name: "Amber", icon: "🟠", category: "resource", maxStack: 20, weight: 0.1, teleportable: true },
  ruby: { id: "ruby", numId: 126, name: "Ruby", icon: "♦️", category: "resource", maxStack: 20, weight: 0.1, teleportable: true },
  entrails: { id: "entrails", numId: 127, name: "Entrails", icon: "🥩", category: "resource", maxStack: 50, weight: 0.5, teleportable: true },
  thistle: { id: "thistle", numId: 128, name: "Thistle", icon: "🌿", category: "resource", maxStack: 50, weight: 0.1, teleportable: true },
  neck_tail: { id: "neck_tail", numId: 129, name: "Raw Neck Tail", icon: "🦎", category: "resource", maxStack: 20, weight: 0.5, teleportable: true },
  raw_meat: { id: "raw_meat", numId: 33, name: "Raw Boar Meat", icon: "🥩", category: "resource", maxStack: 20, weight: 1, teleportable: true },
  raw_deer_meat: { id: "raw_deer_meat", numId: 130, name: "Raw Deer Meat", icon: "🥩", category: "resource", maxStack: 20, weight: 1, teleportable: true },
  raw_wolf_meat: { id: "raw_wolf_meat", numId: 131, name: "Raw Wolf Meat", icon: "🥩", category: "resource", maxStack: 20, weight: 1, teleportable: true },
  raw_lox_meat: { id: "raw_lox_meat", numId: 132, name: "Raw Lox Meat", icon: "🥩", category: "resource", maxStack: 20, weight: 2, teleportable: true },

  // --- FOODS (3-Slot Buff Model) ---
  raspberry: { id: "raspberry", numId: 30, name: "Raspberries", icon: "🍓", category: "food", maxStack: 50, weight: 0.1, teleportable: true, food: { hpBonus: 7, staminaBonus: 20, eitrBonus: 0, hpRegen: 1, durationSec: 600 } },
  mushroom: { id: "mushroom", numId: 31, name: "Red Mushroom", icon: "🍄", category: "food", maxStack: 50, weight: 0.1, teleportable: true, food: { hpBonus: 15, staminaBonus: 15, eitrBonus: 0, hpRegen: 1, durationSec: 900 } },
  red_mushroom: { id: "red_mushroom", numId: 133, name: "Red Mushroom", icon: "🍄", category: "food", maxStack: 50, weight: 0.1, teleportable: true, food: { hpBonus: 15, staminaBonus: 15, eitrBonus: 0, hpRegen: 1, durationSec: 900 } },
  blueberry: { id: "blueberry", numId: 134, name: "Blueberries", icon: "🫐", category: "food", maxStack: 50, weight: 0.1, teleportable: true, food: { hpBonus: 8, staminaBonus: 25, eitrBonus: 0, hpRegen: 1, durationSec: 600 } },
  cloudberry: { id: "cloudberry", numId: 135, name: "Cloudberries", icon: "🫐", category: "food", maxStack: 50, weight: 0.1, teleportable: true, food: { hpBonus: 15, staminaBonus: 45, eitrBonus: 0, hpRegen: 2, durationSec: 900 } },
  honey: { id: "honey", numId: 32, name: "Honey", icon: "🍯", category: "food", maxStack: 50, weight: 0.2, teleportable: true, food: { hpBonus: 8, staminaBonus: 35, eitrBonus: 0, hpRegen: 3, durationSec: 900 } },
  cooked_meat: { id: "cooked_meat", numId: 34, name: "Cooked Boar Meat", icon: "🍖", category: "food", maxStack: 20, weight: 1, teleportable: true, food: { hpBonus: 30, staminaBonus: 10, eitrBonus: 0, hpRegen: 2, durationSec: 1200 } },
  cooked_boar_meat: { id: "cooked_boar_meat", numId: 136, name: "Cooked Boar Meat", icon: "🍖", category: "food", maxStack: 20, weight: 1, teleportable: true, food: { hpBonus: 30, staminaBonus: 10, eitrBonus: 0, hpRegen: 2, durationSec: 1200 } },
  cooked_deer_meat: { id: "cooked_deer_meat", numId: 137, name: "Cooked Deer Meat", icon: "🥩", category: "food", maxStack: 20, weight: 1, teleportable: true, food: { hpBonus: 45, staminaBonus: 15, eitrBonus: 0, hpRegen: 2.5, durationSec: 1200 } },
  boar_jerky: { id: "boar_jerky", numId: 138, name: "Boar Jerky", icon: "🍖", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 25, staminaBonus: 25, eitrBonus: 0, hpRegen: 2, durationSec: 1800 } },
  queens_jam: { id: "queens_jam", numId: 35, name: "Queen's Jam", icon: "🫐", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 14, staminaBonus: 40, eitrBonus: 0, hpRegen: 2, durationSec: 1200 } },
  sausage: { id: "sausage", numId: 36, name: "Sausages", icon: "🌭", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 55, staminaBonus: 18, eitrBonus: 0, hpRegen: 3, durationSec: 1500 } },
  sausages: { id: "sausages", numId: 139, name: "Sausages", icon: "🌭", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 55, staminaBonus: 18, eitrBonus: 0, hpRegen: 3, durationSec: 1500 } },
  lox_meat_pie: { id: "lox_meat_pie", numId: 140, name: "Lox Meat Pie", icon: "🥧", category: "food", maxStack: 10, weight: 1, teleportable: true, food: { hpBonus: 75, staminaBonus: 24, eitrBonus: 0, hpRegen: 4, durationSec: 1800 } },
  serpent_stew: { id: "serpent_stew", numId: 37, name: "Serpent Stew", icon: "🍲", category: "food", maxStack: 10, weight: 1, teleportable: true, food: { hpBonus: 80, staminaBonus: 26, eitrBonus: 0, hpRegen: 4, durationSec: 1800 } },
  seeker_aspic: { id: "seeker_aspic", numId: 141, name: "Seeker Aspic", icon: "🍮", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 28, staminaBonus: 14, eitrBonus: 85, hpRegen: 3, durationSec: 1500 } },
  stuffed_mushroom: { id: "stuffed_mushroom", numId: 38, name: "Stuffed Mushroom", icon: "🫕", category: "food", maxStack: 20, weight: 0.5, teleportable: true, food: { hpBonus: 25, staminaBonus: 12, eitrBonus: 75, hpRegen: 3, durationSec: 1500 } },

  // --- MEADS ---
  frost_mead: { id: "frost_mead", numId: 40, name: "Frost Resistance Mead", icon: "🧪", category: "mead", maxStack: 10, weight: 1, teleportable: true, meadEffect: "frost_resist" },
  poison_resist_mead: { id: "poison_resist_mead", numId: 42, name: "Poison Resist Mead", icon: "🧪", category: "mead", maxStack: 10, weight: 1, teleportable: true, meadEffect: "poison_resist" },
  healing_mead: { id: "healing_mead", numId: 41, name: "Minor Healing Mead", icon: "❤️", category: "mead", maxStack: 10, weight: 1, teleportable: true, meadEffect: "healing" },

  // --- TOOLS & WEAPONS ---
  torch: { id: "torch", numId: 50, name: "Torch", icon: "🔥", category: "tool", maxStack: 1, weight: 1, teleportable: true, weapon: { damage: 12, damageType: DamageType.Fire, staminaCost: 6, range: 2.2, arcDeg: 75, skill: SkillId.Clubs, knockback: 2 } },
  hammer: { id: "hammer", numId: 51, name: "Hammer", icon: "🔨", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 8, damageType: DamageType.Blunt, staminaCost: 6, range: 2.4, arcDeg: 65, skill: SkillId.Clubs, isHammer: true, knockback: 2 } },
  hoe: { id: "hoe", numId: 52, name: "Hoe", icon: "⛏️", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 6, damageType: DamageType.Blunt, staminaCost: 6, range: 2.2, arcDeg: 60, skill: SkillId.Clubs, isHoe: true, knockback: 1 } },
  club: { id: "club", numId: 53, name: "Wooden Club", icon: "🏏", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 16, damageType: DamageType.Blunt, staminaCost: 7, range: 2.4, arcDeg: 85, skill: SkillId.Clubs, knockback: 5 } },
  stone_axe: { id: "stone_axe", numId: 54, name: "Stone Axe", icon: "🪓", category: "tool", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 18, damageType: DamageType.Slash, chopDamage: 24, toolTier: 1, staminaCost: 8, range: 2.5, arcDeg: 85, skill: SkillId.Axes, knockback: 4 } },
  flint_spear: { id: "flint_spear", numId: 55, name: "Flint Spear", icon: "🔱", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 24, damageType: DamageType.Pierce, staminaCost: 8, range: 2.8, arcDeg: 55, skill: SkillId.Spears, knockback: 3 } },
  flint_knife: { id: "flint_knife", numId: 142, name: "Flint Knife", icon: "🗡️", category: "weapon", maxStack: 1, weight: 0.8, teleportable: true, weapon: { damage: 18, damageType: DamageType.Slash, staminaCost: 5, range: 2.1, arcDeg: 75, skill: SkillId.Knives, knockback: 2 } },
  antler_pickaxe: { id: "antler_pickaxe", numId: 56, name: "Antler Pickaxe", icon: "⛏️", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 18, damageType: DamageType.Pierce, pickaxeDamage: 25, toolTier: 1, staminaCost: 10, range: 2.6, arcDeg: 70, skill: SkillId.Pickaxes, knockback: 3 } },
  crude_bow: { id: "crude_bow", numId: 57, name: "Crude Bow", icon: "🏹", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 26, damageType: DamageType.Pierce, staminaCost: 12, range: 45, arcDeg: 20, skill: SkillId.Bows, twoHanded: true, isBow: true, knockback: 3 } },
  finewood_bow: { id: "finewood_bow", numId: 143, name: "Finewood Bow", icon: "🏹", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 42, damageType: DamageType.Pierce, staminaCost: 13, range: 55, arcDeg: 20, skill: SkillId.Bows, twoHanded: true, isBow: true, knockback: 4 } },
  wood_arrow: { id: "wood_arrow", numId: 58, name: "Wood Arrow", icon: "🏹", category: "ammo", maxStack: 100, weight: 0.1, teleportable: true },
  bone_bolt: { id: "bone_bolt", numId: 144, name: "Bone Bolt", icon: "➹", category: "ammo", maxStack: 100, weight: 0.1, teleportable: true },
  bronze_sword: { id: "bronze_sword", numId: 59, name: "Bronze Sword", icon: "⚔️", category: "weapon", maxStack: 1, weight: 1, teleportable: true, weapon: { damage: 38, damageType: DamageType.Slash, staminaCost: 9, range: 2.8, arcDeg: 95, skill: SkillId.Swords, knockback: 4 } },
  bronze_axe: { id: "bronze_axe", numId: 145, name: "Bronze Axe", icon: "🪓", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 40, damageType: DamageType.Slash, chopDamage: 40, toolTier: 2, staminaCost: 10, range: 2.6, arcDeg: 85, skill: SkillId.Axes, knockback: 5 } },
  bronze_atgeir: { id: "bronze_atgeir", numId: 146, name: "Bronze Atgeir", icon: "🔱", category: "weapon", maxStack: 1, weight: 2.5, teleportable: true, weapon: { damage: 48, damageType: DamageType.Pierce, staminaCost: 14, range: 3.6, arcDeg: 110, skill: SkillId.Polearms, twoHanded: true, knockback: 7 } },
  bronze_pickaxe: { id: "bronze_pickaxe", numId: 60, name: "Bronze Pickaxe", icon: "⛏️", category: "tool", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 25, damageType: DamageType.Pierce, pickaxeDamage: 40, toolTier: 2, staminaCost: 10, range: 2.6, arcDeg: 75, skill: SkillId.Pickaxes, knockback: 4 } },
  iron_mace: { id: "iron_mace", numId: 61, name: "Iron Mace", icon: "🔨", category: "weapon", maxStack: 1, weight: 2, teleportable: true, weapon: { damage: 55, damageType: DamageType.Blunt, staminaCost: 10, range: 2.6, arcDeg: 90, skill: SkillId.Clubs, knockback: 7 } },
  silver_sword: { id: "silver_sword", numId: 62, name: "Silver Sword", icon: "🗡️", category: "weapon", maxStack: 1, weight: 1.2, teleportable: true, weapon: { damage: 78, damageType: DamageType.Slash, staminaCost: 11, range: 2.8, arcDeg: 95, skill: SkillId.Swords, knockback: 5 } },
  blackmetal_sword: { id: "blackmetal_sword", numId: 147, name: "Blackmetal Sword", icon: "⚔️", category: "weapon", maxStack: 1, weight: 1.2, teleportable: true, weapon: { damage: 95, damageType: DamageType.Slash, staminaCost: 12, range: 2.9, arcDeg: 95, skill: SkillId.Swords, knockback: 6 } },
  arbalest: { id: "arbalest", numId: 63, name: "Arbalest", icon: "🏹", category: "weapon", maxStack: 1, weight: 2.5, teleportable: true, weapon: { damage: 160, damageType: DamageType.Pierce, staminaCost: 14, range: 65, arcDeg: 15, skill: SkillId.Crossbows, twoHanded: true, isCrossbow: true, knockback: 8 } },
  staff_of_embers: { id: "staff_of_embers", numId: 64, name: "Staff of Embers", icon: "🪄", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 115, damageType: DamageType.Fire, staminaCost: 2, eitrCost: 35, range: 45, arcDeg: 35, skill: SkillId.ElementalMagic, twoHanded: true, isStaff: true, knockback: 8 } },
  staff_of_frost: { id: "staff_of_frost", numId: 148, name: "Staff of Frost", icon: "❄️", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 45, damageType: DamageType.Frost, staminaCost: 2, eitrCost: 12, range: 38, arcDeg: 30, skill: SkillId.ElementalMagic, twoHanded: true, isStaff: true, knockback: 3 } },
  staff_of_protection: { id: "staff_of_protection", numId: 65, name: "Staff of Protection", icon: "🔮", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 40, damageType: DamageType.Spirit, staminaCost: 2, eitrCost: 45, range: 12, arcDeg: 360, skill: SkillId.BloodMagic, twoHanded: true, isStaff: true, knockback: 2 } },
  dead_raiser: { id: "dead_raiser", numId: 149, name: "Dead Raiser", icon: "💀", category: "weapon", maxStack: 1, weight: 1.5, teleportable: true, weapon: { damage: 30, damageType: DamageType.Spirit, staminaCost: 6, eitrCost: 80, range: 12, arcDeg: 90, skill: SkillId.BloodMagic, twoHanded: true, isStaff: true, knockback: 2 } },

  // --- SHIELDS ---
  wood_shield: { id: "wood_shield", numId: 70, name: "Wood Shield", icon: "🛡️", category: "shield", maxStack: 1, weight: 3, teleportable: true, shield: { blockArmor: 22, parryBonus: 1.5 } },
  bronze_buckler: { id: "bronze_buckler", numId: 71, name: "Bronze Buckler", icon: "🔰", category: "shield", maxStack: 1, weight: 2, teleportable: true, shield: { blockArmor: 36, parryBonus: 2.5 } },
  iron_buckler: { id: "iron_buckler", numId: 150, name: "Iron Buckler", icon: "🛡️", category: "shield", maxStack: 1, weight: 2.5, teleportable: true, shield: { blockArmor: 54, parryBonus: 2.5 } },
  silver_shield: { id: "silver_shield", numId: 151, name: "Silver Shield", icon: "🛡️", category: "shield", maxStack: 1, weight: 4, teleportable: true, shield: { blockArmor: 78, parryBonus: 1.8 } },

  // --- ARMOR & UTILITY ---
  rag_tunic: { id: "rag_tunic", numId: 152, name: "Rag Tunic", icon: "👕", category: "armor", maxStack: 1, weight: 1, teleportable: true, armor: { slot: "chest", armor: 2 } },
  leather_tunic: { id: "leather_tunic", numId: 75, name: "Leather Tunic", icon: "🦺", category: "armor", maxStack: 1, weight: 3, teleportable: true, armor: { slot: "chest", armor: 6 } },
  leather_helm: { id: "leather_helm", numId: 153, name: "Leather Helmet", icon: "🪖", category: "armor", maxStack: 1, weight: 1.5, teleportable: true, armor: { slot: "head", armor: 4 } },
  bronze_cuirass: { id: "bronze_cuirass", numId: 76, name: "Bronze Plate Cuirass", icon: "🛡️", category: "armor", maxStack: 1, weight: 8, teleportable: true, armor: { slot: "chest", armor: 16 } },
  wolf_cape: { id: "wolf_cape", numId: 77, name: "Wolf Fur Cape", icon: "🧥", category: "armor", maxStack: 1, weight: 4, teleportable: true, armor: { slot: "cape", armor: 6, frostResist: true } },
  wolf_fur_cape: { id: "wolf_fur_cape", numId: 154, name: "Wolf Fur Cape", icon: "🧥", category: "armor", maxStack: 1, weight: 4, teleportable: true, armor: { slot: "cape", armor: 6, frostResist: true } },
  wisplight: { id: "wisplight", numId: 78, name: "Wisplight", icon: "✨", category: "accessory", maxStack: 1, weight: 0.5, teleportable: true, armor: { slot: "utility", armor: 0, wisplight: true } },
  megingjord: { id: "megingjord", numId: 79, name: "Megingjord Belt", icon: "🪢", category: "accessory", maxStack: 1, weight: 1, teleportable: true, armor: { slot: "utility", armor: 0, carryBonus: 150 } },

  // --- TROPHIES, OFFERINGS & BOSS KEYS ---
  deer_trophy: { id: "deer_trophy", numId: 80, name: "Deer Trophy", icon: "🦌", category: "trophy", maxStack: 20, weight: 2, teleportable: true },
  ancient_seed: { id: "ancient_seed", numId: 81, name: "Ancient Seed", icon: "🌰", category: "trophy", maxStack: 20, weight: 1, teleportable: true },
  withered_bone: { id: "withered_bone", numId: 82, name: "Withered Bone", icon: "🦴", category: "trophy", maxStack: 20, weight: 1, teleportable: true },
  dragon_egg: { id: "dragon_egg", numId: 83, name: "Dragon Egg", icon: "🥚", category: "trophy", maxStack: 5, weight: 200, teleportable: false },
  fuling_totem: { id: "fuling_totem", numId: 84, name: "Fuling Totem", icon: "🗿", category: "trophy", maxStack: 20, weight: 2, teleportable: true },
  sealbreaker: { id: "sealbreaker", numId: 85, name: "Sealbreaker", icon: "🗝️", category: "trophy", maxStack: 1, weight: 2, teleportable: true },
  fader_bell: { id: "fader_bell", numId: 86, name: "Fader's Bell", icon: "🔔", category: "trophy", maxStack: 5, weight: 5, teleportable: true },
  faders_bell: { id: "faders_bell", numId: 155, name: "Fader's Bell", icon: "🔔", category: "trophy", maxStack: 5, weight: 5, teleportable: true },
  jotunn_heart: { id: "jotunn_heart", numId: 87, name: "Jotunn Heart", icon: "💠", category: "trophy", maxStack: 5, weight: 3, teleportable: true },

  hard_antler: { id: "hard_antler", numId: 90, name: "Hard Antler", icon: "🦌", category: "key", maxStack: 10, weight: 2, teleportable: true },
  swamp_key: { id: "swamp_key", numId: 91, name: "Swamp Key", icon: "🗝️", category: "key", maxStack: 5, weight: 1, teleportable: true },
  wishbone: { id: "wishbone", numId: 92, name: "Wishbone", icon: "🪄", category: "key", maxStack: 1, weight: 1, teleportable: true },
  dragon_tears: { id: "dragon_tears", numId: 93, name: "Dragon Tears", icon: "💧", category: "key", maxStack: 10, weight: 1, teleportable: true },
  dragon_tear: { id: "dragon_tear", numId: 156, name: "Dragon Tears", icon: "💧", category: "key", maxStack: 10, weight: 1, teleportable: true },
  torn_spirit: { id: "torn_spirit", numId: 94, name: "Torn Spirit", icon: "👻", category: "key", maxStack: 10, weight: 1, teleportable: true },
  queen_drop: { id: "queen_drop", numId: 95, name: "Majestic Carapace", icon: "👑", category: "key", maxStack: 5, weight: 2, teleportable: true },
  ashlands_relic: { id: "ashlands_relic", numId: 96, name: "Ashlands Relic", icon: "💎", category: "key", maxStack: 5, weight: 2, teleportable: true },
  crown_of_valheim: { id: "crown_of_valheim", numId: 97, name: "Crown of Valheim", icon: "👑", category: "key", maxStack: 1, weight: 1, teleportable: true },

  trophy_eikthyr: { id: "trophy_eikthyr", numId: 101, name: "Eikthyr Trophy", icon: "⚡", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_elder: { id: "trophy_elder", numId: 102, name: "The Elder Trophy", icon: "🌳", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_bonemass: { id: "trophy_bonemass", numId: 103, name: "Bonemass Trophy", icon: "☠️", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_moder: { id: "trophy_moder", numId: 104, name: "Moder Trophy", icon: "🐉", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_yagluth: { id: "trophy_yagluth", numId: 105, name: "Yagluth Trophy", icon: "🔥", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_queen: { id: "trophy_queen", numId: 106, name: "The Queen Trophy", icon: "🪲", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_fader: { id: "trophy_fader", numId: 107, name: "Fader Trophy", icon: "🐲", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_sovereign: { id: "trophy_sovereign", numId: 108, name: "Frost Sovereign Trophy", icon: "❄️", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
  trophy_frost_sovereign: { id: "trophy_frost_sovereign", numId: 157, name: "Frost Sovereign Trophy", icon: "❄️", category: "trophy", maxStack: 5, weight: 2, teleportable: true },
};

// Populate iconUrl and glbPath automatically
for (const def of Object.values(ITEMS)) {
  def.iconUrl = getItemIconUrl(def.id);
  const glb = getGearGlbPath(def.id);
  if (glb) def.glbPath = glb;
}

export const ITEM_BY_NUM_ID = new Map<number, ItemDef>(
  Object.values(ITEMS).map((it) => [it.numId, it])
);

export type StationType =
  | "hand"
  | "workbench"
  | "forge"
  | "stonecutter"
  | "campfire"
  | "cauldron"
  | "artisan"
  | "black_forge"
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
  { id: "crude_bow", outputItem: "crude_bow", outputQty: 1, station: "workbench", inputs: { wood: 10, leather_scraps: 6 }, starterUnlocked: true },
  { id: "wood_arrow", outputItem: "wood_arrow", outputQty: 20, station: "workbench", inputs: { wood: 8 }, starterUnlocked: true },
  { id: "flint_spear", outputItem: "flint_spear", outputQty: 1, station: "workbench", inputs: { wood: 5, flint: 6, leather_scraps: 2 }, starterUnlocked: true },
  { id: "flint_knife", outputItem: "flint_knife", outputQty: 1, station: "workbench", inputs: { wood: 2, flint: 4, leather_scraps: 2 }, starterUnlocked: true },
  { id: "leather_tunic", outputItem: "leather_tunic", outputQty: 1, station: "workbench", inputs: { deer_hide: 6 } },
  { id: "leather_helm", outputItem: "leather_helm", outputQty: 1, station: "workbench", inputs: { deer_hide: 4 } },
  { id: "antler_pickaxe", outputItem: "antler_pickaxe", outputQty: 1, station: "workbench", inputs: { wood: 10, hard_antler: 1 } },
  { id: "cooked_meat", outputItem: "cooked_meat", outputQty: 1, station: "campfire", inputs: { raw_meat: 1 }, starterUnlocked: true },
  { id: "cooked_deer_meat", outputItem: "cooked_deer_meat", outputQty: 2, station: "campfire", inputs: { raw_deer_meat: 2 } },
  { id: "boar_jerky", outputItem: "boar_jerky", outputQty: 2, station: "cauldron", inputs: { raw_meat: 2, honey: 1 } },
  { id: "queens_jam", outputItem: "queens_jam", outputQty: 4, station: "cauldron", inputs: { raspberry: 6, honey: 2 } },
  { id: "bronze_alloy", outputItem: "bronze", outputQty: 1, station: "forge", inputs: { copper_ore: 2, tin_ore: 1, coal: 2 } },
  { id: "bronze_sword", outputItem: "bronze_sword", outputQty: 1, station: "forge", inputs: { wood: 2, bronze: 6, leather_scraps: 2 } },
  { id: "bronze_axe", outputItem: "bronze_axe", outputQty: 1, station: "forge", inputs: { wood: 4, bronze: 6, leather_scraps: 2 } },
  { id: "bronze_atgeir", outputItem: "bronze_atgeir", outputQty: 1, station: "forge", inputs: { core_wood: 8, bronze: 8 } },
  { id: "bronze_pickaxe", outputItem: "bronze_pickaxe", outputQty: 1, station: "forge", inputs: { core_wood: 3, bronze: 10 } },
  { id: "bronze_buckler", outputItem: "bronze_buckler", outputQty: 1, station: "forge", inputs: { wood: 4, bronze: 8 } },
  { id: "bronze_cuirass", outputItem: "bronze_cuirass", outputQty: 1, station: "forge", inputs: { bronze: 5, deer_hide: 2 } },
  { id: "iron_smelt", outputItem: "iron", outputQty: 1, station: "forge", inputs: { scrap_iron: 1, coal: 1 } },
  { id: "iron_mace", outputItem: "iron_mace", outputQty: 1, station: "forge", inputs: { wood: 4, iron: 12, leather_scraps: 3 } },
  { id: "iron_buckler", outputItem: "iron_buckler", outputQty: 1, station: "forge", inputs: { iron: 10, wood: 4 } },
  { id: "silver_smelt", outputItem: "silver", outputQty: 1, station: "forge", inputs: { silver_ore: 1, coal: 2 } },
  { id: "wolf_cape", outputItem: "wolf_fur_cape", outputQty: 1, station: "workbench", inputs: { wolf_pelt: 6, silver: 2 } },
  { id: "silver_sword", outputItem: "silver_sword", outputQty: 1, station: "forge", inputs: { wood: 2, silver: 16, iron: 4 } },
  { id: "silver_shield", outputItem: "silver_shield", outputQty: 1, station: "forge", inputs: { fine_wood: 10, silver: 8 } },
  { id: "poison_resist_mead", outputItem: "poison_resist_mead", outputQty: 2, station: "cauldron", inputs: { honey: 2, coal: 2, raspberry: 4 } },
  { id: "frost_mead", outputItem: "frost_mead", outputQty: 4, station: "cauldron", inputs: { honey: 10, raspberry: 5 } },
  { id: "healing_mead", outputItem: "healing_mead", outputQty: 4, station: "cauldron", inputs: { honey: 10, raspberry: 10 } },
  { id: "sausages", outputItem: "sausages", outputQty: 4, station: "cauldron", inputs: { raw_meat: 2, withered_bone: 1 } },
  { id: "black_metal_smelt", outputItem: "black_metal", outputQty: 1, station: "forge", inputs: { black_metal_scrap: 1, coal: 2 } },
  { id: "blackmetal_sword", outputItem: "blackmetal_sword", outputQty: 1, station: "forge", inputs: { wood: 2, black_metal: 16 } },
  { id: "lox_meat_pie", outputItem: "lox_meat_pie", outputQty: 2, station: "cauldron", inputs: { raw_lox_meat: 2, barley_flour: 2 } },
  { id: "wisplight", outputItem: "wisplight", outputQty: 1, station: "artisan", inputs: { torn_spirit: 1, silver: 1 } },
  { id: "arbalest", outputItem: "arbalest", outputQty: 1, station: "black_forge", inputs: { yggdrasil_wood: 10, iron: 8 } },
  { id: "seeker_aspic", outputItem: "seeker_aspic", outputQty: 2, station: "cauldron", inputs: { refined_eitr: 2, honey: 2 } },
  { id: "stuffed_mushroom", outputItem: "stuffed_mushroom", outputQty: 2, station: "cauldron", inputs: { red_mushroom: 4, refined_eitr: 2 } },
  { id: "staff_of_embers", outputItem: "staff_of_embers", outputQty: 1, station: "black_forge", inputs: { yggdrasil_wood: 12, refined_eitr: 10 } },
  { id: "staff_of_frost", outputItem: "staff_of_frost", outputQty: 1, station: "black_forge", inputs: { yggdrasil_wood: 12, refined_eitr: 10 } },
  { id: "staff_of_protection", outputItem: "staff_of_protection", outputQty: 1, station: "black_forge", inputs: { yggdrasil_wood: 12, refined_eitr: 10 } },
  { id: "dead_raiser", outputItem: "dead_raiser", outputQty: 1, station: "black_forge", inputs: { yggdrasil_wood: 10, withered_bone: 10, refined_eitr: 16 } },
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
  godotId?: string;
  pieceTypeId: number;
  name: string;
  category: BuildCategory;
  tier: MaterialTier;
  size: [number, number, number];
  cost: Record<string, number>;
  glbPath?: string;
  iconUrl?: string;
  requiresStation?: "workbench" | "stonecutter" | "forge" | "artisan_table" | "black_forge";
  isWorkbench?: boolean;
  isForge?: boolean;
  isStonecutter?: boolean;
  isBlackForge?: boolean;
  isArtisan?: boolean;
  isCauldron?: boolean;
  isFire?: boolean;
  isBed?: boolean;
  isChest?: boolean;
  isDoor?: boolean;
  isProcessor?: "charcoal_kiln" | "smelter" | "blast_furnace" | "spinning_wheel" | "windmill";
  isBeehive?: boolean;
  isUpgrade?: "workbench" | "forge" | "black_forge" | "cauldron";
  isPortal?: boolean;
  isShip?: "raft" | "karve" | "longship" | "drakkar";
  comfortBonus?: number;
  color: number;
}

export const BUILD_PIECES: BuildPieceDef[] = [
  // --- CRAFTING STATIONS ---
  { id: "workbench", pieceTypeId: 1, name: "Workbench", category: "Crafting", tier: MaterialTier.Wood, size: [2.0, 1.1, 1.1], cost: { wood: 10 }, isWorkbench: true, glbPath: "./assets/models/buildings/stations/workbench.glb", iconUrl: "./assets/icons/build/workbench.png", color: 0x8b5a2b },
  { id: "campfire", pieceTypeId: 2, name: "Campfire", category: "Misc", tier: MaterialTier.Wood, size: [1.1, 0.45, 1.1], cost: { stone: 4, wood: 2 }, isFire: true, comfortBonus: 1, glbPath: "./assets/models/buildings/furniture/campfire.glb", iconUrl: "./assets/icons/build/campfire.png", color: 0x5d5852 },
  { id: "cooking_station", pieceTypeId: 22, name: "Cooking Station", category: "Crafting", tier: MaterialTier.Wood, size: [1.1, 0.9, 0.7], cost: { wood: 2 }, isFire: false, glbPath: "./assets/models/buildings/stations/cooking_station.glb", iconUrl: "./assets/icons/build/cooking_station.png", color: 0x8d6338 },
  { id: "forge", pieceTypeId: 15, name: "Forge", category: "Crafting", tier: MaterialTier.Stone, size: [1.6, 1.2, 1.2], cost: { stone: 4, wood: 6, copper_ore: 4 }, requiresStation: "workbench", isForge: true, glbPath: "./assets/models/buildings/stations/forge.glb", iconUrl: "./assets/icons/build/forge.png", color: 0x4b4744 },
  { id: "cauldron", pieceTypeId: 16, name: "Cauldron", category: "Crafting", tier: MaterialTier.Stone, size: [1.1, 0.9, 1.1], cost: { wood: 6, stone: 6, tin_ore: 4 }, requiresStation: "workbench", isCauldron: true, glbPath: "./assets/models/buildings/stations/cauldron.glb", iconUrl: "./assets/icons/build/cauldron.png", color: 0x2f3339 },
  { id: "stonecutter", pieceTypeId: 23, name: "Stonecutter", category: "Crafting", tier: MaterialTier.Stone, size: [1.5, 1.1, 1.0], cost: { wood: 10, stone: 4, iron: 2 }, requiresStation: "workbench", isStonecutter: true, glbPath: "./assets/models/buildings/stations/stonecutter.glb", iconUrl: "./assets/icons/build/stonecutter.png", color: 0x7c7e85 },
  { id: "artisan_table", pieceTypeId: 24, name: "Artisan Table", category: "Crafting", tier: MaterialTier.Wood, size: [1.8, 1.1, 1.2], cost: { wood: 10, dragon_tear: 2 }, requiresStation: "workbench", isArtisan: true, glbPath: "./assets/models/buildings/stations/artisan_table.glb", iconUrl: "./assets/icons/build/artisan_table.png", color: 0x6b93ab },
  { id: "black_forge", pieceTypeId: 25, name: "Black Forge", category: "Crafting", tier: MaterialTier.BlackMarble, size: [1.8, 1.3, 1.3], cost: { black_marble: 8, yggdrasil_wood: 8 }, requiresStation: "workbench", isBlackForge: true, glbPath: "./assets/models/buildings/stations/black_forge.glb", iconUrl: "./assets/icons/build/black_forge.png", color: 0x3b2c48 },
  // Station Upgrades
  { id: "chopping_block", pieceTypeId: 26, name: "Chopping Block", category: "Crafting", tier: MaterialTier.Wood, size: [1.0, 0.9, 0.8], cost: { wood: 10, flint: 6 }, requiresStation: "workbench", isUpgrade: "workbench", glbPath: "./assets/models/buildings/upgrades/chopping_block.glb", iconUrl: "./assets/icons/build/chopping_block.png", color: 0x996d3c },
  { id: "tanning_rack", pieceTypeId: 27, name: "Tanning Rack", category: "Crafting", tier: MaterialTier.Wood, size: [1.0, 0.9, 0.8], cost: { wood: 10, deer_hide: 4 }, requiresStation: "workbench", isUpgrade: "workbench", glbPath: "./assets/models/buildings/upgrades/tanning_rack.glb", iconUrl: "./assets/icons/build/tanning_rack.png", color: 0xa87d4e },
  { id: "forge_cooler", pieceTypeId: 28, name: "Forge Cooler", category: "Crafting", tier: MaterialTier.Wood, size: [1.0, 0.9, 0.8], cost: { wood: 10, copper_ore: 4 }, requiresStation: "forge", isUpgrade: "forge", glbPath: "./assets/models/buildings/upgrades/forge_cooler.glb", iconUrl: "./assets/icons/build/forge_cooler.png", color: 0x4d7396 },
  { id: "smiths_anvil", pieceTypeId: 29, name: "Smith's Anvil", category: "Crafting", tier: MaterialTier.WoodIron, size: [1.0, 0.9, 0.8], cost: { iron: 10, wood: 4 }, requiresStation: "forge", isUpgrade: "forge", glbPath: "./assets/models/buildings/upgrades/smiths_anvil.glb", iconUrl: "./assets/icons/build/smiths_anvil.png", color: 0x5d616b },
  { id: "spice_rack", pieceTypeId: 30, name: "Spice Rack", category: "Crafting", tier: MaterialTier.Wood, size: [1.0, 0.9, 0.8], cost: { wood: 6, honey: 4 }, requiresStation: "workbench", isUpgrade: "cauldron", glbPath: "./assets/models/buildings/upgrades/spice_rack.glb", iconUrl: "./assets/icons/build/spice_rack.png", color: 0xb88542 },
  // Processors & Beehive
  { id: "charcoal_kiln", pieceTypeId: 31, name: "Charcoal Kiln", category: "Crafting", tier: MaterialTier.Stone, size: [1.8, 2.2, 1.8], cost: { stone: 12, surtling_core: 2 }, requiresStation: "workbench", isProcessor: "charcoal_kiln", glbPath: "./assets/models/buildings/processors/charcoal_kiln.glb", iconUrl: "./assets/icons/build/charcoal_kiln.png", color: 0x6a6764 },
  { id: "smelter", pieceTypeId: 32, name: "Smelter", category: "Crafting", tier: MaterialTier.Stone, size: [2.0, 2.1, 2.0], cost: { stone: 14, surtling_core: 2 }, requiresStation: "workbench", isProcessor: "smelter", glbPath: "./assets/models/buildings/processors/smelter.glb", iconUrl: "./assets/icons/build/smelter.png", color: 0x73564c },
  { id: "blast_furnace", pieceTypeId: 33, name: "Blast Furnace", category: "Crafting", tier: MaterialTier.Stone, size: [2.2, 2.6, 2.2], cost: { stone: 16, iron: 8, surtling_core: 2 }, requiresStation: "artisan_table", isProcessor: "blast_furnace", glbPath: "./assets/models/buildings/processors/blast_furnace.glb", iconUrl: "./assets/icons/build/blast_furnace.png", color: 0x4b4e57 },
  { id: "spinning_wheel", pieceTypeId: 34, name: "Spinning Wheel", category: "Crafting", tier: MaterialTier.Wood, size: [1.4, 1.4, 1.0], cost: { wood: 12, iron: 4 }, requiresStation: "artisan_table", isProcessor: "spinning_wheel", glbPath: "./assets/models/buildings/processors/spinning_wheel.glb", iconUrl: "./assets/icons/build/spinning_wheel.png", color: 0xa37843 },
  { id: "windmill", pieceTypeId: 35, name: "Windmill", category: "Crafting", tier: MaterialTier.Stone, size: [2.4, 4.2, 2.4], cost: { stone: 16, wood: 20, iron: 8 }, requiresStation: "artisan_table", isProcessor: "windmill", glbPath: "./assets/models/buildings/processors/windmill.glb", iconUrl: "./assets/icons/build/windmill.png", color: 0xb8a382 },
  { id: "beehive", pieceTypeId: 36, name: "Beehive", category: "Crafting", tier: MaterialTier.Wood, size: [0.95, 1.15, 0.95], cost: { wood: 10, queen_bee: 1 }, requiresStation: "workbench", isBeehive: true, glbPath: "./assets/models/buildings/processors/beehive.glb", iconUrl: "./assets/icons/build/beehive.png", color: 0xdcb039 },

  // --- STRUCTURES, DOORS & WINDOWS ---
  { id: "wood_floor", pieceTypeId: 3, name: "Wood Floor 2x2", category: "Building", tier: MaterialTier.Wood, size: [2.0, 0.2, 2.0], cost: { wood: 2 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_floor.glb", iconUrl: "./assets/icons/build/wood_floor.png", color: 0x9c6e3b },
  { id: "wood_floor_1x1", pieceTypeId: 37, name: "Wood Floor 1x1", category: "Building", tier: MaterialTier.Wood, size: [1.0, 0.2, 1.0], cost: { wood: 1 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_floor_1x1.glb", iconUrl: "./assets/icons/build/wood_floor_1x1.png", color: 0x9c6e3b },
  { id: "wood_wall", pieceTypeId: 4, name: "Wood Wall 2x2", category: "Building", tier: MaterialTier.Wood, size: [2.0, 2.0, 0.24], cost: { wood: 2 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_wall.glb", iconUrl: "./assets/icons/build/wood_wall.png", color: 0x885c30 },
  { id: "wood_half_wall", pieceTypeId: 38, name: "Wood Half Wall", category: "Building", tier: MaterialTier.Wood, size: [2.0, 1.0, 0.24], cost: { wood: 1 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_half_wall.glb", iconUrl: "./assets/icons/build/wood_half_wall.png", color: 0x885c30 },
  { id: "wood_stair", pieceTypeId: 39, name: "Wood Stairs", category: "Building", tier: MaterialTier.Wood, size: [2.0, 2.0, 2.0], cost: { wood: 4 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_stair.glb", iconUrl: "./assets/icons/build/wood_stair.png", color: 0x8c5e33 },
  { id: "wood_ladder", pieceTypeId: 40, name: "Wood Ladder", category: "Building", tier: MaterialTier.Wood, size: [1.0, 2.0, 2.0], cost: { wood: 2 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_ladder.glb", iconUrl: "./assets/icons/build/wood_ladder.png", color: 0x80552e },
  { id: "wood_pole", godotId: "wood_post", pieceTypeId: 5, name: "Wood Beam 2m", category: "Building", tier: MaterialTier.Wood, size: [0.28, 2.0, 0.28], cost: { wood: 1 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_post.glb", iconUrl: "./assets/icons/build/wood_post.png", color: 0x764f28 },
  { id: "wood_roof", pieceTypeId: 6, name: "Thatch Roof 2x2", category: "Building", tier: MaterialTier.Wood, size: [2.1, 0.35, 2.1], cost: { wood: 2 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_roof.glb", iconUrl: "./assets/icons/build/wood_roof.png", color: 0xa6894b },
  { id: "wood_roof_26", pieceTypeId: 41, name: "Thatch Roof 26°", category: "Building", tier: MaterialTier.Wood, size: [2.1, 1.0, 2.1], cost: { wood: 2 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_roof_26.glb", iconUrl: "./assets/icons/build/wood_roof_26.png", color: 0xa6894b },
  { id: "wood_roof_45", pieceTypeId: 42, name: "Thatch Roof 45°", category: "Building", tier: MaterialTier.Wood, size: [2.1, 2.0, 2.1], cost: { wood: 2 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_roof_45.glb", iconUrl: "./assets/icons/build/wood_roof_45.png", color: 0x9e8244 },
  // 6 Interactive Doors & Windows (matching Godot V12)
  { id: "wood_door", pieceTypeId: 7, name: "Wood Door", category: "Building", tier: MaterialTier.Wood, size: [2.0, 2.0, 0.24], cost: { wood: 4 }, requiresStation: "workbench", isDoor: true, glbPath: "./assets/models/buildings/structures/wood_door.glb", iconUrl: "./assets/icons/build/wood_door.png", color: 0x6f4b27 },
  { id: "iron_gate", pieceTypeId: 43, name: "Iron Gate", category: "Building", tier: MaterialTier.WoodIron, size: [2.0, 2.0, 0.24], cost: { iron: 4, wood: 2 }, requiresStation: "forge", isDoor: true, glbPath: "./assets/models/buildings/structures/iron_gate.glb", iconUrl: "./assets/icons/build/iron_gate.png", color: 0x525966 },
  { id: "darkwood_gate", pieceTypeId: 44, name: "Carved Double Door", category: "Building", tier: MaterialTier.CoreWood, size: [2.4, 2.2, 0.28], cost: { core_wood: 6, bronze: 2 }, requiresStation: "workbench", isDoor: true, glbPath: "./assets/models/buildings/structures/darkwood_gate.glb", iconUrl: "./assets/icons/build/darkwood_gate.png", color: 0x5c3d24 },
  { id: "wood_window", pieceTypeId: 45, name: "Wood Window Wall", category: "Building", tier: MaterialTier.Wood, size: [2.0, 2.0, 0.24], cost: { wood: 3 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_window.glb", iconUrl: "./assets/icons/build/wood_window.png", color: 0x8f663d },
  { id: "glass_window", pieceTypeId: 46, name: "Crystal Window Wall", category: "Building", tier: MaterialTier.Wood, size: [2.0, 2.0, 0.24], cost: { wood: 2, resin: 4 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/glass_window.glb", iconUrl: "./assets/icons/build/glass_window.png", color: 0x94c7e0 },
  { id: "stone_arch_window", pieceTypeId: 47, name: "Stone Arch Window", category: "Building", tier: MaterialTier.Stone, size: [2.0, 2.0, 0.60], cost: { stone: 5 }, requiresStation: "stonecutter", glbPath: "./assets/models/buildings/structures/stone_arch_window.glb", iconUrl: "./assets/icons/build/stone_arch_window.png", color: 0x858a94 },
  { id: "core_beam", godotId: "core_wood_pole", pieceTypeId: 8, name: "Core Wood Pole 4m", category: "Building", tier: MaterialTier.CoreWood, size: [0.32, 4.0, 0.32], cost: { core_wood: 2 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/core_wood_pole.glb", iconUrl: "./assets/icons/build/core_wood_pole.png", color: 0x5e3c1f },
  { id: "stone_wall", pieceTypeId: 9, name: "Stone Wall 2x2", category: "Building", tier: MaterialTier.Stone, size: [2.0, 2.0, 0.6], cost: { stone: 6 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/stone_wall.glb", iconUrl: "./assets/icons/build/stone_wall.png", color: 0x7a7f85 },
  { id: "stone_stair", pieceTypeId: 48, name: "Stone Stairs", category: "Building", tier: MaterialTier.Stone, size: [2.0, 2.0, 2.0], cost: { stone: 8 }, requiresStation: "stonecutter", glbPath: "./assets/models/buildings/structures/stone_stair.glb", iconUrl: "./assets/icons/build/stone_stair.png", color: 0x828791 },
  { id: "iron_beam", godotId: "wood_iron_beam", pieceTypeId: 10, name: "Wood-Iron Beam", category: "Building", tier: MaterialTier.WoodIron, size: [0.35, 2.0, 0.35], cost: { wood: 2, iron: 1 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/wood_iron_beam.glb", iconUrl: "./assets/icons/build/wood_iron_beam.png", color: 0x3b3f47 },
  { id: "marble_block", godotId: "black_marble_block", pieceTypeId: 11, name: "Black Marble Block", category: "Building", tier: MaterialTier.BlackMarble, size: [2.0, 2.0, 0.8], cost: { black_marble: 4 }, requiresStation: "workbench", glbPath: "./assets/models/buildings/structures/black_marble_block.glb", iconUrl: "./assets/icons/build/black_marble_block.png", color: 0x262930 },

  // --- FURNITURE & PORTALS ---
  { id: "chest", godotId: "wood_chest", pieceTypeId: 12, name: "Wooden Chest", category: "Furniture", tier: MaterialTier.Wood, size: [1.2, 0.75, 0.75], cost: { wood: 10 }, requiresStation: "workbench", isChest: true, glbPath: "./assets/models/buildings/furniture/wood_chest.glb", iconUrl: "./assets/icons/build/wood_chest.png", color: 0x7c4e24 },
  { id: "reinforced_chest", pieceTypeId: 49, name: "Reinforced Chest", category: "Furniture", tier: MaterialTier.WoodIron, size: [1.4, 0.85, 0.85], cost: { wood: 10, iron: 2 }, requiresStation: "forge", isChest: true, glbPath: "./assets/models/buildings/furniture/reinforced_chest.glb", iconUrl: "./assets/icons/build/reinforced_chest.png", color: 0x6b5747 },
  { id: "blackmetal_chest", pieceTypeId: 50, name: "Blackmetal Chest", category: "Furniture", tier: MaterialTier.BlackMarble, size: [1.5, 0.9, 0.9], cost: { wood: 10, black_metal: 6 }, requiresStation: "artisan_table", isChest: true, glbPath: "./assets/models/buildings/furniture/blackmetal_chest.glb", iconUrl: "./assets/icons/build/blackmetal_chest.png", color: 0x3d5747 },
  { id: "bed", pieceTypeId: 13, name: "Viking Bed", category: "Furniture", tier: MaterialTier.Wood, size: [1.2, 0.65, 2.2], cost: { wood: 8 }, requiresStation: "workbench", isBed: true, comfortBonus: 2, glbPath: "./assets/models/buildings/furniture/bed.glb", iconUrl: "./assets/icons/build/bed.png", color: 0x8f5b34 },
  { id: "rug", godotId: "deer_rug", pieceTypeId: 14, name: "Deer Hide Rug", category: "Furniture", tier: MaterialTier.Wood, size: [1.8, 0.08, 1.4], cost: { deer_hide: 4 }, requiresStation: "workbench", comfortBonus: 1, glbPath: "./assets/models/buildings/furniture/deer_rug.glb", iconUrl: "./assets/icons/build/deer_rug.png", color: 0x9b7049 },
  { id: "wood_table", pieceTypeId: 51, name: "Wood Table", category: "Furniture", tier: MaterialTier.Wood, size: [2.0, 0.82, 1.1], cost: { wood: 6 }, requiresStation: "workbench", comfortBonus: 1, glbPath: "./assets/models/buildings/furniture/wood_table.glb", iconUrl: "./assets/icons/build/wood_table.png", color: 0x8f6138 },
  { id: "wood_bench", pieceTypeId: 52, name: "Wood Bench", category: "Furniture", tier: MaterialTier.Wood, size: [1.8, 0.5, 0.55], cost: { wood: 4 }, requiresStation: "workbench", comfortBonus: 1, glbPath: "./assets/models/buildings/furniture/wood_bench.glb", iconUrl: "./assets/icons/build/wood_bench.png", color: 0x855933 },
  { id: "portal", pieceTypeId: 17, name: "Runic Portal", category: "Misc", tier: MaterialTier.CoreWood, size: [2.2, 2.8, 0.5], cost: { wood: 12, core_wood: 6 }, requiresStation: "workbench", isPortal: true, glbPath: "./assets/models/buildings/furniture/portal.glb", iconUrl: "./assets/icons/build/portal.png", color: 0x3f2d5e },

  // --- SHIPS ---
  { id: "raft", godotId: "ship_raft", pieceTypeId: 18, name: "Raft", category: "Ships", tier: MaterialTier.Wood, size: [2.8, 0.5, 3.8], cost: { wood: 20, leather_scraps: 6 }, requiresStation: "workbench", isShip: "raft", glbPath: "./assets/models/world/ships/ship_raft.glb", iconUrl: "./assets/icons/build/ship_raft.png", color: 0x93693a },
  { id: "karve", godotId: "ship_karve", pieceTypeId: 19, name: "Karve", category: "Ships", tier: MaterialTier.Wood, size: [3.0, 1.0, 6.2], cost: { wood: 30, bronze: 4, deer_hide: 8 }, requiresStation: "workbench", isShip: "karve", glbPath: "./assets/models/world/ships/ship_karve.glb", iconUrl: "./assets/icons/build/ship_karve.png", color: 0x7b522c },
  { id: "longship", godotId: "ship_longship", pieceTypeId: 20, name: "Longship", category: "Ships", tier: MaterialTier.CoreWood, size: [3.8, 1.4, 11.0], cost: { wood: 40, iron: 10, deer_hide: 10 }, requiresStation: "workbench", isShip: "longship", glbPath: "./assets/models/world/ships/ship_longship.glb", iconUrl: "./assets/icons/build/ship_longship.png", color: 0x623f21 },
  { id: "drakkar", godotId: "ship_drakkar", pieceTypeId: 21, name: "Drakkar", category: "Ships", tier: MaterialTier.BlackMarble, size: [4.8, 1.8, 14.5], cost: { ashwood: 50, flametal: 12 }, requiresStation: "workbench", isShip: "drakkar", glbPath: "./assets/models/world/ships/ship_drakkar.glb", iconUrl: "./assets/icons/build/ship_drakkar.png", color: 0x432a24 },
];

export const BUILD_PIECE_BY_TYPE_ID = new Map<number, BuildPieceDef>(
  BUILD_PIECES.map((p) => [p.pieceTypeId, p])
);

export const BUILD_PIECE_BY_ID = new Map<string, BuildPieceDef>();
for (const p of BUILD_PIECES) {
  BUILD_PIECE_BY_ID.set(p.id, p);
  if (p.godotId) BUILD_PIECE_BY_ID.set(p.godotId, p);
}

export interface BossDef {
  id: string;
  godotId: string;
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
  glbPath: string;
}

export const FORSAKEN_BOSSES: BossDef[] = [
  { id: "eikthyr", godotId: "eikthyr", index: 0, name: "Eikthyr", biome: BiomeId.Meadows, hp: 500, damage: 18, damageType: DamageType.Lightning, offeringItem: "deer_trophy", offeringCount: 2, unlockDrop: "hard_antler", trophyItem: "trophy_eikthyr", powerName: "Eikthyr", powerDesc: "-60% Sprint & Jump stamina cost", color: 0x68d4ff, scale: 2.3, glbPath: "./assets/models/bosses/eikthyr.glb" },
  { id: "elder", godotId: "the_elder", index: 1, name: "The Elder", biome: BiomeId.BlackForest, hp: 1800, damage: 34, damageType: DamageType.Pierce, offeringItem: "ancient_seed", offeringCount: 3, unlockDrop: "swamp_key", trophyItem: "trophy_elder", powerName: "The Elder", powerDesc: "+60% Wood-chopping damage", color: 0x478c41, scale: 3.4, glbPath: "./assets/models/bosses/the_elder.glb" },
  { id: "bonemass", godotId: "bonemass", index: 2, name: "Bonemass", biome: BiomeId.Swamp, hp: 3200, damage: 48, damageType: DamageType.Poison, offeringItem: "withered_bone", offeringCount: 10, unlockDrop: "wishbone", trophyItem: "trophy_bonemass", powerName: "Bonemass", powerDesc: "Resistance to Blunt, Slash & Pierce", color: 0x6da63c, scale: 3.6, glbPath: "./assets/models/bosses/bonemass.glb" },
  { id: "moder", godotId: "moder", index: 3, name: "Moder", biome: BiomeId.Mountain, hp: 4500, damage: 62, damageType: DamageType.Frost, offeringItem: "dragon_egg", offeringCount: 3, unlockDrop: "dragon_tear", trophyItem: "trophy_moder", powerName: "Moder", powerDesc: "Guaranteed tailwind while sailing", color: 0x99d9f5, scale: 3.8, glbPath: "./assets/models/bosses/moder.glb" },
  { id: "yagluth", godotId: "yagluth", index: 4, name: "Yagluth", biome: BiomeId.Plains, hp: 6000, damage: 78, damageType: DamageType.Fire, offeringItem: "fuling_totem", offeringCount: 5, unlockDrop: "torn_spirit", trophyItem: "trophy_yagluth", powerName: "Yagluth", powerDesc: "Resistance to Fire, Frost & Lightning", color: 0xff6e38, scale: 4.0, glbPath: "./assets/models/bosses/yagluth.glb" },
  { id: "queen", godotId: "the_queen", index: 5, name: "The Queen", biome: BiomeId.Mistlands, hp: 7800, damage: 92, damageType: DamageType.Slash, offeringItem: "sealbreaker", offeringCount: 1, unlockDrop: "queen_drop", trophyItem: "trophy_queen", powerName: "The Queen", powerDesc: "+100% Eitr regen & faster mining", color: 0xb266ff, scale: 4.2, glbPath: "./assets/models/bosses/the_queen.glb" },
  { id: "fader", godotId: "fader", index: 6, name: "Fader", biome: BiomeId.Ashlands, hp: 9600, damage: 110, damageType: DamageType.Fire, offeringItem: "faders_bell", offeringCount: 3, unlockDrop: "ashlands_relic", trophyItem: "trophy_fader", powerName: "Fader", powerDesc: "+300 Carry Weight & +10% Move Speed", color: 0x35d47d, scale: 4.4, glbPath: "./assets/models/bosses/fader.glb" },
  { id: "sovereign", godotId: "frost_sovereign", index: 7, name: "The Frost Sovereign", biome: BiomeId.DeepNorth, hp: 12000, damage: 130, damageType: DamageType.Frost, offeringItem: "jotunn_heart", offeringCount: 3, unlockDrop: "crown_of_valheim", trophyItem: "trophy_frost_sovereign", powerName: "Frost Sovereign", powerDesc: "Freezing immunity & +25% Melee/Magic Damage", color: 0xc2f0ff, scale: 4.6, glbPath: "./assets/models/bosses/frost_sovereign.glb" },
];

export function findBossById(id: string): BossDef | undefined {
  return FORSAKEN_BOSSES.find((b) => b.id === id || b.godotId === id);
}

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
  glbPath: string;
  fearsFire?: boolean;
}

export const CREATURES: Record<string, CreatureDef> = {
  boar: { id: "boar", typeId: 1, name: "Boar", biome: BiomeId.Meadows, hp: 20, damage: 10, damageType: DamageType.Blunt, speed: 4.6, aggroRange: 9, giveUpRange: 18, hostile: true, weaknesses: [], resistances: [], drops: [{ item: "raw_meat", min: 1, max: 2, chance: 1 }, { item: "leather_scraps", min: 1, max: 2, chance: 1 }], color: 0x704a32, scale: 0.9, glbPath: "./assets/models/creatures/boar.glb", fearsFire: true },
  deer: { id: "deer", typeId: 2, name: "Deer", biome: BiomeId.Meadows, hp: 15, damage: 0, damageType: DamageType.Blunt, speed: 6.2, aggroRange: 12, giveUpRange: 24, hostile: false, weaknesses: [], resistances: [], drops: [{ item: "raw_deer_meat", min: 1, max: 2, chance: 1 }, { item: "deer_hide", min: 1, max: 2, chance: 1 }, { item: "deer_trophy", min: 1, max: 1, chance: 0.65 }], color: 0x9c673b, scale: 1.0, glbPath: "./assets/models/creatures/deer.glb" },
  neck: { id: "neck", typeId: 3, name: "Neck", biome: BiomeId.Meadows, hp: 15, damage: 8, damageType: DamageType.Blunt, speed: 4.0, aggroRange: 10, giveUpRange: 18, hostile: true, weaknesses: [], resistances: [], drops: [{ item: "neck_tail", min: 1, max: 1, chance: 0.8 }], color: 0x4ca64c, scale: 0.8, glbPath: "./assets/models/creatures/neck.glb" },
  greyling: { id: "greyling", typeId: 4, name: "Greyling", biome: BiomeId.Meadows, hp: 25, damage: 8, damageType: DamageType.Slash, speed: 4.4, aggroRange: 12, giveUpRange: 20, hostile: true, weaknesses: [DamageType.Fire], resistances: [], drops: [{ item: "resin", min: 1, max: 2, chance: 1 }, { item: "wood", min: 1, max: 1, chance: 0.5 }], color: 0x4d5a46, scale: 0.95, glbPath: "./assets/models/creatures/greyling.glb", fearsFire: true },
  greydwarf: { id: "greydwarf", typeId: 5, name: "Greydwarf", biome: BiomeId.BlackForest, hp: 50, damage: 18, damageType: DamageType.Slash, speed: 4.8, aggroRange: 16, giveUpRange: 26, hostile: true, weaknesses: [DamageType.Fire], resistances: [], drops: [{ item: "stone", min: 1, max: 2, chance: 1 }, { item: "resin", min: 1, max: 2, chance: 1 }, { item: "ancient_seed", min: 1, max: 1, chance: 0.3 }], color: 0x3b4d44, scale: 1.05, glbPath: "./assets/models/creatures/greydwarf.glb", fearsFire: true },
  skeleton: { id: "skeleton", typeId: 14, name: "Skeleton", biome: BiomeId.BlackForest, hp: 45, damage: 22, damageType: DamageType.Slash, speed: 4.6, aggroRange: 16, giveUpRange: 26, hostile: true, weaknesses: [DamageType.Blunt, DamageType.Fire], resistances: [DamageType.Pierce], drops: [{ item: "withered_bone", min: 1, max: 2, chance: 0.6 }, { item: "surtling_core", min: 1, max: 1, chance: 0.35 }], color: 0xd8d2c0, scale: 1.0, glbPath: "./assets/models/creatures/skeleton_minion.glb" },
  troll: { id: "troll", typeId: 6, name: "Troll", biome: BiomeId.BlackForest, hp: 420, damage: 60, damageType: DamageType.Blunt, speed: 4.3, aggroRange: 20, giveUpRange: 34, hostile: true, weaknesses: [DamageType.Pierce], resistances: [DamageType.Blunt], drops: [{ item: "deer_hide", min: 5, max: 8, chance: 1 }, { item: "ancient_seed", min: 1, max: 2, chance: 0.6 }, { item: "coins", min: 10, max: 25, chance: 1 }], color: 0x446d91, scale: 2.2, glbPath: "./assets/models/creatures/troll.glb" },
  draugr: { id: "draugr", typeId: 7, name: "Draugr", biome: BiomeId.Swamp, hp: 110, damage: 45, damageType: DamageType.Slash, speed: 4.7, aggroRange: 16, giveUpRange: 26, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Poison], drops: [{ item: "withered_bone", min: 1, max: 2, chance: 0.55 }, { item: "scrap_iron", min: 1, max: 2, chance: 0.45 }, { item: "entrails", min: 1, max: 2, chance: 0.8 }], color: 0x3f5e48, scale: 1.15, glbPath: "./assets/models/creatures/draugr.glb" },
  blob: { id: "blob", typeId: 15, name: "Blob", biome: BiomeId.Swamp, hp: 70, damage: 32, damageType: DamageType.Poison, speed: 3.6, aggroRange: 14, giveUpRange: 24, hostile: true, weaknesses: [DamageType.Blunt, DamageType.Frost], resistances: [DamageType.Poison, DamageType.Pierce], drops: [{ item: "surtling_core", min: 1, max: 1, chance: 0.4 }, { item: "withered_bone", min: 1, max: 1, chance: 0.5 }], color: 0x5aa632, scale: 1.0, glbPath: "./assets/models/creatures/blob.glb" },
  abomination: { id: "abomination", typeId: 16, name: "Abomination", biome: BiomeId.Swamp, hp: 600, damage: 72, damageType: DamageType.Blunt, speed: 3.9, aggroRange: 18, giveUpRange: 30, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Pierce, DamageType.Poison], drops: [{ item: "ancient_bark", min: 4, max: 6, chance: 1 }, { item: "withered_bone", min: 2, max: 3, chance: 0.8 }], color: 0x454e34, scale: 2.0, glbPath: "./assets/models/creatures/abomination.glb" },
  wolf: { id: "wolf", typeId: 8, name: "Wolf", biome: BiomeId.Mountain, hp: 120, damage: 65, damageType: DamageType.Slash, speed: 7.4, aggroRange: 18, giveUpRange: 28, hostile: true, weaknesses: [], resistances: [DamageType.Frost], drops: [{ item: "wolf_pelt", min: 1, max: 2, chance: 1 }, { item: "raw_wolf_meat", min: 1, max: 2, chance: 1 }], color: 0x9ca4ad, scale: 1.0, glbPath: "./assets/models/creatures/wolf.glb" },
  drake: { id: "drake", typeId: 17, name: "Drake", biome: BiomeId.Mountain, hp: 140, damage: 58, damageType: DamageType.Frost, speed: 6.6, aggroRange: 22, giveUpRange: 34, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Frost], drops: [{ item: "dragon_egg", min: 1, max: 1, chance: 0.25 }, { item: "silver_ore", min: 1, max: 2, chance: 0.4 }], color: 0x6ea8d6, scale: 1.3, glbPath: "./assets/models/creatures/drake.glb" },
  fuling: { id: "fuling", typeId: 9, name: "Fuling", biome: BiomeId.Plains, hp: 200, damage: 85, damageType: DamageType.Slash, speed: 5.8, aggroRange: 18, giveUpRange: 28, hostile: true, weaknesses: [], resistances: [], drops: [{ item: "black_metal_scrap", min: 1, max: 3, chance: 1 }, { item: "fuling_totem", min: 1, max: 1, chance: 0.35 }], color: 0x62803a, scale: 0.95, glbPath: "./assets/models/creatures/fuling.glb" },
  deathsquito: { id: "deathsquito", typeId: 18, name: "Deathsquito", biome: BiomeId.Plains, hp: 25, damage: 90, damageType: DamageType.Pierce, speed: 9.0, aggroRange: 24, giveUpRange: 36, hostile: true, weaknesses: [], resistances: [], drops: [{ item: "feathers", min: 1, max: 2, chance: 1 }], color: 0x7a4238, scale: 0.85, glbPath: "./assets/models/creatures/deathsquito.glb" },
  lox: { id: "lox", typeId: 19, name: "Lox", biome: BiomeId.Plains, hp: 850, damage: 110, damageType: DamageType.Blunt, speed: 4.2, aggroRange: 14, giveUpRange: 24, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Blunt, DamageType.Slash], drops: [{ item: "raw_lox_meat", min: 3, max: 5, chance: 1 }, { item: "deer_hide", min: 4, max: 6, chance: 1 }], color: 0x8a643d, scale: 2.0, glbPath: "./assets/models/creatures/lox.glb" },
  sea_serpent: { id: "sea_serpent", typeId: 10, name: "Sea Serpent", biome: BiomeId.Ocean, hp: 400, damage: 70, damageType: DamageType.Pierce, speed: 7.8, aggroRange: 30, giveUpRange: 50, hostile: true, weaknesses: [DamageType.Frost], resistances: [DamageType.Fire], drops: [{ item: "raw_meat", min: 4, max: 6, chance: 1 }], color: 0x20687d, scale: 2.2, glbPath: "./assets/models/creatures/sea_serpent.glb" },
  serpent: { id: "serpent", typeId: 10, name: "Sea Serpent", biome: BiomeId.Ocean, hp: 400, damage: 70, damageType: DamageType.Pierce, speed: 7.8, aggroRange: 30, giveUpRange: 50, hostile: true, weaknesses: [DamageType.Frost], resistances: [DamageType.Fire], drops: [{ item: "raw_meat", min: 4, max: 6, chance: 1 }], color: 0x20687d, scale: 2.2, glbPath: "./assets/models/creatures/sea_serpent.glb" },
  seeker: { id: "seeker", typeId: 11, name: "Seeker", biome: BiomeId.Mistlands, hp: 320, damage: 95, damageType: DamageType.Pierce, speed: 6.2, aggroRange: 18, giveUpRange: 30, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Blunt, DamageType.Slash, DamageType.Pierce], drops: [{ item: "refined_eitr", min: 1, max: 2, chance: 0.7 }, { item: "sealbreaker", min: 1, max: 1, chance: 0.2 }], color: 0x4b3b69, scale: 1.3, glbPath: "./assets/models/creatures/seeker.glb" },
  charred: { id: "charred", typeId: 12, name: "Charred Warrior", biome: BiomeId.Ashlands, hp: 450, damage: 115, damageType: DamageType.Slash, speed: 5.6, aggroRange: 18, giveUpRange: 30, hostile: true, weaknesses: [DamageType.Spirit, DamageType.Frost], resistances: [DamageType.Fire], drops: [{ item: "flametal_ore", min: 1, max: 2, chance: 0.6 }, { item: "faders_bell", min: 1, max: 1, chance: 0.25 }], color: 0x3b1f1c, scale: 1.2, glbPath: "./assets/models/creatures/charred.glb" },
  frost_giant: { id: "frost_giant", typeId: 13, name: "Frost Giant", biome: BiomeId.DeepNorth, hp: 650, damage: 135, damageType: DamageType.Blunt, speed: 4.5, aggroRange: 20, giveUpRange: 34, hostile: true, weaknesses: [DamageType.Fire], resistances: [DamageType.Frost], drops: [{ item: "frost_alloy", min: 2, max: 4, chance: 1 }, { item: "jotunn_heart", min: 1, max: 1, chance: 0.3 }], color: 0x8cc8eb, scale: 2.2, glbPath: "./assets/models/creatures/frost_giant.glb" },
};
