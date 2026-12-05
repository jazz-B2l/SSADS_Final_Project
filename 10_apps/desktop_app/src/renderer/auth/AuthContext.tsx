import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { bankApi } from '../api/client';
import { ApiError } from '../api/mock/mockApi';
import type { Employee } from '../api/types';
import { useIdleLock } from '../hooks/useIdleLock';
import { en } from '../i18n/en';

interface AuthState {
  sessionToken: string | null;
  sessionId: string | null;
  employee: Employee | null;
  authenticatedAt: string | null;
  challengeToken: string | null;
  isLocked: boolean;
  sessionExpired: boolean;
  attemptsRemaining: number | null;
  lockedUntilMs: number | null;
  authError: string | null;
}

interface AuthContextValue {
  sessionToken: string | null;
  sessionId: string | null;
  employee: Employee | null;
  authenticatedAt: string | null;
  isAuthenticated: boolean;
  hasPendingMfa: boolean;
  isLocked: boolean;
  sessionExpired: boolean;
  attemptsRemaining: number | null;
  lockedUntilMs: number | null;
  authError: string | null;
  secondsUntilAutoLock: number;
  startLogin: (email: string, password: string) => Promise<boolean>;
  verifyMfa: (code: string) => Promise<boolean>;
  cancelMfa: () => void;
  unlockSession: (password: string) => Promise<boolean>;
  lockSessionNow: () => void;
  logout: (options?: { expired?: boolean }) => Promise<void>;
  clearAuthFeedback: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const INITIAL_STATE: AuthState = {
  sessionToken: null,
  sessionId: null,
  employee: null,
  authenticatedAt: null,
  challengeToken: null,
  isLocked: false,
  sessionExpired: false,
  attemptsRemaining: null,
  lockedUntilMs: null,
  authError: null,
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(INITIAL_STATE);

  const handleIdleTimeout = useCallback(() => {
    setState((prev) => {
      if (!prev.sessionToken) return prev;
      return {
        ...prev,
        isLocked: true,
      };
    });
  }, []);

  const isAuthenticated = Boolean(state.sessionToken && state.employee);

  const { secondsRemaining: secondsUntilAutoLock, resetTimer } = useIdleLock({
    enabled: isAuthenticated && !state.isLocked,
    onTimeout: handleIdleTimeout,
  });

  const clearAuthFeedback = useCallback(() => {
    setState((prev) => ({
      ...prev,
      authError: null,
      sessionExpired: false,
    }));
  }, []);

  const startLogin = useCallback(async (email: string, password: string): Promise<boolean> => {
    setState((prev) => ({ ...prev, authError: null, sessionExpired: false }));
    try {
      const challenge = await bankApi.login(email, password);
      setState((prev) => ({
        ...prev,
        challengeToken: challenge.challengeToken,
        authError: null,
        attemptsRemaining: null,
        lockedUntilMs: null,
      }));
      return true;
    } catch (err) {
      if (err instanceof ApiError) {
        setState((prev) => ({
          ...prev,
          authError: en.auth.genericAuthFailure,
          attemptsRemaining: err.attemptsRemaining ?? prev.attemptsRemaining,
          lockedUntilMs: err.lockedUntilMs ?? null,
        }));
      } else {
        setState((prev) => ({
          ...prev,
          authError: en.auth.genericAuthFailure,
        }));
      }
      return false;
    }
  }, []);

  const verifyMfa = useCallback(
    async (code: string): Promise<boolean> => {
      if (!state.challengeToken) {
        setState((prev) => ({
          ...prev,
          authError: en.auth.genericAuthFailure,
        }));
        return false;
      }
      setState((prev) => ({ ...prev, authError: null }));
      try {
        const session = await bankApi.verifyMfa(state.challengeToken, code);
        setState({
          sessionToken: session.sessionToken,
          sessionId: session.sessionId,
          employee: session.employee,
          authenticatedAt: session.authenticatedAt,
          challengeToken: null,
          isLocked: false,
          sessionExpired: false,
          attemptsRemaining: null,
          lockedUntilMs: null,
          authError: null,
        });
        resetTimer();
        return true;
      } catch (err) {
        if (err instanceof ApiError) {
          const challengeLost = err.code === 'CHALLENGE_EXPIRED';
          setState((prev) => ({
            ...prev,
            challengeToken: challengeLost ? null : prev.challengeToken,
            authError: en.auth.genericAuthFailure,
            attemptsRemaining: err.attemptsRemaining ?? prev.attemptsRemaining,
            lockedUntilMs: err.lockedUntilMs ?? null,
          }));
        } else {
          setState((prev) => ({
            ...prev,
            authError: en.auth.genericAuthFailure,
          }));
        }
        return false;
      }
    },
    [state.challengeToken, resetTimer]
  );

  const cancelMfa = useCallback(() => {
    setState((prev) => ({
      ...prev,
      challengeToken: null,
      authError: null,
    }));
  }, []);

  const unlockSession = useCallback(
    async (password: string): Promise<boolean> => {
      if (!state.sessionToken) return false;
      try {
        await bankApi.verifyReauth(state.sessionToken, password);
        setState((prev) => ({ ...prev, isLocked: false }));
        resetTimer();
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'SESSION_EXPIRED') {
          setState({
            ...INITIAL_STATE,
            sessionExpired: true,
          });
        }
        return false;
      }
    },
    [state.sessionToken, resetTimer]
  );

  const lockSessionNow = useCallback(() => {
    setState((prev) => (prev.sessionToken ? { ...prev, isLocked: true } : prev));
  }, []);

  const logout = useCallback(
    async (options?: { expired?: boolean }) => {
      const token = state.sessionToken;
      setState({
        ...INITIAL_STATE,
        sessionExpired: Boolean(options?.expired),
      });
      if (token) {
        try {
          await bankApi.logout(token);
        } catch {
          // Safe ignore on sign-out cleanup
        }
      }
    },
    [state.sessionToken]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      sessionToken: state.sessionToken,
      sessionId: state.sessionId,
      employee: state.employee,
      authenticatedAt: state.authenticatedAt,
      isAuthenticated,
      hasPendingMfa: Boolean(state.challengeToken),
      isLocked: state.isLocked,
      sessionExpired: state.sessionExpired,
      attemptsRemaining: state.attemptsRemaining,
      lockedUntilMs: state.lockedUntilMs,
      authError: state.authError,
      secondsUntilAutoLock,
      startLogin,
      verifyMfa,
      cancelMfa,
      unlockSession,
      lockSessionNow,
      logout,
      clearAuthFeedback,
    }),
    [
      state,
      isAuthenticated,
      secondsUntilAutoLock,
      startLogin,
      verifyMfa,
      cancelMfa,
      unlockSession,
      lockSessionNow,
      logout,
      clearAuthFeedback,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
