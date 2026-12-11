/* Spells that lower or clear conditions (0.12.1: Restoration, Cleanse Affliction, Restorative Moment, Stabilize, Veil of Confidence,
   Halcyon Mists, Soothing Mist): a real cast does it by itself when there is only one thing it can do; otherwise the card offers the
   choices to the caster's players and the GM. A player's pick reaches the active GM's page as a short whispered card it answers and
   deletes. Once-a-day spells are kept per creature; the GM has an Undo. */
import { ID } from "./effect.mjs";
import { isCastCard, ownedElsewhere } from "./buffs.mjs";
import { afflictionsOf, afflictionOf, lowerStage, restoreStage } from "./afflict.mjs";
import { secondsOf } from "./afflictlogic.mjs";
import { stabilized } from "./dying.mjs";
import { RELIEF, reliefOptions, restoredToday, reliefWords } from "./relieflogic.mjs";
import { lowerCondition, restoreLowered } from "./sources.mjs";
import { asRaw } from "./lowering.mjs";

let later = job => job();
export const useReliefQueue = q => { later = q; };
const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
export const reliefOn = () => { try { return game.settings.get(ID, "relief"); } catch { return false; } };
const slugOf = m => (m?.flags?.pf2e?.origin?.rollOptions ?? []).find(o => o.startsWith("origin:item:slug:"))?.slice(17) ?? m?.item?.slug ?? null;

/** Is this a real cast of one of these spells this module acts on? Answers its slug. */
export const reliefCardKind = message => { if (!reliefOn() || !isCastCard(message)) return null; const s = slugOf(message);
  return RELIEF[s] && !ownedElsewhere(message) ? s : null; };

/** The conditions a creature has that Restoration may lower: the highest value of each. 0.13.0 (cm-9): every copy counts, the
    module's own timed ones and an affliction's too (Rules 2456); a condition another condition gives (dying's unconscious) doesn't. */
function lowerable(actor) {
  const out = {};
  for (const c of actor?.itemTypes?.condition ?? []) {
    if (c.system?.references?.parent) continue;
    if (c.flags?.pf2e?.grantedBy?.id && c.isLocked && !actor.items.get(c.flags.pf2e.grantedBy.id)?.flags?.[ID]?.timed) continue;   /* an effect's grant: the GM's */
    const v = Number(c.value ?? c.system?.value?.value ?? 0); if (v > (out[c.slug]?.value ?? 0)) out[c.slug] = { value: v, id: c.id };
  }
  return out;
}

/** The choices on this creature now, worked out on the GM's page (review 1: never read back from the card). */
const optionsFor = (actor, rank, slug) => { const conds = lowerable(actor);
  return reliefOptions(slug, { rank, conds: Object.fromEntries(Object.entries(conds).map(([k, v]) => [k, v.value])), toxins: toxinsOf(actor), afflictions: affsOf(actor),
    persistent: (actor?.itemTypes?.condition ?? []).filter(c => c.slug === "persistent-damage" && !c.isLocked && !c.flags?.pf2e?.grantedBy?.id)
      .map(c => ({ id: c.id, type: c.system?.persistent?.damageType ?? "", formula: c.system?.persistent?.formula ?? "" })) }); };
const rankOf = message => Number(message.flags?.pf2e?.origin?.castRank) || Number(message.item?.rank) || 2;

const affsOf = actor => afflictionsOf(actor).map(e => ({ e, a: afflictionOf(e) }))
  .map(x => ({ id: x.e.id, name: x.a.source, stage: x.a.stage, restored: !!x.a.restored, cleansed: !!x.a.cleansed, poison: (x.a.traits ?? []).includes("poison"), shortStage: x.a.stages?.find(s => s.n === x.a.stage)?.duration }));
const toxinsOf = actor => affsOf(actor).filter(a => a.poison);

async function targetOf(message) {
  const tb = message.flags?.["pf2e-toolbelt"]?.targetHelper?.targets ?? [];
  const uuids = [...new Set([...(message.flags?.[ID]?.targets ?? []), ...tb])];
  return (await Promise.all(uuids.map(u => fromUuid(u).catch(() => null)))).filter(t => t?.actor);
}

/** A creature's afflictions whose stage lasts a day or less (Restorative Moment's extra saves). */
const short = actor => affsOf(actor).filter(a => { const n = secondsOf(a.shortStage); return n == null || n <= 86400; });

/** Act on a cast card of one of these spells (active GM, queued). */
export async function handleRelief(message, slug = reliefCardKind(message)) {
  if (!isActiveGM() || !slug || message.flags?.[ID]?.relief) return null;
  const def = RELIEF[slug], rank = rankOf(message), spell = message.item?.name ?? slug;
  const set = rec => message.update({ [`flags.${ID}.relief`]: rec }).then(() => rec);
  const self = message.token ?? message.actor?.getActiveTokens?.(false, true)?.[0] ?? null;
  const toks = def.self ? (self ? [self] : []) : await targetOf(message);
  if (toks.length !== 1) return set({ spell, slug, name: message.actor?.name, state: "gm", why: toks.length ? "more than one creature targeted" : def.self ? "the caster has no token on a scene" : "no creature targeted" });
  /* 0.12.1 live test: a target the spell's targeting flat check failed against gets nothing (the flat check's line says so); nothing is
     written, so the GM's Void of that check runs this again */
  if (!def.self && (message.flags?.[ID]?.flat?.blocked ?? []).includes(toks[0].uuid)) return null;
  const tok = toks[0], actor = tok.actor, base = { spell, slug, name: tok.name, token: tok.uuid, rank, hidden: !!tok.hidden };
  if (def.living && (actor.traits?.has?.("undead") || (actor.modeOfBeing && actor.modeOfBeing !== "living"))) return set({ ...base, state: "gm", why: "the target isn't a living creature" });
  if (def.daily && restoredToday(actor.getFlag(ID, def.daily), game.time.worldTime)) return set({ ...base, state: "today" });
  /* Restorative Moment also lets the creature save at once against each affliction with a stage of a day or less: the GM's to call */
  const note = slug === "restorative-moment" && short(actor).length ? `It may also roll a save now against: ${short(actor).map(a => a.name).join(", ")}.` : null;
  const opts = optionsFor(actor, rank, slug);
  if (!opts.length) {   /* review: Restorative Moment's day of immunity starts with the cast, whatever it lowered */
    if (slug === "restorative-moment") await actor.setFlag(ID, def.daily, game.time.worldTime);
    return set({ ...base, state: "nothing", note });
  }
  await set({ ...base, state: "choose", note, options: opts.map(o => ({ key: o.key, label: o.label, toxin: o.toxin ? {} : null })) });
  return opts.length === 1 ? pick(message, opts[0].key) : message.flags[ID].relief;
}

/** Do the chosen option (active GM). */
export async function pick(message, key) {
  const rec = message.flags?.[ID]?.relief; if (!isActiveGM() || rec?.state !== "choose") return null;
  const slug = rec.slug ?? "restoration", def = RELIEF[slug] ?? {};
  const actor = (await fromUuid(rec.token).catch(() => null))?.actor; if (!actor) return null;
  if (def.daily && restoredToday(actor.getFlag(ID, def.daily), game.time.worldTime)) return message.update({ [`flags.${ID}.relief.state`]: "today" });
  const opt = optionsFor(actor, rankOf(message), slug).find(o => o.key === key); if (!opt) return null;
  const changes = [], conds = lowerable(actor);
  for (const r of opt.reduce) {
    const c = conds[r.slug]; if (!c) continue;
    /* 0.13.0 (cm-9): through the source record: every copy, its floors and locks; a spell is magic (it opens "except by magic") */
    const low = await lowerCondition(actor, r.slug, r.by, { magic: true });
    if (low.blocked === "none") continue;   /* review B4: gone meanwhile */
    if (low.blocked) { changes.push({ what: r.slug, slug: r.slug, from: low.from, to: low.from, held: low.blocked, why: low.why ?? null }); continue; }
    changes.push({ what: r.slug, slug: r.slug, from: low.from, to: low.to, lowered: low.changes });
  }
  if (opt.toxin) {
    const e = actor.items.get(opt.toxin.id), done = e ? await lowerStage(actor, e, opt.toxin.by, opt.toxin.mark ?? "restored") : null;
    if (done) changes.push({ what: opt.toxin.name, toxin: opt.toxin.id, from: done.was.stage, to: done.to, was: done.was });
  }
  if (opt.stabilize) {   /* the dying feature does it, with its own card and Undo */
    const from = lowerable(actor).dying?.value ?? 0, card = await stabilized(actor);
    if (card) changes.push({ what: "dying", stabilized: true, from, to: 0, card: card.id });
  }
  if (opt.end) {
    const e = actor.items.get(opt.end.id);
    if (e) { const kept = e.toObject(); await actor.deleteEmbeddedDocuments("Item", [e.id]); changes.push({ what: opt.end.what, ended: true, kept }); }
  }
  if (changes.length && changes.every(c => c.held)) return message.update({ [`flags.${ID}.relief`]: { ...rec, state: "done", picked: key, changes, before: null, options: null, heldOnly: true } });   /* 0.13.0: a floor or lock held it: said, no day used */
  if (!changes.some(c => !c.held)) {   /* review 3: nothing changed (it was lowered meanwhile): no day used; the choices as they are now */
    const now = optionsFor(actor, rankOf(message), slug);
    return message.update({ [`flags.${ID}.relief`]: now.length ? { ...rec, options: now.map(o => ({ key: o.key, label: o.label, toxin: o.toxin ? {} : null })) } : { ...rec, state: "nothing", options: null } });
  }
  const before = def.daily ? actor.getFlag(ID, def.daily) ?? null : null;
  if (def.daily) await actor.setFlag(ID, def.daily, game.time.worldTime);
  return message.update({ [`flags.${ID}.relief`]: { ...rec, state: "done", picked: key, changes, before, options: null } });
}

/** The GM's Undo: each change put back if nothing has moved it since; the day's restoration given back. */
export async function undoRelief(message) {
  const rec = message?.flags?.[ID]?.relief; if (!game.user.isGM || rec?.state !== "done" || rec.undone) return false;
  const actor = (await fromUuid(rec.token).catch(() => null))?.actor; if (!actor) return false;   /* review 4: nothing marked undone that wasn't */
  await message.update({ [`flags.${ID}.relief.undone`]: true });
  for (const c of rec.changes ?? []) {
    if (c.stabilized) continue;
    if (c.ended) { if (c.kept) await actor.createEmbeddedDocuments("Item", [c.kept], { keepId: !actor.items.get(c.kept._id) }); continue; }
    if (c.toxin) { const e = actor.items.get(c.toxin); if (e && afflictionOf(e)?.stage === c.to) await restoreStage(actor, e, c.was); continue; }
    if (c.held) continue;
    if (c.lowered) { await asRaw(actor, () => restoreLowered(actor, c.lowered)); continue; }   /* 0.13.0 */
    const now = lowerable(actor)[c.slug];
    if (c.to === 0 && !now) await actor.increaseCondition(c.slug, { value: c.from });
    else if (now && now.value === c.to) await game.pf2e.ConditionManager.updateConditionValue(now.id, actor, c.from);
  }
  const daily = RELIEF[rec.slug ?? "restoration"]?.daily;
  if (daily) { if (rec.before == null) await actor.unsetFlag(ID, daily); else await actor.setFlag(ID, daily, rec.before); }
  return true;
}

/** Who may pick: a GM, or an owner of the caster. */
const mayPick = (message, user) => !!user?.isGM || !!message.actor?.testUserPermission?.(user, "OWNER");

/** A pick from this page: done here on the active GM's page, else sent to it as a whispered card. */
async function ask(message, key) {
  if (isActiveGM()) return later(() => pick(message, key));
  return ChatMessage.implementation.create({ content: "<p>A spell's choice, for the GM's page.</p>", whisper: game.users.filter(u => u.isGM).map(u => u.id),
    flags: { [ID]: { reliefPick: { card: message.id, key } } } });
}

export function reliefHooks() {
  /* review 7: a pick sent while no GM was on is answered when one comes */
  Hooks.once("ready", () => { if (!isActiveGM()) return;
    for (const m of game.messages.contents.slice(-50)) { const p = m.flags?.[ID]?.reliefPick; if (!p) continue;
      const card = game.messages.get(p.card), user = m.author;
      later(async () => { if (card && mayPick(card, user)) await pick(card, p.key); await m.delete().catch(() => null); }); } });
  Hooks.on("createChatMessage", (m, _o, userId) => {
    const p = m.flags?.[ID]?.reliefPick; if (!p || !isActiveGM()) return;
    const card = game.messages.get(p.card), user = game.users.get(userId);
    later(async () => { if (card && mayPick(card, user)) await pick(card, p.key); await m.delete().catch(() => null); });
  });
}

const button = (label, fn) => {
  const b = document.createElement("button"); b.type = "button"; b.textContent = label;
  b.style.cssText = "margin:4px 4px 0 0;width:auto;line-height:20px;padding:0 10px;";
  b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); b.disabled = true; Promise.resolve(fn()).catch(e => { console.error(`${ID} | relief`, e); b.disabled = false; }); });
  return b;
};

/** The card's line and buttons: the choices for the caster's players and the GM; the Undo for the GM. */
export function renderRelief(message, html) {
  if (message?.flags?.[ID]?.reliefPick && html?.style) { html.style.display = "none"; return; }
  const rec = message?.flags?.[ID]?.relief; if (!rec || !html?.querySelector) return;
  html.querySelector(".acm-relief")?.remove();
  const words = rec.hidden && !game.user.isGM ? [] : reliefWords(rec, { gm: game.user.isGM }); if (!words.length) return;
  const box = document.createElement("div"); box.className = "acm-relief";
  box.style.cssText = "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  const p = document.createElement("p"); p.style.margin = "0"; p.textContent = words.join(" "); box.append(p);
  if (rec.state === "choose" && mayPick(message, game.user)) for (const o of rec.options ?? [])
    box.append(button(o.toxin && !game.user.isGM ? "Lessen the affliction" : o.label, () => ask(message, o.key)));   /* review 2: an affliction's name is the GM's */
  if (rec.state === "done" && !rec.undone && game.user.isGM && (rec.changes ?? []).some(c => !c.stabilized && !c.held)) box.append(button("Undo", () => later(() => undoRelief(message))));
  const content = html.querySelector(".message-content");
  if (content) content.after(box); else html.append(box);
}
