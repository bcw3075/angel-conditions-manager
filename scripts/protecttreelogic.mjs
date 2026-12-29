/* Protector Tree (0.14.20), pure logic: no Foundry globals, so the unit tests run it in plain Node. The rule (Player Core 2, Protector
   Tree; https://2e.aonprd.com/Spells.aspx?ID=2015): "Whenever an ally adjacent to the tree is hit by a Strike, the tree interposes its
   branches and takes the damage first. Any additional damage beyond what it takes to reduce the tree to 0 Hit Points is dealt to the
   original target." AC 10, 10 HP a rank, 1 minute. */

export const TREE_SPELL = "protector-tree";
/** PF2e Summons Assistant's tree for the spell. Kineticist's Companion has its own, for Timber Sentinel, and works that one itself. */
export const TREE_SOURCE = "Compendium.pf2e-summons-assistant.pf2e-summons-assistant-actors.Actor.jVsAEp6bR4mXtwHQ";
export const TREE_LASTS = 60;

/** A Strike's roll options: PF2e 8.7.2 gives a character's Strike `action:strike`, an NPC's only its action's slug, which starts with
    `self:` on the attack and `origin:` on damage taken. (`target:` is the creature hit: not read.) */
const STRIKES = ["action:strike", "self:action:slug:strike", "origin:action:slug:strike"];
export const isStrike = options => STRIKES.some(s => (options instanceof Set ? options.has(s) : !!options?.includes?.(s)));

/** Is this damage a Strike's that hit? options: the application's roll options (a Set or a list); outcome: its degree of success. Only a
    Strike's own damage counts: not a spell attack's, a save's, or a tick of persistent damage. */
export function strikeHit({ options = [], outcome = null } = {}) {
  const o = options instanceof Set ? options : new Set(options ?? []);
  if (!isStrike(o)) return false;
  const degree =
    outcome ?? (o.has("check:outcome:critical-success") ? "criticalSuccess" : o.has("check:outcome:success") ? "success" : null);
  return degree === "success" || degree === "criticalSuccess";
}

/** What the tree takes of a hit. parts: [{ total, later }] in the roll's order (later: persistent damage that only starts, which isn't
    damage yet); hp: the tree's. Answers { hit, took, left: [each part's total after it] }: the tree takes the parts in order until its HP
    are gone. */
export function treeShare(parts, hp) {
  let room = Math.max(0, Math.floor(Number(hp) || 0));
  const left = [];
  let hit = 0,
    took = 0;
  for (const p of parts ?? []) {
    const n = Math.max(0, Number(p.total) || 0);
    if (p.later || !n) {
      left.push(n);
      continue;
    }
    const k = Math.min(n, room);
    hit += n;
    took += k;
    room -= k;
    left.push(n - k);
  }
  return { hit, took, left };
}

/** Which running cast of the spell made this tree: the last one begun by the time the tree stood. runs: the caster's running spells;
    start: the world time the tree came, or null when nothing says. */
export function castOf(runs, start = null) {
  const mine = (runs ?? []).filter(r => r?.slug === TREE_SPELL && (start == null || (!(r.at > start) && start - r.at < TREE_LASTS)));
  return mine.reduce((best, r) => (!best || r.at >= best.at ? r : best), null);
}

/** One tree per hit: the one with the most HP. trees: [{ hp }]. */
export const strongest = trees => (trees ?? []).reduce((best, t) => (!(t.hp > 0) || (best && best.hp >= t.hp) ? best : t), null);

/** The card's words. rec: { treeName, took, hit, left, short }; who: the creature the Strike hit. */
export function treeWords(rec, who) {
  const { treeName, took, hit, left, short = 0 } = rec ?? {};
  const rest = hit - took - short;
  const state = left > 0 ? `${left} HP left` : "it has no HP left";
  const main =
    rest > 0 || short > 0
      ? `${treeName} takes ${took} of the ${hit} damage first (${state}); ${rest > 0 ? `${rest} goes on to ${who}` : `${who} takes the rest`}.`
      : `${treeName} takes all ${hit} damage (${state}).`;
  return main;
}
/** The GM's line when the tree had less HP than the page that applied the damage thought (two hits at once): what is still owed. */
export const shortWords = (rec, who) =>
  rec?.short > 0 ? `(GM) The tree had only ${rec.took} HP by then: ${who} still takes ${rec.short} of this damage.` : null;
