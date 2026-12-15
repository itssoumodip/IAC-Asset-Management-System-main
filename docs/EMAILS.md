# Emails: look and audit

Last reviewed: 15 Dec 2026.

## How emails are built

- Every email is queued by `Db.notify` (`apps/api/src/db.ts`) into `notification_outbox` and sent by
  the worker (`apps/api/src/worker.ts`). The list of email types, their built-in text, button label
  and footer reason is `apps/api/src/email-catalog.ts`.
- Each email has two parts. The **plain text** is the message as written, or as a Super Admin edited
  it in the Email centre. The **HTML** wraps that same text in the branded layout
  (`apps/api/src/email-layout.ts`), which the worker builds when it sends.
- The layout has: the IAC logo (`/email-logo.png`, 96 px, about 3 KB, served from the portal) with
  "IAC Asset Management", the subject as the title, the text, a details table, a button, and a footer
  that says who sent it, why the person got it, and where to see their notifications.
- Rules for writing an email's text, so the layout works:
  - a paragraph made only of `Label: value` lines becomes the details table (empty values are left out);
  - lines starting with `- ` become a list;
  - the **last** line that ends with a link to this portal (normally `…: {{link}}`) becomes the
    button, with the plain link shown small below it.
- Safety: every value is HTML-escaped. Only links to this portal become clickable. A link typed into
  a comment cannot take over the button, because the button is the last portal link, and the
  template's own `{{link}}` comes after any comment.
- Compatibility: table layout, inline styles, web-safe fonts (Segoe UI / Roboto / Helvetica / Arial),
  no web fonts and no embedded images. It supports dark mode and phone widths.
- Preview: in Admin → Emails, open an email to see it with example details, as an email or as plain
  text. The preview follows the text while you edit it, and sends nothing.

## Emails that exist today

| Email (key) | To | On by default | Recommendation |
|---|---|---|---|
| Sign-in: `INVITE`, `VERIFY_EMAIL`, `RESET_PASSWORD`, `EMAIL_CHANGE`, `EMAIL_CHANGED` | The person | Always on | **Keep.** These are required and cannot be switched off. |
| `ASSIGNMENT_CREATED` asset given to you (also sent for imported custody) | New holder | Yes | **Keep** |
| `ASSIGNMENT_ENDED` asset returned | Holder | Yes | **Keep** |
| `ASSET_TEAM_TRANSFER` team transfer requested / decided | Both teams | Yes | **Keep** |
| `TICKET_CREATED` | Handling team and admins | Yes | **Keep.** Admins get every ticket, which may be noisy as volume grows; decide later. The reporter gets no confirmation email; add one only if people ask. |
| `TICKET_REPLY` | Reporter, or the team when the reporter replies | Yes | **Keep** |
| `TICKET_COMPLETED` | Reporter | Yes | **Keep** |
| `request_created` (older flow) | Team leads | Yes | **Drop.** The new flow no longer sends it. Keep the entry only until old requests are finished. |
| `request_decided` item approved / not approved | Requester | Yes | **Keep** for older requests. In the new flow, `request_update` covers this. |
| `request_to_hand_over` | Handling team | Yes | **Keep** |
| `request_fulfilled` | Requester | Yes | **Keep** |
| `request_approval_needed` step 1 | Reporting manager | No | **Turn on.** Without it, managers do not know a request waits for them. |
| `request_cco_approval` step 2 | Named approver | No | **Turn on** (same reason). |
| `request_update` approved / sent back / rejected | Requester | No | **Turn on.** It is the requester's only update in the new flow. |
| `request_comment` | Everyone involved except the writer | No | **Keep off** unless people ask for it (it can be chatty). Comments also show in the portal. |
| `request_cancelled` | Who it was waiting on, or the team | No | **Turn on** (it is low volume). |
| `finance_submitted` | Finance | Yes | **Keep.** One email per asset can be noisy during bulk imports; a daily digest could replace it later. |
| `finance_rejected` | Asset's team | Yes | **Keep** |
| `SUBSCRIPTION_RENEWAL` 30 and 7 days before | Responsible person and IT | No | **Turn on** |
| `subscription_invoice_submitted` | Finance | No | **Turn on** |
| `subscription_invoice_rejected` | Uploader and responsible person | No | **Turn on** |
| `subscription_invoice_missing` | IT team | No | **Turn on** |
| `ZOHO_LEAVERS` nightly digest | Super Admins | Yes | **Keep** |

## Gaps

### Added in this change (all off by default; switch on in Admin → Emails)

| Event | New email | To | Why |
|---|---|---|---|
| Holder disputes an assignment ("not mine", "not received") | `ASSIGNMENT_DISPUTED` | Asset's team (active members) | Until now the team only found disputes by looking. |
| Super Admin resets someone's authenticator (MFA) | `MFA_RESET` | The person | A security notice. They are signed out everywhere and need to know why. |
| Admin changes someone's roles or switches the account on or off | `ACCESS_CHANGED` | The person | They are signed out without warning. Not sent for invitations that have not been accepted yet. |

### For you to decide (not built)

| Event | Suggested email | To | Default | Notes |
|---|---|---|---|---|
| Warranty ending (30 / 7 days) | Add `WARRANTY_EXPIRING` | Asset's team | Off | Needs an hourly job like the subscription reminders, and a sent-once record. The dates already exist (Asset care page). |
| Insurance ending | Add `INSURANCE_EXPIRING` | Asset's team, Finance | Off | Same job as above. Could be merged into one "asset care due" digest. |
| Maintenance due / scheduled / completed | Add a weekly digest | Asset's team | Off | One email per event would be noisy. |
| Verification cycle started | Add `VERIFICATION_STARTED` | People holding assets in scope | Off | Ask people to confirm their assets. Large audience: send once per cycle. |
| Verification items missing at cycle close | Merge into a cycle summary | Team leads | Off | One summary per cycle. |
| Ticket assigned to a technician | Add `TICKET_ASSIGNED` | The assignee | Off | Only useful if tickets get named assignees. |
| Finance approves an asset | **Drop** | n/a | n/a | Too noisy; the approval shows on the asset. |
| Subscription invoice approved | **Drop** | n/a | n/a | Too noisy; Finance's decision shows on the subscription. |
| New sign-in from a new device, MFA enrolled, recovery code used | Add `SECURITY_NOTICE` | The person | Off | Useful but needs device tracking; recovery-code use is the easiest first step. |
| Assignment not accepted after 7 days | Add a reminder | Holder (copy to the team) | Off | Needs a scheduled job. |
| Request waiting on someone for more than 3 days | Add a reminder | The person it waits on | Off | Needs a scheduled job; avoid sending it twice. |
