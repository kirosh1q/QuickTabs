// Модель данных приложения. Общая для интерфейса и для Electron (главный процесс).

export const HOME_ID = "home";
export const IMPORTANT_ID = "important";
export const HOME_NAME = "Главная";
export const IMPORTANT_NAME = "Важное";
export const MAX_FOLDER_NAME = 40;
/** Пределы данных: хранимое должно помещаться и в экспорт/импорт (25 МБ), и в память. */
export const MAX_BOOKMARKS = 50_000;
export const MAX_FOLDERS = 500;
export const MAX_DATA_BYTES = 25 * 1024 * 1024;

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
  folderId: string;
  createdAt: number;
}

export interface Folder {
  id: string;
  name: string;
}

export interface Settings {
  /** Папка, ссылки из которой показываются в меню трея. */
  trayFolderId: string;
  /** Выше этой задержки сайт считается «медленным» (жёлтый индикатор), мс. */
  slowMs: number;
  /** Если ответа нет за это время, сайт считается недоступным, мс. */
  timeoutMs: number;
}

export interface AppData {
  version: 2;
  folders: Folder[];
  bookmarks: Bookmark[];
  settings: Settings;
}

export const uid = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function defaultData(): AppData {
  return {
    version: 2,
    folders: [
      { id: HOME_ID, name: HOME_NAME },
      { id: IMPORTANT_ID, name: IMPORTANT_NAME },
    ],
    bookmarks: [],
    settings: { trayFolderId: IMPORTANT_ID, slowMs: 1000, timeoutMs: 5000 },
  };
}

const clamp = (n: unknown, min: number, max: number, fallback: number): number =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;

const isHttp = (s: string): boolean => /^https?:\/\//i.test(s);

// Идентификаторы потом используются как ключи объектов. Служебные имена вроде __proto__ или constructor
// в данных от постороннего (файл импорта, подменённый файл закладок) ломали бы интерфейс, поэтому их не пускаем.
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"]);
const validId = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v) && !RESERVED_IDS.has(v);

function normalizeBookmark(raw: unknown, folderIds: Set<string>): Bookmark | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  // Только http(s): адрес потом открывается по клику, остальные схемы (javascript: и т.п.) отбрасываем.
  if (typeof r.url !== "string" || !isHttp(r.url) || r.url.length > 4096) return null;
  if (typeof r.title !== "string") return null;
  const icons = (Array.isArray(r.icons)
    ? r.icons
    : typeof r.iconUrl === "string" && r.iconUrl
      ? [r.iconUrl] // формат первой версии
      : []
  )
    .filter((x): x is string => typeof x === "string" && isHttp(x) && x.length <= 2048)
    .slice(0, 20);
  const customImage =
    typeof r.customImage === "string" && r.customImage.startsWith("data:image/") && r.customImage.length <= 300_000
      ? r.customImage
      : undefined;
  return {
    id: validId(r.id) ? r.id : uid(),
    url: r.url,
    title: r.title.slice(0, 300),
    icons,
    icon: typeof r.icon === "string" && isHttp(r.icon) ? r.icon : undefined,
    customImage,
    folderId: typeof r.folderId === "string" && folderIds.has(r.folderId) ? r.folderId : HOME_ID,
    createdAt: typeof r.createdAt === "number" && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
  };
}

/**
 * Приводит любые сохранённые данные к текущему формату: чинит повреждённое, отбрасывает недопустимое.
 * Понимает и старый формат (простой массив закладок первой версии).
 */
export function normalizeData(raw: unknown): AppData {
  let rawBookmarks: unknown[] = [];
  let rawFolders: unknown[] | null = null;
  let rawSettings: Record<string, unknown> = {};
  if (Array.isArray(raw)) {
    rawBookmarks = raw;
  } else if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    if (Array.isArray(r.bookmarks)) rawBookmarks = r.bookmarks;
    if (Array.isArray(r.folders)) rawFolders = r.folders;
    if (r.settings && typeof r.settings === "object") rawSettings = r.settings as Record<string, unknown>;
  }

  const folders: Folder[] = [{ id: HOME_ID, name: HOME_NAME }];
  const seen = new Set<string>([HOME_ID]);
  if (rawFolders === null) {
    folders.push({ id: IMPORTANT_ID, name: IMPORTANT_NAME });
    seen.add(IMPORTANT_ID);
  } else {
    for (const f of rawFolders) {
      if (folders.length >= MAX_FOLDERS) break;
      if (!f || typeof f !== "object") continue;
      const { id, name } = f as Record<string, unknown>;
      if (!validId(id) || seen.has(id) || typeof name !== "string") continue;
      const clean = name.trim().slice(0, MAX_FOLDER_NAME);
      if (!clean) continue;
      folders.push({ id, name: clean });
      seen.add(id);
    }
  }

  const ids = new Set<string>();
  const bookmarks: Bookmark[] = [];
  for (const b of rawBookmarks) {
    if (bookmarks.length >= MAX_BOOKMARKS) break;
    const nb = normalizeBookmark(b, seen);
    if (!nb) continue;
    if (ids.has(nb.id)) nb.id = uid();
    ids.add(nb.id);
    bookmarks.push(nb);
  }

  const slowMs = clamp(rawSettings.slowMs, 100, 10_000, 1000);
  const timeoutMs = Math.max(clamp(rawSettings.timeoutMs, 1000, 30_000, 5000), slowMs + 500);
  const trayFolderId =
    typeof rawSettings.trayFolderId === "string" && seen.has(rawSettings.trayFolderId)
      ? rawSettings.trayFolderId
      : seen.has(IMPORTANT_ID)
        ? IMPORTANT_ID
        : HOME_ID;

  return { version: 2, folders, bookmarks, settings: { trayFolderId, slowMs, timeoutMs } };
}

// ---------- операции над данными (чистые функции: возвращают новый объект) ----------

export function folderNameError(data: AppData, name: string, exceptId?: string): string | null {
  const clean = name.trim();
  if (!clean) return "Введите название папки";
  if (clean.length > MAX_FOLDER_NAME) return `Не длиннее ${MAX_FOLDER_NAME} символов`;
  const lower = clean.toLowerCase();
  if (data.folders.some((f) => f.id !== exceptId && f.name.toLowerCase() === lower)) {
    return "Папка с таким названием уже есть";
  }
  return null;
}

export function addFolder(data: AppData, name: string): { data: AppData; folder: Folder } {
  const folder: Folder = { id: uid(), name: name.trim().slice(0, MAX_FOLDER_NAME) };
  return { data: { ...data, folders: [...data.folders, folder] }, folder };
}

export function renameFolder(data: AppData, id: string, name: string): AppData {
  if (id === HOME_ID) return data;
  const clean = name.trim().slice(0, MAX_FOLDER_NAME);
  if (!clean) return data;
  return { ...data, folders: data.folders.map((f) => (f.id === id ? { ...f, name: clean } : f)) };
}

/** Удаляет папку; её закладки переезжают в «Главную», данные не теряются. */
export function deleteFolder(data: AppData, id: string): AppData {
  if (id === HOME_ID || !data.folders.some((f) => f.id === id)) return data;
  return {
    ...data,
    folders: data.folders.filter((f) => f.id !== id),
    bookmarks: data.bookmarks.map((b) => (b.folderId === id ? { ...b, folderId: HOME_ID } : b)),
    settings: data.settings.trayFolderId === id ? { ...data.settings, trayFolderId: HOME_ID } : data.settings,
  };
}

/** Переносит закладку в папку; в новой папке она оказывается первой. */
export function moveBookmark(data: AppData, bookmarkId: string, folderId: string): AppData {
  const target = data.bookmarks.find((b) => b.id === bookmarkId);
  if (!target || target.folderId === folderId || !data.folders.some((f) => f.id === folderId)) return data;
  const moved = { ...target, folderId };
  return { ...data, bookmarks: [moved, ...data.bookmarks.filter((b) => b.id !== bookmarkId)] };
}

export function setTrayFolder(data: AppData, folderId: string): AppData {
  if (!data.folders.some((f) => f.id === folderId) || data.settings.trayFolderId === folderId) return data;
  return { ...data, settings: { ...data.settings, trayFolderId: folderId } };
}

export const trayBookmarks = (data: AppData): Bookmark[] =>
  data.bookmarks.filter((b) => b.folderId === data.settings.trayFolderId);

export function folderCounts(data: AppData): Record<string, number> {
  const counts: Record<string, number> = Object.create(null); // без унаследованных свойств (__proto__, constructor...)
  for (const f of data.folders) counts[f.id] = 0;
  for (const b of data.bookmarks) counts[b.folderId] = (counts[b.folderId] ?? 0) + 1;
  return counts;
}

/** Добавляет в `base` папки и закладки из `incoming` (импорт), дубли по паре «папка + ссылка» пропускает. */
export function mergeData(base: AppData, incoming: AppData): { data: AppData; added: number } {
  const folders = [...base.folders];
  const map = new Map<string, string>([[HOME_ID, HOME_ID]]);
  for (const f of incoming.folders) {
    if (f.id === HOME_ID) continue;
    const same = folders.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
    if (same) map.set(f.id, same.id);
    else {
      const id = folders.some((x) => x.id === f.id) ? uid() : f.id;
      folders.push({ id, name: f.name });
      map.set(f.id, id);
    }
  }
  const bookmarks = [...base.bookmarks];
  const ids = new Set(bookmarks.map((b) => b.id));
  let added = 0;
  for (const b of incoming.bookmarks) {
    const folderId = map.get(b.folderId) ?? HOME_ID;
    if (bookmarks.some((x) => x.folderId === folderId && x.url === b.url)) continue;
    bookmarks.push({ ...b, folderId, id: ids.has(b.id) ? uid() : b.id });
    ids.add(bookmarks[bookmarks.length - 1].id);
    added++;
  }
  return { data: { ...base, folders, bookmarks }, added };
}
