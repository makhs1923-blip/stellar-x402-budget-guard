# 75-Second Demo Video Script (Loom / YouTube)

## 0:00 - 0:12 | The Problem
- **Screen:** Show `README.md` or dashboard header.
- **Voiceover:** "AI agents can now pay for APIs automatically using Stellar x402. But giving an agent an unrestricted wallet key means one loop or prompt injection can drain the wallet. Stellar x402 Budget Guard is a pre-sign spending firewall, MCP server, and operator desk for Stellar."

## 0:12 - 0:32 | Single-Command Live Testnet CLI (`npm run demo`)
- **Screen:** Terminal running `npm run demo`.
- **Voiceover:** "With one command, it funds Testnet accounts via Friendbot, anchors the SHA-256 policy digest on-chain via Stellar ManageData, blocks Case A (over per-request limit) and Case B (untrusted recipient) before signing, settles Case C live on Stellar Testnet, and blocks Case D once the daily budget is exhausted."
- **Action:** Click the printed Stellar Expert URL to show the real confirmed transaction on Stellar Testnet.

## 0:32 - 0:58 | Live Operator Web Dashboard (`npm run dashboard`)
- **Screen:** Browser on `http://127.0.0.1:4021` (or your Render live URL).
- **Voiceover:** "Operators get a live control desk: real Testnet balance, daily budget bar, one-click Kill Switch to pause spending immediately, persistent policy editing, light/dark themes, and CSV audit export."
- **Action:** Click Case A (blocked), Case C (settled -> Stellar Expert link), toggle Pause spending, click Case C again (`POLICY_PAUSED`), click Export CSV.

## 0:58 - 1:15 | MCP Server + Soroban Contract + Security Tests
- **Screen:** Show `src/mcp-server.js`, `contracts/budget-policy/src/lib.rs`, and `npm test` (11/11 passing, including concurrent TOCTOU race protection).
- **Voiceover:** "Any Claude, Cursor, or Antigravity agent can connect via `npm run mcp`, backed by race-safe budget reservation, StrKey validation, and an included Soroban Rust policy contract. Everything is open source and ready to run."
