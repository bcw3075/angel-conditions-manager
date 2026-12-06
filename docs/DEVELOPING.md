# Developing the Conditions Manager

## Layout
- `module.json`: the manifest; `download` is the zip committed at `dist/angel-conditions-manager.zip`, built only by `gate`.
- `scripts/main.mjs`: settings, hooks and the API (Foundry glue).
- `scripts/logic.mjs`, `scripts/flatlogic.mjs`, `scripts/afterlogic.mjs`, `scripts/dclogic.mjs`, `scripts/timerlogic.mjs`, `scripts/afflictlogic.mjs`: pure logic with no Foundry globals (reading a spell, who an emanation catches, the flat checks, the after-effects, the remembered DCs, the timers' words and the timed effect's data, afflictions read from their text and their stage rules), run by the unit tests in plain Node.
- `scripts/buffs.mjs`, `scripts/flat.mjs`, `scripts/after.mjs`, `scripts/dcs.mjs`, `scripts/timers.mjs`, `scripts/afflict.mjs`, `scripts/effect.mjs`: the Foundry side of buffs, flat checks, after-effects, remembered DCs and save buttons, the Timers list and the timed-condition tool, afflictions and their stage saves, and putting an effect on.
- `tools/test/unit.mjs`: the unit tests (`node tools/test/unit.mjs`).
- `tools/setup/`: page checks run through the bridge's `run_script`.

## Rules for every change
- All automatic work runs on the active GM's page only (`game.users.activeGM`).
- Hook handlers have block bodies and return nothing.
- Every document the module creates carries `flags.angel-conditions-manager` so the module can find and undo only its own.
- Whoever made a card owns what it causes: a card with `flags.angel-conditions-manager.handled` is never acted on.

## Testing and releasing
The build protocol of `bcw3075/foundry-mod-tools`: `guide start`, guide --diff, `gate`, push to `main` (the pre-push hook checks the stamp), install, live checks, `gate` again.

## Features
<!-- feature-index:start -->
| Feature | Doc | Owns | Checks |
|---|---|---|---|
| afflictions | `docs/features/afflictions.md` | scripts/afflict.mjs, scripts/afflictlogic.mjs | 11 |
| after-effects | `docs/features/after-effects.md` | scripts/after.mjs, scripts/afterlogic.mjs | 11 |
| buffs | `docs/features/buffs.md` | scripts/buffs.mjs, scripts/logic.mjs, scripts/bardgaps.mjs, scripts/bardgaplogic.mjs | 18 |
| counteract | `docs/features/counteract.md` | scripts/counteract.mjs, scripts/counteractlogic.mjs | 9 |
| damage-abilities | `docs/features/damage-abilities.md` | scripts/triggers.mjs, scripts/triggerlogic.mjs, tools/test/fixtures/damage-triggers.json | 9 |
| dcs | `docs/features/dcs.md` | scripts/dcs.mjs, scripts/dclogic.mjs | 12 |
| dying | `docs/features/dying.md` | scripts/dying.mjs, scripts/dyinglogic.mjs | 15 |
| effects | `docs/features/effects.md` | scripts/effect.mjs | 9 |
| flat-checks | `docs/features/flat-checks.md` | scripts/flat.mjs, scripts/flatlogic.mjs | 12 |
| helps | `docs/features/helps.md` | scripts/helps.mjs, scripts/helplogic.mjs | 6 |
| lowering | `docs/features/lowering.md` | scripts/lowering.mjs, scripts/lowerlogic.mjs | 7 |
| maneuvers | `docs/features/maneuvers.md` | scripts/maneuvers.mjs, scripts/maneuverlogic.mjs | 10 |
| module | `docs/features/module.md` | scripts/main.mjs, module.json, tools/test/unit.mjs, tools/setup/calendar-off.js | 5 |
| one-strike | `docs/features/one-strike.md` | scripts/onestrike.mjs, scripts/onestrikelogic.mjs | 4 |
| restoration | `docs/features/restoration.md` | scripts/relief.mjs, scripts/relieflogic.mjs | 8 |
| smite | `docs/features/smite.md` | scripts/smite.mjs, scripts/smitelogic.mjs | 5 |
| sources | `docs/features/sources.md` | scripts/sources.mjs, scripts/sourcelogic.mjs | 6 |
| spell-ending | `docs/features/spell-ending.md` | scripts/spellend.mjs, scripts/spellendlogic.mjs | 6 |
| spell-saves | `docs/features/spell-saves.md` | scripts/spellsaves.mjs, scripts/spellsavelogic.mjs | 8 |
| timers | `docs/features/timers.md` | scripts/timers.mjs, scripts/timerlogic.mjs | 10 |
| turns | `docs/features/turns.md` | scripts/turns.mjs, scripts/turnlogic.mjs, scripts/takeover.mjs | 10 |
<!-- feature-index:end -->
