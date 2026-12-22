import { describe, expect, it } from 'vitest';
import {
  GAP_HELP,
  GAP_LABELS,
  currentFy,
  depreciationYearColumns,
  dashboardFy,
  exportSheets,
  sliceItems,
  financeQuery,
  fyLabel,
  fyOptions,
  notIncludedLine,
  validateLife,
  validateRate,
  wdvRateFromLife,
  type ExportData, closeYearWait } from './finance-dashboard';

describe('financial years', () => {
  it('runs 1 April to 31 March', () => {
    expect(currentFy(new Date('2026-03-31T12:00:00+05:30'))).toBe(2025);
    expect(currentFy(new Date('2026-04-01T12:00:00+05:30'))).toBe(2026);
  });
  it('labels and lists years, newest first, from the first year kept', () => {
    expect(fyLabel(2025)).toBe('FY 2025-26');
    expect(fyLabel(2099)).toBe('FY 2099-00');
    expect(fyOptions(new Date('2026-12-07'))).toEqual([2026, 2025]);
  });
});

describe('financeQuery', () => {
  it('leaves out empty filters', () => {
    expect(financeQuery({ fy: 2025, teamId: '', category: 'Furniture' })).toBe('?fy=2025&category=Furniture');
    expect(financeQuery({ fy: 2025, book: 'INCOME_TAX', page: 2 })).toBe('?fy=2025&book=INCOME_TAX&page=2');
  });
});

describe('gap wording', () => {
  it('says nothing when nothing is left out', () => {
    expect(notIncludedLine({ count: 0, cost: 0 })).toBe('');
  });
  it('names the cost and assets left out', () => {
    const line = notIncludedLine({ count: 3, cost: 123456 });
    expect(line).toContain('₹1,23,456');
    expect(line).toContain('3 assets');
    expect(notIncludedLine({ count: 1, cost: 0 })).toContain('(1 asset)');
  });
  it('has a label for every gap', () => {
    for (const gap of ['NO_COST', 'NO_DATE', 'NO_SALE_PROCEEDS', 'NO_IT_BLOCK', 'NO_INVOICE', 'DEFAULT_LIFE',
      'DEFAULT_RESIDUAL', 'RESIDUAL_OVER_5', 'NOT_IN_CLOSED_YEAR'])
      expect(GAP_LABELS[gap] && GAP_HELP[gap].problem && GAP_HELP[gap].solution).toBeTruthy();
  });
});

describe('settings checks', () => {
  it('validates rates and lives', () => {
    expect(validateRate('15')).toBeNull();
    expect(validateRate('101')).not.toBeNull();
    expect(validateRate('12.345')).not.toBeNull();
    expect(validateRate('')).not.toBeNull();
    expect(validateLife('0')).not.toBeNull();
    expect(validateLife('')).toBeNull();
    expect(validateLife('60')).toBeNull();
    expect(validateLife('101')).not.toBeNull();
  });
  it('works out the WDV rate from life and salvage', () => {
    expect(wdvRateFromLife(3, 5)).toBe(63.16);
    expect(wdvRateFromLife(10, 5)).toBe(25.89);
  });
});

describe('exportSheets', () => {
  const row = {
    id: 'a', assetCode: 'IT-1', description: 'Laptop', category: 'IT Hardware', assetType: 'Laptop', teamName: 'IT',
    locationName: null, status: 'In Use', putToUse: '2025-10-01', disposalDate: null, purchaseCost: 100000,
    residualValue: 5000, usefulLifeYears: 5, lifeUsed: 1.2, lifeLeft: 3.8, depreciationMethod: 'SLM', ratePercent: 20,
    opening: 100000, charge: 9474, accumulated: 9474, bookValue: 90526, source: 'LIVE', gaps: ['NO_INVOICE'],
    itBlockCode: 'COMPUTERS', scheduleIIEntry: 'Computers, end-user devices',
  };
  const data: ExportData = {
    generatedAt: '2026-12-07T10:00:00Z', fy: 2025, status: { COMPANIES: 'OPEN', INCOME_TAX: 'CLOSED' },
    summary: {
      companies: { cost: 100000, opening: 100000, charge: 9474, accumulated: 9474, bookValue: 90526, fullyDepreciated: 0,
        nearingEnd: 0, assets: 1 },
      incomeTax: { opening: 0, additions: 100000, saleProceeds: 0, charge: 40000, bookValue: 60000, possibleGain: 0 },
      notIncluded: { COMPANIES: { count: 0, cost: 0 }, INCOME_TAX: { count: 0, cost: 0 } },
    },
    companies: [row], incomeTax: [{ ...row, ratePercent: 40, charge: 40000, bookValue: 60000 }], gaps: [row],
    blocks: [{ blockCode: 'COMPUTERS', label: 'Computers', fy: 2025, ratePercent: 40, opening: 0, additionsFull: 100000,
      additionsHalf: 0, saleProceeds: 0, depreciation: 40000, closing: 60000, possibleGain: 0, openingMissing: true,
      ceased: false, source: 'LIVE' }],
    settings: { itBlocks: [{ code: 'COMPUTERS', label: 'Computers', ratePercent: 40 }],
      classes: [{ categoryCode: 'IT Hardware', assetType: null, scheduleIIEntry: 'Computers', usefulLifeYears: 3,
        residualPercent: 5, calculationType: 'WDV' }],
      confirmations: [{ item: 'IT_RATES', confirmedAt: null }] },
  };
  it('gives the auditors their five sheets in order, each row as wide as its header', () => {
    const sheets = exportSheets(data);
    expect(sheets.map((s) => s.name)).toEqual(
      ['Summary', 'Schedule II', 'Income Tax blocks', 'Missing data', 'Settings used']);
    const s2 = sheets[1];
    expect(s2.headers.slice(0, 11)).toEqual(['Asset code', 'Description', 'Category', 'Team', 'Location', 'Put to use',
      'Cost', 'Salvage', 'Life (yrs)', 'Life used', 'Life left']);
    for (const s of sheets) for (const r of s.rows) expect(r.length).toBe(s.headers.length);
    expect(s2.rows[0]).toContain(9474);
    expect(sheets[3].rows[0]).toContain('Invoice missing');
    expect(sheets[3].rows[0]).toContain('Attach the invoice file, or enter the invoice number.');
  });
  it('leaves hidden money columns empty instead of failing', () => {
    const { purchaseCost, charge, bookValue, ...masked } = row;
    void purchaseCost; void charge; void bookValue;
    const sheets = exportSheets({ ...data, companies: [masked as any] });
    expect(sheets[1].rows[0][6]).toBeNull();
  });
});

describe('depreciation charts', () => {
  it('turns the yearly charge into columns, marking projections and the chosen year', () => {
    const cols = depreciationYearColumns(
      [
        { fy: 2025, charge: 9474, projected: false },
        { fy: 2026, charge: 19000, projected: false },
        { fy: 2027, charge: 19000, projected: true },
      ],
      2026,
    );
    expect(cols.map((c) => c.label)).toEqual(['2025-26', '2026-27', '2027-28 (est.)']);
    expect(cols.map((c) => c.selected)).toEqual([false, true, false]);
    expect(cols[2].detail).toContain('Projected');
  });
  it('shows no columns when the figures are withheld', () => {
    expect(depreciationYearColumns([{ fy: 2025, charge: null, projected: false }], 2025)).toEqual([]);
  });
  it('keeps only positive, known slices, largest first', () => {
    expect(
      sliceItems([
        { label: 'A', value: 10 },
        { label: 'B', value: null },
        { label: 'C', value: 0 },
        { label: 'D', value: 30 },
      ]),
    ).toEqual([
      { label: 'D', value: 30 },
      { label: 'A', value: 10 },
    ]);
  });
  it('maps the dashboard year picker to a books year', () => {
    const now = new Date('2026-12-14T12:00:00+05:30');
    expect(dashboardFy('', now)).toBe(2026);
    expect(dashboardFy('2023', now)).toBe(2025);
    expect(dashboardFy('2025', now)).toBe(2025);
  });
});

describe('closeYearWait', () => {
  const day = new Date(2026, 11, 22);
  it('says why a year cannot be closed yet, and nothing when it can', () => {
    expect(closeYearWait(2026, 2025, true, day)).toBe('Can be closed from 1 April 2027');
    expect(closeYearWait(2025, 2025, false, day)).toBeNull();
    expect(closeYearWait(2026, 2025, false, new Date(2027, 3, 1))).toBe('Close FY 2025-26 first');
    expect(closeYearWait(2026, 2025, true, new Date(2027, 3, 1))).toBeNull();
  });
});
