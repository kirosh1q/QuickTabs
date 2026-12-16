// Инструменты агента-критика. Принцип минимальных прав: только чтение внутри проекта и три фиксированные проверки.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const MAX_READ_LINES = 400;
export const MAX_FILE_BYTES = 200 * 1024;
export const MAX_GREP_HITS = 50;

// Что агенту видеть нельзя: секреты, служебные папки, результаты сборки.
const DENIED = [
  /(^|\/)\.env(\..*)?$/i, /(^|\/)\.git(\/|$)/, /(^|\/)node_modules(\/|$)/, /(^|\/)release(\/|$)/,
  /\.(pem|key|p12|pfx|crt)$/i, /(^|\/)id_(rsa|ed25519)/i, /(^|\/)(secrets?|credentials?)[^/]*$/i,
];

export class ToolError extends Error {}

/** Превращает путь от агента в абсолютный внутри проекта или бросает ошибку. */
export function resolveInside(root: string, rel: unknown): string {
  if (typeof rel !== "string" || !rel || rel.includes("\0")) throw new ToolError("Некорректный путь");
  if (path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) throw new ToolError("Абсолютные пути запрещены");
  const norm = rel.replace(/\\/g, "/");
  if (norm.split("/").includes("..")) throw new ToolError("Выход за пределы проекта запрещён");
  if (DENIED.some((re) => re.test(norm))) throw new ToolError(`Доступ к «${norm}» закрыт`);
  const abs = path.resolve(root, norm);
  const realRoot = fs.realpathSync(root);
  let real: string;
  try { real = fs.realpathSync(abs); } catch { throw new ToolError("Файл не найден"); }
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new ToolError("Ссылка ведёт за пределы проекта");
  return real;
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "dist-electron", "release"]);

export function listFiles(root: string, dir = ".", limit = 300): string[] {
  const start = dir === "." ? fs.realpathSync(root) : resolveInside(root, dir);
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of fs.readdirSync(d).sort()) {
      if (out.length >= limit) return;
      const p = path.join(d, name);
      const rel = path.relative(fs.realpathSync(root), p).split(path.sep).join("/");
      if (DENIED.some((re) => re.test(rel))) continue;
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { if (!SKIP_DIRS.has(name)) walk(p); } else out.push(rel);
    }
  };
  walk(start);
  return out;
}

export function readFile(root: string, rel: string, from = 1, to = from + MAX_READ_LINES - 1): string {
  const abs = resolveInside(root, rel);
  const st = fs.statSync(abs);
  if (!st.isFile()) throw new ToolError("Это не файл");
  if (st.size > MAX_FILE_BYTES) throw new ToolError(`Файл больше ${MAX_FILE_BYTES / 1024} КБ`);
  const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
  const a = Math.max(1, Math.floor(from));
  const b = Math.min(lines.length, Math.floor(to), a + MAX_READ_LINES - 1);
  return lines.slice(a - 1, b).map((l, i) => `${a + i}\t${l}`).join("\n");
}

/** Буквальный поиск (не регулярное выражение): у самого инструмента не должно быть ReDoS. */
export function grep(root: string, needle: string): Array<{ file: string; line: number; text: string }> {
  if (!needle || needle.length > 100) throw new ToolError("Строка поиска: от 1 до 100 символов");
  const hits: Array<{ file: string; line: number; text: string }> = [];
  for (const f of listFiles(root)) {
    if (!/\.(ts|tsx|mjs|json|md|css|html)$/.test(f) || /package-lock/.test(f)) continue;
    let text: string;
    try { text = readFile(root, f, 1, Number.MAX_SAFE_INTEGER).split("\n").map((l) => l.replace(/^\d+\t/, "")).join("\n"); } catch { continue; }
    text.split("\n").forEach((l, i) => { if (hits.length < MAX_GREP_HITS && l.includes(needle)) hits.push({ file: f, line: i + 1, text: l.trim().slice(0, 200) }); });
  }
  return hits;
}

// Фиксированные команды: агент выбирает только название, а не текст команды.
export const CHECKS = ["test", "security", "typecheck"] as const;
export type CheckName = (typeof CHECKS)[number];

export function runCheck(root: string, name: string): { name: string; ok: boolean; exitCode: number | null; output: string } {
  if (!(CHECKS as readonly string[]).includes(name)) throw new ToolError(`Неизвестная проверка «${name}». Допустимы: ${CHECKS.join(", ")}`);
  const bin = (rel: string) => path.join(root, "node_modules", rel);
  let cmd: string;
  let args: string[];
  if (name === "security") { cmd = process.execPath; args = ["scripts/security-scan.mjs"]; }
  else if (name === "typecheck") { cmd = process.execPath; args = [bin("typescript/bin/tsc"), "--noEmit"]; }
  else {
    const files = fs.readdirSync(path.join(root, "test")).filter((f) => f.endsWith(".test.ts")).map((f) => `test/${f}`);
    const tsx = bin("tsx/dist/cli.mjs");
    if (fs.existsSync(tsx)) { cmd = process.execPath; args = [tsx, "--test", ...files]; } else { cmd = "tsx"; args = ["--test", ...files]; }
  }
  const r = spawnSync(cmd, args, { cwd: root, encoding: "utf8", timeout: 300_000, shell: false, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, CI: "1" } });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? `\n${r.error.message}` : ""}`;
  return { name, ok: r.status === 0, exitCode: r.status, output: output.length > 20_000 ? `${output.slice(0, 10_000)}\n…[обрезано]…\n${output.slice(-10_000)}` : output };
}
