import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { formatInr } from '../admin-insights';
import { useAction } from '../hooks';
import { can, useSession } from '../session';
import type { References } from '../types';
import {
  fyLabel,
  closeYearWait, fyOptions,
  validateLife,
  validateRate,
  wdvRateFromLife,
  type Book,
} from '../finance-dashboard';
import { ErrorNotice, Loading, Panel, buttonClass, cx, displayDate, inputClass, noticeClass, tableClass, tableWrapClass, useReasonDialog } from './ui';

interface Settings {
  firstFy: number;
  itBlocks: { code: string; label: string; ratePercent: number; active: boolean; notes: string | null; version: number }[];
  mappings: { id: string; categoryCode: string; assetType: string | null; blockCode: string; version: number }[];
  classes: { id: string; categoryCode: string; assetType: string | null; scheduleIIEntry: string;
    usefulLifeYears: number | null; residualPercent: number; calculationType: 'SLM' | 'WDV' | 'NONE'; version: number }[];
  confirmations: { item: string; confirmedAt: string | null; confirmedBy: string | null; note: string | null }[];
  openings: { blockCode: string; openingWdv: number }[];
  years: { book: Book; fy: number; status: 'OPEN' | 'CLOSED'; closedAt: string | null }[];
}

/** Depreciation settings for the two books on the Finance dashboard: what Finance must confirm,
 * Income Tax blocks and their opening WDV, Schedule II classes, and closing a year. */
export function FinanceBookSettings() {
  const { user } = useSession();
  const superAdmin = can(user, 'system.admin');
  const action = useAction();
  const [askReason, reasonDialog] = useReasonDialog();
  const [message, setMessage] = useState('');
  // The year buttons are at the bottom of a long page, so their result is shown beside them.
  const [forYear, setForYear] = useState(false);
  const query = useQuery({
    queryKey: ['finance-dashboard', 'settings'],
    queryFn: ({ signal }) => api<Settings>('/finance-dashboard/settings', { signal }),
  });
  const refs = useQuery({
    queryKey: ['references'],
    queryFn: ({ signal }) => api<References>('/references', { signal }),
    staleTime: 300_000,
  });

  /** Asks for a reason, then sends the change; shows what happened. */
  const save = async (title: string, path: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', body: object,
    done: string, version?: number, year = false) => {
    setForYear(year);
    setMessage('');
    action.reset();
    const reason = await askReason({ title, label: 'Reason (kept in the audit trail)' });
    if (!reason) return false;
    const ok = await action.mutateAsync({ path, method, body: { ...body, reason }, version })
      .then(() => true).catch(() => false);
    if (ok) { setMessage(done); void query.refetch(); }
    return ok;
  };

  if (query.isError) return <ErrorNotice error={query.error} retry={() => void query.refetch()} />;
  if (!query.data) return <Loading label="Loading the depreciation books…" />;
  const s = query.data;
  const categories = (refs.data?.values ?? []).filter((v) => v.kind === 'CATEGORY' && v.active);
  const missingOpeningBlocks = s.itBlocks.filter((block) =>
    block.active && block.ratePercent > 0 && !s.openings.some((opening) => opening.blockCode === block.code),
  );

  const result = (
    <>
      <ErrorNotice error={action.error} />
      {message && <p role="status" className="text-sm text-navy-700">{message}</p>}
    </>
  );

  return (
    <div className="mt-8 space-y-6">
      {reasonDialog}
      <h2 className="text-lg font-bold text-gray-900">Depreciation books</h2>
      {forYear ? null : result}

      {missingOpeningBlocks.length > 0 && (
        <div className={noticeClass('warning')} role="status">
          <strong>Income Tax opening WDV is incomplete</strong>
          <p>
            {missingOpeningBlocks.length} block{missingOpeningBlocks.length === 1 ? '' : 's'} still need an opening WDV for FY {s.firstFy}-{String((s.firstFy + 1) % 100).padStart(2, '0')}:
            {' '}{missingOpeningBlocks.map((block) => block.label).join(', ')}.
            {' '}Enter the balances from the FY {s.firstFy - 1}-{String(s.firstFy % 100).padStart(2, '0')} tax computation before closing this book. Enter zero only when the source records confirm it.
          </p>
        </div>
      )}

      <Panel title="Income Tax blocks">
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead><tr><th>Block</th><th>Rate %</th><th>Opening WDV at 1 Apr {s.firstFy}</th><th /></tr></thead>
            <tbody>
              {s.itBlocks.map((b) => (
                <BlockRow key={`${b.code}-${b.version}-${s.openings.find((o) => o.blockCode === b.code)?.openingWdv ?? 'x'}`}
                  block={b} opening={s.openings.find((o) => o.blockCode === b.code)?.openingWdv ?? null}
                  busy={action.isPending}
                  onRate={(rate) => save(`Change the ${b.label} rate to ${rate}%`, `/finance-dashboard/settings/it-blocks/${b.code}`,
                    'PATCH', { label: b.label, ratePercent: rate, active: b.active, notes: b.notes }, 'Block rate saved.', b.version)}
                  onOpening={(value) => save(`Set the ${b.label} opening WDV to ${formatInr(value)}`,
                    `/finance-dashboard/it-blocks/${b.code}/opening`, 'PUT', { openingWdv: value }, 'Opening WDV saved.')} />
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Category to block">
        <MappingEditor s={s} categories={categories} busy={action.isPending}
          onAdd={(m) => save(`Put ${m.categoryCode}${m.assetType ? ` / ${m.assetType}` : ''} in ${m.blockCode}`,
            '/finance-dashboard/settings/it-block-mappings', 'POST', m, 'Block mapping saved.')}
          onDelete={(m) => save(`Remove the mapping for ${m.categoryCode}${m.assetType ? ` / ${m.assetType}` : ''}`,
            `/finance-dashboard/settings/it-block-mappings/${m.id}`, 'DELETE', {}, 'Block mapping removed.', m.version)} />
      </Panel>

      <Panel title="Schedule II (Companies Act)">
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead><tr><th>Category / subcategory</th><th>Schedule II entry</th><th>Useful life (years)</th><th>Residual %</th><th>Method</th><th>Rate</th><th /></tr></thead>
            <tbody>
              {s.classes.map((c) => (
                <ClassRow key={`${c.id}-${c.version}`} cls={c} busy={action.isPending}
                  onSave={(next) => save(`Change the Schedule II class for ${c.categoryCode}${c.assetType ? ` / ${c.assetType}` : ''}`,
                    '/finance-dashboard/settings/companies-classes', 'POST', { id: c.id, ...next }, 'Schedule II class saved.', c.version)} />
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Close a financial year">
        <p className="mt-0 mb-4 text-sm text-gray-500">
          Closing saves the year’s figures so later changes to assets cannot alter them. Only a Super Admin can reopen a year.
        </p>
        {forYear ? result : null}
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead><tr><th>Year</th><th>Schedule II</th><th>Income Tax</th></tr></thead>
            <tbody>
              {fyOptions(new Date(), s.firstFy).map((fy) => (
                <tr key={fy}>
                  <td className="font-semibold">{fyLabel(fy)}</td>
                  {(['COMPANIES', 'INCOME_TAX'] as Book[]).map((book) => {
                    const y = s.years.find((r) => r.book === book && r.fy === fy);
                    const closed = y?.status === 'CLOSED';
                    const wait = closed ? null : closeYearWait(fy, s.firstFy,
                      s.years.some((r) => r.book === book && r.fy === fy - 1 && r.status === 'CLOSED'));
                    return (
                      <td key={book}>
                        <span className={cx('mr-2 text-sm', closed ? 'font-semibold text-gray-900' : 'text-gray-600')}>
                          {closed ? `Closed ${displayDate(y!.closedAt)}` : 'Open'}
                        </span>
                        {wait ? <span className="block text-xs text-gray-500">{wait}</span> : null}
                        {!closed && !wait && (
                          <button type="button" className={buttonClass('secondary', 'sm')} disabled={action.isPending}
                            onClick={() => save(`Close ${fyLabel(fy)} for ${book === 'COMPANIES' ? 'Schedule II' : 'Income Tax'}?`,
                              `/finance-dashboard/years/${book}/${fy}/close`, 'POST', {}, `${fyLabel(fy)} closed.`, undefined, true)}>
                            Close year
                          </button>
                        )}
                        {closed && superAdmin && (
                          <button type="button" className={buttonClass('danger', 'sm')} disabled={action.isPending}
                            onClick={() => save(`Reopen ${fyLabel(fy)}? Its figures can then change.`,
                              `/finance-dashboard/years/${book}/${fy}/reopen`, 'POST', {}, `${fyLabel(fy)} reopened.`, undefined, true)}>
                            Reopen
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function BlockRow({ block, opening, busy, onRate, onOpening }: {
  block: Settings['itBlocks'][number]; opening: number | null; busy: boolean;
  onRate: (rate: number) => Promise<boolean>; onOpening: (value: number) => Promise<boolean>;
}) {
  const [rate, setRate] = useState(String(block.ratePercent));
  const [wdv, setWdv] = useState(opening == null ? '' : String(opening));
  const rateError = validateRate(rate);
  const wdvError = wdv.trim() && !/^\d+(\.\d{1,2})?$/.test(wdv.trim()) ? 'Enter an amount in rupees' : null;
  return (
    <tr>
      <td className="font-semibold">{block.label}</td>
      <td>
        <input aria-label={`${block.label} rate`} className={cx(inputClass, 'w-24')} inputMode="decimal" value={rate}
          onChange={(e) => setRate(e.target.value)} aria-invalid={!!rateError} />
        {rateError && <span className="block text-xs text-[#CC2632]">{rateError}</span>}
      </td>
      <td>
        <input aria-label={`${block.label} opening WDV`} className={cx(inputClass, 'w-36')} inputMode="decimal" value={wdv}
          placeholder="Not entered" onChange={(e) => setWdv(e.target.value)} aria-invalid={!!wdvError} />
        {wdvError && <span className="block text-xs text-[#CC2632]">{wdvError}</span>}
      </td>
      <td className="whitespace-nowrap">
        <button type="button" className={buttonClass('secondary', 'sm')}
          disabled={busy || !!rateError || Number(rate) === block.ratePercent} onClick={() => void onRate(Number(rate))}>
          Save rate
        </button>{' '}
        <button type="button" className={buttonClass('secondary', 'sm')}
          disabled={busy || !wdv.trim() || !!wdvError || Number(wdv) === opening} onClick={() => void onOpening(Number(wdv))}>
          Save opening
        </button>
      </td>
    </tr>
  );
}

function ClassRow({ cls, busy, onSave }: {
  cls: Settings['classes'][number]; busy: boolean;
  onSave: (next: Omit<Settings['classes'][number], 'id' | 'version'>) => Promise<boolean>;
}) {
  const [life, setLife] = useState(cls.usefulLifeYears == null ? '' : String(cls.usefulLifeYears));
  const [residual, setResidual] = useState(String(cls.residualPercent));
  const [method, setMethod] = useState(cls.calculationType);
  const lifeError = validateLife(life) ?? (method !== 'NONE' && !life.trim() ? 'Give a life for SLM or WDV' : null);
  const residualError = validateRate(residual);
  const changed = life !== (cls.usefulLifeYears == null ? '' : String(cls.usefulLifeYears))
    || Number(residual) !== cls.residualPercent || method !== cls.calculationType;
  return (
    <tr>
      <td className="font-semibold">{cls.categoryCode}{cls.assetType && <span className="block text-xs font-normal text-gray-600">{cls.assetType}</span>}</td>
      <td className="text-sm">{cls.scheduleIIEntry}</td>
      <td>
        <input aria-label={`${cls.categoryCode} ${cls.assetType ?? ''} life`} className={cx(inputClass, 'w-20')} inputMode="decimal"
          value={life} onChange={(e) => setLife(e.target.value)} aria-invalid={!!lifeError} />
        {lifeError && <span className="block text-xs text-[#CC2632]">{lifeError}</span>}
      </td>
      <td>
        <input aria-label={`${cls.categoryCode} ${cls.assetType ?? ''} residual percent`} className={cx(inputClass, 'w-20')}
          inputMode="decimal" value={residual} onChange={(e) => setResidual(e.target.value)} aria-invalid={!!residualError} />
        {Number(residual) > 5 && <span className="block text-xs text-gray-700">Over 5%: give the reason</span>}
      </td>
      <td>
        <select aria-label={`${cls.categoryCode} ${cls.assetType ?? ''} method`} className={cx(inputClass, 'w-24')} value={method}
          onChange={(e) => setMethod(e.target.value as typeof method)}>
          <option value="WDV">WDV</option><option value="SLM">SLM</option><option value="NONE">None</option>
        </select>
      </td>
      <td className="text-sm">
        {method === 'WDV' && !lifeError && life ? `${wdvRateFromLife(Number(life), Number(residual))}%`
          : method === 'SLM' && life ? `${Math.round(10000 / Number(life)) / 100}% a year` : '—'}
      </td>
      <td>
        <button type="button" className={buttonClass('secondary', 'sm')} disabled={busy || !changed || !!lifeError || !!residualError}
          onClick={() => void onSave({ categoryCode: cls.categoryCode, assetType: cls.assetType, scheduleIIEntry: cls.scheduleIIEntry,
            usefulLifeYears: life.trim() ? Number(life) : null, residualPercent: Number(residual), calculationType: method })}>
          Save
        </button>
      </td>
    </tr>
  );
}

function MappingEditor({ s, categories, busy, onAdd, onDelete }: {
  s: Settings; categories: { code: string; label: string }[]; busy: boolean;
  onAdd: (m: { categoryCode: string; assetType: string | null; blockCode: string }) => Promise<boolean>;
  onDelete: (m: Settings['mappings'][number]) => Promise<boolean>;
}) {
  const [categoryCode, setCategoryCode] = useState('');
  const [assetType, setAssetType] = useState('');
  const [blockCode, setBlockCode] = useState('');
  const label = (code: string) => s.itBlocks.find((b) => b.code === code)?.label ?? code;
  return (
    <>
      <ul className="divide-y divide-gray-100">
        {s.mappings.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span><span className="font-semibold">{m.categoryCode}</span>{m.assetType ? ` / ${m.assetType}` : ' (whole category)'} → {label(m.blockCode)}</span>
            <button type="button" className={buttonClass('ghost', 'sm')} disabled={busy} onClick={() => void onDelete(m)}>Remove</button>
          </li>
        ))}
      </ul>
      <form className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await onAdd({ categoryCode, assetType: assetType.trim() || null, blockCode })) {
            setAssetType(''); setBlockCode('');
          }
        }}>
        <label className="text-sm">Category
          <select className={cx(inputClass, 'block w-48')} value={categoryCode} onChange={(e) => setCategoryCode(e.target.value)} required>
            <option value="">Choose</option>
            {categories.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </label>
        <label className="text-sm">Subcategory (optional)
          <input className={cx(inputClass, 'block w-48')} value={assetType} onChange={(e) => setAssetType(e.target.value)} />
        </label>
        <label className="text-sm">Block
          <select className={cx(inputClass, 'block w-56')} value={blockCode} onChange={(e) => setBlockCode(e.target.value)} required>
            <option value="">Choose</option>
            {s.itBlocks.map((b) => <option key={b.code} value={b.code}>{b.label} ({b.ratePercent}%)</option>)}
          </select>
        </label>
        <button className={buttonClass('secondary')} disabled={busy || !categoryCode || !blockCode}>Add mapping</button>
      </form>
    </>
  );
}
