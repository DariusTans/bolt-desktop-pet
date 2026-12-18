// Run: node test/habits.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHabitLog, createHourlyAsk } = require('../habits');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolt-habits-'));
const file = path.join(dir, 'habits.json');
const log = createHabitLog(file);
const now = new Date(2026, 11, 18, 14, 5);
const entry = (hour, text = 'งาน', energy = 'peak', date = '2026-12-18') => ({ date, hour, text, energy });
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('ok -', name); }

(async () => {
  await test('saves, sorts, and lists one day', async () => {
    await log.save(entry(14, ' เขียนรายงาน '), now);
    await log.save(entry(9, 'ประชุม', 'low'), now);
    await log.save(entry(23, 'อ่านหนังสือ', 'medium', '2026-12-17'), now);
    assert.deepStrictEqual((await log.list('2026-12-18')).map((e) => [e.hour, e.text, e.energy]),
      [[9, 'ประชุม', 'low'], [14, 'เขียนรายงาน', 'peak']]);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8'))[0].date, '2026-12-17');
  });

  await test('saving the same hour replaces it; remove clears it', async () => {
    const slot = { date: '2026-12-18', hour: 9 };
    await log.save(entry(9, 'แก้แล้ว', 'medium'), now);
    assert.strictEqual((await log.list('2026-12-18')).length, 2);
    assert.strictEqual(await log.has(slot), true);
    assert.strictEqual(await log.remove(slot), true);
    assert.strictEqual(await log.remove(slot), false);
    assert.strictEqual(await log.has(slot), false);
  });

  await test('rejects empty text, missing energy, bad dates and the future', async () => {
    await assert.rejects(log.save(entry(9, '  '), now), /ทำอะไร/);
    await assert.rejects(log.save(entry(9, 'x', null), now), /พลังงาน/);
    await assert.rejects(log.save(entry(24), now), /ชั่วโมง/);
    await assert.rejects(log.save(entry(9, 'x', 'peak', '2026-02-31'), now), /วันที่/);
    await assert.rejects(log.save(entry(15), now), /ยังไม่ถึง/);
    await assert.rejects(log.save(entry(1, 'x', 'peak', '2026-12-19'), now), /ยังไม่ถึง/);
  });

  await test('simultaneous saves are all kept', async () => {
    await Promise.all([1, 2, 3, 4, 5].map((h) => log.save(entry(h), now)));
    assert.deepStrictEqual((await log.list('2026-12-18')).map((e) => e.hour), [1, 2, 3, 4, 5, 14]);
  });

  await test('never overwrites a broken file', async () => {
    fs.writeFileSync(file, '[ { "date": ');
    await assert.rejects(log.save(entry(9), now));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '[ { "date": ');
  });

  await test('hourly question: once per hour, no backlog, waits while away', async () => {
    let t = new Date(2026, 11, 18, 9, 20);
    let enabled = true;
    let away = false;
    const filled = new Set();
    const asked = [];
    const svc = createHourlyAsk({
      ask: (s) => asked.push(s.hour), has: async (s) => filled.has(s.hour),
      isEnabled: () => enabled, isAway: () => away, now: () => t,
    });
    const at = async (h, m) => { t = new Date(2026, 11, 18, h, m); await svc.check(); };
    await at(9, 59);
    assert.deepStrictEqual(asked, []);
    await at(10, 0);
    await at(10, 1);
    assert.deepStrictEqual(asked, [10]);
    await at(14, 37); // woke from sleep: only the current hour
    assert.deepStrictEqual(asked, [10, 14]);
    away = true;
    await at(15, 0);
    assert.deepStrictEqual(asked, [10, 14]);
    away = false;
    await at(15, 20);
    assert.deepStrictEqual(asked, [10, 14, 15]);
    filled.add(16);
    await at(16, 0);
    enabled = false;
    await at(17, 0);
    enabled = true;
    await at(17, 30); // switched on mid-hour: waits for the next one
    assert.deepStrictEqual(asked, [10, 14, 15]);
  });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
