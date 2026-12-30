import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { ErrorNotice, buttonClass, cx } from './ui';

export interface EmailPreviewData {
  subject: string;
  text: string;
  html: string;
}

/**
 * Puts the email's HTML into a shadow root, so the portal's styles and the email's never mix.
 *
 * The portal's Content-Security-Policy (style-src 'self') blocks style="" attributes in markup,
 * so each element's inline style is set through the CSSOM (element.style) instead, which the
 * policy allows. The email's <style> block (dark mode, phone widths) is left out: the preview
 * shows the light, full-width version. Scripts never run: the HTML is parsed inert and only
 * elements are copied, and the server escapes every value in it.
 */
export function mountEmailHtml(host: HTMLElement, html: string) {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  root.replaceChildren();
  // Rename style="" before parsing, so the policy is not even asked about them (the server escapes
  // every quote inside values, so the pattern only meets real attributes), and drop <style>.
  const inert = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/\sstyle="/g, ' data-style="');
  const doc = new DOMParser().parseFromString(inert, 'text/html');
  doc.querySelectorAll('script,style,link,meta,iframe,object,embed,form').forEach((el) => el.remove());
  doc.body.querySelectorAll('*').forEach((el) => {
    // Strip event handlers, defence in depth (the server never writes any).
    for (const attr of [...el.attributes]) if (attr.name.toLowerCase().startsWith('on')) el.removeAttribute(attr.name);
    // Links open outside the portal tab.
    if (el.tagName === 'A') {
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    }
  });
  const page = document.createElement('div');
  page.style.cssText = doc.body.getAttribute('data-style') ?? '';
  page.style.overflowX = 'auto';
  page.append(...[...doc.body.childNodes].map((n) => document.importNode(n, true)));
  page.querySelectorAll<HTMLElement>('[data-style]').forEach((el) => {
    el.style.cssText = el.getAttribute('data-style') ?? '';
    el.removeAttribute('data-style');
  });
  root.append(page);
}

function HtmlFrame({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) mountEmailHtml(ref.current, html);
  }, [html]);
  return <div ref={ref} data-testid="email-preview-html" className="overflow-hidden rounded-lg border border-gray-200" />;
}

/**
 * What the email looks like when it is sent: the branded HTML (or the plain text), filled in with
 * example details. Follows the subject and text being edited, before they are saved.
 */
export function EmailPreview({ emailKey, subject, body }: { emailKey: string; subject?: string; body?: string }) {
  const [draft, setDraft] = useState({ subject, body });
  const [view, setView] = useState<'html' | 'text'>('html');
  useEffect(() => {
    const timer = setTimeout(() => setDraft({ subject, body }), 400);
    return () => clearTimeout(timer);
  }, [subject, body]);
  const query = useQuery({
    queryKey: ['admin-email-preview', emailKey, draft.subject ?? null, draft.body ?? null],
    queryFn: ({ signal }) =>
      api<EmailPreviewData>(`/admin/emails/${emailKey}/preview`, {
        method: 'POST',
        body: { subject: draft.subject ?? null, body: draft.body ?? null },
        signal,
      }),
    placeholderData: keepPreviousData,
  });
  return (
    <section aria-label="Email preview" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium tracking-wide text-gray-500 uppercase">Preview with example details</p>
        <div className="inline-flex gap-1" role="group" aria-label="Preview format">
          <button type="button" aria-pressed={view === 'html'} className={cx(buttonClass(view === 'html' ? 'secondary' : 'ghost', 'sm'))} onClick={() => setView('html')}>
            Email
          </button>
          <button type="button" aria-pressed={view === 'text'} className={cx(buttonClass(view === 'text' ? 'secondary' : 'ghost', 'sm'))} onClick={() => setView('text')}>
            Plain text
          </button>
        </div>
      </div>
      <ErrorNotice error={query.error} />
      {query.data ? (
        <>
          <p className="text-sm text-gray-700">
            <span className="text-gray-500">Subject: </span>
            <span className="font-medium text-gray-900">{query.data.subject}</span>
          </p>
          {view === 'html' ? (
            <>
              <p className="m-0 text-xs text-gray-500 min-[651px]:hidden">Slide the email sideways to see all of it.</p>
              <HtmlFrame html={query.data.html} />
            </>
          ) : (
            <pre className="rounded-lg border border-gray-200 bg-white p-4 font-sans text-sm leading-6 whitespace-pre-wrap text-gray-700">{query.data.text}</pre>
          )}
        </>
      ) : !query.error ? (
        <p className="text-sm text-gray-500">Loading preview…</p>
      ) : null}
    </section>
  );
}
