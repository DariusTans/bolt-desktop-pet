// The "เพิ่มกำหนดการ" window: add events and list / delete upcoming ones.

const $ = (id) => document.getElementById(id);
const form = $('form');
const msg = $('msg');

const pad = (n) => String(n).padStart(2, '0');
const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const DAYS_AHEAD = 60;

function option(value, label) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}

// Date list: วันนี้ · พ. 9 ธ.ค., พรุ่งนี้ · พฤ. 10 ธ.ค., ศ. 11 ธ.ค., ...
function fillDates() {
  const sel = $('date');
  const keep = sel.value;
  sel.textContent = '';
  const now = new Date();
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const label = d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
    sel.append(option(dateStr(d), i === 0 ? `วันนี้ · ${label}` : i === 1 ? `พรุ่งนี้ · ${label}` : label));
  }
  if (keep) sel.value = keep;
}

function fillTimes() {
  for (let h = 0; h < 24; h++) $('hour').append(option(pad(h), pad(h)));
  for (let m = 0; m < 60; m += 5) $('minute').append(option(pad(m), pad(m)));
}

// Defaults: the next quarter hour that is at least 10 minutes away.
function setDefaults() {
  fillDates();
  fillTimes();
  const d = new Date(Date.now() + 10 * 60000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  $('date').value = dateStr(d);
  $('hour').value = pad(d.getHours());
  $('minute').value = pad(d.getMinutes());
}

function say(text, kind) {
  msg.textContent = text;
  msg.className = `msg ${kind || ''}`;
}

function whenLabel(d) {
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  if (sameDay(d, today)) return 'วันนี้';
  if (sameDay(d, tomorrow)) return 'พรุ่งนี้';
  return d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
}

async function refresh() {
  const res = await window.schedule.list();
  const list = $('list');
  list.textContent = '';
  if (res.error) {
    $('empty').hidden = false;
    $('empty').textContent = `อ่าน schedule.json ไม่ได้: ${res.error}`;
    return;
  }
  $('empty').hidden = res.events.length > 0;
  $('empty').textContent = 'ยังไม่มีนัดที่จะถึง';
  for (const e of res.events) {
    const start = new Date(e.start);
    const li = document.createElement('li');

    const when = document.createElement('div');
    when.className = 'when';
    const time = document.createElement('b');
    time.textContent = start.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });
    const day = document.createElement('small');
    day.textContent = whenLabel(start);
    when.append(time, day);

    const what = document.createElement('div');
    what.className = 'what';
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = e.title;
    const r = document.createElement('small');
    r.textContent = e.remindBefore.length ? `เตือนก่อน ${e.remindBefore.join(', ')} นาที` : 'ไม่เตือน';
    what.append(t, r);

    const del = document.createElement('button');
    del.className = 'del';
    del.type = 'button';
    del.title = 'ลบ';
    del.setAttribute('aria-label', `ลบ ${e.title}`);
    del.textContent = '✕';
    del.addEventListener('click', async () => {
      const out = await window.schedule.remove(e.id);
      if (out.error) say(out.error, 'error');
      else say(`ลบ "${e.title}" แล้ว`, 'ok');
      refresh();
    });

    li.append(when, what, del);
    list.append(li);
  }
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const input = {
    title: $('title').value,
    date: $('date').value,
    time: `${$('hour').value}:${$('minute').value}`,
    remindBefore: [...document.querySelectorAll('#remind input:checked')].map((c) => Number(c.value)),
  };
  $('title').setAttribute('aria-invalid', String(!input.title.trim()));
  $('add').disabled = true;
  const out = await window.schedule.add(input);
  $('add').disabled = false;
  if (out.error) {
    say(out.error, 'error');
    return;
  }
  say(`เพิ่ม "${out.event.title}" แล้ว`, 'ok');
  $('title').value = '';
  $('title').focus();
  refresh();
});

$('title').addEventListener('input', () => $('title').removeAttribute('aria-invalid'));
$('open-file').addEventListener('click', () => window.schedule.openFile());
window.schedule.onChanged(refresh);
// The window may stay open past midnight: keep "วันนี้" right.
window.addEventListener('focus', fillDates);

setDefaults();
refresh();
$('title').focus();
