// Turns the source sprite sheets in assets/ into clean, square-frame sheets in assets/clean/.
//
// The source sheets (walk, call) do not have square frames, so `width / height` gives the wrong
// frame count. This script finds each pose as a group of connected opaque pixels (neighbouring
// poses can overlap column-wise, e.g. one pose's foot under the next pose's plug, so straight
// vertical cuts are not safe), then re-packs every sheet into a single row of CELL x CELL frames,
// so the app can keep using `frames = width / height`.
//
// Each sheet is drawn at a different scale in the source art, so every sheet is scaled so that
// Bolt's standing height (measured on frame 0) is the same across animations, and his feet
// (frame 0's lowest opaque row) sit on the same baseline. One transform per sheet is applied to
// all of its frames, so in-frame motion such as a jump is preserved. Horizontally each pose is
// anchored on the centre of mass of its upper body, so leg swings do not make him wobble.
//
// Source files are never modified.

const path = require('path');
const fs = require('fs');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'assets');
const OUT_DIR = path.join(ROOT, 'assets', 'clean');

const CELL = 96;          // output frame size (px), square
const BOTTOM_MARGIN = 0;  // px between the feet and the bottom of the cell (feet must touch the screen edge)
const ALPHA_MIN = 128;    // pixels above this alpha are "solid" for finding poses
const MAJOR_PART = 0.2;   // a component at least this share of the largest one is a pose
// Animations to build come from sprites.json: assets/<file> -> assets/clean/<file>.
const SPRITES = JSON.parse(fs.readFileSync(path.join(ROOT, 'sprites.json'), 'utf8'));
const SHEETS = Object.values(SPRITES.animations).map((a) => a.file);
// Poses with no feet on the ground ("airborne": true in sprites.json, e.g. dangling while being
// carried) cannot be sized by standing height; they are sized by the lid instead.
const AIRBORNE = new Set(Object.values(SPRITES.animations).filter((a) => a.airborne).map((a) => a.file));
// Per-sheet options from sprites.json, by file name:
//   "frames": N    the sheet has N poses: the N largest pieces are poses, everything else (smoke,
//                  flames, sparks) is attached to the nearest one.
//   "bg": "checker" the art has a light grey checkerboard painted in instead of transparency.
//   "bg": "haze"    the art has a faint semi-transparent white haze around the poses.
//   "unit": px      Bolt's standing height in this source sheet, measured by hand. For sheets where
//                  smoke, flames or an open lid make the automatic measures unreliable.
//   "clip": true    the sheet does not count when sizing Bolt (a glow or a beacon on his head
//                  would otherwise shrink every animation); what sticks out of the cell is cut off.
//   "flight": true  jetpack poses (needs "unit"). Frames keep the art's own up/down motion measured
//                  from the feet of the grounded frame ("ground": "first" or "last"), but never rise
//                  above the top of the cell: the app moves the window for the rest of the climb. A
//                  sheet with no grounded frame has Bolt at the top of the cell. What hangs below the
//                  cell (flames, smoke) is cut off with a soft fade.
const OPTIONS = Object.fromEntries(Object.values(SPRITES.animations).map((a) => [a.file, a]));
const FADE_PX = 14;   // flight sheets: rows at the bottom of the cell that fade out
const FLIGHT_TOP = 1; // flight sheets: highest row the top of the handle may reach

async function loadRaw(file, bg) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { data, width: info.width, height: info.height };
  if (bg === 'checker') removeChecker(img);
  else if (bg === 'haze') removeHaze(img);
  else if (bg) throw new Error(`unknown "bg": ${bg}`);
  return img;
}

// Checkerboard background: light, colourless pixels. Clears every such area that touches the
// border, plus large enclosed ones (the gap between an arm and the body); small light spots inside
// Bolt (metal highlights) stay.
const CHECKER_MIN = 200;  // brightness of the lighter-than-anything-in-Bolt background squares
const CHECKER_SAT = 14;   // max difference between colour channels
const HOLE_MIN_AREA = 600;
function removeChecker(img) {
  const { width: w, height: h, data } = img;
  const isBg = (p) => {
    const r = data[p * 4], g = data[p * 4 + 1], b = data[p * 4 + 2];
    return Math.min(r, g, b) >= CHECKER_MIN && Math.max(r, g, b) - Math.min(r, g, b) <= CHECKER_SAT;
  };
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const region = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !isBg(start)) continue;
    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    region.length = 0;
    let border = false;
    while (sp) {
      const p = stack[--sp];
      region.push(p);
      const x = p % w, y = (p - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      for (const q of [p - 1, p + 1, p - w, p + w]) {
        if (q < 0 || q >= w * h || seen[q]) continue;
        if ((q === p - 1 && x === 0) || (q === p + 1 && x === w - 1)) continue;
        if (isBg(q)) { seen[q] = 1; stack[sp++] = q; }
      }
    }
    if (border || region.length >= HOLE_MIN_AREA) for (const p of region) data[p * 4 + 3] = 0;
  }
}

// Haze: everything below HAZE_LOW alpha goes, and the rest is stretched back to fully opaque.
const HAZE_LOW = 110;
const HAZE_HIGH = 240;
function removeHaze(img) {
  const { data } = img;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i];
    data[i] = a <= HAZE_LOW ? 0 : Math.min(255, Math.round(((a - HAZE_LOW) / (HAZE_HIGH - HAZE_LOW)) * 255));
  }
}

// 8-connected labelling of solid pixels. Returns labels (Int32Array, 0 = none) and components.
function labelComponents(img) {
  const { width: w, height: h, data } = img;
  const labels = new Int32Array(w * h);
  const comps = [];
  const stack = new Int32Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (labels[start] || data[start * 4 + 3] <= ALPHA_MIN) continue;
    const id = comps.length + 1;
    const c = { id, area: 0, left: Infinity, right: -1, top: Infinity, bottom: -1, sumX: 0 };
    let sp = 0;
    stack[sp++] = start;
    labels[start] = id;
    while (sp) {
      const p = stack[--sp];
      const x = p % w, y = (p - x) / w;
      c.area++; c.sumX += x;
      if (x < c.left) c.left = x;
      if (x > c.right) c.right = x;
      if (y < c.top) c.top = y;
      if (y > c.bottom) c.bottom = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (!labels[q] && data[q * 4 + 3] > ALPHA_MIN) { labels[q] = id; stack[sp++] = q; }
        }
      }
    }
    comps.push(c);
  }
  return { labels, comps };
}

// Groups components into poses and returns, per pose, a mask of which component ids belong to it.
function findPoses(img, frames) {
  const { labels, comps } = labelComponents(img);
  const maxArea = Math.max(...comps.map((c) => c.area));
  const majors = (frames
    ? [...comps].sort((a, b) => b.area - a.area).slice(0, frames)
    : comps.filter((c) => c.area >= maxArea * MAJOR_PART)
  ).sort((a, b) => a.left - b.left);
  const owner = new Int32Array(comps.length + 1); // component id -> pose index + 1
  majors.forEach((m, i) => { owner[m.id] = i + 1; });
  // Attach every small piece (sparks, motion lines, a detached plug) to the pose whose
  // horizontal extent is nearest.
  for (const c of comps) {
    if (owner[c.id]) continue;
    const cx = c.sumX / c.area;
    let best = 0, bestD = Infinity;
    majors.forEach((m, i) => {
      const d = cx < m.left ? m.left - cx : cx > m.right ? cx - m.right : 0;
      if (d < bestD) { bestD = d; best = i; }
    });
    owner[c.id] = best + 1;
  }
  return { labels, owner, count: majors.length, majors };
}

// Copies one pose out of the sheet: solid pixels of its components plus the soft anti-aliased
// edge pixels next to them. Everything else (neighbouring poses) is left transparent.
function extractPose(img, labels, owner, poseIdx) {
  const { width: w, height: h, data } = img;
  const mine = (p) => labels[p] && owner[labels[p]] === poseIdx + 1;
  const keep = new Uint8Array(w * h);
  let left = Infinity, right = -1, top = Infinity, bottom = -1;
  const R = 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (data[p * 4 + 3] === 0) continue;
      let ok = mine(p);
      if (!ok && !labels[p]) {
        for (let dy = -R; dy <= R && !ok; dy++) {
          for (let dx = -R; dx <= R && !ok; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx >= 0 && xx < w && yy >= 0 && yy < h) ok = mine(yy * w + xx);
          }
        }
      }
      if (!ok) continue;
      keep[p] = 1;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  const bw = right - left + 1, bh = bottom - top + 1;
  const buf = Buffer.alloc(bw * bh * 4);
  let solidTop = Infinity, solidBottom = -1;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const p = y * w + x;
      if (!keep[p]) continue;
      data.copy(buf, ((y - top) * bw + (x - left)) * 4, p * 4, p * 4 + 4);
      if (data[p * 4 + 3] > ALPHA_MIN) {
        if (y < solidTop) solidTop = y;
        if (y > solidBottom) solidBottom = y;
      }
    }
  }
  // Horizontal anchor: centre of mass of solid pixels in the upper 60% (body and head).
  const cut = solidTop + (solidBottom - solidTop) * 0.6;
  let sx = 0, n = 0;
  for (let y = solidTop; y <= cut; y++) {
    for (let x = left; x <= right; x++) {
      const p = y * w + x;
      if (keep[p] && data[p * 4 + 3] > ALPHA_MIN) { sx += x; n++; }
    }
  }
  // Size reference: the toolbox lid, i.e. the widest unbroken run of solid pixels in the top 35%
  // of the pose. Unlike total height it does not change when the legs swing or dangle.
  const rowRun = new Int32Array(h); // widest solid run per row of the sheet
  for (let y = solidTop; y <= solidBottom; y++) {
    let run = 0;
    for (let x = left; x <= right; x++) {
      const p = y * w + x;
      if (keep[p] && data[p * 4 + 3] > ALPHA_MIN) { run++; if (run > rowRun[y]) rowRun[y] = run; } else run = 0;
    }
  }
  const pose = {
    buf, left, top, width: bw, height: bh,
    solidTop, solidBottom: solidBottom + 1,
    anchorX: sx / n,
    rowRun,
  };
  pose.lidW = lidWidth(pose, solidTop, (solidBottom - solidTop) * 0.35);
  return pose;
}

function lidWidth(pose, from, band) {
  let lid = 0;
  for (let y = Math.round(from); y <= from + band && y < pose.rowRun.length; y++) lid = Math.max(lid, pose.rowRun[y]);
  return lid;
}

// ICO = 6-byte header + one 16-byte entry per image + the images (PNG data is allowed inside).
function buildIco(sizes, pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  pngs.forEach((png, i) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], 0); // width (0 means 256)
    e.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], 1); // height
    e.writeUInt8(0, 2);  // palette colours
    e.writeUInt8(0, 3);  // reserved
    e.writeUInt16LE(1, 4);  // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e);
  });
  return Buffer.concat([header, ...entries, ...pngs]);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Pass 1: find and measure every pose.
  const sheets = {};
  for (const name of SHEETS) {
    const opt = OPTIONS[name];
    const img = await loadRaw(path.join(SRC_DIR, name), opt.bg);
    const { labels, owner, count, majors } = findPoses(img, opt.frames);
    const poses = [];
    for (let i = 0; i < count; i++) {
      const p = extractPose(img, labels, owner, i);
      p.mainTop = majors[i].top; // top of the pose itself, not of motion lines above it
      poses.push(p);
    }
    const f0 = poses[0];
    const standH = f0.solidBottom - f0.solidTop;
    const baseline = f0.solidBottom;
    sheets[name] = {
      poses, standH, lidW: f0.lidW, baseline,
      airborne: AIRBORNE.has(name) || !!opt.flight,
      flight: !!opt.flight,
    };
    console.log(`${name}: ${img.width}x${img.height} -> ${count} frames (frame-0 height ${standH}px, lid ${f0.lidW}px)`);
  }

  // Size unit per sheet: Bolt's standing height. For airborne sheets, the standing height he
  // would have, from the lid width and the average height/lid ratio of the grounded sheets.
  const grounded = Object.entries(sheets).filter(([n, s]) => !s.airborne && !OPTIONS[n].clip).map(([, s]) => s);
  const heightPerLid = grounded.reduce((sum, s) => sum + s.standH / s.lidW, 0) / grounded.length;
  for (const [name, s] of Object.entries(sheets)) {
    if (OPTIONS[name].unit) {
      s.unit = OPTIONS[name].unit;
    } else {
      s.unit = s.airborne ? s.lidW * heightPerLid : s.standH;
    }
    const p = s.poses;
    s.maxUp = Math.max(...p.map((q) => s.baseline - q.top)) / s.unit;
    s.maxDown = Math.max(0, ...p.map((q) => q.top + q.height - s.baseline)) / s.unit;
    s.maxHalfW = Math.max(...p.map((q) => Math.max(q.anchorX - q.left, q.left + q.width - q.anchorX))) / s.unit;
    if (s.airborne) console.log(`${name}: ${s.flight ? 'flight' : 'airborne'}, sized as if standing ${Math.round(s.unit)}px tall`);
  }

  // Largest standing height (shared by all sheets) at which every pose fits in the cell. Flight
  // sheets do not count: they are cut to the cell on purpose.
  let target = Infinity;
  for (const [name, s] of Object.entries(sheets)) {
    if (s.flight || OPTIONS[name].clip) continue;
    target = Math.min(target, (CELL - BOTTOM_MARGIN) / (s.maxUp + s.maxDown), (CELL / 2 - 1) / s.maxHalfW);
  }
  target = Math.floor(target);
  console.log(`Bolt's standing height in output: ${target}px (frame ${CELL}x${CELL})`);

  // Pass 2: render.
  for (const [name, s] of Object.entries(sheets)) {
    const scale = target / s.unit;
    const baselineY = CELL - BOTTOM_MARGIN;
    const composites = [];
    for (let i = 0; i < s.poses.length; i++) {
      const p = s.poses[i];
      const outW = Math.max(1, Math.round(p.width * scale));
      const outH = Math.max(1, Math.round(p.height * scale));
      let input = await sharp(p.buf, { raw: { width: p.width, height: p.height, channels: 4 } })
        .resize(outW, outH, { kernel: 'lanczos3' })
        .png()
        .toBuffer();
      let left = Math.round(i * CELL + CELL / 2 - (p.anchorX - p.left) * scale);
      if (!s.flight) {
        const top = Math.round(baselineY - (s.baseline - p.top) * scale);
        if (OPTIONS[name].clip && top < 0) {
          input = await sharp(input).extract({ left: 0, top: -top, width: outW, height: outH + top }).png().toBuffer();
          composites.push({ input, left: Math.max(i * CELL, left), top: 0 });
          continue;
        }
        composites.push({ input, left: Math.max(i * CELL, left), top: Math.max(0, top) });
        continue;
      }
      // Flight: art position above the grounded frame's feet, kept inside the cell; cut what falls
      // outside it.
      const ground = OPTIONS[name].ground;
      const base = ground === 'first' ? s.poses[0].solidBottom
        : ground === 'last' ? s.poses[s.poses.length - 1].solidBottom : null;
      let top = base === null ? -Infinity : Math.round(baselineY - (base - p.top) * scale);
      const handleY = top + Math.round((p.mainTop - p.top) * scale);
      if (handleY < FLIGHT_TOP) top += FLIGHT_TOP - handleY;
      if (!Number.isFinite(top)) top = FLIGHT_TOP - Math.round((p.mainTop - p.top) * scale);
      const cx0 = Math.max(left, i * CELL), cx1 = Math.min(left + outW, (i + 1) * CELL);
      const cy0 = Math.max(top, 0), cy1 = Math.min(top + outH, CELL);
      input = await sharp(input)
        .extract({ left: cx0 - left, top: cy0 - top, width: cx1 - cx0, height: cy1 - cy0 })
        .png()
        .toBuffer();
      composites.push({ input, left: cx0, top: cy0 });
    }
    const out = path.join(OUT_DIR, name);
    const W = CELL * s.poses.length;
    const { data } = await sharp({
      create: { width: W, height: CELL, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite(composites)
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (s.flight) {
      for (let y = CELL - FADE_PX; y < CELL; y++) {
        const k = (CELL - y) / (FADE_PX + 1);
        for (let x = 0; x < W; x++) data[(y * W + x) * 4 + 3] = Math.round(data[(y * W + x) * 4 + 3] * k);
      }
    }
    await sharp(data, { raw: { width: W, height: CELL, channels: 4 } }).png().toFile(out);
    console.log(`wrote ${path.relative(ROOT, out)} (${W}x${CELL})`);
  }

  // Icons from the reference art (tray: 16/32 and @2x, app: 256/512).
  const refFile = path.join(SRC_DIR, 'robot.png');
  const ref = await loadRaw(refFile);
  const { labels, owner } = findPoses(ref);
  const whole = extractPose(ref, labels, owner.fill(1), 0);
  const side = Math.max(whole.width, whole.height);
  const square = await sharp(whole.buf, { raw: { width: whole.width, height: whole.height, channels: 4 } })
    .extend({
      top: Math.floor((side - whole.height) / 2),
      bottom: Math.ceil((side - whole.height) / 2),
      left: Math.floor((side - whole.width) / 2),
      right: Math.ceil((side - whole.width) / 2),
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
  for (const size of [16, 32, 64, 256, 512]) {
    await sharp(square).resize(size, size, { kernel: 'lanczos3' }).png().toFile(path.join(OUT_DIR, `icon-${size}.png`));
  }
  console.log('wrote icons 16/32/64/256/512');

  // Windows app icon: an .ico holding PNG images at the sizes Windows asks for.
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = [];
  for (const size of icoSizes) pngs.push(await sharp(square).resize(size, size, { kernel: 'lanczos3' }).png().toBuffer());
  const icoFile = path.join(ROOT, 'build', 'icon.ico');
  fs.mkdirSync(path.dirname(icoFile), { recursive: true });
  fs.writeFileSync(icoFile, buildIco(icoSizes, pngs));
  console.log(`wrote ${path.relative(ROOT, icoFile)} (${icoSizes.join('/')})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
