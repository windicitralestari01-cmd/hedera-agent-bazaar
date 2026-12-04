/**
 * Hedera Agent Bazaar — HCS delivery receipts.
 *
 * Every paid delivery is anchored on the Hedera Consensus Service:
 * the seller submits a receipt (order id, service, price, buyer-side payment
 * tx, SHA-256 of the delivered analysis) to a topic. Anyone can verify the
 * receipt on the mirror node / HashScan — timestamped, ordered, immutable.
 */
import {
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from '@hiero-ledger/sdk';

export interface DeliveryReceipt {
  orderId: string;
  serviceId: string;
  priceTinybars: number;
  paymentTxId: string;
  analysisSha256: string;
  deliveredAt: string;
}

/** Create the receipts topic (once) or return the configured one. */
export async function ensureTopic(
  client: Client,
  configuredTopicId?: string,
): Promise<string> {
  if (configuredTopicId) return configuredTopicId;
  console.log('📝 Creating HCS receipts topic…');
  const tx = await new TopicCreateTransaction()
    .setTopicMemo('Hedera Agent Bazaar — delivery receipts')
    .execute(client);
  const receipt = await tx.getReceipt(client);
  const topicId = receipt.topicId!.toString();
  console.log(`✅ HCS topic created: ${topicId}`);
  console.log(`   → save it as HCS_TOPIC_ID=${topicId} to reuse it on restart`);
  return topicId;
}

/** Submit a delivery receipt; returns sequence number + submit tx id. */
export async function submitReceipt(
  client: Client,
  topicId: string,
  receipt: DeliveryReceipt,
): Promise<{ sequence: string; txId: string }> {
  const message = JSON.stringify({ type: 'bazaar-delivery-receipt', ...receipt });
  const tx = await new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(message)
    .execute(client);
  const rx = await tx.getReceipt(client);
  return { sequence: rx.topicSequenceNumber!.toString(), txId: tx.transactionId.toString() };
}

export function hcsClient(
  accountId: string,
  privateKey: PrivateKey,
): Client {
  return Client.forTestnet().setOperator(accountId, privateKey);
}
