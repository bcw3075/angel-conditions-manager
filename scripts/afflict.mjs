/* Afflictions (0.6.0): a poison or disease from a failed save goes on as an effect that keeps its stages; the conditions of each
   stage go on with it and its damage is applied; when a stage's time is up (the clock, or the creature's own turns in an encounter)
   the creature saves again and the stage goes up or down. A creature a player owns gets a Save button; any other is rolled on the
   active GM's page. All automatic work on the active GM's page. (PF2e 8.7.0's own affliction item throws in a release build.) */
import { ID } from "./effect.mjs";
import { parseAffliction, isAfflictionItem, initialStage, exposeAgain, stageAfterSave, afflictWords, nextDue, secondsOf, stageWords } from "./afflictlogic.mjs";

let queued = job => job();
export const useAfflictQueue = later => { queued = later; };

const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
export const afflictOn = () => { try { return game.settings.get(ID, "afflictions"); } catch { return false; } };
const tokenOf = actor => actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
const now = () => game.time.worldTime;
const Forced = v => new foundry.data.operators.ForcedReplacement(v);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const slugOf = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The affliction kept on an effect, or null. */
export const afflictionOf = item => item?.type === "effect" ? item.flags?.[ID]?.affliction ?? null : null;
/** A creature's affliction effects. */
export const afflictionsOf = actor => (actor?.itemTypes?.effect ?? []).filter(e => afflictionOf(e));
/** The affliction effect that gave a condition (0.6.0), or null. */
export function afflictedBy(item) {
  const id = item?.flags?.[ID]?.afflicted; if (!id) return null;
  const e = item.actor?.items?.get(id); return afflictionOf(e) ? e : null;
}
/** Is the creature in the running encounter? Then rounds count on its own turns. */
const fighting = actor => { const c = actor?.combatant; return !!(c && c.parent?.started); };
const maxStage = aff => Math.max(...aff.stages.map(s => s.n));

/** Whom an affliction's cards go to: a creature a player owns, the GMs and its owners; any other, the GMs only. */
function recipients(actor) {
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  if (!actor?.hasPlayerOwner) return gms;
  return [...new Set([...gms, ...game.users.filter(u => !u.isGM && actor.testUserPermission?.(u, "OWNER")).map(u => u.id)])];
}

/** The module's card about an affliction. kind: start, onset, again, save, due, max, cured. extra: { kept, seq, ... }. */
async function postCard(actor, effect, kind, r, extra = {}) {
  const token = tokenOf(actor), name = token?.name ?? actor.name;
  const words = afflictWords({ ...r, name, kind });
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ token: token?.document ?? token, actor }),
    content: `<p>${esc(words)}</p>`, whisper: recipients(actor),
    flags: { [ID]: { handled: true, afflictCard: { kind, actor: actor.uuid, effect: effect?.id ?? null, words, at: Date.now(), undone: false, ...extra } } },
  });
}

/** The effect's name: the affliction, with its stage. */
const effectName = aff => `${aff.source} (${aff.stage ? `stage ${aff.stage}` : "onset"})`;

/** Put a stage's conditions on (the last stage's ones go first), with the effect as their giver. */
async function stageConditions(actor, effect, aff) {
  const old = actor.items.filter(i => i.type === "condition" && i.flags?.[ID]?.afflicted === effect.id).map(i => i.id);
  if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
  const s = aff.stages.find(x => x.n === aff.stage); if (!s) return [];
  const make = [];
  for (const c of s.conditions) {
    const cond = game.pf2e.ConditionManager.getCondition(c.slug); if (!cond) continue;
    cond.updateSource({ "flags.pf2e.grantedBy.id": effect.id, [`flags.${ID}.afflicted`]: effect.id });
    if (cond.system?.value?.isValued && Number(c.value) > 1) cond.updateSource({ "system.value.value": Number(c.value) });
    make.push(cond.toObject());
  }
  return make.length ? actor.createEmbeddedDocuments("Item", make) : [];
}

/** A stage's damage, applied (PF2e's damage-taken card has its own Undo); persistent damage goes on as its condition. Answers words. */
async function stageDamage(actor, aff) {
  const s = aff.stages.find(x => x.n === aff.stage); if (!s?.damage?.length) return "";
  const plain = s.damage.filter(d => !d.persistent), out = [];
  if (plain.length) {
    const DamageRoll = CONFIG.Dice.rolls.find(r => r.name === "DamageRoll");
    const f = plain.length > 1 ? `{${plain.map(d => `${d.formula}[${d.type}]`).join(",")}}` : `${plain[0].formula}[${plain[0].type}]`;
    const roll = await new DamageRoll(f).evaluate();
    const token = tokenOf(actor), doc = token?.document ?? token;
    if (doc) {
      await actor.applyDamage({ damage: roll, token: doc, rollOptions: new Set([...aff.traits.map(t => `item:trait:${t}`), ...aff.traits]), breakdown: [`${aff.source}, stage ${aff.stage}: ${roll.formula}`] });
      out.push(`${roll.total} ${plain.map(d => d.type).join(" and ")} damage (${roll.formula}) applied`);
    } else out.push(`${roll.total} ${plain.map(d => d.type).join(" and ")} damage (${roll.formula}) to apply by hand (no token on this scene)`);
  }
  for (const d of s.damage.filter(x => x.persistent)) {
    const c = game.pf2e.ConditionManager.getCondition("persistent-damage"); if (!c) continue;
    c.updateSource({ system: { persistent: { formula: d.formula, damageType: d.type, dc: 15 } } });
    await actor.createEmbeddedDocuments("Item", [c.toObject()]); out.push(`persistent ${d.formula} ${d.type}`);
  }
  return out.join("; ");
}

/** Write the affliction on its effect whole (a merge would keep keys of an older stage). */
const writeAff = (effect, aff) => effect.update({ name: effectName(aff), [`flags.${ID}.affliction`]: Forced(aff) });

/** Move an affliction to a stage at a time: its length (dice rolled), the next save, the conditions, and its damage when asked. */
async function enterStage(actor, effect, aff, stage, { at = now(), damage = true, passes = 0 } = {}) {
  aff = foundry.utils.deepClone(aff);
  aff.stage = stage; aff.passes = passes; aff.seq = (aff.seq ?? 0) + 1; aff.asked = null; aff.stageAt = at;
  const s = aff.stages.find(x => x.n === stage);
  if (s) {
    delete s.rolled;
    if (s.duration && !Number.isFinite(Number(s.duration.value))) {
      const r = await new Roll(String(s.duration.value)).evaluate(); s.rolled = { value: r.total, unit: s.duration.unit };
    }
  }
  if (aff.stagesFrom == null) { aff.stagesFrom = at; aff.endsAt = aff.maxSeconds != null ? at + aff.maxSeconds : null; }
  aff.nextAt = nextDue(aff, at);
  const len = s?.rolled ?? s?.duration;
  aff.turns = len?.unit === "rounds" && fighting(actor) ? { left: Number(len.value), armed: false } : null;
  await writeAff(effect, aff);
  await stageConditions(actor, effect, aff);
  const hurt = damage ? await stageDamage(actor, aff) : "";
  return { aff, hurt };
}

/** The exposures already acted on, by the save's key (a reload reading a card's rows again changes nothing). */
const exposures = actor => actor?.flags?.[ID]?.exposures ?? [];
async function keepExposure(actor, rec) {
  const list = [...exposures(actor).filter(x => x.key !== rec.key), rec].slice(-20);
  await actor.update({ [`flags.${ID}.exposures`]: Forced(list) });
}

/** A failed save against a poison or disease (or the GM's drop): the affliction goes on, at stage 1 (2 on a critical failure) or
    in its onset; a poison already in its stages goes up instead; a disease or curse already there changes nothing. Answers
    { state, effect }. item: the poison, disease or ability; opts: { degree, dc, stat, key, by }. */
export async function afflict(actor, item, { degree = 1, dc = null, stat = null, key = null, by = null } = {}) {
  if (!actor || !item) return { state: "none" };
  const traits = item.system?.traits?.value ?? [];
  const parsed = parseAffliction(item.system?.description?.value, { traits });
  if (!isAfflictionItem(traits, parsed)) return { state: "none" };
  if (key) {
    const had = exposures(actor).find(x => x.key === key);
    if (had && had.degree === degree) return { state: "seen" };
    if (had) {   /* a hero point's reroll of the first save: its result replaces the first one's */
      const e = had.effect ? actor.items.get(had.effect) : null;
      await keepExposure(actor, { ...had, degree, at: Date.now() });
      if (e && degree >= 2) { const kept = e.toObject(); await endAffliction(actor, e); await postCard(actor, null, "cured", { source: afflictionOf(kept)?.source ?? item.name }, { kept }); return { state: "rerolled" }; }
      if (e && degree < 2) { const aff = afflictionOf(e), to = initialStage(degree, maxStage(aff)); if (aff.stage && to !== aff.stage) await enterStage(actor, e, aff, to, { damage: false }); return { state: "rerolled", effect: e }; }
      if (!e && degree >= 2) return { state: "saved" };
    }
  }
  const poison = traits.includes("poison");
  const same = afflictionsOf(actor).find(e => { const a = afflictionOf(e); return a.origin === item.uuid || a.source === item.name; });
  if (same) {
    const a = afflictionOf(same), to = exposeAgain(a.stage, degree, { maxStage: maxStage(a), poison });
    if (key) await keepExposure(actor, { key, degree, effect: same.id, at: Date.now() });
    if (to === a.stage) return { state: "already", effect: same };
    const kept = same.toObject();
    const { aff, hurt } = await enterStage(actor, same, a, to, { damage: true });
    await postCard(actor, same, "again", { source: aff.source, from: a.stage, to, aff, hurt }, { kept, hurt });
    return { state: "again", effect: same };
  }
  const first = initialStage(degree, maxStage(parsed));
  if (key) await keepExposure(actor, { key, degree, effect: null, at: Date.now() });
  if (!first) return { state: "saved" };
  const save = { dc: Number(dc) > 0 ? Number(dc) : parsed.save?.dc ?? null, stat: stat || parsed.save?.stat || "fortitude" };
  if (!save.dc) return { state: "nodc" };
  const aff = { source: item.name, origin: item.uuid, by: by ?? item.actor?.uuid ?? null, traits: traits.filter(t => ["poison", "disease", "curse", "virulent", "inhaled", "ingested", "injury", "contact"].includes(t)),
    dc: save.dc, stat: save.stat, virulent: parsed.virulent, noReduce: parsed.noReduce, stages: parsed.stages, onset: parsed.onset, onsetSeconds: secondsOf(parsed.onset),
    max: parsed.max, maxSeconds: secondsOf(parsed.max), stage: 0, onsetStage: first, startedAt: now(), stagesFrom: null, endsAt: null, stageAt: now(), nextAt: null,
    turns: null, passes: 0, seq: 0, asked: null, hidden: !actor.hasPlayerOwner };
  if (aff.onsetSeconds) {
    aff.nextAt = now() + aff.onsetSeconds;
    if (aff.onset.unit === "rounds" && fighting(actor)) aff.turns = { left: Number(aff.onset.value), armed: false };
  }
  const [effect] = await actor.createEmbeddedDocuments("Item", [{
    type: "effect", name: effectName(aff), img: item.img,
    system: { duration: { value: -1, unit: "unlimited", expiry: null, sustained: false }, tokenIcon: { show: true }, rules: [], level: { value: Number(item.level ?? item.system?.level?.value) || 0 },
      description: { value: item.system?.description?.value ?? "" },
      context: { origin: { actor: aff.by, token: null, item: item.uuid, spellcasting: null, rollOptions: [] }, target: null, roll: null } },
    flags: { [ID]: { affliction: aff } },
  }]);
  if (!effect) return { state: "error" };
  if (key) await keepExposure(actor, { key, degree, effect: effect.id, at: Date.now() });
  const words = { source: aff.source, to: 0, aff, onsetStage: first };
  let hurt = "";
  if (!aff.onsetSeconds) {
    const done = await enterStage(actor, effect, aff, first, { damage: true });
    words.aff = done.aff; words.to = first; hurt = done.hurt;
  }
  await postCard(actor, effect, "start", { ...words, hurt }, { created: true, hurt });
  return { state: "on", effect };
}

/** End an affliction: its conditions, then the effect. */
async function endAffliction(actor, effect) {
  const ids = actor.items.filter(i => i.type === "condition" && i.flags?.[ID]?.afflicted === effect.id).map(i => i.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  if (actor.items.has(effect.id)) await actor.deleteEmbeddedDocuments("Item", [effect.id]);
}

/** Roll the save at a stage's end against the affliction's DC, on this page (the Save button, or the active GM for a creature no
    player owns). The active GM's page reads the save card. */
export async function rollStageSave(actor, effect, { auto = false } = {}) {
  const aff = afflictionOf(effect); if (!actor || !aff?.stage) return null;
  const save = actor.saves?.[aff.stat || "fortitude"]; if (!save) { ui.notifications?.warn(`${actor.name} has no ${aff.stat} save.`); return null; }
  return save.roll({
    dc: { value: aff.dc }, label: `${aff.source}: ${stageWords(aff.stage, aff).replace(/:.*$/, "")}`,
    extraRollOptions: [`acm:afflict:${effect.id}:${aff.seq}`, ...aff.traits.map(t => `item:trait:${t}`), `item:slug:${slugOf(aff.source)}`],
    ...(auto ? { skipDialog: true, rollMode: aff.hidden ? "gmroll" : "publicroll" } : {}),
  });
}

/** A stage's time is up: a creature a player owns gets the Save card (once), any other saves now. */
async function saveDue(actor, effect) {
  const aff = afflictionOf(effect); if (!aff?.stage || aff.asked === aff.seq) return;
  await writeAff(effect, { ...aff, asked: aff.seq });
  if (actor.hasPlayerOwner) await postCard(actor, effect, "due", { source: aff.source, from: aff.stage, aff, stat: aff.stat.charAt(0).toUpperCase() + aff.stat.slice(1) }, { seq: aff.seq });
  else await rollStageSave(actor, effect, { auto: true });
}

/** What is due on one affliction now (the clock, an encounter's end): its maximum duration, the onset's end, a stage's save. */
async function checkOne(actor, effect) {
  for (let guard = 0; guard < 30; guard++) {
    const aff = afflictionOf(actor.items.get(effect.id)); if (!aff) return;
    const t = now();
    if (aff.endsAt != null && t >= aff.endsAt) { const kept = effect.toObject(); await endAffliction(actor, effect); await postCard(actor, null, "max", { source: aff.source, aff }, { kept }); return; }
    if (aff.turns && fighting(actor)) return;   /* rounds count on its own turns */
    if (aff.nextAt == null || t < aff.nextAt) return;
    if (!aff.stage) {
      const kept = actor.items.get(effect.id).toObject();
      const { aff: a2, hurt } = await enterStage(actor, effect, aff, aff.onsetStage ?? 1, { at: aff.nextAt, damage: true });
      await postCard(actor, effect, "onset", { source: a2.source, to: a2.stage, aff: a2, hurt }, { hurt, kept });
      continue;
    }
    await saveDue(actor, effect); return;   /* the save's card moves it on, and checks again */
  }
}

/** Every afflicted creature the GM's page knows: the world's creatures and the viewed scene's unlinked tokens. */
function afflicted() {
  const out = new Map();
  for (const a of game.actors ?? []) if (afflictionsOf(a).length) out.set(a.uuid, a);
  for (const t of canvas?.scene?.tokens ?? []) if (t.actor && !t.actorLink && afflictionsOf(t.actor).length) out.set(t.actor.uuid, t.actor);
  return [...out.values()];
}
/** Check every affliction against the clock (active GM). */
export async function sweep() {
  if (!isActiveGM() || !afflictOn()) return;
  for (const actor of afflicted()) for (const e of afflictionsOf(actor)) await checkOne(actor, e).catch(err => console.error(`${ID} | affliction`, err));
}

/** The creature's own turn (active GM): a turn that starts after a stage began counts; at its end, a stage in rounds counts down. */
async function onTurn(combatant, when) {
  const actor = combatant?.actor; if (!actor) return;
  for (const e of afflictionsOf(actor)) {
    const aff = afflictionOf(e); if (!aff.turns) continue;
    if (when === "start") { if (!aff.turns.armed) await writeAff(e, { ...aff, turns: { ...aff.turns, armed: true } }); continue; }
    if (!aff.turns.armed) continue;
    const left = aff.turns.left - 1;
    if (left > 0) { await writeAff(e, { ...aff, turns: { left, armed: false } }); continue; }
    await writeAff(e, { ...aff, turns: { left: 0, armed: false }, nextAt: Math.min(aff.nextAt ?? now(), now()) });
    if (!aff.stage) {
      const live = actor.items.get(e.id), fresh = afflictionOf(live), kept = live.toObject();
      const { aff: a2, hurt } = await enterStage(actor, e, fresh, fresh.onsetStage ?? 1, { at: now(), damage: true });
      await postCard(actor, e, "onset", { source: a2.source, to: a2.stage, aff: a2, hurt }, { hurt, kept });
    } else await saveDue(actor, actor.items.get(e.id));
  }
}

/** The active GM's page: a stage save's card moves the affliction on (a reroll replaces the result it rerolls). */
export async function handleStageSave(message, facts) {
  if (!facts?.afflict || message.flags?.[ID]?.afflictSave) return null;
  const actor = message.actor; if (!actor) return null;
  let effect = actor.items.get(facts.afflict.item), aff = afflictionOf(effect);
  if (facts.reroll) {   /* put back what the first roll did (the last result card of this affliction at that save number) */
    const prev = game.messages.contents.filter(m => { const c = m.flags?.[ID]?.afflictCard; return c?.kind === "save" && c.effect === facts.afflict.item && c.seq === facts.afflict.seq && !c.undone; }).at(-1);
    if (!prev || !await restore(actor, prev)) return null;
    await prev.update({ [`flags.${ID}.afflictCard.undone`]: true, [`flags.${ID}.afflictCard.rerolled`]: true });
    effect = actor.items.get(facts.afflict.item); aff = afflictionOf(effect);
  }
  if (!aff || aff.seq !== facts.afflict.seq || Number(aff.dc) !== facts.dc) return null;   /* an old card's save, or not this one */
  await message.update({ [`flags.${ID}.afflictSave`]: true });
  const kept = effect.toObject(), from = aff.stage;
  const r = stageAfterSave(aff.stage, facts.degree, { maxStage: maxStage(aff), virulent: aff.virulent, passes: aff.passes ?? 0 });
  const at = aff.nextAt != null && aff.nextAt <= now() ? aff.nextAt : now();   /* the clock may have run past several stages */
  let hurt = "", a2 = aff;
  if (r.ended) await endAffliction(actor, effect);
  else if (r.same && facts.degree >= 2) { a2 = { ...aff, passes: r.passes, seq: aff.seq + 1, asked: null, stageAt: at }; a2.nextAt = nextDue(a2, at); const len = a2.stages.find(x => x.n === a2.stage)?.duration; a2.turns = len?.unit === "rounds" && fighting(actor) ? { left: Number(len.value), armed: false } : null; await writeAff(effect, a2); }
  else ({ aff: a2, hurt } = await enterStage(actor, effect, aff, r.stage, { at, damage: true, passes: r.passes }));
  await postCard(actor, r.ended ? null : effect, "save", { source: aff.source, from, to: r.ended ? 0 : r.stage, ended: r.ended, degree: facts.degree, passes: r.passes, aff: a2, hurt },
    { kept, seq: facts.afflict.seq, effect: effect.id, hurt, save: message.id });
  if (!r.ended) await checkOne(actor, actor.items.get(effect.id));
  return { from, to: r.ended ? 0 : r.stage, ended: r.ended };
}

/** Put an affliction back as a card found it (the GM's Undo, a reroll): the effect as it was, with its stage's conditions (no
    damage again: PF2e's own damage card has the Undo for that). A card that made the affliction takes it off. */
async function restore(actor, card) {
  const c = card?.flags?.[ID]?.afflictCard; if (!actor || !c) return false;
  const live = actor.items.get(c.effect ?? c.kept?._id);
  if (c.created && !c.kept) { if (live) await endAffliction(actor, live); return true; }
  if (!c.kept) return false;
  let effect = live;
  if (effect) await effect.update({ name: c.kept.name, [`flags.${ID}.affliction`]: Forced(c.kept.flags[ID].affliction) });
  else [effect] = await actor.createEmbeddedDocuments("Item", [c.kept], { keepId: true });
  if (!effect) return false;
  await stageConditions(actor, effect, afflictionOf(effect));
  return true;
}

/** The GM's Undo on an affliction card. */
export async function undoAfflict(message) {
  return queued(async () => {
    const c = message?.flags?.[ID]?.afflictCard; if (!game.user.isGM || !c || c.undone || !["start", "again", "save", "onset", "max", "cured"].includes(c.kind)) return false;
    const actor = fromUuidSync(c.actor)?.actor ?? fromUuidSync(c.actor);
    if (!await restore(actor, message)) return false;
    await message.update({ [`flags.${ID}.afflictCard.undone`]: true });
    return true;
  });
}

/** The save cards and stage cards: an initial save against a poison or disease from its source (afflict), or a stage save. */
export async function afflictFromSave(actor, { origin, dc, stat, degree, key }) {
  if (!afflictOn() || !actor || !origin || degree == null) return null;
  const item = await fromUuid(origin).catch(() => null); if (!item) return null;
  return afflict(actor, item, { degree, dc, stat, key });
}

/** Wire the hooks (main.mjs, at init). */
export function afflictHooks() {
  const go = job => { if (isActiveGM() && afflictOn()) queued(job); };
  Hooks.on("updateWorldTime", () => { go(sweep); });
  Hooks.on("deleteCombat", () => { go(sweep); });
  Hooks.on("pf2e.startTurn", (combatant) => { go(() => onTurn(combatant, "start")); });
  Hooks.on("pf2e.endTurn", (combatant) => { go(() => onTurn(combatant, "end")); });
  /* the GM ended it by hand (the sheet, the Timers list): its conditions go with it */
  Hooks.on("deleteItem", (item) => {
    if (!afflictionOf(item) || !isActiveGM()) return;
    const actor = item.actor; go(async () => { const ids = actor?.items?.filter(i => i.type === "condition" && i.flags?.[ID]?.afflicted === item.id).map(i => i.id) ?? []; if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids); });
  });
  Hooks.once("ready", () => { go(sweep); });
  /* every page: an affliction card's Save button follows the affliction (a save made elsewhere takes it away) */
  for (const h of ["updateItem", "deleteItem"]) Hooks.on(h, (item) => { if (afflictionOf(item)) refreshCards(item.actor); });
}

/** Draw again this module's affliction cards about one creature. */
function refreshCards(actor) {
  const uuid = actor?.uuid; if (!uuid || !ui.chat?.updateMessage) return;
  for (const m of game.messages.contents.slice(-60)) if (m.flags?.[ID]?.afflictCard?.actor === uuid) try { ui.chat.updateMessage(m); } catch { /* not drawn */ }
}

const button = (label, title, fn) => {
  const b = document.createElement("button"); b.type = "button"; b.textContent = label; if (title) b.title = title;
  b.style.cssText = "margin:4px 4px 0 0;width:auto;line-height:20px;padding:0 10px;";
  b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); b.disabled = true; Promise.resolve(fn()).catch(e => console.error(`${ID} | afflict`, e)).finally(() => { b.disabled = false; }); });
  return b;
};

/** Draw an affliction card's buttons: Save (its owners and the GM, while that save is still the one due) and the GM's Undo. */
export function renderAfflict(message, html) {
  const c = message?.flags?.[ID]?.afflictCard; if (!c || !html?.querySelector) return;
  const content = html.querySelector(".message-content"); if (!content) return;
  content.querySelectorAll(".acm-afflict").forEach(n => n.remove());
  const box = document.createElement("div"); box.className = "acm-afflict";
  const actor = fromUuidSync?.(c.actor)?.actor ?? fromUuidSync?.(c.actor), effect = actor?.items?.get(c.effect), aff = afflictionOf(effect);
  if (c.hurt) { const p = document.createElement("p"); p.style.margin = "2px 0 0"; p.textContent = `Damage: ${c.hurt}.`; box.append(p); }
  if (c.undone) { const p = document.createElement("p"); p.style.margin = "2px 0 0"; p.textContent = c.rerolled ? "Replaced by a reroll." : "Undone by the GM."; box.append(p); }
  if (c.kind === "due" && aff && aff.seq === c.seq && (game.user.isGM || actor?.isOwner)) box.append(button("Save", `${aff.stat} save against ${aff.source}`, () => rollStageSave(actor, effect)));
  if (game.user.isGM && !c.undone && c.kind !== "due") box.append(button("Undo", null, () => undoAfflict(message)));
  if (box.childNodes.length) content.append(box);
}
