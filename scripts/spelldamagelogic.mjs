/* Spell damage and healing for every caster (0.13.11): the pure logic. One damage system (Rhea, 2026-12-14: "Whatever makes them work
   more reliable"): this module applies a spell's damage or healing to each of its targets by that target's own save or attack result,
   and PF2e Toolbelt's Target Helper buttons stand down for every target it applied. */

import { plainText } from "./dclogic.mjs";
import { degreeHtml, degreeTexts } from "./spellsavelogic.mjs";

/** PF2e Toolbelt's save words, and PF2e's outcome words, as a degree (0 critical failure ... 3 critical success). */
const DEGREE_WORDS = {
  criticalFailure: 0,
  "critical-failure": 0,
  failure: 1,
  success: 2,
  criticalSuccess: 3,
  "critical-success": 3,
};
export function degreeOf(word) {
  if (typeof word === "number" && word >= 0 && word <= 3) return word;
  return DEGREE_WORDS[String(word ?? "")] ?? null;
}

const DEGREE_NAMES = ["critical failure", "failure", "success", "critical success"];
export const degreeName = d => DEGREE_NAMES[d] ?? "?";

/** A basic save: critical success none, success half, failure full, critical failure double (Player Core, basic saving throws). */
export function basicMultiplier(degree) {
  return [2, 1, 0.5, 0][degree] ?? null;
}

/** A spell attack: a critical hit doubles, a hit is full, a miss nothing. `rolledCrit`: the damage roll was already rolled as a critical
    (from the attack card's critical button), so a critical hit takes it as it is and a plain hit halves it back. */
export function attackMultiplier(degree, rolledCrit = false) {
  if (degree === 3) return rolledCrit ? 1 : 2;
  if (degree === 2) return rolledCrit ? 0.5 : 1;
  if (degree === 1 || degree === 0) return 0;
  return null;
}

/** 0.14.4: does a spell attack's text still give damage at this degree of a miss ("Failure The target takes the electricity damage, but
    not the slashing damage", "deals half damage on a failure (but not a critical failure)")? Then the miss isn't "no damage": the GM's. */
export function missDamage(html, degree) {
  if (degree !== 0 && degree !== 1) return false;
  const para = degreeTexts(html)[degree];
  if (para != null && Object.keys(degreeHtml(html)).length) return /\bdamage\b/i.test(para) && !/\bno damage\b|\bunaffected\b|\bdoesn't (?:take|deal)\b/i.test(para);
  const text = plainText(html);
  return degree === 1
    ? /\bdamage (?:on|even on) a (?:failure|miss|failed)\b|\bon a (?:miss|failure|failed [^,.]*), [^.]*(?<!\bno )\bdamage\b|\b(?:if|when) (?:you|the attack|it|your attack) miss(?:es)?, [^.]*(?<!\bno )\bdamage\b/i.test(text)
    : /\bdamage (?:on|even on) a critical (?:failure|miss)\b|\bon a critical (?:miss|failure), [^.]*(?<!\bno )\bdamage\b/i.test(text);
}

/** How a healing or vitality/void roll meets this creature.
    roll: { healing (the roll is a healing roll), types: damage types in it }; target: { undeadHealing (PF2e's negativeHealing: void
    heals it, vitality harms it), mode: "living" | "undead" | "construct" | ... }.
    Answers "heal" (healed by the roll's total), "harm" (takes it as damage, with the spell's save or attack) or "none". */
export function meets(roll, target) {
  const types = new Set(roll?.types ?? []);
  const voidHeals = !!target?.undeadHealing;
  if (roll?.healing) {
    if (types.has("vitality")) {
      if (voidHeals) return "harm"; /* Heal on undead: vitality damage, with its basic save */
      if (target?.mode && target.mode !== "living") return "none"; /* a construct isn't healed by vitality */
      return "heal";
    }
    if (types.size && [...types].every(t => t === "void")) return voidHeals ? "heal" : "harm"; /* review 3: a void roll marked healing */
    return "heal"; /* Soothe and other healing that isn't vitality */
  }
  if (types.size && [...types].every(t => t === "void") && voidHeals) return "heal"; /* Harm on undead */
  return "harm";
}

/** What to do for one target of a spell's damage card.
    facts: {
      meets: "harm" | "heal" | "none",
      basic: the spell has a basic save, save: the target's degree or null (not rolled yet),
      otherSave: the spell has a save that isn't basic (its damage by degree is the spell saves feature's or the GM's),
      attack: the spell is an attack, attackDegree: this target's attack result or null (no attack card found),
      rolledCrit: the damage was rolled as a critical, missDamage: its text still gives damage on this miss,
      done: what was already done for it on this card ("cm" by this module, "hand" by Toolbelt's own button) }
    Answers { state: "apply", multiplier, why } | { state: "wait", why } | { state: "none", why } | { state: "gm", why } | { state: "skip" }. */
export function planTarget(f) {
  if (f.done === "cm") return { state: "skip" };
  if (f.done === "hand") return { state: "hand", why: "applied by hand" };
  if (f.meets === "none") return { state: "none", why: "not affected" };
  if (f.meets === "heal") return { state: "apply", multiplier: -1, why: "healed" };
  if (f.otherSave) return { state: "gm", why: "its save isn't basic: left to you" };
  if (f.basic) {
    if (f.save == null) return { state: "wait", why: "waiting on its save" };
    const m = basicMultiplier(f.save);
    const word = { 2: "double damage", 1: "full damage", 0.5: "half damage", 0: "no damage" }[m];
    return m ? { state: "apply", multiplier: m, why: `${degreeName(f.save)}, ${word}` } : { state: "none", why: `${degreeName(f.save)}, ${word}` };
  }
  if (f.attack) {
    if (f.attackDegree == null) return { state: "gm", why: "no attack roll at it was found: left to you" };
    const m = attackMultiplier(f.attackDegree, !!f.rolledCrit);
    const word = ["critical miss", "miss", "hit", "critical hit"][f.attackDegree];
    if (!m && f.missDamage) return { state: "gm", why: `${word}, but its text still gives damage then: left to you` };
    if (!m) return { state: "none", why: `${word}, no damage` };
    return { state: "apply", multiplier: m, why: m === 2 ? `${word}, double damage` : m === 0.5 ? `${word}, half the critical roll` : word };
  }
  return { state: "apply", multiplier: 1, why: "full damage" };
}

const theirs = why => why.replace(/^waiting on its save$/, "waiting on their saves").replace(/\bits (save|flat check)\b/, "their $1");

/** The spell card's own lines: only what nothing else on screen says (0.14.5). A creature that took damage or was healed has its own card
    saying so, and the save behind it; only an attack's doubled or halved damage is said here, since that card doesn't (r.taken: that card; without one the result is said here). Creatures with the
    same result share a line. gm: the GM sees hidden creatures, what is left to her and what was applied by hand (r.inRow: Toolbelt's row
    says that one). */
export function damageWords(rows, { gm = true, undone = false } = {}) {
  const shown = (rows ?? []).filter(r => r && r.state !== "skip" && (gm || (!r.hidden && r.state !== "gm")));
  if (!shown.length) return [];
  if (undone) return [`${shown.every(r => r.healed || r.state !== "applied") && shown.some(r => r.healed) ? "Healing" : "Damage"} undone by the GM: ${shown.map(r => r.name).join(", ")}.`];
  const lines = new Map();
  for (const r of shown) {
    if (r.state === "applied" && r.taken && (r.degree != null || !/double|half/.test(r.why ?? ""))) continue;
    if (r.state === "hand" && (!gm || r.inRow)) continue;
    /* its row shows the save already */
    const why = r.inRow && r.state === "none" && r.degree != null ? r.why.replace(/^.*, (?=no damage$)/, "") : r.why;
    lines.set(why, [...(lines.get(why) ?? []), r.name]);
  }
  return [...lines].map(([why, names]) => `${names.join(", ")}: ${names.length > 1 ? theirs(why) : why}.`);
}

/** The square centres a token covers (its space, for an area test by square: a creature is in an area when any square of its space is). */
export function squareCentres(x, y, width, height, size) {
  const out = [];
  const w = Math.max(1, Math.round(width || 1)),
    h = Math.max(1, Math.round(height || 1));
  if (!(width >= 1) || !(height >= 1)) return [{ x: x + (width * size) / 2, y: y + (height * size) / 2 }]; /* tiny and small share one */
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) out.push({ x: x + (i + 0.5) * size, y: y + (j + 0.5) * size });
  return out;
}

/** Whether the creature at the area's own source counts: a burst catches its caster when it covers them; an emanation's creator chooses
    (by default not, as Player Core: "the creature creating the emanation effect chooses whether the creature at its center is affected");
    a cone or line starts at the caster and never includes them. */
export function casterCounts(shape) {
  return shape === "burst";
}
