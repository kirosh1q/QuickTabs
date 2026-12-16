/**
 * Приводит ввод пользователя к ссылке http(s). Возвращает null, если это не ссылка.
 * Парсер URL в Chromium/Electron (в отличие от Node) молча кодирует пробелы в адресе как %20,
 * поэтому пробелы и «странные» адреса отсекаем сами.
 */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  try {
    const u = new URL(hasScheme ? text : `https://${text}`);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname;
    if (!host || host.includes("%")) return null;
    // «foo» без точки и без схемы скорее опечатка, чем адрес. localhost и IPv6 допускаем.
    if (!hasScheme && !host.includes(".") && host !== "localhost" && !host.startsWith("[")) return null;
    return u.href;
  } catch {
    return null;
  }
}
