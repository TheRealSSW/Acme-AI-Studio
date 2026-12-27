const { contextBridge, ipcRenderer } = require("electron");

const bridge = {
  platform: process.platform,
  isElectron: true,
  supportsEmbeddedViews: true,
  supportsStudioBridge: true,
  pickFolder: () => ipcRenderer.invoke("native:pickFolder"),
  pickFile: () => ipcRenderer.invoke("native:pickFile"),
  notify: (opts) => ipcRenderer.invoke("native:notify", opts),
  copySecret: (opts) => ipcRenderer.invoke("native:copySecret", opts),
  openPopout: (opts) => ipcRenderer.invoke("window:openPopout", opts),
  openLayout: (opts) => ipcRenderer.invoke("window:openLayout", opts),
  openExternal: (opts) => ipcRenderer.invoke("native:openExternal", opts),
  closeSelf: () => ipcRenderer.invoke("window:closeSelf"),
  embedSleep: (opts) => ipcRenderer.invoke("embed:sleep", opts),
  saveQuickUnlock: (opts) => ipcRenderer.invoke("vault:saveQuickUnlock", opts),
  getQuickUnlock: () => ipcRenderer.invoke("vault:getQuickUnlock"),
  hasQuickUnlock: () => ipcRenderer.invoke("vault:hasQuickUnlock"),
  clearQuickUnlock: () => ipcRenderer.invoke("vault:clearQuickUnlock"),
  embedShow: (opts) => ipcRenderer.invoke("embed:show", opts),
  embedBounds: (bounds) => ipcRenderer.invoke("embed:bounds", bounds),
  embedHide: (opts) => ipcRenderer.invoke("embed:hide", opts),
  embedNav: (opts) => ipcRenderer.invoke("embed:nav", opts),
  embedSync: (opts) => ipcRenderer.invoke("embed:sync", opts),
  embedSend: (opts) => ipcRenderer.invoke("embed:send", opts),
  embedStop: (opts) => ipcRenderer.invoke("embed:stop", opts),
  embedOpenChat: (opts) => ipcRenderer.invoke("embed:openChat", opts),
  embedNewChat: (opts) => ipcRenderer.invoke("embed:newChat", opts),
  onEmbedState: (callback) => {
    const handler = (_evt, payload) => callback(payload);
    ipcRenderer.on("embed:state", handler);
    return () => ipcRenderer.removeListener("embed:state", handler);
  },
  onEmbedSnapshot: (callback) => {
    const handler = (_evt, payload) => callback(payload);
    ipcRenderer.on("embed:snapshot", handler);
    return () => ipcRenderer.removeListener("embed:snapshot", handler);
  },
  updaterGetState: () => ipcRenderer.invoke("updater:getState"),
  updaterCheck: () => ipcRenderer.invoke("updater:check"),
  updaterDownload: () => ipcRenderer.invoke("updater:download"),
  updaterInstall: () => ipcRenderer.invoke("updater:install"),
  onUpdateStatus: (callback) => {
    const handler = (_evt, payload) => callback(payload);
    ipcRenderer.on("updater:status", handler);
    return () => ipcRenderer.removeListener("updater:status", handler);
  },
};

contextBridge.exposeInMainWorld("acmeDesktop", bridge);
contextBridge.exposeInMainWorld("devflowDesktop", bridge);
