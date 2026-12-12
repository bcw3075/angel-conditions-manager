/* First aid, help with persistent damage, and "spend an Interact action to end it" (0.13.1, audit rows D6 and D7), pure logic: no
   Foundry globals. Administer First Aid and assisted recovery: Player Core pp. 228 and 445 (https://2e.aonprd.com/Actions.aspx?ID=2365,
   https://2e.aonprd.com/Conditions.aspx?ID=86). */
import { conditionsIn, sentencesOf } from "./counteractlogic.mjs";

/** "The creature can spend an Interact action rubbing its eyes to end the blinded condition" (and Coral Scourge's scrape). From a
    result's text: [{ slug, n (Interact actions), to: 0 | null, by: 1 | null, endsSpell }]. Conditional ones ("if the creature moves
    outside the area") are left to the GM. */
export function readInteract(text) {
  const out = [];
  for (const s of sentencesOf(text)) {
    if (!/\binteract\b/i.test(s) || /\bif the creature moves\b|\bonly if\b/i.test(s)) continue;
    if (/\bcan(?:'|no)t\b[^.]*\binteract\b|\bunable to\b[^.]*\binteract\b/i.test(s)) continue; /* review B2: "can't use Interact actions" */
    const n = /\b(\d+|two|three) interact actions\b/i.exec(s)?.[1];
    const count = n ? Number(n) || { two: 2, three: 3 }[n.toLowerCase()] : 1;
    /* review B2: the condition it ends ("to end the blinded condition", "removing the dazzled"), else every one the sentence names */
    const named = /\b(?:end|ending|remove|removing|decreasing|reduces?)\b(?: (?:this|the|its|their))? (.+?) condition\b/i.exec(s);
    let slugs = named ? conditionsIn(named[1]) : [];
    if (!slugs.length) slugs = conditionsIn(s);
    if (/\bnot the (\w+) condition\b/i.test(s)) slugs = slugs.filter(x => x !== /\bnot the (\w+) condition\b/i.exec(s)[1].toLowerCase());
    const by = /\breduces? (?:its|their) \w+ condition by 1\b/i.test(s) ? 1 : null;
    for (const slug of slugs) out.push({ slug, n: count, to: by ? null : 0, by, endsSpell: /\bending the spell\b/i.test(s) });
  }
  return out;
}

/** The words of an Interact button: "Interact: end blinded" or "Interact (1 of 3): end blinded". */
export const interactLabel = (x, done = 0) =>
  `Interact${x.n > 1 ? ` (${done + 1} of ${x.n})` : ""}: ${x.by ? `lower ${x.slug} by 1` : `end ${x.slug}`}`;

/* ---------- first aid and assisted recovery (D6) ---------- */

/** The DC of an assisted recovery: 15, or 10 for particularly fitting help (persistent damage, Player Core p. 445). */
export const assistDC = fitting => (fitting ? 10 : 15);

/** What a first aid check card is: "stabilize" | "stop-bleeding" | null, from its roll options. */
export function firstAidKind(options = []) {
  const o = new Set(options);
  if (o.has("action:administer-first-aid:stabilize")) return "stabilize";
  if (o.has("action:administer-first-aid:stop-bleeding")) return "stop-bleeding";
  return null;
}

/** A damage formula's average ("2d6+1": 8), to tell the higher of two bleeds (review B11). */
export function formulaAverage(f) {
  let total = 0;
  const s = String(f ?? "").replace(/\s+/g, "");
  for (const m of s.matchAll(/([+-]?)(\d*)d(\d+)/gi)) total += ((m[1] === "-" ? -1 : 1) * (Number(m[2]) || 1) * (Number(m[3]) + 1)) / 2;
  for (const m of s.replace(/[+-]?\d*d\d+/gi, "").matchAll(/([+-]?\d+)/g)) total += Number(m[1]);
  return total;
}

/** A flat check's result against a DC: success when the d20 meets it. */
export const flatPassed = (die, dc) => Number(die) >= Number(dc);

/** The words of a help card. rec: { kind, name, rows }; gm. */
export function helpWords(rec, { gm = false } = {}) {
  if (!rec) return [];
  const out = [];
  for (const r of rec.rows ?? []) {
    if (r.hidden && !gm) continue;
    if (r.state === "stabilized") out.push(`${r.name} is stabilized: dying ends (it stays unconscious).`);
    else if (r.state === "worse") out.push(`${r.name}'s dying goes up by 1 (critical failure).`);
    else if (r.state === "stopped") out.push(`${r.name}: the ${r.what} stops (flat check ${r.die} against DC ${r.dc}).`);
    else if (r.state === "goes on") out.push(`${r.name}: the ${r.what} goes on (flat check ${r.die} against DC ${r.dc}).`);
    else if (r.state === "bled") out.push(`${r.name} takes its ${r.what} damage at once (critical failure).`);
    else if (r.state === "no bleed") out.push(`${r.name} isn't bleeding.`);
    else if (r.state === "not dying") out.push(`${r.name} isn't dying.`);
    else if (r.state === "ended") out.push(`${r.name}: ${r.what} ends (an Interact).`);
    else if (r.state === "lowered") out.push(`${r.name}: ${r.what} goes from ${r.from} to ${r.to} (an Interact).`);
    else if (r.state === "step") out.push(`${r.name}: Interact ${r.done} of ${r.n} on ${r.what}.`);
    else if (r.state === "held") out.push(`${r.name}: ${r.what} is held${gm && r.why ? ` (${r.why})` : ""}.`);
    else if (r.state === "gm" && gm) out.push(`${r.name}: ${r.why} The GM decides.`);
  }
  /* review B10: a dying change is undone on its own dying card */
  if (gm && (rec.rows ?? []).some(r => r.card && (r.state === "stabilized" || r.state === "worse")))
    out.push("Its Undo is on the dying card below.");
  if (rec.undone) out.push("Undone by the GM.");
  return out;
}
