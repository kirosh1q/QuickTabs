// Проверка доступности сайта С КОМПЬЮТЕРА ПОЛЬЗОВАТЕЛЯ (а не с сервера): запрос идёт из самого приложения,
// поэтому результат отражает его сеть, в том числе то, включён ли VPN.
//
// Как это работает: fetch в режиме no-cors не даёт прочитать ответ, но завершается успешно, когда сайт
// ответил, и падает, когда соединения нет (DNS, блокировка, обрыв, таймаут). Этого достаточно для вопроса
// «могу ли я сейчас зайти». Замеряется время до получения заголовков ответа, оно включает установку
// соединения (DNS + TCP + TLS), поэтому первая проверка обычно медленнее последующих.

export type Availability =
  | { state: "online"; ms: number; at: number }
  | { state: "slow"; ms: number; at: number }
  | { state: "offline"; reason: "timeout" | "error"; at: number };

export interface CheckOptions {
  timeoutMs: number;
  slowMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export async function checkSite(url: string, o: CheckOptions): Promise<Availability> {
  const doFetch = o.fetchImpl ?? fetch;
  const now = o.now ?? (() => performance.now());
  if (!/^https?:\/\//i.test(url)) return { state: "offline", reason: "error", at: Date.now() };

  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, o.timeoutMs);
  const started = now();
  try {
    const res = await doFetch(url, {
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      // Редиректы выполняются движком. Пробовали redirect: "manual", чтобы публичный сайт не мог направить запрос
      // во внутреннюю сеть, но в Chromium вместе с no-cors это даёт ошибку и все сайты с редиректом (http → https)
      // стали бы «нет соединения». Риск описан в SECURITY.md; полное решение: проверять доступность в главном процессе.
      redirect: "follow",
      referrerPolicy: "no-referrer",
      signal: ctrl.signal,
    });
    const ms = Math.max(1, Math.round(now() - started));
    // Тело страницы не нужно: останавливаем загрузку сразу после получения заголовков.
    void res.body?.cancel().catch(() => {});
    ctrl.abort();
    return { state: ms > o.slowMs ? "slow" : "online", ms, at: Date.now() };
  } catch {
    return { state: "offline", reason: timedOut ? "timeout" : "error", at: Date.now() };
  } finally {
    clearTimeout(timer);
  }
}

export function formatMs(ms: number): string {
  return ms < 1000 ? `${ms} мс` : `${(ms / 1000).toFixed(1).replace(".", ",")} с`;
}

export function describeAvailability(a: Availability, timeoutMs: number): { label: string; hint: string } {
  switch (a.state) {
    case "online":
      return { label: formatMs(a.ms), hint: `Сайт отвечает, задержка ${formatMs(a.ms)}` };
    case "slow":
      return { label: formatMs(a.ms), hint: `Сайт отвечает медленно: ${formatMs(a.ms)}` };
    case "offline":
      return {
        label: "нет соединения",
        hint:
          (a.reason === "timeout" ? `Нет ответа за ${Math.round(timeoutMs / 1000)} с.` : "Не удалось подключиться.") +
          " Если другие сайты работают, возможно, нужен VPN.",
      };
  }
}

/** Выполняет `worker` для всех элементов, не более `limit` одновременно. */
export async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(lanes);
}
