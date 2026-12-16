// Сравнение первой версии fetchSiteMeta с текущей на одних и тех же сценариях: npm run compare
import http from "node:http";
import { fetchSiteMeta as v1 } from "./src/legacy/fetchSiteMeta.v1";
import { fetchSiteMeta as v2, SiteMetaError } from "./src/core";

type H = (req: http.IncomingMessage, res: http.ServerResponse) => void;
const html = (b: string): H => (_q, r) => { r.setHeader("content-type", "text/html"); r.end(b); };
let secretHits = 0;
const big: H = (_q, r) => {
  r.setHeader("content-type", "text/html");
  const chunk = Buffer.alloc(1024 * 1024, "a"); let sent = 0;
  r.on("close", () => { sent = 1e9; });
  const go = () => { while (sent < 200) { sent++; if (!r.write(chunk)) { r.once("drain", go); return; } } r.end("<title>late</title>"); };
  go();
};
const routes: Record<string, H> = {
  "/order": html('<title>Order</title><link href="/a.ico" rel="icon">'),
  "/multiline": html("<title>\n  Multi\n  line\n</title>"),
  "/attrs": html('<title data-x="1">Tom &amp; Jerry</title>'),
  "/notfound": (_q, r) => { r.statusCode = 404; r.setHeader("content-type", "text/html"); r.end("<title>404 Not Found</title>"); },
  "/json": (_q, r) => { r.setHeader("content-type", "application/json"); r.end('{"title":"<title>fake</title>"}'); },
  "/hang": () => {},
  "/huge": big,
  "/jsicon": html('<title>J</title><link rel="icon" href="javascript:alert(1)">'),
  "/redir": (_q, r) => { r.statusCode = 302; r.setHeader("location", "/deep/page/"); r.end(); },
  "/deep/page/": html('<title>Deep</title><link rel="icon" href="icon.png">'),
  "/entities": html("<title>Tom &amp; Jerry &#39;x&#39;</title>"),
  "/internal-secret": (_q, r) => { secretHits++; html("<title>SECRET INTERNAL PAGE</title>")(_q, r); },
};
const server = http.createServer((q, r) => { const h = routes[(q.url ?? "").split("?")[0]]; if (h) h(q, r); else { r.statusCode = 404; r.end(); } });

const race = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<string>((ok) => setTimeout(() => ok(`НЕ ЗАВЕРШИЛАСЬ за ${ms / 1000} с`), ms))]);
const show = (r: unknown) => (typeof r === "string" ? r : JSON.stringify(r));

async function run(label: string, f: () => Promise<unknown>, ms = 3000) {
  const rss0 = process.memoryUsage().rss; const t0 = Date.now();
  let out: string;
  try {
    const r = await race(f(), ms);
    out = show(r);
  } catch (e) {
    out = `ОШИБКА${e instanceof SiteMetaError ? ` [${e.code}]` : ""}: ${(e as Error).message}`;
  }
  const mb = Math.round((process.memoryUsage().rss - rss0) / 1048576);
  return `${label}: ${out}  (${Date.now() - t0} мс${mb > 50 ? `, память +${mb} МБ` : ""})`;
}

server.listen(0, "127.0.0.1", async () => {
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const L = { allowPrivateNetwork: true, timeoutMs: 3000 };
  const rows: Array<[string, string, string]> = [
    ["1. href раньше rel", "/order", "/order"], ["2. Многострочный <title>", "/multiline", "/multiline"],
    ["3. <title> с атрибутами и &amp;", "/attrs", "/attrs"], ["4. Ответ 404", "/notfound", "/notfound"],
    ["5. Не HTML (JSON)", "/json", "/json"], ["6. Сервер молчит", "/hang", "/hang"],
    ["7. Поток 200 МБ", "/huge", "/huge"], ["8. Иконка javascript:", "/jsicon", "/jsicon"],
    ["9. Редирект + относительная иконка", "/redir", "/redir"], ["10. Сущности &#39;", "/entities", "/entities"],
  ].map((x) => x as [string, string, string]);
  for (const [name, path] of rows.map((r) => [r[0], r[1]])) {
    console.log(`\n${name}`);
    console.log("  " + await run("v1", () => v1(base + path), 4000));
    console.log("  " + await run("v2", () => v2(base + path, L), 4000));
  }
  console.log("\n11. SSRF: ссылка на внутренний адрес (внутренний сервер считает обращения)");
  secretHits = 0;
  console.log("  " + await run("v1", () => v1(base + "/internal-secret")), "| обращений к внутреннему серверу:", secretHits);
  secretHits = 0;
  console.log("  " + await run("v2", () => v2(base + "/internal-secret", { timeoutMs: 3000 })), "| обращений к внутреннему серверу:", secretHits);
  server.closeAllConnections(); server.close(); process.exit(0);
});
