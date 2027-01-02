/* Conditions Manager: settings, hooks and the API. All automatic work runs on the active GM's page only. */
import { wrapSpellDamage } from "./critdice.mjs";
import { isActiveGM, isTurnOf, later, turnId, askHooks, askUndo, askActiveGM, lostToFlat } from "./shared.mjs";
import { guardSettings, guardHooks } from "./guard.mjs";
import { clockHooks } from "./clock.mjs";
import { outsideHooks, outsideCheck, snapshotSources } from "./outside.mjs";
import { ID, applyEffect, effectsFrom } from "./effect.mjs";
import { isCastCard, stampTargets, handleCast, renderLine, ownedElsewhere } from "./buffs.mjs";
import { flatCardKind, handleFlat, voidFlat, renderFlat, flatToTarget } from "./flat.mjs";
import { afterCardKind, wantsTargets, handleAfter, renderAfter } from "./after.mjs";
import { addStyles, buttonRows, uiSettings } from "./ui.mjs";
import { timerHooks, openTimers, openTool, putTimed, timersOf, timerList, switchOffToolbelt, putBackToolbelt } from "./timers.mjs";
import {
  afflictHooks,
  exposeTargets,
  renderAfflict,
  afflict,
  afflictionsOf,
  afflictionOf,
  rollStageSave,
  handleStageSave,
  sweep,
} from "./afflict.mjs";
import { saveFacts } from "./dclogic.mjs";
import { turnHooks, reduceStunned, reduceFrightened, handleTurnCard, stunReductionOf } from "./turns.mjs";
import { syncWorkbench } from "./takeover.mjs";
import {
  dyingHooks,
  knockout,
  hurt,
  healedUp,
  recovery,
  recoveryTurn,
  damageTaken,
  dyingOf,
  enemyDown,
  knockedOutInstead,
  usesDying,
} from "./dying.mjs";
import { maneuverKind } from "./maneuverlogic.mjs";
import { maneuverHooks, maneuverCardKind, handleManeuver, renderManeuver, grip, turnEdge, holdersOf } from "./maneuvers.mjs";
import { dcHooks, renderDcs, dcsOf, setDC, rollReduce, handleReduce, recordOf } from "./dcs.mjs";
import { renderRider, strikeHit } from "./riders.mjs";
import { selfEffectHooks, sweepApparitionSpells } from "./selfeffects.mjs";
import { attackRider, attackRiderHooks } from "./attackriders.mjs";
import { asksOpen, asksSettled, auraHooks, auraSavesOn, deathPowersOf, renderDeath, sweepOld } from "./aurasaves.mjs";
import { renderSpellSaves, renderAreaSave, riderLeft, saveReads, saveSettled, tiedHooks } from "./spellsaves.mjs";
import { spellDamageHooks, stampDamageTargets, renderSpellDamage, handleSpellDamage, spellDamageKind } from "./spelldamage.mjs";
import { renderTree, stampTree, treeCatchUp, treeHooks, treeWrap } from "./protecttree.mjs";
import { houseRuleHooks, renderHouseLine } from "./houserules.mjs";
import { mirrorCard, mirrorHooks, renderMirror, resolveMirror, mirrorOf, mirrorWrap } from "./mirror.mjs";
import { oneStrikeKind, handleOneStrike, renderOneStrike, undoOneStrike } from "./onestrike.mjs";
import { hitBoonKind, handleHitBoon, boonPassed, renderHitBoon, hitBoonTurnEnd, gainCard } from "./hitboons.mjs";
import { bardCardKind, onBardCard, bardGapHooks, renderBardGap } from "./bardgaps.mjs";
import { reliefCardKind, handleRelief, reliefHooks, renderRelief, pick as reliefPick } from "./relief.mjs";
import { championCardKind, handleChampion, renderChampion, championAfterDamage, championOn } from "./champion.mjs";
import { smiteHooks, renderSmite } from "./smite.mjs";
import {
  sourceHooks,
  holdsOf,
  holdLines,
  lowerCondition,
  endCondition,
  restoreLowered,
  addHolds,
  dropHolds,
  runningOf,
  recordRunning,
  castTurn,
} from "./sources.mjs";
import {
  loweringHooks,
  stampUse,
  renderLowering,
  handleUse,
  useCardKind,
  pickLowering,
  auraAtTurnEnd,
  auraTurnEnd,
  handleAreaFoes,
  wouldGain,
  insteadArrive,
  pickInstead,
} from "./lowering.mjs";
import { abilityHooks, renderAbility, abilityCardKind, handleAbility, undoAbility, fadeTick, undoFade } from "./abilityconds.mjs";
import {
  counterHooks,
  counterCardKind,
  handleCounter,
  pickCounter,
  rollCounter,
  resolveCounter,
  gmEnd,
  renderCounter,
  optionsOn,
  sourceOfCopy,
  liftSuppression,
} from "./counteract.mjs";
import { helpHooks, handleFirstAid, helpRecover, interactStep, renderHelp, gmFirstAid } from "./helps.mjs";
import { readCounteract } from "./counteractlogic.mjs";
import { spellEndHooks, renderSpellEnd, endSpell, markKept, sustainPulse, stampPulse, tiedTo, runningWithTies } from "./spellend.mjs";
import {
  triggerHooks,
  wrapApplyDamage,
  stampDealt,
  renderTrigger,
  abilitiesOf,
  fireAbility,
  onDamageTaken,
  onTriggerSave,
  rollTriggerSave,
} from "./triggers.mjs";
import { setsOff } from "./triggerlogic.mjs";

/* the guard on player-written module data first, then the requests to the active GM: their hooks run before every other chat hook of
   this module, so the queued jobs read cleaned cards (guard.mjs, shared.mjs) */
guardHooks();
askHooks();
clockHooks(); /* code review CM-13 (0.13.6): the gap between this computer's clock and the server's */
outsideHooks(); /* code review CM-4, CM-6 (0.13.5): every outside PF2e id and name checked when the world loads */

/* The API's Undo of a card by id (for tests): the same request a GM's click sends (code review CM-2, 0.13.5); a spell save's needs its slot. */
const undoById = (id, key, data = {}) => {
  const m = game.messages.get(id);
  return m && game.user.isGM ? askUndo(m, key, data) : null;
};

Hooks.once("init", () => {
  guardSettings();
  uiSettings();
  addStyles();
  game.settings.register(ID, "flatChecks", {
    name: "Roll flat checks by themselves",
    hint: "For the party's and the GM's own actions: targeting a concealed, hidden or undetected creature, attacking while blinded or dazzled, casting while stupefied, a manipulate action while grabbed, an auditory action while deafened, and confused's recovery check on taking damage from an attack or spell. The check goes on its own card, with a Void for the GM.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "houseRules", {
    name: "House rules: Find an Ally, and Investigate in a fight",
    hint: "Not in the official rules, so off unless you want them. An action with the ID find-an-ally, used with one ally within reach targeted, takes away the flat check to affect that ally until the end of the turn. A character with Investigate as an exploration activity when a fight starts is given one free Recall Knowledge on their first turn, said in chat and on the token.",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  game.settings.register(ID, "afterEffects", {
    name: "Put after-effects on by themselves",
    hint: "What an action leaves behind: Treat Wounds and Battle Medicine immunity on the patient (PF2e's own action or PF2e Workbench's macro), Shield Immunity after a Shield Block with the Shield spell (the spell ends), Guidance's hour of immunity, Demoralize's frightened and its 10 minutes of immunity, and Treat Poison's and Treat Disease's bonus to the next save, a buff that lasts one Strike (Weapon Surge) taken off once that Strike is done, and a champion's Smite kept going while the marked enemy takes hostile actions against the champion or an ally each turn. The card says what went on, with an Undo for the GM.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "dcs", {
    name: "Remember save DCs, with Retch and new-save buttons",
    hint: "A condition put on after a save (sickened from a failed Fortitude save, a spell's slowed) keeps that save's DC. Sickened gets a Retch button (a Fortitude save against it: success -1, critical success -2), on its card and at the start of each of the creature's turns; a condition whose source lets it try a new save at the end of its turns gets a Save button then. The GM can set a DC when none is known, and Undo a Retch.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "buffs", {
    name: "Put buff spell effects on by themselves",
    hint: "When a player or the GM casts a spell with no damage, save or attack whose text links one spell effect (Shield, Heroism, Haste, Bless, Courageous Anthem...), put it on its target, the caster, or the allies its emanation catches. The cast card says who got it and has an Undo for the GM. An action's own effect (a stance, Channel Elements, Rage) goes on its user the same way when nothing has to be rolled first; a stance replaces the one before it, and stances, the kinetic aura and Rage end when their bearer falls unconscious, the kinetic aura with an overflow impulse too. With PF2e Bard Helper, its songs stay its own, and an ally it leaves out only for sharing no language with the bard (an animal companion) gets the song too.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "replaceToolbelt", {
    name: "Switch off PF2e Toolbelt's Condition Manager",
    hint: "This module's timed-condition tool (the hourglass on the token HUD and the Timers list in the token controls) replaces it, so the two never both answer one condition. While on, Toolbelt's Condition Manager is switched off for every user each time the world loads; turning this off puts it back on for each user it was switched off for.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: v => {
      if (!v) putBackToolbelt().catch(e => console.error(`${ID} | Toolbelt`, e));
    },
  });
  game.settings.register(ID, "afflictions", {
    name: "Run poisons and diseases by themselves",
    hint: "A failed save against a poison or disease (its text's Saving Throw, Onset, Maximum Duration and Stages) puts it on as an affliction: each stage's conditions go on and its damage is applied, and when a stage's time is up (the world clock, or the creature's own turns in an encounter) the creature saves again: a creature a player owns gets a Save button, any other is rolled for it. The cards have an Undo for the GM.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  const sync = () => {
    syncWorkbench().catch(e => console.error(`${ID} | Workbench`, e));
  };
  game.settings.register(ID, "turns", {
    name: "Run frightened, stunned and persistent damage at turn start and end",
    hint: "Stunned lowers the actions a creature regains at the start of its turn (and a card says how many); frightened goes down at the end of each of its turns (by 2 with Dwarven Doughtiness or Calm and Centered, never below PF2e Workbench's Minimum Frightened); the persistent damage PF2e rolls at a turn's end is applied and its recovery flat check rolled, and fast healing and regeneration are applied. For every creature, the Encounter Runner's monsters included.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: sync,
  });
  game.settings.register(ID, "dying", {
    name: "Run dying, death at 0 HP, wounded and unconscious by the rules",
    hint: "Any other creature (a monster or NPC) reduced to 0 HP dies (undead and constructs are destroyed), or is knocked out unconscious by nonlethal damage; its card has the GM's Undo and “Knocked out instead”, which gives a significant creature the dying rules from then on. Damage that leaves an unconscious creature above 0 HP, or healing, wakes it. A character reduced to 0 HP is knocked out: dying 1 (2 on a critical hit or its own critical failure) plus its wounded value, or unconscious when the damage was nonlethal; it drops what it holds and its initiative moves to just before whoever dropped it. Damage while dying raises it; a recovery check at the start of each of its turns (a button for the player, rolled for the GM's characters) moves it; dying 4 less doomed is death. Back up at 1 HP or more ends dying and unconscious, losing dying gives wounded, and Treat Wounds ends wounded. Orc Ferocity, Numb to Death and Bounce Back are used once a day. Each change gets a card with the GM's Undo.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: sync,
  });
  game.settings.register(ID, "replaceWorkbench", {
    name: "Take over PF2e Workbench's condition automation",
    hint: "While on, PF2e Workbench's settings for what this module does (stunned, frightened, persistent damage and healing, dying, wounded and unconscious) are switched off each time the world loads, in every browser, so the two never both act; the rest of Workbench is untouched. Turning this off (or one of this module's parts) puts Workbench's settings back as they were: do that before switching this module off or removing it, or nobody does those jobs.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: sync,
  });
  game.settings.register(ID, "toolbeltWas", { scope: "world", config: false, type: Object, default: {} }); /* code review CMS-6 (0.13.6) */
  game.settings.register(ID, "workbenchWas", { scope: "world", config: false, type: Object, default: {} });
  game.settings.register(ID, "workbenchWasClient", { scope: "client", config: false, type: Object, default: {} });
  game.settings.register(ID, "maneuvers", {
    name: "Run basic actions' results and fascinated",
    hint: "For the party's and the GM's own checks: Grapple grabs or restrains the target until the end of the grappler's next turn (or until it moves, or the target Escapes), and a failed one lets go; Trip knocks prone (a critical success also deals 1d6 bludgeoning, a critical failure knocks the tripper prone); a Shove's critical failure knocks the shover prone; Disarm weakens the grasp on the target's weapon or drops it, and a critical failure leaves the disarmer off-guard; Feint makes the target off-guard to the feinter's melee attacks (or the feinter to the target's); a successful Escape ends the grip. Fascinated ends on a hostile action against the creature or its allies, for every creature. Each card says what happened, with the GM's Undo; a critically failed Grapple gives the GM the target's choice.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "spellSaves", {
    name: "Put on the conditions from a spell's save",
    hint: "When a creature saves against a spell the party or the GM cast (PF2e's save card or PF2e Toolbelt's save row), the conditions the spell's text gives for that result go on (Stupefy's stupefied 1 until the start of the caster's next turn, Slow's slowed for 1 minute, Fear's frightened), each timed as the text says. A result worded in a way it can't read is left to the GM on a GM-only line. The card says what went on, with the GM's Undo; a hero point's reroll takes the first result back. The Encounter Runner's monsters' spells stay the Runner's unless it hands them over: it rolls the save, and this puts on what the result gives, with the damage of a save that isn't basic (Phantasmal Killer).",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "otherSaves", {
    name: "Put on the conditions from saves against abilities, feats and items",
    hint: "The same as the spell saves, for a save against something that isn't a spell: a kineticist's impulse, a feat or action, a monster ability the GM plays by hand (Frightful Presence), an alchemical item or talisman, a hazard. Read from the ability's own text when its inline checks are all saves; an affliction stays with the afflictions setting, a damage ability with its own. The Encounter Runner's monsters stay the Runner's.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "tempImmunity", {
    name: "Temporary immunity after a save",
    hint: "When a save's source says the creature becomes temporarily immune to it (Frightful Presence, Stench, many abilities and spells), it gets a visible effect \"Immune: <source> (<creature>)\" for that time, and a later save against the same source while it lasts puts nothing on. The card says so, with the GM's Undo.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "auraSaves", {
    name: "Ask the saves against a creature's aura",
    hint: "In a started fight, a creature that enters an aura with a save (Stench, Frightful Presence, a gaze), or starts or ends its turn in it, as the aura's own text says, is asked its save by itself: a Save button for a creature a player owns, rolled at once for any other. An aura asks its creature's enemies; one whose text says who is left out (\"each non-goblin creature\") asks everybody else, its own side too. The result goes on as any ability's does (it needs the setting for abilities, feats and items), with the GM's Undo. For every creature, the Encounter Runner's included.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "deathPowers", {
    name: "Tell the GM what a creature does as it dies",
    hint: "When a creature of a started fight dies or is marked defeated and its own text says what happens then (an elemental's Explosion, a leshy's Verdant Burst, a caligni's death power), the GMs get a card with its text and who stands in its area, a button that asks them all the save where it has one, and one that posts the ability's card. Nothing happens until the GM presses.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "mirrorImage", {
    name: "Track Mirror Image",
    hint: "An attack roll at a creature with Mirror Image rolls the images' chance on a hit (1 on 1d4 with three images, 1-2 on 1d6 with two, 1-3 on 1d6 with one): an image that is hit is destroyed and the attack's damage doesn't land; a miss that isn't a critical failure destroys an image; a critical hit that strikes an image destroys it and counts as a hit. The last image ends the spell. The card says what happened, with the GM's Undo; a hero point's reroll puts the images back first. The Encounter Runner asks for its monsters' attacks.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "protectorTree", {
    name: "Protector Tree takes the damage first",
    hint: "While a Protector Tree stands (placed by PF2e Summons Assistant as the spell is cast), a Strike that hits an ally of its caster beside it hurts the tree first: what the tree can't take goes on to the ally, whose resistances and Shield Block then count as usual. The damage card says who took what, with the GM's Undo. It ends after the spell's minute or when the tree has no HP left.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "relief", {
    name: "Lower and clear conditions with spells",
    hint: "A real cast of Restoration, Cleanse Affliction, Restorative Moment, Stabilize, Veil of Confidence, Halcyon Mists or Soothing Mist does what its text says to its target's conditions, afflictions and persistent damage. With only one thing it can do, it is done at once; otherwise the card offers the choices to the caster's players and the GM. Once-a-day spells are kept per creature. The card has the GM's Undo.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "championReactions", {
    name: "Champion's reactions give the right ally their resistance",
    hint: "A champion's Retributive Strike or Liberating Step puts Champion's Resistance (2 + the champion's level, against all damage) on the ally an enemy just damaged in the champion's aura (or the one ally the champion targeted). If the damage had already been applied, the ally gets back the HP the resistance would have stopped; otherwise the effect covers the next damage that ally takes, then comes off. Damage the Encounter Runner applied is left to it. The card has the GM's Undo.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "damageAbilities", {
    name: "Run abilities that fire when a creature takes damage",
    hint: "A creature's passive ability that fires when it takes damage (a festrog's Diseased Pustules, a penanggalan's Spewing Bile, a krooth's Pain Frenzy, a shriezyx's Pyrophobia): a splash on every creature in reach (one damage roll, then a basic save each: a Save button for a creature a player owns, rolled at once for any other, and the damage by degree), or the effect, condition or persistent damage it gives itself. An ability it can't run (a split, an aimed cone, a save that isn't basic) goes to the GMs as a reminder with its text. Every card has the GM's Undo. For every creature, the Encounter Runner's included.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "holds", {
    name: "Remember what holds a condition (floors, locks, no decline)",
    hint: "A condition keeps what its source says about it: a floor (Dirge of Doom: frightened can't go below 1 while in the area; a fungal rot's sickened can't drop below 1 for an hour), a lock (can't be reduced, or only by magic), or a stop on its own decline (frightened that doesn't drop at the end of its turns). Each hold ends with what its text ties it to: a time, a turn, the spell's duration, leaving the area, an effect or an affliction ending. Everything in this module that lowers or ends a condition counts them, and lowering a condition lowers every copy of it (the rules). A hold whose end it can't tell goes to the GM as a line instead, so nothing is held for ever. The Timers list shows each hold, and the timed-condition tool lets the GM give one.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "lowering", {
    name: "Lower conditions with feats, actions and items",
    hint: "A creature's own abilities as a condition arrives: one that reduces it at once (Bravery: frightened 1 less) or rolls a flat check to avoid it (a DC 17 flat check against frightened). A feat, action or consumable used from the sheet whose text lowers or removes a condition (a Coin of Comfort, a Lion Badge, Face Your Fears) does it on the user or its targets; a choice of conditions goes to the user's players and the GM. Turn-end auras: an ally's frightened goes down by more in a champion's Aura of Courage, and an enemy's can't go below 1 in an Aura of Despair. Every card has the GM's Undo.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "abilityConditions", {
    name: "Conditions that add up and fade",
    hint: "A creature's ability used from its sheet with no save, whose condition adds up or fades by itself (a shadow's Steal Shadow: enfeebled 2, 3 on a critical hit, adding up to 4 and dropping by 1 every hour): it goes on the creature targeted, or the one the creature last Struck (nothing after a miss). Any condition that fades this way (a save's \"decreases by 1 every 24 hours\" too) drops as the world clock moves, with a card. Every card has the GM's Undo.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "counteract", {
    name: "Counteract conditions with spells, feats and items",
    hint: "A real cast of a spell that counteracts conditions (Sound Body, Clear Mind, Sure Footing, Cleansing Flames, Ectoplasmic Expulsion, Symphony of the Unfettered Heart, Dispel Magic), or a feat, action or consumable used from the sheet that does (Treat Condition, Annul Compulsion, a Surging Serum, Bottled Catharsis, Panacea, Fu Water): each condition's source gives the DC and counteract rank, the check is the caster's (a button for a player's caster, rolled at once for the GM's; an item rolls its own modifier), and what is counteracted ends with the effect that gave it; Sound Body and its kin suppress what they nearly beat until the caster's next turn. A source it doesn't know is left to the GM with an End button. The card has the GM's Undo.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "helps", {
    name: "First aid, help with persistent damage, and Interact to end",
    hint: "Administer First Aid's result by the rules (stabilize: dying ends, or goes up by 1 on a critical failure; stop bleeding: an assisted recovery at DC 10, or the bleed's damage at once on a critical failure). A persistent damage card gets help buttons for everyone: an extra recovery flat check at DC 15, or 10 for particularly fitting help, once a round. A spell save result whose creature can spend an Interact action to end a condition (rubbing its eyes after Dazzling Flash) gets a button for that creature's players and the GM. The GM has an Undo.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "spellEnds", {
    name: "End a spell's conditions when the spell ends",
    hint: "What this module put on from a spell (a save's slowed, blinded or the like, and a sustained spell's own effects) ends when the spell does: a sustained spell not Sustained by the end of its caster's turn, a spell Dismissed, or PF2e Sustain Reminder's Sustaining effect taken off. At the start of the caster's turn its players get Sustain and Dismiss buttons for each such spell; PF2e's own Sustain and Dismiss actions count too. The card says what ended, with the GM's Undo. A spell's duration running out was already handled by the timers.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(ID, "spellDamage", {
    name: "Apply spell damage and healing for every caster",
    hint: "When a spell the party or the GM cast rolls its damage or healing, it is applied to each of its targets by that target's own result: a basic save's degree (waiting for each save to be rolled), a spell attack's hit or critical hit (doubled even when the damage was rolled from the cast card), healing to the living and harm to undead by the spell's nature. An area's creatures are found from the placed area and get PF2e Toolbelt's save rows without picking targets by hand. Toolbelt's own buttons stand down for every target applied, so nothing is applied twice. The damage card says who got what, with the GM's Undo. The Encounter Runner's monsters stay the Runner's.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  spellDamageHooks();
  Hooks.on("pf2e.endTurn", combatant => {
    if (isActiveGM()) later(() => hitBoonTurnEnd(combatant), "hit boon turn end"); /* code review CM-19 (0.13.11) */
  });
  sourceHooks();
  counterHooks();
  helpHooks();
  spellEndHooks();
  loweringHooks();
  abilityHooks(); /* 0.14.2 */
  dcHooks();
  tiedHooks(); /* 0.14.7 */
  auraHooks(); /* 0.14.8 */
  maneuverHooks();
  triggerHooks();
  bardGapHooks();
  reliefHooks();
  smiteHooks();
  timerHooks();
  afflictHooks();
  turnHooks();
  dyingHooks();
  mirrorHooks();
  treeHooks();
  houseRuleHooks(); /* 0.14.22 */
  selfEffectHooks(); /* 0.14.11 */
  attackRiderHooks(); /* 0.14.24 */
});

/* 0.14.11: a card rolled again (a hero point) is a new card without the old one's module data: whose card it was goes with it. PF2e deletes the
   first and makes the second on the same page, one straight after the other. */
let rolledFrom = null;
Hooks.on("deleteChatMessage", message => {
  const { handled, handOver, handBase } = message.flags?.[ID] ?? {};
  if (handled && message.flags?.pf2e?.context) rolledFrom = { at: Date.now(), type: message.flags.pf2e.context.type, by: message.speaker?.token ?? message.speaker?.actor, stamp: { handled, handOver, handBase } };
});
function keepOwner(message) {
  const ctx = message.flags?.pf2e?.context,
    was = rolledFrom;
  if (!ctx?.isReroll || !was || Date.now() - was.at > 10000 || was.type !== ctx.type || was.by !== (message.speaker?.token ?? message.speaker?.actor)) return;
  rolledFrom = null;
  for (const [k, v] of Object.entries(was.stamp)) if (v !== undefined && message.flags?.[ID]?.[k] === undefined) message.updateSource({ [`flags.${ID}.${k}`]: v });
}
Hooks.on("preCreateChatMessage", (message, data, options, userId) => {
  if (userId === game.user.id) keepOwner(message);
  stampTargets(message, data, userId);
  stampDamageTargets(message, data, userId); /* 0.13.11: a spell's damage card keeps the roller's targets */
  stampPulse(message, data, userId); /* 0.14.27: a spell rolled again as it is Sustained */
  stampTree(message, data); /* 0.14.20: and what a Protector Tree took of it */
  stampDealt(message, data); /* 0.12.0: a damage-taken card gets what its blow dealt, on the page that applied it */
  stampUse(message, data, userId); /* 0.13.0: a feat, action or consumable card keeps who it was aimed at */
  /* a Treat Wounds, Treat Poison or Treat Disease check names no patient: keep the roller's targets (0.3.0) */
  /* 0.13.1: Administer First Aid too (its patient may not be on the card) */
  if (
    userId === game.user.id &&
    (wantsTargets(data) || (data.flags?.pf2e?.context?.options ?? []).some(o => o.startsWith("action:administer-first-aid")))
  )
    message.updateSource({ [`flags.${ID}.targets`]: [...(game.user.targets ?? [])].map(t => t.document?.uuid).filter(Boolean) });
});
Hooks.on("createChatMessage", message => {
  if (!isActiveGM()) return;
  /* 0.13.2: every real cast with a duration is a running spell, recorded first, so a save's conditions carry its key (spellend.mjs) */
  if (isCastCard(message) && !message.flags?.[ID]?.handled) {
    const cast = message.actor ? castTurn(message.actor) : null;
    later(() => recordRunning(message, { cast }));
  } /* review B2: the turn read as the card arrives */
  const flats = game.settings.get(ID, "flatChecks") ? flatCardKind(message) : null,
    buffs = game.settings.get(ID, "buffs") && isCastCard(message);
  const after = game.settings.get(ID, "afterEffects") ? afterCardKind(message) : null,
    move = maneuverCardKind(message);
  const strike = game.settings.get(ID, "afterEffects") ? oneStrikeKind(message) : null; /* 0.12.1: Weapon Surge ends with its Strike */
  let boon = null;
  try {
    boon = hitBoonKind(message); /* 0.13.10: Rallying Charge and the like, when their Strike hits */
  } catch (e) {
    console.error(`${ID} | hit boon`, e);
  }
  let bard = null;
  try {
    bard = bardCardKind(message);
  } catch (e) {
    console.error(`${ID} | Bard Helper gap`, e);
  } /* 0.12.1: PF2e Bard Helper's composition card (it waits for Bard Helper's effects outside the queue) */
  if (bard) onBardCard(message, bard).catch(e => console.error(`${ID} | Bard Helper gap`, e));
  let relief = null;
  try {
    relief = reliefCardKind(message);
  } catch (e) {
    console.error(`${ID} | restoration`, e);
  } /* 0.12.1: Restoration; review 9: a throw here stops nothing else */
  let champion = null;
  try {
    champion = championCardKind(message);
  } catch (e) {
    console.error(`${ID} | champion`, e);
  } /* 0.13.9: Retributive Strike, Liberating Step */
  if (champion) later(() => handleChampion(message, champion), "champion");
  else if (championOn() && message.flags?.pf2e?.context?.type === "damage-taken")
    later(() => championAfterDamage(message), "champion after damage");
  if (!flats && !buffs && !after && !move && !strike && !relief && !boon) return;
  const at = move
    ? turnId(game.combats?.find(c => c.started && c.combatants.some(x => isTurnOf(x, message.token)))?.combatant, message.token)
    : null; /* the turn as the card posted (0.10.0 review 9) */
  /* the flat checks first: a lost spell or action, or a target whose check failed, gets no buff and leaves nothing behind */
  later(async () => {
    let f = null;
    if (flats)
      try {
        f = await handleFlat(message, flats);
      } catch (e) {
        console.error(`${ID} | flat checks`, e);
      } /* review 4: the buff still goes on */
    /* 0.14.11: each on its own: a card deleted meanwhile fails its own part and stops no other */
    if (buffs)
      try {
        await handleCast(message, { blocked: f?.blocked ?? [], secret: f?.secret ?? [], lost: !!f?.lost });
      } catch (e) {
        console.error(`${ID} | buffs`, e);
      }
    if (after)
      try {
        await handleAfter(message, after, { lost: !!f?.lost });
      } catch (e) {
        console.error(`${ID} | after-effects`, e);
      }
    if (relief && !f?.lost && !message.flags?.[ID]?.flat?.lost)
      try {
        await handleRelief(message, relief);
      } catch (e) {
        console.error(`${ID} | restoration`, e);
      }
    /* 0.14.4: a Strike is lost to its attacker's flat check, or to the one against its target (concealed, hidden) */
    const lost = !!f?.lost || lostToFlat(message);
    if (lost && isHit(message)) await message.update({ [`flags.${ID}.strikeLost`]: true }).catch(e => console.warn(`${ID} | strike lost`, e));
    if (strike)
      try {
        await handleOneStrike(message, strike, { lost });
      } catch (e) {
        console.error(`${ID} | one strike`, e);
      }
    if (boon)
      try {
        await handleHitBoon(message, boon, { lost });
      } catch (e) {
        console.error(`${ID} | hit boon`, e);
      }
    if (move && !f?.lost && !message.flags?.[ID]?.flat?.lost)
      await handleManeuver(message, move, { at, blocked: message.flags?.[ID]?.flat?.blocked ?? f?.blocked ?? [] });
  });
});
Hooks.on("createChatMessage", message => {
  if (isActiveGM()) queueMicrotask(() => attackRider(message)); /* 0.14.11: queued once every hook has queued its own (flat checks, Mirror Image) */
});
Hooks.on("createChatMessage", message => gainCard(message)); /* 0.14.4: after the job above is queued, so its flat checks are known */
/* 0.14.4: a hit a flat check had lost, and the GM Voided that check: it hits after all, so what the "miss" did is put right */
const isHit = message => {
  const ctx = message.flags?.pf2e?.context;
  return /^(spell-)?attack-roll$/.test(ctx?.type ?? "") && ["success", "criticalSuccess"].includes(ctx.outcome);
};
Hooks.on("updateChatMessage", (message, changes) => {
  if (!isActiveGM() || !changes?.flags?.[ID]?.flat || !message.flags?.[ID]?.strikeLost || lostToFlat(message)) return;
  later(async () => {
    if (!message.flags?.[ID]?.strikeLost || lostToFlat(message)) return;
    await message.update({ [`flags.${ID}.strikeLost`]: false });
    if (game.settings.get(ID, "afterEffects")) {
      await undoOneStrike(message);
      if (message.actor?.flags?.[ID]?.hitBoon?.strike === message.id) await handleHitBoon(message, "attack", { again: true });
      else await boonPassed(message);
    }
    mirrorCard(message); /* queued behind this */
    exposeTargets(message); /* after the image has had its say */
    attackRider(message);
    gainCard(message);
  }, "a Voided flat check").catch(e => console.error(`${ID} | a Voided flat check`, e));
});
Hooks.on("renderChatMessageHTML", (message, html) => {
  renderLine(message, html);
  renderFlat(message, html);
  renderAfter(message, html);
  renderDcs(message, html);
  renderAfflict(message, html);
  renderRider(message, html);
  renderDeath(message, html);
  renderManeuver(message, html);
  renderTrigger(message, html);
  renderOneStrike(message, html);
  renderHitBoon(message, html);
  renderSpellSaves(message, html);
  renderAreaSave(message, html); /* 0.13.9: a damage line says the save behind it */
  renderSpellDamage(message, html); /* 0.13.11: who a spell's damage was applied to */
  renderChampion(message, html);
  renderMirror(message, html);
  renderTree(message, html);
  renderHouseLine(message, html);
  renderBardGap(message, html);
  renderRelief(message, html);
  renderCounter(message, html);
  renderHelp(message, html);
  renderSmite(message, html);
  renderLowering(message, html);
  renderAbility(message, html); /* 0.14.2 */
  renderSpellEnd(message, html);
  buttonRows(html); /* last: 0.14.5 */
});

Hooks.once("ready", () => {
  sweepOld(); /* 0.14.8 */
  sweepApparitionSpells(); /* 0.14.17 */
  treeCatchUp(); /* 0.14.20 */
  snapshotSources(); /* before any wrap: the outside check reads PF2e's own code */
  /* 0.12.0: every page, since damage is applied where it is clicked; 0.13.7: with Mirror Image's part round it; 0.14.20: and Protector Tree's inside that */
  wrapApplyDamage(function (wrapped, ...args) {
    return mirrorWrap.call(this, (...a) => treeWrap.call(this, wrapped, ...a), ...args);
  });
  wrapSpellDamage(); /* 0.14.23 */
  if (isActiveGM() && game.settings.get(ID, "replaceToolbelt")) switchOffToolbelt().catch(e => console.error(`${ID} | Toolbelt`, e));
  syncWorkbench().catch(e => console.error(`${ID} | Workbench`, e));
  const all = {
    /** The flag another module puts on its cards so this one leaves them alone: message.updateSource({ [api.HANDLED]: true }). */
    HANDLED: `flags.${ID}.handled`,
    /** Every PF2e id and name the module leans on, looked up again (0.13.5): { checked, missing: [{ id, feature, what }] }. */
    outsideCheck: async () => (game.user.isGM ? outsideCheck({ quiet: true }) : null),
    /** The actions stunned took from a creature at the start of its turn this round (0.7.0): stunReductionOf(actor, combat = game.combat). */
    stunReductionOf,
    /** Turn start and end by hand (for tests): stunned on a combatant, frightened on a combatant, a persistent damage or healing card by
        id, the GM's Undo of a stunned card by id, and PF2e Workbench's settings switched to match (0.7.0). */
    reduceStunned: async c => later(() => reduceStunned(c)),
    reduceFrightened: async c => later(() => reduceFrightened(c)),
    handleTurnCard: async id => {
      const m = game.messages.get(id);
      return m ? later(() => handleTurnCard(m)) : null;
    },
    undoStun: async id => undoById(id, "stunCard"),
    syncWorkbench,
    /** Dying, wounded and unconscious (0.8.0): a creature's state, and each job by hand (for tests): knocked out, hurt while dying, back
        up, a recovery card or a damage-taken card by id, the recovery prompt at a combatant's turn start, and the GM's Undo of a card. */
    dyingOf,
    knockout: async (actor, facts = {}) => later(() => knockout(actor, { dropped: true, ...facts })),
    hurt: async (actor, facts = {}) => later(() => hurt(actor, facts)),
    healedUp: async actor => later(() => healedUp(actor)),
    recovery: async id => {
      const m = game.messages.get(id);
      return m ? later(() => recovery(m)) : null;
    },
    damageTaken: async id => {
      const m = game.messages.get(id);
      return m ? later(() => damageTaken(m)) : null;
    },
    recoveryTurn: async c => later(() => recoveryTurn(c)),
    undoDying: async id => undoById(id, "dyingCard"),
    /** Any other creature at 0 HP (0.9.0): dies or is knocked out, by hand (for tests); "Knocked out instead" on its card by id; whether a
        creature gets the dying rules (characters, familiars, and creatures the GM marked). */
    enemyDown: async (actor, facts = {}) => later(() => enemyDown(actor, facts)),
    knockedOutInstead: async id => {
      const m = game.messages.get(id);
      return m ? later(() => knockedOutInstead(m)) : null;
    },
    usesDying,
    /** Basic actions (0.10.0): act on a Grapple, Trip, Shove, Disarm, Feint or Escape card by id (force: even one another module owns,
        for tests; since 0.11.0 the Runner's Escape is handed over by the card's `handOver` flag instead), the GM's Undo and the target's choice after a critically failed
        Grapple ("grab" or "prone"), a grip put on by another module (grip(grapplerToken, targetToken, "grabbed"|"restrained"): on any GM's page since 0.11.0; it then
        ends at the end of the grappler's next turn or when it moves), and a turn edge by hand (for tests). */
    handleManeuver: async (id, { force = false } = {}) => {
      const m = game.messages.get(id);
      if (!m || !isActiveGM() || !game.settings.get(ID, "maneuvers")) return null;
      return later(() => handleManeuver(m, force ? maneuverKind(m) : maneuverCardKind(m), { force }));
    },
    undoManeuver: async id => undoById(id, "maneuver"),
    maneuverChoice: async (id, pick) => {
      const m = game.messages.get(id);
      return m && game.user.isGM ? askActiveGM(m, "maneuverChoice", { pick }) : null;
    },
    grip: async (grapplerToken, targetToken, what = "grabbed") =>
      game.user.isGM ? later(() => grip(grapplerToken?.document ?? grapplerToken, targetToken?.document ?? targetToken, what)) : null,
    turnEdge: async (combatant, when) => later(() => turnEdge(combatant, when)),
    applyEffect,
    effectsFrom,
    ownedElsewhere,
    /** Act on a cast card again by id (for tests): only on the active GM's page. */
    handleCast: async id => {
      const m = game.messages.get(id);
      if (!m || !isActiveGM()) return null;
      return later(() => handleCast(m)).then(() => m.flags?.[ID]?.buff ?? null);
    },
    undo: async id => undoById(id, "buff"),
    /** Bard Helper's gaps (0.12.1): act on its composition card by id (for tests), and the GM's Undo. */
    handleBardCard: async id => {
      const m = game.messages.get(id),
        k = bardCardKind(m);
      return m && k && isActiveGM() ? onBardCard(m, k) : null;
    },
    undoBardGap: async id => undoById(id, "bardGap"),
    /** Restoration (0.12.1): act on its cast card by id (for tests), pick an option by its key, and the GM's Undo. */
    handleRelief: async id => {
      const m = game.messages.get(id);
      return m && reliefCardKind(m) && isActiveGM() ? later(() => handleRelief(m)) : null;
    },
    reliefPick: async (id, key) => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => reliefPick(m, key)) : null;
    },
    undoRelief: async id => undoById(id, "relief"),
    /** Smite (0.12.1): the GM's Undo of an extension or ending card. */
    undoSmite: async id => undoById(id, "smiteCard"),
    /** The flat check one creature's token needs to target another's (0.2.0): { dc, why, by }. */
    flatCheck: (attackerToken, targetToken) => flatToTarget(attackerToken?.actor, attackerToken, targetToken),
    /** The GM's Void on a flat card's check, by the card's id and the check's index. */
    voidFlat: async (id, i = 0) => voidFlat(game.messages.get(id), i),
    /** Act on a card's after-effects again by id (for tests), and the GM's Undo of them (0.3.0). */
    handleAfter: async id => {
      const m = game.messages.get(id);
      if (!m || !isActiveGM()) return null;
      return later(() => handleAfter(m)).then(() => m.flags?.[ID]?.after ?? null);
    },
    undoAfter: async id => undoById(id, "after"),
    /** The conditions on a creature with a remembered DC (0.4.0): [{ slug, value, dc, stat, source, how, set, item }]. */
    dcsOf,
    /** The GM sets a condition's DC: setDC(actor, slug, dc, stat). */
    setDC: async (actor, slug, dc, stat) =>
      setDC(
        (actor?.itemTypes?.condition ?? []).find(c => c.slug === slug),
        dc,
        stat
      ),
    /** Roll a Retch (sickened) or a new save against a condition's remembered DC, on this page: retch(actor, slug = "sickened"). */
    retch: async (actor, slug = "sickened", { skipDialog = false } = {}) => {
      const c = (actor?.itemTypes?.condition ?? []).find(x => x.slug === slug);
      return c ? rollReduce(actor, c, recordOf(c)?.how, null, { skipDialog }) : null;
    },
    /** The jobs a card stamped `handled` may hand over now (0.11.0, cm-7), by this world's settings: "retch" (dcs), "escape" (maneuvers), "maneuvers" (a Grapple or a Feint made as an action, 0.14.13; what it did is on the card, `maneuver.rows`), "poison" (afflictions), "spellSaves" (a save spell's result, 0.13.7), "powerSaves" (the same for a power that is no spell, 0.14.7; api.saveReads and api.saveSettled come with it), "strikeHit" (an attack card left alone until api.strikeHit says what the blow became, 0.14.7), "auraSaves" (auras' saves are asked here by themselves; api.asksOpen says which wait for a roll, 0.14.8), "mirrorImage" (asked through api.mirrorImage, 0.13.7). */
    handOvers: () =>
      [
        game.settings.get(ID, "dcs") && "retch",
        game.settings.get(ID, "maneuvers") && "escape",
        game.settings.get(ID, "maneuvers") && "maneuvers" /* 0.14.13 */,
        game.settings.get(ID, "afflictions") && "poison",
        game.settings.get(ID, "spellSaves") && "spellSaves",
        game.settings.get(ID, "otherSaves") && "powerSaves" /* 0.14.7 */,
        (game.settings.get(ID, "afflictions") || game.settings.get(ID, "otherSaves")) && "strikeHit" /* 0.14.7 */,
        auraSavesOn() && "auraSaves" /* 0.14.8 */,
        game.settings.get(ID, "mirrorImage") && "mirrorImage",
        game.settings.get(ID, "abilityConditions") && "abilityConditions" /* 0.14.2 */,
      ].filter(Boolean),
    /** What this module would do with each result of a save against an item, said beforehand (0.14.7): null when it reads no save there, else
        { v: 1, degrees: { 0..3: null | { conds, damage: "none" | "own" | "gm", base: null | 0 | 0.5 | 1 | 2, left } }, immunity }. */
    saveReads: item => saveReads(item),
    /** What became of one creature's save on a card (0.14.7): { degree, on, left, undone }, or null when nothing answered in `wait` ms. */
    saveSettled: (messageId, tokenId, opts) => saveSettled(messageId, tokenId, opts ?? {}),
    /** What the save against a hit's rider left to the GM (0.14.7), read from that save's card: { card, hit, source, name, degree, left } or null. */
    riderLeft: message => riderLeft(message),
    /** A Strike's hit another module settled (0.14.7): strikeHit({ card, degree: 2 or 3, dealt: true | false | null }) asks the target's saves
        against what the hit carries and answers { took: [names], left: [{ name, why }] }. A GM's page only. */
    strikeHit: opts => strikeHit(opts ?? {}),
    /** The saves auras have asked in a fight that nobody has rolled yet (0.14.8): [{ card, name, source }]. */
    asksOpen: combat => asksOpen(combat ?? game.combat),
    /** Once every automatic job started so far on the active GM's page is done, so asksOpen lists what a move just asked (0.14.8). */
    asksSettled: () => asksSettled(),
    /** What a creature's own texts say it does as it dies (0.14.8): [{ item, power: { ask, feet, hand } }]. */
    deathPowersOf: actor => deathPowersOf(actor),
    /** Mirror Image (0.13.7) for a card another module made: before applying an attack's damage, ask whether an image took it.
        mirrorImage({ target: token, degree: 0-3, attacker: actor, item: uuid, card: the attack's message }) answers null (no images)
        or { you: the blow reaches the creature, degree: its degree against it, why, images, left, words }; it changes the images and
        writes its line on the card. A GM's page only. */
    mirrorImage: async opts => (game.user.isGM ? resolveMirror(opts ?? {}) : null),
    /** 0.14.27: a creature another module plays Sustained this spell ({ caster, spell: the item or its uuid, rank }): what it does again to those
        around it is rolled and applied here, once a round (Garden of Healing). Answers the card's id, or null: nothing to roll. A GM's page. */
    sustainPulse: async opts => sustainPulse(opts ?? {}),
    mirrorOf: actor => mirrorOf(actor?.actor ?? actor),
    /** The token ids of the creatures whose grips (this module's) hold a creature (0.11.0). */
    holdersOf: actor => holdersOf(actor?.actor ?? actor),
    /** Act on a Retch or new-save card again by id (for tests), and the GM's Undo of it. */
    handleReduce: async id => {
      const m = game.messages.get(id);
      if (!m || !isActiveGM()) return null;
      return later(() => handleReduce(m));
    },
    undoReduce: async id => undoById(id, "reduce"),
    /** The Timers list (0.5.0): open it (GMs), and its data: [{ uuid, name, timers: [{ id, kind, name, remaining, words, ... }] }]. */
    timers: () => openTimers(),
    timerList: () => (game.user.isGM ? timerList() : []),
    timersOf: actor => (game.user.isGM || actor?.isOwner ? timersOf(actor) : []) /* review 11 */,
    /** The timed-condition tool: its window for tokens (or the selected ones), or put one on with no window:
        putTimed(actorOrToken, { slug, value, duration: { value, unit, expiry }, origin: actor | { actor, token }, hidden, label, dc, stat, source }). */
    openTool: (tokens = null, slug = null) => openTool({ tokens, slug }),
    putTimed,
    switchOffToolbelt,
    /** Afflictions (0.6.0): put one on from a poison, disease or ability (as a failed save: degree 1, or 0 for a critical failure),
        a creature's afflictions [{ id, source, stage, maxStage, dc, stat, nextAt, endsAt, turns }], its stage save rolled on this page,
        a stage save card handled again by id (for tests), the GM's Undo of an affliction card, and a check against the clock. */
    afflict: async (target, item, { degree = 1 } = {}) => {
      const actor = target?.actor ?? target,
        it = typeof item === "string" ? await fromUuid(item) : item;
      if (!isActiveGM()) return null;
      return later(() => afflict(actor, it, { degree, key: `api:${Date.now()}` }));
    },
    afflictionsOf: actor =>
      afflictionsOf(actor).map(e => {
        const a = afflictionOf(e);
        return {
          id: e.id,
          source: a.source,
          stage: a.stage,
          maxStage: Math.max(...a.stages.map(s => s.n)),
          dc: a.dc,
          stat: a.stat,
          nextAt: a.nextAt,
          endsAt: a.endsAt,
          turns: a.turns,
          seq: a.seq,
        };
      }),
    stageSave: async (actor, effectId) => rollStageSave(actor, actor?.items?.get(effectId)),
    handleStageSave: async id => {
      const m = game.messages.get(id);
      if (!m || !isActiveGM()) return null;
      return later(() => handleStageSave(m, saveFacts(m.flags?.pf2e?.context)));
    },
    undoAfflict: async id => undoById(id, "afflictCard"),
    sweep: async () => later(sweep),
    /** Abilities that fire when a creature takes damage (0.12.0, cm-8): a creature's readings [{ item, trigger, auto, gm }], fire one by
        hand (for tests; its card id), act on a damage-taken or save card again by id (for tests), roll a row's save on this page, and the
        GM's Undo of a card. */
    damageAbilitiesOf: actor =>
      abilitiesOf(actor?.actor ?? actor).map(({ item, reading }) => ({ item: item.id, name: item.name, ...reading })),
    fireAbility: async (actor, itemId, dealt = {}) => {
      const a = actor?.actor ?? actor,
        it = a?.items?.get(itemId),
        all = it
          ? abilitiesOf(a)
              .filter(x => x.item.id === itemId)
              .map(x => x.reading)
          : [],
        r = all.find(x => setsOff(x.trigger, dealt) === true) ?? all[0];
      if (!r || !isActiveGM()) return null;
      return later(() => fireAbility(a, it, r, { dealt }));
    },
    handleDamageTaken: async id => {
      const m = game.messages.get(id);
      if (!m || !isActiveGM()) return null;
      return later(() => onDamageTaken(m));
    },
    handleTriggerSave: async id => {
      const m = game.messages.get(id);
      if (!m || !isActiveGM()) return null;
      return later(() => onTriggerSave(m));
    },
    rollTriggerSave: async (id, row) => rollTriggerSave(game.messages.get(id), row),
    /** The source record (0.13.0, cm-9): a creature's holds and their lines, a caster's running spells, lower or end a condition
        through its holds (on every copy; answers { from, to, rows, blocked, why, changes }), put changes back, add or drop holds. */
    holdsOf,
    holdLines,
    runningOf,
    lowerCondition: async (actor, slug, by = 1, opts = {}) =>
      isActiveGM() ? later(() => lowerCondition(actor?.actor ?? actor, slug, by, opts)) : null,
    endCondition: async (actor, slug, opts = {}) => (isActiveGM() ? later(() => endCondition(actor?.actor ?? actor, slug, opts)) : null),
    restoreLowered: async (actor, changes) => (isActiveGM() ? later(() => restoreLowered(actor?.actor ?? actor, changes)) : null),
    addHolds: async (actor, holds, source = {}, opts = {}) =>
      isActiveGM() ? later(() => addHolds(actor?.actor ?? actor, holds, source, opts)) : null,
    dropHolds: async (actor, ids) => (isActiveGM() ? later(() => dropHolds(actor?.actor ?? actor, ids)) : null),
    /** A spell's conditions ending with the spell (0.13.2): what hangs on a running spell ({ tied, holds, reminder }), a caster's
        running spells with something hanging on them, end one by hand (why: "not-sustained" | "dismissed" | "stopped" | "gm"), mark
        one Sustained this round, and the GM's Undo of an ending card. */
    spellTies: (caster, key) => {
      const a = caster?.actor ?? caster,
        r = runningOf(a).find(x => x.key === key);
      const t = tiedTo(a, r);
      return {
        tied: t.tied.map(x => ({ actor: x.actor.uuid, effect: x.effect.id, label: x.label, name: x.name })),
        holds: t.holds,
        reminder: t.reminder?.id ?? null,
      };
    },
    runningWithTies: caster =>
      runningWithTies(caster?.actor ?? caster).map(r => ({
        key: r.key,
        name: r.name,
        sustained: r.sustained,
        cast: r.cast,
        kept: r.kept,
        tied: r.tie.tied.length,
        holds: r.tie.holds,
      })),
    endSpell: async (caster, key, why = "gm") => (isActiveGM() ? later(() => endSpell(caster?.actor ?? caster, key, why)) : null),
    markKept: async (caster, key) => (isActiveGM() ? later(() => markKept(caster?.actor ?? caster, key)) : null),
    undoSpellEnd: async id => undoById(id, "spellEnd"),
    recordRunning: async id => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => recordRunning(m)) : null;
    },
    /** Lowering by feats, actions and items (0.13.0): act on a use card or an area spell's cast card again by id (for tests), pick an
        option by its key, the GM's Undo, a creature's turn-end aura ({ by, floor, names }), run a turn-end aura by hand, and a
        condition item's on-gain flat check by hand. */
    handleUse: async id => {
      const m = game.messages.get(id),
        k = m && useCardKind(m);
      return k && isActiveGM() ? later(() => handleUse(m, k)) : null;
    },
    handleAreaFoes: async id => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => handleAreaFoes(m)) : null;
    },
    pickLowering: async (id, p, key) => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => pickLowering(m, p, key)) : null;
    },
    undoLowering: async id => undoById(id, "lowering"),
    auraAtTurnEnd: actor => auraAtTurnEnd(actor?.actor ?? actor),
    auraTurnEnd: async c => (isActiveGM() ? later(() => auraTurnEnd(c)) : null),
    wouldGain: async item => (isActiveGM() ? later(() => wouldGain(item)) : null),
    /** 0.14.2: a creature's rule that swaps a condition as it arrives (by item), the reaction's swap pressed (by card id), an ability's
        conditions that add up and fade (by card id), the fading run now, and their Undos. */
    insteadArrive: async item => (isActiveGM() ? later(() => insteadArrive(item)) : null),
    pickInstead: async id => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => pickInstead(m)) : null;
    },
    handleAbility: async id => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => handleAbility(m, abilityCardKind(m))) : null;
    },
    fadeTick: async () => (isActiveGM() ? later(() => fadeTick()) : null),
    undoAbility: async id => undoById(id, "abilityCond"),
    undoFade: async id => undoById(id, "faded"),
    /** Counteract (0.13.1): what a text counteracts, the options it reaches on a creature, a copy's source, act on a card again by id
        (for tests), pick an option, roll on this page, apply a roll by hand ({ total, die }), the GM's Undo and End, lift a suppression. */
    readCounteract,
    optionsOn: (actor, read) => optionsOn(actor?.actor ?? actor, read),
    sourceOfCopy,
    handleCounter: async id => {
      const m = game.messages.get(id),
        k = m && counterCardKind(m);
      return k && isActiveGM() ? later(() => handleCounter(m, k)) : null;
    },
    pickCounter: async (id, key) => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => pickCounter(m, key)) : null;
    },
    rollCounter: async (id, opts = {}) => rollCounter(game.messages.get(id), opts),
    resolveCounter: async (id, roll) => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => resolveCounter(m, roll)) : null;
    },
    undoCounter: async id => undoById(id, "counter"),
    gmEndCounter: async (id, i) => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => gmEnd(m, i)) : null;
    },
    liftSuppression: async (actor, id) => (isActiveGM() ? later(() => liftSuppression(actor?.actor ?? actor, id)) : null),
    /** First aid and help (0.13.1): act on a first aid card again by id, a help on a persistent damage card (fitting: DC 10), an
        Interact on a spell save row, the GM's answers and Undos. */
    handleFirstAid: async id => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => handleFirstAid(m)) : null;
    },
    gmFirstAid: async (id, how) => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => gmFirstAid(m, how)) : null;
    },
    helpRecover: async (id, fitting = false) => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => helpRecover(m, fitting, game.user.id)) : null;
    },
    interact: async (id, slot, i) => {
      const m = game.messages.get(id);
      return m && isActiveGM() ? later(() => interactStep(m, slot, i)) : null;
    },
    undoInteract: async (id, slot, i) => {
      const m = game.messages.get(id);
      return m && game.user.isGM ? askActiveGM(m, "undoInteract", { slot, i }) : false;
    },
    undoHelp: async id => undoById(id, "help"),
    undoTrigger: async id => undoById(id, "trigger"),
    /* 0.13.11: a spell's damage card applied to its targets by their results (spell-damage.md) */
    handleSpellDamage: async id => {
      const m = game.messages.get(id);
      return m && isActiveGM() && spellDamageKind(m) ? later(() => handleSpellDamage(m)) : null;
    },
    undoSpellDamage: async id => undoById(id, "spellDamage"),
  };
  /* Code review CMS-5 (0.13.6): the API is two parts. At the top, what other modules and macros may rely on (the Encounter Builder
     uses HANDLED, stunReductionOf, dcsOf, handOvers, retch, holdersOf and grip); kept stable. Under `api.test`, every entry, the
     test helpers included, with no promise they stay. The GM checks inside the entries are a convenience on the caller's own page,
     not a security boundary: Foundry refuses a player's writes (docs/DEVELOPING.md). */
  const STABLE = [
    "HANDLED",
    "outsideCheck",
    "stunReductionOf",
    "dyingOf",
    "usesDying",
    "handOvers",
    "saveReads",
    "saveSettled",
    "riderLeft",
    "strikeHit",
    "asksOpen",
    "asksSettled",
    "deathPowersOf",
    "mirrorImage",
    "mirrorOf",
    "sustainPulse",
    "holdersOf",
    "grip",
    "dcsOf",
    "setDC",
    "retch",
    "timers",
    "timerList",
    "timersOf",
    "openTool",
    "putTimed",
    "flatCheck",
    "afflict",
    "afflictionsOf",
    "applyEffect",
    "effectsFrom",
    "ownedElsewhere",
    "holdsOf",
    "holdLines",
    "runningOf",
    "damageAbilitiesOf",
  ];
  game.modules.get(ID).api = { ...Object.fromEntries(STABLE.filter(k => k in all).map(k => [k, all[k]])), test: all };
});
