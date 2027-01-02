/* Spell damage and healing for every caster (0.13.11): the pure logic. One damage system (Rhea, 2026-12-14: "Whatever makes them work
   more reliable"): this module applies a spell's damage or healing to each of its targets by that target's own save or attack result,
   and PF2e Toolbelt's Target Helper buttons stand down for every target it applied. */

import { plainText } from "./dclogic.mjs";
import { isCastCard } from "./logic.mjs";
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

/** 0.14.18: how much of a roll that both heals and harms (a one or three-action Heal or Harm) is a bonus to healing alone, which those it
    harms don't take. PF2e makes one roll for both, so Channeler's Stance's bonus to healing went to the undead as damage too.
    mods: the card's own modifiers (PF2e's); rules: the caster's FlatModifier rules as { slug, selectors }. A bonus to damage of the same
    type that only gave way to the healing one (they don't stack) still counts for the harm. */
export function healingOnly(mods, rules) {
  const forHealing = m => {
    const by = (rules ?? []).filter(r => r.slug && r.slug === m.slug);
    return by.length > 0 && by.every(r => r.selectors.length && r.selectors.every(s => /(?:^|-)healing$/.test(s)));
  };
  const live = (mods ?? []).filter(m => m && !m.ignored && m.modifier > 0);
  return live
    .filter(m => m.enabled && forHealing(m))
    .reduce((sum, m) => {
      const gaveWay = live.filter(o => !o.enabled && o.type === m.type && o.type !== "untyped" && !forHealing(o)).map(o => o.modifier);
      return sum + Math.max(0, m.modifier - Math.max(0, ...gaveWay));
    }, 0);
}

/** What to do for one target of a spell's damage card.
    facts: {
      meets: "harm" | "heal" | "none",
      basic: the spell has a basic save, save: the target's degree or null (not rolled yet),
      otherSave: the spell has a save that isn't basic (its damage by degree is the spell saves feature's or the GM's),
      attack: the spell is an attack, attackDegree: this target's attack result or null (no attack card found),
      rolledCrit: the damage was rolled as a critical, missDamage: its text still gives damage on this miss,
      healingHarms: a healing roll that harms this one (Heal at an undead),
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
  /* 0.14.11: Heal's version "vs. Living" has no save, and an undead always gets one */
  if (f.healingHarms) return { state: "gm", why: "harmed by this healing, but this version of the spell gives it no save: roll the version for its kind" };
  return { state: "apply", multiplier: 1, why: "full damage" };
}

const LESS = "the healing bonus taken off before the save, since this harms"; /* 0.14.18: the GM's only, it says what the creature is */
const theirs = why => why.replace(/^waiting on its save$/, "waiting on their saves").replace(/\bits (save|flat check)\b/, "their $1");

/** The spell card's own lines: only what nothing else on screen says (0.14.5). A creature that took damage or was healed has its own card
    saying so, and the save behind it; only an attack's doubled or halved damage is said here, since that card doesn't (r.taken: that card; without one the result is said here). Creatures with the
    same result share a line. gm: the GM sees hidden creatures, what is left to her and what was applied by hand (r.inRow: Toolbelt's row
    says that one). r.aim (0.14.18): the caster's player is to aim the roll again, so players read it too. */
export function damageWords(rows, { gm = true, undone = false } = {}) {
  const shown = (rows ?? []).filter(r => r && r.state !== "skip" && (gm || (!r.hidden && (r.state !== "gm" || r.aim))));
  if (!shown.length) return [];
  if (undone) return [`${shown.every(r => r.healed || r.state !== "applied") && shown.some(r => r.healed) ? "Healing" : "Damage"} undone by the GM: ${shown.map(r => r.name).join(", ")}.`];
  const lines = new Map();
  for (const r of shown) {
    if (gm && r.state === "applied" && r.less) lines.set(LESS, [...(lines.get(LESS) ?? []), `${r.name} (${r.less})`]);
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

/** 0.14.11: does an emanation that heals reach its own creator? "Each creature" does; "each ally" or "each allied creature" doesn't
    (nobody is their own ally), unless the text names the caster beside them. */
export function healsItsCaster(html) {
  const t = plainText(html);
  return !/\ball(?:y|ies|ied)\b/i.test(t) || /\byou (?:and|or)\b|\b(?:and|or) you\b|\bincluding you(?:rself)?\b/i.test(t);
}

/** 0.14.11 live test: does a spell with the aura trait strike or heal everyone around its caster at once ("a pulse of renewing energy that heals
    each creature within the emanation": Garden of Healing)? PF2e gives such a spell no area to place. An aura that acts as a creature enters,
    starts or ends its turn in it (Diamond Dust) doesn't, nor one whose caster chooses the creatures. */
export function pulses(html, traits = []) {
  return (
    traits.includes("aura") &&
    plainText(html)
      .split(/(?<=[.!])\s+/)
      .some(
        x =>
          /\b(?:heals?|damages?|deals? [^.]*damage to) (?:each|all) (?:living )?creatures? (?:with)?in (?:the|its|your|this) (?:emanation|area|aura)\b|\beach creature (?:with)?in (?:the|its|your|this) (?:emanation|area|aura) (?:takes|regains)\b/i.test(x) &&
          !/\b(?:enters?|(?:starts?|ends?) (?:its|their) turns?|of your choice|you choose)\b/i.test(x)
      )
  );
}

/** 0.14.27: does Sustaining this spell heal or strike everyone around its caster again, with nothing to aim ("when you cast this spell and the
    first time you Sustain it on each subsequent round, you generate a pulse of renewing energy that heals each creature within the emanation":
    Garden of Healing; Shroud of Flame)? One that grows, moves, lets its caster choose or deals other damage than at the cast doesn't. */
export const pulsesAgain = (html, { area = null, attack = false } = {}) =>
  area === "emanation" &&
  !attack &&
  plainText(html ?? "")
    .split(/(?<=[.!])\s+/)
    .some(
      x =>
        /\b(?:first time|when|each time) [^.]*\bsustain/i.test(x) &&
        /\b(?:heals?|damages?|deals?|takes?|regains?)\b/i.test(x) &&
        /\b(?:each|all) (?:living )?creatures? (?:with)?in (?:the|its|your|this) (?:emanation|area|aura)\b/i.test(x) &&
        !/\b(?:additional|increases?|choos\w+|choice|select|move)\b/i.test(x)
    );

/** 0.14.18: is each shot of the volley aimed on its own, so that one damage roll is for one creature (Force Barrage)? */
export const eachItsOwn = html => /\bchoose the target for each \w+ individually\b/i.test(plainText(html ?? ""));

/** 0.14.18: how many creatures a spell's damage is for, when its target line says so plainly ("1 creature", "1 or 2 creatures", "up to 5
    creatures"); null (no limit) for a line about something else or a willing creature, and for a text that harms others beside its
    targets ("each creature in the cone", "an additional target"). limit: targetLimit's answer; line: the target line. */
export function harmLimit(limit, line, html) {
  if (limit == null || !/^(?:up to )?\d.*\bcreatures?\b/i.test(String(line ?? "").trim()) || /\bwilling\b/i.test(line)) return null;
  return /\b(?:each|all|other|others|adjacent|nearby|additional|another|secondary|second|initial|different|multiple) (?:\w+ ){0,2}?(?:creatures?|targets?|enem(?:y|ies)|foes?)\b/i.test(plainText(html ?? "").replace(/\beach target\b/gi, "")) ? null : limit;
}

/** 0.14.11: how many damage rolls of one cast may strike the same creature: 1, or for a volley whose shots are aimed one by one ("You
    choose the target for each shard individually") the most it can fire: one for each action, up to three, and one more for each when
    heightened ("Heightened (+2) You fire one additional shard with each action you spend"). */
export function shotsOf(html, rank = 1) {
  const t = plainText(html);
  if (!eachItsOwn(html)) return 1;
  const most = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[/\bmaximum of (\w+)\b/i.exec(t)?.[1]?.toLowerCase()] ?? 3;
  const up = Number(/\bHeightened \(\+(\d+)\) You (?:fire|shoot) one additional \w+ with each action\b/i.exec(t)?.[1]) || 0;
  return most * (1 + (up ? Math.max(0, Math.floor((rank - 1) / up)) : 0));
}

/** 0.14.11: the one basic save of a character's power (a kineticist's impulse, a breath weapon), read from its text: { statistic, basic:
    true, against }. null when it has no basic save, more than one save, or more than one damage roll beside persistent damage alone: which
    roll goes with which save is then the table's to say. */
export function powerSave(html) {
  const saves = [...String(html ?? "").matchAll(/@Check\[([^\]]*)\]/gi)]
    .map(m => m[1].toLowerCase().split("|").map(x => x.trim()))
    .filter(p => /^(?:type:)?(?:fortitude|reflex|will)$/.test(p[0]));
  if (saves.length !== 1 || !saves[0].some(x => /^basic(?::true)?$/.test(x))) return null;
  const rolls = [...String(html).matchAll(/@Damage\[((?:[^[\]]|\[[^\]]*\])*)\]/g)]
    .map(m => m[1].split("|")[0])
    .filter(f => !/healing/i.test(f) && [...f.matchAll(/\[([^\]]*)\]/g)].some(x => !/persistent|bleed/.test(x[1])));
  if (rolls.length !== 1) return null;
  return { statistic: saves[0][0].replace(/^type:/, ""), basic: true, against: saves[0].find(x => x.startsWith("against:"))?.slice(8) ?? null };
}

/** 0.14.11: is this roll only the persistent damage of a spell that deals more than that? instances: the roll's; own: the spell's damage
    parts ({ category }). */
export const lingeringOnly = (instances, own) =>
  (instances ?? []).length > 0 && instances.every(i => i.persistent) && (own ?? []).some(p => p.category !== "persistent");

/** 0.14.11: does a lasting spell's text let its caster aim it at another place in a later round ("the first time you Sustain it each round
    thereafter, choose an area", "you can move the area up to 30 feet", "select a new area")? */
export const aimedAnew = html =>
  plainText(html ?? "")
    .split(/(?<=\.)\s+/)
    .some(s => /\bsustain/i.test(s) && /\b(?:choose an? (?:area|space|point|location)|(?:select|choose) (?:a new|another)|can (?:also )?move)\b/i.test(s));

/** 0.14.11: spells that leave an effect, once they end, on whoever their healing reached, and heal nobody who has it: by slug, the
    effect ("once this spell ends, any creature that has been affected by its healing gains a +1 circumstance bonus to saves against emotion
    effects for 10 minutes but does not receive any healing from additional castings of the spell while the bonus persists"). */
export const AFTER_HEALING = { "garden-of-healing": "Compendium.pf2e.spell-effects.Item.JhxAUu3JEyERedMd" };

/** 0.14.23: a damage formula as PF2e writes it for an ordinary hit, rewritten as it writes a critical hit's under its "double dice" rule:
    twice the dice ("2d4 + 4" is "4d4[doubled] + 2 * 4"), splash as it was. null for anything this can't read for certain (a function, a
    die with a modifier, a product): that roll stays ordinary and its total is doubled. */
export function critFormula(formula) {
  const src = String(formula ?? "").trim();
  let i = 0;
  const space = () => {
      while (src[i] === " ") i++;
    },
    take = re => {
      space();
      re.lastIndex = i;
      const m = re.exec(src);
      if (m) i = re.lastIndex;
      return m;
    };
  const label = () => take(/\[([^[\]]*)\]/y)?.[1] ?? null;
  const has = (flavor, word) => (flavor ?? "").split(",").some(x => x.trim() === word);
  /* one part: a die, a number or a sum in brackets, each with the label it may carry */
  const part = () => {
    const from = i;
    if (take(/\(/y)) {
      const inner = sum();
      if (inner == null || !take(/\)/y)) return null;
      const flavor = label();
      if (has(flavor, "splash")) return src.slice(from, i).trim();
      return `(${inner})${flavor == null ? "" : `[${flavor}]`}`;
    }
    const die = take(/(\d+)d(\d+)(?![\w])/y),
      flat = die ? null : take(/\d+(?![\w.])/y);
    if (!die && !flat) return null;
    const flavor = label();
    if (has(flavor, "splash")) return src.slice(from, i).trim();
    const text = die ? `${2 * Number(die[1])}d${die[2]}[doubled]` : `2 * ${flat[0]}`;
    return flavor == null ? text : `(${text})[${flavor}]`;
  };
  const sum = () => {
    let text = part();
    while (text != null) {
      const op = take(/[+-]/y);
      if (!op) break;
      const next = part();
      text = next == null ? null : `${text} ${op[0]} ${next}`;
    }
    return text;
  };
  const braces = !!take(/\{/y),
    parts = [];
  do {
    const text = sum();
    if (text == null) return null;
    parts.push(text);
  } while (braces && take(/,/y));
  if (braces && !take(/\}/y)) return null;
  space();
  if (i !== src.length) return null;
  const out = braces ? `{${parts.join(",")}}` : parts[0];
  return out.includes("[doubled]") || out.includes("2 * ") ? out : null;
}

/** 0.14.24: what a card of a spell is to its cast: "cast" (really cast), "shown" (only put in chat, which has the same casting data),
    "attack", "save", "damage" or null. */
export function castPart(m) {
  const f = m?.flags?.pf2e,
    type = f?.context?.type ?? "";
  if (/attack-roll$/.test(type)) return "attack";
  if (type === "saving-throw") return "save";
  if (type === "damage-roll") return "damage";
  return isCastCard(m) ? "cast" : f?.casting ? "shown" : null;
}

/** 0.14.24: which card a spell's damage goes back to. parts: that spell's cards before the damage, newest first, as castPart says, with
    "lost" for a cast lost to its flat check and "damage" only for a roll of an earlier moment; attack: the spell is an attack; lasts: it
    lasts. The real cast, however often the spell was shown since. A shown card stands for a cast only where a table uses it as one: no real
    cast is found, the real one was lost and the spell was used since, or (no attack, whose own cards say which is new) its damage was dealt
    at an earlier moment. Answers the index, or -1. */
export function castStart(parts, { attack = false, lasts = false } = {}) {
  let newest = -1,
    oldest = -1,
    used = false; /* attacked or saved against since the newest shown card */
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === "cast") return i;
    if (p === "lost") return used && newest >= 0 ? newest : i;
    if (p === "shown") {
      if (newest < 0) newest = i;
      oldest = i;
    } else if ((p === "attack" || p === "save") && newest < 0) used = true;
    else if (p === "damage" && newest >= 0 && !attack && !lasts) return newest;
  }
  return attack && !used ? oldest : newest;
}

/** 0.14.23: is a spell attack's damage about to be rolled a critical hit's? attacks: this spell's attack cards since it was cast, newest
    first ({ target, degree }; target a token's uuid or null, degree null when unknown); targets: the roller's targeted creatures. One roll
    serves all of them, so it is a critical one only when everybody it hit was critically hit; a target nobody attacked with it doesn't count. */
export function rolledAsCrit(attacks, targets) {
  if (!targets.length) return attacks[0]?.degree === 3;
  const theirs = targets.map(t => attacks.find(a => a.target === t)).filter(Boolean);
  if (theirs.some(a => a.degree == null)) return false;
  const degrees = theirs.map(a => a.degree);
  const hit = degrees.filter(d => d >= 2);
  return hit.length > 0 && hit.every(d => d === 3);
}
