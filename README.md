# Stellar x402 Budget Guard

Pre-sign spending-limit firewall, x402 v2 payment proxy, and live operator dashboard for AI agents paying APIs on **Stellar Testnet**.

**Live Demo Dashboard:** https://stellar-x402-budget-guard.onrender.com  
**Public Repository:** https://github.com/makhs1923-blip/stellar-x402-budget-guard

Built for **Stellar Hacks: Full Orbit (The 2026 Year in Review Hackathon)**, combining two 2026 Stellar tracks: **x402 agent payments** and **spending-limit guardrails / delegated control**.

## What It Does and Who It Is For

AI agents can pay for APIs over HTTP using `402 Payment Required` (`x402`), but handing an unrestricted wallet private key directly to an agent creates immediate financial risk: a retry loop, hallucination, or prompt injection can drain the wallet or pay an untrusted address.

**Stellar x402 Budget Guard** sits between an AI agent and paid `x402` endpoints:
- **For AI agent developers:** drop-in `createBudgetGuardedFetch()` wrapper around `fetch()` that enforces `maxPerRequest`, `dailyLimit`, `allowedRecipients`, and an emergency `paused` kill switch **before** the wallet signs a Stellar transaction.
- **For operators and judges:** a single-command CLI demo (`npm run demo`) and a local Web Dashboard (`npm run dashboard`) with live Stellar Testnet balances, policy controls, and clickable Stellar Expert transaction proofs.

## Verified Stellar Testnet Proof

Recorded from an end-to-end execution of `npm run demo` on **December 20, 2026**:

| Field | Verified Value |
| --- | --- |
| Network | `stellar:testnet` (`https://horizon-testnet.stellar.org` + `https://soroban-testnet.stellar.org`) |
| Deployed Soroban Policy Contract ID | `CC5XJJGVF7KGJWI2IWXR754Q7FOQHJ6N6RTVYLC52BFEVAYRIJNP2FYP` |
| Soroban Contract Explorer | https://stellar.expert/explorer/testnet/contract/CC5XJJGVF7KGJWI2IWXR754Q7FOQHJ6N6RTVYLC52BFEVAYRIJNP2FYP |
| Native XLM SAC Contract ID | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| On-Chain Policy Anchor Tx (`ManageData`) | `d081f2752b21c8f83741bef2bc17ceabcce878b36bb9ceb647a3e2e69ebab602` |
| Policy Anchor Explorer | https://stellar.expert/explorer/testnet/tx/d081f2752b21c8f83741bef2bc17ceabcce878b36bb9ceb647a3e2e69ebab602 |
| x402 Payment Settlement Tx (`0.5 XLM`, Ledger `6344698`) | `3234c2fa7c30cc9c3ca089db3eefc11cc8f8c847f64d16529ef6d8777be38241` |
| Settlement Explorer | https://stellar.expert/explorer/testnet/tx/3234c2fa7c30cc9c3ca089db3eefc11cc8f8c847f64d16529ef6d8777be38241 |
| Agent Testnet Account | `GAOXDWTGUX475HBFZ7AZREFCMAQIUZDMWURSPCH52AWGFQ46E67JGW4F` |
| Allowed Merchant Account | `GD5GDTIPKJN5LD7SMELFP35OVHNBUR2EPBXQHXIASJGEHIMHHLHIWHJX` |

## How to Run

### Prerequisites
- Node.js `20+` (tested on `v26.13.1`)
- Internet access to Stellar Testnet Horizon and Friendbot (for live settlement)

### 1. Install Dependencies
```bash
npm install
```

### 2. Optional Environment Configuration
Copy `.env.example` to `.env` if you want to supply your own Stellar Testnet keys or custom ports. **This step is optional**: if `AGENT_SECRET_KEY` and `MERCHANT_PUBLIC_KEY` are left empty, `npm run demo` and `npm run dashboard` automatically generate and fund fresh Stellar Testnet accounts via Friendbot.

```bash
cp .env.example .env
```

### 3. Run the Single-Command End-to-End Demo
```bash
npm run demo
```

What `npm run demo` executes:
1. **Case A (`5.0 XLM` > `maxPerRequest: 2.0 XLM`):** blocked locally before signing (`MAX_PER_REQUEST_EXCEEDED`).
2. **Case B (`0.5 XLM` to unapproved recipient):** blocked locally before signing (`RECIPIENT_NOT_ALLOWED`).
3. **Case C (`0.5 XLM` to allowed merchant):** signed and submitted live on **Stellar Testnet**, verified on-chain by the local `x402` server via Horizon, unlocks the protected JSON payload, and prints the real `txHash` and Stellar Expert URL.
4. **Case D (`1.8 XLM` + `0.5 XLM` already spent > `dailyLimit: 2.0 XLM`):** blocked locally before signing (`DAILY_LIMIT_EXCEEDED`).

### 4. Run Automated Tests (Offline)
```bash
npm test
```

### 5. Launch the Interactive Operator Web Dashboard
```bash
npm run dashboard
```
Open `http://127.0.0.1:4021` in your browser to inspect live Testnet balance, copy the wallet address, toggle the **Pause spending** kill switch, edit and persist `policy.json` rules, switch light/dark themes, trigger Cases A through D, export the audit ledger as CSV, and open settled transactions in Stellar Expert.

### 6. Run the AI Agent Tool-Calling Example
```bash
npm run agent-example
```
Demonstrates a standard JSON-Schema tool (`fetch_paid_api`, compatible with Gemini, OpenAI, and MCP) where an agent attempts an expensive 5 XLM call, receives a structured `blocked_by_budget_guard` response, and automatically falls back to an approved 0.5 XLM endpoint on Stellar Testnet.

### 7. Connect as a Native MCP Server (Claude Desktop / Cursor / Antigravity)
```bash
npm run mcp
```
Exposes four stdio MCP tools (`get_budget_status`, `fetch_paid_api`, `set_kill_switch`, `anchor_policy_on_chain`) using `@modelcontextprotocol/sdk`.

### 8. One-Click Cloud Deployment (Live Demo URL)
This repository includes `render.yaml` and `Dockerfile` for instant deployment on Render, Railway, or Fly.io (`HOST=0.0.0.0`, automatic `PORT` and `RENDER_EXTERNAL_HOSTNAME` support with CSRF protection preserved).

### 9. Soroban On-Chain Policy Contract (Rust Source Included)
`contracts/budget-policy/src/lib.rs` contains a complete Soroban smart contract enforcing `max_per_request`, `daily_limit`, `period_ledgers`, `paused`, and `allowed_recipients` on-chain. On any machine with Rust + Stellar CLI installed:
```bash
cd contracts/budget-policy
stellar contract build
stellar contract deploy --wasm target/wasm32-unknown-unknown/release/stellar_x402_budget_policy.wasm --network testnet
```

## Security Hardening
- **Race-safe daily budget reservation:** Concurrent `guardedFetch()` calls reserve spend synchronously in integer stroops before signing and release reservations on signer error, preventing TOCTOU double-spend races.
- **Cryptographic recipient validation:** Every address in `allowedRecipients` and incoming x402 payment targets is validated via `StrKey.isValidEd25519PublicKey()`.
- **Local dashboard protection:** State-changing `POST` endpoints validate `Host`, `Origin`, `Content-Type: application/json`, and a per-session `X-Guard-Token` (timing-safe comparison); static assets use an explicit allowlist.
- **Invoice TTL and replay defense:** Mock x402 invoices expire after 60 seconds (`HTTP 410`) and redeemed `txHash` values cannot be reused (`HTTP 409`).
- **Fail-closed atomic persistence:** Policy and spend ledger files write atomically via `.tmp` + rename; corrupted ledger files fail closed instead of resetting daily limits to zero.

## Using the Guard Proxy in Your Own Agent

```js
import { createBudgetGuardedFetch, SpendLedger, loadPolicy } from "./src/index.js";

const ledger = new SpendLedger(".spend-ledger.json");
const guardedFetch = createBudgetGuardedFetch({
  getPolicy: () => loadPolicy("./policy.json"),
  ledger,
  secretKey: process.env.AGENT_SECRET_KEY,
  horizonUrl: "https://horizon-testnet.stellar.org",
});

const result = await guardedFetch("http://127.0.0.1:4020/api/market-signal");
if (result.blocked) {
  console.log("Blocked before signing:", result.decision.code, result.decision.reason);
} else if (result.paid) {
  console.log("Settled on Stellar Testnet:", result.payment.explorerUrl);
  console.log("Unlocked payload:", result.data);
}
```

## Live on Stellar Testnet vs Locally Mocked

To keep judging transparent and honest:

| Component | Status | Details |
| --- | --- | --- |
| Testnet wallet funding | **Live on Stellar Testnet** | Auto-funded via `https://friendbot.stellar.org` using `@stellar/stellar-sdk` `17.5.0`. |
| Payment signing & settlement | **Live on Stellar Testnet** | Real signed native XLM `Operation.payment` transactions submitted to `https://horizon-testnet.stellar.org` with `Memo.text(invoiceId)`. |
| Payment verification | **Live on Stellar Testnet** | The x402 server verifies `tx.successful`, `tx.memo`, recipient, and stroop-exact amount directly against Horizon Testnet and rejects replayed `txHash` values. |
| Soroban policy contract | **Live on Stellar Testnet** | `contracts/budget-policy/src/lib.rs` compiled to WASM, deployed and initialized on Stellar Testnet at `CC5XJJGVF7KGJWI2IWXR754Q7FOQHJ6N6RTVYLC52BFEVAYRIJNP2FYP` (`contracts/budget-policy/deployed-testnet.json`). |
| On-chain policy anchor & Soroban RPC | **Live on Stellar Testnet** | `Operation.manageData` anchors the SHA-256 policy digest and cap summary onto the agent's Testnet account; `rpc.Server` verifies live Soroban RPC health and the official Native XLM SAC contract ID. |
| Paid x402 API server | **Locally mocked** | `src/mock-x402-server.js` runs on localhost and implements x402 v2 headers (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`) with CAIP-2 network `stellar:testnet`. |
| Runtime proxy guard & spend ledger | **Local pre-sign firewall** | `policy.json` and `.spend-ledger.json` enforce race-safe limits locally before signing (mirroring the deployed Soroban policy contract rules). |

### Production Upgrade Path
- **On-chain spending policies:** Replace local pre-sign checks with a Soroban Smart Account spending-limit policy contract via `smart-account-kit` so limits are enforced at the protocol layer even if the host process is compromised.
- **USDC / Soroban SAC settlement:** Switch from native XLM Horizon payments to `@x402/stellar` Soroban authorization-entry settlement with fee-sponsored facilitators once Testnet/Mainnet USDC liquidity and relayer keys are configured.

## Project Structure

```text
stellar-x402-budget-guard/
├── package.json
├── .gitignore
├── .env.example
├── policy.json
├── DESIGN.md
├── AGENTS.md
├── README.md
├── src/
│   ├── env.js                # Zero-dependency .env loader and Testnet config
│   ├── policy.js             # Pre-sign policy evaluator (stroop-exact) and spend ledger
│   ├── stellar.js            # @stellar/stellar-sdk v17.5.0 Friendbot, payment, Horizon verify
│   ├── mock-x402-server.js   # Local x402 v2 HTTP 402 server with live Horizon verification
│   ├── guard-proxy.js        # createBudgetGuardedFetch() pre-sign firewall wrapper
│   ├── index.js              # Public library exports
│   ├── demo.js               # Single-command CLI demo (`npm run demo`)
│   └── dashboard-server.js   # Operator Web Dashboard server (`npm run dashboard`)
├── public/
│   ├── index.html            # Accessible operator dashboard markup
│   ├── styles.css            # Light/dark theme tokens and responsive layout
│   └── app.js                # Dashboard state, kill switch, policy editor, live scenarios
├── examples/
│   └── ai-agent-tool.js      # Tool-calling AI agent fallback example (`npm run agent-example`)
└── test/
    └── policy.test.js        # Automated policy & security tests (`npm test`)
```
