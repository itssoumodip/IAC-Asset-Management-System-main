import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assetGaps,
  chargeByYear,
  companiesRow,
  companiesSchedule,
  daysInServiceInFy,
  itBlockYear,
  itNotional,
  matchClass,
  resolveItBlock,
  wdvRateFromLife,
  type CompaniesClass,
  type FinanceAsset,
} from '../src/finance-books';

const asset = (over: Partial<FinanceAsset> = {}): FinanceAsset => ({
  id: 'a1', assetCode: 'IT-1', description: 'Test', category: 'Office Equipment', assetType: 'Printer',
  teamId: 't1', teamName: 'IT', locationId: null, locationName: null, status: 'In Use',
  cost: 100000, putToUse: '2025-10-01', disposalDate: null, disposalProceeds: null, hasInvoice: true,
  ownCalculationType: null, ownRatePercent: null, ownLifeYears: null, ownResidual: null,
  itBlockCode: null, stored: [], ...over,
});
const opts = { today: '2026-12-07', nearingEndYears: 1, closed: false };
const office: CompaniesClass = { categoryCode: 'Office Equipment', assetType: null, scheduleIIEntry: 'Office equipment',
  usefulLifeYears: 5, residualPercent: 5, calculationType: 'WDV' };
const pm = (over: Partial<Parameters<typeof itBlockYear>[0]> = {}) =>
  itBlockYear({ blockCode: 'PLANT_MACHINERY', ratePercent: 15, fy: 2025, opening: 0, additions: [], saleProceeds: 0,
    remainingAssets: 5, ...over });

test('IT block worked example', () => {
  const y = pm({
    opening: 100000, saleProceeds: 10000,
    additions: [{ cost: 50000, putToUse: '2025-06-10' }, { cost: 40000, putToUse: '2025-12-15' }],
  });
  assert.equal(y.additionsFull, 50000);
  assert.equal(y.additionsHalf, 40000);
  assert.equal(y.depreciation, 24000);
  assert.equal(y.closing, 156000);
  assert.equal(y.possibleGain, 0);
  assert.equal(y.ceased, false);
});

test('180-day edge', () => {
  assert.equal(daysInServiceInFy(2025, '2025-10-03', null), 180);
  assert.equal(daysInServiceInFy(2025, '2025-10-04', null), 179);
  assert.equal(pm({ additions: [{ cost: 10000, putToUse: '2025-10-03' }] }).depreciation, 1500);
  assert.equal(pm({ additions: [{ cost: 10000, putToUse: '2025-10-04' }] }).depreciation, 750);
});

test('block going negative', () => {
  const y = pm({ opening: 10000, saleProceeds: 25000 });
  assert.equal(y.depreciation, 0);
  assert.equal(y.closing, 0);
  assert.equal(y.possibleGain, 15000);
});

test('block ceased', () => {
  const y = pm({ opening: 5000, saleProceeds: 2000, remainingAssets: 0 });
  assert.equal(y.ceased, true);
  assert.equal(y.depreciation, 0);
  assert.equal(y.closing, 0);
});

test('Schedule II SLM part year', () => {
  const row = companiesRow(asset({ ownResidual: 5000, ownLifeYears: 5, ownCalculationType: 'SLM' }), office, 2025, opts)!;
  assert.equal(row.charge, 9474);
  assert.equal(row.closing, 90526);
  assert.equal(row.accumulated, 9474);
  assert.equal(row.source, 'LIVE');
});

test('WDV rate from life', () => {
  assert.equal(wdvRateFromLife(3, 5), 63.16);
  assert.equal(wdvRateFromLife(5, 5), 45.07);
  assert.equal(wdvRateFromLife(8, 5), 31.23);
  assert.equal(wdvRateFromLife(15, 5), 18.1);
});

test('stored row wins', () => {
  const a = asset({ ownCalculationType: 'WDV', ownRatePercent: 63.16, cost: 121000, putToUse: '2021-06-01',
    stored: [{ fy: 2025, opening: 2437, charge: 1539, closing: 898 }] });
  const rows = companiesSchedule(a, office, 2026);
  const y25 = rows.find((r) => r.fy === 2025)!;
  const y26 = rows.find((r) => r.fy === 2026)!;
  assert.equal(y25.source, 'STORED');
  assert.equal(y25.charge, 1539);
  assert.equal(y26.source, 'LIVE');
  assert.equal(y26.opening, 898);
  assert.equal(y26.charge, 567);
});

test('closed year without stored row', () => {
  const row = companiesRow(asset({ ownLifeYears: 5 }), office, 2025, { ...opts, closed: true })!;
  assert.equal(row.charge, 0);
  assert.equal(row.closing, row.opening);
  assert.ok(row.gaps.includes('NOT_IN_CLOSED_YEAR'));
});

test('disposal mid-year', () => {
  const a = asset({ cost: 36500, ownResidual: 0, ownLifeYears: 10, ownCalculationType: 'SLM',
    putToUse: '2020-04-01', disposalDate: '2025-06-30', disposalProceeds: 1000 });
  assert.equal(daysInServiceInFy(2025, a.putToUse, a.disposalDate), 91);
  const row = companiesRow(a, office, 2025, opts)!;
  assert.equal(row.opening, 18250);
  assert.equal(row.charge, 910);
});

test('not in service', () => {
  assert.equal(companiesRow(asset({ putToUse: '2026-06-01' }), office, 2025, opts), null);
  assert.equal(companiesRow(asset({ putToUse: '2020-06-01', disposalDate: '2024-12-01' }), office, 2025, opts), null);
});

test('bad legacy data', () => {
  const it3: CompaniesClass = { ...office, usefulLifeYears: 3 };
  assert.equal(companiesRow(asset({ ownLifeYears: 0 }), it3, 2025, opts)!.lifeYears, 3);
  const over = companiesRow(asset({ ownResidual: 200000 }), office, 2025, opts)!;
  assert.equal(over.residual, 100000);
  assert.equal(over.charge, 0);
});

test('gaps', () => {
  assert.ok(assetGaps(asset({ cost: null }), office, 'PLANT_MACHINERY', 2025).includes('NO_COST'));
  assert.ok(assetGaps(asset({ putToUse: null }), office, 'PLANT_MACHINERY', 2025).includes('NO_DATE'));
  assert.ok(assetGaps(asset({ putToUse: '2020-04-01', disposalDate: '2025-08-01' }), office, 'PLANT_MACHINERY', 2025)
    .includes('NO_SALE_PROCEEDS'));
  assert.ok(assetGaps(asset(), office, null, 2025).includes('NO_IT_BLOCK'));
  assert.ok(assetGaps(asset({ hasInvoice: false }), office, 'PLANT_MACHINERY', 2025).includes('NO_INVOICE'));
    assert.ok(assetGaps(asset({ ownResidual: 6000 }), office, 'PLANT_MACHINERY', 2025).includes('RESIDUAL_OVER_5'));
    // Land is not depreciated, so a salvage value is not missing.
    assert.ok(!assetGaps(asset({ ownResidual: null, ownCalculationType: 'NONE' }), office, 'LAND', 2025).includes('DEFAULT_RESIDUAL'));
  const clean = assetGaps(asset({ ownResidual: 5000, ownLifeYears: 5 }), office, 'PLANT_MACHINERY', 2025);
  assert.deepEqual(clean, []);
});

test('life used/left', () => {
  const a = asset({ putToUse: '2023-04-01', ownLifeYears: 3 });
  const r3 = companiesRow(a, office, 2025, opts)!;
  assert.equal(r3.lifeUsed, 3);
  assert.equal(r3.lifeLeft, 0);
  assert.equal(r3.fullyDepreciated, true);
  const r5 = companiesRow({ ...a, ownLifeYears: 5 }, office, 2025, opts)!;
  assert.equal(r5.lifeLeft, 2);
  assert.equal(r5.nearingEnd, false);
  assert.equal(companiesRow({ ...a, ownLifeYears: 5 }, office, 2025, { ...opts, nearingEndYears: 2 })!.nearingEnd, true);
});

test('class and block matching prefer the subcategory, and the asset override wins', () => {
  const laptop: CompaniesClass = { ...office, categoryCode: 'IT Hardware', assetType: 'Laptop', usefulLifeYears: 3 };
  const hw: CompaniesClass = { ...office, categoryCode: 'IT Hardware', assetType: null, usefulLifeYears: 6 };
  assert.equal(matchClass(asset({ category: 'IT Hardware', assetType: 'Laptop' }), [hw, laptop]), laptop);
  assert.equal(matchClass(asset({ category: 'IT Hardware', assetType: 'Server' }), [hw, laptop]), hw);
  const maps = [{ categoryCode: 'Land & Building', assetType: null, blockCode: 'BUILDING' },
    { categoryCode: 'Land & Building', assetType: 'Land', blockCode: 'NO_DEPRECIATION' }];
  assert.equal(resolveItBlock(asset({ category: 'Land & Building', assetType: 'Land' }), maps), 'NO_DEPRECIATION');
  assert.equal(resolveItBlock(asset({ category: 'Land & Building', assetType: 'Hall' }), maps), 'BUILDING');
  assert.equal(resolveItBlock(asset({ category: 'Land & Building', itBlockCode: 'BUILDING_RES' }), maps), 'BUILDING_RES');
  assert.equal(resolveItBlock(asset({ category: 'Nothing' }), maps), null);
});

test('illustrative IT WDV per asset uses half rate in a short first year', () => {
  const rows = itNotional(asset({ cost: 40000, putToUse: '2025-12-15' }), 15, 2026);
  assert.deepEqual(rows, [
    { fy: 2025, opening: 40000, charge: 3000, closing: 37000 },
    { fy: 2026, opening: 37000, charge: 5550, closing: 31450 },
  ]);
});

test('review: a closed year with no stored row carries forward without a charge', () => {
  const a = asset({ ownLifeYears: 5, ownResidual: 5000, ownCalculationType: 'SLM', putToUse: '2025-10-01' });
  const rows = companiesSchedule(a, office, 2026, new Set([2025]));
  assert.equal(rows[0].charge, 0);
  assert.equal(rows[0].closing, 100000);
  assert.equal(rows[1].opening, 100000);
});

test('review: a closed year uses the stored row whatever the asset says now', () => {
  const a = asset({ cost: 200000, putToUse: '2025-10-01', disposalDate: '2025-01-01',
    stored: [{ fy: 2025, opening: 100000, charge: 9474, closing: 90526, purchaseCost: 100000, accumulated: 9474, source: 'CLOSING' }] });
  const row = companiesRow(a, office, 2025, { ...opts, closed: true })!;
  assert.equal(row.cost, 100000);
  assert.equal(row.accumulated, 9474);
  assert.equal(row.charge, 9474);
  assert.equal(row.source, 'STORED');
  const blocked = companiesRow(asset({ cost: null, stored: a.stored }), office, 2025, { ...opts, closed: true })!;
  assert.equal(blocked.charge, 9474);
  assert.deepEqual(blocked.gaps.filter((g) => g === 'NO_COST' || g === 'NOT_IN_CLOSED_YEAR'), []);
});

test('review: rows written by closing are recalculated once the year is open again', () => {
  const a = asset({ ownLifeYears: 5, ownResidual: 5000, ownCalculationType: 'SLM',
    stored: [{ fy: 2025, opening: 100000, charge: 1, closing: 99999, source: 'CLOSING' }] });
  const row = companiesRow(a, office, 2025, opts)!;
  assert.equal(row.source, 'LIVE');
  assert.equal(row.charge, 9474);
  const imported = companiesRow({ ...a, stored: [{ ...a.stored[0], source: 'IMPORTED' }] }, office, 2025, opts)!;
  assert.equal(imported.charge, 1);
});

test('review: a block that never had register assets depreciates its opening', () => {
  const y = pm({ opening: 100000, remainingAssets: 0, everHadAssets: false });
  assert.equal(y.ceased, false);
  assert.equal(y.depreciation, 15000);
  assert.equal(y.closing, 85000);
});

test('charge by year: past, current and projected years, assets summed', () => {
  const slm = asset({ ownResidual: 5000, ownLifeYears: 5, ownCalculationType: 'SLM' });
  const one = companiesSchedule(slm, office, 2029);
  const years = chargeByYear([one, one], 2025, 2029, 2026);
  assert.deepEqual(years.map((y) => y.fy), [2025, 2026, 2027, 2028, 2029]);
  assert.equal(years[0].charge, 2 * 9474);
  assert.equal(years[1].charge, 2 * 19000);
  assert.deepEqual(years.map((y) => y.projected), [false, false, true, true, true]);
  // Nothing is charged past the asset's life (cost 100000, residual 5000, 5 years from Oct 2025).
  assert.equal(years.reduce((s, y) => s + y.charge, 0), 2 * one.reduce((s, r) => s + r.charge, 0));
  assert.deepEqual(chargeByYear([], 2025, 2026, 2026).map((y) => y.charge), [0, 0]);
});
