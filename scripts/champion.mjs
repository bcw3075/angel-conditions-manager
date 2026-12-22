/* 0.13.9 (game review of 2026-12-12, item 10): a champion's Retributive Strike or Liberating Step gives "Effect: Champion's Resistance"
   to the ally the trigger names (an enemy just damaged that ally, both in the champion's aura). Found in play: the player put the effect
   on by hand, on the wrong ally. This puts it on the right one, for that blow only. The GM has an Undo.
   A blow already applied: the HP the resistance would have stopped are given back, with no effect left on. A blow the Encounter Runner applied is the Runner's (it works the resistance into its own copy of the damage: its reactions). */
import { ID, applyEffect, escHTML } from "./effect.mjs";
import { button, askUndo, undoFor, undoOnce, tokenOf } from "./shared.mjs";
import { championAlly, championWords, RESIST_EFFECT, CHAMPION_REACTIONS } from "./championlogic.mjs";

export const championOn = () => {
  try {
    return game.settings.get(ID, "championReactions");
  } catch {
    return false;
  }
};

/** Whose damage card this is (0.14.4: PF2e's `appliedDamage` is null when nothing landed; the speaker's token still says who). */
const hurtOf = m => m?.flags?.pf2e?.appliedDamage?.uuid ?? (m?.token?.actor ?? m?.actor)?.uuid ?? null;
/** Healing, or persistent damage: PF2e's same kind of card, but no enemy's blow. */
const notBlow = m => {
  const pf = m?.flags?.pf2e;
  return !!pf?.appliedDamage?.isHealing || (pf?.context?.domains ?? []).includes("healing-received") || pf?.origin?.type === "condition";
};
/** The champion's aura in feet, where PF2e keeps it (15; 30 with Expand Aura). */
const auraOf = champ => Number((champ?.flags?.system ?? champ?.flags?.pf2e)?.champion?.aura) || 15;

const slugOf = m =>
  (m?.flags?.pf2e?.origin?.rollOptions ?? []).find(o => o.startsWith("origin:item:slug:"))?.slice(17) ?? m?.item?.slug ?? null;

/** Is this a champion's reaction card this module acts on (the action's card, not a roll)? Answers its slug. */
export function championCardKind(message) {
  if (!championOn() || message?.flags?.[ID]?.handled || message?.flags?.pf2e?.context) return null;
  const o = message?.flags?.pf2e?.origin;
  if (!o || !["action", "feat"].includes(o.type)) return null;
  const s = slugOf(message);
  return CHAMPION_REACTIONS.has(s) ? s : null;
}

/** Feet between two tokens (PF2e's own measure when the canvas has them, otherwise squares on the grid). */
function feet(a, b) {
  try {
    const d = a?.object?.distanceTo?.(b?.object);
    if (Number.isFinite(d)) return d;
  } catch {
    /* fall through */
  }
  const g = a?.parent?.grid?.size ?? 100,
    sq = a?.parent?.grid?.distance ?? 5;
  return (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / g) * sq;
}

/** The newest blows of the last 30 seconds before the card, as plain facts for `championAlly`. */
function recentBlows(message, champ, champTok) {
  const all = game.messages.contents,
    at = all.lastIndexOf(message),
    now = message.timestamp,
    out = [];
  for (let i = (at >= 0 ? at : all.length) - 1; i >= 0 && out.length < 12; i--) {
    const m = all[i];
    if (now - m.timestamp > 30000) break;
    const type = m.flags?.pf2e?.context?.type;
    if ((type !== "damage-taken" && type !== "damage-roll") || notBlow(m)) continue;
    let tok = null;
    if (type === "damage-taken")
      tok = m.speaker?.token ? (m.speaker.scene ? game.scenes.get(m.speaker.scene)?.tokens.get(m.speaker.token) : null) : null;
    else {
      const t = m.flags.pf2e.context.target?.token;
      try {
        tok = t ? fromUuidSync(t, { strict: false }) : null;
      } catch {
        tok = null;
      }
    }
    const actor = tok?.actor ?? (type === "damage-taken" ? fromUuidSync(m.flags.pf2e.appliedDamage?.uuid ?? "", { strict: false }) : null);
    if (!actor) continue;
    const by = m.flags.pf2e.origin?.actor ? fromUuidSync(m.flags.pf2e.origin.actor, { strict: false }) : null;
    out.push({
      id: m.id,
      type,
      at: m.timestamp,
      origin: m.flags.pf2e.origin?.uuid ?? null,
      actor: actor.uuid,
      token: tok?.uuid ?? null,
      name: tok?.name ?? actor.name,
      ally: actor.uuid !== champ.uuid && !!actor.isAllyOf?.(champ),
      enemy: !!by && !!champ.isEnemyOf?.(by),
      runner: !!m.flags?.[ID]?.handled,
      reverted: !!m.flags.pf2e.appliedDamage?.isReverted,
      nothing: type === "damage-taken" && !m.flags.pf2e.appliedDamage,
      feet: tok && champTok ? feet(champTok.document ?? champTok, tok) : null,
    });
  }
  return out;
}

/** On the active GM's page, in the queue. A blow not yet applied: the resistance goes on the ally and comes off after that ally's next
    damage (it is only for the triggering damage). A blow already applied: no effect is left on; the HP it took are given back by what
    the resistance would have stopped (review 0.13.9: so its half or double, its shield block and its hooks are not redone). */
export async function handleChampion(message, slug) {
  const champ = message.actor,
    champTok = message.token ?? tokenOf(champ);
  if (!champ) return;
  const rec0 = { slug, name: message.item?.name ?? slug, level: champ.level ?? 0 };
  if (!champTok) return message.update({ [`flags.${ID}.champion`]: { ...rec0, state: "gm", why: "the champion has no token on a scene" } });
  /* review 0.13.9, 2: a Retributive Strike usually has the enemy targeted; only an ally the champion targeted counts */
  const targeted = (message.flags?.[ID]?.targets ?? [])
    .map(u => {
      try {
        return fromUuidSync(u, { strict: false });
      } catch {
        return null;
      }
    })
    .filter(t => t?.actor && t.actor.uuid !== champ.uuid && t.actor.isAllyOf?.(champ))
    .map(t => t.actor.uuid);
  const pick = championAlly(recentBlows(message, champ, champTok), { targeted, aura: auraOf(champ) });
  const rec = { ...rec0, state: pick.state, why: pick.why ?? null };
  if (pick.state !== "on") return message.update({ [`flags.${ID}.champion`]: rec });
  const blow = pick.blow,
    tok = blow.token ? fromUuidSync(blow.token, { strict: false }) : null,
    ally = tok?.actor ?? fromUuidSync(blow.actor, { strict: false });
  if (!ally) return message.update({ [`flags.${ID}.champion`]: { ...rec, state: "gm", why: "the ally wasn't found" } });
  rec.ally = ally.uuid;
  rec.allyName = blow.name;
  const resist = (Number(champ.level) || 0) + 2;
  if (blow.type === "damage-taken") {
    const taken = game.messages.get(blow.id);
    /* PF2e's updates hold what came off HP and temporary HP (for its own revert), not what was left (live test, 0.13.9).
       0.14.4: they are the one source; the card's text says it another way after a Shield Block, or in another language */
    const ups = taken?.flags?.pf2e?.appliedDamage?.updates ?? [];
    const off = {
      hp: Number(ups.find(u => u.path === "system.attributes.hp.value")?.value) || 0,
      temp: Number(ups.find(u => u.path === "system.attributes.hp.temp")?.value) || 0,
    };
    const hp = ally.system?.attributes?.hp;
    const uuid = taken?.flags?.pf2e?.appliedDamage?.uuid;
    const all = game.messages.contents;
    const since = all.slice(all.indexOf(taken) + 1).some(m => {
      const t = m.flags?.pf2e?.context?.type;
      const ad = m.flags?.pf2e?.appliedDamage;
      return (t === "damage-taken" || t === "healing-received") && ad?.uuid === uuid && !ad.isReverted;
    });
    /* given back only while nothing else has hurt or healed the ally since, and not at 0 HP (dying's rules went with it: the GM's) */
    if (!(off.hp + off.temp > 0) || !hp || since || !(hp.value > 0)) {
      rec.state = "on";
      rec.late = true;
      rec.resist = resist;
      return message.update({ [`flags.${ID}.champion`]: rec });
    }
    const back = Math.min(resist, off.hp + off.temp);
    const hpBack = Math.min(back, off.hp, Math.max(0, (hp.max ?? hp.value + back) - hp.value));
    const tempBack = Math.min(back - hpBack, off.temp);
    const upd = { "system.attributes.hp.value": hp.value + hpBack };
    if (tempBack) upd["system.attributes.hp.temp"] = (hp.temp ?? 0) + tempBack;
    await ally.update(upd);
    rec.state = "on";
    rec.back = { amount: hpBack + tempBack, from: hp.value, to: hp.value + hpBack, temp: tempBack, card: taken.id };
    return message.update({ [`flags.${ID}.champion`]: rec });
  }
  const put = await applyEffect(ally, RESIST_EFFECT, { caster: champ, token: champTok?.document ?? champTok });
  rec.effect = put.state === "on" ? (put.effect?.id ?? null) : null; /* review 6: a renewed or existing one isn't ours to take off */
  rec.state = put.state === "on" || put.state === "renewed" ? "on" : put.state === "already" ? "already" : "gm";
  if (rec.state === "gm") rec.why = `the effect couldn't go on (${put.state})`;
  if (rec.effect) rec.pending = { at: Date.now() };
  return message.update({ [`flags.${ID}.champion`]: rec });
}

/** A damage-taken card: the resistance put on for a blow not yet applied comes off once that ally's damage is applied. */
export async function championAfterDamage(message) {
  if (message?.flags?.pf2e?.context?.type !== "damage-taken") return;
  const uuid = hurtOf(message);
  if (!uuid || notBlow(message)) return;
  const cards = game.messages.contents.slice(-40).filter(m => {
    const c = m.flags?.[ID]?.champion;
    return c?.pending && !c.undone && c.ally === uuid && Date.now() - c.pending.at < 120000;
  });
  for (const m of cards) {
    const c = m.flags[ID].champion,
      ally = await fromUuid(c.ally).catch(() => null);
    if (ally && c.effect && ally.items.has(c.effect)) await ally.deleteEmbeddedDocuments("Item", [c.effect]);
    await m.update({ [`flags.${ID}.champion.pending`]: null, [`flags.${ID}.champion.used`]: message.id });
  }
}

/** The GM's Undo: the effect comes off; HP given back are taken again while the ally is as this left it. */
export async function undoChampion(message) {
  if (message?.flags?.[ID]?.champion?.state !== "on") return false;
  return undoOnce(message, "champion", async rec => {
    const ally = rec.ally ? await fromUuid(rec.ally).catch(() => null) : null;
    if (!ally) return false;
    if (rec.effect && ally.items.has(rec.effect)) await ally.deleteEmbeddedDocuments("Item", [rec.effect]);
    if (rec.back) {
      if (ally.system?.attributes?.hp?.value !== rec.back.to) {
        ui.notifications?.warn("The ally's HP changed since, so the HP given back weren't taken again: set them by hand.");
        return false;
      }
      const upd = { "system.attributes.hp.value": rec.back.from };
      if (rec.back.temp) upd["system.attributes.hp.temp"] = Math.max(0, (ally.system.attributes.hp.temp ?? 0) - rec.back.temp);
      await ally.update(upd);
    }
    return { [`flags.${ID}.champion.pending`]: null };
  });
}
undoFor("champion", undoChampion);

/** The card's line, and the GM's Undo. */
export function renderChampion(message, html) {
  const rec = message?.flags?.[ID]?.champion;
  if (!rec || !html?.querySelector) return;
  html.querySelector(".acm-champion")?.remove();
  if (!game.user.isGM && message.isContentVisible === false) return;
  const words = championWords(rec, { gm: game.user.isGM });
  if (!words) return;
  const box = document.createElement("div");
  box.className = "acm-champion";
  box.style.cssText =
    "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  const p = document.createElement("p");
  p.style.margin = "0";
  p.innerHTML = escHTML(words);
  box.append(p);
  if (game.user.isGM && rec.state === "on" && !rec.undone)
    box.append(
      button("Undo", () => askUndo(message, "champion"), { style: "margin:2px 0 4px;", what: "undo", data: { acmUndoChampion: 1 } })
    );
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
