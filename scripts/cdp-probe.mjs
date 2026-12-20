// Connects to Bruma's WebView2 (remote debugging on 9222), reloads it and reports errors + a screenshot.
import { writeFileSync } from 'node:fs';
const list = await (await fetch('http://127.0.0.1:9222/json')).json();
console.log('targets', JSON.stringify(list.map((t) => [t.type, t.url])));
const target = list.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const waits = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', JSON.stringify(m.params.exceptionDetails).slice(0, 1500));
  if (m.method === 'Runtime.consoleAPICalled') console.log('CONSOLE', m.params.type, JSON.stringify(m.params.args.map((a) => a.value ?? a.description)).slice(0, 800));
  if (m.method === 'Log.entryAdded') console.log('LOG', m.params.entry.level, m.params.entry.text, m.params.entry.url || '');
  if (m.method === 'Network.loadingFailed') console.log('NETFAIL', m.params.errorText, m.params.blockedReason || '');
});
const send = (method, params = {}) => new Promise((r) => { const n = ++id; waits.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable'); await send('Page.enable');
await send('Page.reload');
await new Promise((r) => setTimeout(r, 8000));
const ev = await send('Runtime.evaluate', { expression: 'JSON.stringify({ready: document.readyState, url: location.href, tauri: !!window.__TAURI_INTERNALS__, root: document.getElementById("root")?.innerHTML.length, text: document.body.innerText.slice(0, 300)})', returnByValue: true });
console.log('STATE', ev.result?.result?.value);
const shot = await send('Page.captureScreenshot');
if (shot.result) writeFileSync('page.png', Buffer.from(shot.result.data, 'base64'));
ws.close();
