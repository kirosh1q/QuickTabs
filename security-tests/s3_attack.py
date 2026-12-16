import json, os, time
from collections import Counter
from playwright.sync_api import sync_playwright
from harness import *
res = []
def ok(n, c, e=""): res.append(bool(c)); print(("PASS " if c else "FAIL ") + n, e)

with sync_playwright() as pw:
    r = Run("attack", 9346); m = r.connect(pw)
    errs = []; m.on("pageerror", lambda e: errs.append(str(e)))

    # ---- A. SSRF: заставить программу сходить во внутреннюю сеть через получение названия сайта ----
    blocked = ["http://169.254.169.254/latest/meta-data/", "http://127.0.0.1:9201/", "http://localhost:9201/", "http://[::1]:9201/",
               "http://192.168.0.1/", "http://10.0.0.1/", "http://172.16.5.5/", "http://100.64.0.1/", "http://0.0.0.0:9201/",
               "http://[::ffff:127.0.0.1]:9201/", "http://2130706433:9201/", "http://0x7f.1:9201/", "http://017700000001:9201/"]
    invalid = ["file:///etc/passwd", "ftp://example.com/", "javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "", "not a url"]
    out = m.evaluate("async (urls) => Promise.all(urls.map(async u => { const r = await window.quicktabs.fetchMeta(u); return [u, r.ok, r.code || null]; }))", blocked + invalid)
    ok(f"SSRF: все {len(blocked)} адресов внутренней сети отклонены с кодом BLOCKED_ADDRESS", all((not o[1]) and o[2] == "BLOCKED_ADDRESS" for o in out[:len(blocked)]), str([o[2] for o in out[:len(blocked)]]))
    ok(f"недопустимые схемы и мусор ({len(invalid)} шт.) отклонены с кодом INVALID_URL", all((not o[1]) and o[2] == "INVALID_URL" for o in out[len(blocked):]), str([o[2] for o in out[len(blocked):]]))
    # контрольная проверка: публичный адрес программа действительно пытается открыть (значит, наблюдение за соединениями работает)
    ctl = m.evaluate("window.quicktabs.fetchMeta('http://93.184.216.34/')")
    print("    контроль: публичный адрес 93.184.216.34 ->", ctl.get("code"), "(в этой среде нет интернета; важно, что это NETWORK/TIMEOUT, а не BLOCKED)")
    ok("контроль: публичный адрес не блокируется (ответ получен или сетевая ошибка, но не BLOCKED)", ctl.get("code") != "BLOCKED_ADDRESS", str(ctl)[:120])

    # ---- B. запуск чужих программ через «открыть во внешнем браузере» ----
    evil_links = ["file:///etc/passwd", "file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "ms-msdt:/id PCWDiagnostic /skip force /param \"IT_RebrowseForFile=?\"",
                  "\\\\attacker\\share\\payload.exe", "calc.exe", "data:text/html,<script>alert(1)</script>", "vscode://file/etc/passwd", "steam://rungameid/1", "ssh://evil/", "smb://evil/share", None, 42, {"a": 1}]
    m.evaluate("async (links) => { for (const l of links) { try { await window.quicktabs.openExternal(l); } catch (e) {} } }", evil_links)
    time.sleep(1.5)
    m.evaluate("window.quicktabs.openExternal('https://example.org/control')"); time.sleep(2)

    # ---- C. вредоносные данные через мост (как если бы страницу взломали) ----
    payload = {"__proto__": {"polluted": "yes"}, "constructor": {"prototype": {"polluted2": "yes"}},
               "folders": [{"id": "__proto__", "name": "p"}, {"id": "constructor", "name": "c"}, {"id": "toString", "name": "t"}, {"id": "ok", "name": "<b>Папка</b>"}],
               "bookmarks": [{"id": "1", "url": "javascript:alert(1)", "title": "x"}, {"id": "2", "url": "https://ok.example/", "title": "<img src=x onerror=window.__xss2=1>", "icons": ["javascript:1", "https://ok.example/i.png"], "folderId": "constructor"},
                             {"id": "3", "url": "https://ok2.example/", "title": "y", "folderId": "__proto__", "customImage": "data:text/html;base64,PHNjcmlwdD4="}],
               "settings": {"trayFolderId": "__proto__", "slowMs": -5, "timeoutMs": 1e12}}
    t0 = time.time(); m.evaluate("(p) => window.quicktabs.saveData(p)", payload); time.sleep(0.8)
    saved = json.load(open(f"{r.ud}/quicktabs.json", encoding="utf-8"))
    ok("в файле нет javascript:-ссылок и опасной картинки", all(b["url"].startswith("http") for b in saved["bookmarks"]) and all("customImage" not in b for b in saved["bookmarks"]), str([b["url"] for b in saved["bookmarks"]]))
    ok("загрязнения прототипов нет (в файле и в странице)", "polluted" not in json.dumps(saved) and m.evaluate("({}).polluted === undefined && ({}).polluted2 === undefined"))
    ok("пороги проверок приведены к допустимым пределам", 100 <= saved["settings"]["slowMs"] <= 10000 and saved["settings"]["timeoutMs"] <= 30000, str(saved["settings"]))
    m.reload(); m.wait_for_selector("header", timeout=8000)
    counts = m.locator(".folder-count").all_inner_texts(); names = m.locator(".folder-name").all_inner_texts()
    ok("интерфейс после вредоносных данных работает; счётчики папок — числа", all(c.strip().isdigit() for c in counts), f"{names} {counts}")
    ok("HTML в названии папки показан как текст, а не разметка", any("<b>" in n for n in names) and m.locator(".folder-name b").count() == 0)
    m.wait_for_selector(".card-title")
    ok("подсунутые папки __proto__/constructor отброшены, их закладки в «Главной»", "constructor" not in " ".join(names) and "__proto__" not in " ".join(names) and counts[0] == "2", f"{names} {counts}")
    ok("HTML в названии закладки показан текстом и не выполнился", m.evaluate("window.__xss2 === undefined") and m.locator("img[src='x']").count() == 0 and any("<img" in t for t in m.locator(".card-title").all_inner_texts()))
    # очень большой набор данных: приложение не зависает
    t0 = time.time(); m.evaluate("(n) => window.quicktabs.saveData({bookmarks: Array.from({length: n}, (_, i) => ({id: 'b'+i, url: 'https://h'+i+'.example/', title: 't'+i}))})", 40000)
    m.evaluate("window.quicktabs.loadData()"); dt = time.time() - t0
    ok("40 000 закладок обрабатываются без зависания", dt < 15, f"{dt:.1f} с")
    ok("приложение живо и отвечает после всех атак", m.evaluate("window.quicktabs.loadData().then(d => Array.isArray(d.bookmarks))"))
    ok("нет ошибок страницы", not errs, str(errs[:2]))
    r.quit()

    # ---- разбор журналов ----
    cons = [c for c in parse_connects(r.st) if not (c[0] == "127.0.0.1" and c[1] == 9346)]
    execs = parse_execs(r.st)
    bad_conn = [c for c in cons if c[0] in ("169.254.169.254", "192.168.0.1", "10.0.0.1", "172.16.5.5", "100.64.0.1", "::1", "0.0.0.0") or (c[0] == "127.0.0.1" and c[1] == 9201)]
    ok("в системных вызовах нет НИ ОДНОГО соединения с внутренними адресами из атаки", not bad_conn, str(bad_conn))
    ok("контроль: соединение с публичным адресом в журнале видно (наблюдение работает)", any(c[0] == "93.184.216.34" for c in cons), str(sorted(set(cons))))
    opened = [(p, a) for p, a in execs if os.path.basename(p) == "xdg-open"]
    ok("«открыть во внешнем браузере»: из 14 вредоносных значений не запущено ничего, из контрольной https-ссылки запущено ровно одно открытие", len(opened) == 1 and "example.org/control" in opened[0][1], str(opened))
    others = Counter(os.path.basename(p) for p, _ in execs if os.path.basename(p) not in ("vibe", "exe", "xdg-open"))
    print("    прочие запущенные программы (вспомогательные для xdg-open):", dict(others) or "нет")
print("итого:", sum(res), "из", len(res))
