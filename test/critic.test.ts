// Тесты агента-критика: ограничения инструментов и проверка отчётов.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { grep, listFiles, readFile, resolveInside, runCheck, MAX_READ_LINES } from "../critic/tools";
import { validateReport } from "../critic/validate";

let root = "";
before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "critic-"));
  fs.mkdirSync(path.join(root, "src"));
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.writeFileSync(path.join(root, "src/a.ts"), Array.from({ length: 1000 }, (_, i) => `const v${i} = ${i};`).join("\n"));
  fs.writeFileSync(path.join(root, ".env"), "TOKEN=secret");
  fs.writeFileSync(path.join(root, "node_modules/x.js"), "x");
  fs.writeFileSync(path.join(root, "server.key"), "KEY");
  try { fs.symlinkSync(os.tmpdir(), path.join(root, "src/escape")); } catch { /* без прав на ссылки тест пропустится */ }
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe("инструменты: минимальные права", () => {
  test("секреты, служебные папки и ключи закрыты", () => {
    for (const p of [".env", "node_modules/x.js", "server.key"]) assert.throws(() => resolveInside(root, p), /закрыт/);
  });
  test("выход за проект: «..», абсолютный путь, диск Windows", () => {
    for (const p of ["../x", "src/../../x", "/etc/passwd", "C:\\Windows\\win.ini"]) assert.throws(() => resolveInside(root, p));
  });
  test("символическая ссылка наружу не работает", { skip: !fs.existsSync(path.join(root, "src/escape")) }, () => {
    assert.throws(() => readFile(root, "src/escape/anything"));
  });
  test("чтение ограничено окном строк, нумерация идёт от запрошенной", () => {
    const out = readFile(root, "src/a.ts", 10, 5000).split("\n");
    assert.equal(out.length, MAX_READ_LINES);
    assert.ok(out[0].startsWith("10\t"));
  });
  test("список файлов не показывает закрытое", () => {
    const files = listFiles(root);
    assert.deepEqual(files, ["src/a.ts"]);
  });
  test("поиск буквальный: спецсимволы не работают как регулярное выражение", () => {
    assert.equal(grep(root, "const v5 = 5;").length, 1);
    assert.equal(grep(root, "v.*").length, 0);
    assert.throws(() => grep(root, "x".repeat(101)));
  });
  test("run_check принимает только имена из списка, текст команды не выполняется", () => {
    for (const bad of ["rm -rf /", "test; ls", "../scripts/x", ""]) assert.throws(() => runCheck(root, bad), /Неизвестная проверка/);
  });
});

describe("проверка отчёта", () => {
  const base = () => ({
    agent: { name: "critic", promptVersion: "1.0" }, target: { project: "t", version: "1" }, createdAt: "2026-12-09", scope: ["src/a.ts"], limitations: [],
    findings: [{ id: "C-01", title: "t", severity: "low", category: "tests", file: "src/a.ts", line: 6, evidence: "const v5 = 5;", explanation: "e", recommendation: "r", confidence: "high" }],
  });
  test("корректный отчёт проходит, цитата подтверждена", () => {
    const r = validateReport(base(), root);
    assert.deepEqual(r.errors, []);
    assert.equal(r.stats.evidenceVerified, 1);
  });
  test("выдуманная цитата и выдуманная строка отклоняются", () => {
    const a = base(); a.findings[0].evidence = "eval(x)";
    assert.match(validateReport(a, root).errors[0], /цитата не найдена/);
    const b = base(); b.findings[0].line = 5000;
    assert.match(validateReport(b, root).errors[0], /только 1000 строк/);
  });
  test("файл вне проекта и секретный файл отклоняются", () => {
    for (const file of ["../etc/passwd", ".env"]) { const a = base(); a.findings[0].file = file; assert.equal(validateReport(a, root).ok, false); }
  });
  test("повтор id, лишнее поле, неверные перечисления, больше 20 замечаний", () => {
    const a = base(); a.findings.push({ ...a.findings[0] });
    assert.ok(validateReport(a, root).errors.some((e) => /повторяющийся/.test(e)));
    const b = base() as Record<string, unknown>; b.extra = 1;
    assert.ok(validateReport(b, root).errors.some((e) => /Лишнее поле/.test(e)));
    const c = base(); (c.findings[0] as Record<string, unknown>).severity = "critical";
    assert.ok(validateReport(c, root).errors.some((e) => /severity/.test(e)));
    const d = base(); d.findings = Array.from({ length: 21 }, (_, i) => ({ ...d.findings[0], id: `C-${String(i + 1).padStart(2, "0")}` }));
    assert.ok(validateReport(d, root).errors.some((e) => /не больше 20/.test(e)));
  });
  test("не объект и мусор не вызывают исключений", () => {
    for (const x of [null, 5, "s", [], { findings: 5 }]) assert.equal(validateReport(x, root).ok, false);
  });
});
