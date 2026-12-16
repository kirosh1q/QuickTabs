import { defaultData, normalizeData, type AppData } from "../shared/model";
import type { DesktopBridge } from "../shared/bridge";

/** Где лежат данные. Интерфейс не знает, браузер это или приложение. */
export interface DataStore {
  load(): Promise<AppData>;
  save(data: AppData): Promise<void>;
  /** Подписка на изменения, сделанные в другом окне или вкладке. */
  subscribe(cb: (data: AppData) => void): () => void;
}

const KEY = "quicktabs:data";
const LEGACY_KEY = "quicktabs:bookmarks"; // первая версия: плоский список закладок

export function createLocalStore(storage: Storage = localStorage): DataStore {
  const read = (key: string): unknown => {
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    async load() {
      const current = read(KEY);
      if (current !== undefined) return normalizeData(current);
      const legacy = read(LEGACY_KEY); // старые данные не удаляем: можно откатиться
      return legacy !== undefined ? normalizeData(legacy) : defaultData();
    },
    async save(data) {
      try {
        storage.setItem(KEY, JSON.stringify(data));
      } catch {
        /* хранилище недоступно или переполнено: работаем дальше без сохранения */
      }
    },
    subscribe(cb) {
      const onStorage = (e: StorageEvent) => {
        if (e.key !== KEY || !e.newValue) return;
        try {
          cb(normalizeData(JSON.parse(e.newValue)));
        } catch {
          /* повреждённое значение игнорируем */
        }
      };
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    },
  };
}

export function createBridgeStore(bridge: DesktopBridge): DataStore {
  return {
    async load() {
      return normalizeData(await bridge.loadData());
    },
    save: (data) => bridge.saveData(data),
    subscribe: (cb) => bridge.onDataChanged((raw) => cb(normalizeData(raw))),
  };
}

let singleton: DataStore | undefined;
export function getStore(): DataStore {
  singleton ??= window.quicktabs ? createBridgeStore(window.quicktabs) : createLocalStore();
  return singleton;
}
