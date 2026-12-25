// RPG Source-Keyed Modifier Stack, 0-100 Learn-by-Doing Skills & Combat Math (rpg skill + README §3.2)
import { DamageType, SkillId } from "../shared/gameData";

export type StatName =
  | "maxHp"
  | "maxStamina"
  | "maxEitr"
  | "armor"
  | "carryWeight"
  | "moveSpeedMult"
  | "meleeDamageMult"
  | "chopDamageMult"
  | "staminaRegenMult"
  | "hpRegenMult"
  | "eitrRegenMult"
  | "sprintJumpCostMult";

export interface StatModifier {
  stat: StatName;
  kind: "flat" | "pct" | "more";
  value: number;
  source: string;
}

export const STAT_LIMITS: Record<StatName, [number, number]> = {
  maxHp: [25, 450],
  maxStamina: [25, 450],
  maxEitr: [0, 350],
  armor: [0, 250],
  carryWeight: [100, 1200],
  moveSpeedMult: [0.35, 2.0],
  meleeDamageMult: [0.5, 3.0],
  chopDamageMult: [0.5, 3.0],
  staminaRegenMult: [0.1, 4.0],
  hpRegenMult: [0.1, 4.0],
  eitrRegenMult: [0.1, 4.0],
  sprintJumpCostMult: [0.15, 2.0],
};

export interface SkillEntry {
  level: number;
  xp: number;
}

export class StatsAndSkills {
  public baseStats: Record<StatName, number> = {
    maxHp: 25,
    maxStamina: 100,
    maxEitr: 0,
    armor: 0,
    carryWeight: 300,
    moveSpeedMult: 1.0,
    meleeDamageMult: 1.0,
    chopDamageMult: 1.0,
    staminaRegenMult: 1.0,
    hpRegenMult: 1.0,
    eitrRegenMult: 1.0,
    sprintJumpCostMult: 1.0,
  };

  public modifiers: StatModifier[] = [];
  public skills: Record<SkillId, SkillEntry>;
  public noSkillDrainSec = 0;

  constructor() {
    this.skills = {} as Record<SkillId, SkillEntry>;
    for (const s of Object.values(SkillId)) {
      this.skills[s] = { level: 0, xp: 0 };
    }
  }

  public addModifier(mod: StatModifier): void {
    this.modifiers.push(mod);
  }

  public replaceSourceModifiers(source: string, mods: Omit<StatModifier, "source">[]): void {
    this.removeModifiersBySource(source);
    for (const m of mods) {
      this.modifiers.push({ ...m, source });
    }
  }

  public removeModifiersBySource(source: string): void {
    this.modifiers = this.modifiers.filter((m) => m.source !== source);
  }

  public getStat(name: StatName): number {
    let flat = 0;
    let pct = 0;
    let more = 1;
    for (const m of this.modifiers) {
      if (m.stat !== name) continue;
      if (m.kind === "flat") flat += m.value;
      else if (m.kind === "pct") pct += m.value;
      else if (m.kind === "more") more *= 1 + m.value;
    }
    const raw = (this.baseStats[name] + flat) * (1 + pct) * more;
    const [minVal, maxVal] = STAT_LIMITS[name];
    return Math.max(minVal, Math.min(maxVal, raw));
  }

  public xpToNextLevel(level: number): number {
    return 4 + level * 1.4;
  }

  public gainSkillXp(skill: SkillId, amount: number, restedActive: boolean): boolean {
    const entry = this.skills[skill];
    if (!entry || entry.level >= 100) return false;
    const mult = restedActive ? 1.5 : 1.0;
    entry.xp += amount * mult;
    let leveledUp = false;
    while (entry.level < 100) {
      const req = this.xpToNextLevel(entry.level);
      if (entry.xp < req) break;
      entry.xp -= req;
      entry.level++;
      leveledUp = true;
    }
    return leveledUp;
  }

  public applyDeathSkillPenalty(): void {
    if (this.noSkillDrainSec > 0) return;
    for (const s of Object.values(SkillId)) {
      const e = this.skills[s];
      e.level = Math.max(0, Math.floor(e.level * 0.95));
      e.xp = 0;
    }
    this.noSkillDrainSec = 600; // 10-minute No Skill Drain buff
  }

  public getSkillDamageScale(skill: SkillId): number {
    const lvl = this.skills[skill]?.level ?? 0;
    // Level 0 = 0.7x, Level 50 = 1.0x, Level 100 = 1.3x
    return 0.7 + (lvl / 100) * 0.6;
  }

  public getSkillStaminaCostScale(skill: SkillId): number {
    const lvl = this.skills[skill]?.level ?? 0;
    return 1.0 - (lvl / 100) * 0.33;
  }

  public getBlockArmorScale(): number {
    const lvl = this.skills[SkillId.Blocking]?.level ?? 0;
    return 1.0 + (lvl / 100) * 0.5;
  }

  public exportSkills(): Record<string, SkillEntry> {
    const out: Record<string, SkillEntry> = {};
    for (const [k, v] of Object.entries(this.skills)) {
      out[k] = { level: v.level, xp: v.xp };
    }
    return out;
  }

  public importSkills(raw: Record<string, SkillEntry> | undefined): void {
    if (!raw) return;
    for (const s of Object.values(SkillId)) {
      if (raw[s]) {
        this.skills[s] = {
          level: Math.max(0, Math.min(100, Math.floor(raw[s].level || 0))),
          xp: Math.max(0, Number(raw[s].xp || 0)),
        };
      }
    }
  }
}

/** Ratio damage-vs-armor formula (rpg skill): never hits 0% / immunity */
export function computeArmorMitigation(rawDamage: number, armor: number): number {
  const K = 100;
  return rawDamage * (K / (K + Math.max(0, armor)));
}

export function computeTypedDamage(
  baseDamage: number,
  damageType: DamageType,
  armor: number,
  weaknesses: DamageType[],
  resistances: DamageType[],
  staggered: boolean,
  comboMultiplier = 1.0
): { finalDamage: number; modifierLabel: "weak" | "resist" | "normal" } {
  let typeMult = 1.0;
  let modifierLabel: "weak" | "resist" | "normal" = "normal";
  if (weaknesses.includes(damageType)) {
    typeMult = 1.5;
    modifierLabel = "weak";
  } else if (resistances.includes(damageType)) {
    typeMult = 0.5;
    modifierLabel = "resist";
  }
  const staggerMult = staggered ? 2.0 : 1.0;
  const raw = baseDamage * comboMultiplier * typeMult * staggerMult;
  const mitigated = computeArmorMitigation(raw, armor);
  return {
    finalDamage: Math.max(1, Math.round(mitigated)),
    modifierLabel,
  };
}
