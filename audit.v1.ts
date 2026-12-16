import http from "node:http";
import { fetchSiteMeta } from "./src/legacy/fetchSiteMeta.v1";

type Case = { name: string; path: string; handler: (req: http.IncomingMessage, res: http.ServerResponse) => void };

const secretHits: string[] = [];

const cases: Case[] = [
  { name: "1. Обычная страница (happy path)", path: "/ok",
    handler: (_q, r) => { r.setHeader("content-type","text/html"); r.end('<html><head><title>Hello</title><link rel="icon" href="/i.png"></head></html>'); } },
  { name: "2. href раньше rel в <link>", path: "/order",
    handler: (_q, r) => { r.setHeader("content-type","text/html"); r.end('<title>Order</title><link href="/a.ico" rel="icon">'); } },
  { name: "3. Многострочный <title>", path: "/multiline",
    handler: (_q, r) => { r.setHeader("content-type","text/html"); r.end('<title>\n  Multi\n  line\n</title>'); } },
  { name: "4. <title> с атрибутом и HTML-сущностями", path: "/entities",
    handler: (_q, r) => { r.setHeader("content-type","text/html"); r.end('<title data-x="1">Tom &amp; Jerry &lt;b&gt;</title>'); } },
  { name: "5. rel=\"shortcut icon\" / \"apple-touch-icon\"", path: "/rel",
    handler: (_q, r) => { r.setHeader("content-type","text/html"); r.end('<title>R</title><link rel="shortcut icon" href="/s.ico">'); } },
  { name: "6. Иконка javascript:/data: URI", path: "/jsicon",
    handler: (_q, r) => { r.setHeader("content-type","text/html"); r.end('<title>J</title><link rel="icon" href="javascript:alert(1)">'); } },
  { name: "7. Редирект на другой хост/путь (относительная иконка)", path: "/redir",
    handler: (_q, r) => { r.statusCode = 302; r.setHeader("location", "/deep/page/"); r.end(); } },
  { name: "8. Страница 404", path: "/notfound",
    handler: (_q, r) => { r.statusCode = 404; r.setHeader("content-type","text/html"); r.end("<title>404 Not Found</title>"); } },
  { name: "9. Не HTML (бинарник / JSON)", path: "/json",
    handler: (_q, r) => { r.setHeader("content-type","application/json"); r.end('{"title":"<title>fake</title>"}'); } },
  { name: "10. Сервер никогда не отвечает (зависание)", path: "/hang",
    handler: () => { /* молчим */ } },
  { name: "11. Огромный ответ (200 МБ потока)", path: "/huge",
    handler: (_q, r) => {
      r.setHeader("content-type","text/html");
      const chunk = Buffer.alloc(1024 * 1024, "a");
      let sent = 0;
      const send = () => { while (sent < 200) { sent++; if (!r.write(chunk)) { r.once("drain", send); return; } } r.end("<title>late</title>"); };
      send();
    } },
  { name: "/internal-secret (SSRF-цель)", path: "/internal-secret",
    handler: (_q, r) => { secretHits.push("hit"); r.setHeader("content-type","text/html"); r.end("<title>SECRET INTERNAL PAGE</title>"); } },
];

const server = http.createServer((req, res) => {
  const c = cases.find((x) => x.path === req.url?.split("?")[0]) ??
            (req.url === "/deep/page/" ? cases[0] : undefined);
  if (!c) { res.statusCode = 404; res.end("nf"); return; }
  c.handler(req, res);
});

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | string> {
  return Promise.race([p, new Promise<any>((r) => setTimeout(() => r("TIMEOUT(>" + ms + "мс)"), ms))]);
}

server.listen(0, "127.0.0.1", async () => {
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  const memBefore = process.memoryUsage().rss;

  for (const c of cases.filter((x) => /^\d+\./.test(x.name))) {
    const t0 = Date.now();
    try {
      const r = await withTimeout(fetchSiteMeta(base + c.path), 4000);
      console.log(`${c.name}\n   -> ${JSON.stringify(r)}  (${Date.now() - t0} мс)`);
    } catch (e: any) {
      console.log(`${c.name}\n   -> ОШИБКА: ${e.message}`);
    }
  }
  console.log(`Память RSS: +${Math.round((process.memoryUsage().rss - memBefore) / 1048576)} МБ после теста 11`);

  console.log("\n--- Тесты на небезопасные схемы / адреса ---");
  for (const u of ["file:///etc/hostname", "ftp://example.com", "not a url", `${base}/internal-secret`]) {
    try {
      const r = await withTimeout(fetchSiteMeta(u), 3000);
      console.log(`${u}\n   -> ${JSON.stringify(r)}`);
    } catch (e: any) {
      console.log(`${u}\n   -> ОШИБКА: ${e.message}`);
    }
  }
  console.log(`\nСервер «внутреннего ресурса» получил запросов: ${secretHits.length}`);
  server.closeAllConnections();
  server.close();
  process.exit(0);
});
