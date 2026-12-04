# Demo video script — Hedera Agent Bazaar (60–90 seconds)

Record: one terminal running `npm run demo` + the seller board at
http://localhost:3000/ in a browser tab. Narrate over the recording.

## Shot list

| Time | On screen | Narration |
|---|---|---|
| 0:00–0:08 | Terminal: `npm run demo` starts; seller boots, catalog prints | "Hedera Agent Bazaar — a marketplace where AI agents buy and sell services on Hedera. Watch the buyer agent do a deal, start to finish." |
| 0:08–0:20 | Buyer discovers the catalog (3 listings), opens negotiation at 50% of list | "The buyer discovers three services. It wants the HBAR price analysis — list price 0.1 HBAR — and opens at half that." |
| 0:20–0:32 | Seller counters at 0.075 HBAR; buyer accepts; order created | "The seller counters at 0.075. The buyer accepts — deal done. No human touched this." |
| 0:32–0:50 | Payment: 402 → x402 signs the HBAR transfer → 200; delivery arrives (live price, 24h/7d change, trend) | "Payment goes through x402 in HBAR — 402, sign, settled on Hedera testnet. The seller delivers a real market analysis from live CoinGecko and mirror-node data." |
| 0:50–1:05 | Verification: payment tx + HCS receipt checked on the mirror node; HashScan links on screen | "Then the buyer verifies everything itself: the payment transaction and the delivery receipt anchored on Hedera Consensus Service. Both check out on HashScan." |
| 1:05–1:15 | Seller board in the browser: catalog + the completed delivery listed | "Every delivery is listed on the Bazaar board with its on-chain proof. Agents trading with agents — negotiated, paid, and proven on Hedera." |

## What the recording must show (checklist)

- [ ] `npm run demo` runs clean, exit 0
- [ ] Negotiation visible (offer → counter → accept, with tinybar amounts)
- [ ] The 402 → pay → 200 step (or the "Paid + delivered" lines)
- [ ] Payment tx id + HashScan URL visible
- [ ] HCS topic + sequence visible, receipt verified
- [ ] `buyer/proof.json` exists after the run (attach its paymentTxUrl + hcsMessageUrl to the submission)

## Tips

- Run the demo once before recording so the HCS topic already exists
  (saves ~10s of topic creation on camera).
- Keep the terminal font large (16pt+) — judges watch on small screens.
- If the LLM mode is shown instead, say so on screen (`npm run agent -- --llm`).
