export const CATEGORY_IDS = ['important', 'todo', 'daily', 'study'];
// Colors by importance, from low to high.
export const COLOR_IDS = ['green', 'yellow', 'orange', 'red'];
const LEGACY_COLORS = { blue: 'green', pink: 'red' };
export const MAX_TEXT = 10000;

export function initialState() {
  return {
    version: 1,
    activeCategory: 'important',
    notes: [],
    drafts: Object.fromEntries(CATEGORY_IDS.map((id) => [id, ''])),
  };
}

export function validateState(state) {
  const text = (value) => typeof value === 'string' && value.length <= MAX_TEXT;
  const date = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
  if (!state || state.version !== 1 || !CATEGORY_IDS.includes(state.activeCategory)
    || !Array.isArray(state.notes) || state.notes.length > 5000
    || !state.drafts || !CATEGORY_IDS.every((id) => text(state.drafts[id]))) {
    throw new Error('El archivo de notas no tiene un formato válido.');
  }
  const ids = new Set();
  state = { ...state, notes: state.notes.map((note) => note && LEGACY_COLORS[note.color] ? { ...note, color: LEGACY_COLORS[note.color] } : note) };
  for (const note of state.notes) {
    if (!note || typeof note.id !== 'string' || !note.id || note.id.length > 80
      || ids.has(note.id) || !CATEGORY_IDS.includes(note.category)
      || !COLOR_IDS.includes(note.color) || !text(note.text)
      || typeof note.completed !== 'boolean' || !date(note.createdAt) || !date(note.updatedAt)) {
      throw new Error('Hay una nota con un formato no válido.');
    }
    ids.add(note.id);
  }
  return structuredClone(state);
}
