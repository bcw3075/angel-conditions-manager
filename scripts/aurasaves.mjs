/* A creature's aura that asks a save (Stench, Frightful Presence, a medusa's gaze), and what a creature does as it dies (0.14.8). In a
   started fight, on the active GM's page: a creature that enters the aura, or starts or ends its turn in it, as the aura's own text says,
   is asked its save: a Save button for one a player owns, rolled at once for any other (riders.mjs askSave). The result goes on as any
   ability's does (spellsaves.mjs). A creature's death power is only said to the GM, with the buttons that do it. */
import { ID, immuneTo, nameHidden } from "./effect.mjs";
import { button as cardButton, docSync, esc, gmIds, isActiveGM, later, onAsk, askActiveGM, sameTroop, stillHere, tokenOf, troopOf } from "./shared.mjs";
import { feetBetween, spaceOf } from "./logic.mjs";
import { immunityFor, readImmunity } from "./immunitylogic.mjs";
import { immuneNow, putImmunity, tempImmunityOn } from "./immunity.mjs";
import { askSave, livingBeing, pastSaving, slugOf } from "./riders.mjs";
import { endedWith, isSaveItem, localized, otherSavesOn } from "./spellsaves.mjs";
import { actorsOfTurn, regenWorks } from "./turns.mjs";
import { plainText } from "./dclogic.mjs";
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
  if (!actor || !(actor.isOfType?.("npc") || actor.isOfType?.("hazard")) || token.hidden || isOut(token)) return [];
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
    if (live && feet > 0) out.push({ item, feet, traits, read });
  }
  return out;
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
  const mid = { x: from.x + ((bearer.width ?? 1) * size) / 2, y: from.y + ((bearer.height ?? 1) * size) / 2 };
  try {
    for (let i = 0; i < b.w; i++)
      for (let j = 0; j < b.h; j++)
        if (!CONFIG.Canvas.polygonBackends[type].testCollision(mid, { x: (b.col + i + 0.5) * size, y: (b.row + j + 0.5) * size }, { type, mode: "any" })) return true;
    return false;
  } catch {
    return true;
  }
}
const reaches = (bearer, aura, token, places) => within(bearer, token, aura.feet, { traits: aura.traits, ...places });

/** Is this creature one the aura asks at all? Never the creature itself, a hidden or dead one; its own side only when the text says so. */
function isFor(bearer, aura, token) {
  const actor = token.actor;
  if (!actor?.saves || token.hidden || sameTroop(bearer, token) || pastSaving(actor)) return false;
  return auraFor(aura.read.who, { traits: actor.traits ?? [], living: livingBeing(actor), ally: !!actor.isAllyOf?.(bearer.actor) });
}

/* ---------- the asking ---------- */

const keyOf = (bearer, item, token) => `${unitOf(bearer)}-${item.id}-${unitOf(token)}`.replace(/\./g, "_");
const recordOf = (combat, key) => combat.flags?.[ID]?.auraAsks?.[key] ?? null;

/** Ask one creature an aura's save, unless it was asked this turn (or this round, for one that is only damage) or is immune. */
async function ask(combat, bearer, aura, token, moment, when) {
  const { item, read } = aura,
    key = keyOf(bearer, item, token),
    rec = recordOf(combat, key);
  if (rec && rec.r === when.round && (read.moments.once || rec.t === when.turn)) return null;
  if (immuneTo(token.actor, item) || immuneNow(token.actor, item)) return null;
  await combat.update({ [`flags.${ID}.auraAsks.${key}`]: { r: when.round, t: when.turn } });
  const by = nameHidden(bearer) ? null : nameOf(bearer);
  return askSave(token.actor, item, {
    token,
    ask: read.ask,
    words: auraWords({ name: nameOf(token), by, source: item.name, stat: read.ask.stat, basic: read.ask.basic, moment }),
    extra: { aura: { combat: combat.id, key, inside: read.inside }, ...(read.aside.length ? { aside: read.aside.join(" ") } : {}) },
  });
}

/** One line to the GMs, once a fight, about an aura whose saves can't be asked. */
async function note(combat, bearer, aura) {
  const key = `${unitOf(bearer)}-${aura.item.id}`.replace(/\./g, "_");
  if (combat.flags?.[ID]?.auraNotes?.[key]) return;
  await combat.update({ [`flags.${ID}.auraNotes.${key}`]: true });
  const why = aura.feet == null ? "PF2e has no aura on the map for it" : !aura.read.ask ? "its save isn't one that can be read" : "when it asks its save isn't one of entering it or a turn in it";
  await ChatMessage.implementation.create({
    content: `<p><strong>${esc(nameOf(bearer))}'s ${esc(aura.item.name)}</strong> is yours to run this fight: ${why}. <em>${esc(plainText(aura.read.html))}</em></p>`,
    whisper: gmIds(),
    flags: { [ID]: { handled: true, auraNote: true } },
  });
}

const whenOf = (combat, combatant = combat.combatant) => ({ round: combat.round, turn: combatant?.id ?? null });

/** A turn starts or ends: every aura the creature (its troop, its minions) stands in that asks then. One that asks only on entering asks a
    creature that was inside before anybody could enter (the fight began there). */
export async function onTurn(combatant, moment, when) {
  const combat = combatant?.parent ?? combatant?.combat;
  if (!auraSavesOn() || !combat?.started) return;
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
  const combat = auraSavesOn() ? fightOf(mover) : null;
  if (!combat) return;
  const steps = stepsOf(points, mover.parent?.grid?.size ?? 100),
    others = tokensIn(combat).filter(t => t.parent === mover.parent && !sameTroop(t, mover));
  const pair = async (bearer, aura, token, side) => {
    if (aura.feet == null || !aura.read.moments || !isFor(bearer, aura, token)) return;
    const inside = steps.map(p => reaches(bearer, aura, token, { [side]: p }));
    if (aura.read.inside && !inside.at(-1)) await leave(combat, keyOf(bearer, aura.item, token));
    if (!aura.read.moments.enter || !entered(inside)) return;
    /* a troop is in as long as one of its tokens is */
    if (side === "at" && others.concat(tokensIn(combat)).some(t => t !== token && troopOf(t) && sameTroop(t, token) && reaches(bearer, aura, t))) return;
    await ask(combat, bearer, aura, token, "enter", when);
  };
  for (const other of others) for (const aura of aurasOf(other)) await pair(other, aura, mover, "at");
  for (const aura of aurasOf(mover)) for (const other of others) await pair(mover, aura, other, "from");
}

/** What lasts "as long as it remains in the aura" ends: for one pair (key), one creature's auras (its unit's start of a key), or the fight. */
async function leave(combat, key = "") {
  for (const m of game.messages.contents) {
    const c = m.flags?.[ID]?.riderCard;
    if (!c?.aura?.inside || c.aura.combat !== combat.id || !c.aura.key.startsWith(key)) continue;
    if (c.used && !c.aura.left) {
      await endedWith(c.used);
      await m.update({ [`flags.${ID}.riderCard.aura.left`]: true });
    }
  }
}

/** api.asksOpen: the aura saves of a fight nobody has rolled yet, oldest first: [{ card, name, source }]. */
export const asksOpen = (combat = game.combat) =>
  !combat
    ? []
    : game.messages.contents
        .filter(m => {
          const c = m.flags?.[ID]?.riderCard;
          return c?.aura?.combat === combat.id && !c.used && stillHere(docSync(c.actor));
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
  if (imm && !imm.gm) await putImmunity(actor, item, imm, { name: actor.name, hidden: true });
}

/* ---------- at death ---------- */

const kindOf = actor => [actor.name, docSync(actor._stats?.compendiumSource)?.name, ...(actor.traits ?? [])].filter(Boolean).join(" ");
/** What a creature's own texts say it does as it dies: [{ item, power }]. */
export const deathPowersOf = actor =>
  (actor?.itemTypes?.action ?? [])
    .map(item => ({ item, power: deathPower(htmlOf(item), { name: `${kindOf(actor)} ${tokenOf(actor)?.name ?? ""}`, type: item.system?.actionType?.value ?? "passive" }) }))
    .filter(x => x.power);

/** A creature of the fight has died: each of its death powers is said to the GMs, once, with who stands in its area. */
export async function onDeath(actor) {
  const token = tokenOf(actor),
    combat = token ? fightOf(token) : null;
  if (!combat || !actor.isOfType?.("npc")) return;
  const combatant = [...combat.combatants].find(c => c.tokenId === token.id || sameTroop(c.token, token));
  if (!combatant) return;
  const defeated = !!(combatant.isDefeated || combatant.defeated);
  if (!defeated && ((actor.system?.attributes?.hp?.value ?? 1) > 0 || !actor.isDead || regenWorks(actor))) return;
  await leave(combat, `${unitOf(token)}-`.replace(/\./g, "_"));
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
              !t.hidden &&
              !sameTroop(t, token) &&
              t.actor?.saves &&
              !pastSaving(t.actor) &&
              auraFor(who, { traits: t.actor.traits ?? [], living: livingBeing(t.actor), ally: who.enemies && !!t.actor.isAllyOf?.(actor) }) &&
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
    await askSave(actor, item, {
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
    if (!isActiveGM() || !auraSavesOn() || !combat) return;
    const when = whenOf(combat, combatant);
    later(() => onTurn(combatant, "start", when), "auras at a turn's start");
  });
  Hooks.on("pf2e.endTurn", combatant => {
    const combat = combatant?.parent ?? combatant?.combat;
    if (!isActiveGM() || !auraSavesOn() || !combat) return;
    const when = whenOf(combat, combatant);
    later(() => onTurn(combatant, "end", when), "auras at a turn's end");
  });
  Hooks.on("moveToken", (token, movement) => {
    if (!isActiveGM() || !auraSavesOn() || movement?.method === "undo" || !movement?.origin || !movement.destination) return;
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
    if (actor.isOfType?.("npc") && actor.system.attributes.hp.value <= 0) died(actor);
  });
  Hooks.on("updateCombatant", (c, ch) => {
    if (isActiveGM() && ch?.defeated && c.actor) died(c.actor);
  });
  Hooks.on("deleteToken", token => {
    if (!isActiveGM()) return;
    const key = `${unitOf(token)}-`.replace(/\./g, "_");
    for (const combat of game.combats ?? []) later(() => leave(combat, key), "an aura is gone");
  });
  Hooks.on("deleteCombat", combat => {
    if (isActiveGM()) later(() => leave(combat), "auras after a fight");
  });
  Hooks.on("deleteItem", (item, options) => {
    const actor = item?.actor ?? item?.parent,
      from = item?.type === "condition" && item.slug === "sickened" ? item.flags?.[ID]?.dc?.origin : null;
    if (from && actor?.items && isActiveGM() && !options?.[ID]?.raw && !options?.[ID]?.taken) later(() => recovered(actor, from), "a stench got over");
  });
}
