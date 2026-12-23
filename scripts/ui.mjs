/* How this module's cards and windows look and where they open (0.14.5, 0.14.6). Foundry's own look only: its sizes, its variables, in
   whichever theme the person picked. */
import { ID } from "./effect.mjs";
import { freeSpot, besideSpot, covers } from "./uilogic.mjs";

/** The module's part of a chat card: a hairline above it, the text at the card's own size. */
export const CARD_LINE = "margin-top:4px;padding:4px 0 0;border-top:1px solid var(--chat-message-border-color);";

/* No styles/*.css: browsers keep a module's stylesheet across releases (foundry-traps, section 4) */
const CSS = `
.acm-main { flex: 0 1 auto; width: auto; text-transform: none; }
.acm-main:not(:disabled) { --button-background-color: var(--color-warm-1); --button-border-color: var(--color-cool-5); --button-text-color: var(--color-cool-5); --button-hover-background-color: var(--color-warm-2); --button-hover-border-color: var(--color-warm-3); --button-hover-text-color: var(--color-light-1); }
.acm-form .form-footer, .acm-timers .form-footer { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
.acm-form .form-footer > button { flex: 0 1 auto; width: auto; }
.acm-form :is(input, select):disabled { opacity: 0.5; }
.acm-buttons { display: flex; flex-wrap: wrap; }
.acm-form .window-content { overflow: hidden; }
.acm-form .dialog-form { display: flex; flex-direction: column; min-height: 0; }
.acm-form .dialog-content { flex: 1 1 auto; min-height: 0; max-height: calc(100vh - 130px); overflow-y: auto; }
.acm-form .form-footer { flex: 0 0 auto; }
.acm-form .hint[hidden] { display: none; }
.acm-form .acm-short { flex: 0 0 5rem; }
.acm-form summary { cursor: pointer; font-weight: bold; padding-bottom: 2px; border-bottom: 1px solid var(--color-fieldset-border); }
.acm-form details[open] > summary { margin-bottom: 8px; }
.acm-form .dialog-content > p { margin: 0; }
.acm-form .dialog-content, .acm-form details[open] { gap: 8px; }
.acm-form details > .form-group + .form-group { margin-top: 8px; }
.acm-timers .window-content { overflow: hidden; gap: 8px; }
.acm-timers .acm-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
.acm-timers.acm-auto .acm-list { max-height: min(420px, calc(100vh - 180px)); }
.acm-timers .acm-creature { display: flex; gap: 8px; padding: 6px 4px; }
.acm-timers .acm-creature + .acm-creature { border-top: 1px solid var(--color-fieldset-border); }
.acm-timers .acm-over { outline: 2px solid var(--color-warm-1); outline-offset: -2px; }
.acm-timers .acm-face { flex: 0 0 32px; width: 32px; height: 32px; border: none; object-fit: contain; }
.acm-timers .acm-what { flex: 1 1 auto; min-width: 0; }
.acm-timers .acm-row { display: flex; align-items: center; gap: 6px; min-height: 32px; }
.acm-timers .acm-row + .acm-row { margin-top: 4px; }
.acm-timers .acm-row > span, .acm-timers .acm-row > strong { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.acm-timers .acm-row > img { flex: 0 0 20px; width: 20px; height: 20px; border: none; }
.acm-timers .acm-row > i { flex: 0 0 20px; text-align: center; }
.acm-timers .acm-row > button { flex: 0 0 32px; }
.acm-timers .acm-none { padding: 8px 4px; }
.acm-timers .acm-none p { margin: 0; }
.acm-timers .acm-foot { flex: 0 0 auto; border-top: 1px solid var(--color-fieldset-border); padding-top: 8px; }
.acm-timers .acm-foot .acm-main { overflow: hidden; }
.acm-timers .acm-foot .acm-main > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acm-timers .acm-foot .acm-for { flex: 1 1 auto; margin: 0; text-align: right; }
.acm-timers .acm-foot .acm-for[hidden] { display: none; }
.acm-timers .acm-status { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 8px; }
.acm-timers .acm-status > label { flex: 0 0 auto; display: flex; align-items: center; font-size: inherit; gap: 4px; cursor: pointer; }
.acm-timers .acm-status > .hint { margin: 0; }
`;

/** Put the windows' styles on the page (once). */
export function addStyles(doc = globalThis.document) {
  if (!doc?.head || doc.getElementById(`${ID}-style`)) return;
  const s = doc.createElement("style");
  s.id = `${ID}-style`;
  s.textContent = CSS;
  doc.head.append(s);
}

/** The module's buttons that follow each other on a card share a row (Foundry gives each a line of its own). */
export function buttonRows(html) {
  for (const first of html?.querySelectorAll?.(".acm-button") ?? []) {
    if (first.parentElement.classList.contains("acm-buttons") || !first.nextElementSibling?.classList.contains("acm-button")) continue;
    const row = first.ownerDocument.createElement("div");
    row.className = "acm-buttons";
    first.before(row);
    for (let b = first; b?.classList.contains("acm-button"); b = row.nextElementSibling) row.append(b);
  }
}

/** This browser's settings for the windows, and this user's choices in them. */
export function uiSettings() {
  game.settings.register(ID, "windowPlaces", { scope: "client", config: false, type: Object, default: {} });
  game.settings.register(ID, "timersEveryone", { scope: "user", config: false, type: Boolean, default: false });
  game.settings.register(ID, "timedMore", { scope: "user", config: false, type: Boolean, default: false });
}

const placeOf = key => game.settings.get(ID, "windowPlaces")?.[key] ?? null;

/** Where the other open windows' corners are (Foundry's old and new kind). */
function corners(app) {
  const all = [...foundry.applications.instances.values(), ...Object.values(ui.windows ?? {})];
  return all
    .filter(a => a !== app && a.rendered && a.hasFrame !== false && Number.isFinite(a.position?.left) && Number.isFinite(a.position?.top))
    .map(a => ({ left: a.position.left, top: a.position.top }));
}

/** Give a window its place as it opens: beside the card its button is on (`beside`: { card, button } rectangles), else where this person left
    it (`key`), else at `first` (a place, or { card, button, right, level } as in `beside`; with `clear` it also wins over a kept place that would
    cover its card), else in the middle as Foundry does; never exactly over another window. With a key, a move or a new size is kept from then on. */
export function settle(app, { key = null, beside = null, first = null } = {}) {
  app.setPosition(); /* on its first drawing it has neither its width nor a place yet */
  /* its own size, not its rectangle: that is still small while the window grows open */
  const box = { width: app.element.offsetWidth, height: app.element.offsetHeight },
    root = app.element.ownerDocument.documentElement,
    view = { width: root.clientWidth, height: root.clientHeight };
  const kept = key ? placeOf(key) : null,
    size = { width: kept?.width ?? box.width, height: Number.isFinite(kept?.height) ? kept.height : box.height };
  const others = corners(app),
    on = (at, avoid = null) => freeSpot(at, others, { size, view, avoid }),
    left = kept ? on(kept) : null; /* where it was left, as far as this screen and the other windows allow */
  const by = beside ?? (first?.card && (!left || (first.clear && covers(left, size, first.card))) ? first : null);
  const spot = by
    ? on(besideSpot(by.card, by.button, { size, view, right: by.right, level: by.level }), by.clear ? by.card : null)
    : (left ?? on(first ?? app.position));
  app.setPosition({ ...spot, ...(kept?.width ? { width: kept.width } : {}) });
  if (kept?.height) setHeight(app, kept.height);
  if (key) keepPlace(app, key);
}

/** A window's height, or "auto" to fit what is in it. Foundry reads the options, not the position, at each later drawing: with "auto" there it
    drops a kept height, and its own corner press writes a number there (0.14.6). */
function setHeight(app, height) {
  app.options.position.height = height;
  app.setPosition({ height });
}

/** Just right of the left toolbar, clear of the fight in the middle: where a list that stays open first opens. */
export function besideTools() {
  const tools = document.getElementById("scene-controls")?.getBoundingClientRect();
  return { left: (tools?.right ?? 80) + 12, top: 70 };
}

/** Keep where the person drags or sizes a window to. Only their own drags: a window Foundry nudges back on the screen isn't kept, nor one
    in a browser window of its own. A height is kept only once they change it, so a list stays as tall as what is in it. */
function keepPlace(app, key) {
  const el = app.element,
    page = el.ownerDocument,
    now = () => ({ ...app.position }),
    save = place => game.settings.set(ID, "windowPlaces", { ...game.settings.get(ID, "windowPlaces"), [key]: place });
  /* a window that fits what is in it can go back to that once it has been sized by hand (0.14.6) */
  const corner = app.options.window.resizable && app.constructor.DEFAULT_OPTIONS?.position?.height === "auto" ? el.querySelector(".window-resize-handle") : null;
  if (corner) {
    corner.dataset.tooltip = "Drag to size it, double-click to fit the list again";
    corner.addEventListener("dblclick", () =>
      /* after the second press's own pointerup, below */
      setTimeout(() => {
        if (!app.rendered || app.minimized) return;
        setHeight(app, "auto");
        const { height: _sized, ...place } = placeOf(key) ?? {};
        if (_sized !== undefined && el.ownerDocument === document) save(place);
      })
    );
  }
  el.addEventListener(
    "pointerdown",
    ev => {
      if (!ev.target.closest(".window-header, .window-resize-handle")) return;
      const was = now(),
        from = ev.clientY;
      page.addEventListener(
        "pointerup",
        up =>
          setTimeout(() => {
            /* Foundry fixes the height as soon as the corner is pressed, a pixel or two off: only a drag up or down that
               really sized the window changes it (0.14.6: a drag Foundry missed was kept as a height) */
            if (was.height === "auto" && !app.minimized && (Math.abs(up.clientY - from) < 4 || !el.style.height)) setHeight(app, "auto");
            const is = now(),
              moved = ["left", "top", "width", "height"].filter(k => is[k] !== was[k]);
            if (!moved.length || !app.rendered || app.minimized || el.ownerDocument !== document) return;
            const place = { ...placeOf(key), left: is.left, top: is.top };
            if (app.options.window.resizable) for (const k of ["width", "height"]) if (moved.includes(k)) place[k] = is[k];
            save(place);
          }),
        { once: true, capture: true }
      );
    },
    true
  );
}
