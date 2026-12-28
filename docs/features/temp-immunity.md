---
feature: temp-immunity
files: [scripts/immunity.mjs, scripts/immunitylogic.mjs]
functions: []
dependsOn: [spell-saves]
since: 0.14.0
---
Temporary immunity: after a save against a source whose text says the creature becomes temporarily immune to it, a visible "Immune: <source> (<creature>)" effect for that time, and a later save against the same source puts nothing on.

## Decisions
- **Why** (the audit's C4, in the private repo's plan folder; built with the saves that aren't spells, 0.14.0, because without it Frightful Presence and Stench would give their conditions again every round): 98 spells, 188 feats, 124 items and 647 creature abilities in PF2e 8.7.2 say "temporarily immune".
- **Everyone sees it** (Rhea, cm-15, 2026-12-15, decision card, "Everyone sees them", recommended, over "GM only"): the effect is a plain, identified effect on the creature, shown on the token, as PF2e's own Demoralize immunity is; the card's line about it shows to players too. Foundry can't truly hide an effect from players anyway (`DEVELOPING.md`).
- **What it covers** (Angel's call, from the texts): only that source from that creature ("this monster's Frightful Presence": the same item, or the same name from the same creature), unless the text says "to all" or "any" ("immune to all stench auras"): then the same name from any creature.
- **Which degrees** (Angel's call): in a degree's paragraph, that degree; in the body, every degree ("Regardless of the result", "Once a creature attempts this save", a plain "the creature is temporarily immune"), success and critical success ("A creature that succeeds", "Creatures that succeed at their saves", "Once it succeeds"), failure and critical failure ("that fails", "on a failed save"). A sentence that names a critical failure or critical success only ("that critically fails is also blinded and then immune") is that degree's and the GM's; one naming both a success and a failure, or with an "if", "unless", "until", "while" or no duration, is the GM's too, on a GM-only line with its words. Weeks are counted as days (PF2e's effects have no weeks).
- **Not blocked** (the review): a hero point's reroll is never blocked by an immunity, and an immunity a card gave doesn't block a second save on that same card. A "temporarily immune" sentence in a degree is this feature's, never "the rest of the result" for the GM.
- **The Undo and a reroll**: the GM's Undo of the save's row takes the immunity off with the rest; a hero point's reroll takes the first result's immunity off before the new result puts its own on.
- **Spells too**: the same reader runs on a spell's save (the same 98 spells), since the save path is one.
- **Its time** (0.14.4) is the one said after "temporarily immune", never the condition's before it ("Slowed 1 for 1 round and is temporarily immune ... for 24 hours" is 24 hours).
- **"Those who critically succeed are temporarily immune for 1 minute"** (0.14.7, Terrifying Croak): a body sentence that says only that is read for the critical success; before, it was a GM's line. One said after a semicolon with a "who" of its own is read alone.
- **Immune to one of a power's traits, immune to all of it** (0.14.11): the reader that tells it lives here and serves healing and damage alike.

## How it works
`spellsaves.mjs`'s `onSpellSave`, after a reroll's take-back: `immuneNow(actor, item)` looks for a running effect on the creature whose flag `tempImmune` (`{ name, uuid, by, all }`) `covers` the source; if one does, the row is `{ state: "immune", why: "temporary" }` and nothing else goes on (no conditions, no damage). Otherwise, after the conditions, `immunityOf(item, html, degree)` (`readImmunity`, `immunityFor`) gives the degree's immunity and `putImmunity` makes the effect (its duration in rounds, minutes, hours or days, expiring at a turn start; the source creature's name left out when players can't see it) and answers a row `{ state: "immunity", effect }`, which `undoRows` deletes. World setting `tempImmunity` (on by default).

## Checks
- (ti-1) {live} {player} A GM-played monster's Frightful Presence: Test Player rolls the Will save from its card and fails: Frightened 2 goes on Test Hero, and "Immune: Frightful Presence (<monster>)" for 1 minute, both on the card's line, visible to Test Player; a second save from the same card puts nothing on and the line says still immune; another creature's Frightful Presence is not covered.
- (ti-2) {live} The GM's Undo takes the immunity effect off with the condition; with the setting off no immunity is put on.
- (ti-3) {unit} `readImmunity` on the compendium's own wordings (degrees, durations, "all", the GM cases), `covers`, the names and the card's words.
- (ti-4) {unit} 0.14.4: the immunity's own time (`tools/test/sweep-a.mjs`).

## Traps
- PF2e ends a timed effect by the world clock only outside an encounter (foundry-mod-tools traps): inside one the effect can stay a moment after it ran out, so `immuneNow` also reads the effect's own `expired`.

## Open items
- An immunity sentence in an item's activation text or a hazard's routine is read only from the item's description.
