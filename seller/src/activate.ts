/**
 * Hedera Agent Bazaar — account activation (seller side).
 * Faucet-funded accounts start HOLLOW (alias = EVM address, no key).
 * Submit one transaction as fee payer, signed by the ECDSA key tied to
 * the EVM address, to complete the account (a 1-tinybar self-transfer).
 */
import { AccountId, Client, PrivateKey, TransferTransaction } from '@hiero-ledger/sdk';

const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';

export async function ensureAccountActive(
  accountId: string,
  privateKey: PrivateKey,
  label: string,
): Promise<void> {
  const res = await fetch(`${MIRROR}/accounts/${accountId}`);
  if (!res.ok) throw new Error(`Mirror node lookup for ${accountId} → HTTP ${res.status}`);
  const info = (await res.json()) as { key: unknown; balance: { balance: number } };
  console.log(
    `🔎 ${label} ${accountId}: balance ${(info.balance.balance / 100_000_000).toFixed(4)} HBAR, key ${info.key ? 'set' : 'MISSING (hollow)'}`,
  );
  if (info.key) return;

  console.log(`🔑 ${label} is hollow — completing it with a 1-tinybar self-transfer…`);
  const client = Client.forTestnet().setOperator(AccountId.fromString(accountId), privateKey);
  const tx = await new TransferTransaction()
    .addHbarTransfer(AccountId.fromString(accountId), -1)
    .addHbarTransfer(AccountId.fromString(accountId), 1)
    .execute(client);
  const receipt = await tx.getReceipt(client);
  console.log(`✅ ${label} account completed (status ${receipt.status}, tx ${tx.transactionId})`);
  client.close();
}
