import fs from "node:fs";
import path from "node:path";

export function loadDotEnv(envPath = path.resolve(process.cwd(), ".env")) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export function getConfig() {
  loadDotEnv();
  return {
    network: process.env.STELLAR_NETWORK || "stellar:testnet",
    horizonUrl: process.env.HORIZON_URL || "https://horizon-testnet.stellar.org",
    friendbotUrl: process.env.FRIENDBOT_URL || "https://friendbot.stellar.org",
    explorerTxBase:
      process.env.STELLAR_EXPLORER_TX_BASE || "https://stellar.expert/explorer/testnet/tx",
    agentSecretKey: process.env.AGENT_SECRET_KEY || "",
    merchantPublicKey: process.env.MERCHANT_PUBLIC_KEY || "",
    mockX402Port: Number(process.env.MOCK_X402_PORT || 4020),
    dashboardPort: Number(process.env.DASHBOARD_PORT || 4021),
  };
}
