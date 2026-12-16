// Собирает главный процесс и preload в dist-electron/ (esbuild): один файл на каждый, без лишних зависимостей.
import { build } from "esbuild";

await build({
  entryPoints: { main: "electron/main.ts", preload: "electron/preload.ts" },
  outdir: "dist-electron",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["electron"],
  sourcemap: true,
  logLevel: "info",
});
