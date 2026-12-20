import { Keypair } from "@stellar/stellar-sdk";
import {
  SpendLedger,
  createBudgetGuardedFetch,
  createMockX402Server,
  ensureTestnetAccount,
  ensureTestnetPublicAccount,
  getConfig,
} from "../src/index.js";

// Standard JSON-Schema tool definition compatible with Gemini, OpenAI, and MCP agents.
export const FETCH_PAID_API_TOOL = {
  name: "fetch_paid_api",
  description:
    "Call a paid x402 API endpoint on Stellar Testnet through the pre-sign Budget Guard firewall.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "Target x402 endpoint URL." },
    },
    required: ["url"],
  },
};

export function createAgentToolExecutor(guardedFetch) {
  return async function executeToolCall(toolName, args) {
    if (toolName !== FETCH_PAID_API_TOOL.name) {
      throw new Error(`Unknown tool: ${toolName}`);
    }
    const result = await guardedFetch(args.url);
    if (result.blocked) {
      return {
        status: "blocked_by_budget_guard",
        code: result.decision.code,
        reason: result.decision.reason,
        nextHint: "Choose a cheaper or allowlisted endpoint within your spending policy.",
      };
    }
    return {
      status: result.paid ? "paid_and_unlocked" : "ok",
      txHash: result.payment?.txHash || null,
      explorerUrl: result.payment?.explorerUrl || null,
      payload: result.data?.data || result.data,
    };
  };
}

async function runAgentExample() {
  const config = getConfig();
  console.log("AI Agent Tool-Calling Example (Budget Guard + Stellar Testnet)");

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

  const mockServer = createMockX402Server({
    merchantPublicKey: merchant.publicKey,
    untrustedRecipient: Keypair.random().publicKey(),
    horizonUrl: config.horizonUrl,
    network: config.network,
  });
  const { baseUrl } = await mockServer.start(0);

  const policy = {
    network: config.network,
    asset: "XLM",
    maxPerRequest: 2.0,
    dailyLimit: 2.0,
    paused: false,
    allowedRecipients: [merchant.publicKey],
  };

  const ledger = new SpendLedger(null);
  const guardedFetch = createBudgetGuardedFetch({
    getPolicy: () => policy,
    ledger,
    secretKey: agent.secretKey,
    horizonUrl: config.horizonUrl,
    explorerTxBase: config.explorerTxBase,
  });
  const executeTool = createAgentToolExecutor(guardedFetch);

  try {
    console.log("\n[Agent Turn 1] Calling tool fetch_paid_api -> /api/premium-report (5 XLM)");
    const firstTurn = await executeTool("fetch_paid_api", {
      url: `${baseUrl}/api/premium-report`,
    });
    console.log("Tool result:", JSON.stringify(firstTurn, null, 2));

    if (firstTurn.status === "blocked_by_budget_guard") {
      console.log(
        "\n[Agent Turn 2] Policy blocked 5 XLM call; falling back to /api/market-signal (0.5 XLM)"
      );
      const secondTurn = await executeTool("fetch_paid_api", {
        url: `${baseUrl}/api/market-signal`,
      });
      console.log("Tool result:", JSON.stringify(secondTurn, null, 2));
    }
  } finally {
    await mockServer.stop();
  }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}`) {
  runAgentExample().catch((err) => {
    console.error("Agent example failed:", err.message);
    process.exit(1);
  });
}
