# DoraHacks Submission Draft — Stellar Hacks: Full Orbit (2026)

## Project Name
**Stellar x402 Budget Guard**

## Live Links
- **Live Demo Dashboard:** https://stellar-x402-budget-guard.onrender.com
- **Public GitHub Repo:** https://github.com/makhs1923-blip/stellar-x402-budget-guard

## One-Line Tagline
Pre-sign spending-limit firewall, MCP server, and live operator dashboard for AI agents paying x402 APIs on Stellar Testnet.

## 2026 Mixtape Tracks Combined
- **Agents got wallets (`x402`):** HTTP `402 Payment Required` flow (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`, CAIP-2 `stellar:testnet`) + native **MCP server** (`npm run mcp`) for Claude, Cursor, and Antigravity.
- **Smart-account spending rules & delegated control:** Pre-sign policy firewall (`maxPerRequest`, `dailyLimit`, `allowedRecipients`, emergency Kill Switch), on-chain SHA-256 policy anchoring via Stellar `ManageData`, Soroban RPC integration, and a Soroban Rust policy contract (`contracts/budget-policy/src/lib.rs`).

## Problem & Solution
AI agents can autonomously pay for data and APIs using `x402`, but exposing an unrestricted wallet key lets a retry loop, hallucination, or prompt injection drain funds or pay an attacker.

**Stellar x402 Budget Guard** sits between the AI agent and Stellar:
1. **Drop-in Guard Proxy (`createBudgetGuardedFetch`):** Evaluates `policy.json` and reserves daily budget atomically (race-safe in integer stroops) *before* invoking the wallet signer.
2. **MCP Server (`npm run mcp`):** Exposes `get_budget_status`, `fetch_paid_api`, `set_kill_switch`, and `anchor_policy_on_chain` to any MCP-compatible AI agent.
3. **Live Operator Dashboard (`npm run dashboard`):** Real-time Stellar Testnet balance, daily budget bar, one-click Kill Switch, persistent policy editor, CSV audit export, and direct Stellar Expert proof links.
4. **On-Chain Verifiability:** Every approved payment settles live on Stellar Testnet with `Memo.text(invoiceId)` replay protection, and the canonical SHA-256 policy digest is anchored on-chain via `Operation.manageData`.

## How Judges Can Run It (1 Command)
```bash
git clone https://github.com/makhs1923-blip/stellar-x402-budget-guard.git
cd stellar-x402-budget-guard
npm install
npm run demo
```
(No manual wallet setup or API keys needed — Testnet accounts are auto-funded via Friendbot.)

Additional commands:
- `npm test` — 11 automated unit & security regression tests (including concurrent `Promise.all` TOCTOU race test, `StrKey` validation, invoice TTL, and fail-closed ledger test).
- `npm run dashboard` — interactive operator UI at `http://127.0.0.1:4021`.
- `npm run mcp` — stdio MCP server for AI agents.

## Verified Stellar Testnet Proof (On-Chain Contract & Transactions)
- **Deployed Soroban Policy Contract ID:** `CC5XJJGVF7KGJWI2IWXR754Q7FOQHJ6N6RTVYLC52BFEVAYRIJNP2FYP`
  - https://stellar.expert/explorer/testnet/contract/CC5XJJGVF7KGJWI2IWXR754Q7FOQHJ6N6RTVYLC52BFEVAYRIJNP2FYP
- **On-Chain Policy Anchor (`Operation.manageData`):** `d081f2752b21c8f83741bef2bc17ceabcce878b36bb9ceb647a3e2e69ebab602`
  - https://stellar.expert/explorer/testnet/tx/d081f2752b21c8f83741bef2bc17ceabcce878b36bb9ceb647a3e2e69ebab602
- **x402 Payment Settlement (`0.5 XLM`, Ledger `6344698`):** `3234c2fa7c30cc9c3ca089db3eefc11cc8f8c847f64d16529ef6d8777be38241`
  - https://stellar.expert/explorer/testnet/tx/3234c2fa7c30cc9c3ca089db3eefc11cc8f8c847f64d16529ef6d8777be38241
- **Native XLM SAC Contract ID (Testnet):** `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
