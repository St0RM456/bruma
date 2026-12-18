import { useEffect, useRef, useState } from 'react';
import { AlarmClock, Check, CornerUpLeft, GripHorizontal, Pin } from 'lucide-react';
import { remindLabel } from '../reminders.js';
import { MAX_TEXT } from '../../shared/state.js';
import { tilt } from '../board.js';
import { LANGUAGES, LanguageContext, strings, systemLanguage } from '../i18n.js';

// A post-it taken out of the notebook: lives in its own window, still on the desktop and
// above other windows (like Bruma). Move it by dragging the top strip,
// type in it directly, and send it back to the notebook with the arrow.
// The notebook still owns the notes: here we only request changes.
export default function DeskNote({ id }) {
  const [note, setNote] = useState(null);
  const [lang, setLang] = useState(systemLanguage());
  const [text, setText] = useState('');
  const field = useRef(null);
  const card = useRef(null);
  const timer = useRef(null);
  const typing = useRef(false);
  const t = strings[lang];

  useEffect(() => {
    let active = true;
    const take = (state) => {
      const found = state?.notes?.find((item) => item.id === id) ?? null;
      setNote(found);
      // While you type here, incoming notebook text doesn't overwrite it.
      if (found && !typing.current) setText(found.text);
    };
    window.bruma.deskLoad().then((result) => {
      if (!active) return;
      document.documentElement.classList.toggle('opaque', Boolean(result.opaque));
      take(result.state);
      if (LANGUAGES.includes(result.language)) setLang(result.language);
    }).catch(() => {});
    const offNotes = window.bruma.onNotes((state) => { if (active) take(state); });
    const offMenu = window.bruma.onMenu((action, value) => { if (action === 'language' && LANGUAGES.includes(value)) setLang(value); });
    // If its reminder rings, the post-it wiggles so you see it.
    const offRing = window.bruma.onReminder?.((which) => {
      const node = card.current;
      if (which !== id || !node) return;
      node.classList.remove('is-ringing'); void node.offsetWidth; node.classList.add('is-ringing');
    }) ?? (() => {});
    return () => { active = false; offNotes(); offMenu(); offRing(); };
  }, [id]);

  const send = (patch) => window.bruma.deskEdit(id, patch).catch(() => {});
  function flush() {
    clearTimeout(timer.current);
    if (typing.current) { typing.current = false; send({ text: field.current?.value ?? text }); }
  }
  function write(value) {
    setText(value);
    typing.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 350);
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  if (!note) return null;
  const isTask = note.category === 'todo';
  return <LanguageContext.Provider value={t}>
    <div className="desk-shell">
      <article ref={card} className={`note-card desk-note tone-${note.color} ${note.completed ? 'is-complete' : ''}`} style={{ '--tilt': `${tilt(id) / 2}deg` }}
        aria-label={isTask ? t.task : t.note}>
        <div className="desk-grip drag-region" title={t.deskMove}>
          {isTask && <button type="button" role="checkbox" aria-checked={note.completed} aria-label={note.completed ? t.markPending : t.completeTask}
            className="task-checkbox shrink-0" onClick={() => send({ completed: !note.completed })}>
            {note.completed && <Check size={12} strokeWidth={2.7} />}
          </button>}
          {note.category === 'important' && <Pin className="note-pin shrink-0" size={12} strokeWidth={1.6} aria-hidden="true" />}
          {note.remindAt && <span className="remind-badge"><AlarmClock size={10} strokeWidth={2.2} aria-hidden="true" />{remindLabel(note.remindAt, t)}</span>}
          <GripHorizontal className="desk-grip-icon" size={14} strokeWidth={2} aria-hidden="true" />
          <button type="button" className="icon-button desk-back" aria-label={t.deskBack} title={t.deskBack}
            onClick={() => { flush(); send({ desk: null }); }}>
            <CornerUpLeft size={12} strokeWidth={2.2} />
          </button>
        </div>
        <textarea ref={field} value={text} maxLength={MAX_TEXT} spellCheck={false} placeholder={t.writeHere}
          aria-label={isTask ? t.taskText : t.noteText}
          onChange={(event) => write(event.target.value)} onBlur={flush} />
      </article>
    </div>
  </LanguageContext.Provider>;
}
