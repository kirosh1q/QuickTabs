/** Приводит путь к виду для сравнения: без хвостовых слэшей, а в Windows ещё и без учёта регистра. */
export function normalizeFolder(p: string, platform: string): string {
  const trimmed = p.replace(/[\\/]+$/, "");
  return platform === "win32" ? trimmed.replace(/\//g, "\\").toLowerCase() : trimmed;
}

/** Одна и та же папка? (справка показывает «импорт и экспорт» одной строкой, если да) */
export const sameFolder = (a: string, b: string, platform: string): boolean =>
  normalizeFolder(a, platform) === normalizeFolder(b, platform);
