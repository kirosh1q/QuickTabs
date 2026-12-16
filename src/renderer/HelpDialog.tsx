import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AppInfo } from "../shared/bridge";
import { sameFolder } from "../shared/paths";
import Tooltip from "./Tooltip";

const PLATFORM: Record<string, string> = { win32: "Windows", linux: "Linux", darwin: "macOS" };

export const APP_VERSION = __APP_VERSION__;
const BUILD_DATE = new Date(__BUILD_DATE__);
export const formatBuildDate = () =>
  BUILD_DATE.toLocaleString("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Запасной путь, если буфер обмена недоступен в этом окне.
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

/** Путь с точками возможного переноса после слэшей: длинный путь не рвётся посреди слова. */
function PathText({ path }: { path: string }) {
  return (
    <>
      {path.split(/([\\/])/).map((part, i) => (/^[\\/]$/.test(part) ? <span key={i}>{part}<wbr /></span> : part))}
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn btn-ghost btn-sm"
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        }
      }}
    >
      {done ? "Скопировано" : "Копировать"}
    </button>
  );
}

function PathRow({ label, hint, path, onOpen }: { label: string; hint?: string; path: string; onOpen: () => void }) {
  return (
    <div className="help-row help-row-path">
      <div className="help-label">
        {label}
        {hint && <span className="help-hint">{hint}</span>}
      </div>
      <div className="help-value">
        <code className="path"><PathText path={path} /></code>
        <div className="help-actions">
          <button className="btn btn-ghost btn-sm" onClick={onOpen}>Открыть папку</button>
          <CopyButton text={path} />
        </div>
      </div>
    </div>
  );
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Окно «Справка»: версия, дата сборки, куда сохраняются и откуда берутся файлы. Закрывается ✕, Esc и кликом мимо. */
export default function HelpDialog({ onClose }: { onClose: () => void }) {
  const bridge = window.quicktabs;
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [infoError, setInfoError] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bridge?.getAppInfo().then(setInfo).catch(() => setInfoError(true));
  }, [bridge]);

  // Фокус внутрь окна и обратно на кнопку «Справка» после закрытия; Tab не уходит за пределы окна.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
      if (e.key === "Tab" && dialogRef.current) {
        const items = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute("disabled"));
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [onClose]);

  const platform = bridge ? PLATFORM[bridge.platform] ?? bridge.platform : null;
  const sameDir = info ? sameFolder(info.importDir, info.exportDir, bridge?.platform ?? "") : false;

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <div className="modal-head">
          <h2 id="help-title">Справка</h2>
          <Tooltip text="Закрыть (Esc)" side="bottom">
            <button ref={closeRef} className="btn-icon modal-close" aria-label="Закрыть" onClick={onClose}>✕</button>
          </Tooltip>
        </div>

        <div className="modal-body">
          <section>
            <h3>О программе</h3>
            <div className="help-row">
              <div className="help-label">Версия релиза</div>
              <div className="help-value"><span className="selectable">{APP_VERSION}</span></div>
            </div>
            <div className="help-row">
              <div className="help-label">Дата создания релиза</div>
              <div className="help-value">
                <span className="selectable">{formatBuildDate()}</span>
                {import.meta.env.DEV && <span className="help-hint"> · режим разработки (дата запуска)</span>}
              </div>
            </div>
            <div className="help-row">
              <div className="help-label">Где запущено</div>
              <div className="help-value">
                <span className="selectable">
                  {bridge ? `Приложение для ${platform}` : "Браузер"}
                  {info ? ` (Electron ${info.electron}, Chromium ${info.chrome.split(".")[0]})` : ""}
                </span>
              </div>
            </div>
          </section>

          <section>
            <h3>Файлы и папки</h3>
            {bridge ? (
              info ? (
                <>
                  <PathRow label="Файл с закладками" path={info.dataFile} onOpen={() => void bridge.revealPath("data")} />
                  {sameDir ? (
                    <PathRow label="Импорт и экспорт" hint="одна и та же папка" path={info.importDir} onOpen={() => void bridge.revealPath("import")} />
                  ) : (
                    <>
                      <PathRow label="Импорт" hint="откуда берётся файл" path={info.importDir} onOpen={() => void bridge.revealPath("import")} />
                      <PathRow label="Экспорт" hint="куда сохраняется файл" path={info.exportDir} onOpen={() => void bridge.revealPath("export")} />
                    </>
                  )}
                  <p className="help-note">
                    Это папки, в которых открывается окно выбора файла. Если выбрать там другую папку, она запомнится для следующего раза.
                  </p>
                </>
              ) : (
                <p className="help-note">{infoError ? "Не удалось получить сведения о путях." : "Загрузка…"}</p>
              )
            ) : (
              <>
                <div className="help-row">
                  <div className="help-label">Закладки</div>
                  <div className="help-value">Хранятся в самом браузере (localStorage), отдельного файла нет.</div>
                </div>
                <div className="help-row">
                  <div className="help-label">Экспорт</div>
                  <div className="help-value">Файл сохраняется в папку загрузок браузера. Её путь задаётся настройками браузера.</div>
                </div>
                <div className="help-row">
                  <div className="help-label">Импорт</div>
                  <div className="help-value">Папку вы выбираете в окне выбора файла.</div>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body
  );
}
