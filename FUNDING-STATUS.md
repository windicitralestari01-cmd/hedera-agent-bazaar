# Funding status — Hedera Agent Bazaar demo accounts (TESTNET)

Generated 2026-12-04 (fresh ECDSA keys, never used on mainnet).
Private keys live ONLY in `seller/.env` / `buyer/.env` on the build machine
(chmod 600, gitignored). **Never paste them in chat.**

## ✅ Accounts FUNDED (2026-12-04, 10 testnet HBAR each via portal.hedera.com/faucet)

| Role | EVM address (faucet input) | Hedera account id | Balance |
|---|---|---|---|
| Seller / facilitator | `0xa05f1b98e0c4b74677e6cdb563052e530d2a9046` | `0.0.11729890` | 10 HBAR |
| Buyer | `0x93b602133229499c9a2fecd96552b5c58551be73` | `0.0.11729899` | 10 HBAR |

Note: the faucet sends **10 HBAR per request** (100 HBAR/day limit), not 100
at once. 10 HBAR each is plenty for the demo (each trade is ~0.075 HBAR +
fees). `.env` files already filled with the `0.0.x` ids above.

## HCS receipts topic

`0.0.11729940` — created on first delivery, saved as `HCS_TOPIC_ID` in
`seller/.env` for repeat runs.

## How to fund (needs a browser — portal is Cloudflare-blocked for curl)

1. Open https://portal.hedera.com/faucet, enter each EVM address above,
   click RECEIVE 10 TESTNET HBAR. One funding per address per 24h.
2. Resolve the `0.0.x` id: `curl https://testnet.mirrornode.hedera.com/api/v1/accounts/<evm-address>`
3. Fill `SELLER_ACCOUNT_ID` + `FACILITATOR_ACCOUNT_ID` in `seller/.env`
   (same account) and `BUYER_ACCOUNT_ID` in `buyer/.env`.
4. Run the green check: `npm run demo` (or `npm run pay-once` in `buyer/`).
   First run auto-completes both hollow accounts and creates the HCS topic;
   save the printed topic id as `HCS_TOPIC_ID` in `seller/.env`.
5. Capture the proof: `buyer/proof.json` (payment tx + HCS receipt + HashScan links).

## ✅ Demo GREEN (2026-12-04, after funding)

`npm run demo` exit 0 — full flow, both verifications `true`:

- **Negotiation:** buyer opened 5,000,000 tinybars (50% of list), seller
  countered 7,500,000, buyer accepted — paid **0.075 HBAR**
  (order `75fbb7c6-eafb-4762-8063-0d54746cc01f`).
- **Payment:** `0.0.11729890@1796396237.649405330` — SUCCESS, 7,500,000
  tinybars `0.0.11729899` → `0.0.11729890`
  ([HashScan](https://hashscan.io/testnet/transaction/0.0.11729890-1796396237-649405330)).
- **Delivery:** live HBAR analysis ($0.04799016, −6.10% 24h, −10.45% 7d,
  trend bearish) + receipt on HCS topic `0.0.11729940` seq 6
  ([HashScan](https://hashscan.io/testnet/topic/0.0.11729940)).
- **Verification:** buyer re-checked payment tx + HCS message on the mirror
  node — `paymentVerified: true`, `hcsVerified: true`. Proof: `buyer/proof.json`.

Bugs fixed on the way to green (also in README "Notes"):
- `AccountBalanceQuery` removed in SDK 2.90 → balances via mirror node REST.
- Default `authorization` flow settles AFTER the handler → seller used
  `paymentFlow: 'upfront'` (+ buyer falls back to the `PAYMENT-RESPONSE`
  header) so the receipt carries the real payment tx id.
- `mirrorTxId` naive `.replace('.', '-')` corrupted the `0.0.` prefix.
- Mirror node `GET /transactions/{id}` wraps the tx in `{ transactions: [] }`.
- Seller-as-fee-payer nets payment minus tx fee — verify by buyer's exact debit.

## Verified pre-funding (2026-12-04)

- `tsc --noEmit` clean (seller + buyer); 13/13 negotiation unit tests pass.
- Live seller: `/health`, `/v1/catalog`, `/v1/negotiate` (3-round haggle),
  `/v1/fulfill` returns a real **402** with the negotiated amount
  (7,500,000 tinybars = 0.075 HBAR for a 5,000,000 opening offer).
- Buyer x402 client: accepts the HBAR quote (after the spend-controls fix),
  builds + signs the transfer. It stops at payload creation only because the
  dummy `payTo` (`0.0.TODO`) is not a parseable account id — expected.
