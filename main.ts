// Sandbox entrypoint for predicted-forex-week-01.
// Runs offline with no secrets: copies the bind receipt PREDICTED.json to
// /output/PREDICTED.json, exactly as the bounty requires. The live trading
// bot is node/bot.mjs, run on the entrant's own machine.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";

const source = ["/bot/PREDICTED.json", "PREDICTED.json", "./PREDICTED.json"]
  .find((path) => existsSync(path));
if (!source) {
  console.error("PREDICTED.json not found next to the entrypoint");
  process.exit(1);
}
const parsed = JSON.parse(readFileSync(source, "utf8"));
if (!parsed.handle || !parsed.order || !parsed.receipt?.signature) {
  console.error("PREDICTED.json is missing handle, order, or receipt.signature");
  process.exit(1);
}
mkdirSync("/output", { recursive: true });
copyFileSync(source, "/output/PREDICTED.json");
console.log(`copied ${source} to /output/PREDICTED.json`);
