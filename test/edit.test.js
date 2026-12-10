// Run: node test/edit.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { addEvent, removeEvent, createJsonFileSource } = require('../schedule');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolt-'));
const file = path.join(dir, 'schedule.json');
const now = new Date('2026-12-09T09:00:00+07:00');
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('ok -', name); }

(async () => {
  await test('adds to a missing file, local time with offset', async () => {
    const e = await addEvent(file, { title: ' ประชุมทีม ', date: '2026-12-09', time: '15:30', remindBefore: [2, 10, 10] }, now);
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(raw.length, 1);
    assert.strictEqual(raw[0].title, 'ประชุมทีม');
    assert.match(raw[0].start, /^2026-12-09T15:30:00[+-]\d{2}:\d{2}$/);
    assert.deepStrictEqual(raw[0].remindBefore, [10, 2]);
    assert.strictEqual(e.title, 'ประชุมทีม');
  });

  await test('keeps events sorted and readable by the source', async () => {
    await addEvent(file, { title: 'เช้า', date: '2026-12-09', time: '10:00', remindBefore: [10] }, now);
    const events = await createJsonFileSource(file).getEvents();
    assert.deepStrictEqual(events.map((e) => e.title), ['เช้า', 'ประชุมทีม']);
  });

  await test('rejects past time, empty title, bad date', async () => {
    await assert.rejects(addEvent(file, { title: 'x', date: '2026-12-09', time: '08:00' }, now), /ผ่านไปแล้ว/);
    await assert.rejects(addEvent(file, { title: '  ', date: '2026-12-09', time: '12:00' }, now), /ชื่อนัด/);
    await assert.rejects(addEvent(file, { title: 'x', date: '', time: '12:00' }, now), /วันที่/);
  });

  await test('removes by id', async () => {
    const [first] = await createJsonFileSource(file).getEvents();
    assert.strictEqual(await removeEvent(file, first.id), true);
    assert.deepStrictEqual((await createJsonFileSource(file).getEvents()).map((e) => e.title), ['ประชุมทีม']);
    assert.strictEqual(await removeEvent(file, 'nope'), false);
  });

  await test('never overwrites a broken file', async () => {
    fs.writeFileSync(file, '[ { "title": "พัง" ');
    await assert.rejects(addEvent(file, { title: 'x', date: '2026-12-09', time: '12:00' }, now));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '[ { "title": "พัง" ');
  });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
