/**
 * Hedera Agent Bazaar — Buyer flow (shared by pay-once + agent).
 *
 *   1. Discover  — GET /v1/catalog
 *   2. Negotiate — open at 50% of list, accept counters up to list price
 *   3. Pay       — POST /v1/fulfill via x402 (402 → pay → 200), spend-capped
 *   4. Verify    — payment tx + HCS receipt checked against the mirror node
 */
import { PrivateKey } from '@hiero-ledger/sdk';
import { x402Client } from '@x402/core/client';
import { createClientHederaSigner, ExactHederaScheme } from '@x402/hedera';
import { wrapFetchWithPayment } from '@x402/fetch';

const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';
const HASHSCAN = 'https://hashscan.io/testnet';

export interface FlowOptions {
  sellerUrl: string;
  buyerAccountId: string;
  buyerPrivateKey: PrivateKey;
  network: 'hedera:testnet' | 'hedera:mainnet';
  maxPaymentTinybars: bigint;
  /** Service to buy (default: the flagship price analysis). */
  serviceId?: string;
  /** Extra service params (e.g. { accountId: '0.0.2' }). */
  params?: Record<string, string>;
  log: (msg: string) => void;
}

export interface FlowProof {
  serviceId: string;
  orderId: string;
  listPriceTinybars: number;
  agreedPriceTinybars: number;
  negotiationRounds: number;
  paymentTxId: string;
  paymentTxUrl: string;
  paymentVerified: boolean;
  hcsTopicId: string;
  hcsSequence: string;
  hcsTxId: string;
  hcsMessageUrl: string;
  hcsVerified: boolean;
  analysisSha256: string;
  verdict: string;
}

interface CatalogService {
  id: string;
  name: string;
  listPriceTinybars: number;
  floorTinybars: number;
}

export function buildPaidFetch(opts: FlowOptions) {
  const signer = createClientHederaSigner(opts.buyerAccountId, opts.buyerPrivateKey, {
    network: opts.network,
  });
  const x402 = new x402Client()
    .register('hedera:*', new ExactHederaScheme(signer))
    // x402 v2.33 spend controls: HBAR (0.0.0) is NOT a "default asset" for
    // hedera:testnet, so opt it in explicitly (capped per payment).
    // Without this the client rejects every HBAR quote before policies run.
    .setSpendControls({
      allowedAssets: [
        {
          network: opts.network,
          asset: '0.0.0',
          maxAmountPerPayment: opts.maxPaymentTinybars.toString(),
        },
      ],
    })
    .registerPolicy((_ctx, accepts) =>
      accepts.filter((a) => {
        if (a.asset !== '0.0.0') return true;
        try {
          return BigInt(a.amount) <= opts.maxPaymentTinybars;
        } catch {
          return false;
        }
      }),
    );
  return wrapFetchWithPayment(fetch, x402);
}

async function fetchJson(
  url: string,
  init?: RequestInit,
): Promise<{ res: Response; body: unknown }> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => null)) as unknown;
  return { res, body };
}

/** Mirror-node tx id format: 0.0.x@seconds.nanos → 0.0.x-seconds-nanos.
 * NOTE: a naive `.replace('.', '-')` breaks the account id ("0.0.x" →
 * "0-0.x"), so split on '@' first and only convert the timestamp part. */
function mirrorTxId(txId: string): string {
  const at = txId.indexOf('@');
  if (at < 0) return txId;
  const account = txId.slice(0, at);
  const ts = txId.slice(at + 1).replace('.', '-');
  return `${account}-${ts}`;
}

async function verifyPaymentTx(
  txId: string,
  buyerAccountId: string,
  sellerAccountId: string,
  amountTinybars: number,
  log: (m: string) => void,
): Promise<boolean> {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const { res, body } = await fetchJson(
        `${MIRROR}/transactions/${mirrorTxId(txId)}`,
      );
      if (res.ok) {
        // GET /transactions/{id} wraps the tx in { transactions: [...] }.
        const tx = (body as { transactions?: { result: string; transfers: { account: string; amount: number }[] }[] }).transactions?.[0];
        if (!tx) {
          log(`   …mirror node returned no transaction yet (attempt ${attempt}/6)`);
        } else {
          // The buyer is debited exactly the agreed amount; the seller's
          // net credit is smaller because the seller is also the fee payer
          // (the tx fee is deducted from the seller's share).
          const buyerDebit = tx.transfers.find(
            (t) => t.account === buyerAccountId && t.amount === -amountTinybars,
          );
          const sellerCredit = tx.transfers.find(
            (t) => t.account === sellerAccountId && t.amount > 0,
          );
          if (tx.result === 'SUCCESS' && buyerDebit && sellerCredit) {
            log(`   ✅ Payment tx verified on mirror node: SUCCESS, ${amountTinybars} tinybars ${buyerAccountId} → ${sellerAccountId} (seller net ${sellerCredit.amount} after fees)`);
            return true;
          }
          log(`   ⚠️ Payment tx found but unexpected content (result=${tx.result})`);
          return false;
        }
      }
    } catch (e) {
      log(`   …mirror node not ready yet (attempt ${attempt}/6): ${e instanceof Error ? e.message : e}`);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

async function verifyHcsMessage(
  topicId: string,
  sequence: string,
  expectedSha: string,
  log: (m: string) => void,
): Promise<boolean> {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const { res, body } = await fetchJson(`${MIRROR}/topics/${topicId}/messages/${sequence}`);
      if (res.ok) {
        const msg = body as { message: string };
        const decoded = JSON.parse(Buffer.from(msg.message, 'base64').toString('utf8')) as {
          analysisSha256?: string;
        };
        if (decoded.analysisSha256 === expectedSha) {
          log(`   ✅ HCS receipt verified: topic ${topicId} seq ${sequence} carries the same analysis hash`);
          return true;
        }
        log(`   ⚠️ HCS message hash mismatch`);
        return false;
      }
    } catch (e) {
      log(`   …HCS message not indexed yet (attempt ${attempt}/6)`);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

export async function runBazaarFlow(opts: FlowOptions): Promise<FlowProof> {
  const { log } = opts;
  const paidFetch = buildPaidFetch(opts);
  const serviceId = opts.serviceId ?? 'hbar-price-analysis';

  // 1. Discover
  log(`\n🔍 STEP 1 — DISCOVER  (${opts.sellerUrl}/v1/catalog)`);
  const { res: catRes, body: catalog } = await fetchJson(`${opts.sellerUrl}/v1/catalog`);
  if (!catRes.ok) throw new Error(`Catalog fetch failed: HTTP ${catRes.status}`);
  const services = (catalog as { services: CatalogService[]; seller: string }).services;
  const sellerAccountId = (catalog as { seller: string }).seller;
  const service = services.find((s) => s.id === serviceId);
  if (!service) throw new Error(`Service not in catalog: ${serviceId}`);
  log(`   Found ${services.length} listings. Target: "${service.name}"`);
  log(`   List ${service.listPriceTinybars} tinybars · floor ${service.floorTinybars} · seller ${sellerAccountId}`);

  // 2. Negotiate — open at 50% of list, accept counters up to list price.
  log(`\n🤝 STEP 2 — NEGOTIATE (max 3 rounds)`);
  let offer = Math.floor(service.listPriceTinybars / 2);
  let round = 1;
  let lastCounter: number | undefined;
  let orderId = '';
  let agreed = 0;
  let roundsUsed = 0;
  for (;;) {
    const { res, body } = await fetchJson(`${opts.sellerUrl}/v1/negotiate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        serviceId,
        offerTinybars: offer,
        round,
        lastCounterTinybars: lastCounter,
        params: opts.params ?? {},
      }),
    });
    const out = body as {
      status: string;
      message: string;
      counterPriceTinybars?: number;
      agreedPriceTinybars?: number;
      orderId?: string;
      roundsLeft?: number;
    };
    if (!res.ok) throw new Error(`Negotiate failed: HTTP ${res.status} ${JSON.stringify(body)}`);
    log(`   Round ${round}: offered ${offer} → ${out.status} — ${out.message}`);
    roundsUsed = round;
    if (out.status === 'accepted') {
      agreed = out.agreedPriceTinybars!;
      orderId = out.orderId!;
      break;
    }
    if (out.status === 'rejected') throw new Error(`Negotiation rejected: ${out.message}`);
    // Counter: meet it if it is within budget (list price), else walk away.
    lastCounter = out.counterPriceTinybars!;
    if (lastCounter > service.listPriceTinybars) {
      throw new Error(`Counter ${lastCounter} exceeds list price — walking away.`);
    }
    offer = lastCounter;
    round += 1;
  }
  log(`   ✅ Deal: ${agreed} tinybars (${(agreed / 100_000_000).toFixed(4)} HBAR), order ${orderId}`);

  // 3. Pay — x402 handles 402 → sign transfer → retry automatically.
  log(`\n💳 STEP 3 — PAY via x402 (max ${opts.maxPaymentTinybars} tinybars)`);
  const payRes = await paidFetch(`${opts.sellerUrl}/v1/fulfill`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orderId }),
  });
  // The x402 middleware sets a PAYMENT-RESPONSE header (base64 JSON) with
  // the settled transaction id. Prefer the seller receipt's paymentTxId,
  // but fall back to this header — the seller's afterSettle hook can lag
  // the handler, leaving the receipt's paymentTxId as "unknown".
  let headerTxId = '';
  const paymentResponseHeader =
    payRes.headers.get('PAYMENT-RESPONSE') ?? payRes.headers.get('X-PAYMENT-RESPONSE');
  if (paymentResponseHeader) {
    try {
      const decoded = JSON.parse(
        Buffer.from(paymentResponseHeader, 'base64').toString('utf8'),
      ) as { transaction?: string; success?: boolean };
      if (decoded.success && typeof decoded.transaction === 'string') {
        headerTxId = decoded.transaction;
      }
    } catch {
      // Ignore undecodable header; fall back to the receipt below.
    }
  }
  const payBody = (await payRes.json().catch(() => null)) as {
    ok?: boolean;
    analysis?: { verdict: string };
    receipt?: {
      paymentTxId: string;
      hcsTopicId: string;
      hcsSequence: string;
      hcsTxId: string;
      analysisSha256: string;
    };
    error?: string;
  } | null;
  if (!payRes.ok || !payBody?.ok) {
    throw new Error(`Fulfill failed: HTTP ${payRes.status} ${JSON.stringify(payBody)}`);
  }
  const receipt = payBody.receipt!;
  if (!receipt.paymentTxId.startsWith('0.0.') && headerTxId.startsWith('0.0.')) {
    log(`   ℹ️ Receipt paymentTxId was "${receipt.paymentTxId}" — using PAYMENT-RESPONSE header tx ${headerTxId}`);
    receipt.paymentTxId = headerTxId;
  }
  log(`   ✅ Paid + delivered: ${payBody.analysis!.verdict}`);
  log(`   Payment tx: ${receipt.paymentTxId}`);
  log(`   HCS receipt: topic ${receipt.hcsTopicId} seq ${receipt.hcsSequence}`);

  // 4. Verify independently against the mirror node.
  log(`\n🔎 STEP 4 — VERIFY on the Hedera mirror node`);
  const paymentVerified = await verifyPaymentTx(
    receipt.paymentTxId,
    opts.buyerAccountId,
    sellerAccountId,
    agreed,
    log,
  );
  const hcsVerified = await verifyHcsMessage(
    receipt.hcsTopicId,
    receipt.hcsSequence,
    receipt.analysisSha256,
    log,
  );

  const proof: FlowProof = {
    serviceId,
    orderId,
    listPriceTinybars: service.listPriceTinybars,
    agreedPriceTinybars: agreed,
    negotiationRounds: roundsUsed,
    paymentTxId: receipt.paymentTxId,
    paymentTxUrl: `${HASHSCAN}/transaction/${mirrorTxId(receipt.paymentTxId)}`,
    paymentVerified,
    hcsTopicId: receipt.hcsTopicId,
    hcsSequence: receipt.hcsSequence,
    hcsTxId: receipt.hcsTxId,
    hcsMessageUrl: `${HASHSCAN}/topic/${receipt.hcsTopicId}`,
    hcsVerified,
    analysisSha256: receipt.analysisSha256,
    verdict: payBody.analysis!.verdict,
  };
  log(`\n🏁 FLOW COMPLETE — payment verified: ${paymentVerified}, HCS verified: ${hcsVerified}`);
  return proof;
}
