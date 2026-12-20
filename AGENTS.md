# AGENTS.md

Guidance for coding agents and judges inspecting or running `stellar-x402-budget-guard`.

## What This Repo Contains
- `src/policy.js`: Pure pre-sign spending policy evaluator (`maxPerRequest`, `dailyLimit`, `allowedRecipients`, `paused` kill switch) and stroop-accurate daily spend ledger.
- `src/stellar.js`: Live Stellar Testnet client using `@stellar/stellar-sdk` v17.5.0 (Friendbot funding, XLM `Operation.payment` submission, and Horizon on-chain verification).
- `src/mock-x402-server.js`: Local HTTP `402 Payment Required` server using x402 v2 headers (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`) and real Horizon verification.
- `src/guard-proxy.js`: Reusable `createBudgetGuardedFetch()` wrapper that enforces policy rules before invoking the wallet signer.
- `src/demo.js`: Single-command end-to-end Stellar Testnet CLI demo.
- `src/dashboard-server.js` + `public/`: Local operator Web Dashboard (`http://127.0.0.1:4021`).
- `test/policy.test.js`: Automated tests using `node:test`.

## How to Run
1. Install dependencies (Node.js 20+ required):
   ```bash
   npm install
   ```
2. Run automated unit and proxy tests (offline, no network required):
   ```bash
   npm test
   ```
3. Run the single-command end-to-end Stellar Testnet demo (auto-funds Testnet accounts via Friendbot if `.env` keys are omitted):
   ```bash
   npm run demo
   ```
4. Launch the interactive operator Web Dashboard:
   ```bash
   npm run dashboard
   ```
   Then open `http://127.0.0.1:4021`.

## Security Rules
- Never commit `.env`, secret keys (`S...`), or `.spend-ledger.json`.
- `.env.example` documents all optional configuration variables without real secrets.
- Always evaluate `policy.json` before signing any Stellar transaction.
