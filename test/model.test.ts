import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  HOME_ID, IMPORTANT_ID, defaultData, normalizeData, addFolder, renameFolder, deleteFolder, moveBookmark,
  setTrayFolder, trayBookmarks, folderCounts, folderNameError, mergeData, type AppData, type Bookmark,
} from "../src/shared/model";

const bm = (id: string, url: string, folderId = HOME_ID): Bookmark => ({ id, url, title: id, icons: [], folderId, createdAt: 1 });
const withBookmarks = (list: Bookmark[]): AppData => ({ ...defaultData(), bookmarks: list });

describe("данные по умолчанию и нормализация", () => {
  test("есть «Главная» и «Важное», трей смотрит на «Важное»", () => {
    const d = defaultData();
    assert.deepEqual(d.folders.map((f) => f.id), [HOME_ID, IMPORTANT_ID]);
    assert.equal(d.settings.trayFolderId, IMPORTANT_ID);
  });
  test("старый формат первой версии (массив с iconUrl) переезжает в «Главную»", () => {
    const d = normalizeData([{ id: "a", url: "https://a.com/", title: "A", iconUrl: "https://a.com/i.png", createdAt: 5 }]);
    assert.equal(d.bookmarks.length, 1);
    assert.equal(d.bookmarks[0].folderId, HOME_ID);
    assert.deepEqual(d.bookmarks[0].icons, ["https://a.com/i.png"]);
    assert.equal(d.folders.length, 2);
  });
  test("мусор вместо данных даёт пустые данные по умолчанию", () => {
    for (const raw of [null, undefined, 42, "x", {}, { bookmarks: "no" }]) {
      const d = normalizeData(raw);
      assert.equal(d.bookmarks.length, 0);
      assert.ok(d.folders.some((f) => f.id === HOME_ID));
    }
  });
  test("«Главная» не может пропасть; удалённое пользователем «Важное» не воскресает", () => {
    const d = normalizeData({ folders: [{ id: "work", name: "Работа" }], bookmarks: [] });
    assert.deepEqual(d.folders.map((f) => f.id), [HOME_ID, "work"]);
    assert.equal(d.settings.trayFolderId, HOME_ID);
  });
  test("ссылки не http(s) отбрасываются (javascript:, file:, data:)", () => {
    const d = normalizeData({ bookmarks: ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x"].map((url, i) => ({ id: String(i), url, title: "x" })) });
    assert.equal(d.bookmarks.length, 0);
  });
  test("опасные иконки и картинки отбрасываются", () => {
    const d = normalizeData({ bookmarks: [{ id: "a", url: "https://a.com/", title: "A", icons: ["javascript:1", "https://ok/i.png"], customImage: "data:text/html;base64,AAAA", icon: "javascript:2" }] });
    assert.deepEqual(d.bookmarks[0].icons, ["https://ok/i.png"]);
    assert.equal(d.bookmarks[0].customImage, undefined);
    assert.equal(d.bookmarks[0].icon, undefined);
  });
  test("закладка с несуществующей папкой попадает в «Главную»; дубли id чинятся", () => {
    const d = normalizeData({ bookmarks: [{ id: "a", url: "https://a.com/", title: "A", folderId: "ghost" }, { id: "a", url: "https://b.com/", title: "B" }] });
    assert.equal(d.bookmarks[0].folderId, HOME_ID);
    assert.notEqual(d.bookmarks[0].id, d.bookmarks[1].id);
  });
  test("пороги ограничены разумными пределами, таймаут больше порога «медленно»", () => {
    const d = normalizeData({ settings: { slowMs: 5, timeoutMs: 10 } });
    assert.equal(d.settings.slowMs, 100);
    assert.ok(d.settings.timeoutMs >= d.settings.slowMs + 500);
    assert.equal(normalizeData({ settings: { slowMs: "x" } }).settings.slowMs, 1000);
  });
  test("повторная нормализация ничего не меняет", () => {
    const once = normalizeData({ bookmarks: [bm("a", "https://a.com/")] });
    assert.deepEqual(normalizeData(once), once);
  });
});

describe("операции с папками", () => {
  test("создание и проверка названия", () => {
    const d = defaultData();
    assert.equal(folderNameError(d, "  "), "Введите название папки");
    assert.match(folderNameError(d, "важное") ?? "", /уже есть/);
    assert.match(folderNameError(d, "x".repeat(41)) ?? "", /Не длиннее/);
    assert.equal(folderNameError(d, "Работа"), null);
    const { data, folder } = addFolder(d, "  Работа ");
    assert.equal(folder.name, "Работа");
    assert.equal(data.folders.length, 3);
  });
  test("переименование: «Главную» нельзя, своё имя можно оставить", () => {
    const { data, folder } = addFolder(defaultData(), "Работа");
    assert.equal(renameFolder(data, HOME_ID, "Дом"), data);
    assert.equal(folderNameError(data, "Работа", folder.id), null);
    assert.equal(renameFolder(data, folder.id, "Учёба").folders.find((f) => f.id === folder.id)?.name, "Учёба");
  });
  test("удаление папки переносит закладки в «Главную», а не теряет", () => {
    const { data, folder } = addFolder(withBookmarks([bm("a", "https://a.com/")]), "Работа");
    const moved = moveBookmark(data, "a", folder.id);
    const after = deleteFolder(moved, folder.id);
    assert.equal(after.folders.some((f) => f.id === folder.id), false);
    assert.equal(after.bookmarks[0].folderId, HOME_ID);
  });
  test("«Главную» удалить нельзя; удаление папки трея возвращает трей на «Главную»", () => {
    const d = defaultData();
    assert.equal(deleteFolder(d, HOME_ID), d);
    const after = deleteFolder(d, IMPORTANT_ID);
    assert.equal(after.settings.trayFolderId, HOME_ID);
  });
  test("перенос закладки: она становится первой в новой папке; в неизвестную папку нельзя", () => {
    const d0 = withBookmarks([bm("a", "https://a.com/", IMPORTANT_ID), bm("b", "https://b.com/"), bm("c", "https://c.com/")]);
    const d1 = moveBookmark(d0, "c", IMPORTANT_ID);
    assert.deepEqual(d1.bookmarks.filter((b) => b.folderId === IMPORTANT_ID).map((b) => b.id), ["c", "a"]);
    assert.equal(moveBookmark(d0, "c", "ghost"), d0);
    assert.equal(moveBookmark(d0, "c", HOME_ID), d0);
  });
  test("папка трея и счётчики", () => {
    const d = withBookmarks([bm("a", "https://a.com/", IMPORTANT_ID), bm("b", "https://b.com/"), bm("c", "https://c.com/", IMPORTANT_ID)]);
    assert.deepEqual(trayBookmarks(d).map((b) => b.id), ["a", "c"]);
    assert.deepEqual(trayBookmarks(setTrayFolder(d, HOME_ID)).map((b) => b.id), ["b"]);
    assert.equal(setTrayFolder(d, "ghost"), d);
    assert.deepEqual({ ...folderCounts(d) }, { [HOME_ID]: 1, [IMPORTANT_ID]: 2 });
  });
});

describe("импорт (слияние)", () => {
  test("добавляет новое, пропускает дубли, сопоставляет папки по названию", () => {
    const { data: base, folder } = addFolder(withBookmarks([bm("a", "https://a.com/")]), "Работа");
    const incoming = normalizeData({
      folders: [{ id: "x", name: "работа" }, { id: "y", name: "Игры" }],
      bookmarks: [
        { id: "1", url: "https://a.com/", title: "дубль", folderId: HOME_ID },
        { id: "2", url: "https://new.com/", title: "N", folderId: "x" },
        { id: "3", url: "https://game.com/", title: "G", folderId: "y" },
      ],
    });
    const { data, added } = mergeData(base, incoming);
    assert.equal(added, 2);
    assert.equal(data.folders.length, base.folders.length + 1);
    assert.equal(data.bookmarks.find((b) => b.url === "https://new.com/")?.folderId, folder.id);
  });
});

import { sameFolder } from "../src/shared/paths";
describe("сравнение папок (справка: импорт и экспорт одной строкой)", () => {
  test("Windows: регистр, слэши и хвостовой слэш не важны", () => {
    assert.equal(sameFolder("C:\\Users\\Ivan\\Documents\\QuickTabs", "c:/users/ivan/documents/quicktabs/", "win32"), true);
    assert.equal(sameFolder("C:\\Users\\Ivan\\Documents\\QuickTabs\\", "C:\\Users\\Ivan\\Documents\\QuickTabs", "win32"), true);
    assert.equal(sameFolder("C:\\Data\\A", "C:\\Data\\B", "win32"), false);
  });
  test("Linux: регистр важен", () => {
    assert.equal(sameFolder("/home/a/QuickTabs", "/home/a/quicktabs", "linux"), false);
    assert.equal(sameFolder("/home/a/QuickTabs/", "/home/a/QuickTabs", "linux"), true);
  });
});

describe("служебные имена вместо идентификаторов (вредоносные данные)", () => {
  const evil = ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty", "a b", "<x>", "", "x".repeat(65), "../../etc"];
  test("такие id папок отбрасываются, их закладки уходят в «Главную»", () => {
    const d = normalizeData({ folders: evil.map((id) => ({ id, name: "п" + id.slice(0, 5) })), bookmarks: evil.map((f, i) => ({ id: `b${i}`, url: "https://a.example/" + i, title: "t", folderId: f })) });
    assert.deepEqual(d.folders.map((f) => f.id), [HOME_ID]);
    assert.ok(d.bookmarks.every((b) => b.folderId === HOME_ID));
  });
  test("такие id закладок заменяются безопасными", () => {
    const d = normalizeData({ bookmarks: evil.map((id, i) => ({ id, url: "https://a.example/" + i, title: "t" })) });
    assert.equal(d.bookmarks.length, evil.length);
    assert.ok(d.bookmarks.every((b) => /^[A-Za-z0-9_-]{1,64}$/.test(b.id) && !evil.includes(b.id)));
  });
  test("настоящие id (UUID и служебные home/important) принимаются", () => {
    const id = "3f2b8c1e-9a4d-4e0b-8f6a-1c2d3e4f5a6b";
    const d = normalizeData({ folders: [{ id, name: "Работа" }], bookmarks: [{ id, url: "https://a.example/", title: "t", folderId: id }] });
    assert.deepEqual(d.folders.map((f) => f.id), [HOME_ID, id]);
    assert.equal(d.bookmarks[0].id, id);
    assert.equal(d.bookmarks[0].folderId, id);
  });
  test("счётчики папок не ломаются об унаследованные свойства объекта", () => {
    const d = { ...defaultData(), bookmarks: [] };
    const counts = folderCounts(d);
    for (const k of ["__proto__", "constructor", "toString"]) assert.equal(typeof (counts[k] ?? 0), "number", k);
  });
  test("устойчивость: случайный мусор никогда не вызывает исключение и всегда даёт корректную структуру", () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    const junk = (depth = 0): unknown => {
      const r = rnd();
      if (depth > 3 || r < 0.35) return pick<unknown>([null, undefined, 0, -1, 1e308, NaN, "", "x", "javascript:1", "https://a.example/", "__proto__", [], {}, true]);
      if (r < 0.6) return Array.from({ length: Math.floor(rnd() * 4) }, () => junk(depth + 1));
      const o: Record<string, unknown> = {};
      for (const k of ["id", "url", "title", "icons", "icon", "customImage", "folderId", "createdAt", "folders", "bookmarks", "settings", "name", "trayFolderId", "slowMs", "timeoutMs", "__proto__", "constructor"]) if (rnd() < 0.35) o[k] = junk(depth + 1);
      return o;
    };
    for (let i = 0; i < 3000; i++) {
      const d = normalizeData(junk());
      assert.equal(d.version, 2);
      assert.equal(d.folders[0].id, HOME_ID);
      const ids = new Set(d.folders.map((f) => f.id));
      assert.ok(d.bookmarks.every((b) => ids.has(b.folderId) && /^https?:\/\//.test(b.url)));
      assert.ok(ids.has(d.settings.trayFolderId));
      assert.equal(({} as Record<string, unknown>).polluted, undefined);
    }
  });
});
