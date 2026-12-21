import { describe, expect, it } from 'vitest';
import type { User } from '../types';
import {
  INVOICE_MAX_BYTES,
  invoiceFileProblem,
  invoiceFileUrl,
  invoiceStateLabel,
  mayUploadInvoice,
  mayViewInvoices,
  readFileDataUrl,
  sniffFileType,
} from './invoice-access';

function makeUser(capabilities: User['capabilities']): User {
  return {
    id: 'u1',
    email: 'a@b.c',
    displayName: 'A',
    roles: ['EMPLOYEE'],
    teams: [],
    capabilities,
    state: 'ACTIVE',
    emailVerifiedAt: null,
    portalAcceptedAt: null,
    version: 1,
  };
}

describe('invoice upload permission (Edit asset form)', () => {
  it('lets the owning team editors attach an invoice', () => {
    const user = makeUser({ global: [], teams: { 'team-1': ['asset.edit'] } });
    expect(mayUploadInvoice(user, 'team-1')).toBe(true);
  });

  it('does not let editors of another team attach one (their edits are change requests)', () => {
    const user = makeUser({ global: [], teams: { 'team-2': ['asset.edit'] } });
    expect(mayUploadInvoice(user, 'team-1')).toBe(false);
  });

  it('lets Finance attach an invoice to any asset', () => {
    const user = makeUser({ global: ['asset.finance_edit'], teams: {} });
    expect(mayUploadInvoice(user, 'team-1')).toBe(true);
    expect(mayUploadInvoice(user, null)).toBe(true);
  });

  it('does not let viewers attach one', () => {
    const user = makeUser({ global: ['asset.view_private', 'asset.view_all'], teams: {} });
    expect(mayUploadInvoice(user, 'team-1')).toBe(false);
    expect(mayUploadInvoice(undefined, 'team-1')).toBe(false);
  });
});

describe('invoice view permission (asset page)', () => {
  it('shows invoices to private-data viewers, uploaders and Finance', () => {
    expect(mayViewInvoices(makeUser({ global: ['asset.view_private'], teams: {} }), 'team-1')).toBe(true);
    expect(mayViewInvoices(makeUser({ global: [], teams: { 'team-1': ['asset.edit'] } }), 'team-1')).toBe(true);
    expect(mayViewInvoices(makeUser({ global: ['asset.finance_edit'], teams: {} }), 'team-1')).toBe(true);
  });

  it('hides invoices from everyone else', () => {
    expect(mayViewInvoices(makeUser({ global: ['asset.view_all'], teams: {} }), 'team-1')).toBe(false);
    expect(mayViewInvoices(makeUser({ global: [], teams: { 'team-2': ['asset.edit'] } }), 'team-1')).toBe(false);
    expect(mayViewInvoices(undefined, 'team-1')).toBe(false);
  });
});

describe('invoice file rules', () => {
  it('accepts PDF, JPEG and PNG up to 10 MB', () => {
    expect(invoiceFileProblem({ size: 1000, type: 'application/pdf' })).toBeNull();
    expect(invoiceFileProblem({ size: 1000, type: 'image/jpeg' })).toBeNull();
    expect(invoiceFileProblem({ size: INVOICE_MAX_BYTES, type: 'image/png' })).toBeNull();
  });

  it('refuses larger files and other types', () => {
    expect(invoiceFileProblem({ size: INVOICE_MAX_BYTES + 1, type: 'application/pdf' })).toMatch(/10 MB/);
    expect(invoiceFileProblem({ size: 1000, type: 'application/msword' })).toMatch(/PDF, JPEG or PNG/);
  });

  it('leaves files without a reported type to the server check', () => {
    expect(invoiceFileProblem({ size: 1000, type: '' })).toBeNull();
  });

  it('accepts a PDF the device reports as octet-stream, going by its name', () => {
    expect(invoiceFileProblem({ size: 1000, type: 'application/octet-stream', name: 'Bill.PDF' })).toBeNull();
    expect(invoiceFileProblem({ size: 1000, type: 'application/octet-stream', name: 'notes.docx' })).toMatch(
      /PDF, JPEG or PNG/,
    );
    expect(invoiceFileProblem({ size: 0, type: 'application/pdf', name: 'a.pdf' })).toMatch(/empty/);
  });
});

describe('reading a file as its real type', () => {
  it('spots PDFs (even after a few junk bytes), JPEGs and PNGs', () => {
    expect(sniffFileType('%PDF-1.7\n')).toBe('application/pdf');
    expect(sniffFileType('\r\n\xef\xbb\xbf%PDF-1.4')).toBe('application/pdf');
    expect(sniffFileType('\xff\xd8\xff\xe0')).toBe('image/jpeg');
    expect(sniffFileType('\x89PNG\r\n\x1a\n')).toBe('image/png');
    expect(sniffFileType('PK\x03\x04')).toBeNull();
  });

  it('labels a PDF sent as octet-stream as application/pdf', async () => {
    const file = new Blob(['%PDF-1.4 test'], { type: 'application/octet-stream' });
    const url = await readFileDataUrl(file);
    expect(url.startsWith('data:application/pdf;base64,')).toBe(true);
    expect(atob(url.split(',')[1]!)).toBe('%PDF-1.4 test');
  });
});

describe('invoice links', () => {
  it('opens the stored file through the invoice file route', () => {
    expect(invoiceFileUrl('abc')).toBe('/api/v1/invoices/abc/file');
  });

  it('names the reading state', () => {
    expect(invoiceStateLabel('PENDING')).toBe('Reading invoice…');
    expect(invoiceStateLabel('DONE')).toBe('Fields read');
    expect(invoiceStateLabel('FAILED')).toBe('Needs manual entry');
  });
});
