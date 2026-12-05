import { describe, expect, it } from 'vitest';
import {
  ALL_ROLES,
  canAccessPathname,
  canAccessRouteKey,
  hasAnyPermission,
  hasPermission,
  ROLE_PERMISSIONS,
} from '../permissions/matrix';

describe('Permission Matrix (RBAC)', () => {
  it('defines permissions for all four expected bank staff roles', () => {
    expect(ALL_ROLES).toEqual(['customer_service', 'teller', 'manager', 'auditor']);
    for (const role of ALL_ROLES) {
      expect(Array.isArray(ROLE_PERMISSIONS[role])).toBe(true);
      expect(hasPermission(role, 'view_dashboard')).toBe(true);
      expect(hasPermission(role, 'view_settings')).toBe(true);
    }
  });

  it('denies all permissions when role is null or undefined', () => {
    expect(hasPermission(null, 'view_dashboard')).toBe(false);
    expect(hasPermission(undefined, 'search_customers')).toBe(false);
    expect(canAccessRouteKey(null, 'dashboard')).toBe(false);
    expect(canAccessPathname(undefined, '/')).toBe(false);
  });

  it('enforces customer_service boundaries (no balances, no amounts, no PII reveal, no write tx)', () => {
    const role = 'customer_service';
    expect(hasPermission(role, 'search_customers')).toBe(true);
    expect(hasPermission(role, 'view_customer_profile')).toBe(true);

    expect(hasPermission(role, 'view_account_balances')).toBe(false);
    expect(hasPermission(role, 'view_transaction_amounts')).toBe(false);
    expect(hasPermission(role, 'create_transaction')).toBe(false);
    expect(hasPermission(role, 'reveal_pii_national_id')).toBe(false);
    expect(hasPermission(role, 'reveal_pii_address')).toBe(false);
    expect(hasPermission(role, 'freeze_account')).toBe(false);
    expect(hasPermission(role, 'export_transactions_csv')).toBe(false);
    expect(hasPermission(role, 'view_monitoring')).toBe(false);
    expect(hasPermission(role, 'view_ledger_integrity')).toBe(false);

    expect(canAccessPathname(role, '/customers')).toBe(true);
    expect(canAccessPathname(role, '/customers/CUST-0001')).toBe(true);
    expect(canAccessPathname(role, '/accounts/ACC-0001')).toBe(true);
    expect(canAccessPathname(role, '/transactions/new')).toBe(false);
    expect(canAccessPathname(role, '/monitoring')).toBe(false);
    expect(canAccessPathname(role, '/integrity')).toBe(false);
  });

  it('enforces teller permissions (balances, tx amounts, deposits/withdrawals, no monitoring/reveal)', () => {
    const role = 'teller';
    expect(hasPermission(role, 'search_customers')).toBe(true);
    expect(hasPermission(role, 'view_account_balances')).toBe(true);
    expect(hasPermission(role, 'view_transaction_amounts')).toBe(true);
    expect(hasPermission(role, 'create_transaction')).toBe(true);

    expect(hasPermission(role, 'reveal_pii_national_id')).toBe(false);
    expect(hasPermission(role, 'reveal_pii_address')).toBe(false);
    expect(hasPermission(role, 'freeze_account')).toBe(false);
    expect(hasPermission(role, 'export_transactions_csv')).toBe(false);
    expect(hasPermission(role, 'view_monitoring')).toBe(false);
    expect(hasPermission(role, 'view_ledger_integrity')).toBe(false);

    expect(canAccessPathname(role, '/transactions/new')).toBe(true);
    expect(canAccessPathname(role, '/monitoring')).toBe(false);
    expect(canAccessPathname(role, '/integrity')).toBe(false);
  });

  it('enforces manager permissions (PII reveal, freeze, CSV export, read-only monitoring, no integrity)', () => {
    const role = 'manager';
    expect(hasPermission(role, 'reveal_pii_national_id')).toBe(true);
    expect(hasPermission(role, 'reveal_pii_address')).toBe(true);
    expect(hasPermission(role, 'freeze_account')).toBe(true);
    expect(hasPermission(role, 'export_transactions_csv')).toBe(true);
    expect(hasPermission(role, 'view_monitoring')).toBe(true);
    expect(hasPermission(role, 'view_playbook')).toBe(true);

    expect(hasPermission(role, 'manage_alerts')).toBe(false);
    expect(hasPermission(role, 'view_ledger_integrity')).toBe(false);
    expect(hasPermission(role, 'run_integrity_checks')).toBe(false);
    expect(hasPermission(role, 'edit_playbook_checklist')).toBe(false);

    expect(canAccessPathname(role, '/monitoring')).toBe(true);
    expect(canAccessPathname(role, '/playbook')).toBe(true);
    expect(canAccessPathname(role, '/integrity')).toBe(false);
  });

  it('enforces auditor separation of duties (no customer PII, full monitoring/integrity/playbook)', () => {
    const role = 'auditor';
    expect(hasPermission(role, 'search_customers')).toBe(false);
    expect(hasPermission(role, 'view_customer_profile')).toBe(false);
    expect(hasPermission(role, 'view_account_balances')).toBe(false);
    expect(hasPermission(role, 'view_transaction_amounts')).toBe(false);
    expect(hasPermission(role, 'create_transaction')).toBe(false);
    expect(hasPermission(role, 'reveal_pii_national_id')).toBe(false);
    expect(hasPermission(role, 'reveal_pii_address')).toBe(false);
    expect(hasPermission(role, 'freeze_account')).toBe(false);

    expect(hasPermission(role, 'view_monitoring')).toBe(true);
    expect(hasPermission(role, 'manage_alerts')).toBe(true);
    expect(hasPermission(role, 'view_ledger_integrity')).toBe(true);
    expect(hasPermission(role, 'run_integrity_checks')).toBe(true);
    expect(hasPermission(role, 'view_playbook')).toBe(true);
    expect(hasPermission(role, 'edit_playbook_checklist')).toBe(true);

    expect(canAccessPathname(role, '/customers')).toBe(false);
    expect(canAccessPathname(role, '/customers/CUST-0001')).toBe(false);
    expect(canAccessPathname(role, '/accounts/ACC-0001')).toBe(false);
    expect(canAccessPathname(role, '/transactions/new')).toBe(false);
    expect(canAccessPathname(role, '/monitoring')).toBe(true);
    expect(canAccessPathname(role, '/integrity')).toBe(true);
    expect(canAccessPathname(role, '/playbook')).toBe(true);
  });

  it('evaluates hasAnyPermission accurately', () => {
    expect(hasAnyPermission('teller', ['freeze_account', 'create_transaction'])).toBe(true);
    expect(hasAnyPermission('customer_service', ['freeze_account', 'create_transaction'])).toBe(false);
  });
});
