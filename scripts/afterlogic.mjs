/* Pure logic of the after-effects (0.3.0): what an action leaves behind. No Foundry globals, so the unit tests run it in plain Node. */

/** PF2e's own effects (PF2e 8.7.0 compendium uuids, read live 2026-11-28). */
export const FX = {
  treatWounds: "Compendium.pf2e.feat-effects.Item.Lb4q2bBAgxamtix5" /* Effect: Treat Wounds Immunity, 1 hour */,
  battleMedicine: "Compendium.pf2e.feat-effects.Item.2XEYQNZTCGpdkyR6" /* Effect: Battle Medicine Immunity, 1 day */,
  shieldImmunity: "Compendium.pf2e.spell-effects.Item.QF6RDlCoTvkVHRo4" /* Effect: Shield Immunity, 10 minutes */,
  shieldSpell: "Compendium.pf2e.spell-effects.Item.Jemq5UknGdMO7b73" /* Spell Effect: Shield */,
  guidanceImmunity: "Compendium.pf2e.spell-effects.Item.3LyOkV25p7wA181H" /* Effect: Guidance Immunity, 1 hour */,
  treatPoison: "Compendium.pf2e.other-effects.Item.1FrAlPeNseApVrX3" /* Effect: Treat Poison (bonus by degree) */,
  treatDisease: "Compendium.pf2e.other-effects.Item.TGGdM7XnjQkkijK7" /* Effect: Treat Disease (bonus by degree) */,
};

/** Spells whose own immunity stops a second one for a while: the cast's slug → the immunity effect. Shield's starts only after a
    Shield Block; Guidance's on every cast ("Either way, the target is then temporarily immune for 1 hour"). */
export const SPELL_COOLDOWN = { shield: { uuid: FX.shieldImmunity, onCast: false }, guidance: { uuid: FX.guidanceImmunity, onCast: true } };

const outcomeNames = ["criticalFailure", "failure", "success", "criticalSuccess"];
/** A check's degree of success, 0 to 3, from PF2e's outcome word or number; null when unknown. */
export function degreeOf(outcome) {
  if (typeof outcome === "number" && outcome >= 0 && outcome <= 3) return outcome;
  const i = outcomeNames.indexOf(outcome);
  return i < 0 ? null : i;
}

/** What kind of card leaves an after-effect behind, or null. m: a message or its data. Kinds:
    "medicine" (PF2e's own Treat Wounds check: a check with the action's roll option and its healing trait; also used
    from the Battle Medicine feat's link), "workbench" (PF2e Workbench's Treat Wounds and Battle Medicine macro: its result card,
    flagged treat_wounds_battle_medicine, one a patient), "treat-poison", "treat-disease", "demoralize" (those actions' checks), and
    "damage" (a damage-taken card: a Shield Block with the Shield spell is read from its words). A hero point's reroll is a card of
    its kind too (0.6.1): its result replaces the first one's (`after.mjs` puts back what the first did). */
export function afterKind(m) {
  const f = m?.flags ?? {};
  if (f.treat_wounds_battle_medicine) return "workbench";
  const ctx = f.pf2e?.context;
  if (!ctx?.type) return null;
  if (ctx.type === "damage-taken") return "damage";
  if (!/-check$/.test(ctx.type)) return null;
  const o = new Set(ctx.options ?? []);
  /* PF2e's own action carries the action's traits (healing, manipulate); Workbench's own check is a bare Medicine roll with no traits,
     and the healing roll after PF2e's check copies its context but points back at it (origin.messageId). PF2e's treatWoundsMacroFlag
     is no sign: it is written by an update after the card renders on the rolling page (test build 1, found live). */
  if (o.has("action:treat-wounds")) return (ctx.traits ?? []).includes("healing") && !f.pf2e.origin?.messageId ? "medicine" : null;
  if (o.has("action:treat-poison")) return "treat-poison";
  if (o.has("action:treat-disease")) return "treat-disease";
  if (o.has("action:demoralize")) return "demoralize";
  return null;
}

/** Does a card's text say a shield took damage (PF2e's DamagedForNShield and ShieldAbsorbsAll lines)? templates: those two strings
    from the language file, with {placeholders} and <tags>; text: the card's text without tags. */
export function shieldBlocked(text, templates) {
  const plain = String(text ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (templates ?? []).filter(Boolean).some(t => {
    const parts = String(t)
      .replace(/<[^>]+>/g, "")
      .split(/\{[^}]+\}/)
      .map(s => s.trim())
      .filter(Boolean);
    if (!parts.length) return false;
    const re = new RegExp(parts.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*")).join("[\\s\\S]*"), "i");
    return re.test(plain);
  });
}

/** How long a medicine immunity lasts (Rules: Treat Wounds, Battle Medicine, Continual Recovery, Robust Health, Godless Healing,
    Forensic Medicine Methodology). m: { bm: it is Battle Medicine, healer: the healer's feat and feature slugs, patient: the
    patient's, degree: 0..3 }. Answers { value, unit }. */
export function medicineDuration(m = {}) {
  const h = new Set(m.healer ?? []),
    p = new Set(m.patient ?? []);
  if (!m.bm) return h.has("continual-recovery") ? { value: 10, unit: "minutes" } : { value: 1, unit: "hours" };
  if (p.has("robust-health") || p.has("godless-healing")) return { value: 1, unit: "hours" };
  if (h.has("forensic-medicine-methodology") && (m.degree ?? 0) >= 2) return { value: 1, unit: "hours" };
  return { value: 1, unit: "days" };
}

/** Frightened from Demoralize: critical success 2, success 1, otherwise 0. */
export const demoralizeFrightened = degree => (degree === 3 ? 2 : degree === 2 ? 1 : 0);

/** How long a target is immune to a creature's Demoralize (0.14.4), read from the two creatures' own abilities: 10 minutes, unless one says
    otherwise ("immune ... for only 1 round, instead of 10 minutes", "isn't temporarily immune ... unless you critically fail the check").
    own: the demoralizer's abilities [{ name, text }]; theirs: the target's; elf: the demoralizer is one; bleeding: a creature with
    persistent bleed damage is within 30 feet of the target. Answers { duration (null: none at all), why (the ability's name), gm: [lines:
    an ability used only now and then, which the module can't see in use] }. */
export function demoralizeImmunity({ degree = null, own = [], theirs = [], elf = false, bleeding = false } = {}) {
  const out = { duration: { value: 10, unit: "minutes" }, why: null, gm: [] };
  const time = t => {
    const m = /\bfor (?:only )?(\d+) (round|minute|hour|day)s?\b/.exec(t);
    return m ? { value: Number(m[1]), unit: `${m[2]}s` } : null;
  };
  const set = (duration, why) => Object.assign(out, { duration, why });
  for (const { name, text } of theirs) {
    const m = /when a non-elf attempts to demoralize you, you become temporarily immune for [^.]*/.exec(String(text ?? "").toLowerCase());
    if (m && !elf) set(time(m[0]) ?? out.duration, name);
  }
  for (const { name, text } of own) {
    const all = String(text ?? "").toLowerCase().replace(/\u2019/g, "'");
    if (!/\bdemoraliz/.test(all)) continue;
    for (const t of all.split(/(?<=[.!?])\s+/)) {
      if (/\b(?:doesn't become|isn't) temporarily immune to [^.]*\bdemoralize\b[^.]*\bunless\b[^.]*\bcritically fails?\b/.test(t)) {
        if (degree > 0 && (bleeding || !/\bpersistent bleed\b/.test(all))) set(null, name);
      } else if (/\ba creature you successfully demoralize becomes temporarily immune\b/.test(t)) {
        if (degree >= 2) set(time(t) ?? out.duration, name);
      } else if (/\bbecome immune to [^.]*\battempts to demoralize them for [^.]* after each attempt\b/.test(t)) set(time(t) ?? out.duration, name);
      else if (
        (degree === 3 && /\bon a critical success, that target doesn't become temporarily immune\b/.test(t)) ||
        /\bdemoralize attempts\b[^.]*\bdon't cause the target to become temporarily immune\b/.test(t) ||
        /\bignore that creature's temporary immunity to your demoralize\b/.test(t)
      )
        out.gm.push(`If ${name} was in use, the Demoralize immunity may not count: the GM's call.`);
    }
  }
  return out;
}

/** Treat Poison's and Treat Disease's bonus to the patient's next save: critical success +4, success +2, critical failure −2,
    failure nothing (null). */
export const treatBonus = degree => (degree === 3 ? 4 : degree === 2 ? 2 : degree === 0 ? -2 : null);

/** Which immunity types stop Demoralize's frightened (its traits: auditory, concentrate, emotion, fear, mental). immunities: the
    target's immunity types; seen: it was a glare, not words (Intimidating Glare: visual instead of auditory). Answers the one found, or null. */
export function frightenedImmunity(immunities, { seen = false } = {}) {
  const im = new Set(immunities ?? []);
  /* 0.14.14: a deafened creature is immune to auditory effects, a blinded one to visual */
  return ["frightened", "fear-effects", "emotion", "mental", seen ? "visual" : "auditory"].find(x => im.has(x)) ?? null;
}

/** "1 hour", "10 minutes", "1 day". */
export function durationWords(d) {
  if (!d?.value) return "a while";
  const unit = String(d.unit ?? "").replace(/s$/, "");
  return `${d.value} ${unit}${d.value === 1 ? "" : "s"}`;
}

/** What a medicine immunity, a cooldown or a bonus is called on a card. */
export function afterWhat(row) {
  switch (row.what) {
    case "treat-wounds":
      return "Treat Wounds";
    case "battle-medicine":
      return `${row.by ?? "the healer"}'s Battle Medicine`;
    case "demoralize":
      return `${row.by ?? "the demoralizer"}'s Demoralize`;
    case "shield":
      return "Shield";
    case "guidance":
      return "Guidance";
    default:
      return row.what ?? "it";
  }
}

/** How many patients one Medicine check treats (0.14.14): one, or with Ward Medic 2 as an expert, 4 as a master, 8 as a legend; Battle
    Medicine always one. healer: its feats' slugs; rank: its Medicine proficiency (0 to 4). */
export const patientLimit = ({ bm = false, healer = [], rank = 0 } = {}) =>
  bm || ![...healer].includes("ward-medic") ? 1 : ({ 2: 2, 3: 4, 4: 8 }[Number(rank)] ?? 1);

/** The after-effect line. rows: [{ name, state, what, by?, duration?, frightened?, bonus?, against?, immune?, hidden? }]; states:
    on (made), already (this card's, or another module's copy made just now), before (immune already, from earlier: nothing new),
    renewed (Treat Poison's or Treat Disease's bonus replaced), shield (the Shield spell ended after a Shield Block), nopatient,
    pick (more targeted than the check treats: GM only, 0.14.14), nodegree (Treat Poison or Treat Disease rolled with no DC: GM only),
    error. gm: false keeps hidden creatures and immunity details to the GM. */
export function afterWords(rows, { undone = false, gm = true } = {}) {
  if (undone) return ["After-effects: undone by the GM."];
  const list = gm
    ? rows
    : rows.filter(r => !r.hidden && r.state !== "already" && r.state !== "error").map(r => (r.byHidden ? { ...r, by: null } : r)); /* CM-24 */
  const out = [];
  for (const r of list) {
    const what = afterWhat(r),
      dur = durationWords(r.duration);
    switch (r.state) {
      case "on":
        if (r.bonus != null) {
          out.push(
            `${r.name}: ${r.bonus > 0 ? `+${r.bonus} circumstance bonus` : `${r.bonus} circumstance penalty`} to the next save against ${r.against}.`
          );
          break;
        }
        if (r.what === "demoralize") {
          const fr = r.frightened
            ? `is frightened ${r.frightened}`
            : r.immune && gm
              ? `isn't frightened (immune: ${r.immune})`
              : r.frightenedKept
                ? `stays frightened ${r.frightenedKept}`
                : null;
          out.push(
            r.free
              ? `${r.name} ${fr ? `${fr} and ` : ""}isn't made immune to ${what}${gm ? ` (${r.free})` : ""}.`
              : `${r.name} ${fr ? `${fr} and ` : ""}is immune to ${what} for ${dur}${r.because && gm ? ` (${r.because})` : ""}.`
          );
          if (gm) out.push(...(r.gm ?? []));
          break;
        }
        out.push(`${r.name} is now immune to ${what} for ${dur}.`);
        break;
      case "renewed":
        out.push(
          `${r.name}: ${r.bonus > 0 ? `+${r.bonus} circumstance bonus` : `${r.bonus} circumstance penalty`} to the next save against ${r.against} (replaces the earlier one).`
        );
        break;
      case "wounded":
        out.push(`${r.name}'s wounded ${r.woundedFrom} ends: Treat Wounds restored HP.`);
        break;
      case "shield":
        out.push(`${r.name}'s Shield spell ends after the Shield Block; no Shield again for ${dur}.`);
        break;
      case "before":
        out.push(
          `${r.name} was already immune to ${what}${r.what === "demoralize" ? ": this Demoralize has no effect" : r.what === "treat-wounds" || r.what === "battle-medicine" ? ": the GM decides whether this one counts" : ""}.`
        );
        if (gm) out.push(...(r.gm ?? []));
        break;
      case "already":
        out.push(`${r.name} already had it from this ${r.what === "shield" ? "block" : "action"}.`);
        break;
      case "pick":
        if (!gm || r !== list.find(x => x.state === "pick")) break; /* one line for all of them */
        out.push(
          `More are targeted than the ${r.takes === 1 ? "one" : r.takes} this treats: pick the patient (${list.filter(x => x.state === "pick").map(x => x.name).join(", ")}).`
        );
        break;
      case "nopatient":
        out.push(
          `No patient was targeted: put ${what}${["treat-wounds", "battle-medicine"].includes(r.what) ? " immunity" : "'s effect"} on by hand.`
        );
        break;
      case "rolledBy":
        out.push(`Counted as ${r.name}'s Battle Medicine (its card came just before), though the check was rolled on ${r.roller}'s sheet: the GM may reroll it with ${r.name}'s Medicine.`);
        break;
      case "nodegree":
        out.push(`${r.what} was rolled with no DC, so its result isn't known: put its effect on by hand.`);
        break;
      case "error":
        out.push(`Something went wrong putting it on ${r.name} (see the console).`);
        break;
    }
  }
  return out;
}
