/**
 * Portal notifications that mirror emails. Db.notify calls these to turn an email into the
 * short entry shown on the person's Notifications page.
 */

const PATH = /^\/([A-Za-z0-9][A-Za-z0-9._~\-/?=&%#+]*)?$/;

/**
 * The portal page an email points at, as a path ("/tickets/…"), or null. Accepts a path or a full
 * address on this portal; anything else (another site, "//host", odd characters) gives null.
 */
export function portalPath(link: string | undefined, origin: string): string | null {
  if (!link) return null;
  let value = link.trim();
  const base = origin.replace(/\/+$/, '');
  if (base && (value === base || value.startsWith(`${base}/`))) value = value.slice(base.length) || '/';
  if (value.length > 300 || !PATH.test(value)) return null;
  return value;
}

/**
 * The short text of a notification: the email's plain text without web addresses (the entry has
 * its own Open button), blank lines tidied, cut to 500 characters.
 */
export function notificationText(text: string, max = 500): string {
  const clean = text
    .replace(/:?[ \t]*https?:\/\/\S+/g, '')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** Cut a title to the column size. */
export function notificationTitle(subject: string, max = 200): string {
  const clean = subject.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}
