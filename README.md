# Conditions Manager (Foundry VTT, PF2e)

Automation for what conditions and effects leave behind in a PF2e game. Each part runs by itself on the active GM's page, says what it did on a chat card, gives the GM an Undo, and can be switched off by its own world setting (in brackets).

- **Buffs** (Put buff spell effects on by themselves): a real cast of a spell with no damage, save or attack whose text links one spell effect (Shield, Heroism, Haste, Bless, Courageous Anthem) puts it on its target, the caster, or the allies its emanation catches. Spells aimed at a held weapon (Weapon Surge) go on the caster. With PF2e Bard Helper, its songs stay its own; an ally it wrongly leaves out (an animal companion with no shared language) gets the song too.
- **Flat checks** (Roll flat checks by themselves): concealed, hidden, blinded, dazzled, stupefied, grabbed, deafened and confused, rolled by themselves, with the GM's Void.
- **After-effects** (Put after-effects on by themselves): Treat Wounds and Battle Medicine immunity, Shield and Guidance immunity, Demoralize's frightened and immunity, Treat Poison and Treat Disease bonuses, a one-Strike buff ending with its Strike, and a champion's Smite kept going.
- **Remembered DCs** (Remember save DCs, with Retch and new-save buttons): a condition from a save keeps its DC; sickened gets Retch, and a condition that allows a new save gets a Save button at the end of the creature's turn.
- **Timers** (Switch off PF2e Toolbelt's Condition Manager): a list of every timed effect and a tool to put on a timed condition, replacing PF2e Toolbelt's Condition Manager.
- **Poisons and diseases** (Run poisons and diseases by themselves): stages, their conditions and damage, and the saves between them, by the clock or the creature's turns.
- **Turn start and end** (Run frightened, stunned and persistent damage at turn start and end): stunned, frightened, persistent damage and fast healing, with the recovery check.
- **Dying, wounded and unconscious** (Run dying, death at 0 HP, wounded and unconscious by the rules): knock-outs, damage while dying, recovery checks, death, waking, wounded, dropped items and the initiative move; enemies at 0 HP die or are knocked out.
- **House rules** (houseRules, off by default): an action with the ID `find-an-ally` finds one hidden ally by touch, so nothing asks a flat check for them until the turn ends; a character who was Investigating when a fight starts is given a free Recall Knowledge on their first turn.
- **PF2e Workbench** (Take over PF2e Workbench's condition automation): the Workbench settings for the jobs above are switched off and put back when this is off; the rest of Workbench is left as it was.
- **Basic actions** (Run basic actions' results and fascinated): Grapple, Trip, Shove, Disarm, Feint and Escape results, and fascinated ending on a hostile action.
- **Spell saves** (Put on the conditions from a spell's save): the conditions a spell's text gives for each degree of a save, each timed as the text says, with Interact buttons where the text lets a creature end one.
- **Restoration and its kin** (Lower and clear conditions with spells): Restoration, Cleanse Affliction, Restorative Moment, Stabilize and others do what their text says to conditions.
- **Damage abilities** (Run abilities that fire when a creature takes damage): a monster's passive ability that fires when it takes damage (a splash with basic saves, or an effect on itself), or a reminder for the GM.
- **Sources and holds** (Remember what holds a condition): every condition remembers where it came from; floors (Dirge of Doom), locks and steady holds are kept.
- **Lowering** (Lower conditions with feats, actions and items): Bravery, Evade Doom, Lion Badge, Face Your Fears, Aura of Courage, Aura of Despair and every feat, action or item whose text lowers a condition.
- **Counteract** (Counteract conditions with spells, feats and items): each condition's source gives the DC and rank; a player's caster rolls from a button, the GM's at once.
- **First aid and help** (First aid, help with persistent damage, and Interact to end): Administer First Aid's result, help buttons on persistent damage, and Interact to end a condition.
- **Spell ending** (End a spell's conditions when the spell ends): a sustained spell not Sustained, or Dismissed, ends what it put on; Sustain and Dismiss buttons at the caster's turn start. Works with PF2e Sustain Reminder.

**Needs** only the PF2e system, **in English**: the module reads spell, item and card text, and that reading is written for English. Used when present: PF2e Toolbelt, PF2e Visioner, PF2e Workbench, PF2e Bard Helper, PF2e Sustain Reminder and libWrapper.

**Working with the Encounter Builder's Runner:** whoever made a card owns what it causes. A card carrying `flags.angel-conditions-manager.handled` is skipped, and before putting an effect on, the module checks the creature for the same effect from the same caster, so nothing is applied twice.

Install with the manifest URL: `https://raw.githubusercontent.com/bcw3075/angel-conditions-manager/main/module.json`

How the code works: `docs/DEVELOPING.md`; each part's design and checks: `docs/features/`.
