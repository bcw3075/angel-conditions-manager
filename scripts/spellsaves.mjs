/* Spell save results (0.12.1): when a creature saves against a spell the party or the GM cast (PF2e's save card, or a PF2e Toolbelt
   Target Helper row on the cast card), the conditions the spell's text gives for that degree go on, each with its duration (the
   module's timed-condition effect, ending on the caster's or the creature's turn as the text says), on the active GM's page. What
   the text says in a way this can't read is left to the GM on a GM-only line. The card says what went on, with the GM's Undo. A hero
   point's reroll of the save takes back what the first result put on. */
import { ID, immuneTo, notUnderstood, nameHidden, handedOver, escHTML, applyEffect, restoreCopies, effectsFrom } from "./effect.mjs";
import {
  askUndo,
  button,
  docSync,
  drainCount,
  giveBack,
  isActiveGM,
  later,
  tokenOf,
  undoFor,
  undoOnce,
  tellAsker,
  troopOf,
  takeDamageBack,
  damageKept,
} from "./shared.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { putTimed } from "./timers.mjs";
import {
  beyondBase,
  readResults,
  conditionsIn,
  readResult,
  degreeTexts,
  toldAt,
  damagePlan,
  extraPlan,
  whileIt,
  readSaves,
  rolledTimes,
  NAKED_DAMAGE,
  otherSave,
  resultsFor,
  refOf,
  spellSaveWords,
  saveHead,
  hasOwnDamage,
  toolbeltSave,
  areaSaveLine,
  effectLinks,
  askedFor,
  twoWays,
  degreeChoiceOf,
} from "./spellsavelogic.mjs";
import { CRITICAL } from "./dyinglogic.mjs";
import { readHolds } from "./sourcelogic.mjs";
import { addHolds, copiesOf, dropHolds, gainPlain, runningOf } from "./sources.mjs";
import { spellEndsOn } from "./spellend.mjs";
import { readInteract } from "./helplogic.mjs";
import { helpsOn } from "./helps.mjs";
import { REROLL_WITHIN } from "./commonlogic.mjs";
import { isSaveText } from "./spellsavelogic.mjs";
import { basicMultiplier, readAbilities } from "./triggerlogic.mjs";
import { auraText, basicDamage } from "./auralogic.mjs";
import { fadeRecord } from "./abilitycondlogic.mjs";
import { RETCH, plainText } from "./dclogic.mjs";
import { immuneNow, immunityOf, putImmunity, tempImmunityOn } from "./immunity.mjs";
import { postCard, dcsOn } from "./dcs.mjs";
import { standsIn } from "./spelldamage.mjs";
import { CARD_LINE } from "./ui.mjs";

export const spellSavesOn = () => {
  try {
    return game.settings.get(ID, "spellSaves");
  } catch {
    return false;
  }
};
/* 0.14.0 (A2): saves against what isn't a spell (impulses, feats, actions, a hand-played monster's abilities, items, hazards) */
export const otherSavesOn = () => {
  try {
    return game.settings.get(ID, "otherSaves");
  } catch {
    return false;
  }
};
const showResults = () => {
  try {
    return !!game.settings.get("pf2e", "metagame_showResults");
  } catch {
    return true;
  }
};
const showDCs = () => {
  try {
    return !!game.settings.get("pf2e", "metagame_showDC");
  } catch {
    return false;
  }
};
export const localized = html => String(html ?? "").replace(/@Localize\[([^\]]+)\]/g, (m, k) => game.i18n.localize(k));

/* what a text says a failed save does, in its own words: only a sentence that starts with it and is the only one to name it ("becoming
   Slowed 1 on a failure or Slowed 2 on a critical failure", or two checks in one text, answers null: the caller says it all) */
const capital = s => s?.replace(/^./, c => c.toUpperCase());
const failWords = (html, degree) => {
  const text = plainText(html),
    named = d => text.match(new RegExp(`\\bon a ${d ? "" : "critical "}failure\\b`, "gi"))?.length ?? 0,
    at = d => (named(d) === 1 ? capital(new RegExp(`(?:^|[.;:]\\s+)on a ${d ? "" : "critical "}failure,?\\s+([^.]+\\.)`, "i").exec(text)?.[1]) ?? null : null);
  return degree || !named(0) ? at(1) : at(0);
};
/* 0.14.9: a hit's critical failure that is "also" something, over a failure the reader has no result for (a radiant warden's "can't use any
   teleportation effects for 1 minute"): the failure's words, which it includes; else null */
const alsoFails = (html, texts, degree) => (degree === 0 && texts[1] == null && /\balso\b/i.test(texts[0] ?? "") ? failWords(html, 1) : null);
/** A save against a spell was made. saver: its token document (or actor); save: { dc, stat, degree, origin, card, key, reroll };
    message: the card it was read from (the cast card for a Toolbelt row, PF2e's save card otherwise); slot: where its rows go on that
    card (a Toolbelt row's token id, or "save"). */
export async function onSpellSave(saver, save, message, slot) {
  if (!(spellSavesOn() || otherSavesOn()) || save?.degree == null || !message) return null;
  const actor = saver?.actor ?? saver,
    token = saver?.actor ? saver : tokenOf(actor);
  if (!actor) return null;
  /* 0.12.1 live test: a spell lost to a flat check, or a target its targeting flat check failed against, takes nothing from the spell
     (the cast card says so); read from the card the save is on (a Toolbelt row sits on the cast card) */
  const flat = message.flags?.[ID]?.flat;
  if (flat?.lost || (token?.uuid && (flat?.blocked ?? []).includes(token.uuid))) return null;
  /* 0.14.4: a troop saves once: the first of its tokens' rows on a card counts, the others' put nothing on */
  if (
    token &&
    slot !== "save" &&
    Object.entries(message.flags?.[ID]?.spellSaves ?? {}).some(
      ([k, s]) => s.troop && s.troop === troopOf(token) && s.token !== token.id && s.stat === save.stat
    )
  )
    return null;
  const spell = (message.item?.type === "spell" ? message.item : null) ?? (await fromUuid(save.origin).catch(() => null));
  if (!spell) return null;
  /* 0.14.0 (A2): anything else with a save, read by the same reader when its text is a save's (isSaveText); the module's own saves
     (Retch, stages, damage abilities: acm: roll options) and a passive ability a blow fires (damage-abilities.md) are never read here */
  const isSpell = spell.type === "spell";
  if (isSpell && !spellSavesOn()) return null;
  const rawHtml = String(spell.description ?? spell.system?.description?.value ?? "");
  if (!isSpell) {
    if (
      !otherSavesOn() ||
      !["feat", "action", "consumable", "equipment", "weapon", "melee", "shield", "armor", "ammo"].includes(spell.type)
    )
      return null;
    if ((message.flags?.pf2e?.context?.options ?? []).some(o => /^acm:(?!rider:)/.test(String(o)))) return null; /* 0.14.7: a Strike's rider is read here */
    const html0 = localized(rawHtml);
    if (!isSaveText(html0)) return null;
    /* a damage ability that rolls its own saves (triggers.mjs). 0.14.4: one it leaves to the GM is still read here */
    const own = readAbilities({ html: html0, actionType: "passive", names: [spell.actor?.name ?? ""].filter(Boolean) });
    if (own.some(r => r.auto.some(p => p.kind === "splash"))) return null;
  }
  const caster = spell.actor,
    casterToken = tokenOf(caster);
  /* cm-1: a card the Runner made is the Runner's, unless it hands this job over: a save spell's (0.13.7: Phantasmal Killer in play,
     2026-12-12) or, 0.14.7, a power's ("powerSaves"): the Runner rolls the save and a basic save's damage, this puts on the rest.
     0.14.7: a monster ticked for the Runner but played by hand is no longer skipped: its card is the GM's own, and nobody else acts on it */
  const handed = !!message.flags?.[ID]?.handled && handedOver(message, isSpell ? "spellSaves" : "powerSaves");
  const rider = (message.flags?.pf2e?.context?.options ?? []).some(o => /^acm:rider:/.test(String(o))); /* this module's own save (riders.mjs), from whichever GM's page */
  if (!handed && !rider && ownedElsewhere(message)) return null;
  const asked = rider ? askOf(message) : null /* a hit's, or 0.14.8: an aura's or a death power's ask (aurasaves.mjs) */,
    ofHit = rider && (!asked || !!asked.hit); /* its ask card deleted meanwhile: taken as a hit's, so a failure is still said */
  /* 0.14.11: a spell attack's result (attackriders.mjs) comes with its own words, already the degree's */
  const attack = save.attack ?? null;
  const own = attack ? attack.html : localized(spell.description ?? spell.system?.description?.value),
    whole = asked?.aura ? auraText(own).html : own,
    main = isSpell ? spell.system?.defense?.save?.statistic : null,
    options = message.flags?.pf2e?.context?.options ?? [],
    one = attack || main || slot !== "save" ? null : askedFor(whole, save.stat, options), /* 0.14.11: Grease */
    /* 0.14.11: nothing in the roll says which: the area's when it stands in the spell's area, else both results are said to the GM */
    ways = one || attack || !isSpell ? null : twoWays(whole, save.stat),
    onIt = !!ways && standsIn(token, save.origin ?? spell.uuid),
    set = attack ? null : one ?? (ways ? { html: onIt ? ways.area : "<p></p>" } : resultsFor(save.stat, whole, main));
  if (set?.none) return null; /* 0.14.4: the results are its other save's */
  if (set?.html && !one && !ways)
    slot = `${slot}-${save.stat}`; /* two saves of one text on one cast card (Incarnate Wild Rose): each keeps its own rows and Undo */
  /* review 6: a row this card already answered for this key and result (a reload, a new active GM, a later Toolbelt write) */
  const had = message.flags?.[ID]?.spellSaves?.[slot];
  if (had && had.key === save.key && had.degree === save.degree && had.value === (save.value ?? null)) return null;
  const html = set?.html ?? whole;
  const results = readResults(html, {
    durationText: isSpell ? (spell.system?.duration?.value ?? "") : "",
    sustained: isSpell && !!spell.system?.duration?.sustained,
    sustainEnds: spellEndsOn(),
  }); /* review E6: with nothing to end them early, a sustained spell's results stay the GM's (live test: as sustained, not as a plain 1 minute) */
  const texts = degreeTexts(html);
  const name = token?.name ?? actor.name,
    rows = [];
  /* 0.14.4: a second save of another kind in the same text (Phantasmal Killer's Fortitude save) isn't answered with the first one's
     results: its own line for the GM, beside the first save's rows, which stay */
  const has = [0, 1, 2, 3].some(d => texts[d] != null); /* a text with no results has none to be wrong about (a kobold's breath) */
  const other = attack || !has || set?.html ? null : set?.two ? set : otherSave(save.stat, html, main);
  if (other) {
    const at = `${slot}-${save.stat}`,
      was = message.flags?.[ID]?.spellSaves?.[at];
    if (was && was.key === save.key && was.degree === save.degree && was.value === (save.value ?? null)) return null;
    const degree = ["critical failure", "failure", "success", "critical success"][save.degree];
    const why = other.two ? "the text has two sets of results for it" : `not the ${other.main} save the results are for: ${other.text}`;
    rows.push({ state: "gm", name, text: `${degree} on a ${save.stat} save, ${why}`, hidden: true });
    await keepRows(message, at, { rows, undone: false, at: Date.now(), key: save.key, degree: save.degree, value: save.value ?? null });
    return rows;
  }
  /* a reroll (Toolbelt rewrites the row; PF2e makes a new save card): what the first result put on comes off first */
  const last = actor.flags?.[ID]?.lastSpellSave ?? null;
  /* 0.14.11 review: PF2e deletes the card it rolls again, so a result whose own roll card is still there is an earlier cast's, not this one's */
  const lastCard = last?.key !== save.key ? game.messages.get(last?.card) : null,
    stands = ["saving-throw", "attack-roll", "spell-attack-roll"].includes(lastCard?.flags?.pf2e?.context?.type);
  if (
    last &&
    !stands &&
    !last.replaced &&
    (last.key === save.key || (save.reroll && last.origin === save.origin && (last.stat ?? save.stat) === save.stat)) &&
    Date.now() - (last.at ?? 0) < REROLL_WITHIN
  ) {
    for (const slug of await undoRows(last.rows ?? []))
      rows.push({ state: "gm", name, text: `${slug} from the first roll has changed since: set it by hand`, hidden: true });
    save = { ...save, redo: true };
    const old = game.messages.get(last.card); /* review 1: the same card and slot (a Toolbelt reroll) is simply written over below */
    if (!(last.card === message.id && last.slot === slot) && old?.flags?.[ID]?.spellSaves?.[last.slot])
      await old.update({ [`flags.${ID}.spellSaves.${last.slot}.replaced`]: true }).catch(() => {});
  } else if (had && had.key === save.key && !had.undone && !had.replaced && (attack /* 0.14.24: a reaction answered late */ || Date.now() - (had.at ?? 0) < REROLL_WITHIN)) {
    /* 0.14.7: the same row rolled again after the creature has saved against something else since (a croak, then a stench): this card's own rows */
    for (const slug of await undoRows(had.rows ?? []))
      rows.push({ state: "gm", name, text: `${slug} from the first roll has changed since: set it by hand`, hidden: true });
    save = { ...save, redo: true };
  }
  let r = results[save.degree];
  /* a basic save by the row, else by the item itself: its damage is never this reader's, only what a failed one adds (0.14.7) */
  const basic = save.basic ?? isBasic(spell, html, save.stat);
  let extra = attack
    ? attack.persist || attack.left
      ? { html: attack.persist?.html ?? [], gm: !!attack.persist?.gm, left: attack.left }
      : null
    : basic
      ? extraPlan(html, save.degree)
      : null;
  const hidden =
    !!token?.hidden ||
    nameHidden(token) ||
    /* code review CM-1 (0.13.4) */ !!save.private; /* review 9: a name or a private save players can't see */
  /* 0.14.0 (C4): still temporarily immune to this source (an earlier save against it): nothing goes on, and the card says why */
  /* review F7: a hero point's reroll is never blocked by an immunity (the first result's comes off with it, or is its own) */
  if (ways && !onIt && save.degree <= 1) {
    const said = [ways.area, ways.object].map(x => toldAt(degreeTexts(x), save.degree));
    rows.push({ state: "gm", name, text: `in the area: ${said[0]}; for an object: ${said[1]}`, hidden: true });
  }
  const still = save.reroll ? null : immuneNow(actor, spell, { card: message.id });
  if (still) {
    rows.push({ state: "immune", name, why: "temporary", source: spell.name, hidden });
    r = null;
    extra = null;
  }
  /* 0.14.1 (part 2): the spell effect this degree links (by its name, its place, or its own degree choice) goes on, and the conditions it
     grants are not put on again from the text */
  let granted = new Set(),
    effected = false;
  if (!still && isSpell) {
    try {
      const fx = await degreeEffects(actor, token, spell, html, save, { caster, casterToken, name, hidden, message });
      rows.push(...fx.rows.filter(x => x.state !== "already")); /* an effect already on needs no line */
      granted = fx.granted;
      effected = fx.rows.some(x => x.state === "effect" || x.state === "already");
      /* 0.14.11: a basic save's effect carries its sentence too (Frostbite's weakness) */
      if (!attack && extra && effected) extra = extra.html.length || extra.gm ? { ...extra, left: "" } : null;
      /* 0.14.11: what a spell attack's effect brings itself (Warshard Shot's persistent damage, a penalty) isn't said or put on again */
      if (attack && extra && effected) {
        extra = granted.has("persistent-damage") || !extra.html.length ? null : { ...extra, left: "" };
        if (attack.escape) rows.push({ state: "rest", name, text: `${attack.escape}${save.dc ? ` (DC ${save.dc})` : ""}`, hidden: true });
      }
    } catch (e) {
      console.error(`${ID} | degree effect`, e);
      rows.push({ state: "gm", name, text: `its spell effect: an error, see the console`, hidden: true });
    }
  }
  if (r) {
    const plain = ofHit ? alsoFails(html, texts, save.degree) : null,
      told = toldAt(texts, save.degree),
      text = plain ? `${plain} ${capital(told)}` : told;
    if (plain && !r.gm) rows.push({ state: "gm", name, text: plain, hidden: true });
    if (r.gm) {
      /* 0.14.4 (seen live, Synesthesia): the effect that went on gives every condition the words name: nothing is left to the GM */
      const named = conditionsIn(text);
      if (!(effected && named.length && named.every(c => granted.has(c)))) rows.push({ state: "gm", name, text, hidden: true });
    } else {
      const imm = new Set((actor.attributes?.immunities ?? []).map(x => x.type));
      const traitImm = immuneByTrait(actor, spell, caster);
      /* 0.14.2 (parts 1, 2): a creature already affected gets another condition, or a raised value, instead */
      let conds = r.conds;
      const al = r.already;
      if (al?.slug && alreadyHas(actor, al, spell)) {
        /* review 5 (the plan): another condition instead takes the degree's place, the others with it; when it can't be read, nothing
           of the degree goes on */
        if (al.gm) {
          rows.push({ state: "gm", name, text: `already ${al.slug.replace(/-/g, " ")}: ${al.text}`, hidden: true });
          conds = [];
        } else if (al.raise) {
          const had = conds.find(c => c.slug === al.slug);
          conds = [
            ...conds.filter(c => c.slug !== al.slug),
            { ...(had ?? { slug: al.slug, duration: null }), raiseBy: al.raise.by, max: al.raise.max, instead: al.slug },
          ];
        } else conds = al.conds.map(c => ({ ...c, instead: al.slug }));
      } else if (al?.gm && !al.slug) rows.push({ state: "gm", name, text: `if it was already affected: ${al.text}`, hidden: true });
      /* 0.14.7: "for 1d4 rounds" is rolled here, once for this creature */
      conds = await rolledTimes(conds, async dice => (await new Roll(dice).evaluate()).total);
      for (let c of conds) {
        if (granted.has(c.slug)) continue; /* 0.14.1 (part 2): the effect gives it */
        /* 0.14.7: "Slowed 1 as long as it's sickened", on a creature that didn't become sickened */
        if (c.while && !actor.hasCondition?.(c.while)) continue;
        /* 0.14.2 (part 2): "its X value increases by 1 instead": what it has plus the number, up to the maximum */
        if (c.raiseBy) {
          const before = valueOf(actor, c.slug),
            to = Math.min(before + c.raiseBy, c.max ?? Infinity);
          if (to <= before) {
            rows.push({ state: "already", name, cond: c.slug, value: before, hidden });
            continue;
          }
          const { raiseBy, max, add, stack, ...rest } = c; /* review 16: the raise is the whole sum; B2's add and a stack would add again */
          c = { ...rest, value: to, raisedFrom: before };
        }
        if (traitImm || imm.has(c.slug)) {
          rows.push({ state: "immune", name, cond: c.slug, why: imm.has(c.slug) ? null : traitImm, hidden: true });
          continue;
        }
        try {
          const { out: row, took } = await drainCount(actor, () =>
            putOn(actor, token, c, { caster, casterToken, spell, save, name, hidden })
          );
          if (took) row.took = took; /* 0.14.4 (live): the hit points drained took, for the Undo */
          if (c.instead && row.state === "on") row.instead = c.instead;
          if (c.raisedFrom != null && row.state === "on") row.add = Math.max(0, Number(row.value) - c.raisedFrom);
          rows.push(row);
        } catch (e) {
          console.error(`${ID} | spell save`, e);
          rows.push({ state: "gm", name, text: `${c.slug}: an error, see the console`, hidden: true });
        }
      }
      /* 0.13.0 (cm-9): a hold in the result ("can't reduce its frightened value below 1 for 1 minute"): kept on the creature's
         source record, tied to what ends it (a time, the spell running, the caster's emanation); one nothing here can end goes to the GM */
      let restText = text,
        holds = [];
      try {
        /* review B7: a hold's error never costs the conditions' card row and Undo */
        const given = rows
          .filter(x => x.state === "on" || x.state === "already")
          .map(x => x.cond)
          .filter(Boolean); /* review B6: only what went on */
        holds = !traitImm && given.length ? readHolds(text, { given }).filter(h => given.includes(h.slug)) : [];
        if (holds.length) {
          const run = caster
            ? (runningOf(caster)
                .filter(x => x.uuid === spell?.uuid)
                .at(-1) ?? null)
            : null;
          const area = spell?.system?.area?.type === "emanation" ? Number(spell.system.area.value) || null : null;
          const res = await addHolds(
            actor,
            holds,
            {
              name: spell?.name ?? "",
              actor: caster?.uuid ?? null,
              token: casterToken?.uuid ?? null,
              running: run?.key ?? null,
              center: area ? (casterToken?.uuid ?? null) : null,
              feet: area,
            },
            { turnOf: caster?.combatant ?? null }
          );
          const added = res?.added ?? [],
            left = res?.left ?? holds;
          if (added.length)
            rows.push({ state: "hold", name, holds: added.map(h => h.id), words: added.map(h => h.words), actor: actor.uuid, hidden });
          for (const h of left) rows.push({ state: "gm", name, text: h.words, hidden: true });
          for (const h of holds) restText = restText.replace(h.words, " ");
        }
      } catch (e) {
        console.error(`${ID} | holds`, e);
      }
      /* 0.13.1 (D7): "the creature can spend an Interact action rubbing its eyes to end the blinded condition": a button on this row */
      if (helpsOn())
        for (const x of readInteract(text)) {
          const row = rows.find(y => y.state === "on" && y.cond === x.slug && !y.interact && !y.raised);
          /* review B3: a raised condition is another source's copy */ if (row)
            row.interact = { slug: x.slug, n: x.n, to: x.to, by: x.by, endsSpell: x.endsSpell, done: 0 };
        } /* test build 2: the label names it */
      /* 0.13.7: a handed-over save that isn't basic: the degree's own damage, rolled and applied to this creature (never the GM's target) */
      /* review 9: basic from the row, else from the spell itself, so a basic save's damage is never rolled here as well as by the Runner */
      /* 0.13.8 (cm-16, Rhea: "Yes, every caster"): a player's or the GM's cast too, unless the spell has damage of its own on its card
         (that damage is the card's and Toolbelt's, so it is never rolled twice); only the degree text's damage is rolled here */
      const ownDamage = !!attack || (!handed && hasOwnDamage(spell));
      /* 0.13.8 review 4: damage in the degree text on top of the card's own: said to the GM, not dropped without a word */
      if (ownDamage && !attack && !basic && !traitImm && damagePlan(html, save.degree))
        rows.push({ state: "gm", name, text: `its damage in the text, besides the card's own: left to you (${text})`, hidden: true });
      if (!ownDamage && !basic && !traitImm) {
        try {
          const d = await degreeDamage(actor, token, spell, html, save, { caster, casterToken, name, hidden, message });
          if (d) rows.unshift(d);
        } catch (e) {
          console.error(`${ID} | degree damage`, e);
          rows.push({ state: "gm", name, text: `its damage: an error, see the console (${text})`, hidden: true });
        }
      }
      /* 0.14.1 (part 2): a degree whose effect went on: the effect carries the rest of its words (a weakness, a penalty) */
      if (effected || (extra && !r.conds.length)) {
        /* nothing more to say (0.14.7: or what a basic save adds, said and done below) */
      } else if (r.rest && r.conds.length && (!holds.length || readResult(restText).rest))
        rows.push({ state: "rest", name, text: holds.length ? restText.replace(/\s+/g, " ").trim() : text, hidden: true });
      /* 0.14.4: "As failure, but the weapon becomes broken", "On a critical failure, the duration increases to 2 rounds.": told to the GM
         with no condition in it too (once, when its damage line says it) */ else if (
        r.rest &&
        !r.conds.length &&
        (refOf(text) != null || texts.split || (texts.fail && !save.degree)) &&
        !rows.some(x => x.state === "gm" && x.text.includes(text))
      )
        rows.push({ state: "rest", name, text, hidden: true });
      else if (r.rest && !r.conds.length && /Spell Effect:/i.test(text))
        rows.push({ state: "gm", name, text, hidden: true }); /* a linked effect by degree */
      /* 0.14.7: a save handed over, or a hit's: whatever is left is said, so the Runner can name it ("is pushed 10 feet back"), less the share
         of the damage it deals itself (`handBase`) */ else if (
        (handed || rider) &&
        r.rest &&
        !r.conds.length &&
        (!message.flags?.[ID]?.handBase || beyondBase(text)) &&
        !rows.some(x => ["gm", "rest"].includes(x.state) && x.text?.includes(text))
      )
        rows.push({ state: "rest", name, text, hidden: true });
      /* 0.14.4: "plus the creature takes 1d6 bludgeoning damage", with no roll in its text: said, unless a line above says it already */
      if (
        !ownDamage &&
        !basic &&
        !traitImm &&
        NAKED_DAMAGE.test(text) &&
        !damagePlan(html, save.degree) &&
        !rows.some(x => ["gm", "rest"].includes(x.state) && x.text?.includes(text))
      )
        rows.push({ state: "gm", name, text: `its damage: left to you (${text})`, hidden: true });
      /* 0.14.1 (part 6): what a walking value ends in, when it isn't petrified, is the GM's */
      if (r.walkEnd && rows.some(x => x.state === "on" && x.walk))
        rows.push({ state: "gm", name, text: `when it can no longer act: ${r.walkEnd}`, hidden: true });
    }
  }
  /* 0.14.11: "While a creature is frightened by this ability, it is off-guard to the gorilla": said, for a condition that did go on */
  if (r && !r.gm) {
    const got = [...new Set(rows.filter(x => x.state === "on" && x.cond).map(x => x.cond))];
    for (const t of whileIt(html, got)) if (!rows.some(x => ["gm", "rest"].includes(x.state) && x.text?.includes(t))) rows.push({ state: "rest", name, text: t, hidden: true });
  }
  /* 0.14.7: what a failed basic save adds in a plain sentence ("Creatures that fail the save also take 1d4 persistent fire damage"): its
     dice are rolled and applied here, once, never doubled; the rest of the sentence is the GM's. A result left to the GM keeps its damage */
  if (extra && !immuneByTrait(actor, spell, caster)) {
    const said = t => rows.some(x => ["gm", "rest"].includes(x.state) && x.text?.includes(t));
    let damage = null;
    if (extra.html.length && !r?.gm) {
      try {
        damage = await degreeDamage(actor, token, spell, html, save, { caster, casterToken, name, hidden, message, plan: extra, times: extra.times ?? 1 });
        if (damage) rows.unshift(damage);
      } catch (e) {
        console.error(`${ID} | extra damage`, e);
        rows.push({ state: "gm", name, text: "its extra damage: an error, see the console", hidden: true });
      }
    }
    if (extra.left && !said(extra.left)) rows.push({ state: damage ? "rest" : "gm", name, text: extra.left, hidden: true });
    else if (!damage && (extra.gm || extra.html.length) && !rows.some(x => x.state === "gm")) rows.push({ state: "gm", name, text: "its extra damage", hidden: true });
  }
  /* 0.14.8: an aura's or a death power's basic save: nobody else rolls its damage. An aura's is rolled anew each time, a death power's once
     for everyone it catches */
  const hurt = (asked?.aura || asked?.use) && basic && !still && !immuneByTrait(actor, spell, caster) ? basicDamage(html) : null;
  if (hurt) {
    try {
      const use = asked?.use ?? asked?.id;
      const d = await degreeDamage(actor, token, spell, html, save, { caster, casterToken, name, hidden, message, plan: { html: [hurt] }, use, times: basicMultiplier(save.degree) });
      if (d) rows.unshift(d);
    } catch (e) {
      console.error(`${ID} | basic damage`, e);
      rows.push({ state: "gm", name, text: "its damage: an error, see the console", hidden: true });
    }
  }
  /* 0.14.8: a failed save whose results can't be read at all is said, never passed over; a hit's in the failure's own words (0.14.9) */
  if ((asked || (ofHit && !basic)) && !r && !still && !hurt && save.degree <= 1 && !rows.some(x => ["gm", "rest"].includes(x.state)))
    rows.push({ state: "gm", name, text: (ofHit && (texts[save.degree] || failWords(html, save.degree))) || `what a ${save.degree ? "" : "critical "}failure does: ${plainText(own)}`, hidden: true });
  /* and beside a basic save's damage, what else its text says of those who fail ("those who fail also fall Prone") */
  const beside = asked && !r && !still && hurt && !extra && save.degree <= 1 ? plainText(html).split(/[.;]\s+/).find(x => /\bfail(?:s|ed|ure)?\b/i.test(x) && (!save.degree || !/\bcritical/i.test(x))) : null;
  if (beside) rows.push({ state: "gm", name, text: beside.trim(), hidden: true });
  /* 0.14.0 (C4): the immunity this save gives ("temporarily immune to this monster's Frightful Presence for 1 minute"), at any degree
     its text names, even when nothing else went on */
  if (!still && !attack && tempImmunityOn()) {
    try {
      const imm = immunityOf(spell, html, save.degree);
      const row = imm ? await putImmunity(actor, spell, imm, { name, hidden, card: message.id }) : null;
      if (row) rows.push(row);
    } catch (e) {
      console.error(`${ID} | temporary immunity`, e);
    }
  }
  if (asked?.aura?.inside)
    for (const r of rows) {
      if (r.state === "on" && r.effect && r.duration?.unit === "unlimited") {
        r.inside = true;
        const same = (actor.itemTypes?.effect ?? []).filter(e => e.id !== r.effect && e.flags?.[ID]?.inAura?.key === asked.aura.key && e.flags[ID].inAura.cond === r.cond).map(e => e.id);
        if (same.length) await actor.deleteEmbeddedDocuments("Item", same); /* failed again: one copy an aura */
        await actor.items.get(r.effect)?.update({ [`flags.${ID}.inAura`]: { combat: asked.aura.combat, key: asked.aura.key, cond: r.cond } }); /* aurasaves.mjs ends it */
      }
      if (r.text) r.text = r.text.replace(/ for an unlimited duration/g, " while it stays in the aura"); /* auraText's words */
    }
  /* rolled once it was out again (it ran through; a late press, a reroll): nothing lasts */
  if (rows.some(r => r.inside)) {
    const { sweepInside } = await import("./aurasaves.mjs");
    await sweepInside(game.combats?.get?.(asked.aura.combat) ?? { id: asked.aura.combat });
    for (const [i, r] of rows.entries()) if (r.inside && !actor.items.has(r.effect)) rows[i] = { state: "gm", name, text: `${r.cond.replace(/-/g, " ")} only lasts in the aura, and it is out of it: not put on`, hidden: true };
  }
  /* the card first (review: its line and Undo), as a whole slot (a reroll's rows replace the first ones, not merged) */
  const entry = {
    rows,
    ...(troopOf(token) ? { troop: troopOf(token), token: token.id, stat: save.stat } : {}),
    undone: false,
    at: Date.now(),
    key: save.key,
    degree: save.degree,
    value: save.value ?? null,
    /* review 11: a private save's total and the DC (unless PF2e shows DCs to players) stay the GM's: the head has a players' version */
    ...(handed
      ? {
          head: saveHead(name, save),
          headPlayers: saveHead(name, { degree: save.degree, value: save.private ? null : save.value, dc: showDCs() ? save.dc : null }),
          hidden,
        }
      : {}),
  };
  /* 0.14.7: a card handed over is always answered, with no line when there is nothing to say: the Runner waits for it (saveSettled), and
     hears from a rider's that nothing is left (riderLeft) */
  const card = rows.length || had || handed || rider ? await keepRows(message, slot, entry) : message.id;
  await actor
    .update({
      [`flags.${ID}.lastSpellSave`]: new foundry.data.operators.ForcedReplacement({
        key: save.key,
        origin: save.origin,
        stat: save.stat,
        card,
        slot,
        rows,
        at: Date.now(),
      }),
    })
    .catch(e => console.warn(`${ID} | lastSpellSave`, e));
  return rows;
}

/** Write a save's rows on its card. 0.14.4: with the card gone meanwhile (deleted), they go on a card of their own for the GMs, so the
    line and the Undo are never lost. Answers the id of the card that holds them. */
/** The trait of a spell or power a creature is immune to, or its "-effects" immunity (fear: "fear-effects", PF2e's immunity names), or
    "linguistic" for one it doesn't understand; null when none. */
function immuneByTrait(actor, spell, caster) {
  const imm = new Set((actor.attributes?.immunities ?? []).map(x => x.type));
  return (
    immuneTo(actor, spell) ??
    (spell.system?.traits?.value ?? []).find(t => imm.has(`${t}-effects`)) ??
    (notUnderstood(caster, actor, spell) ? "linguistic" : null)
  );
}

/** Is this item's save a basic one: a spell's own word for it, else its save link's (@Check[reflex|dc:17|basic]). */
function isBasic(item, html, stat = null) {
  if (item?.type === "spell") return !!item.system?.defense?.save?.basic;
  const saves = [...String(html ?? "").matchAll(/@Check\[([^\]]*)\]/gi)].map(m => m[1].toLowerCase().split("|"));
  const mine = saves.filter(p => (stat ? p[0].replace(/^type:/, "") === stat : /^(?:type:)?(?:fortitude|reflex|will)$/.test(p[0])));
  return mine.length > 0 && mine.every(p => p.some(x => /^basic(?::true)?$/.test(x)));
}

/** 0.14.7: what this module would do with each result of a save against an item, said beforehand (api.saveReads; readSaves has the shape).
    null when its text is no save's, or this world's setting for it is off. Reads only. */
export function saveReads(item) {
  if (!item) return null;
  const isSpell = item.type === "spell",
    html = localized(item.description ?? item.system?.description?.value);
  if (isSpell ? !spellSavesOn() || !item.system?.defense?.save : !otherSavesOn() || !isSaveText(html)) return null;
  const stat = isSpell ? (item.system.defense.save.statistic ?? null) : null,
    set = resultsFor(stat, html, stat);
  if (set?.none || set?.two) return null;
  const text = set?.html ?? html;
  const out = readSaves(text, {
    basic: isBasic(item, text),
    immunity: tempImmunityOn() && [0, 1, 2, 3].some(d => !!immunityOf(item, text, d)),
    durationText: isSpell ? (item.system?.duration?.value ?? "") : "",
    sustained: isSpell && !!item.system?.duration?.sustained,
    sustainEnds: spellEndsOn(),
  });
  /* an immunity it can't put on is left to the GM as well */
  for (const d of [0, 1, 2, 3]) {
    const imm = immunityOf(item, text, d);
    if (!imm?.gm) continue;
    const was = (out.degrees[d] ??= { conds: [], damage: "none", base: null, left: "" });
    if (!was.left.includes(imm.words)) was.left = [was.left, imm.words].filter(Boolean).join("; ");
  }
  return out;
}

/** 0.14.7 (api.saveSettled): what became of one creature's save on a card, once this module has answered it: { degree, on: [the words of what
    went on], left: [the words left to the GM], undone }, or null when nothing came in `wait` milliseconds. Any GM's page: it reads the
    card, so it doesn't matter whose page wrote it. base: the caller deals the share of the body's damage itself, so `left` doesn't say it. */
export async function saveSettled(messageId, tokenId, { stat = null, wait = 4000, base = false } = {}) {
  const until = Date.now() + wait;
  for (;;) {
    const card = game.messages.get(messageId) ?? game.messages.contents.findLast(m => m.flags?.[ID]?.keptFor === messageId && Object.keys(m.flags[ID].spellSaves ?? {}).some(k => k === tokenId || k.startsWith(`${tokenId}-`))), /* deleted meanwhile: keepRows's own card */
      all = card?.flags?.[ID]?.spellSaves ?? {},
      e = (stat ? all[`${tokenId}-${stat}`] : null) ?? all[tokenId] ?? Object.entries(all).find(([k]) => k.startsWith(`${tokenId}-`))?.[1];
    if (e) {
      const left = (e.rows ?? []).filter(r => ["gm", "rest"].includes(r.state))
        .map(r => (base ? beyondBase(r.text) : r.text))
        .filter(Boolean);
      return {
        degree: e.degree ?? null,
        on: spellSaveWords((e.rows ?? []).filter(r => !["gm", "rest"].includes(r.state)), { undone: false }),
        left: [...new Set(left)],
        undone: !!e.undone,
      };
    }
    if (Date.now() >= until) return null;
    await new Promise(r => setTimeout(r, Math.min(100, Math.max(1, until - Date.now()))));
  }
}

/** The ask card a save of this module's own answers (riders.mjs), with its id, or null. */
const askOf = message => {
  const id = (message.flags?.pf2e?.context?.options ?? []).map(o => /^acm:rider:(.+)$/.exec(String(o))?.[1]).find(Boolean),
    c = id ? game.messages.get(id)?.flags?.[ID]?.riderCard : null;
  return c ? { ...c, id } : null;
};
/** Would onSpellSave read a save against this item (that is no spell)? */
export function isSaveItem(item) {
  const html = localized(item?.system?.description?.value);
  if (!isSaveText(html)) return false;
  return !readAbilities({ html, actionType: "passive", names: [item.actor?.name ?? ""].filter(Boolean) }).some(r => r.auto.some(p => p.kind === "splash"));
}
/** 0.14.7 (api.riderLeft): what the save against a hit's rider (riders.mjs) came to: { card: the asking card, hit: the attack's message id,
    source, name: who saved, degree, left: [the words left to the GM] }, or null for
    any other card. Reads only. */
export function riderLeft(message) {
  const option = (message?.flags?.pf2e?.context?.options ?? []).find(o => /^acm:rider:/.test(String(o))),
    entries = Object.entries(message?.flags?.[ID]?.spellSaves ?? {}).filter(([k, e]) => /^save(-|$)/.test(k) && !e.replaced).map(([, e]) => e),
    asked = option ? game.messages.get(option.split(":")[2])?.flags?.[ID]?.riderCard : null;
  if (!entries.length || !asked?.hit) return null; /* not a rider's save, or not (yet) one this module took */
  const left = entries.flatMap(e => (e.undone ? [] : (e.rows ?? []))).filter(r => ["gm", "rest"].includes(r.state)).map(r => r.text).filter(Boolean);
  return {
    card: option.split(":")[2],
    hit: asked.hit,
    source: docSync(asked.ability)?.name ?? "",
    name: message.token?.name ?? message.actor?.name ?? "",
    degree: entries.at(-1).degree ?? null,
    left: [...new Set(left)],
  };
}

/** 0.14.7: a condition that lasts only as long as another one (a stench's Slowed 1 "as long as it's sickened") ends with it (active GM). */
export function tiedHooks() {
  Hooks.on("deleteItem", item => {
    const actor = item?.actor ?? item?.parent;
    if (item?.type !== "condition" || !actor?.items || !isActiveGM()) return;
    if (!(actor.itemTypes?.effect ?? []).some(e => e.flags?.[ID]?.tied === item.slug)) return;
    later(async () => {
      if (actor.hasCondition?.(item.slug)) return;
      const ids = (actor.itemTypes?.effect ?? []).filter(e => e.flags?.[ID]?.tied === item.slug).map(e => e.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    }).catch(e => console.warn(`${ID} | tied`, e));
  });
}

async function keepRows(message, slot, entry) {
  try {
    if (!game.messages.has(message.id)) throw new Error("the card is gone");
    await message.update({ [`flags.${ID}.spellSaves.${slot}`]: new foundry.data.operators.ForcedReplacement(entry) });
    return message.id;
  } catch (e) {
    console.warn(`${ID} | save result`, e);
  }
  const own = await ChatMessage.implementation
    .create({
      content: "<p>A save's result, kept here because its own card couldn't be written:</p>",
      whisper: game.users.filter(u => u.isGM).map(u => u.id),
      flags: { [ID]: { handled: true, keptFor: message.id, spellSaves: { [slot]: entry } } },
    })
    .catch(e => (console.error(`${ID} | save result`, e), null));
  return own?.id ?? message.id;
}

/** A spell's cast rank for a save against it: the card's, else the spell's own (0.13.1, counteract). */
const castRank = (spell, save) =>
  spell?.type !== "spell"
    ? null
    : Number(game.messages.get(save.card)?.flags?.pf2e?.origin?.castRank) || Number(save.castRank) || Number(spell?.rank) || null;

/** 0.14.2: the highest value a creature has of a condition (any copy), 0 when it has none. */
const valueOf = (actor, slug) =>
  Math.max(0, ...(actor?.itemTypes?.condition ?? []).filter(c => c.slug === slug).map(c => Number(c.value ?? 1) || 1));

/** 0.14.2 (parts 1, 2): is the creature already affected as the text says ("already Enfeebled 3", "already stupefied by this effect")?
    own: only a copy this same source gave (its remembered source, or a timed copy of this module's for it). */
function alreadyHas(actor, al, spell) {
  const copies = (actor?.itemTypes?.condition ?? []).filter(c => c.slug === al.slug);
  if (!copies.length || valueOf(actor, al.slug) < (al.min ?? 1)) return false;
  if (!al.own) return true;
  return copies.some(c => {
    if (spell?.uuid && c.flags?.[ID]?.dc?.origin === spell.uuid) return true;
    const g = c.flags?.pf2e?.grantedBy?.id ? actor.items.get(c.flags.pf2e.grantedBy.id) : null,
      t = g?.flags?.[ID]?.timed;
    return !!t && ((spell?.uuid && t.item === spell.uuid) || (!!spell?.name && t.source === spell.name));
  });
}

/** Put one condition on: with a duration, the module's timed effect (Undo deletes it); without, the plain condition at that value. */
async function putOn(actor, token, c, { caster, casterToken, spell, save, name, hidden }) {
  if (save.attack) save = { ...save, stat: null }; /* 0.14.11: no save gave it, so none is remembered */
  /* 0.14.1: how it ends besides its time: an Escape (its DC: the one written, else the save's), a new save at the end of its turns (and
     its DC dropping after each), a walking value */
  const escape = c.escape ? { dc: c.escape.dc === "save" ? Number(save.dc) || null : Number(c.escape.dc) || null } : null;
  const row = {
    state: "on",
    name,
    cond: c.slug,
    value: c.value,
    duration: c.duration,
    hidden,
    actor: actor.uuid,
    ...(escape?.dc ? { escape } : {}),
    ...(c.walk ? { walk: c.walk } : {}),
    ...(c.how && !c.walk ? { how: c.how } : {}),
  };
  if (c.duration) {
    /* 0.14.4: a build-up with a time ("resets the duration to 1 minute and increases the stupefied value by 1"): a new timed copy at the
       raised value (the higher one counts, and at the maximum its time starts again) */
    if (c.stack) {
      const from = Math.max(
        0,
        ...copiesOf(actor, c.slug)
          .filter(
            x =>
              c.stack.any ||
              (spell.uuid && (x.giver?.flags?.[ID]?.timed?.item === spell.uuid || x.item.flags?.[ID]?.dc?.origin === spell.uuid))
          )
          .map(x => Number(x.value) || 0)
      );
      if (from) c = { ...c, value: Math.max(c.value ?? 1, Math.min(from + c.stack.by, c.stack.max ?? Infinity)) };
      row.value = c.value;
    }
    const origin = c.duration.whose === "caster" && caster && caster.uuid !== actor.uuid ? { actor: caster, token: casterToken } : null;
    const eff = await putTimed(token ?? actor, {
      slug: c.slug,
      value: c.value ?? 1,
      ...(c.while ? { label: `Effect: ${c.slug.charAt(0).toUpperCase()}${c.slug.slice(1).replace(/-/g, " ")} (while ${c.while.replace(/-/g, " ")})` } : {}),
      duration: { value: c.duration.value, unit: c.duration.unit, expiry: c.duration.expiry },
      origin,
      dc: save.dc,
      stat: save.stat,
      source: spell.name,
      counter: {
        rank: castRank(spell, save),
        spell: spell.type === "spell",
        item: spell.uuid ?? null,
        running: caster
          ? (runningOf(caster)
              .filter(x => x.uuid === spell.uuid)
              .at(-1)?.key ?? null)
          : null,
        traits: spell.system?.traits?.value ?? [],
      },
      rules: { how: c.how ?? null, dcDrop: c.dcDrop ?? 0, escape: escape?.dc ? escape : null },
    });
    if (!eff) return { ...row, state: "gm", text: `${c.slug}: could not be made`, hidden: true };
    if (c.while) {
      await eff.update({ [`flags.${ID}.tied`]: c.while });
      row.while = c.while;
    }
    const given = actor.items.find(i => i.type === "condition" && i.slug === c.slug && i.flags?.pf2e?.grantedBy?.id === eff.id);
    if (c.value && given?.value) row.value = Number(given.value); /* 0.14.3: as it arrived */
    return { ...row, effect: eff.id };
  }
  /* 0.14.3: a build-up counts from the highest copy it has; whether it has the condition already, only from a plain copy (gainPlain) */
  const had = actor.getCondition?.(c.slug) ?? null,
    before = valueOf(actor, c.slug);
  /* 0.14.1 (part 4): a result that builds up ("or its drained value increases by 1, to a maximum of drained 3"; "Further damage dealt
     by the wight increases the condition value by 1"): what it has (any source for the first kind, only this source's for the second)
     plus the number, up to the maximum */
  const top = copiesOf(actor, c.slug).sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0))[0] ?? null,
    mine = !!spell.uuid && (had?.flags?.[ID]?.dc?.origin === spell.uuid || top?.giver?.flags?.[ID]?.timed?.item === spell.uuid);
  if (c.stack && had && (c.stack.any || mine)) {
    c = { ...c, add: true, value: c.stack.by, max: c.stack.max ?? null, own: mine };
  }
  /* 0.14.0 (B2): "increases its slowed condition by 1, to a maximum of slowed 4": what it has plus the number, up to the maximum */
  if (c.add) {
    const to = Math.min(before + (Number(c.value) || 1), c.max ?? Infinity);
    if (to <= before) return { ...row, value: before, state: "already" };
    c = { ...c, value: to };
    row.value = to;
    row.add = to - before;
    /* 0.14.3: the copy it has goes up and keeps its own end (a timed one its time); a second, endless copy would outlast it */
    /* a build-up from any source on someone else's timed copy: this one lasts on its own terms, beside it */
    if (top?.kind === "timed" && c.own !== false) {
      const dcWas = top.item.flags?.[ID]?.dc ?? null;
      await top.item.update({ "system.value.value": to });
      const now = Number(actor.items.get(top.id)?.value ?? before) || before;
      if (now <= before) return { ...row, value: before, state: "already" };
      await top.giver.update({ [`flags.${ID}.timed.value`]: now });
      return { ...row, value: now, add: now - before, raised: top.id, from: before, giver: top.giver.id, dcWas, dcCard: save.card ?? null };
    }
  }
  const dcWas =
    copiesOf(actor, c.slug).find(x => x.kind === "base")?.item.flags?.[ID]?.dc ??
    null; /* 0.14.4: a raise takes the new save's DC, its Undo gives this one back */
  const got = await gainPlain(actor, c.slug, c.value ?? null),
    plain = got.id ? actor.items.get(got.id) : null;
  if (got.state === "kept") return { ...row, state: "kept" };
  if (got.state === "already") return { ...row, value: c.value ? got.to : row.value, state: "already" };
  if (c.value)
    row.value = got.to; /* 0.14.3: the value that arrived (Bravery lowers it on the way in), so the card is right and the Undo finds it */
  if (row.add) row.add = Math.max(0, got.to - before);
  if (got.state === "raised") {
    /* 0.14.2 (part 4): a raised condition that fades keeps (or starts) its fade record; the Undo puts the old one back */
    const fadeWas = plain.flags?.[ID]?.fade ?? null;
    /* review 16: never on a copy an effect grants (the effect keeps it; a fade would fight it) */
    if (c.fade)
      await plain
        .update({
          [`flags.${ID}.fade`]: fadeRecord({
            source: spell?.name ?? "",
            value: got.to,
            other: fadeWas ? (fadeWas.O ?? 0) : c.stack ? 0 : got.from /* review 3 */,
            every: c.fade.every,
            once: c.fade.once,
            now: game.time.worldTime,
          }),
        })
        .catch(e => console.warn(`${ID} | fade`, e));
    return { ...row, raised: got.id, from: got.from, dcWas, dcCard: save.card ?? null, ...(c.fade ? { fadeWas } : {}) };
  }
  const id = got.id,
    cond = plain;
  /* test build 1 of 0.13.1: a plain copy (frightened from Fear) kept no source, so counteract could only hand it to the GM; it keeps the
     spell, its cast rank and DC now (a condition the DC feature tracks already has its own record) */
  const retch = c.slug === RETCH.slug; /* 0.14.4: sickened from a save ends by Retch, whatever gave it */
  if (cond && !cond.flags?.[ID]?.dc?.dc && save.dc)
    await cond
      .update({
        [`flags.${ID}.dc`]: {
          dc: save.dc,
          stat: retch ? RETCH.stat : (save.stat ?? null),
          rank: castRank(spell, save),
          source: spell?.name ?? null,
          by: caster?.uuid ?? null,
          origin: spell?.uuid ?? null,
          card: save.card ?? null,
          how: retch ? "retch" : c.walk ? "walk" : (c.how ?? null),
          set: "spell",
          value: cond.value ?? null,
          at: Date.now(),
          ...(escape?.dc ? { escape } : {}),
          ...(c.dcDrop ? { dcDrop: c.dcDrop } : {}),
          ...(hidden ? { hidden: true } : {}) /* review W7 (0.14.1): a hidden creature's card goes to the GMs only */,
          ...(c.walk ? { walk: { ...c.walk, stat: c.walk.stat ?? save.stat ?? "fortitude" } } : {}),
        },
      })
      .catch(e => console.warn(`${ID} | source`, e));
  /* 0.14.2 (part 4): a condition that fades by itself ("This condition value decreases by 1 every 24 hours"): the fade record */
  if (cond && c.fade && !cond.flags?.pf2e?.grantedBy?.id && !cond.isLocked) {
    const now = actor.items.get(cond.id) ?? cond;
    await now
      .update({
        [`flags.${ID}.fade`]: fadeRecord({
          source: spell?.name ?? "",
          value: Number(now.value ?? c.value ?? 1),
          other: before && !c.stack ? before : 0,
          every: c.fade.every,
          once: c.fade.once,
          now: game.time.worldTime,
        }),
      })
      .catch(e => console.warn(`${ID} | fade`, e));
  }
  /* 0.14.1: the card with its Escape button, or saying what its turn-end save does (the remembered-DC feature's card) */
  if (cond && (escape?.dc || c.how || c.walk || (retch && save.dc && dcsOn())))
    await postCard("remembered", actor.items.get(cond.id) ?? cond).catch(e => console.warn(`${ID} | card`, e));
  return { ...row, made: id };
}

/** 0.14.1 (part 2): the spell effects a degree links, put on the creature that saved: an effect named for its degrees, one linked in its
    paragraph, or one whose own choice is the degree (answered). Answers { rows, granted: Set of condition slugs the effects grant }. */
async function degreeEffects(actor, token, spell, html, save, { caster, casterToken, name, hidden, message }) {
  const rows = [],
    granted = new Set();
  for (const link of effectLinks(html)) {
    let selections = null;
    const src = await fromUuid(link.uuid).catch(() => null);
    if (!src) continue;
    const pick = degreeChoiceOf(src.system?.rules ?? [], save.degree);
    /* 0.14.4: an effect named "(Failure)" whose own choice has this degree too (Synesthesia's critical failure) is this one's as well */
    if (link.degrees && !link.degrees.includes(save.degree) && !(pick && link.degrees.length)) continue;
    /* no degree in its name or paragraph: only an effect whose choice is the degree; one in a degree's paragraph may still ask it */
    if (!link.degrees && (pick === false || pick === null)) continue; /* not by degree (the prose says who gets it), or not this degree's */
    if (pick) selections = pick;
    /* 0.14.11: a yes-or-no choice that only a critical hit asks (Stone Lance: is it on the ground?) is "no" on a plain hit */
    const ask = (src.system?.rules ?? []).findIndex(r => r.key === "ChoiceSet" && Array.isArray(r.choices) && r.choices.map(c => c.value).sort().join() === "no,yes");
    if (save.attack && save.degree === 2 && ask >= 0) selections = { [ask]: "no" };
    const cast = save.card ?? message?.id ?? null;
    const { out: res, took } = await drainCount(actor, () =>
      applyEffect(actor, link.uuid, {
        caster,
        token: casterToken,
        spell,
        rank: castRank(spell, save),
        cast: `${cast}:${actor.uuid}`,
        selections,
      })
    );
    if (res.state === "on" || res.state === "renewed") {
      for (const c of actor.items.filter(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === res.effect.id))
        granted.add(c.slug);
      rows.push({
        state: "effect",
        name,
        effect: res.effect.id,
        label: res.effect.name,
        old: res.old ?? [],
        actor: actor.uuid,
        hidden,
        ...(took ? { took } : {}),
      });
    } else if (res.state === "already") {
      /* review W8 (0.14.1): the cast card's own Apply (or this module) already put it on: its grants still aren't put on again */
      for (const e of effectsFrom(actor, link.uuid, caster))
        for (const c of actor.items.filter(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === e.id)) granted.add(c.slug);
      rows.push({ state: "already", name, hidden: true });
      continue;
    } else if (res.state === "immune") rows.push({ state: "immune", name, cond: link.name, why: res.immune, hidden: true });
    else
      rows.push({
        state: "gm",
        name,
        text: `${link.name.replace(/^Spell Effect:\s*/i, "")}: ${res.state === "choice" ? "it asks a choice" : "it could not be put on"}`,
        hidden: true,
      });
  }
  return { rows, granted };
}

/** A degree's own damage (0.13.7): its inline rolls, enriched with the spell's roll data at its cast rank, rolled as one PF2e damage roll
    under the caster's name and applied to the creature that saved with its resistances. Null when the degree has none, or its damage hangs
    on something else (another save, "if"): then a GM-only row says so. */
/** 0.13.8 review 6: an area's damage is rolled once for every creature it catches (the rules), so one roll per use and formula. 0.14.3: a use
    is the card it came from (a cast, or a monster ability's own card); a creature that saves again takes a new roll, so an ability used
    twice in a few minutes, or an aura's next round, never repeats the first one. */
const ROLLS = new Map();
/** The card a save belongs to: the one the row sits on, else the newest card of that spell or ability before PF2e's own save card. */
function useCard(message, origin) {
  if (message?.flags?.pf2e?.context?.type !== "saving-throw") return message?.id ?? null;
  const all = game.messages.contents;
  for (let i = all.lastIndexOf(message) - 1, n = 0; i >= 0 && n < 150; i--, n++) {
    const f = all[i].flags?.pf2e;
    if (origin && f?.origin?.uuid === origin && (f.casting || !f.context?.type))
      return Date.now() - all[i].timestamp < 600000 ? all[i].id : null;
  }
  return null;
}
async function degreeDamage(actor, token, base, html, save, { caster, casterToken, name, hidden, message, plan: extra = null, use: known = null, times = 1 }) {
  /* 0.14.4: "As failure, but ..." deals the failure's damage as well (damagePlan) */
  const plan = extra ?? damagePlan(html, save.degree),
    words = toldAt(degreeTexts(html), save.degree);
  if (!plan || !times) return null;
  if (plan.gm) return { state: "gm", name, text: `its damage (${words})`, hidden: true };
  /* 0.13.8 review 3: the cast rank's version of the spell (a PF2e save card's origin is the base spell) */
  const rank = castRank(base, save);
  let spell = base;
  try {
    if (base.type === "spell" && rank && Number(rank) !== Number(base.rank)) spell = base.loadVariant?.({ castRank: Number(rank) }) ?? base;
  } catch {
    spell = base;
  }
  const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(plan.html.join(" "), {
    rollData: spell.getRollData?.() ?? {},
  });
  const box = document.createElement("div");
  box.innerHTML = enriched;
  const formulas = [...box.querySelectorAll("a[data-damage-roll]")].map(a => a.dataset.formula).filter(Boolean);
  if (!formulas.length) return { state: "gm", name, text: `its damage (${words})`, hidden: true };
  const DamageRoll = CONFIG.Dice.rolls.find(r => r.name === "DamageRoll");
  const formula = formulas.length === 1 ? formulas[0] : `{${formulas.map(f => f.replace(/^\{|\}$/g, "")).join(",")}}`;
  /* with no card to tell uses apart, the saves of a few minutes share the origin */
  const use = known ?? useCard(message, save.origin ?? base.uuid);
  const key = use ? `card:${use}|${formula}` : `origin:${save.origin ?? base.uuid}|${formula}`;
  const ttl = k => (k.startsWith("card:") ? 10 : 3) * 60 * 1000;
  for (const [k, v] of ROLLS) if (Date.now() - v.at > ttl(k)) ROLLS.delete(k);
  const had = ROLLS.get(key),
    kept = had && (save.reroll || save.redo || !had.by.has(actor.uuid)) ? had.roll : null;
  const whole = kept ?? (await new DamageRoll(formula, spell.getRollData?.() ?? {}).evaluate()),
    roll = times === 1 ? whole : whole.alter(times, 0); /* 0.14.8: a basic save's share */
  if (!kept) ROLLS.set(key, { roll: whole, at: Date.now(), by: new Set() });
  ROLLS.get(key).by.add(actor.uuid);
  const speaker = ChatMessage.implementation.getSpeaker({ actor: caster, token: casterToken ?? undefined });
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  /* 0.13.8 review 5: a hidden caster, or a cast card kept from players (whispered or blind), keeps its damage card the GMs' too */
  const secret = hidden || !!casterToken?.hidden || nameHidden(casterToken) || !!message?.blind || (message?.whisper?.length ?? 0) > 0;
  await ChatMessage.implementation.create({
    speaker,
    rolls: [roll],
    flavor: `<strong>${escHTML(spell.name)}</strong>: ${escHTML(name)}, ${["critical failure", "failure", "success", "critical success"][save.degree]}${kept ? " (the same roll as the others it caught)" : ""} (already applied)`,
    ...(secret ? { whisper: gms } : {}),
    flags: { [ID]: { degreeDamage: { card: save.card ?? null, actor: actor.uuid } } },
  });
  const since = Date.now();
  const rollOptions = new Set([...(spell.getRollOptions?.("item") ?? []), ...(caster?.getSelfRollOptions?.("origin") ?? []), ...(save.degree === 0 ? [CRITICAL] : [])]);
  await actor.applyDamage({ damage: roll, token: token ?? undefined, item: spell, rollOptions });
  const taken = game.messages.contents.findLast(
    m =>
      m.flags?.pf2e?.context?.type === "damage-taken" &&
      m.timestamp >= since - 50 &&
      (m.flags.pf2e.appliedDamage?.uuid ?? m.actor?.uuid) === actor.uuid
  );
  return {
    state: "damage",
    name,
    hidden,
    actor: actor.uuid,
    total: roll.total,
    formula: roll.formula,
    types: [...new Set((roll.instances ?? []).map(i => i.type).filter(Boolean))],
    taken: taken?.id ?? null,
    kept: damageKept(taken),
  };
}

/** The swap card (lowering.mjs, kind "instead") that took the item `id` off this creature, undone. */
async function unswap(actor, id) {
  const card = game.messages.contents
    .slice(-60)
    .reverse()
    .find(m => {
      const l = m.flags?.[ID]?.lowering;
      return (
        l?.kind === "instead" &&
        !l.undone &&
        l.actor === actor.uuid &&
        (l.changes ?? []).some(c => (c.changes ?? []).some(x => x.kept?._id === id))
      );
    });
  if (!card) return false;
  const { undoLowering } = await import("./lowering.mjs");
  return undoLowering(card);
}

/** Take back what rows put on (the GM's Undo, a reroll). Answers the conditions left as they are, because something changed them since. */
async function undoRows(rows) {
  const left = [];
  for (const r of rows ?? []) {
    if (r.state === "hold") {
      const a = await fromUuid(r.actor).catch(() => null);
      if (a) await dropHolds(a, r.holds ?? []).catch(e => console.warn(`${ID} | undo`, e));
      continue;
    } /* 0.13.0 */
    if (r.state === "damage") {
      /* 0.13.7: PF2e's own revert of the damage-taken card, once */
      if (r.taken && !(await takeDamageBack(await fromUuid(r.actor).catch(() => null), r.taken, r.kept)))
        left.push(`${r.name ?? "a creature"}'s hit points`);
      continue;
    }
    if (r.state === "effect") {
      /* 0.14.1 (part 2): the degree's spell effect, and an older copy it replaced */
      const a = await fromUuid(r.actor).catch(() => null);
      /* 0.14.11: gone already (a later cast replaced it, or it ran out): its older copy isn't put beside the new one */
      const there = !!a?.items.has(r.effect);
      if (there) await a.deleteEmbeddedDocuments("Item", [r.effect]).catch(e => console.warn(`${ID} | undo`, e));
      if (there && r.old?.length) await restoreCopies(a, r.old).catch(e => console.warn(`${ID} | undo`, e));
      if (a && r.took) await giveBack(a, r.took);
      continue;
    }
    if (r.state === "immunity") {
      /* 0.14.0 (C4): the immunity effect this save put on */
      const a = await fromUuid(r.actor).catch(() => null);
      if (a?.items.has(r.effect)) await a.deleteEmbeddedDocuments("Item", [r.effect]).catch(e => console.warn(`${ID} | undo`, e));
      continue;
    }
    if (r.state !== "on") continue;
    const actor = await fromUuid(r.actor).catch(() => null);
    if (!actor) continue;
    /* review 6 (0.14.2): a creature's own rule swapped what this put on (No Retreat: slowed instead of fleeing): that swap is taken back
       first (it puts the original back without swapping again), then the original comes off below */
    const mine = r.effect ?? r.made;
    if (mine && !actor.items.has(mine)) await unswap(actor, mine).catch(e => console.warn(`${ID} | undo`, e));
    const was = left.length;
    if (r.effect && actor.items.has(r.effect))
      await actor.deleteEmbeddedDocuments("Item", [r.effect]).catch(e => console.warn(`${ID} | undo`, e));
    /* review 7: only while the condition is still as this put it (another source may have raised it since) */ else if (
      r.made &&
      actor.items.has(r.made) &&
      (r.value == null || Number(actor.items.get(r.made).value ?? 0) === r.value)
    )
      await actor.deleteEmbeddedDocuments("Item", [r.made], { [ID]: { taken: true } }).catch(e => console.warn(`${ID} | undo`, e));
    else if (
      !r.effect &&
      ((r.made && actor.items.has(r.made)) ||
        (r.raised && actor.items.has(r.raised) && Number(actor.items.get(r.raised).value ?? 0) !== r.value))
    )
      left.push(r.cond.replace(/-/g, " ")); /* 0.14.4: said, no longer passed over in silence */
    else if (r.raised && actor.items.has(r.raised)) {
      if (r.giver) {
        await actor.items
          .get(r.raised)
          .update({ "system.value.value": r.from })
          .catch(e => console.warn(`${ID} | undo`, e));
        await actor.items
          .get(r.giver)
          ?.update({ [`flags.${ID}.timed.value`]: r.from })
          .catch(e => console.warn(`${ID} | undo`, e));
      } else await game.pf2e.ConditionManager.updateConditionValue(r.raised, actor, r.from).catch(e => console.warn(`${ID} | undo`, e));
      /* 0.14.4: the DC it had before this save raised it (Retch), unless the GM set one since */
      const dc = actor.items.get(r.raised)?.flags?.[ID]?.dc;
      if ("dcWas" in r && dc && dc.card === r.dcCard && dc.set !== "gm")
        await actor.items
          .get(r.raised)
          .update({
            [`flags.${ID}.dc`]: r.dcWas
              ? new foundry.data.operators.ForcedReplacement(r.dcWas)
              : new foundry.data.operators.ForcedDeletion(),
          })
          .catch(e => console.warn(`${ID} | undo`, e));
      /* 0.14.2 (part 4): the fade record it had before */
      if ("fadeWas" in r && actor.items.has(r.raised))
        await actor.items
          .get(r.raised)
          .update({ [`flags.${ID}.fade`]: r.fadeWas ? r.fadeWas : new foundry.data.operators.ForcedDeletion() })
          .catch(e => console.warn(`${ID} | undo`, e));
    }
    /* 0.14.4 (live): what drained took comes back with it, unless the condition has changed since and stays */
    if (r.took && left.length === was) await giveBack(actor, r.took).catch(e => console.warn(`${ID} | undo`, e));
  }
  return left;
}

export async function undoSpellSaves(message, slot) {
  if (!/^[\w-]+$/.test(String(slot ?? ""))) return false;
  return undoOnce(message, `spellSaves.${slot}`, async s => {
    /* code review CM-2 (0.13.5): the one Undo */
    /* review 7: a later reroll must not take these back a second time */
    for (const a of new Set((s.rows ?? []).map(r => r.actor).filter(Boolean))) {
      const actor = await fromUuid(a).catch(() => null),
        l = actor?.flags?.[ID]?.lastSpellSave;
      if (l && l.card === message.id && l.slot === slot)
        await actor.update({ [`flags.${ID}.lastSpellSave.replaced`]: true }).catch(() => {});
    }
    const left = await undoRows(s.rows);
    if (left.length) tellAsker(`${[...new Set(left)].join(", ")}: changed since this save, so not put back: set it by hand.`);
  });
}
undoFor("spellSaves", (message, data) => undoSpellSaves(message, data?.slot));

export function renderSpellSaves(message, html) {
  const all = message?.flags?.[ID]?.spellSaves;
  if (!all || !html?.querySelector) return;
  html.querySelector(".acm-spellsaves")?.remove();
  if (!game.user.isGM && message.isContentVisible === false) return;
  const box = document.createElement("div");
  box.className = "acm-spellsaves";
  box.style.cssText = CARD_LINE;
  for (const [slot, s] of Object.entries(all)) {
    if (s.replaced) continue;
    const rows = (s.rows ?? []).filter(r => game.user.isGM || !r.hidden);
    const words = spellSaveWords(rows, {
      undone: s.undone,
      gm: game.user.isGM,
      head: game.user.isGM ? (s.head ?? null) : !s.hidden ? (s.headPlayers ?? null) : null,
    });
    if (!words.length) continue;
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = words.join(" ");
    box.append(p);
    if (
      game.user.isGM &&
      !s.undone &&
      (s.rows ?? []).some(r => r.state === "on" || r.state === "immunity" || r.state === "effect" || (r.state === "damage" && r.taken))
    ) {
      box.append(
        button("Undo", () => askUndo(message, "spellSaves", { slot }), {
          style: "margin:2px 0 4px;",
          what: "undo",
          data: { acmUndoSpellsave: slot },
        })
      );
    }
  }
  if (!box.children.length) return;
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}

/* ---------- 0.13.9 (game review item 3): the save behind a damage line ---------- */
/** The Toolbelt save row behind a damage-taken card: the spell's cast card (same origin, before it) with a row for the damaged token. */
const BEHIND = new Map(); /* review 0.13.9, 7: worked out once per card (the chat log draws every card when it loads) */
export function saveBehind(message) {
  if (message?.id && BEHIND.has(message.id)) return BEHIND.get(message.id);
  const found = findSaveBehind(message);
  if (message?.id) BEHIND.set(message.id, found);
  return found;
}
function findSaveBehind(message) {
  const pf2e = message?.flags?.pf2e;
  if (pf2e?.context?.type !== "damage-taken") return null;
  const origin = pf2e.origin?.uuid;
  if (!origin) return null;
  const tokenId = message.speaker?.token ?? null,
    actorUuid = pf2e.appliedDamage?.uuid ?? null;
  const all = game.messages.contents;
  const at = all.lastIndexOf(message);
  const from = at >= 0 ? at - 1 : all.length - 1;
  for (let i = from; i >= 0 && i > from - 300; i--) {
    const m = all[i];
    /* review 0.13.9, 8: the cast this blow came from is minutes old at most (a later persistent tick or another cast isn't it) */
    if (message.timestamp - m.timestamp > 120000) return null;
    if (m.flags?.pf2e?.origin?.uuid !== origin) continue;
    const variants = m.flags?.["pf2e-toolbelt"]?.targetHelper?.saveVariants;
    if (!variants) continue;
    for (const v of Object.values(variants)) {
      for (const [tok, row] of Object.entries(v?.saves ?? {})) {
        let hit = tokenId && tok === tokenId;
        if (!hit && actorUuid) {
          const t = m.scene?.tokens?.get?.(tok) ?? canvas?.scene?.tokens?.get?.(tok);
          hit = !!t && t.actor?.uuid === actorUuid;
        }
        if (hit) return { save: toolbeltSave(v, row), token: tok, card: m };
      }
    }
    return null; /* the nearest cast of that spell has no row for this creature */
  }
  return null;
}
/** A damage-taken card from a save spell gets one line: the save and what it did ("Reflex 33 vs DC 26: success, half damage."). */
export function renderAreaSave(message, html) {
  if (!spellSavesOn() || !html?.querySelector) return;
  html.querySelector(".acm-areasave")?.remove();
  let found = null;
  try {
    found = saveBehind(message);
  } catch (e) {
    console.warn(`${ID} | save behind`, e);
  }
  if (!found?.save) return;
  const gm = game.user.isGM;
  if (!gm && message.isContentVisible === false) return;
  const tok = found.card.scene?.tokens?.get?.(found.token) ?? canvas?.scene?.tokens?.get?.(found.token) ?? null;
  if (!gm && (tok?.hidden || nameHidden(tok))) return; /* a creature players can't see or can't name */
  if (!gm && found.save.private) return; /* review 0.13.9, 9: a private save stays the GM's */
  if (!gm && !tok?.actor?.hasPlayerOwner && !showResults()) return; /* PF2e's rule on showing an NPC's check results to players */
  const save = gm
    ? found.save
    : { ...found.save, value: found.save.private ? null : found.save.value, dc: showDCs() ? found.save.dc : null };
  const line = areaSaveLine(save);
  if (!line) return;
  const p = document.createElement("p");
  p.className = "acm-areasave";
  p.style.margin = "4px 0 0";
  p.textContent = line;
  const content = html.querySelector(".message-content");
  if (content) content.append(p);
  else html.append(p);
}
