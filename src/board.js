// Post-it board geometry. No React or DOM, so it can be tested on its own.
//
// Each note stores its position like this:
//   x: fraction of the free width (0 = against the left, 1 = against the right),
//      so it stays inside the board even if you resize the window;
//   y: pixels from the top (the board grows downward and scrolls if needed);
//   z: stacking order (the last one you move ends up on top).
// Notes without a position (from before this version) are laid out automatically in two columns.

export const GAP = 12;
export const PAD = 6;

// Post-it size based on board width: two columns, between 118 and 158 px.
export function noteSize(boardWidth) {
  const width = Math.round(Math.max(118, Math.min(158, (boardWidth - PAD * 2 - GAP) / 2)));
  return { width, height: Math.round(width * 0.74) };
}

const free = (boardWidth, size) => Math.max(1, boardWidth - PAD * 2 - size.width);

export const toPixels = (pos, boardWidth, size) => ({ left: PAD + pos.x * free(boardWidth, size), top: pos.y });
export const toPosition = (left, top, boardWidth, size) => ({
  x: Math.min(1, Math.max(0, (left - PAD) / free(boardWidth, size))),
  y: Math.max(PAD, Math.round(top)),
});

// Slot n of the automatic grid (two columns).
export function slot(index, boardWidth, size) {
  const column = index % 2;
  const row = Math.floor(index / 2);
  return { x: column, y: PAD + row * (size.height + GAP) };
}

// Position of each note: the saved one or, if none, the next free grid slot.
export function layout(notes, boardWidth) {
  const size = noteSize(boardWidth);
  const placed = [];
  const result = new Map();
  for (const note of notes) {
    if (Number.isFinite(note.x) && Number.isFinite(note.y)) {
      const pos = { x: note.x, y: note.y };
      result.set(note.id, pos);
      placed.push(toPixels(pos, boardWidth, size));
    }
  }
  let next = 0;
  for (const note of notes) {
    if (result.has(note.id)) continue;
    const pos = freeSlot(placed, boardWidth, size, next);
    next = pos.index + 1;
    result.set(note.id, { x: pos.x, y: pos.y });
    placed.push(toPixels(pos, boardWidth, size));
  }
  return { size, positions: result };
}

const overlap = (a, b, size) => {
  const w = Math.max(0, Math.min(a.left, b.left) + size.width - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.top, b.top) + size.height - Math.max(a.top, b.top));
  return (w * h) / (size.width * size.height);
};

// First grid slot that doesn't cover (by more than 25 %) any post-it already placed.
export function freeSlot(placed, boardWidth, size, from = 0) {
  for (let index = from; index < from + 400; index += 1) {
    const pos = slot(index, boardWidth, size);
    const px = toPixels(pos, boardWidth, size);
    if (placed.every((other) => overlap(px, other, size) <= 0.25)) return { ...pos, index };
  }
  return { ...slot(from, boardWidth, size), index: from };
}

// Height the board needs so the lowest post-it is visible.
export function boardHeight(pixels, size, minimum) {
  return Math.max(minimum, ...pixels.map((p) => p.top + size.height + PAD + 4));
}

// Small fixed tilt for each note (between −3° and 3°), always the same for the same note.
export function tilt(id) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return ((Math.abs(hash) % 61) - 30) / 10;
}
