import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useSession } from '../session';
import type { ScanView } from '../types';
import { GenericLaptop } from './AssetPhoto';
import { Avatar, Badge, Empty, ErrorNotice, Loading, Panel, buttonClass, displayDate, noticeClass, cx } from './ui';

const NOT_FOUND = 'Asset not found. Check the sticker or contact IT.';
const RETIRED = 'This asset is no longer in service.';
const LOST = 'This asset is marked lost or stolen. Please hand it to IT.';
const PHOTO_PATTERN = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const isNotFoundError = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 422);
function ScanPhoto({ code, scan }: { code: string; scan: ScanView }) {
  const query = useQuery({
    queryKey: ['scan-photo', code],
    queryFn: ({ signal }) =>
      api<{ dataUrl: string | null }>(`/scan/${encodeURIComponent(code)}/photo`, { signal }),
    enabled: scan.hasPhoto,
  });
  const photo = query.data?.dataUrl;
  // No photo and no drawing for this type: leave the space out instead of an empty box.
  if (!scan.hasPhoto && !/laptop|notebook/i.test(scan.assetType)) return null;
  return (
    <div className={cx('asset-photo-stage', !scan.hasPhoto && '[&>svg]:w-48')}>
      {photo && PHOTO_PATTERN.test(photo) ? (
        <img src={photo} alt={`Photo of ${scan.assetCode}`} className="asset-photo-image" />
      ) : /laptop|notebook/i.test(scan.assetType) ? (
        <GenericLaptop />
      ) : (
        <span className="asset-photo-empty" aria-hidden="true">
          ◇
        </span>
      )}
    </div>
  );
}

function roleActions(
  scan: ScanView,
  user: { id: string; roles: string[] } | undefined,
): Array<{ label: string; href: string; secondary?: boolean }> {
  const actions: Array<{ label: string; href: string; secondary?: boolean }> = [];
  const roles = user?.roles ?? [];
  const isStore = roles.includes('STORE');
  const isAuditor = roles.includes('AUDITOR');
  const isSuperAdmin = roles.includes('SUPER_ADMIN');

  if (scan.reportable) {
    actions.push({
      label: 'Report a problem',
      href: `/tickets/new?asset=${encodeURIComponent(scan.assetCode)}&assetId=${encodeURIComponent(scan.id)}`,
    });
  }

  // Receive into store: the people who may open the Store page
  if (!scan.custodian && (isStore || isSuperAdmin)) {
    actions.push({
      label: 'Receive into store',
      href: '/store',
      secondary: true,
    });
  }

  // Physical checks: the people who may open that page
  if (isAuditor || isSuperAdmin) {
    actions.push({
      label: 'Open physical checks',
      href: '/verification',
      secondary: true,
    });
  }

  // Open full record
  if (scan.canViewFull) {
    actions.push({
      label: scan.custodian?.userId === user?.id && user ? 'View my asset' : 'Open full record',
      href: `/assets/${scan.id}`,
      secondary: true,
    });
  }

  return actions;
}

export function ScanPage() {
  const { assetCode = '' } = useParams();
  const { user } = useSession();
  const query = useQuery({
    queryKey: ['scan', assetCode],
    queryFn: ({ signal }) => api<ScanView>(`/scan/${encodeURIComponent(assetCode)}`, { signal }),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });
  if (query.isPending) return <Loading label="Looking up asset..." />;
  if (isNotFoundError(query.error))
    return (
      <Empty
        title="Asset not found"
        action={
          <Link className={buttonClass('secondary')} to="/dashboard">
            Back to workspace
          </Link>
        }
      >
        {NOT_FOUND}
      </Empty>
    );
  if (query.error)
    return (
      <ErrorNotice
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      />
    );
  const scan = query.data;
  const status = scan.status.toLowerCase();
  const lostOrStolen = status === 'lost' || status === 'stolen';
  const where = scan.location
    ? scan.location.path ||
      [scan.location.site, scan.location.floor, scan.location.room].filter(Boolean).join(' · ')
    : null;
  const details: [string, string | null][] = [
    ['Category', scan.category],
    ['Type', scan.assetType],
    ['Make', [scan.manufacturer, scan.model].filter(Boolean).join(' ') || null],
    ['Asset department', scan.department],
    ['Location', where],
  ];
  const actions = roleActions(scan, user);
  return (
    <div className="scan-page">
      <Panel>
        <div className="scan-heading">
          <div>
            <p className="muted small-text">Scanned asset</p>
            <h1 className="font-semibold tracking-tight text-navy-900">{scan.assetCode}</h1>
          </div>
          <Badge value={scan.status} />
        </div>
        <ScanPhoto code={assetCode} scan={scan} />
        {scan.custodian ? (
          <section
            className="my-4 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3"
            aria-labelledby="scan-custodian-title"
          >
            <h2 id="scan-custodian-title" className="m-0 text-xs font-medium tracking-wide text-gray-500 uppercase">
              Held by
            </h2>
            <div className="mt-2 flex items-center gap-3">
              {/* Zoho photo when the viewer may see it; initials otherwise. */}
              <Avatar
                userId={scan.custodian.userId ?? ''}
                name={scan.custodian.name}
                hasPhoto={!!scan.custodian.userId && scan.custodian.hasPhoto}
                size={44}
              />
              <div className="min-w-0 leading-tight">
                <p className="m-0 truncate text-base font-semibold text-gray-900">{scan.custodian.name}</p>
                <p className="m-0 mt-0.5 truncate text-sm text-gray-600">
                  {[scan.custodian.designation, scan.custodian.department].filter(Boolean).join(' · ')}
                </p>
              </div>
            </div>
            <p className="m-0 mt-2 text-xs text-gray-500">
              {scan.custodian.acknowledgement === 'ACCEPTED'
                ? 'Assignment confirmed'
                : scan.custodian.acknowledgement === 'DISPUTED'
                  ? 'Assignment needs review'
                  : 'Assignment awaiting confirmation'}
              {scan.custodian.assignedAt
                ? ` · Since ${displayDate(scan.custodian.assignedAt)}`
                : ''}
            </p>
          </section>
        ) : (
          <section className="my-4 rounded-xl border border-dashed border-gray-200 px-4 py-3">
            <h2 className="m-0 text-xs font-medium tracking-wide text-gray-500 uppercase">Held by</h2>
            <p className="m-0 mt-1 text-sm text-gray-600">Nobody holds this asset now.</p>
          </section>
        )}
        <dl className="scan-details [&_dd]:font-medium [&_dd]:text-gray-900 [&_dt]:shrink-0 [&_dt]:text-gray-500">
          {details
            .filter(([, value]) => value)
            .map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
        {!scan.reportable ? (
          <p className={noticeClass()} role="status">
            {lostOrStolen ? LOST : RETIRED}
          </p>
        ) : null}
        <div className="scan-actions max-[650px]:[&>a]:h-11">
          {actions.map((action, index) => (
            <Link
              key={index}
              className={cx(buttonClass(action.secondary ? 'secondary' : 'primary'), 'full')}
              to={action.href}
            >
              {action.label}
            </Link>
          ))}
        </div>
      </Panel>
    </div>
  );
}
