import { useLayoutEffect, useRef } from 'react';
import { Check, Pin, Trash2 } from 'lucide-react';
import { colors } from '../categories.js';
import { MAX_TEXT } from '../../shared/state.js';
import { useT } from '../i18n.js';

export default function NoteCard({ note, autoFocus, onChange, onDelete, onMenu }) {
  const t = useT();
  const textarea = useRef(null);
  useLayoutEffect(() => {
    const field = textarea.current;
    const resize = () => {
      field.style.height = '0px';
      field.style.height = `${field.scrollHeight}px`;
    };
    resize();
    let lastWidth = field.parentElement.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = field.parentElement.clientWidth;
      if (width !== lastWidth) { lastWidth = width; resize(); }
    });
    observer.observe(field.parentElement);
    return () => observer.disconnect();
  }, [note.text]);
  useLayoutEffect(() => { if (autoFocus) textarea.current.focus(); }, [autoFocus]);

  const date = new Date(note.createdAt).toLocaleDateString(t.locale, { day: 'numeric', month: 'short' });
  return <article className={`note-card tone-${note.color} ${note.completed ? 'is-complete' : ''}`} data-note-id={note.id} aria-label={note.category === 'todo' ? t.task : t.note}
    onContextMenu={(event) => { event.preventDefault(); onMenu?.(); }}>
    <div className="flex items-start gap-2.5">
      {note.category === 'todo' && <button type="button" role="checkbox" aria-checked={note.completed}
        aria-label={note.completed ? t.markPending : t.completeTask}
        className="task-checkbox mt-0.5 shrink-0" onClick={() => onChange({ completed: !note.completed })}>
        {note.completed && <Check size={13} strokeWidth={2.7} />}
      </button>}
      {note.category === 'important' && <Pin className="note-pin mt-1 shrink-0" size={13} strokeWidth={1.6} aria-label={t.pinned} />}
      <textarea ref={textarea} rows={1} maxLength={MAX_TEXT}
        aria-label={note.category === 'todo' ? t.taskText : t.noteText}
        placeholder={t.writeHere} value={note.text} spellCheck={false}
        className="note-text min-w-0 flex-1" onChange={(event) => onChange({ text: event.target.value })} />
    </div>
    <div className="note-bottom flex items-center justify-between gap-2">
      <div className="color-options flex items-center" role="group" aria-label={t.noteColor}>
        {colors.map((color) => <button key={color.id} type="button"
          aria-label={t.colors[color.id]} title={t.colors[color.id]} aria-pressed={note.color === color.id}
          className={`color-option swatch-${color.id}`} onClick={() => onChange({ color: color.id })}>
          {note.color === color.id && <Check size={9} strokeWidth={2.5} />}
        </button>)}
      </div>
      <div className="flex items-center gap-2"><time dateTime={note.createdAt}>{date}</time>
        <button type="button" title={t.deleteNote} aria-label={t.deleteNote} className="delete-note icon-button" onClick={onDelete}><Trash2 size={13} strokeWidth={1.7} /></button>
      </div>
    </div>
  </article>;
}
