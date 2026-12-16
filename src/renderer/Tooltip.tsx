import {
  Children, cloneElement, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type DragEvent, type FocusEvent, type MouseEvent, type ReactElement, type ReactNode,
} from "react";
import { createPortal } from "react-dom";

// Собственные подсказки вместо системных (атрибута title): единый вид, быстрее появление, умное положение.

type Side = "top" | "bottom" | "left" | "right";
interface Active { el: HTMLElement; text: ReactNode; side: Side }

const SHOW_DELAY = 350;   // первая подсказка появляется через 350 мс
const CHAIN_WINDOW = 250; // если до этого подсказка была только что, следующая без задержки (как в Discord)

let active: Active | null = null;
let timer = 0;
let hiddenAt = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

function show(next: Active) {
  window.clearTimeout(timer);
  const apply = () => { active = next; emit(); };
  if (active !== null || Date.now() - hiddenAt < CHAIN_WINDOW) apply();
  else timer = window.setTimeout(apply, SHOW_DELAY);
}

function hide() {
  window.clearTimeout(timer);
  if (!active) return;
  active = null;
  hiddenAt = Date.now();
  emit();
}

/** Оборачивает один элемент и показывает подсказку при наведении и при фокусе с клавиатуры. */
export default function Tooltip({
  text, side = "top", truncated = false, children,
}: {
  text: ReactNode;
  side?: Side;
  /** Показывать только если текст элемента обрезан многоточием. */
  truncated?: boolean;
  children: ReactElement<Record<string, unknown>>;
}) {
  const child = Children.only(children);
  if (!text) return child;
  const p = child.props as Record<string, ((e: never) => void) | undefined>;
  return cloneElement(child, {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => {
      p.onMouseEnter?.(e as never);
      const el = e.currentTarget;
      if (truncated && el.scrollWidth <= el.clientWidth) return;
      show({ el, text, side });
    },
    onMouseLeave: (e: MouseEvent<HTMLElement>) => { p.onMouseLeave?.(e as never); hide(); },
    onMouseDown: (e: MouseEvent<HTMLElement>) => { p.onMouseDown?.(e as never); hide(); },
    onDragStart: (e: DragEvent<HTMLElement>) => { p.onDragStart?.(e as never); hide(); },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      p.onFocus?.(e as never);
      if (e.currentTarget.matches(":focus-visible")) show({ el: e.currentTarget, text, side });
    },
    onBlur: (e: FocusEvent<HTMLElement>) => { p.onBlur?.(e as never); hide(); },
  });
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));
const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

interface Placed { left: number; top: number; side: Side; arrow: number }

function place(target: HTMLElement, tip: HTMLElement, preferred: Side): Placed {
  const r = target.getBoundingClientRect();
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 10;
  const margin = 8;
  const room: Record<Side, number> = { top: r.top, bottom: vh - r.bottom, left: r.left, right: vw - r.right };
  const need = (s: Side) => (s === "top" || s === "bottom" ? th : tw) + gap + margin;
  let side = preferred;
  if (room[side] < need(side) && room[OPPOSITE[side]] >= need(OPPOSITE[side])) side = OPPOSITE[side];

  if (side === "top" || side === "bottom") {
    const left = clamp(r.left + r.width / 2 - tw / 2, margin, vw - tw - margin);
    const top = clamp(side === "top" ? r.top - th - gap : r.bottom + gap, margin, vh - th - margin);
    return { left, top, side, arrow: clamp(r.left + r.width / 2 - left, 14, tw - 14) };
  }
  const top = clamp(r.top + r.height / 2 - th / 2, margin, vh - th - margin);
  const left = clamp(side === "left" ? r.left - tw - gap : r.right + gap, margin, vw - tw - margin);
  return { left, top, side, arrow: clamp(r.top + r.height / 2 - top, 12, th - 12) };
}

/** Один раз на окно: рисует активную подсказку поверх всего. */
export function TooltipHost() {
  const t = useSyncExternalStore(subscribe, () => active);
  const ref = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);

  useLayoutEffect(() => {
    if (!t || !ref.current) return setPlaced(null);
    setPlaced(place(t.el, ref.current, t.side));
  }, [t]);

  useEffect(() => {
    if (!t) return;
    const off = () => hide();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    window.addEventListener("scroll", off, true);
    window.addEventListener("blur", off);
    window.addEventListener("resize", off);
    window.addEventListener("keydown", onKey);
    // Элемент могли удалить из страницы, пока подсказка открыта.
    let raf = 0;
    const watch = () => {
      if (!t.el.isConnected) hide();
      else raf = requestAnimationFrame(watch);
    };
    raf = requestAnimationFrame(watch);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", off, true);
      window.removeEventListener("blur", off);
      window.removeEventListener("resize", off);
      window.removeEventListener("keydown", onKey);
    };
  }, [t]);

  if (!t) return null;
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className={`tooltip tooltip-${placed?.side ?? t.side}${placed ? " ready" : ""}`}
      style={placed ? ({ left: placed.left, top: placed.top, "--arrow": `${placed.arrow}px` } as React.CSSProperties) : { left: 0, top: 0 }}
    >
      {t.text}
      <span className="tooltip-arrow" />
    </div>,
    document.body
  );
}
