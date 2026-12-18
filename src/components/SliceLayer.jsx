import { useEffect, useRef, useState } from 'react';
import { SLICE, contains, measurePass, splitRect, verdict } from '../slice.js';
import { useT } from '../i18n.js';

// Slicing notes: hold on the notes panel, wait for the knife, and
// swipe across a note. See src/slice.js for the rules that prevent accidental slices.
const BLOCKED = 'button, input, a, [role="checkbox"], .color-options';
const TRAIL_MS = 160;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const buzz = (kind) => window.bruma?.haptic?.(kind);
// iPhone: the knife appears when holding a finger on an EMPTY spot of the board (on a
// post-it, holding lifts it to move it: Board handles that).
const IOS_BLOCKED = '.note-card, .write-slot, .pinned-row, .zoom-reset';

export default function SliceLayer({ enabled, onSlice, ios = false }) {
  const canvas = useRef(null);
  const pieces = useRef(null);
  const [hint, setHint] = useState(null);
  const t = useT();
  const live = useRef({ enabled, onSlice, t, ios });
  live.current = { enabled, onSlice, t, ios };

  useEffect(() => {
    let gesture = null;   // { phase: 'holding'|'ready'|'armed', id, start, timer, points, passes, rects, stroke }
    let trail = [];       // recent points to draw the trail
    let frame = 0;
    let hintTimer = 0;
    const shell = () => document.querySelector('.app-shell');
    const list = () => document.querySelector('.notes-panel');

    const say = (text, x, y) => {
      clearTimeout(hintTimer);
      setHint({ text, x, y });
      hintTimer = setTimeout(() => setHint(null), 1400);
    };

    const draw = () => {
      frame = 0;
      const el = canvas.current;
      if (!el) return;
      const ratio = devicePixelRatio || 1;
      if (el.width !== innerWidth * ratio || el.height !== innerHeight * ratio) { el.width = innerWidth * ratio; el.height = innerHeight * ratio; }
      const ctx = el.getContext('2d');
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      const now = performance.now();
      let busy = false;
      // Trail in Bruma's colors: yellow paper with an ink edge, thinner at the tail.
      trail = trail.filter((p) => now - p.t < TRAIL_MS);
      if (trail.length > 1) {
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (const [color, extra] of [['#111', 3], ['#ffe451', 0]]) {
          ctx.strokeStyle = color;
          for (let i = 1; i < trail.length; i += 1) {
            const life = 1 - (now - trail[i].t) / TRAIL_MS;
            ctx.lineWidth = 0.6 + life * 5 + extra * life;
            ctx.beginPath(); ctx.moveTo(trail[i - 1].x, trail[i - 1].y); ctx.lineTo(trail[i].x, trail[i].y); ctx.stroke();
          }
        }
      }
      if (trail.length) busy = true;
      if (busy) frame = requestAnimationFrame(draw);
    };
    const redraw = () => { if (!frame) frame = requestAnimationFrame(draw); };

    const cardRects = () => [...document.querySelectorAll('.notes-list .note-card[data-note-id]')].map((node) => {
      const r = node.getBoundingClientRect();
      return { node, id: node.dataset.noteId, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } };
    });

    const wobble = (node) => {
      node.classList.remove('slice-wobble');
      void node.offsetWidth;
      node.classList.add('slice-wobble');
      setTimeout(() => node.classList.remove('slice-wobble'), 450);
    };

    const fly = (node, rect, from, to) => {
      const host = pieces.current;
      if (!host) return;
      const w = rect.right - rect.left, h = rect.bottom - rect.top;
      const local = (p) => ({ x: p.x - rect.left, y: p.y - rect.top });
      const halves = splitRect(w, h, local(from), local(to));
      const fields = [...node.querySelectorAll('textarea')];
      halves.forEach(({ poly, nx, ny }, index) => {
        if (poly.length < 3) return;
        const piece = node.cloneNode(true);
        piece.querySelectorAll('textarea').forEach((field, i) => { field.value = fields[i]?.value ?? ''; });
        piece.removeAttribute('data-note-id');
        piece.classList.add('slice-piece');
        Object.assign(piece.style, { position: 'fixed', transform: 'none', left: `${rect.left}px`, top: `${rect.top}px`, width: `${w}px`, height: `${h}px`,
          clipPath: `polygon(${poly.map((p) => `${p.x}px ${p.y}px`).join(', ')})` });
        piece.setAttribute('aria-hidden', 'true');
        host.append(piece);
        const keyframes = reduced()
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [{ transform: 'translate(0, 0) rotate(0deg)', opacity: 1 },
            { transform: `translate(${nx * 26}px, ${ny * 26 + 70}px) rotate(${index ? 9 : -9}deg)`, opacity: 0 }];
        piece.animate(keyframes, { duration: reduced() ? 160 : 560, easing: 'cubic-bezier(0.55, 0, 1, 0.45)', fill: 'forwards' })
          .finished.then(() => piece.remove(), () => piece.remove());
      });
    };

    // final = the pass is over (left the note or released). Otherwise it only slices
    // as soon as the threshold is passed, like slicing fruit, without waiting to exit.
    const settle = (card, pass, final, at) => {
      const m = measurePass(pass, card.rect);
      const result = verdict(m);
      if (result === 'cut') {
        fly(card.node, card.rect, m.from, m.to);
        // Hidden now, but deleted on release: so the list doesn't rearrange mid-stroke.
        card.node.style.visibility = 'hidden';
        gesture.cut.add(card.id);
        if (gesture.touch) buzz('medium');
        gesture.passes.delete(card.id);
      } else if (result === 'slow' && !pass.warned) {
        pass.warned = true;
        wobble(card.node); say(live.current.t.sliceFaster, at.x, at.y);
      } else if (result === 'near' && final && !pass.warned) {
        wobble(card.node); say(m.axis === 'v' ? live.current.t.sliceExit : live.current.t.sliceAlmost, at.x, at.y);
      }
    };

    const step = (raw) => {
      const g = gesture;
      const previous = g.points.at(-1);
      // Pauses (button held, mouse still) don't count toward speed.
      const gap = raw.t - g.pause - previous.t;
      // (A moving mouse reports positions every few ms; a long gap means it was still.)
      if (gap > 100) g.pause += gap - 16;
      const point = { x: raw.x, y: raw.y, t: raw.t - g.pause };
      g.points.push(point);
      trail.push(raw);
      for (const card of g.rects) {
        if (g.cut.has(card.id)) continue;
        const inside = contains(card.rect, point);
        const pass = g.passes.get(card.id);
        if (inside && !pass) { const next = [previous, point]; g.passes.set(card.id, next); settle(card, next, false, point); }
        else if (inside && pass) { pass.push(point); settle(card, pass, false, point); }
        else if (!inside && pass) { pass.push(point); g.passes.delete(card.id); settle(card, pass, true, point); }
        else if (!inside && previous && measurePass([previous, point], card.rect).from) {
          // A pass so fast that no point lands inside the note.
          settle(card, [previous, point], true, point);
        }
      }
      redraw();
    };

    const end = (commit) => {
      const g = gesture;
      if (!g) return;
      clearTimeout(g.timer);
      gesture = null;
      shell()?.classList.remove('is-slicing', 'slice-ready');
      try { list()?.releasePointerCapture(g.id); } catch { /* already released */ }
      if (g.phase === 'armed' && commit) {
        const at = g.points.at(-1);
        for (const [id, pass] of g.passes) {
          const card = g.rects.find((c) => c.id === id);
          if (card) settle(card, pass, true, at);
        }
      }
      if (g.phase === 'armed' && !commit && !g.cut.size) say(live.current.t.sliceCancelled, g.points.at(-1).x, g.points.at(-1).y);
      // What's already sliced stays sliced (undoable); the whole stroke is a single "Undo".
      if (g.phase === 'armed') for (const id of g.cut) live.current.onSlice(id, g.stroke);
      redraw();
    };

    // After the wait only the cursor changes (knife). Nothing else changes until
    // the mouse moves: releasing without moving is a normal click and the note stays in edit mode.
    const ready = () => {
      const g = gesture;
      if (!g || g.phase !== 'holding') return;
      g.phase = 'ready';
      shell()?.classList.add('slice-ready');
      // iPhone has no knife cursor: a hint next to the finger says it can slice now.
      if (g.touch) { say(live.current.t.sliceReadyTouch, g.start.x, g.start.y - 30); buzz('light'); }
    };

    const arm = () => {
      const g = gesture;
      if (!g || g.phase !== 'ready') return;
      g.phase = 'armed';
      g.rects = cardRects();
      g.points = [g.start];
      g.passes = new Map();
      g.cut = new Set();
      g.stroke = `${g.start.t}`;
      g.pause = 0;
      for (const card of g.rects) if (contains(card.rect, g.start)) g.passes.set(card.id, [g.start]);
      if (document.activeElement?.closest?.('.notes-list')) document.activeElement.blur();
      getSelection()?.removeAllRanges();
      shell()?.classList.add('is-slicing');
      try { list()?.setPointerCapture(g.id); } catch { /* pointer is gone */ }
      redraw();
    };

    const onDown = (event) => {
      // A second finger (zoom) cancels the knife.
      if (gesture && event.pointerType === 'touch' && event.pointerId !== gesture.id) { end(false); return; }
      if (!live.current.enabled || gesture || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const area = list();
      if (!area || !area.contains(event.target) || event.target.closest(BLOCKED)) return;
      if (live.current.ios && (!event.target.closest('.notes-list') || event.target.closest(IOS_BLOCKED))) return;
      const scroller = document.querySelector('.notes-list');
      const box = scroller?.getBoundingClientRect();
      if (box && event.clientY >= box.top && event.clientX > box.left + scroller.clientWidth) return; // scrollbar
      gesture = { phase: 'holding', id: event.pointerId, touch: event.pointerType === 'touch', start: { x: event.clientX, y: event.clientY, t: performance.now() } };
      // Same with a finger as with the mouse: holding still brings out the knife.
      gesture.timer = setTimeout(ready, SLICE.holdMs);
    };

    const onMove = (event) => {
      const g = gesture;
      if (!g || event.pointerId !== g.id) return;
      const moved = Math.hypot(event.clientX - g.start.x, event.clientY - g.start.y) > (g.touch ? SLICE.touchTolerance : SLICE.holdTolerance);
      if (g.phase === 'holding') { if (moved) end(false); return; }
      if (g.phase === 'ready') { if (!moved) return; arm(); }
      event.preventDefault();
      getSelection()?.removeAllRanges();
      const samples = event.getCoalescedEvents?.() ?? [];
      for (const e of samples.length ? samples : [event]) step({ x: e.clientX, y: e.clientY, t: e.timeStamp || performance.now() });
    };

    const onUp = (event) => { if (gesture && event.pointerId === gesture.id) end(true); };
    const onCancel = (event) => { if (gesture && event.pointerId === gesture.id) end(false); };
    const onKey = (event) => {
      if ((gesture?.phase === 'armed' || gesture?.phase === 'ready') && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); end(false); }
    };
    const onContext = (event) => {
      if (gesture?.phase === 'armed') { event.preventDefault(); event.stopPropagation(); end(false); }
      else if (gesture) end(false);
    };
    const onScroll = () => { if (gesture?.phase === 'armed') gesture.rects = cardRects(); };
    // With a finger, the board doesn't scroll while the knife is out.
    const onTouchMove = (event) => { if (gesture?.phase === 'armed' || gesture?.phase === 'ready') event.preventDefault(); };
    const onBlur = () => end(false);

    addEventListener('pointerdown', onDown, true);
    addEventListener('pointermove', onMove, true);
    addEventListener('pointerup', onUp, true);
    addEventListener('pointercancel', onCancel, true);
    addEventListener('keydown', onKey, true);
    addEventListener('contextmenu', onContext, true);
    addEventListener('scroll', onScroll, true);
    addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    addEventListener('blur', onBlur);
    return () => {
      end(false);
      cancelAnimationFrame(frame);
      clearTimeout(hintTimer);
      removeEventListener('pointerdown', onDown, true);
      removeEventListener('pointermove', onMove, true);
      removeEventListener('pointerup', onUp, true);
      removeEventListener('pointercancel', onCancel, true);
      removeEventListener('keydown', onKey, true);
      removeEventListener('contextmenu', onContext, true);
      removeEventListener('scroll', onScroll, true);
      removeEventListener('touchmove', onTouchMove, { capture: true });
      removeEventListener('blur', onBlur);
    };
  }, []);

  return <>
    <canvas ref={canvas} className="slice-canvas" aria-hidden="true" />
    <div ref={pieces} className="slice-pieces" aria-hidden="true" />
    <div className="slice-hint" role="status" aria-live="polite" style={hint ? { left: hint.x, top: hint.y } : undefined} data-visible={hint ? 'true' : 'false'}>{hint?.text ?? ''}</div>
  </>;
}
