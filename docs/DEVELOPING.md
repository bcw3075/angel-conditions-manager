# Developing the Conditions Manager

## Layout
- `module.json`: the manifest; `download` is the zip committed at `dist/angel-conditions-manager.zip`, built only by `gate`.
- `scripts/main.mjs`: settings, hooks and the API (Foundry glue). The API has two parts (code review CMS-5, 0.13.6): the top-level entries other modules and macros may rely on (the `STABLE` list beside it; the Encounter Builder uses `HANDLED`, `stunReductionOf`, `dcsOf`, `handOvers`, `retch`, `holdersOf` and `grip`), kept stable, and `api.test` with every entry, test helpers included, which may change in any release.
- `scripts/clock.mjs`: the server's time as this page knows it (code review CM-13): compare a document's `_stats.createdTime` with `serverNow()` or `ageOf(doc)`, never with `Date.now()`.
- `scripts/<feature>.mjs` is a feature's Foundry side and `scripts/<feature>logic.mjs` its pure logic (no Foundry globals, run by the unit tests in plain Node); the feature index below names every file and its feature doc.
- Shared: `scripts/effect.mjs` (the module id, putting an effect on, the name rule `nameHidden` and the escape `escHTML`), `scripts/sources.mjs` (where each condition came from, lowering and holds), `scripts/guardlogic.mjs` (which card data a player's page may write).
- `tools/test/unit.mjs`: the unit tests (`node tools/test/unit.mjs`); `tools/test/fakes.mjs` runs the one Undo (`undoOnce`) and the clock against a thin fake of Foundry (code review CM-16). `.github/workflows/tests.yml` runs them on every push.
- `tools/test/features.mjs` (0.14.3): whole features run in `tools/test/world.mjs`, a stand-in Foundry world with actors, effects, turns, a clock and chat; the unit tests run it too. `node tools/test/features.mjs <copy of the repo>` runs the same checks against another version, to see a check fail without its fix. Write the expected answer from the rules, not from the code; a stand-in proves the logic, not PF2e, so a new kind of document or hook still needs a look in PF2 Test.
- `tools/test/sweep-a.mjs` to `sweep-e.mjs` (0.14.4): the bug sweep's checks in the same stand-in world, on PF2e's own texts: a saves and spell damage, b afflictions and grips and basic actions, c buffs, spell ending and counteract, d turns, dying and timers, e what a blow sets off. Same way to run them against another version. New checks for those features go in the file that holds them.
- `tools/setup/`: page checks run through the bridge's `run_script`.

## Rules for every change
- All automatic work runs on the active GM's page only (`game.users.activeGM`).
- Hook handlers have block bodies and return nothing. One exception, on purpose: `lowering.mjs`'s `preCreateItem` handler returns `false` to stop a condition being created (its feature doc says when).
- Every document the module creates carries `flags.angel-conditions-manager` so the module can find and undo only its own; the cards it makes also carry `handled`, so no other feature acts on them (except the whispered requests a player's button sends to the active GM, and a player's counteract roll, which carry their own key).
- Card data that drives an Undo or a GM's action is written only by a GM's page; a player's page writes only the keys in `guardlogic.mjs`'s `PLAYER_KEYS` (main.mjs takes anything else off). A new key a player's page must write goes on that list.
- Queued jobs: `later(job, label)` returns the job's own result (code review CM-3); the GM checks in the API are a convenience, not a security boundary: Foundry's own permissions are.
- Nothing on a player's page can be kept from them (code review CMS-2, checked live 2026-12-12 in Foundry 14.371): every chat card, whispered and blind ones included with their rolls and flags, every actor, token, journal, scene and setting reaches every page. Hidden rows on a card are hidden only from view; don't call data in flags secret.
- Whoever made a card owns what it causes: a card with `flags.angel-conditions-manager.handled` is never acted on.

## Testing and releasing
Since 0.13.6 a GitHub Action runs the unit tests (and doccheck) on every push to any branch and emails Rhea when they fail: run `node tools/test/unit.mjs` and doccheck before any push, work branches included. The build protocol of `bcw3075/foundry-mod-tools`: `guide start`, guide --diff, `gate`, push to `main` (the pre-push hook checks the stamp), install, live checks, `gate` again.

## Features
<!-- feature-index:start -->
| Feature | Doc | Owns | Checks |
|---|---|---|---|
| ability-conditions | `docs/features/ability-conditions.md` | scripts/abilityconds.mjs, scripts/abilitycondlogic.mjs | 8 |
| afflictions | `docs/features/afflictions.md` | scripts/afflict.mjs, scripts/afflictlogic.mjs | 21 |
| after-effects | `docs/features/after-effects.md` | scripts/after.mjs, scripts/afterlogic.mjs | 19 |
| attack-riders | `docs/features/attack-riders.md` | scripts/attackriders.mjs, scripts/attacklogic.mjs | 7 |
| aura-saves | `docs/features/aura-saves.md` | scripts/aurasaves.mjs, scripts/auralogic.mjs | 36 |
| buffs | `docs/features/buffs.md` | scripts/buffs.mjs, scripts/logic.mjs, scripts/bardgaps.mjs, scripts/bardgaplogic.mjs | 29 |
| champion | `docs/features/champion.md` | scripts/champion.mjs, scripts/championlogic.mjs | 5 |
| counteract | `docs/features/counteract.md` | scripts/counteract.mjs, scripts/counteractlogic.mjs | 14 |
| damage-abilities | `docs/features/damage-abilities.md` | scripts/triggers.mjs, scripts/triggerlogic.mjs, tools/test/fixtures/damage-triggers.json | 14 |
| dcs | `docs/features/dcs.md` | scripts/dcs.mjs, scripts/dclogic.mjs | 23 |
| dying | `docs/features/dying.md` | scripts/dying.mjs, scripts/dyinglogic.mjs | 33 |
| effects | `docs/features/effects.md` | scripts/effect.mjs | 15 |
| flat-checks | `docs/features/flat-checks.md` | scripts/flat.mjs, scripts/flatlogic.mjs | 15 |
| helps | `docs/features/helps.md` | scripts/helps.mjs, scripts/helplogic.mjs | 7 |
| hit-boons | `docs/features/hit-boons.md` | scripts/hitboons.mjs, scripts/hitboonlogic.mjs | 7 |
| house-rules | `docs/features/house-rules.md` | scripts/houserules.mjs, scripts/houseruleslogic.mjs, tools/test/houserules.mjs | 5 |
| look | `docs/features/look.md` | scripts/ui.mjs, scripts/uilogic.mjs | 8 |
| lowering | `docs/features/lowering.md` | scripts/lowering.mjs, scripts/lowerlogic.mjs | 15 |
| maneuvers | `docs/features/maneuvers.md` | scripts/maneuvers.mjs, scripts/maneuverlogic.mjs | 24 |
| mirror-image | `docs/features/mirror-image.md` | scripts/mirror.mjs, scripts/mirrorlogic.mjs | 9 |
| module | `docs/features/module.md` | scripts/main.mjs, scripts/clock.mjs, scripts/guardlogic.mjs, scripts/guard.mjs, scripts/shared.mjs, scripts/commonlogic.mjs, scripts/outside.mjs, scripts/outsidelogic.mjs, module.json, tools/test/unit.mjs, tools/test/fakes.mjs, tools/test/features.mjs, tools/test/world.mjs, tools/test/sweep-a.mjs, tools/test/sweep-b.mjs, tools/test/sweep-c.mjs, tools/test/sweep-d.mjs, tools/test/sweep-e.mjs, .github/workflows/tests.yml, tools/setup/calendar-off.js | 14 |
| one-strike | `docs/features/one-strike.md` | scripts/onestrike.mjs, scripts/onestrikelogic.mjs | 8 |
| protector-tree | `docs/features/protector-tree.md` | scripts/protecttree.mjs, scripts/protecttreelogic.mjs | 12 |
| restoration | `docs/features/restoration.md` | scripts/relief.mjs, scripts/relieflogic.mjs | 8 |
| self-effects | `docs/features/self-effects.md` | scripts/selfeffects.mjs, scripts/selfeffectlogic.mjs | 9 |
| smite | `docs/features/smite.md` | scripts/smite.mjs, scripts/smitelogic.mjs | 9 |
| sources | `docs/features/sources.md` | scripts/sources.mjs, scripts/sourcelogic.mjs | 13 |
| spell-damage | `docs/features/spell-damage.md` | scripts/spelldamage.mjs, scripts/spelldamagelogic.mjs, scripts/critdice.mjs | 35 |
| spell-ending | `docs/features/spell-ending.md` | scripts/spellend.mjs, scripts/spellendlogic.mjs | 15 |
| spell-saves | `docs/features/spell-saves.md` | scripts/spellsaves.mjs, scripts/spellsavelogic.mjs | 56 |
| strike-riders | `docs/features/strike-riders.md` | scripts/riders.mjs, scripts/riderlogic.mjs | 21 |
| temp-immunity | `docs/features/temp-immunity.md` | scripts/immunity.mjs, scripts/immunitylogic.mjs | 4 |
| timers | `docs/features/timers.md` | scripts/timers.mjs, scripts/timerlogic.mjs | 25 |
| turns | `docs/features/turns.md` | scripts/turns.mjs, scripts/turnlogic.mjs, scripts/takeover.mjs | 21 |
<!-- feature-index:end -->
