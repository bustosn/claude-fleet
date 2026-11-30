// What the page can ask of the app: recolour the window buttons to match Fleet's theme, read and change the desktop preferences, and report what needs you.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('fleetDesktop', {
  setTitleBar: (color, symbolColor) => ipcRenderer.send('fleet:titlebar', color, symbolColor),
  getInfo: () => ipcRenderer.invoke('fleet:prefs:get'),
  setPrefs: patch => ipcRenderer.invoke('fleet:prefs:set', patch),
  setBusy: busy => ipcRenderer.send('fleet:busy', !!busy),
  setAttention: (count, badge, alert) => ipcRenderer.send('fleet:attention', count, badge, !!alert),
});
