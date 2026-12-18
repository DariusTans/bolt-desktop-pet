<div align="center">

<img src="docs/bolt-fly.gif" width="160" alt="Bolt flying with his jetpack">

# Bolt AI For Make me Focus

**A tiny toolbox robot who lives on your taskbar, reminds you of your meetings,<br>and gets *really* annoying the moment you open YouTube.**

[![Platform](https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white)](#-quick-start)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff69b4)](CONTRIBUTING.md)
[![Offline](https://img.shields.io/badge/100%25-offline-f59e0b)](#-privacy)

[Features](#-features) · [Quick start](#-quick-start) · [Focus Mode](#-focus-mode) · [Customize](#-make-him-yours) · [Contribute](#-contributing) · [ภาษาไทย](#-ภาษาไทย)

</div>

---

## 👋 Meet Bolt

Productivity apps are easy to ignore. A little robot flying circles in front of your face is not.

Bolt walks along the bottom of your screen while you work. When a meeting is coming up, he waves at you with a speech bubble and an alarm. When you turn on **Focus Mode** and drift off to YouTube or Facebook, he fires up his jetpack, flies right over the video and nags you until you close the tab.

<table align="center">
  <tr>
    <td align="center"><img src="docs/bolt-idle.gif" width="128"><br><sub><b>Chilling</b></sub></td>
    <td align="center"><img src="docs/bolt-walk.gif" width="128"><br><sub><b>Patrolling the taskbar</b></sub></td>
    <td align="center"><img src="docs/bolt-call.gif" width="128"><br><sub><b>"Meeting in 10 min!"</b></sub></td>
    <td align="center"><img src="docs/bolt-takeoff.gif" width="128"><br><sub><b>Caught you on YouTube</b></sub></td>
    <td align="center"><img src="docs/bolt-land.gif" width="128"><br><sub><b>Good job, back to work</b></sub></td>
  </tr>
</table>

## ✨ Features

| | |
|---|---|
| 🚶 **Lives on your desktop** | Walks, idles and turns around on top of every window. A transparent, click-through window means he never blocks your clicks, except on Bolt himself. |
| ⏰ **Meeting reminders** | Reminds you 10 and 2 minutes before each event (configurable per event) with a waving animation, a speech bubble and an alarm sound. Woke the PC from sleep? He won't spam you with stale alerts. |
| 🎯 **Focus Mode** | Spots YouTube or Facebook in your browser, flies over it and nags every 30 s until you leave. He never closes anything for you: *you* close the tab. |
| 🖱️ **Pick him up** | Drag Bolt anywhere; let go and he falls back down and lands. Click him to hear your next event. |
| 📅 **Built-in schedule editor** | Add and delete events from a small window, or edit `schedule.json` by hand. It reloads live. |
| 🔥 **Hourly activity log** | Every hour Bolt asks what you are doing and how much energy you have (🔥🔥🔥 peak, 🔥🔥 medium, 🔥 worn out). Right-click → **บันทึกกิจกรรม…** to add or edit any hour, including when the PC was off. |
| 🔒 **Private by design** | No account, no network, no tracking. Everything stays on your PC. |
| 🎨 **Hackable** | Swap the sprite sheets, the sounds, the sites he watches and the browsers he knows, all from JSON files. |

## 🚀 Quick start

> **Requirements:** Windows 10/11 and [Node.js](https://nodejs.org/) 20 or newer.

```bash
git clone https://github.com/<your-username>/bolt-ai-for-make-me-focus.git
cd bolt-ai-for-make-me-focus
npm install
npm start
```

Bolt appears at the bottom of your screen. **Right-click him** (or the tray icon) for the menu.

### Build an installer

```bash
npm run dist:win
```

You get `dist/Bolt-Setup-<version>.exe` (installer) and `dist/Bolt-Portable-<version>.exe` (no install needed).

## 🎯 Focus Mode

Turn it on from the menu: **โฟกัสโหมด** (Focus Mode). The setting is remembered.

```mermaid
flowchart LR
    A[You open YouTube] --> B{Bolt sees the<br>browser window title}
    B --> C[🚀 Takes off]
    C --> D[🔁 Circles over the video<br>+ nags every 30 s]
    D -->|you close the tab<br>or switch away| E[👏 Praises you]
    E --> F[🛬 Lands back on the taskbar]
```

How it works, honestly:

- Every 1.5 s Bolt reads the **title of the window in front** (for example `Lofi beats - YouTube - Google Chrome`). That's all he reads: no screenshots, no browser extension, no history.
- He only reacts when that window belongs to a known browser: Chrome, Edge, Firefox, Brave, Opera, Vivaldi, DuckDuckGo, Arc, Zen, LibreWolf, Waterfox or Floorp.
- He flies in a figure-8 over the window but **always keeps the top 110 px clear**, so the tab strip and its ✕ button stay reachable.
- Minimised the browser? Closed the window? Switched tabs? He notices and lands.

Want him to guard against Reddit, TikTok or X too? Add a line to [`focus.json`](focus.json):

```json
{
  "sites": [
    { "name": "YouTube",  "match": "YouTube" },
    { "name": "Facebook", "match": "Facebook" },
    { "name": "Reddit",   "match": "Reddit" }
  ],
  "browsers": ["chrome.exe", "msedge.exe", "firefox.exe", "duckduckgo.exe"],
  "pollMs": 1500,
  "askAgainSeconds": 30
}
```

`match` is matched as a whole word in the window title, so "YouTube" won't trigger on "MyYouTubeNotes".

## 🛠️ Make him yours

### Your schedule

Use **เพิ่มกำหนดการ…** (Add event…) in the menu, or edit `schedule.json` directly:

```json
[
  { "title": "Call with client", "start": "2026-12-09T14:00:00+07:00", "remindBefore": [10, 2] },
  { "title": "Gym",              "start": "2026-12-09T18:30:00+07:00" }
]
```

`remindBefore` is in minutes and defaults to `[10, 2]`. In development the file sits in the project folder (and is git-ignored). The installed app keeps it in `%APPDATA%\Bolt\`.

### Your own character

Every animation is a horizontal sprite sheet listed in [`sprites.json`](sprites.json):

```json
"walk": { "file": "robot-walk.png", "fps": 10 },
"fly":  { "file": "robot-fly-loop.png", "fps": 10, "frames": 4, "bg": "checker", "flight": true }
```

Drop raw sheets into `assets/`, then run:

```bash
npm run prepare-sprites   # cleans backgrounds, finds each pose, repacks into square frames
npm run readme-art        # rebuilds the GIFs in docs/
```

`prepare-sprites` copes with messy AI-generated or hand-drawn sheets. It removes fake checkerboard or hazy backgrounds, finds each pose even when frames aren't evenly spaced, scales every animation to the same character height and keeps flight frames aligned to the ground.

### Sounds

Point [`sounds.json`](sounds.json) at any `.mp3` and set its volume. Sound can be switched off from the menu.

## 🧭 Project tour

```
main.js              Electron main process: window, walking, flight, patrol, tray menu, focus watch
focus.js             Win32 calls (via koffi): which window is in front, its title, process and position
schedule.js          Loads events and decides which reminders are due (pure, unit-tested)
habits.js            Activity log file and the hourly question (unit-tested)
renderer/pet.js      Sprite player + Bolt's state machine (idle, walk, call, takeoff, guard, land, …)
renderer/            Speech bubble, schedule editor window, Kanit font
scripts/             Sprite cleanup / repacking, README GIF builder
sprites.json         Animations       focus.json   Sites & browsers       sounds.json   Alarm
test/                npm test
```

## 🔒 Privacy

Bolt makes **no network requests**. Focus Mode reads only the foreground window's title, process name and position, keeps nothing and sends nothing. Your schedule and activity log are local JSON files.

## 🗺️ Roadmap (help wanted!)

- [ ] 🍎 macOS and 🐧 Linux support (Focus Mode currently uses Win32)
- [ ] 🌐 English UI and translations (Bolt currently speaks Thai)
- [ ] 🍅 Pomodoro timer: Bolt sits on your clock and cheers on each round
- [ ] 📆 Import events from Google Calendar or Outlook (`.ics`)
- [ ] 🧩 Site lists by time of day ("no YouTube 9:00–17:00")
- [ ] 🤖 More characters and a sprite gallery
- [ ] ⚙️ Settings window instead of editing JSON

Got an idea? [Open an issue](../../issues). Bolt loves new tricks.

## 🤝 Contributing

PRs are very welcome, from typo fixes to new animations. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

```bash
npm test   # run before you open a PR
```

## ⭐ Like Bolt?

If Bolt chased you off YouTube even once, **please give the repo a star ⭐**. It helps other procrastinators find him, and it makes Bolt very happy.

<div align="center"><img src="docs/bolt-call.gif" width="96" alt="Bolt waving"></div>

---

## 🇹🇭 ภาษาไทย

**Bolt** คือหุ่นยนต์กล่องเครื่องมือตัวจิ๋วที่เดินเล่นอยู่บน taskbar ของคุณ

- ⏰ **เตือนนัด** ล่วงหน้า 10 และ 2 นาที พร้อม bubble และเสียงเตือน
- 🎯 **โฟกัสโหมด** ถ้าเปิด YouTube หรือ Facebook อยู่ Bolt จะบินขึ้นไปวนขวาง แล้วบ่นทุก 30 วินาทีจนกว่าคุณจะปิดแท็บเอง Bolt ไม่ปิดอะไรให้ และเว้นแถบแท็บด้านบนไว้ให้กดปิดได้เสมอ
- 🔥 **บันทึกกิจกรรมทุกชั่วโมง** Bolt จะถามว่าทำอะไรอยู่และมีพลังงานแค่ไหน (พีค ปานกลาง อ่อนเพลีย) คลิกขวา → **บันทึกกิจกรรม…** เพื่อเพิ่มหรือแก้ย้อนหลัง
- 🖱️ **ลากไปวางได้** ปล่อยแล้ว Bolt จะตกลงมาลงพื้น คลิกที่ตัวเพื่อดูนัดถัดไป
- 🔒 **ไม่ต่อเน็ต** ไม่เก็บข้อมูล ทุกอย่างอยู่ในเครื่องคุณ

**เริ่มใช้งาน:** `npm install` แล้ว `npm start` จากนั้นคลิกขวาที่ Bolt เพื่อเปิดเมนู

เพิ่มเว็บที่อยากให้ Bolt เฝ้าได้ใน `focus.json` ใครอยากช่วยพัฒนา ส่ง PR มาได้เลย ถ้าชอบ ฝากกด ⭐ ให้ Bolt ด้วยนะครับ

---

<div align="center">
<sub>Code released under the <a href="LICENSE">MIT License</a>. Font: <a href="https://github.com/cadsondemak/kanit">Kanit</a> (SIL Open Font License).</sub>
</div>
