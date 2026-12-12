/* One-Strike buffs (0.12.1), pure logic: no Foundry globals, so the unit tests run it in plain Node. */

/** Spell effects that end once their Strike is done, by the effect's slug, with the ChoiceSet flag that names the weapon. PF2e ends its
    other one-roll buffs itself (a rule's removeAfterRoll); Weapon Surge has none ("ends once you complete this Strike"), swept over every
    PF2e spell effect on 2026-12-05. */
export const ONE_STRIKE = { "spell-effect-weapon-surge": "spellEffectWeaponSurge" };

/** Which step of a Strike a card is, from its PF2e context: "hit" or "miss" (an attack roll), "damage" (a damage roll), or null. */
export function strikeStep(ctx) {
  if (!ctx || !(ctx.options ?? []).includes("action:strike")) return null;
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
        .replace(/^Spell Effect:\s*/i, "")
        .replace(/\s*\(.*\)\s*$/, "")
        .trim() || "The effect";
    if (r.state === "ended") out.push(`${what} ends on ${r.name}: the Strike is done.`);
    else if (r.state === "back") out.push(`${what} is back on ${r.name} for the rerolled hit.`);
  }
  if (out.length && undone) out.push("(Undone by the GM.)");
  return out;
}
