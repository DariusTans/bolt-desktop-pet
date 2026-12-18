// Main process: window, IPC, tray, movement.

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell, powerMonitor } = require('electron');
const {
  createJsonFileSource, createReminderService, describeNext, watchFile, addEvent, removeEvent, formatTime,
} = require('./schedule');
const { createHabitLog, createHourlyAsk } = require('./habits');

const focus = process.platform === 'win32' ? require('./focus') : null;

const SPRITES_PATH = path.join(__dirname, 'sprites.json');
const BUBBLE_ROOM_X = 200; // extra window width around the sprite
const BUBBLE_ROOM_Y = 230; // extra window height above the sprite, for the speech bubble (the hourly question is the tallest)

let win = null;
let tray = null;

// Only one Bolt at a time (e.g. started at login, then opened again by hand).
if (!app.requestSingleInstanceLock()) {
  // The first Bolt gets 'second-instance' and greets; this copy leaves before making any window.
  process.exit(0);
} else {
  app.on('second-instance', () => {
    // Opened again: bring the pet back into view and wave.
    if (win) {
      win.showInactive();
      sendSay('ผมอยู่ตรงนี้ครับ!');
    }
  });
}
if (process.platform === 'win32') app.setAppUserModelId('com.boltpet.desktop');

const state = {
  scale: 2,
  paused: false,
  sound: true, // play the alarm with reminders
  habitAsk: true, // ask every hour what the user is doing
  focus: false, // focus mode: chase Bolt over YouTube / Facebook
  focusCfg: JSON.parse(fs.readFileSync(path.join(__dirname, 'focus.json'), 'utf8')),
  sprites: JSON.parse(fs.readFileSync(SPRITES_PATH, 'utf8')),
  sounds: JSON.parse(fs.readFileSync(path.join(__dirname, 'sounds.json'), 'utf8')),
};

// Sprite frame size (px) = image height; all sheets share it.
let cachedSpriteSize = 0;
function spriteSize() {
  if (!cachedSpriteSize) {
    const first = Object.values(state.sprites.animations)[0];
    const img = nativeImage.createFromPath(path.join(__dirname, state.sprites.dir, first.file));
    cachedSpriteSize = img.getSize().height;
  }
  return cachedSpriteSize;
}

function windowSize() {
  const s = spriteSize() * state.scale;
  return { width: s + BUBBLE_ROOM_X, height: s + BUBBLE_ROOM_Y };
}

function displayFor(bounds) {
  return screen.getDisplayMatching(bounds);
}

// Puts the window so Bolt's feet touch the bottom of the work area (above Dock / Taskbar).
function placeOnFloor(x) {
  const { width, height } = windowSize();
  const current = win ? win.getBounds() : null;
  const area = (current ? displayFor(current) : screen.getPrimaryDisplay()).workArea;
  const left = x === undefined ? Math.round(area.x + (area.width - width) / 2) : x;
  win.setBounds({ x: left, y: area.y + area.height - height, width, height });
}

function createWindow() {
  const { width, height } = windowSize();
  win = new BrowserWindow({
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Reminders play a sound with no click first; Chromium would block that by default.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setAlwaysOnTop(true, 'floating');
  }

  win.setIgnoreMouseEvents(true, { forward: true });
  placeOnFloor();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// ---------- Movement ----------
// The renderer only says start / stop / direction; the main process moves the window on its own
// timer, so there is no IPC per frame. Edges are checked against Bolt's sprite (centred in the
// window), not the window itself, so he walks right up to the screen edge.

const TICKS_PER_SECOND = 30;
const STEP_PX = 2; // per tick, times scale

const walk = { active: false, dir: 1, speed: 1, timer: null, x: 0, lastTime: 0 };

// Window x range that keeps Bolt's sprite inside the work area, and the y that puts his feet on it.
function floorLimits(b) {
  const { width, height } = windowSize();
  const area = displayFor(b).workArea;
  const spritePx = spriteSize() * state.scale;
  const margin = (width - spritePx) / 2; // space between window edge and sprite edge
  return {
    width,
    height,
    minX: area.x - margin,
    maxX: area.x + area.width - spritePx - margin,
    floorY: area.y + area.height - height,
  };
}

// While the cursor is over the window, tell the renderer where it is: Bolt may walk under a
// still cursor, which produces no mousemove, and the click-through state must follow him.
let cursorWasInside = false;
function reportCursor(b) {
  const p = screen.getCursorScreenPoint();
  const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
  if (inside) {
    win.webContents.send('cursor', { x: p.x - b.x, y: p.y - b.y });
  } else if (cursorWasInside) {
    win.webContents.send('cursor', { x: -1, y: -1 }); // he walked away from the cursor
  }
  cursorWasInside = inside;
}

function walkTick() {
  if (!win || win.isDestroyed()) return;
  walk.tickCount = (walk.tickCount || 0) + 1;
  const b = win.getBounds();
  const { width, height, minX, maxX, floorY } = floorLimits(b);

  // Distance comes from real elapsed time, so speed stays at STEP_PX × scale × 30 per second even
  // when the OS timer fires less often (Windows timers are ~15.6 ms grained). x is kept as a
  // float so rounding never accumulates; capped so a stall (e.g. sleep) cannot teleport him.
  const now = Date.now();
  const ticks = Math.min((now - walk.lastTime) / (1000 / TICKS_PER_SECOND), 3);
  walk.lastTime = now;
  if (Math.abs(walk.x - b.x) >= 1) walk.x = b.x; // window was moved by something else
  walk.x += walk.dir * STEP_PX * walk.speed * state.scale * ticks;
  if (walk.x <= minX || walk.x >= maxX) {
    walk.x = Math.min(Math.max(walk.x, minX), maxX);
    walk.dir = -walk.dir;
    win.webContents.send('facing', walk.dir);
  }
  // setBounds (not setPosition) so Windows DPI rounding cannot slowly change the size.
  const next = { x: Math.round(walk.x), y: floorY - Math.round(flight.alt), width, height };
  win.setBounds(next);
  reportCursor(next);
}

function startWalking(dir, speed = 1) {
  walk.dir = dir === -1 ? -1 : 1;
  walk.speed = speed > 0 ? speed : 1;
  walk.active = true;
  walk.lastTime = Date.now();
  if (win) walk.x = win.getBounds().x;
  // 25 ms rather than 33: Windows rounds timers up to ~15.6 ms steps, so 33 ms would fire only
  // ~21 times a second; 25 ms lands near the intended ~30.
  if (!walk.timer) walk.timer = setInterval(walkTick, 25);
}

function stopWalking() {
  walk.active = false;
  clearInterval(walk.timer);
  walk.timer = null;
}

ipcMain.on('walk-start', (_e, dir, speed) => startWalking(dir, speed));

// ---------- Flying ----------
// Bolt flies by walking with the window lifted off the floor by flight.alt (screen px). fly-to
// glides the altitude to a height (sprite px, so it follows the size setting) and reports back.

const flight = { alt: 0, timer: null };

function stopFlyAnim() {
  clearInterval(flight.timer);
  flight.timer = null;
}

ipcMain.on('fly-to', (_e, heightSprite, ms, id) => {
  if (!win) return;
  stopFlyAnim();
  const from = flight.alt;
  const to = Math.max(0, heightSprite) * state.scale;
  const start = Date.now();
  const step = () => {
    const t = ms > 0 ? Math.min((Date.now() - start) / ms, 1) : 1;
    const ease = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // ease in-out
    flight.alt = from + (to - from) * ease;
    if (!walk.active) {
      // Not moving sideways, so walkTick is not placing the window: do it here.
      const b = win.getBounds();
      const { width, height, floorY } = floorLimits(b);
      win.setBounds({ x: b.x, y: floorY - Math.round(flight.alt), width, height });
    }
    if (t >= 1) {
      stopFlyAnim();
      win.webContents.send('fly-arrived', id);
    }
  };
  flight.timer = setInterval(step, 16);
  step();
});
ipcMain.on('walk-stop', () => stopWalking());

// ---------- Click-through and dragging ----------
// The window ignores the mouse (clicks fall through to apps behind it) except while the cursor
// is over Bolt's opaque pixels or the speech bubble; the renderer decides and tells us.

ipcMain.on('set-ignore-mouse', (_e, ignore) => {
  if (!win) return;
  if (process.env.BOLT_DEBUG) console.log('[debug] ignore-mouse', ignore);
  if (ignore) win.setIgnoreMouseEvents(true, { forward: true });
  else win.setIgnoreMouseEvents(false);
});

ipcMain.on('drag-move', (_e, dx, dy) => {
  if (!win) return;
  stopWalking();
  stopFalling();
  stopFlyAnim();
  stopPatrol();
  flight.alt = 0; // picked up mid-flight: he falls back to the floor when let go
  const b = win.getBounds();
  const { width, height } = windowSize();
  win.setBounds({ x: Math.round(b.x + dx), y: Math.round(b.y + dy), width, height });
});

// On release Bolt falls (with gravity) back to the floor of whichever screen he is on.
const GRAVITY = 0.0035; // px per ms²
const fall = { timer: null, vy: 0, last: 0 };

function stopFalling() {
  clearInterval(fall.timer);
  fall.timer = null;
}

ipcMain.on('drag-end', () => {
  if (!win) return;
  if (process.env.BOLT_DEBUG) console.log('[debug] drag-end at', JSON.stringify(win.getBounds()));
  stopFalling();
  const b = win.getBounds();
  const lim = floorLimits(b);
  const x = Math.round(Math.min(Math.max(b.x, lim.minX), lim.maxX));
  fall.vy = 0;
  fall.last = Date.now();
  let y = b.y;
  fall.timer = setInterval(() => {
    const now = Date.now();
    const dt = Math.min(now - fall.last, 50);
    fall.last = now;
    fall.vy += GRAVITY * dt;
    y += fall.vy * dt;
    const { floorY, width, height } = floorLimits({ x, y: Math.round(y), width: b.width, height: b.height });
    if (y >= floorY || b.y > floorY) {
      stopFalling();
      win.setBounds({ x, y: floorY, width, height });
      win.webContents.send('landed');
      if (process.env.BOLT_DEBUG) console.log('[debug] landed at', JSON.stringify(win.getBounds()));
      return;
    }
    win.setBounds({ x, y: Math.round(y), width, height });
  }, 16);
});

// ---------- Settings (scale, paused) ----------
// Kept in the user data folder so they survive restarts.

const SETTINGS_PATH = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_PATH(), 'utf8'));
    if ([1, 2, 3].includes(saved.scale)) state.scale = saved.scale;
    state.paused = saved.paused === true;
    state.sound = saved.sound !== false;
    state.focus = saved.focus === true;
    state.habitAsk = saved.habitAsk !== false;
  } catch {
    // first run or unreadable file: keep defaults
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_PATH()), { recursive: true });
    fs.writeFileSync(SETTINGS_PATH(), JSON.stringify({
      scale: state.scale, paused: state.paused, sound: state.sound, focus: state.focus, habitAsk: state.habitAsk,
    }, null, 2));
  } catch (err) {
    console.error('[Bolt] cannot save settings:', err.message);
  }
}

function publicConfig() {
  return {
    scale: state.scale, paused: state.paused, sound: state.sound, sprites: state.sprites, sounds: state.sounds,
    focus: state.focus, focusCfg: state.focusCfg,
  };
}

function sendConfig() {
  if (win) win.webContents.send('config', publicConfig());
}

// Resize around Bolt: same centre x, feet stay on the floor.
function setScale(scale) {
  if (scale === state.scale) return;
  state.scale = scale;
  saveSettings();
  if (win) {
    const b = win.getBounds();
    const { width, height, minX, maxX, floorY } = floorLimits(b);
    const x = Math.round(Math.min(Math.max(b.x + b.width / 2 - width / 2, minX), maxX));
    win.setBounds({ x, y: floorY, width, height });
  }
  sendConfig();
  refreshMenus();
}

function setSound(on) {
  state.sound = on;
  saveSettings();
  sendConfig();
  refreshMenus();
}

function setHabitAsk(on) {
  state.habitAsk = on;
  saveSettings();
  if (!on && win) win.webContents.send('habit-dismiss', null);
  refreshMenus();
}

function setPaused(paused) {
  state.paused = paused;
  saveSettings();
  sendConfig();
  refreshMenus();
}

// ---------- Focus mode ----------
// Every pollMs: which window is in front? If it is a browser showing a distracting site, the
// renderer is told (focus-alert) and Bolt flies over to circle in front of it (patrol). Our own
// windows (clicking Bolt or his bubble brings them to the front) do not change anything.

const watch = { timer: null, site: null, hwnd: 0, rect: null };

function setFocusAlert(site, fg) {
  if (fg) {
    watch.hwnd = fg.hwnd;
    watch.rect = fg.rect;
  }
  if (site === watch.site) return;
  watch.site = site;
  if (win) win.webContents.send('focus-alert', site);
}

function pollFocus() {
  try {
    let fg = focus.foreground();
    // Bolt's own window (clicked, or handed the front when the browser closed) or nothing in front:
    // judge by the window being guarded instead. Gone, minimised or another tab → alert ends.
    if (!fg || fg.pid === process.pid) {
      if (!watch.site) return;
      fg = focus.windowInfo(watch.hwnd);
      if (!fg) return setFocusAlert(null);
    }
    setFocusAlert(focus.distraction(fg, state.focusCfg), fg);
  } catch (err) {
    console.error('[Bolt] focus:', err.message);
  }
}

function setFocus(on) {
  state.focus = on && !!focus;
  saveSettings();
  clearInterval(watch.timer);
  watch.timer = null;
  if (state.focus) {
    watch.timer = setInterval(pollFocus, state.focusCfg.pollMs || 1500);
    pollFocus();
  } else {
    setFocusAlert(null);
  }
  sendConfig(); // the renderer shows focus mode (headphones, beacon, soldering)
  refreshMenus();
}

// Patrol: Bolt circles in front of the distracting window. The point on the loop moves on its
// own; the window chases it smoothly, so he flies in from wherever he is.
const PATROL_LAP_MS = 5000;
const PATROL_CHASE = 0.08; // share of the distance to the point covered each tick
const PATROL_TOP_CLEAR = 110; // DIP below the top of the browser window kept clear (tabs, address bar)
const patrol = { timer: null, angle: 0, x: 0, y: 0, facing: 0, last: 0 };

function patrolTarget() {
  const d = displayFor(win.getBounds());
  let r = d.workArea;
  if (watch.rect && watch.rect.right > watch.rect.left) {
    const w = watch.rect;
    r = screen.screenToDipRect(null, { x: w.left, y: w.top, width: w.right - w.left, height: w.bottom - w.top });
  }
  // Stay below the tab strip and address bar, so Bolt and his bubble never cover the tab's close
  // button: the user closes the tab, he only nags.
  const top = r.y + PATROL_TOP_CLEAR;
  return {
    cx: r.x + r.width / 2, cy: r.y + r.height / 2, rx: Math.min(r.width * 0.3, 420), ry: Math.min(r.height * 0.25, 200),
    minY: top,
  };
}

function patrolTick() {
  if (!win || win.isDestroyed()) return stopPatrol();
  const now = Date.now();
  const dt = Math.min(now - patrol.last, 50);
  patrol.last = now;
  patrol.angle += (dt / PATROL_LAP_MS) * Math.PI * 2;
  const t = patrolTarget();
  // Sprite centre on the loop; the sprite sits at the bottom centre of the window.
  const { width, height } = windowSize();
  const spritePx = spriteSize() * state.scale;
  const px = t.cx + Math.cos(patrol.angle) * t.rx - width / 2;
  const py = t.cy + Math.sin(patrol.angle * 2) * t.ry * 0.5 - (height - spritePx / 2);
  const dx = (px - patrol.x) * PATROL_CHASE;
  patrol.x += dx;
  patrol.y += (py - patrol.y) * PATROL_CHASE;
  // Keep the sprite on the screen he is on.
  const area = displayFor(win.getBounds()).workArea;
  const margin = (width - spritePx) / 2;
  patrol.x = Math.min(Math.max(patrol.x, area.x - margin), area.x + area.width - spritePx - margin);
  patrol.y = Math.min(Math.max(patrol.y, area.y - (height - spritePx), t.minY), area.y + area.height - height);
  const facing = dx > 0.3 ? 1 : dx < -0.3 ? -1 : patrol.facing;
  if (facing !== patrol.facing) {
    patrol.facing = facing;
    win.webContents.send('facing', facing);
  }
  const next = { x: Math.round(patrol.x), y: Math.round(patrol.y), width, height };
  win.setBounds(next);
  reportCursor(next);
}

function startPatrol() {
  if (!win || patrol.timer) return;
  stopWalking();
  stopFlyAnim();
  const b = win.getBounds();
  patrol.x = b.x;
  patrol.y = b.y;
  patrol.last = Date.now();
  patrol.facing = 0;
  // Start the loop at the point nearest to him, so he does not cross the whole window first.
  const t = patrolTarget();
  patrol.angle = b.x + b.width / 2 < t.cx ? Math.PI : 0;
  win.setAlwaysOnTop(true, 'screen-saver'); // above full-screen video too
  patrol.timer = setInterval(patrolTick, 16);
}

// Stops circling. flight.alt is set to his height above the floor, so fly-to 0 brings him down.
function stopPatrol() {
  if (!patrol.timer) return;
  clearInterval(patrol.timer);
  patrol.timer = null;
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'normal');
    const b = win.getBounds();
    flight.alt = Math.max(0, floorLimits(b).floorY - b.y);
  }
}

ipcMain.on('patrol-start', () => startPatrol());
ipcMain.on('patrol-stop', () => stopPatrol());

// ---------- Calls (speech bubble) ----------

function sendCall(text) {
  if (win) win.webContents.send('call', text);
}

// Something Bolt says that is not a reminder (no call animation, closes by itself).
function sendSay(text) {
  if (win) win.webContents.send('say', text);
}

// ---------- Schedule ----------
// In development: schedule.json in the project. Packaged: the app folder is read-only, so the
// file lives in the user data folder. Either way it is seeded from schedule.sample.json, an empty
// list, when missing.

function resolveSchedulePath() {
  const file = app.isPackaged
    ? path.join(app.getPath('userData'), 'schedule.json')
    : path.join(__dirname, 'schedule.json'); // git-ignored; a fresh clone starts empty
  if (!fs.existsSync(file)) {
    // Seed from an empty list: the development schedule.json holds the developer's own events
    // and is deliberately not shipped.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'schedule.sample.json'), file);
  }
  return file;
}

let SCHEDULE_PATH = null;
let scheduleSource = null;
let reminders = null;
let lastScheduleError = null;

function startSchedule() {
  SCHEDULE_PATH = resolveSchedulePath();
  scheduleSource = createJsonFileSource(SCHEDULE_PATH);
  reminders = createReminderService({
    source: scheduleSource,
    notify: sendCall,
    log: (msg) => console.log('[Bolt] schedule:', msg),
    onError: (err) => {
      console.error('[Bolt] schedule.json:', err.message);
      // Say it once per distinct problem, not on every save while the user is still typing.
      if (err.message !== lastScheduleError) sendSay(`อ่าน schedule.json ไม่ได้ครับ
${err.message}`);
      lastScheduleError = err.message;
    },
    // A good load clears the error, so the same mistake made again later is reported again.
    onLoaded: () => {
      lastScheduleError = null;
      if (scheduleWin && !scheduleWin.isDestroyed()) scheduleWin.webContents.send('schedule:changed');
    },
  });
  reminders.start();
  watchFile(SCHEDULE_PATH, () => reminders.reload());
  // After sleep, check at once (the catch-up rule in schedule.js prevents a burst of old ones).
  powerMonitor.on('resume', () => reminders.check());
  powerMonitor.on('unlock-screen', () => reminders.check());
}

// Left click on Bolt with no bubble open: say what is next.
ipcMain.handle('next-event-text', async () => {
  try {
    return describeNext(await scheduleSource.getEvents());
  } catch (err) {
    return `อ่าน schedule.json ไม่ได้ครับ\n${err.message}`;
  }
});

// ---------- Schedule window (เพิ่มกำหนดการ) ----------

let scheduleWin = null;

function openScheduleWindow() {
  if (scheduleWin && !scheduleWin.isDestroyed()) {
    scheduleWin.show();
    scheduleWin.focus();
    return;
  }
  scheduleWin = openToolWindow({ title: 'กำหนดการ · Bolt', preload: 'preload-schedule.js', page: 'schedule.html' });
  scheduleWin.on('closed', () => { scheduleWin = null; });
}

// A small always-on-top window in Bolt's style (schedule, activity log).
function openToolWindow({ title, preload, page }) {
  const w = new BrowserWindow({
    width: 380,
    height: 600,
    title,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true, // Bolt is always on top; keep this window above him
    show: false,
    backgroundColor: '#fbf6ec',
    icon: path.join(__dirname, 'assets', 'clean', 'icon-256.png'),
    webPreferences: {
      preload: path.join(__dirname, preload),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  w.setMenu(null);
  w.once('ready-to-show', () => {
    w.show();
    if (process.platform === 'darwin') app.focus({ steal: true });
  });
  w.loadFile(path.join(__dirname, 'renderer', page));
  return w;
}

function startOfToday() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

ipcMain.handle('schedule:list', async () => {
  try {
    const now = new Date();
    const events = (await scheduleSource.getEvents())
      .filter((e) => e.start >= now)
      .sort((a, b) => a.start - b.start)
      .map((e) => ({ id: e.id, title: e.title, start: e.start.toISOString(), remindBefore: e.remindBefore }));
    return { events };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('schedule:add', async (_e, input) => {
  try {
    const event = await addEvent(SCHEDULE_PATH, input);
    await reminders.reload(); // don't wait for the watcher: a 3-minutes-away event reminds at once
    const day = event.start.toDateString() === new Date().toDateString()
      ? '' : `${event.start.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })} `;
    sendSay(`จดแล้วครับ! "${event.title}" ${day}${formatTime(event.start)} น.`);
    return { event: { id: event.id, title: event.title, start: event.start.toISOString() } };
  } catch (err) {
    return { error: err instanceof SyntaxError ? `schedule.json มีข้อผิดพลาด แก้ไฟล์ก่อนนะครับ (${err.message})` : err.message };
  }
});

ipcMain.handle('schedule:remove', async (_e, id) => {
  try {
    const removed = await removeEvent(SCHEDULE_PATH, id);
    await reminders.reload();
    return removed ? { ok: true } : { error: 'ไม่พบนัดนี้แล้ว' };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.on('schedule:open-file', () => shell.openPath(SCHEDULE_PATH));

// ---------- Activity log (บันทึกกิจกรรม) ----------
// Every hour Bolt asks what the user is doing; the window edits any hour, including the ones when
// the PC was off. habits.json lives next to schedule.json.

let habitLog = null;
let habitsWin = null;

function askHabit(slot) {
  if (win) win.webContents.send('habit-ask', slot);
}

function startHabits() {
  const hourly = createHourlyAsk({
    ask: askHabit,
    has: (slot) => habitLog.has(slot),
    isEnabled: () => state.habitAsk,
    isAway: () => powerMonitor.getSystemIdleState(3600) === 'locked',
  });
  hourly.start();
  powerMonitor.on('resume', () => hourly.check());
  powerMonitor.on('unlock-screen', () => hourly.check());
}

function openHabitsWindow() {
  if (habitsWin && !habitsWin.isDestroyed()) {
    habitsWin.show();
    habitsWin.focus();
    return;
  }
  habitsWin = openToolWindow({ title: 'บันทึกกิจกรรม · Bolt', preload: 'preload-habits.js', page: 'habits.html' });
  habitsWin.on('closed', () => { habitsWin = null; });
}

function habitsChanged() {
  if (habitsWin && !habitsWin.isDestroyed()) habitsWin.webContents.send('habits:changed');
}

function habitError(err) {
  return { error: err instanceof SyntaxError ? `habits.json มีข้อผิดพลาด แก้ไฟล์ก่อนนะครับ (${err.message})` : err.message };
}

ipcMain.handle('habits:list', async (_e, date) => {
  try {
    return { entries: await habitLog.list(date) };
  } catch (err) {
    return habitError(err);
  }
});

ipcMain.handle('habits:save', async (e, input) => {
  try {
    const entry = await habitLog.save(input);
    habitsChanged();
    // Filled in from the window while Bolt is asking about the same hour: no need to answer twice.
    if (win && e.sender !== win.webContents) win.webContents.send('habit-dismiss', { date: entry.date, hour: entry.hour });
    return { entry };
  } catch (err) {
    return habitError(err);
  }
});

ipcMain.handle('habits:remove', async (_e, slot) => {
  try {
    await habitLog.remove(slot); // already gone is fine: the result is what was asked for
    habitsChanged();
    return { ok: true };
  } catch (err) {
    return habitError(err);
  }
});

// ---------- Menu (tray and right click on Bolt) ----------

function loginItemOptions() {
  // In development the executable is Electron itself, so it needs the app path as an argument.
  if (!app.isPackaged) return { path: process.execPath, args: [app.getAppPath()] };
  // The portable build runs from a temp copy; start the real .exe at login instead.
  if (process.env.PORTABLE_EXECUTABLE_FILE) return { path: process.env.PORTABLE_EXECUTABLE_FILE };
  return {};
}

function buildMenu() {
  const openAtLogin = app.getLoginItemSettings(loginItemOptions()).openAtLogin;
  return Menu.buildFromTemplate([
    { label: 'เพิ่มกำหนดการ…', click: () => openScheduleWindow() },
    { label: 'บันทึกกิจกรรม…', click: () => openHabitsWindow() },
    { label: 'ทดสอบแจ้งเตือน', click: () => sendCall('ทดสอบครับ! อีก 10 นาที มี "คอลกับลูกค้า" นะครับ') },
    { label: 'ทดสอบบิน', click: () => win && win.webContents.send('fly') },
    ...(focus ? [{ label: 'โฟกัสโหมด', type: 'checkbox', checked: state.focus, click: (item) => setFocus(item.checked) }] : []),
    { type: 'separator' },
    {
      label: 'ขนาด',
      submenu: [1, 2, 3].map((n) => ({
        label: `${n}x`, type: 'radio', checked: state.scale === n, click: () => setScale(n),
      })),
    },
    { label: state.paused ? 'เดินต่อ' : 'หยุดเดิน', click: () => setPaused(!state.paused) },
    { label: 'เสียงแจ้งเตือน', type: 'checkbox', checked: state.sound, click: (item) => setSound(item.checked) },
    { label: 'ถามทุกชั่วโมง', type: 'checkbox', checked: state.habitAsk, click: (item) => setHabitAsk(item.checked) },
    { type: 'separator' },
    { label: 'เปิดไฟล์กำหนดการ', click: () => shell.openPath(SCHEDULE_PATH) },
    {
      label: 'เปิดตอนเริ่มเครื่อง',
      type: 'checkbox',
      checked: openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked, ...loginItemOptions() });
        refreshMenus();
      },
    },
    { type: 'separator' },
    { label: 'ออก', click: () => app.quit() },
  ]);
}

function refreshMenus() {
  if (tray) tray.setContextMenu(buildMenu());
}

ipcMain.on('show-menu', () => {
  if (win) buildMenu().popup({ window: win });
});

function createTray() {
  // 16px for normal DPI with a 32px representation for 2x screens.
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'clean', 'icon-16.png'));
  icon.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(path.join(__dirname, 'assets', 'clean', 'icon-32.png')) });
  tray = new Tray(icon);
  tray.setToolTip('Bolt');
  // Windows: a left click on the tray icon opens the menu too (by default only a right click does).
  tray.on('click', () => tray.popUpContextMenu());
  refreshMenus();
}

ipcMain.handle('get-config', () => publicConfig());

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  loadSettings();
  habitLog = createHabitLog(path.join(app.isPackaged ? app.getPath('userData') : __dirname, 'habits.json'));
  createWindow();
  createTray();
});

// Start reminders once the renderer is listening (it loads sprites and fonts first), so a
// reminder that is due at start-up is not lost.
ipcMain.once('renderer-ready', () => {
  startSchedule();
  startHabits();
  if (state.focus) setFocus(true);
});

app.on('window-all-closed', () => app.quit());

// Debug: BOLT_DEBUG=1 logs window placement and saves what the window renders.
if (process.env.BOLT_DEBUG && !app.isPackaged) {
  app.whenReady().then(() => setTimeout(async () => {
    const d = displayFor(win.getBounds());
    console.log('[debug] bounds', JSON.stringify(win.getBounds()), 'workArea', JSON.stringify(d.workArea),
      'scaleFactor', d.scaleFactor, 'visible', win.isVisible(), 'displays', screen.getAllDisplays().length);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(process.env.BOLT_DEBUG_OUT || 'capture.png', img.toPNG());
  }, 3000));
  if (process.env.BOLT_TRACE) app.whenReady().then(() => setInterval(() => {
    if (!win) return;
    const b = win.getBounds();
    console.log('[debug] t', Math.round(process.uptime() * 10) / 10, 'x', b.x, 'y', b.y, 'w', b.width, 'h', b.height,
      'walking', walk.active, 'dir', walk.dir, 'ticks', walk.tickCount);
  }, 500));
}

// Test harness hook (development only): BOLT_TEST=<path to a test module>.
if (process.env.BOLT_TEST && !app.isPackaged) {
  app.whenReady().then(() => {
    require(process.env.BOLT_TEST)({ app, win, sendCall, setFocus, floorLimits, fs, openScheduleWindow, getScheduleWin: () => scheduleWin,
      askHabit, openHabitsWindow, getHabitsWin: () => habitsWin, out: process.env.BOLT_TEST_OUT || '.' });
  });
}
