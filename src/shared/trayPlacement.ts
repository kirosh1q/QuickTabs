export interface Rect { x: number; y: number; width: number; height: number }

/**
 * Где показать всплывающую панель трея: рядом с иконкой, не выходя за рабочую область экрана.
 * Панель задач снизу (обычный случай): панель над иконкой; сверху: под иконкой.
 */
export function placePopup(tray: Rect, size: { width: number; height: number }, area: Rect, gap = 8): { x: number; y: number } {
  const margin = 8;
  const noBounds = tray.width === 0 && tray.height === 0;
  const clampX = (x: number) => Math.min(Math.max(x, area.x + margin), area.x + area.width - size.width - margin);
  const clampY = (y: number) => Math.min(Math.max(y, area.y + margin), area.y + area.height - size.height - margin);
  if (noBounds) return { x: clampX(area.x + area.width), y: clampY(area.y + area.height) }; // правый нижний угол
  const taskbarOnTop = tray.y + tray.height / 2 < area.y + area.height / 2;
  const x = tray.x + tray.width / 2 - size.width / 2;
  const y = taskbarOnTop ? tray.y + tray.height + gap : tray.y - size.height - gap;
  return { x: Math.round(clampX(x)), y: Math.round(clampY(y)) };
}
