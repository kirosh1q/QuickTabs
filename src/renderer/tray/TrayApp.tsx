import { useEffect, useMemo, useRef } from "react";
import { trayBookmarks, type Bookmark } from "../../shared/model";
import { useAppData } from "../useAppData";
import { useAvailability } from "../useAvailability";
import SiteIcon from "../SiteIcon";
import StatusBadge from "../StatusBadge";
import Tooltip, { TooltipHost } from "../Tooltip";
import { hostOf } from "../icons";
import { RefreshGlyph } from "../Glyphs";

const bridge = () => window.quicktabs;

function openLink(url: string) {
  const b = bridge();
  if (b) {
    void b.openExternal(url);
    void b.tray.hide();
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export default function TrayApp() {
  const { data } = useAppData();
  const list: Bookmark[] = useMemo(() => (data ? trayBookmarks(data) : []), [data]);
  const folderName = data?.folders.find((f) => f.id === data.settings.trayFolderId)?.name ?? "";
  const settings = data?.settings ?? { slowMs: 1000, timeoutMs: 5000 };
  const { status, checking, refreshStale, refreshNow } = useAvailability(
    list.map((b) => ({ id: b.id, url: b.url })),
    settings
  );

  const root = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);

  // Каждый раз, когда панель открывают: обновить тему и перепроверить устаревшие статусы.
  useEffect(() => {
    return bridge()?.tray.onShown(() => {
      try {
        const t = localStorage.getItem("quicktabs-theme");
        if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
      } catch { /* без темы */ }
      void refreshStale();
    });
  }, [refreshStale]);

  // Высота окна = шапка + полное содержимое списка + подвал.
  // Берём list.scrollHeight (а не root.scrollHeight), чтобы рост не упирался в текущий размер окна.
  useEffect(() => {
    const report = () => {
      const headH = headRef.current?.offsetHeight ?? 0;
      const footH = footRef.current?.offsetHeight ?? 0;
      const listH = listRef.current?.scrollHeight ?? 0;
      const total = Math.ceil(headH + listH + footH);
      if (total > 0) void bridge()?.tray.resize(total);
    };

    report();

    const ro = new ResizeObserver(report);
    if (headRef.current) ro.observe(headRef.current);
    if (listRef.current) ro.observe(listRef.current);
    if (footRef.current) ro.observe(footRef.current);

    // На случай, когда иконки/статусы догрузились и поменяли высоту строк
    const t = window.setTimeout(report, 80);

    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, [list.length, data, folderName]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && void bridge()?.tray.hide();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const isChecking = checking.size > 0;

  return (
    <div className="tray" ref={root}>
      <TooltipHost />
      <div className="tray-head" ref={headRef}>
        <span className="tray-head-title">
          {folderName ? `Быстрые ссылки · ${folderName}` : "Быстрые ссылки"}
        </span>
        <Tooltip text="Проверить доступность сайтов" side="bottom">
          <button
            type="button"
            className="tray-refresh"
            aria-label="Проверить доступность"
            onClick={() => void refreshNow()}
          >
            <span className={isChecking ? "spin" : ""}>
              <RefreshGlyph size={14} />
            </span>
          </button>
        </Tooltip>
      </div>
      <div className="tray-list" ref={listRef}>
        {!data && <div className="tray-empty">Загрузка…</div>}
        {data && list.length === 0 && (
          <div className="tray-empty">
            В папке «{folderName}» пока нет ссылок. Добавьте их в окне QuickTabs.
          </div>
        )}
        {list.map((b) => (
          <a
            key={b.id}
            className="tray-item"
            href={b.url}
            onClick={(e) => {
              e.preventDefault();
              openLink(b.url);
            }}
          >
            <span className="favicon tray-favicon">
              <SiteIcon item={b} />
            </span>
            <span className="tray-text">
              <Tooltip text={b.url} side="bottom">
                <span className="tray-title">{b.title}</span>
              </Tooltip>
              <span className="tray-host">{hostOf(b.url)}</span>
            </span>
            <StatusBadge
              status={status[b.id]?.url === b.url ? status[b.id] : undefined}
              checking={checking.has(b.id)}
              timeoutMs={settings.timeoutMs}
            />
          </a>
        ))}
      </div>
      <div className="tray-foot" ref={footRef}>
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => {
            void bridge()?.showMainWindow();
          }}
        >
          Открыть QuickTabs
        </button>
        <button
          className="btn btn-danger btn-sm"
          onClick={() => {
            void bridge()?.quit();
          }}
        >
          Закрыть
        </button>
      </div>
    </div>
  );
}
