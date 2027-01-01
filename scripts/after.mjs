/* After-effects (0.3.0): what an action leaves behind, put on by itself on the active GM's page the moment the card posts, with a
   line on the card and the GM's Undo. Treat Wounds and Battle Medicine immunity (PF2e's own action and PF2e Workbench's macro),
   Shield Immunity after a Shield Block with the Shield spell (the spell ends), Demoralize's frightened and its 10-minute immunity,
   Treat Poison's and Treat Disease's bonus. Guidance's and Shield's own cooldowns on a cast are in buffs.mjs. */
import { ID, restoreCopies, nameHidden, expired } from "./effect.mjs";
import { askUndo, askActiveGM, tellAsker, button, onAsk, undoFor, undoOnce, creatureOf } from "./shared.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { treatWoundsEnds, putWoundedBack } from "./dying.mjs";
import {
  FX,
  afterKind,
  shieldBlocked,
  medicineDuration,
  demoralizeFrightened,
  demoralizeImmunity,
  treatBonus,
  frightenedImmunity,
  degreeOf,
  afterWords,
  patientLimit,
} from "./afterlogic.mjs";
import { REROLL_WITHIN } from "./commonlogic.mjs";
import { ageOf } from "./clock.mjs";
import { gainPlain } from "./sources.mjs";
import { plainText } from "./dclogic.mjs";
import { feetBetween, spaceOf } from "./logic.mjs";
import { CARD_LINE } from "./ui.mjs";

const sourceOf = e => e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? e?.sourceId ?? null;
/* feats and class features (PF2e keeps both as items of type feat) */
/* code review CM-23 (0.13.11): an NPC keeps its Battle Medicine (and the like) as an action item, not a feat */
const slugsOf = actor => [...(actor?.itemTypes?.feat ?? []), ...(actor?.itemTypes?.action ?? [])].map(i => i.slug).filter(Boolean);
const tokenOf = (message, actor) => message.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;

/** Which cards this module acts on: anything but a card someone else owns (the Runner's stamp, or its account). */
export function afterCardKind(message) {
  const kind = afterKind(message);
  if (!kind) return null;
  if (message.flags?.[ID]?.handled) return null;
  if (kind !== "damage" && ownedElsewhere(message)) return null;
  return kind;
}

/** The PF2e cards to keep the roller's targets on when they are made (a Treat Wounds check names no patient). */
export const wantsTargets = data => ["medicine", "treat-poison", "treat-disease"].includes(afterKind(data));

/** Was this Treat Wounds check really Battle Medicine? PF2e's Battle Medicine feat has no action of its own: its card links Treat
    Wounds' check. So: the healer has the feat, and either their last card before this one (within 2 minutes) is the feat's card, or
    they are in a started encounter (Treat Wounds takes 10 minutes; Battle Medicine is one action). */
function isBattleMedicine(message, healer, { own = false } = {}) {
  if (!slugsOf(healer).includes("battle-medicine")) return false; /* CM-23: a feat, or an NPC's action */
  const all = game.messages.contents,
    at = all.findIndex(m => m.id === message.id),
    end = at < 0 ? all.length : at;
  for (let i = end - 1; i >= Math.max(0, end - 30); i--) {
    const m = all[i];
    if (m.speaker?.actor !== healer.id || m.flags?.[ID]?.flatCard) continue;
    if (ageOf(m) > 120000) break; /* code review CM-13: the server's clock on both sides */
    if (
      ["feat", "action"].includes(m.flags?.pf2e?.origin?.type) /* CM-23 */ &&
      /\.Item\./.test(m.flags.pf2e.origin.uuid ?? "") &&
      (m.flags.pf2e.origin.rollOptions ?? []).includes("origin:item:slug:battle-medicine")
    )
      return true;
    break;
  }
  if (own) return false; /* 0.13.10: the roller's own Battle Medicine card only */
  return game.combats.some(
    c => c.started && c.combatants.some(x => x.actorId === healer.id || x.actor === healer)
  ); /* review: any started encounter, not only the one viewed */
}

/** A Treat Wounds check rolled on the wrong sheet for someone else's Battle Medicine (0.13.10, found in play 2026-12-12: the GM
    pressed the check on the Encounter Runner's Battle Medicine card with the patient's token selected, so the patient "rolled" it and
    got Treat Wounds' 1-hour immunity). The healer is the creature whose Battle Medicine card (a feat, or an NPC's action, with the
    slug battle-medicine) came in the last 2 minutes, named one of this check's patients, and has no Treat Wounds check after it; never
    the roller itself. Answers { healer, token } or null. */
async function battleMedicineFor(message, roller, patients) {
  const want = new Set(patients.map(t => t.uuid));
  if (!want.size) return null;
  const all = game.messages.contents,
    at = all.findIndex(m => m.id === message.id),
    end = at < 0 ? all.length : at;
  const named = m =>
    [...(m.flags?.[ID]?.targets ?? []), ...(m.flags?.["pf2e-toolbelt"]?.targetHelper?.targets ?? []), m.flags?.pf2e?.context?.target?.token]
      .filter(Boolean)
      .some(u => want.has(u));
  const checked = new Set(); /* code review CM-22 (0.13.11): who rolled a Medicine check after the card, named or not */
  for (let i = end - 1; i >= Math.max(0, end - 30); i--) {
    const m = all[i];
    if (ageOf(m) > 120000) break;
    if (afterKind(m) === "medicine") {
      if (named(m)) return null; /* that card's check was already rolled */
      if (m.actor?.uuid) checked.add(m.actor.uuid);
      continue;
    }
    const ro = m.flags?.pf2e?.origin?.rollOptions ?? [];
    if (!["feat", "action"].includes(m.flags?.pf2e?.origin?.type) || !ro.includes("origin:item:slug:battle-medicine")) continue;
    if (!named(m)) continue;
    const healer = m.actor ?? (m.flags.pf2e.origin.actor ? await fromUuid(m.flags.pf2e.origin.actor).catch(() => null) : null);
    if (!healer || healer === roller || healer.uuid === roller?.uuid) return null;
    if (checked.has(healer.uuid)) return null; /* CM-22: the healer rolled its own check (with nobody targeted) after its card */
    return { healer, token: m.token ?? tokenOf(m, healer) };
  }
  return null;
}

/** The patients a check card names: its context target and the targets kept when it was made. */
async function patientsOf(message) {
  const uuids = [...new Set([...(message.flags?.[ID]?.targets ?? []), message.flags?.pf2e?.context?.target?.token].filter(Boolean))];
  return (await Promise.all(uuids.map(u => fromUuid(u).catch(() => null)))).filter(t => t?.actor);
}

/** Effects already on a creature that count as this one: same source, and (for a per-source immunity) the same giver, by origin or by
    the name PF2e Workbench's macros give it. */
function sameAs(actor, spec) {
  return (actor?.itemTypes?.effect ?? []).filter(e => {
    if (expired(e)) return false; /* 0.14.14 */
    const same = spec.uuid
      ? sourceOf(e) === spec.uuid
      : e.slug === spec.slug || e.flags?.[ID]?.after?.slug === spec.slug || (spec.altName && e.name === spec.altName);
    if (!same) return false;
    if (!spec.per) return true;
    /* 0.14.11: two creatures can share a name (two Bandits): the name only speaks for an effect that doesn't say whose it is */
    const from = e.flags?.[ID]?.after?.by ?? e.system?.context?.origin?.actor;
    if (from) return from === spec.per;
    return (spec.name && e.name === spec.name) || (spec.altName && e.name === spec.altName);
  });
}

/** Make the effect's data: from the compendium (or the spec's own data), with the name, duration, giver and choice the spec says. */
async function effectData(actor, spec, card) {
  let data;
  if (spec.uuid) {
    const src = await fromUuid(spec.uuid);
    if (!src) return null;
    data = src.toObject();
    data._stats = { ...(data._stats ?? {}), compendiumSource: spec.uuid };
  } else data = foundry.utils.deepClone(spec.data);
  delete data._id;
  if (spec.name) data.name = spec.name;
  if (spec.duration)
    data.system.duration = {
      ...(data.system.duration ?? {}),
      value: spec.duration.value,
      unit: spec.duration.unit,
      expiry: data.system.duration?.expiry ?? "turn-start",
      sustained: false,
    };
  if (spec.giver)
    data.system.context = {
      origin: { actor: spec.giver.uuid, token: spec.giverToken?.uuid ?? null, item: null, spellcasting: null, rollOptions: [] },
      target: { actor: actor.uuid, token: actor.getActiveTokens?.(false, true)?.[0]?.uuid ?? null },
      roll: null,
    };
  if (spec.selection != null)
    for (const r of data.system?.rules ?? []) if (r.key === "ChoiceSet" && r.selection == null) r.selection = spec.selection;
  data.flags = { ...(data.flags ?? {}), [ID]: { after: { card, slug: spec.slug ?? null, by: spec.per ?? null } } };
  return data;
}

/** Put one after-effect on. spec: { uuid | data+slug, name, altName, duration, per (the giver's uuid, for "your" immunities), giver,
    giverToken, selection, renew (a new one replaces the old: Treat Poison's bonus) }. Answers { state, effect?, old? }. */
async function putAfter(actor, spec, card) {
  const have = sameAs(actor, spec);
  if (have.some(e => e.flags?.[ID]?.after?.card === card || (!e.flags?.[ID] && ageOf(e) < 10000))) return { state: "already" };
  if (have.length && !spec.renew) return { state: "before" };
  const data = await effectData(actor, spec, card);
  if (!data) return { state: "error" };
  const old = spec.renew ? have.map(e => e.toObject()) : [];
  const [eff] = await actor.createEmbeddedDocuments("Item", [data]);
  if (!eff) return { state: "error" };
  if (old.length)
    await actor.deleteEmbeddedDocuments(
      "Item",
      have.map(e => e.id).filter(id => actor.items.has(id))
    );
  return { state: old.length ? "renewed" : "on", effect: eff, old };
}

const row = (tok, actor, extra) => ({
  name: tok?.name ?? actor?.name ?? "?",
  token: tok?.uuid ?? null,
  actor: actor?.uuid ?? null,
  hidden: !!tok?.hidden || nameHidden(tok) /* 0.14.11 */,
  ...extra,
});

/** Medicine immunity on each patient. */
async function medicine(message, rows, { healer, healerToken, bm, patients, degree }) {
  if (!patients.length) {
    rows.push({
      name: healer?.name ?? "?",
      state: "nopatient",
      what: bm ? "battle-medicine" : "treat-wounds",
      by: healerToken?.name ?? healer?.name,
    });
    return;
  }
  for (const t of patients) {
    const actor = t.actor,
      by = healerToken?.name ?? healer?.name ?? "the healer";
    const duration = medicineDuration({ bm, healer: slugsOf(healer), patient: slugsOf(actor), degree });
    /* the names PF2e Workbench's macro gives these effects, so its own check for immunity sees ours (it matches by name) */
    const spec = bm
      ? { uuid: FX.battleMedicine, name: `Battle Medicine by ${by}`, per: healer?.uuid, giver: healer, giverToken: healerToken, duration }
      : { uuid: FX.treatWounds, name: "Treat Wounds", giver: healer, giverToken: healerToken, duration };
    let r;
    try {
      r = await putAfter(actor, spec, message.id);
    } catch (e) {
      console.error(`${ID} | after`, e);
      r = { state: "error" };
    }
    /* code review CM-24 (0.13.11): a hidden or unnamed healer is the GM's to reveal: players read "the healer" (the effect's own name
       stays Workbench's "Battle Medicine by <healer>", which it matches) */
    const byHidden = !!healerToken?.hidden || nameHidden(healerToken);
    rows.push(row(t, actor, { state: r.state, what: bm ? "battle-medicine" : "treat-wounds", by, byHidden, duration, effect: r.effect?.id ?? null }));
    /* 0.8.0: wounded ends when Treat Wounds restores HP (a success or better; not Battle Medicine) */
    if (!bm && degree >= 2 && r.state !== "before") {
      let w = null;
      try {
        w = await treatWoundsEnds(actor);
      } catch (e) {
        console.error(`${ID} | wounded`, e);
      }
      if (w) rows.push(row(t, actor, { state: "wounded", what: "treat-wounds", woundedFrom: w }));
    }
  }
}

/** Shield Immunity after a Shield Block made with the Shield spell: the spell's effect ends and the immunity starts. */
async function shieldBlock(message, rows) {
  const sp = message.speaker ?? {},
    scene = game.scenes.get(sp.scene);
  const tok = scene?.tokens.get(sp.token) ?? null,
    actor = tok?.actor ?? game.actors.get(sp.actor);
  if (!actor) return;
  const raised = actor.attributes?.shield ?? actor.system?.attributes?.shield;
  const spell = (actor.itemTypes?.effect ?? []).find(e => sourceOf(e) === FX.shieldSpell && !expired(e) && (!raised?.itemId || raised.itemId === e.id));
  if (!spell) return;
  const flat = foundry.utils.flattenObject(game.i18n.translations?.PF2E ?? {});
  const templates = [flat["Actor.ApplyDamage.DamagedForNShield"], flat["Actor.ApplyDamage.ShieldAbsorbsAll"]];
  if (!shieldBlocked(message.content, templates)) return;
  const caster = spell.system?.context?.origin?.actor ? await fromUuid(spell.system.context.origin.actor).catch(() => null) : actor;
  const spec = { uuid: FX.shieldImmunity, giver: caster ?? actor, giverToken: tok };
  let r;
  try {
    r = await putAfter(actor, spec, message.id);
  } catch (e) {
    console.error(`${ID} | after`, e);
    r = { state: "error" };
  }
  /* review 3: the spell ends after any Shield Block, whoever put the immunity on */
  const kept = spell.toObject();
  if (r.state !== "error") await actor.deleteEmbeddedDocuments("Item", [spell.id]).catch(e => console.warn(`${ID} | shield`, e));
  const src = await fromUuid(FX.shieldImmunity).catch(() => null);
  rows.push(
    row(tok, actor, {
      state: r.state === "error" ? "error" : "shield",
      what: "shield",
      duration: src?.system?.duration ?? { value: 10, unit: "minutes" },
      effect: r.effect?.id ?? null,
      removed: actor.items.has(spell.id) ? null : [kept],
    })
  );
}

/** Is a creature with persistent bleed damage within 30 feet of a token (0.14.4, Blood-Fueled Titter)? */
function bleedingNear(tok) {
  const me = tok?.document ?? tok,
    scene = me?.parent,
    grid = scene?.grid?.size ?? 100,
    bleeds = a => (a?.itemTypes?.condition ?? []).some(c => c.slug === "persistent-damage" && c.system?.persistent?.damageType === "bleed");
  if (bleeds(me?.actor)) return true;
  return [...(scene?.tokens ?? [])].some(
    x => bleeds(x.actor) && feetBetween(spaceOf(x, grid), spaceOf(me, grid), scene.grid?.distance ?? 5) <= 30
  );
}

/** Demoralize: frightened by the result, and immune to this demoralizer's Demoralize for 10 minutes, whatever the result (0.14.4: or as long
    as their own abilities say). A target
    already immune to it gets nothing. */
async function demoralize(message, rows, { actor: who, token: whoTok, degree, patients = null }) {
  const [t] = patients ?? (await patientsOf(message));
  if (!t?.actor) return;
  const target = t.actor,
    by = whoTok?.name ?? who?.name ?? "?",
    /* 0.14.25: a demoralizer whose name the players don't see isn't named by the effect, nor on their card; the effect still knows whose it is */
    byHidden = !!whoTok?.hidden || nameHidden(whoTok),
    title = byHidden ? "Demoralize Immunity" : `Demoralize Immunity from ${by}`;
  const action = game.pf2e?.actions?.get?.("demoralize");
  /* 0.14.4: the two creatures' own abilities may change how long it lasts (Unrelenting Terror, Elven Aloofness, ...) */
  const texts = a => [...(a?.itemTypes?.feat ?? []), ...(a?.itemTypes?.action ?? [])].map(i => ({ name: i.name, text: plainText(i.system?.description?.value ?? "") })),
    im = demoralizeImmunity({
      degree,
      own: texts(who),
      theirs: texts(target),
      elf: !!who?.traits?.has?.("elf"),
      bleeding: bleedingNear(t),
    }),
    duration = im.duration;
  const spec = {
    slug: "demoralize-immunity",
    name: title,
    altName: `Demoralize Immunity from ${by}`,
    per: who?.uuid,
    giver: who,
    giverToken: whoTok,
    data: {
      type: "effect",
      name: "Demoralize Immunity",
      img: action?.img ?? "icons/svg/terror.svg",
      system: {
        slug: "demoralize-immunity",
        tokenIcon: { show: true },
        duration: { ...duration, expiry: "turn-start", sustained: false },
        rules: [],
        description: {
          value: "<p>Temporarily immune to this creature's attempts to Demoralize you (put on by the Conditions Manager).</p>",
        },
      },
    },
  };
  let r;
  try {
    r = duration ? await putAfter(target, spec, message.id) : { state: sameAs(target, spec).length ? "before" : "on" };
  } catch (e) {
    console.error(`${ID} | after`, e);
    r = { state: "error" };
  }
  const out = row(t, target, {
    state: r.state,
    what: "demoralize",
    by,
    byHidden,
    duration,
    effect: r.effect?.id ?? null,
    ...(duration ? (im.why ? { because: im.why } : {}) : { free: im.why }),
    ...(im.gm.length ? { gm: im.gm } : {}),
  });
  if (r.state === "on") {
    const want = demoralizeFrightened(degree);
    const imm = frightenedImmunity((target.attributes?.immunities ?? []).map(x => x.type), {
      seen: (who?.itemTypes?.feat ?? []).some(f => f.slug === "intimidating-glare"),
    });
    if (want && imm) out.immune = imm;
    else if (want) {
      /* 0.14.3: a frightened with an end of its own (a timed copy) is no reason to skip this one */
      const got = await gainPlain(target, "frightened", want).catch(e => (console.warn(`${ID} | frightened`, e), null));
      if (got?.state === "made" || got?.state === "raised") {
        out.frightened = got.to;
        out.fromFrightened = got.from;
        out.frightId = got.id;
      } else if (got?.state === "already") out.frightenedKept = got.to;
    }
  }
  rows.push(out);
}

/** Treat Poison and Treat Disease: the patient's bonus (or penalty) to the next save, by the check's result. */
async function treat(message, rows, { kind, healer, healerToken, degree, patients: given = null }) {
  if (degree == null) {
    rows.push({
      name: healer?.name ?? "?",
      state: "nodegree",
      what: kind === "treat-poison" ? "Treat Poison" : "Treat Disease",
      hidden: true,
    });
    return;
  } /* rolled with no DC (found live) */
  const bonus = treatBonus(degree);
  if (bonus == null) return;
  const patients = given ?? (await patientsOf(message)),
    against = kind === "treat-poison" ? "poison" : "disease";
  if (!patients.length) {
    rows.push({ name: healer?.name ?? "?", state: "nopatient", what: kind === "treat-poison" ? "Treat Poison" : "Treat Disease" });
    return;
  }
  for (const t of patients) {
    const spec = {
      uuid: kind === "treat-poison" ? FX.treatPoison : FX.treatDisease,
      giver: healer,
      giverToken: healerToken,
      selection: bonus,
      renew: true,
    };
    let r;
    try {
      r = await putAfter(t.actor, spec, message.id);
    } catch (e) {
      console.error(`${ID} | after`, e);
      r = { state: "error" };
    }
    rows.push(
      row(t, t.actor, { state: r.state, what: kind, bonus, against, effect: r.effect?.id ?? null, old: r.old?.length ? r.old : null })
    );
  }
}

/** Act on a card that leaves an after-effect. lost: its flat check lost the action (nothing is left behind). */
export async function handleAfter(message, kind = afterCardKind(message), { lost = false, picked = null } = {}) {
  const asked = message.flags?.[ID]?.after ?? null; /* picked (0.14.14): the patient the GM chose among more than one check treats */
  if (!kind || (picked ? !asked || asked.undone : asked) || lost || message.flags?.[ID]?.flat?.lost) return null;
  const rows = [];
  let replaces = null,
    same = null,
    roller = null,
    used = [],
    picks = null,
    kept = null /* a rerolled check's picks */,
    bm = false;
  try {
    if (kind === "damage") await shieldBlock(message, rows);
    else if (kind === "workbench") {
      /* review 4: the speaker's own actor first (an unlinked token's), so "the same healer" is the right one */
      const wf = message.flags.treat_wounds_battle_medicine,
        healer = message.actor ?? game.actors.get(wf.healerId);
      if (!healer) {
        rows.push({ name: "?", state: "error", what: "treat-wounds" });
        return null;
      }
      const scene = game.scenes.get(message.speaker?.scene) ?? canvas?.scene;
      const tok = scene?.tokens.get(wf.id) ?? game.scenes.contents.map(s => s.tokens.get(wf.id)).find(Boolean);
      bm = /Battle Medicine/.test(message.flavor ?? "");
      await medicine(message, rows, {
        healer,
        healerToken: tokenOf(message, healer),
        bm,
        patients: tok?.actor ? [tok] : [],
        degree: Number(wf.dos),
      });
    } else {
      const actor = message.actor,
        token = tokenOf(message, actor),
        degree = degreeOf(message.flags.pf2e.context.outcome);
      if (!actor) return null;
      /* a hero point's reroll (0.6.1): PF2e deletes the first card, so what it did is kept on the roller (`lastAfter`): put that back,
         then this result counts, on the same patients */
      if (message.flags.pf2e.context.isReroll && !picked) {
        const last = actor.flags?.[ID]?.lastAfter;
        /* review 0.6.1: only the card this reroll replaces: same kind, not undone, recent, and the same patients when the reroll names any
           (PF2e copies the first check's target into the reroll) */
        const named = await patientsOf(message),
          was = new Set(last?.named ?? last?.patients ?? []); /* named (0.14.14): all that were targeted, the ones not treated too */
        if (
          last &&
          last.kind === kind &&
          !last.replaced &&
          Date.now() - (last.at ?? 0) < REROLL_WITHIN &&
          named.every(t => was.has(t.uuid))
        ) {
          await undoRows(last.rows ?? []);
          replaces = last.card ?? null;
          same = last.patients ?? null;
          kept = same?.length ? (last.picks ?? null) : null;
        }
      }
      let patients = same?.length
        ? (await Promise.all(same.map(u => fromUuid(u).catch(() => null)))).filter(t => t?.actor)
        : (await patientsOf(message)).filter(t => !picked || t.uuid === picked);
      /* picked: what the check was is read as it was made (the fight may be over by now) */
      bm = picked ? !!asked.picks?.bm : kind === "medicine" && isBattleMedicine(message, actor);
      /* 0.13.10: someone else's Battle Medicine rolled on this sheet counts as theirs */
      let other = null;
      if (picked) {
        const healer = asked.picks?.healer ? await fromUuid(asked.picks.healer).catch(() => null) : null;
        if (healer) other = { healer, token: asked.picks.healerToken ? await fromUuid(asked.picks.healerToken).catch(() => null) : null };
      } else if (kind === "medicine" && !isBattleMedicine(message, actor, { own: true })) {
        if (!patients.length && token?.actor) {
          /* found live: rolled from the card with only the patient selected (nothing targeted); the card naming the roller's own token is
             the patient */
          other = await battleMedicineFor(message, actor, [token]);
          if (other) patients = [token];
        } else if (!slugsOf(actor).includes("battle-medicine") || patients.some(t => t.actor === actor || t.actor?.uuid === actor.uuid))
          other = await battleMedicineFor(message, actor, patients);
      }
      if (kind !== "demoralize" && !picked && !kept) {
        const who = other?.healer ?? actor,
          takes = kind === "medicine" ? patientLimit({ bm: bm || !!other, healer: slugsOf(who), rank: who.skills?.medicine?.rank }) : 1;
        if (patients.length > 1) {
          /* one left targeted from the last action: an enemy or a dead one isn't the patient; still too many, and only the GM knows */
          const fit = patients.filter(t => !t.actor.isDead && !t.actor.isEnemyOf?.(who));
          const from = fit.length ? fit : patients;
          if (from.length <= takes) patients = from;
          else {
            picks = { takes, bm: bm || !!other, healer: other?.healer?.uuid ?? null, healerToken: other?.token?.uuid ?? null, from: from.map(t => row(t, t.actor, { state: "pick", what: kind === "medicine" ? (bm || other ? "battle-medicine" : "treat-wounds") : kind, takes })) };
            patients = [];
          }
        }
      }
      if (picks) rows.push(...picks.from);
      else if (picked && !patients.length) tellAsker("That patient is no longer on the scene, so nothing was put on.");
      else if (other) {
        bm = true;
        await medicine(message, rows, { healer: other.healer, healerToken: other.token, bm, patients, degree });
        rows.push({
          name: other.token?.name ?? other.healer.name,
          state: "rolledBy",
          what: "battle-medicine",
          roller: token?.name ?? actor.name,
          hidden: !!other.token?.hidden || nameHidden(other.token), /* review 10 */
        });
      } else if (kind === "medicine") await medicine(message, rows, { healer: actor, healerToken: token, bm, patients, degree });
      else if (kind === "demoralize") await demoralize(message, rows, { actor, token, degree, patients });
      else await treat(message, rows, { kind, healer: actor, healerToken: token, degree, patients });
      roller = actor;
      used = patients.map(t => t.uuid);
      if (kept) {
        picks = kept;
        if (used.length < kept.takes) rows.push(...kept.from.filter(r => !used.includes(r.token)));
      }
    }
  } finally {
    if (picked) {
      /* the rows already there, less this one's button; as many picked as one check treats: nobody else is asked about */
      const done = rows.some(r => r.token === picked && r.state !== "error"),
        was = (asked.rows ?? []).filter(r => !(done && r.state === "pick" && r.token === picked)),
        /* one already immune from before got nothing by this check: another can still be picked */
        got = new Set([...was, ...rows].filter(r => ["on", "renewed", "already"].includes(r.state)).map(r => r.token));
      rows.unshift(...(got.size >= (asked.picks?.takes ?? 1) ? was.filter(r => r.state !== "pick") : was));
      used = [...got];
      picks = asked.picks;
      replaces = asked.replaces ?? null;
    }
    /* review 0.6.1: written for every check card, even one that made nothing, and before the card's own write, so a reroll never finds
       an older card of the same kind */
    if (roller && (!picked || roller.flags?.[ID]?.lastAfter?.card === message.id)) /* a later check of its own is the one a reroll replaces */
      await roller
        .update({
          [`flags.${ID}.lastAfter`]: new foundry.data.operators.ForcedReplacement({
            kind,
            card: message.id,
            at: Date.now(),
            rows,
            patients: used,
            ...(picks ? { picks } : {}),
            named: [...new Set([...used, ...(await patientsOf(message)).map(t => t.uuid)])],
          }),
        })
        .catch(e => console.warn(`${ID} | lastAfter`, e));
    if (rows.length)
      await message.update({ [`flags.${ID}.after`]: { kind, rows, undone: false, at: Date.now(), ...(replaces ? { replaces } : {}), ...(picks ? { picks } : {}) } });
  }
  return message.flags?.[ID]?.after ?? null;
}

/** The GM's Undo: take off what the card put on, give back the Shield spell and the frightened it raised, and the bonus it replaced. */
export async function undoAfter(message) {
  return undoOnce(message, "after", async after => {
    /* code review CM-2 (0.13.5): the one Undo */
    /* review 0.6.1: an undone card is never put back again by a later reroll */
    const roller = message.actor;
    if (roller?.flags?.[ID]?.lastAfter?.card === message.id)
      await roller.update({ [`flags.${ID}.lastAfter.replaced`]: true }).catch(e => console.warn(`${ID} | lastAfter`, e));
    await undoRows(after.rows ?? []);
    /* 0.14.14: a wrong pick is put right on the card: the Undo asks again */
    if (after.picks) return { [`flags.${ID}.after.rows`]: after.picks.from, [`flags.${ID}.after.undone`]: false };
  });
}
undoFor("after", undoAfter);

/** 0.14.14: the GM picks the patient of a check that had more creatures targeted than it treats. */
onAsk("afterPatient", (card, d) =>
  (card?.flags?.[ID]?.after?.rows ?? []).some(r => r.state === "pick" && r.token === d.token) ? handleAfter(card, undefined, { picked: d.token }) : false
);

/** Take off what these rows put on, and give back the Shield spell, the bonus they replaced and the frightened they raised (the GM's
    Undo; a hero point's reroll, 0.6.1). */
async function undoRows(rows) {
  for (const r of rows) {
    const actor = await creatureOf(r.token, r.actor);
    if (!actor) continue;
    const made = r.effect && actor.items.get(r.effect);
    if (made) await actor.deleteEmbeddedDocuments("Item", [r.effect]);
    if (made && r.old?.length) await restoreCopies(actor, r.old).catch(e => console.warn(`${ID} | undo`, e));
    if (r.removed?.length && !(actor.itemTypes?.effect ?? []).some(e => sourceOf(e) === FX.shieldSpell))
      await restoreCopies(actor, r.removed).catch(e => console.warn(`${ID} | undo`, e));
    if (r.state === "wounded" && r.woundedFrom) await putWoundedBack(actor, r.woundedFrom).catch(e => console.warn(`${ID} | undo`, e));
    if (r.frightened) {
      const cond = r.frightId ? actor.items.get(r.frightId) : actor.getCondition?.("frightened"),
        now = Number(cond?.value ?? 0) || 0;
      if (now === r.frightened) {
        if (r.fromFrightened > 0)
          await game.pf2e.ConditionManager.updateConditionValue(cond.id, actor, r.fromFrightened).catch(e =>
            console.warn(`${ID} | undo`, e)
          );
        else await actor.decreaseCondition(cond, { forceRemove: true }).catch(e => console.warn(`${ID} | undo`, e));
      }
    }
  }
  return true;
}

/** The card's after-effect line (every page) and the GM's Undo. */
export function renderAfter(message, html) {
  const after = message?.flags?.[ID]?.after;
  if (!after || !html?.querySelector) return;
  html.querySelector(".acm-after")?.remove();
  /* Workbench's own "Apply ... Immunity" link would add a second copy of what is already on: hidden while ours stands */
  if (after.kind === "workbench")
    for (const a of html.querySelectorAll('a.content-link[data-pack^="xdy-pf2e-workbench"]'))
      if (/Immunity/i.test(a.textContent ?? ""))
        a.style.display = after.undone || !(after.rows ?? []).some(r => ["on", "before", "already"].includes(r.state)) ? "" : "none";
  if (!game.user.isGM && message.isContentVisible === false) return; /* review 2: a blind roll's result stays hidden */
  const words = afterWords(after.rows ?? [], { undone: after.undone, gm: game.user.isGM });
  if (!words.length) return;
  const box = document.createElement("div");
  box.className = "acm-after";
  box.style.cssText = CARD_LINE;
  const p = document.createElement("p");
  p.style.margin = "0";
  p.textContent = words.join(" ");
  box.append(p);
  if (game.user.isGM && !after.undone)
    for (const r of (after.rows ?? []).filter(r => r.state === "pick"))
      box.append(button(r.name, () => askActiveGM(message, "afterPatient", { token: r.token }), { style: "margin-top:4px;", what: "pick", data: { acmAfterPatient: r.token } }));
  if (game.user.isGM && !after.undone && (after.rows ?? []).some(r => r.effect || r.removed || r.frightened)) {
    box.append(button("Undo", () => askUndo(message, "after"), { style: "margin-top:4px;", what: "undo", data: { acmUndoAfter: "1" } }));
  }
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
