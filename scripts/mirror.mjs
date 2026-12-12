/* Mirror Image (0.13.7): an attack roll at a creature with PF2e's Spell Effect: Mirror Image rolls the images' chance on a hit, destroys
   an image on a miss that isn't a critical failure or a hit that strikes one, ends the spell with the last image, and keeps the attack's
   damage off the creature when an image took the blow (a critical that struck an image counts as a hit). The party's and the GM's attack
   cards are read on the active GM's page; the Encounter Runner's are its own and it asks through api.mirrorImage before its damage.
   The card says what happened, with the GM's Undo; a hero point's reroll puts the images back first. */
import { ID, nameHidden } from "./effect.mjs";
import { askUndo, button, isActiveGM, later, tokenOf, undoFor, undoOnce } from "./shared.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { MIRROR_SLUGS, MIRROR_SOURCE, mirrorDie, mirrorOutcome, mirrorWords, mirrorDamage } from "./mirrorlogic.mjs";
import { REROLL_WITHIN } from "./commonlogic.mjs";

export const mirrorOn = () => {
  try {
    return game.settings.get(ID, "mirrorImage");
  } catch {
    return false;
  }
};
const DEGREE = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };
const ATTACKS = new Set(["attack-roll", "spell-attack-roll"]);

/** A creature's Mirror Image effect, or null. */
export function mirrorOf(actor) {
  return (
    (actor?.itemTypes?.effect ?? []).find(
      e => MIRROR_SLUGS.has(e.slug) || (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === MIRROR_SOURCE
    ) ?? null
  );
}
const imagesOf = e => (e ? Math.max(0, Number(e.system?.badge?.value ?? 3) || 0) : 0);

/** An attack card's facts: { degree, target token document, attacker actor, item uuid } or null. */
function attackFacts(message) {
  const ctx = message?.flags?.pf2e?.context;
  if (!ATTACKS.has(ctx?.type) || ctx?.outcome == null) return null;
  const degree = DEGREE[ctx.outcome];
  const tokUuid = ctx.target?.token ?? null;
  if (degree == null || !tokUuid) return null;
  let target = null;
  try {
    target = fromUuidSync(tokUuid, { strict: false });
  } catch {
    target = null;
  }
  if (!target?.actor) return null;
  return { degree, target, attacker: message.actor ?? null, item: message.flags?.pf2e?.origin?.uuid ?? null, reroll: !!ctx.isReroll };
}

/** Resolve one attack against the images, on a GM's page. Answers { you, degree, images (before), left, words } or null when the
    creature has no images. card: the attack card to write the line on (optional). */
export async function resolveMirror({ target, degree, attacker = null, item = null, card = null, reroll = false }) {
  if (!game.user.isGM || !mirrorOn()) return null;
  const tok = target?.document ?? target,
    actor = tok?.actor ?? target;
  if (!actor) return null;
  /* a hero point's reroll: the first roll's images back first (the first card is gone, the record on the creature says what it did) */
  const last = actor.flags?.[ID]?.lastMirror;
  if (
    reroll &&
    last &&
    !last.undone &&
    last.attacker === (attacker?.uuid ?? null) &&
    last.item === item &&
    Date.now() - (last.at ?? 0) < REROLL_WITHIN
  )
    await restore(actor, last);
  let eff = mirrorOf(actor);
  const images = imagesOf(eff);
  if (!images) return null;
  const die = degree >= 2 ? mirrorDie(images) : null;
  let rolled = null;
  if (die) {
    const r = await new Roll(die.formula).evaluate();
    rolled = { formula: die.formula, result: r.total };
  }
  const out = mirrorOutcome(degree, images, rolled?.result ?? null);
  if (out.why === "none") return null;
  const left = out.destroy ? images - 1 : images;
  const before = eff.toObject();
  if (out.destroy) {
    if (left > 0) await eff.update({ "system.badge.value": left });
    else await actor.deleteEmbeddedDocuments("Item", [eff.id]);
  }
  const name = tok?.name ?? actor.name;
  const hidden = !!tok?.hidden || nameHidden(tok);
  const rec = {
    why: out.why,
    images,
    left,
    die: rolled,
    attacker: attacker?.uuid ?? null,
    item,
    at: Date.now(),
    card: card?.id ?? null,
    effect: before,
    actor: actor.uuid,
    undone: false,
  };
  await actor
    .update({ [`flags.${ID}.lastMirror`]: new foundry.data.operators.ForcedReplacement(rec) })
    .catch(e => console.warn(`${ID} | lastMirror`, e));
  const words = mirrorWords(name, out, { die: rolled, left });
  if (card)
    await card
      .update({ [`flags.${ID}.mirror`]: new foundry.data.operators.ForcedReplacement({ ...rec, effect: null, words, hidden }) })
      .catch(e => console.warn(`${ID} | mirror card`, e));
  return { you: out.you, degree: out.degree, why: out.why, images, left, words };
}

/** Put the images back as they were before a record (an Undo, a reroll). */
async function restore(actor, rec) {
  const eff = mirrorOf(actor);
  if (eff) await eff.update({ "system.badge.value": rec.images });
  else if (rec.effect) {
    const src = foundry.utils.deepClone(rec.effect);
    src.system.badge.value = rec.images;
    await actor.createEmbeddedDocuments("Item", [src], { keepId: true });
  }
  await actor.update({ [`flags.${ID}.lastMirror.undone`]: true }).catch(() => {});
}

/** The GM's Undo on the attack card: the images come back. */
undoFor("mirror", message =>
  undoOnce(message, "mirror", async rec => {
    const actor = await fromUuid(rec.actor).catch(() => null);
    if (!actor) return false;
    const last = actor.flags?.[ID]?.lastMirror;
    await restore(actor, last && last.at === rec.at ? last : rec);
  })
);

/** applyDamage, on any page: is this damage an attack's that an image took? "block", "halve" or null (triggers.mjs's wrapper asks). */
export function mirrorCheck(actor, params = {}) {
  if (!mirrorOn()) return null;
  const mark = actor?.flags?.[ID]?.lastMirror;
  if (!mark) return null;
  const roll = params.damage;
  const crit = params.outcome === "criticalSuccess" || roll?.options?.degreeOfSuccess === 3;
  return mirrorDamage(mark, { item: params.item?.uuid ?? null, at: Date.now() }, { crit });
}

export function renderMirror(message, html) {
  const m = message?.flags?.[ID]?.mirror;
  if (!m?.words || !html?.querySelector) return;
  html.querySelector(".acm-mirror")?.remove();
  if (!game.user.isGM && (m.hidden || message.isContentVisible === false)) return;
  const box = document.createElement("div");
  box.className = "acm-mirror";
  box.style.cssText =
    "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  const p = document.createElement("p");
  p.style.margin = "0";
  p.textContent = `${m.words}${m.undone ? " (Undone by the GM.)" : ""}`;
  box.append(p);
  if (game.user.isGM && !m.undone)
    box.append(
      button("Undo", () => askUndo(message, "mirror"), { style: "margin:2px 0 4px;", what: "undo", data: { acmUndoMirror: "1" } })
    );
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}

export function mirrorHooks() {
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM() || !mirrorOn() || ownedElsewhere(message) || message.flags?.[ID]?.mirror) return;
    const f = attackFacts(message);
    if (!f || !mirrorOf(f.target.actor)) return;
    later(() => resolveMirror({ ...f, card: message }), "Mirror Image").catch(e => console.error(`${ID} | Mirror Image`, e));
  });
}
