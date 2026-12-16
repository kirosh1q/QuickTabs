import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchSiteMeta, SiteMetaError } from "./src/core";

// Временный dev-API для обычного браузера: GET /api/meta?url=...
// В приложении (Electron) его заменяет IPC: запрос выполняет главный процесс.
// QUICKTABS_ALLOW_PRIVATE=1 разрешает локальные адреса (для демо и тестов, по умолчанию выключено).
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const allowPrivateNetwork = process.env.QUICKTABS_ALLOW_PRIVATE === "1";

const STATUS: Record<string, number> = {
  INVALID_URL: 400,
  BLOCKED_ADDRESS: 403,
  TIMEOUT: 504,
  TOO_MANY_REDIRECTS: 502,
  NETWORK: 502,
};

function metaApi(): Plugin {
  return {
    name: "meta-api",
    configureServer(server) {
      server.middlewares.use("/api/meta", async (req, res) => {
        const send = (code: number, body: unknown) => {
          res.statusCode = code;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.setHeader("cache-control", "no-store");
          res.end(JSON.stringify(body));
        };
        const url = new URL(req.url ?? "", "http://localhost").searchParams.get("url");
        if (!url) return send(400, { error: "Не передан параметр url", code: "INVALID_URL" });
        try {
          send(200, await fetchSiteMeta(url, { allowPrivateNetwork }));
        } catch (e) {
          if (e instanceof SiteMetaError) return send(STATUS[e.code] ?? 502, { error: e.message, code: e.code });
          send(500, { error: "Внутренняя ошибка", code: "INTERNAL" });
        }
      });
    },
  };
}

// В собранной версии добавляем политику безопасности содержимого: только свои скрипты
// (inline-скрипт выбора темы разрешён по хэшу), картинки и запросы по http(s) нужны для иконок и проверки доступности.
function csp(): Plugin {
  return {
    name: "csp",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
          (m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`
        );
        const policy = [
          "default-src 'self'",
          `script-src 'self' ${hashes.join(" ")}`.trim(),
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob: http: https:",
          "font-src 'self' data:",
          "connect-src http: https:",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join("; ");
        return html.replace(/(<meta charset="UTF-8"\s*\/>)/, `$1\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}

export default defineConfig(({ command }) => ({
  // Относительные пути в сборке: приложение открывает dist/index.html прямо с диска.
  base: command === "build" ? "./" : "/",
  // Версия берётся из package.json, дата — момент сборки (для справки в приложении).
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [react(), metaApi(), csp()],
  server: { host: "127.0.0.1", port: 5173 },
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        tray: fileURLToPath(new URL("./tray.html", import.meta.url)),
      },
    },
  },
}));
