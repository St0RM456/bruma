// Bridge between the UI and the native side (Tauri).
// Exposes the same `window.bruma` API the Electron version used.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

function subscribe(event, handler) {
  const off = listen(event, ({ payload }) => handler(payload));
  return () => { off.then((unlisten) => unlisten()); };
}

let pendingNoteMenu = null;
subscribe('menu', ({ action, value }) => {
  if (action === 'note' && pendingNoteMenu) { pendingNoteMenu(value); pendingNoteMenu = null; }
});

// Drag the window from the header, the title or the mini mode grip.
addEventListener('mousedown', (event) => {
  if (event.button !== 0 || event.detail > 1) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest('.drag-region') || target.closest('button, textarea, input, a, [role="separator"]')) return;
  event.preventDefault();
  getCurrentWindow().startDragging().catch(() => {});
});

// Windows of post-its put on the desktop are named "desk-<note id>".
export const deskNoteId = () => {
  const label = getCurrentWindow().label;
  return label.startsWith('desk-') ? label.slice(5) : null;
};

export function installBridge() {
  window.bruma = {
    load: () => invoke('notes_load'),
    save: (state) => invoke('notes_save', { state }),
    exportNotes: () => invoke('notes_export'),
    noteMenu: (info) => {
      pendingNoteMenu?.(null);
      return new Promise((resolve) => {
        pendingNoteMenu = resolve;
        invoke('note_menu', info).catch(() => { pendingNoteMenu = null; resolve(null); });
      });
    },
    setMode: (mode, reducedMotion) => invoke('window_mode', { mode, reducedMotion }),
    resize: ({ width, height }) => invoke('window_resize', { width, height }),
    hide: () => invoke('window_hide'),
    setOpenAtLogin: (value) => invoke('app_login', { value }),
    toggleOnTop: () => invoke('app_toggle_top'),
    setLanguage: (value) => invoke('app_language', { value }),
    quit: () => invoke('app_quit'),
    onMode: (callback) => subscribe('mode-changed', callback),
    onShown: (callback) => subscribe('shown', () => callback()),
    onMenu: (callback) => subscribe('menu', ({ action, value }) => callback(action, value)),
    // Post-its on the desktop.
    deskPoint: (x, y) => invoke('desk_point', { x, y }),
    deskLoad: () => invoke('desk_load'),
    deskEdit: (id, patch) => invoke('desk_edit', { id, patch }),
    onDeskEdit: (callback) => subscribe('desk-edit', ({ id, patch }) => callback(id, patch)),
    onNotes: (callback) => subscribe('notes-changed', callback),
    onReminder: (callback) => subscribe('reminder', ({ id }) => callback(id)),
    // iPhone: system haptics (light, medium, success, warning). Does nothing on Mac.
    haptic: (kind) => invoke('haptic', { kind }).catch(() => {}),
  };
}
