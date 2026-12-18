// Reminders: time shortcuts and how a reminder's time is displayed.

const at = (date, h, m = 0) => { const d = new Date(date); d.setHours(h, m, 0, 0); return d.getTime(); };

// Quick options. "This afternoon" only appears before 18:00.
export function presets(now = new Date()) {
  const list = [{ id: 'hour', at: now.getTime() + 3600e3 }];
  if (now.getHours() < 18) list.push({ id: 'evening', at: at(now, 18) });
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  list.push({ id: 'tomorrow', at: at(tomorrow, 9) });
  return list;
}

// "18:00" if today, "tomorrow 9:00" or "Fri 13, 9:00".
export function remindLabel(ms, t, now = new Date()) {
  const date = new Date(ms);
  const time = date.toLocaleTimeString(t.locale, { hour: 'numeric', minute: '2-digit' });
  const day = (d) => new Date(d).setHours(0, 0, 0, 0);
  const diff = Math.round((day(date) - day(now)) / 864e5);
  if (diff === 0) return time;
  if (diff === 1) return `${t.tomorrow} ${time}`;
  return `${date.toLocaleDateString(t.locale, { weekday: 'short', day: 'numeric' })}, ${time}`;
}

// Value for <input type="datetime-local"> in local time.
export function toLocalInput(ms) {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60e3);
  return d.toISOString().slice(0, 16);
}
