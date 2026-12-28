/* Conditions from a creature's ability with no save, that add up and fade by themselves (0.14.2, part 4: Steal Shadow and its kind),
   and the fading of any condition that keeps a fade record (a save's result read by spellsaves.mjs: "This condition value decreases by 1
   every 24 hours"). Automatic work runs on the active GM's page. */
import { ID, handedOver, nameHidden } from "./effect.mjs";
import { askUndo, button, drainCount, esc, giveBack, isActiveGM, later, tokenOf, undoFor, undoOnce, tellAsker } from "./shared.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { isCastCard } from "./logic.mjs";
import { serverNow } from "./clock.mjs";
import { readAbilityCond, cumulate, fadeRecord, fadeStep, abilityWords, fadeWords } from "./abilitycondlogic.mjs";
import { CARD_LINE } from "./ui.mjs";

export const abilityCondsOn = () => {
  try {
    return game.settings.get(ID, "abilityConditions");
  } catch {
    return false;
  }
};

/** Is this card a creature's ability used from its sheet whose text gives a condition that adds up or fades, with no save (Steal
    Shadow)? Answers { read, item } or null. A card the Encounter Runner made stays its own unless it hands this job over. */
export function abilityCardKind(message) {
  if (!abilityCondsOn() || !message || isCastCard(message)) return null;
  const o = message.flags?.pf2e?.origin;
  if (!o || o.type !== "action" || message.flags?.pf2e?.context || message.flags?.[ID]?.abilityCond) return null;
  if (message.flags?.[ID]?.handled ? !handedOver(message, "abilityConditions") : ownedElsewhere(message)) return null;
  const item = message.item;
  if (!item || !["action", "reaction", "free"].includes(item.system?.actionType?.value)) return null;
  const read = readAbilityCond(item.system?.description?.value ?? "");
  return read ? { read, item } : null;
}

/** The creature's last Strike before this card (within 2 minutes and 30 cards): { target: token uuid, outcome } or null. */
function lastStrike(message) {
  const list = game.messages.contents,
    at = list.findIndex(m => m.id === message.id),
    tok = message.speaker?.token,
    act = message.speaker?.actor,
    when = message._stats?.createdTime ?? serverNow();
  for (let k = (at < 0 ? list.length : at) - 1, n = 0; k >= 0 && n < 30; k--, n++) {
    const m = list[k],
      ctx = m.flags?.pf2e?.context;
    if (when - (m._stats?.createdTime ?? 0) > 120000) break;
    if (ctx?.type !== "attack-roll") continue;
    if (tok ? m.speaker?.token !== tok : m.speaker?.actor !== act) continue;
    const t = ctx.target?.token ?? null;
    /* 0.14.14: an image took the hit, or made a hit of a critical */
    const image = m.flags?.[ID]?.mirror,
      why = image && !image.undone ? image.why : null;
    return { target: t, outcome: why === "image" ? "failure" : why === "crit" ? "success" : (ctx.outcome ?? null) };
  }
  return null;
}

/** Put what the ability gives on its target (active GM, queued). */
export async function handleAbility(message, kind = abilityCardKind(message)) {
  if (!isActiveGM() || !kind || message.flags?.[ID]?.abilityCond) return null;
  const { read, item } = kind;
  const rec = { source: item.name, slug: read.slug, cum: read.cum, fade: read.fade, rest: read.rest, gm: [], undone: false };
  const stamped = message.flags?.[ID]?.targets ?? [];
  const strike = lastStrike(message);
  const uuid = stamped.length === 1 ? stamped[0] : stamped.length ? null : (strike?.target ?? null);
  const tok = uuid ? await fromUuid(uuid).catch(() => null) : null,
    target = tok?.actor ?? null;
  if (!target) {
    rec.none = stamped.length > 1 ? "more than one creature targeted" : "no creature targeted, and no Strike before it";
    await message.update({ [`flags.${ID}.abilityCond`]: rec });
    return rec;
  }
  rec.actor = target.uuid;
  rec.token = tok.uuid;
  rec.name = nameHidden(tok) ? "A creature" : (tok.name ?? target.name);
  rec.hidden = !!tok.hidden;
  const same = !!strike && strike.target === tok.uuid;
  if (read.needsHit && same && /failure/i.test(String(strike.outcome ?? ""))) {
    rec.missed = true;
    await message.update({ [`flags.${ID}.abilityCond`]: rec });
    return rec;
  }
  const crit = same && strike.outcome === "criticalSuccess" && read.crit != null;
  if (read.crit != null && !same) rec.gm.push(`no Strike at ${rec.name} found before it, so its critical hit value (${read.crit}) wasn't judged`);
  else if (read.needsHit && !same) rec.gm.push(`no Strike at ${rec.name} found before it, so the hit it needs wasn't checked`); /* review 11 */
  const value = crit ? read.crit : read.value;
  rec.crit = crit;
  if ((target.attributes?.immunities ?? []).some(i => i.type === read.slug)) {
    rec.immune = true;
    await message.update({ [`flags.${ID}.abilityCond`]: rec });
    return rec;
  }
  const copies = (target.itemTypes?.condition ?? []).filter(c => c.slug === read.slug);
  const base = copies.find(c => !c.flags?.pf2e?.grantedBy?.id && !c.isLocked) ?? null;
  const fadeWas = base?.flags?.[ID]?.fade ?? null;
  /* review 8: a timed or granted copy counts too (PF2e shows the highest), so "adds to any" adds to it */
  const had = copies.reduce((m, c) => Math.max(m, Number(c.value ?? 1) || 1), 0);
  const res = cumulate({ had, rec: fadeWas, value, cum: read.cum, source: item.name });
  /* review 9: a use that doesn't fade keeps another source's fade record */
  const fade = !read.fade && fadeWas && fadeWas.source !== item.name ? fadeWas : fadeRecord({
    source: item.name,
    value: res.S,
    other: res.O,
    every: read.fade?.every ?? null,
    once: !!read.fade?.once,
    now: game.time.worldTime,
    next: fadeWas?.source === item.name && fadeWas?.next ? fadeWas.next : null,
  });
  rec.from = had;
  rec.to = res.to;
  if (base) {
    const { took } = await drainCount(target, () => base.update({ "system.value.value": Math.max(res.to, had), [`flags.${ID}.fade`]: fade }));
    if (took) rec.took = took; /* 0.14.4: the hit points drained took, for the Undo */
    rec.item = base.id;
    rec.fadeWas = fadeWas;
  } else {
    const src = game.pf2e.ConditionManager.getCondition(read.slug)?.toObject();
    if (!src) {
      rec.none = `${read.slug}: not a condition PF2e knows`;
      delete rec.to;
    } else {
      src.system.value.value = res.to;
      src.flags = { ...(src.flags ?? {}), [ID]: { fade } };
      const { out, took } = await drainCount(target, () => target.createEmbeddedDocuments("Item", [src])),
        [made] = out;
      if (took) rec.took = took;
      rec.made = made?.id ?? null;
      rec.item = made?.id ?? null;
    }
  }
  const now = rec.item ? target.items.get(rec.item) : null;
  if (now) rec.to = Number(now.value ?? rec.to); /* a creature's own rule (Bravery) may have lowered it as it arrived */
  await message.update({ [`flags.${ID}.abilityCond`]: rec });
  return rec;
}

/** 0.14.4: an Undo that finds the condition changed since says so (as Retch's does). */
function changed(slug) {
  tellAsker(`${String(slug ?? "The condition").replace(/-/g, " ")}: changed since this card, so not put back: set it by hand.`);
  return false;
}

/** The GM's Undo of a use: the value it had (and its fade record), or the condition it made taken off. */
export async function undoAbility(message) {
  return undoOnce(message, "abilityCond", async rec => {
    const a = rec.actor ? await fromUuid(rec.actor).catch(() => null) : null;
    const it = a?.items.get(rec.item);
    if (!a || !it || Number(it.value) !== Number(rec.to)) return changed(rec.slug);
    if (rec.made) await a.deleteEmbeddedDocuments("Item", [rec.made]);
    else
      await it.update({
        "system.value.value": rec.from,
        [`flags.${ID}.fade`]: rec.fadeWas ? rec.fadeWas : new foundry.data.operators.ForcedDeletion(),
      });
    await giveBack(a, rec.took ?? 0);
  });
}
undoFor("abilityCond", undoAbility);

/* ---------- fading ---------- */

/** Every creature in the world and on its scenes (unlinked tokens have their own copy). */
/* review 7: only creatures whose conditions carry a fade record; an unlinked token's own copy is read from its delta's source first, so
   no synthetic actor is built for the many that have none */
const hasFade = items => (items ?? []).some(i => i?.type === "condition" && i.flags?.[ID]?.fade);
function everyActor() {
  const out = new Set((game.actors?.contents ?? []).filter(a => hasFade(a._source?.items)));
  for (const s of game.scenes ?? [])
    for (const t of s.tokens ?? []) if (!t.actorLink && hasFade(t.delta?._source?.items) && t.actor) out.add(t.actor);
  return [...out];
}
let ticking = null,
  again = false;

/** At a change of the world clock: every condition with a fade record that is due drops (active GM, queued), with a card and Undo. */
export async function fadeTick() {
  if (!isActiveGM() || !abilityCondsOn()) return 0;
  /* review 7: one tick at a time; a clock change during one runs one more after it */
  if (ticking) {
    again = true;
    return ticking;
  }
  let n = 0;
  try {
    do {
      again = false;
      ticking = fadeOnce();
      n += await ticking;
    } while (again);
  } finally {
    ticking = null;
  }
  return n;
}

async function fadeOnce() {
  const now = game.time.worldTime;
  let n = 0;
  for (const a of everyActor())
    for (const c of [...(a.itemTypes?.condition ?? [])]) {
      const rec = c.flags?.[ID]?.fade;
      /* review 16: a clock set back moves the next drop back with it (never more than one period away) */
      if (rec?.every && Number(rec.next) > now + rec.every) {
        await c.update({ [`flags.${ID}.fade.next`]: now + rec.every });
        continue;
      }
      const st = fadeStep(rec, now);
      if (!st) continue;
      /* review 2: it drops only by what this source's share drops (a raise from elsewhere since is kept) */
      const from = Number(c.value ?? 1) || 1,
        drop = Math.max(rec.S ?? 0, rec.O ?? 0) - st.to,
        to = Math.max(0, Math.min(from, from - drop));
      const kept = c.toObject();
      if (to <= 0) await a.deleteEmbeddedDocuments("Item", [c.id]);
      else
        await c.update({
          "system.value.value": to,
          [`flags.${ID}.fade`]: st.done ? new foundry.data.operators.ForcedDeletion() : { ...rec, S: st.S, next: st.next },
        });
      if (to === from) continue; /* lowered meanwhile by something else: only the record moves */
      n++;
      const tok = tokenOf(a),
        name = tok && nameHidden(tok) ? "A creature" : (tok?.name ?? a.name);
      const whisper = game.users.filter(u => u.isGM || (!tok?.hidden && a.testUserPermission?.(u, "OWNER"))).map(u => u.id);
      await ChatMessage.implementation.create({
        speaker: ChatMessage.implementation.getSpeaker({ actor: a, token: tok }),
        whisper,
        content: `<p>${esc(fadeWords({ name, slug: c.slug, source: rec.source, from, to, periods: st.periods, every: rec.every })[0])}</p>`,
        flags: {
          [ID]: {
            handled: true,
            faded: { actor: a.uuid, item: c.id, kept, from, to, name, slug: c.slug, source: rec.source, periods: st.periods, every: rec.every, undone: false },
          },
        },
      });
    }
  return n;
}

/* review 1: the record put back starts its period again from now, or the next clock change drops it at once */
const restart = f => (f ? { ...f, next: f.every ? game.time.worldTime + f.every : f.next } : null);

/** The GM's Undo of a fade: the condition back as it was, with its record. */
export async function undoFade(message) {
  return undoOnce(message, "faded", async rec => {
    const a = await fromUuid(rec.actor).catch(() => null);
    if (!a) return changed(rec.slug);
    const it = a.items.get(rec.item);
    if (it) {
      if (Number(it.value) !== Number(rec.to)) return changed(rec.slug);
      await it.update(
        { "system.value.value": rec.from, [`flags.${ID}.fade`]: restart(rec.kept?.flags?.[ID]?.fade) ?? new foundry.data.operators.ForcedDeletion() },
        { [ID]: { raw: true } } /* 0.14.4: as every Undo's write */
      );
    } else {
      const kept = foundry.utils.deepClone(rec.kept);
      if (kept.flags?.[ID]?.fade) kept.flags[ID].fade = restart(kept.flags[ID].fade);
      await a.createEmbeddedDocuments("Item", [kept], { keepId: true, [ID]: { raw: true } });
    }
  });
}
undoFor("faded", undoFade);

/* ---------- the cards ---------- */

function box(lines) {
  const b = document.createElement("div");
  b.className = "acm-ability";
  b.style.cssText = CARD_LINE;
  for (const l of lines) {
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = l;
    b.append(p);
  }
  return b;
}

export function renderAbility(message, html) {
  const rec = message?.flags?.[ID]?.abilityCond,
    fd = message?.flags?.[ID]?.faded;
  if ((!rec && !fd) || !html?.querySelector) return;
  html.querySelector(".acm-ability")?.remove();
  const gm = game.user.isGM;
  if (fd) {
    /* the fade card's own text is its content; only the Undo and the undone mark here */
    const b = box(fd.undone ? ["(Undone by the GM.)"] : []);
    if (gm && !fd.undone) b.append(button("Undo", () => askUndo(message, "faded"), { what: "fade" }));
    if (b.childElementCount) (html.querySelector(".message-content") ?? html).append(b);
    return;
  }
  const lines = rec.hidden && !gm ? [] : abilityWords(rec, { gm });
  const b = box(lines);
  if (gm && !rec.undone && rec.item && rec.to > rec.from) b.append(button("Undo", () => askUndo(message, "abilityCond"), { what: "ability" }));
  if (!b.childElementCount) return;
  const content = html.querySelector(".message-content");
  if (content) content.after(b);
  else html.append(b);
}

/** Wire the hooks (main.mjs, at init). */
export function abilityHooks() {
  Hooks.on("createChatMessage", m => {
    if (!isActiveGM()) return;
    let kind = null;
    try {
      kind = abilityCardKind(m);
    } catch (e) {
      console.error(`${ID} | ability conditions`, e);
    }
    if (kind) later(() => handleAbility(m, kind), "ability conditions");
  });
  Hooks.on("updateWorldTime", () => {
    if (isActiveGM() && abilityCondsOn()) later(() => fadeTick(), "fade");
  });
  Hooks.once("ready", () => {
    if (isActiveGM() && abilityCondsOn()) later(() => fadeTick(), "fade");
  });
}
