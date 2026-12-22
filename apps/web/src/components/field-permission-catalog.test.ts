import { describe, expect, it } from 'vitest';
import {
  EDITABLE_ROLES,
  ITEMS,
  PAGE_SECTIONS,
  PORTAL_PAGES,
  SETTINGS,
  SETTING_BY_KEY,
  accessOf,
  changeBatches,
  flagsOf,
  pagesFor,
  sectionFor,
} from './field-permission-catalog';

// The names saved in role_field_permissions before the redesign. They must not change, or saved
// settings would stop applying (the API reads them by name: role-field.ts and page-fields.ts).
const SAVED_NAMES = [
  'category', 'assetType', 'description', 'manufacturer', 'model', 'serialNumber', 'barcode',
  'departmentId', 'locationId', 'owningTeamId', 'status', 'condition', 'riskLevel',
  'dataWipeRequired', 'remarks', 'commentType', 'warrantyExpiry', 'amcApplies', 'amcExpiry',
  'lastLabelPrintedAt', 'purchaseDate', 'purchaseCost', 'currency', 'residualValue', 'disposalProceeds',
  'depreciationMethod', 'usefulLifeYears', 'invoiceNumber', 'supplier', 'insurancePolicyNumber',
  'insuranceExpiry', 'lastAuditDate', 'nextAuditDate', 'assetOwner', 'financePending',
  'financeStatus', 'financeRejectionReason',
  ...['vendor', 'plan', 'cost', 'billingCycle', 'renewal', 'seats', 'people', 'department',
    'responsible', 'accountEmail', 'login', 'paymentMethod', 'website', 'notes'].map((f) => `subscription_${f}`),
  ...['contactPerson', 'phone', 'email', 'address', 'website', 'services', 'gstin', 'score', 'notes',
    'referencePeople', 'assets', 'subscriptions'].map((f) => `vendor_${f}`),
  ...['email', 'employeeCode', 'designation', 'department', 'manager', 'assets', 'subscriptions',
    'tickets'].map((f) => `person_${f}`),
];

describe('field permission catalog', () => {
  it('keeps exactly the saved setting names', () => {
    expect(SETTINGS.map((s) => s.key).sort()).toEqual([...SAVED_NAMES].sort());
    expect(new Set(SETTINGS.map((s) => s.key)).size).toBe(SETTINGS.length);
  });

  it('never offers Asset ID, which screens need', () => {
    expect(SETTING_BY_KEY.has('assetCode')).toBe(false);
  });

  it('puts every setting on at least one page and only known settings on pages', () => {
    for (const setting of SETTINGS) expect(pagesFor(setting.key).length, setting.key).toBeGreaterThan(0);
    for (const page of PORTAL_PAGES)
      for (const key of page.settings) expect(SETTING_BY_KEY.has(key), `${page.key}:${key}`).toBe(true);
  });

  it('lists every sidebar page, grouped like the sidebar', () => {
    expect(PAGE_SECTIONS).toEqual([
      'Workspace', 'Assets', 'Inventory & store', 'Maintenance & audit', 'Finance & reports', 'Administration',
    ]);
    expect(PORTAL_PAGES.map((p) => p.title)).toEqual([
      'Dashboard', 'My assets', 'My subscriptions', 'Requests', 'Support',
      'Asset catalog', 'Subscriptions', 'People', 'Vendors', 'Approvals', 'Transfers', 'Print labels',
      'Inventory', 'Store', 'Locations',
      'Maintenance', 'Verification', 'Warranty & AMC', 'Insurance',
      'Finance review', 'Management report', 'Depreciation', 'Depreciation settings', 'Procurement',
      'People & access', 'Directory & Zoho', 'Teams', 'Categories', 'Field permissions', 'Import review',
      'Announcements', 'Emails', 'Audit trail',
    ]);
    expect(new Set(PORTAL_PAGES.map((p) => p.key)).size).toBe(PORTAL_PAGES.length);
  });

  it('never shows a subscription login on My subscriptions as a setting (people always see theirs)', () => {
    const mine = PORTAL_PAGES.find((p) => p.key === 'my-subscriptions')!;
    expect(mine.settings).not.toContain('subscription_login');
  });

  it('shows Purchase cost on the pages that display it', () => {
    const pages = pagesFor('purchaseCost').map((p) => p.title);
    expect(pages).toEqual(
      expect.arrayContaining(['Asset catalog', 'Finance review', 'Depreciation', 'Insurance', 'Store']),
    );
  });

  it('groups the same thing across pages under one item', () => {
    const cost = ITEMS.find((i) => i.id === 'cost');
    expect(cost?.settings.map((s) => s.key)).toEqual(['purchaseCost', 'currency', 'disposalProceeds', 'subscription_cost']);
    const serial = ITEMS.find((i) => i.label === 'Serial number');
    expect(serial?.settings.map((s) => s.key)).toEqual(['serialNumber']);
    expect(ITEMS.flatMap((i) => i.settings).length).toBe(SETTINGS.length);
  });

  it('groups asset fields apart on non-asset pages', () => {
    const people = PORTAL_PAGES.find((p) => p.key === 'people')!;
    expect(sectionFor(SETTING_BY_KEY.get('serialNumber')!, people)).toBe('Assets shown on this page');
    expect(sectionFor(SETTING_BY_KEY.get('person_email')!, people)).toBe('Person details');
    const catalog = PORTAL_PAGES.find((p) => p.key === 'catalog')!;
    expect(sectionFor(SETTING_BY_KEY.get('serialNumber')!, catalog)).toBe('What it is');
  });

  it('does not list Super Admin as a role to limit', () => {
    expect(EDITABLE_ROLES).not.toContain('SUPER_ADMIN');
    expect(EDITABLE_ROLES).toHaveLength(10);
  });
});

describe('access levels', () => {
  it('treats no saved row as allowed', () => {
    expect(accessOf(undefined)).toBe('edit');
    expect(accessOf(undefined, true)).toBe('view');
  });

  it('reads saved flags', () => {
    expect(accessOf({ canView: false, canEdit: false })).toBe('hidden');
    expect(accessOf({ canView: false, canEdit: true })).toBe('hidden');
    expect(accessOf({ canView: true, canEdit: false })).toBe('view');
    expect(accessOf({ canView: true, canEdit: true })).toBe('edit');
    expect(accessOf({ canView: true, canEdit: false }, true)).toBe('view');
  });

  it('turns a choice into flags that never allow editing without seeing', () => {
    expect(flagsOf('hidden')).toEqual({ canView: false, canEdit: false });
    expect(flagsOf('view')).toEqual({ canView: true, canEdit: false });
    expect(flagsOf('edit')).toEqual({ canView: true, canEdit: true });
    expect(flagsOf('view', true)).toEqual({ canView: true, canEdit: true });
  });

  it('sends only changed cells, in batches the API accepts', () => {
    const [batch] = changeBatches({
      'INSURER|supplier': 'hidden',
      'FINANCE|purchaseCost': 'view',
      'EMPLOYEE|person_email': 'view',
    });
    expect(batch).toEqual([
      { roleCode: 'INSURER', fieldName: 'supplier', canView: false, canEdit: false },
      { roleCode: 'FINANCE', fieldName: 'purchaseCost', canView: true, canEdit: false },
      { roleCode: 'EMPLOYEE', fieldName: 'person_email', canView: true, canEdit: true },
    ]);
    const many = Object.fromEntries(
      Array.from({ length: 501 }, (_, i) => [`FINANCE|f${i}`, 'hidden' as const]),
    );
    expect(changeBatches(many).map((b) => b.length)).toEqual([500, 1]);
    expect(changeBatches({})).toEqual([]);
  });
});
