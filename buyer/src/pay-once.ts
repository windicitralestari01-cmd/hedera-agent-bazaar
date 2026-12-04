/**
 * Buyer smoke test — no LLM. Proves the full Bazaar loop:
 * discover → negotiate → x402 pay → deliver → mirror-node verify.
 *
 *   npm run pay-once
 *
 * Env (buyer/.env): BUYER_ACCOUNT_ID, BUYER_PRIVATE_KEY (ECDSA),
 * SELLER_URL, HEDERA_NETWORK, MAX_PAYMENT_TINYBARS.
 */
import 'dotenv/config';
import { PrivateKey } from '@hiero-ledger/sdk';
import { runBazaarFlow } from './flow.js';
import { ensureAccountActive } from './activate.js';

const ACCOUNT_ID = process.env.BUYER_ACCOUNT_ID!;
const PRIVATE_KEY = process.env.BUYER_PRIVATE_KEY!;
const SELLER_URL = process.env.SELLER_URL || 'http://localhost:3000';
const NETWORK = (process.env.HEDERA_NETWORK || 'hedera:testnet') as
  | 'hedera:testnet'
  | 'hedera:mainnet';
const MAX_PAYMENT_TINYBARS = BigInt(process.env.MAX_PAYMENT_TINYBARS || '50000000'); // 0.5 HBAR

if (!ACCOUNT_ID || !PRIVATE_KEY) {
  console.error('❌ Set BUYER_ACCOUNT_ID and BUYER_PRIVATE_KEY in buyer/.env');
  process.exit(1);
}

async function main() {
  const key = PrivateKey.fromStringECDSA(PRIVATE_KEY);
  await ensureAccountActive(ACCOUNT_ID, key, 'Buyer');

  console.log(`🛒 Buyer ${ACCOUNT_ID} → ${SELLER_URL}`);
  console.log(`   Max payment guard: ${MAX_PAYMENT_TINYBARS} tinybars`);

  const proof = await runBazaarFlow({
    sellerUrl: SELLER_URL,
    buyerAccountId: ACCOUNT_ID,
    buyerPrivateKey: key,
    network: NETWORK,
    maxPaymentTinybars: MAX_PAYMENT_TINYBARS,
    log: (m) => console.log(m),
  });

  console.log('\n✅ PAYMENT SETTLED & DELIVERY VERIFIED');
  console.log(JSON.stringify(proof, null, 2));
  if (!proof.paymentVerified || !proof.hcsVerified) {
    console.error('⚠️ Flow completed but on-chain verification did not fully pass.');
    process.exit(2);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
