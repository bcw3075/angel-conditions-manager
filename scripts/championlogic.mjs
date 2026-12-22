/* 0.13.9 (game review item 10): the pure parts of a champion's reaction that gives an ally Champion's Resistance. */

/** PF2e's "Effect: Champion's Resistance" (resistance to all damage, 2 + the champion's level, against the triggering damage). */
export const RESIST_EFFECT = "Compendium.pf2e.feat-effects.Item.DawVHfoPKbPJsz4k";
/** The reactions whose trigger names the ally plainly ("an enemy damages your ally"). Glimpse of Redemption depends on the foe's choice,
    and Flash of Grandeur isn't a damage trigger: those stay the GM's. */
export const CHAMPION_REACTIONS = new Set(["retributive-strike", "liberating-step"]);

/** Which blow the reaction answers. blows: newest first, { type: "damage-taken"|"damage-roll", actor, name, ally, enemy, runner, feet,
    origin, reverted, nothing }. 0.14.4: a blow the GM took back with PF2e's revert, or one that did nothing (and the roll it came from),
    is no blow; a roll whose damage was taken back is one still to be applied.
    targeted: actor uuids the champion targeted. Answers { state: "on", blow } or { state: "runner"|"gm", why }. */
export function championAlly(blows, { targeted = [], aura = 15 } = {}) {
  const list = blows ?? [];
  const spent = (b, i) =>
    b.type === "damage-roll" && list.slice(0, i).some(x => x.nothing && !!x.origin && x.origin === b.origin && x.actor === b.actor);
  const fits = list.filter(
    (b, i) => b.ally && b.enemy && !b.reverted && !b.nothing && !spent(b, i) && (b.feet == null || b.feet <= aura)
  );
  let pool = fits;
  if (targeted.length === 1) {
    pool = fits.filter(b => b.actor === targeted[0]);
    if (!pool.length) return { state: "gm", why: "no enemy damaged the targeted ally in the champion's aura in the last 30 seconds" };
  }
  const blow = pool[0];
  if (!blow) return { state: "gm", why: "no enemy damaged an ally in the champion's aura in the last 30 seconds" };
  if (blow.runner) return { state: "runner", why: "the Encounter Runner applied that damage and works the resistance into it itself" };
  return { state: "on", blow };
}

/** The card's line. rec: { state, name, level, allyName, redone, late, why, undone }. */
export function championWords(rec, { gm = true } = {}) {
  if (!rec) return "";
  const n = (Number(rec.level) || 0) + 2;
  if (rec.state === "on") {
    const u = rec.undone ? " (Undone by the GM.)" : "";
    if (rec.back)
      return `${rec.name}: Champion's Resistance (${n} against all damage) on ${rec.allyName} against the blow that already landed: ${rec.back.amount} HP given back.${u}`;
    if (rec.late)
      return `${rec.name}: Champion's Resistance (${n} against all damage) on ${rec.allyName}: the blow already landed and the ally was hurt or healed again since (or it dropped them to 0), so the GM gives back what resistance ${n} would have stopped.${u}`;
    return `${rec.name}: ${rec.allyName} gets Champion's Resistance (${n} against all damage) against the enemy's blow; it comes off once that damage is applied.${u}`;
  }
  if (rec.state === "already") return `${rec.name}: ${rec.allyName} already has Champion's Resistance from this champion.`;
  if (!gm) return "";
  if (rec.state === "runner") return `${rec.name}: left to the Encounter Runner (${rec.why}).`;
  return `${rec.name}: Champion's Resistance wasn't put on (${rec.why}). The GM puts it on the right ally.`;
}
