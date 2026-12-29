/* One-Strike buffs (0.12.1), pure logic: no Foundry globals, so the unit tests run it in plain Node. */

/** Effects that end once their Strike is done, by the effect's slug (0.14.4: every PF2e effect of the kind, not Weapon Surge alone). PF2e
    ends its other one-roll buffs itself (a rule's removeAfterRoll); these have none. flag: the ChoiceSet's flag that names the weapon;
    any / all: roll options a Strike must have (one of them / every one) to be the Strike meant; hitOnly: a miss doesn't end it (the
    text says the next successful attack, or "after you hit"); spell: 0.14.18, the spell whose own attack roll is that Strike's; pack: where
    PF2e keeps it. */
const SPELL = "pf2e.spell-effects",
  FEAT = "pf2e.feat-effects",
  GEAR = "pf2e.equipment-effects";
export const ONE_STRIKE_EFFECTS = {
  "spell-effect-weapon-surge": { pack: SPELL, flag: "spellEffectWeaponSurge" },
  "spell-effect-precious-gleam": { pack: SPELL, flag: "weapon", hitOnly: true },
  "spell-effect-thrall-charge": { pack: SPELL },
  "spell-effect-hand-of-the-apprentice": { pack: SPELL, flag: "weapon", spell: "hand-of-the-apprentice" },
  "effect-envenom-fangs": { pack: FEAT, any: ["item:slug:fangs", "item:base:fangs"], hitOnly: true },
  "effect-tail-toxin": { pack: FEAT, flag: "effectTailToxin" },
  "effect-fulminating-shot": { pack: FEAT, any: ["item:group:firearm", "item:group:crossbow"] },
  "effect-light-harvest": { pack: GEAR, all: ["item:slug:void-sickle", "item:melee"] },
  "effect-lightning-rod": { pack: GEAR, all: ["item:slug:fulmination-fang", "item:melee"] },
  "effect-magnetic-bola-damage": { pack: GEAR, flag: "weapon" },
};
/** The same by slug alone: the weapon's flag, or true for one that names no weapon. */
export const ONE_STRIKE = Object.fromEntries(Object.entries(ONE_STRIKE_EFFECTS).map(([k, d]) => [k, d.flag ?? true]));

/** Is this Strike the one the effect waits for? options: the card's roll options; weapon: its weapon's id; chosen: the weapon the effect
    names (none: any). */
export function oneStrikeFits(slug, { options = [], weapon = null, chosen = null } = {}) {
  const d = Object.hasOwn(ONE_STRIKE_EFFECTS, slug) ? ONE_STRIKE_EFFECTS[slug] : null;
  if (!d || (chosen && chosen !== weapon)) return false;
  return (!d.any || d.any.some(o => options.includes(o))) && (d.all ?? []).every(o => options.includes(o));
}

/** Which step of a Strike a card is, from its PF2e context: "hit" or "miss" (an attack roll), "damage" (a damage roll), or null. */
export function strikeStep(ctx) {
  if (!ctx || !(ctx.options ?? []).includes("action:strike")) return null;
  return stepOf(ctx);
}

/** 0.14.18: the effect whose spell this attack roll is, or null (Hand of the Apprentice: the spell's attack roll is the thrown weapon's, and
    the damage after it is the weapon's own). */
export const throwOf = (ctx, slug) =>
  ctx?.type === "attack-roll" && slug && !(ctx.options ?? []).includes("action:strike")
    ? (Object.keys(ONE_STRIKE_EFFECTS).find(k => ONE_STRIKE_EFFECTS[k].spell === slug) ?? null)
    : null;

/** The same step for any attack or damage card's context. */
export function stepOf(ctx) {
  if (ctx.type === "damage-roll") return "damage";
  if (ctx.type !== "attack-roll") return null;
  if (ctx.outcome === "success" || ctx.outcome === "criticalSuccess") return "hit";
  if (ctx.outcome === "failure" || ctx.outcome === "criticalFailure") return "miss";
  return null;
}

/** The weapon item's id a Strike card names ("item:id:<id>" in its options), or null. */
export const weaponOf = ctx => (ctx?.options ?? []).find(o => /^item:id:/.test(o))?.slice(8) || null;

/** What to do with the bearer's one-Strike effects for this card. step: strikeStep's answer; reroll: a hero point's reroll of the
    attack; last: what the card it replaces did ({ removed: bool }) or null. "end" (take them off: the Strike is done), "back" (a reroll
    turned a miss into a hit: put back what the miss took off), "keep" (a hit: wait for its damage), or null (nothing). */
export function oneStrikeAction(step, { reroll = false, last = null } = {}) {
  if (step === "damage") return "end";
  if (step === "miss") return "end";
  if (step === "hit") return reroll && last?.removed ? "back" : "keep";
  return null;
}

/** The words under the card. rows: [{ state: "ended" | "back", name, effect }]. Everyone sees them (the bearer's own buff). */
export function oneStrikeWords(rows, { undone = false } = {}) {
  const out = [];
  for (const r of rows ?? []) {
    const what =
      String(r.effect ?? "")
        .replace(/^(Spell )?Effect:\s*/i, "")
        .replace(/\s*\(.*\)\s*$/, "")
        .trim() || "The effect";
    if (r.state === "ended") out.push(`${what} ends on ${r.name}: the Strike is done.`);
    else if (r.state === "back") out.push(`${what} is back on ${r.name} for the rerolled hit.`);
  }
  if (out.length && undone) out.push("(Undone by the GM.)");
  return out;
}
