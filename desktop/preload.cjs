// What the page can ask of the app: recolour the window buttons to match Fleet's theme, read and change the desktop preferences, and report what needs you.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('fleetDesktop', {
  setTitleBar: (color, symbolColor) => ipcRenderer.send('fleet:titlebar', color, symbolColor),
  getInfo: () => ipcRenderer.invoke('fleet:prefs:get'),
  setPrefs: patch => ipcRenderer.invoke('fleet:prefs:set', patch),
  quickHide: () => ipcRenderer.send('fleet:quick:hide'),
  quickDone: (chatId, title) => ipcRenderer.send('fleet:quick:done', chatId, title),
  // The main window's commands from the tray and Quick Entry. Asking for them tells the shell the page is ready.
  onCommand: cb => { const h = (_e, cmd) => cb(cmd); ipcRenderer.on('fleet:command', h); ipcRenderer.send('fleet:command-ready'); return () => ipcRenderer.removeListener('fleet:command', h); },
  onQuickShow: cb => { const h = () => cb(); ipcRenderer.on('fleet:quick-show', h); return () => ipcRenderer.removeListener('fleet:quick-show', h); },
  setBusy: busy => ipcRenderer.send('fleet:busy', !!busy),
  setAttention: (count, badge, alert) => ipcRenderer.send('fleet:attention', count, badge, !!alert),
});
