import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, HttpException } from '@nestjs/common';
import { Db } from '../src/db';
import { FinanceDashboardService } from '../src/finance-dashboard';
import { DepreciationService } from '../src/depreciation';
import { allocateAssetCode } from '../src/domain-assets';
import { IT_TEAM_ID } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Finance dashboard integration requires a database ending _test');

const TAG = `finance dash test ${randomUUID().slice(0, 8)}`;
const actor = (roles: string[], teams: any[] = []): any => ({ id: randomUUID(), roles, teams });
const req = (user: any, version?: number): any => ({
  user, get: (h: string) => (h.toLowerCase() === 'if-match' && version != null ? `"${version}"` : undefined),
});
const ROLLBACK = /rollback/;

describe('finance dashboard', { skip: !connection, concurrency: false }, () => {
  let db: Db, service: FinanceDashboardService;
  const users = {
    finance: actor(['FINANCE']), exec: actor(['EXECUTIVE']), auditor: actor(['AUDITOR']), admin: actor(['SUPER_ADMIN']),
    lead: actor(['EMPLOYEE'], [{ teamId: IT_TEAM_ID, teamCode: 'IT', level: 'LEAD' }]),
  };
  const ids: Record<string, string> = {};

  /** Runs the body in a transaction that is always rolled back, so the shared test DB is unchanged. */
  const inRollback = (body: () => Promise<void>) =>
    assert.rejects(db.tx(async () => { await seed(); await body(); throw new Error('rollback'); }), ROLLBACK);

  const make = async (name: string, f: { cost: number | null; purchased: string | null; invoice?: string;
    method?: string; category?: string }) => {
    const code = await allocateAssetCode(db, IT_TEAM_ID);
    const [a] = await db.query(
      `INSERT INTO assets(asset_code,category,asset_type,description,ownership_type,status,condition,risk_level,owning_team_id,
                          purchase_cost,purchase_date,depreciation_method,useful_life_years,residual_value,invoice_number)
       VALUES($1,$8,'Laptop',$2,'Owned','In Use','Good','Low',$3,$4,$5,$9,5,$6,$7) RETURNING id`,
      [code, `${TAG} ${name}`, IT_TEAM_ID, f.cost, f.purchased, f.cost == null ? null : 5000, f.invoice ?? null,
        f.category ?? 'IT Hardware', f.method ?? 'SLM'],
    );
    ids[name] = a.id;
  };
  /** Enough other assets (outside the TAG search) that a total does not give away one asset's cost. */
  const others = async () => {
    for (let i = 0; i < 5; i++) await make(`other${i}`, { cost: 100000, purchased: '2025-10-01' });
    await db.query(`UPDATE assets SET description='Other laptop' WHERE id=ANY($1::uuid[])`, [[0, 1, 2, 3, 4].map((i) => ids[`other${i}`])]);
  };
  const seed = async () => {
    for (const u of Object.values(users))
      await db.query(`INSERT INTO users(id,email,display_name,state) VALUES($1,$2,'Finance dashboard test','ACTIVE')`,
        [u.id, `${u.id}@example.test`]);
    await make('ok', { cost: 100000, purchased: '2025-10-01', invoice: 'INV-1' });
    await make('nocost', { cost: null, purchased: '2025-10-01' });
    await make('nodate', { cost: 50000, purchased: null });
    await db.query(
      `INSERT INTO it_block_years(block_code,financial_year_start,opening_wdv,source)
       VALUES('COMPUTERS',2025,100000,'OPENING_ENTRY')
       ON CONFLICT (block_code, financial_year_start) DO UPDATE SET opening_wdv=100000`,
    );
  };

  before(async () => {
    db = new Db();
    service = new FinanceDashboardService(db);
  });
  after(async () => db?.onModuleDestroy());

  it('summary counts gaps and leaves them out of totals', () => inRollback(async () => {
    const s = await service.summary(req(users.finance), { fy: 2025, search: TAG });
    assert.equal(s.companies.charge, 9474);
    assert.equal(s.companies.assets, 1);
    assert.equal(s.notIncluded.COMPANIES.count, 2);
    assert.equal(s.notIncluded.COMPANIES.cost, 50000);
    assert.equal(s.gaps.find((g) => g.gap === 'NO_COST')?.count, 1);
    assert.equal(s.gaps.find((g) => g.gap === 'NO_DATE')?.count, 1);
    assert.equal(s.status.COMPANIES, 'OPEN');
    // Charge per year: 2025-26 part year, 2026-27 a full year, later years projected.
    assert.deepEqual(s.chargeByYear.slice(0, 2).map((y) => [y.fy, y.charge]), [[2025, 9474], [2026, 19000]]);
    assert.ok(s.chargeByYear.some((y) => y.projected));
    assert.equal(s.lifeEnding.count, 0);
  }));

  it('IT block uses the opening entry and flags blocks without one', () => inRollback(async () => {
    const { items } = await service.itBlocks(req(users.finance), 2025);
    const computers = items.find((b) => b.blockCode === 'COMPUTERS')!;
    assert.equal(computers.opening, 100000);
    assert.equal(computers.openingMissing, false);
    assert.ok(computers.additionsFull >= 100000);
    assert.equal(items.find((b) => b.blockCode === 'FURNITURE')!.openingMissing, true);
  }));

  it('who may see it', () => inRollback(async () => {
    for (const u of [users.finance, users.exec, users.admin])
      assert.ok(await service.summary(req(u), { fy: 2025, search: TAG }));
    await assert.rejects(service.summary(req(users.auditor), { fy: 2025 }), ForbiddenException);
    await assert.rejects(service.summary(req(users.lead), { fy: 2025 }), ForbiddenException);
    await assert.rejects(service.assets(req(users.lead), { fy: 2025, book: 'COMPANIES', page: 1 }), ForbiddenException);
  }));

  it('a role with cost hidden sees no per-asset money but still gets totals', () => inRollback(async () => {
    await db.query(
      `INSERT INTO role_field_permissions(role_code,field_name,can_view,can_edit) VALUES('EXECUTIVE','purchaseCost',false,false)
       ON CONFLICT (role_code, field_name) DO UPDATE SET can_view=false, can_edit=false`,
    );
    await others();
    const { items } = await service.assets(req(users.exec), { fy: 2025, book: 'COMPANIES', page: 1, search: TAG });
    const ok = items.find((r: any) => r.id === ids.ok)!;
    assert.equal('purchaseCost' in ok, false);
    assert.equal('charge' in ok, false);
    const s = await service.summary(req(users.exec), { fy: 2025, search: TAG });
    // Search is ignored for a cost-hidden role, so this is the whole-register total.
    assert.equal(typeof s.companies.cost, 'number');
    assert.ok((s.companies.cost as number) >= 100000);
    const forFinance = await service.assets(req(users.finance), { fy: 2025, book: 'COMPANIES', page: 1, search: TAG });
    assert.equal(forFinance.items.find((r: any) => r.id === ids.ok)!.charge, 9474);
  }));

  it('asset schedule', () => inRollback(async () => {
    const s = await service.assetSchedule(req(users.exec), ids.ok);
    // Up to the current financial year: 2025-26 (part year) and the years after it.
    assert.equal(s.companies[0].fy, 2025);
    assert.equal(s.companies[0].charge, 9474);
    assert.equal(s.companies[1].opening, 90526);
    assert.equal(s.itBlockCode, 'COMPUTERS');
    // Income Tax illustration: 1 Oct 2025 is 182 days in use, so the full 40% rate.
    assert.equal(s.incomeTax[0].charge, 40000);
  }));

  const charge2025 = async (user: any, name: string) =>
    (await service.assets(req(user), { fy: 2025, book: 'COMPANIES', page: 1, search: TAG })).items
      .find((r: any) => r.id === ids[name]) as any;

  it('closing locks the year', () => inRollback(async () => {
    await service.closeYear(req(users.finance), 'COMPANIES', 2025, { reason: 'Audited' });
    const [row] = await db.query(
      `SELECT depreciation_charge::float8 AS charge FROM depreciation_schedules WHERE asset_id=$1 AND financial_year_start=2025`,
      [ids.ok]);
    assert.equal(row.charge, 9474);
    await db.query(`UPDATE assets SET purchase_cost=200000, residual_value=10000 WHERE id=$1`, [ids.ok]);
    const ok = await charge2025(users.finance, 'ok');
    assert.equal(ok.charge, 9474);
    assert.equal(ok.source, 'STORED');
    // An asset that was blocked when the year closed is not recalculated into it later.
    await db.query(`UPDATE assets SET purchase_cost=10000 WHERE id=$1`, [ids.nocost]);
    const late = await charge2025(users.finance, 'nocost');
    assert.equal(late.charge, 0);
    assert.ok(late.gaps.includes('NOT_IN_CLOSED_YEAR'));
    // The old Run button cannot write into a closed year.
    await assert.rejects(new DepreciationService(db).run({ user: users.admin } as any,
      { financialYearStart: 2025, method: 'WDV' }), ConflictException);
    await assert.rejects(service.closeYear(req(users.finance), 'COMPANIES', 2025, { reason: 'again' }), ConflictException);
  }));

  it('only super admin reopens', () => inRollback(async () => {
    await service.closeYear(req(users.finance), 'COMPANIES', 2025, { reason: 'Audited' });
    await assert.rejects(service.reopenYear(req(users.finance), 'COMPANIES', 2025, { reason: 'fix' }), ForbiddenException);
    await service.reopenYear(req(users.admin), 'COMPANIES', 2025, { reason: 'Auditor asked for a correction' });
    assert.equal((await service.summary(req(users.finance), { fy: 2025, search: TAG })).status.COMPANIES, 'OPEN');
  }));

  it('cannot skip a year', () => inRollback(async () => {
    await assert.rejects(service.closeYear(req(users.finance), 'COMPANIES', 2026, { reason: 'x' }), ConflictException);
  }));

  it('executive is read-only', () => inRollback(async () => {
    for (const u of [users.exec]) {
      assert.ok((await service.settings(req(u))).itBlocks.length >= 8);
      await assert.rejects(service.updateItBlock(req(u, 1), 'PLANT_MACHINERY',
        { label: 'P&M', ratePercent: 15, active: true, reason: 'x' }), ForbiddenException);
      await assert.rejects(service.setOpening(req(u), 'COMPUTERS', { openingWdv: 1, reason: 'x' }), ForbiddenException);
      await assert.rejects(service.closeYear(req(u), 'COMPANIES', 2025, { reason: 'x' }), ForbiddenException);
      await assert.rejects(service.confirm(req(u), 'IT_RATES', {}), ForbiddenException);
    }
  }));

  it('settings are versioned and audited', () => inRollback(async () => {
    const block = (await service.settings(req(users.finance))).itBlocks.find((b) => b.code === 'PLANT_MACHINERY')!;
    await assert.rejects(service.updateItBlock(req(users.finance, block.version + 50), 'PLANT_MACHINERY',
      { label: block.label, ratePercent: 15, active: true, reason: 'x' }), HttpException);
    const after = await service.updateItBlock(req(users.finance, block.version), 'PLANT_MACHINERY',
      { label: block.label, ratePercent: 20, active: true, reason: 'Finance confirmed 20% for test' });
    assert.equal(after.ratePercent, 20);
    const [audit] = await db.query(
      `SELECT changes FROM audit_events WHERE entity_type='finance_books' AND action='IT_BLOCK_UPDATED' AND actor_id=$1`,
      [users.finance.id]);
    assert.equal(audit.changes.reason, 'Finance confirmed 20% for test');
    const cls = await service.upsertClass(req(users.finance), { categoryCode: 'IT Hardware', assetType: 'Tablet',
      scheduleIIEntry: 'Computers, end-user devices', usefulLifeYears: 3, residualPercent: 5, calculationType: 'WDV',
      reason: 'Tablets like laptops' });
    assert.equal(cls.usefulLifeYears, 3);
    const map = await service.upsertMapping(req(users.finance), { categoryCode: 'IT Hardware', assetType: 'Tablet',
      blockCode: 'COMPUTERS', reason: 'Tablets are computers' });
    await service.deleteMapping(req(users.finance, map.version), map.id, { reason: 'Not needed' });
    await service.confirm(req(users.finance), 'IT_RATES', { note: 'Checked with CA' });
    assert.ok((await service.settings(req(users.finance))).confirmations.find((c) => c.item === 'IT_RATES')!.confirmedAt);
  }));

  it('Income Tax closing needs every opening entry, then stores the blocks', () => inRollback(async () => {
    await assert.rejects(service.closeYear(req(users.finance), 'INCOME_TAX', 2025, { reason: 'x' }), /opening/i);
    for (const b of (await service.settings(req(users.finance))).itBlocks)
      if (b.code !== 'COMPUTERS') await service.setOpening(req(users.finance), b.code, { openingWdv: 0, reason: 'From return' });
    await service.closeYear(req(users.finance), 'INCOME_TAX', 2025, { reason: 'Return filed' });
    const [row] = await db.query(
      `SELECT source, opening_wdv::float8 AS opening, depreciation FROM it_block_years
        WHERE block_code='COMPUTERS' AND financial_year_start=2025`);
    assert.equal(row.source, 'OPENING_ENTRY');
    assert.equal(row.opening, 100000);
    assert.notEqual(row.depreciation, null);
    await assert.rejects(service.setOpening(req(users.finance), 'COMPUTERS', { openingWdv: 5, reason: 'x' }), ConflictException);
  }));

  it('export returns every sheet', () => inRollback(async () => {
    const x = await service.exportData(req(users.finance), { fy: 2025, search: TAG });
    for (const k of ['generatedAt', 'fy', 'status', 'summary', 'companies', 'incomeTax', 'blocks', 'gaps', 'settings'])
      assert.ok(k in x, k);
    assert.ok(x.companies.some((r: any) => r.id === ids.ok));
    assert.ok(x.gaps.some((r: any) => r.id === ids.nocost));
    assert.ok(x.blocks.some((b) => b.blockCode === 'COMPUTERS'));
  }));

  // ----- Review fixes -----

  it('review: a cost-hidden role cannot single out an asset through the summary', () => inRollback(async () => {
    await db.query(
      `INSERT INTO role_field_permissions(role_code,field_name,can_view,can_edit) VALUES('EXECUTIVE','purchaseCost',false,false)
       ON CONFLICT (role_code, field_name) DO UPDATE SET can_view=false, can_edit=false`);
    await others();
    const searched = await service.summary(req(users.exec), { fy: 2025, search: TAG });
    assert.notEqual(searched.companies.assets, 1, 'search is ignored for roles that cannot see cost');
    await db.query(`INSERT INTO reference_values(kind,code,label,active) VALUES('CATEGORY',$1,$1,true)`, [`${TAG} cat`]);
    await make('lonely', { cost: 70000, purchased: '2025-06-01', category: `${TAG} cat` });
    const tiny = await service.summary(req(users.exec), { fy: 2025, category: `${TAG} cat` });
    assert.equal(tiny.companies.assets, 1);
    assert.equal(tiny.companies.cost, null);
    assert.equal(tiny.companies.charge, null);
    assert.ok(tiny.byCategory.every((b) => b.cost === null));
    const finance = await service.summary(req(users.finance), { fy: 2025, category: `${TAG} cat` });
    assert.equal(finance.companies.cost, 70000);
  }));

  it('review: editing, fixing or removing assets after closing does not move the closed totals', () => inRollback(async () => {
    const before = await service.summary(req(users.finance), { fy: 2025, search: TAG });
    await service.closeYear(req(users.finance), 'COMPANIES', 2025, { reason: 'Audited' });
    await db.query(`UPDATE assets SET purchase_cost=200000, residual_value=10000 WHERE id=$1`, [ids.ok]);
    await db.query(`UPDATE assets SET purchase_cost=10000 WHERE id=$1`, [ids.nocost]);
    const s = await service.summary(req(users.finance), { fy: 2025, search: TAG });
    assert.equal(s.companies.cost, before.companies.cost);
    assert.equal(s.companies.accumulated, before.companies.accumulated);
    assert.equal(s.companies.opening, before.companies.opening);
    assert.equal(s.notIncluded.COMPANIES.count, 2);
    await db.query(`UPDATE assets SET removed_at=now() WHERE id=$1`, [ids.ok]);
    const removed = await service.summary(req(users.finance), { fy: 2025, search: TAG });
    assert.equal(removed.companies.assets, 1);
    assert.equal(removed.companies.charge, 9474);
  }));

  it('review: land and fully written-off assets are stored when a year closes', () => inRollback(async () => {
    await make('land', { cost: 500000, purchased: '2024-06-01', method: 'NO_DEPRECIATION' });
    await service.closeYear(req(users.finance), 'COMPANIES', 2025, { reason: 'Audited' });
    const land = await charge2025(users.finance, 'land');
    assert.equal(land.source, 'STORED');
    assert.equal(land.gaps.includes('NOT_IN_CLOSED_YEAR'), false);
    assert.equal(land.bookValue, 500000);
  }));

  it('review: a year cannot be closed before it ends', () => inRollback(async () => {
    await service.closeYear(req(users.finance), 'COMPANIES', 2025, { reason: 'Audited' });
    await assert.rejects(service.closeYear(req(users.finance), 'COMPANIES', 2026, { reason: 'early' }), /not over/i);
  }));

  it('review: a reopened year is worked out again', () => inRollback(async () => {
    await service.closeYear(req(users.finance), 'COMPANIES', 2025, { reason: 'Audited' });
    await service.reopenYear(req(users.admin), 'COMPANIES', 2025, { reason: 'Correction' });
    await db.query(`UPDATE assets SET purchase_cost=200000, residual_value=10000 WHERE id=$1`, [ids.ok]);
    const ok = await charge2025(users.finance, 'ok');
    assert.equal(ok.source, 'LIVE');
    assert.equal(ok.charge, 18948); // (200000 − 10000) ÷ 5 × 182/365
  }));

  it('review: a disposal with no sale price is flagged on the block and stops Income Tax closing', () => inRollback(async () => {
    await make('sold', { cost: 30000, purchased: '2024-05-01' });
    await db.query(`UPDATE assets SET status='Disposed', disposal_date='2025-08-01', disposal_reference='scrap' WHERE id=$1`,
      [ids.sold]);
    const computers = (await service.itBlocks(req(users.finance), 2025)).items.find((b) => b.blockCode === 'COMPUTERS')!;
    assert.ok((computers.proceedsMissing ?? 0) >= 1);
    for (const b of (await service.settings(req(users.finance))).itBlocks)
      if (b.code !== 'COMPUTERS') await service.setOpening(req(users.finance), b.code, { openingWdv: 0, reason: 'From return' });
    await assert.rejects(service.closeYear(req(users.finance), 'INCOME_TAX', 2025, { reason: 'x' }), /sale/i);
  }));
});