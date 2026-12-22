import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { api } from '../api';
import { IosInstallGuide } from './IosInstallGuide';
import { PageTitle, Panel, buttonClass, cx, noticeClass } from './ui';

type InstallPromptEvent = Event & { prompt(): Promise<void> };

/** The browser's own install prompt, kept from the moment it is offered (often before sign-in). */
let installPrompt: InstallPromptEvent | null = null;
let justInstalled = false;
const installListeners = new Set<() => void>();
const setInstallPrompt = (event: InstallPromptEvent | null) => {
  installPrompt = event;
  installListeners.forEach((listener) => listener());
};

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    setInstallPrompt(e as InstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => {
    justInstalled = true;
    setInstallPrompt(null);
  });
}

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Whether the browser offers a direct install now, and a function that opens its install box. */
function useInstall() {
  const event = useSyncExternalStore(
    (listener) => {
      installListeners.add(listener);
      return () => installListeners.delete(listener);
    },
    () => installPrompt,
  );
  const [guideOpen, setGuideOpen] = useState(false);
  const [ios] = useState(() => installPlatform() === 'ios');
  return {
    /** The browser can install directly, or this is an iPhone or iPad, where a guide shows the taps. */
    offered: !!event || ios,
    guide: guideOpen ? <IosInstallGuide onClose={() => setGuideOpen(false)} /> : null,
    installed: justInstalled || isStandalone(),
    /** False when the browser has no direct install. A prompt works once, so it is dropped after use. */
    install: async () => {
      if (!event && ios) {
        setGuideOpen(true);
        return true;
      }
      if (!event) return false;
      setInstallPrompt(null);
      return event.prompt().then(
        () => true,
        () => false,
      );
    },
  };
}

export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    // Look for a new release when the app is opened again and every hour, so installed
    // apps on phones do not keep running an old version after a deploy.
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const check = () => void registration.update().catch(() => undefined);
      window.setInterval(check, 60 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    },
  });
  useEffect(() => {
    // The service worker activates new releases immediately (skipWaiting). When it takes
    // over a page that was already running, reload once so the page uses the new code.
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
    let reloaded = false;
    const onChange = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onChange);
    return () => navigator.serviceWorker.removeEventListener('controllerchange', onChange);
  }, []);
  if (!needRefresh) return null;
  return (
    <button
      type="button"
      role="status"
      className={cx(buttonClass(), 'fixed inset-x-4 bottom-48 z-50 mx-auto max-w-md shadow-lg')}
      onClick={() => void updateServiceWorker(true)}
    >
      New version available. Tap to reload.
    </button>
  );
}

const installIcon = (
  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12M7 10l5 5 5-5M5 20h14" />
  </svg>
);

/** Laptop header: shown only while the browser offers a direct install. */
export function InstallHeaderButton() {
  const { offered, installed, install, guide } = useInstall();
  if (!offered || installed) return null;
  return (
    <>
    {guide}
    <button
      type="button"
      className={cx(buttonClass('secondary', 'sm'), 'max-[1199px]:hidden')}
      title="Install IAC Assets as an app on this device"
      onClick={() => void install()}
    >
      {installIcon}
      Install app
    </button>
    </>
  );
}

const INSTALL_BAR_KEY = 'iac-install-bar-closed';

/** Phones: a slim bar above the page, until the app is installed or the bar is closed. */
export function InstallBar() {
  const { offered, installed, install, guide } = useInstall();
  const [closed, setClosed] = useState(() => {
    try {
      return localStorage.getItem(INSTALL_BAR_KEY) === '1';
    } catch {
      return false;
    }
  });
  const { pathname } = useLocation();
  if (pathname === '/install' || closed || installed || !offered) return null;
  return (
    <div className="mb-4 flex items-center gap-3 rounded-xl border border-gray-200 bg-white py-1.5 pr-1.5 pl-3 min-[1200px]:hidden print:hidden">
      {guide}
      <img src="/pwa-192.png" alt="" className="size-9 shrink-0 rounded-lg" />
      <p className="m-0 min-w-0 flex-1 text-xs text-gray-500">
        <span className="block text-sm font-medium text-navy-900">Install the app</span>
        Opens in one tap
      </p>
      <button type="button" className={buttonClass('primary', 'sm')} onClick={() => void install()}>
        Install
      </button>
      <button
        type="button"
        className="grid size-9 shrink-0 place-items-center rounded-lg text-gray-500 hover:bg-gray-100"
        aria-label="Close install message"
        onClick={() => {
          setClosed(true);
          try {
            localStorage.setItem(INSTALL_BAR_KEY, '1');
          } catch {
            // Private browsing: it stays closed until the page is reloaded.
          }
        }}
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  );
}

/** The Install page's button. */
function InstallButton({ onUnavailable }: { onUnavailable: () => void }) {
  const { installed, install, guide } = useInstall();
  if (installed)
    return (
      <p className={noticeClass('success')} role="status">
        IAC Assets is already installed on this device.
      </p>
    );
  return (
    <>
    {guide}
    <button
      type="button"
      className={cx(buttonClass(), 'max-[650px]:w-full')}
      onClick={async () => {
        if (!(await install())) onUnavailable();
      }}
    >
      {installIcon}
      Install app
    </button>
    </>
  );
}

function vapidBytes(value: string) {
  const padded = value.padEnd(value.length + ((4 - (value.length % 4)) % 4), '=');
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function subscriptionUsesVapidKey(subscription: PushSubscription, expected: Uint8Array) {
  const current = subscription.options.applicationServerKey;
  if (!current) return true;
  const bytes = new Uint8Array(current);
  return (
    bytes.length === expected.length && bytes.every((value, index) => value === expected[index])
  );
}

function withTimeout<T>(promise: Promise<T>, step: string, milliseconds = 20_000): Promise<T> {
  let timer = 0;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = window.setTimeout(
        () => reject(new Error(`${step} is taking too long. Check your connection and retry.`)),
        milliseconds,
      );
    }),
  ]).finally(() => window.clearTimeout(timer));
}

function saveSubscriptionWithTimeout(subscription: PushSubscription) {
  const controller = new AbortController();
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      controller.abort();
      reject(new Error('Saving this device timed out. Check your connection and try again.'));
    }, 20_000);
  });
  return Promise.race([
    api('/push/subscription', {
      method: 'PUT',
      body: subscription.toJSON(),
      signal: controller.signal,
    }),
    timeout,
  ]).finally(() => window.clearTimeout(timer));
}

function installPlatform() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
    return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  if (/Windows/.test(ua)) return 'windows';
  return 'desktop';
}

export function InstallAppPage() {
  const [platform] = useState(installPlatform);
  const [pushSupported, setPushSupported] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [subscribed, setSubscribed] = useState(false);
  const [subscriptionNeedsRefresh, setSubscriptionNeedsRefresh] = useState(false);
  const [working, setWorking] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [installHint, setInstallHint] = useState('');

  useEffect(() => {
    const supported =
      window.isSecureContext &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window &&
      !(platform === 'ios' && !isStandalone());
    setPushSupported(supported);
    if (!('Notification' in window)) setPermission('unsupported');
    else setPermission(Notification.permission);
    if (supported) {
      void Promise.all([
        navigator.serviceWorker.ready,
        api<{ enabled: boolean; publicKey: string | null }>('/push/public-key'),
      ])
        .then(async ([registration, config]) => {
          const subscription = await registration.pushManager.getSubscription();
          const needsRefresh =
            !!subscription &&
            !!config.publicKey &&
            !subscriptionUsesVapidKey(subscription, vapidBytes(config.publicKey));
          setSubscriptionNeedsRefresh(needsRefresh);
          setSubscribed(!!subscription && !needsRefresh);
        })
        .catch(() => undefined);
    }
  }, []);

  async function enableNotifications() {
    setWorking('Checking notification settings…');
    setError('');
    setMessage('');
    try {
      // Request permission immediately from the click handler, before any network await.
      // Browsers require Notification.requestPermission() to be triggered by user action.
      let result = Notification.permission;
      if (result === 'default') {
        setWorking('Waiting for your browser permission…');
        result = await withTimeout(
          Notification.requestPermission(),
          'Waiting for notification permission',
          90_000,
        );
      }
      setPermission(result);
      if (result !== 'granted')
        throw new Error(
          result === 'denied'
            ? 'Notifications are blocked in your browser settings. Allow them for this site, then try again.'
            : 'Notification permission was not granted.',
        );
      setWorking('Checking notification settings…');
      const config = await withTimeout(
        api<{ enabled: boolean; publicKey: string | null }>('/push/public-key'),
        'Checking the server',
      );
      if (!config.enabled || !config.publicKey)
        throw new Error('Push notifications are not configured on this server yet.');
      setWorking('Preparing this device…');
      const registration = await withTimeout(
        navigator.serviceWorker.ready,
        'Preparing the app service worker',
      );
      let subscription = await withTimeout(
        registration.pushManager.getSubscription(),
        'Checking this device subscription',
      );
      const applicationServerKey = vapidBytes(config.publicKey);
      if (subscription && !subscriptionUsesVapidKey(subscription, applicationServerKey)) {
        setWorking('Refreshing this device’s notification key…');
        await withTimeout(
          api('/push/subscription', {
            method: 'DELETE',
            body: { endpoint: subscription.endpoint },
          }),
          'Removing the old device subscription',
        );
        await withTimeout(subscription.unsubscribe(), 'Refreshing the browser subscription');
        subscription = null;
      }
      if (!subscription) {
        setWorking('Connecting this device…');
        subscription = await withTimeout(
          registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }),
          'Connecting to the browser notification service',
          30_000,
        );
      }
      setWorking('Saving this device…');
      await saveSubscriptionWithTimeout(subscription);
      setSubscribed(true);
      setSubscriptionNeedsRefresh(false);
      setMessage('Notifications are enabled on this device.');
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not enable notifications. Please retry.',
      );
    } finally {
      setWorking('');
    }
  }

  async function disableNotifications() {
    setWorking('Turning notifications off…');
    setError('');
    setMessage('');
    try {
      const registration = await withTimeout(
        navigator.serviceWorker.ready,
        'Preparing the app service worker',
      );
      const subscription = await withTimeout(
        registration.pushManager.getSubscription(),
        'Checking this device subscription',
      );
      if (subscription) {
        await withTimeout(
          api('/push/subscription', {
            method: 'DELETE',
            body: { endpoint: subscription.endpoint },
          }),
          'Removing the server subscription',
        );
        await subscription.unsubscribe();
      }
      setSubscribed(false);
      setMessage('Notifications are turned off on this device.');
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not turn off notifications. Please retry.',
      );
    } finally {
      setWorking('');
    }
  }

  const installFallback: Record<string, string> = {
    ios: 'iOS requires Safari’s Share → Add to Home Screen action; Apple does not allow a website button to install a PWA directly.',
    mac: 'This browser did not offer a direct install prompt. In Safari, choose File → Add to Dock; in Chrome or Edge, use the browser menu’s Install option.',
    android:
      'This browser did not offer a direct install prompt. Open the browser menu and choose Install app or Add to Home screen.',
    windows:
      'This browser did not offer a direct install prompt. In Chrome or Edge, use the install icon or Install app option in the browser menu.',
    desktop:
      'This browser did not offer a direct install prompt. Check its menu for Install app or Add to Dock.',
  };

  return (
    <>
      <PageTitle
        title="Install IAC Assets"
        description="Install the portal as an app on this device."
      />
      <div className="install-guide-grid">
        <Panel title="App installation" className="install-guide-card">
          <InstallButton
            onUnavailable={() => setInstallHint(installFallback[platform])}
          />
          {installHint ? (
            <p className="mt-3 mb-0 text-sm text-gray-700" role="status">
              {installHint}
            </p>
          ) : null}
          <p className="mt-3 mb-0 text-sm text-gray-500">
            {platform === 'ios'
              ? 'Shows you the three taps that put the app on your home screen.'
              : 'Your browser asks you to confirm, then the app opens from your home screen or desktop.'}
          </p>
        </Panel>
        <Panel title="Notifications on this device" className="install-guide-card">
          <p className="muted">
            Receive important asset and support announcements from your IT team. Your browser must
            allow notifications.
          </p>
          {!pushSupported ? (
            <p className={noticeClass('warning')}>
              Push notifications need a supported browser and a secure HTTPS connection. On iPhone
              or iPad, add this site to the Home Screen and open the installed app first.
            </p>
          ) : null}
          {pushSupported && permission === 'denied' ? (
            <p className={noticeClass('warning')}>
              Notifications are blocked in browser settings. Allow them for this site, then return
              here.
            </p>
          ) : null}
          {error ? (
            <p className={noticeClass('danger')} role="alert">
              {error}
            </p>
          ) : null}
          {message ? (
            <p className={noticeClass('success')} role="status">
              {message}
            </p>
          ) : null}
          {pushSupported ? (
            <button
              type="button"
              className={cx(buttonClass(), 'max-[650px]:w-full')}
              disabled={!!working || permission === 'denied'}
              onClick={() => void (subscribed ? disableNotifications() : enableNotifications())}
            >
              {working ||
                (subscribed
                  ? 'Turn off notifications'
                  : subscriptionNeedsRefresh
                    ? 'Refresh notifications'
                    : 'Enable notifications')}
            </button>
          ) : null}
          {working ? (
            <p className="muted" role="status" aria-live="polite">
              {working}
            </p>
          ) : null}
          {pushSupported && permission === 'default' ? (
            <p className="mt-3 mb-0 text-sm text-gray-500">Your browser will ask for permission when you tap Enable.</p>
          ) : null}
        </Panel>
      </div>
      <p className="muted">
        Install this portal on each device where you want to receive announcements.
      </p>
    </>
  );
}

export function OfflineScreen() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  if (online) return null;
  return (
    <div
      role="alert"
      className="fixed inset-x-4 bottom-64 z-50 mx-auto max-w-md rounded-lg border border-sheet-edge bg-white p-6 text-center text-ink"
    >
      You&apos;re offline. Connect to the internet to scan or raise a ticket.
    </div>
  );
}
