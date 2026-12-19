import { useCallback, useEffect, useRef, useState } from 'react';
import { LANGUAGES, strings, systemLanguage } from '../i18n.js';

export function useNotebook() {
  const [state, setState] = useState(null);
  const [mode, setMode] = useState('agenda');
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [info, setInfo] = useState({ askLogin: false, shortcut: '⌘⇧B', mac: true, slice: true, language: systemLanguage() });
  const current = useRef(null);
  const revision = useRef(0);
  const pending = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    if (!window.bruma) {
      setError(strings[systemLanguage()].devOnly);
      setStatus('error');
      return;
    }
    const off = window.bruma.onMode((next) => { if (active) setMode(next); });
    window.bruma.load().then((result) => {
      if (!active) return;
      if (result.error) throw new Error(result.error);
      // Mac App Store version: no window transparency, the UI fills everything.
      document.documentElement.classList.toggle('opaque', Boolean(result.opaque));
      // iPhone: full screen, no floating windows or shortcuts.
      document.documentElement.classList.toggle('mobile', Boolean(result.mobile));
      // Everything iPhone-only hangs off this class: the Mac stays unchanged.
      document.documentElement.classList.toggle('is-ios', result.platform === 'ios');
      current.current = result.state;
      setState(result.state);
      setMode(result.mode);
      setWarning(result.warning ?? '');
      setInfo({ ios: result.platform === 'ios', mobile: Boolean(result.mobile), askLogin: Boolean(result.askLogin), shortcut: result.shortcut || '⌘⇧B', mac: (result.platform ?? 'macos') === 'macos', slice: result.slice ?? true, language: LANGUAGES.includes(result.language) ? result.language : systemLanguage() });
      // The first time, the system language is saved so the native menus match.
      if (!LANGUAGES.includes(result.language)) window.bruma.setLanguage?.(systemLanguage())?.catch?.(() => {});
      setStatus('saved');
    }).catch((err) => { if (active) { setError(err.message); setStatus('error'); } });
    return () => { active = false; off(); };
  }, []);

  const persist = useCallback((next) => {
    const id = ++revision.current;
    setStatus('saving');
    // Each change is sent right away. The main process serializes
    // writes and only confirms after the JSON is saved to disk.
    const request = window.bruma.save(next);
    pending.current = request;
    request.then(() => {
      if (id === revision.current) { setStatus('saved'); setError(''); }
    }).catch((err) => {
      if (id === revision.current) { setStatus('error'); setError(err.message); }
    });
    return request;
  }, []);

  // Typing doesn't save on every keystroke: consecutive changes are batched and saved
  // when you pause for a moment, or as soon as the app goes to the background / closes.
  const timer = useRef(0);
  const saveNow = useCallback(() => {
    if (!timer.current) return pending.current;
    clearTimeout(timer.current);
    timer.current = 0;
    return persist(current.current);
  }, [persist]);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') saveNow()?.catch?.(() => {}); };
    const onLeave = () => { saveNow()?.catch?.(() => {}); };
    document.addEventListener('visibilitychange', onHide);
    addEventListener('pagehide', onLeave);
    return () => { document.removeEventListener('visibilitychange', onHide); removeEventListener('pagehide', onLeave); };
  }, [saveNow]);

  const update = useCallback((recipe) => {
    if (!current.current) return;
    const next = recipe(current.current);
    current.current = next;
    setState(next);
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = 0; persist(current.current).catch(() => {}); }, 350);
  }, [persist]);

  return {
    state, mode, setModeLocal: setMode, status, error, warning, update, info,
    answeredLogin: () => setInfo((old) => ({ ...old, askLogin: false })),
    setSlice: (value) => setInfo((old) => ({ ...old, slice: Boolean(value) })),
    setLanguage: (value) => setInfo((old) => ({ ...old, language: LANGUAGES.includes(value) ? value : old.language })),
    dismissWarning: () => setWarning(''),
    retry: () => persist(current.current).catch(() => {}),
    flush: () => saveNow(),
  };
}
