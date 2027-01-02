/* A spell's conditions ending with the spell (0.13.2, the audit's row D8). Every real cast with a duration is a running spell on its
   caster (sources.mjs recordRunning); what the module put on from it keeps the cast's running key (a spell save's timed copy:
   flags[ID].timed.running; a hold: source.running), and a sustained spell's own effects keep it as their origin item. When the spell
   ends (not Sustained by the end of the caster's turn, Dismissed, or PF2e Sustain Reminder's "Sustaining:" effect taken off), those
   end with it, with the GM's Undo. Its duration running out is the timed copies' own timer. Writes run on the active GM's page. */
import { ID, applyEffect, restoreCopies, nameHidden } from "./effect.mjs";
import { AFTER_HEALING, pulsesAgain } from "./spelldamagelogic.mjs";
import { rolledIn, spellDamageOn } from "./spelldamage.mjs";
import {
  actorsAround,
  askActiveGM,
  askUndo,
  button as cardButton,
  docSync,
  esc,
  gmIds,
  isActiveGM,
  later,
  onAsk,
  undoFor,
  undoOnce,
} from "./shared.mjs";
import { runningOf, holdsOf, runningAlive, castTurn } from "./sources.mjs";
import {
  actionCardKind,
  endedRound,
  judgeSustain,
  offerSustain,
  meant,
  dismissedBy,
  dismissesOwn,
  toldApart,
  endWords,
  sustainWords,
  pickWords,
  sustainingSlug,
  SUSTAINING_PREFIX,
} from "./spellendlogic.mjs";
import { KINETIC_AURA, inStance } from "./selfeffectlogic.mjs";
import { capSlug } from "./commonlogic.mjs";
import { SPELL_COOLDOWN } from "./afterlogic.mjs";
import { CARD_LINE } from "./ui.mjs";

export const spellEndsOn = () => {
  try {
    return game.settings.get(ID, "spellEnds");
  } catch {
    return false;
  }
};
const RAW = { [ID]: { raw: true } };
const Forced = v => new foundry.data.operators.ForcedReplacement(v);
const cap = capSlug;

/* ---------- what hangs on a running spell ---------- */

/** The creatures a running spell may have touched: the caster, its targets, and shared.mjs's one set (code review CM-10, 0.13.5: every
    scene's creatures, not only the viewed and active scenes'). */
function touchedBy(caster, rec) {
  const out = new Map(),
    add = a => {
      if (a?.uuid) out.set(a.uuid, a);
    };
  add(caster);
  for (const u of rec?.targets ?? []) {
    const d = docSync(u);
    add(d?.actor ?? d);
  }
  for (const { actor } of actorsAround()) add(actor);
  return [...out.values()];
}

const tokenName = a => a?.token?.name ?? a?.getActiveTokens?.(false, true)?.[0]?.name ?? a?.name ?? "";

/** The cast that put an effect on (its card's id), or null for one another module, PF2e or a hand put on. */
const castOf = e => String(e.flags?.[ID]?.cast ?? "").split(":")[0] || null;
/** An effect a save's degree links ("<card>:<creature>") may have a time of its own: only one marked sustained is the spell's. */
const ownTime = e => String(e.flags?.[ID]?.cast ?? "").includes(":") && !e.system?.duration?.sustained;
/** A spell's own "immune for a while" effect (Shield, Guidance): it outlasts the spell. */
const COOLDOWNS = new Set(Object.values(SPELL_COOLDOWN).map(c => c.uuid));
const isCooldown = e => COOLDOWNS.has(e._stats?.compendiumSource ?? e.flags?.core?.sourceId);
const tieOf = (actor, e) => ({ actor, effect: e, label: e.name.replace(/^(Spell )?Effect:\s*/i, ""), name: tokenName(actor) });

/** What hangs on one running spell: { tied: [{ actor, effect, label, name }], holds: n, reminder: effect | null }. The module's own
    effects say which cast they are from (0.14.4: two casts of one spell each keep their own, sustained or not); one put on by PF2e, a hand
    or another module says only which spell (origin: this spell, from this caster), so it is the newest cast's. */
export function tiedTo(caster, rec) {
  const out = { tied: [], holds: 0, reminder: null };
  if (!caster || !rec) return out;
  if (rec.loose) return { ...out, tied: looseCasts(caster).find(r => r.key === rec.key)?.tie.tied ?? [] };
  /* review B1: a spell's own effects and the reminder name only the spell, not the cast: they are the newest cast's */
  const running = runningOf(caster),
    casts = new Set(running.map(r => r.key));
  const newest = !rec.uuid || running.filter(r => r.uuid === rec.uuid).at(-1)?.key === rec.key;
  for (const a of touchedBy(caster, rec)) {
    for (const e of a.itemTypes?.effect ?? []) {
      const t = e.flags?.[ID]?.timed,
        cast = t ? null : castOf(e);
      if (t?.running && t.running === rec.key) {
        out.tied.push({ actor: a, effect: e, label: `${cap(t.slug)}${t.value ? ` ${t.value}` : ""}`, name: tokenName(a) });
        continue;
      }
      if (rec.sustained && !t && a === caster && rec.slug && e.slug === sustainingSlug(rec.slug)) {
        if (newest) out.reminder = e;
        continue;
      }
      if (cast && casts.has(cast)) {
        if (cast === rec.key && !isCooldown(e) && !ownTime(e)) out.tied.push(tieOf(a, e));
        continue;
      }
      const o = e.system?.context?.origin;
      if (
        newest &&
        !t &&
        (rec.sustained ? e.system?.duration?.sustained : /^Spell Effect:/i.test(e.name)) &&
        rec.uuid &&
        o?.item === rec.uuid &&
        o?.actor === caster.uuid &&
        !String(e.slug ?? "").startsWith(SUSTAINING_PREFIX)
      )
        out.tied.push(tieOf(a, e));
    }
    out.holds += holdsOf(a).filter(h => h.source?.running === rec.key).length;
  }
  if (newest) out.healed = healedBy(rec);
  return out;
}
const hangs = t => t.tied.length > 0 || t.holds > 0 || t.healed?.length > 0;

/** 0.14.11: who a running spell has healed so far, when it leaves something on them as it ends (Garden of Healing): read from its damage
    cards since the cast (an Undone one healed nobody): [actor uuid]. */
function healedBy(rec) {
  if (!AFTER_HEALING[rec.slug] || !rec.uuid) return [];
  const from = game.messages.get(rec.key)?.timestamp,
    out = new Set();
  if (from == null) return []; /* the cast's card is gone: whom this casting healed can't be told from earlier ones */
  for (const m of game.messages.contents) {
    const dmg = m.flags?.[ID]?.spellDamage;
    if (!dmg || dmg.undone || m.timestamp < from || m.flags?.pf2e?.origin?.uuid !== rec.uuid) continue;
    for (const r of Object.values(dmg.rows ?? {})) if (r.state === "applied" && r.healed) out.add(r.actor);
  }
  return [...out];
}

/** The caster's running spells that have something hanging on them: [{ ...rec, tie }]. */
export function runningWithTies(caster) {
  return runningOf(caster)
    .filter(r => runningAlive(caster, r.key))
    .map(r => ({ ...r, tie: tiedTo(caster, r) }))
    .filter(r => hangs(r.tie));
}

/** 0.14.27: does Sustaining this spell heal or strike those around its caster again (Garden of Healing)? */
const goesAgain = spell =>
  spellDamageOn() &&
  spell?.type === "spell" &&
  Object.keys(spell.system?.damage ?? {}).length > 0 &&
  pulsesAgain(spell.system.description?.value, {
    area: spell.system.area?.type ?? null,
    attack: (spell.system.traits?.value ?? []).includes("attack") || !!spell.system.defense?.passive,
  });
/** The caster's sustained spells a Sustain can mean: those with something hanging on them, and (0.14.27) those that heal or strike again with
    it, though nobody was in reach the last time. */
function sustainable(caster) {
  const list = runningWithTies(caster).filter(r => r.sustained),
    newest = new Map(runningOf(caster).filter(r => r.sustained && r.uuid && runningAlive(caster, r.key)).map(r => [r.uuid, r]));
  for (const r of newest.values()) if (!list.some(x => x.uuid === r.uuid) && goesAgain(docSync(r.uuid))) list.push({ ...r, tie: tiedTo(caster, r) });
  return list;
}

/** 0.14.4: buffs from this caster's casts with no running record (Light: "until your next daily preparations" is no time to count), and the
    buffs on this creature that it may Dismiss itself, whoever cast them (Vapor Form): records made up from the effects,
    [{ key, name, uuid, loose: true, dismiss, tie }]. */
function looseCasts(actor) {
  const out = new Map(),
    running = new Set(runningOf(actor).map(r => r.key));
  for (const a of touchedBy(actor, null))
    for (const e of a.itemTypes?.effect ?? []) {
      const f = e.flags?.[ID],
        s = f?.spell;
      if (!s || ownTime(e)) continue;
      const own = s.dismiss === "target";
      if (own ? a !== actor : f.by !== actor.uuid || running.has(castOf(e))) continue;
      const key = own ? `own:${e.id}` : castOf(e);
      if (!key) continue;
      const r = out.get(key) ?? { key, name: s.name ?? "", uuid: s.uuid, loose: true, dismiss: s.dismiss, tie: { tied: [], holds: 0, reminder: null } };
      r.tie.tied.push(tieOf(a, e));
      out.set(key, r);
    }
  return [...out.values(), ...ownPowers(actor).list];
}

/** 0.14.19: what a creature's own powers put on it and it may Dismiss, by the power's text (Channel Elements, Wrathful Presence), whoever
    pressed the effect on. list: records like a loose cast's; the kinetic aura takes its stance impulses along. unsure: something else is on
    that a Dismiss may mean and this module can't end: a power's gear or effect made by another module (Metal Carapace), a text less
    plain, or a spell's effect no cast is known for. */
function ownPowers(actor) {
  const list = [],
    effects = actor.itemTypes?.effect ?? [],
    items = [...(actor.items ?? [])],
    sourceOf = e => e._stats?.compendiumSource ?? e.flags?.core?.sourceId ?? null,
    textOf = i => i?.system?.description?.value,
    bare = i => String(i.name ?? "").replace(/^(?:(?:Spell )?Effect|Stance):\s*/i, "");
  const powers = items.filter(i => ["action", "feat"].includes(i.type) && dismissedBy(textOf(i)) !== null);
  const auras = effects.filter(e => sourceOf(e) === KINETIC_AURA);
  if (auras.length) {
    const linked = effects.filter(e => !auras.includes(e) && inStance(e.system?.traits?.value) && e.system.traits.value.includes("impulse")); /* "end when the aura deactivates" */
    list.push({ key: `power:aura:${auras[0].id}` /* 0.14.21: an old question never ends a newer aura */, name: "Channel Elements", tied: [...auras, ...linked] });
  }
  const used = new Set(list.flatMap(p => p.tied));
  let unsure = false;
  for (const e of effects) {
    if (used.has(e) || e.flags?.[ID]?.spell || e.flags?.[ID]?.timed) continue;
    const from = docSync(e.system?.context?.origin?.item),
      by = powers.find(i => i.uuid === from?.uuid) ?? powers.find(i => i.system?.selfEffect?.uuid && i.system.selfEffect.uuid === sourceOf(e));
    if (by && by.system.selfEffect?.uuid === sourceOf(e) && dismissesOwn(textOf(by))) list.push({ key: `power:${e.id}`, name: by.name, tied: [e] });
    else if (by) unsure = true;
    else if (from?.type === "spell" && from.actor?.uuid === actor.uuid && dismissedBy(textOf(from)) === "you" && !runningOf(actor).some(r => r.uuid === from.uuid)) unsure = true;
    else if (powers.some(i => i.name === bare(e))) unsure = true;
  }
  if (items.some(i => !["action", "feat", "effect", "spell"].includes(i.type) && powers.some(x => x.name === bare(i)))) unsure = true;
  return {
    list: list.map(p => ({
      key: p.key,
      name: p.name,
      uuid: null,
      loose: true,
      dismiss: "you",
      tie: { tied: p.tied.map(e => tieOf(actor, e)), holds: 0, reminder: null },
    })),
    unsure,
  };
}

/** Who may Dismiss a running spell, by its text: "you", "target", null (its text says nothing) or undefined (its text can't be found: a
    scroll's). */
function dismissOf(rec) {
  if (rec.loose) return rec.dismiss;
  const mark = rec.tie?.tied.map(t => t.effect.flags?.[ID]?.spell).find(Boolean),
    text = mark ? null : docSync(rec.uuid)?.system?.description?.value;
  return mark ? mark.dismiss : text == null ? undefined : dismissedBy(text);
}

/** 0.14.4: the spells a Dismiss from this creature could mean, and whether a single one is surely it. Those whose text (or a Sustain, or a
    save's conditions) lets it be ended early; a buff that says nothing of it (Heroism) only when there is nothing else, and then it is
    asked, as when another spell of its caster's could be meant that has nothing hanging on it here. */
function dismissable(actor) {
  const all = [...runningWithTies(actor).filter(r => dismissOf(r) !== "target"), ...looseCasts(actor)];
  const may = r => r.sustained || dismissOf(r) !== null || r.tie.holds > 0 || r.tie.tied.some(t => t.effect.flags?.[ID]?.timed);
  const list = all.filter(may);
  if (!list.length) return { list: all, sure: false };
  const others = runningOf(actor).filter(
    /* an earlier cast of a spell on the list with nothing left hanging on it (a recast took its effects over) is no other spell */
    r => runningAlive(actor, r.key) && !all.some(x => x.key === r.key || (x.uuid && x.uuid === r.uuid)) && (r.sustained || !["target", null].includes(dismissOf(r)))
  );
  return { list, sure: !others.length && !ownPowers(actor).unsure };
}

/** Names that may be shown for who has a spell's effects (a hidden creature or name never on a card its caster's player reads). */
const shownNames = r =>
  r.tie.tied.map(t => {
    const tok = t.actor?.token ?? t.actor?.getActiveTokens?.(false, true)?.[0];
    return tok?.hidden || nameHidden(tok) ? "a creature" : t.name;
  });

/* ---------- ending ---------- */

const whisperFor = actor => [
  ...new Set(
    [...game.users.filter(u => u.isGM), ...game.users.filter(u => !u.isGM && actor?.testUserPermission?.(u, "OWNER"))].map(u => u.id)
  ),
];

/** End a running spell and what hangs on it (active GM). why: "not-sustained" | "dismissed" | "stopped" | "gm". Answers the card. */
export async function endSpell(caster, key, why, { turn = null } = {}) {
  if (!isActiveGM() || !caster) return null;
  const rec = runningOf(caster).find(r => r.key === key) ?? looseCasts(caster).find(r => r.key === key);
  if (!rec) return null;
  const tie = tiedTo(caster, rec);
  const changes = [],
    ended = [],
    stuck = []; /* 0.14.4: what wouldn't come off, for the GM's line */
  for (const t of tie.tied) {
    if (!t.actor.items.has(t.effect.id)) continue;
    const kept = t.effect.toObject();
    const values = Object.fromEntries(
      t.actor.items
        .filter(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === t.effect.id && i.value != null)
        .map(i => [i.slug, Number(i.value)])
    );
    try {
      await t.actor.deleteEmbeddedDocuments("Item", [t.effect.id], RAW);
    } catch (e) {
      console.warn(`${ID} | spell end`, e);
    } /* review E4: one gone item never costs the card and its Undo */
    if (t.actor.items.has(t.effect.id)) {
      stuck.push({ label: t.label, name: t.name });
      continue;
    }
    changes.push({ actor: t.actor.uuid, kept, values });
    ended.push({ label: t.label, name: t.name });
  }
  let reminder = null;
  if (tie.reminder && caster.items.has(tie.reminder.id)) {
    reminder = tie.reminder.toObject();
    await caster.deleteEmbeddedDocuments("Item", [tie.reminder.id], RAW).catch(e => {
      console.warn(`${ID} | spell end`, e);
      reminder = null;
    });
    if (caster.items.has(tie.reminder.id)) stuck.push({ label: tie.reminder.name, name: tokenName(caster) });
  }
  const again = rec.sustained && goesAgain(docSync(rec.uuid)); /* 0.14.27: an earlier casting of it isn't there to be Sustained in its place */
  if (!rec.loose) await caster.update({ [`flags.${ID}.running`]: runningOf(caster).filter(r => r.key !== key && !(again && r.uuid === rec.uuid)) });
  const left = [];
  for (const uuid of tie.healed ?? []) {
    const actor = await fromUuid(uuid).catch(() => null);
    if (!actor) continue;
    const spell = await fromUuid(rec.uuid).catch(() => null);
    const res = await applyEffect(actor, AFTER_HEALING[rec.slug], { caster, spell, rank: rec.rank, self: actor === caster, cast: `${key}:after` }).catch(e =>
      console.warn(`${ID} | spell end`, e)
    );
    if (res?.effect) left.push({ name: tokenName(actor), actor: uuid, effect: res.effect.id, old: res.old ?? [] });
  }
  if (!ended.length && !tie.holds && !stuck.length && !left.length) return null;
  const tok = caster.token ?? caster.getActiveTokens?.(false, true)?.[0]?.document ?? null;
  const card = {
    spell: rec.name,
    caster: caster.uuid,
    key,
    why,
    ended,
    holds: tie.holds,
    changes,
    ...(stuck.length ? { stuck } : {}),
    ...(left.length ? { left, leaves: `What ${rec.name} leaves` } : {}),
    record: rec.loose ? null : rec,
    reminder,
    turn,
    undone: false,
  };
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor: caster, token: tok }),
    content: `<p>${esc(endWords({ ...card, ended: ended.map(e => ({ label: e.label })) }).join(" "))}</p>`,
    whisper: whisperFor(caster),
    flags: { [ID]: { handled: true, spellEnd: card } },
  });
}

/** The GM's Undo: the effects come back with their values, the running record (kept for the turn it was judged in) and the reminder. */
export async function undoSpellEnd(message) {
  return undoOnce(message, "spellEnd", async c => {
    /* code review CM-2 (0.13.5): the one Undo */
    for (const ch of [...(c.changes ?? [])].reverse()) {
      const actor = await fromUuid(ch.actor).catch(() => null);
      if (!actor || actor.items.has(ch.kept._id)) continue;
      const [made] = await restoreCopies(actor, [ch.kept], RAW);
      for (const [slug, v] of Object.entries(ch.values ?? {})) {
        const cond = made
          ? actor.items.find(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === made.id && i.slug === slug)
          : null;
        if (cond && Number(cond.value) !== v) await cond.update({ "system.value.value": v }, RAW);
      }
    }
    for (const x of c.left ?? []) {
      const actor = await fromUuid(x.actor).catch(() => null);
      if (!actor?.items.has(x.effect)) continue;
      await actor.deleteEmbeddedDocuments("Item", [x.effect], RAW);
      if (x.old?.length) await restoreCopies(actor, x.old, RAW);
    }
    const caster = await fromUuid(c.caster).catch(() => null);
    if (caster) {
      if (c.record && c.why !== "ran-out" /* its time is over: it would only end again */ && !runningOf(caster).some(r => r.key === c.key)) {
        const t = c.turn ?? castTurn(caster); /* review E5: an undone Dismiss counts as Sustained this turn */
        const kept = t ? { combat: t.combat, round: t.round } : (c.record.kept ?? null);
        await caster.update({ [`flags.${ID}.running`]: [...runningOf(caster), { ...c.record, kept }] });
      }
      if (c.reminder && !caster.items.has(c.reminder._id)) await restoreCopies(caster, [c.reminder], RAW);
    }
  });
}
undoFor("spellEnd", undoSpellEnd);

/* ---------- Sustain ---------- */

/** The caster's turn in the running encounter now: { combat, round, who } or null. */
const turnNow = caster => castTurn(caster); /* review E3: one lookup for the caster's encounter */

/** Mark a running spell Sustained this round (a Sustain card, or the Sustain button). Outside an encounter there's nothing to keep. */
export async function markKept(caster, key, turn = null) {
  if (!isActiveGM() || !caster) return false;
  const t = turn ?? turnNow(caster);
  if (!t) return false; /* review B2: the turn as the Sustain arrived */
  const list = runningOf(caster);
  if (!list.some(r => r.key === key)) return false;
  const rec = list.find(r => r.key === key),
    here = x => x?.combat === t.combat && x.round === t.round;
  await caster.update({
    [`flags.${ID}.running`]: list.map(r => (r.key === key ? { ...r, kept: { combat: t.combat, round: t.round } } : r)),
  });
  await setRow(caster, key, "kept");
  /* 0.14.27: "the first time you Sustain it on each subsequent round" */
  if (!here(rec.kept) && !here(rec.cast)) await pulse(caster, docSync(rec.uuid), rec, t);
  return true;
}

/* the roll this page is making for a Sustain, for its card's mark (stampPulse) */
let rolling = null;
const PULSE_MS = 15000; /* a window another module opens in the roll never holds up the rest */
/** 0.14.27: roll what a spell does again as it is Sustained in this turn (t), at the rank it was cast at; its card is then applied like any other
    of the spell's (spelldamage.mjs). Nothing when it was rolled this round already. Answers the card, or null. */
async function pulse(caster, spell, rec, t) {
  if (!t || !goesAgain(spell) || rolledIn(spell.uuid, t)) return null;
  const mark = { caster: caster.uuid, spell: spell.uuid, combat: t.combat, round: t.round };
  const same = m => {
    const p = m.flags?.[ID]?.pulse;
    return !!p && p.spell === mark.spell && p.combat === mark.combat && p.round === mark.round;
  };
  if (game.messages.contents.slice(-300).some(same)) return null;
  /* the caster's token in the fight, whatever map this page looks at */
  const combat = game.combats?.get?.(t.combat) ?? game.combat,
    token = combat?.combatants?.get?.(t.who)?.token ?? docSync(rec.token) ?? caster.token ?? caster.getActiveTokens?.(false, true)?.[0] ?? null;
  const mine = { mark, token, made: false };
  let card = null;
  if (token) {
    try {
      rolling = mine;
      const it = (rec.rank && spell.loadVariant?.({ castRank: rec.rank })) || spell;
      /* a click that asks nothing: Shift turns PF2e's own "always show the dialog" round */
      const click = { target: null, type: "click", ctrlKey: false, metaKey: false, altKey: false, shiftKey: !!game.user.settings?.showDamageDialogs };
      let timer;
      await Promise.race([it.rollDamage(click), new Promise(r => (timer = setTimeout(r, PULSE_MS)))]);
      clearTimeout(timer);
    } catch (e) {
      console.error(`${ID} | sustain`, e);
    } finally {
      if (rolling === mine) rolling = null;
    }
    card = mine.made ? (game.messages.contents.slice(-30).reverse().find(same) ?? null) : null;
  }
  if (!card)
    await ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor: caster, token }),
      content: `<p>${esc(`${spell.name} is Sustained, but I couldn't roll it again: roll it from the sheet.`)}</p>`,
      whisper: whisperFor(caster),
      flags: { [ID]: { handled: true } },
    });
  return card;
}

/** The mark on that roll's card, on the page that makes it: who speaks is the caster's token in the fight; open to everyone, whatever the GM's own
    chat is set to, unless the caster is hidden from them; the GM's targets are no aim of the caster's. */
export function stampPulse(message, data, userId) {
  const pf2e = data?.flags?.pf2e;
  if (!rolling || rolling.made || userId !== game.user.id || pf2e?.context?.type !== "damage-roll" || pf2e.origin?.uuid !== rolling.mark.spell) return;
  const { mark, token } = rolling,
    secret = token.hidden || nameHidden(token);
  message.updateSource({
    [`flags.${ID}.pulse`]: mark,
    [`flags.${ID}.targets`]: [],
    "speaker.scene": token.parent?.id ?? null,
    "speaker.token": token.id,
    whisper: secret ? gmIds() : [],
    blind: false,
  });
  rolling.made = true;
}

/** 0.14.27, for the Encounter Runner (any GM's page): a creature it plays Sustained this spell in a fight. Marks it Sustained when this module
    keeps it, and rolls what it does again, once a round. Answers the card's id, or null when there is nothing to roll. */
export const sustainPulse = opts => later(() => runSustainPulse(opts ?? {}), "sustain");
async function runSustainPulse({ caster, spell, rank = null }) {
  if (!game.user.isGM) return null;
  caster = caster?.actor ?? caster;
  spell = typeof spell === "string" ? docSync(spell) : (spell?.original ?? spell);
  const t = caster && spell ? turnNow(caster) : null;
  if (!t) return null;
  const rec = runningOf(caster)
      .filter(r => r.sustained && r.uuid === spell.uuid && runningAlive(caster, r.key))
      .at(-1),
    here = x => x?.combat === t.combat && x.round === t.round;
  if (rec) {
    await caster.update({
      [`flags.${ID}.running`]: runningOf(caster).map(r => (r.key === rec.key ? { ...r, kept: { combat: t.combat, round: t.round } } : r)),
    });
    await setRow(caster, rec.key, "kept");
  }
  if (here(rec?.kept) || here(rec?.cast)) return null;
  return (await pulse(caster, spell, { rank: rank ?? rec?.rank ?? null, token: rec?.token ?? null }, t))?.id ?? null;
}

/** Set a row's state on this round's turn-start card for the caster. */
async function setRow(caster, key, state) {
  const m = game.messages.contents
    .slice(-60)
    .reverse()
    .find(x => x.flags?.[ID]?.sustainCard?.caster === caster.uuid && (x.flags[ID].sustainCard.rows ?? []).some(r => r.key === key));
  if (!m) return;
  const rows = m.flags[ID].sustainCard.rows.map(r => (r.key === key ? { ...r, state } : r));
  await m.update({ [`flags.${ID}.sustainCard.rows`]: rows });
}

/** At the start of a caster's turn: its sustained spells cast before this turn, with something hanging on them, get a Sustain button. */
async function onTurnStart(combatant) {
  if (!spellEndsOn()) return;
  const caster = combatant?.actor,
    combat = combatant?.parent ?? combatant?.combat;
  if (!caster || !combat) return;
  const turn = { combat: combat.id, round: combat.round, who: combatant.id };
  const rows = toldApart(
    sustainable(caster).filter(r => offerSustain(r, turn)),
    shownNames
  )
    .map(r => ({ key: r.key, name: r.name, state: "ask", tied: r.tie.tied.map(t => ({ label: t.label, name: t.name })) }));
  if (!rows.length) return;
  const tok = combatant.token ?? null;
  await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor: caster, token: tok }),
    content: `<p>${esc(
      sustainWords(
        rows.map(r => ({ ...r, tied: r.tied.map(t => ({ label: t.label })) })),
        { caster: tok?.name ?? caster.name }
      ).join(" ")
    )}</p>`,
    whisper: whisperFor(caster),
    flags: { [ID]: { handled: true, sustainCard: { caster: caster.uuid, turn, rows } } },
  });
}

/** 0.14.27: is a Sustain of this turn still asking whether it meant this spell (Garden of Healing beside Earth's Bile)? Then it goes on. */
const stillAsked = (caster, rec, turn) =>
  game.messages.contents.slice(-60).some(m => {
    const p = m.flags?.[ID]?.spellPick;
    return p?.again && !p.picked && p.caster === caster.uuid && p.turn?.combat === turn.combat && p.turn.round === turn.round && p.choices.some(c => c.key === rec.key);
  });

/** At the end of a caster's turn: each sustained spell with something hanging on it that wasn't cast or Sustained this turn ends. */
async function onTurnEnd(combatant, round) {
  if (!spellEndsOn()) return;
  const caster = combatant?.actor,
    combat = combatant?.parent ?? combatant?.combat;
  if (!caster || !combat) return;
  const turn = {
    combat: combat.id,
    round: round ?? endedRound(combat, combatant.id),
    who: combatant.id,
  }; /* the round is read in the hook, before the queue (foundry-traps) */
  for (const r of [...new Map([...runningWithTies(caster), ...sustainable(caster)].map(r => [r.key, r])).values()]) {
    if (judgeSustain(r, turn) !== "ends") continue;
    if (stillAsked(caster, r, turn)) continue;
    await endSpell(caster, r.key, "not-sustained", { turn });
    await setRow(caster, r.key, "ended");
  }
}

/** 0.14.11: a spell that leaves something on those it healed, whose time has run out: nothing else notices, for it holds no effect. */
async function onTime() {
  if (!spellEndsOn()) return;
  for (const { actor } of actorsAround())
    for (const r of runningOf(actor))
      if (AFTER_HEALING[r.slug] && !runningAlive(actor, r.key)) await endSpell(actor, r.key, "ran-out");
}

/* ---------- Sustain and Dismiss cards, Sustain Reminder ---------- */

/** What a Sustain can mean now; a spell cast this turn needs none. 0.14.27: when the one it would mean heals or strikes by it, another sustained
    spell this module does nothing for (Earth's Bile) may be the one meant, so it is asked. */
function sustained(caster, turn) {
  const due = r => !turn || offerSustain(r, turn),
    list = sustainable(caster).filter(due);
  if (!list.some(r => goesAgain(docSync(r.uuid)))) return { list, sure: true };
  const others = new Map(
    runningOf(caster)
      .filter(r => r.sustained && r.uuid && !list.some(x => x.uuid === r.uuid) && runningAlive(caster, r.key))
      .map(r => [r.uuid, r])
  );
  return { list: [...list, ...[...others.values()].filter(due).map(r => ({ ...r, tie: tiedTo(caster, r) }))], sure: true, again: true };
}

/** PF2e's Sustain or Dismiss action posted by a caster: the spell it means, or a pick on the card when it could mean several. */
async function onActionCard(message, kind, { user = null, turn = null } = {}) {
  const caster = message.actor;
  if (!caster || !mayAct(caster.uuid, user)) return; /* review E1: only the caster's own players or a GM */
  const { list, sure, again } = kind === "sustain" ? sustained(caster, turn) : dismissable(caster);
  const m = meant(kind, toldApart(list, shownNames), { sure });
  if (m.pick) {
    if (kind === "sustain") await markKept(caster, m.pick, turn);
    else {
      await endSpell(caster, m.pick, "dismissed");
      await setRow(caster, m.pick, "ended");
    }
    return;
  }
  if (m.choices.length)
    await message.update({ [`flags.${ID}.spellPick`]: Forced({ kind, caster: caster.uuid, choices: m.choices, picked: null, ...(again ? { again, turn } : {}) }) });
}

/** A pick on a Sustain or Dismiss card (active GM). */
async function pickOn(message, key, turn = null) {
  const p = message?.flags?.[ID]?.spellPick;
  if (!p || p.picked) return;
  const caster = await fromUuid(p.caster).catch(() => null),
    c = p.choices.find(x => x.key === key);
  if (!caster || !c) return;
  /* 0.14.19: what was to be Dismissed has ended by itself since: nothing to say it did (an overflow impulse took the aura) */
  if (p.kind === "dismiss" && ![...runningOf(caster), ...looseCasts(caster)].some(r => r.key === key)) return;
  await message.update({ [`flags.${ID}.spellPick.picked`]: c.name });
  if (p.kind === "sustain") await markKept(caster, key, p.turn ?? turn);
  else {
    await endSpell(caster, key, "dismissed");
    await setRow(caster, key, "ended");
  }
}

/** PF2e Sustain Reminder's "Sustaining: <spell>" effect taken off the caster (by hand): the player stopped Sustaining it. */
async function onReminderGone(item) {
  const caster = item.actor;
  if (!caster) return;
  const rec = runningOf(caster)
    .filter(r => r.sustained && sustainingSlug(r.slug) === item.slug)
    .at(-1);
  if (!rec || !runningAlive(caster, rec.key)) return; /* its own expiry at the end of the duration is not a stop */
  if (!hangs(tiedTo(caster, rec))) return;
  await endSpell(caster, rec.key, "stopped");
  await setRow(caster, rec.key, "ended");
}

/* ---------- buttons, rendering, hooks ---------- */

/** The caster's turn as an ask arrives (review B2: read before the queue, which may run after the turn has moved on). */
function turnFor(what) {
  const card = game.messages.get(what?.card),
    f = card?.flags?.[ID],
    u = f?.sustainCard?.caster ?? f?.spellPick?.caster;
  const a = u ? docSync(u) : null;
  return a ? castTurn(a) : null;
}

const mayAct = (casterUuid, user) => {
  if (user?.isGM) return true;
  const a = docSync(casterUuid);
  return !!a?.testUserPermission?.(user, "OWNER");
};
/* code review CM-2 (0.13.5): Sustain, Dismiss and a pick go to the active GM's page by the one request; the turn is read as it arrives
   (review B2); doAsk checks who may ask */
onAsk(
  "spellEnd",
  (card, d, user, turn) => doAsk({ ...d, card: card.id }, user, turn ?? null),
  () => true,
  (card, d) => turnFor({ ...d, card: card.id })
);
const ask = what =>
  what.undo ? askUndo(game.messages.get(what.card), "spellEnd") : askActiveGM(game.messages.get(what.card), "spellEnd", what);
async function doAsk(what, user, turn = null) {
  const card = game.messages.get(what.card);
  if (!card) return null;
  const s = card.flags?.[ID]?.sustainCard,
    p = card.flags?.[ID]?.spellPick,
    casterUuid = s?.caster ?? p?.caster;
  if (!casterUuid || !mayAct(casterUuid, user)) return null;
  const caster = await fromUuid(casterUuid).catch(() => null);
  if (!caster) return null;
  if (what.pick) return pickOn(card, what.pick, turn ?? null);
  const row = (s?.rows ?? []).find(r => r.key === (what.sustain ?? what.dismiss));
  if (!row || row.state !== "ask") return null;
  if (what.sustain) return markKept(caster, what.sustain, s?.turn ?? turn); /* review B2: the card's own turn */
  if (what.dismiss) {
    await endSpell(caster, what.dismiss, "dismissed");
    return setRow(caster, what.dismiss, "ended");
  }
  return null;
}

const button = (label, fn) => cardButton(label, fn, { what: "spell end" });

export function renderSpellEnd(message, html) {
  const f = message?.flags?.[ID];
  if (!f || !html?.querySelector) return;
  const gm = game.user.isGM;
  let words = [],
    buttons = [];
  if (f.spellEnd) {
    words = endWords(f.spellEnd, { gm });
    if (gm && !f.spellEnd.undone && ((f.spellEnd.changes ?? []).length || f.spellEnd.left?.length))
      buttons.push(button("Undo", () => ask({ card: message.id, undo: true })));
  } else if (f.sustainCard) {
    const s = f.sustainCard;
    words = sustainWords(s.rows, { gm, caster: message.speaker?.alias ?? "" });
    if (mayAct(s.caster, game.user))
      for (const r of s.rows ?? [])
        if (r.state === "ask") {
          buttons.push(button(`Sustain ${r.name}`, () => ask({ card: message.id, sustain: r.key })));
          buttons.push(button(`Dismiss ${r.name}`, () => ask({ card: message.id, dismiss: r.key })));
        }
  } else if (f.spellPick) {
    const p = f.spellPick;
    words = pickWords(p.kind, p.choices, p.picked);
    if (!p.picked && mayAct(p.caster, game.user))
      for (const c of p.choices) buttons.push(button(c.name, () => ask({ card: message.id, pick: c.key })));
  } else return;
  html.querySelector(".acm-spellend")?.remove();
  if (!words.length) return;
  const box = document.createElement("div");
  box.className = "acm-spellend";
  box.style.cssText = CARD_LINE;
  for (const w of words) {
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = w;
    box.append(p);
  }
  for (const b of buttons) box.append(b);
  const content = html.querySelector(".message-content");
  if (content) {
    if (f.spellEnd || f.sustainCard) content.replaceChildren();
    content.after(box);
  } else html.append(box);
}

/** The kind of a chat card for this feature: "sustain" | "dismiss" | null. */
export function spellActionKind(message) {
  const it = message?.item ?? null,
    o = message?.flags?.pf2e?.origin ?? null;
  return actionCardKind({
    slug: it?.slug ?? null,
    origin: o?.uuid ?? null,
    source: it?._stats?.compendiumSource ?? it?.flags?.core?.sourceId ?? null,
    flavor: message?.flavor ?? "",
    content: message?.content ?? "",
  });
}

export function spellEndHooks() {
  Hooks.on("createChatMessage", (m, _o, userId) => {
    if (!isActiveGM()) return;
    if (!spellEndsOn() || m.flags?.[ID]?.handled) return;
    const kind = spellActionKind(m);
    if (!kind) return;
    const user = game.users.get(userId),
      turn = m.actor ? castTurn(m.actor) : null;
    later(() => onActionCard(m, kind, { user, turn }));
  });
  Hooks.on("deleteItem", (item, options) => {
    if (
      !isActiveGM() ||
      !spellEndsOn() ||
      options?.[ID]?.raw ||
      item.type !== "effect" ||
      !String(item.slug ?? "").startsWith(SUSTAINING_PREFIX)
    )
      return;
    later(() => onReminderGone(item));
  });
  Hooks.on("pf2e.startTurn", combatant => {
    if (isActiveGM()) later(() => onTurnStart(combatant));
    if (isActiveGM()) later(() => onTime(), "spells run out");
  });
  Hooks.on("updateWorldTime", () => {
    if (isActiveGM()) later(() => onTime(), "spells run out");
  });
  Hooks.on("pf2e.endTurn", combatant => {
    if (!isActiveGM()) return;
    const combat = combatant?.parent ?? combatant?.combat,
      round = endedRound(combat, combatant?.id); /* before the queue: combat.previous moves on */
    later(() => onTurnEnd(combatant, round));
  });
}
