#!/usr/bin/env bash
# Hedera Agent Bazaar — one-command end-to-end demo.
# Starts the seller, runs the buyer agent, prints the whole
# discover → negotiate → pay → verify flow, saves proof.json.
#
# Prerequisites: seller/.env + buyer/.env filled with FUNDED testnet
# accounts (see README.md "Funding the demo accounts").
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

for d in seller buyer; do
  if [ ! -f "$d/.env" ]; then echo "❌ Missing $d/.env — copy $d/.env.example and fill it in."; exit 1; fi
  if grep -q "TODO" "$d/.env"; then echo "❌ $d/.env still has TODO placeholders — fund the accounts first (README.md)."; exit 1; fi
done

echo "🛍️  Hedera Agent Bazaar — demo"
echo "───────────────────────────────"
echo "▶ Starting seller…"
(cd seller && npm start > /tmp/bazaar-seller.log 2>&1 & echo $! > /tmp/bazaar-seller.pid)
cleanup() { kill "$(cat /tmp/bazaar-seller.pid)" 2>/dev/null || true; }
trap cleanup EXIT

for i in $(seq 1 30); do
  if curl -s -m 2 http://localhost:3000/health >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -s http://localhost:3000/health | echo "   seller: $(cat)"
echo
echo "▶ Running buyer agent…"
(cd buyer && npm run agent)
echo
echo "🏁 Demo complete. Proof: buyer/proof.json"
echo "   Seller board: http://localhost:3000/"
