/* The server's clock, as this page best knows it (code review CM-13, 0.13.6). A document's `_stats.createdTime` is the server's time;
   `Date.now()` is this computer's, which can be off by seconds or minutes. Every time this page makes a document, the gap between
   the two is noted (the newest few, the middle one kept), so "made in the last 10 seconds" compares the server's time with the
   server's. No imports: every file may use it. */
const gaps = [];
let gap = 0;

/** Note a document this page just made: its server-stamped time against this page's clock now. A sample more than 5 minutes from
    the gap so far is left out once a few are known (a restored copy can carry its old stats: review 0.13.6, finding 9). */
export function noteMade(doc) {
  const t = doc?._stats?.createdTime;
  if (!Number.isFinite(t)) return;
  const g = t - Date.now();
  if (gaps.length >= 3 && Math.abs(g - gap) > 300000) return;
  gaps.push(g);
  if (gaps.length > 7) gaps.shift();
  gap = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
}

/** The server's time now, as near as this page can tell. */
export const serverNow = () => Date.now() + gap;

/** When a document was made, by the server's clock (a chat card's own timestamp, the making page's clock, only when it has no stats:
    in Foundry 14 every stored document has them). */
export const madeAt = doc => {
  const t = doc?._stats?.createdTime ?? doc?.timestamp;
  return Number.isFinite(t) ? t : null;
};

/** How long ago (ms) a document was made, by the server's clock; Infinity when unknown. */
export const ageOf = doc => {
  const t = madeAt(doc);
  return t == null ? Infinity : serverNow() - t;
};

/** Wire the notes (main.mjs, at init): the chat cards this page makes (always new: never a restored copy). */
export function clockHooks() {
  Hooks.on("createChatMessage", (m, _o, userId) => {
    if (userId === game.user?.id) noteMade(m);
  });
}
