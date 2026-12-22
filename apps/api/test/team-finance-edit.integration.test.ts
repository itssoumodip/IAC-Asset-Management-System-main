import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/db';
import { DomainService } from '../src/domain';
import { DepreciationService } from '../src/depreciation';
import { PeopleService } from '../src/people';
import type { AuthRequest } from '../src/security';
import { ADM_TEAM_ID, IT_TEAM_ID, joinTeam } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Team finance edit tests require a database ending _test');
const tag = `tfe-${randomUUID().slice(0, 8)}`;
const request = (actor: any, version?: number) =>
  ({
    user: actor,
    get: (name: string) =>
      name.toLowerCase() === 'if-match' ? (version === undefined ? undefined : `"${version}"`)
        : name.toLowerCase() === 'idempotency-key' ? randomUUID() : undefined,
  }) as AuthRequest;

describe('team members edit finance fields of their own team only', { skip: !connection, concurrency: false }, () => {
  let db: Db, domain: DomainService;
  let itMember: any, admMember: any, finance: any;
  let itAsset: any;
  before(async () => {
    db = new Db();
    domain = new DomainService(db);
    const mk = async (roles: string[]) => {
      const id = randomUUID();
      await db.query("INSERT INTO users(id,email,display_name,state) VALUES($1,$2,$3,'ACTIVE')", [id, `${tag}-${id}@example.org`, tag]);
      for (const r of roles) await db.query('INSERT INTO user_roles(user_id, role_code) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, r]);
      return { id, roles, teams: [] as any[] } as any;
    };
    itMember = await joinTeam(db, await mk(['EMPLOYEE']), 'MEMBER', IT_TEAM_ID);
    admMember = await joinTeam(db, await mk(['EMPLOYEE']), 'MEMBER', ADM_TEAM_ID);
    finance = await mk(['FINANCE', 'EMPLOYEE']);
    // An IT team member creates it with a purchase cost (the create path checks the same rule).
    const created = await domain.createAsset(request(itMember), {
      category: 'IT Hardware', assetType: 'Laptop', description: `${tag} laptop`, ownershipType: 'Owned',
      status: 'In Store', condition: 'Good', riskLevel: 'Low', owningTeamId: IT_TEAM_ID,
      amcApplies: false, purchaseCost: '1000',
    } as any);
    itAsset = created;
  });
  // Field permissions may switch purchase cost off for team roles; this test allows it and puts
  // the saved settings back afterwards.
  let savedRules: any[] = [];
  before(async () => {
    savedRules = await db.query(
      "SELECT role_code, field_name, can_view, can_edit FROM role_field_permissions WHERE role_code IN ('EMPLOYEE','TEAM_MEMBER') AND field_name='purchaseCost'",
    );
    await db.query(
      `INSERT INTO role_field_permissions(role_code, field_name, can_view, can_edit) VALUES('TEAM_MEMBER','purchaseCost',true,true)
       ON CONFLICT (role_code, field_name) DO UPDATE SET can_view=true, can_edit=true`,
    );
  });
  after(async () => {
    await db.query("DELETE FROM role_field_permissions WHERE role_code='TEAM_MEMBER' AND field_name='purchaseCost'");
    for (const r of savedRules)
      await db.query(
        'INSERT INTO role_field_permissions(role_code, field_name, can_view, can_edit) VALUES($1,$2,$3,$4) ON CONFLICT (role_code, field_name) DO UPDATE SET can_view=EXCLUDED.can_view, can_edit=EXCLUDED.can_edit',
        [r.role_code, r.field_name, r.can_view, r.can_edit],
      );
    await db?.onModuleDestroy();
  });

  it('lets an IT team member change the purchase cost and supplier of an IT asset', async () => {
    const fresh = await domain.asset(request(itMember), itAsset.id);
    const updated = await domain.editAsset(request(itMember, fresh.version), itAsset.id, {
      purchaseCost: '1234', supplier: 'Test supplier', reason: 'Corrected from invoice',
    });
    assert.equal(Number(updated.purchaseCost), 1234);
    assert.equal(updated.supplier, 'Test supplier');
  });

  it('sends an approved asset back to Finance when the team changes its cost, not for other edits', async () => {
    const state = async () =>
      (await db.query('SELECT finance_status,version FROM assets WHERE id=$1', [itAsset.id]))[0];
    const approve = () => db.query("UPDATE assets SET finance_status='APPROVED' WHERE id=$1", [itAsset.id]);
    const edit = async (who: any, changes: Record<string, unknown>) =>
      domain.editAsset(request(who, (await state()).version), itAsset.id, { ...changes, reason: 'Test edit' } as any);
    await approve();
    await edit(itMember, { remarks: 'Sticker added' });
    assert.equal((await state()).finance_status, 'APPROVED', 'remarks are not reviewed');
    await edit(itMember, { purchaseCost: '1234.00' });
    assert.equal((await state()).finance_status, 'APPROVED', 'the same cost is not a change');
    await edit(finance, { purchaseCost: '1300' });
    assert.equal((await state()).finance_status, 'APPROVED', 'Finance approves its own edit');
    const saved: any = await edit(itMember, { purchaseCost: '1234' });
    assert.equal((await state()).finance_status, 'PENDING');
    assert.equal(saved.version, (await state()).version);
    const [comment] = await db.query(
      'SELECT body FROM finance_comments WHERE asset_id=$1 ORDER BY created_at DESC LIMIT 1', [itAsset.id]);
    assert.match(comment.body, /purchase cost/);
    assert.doesNotMatch(comment.body, /1300|1234/);
    const [notice] = await db.query(
      "SELECT title,message FROM in_app_announcements WHERE audience='FINANCE' AND created_by=$1 ORDER BY created_at DESC LIMIT 1",
      [itMember.id]);
    assert.match(notice.title, /changed after approval/);
    assert.match(notice.message, /purchase cost: 1300\.00 → 1234\.00/);
    await approve();
    await edit(itMember, { supplier: 'S'.repeat(200), description: 'D'.repeat(600), purchaseDate: '2026-04-05' });
    const [long] = await db.query(
      "SELECT message FROM in_app_announcements WHERE audience='FINANCE' AND created_by=$1 ORDER BY created_at DESC LIMIT 1",
      [itMember.id]);
    assert.ok(long.message.length <= 500, 'a long notice is cut, not refused');
    assert.match(long.message, /purchase date: empty → 2026-04-05/);
  });

  it('records the sale price of a scrapped asset, even when its old record has no evidence', async () => {
    const made: any = await domain.createAsset(request(itMember), {
      category: 'IT Hardware', assetType: 'Laptop', description: `${tag} sold`, ownershipType: 'Owned',
      status: 'In Store', condition: 'Good', riskLevel: 'Low', owningTeamId: IT_TEAM_ID, amcApplies: false,
    } as any);
    const save = async (changes: Record<string, unknown>): Promise<any> => {
      const [{ version }] = await db.query('SELECT version FROM assets WHERE id=$1', [made.id]);
      return domain.editAsset(request(finance, version), made.id, { ...changes, reason: 'Sale' } as any);
    };
    await assert.rejects(save({ disposalProceeds: '500' }), /disposal date/);
    // As imported: closed with a date and no evidence reference (the database allows this for Scrapped only).
    await db.query("UPDATE assets SET status='Scrapped', disposal_date='2026-05-01' WHERE id=$1", [made.id]);
    assert.equal(Number((await save({ disposalProceeds: '500' })).disposalProceeds), 500);
    assert.equal(Number((await save({ disposalProceeds: '0' })).disposalProceeds), 0);
  });

  it('lets a team member load the asset form lists (depreciation methods, people to assign); not others', async () => {
    const depreciation = new DepreciationService(db);
    const people = new PeopleService(db);
    assert.ok(Array.isArray((await depreciation.methods(request(itMember))).items));
    assert.ok(Array.isArray((await people.assignableAnywhere(request(itMember), { limit: '5' })).items));
    const [nobodyId] = [randomUUID()];
    await db.query("INSERT INTO users(id,email,display_name,state) VALUES($1,$2,$3,'ACTIVE')", [nobodyId, `${tag}-${nobodyId}@example.org`, tag]);
    await db.query("INSERT INTO user_roles(user_id, role_code) VALUES($1,'EMPLOYEE')", [nobodyId]);
    const plain = { id: nobodyId, roles: ['EMPLOYEE'], teams: [] } as any;
    await assert.rejects(depreciation.methods(request(plain)), (e: any) => e.status === 403);
    await assert.rejects(people.assignableAnywhere(request(plain), {}), (e: any) => e.status === 403);
  });

  it('refuses a member of another team, and keeps finance approval with Finance', async () => {
    const fresh = await domain.asset(request(finance), itAsset.id);
    const statusOf = (p: Promise<unknown>) => p.then(() => 'saved', (e: any) => e.status ?? e.message);
    assert.equal(
      await statusOf(domain.editAsset(request(admMember, fresh.version), itAsset.id, { purchaseCost: '1', reason: 'x' })),
      403,
    );
    // The edit form has no finance-approval field, so this is refused as invalid input.
    assert.equal(
      await statusOf(domain.editAsset(request(itMember, fresh.version), itAsset.id, { financePending: true, reason: 'x' } as any)),
      422,
    );
    // Still 1234: nothing above changed it.
    assert.equal(Number((await domain.asset(request(finance), itAsset.id)).purchaseCost), 1234);
  });
});
