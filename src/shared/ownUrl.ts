// Решает, «своя» ли это страница приложения. Используется, чтобы окно не уходило на чужие адреса.
// Сравнение по началу строки ненадёжно: «http://127.0.0.1:5173@evil.example/» начинается как адрес dev-сервера,
// но ведёт на evil.example, а «file://» без уточнения пускает любой локальный файл. Поэтому сравниваем разобранные части.

export interface OwnUrlRules {
  /** Адрес dev-сервера (только при разработке), например http://127.0.0.1:5173 */
  devUrl?: string;
  /** file:// адрес папки dist собранного приложения, со слэшем на конце. */
  distDirUrl?: string;
}

export function isOwnUrl(url: string, rules: OwnUrlRules): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (rules.devUrl) {
    let dev: URL;
    try {
      dev = new URL(rules.devUrl);
    } catch {
      return false;
    }
    return u.origin === dev.origin && u.username === "" && u.password === "";
  }
  if (rules.distDirUrl) {
    if (u.protocol !== "file:") return false;
    const dir = rules.distDirUrl.endsWith("/") ? rules.distDirUrl : `${rules.distDirUrl}/`;
    // «..» и закодированные «%2e%2e» к этому моменту уже разобраны URL, поэтому выйти из папки нельзя.
    return u.href.toLowerCase().startsWith(dir.toLowerCase());
  }
  return false;
}
