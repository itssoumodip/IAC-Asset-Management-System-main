import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EmailPreview } from './EmailPreview';

function render(data?: { subject: string; text: string; html: string }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (data) client.setQueryData(['admin-email-preview', 'request_approval_needed', 'Subject draft', 'Body draft'], data);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <EmailPreview emailKey="request_approval_needed" subject="Subject draft" body="Body draft" />
    </QueryClientProvider>,
  );
}

describe('EmailPreview', () => {
  it('shows the filled-in subject and the HTML email, with a switch to the plain text', () => {
    const html = render({
      subject: 'Request #4 from Swastik Majumder needs your approval',
      text: 'Hello,',
      html: '<p>Hello</p>',
    });
    expect(html).toContain('Preview with example details');
    expect(html).toContain('Request #4 from Swastik Majumder needs your approval');
    expect(html).toContain('data-testid="email-preview-html"');
    expect(html).toContain('Plain text');
    // The HTML is mounted into a shadow root in the browser, never put into the page as markup.
    expect(html).not.toContain('<p>Hello</p>');
  });

  it('says it is loading before the preview arrives', () => {
    expect(render()).toContain('Loading preview…');
  });
});
