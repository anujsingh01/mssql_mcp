// The only bridge between the screen and the Mac: a few named calls, nothing else.
const { contextBridge, ipcRenderer } = require("electron");
const on = (channel) => (fn) => { const h = (_e, m) => fn(m); ipcRenderer.on(channel, h); return () => ipcRenderer.removeListener(channel, h); };
contextBridge.exposeInMainWorld("vaani", {
  people: () => ipcRenderer.invoke("people"),
  languages: () => ipcRenderer.invoke("languages"),
  listenStart: (lang) => ipcRenderer.invoke("listen:start", lang),
  listenStop: () => ipcRenderer.invoke("listen:stop"),
  onListen: on("listen:event"),
  ask: (personId, question, history, lang) => ipcRenderer.invoke("ask", { personId, question, history, lang }),
  cancel: () => ipcRenderer.invoke("ask:cancel"),
  onProgress: on("ask:progress"),
  pins: (personId) => ipcRenderer.invoke("pins:list", personId),
  pinSave: (personId, pin) => ipcRenderer.invoke("pins:save", personId, pin),
  pinRemove: (personId, id) => ipcRenderer.invoke("pins:remove", personId, id),
  share: (text, rect, openTeams) => ipcRenderer.invoke("share", { text, rect, openTeams }),
});
