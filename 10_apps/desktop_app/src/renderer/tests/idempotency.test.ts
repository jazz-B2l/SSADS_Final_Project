import { describe, expect, it } from 'vitest';
import { createMockBankApi } from '../api/mock/mockApi';
import { generateIdempotencyKey } from '../utils/formatting';

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function loginAs(
  api: ReturnType<typeof createMockBankApi>['api'],
  email: string
): Promise<string> {
  const challenge = await api.login(email, 'LabBank!2026');
  const session = await api.verifyMfa(challenge.challengeToken, '123456');
  return session.sessionToken;
}

describe('Idempotency Keys & Transaction Handling', () => {
  it('generates unique valid UUID v4 idempotency keys', () => {
    const keys = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const key = generateIdempotencyKey();
      expect(key).toMatch(UUID_V4_REGEX);
      keys.add(key);
    }
    expect(keys.size).toBe(50);
  });

  it('deduplicates repeated POST /transactions calls sharing the same idempotency_key', async () => {
    const { api } = createMockBankApi();
    const tellerToken = await loginAs(api, 'teller@synthbank.local');

    const before = await api.getAccountTransactions(tellerToken, 'ACC-0001', {});
    const initialBalance = before.account.balance;
    const key = generateIdempotencyKey();

    const first = await api.createTransaction(tellerToken, {
      account_id: 'ACC-0001',
      tx_type: 'deposit',
      amount: 10000,
      idempotency_key: key,
    });
    expect(first.deduplicated).toBe(false);
    expect(first.account.balance).toBe(initialBalance + 10000);

    // Repeating with same idempotency key must not credit account twice
    const second = await api.createTransaction(tellerToken, {
      account_id: 'ACC-0001',
      tx_type: 'deposit',
      amount: 10000,
      idempotency_key: key,
    });
    expect(second.deduplicated).toBe(true);
    expect(second.transaction.transaction_id).toBe(first.transaction.transaction_id);

    const after = await api.getAccountTransactions(tellerToken, 'ACC-0001', {});
    expect(after.account.balance).toBe(initialBalance + 10000);
  });

  it('rejects withdrawals exceeding balance and transactions on frozen accounts', async () => {
    const { api } = createMockBankApi();
    const tellerToken = await loginAs(api, 'teller@synthbank.local');

    await expect(
      api.createTransaction(tellerToken, {
        account_id: 'ACC-0001',
        tx_type: 'withdrawal',
        amount: 999_999_999,
        idempotency_key: generateIdempotencyKey(),
      })
    ).rejects.toThrow(/insufficient funds/i);

    // ACC-0004 is seeded as frozen
    await expect(
      api.createTransaction(tellerToken, {
        account_id: 'ACC-0004',
        tx_type: 'deposit',
        amount: 5000,
        idempotency_key: generateIdempotencyKey(),
      })
    ).rejects.toThrow(/frozen/i);
  });

  it('detects simulated tampering on Level 1 hash chains and Level 2 anchors', async () => {
    const { api, labDemoControls } = createMockBankApi();
    const auditorToken = await loginAs(api, 'auditor@synthbank.local');

    const cleanStatus = await api.runChainCheck(auditorToken);
    expect(cleanStatus.problemCount).toBe(0);

    const tampered = labDemoControls.setSimulateTampering(true);
    expect(tampered.problemCount).toBeGreaterThan(0);
    expect(tampered.anchors.some((a) => a.verification === 'mismatch')).toBe(true);

    const alerts = await api.getAlerts(auditorToken, { status: 'open' });
    expect(alerts.some((a) => a.rule === 'Ledger verification failed')).toBe(true);

    const restored = labDemoControls.setSimulateTampering(false);
    expect(restored.problemCount).toBe(0);
  });
});
