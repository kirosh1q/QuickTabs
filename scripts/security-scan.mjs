// Проверка безопасности исходников: npm run security
// Ищет опасные приёмы, перечисляет внешние адреса и проверяет, что защитные настройки Electron на месте.
// Код ничего не скачивает и не запускает: только читает файлы проекта. Подходит и для проверки «со стороны».
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
let failed = 0;
const fail = (msg) => { failed++; console.log(`  ✗ ${msg}`); };
const pass = (msg) => console.log(`  ✓ ${msg}`);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|html|css)$/.test(name)) out.push(p);
  }
  return out;
}
const dirs = ["src", "electron", "scripts"].map((d) => join(root, d));
const files = [...dirs.flatMap((d) => walk(d)), join(root, "index.html"), join(root, "tray.html"), join(root, "vite.config.ts")]
  .filter((f) => existsSync(f) && !f.includes("security-scan"));
const read = (f) => readFileSync(f, "utf8");

console.log(`\n1. Опасные приёмы в коде (${files.length} файлов)`);
const forbidden = [
  [/\beval\s*\(/, "eval()"], [/new\s+Function\s*\(/, "new Function()"], [/child_process/, "запуск программ (child_process)"],
  [/\b(execSync|spawnSync|execFile|execFileSync)\s*\(|(?<![.\w])(exec|spawn)\s*\(/, "запуск процессов"], [/dangerouslySetInnerHTML/, "dangerouslySetInnerHTML"],
  [/\.innerHTML\s*=/, "запись в innerHTML"], [/document\.write/, "document.write"], [/<webview/, "тег webview"],
  [/nodeIntegration\s*:\s*true/, "nodeIntegration: true"], [/contextIsolation\s*:\s*false/, "contextIsolation: false"],
  [/sandbox\s*:\s*false/, "sandbox: false"], [/webSecurity\s*:\s*false/, "webSecurity: false"],
  [/allowRunningInsecureContent/, "allowRunningInsecureContent"], [/enableRemoteModule|@electron\/remote/, "модуль remote"],
  [/executeJavaScript/, "executeJavaScript"], [/setLoginItemSettings/, "автозапуск при входе в систему"],
  [/autoUpdater/, "автообновление (скачивание кода из сети)"], [/sendBeacon|XMLHttpRequest/, "отправка данных (телеметрия)"],
  [/registry|HKEY_/i, "работа с реестром"],
];
let hits = 0;
const isDevTool = (f) => relative(root, f).startsWith("scripts") || relative(root, f).startsWith("vite.config");
const shipped = files.filter((f) => !isDevTool(f));
for (const f of shipped) {
  const text = read(f);
  for (const [re, name] of forbidden) if (re.test(text)) { hits++; fail(`${name}: ${relative(root, f)}`); }
}
if (!hits) pass(`в коде программы (${shipped.length} файлов) ничего из списка опасного не найдено`);
for (const f of files.filter((f) => isDevTool(f) && /child_process/.test(read(f)))) {
  console.log(`    справка: ${relative(root, f)} запускает программы, но это инструмент разработки, в приложение он не входит`);
}

console.log("\n2. Внешние адреса, зашитые в код (куда приложение может обращаться само)");
const hosts = new Map();
for (const f of files) for (const m of read(f).matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) {
  const h = m[1].toLowerCase(); (hosts.get(h) ?? hosts.set(h, new Set()).get(h)).add(relative(root, f));
}
for (const [h, fs] of [...hosts].sort()) console.log(`    ${h.padEnd(28)} ${[...fs].join(", ")}`);
const allowed = new Set(["www.google.com", "example.com", "github.com", "example.org", "a.example", "new.example", "cdn.example.org"]);
const unexpected = [...hosts.keys()].filter((h) => !allowed.has(h) && !h.endsWith(".example"));
unexpected.length ? fail(`неожиданные адреса: ${unexpected.join(", ")}`) : pass("реальный внешний адрес один: www.google.com (значки сайтов, получает только домен); остальное — примеры в подсказках");

console.log("\n3. Защитные настройки Electron (electron/main.ts)");
const main = read(join(root, "electron/main.ts"));
const must = [
  [/contextIsolation:\s*true/, "contextIsolation: true (страница отделена от Node.js)"],
  [/nodeIntegration:\s*false/, "nodeIntegration: false"],
  [/sandbox:\s*true/, "sandbox: true"],
  [/setWindowOpenHandler/, "новые окна блокируются"],
  [/will-navigate/, "переходы на чужие адреса блокируются"],
  [/setPermissionRequestHandler[\s\S]*callback\(false\)/, "разрешения (камера, геолокация и т.п.) запрещены"],
  [/spellcheck:\s*false[\s\S]*setSpellCheckerEnabled\(false\)/, "проверка орфографии отключена (иначе Chromium скачивает словари с серверов Google)"],
  [/requestSingleInstanceLock/, "один экземпляр приложения"],
  [/function fromOurWindow/, "команды принимаются только от своих окон"],
  [/protocol === "http:" \|\| u\.protocol === "https:"/, "во внешнем браузере открываются только http/https"],
  [/normalizeData\(raw\)/, "данные из окна проверяются перед записью"],
  [/MAX_EXCHANGE_BYTES/, "ограничен размер импортируемого файла"],
];
for (const [re, name] of must) re.test(main) ? pass(name) : fail(`нет: ${name}`);

// Не только «обработчик есть», но и «условие в нём строгое»: ошибки такого рода сканер раньше не замечал.
const mustNot = [
  [/startsWith\(\s*DEV_URL\s*\)/, "проверка своей страницы по началу строки (обход через user@host)"],
  [/startsWith\(\s*["']file:\/\/["']\s*\)/, "любой file:// считается своей страницей"],
];
for (const [re, name] of mustNot) re.test(main) ? fail(`опасный приём в electron/main.ts: ${name}`) : pass(`нет: ${name}`);
/MAX_DATA_BYTES/.test(main) ? pass("размер сохраняемых данных ограничен") : fail("нет ограничения размера данных при сохранении");
const htmlMeta = read(join(root, "src/core/htmlMeta.ts"));
/<!--\[\\s\\S\]\*\?-->/.test(htmlMeta.replace(/\/\*[\s\S]*?\*\//g, "")) ? fail("htmlMeta: регулярное выражение для комментариев (квадратичное время)") : pass("htmlMeta: комментарии вырезаются за один проход");

console.log("\n4. Зависимости и установка");
const pkg = JSON.parse(read(join(root, "package.json")));
const scripts = Object.keys(pkg.scripts ?? {}).filter((s) => /^(pre|post)?(install|prepare|publish)$/.test(s));
scripts.length ? fail(`скрипты автозапуска при установке: ${scripts.join(", ")}`) : pass("в package.json нет скриптов, выполняющихся при установке");
const runtime = Object.keys(pkg.dependencies ?? {});
runtime.length ? fail(`runtime-зависимости: ${runtime.join(", ")}`) : pass("runtime-зависимостей нет (все пакеты в devDependencies), но React и шрифт Inter упаковываются в dist/ при сборке: их лицензии в THIRD-PARTY-NOTICES.md");
existsSync(join(root, "THIRD-PARTY-NOTICES.md")) ? pass("THIRD-PARTY-NOTICES.md на месте") : fail("нет THIRD-PARTY-NOTICES.md (лицензии React и шрифта Inter)");
console.log(`    инструменты сборки (в программу не попадают): ${Object.keys(pkg.devDependencies ?? {}).join(", ")}`);

console.log("\n5. Контрольные суммы собранной версии (SHA-256)");
for (const f of ["dist-electron/main.cjs", "dist-electron/preload.cjs", "dist/index.html", "dist/tray.html"]) {
  const p = join(root, f);
  console.log(`    ${existsSync(p) ? createHash("sha256").update(readFileSync(p)).digest("hex") : "(нет: выполните npm run build и npm run build:electron)"}  ${f}`);
}

console.log(failed ? `\nИтог: найдено проблем: ${failed}\n` : "\nИтог: проблем не найдено\n");
process.exit(failed ? 1 : 0);
