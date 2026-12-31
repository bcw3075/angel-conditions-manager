/* Unit tests for the pure logic: node tools/test/unit.mjs */
import {
  forgedKeys,
  PLAYER_KEYS,
  ACTOR_KEYS,
  forgedActorKeys,
  guardedPart,
  canonical,
  judge,
  sha256,
  fingerprint,
  OLD_REQUEST_KEYS,
} from "../../scripts/guardlogic.mjs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { OUTSIDE, outsideWords } from "../../scripts/outsidelogic.mjs";
import { freeSpot, besideSpot, covers } from "../../scripts/uilogic.mjs";
import * as SD from "../../scripts/spelldamagelogic.mjs";
import * as COMMON from "../../scripts/commonlogic.mjs";
import { degreeTexts, durationOf, spellDuration, readResult, readResults, spellSaveWords } from "../../scripts/spellsavelogic.mjs";
import { ONE_STRIKE, strikeStep, weaponOf, oneStrikeAction, oneStrikeWords } from "../../scripts/onestrikelogic.mjs";
import { HIT_BOONS, BOON_WINDOW, boonOfOrigin, boonStep, boonInTime, boonWords } from "../../scripts/hitboonlogic.mjs";
import { understands } from "../../scripts/logic.mjs";
import { restorationOptions, restoredToday, reliefWords, reliefOptions, RELIEF } from "../../scripts/relieflogic.mjs";
import {
  ENDS_ON_HOSTILE,
  hostileEnds,
  SMITE_EFFECT,
  nextTurnRound,
  onHostile,
  onEnemyTurnEnd,
  hostileToSmiter,
  smiteWords,
} from "../../scripts/smitelogic.mjs";
import { optionValues, bhUnderstands, wronglyLeftOut, bhRange, songSide, gapWords } from "../../scripts/bardgaplogic.mjs";
import {
  isCastCard,
  spellEffectLinks,
  effectWords,
  buffShape,
  heldItemTarget,
  ownedItemChoices,
  noTargetFallback,
  areaIncludesCaster,
  feetBetween,
  spaceOf,
  cardWords,
  onlyForOthers,
  undeadDiffers,
  harmingParts,
} from "../../scripts/logic.mjs";
import { targetFlat, actionFlats, flatKind, damageFromAttackOrSpell, flatWords, otherPreciseSense } from "../../scripts/flatlogic.mjs";
import {
  afterKind,
  shieldBlocked,
  medicineDuration,
  demoralizeFrightened,
  treatBonus,
  frightenedImmunity,
  degreeOf,
  durationWords,
  afterWords,
  SPELL_COOLDOWN,
  FX,
} from "../../scripts/afterlogic.mjs";
import {
  SAVE_CONDITIONS,
  NEVER_REDUCE,
  plainText,
  conditionsNamed,
  inflicted,
  newSaveRule,
  saveFacts,
  retchDrop,
  newSaveResult,
  pickSave,
  keepSaves,
  dcWords,
  dcCardWords,
  resultWords,
  conditionName,
} from "../../scripts/dclogic.mjs";
import {
  listed,
  UNITS,
  NOT_TIMED,
  counted,
  cleanDuration,
  timeLeft,
  endsWords,
  durationText,
  timedName,
  timedEffectData,
  isTimer,
  sortTimers,
  rowWords,
} from "../../scripts/timerlogic.mjs";
import {
  damageWords,
  parseDuration,
  secondsOf,
  stageConditions,
  stageDamage,
  parseAffliction,
  isAfflictionItem,
  initialStage,
  exposeAgain,
  stageAfterSave,
  stageWords,
  afflictWords,
  nextDue,
} from "../../scripts/afflictlogic.mjs";
import {
  WORKBENCH_PARTS,
  offValue,
  isOn,
  frightenedDrop,
  stunPlan,
  stunFlag,
  stunReduced,
  stunWords,
  isPersistentDamage,
  isPersistentHealing,
} from "../../scripts/turnlogic.mjs";
import * as D from "../../scripts/dyinglogic.mjs";
import * as M from "../../scripts/maneuverlogic.mjs";
import * as T from "../../scripts/triggerlogic.mjs";
import * as SRC from "../../scripts/sourcelogic.mjs";
import * as LOW from "../../scripts/lowerlogic.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { inTheDamage } from "../../scripts/riderlogic.mjs";
import { powerOf } from "../../scripts/dclogic.mjs";
import { auraWords } from "../../scripts/auralogic.mjs";

let n = 0;
const t = (name, f) => {
  f();
  n++;
};

/* 0.14.10 (rd-20): a power PF2e rolls into the Strike's damage is no line for the GM; one with a switch, or with more than damage, is */
{
  const more = (predicate, o = {}) => ({ key: "DamageDice", damageType: "mental", diceNumber: 1, dieSize: "d6", selector: "strike-damage", ...(predicate ? { predicate } : {}), ...o }),
    frightened = "<p>The scarecrow's strikes deal an additional 1d6 mental damage to @UUID[Compendium.pf2e.conditionitems.Item.Frightened] creatures.</p>";
  assert.equal(inTheDamage(frightened, [{ key: "RollOption", option: "target:condition:frightened" }, more(["target:condition:frightened"])]), true);
  assert.equal(inTheDamage(frightened.replace("Item.Frightened]", "Item.TBSHQspnbcqxsmjL]{Frightened}"), [more(["target:condition:frightened"], { selector: ["strike-damage"] })]), true, "as a world holds it: the id, the name behind it");
  assert.equal(inTheDamage(frightened, []), false, "no rule of PF2e's: the GM adds it");
  assert.equal(inTheDamage(frightened, [more(["clawing-fear"])]), false, "a switch somebody ticks");
  assert.equal(inTheDamage(frightened, [more(null)]), false, "the text names a condition the rule doesn't look at");
  assert.equal(inTheDamage(frightened, [more(["target:condition:frightened"], { selector: "strike-attack-roll" })]), false, "not in the damage");
  assert.equal(inTheDamage("<p>On a critical hit, the barbs deal @Damage[3d6[bleed]].</p>", [more([{ or: ["item:slug:barb", "item:slug:hurled-barb"] }], { critical: true })]), true);
  assert.equal(inTheDamage("<p>It takes @Damage[1d4[persistent,acid]] damage and takes a -5-foot status penalty to its Speeds while the damage persists.</p>", [more(null)]), false, "a penalty too");
  assert.equal(inTheDamage("<p>The target takes 2d10 void damage and must succeed at a @Check[fortitude|dc:37] save.</p>", [more(null)]), false, "a save too");
}
/* 0.14.10 (au-34): a power named after its creature is said once */
assert.deepEqual(
  [powerOf("Scarecrow", "Scarecrow's Leer"), powerOf("Sandpoint Devil", "Devil’s Howl"), powerOf("Skunk", "Stench"), powerOf("Old Tom", "Scarecrow's Leer"), powerOf("Imp", "Simp's Gaze"), powerOf(null, "Scarecrow's Leer")],
  ["Scarecrow's Leer", "Sandpoint Devil's Howl", "Skunk's Stench", "Old Tom's Scarecrow's Leer", "Imp's Simp's Gaze", "Scarecrow's Leer"]
);
assert.equal(auraWords({ name: "Ezren", by: "Scarecrow", source: "Scarecrow's Leer", stat: "will", moment: "enter" }), "Ezren enters Scarecrow's Leer: a Will save.");

/* 0.9.0 review: every script must at least parse (the unit tests import only the pure logic; a quote slip in main.mjs once broke the whole module) */
import { execFileSync } from "node:child_process";
t("every script parses", () => {
  for (const f of readdirSync(new URL("../../scripts/", import.meta.url)))
    if (f.endsWith(".mjs")) execFileSync(process.execPath, ["--check", new URL(`../../scripts/${f}`, import.meta.url).pathname]);
});

const shieldText =
  "<p>... @UUID[Compendium.pf2e.spell-effects.Item.Jemq5UknGdMO7b73]{Spell Effect: Shield} ... @UUID[Compendium.pf2e.spell-effects.Item.QF6RDlCoTvkVHRo4]{Effect: Shield Immunity} @UUID[Compendium.pf2e.spell-effects.Item.Jemq5UknGdMO7b73]{Spell Effect: Shield}</p>";
t("links: only Spell Effect labels, once each", () => {
  assert.deepEqual(spellEffectLinks(shieldText), [
    { uuid: "Compendium.pf2e.spell-effects.Item.Jemq5UknGdMO7b73", name: "Spell Effect: Shield" },
  ]);
  assert.deepEqual(spellEffectLinks(""), []);
  assert.equal(spellEffectLinks("@UUID[Compendium.pf2e.conditionitems.Item.x]{Frightened}").length, 0);
});
t("a cast card, not a spell shown in chat", () => {
  const card = ro => ({ flags: { pf2e: { origin: { type: "spell", rollOptions: ro }, casting: { id: "e" } } } });
  assert.equal(isCastCard(card(["origin:item:shield", "origin:action:slug:cast-a-spell"])), true);
  assert.equal(isCastCard(card(["origin:item:shield"])), false);
  assert.equal(
    isCastCard({ flags: { pf2e: { origin: { type: "consumable", rollOptions: ["origin:action:slug:cast-a-spell"] }, casting: {} } } }),
    false
  );
  assert.equal(isCastCard({ flags: {} }), false);
  assert.equal(isCastCard(null), false);
});
t("effect words", () => {
  assert.equal(effectWords("Spell Effect: Courageous Anthem"), "Courageous Anthem");
  assert.equal(effectWords(""), "the effect");
});

const one = [{ uuid: "U", name: "Spell Effect: X" }];
t("shape: not a buff", () => {
  assert.equal(buffShape({ damage: 1, links: one }), null);
  assert.equal(buffShape({ damage: 0, save: "will", links: one }), null);
  assert.equal(buffShape({ damage: 0, attack: true, links: one }), null);
  assert.equal(buffShape({ damage: 0, links: [] }), null);
  assert.equal(buffShape({ damage: 0, links: [...one, { uuid: "V", name: "Spell Effect: Y" }] }), null);
});
t("shape: modes", () => {
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "", area: null }), { effect: one[0], mode: "self" });
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "1 creature", area: null }), { effect: one[0], mode: "target" });
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "", area: { type: "emanation", value: 60 } }), {
    effect: one[0],
    mode: "area",
    radius: 60,
  });
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "you and allies in the area", area: { type: "emanation", value: 15 } }), {
    effect: one[0],
    mode: "area",
    radius: 15,
  });
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "", area: { type: "burst", value: 10 } }), {
    effect: one[0],
    mode: "target",
  });
});
t("no target picked", () => {
  assert.equal(noTargetFallback("1 creature"), "caster");
  assert.equal(noTargetFallback("1 willing creature"), "caster");
  assert.equal(noTargetFallback("1 ally"), "gm");
  assert.equal(noTargetFallback("you or 1 ally"), "caster");
  assert.equal(noTargetFallback("another creature"), "gm");
  assert.equal(noTargetFallback("1 creature other than you"), "gm");
  assert.equal(noTargetFallback("1 willing creature other than you"), "gm");
});
t("a held weapon or staff is the caster's (0.12.1, Weapon Surge)", () => {
  for (const line of [
    "1 weapon you're wielding",
    "1 weapon you\u2019re wielding",
    "one club or staff you're wielding",
    "1 club or staff you hold",
    "1 metal weapon you are wielding",
    "you or one weapon you're wielding",
  ]) {
    assert.equal(heldItemTarget(line), true, line);
    assert.equal(buffShape({ damage: 0, links: one, targetText: line }).mode, "self", line);
  }
  for (const line of [
    "1 creature",
    "1 weapon that is unattended or wielded by a willing creature",
    "1 weapon that is either unattended or wielded by you or a willing ally",
    "1 weapon without an unholy rune that is unattended or wielded by you or a willing ally",
    "1 metal weapon that is unattended or is wielded by you or a willing ally",
    "1 willing creature",
    "1 metal weapon",
    "1 weapon or tool",
    "1 ally",
  ]) {
    assert.equal(heldItemTarget(line), false, line);
    assert.equal(buffShape({ damage: 0, links: one, targetText: line }).mode, "target", line);
  }
});
t("a choice of the caster's own items (Weapon Surge's equipped weapon)", () => {
  const test = (p, o) => p.every(x => o.includes(x));
  const ch = { ownedItems: true, types: ["weapon"], predicate: ["item:equipped"] };
  const guisarme = { id: "G", type: "weapon", category: "martial", options: ["item:equipped"] };
  const dagger = { id: "D", type: "weapon", category: "simple", options: [] };
  const fist = { id: "F", type: "weapon", category: "unarmed", options: ["item:equipped"] };
  const armor = { id: "A", type: "armor", options: ["item:equipped"] };
  assert.deepEqual(ownedItemChoices(ch, [guisarme, dagger, fist, armor], [], test), ["G"]);
  assert.deepEqual(ownedItemChoices(ch, [guisarme, { ...dagger, options: ["item:equipped"] }], [], test), ["G", "D"]);
  assert.deepEqual(ownedItemChoices(ch, [dagger], [], test), []);
  const wraps = { id: "W", type: "weapon", category: "unarmed", otherTags: ["handwraps-of-mighty-blows"], options: ["item:equipped"] };
  assert.deepEqual(ownedItemChoices({ ...ch, includeHandwraps: true }, [wraps], [], test), ["unarmed"]);
  assert.equal(ownedItemChoices({ ...ch, predicate: ["item:id:{item|flags.x}"] }, [guisarme], [], test), null);
  assert.equal(ownedItemChoices([{ value: "x" }], [guisarme], [], test), null);
  assert.equal(ownedItemChoices({ ownedItems: true, types: [] }, [guisarme], [], test), null);
  assert.equal(ownedItemChoices({ ownedItems: true }, [guisarme], [], test), null);
  assert.deepEqual(ownedItemChoices({ ...ch, includeHandwraps: true }, [wraps, guisarme], [], test), ["G", "unarmed"]);
  assert.deepEqual(ownedItemChoices({ ...ch, includeHandwraps: true }, [{ ...wraps, options: [] }], [], test), []);
  assert.deepEqual(ownedItemChoices({ ownedItems: true, types: ["weapon"] }, [guisarme, dagger], ["self:x"], test), [
    "G",
    "D",
  ]); /* no predicate: every weapon */
});
t("spell save results (0.12.1, Stupefy)", () => {
  const C = l => `@UUID[Compendium.pf2e.conditionitems.Item.x]{${l}}`;
  const P = (d, t) => `<p><strong>${d}</strong> ${t}</p>\n`;
  const stupefy = `<p>You dull the target&#39;s mind.</p><hr />${P("Critical Success", "The target is unaffected.")}${P("Success", `The target is ${C("Stupefied 1")} until the start of your next turn.`)}${P("Failure", `The target is ${C("Stupefied 2")} for 1 minute.`)}${P("Critical Failure", `The target is ${C("Stupefied 3")} for 1 minute.`)}`;
  const r = readResults(stupefy, { durationText: "varies" });
  assert.equal(r[3].unaffected, true);
  assert.deepEqual(r[3].conds, []);
  assert.deepEqual(r[2].conds, [
    { slug: "stupefied", value: 1, duration: { value: 1, unit: "rounds", expiry: "turn-start", whose: "caster" } },
  ]);
  assert.deepEqual(r[1].conds, [
    { slug: "stupefied", value: 2, duration: { value: 1, unit: "minutes", expiry: "turn-start", whose: "caster" } },
  ]);
  assert.equal(r[0].conds[0].value, 3);
  assert.equal(r[0].gm, false);
  assert.equal(r[0].rest, false);
  /* each condition its own duration; frightened none (its own rule); prone none */
  const fear = readResult("The target is Frightened 3 and Fleeing for 1 round.");
  assert.deepEqual(
    fear.conds.map(c => [c.slug, c.value, c.duration?.value ?? null]),
    [
      ["frightened", 3, null],
      ["fleeing", null, 1],
    ]
  );
  const fw = readResult("The creature is blinded for 1 round, dazzled for 1 minute, and deafened for 1 minute.");
  assert.deepEqual(
    fw.conds.map(c => [c.slug, c.duration.unit]),
    [
      ["blinded", "rounds"],
      ["dazzled", "minutes"],
      ["deafened", "minutes"],
    ]
  );
  assert.equal(readResult("The target falls and lands prone.", { spellDur: { value: 1, unit: "minutes" } }).conds[0].duration, null);
  /* no phrase: the spell's own duration (Befuddle) */
  assert.equal(
    readResult("The target is clumsy 1 and stupefied 1.", { spellDur: { value: 1, unit: "rounds", expiry: "turn-start", whose: "caster" } })
      .conds[1].duration.unit,
    "rounds"
  );
  /* the creature's own turn */
  assert.equal(readResult("The target is dazzled until the end of its next turn.").conds[0].duration.whose, "self");
  /* left to the GM: a condition with an extra way out, a value-less valued condition, an increase */
  assert.equal(
    readResult(
      "The target takes full damage and is Immobilized by the iron maiden for 1 round or until it uses an Interact action to extricate itself, whichever comes first."
    ).gm,
    true
  );
  assert.equal(readResult("The target is clumsy for 1 round.").gm, true);
  assert.equal(
    readResult("The creature's frightened condition increases by 1 (to a maximum of Frightened 4) and it takes double damage.").gm,
    true
  );
  /* damage and unaffected are fine; other words are "rest" */
  assert.equal(readResult("The target takes half damage.").rest, false);
  assert.equal(readResult("The target takes full damage and is Sickened 1. It can't drink potions.").rest, true);
  /* "As failure, but" */
  const steal = `${P("Success", `The target is ${C("Enfeebled 1")} for 1 round.`)}${P("Failure", `The target is ${C("Enfeebled 1")} for 1 minute.`)}${P("Critical Failure", `As failure, but the target is ${C("Enfeebled 2")}.`)}`;
  const st = readResults(steal);
  assert.deepEqual([st[0].conds[0].value, st[0].conds[0].duration.unit], [2, "minutes"]);
  /* a body sentence: "On a failure, the target also is Clumsy 2 for 1 round." (Tempest Surge, basic save): failure and critical failure */
  const tempest = `<p>The storm deals 1d12 damage with a basic Reflex save. On a failure, the target also is ${C("Clumsy 2")} for 1 round.</p><hr />${P("Heightened (+1)", "The damage increases by 1d12.")}`;
  assert.equal(degreeTexts(tempest)[1], "the target also is Clumsy 2 for 1 round.");
  const tr = readResults(tempest);
  assert.equal(tr[1].conds[0].value, 2);
  assert.equal(tr[0].conds[0].value, 2);
  assert.equal(tr[2], undefined);
  assert.equal(
    readResults(`<p>If the creature critically fails the save, it is also ${C("Enfeebled 1")} until the start of your next turn.</p>`)[0]
      .conds[0].slug,
    "enfeebled"
  );
  /* review 3 to 5: a fail sentence with a limit, "or", brackets, no duration to take, a duration change */
  assert.equal(degreeTexts(`<p>If the target fails to Escape by the end of its turn, it is ${C("Restrained")}.</p>`)[1], undefined);
  assert.equal(readResult("The target is blinded or deafened for 1 round.").gm, true);
  assert.equal(readResult("The target is grabbed for 1 round (restrained on a critical failure).").gm, true);
  assert.equal(readResult("The target is fascinated.").gm, true);
  assert.equal(readResult("The target is unconscious for 1 minute.").gm, true);
  const base = readResult("The target is slowed 1 for 1 minute.");
  assert.equal(readResult("As failure, but the duration is 1 hour.", { base }).gm, true);
  assert.equal(readResult("The effect is the same as failure, and the target is also stunned 1.", { base }).conds.length, 2);
  assert.deepEqual(durationOf("for 10 minutes"), { value: 10, unit: "minutes", expiry: "turn-start", whose: "caster" });
  assert.deepEqual(durationOf("for an unlimited duration"), { unit: "unlimited" });
  assert.equal(durationOf("for the spell's duration").spell, true);
  /* 0.14.7: fatigued ends by a night's rest: put on with no timer; stupefied with no time, and doomed (it can kill), stay the GM's */
  const plain = t => [readResult(t).gm, readResult(t).conds.map(c => [c.slug, c.value, c.duration?.value ?? null])];
  assert.deepEqual(plain("The target is Enfeebled 1 for 24 hours and Fatigued."), [false, [["enfeebled", 1, 24], ["fatigued", null, null]]]);
  assert.equal(plain("It becomes Drained 1 and Doomed 1.")[0], true);
  assert.equal(plain("It becomes Stupefied 1.")[0], true);
  assert.deepEqual(durationOf("for 1d4 rounds"), { value: null, dice: "1d4", unit: "rounds", expiry: "turn-start", whose: "caster" });
  assert.equal(spellDuration("1 minute").unit, "minutes");
  assert.equal(spellDuration("varies"), null);
  assert.equal(spellDuration("1 minute", true), null);
  assert.deepEqual(
    spellSaveWords(
      [{ state: "on", name: "Ogre", cond: "stupefied", value: 1, duration: { value: 1, unit: "rounds", expiry: "turn-start" } }],
      { gm: false }
    ),
    ["Ogre: Stupefied 1 for 1 round."]
  );
  /* only persistent damage: nothing is lost yet, so it isn't "takes 0" */
  assert.deepEqual(spellSaveWords([{ state: "damage", name: "Ogre", total: 0, types: ["fire"], formula: "1d4 persistent fire" }]), ["Ogre starts taking 1d4 persistent fire damage."]);
  assert.deepEqual(spellSaveWords([{ state: "gm", name: "Ogre", text: "x" }], { gm: false }), []);
  assert.equal(spellSaveWords([{ state: "gm", name: "Ogre", text: "x" }])[0], "Ogre: left to you (x).");
});
t("one-Strike buffs (0.12.1, Weapon Surge)", () => {
  const o = ["action:strike", "item:id:G1", "item:slug:guisarme"];
  assert.equal(ONE_STRIKE["spell-effect-weapon-surge"], "spellEffectWeaponSurge");
  assert.equal(strikeStep({ type: "attack-roll", outcome: "success", options: o }), "hit");
  assert.equal(strikeStep({ type: "attack-roll", outcome: "criticalSuccess", options: o }), "hit");
  assert.equal(strikeStep({ type: "attack-roll", outcome: "failure", options: o }), "miss");
  assert.equal(strikeStep({ type: "attack-roll", outcome: "criticalFailure", options: o }), "miss");
  assert.equal(strikeStep({ type: "damage-roll", outcome: "success", options: o }), "damage");
  assert.equal(strikeStep({ type: "attack-roll", outcome: "success", options: ["item:id:G1"] }), null); /* a spell attack, no Strike */
  assert.equal(strikeStep({ type: "skill-check", outcome: "success", options: o }), null);
  assert.equal(strikeStep({ type: "attack-roll", options: o }), null);
  assert.equal(strikeStep(null), null);
  assert.equal(weaponOf({ options: o }), "G1");
  assert.equal(weaponOf({ options: [] }), null);
  assert.equal(oneStrikeAction("damage"), "end");
  assert.equal(oneStrikeAction("miss"), "end");
  assert.equal(oneStrikeAction("hit"), "keep");
  assert.equal(oneStrikeAction("hit", { reroll: true, last: { removed: true } }), "back");
  assert.equal(oneStrikeAction("hit", { reroll: true, last: { removed: false } }), "keep");
  assert.equal(oneStrikeAction("hit", { reroll: false, last: { removed: true } }), "keep");
  assert.equal(oneStrikeAction("miss", { reroll: true, last: { removed: false } }), "end");
  assert.equal(oneStrikeAction(null), null);
  assert.deepEqual(oneStrikeWords([{ state: "ended", name: "Cleric", effect: "Spell Effect: Weapon Surge (+1 Striking Guisarme)" }]), [
    "Weapon Surge ends on Cleric: the Strike is done.",
  ]);
  assert.deepEqual(oneStrikeWords([{ state: "back", name: "Cleric", effect: "Spell Effect: Weapon Surge" }], { undone: true }), [
    "Weapon Surge is back on Cleric for the rerolled hit.",
    "(Undone by the GM.)",
  ]);
  assert.deepEqual(oneStrikeWords([]), []);
});
t("hit boons: Rallying Charge and Revitalizing Finisher (0.13.10)", () => {
  const o = slug => ({ type: "feat", rollOptions: ["origin:item:type:feat", `origin:item:slug:${slug}`] });
  assert.equal(boonOfOrigin(o("rallying-charge-marshal")), "rallying-charge-marshal");
  assert.equal(boonOfOrigin(o("revitalizing-finisher")), "revitalizing-finisher");
  assert.equal(boonOfOrigin({ ...o("revitalizing-finisher"), type: "action" }), "revitalizing-finisher");
  assert.equal(boonOfOrigin(o("power-attack")), null);
  assert.equal(boonOfOrigin({ ...o("rallying-charge-marshal"), type: "spell" }), null);
  assert.equal(boonOfOrigin(null), null);
  for (const d of Object.values(HIT_BOONS)) assert.match(d.effect, /^Compendium\.pf2e\.feat-effects\.Item\.\w{16}$/);
  const rc = { slug: "rallying-charge-marshal", card: "f", at: 0, stage: "wait" };
  /* needs damage: a hit waits, the damage on the same target gives */
  let r = boonStep(rc, { kind: "attack", outcome: "success", card: "a", target: "T" });
  assert.equal(r.give, null);
  assert.equal(r.next.stage, "hit");
  assert.equal(r.next.target, "T");
  const hit = r.next;
  assert.equal(boonStep(hit, { kind: "damage", dealt: 0, target: "T" }).give, null); /* brought to nothing */
  assert.equal(boonStep(hit, { kind: "damage", dealt: 1, target: "U" }).give, null); /* someone else */
  r = boonStep(hit, { kind: "damage", dealt: 1, target: "T" });
  assert.equal(r.give, "hit");
  assert.equal(r.next.stage, "done");
  /* a second Strike while the damage waits keeps waiting; a miss gives nothing */
  r = boonStep(hit, { kind: "attack", outcome: "failure", card: "b" });
  assert.equal(r.next.stage, "hit");
  assert.equal(r.next.later, true);
  /* review 3: a reroll after a later Strike doesn't decide this boon again */
  assert.equal(boonStep(r.next, { kind: "attack", outcome: "failure", reroll: true, card: "b2" }).next.stage, "hit");
  /* review 2: someone else's blow, the user's blow with no target kept, the user's blow brought to nothing */
  assert.equal(boonStep(hit, { kind: "damage", dealt: 1, target: "T", by: false }).give, null);
  assert.equal(boonStep({ ...hit, target: null }, { kind: "damage", dealt: 1, target: "T" }).give, null);
  assert.equal(boonStep({ ...hit, target: null }, { kind: "damage", dealt: 1, target: "T", by: true }).give, "hit");
  r = boonStep(hit, { kind: "damage", dealt: 0, target: "T", by: true });
  assert.equal(r.give, null);
  assert.equal(r.next.stage, "done");
  r = boonStep(rc, { kind: "attack", outcome: "criticalFailure", card: "a", target: "T" });
  assert.equal(r.give, null);
  assert.equal(r.next.stage, "missed");
  /* a reroll of the miss into a hit waits for damage again */
  r = boonStep(r.next, { kind: "attack", outcome: "success", reroll: true, card: "a2", target: "T" });
  assert.equal(r.next.stage, "hit");
  /* a later plain Strike clears a spent boon */
  assert.equal(boonStep({ ...rc, stage: "missed", strike: "a" }, { kind: "attack", outcome: "success", card: "c" }).keep, false);
  assert.equal(boonStep({ ...rc, stage: "missed", strike: "a" }, { kind: "attack", outcome: "success", card: "c" }).next, null);
  /* Revitalizing Finisher: the attack decides */
  const rf = { slug: "revitalizing-finisher", card: "f", at: 0, stage: "wait" };
  assert.equal(boonStep(rf, { kind: "attack", outcome: "criticalSuccess", card: "a" }).give, "hit");
  assert.equal(boonStep(rf, { kind: "attack", outcome: "failure", card: "a" }).give, "fail");
  assert.equal(boonStep(rf, { kind: "attack", outcome: "criticalFailure", card: "a" }).give, null);
  r = boonStep(rf, { kind: "attack", outcome: "failure", card: "a" });
  assert.equal(r.next.gave, true);
  r = boonStep(r.next, { kind: "attack", outcome: "success", reroll: true, card: "a2" });
  assert.equal(r.redo, true);
  assert.equal(r.give, "hit");
  assert.equal(boonStep(null, { kind: "attack", outcome: "success" }).give, null);
  assert.equal(boonStep(rf, { kind: "damage", dealt: 1 }).give, null);
  /* the window */
  assert.equal(boonInTime({ stage: "wait", at: 0 }, BOON_WINDOW), true);
  assert.equal(boonInTime({ stage: "wait", at: 0 }, BOON_WINDOW + 1), false);
  assert.equal(boonInTime({ stage: "hit", at: 0, hitAt: 1000 }, BOON_WINDOW + 500), true);
  assert.equal(boonInTime(null, 0), false);
  /* words */
  const rows = [
    { name: "Ally A", state: "on" },
    { name: "Ally B", state: "on" },
    { name: "Scout", state: "on", hidden: true },
    { name: "Ally C", state: "unseen", why: "blinded" },
  ];
  assert.deepEqual(boonWords("Effect: Rallying Charge (Marshal)", rows, { why: "damage", gm: false }), [
    "Rallying Charge (Marshal): the Strike hit and dealt damage, so Ally A and Ally B get its effect.",
  ]);
  assert.deepEqual(boonWords("Effect: Rallying Charge (Marshal)", rows, { why: "damage" }), [
    "Rallying Charge (Marshal): the Strike hit and dealt damage, so Ally A, Ally B and Scout get its effect.",
    "Ally C gets nothing: they couldn't see the hit (blinded).",
  ]);
  assert.deepEqual(boonWords("Effect: Revitalizing Finisher", [{ name: "Fencer", state: "on" }], { why: "fail", undone: true }), [
    "Revitalizing Finisher: the Strike failed, so Fencer gets its effect.",
    "(Undone by the GM.)",
  ]);
  assert.deepEqual(boonWords("X", [], {}), []);
});
t("linguistic: a shared language (0.12.1, an animal companion)", () => {
  assert.equal(understands(["common", "elven"], []), false);
  assert.equal(understands(["common", "elven"], ["elven"]), true);
  assert.equal(understands(["common"], ["draconic"]), false);
  assert.equal(understands([], []), true);
  assert.equal(understands(undefined, ["common"]), true);
  assert.equal(understands(["common"], [], "understands Common but can't speak"), true);
  assert.equal(
    spellSaveWords([{ state: "immune", name: "Wolf", cond: "frightened", why: "linguistic" }])[0],
    "Wolf doesn't understand the spell (no shared language): no frightened."
  );
  assert.deepEqual(
    spellSaveWords([
      { state: "immune", name: "Bones", cond: "frightened", why: "mental" },
      { state: "immune", name: "Bones", cond: "fleeing", why: "mental" },
    ]),
    ["Bones is immune to mental effects."]
  );
  assert.equal(
    spellSaveWords([{ state: "immune", name: "Golem", cond: "frightened", why: "mental" }])[0],
    "Golem is immune to mental effects."
  );
});
t("a target line of 'you' alone is the caster", () => {
  assert.equal(buffShape({ damage: 0, links: one, targetText: "you" }).mode, "self");
  assert.equal(buffShape({ damage: 0, links: one, targetText: "You" }).mode, "self");
});
t("does an emanation include its caster", () => {
  assert.equal(areaIncludesCaster(""), true);
  assert.equal(areaIncludesCaster("you and allies in the area"), true);
  assert.equal(areaIncludesCaster("allies in the area"), false);
  assert.equal(areaIncludesCaster("allies in the area other than you"), false);
});
t("feet between spaces (5-10 diagonals)", () => {
  const at = (col, row, w = 1, h = 1) => ({ col, row, w, h });
  assert.equal(feetBetween(at(0, 0), at(1, 0)), 5);
  assert.equal(feetBetween(at(0, 0), at(1, 1)), 5);
  assert.equal(feetBetween(at(0, 0), at(2, 2)), 15);
  assert.equal(feetBetween(at(0, 0), at(3, 0)), 15);
  assert.equal(feetBetween(at(0, 0), at(4, 0)), 20);
  assert.equal(feetBetween(at(0, 0, 2, 2), at(3, 0)), 10);
  assert.equal(feetBetween(at(5, 5, 2, 2), at(3, 3)), 15);
  assert.equal(feetBetween(at(0, 0), at(0, 0)), 0);
  assert.equal(feetBetween(at(0, 0), at(12, 0)), 60);
  assert.equal(feetBetween(at(0, 0), at(13, 0)), 65);
});
t("space of a token", () => {
  assert.deepEqual(spaceOf({ x: 300, y: 200, width: 2, height: 2 }, 100), { col: 3, row: 2, w: 2, h: 2 });
  assert.deepEqual(spaceOf({ x: 50, y: 0, width: 0.5, height: 0.5 }, 100), { col: 1, row: 0, w: 1, h: 1 });
});
t("card words", () => {
  assert.deepEqual(cardWords("Spell Effect: Shield", [{ name: "Wiz", state: "on" }]), ["Shield is on Wiz."]);
  assert.deepEqual(
    cardWords("Spell Effect: Courageous Anthem", [
      { name: "A", state: "on" },
      { name: "B", state: "renewed" },
      { name: "C", state: "on" },
      { name: "Skel", state: "immune", immune: "mental" },
    ]),
    ["Courageous Anthem is on A, B and C.", "Skel is immune (mental)."]
  );
  assert.deepEqual(cardWords("Spell Effect: Bless", [{ name: "Cleric", state: "on" }], { aura: true }), [
    "Bless is on Cleric (its aura gives it to allies inside it).",
  ]);
  assert.deepEqual(cardWords("Spell Effect: Heroism", [{ name: "Fighter", state: "dead", hidden: true }]), [
    "Fighter is dead: left to the GM.",
  ]);
  assert.deepEqual(cardWords("Spell Effect: Heroism", [{ name: "Fighter", state: "dead", hidden: true }], { gm: false }), []);
  assert.deepEqual(cardWords("Spell Effect: Haste", [{ name: "Gob", state: "foe" }]), ["Gob isn't an ally: left to the GM."]);
  assert.deepEqual(cardWords("Spell Effect: Haste", [{ name: "x", state: "gm" }]), [
    "No target was picked: drag it from the card onto who gets it.",
  ]);
  assert.deepEqual(cardWords("Spell Effect: Haste", [{ name: "A", state: "on" }], { undone: true }), ["Haste: undone by the GM."]);
  assert.deepEqual(cardWords("Spell Effect: Haste", []), ["Haste: nobody in reach to put it on."]);
  assert.deepEqual(cardWords("Spell Effect: Heroism", [{ name: "A", state: "already" }]), ["A already had it from this cast."]);
  const mix = [
    { name: "A", state: "on" },
    { name: "Hid", state: "on", hidden: true },
    { name: "Skel", state: "immune", immune: "mental" },
    { name: "Gob", state: "foe", hidden: true },
  ];
  assert.deepEqual(cardWords("Spell Effect: X", mix, { gm: false }), ["X is on A."]);
  assert.deepEqual(cardWords("Spell Effect: X", mix), [
    "X is on A and Hid.",
    "Skel is immune (mental).",
    "Gob isn't an ally: left to the GM.",
  ]);
  assert.deepEqual(cardWords("Spell Effect: X", [{ name: "Skel", state: "immune" }], { gm: false }), []);
  assert.deepEqual(cardWords("Spell Effect: X", [{ name: "B", state: "error" }]), [
    "Something went wrong putting it on B (see the console): drag it from the card.",
  ]);
});
t("only-for-others and undead-differs spells (Lay on Hands, live 2026-11-28)", () => {
  assert.equal(
    onlyForOthers(
      "<p>The target regains 6 Hit Points. If the target is someone other than yourself, it also gains a +2 status bonus to AC</p>"
    ),
    true
  );
  assert.equal(onlyForOthers("<p>You and allies in the area gain a +1 status bonus</p>"), false);
  assert.equal(onlyForOthers("<p>a creature other than <strong>you</strong></p>"), true);
  assert.equal(undeadDiffers("1 willing living creature or 1 undead creature"), true);
  assert.equal(undeadDiffers("1 creature"), false);
  assert.deepEqual(cardWords("Spell Effect: Lay on Hands", [{ name: "Champ", state: "notself", hidden: true }]), [
    "Not on Champ: the spell gives it only to others.",
  ]);
  assert.deepEqual(cardWords("Spell Effect: Lay on Hands", [{ name: "Skel", state: "undead", hidden: true }]), [
    "Skel is undead: the spell works differently on undead, left to the GM.",
  ]);
  assert.deepEqual(cardWords("Spell Effect: Lay on Hands", [{ name: "Skel", state: "undead", hidden: true }], { gm: false }), []);
});
t("flat: targeting (Rules: Concealed, Hidden, Undetected, Invisible, Blinded, Dazzled)", () => {
  assert.deepEqual(targetFlat({}), { dc: 0, why: null, by: null });
  assert.equal(targetFlat({ visioner: "observed" }).dc, 0);
  assert.deepEqual(targetFlat({ visioner: "concealed" }), { dc: 5, why: "concealed", by: "target" });
  assert.equal(targetFlat({ visioner: "hidden" }).dc, 11);
  assert.equal(targetFlat({ visioner: "undetected" }).why, "undetected");
  assert.equal(targetFlat({ target: ["concealed"] }).dc, 5);
  assert.deepEqual(targetFlat({ target: ["invisible"] }), { dc: 11, why: "invisible", by: "target" });
  assert.deepEqual(targetFlat({ target: ["invisible"], seesInvisible: true }), { dc: 5, why: "concealed", by: "target" });
  assert.deepEqual(targetFlat({ attacker: ["dazzled"] }), { dc: 5, why: "dazzled", by: "attacker" });
  assert.deepEqual(targetFlat({ attacker: ["blinded", "dazzled"] }), { dc: 11, why: "blinded", by: "attacker" });
  assert.equal(targetFlat({ attacker: ["blinded"], otherPrecise: true }).dc, 0);
  assert.equal(targetFlat({ visioner: "concealed", attacker: ["blinded"] }).dc, 11, "only the highest is rolled");
  assert.equal(targetFlat({ visioner: "hidden", attacker: ["dazzled"] }).why, "hidden");
  assert.equal(
    otherPreciseSense([
      { type: "darkvision", acuity: "precise" },
      { type: "scent", acuity: "imprecise" },
    ]),
    false
  );
  assert.equal(otherPreciseSense([{ type: "echolocation", acuity: "precise" }]), true);
});
t("flat: the doer's own (Rules: Stupefied, Grabbed, Deafened)", () => {
  assert.deepEqual(actionFlats({ cast: true, traits: ["concentrate", "manipulate"], stupefied: 2 }), [
    { dc: 7, why: "stupefied", value: 2 },
  ]);
  assert.deepEqual(actionFlats({ cast: false, traits: ["manipulate"], stupefied: 2 }), []);
  assert.deepEqual(actionFlats({ cast: true, traits: ["concentrate"], grabbed: true }), [], "Shield has no manipulate");
  assert.deepEqual(
    actionFlats({ cast: true, traits: ["manipulate", "auditory"], stupefied: 1, grabbed: true, deafened: true }).map(x => x.why),
    ["stupefied"],
    "one check at the highest DC (Rules: Flat Checks), 0.14.14"
  );
  assert.equal(actionFlats({ cast: true, traits: ["manipulate", "auditory"], grabbed: true, deafened: true }).length, 1);
  assert.deepEqual(actionFlats({ traits: ["auditory"], deafened: true }), [{ dc: 5, why: "deafened" }]);
});
t("flat: which cards", () => {
  const c = (type, more = {}) => ({ flags: { pf2e: { context: { type, ...more } } } });
  assert.equal(flatKind(c("attack-roll")), "attack");
  assert.equal(flatKind(c("spell-attack-roll")), "attack");
  assert.equal(flatKind(c("attack-roll", { isReroll: true })), null, "a reroll keeps the first check");
  assert.equal(flatKind(c("skill-check", { traits: ["attack"] })), "check");
  assert.equal(flatKind(c("skill-check", { traits: ["manipulate"] })), "check");
  assert.equal(flatKind(c("skill-check", { traits: ["secret"] })), null);
  assert.equal(flatKind(c("saving-throw", { traits: [] })), null);
  assert.equal(flatKind(c("damage-taken")), "damage");
  assert.equal(flatKind(c("damage-roll")), null);
  assert.equal(flatKind({ flags: {} }), null);
  assert.equal(
    flatKind({ flags: { pf2e: { origin: { type: "spell", rollOptions: ["origin:action:slug:cast-a-spell"] }, casting: {} } } }),
    "cast"
  );
});
t("flat: confused's damage", () => {
  assert.equal(damageFromAttackOrSpell({ applied: true, originType: "weapon" }), true);
  assert.equal(damageFromAttackOrSpell({ applied: true, originType: "spell" }), true);
  assert.equal(damageFromAttackOrSpell({ applied: true, originType: "shield" }), true, "a shield bash (seen live)");
  assert.equal(damageFromAttackOrSpell({ applied: true, options: ["action:strike"] }), true);
  assert.equal(damageFromAttackOrSpell({ applied: true, originType: "condition" }), false, "persistent damage");
  assert.equal(damageFromAttackOrSpell({ applied: false, originType: "weapon" }), false, "nothing got through");
  assert.equal(damageFromAttackOrSpell({ applied: true, healing: true, originType: "spell" }), false);
  assert.equal(damageFromAttackOrSpell({ applied: true, originType: null, options: [] }), false, "damage by hand");
});
t("flat: words", () => {
  assert.equal(
    flatWords({ kind: "target", why: "hidden", dc: 11, total: 7, ok: false, who: "F", target: "Gob" }),
    "Flat check DC 11 (Gob is hidden): 7, failure. It doesn't affect Gob."
  );
  assert.equal(
    flatWords({ kind: "target", why: "dazzled", dc: 5, total: 12, ok: true, who: "F", target: "Gob" }),
    "Flat check DC 5 (F is dazzled): 12, success. It goes ahead."
  );
  assert.equal(
    flatWords({ kind: "action", why: "stupefied", value: 2, dc: 7, total: 3, ok: false, what: "spell" }),
    "Flat check DC 7 (stupefied 2, casting a spell): 3, failure. The spell is lost."
  );
  assert.equal(
    flatWords({ kind: "action", why: "grabbed", dc: 5, total: 2, ok: false, what: "check" }),
    "Flat check DC 5 (grabbed, a manipulate action): 2, failure. The action is lost."
  );
  assert.equal(
    flatWords({ kind: "confused", why: "confused", dc: 11, total: 15, ok: true, who: "Gob" }),
    "Flat check DC 11 (confused, took damage from an attack or spell): 15, success. Gob is no longer confused."
  );
  assert.equal(
    flatWords({ kind: "target", why: "concealed", dc: 5, total: 2, ok: false, target: "Gob", void: true }),
    "Flat check DC 5 (Gob is concealed): voided by the GM."
  );
  assert.deepEqual(
    cardWords(
      "Spell Effect: Heroism",
      [
        { name: "A", state: "on" },
        { name: "B", state: "flat" },
      ],
      { gm: false }
    ),
    ["Heroism is on A.", "Not on B: the flat check failed."]
  );
});
t("after: which cards", () => {
  const chk = (opts, extra = {}) => ({
    flags: { pf2e: { context: { type: "skill-check", options: opts, traits: ["exploration", "healing", "manipulate"], ...extra } } },
  });
  assert.equal(afterKind(chk(["action:treat-wounds"])), "medicine", "PF2e's action, before its macro flag is written (seen live)");
  assert.equal(afterKind(chk(["action:treat-wounds"], { traits: [] })), null, "Workbench's own check: a bare Medicine roll");
  assert.equal(
    afterKind({
      flags: {
        pf2e: { context: { type: "skill-check", options: ["action:treat-wounds"], traits: ["healing"] }, origin: { messageId: "x" } },
      },
    }),
    null,
    "the healing roll after PF2e's check"
  );
  assert.equal(afterKind({ flags: { treat_wounds_battle_medicine: { id: "t" }, pf2e: {} } }), "workbench");
  assert.equal(afterKind(chk(["action:treat-poison"])), "treat-poison");
  assert.equal(afterKind(chk(["action:treat-disease"])), "treat-disease");
  assert.equal(afterKind(chk(["action:demoralize"])), "demoralize");
  assert.equal(afterKind(chk(["action:demoralize"], { isReroll: true })), "demoralize", "a reroll is a card of its kind (0.6.1)");
  {
    const L = { harmingParts };
    assert.equal(
      L.harmingParts({ traits: { value: ["healing", "mental"] }, damage: { 0: { formula: "1d10+4", kinds: new Set(["healing"]) } } }),
      0,
      "Soothe's healing is no damage"
    );
    assert.equal(
      L.harmingParts({ traits: { value: ["healing", "mental"] }, damage: { 0: { formula: "1d10+4", kinds: new Set() } } }),
      0,
      "a healing spell's part with no kind"
    );
    assert.equal(
      L.harmingParts({ traits: { value: ["healing"] }, damage: { 0: { formula: "1d8", kinds: new Set(["damage", "healing"]) } } }),
      1,
      "Heal against undead harms"
    );
    assert.equal(
      L.harmingParts({ traits: { value: ["fire"] }, damage: { 0: { formula: "2d6", kinds: new Set() } } }),
      1,
      "a plain damage spell"
    );
    assert.equal(L.harmingParts({ traits: { value: [] }, damage: {} }), 0);
  }
  assert.equal(afterKind({ flags: { pf2e: { context: { type: "damage-taken" } } } }), "damage");
  assert.equal(afterKind({ flags: { pf2e: { context: { type: "attack-roll", options: ["action:demoralize"] } } } }), null);
  assert.equal(afterKind({ flags: {} }), null);
});
t("after: Shield Block's words", () => {
  const T = [
    "<actor>{actor}</actor>'s shield absorbs {absorbedDamage} damage, with an additional {hpDamage} making it through.",
    "<actor>{actor}</actor> is unscathed, their shield completely absorbing {absorbedDamage} damage.",
  ];
  assert.equal(
    shieldBlocked(
      `<section class="damage-taken"><span class="statements"><span class="target-name">Wiz</span> is unscathed, their shield completely absorbing 8 damage.</span></section>`,
      T
    ),
    true
  );
  assert.equal(
    shieldBlocked(`<span class="target-name">Wiz</span>'s shield absorbs 10 damage, with an additional 5 making it through.`, T),
    true
  );
  assert.equal(shieldBlocked(`<span class="target-name">Wiz</span> takes 6 damage.`, T), false);
  assert.equal(shieldBlocked("anything", []), false);
});
t("after: durations and results", () => {
  assert.deepEqual(medicineDuration({ bm: false }), { value: 1, unit: "hours" });
  assert.deepEqual(medicineDuration({ bm: false, healer: ["continual-recovery"] }), { value: 10, unit: "minutes" });
  assert.deepEqual(medicineDuration({ bm: true }), { value: 1, unit: "days" });
  assert.deepEqual(medicineDuration({ bm: true, patient: ["robust-health"] }), { value: 1, unit: "hours" });
  assert.deepEqual(medicineDuration({ bm: true, patient: ["godless-healing"] }), { value: 1, unit: "hours" });
  assert.deepEqual(medicineDuration({ bm: true, healer: ["forensic-medicine-methodology"], degree: 2 }), { value: 1, unit: "hours" });
  assert.deepEqual(
    medicineDuration({ bm: true, healer: ["forensic-medicine-methodology"], degree: 1 }),
    { value: 1, unit: "days" },
    "only on a success"
  );
  assert.deepEqual(
    medicineDuration({ bm: true, healer: ["continual-recovery"] }),
    { value: 1, unit: "days" },
    "Continual Recovery is Treat Wounds only"
  );
  assert.deepEqual([3, 2, 1, 0].map(demoralizeFrightened), [2, 1, 0, 0]);
  assert.deepEqual([3, 2, 1, 0].map(treatBonus), [4, 2, null, -2]);
  assert.equal(frightenedImmunity(["mental", "poison"]), "mental");
  assert.equal(frightenedImmunity(["fear-effects"]), "fear-effects");
  assert.equal(frightenedImmunity(["fire"]), null);
  assert.equal(frightenedImmunity(["auditory"]), "auditory", "Demoralize is auditory (0.14.14)");
  assert.equal(frightenedImmunity(["auditory"], { seen: true }), null, "a glare isn't");
  assert.equal(frightenedImmunity(["visual"], { seen: true }), "visual", "a glare is seen");
  assert.equal(frightenedImmunity(["visual"]), null);
  assert.deepEqual(["criticalFailure", "failure", "success", "criticalSuccess", "x", 2].map(degreeOf), [0, 1, 2, 3, null, 2]);
  assert.equal(durationWords({ value: 1, unit: "hours" }), "1 hour");
  assert.equal(durationWords({ value: 10, unit: "minutes" }), "10 minutes");
  assert.equal(durationWords({ value: 1, unit: "days" }), "1 day");
  assert.equal(SPELL_COOLDOWN.shield.uuid, FX.shieldImmunity);
  assert.equal(SPELL_COOLDOWN.guidance.onCast, true);
  assert.equal(SPELL_COOLDOWN.shield.onCast, false);
});
t("after: the card's words", () => {
  const h = { value: 1, unit: "hours" },
    m10 = { value: 10, unit: "minutes" };
  assert.deepEqual(afterWords([{ name: "Ana", state: "on", what: "treat-wounds", duration: h }]), [
    "Ana is now immune to Treat Wounds for 1 hour.",
  ]);
  assert.deepEqual(afterWords([{ name: "Ana", state: "on", what: "battle-medicine", by: "Bo", duration: { value: 1, unit: "days" } }]), [
    "Ana is now immune to Bo's Battle Medicine for 1 day.",
  ]);
  /* code review CM-24 (0.13.11): a hidden healer's name stays the GM's */
  const hid = [{ name: "Ana", state: "on", what: "battle-medicine", by: "Bo", byHidden: true, duration: { value: 1, unit: "days" } }];
  assert.deepEqual(afterWords(hid, { gm: false }), ["Ana is now immune to the healer's Battle Medicine for 1 day."]);
  assert.deepEqual(afterWords(hid), ["Ana is now immune to Bo's Battle Medicine for 1 day."]);
  assert.deepEqual(afterWords([{ name: "Gob", state: "on", what: "demoralize", by: "Ana", duration: m10, frightened: 2 }]), [
    "Gob is frightened 2 and is immune to Ana's Demoralize for 10 minutes.",
  ]);
  assert.deepEqual(
    afterWords([{ name: "Skel", state: "on", what: "demoralize", by: "Ana", duration: m10, immune: "mental" }], { gm: true }),
    ["Skel isn't frightened (immune: mental) and is immune to Ana's Demoralize for 10 minutes."]
  );
  assert.deepEqual(
    afterWords([{ name: "Skel", state: "on", what: "demoralize", by: "Ana", duration: m10, immune: "mental" }], { gm: false }),
    ["Skel is immune to Ana's Demoralize for 10 minutes."]
  );
  assert.deepEqual(afterWords([{ name: "Gob", state: "before", what: "demoralize", by: "Ana" }]), [
    "Gob was already immune to Ana's Demoralize: this Demoralize has no effect.",
  ]);
  assert.deepEqual(afterWords([{ name: "Wiz", state: "shield", what: "shield", duration: m10 }]), [
    "Wiz's Shield spell ends after the Shield Block; no Shield again for 10 minutes.",
  ]);
  assert.deepEqual(afterWords([{ name: "Ana", state: "on", what: "treat-poison", bonus: 2, against: "poison" }]), [
    "Ana: +2 circumstance bonus to the next save against poison.",
  ]);
  assert.deepEqual(afterWords([{ name: "Ana", state: "on", what: "treat-poison", bonus: -2, against: "poison" }]), [
    "Ana: -2 circumstance penalty to the next save against poison.",
  ]);
  assert.deepEqual(
    afterWords(
      [
        { name: "Hid", state: "on", what: "treat-wounds", duration: h, hidden: true },
        { name: "A", state: "already", what: "treat-wounds" },
      ],
      { gm: false }
    ),
    []
  );
  assert.deepEqual(afterWords([{ name: "x", state: "on", what: "treat-wounds", duration: h }], { undone: true }), [
    "After-effects: undone by the GM.",
  ]);
  assert.deepEqual(afterWords([{ name: "Ana", state: "nodegree", what: "Treat Poison", hidden: true }]), [
    "Treat Poison was rolled with no DC, so its result isn't known: put its effect on by hand.",
  ]);
  assert.deepEqual(afterWords([{ name: "Ana", state: "nodegree", what: "Treat Poison", hidden: true }], { gm: false }), []);
  assert.deepEqual(afterWords([{ name: "Bo", state: "nopatient", what: "Treat Poison" }]), [
    "No patient was targeted: put Treat Poison's effect on by hand.",
  ]);
  assert.deepEqual(afterWords([{ name: "Bo", state: "nopatient", what: "treat-wounds" }]), [
    "No patient was targeted: put Treat Wounds immunity on by hand.",
  ]);
  assert.deepEqual(cardWords("Spell Effect: Shield", [{ name: "Wiz", state: "cooldown" }], { gm: false }), [
    "Not on Wiz: still immune to Shield from an earlier one.",
  ]);
});
t("hook handlers have block bodies (a handler returning false stops every later one)", () => {
  for (const f of readdirSync(new URL("../../scripts/", import.meta.url))) {
    const src = readFileSync(new URL(`../../scripts/${f}`, import.meta.url), "utf8");
    for (const m of src.matchAll(/Hooks\.(?:on|once)\(\s*"[^"]+",\s*(?:async\s*)?\([^)]*\)\s*=>\s*(.)/g))
      assert.equal(m[1], "{", `${f}: ${m[0]}`);
  }
});

t("dcs: a description as plain words", () => {
  assert.equal(
    plainText(
      "<p>The target must attempt a @Check[fortitude|dc:20|basic] or be @UUID[Compendium.pf2e.conditionitems.Item.x]{Sickened 1} for [[/gmr 1d4 #rounds]]{1d4 rounds}.</p>"
    ),
    "The target must attempt a DC 20 Fortitude save or be Sickened 1 for 1d4 rounds."
  );
  assert.equal(plainText("@Check[will]"), "Will save");
  assert.equal(plainText("@UUID[Compendium.pf2e.conditionitems.Item.Slowed]"), "Slowed");
  assert.equal(plainText(null), "");
});
t("dcs: which conditions a text names", () => {
  assert.deepEqual(conditionsNamed("Failure The target is sickened 1. Critical Failure sickened 2 and slowed 1."), ["sickened", "slowed"]);
  assert.deepEqual(conditionsNamed("The creature is off-guard until the start of your next turn."), ["off-guard"]);
  assert.deepEqual(conditionsNamed("It becomes Off Guard"), ["off-guard"]);
  assert.deepEqual(conditionsNamed("unsickened stupefaction"), [], "whole words only");
  assert.deepEqual(conditionsNamed("frightened 2 and stunned 1"), ["frightened", "stunned"]);
  assert.deepEqual(inflicted("<p>10 feet. @Check[fortitude|dc:15|options:area-effect,inflicts:sickened,inflicts:slowed]</p>"), [
    "sickened",
    "slowed",
  ]);
  assert.deepEqual(inflicted("@Check[will|dc:20|options:inflicts:persistent-damage]"), [], "only the conditions a save can put on");
  assert.equal(SAVE_CONDITIONS.includes("persistent-damage"), false);
  assert.equal(NEVER_REDUCE.has("frightened"), true);
});
t("dcs: a new save at the end of its turns", () => {
  assert.equal(newSaveRule("At the end of each of its turns, the target can attempt a new Will save to end the effect."), "end");
  assert.equal(
    newSaveRule("It can attempt a new Fortitude save at the end of each of its turns; on a success, it reduces the slowed value by 1."),
    "reduce"
  );
  assert.equal(newSaveRule("The target can make another saving throw at the end of its turn to end the paralysis."), "end");
  assert.equal(
    newSaveRule(
      "Critical Failure The target is Paralyzed for 4 rounds. At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration by 1 round, or end it entirely on a critical success."
    ),
    "duration"
  );
  assert.equal(
    newSaveRule(
      "It can attempt a new save at the end of each of its turns. If it succeeds, it's no longer Blinded, but its darkvision remains suppressed."
    ),
    "end"
  );
  assert.equal(newSaveRule("The target attempts a Fortitude save."), null);
  assert.equal(newSaveRule(""), null);
});
t("dcs: a save card's facts", () => {
  const ctx = (o = {}) => ({ type: "saving-throw", dc: { value: 20 }, statistic: "fortitude", outcome: "failure", options: [], ...o });
  assert.deepEqual(saveFacts(ctx()), { dc: 20, stat: "fortitude", degree: 1, reduce: null, reroll: false });
  assert.deepEqual(saveFacts(ctx({ statistic: undefined, domains: ["will", "saving-throw"] })).stat, "will");
  assert.deepEqual(saveFacts(ctx({ options: ["action:retch", "acm:reduce:sickened:abc123:retch"], outcome: "criticalSuccess" })).reduce, {
    slug: "sickened",
    item: "abc123",
    how: "retch",
    card: null,
  });
  assert.deepEqual(saveFacts(ctx({ options: ["acm:reduce:slowed:i1:end:c9"] })).reduce, {
    slug: "slowed",
    item: "i1",
    how: "end",
    card: "c9",
  });
  assert.equal(saveFacts(ctx({ dc: null })), null, "no DC: nothing to remember");
  assert.equal(saveFacts(ctx({ isReroll: true })).reroll, true, "a reroll counts (its result replaces the first)");
  assert.equal(saveFacts({ type: "skill-check", dc: { value: 15 } }), null);
  assert.equal(saveFacts(null), null);
});
t("dcs: what a Retch or a new save takes off", () => {
  assert.deepEqual([3, 2, 1, 0, null].map(retchDrop), [2, 1, 0, 0, 0]);
  assert.deepEqual(newSaveResult(2, "end"), { remove: true });
  assert.deepEqual(newSaveResult(3, "reduce"), { drop: 2 });
  assert.deepEqual(newSaveResult(2, "reduce"), { drop: 1 });
  assert.deepEqual(newSaveResult(2, "duration"), { shorter: true });
  assert.deepEqual(newSaveResult(3, "duration"), { remove: true });
  assert.equal(newSaveResult(1, "end"), null);
  assert.equal(newSaveResult(null, "end"), null);
});
t("dcs: which save a condition takes", () => {
  const now = 1000000,
    p = (at, names, origin = null, dc = 20) => ({ at, names, origin, dc });
  const list = [
    p(now - 5000, ["sickened"], "A", 18),
    p(now - 1000, ["sickened", "slowed"], "B", 22),
    p(now - 700000, ["sickened"], "C", 30),
  ];
  assert.equal(pickSave(list, "sickened", { now }).dc, 22, "the newest that names it");
  assert.equal(pickSave(list, "slowed", { now }).origin, "B");
  assert.equal(pickSave(list, "dazzled", { now }), null);
  assert.equal(pickSave(list, "dazzled", { now, origin: "A" }).dc, 18, "the giver's own source, whatever its text names");
  assert.equal(pickSave([p(now - 700000, ["sickened"])], "sickened", { now }), null, "too old");
  assert.equal(pickSave([p(now + 60000, ["sickened"])], "sickened", { now }), null, "from the future (another launch's clock)");
  assert.equal(pickSave(null, "sickened", { now }), null);
});
t("dcs: keeping the newest saves", () => {
  const now = 1000000;
  const kept = keepSaves(
    [
      { at: now - 700000, key: "old" },
      { at: now - 10, key: "a" },
    ],
    { at: now, key: "b" },
    { now }
  );
  assert.deepEqual(
    kept.map(k => k.key),
    ["a", "b"]
  );
  assert.deepEqual(
    keepSaves([{ at: now - 10, key: "a" }], { at: now, key: "a" }, { now }).map(k => k.at),
    [now],
    "the same save again replaces it"
  );
  assert.equal(
    keepSaves(
      Array.from({ length: 9 }, (_, i) => ({ at: now - i, key: String(i) })),
      null,
      { now }
    ).length,
    6
  );
});
t("dcs: the cards' words", () => {
  const r = { name: "Ana", slug: "sickened", value: 2, dc: 20, stat: "fortitude", source: "Gob's Stench", how: "retch" };
  assert.equal(dcWords(r), "DC 20 Fortitude save");
  assert.equal(dcWords(r, false), "Fortitude save");
  assert.equal(dcWords({}), "no DC known");
  assert.equal(conditionName("off-guard"), "Off-guard");
  assert.equal(conditionName("sickened", 2), "Sickened 2");
  assert.equal(
    dcCardWords("remembered", r),
    "Ana is sickened 2: the DC 20 Fortitude save is remembered (from Gob's Stench). Retch (1 action) rolls it."
  );
  assert.equal(
    dcCardWords("remembered", r, { showDC: false }),
    "Ana is sickened 2: the Fortitude save is remembered (from Gob's Stench). Retch (1 action) rolls it."
  );
  assert.equal(dcCardWords("remind", r), "Ana is sickened 2: Retch (1 action) is a DC 20 Fortitude save (from Gob's Stench).");
  assert.equal(
    dcCardWords("nodc", { name: "Ana", slug: "sickened", value: 1 }),
    "Retch needs a DC from the GM: Ana is sickened 1, and none is known."
  );
  const s = { name: "Bo", slug: "slowed", value: 1, dc: 19, stat: "will", source: "Slow", how: "end" };
  assert.equal(
    dcCardWords("remembered", s),
    "Bo is slowed 1: the DC 19 Will save is remembered (from Slow). A new save at the end of each of Bo's turns ends it."
  );
  assert.equal(dcCardWords("retry", s), "End of Bo's turn: a new DC 19 Will save against slowed 1 (from Slow), to end it.");
  assert.equal(dcCardWords("x", s), "");
  /* 0.13.9: Paralyze's timed condition */
  const pz = { name: "Brenna", slug: "paralyzed", value: null, dc: 26, stat: "will", source: "Paralyze", how: "duration", left: 3 };
  assert.equal(
    dcCardWords("retry", pz),
    "End of Brenna's turn: paralyzed (from Paralyze) has 3 rounds left and counts down by itself. A new DC 26 Will save takes 1 more round off on a success and ends it on a critical success."
  );
  assert.equal(
    dcCardWords("retry", { ...pz, left: null }),
    "End of Brenna's turn: a new DC 26 Will save against paralyzed (from Paralyze), to shorten it by a round (a critical success ends it)."
  );
});
t("dcs: the result line", () => {
  assert.equal(resultWords({ name: "Ana", slug: "sickened", from: 2, to: 1 }), "Ana is now sickened 1 (was 2).");
  assert.equal(resultWords({ name: "Ana", slug: "sickened", from: 2, to: 0, removed: true }), "Ana is no longer sickened.");
  assert.equal(resultWords({ name: "Ana", slug: "sickened", from: 2, failed: true }), "Ana stays sickened 2.");
  assert.equal(resultWords({ name: "Ana", slug: "sickened", gone: true }), "Ana's sickened had already ended.");
  assert.equal(
    resultWords({ name: "Ana", slug: "slowed", granted: true }),
    "Passed, but slowed comes from an effect: the GM ends it by hand."
  );
  assert.equal(resultWords({ undone: true }), "Undone by the GM.");
  assert.equal(
    resultWords({ name: "Brenna", slug: "paralyzed", shorter: true, left: 2 }),
    "Passed: Brenna's paralyzed lasts 1 round less (2 rounds left)."
  );
  assert.equal(
    resultWords({ name: "Brenna", slug: "paralyzed", shorter: true }),
    "Passed: Brenna's paralyzed lasts 1 round less (the GM shortens it)."
  );
  assert.equal(resultWords({ name: "Brenna", slug: "paralyzed", failed: true, left: 1 }), "Brenna stays paralyzed (1 round left).");
  assert.equal(
    resultWords({ name: "Bo", slug: "paralyzed", shorter: true }),
    "Passed: Bo's paralyzed lasts 1 round less (the GM shortens it)."
  );
});

t("timers: durations kept clean", () => {
  assert.deepEqual(cleanDuration({ value: "3", unit: "rounds", expiry: "turn-end" }), {
    value: 3,
    unit: "rounds",
    expiry: "turn-end",
    sustained: false,
  });
  assert.deepEqual(cleanDuration({ value: 0, unit: "minutes" }), { value: 1, unit: "minutes", expiry: "turn-start", sustained: false });
  assert.deepEqual(cleanDuration({ value: 5, unit: "unlimited", expiry: "turn-end" }), {
    value: -1,
    unit: "unlimited",
    expiry: null,
    sustained: false,
  });
  assert.deepEqual(cleanDuration({ unit: "encounter" }), { value: -1, unit: "encounter", expiry: null, sustained: false });
  assert.equal(cleanDuration({ unit: "weeks" }).unit, "rounds");
  assert.equal(counted("rounds"), true);
  assert.equal(counted("encounter"), false);
  assert.deepEqual(UNITS, ["rounds", "minutes", "hours", "days", "unlimited", "encounter"]);
});
t("timers: time left in words", () => {
  assert.equal(timeLeft(Infinity), "until removed");
  assert.equal(timeLeft(Infinity, { unit: "encounter" }), "until the encounter ends");
  assert.equal(timeLeft(0), "ends now");
  assert.equal(timeLeft(-5), "ends now");
  assert.equal(timeLeft(12, { inCombat: true }), "2 rounds");
  assert.equal(timeLeft(6, { inCombat: true }), "1 round");
  assert.equal(timeLeft(7, { inCombat: true }), "2 rounds");
  assert.equal(timeLeft(12), "12 seconds");
  assert.equal(timeLeft(18, { unit: "rounds" }), "3 rounds");
  assert.equal(timeLeft(60), "1 minute");
  assert.equal(timeLeft(61), "2 minutes");
  assert.equal(timeLeft(600, { inCombat: true }), "10 minutes");
  assert.equal(timeLeft(3600), "1 hour");
  assert.equal(timeLeft(3600 + 300), "1 hour 5 minutes");
  assert.equal(timeLeft(7199), "2 hours");
  assert.equal(timeLeft(86400), "1 day");
  assert.equal(timeLeft(86400 + 7200), "1 day 2 hours");
  assert.equal(timeLeft(2 * 86400 - 1), "2 days");
});
t("timers: when it ends, and a duration", () => {
  assert.equal(endsWords("turn-start", "Gob"), "at the start of Gob's turn");
  assert.equal(endsWords("turn-end", null), "at the end of its own turn");
  assert.equal(endsWords("round-end", "Gob"), "at the end of the round");
  assert.equal(endsWords(null), "");
  assert.equal(durationText({ value: 3, unit: "rounds" }), "3 rounds");
  assert.equal(durationText({ value: 1, unit: "hours" }), "1 hour");
  assert.equal(durationText({ unit: "unlimited" }), "until removed");
  assert.equal(durationText({ unit: "encounter" }), "until the encounter ends");
});
const cond = { uuid: "Compendium.pf2e.conditionitems.Item.F", slug: "frightened", name: "Frightened", img: "f.webp", valued: true };
t("timers: the tool's effect", () => {
  assert.equal(timedName({ condition: "Frightened", value: 2, valued: true }), "Effect: Frightened");
  assert.equal(timedName({ condition: "Blinded", value: 2, valued: false, origin: "Gob" }), "Effect: Blinded (Gob)");
  assert.equal(timedName({ label: "  Fear  ", condition: "Frightened" }), "Fear");
  const d = timedEffectData("acm", {
    condition: cond,
    value: "2",
    duration: { value: 3, unit: "rounds", expiry: "turn-end" },
    origin: { actor: "Actor.g", token: "Scene.s.Token.t", name: "Gob" },
    hidden: true,
    dc: "18",
    stat: "will",
    source: " Fear ",
    by: "u1",
  });
  assert.equal(d.type, "effect");
  assert.equal(d.name, "Effect: Frightened (Gob)");
  assert.equal(d.img, "f.webp");
  assert.deepEqual(d.system.duration, { value: 3, unit: "rounds", expiry: "turn-end", sustained: false });
  assert.equal(d.system.unidentified, true);
  assert.deepEqual(d.system.tokenIcon, { show: false });
  assert.deepEqual(d.system.rules, [
    {
      key: "GrantItem",
      uuid: cond.uuid,
      onDeleteActions: { grantee: "restrict" },
      alterations: [{ mode: "override", property: "badge-value", value: 2 }],
    },
  ]);
  assert.equal(d.system.context.origin.actor, "Actor.g");
  assert.equal(d.system.context.origin.token, "Scene.s.Token.t");
  assert.deepEqual(d.flags.acm.timed, { slug: "frightened", value: 2, dc: 18, stat: "will", source: "Fear", by: "u1", hidden: true });
  const plain = timedEffectData("acm", {
    condition: { ...cond, slug: "blinded", name: "Blinded", valued: false },
    value: 3,
    duration: { unit: "unlimited" },
  });
  assert.deepEqual(plain.system.rules[0].alterations, [], "no value for an unvalued condition");
  assert.equal(plain.system.context, undefined);
  assert.equal(plain.flags.acm.timed.value, null);
  assert.equal(plain.flags.acm.timed.dc, null);
  assert.equal(plain.flags.acm.timed.stat, null);
  assert.equal(
    timedEffectData("acm", { condition: cond, value: 1, duration: { value: 1, unit: "rounds" } }).system.rules[0].alterations.length,
    0,
    "value 1 needs no alteration"
  );
  assert.equal(timedEffectData("acm", { condition: { ...cond, slug: "dying" } }), null);
  assert.equal(timedEffectData("acm", {}), null);
  assert.equal(timedEffectData("acm", { condition: cond, dc: 15, stat: "luck" }).flags.acm.timed.stat, "fortitude");
  assert.ok(NOT_TIMED.has("persistent-damage"));
});
t("timers: which effects are timers, and their order and words", () => {
  assert.equal(isTimer({ unit: "rounds" }), true);
  assert.equal(isTimer({ unit: "unlimited" }), false);
  assert.equal(isTimer({ unit: "unlimited", mine: true }), true);
  assert.equal(isTimer({ unit: "unlimited", sustained: true }), true);
  assert.equal(isTimer({ unit: "encounter" }), true);
  assert.equal(isTimer({}), false);
  assert.deepEqual(
    sortTimers([
      { name: "b", remaining: Infinity },
      { name: "a", remaining: 60 },
      { name: "c", remaining: 6 },
      { name: "a", remaining: Infinity },
    ]).map(r => r.name),
    ["c", "a", "a", "b"]
  );
  assert.equal(
    rowWords({
      name: "Frightened 2",
      remaining: 12,
      inCombat: true,
      unit: "rounds",
      counted: true,
      expiry: "turn-start",
      originName: "Gob",
      dc: 18,
      stat: "will",
      source: "Fear",
      hidden: true,
    }),
    "Frightened 2: 2 rounds, ends at the start of Gob's turn. DC 18 Will (Fear). Hidden from players"
  );
  assert.equal(
    rowWords({ name: "Spell Effect: Heroism", remaining: 540, unit: "minutes", counted: true, expiry: "turn-start" }),
    "Spell Effect: Heroism: 9 minutes, ends at the start of its own turn"
  );
  assert.equal(rowWords({ name: "Blinded", remaining: Infinity, unit: "unlimited", counted: false }), "Blinded: until removed");
  assert.equal(
    rowWords({ name: "Effect: Sustained", remaining: 60, unit: "minutes", counted: true, expiry: "turn-end", sustained: true }),
    "Effect: Sustained: 1 minute, sustained, ends at the end of its own turn"
  );
  assert.equal(
    rowWords({
      kind: "affliction",
      name: "Spider Venom",
      remaining: 6,
      inCombat: true,
      unit: "rounds",
      stage: 2,
      maxStage: 3,
      dc: 17,
      stat: "fortitude",
    }),
    "Spider Venom: stage 2 of 3, next save in 1 round. DC 17 Fortitude"
  );
  assert.equal(
    rowWords({ kind: "affliction", name: "Arsenic", remaining: 600, stage: 0, maxStage: 3, dc: 18, stat: "fortitude", hidden: true }),
    "Arsenic: onset, ends in 10 minutes. DC 18 Fortitude. Hidden from players"
  );
  assert.equal(
    rowWords({ kind: "affliction", name: "Plague", remaining: -5, stage: 1, maxStage: 5, waiting: true }),
    "Plague: stage 1 of 5, the save is waiting"
  );
});
/* 0.6.0: afflictions, from PF2e 8.7.0's own texts (Arsenic, Giant Centipede Venom from Monster Core, Putrid Plague, Lethargy Poison) */
const ARSENIC = `<p>This toxin is a compound of arsenic and other substances. You can't reduce your sickened condition while affected.</p><hr /><p><strong>Activate</strong> <span class="action-glyph">A</span> (manipulate)</p>\n<p><strong>Saving Throw</strong> @Check[fortitude|dc:18|showDC:all]</p>\n<p><strong>Onset</strong> 10 minutes</p>\n<p><strong>Maximum Duration</strong> 5 minutes</p>\n<p><strong>Stage 1</strong> @Damage[1d4[poison]] damage and @UUID[Compendium.pf2e.conditionitems.Item.fesd1n5eVhpCSS18]{Sickened 1} (1 minute)</p>\n<p><strong>Stage 2</strong> @Damage[1d6[poison]] damage and @UUID[Compendium.pf2e.conditionitems.Item.fesd1n5eVhpCSS18]{Sickened 2} (1 minute)</p>\n<p><strong>Stage 3</strong> @Damage[1d8[poison]] damage and @UUID[Compendium.pf2e.conditionitems.Item.fesd1n5eVhpCSS18]{Sickened 3} (1 minute)</p>`;
const CENTIPEDE = `<p><strong>Saving Throw</strong> @Check[fortitude|dc:14]</p><hr /><p><strong>Maximum Duration</strong> 6 rounds</p>\n<p><strong>Stage 1</strong> @Damage[1d4[poison]] damage (1 round)</p>\n<p><strong>Stage 2</strong> 1d4 poison damage and @UUID[Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg]{Off-Guard} (1 round)</p>\n<p><strong>Stage 3</strong> 1d4 poison damage, @UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{Clumsy 1}, and @UUID[Compendium.pf2e.conditionitems.Item.HL2l2VRSaQHu9lUw]{Fatigued} (1 round)</p>`;
const PLAGUE = `<p>The @UUID[Compendium.pf2e.conditionitems.Item.fesd1n5eVhpCSS18]{Sickened} and @UUID[Compendium.pf2e.conditionitems.Item.fBnFDH2MTzgFijKf]{Unconscious} conditions from putrid plague don't improve on their own until the disease is cured.</p>\n<p><strong>Saving Throw</strong> @Check[fortitude|dc:14]</p>\n<hr />\n<p><strong>Stage 1</strong> carrier with no ill effect ([[/gmr 1d4 #hours]]{1d4 hours})</p>\n<p><strong>Stage 2</strong> @UUID[Compendium.pf2e.conditionitems.Item.fesd1n5eVhpCSS18]{Sickened 1} (1 day)</p>\n<p><strong>Stage 3</strong> Sickened 1 and @UUID[Compendium.pf2e.conditionitems.Item.xYTAsEpcJE1Ccni3]{Slowed 1} (1 day)</p>\n<p><strong>Stage 4</strong> @UUID[Compendium.pf2e.conditionitems.Item.fBnFDH2MTzgFijKf]{Unconscious} (1 day)</p>\n<p><strong>Stage 5</strong> dead</p>`;
t("afflictions: reading the text", () => {
  assert.equal(damageWords("@Damage[1d4[poison]] damage"), "1d4 poison damage");
  assert.equal(
    damageWords("@Damage[(1d6+2)[persistent,bleed]] and @Damage[2d6[fire],1d4[poison]]{3d6}"),
    "1d6+2 persistent bleed and 2d6 fire and 1d4 poison"
  );
  assert.deepEqual(parseDuration("1 round"), { value: 1, unit: "rounds" });
  assert.deepEqual(parseDuration("1d4 hours"), { value: "1d4", unit: "hours" });
  assert.deepEqual(parseDuration("2 weeks"), { value: 2, unit: "weeks" });
  assert.equal(parseDuration("until cured"), null);
  assert.equal(secondsOf({ value: 6, unit: "rounds" }), 36);
  assert.equal(secondsOf({ value: 1, unit: "days" }), 86400);
  assert.equal(secondsOf({ value: "1d4", unit: "hours" }), null);
  assert.equal(secondsOf(null), null);
  assert.deepEqual(stageConditions("1d4 poison damage, Clumsy 1, and Fatigued"), [
    { slug: "clumsy", value: 1 },
    { slug: "fatigued", value: null },
  ]);
  assert.deepEqual(stageConditions("carrier with no ill effect"), []);
  assert.deepEqual(stageDamage("1d4 poison damage and Off-Guard"), [{ formula: "1d4", type: "poison", persistent: false }]);
  assert.deepEqual(stageDamage("1d6 persistent bleed damage"), [{ formula: "1d6", type: "bleed", persistent: true }]);
  const a = parseAffliction(ARSENIC, { traits: ["poison"] });
  assert.deepEqual(a.save, { dc: 18, stat: "fortitude" });
  assert.deepEqual(a.onset, { value: 10, unit: "minutes" });
  assert.deepEqual(a.max, { value: 5, unit: "minutes" });
  assert.equal(a.stages.length, 3);
  assert.deepEqual(a.stages[1].conditions, [{ slug: "sickened", value: 2 }]);
  assert.deepEqual(a.stages[2].damage, [{ formula: "1d8", type: "poison", persistent: false }]);
  assert.deepEqual(a.noReduce, ["sickened"]);
  const c = parseAffliction(CENTIPEDE, { traits: ["poison"] });
  assert.equal(c.onset, null);
  assert.deepEqual(c.max, { value: 6, unit: "rounds" });
  assert.deepEqual(c.stages[0].duration, { value: 1, unit: "rounds" });
  assert.deepEqual(c.stages[1].conditions, [{ slug: "off-guard", value: null }]);
  assert.deepEqual(c.stages[1].damage.length, 1);
  const p = parseAffliction(PLAGUE, { traits: ["disease"] });
  assert.deepEqual(p.stages[0].duration, { value: "1d4", unit: "hours" });
  assert.equal(p.stages[0].text, "carrier with no ill effect");
  assert.equal(p.stages[4].dead, true);
  assert.equal(p.stages[4].duration, null);
  assert.deepEqual(p.noReduce, ["sickened", "unconscious"]);
  assert.equal(parseAffliction("<p>Frightened 1</p>"), null, "no stages: not an affliction");
  assert.equal(parseAffliction("<p><strong>Stage 2</strong> x</p>"), null);
  assert.equal(isAfflictionItem(["poison"], c), true);
  assert.equal(isAfflictionItem([], c), true);
  assert.equal(isAfflictionItem(["poison"], null), false);
  assert.equal(parseAffliction(CENTIPEDE, { traits: ["virulent"] }).virulent, true);
});
t("afflictions: stages by the rules", () => {
  assert.equal(initialStage(1, 3), 1);
  assert.equal(initialStage(0, 3), 2);
  assert.equal(initialStage(0, 1), 1);
  assert.equal(initialStage(2, 3), 0);
  assert.equal(initialStage(null, 3), 0);
  assert.equal(exposeAgain(1, 1, { maxStage: 3 }), 2);
  assert.equal(exposeAgain(2, 0, { maxStage: 3 }), 3);
  assert.equal(exposeAgain(1, 2, { maxStage: 3 }), 1);
  assert.equal(exposeAgain(1, 0, { maxStage: 3, poison: false }), 1, "a disease doesn't stack");
  assert.equal(exposeAgain(0, 1, { maxStage: 3 }), 0, "in its onset: nothing");
  const m = { maxStage: 3 };
  assert.deepEqual(stageAfterSave(2, 3, m), { stage: 0, passes: 0, ended: true, same: false });
  assert.deepEqual(stageAfterSave(2, 2, m), { stage: 1, passes: 0, ended: false, same: false });
  assert.deepEqual(stageAfterSave(2, 1, m), { stage: 3, passes: 0, ended: false, same: false });
  assert.deepEqual(stageAfterSave(2, 0, m), { stage: 3, passes: 0, ended: false, same: false }, "no higher than the last stage");
  assert.deepEqual(stageAfterSave(3, 1, m), { stage: 3, passes: 0, ended: false, same: true });
  assert.deepEqual(stageAfterSave(1, 2, m), { stage: 0, passes: 0, ended: true, same: false });
  const v = { maxStage: 3, virulent: true };
  assert.deepEqual(stageAfterSave(2, 2, v), { stage: 2, passes: 1, ended: false, same: true }, "virulent: one success isn't enough");
  assert.deepEqual(stageAfterSave(2, 2, { ...v, passes: 1 }), { stage: 1, passes: 0, ended: false, same: false });
  assert.deepEqual(stageAfterSave(2, 3, v), { stage: 1, passes: 0, ended: false, same: false }, "virulent: a critical success only 1");
  assert.deepEqual(stageAfterSave(2, 1, { ...v, passes: 1 }).passes, 0, "a failure breaks the run");
});
t("afflictions: words and the clock", () => {
  const c = parseAffliction(CENTIPEDE, { traits: ["poison"] }),
    p = parseAffliction(PLAGUE, { traits: ["disease"] });
  assert.equal(stageWords(2, c), "stage 2 of 3: 1d4 poison damage and Off-Guard (1 round)");
  assert.equal(stageWords(0, c), "in its onset");
  p.stages[0].rolled = { value: 3, unit: "hours" };
  assert.equal(stageWords(1, p), "stage 1 of 5: carrier with no ill effect (3 hours)");
  assert.equal(
    afflictWords({ kind: "start", name: "Ezren", source: "Giant Centipede Venom", to: 1, aff: c }),
    "Ezren is afflicted by Giant Centipede Venom: stage 1 of 3: 1d4 poison damage (1 round)."
  );
  assert.equal(
    afflictWords({ kind: "start", name: "Ezren", source: "Arsenic", to: 0, aff: { onset: { value: 10, unit: "minutes" } }, onsetStage: 2 }),
    "Ezren is afflicted by Arsenic: onset 10 minutes, then stage 2."
  );
  assert.equal(
    afflictWords({ kind: "save", name: "Goblin", source: "Giant Centipede Venom", from: 1, to: 2, degree: 1, aff: c }),
    "Goblin failed the save against Giant Centipede Venom: up to stage 2 of 3: 1d4 poison damage and Off-Guard (1 round)."
  );
  assert.equal(
    afflictWords({ kind: "save", name: "Goblin", source: "X", from: 1, to: 0, ended: true, degree: 2, aff: c }),
    "Goblin succeeded at the save against X: it ends."
  );
  assert.equal(
    afflictWords({ kind: "save", name: "G", source: "X", from: 2, to: 2, degree: 2, passes: 1, aff: c }),
    "G succeeded at the save against X: stays at stage 2 of 3: 1d4 poison damage and Off-Guard (1 round) (virulent: one more success in a row lowers it)."
  );
  assert.equal(
    afflictWords({ kind: "due", name: "Ezren", source: "X", from: 2, aff: c, stat: "Fortitude" }),
    "X: Ezren's save (Fortitude) for the end of stage 2 of 3."
  );
  assert.equal(
    afflictWords({ kind: "max", name: "Ezren", source: "X", aff: c }),
    "X ran its maximum duration (6 rounds): Ezren is no longer afflicted."
  );
  assert.equal(nextDue({ ...c, stage: 2 }, 100), 106);
  assert.equal(nextDue({ ...c, stage: 0, onsetSeconds: 600 }, 100), 700);
  assert.equal(nextDue({ ...c, stage: 0, onsetSeconds: null }, 100), null);
  assert.equal(nextDue({ ...p, stage: 5 }, 0), null, "the last stage (dead) has no length");
  assert.equal(nextDue({ ...p, stage: 1 }, 0), 10800);
});
t("afflictions: review fixes (test build 2)", () => {
  assert.deepEqual(
    stageDamage("2d6 fire and 1d6 poison damage"),
    [
      { formula: "2d6", type: "fire", persistent: false },
      { formula: "1d6", type: "poison", persistent: false },
    ],
    "mixed types: each read"
  );
  assert.deepEqual(stageDamage("the damage doubles, no damage"), [], "words that aren't types");
  const p = parseAffliction(PLAGUE, { traits: ["disease"] });
  assert.match(stageWords(5, p), /death is the GM's call/, "a stage that kills says it is the GM's call");
  assert.equal(
    afflictWords({ kind: "exposed", name: "Ezren", source: "Giant Centipede Venom", stat: "Fortitude" }),
    "Ezren is hit by Giant Centipede Venom: a Fortitude save against it."
  );
  const f = saveFacts({
    type: "saving-throw",
    dc: { value: 17 },
    statistic: "fortitude",
    outcome: "failure",
    options: ["acm:expose:abc123"],
  });
  assert.deepEqual(f.expose, { card: "abc123" });
  assert.equal(f.afflict, undefined);
});
t("turns: frightened at the end of a turn", () => {
  assert.equal(frightenedDrop({ value: 2 }), 1);
  assert.equal(frightenedDrop({ value: 1 }), 0);
  assert.equal(frightenedDrop({ value: 3, double: true }), 1, "Dwarven Doughtiness: 2 a turn");
  assert.equal(frightenedDrop({ value: 1, double: true }), 0);
  assert.equal(frightenedDrop({ value: 2, min: 1 }), 1);
  assert.equal(frightenedDrop({ value: 1, min: 1 }), null, "never below Minimum Frightened");
  assert.equal(frightenedDrop({ value: 3, min: 2, double: true }), 2);
  assert.equal(frightenedDrop({ value: 2, locked: true }), null, "granted by an effect: left alone");
  assert.equal(frightenedDrop({ value: 0 }), null);
  assert.equal(frightenedDrop({}), null);
});
t("turns: stunned at the start of a turn", () => {
  assert.deepEqual(stunPlan({ stunned: 1 }), { lose: 1, left: 0 });
  assert.deepEqual(stunPlan({ stunned: 2 }), { lose: 2, left: 0 });
  assert.deepEqual(stunPlan({ stunned: 5 }), { lose: 3, left: 2 }, "at most what it regains");
  assert.deepEqual(stunPlan({ stunned: 5, quickened: true }), { lose: 4, left: 1 });
  assert.deepEqual(stunPlan({ stunned: 3, minion: true }), { lose: 2, left: 1 });
  assert.equal(stunPlan({ stunned: null }), null, "a stunned with a duration is left to it");
  assert.equal(stunPlan({ stunned: 0 }), null);
  const f = stunFlag("c1", 3, 2);
  assert.deepEqual(f, { combat: "c1", round: 3, reducedBy: 2 });
  assert.equal(stunReduced(f, "c1", 3), 2);
  assert.equal(stunReduced(f, "c1", 4), 0);
  assert.equal(stunReduced(f, "c2", 3), 0);
  assert.equal(stunReduced(null, "c1", 3), 0);
  assert.equal(stunWords("Goblin", { lose: 2, left: 0 }), "Goblin is stunned: loses 2 actions this turn, and is no longer stunned.");
  assert.equal(stunWords("Goblin", { lose: 3, left: 2 }), "Goblin is stunned: loses 3 actions this turn (stunned 5 → 2).");
  assert.equal(stunWords("Ezren", { lose: 1, left: 1 }), "Ezren is stunned: loses 1 action this turn (stunned 2 → 1).");
});
t("turns: persistent damage and healing cards", () => {
  const pd = [{ instances: [{ persistent: true, options: { evaluatePersistent: true } }] }];
  assert.equal(isPersistentDamage(pd, "Actor.a.Item.b"), true);
  assert.equal(isPersistentDamage(pd, "Scene.s.Token.t.Actor.a.Item.b"), true);
  assert.equal(
    isPersistentDamage([{ instances: [{ persistent: true, options: {} }] }], "Actor.a.Item.b"),
    false,
    "a Strike's persistent part, not yet rolled to apply"
  );
  assert.equal(isPersistentDamage(pd, "Actor.a"), false);
  assert.equal(isPersistentDamage([], "Actor.a.Item.b"), false);
  assert.equal(isPersistentDamage(null, null), false);
  const heal = [{ kinds: new Set(["healing"]) }];
  assert.equal(isPersistentHealing(heal, "<p>Fast Healing: received 5</p>", ["Fast Healing: received"]), true);
  assert.equal(isPersistentHealing(heal, "Heal", ["Fast Healing: received"]), false);
  assert.equal(isPersistentHealing([{ kinds: new Set(["damage"]) }], "Fast Healing: received", ["Fast Healing: received"]), false);
});
t("turns: the Workbench settings taken over", () => {
  assert.deepEqual(WORKBENCH_PARTS.turns.world, [
    "autoReduceStunned",
    "applyPersistentDamage",
    "applyPersistentDamageRecoveryRoll",
    "applyPersistentHealing",
  ]);
  assert.deepEqual(WORKBENCH_PARTS.turns.client, ["decreaseFrightenedConditionEachTurn"]);
  assert.equal(offValue(true), false);
  assert.equal(isOn(true), true);
  assert.equal(isOn(false), false);
  assert.equal(isOn("no"), false);
  assert.equal(isOn("none"), false);
  assert.equal(isOn("noForCharacters"), false);
  assert.equal(isOn("addForCharacters"), true);
  assert.equal(isOn(undefined), false);
});
t("dying: who goes dying, and what a hit says", () => {
  assert.equal(D.goesDying("character"), true);
  assert.equal(D.goesDying("familiar"), true);
  assert.equal(D.goesDying("npc"), false);
  /* 0.9.0 (cm-7): a creature the GM marked gets the dying rules; any other dies, or is knocked out by nonlethal damage */
  assert.equal(D.goesDying("npc", { marked: true }), true);
  assert.equal(D.goesDying("npc", { marked: false }), false);
  assert.equal(D.enemyAtZero({}), "dies");
  assert.equal(D.enemyAtZero({ undead: true }), "destroyed");
  assert.equal(D.enemyAtZero({ construct: true }), "destroyed");
  assert.equal(D.enemyAtZero({ nonlethal: true }), "ko");
  assert.equal(D.enemyAtZero({ nonlethal: true, unconscious: true }), null);
  assert.equal(D.enemyAtZero({ dead: true }), null);
  assert.equal(D.enemyAtZero({ unconscious: true }), "dies"); /* knocked out, then a lethal blow */
  assert.equal(D.enemyAtZero({ nonlethal: true, undead: true }), "ko");
  assert.equal(D.dyingWords({ kind: "enemy", name: "Goblin", how: "dies" }), "Goblin is reduced to 0 HP and dies.");
  assert.equal(D.dyingWords({ kind: "enemy", name: "Zombie", how: "destroyed" }), "Zombie is reduced to 0 HP and is destroyed.");
  assert.equal(
    D.dyingWords({ kind: "enemy", name: "Zombie", how: "destroyed", instant: "PF2e's instant death" }),
    "Zombie is reduced to 0 HP and is destroyed."
  );
  assert.match(
    D.dyingWords({ kind: "enemy", name: "Goblin", how: "ko" }),
    /^Goblin is knocked out by nonlethal damage: unconscious at 0 HP, not dying\. Goblin comes to at 1 HP after 10 minutes or more/
  );
  assert.equal(D.dyingWords({ kind: "woke", name: "Bo" }), "Bo takes damage and wakes up: no longer unconscious.");
  assert.equal(D.dyingWords({ kind: "woke", name: "Bo", healed: true }), "Bo is healed and wakes up: no longer unconscious.");
  assert.deepEqual(D.hitFacts(["check:outcome:critical-success", "item:trait:agile"]), { crit: true, nonlethal: false });
  assert.deepEqual(D.hitFacts(["check:outcome:critical-failure"]), { crit: true, nonlethal: false }, "its own critical failure");
  assert.deepEqual(D.hitFacts(["item:trait:nonlethal"]), { crit: false, nonlethal: true });
  assert.deepEqual(D.hitFacts(["nonlethal"]), { crit: false, nonlethal: true });
  assert.deepEqual(D.hitFacts(null), { crit: false, nonlethal: false });
  assert.equal(D.hpChange({ updates: [{ path: "system.attributes.hp.value", value: 7 }] }), 7);
  assert.equal(D.hpChange({ updates: [{ path: "system.attributes.hp.temp", value: 3 }] }), null);
  assert.equal(D.hpChange(null), null);
});
t("dying: a damage card's words", () => {
  const lines = {
    none: [
      "<actor>{actor}</actor> takes no damage.",
      "<actor>{actor}</actor> is unscathed, their shield completely absorbing {absorbedDamage} damage.",
      "<actor>{actor}</actor> starts taking {persistentDamages}.",
    ],
    instant: ["The death effect immediately kills them.", "The massive damage immediately kills them."],
  };
  assert.equal(D.damageWords('<p><span class="target-name">Bo</span> takes 0 damage.</p>', lines), "hit");
  assert.equal(D.damageWords("<p><span>Bo</span> takes no damage.</p>", lines), "none");
  assert.equal(D.damageWords("<p>Bo is unscathed, their shield completely absorbing 5 damage.</p>", lines), "none");
  assert.equal(D.damageWords("<p>Bo starts taking 1d6 persistent fire damage.</p>", lines), "none");
  assert.equal(D.damageWords("<p>Bo takes 30 damage. The massive damage immediately kills them.</p>", lines), "instant");
  /* code review CM-5 (0.13.4): a line with only short fixed parts matches nothing (it matched every card before) */
  assert.equal(D.damageWords("Goblin takes 5 damage.", { instant: ["{a} {b}"], none: [] }), "hit");
  assert.equal(D.damageWords("Goblin takes 5 damage.", { none: ["{name}: 0"] }), "hit");
});
t("guard: card data a player's page may not write (CMS-1)", () => {
  assert.deepEqual(forgedKeys({ targets: [], dealt: 3, handled: true, ask: {} }), []);
  assert.deepEqual(forgedKeys({ targets: [], buff: { rows: [] }, "-=lowering": null }), ["buff", "lowering"]);
  assert.deepEqual(forgedKeys(null), []);
  assert.deepEqual(forgedKeys("x"), []);
  assert.ok(PLAYER_KEYS.includes("ask") && !PLAYER_KEYS.includes("trigger"));
  /* 0.13.5: the old per-feature request keys are gone (one request, `ask`) */
  for (const k of ["counterAsk", "reliefPick", "helpAsk", "spellEndAsk", "lowerPick"]) assert.deepEqual(forgedKeys({ [k]: {} }), [k]);
});
t("guard: creature flags and the record of what a GM wrote (CMS-1's gap, 0.13.5)", () => {
  assert.deepEqual(forgedActorKeys({ lastReduce: {}, suppressed: [], running: [] }), ["lastReduce", "suppressed"]);
  assert.deepEqual(forgedActorKeys({ "-=lastFirstAid": null }), ["lastFirstAid"]);
  assert.deepEqual(forgedActorKeys(null), []);
  for (const k of ["lastAfter", "lastReduce", "lastFirstAid", "lastRecovery", "lastManeuver", "lastSpellSave", "lastStrike", "suppressed"])
    assert.ok(ACTOR_KEYS.includes(k), k);
  /* canonical: key order never changes the text; undefined is left out */
  assert.equal(canonical({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } }), canonical({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
  assert.equal(canonical({ a: undefined, b: 2 }), '{"b":2}');
  assert.notEqual(canonical({ a: [1, 2] }), canonical({ a: [2, 1] }));
  /* guardedPart keeps only the named keys */
  assert.deepEqual(guardedPart({ buff: { rows: [] }, targets: [1], dealt: 2 }, ["buff"]), { buff: { rows: [] } });
  assert.deepEqual(guardedPart(undefined, ["x"]), {});
  /* judge: nothing guarded is fine; a fingerprint the record knows is fine; any other is stripped */
  assert.deepEqual(judge({}, "f1", undefined), { verdict: "ok", keys: [] });
  assert.deepEqual(judge({ buff: {} }, "f1", "f1"), { verdict: "ok", keys: ["buff"] });
  assert.deepEqual(judge({ buff: {} }, "f2", "f1"), { verdict: "strip", keys: ["buff"] });
  assert.deepEqual(judge({ buff: {} }, "f2", undefined), { verdict: "strip", keys: ["buff"] });
  /* the plain-JavaScript SHA-256 against Node's, and the fingerprint (same data in any key order, same answer) */
  for (const t of ["", "abc", "a".repeat(1000), "héllo ✓ " + "x".repeat(63), "y".repeat(55), "y".repeat(56), "y".repeat(64)])
    assert.equal(sha256(t), createHash("sha256").update(t).digest("hex"), `length ${t.length}`);
  assert.equal(fingerprint({ b: [1], a: { y: 1, x: 2 } }), fingerprint({ a: { x: 2, y: 1 }, b: [1] }));
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
  assert.equal(fingerprint({ a: 1 }).length, 24);
  for (const k of OLD_REQUEST_KEYS) assert.ok(!PLAYER_KEYS.includes(k), k);
});
t("outside names: one list, each with its feature (CM-4, 0.13.5)", () => {
  assert.ok(OUTSIDE.length >= 15);
  for (const e of OUTSIDE) {
    assert.ok(["uuid", "slug", "roll", "api", "source"].includes(e.kind), e.id);
    assert.ok(e.id && e.feature && e.what, e.id);
  }
  assert.equal(new Set(OUTSIDE.map(e => e.id)).size, OUTSIDE.length);
  assert.ok(OUTSIDE.some(e => e.kind === "source" && e.id === "finePowder"));
  assert.ok(OUTSIDE.some(e => e.kind === "uuid" && e.choiceSet));
  assert.ok(
    OUTSIDE.filter(e => e.kind === "uuid").every(e => /^Compendium\.pf2e\.[\w-]+\.Item\.\w{16}$/.test(e.id)),
    "every uuid well formed"
  );
  assert.deepEqual(outsideWords([{ id: "x", feature: "f", what: "w" }]), ["w (x), for f"]);
});
t("common constants and words (CM-8, 0.13.5)", () => {
  assert.equal(COMMON.num("two"), 2);
  assert.equal(COMMON.num("Two"), 2);
  assert.equal(COMMON.num("12"), 12);
  assert.equal(COMMON.num("many"), null);
  assert.equal(COMMON.cap("frightened"), "Frightened");
  assert.equal(COMMON.capSlug("off-guard"), "Off guard");
  assert.equal(COMMON.cap(null), "");
  for (const s of ["doomed", "wounded", "frightened"]) assert.ok(COMMON.VALUED.has(s), s);
  assert.equal(COMMON.REROLL_WITHIN, 300000);
  assert.ok(COMMON.MAGIC.has("occult"));
});
t("dying: knocked out, hurt, recovery", () => {
  assert.deepEqual(D.knockOut({}), { dying: 1, dead: false, unconscious: false });
  assert.deepEqual(D.knockOut({ crit: true, wounded: 1 }), { dying: 3, dead: false, unconscious: false });
  assert.deepEqual(D.knockOut({ crit: true, wounded: 2 }), { dying: 4, dead: true, unconscious: false });
  assert.deepEqual(D.knockOut({ wounded: 1, max: 2 }), { dying: 2, dead: true, unconscious: false }, "doomed 2");
  assert.deepEqual(D.knockOut({ nonlethal: true, crit: true, wounded: 3 }), { dying: 0, dead: false, unconscious: true });
  assert.deepEqual(D.hurtWhileDying({ dying: 1 }), { dying: 2, dead: false });
  assert.deepEqual(D.hurtWhileDying({ dying: 2, crit: true }), { dying: 4, dead: true });
  assert.deepEqual(D.hurtWhileDying({ dying: 2, max: 3 }), { dying: 3, dead: true });
  assert.equal(D.recoveryStep("criticalSuccess"), -2);
  assert.equal(D.recoveryStep("failure"), 1);
  assert.equal(D.recoveryStep("x"), 0);
  assert.deepEqual(D.afterRecovery({ dying: 1, outcome: "success" }), { dying: 0, dead: false, stable: true });
  assert.deepEqual(D.afterRecovery({ dying: 3, outcome: "criticalSuccess" }), { dying: 1, dead: false, stable: false });
  assert.deepEqual(D.afterRecovery({ dying: 2, outcome: "criticalFailure" }), { dying: 4, dead: true, stable: false });
  assert.deepEqual(D.afterRecovery({ dying: 2, outcome: "failure", max: 3 }), { dying: 3, dead: true, stable: false });
});
t("dying: recovery cards", () => {
  assert.equal(D.isRecoveryCard({ pf2e: { modifierName: "dying-recovery", context: { type: "flat-check" } } }), true);
  assert.equal(D.isRecoveryCard({ pf2e: { context: { type: "flat-check", domains: ["dying-recovery-check", "flat-check"] } } }), true);
  assert.equal(D.isRecoveryCard({ pf2e: { modifierName: "persistent", context: { type: "flat-check", domains: ["flat-check"] } } }), false);
  assert.equal(D.isRecoveryCard(null), false);
  assert.equal(D.dyingAtRoll(["self:condition:dying", "self:condition:dying:2"]), 2);
  assert.equal(D.dyingAtRoll([]), null);
});
t("dying: feats", () => {
  assert.equal(D.sparedWounded(["numb-to-death", "bounce-back"], []), "numb");
  assert.equal(D.sparedWounded(["numb-to-death", "bounce-back"], ["numb-to-death-used"]), "bounce");
  assert.equal(D.sparedWounded(["bounce-back"], ["bounce-back-used"]), null);
  assert.equal(D.sparedWounded([], []), null);
  assert.deepEqual(D.ferocity(["orc-ferocity"], [], { level: 3 }), { hours: 24, temp: null, rampaging: false });
  assert.deepEqual(D.ferocity(["orc-ferocity", "incredible-ferocity", "undying-ferocity"], [], { level: 5, temp: 2 }), {
    hours: 1,
    temp: 5,
    rampaging: false,
  });
  assert.equal(D.ferocity(["orc-ferocity"], ["orc-ferocity-used"]), null);
  assert.equal(D.ferocity([], []), null);
  const e = D.usedEffect("x-used", "X (used)", "i.webp", 1);
  assert.equal(e.system.slug, "x-used");
  assert.deepEqual(e.system.duration, { value: 1, unit: "hours", sustained: false, expiry: "turn-start" });
});
t("dying: initiative and held items", () => {
  assert.equal(D.initiativeBefore(15, [20, 10, 3]), 17.5);
  assert.equal(D.initiativeBefore(15, [10]), 16);
  assert.equal(D.initiativeBefore(15, [15, 12]), 16, "a tie isn't higher");
  assert.deepEqual(
    D.heldItems([
      { id: "a", held: true, type: "weapon", traits: [] },
      { id: "b", held: true, type: "shield", traits: [] },
      { id: "c", held: true, type: "weapon", traits: ["free-hand"] },
      { id: "d", held: false, type: "weapon" },
    ]),
    { drop: ["a"], stow: ["b", "c"] }
  );
});
t("dying: card words", () => {
  assert.equal(D.dyingWords({ kind: "knockout", name: "Bo", dying: 2, crit: true }), "Bo is knocked out: dying 2 (a critical).");
  assert.equal(
    D.dyingWords({ kind: "knockout", name: "Bo", dying: 2, woundedFrom: 1, moved: "Goblin" }),
    "Bo is knocked out: dying 2, with wounded 1. Bo's initiative moves to just before Goblin."
  );
  assert.equal(
    D.dyingWords({ kind: "knockout", name: "Bo", dying: 1, items: "Longsword", kept: "Wooden Shield", moved: true }),
    "Bo is knocked out: dying 1. Drops Longsword. Wooden Shield stays strapped on. Bo's initiative moves to just before the creature whose turn it was."
  );
  assert.equal(
    D.dyingWords({ kind: "dropped", name: "Bo", items: null, kept: "Buckler" }),
    "Bo falls unconscious. Buckler stays strapped on."
  );
  assert.equal(
    D.dyingWords({ kind: "knockout", name: "Bo", nonlethal: true }),
    "Bo is knocked out by nonlethal damage: unconscious at 0 HP, not dying."
  );
  assert.equal(D.dyingWords({ kind: "knockout", name: "Bo", dying: 4, dead: true }), "Bo is knocked out and dies: dying 4 is the limit.");
  assert.equal(D.dyingWords({ kind: "hurt", name: "Bo", from: 1, dying: 2 }), "Bo takes damage while dying: dying 1 → 2.");
  assert.equal(
    D.dyingWords({ kind: "recovery", name: "Bo", outcome: "success", from: 1, stable: true, wounded: 1, woundedFrom: 0 }),
    "Bo's recovery check: success. No longer dying, still unconscious at 0 HP. Wounded 1."
  );
  assert.equal(
    D.dyingWords({ kind: "recovery", name: "Bo", outcome: "failure", from: 1, dying: 2 }),
    "Bo's recovery check: failure. Dying 1 → 2."
  );
  assert.equal(
    D.dyingWords({ kind: "healed", name: "Bo", hp: 6, from: 2, wounded: 1, woundedFrom: 1, spared: "numb" }),
    "Bo is back up at 6 HP: no longer dying. Numb to Death: no wounded (once a day)."
  );
  assert.equal(
    D.dyingWords({ kind: "turn", name: "Bo", dying: 2, dc: 12 }),
    "Bo is dying 2: a recovery check (DC 12) at the start of the turn."
  );
});
t("dying: the Workbench settings taken over", () => {
  assert.ok(WORKBENCH_PARTS.dying.world.includes("autoGainDyingAtZeroHP") && WORKBENCH_PARTS.dying.world.includes("enableAutomaticMove"));
  assert.ok(!WORKBENCH_PARTS.dying.world.includes("autoGainDyingIgnoresTargeting"));
  assert.deepEqual(WORKBENCH_PARTS.dying.client, ["handleDyingRecoveryRoll"]);
  assert.equal(offValue("addWoundedLevelForCharacters", "autoGainDyingAtZeroHP"), "no");
  assert.equal(offValue("reaching0HPCharactersOnly", "enableAutomaticMove"), "noAutomation");
  assert.equal(offValue("all", "handleDyingRecoveryRollAllow"), "none");
  assert.equal(offValue(true, "giveWoundedWhenDyingRemoved"), false);
  for (const [k, v] of [
    ["enableAutomaticMove", "reaching0HPCharactersOnly"],
    ["handleDyingRecoveryRollAllow", "all"],
    ["autoRemoveDyingAtGreaterThanZeroHP", "removeForCharacters"],
  ]) {
    assert.equal(isOn(v), true);
    assert.equal(isOn(offValue(v, k)), false);
  }
});
/* 0.10.0: basic actions and fascinated */
t("maneuver: which action a card is", () => {
  const card = (type, options) => ({ flags: { pf2e: { context: { type, options } } } });
  assert.equal(M.maneuverKind(card("skill-check", ["action:grapple", "target:signature:x"])), "grapple");
  assert.equal(M.maneuverKind(card("skill-check", ["action:escape", "action:escape:acrobatics"])), "escape");
  assert.equal(M.maneuverKind(card("skill-check", ["action:demoralize"])), null);
  assert.equal(M.maneuverKind(card("damage-roll", ["action:trip"])), null);
  assert.equal(M.maneuverKind({ flags: {} }), null);
  assert.equal(M.maneuverKind(null), null);
});
t("maneuver: results by the rules", () => {
  const R = M.maneuverResult;
  assert.deepEqual(R("grapple", 3), { grip: "restrained" });
  assert.deepEqual(R("grapple", 2), { grip: "grabbed" });
  assert.deepEqual(R("grapple", 1), {});
  assert.deepEqual(R("grapple", 1, { held: true }), { release: true });
  assert.deepEqual(R("grapple", 0), { release: false, gmChoice: true });
  assert.deepEqual(R("grapple", 0, { held: true }), { release: true, gmChoice: true });
  assert.deepEqual(R("trip", 3), { targetProne: true, damage: "1d6[bludgeoning]" });
  assert.deepEqual(R("trip", 2), { targetProne: true });
  assert.deepEqual(R("trip", 1), {});
  assert.deepEqual(R("trip", 0), { selfProne: true });
  assert.deepEqual(R("shove", 3), {});
  assert.deepEqual(R("shove", 0), { selfProne: true });
  assert.deepEqual(R("disarm", 3), { drop: true });
  assert.deepEqual(R("disarm", 2), { weakened: true });
  assert.deepEqual(R("disarm", 1), {});
  assert.deepEqual(R("disarm", 0), { selfOffGuard: true });
  assert.deepEqual(R("feint", 3), { feint: "crit" });
  assert.deepEqual(R("feint", 2), { feint: "next" });
  assert.deepEqual(R("feint", 1), {});
  assert.deepEqual(R("feint", 0), { feint: "self" });
  assert.deepEqual(R("escape", 3), { free: true });
  assert.deepEqual(R("escape", 2), { free: true });
  assert.deepEqual(R("escape", 1), {});
  assert.deepEqual(R("escape", 0), { noEscape: true });
  assert.deepEqual(R("grapple", null), {});
  assert.deepEqual(R("nothing", 3), {});
});
t("maneuver: which turn ends a held-over effect", () => {
  assert.deepEqual(M.endsOn("A", "end", { now: "A" }), {
    by: "A",
    when: "end",
    skip: 1,
  }); /* the end of your NEXT turn, made on your turn */
  assert.deepEqual(M.endsOn("A", "end", { now: "A", current: true }), { by: "A", when: "end", skip: 0 }); /* your current turn */
  assert.deepEqual(M.endsOn("A", "end", { now: "B" }), { by: "A", when: "end", skip: 0 });
  assert.deepEqual(M.endsOn("A", "start", { now: "A" }), { by: "A", when: "start", skip: 0 });
  const e = { by: "A", when: "end", skip: 1, combat: "c" };
  assert.equal(M.turnEdgeEnds(e, { tokenId: "A", when: "end", combat: "c" }), "count");
  assert.equal(M.turnEdgeEnds({ ...e, skip: 0 }, { tokenId: "A", when: "end", combat: "c" }), "end");
  assert.equal(M.turnEdgeEnds(e, { tokenId: "B", when: "end", combat: "c" }), null);
  assert.equal(M.turnEdgeEnds(e, { tokenId: "A", when: "start", combat: "c" }), null);
  assert.equal(M.turnEdgeEnds(e, { tokenId: "A", when: "end", combat: "d" }), null);
  assert.equal(M.turnEdgeEnds(null, { tokenId: "A", when: "end" }), null);
});
t("fascinated ends on a hostile action against you or an ally", () => {
  const cs = [
    { id: "p1", alliance: "party", fascinated: true },
    { id: "p2", alliance: "party", fascinated: true },
    { id: "m1", alliance: "opposition", fascinated: true },
    { id: "n1", alliance: null, fascinated: true },
    { id: "p3", alliance: "party", fascinated: false },
  ];
  assert.deepEqual(M.fascinationEnds({ by: "m1", against: [{ id: "p3", alliance: "party" }] }, cs), ["p1", "p2"]);
  assert.deepEqual(M.fascinationEnds({ by: "p1", against: [{ id: "m1", alliance: "opposition" }] }, cs), ["m1"]);
  assert.deepEqual(M.fascinationEnds({ by: "p1", against: [{ id: "n1", alliance: null }] }, cs), ["n1"]); /* a neutral: only itself */
  assert.deepEqual(M.fascinationEnds({ by: "p1", against: [{ id: "p1", alliance: "party" }] }, cs), []); /* never its own doing */
  assert.deepEqual(M.fascinationEnds({ by: null, against: [] }, cs), []);
  /* 0.14.10 (TF-28): the save that fascinated it, and an ally's save against the same casting, don't end it; another ability's does */
  const leer = [{ id: "p1", alliance: "party", fascinated: true, from: "Leer" }, { id: "p2", alliance: "party", fascinated: true, from: null }];
  assert.deepEqual(M.fascinationEnds({ by: "m1", against: [{ id: "p1", alliance: "party" }], of: "Leer" }, leer), ["p2"]);
  assert.deepEqual(M.fascinationEnds({ by: "m1", against: [{ id: "p3", alliance: "party" }], of: "Leer" }, leer), ["p2"]);
  assert.deepEqual(M.fascinationEnds({ by: "m1", against: [{ id: "p1", alliance: "party" }], of: "Breath" }, leer), ["p1", "p2"]);
  assert.deepEqual(M.fascinationEnds({ by: "m1", against: [{ id: "p1", alliance: "party" }] }, leer), ["p1", "p2"]);
  assert.equal(M.hostileCheck(["action:trip"]), true);
  assert.equal(M.hostileCheck(["action:demoralize"]), true);
  assert.equal(M.hostileCheck(["action:treat-wounds"]), false);
  assert.equal(M.hostileCheck(["action:escape"]), false);
});
t("maneuver words", () => {
  const w = M.maneuverWords([
    { state: "grip", name: "Goblin", by: "Hero", what: "grabbed" },
    { state: "prone", name: "Orc", hidden: true },
    { state: "choice", name: "Goblin", by: "Hero" },
  ]);
  assert.equal(w[0], "Goblin is grabbed by Hero until the end of Hero's next turn, unless Hero moves or Goblin Escapes.");
  assert.equal(w.length, 3);
  assert.equal(M.maneuverWords([{ state: "prone", name: "Orc", hidden: true }], { gm: false }).length, 0);
  assert.deepEqual(M.maneuverWords([], { undone: true }), ["Basic action results: undone by the GM."]);
  assert.match(M.maneuverWords([{ state: "feint-self", name: "Goblin", by: "Hero" }])[0], /^Hero is off-guard to Goblin's melee attacks/);
});

/* 0.12.0 (cm-8): abilities that fire when their creature takes damage, read from the compendium's own texts (tools/test/fixtures/
   damage-triggers.json: 18 abilities exactly as PF2e 8.7.2 holds them, sha256 5b9b5431... checked against the live compendium) */
const TFX = JSON.parse(readFileSync(new URL("./fixtures/damage-triggers.json", import.meta.url), "utf8"));
const ab = (actor, item) => {
  const f = TFX.find(x => x.actor === actor && x.item === item);
  return T.readAbility({ html: f.html, actionType: f.actionType, names: [actor] });
};
t("trigger fixtures: the live texts, untouched", () => {
  assert.equal(TFX.length, 18);
});
t("Diseased Pustules: piercing or slashing, a basic Reflex splash on adjacent creatures, nothing left to the GM", () => {
  const r = ab("Festrog", "Diseased Pustules");
  assert.deepEqual(r.trigger.types, ["piercing", "slashing"]);
  assert.equal(r.trigger.crit, false);
  assert.equal(r.gm, false);
  assert.deepEqual(r.auto, [
    { kind: "splash", reach: 5, damage: [{ formula: "1d4", type: "poison" }], save: { stat: "reflex", dc: 14 }, options: [] },
  ]);
  /* a renamed token still reads as itself; another creature's subject never does */
  assert.ok(T.readAbility({ html: TFX[0].html, actionType: "passive", names: ["Festrog 2"] }));
  assert.equal(T.readAbility({ html: TFX[0].html, actionType: "passive", names: ["Ghoul"] }), null);
  assert.equal(T.readAbility({ html: TFX[0].html, actionType: "action", names: ["Festrog"] }), null);
});
t("Spewing Bile: the splash runs and the lost abilities are the GM's", () => {
  const r = ab("Penanggalan", "Spewing Bile");
  assert.deepEqual(r.trigger.types, ["slashing"]);
  assert.equal(r.auto[0].save.stat, "fortitude");
  assert.equal(r.auto[0].save.dc, 19);
  assert.equal(r.gm, true);
  assert.deepEqual(r.auto[0].damage, [{ formula: "2d10", type: "poison" }]);
});
t("on itself: a condition, a creature effect, persistent damage", () => {
  assert.deepEqual(ab("Shriezyx", "Pyrophobia").auto, [{ kind: "condition", slug: "frightened", value: 1, duration: null }]);
  assert.equal(ab("Shriezyx", "Pyrophobia").gm, false);
  const k = ab("Krooth", "Pain Frenzy");
  assert.equal(k.trigger.crit, true);
  assert.equal(k.trigger.types, null);
  assert.deepEqual(k.auto, [{ kind: "effect", uuid: "Compendium.pf2e.bestiary-effects.Item.tJx9B2e3AET6PbJD", name: "Pain Frenzy" }]);
  assert.equal(k.gm, false);
  const z = ab("Zyss Serpentfolk", "Thin of Blood");
  assert.deepEqual(z.trigger.types, ["bludgeoning", "piercing", "slashing"]);
  assert.equal(z.trigger.crit, true);
  assert.deepEqual(z.auto, [{ kind: "persistent", formula: "1d4", type: "bleed" }]);
  assert.equal(z.gm, true); /* its -2 to flat checks is the GM's */
  const c = ab("Coarti", "Blood Contract");
  assert.equal(c.trigger.trait, "holy");
  assert.deepEqual(
    c.auto.map(x => x.kind),
    ["persistent"]
  );
  assert.equal(c.gm, true); /* dazzled "as long as" */
  const w = ab("Combusted", "Water Vulnerability");
  assert.equal(w.trigger.trait, "water");
  assert.deepEqual(w.auto, [{ kind: "condition", slug: "stunned", value: 1, duration: null }]);
});
t("left to the GM: a split, an aimed cone, a save that isn't basic, a flat check first, an aura that grows, a cloud", () => {
  for (const [a, i] of [
    ["Carnivorous Blob", "Split"],
    ["Ouroboros", "Sanguine Spray"],
    ["Star Archon", "Blinding Soul"],
    ["Rocketeer", "Fuel Tank Vulnerability"],
    ["Remorhaz", "Heat"],
    ["Drakauthix", "Obscuring Spores"],
  ]) {
    const r = ab(a, i);
    assert.ok(r, `${a}'s ${i} is read`);
    assert.equal(r.auto.length, 0, `${a}: nothing automatic`);
    assert.equal(r.gm, true);
  }
  assert.equal(ab("Drakauthix", "Obscuring Spores").trigger.min, 10);
  assert.equal(ab("Remorhaz", "Heat").trigger.enemy, true);
  assert.equal(ab("Carnivorous Blob", "Split").trigger.attack, true);
  assert.deepEqual(ab("Rocketeer", "Fuel Tank Vulnerability").trigger.types, ["piercing", "fire"]);
  const s = ab("Shambler", "Electric Surge");
  assert.equal(s.trigger.would, true);
  assert.equal(s.gm, true);
  assert.equal(s.auto[0].kind, "effect");
});
t("not a trigger on the creature itself: another creature takes it, an action, an affliction's victim", () => {
  assert.equal(ab("Carnivorous Blob", "Carnivorous Blob Acid"), null);
  assert.equal(ab("Living Graffiti (Blood)", "Absorb Blood"), null);
  assert.equal(ab("Augnagar", "Rotting Curse"), null);
  assert.equal(ab("Hell Hound", "Hellfire Breath"), null);
});
t("a blow sets it off or not", () => {
  const pus = ab("Festrog", "Diseased Pustules").trigger;
  assert.equal(T.setsOff(pus, { types: ["slashing"], total: 7 }), true);
  assert.equal(T.setsOff(pus, { types: ["fire", "piercing"], total: 9 }), true);
  assert.equal(T.setsOff(pus, { types: ["fire"], total: 9 }), false);
  assert.equal(T.setsOff(pus, { types: ["slashing"], total: 0, none: true }), false); /* resisted to nothing */
  const k = ab("Krooth", "Pain Frenzy").trigger;
  assert.equal(T.setsOff(k, { types: ["slashing"], crit: false }), false);
  assert.equal(T.setsOff(k, { types: ["fire"], crit: true }), true);
  const d = ab("Drakauthix", "Obscuring Spores").trigger;
  assert.equal(T.setsOff(d, { types: ["slashing", "fire"], perType: { slashing: 9, fire: 20 } }), false);
  assert.equal(T.setsOff(d, { types: ["slashing"], perType: { slashing: 10 } }), true);
  const sh = ab("Shambler", "Electric Surge").trigger;
  assert.equal(T.setsOff(sh, { types: ["electricity"], none: true }), true); /* "would take": even when its immunity stops it */
  const rem = ab("Remorhaz", "Heat").trigger;
  assert.equal(T.setsOff(rem, { types: ["fire"], enemy: true }), true);
  assert.equal(T.setsOff(rem, { types: ["fire"], enemy: null }), false);
  const co = ab("Coarti", "Blood Contract").trigger;
  assert.equal(T.setsOff(co, { types: ["slashing"], traits: ["holy"] }), true);
  assert.equal(T.setsOff(co, { types: ["slashing"], traits: [] }), false);
  assert.equal(T.setsOff(ab("Carnivorous Blob", "Split").trigger, { types: ["piercing"], attack: false }), false);
  /* live test 0.12.0: an attack that "would deal" slashing sets Split off even though the ooze is immune and took none */
  assert.equal(ab("Carnivorous Blob", "Split").trigger.would, true);
  assert.equal(
    T.setsOff(ab("Carnivorous Blob", "Split").trigger, {
      types: [],
      rawTypes: ["slashing"],
      perType: { slashing: 6 },
      total: 6,
      attack: true,
    }),
    true
  );
  assert.equal(T.setsOff(null, { types: ["fire"] }), false);
});
t("the fallback reading from a card's roll options", () => {
  const d = T.dealtFromOptions(["item:damage:type:slashing", "check:outcome:critical-success", "item:trait:holy", "action:strike"]);
  assert.deepEqual(d.types, ["slashing"]);
  assert.equal(d.crit, true);
  assert.deepEqual(d.traits, ["holy"]);
  assert.equal(d.attack, true);
  assert.deepEqual(T.dealtFromOptions([]).types, []);
});
t("links read with their brackets balanced", () => {
  assert.deepEqual(T.damageParts("(2d12+13)[slashing]"), [{ formula: "2d12+13", type: "slashing", persistent: false }]);
  assert.deepEqual(T.damageParts("17[piercing],5[poison]"), [
    { formula: "17", type: "piercing", persistent: false },
    { formula: "5", type: "poison", persistent: false },
  ]);
  assert.deepEqual(T.damageParts("1d4[persistent,bleed]"), [{ formula: "1d4", type: "bleed", persistent: true }]);
  assert.deepEqual(T.checkOf("fortitude|dc:19|basic|options:area-effect"), {
    stat: "fortitude",
    dc: 19,
    basic: true,
    options: ["area-effect"],
  });
  assert.equal(
    T.wordsOf(TFX[0].html),
    "Whenever the festrog takes piercing or slashing damage, creatures adjacent to the festrog take 1d4 poison damage (DC 14 basic Reflex save)."
  );
  assert.equal(T.reachOf("@Template[type:emanation|distance:20]", ""), 20);
  assert.equal(T.reachOf("@Template[cone|distance:15]", ""), "aimed");
  assert.equal(T.reachOf("", "creatures within 30 feet"), 30);
});
t("basic save shares and the card's words", () => {
  assert.deepEqual([0, 1, 2, 3].map(T.basicMultiplier), [2, 1, 0.5, 0]);
  const c = {
    name: "Festrog",
    ability: "Diseased Pustules",
    took: "slashing",
    parts: [{ kind: "splash", reach: 5, damage: [{ formula: "1d4", type: "poison" }], total: 3, save: { stat: "reflex", dc: 14 } }],
    rows: [
      { name: "Hero", state: "waiting" },
      { name: "Goblin", state: "saved", degree: 2, amount: 1, hidden: true },
      { name: "Orc", state: "saved", degree: 3, amount: 0 },
    ],
    done: [],
    gm: false,
  };
  assert.deepEqual(T.triggerWords(c), [
    "Festrog's Diseased Pustules: it took slashing damage.",
    "3 poison damage (1d4) to each creature adjacent, basic DC 14 Reflex save.",
    "Hero: to roll the save.",
    "Goblin: success, 1 damage.",
    "Orc: critical success, no damage.",
  ]);
  const pl = T.triggerWords(c, { gm: false, showDC: false });
  assert.equal(pl[1], "3 poison damage (1d4) to each creature adjacent, basic Reflex save.");
  assert.ok(!pl.some(w => w.startsWith("Goblin")));
  assert.match(T.triggerWords({ ...c, rows: [] }).join(" "), /Nobody else is affected/);
  assert.match(T.triggerWords({ name: "Blob", ability: "Split", parts: [], rows: [], gm: true }).at(-1), /^For the GM to apply/);
  assert.equal(T.triggerWords({ name: "Blob", ability: "Split", parts: [], rows: [], gm: true }, { gm: false }).length, 1);
  assert.match(T.triggerWords({ ...c, undone: true }).at(-1), /Undone by the GM/);
});

t("review 0.12.0: guards against false triggers (constructed texts; the live run over the bestiaries is da-9)", () => {
  const P = h => T.readAbility({ html: h, actionType: "passive", names: ["Festrog"] });
  /* 1: a subject it can't judge runs nothing */
  assert.deepEqual(
    P(
      "<p>When a festrog that is submerged takes fire damage, creatures adjacent take @Damage[1d4[fire]] damage (@Check[reflex|dc:14|basic] save).</p>"
    ).auto,
    []
  );
  /* 2: an aura's own damage and DC before the trigger aren't the ability's; a bare "it" in an aura isn't the creature */
  const a = T.readAbility({
    html: "<p>30 feet. A creature in the aura takes @Damage[2d6[fire]] damage (@Check[fortitude|dc:30|basic] save). Whenever the festrog takes slashing damage, creatures adjacent to it take @Damage[1d4[poison]] damage (@Check[reflex|dc:14|basic] save).</p>",
    actionType: "passive",
    names: ["Festrog"],
    traits: ["aura"],
  });
  assert.deepEqual(a.auto[0].damage, [{ formula: "1d4", type: "poison" }]);
  assert.equal(a.auto[0].save.dc, 14);
  assert.equal(a.auto[0].reach, 5);
  assert.equal(
    T.readAbility({
      html: "<p>10 feet. If it takes damage, it is Frightened 1.</p>",
      actionType: "passive",
      names: ["Festrog"],
      traits: ["aura"],
    }),
    null
  );
  /* 4: persistent damage in a splash is the GM's */
  assert.equal(
    P(
      "<p>Whenever the festrog takes slashing damage, creatures adjacent take @Damage[1d4[poison],1d4[persistent,bleed]] damage (@Check[reflex|dc:14|basic] save).</p>"
    ).gm,
    true
  );
  /* 9: a negation, or a condition on someone else, isn't put on */
  assert.deepEqual(
    P("<p>Whenever the festrog takes fire damage, it can't become @UUID[Compendium.pf2e.conditionitems.Item.x]{Fatigued}.</p>").auto,
    []
  );
  assert.deepEqual(
    P("<p>Whenever the festrog takes fire damage, the attacking foe is @UUID[Compendium.pf2e.conditionitems.Item.x]{Dazzled}.</p>").auto,
    []
  );
  assert.deepEqual(
    P("<p>Whenever the festrog takes fire damage, it becomes @UUID[Compendium.pf2e.conditionitems.Item.x]{Slowed 1} for 1 round.</p>").auto,
    [{ kind: "condition", slug: "slowed", value: 1, duration: { value: 1, unit: "rounds", expiry: "turn-start" } }]
  );
  /* 10: a token renamed "Strange Creature" doesn't make another creature its own subject */
  assert.equal(
    T.readAbility({
      html: "<p>Whenever another creature within 30 feet takes damage, it is @UUID[Compendium.pf2e.conditionitems.Item.x]{Frightened 1}.</p>",
      actionType: "passive",
      names: ["Strange Creature"],
    }),
    null
  );
});
t("review 0.12.0: the types really taken, after immunities and resistances", () => {
  const d = { types: ["slashing", "fire"], perType: { slashing: 8, fire: 3 }, total: 11 };
  assert.deepEqual(T.takenTypes(d, { resistances: [{ type: "fire", value: 5 }] }).types, ["slashing"]);
  assert.deepEqual(T.takenTypes(d, { immunities: ["fire"] }).types, ["slashing"]);
  assert.deepEqual(T.takenTypes(d, { resistances: [{ type: "all-damage", value: 3 }] }).types, ["slashing"]);
  assert.deepEqual(T.takenTypes(d, { resistances: [{ type: "physical", value: 10 }] }).types, ["fire"]);
  assert.deepEqual(T.takenTypes(d, {}).rawTypes, ["slashing", "fire"]);
  const pyro = T.readAbility({
    html: "<p>If the festrog takes fire damage, it becomes @UUID[Compendium.pf2e.conditionitems.Item.x]{Frightened 1}.</p>",
    actionType: "passive",
    names: ["Festrog"],
  }).trigger;
  assert.equal(T.setsOff(pyro, T.takenTypes(d, { resistances: [{ type: "fire", value: 5 }] })), false);
  assert.equal(T.setsOff({ ...pyro, would: true }, T.takenTypes(d, { immunities: ["fire"] })), true);
});

t("live test 0.12.0: two triggers in one text, and two conditions sharing a duration", () => {
  const C = (id, l) => `@UUID[Compendium.pf2e.conditionitems.Item.${id}]{${l}}`;
  const tallow = `<p>Whenever the tallow ooze takes fire damage, it becomes ${C("nlCjDvLMf2EkV2dl", "Quickened")} for 1 round (it can only Stride or Strike with the extra action). Whenever the tallow ooze is dealt cold damage (even if that damage is prevented by its resistance), it becomes ${C("xYTAsEpcJE1Ccni3", "Slowed 1")} for 1 round.</p>`;
  const t = T.readAbility({ html: tallow, actionType: "passive", names: ["Tallow Ooze"] });
  assert.deepEqual(
    t.auto.map(a => a.slug),
    ["quickened"]
  );
  assert.equal(t.gm, true);
  const drake = `<p>When a desert drake takes damage from a critical hit, it becomes ${C("TkIyaNPgTZFBCCuh", "Dazzled")} and ${C("nlCjDvLMf2EkV2dl", "Quickened")} for 1 round.</p>`;
  const d = T.readAbility({ html: drake, actionType: "passive", names: ["Mutant Desert Drake", "desert drake"] });
  assert.deepEqual(d.auto, []);
  assert.equal(d.gm, true);
  /* the sweep: an explosion only while it is Large and has 10 or more HP is the GM's */
  const pyro =
    "<p>When a Large pyronite ooze is hit by an attack that would deal bludgeoning or fire damage and it has 10 or more HP, it explodes, dealing @Damage[6d6[fire]|options:area-damage] damage to creatures in a @Template[emanation|distance:10]{10-foot radius} (@Check[reflex|dc:29|basic|options:area-effect]).</p>";
  const po = T.readAbility({ html: pyro, actionType: "passive", names: ["Pyronite Ooze"] });
  assert.equal(po.trigger.extra, true);
  assert.deepEqual(po.auto, []);
});

/* 0.12.1: Bard Helper's gaps */
t("bard gaps: who Bard Helper left out for language", () => {
  const ro = [
    "origin:item:slug:rallying-anthem",
    "origin:item:trait:auditory",
    "origin:item:trait:linguistic",
    "origin:item:trait:composition",
    "linguistic",
  ];
  assert.deepEqual(optionValues(ro, "origin:item:trait:"), ["auditory", "linguistic", "composition"]);
  assert.deepEqual(optionValues(ro, "origin:item:slug:"), ["rallying-anthem"]);
  assert.equal(bhUnderstands(["common"], []), false);
  assert.equal(bhUnderstands([], ["common"]), false);
  assert.equal(bhUnderstands(["common", "elven"], ["elven"]), true);
  assert.equal(bhUnderstands(undefined, ["common"]), false);
  const spellTraits = ["bard", "composition", "emotion", "mental"],
    cardTraits = ["auditory", "linguistic", "composition"];
  assert.equal(wronglyLeftOut({ spellTraits, cardTraits, understood: false }), true);
  assert.equal(
    wronglyLeftOut({ spellTraits, cardTraits, understood: true }),
    false
  ); /* a shared language: Bard Helper didn't skip it for language */
  assert.equal(
    wronglyLeftOut({ spellTraits, cardTraits: ["auditory", "manipulate"], understood: false }),
    false
  ); /* strings: nothing linguistic */
  assert.equal(
    wronglyLeftOut({ spellTraits: [...spellTraits, "linguistic"], cardTraits, understood: false }),
    false
  ); /* really linguistic */
});
t("bard gaps: reach, side and words", () => {
  assert.equal(bhRange({ system: { area: { value: 60 } } }), 60);
  assert.equal(bhRange({ system: { range: { value: "30 feet" } } }), 30);
  assert.equal(bhRange({}), 60);
  assert.equal(songSide("party", "party"), "party");
  assert.equal(songSide("party", "opposition"), "opposition");
  assert.equal(songSide("opposition", "opposition"), "party");
  const rows = [
    { name: "Wolf", state: "on" },
    { name: "Shade", state: "immune", immune: "mental" },
    { name: "Spy", state: "on", hidden: true },
  ];
  assert.deepEqual(gapWords("Spell Effect: Rallying Anthem", rows), [
    "Wolf also gets Rallying Anthem: Bard Helper left this ally out for sharing no language with the bard, but the song itself isn't linguistic.",
  ]);
  const gm = gapWords("Spell Effect: Rallying Anthem", rows, { gm: true });
  assert.match(gm[0], /^Wolf, Spy also get Rallying Anthem: Bard Helper left these allies out/);
  assert.equal(gm[1], "Shade: immune (mental).");
  assert.deepEqual(gapWords("Spell Effect: Rallying Anthem", rows, { undone: true }), ["Undone: Wolf no longer gets Rallying Anthem."]);
  assert.deepEqual(gapWords("X", [{ name: "Shade", state: "immune", immune: "mental" }]), []);
  assert.match(gapWords("Effect: X", [{ name: "Far", state: "unchecked" }], { gm: true })[0], /^Far: not checked .* add X by hand/);
  assert.deepEqual(gapWords("Effect: X", [{ name: "Far", state: "unchecked" }]), []);
});

/* 0.12.1: Restoration */
t("restoration: the choices it offers", () => {
  assert.deepEqual(
    restorationOptions({ rank: 2, conds: { enfeebled: 1 } }).map(o => o.key),
    ["two:enfeebled"]
  ); /* one thing to do: done at once */
  assert.deepEqual(
    restorationOptions({ rank: 2, conds: { enfeebled: 2, clumsy: 1, frightened: 2 } }).map(o => o.key),
    ["two:clumsy", "two:enfeebled", "one:clumsy+enfeebled"]
  );
  assert.deepEqual(restorationOptions({ rank: 2, conds: { drained: 2 }, doomed: 1 }), []); /* drained and doomed only from rank 4 */
  assert.deepEqual(
    restorationOptions({ rank: 4, conds: { drained: 2 }, doomed: 1 }).map(o => o.key),
    ["two:drained", "doomed"]
  );
  const tox = restorationOptions({
    rank: 2,
    toxins: [
      { id: "a", name: "Giant Wasp Venom", stage: 2 },
      { id: "b", name: "Arsenic", stage: 1 },
      { id: "c", name: "Cytillesh", stage: 3, restored: true },
    ],
  });
  assert.deepEqual(
    tox.map(o => [o.key, o.toxin.by]),
    [["toxin:a", 1]]
  ); /* not below stage 1; once per exposure */
  assert.equal(restorationOptions({ rank: 5, toxins: [{ id: "a", name: "X", stage: 3 }] })[0].toxin.by, 2);
  assert.deepEqual(restorationOptions({ rank: 2, conds: { stupefied: 0 } }), []);
});
t("restoration: once a day, and the card's words", () => {
  assert.equal(restoredToday(null, 1000), false);
  assert.equal(restoredToday(undefined, 1000), false);
  assert.equal(restoredToday(1000, 1000 + 86399), true);
  assert.equal(restoredToday(1000, 1000 + 86400), false);
  assert.equal(restoredToday(5000, 1000), false); /* the clock went back: not today */
  assert.deepEqual(reliefWords({ name: "Ann", state: "done", changes: [{ what: "enfeebled", from: 1, to: 0 }] }), [
    "Restoration: Ann's enfeebled 1 removed.",
  ]);
  assert.deepEqual(
    reliefWords({
      name: "Ann",
      state: "done",
      changes: [
        { what: "clumsy", from: 2, to: 1 },
        { what: "Venom", toxin: "a", from: 3, to: 2 },
      ],
    }),
    ["Restoration: Ann's clumsy 2 to 1 and Venom from stage 3 to 2."]
  );
  assert.deepEqual(reliefWords({ name: "Ann", state: "gm", why: "no creature targeted" }), []);
  assert.deepEqual(reliefWords({ name: "Ann", state: "gm", why: "no creature targeted" }, { gm: true }), [
    "Restoration left to the GM: no creature targeted.",
  ]);
  assert.deepEqual(reliefWords({ name: "Ann", state: "done", undone: true }), ["Undone: Ann's restoration was taken back."]);
});

t("relief: the other spells that lower or clear conditions", () => {
  assert.deepEqual(Object.keys(RELIEF).sort(), [
    "cleanse-affliction",
    "halcyon-mists",
    "restoration",
    "restorative-moment",
    "soothing-mist",
    "stabilize",
    "veil-of-confidence",
  ]);
  assert.deepEqual(
    reliefOptions("restoration", { rank: 2, conds: { enfeebled: 1 } }).map(o => o.key),
    ["two:enfeebled"]
  );
  const affs = [
    { id: "a", name: "Rot", stage: 2 },
    { id: "b", name: "Pox", stage: 1 },
    { id: "c", name: "Hex", stage: 3, cleansed: true },
  ];
  assert.deepEqual(
    reliefOptions("cleanse-affliction", { afflictions: affs }).map(o => [o.key, o.toxin.by, o.toxin.mark]),
    [["aff:a", 1, "cleansed"]]
  );
  assert.deepEqual(reliefOptions("restorative-moment", { conds: { doomed: 2, drained: 1, clumsy: 1 } })[0].reduce, [
    { slug: "doomed", by: 1 },
    { slug: "drained", by: 1 },
  ]);
  assert.deepEqual(reliefOptions("restorative-moment", { conds: { clumsy: 1 } }), []);
  assert.equal(reliefOptions("stabilize", { conds: { dying: 3 } })[0].stabilize, true);
  assert.deepEqual(reliefOptions("stabilize", { conds: {} }), []);
  assert.deepEqual(reliefOptions("veil-of-confidence", { conds: { frightened: 2 } })[0].reduce, [{ slug: "frightened", by: 1 }]);
  const pd = [
    { id: "x", type: "bleed", formula: "1d6" },
    { id: "y", type: "cold" },
    { id: "z", type: "fire" },
  ];
  assert.deepEqual(
    reliefOptions("halcyon-mists", { persistent: pd }).map(o => o.label),
    ["End 1d6 bleed", "End fire"]
  );
  assert.equal(RELIEF["halcyon-mists"].living, true);
  assert.deepEqual(
    reliefOptions("halcyon-mists", { persistent: pd }).map(o => o.key),
    ["end:x", "end:z"]
  ); /* cold isn't on the list */
  assert.deepEqual(
    reliefOptions("soothing-mist", { persistent: pd }).map(o => o.end.what),
    ["persistent bleed damage", "persistent fire damage"]
  );
  assert.deepEqual(reliefOptions("fireball", {}), []);
  assert.deepEqual(
    reliefWords({ spell: "Stabilize", name: "Ann", state: "done", changes: [{ what: "dying", stabilized: true, from: 2, to: 0 }] }),
    ["Stabilize: Ann's dying ended (see the card below)."]
  );
  assert.deepEqual(
    reliefWords({ spell: "Soothing Mist", name: "Ann", state: "done", changes: [{ what: "persistent fire damage", ended: true }] }),
    ["Soothing Mist: Ann's persistent fire damage ended."]
  );
  assert.deepEqual(reliefWords({ spell: "Restorative Moment", name: "Ann", state: "nothing", note: "N." }, { gm: true }), [
    "Ann has nothing Restorative Moment can lower or end.",
    "N.",
  ]);
});

/* 0.12.1: Smite */
t("smite: the extension while the enemy stays hostile", () => {
  assert.equal(nextTurnRound({ round: 2, enemyTurn: true }), 3);
  assert.equal(nextTurnRound({ round: 2, enemyActed: true }), 3);
  assert.equal(nextTurnRound({ round: 2 }), 2);
  /* the enemy attacks on its own turn in round 2: Smite runs to the end of its turn in round 3 */
  let r = onHostile(null, { round: 2, enemyTurn: true });
  assert.equal(r.extended, true);
  assert.deepEqual(r.state, { through: 3, hostile: false });
  r = onHostile(r.state, { round: 2, enemyTurn: true });
  assert.equal(r.extended, false);
  assert.equal(r.state.hostile, true); /* a second attack the same turn */
  let e = onEnemyTurnEnd(r.state, 2);
  assert.equal(e.action, "keep");
  assert.equal(e.state.hostile, false); /* that turn's attacks don't count for the next */
  assert.equal(onEnemyTurnEnd(e.state, 3).action, "end"); /* a peaceful round 3: it ends */
  /* 0.13.10 (found live): the enemy last in the order; its turn end arrives with the combat already in round 3. The round passed is
     endedRound's (the turn's own, 2), so the Smite is kept, not ended a round early. */
  const wrapped = { round: 3, previous: { round: 2, combatantId: "enemy" } };
  assert.equal(onEnemyTurnEnd(r.state, SE.endedRound(wrapped, "enemy")).action, "keep");
  assert.equal(onEnemyTurnEnd({ through: 3, hostile: false }, wrapped.round).action, "end"); /* what the old code did */
  const h = onHostile(e.state, { round: 3, enemyTurn: true }).state;
  e = onEnemyTurnEnd(h, 3);
  assert.equal(e.action, "extend");
  assert.deepEqual(e.state, { through: 4, hostile: false }); /* hostile again in round 3: on to round 4 */
  /* a reaction before its turn in round 2: its next turn is this round's */
  r = onHostile(null, { round: 2 });
  assert.equal(r.state.through, 2);
  assert.equal(onEnemyTurnEnd(r.state, 2).action, "end");
  assert.equal(onEnemyTurnEnd(null, 2).action, "keep"); /* not extended: PF2e's own clock */
});
t("smite: whose hostile action counts, and the words", () => {
  const smite = { enemy: "E", champion: { id: "C", alliance: "party" } };
  assert.equal(hostileToSmiter({ by: "E", against: [{ id: "C", alliance: "party" }] }, smite), true);
  assert.equal(hostileToSmiter({ by: "E", against: [{ id: "A", alliance: "party" }] }, smite), true); /* an ally */
  assert.equal(hostileToSmiter({ by: "E", against: [{ id: "X", alliance: "opposition" }] }, smite), false);
  assert.equal(hostileToSmiter({ by: "Z", against: [{ id: "C", alliance: "party" }] }, smite), false); /* another enemy */
  assert.equal(hostileToSmiter({ by: null, against: [{ id: "C", alliance: "party" }] }, smite), false);
  assert.match(SMITE_EFFECT, /^Compendium\.pf2e\.feat-effects\.Item\./);
  assert.match(
    smiteWords({ kind: "extended", champion: "Ann", enemy: "Ogre" }),
    /^Ogre took a hostile action against Ann or an ally: Ann's Smite now lasts to the end of Ogre's next turn/
  );
  assert.equal(
    smiteWords({ kind: "ended", champion: "Ann", enemy: "Ogre" }),
    "Ogre took no hostile action against Ann or an ally this turn: Ann's Smite ends."
  );
  assert.equal(smiteWords({ kind: "ended", champion: "Ann", undone: true }), "Undone: Ann's Smite is as it was.");
  assert.deepEqual([...new Set(Object.values(ENDS_ON_HOSTILE))].sort(), ["against", "own"]); /* 0.14.4: five effects now, still these two kinds */
  assert.equal(hostileEnds({ by: "B", against: [{ id: "X" }] }, { mode: "own", bearer: "B" }), true);
  assert.equal(hostileEnds({ by: "Z", against: [{ id: "B" }] }, { mode: "own", bearer: "B" }), false);
  const bound = { mode: "against", bearer: "U", origin: "C", originAlliance: "party" };
  assert.equal(hostileEnds({ by: "C", byAlliance: "party", against: [{ id: "U" }] }, bound), true);
  assert.equal(hostileEnds({ by: "A", byAlliance: "party", against: [{ id: "U" }] }, bound), true); /* the caster's ally */
  assert.equal(hostileEnds({ by: "F", byAlliance: "opposition", against: [{ id: "U" }] }, bound), false); /* a foe of the caster */
  assert.equal(hostileEnds({ by: "C", byAlliance: "party", against: [{ id: "Other" }] }, bound), false);
  assert.equal(
    smiteWords({ kind: "hostile-own", champion: "Pup", effect: "Juvenile Companion" }),
    "Pup used a hostile action: Juvenile Companion ends."
  );
});

/* 0.13.0 (cm-9): the source record's readers and the one lowering plan, and the lowering readers (PF2e 8.7.2 texts) */
t("sources: holds read from text", () => {
  const dirge = plainText(
    "<p>Enemies within the area are @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 1}. They can't reduce their frightened value below 1 while they remain in the area.</p>"
  );
  assert.deepEqual(
    SRC.readHolds(dirge).map(h => [h.slug, h.kind, h.min, h.ties.map(x => x.k).join()]),
    [["frightened", "floor", 1, "area"]]
  );
  const rot = SRC.readHolds("You can't reduce your sickened condition below 1 for 1 hour.");
  assert.deepEqual(rot[0].ties, [{ k: "time", seconds: 3600 }]);
  const arsenic = SRC.readHolds("You can't reduce your sickened condition while affected.");
  assert.equal(arsenic[0].kind, "lock");
  assert.equal(arsenic[0].ties[0].k, "affliction");
  const magic = SRC.readHolds("The drained condition can't be removed except by magic.");
  assert.equal(magic[0].except, "magic");
  assert.equal(magic[0].ties[0].k, "gm"); /* nothing says when it ends: the GM's */
  const steady = SRC.readHolds("Your frightened condition doesn't decrease at the end of your turn until the end of its next turn.");
  assert.equal(steady[0].kind, "steady");
  assert.deepEqual(steady[0].ties[0], { k: "turn", edge: "end", whose: "self" });
  assert.deepEqual(
    SRC.tiesOf("It lasts until the end of its next turn.").map(x => x.k),
    ["turn"]
  );
});
t("sources: what stands, and the lowering plan", () => {
  assert.equal(SRC.tieStands({ k: "time", seconds: 60 }, { now: 100, at: 50 }), true);
  assert.equal(SRC.tieStands({ k: "time", seconds: 60 }, { now: 200, at: 50 }), false);
  assert.equal(SRC.tieStands({ k: "area" }, { inArea: false }), false);
  /* 0.13.3: a turn end that closes the round is judged before the clock's advance (a 1-round Dirge of Doom cast at 0 still holds) */
  assert.equal(SRC.turnEndAt(106, { closed: false }), 106);
  assert.equal(SRC.turnEndAt(106, { closed: true, delta: 6 }), 100);
  assert.equal(SRC.turnEndAt(106, { closed: true, delta: null, rounds: 1, roundTime: 6 }), 100);
  assert.equal(SRC.turnEndAt(100, { closed: true, delta: -3 }), 100);
  assert.equal(SRC.tieStands({ k: "time", seconds: 6 }, { now: SRC.turnEndAt(106, { closed: true, delta: 6 }), at: 100 }), true);
  assert.equal(SRC.tieStands({ k: "time", seconds: 6 }, { now: 106, at: 100 }), false);
  /* a 1-round spell cast in round 1 by the creature at index 2: going until its caster's turn starts in round 2 */
  const dirge = { round: 1, rounds: 1, casterIdx: 2 };
  assert.equal(SRC.roundsAlive(dirge, { round: 1, idx: 3 }), true); /* the last turn of round 1 ends */
  assert.equal(SRC.roundsAlive(dirge, { round: 2, idx: 0 }), true); /* an earlier creature's turn in round 2 */
  assert.equal(SRC.roundsAlive(dirge, { round: 2, idx: 2 }), false); /* the caster's own turn starts: over */
  assert.equal(SRC.roundsAlive(dirge, { round: 3, idx: 0 }), false);
  assert.equal(SRC.roundsAlive({ round: 1, rounds: 10, casterIdx: 0 }, { round: 10, idx: 1 }), true);
  assert.equal(SRC.roundsAlive(dirge, {}), false);
  assert.equal(SRC.tieStands({ k: "turn" }, { turnPassed: true }), false);
  const h = SRC.holdOn(
    [
      { kind: "floor", min: 1, standing: true },
      { kind: "lock", except: "magic", standing: true },
    ],
    { magic: true }
  );
  assert.equal(h.floor, 1);
  assert.equal(h.lock, false); /* magic opens "except by magic" */
  assert.equal(SRC.holdOn([{ kind: "lock", except: "magic", standing: true }], {}).lock, true);
  assert.equal(SRC.holdOn([{ kind: "floor", min: 1, standing: false }], {}).floor, 0);
  /* Rules 2456: lowering lowers every copy, down to the floor */
  assert.deepEqual(
    SRC.lowerPlan(
      [
        { id: "a", value: 3 },
        { id: "b", value: 2 },
      ],
      1,
      { floor: 2 }
    ).rows,
    [{ id: "a", from: 3, to: 2 }]
  );
  assert.deepEqual(
    SRC.lowerPlan(
      [
        { id: "a", value: 3 },
        { id: "b", value: 1 },
      ],
      Infinity,
      { floor: 0 }
    ).rows.map(r => r.to),
    [0, 0]
  );
  assert.equal(SRC.lowerPlan([{ id: "a", value: 1 }], 1, { floor: 1 }).blocked, "floor");
  assert.equal(SRC.lowerPlan([{ id: "a", value: 2 }], 1, { lock: true }).blocked, "lock");
  assert.equal(
    SRC.holdWords({ slug: "frightened", kind: "floor", min: 1, ties: [{ k: "area" }], source: "Dirge of Doom" }),
    "Frightened can't go below 1 (Dirge of Doom, while in the area)"
  );
});
t("spell saves: a hold in a result is the source record's", () => {
  const caul =
    "<p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Critical Failure</strong> The creature is stupefied 1 for 1 minute and @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 2}. It can't reduce the value of its frightened condition below 1 as long as it remains stupefied by this spell.</p>";
  const r = readResults(caul, { durationText: "varies" })[0];
  assert.equal(r.gm, false);
  assert.equal(r.holds, true);
  assert.deepEqual(
    r.conds.map(c => c.slug),
    ["stupefied", "frightened"]
  );
  const ann =
    "<p><strong>Success</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 1}. If it understood the invitation, its frightened status doesn't decrease at the end of any turn in which it damaged a creature that agreed to the invitation.</p>";
  assert.equal(readResults(ann, { durationText: "10 minutes" })[2].gm, true); /* a hold with an "if" stays the GM's */
});
t("lowering: readers", () => {
  const aoc =
    "<p>You stand strong in the face of danger and inspire your allies to do the same. Whenever you become frightened, reduce the condition value by 1 (to a minimum of 0). At the end of your turn, each ally in your champion's aura reduces its frightened value by 1.</p>";
  assert.deepEqual(LOW.readOnGain(plainText(aoc)), [{ slug: "frightened", by: 1, min: 0, avoid: true }]);
  assert.deepEqual(LOW.readTurnAura(aoc).lower, [{ slug: "frightened", by: 1, who: "allies", when: "own-turn-end", feet: 15 }]);
  const bravery =
    "<p>In addition, anytime you gain the @UUID[Compendium.pf2e.conditionitems.Item.Frightened] condition, reduce its value by 1.</p>";
  assert.equal(LOW.readOnGain(plainText(bravery))[0].slug, "frightened");
  const despair =
    "<p>In addition, an enemy that ends its turn in your champion's aura can't reduce the value of its frightened condition below 1.</p>";
  assert.deepEqual(LOW.readTurnAura(despair).floor, [{ slug: "frightened", min: 1, who: "enemies", feet: 15 }]);
  const evade =
    "<p>When you would gain the @UUID[Compendium.pf2e.conditionitems.Item.Doomed] condition, you can attempt a @Check[flat|dc:17] check. On a success, you don't gain the doomed condition.</p>";
  assert.deepEqual(LOW.readWouldGain(plainText(evade)), [{ slugs: ["doomed"], dc: 17, success: "avoid", notIfHas: false }]);
  const coin =
    '<p><strong>Activate</strong> <span class="action-glyph">1</span> Interact</p>\n<p><strong>Effect</strong> You rub your thumb along the grooved side. You reduce your @UUID[Compendium.pf2e.conditionitems.Item.Frightened] condition by 1.</p>';
  assert.deepEqual(LOW.readUse(coin).rows, [{ who: "self", feet: null, slugs: ["frightened"], by: 1, pick: false }]);
  const pick = LOW.readUse("<p>Choose one: remove the dazzled condition, or remove the deafened condition.</p>").rows[0];
  assert.equal(pick.pick, true);
  assert.deepEqual(
    pick.options.map(o => o.slug),
    ["dazzled", "deafened"]
  );
  assert.equal(
    LOW.readUse("<p><strong>Success</strong> You reduce your frightened condition by 1.</p>").rows.length,
    0
  ); /* a degree: the GM's */
  assert.deepEqual(LOW.lowerWords("Coin of Comfort", [{ name: "Ann", slug: "frightened", from: 2, to: 1 }]), [
    "Coin of Comfort:",
    "Ann: Frightened 2 → 1",
  ]);
});

/* 0.13.1: counteract, first aid, Interact to end */
import * as CT from "../../scripts/counteractlogic.mjs";
import * as HP from "../../scripts/helplogic.mjs";
const C = n => `@UUID[Compendium.pf2e.conditionitems.Item.${n}]`;
const soundBody = `<p>You send a surge of healing energy to restore the target's body. Attempt to counteract an effect of your choice imposing one of these conditions on the target: ${C("Blinded")}, ${C("Dazzled")}, ${C("Deafened")}, ${C("Enfeebled")}, or ${C("Sickened")}. If you didn't counteract the effect, but you would have if its counteract rank were 2 lower, instead suppress the effect until the beginning of your next turn. The effect's duration doesn't elapse while it's suppressed. This spell can't counteract or suppress curses, diseases, or conditions that are part of the target's normal state.</p><hr /><p><strong>Heightened (4th)</strong> Add ${C("Drained")} and ${C("Slowed")} to the list of conditions.</p><p><strong>Heightened (6th)</strong> As 4th rank, plus add ${C("Petrified")}.</p>`;
const treatCondition = `<p><strong>Requirements</strong> You are holding healer's tools.</p><hr /><p>You treat an adjacent creature in an attempt to reduce the ${C("Clumsy")}, ${C("Enfeebled")}, or ${C("Sickened")} condition. If a creature has multiple conditions from this list, choose one. Attempt a counteract check against the condition using your @Check[medicine|options:counteract] modifier as your counteract modifier and the condition's source to determine the DC. Treating a Condition that is continually applied under certain circumstances (for instance, the enfeebled condition a holy character gains from carrying a weapon with the unholy rune) has no effect as long as the circumstances continue.</p><hr /><p><strong>Critical Success</strong> Reduce the condition value by 2.</p><p><strong>Success</strong> Reduce the condition value by 1.</p><p><strong>Critical Failure</strong> Increase the condition value by 1.</p>`;
const cleansing = `<p>You wrap the target in purifying flames. You can attempt to counteract a single poison or non-curse effect imparting the ${C("Clumsy")}, ${C("Frightened")}, or ${C("Stupefied")} condition. The target can choose to empower the flames with their life force, becoming ${C("Drained")}{Drained 1} (or increasing their drained value by 1, if already under the condition) to grant you a +1 circumstance bonus to your counteract check.</p>`;
const serum = `<p>When you drink this elixir, it attempts to counteract each effect that's inflicting the ${C("Clumsy")} or ${C("Enfeebled")} condition on you, using a 2nd-rank counteract and a [[/r 1d20+8 #Counteract]]{+8 counteract modifier}.</p>`;
const panacea = `<p>When consumed, it attempts to counteract all curses and diseases affecting you, as well as the blinded and deafened conditions from spells affecting you. The potion has a counteract rank of 7 and a [[/r 1d20+20]] modifier for the roll.</p>`;
const fuWater = `<p><strong>Effect</strong> You drink the fu water to counteract ailments within yourself. Attempt a counteract check with a [[/r 1d20+9 #Counteract]]{+9} counteract modifier and a counteract rank of 3 against one effect that imposes the ${C("Confused")}, ${C("Fascinated")}, ${C("Frightened")}, or ${C("Stupefied")} condition. You're then ${C("Sickened")}{Sickened 1}.</p>`;
const symphony = `<p>Your symphony lifts listeners from their worldly concerns. Attempt a Performance check to counteract an effect applying one of the following conditions to the target: ${C("Grabbed")}, ${C("Paralyzed")}, or ${C("Stunned")}.</p>`;
const annul = `<p>You attempt to counteract a curse, a spell that alters how someone behaves, or the ${C("Confused")}, ${C("Controlled")} or ${C("Fascinated")} conditions. You use your choice of your Legal Lore or Religion modifier as your counteract modifier, and your counteract rank is equal to half your level rounded up.</p>`;
const ecto = `<p>You immediately attempt to counteract a single effect on the target with the emotion or possession trait, or an effect giving the target the ${C("Controlled")} or ${C("Fascinated")} condition.</p>`;
t("counteract: the rules' degree table, suppress, ranks", () => {
  assert.equal(CT.degreeFrom(25, 10, 15), 3);
  assert.equal(CT.degreeFrom(15, 10, 15), 2);
  assert.equal(CT.degreeFrom(14, 10, 15), 1);
  assert.equal(CT.degreeFrom(5, 3, 15), 0);
  assert.equal(CT.degreeFrom(14, 20, 15), 2);
  assert.equal(CT.degreeFrom(16, 1, 15), 1); /* a natural 20 up, a natural 1 down */
  assert.equal(CT.counteracted(3, 2, 5), true);
  assert.equal(CT.counteracted(3, 2, 6), false);
  assert.equal(CT.counteracted(2, 2, 3), true);
  assert.equal(CT.counteracted(2, 2, 4), false);
  assert.equal(CT.counteracted(1, 3, 2), true);
  assert.equal(CT.counteracted(1, 3, 3), false);
  assert.equal(CT.counteracted(0, 9, 1), false);
  assert.equal(CT.suppressInstead(2, 2, 5), true);
  assert.equal(CT.suppressInstead(2, 2, 6), false);
  assert.equal(CT.suppressInstead(2, 2, 3), false);
  assert.equal(CT.halfUp(5), 3);
  assert.equal(CT.theirRank({ spell: true, rank: 4 }), 4);
  assert.equal(CT.theirRank({ level: 7 }), 4);
  assert.equal(CT.theirRank({}), null);
});
t("counteract: what spells read (heightened lists, suppress, curses)", () => {
  const r2 = CT.readCounteract(soundBody, { rank: 2, slug: "sound-body" }),
    r6 = CT.readCounteract(soundBody, { rank: 6, slug: "sound-body" });
  assert.deepEqual(r2.slugs, ["blinded", "dazzled", "deafened", "enfeebled", "sickened"]);
  assert.deepEqual(r6.slugs.slice(5), ["drained", "slowed", "petrified"]);
  assert.equal(r2.suppress, true);
  assert.equal(r2.choose, "one");
  assert.equal(r2.mode, "end");
  assert.deepEqual(r2.notFrom, ["curse", "disease"]);
  assert.equal(r2.who, "target");
  assert.deepEqual(r2.rank, { spell: true });
  assert.deepEqual(r2.mod, { spell: true });
  const cf = CT.readCounteract(cleansing, { rank: 5 });
  assert.deepEqual(cf.slugs, ["clumsy", "frightened", "stupefied"]); /* drained is its price, not its target */
  assert.deepEqual(cf.afflictions, ["poison"]);
  assert.deepEqual(cf.notFrom, ["curse"]);
  assert.deepEqual(CT.readCounteract(symphony, { rank: 5 }).mod, { skills: ["performance"] });
  assert.deepEqual(CT.readCounteract(ecto, { rank: 5 }).traits, ["emotion", "possession"]);
  const dm = CT.readCounteract("<p>Attempt a counteract check against the target.</p>", { slug: "dispel-magic" });
  assert.equal(dm.any, "spell");
  assert.equal(CT.readCounteract("<p>You heal 10 Hit Points.</p>"), null);
});
t("counteract: what feats and items read", () => {
  const tc = CT.readCounteract(treatCondition, { kind: "feat" });
  assert.deepEqual(tc.slugs, ["clumsy", "enfeebled", "sickened"]);
  assert.equal(tc.mode, "reduce");
  assert.deepEqual(tc.reduce, { 3: 2, 2: 1 });
  assert.equal(tc.critRaise, true);
  assert.deepEqual(tc.mod, { skills: ["medicine"] });
  assert.deepEqual(tc.rank, { half: true });
  assert.equal(tc.who, "target");
  const sr = CT.readCounteract(serum, { kind: "consumable" });
  assert.equal(sr.choose, "each");
  assert.deepEqual(sr.rank, { fixed: 2 });
  assert.deepEqual(sr.mod, { fixed: 8 });
  assert.equal(sr.who, "self");
  const pa = CT.readCounteract(panacea, { kind: "consumable" });
  assert.deepEqual(pa.slugs, ["blinded", "deafened"]);
  assert.equal(pa.onlyFrom, "spell");
  assert.deepEqual(pa.afflictions, ["curse", "disease"]);
  assert.deepEqual(pa.rank, { fixed: 7 });
  assert.deepEqual(pa.mod, { fixed: 20 });
  const fw = CT.readCounteract(fuWater, { kind: "consumable" });
  assert.deepEqual(fw.slugs, ["confused", "fascinated", "frightened", "stupefied"]);
  assert.deepEqual(fw.rank, { fixed: 3 });
  assert.equal(fw.choose, "one");
  const an = CT.readCounteract(annul, { kind: "feat" });
  assert.deepEqual(an.mod, { skills: ["legal-lore", "religion"] });
  assert.deepEqual(an.rank, { half: true });
  assert.equal(CT.myRank(tc, { level: 7 }), 4);
  assert.equal(CT.myRank(sr, {}), 2);
  assert.equal(CT.myRank(CT.readCounteract(soundBody, { rank: 4 }), { castRank: 4 }), 4);
});
t("counteract: what reaches what, and each outcome", () => {
  const r = CT.readCounteract(soundBody, { rank: 2 });
  assert.equal(CT.reaches(r, { slugs: ["sickened"], traits: [] }), true);
  assert.equal(CT.reaches(r, { slugs: ["sickened"], kind: "affliction", afflictionTraits: ["disease"] }), false); /* not a disease's */
  assert.equal(CT.reaches(r, { slugs: ["frightened"] }), false);
  const pa = CT.readCounteract(panacea, { kind: "consumable" });
  assert.equal(CT.reaches(pa, { slugs: ["blinded"], spell: false }), false);
  assert.equal(CT.reaches(pa, { slugs: ["blinded"], spell: true }), true);
  assert.equal(CT.reaches(pa, { slugs: [], kind: "affliction", afflictionTraits: ["disease"] }), true);
  assert.equal(CT.reaches(CT.readCounteract(ecto, { rank: 5 }), { slugs: ["frightened"], traits: ["emotion", "fear"] }), true);
  const dm = CT.readCounteract("", { slug: "dispel-magic" });
  assert.equal(CT.reaches(dm, { slugs: [], spell: true }), true);
  assert.equal(CT.reaches(dm, { slugs: ["slowed"], spell: false }), false);
  const opt = { known: true, dc: 20, rank: 3 };
  assert.deepEqual(CT.outcomeFor(opt, { total: 22, die: 12 }, r, 2), { state: "counteracted", degree: 2 });
  assert.deepEqual(CT.outcomeFor({ ...opt, rank: 5 }, { total: 22, die: 12 }, r, 2), { state: "suppressed", degree: 2 });
  assert.deepEqual(CT.outcomeFor({ ...opt, rank: 6 }, { total: 22, die: 12 }, r, 2), { state: "failed", degree: 2 });
  assert.equal(CT.outcomeFor({ known: false }, { total: 22 }, r, 2).state, "gm");
  const tc = CT.readCounteract(treatCondition, { kind: "feat" });
  assert.deepEqual(CT.outcomeFor(opt, { total: 31, die: 15 }, tc, 3), { state: "reduced", degree: 3, by: 2 });
  assert.deepEqual(CT.outcomeFor(opt, { total: 5, die: 3 }, tc, 3), { state: "raised", degree: 0, by: 1 });
});
t("counteract: card words, players never see a DC", () => {
  const rec = {
    source: "Sound Body",
    targetName: "Ann",
    state: "done",
    roll: { total: 22 },
    mine: 2,
    rows: [
      { state: "counteracted", name: "Ann", label: "Sickened 2", dc: 20, rank: 1, degree: 2 },
      { state: "gm", name: "Ann", label: "Dazzled", dc: null },
      { state: "suppressed", name: "Ann", label: "Blinded", until: "Bo", dc: 25, rank: 4, degree: 2 },
    ],
  };
  const gm = CT.counterWords(rec, { gm: true }).join(" "),
    pl = CT.counterWords(rec).join(" ");
  assert.match(gm, /DC 20, rank 1, success/);
  assert.doesNotMatch(pl, /DC/);
  assert.match(pl, /Sickened 2 on Ann: counteracted/);
  assert.match(pl, /suppressed until the start of Bo's next turn/);
  assert.match(gm, /its DC isn't known/);
  assert.match(pl, /Dazzled on Ann: the GM's call/);
});
t("Interact to end and assisted recovery", () => {
  const flash = `<p>The creature is ${C("Blinded")} for 1 round and Dazzled for 1 minute. The creature can spend an Interact action rubbing its eyes to end the Blinded condition.</p>`;
  assert.deepEqual(HP.readInteract(flash), [{ slug: "blinded", n: 1, to: 0, by: null, endsSpell: false }]);
  const briny = "The creature can spend an Interact action to rub its eyes and end the blinded condition, but not the dazzled condition.";
  assert.deepEqual(
    HP.readInteract(briny).map(x => x.slug),
    ["blinded"]
  );
  assert.deepEqual(
    HP.readInteract("If the creature moves to outside area, they can spend 1 action to rub their eyes, removing the dazzled condition."),
    []
  );
  assert.equal(
    HP.readInteract(
      "The target can Interact to scrape the coral growths from its body, decreasing the clumsy condition to 0 and ending the spell."
    )[0].endsSpell,
    true
  );
  assert.equal(HP.interactLabel({ slug: "blinded", n: 1 }), "Interact: end blinded");
  assert.equal(HP.interactLabel({ slug: "blinded", n: 3 }, 1), "Interact (2 of 3): end blinded");
  assert.equal(HP.assistDC(true), 10);
  assert.equal(HP.assistDC(false), 15);
  assert.equal(HP.flatPassed(10, 10), true);
  assert.equal(HP.flatPassed(9, 10), false);
  assert.equal(HP.firstAidKind(["action:administer-first-aid", "action:administer-first-aid:stop-bleeding"]), "stop-bleeding");
  assert.equal(HP.firstAidKind(["action:treat-wounds"]), null);
  assert.match(HP.helpWords({ rows: [{ state: "stopped", name: "Ann", what: "Bleed", die: 12, dc: 10 }] }).join(" "), /Bleed stops/);
  assert.deepEqual(HP.helpWords({ rows: [{ state: "gm", name: "Ann", why: "x", hidden: true }] }), []);
});

t("review fixes: averages, public names, GM-only totals, no suppression out of a fight", () => {
  assert.equal(HP.formulaAverage("2d6"), 7);
  assert.equal(HP.formulaAverage("1d4+2"), 4.5);
  assert.equal(HP.formulaAverage("3"), 3);
  assert.ok(HP.formulaAverage("1d10") > HP.formulaAverage("1d6+1"));
  assert.match(HP.helpWords({ rows: [{ state: "stabilized", name: "Ann", card: "x" }] }, { gm: true }).join(" "), /dying card/);
  assert.doesNotMatch(HP.helpWords({ rows: [{ state: "stabilized", name: "Ann", card: "x" }] }).join(" "), /dying card/);
  const rec = {
    source: "Clear Mind",
    targetName: "Ogre Boss",
    publicName: "the target",
    roll: { total: 19, gmOnly: true },
    mine: 3,
    rows: [
      { state: "counteracted", name: "Ogre Boss", pub: "the target", label: "Frightened 2", dc: 18, rank: 2, degree: 2 },
      { state: "nosuppress", name: "Ogre Boss", pub: "the target", label: "Slowed 1" },
    ],
  };
  const gm = CT.counterWords(rec, { gm: true }).join(" "),
    pl = CT.counterWords(rec).join(" ");
  assert.match(gm, /Ogre Boss/);
  assert.match(gm, /counteract 19/);
  assert.doesNotMatch(pl, /Ogre/);
  assert.doesNotMatch(pl, /19/);
  assert.match(pl, /Slowed 1 on the target: not counteracted, but it would be suppressed/);
  assert.doesNotMatch(
    CT.readCounteract("<p>You can't counteract a curse with this. You attempt to counteract the sickened condition.</p>", {
      kind: "feat",
    }).slugs.join(),
    /curse/
  );
});

t("test build 1: an Interact sentence leaves the result readable; a spell's plain condition", () => {
  const r = readResult(
    "The creature is Blinded for 1 round and Dazzled for 1 minute. The creature can spend an Interact action rubbing its eyes to end the Blinded condition."
  );
  assert.equal(r.gm, false);
  assert.deepEqual(
    r.conds.map(c => c.slug),
    ["blinded", "dazzled"]
  );
  assert.equal(r.interact, true);
});

import * as SE from "../../scripts/spellendlogic.mjs";
t("0.13.2: Sustain and Dismiss cards are known by item, source or title", () => {
  assert.equal(SE.actionCardKind({ slug: "sustain" }), "sustain");
  assert.equal(SE.actionCardKind({ origin: "Compendium.pf2e.actionspf2e.Item.AjLSHZSWQ90exdLo" }), "dismiss");
  assert.equal(SE.actionCardKind({ source: "Compendium.pf2e.actionspf2e.Item.3f5DMFu8fPiqHpRg" }), "sustain");
  assert.equal(SE.actionCardKind({ flavor: '<h4 class="action"><strong>Sustain</strong></h4>' }), "sustain");
  assert.equal(
    SE.actionCardKind({ flavor: '<h4 class="action"><strong>Dismiss</strong> <span class="action-glyph">1</span></h4>' }),
    "dismiss"
  );
  assert.equal(SE.actionCardKind({ flavor: '<h4 class="action"><strong>Sustain an Effect</strong></h4>' }), null);
  assert.equal(SE.actionCardKind({ slug: "stride" }), null);
  assert.equal(SE.actionCardKind(), null);
});
t("0.13.2: the ended turn's round, and judging a sustained spell", () => {
  assert.equal(SE.endedRound({ round: 3, previous: { round: 2, combatantId: "a" } }, "a"), 2);
  assert.equal(SE.endedRound({ round: 3, previous: { round: 3, combatantId: "b" } }, "a"), 3);
  const turn = { combat: "c", round: 2, who: "w" };
  assert.equal(SE.judgeSustain({ sustained: false }, turn), "skip");
  assert.equal(SE.judgeSustain({ sustained: true, cast: { combat: "c", round: 2, who: "w" } }, turn), "cast");
  assert.equal(SE.judgeSustain({ sustained: true, cast: { combat: "c", round: 1, who: "w" } }, turn), "ends");
  assert.equal(
    SE.judgeSustain({ sustained: true, cast: { combat: "c", round: 1, who: "w" }, kept: { combat: "c", round: 2 } }, turn),
    "kept"
  );
  assert.equal(
    SE.judgeSustain({ sustained: true, cast: null, kept: { combat: "x", round: 2 } }, turn),
    "ends"
  ); /* another fight's Sustain */
  assert.equal(SE.judgeSustain({ sustained: true, cast: null }, turn), "ends"); /* cast before the fight: Sustain on the first turn */
  assert.equal(SE.offerSustain({ sustained: true, cast: { combat: "c", round: 2, who: "w" } }, turn), false);
  assert.equal(SE.offerSustain({ sustained: true, cast: { combat: "c", round: 1, who: "w" } }, turn), true);
  assert.equal(SE.offerSustain({ sustained: true, kept: { combat: "c", round: 2 } }, turn), false);
  assert.equal(SE.offerSustain({ sustained: false }, turn), false);
  /* review E2: a reaction cast earlier in the round, before the caster's own turn, must be Sustained on that turn */
  assert.equal(SE.judgeSustain({ sustained: true, cast: { combat: "c", round: 2, who: "w", own: false } }, turn), "ends");
  assert.equal(SE.offerSustain({ sustained: true, cast: { combat: "c", round: 2, who: "w", own: false } }, turn), true);
  assert.equal(SE.judgeSustain({ sustained: true, cast: { combat: "c", round: 2, who: "w", own: true } }, turn), "cast");
});
t("0.13.2: which spell a Sustain or Dismiss means, and the words", () => {
  const a = { key: "a", name: "Slow", sustained: false },
    b = { key: "b", name: "Puppet Strings", sustained: true },
    c = { key: "c", name: "Hypnotize", sustained: true };
  assert.deepEqual(SE.meant("sustain", [a, b]), { pick: "b", choices: [] });
  assert.deepEqual(
    SE.meant("dismiss", [a, b]).choices.map(x => x.key),
    ["a", "b"]
  );
  assert.deepEqual(SE.meant("sustain", [a]), { pick: null, choices: [] });
  assert.equal(SE.meant("sustain", [b, c]).pick, null);
  const rec = {
    spell: "Puppet Strings",
    why: "not-sustained",
    ended: [
      { label: "Clumsy 1", name: "Ogre Boss" },
      { label: "Slowed 1", name: "Ogre Boss" },
    ],
    holds: 1,
  };
  const gm = SE.endWords(rec, { gm: true }).join(" "),
    pl = SE.endWords(rec).join(" ");
  assert.match(gm, /Puppet Strings wasn't Sustained this turn, so it ends: Clumsy 1 on Ogre Boss, Slowed 1 on Ogre Boss end with it\./);
  assert.match(gm, /A hold tied to it no longer counts/);
  assert.doesNotMatch(pl, /Ogre/);
  assert.doesNotMatch(pl, /hold/);
  assert.match(SE.endWords({ ...rec, why: "dismissed", undone: true }).join(" "), /was Dismissed.*\(Undone by the GM\.\)/);
  assert.match(
    SE.sustainWords([{ key: "b", name: "Puppet Strings", state: "ask", tied: [{ label: "Slowed 1", name: "Ogre Boss" }] }], {
      caster: "Ann",
    }).join(" "),
    /^Ann: Sustain Puppet Strings this turn, or it ends at the end of the turn \(Slowed 1 hangs on it\)\.$/
  );
  assert.match(SE.sustainWords([{ key: "b", name: "Puppet Strings", state: "kept" }]).join(" "), /is Sustained this turn/);
  assert.match(SE.pickWords("dismiss", [{ name: "Slow" }, { name: "Fear" }]).join(" "), /Which spell is Dismissed\? Slow, Fear\./);
  assert.equal(SE.sustainingSlug("puppet-strings"), "sustaining-effect-puppet-strings");
  assert.equal(SE.sustainingSlug(null), null);
});
t("0.13.2: a sustained spell's results take its longest duration, marked sustained", () => {
  const puppet = `<p>The target must attempt a Reflex save.</p><p><strong>Critical Success</strong> The target is unaffected.</p><p><strong>Success</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.Clumsy]{Clumsy 1} until the end of its next turn.</p><p><strong>Failure</strong> The target is clumsy 1 and @UUID[Compendium.pf2e.conditionitems.Item.Slowed]{Slowed 1}.</p>`;
  const r = readResults(puppet, { durationText: "1 minute", sustained: true });
  assert.deepEqual(
    r[1].conds.map(c => [c.slug, c.duration?.value, c.duration?.unit, !!c.duration?.sustained]),
    [
      ["clumsy", 1, "minutes", true],
      ["slowed", 1, "minutes", true],
    ]
  );
  assert.equal(r[2].conds[0].duration.sustained ?? false, false); /* its own phrase: not the spell's */
  assert.match(
    spellSaveWords([{ state: "on", name: "Ogre", cond: "slowed", value: 1, duration: r[1].conds[1].duration }]).join(" "),
    /Slowed 1 while the spell is Sustained \(up to 1 minute\)\./
  );
  const up = readResults(puppet, { durationText: "up to 1 minute", sustained: true });
  assert.equal(up[1].conds[0].duration.value, 1);
  assert.equal(readResults(puppet, { durationText: "", sustained: true })[1].gm, true);
  assert.equal(
    readResults(puppet, { durationText: "1 minute", sustained: true, sustainEnds: false })[1].gm,
    true
  ); /* live test: the setting off keeps them the GM's */ /* no duration to read: the GM's, as before */
});

import * as MI from "../../scripts/mirrorlogic.mjs";
import * as SSL from "../../scripts/spellsavelogic.mjs";
import * as CHL from "../../scripts/championlogic.mjs";
import * as DCL from "../../scripts/dclogic.mjs";
t("0.13.7: Phantasmal Killer's results read (damage words, nested inline rolls), its damage by degree", () => {
  const pk = `<p>You create a phantasmal image.</p><hr /><p><strong>Critical Success</strong> The target is unaffected.</p><p><strong>Success</strong> The target takes @Damage[4d6[mental]] damage and is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 1}.</p><p><strong>Failure</strong> The target takes @Damage[(max(8,@item.rank*2))d6[mental]] damage and is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 2}.</p><p><strong>Critical Failure</strong> The target is so afraid it might die. It must attempt a @Check[fortitude|against:spell|options:damaging-effect,inflicts:fleeing,inflicts:frightened|traits:incapacitation] save; if the target fails, it dies. On a successful Fortitude save, the target takes @Damage[(max(12,@item.rank*3))d6[mental]] damage, is @UUID[Compendium.pf2e.conditionitems.Item.sDPxOjQ9kx2RZE8D]{Fleeing} until the end of its next turn, and is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 4}.</p><hr /><p><strong>Heightened (+1)</strong> The damage increases by 2d6 on a failure.</p>`;
  const tx = degreeTexts(pk);
  assert.equal(tx[1], "The target takes 8d6 mental damage and is Frightened 2.");
  assert.equal(tx[2], "The target takes 4d6 mental damage and is Frightened 1.");
  const r = readResults(pk, { durationText: "" });
  assert.deepEqual(r[2].conds, [{ slug: "frightened", value: 1, duration: null }]);
  assert.equal(r[2].gm, false);
  assert.equal(r[2].damage, true);
  assert.deepEqual(r[1].conds, [{ slug: "frightened", value: 2, duration: null }]);
  assert.equal(r[1].gm, false);
  assert.equal(r[0].gm, true);
  assert.equal(r[3].unaffected, true);
  const h = SSL.degreeHtml(pk);
  assert.match(h[2], /@Damage\[4d6\[mental\]\]/);
  assert.equal(Object.keys(h).length, 4);
  assert.deepEqual(SSL.degreeDamageOf(tx[2], ["{4d6[mental]}"]), { formulas: ["{4d6[mental]}"] });
  assert.equal(SSL.degreeDamageOf(tx[0], ["{12d6[mental]}"]), null); /* another save first: the GM's */
  assert.equal(SSL.degreeDamageOf("The target takes half damage.", ["{4d6}"]), null);
  assert.equal(SSL.degreeDamageOf(tx[2], []), null);
  assert.equal(SSL.saveHead("Test Hero", { value: 19, dc: 27, degree: 1 }), "Test Hero: 19 vs DC 27, failure.");
  assert.equal(SSL.saveHead("Test Hero", { value: 13, dc: null, degree: 1 }), "Test Hero: 13, failure.");
  assert.equal(SSL.saveHead("Test Hero", { value: null, dc: 27, degree: 2 }), "Test Hero: DC 27, success.");
  assert.equal(SSL.hasOwnDamage({ system: { damage: {} } }), false); /* 0.13.8: Phantasmal Killer: damage only in its degree text */
  assert.equal(SSL.hasOwnDamage({ system: { damage: { a: { formula: "2d6" } } } }), true);
  assert.equal(SSL.hasOwnDamage(null), false);
  /* 0.13.9: the save behind an area's damage line */
  const tbs = SSL.toolbeltSave({ dc: 26, basic: true, statistic: "reflex" }, { success: "success", value: 33, statistic: "reflex" });
  assert.deepEqual(tbs, { statistic: "reflex", value: 33, dc: 26, degree: 2, basic: true, private: false });
  assert.equal(SSL.areaSaveLine(tbs), "Reflex 33 vs DC 26: success, half damage.");
  assert.equal(SSL.areaSaveLine({ ...tbs, degree: 0 }), "Reflex 33 vs DC 26: critical failure, double damage.");
  assert.equal(SSL.areaSaveLine({ ...tbs, dc: null }), "Reflex 33: success, half damage.");
  assert.equal(SSL.areaSaveLine({ ...tbs, value: null, basic: false }), "Reflex against DC 26: success.");
  assert.equal(SSL.toolbeltSave({}, { success: "nope" }), null);
  /* 0.13.9: a champion's reaction picks the blow */
  const bl = (o = {}) => ({ type: "damage-taken", actor: "A.mira", name: "Mira", ally: true, enemy: true, runner: false, feet: 10, ...o });
  assert.equal(CHL.championAlly([bl()]).state, "on");
  assert.equal(CHL.championAlly([bl({ feet: 20 })]).state, "gm");
  assert.equal(CHL.championAlly([bl({ enemy: false })]).state, "gm");
  assert.equal(CHL.championAlly([bl({ runner: true })]).state, "runner");
  assert.equal(CHL.championAlly([bl({ actor: "A.tobin", name: "Tobin" }), bl()], { targeted: ["A.mira"] }).blow.name, "Mira");
  assert.equal(CHL.championAlly([bl({ actor: "A.tobin", name: "Tobin" })], { targeted: ["A.mira"] }).state, "gm");
  assert.equal(CHL.championAlly([bl({ type: "damage-roll", name: "Tobin", actor: "A.tobin" }), bl()]).blow.name, "Tobin");
  assert.equal(
    CHL.championWords({ state: "on", name: "Retributive Strike", level: 6, allyName: "Mira", back: { amount: 4 } }),
    "Retributive Strike: Champion's Resistance (8 against all damage) on Mira against the blow that already landed: 4 HP given back."
  );
  assert.equal(CHL.championWords({ state: "gm", name: "Retributive Strike", why: "x" }, { gm: false }), "");
  assert.equal(
    CHL.championWords({ state: "on", name: "Retributive Strike", level: 6, allyName: "Mira" }),
    "Retributive Strike: Mira gets Champion's Resistance (8 against all damage) against the enemy's blow; it comes off once that damage is applied."
  );
  assert.ok(CHL.CHAMPION_REACTIONS.has("retributive-strike"));
  assert.equal(SSL.saveHead("Test Hero", { degree: 3 }), "Test Hero: critical success.");
  assert.deepEqual(
    spellSaveWords(
      [
        { state: "damage", name: "Test Hero", total: 31, formula: "8d6[mental]", types: ["mental"] },
        { state: "on", name: "Test Hero", cond: "frightened", value: 2 },
      ],
      { head: "Test Hero: 19 vs DC 27, failure." }
    ),
    ["Test Hero: 19 vs DC 27, failure.", "Test Hero takes 31 mental damage (8d6[mental]).", "Test Hero: Frightened 2."]
  );
  assert.deepEqual(spellSaveWords([], { head: "Test Hero: 30 vs DC 27, success." }), []);
  /* the inline rule: labels win, brackets inside, two parts */
  assert.equal(DCL.inlineDamageWords("takes @Damage[2d6[fire]]{2d6 fire damage} now"), "takes 2d6 fire damage now");
  assert.equal(DCL.formulaWords("2d6[fire],1d6[persistent,fire]"), "2d6 fire, 1d6 persistent fire");
  assert.equal(DCL.formulaWords("(@item.rank)d6[cold]"), "Xd6 cold");
  assert.equal(plainText("takes @Damage[(max(8,@item.rank*2))d6[mental]] damage"), "takes 8d6 mental damage");
  assert.equal(SSL.DAMAGE_PHRASE.test("takes 2d6 persistent fire damage"), true);
  SSL.DAMAGE_PHRASE.lastIndex = 0;
});
t("0.13.7: Mirror Image's chance, outcomes, words and damage marks", () => {
  assert.deepEqual(MI.mirrorDie(3), { formula: "1d4", you: 1 });
  assert.deepEqual(MI.mirrorDie(2), { formula: "1d6", you: 2 });
  assert.deepEqual(MI.mirrorDie(1), { formula: "1d6", you: 3 });
  assert.equal(MI.mirrorDie(0), null);
  assert.equal(MI.mirrorOutcome(0, 3).why, "none");
  assert.deepEqual(MI.mirrorOutcome(1, 3), { you: false, degree: 1, destroy: true, why: "miss" });
  assert.deepEqual(MI.mirrorOutcome(2, 3, 1), { you: true, degree: 2, destroy: false, why: "you" });
  assert.deepEqual(MI.mirrorOutcome(2, 3, 2), { you: false, degree: 1, destroy: true, why: "image" });
  assert.deepEqual(MI.mirrorOutcome(2, 2, 2), { you: true, degree: 2, destroy: false, why: "you" });
  assert.deepEqual(MI.mirrorOutcome(2, 2, 3).why, "image");
  assert.deepEqual(MI.mirrorOutcome(2, 1, 3).why, "you");
  assert.deepEqual(MI.mirrorOutcome(2, 1, 4).why, "image");
  assert.deepEqual(MI.mirrorOutcome(3, 3, 4), { you: true, degree: 2, destroy: true, why: "crit" });
  assert.deepEqual(MI.mirrorOutcome(3, 3, 1), { you: true, degree: 3, destroy: false, why: "you" });
  assert.equal(MI.mirrorOutcome(2, 0, 1).why, "none");
  assert.match(
    MI.mirrorWords("Ogre Boss", MI.mirrorOutcome(2, 3, 3), { die: { formula: "1d4", result: 3 }, left: 2 }),
    /^Mirror Image \(1d4: 3\): the attack hits an image instead of Ogre Boss.*2 images left\.$/
  );
  assert.match(MI.mirrorWords("Ogre Boss", MI.mirrorOutcome(1, 1), { left: 0 }), /no images left: Mirror Image ends\.$/);
  assert.match(
    MI.mirrorWords("Ogre Boss", MI.mirrorOutcome(3, 2, 6), { die: { formula: "1d6", result: 6 }, left: 1 }),
    /roll damage as a hit, not a critical\). 1 image left\./
  );
  const mark = { why: "image", item: "Actor.a.Item.w", at: 1000 };
  assert.equal(MI.mirrorDamage(mark, { item: "Actor.a.Item.w", at: 5000 }), "block");
  assert.equal(MI.mirrorDamage(mark, { item: "Actor.a.Item.x", at: 5000 }), null); /* another weapon or spell: lands */
  assert.equal(MI.mirrorDamage(mark, { item: "Actor.a.Item.w", at: 200000 }), null); /* too late */
  assert.equal(MI.mirrorDamage({ ...mark, undone: true }, { item: "Actor.a.Item.w", at: 5000 }), null);
  assert.equal(
    MI.mirrorDamage({ ...mark, spent: true }, { item: "Actor.a.Item.w", at: 5000 }),
    null
  ); /* review 1: a later attack ended it */
  assert.equal(MI.mirrorDamage({ ...mark, why: "crit" }, { item: "Actor.a.Item.w", at: 5000 }, { crit: true }), "halve");
  assert.equal(MI.mirrorDamage({ ...mark, why: "crit" }, { item: "Actor.a.Item.w", at: 5000 }), null);
  assert.equal(MI.mirrorDamage({ ...mark, why: "you" }, { item: "Actor.a.Item.w", at: 5000 }), null);
  assert.ok(ACTOR_KEYS.includes("lastMirror"));
});

t("0.13.11: spell damage for every caster (sd-1): degrees, multipliers, healing and undead, the plan, the words, squares", () => {
  assert.equal(SD.degreeOf("criticalSuccess"), 3);
  assert.equal(SD.degreeOf("failure"), 1);
  assert.equal(SD.degreeOf("critical-failure"), 0);
  assert.equal(SD.degreeOf(2), 2);
  assert.equal(SD.degreeOf("maybe"), null);
  assert.deepEqual([0, 1, 2, 3].map(SD.basicMultiplier), [2, 1, 0.5, 0]);
  assert.equal(SD.attackMultiplier(3), 2);
  assert.equal(SD.attackMultiplier(3, true), 1);
  assert.equal(SD.attackMultiplier(2), 1);
  assert.equal(SD.attackMultiplier(2, true), 0.5);
  assert.equal(SD.attackMultiplier(1), 0);
  assert.equal(SD.attackMultiplier(null), null);
  /* Heal: the living healed, undead harmed (with its save), a construct untouched; Harm: undead healed; Soothe heals anyone */
  const heal = { healing: true, types: ["vitality"] },
    harm = { healing: false, types: ["void"] },
    soothe = { healing: true, types: ["untyped"] };
  assert.equal(SD.meets(heal, { mode: "living" }), "heal");
  assert.equal(SD.meets(heal, { mode: "undead", undeadHealing: true }), "harm");
  assert.equal(SD.meets(heal, { mode: "construct" }), "none");
  assert.equal(SD.meets(harm, { mode: "living" }), "harm");
  assert.equal(SD.meets(harm, { mode: "undead", undeadHealing: true }), "heal");
  assert.equal(SD.meets(soothe, { mode: "construct" }), "heal");
  assert.equal(SD.meets({ healing: false, types: ["fire"] }, { undeadHealing: true }), "harm");
  assert.equal(SD.meets({ healing: true, types: ["void"] }, { mode: "living" }), "harm"); /* review 3 */
  assert.equal(SD.meets({ healing: true, types: ["void"] }, { mode: "undead", undeadHealing: true }), "heal");
  assert.deepEqual(SD.damageWords([{ name: "W", state: "gm", why: "x" }], { gm: false }), []); /* review 12 */
  /* the plan */
  assert.deepEqual(SD.planTarget({ meets: "harm", basic: true, save: null }), { state: "wait", why: "waiting on its save" });
  assert.deepEqual(SD.planTarget({ meets: "harm", basic: true, save: 2 }), { state: "apply", multiplier: 0.5, why: "success, half damage" });
  assert.deepEqual(SD.planTarget({ meets: "harm", basic: true, save: 0 }), {
    state: "apply",
    multiplier: 2,
    why: "critical failure, double damage",
  });
  assert.equal(SD.planTarget({ meets: "harm", basic: true, save: 3 }).state, "none");
  assert.equal(SD.planTarget({ meets: "harm", basic: true, save: 1, done: "cm" }).state, "skip");
  assert.equal(SD.planTarget({ meets: "harm", basic: true, save: 1, done: "hand" }).state, "hand");
  assert.deepEqual(SD.planTarget({ meets: "heal", basic: true, save: null }), { state: "apply", multiplier: -1, why: "healed" });
  assert.equal(SD.planTarget({ meets: "none" }).state, "none");
  assert.equal(SD.planTarget({ meets: "harm", otherSave: true }).state, "gm");
  assert.deepEqual(SD.planTarget({ meets: "harm", attack: true, attackDegree: 3 }), {
    state: "apply",
    multiplier: 2,
    why: "critical hit, double damage",
  });
  assert.equal(SD.planTarget({ meets: "harm", attack: true, attackDegree: 3, rolledCrit: true }).multiplier, 1);
  assert.equal(SD.planTarget({ meets: "harm", attack: true, attackDegree: 2, rolledCrit: true }).multiplier, 0.5);
  assert.equal(SD.planTarget({ meets: "harm", attack: true, attackDegree: 1 }).state, "none");
  assert.equal(SD.planTarget({ meets: "harm", attack: true, attackDegree: null }).state, "gm");
  assert.deepEqual(SD.planTarget({ meets: "harm" }), { state: "apply", multiplier: 1, why: "full damage" });
  /* the words: players never see hidden rows or the GM's */
  const rows = [
    { name: "Goblin", state: "applied", why: "success, half damage", degree: 2, taken: "c" },
    { name: "Hidden One", state: "none", why: "critical success, no damage", degree: 3, hidden: true },
    { name: "Valeros", state: "none", why: "critical success, no damage", degree: 3 },
    { name: "Orc", state: "wait", why: "waiting on its save" },
    { name: "Ogre", state: "wait", why: "waiting on its save" },
    { name: "Imp", state: "applied", why: "critical hit, double damage", degree: null, taken: "c" },
    { name: "Rat", state: "applied", why: "hit", degree: null, taken: "c" },
    { name: "Bat", state: "hand", why: "applied by hand" },
    { name: "Cat", state: "hand", why: "applied by hand", inRow: true },
    { name: "Wight", state: "gm", why: "no attack roll at it was found: left to you" },
    { name: "Cleric", state: "applied", why: "healed", healed: true, taken: "c" },
    { name: "Monk", state: "applied", why: "healed", healed: true, taken: null },
    { name: "Bard", state: "none", why: "critical success, no damage", degree: 3, inRow: true },
  ];
  assert.deepEqual(SD.damageWords(rows), [
    "Hidden One, Valeros: critical success, no damage.",
    "Orc, Ogre: waiting on their saves.",
    "Imp: critical hit, double damage.",
    "Bat: applied by hand.",
    "Wight: no attack roll at it was found: left to you.",
    "Monk: healed.",
    "Bard: no damage.",
  ]);
  assert.deepEqual(SD.damageWords(rows, { gm: false }), [
    "Valeros: critical success, no damage.",
    "Orc, Ogre: waiting on their saves.",
    "Imp: critical hit, double damage.",
    "Monk: healed.",
    "Bard: no damage.",
  ]);
  assert.deepEqual(
    SD.damageWords([
      { name: "A", state: "gm", why: "its save isn't basic: left to you" },
      { name: "B", state: "gm", why: "its save isn't basic: left to you" },
    ]),
    ["A, B: their save isn't basic: left to you."]
  );
  assert.deepEqual(SD.damageWords([rows[10]], { undone: true }), ["Healing undone by the GM: Cleric."]);
  assert.match(SD.damageWords(rows, { undone: true })[0], /^Damage undone by the GM: Goblin, /);
  assert.deepEqual(SD.damageWords([]), []);
  /* squares: a large creature covers four, a small one shares one */
  assert.deepEqual(SD.squareCentres(0, 0, 2, 2, 100), [
    { x: 50, y: 50 },
    { x: 50, y: 150 },
    { x: 150, y: 50 },
    { x: 150, y: 150 },
  ]);
  assert.deepEqual(SD.squareCentres(100, 100, 0.5, 0.5, 100), [{ x: 125, y: 125 }]);
  assert.equal(SD.casterCounts("burst"), true);
  assert.equal(SD.casterCounts("emanation"), false);
  assert.equal(SD.casterCounts("cone"), false);
  assert.ok(OUTSIDE.some(e => e.feature === "spell-damage"));
});

import * as IML from "../../scripts/immunitylogic.mjs";
t("0.14.0: saves that aren't spells (A2), the better reader (A1, B2), temporary immunity (C4)", () => {
  const C = id => `@UUID[Compendium.pf2e.conditionitems.Item.${id}]`;
  /* Frightful Presence, as PF2e's glossary localizes it (read live 2026-12-15) */
  const fp = `<p>0 feet. @Check[will|dc:|options:area-effect,inflicts:frightened]</p>\n<hr />\n<p>A creature that first enters the area must attempt a Will save.</p>\n<p>Regardless of the result of the saving throw, the creature is temporarily immune to this monster's Frightful Presence for 1 minute.</p>\n<hr />\n<p><strong>Critical Success</strong> The creature is unaffected by the presence.</p>\n<p><strong>Success</strong> The creature is ${C("TBSHQspnbcqxsmjL")}{Frightened 1}.</p>\n<p><strong>Failure</strong> The creature is ${C("TBSHQspnbcqxsmjL")}{Frightened 2}.</p>\n<p><strong>Critical Failure</strong> The creature is ${C("TBSHQspnbcqxsmjL")}{Frightened 4}.</p>`;
  assert.equal(SSL.isSaveText(fp), true);
  const r = readResults(fp, {});
  assert.deepEqual(r[2].conds, [{ slug: "frightened", value: 1, duration: null }]);
  assert.deepEqual(r[0].conds, [{ slug: "frightened", value: 4, duration: null }]);
  assert.equal(r[3].conds.length, 0);
  const im = IML.readImmunity(fp);
  assert.equal(im.length, 1);
  assert.deepEqual(im[0].degrees, [0, 1, 2, 3]);
  assert.deepEqual(im[0].duration, { value: 1, unit: "minutes" });
  assert.equal(im[0].all, false);
  assert.equal(im[0].gm, false);
  assert.equal(IML.immunityFor(im, 3), im[0]);
  /* Stench: the body's "must succeed ... or become" with a bracket: the GM's; immunity only on a success, to every stench aura */
  const st = `<p>10 feet. @Check[fortitude|dc:14|options:area-effect,inflicts:sickened,inflicts:slowed]</p>\n<hr />\n<p>A creature entering the aura or starting its turn in the area must succeed at a Fortitude save or become ${C("fesd1n5eVhpCSS18")}{Sickened 1} (plus ${C("xYTAsEpcJE1Ccni3")}{Slowed 1} as long as it's sickened on a critical failure). A creature that succeeds at its save or recovers from being sickened is temporarily immune to all stench auras for 1 minute.</p>`;
  assert.equal(SSL.isSaveText(st), true);
  const sr = readResults(st, {});
  /* 0.14.2: sickened from anything but a spell ends by Retch, so the failure's Sickened 1 is read now */
  assert.deepEqual(sr[1].conds, [{ slug: "sickened", value: 1, duration: null }]);
  assert.equal(sr[1].gm, false);
  /* 0.14.7: the critical failure's "plus slowed as long as it's sickened" is read, and ends with sickened */
  assert.equal(sr[0].gm, false);
  assert.deepEqual(sr[0].conds[1], { slug: "slowed", value: 1, duration: { unit: "unlimited" }, while: "sickened" });
  const si = IML.readImmunity(st);
  assert.deepEqual(si[0].degrees, [2, 3]);
  assert.equal(si[0].all, true);
  assert.equal(IML.immunityFor(si, 1), null);
  /* a plain "must succeed ... or fall prone" */
  const pr = `<p>The creature you hit must succeed at a @Check[reflex|dc:20] save or fall ${C("j91X7x0XSomq8d60")}{Prone}.</p>`;
  const pt = degreeTexts(pr);
  assert.equal(pt[1], "It falls Prone.");
  const prr = readResults(pr, {});
  assert.deepEqual(prr[1].conds, [{ slug: "prone", value: null, duration: null }]);
  assert.deepEqual(prr[0].conds, prr[1].conds);
  assert.deepEqual(
    readResults(`<p>A creature struck by it must succeed at a @Check[fortitude|dc:18] save or become ${C("x")}{Dazzled} for 1 round.</p>`, {})[1].conds,
    [{ slug: "dazzled", value: null, duration: { value: 1, unit: "rounds", expiry: "turn-start", whose: "caster" } }]
  );
  /* what isn't a save's text */
  const scare = `<p>Attempt an @Check[intimidation|defense:will] check against the Will DC of a living creature. The creature is temporarily immune for 1 minute.</p><hr /><p><strong>Critical Success</strong> The target must attempt a @Check[fortitude|against:intimidation] save against your Intimidation DC.</p><p><strong>Success</strong> The target becomes frightened 2.</p>`;
  assert.equal(SSL.isSaveText(scare), false);
  assert.equal(SSL.isSaveText(`<p>Saving Throw @Check[fortitude|dc:17]</p><p><strong>Stage 1</strong> drained 1 (1 round)</p>`), false);
  assert.equal(SSL.isSaveText(`<p>No check here. Critical Success unaffected.</p>`), false);
  assert.equal(SSL.isSaveText(`<p>Attempt an Athletics check against its Fortitude DC, then @Check[reflex|dc:20].</p>`), false);
  assert.equal(SSL.isSaveText(`<p>Attempt a DC 5 flat check, then the target makes a @Check[will|dc:20] save.</p>`), true);
  /* Drain Life (an eidolon's Strike): read by degree; its extra damage and temporary HP stay the GM's (rest) */
  const dl = `<p>Your eidolon Strikes a living enemy. If the Strike hits and deals damage, the target must attempt a @Check[fortitude|options:damaging-effect,inflicts:drained] save against your spell DC.</p><hr /><p><strong>Critical Success</strong> No effect.</p>\n<p><strong>Success</strong> Your eidolon drains a small amount of life force. The enemy takes additional void damage equal to half your level.</p>\n<p><strong>Failure</strong> Your eidolon drains enough life force to satisfy itself. The enemy takes additional void damage equal to half your level and is ${C("4D2KBtexWXa6oUMR")}{Drained 1}. Your eidolon gains temporary Hit Points equal to the enemy's level, which last for 1 minute.</p>\n<p><strong>Critical Failure</strong> As failure, but the enemy is ${C("4D2KBtexWXa6oUMR")}{Drained 2} and the temporary Hit Points are equal to double the enemy's level.</p>`;
  assert.equal(SSL.isSaveText(dl), true);
  const dr = readResults(dl, {});
  assert.equal(dr[1].gm, true); /* "additional void damage equal to half your level and is Drained 1": too much for the plain reader */
  /* B2: increases */
  assert.deepEqual(SSL.increaseOf("The target increases its slowed condition by 1, to a maximum of Slowed 4."), {
    slug: "slowed",
    value: 1,
    add: true,
    max: 4,
    duration: null,
  });
  assert.deepEqual(SSL.increaseOf("Its drained condition increases by 1.") ?? "none", "none"); /* the other word order: not read (left to the plain reader, which sends it to the GM) */
  assert.equal(SSL.increaseOf("If it fails, it increases its slowed condition by 1."), false);
  assert.equal(SSL.increaseOf("It increases its blinded condition by 1."), false);
  assert.equal(SSL.increaseOf("It falls prone."), null);
  const inc = readResults(
    `<p>@Check[fortitude|dc:20]</p><p><strong>Success</strong> The target is unaffected.</p><p><strong>Failure</strong> The target increases its slowed condition by 1, to a maximum of slowed 4.</p><p><strong>Critical Failure</strong> The target increases its slowed condition by 2, to a maximum of Slowed 4.</p>`,
    {}
  );
  assert.deepEqual(inc[1].conds, [{ slug: "slowed", value: 1, add: true, max: 4, duration: null }]);
  assert.equal(inc[1].gm, false);
  assert.equal(inc[0].conds[0].value, 2);
  assert.deepEqual(
    spellSaveWords([{ state: "on", name: "Goblin", cond: "slowed", value: 3, add: 1 }]),
    ["Goblin: Slowed 3 (raised by 1)."]
  );
  /* immunity sentences */
  const one = h => IML.readImmunity(h)[0];
  assert.deepEqual(one(`<p><strong>Critical Success</strong> The target is unaffected and is temporarily immune for 24 hours.</p>`).degrees, [3]);
  assert.deepEqual(one(`<p><strong>Critical Success</strong> The target is unaffected and is temporarily immune for 24 hours.</p>`).duration, { value: 24, unit: "hours" });
  assert.deepEqual(one(`<p>Once it succeeds at this save, the animal is temporarily immune for 1 minute.</p>`).degrees, [2, 3]);
  assert.equal(one(`<p>Once it succeeds at this save, the animal is temporarily immune for 1 minute.</p>`).gm, false);
  assert.deepEqual(one(`<p>Once a creature attempts this save, it's temporarily immune for 1 hour.</p>`).degrees, [0, 1, 2, 3]);
  assert.equal(one(`<p>A creature that critically fails is also blinded and is then temporarily immune to being blinded by poison fizz for 1 hour.</p>`).gm, true);
  assert.equal(one(`<p>Regardless of the outcome, the enemy is then temporarily immune to any further damage from Cry Havoc!</p>`).gm, true);
  assert.equal(one(`<p>The creature is then temporarily immune for 1 hour unless it is undead.</p>`).gm, true);
  assert.equal(IML.readImmunity(`<p>Nothing.</p>`).length, 0);
  /* review fixes: plurals, other forms, weeks, a critical failure's part, a flat check, a later save's sentence, "or be" */
  assert.deepEqual(one(`<p>Creatures that succeed at their saves are temporarily immune for 1 minute.</p>`).degrees, [2, 3]);
  assert.deepEqual(one(`<p>On a failed save, the creature is temporarily immune for 1 hour.</p>`).degrees, [0, 1]);
  assert.deepEqual(one(`<p>The creature is then temporarily immune for 1 week.</p>`).duration, { value: 7, unit: "days" });
  assert.deepEqual(one(`<p>A creature that critically fails is also blinded and is then temporarily immune to being blinded by poison fizz for 1 hour.</p>`).degrees, [0]);
  assert.equal(IML.immunityFor(IML.readImmunity(`<p>A creature that critically fails is then temporarily immune for 1 hour.</p>`), 2), null);
  assert.equal(SSL.isSaveText(`<p>@Check[flat|dc:5] then @Check[will|dc:20].</p>`), true);
  assert.equal(SSL.isSaveText(`<p>@Check[flat|dc:5] only.</p>`), false);
  /* 0.14.1 (part 3): with one save in the text, whenever it is rolled it is this one, so the head no longer sends it to the GM; with two
     saves a head naming another moment still does (0.14.0 review F4) */
  assert.equal(readResults(`<p>If the creature moves, it must succeed at a @Check[reflex|dc:20] save or fall ${C("j")}{Prone}.</p>`, {})[1].gm, false);
  assert.equal(readResults(`<p>When the wight hits a creature, the creature must succeed at a @Check[reflex|dc:20] save or fall ${C("j")}{Prone}.</p>`, {})[1].gm, false);
  assert.equal(
    readResults(`<p>Make a @Check[will|dc:18] save. If the creature moves, it must succeed at a @Check[reflex|dc:20] save or fall ${C("j")}{Prone}.</p>`, {})[1].gm,
    true
  );
  assert.deepEqual(readResults(`<p>The target must succeed at a @Check[will|dc:20] save or be ${C("j")}{Dazzled} for 1 round.</p>`, {})[1].conds.map(c => c.slug), ["dazzled"]);
  /* a degree's immunity sentence isn't left to the GM as "the rest" */
  assert.equal(readResults(`<p>@Check[will|dc:20]</p><p><strong>Critical Success</strong> The target is unaffected and is temporarily immune for 24 hours.</p><p><strong>Failure</strong> The target is ${C("t")}{Frightened 1}.</p>`, {})[3].rest, false);
  /* which sources an immunity covers */
  const k = { name: "Frightful Presence", uuid: "A.x.Item.fp", by: "A.x", all: false };
  assert.equal(IML.covers(k, { name: "Frightful Presence", uuid: "A.x.Item.fp", by: "A.x" }), true);
  assert.equal(IML.covers(k, { name: "Frightful Presence", uuid: "A.y.Item.fp", by: "A.y" }), false); /* another dragon's */
  assert.equal(IML.covers({ ...k, all: true, name: "Stench" }, { name: "stench", uuid: "A.z.Item.s", by: "A.z" }), true);
  assert.equal(IML.covers(null, { name: "x" }), false);
  assert.equal(IML.immunityName("Frightful Presence", "Goblin Boss"), "Immune: Frightful Presence (Goblin Boss)");
  assert.equal(IML.immunityName("Stench", null), "Immune: Stench");
  assert.deepEqual(
    spellSaveWords([{ state: "immunity", name: "Test Hero", source: "Frightful Presence (Goblin Boss)", duration: { value: 1, unit: "minutes" } }], { gm: false }),
    ["Test Hero is temporarily immune to Frightful Presence (Goblin Boss) for 1 minute."]
  );
  assert.deepEqual(spellSaveWords([{ state: "immune", why: "temporary", name: "Test Hero", source: "Stench" }], { gm: false }), [
    "Test Hero is still temporarily immune to Stench: nothing goes on.",
  ]);
});

t("0.14.1: Escape, linked effects by degree, a critical-failure bracket, build-ups, degree-bound new saves and DC drops, walking saves", () => {
  const C = (id, l) => `@UUID[Compendium.pf2e.conditionitems.Item.${id}]{${l}}`;
  const R = o => [0, 1, 2, 3].map(i => o?.[i] ?? null);
  /* part 1: Escape (Grasping Snare, Stitching Strike, Binding Snare, Returning Starknife wordings) */
  assert.deepEqual(SSL.escapeOf("The creature is immobilized for 1 minute or until it Escapes (DC 26)."), {
    text: "The creature is immobilized for 1 minute.",
    at: 40,
    dc: 26,
    other: null,
  });
  assert.equal(SSL.escapeOf("The target is also immobilized for 1 round or until it Escapes against your spell DC.").dc, "save");
  assert.equal(SSL.escapeOf("It is restrained until it Escapes (the DC is your spell DC).").dc, "save");
  assert.equal(SSL.escapeOf("The creature is Restrained for 1 round (Escape DC 28).").dc, 28);
  assert.equal(SSL.escapeOf("The creature takes full damage and is Restrained with an Escape DC of 24.").dc, 24);
  assert.equal(SSL.escapeOf("The target is restrained or until the spell ends.") , null);
  assert.deepEqual(SSL.escapeSentence("It can attempt to Escape (the DC is your spell DC)."), { dc: "save", slug: null });
  assert.deepEqual(SSL.escapeSentence("The creature can attempt to Escape against your spell DC to remove the restrained condition."), {
    dc: "save",
    slug: "restrained",
  });
  assert.equal(SSL.escapeSentence("It runs away."), null);
  const grasp = R(
    readResults(
      `<p>@Check[reflex|dc:20]</p><p><strong>Success</strong> Unaffected.</p><p><strong>Failure</strong> The target is ${C("a", "Immobilized")} for 1 round or until it Escapes.</p><p><strong>Critical Failure</strong> The target is ${C("r", "Restrained")} for 1 minute or until it Escapes (the DC is your spell DC).</p>`,
      { durationText: "1 minute" }
    )
  );
  assert.deepEqual(grasp[1].conds.map(c => [c.slug, c.escape, c.duration?.value, c.duration?.unit]), [["immobilized", { dc: "save" }, 1, "rounds"]]);
  assert.deepEqual(grasp[0].conds.map(c => [c.slug, c.escape, c.duration?.value, c.duration?.unit]), [["restrained", { dc: "save" }, 1, "minutes"]]);
  assert.equal(grasp[1].gm, false);
  assert.deepEqual(DCL.newSaveResult(3, "escape"), { remove: true });
  assert.deepEqual(DCL.newSaveResult(2, "escape"), { remove: true });
  assert.equal(DCL.newSaveResult(1, "escape"), null);
  assert.deepEqual(DCL.newSaveResult(0, "escape"), { noEscape: true });
  {
    /* 0.14.21: barred from trying until its next turn begins */
    const at = (round, turn, more = {}) => ({ id: "f", started: true, round, turn, turns: [{ id: "a" }, { id: "b" }, { id: "c" }], ...more }),
      t = { combat: "f", round: 2, who: "b", own: true };
    assert.deepEqual([at(2, 1), at(2, 2), at(3, 0), at(3, 1), at(4, 0), at(2, 1, { started: false }), at(2, 1, { id: "g" }), null].map(c => DCL.sinceItsTurn(t, c)), [true, true, true, false, false, false, false, false]);
    assert.equal(DCL.sinceItsTurn({ ...t, own: false }, at(2, 1)), false);
    assert.equal(DCL.sinceItsTurn(null, at(2, 1)), false);
  }
  assert.equal(DCL.escapeWords({ escape: { dc: 26 } }), "Escape (Athletics or Acrobatics, DC 26) ends it.");
  assert.equal(DCL.escapeWords({ escape: { dc: 26 } }, false), "Escape (Athletics or Acrobatics) ends it.");
  assert.equal(
    DCL.resultWords({ name: "Test Hero", slug: "immobilized", noEscape: true }),
    "Test Hero stays immobilized and can't try to Escape again until its next turn."
  );
  /* part 2: linked spell effects by degree */
  const links = SSL.effectLinks(
    `<p>@Check[will|dc:20]</p><p><strong>Failure</strong> @UUID[Compendium.pf2e.spell-effects.Item.abc]{Spell Effect: Leaden Steps}</p><p>@UUID[Compendium.pf2e.spell-effects.Item.def]{Spell Effect: X (Critical Failure)}</p><p>@UUID[Compendium.pf2e.spell-effects.Item.ghi]{Spell Effect: Y}</p>`
  );
  assert.deepEqual(
    links.map(l => [l.name, l.degrees, l.inDegree]),
    [
      ["Spell Effect: Leaden Steps", [1], 1],
      ["Spell Effect: X (Critical Failure)", [0], null],
      ["Spell Effect: Y", null, null],
    ]
  );
  assert.deepEqual(SSL.effectLinks(`<p>@UUID[Compendium.pf2e.spell-effects.Item.q]{Spell Effect: Z (Failure or Critical Failure)}</p>`)[0].degrees, [1, 0]);
  const deg = v => ({ label: `PF2E.Check.Result.Degree.Check.${v}`, value: v });
  assert.deepEqual(SSL.degreeChoiceOf([{ key: "FlatModifier" }, { key: "ChoiceSet", choices: [deg("failure"), deg("criticalFailure")] }], 0), { 1: "criticalFailure" });
  assert.equal(SSL.degreeChoiceOf([{ key: "ChoiceSet", choices: [deg("failure")] }], 2), null); /* not this degree's */
  assert.equal(SSL.degreeChoiceOf([{ key: "ChoiceSet", choices: [{ label: "Fire", value: "fire" }] }], 1), false);
  assert.equal(SSL.degreeChoiceOf([], 1), false);
  assert.equal(SSL.degreeChoiceOf([{ key: "ChoiceSet", choices: "{item|flags.x}" }], 1), false); /* a choice from a path isn't the degree's */
  /* part 3: a failure's bracket for the critical failure */
  assert.deepEqual(SSL.critBracket("The target is Sickened 1 (Sickened 2 on a critical failure)."), {
    fail: "The target is Sickened 1.",
    crit: "The target is Sickened 2.",
  });
  assert.equal(SSL.critBracket("The target is frightened 1."), null);
  const fr = R(readResults(`<p>@Check[will|dc:20]</p><p><strong>Failure</strong> The target is ${C("f", "Frightened 1")} (${C("f", "Frightened 2")} on a critical failure).</p>`, {}));
  assert.deepEqual(fr[1].conds.map(c => c.value), [1]);
  assert.deepEqual(fr[0].conds.map(c => c.value), [2]);
  /* a critical failure of its own keeps its own words */
  const own = R(
    readResults(
      `<p>@Check[will|dc:20]</p><p><strong>Failure</strong> The target is ${C("f", "Frightened 1")} (${C("f", "Frightened 2")} on a critical failure).</p><p><strong>Critical Failure</strong> The target is ${C("f", "Frightened 3")}.</p>`,
      {}
    )
  );
  assert.deepEqual(own[0].conds.map(c => c.value), [3]);
  /* part 4: build-ups (Drain Life's wording, the inline bracket, "Further failed saves") */
  const drain = `<p>When the wight damages a living creature with its claw, the target must succeed at a @Check[fortitude|dc:20] save or become ${C("d", "Drained 1")}. Further damage dealt by the wight increases the drained condition value by 1 on a failed save, to a maximum of drained 4.</p>`;
  const dr = R(readResults(drain, {}));
  assert.deepEqual(dr[1].conds.map(c => [c.slug, c.value, c.stack]), [["drained", 1, { by: 1, max: 4, any: false }]]);
  assert.equal(dr[1].gm, false);
  assert.deepEqual(SSL.stackOf("The target is drained 1 (or its drained value increases by 1, to a maximum of drained 3)."), {
    text: "The target is drained 1.",
    slug: "drained",
    by: 1,
    max: 3,
    any: true,
  });
  assert.deepEqual(SSL.stackOf("Further failed saves against crystallize increase the slowed condition."), { text: "", slug: "slowed", by: 1, max: null, any: false });
  assert.equal(SSL.stackOf("The target is drained 1."), null);
  /* part 5: a new save bound to its degree, and a DC that drops (a ghoul's Paralysis, Paralyze) */
  assert.deepEqual(SSL.newSaveClause("It can attempt a new save at the end of each of its turns, and the DC cumulatively decreases by 1 on each attempt."), {
    text: "",
    how: "end",
    dcDrop: 1,
  });
  assert.deepEqual(SSL.newSaveClause("The target is frightened, but can attempt a DC 25 Will save at the end of each of its turns to end the effect."), {
    text: "The target is frightened.",
    how: "end",
    dcDrop: 0,
  });
  assert.equal(SSL.newSaveClause("The target is frightened."), null);
  const ghoul = `<p>Any living, non-elf creature hit by a ghoul's attack must succeed at a @Check[fortitude|dc:25|options:inflicts:paralyzed] save or become @UUID[Compendium.pf2e.conditionitems.Item.Paralyzed]. The creature can attempt a new save at the end of each of its turns, and the DC cumulatively decreases by 1 on each such save.</p>`;
  const gh = R(readResults(ghoul, {}));
  assert.equal(gh[1].gm, false);
  assert.deepEqual(gh[1].conds.map(c => [c.slug, c.how, c.dcDrop]), [["paralyzed", "end", 1]]);
  const paralyze = `<p>@Check[will|dc:20]</p><p><strong>Success</strong> The target is ${C("z", "Stunned 1")}.</p><p><strong>Failure</strong> The target is ${C("p", "Paralyzed")} for 1 round.</p><p><strong>Critical Failure</strong> The target is ${C("p", "Paralyzed")} for 4 rounds. At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration by 1 round, or end it entirely on a critical success.</p>`;
  assert.equal(SSL.newSaveRuleFor(paralyze, 0), "duration");
  assert.equal(SSL.newSaveRuleFor(paralyze, 1), null); /* the old u-5: only the critical failure allows it */
  /* an untimed condition with no way to end it stays the GM's */
  assert.equal(R(readResults(`<p>The target must succeed at a @Check[will|dc:20] save or be ${C("p", "Paralyzed")}.</p>`, {}))[1].gm, true);
  /* part 6: walking saves (Petrify) */
  assert.deepEqual(SSL.walkPart("On a failed save, the slowed condition increases by 1 (or 2 on a critical failure).", "slowed"), { up: 1, upCrit: 2, max: null });
  assert.deepEqual(SSL.walkPart("A successful save reduces the slowed condition by 1.", "slowed"), { down: 1, downCrit: null });
  assert.deepEqual(SSL.walkPart("If the slowed condition is reduced to 0, the spell ends.", "slowed"), { zero: true });
  assert.deepEqual(SSL.walkPart("When a creature is unable to act due to the slowed condition from Petrify, it's permanently petrified.", "slowed"), {
    end: "petrified",
  });
  assert.equal(SSL.walkPart("On a failed save, the clumsy condition increases by 1.", "slowed"), null);
  const petrify = `<p>@Check[fortitude|dc:30]</p><p><strong>Success</strong> The target is ${C("s", "Slowed 1")} for 1 round.</p><p><strong>Failure</strong> The target is ${C("s", "Slowed 1")} and must attempt a Fortitude save at the end of each of its turns; this ongoing save has the incapacitation trait. On a failed save, the slowed condition increases by 1 (or 2 on a critical failure). A successful save reduces the slowed condition by 1. When a creature is unable to act due to the slowed condition from Petrify, it's permanently petrified. If the slowed condition is reduced to 0, the spell ends.</p><p><strong>Critical Failure</strong> The target is ${C("x", "Petrified")} permanently.</p>`;
  const pe = R(readResults(petrify, {}));
  assert.equal(pe[1].gm, false);
  assert.deepEqual(pe[1].conds[0].walk, { stat: "fortitude", incapacitation: true, up: 1, upCrit: 2, max: null, down: 1, downCrit: null, end: "petrified" });
  assert.equal(SSL.newSaveRuleFor(petrify, 1), "walk");
  assert.deepEqual(DCL.newSaveResult(0, "walk", { up: 1, upCrit: 2 }), { raise: 2 });
  assert.deepEqual(DCL.newSaveResult(1, "walk", { up: 1, upCrit: 2 }), { raise: 1 });
  assert.deepEqual(DCL.newSaveResult(2, "walk", { down: 1 }), { drop: 1 });
  assert.deepEqual(DCL.newSaveResult(3, "walk", { down: 1, downCrit: 2 }), { drop: 2 });
  assert.equal(DCL.walkSteps({ up: 1, upCrit: 2, down: 1 }), "a failure raises it by 1 (2 on a critical failure); a success lowers it by 1");
  assert.equal(
    DCL.dcCardWords("retry", { name: "Test Hero", slug: "slowed", value: 1, dc: 30, stat: "fortitude", how: "walk", walk: { up: 1, down: 1, incapacitation: true } }),
    "End of Test Hero's turn: a new DC 30 Fortitude save (incapacitation) against slowed 1: a failure raises it by 1; a success lowers it by 1."
  );
  assert.equal(
    DCL.resultWords({ name: "Test Hero", slug: "slowed", raised: { from: 2, to: 3 }, petrified: true }),
    "Test Hero is now slowed 3 (was 2). Test Hero can no longer act: petrified."
  );
  assert.equal(
    DCL.resultWords({ name: "Test Hero", slug: "paralyzed", failed: true, from: null, dcDropped: { from: 25, to: 24 } }),
    "Test Hero stays paralyzed. The DC is now 24."
  );
  /* the independent review's cases (L1 to L8) */
  const sk = SSL.readResult("The target is sickened 1 and must attempt a Fortitude save at the end of each of its turns.");
  assert.equal(sk.gm || sk.rest, true); /* L2: another condition's ongoing save isn't dropped */
  assert.equal(SSL.newSaveClause("It must attempt a Will save at the end of each of its turns, taking 2d6 mental damage on a failure."), null); /* L3 */
  const pf = SSL.degreeTexts(`<p>The target must succeed at a @Check[fortitude|dc:30] save or be ${C("s", "Slowed 1")} and must attempt a Fortitude save at the end of each of its turns. On a failed save, the slowed condition increases by 1 (or 2 on a critical failure). A successful save reduces the slowed condition by 1.</p>`);
  assert.equal(pf[0], undefined); /* L4: the walk's own bracket isn't the save's critical failure */
  assert.deepEqual(SSL.readResult(pf[1]).conds[0].walk?.upCrit, 2); /* L6: the follow-ups come along */
  const web = SSL.readResult("The target is immobilized until it Escapes the web or until the end of your next turn.");
  assert.equal(web.conds.some(c => c.slug === "immobilized") || web.gm || web.rest, true); /* L5: never lost silently */
  assert.equal(SSL.escapeOf("It is immobilized until it Escapes the web.").text, "It is immobilized.");
  assert.equal(SSL.stackOf("Further failed saves against the bite increase the condition value by 1.").slug, null); /* L7 */
  assert.deepEqual(SSL.effectLinks(`<p><strong>Failure</strong> @UUID[Compendium.pf2e.spell-effects.Item.a]{Spell Effect: Q (Success)}</p>`)[0].degrees, []); /* L8 */
  /* the card's line */
  assert.deepEqual(
    spellSaveWords([{ state: "on", name: "Test Hero", cond: "immobilized", value: null, duration: { value: 1, unit: "rounds" }, escape: { dc: 20 } }], { gm: false }),
    ["Test Hero: Immobilized for 1 round or until it Escapes."]
  );
});

import * as ACL from "../../scripts/abilitycondlogic.mjs";
import * as LWL from "../../scripts/lowerlogic.mjs";
t("0.14.2: another condition instead (B7), raised instead, a creature's own swap, conditions that add up and fade (Steal Shadow)", () => {
  const C = l => `@UUID[Compendium.pf2e.conditionitems.Item.x]{${l}}`;
  /* part 1: already affected, another condition instead (a monster's Phantom Amputation, read live 2026-12-15) */
  const pa = `<p>Each time a creature takes damage in a round from the bloody tendril Strike, it believes its hand has been amputated. The creature must succeed at a @Check[will|dc:26] save or become ${C("Frightened 1")} (${C("Frightened 2")} on a critical failure). If the creature is already frightened, it instead becomes ${C("Clumsy 1")} for 24 hours on a failed save (or ${C("Clumsy 2")} for 24 hours on critical failure).</p>`;
  const r = readResults(pa, {});
  assert.deepEqual(r[1].conds, [{ slug: "frightened", value: 1, duration: null }]);
  assert.equal(r[1].already.slug, "frightened");
  assert.deepEqual(r[1].already.conds.map(c => [c.slug, c.value, c.duration?.value, c.duration?.unit]), [["clumsy", 1, 24, "hours"]]);
  assert.deepEqual(r[0].already.conds.map(c => [c.slug, c.value]), [["clumsy", 2]]);
  /* Green Glow: "to avoid becoming", "A creature that's already sickened instead becomes ..." */
  const gg = `<p>15 feet. A creature beginning its turn in the aura must attempt a @Check[fortitude|dc:37] save to avoid becoming ${C("Sickened 1")} (or ${C("Sickened 2")} on a critical failure). A creature that's already sickened instead becomes ${C("Enfeebled 1")} on a failure (or ${C("Enfeebled 2")} on a critical failure) for 24 hours.</p>`;
  const g = readResults(gg, {});
  assert.deepEqual(g[1].conds, [{ slug: "sickened", value: 1, duration: null }]);
  assert.deepEqual(g[0].conds, [{ slug: "sickened", value: 2, duration: null }]);
  assert.deepEqual(g[0].already.conds.map(c => [c.slug, c.value]), [["enfeebled", 2]]);
  /* part 2: raised instead, with a critical failure's own step and a maximum */
  const sl = SSL.alreadyOf("If the creature is already sickened, their sickened value instead increases by 1 (by 2 on a critical failure), to a maximum of Sickened 4.");
  assert.deepEqual(sl, { slug: "sickened", min: 1, own: false, raise: { by: 1, max: 4 } });
  assert.equal(SSL.alreadyOf("If the creature is already sickened, their sickened value instead increases by 1 (by 2 on a critical failure), to a maximum of Sickened 4.", { crit: true }).raise.by, 2);
  assert.deepEqual(SSL.alreadyOf("If it's already stupefied, its stupefied value increases by 1 instead (to a maximum of Stupefied 4).").raise, { by: 1, max: 4 });
  assert.deepEqual(SSL.alreadyOf("If the target was already drained, it instead increases the condition's value by 1, to a maximum of drained 4.").raise, { by: 1, max: 4 });
  const cern = SSL.alreadyOf("If the creature is already clumsy due to constraining crystal, additional failures increase that clumsy value instead, to a maximum of clumsy 4.");
  assert.equal(cern.own, true);
  assert.equal(SSL.alreadyOf("If the creature is already Enfeebled 3, it becomes Drained 1 instead.").min, 3);
  /* two at once, and a swap this can't read: the GM's */
  assert.equal(SSL.alreadyOf("If the target was already drained or doomed, it instead increases both conditions' value by 1, to a maximum of 4.").gm, true);
  const lm = SSL.readResult("The target becomes Stupefied 2 for 1 minute. If it's already stupefied by this effect, the target instead becomes Confused for 1 minute or until it recovers due to taking damage.");
  assert.equal(lm.already.gm, true);
  assert.equal(lm.already.own, true);
  assert.equal(SSL.alreadyOf("If the creature is already frightened, it is off-guard."), null); /* no "instead" */
  /* card words */
  assert.deepEqual(spellSaveWords([{ state: "on", name: "Test Hero", cond: "clumsy", value: 1, duration: { value: 24, unit: "hours" }, instead: "frightened" }], { gm: false }), [
    "Test Hero: Clumsy 1 for 24 hours instead (already frightened).",
  ]);
  assert.deepEqual(spellSaveWords([{ state: "on", name: "Test Hero", cond: "sickened", value: 2, add: 1, instead: "sickened" }], { gm: false }), [
    "Test Hero: Sickened 2 (already sickened: raised by 1).",
  ]);
  /* part 3: a creature's own rule as a condition arrives */
  assert.deepEqual(LWL.readInstead(`<p>Any time they would be affected by the ${C("Fleeing")} condition, the special forces unit is instead ${C("Slowed 2")} for the same duration.</p>`), [
    { from: "fleeing", to: "slowed", value: 2, choice: false, lower: [] },
  ]);
  assert.deepEqual(
    LWL.readInstead(`<p><strong>Trigger</strong> You would gain the ${C("Fleeing")} condition.</p><hr /><p>Instead of becoming fleeing, you become ${C("Stupefied 1")} for as long you would be fleeing. If you have the frightened condition, decrease its value by 1.</p>`, { reaction: true }),
    [{ from: "fleeing", to: "stupefied", value: 1, choice: true, lower: [{ slug: "frightened", by: 1 }] }]
  );
  assert.deepEqual(LWL.readInstead("If it would gain the Fleeing or controlled conditions, you can choose to have it instead become Slowed 1 for the same duration."), []);
  /* part 4: fading and adding up, on a save's result */
  assert.deepEqual(SSL.fadeOf("Enfeebled from Steal Shadow decreases by 1 every hour."), { slug: "enfeebled", every: 3600, once: false });
  assert.deepEqual(SSL.fadeOf("This condition value decreases by 1 every 24 hours."), { slug: null, every: 86400, once: false });
  assert.deepEqual(SSL.fadeOf("This drained condition is reduced by 1 after 10 minutes."), { slug: "drained", every: 600, once: true });
  assert.equal(SSL.fadeOf("A blood transfusion, which requires a check, reduces the drain by 1 after 10 minutes."), null);
  assert.deepEqual(SSL.cumulativeOf("This is cumulative with other enfeebled conditions from shadows, to a maximum of Enfeebled 4."), { slug: "enfeebled", max: 4, kin: "same" });
  assert.equal(SSL.cumulativeOf("This drained condition value is cumulative with the drained value caused by drain life, but not with multiple draining presence auras."), null);
  const db = readResults(`<p>A creature that takes damage from a denizen's bite must succeed at a @Check[fortitude|dc:27] save or become ${C("Clumsy 1")}. Each time a target fails an additional save against this ability, the condition value increases by 1 (to a maximum of Clumsy 4). This condition value decreases by 1 every 24 hours.</p>`, {});
  assert.deepEqual(db[1].conds, [{ slug: "clumsy", value: 1, duration: null, stack: { by: 1, max: 4, any: false }, fade: { every: 86400, once: false } }]);
  /* part 4: an ability with no save (Steal Shadow, as Monster Core writes it) */
  const ss = ACL.readAbilityCond(`<p><strong>Requirements</strong> The shadow hit a living creature with a shadow hand Strike on its previous action</p> <hr /> <p><strong>Effect</strong> The shadow pulls at the target's shadow, making the creature ${C("Enfeebled 2")} (${C("Enfeebled 3")} on a critical hit). This is cumulative with other enfeebled conditions from shadows, to a maximum of ${C("Enfeebled 4")}. If this increases a creature's enfeebled value to 3 or more, the target's shadow is separated from its body (see shadow spawn). The enfeebled value from Steal Shadow decreases by 1 every hour.</p>`);
  assert.deepEqual(
    { ...ss, rest: ss.rest.length },
    { slug: "enfeebled", value: 2, crit: 3, cum: { max: 4, kin: "same", by: null }, fade: { every: 3600, once: false }, needsHit: true, rest: 1 }
  );
  assert.equal(ACL.readAbilityCond(`<p>The target must attempt a @Check[fortitude|dc:20] save. It is ${C("Enfeebled 1")}. This decreases by 1 every hour.</p>`), null);
  assert.equal(ACL.readAbilityCond(`<p>The target is ${C("Enfeebled 1")}.</p>`), null); /* nothing adds up or fades: not this feature's */
  /* adding up: a second shadow's 3 on top of 2 stops at 4; another source's 1 is kept apart and counts only when higher */
  const a1 = ACL.cumulate({ had: 0, value: 2, cum: { max: 4, kin: "same" }, source: "Steal Shadow" });
  assert.deepEqual(a1, { S: 2, O: 0, to: 2 });
  const rec = ACL.fadeRecord({ source: "Steal Shadow", value: a1.S, other: a1.O, every: 3600, now: 1000 });
  assert.deepEqual(ACL.cumulate({ had: 2, rec, value: 3, cum: { max: 4, kin: "same" }, source: "Steal Shadow" }), { S: 4, O: 0, to: 4 });
  assert.deepEqual(ACL.cumulate({ had: 1, value: 2, cum: { max: 4, kin: "same" }, source: "Steal Shadow" }), { S: 2, O: 1, to: 2 });
  assert.deepEqual(ACL.cumulate({ had: 1, value: 1, cum: { max: null, kin: "any", by: 1 }, source: "Drain Blood" }), { S: 2, O: 0, to: 2 });
  assert.deepEqual(ACL.cumulate({ had: 3, value: 2, cum: null, source: "x" }), { S: 2, O: 3, to: 3 });
  /* fading: two hours at once, never below what it had from elsewhere, once for "after" */
  assert.equal(ACL.fadeStep(rec, 4599), null);
  assert.deepEqual(ACL.fadeStep({ ...rec, S: 4 }, 1000 + 3600 * 2 + 5), { periods: 2, S: 2, to: 2, done: false, next: 1000 + 3600 * 3 });
  assert.deepEqual(ACL.fadeStep({ ...rec, S: 2, O: 1 }, 4600), { periods: 1, S: 1, to: 1, done: true, next: 8200 });
  assert.equal(ACL.fadeStep(ACL.fadeRecord({ value: 1, every: 600, once: true, now: 0 }), 99999).periods, 1);
  assert.deepEqual(ACL.abilityWords({ name: "Test Hero", source: "Steal Shadow", slug: "enfeebled", to: 3, from: 0, cum: { max: 4 }, fade: { every: 3600 }, crit: true, rest: ["x."] }, { gm: false }), [
    "Test Hero: Enfeebled 3, from Steal Shadow; critical hit, adds up to 4, drops by 1 every hour.",
  ]);
  assert.deepEqual(ACL.fadeWords({ name: "Test Hero", slug: "enfeebled", source: "Steal Shadow", from: 3, to: 2, periods: 1, every: 3600 }), [
    "Test Hero: enfeebled from Steal Shadow drops to 2 (was 3; 1 hour passed).",
  ]);
  assert.equal(ACL.everyWords(28800), "every 8 hours");
  /* review fixes (0.14.2) */
  const st = readResults(`<p>The target must succeed at a @Check[will|dc:20] save or become ${C("Stupefied 1")}. If it's already stupefied, its stupefied value instead increases by 1 (by 2 on a critical failure), to a maximum of Stupefied 4.</p>`, {});
  assert.equal(st[1].already.raise.by, 1);
  assert.equal(st[0].already.raise.by, 2); /* review 4 */
  assert.equal(SSL.alreadyOf("If the creature is already enfeebled by another effect, it becomes Drained 1 instead.").own, false); /* review 12 */
  assert.equal(SSL.alreadyOf("If the creature is already enfeebled by Steal Shadow, it becomes Drained 1 instead.").own, true);
  assert.equal(SSL.alreadyOf("If the creature is already frightened, it\u2019s instead Stunned 1.").then, "It is Stunned 1."); /* review 13 */
  const one = ACL.readAbilityCond(`<p>The target becomes ${C("Drained 1")}; this is cumulative, to a maximum of drained 4.</p>`); /* review 10 */
  assert.equal(one?.slug, "drained");
  assert.equal(one?.cum?.max, 4);
  const fd = ACL.readAbilityCond(`<p>The creature is ${C("Drained 1")}, which decreases by 1 every hour.</p>`);
  assert.deepEqual([fd?.slug, fd?.fade?.every], ["drained", 3600]);
  const two = ACL.readAbilityCond(`<p>A creature that is ${C("Frightened 2")} or more can't use reactions. The creature is ${C("Enfeebled 1")}. This is cumulative with other enfeebled conditions from this ability, to a maximum of Enfeebled 4.</p>`);
  assert.equal(two?.slug, "enfeebled");
  assert.equal(two.rest.length, 1);
  const dmg = ACL.readAbilityCond(`<p>The target takes 2d6 void damage and is ${C("Drained 1")}. This is cumulative, to a maximum of drained 4.</p>`);
  assert.ok(dmg.rest.some(x => /damage/.test(x)));
  const fq = ACL.readAbilityCond(`<p><strong>Frequency</strong> once per round; <strong>Requirements</strong> The shadow hit a creature with a Strike on its previous action. <strong>Effect</strong> The target is ${C("Enfeebled 1")}. This is cumulative with other enfeebled conditions from shadows, to a maximum of Enfeebled 4.</p>`); /* review 11 */
  assert.equal(fq?.needsHit, true);
});

t("0.14.5: where a window opens: not over another, beside its card, always on the screen", () => {
  const view = { width: 1000, height: 760 },
    size = { width: 420, height: 300 };
  assert.deepEqual(freeSpot({ left: 100, top: 50 }, [], { size, view }), { left: 100, top: 50 });
  assert.deepEqual(freeSpot({ left: 100, top: 50 }, [{ left: 105, top: 48 }], { size, view }), { left: 136, top: 86 });
  assert.deepEqual(
    freeSpot(
      { left: 100, top: 50 },
      [
        { left: 100, top: 50 },
        { left: 136, top: 86 },
      ],
      { size, view }
    ),
    { left: 172, top: 122 }
  );
  assert.deepEqual(freeSpot({ left: 580, top: 460 }, [{ left: 580, top: 460 }], { size, view }), { left: 0, top: 0 }); /* no room further down */
  assert.deepEqual(freeSpot({ left: 4000, top: -20 }, [], { size, view }), { left: 580, top: 0 }); /* kept from a bigger screen */
  const button = { top: 400 };
  assert.deepEqual(besideSpot({ left: 700, right: 990 }, button, { size, view }), { left: 268, top: 250 });
  assert.deepEqual(besideSpot({ left: 10, right: 300 }, button, { size, view }), { left: 312, top: 250 }); /* a popped-out card at the left */
  assert.equal(besideSpot({ left: 700, right: 990 }, { top: 750 }, { size, view }).top, 460);
  /* a token: its right side first, its left where there is no room there */
  assert.equal(besideSpot({ left: 400, right: 500 }, button, { size, view, right: true }).left, 512);
  assert.equal(besideSpot({ left: 700, right: 800 }, button, { size, view, right: true }).left, 268);
});

t("0.14.6: a kept place that would cover the token gives way; a creature with something running is listed first", () => {
  const size = { width: 440, height: 400 },
    token = { left: 500, right: 600, top: 300, bottom: 400 };
  assert.equal(covers({ left: 300, top: 200 }, size, token), true);
  assert.equal(covers({ left: 610, top: 200 }, size, token), false);
  assert.equal(covers({ left: 300, top: 410 }, size, token), false);
  assert.equal(covers({ left: 60, top: 200 }, size, token), false); /* edge to edge */
  /* the bug check's three: a second form steps away from the token, never over it; a place kept on a bigger screen is judged where it lands */
  const view = { width: 1366, height: 760 },
    late = { left: 1100, right: 1200, top: 300, bottom: 400 },
    first = besideSpot(late, { top: 350 }, { size, view, right: true });
  assert.equal(first.left, 648);
  const second = freeSpot(first, [first], { size, view, avoid: late });
  assert.equal(second.left, 612);
  assert.equal(covers(second, size, late), false);
  assert.equal(covers(freeSpot({ left: 1900, top: 200 }, [], { size, view }), size, late), true);
  assert.deepEqual(freeSpot({ left: 0, top: 0 }, [], { size, view: { width: 440, height: 400 }, avoid: late }), { left: 0, top: 0 });
  assert.equal(freeSpot({ left: 0, top: 0 }, [], { size, view: { width: 460, height: 420 }, avoid: { left: 0, right: 460, top: 0, bottom: 420 } }).left, 0); /* no room at all: it still opens */
  assert.deepEqual(besideSpot({ left: 900, right: 1320, top: 70 }, {}, { size, view, right: true, level: true }), { left: 448, top: 70 });
  const c = (name, timers = [], holds) => ({ name, timers, holds });
  const all = [c("idle 1"), c("timer", [1]), c("idle 2"), c("hold", [], ["x"])];
  assert.deepEqual(listed(all, false).map(x => x.name), ["timer", "hold"]);
  assert.deepEqual(listed(all, true).map(x => x.name), ["timer", "hold", "idle 1", "idle 2"]);
});

/* 0.14.6 live find: Foundry writes the height into the window's own options at a corner press, and reads it there at every later drawing */
{
  const store = {};
  const corner = Object.assign(new EventTarget(), { dataset: {} });
  corner.closest = q => (q.includes("resize") ? corner : null);
  const page = Object.assign(new EventTarget(), { documentElement: { clientWidth: 1600, clientHeight: 1000 } });
  const had = Object.fromEntries(["foundry", "ui", "game", "document"].map(k => [k, globalThis[k]]));
  Object.assign(globalThis, {
    foundry: { applications: { instances: new Map() } },
    ui: { windows: {} },
    game: { settings: { get: () => store.places ?? {}, set: async (_id, _key, v) => (store.places = v) } },
    document: page,
  });
  const { settle } = await import("../../scripts/ui.mjs");
  class App {
    static DEFAULT_OPTIONS = { position: { width: 420, height: "auto" } };
    options = { window: { resizable: true }, position: { width: 420, height: "auto" } };
    position = { left: 0, top: 0, width: 420, height: "auto" };
    rendered = true;
    open() {
      this.element = Object.assign(new EventTarget(), { ownerDocument: page, offsetWidth: 420, offsetHeight: 580, style: { height: "" }, querySelector: () => corner });
      settle(this, { key: "timers", first: { left: 100, top: 70 } });
    }
    setPosition(p = {}) {
      Object.assign(this.position, p);
      if (this.element) this.element.style.height = this.position.height === "auto" ? "" : `${this.position.height}px`;
    }
    redraw() {
      if (this.options.position.height === "auto") this.setPosition({ height: "auto" }); /* as Foundry's _configureRenderOptions */
    }
    press() {
      if (this.position.height === "auto") this.position.height = this.options.position.height = 578; /* as its #onWindowResizeStart */
    }
  }
  const event = (type, clientY) => Object.assign(new Event(type), { clientY });
  const wait = () => new Promise(r => setTimeout(r, 5));
  const drag = async (app, to) => {
    const down = event("pointerdown", 640);
    Object.defineProperty(down, "target", { value: corner });
    app.element.dispatchEvent(down);
    app.press();
    if (to) app.setPosition({ height: to });
    page.dispatchEvent(event("pointerup", 640 + (to ? to - 578 : 100)));
    await wait();
  };
  const app = new App();
  app.open();
  await drag(app, null); /* a drag Foundry missed: nothing was sized */
  assert.equal(app.position.height, "auto");
  assert.equal(store.places?.timers?.height, undefined);
  await drag(app, 386);
  assert.equal(store.places.timers.height, 386);
  const again = new App(); /* after a reload: kept, and still so once the list is drawn again */
  again.open();
  again.redraw();
  assert.equal(again.position.height, 386);
  again.open(); /* closed and opened again: the corner still resets it */
  corner.dispatchEvent(new Event("dblclick"));
  await wait();
  assert.equal(again.position.height, "auto");
  assert.equal(again.options.position.height, "auto");
  assert.equal(store.places.timers.height, undefined);
  assert.match(corner.dataset.tooltip, /double-click/);
  for (const [k, v] of Object.entries(had)) v === undefined ? delete globalThis[k] : (globalThis[k] = v);
  n++;
}

n += await (
  await import("./fakes.mjs")
).fakeTests(); /* code review CM-16 (0.13.6): the Undo order and the clock, with a thin Foundry fake */

n += await (await import("./features.mjs")).featureTests(); /* 0.14.3: whole features in a stand-in world */
/* 0.14.4: the bug sweep's checks, each file in its own process (each makes its own stand-in world) */
{
  const { execFile } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const runs = ["sweep-a", "sweep-b", "sweep-c", "sweep-d", "sweep-e", "sweep-f", "heroes", "powers", "riders", "auras", "tree", "houserules", "critdice"].map(
    x =>
      new Promise((ok, no) =>
        execFile(process.execPath, [fileURLToPath(new URL(`./${x}.mjs`, import.meta.url))], (e, out, err) =>
          e ? no(new Error(`${x}: ${err || out || e.message}`)) : ok(Number(/\d+/.exec(out.replace(/sweep-\w+/g, ""))?.[0] ?? 0))
        )
      )
  );
  for (const r of await Promise.all(runs)) n += r;
}

/* 0.14.10, TF-25: by whom a creature is fascinated, with its time straight after; without a time it stays the GM's */
{
  const L = (slug, name) => `@UUID[Compendium.pf2e.conditionitems.Item.${slug}]${name ? `{${name}}` : ""}`,
    leer = readResults(
      `<p><strong>Success</strong> The creature is ${L("Frightened", "Frightened 1")}.</p><p><strong>Failure</strong> The creature is ${L("Frightened", "Frightened 2")} and is ${L("Fascinated")} by the scarecrow until the end of its next turn.</p><p><strong>Critical Failure</strong> As failure, but ${L("Frightened", "Frightened 3")}.</p>`
    ),
    speech = readResults(
      `<p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> The creature is ${L("Fascinated")} with the upstart for 1 round.</p><p><strong>Critical Failure</strong> The creature is fascinated with the upstart as long as the speech lasts.</p>`
    ),
    cloud = readResults(`<p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> The creature is ${L("Fascinated")} by the cloud.</p>`);
  assert.deepEqual(leer[1].conds.map(c => [c.slug, c.value]), [["frightened", 2], ["fascinated", null]]);
  assert.deepEqual(leer[0].conds.map(c => [c.slug, c.value]), [["frightened", 3], ["fascinated", null]]);
  assert.deepEqual([leer[1].gm, leer[0].gm, leer[1].conds[1].duration.expiry, leer[1].conds[1].duration.whose], [false, false, "turn-end", "self"]);
  assert.deepEqual([speech[1].conds[0].slug, speech[1].gm, speech[0].gm, speech[0].conds.length, cloud[1].gm], ["fascinated", false, true, 0, true]);
  n++;
}

console.log(`unit: ${n} groups passed`);
