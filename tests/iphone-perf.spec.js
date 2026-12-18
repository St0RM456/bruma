import { test, expect } from '@playwright/test';

// Smoothness measurements for Bruma in iPhone mode (WebKit). Not a substitute for measuring on a real iPhone,
// but useful to compare before/after and to keep anything from getting slow again.
test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, text: `Nota número ${i} con algo de texto`, category: ['important', 'todo', 'daily', 'study'][i % 4],
  color: ['green', 'yellow', 'orange', 'red'][i % 4], completed: false, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' }));

async function open(page, notes = []) {
  await page.addInitScript((notes) => {
    let state = { version: 1, activeCategory: 'important', notes, drafts: { important: '', todo: '', daily: '', study: '' } };
    window.__state = () => state;
    const noop = () => () => {};
    window.bruma = {
      load: async () => ({ state, mode: 'agenda', platform: 'ios', slice: true, mobile: true, language: 'es' }),
      save: async (next) => { state = structuredClone(next); return true; },
      setMode: async () => 'agenda', setLanguage: async () => {}, haptic: async () => {},
      onMode: noop, onMenu: noop, onShown: noop, onDeskEdit: noop, onReminder: noop,
    };
  }, notes);
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Importante', exact: true })).toBeVisible();
  await page.waitForTimeout(900);
}

// Time from tap to the next painted frame, and animations still running.
async function switchTab(page, name) {
  return page.evaluate(async (name) => {
    const tab = [...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes(name));
    const t0 = performance.now();
    tab.click();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const ms = performance.now() - t0;
    const running = document.getAnimations().filter((a) => a.playState === 'running').length;
    return { ms, running };
  }, name);
}

test('perf: switching section', async ({ page }) => {
  await open(page, many(80));
  const results = [];
  for (const name of ['Por hacer', 'Diario', 'Estudio', 'Importante', 'Por hacer', 'Diario']) results.push(await switchTab(page, name));
  const avg = results.reduce((s, r) => s + r.ms, 0) / results.length;
  const maxRunning = Math.max(...results.map((r) => r.running));
  console.log(`PERF cambiar-seccion media=${avg.toFixed(1)}ms animaciones-vivas-max=${maxRunning}`);
  expect(avg).toBeLessThan(100);
  expect(maxRunning).toBe(0);
});

test('perf: creating 30 post-its in a row', async ({ page }) => {
  await open(page);
  const field = page.getByRole('textbox', { name: 'Nueva nota', exact: true });
  const times = [];
  for (let i = 0; i < 30; i += 1) {
    const t0 = Date.now();
    await field.fill(`Post-it ${i}`);
    await field.press('Enter');
    await expect(page.locator('.board-note')).toHaveCount(i + 1);
    times.push(Date.now() - t0);
  }
  const first = times.slice(0, 5).reduce((a, b) => a + b) / 5;
  const last = times.slice(-5).reduce((a, b) => a + b) / 5;
  console.log(`PERF crear-30 primeros5=${first.toFixed(0)}ms ultimos5=${last.toFixed(0)}ms`);
  expect(last).toBeLessThan(first * 2 + 50);
});

test('perf: typing with 80 notes (cost per keystroke)', async ({ page }) => {
  await open(page, many(80));
  const ms = await page.evaluate(async () => {
    const field = document.getElementById('new-note');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    const t0 = performance.now();
    for (let i = 0; i < 40; i += 1) {
      setter.call(field, 'x'.repeat(i + 1));
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(r));
    }
    return (performance.now() - t0) / 40;
  });
  console.log(`PERF escribir por-letra=${ms.toFixed(1)}ms`);
  expect(ms).toBeLessThan(34);
});

// Finger drag: one move per frame for ~1 s with 80 notes. Measures
// how long each frame takes (60 fps = 16.7 ms) and how many exceed 33 ms (visible stutter).
test('perf: dragging a post-it (frames)', async ({ page }) => {
  await open(page, many(80));
  const note = page.locator('.board-note').first();
  const b = await note.boundingBox();
  const result = await page.evaluate(async ([x, y]) => {
    const target = document.elementFromPoint(x, y);
    const fire = (type, cx, cy) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: cx, clientY: cy }));
    fire('pointerdown', x, y);
    await new Promise((r) => setTimeout(r, 320)); // hold to lift it
    const frames = [];
    let last = performance.now();
    for (let i = 1; i <= 60; i += 1) {
      fire('pointermove', x + i * 2, y + i * 3);
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now(); frames.push(now - last); last = now;
    }
    fire('pointerup', x + 120, y + 180);
    const slow = frames.map((f, i) => f > 33 ? `${i}:${f.toFixed(0)}` : null).filter(Boolean).join(' ');
    frames.sort((a, c) => a - c);
    return { slow, median: frames[30], p95: frames[57], janks: frames.filter((f) => f > 33).length };
  }, [b.x + b.width / 2, b.y + b.height / 2]);
  console.log(`PERF arrastrar mediana=${result.median.toFixed(1)}ms p95=${result.p95.toFixed(1)}ms tirones=${result.janks} [${result.slow}]`);
  // Occasional stutters also appear with an idle board (Mac noise, see "idle board"):
  // here the typical frame must hit 60 fps; real 60 fps is measured on the iPhone.
  expect(result.median).toBeLessThan(20);
});

test('perf: idle board with 80 notes', async ({ page }) => {
  await open(page, many(80));
  for (let k = 0; k < 3; k++) {
    const r = await page.evaluate(async () => { const f = []; let l = performance.now(); for (let i = 0; i < 60; i++) { await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); f.push(n - l); l = n; } return f.filter((x) => x > 33).length; });
    console.log('PERF quieto tirones=' + r);
  }
});
