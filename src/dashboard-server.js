import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { getConfig } from "./env.js";
import { createBudgetGuardedFetch } from "./guard-proxy.js";
import { createMockX402Server } from "./mock-x402-server.js";
import { SpendLedger, loadPolicy, savePolicy, validatePolicy } from "./policy.js";
import {
  ensureTestnetAccount,
  ensureTestnetPublicAccount,
  getNativeBalance,
} from "./stellar.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const POLICY_PATH = path.join(ROOT_DIR, "policy.json");
const LEDGER_PATH = path.join(ROOT_DIR, ".spend-ledger.json");

const STATIC_ALLOWLIST = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/styles.css", "styles.css"],
  ["/app.js", "app.js"],
]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "X-Content-Type-Options": "nosniff",
  });
  res.end(payload);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error("Request body too large."));
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

function constantTimeTokenEquals(actual, expected) {
  if (typeof actual !== "string" || actual.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(actual, "utf8"), Buffer.from(expected, "utf8"));
}

async function startDashboard() {
  const config = getConfig();
  const listenPort = Number(process.env.PORT || config.dashboardPort);
  const listenHost = process.env.HOST || "127.0.0.1";
  const publicHost = process.env.PUBLIC_HOST || process.env.RENDER_EXTERNAL_HOSTNAME || "";

  const sessionToken = crypto.randomBytes(32).toString("hex");
  const allowedHosts = new Set([
    `127.0.0.1:${listenPort}`,
    `localhost:${listenPort}`,
  ]);
  const allowedOrigins = new Set([
    `http://127.0.0.1:${listenPort}`,
    `http://localhost:${listenPort}`,
  ]);

  if (publicHost) {
    allowedHosts.add(publicHost);
    allowedHosts.add(`${publicHost}:${listenPort}`);
    allowedOrigins.add(`https://${publicHost}`);
    allowedOrigins.add(`http://${publicHost}`);
  }

  console.log("Initializing Stellar Testnet accounts for Budget Guard Dashboard...");

  const agent = await ensureTestnetAccount({
    secretKey: config.agentSecretKey || null,
    horizonUrl: config.horizonUrl,
    friendbotUrl: config.friendbotUrl,
  });

  const merchant = await ensureTestnetPublicAccount({
    publicKey: config.merchantPublicKey || null,
    horizonUrl: config.horizonUrl,
    friendbotUrl: config.friendbotUrl,
  });

  const untrustedRecipient = Keypair.random().publicKey();

  let policy = fs.existsSync(POLICY_PATH)
    ? loadPolicy(POLICY_PATH)
    : validatePolicy({
        network: config.network,
        asset: "XLM",
        maxPerRequest: 2.0,
        dailyLimit: 2.0,
        paused: false,
        allowedRecipients: [merchant.publicKey],
      });

  if (policy.allowedRecipients.length === 0) {
    policy = validatePolicy({
      ...policy,
      allowedRecipients: [merchant.publicKey],
    });
  }

  const ledger = new SpendLedger(LEDGER_PATH);
  const mockServer = createMockX402Server({
    merchantPublicKey: merchant.publicKey,
    untrustedRecipient,
    horizonUrl: config.horizonUrl,
    network: config.network,
  });
  const x402Info = await mockServer.start(0);

  const guardedFetch = createBudgetGuardedFetch({
    getPolicy: () => policy,
    ledger,
    secretKey: agent.secretKey,
    horizonUrl: config.horizonUrl,
    explorerTxBase: config.explorerTxBase,
  });

  async function buildStatePayload() {
    const balanceXlm = await getNativeBalance(agent.publicKey, config.horizonUrl);
    return {
      network: config.network,
      horizonUrl: config.horizonUrl,
      explorerTxBase: config.explorerTxBase,
      wallet: {
        agentPublicKey: agent.publicKey,
        merchantPublicKey: merchant.publicKey,
        untrustedRecipient,
        balanceXlm,
      },
      policy,
      spentTodayXlm: ledger.getDailySpent(),
      events: ledger.getEvents(),
      scenarios: [
        {
          id: "case-a",
          label: "Case A: Exceeds maxPerRequest",
          route: "/api/premium-report",
          amountXlm: 5.0,
          recipientType: "Allowed merchant",
          expectedOutcome: "Blocked before signing",
        },
        {
          id: "case-b",
          label: "Case B: Unapproved recipient",
          route: "/api/untrusted-feed",
          amountXlm: 0.5,
          recipientType: "Untrusted address",
          expectedOutcome: "Blocked before signing",
        },
        {
          id: "case-c",
          label: "Case C: Valid Testnet payment",
          route: "/api/market-signal",
          amountXlm: 0.5,
          recipientType: "Allowed merchant",
          expectedOutcome: "Settled on Stellar Testnet",
        },
        {
          id: "case-d",
          label: "Case D: Daily budget limit check",
          route: "/api/deep-analytics",
          amountXlm: 1.8,
          recipientType: "Allowed merchant",
          expectedOutcome: "Blocked once dailyLimit is reached",
        },
      ],
    };
  }

  const server = http.createServer(async (req, res) => {
    const hostHeader = String(req.headers.host || "");
    if (!allowedHosts.has(hostHeader)) {
      return sendJson(res, 403, { error: "Forbidden Host header." });
    }

    const reqUrl = new URL(req.url || "/", `http://${hostHeader || `127.0.0.1:${listenPort}`}`);
    const pathname = reqUrl.pathname;

    // Enforce Origin, Content-Type, and session CSRF token on all state-changing endpoints.
    if (req.method === "POST") {
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.has(origin)) {
        return sendJson(res, 403, { error: "Forbidden Origin header." });
      }
      const contentType = String(req.headers["content-type"] || "");
      if (!contentType.toLowerCase().startsWith("application/json")) {
        return sendJson(res, 415, { error: "Content-Type must be application/json." });
      }
      const providedToken = req.headers["x-guard-token"];
      if (!constantTimeTokenEquals(providedToken, sessionToken)) {
        return sendJson(res, 403, { error: "Missing or invalid X-Guard-Token." });
      }
    }

    try {
      if (req.method === "GET" && pathname === "/health") {
        return sendJson(res, 200, { ok: true, network: config.network });
      }

      if (req.method === "GET" && pathname === "/api/state") {
        return sendJson(res, 200, await buildStatePayload());
      }

      if (req.method === "POST" && pathname === "/api/policy") {
        const body = await readRequestBody(req);
        policy = validatePolicy({ ...policy, ...body });
        if (body.persistToDisk !== false) {
          savePolicy(POLICY_PATH, policy);
        }
        return sendJson(res, 200, { ok: true, state: await buildStatePayload() });
      }

      if (req.method === "POST" && pathname === "/api/ledger/reset") {
        ledger.resetToday();
        return sendJson(res, 200, { ok: true, state: await buildStatePayload() });
      }

      if (req.method === "POST" && pathname === "/api/scenarios/run") {
        const body = await readRequestBody(req);
        const route = String(body.route || "");
        if (!mockServer.routes[route]) {
          return sendJson(res, 400, { error: `Unknown scenario route: ${route}` });
        }
        const result = await guardedFetch(`${x402Info.baseUrl}${route}`);
        return sendJson(res, 200, {
          ok: true,
          result,
          state: await buildStatePayload(),
        });
      }

      if (req.method === "GET") {
        const allowedName = STATIC_ALLOWLIST.get(pathname);
        if (!allowedName) {
          return sendJson(res, 404, { error: "Not found" });
        }
        const resolved = path.resolve(PUBLIC_DIR, allowedName);
        if (!resolved.startsWith(`${PUBLIC_DIR}${path.sep}`) || !fs.statSync(resolved).isFile()) {
          return sendJson(res, 404, { error: "Not found" });
        }
        const ext = path.extname(resolved);
        let content = fs.readFileSync(resolved);
        if (allowedName === "index.html") {
          const html = content
            .toString("utf8")
            .replace("</head>", `  <meta name="guard-token" content="${sessionToken}">\n</head>`);
          content = Buffer.from(html, "utf8");
        }
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Content-Length": content.length,
          "X-Content-Type-Options": "nosniff",
        });
        return res.end(content);
      }

      return sendJson(res, 405, { error: "Method not allowed" });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || "Request failed." });
    }
  });

  server.listen(listenPort, listenHost, () => {
    console.log(`Budget Guard Dashboard: http://${listenHost}:${listenPort}`);
    if (publicHost) {
      console.log(`Public Demo URL:        https://${publicHost}`);
    }
    console.log(`Mock x402 API Server:   ${x402Info.baseUrl}`);
    console.log(`Agent Testnet Account:  ${agent.publicKey}`);
    console.log(`Allowed Merchant:       ${merchant.publicKey}`);
  });
}

startDashboard().catch((err) => {
  console.error("Failed to start dashboard:", err.message);
  process.exit(1);
});
