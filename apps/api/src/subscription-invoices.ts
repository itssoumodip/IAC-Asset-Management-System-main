import {
  Body,
  ConflictException,
  Controller,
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
import { canManageSubscriptions, canViewSubscriptions } from './subscriptions';

const uploadInput = z
  .object({
    dataUrl: z.string(),
    fileName: z.string().trim().min(1).max(200).optional(),
    amount: z.union([z.coerce.number().min(0).max(1e12), z.null()]).optional().default(null),
    currency: z.string().trim().length(3).toUpperCase().optional().default('INR'),
    periodStart: z.union([date, z.null()]).optional().default(null),
    periodEnd: z.union([date, z.null()]).optional().default(null),
  })
  .strict()
  .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, {
    message: 'The period cannot end before it starts',
    path: ['periodEnd'],
  });
const decideInput = z.object({ note: text(1000).optional(), version: z.number().int().min(1) }).strict();
const rejectInput = z.object({ note: text(1000), version: z.number().int().min(1) }).strict();
const queueQuery = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional() }).strict();

const canDecide = (actor: Actor) => can(actor, 'asset.finance_edit');

const row = (r: any) => ({
  id: r.id,
  subscriptionId: r.subscription_id,
  subscriptionName: r.subscription_name ?? undefined,
  subscriptionCode: r.subscription_code ?? undefined,
  invoiceId: r.invoice_id,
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
  // What the invoice reader found (invoice number, total, date…), when it has read the file.
  extracted: r.extracted_fields ?? {},
  version: r.version,
});

const SELECT = `
  SELECT si.*, i.original_name, i.mime, i.size, i.extracted_fields,
         s.name AS subscription_name, s.subscription_code,
         ub.display_name AS uploaded_by_name, db.display_name AS decided_by_name
    FROM subscription_invoices si
    JOIN invoices i ON i.id = si.invoice_id
    JOIN subscriptions s ON s.id = si.subscription_id
    LEFT JOIN users ub ON ub.id = si.uploaded_by
    LEFT JOIN users db ON db.id = si.decided_by`;

/**
 * Subscription invoices: the IT team attaches each bill to its subscription, Finance approves it
 * or sends it back with a reason. The file is stored once in invoices (and read by the same
 * invoice reader as asset invoices); nothing is deleted, so a sent-back invoice stays as history.
 */
@Injectable()
export class SubscriptionInvoiceService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async list(req: AuthRequest, subscriptionId: string) {
    if (!canViewSubscriptions(req.user)) throw new ForbiddenException('Insufficient permission');
    const sid = parse(uuid, subscriptionId);
    const rows = await this.db.query(`${SELECT} WHERE si.subscription_id = $1 ORDER BY si.uploaded_at DESC`, [sid]);
    return { items: rows.map(row), canUpload: canManageSubscriptions(req.user), canDecide: canDecide(req.user) };
  }

  async upload(req: AuthRequest, subscriptionId: string, body: unknown) {
    if (!canManageSubscriptions(req.user)) throw new ForbiddenException('Only the IT team can attach subscription invoices');
    const sid = parse(uuid, subscriptionId);
    const input = parse(uploadInput, body);
    const file = await readInvoiceUpload({ dataUrl: input.dataUrl, fileName: input.fileName });
    return this.db.tx(async (c) => {
      const [s] = await this.db.query('SELECT id, name, subscription_code FROM subscriptions WHERE id = $1', [sid], c);
      if (!s) throw new NotFoundException('Subscription not found');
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
        `INSERT INTO subscription_invoices(subscription_id, invoice_id, amount, currency, period_start, period_end, uploaded_by)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [sid, invoice.id, input.amount, input.currency, input.periodStart, input.periodEnd, req.user.id],
        c,
      );
      await this.db.audit(c, req.user, 'subscription', sid, 'SUBSCRIPTION_INVOICE_UPLOADED', {
        linkId: link.id,
        invoiceId: invoice.id,
        sha256: file.sha256,
        byteSize: file.bytes.length,
        amount: input.amount,
        currency: input.currency,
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

  /** The invoice file, for the subscription page and Finance. */
  async file(req: AuthRequest, id: string) {
    if (!canViewSubscriptions(req.user)) throw new ForbiddenException('Insufficient permission');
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

  @Get('subscription-invoices/:id/file')
  async file(@Req() req: AuthRequest, @Param('id') id: string, @Res() res: Response) {
    const f = await this.service.file(req, id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${f.original_name.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self'");
    res.end(f.file);
  }
}
