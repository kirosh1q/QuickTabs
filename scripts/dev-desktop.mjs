// Режим разработки приложения: поднимает Vite (с горячей перезагрузкой) и запускает Electron поверх него.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "vite";

const require = createRequire(import.meta.url);
const PORT = Number(process.env.PORT ?? 5173);

const server = await createServer({ server: { host: "127.0.0.1", port: PORT, strictPort: true } });
await server.listen();
server.printUrls();

await import("./build-electron.mjs"); // собираем главный процесс и preload
const extra = (process.env.ELECTRON_EXTRA_ARGS ?? "").split(" ").filter(Boolean); // например, --no-sandbox в контейнере
const app = spawn(require("electron"), [".", ...extra], {
  stdio: "inherit",
  env: { ...process.env, VITE_DEV_SERVER_URL: `http://127.0.0.1:${PORT}` },
});

const stop = async () => {
  await server.close();
  process.exit(0);
};
app.on("exit", stop);
process.on("SIGINT", () => { app.kill(); void stop(); });
