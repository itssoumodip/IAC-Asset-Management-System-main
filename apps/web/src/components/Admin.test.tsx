import { describe, expect, it } from 'vitest';
import { auditDetails } from './Admin';

describe('audit trail details', () => {
  it('shows a request stage as a plain status, not as an asset edit', () => {
    expect(auditDetails({ from: 'SUBMITTED', to: 'REJECTED' })).toEqual([
      { name: 'Change', was: 'Submitted', now: 'Rejected' },
    ]);
  });

  it('shows an account state as a plain status, not as a sent invitation', () => {
    expect(auditDetails({ before: { state: 'DIRECTORY' }, after: { state: 'INVITED' } })).toEqual([
      { name: 'State', was: 'Directory', now: 'Invited' },
    ]);
  });

  it('still explains the result of an email', () => {
    expect(auditDetails({ attempt: 1, result: 'SMTP_ACCEPTED' })).toContainEqual({
      name: 'Result',
      now: 'Email sent',
    });
  });

  it('lists field permissions by name with their settings', () => {
    expect(
      auditDetails({ fields: [{ name: 'serialNumber', view: true, edit: false }] }),
    ).toEqual([{ name: 'Fields', now: 'Serial number (View: Yes; Edit: No)' }]);
  });
});
