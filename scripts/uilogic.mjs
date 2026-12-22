/* Where this module's windows open (0.14.5): the pure logic, no Foundry globals. */

/** How near two windows' corners may be before one hides the other's title bar. */
const NEAR = 12;

/** A place no open window's corner already takes: from `spot` one title bar down and right at a time; past the screen's edge it starts again
    at the top left. taken: the open windows' { left, top }; size: this window's { width, height }; view: the screen's. */
export function freeSpot(spot, taken = [], { size = {}, view = {}, step = 36 } = {}) {
  const maxLeft = Math.max(0, (view.width ?? Infinity) - (size.width ?? 0)),
    maxTop = Math.max(0, (view.height ?? Infinity) - (size.height ?? 0));
  const inside = p => ({ left: Math.min(Math.max(0, p.left), maxLeft), top: Math.min(Math.max(0, p.top), maxTop) });
  const hit = p => taken.some(t => Math.abs(t.left - p.left) < NEAR && Math.abs(t.top - p.top) < NEAR);
  let at = inside(spot);
  for (let i = 0; i < 40 && hit(at); i++) {
    const next = { left: at.left + step, top: at.top + step };
    at = inside({ left: next.left > maxLeft ? 0 : next.left, top: next.top > maxTop ? 0 : next.top });
  }
  return at;
}

/** Beside a chat card, level with the button pressed: left of the card, right of it when there is no room, always on the screen.
    card and button: their rectangles; size: the window's; view: the screen's; right: try its right side first (a token: the lists are on
    the left). */
export function besideSpot(card, button, { size = {}, view = {}, gap = 12, right = false } = {}) {
  const w = size.width ?? 0,
    h = size.height ?? 0,
    before = card.left - w - gap,
    after = card.right + gap,
    fits = after + w <= view.width;
  const left = fits && (right || before < 0) ? after : Math.max(0, before);
  return { left, top: Math.min(Math.max(0, button.top - h / 2), Math.max(0, view.height - h)) };
}
