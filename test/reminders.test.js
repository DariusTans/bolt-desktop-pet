// Run: node test/reminders.test.js
const assert = require('assert');
const { dueReminders } = require('../schedule');

const ev = (title, start, remindBefore = [10, 2]) => ({ id: `${title}@${start}`, title, start: new Date(start), remindBefore });
const at = (hhmmss) => new Date(`2026-12-09T${hhmmss}+07:00`);
const texts = (msgs) => msgs.map((m) => m.text);
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

const call = ev('คอลกับลูกค้า', '2026-12-09T14:00:00+07:00');

test('nothing before the first reminder', () => {
  assert.deepStrictEqual(texts(dueReminders([call], new Set(), at('13:49:30'))), []);
});

test('normal day: 10-min then 2-min reminder, each once', () => {
  const fired = new Set();
  assert.deepStrictEqual(texts(dueReminders([call], fired, at('13:50:10'))), ['อีก 10 นาที มี "คอลกับลูกค้า" นะครับ']);
  assert.deepStrictEqual(texts(dueReminders([call], fired, at('13:50:40'))), []);
  assert.deepStrictEqual(texts(dueReminders([call], fired, at('13:58:05'))), ['ใกล้ถึงแล้ว! "คอลกับลูกค้า"']);
  assert.deepStrictEqual(texts(dueReminders([call], fired, at('13:58:35'))), []);
});

test('woke from sleep after both were due: one message, not two', () => {
  const fired = new Set();
  assert.deepStrictEqual(texts(dueReminders([call], fired, at('13:59:00'))), ['ใกล้ถึงแล้ว! "คอลกับลูกค้า"']);
  assert.deepStrictEqual(texts(dueReminders([call], fired, at('13:59:30'))), []);
});

test('woke from sleep after the event started: silent', () => {
  const fired = new Set();
  assert.deepStrictEqual(texts(dueReminders([call], fired, at('14:30:00'))), []);
  assert.deepStrictEqual(texts(dueReminders([call], fired, at('14:30:30'))), []);
});

test('event added 3 minutes ahead: reminds now with real time left, then at 2 min', () => {
  const fired = new Set();
  const soon = ev('ประชุมด่วน', '2026-12-09T10:03:00+07:00');
  assert.deepStrictEqual(texts(dueReminders([soon], fired, at('10:00:00'))), ['อีก 3 นาที มี "ประชุมด่วน" นะครับ']);
  assert.deepStrictEqual(texts(dueReminders([soon], fired, at('10:00:30'))), []);
  assert.deepStrictEqual(texts(dueReminders([soon], fired, at('10:01:00'))), ['ใกล้ถึงแล้ว! "ประชุมด่วน"']);
});

test('two events due together: one message each (queued by the bubble)', () => {
  const a = ev('A', '2026-12-09T15:00:00+07:00');
  const b = ev('B', '2026-12-09T15:05:00+07:00');
  assert.deepStrictEqual(texts(dueReminders([a, b], new Set(), at('14:55:00'))),
    ['อีก 5 นาที มี "A" นะครับ', 'อีก 10 นาที มี "B" นะครับ']);
});

test('event moved to a new time: reminders count again', () => {
  const fired = new Set();
  dueReminders([call], fired, at('13:50:10'));
  const moved = ev('คอลกับลูกค้า', '2026-12-09T14:30:00+07:00');
  assert.deepStrictEqual(texts(dueReminders([moved], fired, at('14:20:00'))), ['อีก 10 นาที มี "คอลกับลูกค้า" นะครับ']);
});

test('time left is rounded to the nearest minute (3:05 reads as 3)', () => {
  const e = ev('X', '2026-12-09T11:03:05+07:00');
  assert.deepStrictEqual(texts(dueReminders([e], new Set(), at('11:00:00'))), ['อีก 3 นาที มี "X" นะครับ']);
});

test('10-minute reminder seen up to 30 s late still says 10', () => {
  assert.deepStrictEqual(texts(dueReminders([call], new Set(), at('13:50:29'))), ['อีก 10 นาที มี "คอลกับลูกค้า" นะครับ']);
});

console.log(`\n${passed} passed`);
