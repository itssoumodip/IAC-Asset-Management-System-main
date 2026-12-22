import { Controller, ForbiddenException, Get, Inject, Injectable, Req, UseGuards } from '@nestjs/common';
import { Db } from './db';
import { inrRates, toInr } from './exchange-rates';
import { forecast, unusedSeats, type PlanRow } from './management-report';
import { pageRestrictions } from './page-fields';
import { AuthRequest, SessionGuard } from './security';
import { PERIOD_MONTHS } from './subscription-periods';
import { canViewInvoices, canViewSubscriptions } from './subscriptions';

const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const TOP = 8;
const round2 = (n: number) => Math.round(n * 100) / 100;

type Plan = PlanRow & { vendor: string | null; responsible: boolean; departments: string | null };
type Group = { label: string | null; yearly: number; count: number };

/** Yearly cost and number of plans under each label, dearest first; blank labels share one row. */
export function groupPlans<T extends { yearly: number | null }>(plans: T[], label: (plan: T) => string | null): Group[] {
  const groups = new Map<string, Group>();
  for (const plan of plans) {
    const name = label(plan)?.trim() || null;
    const key = (name ?? '').toLowerCase();
    const group = groups.get(key) ?? { label: name, yearly: 0, count: 0 };
    group.yearly = round2(group.yearly + (plan.yearly ?? 0));
    group.count++;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.yearly - a.yearly || b.count - a.count);
}

/**
 * The detail of the dashboards' Subscription insights section. The payment forecast and unused
 * seats are the Management report's own calculations, so both pages always agree.
 */
@Injectable()
export class SubscriptionInsightsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async read(req: AuthRequest) {
    if (!canViewSubscriptions(req.user)) throw new ForbiddenException('Insufficient permission');
    const invoices = canViewInvoices(req.user);
    const [[{ today }], { hidden }, fx, rows, billed, [invoiceCounts]] = await Promise.all([
      this.db.query(`SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS today`),
      pageRestrictions(this.db, req.user, 'subscription'),
      inrRates(this.db),
      this.db.query(
        `SELECT s.id, s.name, s.vendor, s.billing_cycle AS cycle, s.cost::float8 AS cost, s.currency,
                s.auto_renew AS "autoRenew", to_char(s.renewal_date, 'YYYY-MM-DD') AS "renewalDate", s.audience,
                s.seats_total AS "seatsTotal", s.responsible_user_id IS NOT NULL AS responsible,
                (SELECT count(*)::int FROM subscription_assignments sa
                  WHERE sa.subscription_id = s.id AND sa.ended_at IS NULL) AS "seatsUsed",
                coalesce((SELECT string_agg(d.name, ', ' ORDER BY d.name) FROM subscription_departments sd
                           JOIN departments d ON d.id = sd.department_id WHERE sd.subscription_id = s.id),
                         (SELECT d.name FROM departments d WHERE d.id = s.department_id)) AS departments
           FROM subscriptions s WHERE s.status IN ('ACTIVE', 'TRIAL') ORDER BY s.name`,
      ) as Promise<Plan[]>,
      // What was really billed: by the month the invoice covers, else the month it was added.
      invoices
        ? this.db.query(
            `WITH m AS (SELECT generate_series(date_trunc('month', ${TODAY}) - interval '11 months', date_trunc('month', ${TODAY}), interval '1 month')::date AS month),
                  i AS (SELECT date_trunc('month', coalesce(si.period_start, (si.uploaded_at AT TIME ZONE 'Asia/Kolkata')::date))::date AS month,
                               si.currency, sum(si.amount)::float8 AS amount
                          FROM subscription_invoices si WHERE si.status <> 'REJECTED' GROUP BY 1, 2)
             SELECT to_char(m.month, 'YYYY-MM-DD') AS month, i.currency, i.amount
               FROM m LEFT JOIN i ON i.month = m.month ORDER BY m.month`,
          )
        : [],
      invoices
        ? this.db.query(
            `SELECT (SELECT count(*)::int FROM subscription_invoices WHERE status = 'PENDING') AS pending,
                    count(*)::int AS "withoutInvoice"
               FROM subscriptions s WHERE s.status IN ('ACTIVE', 'TRIAL') AND s.billing_cycle <> 'FREE'
                AND NOT EXISTS (SELECT 1 FROM subscription_invoices si WHERE si.subscription_id = s.id AND si.status <> 'REJECTED')`,
          )
        : [null],
    ]);
    const noCost = hidden.has('cost');
    const plans = rows.map((p) => {
      const step = PERIOD_MONTHS[p.cycle];
      const inr = toInr(p.cost, p.currency, fx.rates);
      return { ...p, yearly: step && inr != null ? round2(inr * (12 / step)) : null };
    });
    const paid = forecast(rows, today, fx.rates);
    const seats = unusedSeats(rows, fx.rates);
    const billedByMonth = new Map<string, number>();
    for (const row of billed as { month: string; currency: string | null; amount: number | null }[])
      billedByMonth.set(
        row.month,
        round2((billedByMonth.get(row.month) ?? 0) + (toInr(row.amount, row.currency ?? 'INR', fx.rates) ?? 0)),
      );
    const recurring = plans.filter((p) => PERIOD_MONTHS[p.cycle]);
    return {
      autoRenew: hidden.has('renewal') ? null : recurring.filter((p) => p.autoRenew).length,
      // The month a plan falls in is its renewal date, so this goes when either field is hidden.
      payments: noCost || hidden.has('renewal') ? null : paid,
      dearest: noCost
        ? null
        : plans
            .filter((p) => p.yearly)
            .sort((a, b) => b.yearly! - a.yearly!)
            .slice(0, TOP)
            .map((p) => ({ id: p.id, name: p.name, yearly: p.yearly! })),
      vendors: noCost || hidden.has('vendor') ? null : groupPlans(plans, (p) => p.vendor).slice(0, TOP),
      audiences:
        noCost || hidden.has('department')
          ? null
          : groupPlans(plans, (p) =>
              p.audience === 'ORGANISATION' ? 'Everyone' : p.audience === 'PEOPLE' ? 'Named people' : p.departments,
            ).slice(0, TOP),
      seats: hidden.has('seats')
        ? null
        : noCost
          ? { ...seats, yearly: null, items: seats.items.map((i) => ({ ...i, yearly: null })) }
          : seats,
      billed: !invoices || noCost ? null : [...billedByMonth].map(([month, amount]) => ({ month, amount })),
      invoices: invoiceCounts ?? null,
      missing: {
        cost: noCost ? null : recurring.filter((p) => p.cost == null).length,
        renewal: hidden.has('renewal') ? null : recurring.filter((p) => !p.renewalDate).length,
        responsible: hidden.has('responsible') ? null : plans.filter((p) => !p.responsible).length,
        vendor: hidden.has('vendor') ? null : plans.filter((p) => !p.vendor).length,
      },
    };
  }
}

@Controller('subscription-insights')
@UseGuards(SessionGuard)
export class SubscriptionInsightsController {
  constructor(@Inject(SubscriptionInsightsService) private readonly service: SubscriptionInsightsService) {}

  @Get()
  read(@Req() req: AuthRequest) {
    return this.service.read(req);
  }
}
