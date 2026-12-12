# Angel's Conditions Manager: code review notes (2026-12-11)

Rhea asked for an in-depth code review of every current project: "look for bugs, poorly written code, ways to improve each project and any other way you see to improve that project. Make these notes that the projects can see and act on." This file is that review for this module.

**How to use this file.** It is a working list, not history. Each finding has an id (CM-1 on) and a **Status** line. Nothing here has been fixed: the review changed no code and no other file. A thread that fixes a finding changes that finding's Status line in place (for example "fixed in 0.14.1") and leaves the rest alone. A finding marked **unverified** was read in the code but not proved by a run: check it before acting on it. Line numbers are those of the state reviewed and will drift.

**State reviewed:** `main` at `ec04ba9`, version 0.13.3. Read in a cloud sandbox from the repo alone. No Foundry server and no world was touched, so nothing here was seen live.

**Security and privacy notes are not in this file.** This repo is public, so those notes are kept privately, in the plan repo's `docs/` (its docs index names the file).

**Overall.** The module is in good shape for its size: the split into plain logic files with unit tests, the active GM rule, the "handled" flag, the per-feature docs and the many trap notes in comments all hold up, and no finding here is a proven bug in an English game. The findings are mostly about one rule done five slightly different ways in five files, and about how the module will take a PF2e update.

## The short list

| Id | Severity | What |
|---|---|---|
| CM-1 | Medium | Three features skip the "do players see names" rule check, so a stunned card, spell save rows and timed effect names treat every NPC's name as hidden when that rule is off |
| CM-2 | Medium | Undo and "ask the GM" take three different routes across features, and Undo marks itself done before the restore in some and after it in others |
| CM-3 | Medium | The shared queue swallows every error, so a failed job leaves its button disabled and the log names no feature; one stuck job would stall every feature |
| CM-4 | Medium | Eleven PF2e compendium ids and three more ids and slugs are hard-coded with no check at startup; a renamed one fails silently |
| CM-5 | Medium | `damageWords` matches every card when a language line has only short fixed parts (proved); the description parsing is English only and no doc says so |
| CM-6 | Medium | Three places lean on PF2e internals that can change without notice (**unverified** live) |
| CM-7 | Medium | README and parts of DEVELOPING.md are well behind the code; two rules in DEVELOPING.md have unlisted exceptions |
| CM-8 | Low | The same small helpers are copied into many files, in two behaviours |
| CM-9 | Low | Lines of 300 to 900 characters make the code hard to diff and review |
| CM-10 | Low | Sweeps use four different "which actors" sets |
| CM-11 | Low | Every chat message starts work in 13 hooks on the GM's page; one cache re-reads on every clock tick |
| CM-12 | Low | Small dead and duplicate code |
| CM-13 | Low | Time windows compare the page's clock with the server's (**unverified**) |
| CM-14 | Low | `fromUuidSync` is called without `{ strict: false }` in about 20 places (**unverified**) |
| CM-15 | Low | Smaller correctness notes |
| CM-16 | Low | Tests cover only the plain logic; no CI; manifest notes |
| CM-17 | Note | Six open items in `docs/unverified.md` |

## Findings

### CM-1 (Medium): three features skip the name rule check

- **Status:** fixed in 0.13.4 (one `nameHidden` in `effect.mjs`, used in all nine places and in `bardgaps.mjs`; the copies deleted; a line in the turns, spell saves, timers and buffs docs). Checked live in PF2 Test (record `docs/changes/0.13.4.md`).
- **Where:** `scripts/turns.mjs:84`, `scripts/spellsaves.mjs:53`, `scripts/timers.mjs:33`; compare `scripts/dying.mjs:133-134` and `:195-197`, `scripts/maneuvers.mjs:18-19`, `scripts/smite.mjs:31-32`, `scripts/counteract.mjs:23` and `:180`, `scripts/triggers.mjs:21-23`. `scripts/bardgaps.mjs:93` uses a third test of its own (`SHOWN.includes(t.displayName)`).
- **What is wrong:** the repo's own trap notes (the comment at `dying.mjs:195-197`, and `triggers.mjs:21-23`, "found live in 0.12.0's test build") say that PF2e's `playersCanSeeName` is false for every NPC token unless PF2e's "tokens determine NPC name visibility" rule is on, so the rule setting must be read first. Five files do that through a `nameRule` helper. Three do not: the stunned card treats the name as hidden (`token?.playersCanSeeName === false`) and so whispers the card to the GMs for every NPC, the spell save rows are marked hidden for players, and a timed effect drops its origin's name.
- **Checked:** read in the code and by a grep of every use of `playersCanSeeName`. PF2e's own source was not read; this rests on the repo's own trap notes. The feature docs for turns, spell saves and timers say nothing about names. Not seen live.
- **Why it matters:** with the rule off (believed to be PF2e's default; not checked), players lose facts they can already see on the token, and the behaviour differs from the dying, maneuver and smite cards beside it.
- **Suggested fix:** one helper in `scripts/effect.mjs`, for example `nameHiddenFromPlayers(token)`, holding the rule check once; use it in all nine places and delete the five `nameRule` copies. Decide for `bardgaps.mjs` whether its `displayName` test is wanted or should be the same helper. Add a line to each feature doc.

### CM-2 (Medium): Undo and "ask the GM" are done three ways

- **Status:** fixed in 0.13.5 (one request route: `askActiveGM` with flag `ask`, answered by the active GM only after its own delete; one Undo: `undoOnce` and `askUndo` in `shared.mjs`, every card's Undo through it; old 0.13.4 requests hidden and deleted at load). Checked live in PF2 Test: an Undo from a second GM page and a double click done once (record `docs/changes/0.13.5.md`).
- **Where:**
  - Routed to the active GM's page: `dying.mjs:490`, `:503-511`, `:535-538`; `maneuvers.mjs:400-417`; `counteract.mjs:429`; `spellend.mjs:233`; `triggers.mjs:282-285`, `:312`.
  - Queued on whichever GM page clicked: `lowering.mjs:368`, `helps.mjs:219` and `:242`, `relief.mjs:180`, `smite.mjs:154`.
  - Run at once on the clicking GM's page, outside the queue: `turns.mjs:117`, `spellsaves.mjs:161`, `onestrike.mjs:88`, `bardgaps.mjs:183`, `afflict.mjs:472`, `dcs.mjs:407` (`after.mjs` and `buffs.mjs` Undo were not traced to their click handlers: check them too).
  - Asking the active GM is itself done three ways: a flag written on the card (`dying.mjs:503-511`, `triggers.mjs:282-285`), a hidden whispered message the active GM deletes (lowering, counteract, helps, spell ends, relief), and no ask at all.
  - Order of the "undone" mark: before the restore in `after.mjs:219`, `turns.mjs:99` ("first, so a second GM's click finds it done"), `helps.mjs:177`, `triggers.mjs:270` and most others; after the restore in `lowering.mjs:230` ("so a failed one can be tried again") and `counteract.mjs:357`, each guarded by an `undoing` set that lives on one page only.
- **What is wrong:** each route is fine alone, and each order has a good reason written beside it, but they answer the same question differently. With two GM pages open (the GM and a second GM user, such as a bridge or runner page), an Undo that runs outside the queue or on the page that is not the active GM's can run beside an automatic job the active GM's page has queued for the same creature. Where the mark comes first, a restore that fails loses the Undo; where it comes last, two GM pages can both restore.
- **Checked:** every Undo function and its click handler read; the mark order printed for 14 Undo functions. No clash was produced by a run.
- **Why it matters:** this is the most likely source of a once-a-month "the condition came back twice" report, and each new feature has to pick a route again.
- **Suggested fix:** one `askActiveGM(card, what)` helper and one `undoOnce(message, key, restore)` wrapper in a shared file. The wrapper sends the click to the active GM's page, runs inside the queue, marks "undoing" on the card first, restores, then marks "undone" (and clears "undoing" if the restore throws). Move the features to it one release at a time.

### CM-3 (Medium): the shared queue swallows errors

- **Status:** fixed in 0.13.4 (`later` hands back the job's own result; the log names where the job was queued from; a 30-second warning). Checked live in PF2 Test (record `docs/changes/0.13.4.md`).
- **Where:** `scripts/main.mjs:31-32`: `const later = job => { queue = queue.then(job).catch(e => console.error(\`${ID} |\`, e)); return queue; };`
- **What is wrong:** `later` returns the queue after its own `catch`, so the promise a caller gets never rejects. The buttons that do `Promise.resolve(fn()).catch(() => { b.disabled = false; })` around a queued job (for example `lowering.mjs:346`, `counteract.mjs:412`, `helps.mjs:202`, `spellend.mjs:222`, and `smite.mjs:154`) can never see the failure: after a failed job the button stays disabled until the card is drawn again. The log line names the module but not the feature or the job. There is one queue for every feature and no time limit, so one await that never settles would stop every automatic feature until a reload.
- **Checked:** read; a grep found no `await later(` anywhere, and every queued automatic roll passes `skipDialog` (`afflict.mjs:249`, `:413`, `dcs.mjs:134`, `triggers.mjs:221`, `counteract.mjs:223`), so no deadlock and no dialog that blocks the queue was found. A stuck queue was not produced.
- **Why it matters:** a failure is quiet for the GM (a dead button, nothing on screen) and slow to trace from a log with no feature name.
- **Suggested fix:** keep the queue alive but hand the caller the job's own result: `const run = queue.then(job); queue = run.catch(e => console.error(...)); return run;` and add a `.catch` where callers ignore the result. Pass a short label (`later("lowering:pick", job)`) into the log line. Optional: a watchdog that warns the GM once when a job has run for more than, say, 30 seconds.

### CM-4 (Medium): hard-coded PF2e ids with no startup check

- **Status:** fixed in 0.13.5 (`outsidelogic.mjs` lists the 17 outside names, `outsideCheck()` reports any missing at load to the GM; unit-tested, and all 17 found live in PF2 Test).
- **Where:** `scripts/afterlogic.mjs:5-11` (`FX`, seven compendium uuids), `scripts/maneuvers.mjs:13` (`DISARM`, and the ChoiceSet shape it expects near `:183`), `scripts/smitelogic.mjs:6` and `:35-36`, `scripts/spellendlogic.mjs:7-8` (`SUSTAIN_ID`, `DISMISS_ID`), `scripts/onestrikelogic.mjs:6` (a slug). `scripts/after.mjs:116-117` returns quietly when the Shield effect is not found.
- **What is wrong:** when PF2e renames or replaces one of these items, the feature that uses it stops with no message. Nothing checks them when the world loads.
- **Checked:** read and a grep for `Compendium.pf2e` (11 ids in three files). Whether each id resolves in the current PF2e release was not checked (no Foundry was touched).
- **Why it matters:** this is the first thing that will break on a PF2e update, and today it breaks in silence.
- **Suggested fix:** one exported list of every outside id with the feature that needs it; on `ready`, on the active GM's page, resolve each and warn once in the console (and once to the GM) for any that is missing. The same list can feed a page check in `.modtools.json` (`setupChecks` is empty today) so a release's live round sees it.

### CM-5 (Medium): `damageWords` matches everything when a line has only short parts

- **Status:** fixed in 0.13.4 (a line with no parts matches nothing; both cases in the unit tests; the README says PF2e in English).
- **Where:** `scripts/dyinglogic.mjs:43-52`; used at `scripts/dying.mjs:415-416` and `scripts/triggers.mjs:110-111`; the same language lines are read at `scripts/after.mjs:118-119`.
- **What is wrong:** `has = l => fragments(l).every(f => t.includes(f))`, and `fragments` drops every fixed part shorter than 4 characters. A language line whose fixed parts are all short gives an empty list, and `[].every(...)` is true, so the line "matches" any card. The lines come from the active language (`game.i18n.translations.PF2E.Actor.ApplyDamage`), which is right for English, but a translation written with short words or with characters that carry a whole word (Chinese, Japanese, Korean) can give exactly such lines. "instant" is tested first, and an "instant" answer marks the blow as PF2e's instant death (`dying.mjs:424`); a "none" answer makes the damage ability code treat a real hit as no damage.
- **Checked:** proved in plain Node against the file: `damageWords("Goblin takes 5 damage.", { instant: ["{a} {b}"], none: [] })` returns `"instant"`, and `{ none: ["{name}: 0"] }` returns `"none"`; a normal English line returns `"hit"`. Not seen with a real translation.
- **Why it matters:** it cannot happen in an English game, but the module is public, and in a world using such a translation a blow to 0 HP could be treated as instant death.
- **Suggested fix:** `const parts = fragments(l); return parts.length > 0 && parts.every(...)`. Add the two cases above to `tools/test/unit.mjs`. Separately: most of the description reading (spell saves, sources, lowering, counteract, helps, damage abilities, DCs, afflictions) matches English words, so add one line to the README saying the module needs the PF2e system in English.

### CM-6 (Medium, unverified live): three reliances on PF2e internals

- **Status:** fixed in 0.13.5 (the damage roll class and the damage-card match are one shared helper each, and both are in the startup check; a missing class warns once and the feature steps aside).
- **Where and what:**
  1. `scripts/dying.mjs:521`: `if ("finePowder" in options) return;` is how the `updateActor` hook tells PF2e's own `applyDamage` from any other HP edit. It is an internal update option. If PF2e renames it, both the HP path and the damage card path run for one blow.
  2. `CONFIG.Dice.rolls.find(r => r.name === "DamageRoll")` in four files (`afflict.mjs:86`, `maneuvers.mjs:159`, `helps.mjs:88`, `triggers.mjs:26`). `triggers.mjs:238` calls `DamageRollClass().fromData(...)` outside any `try`, so a missing class throws inside the queue (and CM-3 hides it).
  3. Finding PF2e's damage taken card by looking at the newest messages after applying damage (`afflict.mjs:91-93`, `triggers.mjs:242-248`). When two blows land together the wrong card can be picked.
- **Checked:** read only. None was made to fail.
- **Why it matters:** each is a place where a PF2e update changes behaviour without an error.
- **Suggested fix:** (1) keep the option test but add a second guard, such as a short-lived note of the damage card the module has already handled for that actor, and list `finePowder` in `docs/external-names.txt` with the CM-4 startup check; (2) one `damageRollClass()` helper in a shared file that warns once when it finds nothing; (3) where PF2e returns or flags the card, use that; otherwise match on the actor and the amount as well as the time.

### CM-7 (Medium): docs behind the code

- **Status:** fixed in 0.13.4 (README rewritten from the feature docs with each setting; DEVELOPING.md layout and both rule exceptions; the counteract comments and `PLAYER_ROLLS`; both help cards flagged and `handled`).
- **Where and what:**
  - `README.md` describes the features up to 0.8.0 and one 0.12.1 note. It says nothing about maneuvers, spell saves, damage abilities, relief, smite, holds and sources, lowering, counteract, first aid and helps, spell ends, PF2e Bard Helper, Sustain Reminder or libWrapper, and names none of the 20 settings the module registers.
  - `docs/DEVELOPING.md` "Layout" (lines 3-9) names six logic files and seven Foundry-side files. About 35 script files are not listed there (the feature index table further down is complete).
  - `scripts/counteract.mjs:4` and `:21` still call cm-10 "pending" and "until Rhea answers"; `docs/features/counteract.md:12` records her decision. The constant `PLAYER_ROLLS = true` (`counteract.mjs:22`) can go.
  - DEVELOPING.md rule "every document the module creates carries the module's flag": `scripts/helps.mjs:100` creates the assisted recovery roll card with no module flag, and the card at `helps.mjs:139` has no `handled`.
  - DEVELOPING.md rule "hook handlers return nothing": `scripts/lowering.mjs:96` returns `false` from `preCreateItem` on purpose (to stop the create). The rule should name that exception.
- **Checked:** greps of README and DEVELOPING.md for each feature and setting name; the lines read.
- **Why it matters:** the README is what a visitor to the public repo and a cold thread read first.
- **Suggested fix:** rewrite the README's feature list from `docs/features/` (one line each, with the setting that turns it off); replace the Layout list with "see the feature index" plus the shared files; fix the two comments; add the flag to both help cards; note the `preCreateItem` exception in the rule.

### CM-8 (Low): copied helpers

- **Status:** fixed in 0.13.5 (`shared.mjs`: the active-GM check, escaping, token lookup, uuid read, button, queue, request and Undo helpers; `commonlogic.mjs` for the shared constants and word helpers; the copies deleted).
- **Where:** `isActiveGM` is defined in 17 files. `esc` is defined in 7 with two behaviours: a regex version (`afflict.mjs:17`, `helps.mjs:21`, `lowering.mjs:20`, `triggers.mjs:25`, `timers.mjs:11`) and `foundry.utils.escapeHTML?.(s) ?? s` (`smite.mjs:17`, `spellend.mjs:15`, and inline at `dying.mjs:201`, `:377`, `dcs.mjs:119`, `turns.mjs:86`, `maneuvers.mjs:50`). Also copied: `nameRule` (5), `tokenOf` in several shapes, `button`, `MAGIC` (`lowering.mjs:24`, `counteract.mjs:20`), `REROLL_WITHIN`, `cap`, `num`, and the per-file `let later` with its `useXQueue(later)`. `VALUED` in `spellsavelogic.mjs` and in `sourcelogic.mjs` are different lists under one name.
- **Checked:** greps.
- **Why it matters:** a fix to one copy does not reach the others (CM-1 is this, grown up).
- **Suggested fix:** `scripts/shared.mjs` for the Foundry-side helpers (`isActiveGM`, `esc`, `tokenOf`, `button`, `nameHiddenFromPlayers`, `damageRollClass`, `later`) and one pure file for the constants. Do it as a release of its own with no behaviour change, checked by the unit tests and one live round.

### CM-9 (Low): very long lines

- **Status:** fixed in 0.13.6 (Prettier at 140 columns over `scripts/`, `.prettierrc.json`, alone in its own commit, listed in `.git-blame-ignore-revs`; the "review N" comments stay at the line ends: 24 lines with long text or comments are still over 300 characters).
- **Where:** most script files; many lines run 300 to 900 characters with a "review N" comment at the end.
- **Why it matters:** a one-word change shows as a whole-line diff, review tools cut the lines, and a reader has to scroll sideways to find the comment that explains the line.
- **Suggested fix:** a formatter pass (for example Prettier at 140 columns) in a release that changes nothing else, with the "review N" comments moved to the line above. After it, `git blame` needs `--ignore-rev` for that commit: list it in a `.git-blame-ignore-revs` file.

### CM-10 (Low): sweeps look at different sets of actors

- **Status:** fixed in 0.13.5 (`actorsAround()` in `shared.mjs`: world creatures, every scene's tokens and every fight's combatants; afflictions, counteract and spell ending use it; the basic actions keep their own set on purpose, said in maneuvers.md).
- **Where:** world actors plus the scene the GM is viewing (`afflict.mjs:282-287`, `maneuvers.mjs:246-251`; `docs/features/afflictions.md:33` says so); every scene (`counteract.mjs:381-386`); the combat plus the viewed or active scene (`counteract.mjs:387-392`, `spellend.mjs:22-29`); others in `timers.mjs:95`, `smite.mjs:44`, `after.mjs:181`.
- **What is wrong:** an unlinked token on a scene the GM is not viewing is swept by some features and missed by others.
- **Checked:** read. Not seen live.
- **Suggested fix:** one `actorsAround({ allScenes })` helper in the shared file, and one line in each feature doc saying which set it uses.

### CM-11 (Low): work on every chat message

- **Status:** fixed in 0.13.6 as far as measured: fascination's check is queued only for a card with a check, damage or save context, and the lowering rules cache is keyed on each item's `_stats.modifiedTime` and the running spells still going (capped at 500). Not done, on purpose: one `createChatMessage` dispatcher (each hook already stops at a cheap flag test; reordering 13 features' work for no measured gain). Checked live (lw-2, mv-7).
- **Where:** 13 `createChatMessage` hooks, 8 `createItem`, 6 `updateItem`, 8 `deleteItem`, 8 `pf2e.startTurn`, 7 `pf2e.endTurn`. Every chat message queues `fascinationCheck` (`maneuvers.mjs:426-430`) and the smite checks (`smite.mjs:118`), which walk combatants or scene tokens. `lowering.mjs:48-63` caches each actor's own rules under a stamp that includes `game.time.worldTime`, so every clock tick throws the cache away, it never drops old entries, and it does not notice an edited description. `lowering.mjs:246-258` runs that read for every token on the scene at each turn end.
- **Checked:** hook counts by grep; the cache read. No timing was measured.
- **Why it matters:** fine at one table today; it grows with each feature, and with a calendar module ticking the clock the cache does little.
- **Suggested fix:** one `createChatMessage` hook in `main.mjs` that works out the facts once (is it a cast, a damage card, a check, whose) and hands them to each feature; key the rules cache on the items' `_stats.modifiedTime` and not on world time.

### CM-12 (Low): small dead and duplicate code

- **Status:** fixed in 0.13.4 (each item removed; `ChatMessage.implementation.create` everywhere).
- **Where:** `lowering.mjs:13` imports `plainText` and never uses it. `lowering.mjs:389` queues `recordRunning` for a cast that `main.mjs:99` has already queued (the second is dropped by key at `sources.mjs:67`; the one in `main.mjs` does not check the holds setting). `counteractlogic.mjs:50` runs the same regex search twice. `helps.mjs:91` has `tokenOf(actor)?.document ?? tokenOf(actor)` though `tokenOf` already returns a document. `helps.mjs:165` tests `row.interact.undone`, which nothing sets. `dying.mjs:345-346` works out `combatantOf(actor)` twice with two different fallbacks. `ChatMessage.create` and `ChatMessage.implementation.create` are both used.
- **Checked:** read and greps.
- **Suggested fix:** remove each; pick `ChatMessage.implementation.create` everywhere.

### CM-13 (Low, unverified): page clock against server clock

- **Status:** fixed in 0.13.6 (`scripts/clock.mjs`: the server's time learned from the chat cards a page makes; every comparison of a server-stamped time uses `serverNow()`/`ageOf()`, Bard Helper's windows included). A computer whose clock is really off was not available to test (u-21).
- **Where:** `effect.mjs:47`, `:58`, `after.mjs:11`, `:80`, `sources.mjs:126`, `bardgaps.mjs:63`: `Date.now()` on the page compared with a document's `_stats.createdTime` or a stored time.
- **What is wrong:** a "made in the last 3 seconds" or "10 seconds" test can be wrong when the GM's computer clock and the server's differ by more than the window.
- **Checked:** read only.
- **Suggested fix:** compare against a time the same page recorded (a small map of ids the page saw created), or widen the test to use the message's own timestamp for both sides.

### CM-14 (Low, unverified): `fromUuidSync` without `{ strict: false }`

- **Status:** fixed in 0.13.5 (`docSync` reads every uuid with `strict: false` inside a try).
- **Where:** about 20 calls, among them `afflict.mjs:114`, `:363`, `:465`, `bardgaps.mjs:155`, `dcs.mjs:384`, `flat.mjs:191`, `dying.mjs:496`, `sources.mjs:107`, `:113`, `triggers.mjs:262`, `:307`, `smite.mjs:25`, `:127`, `spellend.mjs:25`, `:197`, `:200`, `turns.mjs:152`. Other calls in the same files pass `{ strict: false }`.
- **What is wrong:** in Foundry, `fromUuidSync` can throw for a uuid that points into a compendium that is not loaded. Whether any of these can ever receive such a uuid was not traced.
- **Suggested fix:** one `docSync(uuid)` helper in the shared file that always passes `{ strict: false }` and returns null on a throw.

### CM-15 (Low): smaller correctness notes

- **Status:** fixed in 0.13.6 (every bullet: `hasFeat` feats and actions only; confused put back whole by a Void; Restoration's Undo no second copy; the arrived-lower card after the write; `nowAt` commented; the `seen` set capped; the `raw` set safe since 0.13.5's one Undo on the active GM's page). Checked live (fc-7, lw-2, tn-2).
- `turns.mjs:37`: `hasFeat` falls back to any item with that slug, not only a feat.
- `flat.mjs:158`: confused is put back with `increaseCondition`, which loses its duration and source.
- `relief.mjs:126`: Undo recreates an ended item with `keepId` only when no item with that id is on the actor; when one still is, Undo adds a second copy under a new id where skipping it would be safer.
- `lowering.mjs:79-86`: the gain card is posted from the pre-create hook, before the write is known to succeed.
- `maneuvers.mjs:15` (`nowAt`) is module state that is only safe because the queue is serial: say so beside it.
- `dcs.mjs:303`: the `seen` set grows for the whole session.
- `lowering.mjs:67-69`: the `raw` set is per page, so an Undo on a page that is not the active GM's relies on the update option alone (ties to CM-2).
- `dying.mjs:347`: `foundry.utils.escapeHTML?.(...)` with no fallback would print "undefined" if that helper were ever absent (ties to CM-8).

### CM-16 (Low): tests and tooling

- **Status:** fixed in 0.13.6 (`tools/test/fakes.mjs`: the one Undo's order and the clock against a thin Foundry fake; `.github/workflows/tests.yml` on every push; `relationships.recommends`). Left on purpose: `download` stays on `main` (GitHub releases can't be made from Claude's sessions, and the bridge's install takes `main`), `setupChecks` and `functionOwned` empty (every file is owned whole).
- **What:**
  - `node tools/test/unit.mjs` passes (99 groups). It covers the plain logic files well. Nothing Foundry-side is tested: the hooks, the queue, the Undo functions and the card rendering are checked only by live rounds.
  - No CI (`.github/` is absent), so the tests run only when someone runs `gate`.
  - `.modtools.json`: `setupChecks` and `functionOwned` are empty.
  - `module.json`: `download` points at the zip on `main`, not at a tagged release, so an install always takes whatever `main` holds; and there is no `relationships.recommends` for the optional modules the code works with (libWrapper, PF2e Toolbelt, PF2e Workbench and the others).
- **Suggested fix:** a thin fake of the few Foundry calls the Undo functions use, enough to test "mark, restore, mark" and the two-click case from CM-2 in plain Node; a GitHub Action that runs the unit tests and `doccheck` on each push; tag each release and point `download` at the tag; list the optional modules under `recommends`.

### CM-17 (Note): open items in `docs/unverified.md`

- **Status:** closed in 0.13.6: the close-out pass closed u-18, u-19 and u-20; open items are listed in `docs/unverified.md`.

## Other ways to make it better

- **Beside the other modules.** The queue and the active GM rule are what keep this module safe beside a second GM page such as the Encounter Builder's runner. CM-2 is the one place that rule has gaps, so it is worth doing before the runner starts pressing this module's buttons. The Encounter Builder's side was not re-read for this review.
- **A compatibility page.** CM-4, CM-5 and CM-6 together suggest one small "what this module leans on" list (ids, language lines, update options, class names) with a check at `ready`. After each PF2e update that check is the first thing to look at.
- **Order of work.** CM-5's one-line fix and CM-7's comment fixes are safe to ship in the next patch. CM-1 and CM-3 are small and visible. CM-8 (the shared file) should come before CM-2 and CM-10, which build on it. CM-9 is best done alone.

## What was checked

- All 50 files under `scripts/` read in full at `ec04ba9`.
- `README.md`, `module.json`, `.modtools.json`, `docs/DEVELOPING.md`, `docs/unverified.md` read.
- `node tools/test/unit.mjs` run in Node 22 with no installs: 99 groups passed.
- `doccheck` run before this file was added: 21 features, 778 names, 0 problems.
- One proof run in plain Node for CM-5.
- Greps for each pattern named in the findings.

## What was not checked

- Nothing was run in Foundry. Every finding is from reading; none was seen live.
- PF2e's, Foundry's and the other modules' own source was not read. CM-1 rests on this repo's trap notes; CM-4 and CM-6 say what could break, not that it has.
- `tools/test/unit.mjs` (1,226 lines) was skimmed for what it covers, not read line by line; `tools/test/fixtures/damage-triggers.json` was not opened.
- The 21 feature docs and the change records were searched for the points above, not read line by line, so a doc line that no longer matches the code may remain beyond those in CM-7.
- `gate` and the release steps were not run. The committed zip in `dist/` was not compared with the scripts.
- Performance (CM-11) was not measured.
