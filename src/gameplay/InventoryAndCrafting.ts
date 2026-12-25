// 32-Slot Inventory (8 Hotbar + 24 Bag), Equipment, Carry Weight & Atomic Crafting (survival-crafting)
import { ITEMS, ItemDef, RECIPES, RecipeDef, StationType } from "../shared/gameData";
import { StatsAndSkills } from "./StatsAndSkills";

export interface InventorySlot {
  itemId: string;
  qty: number;
}

export type InventoryArray = Array<InventorySlot | null>;

export interface ChestContainerState {
  zdoId: number;
  revision: number;
  slots: InventoryArray;
}

export class InventoryAndCrafting {
  public slots: InventoryArray = new Array(32).fill(null); // 0..7 hotbar, 8..31 bag
  public selectedHotbar = 0;

  public equippedWeaponId: string | null = null;
  public equippedShieldId: string | null = null;
  public equippedHeadId: string | null = null;
  public equippedChestId: string | null = null;
  public equippedCapeId: string | null = null;
  public equippedUtilityId: string | null = null;

  public discoveredRecipes = new Set<string>();
  public onRecipeUnlocked: ((recipe: RecipeDef) => void) | null = null;
  public onChanged: (() => void) | null = null;

  constructor() {
    for (const r of RECIPES) {
      if (r.starterUnlocked) this.discoveredRecipes.add(r.id);
    }
  }

  public grantStarterLoadout(stats?: StatsAndSkills): void {
    // Matches Godot GameConfig.starter_items + InventoryComponent.grant_starter_kit()
    this.addItem("stone_axe", 1);
    this.addItem("hammer", 1);
    this.addItem("club", 1);
    this.addItem("crude_bow", 1);
    this.addItem("raspberry", 5);
    this.addItem("cooked_boar_meat", 3);
    this.addItem("wood_shield", 1);
    this.addItem("wood_arrow", 25);
    this.addItem("rag_tunic", 1);
    this.addItem("wood", 16);
    this.addItem("stone", 6);
    this.equippedChestId = "rag_tunic";
    this.equippedShieldId = "wood_shield";
    if (stats) this.syncEquipmentModifiers(stats);
    this.selectHotbar(0); // Equip Stone Axe in slot 1 (matching Godot)
  }

  public selectHotbar(index: number): void {
    const idx = Math.max(0, Math.min(7, index));
    this.selectedHotbar = idx;
    const slot = this.slots[idx];
    if (!slot) {
      this.equippedWeaponId = null;
      this.onChanged?.();
      return;
    }
    const def = ITEMS[slot.itemId];
    if (def?.weapon) {
      this.equippedWeaponId = def.id;
      if (def.weapon.twoHanded) {
        this.equippedShieldId = null;
      }
    } else if (def?.shield) {
      this.equippedShieldId = def.id;
    } else {
      this.equippedWeaponId = null;
    }
    this.onChanged?.();
  }

  public toggleEquipItem(itemId: string, stats: StatsAndSkills): boolean {
    const def = ITEMS[itemId];
    if (!def) return false;
    if (def.shield) {
      this.equippedShieldId = this.equippedShieldId === itemId ? null : itemId;
      this.syncEquipmentModifiers(stats);
      this.onChanged?.();
      return true;
    }
    if (def.armor) {
      if (def.armor.slot === "head") {
        this.equippedHeadId = this.equippedHeadId === itemId ? null : itemId;
      } else if (def.armor.slot === "chest") {
        this.equippedChestId = this.equippedChestId === itemId ? null : itemId;
      } else if (def.armor.slot === "cape") {
        this.equippedCapeId = this.equippedCapeId === itemId ? null : itemId;
      } else if (def.armor.slot === "utility") {
        this.equippedUtilityId = this.equippedUtilityId === itemId ? null : itemId;
      }
      this.syncEquipmentModifiers(stats);
      this.onChanged?.();
      return true;
    }
    if (def.weapon) {
      this.equippedWeaponId = this.equippedWeaponId === itemId ? null : itemId;
      if (def.weapon.twoHanded && this.equippedWeaponId) {
        this.equippedShieldId = null;
      }
      this.syncEquipmentModifiers(stats);
      this.onChanged?.();
      return true;
    }
    return false;
  }

  public syncEquipmentModifiers(stats: StatsAndSkills): void {
    const armorItems = [
      this.equippedHeadId ? ITEMS[this.equippedHeadId] : null,
      this.equippedChestId ? ITEMS[this.equippedChestId] : null,
      this.equippedCapeId ? ITEMS[this.equippedCapeId] : null,
      this.equippedUtilityId ? ITEMS[this.equippedUtilityId] : null,
    ].filter((x): x is ItemDef => Boolean(x));

    const mods: Array<{ stat: "armor" | "carryWeight"; kind: "flat"; value: number }> = [];
    for (const it of armorItems) {
      if (it.armor?.armor) {
        mods.push({ stat: "armor", kind: "flat", value: it.armor.armor });
      }
      if (it.armor?.carryBonus) {
        mods.push({ stat: "carryWeight", kind: "flat", value: it.armor.carryBonus });
      }
    }
    stats.replaceSourceModifiers("equipment", mods);
  }

  public hasFrostResistGear(): boolean {
    return Boolean(this.equippedCapeId && ITEMS[this.equippedCapeId]?.armor?.frostResist);
  }

  public hasWisplight(): boolean {
    return Boolean(this.equippedUtilityId && ITEMS[this.equippedUtilityId]?.armor?.wisplight);
  }

  public getTotalWeight(): number {
    let w = 0;
    for (const s of this.slots) {
      if (!s) continue;
      const def = ITEMS[s.itemId];
      if (def) w += def.weight * s.qty;
    }
    return Math.round(w * 10) / 10;
  }

  public hasNonTeleportableItems(): boolean {
    for (const s of this.slots) {
      if (!s) continue;
      const def = ITEMS[s.itemId];
      if (def && !def.teleportable) return true;
    }
    return false;
  }

  public countItem(itemId: string, extraChests: ChestContainerState[] = []): number {
    let total = 0;
    for (const s of this.slots) {
      if (s?.itemId === itemId) total += s.qty;
    }
    for (const chest of extraChests) {
      for (const s of chest.slots) {
        if (s?.itemId === itemId) total += s.qty;
      }
    }
    return total;
  }

  /** Checks if (outputItem, outputQty) fits into slots after removing inputs (survival-crafting Pattern 1) */
  public fitsAfterRemoving(
    inputs: Record<string, number>,
    outputItem: string,
    outputQty: number
  ): boolean {
    const outDef = ITEMS[outputItem];
    if (!outDef) return false;

    const sim = this.slots.map((s) => (s ? { ...s } : null));
    for (const [id, need] of Object.entries(inputs)) {
      let rem = need;
      for (let i = 0; i < sim.length && rem > 0; i++) {
        const s = sim[i];
        if (!s || s.itemId !== id) continue;
        const take = Math.min(s.qty, rem);
        s.qty -= take;
        rem -= take;
        if (s.qty <= 0) sim[i] = null;
      }
    }

    let remOut = outputQty;
    for (const s of sim) {
      if (s && s.itemId === outputItem && s.qty < outDef.maxStack) {
        const space = outDef.maxStack - s.qty;
        remOut -= Math.min(space, remOut);
      }
    }
    for (const s of sim) {
      if (!s && remOut > 0) {
        remOut -= Math.min(outDef.maxStack, remOut);
      }
    }
    return remOut <= 0;
  }

  public addItem(itemId: string, qty: number): number {
    const def = ITEMS[itemId];
    if (!def || qty <= 0) return qty;
    let rem = qty;

    // 1. Merge into partial stacks
    for (let i = 0; i < this.slots.length && rem > 0; i++) {
      const s = this.slots[i];
      if (s && s.itemId === itemId && s.qty < def.maxStack) {
        const add = Math.min(def.maxStack - s.qty, rem);
        s.qty += add;
        rem -= add;
      }
    }

    // 2. Fill empty slots
    for (let i = 0; i < this.slots.length && rem > 0; i++) {
      if (!this.slots[i]) {
        const add = Math.min(def.maxStack, rem);
        this.slots[i] = { itemId, qty: add };
        rem -= add;
      }
    }

    const added = qty - rem;
    if (added > 0) {
      this.checkDiscoveries(itemId);
      if (def.weapon && !this.equippedWeaponId && this.slots[this.selectedHotbar]?.itemId === itemId) {
        this.equippedWeaponId = itemId;
      }
      this.onChanged?.();
    }
    return rem; // leftover unable to fit
  }

  public removeItem(
    itemId: string,
    qty: number,
    extraChests: ChestContainerState[] = []
  ): boolean {
    if (this.countItem(itemId, extraChests) < qty) return false;
    let rem = qty;
    for (let i = 0; i < this.slots.length && rem > 0; i++) {
      const s = this.slots[i];
      if (!s || s.itemId !== itemId) continue;
      const take = Math.min(s.qty, rem);
      s.qty -= take;
      rem -= take;
      if (s.qty <= 0) this.slots[i] = null;
    }
    for (const chest of extraChests) {
      for (let i = 0; i < chest.slots.length && rem > 0; i++) {
        const s = chest.slots[i];
        if (!s || s.itemId !== itemId) continue;
        const take = Math.min(s.qty, rem);
        s.qty -= take;
        rem -= take;
        if (s.qty <= 0) chest.slots[i] = null;
      }
    }
    if (this.equippedWeaponId === itemId && this.countItem(itemId) === 0) {
      this.equippedWeaponId = null;
    }
    if (this.equippedShieldId === itemId && this.countItem(itemId) === 0) {
      this.equippedShieldId = null;
    }
    this.onChanged?.();
    return true;
  }

  private checkDiscoveries(itemId: string): void {
    for (const r of RECIPES) {
      if (this.discoveredRecipes.has(r.id)) continue;
      if (itemId in r.inputs) {
        this.discoveredRecipes.add(r.id);
        this.onRecipeUnlocked?.(r);
      }
    }
  }

  public craftAtomic(
    recipeId: string,
    availableStations: Set<StationType>,
    nearbyChests: ChestContainerState[] = []
  ): { ok: boolean; reason?: string } {
    const recipe = RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return { ok: false, reason: "unknown recipe" };

    if (recipe.station !== "hand" && !availableStations.has(recipe.station)) {
      return { ok: false, reason: `Needs ${recipe.station}` };
    }

    for (const [itemId, need] of Object.entries(recipe.inputs)) {
      if (this.countItem(itemId, nearbyChests) < need) {
        return { ok: false, reason: `Missing ${ITEMS[itemId]?.name || itemId}` };
      }
    }

    // Check output space considering freed player slots when inputs are in bag
    if (!this.fitsAfterRemoving(recipe.inputs, recipe.outputItem, recipe.outputQty)) {
      return { ok: false, reason: "Inventory full" };
    }

    for (const [itemId, need] of Object.entries(recipe.inputs)) {
      this.removeItem(itemId, need, nearbyChests);
    }
    this.addItem(recipe.outputItem, recipe.outputQty);
    return { ok: true };
  }

  public drainAllToArray(): InventorySlot[] {
    const items: InventorySlot[] = [];
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s && s.qty > 0) {
        items.push({ ...s });
        this.slots[i] = null;
      }
    }
    this.equippedWeaponId = null;
    this.equippedShieldId = null;
    this.equippedHeadId = null;
    this.equippedChestId = null;
    this.equippedCapeId = null;
    this.equippedUtilityId = null;
    this.onChanged?.();
    return items;
  }

  /** Optimistic revision-locked chest transaction (WebRTC.md §4 EVENT_CONTAINER_TX) */
  public static applyContainerTransaction(
    chest: ChestContainerState,
    expectedRevision: number,
    slotIndex: number,
    itemId: string,
    delta: number
  ): boolean {
    if (chest.revision !== expectedRevision) return false;
    if (slotIndex < 0 || slotIndex >= chest.slots.length) return false;
    const def = ITEMS[itemId];
    if (!def) return false;

    const existing = chest.slots[slotIndex];
    if (delta > 0) {
      if (existing && existing.itemId !== itemId) return false;
      const curQty = existing ? existing.qty : 0;
      if (curQty + delta > def.maxStack) return false;
      chest.slots[slotIndex] = { itemId, qty: curQty + delta };
    } else if (delta < 0) {
      if (!existing || existing.itemId !== itemId || existing.qty + delta < 0) return false;
      const next = existing.qty + delta;
      chest.slots[slotIndex] = next > 0 ? { itemId, qty: next } : null;
    }
    chest.revision = (chest.revision + 1) & 0xffff;
    return true;
  }
}
