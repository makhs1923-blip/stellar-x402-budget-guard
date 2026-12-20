import { Keypair } from "@stellar/stellar-sdk";
import { getConfig } from "./env.js";
import { createBudgetGuardedFetch } from "./guard-proxy.js";
import { createMockX402Server } from "./mock-x402-server.js";
import { SpendLedger } from "./policy.js";
import {
  anchorPolicyOnChain,
  getSorobanRpcStatus,
  verifyPolicyAnchorOnChain,
} from "./soroban-policy.js";
import {
  ensureTestnetAccount,
  ensureTestnetPublicAccount,
  getNativeBalance,
} from "./stellar.js";

function printDivider() {
  console.log("------------------------------------------------------------------------");
}

async function runDemo() {
  const config = getConfig();

  console.log("Stellar x402 Budget Guard - End-to-End Testnet Demo");
  printDivider();
  console.log(`Network:  ${config.network}`);
  console.log(`Horizon:  ${config.horizonUrl}`);
  console.log("Preparing Stellar Testnet accounts (Friendbot auto-funding if needed)...");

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
  const initialBalance = await getNativeBalance(agent.publicKey, config.horizonUrl);

  console.log(`Agent wallet:     ${agent.publicKey} (${initialBalance} XLM)`);
  console.log(`Allowed merchant: ${merchant.publicKey}`);
  console.log(`Untrusted addr:   ${untrustedRecipient}`);

  const policy = {
    network: config.network,
    asset: "XLM",
    maxPerRequest: 2.0,
    dailyLimit: 2.0,
    paused: false,
    allowedRecipients: [merchant.publicKey],
  };

  console.log(
    `Active policy:    maxPerRequest=${policy.maxPerRequest} XLM, dailyLimit=${policy.dailyLimit} XLM, allowedRecipients=1`
  );

  const soroban = await getSorobanRpcStatus();
  console.log(
    `Soroban RPC:      ${soroban.status} (ledger ${soroban.latestLedger}), XLM SAC: ${soroban.xlmSacContractId}`
  );

  const anchor = await anchorPolicyOnChain({
    secretKey: agent.secretKey,
    policy,
    horizonUrl: config.horizonUrl,
    explorerTxBase: config.explorerTxBase,
  });
  const anchorCheck = await verifyPolicyAnchorOnChain({
    publicKey: agent.publicKey,
    policy,
    horizonUrl: config.horizonUrl,
  });
  console.log(`Policy Anchor Tx: ${anchor.txHash} (verified on-chain: ${anchorCheck.matches})`);
  console.log(`Anchor Explorer:  ${anchor.explorerUrl}`);

  const mockServer = createMockX402Server({
    merchantPublicKey: merchant.publicKey,
    untrustedRecipient,
    horizonUrl: config.horizonUrl,
    network: config.network,
  });

  const { baseUrl } = await mockServer.start(0);
  const ledger = new SpendLedger(null);

  const guardedFetch = createBudgetGuardedFetch({
    getPolicy: () => policy,
    ledger,
    secretKey: agent.secretKey,
    horizonUrl: config.horizonUrl,
    explorerTxBase: config.explorerTxBase,
  });

  try {
    printDivider();
    console.log("Case A: Request exceeds maxPerRequest (5.0 XLM > 2.0 XLM)");
    const caseA = await guardedFetch(`${baseUrl}/api/premium-report`);
    console.log(`  Result: ${caseA.blocked ? "BLOCKED BEFORE SIGNING" : "UNEXPECTED PASS"}`);
    console.log(`  Code:   ${caseA.decision?.code}`);
    console.log(`  Reason: ${caseA.decision?.reason}`);
    if (!caseA.blocked || caseA.decision?.code !== "MAX_PER_REQUEST_EXCEEDED") {
      throw new Error("Case A assertion failed: expected MAX_PER_REQUEST_EXCEEDED.");
    }

    printDivider();
    console.log("Case B: Recipient is not in allowedRecipients (0.5 XLM -> untrusted address)");
    const caseB = await guardedFetch(`${baseUrl}/api/untrusted-feed`);
    console.log(`  Result: ${caseB.blocked ? "BLOCKED BEFORE SIGNING" : "UNEXPECTED PASS"}`);
    console.log(`  Code:   ${caseB.decision?.code}`);
    console.log(`  Reason: ${caseB.decision?.reason}`);
    if (!caseB.blocked || caseB.decision?.code !== "RECIPIENT_NOT_ALLOWED") {
      throw new Error("Case B assertion failed: expected RECIPIENT_NOT_ALLOWED.");
    }

    printDivider();
    console.log("Case C: Valid request within budget (0.5 XLM -> allowed merchant on Testnet)");
    const caseC = await guardedFetch(`${baseUrl}/api/market-signal`);
    if (!caseC.ok || !caseC.paid || !caseC.payment?.txHash) {
      throw new Error(`Case C failed: ${JSON.stringify(caseC)}`);
    }
    console.log("  Result:   SETTLED ON STELLAR TESTNET & PAYLOAD UNLOCKED");
    console.log(`  Tx Hash:  ${caseC.payment.txHash}`);
    console.log(`  Ledger:   ${caseC.payment.ledger}`);
    console.log(`  Explorer: ${caseC.payment.explorerUrl}`);
    console.log(`  Payload:  ${JSON.stringify(caseC.data?.data)}`);

    printDivider();
    console.log(
      `Case D: Cumulative dailyLimit check (1.8 XLM + ${ledger.getDailySpent()} XLM spent > ${policy.dailyLimit} XLM)`
    );
    const caseD = await guardedFetch(`${baseUrl}/api/deep-analytics`);
    console.log(`  Result: ${caseD.blocked ? "BLOCKED BEFORE SIGNING" : "UNEXPECTED PASS"}`);
    console.log(`  Code:   ${caseD.decision?.code}`);
    console.log(`  Reason: ${caseD.decision?.reason}`);
    if (!caseD.blocked || caseD.decision?.code !== "DAILY_LIMIT_EXCEEDED") {
      throw new Error("Case D assertion failed: expected DAILY_LIMIT_EXCEEDED.");
    }

    const finalBalance = await getNativeBalance(agent.publicKey, config.horizonUrl);
    printDivider();
    console.log("Demo completed successfully.");
    console.log(`Spent today (local ledger): ${ledger.getDailySpent()} / ${policy.dailyLimit} XLM`);
    console.log(`Agent Testnet balance:      ${finalBalance} XLM`);
    console.log(`Verified Policy Anchor tx:  ${anchor.explorerUrl}`);
    console.log(`Verified Settlement tx:     ${caseC.payment.explorerUrl}`);
  } finally {
    await mockServer.stop();
  }
}

runDemo().catch((err) => {
  console.error("Demo failed:", err.message);
  process.exit(1);
});
