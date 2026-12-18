// The "บันทึกกิจกรรม" window: the 24 hours of one day; click an hour to add, edit or delete it.

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

let day = addDays(new Date(), 0);
let editing = null; // { hour, dirty }
let latest = 0;     // newest refresh; slower older answers are dropped

function say(text, kind = '') {
  $('msg').textContent = text;
  $('msg').className = `msg ${kind}`;
}

// Unsaved typing is never thrown away by a click elsewhere.
function mayLeave() {
  if (!editing || !editing.dirty) return true;
  say(`ช่วง ${pad(editing.hour)}:00 ยังไม่ได้บันทึก กดบันทึกหรือยกเลิกก่อนครับ`, 'error');
  return false;
}

function editorFor(hour, entry) {
  const date = dateStr(day);
  const form = document.createElement('form');
  form.className = 'editor';
  form.autocomplete = 'off';
  const text = document.createElement('input');
  text.type = 'text';
  text.maxLength = 200;
  text.placeholder = 'ทำอะไรอยู่ช่วงนี้';
  text.setAttribute('aria-label', `กิจกรรมช่วง ${pad(hour)}:00`);
  text.value = entry ? entry.text : '';
  const energy = energyPicker();
  if (entry) for (const r of energy.querySelectorAll('input')) r.checked = r.value === entry.energy;

  const finish = (out, done) => {
    if (out.error) {
      say(out.error, 'error');
      return;
    }
    editing = null;
    say(done, 'ok');
    refresh();
  };

  const actions = document.createElement('div');
  actions.className = 'actions';
  const button = (label, type, onClick) => {
    const b = document.createElement('button');
    b.type = type;
    b.textContent = label;
    if (onClick) b.addEventListener('click', onClick);
    actions.append(b);
    return b;
  };
  const save = button('บันทึก', 'submit');
  if (entry) {
    button('ลบ', 'button', async () => finish(await window.habits.remove({ date, hour }), `ลบช่วง ${pad(hour)}:00 แล้ว`));
  }
  button('ยกเลิก', 'button', () => {
    editing = null;
    say('');
    refresh();
  });

  form.addEventListener('input', () => { editing.dirty = true; });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const picked = energy.querySelector('input:checked');
    save.disabled = true;
    const out = await window.habits.save({ date, hour, text: text.value, energy: picked && picked.value });
    save.disabled = false;
    finish(out, `บันทึกช่วง ${pad(hour)}:00 แล้ว`);
  });
  form.append(text, energy, actions);
  return form;
}

function rowFor(hour, entry, { now, isToday }) {
  const li = document.createElement('li');
  if (isToday && hour === now.getHours()) li.className = 'now';
  const slot = document.createElement('button');
  slot.type = 'button';
  slot.className = 'slot';
  slot.disabled = isToday && hour > now.getHours();
  const time = document.createElement('time');
  time.textContent = `${pad(hour)}:00`;
  const text = document.createElement('span');
  text.className = entry ? 'text' : 'text none';
  text.textContent = entry ? entry.text : slot.disabled ? '' : '+ เพิ่ม';
  slot.append(time, text);
  const level = entry && ENERGY_LEVELS.find((l) => l.value === entry.energy);
  if (level) {
    const icons = flameIcons(level.flames);
    icons.title = level.label;
    icons.setAttribute('role', 'img');
    icons.setAttribute('aria-label', `พลังงาน: ${level.label}`);
    slot.append(icons);
  }
  slot.addEventListener('click', () => {
    if (!mayLeave()) return;
    editing = editing && editing.hour === hour ? null : { hour, dirty: false };
    say('');
    refresh();
  });
  li.append(slot);
  if (editing && editing.hour === hour) li.append(editorFor(hour, entry));
  return li;
}

async function refresh({ toNow = false } = {}) {
  const id = ++latest;
  const date = dateStr(day);
  const res = await window.habits.list(date);
  if (id !== latest) return;
  if (res.error) say(res.error, 'error');

  const now = new Date();
  const today = dateStr(now);
  const isToday = date === today;
  const label = day.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  $('day').textContent = isToday ? `วันนี้ · ${label}` : label;
  $('next').disabled = date >= today;
  $('today').disabled = isToday;

  const byHour = new Map((res.entries || []).map((e) => [e.hour, e]));
  const list = $('hours');
  const scroll = list.scrollTop;
  const rows = Array.from({ length: 24 }, (_, hour) => rowFor(hour, byHour.get(hour), { now, isToday }));
  list.replaceChildren(...rows);
  list.scrollTop = scroll;
  if (toNow) rows[Math.max(0, now.getHours() - 4)].scrollIntoView({ block: 'start' });
  const open = list.querySelector('.editor');
  if (open) {
    open.scrollIntoView({ block: 'nearest' });
    open.querySelector('input').focus();
  }
}

function go(to) {
  if (!mayLeave()) return;
  editing = null;
  day = to;
  say('');
  refresh({ toNow: dateStr(to) === dateStr(new Date()) });
}

$('prev').addEventListener('click', () => go(addDays(day, -1)));
$('next').addEventListener('click', () => go(addDays(day, 1)));
$('today').addEventListener('click', () => go(addDays(new Date(), 0)));

// Saved from Bolt's bubble, or the clock moved on while the window was open. An open editor is
// left alone; the list catches up when it closes.
const catchUp = () => { if (!editing) refresh(); };
window.habits.onChanged(catchUp);
window.addEventListener('focus', catchUp);

refresh({ toNow: true });
