import type { ReactNode } from 'react';
import { useAuth } from '../auth/AuthContext';
import { hasAnyPermission, hasPermission, type Permission } from '../permissions/matrix';

export interface PermissionGateProps {
  permission?: Permission;
  anyOf?: readonly Permission[];
  fallback?: ReactNode;
  children: ReactNode;
}

export function PermissionGate({
  permission,
  anyOf,
  fallback = null,
  children,
}: PermissionGateProps) {
  const { employee } = useAuth();
  const role = employee?.job_role;

  const allowed = permission
    ? hasPermission(role, permission)
    : anyOf
      ? hasAnyPermission(role, anyOf)
      : false;

  if (!allowed) return <>{fallback}</>;
  return <>{children}</>;
}
