export type OrganizationRole = 'owner' | 'admin' | 'manager' | 'developer' | 'member' | 'viewer' | 'billing_manager' | 'security_auditor';
export type Permission = 'members:read' | 'members:invite' | 'organizations:manage' | 'billing:read' | 'billing:manage' | 'audit:read';

const grants: Record<OrganizationRole, ReadonlySet<Permission>> = {
  owner: new Set(['members:read', 'members:invite', 'organizations:manage', 'billing:read', 'billing:manage', 'audit:read']),
  admin: new Set(['members:read', 'members:invite', 'organizations:manage', 'billing:read', 'audit:read']),
  manager: new Set(['members:read', 'members:invite']),
  developer: new Set(),
  member: new Set(),
  viewer: new Set(),
  billing_manager: new Set(['billing:read', 'billing:manage']),
  security_auditor: new Set(['audit:read']),
};

export function hasPermission(role: string, permission: Permission): boolean {
  return Object.prototype.hasOwnProperty.call(grants, role) && grants[role as OrganizationRole].has(permission);
}

export function mayInviteRole(inviterRole: string, invitedRole: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(grants, invitedRole) || invitedRole === 'owner') return false;
  if (inviterRole === 'owner') return true;
  if (inviterRole === 'admin') return invitedRole !== 'admin';
  if (inviterRole === 'manager') return invitedRole === 'member' || invitedRole === 'viewer';
  return false;
}
