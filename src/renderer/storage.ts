export interface Bookmark {
  id: string;
  url: string;
  title: string;
  /** Иконки, найденные на сайте (лучшая первой). */
  icons: string[];
  /** Последняя реально загрузившаяся иконка: запоминаем, чтобы не перебирать цепочку заново. */
  icon?: string;
  /** Своя картинка пользователя (data URL), приоритетнее иконок сайта. */
  customImage?: string;
  createdAt: number;
  // Задел под проверку доступности: status?: "online" | "offline"
}

const KEY = "quicktabs:bookmarks";

export const uid = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Приводит сохранённые данные (в том числе формат первой версии с iconUrl) к текущему виду. */
function normalize(raw: unknown): Bookmark | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.url !== "string" || typeof r.title !== "string") return null;
  const icons = Array.isArray(r.icons)
    ? r.icons.filter((x): x is string => typeof x === "string")
    : typeof r.iconUrl === "string" && r.iconUrl
      ? [r.iconUrl]
      : [];
  return {
    id: typeof r.id === "string" && r.id ? r.id : uid(),
    url: r.url,
    title: r.title,
    icons,
    icon: typeof r.icon === "string" ? r.icon : undefined,
    customImage: typeof r.customImage === "string" ? r.customImage : undefined,
    createdAt: typeof r.createdAt === "number" ? r.createdAt : Date.now(),
  };
}

// Пока localStorage. Позже заменим на JSON-файл через Electron: интерфейс этих двух функций останется тем же.
export function loadBookmarks(): Bookmark[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.map(normalize).filter((b): b is Bookmark => b !== null) : [];
  } catch {
    return [];
  }
}

export function saveBookmarks(list: Bookmark[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* хранилище недоступно или переполнено: работаем дальше без сохранения */
  }
}
