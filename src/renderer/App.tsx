import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ApiError, fetchMeta } from "./api";
import { hostOf } from "./icons";
import { useAppData } from "./useAppData";
import { useAvailability } from "./useAvailability";
import { useTheme } from "./theme";
import { normalizeUrl } from "./url";
import {
  HOME_ID, addFolder, deleteFolder, folderCounts, mergeData, moveBookmark, normalizeData, renameFolder,
  setTrayFolder, uid, type AppData, type Bookmark,
} from "../shared/model";
import BookmarkCard from "./BookmarkCard";
import Sidebar from "./Sidebar";
import ThemeToggle from "./ThemeToggle";
import HelpDialog from "./HelpDialog";
import Tooltip, { TooltipHost } from "./Tooltip";
import { BoltGlyph, DownloadGlyph, RefreshGlyph, UploadGlyph } from "./Glyphs";

const FOLDER_KEY = "quicktabs-folder";

function AddCard({ onAdd }: { onAdd: (input: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  if (!open) {
    return (
      <button className="bookmark-card add-card" onClick={() => setOpen(true)}>
        <span className="plus">+</span>
        <span>Добавить ссылку</span>
      </button>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!normalizeUrl(value)) return setError("Нужна корректная ссылка http(s)");
    setBusy(true);
    setError("");
    try {
      await onAdd(value);
      setValue("");
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="bookmark-card editing add-form" onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <input ref={input} type="text" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Вставьте ссылку, например github.com" aria-label="Ссылка" disabled={busy} />
      {error && <div className="form-note" role="status">{error}</div>}
      <div className="edit-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)} disabled={busy}>Отмена</button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? "Загрузка…" : "Добавить"}</button>
      </div>
    </form>
  );
}

function Workspace({ data, update }: { data: AppData; update: (fn: (d: AppData) => AppData) => void }) {
  const [theme, toggleTheme] = useTheme();
  const [storedFolder, setStoredFolder] = useState(() => {
    try { return localStorage.getItem(FOLDER_KEY) ?? HOME_ID; } catch { return HOME_ID; }
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const noticeTimer = useRef<number>(0);
  const importRef = useRef<HTMLInputElement>(null);

  const currentId = data.folders.some((f) => f.id === storedFolder) ? storedFolder : HOME_ID;
  const folder = data.folders.find((f) => f.id === currentId)!;
  const folderName = useMemo(() => Object.fromEntries(data.folders.map((f) => [f.id, f.name])), [data.folders]);
  const counts = useMemo(() => folderCounts(data), [data]);
  const searching = query.trim() !== "";

  const select = (id: string) => {
    setStoredFolder(id);
    setEditingId(null);
    try { localStorage.setItem(FOLDER_KEY, id); } catch { /* без сохранения */ }
  };
  const say = (text: string) => {
    setNotice(text);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 9000);
  };

  const visible = useMemo(() => {
    if (!searching) return data.bookmarks.filter((b) => b.folderId === currentId);
    const q = query.trim().toLowerCase();
    return data.bookmarks.filter((b) => b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q));
  }, [data.bookmarks, currentId, query, searching]);

  const { status, checking, refreshNow } = useAvailability(visible.map((b) => ({ id: b.id, url: b.url })), data.settings);
  const { timeoutMs } = data.settings;

  // Ни один сайт из проверенных не отвечает: скорее всего, нет интернета, а не блокировок.
  const checked = visible.map((b) => status[b.id]).filter((s) => s && visible.some((b) => b.url === s.url));
  const allDown = checked.length >= 3 && checked.length === visible.length && checked.every((s) => s.state === "offline");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F1") {
        e.preventDefault();
        setHelpOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const patch = (id: string, change: Partial<Bookmark>) =>
    update((d) => ({ ...d, bookmarks: d.bookmarks.map((b) => (b.id === id ? { ...b, ...change } : b)) }));

  async function add(input: string) {
    const url = normalizeUrl(input);
    if (!url) return;
    let bookmark: Bookmark = { id: uid(), url, title: hostOf(url), icons: [], folderId: currentId, createdAt: Date.now() };
    try {
      const meta = await fetchMeta(url);
      bookmark = { ...bookmark, title: meta.title, icons: meta.icons };
      if (meta.warning) say(`${hostOf(url)}: ${meta.warning}. Название и иконку можно изменить вручную.`);
    } catch (e) {
      // Закладка всё равно создаётся: ссылка важнее красивого названия.
      say(`${hostOf(url)}: ${e instanceof ApiError ? e.message : "не удалось получить данные сайта"}. Закладка добавлена без них, их можно ввести вручную.`);
    }
    update((d) => ({ ...d, bookmarks: [bookmark, ...d.bookmarks] }));
  }

  function save(next: Bookmark) {
    const old = data.bookmarks.find((b) => b.id === next.id);
    update((d) => ({ ...d, bookmarks: d.bookmarks.map((b) => (b.id === next.id ? next : b)) }));
    setEditingId(null);
    // Адрес сменился: подтягиваем иконки нового сайта в фоне (название не трогаем).
    if (old && hostOf(old.url) !== hostOf(next.url) && !next.customImage && next.icons.length === 0) {
      fetchMeta(next.url).then((m) => patch(next.id, { icons: m.icons })).catch(() => {});
    }
  }

  function createFolder(name: string) {
    const { data: next, folder: created } = addFolder(data, name);
    update(() => next);
    select(created.id);
  }

  async function exportData() {
    const bridge = window.quicktabs;
    if (bridge) {
      // В приложении файл сохраняет главный процесс через окно выбора файла: путь известен и запоминается.
      const r = await bridge.exportData(JSON.stringify(data, null, 2));
      if (r.ok) say(`Экспортировано в файл: ${r.path}`);
      else if (!r.canceled) say(r.error ?? "Не удалось сохранить файл");
      return;
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `quicktabs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function mergeIncoming(raw: unknown) {
    const incoming = normalizeData(raw);
    const { data: merged, added } = mergeData(data, incoming);
    update(() => merged);
    say(added ? `Импортировано ссылок: ${added}` : "Новых ссылок в файле не нашлось: всё уже есть.");
  }

  async function importFromApp() {
    const r = await window.quicktabs!.importData();
    if (r.ok) mergeIncoming(r.raw);
    else if (!r.canceled) say(r.error ?? "Не удалось прочитать файл");
  }

  async function importData(file: File | undefined) {
    if (!file) return;
    try {
      const incoming = normalizeData(JSON.parse(await file.text()));
      const { data: merged, added } = mergeData(data, incoming);
      update(() => merged);
      say(added ? `Импортировано ссылок: ${added}` : "Новых ссылок в файле не нашлось: всё уже есть.");
    } catch {
      say("Не удалось прочитать файл: нужен JSON, сохранённый через «Экспорт».");
    }
  }

  const title = searching ? "Результаты поиска" : folder.name;
  const subtitle = searching ? `Найдено: ${visible.length}` : visible.length ? `Ссылок: ${visible.length}` : "Пока пусто";

  return (
    <>
      <TooltipHost />
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
      <header>
        <div className="logo">
          <div className="logo-icon" aria-hidden="true"><BoltGlyph /></div>
          <span>QuickTabs</span>
        </div>
        <div className="header-actions">
          <Tooltip text="Экспорт закладок в файл" side="bottom"><button className="btn-icon" aria-label="Экспорт" onClick={() => void exportData()}><DownloadGlyph /></button></Tooltip>
          <Tooltip text="Импорт закладок из файла" side="bottom"><button className="btn-icon" aria-label="Импорт" onClick={() => (window.quicktabs ? void importFromApp() : importRef.current?.click())}><UploadGlyph /></button></Tooltip>
          <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={(e) => { void importData(e.target.files?.[0]); e.target.value = ""; }} />
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
        </div>
      </header>

      <div className="layout">
        <Sidebar
          data={data}
          counts={counts}
          currentId={currentId}
          onSelect={select}
          onCreate={createFolder}
          onRename={(id, name) => update((d) => renameFolder(d, id, name))}
          onDelete={(id) => { update((d) => deleteFolder(d, id)); if (id === currentId) select(HOME_ID); }}
          onSetTray={(id) => update((d) => setTrayFolder(d, id))}
          onDropBookmark={(id, folderId) => update((d) => moveBookmark(d, id, folderId))}
          onOpenHelp={() => setHelpOpen(true)}
        />

        <main>
          <div className="main-inner">
          <div className="page-header">
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>

          <div className="toolbar">
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Поиск по всем папкам..." aria-label="Поиск" />
            <Tooltip text="Проверить, открываются ли сайты прямо сейчас" side="bottom">
              <button className="btn btn-ghost check-btn" onClick={() => void refreshNow()}>
                <span className={checking.size > 0 ? "spin" : ""}><RefreshGlyph /></span> Проверить
              </button>
            </Tooltip>
          </div>

          {allDown && (
            <div className="notice notice-warn" role="status">
              <span>Ни один сайт не отвечает. Проверьте подключение к интернету; если он есть, возможно, нужен VPN.</span>
            </div>
          )}
          {notice && (
            <div className="notice" role="status">
              <span>{notice}</span>
              <button className="btn-icon" aria-label="Закрыть" onClick={() => setNotice("")}>✕</button>
            </div>
          )}

          <div className="bookmarks-grid">
            {!searching && <AddCard onAdd={add} />}
            {searching && visible.length === 0 && <div className="empty-hint">Ничего не найдено</div>}
            {!searching && visible.length === 0 && <div className="empty-hint">В этой папке пока ничего нет. Добавьте ссылку или перетащите сюда карточку из другой папки.</div>}
            {visible.map((b) => (
              <BookmarkCard
                key={b.id}
                item={b}
                folders={data.folders}
                folderLabel={searching ? folderName[b.folderId] : undefined}
                status={status[b.id]}
                checking={checking.has(b.id)}
                timeoutMs={timeoutMs}
                editing={editingId === b.id}
                onEdit={() => setEditingId(b.id)}
                onCancel={() => setEditingId(null)}
                onSave={save}
                onDelete={() => { update((d) => ({ ...d, bookmarks: d.bookmarks.filter((x) => x.id !== b.id) })); if (editingId === b.id) setEditingId(null); }}
                onIconResolved={(src) => patch(b.id, { icon: src })}
              />
            ))}
          </div>
          </div>
        </main>
      </div>
    </>
  );
}

export default function App() {
  const { data, update } = useAppData();
  if (!data) return <div className="loading">Загрузка…</div>;
  return <Workspace data={data} update={update} />;
}
