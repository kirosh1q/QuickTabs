import { useCallback, useEffect, useRef, useState } from "react";
import type { AppData } from "../shared/model";
import { getStore } from "./dataStore";

/** Данные приложения + функция `update`, которая применяет изменение и сразу сохраняет. */
export function useAppData() {
  const [data, setData] = useState<AppData | null>(null);
  const ref = useRef<AppData | null>(null);

  useEffect(() => {
    const store = getStore();
    let alive = true;
    store.load().then((d) => {
      if (!alive) return;
      ref.current = d;
      setData(d);
    });
    // Изменения из другого окна применяем без повторного сохранения, иначе окна зациклятся.
    const off = store.subscribe((d) => {
      ref.current = d;
      setData(d);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  const update = useCallback((fn: (d: AppData) => AppData) => {
    const cur = ref.current;
    if (!cur) return;
    const next = fn(cur);
    if (next === cur) return;
    ref.current = next;
    setData(next);
    void getStore().save(next).catch(() => {});
  }, []);

  return { data, update };
}
