// Fleet's desktop window. The server keeps running on its own (logon task / launch agent, `npm run ship`, restarts);
// this app is only a window onto it, so closing or updating the app never ends a chat. If the server is down when the
// app opens, it starts the logon task and shows a waiting page until the server answers.
const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, powerMonitor, powerSaveBlocker, screen, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const base = new URL(process.env.FLEET_URL || 'http://127.0.0.1:7777/');
const isWin = process.platform === 'win32', isMac = process.platform === 'darwin';
const stateFile = path.join(app.getPath('userData'), 'window.json');
let win = null, quick = null, tray = null, quitting = false, hotkeyError = '', pendingCommand = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showMain());
// The page checks this to fit its title bar around the window buttons.
app.userAgentFallback = `${app.userAgentFallback} FleetDesktop/${app.getVersion()}`;

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const readState = () => readJson(stateFile);

// What Settings > Desktop app edits (and the zoom level, which the shortcuts below change). Kept here, not in fleet.config.json, because the shell needs it before the page has loaded.
const prefsFile = path.join(app.getPath('userData'), 'prefs.json');
const BOOLS = ['flash', 'badge', 'keepAwake', 'keepAwakeBattery', 'tray', 'closeToTray'];
const prefs = { flash: true, badge: true, keepAwake: true, keepAwakeBattery: true, tray: true, closeToTray: false, hotkey: 'Ctrl+Alt+Space', zoom: 0, ...readJson(prefsFile) };
const savePrefs = () => { try { fs.writeFileSync(prefsFile, JSON.stringify(prefs)); } catch {} };
const prefsInfo = () => {
  let onBattery = null;
  try { onBattery = powerMonitor.isOnBatteryPower(); } catch {}
  return { prefs: { ...prefs }, version: app.getVersion(), platform: process.platform, onBattery, hotkeyError };
};
function saveState() {
  if (!win || win.isDestroyed()) return;
  try { fs.writeFileSync(stateFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {}
}

const serverUp = () => fetch(new URL('/api/config', base), { signal: AbortSignal.timeout(2000) }).then(r => r.ok, () => false);
// The same thing `npm run restart` ends with: start the logon task, or kick the launch agent on a Mac.
function startServer() {
  if (isWin) execFile('schtasks', ['/Run', '/TN', 'ClaudeFleet'], { windowsHide: true }, () => {});
  else if (process.platform === 'darwin') execFile('launchctl', ['kickstart', `gui/${process.getuid()}/com.fleet`], () => {});
}

async function load() {
  if (await serverUp()) return win.loadURL(base.href);
  startServer();
  await win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: base.href } });
  for (let i = 0; i < 600 && !win.isDestroyed(); i++) {
    await new Promise(r => setTimeout(r, 2000));
    if (await serverUp()) return win.isDestroyed() ? undefined : win.loadURL(base.href);
  }
}

// The menu bar is hidden, so the window's own shortcuts are caught here: Ctrl+= / Ctrl+- / Ctrl+0 zoom (remembered), F11 full screen,
// and Ctrl+Shift+I developer tools only when started with --devtools or FLEET_DEVTOOLS=1.
const devtools = process.argv.includes('--devtools') || process.env.FLEET_DEVTOOLS === '1';
function windowKeys(wc) {
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const mod = (isMac ? input.meta : input.control) && !input.alt, k = input.key;
    const zoom = level => {
      e.preventDefault();
      prefs.zoom = Math.max(-3, Math.min(5, level)); savePrefs();
      for (const w of BrowserWindow.getAllWindows()) if (w !== quick) w.webContents.setZoomLevel(prefs.zoom);
    };
    if (mod && (k === '=' || k === '+')) zoom(prefs.zoom + 0.5);
    else if (mod && (k === '-' || k === '_')) zoom(prefs.zoom - 0.5);
    else if (mod && k === '0') zoom(0);
    else if (k === 'F11') { e.preventDefault(); const w = BrowserWindow.fromWebContents(wc); if (w) w.setFullScreen(!w.isFullScreen()); }
    else if (devtools && mod && input.shift && k.toLowerCase() === 'i') { e.preventDefault(); wc.toggleDevTools(); }
  });
}

function createWindow() {
  const s = readState();
  win = new BrowserWindow({
    x: s.x, y: s.y, width: s.width || 1440, height: s.height || 900, minWidth: 720, minHeight: 480,
    title: 'Fleet', backgroundColor: '#090b0e', show: false, autoHideMenuBar: false,
    // Windows: Fleet's own title bar is the window's title bar, with the system buttons drawn over its right end.
    ...(isWin ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#0f1216', symbolColor: '#eceef3', height: 43 } } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  if (s.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('focus', () => win.flashFrame(false));
  // With the tray icon and "close to tray", closing hides the window; the server and the chats carry on regardless.
  win.on('close', e => { if (!quitting && prefs.closeToTray && tray) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => { if (quick && !quick.isDestroyed()) quick.destroy(); });
  for (const ev of ['resize', 'move', 'close']) win.on(ev, saveState);

  // Fleet's own pages stay in the app; every other link opens in the default browser.
  const ours = url => { try { return new URL(url).origin === base.origin; } catch { return false; } };
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ours(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: false, backgroundColor: '#090b0e' } };
    if (/^(https?|mailto):/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // A popped-out tab: its own window, with the menu bar kept hidden like the main one's.
  win.webContents.on('did-create-window', child => child.setMenuBarVisibility(false));
  win.webContents.on('will-navigate', (e, url) => {
    if (ours(url) || url.startsWith('file:')) return;
    e.preventDefault();
    if (/^(https?|mailto):/.test(url)) shell.openExternal(url);
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r'))) load();
  });
  windowKeys(win.webContents);
  win.webContents.on('did-finish-load', () => win.webContents.setZoomLevel(prefs.zoom));
  win.webContents.on('did-create-window', child => windowKeys(child.webContents));
  load();
}

ipcMain.on('fleet:titlebar', (_e, color, symbolColor) => {
  if (isWin && win && !win.isDestroyed() && /^#[0-9a-f]{6}$/i.test(color) && /^#[0-9a-f]{6}$/i.test(symbolColor)) win.setTitleBarOverlay({ color, symbolColor });
});

ipcMain.handle('fleet:prefs:get', () => prefsInfo());
ipcMain.handle('fleet:prefs:set', (_e, patch) => {
  for (const [k, v] of Object.entries(patch || {})) if (BOOLS.includes(k) && typeof v === 'boolean') prefs[k] = v;
  if (typeof patch?.hotkey === 'string' && patch.hotkey.length <= 40 && /^[\w+`=,./;'\[\]\\-]*$/.test(patch.hotkey)) prefs.hotkey = patch.hotkey;
  savePrefs();
  applyAttention(); syncAwake(); syncTray(); syncHotkey();
  return prefsInfo();
});

// The page counts what needs you and says so; the shell shows it on the taskbar: a number over the icon (Windows overlay, Mac and Linux badge),
// and the frame flashing when the count went up while the window is not focused.
let attention = 0, attentionBadge = null;
function applyAttention() {
  const n = prefs.badge ? attention : 0;
  if (isWin) { if (win && !win.isDestroyed()) win.setOverlayIcon(n && attentionBadge ? attentionBadge : null, n ? `${n} need you` : ''); }
  else app.setBadgeCount(n);
}
ipcMain.on('fleet:attention', (e, count, badge, alert) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
  attention = Math.max(0, Math.min(999, Math.floor(Number(count)) || 0));
  attentionBadge = typeof badge === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]{1,40000}$/.test(badge) ? nativeImage.createFromDataURL(badge) : null;
  applyAttention();
  if (alert && attention && prefs.flash && !win.isFocused()) win.flashFrame(true);
});

// Keep awake: while any chat is running the computer is kept from sleeping (the screen may still turn off), optionally only on mains power.
let busy = false, blocker = null;
function syncAwake() {
  let want = busy && prefs.keepAwake;
  if (want && !prefs.keepAwakeBattery) { try { want = !powerMonitor.isOnBatteryPower(); } catch {} }
  if (want && blocker == null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  else if (!want && blocker != null) { powerSaveBlocker.stop(blocker); blocker = null; }
}
ipcMain.on('fleet:busy', (e, on) => { if (win && !win.isDestroyed() && e.sender === win.webContents) { busy = !!on; syncAwake(); } });

// Tray, Quick Entry and the main window coming forward. A command for the page (open a chat, New chat) waits until the page has loaded and asked for it.
function showMain() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}
function command(cmd) {
  pendingCommand = cmd;
  showMain();
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) flushCommand();
}
function flushCommand() { if (pendingCommand && win && !win.isDestroyed()) { win.webContents.send('fleet:command', pendingCommand); pendingCommand = null; } }
ipcMain.on('fleet:command-ready', e => { if (win && !win.isDestroyed() && e.sender === win.webContents) flushCommand(); });

function syncTray() {
  if (!prefs.tray) { if (tray) { tray.destroy(); tray = null; } return; }
  if (tray) return;
  const img = nativeImage.createFromPath(path.join(__dirname, 'tray.png'));
  if (img.isEmpty()) return;
  tray = new Tray(img.resize({ width: isMac ? 18 : 16, height: isMac ? 18 : 16 }));
  tray.setToolTip('Fleet');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show Fleet', click: () => showMain() },
    { label: 'New chat', click: () => command({ type: 'new-chat' }) },
    { label: 'Quick Entry', click: () => showQuick() },
    { type: 'separator' },
    { label: 'Quit Fleet', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => showMain());
}

// Quick Entry: a small frameless window on top of everything, opened by the global shortcut. It is the app's own ?quick page, so it uses the same API;
// starting a chat there hands the new chat to the main window.
let quickReady = false;
function quickWindow() {
  if (quick && !quick.isDestroyed()) return quick;
  quickReady = false;
  quick = new BrowserWindow({
    width: 640, height: 330, frame: false, alwaysOnTop: true, skipTaskbar: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, show: false,
    title: 'Fleet Quick Entry', backgroundColor: '#0f1216', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  quick.setMenuBarVisibility(false);
  quick.on('blur', () => { if (quick && !quick.isDestroyed() && quick.isVisible()) quick.hide(); });
  quick.webContents.setWindowOpenHandler(({ url }) => { if (/^(https?|mailto):/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  quick.webContents.on('will-navigate', e => e.preventDefault());
  quick.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); quick.hide(); } });
  quick.webContents.on('did-finish-load', () => { quickReady = true; });
  quick.webContents.on('did-fail-load', () => { quickReady = false; });
  quick.loadURL(new URL('?quick', base).href);
  return quick;
}
function showQuick() {
  const q = quickWindow();
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, [w] = q.getSize();
  q.setPosition(Math.round(area.x + (area.width - w) / 2), Math.round(area.y + area.height * 0.2));
  if (!quickReady && !q.webContents.isLoading()) q.loadURL(new URL('?quick', base).href);
  q.show(); q.focus();
  q.webContents.send('fleet:quick-show');
}
function syncHotkey() {
  globalShortcut.unregisterAll();
  hotkeyError = '';
  if (!prefs.hotkey) return;
  try {
    const ok = globalShortcut.register(prefs.hotkey, () => { quick && !quick.isDestroyed() && quick.isVisible() ? quick.hide() : showQuick(); });
    if (!ok) hotkeyError = `${prefs.hotkey} is already used by another app.`;
  } catch { hotkeyError = `${prefs.hotkey} is not a valid shortcut.`; }
}
ipcMain.on('fleet:quick:hide', e => { if (quick && !quick.isDestroyed() && e.sender === quick.webContents) quick.hide(); });
ipcMain.on('fleet:quick:done', (e, chatId, title) => {
  if (!quick || quick.isDestroyed() || e.sender !== quick.webContents || typeof chatId !== 'string' || chatId.length > 80) return;
  quick.hide();
  command({ type: 'chat', chatId, title: String(title || '').slice(0, 120) });
});

// Windows and Linux: Edit roles only, so copy, paste and undo keep their shortcuts while the default menu's Alt mnemonics (Alt+W, Alt+V, ...)
// no longer reach for a menu bar; the window keeps the bar hidden even when Alt is pressed. A Mac keeps its default menu, which owns Cmd+Q.
const editMenu = () => isMac || Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }]));

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.whenReady().then(() => { editMenu(); createWindow(); syncTray(); syncHotkey(); for (const ev of ['on-battery', 'on-ac']) powerMonitor.on(ev, syncAwake); });
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
