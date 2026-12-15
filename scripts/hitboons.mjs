/* Hit boons (0.13.10): a feat whose own Strike, when it hits, gives its user or allies an effect (Rallying Charge, Revitalizing
   Finisher). On the active GM's page: the feat's card starts a wait on the user (actor flag `hitBoon`), the next Strike decides,
   and for "hits and damages" the damage-taken card on the Strike's target does. The effect goes on with the user as its origin (so
   its numbers, like the Charisma modifier, are the user's), with a line on the card and the GM's Undo. */
import { ID, applyEffect, restoreCopies, nameHidden } from "./effect.mjs";
import { askUndo, button, undoFor, undoOnce, isActiveGM } from "./shared.mjs";
import { feetBetween, spaceOf } from "./logic.mjs";
import { strikeStep } from "./onestrikelogic.mjs";
import { serverNow } from "./clock.mjs";
import { HIT_BOONS, boonOfOrigin, boonStep, boonInTime, boonWords } from "./hitboonlogic.mjs";

const on = () => game.settings.get(ID, "afterEffects");
const isDead = actor => !!actor?.isDead || (actor?.hitPoints?.value === 0 && actor?.hasCondition?.("dead"));
const pendingOf = actor => actor?.flags?.[ID]?.hitBoon ?? null;
const tokenFor = (message, actor) => message?.token ?? actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
/* the feat itself, so a Strike right after the feat's card is looked at even before the card's own job has run (the queue keeps order) */
const hasBoonFeat = actor => (actor?.items ?? []).some(i => ["feat", "action"].includes(i.type) && HIT_BOONS[i.slug]);

/** A waiting boon whose hit still waits for its damage, on this scene, aimed at this token (review 2: one with no target kept
    is found only through the card's origin). */
function waitingFor(scene, targetUuid) {
  for (const t of scene?.tokens ?? []) {
    const p = pendingOf(t.actor);
    if (p?.stage === "hit" && p.target && p.target === targetUuid) return t.actor;
  }
  return null;
}
/* review 4: at hook time a hit's flag may not be written yet (the queue): any creature here with a boon in play */
const boonsHere = scene => (scene?.tokens ?? []).some(t => pendingOf(t.actor) || hasBoonFeat(t.actor));

/** Which step of a hit boon a card is (a cheap look, for the hook): "feat" (the feat's own card), "attack" (a Strike by a creature
    with a waiting boon), "damage" (damage dealt while a hit waits for it), or null. Cards stamped `handled` are the Runner's (cm-1). */
export function hitBoonKind(message) {
  if (!on()) return null;
  const ctx0 = message?.flags?.pf2e?.context;
  /* cm-1: the Runner's cards are its own, but a damage card only tells what was dealt (review 8) */
  if (message?.flags?.[ID]?.handled && ctx0?.type !== "damage-taken") return null;
  if (boonOfOrigin(message.flags?.pf2e?.origin) && !message.flags?.pf2e?.context) return "feat";
  const ctx = message.flags?.pf2e?.context;
  if (!ctx) return null;
  if (ctx.type === "attack-roll" && strikeStep(ctx) && (pendingOf(message.actor) || hasBoonFeat(message.actor))) return "attack";
  if (ctx.type === "damage-taken") {
    const ad = message.flags.pf2e.appliedDamage;
    if (ad?.isHealing || message.flags.pf2e.origin?.type === "condition") return null; /* healing, persistent damage */
    const scene = message.token?.parent ?? game.scenes.get(message.speaker?.scene);
    if (boonsHere(scene)) return "damage";
  }
  return null;
}

/** Write (or clear) the waiting boon; answers whether the write went through (code review CM-25). */
async function setPending(actor, next) {
  const op = foundry.data.operators;
  return actor
    .update({ [`flags.${ID}.hitBoon`]: next ? new op.ForcedReplacement(next) : new op.ForcedDeletion() })
    .then(
      () => true,
      e => (console.warn(`${ID} | hit boon`, e), false)
    );
}

/** Put the boon on: the user and/or its allies in range. Answers the card's rows. */
async function give(user, userTok, slug, which, card) {
  const def = HIT_BOONS[slug],
    spec = def?.[which];
  if (!spec) return [];
  const rows = [];
  const put = async (t, actor, self) => {
    let r;
    try {
      r = await applyEffect(actor, def.effect, { caster: user, token: userTok, self, cast: card });
    } catch (e) {
      console.error(`${ID} | hit boon`, e);
      r = { state: "error" };
    }
    rows.push({
      name: t?.name ?? actor.name,
      token: t?.uuid ?? null,
      actor: actor.uuid,
      hidden: !!t?.hidden || nameHidden(t),
      state: r.state,
      immune: r.immune ?? null,
      effect: r.effect?.id ?? null,
      old: r.old?.length ? r.old : null,
    });
  };
  if (spec.self) await put(userTok, user, true);
  const scene = userTok?.parent;
  if (spec.allies > 0 && scene) {
    const grid = scene.grid?.size ?? 100,
      sq = scene.grid?.distance ?? 5,
      here = spaceOf(userTok, grid);
    const allies = scene.tokens.contents.filter(
      t =>
        t.id !== userTok.id &&
        t.actor &&
        t.actor !== user &&
        t.actor.isOfType?.("creature") &&
        t.actor.isAllyOf?.(user) &&
        !isDead(t.actor) &&
        feetBetween(here, spaceOf(t, grid), sq) <= spec.allies
    );
    for (const t of allies) {
      const blind = spec.see && ["blinded", "unconscious"].find(c => t.actor.hasCondition?.(c));
      if (blind) {
        rows.push({ name: t.name, token: t.uuid, actor: t.actor.uuid, hidden: !!t.hidden || nameHidden(t), state: "unseen", why: blind });
        continue;
      }
      await put(t, t.actor, false);
    }
  }
  return rows;
}

/** Take off what rows put on, and put back what they replaced. */
async function undoRows(rows) {
  for (const r of rows ?? []) {
    const doc = await fromUuid(r.token ?? r.actor).catch(() => null),
      actor = doc?.actor ?? doc;
    if (!actor) continue;
    /* review 1: put back what it replaced only when its own copy was still there to take off */
    if (!r.effect || !actor.items.has(r.effect)) continue;
    await actor.deleteEmbeddedDocuments("Item", [r.effect]);
    if (r.old?.length) await restoreCopies(actor, r.old).catch(e => console.warn(`${ID} | undo`, e));
  }
}

/** Act on a hit boon's card (in the module's queue). lost: its flat check lost the Strike (a miss). */
export async function handleHitBoon(message, kind, { lost = false } = {}) {
  if (!isActiveGM() || !on()) return null;
  const now = serverNow();
  if (kind === "feat") {
    const actor = message.actor;
    const slug = boonOfOrigin(message.flags?.pf2e?.origin);
    if (!actor || !slug) return null;
    /* private review CMS-8 (0.13.11): only a creature that has the feat, on a card its owner or a GM made */
    const author = message.author;
    if (!hasBoonFeat(actor) || !(author?.isGM || actor.testUserPermission?.(author, "OWNER"))) return null;
    await setPending(actor, { slug, card: message.id, at: now, stage: "wait" });
    return null;
  }
  let user, ev;
  if (kind === "attack") {
    user = message.actor;
    const ctx = message.flags.pf2e.context;
    /* code review CM-20 (0.13.11): a boon that needs the Strike to damage an enemy (Rallying Charge) gets nothing from a Strike at an
       ally or a creature on the user's own side */
    const tgt = ctx.target?.actor ? await fromUuid(ctx.target.actor).catch(() => null) : null;
    const slug = pendingOf(user)?.slug;
    const notEnemy =
      !!tgt && HIT_BOONS[slug]?.needs === "damage" && (tgt.uuid === user?.uuid || !!user?.isAllyOf?.(tgt) || (!!tgt.alliance && tgt.alliance === user?.alliance));
    ev = {
      kind: "attack",
      outcome: (lost || notEnemy) && ["success", "criticalSuccess"].includes(ctx.outcome) ? "failure" : ctx.outcome,
      reroll: !!ctx.isReroll,
      card: message.id,
      target: ctx.target?.token ?? null,
      userTok: message.token?.uuid ?? null,
    };
  } else if (kind === "damage") {
    const scene = message.token?.parent ?? game.scenes.get(message.speaker?.scene);
    const o = message.flags?.pf2e?.origin?.actor ? await fromUuid(message.flags.pf2e.origin.actor).catch(() => null) : null;
    user = o && pendingOf(o)?.stage === "hit" ? o : waitingFor(scene, message.token?.uuid ?? null);
    const by = !o ? null : o === user || o.uuid === user?.uuid;
    /* PF2e's appliedDamage is null when the blow was brought to nothing (resisted, immune, a shield took it all): no damage dealt */
    ev = { kind: "damage", dealt: message.flags.pf2e.appliedDamage ? 1 : 0, target: message.token?.uuid ?? null, by };
  } else return null;
  const pending = pendingOf(user);
  if (!user || !pending) return null;
  if (!boonInTime(pending, now)) {
    await setPending(user, null);
    return null;
  }
  const r = boonStep(pending, ev);
  if (r.redo) {
    /* review 1: through the card's own Undo, so it is marked undone and its button can't put copies back again */
    const was = pending.rowsCard ? game.messages.get(pending.rowsCard) : null;
    if (was?.flags?.[ID]?.hitBoon && !was.flags[ID].hitBoon.undone) await undoOnce(was, "hitBoon", async hb => undoRows(hb.rows));
    else if (!was && !pending.undone) await undoRows(pending.rows); /* PF2e deleted the rerolled card */
  }
  let rows = [];
  const nextOf = extra => ({
    ...r.next,
    ...(r.next.stage === "hit" && pending.stage !== "hit" ? { hitAt: now } : {}),
    ...extra,
  });
  /* code review CM-25 (0.13.11): the boon is marked spent before it is given, and nothing is given when that write fails (a failed
     write left it at "hit", and the next damage card gave the temporary HP again) */
  if (r.give && !r.keep && r.next && !(await setPending(user, nextOf({})))) return [];
  if (r.give) {
    /* review 5: the user's token as its Strike card named it, not whichever scene is viewed */
    const kept = pending.userTok ? await fromUuid(pending.userTok).catch(() => null) : null;
    const userTok = (kind === "attack" ? message.token : null) ?? kept ?? tokenFor(null, user);
    rows = await give(user, userTok, pending.slug, r.give, message.id);
    const eff = await fromUuid(HIT_BOONS[pending.slug].effect).catch(() => null);
    const why = kind === "damage" ? "damage" : r.give;
    if (rows.length)
      await message.update({
        [`flags.${ID}.hitBoon`]: { slug: pending.slug, effect: eff?.name ?? pending.slug, why, rows, undone: false, at: now },
      });
  }
  if (!r.keep) await setPending(user, r.next ? nextOf(r.give ? { rows, rowsCard: message.id } : {}) : null);
  return rows;
}

/** The GM's Undo. */
export async function undoHitBoon(message) {
  return undoOnce(message, "hitBoon", async hb => {
    await undoRows(hb.rows);
  });
}
undoFor("hitBoon", undoHitBoon);

export function renderHitBoon(message, html) {
  const hb = message?.flags?.[ID]?.hitBoon;
  if (!hb?.rows || !html?.querySelector) return;
  html.querySelector(".acm-hitboon")?.remove();
  if (!game.user.isGM && message.isContentVisible === false) return;
  const words = boonWords(hb.effect, hb.rows, { why: hb.why, undone: hb.undone, gm: game.user.isGM });
  if (!words.length) return;
  const box = document.createElement("div");
  box.className = "acm-hitboon";
  box.style.cssText =
    "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  const p = document.createElement("p");
  p.style.margin = "0";
  p.textContent = words.join(" ");
  box.append(p);
  if (game.user.isGM && !hb.undone && hb.rows.some(r => r.effect))
    box.append(button("Undo", () => askUndo(message, "hitBoon"), { style: "margin-top:4px;", what: "undo", data: { acmUndoHitboon: "1" } }));
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}

/** Code review CM-19 (0.13.11): a boon whose Strike never came (posted by mistake, or the user couldn't reach anyone) ends with its
    user's turn, so a later, unrelated Strike doesn't give it. A hit still waiting for its damage is left (the damage may follow). */
export async function hitBoonTurnEnd(combatant) {
  const actor = combatant?.actor;
  const p = pendingOf(actor);
  if (!isActiveGM() || !p || !["wait", "missed"].includes(p.stage)) return;
  await setPending(actor, null);
}
