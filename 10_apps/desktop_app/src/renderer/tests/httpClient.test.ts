import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE_URL,
  clearInMemoryJwtToken,
  createHttpBankApi,
  getInMemoryJwtToken,
} from '../api/client';

describe('HTTP BankApi client (FastAPI Port 8000 /api/v1)', () => {
  afterEach(() => {
    clearInMemoryJwtToken();
    vi.unstubAllGlobals();
  });

  it('executes 2-step employee challenge + MFA verification, keeps JWT in memory, and sends Bearer token to /staff/transfers', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${API_BASE_URL}/auth/employee/login-challenge`) {
        return new Response(
          JSON.stringify({
            challenge_token: 'challenge.jwt.token',
            requires_mfa: true,
            expires_at: '2026-12-06T12:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === `${API_BASE_URL}/auth/employee/verify-mfa`) {
        return new Response(
          JSON.stringify({
            access_token: 'mock.jwt.token',
            refresh_token: 'mock.refresh.token.long',
            token_type: 'bearer',
            expires_in: 900,
            actor_type: 'employee',
            actor_id: 2,
            job_role: 'teller',
            full_name: 'Karim Bensalem',
            email: 'karim.bensalem@example.com',
            department: 'Branch',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === `${API_BASE_URL}/staff/transfers`) {
        const headers = new Headers(init?.headers);
        expect(headers.get('Authorization')).toBe('Bearer mock.jwt.token');
        return new Response(
          JSON.stringify({
            status: 'completed',
            transfer_out_id: 21,
            transfer_in_id: 22,
            from_account: 1,
            to_account: 3,
            amount: '150.00',
            currency: 'DZD',
            source_balance: '4850.00',
            idempotency_key: '11111111-1111-4111-8111-111111111111',
            replayed: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
    const api = createHttpBankApi();

    const challenge = await api.login('karim.bensalem@example.com', 'LabEmployee#2026');
    expect(challenge.challengeToken).toBe('challenge.jwt.token');
    expect(getInMemoryJwtToken()).toBeNull();

    const session = await api.verifyMfa(challenge.challengeToken, '123456');
    expect(getInMemoryJwtToken()).toBe('mock.jwt.token');
    expect(session.sessionToken).toBe('mock.jwt.token');
    expect(session.employee.job_role).toBe('teller');
    expect(session.employee.full_name).toBe('Karim Bensalem');

    const transferRes = await api.transfer(session.sessionToken, {
      from_account: 1,
      to_account: 3,
      amount: 150,
      idempotency_key: '11111111-1111-4111-8111-111111111111',
    });
    expect(transferRes.status).toBe('completed');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('calls /auth/register without requiring an existing Bearer token', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${API_BASE_URL}/auth/register`);
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBeNull();
      return new Response(
        JSON.stringify({
          message: 'Employee account registered successfully',
          actor_type: 'employee',
          actor_id: 5,
          email: 'new.teller@example.com',
          role: 'teller',
          totp_secret: 'JBSWY3DPEHPK3PXP',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    });

    vi.stubGlobal('fetch', fetchMock);
    const api = createHttpBankApi();
    const res = await api.register({
      email: 'new.teller@example.com',
      password: 'Password123!',
      full_name: 'New Teller',
      role: 'staff',
      job_role: 'teller',
    });
    expect(res.role).toBe('teller');
    expect(res.actor_id).toBe(5);
    expect(res.totp_secret).toBe('JBSWY3DPEHPK3PXP');
  });
});
