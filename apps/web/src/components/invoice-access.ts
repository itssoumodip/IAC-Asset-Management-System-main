import { can } from '../session';
import type { InvoiceMeta, User } from '../types';

export const INVOICE_MAX_BYTES = 10 * 1024 * 1024;
export const INVOICE_ACCEPT = 'application/pdf,image/jpeg,image/png';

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
export function invoiceFileProblem(file: Pick<File, 'size' | 'type'>) {
  if (file.size > INVOICE_MAX_BYTES) return 'Choose a file up to 10 MB.';
  if (file.type && !INVOICE_ACCEPT.split(',').includes(file.type))
    return 'Choose a PDF, JPEG or PNG file.';
  return null;
}
