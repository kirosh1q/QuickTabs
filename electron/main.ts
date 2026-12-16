import { app, BrowserWindow, dialog, Menu, Tray, ipcMain, nativeImage, screen, session, shell, type IpcMainInvokeEvent, type Rectangle } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fetchSiteMeta, SiteMetaError } from "../src/core";
import { defaultData, MAX_DATA_BYTES, normalizeData, type AppData } from "../src/shared/model";
import { isOwnUrl as isOwnPage } from "../src/shared/ownUrl";
import { pathToFileURL } from "node:url";
import type { AppInfo, ExchangeResult, MetaResult } from "../src/shared/bridge";
import { placePopup } from "../src/shared/trayPlacement";

const DEV_URL = process.env.VITE_DEV_SERVER_URL; // задаётся скриптом dev:desktop
const ALLOW_PRIVATE = process.env.QUICKTABS_ALLOW_PRIVATE === "1";
const POPUP_WIDTH = 320;
const POPUP_MIN_HEIGHT = 130;
const POPUP_MAX_HEIGHT = 460;
const TITLEBAR_HEIGHT = 55; // высота шапки (56) минус 1 px её нижней границы, чтобы граница не обрывалась у кнопок окна
// Цвета полосы с кнопками окна (свернуть/развернуть/закрыть) для каждой темы: как у шапки интерфейса.
const TITLEBAR = {
  dark: { color: "#1a1d27", symbolColor: "#e8eaed" },
  light: { color: "#ffffff", symbolColor: "#1a1d27" },
} as const;

if (process.env.QUICKTABS_USER_DATA) app.setPath("userData", process.env.QUICKTABS_USER_DATA);
app.setAppUserModelId("com.quicktabs.app");

let mainWindow: BrowserWindow | null = null;
let popup: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let trayBounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
let popupHeight = 360;
let popupHiddenAt = 0;

// ---------- данные: один файл в папке приложения ----------

const dataFile = () => path.join(app.getPath("userData"), "quicktabs.json");
let current: AppData = defaultData();

function loadFromDisk(): AppData {
  try {
    return normalizeData(JSON.parse(fs.readFileSync(dataFile(), "utf8")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return defaultData();
    // Файл повреждён: откладываем его в сторону, а не затираем, и начинаем с чистых данных.
    try {
      fs.renameSync(dataFile(), dataFile().replace(/\.json$/, `.corrupt-${Date.now()}.json`));
    } catch { /* не вышло переименовать: ничего страшного */ }
    return defaultData();
  }
}

function writeFileAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file); // запись целиком или никак: при сбое старый файл остаётся
}

// ---------- обмен файлами: папки импорта и экспорта запоминаются ----------

const MAX_EXCHANGE_BYTES = 25 * 1024 * 1024;
// Только для отладки (не работает в собранной версии): подставить файл вместо окна выбора.
const TEST_EXPORT = app.isPackaged ? undefined : process.env.QUICKTABS_TEST_EXPORT_FILE;
const TEST_IMPORT = app.isPackaged ? undefined : process.env.QUICKTABS_TEST_IMPORT_FILE;

interface UiState { exportDir?: string; importDir?: string }
const stateFile = () => path.join(app.getPath("userData"), "ui-state.json");

function readUiState(): UiState {
  try {
    const r = JSON.parse(fs.readFileSync(stateFile(), "utf8")) as Record<string, unknown>;
    const dir = (v: unknown) => (typeof v === "string" && path.isAbsolute(v) ? v : undefined);
    return { exportDir: dir(r.exportDir), importDir: dir(r.importDir) };
  } catch {
    return {};
  }
}
const writeUiState = (s: UiState) => {
  try { writeFileAtomic(stateFile(), JSON.stringify(s, null, 2)); } catch { /* не критично */ }
};
const defaultExchangeDir = () => path.join(app.getPath("documents"), "QuickTabs");
function exchangeDirs(): { exportDir: string; importDir: string } {
  const s = readUiState();
  return { exportDir: s.exportDir ?? defaultExchangeDir(), importDir: s.importDir ?? defaultExchangeDir() };
}

// ---------- безопасность ----------

/** Команды принимаем только от наших собственных окон. */
function fromOurWindow(e: IpcMainInvokeEvent): boolean {
  const w = BrowserWindow.fromWebContents(e.sender);
  return w !== null && (w === mainWindow || w === popup);
}

/** Во внешнем браузере открываем только http(s). */
function openExternalSafe(url: unknown): void {
  if (typeof url !== "string") return;
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") void shell.openExternal(u.href);
  } catch { /* некорректный адрес игнорируем */ }
}

// Своя страница: адрес dev-сервера (по происхождению, а не по началу строки) или файл внутри папки dist.
const isOwnUrl = (url: string) =>
  isOwnPage(url, DEV_URL ? { devUrl: DEV_URL } : { distDirUrl: pathToFileURL(path.join(__dirname, "..", "dist")).href });

function lockDown(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!isOwnUrl(url)) {
      event.preventDefault();
      openExternalSafe(url);
    }
  });
}

// ---------- окна ----------

const assetPath = (name: string) => path.join(app.getAppPath(), "assets", name);

function loadPage(win: BrowserWindow, page: "index.html" | "tray.html"): void {
  if (DEV_URL) void win.loadURL(`${DEV_URL}/${page}`);
  else void win.loadFile(path.join(__dirname, "..", "dist", page));
}

const webPreferences = () => ({
  preload: path.join(__dirname, "preload.cjs"),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  spellcheck: false, // встроенная проверка орфографии скачивает словари с серверов Google: приложению это не нужно
});

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180, height: 760, minWidth: 720, minHeight: 480, show: false,
    backgroundColor: "#0f1117", title: "QuickTabs", icon: assetPath("icon.png"), autoHideMenuBar: true,
    // Свой заголовок: системная рамка скрыта, шапка интерфейса служит заголовком, а кнопки окна остаются системными.
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const }
      : { titleBarStyle: "hidden" as const, titleBarOverlay: { ...TITLEBAR.dark, height: TITLEBAR_HEIGHT } }),
    webPreferences: webPreferences(),
  });
  lockDown(mainWindow);
  loadPage(mainWindow, "index.html");
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  // Крестик убирает окно в трей, приложение продолжает работать. Полный выход: кнопка «Закрыть» в панели трея.
  mainWindow.on("close", (e) => {
    if (!quitting && tray) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
}

function showMainWindow(): void {
  hidePopup();
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

function createPopup(): void {
  popup = new BrowserWindow({
    width: POPUP_WIDTH, height: popupHeight, show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    backgroundColor: "#1a1d27", webPreferences: webPreferences(),
  });
  popup.setAlwaysOnTop(true, "pop-up-menu");
  lockDown(popup);
  loadPage(popup, "tray.html");
  popup.on("blur", hidePopup); // клик мимо панели закрывает её
  popup.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      hidePopup();
    }
  });
}

function placeAndShowPopup(): void {
  if (!popup || popup.isDestroyed()) createPopup();
  const display = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y });
  const pos = placePopup(trayBounds, { width: POPUP_WIDTH, height: popupHeight }, display.workArea);
  popup!.setBounds({ x: pos.x, y: pos.y, width: POPUP_WIDTH, height: popupHeight });
  popup!.show();
  popup!.focus();
  popup!.webContents.send("tray:shown");
}

function hidePopup(): void {
  if (popup && !popup.isDestroyed() && popup.isVisible()) {
    popup.hide();
    popupHiddenAt = Date.now();
  }
}

function togglePopup(): void {
  if (popup?.isVisible()) return hidePopup();
  // Клик по иконке сначала убирает фокус с панели (она прячется), а потом приходит событие клика:
  // без этой проверки панель тут же открылась бы заново.
  if (Date.now() - popupHiddenAt < 250) return;
  placeAndShowPopup();
}

function createTray(): void {
  try {
    tray = new Tray(nativeImage.createFromPath(assetPath("tray.png")));
  } catch (e) {
    tray = null; // системного трея нет: тогда крестик закрывает приложение как обычно
    console.warn("[tray] системный трей недоступен:", e instanceof Error ? e.message : e);
    return;
  }
  console.log("[tray] значок создан");
  tray.setToolTip("QuickTabs");
  tray.on("click", (_e, bounds) => { trayBounds = bounds; showMainWindow(); });
  tray.on("right-click", (_e, bounds) => { trayBounds = bounds; togglePopup(); });
}

// ---------- обмен с интерфейсом ----------

function registerIpc(): void {
  const guard = (e: IpcMainInvokeEvent) => {
    if (!fromOurWindow(e)) throw new Error("Запрос от неизвестного окна");
  };
  ipcMain.handle("data:load", (e) => { guard(e); return current; });
  ipcMain.handle("data:save", (e, raw: unknown) => {
    guard(e);
    const next = normalizeData(raw); // данные из окна не принимаем на веру
    const text = JSON.stringify(next, null, 2);
    if (text.length > MAX_DATA_BYTES) throw new Error("Данные слишком велики, сохранение отклонено");
    writeFileAtomic(dataFile(), text); // если запись не удалась, current остаётся прежним и совпадает с файлом
    current = next;
    for (const w of [mainWindow, popup]) {
      if (w && !w.isDestroyed() && w.webContents !== e.sender) w.webContents.send("data:changed", current);
    }
  });
  ipcMain.handle("meta:fetch", async (e, url: unknown): Promise<MetaResult> => {
    guard(e);
    try {
      return { ok: true, meta: await fetchSiteMeta(String(url), { allowPrivateNetwork: ALLOW_PRIVATE }) };
    } catch (err) {
      if (err instanceof SiteMetaError) return { ok: false, error: err.message, code: err.code };
      return { ok: false, error: "Внутренняя ошибка" };
    }
  });
  ipcMain.handle("shell:open", (e, url: unknown) => { guard(e); openExternalSafe(url); });
  ipcMain.handle("app:showMain", (e) => { guard(e); showMainWindow(); });
  ipcMain.handle("app:quit", (e) => { guard(e); quitting = true; app.quit(); });
  ipcMain.handle("data:export", async (e, json: unknown): Promise<ExchangeResult> => {
    guard(e);
    if (typeof json !== "string" || json.length > MAX_EXCHANGE_BYTES) return { ok: false, error: "Некорректные данные для экспорта" };
    try { JSON.parse(json); } catch { return { ok: false, error: "Некорректные данные для экспорта" }; }
    let target = TEST_EXPORT;
    if (!target) {
      const { exportDir } = exchangeDirs();
      try { fs.mkdirSync(exportDir, { recursive: true }); } catch { /* окно выбора откроется в ближайшей существующей папке */ }
      const options = {
        title: "Экспорт закладок",
        defaultPath: path.join(exportDir, `quicktabs-${new Date().toISOString().slice(0, 10)}.json`),
        filters: [{ name: "Закладки QuickTabs (JSON)", extensions: ["json"] }],
      };
      const win = BrowserWindow.fromWebContents(e.sender);
      const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      target = r.filePath;
    }
    try {
      writeFileAtomic(target, json);
    } catch (err) {
      return { ok: false, error: `Не удалось записать файл: ${err instanceof Error ? err.message : String(err)}` };
    }
    writeUiState({ ...readUiState(), exportDir: path.dirname(target) });
    return { ok: true, path: target };
  });
  ipcMain.handle("data:import", async (e): Promise<ExchangeResult<{ raw: unknown }>> => {
    guard(e);
    let file = TEST_IMPORT;
    if (!file) {
      const { importDir } = exchangeDirs();
      try { fs.mkdirSync(importDir, { recursive: true }); } catch { /* окно выбора откроется в ближайшей существующей папке */ }
      const options = {
        title: "Импорт закладок",
        defaultPath: importDir,
        properties: ["openFile" as const],
        filters: [{ name: "Закладки QuickTabs (JSON)", extensions: ["json"] }],
      };
      const win = BrowserWindow.fromWebContents(e.sender);
      const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
      file = r.filePaths[0];
    }
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > MAX_EXCHANGE_BYTES) return { ok: false, error: "Файл слишком большой или это не файл" };
      const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
      writeUiState({ ...readUiState(), importDir: path.dirname(file) });
      return { ok: true, path: file, raw };
    } catch {
      return { ok: false, error: "Не удалось прочитать файл: нужен JSON, сохранённый через «Экспорт»." };
    }
  });
  ipcMain.handle("app:info", (e): AppInfo => {
    guard(e);
    return { dataFile: dataFile(), ...exchangeDirs(), electron: process.versions.electron, chrome: process.versions.chrome };
  });
  ipcMain.handle("app:reveal", async (e, kind: unknown) => {
    guard(e);
    if (kind === "data") return void shell.showItemInFolder(dataFile());
    if (kind !== "import" && kind !== "export") return; // путь от страницы не принимаем: только название места
    const dir = kind === "import" ? exchangeDirs().importDir : exchangeDirs().exportDir;
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* откроем, что получится */ }
    await shell.openPath(dir);
  });
  ipcMain.handle("tray:hide", (e) => { guard(e); hidePopup(); });
  ipcMain.handle("window:theme", (e, theme: unknown) => {
    guard(e);
    if ((theme !== "dark" && theme !== "light") || !mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setBackgroundColor(TITLEBAR[theme].color);
    if (process.platform !== "darwin") {
      try {
        mainWindow.setTitleBarOverlay({ ...TITLEBAR[theme], height: TITLEBAR_HEIGHT });
      } catch { /* эта сборка Electron не умеет менять полосу заголовка на лету: оставляем как есть */ }
    }
  });
  ipcMain.handle("tray:resize", (e, height: unknown) => {
    guard(e);
    if (typeof height !== "number" || !Number.isFinite(height)) return;
    popupHeight = Math.round(Math.min(POPUP_MAX_HEIGHT, Math.max(POPUP_MIN_HEIGHT, height)));
    if (popup?.isVisible()) placeAndShowPopup();
  });
}

// ---------- запуск ----------

if (!app.requestSingleInstanceLock()) {
  app.quit(); // уже запущено: второй экземпляр не нужен
} else {
  app.on("second-instance", showMainWindow);
  app.on("before-quit", () => { quitting = true; });
  app.on("window-all-closed", () => { /* приложение живёт в трее */ });
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    // Без языков проверки Chromium не скачивает словари с серверов Google.
    session.defaultSession.setSpellCheckerEnabled(false);
    session.defaultSession.setSpellCheckerLanguages([]);
    if (!DEV_URL) Menu.setApplicationMenu(null);
    current = loadFromDisk();
    registerIpc();
    createTray();
    createMainWindow();
    createPopup();
    // Отладка панели трея без правого клика по значку: QUICKTABS_OPEN_POPUP=1
    if (process.env.QUICKTABS_OPEN_POPUP === "1") setTimeout(placeAndShowPopup, 1500);
  });
}
