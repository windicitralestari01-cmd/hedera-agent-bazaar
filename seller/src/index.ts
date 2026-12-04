/**
 * Hedera Agent Bazaar — Seller agent.
 *
 * A marketplace seller that:
 *  1. Lists services (GET /v1/catalog) — free discovery
 *  2. Negotiates price (POST /v1/negotiate) — free, up to 3 rounds
 *  3. Takes payment via x402 + HBAR (POST /v1/fulfill) — self-facilitating,
 *     dynamic price = the negotiated order price, tinybars
 *  4. Delivers a REAL service (live CoinGecko + mirror-node data)
 *  5. Anchors a delivery receipt on HCS (Hedera Consensus Service)
 *
 * Env:
 *   SELLER_ACCOUNT_ID        – receives payment (also HCS operator)
 *   FACILITATOR_ACCOUNT_ID   – fee payer (can be same as seller for demos)
 *   FACILITATOR_PRIVATE_KEY  – ECDSA key controlling fee-payer account
 *   HEDERA_NETWORK           – hedera:testnet (default)
 *   HCS_TOPIC_ID             – reuse an existing receipts topic (optional)
 *   PORT                     – default 3000
 */
import 'dotenv/config';
import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { AccountId, Client, PrivateKey } from '@hiero-ledger/sdk';
import { x402Facilitator } from '@x402/core/facilitator';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import {
  createHederaPreflightTransfer,
  createHederaSignAndSubmitTransaction,
  createHederaVerifyPayerSignature,
  type FacilitatorHederaSigner,
} from '@x402/hedera';
import { ExactHederaScheme as ExactHederaFacilitatorScheme } from '@x402/hedera/exact/facilitator';
import { ExactHederaScheme as ExactHederaServerScheme } from '@x402/hedera/exact/server';
import { SERVICES, getService, tinybarsToHbar } from './catalog.js';
import { negotiate } from './negotiate.js';
import {
  createOrder,
  findSettlement,
  getOrder,
  listOrders,
  recordSettlement,
} from './orders.js';
import { fulfill, hashAnalysis } from './analysis.js';
import { ensureTopic, hcsClient, submitReceipt } from './hcs.js';
import { ensureAccountActive } from './activate.js';

const PORT = Number(process.env.PORT || 3000);
const SELLER = process.env.SELLER_ACCOUNT_ID;
const FEE_PAYER = process.env.FACILITATOR_ACCOUNT_ID || SELLER;
const FEE_PAYER_KEY = process.env.FACILITATOR_PRIVATE_KEY;
const NETWORK = (process.env.HEDERA_NETWORK || 'hedera:testnet') as
  | 'hedera:testnet'
  | 'hedera:mainnet';

if (!SELLER || !FEE_PAYER || !FEE_PAYER_KEY) {
  console.error(
    '❌ Set SELLER_ACCOUNT_ID, FACILITATOR_ACCOUNT_ID (or same as seller), FACILITATOR_PRIVATE_KEY',
  );
  process.exit(1);
}
if (NETWORK !== 'hedera:testnet') {
  console.error('❌ This demo is testnet-only. Set HEDERA_NETWORK=hedera:testnet');
  process.exit(1);
}

const feePayerKey = PrivateKey.fromStringECDSA(FEE_PAYER_KEY);

const buildClient = (network: string) => {
  const c = network === 'hedera:mainnet' ? Client.forMainnet() : Client.forTestnet();
  return c.setOperator(AccountId.fromString(FEE_PAYER!), feePayerKey);
};

const facilitatorSigner: FacilitatorHederaSigner = {
  getAddresses: () => [FEE_PAYER!],
  signAndSubmitTransaction: createHederaSignAndSubmitTransaction(buildClient, feePayerKey),
  verifyPayerSignature: createHederaVerifyPayerSignature(),
  preflightTransfer: createHederaPreflightTransfer(),
};

// In-process facilitator — no external FACILITATOR_URL needed (testnet).
const facilitator = new x402Facilitator().register(
  [NETWORK],
  new ExactHederaFacilitatorScheme(facilitatorSigner, { aliasPolicy: 'reject' }),
);

const resourceServer = new x402ResourceServer({
  verify: facilitator.verify.bind(facilitator),
  settle: facilitator.settle.bind(facilitator),
  getSupported: async () => {
    const supported = facilitator.getSupported();
    return {
      ...supported,
      kinds: supported.kinds.map((k) => ({
        ...k,
        network: k.network as `${string}:${string}`,
      })),
    };
  },
}).register(
  NETWORK,
  new ExactHederaServerScheme(),
);

// Record every settled payment so the fulfill handler can attach the tx id
// to the delivery receipt (and so buyers can verify on HashScan).
resourceServer.onAfterSettle(async (ctx) => {
  const amount = ctx.requirements.amount;
  const payTo = ctx.requirements.payTo;
  const payer = ctx.result.payer ?? 'unknown';
  const tx = ctx.result.transaction;
  console.log(`💰 Settled: ${amount} tinybars ${payer} → ${payTo} tx=${tx}`);
  recordSettlement({
    payer,
    amountTinybars: String(amount),
    payTo,
    transaction: tx,
    at: new Date().toISOString(),
  });
});

const app = express();
app.use(express.json());
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(__dirname, '..', 'public')));

// ---- Paid route: dynamic price = the negotiated order price -----------------
app.use(
  paymentMiddleware(
    {
      'POST /v1/fulfill': {
        accepts: [
          {
            scheme: 'exact',
            network: NETWORK,
            payTo: SELLER,
            // DynamicPrice: look up the order from the request body.
            price: async (ctx) => {
              const body = ctx.adapter.getBody?.() as { orderId?: string } | undefined;
              const order = body?.orderId ? getOrder(body.orderId) : undefined;
              if (!order) throw new Error(`Unknown or expired order: ${body?.orderId}`);
              if (order.status !== 'awaiting_payment') {
                throw new Error(`Order ${order.id} is ${order.status}, cannot be paid`);
              }
              return {
                asset: '0.0.0',
                amount: String(order.priceTinybars),
                // 'upfront' settles the payment BEFORE the handler runs, so the
                // afterSettle hook has recorded the tx id by the time the
                // handler builds the delivery receipt. The default
                // 'authorization' flow settles AFTER the handler, which left
                // paymentTxId as "unknown (settlement hook missed it)".
                extra: { feePayer: FEE_PAYER, paymentFlow: 'upfront' },
              };
            },
            maxTimeoutSeconds: 180,
            extra: { feePayer: FEE_PAYER, paymentFlow: 'upfront' },
          },
        ],
        description:
          'Fulfill a negotiated Bazaar order — pay the agreed HBAR price via x402, receive the service + HCS delivery receipt.',
      },
    },
    resourceServer,
  ),
);

// ---- Free routes ------------------------------------------------------------
app.get('/health', (_req, res) =>
  res.json({ ok: true, network: NETWORK, selfFacilitating: true, seller: SELLER }),
);

app.get('/v1/catalog', (_req, res) => {
  res.json({
    network: NETWORK,
    seller: SELLER,
    services: SERVICES.map((s) => ({
      ...s,
      listPriceHbar: tinybarsToHbar(s.listPriceTinybars),
      floorPriceHbar: tinybarsToHbar(s.floorTinybars),
    })),
  });
});

app.post('/v1/negotiate', (req, res) => {
  const { serviceId, offerTinybars, round = 1, lastCounterTinybars, params = {} } = req.body ?? {};
  const service = typeof serviceId === 'string' ? getService(serviceId) : undefined;
  if (!service) {
    res.status(400).json({ error: `Unknown service: ${serviceId}` });
    return;
  }
  // Validate required service params up front.
  for (const p of service.params ?? []) {
    if (typeof params[p.name] !== 'string' || !params[p.name]) {
      res.status(400).json({ error: `Missing required param: ${p.name} (${p.description})` });
      return;
    }
  }
  const outcome = negotiate({
    service,
    offerTinybars: Number(offerTinybars),
    round: Number(round),
    lastCounterTinybars:
      lastCounterTinybars === undefined ? undefined : Number(lastCounterTinybars),
  });
  console.log(
    `🤝 Negotiate ${serviceId} round ${round}: offer ${offerTinybars} → ${outcome.status}`,
  );
  if (outcome.status === 'accepted') {
    const order = createOrder(serviceId, outcome.agreedPriceTinybars, params);
    res.json({
      ...outcome,
      serviceId,
      orderId: order.id,
      expiresAt: order.expiresAt,
      payUrl: '/v1/fulfill',
      note: `Pay ${outcome.agreedPriceTinybars} tinybars (${tinybarsToHbar(outcome.agreedPriceTinybars)} HBAR) via x402 to fulfill order ${order.id}.`,
    });
    return;
  }
  res.json({ ...outcome, serviceId });
});

app.get('/v1/orders/:orderId', (req, res) => {
  const order = getOrder(req.params.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json(order);
});

app.get('/v1/sales', (_req, res) => {
  res.json({
    sales: listOrders()
      .filter((o) => o.status === 'delivered')
      .slice(0, 20),
  });
});

// ---- Paid fulfillment -------------------------------------------------------
let hcsTopicId = process.env.HCS_TOPIC_ID || '';

app.post('/v1/fulfill', async (req, res) => {
  // Note: paymentMiddleware already verified + settled the payment before
  // this handler runs (402 → pay → 200).
  const { orderId } = req.body ?? {};
  const order = typeof orderId === 'string' ? getOrder(orderId) : undefined;
  if (!order) {
    res.status(404).json({ error: `Unknown order: ${orderId}` });
    return;
  }
  if (order.status === 'delivered') {
    res.json({ ok: true, order, note: 'Order already delivered.' });
    return;
  }
  if (order.status !== 'awaiting_payment') {
    res.status(409).json({ error: `Order is ${order.status}, cannot fulfill` });
    return;
  }
  order.status = 'paid';

  // Payment tx id recorded by the afterSettle hook.
  const settlement = findSettlement(order.priceTinybars, SELLER);
  const paymentTxId = settlement?.transaction ?? 'unknown (settlement hook missed it)';
  order.paymentTxId = settlement?.transaction;
  console.log(`✅ Paid order ${order.id} (${order.priceTinybars} tinybars), tx=${paymentTxId}`);

  try {
    // 1. Do the real work.
    const analysis = await fulfill(order.serviceId, order.params);
    const analysisSha256 = hashAnalysis(analysis);
    console.log(`📊 Delivered ${order.serviceId}: ${analysis.verdict}`);

    // 2. Anchor the delivery receipt on HCS.
    const client = hcsClient(SELLER, feePayerKey);
    if (!hcsTopicId) hcsTopicId = await ensureTopic(client);
    const hcs = await submitReceipt(client, hcsTopicId, {
      orderId: order.id,
      serviceId: order.serviceId,
      priceTinybars: order.priceTinybars,
      paymentTxId,
      analysisSha256,
      deliveredAt: new Date().toISOString(),
    });
    order.delivery = {
      hcsTopicId,
      hcsSequence: hcs.sequence,
      hcsTxId: hcs.txId,
      analysisSha256,
    };
    order.status = 'delivered';
    client.close();

    const hashscan = 'https://hashscan.io/testnet';
    res.json({
      ok: true,
      order: {
        id: order.id,
        serviceId: order.serviceId,
        priceTinybars: order.priceTinybars,
        priceHbar: tinybarsToHbar(order.priceTinybars),
        status: order.status,
      },
      analysis,
      receipt: {
        paymentTxId,
        paymentTxUrl: paymentTxId.startsWith('0.0.')
          ? `${hashscan}/transaction/${paymentTxId}`
          : null,
        hcsTopicId,
        hcsSequence: hcs.sequence,
        hcsTxId: hcs.txId,
        hcsMessageUrl: `${hashscan}/topic/${hcsTopicId}`,
        analysisSha256,
      },
    });
  } catch (e) {
    console.error('❌ Fulfillment failed:', e);
    res.status(502).json({
      ok: false,
      order: { id: order.id, status: order.status },
      error: `Fulfillment failed after payment: ${e instanceof Error ? e.message : String(e)}`,
      note: 'Payment is settled on-chain; retry fulfillment with the same orderId (no double charge — order is already paid).',
    });
  }
});

app.listen(PORT, async () => {
  console.log(`🛍️  Hedera Agent Bazaar — Seller (self-facilitating) → http://localhost:${PORT}`);
  console.log(`   Catalog: GET  /v1/catalog`);
  console.log(`   Haggle:  POST /v1/negotiate`);
  console.log(`   Pay:     POST /v1/fulfill  (x402, HBAR, dynamic negotiated price)`);
  console.log(`   payTo=${SELLER}  feePayer=${FEE_PAYER}  network=${NETWORK}`);
  console.log(`   HCS topic: ${hcsTopicId || '(will be created on first delivery)'}`);
  // Complete the seller account if it is still hollow (faucet-funded).
  try {
    await ensureAccountActive(SELLER, feePayerKey, 'Seller');
  } catch (e) {
    console.error(
      '⚠️ Could not verify/complete the seller account (continuing anyway):',
      e instanceof Error ? e.message : e,
    );
  }
});
