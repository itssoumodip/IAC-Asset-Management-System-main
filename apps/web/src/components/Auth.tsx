import { useEffect, useRef, useState } from 'react';
import type { FormEvent, PropsWithChildren } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, captureFragmentToken, resetCsrf } from '../api';
import { useSession } from '../session';
import { takeReturnTo } from '../return-to';
import {
  Checkbox, ErrorNotice, Field, Loading } from './ui';
import QRCode from 'qrcode';

/** Saves recovery codes as a local text file; nothing is sent to the server. */
function downloadCodes(codes: string[]) {
  const text = [
    'IAC Asset Management – recovery codes',
    `Saved ${new Date().toLocaleString()}`,
    'Each code works once. Keep this file somewhere safe.',
    '',
    ...codes,
    '',
  ].join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  link.download = 'iac-recovery-codes.txt';
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking straight after click() can cancel the download in Firefox and Safari.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Draws the authenticator setup link as a QR code locally; the secret never leaves the page. */
function AuthenticatorQr({ uri }: { uri: string }) {
  const [image, setImage] = useState('');
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', margin: 1, width: 220 }).then(
      (url) => live && setImage(url),
      () => live && setImage(''),
    );
    return () => {
      live = false;
    };
  }, [uri]);
  return image ? (
    <img
      className="mfa-qr"
      src={image}
      width={220}
      height={220}
      alt="QR code to add this account to your authenticator app"
    />
  ) : null;
}
// Capture at module load, before any render or analytics. Link tokens never enter browser storage.
let initialLinkToken = captureFragmentToken();
type AuthMode = 'login' | 'register' | 'forgot' | 'reset' | 'verify' | 'invite';
interface LoginResult {
  mfaRequired?: boolean;
  mfaEnrollmentRequired?: boolean;
  enrollmentRequired?: boolean;
  challengeToken?: string;
}
export function AccessLayout({ children }: PropsWithChildren) {
  return (
    // Phones: pinned to the visible screen, so the page itself never scrolls under the browser's
    // address bar. A form taller than the screen scrolls inside its card.
    <div className="access-layout max-[650px]:fixed max-[650px]:inset-0 max-[650px]:min-h-0 max-[650px]:overflow-hidden">
      <main className="access-content max-[650px]:min-h-0" id="main">
        {/* Phones: tighter padding and spacing, and no closing line, so the card stays short. */}
        <div className="access-sheet overscroll-contain sm:-ml-4 max-sm:px-5 max-sm:pt-6 max-sm:pb-4">
          <Link to="/login" className="access-brand max-sm:mb-4 max-sm:gap-0.5">
            <img
              className="access-logo max-sm:mb-1 max-sm:h-[44px] max-sm:w-[44px]"
              src="/image.png"
              alt=""
              width={64}
              height={64}
            />
            <span className="access-brand-org max-sm:text-xs">India Autism Center</span>
            <strong className="access-brand-name max-sm:text-[13px]">Asset workspace</strong>
          </Link>
          {children}
          <p className="access-footer max-sm:hidden">
            IAC Asset Management · Staff access only
          </p>
        </div>
      </main>
      <div className="access-tagline">
        <p className="access-tagline-title">
          A workspace built
          <br />
          for the work that matters.
        </p>
        <p className="access-tagline-place">
          Manage IAC assets with clarity, accountability and care.
        </p>
      </div>
    </div>
  );
}
export function AuthScreen({ mode }: { mode: AuthMode }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { refresh } = useSession();
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [challenge, setChallenge] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [revealPassword, setRevealPassword] = useState(false);
  const [token, setToken] = useState(initialLinkToken);
  const [fields, setFields] = useState({ email: '', displayName: '', password: '', code: '' });
  const titles: Record<AuthMode, string> = {
    login: 'Welcome back',
    register: 'Create your account',
    forgot: 'Reset your password',
    reset: 'Choose a new password',
    verify: 'Verify your email',
    invite: 'Accept your invitation',
  };
  async function signedIn() {
    resetCsrf();
    await client.cancelQueries();
    client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' });
    await refresh();
    navigate(takeReturnTo(), { replace: true });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setPending(true);
    setMessage('');
    try {
      if (challenge) {
        await api(recovery ? '/auth/mfa/recover' : '/auth/mfa/verify', {
          method: 'POST',
          body: recovery
            ? { challengeToken: challenge, code: fields.code }
            : { challengeToken: challenge, code: fields.code },
        });
        await signedIn();
      } else if (mode === 'login') {
        const result = await api<LoginResult>('/auth/login', {
          method: 'POST',
          body: { email: fields.email.trim(), password: fields.password },
        });
        setFields((value) => ({ ...value, password: '' }));
        resetCsrf();
        if (result.mfaRequired && result.challengeToken) {
          setChallenge(result.challengeToken);
        } else if (result.mfaEnrollmentRequired || result.enrollmentRequired) {
          await refresh();
          navigate('/security', { replace: true });
        } else await signedIn();
      } else if (mode === 'register') {
        const result = await api<{ message: string }>('/auth/register', {
          method: 'POST',
          body: {
            email: fields.email.trim(),
            displayName: fields.displayName.trim(),
            password: fields.password,
          },
        });
        setMessage(result.message);
        setFields((value) => ({ ...value, password: '' }));
      } else if (mode === 'forgot') {
        const result = await api<{ message: string }>('/auth/forgot-password', {
          method: 'POST',
          body: { email: fields.email.trim() },
        });
        setMessage(result.message);
      } else {
        if (!token)
          throw new Error(
            'This link is not complete. Open the link from your email again, or ask for a new one.',
          );
        const path =
          mode === 'verify'
            ? '/auth/verify-email'
            : mode === 'reset'
              ? '/auth/reset-password'
              : '/auth/invite/accept';
        const result = await api<{ message: string }>(path, {
          method: 'POST',
          body:
            mode === 'verify'
              ? { token }
              : {
                  token,
                  password: fields.password,
                  ...(mode === 'invite' ? { displayName: fields.displayName.trim() } : {}),
                },
        });
        setToken('');
        initialLinkToken = '';
        setFields((value) => ({ ...value, password: '' }));
        setMessage(result.message || 'Your request is complete. You can now sign in.');
      }
    } catch (error) {
      setError(error);
    } finally {
      setPending(false);
    }
  }
  const needEmail = !challenge && ['login', 'register', 'forgot'].includes(mode);
  const needPassword = !challenge && ['login', 'register', 'reset', 'invite'].includes(mode);
  const isTokenMode = ['reset', 'invite', 'verify'].includes(mode);
  const nameShown = !challenge && (mode === 'register' || mode === 'invite');
  return (
    <AccessLayout>
      <div className="auth-card" key={mode}>
        <h1 className="max-sm:mb-1 max-sm:text-[22px]">
          {challenge ? 'One more security step' : titles[mode]}
        </h1>
        <p className="muted max-sm:mb-4">
          {challenge
            ? recovery
              ? 'Enter one unused recovery code.'
              : 'Enter the code from your authenticator app.'
            : mode === 'login'
              ? 'Sign in with your approved work email.'
              : mode === 'register'
                ? 'Use the email address approved by your administrator.'
                : mode === 'verify'
                  ? 'Confirm this request to verify ownership of your email.'
                  : mode === 'invite'
                    ? 'Set a password to accept your invitation and verify your work email.'
                    : 'We will help you regain secure access.'}
        </p>
        <ErrorNotice error={error} />
        {message ? (
          <div className="notice success" role="status">
            {message}
            {isTokenMode ? (
              <p>
                <Link to="/login">Continue to sign in</Link>
              </p>
            ) : null}
          </div>
        ) : null}
        {!message || !isTokenMode ? (
          <form onSubmit={submit} className="form-stack max-sm:gap-3">
            {(mode === 'register' || mode === 'invite') && !challenge ? (
              <Field label="Full name" htmlFor="displayName">
                <input
                  id="displayName"
                  autoComplete="name"
                  value={fields.displayName}
                  onChange={(event) => setFields({ ...fields, displayName: event.target.value })}
                  required
                  maxLength={120}
                  autoFocus={nameShown}
                />
              </Field>
            ) : null}
            {needEmail ? (
              <Field label="Work email" htmlFor="email">
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={fields.email}
                  onChange={(event) => setFields({ ...fields, email: event.target.value })}
                  maxLength={254}
                  required
                  autoFocus={!nameShown}
                />
              </Field>
            ) : null}
            {needPassword ? (
              <Field
                label={mode === 'login' ? 'Password' : 'New password'}
                htmlFor="password"
                hint={
                  mode === 'login'
                    ? undefined
                    : 'Use 12–128 characters. A unique passphrase is recommended.'
                }
              >
                <span className="input-affix">
                  <input
                    id="password"
                    type={revealPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={fields.password}
                    onChange={(event) => setFields({ ...fields, password: event.target.value })}
                    minLength={mode === 'login' ? 1 : 12}
                    maxLength={128}
                    required
                    autoFocus={!nameShown && !needEmail}
                  />
                  <button
                    type="button"
                    // Sits inside the field with no background of its own, so it never shows as a
                    // grey block over a browser-filled (blue) field or after a tap on a phone.
                    className="absolute inset-y-0 right-0 rounded-r-lg border-0 bg-transparent px-3 text-xs font-semibold text-navy-700 hover:bg-transparent hover:text-navy-500 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-navy-500"
                    onClick={() => setRevealPassword((value) => !value)}
                    aria-pressed={revealPassword}
                    aria-label={revealPassword ? 'Hide password' : 'Show password'}
                  >
                    {revealPassword ? 'Hide' : 'Show'}
                  </button>
                </span>
              </Field>
            ) : null}
            {challenge ? (
              <Field label={recovery ? 'Recovery code' : 'Authenticator code'} htmlFor="code">
                <input
                  id="code"
                  autoComplete="one-time-code"
                  inputMode={recovery ? 'text' : 'numeric'}
                  value={fields.code}
                  placeholder={recovery ? undefined : '6-digit code'}
                  maxLength={recovery ? undefined : 6}
                  onChange={(event) => setFields({ ...fields, code: event.target.value })}
                  pattern={recovery ? undefined : '[0-9]{6}'}
                  required
                  autoFocus
                />
              </Field>
            ) : null}
            <button
              type="submit"
              className="button full"
              disabled={pending || (isTokenMode && !token)}
            >
              {pending
                ? 'Please wait...'
                : challenge
                  ? 'Verify and sign in'
                  : mode === 'login'
                    ? 'Sign in to workspace'
                    : mode === 'register'
                      ? 'Create account'
                      : mode === 'forgot'
                        ? 'Send reset instructions'
                        : mode === 'verify'
                          ? 'Verify my email'
                          : 'Save password'}
            </button>
            {isTokenMode && !token ? (
              <p className="muted">
                This page works only from the link in your email. Open that email again and tap the
                link.
              </p>
            ) : null}
          </form>
        ) : null}
        {/* Phones: both links on one line instead of stacked. */}
        <div className="auth-links max-[650px]:mt-1 max-[650px]:flex-nowrap max-[650px]:items-center max-[650px]:justify-between max-[650px]:text-xs max-[650px]:[&>a]:inline-flex max-[650px]:[&>a]:min-h-[44px] max-[650px]:[&>a]:items-center">
          {challenge ? (
            <>
              <button
                type="button"
                className="min-[651px]:!min-h-0 border-0 bg-transparent p-0 text-[length:inherit] font-[inherit] text-navy-700 hover:bg-transparent hover:text-navy-500"
                onClick={() => {
                  setRecovery(!recovery);
                  setFields({ ...fields, code: '' });
                  setError(undefined);
                }}
              >
                {recovery ? 'Use authenticator app' : 'Use a recovery code'}
              </button>
              <button
                type="button"
                className="min-[651px]:!min-h-0 border-0 bg-transparent p-0 text-[length:inherit] font-[inherit] text-navy-700 hover:bg-transparent hover:text-navy-500"
                onClick={() => {
                  setChallenge('');
                  setRecovery(false);
                  setFields({ ...fields, code: '' });
                  setError(undefined);
                }}
              >
                Back to sign in
              </button>
            </>
          ) : mode === 'login' ? (
            <>
              <Link to="/register">
                Register<span className="max-sm:hidden"> with approved email</span>
              </Link>
              <Link to="/forgot-password" className="shrink-0">
                Forgot password?
              </Link>
            </>
          ) : (
            <Link to="/login">Back to sign in</Link>
          )}
        </div>
        {mode === 'login' && !challenge ? (
          <div className="auth-note max-[650px]:mt-1 max-[650px]:pt-3 max-[650px]:text-xs">
            Admin and IT accounts use two-step verification.
          </div>
        ) : null}
      </div>
    </AccessLayout>
  );
}
function ReturnNavigate() {
  const navigate = useNavigate();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    navigate(takeReturnTo(), { replace: true });
  }, [navigate]);
  return null;
}
function ContinueLink({ disabled = false }: { disabled?: boolean }) {
  const navigate = useNavigate();
  return (
    <a
      href="/dashboard"
      className={`button full ${disabled ? 'disabled' : ''}`}
      aria-disabled={disabled}
      onClick={(event) => {
        event.preventDefault();
        if (!disabled) navigate(takeReturnTo());
      }}
    >
      Continue to workspace
    </a>
  );
}
export function AccessScreen() {
  const { user, loading, error, refresh } = useSession();
  const [accepted, setAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<unknown>();
  if (loading) return <Loading fullScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.enrollmentOnly || user.mfaRequired || user.mfaEnrollmentRequired)
    return <Navigate to="/security" replace />;
  if (
    user.emailVerifiedAt &&
    user.portalAcceptedAt &&
    user.portalNoticeVersion === (user.currentNoticeVersion ?? '1')
  )
    return <ReturnNavigate />;
  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await api('/me/portal-acceptance', {
        method: 'POST',
        body: { noticeVersion: user?.currentNoticeVersion ?? '1' },
      });
      await refresh();
    } catch (error) {
      setActionError(error);
    } finally {
      setPending(false);
    }
  }
  return (
    <AccessLayout>
      <div className="auth-card">
        <h1>{user.emailVerifiedAt ? 'Your portal access' : 'Check your email'}</h1>
        <ErrorNotice error={error ?? actionError} />
        {!user.emailVerifiedAt ? (
          <>
            <p>Open the verification link sent to your approved email, then return here.</p>
            <button
              type="button"
              className="button"
              onClick={() => {
                void refresh();
              }}
            >
              I have verified my email
            </button>
          </>
        ) : (
          <form onSubmit={submit}>
            <div className="notice">
              <strong>Portal access notice · Version {user.currentNoticeVersion ?? '1'}</strong>
              <p>
                This portal records asset assignments, your confirmations, support requests, and
                timestamped activity. Authorized Admin and IT staff use these records to manage
                equipment and provide support.
              </p>
              <p>
                Keep your password private and include only information needed to resolve your
                request. Confirm each assigned asset separately after reviewing its details.
              </p>
            </div>
            <Checkbox
              label={`I have read and accept portal access notice version ${user.currentNoticeVersion ?? '1'}.`}
              checked={accepted}
              onChange={setAccepted}
              required
            />
            <button className="button full" type="submit" disabled={!accepted || pending}>
              {pending ? 'Saving...' : 'Accept and continue'}
            </button>
          </form>
        )}
        <Link to="/login">Back to sign in</Link>
      </div>
    </AccessLayout>
  );
}
export function SecurityScreen() {
  const { user, loading, refresh } = useSession();
  const [uri, setUri] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  if (loading) return <Loading fullScreen />;
  if (!user) return <Navigate to="/login" replace />;
  async function enroll() {
    setPending(true);
    setError(undefined);
    try {
      const result = await api<{ otpauthUri: string }>('/auth/mfa/enroll', {
        method: 'POST',
        body: {},
      });
      setUri(result.otpauthUri);
    } catch (error) {
      setError(error);
    } finally {
      setPending(false);
    }
  }
  async function confirm(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    try {
      const result = await api<{ recoveryCodes: string[] }>('/auth/mfa/confirm', {
        method: 'POST',
        body: { code },
      });
      setCodes(result.recoveryCodes);
      setUri('');
      setCode('');
      await refresh();
    } catch (error) {
      setError(error);
    } finally {
      setPending(false);
    }
  }
  let secret = '';
  try {
    secret = uri ? (new URL(uri).searchParams.get('secret') ?? '') : '';
  } catch {
    /* Display a server-provided setup value only when it is a valid URI. */
  }
  return (
    <AccessLayout>
      <div className="auth-card">
        <h1>Two-step verification</h1>
        <p className="muted">Staff, Finance and Executive access requires an authenticator app.</p>
        <ErrorNotice error={error} />
        {codes.length ? (
          <>
            <div className="recovery-panel">
              <p>
                Download your backup codes. Use one to sign in if you lose your phone; they won’t be
                shown again.
              </p>
              <button
                type="button"
                className={`button full ${saved ? 'secondary' : ''}`}
                onClick={() => {
                  downloadCodes(codes);
                  setSaved(true);
                }}
              >
                {saved ? 'Downloaded ✓  Download again' : 'Download recovery codes'}
              </button>
            </div>
            <ContinueLink disabled={!saved} />
          </>
        ) : user.mfaEnrolled && !user.mfaEnrollmentRequired ? (
          <div className="notice success">
            <strong>Authenticator enabled</strong>
            <p>Your account uses two-step verification.</p>
            <ContinueLink />
          </div>
        ) : uri ? (
          <form onSubmit={confirm} className="mfa-setup">
            <p>Scan with your authenticator app, then enter the 6-digit code.</p>
            <AuthenticatorQr uri={uri} />
            <details className="mfa-manual">
              <summary>Can’t scan?</summary>
              <div className="mfa-key-row">
                <code id="mfa-secret" aria-label="Setup key">
                  {secret.match(/.{1,4}/g)?.join(' ')}
                </code>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void navigator.clipboard?.writeText(secret)}
                >
                  Copy
                </button>
              </div>
            </details>
            <Field label="6-digit code" htmlFor="mfa-code">
              <input
                id="mfa-code"
                className="mfa-code-input"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                pattern="[0-9]{6}"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
                maxLength={6}
                required
              />
            </Field>
            <button className="button full" disabled={pending || code.length !== 6}>
              {pending ? 'Verifying...' : 'Confirm authenticator'}
            </button>
          </form>
        ) : (
          <button type="button" className="button full" onClick={enroll} disabled={pending}>
            {pending ? 'Preparing...' : 'Set up authenticator'}
          </button>
        )}
        <p>
          <Link to="/profile">Back to account</Link>
        </p>
      </div>
    </AccessLayout>
  );
}
