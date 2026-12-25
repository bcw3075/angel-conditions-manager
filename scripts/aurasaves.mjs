/* A creature's aura that asks a save (Stench, Frightful Presence, a medusa's gaze), and what a creature does as it dies (0.14.8). In a
   started fight, on the active GM's page: a creature that enters the aura, or starts or ends its turn in it, as the aura's own text says,
   is asked its save: a Save button for one a player owns, rolled at once for any other (riders.mjs askSave). The result goes on as any
   ability's does (spellsaves.mjs). A creature's death power is only said to the GM, with the buttons that do it. */
import { ID, immuneTo, nameHidden } from "./effect.mjs";
import { actorsAround, button as cardButton, docSync, esc, gmIds, isActiveGM, later, onAsk, askActiveGM, sameTroop, stillHere, tokenOf, troopOf } from "./shared.mjs";
import { feetBetween, spaceOf } from "./logic.mjs";
import { immunityFor, readImmunity } from "./immunitylogic.mjs";
import { immuneNow, putImmunity, tempImmunityOn } from "./immunity.mjs";
import { askSave, livingBeing, pastSaving, slugOf } from "./riders.mjs";
import { isSaveItem, localized, otherSavesOn } from "./spellsaves.mjs";
import { actorsOfTurn, regenWorks } from "./turns.mjs";
import { endedRound } from "./spellendlogic.mjs";
import { plainText, powerOf } from "./dclogic.mjs";
import { askedSave, auraAside, auraFor, auraMoments, auraText, auraWho, auraWords, deathPower, entered, feetApart, stepsOf } from "./auralogic.mjs";

const setting = key => {
  try {
    return !!game.settings.get(ID, key);
  } catch {
    return false;
  }
};
export const auraSavesOn = () => setting("auraSaves") && otherSavesOn();
export const deathPowersOn = () => setting("deathPowers");

const htmlOf = item => localized(item?.system?.description?.value);
const nameOf = token => token?.name ?? token?.actor?.name ?? "";
const unitOf = token => troopOf(token) ?? token.id;
/** The started fight a token is in (its own place in it, its troop's, or its master's), or null. */
const fightOf = token =>
  (game.combats?.contents ?? [...(game.combats ?? [])]).find(
    c =>
      c.started &&
      [...(c.combatants ?? [])].some(x => x.tokenId === token.id || sameTroop(x.token, token) || (x.token?.parent === token.parent && actorsOfTurn(x).includes(token.actor)))
  ) ?? null;
const tokensIn = combat => [...new Set([...(combat.combatants ?? [])].map(c => c.token?.parent).filter(Boolean))].flatMap(s => [...(s.tokens ?? [])]).filter(t => t.actor && fightOf(t) === combat);
const isOut = token => {
  const hp = token.actor?.system?.attributes?.hp;
  if (token.actor?.isDead || (hp?.max > 0 && hp.value <= 0)) return true;
  return [...(fightOf(token)?.combatants ?? [])].some(c => (c.tokenId === token.id || sameTroop(c.token, token)) && (c.isDefeated || c.defeated));
};

const READ = new WeakMap(); /* an item's text is read once, until it changes */
function readAura(item) {
  const html = htmlOf(item),
    had = READ.get(item);
  if (had?.html === html) return had;
  const ask = askedSave(html),
    ok = !!ask && isSaveItem(item);
  const read = { html, ask: ok ? ask : null, moments: ok ? auraMoments(html) : null, who: auraWho(html), aside: auraAside(html), inside: auraText(html).inside };
  READ.set(item, read);
  return read;
}

/** The auras with a save a token has now: [{ item, feet, traits, read }]. feet null: PF2e has no aura for it (a passive with the aura
    trait and no rule of its own); an aura switched off on its sheet isn't listed. */
export function aurasOf(token) {
  const actor = token?.actor;
  if (!actor || !(actor.isOfType?.("npc") || actor.isOfType?.("hazard")) || token.hidden) return [];
  const out = [];
  for (const item of actor.itemTypes?.action ?? []) {
    const traits = item.system?.traits?.value ?? [];
    if (!traits.includes("aura") || !/@Check\[/.test(htmlOf(item))) continue;
    const read = readAura(item),
      rule = (item.system?.rules ?? []).find(r => r.key === "Aura");
    if (!rule) {
      if ((item.system?.actionType?.value ?? "passive") === "passive") out.push({ item, feet: null, traits, read });
      continue;
    }
    const live = [rule.slug, item.slug, slugOf(item.name)].map(s => s && actor.auras?.get?.(s)).find(Boolean),
      feet = Number(live?.radius);
    if (live && feet > 0 && !out.some(x => x.live === live)) out.push({ item, feet, traits, read, live });
  }
  return out.length && isOut(token) ? [] : out;
}

/* ---------- where ---------- */

const placeOf = token => ({ x: token._source?.x ?? token.x, y: token._source?.y ?? token.y, elevation: token._source?.elevation ?? token.elevation ?? 0 });
/** Is a creature within so many feet of a token, with the line between them clear of what stops the aura (as PF2e draws it: walls that stop
    movement; sight for a visual one, sound for an auditory one)? at, from: places other than where the two stand now. */
export function within(bearer, token, feet, { traits = [], at = placeOf(token), from = placeOf(bearer) } = {}) {
  const scene = token.parent,
    size = scene?.grid?.size ?? 100,
    square = scene?.grid?.distance ?? 5;
  if (bearer.parent !== scene) return false;
  const box = (t, p) => ({ ...spaceOf({ x: p.x, y: p.y, width: t.width, height: t.height }, size), z: p.elevation ?? 0, tall: Math.max(1, t.depth ?? t.height ?? 1) * square });
  const a = box(bearer, from),
    b = box(token, at);
  if ((a.z === b.z ? feetBetween(a, b, square) : feetApart(a, b, square)) > feet) return false;
  if (globalThis.canvas?.scene?.id !== scene.id || !CONFIG.Canvas?.polygonBackends) return true;
  const visual = traits.includes("visual"),
    auditory = traits.includes("auditory"),
    type = visual && !auditory ? "sight" : auditory && !visual ? "sound" : "move";
  /* PF2e's five points: the centre and an eighth of the space each way */
  const wide = (bearer.width ?? 1) * size,
    high = (bearer.height ?? 1) * size,
    mids = [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0]].map(([p, q]) => ({ x: from.x + wide / 2 + (p * wide) / 8, y: from.y + high / 2 + (q * high) / 8 }));
  try {
    for (let i = 0; i < b.w; i++)
      for (let j = 0; j < b.h; j++)
        if (mids.some(mid => !CONFIG.Canvas.polygonBackends[type].testCollision(mid, { x: (b.col + i + 0.5) * size, y: (b.row + j + 0.5) * size }, { type, mode: "any" }))) return true;
    return false;
  } catch {
    return true;
  }
}
const reaches = (bearer, aura, token, places) => within(bearer, token, aura.feet, { traits: aura.traits, ...places });

const namesOf = actor => [actor.name, docSync(actor._stats?.compendiumSource)?.name].filter(Boolean).join(" ");
/** A creature's names as its kind: an NPC's only, and never a word that is a trait of PF2e's (a goblin dog is no goblin; its traits say). */
const kindOf = actor =>
  actor.isOfType?.("npc")
    ? namesOf(actor)
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter(w => w && !(w in (CONFIG.PF2E?.creatureTraits ?? {})))
        .join(" ")
    : "";
const madeOf = (actor, other) => ({ traits: actor.traits ?? [], names: kindOf(actor), living: livingBeing(actor), ally: actor === other || !!actor.isAllyOf?.(other) });
/** Can this creature be asked that save at all: not hidden or dead, and no hazard. */
const canSave = (token, stat) => !!token.actor?.isOfType?.("creature") && !!token.actor.saves?.[stat] && !token.hidden && !pastSaving(token.actor);
/** Is this creature one the aura asks at all? Never the creature itself; its own side only when the text says so. */
const isFor = (bearer, aura, token) =>
  canSave(token, aura.read.ask.stat) && !sameTroop(bearer, token) && auraFor(aura.read.who, madeOf(token.actor, bearer.actor), madeOf(bearer.actor, bearer.actor));

/* ---------- the asking ---------- */

const keyOf = (bearer, item, token) => `${unitOf(bearer)}-${item.id}-${unitOf(token)}`.replace(/\./g, "_");
const recordOf = (combat, key) => combat.flags?.[ID]?.auraAsks?.[key] ?? null;

/** Ask one creature an aura's save, unless it was asked this turn (or this round, for one that is only damage) or is immune. */
async function ask(combat, bearer, aura, token, moment, when) {
  const { item, read } = aura,
    key = keyOf(bearer, item, token),
    rec = recordOf(combat, key);
  if (rec && rec.r === when.round && (read.moments.once || rec.t === when.turn)) return null;
  const spared = !!(immuneTo(token.actor, item) || immuneNow(token.actor, item));
  /* an immune one has entered too: not again at a later turn. One Foundry refuses to write is asked all the same */
  await combat.update({ [`flags.${ID}.auraAsks.${key}`]: { r: when.round, t: when.turn } }).catch(e => console.warn(`${ID} | ${item.name}`, e));
  if (spared) return null;
  const by = nameHidden(bearer) ? null : nameOf(bearer),
    aside = [...read.aside, ...(read.who.choice ? ["Its creature chooses whom it takes in: only its enemies are asked."] : [])];
  return tryAsk(token, item, {
    token,
    ask: read.ask,
    words: auraWords({ name: nameOf(token), by, source: item.name, stat: read.ask.stat, basic: read.ask.basic, moment }),
    extra: { aura: { combat: combat.id, key, inside: read.inside }, ...(aside.length ? { aside: aside.join(" ") } : {}) },
  });
}

/** One ask that breaks never costs the others theirs: the GM is told. */
async function tryAsk(token, item, data) {
  try {
    return await askSave(token.actor, item, data);
  } catch (e) {
    console.error(`${ID} | ${item.name}`, e);
    await ChatMessage.implementation
      .create({ content: `<p>${esc(nameOf(token))}'s save against ${esc(item.name)} couldn't be asked: it is yours to run.</p>`, whisper: gmIds(), flags: { [ID]: { handled: true, auraNote: true } } })
      .catch(() => {});
    return null;
  }
}

/** One line to the GMs, once a fight, about an aura whose saves can't be asked. */
async function note(combat, bearer, aura) {
  const key = `${unitOf(bearer)}-${aura.item.id}`.replace(/\./g, "_");
  if (combat.flags?.[ID]?.auraNotes?.[key]) return;
  await combat.update({ [`flags.${ID}.auraNotes.${key}`]: true });
  const why = aura.feet == null ? "PF2e has no aura on the map for it" : !aura.read.ask ? "its save isn't one that can be read" : "when it asks its save isn't one of entering it or a turn in it";
  await ChatMessage.implementation.create({
    content: `<p><strong>${esc(powerOf(nameOf(bearer), aura.item.name))}</strong> is yours to run this fight: ${why}. <em>${esc(plainText(aura.read.html))}</em></p>`,
    whisper: gmIds(),
    flags: { [ID]: { handled: true, auraNote: true } },
  });
}

const whenOf = (combat, combatant = combat.combatant) => ({ round: combat.round, turn: combatant?.id ?? null });

/** A turn starts or ends: every aura the creature (its troop, its minions) stands in that asks then. One that asks only on entering asks a
    creature that was inside before anybody could enter (the fight began there). */
export async function onTurn(combatant, moment, when) {
  const combat = combatant?.parent ?? combatant?.combat;
  if (!combat?.started) return;
  await sweepInside(combat); /* with the setting off too: what is on still ends */
  if (!auraSavesOn()) return;
  const all = tokensIn(combat),
    mine = all.filter(t => t.id === combatant.tokenId || sameTroop(t, combatant.token) || (t.parent === combatant.token?.parent && actorsOfTurn(combatant).includes(t.actor)));
  for (const bearer of all)
    for (const aura of aurasOf(bearer)) {
      if (aura.feet == null || !aura.read.moments) {
        if (moment === "start" && mine.includes(bearer)) await note(combat, bearer, aura);
        continue;
      }
      const m = aura.read.moments;
      for (const token of mine) {
        const how = m[moment] ? moment : moment === "start" && m.enter && !recordOf(combat, keyOf(bearer, aura.item, token)) ? "enter" : null;
        if (how && isFor(bearer, aura, token) && reaches(bearer, aura, token)) await ask(combat, bearer, aura, token, how, when);
      }
    }
}

/** A token went from place to place: every pair of an aura and a creature that was apart and came together on the way, whichever of the two
    moved. points: where it began, then each stop. */
export async function onMove(mover, points, when) {
  const combat = fightOf(mover);
  if (!combat) return;
  if (!auraSavesOn()) return sweepInside(combat);
  const steps = stepsOf(points, mover.parent?.grid?.size ?? 100),
    others = tokensIn(combat).filter(t => t.parent === mover.parent && !sameTroop(t, mover));
  const pair = async (bearer, aura, token, side) => {
    if (aura.feet == null || !aura.read.moments || !isFor(bearer, aura, token)) return;
    const inside = steps.map(p => reaches(bearer, aura, token, { [side]: p }));
    if (!aura.read.moments.enter || !entered(inside)) return;
    /* a troop is in as long as one of its tokens is */
    if (side === "at" && troopOf(token) && tokensIn(combat).some(t => t !== token && sameTroop(t, token) && reaches(bearer, aura, t))) return;
    await ask(combat, bearer, aura, token, "enter", when);
  };
  for (const other of others) for (const aura of aurasOf(other)) await pair(other, aura, mover, "at");
  for (const aura of aurasOf(mover)) for (const other of others) await pair(mover, aura, other, "from");
  await sweepInside(combat);
}

/** What lasts "as long as it remains in the aura" (effects marked `inAura` by the save reader) ends once the creature is out of it, or the
    aura is gone: its creature dead, hidden, removed, the aura switched off, or the fight over. */
export async function sweepInside(combat) {
  const ours = id => id != null && (id === combat.id || (game.combats?.get && !game.combats.get(id))); /* or a fight deleted while no GM was there */
  const kept = actorsAround()
    .map(({ actor }) => ({ actor, effects: (actor?.itemTypes?.effect ?? []).filter(e => ours(e.flags?.[ID]?.inAura?.combat)) }))
    .filter(x => x.effects.length);
  if (!kept.length) return;
  const all = combat.started ? tokensIn(combat) : [],
    still = new Set();
  for (const bearer of all)
    for (const aura of aurasOf(bearer))
      if (aura.feet != null && aura.read.inside)
        for (const token of all) if (!sameTroop(token, bearer) && reaches(bearer, aura, token)) still.add(keyOf(bearer, aura.item, token));
  for (const { actor, effects } of kept) {
    const ids = effects.filter(e => !still.has(e.flags[ID].inAura.key)).map(e => e.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids).catch(e => console.warn(`${ID} | out of an aura`, e));
  }
}

/** At a page's start: what a fight deleted while no GM was here left on. */
export const sweepOld = () => (isActiveGM() ? later(() => sweepInside({ id: null, started: false }), "auras of fights gone") : null);

/** api.asksSettled: once every automatic job started so far on the active GM's page is done (its aura asks are then on their cards). false: that page
    didn't answer in 4 s. */
export const asksSettled = async () => {
  if (isActiveGM()) return later(() => true, "the auras' asks");
  const card = game.messages.contents.at(-1);
  const asked = card ? await askActiveGM(card, "asksSettled") : null;
  /* that page deletes the request in its queue: gone means everything before it is done */
  for (let i = 0; asked?.id && game.messages.has(asked.id) && i < 40; i++) await new Promise(r => setTimeout(r, 100));
  return !asked?.id || !game.messages.has(asked.id);
};
onAsk("asksSettled", async () => true);

/** api.asksOpen: the aura saves of a fight nobody has rolled yet, oldest first: [{ card, name, source }]. */
export const asksOpen = (combat = game.combat) =>
  !combat
    ? []
    : game.messages.contents
        .filter(m => {
          const c = m.flags?.[ID]?.riderCard;
          if (c?.aura?.combat !== combat.id || c.used) return false;
          const actor = docSync(c.actor),
            item = docSync(c.ability);
          /* a creature no player owns rolled at once: a card still open then is one its roll never answered */
          if (!item || !stillHere(actor) || (!actor.hasPlayerOwner && Date.now() - m.timestamp > 5000)) return false;
          return !immuneNow(actor, item); /* immune since: its roll would change nothing */
        })
        .map(m => ({ card: m.id, name: m.flags[ID].riderCard.name, source: m.flags[ID].riderCard.source }));

/* ---------- a stench got over ---------- */

/** "On a success or recovers from being sickened, temporarily immune to all stench auras for 1 minute": a sickened such a source gave has
    ended (not by an Undo). */
async function recovered(actor, uuid) {
  if (!tempImmunityOn() || actor.hasCondition?.("sickened")) return;
  const item = await fromUuid(uuid).catch(() => null),
    html = htmlOf(item);
  if (!item || !/\brecovers? from being sickened\b/i.test(plainText(html)) || immuneNow(actor, item)) return;
  const imm = immunityFor(readImmunity(html), 2);
  const row = imm && !imm.gm ? await putImmunity(actor, item, imm, { name: actor.name, hidden: true }) : null;
  if (row?.effect) await actor.items.get(row.effect)?.update({ [`flags.${ID}.gotOver`]: uuid });
}

/* ---------- at death ---------- */

/** What a creature's own texts say it does as it dies: [{ item, power }]. */
export const deathPowersOf = actor =>
  (actor?.itemTypes?.action ?? [])
    .map(item => ({ item, power: deathPower(htmlOf(item), { name: [namesOf(actor), tokenOf(actor)?.name, ...(actor.traits ?? [])].filter(Boolean).join(" "), type: item.system?.actionType?.value ?? "passive" }) }))
    .filter(x => x.power);

/** A creature of the fight has died: each of its death powers is said to the GMs, once, with who stands in its area. */
export async function onDeath(actor) {
  const combat = (game.combats?.contents ?? [...(game.combats ?? [])]).find(c => c.started && [...c.combatants].some(x => x.actor === actor)) ?? fightOf(tokenOf(actor) ?? {});
  if (!combat) return;
  await sweepInside(combat);
  const combatant = [...combat.combatants].find(c => c.actor === actor || sameTroop(c.token, tokenOf(actor))),
    token = combatant?.actor === actor && combatant.token ? combatant.token : tokenOf(actor);
  if (!combatant || !token || !actor.isOfType?.("npc")) return;
  const defeated = !!(combatant.isDefeated || combatant.defeated);
  if (!defeated && ((actor.system?.attributes?.hp?.value ?? 1) > 0 || !actor.isDead || regenWorks(actor))) return;
  if (!deathPowersOn() || combatant.flags?.[ID]?.deathSaid) return;
  const powers = deathPowersOf(actor);
  if (!powers.length) return;
  await combatant.update({ [`flags.${ID}.deathSaid`]: true });
  for (const { item, power } of powers) {
    const who = auraWho(htmlOf(item)),
      near = !power.feet
        ? []
        : tokensIn(combat).filter(
            t =>
              canSave(t, power.ask?.stat ?? "fortitude") &&
              !sameTroop(t, token) &&
              auraFor(who, { ...madeOf(t.actor, actor), ally: who.enemies && madeOf(t.actor, actor).ally }) &&
              within(token, t, power.feet)
          );
    await ChatMessage.implementation.create({
      content: `<p><strong>${esc(nameOf(token))}</strong> is down: <strong>${esc(item.name)}</strong>.${
        power.feet ? ` Within ${power.feet} feet: ${near.length ? near.map(t => esc(nameOf(t))).join(", ") : "nobody"}.` : ""
      }</p><p><em>${esc(plainText(htmlOf(item)))}</em></p>`,
      whisper: gmIds(),
      flags: { [ID]: { handled: true, deathCard: { ability: item.uuid, near: near.map(t => ({ token: t.uuid, unit: unitOf(t) })), ask: power.ask, asked: false } } },
    });
  }
}

/** The GM's press on a death card: every creature it names is asked the save, once; one damage roll for them all. */
onAsk("deathSaves", async card => {
  const c = card.flags?.[ID]?.deathCard;
  if (!c?.ask || c.asked) return null;
  const item = await fromUuid(c.ability).catch(() => null);
  if (!item) return false;
  await card.update({ [`flags.${ID}.deathCard.asked`]: true });
  const units = new Set();
  for (const { token: uuid, unit } of c.near) {
    const token = await fromUuid(uuid).catch(() => null),
      actor = token?.actor;
    if (!actor || units.has(unit) || immuneTo(actor, item) || immuneNow(actor, item)) continue;
    units.add(unit);
    await tryAsk(token, item, {
      token,
      ask: c.ask,
      words: auraWords({ name: nameOf(token), by: null, source: item.name, stat: c.ask.stat, basic: c.ask.basic, moment: "death" }),
      extra: { use: card.id },
    });
  }
  return true;
});

/** Draw a death card's buttons (GMs). */
export function renderDeath(message, html) {
  const c = message?.flags?.[ID]?.deathCard,
    content = c && game.user.isGM ? html?.querySelector?.(".message-content") : null;
  if (!content) return;
  content.querySelectorAll(".acm-death").forEach(n => n.remove());
  const box = document.createElement("div");
  box.className = "acm-death";
  if (c.ask && !c.asked && c.near.length)
    box.append(cardButton(`Ask the saves (${new Set(c.near.map(n => n.unit)).size})`, () => askActiveGM(message, "deathSaves"), { title: "Everyone named here saves against it", again: true, what: "auras" }));
  box.append(
    cardButton(
      "Post its card",
      async () => {
        const item = await fromUuid(c.ability).catch(() => null);
        if (item?.toMessage) return item.toMessage();
        ui.notifications?.warn("Its creature is no longer here, so its card can't be posted.");
      },
      { title: "The ability's own card, for everyone", again: true, what: "auras" }
    )
  );
  content.append(box);
}

/* ---------- hooks ---------- */

/** After a blow, what may keep it up (Ferocity, a reaction) has had its say. */
export const DEATH_WAIT = { ms: 1500 };
const died = actor => setTimeout(() => isActiveGM() && later(() => onDeath(actor), "a creature's death"), DEATH_WAIT.ms);

export function auraHooks() {
  Hooks.on("pf2e.startTurn", combatant => {
    const combat = combatant?.parent ?? combatant?.combat;
    if (!isActiveGM() || !combat) return;
    const when = whenOf(combat, combatant);
    later(() => onTurn(combatant, "start", when), "auras at a turn's start");
  });
  Hooks.on("pf2e.endTurn", combatant => {
    const combat = combatant?.parent ?? combatant?.combat;
    if (!isActiveGM() || !combat) return;
    const when = { round: endedRound(combat, combatant.id), turn: combatant.id }; /* the fight has gone on by now */
    later(() => onTurn(combatant, "end", when), "auras at a turn's end");
  });
  Hooks.on("updateToken", (token, ch) => {
    if (!isActiveGM() || ch?.hidden === undefined) return;
    const combat = fightOf(token);
    if (combat) later(() => sweepInside(combat), "an aura hidden");
  });
  Hooks.on("moveToken", (token, movement) => {
    if (isActiveGM() && movement?.method === "undo") {
      const combat = fightOf(token);
      if (combat) later(() => sweepInside(combat), "a move undone");
      return;
    }
    if (!isActiveGM() || !movement?.origin || !movement.destination) return;
    const combat = fightOf(token);
    if (!combat) return;
    const actions = CONFIG.Token?.movement?.actions ?? {},
      stops = movement.passed?.waypoints?.length ? movement.passed.waypoints : [movement.destination];
    const points = [movement.origin, ...stops].map((p, i) => ({ x: p.x, y: p.y, elevation: p.elevation ?? movement.origin.elevation ?? 0, jump: i > 0 && !!actions[p.action]?.teleport }));
    const when = whenOf(combat);
    later(() => onMove(token, points, when), "auras on a move");
  });
  Hooks.on("updateActor", (actor, ch, options) => {
    if (!isActiveGM() || options?.fromTroop || ch?.system?.attributes?.hp?.value === undefined) return;
    if (!actor.isOfType?.("npc") && !actor.isOfType?.("hazard")) return;
    if (actor.system.attributes.hp.value <= 0) return void died(actor);
    /* up again (an Undo, healing, a phoenix): its next death is said again */
    for (const combat of game.combats ?? [])
      for (const c of combat.combatants) if ((c.actor === actor || sameTroop(c.token, tokenOf(actor))) && c.flags?.[ID]?.deathSaid) later(() => c.update({ [`flags.${ID}.deathSaid`]: false }), "back from the dead");
  });
  Hooks.on("updateCombatant", (c, ch) => {
    if (isActiveGM() && ch?.defeated && c.actor) died(c.actor);
  });
  Hooks.on("deleteToken", token => {
    if (!isActiveGM()) return;
    for (const combat of game.combats ?? []) later(() => sweepInside(combat), "an aura is gone");
  });
  /* its creature taken out of the fight; the aura deleted, or switched off on the sheet */
  const again = combat => combat && later(() => sweepInside(combat), "an aura is gone");
  Hooks.on("deleteCombatant", c => void (isActiveGM() && again(c?.parent ?? c?.combat)));
  const auraItem = item => {
    const actor = isActiveGM() && item?.type !== "condition" && item?.system?.traits?.value?.includes?.("aura") ? (item.actor ?? item.parent) : null;
    if (actor) for (const c of game.combats ?? []) if (c.started && [...c.combatants].some(x => x.actor === actor)) again(c);
  };
  Hooks.on("deleteItem", auraItem);
  Hooks.on("updateItem", auraItem);
  Hooks.on("deleteCombat", combat => {
    if (isActiveGM()) later(() => sweepInside({ id: combat.id, started: false }), "auras after a fight");
  });
  Hooks.on("deleteItem", (item, options) => {
    const actor = item?.actor ?? item?.parent,
      from = item?.type === "condition" && item.slug === "sickened" ? item.flags?.[ID]?.dc?.origin : null;
    if (from && actor?.items && isActiveGM() && !options?.[ID]?.raw && !options?.[ID]?.taken) later(() => recovered(actor, from), "a stench got over");
  });
  /* a Retch undone: the sickened is back, so what getting over it gave goes */
  Hooks.on("createItem", item => {
    const actor = item?.actor ?? item?.parent,
      gave = () => (actor.itemTypes?.effect ?? []).filter(e => e.flags?.[ID]?.gotOver);
    if (item?.type !== "condition" || item.slug !== "sickened" || !actor?.items || !isActiveGM() || !gave().length) return;
    later(async () => {
      const from = actor.items.get(item.id)?.flags?.[ID]?.dc?.origin,
        ids = gave().filter(e => e.flags[ID].gotOver === from).map(e => e.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    }, "a stench back again");
  });
}
