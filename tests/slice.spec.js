import { test, expect } from '@playwright/test';
import { measurePass, verdict, splitRect, SLICE } from '../src/slice.js';

// A typical note: 330 × 70 px.
const rect = { left: 20, top: 100, right: 350, bottom: 170 };
const line = (x1, y1, x2, y2, ms, steps = 12) => Array.from({ length: steps + 1 }, (_, i) => ({ x: x1 + (x2 - x1) * i / steps, y: y1 + (y2 - y1) * i / steps, t: ms * i / steps }));

test.describe('slice geometry', () => {
  test('crossing side to side quickly slices', () => {
    const m = measurePass(line(0, 135, 370, 135, 300), rect);
    expect(m.coverage).toBeCloseTo(1, 2);
    expect(verdict(m, true)).toBe('cut');
  });
  test('horizontal: more than half the width slices; less only warns', () => {
    expect(verdict(measurePass(line(0, 135, 200, 135, 200), rect))).toBe('cut');   // 55 %
    expect(verdict(measurePass(line(0, 135, 170, 135, 200), rect))).toBe('near');  // 45 %
    expect(verdict(measurePass(line(0, 90, 370, 180, 300), rect))).toBe('cut');    // diagonal tendida
  });
  test('vertical: only slices when crossing the full height', () => {
    expect(verdict(measurePass(line(180, 80, 180, 190, 150), rect))).toBe('cut');  // 100 %
    const m = measurePass(line(180, 80, 180, 155, 150), rect);                      // 79 %
    expect(m.axis).toBe('v');
    expect(verdict(m)).toBe('near');
  });
  test('the wait before slicing is short', () => {
    expect(SLICE.holdMs).toBeLessThanOrEqual(300);
  });
  test('grazing a corner does nothing', () => {
    expect(verdict(measurePass(line(0, 110, 40, 90, 50), rect))).toBe('none');
  });
  test('crossing fully but very slowly does not slice', () => {
    expect(verdict(measurePass(line(0, 135, 370, 135, 4000), rect))).toBe('slow');
  });
  test('scribbling inside without crossing does not slice', () => {
    const zigzag = [0, 1, 2, 3, 4, 5].flatMap((i) => [{ x: 150, y: 110, t: i * 80 }, { x: 220, y: 160, t: i * 80 + 40 }]);
    expect(verdict(measurePass(zigzag, rect))).not.toBe('cut');
  });
  test('a very fast stroke with only two points (one on each side) slices', () => {
    expect(verdict(measurePass([{ x: 0, y: 130, t: 0 }, { x: 380, y: 140, t: 16 }], rect))).toBe('cut');
  });
  test('the two halves cover the whole note', () => {
    const area = (poly) => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
    const [a, b] = splitRect(330, 70, { x: 0, y: 20 }, { x: 330, y: 50 });
    expect(area(a.poly) + area(b.poly)).toBeCloseTo(330 * 70, 3);
  });
});
