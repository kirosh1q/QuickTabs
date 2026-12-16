// Разбор <head> страницы: название и иконки. Без зависимостей, терпим к «грязному» HTML.

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–",
  hellip: "…", laquo: "«", raquo: "»", copy: "©", reg: "®", trade: "™", middot: "·",
  bull: "•", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[body.toLowerCase()] ?? whole;
  });
}

function parseAttrs(src: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const name = m[1].toLowerCase();
    if (!out.has(name)) out.set(name, decodeEntities(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return out;
}

const cleanText = (s: string) => decodeEntities(s).replace(/\s+/g, " ").trim();

// Заголовки страниц-заглушек: защита от ботов, ошибки сервера. Это не название сайта.
const BLOCK_TITLES = [
  /^just a moment/i, /^attention required/i, /^access denied/i, /^checking your browser/i,
  /^error[: ]/i, /^\d{3}\s+(forbidden|not found|bad gateway|service unavailable)/i,
  /^(403|404|502|503)\b/, /^robot check/i, /^are you a (human|robot)/i, /ddos protection/i,
  /^security check/i, /^один момент/i, /^доступ (запрещ|ограничен)/i,
];
export const looksLikeBlockPage = (title: string) => BLOCK_TITLES.some((re) => re.test(title));

export interface ParsedHead {
  title?: string;
  siteName?: string;
  icons: string[];
}

/** Размер иконки в пикселях по атрибуту sizes ("32x32 48x48", "any"). */
function iconSize(sizes: string | undefined, isSvg: boolean, isApple: boolean): number {
  if (sizes) {
    if (/any/i.test(sizes)) return 96;
    const nums = [...sizes.matchAll(/(\d+)x(\d+)/gi)].map((m) => Math.max(+m[1], +m[2]));
    if (nums.length) return Math.max(...nums);
  }
  return isSvg ? 96 : isApple ? 180 : 32;
}

/** Чем ближе к 64 px (с запасом для HiDPI), тем лучше; слишком мелкие штрафуются сильнее. */
function iconScore(size: number, isSvg: boolean): number {
  const base = size >= 64 ? -0.4 * Math.log2(size / 64) : -Math.log2(64 / size);
  return base + (isSvg ? 0.2 : 0);
}

/**
 * Убирает комментарии за один проход. Регулярное выражение /<!--[\s\S]*?-->/g на странице из
 * множества незакрытых «<!--» работает за квадратичное время (256 КБ ≈ 4 с, 1 МБ ≈ минута) и
 * замораживает главный процесс, поэтому здесь indexOf: каждый символ просматривается один раз.
 * Незакрытый комментарий, как и в браузере, поглощает остаток страницы.
 */
export function stripComments(html: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const start = html.indexOf("<!--", i);
    if (start < 0) return out + html.slice(i);
    out += html.slice(i, start);
    const end = html.indexOf("-->", start + 4);
    if (end < 0) return out;
    i = end + 3;
  }
}

interface RawTag {
  name: string;
  attrs: string;
  /** Позиция сразу после «>». */
  end: number;
}

/**
 * Теги <title>, <link> и <meta> по порядку, за один проход (без регулярок с откатами).
 * Если «>» дальше нет, разбор останавливается: хвост без закрытия тега тегом не считается.
 */
function* headTags(head: string): Generator<RawTag> {
  let i = 0;
  while ((i = head.indexOf("<", i)) >= 0) {
    const close = head.indexOf(">", i + 1);
    if (close < 0) return;
    const inner = head.slice(i + 1, close);
    const m = /^(title|link|meta)(?=[\s/>]|$)/i.exec(inner);
    if (m) yield { name: m[1].toLowerCase(), attrs: inner.slice(m[1].length), end: close + 1 };
    i = close + 1;
  }
}

export function parseHead(html: string, baseUrl: URL): ParsedHead {
  const noComments = stripComments(html);
  const headEnd = noComments.search(/<\/head\s*>/i);
  const head = headEnd >= 0 ? noComments.slice(0, headEnd) : noComments;

  let title: string | undefined;
  let titleSearched = false; // закрывающий </title> ищем один раз: иначе N незакрытых тегов дают N проходов до конца
  let siteName: string | undefined;
  const found: Array<{ href: string; score: number }> = [];

  for (const tag of headTags(head)) {
    if (tag.name === "title") {
      if (titleSearched) continue;
      titleSearched = true;
      const closing = /<\/title\s*>/gi;
      closing.lastIndex = tag.end;
      const m = closing.exec(head);
      if (m) title = cleanText(head.slice(tag.end, m.index));
      continue;
    }
    const attrs = parseAttrs(tag.attrs);
    if (tag.name === "meta") {
      const key = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase();
      const content = attrs.get("content");
      if (content && (key === "og:site_name" || (key === "application-name" && !siteName))) {
        siteName = cleanText(content);
      }
      continue;
    }
    const rel = (attrs.get("rel") ?? "").toLowerCase().split(/\s+/);
    const isApple = rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed");
    if (!rel.includes("icon") && !isApple) continue;
    const rawHref = attrs.get("href")?.trim();
    if (!rawHref) continue;
    let url: URL;
    try {
      url = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    // Только http(s): javascript:, data:, file: и прочее отбрасываем.
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    const isSvg = /svg/i.test(attrs.get("type") ?? "") || /\.svg$/i.test(url.pathname);
    found.push({ href: url.href, score: iconScore(iconSize(attrs.get("sizes"), isSvg, isApple), isSvg) });
  }

  found.sort((a, b) => b.score - a.score); // сортировка стабильная: при равенстве порядок страницы
  const icons = [...new Set(found.map((f) => f.href))];
  return { title: title || undefined, siteName: siteName || undefined, icons };
}
