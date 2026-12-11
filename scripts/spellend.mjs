/* A spell's conditions ending with the spell (0.13.2, the audit's row D8). Every real cast with a duration is a running spell on its
   caster (sources.mjs recordRunning); what the module put on from it keeps the cast's running key (a spell save's timed copy:
   flags[ID].timed.running; a hold: source.running), and a sustained spell's own effects keep it as their origin item. When the spell
   ends (not Sustained by the end of the caster's turn, Dismissed, or PF2e Sustain Reminder's "Sustaining:" effect taken off), those
   end with it, with the GM's Undo. Its duration running out is the timed copies' own timer. Writes run on the active GM's page. */
import { ID, restoreCopies, escHTML } from "./effect.mjs";
import { runningOf, holdsOf, runningAlive, castTurn } from "./sources.mjs";
import { actionCardKind, endedRound, judgeSustain, offerSustain, meant, endWords, sustainWords, pickWords, sustainingSlug, SUSTAINING_PREFIX } from "./spellendlogic.mjs";

let later = job => job();
export const useSpellEndQueue = q => { later = q; };
const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
export const spellEndsOn = () => { try { return game.settings.get(ID, "spellEnds"); } catch { return false; } };
const RAW = { [ID]: { raw: true } };
const esc = escHTML;   /* code review CMS-4 (0.13.4) */
const Forced = v => new foundry.data.operators.ForcedReplacement(v);
const cap = s => String(s ?? "").charAt(0).toUpperCase() + String(s ?? "").slice(1).replace(/-/g, " ");

/* ---------- what hangs on a running spell ---------- */

/** The creatures a running spell may have touched: its targets, the caster, the encounter's and the scenes' creatures. */
function actorsAround(caster, rec) {
  const out = new Map(), add = a => { if (a?.uuid) out.set(a.uuid, a); };
  add(caster);
  for (const u of rec?.targets ?? []) { const d = fromUuidSync(u); add(d?.actor ?? d); }
  for (const c of game.combat?.combatants ?? []) add(c.actor);
  for (const sc of new Set([canvas?.scene, game.scenes?.active].filter(Boolean))) for (const t of sc.tokens ?? []) add(t.actor);
  return [...out.values()];
}

const tokenName = a => a?.token?.name ?? a?.getActiveTokens?.(false, true)?.[0]?.name ?? a?.name ?? "";

/** What hangs on one running spell: { tied: [{ actor, effect, label, name }], holds: n, reminder: effect | null }. A sustained spell's
    effects other modules or PF2e put on (origin: this spell, from this caster, a sustained duration) count too. */
export function tiedTo(caster, rec) {
  const out = { tied: [], holds: 0, reminder: null }; if (!caster || !rec) return out;
  /* review B1: a spell's own effects and the reminder name only the spell, not the cast: they are the newest cast's */
  const newest = !rec.uuid || runningOf(caster).filter(r => r.uuid === rec.uuid).at(-1)?.key === rec.key;
  for (const a of actorsAround(caster, rec)) {
    for (const e of a.itemTypes?.effect ?? []) {
      const t = e.flags?.[ID]?.timed;
      if (t?.running && t.running === rec.key) { out.tied.push({ actor: a, effect: e, label: `${cap(t.slug)}${t.value ? ` ${t.value}` : ""}`, name: tokenName(a) }); continue; }
      if (rec.sustained && !t && a === caster && rec.slug && e.slug === sustainingSlug(rec.slug)) { if (newest) out.reminder = e; continue; }
      const o = e.system?.context?.origin;
      if (newest && rec.sustained && !t && e.system?.duration?.sustained && rec.uuid && o?.item === rec.uuid && o?.actor === caster.uuid && !String(e.slug ?? "").startsWith(SUSTAINING_PREFIX))
        out.tied.push({ actor: a, effect: e, label: e.name.replace(/^(Spell )?Effect:\s*/i, ""), name: tokenName(a) });
    }
    out.holds += holdsOf(a).filter(h => h.source?.running === rec.key).length;
  }
  return out;
}
const hangs = t => t.tied.length > 0 || t.holds > 0;

/** The caster's running spells that have something hanging on them: [{ ...rec, tie }]. */
export function runningWithTies(caster) {
  return runningOf(caster).filter(r => runningAlive(caster, r.key)).map(r => ({ ...r, tie: tiedTo(caster, r) })).filter(r => hangs(r.tie));
}

/* ---------- ending ---------- */

const whisperFor = actor => [...new Set([...game.users.filter(u => u.isGM), ...game.users.filter(u => !u.isGM && actor?.testUserPermission?.(u, "OWNER"))].map(u => u.id))];

/** End a running spell and what hangs on it (active GM). why: "not-sustained" | "dismissed" | "stopped" | "gm". Answers the card. */
export async function endSpell(caster, key, why, { turn = null } = {}) {
  if (!isActiveGM() || !caster) return null;
  const rec = runningOf(caster).find(r => r.key === key); if (!rec) return null;
  const tie = tiedTo(caster, rec);
  const changes = [], ended = [];
  for (const t of tie.tied) {
    if (!t.actor.items.has(t.effect.id)) continue;
    const kept = t.effect.toObject();
    const values = Object.fromEntries(t.actor.items.filter(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === t.effect.id && i.value != null).map(i => [i.slug, Number(i.value)]));
    try { await t.actor.deleteEmbeddedDocuments("Item", [t.effect.id], RAW); } catch (e) { console.warn(`${ID} | spell end`, e); continue; }   /* review E4: one gone item never costs the card and its Undo */
    changes.push({ actor: t.actor.uuid, kept, values });
    ended.push({ label: t.label, name: t.name });
  }
  let reminder = null;
  if (tie.reminder && caster.items.has(tie.reminder.id)) { reminder = tie.reminder.toObject(); await caster.deleteEmbeddedDocuments("Item", [tie.reminder.id], RAW).catch(e => { console.warn(`${ID} | spell end`, e); reminder = null; }); }
  await caster.update({ [`flags.${ID}.running`]: runningOf(caster).filter(r => r.key !== key) });
  if (!ended.length && !tie.holds) return null;
  const tok = caster.token ?? caster.getActiveTokens?.(false, true)?.[0]?.document ?? null;
  const card = { spell: rec.name, caster: caster.uuid, key, why, ended, holds: tie.holds, changes, record: rec, reminder, turn, undone: false };
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: caster, token: tok }),
    content: `<p>${esc(endWords({ ...card, ended: ended.map(e => ({ label: e.label })) }).join(" "))}</p>`,
    whisper: whisperFor(caster), flags: { [ID]: { handled: true, spellEnd: card } } });
}

/** The GM's Undo: the effects come back with their values, the running record (kept for the turn it was judged in) and the reminder. */
const undoing = new Set();
export async function undoSpellEnd(message) {
  const c = message?.flags?.[ID]?.spellEnd; if (!game.user.isGM || !c || c.undone || undoing.has(message.id)) return false;
  undoing.add(message.id);
  try {
    for (const ch of [...(c.changes ?? [])].reverse()) {
      const actor = await fromUuid(ch.actor).catch(() => null); if (!actor || actor.items.has(ch.kept._id)) continue;
      const [made] = await restoreCopies(actor, [ch.kept], RAW);
      for (const [slug, v] of Object.entries(ch.values ?? {})) {
        const cond = made ? actor.items.find(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === made.id && i.slug === slug) : null;
        if (cond && Number(cond.value) !== v) await cond.update({ "system.value.value": v }, RAW);
      }
    }
    const caster = await fromUuid(c.caster).catch(() => null);
    if (caster) {
      if (c.record && !runningOf(caster).some(r => r.key === c.key)) {
        const t = c.turn ?? castTurn(caster);   /* review E5: an undone Dismiss counts as Sustained this turn */
        const kept = t ? { combat: t.combat, round: t.round } : c.record.kept ?? null;
        await caster.update({ [`flags.${ID}.running`]: [...runningOf(caster), { ...c.record, kept }] });
      }
      if (c.reminder && !caster.items.has(c.reminder._id)) await restoreCopies(caster, [c.reminder], RAW);
    }
    await message.update({ [`flags.${ID}.spellEnd.undone`]: true });
  } finally { undoing.delete(message.id); }
  return true;
}

/* ---------- Sustain ---------- */

/** The caster's turn in the running encounter now: { combat, round, who } or null. */
const turnNow = caster => castTurn(caster);   /* review E3: one lookup for the caster's encounter */

/** Mark a running spell Sustained this round (a Sustain card, or the Sustain button). Outside an encounter there's nothing to keep. */
export async function markKept(caster, key, turn = null) {
  if (!isActiveGM() || !caster) return false;
  const t = turn ?? turnNow(caster); if (!t) return false;   /* review B2: the turn as the Sustain arrived */
  const list = runningOf(caster); if (!list.some(r => r.key === key)) return false;
  await caster.update({ [`flags.${ID}.running`]: list.map(r => r.key === key ? { ...r, kept: { combat: t.combat, round: t.round } } : r) });
  await setRow(caster, key, "kept");
  return true;
}

/** Set a row's state on this round's turn-start card for the caster. */
async function setRow(caster, key, state) {
  const m = game.messages.contents.slice(-60).reverse().find(x => x.flags?.[ID]?.sustainCard?.caster === caster.uuid && (x.flags[ID].sustainCard.rows ?? []).some(r => r.key === key));
  if (!m) return;
  const rows = m.flags[ID].sustainCard.rows.map(r => r.key === key ? { ...r, state } : r);
  await m.update({ [`flags.${ID}.sustainCard.rows`]: rows });
}

/** At the start of a caster's turn: its sustained spells cast before this turn, with something hanging on them, get a Sustain button. */
async function onTurnStart(combatant) {
  if (!spellEndsOn()) return;
  const caster = combatant?.actor, combat = combatant?.parent ?? combatant?.combat; if (!caster || !combat) return;
  const turn = { combat: combat.id, round: combat.round, who: combatant.id };
  const rows = runningWithTies(caster).filter(r => offerSustain(r, turn)).map(r => ({ key: r.key, name: r.name, state: "ask", tied: r.tie.tied.map(t => ({ label: t.label, name: t.name })) }));
  if (!rows.length) return;
  const tok = combatant.token ?? null;
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: caster, token: tok }),
    content: `<p>${esc(sustainWords(rows.map(r => ({ ...r, tied: r.tied.map(t => ({ label: t.label })) })), { caster: tok?.name ?? caster.name }).join(" "))}</p>`,
    whisper: whisperFor(caster), flags: { [ID]: { handled: true, sustainCard: { caster: caster.uuid, turn, rows } } } });
}

/** At the end of a caster's turn: each sustained spell with something hanging on it that wasn't cast or Sustained this turn ends. */
async function onTurnEnd(combatant, round) {
  if (!spellEndsOn()) return;
  const caster = combatant?.actor, combat = combatant?.parent ?? combatant?.combat; if (!caster || !combat) return;
  const turn = { combat: combat.id, round: round ?? endedRound(combat, combatant.id), who: combatant.id };   /* the round is read in the hook, before the queue (foundry-traps) */
  for (const r of runningWithTies(caster)) {
    if (judgeSustain(r, turn) !== "ends") continue;
    await endSpell(caster, r.key, "not-sustained", { turn });
    await setRow(caster, r.key, "ended");
  }
}

/* ---------- Sustain and Dismiss cards, Sustain Reminder ---------- */

/** PF2e's Sustain or Dismiss action posted by a caster: the spell it means, or a pick on the card when it could mean several. */
async function onActionCard(message, kind, { user = null, turn = null } = {}) {
  const caster = message.actor; if (!caster || !mayAct(caster.uuid, user)) return;   /* review E1: only the caster's own players or a GM */
  const recs = kind === "sustain" ? runningWithTies(caster).filter(r => !turn || offerSustain(r, turn)) : runningWithTies(caster);   /* a spell cast this turn needs no Sustain */
  const m = meant(kind, recs);
  if (m.pick) { if (kind === "sustain") await markKept(caster, m.pick, turn); else { await endSpell(caster, m.pick, "dismissed"); await setRow(caster, m.pick, "ended"); } return; }
  if (m.choices.length) await message.update({ [`flags.${ID}.spellPick`]: Forced({ kind, caster: caster.uuid, choices: m.choices, picked: null }) });
}

/** A pick on a Sustain or Dismiss card (active GM). */
async function pickOn(message, key, turn = null) {
  const p = message?.flags?.[ID]?.spellPick; if (!p || p.picked) return;
  const caster = await fromUuid(p.caster).catch(() => null), c = p.choices.find(x => x.key === key); if (!caster || !c) return;
  await message.update({ [`flags.${ID}.spellPick.picked`]: c.name });
  if (p.kind === "sustain") await markKept(caster, key, turn); else { await endSpell(caster, key, "dismissed"); await setRow(caster, key, "ended"); }
}

/** PF2e Sustain Reminder's "Sustaining: <spell>" effect taken off the caster (by hand): the player stopped Sustaining it. */
async function onReminderGone(item) {
  const caster = item.actor; if (!caster) return;
  const rec = runningOf(caster).filter(r => r.sustained && sustainingSlug(r.slug) === item.slug).at(-1); if (!rec || !runningAlive(caster, rec.key)) return;   /* its own expiry at the end of the duration is not a stop */
  if (!hangs(tiedTo(caster, rec))) return;
  await endSpell(caster, rec.key, "stopped");
  await setRow(caster, rec.key, "ended");
}

/* ---------- buttons, rendering, hooks ---------- */

/** The caster's turn as an ask arrives (review B2: read before the queue, which may run after the turn has moved on). */
function turnFor(what) {
  const card = game.messages.get(what?.card), f = card?.flags?.[ID], u = f?.sustainCard?.caster ?? f?.spellPick?.caster;
  const a = u ? fromUuidSync(u) : null; return a ? castTurn(a) : null;
}

const mayAct = (casterUuid, user) => { if (user?.isGM) return true; const a = fromUuidSync(casterUuid); return !!a?.testUserPermission?.(user, "OWNER"); };
async function ask(what) {
  if (isActiveGM()) { const turn = turnFor(what); return later(() => doAsk(what, game.user, turn)); }
  return ChatMessage.implementation.create({ content: "<p>A spell's Sustain or Dismiss, for the GM's page.</p>", whisper: game.users.filter(u => u.isGM).map(u => u.id),
    flags: { [ID]: { spellEndAsk: what } } });
}
async function doAsk(what, user, turn = null) {
  const card = game.messages.get(what.card); if (!card) return null;
  if (what.undo) return user?.isGM ? undoSpellEnd(card) : null;
  const s = card.flags?.[ID]?.sustainCard, p = card.flags?.[ID]?.spellPick, casterUuid = s?.caster ?? p?.caster;
  if (!casterUuid || !mayAct(casterUuid, user)) return null;
  const caster = await fromUuid(casterUuid).catch(() => null); if (!caster) return null;
  if (what.pick) return pickOn(card, what.pick, turn ?? null);
  const row = (s?.rows ?? []).find(r => r.key === (what.sustain ?? what.dismiss)); if (!row || row.state !== "ask") return null;
  if (what.sustain) return markKept(caster, what.sustain, s?.turn ?? turn);   /* review B2: the card's own turn */
  if (what.dismiss) { await endSpell(caster, what.dismiss, "dismissed"); return setRow(caster, what.dismiss, "ended"); }
  return null;
}

const button = (label, fn) => {
  const b = document.createElement("button"); b.type = "button"; b.textContent = label;
  b.style.cssText = "margin:4px 4px 0 0;width:auto;line-height:20px;padding:0 10px;";
  b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); b.disabled = true; Promise.resolve(fn()).catch(e => { console.error(`${ID} | spell end`, e); b.disabled = false; }); });
  return b;
};

export function renderSpellEnd(message, html) {
  const f = message?.flags?.[ID]; if (!f || !html?.querySelector) return;
  if (f.spellEndAsk && html.style) { html.style.display = "none"; return; }
  const gm = game.user.isGM;
  let words = [], buttons = [];
  if (f.spellEnd) {
    words = endWords(f.spellEnd, { gm });
    if (gm && !f.spellEnd.undone && (f.spellEnd.changes ?? []).length) buttons.push(button("Undo", () => ask({ card: message.id, undo: true })));
  } else if (f.sustainCard) {
    const s = f.sustainCard;
    words = sustainWords(s.rows, { gm, caster: message.speaker?.alias ?? "" });
    if (mayAct(s.caster, game.user)) for (const r of s.rows ?? []) if (r.state === "ask") {
      buttons.push(button(`Sustain ${r.name}`, () => ask({ card: message.id, sustain: r.key })));
      buttons.push(button(`Dismiss ${r.name}`, () => ask({ card: message.id, dismiss: r.key })));
    }
  } else if (f.spellPick) {
    const p = f.spellPick;
    words = pickWords(p.kind, p.choices, p.picked);
    if (!p.picked && mayAct(p.caster, game.user)) for (const c of p.choices) buttons.push(button(c.name, () => ask({ card: message.id, pick: c.key })));
  } else return;
  html.querySelector(".acm-spellend")?.remove();
  if (!words.length) return;
  const box = document.createElement("div"); box.className = "acm-spellend";
  box.style.cssText = "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  for (const w of words) { const p = document.createElement("p"); p.style.margin = "0"; p.textContent = w; box.append(p); }
  for (const b of buttons) box.append(b);
  const content = html.querySelector(".message-content");
  if (content) { if (f.spellEnd || f.sustainCard) content.replaceChildren(); content.after(box); } else html.append(box);
}

/** The kind of a chat card for this feature: "sustain" | "dismiss" | null. */
export function spellActionKind(message) {
  const it = message?.item ?? null, o = message?.flags?.pf2e?.origin ?? null;
  return actionCardKind({ slug: it?.slug ?? null, origin: o?.uuid ?? null, source: it?._stats?.compendiumSource ?? it?.flags?.core?.sourceId ?? null, flavor: message?.flavor ?? "", content: message?.content ?? "" });
}

export function spellEndHooks() {
  Hooks.on("createChatMessage", (m, _o, userId) => {
    if (!isActiveGM()) return;
    const a = m.flags?.[ID]?.spellEndAsk;
    if (a) { const user = game.users.get(userId), turn = turnFor(a); later(async () => { await m.delete().catch(() => null); await doAsk(a, user, turn); }); return; }
    if (!spellEndsOn() || m.flags?.[ID]?.handled) return;
    const kind = spellActionKind(m); if (!kind) return;
    const user = game.users.get(userId), turn = m.actor ? castTurn(m.actor) : null;
    later(() => onActionCard(m, kind, { user, turn }));
  });
  Hooks.on("deleteItem", (item, options) => {
    if (!isActiveGM() || !spellEndsOn() || options?.[ID]?.raw || item.type !== "effect" || !String(item.slug ?? "").startsWith(SUSTAINING_PREFIX)) return;
    later(() => onReminderGone(item));
  });
  Hooks.on("pf2e.startTurn", (combatant) => { if (isActiveGM()) later(() => onTurnStart(combatant)); });
  Hooks.on("pf2e.endTurn", (combatant) => {
    if (!isActiveGM()) return;
    const combat = combatant?.parent ?? combatant?.combat, round = endedRound(combat, combatant?.id);   /* before the queue: combat.previous moves on */
    later(() => onTurnEnd(combatant, round));
  });
  Hooks.once("ready", () => { if (!isActiveGM()) return;
    for (const m of game.messages.contents.slice(-50)) { const a = m.flags?.[ID]?.spellEndAsk; if (!a) continue;
      const user = m.author; later(async () => { await m.delete().catch(() => null); await doAsk(a, user); }); } });
}
