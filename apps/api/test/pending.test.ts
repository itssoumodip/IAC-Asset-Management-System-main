import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pendingChecks, pendingHref, pendingQuery, pendingRows, PENDING_KEYS } from '../src/pending';

const IT = '00000000-0000-4000-8000-000000000001';
const ADM = '00000000-0000-4000-8000-000000000002';
const person = (roles: string[], teams: { teamId: string; teamCode: string; level: 'LEAD' | 'MEMBER' }[] = []) => ({
  id: '11111111-1111-4111-8111-111111111111',
  roles,
  teams,
});

describe('pending: which checks apply', () => {
  it('a plain employee: approvals as a manager, own requests sent back, items to confirm and reported', () => {
    assert.deepEqual(
      [...pendingChecks(person(['EMPLOYEE']))].sort(),
      ['assets_reported', 'assets_to_confirm', 'request_approvals', 'request_changes'],
    );
  });

  it('an IT member hands over, works tickets and maintenance, and hears about renewals', () => {
    const keys = pendingChecks(person(['EMPLOYEE'], [{ teamId: IT, teamCode: 'IT', level: 'MEMBER' }]));
    for (const key of ['request_handover', 'tickets_mine', 'tickets_unowned', 'maintenance_due', 'subscriptions_renewing', 'disputes_to_resolve', 'finance_rejected'] as const)
      assert.ok(keys.has(key), key);
    // Not a lead: no approval queue (Approvals page), no Finance work.
    for (const key of ['request_lines_decide', 'transfers', 'finance_review', 'request_held'] as const)
      assert.ok(!keys.has(key), key);
  });

  it('an Admin team lead also decides older request items and accepts transfers, without IT renewals', () => {
    const keys = pendingChecks(person(['EMPLOYEE'], [{ teamId: ADM, teamCode: 'ADM', level: 'LEAD' }]));
    assert.ok(keys.has('request_lines_decide'));
    assert.ok(keys.has('transfers'));
    assert.ok(!keys.has('subscriptions_renewing'));
  });

  it('Finance reviews assets and subscription invoices but gets no team or ticket rows', () => {
    const keys = pendingChecks(person(['FINANCE']));
    assert.ok(keys.has('finance_review'));
    assert.ok(keys.has('subscription_invoices'));
    for (const key of ['finance_rejected', 'tickets_mine', 'request_handover', 'asset_edits'] as const)
      assert.ok(!keys.has(key), key);
  });

  it('role-only checks: auditor verifies and reviews edits, procurement buys, insurer renews cover', () => {
    assert.ok(pendingChecks(person(['AUDITOR'])).has('verification_items'));
    assert.ok(pendingChecks(person(['AUDITOR'])).has('asset_edits'));
    assert.ok(pendingChecks(person(['PROCUREMENT'])).has('to_buy'));
    assert.ok(pendingChecks(person(['INSURER'])).has('insurance_ending'));
    assert.ok(pendingChecks(person(['STORE'])).has('disputes_to_resolve'));
    assert.ok(!pendingChecks(person(['EXECUTIVE'])).has('finance_review'));
  });

  it('Super Admin gets the admin queues but not the insurer / IT reminders', () => {
    const keys = pendingChecks(person(['SUPER_ADMIN']));
    for (const key of ['request_held', 'request_lines_decide', 'transfers', 'finance_review', 'asset_edits', 'tickets_unowned'] as const)
      assert.ok(keys.has(key), key);
    assert.ok(!keys.has('insurance_ending'));
    assert.ok(!keys.has('subscriptions_renewing'));
  });
});

describe('pending: rows and links', () => {
  it('hides zero counts, keeps the fixed order and picks singular or plural labels', () => {
    const rows = pendingRows(
      { tickets_mine: 3, request_approvals: 1, finance_review: 0, assets_to_confirm: 2 },
      person(['EMPLOYEE']),
    );
    assert.deepEqual(
      rows.map((r) => [r.key, r.count]),
      [['request_approvals', 1], ['assets_to_confirm', 2], ['tickets_mine', 3]],
    );
    assert.equal(rows[0]!.label, 'Request waiting for your approval');
    assert.equal(rows[1]!.label, 'Items to confirm you received');
    assert.equal(rows[0]!.href, '/requests?tab=approve');
  });

  it('links open the place where the person acts, scoped to them', () => {
    const member = person(['EMPLOYEE'], [{ teamId: IT, teamCode: 'IT', level: 'MEMBER' }]);
    assert.equal(pendingHref('tickets_mine', member), `/tickets?ownerId=${member.id}&status=OPEN,IN_PROGRESS`);
    assert.equal(pendingHref('tickets_unowned', member), `/tickets?unowned=1&teamId=${IT}`);
    assert.equal(pendingHref('tickets_unowned', person(['SUPER_ADMIN'])), '/tickets?unowned=1');
    assert.equal(pendingHref('disputes_to_resolve', member), '/assets?attention=disputed');
    assert.equal(pendingHref('request_handover', member), '/requests?tab=team');
    for (const key of PENDING_KEYS) assert.match(pendingHref(key, member), /^\/[a-z]/);
  });

  it('builds one statement with numbered parameters and only the applicable columns', () => {
    const member = person(['EMPLOYEE'], [{ teamId: IT, teamCode: 'IT', level: 'MEMBER' }]);
    const { sql, values } = pendingQuery(member);
    assert.ok(sql.includes('AS "maintenance_due"'));
    assert.ok(!sql.includes('AS "finance_review"'));
    const used = [...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
    assert.equal(Math.max(...used), values.length, 'every parameter is used');
    assert.deepEqual([...new Set(used)].sort((a, b) => a - b), values.map((_v, i) => i + 1));
  });
});
