import { test, expect } from '@playwright/test';

// Mocks the native side: stores in browser memory and records the commands.
async function open(page, saved = null, extra = {}) {
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.addInitScript(({ saved, extra }) => {
    const calls = [];
    const listeners = { mode: [], menu: [], shown: [], desk: [], reminder: [] };
    let state = saved ?? { version: 1, activeCategory: 'important', notes: [], drafts: { important: '', todo: '', daily: '', study: '' } };
    let mode = 'agenda';
    window.__calls = calls;
    window.__state = () => state;
    window.__menu = (action, value) => listeners.menu.forEach((cb) => cb(action, value));
    window.__shown = () => listeners.shown.forEach((cb) => cb());
    const off = (kind, cb) => () => { listeners[kind] = listeners[kind].filter((x) => x !== cb); };
    window.bruma = {
      load: async () => ({ state, mode, askLogin: true, shortcut: '⌘⇧B', language: 'es', ...extra }),
      save: async (next) => { state = structuredClone(next); calls.push(['save']); return true; },
      exportNotes: async () => { calls.push(['export']); return true; },
      noteMenu: async (info) => { calls.push(['noteMenu', info]); return window.__nextMenu ?? null; },
      setMode: async (next) => { mode = next; calls.push(['mode', next]); listeners.mode.forEach((cb) => cb(next)); return next; },
      resize: async (size) => { calls.push(['resize', size]); },
      hide: async () => { calls.push(['hide']); },
      setOpenAtLogin: async (value) => { calls.push(['login', value]); },
      quit: async () => { calls.push(['quit']); },
      toggleOnTop: async () => { calls.push(['top']); },
      setLanguage: async (value) => { calls.push(['language', value]); },
      onMode: (cb) => { listeners.mode.push(cb); return off('mode', cb); },
      onMenu: (cb) => { listeners.menu.push(cb); return off('menu', cb); },
      onShown: (cb) => { listeners.shown.push(cb); return off('shown', cb); },
      deskPoint: async (x, y) => { calls.push(['deskPoint', x, y]); return { x: 900 + x, y: 100 + y }; },
      onDeskEdit: (cb) => { listeners.desk.push(cb); return off('desk', cb); },
      onReminder: (cb) => { listeners.reminder.push(cb); return off('reminder', cb); },
    };
    window.__desk = (id, patch) => listeners.desk.forEach((cb) => cb(id, patch));
    window.__ring = (id) => listeners.reminder.forEach((cb) => cb(id));
  }, { saved, extra });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Importante', exact: true })).toBeVisible();
}
const calls = (page, kind) => page.evaluate((kind) => window.__calls.filter((c) => c[0] === kind), kind);
const newNote = (page) => page.getByRole('textbox', { name: 'Nueva nota', exact: true });
const boardNotes = (page) => page.locator('.board-note[data-note-id]');
const box = async (locator) => locator.boundingBox();

// Types into the post-it from the mouth and sticks it with Enter.
async function stick(page, texts) {
  for (const text of texts) {
    await expect(newNote(page)).toBeVisible();
    await newNote(page).fill(text);
    await newNote(page).press('Enter');
  }
  await page.waitForTimeout(600); // let the next post-it finish landing
}
async function addTasks(page, texts) {
  await page.getByRole('tab', { name: 'Por hacer', exact: true }).click();
  await stick(page, texts);
}

test('the face hands out a post-it on open; Enter sticks it where it landed and another comes out', async ({ page }) => {
  await open(page);
  await expect(newNote(page)).toBeFocused();
  await page.keyboard.type('Reservar un rato para mí');
  await page.keyboard.press('Enter');
  await expect(boardNotes(page)).toHaveCount(1);
  await expect(boardNotes(page).first()).toContainText('Reservar un rato para mí');
  await expect(newNote(page)).toBeFocused();
  await expect(newNote(page)).toHaveValue('');
  // Enter on an empty post-it doesn't create empty notes.
  await page.keyboard.press('Enter');
  await expect(boardNotes(page)).toHaveCount(1);
  // Text typed without sticking is saved as a draft.
  await page.keyboard.type('Borrador sin pegar');
  await expect(page.getByText('Todo guardado', { exact: true })).toBeVisible();
  const state = await page.evaluate(() => window.__state());
  expect(state.notes[0]).toMatchObject({ text: 'Reservar un rato para mí', category: 'important' });
  expect(Number.isFinite(state.notes[0].x) && Number.isFinite(state.notes[0].y)).toBe(true);
  expect(state.drafts.important).toBe('Borrador sin pegar');
  // Esc swallows it (the draft is kept) and the face brings it back when clicked.
  await page.keyboard.press('Escape');
  await expect(newNote(page)).toHaveCount(0);
  expect(await calls(page, 'mode')).toEqual([]);
  await page.getByRole('button', { name: 'Sacar un post-it nuevo', exact: true }).click();
  await expect(newNote(page)).toHaveValue('Borrador sin pegar');
});

test('every time Bruma opens a new post-it comes out', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Escape'); // swallows it
  await expect(newNote(page)).toHaveCount(0);
  await page.evaluate(() => window.__shown());
  await expect(newNote(page)).toBeVisible();
  await expect(newNote(page)).toBeFocused();
});

test('board: dragging moves the post-it and saves its position; click enlarges it to edit', async ({ page }) => {
  await open(page);
  await stick(page, ['Mover esta nota', 'Otra nota']);
  const note = boardNotes(page).filter({ hasText: 'Mover esta nota' });
  const before = await box(note);
  await page.mouse.move(before.x + 30, before.y + 30);
  await page.mouse.down();
  await page.mouse.move(before.x + 60, before.y + 110, { steps: 8 });
  await page.mouse.up();
  const after = await box(note);
  expect(after.y - before.y).toBeGreaterThan(60);
  await expect.poll(() => page.evaluate(() => window.__state().notes.find((n) => n.text === 'Mover esta nota').y)).toBeGreaterThan(60);
  // Click without moving: enlarges, edits, changes color and closes with Esc.
  await note.click();
  const editor = page.locator('.note-editor');
  await expect(editor).toBeVisible();
  const field = editor.getByRole('textbox', { name: 'Texto de la nota', exact: true });
  await expect(field).toBeFocused();
  await field.fill('Nota editada');
  for (const color of ['Rojo · urgente', 'Naranja · importante', 'Verde · tranquilo']) {
    await editor.getByRole('button', { name: color, exact: true }).click();
    await expect(editor.getByRole('button', { name: color, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  expect(await calls(page, 'mode')).toEqual([]); // Esc closes the note, doesn't fold Bruma
  await expect(boardNotes(page).filter({ hasText: 'Nota editada' })).toHaveClass(/tone-green/);
  // Keyboard: arrows move it, Delete removes it.
  const edited = boardNotes(page).filter({ hasText: 'Nota editada' });
  const k0 = await box(edited);
  await edited.focus();
  await page.keyboard.press('Shift+ArrowDown');
  expect((await box(edited)).y).toBeGreaterThan(k0.y + 15);
  await page.keyboard.press('Delete');
  await expect(boardNotes(page)).toHaveCount(1);
  await expect(page.getByText('Nota eliminada', { exact: true })).toBeVisible();
});

test('tasks, hide, login item, search, undo, menu and readable text', async ({ page }) => {
  await open(page);
  // No window buttons: a single one tucks it into the face, and the face opens it again.
  await expect(page.getByRole('button', { name: 'Ocultar Bruma', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Plegar agenda', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Guardar en la carita (Esc)', exact: true }).click();
  await expect.poll(() => calls(page, 'mode')).toEqual([['mode', 'mini']]);
  await page.getByRole('button', { name: 'Abrir agenda', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Importante', exact: true })).toBeVisible();
  await expect.poll(() => calls(page, 'mode')).toEqual([['mode', 'mini'], ['mode', 'agenda']]);
  await expect(newNote(page)).toBeVisible(); // on return, the face hands out a post-it

  await page.getByRole('button', { name: 'Ahora no', exact: true }).click();
  await expect(page.getByText('¿Abrir Bruma al encender el ordenador?')).toHaveCount(0);
  expect(await calls(page, 'login')).toEqual([['login', false]]);

  await addTasks(page, ['Comprar pan', 'Llamar al médico', 'Regar las plantas']);
  await boardNotes(page).filter({ hasText: 'Comprar pan' }).getByRole('checkbox').click();
  await expect(page.getByText('1/3 hechas')).toBeVisible();

  // Search ignoring accents and capitals: the rest fade out.
  await page.evaluate(() => window.__menu('find'));
  await page.getByRole('searchbox', { name: 'Texto a buscar' }).fill('MEDICO');
  await expect(page.locator('.board-note.is-filtered')).toHaveCount(2);
  await page.getByRole('searchbox', { name: 'Texto a buscar' }).press('Escape');
  await expect(page.locator('.board-note.is-filtered')).toHaveCount(0);

  // Undo several deleted notes, also with ⌘Z.
  await boardNotes(page).filter({ hasText: 'Comprar pan' }).focus();
  await page.keyboard.press('Delete');
  await boardNotes(page).filter({ hasText: 'Llamar al médico' }).focus();
  await page.keyboard.press('Delete');
  await expect(page.getByText('2 notas eliminadas')).toBeVisible();
  await page.evaluate(() => { document.activeElement?.blur(); window.__menu('undo'); });
  await page.getByRole('button', { name: 'Deshacer', exact: true }).click();
  await expect(boardNotes(page)).toHaveCount(3);

  // Right-click menu: move a task to Study.
  await page.evaluate(() => { window.__nextMenu = 'move:study'; });
  await boardNotes(page).filter({ hasText: 'Regar las plantas' }).dispatchEvent('contextmenu');
  await expect(boardNotes(page)).toHaveCount(2);
  await page.evaluate(() => window.__menu('tab', 'study'));
  await expect(page.getByRole('tab', { name: 'Estudio', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(boardNotes(page).filter({ hasText: 'Regar las plantas' })).toBeVisible();

  // No visible text below 11 px.
  const tiny = await page.evaluate(() => [...document.querySelectorAll('body *')]
    .filter((el) => el.offsetParent && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 11).map((el) => el.className || el.tagName));
  expect(tiny).toEqual([]);

  await page.locator('.section-heading h2').click();
  await page.keyboard.press('Escape');
  await expect.poll(() => calls(page, 'mode')).toEqual([['mode', 'mini'], ['mode', 'agenda'], ['mode', 'mini']]);
  await expect(page.getByRole('button', { name: 'Abrir agenda', exact: true })).toBeVisible();

  await page.evaluate(() => window.__menu('quit'));
  await expect.poll(() => calls(page, 'quit')).toHaveLength(1);
});

test('older notes lay themselves out in two columns without overlapping', async ({ page }) => {
  const now = new Date().toISOString();
  const old = ['Una', 'Dos', 'Tres', 'Cuatro'].map((text, i) => ({ id: `n${i}`, text, category: 'important', color: 'yellow', completed: false, createdAt: now, updatedAt: now }));
  await open(page, { version: 1, activeCategory: 'important', notes: old, drafts: { important: '', todo: '', daily: '', study: '' } });
  const boxes = await Promise.all([0, 1, 2, 3].map((i) => box(page.locator(`[data-note-id="n${i}"]`))));
  expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(10);   // same row
  expect(boxes[1].x - boxes[0].x).toBeGreaterThan(boxes[0].width * 0.8);
  expect(boxes[2].y - boxes[0].y).toBeGreaterThan(boxes[0].height * 0.8); // next row
});

test('fits at the minimum size without overflowing', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 460 });
  await open(page);
  await stick(page, ['Una nota', 'Otra nota', 'Y otra más']);
  expect(await page.locator('.app-shell').evaluate((n) => n.scrollWidth <= n.clientWidth && n.scrollHeight <= n.clientHeight)).toBe(true);
  await expect(newNote(page)).toBeInViewport();
  await page.screenshot({ path: 'test-results/agenda-minimum.png' });
});

test('Windows: Ctrl shortcuts, help text and bundled fonts', async ({ page }) => {
  await open(page, null, { platform: 'windows', shortcut: 'Ctrl+Mayús+B' });
  await page.keyboard.press('Escape');
  await page.locator('.section-heading h2').click();
  await page.keyboard.press('Control+2');
  await expect(page.getByRole('tab', { name: 'Por hacer', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+f');
  await expect(page.getByRole('searchbox', { name: 'Texto a buscar' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+T');
  await expect.poll(() => calls(page, 'top')).toHaveLength(1);
  await page.keyboard.press('Control+n');
  await expect(newNote(page)).toBeFocused();
  await page.addStyleTag({ content: ':root { --font-hand: "Bruma Hand", cursive !important; --font-sans: "Bruma Sans", sans-serif !important; } body, .app-shell { font-family: var(--font-sans) !important; }' });
  await stick(page, ['Así se ve en Windows']);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('700 20px "Bruma Hand"') && document.fonts.check('16px "Bruma Sans"'))).toBe(true);
  await page.screenshot({ path: 'test-results/windows-look.png' });
});

// ---------- Slicing ----------
async function slash(page, from, to, { hold = 350, steps = 6, ms = 60, release = true } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(hold);
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps);
    await page.waitForTimeout(ms / steps);
  }
  if (release) await page.mouse.up();
}
// Closes the mouth post-it so it doesn't cover the board in slicing tests.
const putAwaySpit = async (page) => { await newNote(page).press('Escape'); await expect(newNote(page)).toHaveCount(0); };

test('slice: passing halfway horizontally slices a single note instantly', async ({ page }) => {
  await open(page);
  await addTasks(page, ['Izquierda', 'Derecha']);
  await putAwaySpit(page);
  const card = await box(boardNotes(page).filter({ hasText: 'Izquierda' }));
  const y = card.y + card.height / 2;
  await slash(page, { x: card.x + 4, y }, { x: card.x + card.width * 0.62, y });
  await expect(boardNotes(page)).toHaveCount(1);
  await expect(boardNotes(page).first()).toContainText('Derecha');
  await expect(page.getByText('Nota cortada', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Deshacer', exact: true }).click();
  await expect(boardNotes(page)).toHaveCount(2);
});

test('slice: partial, slow, without waiting or cancelled deletes nothing', async ({ page }) => {
  const now = new Date().toISOString();
  const two = ['Una', 'Dos'].map((text, i) => ({ id: `p${i}`, text, category: 'todo', color: 'yellow', completed: false, createdAt: now, updatedAt: now, x: i, y: 6 }));
  await open(page, { version: 1, activeCategory: 'todo', notes: two, drafts: { important: '', todo: '', daily: '', study: '' } }, { askLogin: false });
  await putAwaySpit(page);
  const card = await box(boardNotes(page).filter({ hasText: 'Una' }));
  const y = card.y + card.height / 2;
  const start = { x: card.x + 4, y };
  // 1. Without waiting: it drags the note (to a free slot below), doesn't slice it.
  await slash(page, start, { x: start.x, y: y + card.height * 0.4 }, { hold: 0 });
  await expect(boardNotes(page)).toHaveCount(2);
  const moved = await box(boardNotes(page).filter({ hasText: 'Una' }));
  const s2 = { x: moved.x + 4, y: moved.y + moved.height / 2 };
  // 2. Horizontal without reaching halfway.
  await slash(page, s2, { x: moved.x + moved.width * 0.35, y: s2.y });
  await expect(page.getByText('Casi: pasa de la mitad')).toBeVisible();
  // 3. Vertical without crossing the full height.
  await slash(page, { x: moved.x + moved.width / 2, y: moved.y + 3 }, { x: moved.x + moved.width / 2, y: moved.y + moved.height * 0.6 });
  await expect(page.getByText('Crúzala entera de arriba abajo')).toBeVisible();
  // 4. Past halfway, but very slowly.
  await slash(page, s2, { x: moved.x + moved.width * 0.65, y: s2.y }, { ms: 2000, steps: 100 });
  await expect(page.getByText('Más rápido para cortar')).toBeVisible();
  // 5. Cancel with Esc before reaching halfway.
  await slash(page, s2, { x: moved.x + 20, y: s2.y }, { release: false });
  await page.keyboard.press('Escape');
  await page.mouse.move(moved.x + moved.width + 10, s2.y, { steps: 5 });
  await page.mouse.up();
  await expect(boardNotes(page)).toHaveCount(2);
  expect(await calls(page, 'mode')).toEqual([]);
});

test('slice: vertical goes through several notes and undoes in one go', async ({ page }) => {
  const now = new Date().toISOString();
  const column = ['Uno', 'Dos', 'Tres'].map((text, i) => ({ id: `v${i}`, text, category: 'todo', color: 'yellow', completed: false, createdAt: now, updatedAt: now, x: 0, y: 6 + i * 104 }));
  await open(page, { version: 1, activeCategory: 'todo', notes: column, drafts: { important: '', todo: '', daily: '', study: '' } }, { askLogin: false });
  await putAwaySpit(page);
  const a = await box(boardNotes(page).filter({ hasText: 'Uno' }));
  const b = await box(boardNotes(page).filter({ hasText: 'Dos' }));
  const x = a.x + a.width / 2;
  const heading = await box(page.locator('.section-heading'));
  await slash(page, { x, y: heading.y + heading.height - 4 }, { x, y: b.y + b.height + 6 });
  await expect(boardNotes(page)).toHaveCount(1);
  await expect(page.getByText('2 notas cortadas de un tajo')).toBeVisible();
  await page.evaluate(() => { document.activeElement?.blur(); window.__menu('undo'); });
  await expect(boardNotes(page)).toHaveCount(3);
});

test('slice: a slow click on a post-it opens it, does not slice it', async ({ page }) => {
  await open(page);
  await stick(page, ['Abrir esto']);
  await putAwaySpit(page);
  const b = await box(boardNotes(page).first());
  await page.mouse.move(b.x + 30, b.y + 30);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await expect(page.locator('.app-shell')).toHaveClass(/slice-ready/);
  await page.mouse.up();
  await expect(page.locator('.app-shell')).not.toHaveClass(/slice-ready|is-slicing/);
  await expect(page.locator('.note-editor')).toBeVisible();
  await expect(boardNotes(page)).toHaveCount(1);
});

test('slice: can be turned off from the menu', async ({ page }) => {
  await open(page, null, { slice: false });
  await addTasks(page, ['Protegida', 'Otra']);
  await putAwaySpit(page);
  const card = await box(boardNotes(page).filter({ hasText: 'Protegida' }));
  const y = card.y + card.height / 2;
  await slash(page, { x: card.x + 4, y }, { x: card.x + card.width * 0.7, y });
  await expect(boardNotes(page)).toHaveCount(2);
  await page.evaluate(() => window.__menu('slice', true));
  const again = await box(boardNotes(page).filter({ hasText: 'Protegida' }));
  await slash(page, { x: again.x + 4, y: again.y + again.height / 2 }, { x: again.x + again.width * 0.7, y: again.y + again.height / 2 });
  await expect(boardNotes(page)).toHaveCount(1);
});

// ---------- Language ----------
test('language: switches to English from the footer and the menu without losing notes', async ({ page }) => {
  await open(page);
  await stick(page, ['Mi nota en español']);
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ideas that stick.' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Important', exact: true })).toBeVisible();
  await expect(page.getByText('All saved')).toBeVisible();
  await expect(boardNotes(page).first()).toContainText('Mi nota en español');
  await expect(page.getByRole('textbox', { name: 'New note', exact: true })).toBeVisible();
  expect(await calls(page, 'language')).toEqual([['language', 'en']]);
  await page.screenshot({ path: 'test-results/idioma-en.png' });
  await page.setViewportSize({ width: 340, height: 460 });
  expect(await page.locator('.app-shell').evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  await page.evaluate(() => window.__menu('language', 'es'));
  await expect(page.getByRole('heading', { name: 'Ideas bien pegadas.' })).toBeVisible();
});

test('language: the first time it uses the computer language and saves it', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 380, height: 540 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__calls = [];
    let state = { version: 1, activeCategory: 'important', notes: [], drafts: { important: '', todo: '', daily: '', study: '' } };
    window.bruma = { load: async () => ({ state, mode: 'agenda', askLogin: false, shortcut: '⌘⇧B', language: null }), save: async (n) => { state = n; return true; },
      setLanguage: async (v) => { window.__calls.push(['language', v]); }, setMode: async () => {}, onMode: () => () => {}, onMenu: () => () => {} };
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Ideas that stick.' })).toBeVisible();
  expect(await page.evaluate(() => window.__calls)).toEqual([['language', 'en']]);
  await context.close();
});

test('importance: the new post-it picks between green, yellow, orange and red', async ({ page }) => {
  await open(page);
  const colors = page.getByRole('radiogroup', { name: 'Importancia' }).getByRole('radio');
  await expect(colors).toHaveCount(4);
  expect(await colors.evaluateAll((items) => items.map((b) => b.getAttribute('aria-label'))))
    .toEqual(['Verde · tranquilo', 'Amarillo · normal', 'Naranja · importante', 'Rojo · urgente']);
  await newNote(page).fill('Pagar el alquiler');
  await page.getByRole('radio', { name: 'Rojo · urgente' }).click();
  await expect(newNote(page)).toBeFocused();
  await newNote(page).press('Enter');
  await expect(boardNotes(page).filter({ hasText: 'Pagar el alquiler' })).toHaveClass(/tone-red/);
});

test('desktop: a post-it leaves the notebook and returns when asked', async ({ page }) => {
  await open(page);
  await stick(page, ['Llamar a mamá']);
  const note = boardNotes(page).filter({ hasText: 'Llamar a mamá' });
  const id = await note.getAttribute('data-note-id');
  await page.evaluate(() => { window.__nextMenu = 'desk'; });
  await note.click({ button: 'right' });
  await expect(note).toHaveCount(0);
  await expect.poll(() => page.evaluate((id) => window.__state().notes.find((n) => n.id === id).desk, id)).toEqual({ x: expect.any(Number), y: expect.any(Number) });
  // From the desktop: changes the text and then goes back to the notebook.
  await page.evaluate((id) => window.__desk(id, { text: 'Llamar a mamá hoy' }), id);
  await page.evaluate((id) => window.__desk(id, { desk: null }), id);
  await expect(boardNotes(page).filter({ hasText: 'Llamar a mamá hoy' })).toHaveCount(1);
});

test('reminders: "Remind me" sets the time, shows on the post-it, and when it rings it clears and wiggles', async ({ page }) => {
  await open(page);
  await stick(page, ['Sacar la basura']);
  const note = boardNotes(page).filter({ hasText: 'Sacar la basura' });
  await note.click();
  const editor = page.locator('.note-editor');
  await editor.getByRole('button', { name: 'Avísame' }).click();
  await editor.getByRole('button', { name: 'En 1 hora', exact: true }).click();
  await expect(editor.getByText(/Te aviso:/)).toBeVisible();
  const id = await note.getAttribute('data-note-id');
  await expect.poll(() => page.evaluate((id) => window.__state().notes.find((n) => n.id === id)?.remindAt ?? 0, id)).toBeGreaterThan(Date.now() + 3500e3);
  await page.keyboard.press('Escape');
  await expect(note.locator('.remind-badge')).toBeVisible();
  // Rings: on another tab, goes back to its own, wiggles and clears the reminder.
  await page.getByRole('tab', { name: 'Diario', exact: true }).click();
  await page.evaluate((id) => window.__ring(id), id);
  await expect(page.getByRole('tab', { name: 'Importante', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(boardNotes(page).filter({ hasText: 'Sacar la basura' })).toHaveClass(/is-ringing/);
  await expect.poll(() => page.evaluate((id) => window.__state().notes.find((n) => n.id === id).remindAt, id)).toBeNull();
});
