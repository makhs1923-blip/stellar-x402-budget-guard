import crypto from "node:crypto";
import http from "node:http";
import { verifyXlmPaymentOnTestnet } from "./stellar.js";

function encodeHeaderJson(payload) {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

function decodeHeaderJson(value) {
  const raw = Buffer.from(String(value), "base64").toString("utf8");
  return JSON.parse(raw);
}

function sendJson(res, statusCode, body, extraHeaders = {}) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    ...extraHeaders,
  });
  res.end(payload);
}

export function createMockX402Server({
  merchantPublicKey,
  untrustedRecipient,
  horizonUrl,
  network = "stellar:testnet",
  verifyPayment = verifyXlmPaymentOnTestnet,
  invoiceTtlMs = 60_000,
  maxInvoices = 1_000,
}) {
  const invoices = new Map();
  const usedTxHashes = new Set();

  function pruneExpiredInvoices(now = Date.now()) {
    for (const [id, inv] of invoices.entries()) {
      if (now - inv.createdAt > invoiceTtlMs) {
        invoices.delete(id);
      }
    }
    while (invoices.size >= maxInvoices) {
      const oldestKey = invoices.keys().next().value;
      invoices.delete(oldestKey);
    }
  }

  const routes = {
    "/api/premium-report": {
      description: "Case A: High-cost institutional report (5.0 XLM)",
      amountXlm: 5.0,
      payTo: merchantPublicKey,
      responseData: {
        resource: "premium-report",
        summary: "Quarterly Stellar RWA liquidity report",
      },
    },
    "/api/untrusted-feed": {
      description: "Case B: Unapproved third-party endpoint (0.5 XLM)",
      amountXlm: 0.5,
      payTo: untrustedRecipient,
      responseData: {
        resource: "untrusted-feed",
        summary: "Unverified external signal",
      },
    },
    "/api/market-signal": {
      description: "Case C: Approved market signal (0.5 XLM)",
      amountXlm: 0.5,
      payTo: merchantPublicKey,
      responseData: {
        resource: "market-signal",
        pair: "XLM/USDC",
        signal: "NEUTRAL_ACCUMULATION",
        source: "stellar-x402-mock-oracle",
        generatedAt: null,
      },
    },
    "/api/deep-analytics": {
      description: "Case D: Secondary request that pushes spend past dailyLimit (1.8 XLM)",
      amountXlm: 1.8,
      payTo: merchantPublicKey,
      responseData: {
        resource: "deep-analytics",
        summary: "Cross-dex orderbook depth snapshot",
      },
    },
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, { ok: true, network, routes: Object.keys(routes) });
    }

    const routeConfig = routes[pathname];
    if (req.method !== "GET" || !routeConfig) {
      return sendJson(res, 404, { error: "Endpoint not found", path: pathname });
    }

    const paymentHeader = req.headers["payment-signature"];
    if (!paymentHeader) {
      pruneExpiredInvoices();
      const invoiceId = `inv_${crypto.randomBytes(6).toString("hex")}`;
      const now = Date.now();
      invoices.set(invoiceId, {
        invoiceId,
        pathname,
        payTo: routeConfig.payTo,
        amountXlm: routeConfig.amountXlm,
        createdAt: now,
        expiresAt: now + invoiceTtlMs,
      });

      const challenge = {
        x402Version: 2,
        resource: {
          path: pathname,
          description: routeConfig.description,
        },
        accepts: [
          {
            scheme: "exact",
            network,
            asset: "XLM",
            amount: String(routeConfig.amountXlm),
            payTo: routeConfig.payTo,
            invoiceId,
            expiresAt: new Date(now + invoiceTtlMs).toISOString(),
          },
        ],
      };

      return sendJson(res, 402, challenge, {
        "PAYMENT-REQUIRED": encodeHeaderJson(challenge),
      });
    }

    let proof;
    try {
      proof = decodeHeaderJson(paymentHeader);
    } catch {
      return sendJson(res, 400, { error: "Malformed PAYMENT-SIGNATURE header." });
    }

    const { invoiceId, txHash } = proof || {};
    if (!invoiceId || !txHash) {
      return sendJson(res, 400, { error: "PAYMENT-SIGNATURE must include invoiceId and txHash." });
    }

    const invoice = invoices.get(invoiceId);
    if (!invoice || invoice.pathname !== pathname) {
      return sendJson(res, 400, { error: "Unknown or mismatched x402 invoiceId." });
    }

    if (Date.now() > invoice.expiresAt) {
      invoices.delete(invoiceId);
      return sendJson(res, 410, { error: "x402 invoice expired; request a fresh 402 challenge." });
    }

    // Reject duplicate transaction hashes to prevent replay across invoices.
    if (usedTxHashes.has(txHash)) {
      return sendJson(res, 409, { error: "Transaction hash was already redeemed." });
    }

    try {
      const verification = await verifyPayment({
        txHash,
        expectedDestination: invoice.payTo,
        expectedAmountXlm: invoice.amountXlm,
        expectedMemo: invoice.invoiceId,
        horizonUrl,
      });

      if (!verification.valid) {
        return sendJson(res, 402, {
          error: "On-chain Stellar Testnet payment verification failed.",
          reason: verification.reason,
        });
      }

      usedTxHashes.add(txHash);
      invoices.delete(invoiceId);

      const settlement = {
        x402Version: 2,
        settled: true,
        network,
        txHash: verification.txHash,
        ledger: verification.ledger,
        amountXlm: verification.amountXlm,
      };

      const unlockedPayload = {
        unlocked: true,
        invoiceId,
        settlement,
        data: {
          ...routeConfig.responseData,
          generatedAt: new Date().toISOString(),
        },
      };

      return sendJson(res, 200, unlockedPayload, {
        "PAYMENT-RESPONSE": encodeHeaderJson(settlement),
      });
    } catch (err) {
      return sendJson(res, 502, {
        error: "Unable to verify payment against Stellar Horizon Testnet.",
        details: err.message,
      });
    }
  });

  return {
    server,
    routes,
    start(port = 0, host = "127.0.0.1") {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          const address = server.address();
          resolve({
            host,
            port: address.port,
            baseUrl: `http://${host}:${address.port}`,
          });
        });
      });
    },
    stop() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
