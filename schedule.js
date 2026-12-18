// Schedule: event sources and helpers (main process).
//
// A source is anything with `getEvents(): Promise<Event[]>`, where
//   Event = { id: string, title: string, start: Date, remindBefore: number[] }  // minutes
// Phase 1 has a JSON file source; an iCal URL source (node-ical) can be added later with the
// same shape and nothing else needs to change.

const fs = require('fs');
const path = require('path');

const DEFAULT_REMIND_BEFORE = [10, 2];

function toEvent(raw, i) {
  if (!raw || typeof raw.title !== 'string' || !raw.start) {
    throw new Error(`event #${i + 1} needs "title" and "start"`);
  }
  const start = new Date(raw.start);
  if (Number.isNaN(start.getTime())) throw new Error(`event #${i + 1}: "start" is not a valid date: ${raw.start}`);
  const remindBefore = Array.isArray(raw.remindBefore) ? raw.remindBefore.map(Number).filter((n) => n >= 0) : DEFAULT_REMIND_BEFORE;
  return {
    id: `${raw.title}@${start.toISOString()}`,
    title: raw.title,
    start,
    remindBefore,
  };
}

// Reads events from a JSON file: an array of { title, start (ISO 8601), remindBefore? }.
function createJsonFileSource(file) {
  return {
    file,
    async getEvents() {
      const text = await fs.promises.readFile(file, 'utf8');
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error('schedule.json must be an array of events');
      return data.map(toEvent);
    },
  };
}

function formatTime(d) {
  return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

// What Bolt says when clicked: the next event that has not started yet.
function describeNext(events, now = new Date()) {
  const upcoming = events.filter((e) => e.start > now).sort((a, b) => a.start - b.start);
  const next = upcoming[0];
  if (!next || !sameDay(next.start, now)) {
    if (!next) return 'ไม่มีนัดที่จะถึงแล้วครับ';
    const date = next.start.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
    return `วันนี้ไม่มีนัดแล้วครับ\nถัดไป: "${next.title}" ${date} ${formatTime(next.start)} น.`;
  }
  const mins = Math.ceil((next.start - now) / 60000);
  const soon = mins <= 60 ? ` (อีก ${mins} นาที)` : '';
  return `ถัดไป: "${next.title}" ${formatTime(next.start)} น.${soon}`;
}

// ---------- Reminders ----------

function reminderText(event, now) {
  // Rounded to the nearest minute: checks run every 30 s, so 3:05 left should read "3", not "4".
  const mins = Math.max(0, Math.round((event.start - now) / 60000));
  if (mins <= 2) return `ใกล้ถึงแล้ว! "${event.title}"`;
  return `อีก ${mins} นาที มี "${event.title}" นะครับ`;
}

// Decides what to say now. `fired` (a Set, kept in memory) records "<event id>|<minutes>" for
// every reminder already handled, so nothing is said twice.
//
// Catch-up rule (after sleep, at start-up, or when an event is added late): if several
// reminders of one event are due at once, Bolt says ONE message with the real time left and
// marks them all done. Events that have already started are marked done silently. So waking the
// laptop never fires a burst of stale reminders.
function dueReminders(events, fired, now = new Date()) {
  const messages = [];
  for (const event of events) {
    const due = event.remindBefore.filter((m) => {
      const key = `${event.id}|${m}`;
      return !fired.has(key) && now >= new Date(event.start.getTime() - m * 60000);
    });
    if (!due.length) continue;
    for (const m of due) fired.add(`${event.id}|${m}`);
    if (now < event.start) messages.push({ event, text: reminderText(event, now) });
  }
  return messages;
}

// Loads events from a source, reloads them when told to, and checks every 30 s.
function createReminderService({ source, notify, onError = () => {}, onLoaded = () => {}, intervalMs = 30000, log = () => {} }) {
  let events = [];
  const fired = new Set();
  let timer = null;

  function check() {
    for (const m of dueReminders(events, fired, new Date())) {
      log(`remind: ${m.text}`);
      notify(m.text);
    }
  }

  async function reload() {
    try {
      events = await source.getEvents();
      log(`loaded ${events.length} event(s)`);
      onLoaded(events);
    } catch (err) {
      onError(err); // keep the last good events
    }
    check();
  }

  return {
    async start() {
      await reload();
      timer = setInterval(check, intervalMs);
    },
    stop() {
      clearInterval(timer);
    },
    reload,
    check,
    get events() {
      return events;
    },
  };
}

// Calls onChange (debounced) when the file is changed or replaced. Watches the folder rather than
// the file: editors often save by writing a new file and renaming it, which ends a file watch.
function watchFile(file, onChange, debounceMs = 300) {
  const dir = path.dirname(file);
  const name = path.basename(file);
  let t = null;
  const watcher = fs.watch(dir, (_event, filename) => {
    if (filename && filename !== name) return;
    clearTimeout(t);
    t = setTimeout(onChange, debounceMs);
  });
  return () => watcher.close();
}

// ---------- Editing schedule.json (the "เพิ่มกำหนดการ" window) ----------

// 2026-12-09T14:00:00+07:00 — local time with its offset, like the hand-written examples.
function toLocalIso(d) {
  const pad = (n) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00` +
    `${sign}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`;
}

async function readRaw(file) {
  let text;
  try {
    text = await fs.promises.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  if (!text.trim()) return [];
  const data = JSON.parse(text); // a broken file throws: never overwrite what the user wrote
  if (!Array.isArray(data)) throw new Error(`${path.basename(file)} must be an array`);
  return data;
}

// Write to a temp file and rename it over the original, so the watcher never sees half a file.
// One event per line, like the hand-written examples:
//   { "title": "คอลกับลูกค้า", "start": "2026-12-09T14:00:00+07:00", "remindBefore": [10, 2] }
function formatList(list) {
  if (!list.length) return '[]\n';
  const value = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v));
  const line = (e) => `  { ${Object.entries(e).map(([k, v]) => `${JSON.stringify(k)}: ${value(v)}`).join(', ')} }`;
  return `[\n${list.map(line).join(',\n')}\n]\n`;
}

async function writeRaw(file, list) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, formatList(list), 'utf8');
  await fs.promises.rename(tmp, file);
}

// input: { title, date: 'YYYY-MM-DD', time: 'HH:mm', remindBefore: number[] }. Returns the event.
async function addEvent(file, input, now = new Date()) {
  const title = String(input.title || '').trim();
  if (!title) throw new Error('กรุณาใส่ชื่อนัด');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || '')) throw new Error('กรุณาเลือกวันที่');
  if (!/^\d{2}:\d{2}$/.test(input.time || '')) throw new Error('กรุณาเลือกเวลา');
  const start = new Date(`${input.date}T${input.time}:00`); // local time
  if (Number.isNaN(start.getTime())) throw new Error('วันที่หรือเวลาไม่ถูกต้อง');
  if (start <= now) throw new Error('เวลานี้ผ่านไปแล้ว');
  const remindBefore = [...new Set((input.remindBefore || []).map(Number))]
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 24 * 60)
    .sort((a, b) => b - a);

  const list = await readRaw(file);
  const raw = { title, start: toLocalIso(start), remindBefore };
  list.push(raw);
  list.sort((a, b) => new Date(a.start) - new Date(b.start));
  await writeRaw(file, list);
  return toEvent(raw, list.indexOf(raw));
}

async function removeEvent(file, id) {
  const list = await readRaw(file);
  const kept = list.filter((raw, i) => {
    try {
      return toEvent(raw, i).id !== id;
    } catch {
      return true; // leave entries we cannot read alone
    }
  });
  if (kept.length === list.length) return false;
  await writeRaw(file, kept);
  return true;
}

module.exports = {
  addEvent,
  removeEvent,
  toLocalIso,
  createJsonFileSource,
  createReminderService,
  dueReminders,
  describeNext,
  formatTime,
  reminderText,
  watchFile,
  readRaw,
  writeRaw,
};
