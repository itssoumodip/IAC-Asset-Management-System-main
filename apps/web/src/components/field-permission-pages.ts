import { can } from '../session';
import type { RoleAccessPreview, User } from '../types';
import { canSeeInsurance, canSeeWarranty } from './AssetCare';
import { canBrowsePeople } from './People';
import { canViewSubscriptions } from './Subscriptions';
import { canViewVendors } from './Vendors';

/**
 * Which sidebar pages a role opens, using the same checks as the sidebar in App.tsx, so the
 * "By role" view matches what that person really sees in their menu.
 */
const OPENS: Record<string, (user: User) => boolean> = {
  dashboard: () => true,
  'my-assets': () => true,
  'my-subscriptions': (u) => !canViewSubscriptions(u),
  requests: () => true,
  support: () => true,
  catalog: (u) => can(u, 'asset.view_all'),
  subscriptions: (u) => canViewSubscriptions(u),
  people: (u) => canBrowsePeople(u),
  vendors: (u) => canViewVendors(u),
  approvals: (u) => can(u, 'approvals.act') || can(u, 'system.admin'),
  'change-approvals': (u) => u.roles.some((r) => ['SUPER_ADMIN', 'STORE', 'AUDITOR', 'TECHNICIAN'].includes(r)),
  transfers: (u) => can(u, 'asset.edit') || can(u, 'system.admin'),
  labels: (u) => can(u, 'asset.label'),
  inventory: (u) => can(u, 'system.admin') || can(u, 'store.operations'),
  store: (u) => can(u, 'store.operations'),
  locations: (u) => can(u, 'system.admin') || can(u, 'store.operations') || can(u, 'verification.perform'),
  maintenance: (u) => can(u, 'ticket.work'),
  verification: (u) => can(u, 'verification.perform'),
  warranty: (u) => canSeeWarranty(u),
  insurance: (u) => canSeeInsurance(u),
  finance: (u) => can(u, 'asset.finance_edit'),
  depreciation: (u) => can(u, 'asset.finance_edit'),
  'depreciation-settings': (u) => can(u, 'depreciation.manage_methods'),
  procurement: (u) => can(u, 'procurement.view'),
  'admin-announcements': (u) => can(u, 'announcement.send'),
};

/** A stand-in signed-in person who holds only this role. */
export function previewUser(access: RoleAccessPreview): User {
  return {
    id: 'preview',
    email: '',
    displayName: 'Preview',
    roles: access.roles,
    teams: access.teams,
    capabilities: access.capabilities,
    state: 'ACTIVE',
    emailVerifiedAt: null,
  } as User;
}

/** Whether this person has the page in their menu. Admin pages are for Super Admin only. */
export function opensPage(pageKey: string, user: User): boolean {
  const rule = OPENS[pageKey] ?? (pageKey.startsWith('admin-') ? (u: User) => can(u, 'system.admin') : undefined);
  return rule ? rule(user) : false;
}

export const RULED_PAGES = Object.keys(OPENS);

/**
 * The roles (other than Super Admin, who opens everything) that have this page in their menu,
 * so a "Not in their menu" row can say which role to add. Empty means Super Admin only.
 */
export function rolesOpening(pageKey: string, roleAccess: Record<string, RoleAccessPreview>): string[] {
  return Object.entries(roleAccess)
    .filter(([role, access]) => role !== 'SUPER_ADMIN' && opensPage(pageKey, previewUser(access)))
    .map(([role]) => role);
}
