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
import { isActiveGM, later, useTrust } from "./shared.mjs";
import { PLAYER_KEYS, ACTOR_KEYS, forgedKeys, forgedActorKeys, guardedPart, fingerprint, judge } from "./guardlogic.mjs";

const msgKeys = scope => Object.keys(scope ?? {}).filter(k => !PLAYER_KEYS.includes(k));
const partOfMessage = m => guardedPart(m.flags?.[ID], msgKeys(m.flags?.[ID]));
const partOfActor = a => guardedPart(a.flags?.[ID], ACTOR_KEYS);
const playerCard = m => !!m && !m.author?.isGM;
/* a world creature a player owns; an unlinked token's creature is left out of the record (its flags are partly its base actor's, and
   whether updateActor fires for it wasn't checked): the live guard still covers it */
const playerOwned = a => !!a?.hasPlayerOwner && !a.isToken;
const del = keys =>
  Object.fromEntries(
    keys.map(k => [`flags.${ID}.${k}`, new foundry.data.operators.ForcedDeletion()])
  ); /* v14: the -= form warns; a fresh one per write */

/* ---------- 1. live ---------- */

function stripForgedCard(message, scope, userId) {
  if (!game.user?.isGM || !scope || game.users.get(userId)?.isGM) return;
  const keys = forgedKeys(scope);
  if (!keys.length) return;
  console.warn(
    `${ID} | a card made or changed by a player's page carried this module's ${keys.join(", ")}: taken off (message ${message.id})`
  );
  try {
    message.updateSource(del(keys));
  } catch (e) {
    console.warn(`${ID} | forged card`, e);
  }
  if (isActiveGM())
    message
      .update(del(keys), {
        diff: false,
        [ID]: { guard: true },
      }) /* 0.13.4 test build 1: with diff the update found nothing to change (the page's own copy was already clean) and never reached the database */
      .catch(e => console.warn(`${ID} | forged card`, e));
}
function stripForgedActor(actor, scope, userId) {
  if (!game.user?.isGM || !scope || game.users.get(userId)?.isGM) return;
  const keys = forgedActorKeys(scope);
  if (!keys.length) return;
  console.warn(`${ID} | ${actor.name}: a player's page wrote this module's ${keys.join(", ")}: taken off`);
  try {
    actor.updateSource(del(keys));
  } catch (e) {
    console.warn(`${ID} | forged creature flags`, e);
  }
  if (isActiveGM())
    actor.update(del(keys), { diff: false, [ID]: { guard: true } }).catch(e => console.warn(`${ID} | forged creature flags`, e));
}

/* ---------- 2. the record ---------- */

/* The record is the world setting, read fresh each time (another GM page may have been the active one meanwhile), with this page's
   changes not yet saved laid over it; a save merges those changes into the setting as it is then (review 0.13.5, findings 4 and 6). */
const pending = new Map(); /* uuid -> fingerprint, or null to forget */
let saving = Promise.resolve(),
  queued = false;
const stored = () => {
  const r = game.settings.get(ID, "gmWrote") ?? {};
  return { seeded: !!r.seeded, docs: r.docs ?? {} };
};
const known = uuid => (pending.has(uuid) ? pending.get(uuid) : stored().docs[uuid]);
function save() {
  if (queued) return;
  queued = true;
  saving = saving
    .then(async () => {
      queued = false;
      if (!pending.size) return;
      const r = stored(),
        docs = { ...r.docs };
      for (const [u, fp] of pending) {
        if (fp == null) delete docs[u];
        else docs[u] = fp;
      }
      pending.clear();
      await game.settings.set(ID, "gmWrote", { seeded: r.seeded, docs });
    })
    .catch(e => console.warn(`${ID} | gmWrote`, e));
}
/** Note the doc's guarded data as a GM's page wrote it (or forget it when it holds none). Synchronous: two quick writes note in order. */
function note(uuid, part) {
  const fp = Object.keys(part).length ? fingerprint(part) : null;
  if ((known(uuid) ?? null) === fp) return;
  pending.set(uuid, fp);
  save();
}
const watchCard = (message, userId) => {
  if (isActiveGM() && playerCard(message) && game.users.get(userId)?.isGM) note(message.uuid, partOfMessage(message));
};
const watchActor = (actor, userId) => {
  if (isActiveGM() && playerOwned(actor) && game.users.get(userId)?.isGM) note(actor.uuid, partOfActor(actor));
};

/* cards whose data failed the load check this session (taken off, but an Undo must not run on what a page still holds) */
const failed = new Set();

/** On the active GM's page at load, first in the queue (before any request or sweep reads the data, review 0.13.5 finding 3): every
    player's card and player-owned creature checked against the record. */
async function checkAll() {
  const r = stored(),
    docs = [],
    seen = new Set(),
    fresh = {};
  for (const m of game.messages ?? []) if (playerCard(m)) docs.push([m, partOfMessage(m)]);
  for (const a of game.actors ?? []) if (playerOwned(a)) docs.push([a, partOfActor(a)]);
  let stripped = 0;
  for (const [doc, part] of docs) {
    if (!Object.keys(part).length) continue;
    const fp = fingerprint(part);
    if (!r.seeded) {
      fresh[doc.uuid] = fp;
      continue;
    }
    seen.add(doc.uuid);
    const j = judge(part, fp, known(doc.uuid));
    if (j.verdict === "ok") continue;
    stripped++;
    failed.add(doc.uuid);
    console.warn(
      `${ID} | ${doc.documentName} ${doc.uuid}: this module's ${j.keys.join(", ")} were written while no GM page was open: taken off`
    );
    await doc.update(del(j.keys), { diff: false, [ID]: { guard: true } }).catch(e => console.warn(`${ID} | guard`, e));
  }
  await saving;
  const now = stored();
  const keep = r.seeded
    ? Object.fromEntries(Object.entries(now.docs).filter(([u]) => seen.has(u) || pending.has(u)))
    : fresh; /* gone, or no guarded data any more */
  await game.settings.set(ID, "gmWrote", { seeded: true, docs: keep });
  if (stripped)
    ui.notifications?.warn(
      `Conditions Manager: data on ${stripped} card(s) or creature(s) was written while no GM was on, so it was taken off (see the console).`
    );
}

/** May an Undo or a GM's action trust this card's module data? Answered from the active GM's page's record (shared.mjs trusted()). A
    card a GM made is trusted; a player's card only when the record knows it (a fresh GM write is noted at once, before any click).
    Pages that are not the active GM's have no record to hand and leave it to that page (the Undo runs there). */
function trust(message) {
  if (!message || message.author?.isGM) return true;
  if (failed.has(message.uuid)) return false;
  if (!isActiveGM() || !stored().seeded) return true;
  const part = partOfMessage(message);
  return !Object.keys(part).length || known(message.uuid) === fingerprint(part);
}

export function guardSettings() {
  game.settings.register(ID, "gmWrote", { scope: "world", config: false, type: Object, default: {} });
}

/** Registered before every other chat and actor hook of this module (main.mjs), so the queued jobs read the cleaned data. */
export function guardHooks() {
  useTrust(trust);
  Hooks.on("createChatMessage", (message, options, userId) => {
    stripForgedCard(message, message.flags?.[ID], userId);
    watchCard(message, userId);
  });
  Hooks.on("updateChatMessage", (message, changes, options, userId) => {
    stripForgedCard(message, changes?.flags?.[ID], userId);
    if (changes?.flags?.[ID] !== undefined) watchCard(message, userId);
  });
  Hooks.on("deleteChatMessage", message => {
    if (isActiveGM() && known(message.uuid) != null) {
      pending.set(message.uuid, null);
      save();
    }
  });
  Hooks.on("updateActor", (actor, changes, options, userId) => {
    stripForgedActor(actor, changes?.flags?.[ID], userId);
    if (changes?.flags?.[ID] !== undefined) watchActor(actor, userId);
  });
  Hooks.once("ready", () => {
    if (isActiveGM()) later(checkAll, "the guard's load check").catch(e => console.error(`${ID} | guard check`, e));
  });
}
