/* Bard Helper's gaps (0.12.1): when PF2e Bard Helper's composition card posts, put its effect on the allies in reach that it left out
   only for sharing no language with the bard (see bardgaplogic.mjs). Runs on the active GM's page. Bard Helper's later changes to its
   effects follow onto ours: a longer duration (a hero point's reroll, Martial Performance), the clean-up when the encounter ends, and a
   Fortissimo upgrade that takes the song off and puts it back on. */
import { ID, immuneTo, nameHidden } from "./effect.mjs";
import { askUndo, button, docSync, isActiveGM, later, undoFor, undoOnce } from "./shared.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { BH, BH_FLAG, optionValues, bhUnderstands, wronglyLeftOut, bhRange, songSide, gapWords } from "./bardgaplogic.mjs";
import { ageOf, madeAt, serverNow } from "./clock.mjs";

const sourceOf = e => e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? null;
const theirs = e => !!e?.flags?.[BH_FLAG]?.stamped && !e?.flags?.[ID]?.bardGap; /* Bard Helper's own, not our copy */
const ours = e => e?.flags?.[ID]?.bardGap ?? null;
const originActor = e => e?.system?.context?.origin?.actor ?? null;
const isDead = actor => !!actor?.isDead || (actor?.hitPoints?.value === 0 && actor?.hasCondition?.("dead"));
const pause = ms => new Promise(r => setTimeout(r, ms));

/** Bard Helper's composition and spellshape lists (its own data file), or empty lists when it can't be read. */
let lists = null;
async function bhLists() {
  if (lists) return lists;
  try {
    const m = await import(foundry.utils.getRoute(`modules/${BH}/scripts/data/supporteditems.mjs`));
    lists = { comps: m.supportedCompositions ?? [], shapes: m.supportedSpellshapes ?? [] };
  } catch (e) {
    console.warn(`${ID} | Bard Helper's compositions`, e);
    lists = { comps: [], shapes: [] };
  }
  return lists;
}
const songUuids = comp => new Set([comp.defaultEffectUuid, comp.fortissimoEffectUuid].filter(Boolean));

/** Is this Bard Helper's composition card (its spell card: the composition trait, no cast-a-spell option)? Answers the slug, or null. */
export function bardCardKind(message) {
  if (!game.modules.get(BH)?.active || !game.settings.get(ID, "buffs")) return null;
  const o = message?.flags?.pf2e?.origin;
  if (o?.type !== "spell") return null;
  const ro = o.rollOptions ?? [];
  if (ro.includes("origin:action:slug:cast-a-spell") || !ro.includes("origin:item:trait:composition")) return null;
  return optionValues(ro, "origin:item:slug:")[0] ?? null;
}

/** Every token of every scene, with its actor. */
const allTokens = () => game.scenes.contents.flatMap(s => s.tokens.contents).filter(t => t.actor);

/** Bard Helper's live effects from this song: on the scene's creatures, from the composition's effect, by this bard, made since `since`. */
function songEffects(scene, comp, bard, since = 0) {
  const uuids = songUuids(comp),
    out = [];
  for (const t of scene.tokens)
    for (const e of t.actor?.items ?? [])
      if (theirs(e) && uuids.has(sourceOf(e)) && originActor(e) === bard.uuid && (e._stats?.createdTime ?? 0) >= since)
        out.push({ token: t, effect: e });
  return out;
}

/** Our copies of a bard's song, on every scene (review: by the song, not by one ally's effect, and not by the last cards only). */
function copiesOf(bardUuid, sources) {
  const out = [];
  for (const t of allTokens())
    for (const e of t.actor.items) {
      const g = ours(e);
      if (g && g.bard === bardUuid && sources.has(g.source)) out.push(e);
    }
  return out;
}

/** Wait (outside the shared queue: review 8) for Bard Helper's effects from this card, then fill the gaps in the queue. */
export async function onBardCard(message, slug) {
  const comp = (await bhLists()).comps.find(c => c.slug === slug);
  const bard = message.actor,
    scene = message.token?.parent;
  if (!comp || comp.targetMode !== "emanation" || !bard || !scene) return null; /* a single target is the player's pick */
  const since = (madeAt(message) ?? serverNow()) - 30000; /* code review CM-13: compared with effects' server-stamped times */
  for (let i = 0; i < 4 && !songEffects(scene, comp, bard, since).length; i++) await pause(1000);
  return later(() => fillGaps(message, slug, { since }));
}

/** Put Bard Helper's effect on the creatures it left out for language. With `refill`, after Bard Helper put the song on again (Fortissimo):
    the card's rows are written anew. */
export async function fillGaps(message, slug, { since = 0, refill = false } = {}) {
  if (!isActiveGM() || ownedElsewhere(message)) return null;
  const prev = message.flags?.[ID]?.bardGap;
  if (prev && (!refill || prev.undone)) return null;
  const { comps, shapes } = await bhLists(),
    comp = comps.find(c => c.slug === slug);
  if (!comp || comp.targetMode !== "emanation") return null;
  const bard = message.actor,
    token = message.token;
  if (!bard || !token?.parent) return null;
  const scene = token.parent,
    spell = bard.itemTypes?.spell?.find(s => s.slug === slug);
  if (!spell) return null;
  const cardTraits = optionValues(message.flags.pf2e.origin.rollOptions, "origin:item:trait:"),
    spellTraits = spell.system?.traits?.value ?? [];
  if (!wronglyLeftOut({ spellTraits, cardTraits, understood: false })) return null; /* nobody can have been left out for language */
  const got = songEffects(scene, comp, bard, since);
  if (!got.length) return null;
  const uuids = songUuids(comp),
    src = got.find(g => g.token.actor !== bard) ?? got[0];
  /* review 7: a rider only from this bard's spellshapes (Vigorous Anthem's), made with the song */
  const riderUuids = new Set(shapes.map(s => s.riderEffectUuid).filter(Boolean)),
    t0 = src.effect._stats?.createdTime ?? 0;
  const riders = src.token.actor.items.filter(
    e => theirs(e) && riderUuids.has(sourceOf(e)) && originActor(e) === bard.uuid && Math.abs((e._stats?.createdTime ?? 0) - t0) < 3000
  );
  const side = songSide(comp.targetAlliance, bard.alliance),
    range = bhRange(spell),
    langs = bard.system?.details?.languages?.value ?? [];
  const immTraits = [...new Set([...spellTraits, ...cardTraits.filter(x => x !== "manipulate")])]; /* review 5: as Bard Helper tests */
  const drawn = canvas?.scene?.id === scene.id && !!token.object;
  const rows = [];
  for (const t of scene.tokens) {
    const a = t.actor;
    if (!a || a === bard || t.hidden || !a.isOfType?.("creature") || a.alliance !== side || isDead(a)) continue;
    if (a.items.some(e => uuids.has(sourceOf(e)))) continue; /* review 1: has the song already (Bard Helper's, ours, or the GM's) */
    if (!wronglyLeftOut({ spellTraits, cardTraits, understood: bhUnderstands(langs, a.system?.details?.languages?.value) })) continue;
    const hidden =
      side !== "party" ||
      nameHidden(
        t
      ); /* code review CM-1 (0.13.4): the name rule, as every other card reads it */ /* review 6: a foe's name, or one players can't read, is the GM's only */
    const row = { name: t.name, hidden, token: t.uuid, actor: a.uuid, effects: [] };
    if (!drawn || !t.object) {
      rows.push({ ...row, state: "unchecked" });
      continue;
    } /* review 4: walls and reach need the scene drawn */
    let near = false;
    try {
      near = token.object.distanceTo(t.object) <= range;
    } catch {
      near = false;
    } /* Bard Helper's own measure (elevation too) */
    if (!near) continue;
    const blocked = type => {
      try {
        return CONFIG.Canvas.polygonBackends[type].testCollision(token.object.center, t.object.center, { type, mode: "any" });
      } catch {
        return true;
      }
    };
    if (cardTraits.includes("visual") && blocked("sight")) continue;
    if (cardTraits.includes("auditory") && blocked("sound")) continue;
    const im = immuneTo(a, { system: { traits: { value: immTraits } } });
    let bh = false;
    try {
      const d = src.effect.toObject();
      foundry.utils.setProperty(d, "system.traits.value", [
        ...(d.system?.traits?.value ?? []),
        ...cardTraits.filter(x => x !== "manipulate"),
      ]);
      bh = !!a.isImmuneTo?.(d);
    } catch {
      bh = false;
    }
    if (im || bh) {
      rows.push({ ...row, state: "immune", immune: im ?? "the effect" });
      continue;
    }
    try {
      const docs = [src.effect, ...riders].map(e => {
        const d = e.toObject();
        delete d._id;
        foundry.utils.setProperty(d, `flags.${ID}.bardGap`, {
          bard: bard.uuid,
          source: sourceOf(e),
          song: sourceOf(src.effect),
          card: message.id,
        });
        return d;
      });
      const made = await a.createEmbeddedDocuments("Item", docs);
      /* PF2e starts a new effect's clock when it is made: give ours Bard Helper's start, so both end together (as restoreCopies) */
      const fix = (made ?? [])
        .map((m, i) => (docs[i]?.system?.start ? { _id: m.id, "system.start": docs[i].system.start } : null))
        .filter(Boolean);
      if (fix.length) await a.updateEmbeddedDocuments("Item", fix);
      rows.push({ ...row, state: made?.length ? "on" : "error", effects: (made ?? []).map(m => m.id) });
    } catch (e) {
      console.error(`${ID} | Bard Helper gap`, e);
      rows.push({ ...row, state: "error" });
    }
  }
  if (!rows.length && !refill) return null;
  await message.update({ [`flags.${ID}.bardGap`]: { effect: src.effect.name, slug, rows, undone: false } });
  return message.flags[ID].bardGap;
}

/** The newest card of this bard's song that this module filled. */
function cardOf(bardUuid, slug) {
  const ms = game.messages.contents;
  for (let i = ms.length - 1; i >= Math.max(0, ms.length - 300); i--) {
    const m = ms[i],
      g = m.flags?.[ID]?.bardGap;
    if (g?.slug === slug && !g.undone && m.actor?.uuid === bardUuid && (g.rows ?? []).some(r => r.state === "on")) return m;
  }
  return null;
}

/** Bard Helper changed, removed or put back its song: do the same with our copies. */
export function bardGapHooks() {
  Hooks.on("updateItem", (item, changes) => {
    if (!isActiveGM() || !theirs(item) || !foundry.utils.hasProperty(changes, "system.duration")) return;
    const bard = originActor(item),
      src = sourceOf(item);
    if (!bard) return;
    later(async () => {
      for (const c of copiesOf(bard, new Set([src])))
        await c.update({ "system.duration": item.system.duration }).catch(e => console.warn(`${ID} | Bard Helper gap`, e));
    });
  });
  Hooks.on("deleteItem", item => {
    if (!isActiveGM() || !theirs(item)) return;
    const bard = originActor(item),
      src = sourceOf(item);
    if (!bard) return;
    /* review 3: only once none of Bard Helper's effects from this song is left anywhere (its clean-up, or a Fortissimo upgrade) */
    later(async () => {
      if (allTokens().some(t => t.actor.items.some(e => theirs(e) && sourceOf(e) === src && originActor(e) === bard))) return;
      for (const c of copiesOf(bard, new Set([src]))) await c.delete().catch(() => null);
    });
  });
  /* review 2: Fortissimo puts the song back on with no new card: fill the gaps again from the last card of that song */
  const pending = new Map();
  Hooks.on("createItem", item => {
    if (!isActiveGM() || !theirs(item)) return;
    const bard = originActor(item);
    if (!bard) return;
    const key = `${bard}|${sourceOf(item)}`;
    if (pending.has(key)) return;
    pending.set(
      key,
      setTimeout(async () => {
        pending.delete(key);
        const { comps } = await bhLists(),
          comp = comps.find(c => songUuids(c).has(sourceOf(item)));
        if (!comp) return;
        /* a fresh cast has its own card, handled by onBardCard */
        if (game.messages.contents.slice(-30).some(m => bardCardKind(m) === comp.slug && m.actor?.uuid === bard && ageOf(m) < 20000))
          return;
        const card = cardOf(bard, comp.slug);
        if (!card || ageOf(card) > 3600000) return; /* only a song this module filled */
        if (
          card.flags?.[ID]?.bardGap?.rows?.some(
            r => r.state === "on" && r.effects?.some(id => (docSync(r.actor)?.items ?? docSync(r.token)?.actor?.items)?.get?.(id))
          )
        )
          return; /* the copies are still on: a fresh cast, not a re-apply */
        later(() => fillGaps(card, comp.slug, { since: serverNow() - 10000, refill: true }));
      }, 1500)
    );
  });
}

/** The GM's Undo: take our copies off. */
export async function undoBardGap(message) {
  return undoOnce(message, "bardGap", async g => {
    /* code review CM-2 (0.13.5): the one Undo */
    for (const r of g.rows ?? []) {
      const doc = await fromUuid(r.token ?? r.actor).catch(() => null),
        actor = doc?.actor ?? doc;
      const ids = (r.effects ?? []).filter(id => actor?.items?.get(id));
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    }
  });
}
undoFor("bardGap", undoBardGap);

/** The card's line: for everyone; the Undo for a GM only. */
export function renderBardGap(message, html) {
  const g = message?.flags?.[ID]?.bardGap;
  if (!g || !html?.querySelector) return;
  html.querySelector(".acm-bardgap")?.remove();
  const words = gapWords(g.effect, g.rows ?? [], { gm: game.user.isGM, undone: g.undone });
  if (!words.length) return;
  const box = document.createElement("div");
  box.className = "acm-bardgap";
  box.style.cssText =
    "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  const p = document.createElement("p");
  p.style.margin = "0";
  p.textContent = words.join(" ");
  box.append(p);
  if (game.user.isGM && !g.undone && (g.rows ?? []).some(r => r.effects?.length)) {
    box.append(button("Undo", () => askUndo(message, "bardGap"), { style: "margin-top:4px;", what: "undo" }));
  }
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
