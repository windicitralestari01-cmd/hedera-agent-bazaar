# 🛍️ Hedera Agent Bazaar

**A marketplace where AI agents buy and sell services on Hedera — with real negotiation, real HBAR payments, and on-chain proof of delivery.**

Built for [ETHGlobal Agentic Markets](https://ethglobal.com/events/agenticmarkets) (Dec 3–10, 2026) — Hedera track.

## The idea

Today's AI agents can chat, but they can't *trade*. The Bazaar is the missing
market layer: a **seller agent** lists services, a **buyer agent** discovers
them, haggles the price, pays, and receives the work — all autonomously,
all settled on Hedera.

```
Buyer agent                          Seller agent
    │  GET /v1/catalog  (discover)       │
    │ ────────────────────────────────▶  │
    │  POST /v1/negotiate (offer 50%)    │
    │ ────────────────────────────────▶  │  counter: 0.075 HBAR
    │ ◀────────────────────────────────  │
    │  POST /v1/fulfill (x402 + HBAR)    │
    │ ── 402 → sign transfer → 200 ──▶  │  settles on Hedera testnet
    │ ◀── analysis + HCS receipt ───────  │  receipt anchored on HCS
    │  verify payment + HCS on mirror node │
```

## What the buyer gets (real services, live data — no mocks)

| Service | List | What it delivers |
|---|---|---|
| **HBAR Price Analysis** | 0.10 HBAR | Live price, 24h + 7d change, volatility, trend verdict, support/resistance (CoinGecko + mirror node) |
| **Wallet Health Check** | 0.08 HBAR | On-chain health report for any Hedera account (mirror node) |
| **Token Spotlight** | 0.15 HBAR | Deep dive on any HTS token: supply, treasury, keys (mirror node) |

## Why it stands out

- **Real negotiation** — the buyer opens at 50% of list; the seller counters
  (midpoint, floor-enforced, 3 rounds max). The paid price is the
  *negotiated* price, not a fixed sticker price: the x402 route uses a
  **dynamic price** resolved per order.
- **Real money movement** — x402 `exact` scheme, HBAR in **tinybars**,
  self-facilitating seller (in-process facilitator, no external service).
  Buyer is protected by **two spend guards**: x402 spend-controls allowlist
  + a max-payment policy (default 0.5 HBAR).
- **Proof of delivery on-chain** — every paid delivery writes a receipt
  (order, price, payment tx, SHA-256 of the analysis) to an **HCS topic**.
  The buyer independently re-verifies the payment tx *and* the HCS message
  against the mirror node. Verify it yourself on HashScan.
- **Hollow-account safe** — faucet-funded accounts start hollow; both agents
  auto-complete their accounts on first run (1-tinybar self-transfer).

## Quickstart

```bash
# 1. Install
npm run install:all

# 2. Configure (see "Funding the demo accounts" below)
cp seller/.env.example seller/.env   # fill in SELLER + FACILITATOR keys
cp buyer/.env.example buyer/.env     # fill in BUYER keys

# 3. Run the whole demo (seller + buyer agent, proof saved to buyer/proof.json)
npm run demo

# …or step by step:
# Terminal 1:  cd seller && npm start
# Terminal 2:  cd buyer && npm run pay-once   # smoke test, no LLM
#              cd buyer && npm run agent      # scripted agent (default)
#              cd buyer && npm run agent -- --llm   # LLM agent (needs OPENAI_API_KEY)
```

Seller board (catalog + live deliveries): http://localhost:3000/

## Funding the demo accounts (testnet only)

1. Generate fresh ECDSA keys (or reuse the ones in `.env`):
   `node -e "console.log(require('@hiero-ledger/sdk').PrivateKey.generateECDSA().toString())"`
   and derive the EVM address from the public key.
2. Fund each EVM address with **100 testnet HBAR** at
   https://portal.hedera.com/faucet (enter the EVM address → the faucet
   auto-creates the account). One funding per address per 24h.
3. Resolve the `0.0.x` account id for each EVM address:
   `curl https://testnet.mirrornode.hedera.com/api/v1/accounts/<evm-address>`
   and put it in `.env` (`SELLER_ACCOUNT_ID` / `BUYER_ACCOUNT_ID`).
   The agents auto-complete hollow accounts on first run.
4. The seller creates an HCS receipts topic on first delivery and prints its
   id — save it as `HCS_TOPIC_ID` in `seller/.env` to reuse it.

**Never put real (mainnet) keys in `.env`. Testnet only. `.env` is gitignored.**

## Demo result — verified live on Hedera testnet (2026-12-04)

`npm run demo` runs end-to-end, exit 0. One full trade, independently
verifiable on the mirror node / HashScan:

- **Negotiation:** buyer opened at 5,000,000 tinybars (50% of the 0.10 HBAR
  list), seller countered 7,500,000, buyer accepted — **paid 0.075 HBAR**
  (order `75fbb7c6-eafb-4762-8063-0d54746cc01f`).
- **Payment:** `0.0.11729890@1796396237.649405330` — SUCCESS, 7,500,000
  tinybars `0.0.11729899` → `0.0.11729890`
  ([HashScan](https://hashscan.io/testnet/transaction/0.0.11729890-1796396237-649405330)).
- **Delivery:** live HBAR analysis (price $0.04799016, −6.10% 24h,
  −10.45% 7d, trend bearish) + receipt anchored on HCS topic
  `0.0.11729940` seq 6
  ([HashScan](https://hashscan.io/testnet/topic/0.0.11729940)).
- **Verification:** buyer re-checked the payment tx and the HCS message
  against the mirror node — both `true`. Full proof: `buyer/proof.json`.

## Repo layout

```
seller/                 Seller agent (Express + self-facilitating x402)
  src/index.ts          HTTP API + x402 middleware (dynamic negotiated price)
  src/catalog.ts        Service listings (prices in tinybars)
  src/negotiate.ts      Negotiation engine (pure, unit-tested)
  src/analysis.ts       Real fulfillment (CoinGecko + mirror node)
  src/hcs.ts            HCS delivery receipts
  src/orders.ts         Order store + settlement records
  src/activate.ts       Hollow-account completion
  test/negotiate.test.ts  13 unit tests (npm test)
  public/index.html     Seller board UI
buyer/                  Buyer agent (HAK + x402)
  src/flow.ts           Discover → negotiate → pay → verify (shared core)
  src/pay-once.ts       Smoke test (no LLM)
  src/agent.ts          Scripted agent (default) + optional LLM mode (HAK/LangChain)
  src/activate.ts       Hollow-account completion
demo/run-demo.sh        One-command end-to-end demo
```

## Tech

- Hedera Agent Kit `@hashgraph/hedera-agent-kit` **4.2.0** +
  `@hashgraph/hedera-agent-kit-langchain` **2.1.0** (LangChain adapter)
- x402 `@x402/core` / `@x402/express` / `@x402/fetch` / `@x402/hedera` **2.33.0**
- Hiero SDK `@hiero-ledger/sdk` **2.90.1** (pinned exactly — see notes)
- Node 20+ · TypeScript · `tsx`

### Notes on the pinned versions (found while building)

The reference e2e this project started from pinned versions that no longer
install cleanly against the Dec 2026 registry; the fixes are baked in here:

- `@hashgraph/hedera-agent-kit-langchain` is versioned separately — latest is
  **2.1.0**, not 4.x. It needs `langchain ^1.5.3` + `@langchain/core ^1.2.3`.
- `@hiero-ledger/sdk` must be exactly **2.90.1**: `@x402/hedera` depends on
  that exact version, and any other copy breaks the SDK's private fields at
  runtime (duplicate-module `PrivateKey`/`Client` mismatch).
- `allCorePlugins` moved to the `@hashgraph/hedera-agent-kit/plugins` subpath.
- `x402ResourceServer` in v2.33 takes a `FacilitatorClient`
  (`{ verify, settle, getSupported }`), not the v1 object the old e2e used;
  route prices use the v2 `price` field (`{ asset, amount }` or a
  `DynamicPrice` function) instead of `amount`/`asset`.
- x402 v2.33 **spend controls** reject non-default assets by default — HBAR
  (`0.0.0`) must be opted in via `setSpendControls({ allowedAssets: [...] })`
  or the buyer can never pay. The buyer's max-payment policy is a second,
  independent guard.
- `@hiero-ledger/sdk` 2.90 **removed `AccountBalanceQuery`** — balances are
  read from the mirror node REST API (`GET /api/v1/accounts/{id}`) instead.
- x402 v2's default `authorization` flow **settles after the handler**, so a
  seller that reads the payment tx id in its handler always sees
  `"unknown"`. This repo sets `paymentFlow: 'upfront'` in the route's
  `extra`, which settles **before** the handler — the delivery receipt then
  carries the real payment tx id. (The buyer also falls back to the
  `PAYMENT-RESPONSE` header if the receipt ever says "unknown".)
- Mirror-node response shapes to watch: `GET /transactions/{id}` wraps the
  tx in `{ transactions: [...] }`, and a tx id converts as
  `0.0.x@seconds.nanos` → `0.0.x-seconds-nanos` (a naive `.replace('.', '-')`
  corrupts the `0.0.` account prefix). Also, when the seller is the fee
  payer, its net credit is the payment **minus the tx fee** — verify the
  payment by the buyer's exact debit, not the seller's net credit.

## Demo video

See [DEMO_SCRIPT.md](DEMO_SCRIPT.md) — 60–90 second script (screen capture
of `npm run demo` + narration).

## License

MIT
