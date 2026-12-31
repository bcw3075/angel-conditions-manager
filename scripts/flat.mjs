/* Flat checks for the party's and the GM's own actions (0.2.0): targeting a concealed, hidden or undetected creature, or attacking
   while blinded or dazzled; casting while stupefied; a manipulate action while grabbed; an auditory action while deafened; and
   confused's recovery check when the creature takes damage from an attack or spell. Rolled on the active GM's page the moment the
   card posts, on one public card of their own (with the GM's Void), and noted on the card that asked for them. */
import { ID, restoreCopies } from "./effect.mjs";
import { handleFirstAid } from "./helps.mjs";
import { docSync, later, askActiveGM, onAsk } from "./shared.mjs";
import { ownedElsewhere, handleCast } from "./buffs.mjs";
import { afterCardKind, handleAfter } from "./after.mjs";
import { reliefCardKind, handleRelief } from "./relief.mjs";
import { handleCounter } from "./counteract.mjs";
import { handleAreaFoes } from "./lowering.mjs";
import { isCastCard, heldItemTarget } from "./logic.mjs";
import { flatKind, targetFlat, actionFlats, damageFromAttackOrSpell, flatWords, otherPreciseSense } from "./flatlogic.mjs";
import { CARD_LINE } from "./ui.mjs";
import { foundAlly } from "./houserules.mjs";

const VISIONER = "pf2e-visioner";

/** A creature's active conditions (one overridden by another, as dazzled by blinded, doesn't count). */
const activeConditions = actor => [...(actor?.conditions?.active ?? actor?.itemTypes?.condition ?? [])];
const slugsOf = actor => activeConditions(actor).map(c => c.slug);
const valueOf = (actor, slug) => Number(activeConditions(actor).find(c => c.slug === slug)?.value ?? 0) || 0;
const sensesOf = actor =>
  [...(actor?.perception?.senses?.contents ?? actor?.perception?.senses ?? actor?.system?.perception?.senses ?? [])].map(s => ({
    type: s.type,
    acuity: s.acuity,
  }));
const tokenOf = (message, actor) => message.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;

/** What PF2e Visioner says one token sees of another, or null without it. */
function visionerSees(from, to) {
  const mod = game.modules.get(VISIONER);
  if (!mod?.active || !from || !to) return null;
  try {
    return mod.api?.getVisibility?.(from.id, to.id) ?? null;
  } catch {
    return null;
  }
}

/** The flat check to target one creature: from Visioner, the target's conditions and the attacker's own. */
export function flatToTarget(attacker, attackerToken, targetToken) {
  if (foundAlly(attacker, targetToken)) return { dc: 0, why: null, by: null }; /* 0.14.22, a house rule */
  const senses = sensesOf(attacker);
  return targetFlat({
    visioner: visionerSees(attackerToken, targetToken),
    target: slugsOf(targetToken?.actor),
    attacker: slugsOf(attacker),
    otherPrecise: otherPreciseSense(senses),
    seesInvisible: senses.some(s => s.type === "see-invisibility"),
  });
}

/** The targets of a cast card: those kept when it was made, and Toolbelt's. */
async function castTargets(message) {
  const tb = message.flags?.["pf2e-toolbelt"]?.targetHelper?.targets ?? [];
  const uuids = [...new Set([...(message.flags?.[ID]?.targets ?? []), ...tb])];
  return (await Promise.all(uuids.map(u => fromUuid(u).catch(() => null)))).filter(t => t?.actor);
}

/** Does a card ask for flat checks, and which kind? A card someone else owns is left alone; the Encounter Runner's damage cards are
    no one's (it rolls no recovery checks), so only its explicit stamp keeps one out. */
export function flatCardKind(message) {
  const kind = flatKind(message, isCastCard(message));
  if (!kind) return null;
  if (message.flags?.[ID]?.handled) return null;
  if (kind !== "damage" && ownedElsewhere(message)) return null;
  return kind;
}

/* the module's queue (main.mjs), so a Void's buff work waits for a cast still being handled (review 1) */

const rollRow = async (rows, row) => {
  const r = await new Roll("1d20").evaluate();
  row.total = r.total;
  row.ok = r.total >= row.dc;
  row.roll = r;
  rows.push(row);
  return row.ok;
};

/** Does this spell aim at creatures other than its caster? Not a self spell (no target line, or "you" alone: Shield), whatever the
    caster happens to have targeted (review 2); some spells write "self" (Nettleskin, 0.14.4). A spell aimed at a weapon the caster holds (Weapon Surge) is a self spell too (0.12.1). */
const aimsAtOthers = spell => {
  const t = String(spell?.system?.target?.value ?? "").trim();
  return !!t && !/^(?:you|self|yourself)$/i.test(t) && !heldItemTarget(t);
};

/** Roll the targeting checks of a card (a cast's targets, or an attack's or check's target) into rows. */
async function rollTargets(message, kind, rows) {
  const actor = message.actor,
    token = tokenOf(message, actor);
  if (!actor) return;
  const who = token?.name ?? actor.name,
    cast = kind === "cast";
  let targets = [];
  if (cast) {
    const spell = message.item ?? (await fromUuid(message.flags.pf2e.origin.uuid).catch(() => null));
    const traits = spell?.system?.traits?.value ?? [];
    const attack = !!spell?.system?.defense?.passive || traits.includes("attack"); /* its attack roll's card asks instead */
    if (spell && !attack && !spell.system?.area && aimsAtOthers(spell)) targets = await castTargets(message);
  } else if (kind === "attack" || (message.flags.pf2e.context?.traits ?? []).includes("attack")) {
    const t = message.flags.pf2e.context?.target?.token;
    const doc = t ? await fromUuid(t).catch(() => null) : null;
    if (doc?.actor) targets = [doc];
  }
  const what = cast ? "spell" : kind === "attack" ? "attack" : "check";
  for (const t of targets) {
    if (t.id === token?.id || t.actor === actor) continue; /* yourself: no check */
    const f = flatToTarget(actor, token, t);
    if (!f.dc) continue;
    await rollRow(rows, { kind: "target", dc: f.dc, why: f.why, who, target: t.name, token: t.uuid, what });
  }
}

/** Post a flat card for these rows and record it on the card that asked. Undetected and invisible targets are rolled in secret
    (Rules: Undetected); otherwise whoever sees the asking card sees its checks, its author always (review 8). */
async function postRows(message, kind, rows, actor, token, flat) {
  const secretWhy = new Set(["undetected", "invisible"]);
  const secret = rows.some(r => secretWhy.has(r.why));
  const gms = ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id);
  let whisper = message.whisper?.length
    ? [...new Set([...message.whisper, ...(message.author && !message.blind ? [message.author.id] : [])])]
    : [];
  if (secret) whisper = gms;
  const card = await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ token, actor }),
    rolls: rows.map(r => r.roll),
    sound: CONFIG.sounds.dice,
    flavor: `<strong>Flat check${rows.length > 1 ? "s" : ""}</strong>`,
    whisper,
    blind: secret || !!message.blind,
    flags: { [ID]: { handled: true, flatCard: { source: message.id, kind, rows: rows.map(({ roll, ...r }) => r) } } },
  });
  const blocked = rows.filter(r => r.kind === "target" && !r.ok);
  flat.blocked = [...new Set([...(flat.blocked ?? []), ...blocked.map(r => r.token)])];
  flat.secret = [...new Set([...(flat.secret ?? []), ...blocked.filter(r => secretWhy.has(r.why)).map(r => r.token)])];
  flat.cards = [...(flat.cards ?? []), card?.id].filter(Boolean);
  flat.card = flat.cards[0] ?? null;
  await message.update({ [`flags.${ID}.flat`]: flat });
  return card;
}

/** Roll the flat checks a card asks for and post them. Answers { lost, blocked: [token uuids], secret, card } for a cast card's
    buffs, or null. */
export async function handleFlat(message, kind = flatCardKind(message)) {
  if (!kind) return null;
  const done = message.flags?.[ID]?.flat;
  if (done) return done;
  const rows = [];
  let actor = message.actor,
    token = tokenOf(message, actor),
    lost = false,
    skipped = false;

  if (kind === "damage") {
    const ad = message.flags?.pf2e?.appliedDamage;
    const hurt = ad?.uuid ? await fromUuid(ad.uuid).catch(() => null) : null;
    actor = hurt?.actor ?? hurt;
    token = message.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
    if (!actor || !slugsOf(actor).includes("confused")) return null;
    const ctx = message.flags.pf2e.context ?? {};
    if (
      !damageFromAttackOrSpell({
        originType: message.flags.pf2e.origin?.type ?? null,
        options: ctx.options,
        healing: ad?.isHealing,
        applied: !!ad,
      })
    )
      return null;
    await rollRow(rows, { kind: "confused", why: "confused", dc: 11, who: token?.name ?? actor.name, actor: actor.uuid });
  } else {
    if (!actor) return null;
    const who = token?.name ?? actor.name,
      cast = kind === "cast";
    const spell = cast ? (message.item ?? (await fromUuid(message.flags.pf2e.origin.uuid).catch(() => null))) : null;
    /* the doer's own checks on a cast card or a check card; an attack roll's card has none (a spell attack's cast card rolled them, review 7) */
    if (kind !== "attack") {
      const traits = cast ? (spell?.system?.traits?.value ?? []) : (message.flags.pf2e.context?.traits ?? []);
      for (const a of actionFlats({
        cast,
        traits,
        stupefied: valueOf(actor, "stupefied"),
        grabbed: slugsOf(actor).includes("grabbed"),
        deafened: slugsOf(actor).includes("deafened"),
      }))
        if (!(await rollRow(rows, { kind: "action", ...a, who, what: cast ? "spell" : "check" }))) {
          lost = true;
          break;
        }
    }
    if (!lost) await rollTargets(message, kind, rows);
    else skipped = true; /* rolled if the GM voids the lost check (review 5) */
  }
  if (!rows.length) return null;
  const flat = { lost, skipped, blocked: [], secret: [], cards: [] };
  const card = await postRows(message, kind, rows, actor, token, flat);
  if (kind === "damage" && rows[0].ok && card) await endConfused(card, actor);
  return flat;
}

/** Confused ends on a passed recovery check: taken off, unless something else grants it (left to the GM, said on the card). */
async function endConfused(card, actor) {
  const c = activeConditions(actor).find(x => x.slug === "confused");
  if (!c) return;
  const granted = c.flags?.pf2e?.grantedBy || c.grantedBy || c.system?.references?.parent;
  const rows = foundry.utils.deepClone(card.flags[ID].flatCard.rows);
  if (granted) {
    rows[0].kept = "granted";
    await card.update({ [`flags.${ID}.flatCard.rows`]: rows });
    return;
  }
  const was = c.toObject(); /* code review CM-15 (0.13.6): kept whole, so a Void puts back its duration and source too */
  await actor.decreaseCondition?.("confused", { forceRemove: true });
  rows[0].removed = true;
  rows[0].item = was;
  await card.update({ [`flags.${ID}.flatCard.rows`]: rows });
}

/** The GM's Void on one check: it no longer counts. A target it kept from a buff gets the buff now; a spell it lost goes ahead (its
    targeting checks are rolled then, and its buff goes on); a creature it took confused off is confused again. */
export const voidFlat = (card, i) => askActiveGM(card, "voidFlat", { i });
onAsk("voidFlat", (card, d) => doVoid(card, d.i)); /* 0.14.11: on the active GM's page, whichever GM pressed it */
async function doVoid(card, i) {
  const fc = card?.flags?.[ID]?.flatCard;
  if (!game.user.isGM || !fc?.rows?.[i] || fc.rows[i].void) return false;
  const rows = foundry.utils.deepClone(fc.rows),
    row = rows[i];
  row.void = true;
  await card.update({ [`flags.${ID}.flatCard.rows`]: rows });
  if (row.kind === "confused") {
    /* review 12: a damage card has no buff */
    if (!row.removed) return true;
    const doc = await fromUuid(row.actor).catch(() => null),
      actor = doc?.actor ?? doc;
    if (!actor || actor.hasCondition?.("confused")) return true; /* something gave it again meanwhile: nothing to put back */
    if (row.item)
      await restoreCopies(actor, [row.item]).catch(e => {
        console.warn(`${ID} | confused`, e);
        return actor.increaseCondition?.("confused");
      });
    else await actor.increaseCondition?.("confused"); /* a card from before 0.13.6 */
    return true;
  }
  const source = game.messages.get(fc.source);
  if (!source || row.ok) return true;
  {
    const flat = foundry.utils.deepClone(source.flags?.[ID]?.flat ?? {});
    if (row.kind === "target") {
      flat.blocked = (flat.blocked ?? []).filter(u => u !== row.token);
      flat.secret = (flat.secret ?? []).filter(u => u !== row.token);
    }
    if (row.kind === "action") flat.lost = rows.some(r => r.kind === "action" && !r.ok && !r.void);
    await source.update({ [`flags.${ID}.flat`]: flat });
    if (row.kind === "action" && !flat.lost && flat.skipped) {
      flat.skipped = false;
      const more = [];
      await rollTargets(source, fc.kind, more);
      if (more.length) await postRows(source, fc.kind, more, source.actor, tokenOf(source, source.actor), flat);
      else await source.update({ [`flags.${ID}.flat.skipped`]: false });
    }
    /* 0.3.0: an action the Void gives back leaves its after-effect behind now (Treat Wounds while grabbed) */
    if (row.kind === "action" && !flat.lost && game.settings.get(ID, "afterEffects")) {
      const k = afterCardKind(source);
      if (k) await handleAfter(source, k);
    }
    if (row.kind === "action" && !flat.lost) await handleFirstAid(source); /* 0.14.11 */
    /* 0.12.1: a spell that lowers or clears conditions, held back by this check, is done now */
    if (fc.kind === "cast" && !source.flags?.[ID]?.flat?.lost) {
      const k = reliefCardKind(source);
      if (k) await handleRelief(source, k);
      /* 0.14.4: and a counteract, or an area's fear, held back by it (each does its card once; one failing stops nothing else) */
      for (const f of [handleCounter, handleAreaFoes]) await f(source).catch(e => console.error(`${ID} | void`, e));
    }
    const buff = source.flags?.[ID]?.buff;
    if (fc.kind !== "cast" || !isCastCard(source) || !game.settings.get(ID, "buffs") || buff?.undone) return true; /* review 6 */
    const now = source.flags[ID].flat;
    if (row.kind === "target" && buff) await handleCast(source, { blocked: now.blocked, secret: now.secret, only: [row.token] });
    else if (!now.lost && !buff) await handleCast(source, { blocked: now.blocked, secret: now.secret });
    return true;
  }
}

/** The name a viewer may see for a check's target: a player who can't see the token's name (its display setting hides it from
    them) reads "the target" (review 10). */
function shownTarget(r) {
  if (game.user.isGM || !r.token) return r;
  let t = null;
  try {
    t = docSync(r.token);
  } catch {
    /* gone */
  }
  const M = CONST.TOKEN_DISPLAY_MODES ?? {},
    open = [M.ALWAYS, M.HOVER].filter(x => x != null);
  if (!t || open.includes(t.displayName) || t.actor?.isOwner) return r;
  return { ...r, target: "the target" };
}

/** The flat card's lines (every page) and the GM's Void buttons; and on the card that asked, a short line naming each failure. */
export function renderFlat(message, html) {
  if (!html?.querySelector) return;
  const fc = message?.flags?.[ID]?.flatCard;
  if (fc) {
    html.querySelector(".acm-flat")?.remove();
    if (!game.user.isGM && message.isContentVisible === false)
      return; /* a secret roll (undetected): its words stay hidden too (found live) */
    const box = document.createElement("div");
    box.className = "acm-flat";
    box.style.marginTop = "4px";
    fc.rows.forEach((r, i) => {
      const p = document.createElement("p");
      p.style.margin = "2px 0";
      let words = flatWords(shownTarget(r));
      if (r.kind === "confused" && r.ok && r.kept === "granted" && !r.void)
        words = words.replace(/is no longer confused\./, "passed, but something else gives the confusion: end it by hand.");
      p.textContent = words;
      box.append(p);
      if (game.user.isGM && !r.void) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.acmVoid = String(i);
        b.textContent = "Void";
        b.title = "The GM's call: this check doesn't count";
        b.style.cssText = "margin:0 0 4px;width:auto;line-height:20px;padding:0 10px;";
        b.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          b.disabled = true;
          voidFlat(message, i).catch(e => {
            console.error(`${ID} | void`, e);
            b.disabled = false;
          });
        });
        box.append(b);
      }
    });
    const content = html.querySelector(".message-content");
    if (content) content.after(box);
    else html.append(box);
    return;
  }
  const flat = message?.flags?.[ID]?.flat;
  if (!flat?.card) return;
  const rows = (flat.cards ?? [flat.card]).flatMap(id => game.messages.get(id)?.flags?.[ID]?.flatCard?.rows ?? []);
  html.querySelector(".acm-flatline")?.remove();
  const secret = new Set(["undetected", "invisible"]);
  const failed = rows.filter(r => !r.ok && !r.void && (game.user.isGM || !secret.has(r.why))).map(shownTarget);
  if (!failed.length) return;
  const p = document.createElement("p");
  p.className = "acm-flatline";
  p.style.cssText = `${CARD_LINE}margin-bottom:0;`;
  p.textContent = failed
    .map(r =>
      r.kind === "action"
        ? `Failed its flat check (${r.why}): the ${r.what === "spell" ? "spell" : "action"} is lost.`
        : r.kind === "target"
          ? `Failed its flat check against ${r.target} (${r.why}): no effect on ${r.target}.`
          : ""
    )
    .filter(Boolean)
    .join(" ");
  const content = html.querySelector(".message-content");
  if (content) content.after(p);
  else html.append(p);
}
