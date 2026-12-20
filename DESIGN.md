# Design Direction: Stellar x402 Budget Guard

## Identity & Mood
- **Character:** Treasury control desk for autonomous agent spend. Calm, legible, high-contrast, built for quick inspection and immediate intervention (pause/edit limits).
- **Dials:** ENERGY 2 (clear hierarchy, crisp status contrast) / RHYTHM 2 (structured 2-column operator desk) / MOTION 1 (subtle state transitions only, zero decorative loops).

## Palette
- **Light Mode (default):**
  - Canvas: `#F6F4EF` (warm archival paper, reduces glare during long monitoring)
  - Surface: `#FFFFFF` with `#DDD8CE` hairline border
  - Primary ink: `#16181D` (contrast > 14:1)
  - Secondary ink: `#525866` (contrast > 6:1)
  - Primary action accent: `#1D4ED8` (single focal accent for primary controls)
  - Semantic statuses: Settled `#166534` on `#DCFCE7`, Blocked `#991B1B` on `#FEE2E2`, Paused `#92400E` on `#FEF3C7`
- **Dark Mode (toggleable):**
  - Canvas: `#111317`
  - Surface: `#191C22` with `#2B303B` border
  - Primary ink: `#F3F4F6`
  - Secondary ink: `#A3AAB8`
  - Primary action accent: `#60A5FA` (with `#0B1220` button ink for > 7:1 contrast)

## Typography
- **UI & Headings:** System sans-serif stack (`"Segoe UI", "IBM Plex Sans", system-ui, sans-serif`) for instant zero-CLS rendering without third-party font blocking.
- **Data Only:** Monospace (`"Cascadia Code", "SFMono-Regular", Consolas, monospace`) reserved strictly for Stellar addresses, XLM amounts, and transaction hashes.

## Layout & Craftsmanship
- **Operator-first structure:** Top bar (identity, network status, theme toggle, Kill Switch) -> Budget & Wallet strip -> Two-column desk (left: Policy Editor + Live Testnet Scenario Triggers; right: Live Audit & Settlement Ledger).
- **Radii:** `6px` for controls and inputs, `10px` for panels, `4px` for status tags. No pill-everything styling.
- **No decorative clutter:** Zero decorative emojis, zero fake stats, zero ambient glow, zero background grids.
