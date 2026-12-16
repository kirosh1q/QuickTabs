// Версия 1: результат первого простого промпта (практика 1), без правок.
export interface SiteMeta {
  title: string;
  iconUrl: string;
}

export async function fetchSiteMeta(url: string): Promise<SiteMeta> {
  const res = await fetch(url);
  const html = await res.text();

  const titleMatch = html.match(/<title>(.*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : new URL(url).hostname;

  const iconMatch = html.match(
    /<link[^>]+rel=["'](?:shortcut )?icon["'][^>]*href=["']([^"']+)["']/i
  );
  const iconUrl = iconMatch
    ? new URL(iconMatch[1], url).href
    : new URL("/favicon.ico", url).href;

  return { title, iconUrl };
}
