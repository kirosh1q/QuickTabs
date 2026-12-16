import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { checkSite, formatMs, describeAvailability, runPool } from "../src/shared/availability";
import { placePopup } from "../src/shared/trayPlacement";

let server: http.Server;
let base = "";
before(async () => {
  server = http.createServer((req, res) => {
    const delay = Number(new URL(req.url ?? "/", "http://x").searchParams.get("delay") ?? 0);
    if (req.url?.startsWith("/hang")) return; // не отвечаем
    setTimeout(() => { res.statusCode = req.url?.startsWith("/err") ? 500 : 200; res.end("x".repeat(2000)); }, delay);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const O = { timeoutMs: 1500, slowMs: 300 };

describe("проверка доступности", () => {
  test("быстрый сайт: online с задержкой", async () => {
    const r = await checkSite(base + "/ok", O);
    assert.equal(r.state, "online");
    assert.ok(r.state === "online" && r.ms >= 1 && r.ms < 300);
  });
  test("медленный сайт: slow, а не «нет соединения»", async () => {
    const r = await checkSite(base + "/ok?delay=450", O);
    assert.equal(r.state, "slow");
    assert.ok(r.state === "slow" && r.ms >= 440);
  });
  test("ответ 500 всё равно означает, что соединение есть", async () => {
    assert.equal((await checkSite(base + "/err", O)).state, "online");
  });
  test("закрытый порт: offline (error)", async () => {
    const r = await checkSite("http://127.0.0.1:1/", O);
    assert.deepEqual([r.state, r.state === "offline" && r.reason], ["offline", "error"]);
  });
  test("сервер молчит: offline (timeout) вовремя", async () => {
    const t0 = Date.now();
    const r = await checkSite(base + "/hang", { ...O, timeoutMs: 400 });
    assert.deepEqual([r.state, r.state === "offline" && r.reason], ["offline", "timeout"]);
    assert.ok(Date.now() - t0 < 1500);
  });
  test("не http(s): offline без обращения к сети", async () => {
    assert.equal((await checkSite("file:///etc/passwd", O)).state, "offline");
  });
  test("порог «медленно» задаётся настройкой", async () => {
    assert.equal((await checkSite(base + "/ok?delay=100", { ...O, slowMs: 50 })).state, "slow");
    assert.equal((await checkSite(base + "/ok?delay=100", { ...O, slowMs: 5000 })).state, "online");
  });
  test("тексты для интерфейса", () => {
    assert.equal(formatMs(87), "87 мс");
    assert.equal(formatMs(1250), "1,3 с");
    assert.equal(describeAvailability({ state: "offline", reason: "timeout", at: 0 }, 5000).label, "нет соединения");
    assert.match(describeAvailability({ state: "offline", reason: "timeout", at: 0 }, 5000).hint, /5 с.*VPN/);
  });
  test("пул: не больше N одновременно, все выполнены", async () => {
    let active = 0, peak = 0, done = 0;
    await runPool([...Array(12).keys()], 4, async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 15)); active--; done++; });
    assert.equal(done, 12);
    assert.ok(peak <= 4 && peak > 1);
  });
});

describe("положение панели трея", () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }; // рабочая область без панели задач снизу
  const size = { width: 320, height: 400 };
  test("панель задач снизу: панель над иконкой, по центру иконки", () => {
    const p = placePopup({ x: 1700, y: 1040, width: 24, height: 40 }, size, area);
    assert.equal(p.x, 1700 + 12 - 160);
    assert.ok(p.y + size.height <= 1040 - 8 + 1);
  });
  test("иконка у правого края: панель не выходит за экран", () => {
    const p = placePopup({ x: 1900, y: 1040, width: 24, height: 40 }, size, area);
    assert.ok(p.x + size.width <= 1920 - 8);
  });
  test("панель задач сверху: панель под иконкой", () => {
    const p = placePopup({ x: 1000, y: -40, width: 24, height: 40 }, size, { x: 0, y: 40, width: 1920, height: 1040 });
    assert.ok(p.y >= 40);
  });
  test("границы иконки неизвестны: правый нижний угол", () => {
    const p = placePopup({ x: 0, y: 0, width: 0, height: 0 }, size, area);
    assert.deepEqual(p, { x: 1920 - 320 - 8, y: 1040 - 400 - 8 });
  });
});
