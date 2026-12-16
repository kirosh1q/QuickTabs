import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import { fetchSiteMeta, SiteMetaError } from "../src/core";
import { isPublicAddress } from "../src/core/netGuard";
import { decodeEntities } from "../src/core/htmlMeta";

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;
const html = (body: string): Handler => (_q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(body); };

let secretHits = 0;
const routes: Record<string, Handler> = {
  "/ok": html('<html><head><title>Hello</title><link rel="icon" href="/i.png"></head></html>'),
  "/order": html('<title>Order</title><link href="/a.ico" rel="icon">'),
  "/multiline": html("<title>\n  Multi\n  line\n</title>"),
  "/attrs": html('<title data-x="1">Tom &amp; Jerry &#39;x&#39; &lt;b&gt;</title>'),
  "/sizes": html('<title>S</title><link rel="icon" href="/16.png" sizes="16x16"><link rel="icon" href="/192.png" sizes="192x192"><link rel="icon" href="/64.png" sizes="64x64"><link rel="alternate icon" type="image/png" href="/alt.png">'),
  "/svg": html('<title>G</title><link rel="icon" type="image/svg+xml" href="/f.svg"><link rel="alternate icon" type="image/png" href="/f.png">'),
  "/unsafe": html('<title>U</title><link rel="icon" href="javascript:alert(1)"><link rel="icon" href="data:image/png;base64,AAAA"><link rel="icon" href="//cdn.example.org/proto.png">'),
  "/redir": (_q, r) => { r.statusCode = 302; r.setHeader("location", "/deep/page/"); r.end(); },
  "/deep/page/": html('<title>Deep</title><link rel="icon" href="icon.png">'),
  "/loop": (_q, r) => { r.statusCode = 302; r.setHeader("location", "/loop"); r.end(); },
  "/to-file": (_q, r) => { r.statusCode = 302; r.setHeader("location", "file:///etc/passwd"); r.end(); },
  "/notfound": (_q, r) => { r.statusCode = 404; r.setHeader("content-type", "text/html"); r.end("<title>My Great Site</title>"); },
  "/forbidden": (_q, r) => { r.statusCode = 403; r.setHeader("content-type", "text/html"); r.end("<title>Access denied</title>"); },
  "/cf": html("<title>Attention Required! | Cloudflare</title>"),
  "/json": (_q, r) => { r.setHeader("content-type", "application/json"); r.end('{"a":"<title>fake</title>"}'); },
  "/hang": () => { /* не отвечаем */ },
  "/cp1251": (_q, r) => {
    r.setHeader("content-type", "text/html");
    r.end(Buffer.concat([Buffer.from('<meta charset="windows-1251"><title>'), Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), Buffer.from("</title>")]));
  },
  "/gzip": (_q, r) => { r.setHeader("content-type", "text/html"); r.setHeader("content-encoding", "gzip"); r.end(zlib.gzipSync("<title>Gzipped</title>")); },
  "/br": (_q, r) => { r.setHeader("content-type", "text/html"); r.setHeader("content-encoding", "br"); r.end(zlib.brotliCompressSync("<title>Brotli</title>")); },
  "/": html('<title>Very long SEO title for the main page | Site</title><meta property="og:site_name" content="MySite">'),
  "/article": html('<title>Article title</title><meta property="og:site_name" content="MySite">'),
  "/internal-secret": (_q, r) => { secretHits++; html("<title>SECRET</title>")(_q, r); },
  "/huge-head": (_q, r) => bigStream(r, "<html><head><title>Big</title></head>"),
  "/huge-nohead": (_q, r) => bigStream(r, "<html>"),
};

function bigStream(r: http.ServerResponse, prefix: string) {
  r.setHeader("content-type", "text/html");
  r.write(prefix);
  const chunk = Buffer.alloc(1024 * 1024, "a");
  let sent = 0;
  const send = () => {
    while (sent < 200) { sent++; if (!r.write(chunk)) { r.once("drain", send); return; } }
    r.end();
  };
  r.on("error", () => {}); r.on("close", () => { sent = 1e9; });
  send();
}

let server: http.Server;
let base = "";
const LOCAL = { allowPrivateNetwork: true, timeoutMs: 3000 };

before(async () => {
  server = http.createServer((req, res) => {
    const handler = routes[(req.url ?? "").split("?")[0]];
    if (!handler) { res.statusCode = 404; res.end("nf"); return; }
    handler(req, res);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

describe("разбор страницы (логика)", () => {
  test("обычная страница", async () => {
    const r = await fetchSiteMeta(base + "/ok", LOCAL);
    assert.equal(r.title, "Hello");
    assert.equal(r.icons[0], base + "/i.png");
    assert.equal(r.warning, undefined);
  });
  test("href раньше rel в <link>", async () => {
    assert.equal((await fetchSiteMeta(base + "/order", LOCAL)).icons[0], base + "/a.ico");
  });
  test("многострочный <title>", async () => {
    assert.equal((await fetchSiteMeta(base + "/multiline", LOCAL)).title, "Multi line");
  });
  test("<title> с атрибутами и HTML-сущностями", async () => {
    assert.equal((await fetchSiteMeta(base + "/attrs", LOCAL)).title, "Tom & Jerry 'x' <b>");
  });
  test("выбор иконки по размеру: ближе к 64 лучше, мелкая хуже", async () => {
    const icons = (await fetchSiteMeta(base + "/sizes", LOCAL)).icons;
    assert.equal(icons[0], base + "/64.png");
    assert.ok(icons.indexOf(base + "/192.png") < icons.indexOf(base + "/16.png"));
  });
  test("svg и запасной png (как у GitHub) оба попадают в список", async () => {
    const icons = (await fetchSiteMeta(base + "/svg", LOCAL)).icons;
    assert.deepEqual(icons.slice(0, 2), [base + "/f.svg", base + "/f.png"]);
  });
  test("javascript: и data: иконки отбрасываются, //cdn разворачивается", async () => {
    const icons = (await fetchSiteMeta(base + "/unsafe", LOCAL)).icons;
    assert.ok(icons.every((u) => /^https?:\/\//.test(u)));
    assert.ok(icons.includes("http://cdn.example.org/proto.png"));
  });
  test("/favicon.ico всегда есть в конце как запасной", async () => {
    const icons = (await fetchSiteMeta(base + "/ok", LOCAL)).icons;
    assert.equal(icons.at(-1), base + "/favicon.ico");
  });
  test("главная страница: берётся og:site_name, внутренняя: заголовок", async () => {
    assert.equal((await fetchSiteMeta(base + "/", LOCAL)).title, "MySite");
    assert.equal((await fetchSiteMeta(base + "/article", LOCAL)).title, "Article title");
  });
  test("кодировка windows-1251", async () => {
    assert.equal((await fetchSiteMeta(base + "/cp1251", LOCAL)).title, "Привет");
  });
  test("сжатие gzip и brotli", async () => {
    assert.equal((await fetchSiteMeta(base + "/gzip", LOCAL)).title, "Gzipped");
    assert.equal((await fetchSiteMeta(base + "/br", LOCAL)).title, "Brotli");
  });
  test("редирект: относительная иконка строится от конечного адреса", async () => {
    const r = await fetchSiteMeta(base + "/redir", LOCAL);
    assert.equal(r.finalUrl, base + "/deep/page/");
    assert.equal(r.icons[0], base + "/deep/page/icon.png");
  });
  test("декодер сущностей", () => {
    assert.equal(decodeEntities("a&nbsp;b &mdash; &#x41;&#66; &unknown;"), "a b — AB &unknown;");
  });
});

describe("ответы сайта, которым нельзя доверять", () => {
  test("404: название берётся из адреса, а не со страницы ошибки", async () => {
    const r = await fetchSiteMeta(base + "/notfound", LOCAL);
    assert.equal(r.title, "127.0.0.1");
    assert.match(r.warning ?? "", /404/);
  });
  test("403 (защита от ботов): подсказка в warning", async () => {
    const r = await fetchSiteMeta(base + "/forbidden", LOCAL);
    assert.equal(r.title, "127.0.0.1");
    assert.match(r.warning ?? "", /403.*защита от ботов/);
  });
  test("страница проверки Cloudflare с кодом 200 не становится названием", async () => {
    const r = await fetchSiteMeta(base + "/cf", LOCAL);
    assert.equal(r.title, "127.0.0.1");
    assert.ok(r.warning);
  });
  test("не HTML (JSON)", async () => {
    const r = await fetchSiteMeta(base + "/json", LOCAL);
    assert.equal(r.title, "127.0.0.1");
    assert.match(r.warning ?? "", /не на веб-страницу/);
  });
});

describe("обработка ошибок и ресурсов", () => {
  test("сервер молчит: TIMEOUT в срок", async () => {
    const t0 = Date.now();
    await assert.rejects(fetchSiteMeta(base + "/hang", { ...LOCAL, timeoutMs: 400 }), (e: SiteMetaError) => e.code === "TIMEOUT");
    assert.ok(Date.now() - t0 < 1500);
  });
  test("закрытый порт: NETWORK с понятным сообщением", async () => {
    await assert.rejects(fetchSiteMeta("http://127.0.0.1:1/", LOCAL), (e: SiteMetaError) => e.code === "NETWORK" && /отклонено/.test(e.message));
  });
  test("бесконечный редирект: TOO_MANY_REDIRECTS", async () => {
    await assert.rejects(fetchSiteMeta(base + "/loop", LOCAL), (e: SiteMetaError) => e.code === "TOO_MANY_REDIRECTS");
  });
  test("редирект на file://: отклоняется", async () => {
    await assert.rejects(fetchSiteMeta(base + "/to-file", LOCAL), (e: SiteMetaError) => e.code === "INVALID_URL");
  });
  test("огромная страница с </head> в начале: быстро и без роста памяти", async () => {
    const rss0 = process.memoryUsage().rss; const t0 = Date.now();
    const r = await fetchSiteMeta(base + "/huge-head", LOCAL);
    assert.equal(r.title, "Big");
    assert.ok(Date.now() - t0 < 2000);
    assert.ok(process.memoryUsage().rss - rss0 < 150 * 1048576);
  });
  test("огромный поток без </head>: чтение обрывается по лимиту", async () => {
    const rss0 = process.memoryUsage().rss; const t0 = Date.now();
    const r = await fetchSiteMeta(base + "/huge-nohead", LOCAL);
    assert.equal(r.title, "127.0.0.1");
    assert.ok(Date.now() - t0 < 2000);
    assert.ok(process.memoryUsage().rss - rss0 < 150 * 1048576);
  });
});

describe("безопасность: SSRF и недопустимые ссылки", () => {
  const port = () => base.split(":").pop();
  const blockedTargets = () => [
    `${base}/internal-secret`, `http://localhost:${port()}/internal-secret`, `http://[::1]:${port()}/`,
    "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "http://192.168.1.1/", "http://172.16.0.1/",
    "http://100.64.0.1/", "http://0.0.0.0/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:10.0.0.1]/",
    "http://2130706433/", "http://0x7f.1/",
  ];
  test("внутренние и локальные адреса блокируются по умолчанию", async () => {
    secretHits = 0;
    for (const u of blockedTargets()) {
      await assert.rejects(fetchSiteMeta(u, { timeoutMs: 2000 }), (e: SiteMetaError) => e.code === "BLOCKED_ADDRESS", u);
    }
    assert.equal(secretHits, 0, "сервер «внутреннего ресурса» не должен получать запросов");
  });
  test("недопустимые схемы и мусор: INVALID_URL", async () => {
    for (const u of ["file:///etc/passwd", "ftp://example.com", "javascript:alert(1)", "not a url", "", "http://" + "a".repeat(3000)]) {
      await assert.rejects(fetchSiteMeta(u), (e: SiteMetaError) => e.code === "INVALID_URL", u.slice(0, 30));
    }
  });
  test("isPublicAddress", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"]) assert.equal(isPublicAddress(ip), true, ip);
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.31.0.1", "169.254.1.1", "fe80::1", "fd00::1", "::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "not-an-ip"]) assert.equal(isPublicAddress(ip), false, ip);
  });
});
