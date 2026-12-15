import { Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, NotFoundException, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { Db } from './db';
import { parse } from './domain-helpers';
import { assertCan } from './policy';
import { configuration, outboundNotificationsEnabled } from './config';
import { AuthRequest, SessionGuard } from './security';
import { EMAIL_TYPES, emailType, exampleValues, renderEmail } from './email-catalog';
import { emailHtml } from './email-layout';

const settingInput = z
  .object({
    enabled: z.boolean(),
    // Empty or null = use the built-in text.
    subject: z.union([z.string().trim().max(200), z.null()]).optional().transform((v) => (v ? v : null)),
    body: z.union([z.string().trim().max(5000), z.null()]).optional().transform((v) => (v ? v : null)),
    version: z.number().int().min(0),
  })
  .strict();

const previewInput = z
  .object({
    // The text being edited (not yet saved); empty or missing = the built-in text.
    subject: z.union([z.string().max(200), z.null()]).optional(),
    body: z.union([z.string().max(5000), z.null()]).optional(),
  })
  .strict();

/**
 * Email centre (Super Admin): every email the software sends, with its on/off switch, edited
 * subject / text and how many went out in the last 30 days. The server's own switch
 * (OUTBOUND_NOTIFICATIONS) still decides whether anything is sent at all.
 */
@Injectable()
export class EmailCentreService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async list(req: AuthRequest) {
    assertCan(req.user, 'system.admin');
    const [settings, sent] = await Promise.all([
      this.db.query(
        `SELECT s.template, s.enabled, s.subject, s.body, s.updated_at, s.version, u.display_name AS updated_by
           FROM email_settings s LEFT JOIN users u ON u.id = s.updated_by`,
      ),
      this.db.query(
        `SELECT lower(o.template) AS template,
                count(*) FILTER (WHERE d.state = 'ACCEPTED')::int AS sent,
                count(*) FILTER (WHERE d.state = 'DEAD' AND d.last_error_code IS DISTINCT FROM 'SUPPRESSED')::int AS failed,
                count(*) FILTER (WHERE d.last_error_code = 'SUPPRESSED')::int AS held,
                count(*) FILTER (WHERE d.state IN ('PENDING','LEASED'))::int AS waiting
           FROM email_deliveries d JOIN notification_outbox o ON o.id = d.outbox_id
          WHERE o.created_at >= now() - interval '30 days'
          GROUP BY 1`,
      ),
    ]);
    const byKey = new Map(settings.map((s: any) => [s.template.toLowerCase(), s]));
    const counts = new Map(sent.map((s: any) => [s.template, s]));
    return {
      sendingOn: outboundNotificationsEnabled(),
      items: EMAIL_TYPES.map((t) => {
        const s: any = byKey.get(t.key.toLowerCase());
        const c: any = counts.get(t.key.toLowerCase());
        return {
          ...t,
          enabled: t.required ? true : (s?.enabled ?? t.defaultEnabled),
          subject: s?.subject ?? null,
          body: s?.body ?? null,
          updatedAt: s?.updated_at ?? null,
          updatedBy: s?.updated_by ?? null,
          version: s?.version ?? 0,
          last30Days: { sent: c?.sent ?? 0, failed: c?.failed ?? 0, held: c?.held ?? 0, waiting: c?.waiting ?? 0 },
        };
      }),
    };
  }

  /**
   * What one email looks like, filled in with example details: the subject, the plain text and
   * the branded HTML, exactly as the worker would send it. Takes the text being edited, so the
   * preview follows the boxes before anything is saved. Sends nothing.
   */
  preview(req: AuthRequest, key: string, body: unknown) {
    assertCan(req.user, 'system.admin');
    const type = emailType(key);
    if (!type) throw new NotFoundException('Unknown email');
    const input = parse(previewInput, body ?? {});
    const origin = configuration().origin;
    const values = exampleValues(type, origin);
    let subject: string;
    let text: string;
    if (type.required || !type.template) {
      // Sign-in emails are fixed: their sample, with an example link.
      const sample = type.sample ?? { subject: type.name, text: '' };
      subject = sample.subject;
      text = sample.text
        .replace(/\[link\]/g, `${origin}/reset-password#token=example`)
        .replace(/\[new email\]/g, 'new.address@example.org');
    } else {
      subject = renderEmail(input.subject?.trim() || type.template.subject, values).trim();
      text = renderEmail(input.body?.trim() || type.template.body, values).trim();
    }
    return { subject, text, html: emailHtml({ subject, text, origin, action: type.action, why: type.why }) };
  }

  async save(req: AuthRequest, key: string, body: unknown) {
    assertCan(req.user, 'system.admin');
    const type = emailType(key);
    if (!type) throw new NotFoundException('Unknown email');
    if (type.required) throw new ConflictException('Sign-in emails are always on and cannot be edited');
    const input = parse(settingInput, body);
    return this.db.tx(async (c) => {
      const [before] = await this.db.query('SELECT * FROM email_settings WHERE template = $1 FOR UPDATE', [type.key], c);
      if ((before?.version ?? 0) !== input.version)
        throw new ConflictException('Someone else changed this email. Reload and try again.');
      const [row] = await this.db.query(
        `INSERT INTO email_settings(template, enabled, subject, body, updated_by, updated_at, version)
         VALUES($1,$2,$3,$4,$5,now(),1)
         ON CONFLICT (template) DO UPDATE SET enabled = excluded.enabled, subject = excluded.subject, body = excluded.body,
           updated_by = excluded.updated_by, updated_at = now(), version = email_settings.version + 1
         RETURNING version`,
        [type.key, input.enabled, input.subject, input.body, req.user.id],
        c,
      );
      await this.db.audit(c, req.user, 'email_setting', null, 'EMAIL_SETTING_UPDATED', {
        template: type.key,
        before: before ? { enabled: before.enabled, subject: before.subject, body: before.body } : null,
        after: { enabled: input.enabled, subject: input.subject, body: input.body },
      });
      return { key: type.key, version: row.version };
    });
  }
}

@Controller('admin/emails')
@UseGuards(SessionGuard)
export class EmailCentreController {
  constructor(@Inject(EmailCentreService) private readonly service: EmailCentreService) {}

  @Get()
  list(@Req() req: AuthRequest) {
    return this.service.list(req);
  }

  @Post(':key/preview')
  @HttpCode(200)
  preview(@Req() req: AuthRequest, @Param('key') key: string, @Body() body: unknown) {
    return this.service.preview(req, key, body);
  }

  @Put(':key')
  save(@Req() req: AuthRequest, @Param('key') key: string, @Body() body: unknown) {
    return this.service.save(req, key, body);
  }
}
