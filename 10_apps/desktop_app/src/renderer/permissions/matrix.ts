import type { JobRole } from '../api/types';

export type Permission =
  | 'view_dashboard'
  | 'search_customers'
  | 'view_customer_profile'
  | 'view_account_balances'
  | 'view_transaction_amounts'
  | 'create_transaction'
  | 'reveal_pii_national_id'
  | 'reveal_pii_address'
  | 'freeze_account'
  | 'export_transactions_csv'
  | 'view_monitoring'
  | 'manage_alerts'
  | 'view_ledger_integrity'
  | 'run_integrity_checks'
  | 'view_playbook'
  | 'edit_playbook_checklist'
  | 'view_settings';

export const ALL_ROLES: readonly JobRole[] = [
  'customer_service',
  'teller',
  'manager',
  'auditor',
] as const;

export const ROLE_PERMISSIONS: Record<JobRole, readonly Permission[]> = {
  customer_service: [
    'view_dashboard',
    'search_customers',
    'view_customer_profile',
    'view_settings',
  ],
  teller: [
    'view_dashboard',
    'search_customers',
    'view_customer_profile',
    'view_account_balances',
    'view_transaction_amounts',
    'create_transaction',
    'view_settings',
  ],
  manager: [
    'view_dashboard',
    'search_customers',
    'view_customer_profile',
    'view_account_balances',
    'view_transaction_amounts',
    'create_transaction',
    'reveal_pii_national_id',
    'reveal_pii_address',
    'freeze_account',
    'export_transactions_csv',
    'view_monitoring',
    'view_playbook',
    'view_settings',
  ],
  auditor: [
    'view_dashboard',
    'view_monitoring',
    'manage_alerts',
    'view_ledger_integrity',
    'run_integrity_checks',
    'view_playbook',
    'edit_playbook_checklist',
    'view_settings',
  ],
};

export function hasPermission(role: JobRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function hasAnyPermission(
  role: JobRole | null | undefined,
  permissions: readonly Permission[]
): boolean {
  return permissions.some((permission) => hasPermission(role, permission));
}

export type AppRouteKey =
  | 'dashboard'
  | 'customers'
  | 'customer_detail'
  | 'account_transactions'
  | 'new_transaction'
  | 'monitoring'
  | 'integrity'
  | 'playbook'
  | 'settings';

export const ROUTE_REQUIRED_PERMISSION: Record<AppRouteKey, Permission> = {
  dashboard: 'view_dashboard',
  customers: 'search_customers',
  customer_detail: 'view_customer_profile',
  account_transactions: 'view_customer_profile',
  new_transaction: 'create_transaction',
  monitoring: 'view_monitoring',
  integrity: 'view_ledger_integrity',
  playbook: 'view_playbook',
  settings: 'view_settings',
};

export function canAccessRouteKey(role: JobRole | null | undefined, routeKey: AppRouteKey): boolean {
  return hasPermission(role, ROUTE_REQUIRED_PERMISSION[routeKey]);
}

export function canAccessPathname(role: JobRole | null | undefined, pathname: string): boolean {
  if (!role) return false;
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return canAccessRouteKey(role, 'dashboard');
  if (clean === '/customers') return canAccessRouteKey(role, 'customers');
  if (clean.startsWith('/customers/')) return canAccessRouteKey(role, 'customer_detail');
  if (clean.startsWith('/accounts/')) return canAccessRouteKey(role, 'account_transactions');
  if (clean === '/transactions/new') return canAccessRouteKey(role, 'new_transaction');
  if (clean === '/monitoring') return canAccessRouteKey(role, 'monitoring');
  if (clean === '/integrity') return canAccessRouteKey(role, 'integrity');
  if (clean === '/playbook') return canAccessRouteKey(role, 'playbook');
  if (clean === '/settings') return canAccessRouteKey(role, 'settings');
  return true;
}
