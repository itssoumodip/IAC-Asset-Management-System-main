import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { can, useSession } from '../session';
import type { Asset, Ticket, User } from '../types';
import { BarList, Card, EmptyChart, StatTile } from './charts';
import {
  AttentionList,
  FigureStrip,
  OverviewDashboard,
  RegisterCharts,
  openLink,
  type AttentionItem,
} from './OverviewDashboard';
import { SupportInsights } from './SupportInsights';
import { AssetInsights, type InsightsVariant } from './Insights';
import { AssetCareCard, canSeeInsurance, canSeeWarranty } from './AssetCare';
import { SubscriptionInsights } from './SubscriptionInsights';
import { SubscriptionsCard, canViewSubscriptions } from './Subscriptions';
import {
  AuditorDashboard,
  DashboardHeader,
  DashboardSlots,
  DashboardTabs,
  EmptyWithAction,
  FinanceDashboard,
  FinanceWork,
  FinanceOverviewCard,
  InsurerDashboard,
  ProcurementDashboard,
  StoreDashboard,
} from './RoleDashboards';
import { Badge, ErrorNotice, Loading, buttonClass, cx, displayDate, noticeClass } from './ui';
import { AssetPicture } from './AssetPicture';
import { DepreciationOverview } from './FinanceDashboard';
import { dashboardFy } from '../finance-dashboard';
import { WaitingOnYou, useWaitingKeys } from './WaitingOnYou';

interface Summary {
  assets?: {
    total: number;
    assigned: number;
    pendingAcknowledgements: number;
    warrantyExpiring: number;
  };
  tickets?: {
    total: number;
    open: number;
    inProgress: number;
    completed: number;
    unassigned: number;
  };
}
interface TeamData {
  assetsByTeam: {
    teamId: string;
    teamName: string;
    status: string;
    count: number;
    value: number;
  }[];
  needsAttention: {
    pendingFinance: number;
    leftHoldersWithAssets: number;
    warrantyExpiring30: number;
    amcExpiring30: number;
  };
  openTickets: number;
}
interface MaintenanceSummary {
  items: {
    id: string;
    title: string;
    assetCode: string;
    assetId: string;
    nextDue: string;
    daysUntilDue: number;
  }[];
  summary: { overdue: number; dueThisWeek: number; active: number; doneThisMonth: number };
}

const plain = (n: number) => n.toLocaleString('en-IN');
const priorityTone: Record<string, string> = { HIGH: 'HIGH', MEDIUM: 'IN_PROGRESS', LOW: 'OPEN' };

function useSummary() {
  return useQuery({
    queryKey: ['dashboard'],
    queryFn: ({ signal }) => api<Summary>('/dashboard', { signal }),
  });
}

/**
 * Each role dashboard in the same order: title, asset insights (charts over the assets that
 * person may see), the role's own panels, warranty / subscriptions, and support tickets last.
 */
function withInsights(dashboard: ReactNode, variant: InsightsVariant, showDepreciation = false) {
  return (
    <WithInsights dashboard={dashboard} variant={variant} showDepreciation={showDepreciation} />
  );
}
function WithInsights({
  dashboard,
  variant,
  showDepreciation,
}: {
  dashboard: ReactNode;
  variant: InsightsVariant;
  showDepreciation: boolean;
}) {
  const { user } = useSession();
  return (
    <DashboardSlots.Provider
      value={{
        top: <AssetInsights variant={variant} />,
        // One tab each; left out for people who may not see them.
        // A short summary on the Overview tab; the full report is the Depreciation page.
        depreciation: showDepreciation ? <FinanceOverviewCard /> : undefined,
        care: canSeeWarranty(user) || canSeeInsurance(user) ? <AssetCareCard /> : undefined,
        subscriptions: canViewSubscriptions(user) ? <SubscriptionInsights /> : undefined,
        extras: (
          <>
            {/* Warranty, AMC and insurance needing attention; hides itself for people without access. */}
            <AssetCareCard />
            {/* Subscriptions for those who may view them (IT, admins, Finance, leadership, auditors). */}
            <SubscriptionsCard />
          </>
        ),
      }}
    >
      {dashboard}
    </DashboardSlots.Provider>
  );
}

/** True when the person gets the plain employee home page (no dashboard). */
export function employeeHome(user: User | undefined) {
  const roles = user?.roles ?? [];
  return (
    !can(user, 'report.view') &&
    !can(user, 'ticket.work') &&
    !['FINANCE', 'STORE', 'PROCUREMENT', 'AUDITOR', 'INSURER'].some((r) =>
      roles.includes(r as never),
    )
  );
}

/**
 * The home page for the person's role (most specific role first). Finance, Executive, Auditor and
 * super admin also get the full depreciation report (both books) on this same page.
 */
export function UserDashboard() {
  const { user } = useSession();
  // Development only: preview another role's dashboard with ?as=<role> (team, finance, store…).
  if (import.meta.env.DEV) {
    const as = new URLSearchParams(window.location.search).get('as');
    if (as === 'overview')
      return (
        <OverviewDashboard
          assetCare={<AssetCareCard />}
          subscriptions={canViewSubscriptions(user) ? <SubscriptionInsights /> : undefined}
          assetInsights={<AssetInsights variant="overview" pickers={false} />}
          depreciation={
            can(user, 'finance.dashboard_view')
              ? (fy, team) => <DepreciationOverview fy={dashboardFy(fy, new Date())} teamId={team} />
              : undefined
          }
        />
      );
    if (as === 'team') return withInsights(<TeamDashboard />, 'team');
    if (as === 'employee') return <EmployeeDashboard />;
    if (as === 'finance') return <FinanceHome />;
    if (as === 'store') return withInsights(<StoreDashboard />, 'store');
    if (as === 'auditor')
      return withInsights(<AuditorDashboard />, 'auditor', can(user, 'finance.dashboard_view'));
    if (as === 'insurer') return withInsights(<InsurerDashboard />, 'insurer');
    if (as === 'procurement') return withInsights(<ProcurementDashboard />, 'procurement');
  }
  const roles = user?.roles ?? [];
  // Most specific first. Someone with several roles gets the one closest to their daily work.
  // Finance and Auditor can also open warranty reporting (report.view), but their dashboard
  // fits their daily work better than the organisation overview.
  const overview = roles.includes('SUPER_ADMIN') || roles.includes('EXECUTIVE');
  // Finance sees the same dashboard as admins (Overview, Needs attention, insights, Depreciation),
  // with its own review queue as the first tab and no Tickets tab.
  if (!overview && roles.includes('FINANCE')) return <FinanceHome />;
  if (!overview && roles.includes('AUDITOR') && !can(user, 'ticket.work'))
    return withInsights(<AuditorDashboard />, 'auditor', can(user, 'finance.dashboard_view'));
  if (can(user, 'report.view'))
    return (
      <OverviewDashboard
        assetCare={<AssetCareCard />}
        subscriptions={canViewSubscriptions(user) ? <SubscriptionInsights /> : undefined}
        assetInsights={<AssetInsights variant="overview" pickers={false} />}
          depreciation={
            can(user, 'finance.dashboard_view')
              ? (fy, team) => <DepreciationOverview fy={dashboardFy(fy, new Date())} teamId={team} />
              : undefined
          }
      />
    );
  if (roles.includes('FINANCE')) return withInsights(<FinanceDashboard />, 'finance', true);
  if (can(user, 'ticket.work') && user?.teams?.length) return withInsights(<TeamDashboard />, 'team');
  if (roles.includes('TECHNICIAN')) return <EmployeeDashboard needsTeam />;
  if (roles.includes('STORE')) return withInsights(<StoreDashboard />, 'store');
  if (roles.includes('PROCUREMENT')) return withInsights(<ProcurementDashboard />, 'procurement');
  if (roles.includes('AUDITOR')) return withInsights(<AuditorDashboard />, 'auditor');
  if (roles.includes('INSURER')) return withInsights(<InsurerDashboard />, 'insurer');
  // Employees only hold items and raise requests: a simple home page, no dashboard or charts.
  return <EmployeeDashboard />;
}

/** Finance's home: the organisation dashboard with Finance work first and no Tickets. */
function FinanceHome() {
  const { user } = useSession();
  return (
    <OverviewDashboard
      work={{ label: 'Finance work', content: <FinanceWork /> }}
      showTickets={can(user, 'ticket.work')}
      assetCare={<AssetCareCard />}
      subscriptions={canViewSubscriptions(user) ? <SubscriptionInsights /> : undefined}
      assetInsights={<AssetInsights variant="finance" pickers={false} />}
      depreciation={
        can(user, 'finance.dashboard_view')
          ? (fy, team) => <DepreciationOverview fy={dashboardFy(fy, new Date())} teamId={team} />
          : undefined
      }
    />
  );
}

/** Team members and leads (IT, Admin…): their queue, their team's assets and what needs action. */
function TeamDashboard() {
  const { user } = useSession();
  const summary = useSummary();
  const team = useQuery({
    queryKey: ['dashboard', 'team'],
    queryFn: ({ signal }) => api<TeamData>('/dashboard/team', { signal }),
  });
  const tickets = useQuery({
    queryKey: ['dashboard', 'team-tickets'],
    queryFn: ({ signal }) => api<{ items: Ticket[] }>('/tickets?limit=50', { signal }),
  });
  const maintenance = useQuery({
    queryKey: ['maintenance', 'upcoming'],
    queryFn: ({ signal }) => api<MaintenanceSummary>('/maintenance?view=upcoming', { signal }),
  });
  const requests = useQuery({
    queryKey: ['request-queue'],
    queryFn: ({ signal }) =>
      api<{ toDecide: unknown[]; toFulfil: unknown[] }>('/requests/queue', { signal }),
  });
  // Same query (and cache) as the Asset insights tab, for every team the person can see.
  const insights = useQuery({
    queryKey: ['dashboard', 'insights', '', ''],
    queryFn: ({ signal }) =>
      api<{
        live: number;
        verified?: { within12m: number; never: number };
        topHolders: { userId: string; name: string; count: number; department: string | null }[];
      }>('/dashboard/insights', { signal }),
    staleTime: 60_000,
  });
  const ins = insights.data;
  const checkedPct =
    ins?.verified && ins.live ? Math.round((ins.verified.within12m / ins.live) * 100) : null;
  const take = useAction();
  const open = (tickets.data?.items ?? []).filter((t) => t.status !== 'COMPLETED');
  const mine = open.filter((t) => t.ownerId === user?.id);
  const unowned = open.filter((t) => !t.ownerId);
  const queue = [...unowned, ...open.filter((t) => t.ownerId)].slice(0, 8);
  const att = team.data?.needsAttention;
  const statusTotals = new Map<string, number>();
  for (const row of team.data?.assetsByTeam ?? [])
    statusTotals.set(row.status, (statusTotals.get(row.status) ?? 0) + row.count);
  const teamAssets = [...statusTotals.values()].reduce((s, n) => s + n, 0);
  const mnt = maintenance.data?.summary;
  const teamNames = (user?.teams ?? []).map((t) => t.teamCode).join(', ');

  // Only what "Waiting on you" above the tabs does not list already.
  const waiting = useWaitingKeys();
  const attentionItems: AttentionItem[] = [
    {
      label: 'Requests waiting for your decision',
      count: requests.data?.toDecide.length,
      waits: 'request_lines_decide',
      to: '/requests?tab=team',
      tone: 'warning',
    },
    {
      label: 'Approved requests to hand over',
      count: requests.data?.toFulfil.length,
      waits: 'request_handover',
      to: '/requests?tab=team',
      tone: 'warning',
    },
    {
      label: 'Tickets without an owner',
      count: unowned.length,
      waits: 'tickets_unowned',
      to: '/tickets?unowned=1',
      tone: 'warning',
    },
    {
      label: 'Maintenance overdue',
      count: mnt?.overdue,
      to: '/maintenance',
      tone: 'danger',
    },
    {
      label: 'Assets with people who have left',
      count: att?.leftHoldersWithAssets,
      to: '/assets?attention=left_holder',
      tone: 'danger',
    },
    {
      label: 'Waiting for Finance review',
      count: att?.pendingFinance,
      waits: 'finance_review',
      to: '/assets?attention=finance_pending',
      tone: 'neutral',
    },
    {
      label: 'Warranty ending in 30 days',
      count: att?.warrantyExpiring30,
      to: '/warranty-expiry?show=due30',
      tone: 'warning',
    },
    {
      label: 'AMC ending in 30 days',
      count: att?.amcExpiring30,
      to: '/warranty-expiry?cover=amc&show=due30',
      tone: 'warning',
    },
    {
      label: 'Not yet confirmed by the holder',
      count: summary.data?.assets?.pendingAcknowledgements,
      to: '/assets?attention=unconfirmed',
      tone: 'neutral',
    },
  ];
  const attentionNow = attentionItems.filter(
    (i) => (i.count ?? 0) > 0 && !(i.waits && waiting.has(i.waits)),
  );
  const needsAttention = attentionNow.length ? (
    <Card title="Needs attention">
      <AttentionList items={attentionNow} />
    </Card>
  ) : null;

  return (
    <div className="flex flex-col gap-6">
      <DashboardHeader
        title={teamNames ? `${teamNames} team` : 'Your team'}
        actions={
          <>
            <Link to="/tickets" className={buttonClass('secondary')}>
              Support desk
            </Link>
            {can(user, 'asset.create') ? (
              <Link to="/assets/new" className={buttonClass()}>
                Add asset
              </Link>
            ) : null}
          </>
        }
      />
      <ErrorNotice
        error={summary.error ?? team.error ?? tickets.error}
        retry={() => void team.refetch()}
      />
      {team.isPending || tickets.isPending ? (
        <Loading label="Loading your team…" />
      ) : (
        <DashboardTabs
          overview={
            <>
              {needsAttention}
              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <StatTile
                    label="Team assets"
                    value={plain(teamAssets)}
                    detail="Owned by your team"
                    to="/assets"
                  />
                  <StatTile
                    label="Open tickets"
                    value={plain(open.length)}
                    detail={`${unowned.length} without an owner`}
                    to="/tickets"
                  />
                  <StatTile
                    label="Maintenance due"
                    value={plain((mnt?.overdue ?? 0) + (mnt?.dueThisWeek ?? 0))}
                    detail={mnt?.overdue ? `${mnt.overdue} overdue` : 'This week'}
                    to="/maintenance"
                  />
                  <StatTile
                    label="Checked this year"
                    value={checkedPct == null ? '—' : `${checkedPct}%`}
                    detail={
                      ins?.verified
                        ? `${plain(ins.verified.never)} never checked`
                        : 'Photo or stocktake'
                    }
                    to="/assets?verified=no"
                  />
                </div>
                <FigureStrip
                  items={[
                    {
                      label: 'Assigned to you',
                      value: plain(mine.length),
                      detail: 'Tickets you own',
                      to: '/tickets',
                    },
                    {
                      label: 'Requests to decide',
                      value: requests.data ? plain(requests.data.toDecide.length) : '—',
                      detail: requests.data
                        ? `${plain(requests.data.toFulfil.length)} approved to hand over`
                        : 'From your team',
                      to: '/requests?tab=team',
                    },
                    {
                      label: 'Not yet confirmed',
                      value: plain(summary.data?.assets?.pendingAcknowledgements ?? 0),
                      detail: 'Waiting for the holder',
                      to: '/assets?attention=unconfirmed',
                    },
                    {
                      label: 'Held by people who left',
                      value: plain(att?.leftHoldersWithAssets ?? 0),
                      detail: 'Assets to recover',
                      to: '/assets?attention=left_holder',
                    },
                  ]}
                />
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <Card title="Team assets by status">
                  <BarList
                    valueLabel="Assets"
                    empty="Your team has no assets yet"
                    items={[...statusTotals.entries()].map(([status, count]) => ({
                      label: status,
                      value: count,
                      note: teamAssets ? `${Math.round((count / teamAssets) * 100)}%` : undefined,
                      to: `/assets?status=${encodeURIComponent(status)}`,
                    }))}
                  />
                </Card>
                <MaintenanceCard maintenance={maintenance.data} />
              </div>
              <RegisterCharts
                first={
                  <Card
                    title="Who holds the most"
                    action={openLink('/people?holding=assets', 'View all')}
                  >
                    <BarList
                      valueLabel="Assets held"
                      empty="Nobody holds a team asset yet"
                      items={(ins?.topHolders ?? []).slice(0, 8).map((h) => ({
                        label: h.name,
                        value: h.count,
                        note: h.department ?? undefined,
                        to: `/assets?holderId=${h.userId}`,
                      }))}
                    />
                  </Card>
                }
              />
            </>
          }
          sections={[
            {
              key: 'support',
              label: 'Support desk',
              badge: unowned.length || undefined,
              // The queue to work from, then the desk's charts.
              content: (
                <>
                  <Card
                    title="Support queue"
                    action={openLink('/tickets', 'View all')}
                  >
                    <ErrorNotice error={take.error} />
                    {queue.length ? (
                      <ul className="divide-y divide-gray-100">
                        {queue.map((t) => (
                          <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5">
                            <div className="min-w-0 flex-1">
                              <Link
                                to={`/tickets/${t.id}`}
                                className="block truncate text-sm font-medium text-gray-900 no-underline hover:text-navy-700"
                              >
                                {t.subject}
                              </Link>
                              <span className="text-xs text-gray-500">
                                #{t.ticketNumber} · {t.createdAt ? displayDate(t.createdAt) : ''}
                              </span>
                            </div>
                            <Badge
                              value={priorityTone[t.priority] ?? t.priority}
                              label={t.priority.toLowerCase()}
                            />
                            {t.ownerId ? (
                              <span className="w-24 text-right text-xs text-gray-500">
                                {t.ownerId === user?.id ? 'You' : 'Owned'}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className={cx(buttonClass('secondary', 'sm'), 'w-24')}
                                disabled={take.isPending}
                                onClick={() =>
                                  void take
                                    .mutateAsync({
                                      path: `/tickets/${t.id}/owner`,
                                      method: 'PATCH',
                                      body: { ownerId: user?.id },
                                      version: t.version,
                                    })
                                    .then(
                                      () => tickets.refetch(),
                                      () => undefined,
                                    )
                                }
                              >
                                Take it
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <EmptyChart>No open tickets for your team</EmptyChart>
                    )}
                  </Card>
                  <SupportInsights />
                </>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}

/** Maintenance due soon, for the team dashboard. */
function MaintenanceCard({ maintenance }: { maintenance?: MaintenanceSummary }) {
  return (
    <Card
      title="Maintenance in the next 30 days"
      action={openLink('/maintenance', 'Open')}
    >
      {maintenance?.items.length ? (
        <ul className="divide-y divide-gray-100">
          {maintenance.items.slice(0, 6).map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2.5 text-sm">
              <AssetPicture assetId={m.assetId} size={32} />
              <Link
                to={`/assets/${m.assetId}`}
                className="font-medium text-navy-700 no-underline hover:text-navy-500"
              >
                {m.assetCode}
              </Link>
              <span className="min-w-0 flex-1 truncate text-gray-700">{m.title}</span>
              <span
                className={cx(
                  'text-xs',
                  m.daysUntilDue < 0 ? 'font-medium text-red-700' : 'text-gray-500',
                )}
              >
                {m.daysUntilDue < 0 ? `${-m.daysUntilDue} ${m.daysUntilDue === -1 ? 'day' : 'days'} overdue` : displayDate(m.nextDue)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyChart>Nothing due in the next 30 days</EmptyChart>
      )}
    </Card>
  );
}

/**
 * Everyone else (employees): not a dashboard, just what they need. Items to confirm, the
 * equipment they hold and their own support requests, on one page with no tabs or charts.
 */
function EmployeeDashboard({ needsTeam = false }: { needsTeam?: boolean }) {
  const { user } = useSession();
  const summary = useSummary();
  const assets = useQuery({
    // Exactly what this person holds (not the first page of everything they can see).
    queryKey: ['my-assets', user?.id],
    queryFn: ({ signal }) =>
      api<{ items: Asset[] }>(`/assets?holderId=${encodeURIComponent(user?.id ?? '')}&limit=100`, {
        signal,
      }),
    enabled: !!user?.id,
  });
  const tickets = useQuery({
    queryKey: ['dashboard', 'my-tickets'],
    queryFn: ({ signal }) => api<{ items: Ticket[] }>('/tickets?limit=25', { signal }),
  });
  const mine = (assets.data?.items ?? []).filter((a) => a.currentAssignment?.userId === user?.id);
  const toConfirm = mine.filter((a) => a.currentAssignment?.acknowledgement === 'PENDING');
  const requests = tickets.data?.items ?? [];
  const openRequests = requests.filter((t) => t.status !== 'COMPLETED');

  return (
    <div className="flex flex-col gap-6">
      <DashboardHeader
        title="Your workspace"
        actions={
          <>
            <Link to="/requests?tab=new" className={buttonClass('secondary')}>
              Request an item
            </Link>
            <Link to="/tickets/new" className={buttonClass()}>
              Report a problem
            </Link>
          </>
        }
      />
      {needsTeam ? (
        <div className={cx(noticeClass('warning'), '!mb-0')} role="note">
          You are a Technician but not in a team yet, so no tickets can be given to you. Ask an admin to add you to
          a team.
        </div>
      ) : null}
      <ErrorNotice
        error={summary.error ?? assets.error ?? tickets.error}
        retry={() => void assets.refetch()}
      />

      {/* Approvals as a reporting manager or named approver, requests sent back, items to confirm. */}
      <WaitingOnYou />

      <div className="grid grid-cols-3 gap-2 sm:gap-3 max-[650px]:[&>*]:px-3">
        <StatTile
          label="With you"
          value={plain(mine.length)}
          detail="Items in your care"
          to="/my-assets"
        />
        <StatTile
          label="To confirm"
          value={plain(toConfirm.length)}
          detail="Waiting for you"
          to="/my-assets"
        />
        <StatTile
          label="Open tickets"
          value={plain(openRequests.length)}
          detail="Problems you reported"
          to="/tickets"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2 [&>*]:h-full">
        <Card
          title="Your equipment"
          action={openLink('/my-assets', 'View all')}
        >
          {assets.isPending ? (
            <Loading />
          ) : mine.length ? (
            <ul className="divide-y divide-gray-100">
              {mine.slice(0, 6).map((a) => (
                <li key={a.id} className="flex items-center gap-3 py-2.5">
                  <AssetPicture assetId={a.id} hasPhoto={a.hasPhoto} size={36} />
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/assets/${a.id}`}
                      className="text-sm font-medium text-navy-700 no-underline hover:text-navy-500"
                    >
                      {a.assetCode}
                    </Link>
                    <span className="block truncate text-xs text-gray-500">{a.description}</span>
                  </div>
                  {a.currentAssignment?.acknowledgement === 'PENDING' ? (
                    <Badge value="PENDING" label="To confirm" />
                  ) : a.currentAssignment?.acknowledgement === 'DISPUTED' ? (
                    <Badge value="DISPUTED" label="Reported" />
                  ) : (
                    <Badge value="ACCEPTED" label="Confirmed" />
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyWithAction
              text="No equipment is assigned to you yet."
              to="/requests?tab=new"
              label="Request an item"
            />
          )}
        </Card>
        <Card
          title="Your support tickets"
          action={openLink('/tickets', 'View all')}
        >
          {tickets.isPending ? (
            <Loading />
          ) : requests.length ? (
            <ul className="divide-y divide-gray-100">
              {requests.slice(0, 6).map((t) => (
                <li key={t.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/tickets/${t.id}`}
                      className="block truncate text-sm font-medium text-gray-900 no-underline hover:text-navy-700"
                    >
                      {t.subject}
                    </Link>
                    <span className="text-xs text-gray-500">
                      #{t.ticketNumber}
                      {t.updatedAt ? ` · updated ${displayDate(t.updatedAt)}` : ''}
                    </span>
                  </div>
                  <Badge value={t.status} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyWithAction
              text="You have not reported any problems."
              to="/tickets/new"
              label="Report a problem"
            />
          )}
        </Card>
      </div>
    </div>
  );
}
