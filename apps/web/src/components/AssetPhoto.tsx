import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import type { Asset } from '../types';
import { downloadFile } from '../transfer-files';
import { ASSET_LIMITS, preparePhoto } from '../photo-prepare';
import { ErrorNotice, Field, Loading, Panel, buttonClass, cx, displayDate, noticeClass } from './ui';

interface PhotoResponse {
  dataUrl: string | null;
  updatedAt: string | null;
  updatedBy?: string | null;
  assetVersion?: number;
}
interface ExtraPhoto {
  id: string;
  label: string;
  dataUrl: string;
  addedAt: string;
  addedBy: string | null;
}
interface ExtraPhotos {
  max: number;
  labels: string[];
  items: ExtraPhoto[];
}
/** One picture in the gallery: the main photo, or an extra picture of one side. */
interface Shot {
  key: string;
  label: string;
  dataUrl: string;
  date: string | null;
  by?: string | null;
  extraId?: string;
}

const SAFE_IMAGE = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const MAIN = '__main__';

export function GenericLaptop() {
  return (
    <svg
      className="asset-photo-illustration"
      viewBox="0 0 360 230"
      role="img"
      aria-label="Generic laptop illustration"
    >
      <ellipse cx="180" cy="205" rx="145" ry="11" fill="#dbe7ef" />
      <rect x="65" y="27" width="230" height="151" rx="9" fill="#315a78" />
      <rect x="74" y="37" width="212" height="130" rx="3" fill="#e1eff7" />
      <path d="M74 140 168 58l118 83v26H74Z" fill="#b6cfdf" />
      <path d="M74 151 139 96l85 71H74Z" fill="#8dadc4" />
      <circle cx="180" cy="32" r="2" fill="#9cbbce" />
      <path d="m65 178-29 22q0 5 9 5h270q9 0 9-5l-29-22Z" fill="#94afc1" />
      <path d="M150 178h60l8 10h-76Z" fill="#d5e2ea" />
      <path d="M36 200h288" stroke="#53768e" strokeWidth="3" />
    </svg>
  );
}

function saveJpeg(name: string, dataUrl: string) {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  downloadFile(name, new Blob([bytes], { type: 'image/jpeg' }));
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M4 7.5h3l1.5-2h7l1.5 2h3A1.5 1.5 0 0 1 21.5 9v9a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V9A1.5 1.5 0 0 1 4 7.5Z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

/**
 * Pictures of an asset as one gallery: a large viewer that always shows the whole picture, a strip
 * of thumbnails (the main photo first, then front, back, screen…), and one "Add picture" form that
 * saves either the main photo or a picture of one side.
 */
export function AssetPhoto({ asset, manage }: { asset: Asset; manage: boolean }) {
  const main = useQuery({
    queryKey: ['asset-photo', asset.id],
    queryFn: ({ signal }) => api<PhotoResponse>(`/assets/${asset.id}/photo`, { signal }),
  });
  const extras = useQuery({
    queryKey: ['asset-photos', asset.id],
    queryFn: ({ signal }) => api<ExtraPhotos>(`/assets/${asset.id}/photos`, { signal }),
  });
  const action = useAction();
  const laptop = /laptop|notebook/i.test(asset.assetType ?? '');

  const shots: Shot[] = [
    ...(main.data?.dataUrl && SAFE_IMAGE.test(main.data.dataUrl)
      ? [{ key: MAIN, label: 'Main photo', dataUrl: main.data.dataUrl, date: main.data.updatedAt, by: main.data.updatedBy }]
      : []),
    ...(extras.data?.items ?? [])
      .filter((p) => SAFE_IMAGE.test(p.dataUrl))
      .map((p) => ({ key: p.id, label: p.label, dataUrl: p.dataUrl, date: p.addedAt, by: p.addedBy, extraId: p.id })),
  ];
  const [selected, setSelected] = useState(MAIN);
  const current = shots.find((s) => s.key === selected) ?? shots[0];
  const index = current ? shots.indexOf(current) : -1;
  const max = extras.data?.max ?? 6;
  const extraCount = extras.data?.items.length ?? 0;
  const labels = extras.data?.labels ?? [];
  const usedLabels = new Set((extras.data?.items ?? []).map((p) => p.label));

  // Add picture form
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<string>();
  const [draftVersion, setDraftVersion] = useState(asset.version);
  const [useAs, setUseAs] = useState('');
  const [reason, setReason] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  // Remove an extra picture
  const [removing, setRemoving] = useState<Shot>();
  const [removeReason, setRemoveReason] = useState('');
  const busy = preparing || action.isPending;

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  function closeForm() {
    setAdding(false);
    setDraft(undefined);
    setUseAs('');
    setReason('');
    setError(undefined);
    action.reset();
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    setError(undefined);
    action.reset();
    if (!file) return;
    setPreparing(true);
    try {
      setDraft(await preparePhoto(file, ASSET_LIMITS));
      setDraftVersion(asset.version);
      // First suggestion: the main photo when there is none, else the first side not added yet.
      setUseAs((now) => now || (!main.data?.dataUrl ? MAIN : labels.find((l) => !usedLabels.has(l)) ?? 'Other'));
    } catch (caught) {
      setError(caught);
    } finally {
      setPreparing(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !useAs || !reason.trim() || busy) return;
    setError(undefined);
    try {
      if (useAs === MAIN) {
        if (draftVersion !== asset.version) throw new Error('This asset changed. Choose the picture again.');
        await action.mutateAsync({
          path: `/assets/${asset.id}/photo`,
          method: 'PUT',
          body: { dataUrl: draft, reason: reason.trim() },
          version: draftVersion,
        });
        setSelected(MAIN);
      } else {
        const added = (await action.mutateAsync({
          path: `/assets/${asset.id}/photos`,
          body: { dataUrl: draft, label: useAs, reason: reason.trim() },
        })) as { id?: string };
        if (added?.id) setSelected(added.id);
      }
      setMessage(useAs === MAIN ? 'Main photo saved.' : `${useAs} picture added.`);
      closeForm();
    } catch (caught) {
      setError(caught);
    }
  }

  async function remove(event: FormEvent) {
    event.preventDefault();
    if (!removing?.extraId || !removeReason.trim() || busy) return;
    try {
      await action.mutateAsync({
        path: `/assets/${asset.id}/photos/${removing.extraId}/remove`,
        body: { reason: removeReason.trim() },
      });
      setMessage(`${removing.label} picture removed.`);
      setRemoving(undefined);
      setRemoveReason('');
      setSelected(MAIN);
    } catch (caught) {
      setError(caught);
    }
  }

  const loading = main.isPending || extras.isPending;
  const step = (by: number) => {
    if (!shots.length) return;
    setSelected(shots[(index + by + shots.length) % shots.length]!.key);
  };

  return (
    <Panel
      title="Pictures"
      className="asset-photo-panel"
      action={
        <span className="text-xs text-gray-500">
          {shots.length ? `${shots.length} picture${shots.length === 1 ? '' : 's'}` : 'No pictures yet'}
        </span>
      }
    >
      <ErrorNotice error={main.error ?? extras.error} retry={() => void Promise.all([main.refetch(), extras.refetch()])} />
      {loading ? (
        <Loading label="Loading pictures…" />
      ) : (
        <>
          {/* Viewer: the whole picture, never cropped, on a calm background. */}
          <figure className="m-0">
            <div
              className={cx(
                'relative flex items-center justify-center overflow-hidden rounded-xl border border-gray-200 bg-gray-50',
                current ? 'h-72 sm:h-96' : 'h-28',
              )}
            >
              {current ? (
                <img
                  src={current.dataUrl}
                  alt={`${current.label} of ${asset.assetCode}`}
                  className="max-h-full max-w-full object-contain"
                />
              ) : laptop ? (
                <div className="w-32 opacity-80">
                  <GenericLaptop />
                </div>
              ) : (
                <span className="text-sm text-gray-500">No pictures of this asset yet</span>
              )}
              {shots.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={() => step(-1)}
                    aria-label="Previous picture"
                    className="absolute top-1/2 left-3 flex size-11 -translate-y-1/2 items-center justify-center rounded-full border border-gray-200 bg-white/90 text-gray-700 shadow-sm hover:bg-white"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    onClick={() => step(1)}
                    aria-label="Next picture"
                    className="absolute top-1/2 right-3 flex size-11 -translate-y-1/2 items-center justify-center rounded-full border border-gray-200 bg-white/90 text-gray-700 shadow-sm hover:bg-white"
                  >
                    ›
                  </button>
                </>
              ) : null}
            </div>
            <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-gray-700">
                {current ? (
                  <>
                    <span className="font-medium text-gray-900">{current.label}</span>
                    {current.date ? <span className="text-gray-500"> · {displayDate(current.date)}</span> : null}
                    {current.by ? <span className="text-gray-500"> · {current.by}</span> : null}
                  </>
                ) : laptop ? (
                  <span className="text-gray-500">Generic illustration, not the actual asset</span>
                ) : null}
              </span>
              {current ? (
                <span className="flex gap-2">
                  <button
                    type="button"
                    className={buttonClass('ghost', 'sm')}
                    onClick={() => saveJpeg(`${asset.assetCode}-${current.label.toLowerCase().replace(/\s+/g, '-')}.jpg`, current.dataUrl)}
                  >
                    Download
                  </button>
                  {manage && current.extraId ? (
                    <button
                      type="button"
                      className="rounded-lg px-3 text-xs font-medium text-red-700 transition-colors hover:bg-red-50"
                      onClick={() => {
                        setRemoving(current);
                        setRemoveReason('');
                      }}
                    >
                      Remove
                    </button>
                  ) : null}
                </span>
              ) : null}
            </figcaption>
          </figure>

          {/* Thumbnails: main photo first, then each side. */}
          {shots.length > 1 ? (
            <ul className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="All pictures">
              {shots.map((shot) => (
                <li key={shot.key} className="flex-none">
                  <button
                    type="button"
                    onClick={() => setSelected(shot.key)}
                    aria-pressed={shot.key === current?.key}
                    className={cx(
                      'block w-20 overflow-hidden rounded-lg border bg-gray-50 text-left',
                      shot.key === current?.key ? 'border-navy-700 ring-2 ring-navy-200' : 'border-gray-200 hover:border-gray-300',
                    )}
                  >
                    <img src={shot.dataUrl} alt="" className="h-14 w-full object-cover" />
                    <span className="block truncate px-1.5 py-1 text-[11px] text-gray-700">{shot.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {removing ? (
            <form onSubmit={remove} className="mt-4 rounded-xl border border-red-100 bg-red-50/40 p-4">
              <Field label={`Why remove the ${removing.label} picture?`} htmlFor={`remove-picture-${asset.id}`}>
                <input
                  id={`remove-picture-${asset.id}`}
                  className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                  value={removeReason}
                  onChange={(e) => setRemoveReason(e.target.value)}
                  maxLength={1000}
                  placeholder="For example: blurred, wrong asset"
                />
              </Field>
              <div className="mt-3 flex gap-2">
                <button type="submit" className={buttonClass('danger', 'sm')} disabled={busy || !removeReason.trim()}>
                  {action.isPending ? 'Removing…' : 'Remove picture'}
                </button>
                <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setRemoving(undefined)}>
                  Keep it
                </button>
              </div>
            </form>
          ) : null}

          {message ? (
            <p className={cx(noticeClass('success'), 'mt-3')} role="status">
              {message}
            </p>
          ) : null}

          {/* One form for every picture: main photo or one side. */}
          {manage && !adding ? (
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-gray-100 pt-4">
              <button type="button" className={cx(buttonClass('secondary'), 'gap-2')} onClick={() => setAdding(true)}>
                <CameraIcon />
                Add picture
              </button>
              <span className="text-xs text-gray-500">
                Main photo plus up to {max} more (front, back, screen, serial label…) · {extraCount} of {max} added
              </span>
            </div>
          ) : null}
          {manage && adding ? (
            <form onSubmit={save} className="mt-4 rounded-xl border border-gray-200 bg-gray-50/60 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={cx(buttonClass('secondary', 'sm'), 'gap-2')} disabled={busy} onClick={() => cameraInput.current?.click()}>
                  <CameraIcon />
                  Take photo
                </button>
                <button type="button" className={buttonClass('secondary', 'sm')} disabled={busy} onClick={() => fileInput.current?.click()}>
                  Choose file
                </button>
                <span className="text-xs text-gray-500">JPEG or PNG up to 10 MB; resized on your device and location data removed.</span>
                <input
                  ref={cameraInput}
                  className="asset-photo-camera-input"
                  type="file"
                  accept="image/jpeg,image/png"
                  capture="environment"
                  tabIndex={-1}
                  aria-label="Take a photo of this asset"
                  onChange={(e) => void choose(e)}
                />
                <input
                  ref={fileInput}
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png"
                  tabIndex={-1}
                  aria-label="Choose a picture of this asset"
                  onChange={(e) => void choose(e)}
                />
              </div>
              {preparing ? <Loading label="Preparing picture…" /> : null}
              {draft ? (
                <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
                  <div className="flex h-44 items-center justify-center overflow-hidden rounded-lg border border-gray-200 bg-white">
                    <img src={draft} alt="New picture preview" className="max-h-full max-w-full object-contain" />
                  </div>
                  <div className="flex flex-col gap-3">
                    <Field label="Use this picture as" htmlFor={`picture-use-${asset.id}`}>
                      <select
                        id={`picture-use-${asset.id}`}
                        value={useAs}
                        onChange={(e) => setUseAs(e.target.value)}
                        className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                      >
                        <option value={MAIN}>{main.data?.dataUrl ? 'Main photo (replaces the current one)' : 'Main photo'}</option>
                        {labels.map((l) => (
                          <option key={l} value={l} disabled={extraCount >= max}>
                            {l}
                            {usedLabels.has(l) ? ' (already added)' : ''}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Reason" htmlFor={`picture-reason-${asset.id}`}>
                      <input
                        id={`picture-reason-${asset.id}`}
                        className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        maxLength={1000}
                        placeholder="For example: condition check at handover"
                      />
                    </Field>
                    {extraCount >= max && useAs !== MAIN ? (
                      <p className="text-xs text-red-700">This asset already has {max} more pictures. Remove one first, or use this as the main photo.</p>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <ErrorNotice error={error ?? action.error} />
              <div className="mt-4 flex gap-2">
                <button
                  type="submit"
                  className={buttonClass('primary', 'sm')}
                  disabled={busy || !draft || !useAs || !reason.trim() || (useAs !== MAIN && extraCount >= max)}
                >
                  {action.isPending ? 'Saving…' : 'Save picture'}
                </button>
                <button type="button" className={buttonClass('secondary', 'sm')} disabled={action.isPending} onClick={closeForm}>
                  Cancel
                </button>
              </div>
            </form>
          ) : null}
        </>
      )}
    </Panel>
  );
}
