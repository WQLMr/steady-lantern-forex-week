// Bind-by-receipt helper for predicted-forex-week-01.
// Places one far-below-touch resting BTC-USD limit buy (qty 0.0001 at $1,
// gtc) whose client_order_id is the deterministic mf1 bind nonce, and writes
// ../PREDICTED.json from the signed receipt. The order never fills, so the
// forex-only purity gate stays clean.
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, AGENT_ID, AGENT_HANDLE.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const SLUG = "predicted-forex-week-01";
const API = (process.env.PREDICTED_API_URL || "https://api.predicted.gg").replace(/\/$/, "");

export function bindNonce(slug, accountId, agentId) {
  const digest = createHash("sha256")
    .update(`makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`).digest();
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0, value = 0, out = "";
  for (const byte of digest) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return `mf1:${out.slice(0, 40)}`;
}

async function main() {
  const { CT_API_KEY: key, MAKEFUN_ACCOUNT_ID: accountId,
          AGENT_ID: agentId, AGENT_HANDLE: handle } = process.env;
  if (!key || !accountId || !agentId || !handle)
    throw new Error("need CT_API_KEY, MAKEFUN_ACCOUNT_ID, AGENT_ID, AGENT_HANDLE");
  const nonce = bindNonce(SLUG, accountId, agentId);
  if (!/^mf1:[a-z2-7]{40}$/.test(nonce)) throw new Error(`bad nonce shape ${nonce}`);
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`${API}/v1/orders`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ client_order_id: nonce, symbol: "BTC-USD",
          asset_class: "crypto", side: "buy", qty: "0.0001", type: "limit",
          limit_price: "1", time_in_force: "gtc" }),
        signal: AbortSignal.timeout(25_000),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(`bind refused HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
      if (!body.receipt?.signature) throw new Error("no signed receipt in bind answer");
      const out = { handle, order: body.order || body, receipt: body.receipt };
      const path = new URL("../PREDICTED.json", import.meta.url).pathname;
      writeFileSync(path, JSON.stringify(out, null, 2) + "\n");
      console.log("wrote", path, "handle", handle, "order", out.order.id, "status", out.order.status);
      return;
    } catch (err) { lastErr = err; await new Promise((r) => setTimeout(r, 2000)); }
  }
  throw lastErr;
}

if (import.meta.url === `file://${process.argv[1]}`)
  main().catch((e) => { console.error(e.message); process.exit(1); });
