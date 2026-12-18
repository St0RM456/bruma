import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import DeskNote from './components/DeskNote.jsx';
import './styles.css';

// Inside the app (Tauri) the UI is connected to the native side.
let deskId = null;
if ('__TAURI_INTERNALS__' in window) {
  const { installBridge, deskNoteId } = await import('./bridge.js');
  installBridge();
  deskId = deskNoteId();
}

// The same page serves the notebook and every post-it put on the desktop.
if (deskId) document.documentElement.classList.add('desk-window');
createRoot(document.getElementById('root')).render(<React.StrictMode>{deskId ? <DeskNote id={deskId} /> : <App />}</React.StrictMode>);
