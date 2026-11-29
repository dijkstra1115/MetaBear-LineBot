// Replay helpers for /live/?replay=<id>: a track-record trade (public/track-record/cards.json)
// rebuilt minute by minute, as the desk would have shown it. Pure functions of the card and a time,
// so tests can check them without a page.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A minute's bar as far as `f` (0–1) into it: the price runs open → low → high → close on a rising bar, open → high → low → close on a falling one. */
export function partial([t, o, h, l, c], f) {
  const pts = c >= o ? [o, l, h, c] : [o, h, l, c];
  const k = clamp(f * 3, 0, 2.9999);
  const i = Math.floor(k);
  const price = pts[i] + (pts[i + 1] - pts[i]) * (k - i);
  const seen = [...pts.slice(0, i + 1), price];
  return [t, o, Math.max(...seen), Math.min(...seen), price];
}

export const postedT = (card) => Date.parse(card.posted.replace(/\+08:00$/, ":00+08:00"));

/** The trade as the desk would have shown it at time T: posted (pending), open, or closed. */
export function replayPosition(card, T) {
  const posted = Math.min(postedT(card), card.openT);
  if (T < posted) return null;
  const pending = T < card.openT;
  const closed = Boolean(card.exit && T >= card.exit.t);
  const leg = [...card.legs].reverse().find((l) => l.t <= T) ?? card.legs[0];
  const dir = card.side === "long" ? 1 : -1;
  const targets = (card.targets?.length ? [...card.targets] : [leg.target]).sort((a, b) => dir * (a - b));
  const stop = pending ? card.legs[0].stop : leg.stop;
  return {
    market: card.market,
    side: card.side,
    entry: card.entry,
    stop: card.legs[0].stop,
    currentStop: stop,
    targets,
    note: card.logic[0]?.text ?? "",
    postedAt: new Date(posted).toISOString(),
    openedAt: new Date(card.openT).toISOString(),
    closedAt: closed ? new Date(card.exit.t).toISOString() : null,
    exit: closed ? card.exit.price : null,
    r: closed ? card.exit.r : null,
    label: closed ? card.exit.label : null,
    pending,
    // Partial closes so far (the last fill is the exit itself).
    fills: card.fills.slice(0, -1).filter((f) => f.t <= T),
    // The engine fills at the stop or the target when touched; the minute's path can overshoot.
    bounds: [Math.min(stop, ...targets), Math.max(stop, ...targets)],
  };
}
