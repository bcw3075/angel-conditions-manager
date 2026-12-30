/* Protector Tree (0.14.20; Rhea, 2026-12-29: "Yes, build and test it now"): a Strike's damage to an ally beside the tree comes off the tree
   first and only the rest reaches the ally, before the ally's own resistances and Shield Block. The page that applies the damage lessens
   the roll and writes what the tree owes on PF2e's damage-taken card; the active GM's page takes it off the tree (a player's page may not
   own the tree) and writes the line, with the GM's Undo. PF2e's own undo of the damage gives the tree its HP back too. The tree itself is
   PF2e Summons Assistant's, placed as the spell is cast. */
import { ID, nameHidden } from "./effect.mjs";
import { askUndo, button, damageRollClass, docSync, isActiveGM, later, takeDamageBack, tokenOf, undoFor, undoOnce } from "./shared.mjs";
import { TREE_LASTS, TREE_SOURCE, castOf, isStrike, shortWords, strikeHit, strongest, treeShare, treeWords } from "./protecttreelogic.mjs";
import { feetBetween, spaceOf } from "./logic.mjs";
import { feetApart } from "./auralogic.mjs";
import { runningAlive, runningOf } from "./sources.mjs";
import { CARD_LINE } from "./ui.mjs";

export const treeOn = () => {
  try {
    return !!game.settings.get(ID, "protectorTree");
  } catch {
    return false;
  }
};
const SA = "pf2e-summons-assistant";

/** The caster of a Protector Tree token's actor, or null when it isn't one. */
export function treeCaster(actor) {
  if ((actor?._stats?.compendiumSource ?? actor?.flags?.core?.sourceId) !== TREE_SOURCE) return null;
  const s = actor.flags?.[SA]?.summoner;
  return docSync(s?.uuid) ?? game.actors?.get(s?.id) ?? null;
}
/** Does the spell still hold? It lasts a minute from its cast; the tree has no timer of its own. */
function stillHolds(tree, caster) {
  const start = tree.itemTypes?.effect?.find(e => e.slug === "effect-summons-owner")?.system?.start?.value ?? null,
    cast = castOf(runningOf(caster), start);
  if (cast) return runningAlive(caster, cast.key);
  return start == null || game.time.worldTime - start < TREE_LASTS;
}

/* what trees owe for damage applied on this page and not yet taken off them: [{ tree, took, after, at }] (after: the HP it will have), so
   a second hit doesn't use the same HP; read as the lowest `after`, so a tree that has just paid isn't charged twice */
const owed = [];
const OWED_FOR = 10000;
const hpLeft = (uuid, hp) => {
  for (let i = owed.length - 1; i >= 0; i--) if (Date.now() - owed[i].at > OWED_FOR) owed.splice(i, 1);
  return owed.reduce((n, o) => (o.tree === uuid ? Math.min(n, o.after) : n), hp);
};

/** The tree that takes a hit on this creature: { token, hp } or null. */
export function treeFor(actor, token) {
  const scene = token?.parent;
  if (!scene?.tokens || treeCaster(actor)) return null;
  const size = scene.grid?.size || 100,
    square = scene.grid?.distance ?? 5,
    box = t => ({ ...spaceOf(t._source ?? t, size), z: t.elevation ?? 0, tall: Math.max(1, t.height ?? 1) * square }),
    here = box(token),
    trees = [];
  for (const t of scene.tokens) {
    const caster = t.id === token.id ? null : treeCaster(t.actor);
    if (!caster || caster.uuid === actor.uuid || !caster.isAllyOf?.(actor)) continue;
    const there = box(t);
    if ((here.z === there.z ? feetBetween(here, there, square) : feetApart(here, there, square)) > square) continue;
    if (!stillHolds(t.actor, caster)) continue;
    trees.push({ token: t, hp: hpLeft(t.uuid, t.actor.system?.attributes?.hp?.value ?? 0) });
  }
  return strongest(trees);
}

/** The roll with each part's total brought down to `left`; a part brought to nothing goes, so no weakness is added to it. null: nothing is
    left at all. */
export function lessened(roll, left) {
  const Roll = roll.constructor,
    Pool = roll.terms?.[0]?.constructor,
    parts = [];
  roll.instances.forEach((p, i) => {
    const total = Math.max(0, Number(p.total) || 0);
    if (left[i] === total) {
      if (total > 0 || p.persistent) parts.push(p);
    } else if (left[i] > 0) parts.push(Roll.fromTerms([Pool.fromRolls([p])]).alter(1, left[i] - total).instances[0]);
  });
  if (!parts.length) return null;
  const options = foundry.utils.deepClone(roll.options ?? {});
  delete options.increasedFrom;
  return Roll.fromTerms([Pool.fromRolls(parts)], options);
}

/** A damage roll of nothing. PF2e's damage rolls never come to less than 1 in all, even "0[untyped]" (8.7.2, seen live), so its total is set. */
async function nothing() {
  const roll = await new (damageRollClass())("0[untyped]").evaluate();
  return Object.defineProperty(roll, "total", { value: 0, configurable: true });
}

/** Damage under way on this page that a tree lessened, by the uuid of the creature hit. */
const under = new Map();

/** The tree's part of the applyDamage wrap, inside Mirror Image's (an image's blow never lands) and outside the note of what a blow deals. */
export async function treeWrap(wrapped, params = {}, ...rest) {
  let p = params,
    mine = null;
  try {
    const roll = params?.damage;
    /* splash alone reaches those beside the one the Strike hit */
    const splash = !!roll?.instances?.length && roll.instances.every(i => Number(i.total) > 0 && i.componentTotal?.("splash") >= i.total);
    if (!splash && treeOn() && game.users?.activeGM && !params.final && Array.isArray(roll?.instances) && strikeHit({ options: params.rollOptions, outcome: params.outcome })) {
      const tree = treeFor(this, params.token?.document ?? params.token ?? tokenOf(this));
      if (tree) {
        const share = treeShare(
          roll.instances.map(i => ({ total: i.total, later: i.persistent && !i.options?.evaluatePersistent })),
          tree.hp
        );
        if (share.took > 0) {
          const after = lessened(roll, share.left);
          mine = { tree: tree.token.uuid, took: share.took, hit: share.hit, after: tree.hp - share.took, at: Date.now(), used: false };
          owed.push(mine); /* before anything awaits: a second hit at the same moment sees it */
          p = after ? { ...params, damage: after } : { ...params, damage: await nothing(), skipIWR: true, shieldBlockRequest: false };
        }
      }
    }
  } catch (e) {
    console.warn(`${ID} | Protector Tree`, e);
    p = params;
    if (mine) owed.splice(owed.indexOf(mine), 1);
    mine = null;
  }
  if (!mine) return wrapped(p, ...rest);
  const list = under.get(this.uuid) ?? [];
  list.push(mine);
  under.set(this.uuid, list);
  try {
    return await wrapped(p, ...rest);
  } finally {
    list.splice(list.indexOf(mine), 1);
    if (!list.length) under.delete(this.uuid);
    if (!mine.used) {
      /* no card came (another module kept it back), so nobody can make the tree pay: say so */
      if (owed.includes(mine)) owed.splice(owed.indexOf(mine), 1);
      ui.notifications?.warn(`Protector Tree took ${mine.took} of the damage to ${this.name}, but there is no damage card: the GM lowers the tree's HP by hand.`);
    }
  }
}

/** preCreateChatMessage on the page making the card: the damage-taken card says what the tree owes. */
export function stampTree(message, data) {
  const pf2e = data?.flags?.pf2e ?? message?.flags?.pf2e;
  if (pf2e?.context?.type !== "damage-taken") return;
  if (pf2e.context.options?.length && !isStrike(pf2e.context.options)) return; /* other damage at the same moment */
  const speaker = data?.speaker ?? message.speaker,
    uuid = pf2e.appliedDamage?.uuid ?? ChatMessage.implementation.getSpeakerActor?.(speaker)?.uuid,
    mine = uuid ? under.get(uuid)?.find(e => !e.used) : null;
  if (!mine) return;
  mine.used = true;
  message.updateSource({ [`flags.${ID}.treeHit`]: { tree: mine.tree, took: mine.took, hit: mine.hit } });
}

const hpOf = actor => actor?.system?.attributes?.hp ?? { value: 0, max: 0 };

/** On the active GM's page, in the queue: the tree loses what it took, and the card says so. */
export async function treePays(message) {
  const h = message.flags?.[ID]?.treeHit;
  if (!h || message.flags[ID].tree || message.flags.pf2e?.appliedDamage?.isReverted) return null;
  const token = docSync(h.tree),
    tree = token?.actor;
  if (tree && !treeCaster(tree)) return null; /* a player's page wrote it: only ever a Protector Tree */
  const hp = tree ? hpOf(tree).value : 0, /* taken off the map meanwhile: the GM is told what is still owed */
    due = Math.max(0, Math.min(Number(h.took) || 0, Number(h.hit) || 0)),
    took = Math.min(due, hp);
  if (!due) return null;
  if (took) await tree.update({ "system.attributes.hp.value": hp - took });
  const hurt = docSync(message.flags.pf2e?.appliedDamage?.uuid)?.token ?? message.token ?? null,
    hidden = [token, hurt].some(t => t && (t.hidden || nameHidden(t)));
  const rec = { hidden, tree: h.tree, treeName: token?.name ?? "Protector Tree", took, hit: Number(h.hit), left: hp - took, short: due - took, undone: false };
  await message.update({ [`flags.${ID}.tree`]: rec });
  if (rec.short) ui.notifications?.warn(shortWords(rec, hurt?.name ?? "the target").replace("(GM) ", ""), { permanent: true });
  if (message.flags.pf2e?.appliedDamage?.isReverted) await undoTree(message); /* PF2e's undo pressed while the tree was paying */
  return rec;
}

/** The GM's Undo: the tree has its HP back, and the creature what still reached it (PF2e's own undo, once). */
const undoTree = message =>
  undoOnce(message, "tree", async rec => {
    const tree = docSync(rec.tree)?.actor;
    if (tree && rec.took) await tree.update({ "system.attributes.hp.value": Math.min(hpOf(tree).max, hpOf(tree).value + rec.took) });
    const applied = message.flags?.pf2e?.appliedDamage;
    if (applied) await takeDamageBack(docSync(applied.uuid), message.id);
  });
undoFor("tree", undoTree);

/** At load, and when it takes over from another GM's page, the active GM's page takes from the trees what cards of the last ten minutes still owe (it was away as they came). */
const CATCH_UP = 10 * 60 * 1000;
export function treeCatchUp() {
  if (!isActiveGM()) return;
  for (const m of [...game.messages].slice(-200))
    if (m.flags?.[ID]?.treeHit && !m.flags[ID].tree && Date.now() - m.timestamp < CATCH_UP)
      later(() => treePays(m), "Protector Tree").catch(e => console.error(`${ID} | Protector Tree`, e));
}

export function treeHooks() {
  /* 0.14.21: the GM's page that did this work left, and this one has it now: what the other still owed is paid here */
  Hooks.on("userConnected", (_user, connected) => {
    if (!connected) treeCatchUp();
  });
  Hooks.on("createChatMessage", message => {
    if (!message.flags?.[ID]?.treeHit) return;
    if (isActiveGM()) later(() => treePays(message), "Protector Tree").catch(e => console.error(`${ID} | Protector Tree`, e));
  });
  Hooks.on("updateChatMessage", (message, changes) => {
    const flags = changes?.flags;
    if (flags?.[ID]?.tree || (flags?.pf2e?.appliedDamage?.isReverted && !message.flags?.[ID]?.tree)) {
      /* the tree has paid: its HP say so now, on this page too; or (0.14.21) the hit was taken back before it paid, so it never will */
      const h = message.flags?.[ID]?.treeHit,
        i = owed.findIndex(o => o.used && o.tree === h?.tree && o.took === h?.took);
      if (i >= 0) owed.splice(i, 1);
    }
    if (flags?.pf2e?.appliedDamage?.isReverted && message.flags?.[ID]?.tree && isActiveGM())
      later(() => undoTree(message), "Protector Tree's undo").catch(e => console.error(`${ID} | Protector Tree`, e));
  });
}

export function renderTree(message, html) {
  const rec = message?.flags?.[ID]?.tree;
  if (!rec || !html?.querySelector) return;
  html.querySelector(".acm-tree")?.remove();
  if (!game.user.isGM && (rec.hidden || message.isContentVisible === false)) return;
  const who = message.token?.name ?? message.speaker?.alias ?? "the target";
  const box = document.createElement("div");
  box.className = "acm-tree";
  box.style.cssText = CARD_LINE;
  const line = text => {
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = text;
    box.append(p);
  };
  line(`${treeWords(rec, who)}${rec.undone ? " (Undone by the GM.)" : ""}`);
  const short = shortWords(rec, who);
  if (game.user.isGM && !rec.undone) {
    if (short) line(short);
    box.append(button("Undo", () => askUndo(message, "tree"), { style: "margin:2px 0 4px;", what: "undo", data: { acmUndoTree: "1" } }));
  }
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
