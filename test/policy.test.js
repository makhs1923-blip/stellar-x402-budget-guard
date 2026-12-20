import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { createBudgetGuardedFetch } from "../src/guard-proxy.js";
import { createMockX402Server } from "../src/mock-x402-server.js";
import { SpendLedger, evaluatePolicy, validatePolicy } from "../src/policy.js";

const ALLOWED_ADDR = Keypair.random().publicKey();
const UNTRUSTED_ADDR = Keypair.random().publicKey();

const basePolicy = {
  network: "stellar:testnet",
  asset: "XLM",
  maxPerRequest: 2.0,
  dailyLimit: 3.0,
  paused: false,
  allowedRecipients: [ALLOWED_ADDR],
};

test("evaluatePolicy allows a valid request within per-request and daily limits", () => {
  const decision = evaluatePolicy({
    policy: basePolicy,
    spentTodayXlm: 1.0,
    amountXlm: 2.0,
    recipient: ALLOWED_ADDR,
  });
  assert.equal(decision.allowed, true);
  assert.equal(decision.code, "ALLOWED");
});

test("evaluatePolicy blocks when amount exceeds maxPerRequest", () => {
  const decision = evaluatePolicy({
    policy: basePolicy,
    spentTodayXlm: 0,
    amountXlm: 2.5,
    recipient: ALLOWED_ADDR,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, "MAX_PER_REQUEST_EXCEEDED");
});

test("evaluatePolicy blocks when cumulative spend exceeds dailyLimit", () => {
  const decision = evaluatePolicy({
    policy: basePolicy,
    spentTodayXlm: 2.2,
    amountXlm: 1.0,
    recipient: ALLOWED_ADDR,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, "DAILY_LIMIT_EXCEEDED");
});

test("evaluatePolicy blocks recipients outside allowedRecipients", () => {
  const decision = evaluatePolicy({
    policy: basePolicy,
    spentTodayXlm: 0,
    amountXlm: 0.5,
    recipient: UNTRUSTED_ADDR,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, "RECIPIENT_NOT_ALLOWED");
});

test("evaluatePolicy blocks all requests when kill switch is paused", () => {
  const decision = evaluatePolicy({
    policy: { ...basePolicy, paused: true },
    spentTodayXlm: 0,
    amountXlm: 0.1,
    recipient: ALLOWED_ADDR,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, "POLICY_PAUSED");
});

test("validatePolicy rejects invalid Stellar public keys and maxPerRequest > dailyLimit", () => {
  assert.throws(
    () =>
      validatePolicy({
        ...basePolicy,
        allowedRecipients: ["NOT_A_STELLAR_ADDRESS"],
      }),
    /Invalid Stellar public key/
  );

  assert.throws(
    () =>
      validatePolicy({
        ...basePolicy,
        maxPerRequest: 5.0,
        dailyLimit: 2.0,
      }),
    /cannot exceed policy\.dailyLimit/
  );
});

test("SpendLedger fails closed on corrupted ledger file instead of resetting limits", () => {
  const tmpFile = path.join(os.tmpdir(), `corrupt-ledger-${Date.now()}.json`);
  fs.writeFileSync(tmpFile, "{broken json", "utf8");
  try {
    assert.throws(() => new SpendLedger(tmpFile));
  } finally {
    fs.unlinkSync(tmpFile);
  }
});

test("guardedFetch never invokes signer on blocked requests and unlocks on valid payment", async () => {
  let signerCalls = 0;

  const mockServer = createMockX402Server({
    merchantPublicKey: ALLOWED_ADDR,
    untrustedRecipient: UNTRUSTED_ADDR,
    horizonUrl: "https://horizon-testnet.stellar.org",
    verifyPayment: async ({ txHash, expectedAmountXlm }) => ({
      valid: txHash === "mock_tx_hash_001",
      txHash,
      ledger: 999999,
      amountXlm: expectedAmountXlm,
    }),
  });

  const { baseUrl } = await mockServer.start(0);
  const ledger = new SpendLedger(null);

  const guardedFetch = createBudgetGuardedFetch({
    getPolicy: () => ({ ...basePolicy, dailyLimit: 2.0 }),
    ledger,
    signer: async () => {
      signerCalls += 1;
      return {
        txHash: "mock_tx_hash_001",
        ledger: 999999,
        explorerUrl: "https://stellar.expert/explorer/testnet/tx/mock_tx_hash_001",
      };
    },
  });

  try {
    const blockedExpensive = await guardedFetch(`${baseUrl}/api/premium-report`);
    assert.equal(blockedExpensive.blocked, true);
    assert.equal(blockedExpensive.decision.code, "MAX_PER_REQUEST_EXCEEDED");
    assert.equal(signerCalls, 0);

    const blockedUntrusted = await guardedFetch(`${baseUrl}/api/untrusted-feed`);
    assert.equal(blockedUntrusted.blocked, true);
    assert.equal(blockedUntrusted.decision.code, "RECIPIENT_NOT_ALLOWED");
    assert.equal(signerCalls, 0);

    const settled = await guardedFetch(`${baseUrl}/api/market-signal`);
    assert.equal(settled.ok, true);
    assert.equal(settled.paid, true);
    assert.equal(settled.data.unlocked, true);
    assert.equal(signerCalls, 1);
    assert.equal(ledger.getDailySpent(), 0.5);

    const blockedDaily = await guardedFetch(`${baseUrl}/api/deep-analytics`);
    assert.equal(blockedDaily.blocked, true);
    assert.equal(blockedDaily.decision.code, "DAILY_LIMIT_EXCEEDED");
    assert.equal(signerCalls, 1);
  } finally {
    await mockServer.stop();
  }
});

test("guardedFetch prevents concurrent TOCTOU race from exceeding dailyLimit", async () => {
  let signerCalls = 0;

  const mockServer = createMockX402Server({
    merchantPublicKey: ALLOWED_ADDR,
    untrustedRecipient: UNTRUSTED_ADDR,
    horizonUrl: "https://horizon-testnet.stellar.org",
    verifyPayment: async ({ txHash, expectedAmountXlm }) => ({
      valid: true,
      txHash,
      ledger: 999999,
      amountXlm: expectedAmountXlm,
    }),
  });

  const { baseUrl } = await mockServer.start(0);
  const ledger = new SpendLedger(null);

  const guardedFetch = createBudgetGuardedFetch({
    getPolicy: () => ({ ...basePolicy, maxPerRequest: 1.0, dailyLimit: 1.0 }),
    ledger,
    signer: async () => {
      signerCalls += 1;
      const callNum = signerCalls;
      await new Promise((r) => setTimeout(r, 40));
      return {
        txHash: `race_tx_${callNum}`,
        ledger: 999999,
        explorerUrl: `https://stellar.expert/explorer/testnet/tx/race_tx_${callNum}`,
      };
    },
  });

  try {
    // 4 concurrent 0.5 XLM calls against a 1.0 XLM daily limit: only 2 may sign.
    const results = await Promise.all([
      guardedFetch(`${baseUrl}/api/market-signal`),
      guardedFetch(`${baseUrl}/api/market-signal`),
      guardedFetch(`${baseUrl}/api/market-signal`),
      guardedFetch(`${baseUrl}/api/market-signal`),
    ]);

    const settledCount = results.filter((r) => r.paid).length;
    const blockedCount = results.filter((r) => r.blocked && r.decision.code === "DAILY_LIMIT_EXCEEDED").length;

    assert.equal(signerCalls, 2);
    assert.equal(settledCount, 2);
    assert.equal(blockedCount, 2);
    assert.equal(ledger.getDailySpent(), 1.0);
  } finally {
    await mockServer.stop();
  }
});

test("guardedFetch releases reserved budget if signing fails", async () => {
  let attempt = 0;

  const mockServer = createMockX402Server({
    merchantPublicKey: ALLOWED_ADDR,
    untrustedRecipient: UNTRUSTED_ADDR,
    horizonUrl: "https://horizon-testnet.stellar.org",
    verifyPayment: async ({ txHash, expectedAmountXlm }) => ({
      valid: true,
      txHash,
      ledger: 999999,
      amountXlm: expectedAmountXlm,
    }),
  });

  const { baseUrl } = await mockServer.start(0);
  const ledger = new SpendLedger(null);

  const guardedFetch = createBudgetGuardedFetch({
    getPolicy: () => ({ ...basePolicy, maxPerRequest: 0.5, dailyLimit: 0.5 }),
    ledger,
    signer: async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error("Simulated Horizon timeout");
      }
      return {
        txHash: "retry_tx_ok",
        ledger: 999999,
        explorerUrl: "https://stellar.expert/explorer/testnet/tx/retry_tx_ok",
      };
    },
  });

  try {
    await assert.rejects(() => guardedFetch(`${baseUrl}/api/market-signal`), /Simulated Horizon timeout/);
    assert.equal(ledger.getDailyCommitted(), 0);

    const second = await guardedFetch(`${baseUrl}/api/market-signal`);
    assert.equal(second.ok, true);
    assert.equal(second.paid, true);
    assert.equal(ledger.getDailySpent(), 0.5);
  } finally {
    await mockServer.stop();
  }
});

test("mock x402 server rejects expired invoices with HTTP 410", async () => {
  const mockServer = createMockX402Server({
    merchantPublicKey: ALLOWED_ADDR,
    untrustedRecipient: UNTRUSTED_ADDR,
    horizonUrl: "https://horizon-testnet.stellar.org",
    invoiceTtlMs: 25,
    verifyPayment: async ({ txHash, expectedAmountXlm }) => ({
      valid: true,
      txHash,
      ledger: 999999,
      amountXlm: expectedAmountXlm,
    }),
  });

  const { baseUrl } = await mockServer.start(0);
  try {
    const challengeRes = await fetch(`${baseUrl}/api/market-signal`);
    assert.equal(challengeRes.status, 402);
    const challenge = await challengeRes.json();
    const invoiceId = challenge.accepts[0].invoiceId;

    await new Promise((r) => setTimeout(r, 50));

    const sig = Buffer.from(JSON.stringify({ x402Version: 2, invoiceId, txHash: "late_tx" })).toString("base64");
    const lateRes = await fetch(`${baseUrl}/api/market-signal`, {
      headers: { "PAYMENT-SIGNATURE": sig },
    });
    assert.equal(lateRes.status, 410);
  } finally {
    await mockServer.stop();
  }
});
