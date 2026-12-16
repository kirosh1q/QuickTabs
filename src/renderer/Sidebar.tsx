import { useEffect, useRef, useState, type DragEvent } from "react";
import { HOME_ID, IMPORTANT_ID, folderNameError, type AppData, type Folder } from "../shared/model";
import { FolderGlyph, HelpGlyph, HomeGlyph, PlusGlyph, StarGlyph, TrayGlyph } from "./Glyphs";
import { APP_VERSION } from "./HelpDialog";
import Tooltip from "./Tooltip";

export const DRAG_TYPE = "application/x-quicktabs-bookmark";

interface Props {
  data: AppData;
  counts: Record<string, number>;
  currentId: string;
  onSelect: (id: string) => void;
  onCreate: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onSetTray: (id: string) => void;
  onDropBookmark: (bookmarkId: string, folderId: string) => void;
  onOpenHelp: () => void;
}

function FolderIcon({ id }: { id: string }) {
  return id === HOME_ID ? <HomeGlyph /> : id === IMPORTANT_ID ? <StarGlyph /> : <FolderGlyph />;
}

/** Поле ввода названия папки (создание и переименование). */
function NameInput({ data, initial, exceptId, placeholder, onSubmit, onCancel }: {
  data: AppData; initial: string; exceptId?: string; placeholder: string;
  onSubmit: (name: string) => void; onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const submit = () => {
    const err = folderNameError(data, value, exceptId);
    if (err) return setError(err);
    onSubmit(value.trim());
  };
  return (
    <div className="folder-edit">
      <input
        ref={ref} value={value} placeholder={placeholder} aria-label="Название папки" maxLength={60}
        onChange={(e) => { setValue(e.target.value); setError(""); }}
        onKeyDown={(e) => { if (e.key === "Enter") submit(); if (e.key === "Escape") onCancel(); }}
        onBlur={() => { if (!value.trim() || value.trim() === initial) onCancel(); }}
      />
      {error && <div className="form-note" role="alert">{error}</div>}
    </div>
  );
}

function FolderRow({ folder, p }: { folder: Folder; p: Props }) {
  const [mode, setMode] = useState<"view" | "rename" | "confirm">("view");
  const [over, setOver] = useState(false);
  const active = folder.id === p.currentId;
  const isTray = folder.id === p.data.settings.trayFolderId;
  const isHome = folder.id === HOME_ID;
  const count = p.counts[folder.id] ?? 0;

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE);
  const dnd = {
    onDragOver: (e: DragEvent) => { if (accepts(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      setOver(false);
      const id = e.dataTransfer.getData(DRAG_TYPE);
      if (id) { e.preventDefault(); p.onDropBookmark(id, folder.id); }
    },
  };

  if (mode === "rename") {
    return (
      <li className="folder-row editing">
        <NameInput data={p.data} initial={folder.name} exceptId={folder.id} placeholder="Название папки"
          onSubmit={(n) => { p.onRename(folder.id, n); setMode("view"); }} onCancel={() => setMode("view")} />
      </li>
    );
  }
  if (mode === "confirm") {
    return (
      <li className="folder-row confirming">
        <div className="folder-confirm">
          <div>
            Удалить «{folder.name}»?
            {count > 0 && <span className="muted"> Ссылки ({count}) переедут в «Главную».</span>}
          </div>
          <div className="row">
            <button className="btn btn-danger btn-sm" onClick={() => p.onDelete(folder.id)}>Удалить</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setMode("view")}>Отмена</button>
          </div>
        </div>
      </li>
    );
  }
  return (
    <li className={`folder-row${active ? " active" : ""}${over ? " drop" : ""}`} {...dnd}>
      <button className="folder-main" onClick={() => p.onSelect(folder.id)} aria-current={active ? "true" : undefined}>
        <span className="folder-icon"><FolderIcon id={folder.id} /></span>
        <Tooltip text={folder.name} truncated side="right"><span className="folder-name">{folder.name}</span></Tooltip>
        {isTray && <Tooltip text="Ссылки из этой папки показываются в меню трея" side="right"><span className="folder-tray"><TrayGlyph size={14} /></span></Tooltip>}
        <span className="folder-count">{count}</span>
      </button>
      <div className="folder-actions">
        <Tooltip text={isTray ? "Показывается в меню трея" : "Показывать в меню трея"}>
          <button className={`btn-icon${isTray ? " on" : ""}`} aria-pressed={isTray} aria-label="Показывать в меню трея" onClick={() => p.onSetTray(folder.id)}>
            <TrayGlyph size={15} />
          </button>
        </Tooltip>
        {!isHome && (
          <>
            <Tooltip text="Переименовать"><button className="btn-icon" aria-label="Переименовать" onClick={() => setMode("rename")}>✎</button></Tooltip>
            <Tooltip text="Удалить папку"><button className="btn-icon" aria-label="Удалить папку" onClick={() => setMode("confirm")}>✕</button></Tooltip>
          </>
        )}
      </div>
    </li>
  );
}

export default function Sidebar(p: Props) {
  const [creating, setCreating] = useState(false);
  return (
    <aside className="sidebar" aria-label="Папки">
      <div className="sidebar-scroll">
      {creating ? (
        <div className="new-folder">
          <NameInput data={p.data} initial="" placeholder="Название новой папки"
            onSubmit={(n) => { p.onCreate(n); setCreating(false); }} onCancel={() => setCreating(false)} />
        </div>
      ) : (
        <button className="new-folder-btn" onClick={() => setCreating(true)}>
          <PlusGlyph /> Создать папку
        </button>
      )}
      <ul className="folder-list">
        {p.data.folders.map((f) => <FolderRow key={f.id} folder={f} p={p} />)}
      </ul>
      </div>
      <div className="sidebar-footer">
        <Tooltip text="Справка (F1)" side="top">
          <button className="help-btn" aria-label="Справка" onClick={p.onOpenHelp}>
            <HelpGlyph /> <span>Справка</span>
          </button>
        </Tooltip>
        <span className="sidebar-version selectable">v{APP_VERSION}</span>
      </div>
    </aside>
  );
}
