/* Mirror Image (0.13.7): an attack roll at a creature with PF2e's Spell Effect: Mirror Image rolls the images' chance on a hit, destroys
   an image on a miss that isn't a critical failure or a hit that strikes one, ends the spell with the last image, and keeps the attack's
   damage off the creature when an image took the blow (a critical that struck an image counts as a hit). The party's and the GM's attack
   cards are read on the active GM's page; the Encounter Runner's are its own and it asks through api.mirrorImage before its damage.
   The card says what happened, with the GM's Undo; a hero point's reroll puts the images back first. */
import { ID, nameHidden } from "./effect.mjs";
import { askUndo, button, isActiveGM, later, lostToFlat, undoFor, undoOnce } from "./shared.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import {
  MIRROR_KEEP,
  MIRROR_SLUGS,
  MIRROR_SOURCE,
  mirrorDie,
  mirrorLapse,
  mirrorOutcome,
  mirrorOwed,
  mirrorRecords,
  mirrorWords,
  mirrorDamage,
} from "./mirrorlogic.mjs";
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
/* the attacks remembered on the creature, newest first (0.14.4: a short list, so one attack's record doesn't replace another's) */
const recordsOf = actor => mirrorRecords(actor?.flags?.[ID]?.lastMirror);
async function setRecords(actor, list) {
  const op = foundry.data.operators,
    [first, ...rest] = list.slice(0, MIRROR_KEEP).map(({ earlier, ...r }) => r);
  await actor
    .update({ [`flags.${ID}.lastMirror`]: first ? new op.ForcedReplacement({ ...first, earlier: rest }) : new op.ForcedDeletion() })
    .catch(e => console.warn(`${ID} | lastMirror`, e));
}
const sameRecord = (a, b) => a.at === b.at && (a.card ?? null) === (b.card ?? null);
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
  /* a hero point's reroll: the first roll's images back first (PF2e deleted the first card; the record on the creature says what it did) */
  if (reroll) {
    const list = recordsOf(actor),
      first = list.find(
        r =>
          !r.undone &&
          !r.spent &&
          !!r.card &&
          !game.messages.has(r.card) &&
          r.attacker === (attacker?.uuid ?? null) &&
          r.item === item &&
          Date.now() - (r.at ?? 0) < REROLL_WITHIN
      );
    if (first) {
      await restore(actor, first, { whole: first === list[0] });
      await setRecords(actor, recordsOf(actor).filter(r => !sameRecord(r, first)));
    }
  }
  const eff = mirrorOf(actor);
  const images = imagesOf(eff);
  if (!images) {
    /* the images are gone, but an earlier attack's record still holds this weapon's damage back: this hit's damage is due */
    const list = recordsOf(actor);
    if (degree >= 2 && list.some(r => r.item === item && !r.spent && !r.undone && Date.now() - (r.at ?? 0) < REROLL_WITHIN))
      await setRecords(actor, [
        { why: "you", degree, images: 0, left: 0, attacker: attacker?.uuid ?? null, item, at: Date.now(), card: card?.id ?? null, undone: false },
        ...list,
      ]);
    return null;
  }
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
  const name = tok?.name ?? actor.name;
  const hidden = !!tok?.hidden || nameHidden(tok);
  const rec = {
    why: out.why,
    degree,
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
  /* 0.14.4: an attack is known only by its weapon, so while an older hit with it still waits for its damage, this blow's isn't stopped */
  const past = mirrorLapse(recordsOf(actor), item),
    waits = out.why === "image" && !!mirrorOwed(past, { item, at: rec.at });
  /* the record before the images change (EB 0.64.0 review 4): while a card's answer is on its way, either the effect is there or the record names the card */
  await setRecords(actor, [rec, ...past]);
  if (out.destroy) {
    if (left > 0) await eff.update({ "system.badge.value": left });
    else await actor.deleteEmbeddedDocuments("Item", [eff.id]);
  }
  const words = mirrorWords(name, out, { die: rolled, left });
  if (card)
    await card
      .update({ [`flags.${ID}.mirror`]: new foundry.data.operators.ForcedReplacement({ ...rec, words, hidden, ...(waits ? { waits } : {}) }) })
      .catch(e => console.warn(`${ID} | mirror card`, e));
  return { you: out.you, degree: out.degree, why: out.why, images, left, words };
}

/** Put the images back. whole: as they were before the record (a reroll of the latest attack); otherwise the one image that record
    destroyed comes back on top of what is left now (review 4: an older card's Undo must not undo later attacks too). The creature's
    record is marked undone only when it is this one. */
async function restore(actor, rec, { whole = false } = {}) {
  const lost = Math.max(0, (rec.images ?? 0) - (rec.left ?? rec.images ?? 0));
  const eff = mirrorOf(actor);
  if (!whole && !lost) return false;
  if (eff) await eff.update({ "system.badge.value": whole ? rec.images : Math.min(3, imagesOf(eff) + lost) });
  else if (rec.effect) {
    const src = foundry.utils.deepClone(rec.effect);
    src.system.badge.value = whole ? rec.images : lost;
    await actor.createEmbeddedDocuments("Item", [src], { keepId: true });
  } else return false;
  const list = recordsOf(actor);
  if (list.some(r => sameRecord(r, rec)))
    await setRecords(
      actor,
      list.map(r => (sameRecord(r, rec) ? { ...r, undone: true } : r))
    );
  return true;
}

/** The GM's Undo on the attack card: the image it destroyed comes back (the effect too, if it was the last). */
undoFor("mirror", message =>
  undoOnce(message, "mirror", async rec => {
    const actor = await fromUuid(rec.actor).catch(() => null);
    if (!actor) return false;
    const list = recordsOf(actor);
    return restore(actor, list.find(r => sameRecord(r, rec)) ?? { ...rec, effect: rec.effect ?? list[0]?.effect ?? null });
  })
);

/** applyDamage, on any page: is this damage an attack's that an image took? "block", "halve" or null (triggers.mjs's wrapper asks). */
export function mirrorCheck(actor, params = {}) {
  if (!mirrorOn()) return null;
  /* damage the GM took back with PF2e's own revert is due again */
  const marks = recordsOf(actor).map(r => ({
    ...r,
    paid: !!r.paid && !game.messages.get(r.paid)?.flags?.pf2e?.appliedDamage?.isReverted,
  }));
  if (!marks.length) return null;
  const roll = params.damage;
  const crit = params.outcome === "criticalSuccess" || roll?.options?.degreeOfSuccess === 3;
  return mirrorDamage(marks, { item: params.item?.uuid ?? null, at: Date.now() }, { crit });
}

/** A damage-taken card on the active GM's page: the hit it belongs to has had its damage (0.14.4), so the next one with that weapon is
    judged by its own attack. */
export async function mirrorPaid(message) {
  const pf = message?.flags?.pf2e,
    item = pf?.origin?.uuid ?? null;
  if (pf?.context?.type !== "damage-taken" || !item || pf.appliedDamage?.isHealing) return;
  const actor = message.token?.actor ?? message.actor,
    list = recordsOf(actor),
    opts = pf.context.options ?? [],
    crit = opts.includes("check:outcome:critical-success") ? true : opts.includes("check:outcome:success") ? false : null,
    due = mirrorOwed(list, { item, at: Date.now() }, { crit });
  if (due)
    await setRecords(
      actor,
      list.map(r => (r === due ? { ...r, paid: message.id, paidAt: Date.now() } : r))
    );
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
  if (game.user.isGM && !m.undone && m.waits) {
    const w = p.cloneNode();
    w.textContent = "(GM) An earlier hit with this weapon still waits for its damage, so this one's isn't stopped by itself: don't apply it.";
    box.append(w);
  }
  if (game.user.isGM && !m.undone && m.why !== "you") /* 0.14.4: past the images, nothing changed */
    box.append(
      button("Undo", () => askUndo(message, "mirror"), { style: "margin:2px 0 4px;", what: "undo", data: { acmUndoMirror: "1" } })
    );
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}

/** The Mirror Image answer for an attack card ({ why, ... }), waited for while one may still come (the creature still has images), or null
    when there is none (EB 0.64.0 review 4: a Strike's poison must not land when an image took the hit). Up to `wait` ms. */
export async function mirrorSettled(message, actor, { wait = 6000 } = {}) {
  const seen = () => {
    const m = game.messages.get(message?.id)?.flags?.[ID]?.mirror;
    if (m) return m;
    return recordsOf(actor).find(r => r.card === message?.id && !r.undone) ?? null;
  };
  if (seen()) return seen();
  if (!mirrorOn() || !mirrorOf(actor)) return null;
  const end = Date.now() + wait;
  while (Date.now() < end) {
    await new Promise(r => setTimeout(r, 150));
    if (seen()) return seen();
    if (lostToFlat(game.messages.get(message?.id))) return null; /* 0.14.4: no image is rolled for it */
  }
  return null;
}

/** Resolve an attack card against its target's images, in the queue (a new card, or one whose failed flat check the GM voided). */
export function mirrorCard(message) {
  if (!mirrorOn() || ownedElsewhere(message) || message.flags?.[ID]?.mirror) return;
  const f = attackFacts(message),
    actor = f?.target?.actor;
  if (!f || !(mirrorOf(actor) || recordsOf(actor).some(r => !r.spent && !r.undone))) return;
  /* 0.14.4: a flat check that lost the attack (rolled in the queue before this) left nothing to hit an image */
  later(() => (lostToFlat(message) ? null : resolveMirror({ ...f, card: message })), "Mirror Image").catch(e =>
    console.error(`${ID} | Mirror Image`, e)
  );
}

export function mirrorHooks() {
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM()) return;
    mirrorCard(message);
    if (mirrorOn() && message.flags?.pf2e?.context?.type === "damage-taken") later(() => mirrorPaid(message), "Mirror Image damage");
  });
}

/* review R2: a wrapper that may skip PF2e's applyDamage is its own, MIXED under libWrapper (a WRAPPER must always call on) */
async function mirrorWrap(wrapped, params = {}, ...rest) {
  let p = params;
  try {
    const m = mirrorCheck(this, params);
    if (m === "block") {
      ui.notifications?.info(`${this.name}: a mirror image took that attack, so its damage doesn't land (Conditions Manager).`);
      return this;
    }
    if (m === "halve" && params?.damage?.alter) {
      ui.notifications?.info(
        `${this.name}: the critical hit struck a mirror image and counts as a hit, so the critical damage is halved (Conditions Manager).`
      );
      p = { ...params, damage: params.damage.alter(0.5, 0), outcome: "success" };
    }
  } catch (e) {
    console.warn(`${ID} | mirror image damage`, e);
  }
  return wrapped(p, ...rest);
}

/** PF2e's applyDamage, wrapped on every page for Mirror Image (0.13.7): libWrapper MIXED when it is on, otherwise a plain wrap. */
export function wrapMirrorDamage() {
  const path = "CONFIG.Actor.documentClass.prototype.applyDamage";
  if (globalThis.libWrapper) {
    try {
      libWrapper.register(ID, path, mirrorWrap, "MIXED");
      return "libWrapper";
    } catch (e) {
      console.warn(`${ID} | libWrapper (mirror)`, e);
    }
  }
  const proto = CONFIG.Actor.documentClass?.prototype;
  if (!proto?.applyDamage || proto.applyDamage[`${ID}Mirror`]) return null;
  const orig = proto.applyDamage;
  proto.applyDamage = function (...args) {
    return mirrorWrap.call(this, (...a) => orig.apply(this, a), ...args);
  };
  proto.applyDamage[`${ID}Mirror`] = true;
  return "plain";
}
