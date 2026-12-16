import { useCallback, useEffect, useRef, useState } from "react";
import { checkSite, runPool, type Availability } from "../shared/availability";

export type SiteStatus = Availability & { url: string };

interface Item { id: string; url: string }
interface Thresholds { slowMs: number; timeoutMs: number }

const CONCURRENCY = 6;
const FOCUS_MAX_AGE = 15_000; // при возврате в окно перепроверяем то, что старше 15 с (например, после включения VPN)
const TICK_MS = 60_000;

/**
 * Проверяет доступность ссылок из списка: при появлении, при возврате в окно, раз в минуту и по кнопке.
 * Результаты хранятся только в памяти.
 */
export function useAvailability(items: Item[], t: Thresholds) {
  const [status, setStatus] = useState<Record<string, SiteStatus>>({});
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const statusRef = useRef(status);
  statusRef.current = status;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const tRef = useRef(t);
  tRef.current = t;
  const running = useRef(new Set<string>());
  const alive = useRef(true);

  const refresh = useCallback(async (maxAgeMs: number) => {
    const now = Date.now();
    const todo = itemsRef.current.filter((it) => {
      if (running.current.has(it.id)) return false;
      const s = statusRef.current[it.id];
      return !s || s.url !== it.url || now - s.at >= maxAgeMs;
    });
    if (!todo.length) return;
    todo.forEach((it) => running.current.add(it.id));
    setChecking((prev) => new Set([...prev, ...todo.map((it) => it.id)]));
    await runPool(todo, CONCURRENCY, async (it) => {
      const result = await checkSite(it.url, tRef.current);
      running.current.delete(it.id);
      if (!alive.current) return;
      setStatus((prev) => ({ ...prev, [it.id]: { ...result, url: it.url } }));
      setChecking((prev) => {
        const next = new Set(prev);
        next.delete(it.id);
        return next;
      });
    });
  }, []);

  const key = items.map((i) => `${i.id}|${i.url}`).join("\n");
  useEffect(() => {
    void refresh(60_000); // список изменился: проверяем новые и устаревшие ссылки
  }, [key, refresh]);

  useEffect(() => {
    alive.current = true;
    const onFocus = () => void refresh(FOCUS_MAX_AGE);
    const onVisible = () => document.visibilityState === "visible" && onFocus();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void refresh(TICK_MS - 5000), TICK_MS);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  return { status, checking, refreshNow: () => refresh(0), refreshStale: () => refresh(FOCUS_MAX_AGE) };
}
