import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import type { Readable } from "node:stream";
import { SiteMetaError, assertPublicHostLiteral, safeLookup } from "./netGuard";
import { looksLikeBlockPage, parseHead } from "./htmlMeta";

export interface SiteMeta {
  /** Готовое название для карточки. */
  title: string;
  /** Кандидаты в иконки, лучший первым. Пробовать по очереди, пока одна не загрузится. */
  icons: string[];
  /** Адрес после всех редиректов. */
  finalUrl: string;
  /** Если данные получены не полностью, здесь причина (показывать мягко, не как ошибку). */
  warning?: string;
}

export interface SiteMetaOptions {
  /** Разрешить локальные и внутренние адреса (нужно только для тестов или осознанного режима). */
  allowPrivateNetwork?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  acceptLanguage?: string;
  userAgent?: string;
}

const DEFAULTS = {
  timeoutMs: 8000,
  maxBytes: 1_048_576,
  maxRedirects: 5,
  acceptLanguage: "ru-RU,ru;q=0.9,en;q=0.8",
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
};

interface Hop {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

export function parseUserUrl(input: string): URL {
  const text = (input ?? "").trim();
  if (!text || text.length > 2048) throw new SiteMetaError("INVALID_URL", "Некорректная ссылка");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new SiteMetaError("INVALID_URL", "Некорректная ссылка");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SiteMetaError("INVALID_URL", "Поддерживаются только ссылки http и https");
  }
  return url;
}

const hostTitle = (url: URL) => url.hostname.replace(/^www\./i, "");

function mapNetworkError(err: unknown, timeoutMs: number): SiteMetaError {
  if (err instanceof SiteMetaError) return err;
  const e = err as NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException };
  const code = e.code ?? e.cause?.code;
  if (e.name === "AbortError" || e.name === "TimeoutError" || code === "ABORT_ERR" || code === "ETIMEDOUT") {
    return new SiteMetaError("TIMEOUT", `Сайт не ответил за ${Math.round(timeoutMs / 1000)} с`, { cause: err });
  }
  const text: Record<string, string> = {
    ENOTFOUND: "Сайт не найден (ошибка DNS)",
    EAI_AGAIN: "Не удалось определить адрес сайта (DNS)",
    ECONNREFUSED: "Соединение отклонено",
    ECONNRESET: "Соединение разорвано",
    EHOSTUNREACH: "Сайт недоступен из этой сети",
    ENETUNREACH: "Сайт недоступен из этой сети",
  };
  const certificate = typeof code === "string" && /CERT|SSL|TLS/i.test(code);
  const message = (code && text[code]) || (certificate ? `Проблема с сертификатом (${code})` : `Сетевая ошибка${code ? ` (${code})` : ""}`);
  return new SiteMetaError("NETWORK", message, { cause: err });
}

/** Находит конец <head> в уже прочитанных данных, чтобы не качать страницу целиком. */
const HEAD_END = /<\/head\s*>/i;

function requestOnce(url: URL, o: Required<SiteMetaOptions>, signal: AbortSignal): Promise<Hop> {
  return new Promise<Hop>((resolve, reject) => {
    try {
      if (!o.allowPrivateNetwork) assertPublicHostLiteral(url.hostname);
    } catch (e) {
      return reject(e);
    }
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      url,
      {
        method: "GET",
        agent: false,
        signal,
        // Проверка IP в момент соединения (защита от DNS-rebinding).
        lookup: o.allowPrivateNetwork ? undefined : (safeLookup as never),
        headers: {
          "User-Agent": o.userAgent,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": o.acceptLanguage,
          "Accept-Encoding": "gzip, deflate, br",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        // Тело читаем только у успешных ответов; редиректы и ошибки не качаем.
        if (status < 200 || status >= 300) {
          res.destroy();
          return resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
        }
        const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
        let stream: Readable = res;
        if (encoding === "gzip" || encoding === "x-gzip") stream = res.pipe(zlib.createGunzip());
        else if (encoding === "deflate") stream = res.pipe(zlib.createInflate());
        else if (encoding === "br") stream = res.pipe(zlib.createBrotliDecompress());

        const chunks: Buffer[] = [];
        let total = 0;
        let tail = "";
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          res.destroy();
          stream.destroy();
          resolve({ status, headers: res.headers, body: Buffer.concat(chunks) });
        };
        const fail = (err: unknown) => {
          if (finished) return;
          if (chunks.length) return finish(); // есть частичные данные: разберём, что успели получить
          finished = true;
          reject(err);
        };
        stream.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          total += chunk.length;
          const text = tail + chunk.toString("latin1");
          tail = text.slice(-8);
          if (total >= o.maxBytes || HEAD_END.test(text)) finish();
        });
        stream.on("end", finish);
        stream.on("error", fail);
        res.on("error", fail);
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function decodeBody(buf: Buffer, contentType: string): string {
  let charset = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1];
  if (!charset) {
    charset = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(buf.subarray(0, 4096).toString("latin1"))?.[1];
  }
  try {
    return new TextDecoder(charset ?? "utf-8").decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

function fallback(finalUrl: URL, warning: string): SiteMeta {
  return {
    title: hostTitle(finalUrl),
    icons: [new URL("/favicon.ico", finalUrl).href],
    finalUrl: finalUrl.href,
    warning,
  };
}

const clip = (s: string, n = 100) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * Получает название и иконки сайта по ссылке.
 * Бросает SiteMetaError при невозможности подключиться; при «плохом» ответе сайта
 * (блокировка, 404, не HTML) возвращает результат с полем warning.
 */
export async function fetchSiteMeta(input: string, options: SiteMetaOptions = {}): Promise<SiteMeta> {
  const o = { ...DEFAULTS, allowPrivateNetwork: false, ...options } as Required<SiteMetaOptions>;
  let current = parseUserUrl(input);
  const signal = AbortSignal.timeout(o.timeoutMs);

  let hop: Hop | undefined;
  for (let i = 0; i <= o.maxRedirects; i++) {
    try {
      hop = await requestOnce(current, o, signal);
    } catch (err) {
      throw mapNetworkError(err, o.timeoutMs);
    }
    const location = hop.headers.location;
    if (hop.status >= 300 && hop.status < 400 && location) {
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new SiteMetaError("NETWORK", "Сайт вернул некорректный редирект");
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") {
        throw new SiteMetaError("INVALID_URL", "Редирект на неподдерживаемый адрес");
      }
      current = next;
      hop = undefined;
      continue;
    }
    break;
  }
  if (!hop) throw new SiteMetaError("TOO_MANY_REDIRECTS", "Слишком много перенаправлений");

  if (hop.status < 200 || hop.status >= 300) {
    const hint = [401, 403, 429, 503].includes(hop.status) ? ", возможно, защита от ботов" : "";
    return fallback(current, `Сайт ответил HTTP ${hop.status}${hint}`);
  }
  const contentType = String(hop.headers["content-type"] ?? "");
  if (contentType && !/html|xml/i.test(contentType)) {
    return fallback(current, "Адрес ведёт не на веб-страницу");
  }

  const parsed = parseHead(decodeBody(hop.body, contentType), current);
  const isRoot = current.pathname === "/" || current.pathname === "";
  const candidate = clip((isRoot && parsed.siteName) || parsed.title || parsed.siteName || "");
  const blockedTitle = candidate !== "" && looksLikeBlockPage(candidate);

  const icons = blockedTitle ? [] : parsed.icons;
  const defaultIcon = new URL("/favicon.ico", current).href;
  if (!icons.includes(defaultIcon)) icons.push(defaultIcon);

  return {
    title: candidate && !blockedTitle ? candidate : hostTitle(current),
    icons,
    finalUrl: current.href,
    warning: blockedTitle ? "Сайт показал страницу проверки или ошибку, название взято из адреса" : undefined,
  };
}
