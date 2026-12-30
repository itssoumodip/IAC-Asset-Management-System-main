import { useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import { FinanceBookSettings } from './FinanceBookSettings';
import { useReferences } from './References';
import {
  Checkbox,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  Select,
  buttonClass,
  formStackClass,
  noticeClass,
  tableClass,
  tableWrapClass,
  cx,
  useConfirmDialog,
} from './ui';

interface Method {
  code: string;
  label: string;
  active: boolean;
  version: number;
  calculationType: 'SLM' | 'WDV' | 'NONE';
  ratePercent: number | null;
  teamId: string | null;
  teamName: string | null;
  categoryCode: string | null;
  categoryLabel: string | null;
}

const emptyForm = {
  label: '',
  calculationType: 'SLM' as 'SLM' | 'WDV' | 'NONE',
  ratePercent: '15',
  reason: '',
  active: true,
  teamId: '',
  categoryCode: '',
};

export function DepreciationSettings() {
  const query = useQuery({
    queryKey: ['depreciation-methods'],
    queryFn: ({ signal }) => api<{ items: Method[] }>('/depreciation/methods', { signal }),
  });
  const action = useAction<Method>();
  const [askConfirm, confirmDialog] = useConfirmDialog();
  const refs = useReferences();
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [message, setMessage] = useState('');
  const methods = query.data?.items ?? [];
  const editing = methods.find((method) => method.code === editingCode);

  function startEdit(method: Method) {
    setEditingCode(method.code);
    setForm({
      label: method.label,
      calculationType: method.calculationType,
      ratePercent: method.ratePercent == null ? '' : String(method.ratePercent),
      active: method.active,
      reason: '',
      teamId: method.teamId ?? '',
      categoryCode: method.categoryCode ?? '',
    });
    action.reset();
    setMessage('');
  }

  function startCreate() {
    setEditingCode(null);
    setForm(emptyForm);
    action.reset();
    setMessage('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.reason.trim() || action.isPending) return;
    const body = {
      ...(editing
        ? { label: form.label.trim(), active: form.active }
        : {
            label: form.label.trim(),
          }),
      calculationType: form.calculationType,
      ratePercent: form.calculationType === 'WDV' ? Number(form.ratePercent) : null,
      teamId: form.teamId || null,
      categoryCode: form.categoryCode || null,
      reason: form.reason.trim(),
      ...(editing ? { version: editing.version } : {}),
    };
    const result = await action
      .mutateAsync({
        path: editing
          ? `/depreciation/methods/${encodeURIComponent(editing.code)}`
          : '/depreciation/methods',
        method: editing ? 'PATCH' : 'POST',
        body,
        version: editing?.version,
      })
      .then(() => true)
      .catch(() => false);
    if (result) {
      setMessage(editing ? 'Depreciation method updated.' : 'Depreciation method created.');
      startCreate();
    }
  }

  async function deleteMethod(method: Method) {
    if (action.isPending) return;
    if (method.active) {
      // A method in use by the books must be switched off first; say so instead of a dead button.
      const edit = await askConfirm({
        title: `Switch off “${method.label}” first`,
        message:
          'Only an inactive method can be deleted, and only when no asset or schedule uses it. Open it, untick Active, save with a reason, then press Delete again.',
        confirmLabel: 'Open it',
        cancelLabel: 'Close',
      });
      if (edit) startEdit(method);
      return;
    }
    const sure = await askConfirm({
      title: `Permanently delete “${method.label}”?`,
      message: 'This is available only when no asset or schedule uses it.',
      confirmLabel: 'Delete method',
      danger: true,
    });
    if (!sure) return;
    const result = await action
      .mutateAsync({
        path: `/depreciation/methods/${encodeURIComponent(method.code)}`,
        method: 'DELETE',
      })
      .then(() => true)
      .catch(() => false);
    if (result) setMessage(`${method.label} deleted.`);
  }

  const teams = refs.data?.teams?.filter((team) => team.active) ?? [];
  const categories =
    refs.data?.values.filter((value) => value.kind === 'CATEGORY' && value.active) ?? [];

  return (
    <>
      {confirmDialog}
      <PageTitle
        eyebrow="FINANCE & REPORTS / SETTINGS"
        title="Depreciation settings"
      />
      <ErrorNotice error={action.error ?? query.error} retry={() => void query.refetch()} />
      {message ? (
        <p role="status" className={noticeClass('success')}>
          {message}
        </p>
      ) : null}
      <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.6fr)]">
        <Panel className="mb-0" title="Asset-level calculation methods">
          <p className="mb-4 text-sm text-gray-600">
            Reusable methods assigned to individual assets. The Schedule II and Income Tax books below use separate accounting settings.
          </p>
          {query.isPending ? (
            <Loading />
          ) : methods.length ? (
            <div className={tableWrapClass}>
              <table className={cx(tableClass, 'category-table')}>
                <thead>
                  <tr>
                    <th>Method</th>
                    <th>Calculation</th>
                    <th>Rate</th>
                    <th>Asset category</th>
                    <th>Team</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {methods.map((method) => (
                    <tr key={method.code}>
                      <td>
                        <span className="block min-w-40 font-medium text-gray-900">{method.label}</span>
                        {/* The register import matches its "Depreciation Method" column on this code. */}
                        <span className="block text-xs text-gray-500">{method.code}</span>
                      </td>
                      <td>
                        {method.calculationType === 'SLM'
                          ? 'Straight Line'
                          : method.calculationType === 'NONE'
                            ? 'No depreciation'
                            : 'Written Down Value'}
                      </td>
                      <td>
                        {method.calculationType === 'SLM'
                          ? 'Useful life per asset'
                          : method.calculationType === 'NONE'
                            ? <span className="text-gray-400">—</span>
                            : `${method.ratePercent ?? 15}% yearly`}
                      </td>
                      <td>{method.categoryLabel ?? 'All categories'}</td>
                      <td>{method.teamName ?? 'All teams'}</td>
                      <td>{method.active ? 'Active' : 'Inactive'}</td>
                      <td>
                        <div className="flex flex-nowrap justify-end gap-2">
                        <button
                          type="button"
                          className={buttonClass('secondary', 'sm')}
                          onClick={() => startEdit(method)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={buttonClass('secondary', 'sm')}
                          title={
                            method.active
                              ? 'Switch the method off before deleting it'
                              : 'Delete if no assets or schedules use this method'
                          }
                          onClick={() => void deleteMethod(method)}
                        >
                          Delete
                        </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No methods yet. Add one using the form.</p>
          )}
        </Panel>
        <Panel title={editing ? `Edit ${editing.label}` : 'Create an asset-level method'}>
          <form className={formStackClass} onSubmit={save}>
            <Field label="Method name" htmlFor="method-label">
              <input
                id="method-label"
                required
                maxLength={150}
                value={form.label}
                onChange={(event) => setForm({ ...form, label: event.target.value })}
                placeholder="e.g. Building — straight line"
              />
            </Field>
            <Field label="Calculation rule" htmlFor="method-calculation">
              <Select
                label=""
                htmlFor="method-calculation"
                value={form.calculationType}
                onChange={(value) => setForm({ ...form, calculationType: value as 'SLM' | 'WDV' | 'NONE' })}
                options={[
                  { value: 'SLM', label: 'Straight Line (SLM)' },
                  { value: 'WDV', label: 'Written Down Value (WDV)' },
                  { value: 'NONE', label: 'No depreciation (land and similar)' },
                ]}
              />
            </Field>
            {form.calculationType === 'WDV' ? (
              <Field label="Annual depreciation rate (%)" htmlFor="method-rate">
                <input
                  id="method-rate"
                  type="number"
                  min="0.01"
                  max="100"
                  step="0.01"
                  required
                  value={form.ratePercent}
                  onChange={(event) => setForm({ ...form, ratePercent: event.target.value })}
                />
              </Field>
            ) : null}
            <Field label="Asset category" htmlFor="method-category">
              <Select
                label=""
                htmlFor="method-category"
                value={form.categoryCode}
                onChange={(value) => setForm({ ...form, categoryCode: value })}
                options={[
                  { value: '', label: 'All categories' },
                  ...categories.map((category) => ({
                    value: category.code,
                    label: category.label,
                  })),
                ]}
              />
            </Field>
            <Field label="Team" htmlFor="method-team">
              <Select
                label=""
                htmlFor="method-team"
                value={form.teamId}
                onChange={(value) => setForm({ ...form, teamId: value })}
                options={[
                  { value: '', label: 'All teams' },
                  ...teams.map((team) => ({ value: team.id, label: team.name })),
                ]}
              />
            </Field>
            {editing ? (
              <Checkbox
                label="Available for new asset assignments"
                checked={form.active}
                onChange={(checked) => setForm({ ...form, active: checked })}
              />
            ) : null}
            <div>
              <Field label="Reason for change" htmlFor="method-reason">
                <textarea
                  id="method-reason"
                  required
                  maxLength={1000}
                  value={form.reason}
                  onChange={(event) => setForm({ ...form, reason: event.target.value })}
                />
              </Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className={buttonClass()} disabled={action.isPending || !form.reason.trim()}>
                {action.isPending ? 'Saving…' : editing ? 'Save method' : 'Create method'}
              </button>
              {editing ? (
                <button type="button" className={buttonClass('secondary')} onClick={startCreate}>
                  Cancel
                </button>
              ) : null}
            </div>
          </form>
        </Panel>
      </div>
      <FinanceBookSettings />
    </>
  );
}
