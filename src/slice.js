// Geometry of the "slice note" gesture. No React or DOM, so it can be tested on its own.

export const SLICE = {
  holdMs: 250,        // time holding the button still before the knife appears
  holdTolerance: 6,
  touchTolerance: 10, // with a finger (shakier than a mouse); px the pointer may move while waiting without cancelling
  // Horizontal slice (side to side): crossing MORE than half the width is enough → one note.
  // Vertical slice (top to bottom): must cross the WHOLE height → lets you slice several in a row.
  minHorizontal: 0.5,
  minVertical: 0.97,  // 100 %, with margin for pixel rounding
  nearHorizontal: 0.2, // from here the note shakes and warns, but isn't sliced
  nearVertical: 0.35,
  minSpeed: 0.25,     // px/ms inside the note (≈ crossing a 330 px note in 1.3 s)
};

const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, t: p.t + (q.t - p.t) * t });

export const contains = (r, p) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;

// Clips segment p→q to the rectangle (Liang–Barsky). Returns [t0, t1] or null.
function clip(p, q, r) {
  const dx = q.x - p.x, dy = q.y - p.y;
  let t0 = 0, t1 = 1;
  for (const [edge, delta] of [[p.x - r.left, -dx], [r.right - p.x, dx], [p.y - r.top, -dy], [r.bottom - p.y, dy]]) {
    if (delta === 0) { if (edge < 0) return null; continue; }
    const t = edge / delta;
    if (delta < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
    else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [t0, t1];
}

// Measures one pass of the stroke through a note.
// axis: 'h' if the slice is more sideways than vertical, 'v' otherwise.
// coverage: how much of the note's width (h) or height (v) was crossed (1 = all of it).
export function measurePass(points, rect) {
  const inside = [];
  if (points.length === 1 && contains(rect, points[0])) inside.push(points[0]);
  for (let i = 1; i < points.length; i += 1) {
    const span = clip(points[i - 1], points[i], rect);
    if (!span) continue;
    const a = lerp(points[i - 1], points[i], span[0]);
    const last = inside.at(-1);
    if (!last || last.x !== a.x || last.y !== a.y) inside.push(a);
    inside.push(lerp(points[i - 1], points[i], span[1]));
  }
  const none = { axis: 'h', coverage: 0, speed: 0, from: null, to: null };
  if (inside.length < 2) return none;
  const from = inside[0], to = inside.at(-1);
  const chord = Math.hypot(to.x - from.x, to.y - from.y);
  if (chord < 1) return none;
  const axis = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? 'h' : 'v';
  const key = axis === 'h' ? 'x' : 'y';
  let min = Infinity, max = -Infinity, length = 0;
  inside.forEach((p, i) => {
    min = Math.min(min, p[key]); max = Math.max(max, p[key]);
    if (i) length += Math.hypot(p.x - inside[i - 1].x, p.y - inside[i - 1].y);
  });
  const size = axis === 'h' ? rect.right - rect.left : rect.bottom - rect.top;
  return {
    axis,
    coverage: Math.min(1, (max - min) / size),
    speed: length / Math.max(to.t - from.t, 1),
    from, to,
  };
}

// cut: sliced · slow: enough, but too slow · near: almost · none: nothing.
export function verdict(m) {
  const horizontal = m.axis === 'h';
  const enough = horizontal ? m.coverage > SLICE.minHorizontal : m.coverage >= SLICE.minVertical;
  if (enough) return m.speed >= SLICE.minSpeed ? 'cut' : 'slow';
  if (m.coverage >= (horizontal ? SLICE.nearHorizontal : SLICE.nearVertical)) return 'near';
  return 'none';
}

// Splits the rectangle (local coordinates) along the slice line into two polygons.
export function splitRect(width, height, from, to) {
  const corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  const nx = -(to.y - from.y), ny = to.x - from.x;
  const side = (p) => (p.x - from.x) * nx + (p.y - from.y) * ny;
  const half = (sign) => {
    const out = [];
    corners.forEach((p, i) => {
      const q = corners[(i + 1) % 4];
      const sp = side(p) * sign, sq = side(q) * sign;
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }); }
    });
    return out;
  };
  const len = Math.hypot(nx, ny) || 1;
  return [{ poly: half(1), nx: nx / len, ny: ny / len }, { poly: half(-1), nx: -nx / len, ny: -ny / len }];
}
