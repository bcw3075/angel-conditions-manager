/* Timers and the timed-condition tool (0.5.0): the GM's Timers list of every timed effect and affliction on the party and the
   scene's creatures, and the tool that puts a condition on for a time (replacing PF2e Toolbelt's Condition Manager, which is
   switched off for every user). */
import { ID, nameHidden } from "./effect.mjs";
import { actorsAround, esc, isActiveGM, later } from "./shared.mjs";
import { afflictionOf, afflictOn } from "./afflict.mjs";
import { parseAffliction, isAfflictionItem } from "./afflictlogic.mjs";
import { holdFromTool, holdLines, holdsSettingOn } from "./sources.mjs";
import { UNITS, EXPIRIES, NOT_TIMED, counted, cleanDuration, timedEffectData, isTimer, sortTimers, rowWords, roundsFromHere } from "./timerlogic.mjs";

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

let toolCount = 0;
/** The timed-condition window. tokens: the token documents (or actors) it is for; slug: the condition picked already (a drop). */
export async function openTool({ tokens = null, slug = null, value = 1 } = {}) {
  let list = (tokens ?? canvas?.tokens?.controlled?.map(t => t.document) ?? [])
    .map(t => (t?.actor ? t : (t?.document ?? t)))
    .filter(t => t?.actor || t?.isOwner);
  const actors = [...new Map(list.map(t => [(t.actor ?? t).uuid, t.actor ?? t])).values()].filter(a => game.user.isGM || a.isOwner);
  if (!actors.length) {
    ui.notifications?.warn("Select a token first (or drop a condition on a creature in the Timers list).");
    return null;
  }
  const conds = conditionList();
  const combat = game.combat,
    current = combat?.combatant ?? null;
  const originOpts = [`<option value="">Nobody else (its own turn)</option>`].concat(
    (combat?.combatants?.contents ?? [])
      .filter(c => c.actor)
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
  const content = `<p>For: <strong>${esc(actors.map(a => a.token?.name ?? a.getActiveTokens?.()?.[0]?.name ?? a.name).join(", "))}</strong></p>
    <div class="form-group"><label>Condition</label><select name="slug">${conds.map(c => `<option value="${c.slug}" ${c.slug === slug ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>
    <div class="form-group"><label>Value</label><input type="number" name="value" min="1" max="20" value="${Math.max(1, Number(value) || 1)}"><p class="hint">For a condition with a value (frightened 2, sickened 1); ignored otherwise. Empty for "stunned for 1 round", with no value: it loses all its actions until the time is up.</p></div>
    <div class="form-group"><label>Lasts</label><input type="number" name="dvalue" min="1" value="1" style="flex:0 0 4em"><select name="unit">${opt(UNITS, "rounds", unitWords)}</select><p class="hint">"Until removed" and "until the encounter ends" take no number and no ending.</p></div>
    <div class="form-group"><label>Ends</label><select name="expiry">${opt(EXPIRIES, "turn-start", expWords)}</select></div>
    <div class="form-group"><label>Whose turn</label><select name="origin">${originOpts.join("")}</select><p class="hint">Rounds end on this creature's turn.</p></div>
    <div class="form-group"><label>Source</label><input type="text" name="source" placeholder="What caused it (optional)"></div>
    <div class="form-group"><label>DC</label><input type="number" name="dc" min="1" max="60" placeholder="optional" style="flex:0 0 5em"><select name="stat"><option value="fortitude">Fortitude</option><option value="reflex">Reflex</option><option value="will">Will</option></select><p class="hint">Sickened's Retch is always Fortitude.</p></div>
    <div class="form-group"><label>Label</label><input type="text" name="label" placeholder="Effect: (condition)"></div>
    ${
      game.user.isGM && holdsSettingOn()
        ? `<div class="form-group"><label>Can't go below</label><input type="number" name="floor" min="0" max="20" placeholder="no floor" style="flex:0 0 5em"><p class="hint">A floor while this lasts (Dirge of Doom's "can't reduce its frightened value below 1").</p></div>
    <div class="form-group"><label>Can't be lowered</label><input type="checkbox" name="lock"><p class="hint">Nothing lowers or removes it while this lasts (Raise Dead's week).</p></div>
    <div class="form-group"><label>Doesn't drop by itself</label><input type="checkbox" name="steady"><p class="hint">Frightened doesn't go down at the end of its turns while this lasts.</p></div>`
        : ""
    }
    ${game.user.isGM ? `<div class="form-group"><label>Hide from players</label><input type="checkbox" name="hidden"><p class="hint">Hides the effect's name and the DC card; the condition itself still shows.</p></div>` : ""}`;
  const n = ++toolCount;
  const data = await foundry.applications.api.DialogV2.input({
    id: `${ID}-tool-${n}`,
    window: { title: "Timed condition", icon: "fa-solid fa-hourglass-half" },
    position: { width: 440 },
    content,
    ok: { label: "Put it on", icon: "fa-solid fa-check" },
    rejectClose: false,
  }).catch(() => null);
  if (!data?.slug) return null;
  const originCombatant = data.origin ? combat?.combatants?.get(data.origin) : null;
  const duration = cleanDuration({ value: data.dvalue, unit: data.unit, expiry: data.expiry });
  const made = [];
  for (const a of actors) {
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
      rules: { whole: data.value == null || data.value === "" },
    });
    if (e) made.push(e);
    /* 0.13.0 (cm-11: a hand-placed condition is plain; the GM gives it a hold here when it matters) */
    if (e && game.user.isGM && (Number(data.floor) > 0 || data.lock || data.steady))
      await holdFromTool(a, e, { slug: data.slug, floor: data.floor, lock: !!data.lock, steady: !!data.steady, source: data.source }).catch(
        err => console.error(`${ID} | holds`, err)
      );
  }
  return made;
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
        classes: [`${ID}-timers`],
        window: { title: "Timers", icon: "fa-solid fa-hourglass-half", resizable: true },
        position: { width: 520, height: 560 },
      };
      async _renderHTML() {
        return listHTML();
      }
      _replaceHTML(html, content) {
        content.innerHTML = html;
        wire(content);
      }
    }
    app = new TimersApp();
  }
  app.render({ force: true });
  return app;
}

function listHTML() {
  const list = timerList();
  const head = `<div class="acm-bar" style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
      <button type="button" data-acm="add-selected" style="flex:0 0 auto;width:auto;padding:0 10px;"><i class="fa-solid fa-plus"></i> Timed condition for the selected tokens</button>
      <span style="opacity:.7;font-size:12px;">${game.combat?.started ? `Round ${game.combat.round}` : "Out of combat: by the world clock"}</span></div>
      <p style="margin:0 0 6px;font-size:12px;opacity:.75;">Drop a condition on a creature to give it a timed one, or a poison or disease to afflict it (as a failed save).</p>`;
  if (!list.length) return `<div style="padding:6px;">${head}<p>No creatures here: no party members and no tokens on this scene.</p></div>`;
  const body = list
    .map(
      c => `<section class="acm-creature" data-actor="${esc(c.uuid)}" style="border:1px solid var(--color-border-light-2,#7a7971);border-radius:4px;margin:0 0 6px;padding:4px 6px;">
      <header style="display:flex;align-items:center;gap:6px;"><img src="${esc(c.img)}" width="24" height="24" style="border:none;flex:0 0 24px;"><strong style="flex:1 1 auto;">${esc(c.name)}</strong>
        <button type="button" data-acm="add" data-actor="${esc(c.uuid)}" title="Timed condition" style="flex:0 0 auto;width:auto;padding:0 8px;line-height:20px;"><i class="fa-solid fa-hourglass-half"></i> Add</button></header>
      ${
        c.timers.length
          ? `<ul style="list-style:none;margin:4px 0 0;padding:0;">${c.timers
              .map(
                r => `<li class="acm-timer" data-id="${r.id}" data-kind="${r.kind}" style="display:flex;align-items:center;gap:6px;margin:2px 0;">
          <img src="${esc(r.img)}" width="18" height="18" style="border:none;flex:0 0 18px;"><span style="flex:1 1 auto;">${esc(r.words)}</span>
          <button type="button" data-acm="open" data-actor="${esc(c.uuid)}" data-id="${r.id}" title="Open" style="flex:0 0 auto;width:26px;line-height:20px;padding:0;"><i class="fa-solid fa-eye"></i></button>
          <button type="button" data-acm="remove" data-actor="${esc(c.uuid)}" data-id="${r.id}" title="End it now" style="flex:0 0 auto;width:26px;line-height:20px;padding:0;"><i class="fa-solid fa-trash"></i></button></li>`
              )
              .join("")}</ul>`
          : `<p style="margin:2px 0 0;opacity:.6;font-size:12px;">No timers</p>`
      }
      ${(c.holds ?? []).map(h => `<p class="acm-hold" style="margin:2px 0 0;font-size:12px;"><i class="fa-solid fa-lock"></i> ${esc(h)}</p>`).join("")}</section>`
    )
    .join("");
  return `<div style="padding:6px;">${head}${body}</div>`;
}

function wire(root) {
  root.querySelectorAll("[data-acm]").forEach(b =>
    b.addEventListener("click", async ev => {
      ev.preventDefault();
      const what = b.dataset.acm,
        actor = b.dataset.actor ? await fromUuid(b.dataset.actor) : null;
      if (what === "add-selected") return openTool();
      if (what === "add") return openTool({ tokens: [actor] });
      const item = actor?.items?.get(b.dataset.id);
      if (!item) return;
      if (what === "open") return item.sheet?.render(true);
      if (what === "remove") return item.delete();
    })
  );
  root.querySelectorAll(".acm-creature").forEach(s => {
    s.addEventListener("dragover", ev => {
      ev.preventDefault();
      s.style.outline = "2px solid var(--color-warm-2,#ee9b3a)";
    });
    s.addEventListener("dragleave", ev => {
      if (!s.contains(ev.relatedTarget)) s.style.outline = "";
    });
    s.addEventListener("drop", async ev => {
      ev.preventDefault();
      s.style.outline = "";
      const actor = await fromUuid(s.dataset.actor),
        poison = await droppedAffliction(ev);
      if (poison) {
        /* 0.6.0: as a failed save, through the API (the module's queue and the setting) */
        if (!isActiveGM()) return ui.notifications?.warn("Only the active GM's page puts an affliction on.");
        if (!afflictOn()) return ui.notifications?.warn("Afflictions are switched off in the module's settings.");
        return game.modules.get(ID).api.afflict(actor, poison, { degree: 1 });
      }
      const got = await droppedCondition(ev);
      if (!got) return ui.notifications?.warn("Drop a condition, or a poison or disease (from the compendium or a sheet).");
      openTool({ tokens: [await fromUuid(s.dataset.actor)], slug: got.slug, value: got.value });
    });
  });
}

/** A poison, disease or ability with stages dropped, or null. */
async function droppedAffliction(ev) {
  let data = null;
  try {
    data = (foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor).getDragEventData(ev);
  } catch {
    return null;
  }
  if (data?.type !== "Item" || !data.uuid) return null;
  const item = await fromUuid(data.uuid).catch(() => null),
    traits = item?.system?.traits?.value ?? [];
  return item && item.type !== "condition" && isAfflictionItem(traits, parseAffliction(item.system?.description?.value, { traits }))
    ? item
    : null;
}

/** The condition dropped ({ slug, value }: an Item by uuid, with its value when it comes from a sheet), or null. */
async function droppedCondition(ev) {
  let data = null;
  try {
    data = (foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor).getDragEventData(ev);
  } catch {
    return null;
  }
  if (data?.type !== "Item" || !data.uuid) return null;
  const item = await fromUuid(data.uuid).catch(() => null);
  return item?.type === "condition" && conditionOf(item.slug) ? { slug: item.slug, value: item.value ?? 1 } : null;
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
  ])
    Hooks.on(h, () => {
      refresh();
    });
  Hooks.on("deleteCombat", combat => {
    if (isActiveGM()) later(() => encounterOver(combat));
  });
  Hooks.on("getSceneControlButtons", controls => {
    if (!game.user.isGM) return;
    const tokens = controls.tokens ?? controls.token;
    if (!tokens?.tools) return;
    tokens.tools[`${ID}-timers`] = {
      name: `${ID}-timers`,
      title: "Timers (Conditions Manager)",
      icon: "fa-solid fa-hourglass-half",
      button: true,
      order: 90,
      visible: true,
      onChange: () => {
        openTimers();
      },
    };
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
      openTool({ tokens: sel.some(t => t.id === token.id) ? sel : [token] });
    });
    col.appendChild(b);
  });
}
