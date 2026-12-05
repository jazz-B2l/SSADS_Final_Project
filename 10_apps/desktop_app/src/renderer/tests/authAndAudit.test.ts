import { describe, expect, it } from 'vitest';
import { createMockBankApi } from '../api/mock/mockApi';

describe('Authentication Lockout, PII Reveal & Audit Trail', () => {
  it('enforces generic errors and 5-failure lockout regardless of email existence', async () => {
    const { api } = createMockBankApi();

    for (let attempt = 1; attempt <= 4; attempt++) {
      await expect(api.login('nonexistent@synthbank.local', 'wrong')).rejects.toMatchObject({
        status: 401,
        code: 'AUTH_FAILED',
        attemptsRemaining: 5 - attempt,
      });
    }

    await expect(api.login('nonexistent@synthbank.local', 'wrong')).rejects.toMatchObject({
      status: 429,
      code: 'AUTH_LOCKED',
      attemptsRemaining: 0,
    });
  });

  it('requires Manager role and valid reason for PII reveal and records an audit log', async () => {
    const { api } = createMockBankApi();

    const tellerChallenge = await api.login('teller@synthbank.local', 'LabBank!2026');
    const tellerSession = await api.verifyMfa(tellerChallenge.challengeToken, '123456');

    await expect(
      api.revealCustomerPii(tellerSession.sessionToken, 'CUST-0001', {
        field: 'national_id',
        reason: 'Trying without manager role',
      })
    ).rejects.toMatchObject({ status: 403 });

    const mgrChallenge = await api.login('manager@synthbank.local', 'LabBank!2026');
    const mgrSession = await api.verifyMfa(mgrChallenge.challengeToken, '123456');

    const reveal = await api.revealCustomerPii(mgrSession.sessionToken, 'CUST-0001', {
      field: 'national_id',
      reason: 'Customer requested verification at branch desk',
    });

    expect(reveal.expiresInSeconds).toBe(15);
    expect(reveal.value).toMatch(/^SYNTH-ID-\d{4}-\d{4}$/);

    const logs = await api.getAuditLogs(mgrSession.sessionToken, {
      tableName: 'customer_pii',
      search: 'CUST-0001',
    });
    expect(logs.some((l) => l.log_id === reveal.auditLogId)).toBe(true);
  });

  it('redacts balances and transaction amounts for customer_service in mock API responses', async () => {
    const { api } = createMockBankApi();
    const csChallenge = await api.login('cs@synthbank.local', 'LabBank!2026');
    const csSession = await api.verifyMfa(csChallenge.challengeToken, '123456');

    const detail = await api.getCustomerDetail(csSession.sessionToken, 'CUST-0001');
    expect(detail.pii.national_id_masked).toMatch(/^\*{6}\d{4}$/);
    expect(detail.accounts.every((a) => a.balance === 0)).toBe(true);

    const ledger = await api.getAccountTransactions(csSession.sessionToken, 'ACC-0001', {});
    expect(ledger.account.balance).toBe(0);
    expect(ledger.transactions.every((t) => t.amount === 0 && t.balance_after === 0)).toBe(true);
  });

  it('logs unauthorized 403 route access attempts to audit logs', async () => {
    const { api } = createMockBankApi();
    const csChallenge = await api.login('cs@synthbank.local', 'LabBank!2026');
    const csSession = await api.verifyMfa(csChallenge.challengeToken, '123456');

    await api.logUnauthorizedAccess(csSession.sessionToken, '/integrity');

    const audChallenge = await api.login('auditor@synthbank.local', 'LabBank!2026');
    const audSession = await api.verifyMfa(audChallenge.challengeToken, '123456');

    const logs = await api.getAuditLogs(audSession.sessionToken, {
      tableName: 'authorization_denials',
    });
    expect(logs.some((l) => l.record_id === '/integrity' && l.actor_id === 'EMP-001')).toBe(true);
  });
});
