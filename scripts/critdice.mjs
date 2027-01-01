/* A spell attack's critical hit under PF2e's "double dice" rule (0.14.23). PF2e's setting doubles the dice of a Strike and an elemental
   blast; a spell attack's damage it always rolls as an ordinary hit, for the total to be doubled afterwards. Here the roll itself is made a
   critical one, on the page that makes it, so whoever rolls sees twice the dice. No setting of its own: a world on PF2e's "double damage"
   is left alone. The Encounter Runner says for its own step whether the hit was critical (`critical` on the event it rolls with). */
import { ID } from "./effect.mjs";
import { castPart, castStart, critFormula, rolledAsCrit } from "./spelldamagelogic.mjs";

const EB = "lythara-encounter-builder",
  EB_KNOWS = "0.87.2"; /* the Runner before this doubled every critical's total, however it was rolled */
const LONG = 30 * 60 * 1000,
  LASTS = 12 * 60 * 60 * 1000; /* as spelldamage.mjs: a cast, its attack and its damage; a lasting spell rounds later */
const DEGREE = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };
const PATH = "CONFIG.PF2E.Item.documentClasses.spell.prototype";
const rolling = new WeakMap(); /* a spell whose damage is being rolled now: is it a critical hit's? */
/** An attack's degree: the Encounter Runner's word first (`degree` in its flags, 0.87.2: a reaction changed it), then the card's. */
export const degreeNow = m => m.flags?.[EB]?.degree ?? DEGREE[m.flags?.pf2e?.context?.outcome] ?? null;

const doubleDice = () => {
  try {
    return game.settings.get("pf2e", "critRule") === "doubledice";
  } catch {
    return false;
  }
};
const originOf = spell => spell.getOriginData?.()?.uuid ?? spell.uuid;

/** This spell's attack cards since it was last cast, newest first. */
function attacksOf(spell) {
  const uuid = originOf(spell),
    lasts = !!spell.system?.duration?.sustained || !!String(spell.system?.duration?.value ?? "").trim(),
    all = game.messages.contents,
    its = [];
  for (let i = all.length - 1; i >= 0; i--) {
    const m = all[i],
      f = m.flags?.pf2e;
    if (Date.now() - m.timestamp > (lasts ? LASTS : LONG)) break;
    if (f?.origin?.uuid !== uuid) continue;
    its.push(m);
    if (castPart(m) === "cast") break;
  }
  const parts = its.map(m => (castPart(m) === "cast" && m.flags?.[ID]?.flat?.lost ? "lost" : castPart(m))),
    from = castStart(parts, { attack: true, lasts }); /* 0.14.24: as spanOf: a spell only shown in chat is no new cast */
  return its
    .filter((m, i) => parts[i] === "attack" && (from < 0 || i < from))
    .map(m => {
      const target = m.flags.pf2e.context.target?.token ?? null,
        flat = m.flags?.[ID]?.flat,
        /* 0.14.24: a secret check's failure isn't told by the number of dice; the GM's page lets that damage do nothing */
        failed = (flat?.blocked ?? []).includes(target) && !(flat.secret ?? []).includes(target);
      return { target, degree: flat?.lost || failed ? 0 : degreeNow(m) };
    });
}

/** The Encounter Runner plays this caster and is too old to know a roll made as a critical one: it would double it again. */
function oldRunner(spell) {
  const mod = game.modules.get(EB);
  if (!mod?.active || !foundry.utils.isNewerVersion(EB_KNOWS, mod.version)) return false;
  return (spell.actor?.getActiveTokens?.(false, true) ?? [spell.actor?.token]).some(t => t?.flags?.[EB]?.run === true);
}

/** Is the damage this spell is about to roll a critical hit's? told: the Runner's own word (true or false), else undefined. */
export function critNow(spell, told) {
  /* one with a save too (Disintegrate) deals its damage by the save: a critical hit makes that a degree worse, it doubles nothing */
  if (!spell?.isAttack || spell.system?.defense?.save?.statistic || !doubleDice() || oldRunner(spell)) return false;
  if (typeof told === "boolean") return told;
  const targets = [...(game.user.targets ?? [])].filter(t => t.actor?.isOfType?.("creature", "hazard", "vehicle")).map(t => t.document?.uuid);
  return rolledAsCrit(attacksOf(spell), targets.filter(Boolean));
}

/** PF2e's damage for the roll, made a critical hit's: twice the dice, the card's outcome, and the roll's own mark (what a creature immune
    to critical hits is spared is read from it). Unchanged when its formula can't be read for certain. */
export function asCrit(damage) {
  const roll = damage?.template?.damage?.roll,
    formula = roll ? critFormula(roll._formula ?? roll.formula) : null;
  if (!formula || !damage.context) return damage;
  damage.template.damage.roll = new roll.constructor(formula, {}, { ...roll.options, rollerId: game.userId, degreeOfSuccess: 3, critRule: "double-dice" });
  damage.context.outcome = "criticalSuccess";
  return damage;
}

async function rollDamageWrap(wrapped, ...args) {
  /* a spell first makes its variant for the rank, which comes through here again as itself */
  let crit = false;
  try {
    crit = critNow(this, args[0]?.critical);
  } catch (e) {
    console.error(`${ID} | critical dice`, e);
  }
  const was = rolling.get(this);
  rolling.set(this, crit);
  try {
    return await wrapped(...args);
  } finally {
    if (was === undefined) rolling.delete(this);
    else rolling.set(this, was);
  }
}
async function getDamageWrap(wrapped, ...args) {
  const damage = await wrapped(...args);
  if (!damage || !rolling.get(this) || !("target" in (args[0] ?? {}))) return damage; /* the roll names its target; a sheet or an estimate asking meanwhile doesn't */
  try {
    return asCrit(damage);
  } catch (e) {
    console.error(`${ID} | critical dice`, e);
    return damage;
  }
}

/** On every page: the damage is rolled where the button is pressed. */
export function wrapSpellDamage() {
  const proto = CONFIG.PF2E?.Item?.documentClasses?.spell?.prototype;
  if (!proto?.rollDamage || !proto.getDamage) return null;
  const how = [];
  for (const [name, wrap] of [
    ["getDamage", getDamageWrap],
    ["rollDamage", rollDamageWrap],
  ]) {
    if (globalThis.libWrapper) {
      try {
        libWrapper.register(ID, `${PATH}.${name}`, function (wrapped, ...args) { return wrap.call(this, wrapped, ...args); }, "WRAPPER");
        how.push("libWrapper");
        continue;
      } catch (e) {
        console.warn(`${ID} | libWrapper`, e);
      }
    }
    if (proto[name][`${ID}Wrapped`]) continue;
    const orig = proto[name];
    proto[name] = function (...args) {
      return wrap.call(this, (...a) => orig.apply(this, a), ...args);
    };
    proto[name][`${ID}Wrapped`] = true;
    how.push("plain");
  }
  return how.join();
}
