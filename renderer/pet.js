// Sprite player + state machine for Bolt.

const canvas = document.getElementById('pet');
const ctx = canvas.getContext('2d');

// ---------- Sprite loading ----------

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Cannot load ${src}`));
    img.src = src;
  });
}

// Loads every animation in sprites.json. Frame count comes from the image: width / height.
async function loadSprites(spritesCfg) {
  const anims = {};
  for (const [name, a] of Object.entries(spritesCfg.animations)) {
    const img = await loadImage(`../${spritesCfg.dir}/${a.file}`);
    const frames = img.width / img.height;
    if (!Number.isInteger(frames)) {
      throw new Error(`${a.file} is ${img.width}x${img.height}: width is not a multiple of height`);
    }
    anims[name] = { img, frames, size: img.height, fps: a.fps, loop: a.loop !== false, mask: buildMask(img) };
  }
  return anims;
}

// Which sheet pixels are solid enough to count as "Bolt" for clicks. Read once with getImageData;
// edge pixels with very low alpha (the source art has many) do not count.
const HIT_ALPHA = 128;
function buildMask(img) {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, img.width, img.height).data;
  const mask = new Uint8Array(img.width * img.height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > HIT_ALPHA ? 1 : 0;
  return mask;
}

// ---------- Sprite player ----------

class SpritePlayer {
  constructor(anims) {
    this.anims = anims;
    this.name = null;
    this.frame = 0;
    this.elapsed = 0;
    this.facing = 1; // 1 = right (as drawn), -1 = left (flipped)
    this.scale = 1;
  }

  // onDone is called once when a non-looping animation ("loop": false) finishes its last frame.
  play(name, onDone = null) {
    if (this.name === name && !onDone) return;
    this.name = name;
    this.frame = 0;
    this.elapsed = 0;
    this.onDone = onDone;
  }

  update(dt) {
    const a = this.anims[this.name];
    this.elapsed += dt;
    const frameTime = 1000 / a.fps;
    while (this.elapsed >= frameTime) {
      this.elapsed -= frameTime;
      if (this.frame + 1 < a.frames) {
        this.frame++;
      } else if (a.loop) {
        this.frame = 0;
      } else {
        // Hold the last frame for one frame time, then report done.
        this.elapsed = 0;
        const done = this.onDone;
        this.onDone = null;
        if (done) done();
        break;
      }
    }
  }

  draw() {
    const a = this.anims[this.name];
    const s = a.size;
    const px = s * this.scale;
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, px, px);
    ctx.save();
    if (this.facing < 0) {
      ctx.translate(px, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(a.img, this.frame * s, 0, s, s, 0, 0, px, px);
    ctx.restore();
  }

  // How high the current animation reaches above the floor (any frame, so a jump or sparks
  // never overlap the bubble), in sprite pixels.
  headHeight() {
    this._heights = this._heights || {};
    if (this._heights[this.name] === undefined) {
      const a = this.anims[this.name];
      const w = a.img.width;
      let top = a.size;
      for (let y = 0; y < a.size && top === a.size; y++) {
        for (let x = 0; x < w; x++) if (a.mask[y * w + x]) { top = y; break; }
      }
      this._heights[this.name] = a.size - top;
    }
    return this._heights[this.name];
  }

  // Is the window point (clientX, clientY) on an opaque pixel of the frame being shown?
  hitTest(clientX, clientY) {
    const a = this.anims[this.name];
    if (!a) return false;
    const r = canvas.getBoundingClientRect();
    const lx = clientX - r.left;
    const ly = clientY - r.top;
    if (lx < 0 || ly < 0 || lx >= r.width || ly >= r.height) return false;
    let sx = Math.floor((lx / r.width) * a.size);
    const sy = Math.floor((ly / r.height) * a.size);
    if (this.facing < 0) sx = a.size - 1 - sx;
    return a.mask[sy * a.img.width + this.frame * a.size + sx] === 1;
  }
}

// ---------- State machine ----------
//   walk ⇄ idle                     (random rests)
//   hold                            (walking paused from the menu: stands still)
//   walk / idle / hold → call       (reminder: "call" animation + bubble) → walk
//   walk / idle / hold → talk       (clicked: says what is next, idle animation) → walk
//   any → drag → fall → landing → back to whatever fits (bubble open? call/talk : walk)
//   drag and fall play "pickup" (legs dangling); landing plays once.
//   walk / idle / hold → takeoff → fly → descend → land → back (menu "ทดสอบบิน")
//   takeoff and land play once; fly and descend loop "fly". Dragging cancels a flight.
//   focus mode: distracting site in front → takeoff → guard (circles in front of it, tells the
//   user to close the tab, nags every askAgainSeconds) → site gone → descend → land → back
//   focus mode on → focusOn (puts on headphones, beacon and welding mask, once) → focus (sits and
//   solders, loops, does not walk) … focus mode off → focusEnd (gets up, once) → walk

const REST_CHECK_MS = 5000; // while walking, every 5 s ...
const REST_CHANCE = 0.3;    // ... 30% chance to stop
const REST_MIN_MS = 3000;
const REST_MAX_MS = 7000;

// Focus mode lines.
const askText = (site) => `โฟกัสโหมดนะครับ!\nปิดแท็บ ${site} ก่อนนะ ผมจะวนอยู่ตรงนี้`;
const NAG = [
  (site) => `ยังไม่ปิด ${site} อีกเหรอครับ?\nผมยังบินวนอยู่นะ`,
  (site) => `ปิด ${site} ก่อนแล้วผมจะไปครับ`,
  () => 'ผมรอได้ครับ บินวนสบาย ๆ',
  () => 'ดูต่อก็ได้ แต่ต้องดูผมไปด้วยนะครับ',
  () => 'โฟกัสครับ โฟกัส!',
];
const PRAISE = ['เก่งมากครับ! กลับมาโฟกัสกัน', 'เยี่ยมครับ ลุยงานต่อ!', 'ดีมากครับ ผมไปพักก่อนนะ'];
const pick = (list) => list[Math.floor(Math.random() * list.length)];
let focusCfg = { askAgainSeconds: 30 };

// Flight. Heights are window lift in sprite px; the fly frames already draw Bolt higher in the cell.
const FLY_HEIGHT = 70;
const FLY_SPEED = 1.5;       // × walking speed
const FLY_MS = 6000;         // time spent cruising
const TAKEOFF_LIFT_AT = 400; // ms into the takeoff animation when the window starts to rise
const RISE_MS = 900;
const DESCEND_MS = 1200;

let player = null;

const pet = {
  state: null,
  paused: false,     // "หยุดเดิน" in the menu
  restTimer: null,   // ends an idle rest
  checkTimer: null,  // periodic "should I rest?" roll
  flyTimer: null,    // flight steps
  flyId: 0,          // which fly-to the next "arrived" answers
  onArrived: null,
  alert: null,       // focus mode: name of the distracting site in front, or null
  focusMode: false,  // focus mode is on: Bolt sits and works instead of walking around
  askTimer: null,
  testFlight: false, // the current flight is the menu's "ทดสอบบิน"

  // Glide the window to a height; then() runs when it gets there, unless the state changed.
  flyTo(height, ms, then) {
    const id = ++this.flyId;
    const state = this.state;
    this.onArrived = (got) => {
      if (got === id && this.state === state && then) then();
    };
    window.bolt.flyTo(height, ms, id);
  },

  enter(next) {
    if (this.state === 'guard' && next !== 'guard') window.bolt.patrolStop();
    clearTimeout(this.restTimer);
    this.restTimer = null;
    clearTimeout(this.flyTimer);
    this.flyTimer = null;
    this.onArrived = null;
    this.state = next;

    switch (next) {
      case 'walk':
        player.play('walk');
        window.bolt.walkStart(player.facing);
        break;
      case 'idle': {
        window.bolt.walkStop();
        player.play('idle');
        const ms = REST_MIN_MS + Math.random() * (REST_MAX_MS - REST_MIN_MS);
        this.restTimer = setTimeout(() => this.resume(), ms);
        break;
      }
      case 'focusOn':
        window.bolt.walkStop();
        player.play('focusOn', () => {
          if (this.state !== 'focusOn') return;
          if (this.focusMode || this.alert) this.resume();
          else this.enter('focusEnd'); // switched off while gearing up
        });
        break;
      case 'focus':
        window.bolt.walkStop();
        player.play('focus');
        break;
      case 'focusEnd':
        window.bolt.walkStop();
        player.play('focusEnd', () => {
          if (this.state !== 'focusEnd') return;
          if (this.focusMode && !this.alert) this.enter('focusOn'); // switched back on meanwhile
          else this.resume();
        });
        break;
      case 'hold':
      case 'talk':
        window.bolt.walkStop();
        player.play('idle');
        break;
      case 'call':
        window.bolt.walkStop();
        player.play('call');
        break;
      case 'drag':
      case 'fall':
        window.bolt.walkStop();
        player.play('pickup');
        break;
      case 'landing':
        window.bolt.walkStop();
        player.play('landing', () => {
          if (this.state === 'landing') this.resume();
        });
        break;
      case 'takeoff':
        window.bolt.walkStop();
        player.play('takeoff', () => {
          if (this.state !== 'takeoff') return;
          if (this.alert) this.enter('guard');
          else this.enter(this.testFlight ? 'fly' : 'descend');
        });
        this.flyTimer = setTimeout(() => window.bolt.flyTo(FLY_HEIGHT, RISE_MS, 0), TAKEOFF_LIFT_AT);
        break;
      case 'fly':
        player.play('fly');
        window.bolt.walkStart(player.facing, FLY_SPEED);
        this.flyTimer = setTimeout(() => this.enter('descend'), FLY_MS);
        break;
      case 'descend':
        window.bolt.walkStop();
        player.play('fly');
        this.flyTo(0, DESCEND_MS, () => this.enter('land'));
        break;
      case 'guard':
        window.bolt.walkStop();
        player.play('fly');
        window.bolt.patrolStart();
        this.ask();
        break;
      case 'land':
        this.testFlight = false;
        window.bolt.walkStop();
        player.play('land', () => {
          if (this.state === 'land') this.resume();
        });
        break;
    }
  },

  // Back to the normal life: the open bubble wins, then focus mode, then pause, then walking. In
  // focus mode small talk does not interrupt the work: only a reminder makes him stand up.
  resume() {
    if (this.alert) return this.enter('takeoff');
    const b = bubble.current;
    if (b && (b.kind === 'call' || !this.focusMode)) this.enter(b.kind === 'call' ? 'call' : 'talk');
    else if (this.focusMode) this.enter('focus');
    else this.enter(this.paused ? 'hold' : 'walk');
  },

  // Is Bolt busy with something that must not be interrupted by the bubble's state change?
  get carried() {
    return ['drag', 'fall', 'landing', 'takeoff', 'fly', 'descend', 'land', 'guard', 'focusOn', 'focusEnd']
      .includes(this.state);
  },

  // Menu "ทดสอบบิน": a short flight. Ignored while carried or already flying.
  fly() {
    if (this.carried) return;
    this.testFlight = true;
    this.enter('takeoff');
  },

  // Focus mode: a distracting site came to the front (site name) or went away (null).
  setAlert(site) {
    const had = this.alert;
    this.alert = site;
    if (site && !had) {
      if (this.state === 'fly' || this.state === 'descend') this.enter('guard'); // already airborne
      else if (!this.carried) this.enter('takeoff');
      // drag / fall / landing / takeoff / land: resume() or the takeoff end picks the alert up.
    } else if (site && had && site !== had && this.state === 'guard') {
      bubble.dismissAsk(); // switched from one site to the other: ask about the new one
      this.ask();
    } else if (!site && had) {
      clearTimeout(this.askTimer);
      bubble.dismissAsk();
      if (this.state === 'guard') {
        bubble.push({ kind: 'talk', text: pick(PRAISE) });
        this.enter('descend');
      }
      if (!bubble.current) bubble.showNext(); // an hourly question that waited for the site to go
    }
  },

  // Tells the user to close the site, then nags again every askAgainSeconds (a click closes the
  // bubble, but not for long). The user closes the tab; Bolt only gets in the way.
  ask(again = false) {
    clearTimeout(this.askTimer);
    if (!this.alert || this.state !== 'guard') return;
    bubble.dismissAsk();
    bubble.push({ kind: 'ask', text: again ? pick(NAG)(this.alert) : askText(this.alert) });
    this.askTimer = setTimeout(() => this.ask(true), focusCfg.askAgainSeconds * 1000);
  },

  // Focus mode switched on or off from the menu. Busy (flying, carried, changing gear) → the end of
  // that picks the new mode up through resume().
  setFocusMode(on) {
    if (on === this.focusMode) return;
    this.focusMode = on;
    if (on && !this.carried && this.state !== 'call') this.enter('focusOn');
    else if (!on && this.state === 'focus') this.enter('focusEnd');
  },

  setPaused(paused) {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused && (this.state === 'walk' || this.state === 'idle')) this.enter('hold');
    if (!paused && this.state === 'hold') this.enter('walk');
  },

  // Bubble opened or closed.
  bubbleChanged() {
    if (!this.carried) this.resume();
  },

  // A press and release without dragging. target: 'pet' or 'bubble'.
  async click(target) {
    if (bubble.current) {
      bubble.advance(); // first click: show all text; second: close
      return;
    }
    if (target !== 'pet') return;
    const text = await window.bolt.nextEventText();
    bubble.push({ kind: 'talk', text });
  },

  landed() {
    if (this.state === 'fall') this.enter('landing');
  },

  start(paused, focusMode) {
    this.paused = paused;
    this.focusMode = !!focusMode;
    player.facing = Math.random() < 0.5 ? 1 : -1;
    this.checkTimer = setInterval(() => {
      if (this.state === 'walk' && Math.random() < REST_CHANCE) this.enter('idle');
    }, REST_CHECK_MS);
    if (this.focusMode) this.enter('focusOn'); // show at once that focus mode is still on
    else this.resume();
  },
};

// ---------- Sound ----------
// The alarm plays when a reminder bubble opens and stops when it closes.

const sound = {
  enabled: true,
  alarm: null,

  init(cfg) {
    const c = cfg.sounds && cfg.sounds.call;
    if (c) {
      this.alarm = new Audio(`../${c.file}`);
      this.alarm.volume = Math.min(Math.max(Number(c.volume ?? 1), 0), 1);
      this.alarm.preload = 'auto';
    }
    this.enabled = cfg.sound !== false;
  },

  setEnabled(on) {
    this.enabled = on;
    if (!on) this.stop();
  },

  play() {
    if (!this.enabled || !this.alarm) return;
    this.alarm.currentTime = 0;
    this.alarm.play().catch((err) => console.error('[Bolt] sound:', err.message));
  },

  stop() {
    if (!this.alarm) return;
    this.alarm.pause();
    this.alarm.currentTime = 0;
  },
};

// ---------- Speech bubble ----------
// Items: { kind: 'call' | 'ask' | 'habit' | 'talk', text }. Calls queue up and never overwrite each other; a
// "talk" (answer to a click) is not important, so a call replaces it at once.

const TYPE_MS = 30;           // per character
const CALL_TIMEOUT_MS = 60000;
const TALK_TIMEOUT_MS = 5000; // counted from when the text is fully shown
const HABIT_TIMEOUT_MS = 5 * 60000; // the hourly question gives up after this long untouched
const TAIL_GAP = 14;          // px between Bolt's head and the bubble box (the tail fills it)
const EDGE_PAD = 4;           // keep the bubble this far inside the visible screen

const segmenter = new Intl.Segmenter('th', { granularity: 'grapheme' });

const bubble = {
  el: document.getElementById('bubble'),
  sizer: document.querySelector('#bubble .bubble-sizer'),
  typed: document.querySelector('#bubble .bubble-typed'),
  buttons: document.querySelector('#bubble .bubble-answers'),
  current: null,
  queue: [],
  chars: [],
  shown: 0,
  typeTimer: null,
  closeTimer: null,

  // Kinds: 'call' (reminder), 'ask' (focus-mode nag), 'habit' (hourly question), 'talk' (small
  // talk). A reminder or nag takes over from the hourly question, which comes back afterwards with
  // what was typed; it is never shown while Bolt circles a distracting site. Items may carry
  // buttons: [{ label, action, secondary }]. A 'talk' during focus-mode guard replaces the nag.
  push(item) {
    if (item.kind === 'habit' && pet.alert) {
      this.queue.push(item);
      return;
    }
    if (!this.current) return this.show(item);
    if (this.current.kind === 'habit' && (item.kind === 'call' || item.kind === 'ask')) {
      this.queue.unshift(this.current);
      return this.show(item);
    }
    if (item.kind === 'talk') {
      if (this.current.kind === 'ask' && pet.state === 'guard') return this.show(item);
      return; // already talking; ignore the extra click
    }
    if (this.current.kind === 'talk') return this.show(item); // a reminder beats small talk
    if (item.kind === 'ask' && this.queue.some((q) => q.kind === 'ask')) return;
    // Everything else goes before a waiting hourly question.
    const at = item.kind === 'habit' ? -1 : this.queue.findIndex((q) => q.kind === 'habit');
    this.queue.splice(at < 0 ? this.queue.length : at, 0, item);
  },

  // Focus mode ended: the question is no longer needed, shown or queued.
  dismissAsk() {
    this.queue = this.queue.filter((q) => q.kind !== 'ask');
    if (this.current && this.current.kind === 'ask') this.close();
  },

  // The hourly question is not needed any more: for one hour, or (null) at all.
  dismissHabit(slot) {
    const gone = (q) => q.kind === 'habit' && (!slot || (q.slot.date === slot.date && q.slot.hour === slot.hour));
    this.queue = this.queue.filter((q) => !gone(q));
    if (this.current && gone(this.current)) this.close();
  },

  // Shows the first waiting item that may be shown now. An hourly question that nobody began to
  // answer is dropped once its time is up.
  showNext() {
    this.queue = this.queue.filter((q) => q.kind !== 'habit' || q.draft.text || Date.now() < q.expires);
    const i = this.queue.findIndex((q) => q.kind !== 'habit' || !pet.alert);
    if (i < 0) return false;
    this.show(this.queue.splice(i, 1)[0]);
    return true;
  },

  // A button in the bubble was clicked.
  answer(index) {
    const b = this.current && this.current.buttons && this.current.buttons[index];
    if (!b) return;
    this.close();
    b.action();
  },

  show(item) {
    this.stopTimers();
    this.current = item;
    // Grapheme clusters, not code units: a Thai vowel or tone mark must never appear on its own.
    this.chars = Array.from(segmenter.segment(item.text), (s) => s.segment);
    this.shown = 0;
    this.sizer.textContent = item.text;
    this.typed.textContent = '';
    this.buttons.replaceChildren(...(item.buttons || []).map((b, i) => {
      const el = document.createElement('button');
      el.textContent = b.label;
      el.dataset.index = i;
      if (b.secondary) el.className = 'secondary';
      return el;
    }));
    this.buttons.hidden = !item.buttons;
    habitForm.show(item.kind === 'habit' ? item : null);
    this.el.hidden = false;
    // Restart the pop animation.
    this.el.style.animation = 'none';
    void this.el.offsetWidth;
    this.el.style.animation = '';
    this.place();
    this.typeTimer = setInterval(() => {
      this.shown++;
      this.typed.textContent = this.chars.slice(0, this.shown).join('');
      if (this.shown >= this.chars.length) this.finishTyping();
    }, TYPE_MS);
    if (item.kind === 'call') {
      this.closeTimer = setTimeout(() => this.close(), CALL_TIMEOUT_MS);
      sound.play(); // each reminder rings, including the next one in the queue
    } else {
      sound.stop();
    }
    pet.bubbleChanged();
  },

  get typing() {
    return this.typeTimer !== null;
  },

  finishTyping() {
    clearInterval(this.typeTimer);
    this.typeTimer = null;
    this.shown = this.chars.length;
    this.typed.textContent = this.current.text;
    if (this.current.kind === 'talk') {
      clearTimeout(this.closeTimer);
      this.closeTimer = setTimeout(() => this.close(), TALK_TIMEOUT_MS);
    }
  },

  advance() {
    if (this.typing) this.finishTyping();
    else if (!this.current.buttons && this.current.kind !== 'habit') this.close(); // a question waits for an answer
  },

  close() {
    this.stopTimers();
    sound.stop();
    this.current = null;
    if (this.showNext()) return;
    habitForm.show(null);
    this.el.hidden = true;
    pet.bubbleChanged();
    mouse.recheck(); // the bubble may have been under the cursor
  },

  stopTimers() {
    clearInterval(this.typeTimer);
    clearTimeout(this.closeTimer);
    this.typeTimer = null;
    this.closeTimer = null;
  },

  // Above Bolt's head, centred on him, but shifted to stay on screen (near a screen edge part of
  // the window is off-screen). The tail keeps pointing at Bolt. Called every frame while open.
  place() {
    if (!this.current) return;
    const scale = player.scale;
    this.el.style.bottom = `${(player.headHeight() * scale) + TAIL_GAP}px`;
    const w = this.el.offsetWidth;
    const center = window.innerWidth / 2;
    const visLeft = Math.max(0, window.screen.availLeft - window.screenX);
    const visRight = Math.min(window.innerWidth, window.screen.availLeft + window.screen.availWidth - window.screenX);
    let left = center - w / 2;
    left = Math.min(left, visRight - w - EDGE_PAD);
    left = Math.max(left, visLeft + EDGE_PAD);
    this.el.style.left = `${Math.round(left)}px`;
    const tail = Math.min(Math.max(center - left, 12), w - 12);
    this.el.style.setProperty('--tail-x', `${Math.round(tail)}px`);
  },
};

// ---------- Hourly question (activity log) ----------
// The form inside the bubble. What is typed is kept on the item (item.draft), so it survives a
// reminder taking over the bubble.

const habitForm = {
  el: document.querySelector('#bubble .habit-form'),
  text: document.querySelector('.habit-form input[type="text"]'),
  msg: document.querySelector('.habit-form .habit-msg'),
  save: document.querySelector('.habit-form button[type="submit"]'),
  radios: [],
  item: null,
  timer: null,

  init() {
    this.msg.before(energyPicker());
    this.radios = [...this.el.querySelectorAll('input[type="radio"]')];
    this.el.querySelector('button.secondary').addEventListener('click', () => bubble.close());
    this.el.addEventListener('input', () => {
      if (!this.item) return;
      const picked = this.radios.find((r) => r.checked);
      this.item.draft = { text: this.text.value, energy: picked ? picked.value : null };
      this.item.expires = Date.now() + HABIT_TIMEOUT_MS;
      this.say('');
    });
    this.el.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submit();
    });
  },

  ask(slot) {
    bubble.push({
      kind: 'habit',
      slot,
      text: `ตอนนี้ทำอะไรอยู่ครับ? (${String(slot.hour).padStart(2, '0')}:00)`,
      draft: { text: '', energy: null },
      expires: Date.now() + HABIT_TIMEOUT_MS,
    });
  },

  // Called with the question being shown, or null when the bubble shows something else.
  show(item) {
    clearInterval(this.timer);
    this.item = item;
    this.el.hidden = !item;
    if (!item) return;
    this.text.value = item.draft.text;
    for (const r of this.radios) r.checked = r.value === item.draft.energy;
    this.save.disabled = false;
    this.say('');
    this.timer = setInterval(() => {
      if (!item.draft.text && Date.now() >= item.expires) bubble.close();
    }, 5000);
  },

  say(text) {
    this.msg.textContent = text;
    this.msg.hidden = !text;
  },

  async submit() {
    const item = this.item;
    if (!item || this.save.disabled) return;
    this.save.disabled = true;
    const out = await window.bolt.habitSave({ ...item.slot, ...item.draft });
    if (this.item !== item) {
      // A reminder took the bubble over while saving: the question must not come back.
      if (!out.error) bubble.dismissHabit(item.slot);
      return;
    }
    this.save.disabled = false;
    if (out.error) {
      this.say(out.error);
      return;
    }
    bubble.close();
    bubble.push({ kind: 'talk', text: 'จดแล้วครับ!' });
  },
};

// ---------- Mouse: click-through and dragging ----------
// The window starts click-through (main sets it). While the cursor is over Bolt's solid pixels or
// the speech bubble we take the mouse; everywhere else clicks go to the apps behind.

const DRAG_THRESHOLD = 3; // px of movement before a press counts as a drag, not a click

const mouse = {
  interactive: false,
  lastX: -1, // last known cursor position in the window
  lastY: -1,
  drag: null, // { pointerId, lastX, lastY, startX, startY, moved }

  isOverTarget(clientX, clientY) {
    if (player.hitTest(clientX, clientY)) return true;
    const bubble = document.getElementById('bubble');
    if (bubble && !bubble.hidden) {
      const r = bubble.getBoundingClientRect();
      if (clientX >= r.left && clientX < r.right && clientY >= r.top && clientY < r.bottom) return true;
    }
    return false;
  },

  setInteractive(on) {
    if (on === this.interactive) return;
    this.interactive = on;
    window.bolt.setIgnoreMouse(!on);
    document.body.style.cursor = on ? 'grab' : '';
  },

  update(clientX, clientY) {
    this.lastX = clientX;
    this.lastY = clientY;
    if (this.drag) return; // keep the mouse for the whole drag
    this.setInteractive(this.isOverTarget(clientX, clientY));
  },

  // Something under the cursor changed (bubble closed) without the cursor moving.
  recheck() {
    this.update(this.lastX, this.lastY);
  },

  init() {
    window.addEventListener('pointermove', (e) => {
      if (!this.drag) {
        this.update(e.clientX, e.clientY);
        return;
      }
      const d = this.drag;
      // screenX/Y, not clientX/Y: the window moves under the cursor while dragging.
      const dx = e.screenX - d.lastX;
      const dy = e.screenY - d.lastY;
      d.lastX = e.screenX;
      d.lastY = e.screenY;
      if (!d.moved && Math.hypot(e.screenX - d.startX, e.screenY - d.startY) >= DRAG_THRESHOLD) {
        d.moved = true;
        document.body.style.cursor = 'grabbing';
        pet.enter('drag');
        window.bolt.dragMove(e.screenX - d.startX, e.screenY - d.startY);
      } else if (d.moved && (dx || dy)) {
        window.bolt.dragMove(dx, dy);
      }
    });

    window.addEventListener('pointerdown', (e) => {
      this.update(e.clientX, e.clientY);
      if (e.button !== 0 || !this.isOverTarget(e.clientX, e.clientY)) return;
      if (e.target.closest && e.target.closest('.habit-form')) return; // the form handles its own clicks
      // Pointer capture keeps the events coming if the cursor outruns the window.
      document.body.setPointerCapture(e.pointerId);
      this.drag = {
        pointerId: e.pointerId,
        startX: e.screenX, startY: e.screenY,
        lastX: e.screenX, lastY: e.screenY,
        moved: false,
        onPet: player.hitTest(e.clientX, e.clientY),
        button: e.target.closest ? e.target.closest('.bubble-buttons button') : null,
      };
    });

    const release = (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.pointerId) return;
      this.drag = null;
      if (document.body.hasPointerCapture(e.pointerId)) document.body.releasePointerCapture(e.pointerId);
      if (d.moved) {
        pet.enter('fall');
        window.bolt.dragEnd();
      } else if (d.button) {
        bubble.answer(Number(d.button.dataset.index));
      } else {
        pet.click(d.onPet ? 'pet' : 'bubble');
      }
      this.update(e.clientX, e.clientY);
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);

    // Right click on Bolt or the bubble: the same menu as the tray.
    window.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.isOverTarget(e.clientX, e.clientY)) window.bolt.showMenu();
    });

    // Cursor left the window entirely: nothing of ours is under it.
    document.addEventListener('mouseleave', () => {
      if (!this.drag) this.setInteractive(false);
    });

    // Bolt walked under a still cursor: main reports where the cursor is in the window.
    window.bolt.onCursor((p) => this.update(p.x, p.y));
  },
};

// ---------- Main loop ----------

async function start() {
  const cfg = await window.bolt.getConfig();
  const anims = await loadSprites(cfg.sprites);
  console.log(
    '[Bolt] sprites:',
    Object.entries(anims).map(([n, a]) => `${n}=${a.frames}f@${a.fps}fps`).join(' ')
  );
  player = new SpritePlayer(anims);
  player.scale = cfg.scale;
  window.bolt.onConfig((next) => {
    player.scale = next.scale;
    pet.setPaused(next.paused);
    pet.setFocusMode(next.focus === true);
    sound.setEnabled(next.sound !== false);
  });
  // Main turns Bolt around when he reaches a screen edge.
  window.bolt.onFacing((dir) => {
    player.facing = dir;
  });
  window.bolt.onLanded(() => pet.landed());
  window.bolt.onFly(() => pet.fly());
  if (cfg.focusCfg) focusCfg = cfg.focusCfg;
  window.bolt.onFocusAlert((site) => pet.setAlert(site));
  window.bolt.onFlyArrived((id) => pet.onArrived && pet.onArrived(id));
  window.bolt.onCall((text) => bubble.push({ kind: 'call', text }));
  window.bolt.onSay((text) => bubble.push({ kind: 'talk', text }));
  window.bolt.onHabitAsk((slot) => habitForm.ask(slot));
  window.bolt.onHabitDismiss((slot) => bubble.dismissHabit(slot));
  habitForm.init();
  mouse.init();
  sound.init(cfg);
  await document.fonts.load('14px Kanit'); // so the first bubble is measured with the real font
  pet.start(cfg.paused, cfg.focus === true);
  window.bolt.ready();

  let last = performance.now();
  function tick(now) {
    player.update(now - last);
    last = now;
    player.draw();
    bubble.place();
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

start().catch((err) => console.error('[Bolt]', err));
