// Командная строка критика:  npm run critic:checks   |   npm run critic:validate -- critic/reports/<файл>.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKS, runCheck } from "./tools";
import { validateReport } from "./validate";

const args = process.argv.slice(2);
// --root <папка>: сверять отчёт с другой копией проекта (например с версией до исправлений: отчёт описывает код на момент ревью).
const rootFlag = args.indexOf("--root");
const rootArg = rootFlag >= 0 ? args.splice(rootFlag, 2)[1] : undefined;
const root = rootArg ? path.resolve(rootArg) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [cmd, arg] = args;

if (cmd === "checks") {
  // Результаты фиксированных проверок в виде JSON: их можно приложить к промпту агента как факты.
  const only = arg ? [arg] : [...CHECKS];
  const results = only.map((n) => { const r = runCheck(root, n); return { name: r.name, ok: r.ok, exitCode: r.exitCode, tail: r.output.split("\n").filter(Boolean).slice(-8) }; });
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
} else if (cmd === "validate" && arg) {
  let data: unknown;
  try { data = JSON.parse(fs.readFileSync(path.resolve(arg), "utf8")); } catch (e) { console.error(`Не удалось прочитать JSON: ${(e as Error).message}`); process.exit(2); }
  const res = validateReport(data, root);
  const s = res.stats;
  console.log(`Замечаний: ${s.total}; по серьёзности: ${Object.entries(s.bySeverity).map(([k, v]) => `${k} ${v}`).join(", ") || "нет"}`);
  console.log(`Цитат найдено в коде: ${s.evidenceVerified} из ${s.total}`);
  if (res.ok) console.log("Отчёт корректен: структура верна, все цитаты подтверждены кодом.");
  else { console.log(`Ошибок: ${res.errors.length}`); res.errors.forEach((e) => console.log(`  ✗ ${e}`)); }
  process.exit(res.ok ? 0 : 1);
} else {
  console.error("Использование:\n  npm run critic:checks [test|security|typecheck]\n  npm run critic:validate -- <отчёт.json> [--root <копия проекта>]");
  process.exit(2);
}
