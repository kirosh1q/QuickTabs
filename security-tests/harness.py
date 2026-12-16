import atexit, json, os, re, shutil, signal, subprocess, time
from playwright.sync_api import sync_playwright

APP_CMD = ["/home/claude/vibe/release/linux-unpacked/vibe"]
SYSCALLS = "connect,execve,execveat,openat,creat,rename,renameat,renameat2,unlink,unlinkat,mkdir,mkdirat"

class Run:
    def __init__(self, label, port, seed=None, app_cmd=None):
        self.label, self.port = label, port
        self.ud = f"/tmp/sec-{label}"; self.st = f"/tmp/sec-{label}.strace"; self.net = f"/tmp/sec-{label}.netlog.json"
        shutil.rmtree(self.ud, ignore_errors=True); os.makedirs(self.ud)
        for f in (self.st, self.net):
            if os.path.exists(f): os.remove(f)
        if seed is not None: json.dump(seed, open(f"{self.ud}/quicktabs.json", "w", encoding="utf-8"), ensure_ascii=False)
        env = {**os.environ, "QUICKTABS_USER_DATA": self.ud}
        env.pop("QUICKTABS_ALLOW_PRIVATE", None)  # боевой режим: локальные адреса запрещены
        cmd = ["xvfb-run", "-a", "-s", "-screen 0 1280x800x24", "strace", "-f", "-qq", "-s", "300", "-o", self.st, "-e", f"trace={SYSCALLS}",
               *(app_cmd or APP_CMD), "--no-sandbox", f"--remote-debugging-port={port}", f"--log-net-log={self.net}"]
        self.proc = subprocess.Popen(cmd, env=env, stdout=open(f"/tmp/sec-{label}.out", "w"), stderr=subprocess.STDOUT, start_new_session=True)
    def _cleanup(self):
        try:
            if self.proc.poll() is None: os.killpg(self.proc.pid, signal.SIGKILL)
        except Exception: pass
    def connect(self, pw):
        atexit.register(self._cleanup)
        for _ in range(60):
            try:
                b = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{self.port}")
                pages = b.contexts[0].pages
                if any(p.url.endswith("index.html") for p in pages): break
            except Exception: pass
            time.sleep(0.5)
        self.browser = b
        self.main = next(p for p in b.contexts[0].pages if p.url.endswith("index.html"))
        self.main.wait_for_selector("header", timeout=15000)
        return self.main
    def quit(self):
        try: self.main.evaluate("setTimeout(() => window.quicktabs.quit(), 0)")
        except Exception: pass
        try: self.browser.close()
        except Exception: pass
        for _ in range(40):
            if self.proc.poll() is not None: break
            time.sleep(0.5)
        if self.proc.poll() is None:
            os.killpg(self.proc.pid, signal.SIGTERM); time.sleep(2)
        time.sleep(1)

# ---------------- разбор журналов ----------------
def parse_connects(st):
    out = []
    for line in open(st, encoding="utf-8", errors="ignore"):
        if "connect(" not in line or "AF_UNIX" in line or "AF_NETLINK" in line: continue
        m4 = re.search(r'sin_port=htons\((\d+)\), sin_addr=inet_addr\("([\d.]+)"\)', line)
        m6 = re.search(r'sin6_port=htons\((\d+)\).*inet_pton\(AF_INET6, "([^"]+)"', line)
        res = "unfinished" if "unfinished" in line and "resumed" not in line else ""
        if m4: out.append((m4.group(2), int(m4.group(1))))
        elif m6: out.append((m6.group(2), int(m6.group(1))))
    return out
def parse_execs(st):
    out = []
    for line in open(st, encoding="utf-8", errors="ignore"):
        m = re.search(r'execve\("([^"]+)", \[([^\]]*)\]', line)
        if m and "= 0" in line or (m and "ENOENT" not in line and "= -1" not in line):
            if m: out.append((m.group(1), m.group(2)[:160]))
    return out
def parse_writes(st):
    out = set()
    for line in open(st, encoding="utf-8", errors="ignore"):
        m = re.search(r'openat\([^,]+, "([^"]+)", ([A-Z_|]+)', line)
        if m and re.search(r'O_WRONLY|O_RDWR|O_CREAT|O_TRUNC', m.group(2)) and "= -1" not in line: out.add(m.group(1))
        m = re.search(r'(?:rename|renameat2?)\([^"]*"[^"]*"[^"]*"([^"]+)"', line)
        if m and "= 0" in line: out.add(m.group(1))
    return out
def netlog_urls(net):
    urls, hosts = set(), set()
    if not os.path.exists(net): return urls, hosts
    try: data = json.load(open(net, encoding="utf-8"))
    except Exception:
        txt = open(net, encoding="utf-8", errors="ignore").read().rstrip().rstrip(",")
        if not txt.endswith("]}"): txt += "]}"
        data = json.loads(txt)
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k == "url" and isinstance(v, str) and re.match(r"(https?|wss?)://", v): urls.add(v)
                if k in ("host", "hostname") and isinstance(v, str) and re.match(r"^[\w.\-\[\]:]+$", v): hosts.add(v)
                walk(v)
        elif isinstance(o, list):
            for x in o: walk(x)
    walk(data.get("events", []))
    return urls, hosts
