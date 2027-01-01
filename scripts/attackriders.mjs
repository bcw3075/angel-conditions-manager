/* What a spell attack's hit gives beyond its damage (0.14.11): Ignition's persistent fire on a critical hit, Tangle Vine's immobilized, Ray of
   Frost's slower Speeds, a dazzled or deafened in its text. Read by attacklogic.mjs, put on by the save reader (spellsaves.mjs), so it has
   the same line, the same Undo and the same reroll. The spell's own damage is spelldamage.mjs's. On the active GM's page, in its queue. */
import { ID } from "./effect.mjs";
import { isActiveGM, later, lostToFlat, tokenOf } from "./shared.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { mirrorSettled } from "./mirror.mjs";
import { targetOf } from "./riders.mjs";
import { localized, onSpellSave, spellSavesOn } from "./spellsaves.mjs";
import { longerConditions } from "./logic.mjs";
import { effectLinks } from "./spellsavelogic.mjs";
import { attackResult } from "./attacklogic.mjs";
import { degreeNow } from "./critdice.mjs";

const DEGREE = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };

/** A spell attack's own card, rolled by the party or by hand by the GM (the Runner's are the Runner's, cm-1). */
export function attackRiderKind(message) {
  const f = message?.flags?.pf2e;
  return (
    /^(?:spell-)?attack-roll$/.test(f?.context?.type ?? "") /* PF2e 8.7.2 types a spell attack "attack-roll" */ && f.origin?.type === "spell" && DEGREE[f.context.outcome] != null && spellSavesOn() && !ownedElsewhere(message)
  );
}

/** One attack: what its degree gives goes on its target. A miss gives nothing, but after a hero point's reroll the first hit's comes off. */
export async function onSpellAttack(message) {
  if (!isActiveGM() || !attackRiderKind(message) || lostToFlat(message)) return null;
  const ctx = message.flags.pf2e.context,
    rolled = degreeNow(message), /* 0.14.24: a reaction may have changed it */
    spell = message.item?.type === "spell" ? message.item : await fromUuid(message.flags.pf2e.origin.uuid).catch(() => null),
    actor = await targetOf(message);
  if (!spell || !actor || spell.system?.ritual || spell.system?.defense?.save) return null; /* one with a save as well: its results are the save's */
  const image = (await mirrorSettled(message, actor, { wait: 0 }).catch(() => null))?.why;
  if (image === "image" && !ctx.isReroll) return null;
  /* 0.14.14: a critical an image took is a hit; a reroll an image took is a miss, so the first hit's comes off */
  const degree = image === "image" ? Math.min(rolled, 1) : image === "crit" ? Math.min(rolled, 2) : rolled;
  const html = longerConditions(
      localized(spell.description ?? spell.system?.description?.value),
      spell.system?.level?.value ?? spell.rank,
      Number(message.flags.pf2e.origin.castRank) || spell.rank
    ),
    result = attackResult(html, degree, { links: effectLinks(html), own: Object.values(spell.system?.damage ?? {}) });
  const had = message.flags?.[ID]?.spellSaves?.attack;
  if (had?.undone) return null; /* the GM took it off: a late answer puts nothing back */
  if (!result && !ctx.isReroll && !had) return null;
  const token = (ctx.target?.token ? await fromUuid(ctx.target.token).catch(() => null) : null) ?? tokenOf(actor);
  return onSpellSave(
    token?.actor ? token : actor,
    {
      degree,
      dc: Number(spell.spellcasting?.statistic?.dc?.value) || null,
      stat: "attack",
      origin: spell.uuid,
      card: message.id,
      key: `attack:${message.id}`,
      reroll: !!ctx.isReroll,
      value: message.rolls?.[0]?.total ?? null,
      basic: false,
      attack: result ?? { html: "", persist: null, left: "" },
    },
    message,
    "attack"
  );
}

/** Queue it: called once the card's flat checks and the target's Mirror Image are queued before it. */
export const attackRider = message => {
  if (attackRiderKind(message)) later(() => onSpellAttack(message), "a spell attack's rider").catch(e => console.error(`${ID} | spell attack`, e));
};

/** 0.14.24: the party's reaction to a hit the GM rolled by hand is answered after the card posts, and the Encounter Runner then writes the new
    degree on it: what the first one gave comes off, the new one's goes on. */
export function attackRiderHooks() {
  Hooks.on("updateChatMessage", (message, changes) => {
    if (isActiveGM() && foundry.utils.getProperty(changes, "flags.lythara-encounter-builder.degree") != null) attackRider(message);
  });
}
