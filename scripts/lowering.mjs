/* Lowering by feats, actions and items, and what a creature's own abilities do to conditions as they arrive (0.13.0, cm-9):
   B5 reduced as it arrives (Bravery), B6 a flat check when it would arrive (Evade Doom), D5 a feat, action or consumable that lowers
   when used (Coin of Comfort, Face Your Fears), turn-end auras (Aura of Courage lowers allies' frightened; Aura of Despair holds
   enemies' at 1), and spells whose enemies in the area gain a condition with a floor (Dirge of Doom, Spiral of Horrors). Everything
   lowers through the source record's one path. Automatic work runs on the active GM's page; B5 runs on the page that makes the
   condition, before it is made. */
import { ID } from "./effect.mjs";
import { isCastCard, feetBetween, spaceOf } from "./logic.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { readOnGain, readWouldGain, readTurnAura, readUse, lowerWords } from "./lowerlogic.mjs";
import { readHolds, sentences } from "./sourcelogic.mjs";
import { holdsSettingOn, lowerCondition, turnEndTime, restoreLowered, addHolds, dropHolds, runningOf, recordRunning, copiesOf } from "./sources.mjs";
import { plainText } from "./dclogic.mjs";
import { counteracts } from "./counteract.mjs";

const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
export const loweringOn = () => { try { return game.settings.get(ID, "lowering"); } catch { return false; } };
let later = job => job();
export const useLoweringQueue = q => { later = q; };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const tokenOf = actor => actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
const isDead = actor => !!actor?.isDead || (actor?.hitPoints?.value === 0 && actor?.hasCondition?.("dead"));
const enemyOf = (a, b) => typeof a?.isEnemyOf === "function" ? a.isEnemyOf(b) : !a?.isAllyOf?.(b) && a !== b;
const MAGIC = new Set(["magical", "arcane", "divine", "occult", "primal"]);

/* ---------- a creature's own texts ---------- */

/** The texts of a creature's own abilities that act on its conditions: passive feats and actions, effects on it (with the spell or
    feat that gave each), invested or worn items, and its own running spells on itself (Veil of Confidence). [{ name, text }] */
function ownTexts(actor) {
  const out = [];
  for (const i of actor?.items ?? []) {
    if (["feat", "action"].includes(i.type) && (i.system?.actionType?.value ?? "passive") === "passive") out.push({ name: i.name, text: i.system?.description?.value ?? "" });
    else if (i.type === "effect" && !i.flags?.[ID]?.timed && !i.flags?.[ID]?.affliction) {
      const o = i.system?.context?.origin?.item ? fromUuidSync(i.system.context.origin.item, { strict: false }) : null;
      out.push({ name: i.name, text: `${i.system?.description?.value ?? ""} ${o?.system?.description?.value ?? ""}` });
    } else if (i.isOfType?.("physical") && i.isInvested === true) out.push({ name: i.name, text: i.system?.description?.value ?? "" });
  }
  for (const r of runningOf(actor)) {
    if (Number.isFinite(r.seconds) && game.time.worldTime - r.at >= r.seconds) continue;
    if ((r.targets ?? []).length && !(r.targets.length === 1 && r.targets[0] === r.token)) continue;   /* only a spell on its caster itself */
    const s = r.uuid ? fromUuidSync(r.uuid, { strict: false }) : null; if (s) out.push({ name: s.name, text: s.system?.description?.value ?? "" });
  }
  return out;
}
const cache = new Map();
/** What a creature's own abilities say: { gains: [{ slug, by, min, avoid, name }], woulds: [...], auras: { lower, floor } with names }. */
export function ownRules(actor) {
  if (!actor) return { gains: [], woulds: [], auras: { lower: [], floor: [] } };
  const stamp = `${actor.items.map(i => i.id).join(",")}|${runningOf(actor).length}|${game.time.worldTime}`;
  const hit = cache.get(actor.uuid); if (hit?.stamp === stamp) return hit.rules;
  const rules = { gains: [], woulds: [], auras: { lower: [], floor: [] } };
  for (const { name, text } of ownTexts(actor)) {
    if (!/\b(?:reduc|flat|aura|decreas)/i.test(text)) continue;
    rules.gains.push(...readOnGain(text).map(r => ({ ...r, name })));
    rules.woulds.push(...readWouldGain(text).map(r => ({ ...r, name })));
    const a = readTurnAura(text);
    rules.auras.lower.push(...a.lower.map(r => ({ ...r, name })));
    rules.auras.floor.push(...a.floor.map(r => ({ ...r, name })));
  }
  cache.set(actor.uuid, { stamp, rules });
  return rules;
}

/* ---------- B5: reduced as it arrives ---------- */

const raw = new Set();
/** Run a change that puts a condition back (an Undo) without reducing it as it arrives. */
export async function asRaw(actor, fn) { const k = actor?.uuid; raw.add(k); try { return await fn(); } finally { raw.delete(k); } }

/** The reduction a creature's own abilities give a condition as it arrives: { by, min, names } or null. Several abilities don't add
    up (each says "reduce it by 1"): the biggest one counts. */
function onGain(actor, slug) {
  const rules = ownRules(actor).gains.filter(r => r.slug === slug); if (!rules.length) return null;
  return { by: Math.max(...rules.map(r => r.by)), min: Math.max(...rules.map(r => r.min ?? 0)), names: [...new Set(rules.map(r => r.name))] };
}

/** A short card about a condition that arrived lower (or not at all): to the GMs and the creature's owners. */
function gainCard(actor, slug, from, to, names) {
  const tok = tokenOf(actor), name = tok?.name ?? actor.name;
  const whisper = game.users.filter(u => u.isGM || (!tok?.hidden && actor.testUserPermission?.(u, "OWNER"))).map(u => u.id);
  const what = to <= 0 ? `${name} doesn't become ${slug} (${from} reduced to 0)` : `${name}'s ${slug} ${from} arrives as ${slug} ${to}`;
  ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor, token: tok }), whisper,
    content: `<p>${esc(names.join(", "))}: ${esc(what)}.</p>`, flags: { [ID]: { handled: true, gained: { actor: actor.uuid, slug, from, to, names } } } })
    .catch(e => console.warn(`${ID} | reduced on arrival`, e));
}

function preCreate(item, data, options, userId) {
  if (userId !== game.user.id || item.type !== "condition" || options?.[ID]?.raw) return;
  const actor = item.parent; if (!actor || raw.has(actor.uuid) || !loweringOn() || !item.system?.value?.isValued) return;
  const r = onGain(actor, item.slug); if (!r) return;
  const v = Number(item.system?.value?.value ?? 1) || 1, granted = !!(data?.flags?.pf2e?.grantedBy ?? item.flags?.pf2e?.grantedBy);
  let to = Math.max(r.min, v - r.by); if (granted) to = Math.max(1, to);   /* an effect's grant can't be refused: it stays at 1 at least */
  if (to >= v) return;
  gainCard(actor, item.slug, v, to, r.names);
  if (to <= 0) return false;
  item.updateSource({ "system.value.value": to });
}
function preUpdate(item, changes, options, userId) {
  if (userId !== game.user.id || item.type !== "condition" || options?.[ID]?.raw || !item.system?.value?.isValued) return;
  const actor = item.parent; if (!actor || raw.has(actor.uuid) || !loweringOn()) return;
  const next = foundry.utils.getProperty(changes, "system.value.value"), old = Number(item.value ?? 0);
  if (!(Number(next) > old)) return;
  const r = onGain(actor, item.slug); if (!r) return;
  const to = Math.max(old, r.min, Number(next) - r.by);
  if (to >= Number(next)) return;
  foundry.utils.setProperty(changes, "system.value.value", to);
  gainCard(actor, item.slug, Number(next), to, r.names);
}

/* ---------- B6: a flat check when it would arrive ---------- */

/** A condition was made on a creature with an ability that rolls a flat check against gaining it (active GM). */
export async function wouldGain(item) {
  if (!isActiveGM() || !loweringOn() || item?.type !== "condition") return null;
  const actor = item.actor; if (!actor || raw.has(actor.uuid) || !actor.items.has(item.id)) return null;   /* review A5: gone meanwhile */
  const rule = ownRules(actor).woulds.find(w => w.slugs.includes(item.slug)); if (!rule) return null;
  if (copiesOf(actor, item.slug).some(c => c.id !== item.id)) return null;   /* it had it already: not "gaining" it */
  const roll = await new Roll("1d20").evaluate(), ok = roll.total >= rule.dc;
  const tok = tokenOf(actor), name = tok?.name ?? actor.name, value = item.value ?? null;
  let change = null;
  if (ok) {
    const c = copiesOf(actor, item.slug).find(x => x.id === item.id);
    if (rule.success === "reduce" && Number(value) > 1) { await item.update({ "system.value.value": Number(value) - 1 }); change = { kind: "value", id: item.id, slug: item.slug, from: value, to: Number(value) - 1 }; }
    else if (c?.kind === "timed") { change = { kind: "effect", kept: c.giver.toObject(), slug: item.slug, from: value }; await actor.deleteEmbeddedDocuments("Item", [c.giver.id]); }
    else if (c?.kind === "granted" && item.isLocked) change = null;
    else { change = { kind: "item", kept: item.toObject(), slug: item.slug, from: value }; await actor.deleteEmbeddedDocuments("Item", [item.id]); }
  }
  const words = `${rule.name}: DC ${rule.dc} flat check against ${item.slug}${value ? ` ${value}` : ""}: ${roll.total}, ${ok ? (change ? (change.kind === "value" ? `success, ${item.slug} ${value - 1} instead` : `success, ${name} doesn't become ${item.slug}`) : "success, but an effect holds it: the GM's call") : "failure, it stays"}.`;
  const whisper = game.users.filter(u => u.isGM || (!tok?.hidden && actor.testUserPermission?.(u, "OWNER"))).map(u => u.id);
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor, token: tok }), rolls: [roll], whisper,
    content: `<p>${esc(words)}</p>`, flags: { [ID]: { handled: true, lowering: { source: rule.name, kind: "would", actor: actor.uuid, rows: [], changes: change ? [{ actor: actor.uuid, changes: [change] }] : [], words: [words], undone: false } } } });
}

/* ---------- D5: a feat, action or consumable used ---------- */

/** Is this card the use of a feat, action or consumable (not a roll, not a spell, not one another module owns)? Answers its kind. */
export function useCardKind(message) {
  if (!loweringOn() || ownedElsewhere(message) || isCastCard(message)) return null;
  const o = message?.flags?.pf2e?.origin; if (!o || message.flags?.pf2e?.context) return null;
  if (o.type === "consumable" && !o.rollOptions) return "consumable";   /* PF2e's "used" card names the item only (its own card has roll options) */
  if (["feat", "action"].includes(o.type) && ["action", "reaction", "free"].includes(message.item?.system?.actionType?.value)) return "feat";
  return null;
}

/** On the page that makes it: keep the user's targets on a feat, action or consumable card (the target of "reduce the ally's"). */
export function stampUse(message, data, userId) {
  const o = data?.flags?.pf2e?.origin;
  if (userId !== game.user.id || !o || !["feat", "action", "consumable"].includes(o.type) || data.flags?.pf2e?.context) return;
  message.updateSource({ [`flags.${ID}.targets`]: [...(game.user.targets ?? [])].map(t => t.document?.uuid).filter(Boolean) });
}

/** The creatures a row reaches: [{ actor, token }] or a reason it goes to the GM. */
async function reach(message, row, user) {
  const tok = message.token ?? tokenOf(user);
  if (row.who === "self") return { list: [{ actor: user, token: tok }] };
  if (row.who === "target") {
    const t = (await Promise.all((message.flags?.[ID]?.targets ?? []).map(u => fromUuid(u).catch(() => null)))).filter(x => x?.actor);
    return t.length === 1 ? { list: [{ actor: t[0].actor, token: t[0] }] } : { gm: t.length ? "more than one creature targeted" : "no creature targeted" };
  }
  if (!row.feet) return { gm: "no distance in its text" };
  if (!tok?.parent) return { gm: "the user has no token on a scene" };
  const scene = tok.parent, grid = scene.grid?.size ?? 100, sq = scene.grid?.distance ?? 5, here = spaceOf(tok, grid);
  const list = scene.tokens.contents.filter(t => t.id !== tok.id && t.actor?.isOfType?.("creature") && t.actor.isAllyOf?.(user) && !isDead(t.actor)
    && feetBetween(here, spaceOf(t, grid), sq) <= row.feet).map(t => ({ actor: t.actor, token: t }));
  if (row.who === "self+allies") list.unshift({ actor: user, token: tok });
  return { list };
}

/** Lower what a row says on each creature it reaches. Answers card rows. */
async function applyRow(message, row, user, magic, slugs = row.slugs, by = row.by) {
  const r = await reach(message, row, user); if (r.gm) return [{ name: user.name, slug: slugs.join(", "), blocked: "gm", why: r.gm, hidden: true }];
  const out = [];
  for (const { actor, token } of r.list) {
    for (const slug of slugs) {
      const res = await lowerCondition(actor, slug, by ?? 1, { magic });
      if (res.blocked === "none" && row.who !== "self" && r.list.length > 1) continue;   /* an ally without it: not worth a line */
      out.push({ name: token?.name ?? actor.name, actor: actor.uuid, slug, from: res.from, to: res.to, blocked: res.blocked, why: res.why, floor: res.floor, hidden: !!token?.hidden, changes: res.changes });
    }
  }
  return out;
}

/** Act on a use card (active GM, queued). */
export async function handleUse(message, kind = useCardKind(message)) {
  if (!isActiveGM() || !kind || message.flags?.[ID]?.lowering) return null;
  const user = message.actor; if (!user) return null;
  let item = message.item;
  if (!item) { const o = message.flags.pf2e.origin; item = await fromUuid(o.uuid).catch(() => null) ?? (o.sourceId ? await fromUuid(o.sourceId).catch(() => null) : null); }
  if (!item) return null;
  if (counteracts(item)) return null;   /* 0.13.1: Treat Condition, a Surging Serum: counteracted, not lowered (counteract.mjs) */
  const read = readUse(item.system?.description?.value ?? ""); if (!read.rows.length) return null;
  const magic = (item.system?.traits?.value ?? []).some(t => MAGIC.has(t));
  const rows = [], picks = [];
  for (const row of read.rows) {
    if (row.pick) { picks.push({ row, options: (row.options ?? row.slugs.map(slug => ({ slug, by: row.by }))).map((o, i) => ({ key: i, slug: o.slug, by: o.by === Infinity ? null : o.by })) }); continue; }
    rows.push(...await applyRow(message, row, user, magic));
  }
  const rec = { source: item.name, kind, actor: user.uuid, magic, rows: rows.map(({ changes, ...x }) => x), changes: rows.filter(r => r.changes?.length).map(r => ({ actor: r.actor, changes: r.changes })),
    picks: picks.map(p => ({ who: p.row.who, feet: p.row.feet, options: p.options })), gm: read.gm, undone: false };
  if (!rows.length && !picks.length) return null;
  await message.update({ [`flags.${ID}.lowering`]: rec });
  return rec;
}

/** A choice on a use card (Heartripper Blade, Glitter Crystals): done on the active GM's page. */
export async function pickLowering(message, p, key) {
  const rec = message?.flags?.[ID]?.lowering; if (!isActiveGM() || !rec?.picks?.[p] || rec.picks[p].done != null || rec.undone) return null;
  const user = await fromUuid(rec.actor).catch(() => null); if (!user) return null;
  const pick = rec.picks[p], o = pick.options.find(x => x.key === Number(key)); if (!o) return null;
  const rows = await applyRow(message, { who: pick.who, feet: pick.feet, slugs: [o.slug] }, user, rec.magic, [o.slug], o.by == null ? Infinity : o.by);
  const picks = rec.picks.map((x, i) => i === p ? { ...x, done: o.key } : x);
  return message.update({ [`flags.${ID}.lowering`]: { ...rec, picks, rows: [...rec.rows, ...rows.map(({ changes, ...x }) => x)],
    changes: [...rec.changes, ...rows.filter(r => r.changes?.length).map(r => ({ actor: r.actor, changes: r.changes }))] } });
}

/** The GM's Undo of a lowering card (a use, a would-gain check, a turn-end aura, an area spell's foes). */
const undoing = new Set();
export async function undoLowering(message) {
  const rec = message?.flags?.[ID]?.lowering; if (!game.user.isGM || !rec || rec.undone || undoing.has(message.id)) return false;
  undoing.add(message.id);
  try {
  for (const c of rec.changes ?? []) { const a = await fromUuid(c.actor).catch(() => null); if (a) await asRaw(a, () => restoreLowered(a, c.changes)); }
  for (const m of rec.made ?? []) {   /* an area spell's conditions and holds */
    const a = await fromUuid(m.actor).catch(() => null); if (!a) continue;
    if (m.holds?.length) await dropHolds(a, m.holds);
    if (m.item && a.items.has(m.item) && (m.to == null || Number(a.items.get(m.item).value ?? m.to) === Number(m.to))) await a.deleteEmbeddedDocuments("Item", [m.item]);
    else if (m.raised && a.items.has(m.raised) && Number(a.items.get(m.raised).value) === m.to) await a.items.get(m.raised).update({ "system.value.value": m.from }, { [ID]: { raw: true } });
  }
  await message.update({ [`flags.${ID}.lowering.undone`]: true });   /* review A3: marked once the restores are done, so a failed one can be tried again */
  } finally { undoing.delete(message.id); }
  return true;
}

/* ---------- turn-end auras ---------- */

/** The tokens of creatures on a token's scene within `feet`, with their actors. */
const near = (tok, feet, test) => {
  const scene = tok?.parent; if (!scene) return [];
  const grid = scene.grid?.size ?? 100, sq = scene.grid?.distance ?? 5, here = spaceOf(tok, grid);
  return scene.tokens.contents.filter(t => t.id !== tok.id && t.actor?.isOfType?.("creature") && !isDead(t.actor) && test(t.actor) && feetBetween(here, spaceOf(t, grid), sq) <= feet);
};

/** At the end of a creature's turn, what auras of others do to its own frightened drop: { by (2 with "by 2 instead of 1"), floor,
    names }. For turns.mjs (reduceFrightened). */
export function auraAtTurnEnd(actor) {
  const tok = tokenOf(actor), out = { by: null, floor: 0, names: [] }; if (!tok || !loweringOn()) return out;
  const scene = tok.parent; if (!scene) return out;
  const grid = scene.grid?.size ?? 100, sq = scene.grid?.distance ?? 5, here = spaceOf(tok, grid);
  for (const t of scene.tokens.contents) {
    const a = t.actor; if (!a || a === actor || isDead(a)) continue;
    const rules = ownRules(a).auras; if (!rules.lower.length && !rules.floor.length) continue;
    const d = feetBetween(here, spaceOf(t, grid), sq);
    for (const f of rules.floor) if (enemyOf(a, actor) && d <= f.feet) { out.floor = Math.max(out.floor, f.min); out.names.push(f.name); }
    for (const l of rules.lower) if (l.when === "their-turn-end" && l.instead && a.isAllyOf?.(actor) && d <= l.feet && actor.getCondition?.(l.slug)) { out.by = Math.max(out.by ?? 0, l.by); out.names.push(l.name); }
  }
  return out;
}

/** At the end of a creature's own turn: its auras that lower its allies' conditions (Aura of Courage). Active GM. */
export async function auraTurnEnd(combatant, end = {}) {
  const actor = combatant?.actor; if (!isActiveGM() || !actor || !loweringOn()) return null;
  const rules = ownRules(actor).auras.lower.filter(l => l.when === "own-turn-end"); if (!rules.length) return null;
  const tok = combatant.token ?? tokenOf(actor), rows = [];
  for (const l of rules) for (const t of near(tok, l.feet, a => a.isAllyOf?.(actor))) {
    if (!t.actor.getCondition?.(l.slug)) continue;
    const res = await lowerCondition(t.actor, l.slug, l.by, { at: end?.at, pos: end?.pos });
    rows.push({ name: t.name, actor: t.actor.uuid, slug: l.slug, from: res.from, to: res.to, blocked: res.blocked, why: res.why, floor: res.floor, hidden: !!t.hidden, changes: res.changes, src: l.name });
  }
  if (!rows.length) return null;
  const source = [...new Set(rows.map(r => r.src))].join(", ");
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor, token: tok }), content: `<p>${esc(source)}</p>`,
    whisper: tok?.hidden ? game.users.filter(u => u.isGM).map(u => u.id) : [],   /* review A8: a hidden bearer's aura is the GM's */
    flags: { [ID]: { handled: true, lowering: { source, kind: "aura", actor: actor.uuid, rows: rows.map(({ changes, src, ...x }) => x), changes: rows.filter(r => r.changes?.length).map(r => ({ actor: r.actor, changes: r.changes })), undone: false } } } });
}

/* ---------- spells whose enemies in the area gain a condition, with a floor (Dirge of Doom, Spiral of Horrors) ---------- */

/** "Enemies within the area are Frightened 1" on an emanation spell with no save, attack or damage: [{ slug, value }] or null. */
export function areaFoesOf(spell) {
  const sys = spell?.system ?? {};
  if (sys.defense?.save || sys.defense?.passive || (sys.traits?.value ?? []).includes("attack") || Object.keys(sys.damage ?? {}).length) return null;
  if (sys.area?.type !== "emanation" || !Number(sys.area?.value)) return null;
  for (const s of sentences(sys.description?.value ?? "")) {
    const m = /^enemies (?:with)?in the (?:area|emanation) are ([a-z-]+)(?: (\d+))?\b/i.exec(s);
    if (m) return [{ slug: m[1].toLowerCase(), value: m[2] ? Number(m[2]) : null }];
  }
  return null;
}

/** A real cast of such a spell (active GM, queued): the condition on each enemy in the emanation, the spell's holds on them. */
export async function handleAreaFoes(message) {
  if (!isActiveGM() || !loweringOn() || !isCastCard(message) || ownedElsewhere(message) || message.flags?.[ID]?.lowering) return null;   /* review A11: the condition is lowering's; its floor needs holds too */
  const spell = message.item, caster = message.actor, tok = message.token ?? tokenOf(caster);
  const give = areaFoesOf(spell); if (!give || !tok) return null;
  const run = runningOf(caster).find(r => r.key === message.id) ?? await recordRunning(message);
  const feet = Number(spell.system.area.value), traits = new Set(spell.system?.traits?.value ?? []);
  const holds = readHolds(spell.system?.description?.value ?? "", { given: give.map(g => g.slug) })
    .map(h => ({ ...h, ties: [...h.ties.filter(t => t.k !== "running" && t.k !== "gm"), { k: "running" }] }));   /* review A-B: with no running record the hold is the GM's, never for ever */
  const rows = [], made = [], left = new Set();
  for (const t of near(tok, feet, a => enemyOf(a, caster))) {
    const a = t.actor, name = t.name;
    const imm = (a.attributes?.immunities ?? []).map(x => x.type);
    if (give.some(g => imm.includes(g.slug)) || [...traits].some(x => imm.includes(x) || imm.includes(`${x}-effects`))) { rows.push({ name, slug: give[0].slug, blocked: "immune", hidden: true }); continue; }
    const m = { actor: a.uuid, holds: [] };
    for (const g of give) {
      const had = a.getCondition?.(g.slug), before = had ? Number(had.value ?? 1) : 0;
      if (had && (!g.value || before >= g.value)) rows.push({ name, slug: g.slug, from: before, to: before, already: true, hidden: !!t.hidden });
      else if (had) { await had.update({ "system.value.value": g.value }); const to = Number(a.items.get(had.id)?.value ?? g.value);   /* review A6: what it really is now (Bravery may have lowered it) */
        if (to > before) { Object.assign(m, { raised: had.id, from: before, to }); rows.push({ name, slug: g.slug, from: before, to, gained: true, hidden: !!t.hidden }); }
        else rows.push({ name, slug: g.slug, from: before, to: before, already: true, hidden: !!t.hidden }); }
      else { await a.increaseCondition(g.slug, g.value ? { value: g.value } : {}); const c = a.getCondition?.(g.slug);
        if (c) { Object.assign(m, { item: c.id, to: Number(c.value ?? 1) }); rows.push({ name, slug: g.slug, from: 0, to: Number(c.value ?? 1), gained: true, hidden: !!t.hidden }); }
        else rows.push({ name, slug: g.slug, from: 0, to: 0, kept: true, hidden: !!t.hidden }); }
    }
    const res = await addHolds(a, holds, { name: spell.name, actor: caster.uuid, token: tok.uuid, running: run?.key ?? null, center: tok.uuid, feet });
    for (const h of res.left ?? []) left.add(h.words);
    m.holds = res.added.map(h => h.id);
    made.push(m);
  }
  const rec = { source: spell.name, kind: "area", actor: caster.uuid, rows, made, holds: holds.map(h => h.words).filter(Boolean).slice(0, 1), gm: [...left].filter(Boolean), changes: [], undone: false };
  await message.update({ [`flags.${ID}.lowering`]: rec });
  return rec;
}

/* ---------- the card ---------- */

/** Words of a lowering card's rows (an area spell's rows say what went on). */
function cardLines(rec, gm) {
  if (rec.kind === "would") return rec.words ?? [];
  const rows = (rec.rows ?? []).filter(r => gm || !r.hidden);
  if (rec.kind === "area") {
    const line2 = r => r.blocked === "immune" ? `${r.name}: immune` : r.already ? `${r.name}: already ${r.slug} ${r.from}` : r.kept ? `${r.name}: kept from ${r.slug}` : `${r.name}: ${r.slug} ${r.to}`;
    return [`${rec.source}${rec.undone ? " (undone by the GM)" : ""}: ${rows.map(line2).join("; ") || "no enemies in the area"}.`, ...(rec.holds?.length && rows.some(r => r.gained || r.already) && !rec.gm?.length && !rec.undone ? [`Held: ${rec.holds[0]}`] : []),
      ...(gm && rec.gm?.length ? [`Not kept by itself (the GM's): ${rec.gm.join(" ")}`] : [])];
  }
  const lines = lowerWords(rec.source, rows.filter(r => r.blocked !== "gm" && !(r.blocked === "none" && rows.length > 1)), { gm, undone: rec.undone });
  if (gm) for (const r of rows.filter(x => x.blocked === "gm")) lines.push(`Left to the GM: ${r.slug} (${r.why}).`);
  if (gm && rec.gm?.length) lines.push(`Not done by itself (the GM's): ${rec.gm.join(" ")}`);
  return lines;
}

const button = (label, fn) => {
  const b = document.createElement("button"); b.type = "button"; b.textContent = label;
  b.style.cssText = "margin:4px 4px 0 0;width:auto;line-height:20px;padding:0 10px;";
  b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); b.disabled = true; Promise.resolve(fn()).catch(e => { console.error(`${ID} | lowering`, e); b.disabled = false; }); });
  return b;
};
const mayPick = (message, user) => !!user?.isGM || !!message.actor?.testUserPermission?.(user, "OWNER");
async function ask(message, p, key) {
  if (isActiveGM()) return later(() => pickLowering(message, p, key));
  return ChatMessage.create({ content: "<p>A choice, for the GM's page.</p>", whisper: game.users.filter(u => u.isGM).map(u => u.id), flags: { [ID]: { lowerPick: { card: message.id, p, key } } } });
}

export function renderLowering(message, html) {
  if (message?.flags?.[ID]?.lowerPick && html?.style) { html.style.display = "none"; return; }
  const rec = message?.flags?.[ID]?.lowering; if (!rec || !html?.querySelector) return;
  html.querySelector(".acm-lowering")?.remove();
  const lines = cardLines(rec, game.user.isGM);
  const box = document.createElement("div"); box.className = "acm-lowering";
  box.style.cssText = "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  for (const l of lines) { const p = document.createElement("p"); p.style.margin = "0"; p.textContent = l; box.append(p); }
  (rec.picks ?? []).forEach((pk, i) => {
    if (pk.done != null || rec.undone || !mayPick(message, game.user)) return;
    for (const o of pk.options) box.append(button(o.by == null ? `Remove ${o.slug}` : `Reduce ${o.slug} by ${o.by}`, () => ask(message, i, o.key)));
  });
  const undoable = (rec.changes ?? []).length || (rec.made ?? []).length;
  if (game.user.isGM && !rec.undone && undoable) box.append(button("Undo", () => later(() => undoLowering(message))));
  if (!box.childElementCount) return;
  const content = html.querySelector(".message-content"); if (content) content.after(box); else html.append(box);
}

/** Wire the hooks (main.mjs, at init). */
export function loweringHooks() {
  Hooks.on("preCreateItem", preCreate);
  Hooks.on("preUpdateItem", preUpdate);
  Hooks.on("createItem", (item, options) => {   /* review A2: an Undo's write (options raw, or asRaw on this page) is never checked again */
    if (isActiveGM() && item.type === "condition" && !options?.[ID]?.raw && !raw.has(item.actor?.uuid)) later(() => wouldGain(item)).catch(e => console.error(`${ID} | lowering`, e)); });
  Hooks.on("pf2e.endTurn", (combatant) => { if (!isActiveGM()) return; const end = turnEndTime(combatant); later(() => auraTurnEnd(combatant, end)); });   /* 0.13.3 */
  Hooks.once("ready", () => { if (!isActiveGM()) return;
    for (const m of game.messages.contents.slice(-50)) { const p = m.flags?.[ID]?.lowerPick; if (!p) continue;
      const card = game.messages.get(p.card), user = m.author;
      later(async () => { if (card && mayPick(card, user)) await pickLowering(card, p.p, p.key); await m.delete().catch(() => null); }); } });
  Hooks.on("createChatMessage", (m, _o, userId) => {
    if (!isActiveGM()) return;
    const p = m.flags?.[ID]?.lowerPick;
    if (p) { const card = game.messages.get(p.card), user = game.users.get(userId);
      later(async () => { if (card && mayPick(card, user)) await pickLowering(card, p.p, p.key); await m.delete().catch(() => null); }); return; }
    if (isCastCard(m)) { if (ownedElsewhere(m)) return; if (holdsSettingOn()) later(() => recordRunning(m)); if (loweringOn() && areaFoesOf(m.item)) later(() => handleAreaFoes(m)); return; }
    const kind = useCardKind(m); if (kind) later(() => handleUse(m, kind));
  });
}
