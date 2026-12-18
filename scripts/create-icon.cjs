// Optional utility: regenerates icon.png from the SVG, no external services.
// Run with: node scripts/run-electron.js scripts/create-icon.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false } });
  const svg = fs.readFileSync(path.join(__dirname, '../assets/icon.svg'), 'utf8');
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<style>html,body{margin:0;width:1024px;height:1024px;background:transparent}svg{display:block}</style>${svg}`)}`);
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, '../assets/icon.png'), image.resize({ width: 1024, height: 1024 }).toPNG());
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
