// Тесты практики 5 (аудит безопасности): по одному набору на каждую найденную и исправленную проблему.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isPublicAddress } from "../src/core/netGuard";
import { parseHead, stripComments } from "../src/core/htmlMeta";
import { isOwnUrl } from "../src/shared/ownUrl";
import { MAX_BOOKMARKS, MAX_FOLDERS, normalizeData } from "../src/shared/model";

describe("A-01: разбор HTML не зависит квадратично от размера страницы (ReDoS)", () => {
  const base = new URL("https://example.com/");
  const MB = 1024 * 1024;
  const hostile: Record<string, string> = {
    "незакрытые комментарии": "<!--".repeat(MB / 4),
    "<title> без закрытия": "<title>".repeat(MB / 7),
    "<link без «>»": "<link ".repeat(MB / 6),
    "кавычки без закрытия": '<meta content="'.repeat(MB / 15) + ">",
  };
  for (const [name, html] of Object.entries(hostile)) {
    test(`1 МБ: ${name} разбирается быстро`, () => {
      const t = Date.now();
      parseHead(html, base);
      assert.ok(Date.now() - t < 500, `разбор занял ${Date.now() - t} мс`);
    });
  }
  test("комментарии по-прежнему вырезаются, незакрытый поглощает остаток", () => {
    assert.equal(stripComments("a<!-- x -->b<!-- y -->c"), "abc");
    assert.equal(stripComments("a<!-- never closed <title>t</title>"), "a");
  });
  test("значения из закомментированных тегов не попадают в результат", () => {
    const r = parseHead('<!-- <title>Старое</title> --><title>Новое</title><!-- <link rel="icon" href="/x.png"> -->', base);
    assert.equal(r.title, "Новое");
    assert.deepEqual(r.icons, []);
  });
});

describe("A-02: «своя» страница определяется по разобранному адресу, а не по началу строки", () => {
  const dev = { devUrl: "http://127.0.0.1:5173" };
  test("dev-сервер: свои адреса проходят", () => {
    assert.ok(isOwnUrl("http://127.0.0.1:5173/index.html", dev));
    assert.ok(isOwnUrl("http://127.0.0.1:5173/tray.html?x=1", dev));
  });
  test("dev-сервер: userinfo-обход и похожий порт отклоняются", () => {
    assert.equal(isOwnUrl("http://127.0.0.1:5173@evil.example/", dev), false);
    assert.equal(isOwnUrl("http://127.0.0.1:51730/", dev), false);
    assert.equal(isOwnUrl("https://127.0.0.1:5173/", dev), false);
  });
  const dist = { distDirUrl: "file:///app/resources/app/dist" };
  test("собранная версия: только файлы из папки dist", () => {
    assert.ok(isOwnUrl("file:///app/resources/app/dist/index.html", dist));
    assert.ok(isOwnUrl("file:///app/resources/app/dist/tray.html", dist));
  });
  test("собранная версия: чужие файлы, «..», соседняя папка и не-file отклоняются", () => {
    assert.equal(isOwnUrl("file:///C:/Users/me/evil.html", dist), false);
    assert.equal(isOwnUrl("file:///app/resources/app/dist/../secret.html", dist), false);
    assert.equal(isOwnUrl("file:///app/resources/app/dist/%2e%2e/secret.html", dist), false);
    assert.equal(isOwnUrl("file:///app/resources/app/dist-evil/index.html", dist), false);
    assert.equal(isOwnUrl("https://example.com/", dist), false);
  });
  test("мусор и пустые правила: отклоняется", () => {
    assert.equal(isOwnUrl("не адрес", dist), false);
    assert.equal(isOwnUrl("file:///x", {}), false);
  });
});

describe("A-04: адреса во внутреннюю сеть, спрятанные в IPv6", () => {
  const hidden = ["::127.0.0.1", "::7f00:1", "::a00:1", "2002:7f00:1::", "2002:c0a8:101::",
    "2001:0:4136:e378:8000:63bf:3fff:fdd2", "fec0::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::1", "::"];
  for (const ip of hidden) test(`${ip} заблокирован`, () => assert.equal(isPublicAddress(ip), false));
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2a00:1450:4010:c08::64"]) {
    test(`${ip} по-прежнему разрешён`, () => assert.equal(isPublicAddress(ip), true));
  }
});

describe("A-03: размер данных ограничен", () => {
  test("число закладок и папок ограничено", () => {
    const bookmarks = Array.from({ length: MAX_BOOKMARKS + 50 }, (_, i) => ({ id: `b${i}`, url: `https://e.com/${i}`, title: "t" }));
    const folders = Array.from({ length: MAX_FOLDERS + 50 }, (_, i) => ({ id: `f${i}`, name: `Папка ${i}` }));
    const d = normalizeData({ bookmarks, folders });
    assert.equal(d.bookmarks.length, MAX_BOOKMARKS);
    assert.equal(d.folders.length, MAX_FOLDERS);
  });
  test("обычные данные не страдают", () => {
    const d = normalizeData({ bookmarks: [{ id: "a", url: "https://e.com", title: "t" }], folders: [] });
    assert.equal(d.bookmarks.length, 1);
  });
});
