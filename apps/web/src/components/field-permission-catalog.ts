/**
 * Plain-language map of the Field permissions settings, for the "By page" and "By item" views.
 *
 * Nothing here changes how permissions work. Each setting is still one saved row per role in
 * `role_field_permissions`, named exactly as before: asset fields by their own name (for example
 * `purchaseCost`) and other pages' fields as `<page>_<field>` (for example `subscription_cost`,
 * see apps/api/src/page-fields.ts). A row with can_view = false hides the field; can_edit = false
 * stops changes. No saved row means allowed. The API hides or locks a field only when every role a
 * person holds has it switched off, and Super Admin is never limited.
 */

export type Access = 'hidden' | 'view' | 'edit';
export type Source = 'asset' | 'subscription' | 'vendor' | 'person';

export interface Setting {
  /** Name saved in role_field_permissions. */
  key: string;
  source: Source;
  /** Section heading inside a page. */
  group: string;
  label: string;
  /** The "thing" this setting belongs to in the By item view; defaults to the key. */
  item: string;
  /** Nothing is edited through this setting, so it is only shown or hidden. */
  viewOnly: boolean;
}

export interface PortalPage {
  key: string;
  title: string;
  /** The sidebar heading the page sits under. */
  section: string;
  /** Settings that change what the page shows; empty when field settings do not apply. */
  settings: string[];
  note?: string;
}

function page(section: string, key: string, title: string, settings: string[], note?: string): PortalPage {
  return { key, title, section, settings, ...(note ? { note } : {}) };
}

export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  EXECUTIVE: 'Executive',
  FINANCE: 'Finance',
  PROCUREMENT: 'Procurement',
  STORE: 'Store',
  TECHNICIAN: 'Technician',
  TEAM_LEAD: 'Team Lead',
  TEAM_MEMBER: 'Team Member',
  EMPLOYEE: 'Employee',
  AUDITOR: 'Auditor',
  INSURER: 'Insurer',
};

/** Roles in the order people think of them. Super Admin is shown apart: it is never limited. */
export const ROLE_GROUPS: { title: string; roles: string[] }[] = [
  { title: 'Management', roles: ['EXECUTIVE', 'FINANCE', 'PROCUREMENT'] },
  { title: 'Operations', roles: ['STORE', 'TECHNICIAN'] },
  { title: 'Teams and staff', roles: ['TEAM_LEAD', 'TEAM_MEMBER', 'EMPLOYEE'] },
  { title: 'Checks and cover', roles: ['AUDITOR', 'INSURER'] },
];
export const EDITABLE_ROLES = ROLE_GROUPS.flatMap((group) => group.roles);

export const ACCESS_LABELS: Record<Access, string> = {
  hidden: 'Hidden',
  view: 'View only',
  edit: 'Can edit',
};

type Def = [key: string, label: string, item?: string, viewOnly?: boolean];
function defs(source: Source, prefix: string, groups: Record<string, Def[]>): Setting[] {
  return Object.entries(groups).flatMap(([group, list]) =>
    list.map(([key, label, item, viewOnly]) => ({
      key: prefix + key,
      source,
      group,
      label,
      item: item ?? key,
      viewOnly: viewOnly ?? false,
    })),
  );
}

// Asset ID is not listed: screens cannot work without it, so it is never hidden.
export const SETTINGS: Setting[] = [
  ...defs('asset', '', {
    'What it is': [
      ['category', 'Category'],
      ['assetType', 'Asset type'],
      ['description', 'Description'],
      ['manufacturer', 'Manufacturer'],
      ['model', 'Model'],
      ['serialNumber', 'Serial number'],
      ['barcode', 'Barcode / QR code'],
    ],
    'Where it is': [
      ['departmentId', 'Department', 'department'],
      ['locationId', 'Location', 'location'],
      ['owningTeamId', 'Owning team', 'team'],
      ['status', 'Status'],
    ],
    Condition: [
      ['condition', 'Condition'],
      ['riskLevel', 'Risk level'],
      ['dataWipeRequired', 'Data wipe needed'],
      ['remarks', 'Remarks', 'notes'],
      ['commentType', 'Comment type'],
    ],
    'Warranty and AMC': [
      ['warrantyExpiry', 'Warranty end date', 'warranty'],
      ['amcApplies', 'Has an AMC', 'amc'],
      ['amcExpiry', 'AMC end date', 'amc'],
      ['lastLabelPrintedAt', 'Label last printed', 'label'],
    ],
    Purchase: [
      ['purchaseDate', 'Purchase date'],
      ['purchaseCost', 'Purchase cost', 'cost'],
      ['currency', 'Currency', 'cost'],
      ['residualValue', 'Value left at end of life', 'depreciation'],
      ['disposalProceeds', 'Sale price received', 'cost'],
      ['depreciationMethod', 'Depreciation method', 'depreciation'],
      ['usefulLifeYears', 'Useful life (years)', 'depreciation'],
      ['invoiceNumber', 'Invoice number', 'invoice'],
      ['supplier', 'Supplier', 'supplier'],
    ],
    Insurance: [
      ['insurancePolicyNumber', 'Insurance policy number', 'insurance'],
      ['insuranceExpiry', 'Insurance end date', 'insurance'],
    ],
    Audit: [
      ['lastAuditDate', 'Last audit date', 'audit'],
      ['nextAuditDate', 'Next audit date', 'audit'],
      ['assetOwner', 'Asset owner', 'responsible'],
      ['financePending', 'Waiting for finance check', 'financeCheck'],
    ],
    'Finance check': [
      ['financeStatus', 'Finance check result', 'financeCheck'],
      ['financeRejectionReason', 'Why finance sent it back', 'financeCheck'],
    ],
  }),
  ...defs('subscription', 'subscription_', {
    Plan: [
      ['vendor', 'Vendor', 'supplier'],
      ['plan', 'Plan'],
      ['cost', 'Cost and spend totals', 'cost'],
      ['billingCycle', 'Billing cycle'],
      ['renewal', 'Start date, renewal date and auto-renew', 'renewal'],
      ['seats', 'Seats'],
    ],
    'Who uses it': [
      ['people', 'People using it', 'people'],
      ['department', 'Department', 'department'],
      ['responsible', 'Responsible person', 'responsible'],
    ],
    Account: [
      ['accountEmail', 'Account email', 'email'],
      ['login', 'Login ID and password (people using it always see their own)', 'login'],
      ['paymentMethod', 'Payment mode / paid by', 'payment'],
      ['website', 'Website', 'website'],
      ['notes', 'Notes', 'notes'],
    ],
  }),
  ...defs('vendor', 'vendor_', {
    Contact: [
      ['contactPerson', 'Contact person'],
      ['phone', 'Phone', 'phone'],
      ['email', 'Email', 'email'],
      ['address', 'Address'],
      ['website', 'Website', 'website'],
    ],
    Details: [
      ['services', 'Services'],
      ['gstin', 'GSTIN'],
      ['score', 'Vendor score'],
      ['notes', 'Notes', 'notes'],
      ['referencePeople', 'Reference people', 'people'],
    ],
    'Linked records': [
      ['assets', 'Assets bought from them (and their value)', 'assets', true],
      ['subscriptions', 'Subscriptions from them', 'subscriptions', true],
    ],
  }),
  ...defs('person', 'person_', {
    'Person details': [
      ['email', 'Email', 'email', true],
      ['employeeCode', 'Employee code', undefined, true],
      ['designation', 'Designation', undefined, true],
      ['department', 'Department', 'department', true],
      ['manager', 'Manager', 'responsible', true],
    ],
    'What they hold': [
      ['assets', 'Assets held (now and before)', 'assets', true],
      ['subscriptions', 'Subscriptions', 'subscriptions', true],
      ['tickets', 'Support tickets', 'tickets', true],
    ],
  }),
];

export const SETTING_BY_KEY = new Map(SETTINGS.map((setting) => [setting.key, setting]));
const ASSET_KEYS = SETTINGS.filter((s) => s.source === 'asset').map((s) => s.key);
const keysOf = (source: Source) => SETTINGS.filter((s) => s.source === source).map((s) => s.key);

/**
 * Every page in the sidebar, in menu order, with the settings that change what it shows. The
 * lists come from the fields each screen displays and the API calls that apply the settings; one
 * asset setting applies on every page that shows that field. Pages with no settings (Requests,
 * Approvals, admin pages…) are listed so nobody wonders where they went.
 */
export const PORTAL_PAGES: PortalPage[] = [
  // Workspace
  page('Workspace', 'dashboard', 'Dashboard', ['category', 'description', 'status', 'purchaseDate', 'purchaseCost', 'supplier', 'financeRejectionReason'],
    'The asset lists on the dashboards. Counts and charts are not changed by these settings.'),
  page('Workspace', 'my-assets', 'My assets', ['description', 'status', 'warrantyExpiry']),
  page('Workspace', 'my-subscriptions', 'My subscriptions',
    ['subscription_vendor', 'subscription_plan', 'subscription_renewal', 'subscription_website', 'subscription_accountEmail', 'subscription_responsible'],
    'A person always sees their own login details here.'),
  page('Workspace', 'requests', 'Requests', []),
  page('Workspace', 'support', 'Support', ['category', 'description', 'status'], 'The asset shown on a support ticket.'),
  // Assets
  page('Assets', 'catalog', 'Asset catalog', ASSET_KEYS,
    'The list, an asset’s page, the add/edit form and the catalog export. Asset ID is always shown.'),
  page('Assets', 'subscriptions', 'Subscriptions', keysOf('subscription'), 'The list, a subscription’s page and its add/edit form.'),
  page('Assets', 'people', 'People',
    [...keysOf('person'), 'category', 'assetType', 'description', 'manufacturer', 'model', 'serialNumber', 'departmentId', 'status', 'warrantyExpiry', 'purchaseCost'],
    'The list and a person’s page. Everyone always sees their own page in full.'),
  page('Assets', 'vendors', 'Vendors', keysOf('vendor'), 'The list, a vendor’s page and its add/edit form.'),
  page('Assets', 'approvals', 'Approvals', []),
  page('Assets', 'transfers', 'Transfers', []),
  page('Assets', 'labels', 'Print labels',
    ['category', 'assetType', 'description', 'manufacturer', 'model', 'serialNumber', 'departmentId', 'locationId', 'owningTeamId', 'status', 'lastLabelPrintedAt']),
  // Inventory & store
  page('Inventory & store', 'inventory', 'Inventory', []),
  page('Inventory & store', 'store', 'Store',
    ['category', 'assetType', 'description', 'manufacturer', 'model', 'serialNumber', 'locationId', 'owningTeamId', 'status', 'condition', 'supplier', 'purchaseCost'],
    'Hiding Purchase cost also hides the “value in store” total.'),
  page('Inventory & store', 'locations', 'Locations', ['assetType', 'description', 'locationId', 'owningTeamId', 'status', 'purchaseCost', 'currency'],
    'The assets kept at each place.'),
  // Maintenance & audit
  page('Maintenance & audit', 'maintenance', 'Maintenance', []),
  page('Maintenance & audit', 'verification', 'Verification', []),
  page('Maintenance & audit', 'warranty', 'Warranty & AMC',
    ['category', 'assetType', 'description', 'manufacturer', 'model', 'serialNumber', 'locationId', 'status', 'warrantyExpiry', 'amcApplies', 'amcExpiry', 'purchaseDate', 'purchaseCost', 'supplier'],
    'Hiding an end date also hides its “days left” countdown.'),
  page('Maintenance & audit', 'insurance', 'Insurance',
    ['category', 'assetType', 'description', 'status', 'purchaseDate', 'purchaseCost', 'insurancePolicyNumber', 'insuranceExpiry']),
  // Finance & reports
  page('Finance & reports', 'finance', 'Finance review',
    ['description', 'owningTeamId', 'status', 'supplier', 'invoiceNumber', 'purchaseDate', 'purchaseCost', 'currency', 'financePending', 'financeStatus', 'financeRejectionReason'],
    'Subscription invoices on this page follow the Subscriptions settings.'),
  page('Finance & reports', 'management-report', 'Management report',
    ['category', 'assetType', 'description', 'manufacturer', 'model', 'serialNumber', 'locationId', 'owningTeamId', 'status',
      'purchaseDate', 'purchaseCost', 'supplier', 'invoiceNumber', 'warrantyExpiry', 'amcExpiry', 'insuranceExpiry',
      'subscription_cost', 'subscription_renewal'],
    'The figures and the asset lists behind them. Hiding Purchase cost hides every asset amount; hiding a subscription’s cost or renewal also hides the payment forecast.'),
  page('Finance & reports', 'depreciation', 'Depreciation',
    ['category', 'assetType', 'description', 'owningTeamId', 'status', 'purchaseDate', 'purchaseCost', 'residualValue', 'depreciationMethod', 'usefulLifeYears']),
  page('Finance & reports', 'depreciation-settings', 'Depreciation settings', []),
  page('Finance & reports', 'procurement', 'Procurement', []),
  // Administration
  ...['People & access', 'Directory & Zoho', 'Teams', 'Categories', 'Field permissions', 'Import review', 'Announcements', 'Emails', 'Audit trail'].map(
    (title) => page('Administration', `admin-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`, title, []),
  ),
];

/** Sidebar headings in menu order, for grouping the page list. */
export const PAGE_SECTIONS = [...new Set(PORTAL_PAGES.map((p) => p.section))];

const ITEM_LABELS: Record<string, string> = {
  department: 'Department',
  location: 'Location',
  team: 'Owning team',
  notes: 'Notes and remarks',
  warranty: 'Warranty',
  amc: 'AMC (maintenance contract)',
  label: 'Asset label printing',
  cost: 'Cost and price',
  depreciation: 'Depreciation',
  invoice: 'Invoice',
  supplier: 'Supplier / vendor',
  insurance: 'Insurance',
  audit: 'Audit dates',
  responsible: 'Responsible person / owner',
  financeCheck: 'Finance check',
  renewal: 'Renewal',
  people: 'People linked to it',
  email: 'Email',
  login: 'Login details',
  payment: 'Payment method',
  website: 'Website',
  phone: 'Phone',
  assets: 'Assets',
  subscriptions: 'Subscriptions',
  tickets: 'Support tickets',
};

export interface Item {
  id: string;
  label: string;
  settings: Setting[];
}

/** Every "thing" with the settings that control it, A to Z. */
export const ITEMS: Item[] = (() => {
  const map = new Map<string, Item>();
  for (const setting of SETTINGS) {
    let item = map.get(setting.item);
    if (!item) {
      item = { id: setting.item, label: ITEM_LABELS[setting.item] ?? setting.label, settings: [] };
      map.set(setting.item, item);
    }
    item.settings.push(setting);
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
})();

/** Portal pages a setting changes. */
export function pagesFor(key: string): PortalPage[] {
  return PORTAL_PAGES.filter((page) => page.settings.includes(key));
}

/** The section heading for a setting on a page (asset fields on other pages are grouped apart). */
export function sectionFor(setting: Setting, page: PortalPage): string {
  const pageSource = page.settings.map((key) => SETTING_BY_KEY.get(key)?.source)[0];
  if (setting.source === 'asset' && pageSource !== 'asset') return 'Assets shown on this page';
  return setting.group;
}

export interface Flags {
  canView: boolean;
  canEdit: boolean;
}

/** Saved flags as one of the three choices. No saved row means allowed. */
export function accessOf(flags: Flags | undefined, viewOnly = false): Access {
  if (!flags) return viewOnly ? 'view' : 'edit';
  if (!flags.canView) return 'hidden';
  if (viewOnly) return 'view';
  return flags.canEdit ? 'edit' : 'view';
}

/** A choice as the flags to save. "Can see" on a show-only setting keeps both flags on. */
export function flagsOf(access: Access, viewOnly = false): Flags {
  if (access === 'hidden') return { canView: false, canEdit: false };
  if (access === 'view' && !viewOnly) return { canView: true, canEdit: false };
  return { canView: true, canEdit: true };
}

export const cellKey = (role: string, key: string) => `${role}|${key}`;

/**
 * Pending changes as the PUT /admin/roles/fields body rows, in batches the API accepts (500).
 * Only changed cells are sent: a missing row already means "allowed", so nothing else moves.
 */
export function changeBatches(edits: Record<string, Access>, size = 500) {
  const rows = Object.entries(edits).map(([cell, access]) => {
    const [roleCode, fieldName] = cell.split('|') as [string, string];
    const viewOnly = SETTING_BY_KEY.get(fieldName)?.viewOnly ?? false;
    return { roleCode, fieldName, ...flagsOf(access, viewOnly) };
  });
  const batches: (typeof rows)[] = [];
  for (let i = 0; i < rows.length; i += size) batches.push(rows.slice(i, i + size));
  return batches;
}
