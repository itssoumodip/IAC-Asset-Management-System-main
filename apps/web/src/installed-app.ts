/**
 * When the portal is installed on a phone (Android "Install app", iPhone "Add to Home Screen") it
 * should behave like an app: no pinch zoom and no double-tap zoom. In a normal browser tab zoom
 * stays available, as people expect from a website.
 */

/** The viewport used inside the installed app. maximum-scale=1 also stops iPhones zooming into a field on focus. */
export const INSTALLED_VIEWPORT =
  'width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';

type WindowLike = Pick<Window, 'matchMedia'> & { navigator: Navigator & { standalone?: boolean } };

/** True when the page runs as the installed app rather than in a browser tab. */
export function isInstalledApp(win: WindowLike): boolean {
  const mode = (m: string) => win.matchMedia?.(`(display-mode: ${m})`).matches ?? false;
  // iPhone home-screen apps report navigator.standalone instead of the display-mode query.
  return mode('standalone') || mode('fullscreen') || win.navigator.standalone === true;
}

/** Turns zoom off inside the installed app. Returns whether it did. */
export function lockZoomInInstalledApp(win: Window = window, doc: Document = document): boolean {
  if (!isInstalledApp(win as WindowLike)) return false;
  // CSS (tailwind.css): touch-action pan-x pan-y on this class blocks pinch and double-tap zoom on Android.
  doc.documentElement.classList.add('installed-app');
  doc.querySelector('meta[name="viewport"]')?.setAttribute('content', INSTALLED_VIEWPORT);
  // iPhones ignore user-scalable=no, so stop their pinch gestures directly.
  const stop = (e: Event) => e.preventDefault();
  doc.addEventListener('gesturestart', stop, { passive: false });
  doc.addEventListener('gesturechange', stop, { passive: false });
  doc.addEventListener('gestureend', stop, { passive: false });
  doc.addEventListener(
    'touchmove',
    (e) => {
      if ((e as TouchEvent).touches?.length > 1) e.preventDefault();
    },
    { passive: false },
  );
  return true;
}
