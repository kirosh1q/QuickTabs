import type { AppData } from "./model";
import type { SiteMeta } from "../core/siteMeta";

export type MetaResult = { ok: true; meta: SiteMeta } | { ok: false; error: string; code?: string };

export interface AppInfo {
  /** Файл, где лежат все закладки. */
  dataFile: string;
  /** Папка, в которой откроется окно выбора файла при импорте / при экспорте (запоминается последняя). */
  importDir: string;
  exportDir: string;
  electron: string;
  chrome: string;
}

export type ExchangeResult<T extends object = object> =
  | ({ ok: true; path: string } & T)
  | { ok: false; canceled?: boolean; error?: string };

/** То, что Electron (preload) отдаёт интерфейсу. В обычном браузере этого объекта нет. */
export interface DesktopBridge {
  platform: string;
  loadData(): Promise<unknown>;
  saveData(data: AppData): Promise<void>;
  onDataChanged(cb: (data: unknown) => void): () => void;
  fetchMeta(url: string): Promise<MetaResult>;
  openExternal(url: string): Promise<void>;
  showMainWindow(): Promise<void>;
  quit(): Promise<void>;
  /** Сообщает окну тему, чтобы кнопки заголовка (свернуть/закрыть) подстроились под неё. */
  setTheme(theme: "dark" | "light"): Promise<void>;
  /** Экспорт и импорт идут через окна выбора файла ОС; пути выбирает пользователь, а не страница. */
  exportData(json: string): Promise<ExchangeResult>;
  importData(): Promise<ExchangeResult<{ raw: unknown }>>;
  getAppInfo(): Promise<AppInfo>;
  /** Открывает папку в проводнике. Принимает только название места, а не путь. */
  revealPath(kind: "data" | "import" | "export"): Promise<void>;
  tray: {
    hide(): Promise<void>;
    resize(height: number): Promise<void>;
    onShown(cb: () => void): () => void;
  };
}

declare global {
  interface Window {
    quicktabs?: DesktopBridge;
  }
}
