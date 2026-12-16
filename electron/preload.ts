// Мост между интерфейсом и главным процессом. Интерфейс получает только эти функции,
// а не доступ к Node.js (contextIsolation + sandbox).
import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "../src/shared/bridge";

const subscribe = (channel: string, cb: (payload: unknown) => void) => {
  const handler = (_event: unknown, payload: unknown) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
};

const bridge: DesktopBridge = {
  platform: process.platform,
  loadData: () => ipcRenderer.invoke("data:load"),
  saveData: (data) => ipcRenderer.invoke("data:save", data),
  onDataChanged: (cb) => subscribe("data:changed", cb),
  fetchMeta: (url) => ipcRenderer.invoke("meta:fetch", url),
  openExternal: (url) => ipcRenderer.invoke("shell:open", url),
  showMainWindow: () => ipcRenderer.invoke("app:showMain"),
  quit: () => ipcRenderer.invoke("app:quit"),
  setTheme: (theme) => ipcRenderer.invoke("window:theme", theme),
  exportData: (json) => ipcRenderer.invoke("data:export", json),
  importData: () => ipcRenderer.invoke("data:import"),
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  revealPath: (kind) => ipcRenderer.invoke("app:reveal", kind),
  tray: {
    hide: () => ipcRenderer.invoke("tray:hide"),
    resize: (height) => ipcRenderer.invoke("tray:resize", height),
    onShown: (cb) => subscribe("tray:shown", () => cb()),
  },
};

contextBridge.exposeInMainWorld("quicktabs", bridge);
