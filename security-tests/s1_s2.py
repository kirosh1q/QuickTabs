import json, time, os
from collections import Counter
from playwright.sync_api import sync_playwright
from harness import *
def summarize(r, port):
    cons = [c for c in parse_connects(r.st) if not (c[0] == "127.0.0.1" and c[1] == port)]
    execs = Counter(os.path.basename(p) for p, _ in parse_execs(r.st))
    writes = parse_writes(r.st)
    urls, hosts = netlog_urls(r.net)
    ext = sorted({h for h in hosts if not h.startswith(("127.", "localhost", "[::1]"))})
    return cons, execs, writes, urls, ext

with sync_playwright() as pw:
    # ---------- S1: пустые данные, 20 секунд простоя ----------
    r = Run("idle", 9341); main = r.connect(pw); main.get_by_text("Создать папку").click(); main.get_by_placeholder("Название новой папки").fill("орфографии ошибкаа")
    time.sleep(20); r.quit()
    cons, execs, writes, urls, ext = summarize(r, 9341)
    print("=== S1: пустое приложение, 20 с без действий ===")
    print("сетевые соединения (кроме отладочного порта теста):", sorted(set(cons)) or "нет")
    print("запущенные программы:", dict(execs))
    print("адреса в сетевом журнале Chromium:", sorted(urls) or "нет", "| имена хостов:", ext or "нет")
    outside = sorted(w for w in writes if not w.startswith(r.ud) and not w.startswith("/tmp/sec-"))
    print("файлы, открытые на запись ВНЕ папки данных:", len(outside))
    for w in outside[:25]: print("   ", w)
    print("в папке данных создано:", sorted({os.path.relpath(w, r.ud).split('/')[0] for w in writes if w.startswith(r.ud)})[:20])

    # ---------- S2: закладки + вредоносные записи ----------
    FOLD = [{"id": "home", "name": "Главная"}, {"id": "important", "name": "Важное"}]
    seed = {"version": 2, "folders": FOLD, "settings": {"trayFolderId": "important", "slowMs": 1000, "timeoutMs": 4000}, "bookmarks": [
        {"id": "1", "url": "https://www.example.com/", "title": "Example", "icons": [], "folderId": "home", "createdAt": 1},
        {"id": "2", "url": "http://127.0.0.1:9201/", "title": "Local", "icons": [], "folderId": "home", "createdAt": 1},
        {"id": "3", "url": "javascript:alert(document.domain)", "title": "evil-js", "folderId": "home"},
        {"id": "4", "url": "https://xss.example/", "title": "<img src=x onerror=window.__xss=1>", "folderId": "home"},
        {"id": "5", "url": "file:///etc/passwd", "title": "evil-file", "folderId": "home"}]}
    r2 = Run("seeded", 9342, seed); m = r2.connect(pw); time.sleep(12)
    titles = m.locator(".card-title").all_inner_texts()
    print("\n=== S2: закладки + подсунутые вредоносные записи ===")
    print("карточки в интерфейсе:", titles)
    print("javascript:/file: записи отброшены:", "evil-js" not in titles and "evil-file" not in titles)
    print("HTML в названии показан текстом, а не выполнен:", m.evaluate("window.__xss === undefined") and m.locator("img[src='x']").count() == 0 and any("<img" in t for t in titles))
    print("статусы доступности:", m.locator(".status-label").all_inner_texts())
    r2.quit()
    cons, execs, writes, urls, ext = summarize(r2, 9342)
    print("сетевые соединения:", sorted(set(cons)))
    print("имена хостов в журнале Chromium:", ext)
    print("запросы Chromium (адреса):", sorted(u for u in urls if not u.startswith("http://127.0.0.1:93")))
    print("запущенные программы:", dict(execs))
