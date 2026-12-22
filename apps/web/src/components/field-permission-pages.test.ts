import { describe, expect, it } from 'vitest';
import type { Action, RoleAccessPreview } from '../types';
import { PORTAL_PAGES } from './field-permission-catalog';
import { RULED_PAGES, opensPage, previewUser, rolesOpening, teamsOpening } from './field-permission-pages';

const preview = (roles: string[], global: Action[], teams: RoleAccessPreview['teams'] = [], teamActions: Action[] = []) =>
  previewUser({
    roles: roles as RoleAccessPreview['roles'],
    teams,
    capabilities: { global, teams: teams.length ? { 'own-team': teamActions } : {} },
  });
const opened = (user: ReturnType<typeof preview>) =>
  PORTAL_PAGES.filter((p) => opensPage(p.key, user)).map((p) => p.key);

describe('pages a role opens', () => {
  it('has a rule for every non-admin page', () => {
    for (const page of PORTAL_PAGES)
      if (!page.key.startsWith('admin-')) expect(RULED_PAGES, page.key).toContain(page.key);
  });

  it('gives an Employee only their own pages', () => {
    expect(opened(preview(['EMPLOYEE'], []))).toEqual([
      'dashboard', 'my-assets', 'my-subscriptions', 'requests', 'support',
    ]);
  });

  it('gives Finance the finance pages but not admin or store', () => {
    const finance = preview(['FINANCE'], [
      'asset.view_all', 'asset.view_private', 'asset.finance_edit', 'asset.edit_finance',
      'depreciation.manage_methods', 'finance.dashboard_view', 'report.view',
    ]);
    const pages = opened(finance);
    expect(pages).toEqual(expect.arrayContaining(['catalog', 'subscriptions', 'finance', 'management-report', 'depreciation', 'depreciation-settings', 'insurance']));
    expect(pages).not.toContain('store');
    expect(pages).not.toContain('my-subscriptions');
    expect(pages.some((p) => p.startsWith('admin-'))).toBe(false);
  });

  it('gives an Executive the report and depreciation but not Finance review', () => {
    const pages = opened(preview(['EXECUTIVE'], ['asset.view_all', 'report.view', 'finance.dashboard_view']));
    expect(pages).toEqual(expect.arrayContaining(['management-report', 'depreciation']));
    expect(pages).not.toContain('finance');
  });

  it('opens every page except My subscriptions for Super Admin', () => {
    const all: Action[] = [
      'asset.view_all', 'asset.view_private', 'asset.create', 'asset.edit', 'asset.custody', 'asset.retire',
      'asset.import', 'asset.label', 'asset.photo', 'asset.finance_edit', 'asset.edit_finance',
      'depreciation.manage_methods', 'finance.dashboard_view', 'asset.change_team', 'team.manage_members', 'ticket.work',
      'announcement.send', 'report.view', 'system.admin', 'store.operations', 'verification.perform',
      'insurer.view', 'procurement.view', 'approvals.act',
    ];
    const pages = opened(preview(['SUPER_ADMIN'], all));
    expect(pages).toEqual(PORTAL_PAGES.map((p) => p.key).filter((k) => k !== 'my-subscriptions'));
  });

  it('names the roles that open a page, leaving out Super Admin', () => {
    const access = (roles: string[], global: Action[]): RoleAccessPreview => ({
      roles: roles as RoleAccessPreview['roles'],
      teams: [],
      capabilities: { global, teams: {} },
    });
    const all = {
      SUPER_ADMIN: access(['SUPER_ADMIN'], ['procurement.view', 'system.admin']),
      FINANCE: access(['FINANCE'], ['asset.finance_edit']),
      PROCUREMENT: access(['PROCUREMENT'], ['procurement.view']),
    };
    expect(rolesOpening('procurement', all)).toEqual(['PROCUREMENT']);
    expect(rolesOpening('finance', all)).toEqual(['FINANCE']);
    expect(rolesOpening('admin-teams', all)).toEqual([]);
  });

  it('names the IT team for Subscriptions, which plain team members do not open', () => {
    const member: RoleAccessPreview = {
      roles: ['EMPLOYEE'] as RoleAccessPreview['roles'],
      teams: [{ teamId: 'own-team', teamCode: 'TEAM', level: 'MEMBER' }],
      capabilities: { global: [], teams: { 'own-team': [] } },
    };
    const all = { TEAM_MEMBER: member };
    expect(teamsOpening('subscriptions', all)).toEqual(['IT team']);
    expect(teamsOpening('dashboard', all)).toEqual([]);
    expect(teamsOpening('finance', all)).toEqual([]);
  });

  it('lets a Team Lead approve and see their team’s warranty cover', () => {
    const lead = preview(['EMPLOYEE'], ['asset.view_all', 'approvals.act', 'ticket.work', 'announcement.send'],
      [{ teamId: 'own-team', teamCode: 'TEAM', level: 'LEAD' }], ['asset.edit', 'asset.label']);
    const pages = opened(lead);
    expect(pages).toEqual(expect.arrayContaining(['approvals', 'warranty', 'insurance', 'transfers', 'labels', 'catalog']));
    expect(pages).not.toContain('finance');
  });
});
