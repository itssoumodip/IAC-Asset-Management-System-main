import { can } from '../session';
import type { InvoiceMeta, User } from '../types';

export const INVOICE_MAX_BYTES = 10 * 1024 * 1024;
// Extensions too: some phone pickers and PCs give PDFs no type, and would grey them out.
export const INVOICE_ACCEPT = 'application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png';
const INVOICE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const INVOICE_NAME = /\.(pdf|jpe?g|png)$/i;

/**
 * Who may attach or replace an asset's invoice: the owning team's editors, or Finance.
 * Same rule as the API (FinanceService.canUpload); there is no change-request path for files.
 */
export function mayUploadInvoice(user: User | undefined, teamId?: string | null) {
  return can(user, 'asset.edit', teamId ?? undefined) || can(user, 'asset.finance_edit');
}

/** Who may list and open an asset's invoices (GET /assets/:id/invoices, /invoices/:id/file). */
export function mayViewInvoices(user: User | undefined, teamId?: string | null) {
  return can(user, 'asset.view_private') || mayUploadInvoice(user, teamId);
}

export const invoiceFileUrl = (invoiceId: string) => `/api/v1/invoices/${invoiceId}/file`;

export function invoiceStateLabel(state: InvoiceMeta['extractionState']) {
  return state === 'PENDING' ? 'Reading invoice…' : state === 'DONE' ? 'Fields read' : 'Needs manual entry';
}

/** Returns a message when the file cannot be sent, otherwise null. */
export function invoiceFileProblem(file: Pick<File, 'size' | 'type'> & { name?: string }) {
  if (!file.size) return 'This file is empty. Choose the invoice again.';
  if (file.size > INVOICE_MAX_BYTES) return 'Choose a file up to 10 MB.';
  // A known type, or a .pdf/.jpg/.png name (PDFs often arrive as octet-stream or with no type).
  if (INVOICE_TYPES.includes(file.type) || INVOICE_NAME.test(file.name ?? '') || !file.type) return null;
  return 'Choose a PDF, JPEG or PNG file.';
}

/** The real type of a file from its first bytes (as a binary string), or null. */
export function sniffFileType(head: string): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (head.slice(0, 1024).includes('%PDF-')) return 'application/pdf';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  return null;
}

/**
 * Reads a file as a data URL labelled with its real type, so a PDF the device calls
 * application/octet-stream (or nothing) still goes up as application/pdf.
 */
export async function readFileDataUrl(file: Blob): Promise<string> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error('The file could not be read. Choose it again.');
  }
  // Binary string in chunks (a 10 MB file in one call would overflow the argument list).
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const type = sniffFileType(binary.slice(0, 1024)) ?? (file.type || 'application/octet-stream');
  return `data:${type};base64,${btoa(binary)}`;
}
