import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { getConfig } from "./env.js";
import { createBudgetGuardedFetch } from "./guard-proxy.js";
import { SpendLedger, loadPolicy, savePolicy, validatePolicy } from "./policy.js";
import {
  anchorPolicyOnChain,
  getNativeXlmSacContractId,
  verifyPolicyAnchorOnChain,
} from "./soroban-policy.js";
import { ensureTestnetAccount, getNativeBalance } from "./stellar.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const POLICY_PATH = path.join(ROOT_DIR, "policy.json");
const LEDGER_PATH = path.join(ROOT_DIR, ".spend-ledger.json");

const TOOLS = [
  {
    name: "get_budget_status",
    description:
      "Inspect the AI agent's Stellar Testnet wallet balance, active spending policy, daily spend utilization, and on-chain policy anchor status.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "fetch_paid_api",
    description:
      "Call an HTTP x402 paid API endpoint through Stellar x402 Budget Guard. Checks maxPerRequest, dailyLimit, allowedRecipients, and kill switch before signing any Stellar Testnet payment.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Full HTTP(S) URL of the x402 endpoint to fetch.",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "set_kill_switch",
    description:
      "Pause or resume autonomous Stellar spending immediately by toggling policy.paused.",
    inputSchema: {
      type: "object",
      properties: {
        paused: {
          type: "boolean",
          description: "Set true to block all outgoing payments, false to resume.",
        },
      },
      required: ["paused"],
    },
  },
  {
    name: "anchor_policy_on_chain",
    description:
      "Anchor the SHA-256 hash and cap summary of the active spending policy onto the agent's Stellar Testnet account via ManageData for public on-chain verification.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

async function startMcpServer() {
  const config = getConfig();
  const agent = await ensureTestnetAccount({
    secretKey: config.agentSecretKey || null,
    horizonUrl: config.horizonUrl,
    friendbotUrl: config.friendbotUrl,
  });

  const ledger = new SpendLedger(LEDGER_PATH);
  let policy = fs.existsSync(POLICY_PATH)
    ? loadPolicy(POLICY_PATH)
    : validatePolicy({
        network: config.network,
        asset: "XLM",
        maxPerRequest: 2.0,
        dailyLimit: 2.0,
        paused: false,
        allowedRecipients: [],
      });

  const guardedFetch = createBudgetGuardedFetch({
    getPolicy: () => policy,
    ledger,
    secretKey: agent.secretKey,
    horizonUrl: config.horizonUrl,
    explorerTxBase: config.explorerTxBase,
  });

  const server = new Server(
    {
      name: "stellar-x402-budget-guard",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;

    try {
      if (name === "get_budget_status") {
        const balanceXlm = await getNativeBalance(agent.publicKey, config.horizonUrl);
        const anchor = await verifyPolicyAnchorOnChain({
          publicKey: agent.publicKey,
          policy,
          horizonUrl: config.horizonUrl,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  network: config.network,
                  agentPublicKey: agent.publicKey,
                  balanceXlm,
                  spentTodayXlm: ledger.getDailySpent(),
                  xlmSacContractId: getNativeXlmSacContractId(),
                  policy,
                  onChainPolicyAnchor: anchor,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      if (name === "fetch_paid_api") {
        const url = String(args.url || "").trim();
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
          throw new Error("Parameter 'url' must be an http:// or https:// URL.");
        }
        const result = await guardedFetch(url);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      }

      if (name === "set_kill_switch") {
        policy = savePolicy(POLICY_PATH, { ...policy, paused: Boolean(args.paused) });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ ok: true, paused: policy.paused }, null, 2),
            },
          ],
        };
      }

      if (name === "anchor_policy_on_chain") {
        const anchored = await anchorPolicyOnChain({
          secretKey: agent.secretKey,
          policy,
          horizonUrl: config.horizonUrl,
          explorerTxBase: config.explorerTxBase,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(anchored, null, 2),
            },
          ],
        };
      }

      throw new Error(`Unknown MCP tool: ${name}`);
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text", text: `Error: ${err.message}` }],
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

startMcpServer().catch((err) => {
  console.error("MCP server failed:", err.message);
  process.exit(1);
});
