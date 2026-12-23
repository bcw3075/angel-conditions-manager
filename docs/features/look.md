---
feature: look
files: [scripts/ui.mjs, scripts/uilogic.mjs]
functions: []
dependsOn: [module]
since: 0.14.5
---
How the module's chat lines and windows look, and where its windows open: Foundry's own look in whichever theme the person picked.

## Decisions
- **The redesign** (Rhea, 2026-12-22, 5:23 PM, after seeing the review of all five modules' windows: "Make all changes and then do another retest looking for any additional enhancements on all windows from our mods"). This module's part is CM-1 to CM-8 of the private build specs.
- **Foundry's look only**: no colour, font or text size of our own. Lines on a card use the card's own size (they were 12 px, the smallest text on it) under a hairline in the card's own border colour (`CARD_LINE`); only a `hint` is smaller, at Foundry's hint size.
- **A thing is said once** (CM-1): what a creature's own card says isn't repeated on the spell's (`spell-damage.md`). No module name on a card (CM-2).
- **A GM's whisper starts with what she must do** (CM-7): "Do by hand for ...", "Put on by hand ...", "Give ... Hit Points back by hand", "Yours to keep track of: ...".
- **A window opens where it was left** (this browser), and never exactly over another window: it steps one title bar down and right. The Set DC window opens beside the card its button is on instead (CM-6; it opened about 900 px away, mid-map). Only the person's own drag is kept as its place, not Foundry's nudge when a window grows (0.14.5's review). The form opened from a token goes beside the token when its kept place would cover it, and never steps onto it (`freeSpot`'s `avoid`, 0.14.6); beside a list at the right edge it goes on the left. A double-click on the corner of a list sized by hand makes it fit its list again (0.14.6; its tooltip says so).
- **One main button, the same in all five modules** (0.14.6, R-1 of the private build specs, from the retest Rhea asked for): a window's one main action is filled amber (`acm-main`, Foundry's own `--color-warm-1` under `--color-cool-5`, named by the module because Foundry's `bright` class is amber only in the dark theme and in capitals), in sentence case, at the right end of the footer; every other button is a plain outline.
- **One heading and one hint style** (0.14.6, R-3): a heading in a window is bold at the body size with a hairline under it; a hint is Foundry's `hint`.
- **A question that harms has a safe Enter** (0.14.6, R-4): the poison question's Enter is Cancel; the forms' Enter is their one button.
- **An Undo says for whom** when another creature's line stands above it ("Undo for Valeros", "Undo for everyone"; 0.14.5's picture review).
- **A form's button never leaves the screen**: the fields scroll, the button bar doesn't.
- **What doesn't apply is greyed, at half strength in both themes (0.14.6), and says why** (the timed-condition form's Value, number and ending). The creature it is from is never greyed: it is kept with the condition for every length.

## How it works
- `buttonRows(html)` runs last on every chat card: this module's buttons that follow each other (`acm-button`, from `shared.mjs`) share a row.
- `addStyles` puts one `<style>` on the page at `init` (`acm-form` for forms, `acm-timers` for the list), since browsers keep a module's stylesheet across releases.
- `settle(app, { key, beside })`, called once as a window opens: the place kept in the client setting `windowPlaces` under `key`, or `besideSpot`, or the caller's `first` spot (Timers: just right of the toolbar; the form: right of the token's own buttons it was opened from, else beside Timers, and so the poison question), else the middle; then `freeSpot` against every other framed window; with a key `keepPlace` then keeps each drag of its title bar or corner (and a resizable window's size). `setHeight` writes the height into the window's options too: Foundry reads it there at every later drawing, and writes a number there itself when the corner is pressed, so a kept height was lost at the first redraw after a reload and the corner's double-click was gone when a sized list was opened again (0.14.6, found live). `uilogic.mjs` holds the sums.
- User settings (they follow the person to any browser): `timersEveryone`, `timedMore`.

## Checks
- (lk-1) {live} The Timers window, the timed-condition form and Set DC in the dark and the light theme, at 1600 by 1000 and 1000 by 760: everything readable, nothing cut off, the main button on screen.
- (lk-2) {live} {player} The changed cards (a spell's damage card, the damage-taken card, a condition's DC card, a line with Undo) as the GM and as Test Player, dark and light.
- (lk-3) {live} Timers moved, closed and opened again opens where it was left, also after a reload; a press on its corner with no drag keeps it as tall as its list; a second timed-condition form opens beside the first, not over it.
- (lk-4) {live} Set DC opens beside its card, level with the button, whole on the screen for the lowest card too.
- (lk-5) {unit} The sums of where a window opens.
- (lk-6) {live} 0.14.6: the main button of Timers, the form, Set DC and the poison question: filled amber at the right end, sentence case, dark and light; greyed when it can't be pressed; Enter in each: the form puts on, Set DC sets, the poison question cancels.
- (lk-7) {live} 0.14.6: Timers sized by hand, then a double-click on its corner: as tall as its list again, also when opened again; one sized by hand stays so when the list is drawn again after a reload; a kept form place over a token: opened from that token, the form is clear of it.
- (lk-8) {live} 0.14.6: a greyed box in the form looks greyed in both themes, its reason still readable.

## Traps
- A `disabled` field is left out of a DialogV2 form's answer: read what it stood for from the choice that greyed it (`openTool`).
- A `<details>` opening makes a dialog taller without moving it: `setPosition()` again, or its button goes off the screen.
- A window measured as it opens is still growing (Foundry's open animation): `getBoundingClientRect` gave 249 of 400 px and Set DC covered its card (test build 1). `settle` calls `setPosition()` first and then reads `offsetWidth`: before that the width isn't applied, and its left and top are null on an ApplicationV2's first render.

## Open items
