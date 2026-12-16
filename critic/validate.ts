// Проверка отчёта агента: структура по схеме и, главное, соответствие реальному коду.
// Агент может «выдумать» строку или цитату; здесь каждая цитата ищется в файле рядом с указанной строкой.
import fs from "node:fs";
import { resolveInside, ToolError } from "./tools";

const SEVERITY = ["high", "medium", "low", "info"];
const CATEGORY = ["security", "correctness", "robustness", "tests", "maintainability", "docs", "licensing"];
const CONFIDENCE = ["high", "medium", "low"];
const TOP = ["agent", "target", "createdAt", "scope", "findings", "limitations"];
const F_KEYS = ["id", "title", "severity", "category", "file", "line", "evidence", "explanation", "recommendation", "confidence", "triage"];
const F_REQUIRED = F_KEYS.filter((k) => k !== "triage");
const WINDOW = 2;

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  stats: { total: number; bySeverity: Record<string, number>; byConfidence: Record<string, number>; evidenceVerified: number };
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const isStr = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

export function validateReport(report: unknown, root: string): ValidationResult {
  const errors: string[] = [];
  const stats = { total: 0, bySeverity: {} as Record<string, number>, byConfidence: {} as Record<string, number>, evidenceVerified: 0 };
  const done = (): ValidationResult => ({ ok: errors.length === 0, errors, stats });
  if (!report || typeof report !== "object" || Array.isArray(report)) { errors.push("Отчёт должен быть объектом JSON"); return done(); }
  const r = report as Record<string, unknown>;
  for (const k of TOP) if (!(k in r)) errors.push(`Нет поля «${k}»`);
  for (const k of Object.keys(r)) if (!TOP.includes(k)) errors.push(`Лишнее поле «${k}»`);
  if (!Array.isArray(r.findings)) { errors.push("«findings» должен быть массивом"); return done(); }
  if (r.findings.length > 20) errors.push(`Замечаний ${r.findings.length}, а допустимо не больше 20`);
  if (!Array.isArray(r.scope) || !r.scope.every(isStr)) errors.push("«scope» должен быть списком путей");
  if (!Array.isArray(r.limitations)) errors.push("«limitations» должен быть списком");
  if (typeof r.createdAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.createdAt)) errors.push("«createdAt» в формате ГГГГ-ММ-ДД");

  const ids = new Set<string>();
  r.findings.forEach((raw, idx) => {
    const tag = `Замечание #${idx + 1}`;
    if (!raw || typeof raw !== "object") return void errors.push(`${tag}: не объект`);
    const f = raw as Record<string, unknown>;
    const id = typeof f.id === "string" ? f.id : "?";
    const at = `${tag} (${id})`;
    for (const k of F_REQUIRED) if (!(k in f)) errors.push(`${at}: нет поля «${k}»`);
    for (const k of Object.keys(f)) if (!F_KEYS.includes(k)) errors.push(`${at}: лишнее поле «${k}»`);
    if (typeof f.id !== "string" || !/^C-\d{2}$/.test(f.id)) errors.push(`${at}: id вида C-01`);
    else if (ids.has(f.id)) errors.push(`${at}: повторяющийся id`);
    else ids.add(f.id);
    if (!isStr(f.title) || f.title.length > 120) errors.push(`${at}: title от 1 до 120 символов`);
    if (!SEVERITY.includes(f.severity as string)) errors.push(`${at}: severity ∈ ${SEVERITY.join("/")}`);
    if (!CATEGORY.includes(f.category as string)) errors.push(`${at}: category ∈ ${CATEGORY.join("/")}`);
    if (!CONFIDENCE.includes(f.confidence as string)) errors.push(`${at}: confidence ∈ ${CONFIDENCE.join("/")}`);
    for (const k of ["explanation", "recommendation"]) if (!isStr(f[k])) errors.push(`${at}: «${k}» пусто`);
    stats.total++;
    stats.bySeverity[String(f.severity)] = (stats.bySeverity[String(f.severity)] ?? 0) + 1;
    stats.byConfidence[String(f.confidence)] = (stats.byConfidence[String(f.confidence)] ?? 0) + 1;

    // Сверка с кодом.
    if (!isStr(f.file) || !Number.isInteger(f.line) || (f.line as number) < 1 || !isStr(f.evidence) || f.evidence.length > 240) {
      return void errors.push(`${at}: file/line/evidence заданы неверно`);
    }
    let lines: string[];
    try {
      lines = fs.readFileSync(resolveInside(root, f.file), "utf8").split(/\r?\n/);
    } catch (e) {
      return void errors.push(`${at}: файл «${f.file}» недоступен (${e instanceof ToolError ? e.message : "ошибка чтения"})`);
    }
    const line = f.line as number;
    if (line > lines.length) return void errors.push(`${at}: в «${f.file}» только ${lines.length} строк, а указана ${line}`);
    const near = norm(lines.slice(Math.max(0, line - 1 - WINDOW), line + WINDOW).join(" "));
    if (norm(f.evidence) && near.includes(norm(f.evidence))) stats.evidenceVerified++;
    else errors.push(`${at}: цитата не найдена в «${f.file}» рядом со строкой ${line} (возможна выдумка агента)`);
  });
  return done();
}
