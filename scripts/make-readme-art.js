// Builds the animated previews used by README.md from the cleaned sprite sheets.
// Run after `npm run prepare-sprites`:  npm run readme-art
// Output: docs/bolt-<animation>.gif (2x scale, transparent background).

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs');
const SCALE = 2;
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'sprites.json'), 'utf8'));

// The previews shown in the README, and how many times to repeat a one-shot sheet's last frame
// so the loop pauses before starting over.
const PREVIEWS = { idle: 0, walk: 0, call: 0, fly: 0, takeoff: 6, land: 6 };

async function frames(file) {
  const sheet = sharp(path.join(ROOT, cfg.dir, file));
  const { width, height } = await sheet.metadata();
  const out = [];
  for (let x = 0; x < width; x += height) {
    out.push(await sharp(path.join(ROOT, cfg.dir, file))
      .extract({ left: x, top: 0, width: height, height })
      .resize(height * SCALE, height * SCALE, { kernel: 'lanczos3' })
      .png()
      .toBuffer());
  }
  return out;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, hold] of Object.entries(PREVIEWS)) {
    const a = cfg.animations[name];
    const list = await frames(a.file);
    for (let i = 0; i < hold; i++) list.push(list[list.length - 1]);
    const delay = Math.round(1000 / a.fps);
    const file = path.join(OUT, `bolt-${name}.gif`);
    await sharp(list, { join: { animated: true } })
      .gif({ delay: list.map(() => delay), loop: 0, dither: 0 })
      .toFile(file);
    console.log('wrote', path.relative(ROOT, file), `${list.length} frames`);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
