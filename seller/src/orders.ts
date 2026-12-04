/**
 * Hedera Agent Bazaar — in-memory order store.
 * Orders are created by negotiation and paid via x402, then fulfilled.
 */
import { randomUUID } from 'node:crypto';

export type OrderStatus = 'awaiting_payment' | 'paid' | 'delivered' | 'expired';

export interface Order {
  id: string;
  serviceId: string;
  priceTinybars: number;
  status: OrderStatus;
  /** Buyer-supplied service params (e.g. accountId for wallet-health-check). */
  params: Record<string, string>;
  createdAt: string;
  /** ISO timestamp after which the order can no longer be paid. */
  expiresAt: string;
  /** Hedera payment tx id, recorded by the afterSettle hook. */
  paymentTxId?: string;
  /** HCS delivery receipt, filled in after fulfillment. */
  delivery?: {
    hcsTopicId: string;
    hcsSequence: string;
    hcsTxId: string;
    analysisSha256: string;
  };
}

const ORDER_TTL_MS = 10 * 60 * 1000; // 10 minutes to pay

const orders = new Map<string, Order>();

export function createOrder(
  serviceId: string,
  priceTinybars: number,
  params: Record<string, string> = {},
): Order {
  const now = new Date();
  const order: Order = {
    id: randomUUID(),
    serviceId,
    priceTinybars,
    status: 'awaiting_payment',
    params,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ORDER_TTL_MS).toISOString(),
  };
  orders.set(order.id, order);
  return order;
}

export function getOrder(id: string): Order | undefined {
  const order = orders.get(id);
  if (!order) return undefined;
  if (order.status === 'awaiting_payment' && new Date(order.expiresAt).getTime() < Date.now()) {
    order.status = 'expired';
  }
  return order;
}

export function listOrders(): Order[] {
  return [...orders.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Settlements recorded by the x402 afterSettle hook (most recent first). */
export interface SettlementRecord {
  payer: string;
  amountTinybars: string;
  payTo: string;
  transaction: string;
  at: string;
}

const settlements: SettlementRecord[] = [];

export function recordSettlement(rec: SettlementRecord): void {
  settlements.unshift(rec);
  if (settlements.length > 100) settlements.pop();
}

/** Find the most recent settlement matching amount + payTo (within the last 5 min). */
export function findSettlement(amountTinybars: number, payTo: string): SettlementRecord | undefined {
  const cutoff = Date.now() - 5 * 60 * 1000;
  return settlements.find(
    (s) =>
      s.amountTinybars === String(amountTinybars) &&
      s.payTo === payTo &&
      new Date(s.at).getTime() >= cutoff,
  );
}
