/* Basic actions' results and fascinated (0.10.0): Grapple, Trip, Shove, Disarm, Feint and Escape results by the rules for the
   party's and the GM's own checks, put on by the active GM's page the moment the card posts, with a line on the card and the GM's
   Undo. A grip, a Feint's off-guard and Disarm's weakened grasp end on the right creature's turn (and a grip when its grappler moves);
   fascinated ends on a hostile action against the creature or its allies, for every creature. */
import { ID, restoreCopies, handedOver, nameHidden } from "./effect.mjs";
import {
  askActiveGM,
  askUndo,
  button as cardButton,
  damageRollClass,
  esc,
  isActiveGM,
  later,
  onAsk,
  tokenOf,
  undoFor,
  undoOnce,
} from "./shared.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { degreeOf } from "./afterlogic.mjs";
import {
  DISARM,
  maneuverKind,
  maneuverResult,
  endsOn,
  turnEdgeEnds,
  fascinationEnds,
  hostileCheck,
  maneuverWords,
} from "./maneuverlogic.mjs";
import { REROLL_WITHIN } from "./commonlogic.mjs";

const on = () => {
  try {
    return game.settings.get(ID, "maneuvers");
  } catch {
    return false;
  }
};
/* review 9: whose turn it was when the card posted (the queue can run the job after the turn moved on). Module state, safe only
   because the queue runs one job at a time: set and read inside the same queued job (code review CM-15). */
let nowAt = undefined;

const hiddenTok = tok => !!tok?.hidden || nameHidden(tok);
/** A name players may read: "a creature" for a token whose name they can't see (review 1). */
const shownName = tok => (hiddenTok(tok) ? "a creature" : (tok?.name ?? tok?.actor?.name ?? "a creature"));
const condUuid = slug => {
  const c = game.pf2e?.ConditionManager?.getCondition?.(slug);
  return c?.sourceId ?? c?.uuid ?? null;
};
const immuneTo = (actor, slug) => (actor?.attributes?.immunities ?? []).some(i => i.type === slug);
const isGrip = e => !!e?.flags?.[ID]?.maneuver?.grip;
/** This module's held-over effects on a creature (grips, Feint's off-guard, weakened grasp, off-guard after a Disarm). */
const heldOver = actor => (actor?.itemTypes?.effect ?? []).filter(e => e.flags?.[ID]?.maneuver);

/** Which cards this module acts on: a basic action's check card nobody else owns. */
export function maneuverCardKind(message) {
  if (!on()) return null;
  const kind = maneuverKind(message);
  if (!kind) return null;
  /* 0.11.0: the Encounter Runner hands over its monster's Escape (stamped handled, with handOver "escape") */
  if (message.flags?.[ID]?.handOver === "escape" && message.flags[ID].handled) return kind === "escape" ? kind : null;
  if (message.flags?.[ID]?.handled || ownedElsewhere(message)) return null;
  return kind;
}

/** The turn a held-over effect ends on, for a creature's token, in the fight it is in now. */
function endsFor(tokenDoc, when, { current = false } = {}) {
  const combat = game.combats?.find(c => c.started && c.combatants.some(x => x.tokenId === tokenDoc?.id)) ?? null;
  if (!combat) return null;
  return {
    ...endsOn(tokenDoc.id, when, { now: nowAt !== undefined ? nowAt : (combat.combatant?.tokenId ?? null), current }),
    combat: combat.id,
  };
}

/** A held-over effect's data. what: { name, img, rules, ends, grip?, endsOnMove?, oneAttack?, by, target, card }. */
function heldData(actor, what) {
  return {
    type: "effect",
    name: what.name,
    img: what.img ?? "icons/svg/net.svg",
    system: {
      tokenIcon: { show: true },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      rules: what.rules ?? [],
      slug: what.slug ?? null,
      description: { value: `<p>${esc(what.text)} (Put on by the Conditions Manager.)</p>` },
      context: what.origin
        ? {
            origin: {
              actor: what.origin.actor?.uuid ?? null,
              token: what.origin.token?.uuid ?? null,
              item: null,
              spellcasting: null,
              rollOptions: [],
            },
            target: { actor: actor.uuid, token: tokenOf(actor)?.uuid ?? null },
            roll: null,
          }
        : null,
    },
    flags: {
      [ID]: {
        maneuver: {
          card: what.card ?? null,
          kind: what.kind,
          grip: what.grip ?? null,
          by: what.by ?? null,
          ends: what.ends ?? null,
          endsOnMove: what.endsOnMove ?? null,
          oneAttack: what.oneAttack ?? null,
        },
      },
    },
  };
}

/** Make held-over effects on a creature; answers the made ones. */
async function make(actor, list) {
  const made = await actor.createEmbeddedDocuments(
    "Item",
    list.map(w => heldData(actor, w))
  );
  return made ?? [];
}

const grant = slug => ({ key: "GrantItem", uuid: condUuid(slug), onDeleteActions: { grantee: "restrict" }, allowDuplicate: true });
const offGuardVs = sig => ({
  key: "EphemeralEffect",
  affects: "target",
  selectors: ["attack-roll"],
  uuid: condUuid("off-guard"),
  predicate: ["item:melee", `target:signature:${sig}`],
});

/** The grips on a creature, by grappler token uuid (or all). */
/** The token ids of the creatures whose grips hold this creature (0.11.0 review: the Runner aims its monster's Escape at one of them). */
export const holdersOf = actor => [
  ...new Set(
    heldOver(actor)
      .filter(isGrip)
      .map(e =>
        String(e.flags[ID].maneuver.by ?? "")
          .split(".")
          .pop()
      )
      .filter(Boolean)
  ),
];
const gripsOn = (actor, byUuid = null) => heldOver(actor).filter(e => isGrip(e) && (!byUuid || e.flags[ID].maneuver.by === byUuid));

/** Put a grip on: grappler holds target, grabbed or restrained, until the end of the grappler's next turn or until it moves. Answers a row. */
export async function grip(grapplerTok, targetTok, what, { card = null } = {}) {
  const target = targetTok?.actor,
    by = grapplerTok?.name ?? "?",
    name = targetTok?.name ?? target?.name ?? "?";
  if (!target || !grapplerTok?.uuid || !condUuid(what)) return { state: "error", name };
  const hide = hiddenTok(targetTok) || hiddenTok(grapplerTok),
    seenBy = shownName(grapplerTok);
  if (immuneTo(target, what) || immuneTo(target, "grabbed")) return { state: "immune", name, what, actor: target.uuid, hidden: hide };
  const old = gripsOn(target, grapplerTok.uuid),
    kept = old.map(e => e.toObject());
  const [eff] = await make(target, [
    {
      name: `${what === "restrained" ? "Restrained" : "Grabbed"} by ${seenBy}`,
      img: game.pf2e.ConditionManager.getCondition(what)?.img,
      rules: [grant(what)],
      kind: "grapple",
      grip: what,
      by: grapplerTok.uuid,
      ends: endsFor(grapplerTok, "end"),
      endsOnMove: grapplerTok.id,
      card,
      origin: { actor: grapplerTok.actor, token: grapplerTok },
      text: `${what === "restrained" ? "Restrained" : "Grabbed"} by ${seenBy} until the end of the grappler's next turn, unless it moves or this creature Escapes.`,
    },
  ]);
  if (old.length)
    await target.deleteEmbeddedDocuments(
      "Item",
      old.map(e => e.id).filter(id => target.items.has(id))
    );
  return {
    state: old.length ? "regrip" : "grip",
    name,
    by,
    what,
    actor: target.uuid,
    token: targetTok.uuid,
    made: eff ? [eff.id] : [],
    removed: kept,
    hidden: hide,
  };
}

/** Take a grappler's grips off a creature (a failed Grapple, an Escape, the grappler's move or turn). Answers the copies taken off. */
async function letGo(target, byUuid) {
  const old = gripsOn(target, byUuid);
  if (!old.length) return [];
  const kept = old.map(e => e.toObject());
  await target.deleteEmbeddedDocuments(
    "Item",
    old.map(e => e.id).filter(id => target.items.has(id))
  );
  return kept;
}

/** Prone on a creature that isn't; answers a row. */
async function prone(tok, actor) {
  const name = tok?.name ?? actor.name;
  if (actor.hasCondition?.("prone")) return { state: "already-prone", name, actor: actor.uuid, hidden: hiddenTok(tok) };
  if (immuneTo(actor, "prone")) return { state: "immune", name, what: "knocked prone", actor: actor.uuid, hidden: hiddenTok(tok) };
  await actor.increaseCondition("prone");
  return { state: "prone", name, actor: actor.uuid, token: tok?.uuid ?? null, added: ["prone"], hidden: hiddenTok(tok) };
}

/** The held weapons a creature could be Disarmed of: held physical weapons, never unarmed. */
const heldWeapons = actor =>
  (actor?.itemTypes?.weapon ?? []).filter(w => w.system?.equipped?.carryType === "held" && w.system?.category !== "unarmed");

/** Act on a basic action's card. Answers the card's flag or null. */
export async function handleManeuver(message, kind = maneuverCardKind(message), { force = false, at = undefined, blocked = [] } = {}) {
  const had = message.flags?.[ID]?.maneuver;
  if (!kind || (had && (!force || !had.undone))) return null; /* review 12: even forced, never twice */
  nowAt = at;
  try {
    return await maneuverOn(message, kind, blocked);
  } finally {
    nowAt = undefined;
  }
}

async function maneuverOn(message, kind, blocked) {
  const ctx = message.flags?.pf2e?.context ?? {},
    degree = degreeOf(ctx.outcome);
  const actor = message.actor,
    tok = message.token ?? tokenOf(actor);
  if (!actor || !tok) return null;
  const targetTok = ctx.target?.token ? await fromUuid(ctx.target.token).catch(() => null) : null,
    target = targetTok?.actor ?? null;
  if (targetTok && (blocked ?? []).includes(targetTok.uuid)) return null; /* review 5: its flat check against the target failed */
  const rows = [],
    by = tok.name ?? actor.name;
  let replaces = null;
  if (ctx.isReroll) {
    /* a hero point's reroll: what the first card did goes back, then this result counts (as after-effects, 0.6.1) */
    const last = actor.flags?.[ID]?.lastManeuver;
    if (
      last &&
      last.kind === kind &&
      !last.replaced &&
      Date.now() - (last.at ?? 0) < REROLL_WITHIN &&
      (!targetTok || last.target === targetTok.uuid)
    ) {
      await undoRows(last.rows ?? []);
      replaces = last.card ?? null;
    }
  }
  try {
    if (degree == null) rows.push({ state: "nodegree", name: by, gmOnly: true });
    else if (!target && kind !== "shove" && kind !== "trip") rows.push({ state: "notarget", name: by, gmOnly: true });
    else {
      const held = !!target && gripsOn(target, tok.uuid).length > 0;
      const r = maneuverResult(kind, degree, { held });
      const tName = targetTok?.name ?? target?.name ?? "?",
        tHidden = hiddenTok(targetTok) || hiddenTok(tok);
      if (r.grip) rows.push(await grip(tok, targetTok, r.grip, { card: message.id }));
      if (r.release) {
        const kept = await letGo(target, tok.uuid);
        if (kept.length) rows.push({ state: "release", name: tName, by, actor: target.uuid, removed: kept, hidden: tHidden });
      }
      if (r.gmChoice) rows.push({ state: "choice", name: tName, by, actor: target.uuid, choice: true, hidden: tHidden });
      if (r.targetProne && target) rows.push(await prone(targetTok, target));
      if (r.selfProne) rows.push(await prone(tok, actor));
      if (r.damage && target) rows.push(await fallDamage(message, tok, targetTok, r.damage));
      if (r.weakened) rows.push(await weakened(message, tok, targetTok));
      if (r.drop) rows.push(await drop(targetTok));
      if (r.selfOffGuard) {
        const [eff] = await make(actor, [
          {
            name: "Off-guard (a critically failed Disarm)",
            img: game.pf2e.ConditionManager.getCondition("off-guard")?.img,
            rules: [grant("off-guard")],
            kind,
            ends: endsFor(tok, "start"),
            card: message.id,
            text: "Off-guard until the start of this creature's next turn, after a critically failed Disarm.",
          },
        ]);
        rows.push({ state: "off-guard", name: by, actor: actor.uuid, made: eff ? [eff.id] : [], hidden: hiddenTok(tok) });
      }
      if (r.feint) rows.push(await feint(message, tok, targetTok, r.feint));
      if (r.free) rows.push(await escapeFrom(tok, targetTok));
      if (r.noEscape) rows.push({ state: "no-escape", name: by, actor: actor.uuid, hidden: hiddenTok(tok) || hiddenTok(targetTok) });
    }
  } finally {
    await actor
      .update({
        [`flags.${ID}.lastManeuver`]: new foundry.data.operators.ForcedReplacement({
          kind,
          card: message.id,
          at: Date.now(),
          rows,
          target: targetTok?.uuid ?? null,
        }),
      })
      .catch(e => console.warn(`${ID} | lastManeuver`, e));
    if (rows.length)
      await message.update({ [`flags.${ID}.maneuver`]: { kind, rows, undone: false, at: Date.now(), ...(replaces ? { replaces } : {}) } });
  }
  return message.flags?.[ID]?.maneuver ?? null;
}

/** Trip's critical success: 1d6 bludgeoning from the fall, rolled and applied. */
async function fallDamage(message, tok, targetTok, formula) {
  const target = targetTok.actor,
    name = targetTok.name ?? target.name,
    was = target.hitPoints?.value ?? null,
    wasTemp = target.hitPoints?.temp ?? 0;
  try {
    const DamageRoll = damageRollClass() ?? Roll; /* code review CM-6 (0.13.5) */
    const roll = await new DamageRoll(formula).evaluate();
    /* review 3: the GMs' only (the damage is applied here, so no one should press its apply buttons; PF2e's damage-taken card is public) */
    /* roll.toMessage drops a whisper (found live): the card is made here */
    await ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ token: tok }),
      flavor: `Trip: critical success, ${esc(shownName(targetTok))} falls (1d6 bludgeoning, applied by the Conditions Manager)`,
      rolls: [roll],
      whisper: ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id),
      flags: { [ID]: { handled: true } },
    });
    await target.applyDamage({ damage: roll, token: targetTok, item: null, shieldBlockRequest: false });
    return {
      state: "damage",
      name,
      what: roll.total,
      actor: target.uuid,
      hp: [was, target.hitPoints?.value ?? null],
      temp: [wasTemp, target.hitPoints?.temp ?? 0],
      hidden: hiddenTok(targetTok) || hiddenTok(tok),
    };
  } catch (e) {
    console.error(`${ID} | trip damage`, e);
    return { state: "error", name };
  }
}

/** Disarm's success: PF2e's own Effect: Disarm (Success) on the target for its one held weapon, with the disarmer as origin, until the
    start of the target's turn. */
async function weakened(message, tok, targetTok) {
  const target = targetTok.actor,
    name = targetTok.name ?? target.name;
  /* review 8: never a natural attack (an NPC's melee item has no category: its unarmed trait, or no weapon behind it, says so) */
  const natural = i => i.system?.category === "unarmed" || (i.system?.traits?.value ?? []).includes("unarmed");
  const strikes = (target.system?.actions ?? []).filter(
    a => a.type === "strike" && a.item && !natural(a.item) && (a.item.type !== "weapon" || a.item.system?.equipped?.carryType === "held")
  );
  const melee = strikes.filter(a => a.item.isMelee ?? true);
  const pick = (melee.length === 1 ? melee : strikes.length === 1 ? strikes : [])[0];
  if (!pick) return { state: "choose-weapon", name, by: tok.name, actor: target.uuid, hidden: hiddenTok(targetTok) };
  const src = await fromUuid(DISARM);
  if (!src) return { state: "error", name };
  const data = src.toObject();
  delete data._id;
  data._stats = { ...(data._stats ?? {}), compendiumSource: DISARM };
  for (const r of data.system.rules ?? []) if (r.key === "ChoiceSet" && r.selection == null) r.selection = pick.slug;
  data.system.context = {
    origin: { actor: tok.actor.uuid, token: tok.uuid, item: null, spellcasting: null, rollOptions: [] },
    target: { actor: target.uuid, token: targetTok.uuid },
    roll: null,
  };
  data.flags = {
    ...(data.flags ?? {}),
    [ID]: { maneuver: { card: message.id, kind: "disarm", ends: endsFor(targetTok, "start"), by: tok.uuid } },
  };
  const [eff] = await target.createEmbeddedDocuments("Item", [data]);
  return {
    state: "weakened",
    name,
    what: pick.label ?? pick.item.name,
    by: tok.name,
    actor: target.uuid,
    made: eff ? [eff.id] : [],
    hidden: hiddenTok(targetTok) || hiddenTok(tok),
  };
}

/** Disarm's critical success: the target's one held weapon falls to the ground. */
async function drop(targetTok) {
  const target = targetTok.actor,
    name = targetTok.name ?? target.name,
    held = heldWeapons(target);
  if (held.length !== 1) return { state: "nodrop", name, actor: target.uuid, hidden: hiddenTok(targetTok) };
  const w = held[0],
    was = { carryType: w.system.equipped.carryType, handsHeld: w.system.equipped.handsHeld ?? 1 };
  await target.changeCarryType(w, { carryType: "dropped", handsHeld: 0 });
  return { state: "dropped", name, what: w.name, actor: target.uuid, item: w.id, carry: was, hidden: hiddenTok(targetTok) };
}

/** Feint: crit, the target is off-guard to the feinter's melee attacks until the end of the feinter's next turn; next, to its next melee
    attack this turn; self, the feinter is off-guard to the target's melee attacks until the end of the feinter's next turn. */
async function feint(message, tok, targetTok, how) {
  const target = targetTok.actor,
    actor = tok.actor,
    by = tok.name ?? actor.name,
    name = targetTok.name ?? target.name;
  const img = game.pf2e.ConditionManager.getCondition("off-guard")?.img;
  if (how === "self") {
    const [eff] = await make(target, [
      {
        name: `Feint: ${shownName(tok)} is off-guard to me`,
        img,
        rules: [offGuardVs(actor.signature)],
        kind: "feint",
        by: tok.uuid,
        ends: endsFor(tok, "end"),
        card: message.id,
        text: `${shownName(tok)} is off-guard to this creature's melee attacks until the end of its next turn (a critically failed Feint).`,
      },
    ]);
    return { state: "feint-self", name, by, actor: target.uuid, made: eff ? [eff.id] : [], hidden: hiddenTok(tok) || hiddenTok(targetTok) };
  }
  const crit = how === "crit";
  const [eff] = await make(actor, [
    {
      name: `Feint: ${shownName(targetTok)} is off-guard to me`,
      img,
      rules: [offGuardVs(target.signature)],
      kind: "feint",
      by: tok.uuid,
      ends: endsFor(tok, "end", { current: !crit }),
      oneAttack: crit ? null : targetTok.uuid,
      card: message.id,
      text: crit
        ? `${shownName(targetTok)} is off-guard to this creature's melee attacks until the end of its next turn.`
        : `${shownName(targetTok)} is off-guard to this creature's next melee attack before the end of its current turn.`,
    },
  ]);
  return {
    state: crit ? "feint-crit" : "feint-next",
    name,
    by,
    actor: actor.uuid,
    made: eff ? [eff.id] : [],
    hidden: hiddenTok(tok) || hiddenTok(targetTok),
  };
}

/** Escape: the escaper is free of what the creature it escaped imposed: this module's grips by it, or, with none from anyone, a plain
    grabbed or restrained (one the Encounter Runner's monster put on). */
async function escapeFrom(tok, fromTok) {
  const actor = tok.actor,
    name = tok.name ?? actor.name,
    by = fromTok?.name ?? "?";
  const kept = await letGo(actor, fromTok?.uuid);
  const words = kept.map(e => e.flags?.[ID]?.maneuver?.grip).filter(Boolean);
  const plain = [];
  if (!kept.length && !gripsOn(actor).length)
    for (const slug of ["restrained", "grabbed"]) {
      const c = (actor.itemTypes?.condition ?? []).find(x => x.slug === slug && !x.flags?.pf2e?.grantedBy && !x.system?.references?.parent);
      if (c) {
        await actor.decreaseCondition(slug, { forceRemove: true }).catch(e => console.warn(`${ID} | escape`, e));
        if (!actor.hasCondition?.(slug)) plain.push(slug);
      }
    }
  const hide = hiddenTok(tok) || hiddenTok(fromTok);
  if (!kept.length && !plain.length) return { state: "not-held", name, by, actor: actor.uuid, hidden: hide };
  return {
    state: "free",
    name,
    by,
    what: [...new Set([...words, ...plain])].join(" and ") || "the grip",
    actor: actor.uuid,
    removed: kept,
    cleared: plain,
    hidden: hide,
  };
}

/* ---------- ending held-over effects ---------- */

/** Post a card for what ended (a turn, a move, fascinated), with the GM's Undo. */
async function endCard(rows, speakerTok) {
  if (!rows.length) return null;
  /* review 2: a card that names a hidden creature (the turn's or the mover's) is the GMs' */
  const hidden = rows.every(r => r.hidden) || hiddenTok(speakerTok);
  return ChatMessage.implementation.create({
    speaker: speakerTok ? ChatMessage.implementation.getSpeaker({ token: speakerTok }) : ChatMessage.implementation.getSpeaker(),
    content: "",
    whisper: hidden ? ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id) : [],
    flags: { [ID]: { handled: true, maneuver: { kind: "ended", rows, undone: false, at: Date.now() } } },
  });
}

/** The creatures to look through: every token on the scenes of started fights, plus the given one. */
/** The creatures to look through: every started fight's combatants and the viewed scene's tokens. Code review CM-10 (0.13.5): kept on
    purpose, not shared.mjs's actorsAround: grips, Feint and fascination are about who is in the fight or on the scene, and this runs on
    every chat card (a walk of every scene each time would cost for nothing). */
function creaturesAround() {
  const seen = new Map();
  for (const c of game.combats?.contents ?? [])
    for (const x of c.combatants) if (x.actor) seen.set(x.actor.uuid, { actor: x.actor, tok: x.token });
  for (const t of canvas?.scene?.tokens ?? []) if (t.actor) seen.set(t.actor.uuid, { actor: t.actor, tok: t });
  return [...seen.values()];
}

const endWhat = e => {
  const m = e.flags[ID].maneuver;
  return m.grip ? `${m.grip} (${e.name})` : e.name;
};

/** At a turn's start or end: held-over effects that end on this creature's turn go; skipped ones count down. */
export async function turnEdge(combatant, when) {
  if (!isActiveGM() || !on() || !combatant?.tokenId) return [];
  const combat = combatant.parent,
    rows = [];
  for (const { actor, tok } of creaturesAround()) {
    const gone = [],
      counted = [];
    for (const e of heldOver(actor)) {
      const res = turnEdgeEnds(e.flags[ID].maneuver.ends, { tokenId: combatant.tokenId, when, combat: combat?.id });
      if (res === "end") gone.push(e);
      else if (res === "count") counted.push(e);
    }
    if (counted.length)
      await actor.updateEmbeddedDocuments(
        "Item",
        counted.map(e => ({ _id: e.id, [`flags.${ID}.maneuver.ends.skip`]: Math.max(0, (e.flags[ID].maneuver.ends.skip ?? 1) - 1) }))
      );
    if (!gone.length) continue;
    const kept = gone.map(e => e.toObject());
    await actor.deleteEmbeddedDocuments(
      "Item",
      gone.map(e => e.id).filter(id => actor.items.has(id))
    );
    rows.push({
      state: "ended",
      name: tok?.name ?? actor.name,
      what: gone.map(endWhat).join(", "),
      why: `${when === "end" ? "the end" : "the start"} of ${combatant.token?.name ?? combatant.name}'s turn`,
      actor: actor.uuid,
      removed: kept,
      hidden: hiddenTok(tok),
    });
  }
  await endCard(rows, combatant.token);
  return rows;
}

/** A grappler that moves lets go. */
export async function grapplerMoved(tokenDoc) {
  if (!isActiveGM() || !on() || !tokenDoc) return [];
  const rows = [];
  for (const { actor, tok } of creaturesAround()) {
    const kept = await letGo(actor, tokenDoc.uuid);
    if (!kept.length) continue;
    rows.push({
      state: "ended",
      name: tok?.name ?? actor.name,
      what: kept.map(e => e.flags[ID].maneuver.grip).join(", "),
      why: `${tokenDoc.name} moved away`,
      actor: actor.uuid,
      removed: kept,
      hidden: hiddenTok(tok),
    });
  }
  await endCard(rows, tokenDoc);
  return rows;
}

/** After a melee attack: a Feint's "next melee attack" off-guard is used up. */
async function feintUsed(message) {
  const actor = message.actor,
    ctx = message.flags?.pf2e?.context;
  if (!actor || !ctx?.target?.token) return;
  if (!(ctx.options ?? []).includes("item:melee")) return;
  const used = heldOver(actor).filter(e => e.flags[ID].maneuver.oneAttack === ctx.target.token);
  if (used.length)
    await actor.deleteEmbeddedDocuments(
      "Item",
      used.map(e => e.id).filter(id => actor.items.has(id))
    );
}

/** What a card does against whom, for fascinated: an attack, a hostile check, damage taken (not persistent, not healing), a save
    against another creature's effect. Answers { by, against: [{ id, alliance }] } or null. */
export async function hostileAct(message) {
  const ctx = message.flags?.pf2e?.context;
  if (!ctx?.type) return null;
  const who = a => (a ? { id: a.uuid, alliance: a.alliance ?? null } : null);
  if (ctx.type === "attack-roll" || (/check$/.test(ctx.type) && hostileCheck(ctx.options))) {
    const t = ctx.target?.actor ? await fromUuid(ctx.target.actor).catch(() => null) : null;
    return t ? { by: message.actor?.uuid ?? null, against: [who(t)] } : null;
  }
  if (ctx.type === "damage-taken") {
    /* the card names no source: damage on the creature's own turn (its persistent damage, its own doing) isn't counted */
    const ad = message.flags.pf2e.appliedDamage,
      actor = message.actor;
    if (!ad || ad.isHealing || !actor) return null;
    /* code review CM-18 (0.13.11): PF2e's card names who dealt it when it was applied from a card (an always-hit spell such as Force
       Barrage, an area's damage): that creature did it, whose turn it is doesn't matter */
    /* second review: persistent damage names the creature that caused the condition, but taking it is no one's action */
    const origin = message.flags.pf2e.origin;
    const src = origin?.actor && origin.type !== "condition" ? await fromUuid(origin.actor).catch(() => null) : null;
    if (src && src.uuid !== actor.uuid) return { by: src.uuid, against: [who(actor)] };
    const own = game.combats?.some(c => c.started && c.combatant?.actor === actor);
    return own ? null : { by: null, against: [who(actor)] };
  }
  if (ctx.type === "saving-throw" && ctx.origin?.actor && message.actor) {
    const o = await fromUuid(ctx.origin.actor).catch(() => null);
    if (o && o.uuid !== message.actor.uuid && o.alliance !== message.actor.alliance) return { by: o.uuid, against: [who(message.actor)] };
  }
  return null;
}

/** Fascinated ends on a hostile action against the creature or its allies (every creature, whoever made the card). */
export async function fascinationCheck(message) {
  if (!isActiveGM() || !on() || message.flags?.[ID]?.maneuver?.kind === "ended") return [];
  const all = creaturesAround(),
    fasc = all.filter(x => x.actor.hasCondition?.("fascinated"));
  if (!fasc.length) return [];
  const act = await hostileAct(message);
  if (!act) return [];
  const ids = new Set(
    fascinationEnds(
      act,
      fasc.map(x => ({ id: x.actor.uuid, alliance: x.actor.alliance ?? null, fascinated: true }))
    )
  );
  if (!ids.size) return [];
  const rows = [];
  for (const { actor, tok } of fasc) {
    if (!ids.has(actor.uuid)) continue;
    const c = actor.getCondition?.("fascinated");
    if (!c) continue;
    const granter = c.flags?.pf2e?.grantedBy?.id ? actor.items.get(c.flags.pf2e.grantedBy.id) : null;
    const removed = [],
      cleared = [];
    if (granter?.type === "effect") {
      removed.push(granter.toObject());
      await actor.deleteEmbeddedDocuments("Item", [granter.id]);
    } else {
      await actor.decreaseCondition("fascinated", { forceRemove: true }).catch(e => console.warn(`${ID} | fascinated`, e));
      cleared.push("fascinated");
    }
    rows.push({
      state: "ended",
      name: tok?.name ?? actor.name,
      what: "fascinated",
      why: "a hostile action against it or an ally",
      actor: actor.uuid,
      removed,
      cleared,
      hidden: hiddenTok(tok),
    });
  }
  await endCard(rows, null);
  return rows;
}

/* ---------- the GM's choice after a critically failed Grapple, and Undo ---------- */

/** The GM picks what the target does after a critically failed Grapple: grab the grappler, or knock it prone. */
export async function gmChoice(message, pick) {
  const mv = message?.flags?.[ID]?.maneuver;
  if (!game.user.isGM || !mv || mv.undone || mv.picked) return null;
  const ctx = message.flags.pf2e?.context ?? {},
    tok = message.token ?? tokenOf(message.actor);
  const targetTok = ctx.target?.token ? await fromUuid(ctx.target.token).catch(() => null) : null;
  if (!tok || !targetTok) return null;
  const row = pick === "grab" ? await grip(targetTok, tok, "grabbed", { card: message.id }) : await prone(tok, tok.actor);
  await message.update({ [`flags.${ID}.maneuver.rows`]: [...mv.rows, row], [`flags.${ID}.maneuver.picked`]: pick });
  return row;
}

/** The GM's Undo: take off what the card put on, put back what it took off. */
export async function undoManeuver(message) {
  return undoOnce(message, "maneuver", async mv => {
    /* code review CM-2 (0.13.5): the one Undo */
    const roller = message.actor;
    if (roller?.flags?.[ID]?.lastManeuver?.card === message.id)
      await roller.update({ [`flags.${ID}.lastManeuver.replaced`]: true }).catch(e => console.warn(`${ID} | lastManeuver`, e));
    await undoRows(mv.rows ?? []);
  });
}
undoFor("maneuver", undoManeuver);

async function undoRows(rows) {
  for (const r of [...rows].reverse()) {
    const doc = r.actor ? await fromUuid(r.actor).catch(() => null) : null,
      actor = doc?.actor ?? doc;
    if (!actor) continue;
    try {
      const made = (r.made ?? []).filter(id => actor.items.has(id));
      if (made.length) await actor.deleteEmbeddedDocuments("Item", made);
      if (r.removed?.length)
        await restoreCopies(
          actor,
          r.removed.filter(d => !actor.items.has(d._id))
        );
      for (const slug of r.cleared ?? []) if (!actor.hasCondition?.(slug)) await actor.increaseCondition(slug);
      for (const slug of r.added ?? []) if (actor.hasCondition?.(slug)) await actor.decreaseCondition(slug, { forceRemove: true });
      if (r.state === "dropped" && r.item && actor.items.get(r.item))
        await actor.changeCarryType(actor.items.get(r.item), {
          carryType: r.carry?.carryType ?? "held",
          handsHeld: r.carry?.handsHeld ?? 1,
        });
      if (r.state === "damage" && r.hp?.[0] != null && actor.hitPoints?.value === r.hp[1])
        await actor.update({ "system.attributes.hp.value": r.hp[0], ...(r.temp ? { "system.attributes.hp.temp": r.temp[0] } : {}) });
    } catch (e) {
      console.warn(`${ID} | undo`, e);
    }
  }
}

/* ---------- the card ---------- */

export function renderManeuver(message, html) {
  const mv = message?.flags?.[ID]?.maneuver;
  if (!mv || !html?.querySelector) return;
  html.querySelector(".acm-maneuver")?.remove();
  if (!game.user.isGM && message.isContentVisible === false) return;
  const words = maneuverWords(mv.rows ?? [], { undone: mv.undone, gm: game.user.isGM });
  if (game.user.isGM && !mv.undone)
    for (const r of mv.rows ?? []) {
      if (r.state === "nodegree")
        words.push(`${r.name}'s check was rolled with no DC, so its result isn't known: put its result on by hand.`);
      if (r.state === "notarget") words.push(`No target was named: put the result on by hand.`);
    }
  if (!words.length) return;
  const box = document.createElement("div");
  box.className = "acm-maneuver";
  box.style.cssText =
    "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  const p = document.createElement("p");
  p.style.margin = "0";
  p.textContent = words.join(" ");
  box.append(p);
  const button = (label, title, flag) => {
    box.append(cardButton(label, () => ask(message, flag), { title, what: "maneuver", data: { acmManeuver: flag } }));
  };
  if (game.user.isGM && !mv.undone) {
    if ((mv.rows ?? []).some(r => r.choice) && !mv.picked) {
      button("Target grabs back", "The target grabs the grappler, as a successful Grapple", "grab");
      button("Knock prone", "The target knocks the grappler prone", "prone");
    }
    if (
      (mv.rows ?? []).some(
        r => r.made?.length || r.removed?.length || r.added?.length || r.cleared?.length || r.state === "dropped" || r.state === "damage"
      )
    )
      button("Undo", "Put back what this changed", "undo");
  }
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}

/** A GM's click: to the active GM's page by the one request (code review CM-2, 0.13.5; only a GM may ask, review 6). */
onAsk("maneuverChoice", (card, d) => gmChoice(card, d.pick));
const ask = (message, what) => (what === "undo" ? askUndo(message, "maneuver") : askActiveGM(message, "maneuverChoice", { pick: what }));

export function maneuverHooks() {
  Hooks.on("pf2e.startTurn", combatant => {
    if (isActiveGM()) later(() => turnEdge(combatant, "start"));
  });
  Hooks.on("pf2e.endTurn", combatant => {
    if (isActiveGM()) later(() => turnEdge(combatant, "end"));
  });
  Hooks.on("moveToken", (tokenDoc, movement) => {
    if (!isActiveGM()) return;
    const a = movement?.origin,
      b = movement?.destination;
    if (!a || !b || (a.x === b.x && a.y === b.y)) return;
    later(() => grapplerMoved(tokenDoc));
  });
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM() || !on()) return;
    if (message.flags?.pf2e?.context?.type === "attack-roll") later(() => feintUsed(message));
    if (message.flags?.pf2e?.context?.type)
      later(() => fascinationCheck(message)); /* code review CM-11 (0.13.6): only a check, damage or save card can be a hostile act */
  });
}
