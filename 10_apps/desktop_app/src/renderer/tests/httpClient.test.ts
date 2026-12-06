import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE_URL,
  clearInMemoryJwtToken,
  createHttpBankApi,
  getInMemoryJwtToken,
} from '../api/client';

describe('HTTP BankApi client (Flask Port 5002)', () => {
  afterEach(() => {
    clearInMemoryJwtToken();
    vi.unstubAllGlobals();
  });

  it('calls /api/login, stores JWT strictly in memory, and sends Bearer token to /api/transfer', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${API_BASE_URL}/login`) {
        return new Response(
          JSON.stringify({
            access_token: 'mock.jwt.token',
            token_type: 'Bearer',
            expires_in: 3600,
            actor_type: 'employee',
            actor_id: 1,
            role: 'teller',
            full_name: 'Alice Smith',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === `${API_BASE_URL}/transfer`) {
        const headers = new Headers(init?.headers);
        expect(headers.get('Authorization')).toBe('Bearer mock.jwt.token');
        return new Response(
          JSON.stringify({
            status: 'completed',
            from_account: 1,
            to_account: 3,
            amount: '150.00',
            idempotency_key: '11111111-1111-4111-8111-111111111111',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
    const api = createHttpBankApi();

    const challenge = await api.login('alice.smith@bank.com', 'Password123!');
    expect(getInMemoryJwtToken()).toBe('mock.jwt.token');

    const session = await api.verifyMfa(challenge.challengeToken, '123456');
    expect(session.sessionToken).toBe('mock.jwt.token');
    expect(session.employee.job_role).toBe('teller');

    const transferRes = await api.transfer(session.sessionToken, {
      from_account: 1,
      to_account: 3,
      amount: 150,
      idempotency_key: '11111111-1111-4111-8111-111111111111',
    });
    expect(transferRes.status).toBe('completed');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('calls /api/register without requiring an existing Bearer token', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${API_BASE_URL}/register`);
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBeNull();
      return new Response(
        JSON.stringify({
          message: 'Account registered successfully',
          actor_type: 'employee',
          actor_id: 5,
          email: 'new.teller@bank.com',
          role: 'teller',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    });

    vi.stubGlobal('fetch', fetchMock);
    const api = createHttpBankApi();
    const res = await api.register({
      email: 'new.teller@bank.com',
      password: 'Password123!',
      full_name: 'New Teller',
      role: 'staff',
    });
    expect(res.role).toBe('teller');
    expect(res.actor_id).toBe(5);
  });
});
