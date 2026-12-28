/* Helpers every feature shares, on the Foundry side (code review CM-8, CM-2, CM-10, CM-14, CM-6, 0.13.5). One copy each, so a fix
   reaches every feature: the active GM test, the one job queue, escaping, a creature's token, a card button, a uuid read that never
   throws, PF2e's damage roll class, the creatures a sweep looks through, a request to the active GM's page and the one Undo wrapper. */
import { ID, escHTML } from "./effect.mjs";
import { PLAYER_KEYS, OLD_REQUEST_KEYS } from "./guardlogic.mjs";

/** Is this page the active GM's (where all automatic work runs)? */
export const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;

/** HTML escaping, the one copy (effect.mjs holds it so the pure files can use it too). */
export const esc = escHTML;

/** The GMs' user ids (for whispers). */
export const gmIds = () => game.users.filter(u => u.isGM).map(u => u.id);

/** A creature's token: its own (an unlinked token's actor), else its first active one. */
export const tokenOf = actor => {
  if (!actor) return null;
  if (actor.token) return actor.token;
  const open = actor.getActiveTokens?.(false, true) ?? [];
  /* 0.14.11: in a fight, the token that fights: the GM's page may be looking at another scene, or at a second token of the same hero */
  const fights = [...(game.combats ?? [])].filter(c => c.started && c !== game.combat);
  if (game.combat?.started) fights.unshift(game.combat);
  const tokens = fights.map(c => ({ c, t: c.combatants?.find?.(x => x.actor === actor)?.token })).filter(x => x.t);
  /* a fight somebody forgot to end on another scene doesn't count: the fight in view, one with a token in view, one that moved lately */
  const recent = c => Date.now() - (c._stats?.modifiedTime ?? Date.now()) < 3 * 60 * 60 * 1000;
  return (tokens.find(x => x.c === game.combat) ?? tokens.find(x => open.some(o => o.id === x.t.id)) ?? tokens.find(x => recent(x.c)))?.t ?? open[0] ?? null;
};

/** The creature behind the first of these uuids that still answers (0.14.11): a token first, then its actor, since the token may be off the
    scene by the time an Undo is pressed. */
export async function creatureOf(...uuids) {
  for (const u of uuids) {
    const doc = u ? await fromUuid(u).catch(() => null) : null,
      actor = doc?.actor ?? doc;
    if (actor?.items) return actor;
  }
  return null;
}

/** Whether a token (document) or an actor is still in the world: a window or a row may outlive its creature (0.14.6). */
export function stillHere(t) {
  if (!t) return false;
  const token = t.documentName === "Token" ? t : t.isToken ? t.token : null;
  if (token) return !!token.actor && !!token.parent?.tokens?.get(token.id);
  return !!game.actors?.get(t.id);
}

/** A document by uuid without a throw (code review CM-14): `fromUuidSync` throws for some uuids (a compendium not loaded, a malformed
    one); this answers null instead. */
export const docSync = uuid => {
  if (!uuid) return null;
  try {
    return fromUuidSync(uuid, { strict: false }) ?? null;
  } catch {
    return null;
  }
};

/** Did a flat check lose this card's attack? The attacker's own check (`lost`), or the one against its target (`blocked`: concealed,
    hidden, 0.14.4). A Strike lost to one is a miss, and strikes no mirror image. */
export const lostToFlat = message => {
  const flat = message?.flags?.[ID]?.flat;
  return !!flat && (!!flat.lost || (flat.blocked ?? []).includes(message.flags?.pf2e?.context?.target?.token));
};

/** PF2e's DamageRoll class (code review CM-6): warned once, in the console and to the GM, when PF2e no longer registers it. */
let rollWarned = false;
export function damageRollClass() {
  const c = CONFIG.Dice?.rolls?.find(r => r.name === "DamageRoll") ?? null;
  if (!c && !rollWarned) {
    rollWarned = true;
    console.error(`${ID} | PF2e's DamageRoll class was not found: damage this module rolls is skipped`);
    if (game.user?.isGM)
      ui.notifications?.error(
        "Conditions Manager: PF2e's damage roll was not found (a PF2e update?). Damage it would roll is skipped; tell the module's author."
      );
  }
  return c;
}

/** PF2e's damage-taken card for this creature that appeared after `before` (a set of message ids read before applyDamage). Code review
    CM-6: matched on the creature, newest first, among the newest few cards. */
export const damageCardAfter = (before, actor) =>
  game.messages.contents
    .slice(-8)
    .reverse()
    .find(
      m => !before.has(m.id) && m.flags?.pf2e?.context?.type === "damage-taken" && m.flags?.pf2e?.appliedDamage?.uuid === actor?.uuid
    ) ?? null;

/** A card's button: stops the click going further, is disabled while its job runs, and comes back when the job fails (or, with
    `again`, whenever it ends: for a button that can be pressed more than once, like a Save). */
export function button(label, fn, { title = null, again = false, style = "margin:4px 4px 0 0;", what = "button", data = null } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "acm-button";
  b.textContent = label;
  if (title) b.title = title;
  if (data) for (const [k, v] of Object.entries(data)) b.dataset[k] = v;
  b.style.cssText = `${style}width:auto;line-height:20px;padding:0 10px;`;
  b.addEventListener("click", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    b.disabled = true;
    const run = Promise.resolve().then(fn);
    if (again)
      run
        .catch(e => console.error(`${ID} | ${what}`, e))
        .finally(() => {
          b.disabled = false;
        });
    else
      run.catch(e => {
        console.error(`${ID} | ${what}`, e);
        b.disabled = false;
      });
  });
  return b;
}

/** The creatures a sweep looks through (code review CM-10): the world's creatures, every token on every scene (an unlinked token on a
    scene nobody is viewing too), and every fight's combatants, once each by actor uuid; a token on the viewed scene wins over one
    elsewhere. Answers [{ actor, token }] (token: a TokenDocument, or null for a world actor with no token on any scene). */
export function actorsAround() {
  const out = new Map(),
    add = (actor, token) => {
      if (!actor?.uuid) return;
      const had = out.get(actor.uuid);
      if (!had || (token && !had.token) || token?.parent === canvas?.scene)
        out.set(actor.uuid, { actor, token: token ?? had?.token ?? null });
    };
  for (const a of game.actors ?? []) add(a, null);
  for (const sc of game.scenes ?? []) for (const t of sc.tokens ?? []) add(t.actor, t);
  for (const c of game.combats ?? []) for (const x of c.combatants ?? []) add(x.actor, x.token);
  return [...out.values()];
}

/* ---------- troops ---------- */

/** The troop a token is part of (PF2e 8.7: a troop stands on the map as up to four tokens, each with its own unlinked actor, that share
    their hit points; one of them is in the fight), or null. */
export const troopOf = token => (token?.document ?? token)?.flags?.pf2e?.troop?.id ?? null;
/** Are these two tokens parts of one troop (or the same token)? */
export const sameTroop = (a, b) => !!a && !!b && (a.id === b.id || (troopOf(a) != null && troopOf(a) === troopOf(b)));
/** One token a creature: the first of each troop's. */
export const oncePerTroop = tokens => tokens.filter((t, i) => troopOf(t) == null || tokens.findIndex(x => sameTroop(x, t)) === i);

/** Is this token's turn that combatant's? A troop's combatant names no token (PF2e gives it the troop's id only), and any of its tokens counts. */
export const isTurnOf = (combatant, token) => !!token && (combatant?.tokenId === token.id || sameTroop(combatant?.token, token));
/** Whose turn it is, as the id a held-over effect keeps for this token: the token's own when it is its turn, else the combatant's. */
export const turnId = (combatant, token) => (isTurnOf(combatant, token) ? token.id : (combatant?.token?.id ?? combatant?.tokenId ?? null));

/* ---------- the one job queue ---------- */

/* one job at a time, in the order they come. Code review CM-3 (0.13.4): the caller gets the job's own result, so a button around a
   failed job sees the failure (and is enabled again); the queue itself stays alive; the log names the job; a job that runs for more
   than 30 seconds (an await that never settles stops every automatic feature behind it) is reported once. NEVER call later() from
   inside a queued job and await it: the job would wait for itself. */
let queue = Promise.resolve(),
  stuckWarned = false;
export const later = (job, label) => {
  const what =
    label ||
    job?.name ||
    `the job queued at ${
      (new Error().stack?.split("\n")[2] ?? "")
        .trim()
        .replace(/^at\s+/, "")
        .replace(/^.*\/scripts\//, "") || "an unknown place"
    }`;
  const run = queue.then(async () => {
    const t = setTimeout(() => {
      console.warn(`${ID} | ${what} has run for 30 seconds: every later automatic job waits for it`);
      if (!stuckWarned && game.user?.isGM) {
        stuckWarned = true;
        ui.notifications?.warn(
          "Conditions Manager: a job has been running for 30 seconds and the others are waiting for it. If nothing moves, reload this page."
        );
      }
    }, 30000);
    try {
      return await job();
    } finally {
      clearTimeout(t);
    }
  });
  queue = run.catch(e => console.error(`${ID} | ${what} failed:`, e));
  return run;
};

/* ---------- asking the active GM's page (code review CM-2) ---------- */

/* What a click on any page asks the active GM's page to do: `what` -> { run(card, data, user), may(card, user, data) }. */
const answers = new Map();

/** A feature says what it answers. `may` says who may ask (a GM by default); it is checked on the active GM's page with the asking user.
    `at` (optional) reads what must be read as the request arrives, before the queue (a fight's turn moves on while jobs wait): its answer
    reaches `run` as a fourth argument. */
export function onAsk(what, run, may = (card, user) => !!user?.isGM, at = null) {
  answers.set(what, { run, may, at });
}

/** A click asks the active GM's page to do `what` to a card: done here, in the queue, when this is that page; otherwise sent as a hidden
    request whispered to the GMs, which the active GM's page answers (in its queue) and deletes. Only the active GM's page acts, so two
    GM pages never act on one card side by side; a request sent while no GM page is open is answered when one comes. */
export async function askActiveGM(card, what, data = {}) {
  if (!card?.id || !answers.has(what)) return null;
  if (isActiveGM()) {
    const now = readNow(card, what, data);
    return later(() => answer(card, what, data, game.user, now), `${what} (asked)`);
  }
  return ChatMessage.implementation.create({
    content: "<p>A request, for the GM's page.</p>",
    whisper: gmIds(),
    flags: { [ID]: { ask: { card: card.id, what, data } } },
  });
}

const readNow = (card, what, data) => {
  const a = answers.get(what);
  try {
    return a?.at && card ? a.at(card, data ?? {}) : undefined;
  } catch (e) {
    console.warn(`${ID} | ${what}`, e);
    return undefined;
  }
};
async function answer(card, what, data, user, now) {
  const a = answers.get(what);
  if (!a || !card) return null;
  if (!a.may(card, user, data)) {
    console.warn(`${ID} | ${what} on ${card.id}: ${user?.name ?? "someone"} may not ask for it`);
    return null;
  }
  asker = user;
  try {
    return await a.run(card, data ?? {}, user, now);
  } finally {
    asker = null;
  }
}
/* 0.14.11: who asked for the job that is running: one job at a time, so one name is enough */
let asker = null;
/** Say something about an asked-for job to the one who asked: on this page, or (another GM pressed the button) as a whisper to them. */
export function tellAsker(text) {
  if (!asker || asker === game.user || asker.id === game.user.id) return void ui.notifications?.warn?.(text);
  ChatMessage.implementation
    .create({ content: `<p>${esc(text)}</p>`, whisper: [asker.id], flags: { [ID]: { handled: true } } })
    .catch(e => console.warn(`${ID} | tell`, e));
}

/** What PF2e needs to take a damage-taken card's damage back, kept beside the card's id (0.14.11): the card may be deleted by then. */
export const damageKept = card => {
  const a = card?.flags?.pf2e?.appliedDamage;
  return a ? foundry.utils.deepClone(a) : null;
};
/** Take one application of damage back, once: PF2e's own revert, by its card or by what was kept of it. False when neither is there. */
export async function takeDamageBack(actor, cardId, kept = null) {
  const m = cardId ? game.messages.get(cardId) : null,
    applied = m ? m.flags?.pf2e?.appliedDamage : kept;
  if (!applied) return false;
  if (!actor || applied.isReverted) return true;
  await actor.undoDamage(applied).catch(e => console.warn(`${ID} | undo`, e));
  if (m) await m.update({ "flags.pf2e.appliedDamage.isReverted": true }).catch(() => {});
  return true;
}

/** A request card (a whisper to the GMs carrying `ask`): the active GM's page deletes it first (so a reload can't answer it twice), and
    answers it only when that delete was its own (review 0.13.5, finding 9: two pages, or the load scan and the hook, can both see it).
    A request left from before a reload (`replay`) reads no "now": the moment it was sent is gone. */
const isRequest = m => !!m?.flags?.[ID]?.ask && (m.whisper?.length ?? 0) > 0;
function onRequest(m, user, { replay = false } = {}) {
  const q = m.flags[ID].ask;
  const now = replay ? undefined : readNow(game.messages.get(q.card), q.what, q.data);
  later(async () => {
    if (!game.messages.has(m.id)) return null;
    const gone = await m.delete().then(
      () => true,
      () => false
    );
    if (!gone) return null;
    const card = game.messages.get(q.card);
    return card ? answer(card, q.what, q.data, user, now) : null;
  }, `${q.what} (requested)`).catch(e => console.error(`${ID} | ${q.what}`, e));
}

export function askHooks() {
  Hooks.on("createChatMessage", (m, _o, userId) => {
    if (isActiveGM() && isRequest(m)) onRequest(m, game.users.get(userId));
  });
  Hooks.on("renderChatMessageHTML", (m, html) => {
    if ((isRequest(m) || OLD_REQUEST_KEYS.some(k => m.flags?.[ID]?.[k])) && html?.style) html.style.display = "none";
  });
  Hooks.once("ready", () => {
    if (!isActiveGM()) return;
    for (const m of game.messages.contents.slice(-50)) {
      if (isRequest(m)) onRequest(m, m.author, { replay: true });
      /* a request from 0.13.4 or before, still waiting at the upgrade: taken away (its button can be pressed again) */ else if (
        OLD_REQUEST_KEYS.some(k => m.flags?.[ID]?.[k])
      ) {
        console.warn(`${ID} | an old request card (before 0.13.5) was taken away: press its button again`);
        m.delete().catch(() => null);
      }
    }
  });
}

/* ---------- the one Undo (code review CM-2) ---------- */

const UNDOING_FOR = 60000; /* an "undoing" mark older than this is from a page that went away mid-Undo: the Undo may be tried again */

/** The GM's Undo of the card record at `flags.<module>.<path>`, the one way every feature does it, run inside the active GM's queue (by
    askActiveGM's "undo" answer, or by a caller already in the queue). It marks "undoing" first (so a second click, here or on another
    GM page, finds it under way), runs `restore(record)`, then marks "undone" and clears "undoing". `restore` answers false when it put
    nothing back (nothing is marked, the Undo can be tried again), or an object of further card changes to write with the "undone" mark.
    A restore that throws clears "undoing" and passes the error on (the button comes back). */
export async function undoOnce(message, path, restore) {
  const rec = foundry.utils.getProperty(message?.flags?.[ID] ?? {}, path);
  if (!game.user?.isGM || !rec || rec.undone) return false;
  if (rec.undoing && Date.now() - Number(rec.undoing) < UNDOING_FOR) return false;
  if (!trusted(message)) {
    console.warn(`${ID} | Undo refused: card ${message.id}'s data was not written by a GM's page`);
    return false;
  }
  const key = `flags.${ID}.${path}`;
  await message.update({ [`${key}.undoing`]: Date.now() });
  let more;
  try {
    more = await restore(rec);
  } catch (e) {
    await message.update({ [`${key}.undoing`]: null }).catch(() => null);
    throw e;
  }
  if (more === false) {
    await message.update({ [`${key}.undoing`]: null }).catch(() => null);
    return false;
  }
  /* 0.14.14: a restore may say the card isn't done with yet (undone: false: the GM's picks are asked again) */
  await message.update({ [`${key}.undone`]: true, ...(more && typeof more === "object" ? more : {}), [`${key}.undoing`]: null });
  return true;
}

/* Which feature's Undo answers a card path's first key: features register theirs (undoFor), and the one "undo" request runs it. */
const undoers = new Map();
/** A feature's Undo: `fn(message, data)`, run in the active GM's queue. */
export const undoFor = (key, fn) => {
  undoers.set(key, fn);
};
onAsk("undo", (card, data) => {
  const fn = undoers.get(String(data?.key ?? ""));
  return fn ? fn(card, data) : null;
});
/** The Undo button's click, on any GM page: to the active GM's page. */
export const askUndo = (message, key, data = {}) => askActiveGM(message, "undo", { ...data, key });

/* ---------- which cards a GM wrote (private review CMS-1's gap) ---------- */

/* trusted(message) is set by guard.mjs: false for a player's card whose module data a GM's page did not write. */
let trustTest = () => true;
export const useTrust = fn => {
  trustTest = fn;
};
export const trusted = message => {
  try {
    return trustTest(message) !== false;
  } catch {
    return true;
  }
};
export { PLAYER_KEYS };

/** A DC read from an ability's own text, as PF2e's inline link would roll it: 2 higher on an elite creature, 2 lower on a weak one. */
export const inlineDc = (item, dc) => (Number(dc) || 0) + (item?.actor?.isElite ? 2 : item?.actor?.isWeak ? -2 : 0);

/* ---------- hit points drained takes ---------- */

export const pause = ms => new Promise(r => setTimeout(r, ms));
export const hpOf = actor => actor?.system?.attributes?.hp ?? null;
/** What putting drained on, or raising it, takes from a creature's hit points (0.14.4): PF2e takes its level for each step (at least 1), and
    doesn't wait for that write when the condition is new. Waits for it (a second at most), so what comes next counts from the right hit points. Answers how many it took. */
export async function drainedTook(actor, before, steps) {
  const due = Math.min(before ?? 0, Math.max(1, Number(actor.level) || 1) * steps);
  if (before == null || due <= 0) return 0;
  for (let i = 0; i < 20 && hpOf(actor).value > before - due; i++) await pause(50);
  return Math.max(0, Math.min(due, before - hpOf(actor).value));
}
/** Hit points drained took, given back (an Undo, a reroll, a stage put back): no healing, so nothing reacts to it. */
export async function giveBack(actor, n) {
  const hp = hpOf(actor);
  if (!hp || !(n > 0)) return;
  await actor.update({ "system.attributes.hp.value": Math.min(hp.max, hp.value + n) }, { damageUndo: true });
}
/* the copy that counts: PF2e gives a lower second one no rules, so it takes nothing */
const drainedOn = actor =>
  new Map(
    (actor?.itemTypes?.condition ?? []).filter(c => c.slug === "drained" && c.active !== false).map(c => [c.id, Number(c.value) || 1])
  );
/** Do something that may put drained on or raise it, and answer { out: what it answered, took: the hit points drained took }, so its Undo can
    give them back (0.14.4: every feature with an Undo, not only afflictions). */
export async function drainCount(actor, fn) {
  const before = hpOf(actor)?.value ?? null,
    had = drainedOn(actor),
    top = Math.max(0, ...had.values()),
    out = await fn();
  /* only the highest copy counts: a lower one beside it takes nothing */
  const steps = Math.max(0, ...drainedOn(actor).values()) - top;
  return { out, took: steps > 0 ? await drainedTook(actor, before, steps) : 0 };
}
/** Do something that puts conditions back (an Undo) with the hit points as they were: drained put back would take its own again (0.14.4). */
export async function sameHp(actor, fn) {
  const before = hpOf(actor)?.value ?? null,
    had = drainedOn(actor),
    out = await fn();
  let steps = 0;
  for (const [id, v] of drainedOn(actor)) steps += Math.max(0, v - (had.get(id) ?? 0));
  if (!steps) return out;
  await drainedTook(actor, before, steps);
  await giveBack(actor, before - hpOf(actor).value); /* all of it: an effect grants its first value, set lower only afterwards */
  return out;
}
