import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailBlocks, emailHtml, escapeHtml, portalUrl } from '../src/email-layout';
import { EMAIL_TYPES, exampleValues, placeholdersIn, renderEmail } from '../src/email-catalog';

const origin = 'https://indiaautismcenter.in';
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);

test('a request update with no comment leaves the Comment row out', () => {
  const body = EMAIL_TYPES.find((t) => t.key === 'request_update')!.template!.body;
  const values = {
    request_number: '6',
    update: 'Your request has been approved.',
    comment: '',
    next_step: 'The IT team will hand it over.',
    link: `${origin}/requests/1`,
    portal_link: origin,
  };
  const rows = (text: string) => emailBlocks(text, origin).flatMap((b) => (b.kind === 'details' ? b.rows : []));
  assert.deepEqual(rows(renderEmail(body, values)), [['Request', '#6']]);
  assert.deepEqual(rows(renderEmail(body, { ...values, comment: 'Approved for the new hire' })), [
    ['Request', '#6'],
    ['Comment', 'Approved for the new hire'],
  ]);
});

test('escapeHtml escapes every HTML-significant character', () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
});

test('portalUrl accepts only http(s) links on the portal origin', () => {
  assert.equal(portalUrl(`${origin}/requests?open=1`, origin), true);
  assert.equal(portalUrl('https://indiaautismcenter.in.evil.example/x', origin), false);
  assert.equal(portalUrl('https://evil.example/', origin), false);
  assert.equal(portalUrl('javascript:alert(1)', origin), false);
  assert.equal(portalUrl('not a url', origin), false);
});

test('the request approval email gets a title, details table, button and fallback link', () => {
  const text = `Hello,

Swastik Majumder has asked for 1 × Mouse. It is waiting for your approval as Reporting manager.

Request: #4
Requested by: Swastik Majumder
Items: 1 × Mouse
Your step: Reporting manager

Please open the request to approve it, send it back for changes, or reject it: ${origin}/requests?open=96557621-e49d-45be-9a89-51744426129a

Regards,
IT Team
India Autism Center`;
  const html = emailHtml({
    subject: 'Request #4 from Swastik Majumder needs your approval',
    text,
    origin,
    action: 'Review request',
    why: 'the request is waiting for your approval',
  });
  assert.match(html, /<h1[^>]*>Request #4 from Swastik Majumder needs your approval<\/h1>/);
  assert.match(html, />Requested by<\/td><td[^>]*>Swastik Majumder<\/td>/);
  assert.match(html, />Your step<\/td><td[^>]*>Reporting manager<\/td>/);
  assert.match(html, />Review request<\/a>/);
  // The words before the link stay, without the trailing colon, above the button.
  assert.match(html, /send it back for changes, or reject it<\/p>/);
  // Button and the small fallback link both go to the request.
  const link = `${origin}/requests?open=96557621-e49d-45be-9a89-51744426129a`;
  assert.equal(hrefs(html).filter((h) => h === link).length, 2);
  assert.match(html, /If the button does not work/);
  assert.match(html, /You are receiving this because the request is waiting for your approval\./);
  // Hosted logo, web-safe fonts only, no embedded images or web fonts.
  assert.match(html, /<img src="https:\/\/indiaautismcenter\.in\/email-logo\.png"/);
  assert.doesNotMatch(html, /data:image|fonts\.googleapis|@import|<script/i);
  assert.match(html, /prefers-color-scheme:dark/);
});

test('user-supplied text cannot inject HTML anywhere', () => {
  const evil = `<img src=x onerror=alert(1)>"'&<script>alert(2)</script>`;
  const html = emailHtml({
    subject: `Ticket ${evil}`,
    text: `Hello,\n\n${evil}\n\nSubject: ${evil}\nPriority: High\n\n- ${evil}\n\nOpen: ${origin}/tickets/1`,
    origin,
    action: `Open ${evil}`,
    why: `you ${evil}`,
  });
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /onerror=alert\(1\)>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;&lt;script&gt;/);
});

test('only portal links become links; others and javascript: stay plain text', () => {
  const html = emailHtml({
    subject: 'Comment',
    text: `Hello,\n\nSee https://phish.example/login and javascript:alert(1) and ${origin}/assets/9.\n\nOpen the request to reply: ${origin}/requests?open=1`,
    origin,
  });
  for (const h of hrefs(html)) assert.ok(h.startsWith(`${origin}/`), `unexpected link ${h}`);
  assert.match(html, /https:\/\/phish\.example\/login/);
  assert.match(html, new RegExp(`href="${origin}/assets/9"`));
});

test('a portal link typed in a comment cannot take over the action button', () => {
  const blocks = emailBlocks(
    `Anubhav commented:\n\nClick here: ${origin}/evil-looking-page\n\nOpen the request to reply: ${origin}/requests?open=1`,
    origin,
  );
  const actions = blocks.filter((b) => b.kind === 'action');
  assert.deepEqual(actions, [{ kind: 'action', url: `${origin}/requests?open=1` }]);
});

test('empty details are left out and "- " lines become a list', () => {
  const blocks = emailBlocks('Asset: IAC-1\nDescription: \n\n- one\n- two', origin);
  assert.deepEqual(blocks, [
    { kind: 'details', rows: [['Asset', 'IAC-1']] },
    { kind: 'list', items: ['one', 'two'] },
  ]);
});

test('a message without a link still offers a button to the portal home', () => {
  const html = emailHtml({ subject: 'Hi', text: 'A short fallback text.\n\nRegards,\nIT Team', origin, action: 'View ticket' });
  assert.match(html, new RegExp(`href="${origin}/"[^>]*class="em-btn-a"[^>]*>View ticket</a>`));
  // The button sits above the sign-off.
  assert.ok(html.indexOf('em-btn-a') < html.indexOf('Regards,'));
});

test('every email in the catalog renders in the layout with its example details', () => {
  for (const type of EMAIL_TYPES) {
    assert.ok(type.action.trim(), `${type.key} has a button label`);
    assert.ok(type.why.trim(), `${type.key} says why it was sent`);
    if (!type.template) continue;
    const values = exampleValues(type, origin);
    for (const p of placeholdersIn(`${type.template.subject}\n${type.template.body}`))
      assert.ok(p in values, `${type.key}: no example for {{${p}}}`);
    const subject = renderEmail(type.template.subject, values);
    const text = renderEmail(type.template.body, values);
    const html = emailHtml({ subject, text, origin, action: type.action, why: type.why });
    assert.doesNotMatch(`${subject}\n${text}`, /\{\{|\}\}/, `${type.key} left a placeholder`);
    assert.doesNotMatch(html, /\{\{\s*[a-z_]+\s*\}\}/i, `${type.key} left a placeholder in the HTML`);
    assert.match(html, new RegExp(`class="em-btn-a"[^>]*>${escapeHtml(type.action)}</a>`), `${type.key} has its button`);
    assert.match(html, /Sent by the IT Team, India Autism Center/);
  }
});

test('new email types start switched off', () => {
  for (const key of ['MFA_RESET', 'ACCESS_CHANGED', 'ASSIGNMENT_DISPUTED'])
    assert.equal(EMAIL_TYPES.find((t) => t.key === key)?.defaultEnabled, false, key);
});

test('Email centre preview fills the draft with example details, escaped, and needs system.admin', async () => {
  const { EmailCentreService } = await import('../src/email-centre');
  const centre = new EmailCentreService({} as any);
  const admin: any = { user: { id: 'a', roles: ['SUPER_ADMIN'], teams: [] } };
  const preview = centre.preview(admin, 'request_comment', {
    subject: 'Comment from {{author}}',
    body: 'Hello,\n\n<b>{{author}}</b> wrote: {{comment}}\n\nReply here: {{link}}',
  });
  assert.equal(preview.subject, 'Comment from Anubhav Sen');
  assert.match(preview.text, /<b>Anubhav Sen<\/b> wrote/);
  assert.match(preview.html, /&lt;b&gt;Anubhav Sen&lt;\/b&gt; wrote/);
  assert.match(preview.html, /class="em-btn-a"[^>]*>Reply<\/a>/);
  // Without a draft: the built-in text. Sign-in emails show their fixed sample.
  assert.match(centre.preview(admin, 'TICKET_CREATED', {}).subject, /^Support ticket #128 created/);
  assert.match(centre.preview(admin, 'RESET_PASSWORD', {}).html, />Reset password<\/a>/);
  assert.throws(() => centre.preview({ user: { id: 'e', roles: ['EMPLOYEE'], teams: [] } } as any, 'TICKET_CREATED', {}), (e: any) => e.status === 403);
  assert.throws(() => centre.preview(admin, 'NOPE', {}), (e: any) => e.status === 404);
});
