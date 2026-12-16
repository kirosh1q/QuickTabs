import type { SiteMeta } from "../core";

export type { SiteMeta };

export class ApiError extends Error {
  constructor(message: string, public readonly code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

// Единая точка доступа к получению данных сайта.
// В приложении (Electron) запрос выполняет главный процесс, в браузере это dev-API Vite.
export async function fetchMeta(url: string): Promise<SiteMeta> {
  const bridge = window.quicktabs;
  if (bridge) {
    const r = await bridge.fetchMeta(url);
    if (!r.ok) throw new ApiError(r.error, r.code);
    return r.meta;
  }
  let res: Response;
  try {
    res = await fetch(`/api/meta?url=${encodeURIComponent(url)}`);
  } catch {
    throw new ApiError("Нет связи с локальным сервером приложения");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Ошибка ${res.status}`, data.code);
  return data as SiteMeta;
}
