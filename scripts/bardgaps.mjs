/* Bard Helper's gaps (0.12.1): when PF2e Bard Helper's composition card posts, put its effect on the allies in reach that it left out
   only for sharing no language with the bard (see bardgaplogic.mjs). Runs on the active GM's page. Bard Helper's later changes to its
   effect (a hero point's or Martial Performance's longer duration, the clean-up when the encounter ends) are copied onto ours. */
import { ID, immuneTo } from "./effect.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { feetBetween, spaceOf } from "./logic.mjs";
import { BH, BH_FLAG, optionValues, bhUnderstands, wronglyLeftOut, bhRange, songSide, gapWords } from "./bardgaplogic.mjs";

let later = job => job();
export const useBardQueue = q => { later = q; };

const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
const sourceOf = e => e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? null;
const stamped = e => !!e?.flags?.[BH_FLAG]?.stamped && !e?.flags?.[ID]?.bardGap;
const isDead = actor => !!actor?.isDead || (actor?.hitPoints?.value === 0 && actor?.hasCondition?.("dead"));

/** Bard Helper's composition list (its own data file), or [] when it can't be read. */
let compositions = null;
async function bhCompositions() {
  if (compositions) return compositions;
  try { compositions = (await import(foundry.utils.getRoute(`modules/${BH}/scripts/data/supporteditems.mjs`))).supportedCompositions ?? []; }
  catch (e) { console.warn(`${ID} | Bard Helper's compositions`, e); compositions = []; }
  return compositions;
}

/** Is this Bard Helper's composition card (its spell card: no cast-a-spell option)? Answers the composition's slug, or null. */
export function bardCardKind(message) {
  if (!game.modules.get(BH)?.active || !game.settings.get(ID, "buffs")) return null;
  const o = message?.flags?.pf2e?.origin; if (o?.type !== "spell") return null;
  const ro = o.rollOptions ?? [];
  if (ro.includes("origin:action:slug:cast-a-spell") || !ro.includes("composition") && !ro.includes("origin:item:trait:composition")) return null;
  return optionValues(ro, "origin:item:slug:")[0] ?? null;
}

const pause = ms => new Promise(r => setTimeout(r, ms));

/** Bard Helper's effects from this card: on the scene's creatures, from this composition's effect, by this bard, made since the card's
    cast began. */
function songEffects(scene, comp, bard, since) {
  const uuids = new Set([comp.defaultEffectUuid, comp.fortissimoEffectUuid].filter(Boolean)), out = [];
  for (const t of scene.tokens) for (const e of t.actor?.items ?? [])
    if (stamped(e) && uuids.has(sourceOf(e)) && e.system?.context?.origin?.actor === bard.uuid && (e._stats?.createdTime ?? 0) >= since) out.push({ token: t, effect: e });
  return out;
}

/** Is the straight line between two tokens free of walls of this kind (sight, sound)? Only on a page that has the scene drawn. */
function clear(scene, a, b, type) {
  if (canvas?.scene?.id !== scene.id || !a.object || !b.object) return true;
  try { return !CONFIG.Canvas.polygonBackends[type].testCollision(a.object.center, b.object.center, { type, mode: "any" }); } catch { return true; }
}

/** Act on Bard Helper's composition card. */
export async function handleBardCard(message, slug) {
  if (!isActiveGM() || ownedElsewhere(message) || message.flags?.[ID]?.bardGap) return null;
  const comp = (await bhCompositions()).find(c => c.slug === slug); if (!comp || comp.targetMode !== "emanation") return null;   /* a single target is the player's pick */
  const bard = message.actor, token = message.token; if (!bard || !token?.parent) return null;
  const scene = token.parent, spell = bard.itemTypes?.spell?.find(s => s.slug === slug); if (!spell) return null;
  const cardTraits = optionValues(message.flags.pf2e.origin.rollOptions, "origin:item:trait:"), spellTraits = spell.system?.traits?.value ?? [];
  if (!wronglyLeftOut({ spellTraits, cardTraits, understood: false })) return null;   /* nobody can have been left out for language */
  /* Bard Helper makes its effects around the card: look a moment later, and once more if none are there yet */
  const since = (message.timestamp ?? Date.now()) - 30000;
  let got = songEffects(scene, comp, bard, since);
  for (let i = 0; !got.length && i < 3; i++) { await pause(1000); got = songEffects(scene, comp, bard, since); }
  if (!got.length) return null;
  const has = new Set(got.map(g => g.token.actor.uuid)), src = got.find(g => g.token.actor !== bard) ?? got[0];
  const t0 = src.effect._stats?.createdTime ?? 0;
  const riders = (src.token.actor.items ?? []).filter(e => e !== src.effect && stamped(e) && Math.abs((e._stats?.createdTime ?? 0) - t0) < 3000);
  const side = songSide(comp.targetAlliance, bard.alliance), grid = scene.grid?.size ?? 100, feet = scene.grid?.distance ?? 5;
  const range = bhRange(spell), here = spaceOf(token, grid), langs = bard.system?.details?.languages?.value ?? [];
  const rows = [];
  for (const t of scene.tokens) {
    const a = t.actor;
    if (!a || has.has(a.uuid) || t.hidden || !a.isOfType?.("creature") || a.alliance !== side || isDead(a)) continue;
    if (!wronglyLeftOut({ spellTraits, cardTraits, understood: bhUnderstands(langs, a.system?.details?.languages?.value) })) continue;
    if (feetBetween(here, spaceOf(t, grid), feet) > range) continue;
    if (cardTraits.includes("visual") && !clear(scene, token, t, "sight")) continue;
    if (cardTraits.includes("auditory") && !clear(scene, token, t, "sound")) continue;
    has.add(a.uuid);
    const row = { name: t.name, hidden: !!t.hidden, token: t.uuid, actor: a.uuid, from: src.effect.uuid, effects: [] };
    const im = immuneTo(a, spell); let theirs = false; try { theirs = !!a.isImmuneTo?.(src.effect); } catch { /* no answer: not immune */ }
    if (im || theirs) { rows.push({ ...row, state: "immune", immune: im ?? "the effect" }); continue; }
    try {
      const docs = [src.effect, ...riders].map(e => { const d = e.toObject(); delete d._id; foundry.utils.setProperty(d, `flags.${ID}.bardGap`, { from: e.uuid, card: message.id }); return d; });
      const made = await a.createEmbeddedDocuments("Item", docs);
      /* PF2e starts a new effect's clock when it is made: give ours Bard Helper's start, so both end together (as restoreCopies) */
      const fix = (made ?? []).map((m, i) => docs[i]?.system?.start ? { _id: m.id, "system.start": docs[i].system.start } : null).filter(Boolean);
      if (fix.length) await a.updateEmbeddedDocuments("Item", fix);
      rows.push({ ...row, state: made?.length ? "on" : "error", effects: (made ?? []).map(m => m.id) });
    } catch (e) { console.error(`${ID} | Bard Helper gap`, e); rows.push({ ...row, state: "error" }); }
  }
  if (!rows.length) return null;
  await message.update({ [`flags.${ID}.bardGap`]: { effect: src.effect.name, rows, undone: false } });
  return message.flags[ID].bardGap;
}

/** Our copies of a Bard Helper effect, by the cards that made them. */
function copiesOf(uuid) {
  const out = [];
  for (const m of game.messages.contents.slice(-200)) for (const r of m.flags?.[ID]?.bardGap?.rows ?? []) {
    if (r.state !== "on" || m.flags[ID].bardGap.undone) continue;
    const doc = fromUuidSync(r.token) ?? fromUuidSync(r.actor), actor = doc?.actor ?? doc;
    for (const id of r.effects ?? []) { const e = actor?.items?.get(id); if (e?.flags?.[ID]?.bardGap?.from === uuid) out.push(e); }
  }
  return out;
}

/** Bard Helper changed or removed its effect: do the same to our copies. */
export function bardGapHooks() {
  Hooks.on("updateItem", (item, changes) => {
    if (!isActiveGM() || !stamped(item) || !foundry.utils.hasProperty(changes, "system.duration")) return;
    later(async () => { for (const c of copiesOf(item.uuid)) await c.update({ "system.duration": item.system.duration }).catch(e => console.warn(`${ID} | Bard Helper gap`, e)); });
  });
  Hooks.on("deleteItem", item => {
    if (!isActiveGM() || !stamped(item)) return;
    later(async () => { for (const c of copiesOf(item.uuid)) await c.delete().catch(() => null); });
  });
}

/** The GM's Undo: take our copies off. */
export async function undoBardGap(message) {
  const g = message?.flags?.[ID]?.bardGap; if (!game.user.isGM || !g || g.undone) return false;
  await message.update({ [`flags.${ID}.bardGap.undone`]: true });
  for (const r of g.rows ?? []) {
    const doc = await fromUuid(r.token ?? r.actor).catch(() => null), actor = doc?.actor ?? doc;
    const ids = (r.effects ?? []).filter(id => actor?.items?.get(id)); if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  }
  return true;
}

/** The card's line: for everyone; the Undo for a GM only. */
export function renderBardGap(message, html) {
  const g = message?.flags?.[ID]?.bardGap; if (!g || !html?.querySelector) return;
  html.querySelector(".acm-bardgap")?.remove();
  const words = gapWords(g.effect, g.rows ?? [], { gm: game.user.isGM, undone: g.undone }); if (!words.length) return;
  const box = document.createElement("div"); box.className = "acm-bardgap";
  box.style.cssText = "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  const p = document.createElement("p"); p.style.margin = "0"; p.textContent = words.join(" "); box.append(p);
  if (game.user.isGM && !g.undone && (g.rows ?? []).some(r => r.effects?.length)) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = "Undo";
    b.style.cssText = "margin-top:4px;width:auto;line-height:20px;padding:0 10px;";
    b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); b.disabled = true; undoBardGap(message).catch(e => { console.error(`${ID} | undo`, e); b.disabled = false; }); });
    box.append(b);
  }
  const content = html.querySelector(".message-content");
  if (content) content.after(box); else html.append(box);
}
