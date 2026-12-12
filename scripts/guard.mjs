/* The guard on this module's data in documents a player can write (private review CMS-1: 0.13.4 for live changes; 0.13.5 for what was
   written while no GM page was open, and for the creature flags that drive a GM's later action).
   1. Live: a change a player's page makes to this module's card data (outside guardlogic's PLAYER_KEYS), or to a creature's ACTOR_KEYS,
      is taken off again on every GM page at once and for good by the active GM's page.
   2. A record of what a GM wrote: the active GM's page keeps, for every player's card and player-owned creature that carries guarded
      module data, a fingerprint of that data as a GM's page last wrote it (the world setting `gmWrote`, which only a GM can write).
      When the active GM's page loads, any such data whose fingerprint doesn't match was written while no GM page was open: it is taken
      off, and an Undo never runs on it (shared.mjs trusted()). The first load with this version records what is there (nothing to
      compare yet). */
import { ID } from "./effect.mjs";
import { isActiveGM, useTrust } from "./shared.mjs";
import { PLAYER_KEYS, ACTOR_KEYS, forgedKeys, forgedActorKeys, guardedPart, canonical, judge } from "./guardlogic.mjs";

const msgKeys = scope => Object.keys(scope ?? {}).filter(k => !PLAYER_KEYS.includes(k));
const partOfMessage = m => guardedPart(m.flags?.[ID], msgKeys(m.flags?.[ID]));
const partOfActor = a => guardedPart(a.flags?.[ID], ACTOR_KEYS);
const playerCard = m => !!m && !m.author?.isGM;
const playerOwned = a => !!a?.hasPlayerOwner;
const del = keys => Object.fromEntries(keys.map(k => [`flags.${ID}.${k}`, new foundry.data.operators.ForcedDeletion()]));   /* v14: the -= form warns; a fresh one per write */

/** A short fingerprint of the guarded data: SHA-256 where the page has it (https or localhost), else FNV-1a (only for plain http). */
async function fingerprint(part) {
  const text = canonical(part);
  try { const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)); return [...new Uint8Array(buf).slice(0, 12)].map(b => b.toString(16).padStart(2, "0")).join(""); }
  catch { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return `f${h.toString(16)}`; }
}

/* ---------- 1. live ---------- */

function stripForgedCard(message, scope, userId) {
  if (!game.user?.isGM || !scope || game.users.get(userId)?.isGM) return;
  const keys = forgedKeys(scope); if (!keys.length) return;
  console.warn(`${ID} | a card made or changed by a player's page carried this module's ${keys.join(", ")}: taken off (message ${message.id})`);
  try { message.updateSource(del(keys)); } catch (e) { console.warn(`${ID} | forged card`, e); }
  if (isActiveGM()) message.update(del(keys), { diff: false, [ID]: { guard: true } })   /* 0.13.4 test build 1: with diff the update found nothing to change (the page's own copy was already clean) and never reached the database */
    .catch(e => console.warn(`${ID} | forged card`, e));
}
function stripForgedActor(actor, scope, userId) {
  if (!game.user?.isGM || !scope || game.users.get(userId)?.isGM) return;
  const keys = forgedActorKeys(scope); if (!keys.length) return;
  console.warn(`${ID} | ${actor.name}: a player's page wrote this module's ${keys.join(", ")}: taken off`);
  try { actor.updateSource(del(keys)); } catch (e) { console.warn(`${ID} | forged creature flags`, e); }
  if (isActiveGM()) actor.update(del(keys), { diff: false, [ID]: { guard: true } }).catch(e => console.warn(`${ID} | forged creature flags`, e));
}

/* ---------- 2. the record ---------- */

let record = null;   /* { seeded: bool, docs: { uuid: fingerprint } }: this page's copy (the active GM's page keeps it) */
let saving = Promise.resolve(), dirty = false;
const load = () => { if (!record) { const r = game.settings.get(ID, "gmWrote") ?? {}; record = { seeded: !!r.seeded, docs: { ...(r.docs ?? {}) } }; } return record; };
function save() {
  if (dirty) return; dirty = true;
  saving = saving.then(() => new Promise(r => setTimeout(r, 300))).then(async () => { dirty = false; await game.settings.set(ID, "gmWrote", { seeded: record.seeded, docs: record.docs }); })
    .catch(e => console.warn(`${ID} | gmWrote`, e));
}
/** Note the doc's guarded data as a GM's page wrote it (or forget it when it holds none). */
async function note(uuid, part) {
  const rec = load();
  if (!Object.keys(part).length) { if (rec.docs[uuid]) { delete rec.docs[uuid]; save(); } return; }
  const fp = await fingerprint(part); if (rec.docs[uuid] !== fp) { rec.docs[uuid] = fp; save(); }
}
const watchCard = (message, userId) => { if (isActiveGM() && playerCard(message) && game.users.get(userId)?.isGM) note(message.uuid, partOfMessage(message)).catch(e => console.warn(`${ID} | gmWrote`, e)); };
const watchActor = (actor, userId) => { if (isActiveGM() && playerOwned(actor) && game.users.get(userId)?.isGM) note(actor.uuid, partOfActor(actor)).catch(e => console.warn(`${ID} | gmWrote`, e)); };

/** On the active GM's page at load: every player's card and player-owned creature checked against the record. */
async function checkAll() {
  const rec = load(), seen = new Set();
  const docs = [];
  for (const m of game.messages ?? []) if (playerCard(m)) docs.push([m, partOfMessage(m)]);
  const actors = new Map(); for (const a of game.actors ?? []) actors.set(a.uuid, a);
  for (const sc of game.scenes ?? []) for (const t of sc.tokens ?? []) if (!t.actorLink && t.actor) actors.set(t.actor.uuid, t.actor);
  for (const a of actors.values()) if (playerOwned(a)) docs.push([a, partOfActor(a)]);
  let stripped = 0;
  for (const [doc, part] of docs) {
    if (!Object.keys(part).length) continue;
    seen.add(doc.uuid);
    const fp = await fingerprint(part);
    if (!rec.seeded) { rec.docs[doc.uuid] = fp; continue; }
    const j = judge(part, fp, rec.docs[doc.uuid]); if (j.verdict === "ok") continue;
    stripped++;
    console.warn(`${ID} | ${doc.documentName} ${doc.uuid}: this module's ${j.keys.join(", ")} were written while no GM page was open: taken off`);
    await doc.update(del(j.keys), { diff: false, [ID]: { guard: true } }).catch(e => console.warn(`${ID} | guard`, e));
  }
  for (const u of Object.keys(rec.docs)) if (!seen.has(u)) delete rec.docs[u];   /* gone, or no guarded data any more */
  rec.seeded = true;
  await game.settings.set(ID, "gmWrote", { seeded: true, docs: rec.docs });
  if (stripped) ui.notifications?.warn(`Conditions Manager: data on ${stripped} card(s) or creature(s) was written while no GM was on, so it was taken off (see the console).`);
}

/** May an Undo or a GM's action trust this card's module data? Answered from the active GM's page's record (shared.mjs trusted()). A
    card a GM made is trusted; a player's card only when the record knows it (a fresh GM write is noted at once, before any click).
    Pages that are not the active GM's have no record to hand and leave it to that page (the Undo runs there). */
function trust(message) {
  if (!message || message.author?.isGM) return true;
  if (!isActiveGM() || !record?.seeded) return true;
  return !Object.keys(partOfMessage(message)).length || !!record.docs[message.uuid];
}

export function guardSettings() {
  game.settings.register(ID, "gmWrote", { scope: "world", config: false, type: Object, default: {} });
}

/** Registered before every other chat and actor hook of this module (main.mjs), so the queued jobs read the cleaned data. */
export function guardHooks() {
  useTrust(trust);
  Hooks.on("createChatMessage", (message, options, userId) => { stripForgedCard(message, message.flags?.[ID], userId); watchCard(message, userId); });
  Hooks.on("updateChatMessage", (message, changes, options, userId) => { stripForgedCard(message, changes?.flags?.[ID], userId); if (changes?.flags?.[ID] !== undefined) watchCard(message, userId); });
  Hooks.on("deleteChatMessage", (message) => { if (isActiveGM() && record?.docs?.[message.uuid]) { delete record.docs[message.uuid]; save(); } });
  Hooks.on("updateActor", (actor, changes, options, userId) => { stripForgedActor(actor, changes?.flags?.[ID], userId); if (changes?.flags?.[ID] !== undefined) watchActor(actor, userId); });
  Hooks.once("ready", () => { if (isActiveGM()) checkAll().catch(e => console.error(`${ID} | guard check`, e)); });
}
