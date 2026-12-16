import { useEffect, useRef, useState } from "react";
import { ApiError, fetchMeta } from "./api";
import { fileToIconDataUrl, hostOf } from "./icons";
import { normalizeUrl } from "./url";
import SiteIcon from "./SiteIcon";
import Tooltip from "./Tooltip";
import StatusBadge from "./StatusBadge";
import { DRAG_TYPE } from "./Sidebar";
import type { Bookmark, Folder } from "../shared/model";
import type { SiteStatus } from "./useAvailability";

interface Props {
  item: Bookmark;
  folders: Folder[];
  /** Название папки показываем только в результатах поиска. */
  folderLabel?: string;
  status?: SiteStatus;
  checking: boolean;
  timeoutMs: number;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (next: Bookmark) => void;
  onDelete: () => void;
  onIconResolved: (src: string) => void;
}

export default function BookmarkCard(props: Props) {
  return props.editing ? <EditCard {...props} /> : <ViewCard {...props} />;
}

function ViewCard({ item, folderLabel, status, checking, timeoutMs, onEdit, onDelete, onIconResolved }: Props) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div
      className={`bookmark-card${confirming ? " confirming" : ""}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, item.id);
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      <div className="card-actions">
        {confirming ? (
          <>
            <button className="btn btn-danger btn-sm" onClick={onDelete}>Удалить</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>Отмена</button>
          </>
        ) : (
          <>
            <Tooltip text="Редактировать"><button className="btn-icon" aria-label="Редактировать" onClick={onEdit}>✎</button></Tooltip>
            <Tooltip text="Удалить"><button className="btn-icon" aria-label="Удалить" onClick={() => setConfirming(true)}>✕</button></Tooltip>
          </>
        )}
      </div>
      <a className="card-top" href={item.url} target="_blank" rel="noopener noreferrer" draggable={false}>
        <div className="favicon">
          <SiteIcon item={item} onResolved={onIconResolved} />
        </div>
        <div className="card-info">
          <Tooltip text={item.title} truncated><div className="card-title">{item.title}</div></Tooltip>
          <div className="card-url-row">
            <Tooltip text={item.url} truncated><span className="card-url">{item.url.replace(/^https?:\/\//, "")}</span></Tooltip>
            <StatusBadge status={status?.url === item.url ? status : undefined} checking={checking} timeoutMs={timeoutMs} />
          </div>
          {folderLabel && <div className="card-folder">{folderLabel}</div>}
        </div>
      </a>
    </div>
  );
}

function EditCard({ item, folders, onCancel, onSave }: Props) {
  const [title, setTitle] = useState(item.title);
  const [url, setUrl] = useState(item.url);
  const [folderId, setFolderId] = useState(item.folderId);
  const [image, setImage] = useState<string | undefined>(item.customImage);
  const [icons, setIcons] = useState<string[]>(item.icons);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const normalized = normalizeUrl(url);
  const hostChanged = normalized !== null && hostOf(normalized) !== hostOf(item.url);
  // Иконки старого сайта для нового адреса не годятся.
  const previewIcons = hostChanged ? [] : icons;

  async function pickImage(file: File | undefined) {
    if (!file) return;
    try {
      setImage(await fileToIconDataUrl(file));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить изображение");
    }
  }

  async function reload() {
    if (!normalized) return setError("Нужна корректная ссылка http(s)");
    setBusy(true);
    setError("");
    try {
      const meta = await fetchMeta(normalized);
      setTitle(meta.title);
      setIcons(meta.icons);
      setImage(undefined);
      if (meta.warning) setError(meta.warning);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось получить данные сайта");
    } finally {
      setBusy(false);
    }
  }

  function save() {
    if (!normalized) return setError("Нужна корректная ссылка http(s)");
    onSave({
      ...item,
      url: normalized,
      title: title.trim() || hostOf(normalized),
      folderId,
      icons: previewIcons,
      icon: hostChanged ? undefined : item.icon,
      customImage: image,
    });
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") save();
  };

  // Esc отменяет редактирование, даже если фокус ушёл из полей (например, после выделения текста мышью).
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [onCancel]);

  return (
    <div className="bookmark-card editing" onKeyDown={onKey}>
      <div className="edit-form">
        <div className="edit-row">
          <Tooltip text="Выбрать своё изображение" side="right">
            <button type="button" className="edit-favicon" aria-label="Выбрать своё изображение" onClick={() => fileRef.current?.click()}>
              <SiteIcon item={{ url: normalized ?? item.url, title: title || "?", icons: previewIcons, icon: hostChanged ? undefined : item.icon, customImage: image }} />
              <span className="change-hint">📷</span>
            </button>
          </Tooltip>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = ""; }} />
          <div className="edit-fields">
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название" aria-label="Название" autoFocus />
            <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." aria-label="Ссылка" />
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)} aria-label="Папка">
              {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
        </div>
        <div className="edit-tools">
          <button type="button" className="link-btn" onClick={() => void reload()} disabled={busy}>
            {busy ? "Загрузка…" : "↻ Подтянуть название и иконку заново"}
          </button>
          {image && <button type="button" className="link-btn" onClick={() => setImage(undefined)}>Убрать своё изображение</button>}
        </div>
        {error && <div className="form-note" role="status">{error}</div>}
        <div className="edit-actions">
          <button className="btn btn-ghost btn-sm" onClick={onCancel}>Отмена</button>
          <button className="btn btn-primary btn-sm" onClick={save} disabled={busy}>Сохранить</button>
        </div>
      </div>
    </div>
  );
}
