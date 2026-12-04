/**
 * Hedera Agent Bazaar — Buyer Agent.
 *
 * Default mode (no LLM needed): a scripted autonomous agent loop —
 * check balance → discover → negotiate → pay (x402, spend-capped) →
 * verify delivery on the mirror node → write proof.json.
 *
 * LLM mode: set OPENAI_API_KEY and run `npm run agent -- --llm`.
 * The agent then drives the same flow with Hedera Agent Kit (LangChain)
 * tools + a paid-report tool, deciding itself what to buy.
 *
 *   npm run agent [-- --llm] [--service <id>] [--param k=v ...]
 *
 * Env (buyer/.env): BUYER_ACCOUNT_ID, BUYER_PRIVATE_KEY (ECDSA),
 * SELLER_URL, HEDERA_NETWORK, MAX_PAYMENT_TINYBARS, OPENAI_API_KEY.
 */
import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import type { ClientTool } from '@langchain/core/tools';
import { AccountId, Client, PrivateKey } from '@hiero-ledger/sdk';
import { buildPaidFetch, runBazaarFlow, type FlowProof } from './flow.js';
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

const args = process.argv.slice(2);
const useLlm = args.includes('--llm');
const serviceIdx = args.indexOf('--service');
const serviceId = serviceIdx >= 0 ? args[serviceIdx + 1] : undefined;
const params: Record<string, string> = {};
for (const a of args) {
  if (a.startsWith('--param=')) {
    const kv = a.slice('--param='.length);
    const eq = kv.indexOf('=');
    if (eq > 0) params[kv.slice(0, eq)] = kv.slice(eq + 1);
  }
}

// Balance via the mirror node REST API — AccountBalanceQuery was removed
// in @hiero-ledger/sdk 2.90 (deprecated; use the mirror node instead).
const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';

async function checkBalance(): Promise<number> {
  const res = await fetch(`${MIRROR}/accounts/${ACCOUNT_ID}`);
  if (!res.ok) throw new Error(`Mirror node balance lookup → HTTP ${res.status}`);
  const info = (await res.json()) as { balance: { balance: number } };
  return info.balance.balance;
}

async function scriptedAgent(key: PrivateKey): Promise<void> {
  console.log('🤖 Buyer Agent (scripted mode) — goal: buy the best-priced market intel');
  const balanceTinybars = await checkBalance();
  console.log(
    `💰 Balance: ${balanceTinybars} tinybars (${(balanceTinybars / 100_000_000).toFixed(4)} HBAR)`,
  );
  if (BigInt(balanceTinybars) < 1_000_000n) {
    throw new Error('Balance too low to trade — fund the buyer account via the Hedera faucet.');
  }

  const proof = await runBazaarFlow({
    sellerUrl: SELLER_URL,
    buyerAccountId: ACCOUNT_ID,
    buyerPrivateKey: key,
    network: NETWORK,
    maxPaymentTinybars: MAX_PAYMENT_TINYBARS,
    serviceId,
    params,
    log: (m) => console.log(m),
  });

  writeFileSync('proof.json', JSON.stringify({ ...proof, buyer: ACCOUNT_ID }, null, 2));
  console.log('\n📄 Proof written to buyer/proof.json');
  if (!proof.paymentVerified || !proof.hcsVerified) {
    console.error('⚠️ Flow completed but on-chain verification did not fully pass.');
    process.exit(2);
  }
  console.log('\n🎉 Agent done: service bought, paid in HBAR, delivery verified on-chain.');
}

async function llmAgent(key: PrivateKey): Promise<void> {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('LLM mode needs OPENAI_API_KEY in buyer/.env (or run without --llm).');
  }
  // Lazy imports so the scripted path never pays the LangChain import cost.
  const { AgentMode } = await import('@hashgraph/hedera-agent-kit');
  const { allCorePlugins } = await import('@hashgraph/hedera-agent-kit/plugins');
  const { HederaLangchainToolkit } = await import('@hashgraph/hedera-agent-kit-langchain');
  const { ChatOpenAI } = await import('@langchain/openai');
  const { createAgent, tool } = await import('langchain');
  const { z } = await import('zod');

  const hederaClient = Client.forTestnet().setOperator(AccountId.fromString(ACCOUNT_ID), key);
  const paidFetch = buildPaidFetch({
    sellerUrl: SELLER_URL,
    buyerAccountId: ACCOUNT_ID,
    buyerPrivateKey: key,
    network: NETWORK,
    maxPaymentTinybars: MAX_PAYMENT_TINYBARS,
    log: () => {},
  });

  const toolkit = new HederaLangchainToolkit({
    client: hederaClient,
    configuration: {
      plugins: allCorePlugins,
      context: { mode: AgentMode.AUTONOMOUS },
    },
  });

  const buyReport = tool(
    async ({ serviceId: sid, offerTinybars }: { serviceId: string; offerTinybars: number }) => {
      const proof: FlowProof = await runBazaarFlow({
        sellerUrl: SELLER_URL,
        buyerAccountId: ACCOUNT_ID,
        buyerPrivateKey: key,
        network: NETWORK,
        maxPaymentTinybars: MAX_PAYMENT_TINYBARS,
        serviceId: sid,
        params,
        log: (m) => console.log(`   [tool] ${m}`),
      });
      return JSON.stringify(proof);
    },
    {
      name: 'buy_bazaar_service',
      description:
        'Buy a service from the Hedera Agent Bazaar: discover the catalog, negotiate the price (opens at 50% of list), pay in HBAR via x402 (spend is capped), and verify the delivery on the mirror node. Returns the proof object.',
      schema: z.object({
        serviceId: z.string().describe('Service id from the catalog, e.g. hbar-price-analysis'),
        offerTinybars: z
          .number()
          .describe('Opening offer in tinybars (1 HBAR = 100000000 tinybars)'),
      }),
    },
  );

  // Hoist + annotate: the inline spread confuses createAgent's generic inference.
  const tools: ClientTool[] = [...toolkit.getTools(), buyReport];

  const agent = createAgent({
    model: new ChatOpenAI({ model: process.env.OPENAI_MODEL || 'gpt-4o-mini' }),
    tools,
    systemPrompt:
      'You are a buyer agent on Hedera testnet. You have HBAR and a spend cap (MAX_PAYMENT_TINYBARS). ' +
      'Check your HBAR balance with the Hedera tools first. Then buy ONE useful service from the Bazaar ' +
      'with buy_bazaar_service (open low, let the tool negotiate). Report the payment tx id and the HCS receipt. ' +
      'Never pay more than the list price of a service.',
  });

  const prompt =
    'Check my HBAR balance, then buy the HBAR price analysis from the Bazaar. ' +
    'Report the agreed price, payment transaction and HCS delivery receipt.';
  console.log('🤖 Buyer Agent (LLM mode) — prompt:', prompt);
  const result = await agent.invoke({ messages: [{ role: 'user', content: prompt }] });
  const last = result.messages.at(-1);
  console.log('\n--- Agent ---\n');
  console.log(
    typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content, null, 2),
  );
}

async function main() {
  const key = PrivateKey.fromStringECDSA(PRIVATE_KEY);
  await ensureAccountActive(ACCOUNT_ID, key, 'Buyer');
  console.log(`🛒 Buyer ${ACCOUNT_ID} → ${SELLER_URL} (max ${MAX_PAYMENT_TINYBARS} tinybars)`);
  if (useLlm) await llmAgent(key);
  else await scriptedAgent(key);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
