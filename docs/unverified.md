# Unverified items (one running list)

What a release did not prove, until it is checked live or dropped. Change records add to it with
`guide unverified add "<text>"`; close an item by editing its status in place:
`verified <date> in <version>: <text>. Seen: <what was seen>` or `dropped <date>: <text>. Why: <reason>`.
The gate counts the open ones; above the limit in `.modtools.json` a release must close some.

- (u-1) [0.1.0] dropped 2026-12-05: Line of effect for an emanation is tested only when the GM's page has the cast's scene drawn. Why: it is a known limit of the design, not an unproven behaviour, and buffs.md's Open items already carries it word for word ("Line of effect is checked only when the GM's page has the cast's scene drawn"); one home is enough
- (u-2) [0.1.0] open: Hex and gridless scenes: an emanation's reach uses square-grid counting
- (u-3) [0.2.0] open: Confused's recovery check after an Elemental Blast or other action-type attack: the damage-taken card's options must carry attack or action:strike
- (u-4) [0.3.0] open: Battle Medicine rolled from the feat card's Treat Wounds link outside an encounter more than 2 minutes after the feat's card counts as Treat Wounds
- (u-5) [0.4.0] dropped 2026-12-05: The new-save rule is read from the whole source text: Paralyze's turn-end save is offered after a failure too, though only its critical failure allows it. Why: it is a known limit of the reading, not an unproven behaviour, and dcs.md's Open items carries it in the same words; one home is enough (as u-1)
- (u-6) [0.6.1] open: A hero point's reroll of Treat Wounds, Treat Poison or Treat Disease (0.6.1): only Demoralize's reroll was seen live; the others share the path
- (u-7) [0.7.0] verified 2026-11-30 in 0.7.0: whether a scripted game.settings.set of PF2e Workbench's requiresReload settings asks each page for a reload: no reload question on Angel's or Test Player's page; Workbench's handlers read the setting live
- (u-8) [0.8.0] open: A creature's own critical failure on a basic save, when Toolbelt's Target Helper applies the damage: whether check:outcome:critical-failure reaches the damage-taken card's options (dying 2 by the rules); not tested in 0.8.0
- (u-9) [0.10.0] open: A critically failed Feint's off-guard on the feinter, seen on a real melee Strike by the target (0.10.0: the rule element was put on, but Test Hero has no Strike to roll)
- (u-10) [0.12.0] open: A damage ability's Undo after PF2e merged its persistent damage with an earlier one of the same type, and a dying state left by splash damage a hero point reroll took back (0.12.0: edge cases, not tested)
- (u-11) [0.12.1] verified 2026-12-05 in 0.12.1: PF2e's owned-items choice also walks an item's sub-items (iterateAllItems); the module counts only actor.items, so a weapon with an attached sub-weapon could be auto-picked where PF2e would ask (0.12.1). Seen: PF2e 8.7.2's iterateAllItems read on the live page (the actor's items, then each physical item's subitems, recursively); applyEffect now walks the same list, so the answers match PF2e's
- (u-12) [0.12.1] open: Bard Helper's gaps: a song sung from an ally's space (In Tune) is measured from the bard's own token, and a Fortissimo re-apply is refilled from the last card (see buffs); both untested live, and how often a table meets them is unknown
- (u-13) [0.12.1] verified 2026-12-05 in 0.12.1: Relief spells beyond Restoration (Stabilize with the dying feature's own card and Undo, the mists, Cleanse Affliction, Restorative Moment) were reviewed (seventh review) but not yet run live; rs-6 covers them. Seen: rs-6 in PF2 Test: Stabilize (the dying feature's card and Undo), Soothing Mist with two persistent damages and its Undo, Cleanse Affliction once per case, Restorative Moment, Veil of Confidence; Halcyon Mists not cast (same code as Soothing Mist)
- (u-14) [0.13.0] open: B5 on a condition made by an effect's GrantItem (PF2e creates it in the effect's own create call): whether preCreateItem fires for it on the creating page and the minimum of 1 holds (0.13.0)
- (u-15) [0.13.0] open: 0.12.0's damage abilities and 0.12.1's Restoration self spells on a linked creature: tokenOf answered no token for linked actors until 0.13.0's review fixed it; not re-run live for those features (0.13.0)
