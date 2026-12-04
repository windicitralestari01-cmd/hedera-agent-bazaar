/**
 * Hedera Agent Bazaar — fulfillment.
 * Every service is fulfilled with LIVE data (CoinGecko + Hedera mirror node).
 * No mocks: if an upstream is unreachable the fulfillment fails loudly.
 */

import { createHash } from 'node:crypto';

const COINGECKO = 'https://api.coingecko.com/api/v3';
const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Upstream ${url} → HTTP ${res.status}`);
  return res.json() as Promise<unknown>;
}

export interface AnalysisResult {
  serviceId: string;
  generatedAt: string;
  data: Record<string, unknown>;
  /** Human-readable verdict line. */
  verdict: string;
}

function sha256(obj: unknown): string {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

export function hashAnalysis(result: AnalysisResult): string {
  return sha256(result);
}

async function hbarPriceAnalysis(): Promise<AnalysisResult> {
  const price = (await fetchJson(
    `${COINGECKO}/simple/price?ids=hedera-hashgraph&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_market_cap=true`,
  )) as {
    'hedera-hashgraph': {
      usd: number;
      usd_24h_change: number;
      usd_24h_vol: number;
      usd_market_cap: number;
    };
  };
  const chart = (await fetchJson(
    `${COINGECKO}/coins/hedera-hashgraph/market_chart?vs_currency=usd&days=7`,
  )) as { prices: [number, number][] };

  const h = price['hedera-hashgraph'];
  const closes = chart.prices.map((p) => p[1]);
  const weekAgo = closes[0];
  const weekHigh = Math.max(...closes);
  const weekLow = Math.min(...closes);
  const change7d = ((h.usd - weekAgo) / weekAgo) * 100;
  const mean = closes.reduce((a, b) => a + b, 0) / closes.length;
  const variance = closes.reduce((a, b) => a + (b - mean) ** 2, 0) / closes.length;
  const volatilityPct = (Math.sqrt(variance) / mean) * 100;
  const trend = change7d > 2 ? 'bullish' : change7d < -2 ? 'bearish' : 'neutral';

  const data = {
    symbol: 'HBAR',
    priceUsd: h.usd,
    change24hPct: +h.usd_24h_change.toFixed(2),
    change7dPct: +change7d.toFixed(2),
    volume24hUsd: Math.round(h.usd_24h_vol),
    marketCapUsd: Math.round(h.usd_market_cap),
    weekHighUsd: +weekHigh.toFixed(6),
    weekLowUsd: +weekLow.toFixed(6),
    volatility7dPct: +volatilityPct.toFixed(2),
    trend,
    supportUsd: +weekLow.toFixed(6),
    resistanceUsd: +weekHigh.toFixed(6),
    sources: ['coingecko:simple/price', 'coingecko:market_chart/7d'],
  };
  return {
    serviceId: 'hbar-price-analysis',
    generatedAt: new Date().toISOString(),
    data,
    verdict: `HBAR $${h.usd} (${h.usd_24h_change >= 0 ? '+' : ''}${h.usd_24h_change.toFixed(2)}% 24h, ${change7d >= 0 ? '+' : ''}${change7d.toFixed(2)}% 7d) — trend ${trend}, 7d range $${weekLow.toFixed(4)}–$${weekHigh.toFixed(4)}.`,
  };
}

async function walletHealthCheck(accountId: string): Promise<AnalysisResult> {
  if (!/^0\.0\.\d+$/.test(accountId)) {
    throw new Error(`Invalid Hedera account id: ${accountId}`);
  }
  const account = (await fetchJson(`${MIRROR}/accounts/${accountId}`)) as {
    balance: { balance: number };
    token?: { balance: number }[];
    ethereum_nonce?: number;
    deleted?: boolean;
  };
  const txns = (await fetchJson(
    `${MIRROR}/transactions?account.id=${accountId}&limit=5&order=desc`,
  )) as { transactions: { transaction_id: string; name: string; result: string }[] };

  const hbarBalance = account.balance.balance / 100_000_000;
  const tokenCount = (account.token ?? []).length;
  const recentCount = txns.transactions.length;
  const score = Math.min(
    100,
    Math.round(
      (hbarBalance > 0 ? 40 : 0) +
        Math.min(30, tokenCount * 10) +
        Math.min(30, recentCount * 6),
    ),
  );
  const data = {
    accountId,
    hbarBalance,
    tokenCount,
    recentTransactions: txns.transactions.map((t) => ({
      id: t.transaction_id,
      type: t.name,
      result: t.result,
    })),
    healthScore: score,
    deleted: account.deleted ?? false,
    sources: ['mirror-node:testnet'],
  };
  return {
    serviceId: 'wallet-health-check',
    generatedAt: new Date().toISOString(),
    data,
    verdict: `Account ${accountId}: ${hbarBalance} HBAR, ${tokenCount} token balance(s), ${recentCount} recent transaction(s) — health score ${score}/100.`,
  };
}

async function tokenSpotlight(tokenId: string): Promise<AnalysisResult> {
  if (!/^0\.0\.\d+$/.test(tokenId)) {
    throw new Error(`Invalid HTS token id: ${tokenId}`);
  }
  const token = (await fetchJson(`${MIRROR}/tokens/${tokenId}`)) as {
    name: string;
    symbol: string;
    decimals: string;
    total_supply: string;
    max_supply: string;
    treasury_account_id: string;
    admin_key?: { key: string } | null;
    supply_key?: { key: string } | null;
    type: string;
  };
  const data = {
    tokenId,
    name: token.name,
    symbol: token.symbol,
    type: token.type,
    decimals: Number(token.decimals),
    totalSupply: token.total_supply,
    maxSupply: token.max_supply,
    treasuryAccountId: token.treasury_account_id,
    hasAdminKey: Boolean(token.admin_key),
    hasSupplyKey: Boolean(token.supply_key),
    sources: ['mirror-node:testnet'],
  };
  return {
    serviceId: 'token-spotlight',
    generatedAt: new Date().toISOString(),
    data,
    verdict: `Token ${token.name} (${token.symbol}): supply ${token.total_supply} / max ${token.max_supply}, ${token.decimals} decimals, treasury ${token.treasury_account_id}.`,
  };
}

/** Run the fulfillment for an order's service. */
export async function fulfill(
  serviceId: string,
  params: Record<string, string>,
): Promise<AnalysisResult> {
  switch (serviceId) {
    case 'hbar-price-analysis':
      return hbarPriceAnalysis();
    case 'wallet-health-check':
      return walletHealthCheck(params.accountId ?? '0.0.2');
    case 'token-spotlight':
      return tokenSpotlight(params.tokenId ?? '0.0.1000000');
    default:
      throw new Error(`Unknown service: ${serviceId}`);
  }
}
