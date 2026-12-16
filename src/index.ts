import { fetchSiteMeta, SiteMetaError } from "./core";

async function main() {
  const url = process.argv[2];
  if (!url) {
    console.log("Использование: npm run meta -- https://example.com");
    process.exit(1);
  }
  try {
    console.log(await fetchSiteMeta(url));
  } catch (e) {
    if (e instanceof SiteMetaError) console.error(`Ошибка [${e.code}]: ${e.message}`);
    else console.error("Ошибка:", e);
    process.exit(1);
  }
}

main();
