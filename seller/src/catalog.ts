/**
 * Hedera Agent Bazaar — service catalog.
 *
 * Every listing is a REAL service fulfilled with live data (CoinGecko +
 * Hedera mirror node). Prices are in tinybars: 1 HBAR = 100_000_000 tinybars.
 */

export interface Service {
  id: string;
  name: string;
  description: string;
  /** Asking price, tinybars. */
  listPriceTinybars: number;
  /** Lowest price the seller will accept, tinybars. */
  floorTinybars: number;
  /** Extra input the buyer must supply at negotiate time (if any). */
  params?: { name: string; description: string; example: string }[];
  deliverable: string;
}

export const SERVICES: Service[] = [
  {
    id: 'hbar-price-analysis',
    name: 'HBAR Price Analysis',
    description:
      'Live HBAR market analysis: current price, 24h + 7d change, volatility, trend verdict and support/resistance — from CoinGecko and the Hedera mirror node.',
    listPriceTinybars: 10_000_000, // 0.10 HBAR
    floorTinybars: 5_000_000, // 0.05 HBAR
    deliverable: 'JSON market report + HCS delivery receipt',
  },
  {
    id: 'wallet-health-check',
    name: 'Wallet Health Check',
    description:
      'On-chain health report for any Hedera account: HBAR balance, token holdings, recent activity and a health score — straight from the mirror node.',
    listPriceTinybars: 8_000_000, // 0.08 HBAR
    floorTinybars: 4_000_000, // 0.04 HBAR
    params: [
      {
        name: 'accountId',
        description: 'Hedera account to inspect, e.g. 0.0.2',
        example: '0.0.2',
      },
    ],
    deliverable: 'JSON health report + HCS delivery receipt',
  },
  {
    id: 'token-spotlight',
    name: 'Token Spotlight',
    description:
      'Deep dive on any HTS token: name, symbol, supply, decimals, treasury and admin keys — from the mirror node.',
    listPriceTinybars: 15_000_000, // 0.15 HBAR
    floorTinybars: 8_000_000, // 0.08 HBAR
    params: [
      {
        name: 'tokenId',
        description: 'HTS token to inspect, e.g. 0.0.1000000',
        example: '0.0.1000000',
      },
    ],
    deliverable: 'JSON token report + HCS delivery receipt',
  },
];

export function getService(id: string): Service | undefined {
  return SERVICES.find((s) => s.id === id);
}

/** Tinybars → HBAR display string, e.g. 10000000 → "0.10". */
export function tinybarsToHbar(tinybars: number | bigint): string {
  const t = typeof tinybars === 'bigint' ? tinybars : BigInt(tinybars);
  const whole = t / 100_000_000n;
  const frac = (t % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}
