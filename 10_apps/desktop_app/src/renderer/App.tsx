import { type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { AppShell } from './components/AppShell';
import { ToastProvider } from './components/ToastContainer';
import { ThemeProvider } from './hooks/useTheme';
import { AccountTransactionsPage } from './pages/AccountTransactionsPage';
import { CustomerDetailPage } from './pages/CustomerDetailPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { ForbiddenPage } from './pages/ForbiddenPage';
import { LedgerIntegrityPage } from './pages/LedgerIntegrityPage';
import { LoginPage } from './pages/LoginPage';
import { SignUpPage } from './pages/SignUpPage';
import { MonitoringPage } from './pages/MonitoringPage';
import { NewTransactionPage } from './pages/NewTransactionPage';
import { PlaybookPage } from './pages/PlaybookPage';
import { SettingsPage } from './pages/SettingsPage';
import { canAccessRouteKey, type AppRouteKey } from './permissions/matrix';

function ProtectedRoute({
  routeKey,
  children,
}: {
  routeKey: AppRouteKey;
  children: ReactNode;
}) {
  const { isAuthenticated, employee } = useAuth();
  if (!isAuthenticated || !employee) {
    return <Navigate to="/login" replace />;
  }

  return (
    <AppShell>
      {canAccessRouteKey(employee.job_role, routeKey) ? children : <ForbiddenPage />}
    </AppShell>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <HashRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignUpPage />} />
              <Route
                path="/"
                element={
                  <ProtectedRoute routeKey="dashboard">
                    <DashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/customers"
                element={
                  <ProtectedRoute routeKey="customers">
                    <CustomersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/customers/:customerId"
                element={
                  <ProtectedRoute routeKey="customer_detail">
                    <CustomerDetailPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/accounts/:accountId"
                element={
                  <ProtectedRoute routeKey="account_transactions">
                    <AccountTransactionsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/transactions/new"
                element={
                  <ProtectedRoute routeKey="new_transaction">
                    <NewTransactionPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/monitoring"
                element={
                  <ProtectedRoute routeKey="monitoring">
                    <MonitoringPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/integrity"
                element={
                  <ProtectedRoute routeKey="integrity">
                    <LedgerIntegrityPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/playbook"
                element={
                  <ProtectedRoute routeKey="playbook">
                    <PlaybookPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/settings"
                element={
                  <ProtectedRoute routeKey="settings">
                    <SettingsPage />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </HashRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
