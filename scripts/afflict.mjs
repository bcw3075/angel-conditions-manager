/* Afflictions (0.6.0): a poison or disease from a failed save goes on as an effect that keeps its stages; the conditions of each
   stage go on with it and its damage is applied; when a stage's time is up (the clock, or the creature's own turns in an encounter)
   the creature saves again and the stage goes up or down. A creature a player owns gets a Save button; any other is rolled on the
   active GM's page. A Strike that hits with a poison (its attack effects) asks for the first save the same way. All automatic work
   on the active GM's page. (PF2e 8.7.0's own affliction item throws in a release build.) */
import { ID, restoreCopies, handedOver } from "./effect.mjs";
import { mirrorSettled } from "./mirror.mjs";
import { usesDying } from "./dying.mjs";
import {
  button as cardButton,
  actorsAround,
  askUndo,
  damageCardAfter,
  damageRollClass,
  docSync,
  esc,
  isActiveGM,
  later,
  askActiveGM,
  onAsk,
  tokenOf,
  undoFor,
  undoOnce,
} from "./shared.mjs";
import {
  parseAffliction,
  isAfflictionItem,
  initialStage,
  exposeAgain,
  stageAfterSave,
  afflictWords,
  nextDue,
  secondsOf,
  stageWords,
  pickOneOf,
  conditionWords,
} from "./afflictlogic.mjs";
import { REROLL_WITHIN, cap } from "./commonlogic.mjs";

export const afflictOn = () => {
  try {
    return game.settings.get(ID, "afflictions");
  } catch {
    return false;
  }
};
const now = () => game.time.worldTime;
const Forced = v => new foundry.data.operators.ForcedReplacement(v);
const slugOf = s =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const TRAITS = ["poison", "disease", "curse", "virulent", "inhaled", "ingested", "injury", "contact"];

/** The affliction kept on an effect, or null. */
export const afflictionOf = item => (item?.type === "effect" ? (item.flags?.[ID]?.affliction ?? null) : null);
/** A creature's affliction effects. */
export const afflictionsOf = actor => (actor?.itemTypes?.effect ?? []).filter(e => afflictionOf(e));
/** The affliction effect that gave a condition (0.6.0), or null. */
export function afflictedBy(item) {
  const id = item?.flags?.[ID]?.afflicted;
  if (!id) return null;
  const e = item.actor?.items?.get(id);
  return afflictionOf(e) ? e : null;
}
/** Is the creature in the running encounter? Then rounds count on its own turns. */
const fighting = actor => {
  const c = actor?.combatant;
  return !!(c && c.parent?.started);
};
const maxStage = aff => Math.max(...aff.stages.map(s => s.n));
const stageLen = aff => {
  const s = aff.stages.find(x => x.n === aff.stage);
  return s?.rolled ?? s?.duration ?? null;
};
const turnsFor = (actor, len) =>
  len?.unit === "rounds" && Number.isFinite(Number(len.value)) && fighting(actor) ? { left: Number(len.value), armed: false } : null;
/** A length with dice in it, rolled ({ value: "1d4", unit } to { value: 3, unit }). */
async function rolled(len) {
  if (!len || Number.isFinite(Number(len.value))) return len;
  const r = await new Roll(String(len.value)).evaluate();
  return { value: r.total, unit: len.unit, formula: String(len.value) };
}

/** Whom an affliction's cards go to: a creature a player owns, the GMs and its owners; any other, the GMs only. */
function recipients(actor) {
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  if (!actor?.hasPlayerOwner) return gms;
  return [...new Set([...gms, ...game.users.filter(u => !u.isGM && actor.testUserPermission?.(u, "OWNER")).map(u => u.id)])];
}

/** The module's card about an affliction. kind: start, onset, again, save, due, max, cured, exposed. extra: { kept, seq, undo, ... }. */
async function postCard(actor, effect, kind, r, extra = {}) {
  const token = tokenOf(actor),
    name = token?.name ?? actor.name;
  const words = afflictWords({ ...r, name, kind });
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ token: token?.document ?? token, actor }),
    content: `<p>${esc(words)}</p>`,
    whisper: recipients(actor),
    flags: {
      [ID]: {
        handled: true,
        afflictCard: { kind, actor: actor.uuid, effect: effect?.id ?? null, words, at: Date.now(), undone: false, stageSeq: r.aff?.seq ?? null, ...extra },
      },
    },
  });
}

/** The effect's name: the affliction, with its stage. */
const effectName = aff => `${aff.source} (${aff.stage ? `stage ${aff.stage}` : "onset"})`;

/** Put a stage's conditions on (the last stage's ones go first), with the effect as their giver. */
async function stageConditions(actor, effect, aff) {
  const old = actor.items.filter(i => i.type === "condition" && i.flags?.[ID]?.afflicted === effect.id).map(i => i.id);
  if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
  const s = aff.stages.find(x => x.n === aff.stage);
  if (!s) return [];
  const make = [];
  for (const c of [...s.conditions, ...(s.picked ?? [])]) {
    const cond = game.pf2e.ConditionManager.getCondition(c.slug);
    if (!cond) continue;
    cond.updateSource({ "flags.pf2e.grantedBy.id": effect.id, [`flags.${ID}.afflicted`]: effect.id });
    if (cond.system?.value?.isValued && Number(c.value) > 1) cond.updateSource({ "system.value.value": Number(c.value) });
    make.push(cond.toObject());
  }
  return make.length ? actor.createEmbeddedDocuments("Item", make) : [];
}

/** A stage's damage, applied through PF2e (immunities and resistances count); persistent damage goes on as its condition.
    Answers { words, undo: { cards: [damage-taken card ids], items: [persistent condition ids] } } for a later Undo or reroll. */
async function stageDamage(actor, aff) {
  const s = aff.stages.find(x => x.n === aff.stage),
    undo = { cards: [], items: [] };
  if (!s?.damage?.length) return { words: "", undo };
  const plain = s.damage.filter(d => !d.persistent),
    out = [];
  if (plain.length) {
    const DamageRoll = damageRollClass() ?? Roll; /* code review CM-6 (0.13.5): warned once when PF2e no longer has it */
    const f = plain.length > 1 ? `{${plain.map(d => `${d.formula}[${d.type}]`).join(",")}}` : `${plain[0].formula}[${plain[0].type}]`;
    const roll = await new DamageRoll(f).evaluate();
    const token = tokenOf(actor),
      doc = token?.document ?? token,
      what = `${roll.total} ${plain.map(d => d.type).join(" and ")} damage (${roll.formula})`;
    if (doc) {
      const before = new Set(game.messages.contents.slice(-20).map(m => m.id));
      await actor.applyDamage({
        damage: roll,
        token: doc,
        rollOptions: new Set([...aff.traits.map(t => `item:trait:${t}`), ...aff.traits]),
        breakdown: [`${aff.source}, stage ${aff.stage}: ${roll.formula}`],
      });
      const card = damageCardAfter(before, actor);
      if (card) undo.cards.push(card.id);
      /* PF2e posts the damage-taken card to everyone: a creature no player owns keeps its affliction's damage to the GMs */
      if (card && aff.hidden && !card.whisper?.length) await card.update({ whisper: game.users.filter(u => u.isGM).map(u => u.id) });
      out.push(`${what} applied`);
    } else out.push(`${what} to apply by hand (no token on this scene)`);
  }
  for (const d of s.damage.filter(x => x.persistent)) {
    const c = game.pf2e.ConditionManager.getCondition("persistent-damage");
    if (!c) continue;
    c.updateSource({ system: { persistent: { formula: d.formula, damageType: d.type, dc: 15 } } });
    const [made] = await actor.createEmbeddedDocuments("Item", [c.toObject()]);
    if (made) undo.items.push(made.id);
    out.push(`persistent ${d.formula} ${d.type}`);
  }
  return { words: out.join("; "), undo };
}

/** Take back what a card's stage did to hit points (PF2e's own damage Undo) and the persistent damage it put on. */
async function revertDamage(actor, undo) {
  for (const id of undo?.cards ?? []) {
    const m = game.messages.get(id),
      applied = m?.flags?.pf2e?.appliedDamage;
    if (!applied || applied.isReverted) continue;
    const target = docSync(applied.uuid);
    if (target?.undoDamage) {
      await target.undoDamage(applied);
      await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
    }
  }
  const items = (undo?.items ?? []).filter(id => actor.items.has(id));
  if (items.length) await actor.deleteEmbeddedDocuments("Item", items);
}

/** Write the affliction on its effect whole (a merge would keep keys of an older stage). */
const writeAff = (effect, aff) => effect.update({ name: effectName(aff), [`flags.${ID}.affliction`]: Forced(aff) });

/** Move an affliction to a stage at a time: its length (dice rolled), which of its "one of these" conditions go on (0.14.3: at random, or
    the GM's answer; keepPick: as they were), the next save, the conditions, and its damage when asked. */
async function enterStage(actor, effect, aff, stage, { at = now(), damage = true, passes = 0, keepPick = false } = {}) {
  aff = foundry.utils.deepClone(aff);
  aff.stage = stage;
  aff.passes = passes;
  aff.seq = (aff.seq ?? 0) + 1;
  aff.asked = null;
  aff.stageAt = at;
  const s = aff.stages.find(x => x.n === stage);
  if (s) {
    delete s.rolled;
    if (s.duration && !Number.isFinite(Number(s.duration.value))) s.rolled = await rolled(s.duration);
    if (s.oneOf && !(keepPick && s.picked)) s.picked = pickOneOf(s.oneOf, { choice: aff.choice ?? [] });
  }
  if (aff.stagesFrom == null) {
    aff.stagesFrom = at;
    aff.endsAt = aff.maxSeconds != null ? at + aff.maxSeconds : null;
  }
  aff.nextAt = nextDue(aff, at);
  aff.turns = turnsFor(actor, stageLen(aff));
  await writeAff(effect, aff);
  await stageConditions(actor, effect, aff);
  const hurt = damage ? await stageDamage(actor, aff) : { words: "", undo: { cards: [], items: [] } };
  return { aff, hurt: hurt.words, undo: hurt.undo };
}

/** Lower an affliction by stages (Restoration, Cleanse Affliction: 0.12.1): never below stage 1 and no damage; marked (`restored`, `cleansed`) so it happens once. Answers
    { was, to } (the affliction as it was, for the Undo), or null. */
export async function lowerStage(actor, effect, by, mark = "restored") {
  const aff = afflictionOf(effect);
  if (!actor || !aff?.stage || aff.stage <= 1 || aff[mark]) return null;
  const was = foundry.utils.deepClone(aff),
    to = Math.max(1, aff.stage - by);
  const done = await enterStage(actor, effect, aff, to, { damage: false });
  await writeAff(effect, { ...done.aff, [mark]: true });
  await carryPick(actor, effect);
  return { was, to };
}

/** The Undo of lowerStage: the stage it was at, with its conditions, timed from now. */
export async function restoreStage(actor, effect, was) {
  if (!actor || !effect || !was?.stage) return;
  /* review: the stage starts again from now (as lowerStage did), so an old next-save time in the past doesn't fire at once */
  const done = await enterStage(actor, effect, was, was.stage, { damage: false, keepPick: true });
  await writeAff(effect, { ...done.aff, restored: !!was.restored, cleansed: !!was.cleansed });
  await carryPick(actor, effect);
}

/** The exposures already acted on, by the save's key (a reload reading a card's rows again changes nothing), with the card that
    says what it did (so a reroll can take that back). */
const exposures = actor => actor?.flags?.[ID]?.exposures ?? [];
async function keepExposure(actor, rec) {
  const list = [...exposures(actor).filter(x => x.key !== rec.key), rec].slice(-20);
  await actor.update({ [`flags.${ID}.exposures`]: Forced(list) });
}

/** A failed save against a poison or disease (or the GM's drop): the affliction goes on, at stage 1 (2 on a critical failure) or
    in its onset; a poison already in its stages goes up instead; a disease or curse already there changes nothing. A reroll of a
    save already acted on (Toolbelt's row: the same key; PF2e: a new card, so the latest exposure from the same source) takes back
    what the first result did and acts on the new one. Answers { state, effect }. opts: { degree, dc, stat, key, by, reroll }. */
export async function afflict(actor, item, { degree = 1, dc = null, stat = null, key = null, by = null, reroll = false } = {}) {
  if (!actor || !item) return { state: "none" };
  const traits = item.system?.traits?.value ?? [];
  const parsed = parseAffliction(item.system?.description?.value, { traits });
  if (!isAfflictionItem(traits, parsed)) return { state: "none" };
  let had = key ? exposures(actor).find(x => x.key === key) : null;
  if (!had && reroll)
    had =
      exposures(actor)
        .filter(x => x.origin === item.uuid && Date.now() - x.at < REROLL_WITHIN && !x.replaced)
        .at(-1) ?? null;
  if (had && had.key === key && had.degree === degree) return { state: "seen" };
  if (had) {
    /* the first result never happened: put back what its card did (the damage too), then act on this one */
    const card = had.card ? game.messages.get(had.card) : null;
    if (card && !card.flags?.[ID]?.afflictCard?.undone) {
      await restore(actor, card, { bump: false });
      await card.update({ [`flags.${ID}.afflictCard.undone`]: true, [`flags.${ID}.afflictCard.rerolled`]: true });
    }
    if (had.key !== key) await keepExposure(actor, { ...had, replaced: true });
  }
  const keep = (state, effect = null, card = null) =>
    key
      ? keepExposure(actor, { key, origin: item.uuid, degree, state, effect: effect?.id ?? null, card: card?.id ?? null, at: Date.now() })
      : null;
  const poison = traits.includes("poison");
  const same = afflictionsOf(actor).find(e => {
    const a = afflictionOf(e);
    return a.origin === item.uuid || a.source === item.name;
  });
  if (same) {
    const a = afflictionOf(same);
    if (!a.stage && degree < 2 && had) {
      /* a reroll in the onset: the stage it will start at */
      const to = initialStage(degree, maxStage(a));
      if (to && to !== a.onsetStage) await writeAff(same, { ...a, onsetStage: to });
      await keep("again", same);
      return { state: "again", effect: same };
    }
    const to = exposeAgain(a.stage, degree, { maxStage: maxStage(a), poison });
    if (to === a.stage) {
      await keep("already", same);
      return { state: "already", effect: same };
    }
    const kept = same.toObject();
    const { aff, hurt, undo } = await enterStage(actor, same, { ...a, restored: false }, to, {
      damage: true,
    }); /* a new exposure: Restoration may lessen it again (0.12.1); Cleanse Affliction's mark stays for the case */
    const card = await postCard(actor, same, "again", { source: aff.source, from: a.stage, to, aff, hurt }, { kept, hurt, undo });
    await keep("again", same, card);
    return { state: "again", effect: same };
  }
  const first = initialStage(degree, maxStage(parsed));
  if (!first) {
    await keep("saved");
    return { state: "saved" };
  }
  const save = { dc: Number(dc) > 0 ? Number(dc) : (parsed.save?.dc ?? null), stat: stat || parsed.save?.stat || "fortitude" };
  if (!save.dc) return { state: "nodc" };
  const onset = await rolled(parsed.onset),
    max = await rolled(parsed.max); /* a length in dice ("1d4 days") is rolled once */
  const hidden = !actor.hasPlayerOwner;
  const aff = {
    source: item.name,
    origin: item.uuid,
    by: by ?? item.actor?.uuid ?? null,
    traits: traits.filter(t => TRAITS.includes(t)),
    dc: save.dc,
    stat: save.stat,
    virulent: parsed.virulent,
    noReduce: parsed.noReduce,
    stages: parsed.stages,
    onset,
    onsetSeconds: secondsOf(onset),
    max,
    maxSeconds: secondsOf(max),
    unread: parsed.unread,
    stage: 0,
    onsetStage: first,
    startedAt: now(),
    stagesFrom: null,
    endsAt: null,
    stageAt: now(),
    nextAt: null,
    turns: null,
    passes: 0,
    seq: 0,
    asked: null,
    hidden,
  };
  if (aff.onsetSeconds) {
    aff.nextAt = now() + aff.onsetSeconds;
    aff.turns = turnsFor(actor, onset);
  }
  const [effect] = await actor.createEmbeddedDocuments("Item", [
    {
      type: "effect",
      name: effectName(aff),
      img: item.img,
      /* a creature no player owns: its affliction is the GM's to know (no token icon, unidentified to players) */
      system: {
        duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
        tokenIcon: { show: !hidden },
        unidentified: hidden,
        rules: [],
        level: { value: Number(item.level ?? item.system?.level?.value) || 0 },
        description: { value: item.system?.description?.value ?? "" },
        /* PF2e wants an origin actor: a poison from the compendium or the GM's drop has none */
        context: aff.by
          ? { origin: { actor: aff.by, token: null, item: item.uuid, spellcasting: null, rollOptions: [] }, target: null, roll: null }
          : null,
      },
      flags: { [ID]: { affliction: aff } },
    },
  ]);
  if (!effect) return { state: "error" };
  const words = { source: aff.source, to: 0, aff, onsetStage: first };
  let hurt = "",
    undo = null;
  if (!aff.onsetSeconds) {
    const done = await enterStage(actor, effect, aff, first, { damage: true });
    words.aff = done.aff;
    words.to = first;
    hurt = done.hurt;
    undo = done.undo;
  }
  const card = await postCard(actor, effect, "start", { ...words, hurt }, { created: true, hurt, undo });
  await keep("on", effect, card);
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
  const aff = afflictionOf(effect);
  if (!actor || !aff?.stage) return null;
  const save = actor.saves?.[aff.stat || "fortitude"];
  if (!save) {
    ui.notifications?.warn(`${actor.name} has no ${aff.stat} save.`);
    return null;
  }
  return save.roll({
    dc: { value: aff.dc },
    label: `${aff.source}: ${stageWords(aff.stage, aff).replace(/:.*$/, "")}`,
    extraRollOptions: [`acm:afflict:${effect.id}:${aff.seq}`, ...aff.traits.map(t => `item:trait:${t}`), `item:slug:${slugOf(aff.source)}`],
    ...(auto ? { skipDialog: true, messageMode: aff.hidden ? "gm" : "public" } : {}) /* PF2e 8.7.0 checks take messageMode, not rollMode */,
  });
}

/** A stage's time is up: a creature a player owns gets the Save card (once), any other saves now. Marked asked only once the
    card or the roll is made (a failed roll is tried again at the next clock tick). */
async function saveDue(actor, effect) {
  const aff = afflictionOf(effect);
  if (!aff?.stage || aff.asked === aff.seq) return;
  let done = null;
  if (actor.hasPlayerOwner)
    done = await postCard(actor, effect, "due", { source: aff.source, from: aff.stage, aff, stat: cap(aff.stat) }, { seq: aff.seq });
  else
    done = await rollStageSave(actor, effect, { auto: true }).catch(e => {
      console.error(`${ID} | stage save`, e);
      return null;
    });
  const live = actor.items.get(effect.id),
    now2 = afflictionOf(live);
  if (now2?.seq !== aff.seq) return;
  const due = now2.due?.seq === aff.seq ? now2.due : { seq: aff.seq, at: now() }; /* when it was first asked */
  if (done || due !== now2.due) await writeAff(live, { ...now2, due, ...(done ? { asked: aff.seq } : {}) });
}

/** A dead creature saves against nothing (0.14.3): its affliction waits, and its stage starts again from now if it comes back to life.
    Answers true while it waits. */
async function heldByDeath(actor, effect) {
  const aff = afflictionOf(effect),
    /* PF2e calls any creature at 0 HP dead until it has dying or unconscious, and those come a moment after the damage (its own stage's
       too): one that goes dying is dead only when marked so */
    dead = usesDying(actor) ? !!actor.hasCondition?.("dead") || !!actor.statuses?.has?.("dead") || !!actor.combatant?.isDefeated : !!actor.isDead;
  if (!aff || dead === !!aff.waiting) return dead;
  if (dead) {
    await writeAff(effect, { ...aff, waiting: true });
    return true;
  }
  const back = { ...aff, waiting: false, asked: null, seq: (aff.seq ?? 0) + 1, stageAt: now() };
  back.nextAt = nextDue(back, now());
  back.turns = turnsFor(actor, back.stage ? stageLen(back) : back.onset);
  await writeAff(effect, back);
  await carryPick(actor, effect);
  return false;
}

/** How long past its maximum duration an affliction waits for a save that was asked and not made, in seconds of the world's clock. */
const ANSWER_WITHIN = 600;

/** What is due on one affliction now (the clock, an encounter's end): its maximum duration, the onset's end, a stage's save. */
async function checkOne(actor, effect) {
  for (let guard = 0; guard < 100; guard++) {
    const live = actor.items.get(effect?.id);
    if (!afflictionOf(live) || (await heldByDeath(actor, live))) return;
    const aff = afflictionOf(live);
    const t = now(),
      inFight = fighting(actor),
      byTurns = inFight && (aff.turns?.left ?? 0) > 0, /* rounds count on its own turns; 0 left: its save is due (0.14.3: asked again after an Undo or a roll that failed) */
      due = !byTurns && aff.nextAt != null && t >= aff.nextAt;
    /* 0.14.3: a jump of the clock past the maximum duration: the saves that came before its end are rolled first. One still not made when
       the clock has gone on for ANSWER_WITHIN since it was asked is not waited for */
    const tooLate = aff.due?.seq === aff.seq && t >= aff.due.at + ANSWER_WITHIN;
    if (aff.endsAt != null && t >= aff.endsAt && (!due || aff.nextAt >= aff.endsAt || (inFight && aff.asked === aff.seq) || tooLate)) {
      await endAffliction(actor, live);
      await postCard(actor, null, "max", { source: aff.source, aff });
      return;
    }
    if (!due) return;
    if (!aff.stage) {
      const { aff: a2, hurt } = await enterStage(actor, live, aff, aff.onsetStage ?? 1, { at: aff.nextAt, damage: true });
      await postCard(actor, live, "onset", { source: a2.source, to: a2.stage, aff: a2, hurt }, { hurt });
      continue;
    }
    await saveDue(actor, live);
    return; /* the save's card moves it on, and checks again */
  }
}

/** Every afflicted creature: the world's creatures and every scene's unlinked tokens (code review CM-10, 0.13.5: shared.mjs's one set). */
const afflicted = () =>
  actorsAround()
    .map(x => x.actor)
    .filter(a => afflictionsOf(a).length);
/** Check every affliction against the clock (active GM). */
export async function sweep() {
  if (!isActiveGM() || !afflictOn()) return;
  for (const actor of afflicted())
    for (const e of afflictionsOf(actor)) await checkOne(actor, e).catch(err => console.error(`${ID} | affliction`, err));
}

/** The creature's own turn (active GM): a turn that starts after a stage began counts; at its end, a stage in rounds counts down. */
async function onTurn(combatant, when) {
  const actor = combatant?.actor;
  if (!actor) return;
  for (const e of afflictionsOf(actor)) {
    if (await heldByDeath(actor, e)) continue;
    const aff = afflictionOf(actor.items.get(e.id));
    if (!aff?.turns) continue;
    if (when === "start") {
      if (!aff.turns.armed) await writeAff(e, { ...aff, turns: { ...aff.turns, armed: true } });
      continue;
    }
    if (!aff.turns.armed) continue;
    const left = aff.turns.left - 1;
    if (left > 0) {
      await writeAff(e, { ...aff, turns: { left, armed: false } });
      continue;
    }
    await writeAff(e, { ...aff, turns: { left: 0, armed: false }, nextAt: Math.min(aff.nextAt ?? now(), now()) });
    const live = actor.items.get(e.id);
    if (!aff.stage) {
      const { aff: a2, hurt } = await enterStage(actor, live, afflictionOf(live), aff.onsetStage ?? 1, { at: now(), damage: true });
      await postCard(actor, live, "onset", { source: a2.source, to: a2.stage, aff: a2, hurt }, { hurt });
    } else await saveDue(actor, live);
  }
}

/** The active GM's page: a stage save's card moves the affliction on (a reroll replaces the result it rerolls, its damage too). */
export async function handleStageSave(message, facts) {
  if (!facts?.afflict || message.flags?.[ID]?.afflictSave) return null;
  const actor = message.actor;
  if (!actor) return null;
  let effect = actor.items.get(facts.afflict.item),
    aff = afflictionOf(effect);
  if (facts.reroll) {
    /* put back what the first roll did (the last result card of this affliction at that save number) */
    const prev = game.messages.contents
      .filter(m => {
        const c = m.flags?.[ID]?.afflictCard;
        return c?.kind === "save" && c.effect === facts.afflict.item && c.seq === facts.afflict.seq && !c.undone;
      })
      .at(-1);
    if (!prev || !(await restore(actor, prev, { bump: false }))) return null;
    await prev.update({ [`flags.${ID}.afflictCard.undone`]: true, [`flags.${ID}.afflictCard.rerolled`]: true });
    effect = actor.items.get(facts.afflict.item);
    aff = afflictionOf(effect);
  }
  if (!aff || aff.seq !== facts.afflict.seq || Number(aff.dc) !== facts.dc) return null; /* an old card's save, or not this one */
  await message.update({ [`flags.${ID}.afflictSave`]: true });
  const kept = effect.toObject(),
    from = aff.stage;
  const r = stageAfterSave(aff.stage, facts.degree, { maxStage: maxStage(aff), virulent: aff.virulent, passes: aff.passes ?? 0 });
  const at = aff.nextAt != null && aff.nextAt <= now() ? aff.nextAt : now(); /* the clock may have run past several stages */
  let hurt = "",
    undo = null,
    a2 = aff;
  if (r.ended) await endAffliction(actor, effect);
  else if (r.same && facts.degree >= 2) {
    /* virulent: one success, the stage stays and its time starts again */
    a2 = { ...aff, passes: r.passes, seq: aff.seq + 1, asked: null, stageAt: at };
    a2.nextAt = nextDue(a2, at);
    a2.turns = turnsFor(actor, stageLen(a2));
    await writeAff(effect, a2);
  } else ({ aff: a2, hurt, undo } = await enterStage(actor, effect, aff, r.stage, { at, damage: true, passes: r.passes }));
  await postCard(
    actor,
    r.ended ? null : effect,
    "save",
    { source: aff.source, from, to: r.ended ? 0 : r.stage, ended: r.ended, degree: facts.degree, passes: r.passes, aff: a2, hurt },
    { kept, seq: facts.afflict.seq, effect: effect.id, hurt, undo, save: message.id }
  );
  if (!r.ended) await checkOne(actor, actor.items.get(effect.id));
  return { from, to: r.ended ? 0 : r.stage, ended: r.ended };
}

/** Put an affliction back as a card found it (the GM's Undo, a reroll): the effect as it was, with its stage's conditions, and the
    card's damage taken back. A card that made the affliction takes it off. bump (the Undo): the save count moves on, so the save due
    is asked again (a card or a roll) rather than waiting for one already made. */
async function restore(actor, card, { bump = true } = {}) {
  const c = card?.flags?.[ID]?.afflictCard;
  if (!actor || !c) return false;
  await revertDamage(actor, c.undo);
  const live = actor.items.get(c.effect ?? c.kept?._id);
  if (c.created && !c.kept) {
    if (live) await endAffliction(actor, live);
    return true;
  }
  if (!c.kept) return false;
  const back = foundry.utils.deepClone(c.kept.flags[ID].affliction);
  if (bump) {
    back.seq = Math.max(back.seq ?? 0, afflictionOf(live)?.seq ?? 0) + 1;
    back.asked = null;
  }
  let effect = live;
  if (effect) await effect.update({ name: c.kept.name, [`flags.${ID}.affliction`]: Forced(back) });
  else
    [effect] = await restoreCopies(actor, [
      foundry.utils.mergeObject(foundry.utils.deepClone(c.kept), { [`flags.${ID}.affliction`]: back }),
    ]);
  if (!effect) return false;
  await stageConditions(actor, effect, afflictionOf(effect));
  await carryPick(actor, effect, card);
  return true;
}

/** The GM says which of a stage's "one of these" conditions it is (0.14.3: "either clumsy 1, enfeebled 1 or stupefied 1"): kept for the
    affliction's later stages, and put on once enough are said. */
async function pickCondition(message, { slug } = {}) {
  const c = message?.flags?.[ID]?.afflictCard,
    actor = docSync(c?.actor)?.actor ?? docSync(c?.actor),
    effect = actor?.items?.get(c?.effect),
    aff = foundry.utils.deepClone(afflictionOf(effect)),
    s = pendingPick(c, aff);
  if (!s?.oneOf.of.some(x => x.slug === slug)) return null;
  aff.choice = [...new Set([...(aff.choice ?? []), slug])];
  s.picked = pickOneOf(s.oneOf, { choice: aff.choice });
  await writeAff(effect, aff);
  if (s.picked) await stageConditions(actor, effect, aff);
  return s.picked;
}
onAsk("afflictPick", (message, data) => pickCondition(message, data));
/** The stage a card can still ask the GM about: the affliction is at the stage this card put it at, and nothing is picked. */
const pendingPick = (c, aff) => {
  const s = aff?.stages?.find(x => x.n === aff.stage);
  return s?.oneOf && !s.picked && c?.stageSeq === aff.seq ? s : null;
};

/** The stage moved on with no card of its own (an Undo, Restoration, back from the dead) and one of its conditions is still to be said:
    the affliction's newest card asks (0.14.3). but: the card being undone. */
async function carryPick(actor, effect, but = null) {
  const aff = afflictionOf(actor.items.get(effect.id));
  if (!pendingPick({ stageSeq: aff?.seq }, aff)) return;
  const card = game.messages.contents.findLast(m => {
    const c = m.flags?.[ID]?.afflictCard;
    return c?.effect === effect.id && c.actor === actor.uuid && c.kind !== "due" && !c.undone && m.id !== but?.id;
  });
  if (card && card.flags[ID].afflictCard.stageSeq !== aff.seq) await card.update({ [`flags.${ID}.afflictCard.stageSeq`]: aff.seq });
}

/** The GM's Undo on an affliction card (afflicted, exposed again, a save's result, cured by a reroll). */
export async function undoAfflict(message) {
  /* code review CM-2 (0.13.5): the one Undo, in the active GM's queue (it was queued here before; now askUndo queues it) */
  const c = message?.flags?.[ID]?.afflictCard;
  if (!c || !["start", "again", "save"].includes(c.kind)) return false;
  const actor = docSync(c.actor)?.actor ?? docSync(c.actor);
  const done = await undoOnce(message, "afflictCard", async () => ((await restore(actor, message, { bump: true })) ? true : false));
  const e = done ? actor?.items?.get(c.effect ?? c.kept?._id) : null;
  if (e) await checkOne(actor, e);
  return done;
}
undoFor("afflictCard", undoAfflict);

/** A save against a poison or disease from its source (a save card or a Toolbelt row): the affliction, when it failed. */
export async function afflictFromSave(actor, { origin, dc, stat, degree, key, reroll = false }) {
  if (!afflictOn() || !actor || !origin || degree == null) return null;
  const item = await fromUuid(origin).catch(() => null);
  if (!item) return null;
  return afflict(actor, item, { degree, dc, stat, key, reroll });
}

/* ---------- a Strike that hits with a poison ---------- */

/** The afflictions a hit gives: the attack's attack effects that are the attacker's poison or disease abilities. */
function hitAfflictions(attacker, weapon) {
  const out = [];
  for (const slug of weapon?.system?.attackEffects?.value ?? []) {
    const ab = attacker?.items?.find(i => i.slug === slug || slugOf(i.name) === slug);
    if (!ab) continue;
    const traits = ab.system?.traits?.value ?? [],
      parsed = parseAffliction(ab.system?.description?.value, { traits });
    if (isAfflictionItem(traits, parsed) && parsed.save?.dc) out.push({ item: ab, save: parsed.save });
  }
  return out;
}

/** A Strike's attack card that hit (active GM, a card nobody else owns): each poison it carries asks for the target's save, a Save
    button for a creature a player owns, rolled at once for any other. */
export async function onStrikeHit(message) {
  const ctx = message?.flags?.pf2e?.context;
  if (ctx?.type !== "attack-roll" || !["success", "criticalSuccess"].includes(ctx.outcome) || ctx.isReroll) return;
  const weapon = await fromUuid(message.flags?.pf2e?.origin?.uuid ?? "").catch(() => null),
    attacker = weapon?.actor ?? message.actor;
  const list = hitAfflictions(attacker, weapon);
  if (!list.length) return;
  const tdoc = ctx.target?.token ? await fromUuid(ctx.target.token).catch(() => null) : null,
    target = tdoc?.actor ?? (ctx.target?.actor ? await fromUuid(ctx.target.actor).catch(() => null) : null);
  if (!target) return;
  /* 0.13.7 (EB 0.64.0 review 4): a hit that struck a mirror image exposes nobody (the wait is done before this job is queued: see afflictHooks) */
  const mi = await mirrorSettled(message, target, { wait: 0 }).catch(() => null);
  if (mi?.why === "image") return;
  for (const { item, save } of list) {
    const card = await postCard(
      target,
      null,
      "exposed",
      { source: item.name, stat: cap(save.stat) },
      { ability: item.uuid, dc: save.dc, stat: save.stat, hit: message.id, used: null }
    );
    if (!target.hasPlayerOwner) await rollExposure(target, card, { auto: true });
  }
}

/** Roll the first save from an exposure card, on this page. */
export async function rollExposure(actor, card, { auto = false } = {}) {
  const c = card?.flags?.[ID]?.afflictCard;
  if (!actor || c?.kind !== "exposed" || c.used) return null;
  const save = actor.saves?.[c.stat];
  if (!save) return null;
  const item = await fromUuid(c.ability).catch(() => null);
  return save.roll({
    dc: { value: c.dc },
    label: `${item?.name ?? "Poison"}: the first save`,
    extraRollOptions: [`acm:expose:${card.id}`, ...(item?.system?.traits?.value ?? []).map(t => `item:trait:${t}`)],
    ...(auto ? { skipDialog: true, messageMode: actor.hasPlayerOwner ? "public" : "gm" } : {}),
  });
}

/** The active GM's page: the first save from an exposure card (once; a reroll replaces it). */
export async function handleExposeSave(message, facts) {
  const card = game.messages.get(facts?.expose?.card),
    c = card?.flags?.[ID]?.afflictCard,
    actor = message.actor;
  if (!c || c.kind !== "exposed" || !actor || actor.uuid !== c.actor || Number(c.dc) !== facts.dc) return null;
  if (c.used && !facts.reroll) return null;
  await card.update({ [`flags.${ID}.afflictCard.used`]: message.id });
  return afflictFromSave(actor, { origin: c.ability, dc: c.dc, stat: c.stat, degree: facts.degree, key: card.id, reroll: !!facts.reroll });
}

/** Wire the hooks (main.mjs, at init). */
export function afflictHooks() {
  const go = job => {
    if (isActiveGM() && afflictOn()) later(job);
  };
  Hooks.on("updateWorldTime", () => {
    go(sweep);
  });
  Hooks.on("deleteCombat", () => {
    go(sweep);
  });
  Hooks.on("pf2e.startTurn", combatant => {
    go(() => onTurn(combatant, "start"));
  });
  Hooks.on("pf2e.endTurn", combatant => {
    go(() => onTurn(combatant, "end"));
  });
  /* a hit with a poison: a card someone else owns (the Runner's) is left alone (the card-ownership contract) */
  Hooks.on("createChatMessage", message => {
    if (!handedOver(message, "poison") || message.flags?.pf2e?.context?.type !== "attack-roll") return;
    /* 0.13.7 live test: the Mirror Image answer is awaited outside the job queue; awaited inside, this job held up the image's own job behind it
       and the exposure went out after the wait ran out */
    const tok = message.flags?.pf2e?.context?.target?.token;
    let target = null;
    try {
      target = tok ? (fromUuidSync(tok, { strict: false })?.actor ?? null) : null;
    } catch {
      target = null;
    }
    mirrorSettled(message, target)
      .catch(() => null)
      .then(() => go(() => onStrikeHit(message)));
  }); /* 0.11.0: a Runner monster's Strike is handed over for its poison */
  /* the GM ended it by hand (the sheet, the Timers list): its conditions go with it */
  Hooks.on("deleteItem", item => {
    if (!afflictionOf(item) || !isActiveGM()) return;
    const actor = item.actor;
    go(async () => {
      const ids = actor?.items?.filter(i => i.type === "condition" && i.flags?.[ID]?.afflicted === item.id).map(i => i.id) ?? [];
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    });
  });
  Hooks.once("ready", () => {
    go(sweep);
  });
  /* every page: an affliction card's Save button follows the affliction (a save made elsewhere takes it away) */
  for (const h of ["updateItem", "deleteItem"])
    Hooks.on(h, item => {
      if (afflictionOf(item)) refreshCards(item.actor);
    });
}

/** Draw again this module's affliction cards about one creature. */
function refreshCards(actor) {
  const uuid = actor?.uuid;
  if (!uuid || !ui.chat?.updateMessage) return;
  for (const m of game.messages.contents.slice(-60))
    if (m.flags?.[ID]?.afflictCard?.actor === uuid)
      try {
        ui.chat.updateMessage(m);
      } catch {
        /* not drawn */
      }
}

const button = (label, title, fn) => cardButton(label, fn, { title, again: true, what: "afflict" });

/** Draw an affliction card's buttons: Save (its owners and the GM, while that save is still the one due, or the first save not yet
    made) and the GM's Undo. */
export function renderAfflict(message, html) {
  const c = message?.flags?.[ID]?.afflictCard;
  if (!c || !html?.querySelector) return;
  const content = html.querySelector(".message-content");
  if (!content) return;
  content.querySelectorAll(".acm-afflict").forEach(n => n.remove());
  const box = document.createElement("div");
  box.className = "acm-afflict";
  const doc = docSync(c.actor),
    actor = doc?.actor ?? doc,
    effect = actor?.items?.get(c.effect),
    aff = afflictionOf(effect);
  const line = text => {
    const p = document.createElement("p");
    p.style.margin = "2px 0 0";
    p.textContent = text;
    box.append(p);
  };
  if (c.hurt) line(`Damage: ${c.hurt}.`);
  if (c.undone) line(c.rerolled ? "Replaced by a reroll." : "Undone by the GM.");
  const mine = game.user.isGM || actor?.isOwner;
  if (c.kind === "due" && aff && aff.seq === c.seq && mine)
    box.append(button("Save", `${cap(aff.stat)} save against ${aff.source}`, () => rollStageSave(actor, effect)));
  if (c.kind === "exposed" && !c.used && actor && mine)
    box.append(button("Save", `${cap(c.stat)} save`, () => rollExposure(actor, message)));
  if (game.user.isGM && !c.undone && ["start", "onset", "again", "save"].includes(c.kind)) {
    const s = pendingPick(c, aff);
    if (s) {
      line(`Which ${s.oneOf.n > 1 ? `${s.oneOf.n} of these` : "one of these"}?`);
      for (const o of s.oneOf.of.filter(x => !(aff.choice ?? []).includes(x.slug)))
        box.append(button(conditionWords([o]), "Put this one on, in the later stages too", () => askActiveGM(message, "afflictPick", { slug: o.slug })));
    }
  }
  if (game.user.isGM && !c.undone && ["start", "again", "save"].includes(c.kind))
    box.append(button("Undo", null, () => askUndo(message, "afflictCard")));
  if (box.childNodes.length) content.append(box);
}
