import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, GripHorizontal, Keyboard, HardDrive, Power, RotateCcw, Search, StickyNote, X } from 'lucide-react';
import { categories } from './categories.js';
import { useNotebook } from './hooks/useNotebook.js';
import CategoryTabs from './components/CategoryTabs.jsx';
import Board from './components/Board.jsx';
import MiniWidget from './components/MiniWidget.jsx';
import ResizeHandle from './components/ResizeHandle.jsx';
import PostItFace from './components/PostItFace.jsx';
import SliceLayer from './components/SliceLayer.jsx';
import { LANGUAGES, LanguageContext, strings } from './i18n.js';

const plain = (text) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const isEditable = (element) => element && (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT');

export default function App() {
  const notebook = useNotebook();
  const { state, mode, status, error, warning, update, info } = notebook;
  const [spitSignal, setSpitSignal] = useState(0);
  const [ring, setRing] = useState(null);
  const [faceOpen, setFaceOpen] = useState(false);
  const faceRef = useRef(null);
  const [deleted, setDeleted] = useState([]);
  const [windowError, setWindowError] = useState('');
  const [today, setToday] = useState(new Date());
  const [query, setQuery] = useState(null);
  const latest = useRef({});
  const lang = info.language;
  const t = strings[lang];
  const wrap = (node) => <LanguageContext.Provider value={t}>{node}</LanguageContext.Provider>;

  function chooseLanguage(value) {
    if (!LANGUAGES.includes(value) || value === lang) return;
    notebook.setLanguage(value);
    window.bruma.setLanguage?.(value)?.catch?.(() => {});
  }

  useEffect(() => {
    const timer = setInterval(() => setToday(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  // Fold and unfold. The animation happens here (the notebook shrinks toward the face in the
  // corner and grows back from it); the window resizes in one go, with no intermediate
  // steps, which is what made the animation look jumpy.
  // Personal iPhone build (VITE_BRUMA_PERSONAL=1, TestFlight internal only): the face quits.
  // Public build: it folds into the face (Apple rejects apps that quit themselves).
  async function faceButton() {
    if (info.mobile && import.meta.env.VITE_BRUMA_PERSONAL === '1') {
      try { await notebook.flush(); } catch { /* quit anyway */ }
      window.bruma.quit();
      return;
    }
    setMode('mini');
  }
  const growing = useRef(false);
  const busy = useRef(false);
  async function setMode(next) {
    if (busy.current) return;
    busy.current = true;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      const shell = document.querySelector('.app-shell');
      if (next === 'mini' && shell && !still) {
        await shell.animate([
          { transform: 'none', opacity: 1 },
          { transform: 'scale(0.16) rotate(8deg)', opacity: 0 },
        ], { duration: 210, easing: 'cubic-bezier(0.55, 0, 1, 0.45)', fill: 'forwards' }).finished.catch(() => {});
      }
      growing.current = next === 'agenda' && !still;
      if (info.mobile) notebook.setModeLocal(next); // iPhone: no window to resize, just fold in place
      else await window.bruma.setMode(next, true);
      setWindowError('');
    } catch { growing.current = false; setWindowError(t.resizeError); }
    finally { busy.current = false; }
  }


  function answerLogin(value) {
    window.bruma.setOpenAtLogin(value).catch(() => {});
    notebook.answeredLogin();
  }

  const category = state && categories.find((item) => item.id === state.activeCategory);
  const inCategory = state ? state.notes.filter((note) => note.category === category.id) : [];
  const notes = query ? inCategory.filter((note) => plain(note.text).includes(plain(query))) : inCategory;
  // Same list while notes don't change: typing in the new post-it doesn't rearrange the board.
  const allNotes = state?.notes, categoryId = category?.id;
  const ios = Boolean(info.ios);
  const boardNotes = useMemo(() => (allNotes ?? []).filter((note) => note.category === categoryId && !note.desk && !(ios && note.pinned)), [allNotes, categoryId, ios]);
  // iPhone: pinned post-its show at the top of every section (not draggable).
  const pinnedNotes = useMemo(() => (ios ? (allNotes ?? []).filter((note) => note.pinned) : []), [allNotes, ios]);

  function selectCategory(id) { update((old) => ({ ...old, activeCategory: id })); }

  // The face hands out a new post-it: when Bruma opens, when clicked, with ⌘N and after sticking one.
  const spitOut = () => setSpitSignal((n) => n + 1);

  // While you type in the post-it, the face "talks" to you: it opens its mouth wider for a moment.
  const talkTimer = useRef(0);
  function talk() {
    // Not on iPhone: redrawing the face on every keystroke makes typing less smooth.
    if (info.ios || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setFaceOpen(true);
    clearTimeout(talkTimer.current);
    talkTimer.current = setTimeout(() => setFaceOpen(false), 140);
  }

  // Stick the post-it that came out of the mouth onto the board, where it landed.
  function addNote(position) {
    const text = state.drafts[category.id].trim();
    if (!text) return;
    const now = new Date().toISOString();
    const note = { id: crypto.randomUUID(), text, category: category.id, color: category.color, completed: false, createdAt: now, updatedAt: now, ...position };
    setQuery(null);
    update((old) => ({ ...old, notes: [note, ...old.notes], drafts: { ...old.drafts, [category.id]: '' } }));
    spitOut();
  }

  function editNote(id, patch) {
    update((old) => ({ ...old, notes: old.notes.map((note) => note.id === id ? { ...note, ...patch, updatedAt: new Date().toISOString() } : note) }));
  }

  // Each entry in the deletion stack is a group: a stroke that slices several notes
  // is undone at once. stroke identifies the stroke.
  function removeNote(note, stroke = null) {
    update((old) => {
      const index = old.notes.findIndex((item) => item.id === note.id);
      if (index < 0) return old;
      const item = { note: old.notes[index], index };
      setDeleted((stack) => {
        const last = stack.at(-1);
        if (stroke && last?.stroke === stroke) return [...stack.slice(0, -1), { ...last, items: [...last.items, item] }];
        return [...stack.slice(-19), { stroke, how: stroke ? 'slice' : 'delete', items: [item] }];
      });
      return { ...old, notes: old.notes.filter((other) => other.id !== note.id) };
    });
  }

  function sliceNote(id, stroke) {
    const note = state?.notes.find((item) => item.id === id) ?? { id };
    removeNote(note, stroke);
  }

  function undoDelete() {
    const last = deleted.at(-1);
    if (!last) return;
    update((old) => {
      const restored = [...old.notes];
      // Reinserted in reverse deletion order so each one goes back to its place.
      [...last.items].reverse().forEach(({ note, index }) => restored.splice(Math.min(index, restored.length), 0, note));
      return { ...old, activeCategory: last.items[0].note.category, notes: restored };
    });
    setDeleted((stack) => stack.slice(0, -1));
  }

  // Move a note up or down within its category.
  function moveWithin(note, step) {
    update((old) => {
      const siblings = old.notes.filter((item) => item.category === note.category);
      const from = siblings.findIndex((item) => item.id === note.id);
      const other = siblings[from + step];
      if (!other) return old;
      const list = [...old.notes];
      const a = list.findIndex((item) => item.id === note.id);
      const b = list.findIndex((item) => item.id === other.id);
      [list[a], list[b]] = [list[b], list[a]];
      return { ...old, notes: list };
    });
  }

  async function openNoteMenu(note) {
    if (!window.bruma.noteMenu) return; // iPhone: everything is done from the open note
    const index = inCategory.findIndex((item) => item.id === note.id);
    const action = await window.bruma.noteMenu({ category: note.category, index, total: inCategory.length, completed: note.completed });
    if (!action) return;
    if (action === 'toggle') editNote(note.id, { completed: !note.completed });
    if (action === 'up') moveWithin(note, -1);
    if (action === 'down') moveWithin(note, 1);
    if (action === 'delete') removeNote(note);
    if (action.startsWith('color:')) editNote(note.id, { color: action.slice(6) });
    // When changing tabs it loses its position and is placed automatically on the new board.
    if (action.startsWith('move:')) editNote(note.id, { category: action.slice(5), x: undefined, y: undefined });
    if (action === 'desk') toDesk(note);
  }

  // Take a post-it out of the notebook: it floats still on the desktop, in its own
  // window. `at` is the point (relative to the notebook, may be outside it) where it was dropped;
  // from the menu it's placed to the left of the notebook, staggered.
  const DESK_PAD = 10;
  async function toDesk(note, at) {
    const out = state.notes.filter((item) => item.desk).length;
    const point = at ?? { x: -196 - 14, y: 70 + (out % 6) * 28 };
    try {
      const desk = await window.bruma.deskPoint(point.x - DESK_PAD, point.y - DESK_PAD);
      editNote(note.id, { desk });
    } catch { setWindowError(t.deskError); }
  }

  // App menu commands (Mac) and Ctrl shortcuts (Windows/Linux, where there's no menu bar).
  latest.current = { mode, undoDelete, selectCategory, setMode, flush: notebook.flush, setSlice: notebook.setSlice, setLanguage: notebook.setLanguage, lang, spitOut };
  function runAction(action, value) {
    const current = latest.current;
    if (action === 'note') return;
    if (action === 'quit') { Promise.resolve(current.flush()).catch(() => {}).finally(() => window.bruma.quit()); return; }
    if (action === 'hide') { window.bruma.hide(); return; }
    if (action === 'export') { window.bruma.exportNotes().catch(() => setWindowError(strings[current.lang].exportError)); return; }
    if (action === 'top') { window.bruma.toggleOnTop?.(); return; }
    if (action === 'slice') { current.setSlice(value); return; }
    if (action === 'language') { current.setLanguage(value); return; }
    if (action === 'toggle-mode') { current.setMode(current.mode === 'mini' ? 'agenda' : 'mini'); return; }
    if (current.mode === 'mini') current.setMode('agenda');
    if (action === 'tab') current.selectCategory(value);
    if (action === 'new-note') current.spitOut();
    if (action === 'find') { setQuery((old) => old ?? ''); requestAnimationFrame(() => document.getElementById('search-notes')?.focus()); }
    if (action === 'undo') {
      if (isEditable(document.activeElement)) document.execCommand('undo');
      else current.undoDelete();
    }
  }
  const run = useRef(runAction);
  run.current = runAction;
  useEffect(() => window.bruma?.onMenu((action, value) => run.current(action, value)), []);
  // Changes requested by desktop post-its (text, task done, position or back to the notebook).
  const editRef = useRef(editNote);
  editRef.current = editNote;
  useEffect(() => window.bruma?.onDeskEdit?.((id, patch) => editRef.current(id, patch)), []);
  // A reminder rings: the reminder is cleared, its tab opens and the post-it wiggles.
  const stateRef = useRef(null);
  stateRef.current = state;
  useEffect(() => window.bruma?.onReminder?.((id) => {
    const note = stateRef.current?.notes.find((item) => item.id === id);
    if (!note) return;
    editRef.current(id, { remindAt: null });
    if (note.desk) return;
    if (latest.current.mode === 'mini') latest.current.setMode('agenda');
    latest.current.selectCategory(note.category);
    setRing({ id, key: Date.now() });
  }), []);

  // Every time Bruma opens (on launch, when shown again or when unfolding mini mode)
  // the face hands out a post-it ready to write on.
  const ready = Boolean(state);
  useLayoutEffect(() => {
    if (!ready || mode !== 'agenda') return;
    const shell = document.querySelector('.app-shell');
    if (!growing.current || !shell) { spitOut(); return; }
    growing.current = false;
    // It comes out of the face and, once fully open, the face hands over the post-it.
    shell.animate([
      { transform: 'scale(0.16) rotate(8deg)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ], { duration: 260, easing: 'cubic-bezier(0.34, 1.3, 0.64, 1)' }).finished.then(spitOut, spitOut);
  }, [ready, mode]);
  useEffect(() => window.bruma?.onShown?.(() => { if (latest.current.mode === 'agenda') spitOut(); }), []);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') {
        if (!event.defaultPrevented && latest.current.mode === 'agenda') latest.current.setMode('mini');
        return;
      }
      // On Mac the menu bar provides shortcuts; here only Windows and Linux ones.
      if (info.mac || !event.ctrlKey || event.altKey || event.metaKey) return;
      const key = event.key.toLowerCase();
      const plain = { n: 'new-note', f: 'find', w: 'hide', q: 'quit' }[key];
      const shifted = { e: 'export', m: 'toggle-mode', t: 'top' }[key];
      let action = event.shiftKey ? shifted : plain;
      let value;
      if (!event.shiftKey && ['1', '2', '3', '4'].includes(event.key)) { action = 'tab'; value = categories[Number(event.key) - 1].id; }
      // Ctrl+Z inside a text field is normal undo; outside, it restores deleted notes.
      if (!event.shiftKey && key === 'z' && !isEditable(document.activeElement)) action = 'undo';
      if (!action) return;
      event.preventDefault();
      run.current(action, value);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [info.mac]);

  if (!state) return wrap(<div className="app-shell loading-shell">
    <StickyNote size={32} strokeWidth={1.2} />
    <h1>bruma<span>.</span></h1>
    <p role={error ? 'alert' : 'status'}>{error || t.opening}</p>
    {error && <button className="text-button" onClick={() => window.bruma?.quit()}>{t.close}</button>}
  </div>);

  const cmd = info.mac ? '⌘' : 'Ctrl+';
  const shortcut = info.mac ? info.shortcut : lang === 'en' ? 'Ctrl+Shift+B' : 'Ctrl+Mayús+B';
  const catText = t.cat[category.id];
  const pending = state.notes.filter((note) => note.category === 'todo' && !note.completed).length;
  const completed = inCategory.filter((note) => note.completed).length;
  const deletedCount = deleted.reduce((sum, group) => sum + group.items.length, 0);
  const lastGroup = deleted.at(-1);
  const deletedLabel = deleted.length === 1 && lastGroup.items.length === 1
    ? (lastGroup.how === 'slice' ? t.slicedOne : t.deletedOne)
    : lastGroup?.how === 'slice' && lastGroup.items.length > 1 && deleted.length === 1
      ? t.slicedMany(deletedCount)
      : t.deletedMany(deletedCount);

  if (mode === 'mini') return wrap(<MiniWidget pending={pending} onExpand={() => setMode('agenda')} />);

  return wrap(<div className="app-shell">
    <header className="titlebar drag-region flex items-center justify-between" title={t.dragTitle}>
      <div className="brand flex items-center gap-1.5"><StickyNote size={18} strokeWidth={2.2} /><span>bruma<span className="brand-dot">.</span></span></div>
      {!info.mobile && <span className="titlebar-label"><GripHorizontal size={14} strokeWidth={2} /> {t.dragHere}</span>}
      {/* No window buttons: a single one tucks Bruma into the face (it stays open). */}
      {!info.mobile && <button type="button" className="keep-face" title={t.keepInFace} aria-label={t.keepInFace} onClick={faceButton}>
        <PostItFace />
      </button>}
      {/* iPhone: no ⌘F, so the magnifier opens search. */}
      {info.mobile && <button type="button" className="header-search icon-button" aria-label={t.search} title={t.search}
        onClick={() => { setQuery((old) => old === null ? '' : null); }}>
        <Search size={20} strokeWidth={2.2} />
      </button>}
    </header>

    <section className="intro drag-region" title={t.dragAlso}>
      <p className="eyebrow">{today.toLocaleDateString(t.locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      <div className="flex items-center justify-between"><h1>{t.title}<span>.</span></h1>
        <button type="button" ref={faceRef} className="face-button" aria-label={t.faceNew} title={t.faceNew} onClick={info.mobile ? faceButton : spitOut}>
          <PostItFace className="intro-face" mood={faceOpen ? 'wide' : 'open'} />
        </button>
      </div>
      <p className="subtitle">{t.subtitle}</p>
    </section>

    {info.askLogin && <div className="login-prompt" role="dialog" aria-label={t.loginLabel}>
      <Power size={14} strokeWidth={2} />
      <span>{t.loginQuestion}</span>
      <button type="button" className="mini-action" onClick={() => answerLogin(true)}>{t.yes}</button>
      <button type="button" className="mini-action subtle" onClick={() => answerLogin(false)}>{t.notNow}</button>
    </div>}

    <CategoryTabs active={category.id} notes={state.notes} onChange={(id) => { setQuery(null); selectCategory(id); }} />

    <main id="notes-panel" role="tabpanel" aria-labelledby={`tab-${category.id}`} className="notes-panel flex min-h-0 flex-1 flex-col">
      <div className="section-heading flex items-center justify-between gap-2">
        {query === null ? <h2>{catText.heading}</h2> : <label className="search-field flex min-w-0 flex-1 items-center gap-1.5">
          <Search size={12} strokeWidth={2} aria-hidden="true" />
          <input id="search-notes" type="search" value={query} autoFocus placeholder={t.searchIn(catText.label)} aria-label={t.searchText}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); setQuery(null); } }} />
          <button type="button" className="icon-button" aria-label={t.closeSearch} onClick={() => setQuery(null)}><X size={12} /></button>
        </label>}
        <span className="shrink-0">{query ? t.found(notes.length, inCategory.length) : category.id === 'todo' && inCategory.length ? t.done(completed, inCategory.length) : t.count(inCategory.length)}</span>
      </div>
      <Board notes={boardNotes} pinned={pinnedNotes} ios={ios} onDesk={toDesk} visibleIds={query ? new Set(notes.map((n) => n.id)) : null} category={category}
        draft={state.drafts[category.id]} query={query}
        onDraft={(text) => update((old) => ({ ...old, drafts: { ...old.drafts, [category.id]: text } }))}
        onAdd={addNote} onEdit={editNote} onDelete={removeNote} onMenu={openNoteMenu} canMove={info.mobile}
        spitSignal={spitSignal} faceRef={faceRef} onFace={setFaceOpen} onTalk={talk} ringId={ring} />
    </main>

    {(error || warning || windowError) && <div className="notice" role="alert">
      <span>{error ? t.saveError : (warning === 'recovered' ? t.recovered : warning) || windowError}</span>
      {error ? <button onClick={notebook.retry}>{t.retry}</button> : <button aria-label={t.dismiss} onClick={() => { notebook.dismissWarning(); setWindowError(''); }}><X size={12} /></button>}
    </div>}
    {deleted.length > 0 && <div className="undo-bar flex items-center justify-between" role="status">
      <span>{deletedLabel}</span>
      <button className="flex items-center gap-1" onClick={undoDelete} title={t.undoTitle(cmd)}><RotateCcw size={11} />{t.undo}</button>
    </div>}


    <footer className="footer flex items-center justify-between">
      <span className={`save-status status-${status} flex items-center gap-1.5`} role="status" aria-live="polite">
        {status === 'saved' ? <Check size={11} /> : <span className="status-dot" />}
        {status === 'saved' ? t.saved : status === 'saving' ? t.saving : t.unsaved}
      </span>
      {!info.mobile && <span className="local-label flex items-center gap-1" title={t.shortcutTitle(shortcut)}><Keyboard size={11} /> {shortcut}</span>}
      <span className="local-label flex items-center gap-1" title={t.local}><HardDrive size={10} /> <span className="local-text">{t.local}</span></span>
      <div className="lang-switch flex items-center" role="group" aria-label={t.language}>
        {LANGUAGES.map((code) => <button key={code} type="button" lang={code} aria-pressed={lang === code}
          aria-label={code === 'es' ? 'Español' : 'English'} title={code === 'es' ? 'Español' : 'English'}
          onClick={() => chooseLanguage(code)}>{code.toUpperCase()}</button>)}
      </div>
    </footer>
    {!info.mobile && <ResizeHandle />}
    {/* iPhone: the knife appears when holding a finger on an empty spot of the board; swiping a post-it sideways deletes it (Board). */}
    <SliceLayer enabled={info.slice} onSlice={sliceNote} ios={ios} />
  </div>);
}
