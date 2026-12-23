/* Where this module's windows open (0.14.5): the pure logic, no Foundry globals. */

/** How near two windows' corners may be before one hides the other's title bar. */
const NEAR = 12;

/** A place no open window's corner already takes: from `spot` one title bar down and right at a time; past the screen's edge it starts again
    at the top left. taken: the open windows' { left, top }; size: this window's { width, height }; view: the screen's; avoid: a rectangle to
    stay clear of as well (then it steps away from it: to the left when `spot` is on its left). */
export function freeSpot(spot, taken = [], { size = {}, view = {}, step = 36, avoid = null } = {}) {
  const maxLeft = Math.max(0, (view.width ?? Infinity) - (size.width ?? 0)),
    maxTop = Math.max(0, (view.height ?? Infinity) - (size.height ?? 0));
  const inside = p => ({ left: Math.min(Math.max(0, p.left), maxLeft), top: Math.min(Math.max(0, p.top), maxTop) });
  const hit = p =>
    taken.some(t => Math.abs(t.left - p.left) < NEAR && Math.abs(t.top - p.top) < NEAR) || (!!avoid && covers(p, size, avoid));
  const side = avoid && spot.left < avoid.left ? -1 : 1;
  let at = inside(spot);
  for (let i = 0; i < 40 && hit(at); i++) {
    const left = at.left + side * step,
      top = at.top + step;
    at = inside({ left: left > maxLeft ? 0 : left < 0 ? maxLeft : left, top: top > maxTop ? 0 : top });
  }
  /* no room clear of it on this screen: at least not over another window */
  return avoid && hit(at) ? freeSpot(spot, taken, { size, view, step }) : at;
}

/** Beside a chat card, level with the button pressed: left of the card, right of it when there is no room, always on the screen.
    card and button: their rectangles; size: the window's; view: the screen's; right: try its right side first (a token: the lists are on
    the left); level: its top level with the card's, not with the button. */
export function besideSpot(card, button, { size = {}, view = {}, gap = 12, right = false, level = false } = {}) {
  const w = size.width ?? 0,
    h = size.height ?? 0,
    before = card.left - w - gap,
    after = card.right + gap,
    fits = after + w <= view.width;
  const left = fits && (right || before < 0) ? after : Math.max(0, before);
  return { left, top: Math.min(Math.max(0, level ? card.top : button.top - h / 2), Math.max(0, view.height - h)) };
}

/** Whether a window at `spot` would lie over any of `card` (rectangles; a side that isn't known reaches all the way). */
export function covers(spot, size, card) {
  const { left = -Infinity, right = Infinity, top = -Infinity, bottom = Infinity } = card;
  return spot.left < right && spot.left + (size.width ?? 0) > left && spot.top < bottom && spot.top + (size.height ?? 0) > top;
}
