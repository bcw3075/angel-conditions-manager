/* First aid, help with persistent damage, and "spend an Interact action to end it" (0.13.1, audit rows D6 and D7). Administer
   First Aid's result is done by the rules (stabilize: dying ends or goes up by 1; stop bleeding: an assisted recovery at DC 10, or the
   bleed's damage at once on a critical failure). A persistent damage card gets help buttons (an extra recovery flat check, DC 15, or 10
   for particularly fitting help; once a round per condition). A spell save result that says its creature can Interact to end a
   condition gets a button on the save card for that creature's players and the GM. Every ending goes through the source record's one
   lowering path; the GM has an Undo. Automatic work runs on the active GM's page. */
import { ID } from "./effect.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { degreeOf } from "./afterlogic.mjs";
import { degreeFrom } from "./counteractlogic.mjs";
import { firstAidKind, assistDC, flatPassed, helpWords, interactLabel, formulaAverage } from "./helplogic.mjs";
import { copiesOf, lowerCondition, restoreLowered } from "./sources.mjs";
import { asRaw } from "./lowering.mjs";
import { stabilized, hurt, undoDying } from "./dying.mjs";

const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
export const helpsOn = () => { try { return game.settings.get(ID, "helps"); } catch { return false; } };
let later = job => job();
export const useHelpQueue = q => { later = q; };
const tokenOf = actor => actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const bleedsOf = actor => (actor?.itemTypes?.condition ?? []).filter(c => c.slug === "persistent-damage" && c.system?.persistent?.damageType === "bleed");

/* ---------- Administer First Aid ---------- */

/** A first aid check's card: "stabilize" | "stop-bleeding" | null. */
export function firstAidCard(message) {
  const ctx = message?.flags?.pf2e?.context;
  if (!helpsOn() || ctx?.type !== "skill-check" || ownedElsewhere(message)) return null;
  return firstAidKind(ctx.options ?? []);
}

async function patientOf(message) {
  const ctx = message.flags?.pf2e?.context;
  const t = ctx?.target?.token ? await fromUuid(ctx.target.token).catch(() => null) : null;
  if (t?.actor) return { actor: t.actor, token: t };
  const a = ctx?.target?.actor ? await fromUuid(ctx.target.actor).catch(() => null) : null;
  if (a) return { actor: a, token: tokenOf(a) };
  const s = (message.flags?.[ID]?.targets ?? [])[0]; const st = s ? await fromUuid(s).catch(() => null) : null;
  return st?.actor ? { actor: st.actor, token: st } : null;
}

/** Act on a first aid card (active GM, queued). A hero point's reroll (a new card) acts again; PF2e deletes the first card. */
export async function handleFirstAid(message, kind = firstAidCard(message)) {
  if (!isActiveGM() || !kind || message.flags?.[ID]?.help) return null;
  const p = await patientOf(message);
  let set = rec => message.update({ [`flags.${ID}.help`]: rec }).then(() => rec);
  if (!p) return set({ kind, rows: [{ state: "gm", name: message.actor?.name ?? "Someone", why: "No creature was targeted.", hidden: true }] });
  const { actor, token } = p, name = token?.name ?? actor.name, hidden = !!token?.hidden, ctx = message.flags.pf2e.context;
  /* review B1: a hero point's reroll puts the first result back first (its damage on a critical failure stays: PF2e's own Undo has it) */
  if (ctx.isReroll) await undoLastFirstAid(actor, message.actor);
  const done = rec => actor.update({ [`flags.${ID}.lastFirstAid`]: { card: message.id, by: message.actor?.uuid ?? null, kind, dying: (rec.rows ?? []).map(r => r.card).filter(Boolean), changes: rec.changes ?? [] } }).catch(() => null).then(() => rec);
  const set0 = set; set = rec => set0(rec).then(done);
  let degree = degreeOf(ctx.outcome);
  if (kind === "stabilize") {
    if (!actor.getCondition?.("dying")) return set({ kind, actor: actor.uuid, rows: [{ state: "not dying", name, hidden }] });
    /* test build 2 (live): PF2e's Administer First Aid card has no DC; the rules give it: 5 + the creature's recovery check DC (10 + dying) */
    if (degree == null) { const roll = message.rolls?.[0], d = Number(actor.getCondition("dying")?.value ?? 1), rdc = Number(actor.system?.attributes?.dying?.recoveryDC ?? 10);
      if (roll) degree = degreeFrom(roll.total, roll.dice?.[0]?.total, 5 + rdc + d); }
    if (degree == null) return set({ kind, actor: actor.uuid, rows: [{ state: "gm", name, why: "The check had no DC.", hidden: true }] });
    if (degree >= 2) { const card = await stabilized(actor); return set({ kind, actor: actor.uuid, rows: [{ state: "stabilized", name, hidden, card: card?.id ?? null }] }); }
    if (degree === 0) { const card = await hurt(actor, {}); return set({ kind, actor: actor.uuid, rows: [{ state: "worse", name, hidden, card: card?.id ?? null }] }); }
    return set({ kind, actor: actor.uuid, rows: [] });
  }
  const bleed = bleedsOf(actor).sort((a, b) => formulaAverage(b.system?.persistent?.formula) - formulaAverage(a.system?.persistent?.formula))[0];   /* review B11: the worst bleed by its average */
  if (!bleed) return set({ kind, actor: actor.uuid, rows: [{ state: "no bleed", name, hidden }] });
  /* "The DC is usually the DC of the effect that caused the bleed": the card's own DC, else the bleed's remembered one */
  if (degree == null) { const dc = bleed.flags?.[ID]?.dc?.dc; const roll = message.rolls?.[0]; if (dc && roll) degree = degreeFrom(roll.total, roll.dice?.[0]?.total, dc); }
  if (degree == null) return set({ kind, actor: actor.uuid, bleed: bleed.id, rows: [{ state: "gm", name, why: "The bleed's DC isn't known.", hidden: true }], ask: true });
  return set({ kind, actor: actor.uuid, bleed: bleed.id, ...(await stopBleeding(actor, bleed, degree, { name, hidden })) });
}

/** The first aid result a reroll replaces: its dying cards undone, its ended bleed put back. */
async function undoLastFirstAid(actor, healer) {
  const last = actor.flags?.[ID]?.lastFirstAid; if (!last || (healer && last.by && last.by !== healer.uuid)) return;
  for (const id of last.dying ?? []) { const m = game.messages.get(id); if (m) await undoDying(m).catch(() => null); }
  if ((last.changes ?? []).length) await asRaw(actor, () => restoreLowered(actor, last.changes)).catch(() => null);
  await actor.update({ [`flags.${ID}.-=lastFirstAid`]: null }).catch(() => null);
}

/** Stop Bleeding by degree: success, an assisted recovery at DC 10; critical failure, the bleed's damage at once. */
async function stopBleeding(actor, bleed, degree, { name, hidden }) {
  if (degree >= 2) return assisted(actor, bleed, 10, { name, hidden, why: "Administer First Aid" });
  if (degree === 0) {
    const formula = bleed.system?.persistent?.formula ?? "1";
    /* 0.13.2 live test: a plain "[bleed]" roll is persistent by its type, so applyDamage made a second bleed instead of dealing it;
       PF2e's own turn-end roll is "[persistent,bleed]" evaluated with evaluatePersistent (its ConditionPF2e prepare) */
    const DR = CONFIG.Dice.rolls.find(r => r.name === "DamageRoll") ?? Roll;
    const roll = await new DR(`(${formula})[persistent,bleed]`, {}, { evaluatePersistent: true }).evaluate();
    /* PF2e's applyDamage posts its own damage-taken card, with its own Undo */
    await actor.applyDamage({ damage: roll, token: tokenOf(actor), item: bleed, rollOptions: new Set(actor.getSelfRollOptions?.() ?? []) });
    return { rows: [{ state: "bled", name, what: bleed.name, hidden, amount: roll.total }] };
  }
  return { rows: [] };
}

/** An extra recovery flat check on a persistent damage, at a DC. Answers { rows, changes }. */
async function assisted(actor, cond, dc, { name, hidden, why }) {
  const roll = await new Roll("1d20").evaluate();
  await ChatMessage.implementation.create({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `${cond.name}: assisted recovery flat check, DC ${dc} (${why})`, rolls: [roll],
    flags: { [ID]: { handled: true } },   /* code review CM-7 (0.13.4): the module's own card, left alone by every feature */
    ...(hidden ? { whisper: game.users.filter(u => u.isGM).map(u => u.id) } : {}) });
  const die = roll.total, row = { name, what: cond.name, die, dc, hidden };
  if (!flatPassed(die, dc)) return { rows: [{ ...row, state: "goes on" }], changes: [] };
  const low = await lowerCondition(actor, "persistent-damage", Infinity, { only: [cond.id] });
  if (low.blocked && low.blocked !== "none") return { rows: [{ ...row, state: "held", why: low.why }], changes: [] };
  return { rows: [{ ...row, state: "stopped" }], changes: low.changes ?? [] };
}

/** The GM answers a first aid card whose DC wasn't known ("success" or "critfail"). */
export async function gmFirstAid(message, how) {
  const rec = message?.flags?.[ID]?.help; if (!isActiveGM() || !rec?.ask || rec.undone) return null;
  const actor = await fromUuid(rec.actor).catch(() => null), bleed = actor?.items?.get(rec.bleed); if (!bleed) return null;
  const tok = tokenOf(actor), done = await stopBleeding(actor, bleed, how === "success" ? 2 : 0, { name: tok?.name ?? actor.name, hidden: !!tok?.hidden });
  return message.update({ [`flags.${ID}.help`]: { ...rec, ask: false, rows: done.rows, changes: done.changes ?? [] } });
}

/* ---------- help with persistent damage ---------- */

/** A persistent damage turn card's condition (still on), or null. */
const persistentOf = message => {
  if (message?.flags?.[ID]?.turnApplied !== "damage") return null;
  const c = fromUuidSync(message.flags?.pf2e?.origin?.uuid ?? "", { strict: false });
  return c?.isOfType?.("condition") && c.actor?.items?.has(c.id) ? c : null;
};
/* review B9: out of a fight, once per persistent damage card */
const roundKey = message => game.combat?.started ? `${game.combat.id}:${game.combat.round}` : `card:${message?.id ?? ""}`;

/** Help a creature recover from persistent damage: an extra flat check (fitting: DC 10), once a round per condition (active GM). */
export async function helpRecover(message, fitting, userId = null) {
  const cond = persistentOf(message); if (!isActiveGM() || !cond || !helpsOn()) return null;
  const actor = cond.actor, key = roundKey(message);
  const user = game.users.get(userId);
  if (user && !user.isGM && (tokenOf(actor)?.hidden || fitting)) return null;   /* review B6/B7: a hidden creature, and fitting help, are the GM's */
  if (cond.flags?.[ID]?.assisted === key) return null;
  await cond.update({ [`flags.${ID}.assisted`]: key });
  const tok = tokenOf(actor), dc = assistDC(fitting);
  const who = game.users.get(userId)?.character?.name ?? game.users.get(userId)?.name ?? "help";
  const done = await assisted(actor, cond, dc, { name: tok?.name ?? actor.name, hidden: !!tok?.hidden, why: fitting ? "particularly fitting help" : "help" });
  const card = await ChatMessage.implementation.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<p>Assisted recovery for ${esc(tok?.name ?? actor.name)} (${esc(who)}).</p>`,
    whisper: tok?.hidden ? game.users.filter(u => u.isGM).map(u => u.id) : [],
    flags: { [ID]: { handled: true, help: { kind: "assist", actor: actor.uuid, rows: done.rows, changes: done.changes ?? [] } } } });
  return card;
}

/* ---------- Interact to end (spell save rows) ---------- */

/** A spell save row's Interact (active GM): counts the actions; the last one ends (or lowers) that row's copy. */
export async function interactStep(message, slot, i) {
  const entry = message?.flags?.[ID]?.spellSaves?.[slot], row = entry?.rows?.[i];
  if (!isActiveGM() || !row?.interact || row.interact.ended || entry.undone || entry.replaced) return null;   /* review B5 */
  const actor = await fromUuid(row.actor).catch(() => null); if (!actor) return null;
  const x = row.interact, done = (x.done ?? 0) + 1;
  const path = `flags.${ID}.spellSaves.${slot}.rows`;
  const rows = foundry.utils.deepClone(entry.rows);
  if (done < x.n) { rows[i].interact = { ...x, done }; return message.update({ [path]: rows }); }
  const ids = copiesOf(actor, row.cond).filter(c => (row.effect && c.giver?.id === row.effect) || c.id === row.made || c.id === row.raised).map(c => c.id);
  if (!ids.length) { rows[i].interact = { ...x, done, ended: true, gone: true }; return message.update({ [path]: rows }); }
  const low = await lowerCondition(actor, row.cond, x.by ?? Infinity, { only: ids });
  rows[i].interact = { ...x, done, ended: true, from: low.from, to: low.to, held: low.blocked && low.blocked !== "none" ? (low.why ?? "held") : null, changes: low.changes ?? [] };
  return message.update({ [path]: rows });
}

/** The GM's Undo of an Interact. */
export async function undoInteract(message, slot, i) {
  const entry = message?.flags?.[ID]?.spellSaves?.[slot], row = entry?.rows?.[i]; if (!game.user.isGM || !row?.interact?.ended) return false;
  const actor = await fromUuid(row.actor).catch(() => null); if (!actor) return false;
  await asRaw(actor, () => restoreLowered(actor, row.interact.changes ?? []));
  const rows = foundry.utils.deepClone(entry.rows); rows[i].interact = { ...row.interact, ended: false, undone: false, done: 0, changes: [] };
  await message.update({ [`flags.${ID}.spellSaves.${slot}.rows`]: rows });
  return true;
}

/* ---------- the GM's Undo of a help card ---------- */
export async function undoHelp(message) {
  const rec = message?.flags?.[ID]?.help; if (!game.user.isGM || !rec || rec.undone || !(rec.changes ?? []).length) return false;
  const actor = await fromUuid(rec.actor).catch(() => null); if (!actor) return false;
  await message.update({ [`flags.${ID}.help.undone`]: true });
  await asRaw(actor, () => restoreLowered(actor, rec.changes));
  return true;
}

/* ---------- asks from players, rendering, hooks ---------- */

async function ask(message, what) {
  if (isActiveGM()) return later(() => doAsk(message, what, game.user.id));
  return ChatMessage.implementation.create({ content: "<p>A help request, for the GM's page.</p>", whisper: game.users.filter(u => u.isGM).map(u => u.id),
    flags: { [ID]: { helpAsk: { card: message.id, ...what } } } });
}
async function doAsk(message, what, userId) {
  const user = game.users.get(userId);
  if (what.recover != null) return helpRecover(message, !!what.recover, userId);
  if (what.interact) { const { slot, i } = what.interact, row = message.flags?.[ID]?.spellSaves?.[slot]?.rows?.[i];
    const a = row?.actor ? await fromUuid(row.actor).catch(() => null) : null;
    if (user?.isGM || a?.testUserPermission?.(user, "OWNER")) return interactStep(message, slot, i); return null; }
  if (what.firstAid && user?.isGM) return gmFirstAid(message, what.firstAid);
  return null;
}

const button = (label, fn) => {
  const b = document.createElement("button"); b.type = "button"; b.textContent = label;
  b.style.cssText = "margin:4px 4px 0 0;width:auto;line-height:20px;padding:0 10px;";
  b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); b.disabled = true; Promise.resolve(fn()).catch(e => { console.error(`${ID} | help`, e); b.disabled = false; }); });
  return b;
};
const boxOf = (html, cls) => { html.querySelector(`.${cls}`)?.remove(); const box = document.createElement("div"); box.className = cls;
  box.style.cssText = "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);"; return box; };
const place = (html, box) => { const content = html.querySelector(".message-content"); if (content) content.after(box); else html.append(box); };
const line = (box, text) => { const p = document.createElement("p"); p.style.margin = "0"; p.textContent = text; box.append(p); };

export function renderHelp(message, html) {
  if (!html?.querySelector) return;
  if (message?.flags?.[ID]?.helpAsk && html.style) { html.style.display = "none"; return; }
  const gm = game.user.isGM;
  const rec = message?.flags?.[ID]?.help;
  if (rec) {
    const box = boxOf(html, "acm-help");
    for (const w of helpWords(rec, { gm })) line(box, w);
    if (gm && rec.ask && !rec.undone) { box.append(button("It succeeded", () => ask(message, { firstAid: "success" }))); box.append(button("Critical failure", () => ask(message, { firstAid: "critfail" }))); }
    if (gm && !rec.undone && (rec.changes ?? []).length) box.append(button("Undo", () => later(() => undoHelp(message))));
    if (box.childElementCount) place(html, box);
  }
  /* help buttons on a persistent damage card, for anyone at the table (an ally helps), while the condition lasts and wasn't helped this round */
  const cond = helpsOn() ? persistentOf(message) : null;
  if (cond && cond.flags?.[ID]?.assisted !== roundKey(message) && !(tokenOf(cond.actor)?.hidden && !gm)) {
    const box = boxOf(html, "acm-assist");
    box.append(button("Help: recovery check (DC 15)", () => ask(message, { recover: 0 })));
    /* review B6: whether help is particularly fitting is the GM's call */
    if (gm) box.append(button("Fitting help (DC 10)", () => ask(message, { recover: 1 })));
    place(html, box);
  }
  /* Interact buttons on a spell save card's rows */
  const saves = message?.flags?.[ID]?.spellSaves;
  if (saves && helpsOn()) {
    const box = boxOf(html, "acm-interact");
    for (const [slot, entry] of Object.entries(saves)) {
      if (entry?.undone || entry?.replaced) continue;
      (entry.rows ?? []).forEach((r, i) => {
        if (!r.interact || (r.hidden && !gm)) return;
        const owner = gm || fromUuidSync(r.actor, { strict: false })?.testUserPermission?.(game.user, "OWNER");
        if (r.interact.ended) {
          line(box, r.interact.gone ? `${r.name}: ${r.cond} is already gone.` : r.interact.held ? `${r.name}: ${r.cond} is held${gm ? ` (${r.interact.held})` : ""}.` : `${r.name}: ${r.cond} ${r.interact.to === 0 ? "ends" : `goes from ${r.interact.from} to ${r.interact.to}`} (an Interact).`);
          if (gm && (r.interact.changes ?? []).length) box.append(button(`Undo the Interact (${r.name})`, () => later(() => undoInteract(message, slot, i))));
        } else if (owner) box.append(button(`${r.name}: ${interactLabel(r.interact, r.interact.done ?? 0)}`, () => ask(message, { interact: { slot, i } })));
        else if (r.interact.done) line(box, `${r.name}: Interact ${r.interact.done} of ${r.interact.n} on ${r.cond}.`);
      });
    }
    if (box.childElementCount) place(html, box);
  }
}

export function helpHooks() {
  Hooks.on("createChatMessage", (m, _o, userId) => {
    if (!isActiveGM()) return;
    const a = m.flags?.[ID]?.helpAsk;
    if (a) { const card = game.messages.get(a.card); later(async () => { await m.delete().catch(() => null); if (card) await doAsk(card, a, userId); }); return; }   /* review B4 */
    const kind = firstAidCard(m); if (kind) later(() => handleFirstAid(m, kind));
  });
  Hooks.once("ready", () => { if (!isActiveGM()) return;
    for (const m of game.messages.contents.slice(-50)) { const a = m.flags?.[ID]?.helpAsk; if (!a) continue;
      const card = game.messages.get(a.card), by = m.author?.id; later(async () => { await m.delete().catch(() => null); if (card) await doAsk(card, a, by); }); } });
  /* the help buttons follow the condition: a card is drawn again when it is helped or ends */
  for (const h of ["updateItem", "deleteItem"]) Hooks.on(h, (item) => {
    if (item?.slug !== "persistent-damage") return;
    for (const m of game.messages.contents.slice(-30)) if (m.flags?.pf2e?.origin?.uuid === item.uuid) ui.chat?.updateMessage?.(m);
  });
}
