import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAction } from '../hooks';
import type { Asset } from '../types';
import { MAX_SPLIT } from '../split-items';
import type { SplitItem } from '../split-items';
import { ErrorNotice, Field, Panel, actionsClass, buttonClass, cx } from './ui';

/** One serial number box per item. */
export function SerialNumberInputs({
  count,
  values,
  onChange,
}: {
  count: number;
  values: string[];
  onChange: (values: string[]) => void;
}) {
  return (
    <div className="grid max-h-80 gap-3 overflow-y-auto sm:grid-cols-2">
      {Array.from({ length: count }, (_, i) => (
        <Field key={i} label={`Item ${i + 1} serial number`} htmlFor={`serial-${i + 1}`}>
          <input
            id={`serial-${i + 1}`}
            value={values[i] ?? ''}
            maxLength={200}
            autoComplete="off"
            onChange={(event) =>
              onChange(Array.from({ length: count }, (_, n) => (n === i ? event.target.value : (values[n] ?? ''))))
            }
          />
        </Field>
      ))}
    </div>
  );
}

/** The separate records, each with its own link, so every item can be opened or assigned. */
export function SplitResult({ items, mayAssign }: { items: SplitItem[]; mayAssign: boolean }) {
  return (
    <ul className="m-0 list-none divide-y divide-gray-100 p-0">
      {items.map((item, i) => (
        <li key={item.id} className="flex flex-wrap items-center gap-3 py-2.5">
          <Link className="min-w-0 flex-1 font-medium text-navy-700 no-underline hover:text-navy-500" to={`/assets/${item.id}`}>
            {item.assetCode}
            <span className="ml-2 text-xs font-normal text-gray-500">Item {i + 1}</span>
          </Link>
          {mayAssign ? (
            <Link className={buttonClass('secondary', 'sm')} to={`/assets/${item.id}/assign`}>
              Assign
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Asset page: turn one record for several items into one record each. */
export function SplitPanel({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const count = asset.quantity ?? 1;
  const [serials, setSerials] = useState<string[]>([asset.serialNumber ?? '']);
  const action = useAction<Asset & { splitItems: SplitItem[] }>();
  const holder = asset.currentAssignment;
  if (action.data)
    return (
      <Panel title={`Now ${action.data.splitItems.length} separate items`}>
        <SplitResult items={action.data.splitItems} mayAssign={false} />
        <div className={cx(actionsClass, 'mt-4')}>
          <button type="button" className={buttonClass('secondary')} onClick={onClose}>
            Done
          </button>
        </div>
      </Panel>
    );
  async function submit(event: FormEvent) {
    event.preventDefault();
    await action
      .mutateAsync({
        path: `/assets/${asset.id}/split`,
        version: asset.version,
        body: { serialNumbers: Array.from({ length: count }, (_, i) => (serials[i] ?? '').trim()) },
      })
      .catch(() => undefined);
  }
  return (
    <Panel title={`Split into ${count} separate items`}>
      <form onSubmit={(event) => void submit(event)}>
        <p className="mb-4 mt-0 text-sm text-gray-600">
          {asset.assetCode} stays as item 1. The others get their own Asset IDs, and the cost is shared
          between them.
          {holder ? ' The current holder keeps item 1; the others go to the store.' : ''} This cannot be
          undone.
        </p>
        <ErrorNotice error={action.error} />
        <SerialNumberInputs count={Math.min(count, MAX_SPLIT)} values={serials} onChange={setSerials} />
        <div className={cx(actionsClass, 'mt-4')}>
          <button type="submit" className={buttonClass()} disabled={action.isPending}>
            {action.isPending ? 'Splitting…' : `Split into ${count} items`}
          </button>
          <button type="button" className={buttonClass('secondary')} onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Panel>
  );
}
