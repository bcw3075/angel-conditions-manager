/* Buffs from the party's and the GM's own casts (0.1.0): a spell with no damage, save or attack whose text links one spell effect
   goes on by itself, on the active GM's page, and the cast card says who got it. */
import { ID, applyEffect, spreadsItself, restoreCopies, nameHidden, expired } from "./effect.mjs";
import { docSync, askActiveGM, askUndo, button, onAsk, undoFor, undoOnce, tellAsker, oncePerTroop, sameTroop } from "./shared.mjs";
import { SPELL_COOLDOWN } from "./afterlogic.mjs";
export { isCastCard };
import {
  isCastCard,
  spellEffectLinks,
  onlyForOthers,
  wrongKind,
  casterToo,
  emanationReachesAllies,
  buffShape,
  noTargetFallback,
  areaIncludesCaster,
  feetBetween,
  spaceOf,
  spacePoints,
  anyLine,
  cardWords,
  effectWords,
  harmingParts,
  asksSave,
  carriedAbout,
  targetLimit,
  pickedCount,
} from "./logic.mjs";
import { CARD_LINE } from "./ui.mjs";

const EB = "lythara-encounter-builder";

/** Before a cast card is made, on the page that casts it: keep that user's targets on the card, since nothing else records
    them for a spell with no save (Toolbelt's Target Helper does only for some). */
export function stampTargets(message, data, userId) {
  if (userId !== game.user.id || !isCastCard(data)) return;
  const targets = [...(game.user.targets ?? [])].map(t => t.document?.uuid).filter(Boolean);
  message.updateSource({ [`flags.${ID}.targets`]: targets });
}

/** Whose card is it? A card stamped handled is someone else's (the Encounter Runner's); until the Runner stamps its cards, a card
    written by the account Encounter Builder's runner setting names is the Runner's too. */
export function ownedElsewhere(message) {
  if (message.flags?.[ID]?.handled) return true;
  if (!game.modules.get(EB)?.active) return false;
  let runner = null;
  try {
    runner = game.settings.get(EB, "runner");
  } catch {
    return false;
  }
  return !!runner && message.author?.name === runner;
}

/** The facts buffShape reads, from the spell. */
export function factsOf(spell, rank = null) {
  const sys = spell?.system ?? {};
  return {
    damage: harmingParts(sys),
    save: sys.defense?.save?.statistic ?? null,
    attack: !!sys.defense?.passive || (sys.traits?.value ?? []).includes("attack"),
    targetText: sys.target?.value ?? "",
    area: sys.area ?? null,
    links: spellEffectLinks(sys.description?.value),
    asksSave: asksSave(sys.description?.value),
    carried: carriedAbout(sys.description?.value),
    slug: spell?.slug ?? null,
    name: spell?.name ?? null,
    rank: rank ?? spell?.rank ?? null,
  };
}

/** Is there line of effect between two tokens where they stand: any line between their spaces free of walls that block movement (0.14.12: not
    only the one between their middles, so a slab 5 feet wide shields nobody it doesn't wholly hide)? Only checked when this page has that
    scene drawn; otherwise true. */
export function lineOfEffect(scene, a, b) {
  if (globalThis.canvas?.scene?.id !== scene?.id || !globalThis.CONFIG?.Canvas?.polygonBackends) return true;
  const points = t => spacePoints({ x: t._source?.x ?? t.x, y: t._source?.y ?? t.y, width: t.width, height: t.height }, scene.grid?.size ?? 100);
  try {
    return anyLine(points(a), points(b), (p, q) => CONFIG.Canvas.polygonBackends.move.testCollision(p, q, { type: "move", mode: "any" }));
  } catch {
    return true;
  }
}

const isDead = actor => !!actor?.isDead || (actor?.hitPoints?.value === 0 && actor?.hasCondition?.("dead"));

/** Act on a cast card: work out who gets the effect, put it on, write the result on the card. Runs on the active GM's page. */
export async function handleCast(message, { blocked = [], secret = [], lost = false, only = null, picked = false } = {}) {
  /* flat checks (0.2.0): a lost spell puts nothing on; a target whose check failed gets nothing; `only` (after the GM voids a check)
     puts it on those targets and adds them to the card's rows; picked (0.14.14): the GM chose them among more than the spell takes */
  if (!isCastCard(message) || ownedElsewhere(message) || (!only && message.flags?.[ID]?.buff)) return null;
  const flat = message.flags?.[ID]?.flat; /* review 1: what the card says now wins over what the caller was told */
  if (flat) {
    blocked = flat.blocked ?? [];
    secret = flat.secret ?? [];
    lost = !!flat.lost;
  }
  if (lost) return null;
  const spell = message.item ?? (await fromUuid(message.flags.pf2e.origin.uuid).catch(() => null));
  const caster = message.actor ?? spell?.actor;
  if (!spell || !caster) return null;
  const rank = Number(message.flags.pf2e.origin.castRank) || spell.rank || null;
  const shape = buffShape(factsOf(spell, rank));
  if (!shape || (only && shape.mode !== "target")) return null; /* review 2 */
  const token = message.token ?? caster.getActiveTokens?.(false, true)?.[0] ?? null,
    scene = token?.parent ?? null;
  const cast = message.id;
  const rows = [],
    done = new Set(),
    hiddenFromPlayers = tok => !!tok?.hidden || nameHidden(tok) /* 0.14.11 */,
    cooldown = SPELL_COOLDOWN[spell.slug] ?? null;
  const cooling = actor =>
    !!cooldown &&
    (actor.itemTypes?.effect ?? []).some(
      e => (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === cooldown.uuid && e.flags?.[ID]?.cast !== cast && !expired(e)
    );
  const put = async (tok, actor, self) => {
    if (done.has(actor.uuid)) return;
    done.add(actor.uuid); /* review 13: one row per creature */
    const name = tok?.name ?? actor.name;
    /* 0.3.0: a spell's own immunity (Shield after a Shield Block, Guidance for an hour) stops it going on again for now */
    /* review 1: this cast's own immunity (a re-run of the card) is not "an earlier one" */
    if (cooling(actor)) {
      rows.push({ name, state: "cooldown", hidden: hiddenFromPlayers(tok), token: tok?.uuid ?? null, actor: actor.uuid });
      return;
    }
    let r;
    try {
      r = await applyEffect(actor, shape.effect.uuid, { caster, token, spell, rank, self, cast });
    } catch (e) {
      console.error(`${ID} | applyEffect`, e);
      r = { state: "error" };
    } /* review 4: one creature's failure doesn't lose the rest */
    let imm = null;
    if (cooldown?.onCast && ["on", "renewed"].includes(r.state)) {
      /* Guidance: "Either way, the target is then temporarily immune for 1 hour" */
      try {
        imm = (await applyEffect(actor, cooldown.uuid, { caster, token, cast })).effect?.id ?? null;
      } catch (e) {
        console.error(`${ID} | immunity`, e);
      }
    }
    rows.push({
      name,
      state: r.state,
      immune: r.immune ?? null,
      hidden: hiddenFromPlayers(tok),
      token: tok?.uuid ?? null,
      actor: actor.uuid,
      effect: r.effect?.id ?? null,
      old: r.old?.length ? r.old : null,
      imm,
    });
  };
  let aura = false;
  try {
    if (shape.mode === "gm") rows.push({ name: caster.name, state: shape.why });
    else if (shape.mode === "self") await put(token, caster, true);
    else if (shape.mode === "area") {
      aura = await spreadsItself(shape.effect.uuid);
      const line = spell.system?.target?.value,
        others = !aura && emanationReachesAllies(spell.system?.description?.value, line); /* 0.14.4: Spirit Sense is its caster's alone */
      if (!others || areaIncludesCaster(line)) await put(token, caster, true); /* review 8 */
      if (others && token && scene) {
        const grid = scene.grid?.size ?? 100,
          feet = scene.grid?.distance ?? 5,
          here = spaceOf(token, grid);
        const near = scene.tokens.contents.filter(
          t =>
            !sameTroop(t, token) &&
            !t.hidden &&
            t.actor?.isOfType?.("creature") &&
            t.actor.isAllyOf?.(caster) &&
            !isDead(t.actor) &&
            feetBetween(here, spaceOf(t, grid), feet) <= shape.radius
        );
        const open = near.filter(t => lineOfEffect(scene, token, t));
        for (const t of oncePerTroop(open)) await put(t, t.actor, false);
        /* 0.14.12: the GM is told who is in reach but wholly behind a wall */
        for (const t of oncePerTroop(near.filter(t => !open.includes(t) && !open.some(x => sameTroop(x, t)))))
          rows.push({ name: t.name, state: "wall", hidden: true, token: t.uuid });
      }
    } else {
      const tb = message.flags?.["pf2e-toolbelt"]?.targetHelper?.targets ?? [];
      const uuids = [...new Set([...(message.flags?.[ID]?.targets ?? []), ...tb])];
      const docs = await Promise.all(uuids.map(u => fromUuid(u).catch(() => null)));
      const toks = docs.filter(
        t => t?.actor && (!shape.loose || t.actor === caster || t.actor.isAllyOf?.(caster))
      ); /* 0.14.11: an enemy still targeted from the last action isn't who carries the light */
      const notSelf = onlyForOthers(spell.system?.description?.value),
        line = spell.system?.target?.value,
        odd = actor => wrongKind(line, !!actor.traits?.has?.("undead"));
      if (!toks.length && (only || (docs.length && !docs.some(Boolean)))) {
        /* 0.14.14: whoever was meant is gone: never the caster instead */
        if (!only) rows.push({ name: caster.name, state: "gm" });
      } else if (!toks.length) {
        if (shape.loose || (!notSelf && noTargetFallback(line, spell.system?.area) === "caster" && !odd(caster))) await put(token, caster, true);
        else rows.push({ name: caster.name, state: "gm" });
      } else if (!only && casterToo(line)) await put(token, caster, true); /* 0.14.4: "you and up to 5 willing creatures" */
      const skip = new Set(blocked ?? []),
        keep = only ? new Set(only) : null;
      /* 0.14.14: more creatures targeted than the spell takes (one left over from the last action): nobody can tell which was meant, so none
         gets it by itself and the GM picks. Who can't have it anyway isn't counted; an area takes whoever is in it. */
      const able = t =>
        !(t.actor !== caster && t.id !== token?.id && !t.actor.isAllyOf?.(caster)) &&
        /* Lay on Hands on the champion too: healed, if not given the effect, so it may be the one meant */
        !((t.actor === caster || t.id === token?.id) && ((notSelf && !(spell.system?.traits?.value ?? []).includes("healing")) || casterToo(line))) &&
        !odd(t.actor) &&
        !isDead(t.actor) &&
        !cooling(t.actor);
      const limit = shape.loose ? 1 : spell.system?.area ? null : targetLimit(line, spell.system?.description?.value, rank);
      /* the GM was asked on this card before: a voided check's target is asked about too, whatever became of the others since */
      const asked = (message.flags?.[ID]?.buff?.rows ?? []).some(r => r.limit != null);
      const many = !picked && limit != null && (asked || new Set(toks.filter(able).map(t => t.actor.uuid)).size > limit);
      for (const t of toks) {
        if (keep && !keep.has(t.uuid)) continue;
        if (skip.has(t.uuid)) {
          rows.push({ name: t.name, state: "flat", token: t.uuid, hidden: secret.includes(t.uuid) || hiddenFromPlayers(t) });
          continue;
        } /* review 3 */
        const self = t.actor === caster || t.id === token?.id;
        if (!self && !t.actor.isAllyOf?.(caster)) {
          rows.push({ name: t.name, state: "foe", hidden: true, token: t.uuid });
          continue;
        }
        if (self && notSelf) {
          rows.push({ name: t.name, state: "notself", hidden: true, token: t.uuid });
          continue;
        } /* Lay on Hands on yourself: no +2 AC */
        const kind = odd(t.actor);
        if (kind) {
          rows.push({ name: t.name, state: kind, hidden: true, token: t.uuid });
          continue;
        }
        if (isDead(t.actor)) {
          rows.push({ name: t.name, state: "dead", hidden: true, token: t.uuid });
          continue;
        } /* 0.6.1: a dead ally is no creature to buff, as in an area */
        if (many && !(self && casterToo(line))) {
          if (!rows.some(r => r.state === "pick" && r.actor === t.actor.uuid)) /* two tokens of one actor: one button */
            rows.push({ name: t.name, state: "pick", hidden: true, token: t.uuid, actor: t.actor.uuid, limit });
          continue;
        }
        await put(t, t.actor, self);
      }
    }
  } finally {
    /* review 4: whatever went on is on the card, with its Undo */
    const was = message.flags?.[ID]?.buff;
    if (only && was) {
      const asked = (was.rows ?? []).find(r => r.limit != null)?.limit ?? null;
      let merged = [...(was.rows ?? []).filter(r => !(["flat", "pick"].includes(r.state) && only.includes(r.token))), ...rows.map(r => (picked ? { ...r, picked: true, limit: asked } : r))];
      /* 0.14.14: as many picked as the spell takes: the others aren't asked about any more */
      if (asked != null && pickedCount(merged) >= asked) merged = merged.map(r => (r.state === "pick" || (r.picked && r.state === "choice") ? { ...r, state: "spare" } : r)); /* nor told to drag it onto one tried before */
      await message.update({ [`flags.${ID}.buff.rows`]: merged });
    } else {
      const buff = { effect: shape.effect.name, uuid: shape.effect.uuid, mode: shape.mode, aura, rows, undone: false, at: Date.now() };
      await message.update({ [`flags.${ID}.buff`]: buff });
    }
  }
  return message.flags?.[ID]?.buff ?? null;
}

/** 0.14.14: the GM picks who gets a spell that had more creatures targeted than it takes. */
async function pickTarget(message, token) {
  const buff = message?.flags?.[ID]?.buff,
    row = (buff?.rows ?? []).find(r => r.state === "pick" && r.token === token);
  if (!row || buff.undone) return false;
  if (!(await fromUuid(token).catch(() => null))?.actor) {
    tellAsker(`${row.name} is no longer on the scene, so nothing was put on.`);
    return false;
  }
  await handleCast(message, { only: [token], picked: true });
  return true;
}
onAsk("buffTarget", (card, d) => pickTarget(card, d.token));

/** The GM's Undo: take off what this card put on, and put back an older copy a recast had replaced. */
export async function undo(message) {
  /* code review CM-2 (0.13.5): the one Undo (shared.mjs undoOnce, in the active GM's queue); the kept copies are dropped from the card */
  return undoOnce(message, "buff", async buff => {
    let found = 0,
      gone = 0;
    /* 0.14.14: the GM's picks come off first and are asked again, so a wrong press is put right on the card; the rest with the next Undo */
    const repick = (buff.rows ?? []).some(r => r.picked && (r.effect || r.imm));
    for (const r of buff.rows ?? []) {
      if ((!r.effect && !r.imm) || (repick && !r.picked)) continue;
      /* 0.14.4: the token may be off the scene by now: the creature itself, then (an unlinked token's went with it, and the effect too) */
      const doc = (r.token ? await fromUuid(r.token).catch(() => null) : null) ?? (await fromUuid(r.actor).catch(() => null)),
        actor = doc?.actor ?? doc;
      if (actor?.items) found++;
      else gone++;
      if (r.imm && actor?.items?.get(r.imm))
        await actor.deleteEmbeddedDocuments("Item", [r.imm]); /* 0.3.0: Guidance's immunity from this cast */
      if (!r.effect) continue;
      if (!actor?.items?.get(r.effect)) continue; /* review 3: gone already (a later recast replaced it, or it ran out): put nothing back */
      await actor.deleteEmbeddedDocuments("Item", [r.effect]);
      if (r.old?.length) await restoreCopies(actor, r.old).catch(e => console.warn(`${ID} | undo`, e));
    }
    if (gone && !found) {
      tellAsker(`${effectWords(buff.effect)}: whoever has it can't be found, so nothing was undone.`);
      return false; /* 0.14.4: not "undone" when nothing was */
    }
    const rows = buff.rows ?? [];
    if (repick)
      return {
        [`flags.${ID}.buff.rows`]: rows.map(r =>
          r.picked || r.state === "spare" ? { name: r.name, state: "pick", hidden: true, token: r.token, actor: r.actor, limit: r.limit } : r
        ),
        [`flags.${ID}.buff.undone`]: false,
      };
    return { [`flags.${ID}.buff.rows`]: rows.map(r => ({ ...r, old: null })) };
  });
}
undoFor("buff", undo);

/** The card's line, under the cast card's content: for everyone; the Undo button for a GM only. */
export function renderLine(message, html) {
  const buff = message?.flags?.[ID]?.buff;
  if (!buff || !html?.querySelector) return;
  html.querySelector(".acm-buff")?.remove();
  const box = document.createElement("div");
  box.className = "acm-buff";
  box.style.cssText = CARD_LINE;
  const mine = r => r.state === "choice" && !!r.actor && !!docSync(r.actor)?.isOwner; /* 0.14.18: the player whose weapon it is chooses */
  const words = cardWords(buff.effect, (buff.rows ?? []).map(r => (mine(r) ? { ...r, mine: true } : r)), { undone: buff.undone, aura: buff.aura, gm: game.user.isGM });
  if (!words.length) return;
  const p = document.createElement("p");
  p.style.margin = "0";
  p.textContent = words.join(" ");
  box.append(p);
  if (game.user.isGM && !buff.undone)
    for (const r of (buff.rows ?? []).filter(r => r.state === "pick"))
      box.append(button(r.name, () => askActiveGM(message, "buffTarget", { token: r.token }), { style: "margin-top:4px;", what: "pick", data: { acmBuffTarget: r.token } }));
  if (game.user.isGM && !buff.undone && (buff.rows ?? []).some(r => r.effect || r.old || r.imm)) {
    box.append(button("Undo", () => askUndo(message, "buff"), { style: "margin-top:4px;", what: "undo", data: { acmUndo: "1" } }));
  }
  /* 0.14.11: an action's own effect is on: PF2e's button would put on a second one (it comes back with the Undo) */
  if (buff.own && !buff.undone) for (const b of html.querySelectorAll("button[data-action=applyEffect], button[data-action=apply-effect]")) b.style.display = "none";
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
