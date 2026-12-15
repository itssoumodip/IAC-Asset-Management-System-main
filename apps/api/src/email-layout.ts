/**
 * The branded HTML layout every portal email is sent in, next to its plain text.
 *
 * The plain text stays the source of truth: it is what the Email centre lets a Super Admin edit,
 * and it goes out unchanged as the text part. The HTML is drawn from it with a few conventions,
 * so an edited message keeps the layout:
 *   - the subject is the title;
 *   - a paragraph made only of "Label: value" lines becomes a small details table;
 *   - lines starting with "- " become a list;
 *   - the last line that ends with a link to this portal becomes the action button, with the
 *     words before it above the button and the plain link shown small below as a fallback.
 *
 * Every piece of text is HTML-escaped; only links to this portal are made clickable. Table-based,
 * inline styles and web-safe fonts so it reads the same in Gmail, Outlook and Apple Mail, in light
 * and dark mode.
 */

export type EmailLayoutInput = {
  subject: string;
  text: string;
  /** The portal's origin (APP_ORIGIN), e.g. https://indiaautismcenter.in. */
  origin: string;
  /** Button label, e.g. "Review request". */
  action?: string;
  /** Why the person got this email, finishing "You are receiving this because …". */
  why?: string;
};

const FONT = "'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const NAVY = '#333f90';
const INK = '#15181d';
const BODY = '#363b45';
const MUTED = '#6b7380';
const RULE = '#e2e5eb';
const PAGE = '#f2f3f9';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/g;
/** A URL without the sentence punctuation that often follows it. */
const trimUrl = (url: string) => url.replace(/[.,;:!?)\]]+$/, '');

/** True for an http(s) address on this portal (same origin), the only links made clickable. */
export function portalUrl(url: string, origin: string): boolean {
  try {
    const parsed = new URL(url);
    const base = new URL(origin);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === base.origin;
  } catch {
    return false;
  }
}

const linkStyle = `color:${NAVY};text-decoration:underline;word-break:break-all`;

/** Escaped text with portal links made clickable; other addresses stay plain text. */
function inline(text: string, origin: string): string {
  let out = '';
  let last = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = trimUrl(match[0]);
    const start = match.index ?? 0;
    out += escapeHtml(text.slice(last, start));
    out += portalUrl(url, origin)
      ? `<a href="${escapeHtml(url)}" style="${linkStyle}" class="em-link">${escapeHtml(url)}</a>`
      : escapeHtml(url);
    last = start + url.length;
  }
  return out + escapeHtml(text.slice(last));
}

const DETAIL = /^([A-Za-z][A-Za-z0-9 ()'’/&-]{0,30}):(?:[ \t]+(.*))?$/;
const isDetail = (line: string) => {
  const m = DETAIL.exec(line);
  return !!m && m[1]!.trim().split(/\s+/).length <= 4 && !/https?:\/\//.test(line);
};
const isBullet = (line: string) => /^\s*[-•*]\s+\S/.test(line);
const SIGN_OFF = /^(regards|kind regards|best regards|thanks|thank you|with thanks)\b/i;
const GREETING = /^(hello|hi|dear|good (morning|afternoon|evening))\b[^\n]{0,60}$/i;

type Block =
  | { kind: 'p'; lines: string[] }
  | { kind: 'details'; rows: [string, string][] }
  | { kind: 'list'; items: string[] }
  | { kind: 'signoff'; lines: string[] }
  | { kind: 'action'; url: string };

/** Splits the plain text into blocks (see the conventions at the top of this file). */
export function emailBlocks(text: string, origin: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  // The action: the last line ending with a portal link. A line a person typed (a comment, a note)
  // comes before the template's own link line, so it cannot take over the button.
  let actionLine = -1;
  let actionUrl = '';
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /(https?:\/\/[^\s<>"'`]+)\s*$/.exec(lines[i]!);
    if (m && portalUrl(trimUrl(m[1]!), origin)) {
      actionLine = i;
      actionUrl = trimUrl(m[1]!);
      break;
    }
  }
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    const clean = para.map((l) => l.trim());
    para = [];
    if (!clean.length) return;
    const rows = clean.every(isDetail)
      ? clean.map((l) => { const m = DETAIL.exec(l)!; return [m[1]!.trim(), (m[2] ?? '').trim()] as [string, string]; }).filter(([, v]) => v)
      : [];
    // A detail with nothing filled in (an empty description) is left out of the table.
    if (rows.length) blocks.push({ kind: 'details', rows });
    else if (clean.every(isBullet)) blocks.push({ kind: 'list', items: clean.map((l) => l.replace(/^\s*[-•*]\s+/, '')) });
    else if (SIGN_OFF.test(clean[0]!) && clean.length <= 4) blocks.push({ kind: 'signoff', lines: clean });
    else blocks.push({ kind: 'p', lines: clean });
  };
  lines.forEach((line, i) => {
    if (i === actionLine) {
      // Words on the same line before the link ("Open the request to reply:") go above the button.
      const lead = line.slice(0, line.lastIndexOf(actionUrl)).replace(/[\s:–—-]+$/, '').trim();
      if (lead) para.push(lead);
      flush();
      blocks.push({ kind: 'action', url: actionUrl });
      return;
    }
    if (!line.trim()) flush();
    else para.push(line);
  });
  flush();
  return blocks;
}

function button(url: string, label: string): string {
  const href = escapeHtml(url);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 6px">
<tr><td align="center" bgcolor="${NAVY}" class="em-btn" style="background:${NAVY};border-radius:8px;mso-padding-alt:12px 24px">
<a href="${href}" target="_blank" class="em-btn-a" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(label)}</a>
</td></tr></table>
<p class="em-muted" style="margin:0 0 20px;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED}">If the button does not work, copy this link into your browser:<br><a href="${href}" style="${linkStyle};color:${MUTED}" class="em-link">${href}</a></p>`;
}

function renderBlock(block: Block, origin: string, action: string): string {
  const p = (html: string) =>
    `<p class="em-text" style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:24px;color:${BODY}">${html}</p>`;
  switch (block.kind) {
    case 'p':
      return p(block.lines.map((l) => inline(l, origin)).join('<br>'));
    case 'signoff':
      return `<p class="em-text" style="margin:8px 0 0;font-family:${FONT};font-size:14px;line-height:22px;color:${BODY}">${block.lines.map((l) => escapeHtml(l)).join('<br>')}</p>`;
    case 'list':
      return `<ul class="em-text" style="margin:0 0 16px;padding-left:20px;font-family:${FONT};font-size:15px;line-height:24px;color:${BODY}">${block.items.map((item) => `<li style="margin:0 0 4px">${inline(item, origin)}</li>`).join('')}</ul>`;
    case 'details':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-card" style="margin:0 0 20px;border:1px solid ${RULE};border-radius:8px;border-collapse:separate;background:#fafbfc">
${block.rows
  .map(
    ([label, value], i) =>
      `<tr><td valign="top" class="em-muted" style="padding:10px 14px;${i ? `border-top:1px solid ${RULE};` : ''}font-family:${FONT};font-size:13px;line-height:20px;color:${MUTED};width:38%">${escapeHtml(label)}</td><td valign="top" class="em-strong" style="padding:10px 14px;${i ? `border-top:1px solid ${RULE};` : ''}font-family:${FONT};font-size:14px;line-height:20px;color:${INK};font-weight:600">${inline(value, origin)}</td></tr>`,
  )
  .join('\n')}
</table>`;
    case 'action':
      return button(block.url, action);
  }
}

/** The first sentence-like paragraph (not the greeting), for the inbox preview line. */
function preheader(blocks: Block[]): string {
  const para = blocks.find((b) => b.kind === 'p' && !GREETING.test(b.lines.join(' '))) as { lines: string[] } | undefined;
  const text = (para?.lines.join(' ') ?? '').replace(URL_IN_TEXT, '').replace(/\s+/g, ' ').trim();
  return text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text;
}

/** The full HTML document of one email. */
export function emailHtml(input: EmailLayoutInput): string {
  const origin = input.origin.replace(/\/+$/, '');
  const action = input.action?.trim() || 'Open IAC Asset Management';
  const blocks = emailBlocks(input.text, origin);
  // Every email offers a way into the portal, even a short fallback text without a link.
  if (!blocks.some((b) => b.kind === 'action')) {
    const at = blocks.findIndex((b) => b.kind === 'signoff');
    const home: Block = { kind: 'action', url: `${origin}/` };
    if (at >= 0) blocks.splice(at, 0, home);
    else blocks.push(home);
  }
  const body = blocks.map((b) => renderBlock(b, origin, action)).join('\n');
  const logo = escapeHtml(`${origin}/email-logo.png`);
  const home = escapeHtml(`${origin}/`);
  const notifications = escapeHtml(`${origin}/notifications`);
  const why = input.why?.trim();
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(input.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><style>td,p,a,li{font-family:Arial,sans-serif !important}</style><![endif]-->
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
body{margin:0;padding:0;width:100% !important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table{border-collapse:collapse}
img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic}
@media (max-width:620px){.em-shell{width:100% !important}.em-pad{padding-left:20px !important;padding-right:20px !important}}
@media (prefers-color-scheme:dark){
.em-page{background:#0f132b !important}
.em-sheet{background:#1a1d24 !important;border-color:#2c313b !important}
.em-title,.em-strong{color:#f2f3f9 !important}
.em-text{color:#d5d9e0 !important}
.em-muted{color:#9aa1ad !important}
.em-card{background:#20242c !important;border-color:#2c313b !important}
.em-card td{border-color:#2c313b !important}
.em-link{color:#9aa0cc !important}
.em-brand{color:#e3e5f2 !important}
}
[data-ogsc] .em-title,[data-ogsc] .em-strong{color:#f2f3f9 !important}
[data-ogsc] .em-text{color:#d5d9e0 !important}
[data-ogsc] .em-muted{color:#9aa1ad !important}
[data-ogsc] .em-link{color:#9aa0cc !important}
</style>
</head>
<body class="em-page" style="margin:0;padding:0;background:${PAGE}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${PAGE};opacity:0">${escapeHtml(preheader(blocks))}&#8202;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-page" bgcolor="${PAGE}" style="background:${PAGE}">
<tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="em-shell" style="width:600px;max-width:600px">
<tr><td class="em-pad" style="padding:4px 8px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding-right:12px"><a href="${home}" target="_blank" style="text-decoration:none"><img src="${logo}" width="40" height="40" alt="IAC" style="display:block;width:40px;height:40px;border-radius:8px;background:#ffffff"></a></td>
<td valign="middle" class="em-brand" style="font-family:${FONT};font-size:17px;line-height:22px;font-weight:700;color:${NAVY}">IAC Asset Management<br><span class="em-muted" style="font-size:12px;line-height:16px;font-weight:400;color:${MUTED}">India Autism Center, Kolkata</span></td>
</tr></table>
</td></tr>
<tr><td class="em-sheet em-pad" bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${RULE};border-top:4px solid ${NAVY};border-radius:12px;padding:28px 32px 24px">
<h1 class="em-title" style="margin:0 0 18px;font-family:${FONT};font-size:21px;line-height:28px;font-weight:700;color:${INK}">${escapeHtml(input.subject)}</h1>
${body}
</td></tr>
<tr><td class="em-pad" style="padding:18px 8px 8px;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED}">
<p class="em-muted" style="margin:0 0 6px;color:${MUTED}">Sent by the IT Team, India Autism Center, from <a href="${home}" target="_blank" class="em-link" style="color:${MUTED};text-decoration:underline">IAC Asset Management</a>.</p>
${why ? `<p class="em-muted" style="margin:0 0 6px;color:${MUTED}">You are receiving this because ${escapeHtml(why.replace(/\.$/, ''))}.</p>` : ''}
<p class="em-muted" style="margin:0;color:${MUTED}">You can also see your updates on your <a href="${notifications}" target="_blank" class="em-link" style="color:${MUTED};text-decoration:underline">Notifications page</a>. The IT team chooses which emails the portal sends; to stop or change one, contact the IT team.</p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}
