import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Db } from './db';
import { configuration } from './config';
import { date, parse, text, uuid } from './domain-helpers';
import { can } from './policy';
import { AuthRequest, SessionGuard, type Actor } from './security';
import { readInvoiceUpload } from './finance';
import { canManageSubscriptions, canViewInvoices } from './subscriptions';
import { pageRestrictions } from './page-fields';
import { billingPeriods, financialYearStart, nextPeriod, PERIOD_MONTHS, type BillingPeriod } from './subscription-periods';

const uploadInput = z
  .object({
    dataUrl: z.string(),
    fileName: z.string().trim().min(1).max(200).optional(),
    amount: z.union([z.coerce.number().min(0).max(1e12), z.null()]).optional().default(null),
    currency: z.string().trim().length(3).toUpperCase().optional().default('INR'),
    periodStart: z.union([date, z.null()]).optional().default(null),
    periodEnd: z.union([date, z.null()]).optional().default(null),
    invoiceNumber: z
      .union([z.string().trim().max(100), z.null()])
      .optional()
      .transform((v) => (v ? v : null)),
    seatAssignmentId: z.union([uuid, z.null()]).optional().default(null),
  })
  .strict()
  .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, {
    message: 'The period cannot end before it starts',
    path: ['periodEnd'],
  });
const decideInput = z.object({ note: text(1000).optional(), version: z.number().int().min(1) }).strict();
const rejectInput = z.object({ note: text(1000), version: z.number().int().min(1) }).strict();
const deleteInput = z.object({ reason: text(1000) }).strict();
const queueQuery = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional() }).strict();

const canDecide = (actor: Actor) => can(actor, 'asset.finance_edit');


type Money = { currency: string; approved: number; waiting: number };
/** Adds approved and waiting amounts by currency (sent-back invoices do not count). */
function addUp(items: { amount: number | null; currency: string; status: string }[]): Money[] {
  const by = new Map<string, Money>();
  for (const i of items) {
    if (i.amount == null || i.status === 'REJECTED') continue;
    const m = by.get(i.currency) ?? { currency: i.currency, approved: 0, waiting: 0 };
    if (i.status === 'APPROVED') m.approved += i.amount;
    else m.waiting += i.amount;
    by.set(i.currency, m);
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return [...by.values()]
    .map((m) => ({ ...m, approved: round(m.approved), waiting: round(m.waiting) }))
    .sort((a, b) => (a.currency === 'INR' ? -1 : b.currency === 'INR' ? 1 : a.currency.localeCompare(b.currency)));
}

const row = (r: any) => ({
  id: r.id,
  subscriptionId: r.subscription_id,
  subscriptionName: r.subscription_name ?? undefined,
  subscriptionCode: r.subscription_code ?? undefined,
  invoiceId: r.invoice_id,
  seatAssignmentId: r.seat_assignment_id ?? null,
  seatUserId: r.seat_user_id ?? null,
  seatUserName: r.seat_user_name ?? null,
  // As typed when attached, otherwise what the invoice reader found in the file.
  invoiceNumber: r.invoice_number ?? r.extracted_fields?.invoiceNumber?.value ?? null,
  fileName: r.original_name,
  mime: r.mime,
  size: r.size,
  amount: r.amount != null ? Number(r.amount) : null,
  currency: r.currency,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  status: r.status as 'PENDING' | 'APPROVED' | 'REJECTED',
  decisionNote: r.decision_note,
  decidedBy: r.decided_by_name ?? null,
  decidedAt: r.decided_at,
  uploadedBy: r.uploaded_by_name ?? null,
  uploadedAt: r.uploaded_at,
  uploadedDay: r.uploaded_day as string,
  // What the invoice reader found (invoice number, total, date…), when it has read the file.
  extracted: r.extracted_fields ?? {},
  version: r.version,
});

const SELECT = `
  SELECT si.*, (si.uploaded_at AT TIME ZONE 'Asia/Kolkata')::date AS uploaded_day, i.original_name, i.mime, i.size, i.extracted_fields,
         s.name AS subscription_name, s.subscription_code,
         ub.display_name AS uploaded_by_name, db.display_name AS decided_by_name,
         seat.user_id AS seat_user_id, seat_user.display_name AS seat_user_name
    FROM subscription_invoices si
    JOIN invoices i ON i.id = si.invoice_id
    JOIN subscriptions s ON s.id = si.subscription_id
    LEFT JOIN users ub ON ub.id = si.uploaded_by
    LEFT JOIN users db ON db.id = si.decided_by
    LEFT JOIN subscription_assignments seat ON seat.id = si.seat_assignment_id
    LEFT JOIN users seat_user ON seat_user.id = seat.user_id`;

/**
 * Subscription invoices: the IT team attaches each bill to its subscription, Finance approves it
 * or sends it back with a reason. The file is stored once in invoices (and read by the same
 * invoice reader as asset invoices). A sent-back invoice stays as history; only a Super Admin can
 * delete one (with a reason, kept in the audit trail).
 */
@Injectable()
export class SubscriptionInvoiceService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /**
   * A subscription's invoice history (newest first), with totals for this financial year and in
   * all, the billing periods that should have an invoice, and what to prefill for the next one.
   * Amounts are blanked when the "cost" field is hidden from this person; the periods when the
   * billing cycle or the dates are.
   */
  async list(req: AuthRequest, subscriptionId: string) {
    if (!canViewInvoices(req.user)) throw new ForbiddenException('Only the IT team, Finance and auditors can see subscription invoices');
    const sid = parse(uuid, subscriptionId);
    const [s] = await this.db.query(
      `SELECT id, billing_cycle, start_date, renewal_date, status, cost, currency,
              (now() AT TIME ZONE 'Asia/Kolkata')::date AS today
         FROM subscriptions WHERE id = $1`,
      [sid],
    );
    if (!s) throw new NotFoundException('Subscription not found');
    const { hidden } = await pageRestrictions(this.db, req.user, 'subscription');
    const noCost = hidden.has('cost');
    const noPeriods = hidden.has('billingCycle') || hidden.has('renewal');
    const rows = (await this.db.query(`${SELECT} WHERE si.subscription_id = $1 ORDER BY si.uploaded_at DESC`, [sid])).map(row);
    const seats = await this.db.query(
      `SELECT sa.id AS assignment_id, sa.user_id, u.display_name
         FROM subscription_assignments sa JOIN users u ON u.id = sa.user_id
        WHERE sa.subscription_id = $1 AND sa.ended_at IS NULL
        ORDER BY u.display_name, u.id`,
      [sid],
    );
    const today = String(s.today).slice(0, 10);
    const yearStart = financialYearStart(today);
    const live = ['ACTIVE', 'TRIAL'].includes(s.status);
    // A cancelled or expired plan stops at its renewal date, not today.
    const until = live || !s.renewal_date ? today : String(s.renewal_date).slice(0, 10) < today ? String(s.renewal_date).slice(0, 10) : today;
    const periods: BillingPeriod[] = noPeriods ? [] : billingPeriods(s.billing_cycle, s.start_date, until, rows, seats.map((seat: any) => seat.assignment_id));
    const next = noPeriods || !live ? null : nextPeriod(s.billing_cycle, s.start_date, periods);
    const items = rows.map(({ uploadedDay: _uploadedDay, ...i }) => (noCost ? { ...i, amount: null } : i));
    const thisYear = rows.filter((i) => (i.periodStart ?? i.uploadedDay) >= yearStart);
    return {
      items,
      seats: seats.map((seat: any) => ({ assignmentId: seat.assignment_id, userId: seat.user_id, name: seat.display_name })),
      totals: noCost ? null : { yearStart, thisYear: addUp(thisYear), allTime: addUp(rows) },
      periods,
      billingCycle: noPeriods ? null : s.billing_cycle,
      tracksPeriods: !noPeriods && !!PERIOD_MONTHS[s.billing_cycle],
      hasStartDate: !!s.start_date,
      suggestion: canManageSubscriptions(req.user)
        ? {
            periodStart: next?.start ?? null,
            periodEnd: next?.end ?? null,
            amount: noCost || s.cost == null || !PERIOD_MONTHS[s.billing_cycle] ? null : Number(s.cost),
            currency: s.currency ?? 'INR',
          }
        : null,
      canUpload: canManageSubscriptions(req.user),
      // Super Admin override (see remove()).
      canDelete: req.user.roles.includes('SUPER_ADMIN'),
      canDecide: canDecide(req.user),
    };
  }

  /**
   * Finance: live subscriptions with billing periods that ended with no invoice (sent-back ones
   * count as missing), most missing first. For the Finance review page.
   */
  async missing(req: AuthRequest) {
    if (!canDecide(req.user)) throw new ForbiddenException('Only Finance can see missing subscription invoices');
    const subs = await this.db.query(
      `SELECT s.id, s.name, s.subscription_code, s.billing_cycle, s.start_date, s.cost, s.currency,
              (now() AT TIME ZONE 'Asia/Kolkata')::date AS today
         FROM subscriptions s
        WHERE s.status IN ('ACTIVE','TRIAL') AND s.start_date IS NOT NULL
          AND s.billing_cycle IN ('MONTHLY','QUARTERLY','HALF_YEARLY','YEARLY')`,
    );
    if (!subs.length) return { items: [] };
    const invoices = await this.db.query(
      `SELECT id, subscription_id, status, period_start, period_end, seat_assignment_id FROM subscription_invoices
        WHERE subscription_id = ANY($1::uuid[]) ORDER BY uploaded_at DESC`,
      [subs.map((s: any) => s.id)],
    );
    const seats = await this.db.query(
      `SELECT subscription_id, id FROM subscription_assignments
        WHERE subscription_id = ANY($1::uuid[]) AND ended_at IS NULL`,
      [subs.map((s: any) => s.id)],
    );
    const items = subs
      .map((s: any) => {
        const mine = invoices
          .filter((i: any) => i.subscription_id === s.id)
          .map((i: any) => ({ id: i.id, status: i.status, periodStart: i.period_start, periodEnd: i.period_end, seatAssignmentId: i.seat_assignment_id }));
        const seatIds = seats.filter((seat: any) => seat.subscription_id === s.id).map((seat: any) => seat.id);
        const gaps = billingPeriods(s.billing_cycle, s.start_date, String(s.today).slice(0, 10), mine, seatIds).filter(
          (p) => p.status === 'MISSING' || (p.status === 'SENT_BACK' && p.end < String(s.today).slice(0, 10)),
        );
        return {
          subscriptionId: s.id,
          subscriptionName: s.name,
          subscriptionCode: s.subscription_code,
          billingCycle: s.billing_cycle,
          missing: gaps.map((p) => ({ start: p.start, end: p.end })),
        };
      })
      .filter((s: any) => s.missing.length)
      .sort((a: any, b: any) => b.missing.length - a.missing.length || a.subscriptionName.localeCompare(b.subscriptionName));
    return { items };
  }

  async upload(req: AuthRequest, subscriptionId: string, body: unknown) {
    if (!canManageSubscriptions(req.user)) throw new ForbiddenException('Only the IT team can attach subscription invoices');
    const sid = parse(uuid, subscriptionId);
    const input = parse(uploadInput, body);
    const file = await readInvoiceUpload({ dataUrl: input.dataUrl, fileName: input.fileName });
    return this.db.tx(async (c) => {
      const [s] = await this.db.query('SELECT id, name, subscription_code FROM subscriptions WHERE id = $1', [sid], c);
      if (!s) throw new NotFoundException('Subscription not found');
      if (input.seatAssignmentId) {
        const [seat] = await this.db.query(
          'SELECT id FROM subscription_assignments WHERE id = $1 AND subscription_id = $2 AND ended_at IS NULL',
          [input.seatAssignmentId, sid],
          c,
        );
        if (!seat) throw new ConflictException('Choose a current seat assigned to this subscription');
      }
      let [invoice] = await this.db.query(
        `INSERT INTO invoices(file, mime, size, sha256, original_name, uploaded_by)
         VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(sha256) DO NOTHING RETURNING id`,
        [file.bytes, file.mime, file.bytes.length, file.sha256, file.fileName, req.user.id],
        c,
      );
      if (!invoice) [invoice] = await this.db.query('SELECT id FROM invoices WHERE sha256 = $1', [file.sha256], c);
      const [existing] = await this.db.query(
        'SELECT id FROM subscription_invoices WHERE subscription_id = $1 AND invoice_id = $2',
        [sid, invoice.id],
        c,
      );
      if (existing) throw new ConflictException('This invoice is already attached to this subscription');
      const [link] = await this.db.query(
        `INSERT INTO subscription_invoices(subscription_id, invoice_id, amount, currency, period_start, period_end, uploaded_by, invoice_number, seat_assignment_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [sid, invoice.id, input.amount, input.currency, input.periodStart, input.periodEnd, req.user.id, input.invoiceNumber, input.seatAssignmentId],
        c,
      );
      await this.db.audit(c, req.user, 'subscription', sid, 'SUBSCRIPTION_INVOICE_UPLOADED', {
        linkId: link.id,
        invoiceId: invoice.id,
        sha256: file.sha256,
        byteSize: file.bytes.length,
        amount: input.amount,
        currency: input.currency,
        invoiceNumber: input.invoiceNumber,
        seatAssignmentId: input.seatAssignmentId,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
      });
      await this.tellFinance(c, s, input.amount, input.currency);
      return { id: link.id };
    });
  }

  /** Finance's queue (Finance review page): waiting first, then the most recent decisions. */
  async queue(req: AuthRequest, query: unknown) {
    if (!canDecide(req.user)) throw new ForbiddenException('Only Finance can review subscription invoices');
    const q = parse(queueQuery, query ?? {});
    const rows = await this.db.query(
      `${SELECT} ${q.status ? 'WHERE si.status = $1' : ''}
        ORDER BY CASE WHEN si.status = 'PENDING' THEN 0 ELSE 1 END, si.uploaded_at DESC LIMIT 200`,
      q.status ? [q.status] : [],
    );
    return { items: rows.map(row) };
  }

  async approve(req: AuthRequest, id: string, body: unknown) {
    return this.decide(req, id, 'APPROVED', parse(decideInput, body));
  }

  async reject(req: AuthRequest, id: string, body: unknown) {
    return this.decide(req, id, 'REJECTED', parse(rejectInput, body));
  }

  private async decide(req: AuthRequest, id: string, status: 'APPROVED' | 'REJECTED', input: { note?: string; version: number }) {
    if (!canDecide(req.user)) throw new ForbiddenException('Only Finance can review subscription invoices');
    const linkId = parse(uuid, id);
    return this.db.tx(async (c) => {
      const [before] = await this.db.query(`${SELECT} WHERE si.id = $1 FOR UPDATE OF si`, [linkId], c);
      if (!before) throw new NotFoundException('Subscription invoice not found');
      if (before.version !== input.version) throw new ConflictException('Someone else changed this invoice. Reload and try again.');
      if (before.status !== 'PENDING') throw new ConflictException('This invoice was already decided');
      await this.db.query(
        `UPDATE subscription_invoices SET status = $2, decision_note = $3, decided_by = $4, decided_at = now(), version = version + 1
          WHERE id = $1`,
        [linkId, status, input.note ?? null, req.user.id],
        c,
      );
      await this.db.audit(c, req.user, 'subscription', before.subscription_id,
        status === 'APPROVED' ? 'SUBSCRIPTION_INVOICE_APPROVED' : 'SUBSCRIPTION_INVOICE_REJECTED',
        { linkId, note: input.note ?? null });
      if (status === 'APPROVED') await this.advanceRenewal(c, req, before.subscription_id);
      if (status === 'REJECTED') {
        const people = await this.db.query(
          `SELECT DISTINCT u.email FROM users u
            WHERE u.id IN ($1, (SELECT responsible_user_id FROM subscriptions WHERE id = $2))
              AND u.state = 'ACTIVE' AND u.left_at IS NULL`,
          [before.uploaded_by, before.subscription_id],
          c,
        );
        const link = `${configuration().origin}/subscriptions/${before.subscription_id}`;
        if (people.length)
          await this.db.notify(c, `subscription-invoice-rejected:${linkId}`, 'subscription_invoice_rejected', people.map((p: any) => p.email), {
            subject: `Invoice sent back: ${before.subscription_name}`,
            text: `Finance sent back the invoice ${before.original_name} for ${before.subscription_name}.\nReason: ${input.note}\n\nAttach a corrected invoice on the subscription page: ${link}`,
            vars: { subscription: before.subscription_name, reason: input.note ?? '', invoice_file: before.original_name ?? 'the invoice', link },
          });
      }
      return { id: linkId, status };
    });
  }

  /**
   * After an approval: a recurring subscription's next renewal becomes the day after the latest
   * approved billing period ends, when that is later than the renewal date it has. It only ever
   * moves forward, so an approved invoice for an old period changes nothing. An invoice for one
   * person's seat counts only once every current seat is billed that far.
   */
  private async advanceRenewal(c: any, req: AuthRequest, subscriptionId: string) {
    const [r] = await this.db.query(
      `SELECT s.renewal_date AS before, greatest(
                (SELECT max(si.period_end) FROM subscription_invoices si
                  WHERE si.subscription_id = s.id AND si.status = 'APPROVED' AND si.seat_assignment_id IS NULL),
                (SELECT CASE WHEN bool_and(seat.billed IS NOT NULL) THEN min(seat.billed) END
                   FROM (SELECT (SELECT max(si.period_end) FROM subscription_invoices si
                                  WHERE si.seat_assignment_id = sa.id AND si.status = 'APPROVED') AS billed
                           FROM subscription_assignments sa
                          WHERE sa.subscription_id = s.id AND sa.ended_at IS NULL) seat)) + 1 AS next
         FROM subscriptions s
        WHERE s.id = $1 AND s.billing_cycle IN ('MONTHLY','QUARTERLY','HALF_YEARLY','YEARLY')`,
      [subscriptionId],
      c,
    );
    if (!r?.next || (r.before && String(r.before).slice(0, 10) >= String(r.next).slice(0, 10))) return;
    await this.db.query(
      'UPDATE subscriptions SET renewal_date = $2, updated_at = now(), version = version + 1 WHERE id = $1',
      [subscriptionId, r.next],
      c,
    );
    await this.db.audit(c, req.user, 'subscription', subscriptionId, 'SUBSCRIPTION_RENEWAL_ADVANCED', {
      from: r.before ?? null,
      to: r.next,
      reason: 'invoice approved',
    });
  }

  /**
   * Super Admin override: removes an invoice attached by mistake (wrong file, duplicate). The reason
   * and what was removed go to the audit trail. The stored file is kept: the database
   * never lets the portal erase an invoice file, and attaching the same file again reuses it. A renewal date already moved forward by this invoice is not moved back.
   */
  async remove(req: AuthRequest, id: string, body: unknown) {
    if (!req.user.roles.includes('SUPER_ADMIN')) throw new ForbiddenException('Only a Super Admin can delete an invoice');
    const linkId = parse(uuid, id);
    const { reason } = parse(deleteInput, body);
    return this.db.tx(async (c) => {
      const [before] = await this.db.query(`${SELECT} WHERE si.id = $1 FOR UPDATE OF si`, [linkId], c);
      if (!before) throw new NotFoundException('Subscription invoice not found');
      await this.db.query('DELETE FROM subscription_invoices WHERE id = $1', [linkId], c);
      await this.db.audit(c, req.user, 'subscription', before.subscription_id, 'SUBSCRIPTION_INVOICE_DELETED', {
        linkId,
        reason,
        fileName: before.original_name,
        invoiceNumber: before.invoice_number ?? null,
        amount: before.amount != null ? Number(before.amount) : null,
        currency: before.currency,
        periodStart: before.period_start,
        periodEnd: before.period_end,
        status: before.status,
      });
      return { id: linkId, deleted: true };
    });
  }

  /** The invoice file, for the subscription page and Finance. */
  async file(req: AuthRequest, id: string) {
    if (!canViewInvoices(req.user)) throw new ForbiddenException('Only the IT team, Finance and auditors can see subscription invoices');
    const linkId = parse(uuid, id);
    const [r] = await this.db.query(
      `SELECT i.file, i.mime, i.original_name FROM subscription_invoices si JOIN invoices i ON i.id = si.invoice_id WHERE si.id = $1`,
      [linkId],
    );
    if (!r) throw new NotFoundException('Subscription invoice not found');
    return r as { file: Buffer; mime: string; original_name: string };
  }

  private async tellFinance(c: any, s: { id: string; name: string }, amount: number | null, currency: string) {
    const finance = await this.db.query(
      `SELECT DISTINCT u.email FROM user_roles r JOIN users u ON u.id = r.user_id
        WHERE r.role_code = 'FINANCE' AND u.state = 'ACTIVE' AND u.left_at IS NULL`,
      [],
      c,
    );
    if (!finance.length) return;
    const link = `${configuration().origin}/finance`;
    const money = amount != null ? `${currency} ${amount.toLocaleString('en-IN')}` : 'amount not entered';
    await this.db.notify(c, `subscription-invoice-submitted:${s.id}:${Date.now()}`, 'subscription_invoice_submitted', finance.map((f: any) => f.email), {
      subject: `Subscription invoice waiting: ${s.name}`,
      text: `The IT team attached an invoice for ${s.name} (${money}). It is waiting for your review.\n\nOpen Finance review: ${link}`,
      vars: { subscription: s.name, amount: money, link },
    });
  }
}

@Controller()
@UseGuards(SessionGuard)
export class SubscriptionInvoiceController {
  constructor(@Inject(SubscriptionInvoiceService) private readonly service: SubscriptionInvoiceService) {}

  @Get('subscriptions/:id/invoices')
  list(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.list(req, id);
  }

  @Post('subscriptions/:id/invoices')
  upload(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.service.upload(req, id, body);
  }

  @Get('finance/subscription-invoices/missing')
  missing(@Req() req: AuthRequest) {
    return this.service.missing(req);
  }

  @Get('finance/subscription-invoices')
  queue(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.queue(req, query);
  }

  @Post('finance/subscription-invoices/:id/approve')
  approve(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.service.approve(req, id, body);
  }

  @Post('finance/subscription-invoices/:id/reject')
  reject(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.service.reject(req, id, body);
  }

  @Delete('subscription-invoices/:id')
  remove(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.service.remove(req, id, body);
  }

  @Get('subscription-invoices/:id/file')
  async file(@Req() req: AuthRequest, @Param('id') id: string, @Query('download') download: string | undefined, @Res() res: Response) {
    const f = await this.service.file(req, id);
    // ?download=1 saves the file; otherwise it opens in the browser.
    const name = f.original_name.replace(/["\r\n\\]/g, '') || 'invoice';
    const ascii = name.replace(/[^\x20-\x7e]/g, '_');
    res.setHeader('Content-Type', f.mime);
    res.setHeader(
      'Content-Disposition',
      `${download === '1' ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self'");
    res.end(f.file);
  }
}
