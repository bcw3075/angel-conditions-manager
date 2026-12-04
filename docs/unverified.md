# Unverified items (one running list)

What a release did not prove, until it is checked live or dropped. Change records add to it with
`guide unverified add "<text>"`; close an item by editing its status in place:
`verified <date> in <version>: <text>. Seen: <what was seen>` or `dropped <date>: <text>. Why: <reason>`.
The gate counts the open ones; above the limit in `.modtools.json` a release must close some.

- (u-1) [0.1.0] open: Line of effect for an emanation is tested only when the GM's page has the cast's scene drawn
- (u-2) [0.1.0] open: Hex and gridless scenes: an emanation's reach uses square-grid counting
- (u-3) [0.2.0] open: Confused's recovery check after an Elemental Blast or other action-type attack: the damage-taken card's options must carry attack or action:strike
- (u-4) [0.3.0] open: Battle Medicine rolled from the feat card's Treat Wounds link outside an encounter more than 2 minutes after the feat's card counts as Treat Wounds
- (u-5) [0.4.0] open: The new-save rule is read from the whole source text: Paralyze's turn-end save is offered after a failure too, though only its critical failure allows it
- (u-6) [0.6.1] open: A hero point's reroll of Treat Wounds, Treat Poison or Treat Disease (0.6.1): only Demoralize's reroll was seen live; the others share the path
- (u-7) [0.7.0] verified 2026-11-30 in 0.7.0: whether a scripted game.settings.set of PF2e Workbench's requiresReload settings asks each page for a reload: no reload question on Angel's or Test Player's page; Workbench's handlers read the setting live
- (u-8) [0.8.0] open: A creature's own critical failure on a basic save, when Toolbelt's Target Helper applies the damage: whether check:outcome:critical-failure reaches the damage-taken card's options (dying 2 by the rules); not tested in 0.8.0
- (u-9) [0.10.0] open: A critically failed Feint's off-guard on the feinter, seen on a real melee Strike by the target (0.10.0: the rule element was put on, but Test Hero has no Strike to roll)
- (u-10) [0.12.0] open: A damage ability's Undo after PF2e merged its persistent damage with an earlier one of the same type, and a dying state left by splash damage a hero point reroll took back (0.12.0: edge cases, not tested)
