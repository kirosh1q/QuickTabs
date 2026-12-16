import type { Bookmark } from "../shared/model";

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

// Адрес во внутренней сети во внешние сервисы не отправляем.
function isPrivateHost(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":") || !host.includes(".") || /\.(local|lan|internal|home)$/i.test(host);
}

const isHttp = (u: string) => /^https?:\/\//i.test(u);

/**
 * Цепочка иконок для одной закладки, как делает браузер: пробуем по очереди, пока одна не загрузится.
 * 1) запомненная рабочая  2) найденные на сайте  3) /favicon.ico  4) сервис Google (получает только домен)
 * Если не загрузилась ни одна, интерфейс показывает букву.
 */
export function iconChain(b: Pick<Bookmark, "url" | "icons" | "icon">): string[] {
  const list: string[] = [];
  if (b.icon) list.push(b.icon);
  list.push(...b.icons);
  try {
    const u = new URL(b.url);
    list.push(new URL("/favicon.ico", u).href);
    const host = u.hostname;
    if (!isPrivateHost(host)) list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`);
  } catch {
    /* некорректный адрес: остаётся только то, что уже есть */
  }
  return [...new Set(list.filter(isHttp))];
}

/** Загружает картинку пользователя и сжимает до 128×128, чтобы не раздувать хранилище. */
export async function fileToIconDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Выберите файл изображения");
  if (file.size > 5 * 1024 * 1024) throw new Error("Файл больше 5 МБ");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const el = new Image();
      el.onload = () => ok(el);
      el.onerror = () => fail(new Error("Не удалось прочитать изображение"));
      el.src = url;
    });
    const size = 128;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Не удалось обработать изображение");
    const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
