/* Restoration (0.12.1, found in play 2026-12-05): a real cast of Restoration lowers the target's conditions by itself when there is only
   one thing it can do; otherwise the card offers the choices to the caster's players and the GM. A player's pick reaches the active GM's
   page as a short whispered card it answers and deletes. One restoration a day per creature; the GM has an Undo. */
import { ID } from "./effect.mjs";
import { isCastCard, ownedElsewhere } from "./buffs.mjs";
import { afflictionsOf, afflictionOf, lowerStage, restoreStage } from "./afflict.mjs";
import { restorationOptions, restoredToday, reliefWords } from "./relieflogic.mjs";

let later = job => job();
export const useReliefQueue = q => { later = q; };
const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
export const reliefOn = () => { try { return game.settings.get(ID, "relief"); } catch { return false; } };
const slugOf = m => (m?.flags?.pf2e?.origin?.rollOptions ?? []).find(o => o.startsWith("origin:item:slug:"))?.slice(17) ?? m?.item?.slug ?? null;

/** Is this a real cast of Restoration this module acts on? */
export const reliefCardKind = message => reliefOn() && isCastCard(message) && slugOf(message) === "restoration" && !ownedElsewhere(message) ? "restoration" : null;

/** The conditions a creature has that Restoration may lower: the highest value of each, from items no effect gives. */
function lowerable(actor) {
  const out = {};
  for (const c of actor?.itemTypes?.condition ?? []) {
    if (c.isLocked || c.flags?.pf2e?.grantedBy?.id || c.system?.references?.parent) continue;
    const v = Number(c.value ?? c.system?.value?.value ?? 0); if (v > (out[c.slug]?.value ?? 0)) out[c.slug] = { value: v, id: c.id };
  }
  return out;
}

/** The choices on this creature now, worked out on the GM's page (review 1: never read back from the card). */
const optionsFor = (actor, rank) => { const conds = lowerable(actor);
  return restorationOptions({ rank, conds: Object.fromEntries(Object.entries(conds).map(([k, v]) => [k, v.value])), toxins: toxinsOf(actor), doomed: conds.doomed?.value ?? 0 }); };
const rankOf = message => Number(message.flags?.pf2e?.origin?.castRank) || Number(message.item?.rank) || 2;

const toxinsOf = actor => afflictionsOf(actor).map(e => ({ e, a: afflictionOf(e) })).filter(x => (x.a.traits ?? []).includes("poison"))
  .map(x => ({ id: x.e.id, name: x.a.source, stage: x.a.stage, restored: !!x.a.restored }));

async function targetOf(message) {
  const tb = message.flags?.["pf2e-toolbelt"]?.targetHelper?.targets ?? [];
  const uuids = [...new Set([...(message.flags?.[ID]?.targets ?? []), ...tb])];
  return (await Promise.all(uuids.map(u => fromUuid(u).catch(() => null)))).filter(t => t?.actor);
}

/** Act on a Restoration cast card (active GM, queued). */
export async function handleRelief(message) {
  if (!isActiveGM() || message.flags?.[ID]?.relief) return null;
  const toks = await targetOf(message), rank = rankOf(message);
  const set = rec => message.update({ [`flags.${ID}.relief`]: rec }).then(() => rec);
  if (toks.length !== 1) return set({ name: message.actor?.name, state: "gm", why: toks.length ? "more than one creature targeted" : "no creature targeted" });
  const tok = toks[0], actor = tok.actor, base = { name: tok.name, token: tok.uuid, rank, hidden: !!tok.hidden };
  if (restoredToday(actor.getFlag(ID, "restoredAt"), game.time.worldTime)) return set({ ...base, state: "today" });
  const opts = optionsFor(actor, rank);
  if (!opts.length) return set({ ...base, state: "nothing" });
  await set({ ...base, state: "choose", options: opts.map(o => ({ key: o.key, label: o.label, toxin: o.toxin ? { stage: o.toxin.stage ?? null } : null })) });
  return opts.length === 1 ? pick(message, opts[0].key) : message.flags[ID].relief;
}

/** Do the chosen option (active GM). */
export async function pick(message, key) {
  const rec = message.flags?.[ID]?.relief; if (!isActiveGM() || rec?.state !== "choose") return null;
  const actor = (await fromUuid(rec.token).catch(() => null))?.actor; if (!actor) return null;
  if (restoredToday(actor.getFlag(ID, "restoredAt"), game.time.worldTime)) return message.update({ [`flags.${ID}.relief.state`]: "today" });
  const opt = optionsFor(actor, rankOf(message)).find(o => o.key === key); if (!opt) return null;
  const changes = [], conds = lowerable(actor);
  for (const r of opt.reduce) {
    const c = conds[r.slug]; if (!c) continue;
    const to = Math.max(0, c.value - r.by);
    if (to > 0) await game.pf2e.ConditionManager.updateConditionValue(c.id, actor, to); else await actor.deleteEmbeddedDocuments("Item", [c.id]);
    changes.push({ what: r.slug, slug: r.slug, from: c.value, to });
  }
  if (opt.toxin) {
    const e = actor.items.get(opt.toxin.id), done = e ? await lowerStage(actor, e, opt.toxin.by) : null;
    if (done) changes.push({ what: opt.toxin.name, toxin: opt.toxin.id, from: done.was.stage, to: done.to, was: done.was });
  }
  if (!changes.length) {   /* review 3: nothing changed (it was lowered meanwhile): no day used; the choices as they are now */
    const now = optionsFor(actor, rankOf(message));
    return message.update({ [`flags.${ID}.relief`]: now.length ? { ...rec, options: now.map(o => ({ key: o.key, label: o.label, toxin: o.toxin ? {} : null })) } : { ...rec, state: "nothing", options: null } });
  }
  const before = actor.getFlag(ID, "restoredAt") ?? null;
  await actor.setFlag(ID, "restoredAt", game.time.worldTime);
  return message.update({ [`flags.${ID}.relief`]: { ...rec, state: "done", picked: key, changes, before, options: null } });
}

/** The GM's Undo: each change put back if nothing has moved it since; the day's restoration given back. */
export async function undoRelief(message) {
  const rec = message?.flags?.[ID]?.relief; if (!game.user.isGM || rec?.state !== "done" || rec.undone) return false;
  const actor = (await fromUuid(rec.token).catch(() => null))?.actor; if (!actor) return false;   /* review 4: nothing marked undone that wasn't */
  await message.update({ [`flags.${ID}.relief.undone`]: true });
  for (const c of rec.changes ?? []) {
    if (c.toxin) { const e = actor.items.get(c.toxin); if (e && afflictionOf(e)?.stage === c.to) await restoreStage(actor, e, c.was); continue; }
    const now = lowerable(actor)[c.slug];
    if (c.to === 0 && !now) await actor.increaseCondition(c.slug, { value: c.from });
    else if (now && now.value === c.to) await game.pf2e.ConditionManager.updateConditionValue(now.id, actor, c.from);
  }
  if (rec.before == null) await actor.unsetFlag(ID, "restoredAt"); else await actor.setFlag(ID, "restoredAt", rec.before);
  return true;
}

/** Who may pick: a GM, or an owner of the caster. */
const mayPick = (message, user) => !!user?.isGM || !!message.actor?.testUserPermission?.(user, "OWNER");

/** A pick from this page: done here on the active GM's page, else sent to it as a whispered card. */
async function ask(message, key) {
  if (isActiveGM()) return later(() => pick(message, key));
  return ChatMessage.create({ content: "<p>Restoration: a choice for the GM's page.</p>", whisper: game.users.filter(u => u.isGM).map(u => u.id),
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
  b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); b.disabled = true; Promise.resolve(fn()).catch(e => { console.error(`${ID} | restoration`, e); b.disabled = false; }); });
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
    box.append(button(o.toxin && !game.user.isGM ? "Lessen the poison" : o.label, () => ask(message, o.key)));   /* review 2: a poison's name is the GM's */
  if (rec.state === "done" && !rec.undone && game.user.isGM) box.append(button("Undo", () => later(() => undoRelief(message))));
  const content = html.querySelector(".message-content");
  if (content) content.after(box); else html.append(box);
}
