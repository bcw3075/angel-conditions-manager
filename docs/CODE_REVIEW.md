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

## Review of 0.13.10 (2026-12-14, late evening Eastern)

Rhea asked for a review of the night's releases, and added: "Make sure Fable isn't just looking for code bugs but also that it does what it's intended to do correctly." This section reviews the change from 0.13.9 (`ecb5ba7`) to 0.13.10 (`8f31f50`): Smite reading the Encounter Runner's cards, hit boons (Rallying Charge, Revitalizing Finisher) and Battle Medicine rolled on the wrong sheet. Nothing was fixed. Same rules as above: a thread that fixes a finding changes its Status line in place.

| Id | Severity | What |
|---|---|---|
| CM-18 | Medium | Smite still isn't extended by a marked enemy's hostile act that has no attack roll and no save card: its damage cards are read as "nobody did this" |
| CM-19 | Low | A Rallying Charge or Revitalizing Finisher that is posted but never followed by its Strike stays armed for 5 minutes, so a later, unrelated Strike gives the boon |
| CM-20 | Low | Rallying Charge needs the Strike to damage an enemy; the code never looks at who was hit |
| CM-21 | Low | Both table fixes only work when a card was posted a certain way; whether Saturday's cards were posted that way was not recorded |
| CM-22 | Low | The wrong-sheet Battle Medicine rule can take a real Treat Wounds check for someone else's Battle Medicine |

### CM-18 (Medium): Smite misses hostile acts that have no attack roll or save card

- **Status:** fixed in 0.13.11 (`hostileAct` takes a damage-taken card's `origin.actor` as who did it; the own-turn guard stays for a card with no origin). Live check in the 0.13.11 record.
- **Where:** `hostileAct` in `scripts/maneuvers.mjs` (about lines 588 to 609); `smiteHostile` in `scripts/smite.mjs`.
- **What is wrong:** 0.13.10's goal was that a Runner-run enemy's hostile act keeps the champion's Smite going. It now does for a Strike (the case from the 2026-12-12 game). But `hostileAct` only names who acted for an attack roll, a hostile skill check, or a saving throw whose origin is the enemy. For a damage-taken card it answers `by: null` ("the card names no source"), and a spell's cast card is not read at all. `smiteHostile` stops when `by` is empty. So a marked enemy that hurts the champion's side with something that always hits (Force Barrage), or with area damage whose saves were not posted as save cards naming the enemy, takes a hostile action by the rules (AoN, Smite: https://2e.aonprd.com/Feats.aspx?ID=5901) and Smite still ends at its turn end.
- **Why it matters:** the same complaint as Saturday ("Smite ended while the boss was still attacking"), for a caster boss.
- **Suggested fix:** PF2e's damage-taken card does carry who dealt it (`flags.pf2e.origin.actor`; `handleHitBoon` in `scripts/hitboons.mjs` already reads it). Let `hostileAct` use it as `by` when it is there, and keep the "own turn" guard for cards with no origin. Check live with a Runner-run enemy casting Force Barrage and an area spell at the champion's ally.
- **Checked:** the three branches of `hostileAct` read; `hostileToSmiter` needs `act.by`. Whether the Runner's area spells post save cards with the enemy as origin was not checked, so the area case may already work; the always-hits case cannot.

### CM-19 (Low): a boon that never got its Strike stays armed

- **Status:** fixed in 0.13.11 (`hitBoonTurnEnd`: a boon still waiting for its Strike, or whose Strike missed, is cleared at its user's turn end).
- **Where:** `handleHitBoon` and `boonInTime` in `scripts/hitboons.mjs` and `scripts/hitboonlogic.mjs` (`BOON_WINDOW`).
- **What is wrong:** the feat's card writes a wait on the user, and only two things clear it: the user's next Strike, or 5 minutes of real time. Nothing clears it when the user's turn ends. If the marshal posts Rallying Charge, Strides and can't reach anyone (or the card was posted by mistake), the wait is still there next round: an ordinary Strike, or a Reactive Strike on someone else's turn, then gives every ally the temporary HP.
- **Suggested fix:** clear a wait still at stage "wait" when the user's turn ends (the module already listens to `pf2e.endTurn`), or keep the round and turn in the wait and ignore a Strike from a later turn.
- **Checked:** `hitBoon` is written only in `hitboons.mjs`; no turn hook touches it.

### CM-20 (Low): "damages an enemy" is not checked

- **Status:** fixed in 0.13.11 (`handleHitBoon`: for a boon that needs damage to an enemy, a Strike whose target is the user, an ally or its own side counts as no hit).
- **Where:** `HIT_BOONS` in `scripts/hitboonlogic.mjs`, `handleHitBoon` in `scripts/hitboons.mjs`.
- **What is wrong:** Rallying Charge says "If your Strike hits and damages an enemy" (AoN: https://2e.aonprd.com/Feats.aspx?ID=6357). The code checks the hit and the damage but not that the target is an enemy, so a Strike at an ally, a neutral creature or an object's token gives the boon too. Rare, and the GM has Undo.
- **Suggested fix:** when the Strike's target is known, require `isAllyOf` to be false for it.
- **Checked against AoN:** Rallying Charge (two actions, visual; allies within 60 feet who saw the hit; Charisma modifier; until the start of your next turn) and Revitalizing Finisher (https://2e.aonprd.com/Feats.aspx?ID=6177: hit, you and allies within 30 feet; failure, only you; half your level) both match the table in `HIT_BOONS`. The user being left out of Rallying Charge is right ("each ally").

### CM-21 (Low): the fixes depend on how the cards were posted

- **Status:** open. Part (a) and (b) need Saturday's cards in the friend's world, which runs only during its game; carried to the next game review. Nothing to change in code until then.
- **What:** (a) Hit boons start from the feat's own card in chat. A player who just Strides and Strikes without posting Rallying Charge gets nothing, as before. The change record does not say whether the marshal's feat card was in Saturday's chat, so it is not proved that 0.13.10 would have fired that day (`docs/unverified.md` u-27 says the same more softly). (b) The wrong-sheet Battle Medicine rule finds the healer only when the Battle Medicine card names the patient (`named` in `battleMedicineFor`, `scripts/after.mjs`: this module's kept targets, Toolbelt's targets, or a context target). A card posted with nobody targeted is not found, and the check still counts as Treat Wounds for the roller.
- **Suggested step:** read Saturday's cards for (a) a Rallying Charge card before the GM put the effect on by hand at 1:36 PM and (b) targets on the Battle Medicine card at 2:01 PM. If (a) is missing, decide whether a Strike by a creature that has the feat should ask the GM.
- **Note:** since Encounter Builder 0.65.0 the Runner rolls Battle Medicine itself for a creature it plays (its own check, its own immunity effect, cards stamped handled), so (b) now matters only for a healer played by hand. No double immunity was found between the two modules: this module leaves the Runner's stamped check alone.

### CM-22 (Low): a real Treat Wounds can be taken for someone else's Battle Medicine

- **Status:** fixed in 0.13.11 (`battleMedicineFor` stops at a Medicine check rolled by the card's own healer after the card, named or not).
- **Where:** `handleAfter` and `battleMedicineFor` in `scripts/after.mjs`.
- **What is wrong:** a Medicine check is handed to another creature's Battle Medicine when that creature's card, in the last 2 minutes, named the same patient and no check naming the patient followed it. If the first healer's own check was rolled with nobody targeted (so it named no patient), the scan walks past it. A second person who then rolls Treat Wounds or their own Battle Medicine on that patient within 2 minutes (the roller has no Battle Medicine feat, or is the patient) has it counted as the first healer's, and their own immunity is not put on. The card says so and the GM can Undo.
- **Suggested fix:** stop the scan at any Medicine check by the card's healer after the card, named or not.

### What was checked (0.13.10)

- The whole diff of `scripts/` from `ecb5ba7` to `8f31f50`, and the functions it calls (`hostileAct`, `hostileEnds`, `onHostile`, `onEnemyTurnEnd`, `endedRound`, `strikeStep`, `afterKind`).
- Intent, against the 2026-12-12 game review and the change record: Smite after a Runner-run enemy's Strikes (fixed), the round a Smite ends in when the enemy is last in the order (fixed), Rallying Charge and Revitalizing Finisher (work as tested; see CM-19 to CM-21), Battle Medicine on the wrong sheet (works as tested; see CM-21, CM-22).
- Double-applying with the Encounter Builder: reading the Runner's stamped cards for Smite applies nothing; the two effects that end on a hostile act (`ENDS_ON_HOSTILE`) are not handled by the Runner; hit boons skip the Runner's attack cards; the Runner's Battle Medicine check is left alone. Nothing doubles.
- This module's own stamped cards (afflictions, DCs, flat checks and the like) carry no PF2e roll context, so the Smite hook reading stamped cards doesn't read them as hostile acts.
- Rules on Archives of Nethys: Smite, Rallying Charge, Revitalizing Finisher, Battle Medicine.
- `node tools/test/unit.mjs`: 113 groups passed.

### What was not checked (0.13.10)

- Nothing was run in Foundry; every finding is from reading.
- PF2e's own code was not read (what a damage-taken card's origin holds in every case).
- Saturday's cards in the live world were not read again.
- The 0.13.11 build in progress (one damage system) was left alone.

## Second pass on 0.13.10 (2026-12-15, early morning Eastern)

An earlier review of the same release was stopped before it could check its own leads. Each lead was checked here against the code at `8f31f50`. Its one security lead is recorded in the private security review, not here.

| Id | Severity | What |
|---|---|---|
| CM-23 | Medium | A monster's or NPC's own Battle Medicine, rolled by hand, is recorded as Treat Wounds |
| CM-24 | Low | A hidden healer's name reaches players in the Battle Medicine line and the effect's name |
| CM-25 | Low | A hit boon's temporary HP can be given twice if the flag write fails |
| CM-26 | Note | While a boon feat is on the scene, every damage card goes through the queue |

### CM-23 (Medium): an NPC's own Battle Medicine counts as Treat Wounds

- **Status:** fixed in 0.13.11 (`slugsOf` and `isBattleMedicine` read action items too, and the Battle Medicine card may be an action's).
- **Where:** `slugsOf` and `isBattleMedicine` in `scripts/after.mjs` (both read only `itemTypes.feat`, and the card looked for must have origin type `feat`), then `handleAfter` and `battleMedicineFor`.
- **What is wrong:** an NPC has no feats: its Battle Medicine is an `action` item (the Encounter Builder reads it that way, and `battleMedicineFor` itself accepts an `action` card). So when the GM rolls an NPC's Battle Medicine by hand, `isBattleMedicine` says no. `battleMedicineFor` then finds the NPC's own card and returns nothing, because the healer is the roller. The check is recorded as Treat Wounds: the patient gets Treat Wounds immunity (an hour) and not that healer's Battle Medicine immunity (a day), and a success can take wounded off.
- **Why it matters:** Battle Medicine "does not make them immune to, or otherwise count as, Treat Wounds" (Archives of Nethys, Feats 5125). The Runner's own note sends the GM down this path when a monster has no Medicine to roll ("use Battle Medicine from their sheet"). The Runner's own Battle Medicine checks are stamped and are not affected.
- **Suggested fix:** let `isBattleMedicine` and `slugsOf` read `action` items too, and accept origin type `action` for the card.
- **Checked:** by reading. Not run in Foundry; that PF2e keeps an NPC's Battle Medicine as an `action` item was not looked up in PF2e's code.

### CM-24 (Low): a hidden healer's name reaches players

- **Status:** fixed in 0.13.11 (players' line says "the healer" when the healer's token is hidden or its name is; the effect's own name stays Workbench's, noted in after-effects.md).
- **Where:** `medicine` in `scripts/after.mjs` (`by` is the healer token's name, with no hidden test) and `afterWhat` in `scripts/afterlogic.mjs`.
- **What is wrong:** the patient's row reads "is now immune to <healer>'s Battle Medicine" for every reader, and the effect on the patient is named "Battle Medicine by <healer>". The 0.13.10 review fix hid the healer only in the new "rolled by" row.
- **Why it matters:** the module's rule is that players see only who got an effect; a hidden or unnamed healer is the GM's to reveal. It needs a hidden creature to heal someone the players can see, so it is rare.
- **Suggested fix:** use the same hidden and name-hidden test for `by` in the players' line; the effect's name has to stay as PF2e Workbench expects it, so say in the feature doc that it shows.

### CM-25 (Low): temporary HP can be given twice

- **Status:** fixed in 0.13.11 (the waiting boon is marked spent before it is given; nothing is given when that write fails).
- **Where:** `handleHitBoon` and `setPending` in `scripts/hitboons.mjs`.
- **What is wrong:** the boon is given first and the waiting flag is cleared after, and `setPending` swallows its own error. If that write fails, the flag stays at "hit" and the next damage card on the kept target gives the boon again.
- **Why it matters:** it needs a failed actor update, so it is unlikely; noted because the gift can't be told from a real one.
- **Suggested fix:** clear or advance the flag before giving, or stop when the write fails.

### CM-26 (Note): every damage card is queued while a boon feat is on the scene

- **Status:** kept, 0.13.11: no wrong result, and the queue drops such a card at once; to measure if a busy fight lags.

- `boonsHere` in `scripts/hitboons.mjs` is true whenever any token on the scene has one of the two feats, so `hitBoonKind` answers "damage" for every damage card and each one takes a turn in the queue before it is dropped. No wrong result; a small cost on a busy fight. Not measured.

### What the second pass did not confirm

- "Rallying Charge can come from the wrong damage" and "doesn't check melee or enemy": the same ground as CM-19 and CM-20, already fixed in 0.13.11; not checked again.

### What was checked and not (second pass)

- Checked: each lead against `scripts/after.mjs`, `afterlogic.mjs` and `hitboons.mjs` at `8f31f50`, by reading.
- Not checked: nothing was run in Foundry; the 0.13.11 build in progress was not read.
