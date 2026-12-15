/**
 * Every email the software sends, by its template key (the second argument of Db.notify).
 * The Email centre lists these; each can be switched off and its subject / text edited, except
 * the sign-in emails, which are always on (switching them off would lock people out).
 *
 * Each editable email has a built-in `template`: the full message that is sent unless a Super
 * Admin saves their own. Its {{placeholders}} are filled from the details the sending code passes
 * (Db.notify `vars`) plus {{portal_link}}; if any detail is missing, the short fallback text the
 * code passes is sent instead, so an email never goes out with gaps.
 *
 * New email types start switched off (defaultEnabled: false) until a Super Admin turns them on.
 */
export type EmailType = {
  key: string;
  name: string;
  /** Who receives it, in plain words. */
  to: string;
  /** When it is sent. */
  when: string;
  group: 'Sign-in' | 'Assets' | 'Support' | 'Requests' | 'Finance' | 'Subscriptions' | 'Administration';
  defaultEnabled: boolean;
  /** Sign-in emails cannot be switched off or edited. */
  required?: boolean;
  /** The built-in message (editable emails). */
  template?: { subject: string; body: string };
  /** The placeholders the template may use (filled in from template; see below). */
  placeholders?: string[];
  /** Sign-in emails only: what the fixed message says, with example values in [brackets]. */
  sample?: { subject: string; text: string };
};

const SIGN_OFF = 'Regards,\nIT Team\nIndia Autism Center';

const TYPES: EmailType[] = [
  /* ---------------------------------------------------------------- sign-in (fixed) */
  { key: 'INVITE', sample: { subject: 'Your IAC portal invitation', text: 'Open the IAC portal to continue: [link]\nThis link expires in 4320 minutes. If you did not request it, disregard this email.' }, name: 'Invitation', to: 'The person invited', when: 'An admin invites someone to the portal', group: 'Sign-in', defaultEnabled: true, required: true },
  { key: 'VERIFY_EMAIL', sample: { subject: 'Verify your IAC portal email', text: 'Open the IAC portal to continue: [link]\nThis link expires in 1440 minutes. If you did not request it, disregard this email.' }, name: 'Confirm email address', to: 'The person signing up', when: 'A new account confirms its email', group: 'Sign-in', defaultEnabled: true, required: true },
  { key: 'RESET_PASSWORD', sample: { subject: 'Reset your IAC portal password', text: 'Open the IAC portal to continue: [link]\nThis link expires in 30 minutes. If you did not request it, disregard this email.' }, name: 'Reset password', to: 'The person who asked', when: 'Someone asks to reset their password', group: 'Sign-in', defaultEnabled: true, required: true },
  { key: 'EMAIL_CHANGE', sample: { subject: 'Confirm your IAC portal email change', text: 'Confirm this email address for your IAC portal account: [link]\nThis link expires in 60 minutes. If you did not request this change, disregard this email.' }, name: 'Confirm new email', to: 'The new address', when: 'An account email is changed', group: 'Sign-in', defaultEnabled: true, required: true },
  { key: 'EMAIL_CHANGED', sample: { subject: 'Your IAC portal email was changed', text: 'The email address for your IAC portal account was changed to [new email]. If you did not approve this change, contact your IAC administrator.' }, name: 'Email was changed', to: 'The old address', when: 'An account email change is confirmed', group: 'Sign-in', defaultEnabled: true, required: true },

  /* ---------------------------------------------------------------- assets */
  {
    key: 'ASSIGNMENT_CREATED', name: 'Asset given to you', to: 'The new holder', when: 'An asset is assigned to someone', group: 'Assets', defaultEnabled: true,
    template: {
      subject: 'Asset {{asset_code}} has been assigned to you',
      body: `Hello,

The asset {{asset_code}} ({{asset_description}}) has been assigned to you in the IAC Asset portal.

Please sign in and check that the details match the item you have received, then accept the assignment. If anything is wrong, or you have not received the item, choose Dispute so the team can correct it.

Open My assets: {{link}}

You are responsible for this asset while it is with you. Please keep it safe and raise a support ticket in the portal if it needs repair.

${SIGN_OFF}`,
    },
  },
  {
    key: 'ASSIGNMENT_ENDED', name: 'Asset returned', to: 'The holder', when: 'An asset is taken back or returned to store', group: 'Assets', defaultEnabled: true,
    template: {
      subject: 'Asset {{asset_code}} has been returned',
      body: `Hello,

The asset {{asset_code}} ({{asset_description}}) is no longer assigned to you. It has been returned and your custody record for it is now closed.

You can see the assets you still hold on My assets: {{link}}

If you still have this item with you, or you think this is a mistake, please contact the IT team or raise a support ticket in the portal.

${SIGN_OFF}`,
    },
  },
  {
    key: 'ASSET_TEAM_TRANSFER', name: 'Team transfer', to: 'Leads of both teams', when: 'An asset moves between teams', group: 'Assets', defaultEnabled: true,
    template: {
      subject: 'Asset {{asset_code}}: team transfer {{event}}',
      body: `Hello,

The request to move asset {{asset_code}} to another team has been {{event}}.

Note: {{note}}

You can see the transfer and the asset's history in the portal: {{link}}

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- support */
  {
    key: 'TICKET_CREATED', name: 'Support ticket created', to: 'Reporter and the handling team', when: 'A support ticket is raised', group: 'Support', defaultEnabled: true,
    template: {
      subject: 'Support ticket #{{ticket_number}} created: {{ticket_subject}}',
      body: `Hello,

A new support ticket has been raised in the IAC Asset portal.

Ticket: #{{ticket_number}}
Subject: {{ticket_subject}}
Priority: {{priority}}

The handling team will look into it and reply on the ticket. You can follow its progress and add details here: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'TICKET_REPLY', name: 'Support ticket reply', to: 'The reporter', when: 'The team adds a public reply', group: 'Support', defaultEnabled: true,
    template: {
      subject: 'New reply on support ticket #{{ticket_number}}',
      body: `Hello,

There is a new reply on support ticket #{{ticket_number}} ({{ticket_subject}}).

Please sign in to read it and respond if more information is needed: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'TICKET_COMPLETED', name: 'Support ticket completed', to: 'The reporter', when: 'A ticket is marked done', group: 'Support', defaultEnabled: true,
    template: {
      subject: 'Support ticket #{{ticket_number}} has been completed',
      body: `Hello,

Your support ticket #{{ticket_number}} ({{ticket_subject}}) has been marked as completed.

You can read how it was resolved here: {{link}}

If the problem is not fixed, or comes back, please raise a new ticket in the portal and mention #{{ticket_number}} so the team can follow up.

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- requests */
  {
    key: 'request_created', name: 'Request needs a decision (older flow)', to: 'Leads of the team', when: 'No longer sent: new requests go to the reporting manager first (see Request needs your approval)', group: 'Requests', defaultEnabled: true,
    template: {
      subject: 'Request #{{request_number}} from {{requester}} needs your decision',
      body: `Hello,

{{requester}} has requested items from your team (request #{{request_number}}).

Please review each item and approve or reject it in the portal: {{link}}

Once you approve an item, your team will be asked to hand it over.

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_decided', name: 'Request item approved / not approved', to: 'The requester', when: 'The team lead decides or declines one item', group: 'Requests', defaultEnabled: true,
    template: {
      subject: 'Request #{{request_number}}: {{item}} {{decision}}',
      body: `Hello,

Your request for {{quantity}} × {{item}} (request #{{request_number}}) has been {{decision}}.

Note from the team: {{note}}

{{next_step}}

You can see your requests here: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_to_hand_over', name: 'Approved item to hand over', to: 'The team', when: 'A request line is approved', group: 'Requests', defaultEnabled: true,
    template: {
      subject: 'Request #{{request_number}}: please hand over {{quantity}} × {{item}}',
      body: `Hello,

{{quantity}} × {{item}} has been approved for {{requester}} (request #{{request_number}}).

Please open Requests → Team requests in the portal and use Hand over to give them a suitable asset: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_fulfilled', name: 'Request handed over', to: 'The requester', when: 'The item is handed over', group: 'Requests', defaultEnabled: true,
    template: {
      subject: 'Request #{{request_number}}: your {{item}} is ready',
      body: `Hello,

Your requested {{item}} (request #{{request_number}}) has been handed over to you.

When you receive it, please confirm it on My assets so the record is complete: {{link}}

If you have not received it, please contact the team or raise a support ticket in the portal.

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_approval_needed', name: 'Request needs the manager\'s approval', to: 'The requester\'s reporting manager (or whoever an admin reassigns step 1 to)', when: 'A request reaches step 1, the reporting manager', group: 'Requests', defaultEnabled: false,
    template: {
      subject: 'Request #{{request_number}} from {{requester}} needs your approval',
      body: `Hello,

{{requester}} has asked for {{items}} (request #{{request_number}}). It is waiting for your approval as {{step}}.

Please open the request to approve it, send it back for changes, or reject it: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_cco_approval', name: 'Request reaches the approver (step 2)', to: 'The approver chosen in Requests → Settings, or whoever an admin reassigns step 2 to', when: 'A request reaches step 2, after the reporting manager', group: 'Requests', defaultEnabled: false,
    template: {
      subject: 'Request #{{request_number}} from {{requester}} needs your approval as {{step}}',
      body: `Hello,

{{requester}} has asked for {{items}} (request #{{request_number}}). Their reporting manager has dealt with it and it now needs your approval as {{step}}.

Once you approve, it goes to the IT or Admin team to arrange.

Please open the request to approve it, send it back for changes, or reject it: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_update', name: 'Your request has moved on', to: 'The requester', when: 'A request is approved at a step, sent back, rejected or reaches the team', group: 'Requests', defaultEnabled: false,
    template: {
      subject: 'Request #{{request_number}}: an update',
      body: `Hello,

{{update}}

Comment: {{comment}}

{{next_step}}

You can follow your request here: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_comment', name: 'New comment on a request', to: 'Everyone involved in the request except the writer', when: 'Someone adds a comment to a request', group: 'Requests', defaultEnabled: false,
    template: {
      subject: 'Request #{{request_number}}: new comment from {{author}}',
      body: `Hello,

{{author}} commented on request #{{request_number}}:

{{comment}}

Open the request to reply: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_cancelled', name: 'Request cancelled', to: 'The person it was waiting on, or the handling team', when: 'The requester cancels a request', group: 'Requests', defaultEnabled: false,
    template: {
      subject: 'Request #{{request_number}} was cancelled by {{requester}}',
      body: `Hello,

{{requester}} has cancelled request #{{request_number}}, so nothing more is needed from you.

Their note: {{comment}}

You can see the request here: {{link}}

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- finance */
  {
    key: 'finance_submitted', name: 'Asset waiting for Finance', to: 'Finance', when: 'A new or edited asset goes to Finance review', group: 'Finance', defaultEnabled: true,
    template: {
      subject: 'Asset {{asset_code}} {{state}} for Finance review',
      body: `Hello,

Asset {{asset_code}} ({{asset_description}}) {{state}} and is waiting in the Finance review queue.{{cost_note}}

Please check the purchase details and invoice, then approve it or send it back with a reason: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'finance_rejected', name: 'Sent back by Finance', to: 'The asset’s team', when: 'Finance sends an asset back', group: 'Finance', defaultEnabled: true,
    template: {
      subject: 'Asset {{asset_code}} was sent back by Finance',
      body: `Hello,

Finance has sent asset {{asset_code}} back for correction.

Reason: {{reason}}

Please correct the invoice or details in the portal and resubmit it for review: {{link}}

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- subscriptions */
  {
    key: 'SUBSCRIPTION_RENEWAL', name: 'Subscription renewal coming up', to: 'The responsible person and the IT team',
    when: '30 days and 7 days before a subscription renews', group: 'Subscriptions', defaultEnabled: false,
    template: {
      subject: 'Reminder: {{subscription}} renews in {{days}} days',
      body: `Hello,

This is a reminder that {{subscription}} ({{vendor}}) renews on {{renewal_date}}, in {{days}} days.

Cost: {{cost}}
Renews automatically: {{auto_renew}}

Please check that it is still needed and that the right people are using it before the renewal date. If it is no longer needed, cancel it with the vendor and update the subscription in the portal.

Open the subscription: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'subscription_invoice_submitted', name: 'Subscription invoice waiting for Finance', to: 'Finance',
    when: 'The IT team attaches a subscription invoice', group: 'Subscriptions', defaultEnabled: false,
    template: {
      subject: 'Subscription invoice waiting for review: {{subscription}}',
      body: `Hello,

The IT team has attached an invoice for {{subscription}} ({{amount}}). It is waiting for your review.

Please check the invoice and approve it, or send it back with a reason: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'subscription_invoice_rejected', name: 'Subscription invoice sent back', to: 'Who attached it and the responsible person',
    when: 'Finance sends a subscription invoice back', group: 'Subscriptions', defaultEnabled: false,
    template: {
      subject: 'Invoice for {{subscription}} was sent back by Finance',
      body: `Hello,

Finance has sent back the invoice {{invoice_file}} for {{subscription}}.

Reason: {{reason}}

Please attach a corrected invoice on the subscription page: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'subscription_invoice_missing', name: 'Subscription invoice missing', to: 'The IT team',
    when: 'A billing period of a subscription ends with no invoice attached', group: 'Subscriptions', defaultEnabled: false,
    template: {
      subject: 'Invoice missing: {{subscription}} ({{period}})',
      body: `Hello,

No invoice has been attached for {{subscription}} for the billing period {{period}}.

Please get the invoice from the vendor and attach it on the subscription page, so Finance can approve it: {{link}}

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- administration */
  {
    key: 'ZOHO_LEAVERS', name: 'Leavers still holding assets', to: 'Admins', when: 'The nightly Zoho sync finds leavers with assets', group: 'Administration', defaultEnabled: true,
    template: {
      subject: 'Assets to recover from people who have left',
      body: `Hello,

Zoho People reports that these people have left the organisation but still hold assets:

{{leavers}}
{{accounts_note}}
Please arrange for these assets to be collected. Nothing has been returned automatically.

See the full To recover list in Directory & Zoho: {{link}}

${SIGN_OFF}`,
    },
  },
];

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/gi;
/** The placeholders a piece of text uses, lower-case, each once. */
export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!.toLowerCase()))];
}

export const EMAIL_TYPES: EmailType[] = TYPES.map((t) =>
  t.template
    ? { ...t, placeholders: [...new Set([...placeholdersIn(`${t.template.subject}\n${t.template.body}`), 'portal_link'])] }
    : t,
);

const BY_KEY = new Map(EMAIL_TYPES.map((t) => [t.key.toLowerCase(), t]));
export function emailType(key: string): EmailType | undefined {
  return BY_KEY.get(key.toLowerCase());
}

/** Fills {{name}} placeholders; unknown ones are left out. */
export function renderEmail(template: string, values: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (_, name: string) => values[name.toLowerCase()] ?? '');
}
