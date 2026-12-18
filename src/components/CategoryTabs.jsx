import { categories } from '../categories.js';
import { useT } from '../i18n.js';

export default function CategoryTabs({ active, notes, onChange }) {
  const t = useT();
  function onKeyDown(event, index) {
    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!offset && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 3 : (index + offset + 4) % 4;
    onChange(categories[next].id);
    document.getElementById(`tab-${categories[next].id}`).focus();
  }

  return <nav className="category-tabs grid grid-cols-4 gap-1.5" role="tablist" aria-label={t.categories}>
    {categories.map(({ id, icon: Icon, color }, index) => {
      const label = t.cat[id].label;
      const count = notes.filter((note) => note.category === id).length;
      return <button key={id} id={`tab-${id}`} role="tab" type="button"
        aria-selected={id === active} aria-controls="notes-panel" aria-label={label}
        tabIndex={id === active ? 0 : -1} className={`category-tab tone-${color}`}
        onClick={() => onChange(id)} onKeyDown={(event) => onKeyDown(event, index)}>
        <span className="flex w-full items-center justify-between"><Icon size={17} strokeWidth={1.7} /><span className="tab-count">{count || '·'}</span></span>
        <span>{label}</span>
      </button>;
    })}
  </nav>;
}
