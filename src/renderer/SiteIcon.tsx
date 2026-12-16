import { useEffect, useMemo, useState } from "react";
import { iconChain } from "./icons";
import type { Bookmark } from "../shared/model";

type IconSource = Pick<Bookmark, "url" | "title" | "icons" | "icon" | "customImage">;

const STALL_MS = 4000; // если иконка не загрузилась за это время, пробуем следующую

/** Показывает иконку: пробует кандидатов по очереди; пока грузится (и в конце, если не вышло) показывается буква. */
export default function SiteIcon({
  item,
  onResolved,
}: {
  item: IconSource;
  onResolved?: (src: string) => void;
}) {
  const chain = useMemo(
    () => (item.customImage ? [item.customImage] : iconChain(item)),
    [item.customImage, item.url, item.icons, item.icon]
  );
  const key = chain.join("\n");
  // Индекс привязан к конкретной цепочке: при её смене он сразу считается нулевым,
  // без лишнего кадра с неверной иконкой (иначе браузер запрашивает уже известную битую).
  const [state, setState] = useState<{ key: string; index: number; loadedSrc?: string }>({ key, index: 0 });
  const index = state.key === key ? state.index : 0;
  const src = chain[index];
  const loaded = src !== undefined && state.loadedSrc === src;

  // Сервер может не отвечать на запрос иконки бесконечно: не ждём вечно.
  useEffect(() => {
    if (!src || loaded || item.customImage) return;
    const timer = window.setTimeout(() => setState((s) => ({ key, index: index + 1, loadedSrc: s.loadedSrc })), STALL_MS);
    return () => window.clearTimeout(timer);
  }, [src, loaded, key, index, item.customImage]);

  const letter = (item.title[0] ?? "?").toUpperCase();
  if (!src) return <span className="favicon-fallback">{letter}</span>;
  return (
    <>
      {!loaded && <span className="favicon-fallback">{letter}</span>}
      <img
        key={src}
        className={loaded ? undefined : "icon-pending"}
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        onLoad={() => {
          setState((s) => ({ key, index: state.key === key ? s.index : 0, loadedSrc: src }));
          if (!item.customImage && src !== item.icon) onResolved?.(src);
        }}
        onError={() => setState((s) => ({ key, index: index + 1, loadedSrc: s.loadedSrc }))}
      />
    </>
  );
}
