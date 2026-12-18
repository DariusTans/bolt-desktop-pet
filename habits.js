// Activity log (บันทึกกิจกรรม): what the user did in each hour, with an energy level.
//
// habits.json is an array with at most one entry per hour, local time:
//   { "date": "2026-12-18", "hour": 14, "text": "เขียนรายงาน", "energy": "peak" }

const { readRaw, writeRaw } = require('./schedule');

const ENERGY = ['peak', 'medium', 'low'];
const CHECK_MS = 15000;

const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const slotOf = (d) => ({ date: dateKey(d), hour: d.getHours() });
const sameSlot = (a, b) => a.date === b.date && a.hour === b.hour;

function checkSlot({ date, hour } = {}) {
  const [y, m, d] = String(date).split('-').map(Number);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || dateKey(new Date(y, m - 1, d)) !== date) throw new Error('วันที่ไม่ถูกต้อง');
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error('ชั่วโมงไม่ถูกต้อง');
  return { date, hour };
}

function createHabitLog(file) {
  // Bolt's bubble and the window can both write: one change at a time, so none is lost.
  let last = Promise.resolve();
  const inTurn = (fn) => {
    const run = last.then(fn);
    last = run.catch(() => {});
    return run;
  };

  return {
    async list(date) {
      return (await readRaw(file)).filter((e) => e && e.date === date);
    },

    async has(slot) {
      return (await readRaw(file)).some((e) => e && sameSlot(e, slot));
    },

    // Adds the entry, or replaces the one already in that hour.
    async save(input, now = new Date()) {
      const slot = checkSlot(input);
      const text = String(input.text || '').trim().slice(0, 200);
      if (!text) throw new Error('กรุณาใส่ว่าทำอะไรอยู่');
      if (!ENERGY.includes(input.energy)) throw new Error('กรุณาเลือกระดับพลังงาน');
      const today = slotOf(now);
      if (slot.date > today.date || (slot.date === today.date && slot.hour > today.hour)) throw new Error('ยังไม่ถึงเวลานี้');
      const entry = { ...slot, text, energy: input.energy };
      return inTurn(async () => {
        const list = (await readRaw(file)).filter((e) => !(e && sameSlot(e, slot)));
        list.push(entry);
        list.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.hour - b.hour);
        await writeRaw(file, list);
        return entry;
      });
    },

    async remove(input) {
      const slot = checkSlot(input);
      return inTurn(async () => {
        const list = await readRaw(file);
        const kept = list.filter((e) => !(e && sameSlot(e, slot)));
        if (kept.length === list.length) return false;
        await writeRaw(file, kept);
        return true;
      });
    },
  };
}

// Calls ask(slot) once each time the clock enters a new hour. After sleep only the current hour is
// asked about, never the missed ones; while away (locked screen) the question waits.
function createHourlyAsk({ ask, has, isEnabled, isAway = () => false, now = () => new Date() }) {
  let handled = slotOf(now()); // started mid-hour: the first question comes at the next full hour

  async function check() {
    const slot = slotOf(now());
    if (sameSlot(slot, handled)) return;
    if (!isEnabled()) {
      handled = slot;
      return;
    }
    if (isAway()) return;
    handled = slot;
    // An unreadable file must not silence the question; saving will report the problem.
    if (await has(slot).catch(() => false)) return;
    ask(slot);
  }

  return { check, start: () => setInterval(check, CHECK_MS) };
}

module.exports = { createHabitLog, createHourlyAsk };
