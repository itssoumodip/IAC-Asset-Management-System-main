/**
 * Apple gives websites no install button, so iPhone and iPad users add the portal by hand. Where the
 * Share button sits depends on the browser; this picks the right words for the one in use.
 */
export type IosBrowser = 'safari-iphone' | 'safari-ipad' | 'other-browser' | 'in-app';

export function iosBrowser(userAgent: string): IosBrowser {
  if (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|Brave/i.test(userAgent)) return 'other-browser';
  // A page opened inside another app (WhatsApp, Gmail, Instagram) has no "Safari/" in its name, or
  // names the app. Those windows cannot add anything to the home screen.
  if (!/Safari\//.test(userAgent) || /FBAN|FBAV|Instagram|WhatsApp|GSA\/|Line\//i.test(userAgent)) return 'in-app';
  // iPads present themselves as a Mac.
  return /iPhone|iPod/.test(userAgent) ? 'safari-iphone' : 'safari-ipad';
}

export const SHARE_PLACE: Record<Exclude<IosBrowser, 'in-app'>, string> = {
  'safari-iphone': 'In the bar at the bottom of the screen. If you do not see it, tap ••• first.',
  'safari-ipad': 'At the top right of the screen.',
  'other-browser': 'In the address bar, or in your browser’s menu.',
};
