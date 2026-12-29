/* Timers and the timed-condition tool (0.5.0): the GM's Timers list of every timed effect and affliction on the party and the
   scene's creatures, and the tool that puts a condition on for a time (replacing PF2e Toolbelt's Condition Manager, which is
   switched off for every user). */
import { ID, nameHidden } from "./effect.mjs";
import { actorsAround, esc, isActiveGM, later, stillHere } from "./shared.mjs";
import { afflictionOf, afflictOn } from "./afflict.mjs";
import { parseAffliction, isAfflictionItem } from "./afflictlogic.mjs";
import { holdFromTool, holdLines, holdsSettingOn } from "./sources.mjs";
import { besideTools, settle } from "./ui.mjs";
import { UNITS, EXPIRIES, NOT_TIMED, counted, cleanDuration, timedEffectData, isTimer, sortTimers, listed, rowWords, roundsFromHere } from "./timerlogic.mjs";

const TOOLBELT = "pf2e-toolbelt",
  TB_KEY = "pf2e-toolbelt.conditionManager.enabled";

/** PF2e's conditions the tool offers, one per slug, by name. */
export function conditionList() {
  const seen = new Map();
  for (const c of game.pf2e?.ConditionManager?.conditions?.values?.() ?? [])
    if (c?.slug && !NOT_TIMED.has(c.slug) && !seen.has(c.slug)) seen.set(c.slug, c);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}
const conditionOf = slug => conditionList().find(c => c.slug === slug) ?? null;
const shape = c => (c ? { uuid: c.uuid, slug: c.slug, name: c.name, img: c.img, valued: !!c.system?.value?.isValued } : null);

/** Whose turn a timed condition is counted on (0.14.3): the origin's, else the bearer's (its master's, for a familiar), when that creature
    is in the running fight: { initiative, owner, now } (places in the turn order), or null. */
function turnClock(owner) {
  const who = owner?.isOfType?.("familiar") ? (owner.master ?? owner) : owner,
    c = who?.combatant,
    combat = c?.parent;
  if (!combat?.started || c.initiative == null) return null;
  return { initiative: c.initiative, owner: combat.turns.findIndex(t => t.id === c.id), now: combat.turn ?? -1 };
}

/** An effect a creature gives itself "until the start of its next turn" outside its own turn (0.14.8; Reactive Shield just before its
    turn): PF2e counts a whole round, so it stayed up through that turn and to the next one. Only what is surely its own: PF2e's Raise a
    Shield (it names no origin), or an effect that names its bearer as the origin. An effect dropped on it that names nobody may be somebody
    else's, and stays. A familiar's stays too: PF2e never
    ends one at its master's turn. On the page that makes it, before it is made; what this module makes has its time worked out already. */
const RAISE_SHIELD = "2YgXoHvJfrDHucMr";
/** PF2e's own effect: its buttons copy it from the compendium without saying where it came from, so its slug or name tells too. */
const isRaise = item =>
  String(item._stats?.compendiumSource ?? item.sourceId ?? "").endsWith(`.${RAISE_SHIELD}`) ||
  /^(effect-)?raise-a-shield$/.test(item.slug ?? "") ||
  item.name === "Effect: Raise a Shield";
export function ownTurnTime(item, _data, options, userId) {
  if (userId !== game.user.id || item.type !== "effect" || options?.keepId || item.flags?.[ID]) return;
  const actor = item.parent ?? item.actor,
    d = item.system?.duration;
  if (!actor || actor.isOfType?.("familiar") || d?.unit !== "rounds" || d.expiry !== "turn-start" || !(d.value >= 1)) return;
  const from = item.system.context?.origin?.actor;
  if (from ? from !== actor.uuid : !isRaise(item)) return;
  const clock = turnClock(actor),
    value = clock ? roundsFromHere(d.value, clock) : d.value;
  if (value !== d.value) item.updateSource({ "system.duration.value": value });
}

/** Put a condition on for a time, with no window (the tool's Create, and the API). target: an actor or a token. Answers the effect. */
export async function putTimed(
  target,
  {
    slug,
    value = 1,
    duration = { value: 1, unit: "rounds", expiry: "turn-start" },
    origin = null,
    hidden = false,
    label = "",
    dc = null,
    stat = null,
    source = "",
    counter = null,
    rules = null,
    start = null /* 0.14.3: the system.start of an effect it takes over from: its time goes on, it doesn't begin again */,
  } = {}
) {
  const actor = target?.actor ?? target;
  if (!actor?.createEmbeddedDocuments) return null;
  if (!actor.isOwner) {
    ui.notifications?.warn(`You don't own ${actor.name}.`);
    return null;
  }
  const condition = shape(conditionOf(slug));
  if (!condition) return null;
  /* the origin is someone else whose turn it ends on; a creature's own turn needs none */
  let o = null;
  if (origin) {
    const oa = origin.actor ?? origin,
      ot = origin.token ?? oa?.token ?? oa?.getActiveTokens?.(false, true)?.[0] ?? null;
    /* the effect's name shows to the bearer's owners: no name players can't see (review 2) */
    const seen = !nameHidden(ot); /* code review CM-1 (0.13.4): the name rule first */
    if (oa?.uuid && oa.uuid !== actor.uuid)
      o = { actor: oa.uuid, token: ot?.uuid ?? ot?.document?.uuid ?? null, name: seen ? (ot?.name ?? oa.name) : null };
  }
  const data = timedEffectData(ID, {
    condition,
    value,
    duration,
    origin: o,
    hidden: game.user.isGM && hidden,
    label,
    dc,
    stat,
    source,
    by: game.user.id,
    counter,
    rules,
  });
  if (!data) return null;
  /* 0.14.4: the fight "until the encounter ends" means: its bearer's, its origin's, else the one going on */
  if (data.system.duration.unit === "encounter") {
    const fight = [actor.combatant?.parent, (origin?.actor ?? origin)?.combatant?.parent, game.combat].find(c => c?.started);
    if (fight) data.flags[ID].timed.combat = fight.id;
  }
  /* 0.14.3: PF2e starts the clock at the initiative of whoever's turn it is now, so "until the end of its next turn" on another creature
     ran up to a round too long: it starts at the initiative of the creature whose turn ends it, and a turn still to come this round counts */
  const d = data.system.duration,
    clock = !start && d.unit === "rounds" && ["turn-start", "turn-end"].includes(d.expiry) ? turnClock(o ? (origin.actor ?? origin) : actor) : null;
  if (clock) d.value = roundsFromHere(d.value, clock);
  const [eff] = await actor.createEmbeddedDocuments("Item", [data]);
  const from = start ?? (clock ? { ...(eff?.system?.start ?? {}), initiative: clock.initiative } : null);
  if (eff && from && (from.initiative !== eff.system?.start?.initiative || from.value !== eff.system?.start?.value))
    await eff.update({ "system.start": from });
  return eff ?? null;
}

/** A fight is over (0.14.4, active GM): PF2e ends "until the encounter ends" only on the fight's own combatants, so this module's effects
    from that fight on anyone else (a creature never added to the tracker, or taken off it) end here. PF2e's setting that keeps expired
    effects keeps these too. Answers how many ended. */
export async function encounterOver(combat) {
  if (!isActiveGM() || !combat?.id || game.pf2e?.settings?.automation?.removeEffects === false) return 0;
  const own = new Set([...(combat.combatants ?? [])].map(c => c.actor?.uuid));
  let n = 0;
  for (const { actor } of actorsAround()) {
    if (own.has(actor.uuid)) continue;
    const ids = (actor.itemTypes?.effect ?? [])
      .filter(e => e.system?.duration?.unit === "encounter" && e.flags?.[ID]?.timed?.combat === combat.id)
      .map(e => e.id);
    if (!ids.length) continue;
    await actor
      .deleteEmbeddedDocuments("Item", ids)
      .then(() => (n += ids.length))
      .catch(e => console.warn(`${ID} | timers`, e));
  }
  return n;
}

/** Beside the Timers list, when it is open: right of it, left where there is no room. */
const besideList = () => {
  /* not one in a browser window of its own: its places are that window's */
  const list = app?.rendered && !app.minimized && app.element.ownerDocument === document ? app.element.getBoundingClientRect() : null;
  return list ? { card: list, button: list, right: true, level: true } : null;
};

const GONE = "That creature is gone.";
/** Do something to each creature in turn: one that is gone, or that fails, is said by name and doesn't stop the others (0.14.6). */
async function forEach(list, act) {
  for (const { actor, name } of list) {
    if (!stillHere(actor)) {
      ui.notifications?.warn(`${name} is gone, so nothing was put on it.`);
      continue;
    }
    try {
      await act(actor);
    } catch (e) {
      console.error(`${ID} | timers`, e);
      ui.notifications?.warn(`Nothing was put on ${name}: Foundry refused it (the reason is in the console).`);
    }
  }
}
/** A creature's name as its token shows it. */
const shownName = a => a.token?.name ?? a.getActiveTokens?.()?.[0]?.name ?? a.name;

let toolCount = 0;
/** The timed-condition window. tokens: the token documents (or actors) it is for; slug: the condition picked already (a drop);
    beside: the rectangles of what it was opened from, to stay clear of (the token's own buttons). */
export async function openTool({ tokens = null, slug = null, value = 1, beside = null } = {}) {
  let list = (tokens ?? canvas?.tokens?.controlled?.map(t => t.document) ?? [])
    .map(t => (t?.actor ? t : (t?.document ?? t)))
    .filter(t => t?.actor || t?.isOwner);
  const actors = [...new Map(list.map(t => [(t.actor ?? t).uuid, t.actor ?? t])).values()].filter(a => game.user.isGM || a.isOwner);
  if (!actors.length) {
    ui.notifications?.warn("Select a token first.");
    return null;
  }
  const who = actors.map(actor => ({ actor, name: shownName(actor) }));
  const conds = conditionList();
  const combat = game.combat,
    current = combat?.combatant ?? null;
  const originOpts = [`<option value="">Nobody else (its own turn)</option>`].concat(
    (combat?.combatants?.contents ?? [])
      // a player's list never gives away a creature hidden in the tracker or on the map (their own stays)
      .filter(c => c.actor && (game.user.isGM || c.actor.isOwner || !(c.hidden || c.token?.hidden)))
      .map(
        c =>
          `<option value="${c.id}" ${current?.id === c.id && !actors.some(a => a.uuid === c.actor.uuid) ? "selected" : ""}>${esc(game.user.isGM || !nameHidden(c.token ?? c) ? c.name : "Unknown")}</option>`
      )
  );
  const opt = (vals, sel, words) => vals.map(v => `<option value="${v}" ${v === sel ? "selected" : ""}>${esc(words(v))}</option>`).join("");
  const unitWords = u =>
    ({
      rounds: "Rounds",
      minutes: "Minutes",
      hours: "Hours",
      days: "Days",
      unlimited: "Until removed",
      encounter: "Until the encounter ends",
    })[u];
  const expWords = e =>
    ({ "turn-start": "At the start of the turn", "turn-end": "At the end of the turn", "round-end": "At the end of the round" })[e];
  const group = (label, fields, hint = "", { attrs = "", hide = false } = {}) =>
    `<div class="form-group" ${attrs}><label>${label}</label><div class="form-fields">${fields}</div>${hint ? `<p class="hint" ${hide ? "hidden" : ""}>${hint}</p>` : ""}</div>`;
  const gm = game.user.isGM,
    open = !!game.settings.get(ID, "timedMore");
  const content = `<p>For <strong>${esc(who.map(x => x.name).join(", "))}</strong></p>
    ${group("Condition", `<select name="slug">${conds.map(c => `<option value="${c.slug}" ${c.slug === slug ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>`)}
    ${group("Value", `<input type="number" name="value" min="1" max="20" value="${Math.max(1, Number(value) || 1)}">`, `Leave it empty for "stunned for 1 round": it loses every action until the time is up.`, { attrs: `data-acm="value"`, hide: true })}
    ${group("Lasts", `<input type="number" class="acm-short" name="dvalue" min="1" value="1"><select name="unit">${opt(UNITS, "rounds", unitWords)}</select>`, "", { attrs: `data-acm="lasts"` })}
    ${group("Ends", `<select name="expiry">${opt(EXPIRIES, "turn-start", expWords)}</select>`, "", { attrs: `data-acm="ends"` })}
    ${group("Whose turn", `<select name="origin">${originOpts.join("")}</select>`, TURN_HINT, { attrs: `data-acm="origin"` })}
    <details ${open ? "open" : ""}><summary>More</summary>
    ${group("Source", `<input type="text" name="source" placeholder="The spell, item or ability">`)}
    ${group("DC", `<input type="number" class="acm-short" name="dc" min="1" max="60" placeholder="none"><select name="stat"><option value="fortitude">Fortitude</option><option value="reflex">Reflex</option><option value="will">Will</option></select>`, "", { attrs: `data-tooltip="Sickened's Retch is always Fortitude."` })}
    ${group("Label", `<input type="text" name="label" placeholder="Effect: (condition)">`)}
    ${
      gm && holdsSettingOn()
        ? group("Can't go below", `<input type="number" name="floor" min="0" max="20" placeholder="no limit">`, "The lowest it can drop to while this lasts (Dirge of Doom: 1).") +
          group("Can't be lowered", `<input type="checkbox" name="lock">`, "", { attrs: `data-tooltip="Nothing lowers or removes it while this lasts."` }) +
          group("Doesn't drop by itself", `<input type="checkbox" name="steady">`, "", { attrs: `data-tooltip="Frightened stays as it is at the end of its turns."` })
        : ""
    }
    ${gm ? group("Hide from players", `<input type="checkbox" name="hidden">`, "Hides the effect's name and the DC card; the condition itself still shows.") : ""}
    </details>`;
  const n = ++toolCount;
  let settled = false;
  const data = await foundry.applications.api.DialogV2.input({
    id: `${ID}-tool-${n}`,
    classes: ["acm-form"],
    window: { title: "Timed condition", icon: "fa-solid fa-hourglass-half" },
    position: { width: 440 },
    content,
    ok: { label: "Put it on", icon: "fa-solid fa-check", class: "acm-main" },
    rejectClose: false,
    render: (_event, dialog) => {
      if (settled) return;
      settled = true;
      wireTool(dialog, conds);
      settle(dialog, { key: "timed", first: beside ?? besideList() });
    },
  }).catch(() => null);
  if (!data?.slug) return null;
  /* a greyed Value isn't in the form's answer: only a condition with a value can have it left empty */
  const valued = !!conds.find(c => c.slug === data.slug)?.system?.value?.isValued;
  const picked = data.origin ? combat?.combatants?.get(data.origin) : null,
    originCombatant = picked?.actor ? picked : null;
  if (data.origin && !originCombatant) ui.notifications?.warn("The creature chosen for its turn has left the encounter: the time is counted on the bearer's own turn.");
  const duration = cleanDuration({ value: data.dvalue, unit: data.unit, expiry: data.expiry });
  const made = [];
  await forEach(who, async a => {
    const e = await putTimed(a, {
      slug: data.slug,
      value: data.value,
      duration,
      origin: originCombatant ? { actor: originCombatant.actor, token: originCombatant.token } : null,
      hidden: !!data.hidden,
      label: data.label,
      dc: data.dc,
      stat: data.stat,
      source: data.source,
      rules: { whole: valued && (data.value == null || data.value === "") },
    });
    if (e) made.push(e);
    /* 0.13.0 (cm-11: a hand-placed condition is plain; the GM gives it a hold here when it matters) */
    if (e && game.user.isGM && (Number(data.floor) > 0 || data.lock || data.steady))
      await holdFromTool(a, e, { slug: data.slug, floor: data.floor, lock: !!data.lock, steady: !!data.steady, source: data.source }).catch(
        err => console.error(`${ID} | holds`, err)
      );
  });
  return made;
}

const TURN_HINT = "It ends on this creature's turn.";
/** The timed-condition form as it is filled (0.14.5): what doesn't apply to the choice made is greyed and says why; "More" is kept open or
    closed for this user. */
function wireTool(dialog, conds) {
  const form = dialog.form ?? dialog.element.querySelector("form"),
    { slug, value, unit, dvalue, expiry } = form.elements;
  const kept = {};
  /* a greyed number is emptied, so its reason can stand in its place; what was typed comes back with it */
  const grey = (input, off, why) => {
    if (off === input.disabled) {
      if (off) input.placeholder = why;
      return;
    }
    if (off) kept[input.name] = input.value;
    input.disabled = off;
    input.value = off ? "" : (kept[input.name] ?? "");
    input.placeholder = off ? why : "";
  };
  const fit = () => {
    const cond = conds.find(c => c.slug === slug.value);
    grey(value, !cond?.system?.value?.isValued, `${cond?.name ?? "It"} has no value`);
    form.querySelector('[data-acm="value"] .hint').hidden = slug.value !== "stunned";
    const off = !counted(unit.value);
    grey(dvalue, off, "-");
    if (off !== expiry.disabled) {
      if (off) {
        kept.expiry = expiry.value;
        expiry.add(new Option("Not counted in turns", ""));
        expiry.value = "";
      } else {
        expiry.options[expiry.options.length - 1].remove();
        expiry.value = kept.expiry;
      }
      expiry.disabled = off;
    }
    /* the creature chosen is still kept with the condition: who caused it, and whose encounter it lasts for */
    const from = off || expiry.value === "round-end"; /* nobody's turn ends it */
    form.querySelector('[data-acm="origin"] label').textContent = from ? "From" : "Whose turn";
    form.querySelector('[data-acm="origin"] .hint').textContent = from ? "The creature that caused it, if any." : TURN_HINT;
    form.querySelector('[name="origin"] option').textContent = from ? "Nobody" : "Nobody else (its own turn)";
    for (const g of form.querySelectorAll('[data-acm="ends"], [data-acm="lasts"]'))
      if (off) g.dataset.tooltip = `"${unit.selectedOptions[0].text}" isn't counted in turns`;
      else delete g.dataset.tooltip;
    dialog.setPosition();
  };
  slug.addEventListener("change", fit);
  unit.addEventListener("change", fit);
  expiry.addEventListener("change", fit);
  form.querySelector("details").addEventListener("toggle", ev => {
    if (ev.target.open !== game.settings.get(ID, "timedMore")) game.settings.set(ID, "timedMore", ev.target.open);
    dialog.setPosition();
  });
  fit();
}

/* ---------- the Timers list ---------- */

/** The creatures the list covers: the party, the viewed scene's creatures and the encounter's combatants. */
export function creatures() {
  const out = new Map();
  const add = (actor, token = null) => {
    if (!actor?.isOfType?.("creature") || out.has(actor.uuid)) return;
    out.set(actor.uuid, { actor, token, name: token?.name ?? actor.name });
  };
  for (const a of game.actors?.party?.members ?? []) add(a, a.getActiveTokens?.(false, true)?.[0] ?? null);
  for (const t of canvas?.scene?.tokens ?? []) add(t.actor, t);
  for (const c of game.combat?.combatants ?? []) add(c.actor, c.token);
  return [...out.values()];
}

/** A creature's timers: its timed effects and afflictions, soonest first. */
export function timersOf(actor) {
  if (!actor) return [];
  const inCombat = !!game.combat?.started,
    rows = [];
  for (const e of actor.itemTypes?.effect ?? []) {
    const aff = afflictionOf(e);
    if (aff) {
      /* 0.6.0: the module's affliction: the time to its next save (or the onset's end), on its own turns in an encounter */
      const byTurns = aff.turns && actor.combatant?.parent?.started;
      const remaining = byTurns ? aff.turns.left * 6 : aff.nextAt != null ? aff.nextAt - game.time.worldTime : Infinity;
      rows.push({
        id: e.id,
        kind: "affliction",
        name: aff.source,
        img: e.img,
        remaining,
        unit: byTurns ? "rounds" : null,
        expiry: null,
        counted: false,
        stage: aff.stage,
        maxStage: Math.max(...aff.stages.map(s => s.n)),
        dc: aff.dc,
        stat: aff.stat,
        source: null,
        hidden: !!aff.hidden,
        inCombat,
        waiting: aff.asked === aff.seq && !!aff.stage,
      });
      continue;
    }
    const d = e.system?.duration ?? {},
      timed = e.flags?.[ID]?.timed ?? null;
    if (!isTimer({ unit: d.unit, sustained: d.sustained, mine: !!timed })) continue;
    const origin = e.origin && e.origin.uuid !== actor.uuid ? e.origin : null; /* review 4: by uuid */
    const granted = timed ? actor.items.find(i => i.flags?.pf2e?.grantedBy?.id === e.id) : null;
    const rec = granted?.flags?.[ID]?.dc ?? null;
    let remaining = Infinity,
      soon = false; /* 0.14.3: no full round left, but its turn hasn't come */
    try {
      remaining = e.remainingDuration?.remaining ?? Infinity;
      soon = remaining <= 0 && inCombat && !e.remainingDuration.expired;
    } catch {
      /* no start yet */
    }
    rows.push({
      id: e.id,
      kind: "effect",
      name: granted?.name ?? e.name /* PF2e puts the value in a condition's name */,
      img: e.img,
      remaining,
      soon,
      unit: d.unit,
      expiry: d.expiry,
      counted: counted(d.unit),
      sustained: !!d.sustained,
      originName: origin?.name ?? null,
      dc: rec?.dc ?? timed?.dc ?? null,
      stat: rec?.stat ?? timed?.stat ?? null,
      source: rec?.source ?? timed?.source ?? null,
      hidden: !!e.system?.unidentified,
      inCombat,
      mine: !!timed,
    });
  }
  return sortTimers(rows);
}

/** Every listed creature with its timers (the API's list, and the window's). */
export function timerList() {
  return creatures().map(c => ({
    uuid: c.actor.uuid,
    name: c.name,
    img: c.token?.texture?.src ?? c.actor.img,
    timers: timersOf(c.actor).map(r => ({ ...r, words: rowWords(r) })),
    holds: holdLines(c.actor),
  }));
}

let app = null;
/** Open (or bring up) the Timers list. GMs only. */
export function openTimers() {
  if (!game.user.isGM) return null;
  if (!app) {
    const { ApplicationV2 } = foundry.applications.api;
    class TimersApp extends ApplicationV2 {
      static DEFAULT_OPTIONS = {
        id: `${ID}-timers`,
        classes: ["acm-timers"],
        window: { title: "Timers", icon: "fa-solid fa-hourglass-half", resizable: true, contentClasses: ["standard-form"] },
        position: { width: 420, height: "auto" },
      };
      async _renderHTML() {
        return windowHTML();
      }
      _replaceHTML(html, content) {
        const at = content.querySelector(".acm-list")?.scrollTop ?? 0,
          had = content.contains(content.ownerDocument.activeElement) ? content.ownerDocument.activeElement.dataset : null;
        content.innerHTML = html;
        content.querySelector(".acm-list").scrollTop = at;
        wire(content);
        footer(content);
        /* the keyboard stays on the control it was on */
        if (had?.acm)
          [...content.querySelectorAll("[data-acm]")].find(b => ["acm", "actor", "id"].every(k => b.dataset[k] === had[k]))?.focus({ preventScroll: true });
      }
      _onFirstRender(context, options) {
        super._onFirstRender(context, options);
        this.#fit();
        settle(this, { key: "timers", first: besideTools() });
      }
      _onPosition(position) {
        super._onPosition(position);
        this.#fit();
      }
      /* as tall as its list, up to a limit, until the person sizes it */
      #fit() {
        this.element?.classList.toggle("acm-auto", this.position.height === "auto");
      }
    }
    app = new TimersApp();
  }
  app.render({ force: true });
  return app;
}

const everyone = () => !!game.settings.get(ID, "timersEveryone");
const iconButton = (what, icon, words, data = "") =>
  `<button type="button" class="icon fa-solid ${icon}" data-acm="${what}" ${data} data-tooltip="${words}" aria-label="${words}"></button>`;

/** A timer's words, its name standing out. */
const rowHTML = r => (r.words.startsWith(`${r.name}:`) ? `<strong>${esc(r.name)}</strong>${esc(r.words.slice(r.name.length))}` : esc(r.words));

/** One creature: its picture and name, then a row for each timer and each hold. */
function creatureHTML(c) {
  const who = `data-actor="${esc(c.uuid)}"`;
  const timers = c.timers.map(
    r => `<div class="acm-row acm-timer" data-id="${r.id}" data-kind="${r.kind}"><img src="${esc(r.img)}" alt=""><span>${rowHTML(r)}</span>
      ${iconButton("open", "fa-pen-to-square", "Open its sheet", `${who} data-id="${r.id}"`)}${iconButton("remove", "fa-trash", "End it now", `${who} data-id="${r.id}"`)}</div>`
  );
  const holds = (c.holds ?? []).map(h => `<div class="acm-row acm-hold"><i class="fa-solid fa-lock"></i><span>${esc(h)}</span></div>`);
  return `<section class="acm-creature" ${who}><img class="acm-face" src="${esc(c.img)}" alt=""><div class="acm-what">
    <div class="acm-row"><strong>${esc(c.name)}</strong>${iconButton("add", "fa-plus", "Add a timed condition", who)}</div>${timers.join("")}${holds.join("")}</div></section>`;
}

/** The window: the creatures with something running (or everyone), and a footer that stays. */
function windowHTML() {
  const all = timerList(),
    list = listed(all, everyone());
  const none = everyone()
    ? `<p>No creatures here: no party members and no tokens on this scene.</p>`
    : `<p>No timers running.</p><p class="hint">Select a token, then drop a condition, a poison or a disease here (a poison or disease counts as a failed save).</p>`;
  return `<div class="acm-list">${list.length ? list.map(creatureHTML).join("") : `<div class="acm-none">${none}</div>`}</div>
    <div class="acm-foot"><div class="acm-status"><label class="checkbox" data-tooltip="Also list the creatures with no timer"><input type="checkbox" data-acm="everyone" ${everyone() ? "checked" : ""}> Show everyone</label>
      <span class="hint">${game.combat?.started ? `Round ${game.combat.round}` : "Out of combat: by the world clock"}</span></div>
      <footer class="form-footer"><p class="hint acm-for">Select a token first</p><button type="button" class="acm-main" data-acm="add-selected"><i class="fa-solid fa-plus"></i> <span></span></button></footer></div>`;
}

const selected = () => (canvas?.tokens?.controlled ?? []).map(t => t.document).filter(t => t?.actor);
/** The footer's button and whom it is for, as tokens are selected. */
function footer(root = app?.element) {
  const b = root?.querySelector?.('[data-acm="add-selected"]');
  if (!b) return;
  const list = selected();
  b.disabled = !list.length;
  root.querySelector(".acm-for").hidden = !!list.length;
  const words = `Add a timed condition${!list.length ? "" : ` to ${list.length === 1 ? list[0].name : `${list.length} tokens`}`}`;
  b.querySelector("span").textContent = words;
  /* the whole name when it is cut short, and what else the list takes */
  b.dataset.tooltip = esc(`${list.length ? words : "Select a token first"}. You can also drop a condition, a poison or a disease ${list.length ? "here or " : ""}on a creature's row; a poison or disease counts as a failed save.`);
}

const wired = new WeakSet();
/** The window's clicks and drops, listened for once on its content (its rows are redrawn under it). */
function wire(root) {
  if (wired.has(root)) return;
  wired.add(root);
  root.addEventListener("click", async ev => {
    const b = ev.target.closest("button[data-acm]");
    if (!b) return;
    ev.preventDefault();
    if (ev.detail > 1) return; /* a double-click is one press: the second would open a second form, or end the timer that moved up under it */
    const what = b.dataset.acm;
    if (what === "add-selected") return openTool();
    const actor = await creatureOf(b.dataset.actor);
    if (!actor) return gone();
    if (what === "add") return openTool({ tokens: [actor] });
    const item = actor?.items?.get(b.dataset.id);
    if (!item) return refresh();
    if (what === "open") return item.sheet?.render(true);
    if (what === "remove") {
      b.disabled = true;
      await item.delete().catch(e => console.warn(`${ID} | timers`, e));
      refresh();
    }
  });
  root.addEventListener("change", async ev => {
    if (ev.target.dataset.acm !== "everyone") return;
    await game.settings.set(ID, "timersEveryone", ev.target.checked);
    app.render();
  });
  /* the creature of a row, or null: it may have been deleted since the row was drawn (0.14.6) */
  const creatureOf = async uuid => {
    const a = uuid ? await fromUuid(uuid).catch(() => null) : null;
    return stillHere(a) ? a : null;
  };
  const gone = () => {
    ui.notifications?.warn(GONE);
    refresh();
  };
  /* a drop goes to the creature under it, else to the selected tokens */
  const over = at => {
    for (const el of root.querySelectorAll(".acm-over")) if (el !== at) el.classList.remove("acm-over");
    at?.classList.add("acm-over");
  };
  root.addEventListener("dragover", ev => {
    ev.preventDefault();
    over(ev.target.closest(".acm-creature") ?? root.querySelector(".acm-list"));
  });
  root.addEventListener("dragleave", ev => {
    if (!root.contains(ev.relatedTarget)) over(null);
  });
  root.addEventListener("drop", async ev => {
    ev.preventDefault();
    over(null);
    const row = ev.target.closest(".acm-creature"),
      tokens = row ? null : selected(),
      got = await dropped(ev);
    if (!got) return ui.notifications?.warn("Drop a condition, or a poison or disease (from the compendium or a sheet).");
    const targets = row ? [await creatureOf(row.dataset.actor)] : tokens;
    if (row && !targets[0]) return gone();
    if (!targets.length) return ui.notifications?.warn("Select a token first, or drop it on a creature's row.");
    if (got.poison) {
      /* 0.6.0: as a failed save, through the API (the module's queue and the setting) */
      if (!isActiveGM()) return ui.notifications?.warn("Only the active GM's page puts an affliction on.");
      if (!afflictOn()) return ui.notifications?.warn("Afflictions are switched off in the module's settings.");
      /* dropped beside the rows it goes to whatever is selected, at once: asked first */
      const who = new Map(targets.map(t => [(t.actor ?? t).uuid, { actor: t.actor ?? t, name: t.name }]));
      if (!row && !(await sureOf(got.poison, [...who.values()]))) return;
      if (!isActiveGM() || !afflictOn()) return ui.notifications?.warn("Only the active GM's page puts an affliction on, and only with afflictions switched on.");
      await forEach(who.values(), a => game.modules.get(ID).api.afflict(a, got.poison, { degree: 1 }));
      return;
    }
    openTool({ tokens: targets, slug: got.condition.slug, value: got.condition.value });
  });
}

/** Whether the GM means the selected tokens for a poison or disease that was dropped on no creature's row. */
const sureOf = async (item, targets) =>
  (await foundry.applications.api.DialogV2.wait({
    classes: ["acm-form"],
    window: { title: item.name, icon: "fa-solid fa-skull-crossbones" },
    content: `<p>Afflict <strong>${esc(targets.map(t => t.name).join(", "))}</strong> with ${esc(item.name)}, as a failed save?</p>`,
    /* Enter presses Cancel: an Enter meant for the chat poisons nobody */
    buttons: [
      { action: "no", label: "Cancel", default: true },
      { action: "yes", label: "Afflict", icon: "fa-solid fa-check", class: "acm-main" },
    ],
    rejectClose: false,
    render: (_event, dialog) => settle(dialog, { first: besideList() }),
  })) === "yes";

/** What was dropped: { poison } (a poison, disease or ability with stages), { condition: { slug, value } } (its value when it comes from a
    sheet), or null. The drop's data is read before anything is waited for: the browser empties it afterwards. */
async function dropped(ev) {
  let data = null;
  try {
    data = (foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor).getDragEventData(ev);
  } catch {
    return null;
  }
  if (data?.type !== "Item" || !data.uuid) return null;
  const item = await fromUuid(data.uuid).catch(() => null);
  if (!item) return null;
  if (item.type === "condition") return conditionOf(item.slug) ? { condition: { slug: item.slug, value: item.value ?? 1 } } : null;
  const traits = item.system?.traits?.value ?? [];
  return isAfflictionItem(traits, parseAffliction(item.system?.description?.value, { traits })) ? { poison: item } : null;
}

const refresh = foundry.utils.debounce(() => {
  if (app?.rendered) app.render();
}, 250);

/** PF2e Toolbelt's Condition Manager is switched off for every user (cm-0: this tool replaces it, so the two never both answer one
    drop). Active GM only; once per load, while the setting asks for it. */
export async function switchOffToolbelt() {
  if (!isActiveGM() || !game.modules.get(TOOLBELT)?.active) return 0;
  let n = 0;
  const was = { ...(game.settings.get(ID, "toolbeltWas") ?? {}) };
  for (const s of game.settings.storage.get("user")?.contents ?? [...(game.settings.storage.get("user") ?? [])]) {
    if (s?.key !== TB_KEY) continue;
    let v = s.value;
    try {
      if (typeof v === "string") v = JSON.parse(v);
    } catch {
      /* keep */
    }
    if (v === true) {
      await s.update({ value: "false" });
      const uid = userOf(s);
      if (uid) was[uid] = true;
      n++;
    }
  }
  if (n) {
    await game.settings.set(ID, "toolbeltWas", was);
    console.log(`${ID} | switched PF2e Toolbelt's Condition Manager off for ${n} user(s)`);
  }
  return n;
}

/* a user setting's user, as an id (the field may read as a document: review 0.13.6, finding 3) */
const userOf = s => {
  const u = s?._source?.user ?? s?.user;
  return typeof u === "string" ? u : (u?.id ?? null);
};
/** Code review CMS-6 (0.13.6): the setting switched off again puts back each user's Toolbelt Condition Manager this module switched off
    (remembered in the world setting `toolbeltWas`, as Workbench's are): each such user whose setting is off is switched on, even
    one who switched it off again by hand since. Active GM, and only while Toolbelt is on (the memory is kept until then). */
export async function putBackToolbelt() {
  if (!isActiveGM() || !game.modules.get(TOOLBELT)?.active) return 0;
  const was = { ...(game.settings.get(ID, "toolbeltWas") ?? {}) };
  if (!Object.keys(was).length) return 0;
  let n = 0;
  for (const s of game.settings.storage.get("user")?.contents ?? [...(game.settings.storage.get("user") ?? [])]) {
    if (s?.key !== TB_KEY || !was[userOf(s)]) continue;
    let v = s.value;
    try {
      if (typeof v === "string") v = JSON.parse(v);
    } catch {
      /* keep */
    }
    if (v === false) {
      await s.update({ value: "true" });
      n++;
    }
  }
  await game.settings.set(ID, "toolbeltWas", {});
  if (n) console.log(`${ID} | put PF2e Toolbelt's Condition Manager back on for ${n} user(s)`);
  return n;
}

/** The left toolbar's Timers button (GMs): with the fight tools (Encounter Builder's group), else in the token controls. */
export function timersTool(controls) {
  if (!game.user.isGM) return;
  const fights = controls.encounters?.tools ? controls.encounters : null,
    group = fights ?? controls.tokens ?? controls.token;
  if (!group?.tools) return;
  group.tools[`${ID}-timers`] = {
    name: `${ID}-timers`,
    title: "Timers",
    icon: "fa-solid fa-hourglass-half",
    button: true,
    order: fights ? 3 : 90,
    visible: true,
    onChange: () => {
      openTimers();
    },
  };
}

/** Wire the hooks (main.mjs, at init). */
export function timerHooks() {
  for (const h of [
    "createItem",
    "updateItem",
    "deleteItem",
    "updateWorldTime",
    "updateCombat",
    "deleteCombat",
    "createCombatant",
    "deleteCombatant",
    "canvasReady",
    "createToken",
    "deleteToken",
    "deleteActor",
  ])
    Hooks.on(h, () => {
      refresh();
    });
  /* a hold (kept on the creature after its effect is made), a new name or picture, the party's members (0.14.6); not every move or Hit Point */
  const shows = ch => !!ch?.flags?.[ID] || ["name", "img", "texture", "actorId"].some(k => k in (ch ?? {})) || !!ch?.system?.details?.members;
  for (const h of ["updateActor", "updateToken"])
    Hooks.on(h, (_doc, ch) => {
      if (shows(ch)) refresh();
    });
  Hooks.on("preCreateItem", ownTurnTime);
  Hooks.on("controlToken", foundry.utils.debounce(() => footer(), 50));
  Hooks.on("deleteCombat", combat => {
    if (isActiveGM()) later(() => encounterOver(combat));
  });
  /* from setup: Encounter Builder's group is there by then, whichever module loads first */
  Hooks.once("setup", () => {
    Hooks.on("getSceneControlButtons", controls => {
      timersTool(controls);
    });
  });
  Hooks.on("renderTokenHUD", (hud, html) => {
    const token = hud.object?.document ?? hud.document;
    if (!token?.actor?.isOwner) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const col = root?.querySelector(".col.left") ?? root?.querySelector(".col");
    if (!col) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = `control-icon ${ID}-timed`; /* no data-action: the HUD would look for a handler */
    b.dataset.tooltip = "Timed condition";
    b.setAttribute("aria-label", "Timed condition");
    b.innerHTML = `<i class="fa-solid fa-hourglass-half"></i>`;
    b.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      const sel = canvas.tokens.controlled.map(t => t.document);
      /* clear of the token and the buttons round it */
      const parts = [root, ...root.querySelectorAll(".col")].map(e => e.getBoundingClientRect()).filter(r => r.width),
        card = {
          left: Math.min(...parts.map(r => r.left)),
          right: Math.max(...parts.map(r => r.right)),
          top: Math.min(...parts.map(r => r.top)),
          bottom: Math.max(...parts.map(r => r.bottom)),
        };
      openTool({ tokens: sel.some(t => t.id === token.id) ? sel : [token], beside: { card, button: b.getBoundingClientRect(), right: true, clear: true } });
    });
    col.appendChild(b);
  });
}
