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
 * Every email goes out in the branded HTML layout (email-layout.ts) with its text as the plain
 * part. In the text, a paragraph of "Label: value" lines shows as a details table and the line
 * ending with {{link}} as the `action` button.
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
  /** The button label in the HTML email, e.g. "Review request". */
  action: string;
  /** Footer: "You are receiving this because …". */
  why: string;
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
  { key: 'INVITE', sample: { subject: 'Your IAC portal invitation', text: 'Open the IAC portal to continue: [link]\nThis link expires in 4320 minutes. If you did not request it, disregard this email.' }, name: 'Invitation', to: 'The person invited', when: 'An admin invites someone to the portal', group: 'Sign-in', defaultEnabled: true, required: true, action: 'Accept invitation', why: 'an IAC administrator invited you to the asset portal' },
  { key: 'VERIFY_EMAIL', sample: { subject: 'Verify your IAC portal email', text: 'Open the IAC portal to continue: [link]\nThis link expires in 1440 minutes. If you did not request it, disregard this email.' }, name: 'Confirm email address', to: 'The person signing up', when: 'A new account confirms its email', group: 'Sign-in', defaultEnabled: true, required: true, action: 'Confirm email address', why: 'this address was used to sign up to the asset portal' },
  { key: 'RESET_PASSWORD', sample: { subject: 'Reset your IAC portal password', text: 'Open the IAC portal to continue: [link]\nThis link expires in 30 minutes. If you did not request it, disregard this email.' }, name: 'Reset password', to: 'The person who asked', when: 'Someone asks to reset their password', group: 'Sign-in', defaultEnabled: true, required: true, action: 'Reset password', why: 'someone asked to reset the password of your portal account' },
  { key: 'EMAIL_CHANGE', sample: { subject: 'Confirm your IAC portal email change', text: 'Confirm this email address for your IAC portal account: [link]\nThis link expires in 60 minutes. If you did not request this change, disregard this email.' }, name: 'Confirm new email', to: 'The new address', when: 'An account email is changed', group: 'Sign-in', defaultEnabled: true, required: true, action: 'Confirm new email', why: 'this address was entered as the new email of a portal account' },
  { key: 'EMAIL_CHANGED', sample: { subject: 'Your IAC portal email was changed', text: 'The email address for your IAC portal account was changed to [new email]. If you did not approve this change, contact your IAC administrator.' }, name: 'Email was changed', to: 'The old address', when: 'An account email change is confirmed', group: 'Sign-in', defaultEnabled: true, required: true, action: 'Open IAC Asset Management', why: 'this was the email address of your portal account' },
  {
    key: 'MFA_RESET', name: 'Authenticator was reset', to: 'The person whose authenticator was reset', when: 'A Super Admin resets someone’s authenticator (two-step sign-in)', group: 'Sign-in', defaultEnabled: false,
    action: 'Sign in and set up again', why: 'the two-step sign-in of your portal account was reset',
    template: {
      subject: 'Your IAC portal authenticator was reset',
      body: `Hello,

A Super Admin has reset the authenticator (two-step sign-in) on your IAC Asset portal account. You have been signed out everywhere, and your old recovery codes no longer work.

Reset by: {{reset_by}}
When: {{when}}

The next time you sign in, you will be asked to set up your authenticator app again: {{link}}

If you did not ask for this, contact the IT team straight away.

${SIGN_OFF}`,
    },
  },
  {
    key: 'ACCESS_CHANGED', name: 'Your portal access changed', to: 'The person whose access changed', when: 'An admin changes someone’s roles or switches their account on or off', group: 'Sign-in', defaultEnabled: false,
    action: 'Open IAC Asset Management', why: 'your access to the asset portal was changed',
    template: {
      subject: 'Your IAC portal access has changed',
      body: `Hello,

Your access to the IAC Asset portal has been changed by {{changed_by}}, and you have been signed out.

Account: {{account_state}}
Roles: {{roles}}

If your account is active, sign in again to see what you can now do: {{link}}

If you think this is a mistake, contact the IT team.

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- assets */
  {
    key: 'ASSIGNMENT_CREATED', name: 'Asset given to you', to: 'The new holder', when: 'An asset is assigned to someone', group: 'Assets', defaultEnabled: true,
    action: 'Check and accept', why: 'an asset was assigned to you',
    template: {
      subject: 'Asset {{asset_code}} has been assigned to you',
      body: `Hello,

An asset has been assigned to you in the IAC Asset portal.

Asset: {{asset_code}}
Description: {{asset_description}}

Please sign in and check that the details match the item you have received, then accept the assignment. If anything is wrong, or you have not received the item, choose Dispute so the team can correct it.

Open My assets: {{link}}

You are responsible for this asset while it is with you. Please keep it safe and raise a support ticket in the portal if it needs repair.

${SIGN_OFF}`,
    },
  },
  {
    key: 'ASSIGNMENT_ENDED', name: 'Asset returned', to: 'The holder', when: 'An asset is taken back or returned to store', group: 'Assets', defaultEnabled: true,
    action: 'View my assets', why: 'an asset assigned to you was returned',
    template: {
      subject: 'Asset {{asset_code}} has been returned',
      body: `Hello,

This asset is no longer assigned to you. It has been returned and your custody record for it is now closed.

Asset: {{asset_code}}
Description: {{asset_description}}

You can see the assets you still hold on My assets: {{link}}

If you still have this item with you, or you think this is a mistake, please contact the IT team or raise a support ticket in the portal.

${SIGN_OFF}`,
    },
  },
  {
    key: 'ASSIGNMENT_DISPUTED', name: 'Holder disputed an asset', to: 'The asset’s team', when: 'The person an asset was given to says the details are wrong or they did not receive it', group: 'Assets', defaultEnabled: false,
    action: 'View asset', why: 'you are in the team that looks after this asset',
    template: {
      subject: 'Asset {{asset_code}} was disputed by {{holder}}',
      body: `Hello,

{{holder}} has disputed the assignment of an asset: the details do not match the item they have, or they have not received it.

Asset: {{asset_code}}
Description: {{asset_description}}
Their reason: {{reason}}

Please check the asset and the custody record, and correct them or contact {{holder}}: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'ASSET_TEAM_TRANSFER', name: 'Team transfer', to: 'Leads of both teams', when: 'An asset moves between teams', group: 'Assets', defaultEnabled: true,
    action: 'View transfers', why: 'you are in one of the teams involved in this transfer',
    template: {
      subject: 'Asset {{asset_code}}: team transfer {{event}}',
      body: `Hello,

The request to move an asset to another team has been {{event}}.

Asset: {{asset_code}}
Note: {{note}}

You can see the transfer and the asset's history in the portal: {{link}}

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- support */
  {
    key: 'TICKET_CREATED', name: 'Support ticket created', to: 'The handling team and admins', when: 'A support ticket is raised', group: 'Support', defaultEnabled: true,
    action: 'View ticket', why: 'you are in the team that handles this ticket, or an admin',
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
    key: 'TICKET_REPLY', name: 'Support ticket reply', to: 'The reporter; or the handling team when the reporter replies', when: 'Someone adds a public reply', group: 'Support', defaultEnabled: true,
    action: 'Read the reply', why: 'you raised this ticket or are in the team that handles it',
    template: {
      subject: 'New reply on support ticket #{{ticket_number}}',
      body: `Hello,

There is a new reply on a support ticket.

Ticket: #{{ticket_number}}
Subject: {{ticket_subject}}

Please sign in to read it and respond if more information is needed: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'TICKET_COMPLETED', name: 'Support ticket completed', to: 'The reporter', when: 'A ticket is marked done', group: 'Support', defaultEnabled: true,
    action: 'View ticket', why: 'you raised this support ticket',
    template: {
      subject: 'Support ticket #{{ticket_number}} has been completed',
      body: `Hello,

Your support ticket has been marked as completed.

Ticket: #{{ticket_number}}
Subject: {{ticket_subject}}

You can read how it was resolved here: {{link}}

If the problem is not fixed, or comes back, please raise a new ticket in the portal and mention #{{ticket_number}} so the team can follow up.

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- requests */
  {
    key: 'request_created', name: 'Request needs a decision (older flow)', to: 'Leads of the team', when: 'No longer sent: new requests go to the reporting manager first (see Request needs your approval)', group: 'Requests', defaultEnabled: true,
    action: 'Review request', why: 'you lead the team this request was sent to',
    template: {
      subject: 'Request #{{request_number}} from {{requester}} needs your decision',
      body: `Hello,

{{requester}} has requested items from your team.

Request: #{{request_number}}
Requested by: {{requester}}

Please review each item and approve or reject it in the portal: {{link}}

Once you approve an item, your team will be asked to hand it over.

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_decided', name: 'Request item approved / not approved', to: 'The requester', when: 'The team lead decides or declines one item', group: 'Requests', defaultEnabled: true,
    action: 'View my request', why: 'you made this request',
    template: {
      subject: 'Request #{{request_number}}: {{item}} {{decision}}',
      body: `Hello,

Your request for {{quantity}} × {{item}} has been {{decision}}.

Request: #{{request_number}}
Item: {{item}}
Quantity: {{quantity}}
Note from the team: {{note}}

{{next_step}}

You can see your requests here: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_to_hand_over', name: 'Approved item to hand over', to: 'The team', when: 'A request line is approved', group: 'Requests', defaultEnabled: true,
    action: 'Hand over', why: 'you are in the team that hands over this item',
    template: {
      subject: 'Request #{{request_number}}: please hand over {{quantity}} × {{item}}',
      body: `Hello,

{{quantity}} × {{item}} has been approved for {{requester}}.

Request: #{{request_number}}
For: {{requester}}
Item: {{item}}
Quantity: {{quantity}}

Please open Requests → Team requests in the portal and use Hand over to give them a suitable asset: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_fulfilled', name: 'Request handed over', to: 'The requester', when: 'The item is handed over', group: 'Requests', defaultEnabled: true,
    action: 'Confirm on My assets', why: 'you made this request',
    template: {
      subject: 'Request #{{request_number}}: your {{item}} is ready',
      body: `Hello,

Your requested item has been handed over to you.

Request: #{{request_number}}
Item: {{item}}

When you receive it, please confirm it on My assets so the record is complete: {{link}}

If you have not received it, please contact the team or raise a support ticket in the portal.

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_approval_needed', name: 'Request needs the manager\'s approval', to: 'The requester\'s reporting manager (or whoever an admin reassigns step 1 to)', when: 'A request reaches step 1, the reporting manager', group: 'Requests', defaultEnabled: false,
    action: 'Review request', why: 'the request is waiting for your approval',
    template: {
      subject: 'Request #{{request_number}} from {{requester}} needs your approval',
      body: `Hello,

{{requester}} has asked for {{items}}. It is waiting for your approval as {{step}}.

Request: #{{request_number}}
Requested by: {{requester}}
Items: {{items}}
Your step: {{step}}

Please open the request to approve it, send it back for changes, or reject it: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_cco_approval', name: 'Request reaches the approver (step 2)', to: 'The approver chosen in Requests → Settings, or whoever an admin reassigns step 2 to', when: 'A request reaches step 2, after the reporting manager', group: 'Requests', defaultEnabled: false,
    action: 'Review request', why: 'the request is waiting for your approval',
    template: {
      subject: 'Request #{{request_number}} from {{requester}} needs your approval as {{step}}',
      body: `Hello,

{{requester}} has asked for {{items}}. Their reporting manager has dealt with it and it now needs your approval as {{step}}.

Request: #{{request_number}}
Requested by: {{requester}}
Items: {{items}}
Your step: {{step}}

Once you approve, it goes to the IT or Admin team to arrange.

Please open the request to approve it, send it back for changes, or reject it: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_update', name: 'Your request has moved on', to: 'The requester', when: 'A request is approved at a step, sent back, rejected or reaches the team', group: 'Requests', defaultEnabled: false,
    action: 'View my request', why: 'you made this request',
    template: {
      subject: 'Request #{{request_number}}: an update',
      body: `Hello,

{{update}}

Request: #{{request_number}}
Comment: {{comment}}

{{next_step}}

You can follow your request here: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'request_comment', name: 'New comment on a request', to: 'Everyone involved in the request except the writer', when: 'Someone adds a comment to a request', group: 'Requests', defaultEnabled: false,
    action: 'Reply', why: 'you are involved in this request',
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
    action: 'View request', why: 'the request was waiting on you or your team',
    template: {
      subject: 'Request #{{request_number}} was cancelled by {{requester}}',
      body: `Hello,

{{requester}} has cancelled their request, so nothing more is needed from you.

Request: #{{request_number}}
Cancelled by: {{requester}}
Their note: {{comment}}

You can see the request here: {{link}}

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- finance */
  {
    key: 'finance_submitted', name: 'Asset waiting for Finance', to: 'Finance', when: 'A new or edited asset goes to Finance review', group: 'Finance', defaultEnabled: true,
    action: 'Open Finance review', why: 'you are in the Finance team',
    template: {
      subject: 'Asset {{asset_code}} {{state}} for Finance review',
      body: `Hello,

An asset {{state}} and is waiting in the Finance review queue.{{cost_note}}

Asset: {{asset_code}}
Description: {{asset_description}}

Please check the purchase details and invoice, then approve it or send it back with a reason: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'finance_rejected', name: 'Sent back by Finance', to: 'The asset’s team', when: 'Finance sends an asset back', group: 'Finance', defaultEnabled: true,
    action: 'Correct the asset', why: 'you are in the team that looks after this asset',
    template: {
      subject: 'Asset {{asset_code}} was sent back by Finance',
      body: `Hello,

Finance has sent an asset back for correction.

Asset: {{asset_code}}
Reason: {{reason}}

Please correct the invoice or details in the portal and resubmit it for review: {{link}}

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- subscriptions */
  {
    key: 'SUBSCRIPTION_RENEWAL', name: 'Subscription renewal coming up', to: 'The responsible person and the IT team',
    when: '30 days and 7 days before a subscription renews', group: 'Subscriptions', defaultEnabled: false,
    action: 'Open subscription', why: 'you are responsible for this subscription or in the IT team',
    template: {
      subject: 'Reminder: {{subscription}} renews in {{days}} days',
      body: `Hello,

This is a reminder that {{subscription}} renews in {{days}} days.

Subscription: {{subscription}}
Vendor: {{vendor}}
Renews on: {{renewal_date}}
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
    action: 'Review invoice', why: 'you are in the Finance team',
    template: {
      subject: 'Subscription invoice waiting for review: {{subscription}}',
      body: `Hello,

The IT team has attached a subscription invoice. It is waiting for your review.

Subscription: {{subscription}}
Amount: {{amount}}

Please check the invoice and approve it, or send it back with a reason: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'subscription_invoice_rejected', name: 'Subscription invoice sent back', to: 'Who attached it and the responsible person',
    when: 'Finance sends a subscription invoice back', group: 'Subscriptions', defaultEnabled: false,
    action: 'Attach a corrected invoice', why: 'you attached this invoice or are responsible for the subscription',
    template: {
      subject: 'Invoice for {{subscription}} was sent back by Finance',
      body: `Hello,

Finance has sent back a subscription invoice.

Subscription: {{subscription}}
Invoice: {{invoice_file}}
Reason: {{reason}}

Please attach a corrected invoice on the subscription page: {{link}}

${SIGN_OFF}`,
    },
  },
  {
    key: 'subscription_invoice_missing', name: 'Subscription invoice missing', to: 'The IT team',
    when: 'A billing period of a subscription ends with no invoice attached', group: 'Subscriptions', defaultEnabled: false,
    action: 'Attach invoice', why: 'you are in the IT team',
    template: {
      subject: 'Invoice missing: {{subscription}} ({{period}})',
      body: `Hello,

No invoice has been attached for a billing period that has ended.

Subscription: {{subscription}}
Billing period: {{period}}

Please get the invoice from the vendor and attach it on the subscription page, so Finance can approve it: {{link}}

${SIGN_OFF}`,
    },
  },

  /* ---------------------------------------------------------------- administration */
  {
    key: 'ZOHO_LEAVERS', name: 'Leavers still holding assets', to: 'Admins', when: 'The nightly Zoho sync finds leavers with assets', group: 'Administration', defaultEnabled: true,
    action: 'Open To recover', why: 'you are a Super Admin',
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

/** Example details for the Email centre preview, by placeholder. Unknown ones show as [name]. */
const EXAMPLES: Record<string, string> = {
  asset_code: 'IAC-LT-0042',
  asset_description: 'Dell Latitude 5440 laptop',
  event: 'approved',
  note: 'Moving to the Admin team for the new reception desk',
  ticket_number: '128',
  ticket_subject: 'Laptop battery drains quickly',
  priority: 'High',
  requester: 'Swastik Majumder',
  request_number: '4',
  item: 'Mouse',
  items: '1 × Mouse',
  quantity: '1',
  decision: 'approved',
  next_step: 'The IT team will hand it over to you soon.',
  step: 'Reporting manager',
  update: 'Your reporting manager approved your request.',
  comment: 'Please send the wireless one if you have it.',
  author: 'Anubhav Sen',
  state: 'was registered',
  cost_note: '',
  reason: 'The invoice total does not match the purchase cost.',
  subscription: 'Microsoft 365 Business',
  vendor: 'Microsoft',
  renewal_date: '15 Jan 2027',
  days: '30',
  cost: '₹1,20,000 a year',
  auto_renew: 'Yes',
  amount: '₹1,20,000',
  invoice_file: 'invoice-dec-2026.pdf',
  period: '1 Nov 2026 – 30 Nov 2026',
  leavers: '- Ria Das <ria.das@example.org>: IAC-LT-0017 Lenovo ThinkPad\n- Arjun Paul <arjun.paul@example.org>: IAC-PH-0005 iPhone 13',
  accounts_note: '',
  holder: 'Swastik Majumder',
  reset_by: 'IT Team',
  when: '15 Dec 2026, 3:07 pm',
  changed_by: 'IT Team',
  account_state: 'Active',
  roles: 'Employee, Team lead',
};

/** The page each group's example {{link}} opens, for the preview. */
const EXAMPLE_PATHS: Record<EmailType['group'], string> = {
  'Sign-in': '/',
  Assets: '/my-assets',
  Support: '/tickets/00000000-0000-4000-8000-000000000128',
  Requests: '/requests?open=00000000-0000-4000-8000-000000000004',
  Finance: '/finance',
  Subscriptions: '/subscriptions',
  Administration: '/admin/directory',
};

/** Example values for one email's placeholders, with full portal links. */
export function exampleValues(type: EmailType, origin: string): Record<string, string> {
  return {
    ...EXAMPLES,
    link: `${origin}${EXAMPLE_PATHS[type.group]}`,
    portal_link: origin,
  };
}
