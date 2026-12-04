import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import type { RoleFieldResponse } from '../types';
import {
  Checkbox,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  buttonClass,
  cx,
  inputClass,
  noticeClass,
} from './ui';

const ALL_ROLES: string[] = [
  'SUPER_ADMIN',
  'EXECUTIVE',
  'FINANCE',
  'TEAM_LEAD',
  'TEAM_MEMBER',
  'STORE',
  'TECHNICIAN',
  'AUDITOR',
  'INSURER',
  'PROCUREMENT',
  'EMPLOYEE',
];

const FIELD_GROUPS: Record<string, string[]> = {
  // Asset ID is not listed: screens cannot work without it, so it is never hidden.
  Identity: [
    'category',
    'assetType',
    'description',
    'manufacturer',
    'model',
    'serialNumber',
    'barcode',
  ],
  Location: ['departmentId', 'locationId', 'owningTeamId', 'status'],
  Condition: ['condition', 'riskLevel', 'dataWipeRequired', 'remarks', 'commentType'],
  'Warranty & AMC': ['warrantyExpiry', 'amcApplies', 'amcExpiry', 'lastLabelPrintedAt'],
  Purchase: [
    'purchaseDate',
    'purchaseCost',
    'currency',
    'residualValue',
    'depreciationMethod',
    'usefulLifeYears',
    'invoiceNumber',
    'supplier',
  ],
  Insurance: ['insurancePolicyNumber', 'insuranceExpiry'],
  Audit: ['lastAuditDate', 'nextAuditDate', 'assetOwner', 'financePending'],
  Finance: ['financeStatus', 'financeRejectionReason'],
};

function fieldLabel(name: string): string {
  const labels: Record<string, string> = {
    assetCode: 'Asset ID',
    category: 'Category',
    assetType: 'Asset type',
    description: 'Description',
    manufacturer: 'Manufacturer',
    model: 'Model',
    serialNumber: 'Serial number',
    barcode: 'Barcode / QR',
    departmentId: 'Department',
    locationId: 'Location',
    owningTeamId: 'Owning team',
    status: 'Status',
    condition: 'Condition',
    riskLevel: 'Risk level',
    dataWipeRequired: 'Data wipe required',
    remarks: 'Remarks',
    commentType: 'Comment type',
    warrantyExpiry: 'Warranty expiry',
    amcApplies: 'AMC applies',
    amcExpiry: 'AMC expiry',
    lastLabelPrintedAt: 'Last label printed',
    purchaseDate: 'Purchase date',
    purchaseCost: 'Purchase cost',
    currency: 'Currency',
    residualValue: 'Residual value',
    depreciationMethod: 'Depreciation method',
    usefulLifeYears: 'Useful life (years)',
    invoiceNumber: 'Invoice number',
    supplier: 'Supplier',
    insurancePolicyNumber: 'Insurance policy',
    insuranceExpiry: 'Insurance expiry',
    lastAuditDate: 'Last audit date',
    nextAuditDate: 'Next audit date',
    assetOwner: 'Asset owner',
    financePending: 'Finance pending',
    financeStatus: 'Finance status',
    financeRejectionReason: 'Finance rejection reason',
  };
  return labels[name] ?? name.replaceAll('_', ' ');
}

/**
 * Pages with field settings. Other pages' fields are saved as `<prefix><field>` (for example
 * `subscription_cost`); the API applies them on that page (see page-fields.ts).
 */
interface PageFields {
  key: string;
  title: string;
  prefix: string;
  /** No editing on this page, so only "Can see" applies. */
  viewOnly?: boolean;
  /** Where in the app these settings take effect. */
  appliesTo: string;
  groups: Record<string, string[]>;
  labels?: Record<string, string>;
}
const PAGES: PageFields[] = [
  {
    key: 'asset',
    title: 'Assets',
    prefix: '',
    appliesTo:
      'Asset catalog, asset page and add/edit form, catalog export, Warranty & AMC, Insurance, Depreciation, Locations and the assets on a person’s page. Asset ID is always shown.',
    groups: FIELD_GROUPS,
  },
  {
    key: 'subscription',
    title: 'Subscriptions',
    prefix: 'subscription_',
    appliesTo: 'Subscriptions list, a subscription’s page and its add/edit form, and subscriptions on a person’s page.',
    groups: {
      Plan: ['vendor', 'plan', 'cost', 'billingCycle', 'renewal', 'seats'],
      'Who uses it': ['people', 'department', 'responsible'],
      Account: ['accountEmail', 'login', 'paymentMethod', 'website', 'notes'],
    },
    labels: {
      vendor: 'Vendor',
      plan: 'Plan',
      cost: 'Cost and spend totals',
      billingCycle: 'Billing cycle',
      renewal: 'Start, renewal date and auto-renew',
      seats: 'Seats',
      people: 'People using it',
      department: 'Department',
      accountEmail: 'Account email',
      responsible: 'Responsible person',
      login: 'Login ID and password (people who use it always see theirs)',
      paymentMethod: 'Payment mode / paid by',
      website: 'Website',
      notes: 'Notes',
    },
  },
  {
    key: 'vendor',
    title: 'Vendors',
    prefix: 'vendor_',
    appliesTo: 'Vendors list, a vendor’s page and its add/edit form.',
    groups: {
      Contact: ['contactPerson', 'phone', 'email', 'address', 'website'],
      Details: ['services', 'gstin', 'score', 'notes', 'referencePeople'],
      'Linked records': ['assets', 'subscriptions'],
    },
    labels: {
      contactPerson: 'Contact person',
      phone: 'Phone',
      email: 'Email',
      address: 'Address',
      website: 'Website',
      services: 'Services',
      gstin: 'GSTIN',
      score: 'Score',
      notes: 'Notes',
      referencePeople: 'Reference people',
      assets: 'Assets bought (and their value)',
      subscriptions: 'Subscriptions from this vendor',
    },
  },
  {
    key: 'person',
    title: 'People',
    prefix: 'person_',
    viewOnly: true,
    appliesTo: 'People list and a person’s page (everyone always sees their own page in full).',
    groups: {
      Details: ['email', 'employeeCode', 'designation', 'department', 'manager'],
      'What they hold': ['assets', 'subscriptions', 'tickets'],
    },
    labels: {
      email: 'Email',
      employeeCode: 'Employee code',
      designation: 'Designation',
      department: 'Department',
      manager: 'Manager',
      assets: 'Assets held (now and before)',
      subscriptions: 'Subscriptions',
      tickets: 'Support tickets',
    },
  },
];

const ROLE_NAMES: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  EXECUTIVE: 'Executive',
  FINANCE: 'Finance',
  TEAM_LEAD: 'Team Lead',
  TEAM_MEMBER: 'Team Member',
  STORE: 'Store',
  TECHNICIAN: 'Technician',
  AUDITOR: 'Auditor',
  INSURER: 'Insurer',
  PROCUREMENT: 'Procurement',
  EMPLOYEE: 'Employee',
};
function roleLabel(role: string): string {
  return ROLE_NAMES[role] ?? role.replaceAll('_', ' ');
}
/** Every saved field name across all pages. */
const ALL_FIELDS = PAGES.flatMap((page) => Object.values(page.groups).flat().map((f) => page.prefix + f));

/**
 * Field permissions: per role, which asset fields can be seen and changed.
 * Ticked means allowed (no saved setting = allowed). The API hides or refuses a field only
 * when every role a person holds has it unticked; Super Admin is never restricted.
 */
export function RoleFieldPermissions() {
  const query = useQuery({
    queryKey: ['role-field-permissions'],
    queryFn: ({ signal }) => api<RoleFieldResponse>('/admin/roles/fields', { signal }),
  });
  const action = useAction<{ updated: number }>();
  const [selectedRole, setSelectedRole] = useState<string>('EMPLOYEE');
  const [pageKey, setPageKey] = useState('asset');
  const page = PAGES.find((p) => p.key === pageKey) ?? PAGES[0]!;
  const pageFields = Object.values(page.groups).flat().map((f) => page.prefix + f);
  const label = (stored: string) => {
    const short = stored.slice(page.prefix.length);
    return page.labels?.[short] ?? fieldLabel(short);
  };
  const [reason, setReason] = useState('');
  const [edits, setEdits] = useState<Record<string, { canView: boolean; canEdit: boolean }>>({});

  const group = query.data?.permissions.find((g) => g.roleCode === selectedRole);
  const saved = new Map(group?.fields.map((f) => [f.fieldName, f]) ?? []);
  const isSuper = selectedRole === 'SUPER_ADMIN';
  const current = (field: string) =>
    edits[field] ?? {
      canView: saved.get(field)?.canView ?? true,
      canEdit: saved.get(field)?.canEdit ?? true,
    };
  const restrictedCount = (role: string) =>
    (query.data?.permissions.find((g) => g.roleCode === role)?.fields ?? []).filter(
      (f) => !f.canView || !f.canEdit,
    ).length;

  function toggle(field: string, key: 'canView' | 'canEdit') {
    const now = current(field);
    // Changing implies seeing; hiding a field also stops changes to it.
    const next =
      key === 'canEdit'
        ? { canView: !now.canEdit ? true : now.canView, canEdit: !now.canEdit }
        : { canView: !now.canView, canEdit: !now.canView ? now.canEdit : false };
    setEdits((prev) => ({ ...prev, [field]: next }));
  }
  // "Allow all" / "View only" apply to the page being shown.
  function setAll(canView: boolean, canEdit: boolean) {
    setEdits((prev) => ({ ...prev, ...Object.fromEntries(pageFields.map((f) => [f, { canView, canEdit }])) }));
  }

  const dirty = Object.keys(edits).length > 0;
  async function save() {
    if (!dirty || !reason.trim() || action.isPending) return;
    // Send every field so the role's settings are complete after the first save.
    const fields = new Set([...ALL_FIELDS, ...saved.keys()]);
    const permissions = [...fields].map((fieldName) => ({
      roleCode: selectedRole,
      fieldName,
      ...current(fieldName),
    }));
    try {
      await action.mutateAsync({
        path: '/admin/roles/fields',
        method: 'PUT',
        body: { permissions, reason: reason.trim() },
      });
      setEdits({});
      setReason('');
      void query.refetch();
    } catch {
      /* shown by ErrorNotice */
    }
  }

  if (query.isPending) return <Loading label="Loading field permissions…" />;
  if (query.error) return <ErrorNotice error={query.error} />;

  return (
    <>
      <PageTitle
        eyebrow="Administration"
        title="Field permissions"
        description="Choose, page by page, which fields each role can see and change. Unticked fields are removed from what that role receives."
      />
      <ErrorNotice error={action.error} />
      <div className="grid items-start gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <Panel title="Roles">
          <ul className="-mx-2 flex flex-col">
            {ALL_ROLES.map((role) => {
              const restricted = role === 'SUPER_ADMIN' ? 0 : restrictedCount(role);
              return (
                <li key={role}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRole(role);
                      setEdits({});
                      setReason('');
                    }}
                    className={cx(
                      'flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-sm transition-colors',
                      selectedRole === role
                        ? 'bg-navy-50 font-medium text-navy-700'
                        : 'text-gray-700 hover:bg-gray-50',
                    )}
                  >
                    {roleLabel(role)}
                    <span className="text-xs text-gray-400">
                      {role === 'SUPER_ADMIN'
                        ? 'Full access'
                        : restricted
                          ? `${restricted} limited`
                          : 'All allowed'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel
          title={roleLabel(selectedRole)}
          action={
            isSuper ? null : (
              <div className="flex gap-2">
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => setAll(true, true)}
                >
                  Allow all
                </button>
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => setAll(true, false)}
                >
                  View only
                </button>
              </div>
            )
          }
        >
          {isSuper ? (
            <p className={noticeClass('info')}>
              Super Admin always sees and can change every field. Choose another role to limit it.
            </p>
          ) : (
            <>
              {/* One tab per page that has its own fields. */}
              <div role="tablist" aria-label="Page" className="mb-5 flex flex-wrap gap-1 border-b border-gray-200">
                {PAGES.map((p) => {
                  const changed = Object.keys(edits).filter((f) =>
                    Object.values(p.groups).flat().some((short) => p.prefix + short === f),
                  ).length;
                  return (
                    <button
                      key={p.key}
                      type="button"
                      role="tab"
                      aria-selected={p.key === page.key}
                      onClick={() => setPageKey(p.key)}
                      className={cx(
                        '-mb-px border-b-2 px-3 py-2 text-sm transition-colors',
                        p.key === page.key
                          ? 'border-navy-600 font-medium text-navy-700'
                          : 'border-transparent text-gray-600 hover:text-gray-900',
                      )}
                    >
                      {p.title}
                      {changed ? <span className="ml-1.5 text-xs text-yellow-700">({changed})</span> : null}
                    </button>
                  );
                })}
              </div>
              <p className="mb-4 text-xs text-gray-500">
                <span className="font-medium text-gray-700">Applies to:</span> {page.appliesTo}
              </p>
              {/* One table for the whole page: fixed columns, so every tick box lines up. Not a
                  phone card list (a grid of tick boxes reads better as a table). */}
              <div className="max-w-3xl overflow-hidden rounded-lg border border-gray-200">
                <table className="w-full table-fixed border-collapse text-left text-sm">
                  <colgroup>
                    <col />
                    <col className="w-24 sm:w-28" />
                    {page.viewOnly ? null : <col className="w-24 sm:w-28" />}
                  </colgroup>
                  <thead className="bg-gray-50 text-xs font-medium text-gray-500">
                    <tr>
                      <th className="px-4 py-2.5">Field</th>
                      <th className="px-2 py-2.5 text-center">Can see</th>
                      {page.viewOnly ? null : <th className="px-2 py-2.5 text-center">Can change</th>}
                    </tr>
                  </thead>
                  {Object.entries(page.groups).map(([groupName, shortFields]) => (
                    <tbody key={groupName}>
                      <tr className="border-t border-gray-200 bg-gray-50/60">
                        <th
                          colSpan={page.viewOnly ? 2 : 3}
                          scope="colgroup"
                          className="px-4 pt-3 pb-1.5 text-[11px] font-semibold tracking-wide text-gray-500 uppercase"
                        >
                          {groupName}
                        </th>
                      </tr>
                      {shortFields.map((short) => {
                        const field = page.prefix + short;
                        const value = current(field);
                        return (
                          <tr
                            key={field}
                            className={cx('border-t border-gray-100', edits[field] ? 'bg-yellow-50' : undefined)}
                          >
                            <th scope="row" className="truncate px-4 py-2.5 font-normal text-gray-800" title={label(field)}>
                              {label(field)}
                            </th>
                            <td className="px-2 py-2.5">
                              <div className="flex justify-center">
                                <Checkbox
                                  ariaLabel={`${roleLabel(selectedRole)} can see ${label(field)}`}
                                  checked={value.canView}
                                  onChange={() => toggle(field, 'canView')}
                                />
                              </div>
                            </td>
                            {page.viewOnly ? null : (
                              <td className="px-2 py-2.5">
                                <div className="flex justify-center">
                                  <Checkbox
                                    ariaLabel={`${roleLabel(selectedRole)} can change ${label(field)}`}
                                    checked={value.canEdit}
                                    onChange={() => toggle(field, 'canEdit')}
                                  />
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  ))}
                </table>
              </div>
              {page.viewOnly ? (
                <p className="mt-3 text-xs text-gray-500">
                  Nothing is edited on this page, so only "Can see" applies. A person always sees
                  everything on their own page.
                </p>
              ) : null}
              <p className="mt-4 text-xs text-gray-500">
                A person with several roles keeps a field if any of their roles allows it. Changing
                a field also needs the role's normal edit permission.
              </p>
              {dirty ? (
                <div className="sticky bottom-0 mt-4 flex flex-wrap items-end gap-3 border-t border-gray-200 bg-white pt-4">
                  <div className="min-w-64 flex-1">
                    <Field label="Reason for change" htmlFor="role-field-reason">
                      <input
                        id="role-field-reason"
                        className={inputClass}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        maxLength={1000}
                        placeholder="For example: insurers should not see supplier details"
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    className={buttonClass('secondary')}
                    disabled={action.isPending}
                    onClick={() => {
                      setEdits({});
                      setReason('');
                    }}
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    className={buttonClass()}
                    disabled={action.isPending || !reason.trim()}
                    onClick={() => void save()}
                  >
                    {action.isPending
                      ? 'Saving…'
                      : `Save ${Object.keys(edits).length} change${Object.keys(edits).length === 1 ? '' : 's'}`}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </Panel>
      </div>
    </>
  );
}
