/* Which of this module's chat card flags a player's own page may write (code review CMS-1, 0.13.4). Pure: no Foundry globals.
   Foundry lets any player create (or update) their own chat message with any flags, so a message with this module's Undo data on it
   could be forged from the console, and a GM's Undo click would then do what the forged data says. Everything this module acts on is
   written by a GM's page, except the keys below, which a player's page writes on its own cards: the targets kept as a card is made, a
   damage card's dealt figure and what a Protector Tree owes for it (0.14.20), a player's counteract roll card, and the whispered requests a player's button sends to the active GM
   (`ask`, 0.13.5: each is checked for its author where it is answered). Anything else under this module's scope that a player's page
   writes is taken off again by the GMs' pages (main.mjs). */
export const PLAYER_KEYS = Object.freeze(["targets", "dealt", "treeHit", "handled", "handOver", "counterRoll", "ask"]);

/** The flags this module keeps on a creature that drive a GM's later action (a reroll's take-back, a suppression's return, an Undo):
    a player's page may not write them on a creature it owns (0.13.5, the actor side of CMS-1). */
export const ACTOR_KEYS = Object.freeze([
  "lastAfter",
  "lastReduce",
  "lastFirstAid",
  "lastRecovery",
  "lastManeuver",
  "lastSpellSave",
  "lastMirror",
  "lastStrike",
  "hitBoon",
  "suppressed",
]);

/** The keys of this module's flag scope (an object, or a change to it) that a player's page may not write. */
export function forgedKeys(scope) {
  if (!scope || typeof scope !== "object") return [];
  return Object.keys(scope)
    .map(k => k.replace(/^-=/, ""))
    .filter(k => !PLAYER_KEYS.includes(k));
}

/** The same for a creature's flags: the ACTOR_KEYS a change (or the whole scope) holds. */
export function forgedActorKeys(scope) {
  if (!scope || typeof scope !== "object") return [];
  return Object.keys(scope)
    .map(k => k.replace(/^-=/, ""))
    .filter(k => ACTOR_KEYS.includes(k));
}

/** The guarded part of a scope: only the given keys, in a fixed order (what the GM-written record covers). */
export function guardedPart(scope, keys) {
  const out = {};
  for (const k of [...keys].sort()) if (scope?.[k] !== undefined) out[k] = scope[k];
  return out;
}

/** JSON with every object's keys sorted, so the same data always gives the same text (a database round trip may reorder keys). */
export function canonical(value) {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value)
    .filter(k => value[k] !== undefined)
    .sort()
    .map(k => `${JSON.stringify(k)}:${canonical(value[k])}`)
    .join(",")}}`;
}

/** What the ready check does with one document's guarded part: "ok" (matches what a GM wrote, or holds nothing), "strip" (it holds data
    no GM page wrote: written while no GM page was open), with the keys to take off. `known` is the record's fingerprint, or undefined. */
export function judge(part, fingerprint, known) {
  const keys = Object.keys(part ?? {});
  if (!keys.length) return { verdict: "ok", keys };
  return known != null && known === fingerprint ? { verdict: "ok", keys } : { verdict: "strip", keys };
}

/** SHA-256 of a string (UTF-8), as hex: plain JavaScript, so every page gives the same answer whatever its context (crypto.subtle is
    only on https and localhost pages) and the answer comes at once (no await, so two quick writes can't note out of order). */
export function sha256(text) {
  const bytes = new TextEncoder().encode(String(text));
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be,
    0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa,
    0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85,
    0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
    0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f,
    0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = bytes.length,
    total = ((len + 9 + 63) >> 6) << 6,
    m = new Uint8Array(total);
  m.set(bytes);
  m[len] = 0x80;
  const bits = len * 8,
    dv = new DataView(m.buffer);
  dv.setUint32(total - 8, Math.floor(bits / 0x100000000));
  dv.setUint32(total - 4, bits >>> 0);
  const w = new Uint32Array(64),
    r = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3),
        s1 = r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0,
        t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return H.map(x => x.toString(16).padStart(8, "0")).join("");
}

/** The record's fingerprint of a guarded part: the first 24 hex digits of the SHA-256 of its canonical text. */
export const fingerprint = part => sha256(canonical(part)).slice(0, 24);

/** The old per-feature request keys (0.13.4 and before): a request still in the chat at the upgrade is taken away (the player asks again). */
export const OLD_REQUEST_KEYS = Object.freeze(["counterAsk", "reliefPick", "helpAsk", "spellEndAsk", "lowerPick"]);
