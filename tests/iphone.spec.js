import { test, expect } from '@playwright/test';

// Bruma on iPhone: same notebook as on Mac, with a finger.
// Taps are sent as real touches (CDP), so the browser generates "touch" pointers.
test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

const notes = [
  { id: 'a', text: 'Comprar pan', category: 'important', color: 'yellow', completed: false, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', x: 0.02, y: 10, z: 1 },
  { id: 'b', text: 'Llamar a mamá', category: 'important', color: 'orange', completed: false, createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z', x: 0.52, y: 10, z: 2 },
];

async function open(page, list = notes) {
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.addInitScript((notes) => {
    let state = { version: 1, activeCategory: 'important', notes, drafts: { important: '', todo: '', daily: '', study: '' } };
    window.__state = () => state;
    const noop = () => () => {};
    // Like mobile.rs: no native menu, no windows, no shortcuts.
    window.bruma = {
      load: async () => ({ state, mode: 'agenda', askLogin: false, shortcut: '', platform: 'ios', slice: true, mobile: true, language: 'es' }),
      save: async (next) => { state = structuredClone(next); return true; },
      setMode: async () => 'agenda', setLanguage: async () => {},
      haptic: async (kind) => { (window.__haptics ??= []).push(kind); },
      onMode: noop, onMenu: noop, onShown: noop, onDeskEdit: noop, onReminder: noop,
    };
  }, list);
  await page.goto('/');
  await expect(page.locator(`.board-note[data-note-id="${list[0].id}"]`)).toBeVisible();
  await page.waitForTimeout(700); // let the writing post-it land
  if (page.context().browser().browserType().name() === 'chromium') return await page.context().newCDPSession(page);
  // WebKit (the iPhone engine): touches simulated the way iOS sends them, "touch" pointers and,
  // after a tap without moving, the click iOS sends at that same point.
  await page.evaluate(() => {
    let last = null, target = null, moved = false;
    window.__touch = (type, x, y) => {
      const init = (px, py) => ({ bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: px, clientY: py });
      if (type === 'touchStart') { target = document.elementFromPoint(x, y); last = { x, y }; moved = false; target.dispatchEvent(new PointerEvent('pointerdown', init(x, y))); return; }
      if (type === 'touchMove') { moved = true; last = { x, y }; (document.elementFromPoint(x, y) ?? target).dispatchEvent(new PointerEvent('pointermove', init(x, y))); target.dispatchEvent(new PointerEvent('pointermove', init(x, y))); return; }
      const up = document.elementFromPoint(last.x, last.y) ?? target;
      target.dispatchEvent(new PointerEvent('pointerup', { ...init(last.x, last.y), buttons: 0 }));
      if (!moved) setTimeout(() => document.elementFromPoint(last.x, last.y)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: last.x, clientY: last.y })), 0);
      void up;
    };
  });
  return { send: async (_, { type, touchPoints }) => page.evaluate(([type, p]) => window.__touch(type, p?.x, p?.y), [type, touchPoints[0]]), webkit: true };
}

const touch = (cdp, type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
async function swipe(page, cdp, from, to, { holdMs = 0, steps = 8, stepMs = 16 } = {}) {
  await touch(cdp, 'touchStart', from.x, from.y);
  if (holdMs) await page.waitForTimeout(holdMs);
  for (let i = 1; i <= steps; i += 1) {
    await touch(cdp, 'touchMove', from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps);
    await page.waitForTimeout(stepMs);
  }
  await touch(cdp, 'touchEnd');
}
const center = async (locator) => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };
const saved = (page, id) => page.evaluate((id) => window.__state().notes.find((n) => n.id === id), id);

test('iPhone: tapping a post-it opens it and "Move to" sends it to another tab', async ({ page }) => {
  const cdp = await open(page);
  const { x, y } = await center(page.locator('.board-note[data-note-id="a"]'));
  await touch(cdp, 'touchStart', x, y); await page.waitForTimeout(60); await touch(cdp, 'touchEnd');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('group', { name: 'Mover a' }).getByRole('button', { name: 'Estudio' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await saved(page, 'a'))?.category, { timeout: 3000 }).toBe('study');
});

test('iPhone: a tap does not press anything in the opened note (ghost click)', async ({ page }) => {
  const cdp = await open(page);
  for (const id of ['a', 'b']) {
    const { x, y } = await center(page.locator(`.board-note[data-note-id="${id}"]`));
    await touch(cdp, 'touchStart', x, y); await page.waitForTimeout(60); await touch(cdp, 'touchEnd');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(600);
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Cerrar nota (Esc)' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect((await page.evaluate(() => window.__state().notes)).map((n) => [n.id, n.category, n.color])).toEqual([['a', 'important', 'yellow'], ['b', 'important', 'orange']]);
});

test('iPhone: holding lifts the post-it and it moves freely on the board', async ({ page }) => {
  const cdp = await open(page);
  const before = await saved(page, 'a');
  const { x, y } = await center(page.locator('.board-note[data-note-id="a"]'));
  await touch(cdp, 'touchStart', x, y);
  await page.waitForTimeout(350);
  await expect(page.locator('.board-note[data-note-id="a"]')).toHaveClass(/is-lifted/);
  for (let i = 1; i <= 10; i += 1) { await touch(cdp, 'touchMove', x + i * 5, y + i * 16); await page.waitForTimeout(16); }
  await touch(cdp, 'touchEnd');
  await expect.poll(async () => (await saved(page, 'a')).y, { timeout: 3000 }).toBeGreaterThan(before.y + 100);
  expect(await page.evaluate(() => window.__haptics)).toEqual(['light', 'medium']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.locator('.board-note').count()).toBe(2);
});

test('iPhone: swiping a post-it sideways deletes it and "Undo" brings it back', async ({ page }) => {
  const cdp = await open(page);
  const { x, y, b } = await center(page.locator('.board-note[data-note-id="b"]'));
  await swipe(page, cdp, { x: x - b.width * 0.3, y }, { x: x + b.width * 0.5, y: y + 4 }, { steps: 6, stepMs: 12 });
  await expect.poll(async () => saved(page, 'b'), { timeout: 3000 }).toBeUndefined();
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(async () => (await saved(page, 'b'))?.text, { timeout: 3000 }).toBe('Llamar a mamá');
});

test('iPhone: a short sideways swipe does not delete (snaps back)', async ({ page }) => {
  const cdp = await open(page);
  const { x, y } = await center(page.locator('.board-note[data-note-id="b"]'));
  await swipe(page, cdp, { x, y }, { x: x + 30, y }, { steps: 6, stepMs: 40 });
  await page.waitForTimeout(400);
  expect(await saved(page, 'b')).toBeTruthy();
  await expect(page.locator('.board-note[data-note-id="b"]')).toBeVisible();
});

test('iPhone: hold and release opens the menu; "Pin to top" keeps it on top in every section', async ({ page }) => {
  const cdp = await open(page);
  const { x, y } = await center(page.locator('.board-note[data-note-id="a"]'));
  await touch(cdp, 'touchStart', x, y); await page.waitForTimeout(400); await touch(cdp, 'touchEnd');
  const sheet = page.getByRole('dialog', { name: 'Opciones del post-it' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Fijar arriba' }).click();
  await expect.poll(async () => (await saved(page, 'a'))?.pinned, { timeout: 3000 }).toBe(true);
  const row = page.getByRole('list', { name: 'Fijados' });
  await expect(row.getByText('Comprar pan')).toBeVisible();
  await expect(page.locator('.board-note[data-note-id="a"]')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Diario' }).click();
  await expect(row.getByText('Comprar pan')).toBeVisible();
  // Tapping the pinned one opens it, and it can be unpinned from the note.
  await row.getByText('Comprar pan').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar de arriba' }).click();
  await expect.poll(async () => (await saved(page, 'a'))?.pinned, { timeout: 3000 }).toBe(false);
});

test('iPhone: switching section animates nothing', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Por hacer' }).click();
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
});

test('iPhone: the magnifier opens and closes search', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Buscar notas' }).click();
  await page.getByRole('searchbox').fill('pan');
  await expect(page.locator('.board-note.is-filtered')).toHaveCount(1);
  await page.getByRole('button', { name: 'Buscar notas' }).click();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
});

test('iPhone: nothing overflows the screen and there are no desktop buttons', async ({ page }) => {
  await open(page);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(393);
  await expect(page.locator('.resize-handle, .keep-face, .titlebar-label')).toHaveCount(0);
});

test('iPhone: swiping up over a post-it scrolls the board instead of moving it', async ({ page }) => {
  const many = Array.from({ length: 16 }, (_, i) => ({ id: `n${i}`, text: `Nota ${i}`, category: 'important', color: 'yellow', completed: false,
    createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', x: i % 2 ? 0.52 : 0.02, y: 10 + Math.floor(i / 2) * 130, z: i }));
  const cdp = await open(page, many);
  const list = page.locator('.notes-list');
  const before = await saved(page, 'n2');
  const { x, y } = await center(page.locator('.board-note[data-note-id="n2"]'));
  // Separate upward touches: never drag the note.
  await swipe(page, cdp, { x, y: y + 20 }, { x, y: y - 220 }, { steps: 12 });
  await page.waitForTimeout(300);
  expect((await saved(page, 'n2')).y).toBe(before.y);
  // And the system scroll gesture moves the board even when starting on a post-it.
  if (cdp.webkit) return; // (native scrolling can only be simulated in Chrome)
  await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(x), y: Math.round(y), yDistance: -200, gestureSourceType: 'touch' });
  await expect.poll(() => list.evaluate((n) => n.scrollTop), { timeout: 3000 }).toBeGreaterThan(50);
  expect((await saved(page, 'n2')).y).toBe(before.y);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('iPhone: typing in the new post-it and pressing Return sticks it; the face hands out another', async ({ page }) => {
  await open(page);
  const field = page.getByRole('textbox', { name: 'Nueva nota', exact: true });
  await field.fill('Regar las plantas');
  await field.press('Enter');
  await expect(page.locator('.board-note').filter({ hasText: 'Regar las plantas' })).toBeVisible();
  await expect.poll(async () => (await page.evaluate(() => window.__state().notes)).some((n) => n.text === 'Regar las plantas'), { timeout: 3000 }).toBe(true);
  await expect(field).toHaveValue('');
});

test('iPhone: "Remind me" sets a reminder on the open note', async ({ page }) => {
  const cdp = await open(page);
  const { x, y } = await center(page.locator('.board-note[data-note-id="a"]'));
  await touch(cdp, 'touchStart', x, y); await page.waitForTimeout(60); await touch(cdp, 'touchEnd');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Avísame' }).click();
  await page.getByRole('group', { name: 'Avísame' }).getByRole('button').first().click();
  await expect.poll(async () => (await saved(page, 'a'))?.remindAt, { timeout: 3000 }).toBeGreaterThan(Date.now());
});

test('iPhone: switching to English from the footer keeps the notes', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('tab', { name: 'Important', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Search notes' })).toBeVisible();
  await expect(page.locator('.board-note')).toHaveCount(2);
});

test('iPhone: system keyboard Return (arrives as a line break, no key event) also sticks the note', async ({ page }) => {
  await open(page);
  const field = page.getByRole('textbox', { name: 'Nueva nota', exact: true });
  await field.fill('Sacar al perro');
  // That's how the iPhone keyboard sends it with predictive text: no keydown, only beforeinput.
  await field.evaluate((el) => el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true })));
  await expect.poll(async () => (await page.evaluate(() => window.__state().notes)).find((n) => n.text.includes('Sacar al perro'))?.text, { timeout: 3000 }).toBe('Sacar al perro');
  await expect(field).toHaveValue('');
  expect(await page.evaluate(() => window.__haptics)).toContain('medium');
});

test('iPhone: holding a finger on an empty spot brings out the knife and swiping slices the post-it (Undo brings it back)', async ({ page }) => {
  const cdp = await open(page);
  const { x, b } = await center(page.locator('.board-note[data-note-id="a"]'));
  const start = { x, y: b.y + b.height + 70 };
  expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.note-card')), start)).toBe(false);
  // Still for 0.35 s on the empty spot, then upward across the whole post-it.
  await swipe(page, cdp, start, { x: x + 4, y: b.y - 40 }, { holdMs: 350, steps: 10, stepMs: 12 });
  await expect.poll(async () => saved(page, 'a'), { timeout: 3000 }).toBeUndefined();
  expect(await saved(page, 'b')).toBeTruthy();
  const haptics = await page.evaluate(() => window.__haptics);
  expect(haptics).toContain('light');
  expect(haptics).toContain('medium');
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(async () => (await saved(page, 'a'))?.text, { timeout: 3000 }).toBe('Comprar pan');
});

test('iPhone: holding on a post-it lifts it, no knife', async ({ page }) => {
  const cdp = await open(page);
  const { x, y } = await center(page.locator('.board-note[data-note-id="a"]'));
  await touch(cdp, 'touchStart', x, y);
  await page.waitForTimeout(350);
  await expect(page.locator('.app-shell')).not.toHaveClass(/slice-ready|is-slicing/);
  await expect(page.locator('.board-note[data-note-id="a"]')).toHaveClass(/is-lifted/);
  await touch(cdp, 'touchEnd');
});

test('iPhone: moving the finger right away on an empty spot does not slice (scrolls)', async ({ page }) => {
  const cdp = await open(page);
  const { x, b } = await center(page.locator('.board-note[data-note-id="a"]'));
  await swipe(page, cdp, { x, y: b.y + b.height + 70 }, { x: x + 4, y: b.y - 40 }, { steps: 10, stepMs: 12 });
  await page.waitForTimeout(300);
  expect(await saved(page, 'a')).toBeTruthy();
});
