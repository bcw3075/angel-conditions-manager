/* Every outside id, slug and name this module leans on, with the feature that needs it (code review CM-4 and CM-6, 0.13.5). Pure: no
   Foundry globals, so the unit tests read it in plain Node. outside.mjs checks each one when the world loads, on the active GM's page,
   and warns once (in the console and to the GM) for any PF2e no longer has: a PF2e update that renames one then fails out loud, not in
   silence. A new hard-coded PF2e id goes on this list in the same change. */
import { FX } from "./afterlogic.mjs";
import { SMITE_EFFECT, ENDS_ON_HOSTILE } from "./smitelogic.mjs";
import { SUSTAIN_ID, DISMISS_ID } from "./spellendlogic.mjs";
import { ONE_STRIKE_EFFECTS } from "./onestrikelogic.mjs";
import { CHAMPION_REACTIONS, RESIST_EFFECT } from "./championlogic.mjs";
import { MIRROR_SOURCE } from "./mirrorlogic.mjs";
import { HIT_BOONS, HIT_GAINS } from "./hitboonlogic.mjs";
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
  ...Object.keys(ENDS_ON_HOSTILE).map(id => ({ kind: "uuid", id, feature: "smite", what: "an effect that ends on a hostile act" })),
  { kind: "uuid", id: `Compendium.pf2e.actionspf2e.Item.${SUSTAIN_ID}`, feature: "spell-ending", what: "PF2e's Sustain action" },
  { kind: "uuid", id: `Compendium.pf2e.actionspf2e.Item.${DISMISS_ID}`, feature: "spell-ending", what: "PF2e's Dismiss action" },
  { kind: "uuid", id: DISARM, feature: "maneuvers", what: "Disarm's effect", choiceSet: true },
  /* 0.14.4: these leaned on PF2e's ids too, unlisted */
  { kind: "uuid", id: RESIST_EFFECT, feature: "champion", what: "Champion's Resistance's effect" },
  ...[...CHAMPION_REACTIONS].map(id => ({
    kind: "slug",
    id,
    pack: "pf2e.actionspf2e",
    feature: "champion",
    what: "a champion's reaction",
  })),
  ...Object.keys({ ...HIT_BOONS, ...HIT_GAINS }).map(id => ({
    kind: "slug",
    id,
    pack: HIT_GAINS[id]?.kind === "spell" ? "pf2e.spells-srd" : "pf2e.feats-srd",
    feature: "hit-boons",
    what: "what gives an effect on a hit",
  })),
  { kind: "uuid", id: MIRROR_SOURCE, feature: "mirror-image", what: "Mirror Image's effect" },
  ...Object.entries({ ...HIT_BOONS, ...HIT_GAINS }).map(([slug, d]) => ({
    kind: "uuid",
    id: d.effect,
    feature: "hit-boons",
    what: `the effect ${slug} gives on a hit`,
    ...(d.answers ? { choiceSet: true } : {}),
  })),
  ...Object.entries(ONE_STRIKE_EFFECTS).map(([slug, d]) => ({
    kind: "slug",
    id: slug,
    pack: d.pack,
    feature: "one-strike",
    what: "an effect that lasts for one Strike",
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
  ...["rollDamage", "getDamage"].map(k => ({
    kind: "api",
    id: `CONFIG.PF2E.Item.documentClasses.spell.prototype.${k}`,
    feature: "spell-damage",
    what: "PF2e's roll of a spell's damage (a critical spell attack's doubled dice)",
  })),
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
