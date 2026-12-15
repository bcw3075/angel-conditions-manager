/* Every outside id, slug and name this module leans on, with the feature that needs it (code review CM-4 and CM-6, 0.13.5). Pure: no
   Foundry globals, so the unit tests read it in plain Node. outside.mjs checks each one when the world loads, on the active GM's page,
   and warns once (in the console and to the GM) for any PF2e no longer has: a PF2e update that renames one then fails out loud, not in
   silence. A new hard-coded PF2e id goes on this list in the same change. */
import { FX } from "./afterlogic.mjs";
import { SMITE_EFFECT, ENDS_ON_HOSTILE } from "./smitelogic.mjs";
import { SUSTAIN_ID, DISMISS_ID } from "./spellendlogic.mjs";
import { ONE_STRIKE } from "./onestrikelogic.mjs";
import { DISARM } from "./maneuverlogic.mjs";

const AFTER = {
  treatWounds: "Treat Wounds immunity",
  battleMedicine: "Battle Medicine immunity",
  shieldImmunity: "Shield immunity",
  shieldSpell: "the Shield spell's effect",
  guidanceImmunity: "Guidance immunity",
  treatPoison: "Treat Poison's bonus",
  treatDisease: "Treat Disease's bonus",
};

/** [{ kind, id, feature, what, choiceSet? }]. kind: "uuid" (a compendium document that must resolve), "slug" (an item slug a compendium
    must hold: `pack`), "roll" (a class in CONFIG.Dice.rolls), "api" (a dotted path under globalThis that must be a function), "source"
    (a word a PF2e method's source must still contain: `path`, `word`). */
export const OUTSIDE = Object.freeze([
  ...Object.entries(FX).map(([k, id]) => ({ kind: "uuid", id, feature: "after-effects", what: AFTER[k] ?? k })),
  { kind: "uuid", id: SMITE_EFFECT, feature: "smite", what: "Smite's effect" },
  ...Object.keys(ENDS_ON_HOSTILE).map(id => ({ kind: "uuid", id, feature: "smite", what: "a spell effect that ends on a hostile act" })),
  { kind: "uuid", id: `Compendium.pf2e.actionspf2e.Item.${SUSTAIN_ID}`, feature: "spell-ending", what: "PF2e's Sustain action" },
  { kind: "uuid", id: `Compendium.pf2e.actionspf2e.Item.${DISMISS_ID}`, feature: "spell-ending", what: "PF2e's Dismiss action" },
  { kind: "uuid", id: DISARM, feature: "maneuvers", what: "Disarm's effect", choiceSet: true },
  ...Object.keys(ONE_STRIKE).map(slug => ({
    kind: "slug",
    id: slug,
    pack: "pf2e.spell-effects",
    feature: "one-strike",
    what: "Weapon Surge's effect",
  })),
  { kind: "roll", id: "DamageRoll", feature: "afflictions, maneuvers, helps, damage-abilities", what: "PF2e's damage roll" },
  {
    kind: "api",
    id: "game.pf2e.ConditionManager.updateConditionValue",
    feature: "every feature that changes a condition's value",
    what: "PF2e's condition manager",
  },
  {
    kind: "api",
    id: "CONFIG.Actor.documentClass.prototype.getContextualClone",
    feature: "spell-damage",
    what: "PF2e's contextual clone of a creature (damage applied as PF2e's own buttons do)",
  },
  {
    kind: "api",
    id: "foundry.documents.RegionDocument.prototype.testPoint",
    feature: "spell-damage",
    what: "Foundry's test of a point inside a region (an area's creatures)",
  },
  {
    kind: "source",
    id: "finePowder",
    path: "CONFIG.Actor.documentClass.prototype.applyDamage",
    feature: "dying",
    what: "the option that marks PF2e's own applyDamage (the HP path skips it, its damage card says more)",
  },
]);

/** The warning lines for the failed checks: [{ id, feature, what }] -> ["<what> (<id>), for <feature>"]. */
export const outsideWords = missing => missing.map(m => `${m.what} (${m.id}), for ${m.feature}`);
