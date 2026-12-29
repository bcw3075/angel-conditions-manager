/* One-Strike buffs (0.12.1): a spell effect that lasts for one Strike (Weapon Surge) comes off once that Strike is done (its damage
   rolled, or the attack missed), on the active GM's page, with a line on the card and the GM's Undo. A hero point's reroll that turns
   the miss into a hit puts it back for the damage. */
import { ID, restoreCopies } from "./effect.mjs";
import { askUndo, button, undoFor, undoOnce } from "./shared.mjs";
import { ONE_STRIKE, ONE_STRIKE_EFFECTS, oneStrikeFits, strikeStep, weaponOf, oneStrikeAction, oneStrikeWords, stepOf, throwOf } from "./onestrikelogic.mjs";
import { REROLL_WITHIN } from "./commonlogic.mjs";
import { CARD_LINE } from "./ui.mjs";

/** The one-Strike effects on a creature that this Strike ends (the ChoiceSet's answer is the weapon's id). missed: 0.14.4, one whose
    text waits for a hit stays. */
const oneStrikeOn = (actor, weapon, options, missed, thrown) =>
  (actor?.itemTypes?.effect ?? []).filter(e => {
    if (thrown) return e.slug === thrown;
    const def = ONE_STRIKE_EFFECTS[e.slug];
    if (!def || (missed && def.hitOnly)) return false;
    return oneStrikeFits(e.slug, { options, weapon, chosen: def.flag ? e.flags?.system?.rulesSelections?.[def.flag] : null });
  });

/** Is this card a Strike step this module may act on? Only a cheap look here (the hook): a Strike card, not someone else's (cm-1), by a
    creature that has a one-Strike effect or a Strike record, or a reroll (review 3: what to do is decided in the queue, where the miss
    before it has finished). */
export function oneStrikeKind(message) {
  if (message?.flags?.[ID]?.handled) return null;
  const ctx = message?.flags?.pf2e?.context;
  /* 0.14.18: the spell's own attack roll (Hand of the Apprentice); its effect may still be on its way, so it isn't looked for here */
  if (message?.actor && throwOf(ctx, message.item?.slug)) return stepOf(ctx);
  const step = strikeStep(ctx);
  if (!step) return null;
  const actor = message.actor;
  if (!actor) return null;
  const has = (actor.itemTypes?.effect ?? []).some(e => ONE_STRIKE[e.slug]);
  return has || actor.flags?.[ID]?.lastStrike || ctx.isReroll ? step : null;
}

/** Act on a Strike card: take the effect off, or put it back after a reroll. lost: its flat check lost the Strike (a miss). Answers
    the rows written on the card. */
export async function handleOneStrike(message, step, { lost = false } = {}) {
  const ctx = message.flags.pf2e.context,
    actor = message.actor;
  if (!actor) return null;
  if (lost && step === "hit") step = "miss"; /* review 2: a hit lost to its flat check does no damage: the Strike is done */
  const weapon = weaponOf(ctx),
    name = message.token?.name ?? actor.name,
    rows = [];
  const rec = actor.flags?.[ID]?.lastStrike ?? null;
  /* review 1: the record is always the bearer's latest Strike attack card (any later Strike rewrites it), so a reroll's record is the
     card it replaces */
  const last = rec && !rec.replaced && rec.weapon === weapon && Date.now() - (rec.at ?? 0) < REROLL_WITHIN ? rec : null;
  const reroll = !!ctx.isReroll && step !== "damage";
  const act = oneStrikeAction(step, { reroll, last: last ? { removed: !!last.removed?.length } : null });
  let removed = [];
  if (act === "end") {
    const on = oneStrikeOn(actor, weapon, ctx.options ?? [], step === "miss", throwOf(ctx, message.item?.slug));
    if (on.length) {
      removed = on.map(e => e.toObject());
      await actor.deleteEmbeddedDocuments(
        "Item",
        on.map(e => e.id).filter(id => actor.items.has(id))
      );
      for (const d of removed) rows.push({ state: "ended", name, effect: d.name, actor: actor.uuid, removed: [d] });
    }
  } else if (act === "back" && last) {
    /* review 5: not over a copy that is on again (a recast, or the GM's Undo of the miss) */
    const slugs = new Set((actor.itemTypes?.effect ?? []).map(e => e.slug));
    const docs = (last.removed ?? []).filter(d => !slugs.has(d.system?.slug) && !actor.items.has(d._id));
    const made = docs.length
      ? await restoreCopies(actor, docs).catch(e => {
          console.warn(`${ID} | one strike`, e);
          return [];
        })
      : [];
    for (const m of made) rows.push({ state: "back", name, effect: m.name, actor: actor.uuid, made: m.id });
  }
  /* an attack card rewrites the record (one write); a damage card closes it, only when it is still open */
  const still = (actor.itemTypes?.effect ?? []).some(e => ONE_STRIKE[e.slug]);
  if (step !== "damage" && (removed.length || still))
    await actor
      .update({
        [`flags.${ID}.lastStrike`]: new foundry.data.operators.ForcedReplacement({ card: message.id, at: Date.now(), weapon, removed }),
      })
      .catch(e => console.warn(`${ID} | lastStrike`, e));
  else if (step !== "damage" && rec)
    await actor
      .update({ [`flags.${ID}.lastStrike`]: new foundry.data.operators.ForcedDeletion() })
      .catch(e => console.warn(`${ID} | lastStrike`, e)); /* nothing left to follow: later Strikes are skipped */
  else if (rec && !rec.replaced) await actor.update({ [`flags.${ID}.lastStrike.replaced`]: true }).catch(() => {});
  if (rows.length) await message.update({ [`flags.${ID}.oneStrike`]: { rows, undone: false, at: Date.now() } });
  return rows;
}

/** The GM's Undo: what came off goes back (unless a copy is on again), what came back comes off. */
export async function undoOneStrike(message) {
  return undoOnce(message, "oneStrike", async os => {
    /* code review CM-2 (0.13.5): the one Undo */
    for (const r of os.rows ?? []) {
      const actor = await fromUuid(r.actor).catch(() => null);
      if (!actor) continue;
      if (r.state === "ended") {
        const slugs = new Set((r.removed ?? []).map(d => d.system?.slug).filter(Boolean));
        if (!(actor.itemTypes?.effect ?? []).some(e => slugs.has(e.slug)))
          await restoreCopies(actor, r.removed ?? []).catch(e => console.warn(`${ID} | undo`, e));
      } else if (r.state === "back" && r.made && actor.items.has(r.made)) await actor.deleteEmbeddedDocuments("Item", [r.made]);
    }
  });
}
undoFor("oneStrike", undoOneStrike);

export function renderOneStrike(message, html) {
  const os = message?.flags?.[ID]?.oneStrike;
  if (!os || !html?.querySelector) return;
  html.querySelector(".acm-onestrike")?.remove();
  if (!game.user.isGM && message.isContentVisible === false) return; /* a blind roll stays hidden */
  const words = oneStrikeWords(os.rows ?? [], { undone: os.undone });
  if (!words.length) return;
  const box = document.createElement("div");
  box.className = "acm-onestrike";
  box.style.cssText = CARD_LINE;
  const p = document.createElement("p");
  p.style.margin = "0";
  p.textContent = words.join(" ");
  box.append(p);
  if (game.user.isGM && !os.undone) {
    box.append(
      button("Undo", () => askUndo(message, "oneStrike"), { style: "margin-top:4px;", what: "undo", data: { acmUndoOnestrike: "1" } })
    );
  }
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
