// Focus mode, Windows side: which window is in front, and is it a distracting site in a browser.
// Uses koffi to call user32/kernel32 directly (no PowerShell per poll).

const path = require('path');

let api = null;
function win32() {
  if (api) return api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const RECT = koffi.struct('RECT', { left: 'int', top: 'int', right: 'int', bottom: 'int' });
  api = {
    GetForegroundWindow: user32.func('intptr_t __stdcall GetForegroundWindow()'),
    GetWindowTextW: user32.func('int __stdcall GetWindowTextW(intptr_t hWnd, _Out_ uint16_t *buf, int n)'),
    GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)'),
    GetWindowRect: user32.func('bool __stdcall GetWindowRect(intptr_t hWnd, _Out_ RECT *rect)'),
    IsIconic: user32.func('bool __stdcall IsIconic(intptr_t hWnd)'),
    IsWindow: user32.func('bool __stdcall IsWindow(intptr_t hWnd)'),
    OpenProcess: kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
    QueryFullProcessImageNameW: kernel32.func(
      'bool __stdcall QueryFullProcessImageNameW(intptr_t h, uint32_t flags, _Out_ uint16_t *buf, _Inout_ uint32_t *size)'
    ),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr_t h)'),
    RECT,
  };
  return api;
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const nameCache = new Map(); // pid -> exe name (pids are reused, but rarely within a session)

function exeName(pid) {
  if (nameCache.has(pid)) return nameCache.get(pid);
  const w = win32();
  let name = '';
  const h = w.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  if (h) {
    const buf = Buffer.alloc(2048);
    const size = [1024];
    if (w.QueryFullProcessImageNameW(h, 0, buf, size)) name = path.basename(buf.toString('utf16le', 0, size[0] * 2));
    w.CloseHandle(h);
  }
  nameCache.set(pid, name.toLowerCase());
  return name.toLowerCase();
}

// The window in front: { hwnd, title, exe, pid, rect (physical px), minimized }, or null.
function foreground() {
  return windowInfo(win32().GetForegroundWindow());
}

// The same for any window; null if it no longer exists.
function windowInfo(hwnd) {
  const w = win32();
  if (!hwnd || !w.IsWindow(hwnd)) return null;
  const buf = Buffer.alloc(1024);
  const n = w.GetWindowTextW(hwnd, buf, 512);
  const pidOut = [0];
  w.GetWindowThreadProcessId(hwnd, pidOut);
  const rect = {};
  w.GetWindowRect(hwnd, rect);
  return {
    hwnd,
    title: buf.toString('utf16le', 0, n * 2),
    pid: pidOut[0],
    exe: exeName(pidOut[0]),
    rect,
    minimized: w.IsIconic(hwnd),
  };
}

// Which distracting site (from focus.json) the window shows, or null. Browsers put the page title
// first and their own name last ("Video - YouTube - Google Chrome"), so the site name is matched
// as a whole word anywhere in the title.
function distraction(fg, cfg) {
  if (!fg || fg.minimized || !cfg.browsers.includes(fg.exe)) return null;
  for (const site of cfg.sites) {
    const word = site.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${word}([^\\p{L}\\p{N}]|$)`, 'iu');
    if (re.test(fg.title)) return site.name;
  }
  return null;
}

module.exports = { foreground, windowInfo, distraction };
