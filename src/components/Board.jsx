import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlarmClock, Check, Pin, Share, Trash2, X } from 'lucide-react';
import { presets, remindLabel, toLocalInput } from '../reminders.js';
import { boardHeight, freeSlot, layout, noteSize, tilt, toPixels, toPosition } from '../board.js';
import { useT } from '../i18n.js';
import { categories, colors } from '../categories.js';
import NoteCard from './NoteCard.jsx';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const DRAG_START = 4;
function swallowClick() {
  const eat = (event) => { event.preventDefault(); event.stopPropagation(); done(); };
  const done = () => { removeEventListener('click', eat, true); clearTimeout(timer); };
  addEventListener('click', eat, true);
  const timer = setTimeout(done, 500);
}
const DRAG_START_TOUCH = 10; // a finger is shakier than a mouse
const HOLD_MS = 250;        // hold to lift a post-it (iPhone)
const buzz = (kind) => window.bruma?.haptic?.(kind);
// While the knife is ready or slicing, post-its can't be dragged.
const slicing = () => Boolean(document.querySelector('.app-shell.slice-ready, .app-shell.is-slicing'));

// Free post-it board.
// · Press and move right away: drag. · Click without moving: enlarges it to read and edit.
// · Hold for a moment: knife to slice (see SliceLayer).
// · The "new" post-it comes out of the face's mouth every time Bruma opens (spit).
// iPhone default zoom: small enough that many post-its fit and read well.
const IOS_ZOOM = 0.7;

export default function Board({ notes, pinned = [], ios = false, visibleIds, category, draft, onDraft, onAdd, onEdit, onDelete, onMenu, onDesk, canMove, spitSignal, faceRef, onFace, onTalk, query, ringId }) {
  const t = useT();
  const scroller = useRef(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [drag, setDrag] = useState(null);         // { id } while dragging (movement happens outside React)
  const [editing, setEditing] = useState(null);   // { id, from: DOMRect }
  const [spit, setSpit] = useState(null);         // { key } the writing post-it is in its slot
  const [spitColor, setSpitColor] = useState(category.color);
  const spitNode = useRef(null);
  const spitField = useRef(null);
  const landed = useRef(null);                    // { id, from: DOMRect } so the stuck note flies to its place
  const [sheet, setSheet] = useState(null);       // iPhone: id of the post-it whose menu is open
  const [zoom, setZoom] = useState(ios ? IOS_ZOOM : 1);            // iPhone: two-finger board zoom
  const zoomBox = useRef(null);
  // iPhone: animations only for the post-it being born, and short.
  const quick = ios ? 0.4 : 1;

  // Changing section: the board is the same (not remounted or re-animated);
  // whatever is open is closed and it scrolls back to the top.
  const firstCategory = useRef(category.id);
  useEffect(() => {
    if (firstCategory.current === category.id) return;
    firstCategory.current = category.id;
    setEditing(null); setSheet(null); setDrag(null);
    gesture.current = null;
    setSpitColor(category.color);
    if (scroller.current) scroller.current.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category.id]);

  useLayoutEffect(() => {
    const node = scroller.current;
    const measure = () => { setWidth(node.clientWidth); setHeight(node.clientHeight); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const { size, positions } = useMemo(() => layout(notes, width || 340), [notes, width]);
  const pixels = new Map([...positions].map(([id, pos]) => [id, toPixels(pos, width || 340, size)]));
  const ordered = [...notes].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));

  // ---------- The writing post-it: always in its fixed slot, above the board ----------
  // No board note can cover it: the slot isn't part of the board.
  useEffect(() => {
    if (!spitSignal) return;
    setSpit({ key: spitSignal });
    setSpitColor(category.color);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spitSignal]);

  // It comes out of the face's mouth and always lands in the same place.
  useLayoutEffect(() => {
    const node = spitNode.current;
    if (!spit || !node) return;
    spitField.current?.focus({ preventScroll: true });
    const face = faceRef.current?.getBoundingClientRect();
    onFace(true);
    const close = setTimeout(() => onFace(false), reduced() ? 120 : 480);
    if (face && !reduced()) {
      const end = node.getBoundingClientRect();
      const dx = face.left + face.width / 2 - (end.left + end.width / 2);
      const dy = face.top + face.height * 0.75 - (end.top + end.height / 2);
      node.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(0.06) rotate(-25deg)`, opacity: 0 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.12) rotate(-25deg)`, opacity: 1, offset: 0.08 },
        { transform: `translate(${dx * 0.35}px, ${dy * 0.35 - 14}px) scale(0.75) rotate(-6deg)`, offset: 0.55 },
        { transform: 'none' },
      ], { duration: 460 * quick, easing: 'cubic-bezier(0.3, 1.25, 0.5, 1)' });
    } else {
      node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140 });
    }
    return () => clearTimeout(close);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spit?.key]);

  function swallow() {
    const node = spitNode.current;
    const face = faceRef.current?.getBoundingClientRect();
    if (!node) return;
    onFace(true);
    const done = () => { setSpit(null); onFace(false); };
    if (!face || reduced()) { done(); return; }
    const end = node.getBoundingClientRect();
    const dx = face.left + face.width / 2 - (end.left + end.width / 2);
    const dy = face.top + face.height * 0.75 - (end.top + end.height / 2);
    node.animate([{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(0.05) rotate(25deg)`, opacity: 0 }],
      { duration: 260 * quick, easing: 'cubic-bezier(0.55, 0, 1, 0.45)', fill: 'forwards' }).finished.then(done, done);
  }

  // Enter: the note sticks to the first free slot on the board (top to bottom, always
  // the same order) and flies there from the writing post-it.
  function stick() {
    if (!draft.trim() || !spit) {
      spitNode.current?.animate([{ transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'none' }], { duration: 220 });
      return;
    }
    const pos = freeSlot([...pixels.values()], width || 340, size);
    const z = Math.max(0, ...notes.map((n) => n.z ?? 0)) + 1;
    landed.current = { from: spitNode.current.getBoundingClientRect(), count: notes.length };
    onAdd({ x: pos.x, y: pos.y, z, color: spitColor });
    if (ios) buzz('medium');
  }

  // iPhone: Return also sticks the note when the keyboard sends it as a "line break"
  // (beforeinput) instead of a key press. iOS only: on Mac, Shift+Enter still inserts a line break.
  const stickRef = useRef(stick);
  stickRef.current = stick;
  useEffect(() => {
    const field = spitField.current;
    if (!ios || !field) return;
    const onBefore = (event) => {
      if (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph') return;
      event.preventDefault();
      stickRef.current();
    };
    field.addEventListener('beforeinput', onBefore);
    return () => field.removeEventListener('beforeinput', onBefore);
  }, [ios, spit?.key]);

  // The freshly stuck note leaves the writing post-it and flies to its slot on the board.
  useLayoutEffect(() => {
    const info = landed.current;
    if (!info || notes.length <= info.count) return;
    landed.current = null;
    const fresh = notes[0]; // the notebook puts the new note first
    const node = scroller.current?.querySelector(`[data-note-id="${fresh.id}"]`);
    if (!node) return;
    const top = pixels.get(fresh.id)?.top ?? 0;
    const view = scroller.current;
    if (top < view.scrollTop || top + size.height > view.scrollTop + view.clientHeight) view.scrollTo({ top: Math.max(0, top - 8) });
    if (reduced()) return;
    const to = node.getBoundingClientRect();
    node.animate([
      { transform: `translate(${info.from.left - to.left}px, ${info.from.top - to.top}px) scale(${info.from.width / to.width}, ${info.from.height / to.height})`, transformOrigin: 'top left', opacity: 1 },
      { transform: `rotate(${tilt(fresh.id)}deg)`, transformOrigin: 'top left', opacity: 1 },
    ], { duration: 340 * quick, easing: 'cubic-bezier(0.25, 1, 0.5, 1)' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  // ---------- Dragging (smooth) ----------
  // Mouse (Mac): press and move right away to drag; the post-it follows the mouse with a slight
  // elastic lag. Finger (iPhone):
  // · tap opens the note · holding 250 ms lifts it (with haptics) and it moves freely on the board;
  //   released without moving, its menu shows · swiping sideways deletes it (undoable)
  // · swiping up or down scrolls the board · two fingers: zoom.
  // Everything moves with `translate` outside React: nothing re-renders on each frame.
  const gesture = useRef(null);
  const zoomRef = useRef(ios ? IOS_ZOOM : 1);
  function pointerDown(event, note) {
    if (event.button !== 0 || event.target.closest('button')) return;
    if (gesture.current) { cancel(); return; } // second finger: it's zoom, not drag
    const p = pixels.get(note.id);
    const rect = event.currentTarget.getBoundingClientRect();
    const touch = event.pointerType === 'touch';
    const g = { id: note.id, x: event.clientX, y: event.clientY, left: p.left, top: p.top, moved: false, node: event.currentTarget, pointer: event.pointerId,
      grab: { x: event.clientX - rect.left, y: event.clientY - rect.top }, target: { x: 0, y: 0 }, cur: { x: 0, y: 0 }, out: false, frame: 0,
      touch, phase: touch ? 'wait' : 'drag', width: rect.width, sx: 0, vx: 0, last: { x: event.clientX, t: event.timeStamp } };
    gesture.current = g;
    if (touch) g.hold = setTimeout(() => {
      if (gesture.current !== g || g.phase !== 'wait') return;
      g.phase = 'lifted';
      g.node.classList.add('is-lifted');
      buzz('light');
    }, HOLD_MS);
  }
  // While a post-it is lifted or swiping, the board doesn't scroll.
  useEffect(() => {
    const node = scroller.current;
    const block = (event) => { const g = gesture.current; if (g?.touch && (g.phase === 'swipe' || g.phase === 'lifted')) event.preventDefault(); };
    node.addEventListener('touchmove', block, { passive: false });
    return () => node.removeEventListener('touchmove', block);
  }, []);
  function follow() {
    const g = gesture.current;
    if (!g) return;
    const k = reduced() ? 1 : 0.38;
    g.cur.x += (g.target.x - g.cur.x) * k;
    g.cur.y += (g.target.y - g.cur.y) * k;
    if (Math.abs(g.target.x - g.cur.x) < 0.3 && Math.abs(g.target.y - g.cur.y) < 0.3) { g.cur.x = g.target.x; g.cur.y = g.target.y; }
    g.node.style.translate = `${g.cur.x}px ${g.cur.y}px`;
    g.frame = g.cur.x !== g.target.x || g.cur.y !== g.target.y ? requestAnimationFrame(follow) : 0;
  }
  function touchMove(event, g) {
    const dx = event.clientX - g.x, dy = event.clientY - g.y;
    if (g.phase === 'wait') {
      if (Math.hypot(dx, dy) < DRAG_START_TOUCH) return;
      clearTimeout(g.hold);
      // Up or down: scroll the board (the iPhone does it).
      // Sideways no longer deletes (owner: too easy to lose a note): it just scrolls too.
      gesture.current = null; return;
    }
    if (g.phase === 'swipe') {
      const dt = Math.max(1, event.timeStamp - g.last.t);
      g.vx = (event.clientX - g.last.x) / dt;
      g.last = { x: event.clientX, t: event.timeStamp };
      g.sx = dx;
      g.node.style.translate = `${dx / zoomRef.current}px 0`;
      g.node.style.opacity = `${Math.max(0.3, 1 - Math.abs(dx) / (g.width * 1.3))}`;
      return;
    }
    if (g.phase !== 'lifted') return;
    if (!g.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      g.moved = true;
      try { g.node.setPointerCapture(g.pointer); } catch { /* no capture */ }
      setDrag({ id: g.id });
    }
    // Glued to the finger, no lag: on iPhone any delay feels like a stutter.
    const z = zoomRef.current;
    const maxLeft = (width || 340) - size.width - 2;
    const tx = Math.min(maxLeft, Math.max(2, g.left + dx / z)) - g.left, ty = Math.max(4, g.top + dy / z) - g.top;
    g.target = { x: tx, y: ty };
    g.node.style.translate = `${tx}px ${ty}px`;
  }
  function pointerMove(event) {
    const g = gesture.current;
    if (!g || event.pointerId !== g.pointer) return;
    if (g.touch) { touchMove(event, g); return; }
    const dx = event.clientX - g.x, dy = event.clientY - g.y;
    if (!g.moved) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      if (slicing()) { gesture.current = null; return; }
      g.moved = true;
      try { g.node.setPointerCapture(g.pointer); } catch { /* no capture */ }
      setDrag({ id: g.id });
    }
    const maxLeft = (width || 340) - size.width - 2;
    g.target = { x: Math.min(maxLeft, Math.max(2, g.left + dx)) - g.left, y: Math.max(4, g.top + dy) - g.top };
    // If the mouse leaves the Bruma window, releasing leaves the post-it on the desktop.
    const out = event.clientX < 0 || event.clientY < 0 || event.clientX > innerWidth || event.clientY > innerHeight;
    if (out !== g.out) { g.out = out; g.node.classList.toggle('is-leaving', out); setDrag({ id: g.id, out }); }
    if (!g.frame) g.frame = requestAnimationFrame(follow);
  }
  function endDrag(g) {
    cancelAnimationFrame(g.frame);
    g.node.classList.remove('is-lifted', 'is-swiping', 'is-leaving');
    g.node.style.translate = '';
    g.node.style.opacity = '';
  }
  // Sideways swipe: past 45 % of the width (or fast), the post-it flies off and is deleted.
  function endSwipe(g, note) {
    const node = g.node;
    const gone = Math.abs(g.sx) > g.width * 0.45 || (Math.abs(g.vx) > 0.5 && Math.abs(g.sx) > 40);
    const from = { translate: `${g.sx / zoomRef.current}px 0`, opacity: node.style.opacity || '1' };
    node.style.translate = ''; node.style.opacity = '';
    if (!gone) {
      node.animate([from, { translate: '0px 0', opacity: 1 }], { duration: reduced() ? 0 : 140, easing: 'ease-out' })
        .finished.finally(() => node.classList.remove('is-swiping'));
      return;
    }
    buzz('warning');
    const side = g.sx < 0 ? -1 : 1;
    const done = () => onDelete(note);
    if (reduced()) { node.style.visibility = 'hidden'; done(); return; }
    node.animate([from, { translate: `${side * innerWidth}px 0`, opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' })
      .finished.then(done, done);
  }
  function pointerUp(event, note) {
    const g = gesture.current;
    gesture.current = null;
    if (!g || event.pointerId !== g.pointer) return;
    clearTimeout(g.hold);
    if (g.touch && g.phase === 'swipe') { endSwipe(g, note); return; }
    g.node.classList.remove('is-lifted');
    if (g.moved) {
      const left = g.left + g.target.x, top = g.top + g.target.y;
      endDrag(g);
      setDrag(null);
      if (g.out) { onDesk(note, { x: event.clientX - g.grab.x, y: event.clientY - g.grab.y }); return; }
      // Placed at its final spot right away, without waiting for React, so it doesn't jump.
      g.node.style.left = `${left}px`;
      g.node.style.top = `${top}px`;
      const z = Math.max(0, ...notes.map((n) => n.z ?? 0)) + 1;
      onEdit(note.id, { ...toPosition(left, top, width, size), z });
      if (g.touch) buzz('medium');
      return;
    }
    if (slicing()) return;
    // With a finger, a "click" arrives at the same spot after release. Since the note has
    // already opened on top, that click would hit whatever is there (move, color, delete): ignore it.
    if (g.touch) swallowClick();
    if (g.touch && g.phase === 'lifted') { setSheet(note.id); return; } // hold and release: menu
    open(note, event.currentTarget);
  }
  function cancel() {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    clearTimeout(g.hold);
    endDrag(g);
    setDrag(null);
  }
  function nudge(note, dx, dy) {
    const p = pixels.get(note.id);
    onEdit(note.id, toPosition(p.left + dx, p.top + dy, width, size));
  }

  // ---------- Enlarge to read and edit ----------
  function open(note, node) { setEditing({ id: note.id, from: node.getBoundingClientRect() }); }
  const editingNote = editing && (notes.find((n) => n.id === editing.id) ?? pinned.find((n) => n.id === editing.id));
  const sheetNote = sheet && (notes.find((n) => n.id === sheet) ?? pinned.find((n) => n.id === sheet));
  useEffect(() => { if (sheet && !sheetNote) setSheet(null); }, [sheet, sheetNote]);

  // ---------- Two-finger zoom (iPhone) ----------
  // During the gesture it scales outside React; it's saved on release. The point between the
  // two fingers stays still, like in Photos.
  useEffect(() => {
    if (!ios) return;
    const node = scroller.current;
    let pinch = null;
    const apply = (z) => {
      const box = zoomBox.current;
      if (!box) return;
      box.style.width = `${(width || 340) * z}px`;
      box.style.height = `${box.dataset.h * z}px`;
      box.firstElementChild.style.transform = z === 1 ? '' : `scale(${z})`;
    };
    const spread = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const onStart = (e) => {
      if (e.touches.length !== 2) return;
      cancel();
      const r = node.getBoundingClientRect();
      const mid = { x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top };
      pinch = { d0: spread(e), z0: zoomRef.current, mid, sx: node.scrollLeft, sy: node.scrollTop };
    };
    const onMove = (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const z = Math.min(2, Math.max(0.5, pinch.z0 * spread(e) / pinch.d0));
      zoomRef.current = z;
      apply(z);
      const k = z / pinch.z0;
      node.scrollLeft = (pinch.sx + pinch.mid.x) * k - pinch.mid.x;
      node.scrollTop = (pinch.sy + pinch.mid.y) * k - pinch.mid.y;
    };
    const onEnd = (e) => {
      if (!pinch || e.touches.length >= 2) return;
      pinch = null;
      const z = Math.abs(zoomRef.current - IOS_ZOOM) < 0.05 ? IOS_ZOOM : zoomRef.current; // close to default: snaps
      zoomRef.current = z;
      apply(z);
      setZoom(z);
    };
    // Safari also sends its own pinch gestures: blocking them stops the whole page from zooming.
    const stop = (e) => e.preventDefault();
    node.addEventListener('touchstart', onStart, { passive: true });
    node.addEventListener('touchmove', onMove, { passive: false });
    node.addEventListener('touchend', onEnd);
    node.addEventListener('touchcancel', onEnd);
    node.addEventListener('gesturestart', stop);
    node.addEventListener('gesturechange', stop);
    return () => {
      node.removeEventListener('touchstart', onStart); node.removeEventListener('touchmove', onMove);
      node.removeEventListener('touchend', onEnd); node.removeEventListener('touchcancel', onEnd);
      node.removeEventListener('gesturestart', stop); node.removeEventListener('gesturechange', stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ios, width]);
  function resetZoom() { zoomRef.current = IOS_ZOOM; setZoom(IOS_ZOOM); }
  useEffect(() => { if (editing && !editingNote) setEditing(null); }, [editing, editingNote]);

  const canvasHeight = boardHeight([...pixels.values()], size, height);

  // When a reminder rings, its post-it scrolls into view and wiggles.
  useEffect(() => {
    if (!ringId) return;
    const node = scroller.current?.querySelector(`[data-note-id="${ringId.id}"]`);
    if (!node) return;
    node.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    node.classList.remove('is-ringing'); void node.offsetWidth; node.classList.add('is-ringing');
    const off = setTimeout(() => node.classList.remove('is-ringing'), 2600);
    return () => clearTimeout(off);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ringId?.key]);

  // Board post-its only re-render when they change (not with every letter typed
  // in the new post-it): actions come through a stable reference.
  const actions = useRef(null);
  actions.current = { pointerDown, pointerMove, pointerUp, cancel, onMenu, onEdit, onDelete, open, nudge };
  const handlers = useMemo(() => new Proxy({}, { get: (_, key) => (...args) => actions.current[key](...args) }), []);

  const canvas = <div className="board-canvas" style={{ height: canvasHeight, '--note-w': `${size.width}px`, '--note-h': `${size.height}px`,
    ...(ios ? { width: width || 340, transform: zoom === 1 ? undefined : `scale(${zoom})` } : null) }}>
    {ordered.map((note) => {
      const p = pixels.get(note.id);
      return <BoardNote key={note.id} note={note} left={p.left} top={p.top} t={t} handlers={handlers}
        hidden={Boolean(visibleIds && !visibleIds.has(note.id))} dragging={drag?.id === note.id} leaving={drag?.id === note.id && Boolean(drag.out)} />;
    })}
  </div>;

  return <>
    {ios && pinned.length > 0 && <PinnedRow notes={pinned} t={t} onOpen={(note, node) => open(note, node)} onMenu={(note) => { buzz('light'); setSheet(note.id); }} />}
    <div className="write-slot">
      {spit ? <div ref={spitNode} className={`note-card write-note tone-${spitColor}`}>
        <textarea ref={spitField} id="new-note" value={draft} aria-label={t.newNote} placeholder={t.cat[category.id].placeholder}
          maxLength={10000} spellCheck={false}
          onChange={(event) => {
            // iPhone: the system keyboard's Return doesn't always arrive as a key (predictive
            // text, autocorrect); it arrives as a line break. That also sticks the note.
            const kind = event.nativeEvent.inputType;
            if (ios && (kind === 'insertLineBreak' || kind === 'insertParagraph')) { stick(); return; }
            onDraft(event.target.value); onTalk?.();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); stick(); }
            if (event.key === 'Escape') { event.preventDefault(); swallow(); }
          }} />
        <div className="board-spit-foot">
          <span className="board-spit-hint">{document.documentElement.classList.contains('mobile') ? t.stickHintTouch : t.stickHint}</span>
          <div className="spit-colors" role="radiogroup" aria-label={t.importance}>
            {colors.map((color) => <button key={color.id} type="button" role="radio" aria-checked={spitColor === color.id}
              aria-label={t.colors[color.id]} title={t.colors[color.id]} className={`spit-color swatch-${color.id}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { setSpitColor(color.id); spitField.current?.focus({ preventScroll: true }); }} />)}
          </div>
        </div>
      </div> : <p className="write-empty">{t.boardEmpty}</p>}
    </div>
    <div className="notes-list board min-h-0 flex-1 overflow-y-auto" ref={scroller}>
      {ios ? <div className="board-zoom" ref={zoomBox} data-h={canvasHeight} style={{ width: (width || 340) * zoom, height: canvasHeight * zoom }}>{canvas}</div> : canvas}
    </div>
    {ios && zoom !== IOS_ZOOM && <button type="button" className="zoom-reset" onClick={resetZoom} aria-label={t.zoomReset}>{Math.round(zoom * 100)} %</button>}
    <p id="board-help" hidden>{t.boardHelp}</p>
    {sheetNote && <NoteSheet note={sheetNote} t={t} onClose={() => setSheet(null)}
      onPin={() => { onEdit(sheetNote.id, { pinned: !sheetNote.pinned }); buzz('success'); setSheet(null); }}
      onToggle={() => { onEdit(sheetNote.id, { completed: !sheetNote.completed }); setSheet(null); }}
      onMove={(id) => { onEdit(sheetNote.id, { category: id, x: undefined, y: undefined }); setSheet(null); }}
      onDelete={() => { onDelete(sheetNote); buzz('warning'); setSheet(null); }}
      onOpen={() => { const node = scroller.current?.querySelector(`[data-note-id="${sheetNote.id}"]`) ?? document.querySelector(`[data-pinned-id="${sheetNote.id}"]`); setSheet(null); if (node) open(sheetNote, node); }} />}
    {editingNote && <NoteEditor note={editingNote} from={editing.from} query={query} canMove={canMove} ios={ios}
      onChange={(patch) => onEdit(editingNote.id, patch)} onDelete={() => { onDelete(editingNote); setEditing(null); }}
      onMenu={() => onMenu(editingNote)} onClose={() => setEditing(null)} />}
  </>;
}

// The enlarged post-it: grows from its spot on the board and returns when closed.
function NoteEditor({ note, from, canMove, ios, onChange, onDelete, onMenu, onClose }) {
  const t = useT();
  const card = useRef(null);
  const closing = useRef(false);

  useLayoutEffect(() => {
    const node = card.current;
    if (!node || reduced()) return;
    const to = node.getBoundingClientRect();
    node.style.transformOrigin = 'top left';
    node.animate([
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` },
      { transform: 'none' },
    ], { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function close() {
    if (closing.current) return;
    closing.current = true;
    const node = card.current;
    if (!node || reduced()) { onClose(); return; }
    const to = node.getBoundingClientRect();
    node.animate([
      { transform: 'none' },
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.6 },
    ], { duration: 170, easing: 'cubic-bezier(0.55, 0, 1, 0.45)', fill: 'forwards' }).finished.then(onClose, onClose);
  }

  // Esc closes the note even if focus left it (for example, after picking a reminder),
  // and never folds Bruma while the note is open.
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); } };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, []);

  return <div className="note-editor-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div ref={card} className="note-editor" role="dialog" aria-label={note.category === 'todo' ? t.task : t.note}>
      <NoteCard note={note} autoFocus onChange={onChange} onDelete={onDelete} onMenu={onMenu} />
      <ReminderPicker value={note.remindAt} onChange={(remindAt) => onChange({ remindAt })} />
      {/* iPhone: what the Mac has in the right-click menu ("Move to…"). */}
      {ios && <div className="remind-row">
        <button type="button" className="remind-chip" aria-pressed={Boolean(note.pinned)} onClick={() => onChange({ pinned: !note.pinned })}>
          <Pin size={13} strokeWidth={2} aria-hidden="true" /> {note.pinned ? t.unpin : t.pin}</button>
        {canShare() && <button type="button" className="remind-chip" onClick={() => shareNote(note)}><Share size={13} strokeWidth={2} aria-hidden="true" /> {t.share}</button>}
      </div>}
      {canMove && <div className="remind-row move-row" role="group" aria-label={t.moveTo}>
        <span className="move-label">{t.moveTo}</span>
        {categories.filter((c) => c.id !== note.category).map((c) => <button key={c.id} type="button" className="remind-chip"
          onClick={() => { onChange({ category: c.id, x: undefined, y: undefined }); close(); }}>
          <c.icon size={13} strokeWidth={2} aria-hidden="true" /> {t.cat[c.id].label}</button>)}
      </div>}
      <button type="button" className="note-editor-close icon-button" aria-label={t.closeNote} title={t.closeNote} onClick={close}><X size={14} /></button>
    </div>
  </div>;
}

// "Remind me": time shortcuts, or pick a day and time. Shows the current reminder and lets you remove it.
function ReminderPicker({ value, onChange }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (value) return <div className="remind-row">
    <span className="remind-set"><AlarmClock size={13} strokeWidth={2} aria-hidden="true" /> {t.remindAt(remindLabel(value, t))}</span>
    <button type="button" className="remind-chip" onClick={() => onChange(null)}>{t.remindClear}</button>
  </div>;
  if (!open) return <div className="remind-row">
    <button type="button" className="remind-chip" title={t.remindTitle} onClick={() => setOpen(true)}><AlarmClock size={13} strokeWidth={2} aria-hidden="true" /> {t.remind}</button>
  </div>;
  return <div className="remind-row" role="group" aria-label={t.remind}>
    {presets().map((p) => <button key={p.id} type="button" className="remind-chip" onClick={() => onChange(p.at)}>{t.remindPresets[p.id]}</button>)}
    <label className="remind-chip remind-pick">{t.remindPick}
      <input type="datetime-local" min={toLocalInput(Date.now())} aria-label={t.remindPick}
        onChange={(event) => { const ms = new Date(event.target.value).getTime(); if (ms > Date.now()) onChange(ms); }} />
    </label>
  </div>;
}

// A board post-it. `memo`: doesn't re-render unless its note, position or state change.
const BoardNote = memo(function BoardNote({ note, left, top, t, handlers: h, hidden, dragging, leaving }) {
  return <article data-note-id={note.id} tabIndex={hidden ? -1 : 0}
    className={`note-card board-note tone-${note.color} ${note.completed ? 'is-complete' : ''} ${dragging ? 'is-dragging' : ''} ${hidden ? 'is-filtered' : ''}`}
    style={{ left, top, '--tilt': `${tilt(note.id)}deg` }}
    aria-label={`${note.category === 'todo' ? t.task : t.note}: ${note.text || t.empty}`}
    aria-describedby="board-help"
    onPointerDown={(event) => h.pointerDown(event, note)} onPointerMove={h.pointerMove} onPointerUp={(event) => h.pointerUp(event, note)}
    onPointerCancel={h.cancel}
    onContextMenu={(event) => { event.preventDefault(); h.onMenu(note); }}
    onKeyDown={(event) => {
      const step = event.shiftKey ? 24 : 8;
      const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); h.open(note, event.currentTarget); }
      else if (arrows[event.key]) { event.preventDefault(); h.nudge(note, ...arrows[event.key]); }
      else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); h.onDelete(note); }
    }}>
    <div className="board-note-top">
      {note.category === 'todo' && <button type="button" role="checkbox" aria-checked={note.completed}
        aria-label={note.completed ? t.markPending : t.completeTask} className="task-checkbox shrink-0"
        onClick={() => h.onEdit(note.id, { completed: !note.completed })}>
        {note.completed && <Check size={12} strokeWidth={2.7} />}
      </button>}
      {note.category === 'important' && <Pin className="note-pin shrink-0" size={12} strokeWidth={1.6} aria-hidden="true" />}
      {note.remindAt && <span className="remind-badge" title={t.remindAt(remindLabel(note.remindAt, t))}><AlarmClock size={10} strokeWidth={2.2} aria-hidden="true" />{remindLabel(note.remindAt, t)}</span>}
    </div>
    <p className="board-note-text">{note.text || <span className="board-note-placeholder">{t.empty}</span>}</p>
    {leaving && <span className="board-leave-hint">{t.dropOnDesk}</span>}
  </article>;
});

// Share a note with the iPhone share sheet (if the system offers it here).
const canShare = () => typeof navigator.share === 'function';
function shareNote(note) { navigator.share({ text: note.text }).catch(() => {}); }

// iPhone: pinned post-its, on top in every section. Tap opens; hold shows the menu.
function PinnedRow({ notes, t, onOpen, onMenu }) {
  const hold = useRef(null);
  const start = (note) => { clearTimeout(hold.current?.timer); hold.current = { fired: false, timer: setTimeout(() => { hold.current.fired = true; onMenu(note); }, 450) }; };
  const stop = () => clearTimeout(hold.current?.timer);
  return <div className="pinned-row" role="list" aria-label={t.pinnedTitle}>
    {notes.map((note) => <button key={note.id} type="button" role="listitem" data-pinned-id={note.id}
      className={`pinned-note tone-${note.color} ${note.completed ? 'is-complete' : ''}`}
      onPointerDown={() => start(note)} onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
      onClick={(event) => { if (hold.current?.fired) return; onOpen(note, event.currentTarget); }}>
      <Pin size={11} strokeWidth={2} aria-hidden="true" /><span>{note.text || t.empty}</span>
    </button>)}
  </div>;
}

// iPhone: the post-it menu (hold and release). Big buttons for fingers.
function NoteSheet({ note, t, onClose, onPin, onToggle, onMove, onDelete, onOpen }) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return <div className="sheet-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="note-sheet" role="dialog" aria-label={t.noteMenu}>
      <p className="sheet-title">{note.text || t.empty}</p>
      <button type="button" className="sheet-action" onClick={onOpen}>{t.openNote}</button>
      <button type="button" className="sheet-action" onClick={onPin}><Pin size={16} aria-hidden="true" /> {note.pinned ? t.unpin : t.pin}</button>
      {note.category === 'todo' && <button type="button" className="sheet-action" onClick={onToggle}><Check size={16} aria-hidden="true" /> {note.completed ? t.markPending : t.completeTask}</button>}
      {canShare() && <button type="button" className="sheet-action" onClick={() => { shareNote(note); onClose(); }}><Share size={16} aria-hidden="true" /> {t.share}</button>}
      <div className="sheet-move" role="group" aria-label={t.moveTo}>
        {categories.filter((c) => c.id !== note.category).map((c) => <button key={c.id} type="button" className="sheet-chip" onClick={() => onMove(c.id)}>
          <c.icon size={14} aria-hidden="true" /> {t.cat[c.id].label}</button>)}
      </div>
      <button type="button" className="sheet-action is-danger" onClick={onDelete}><Trash2 size={16} aria-hidden="true" /> {t.deleteNote}</button>
      <button type="button" className="sheet-action is-cancel" onClick={onClose}>{t.cancel}</button>
    </div>
  </div>;
}
