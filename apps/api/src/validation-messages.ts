import { z } from 'zod';

/** The word a person should read for a rejected value; undefined keeps Zod's own text. */
export function plainMessage(issue: any): string | undefined {
  const empty = issue.input === undefined || issue.input === null || issue.input === '';
  const text = issue.origin === 'string';
  if (issue.code === 'invalid_type') return empty ? 'Please fill this in' : 'This value is not valid';
  if (issue.code === 'too_small') {
    if (text) return empty || issue.minimum <= 1 ? 'Please fill this in' : `Use at least ${issue.minimum} characters`;
    if (issue.origin === 'array') return 'Choose at least one';
    if (issue.origin === 'number')
      return issue.inclusive ? `Must be ${issue.minimum} or more` : `Must be more than ${issue.minimum}`;
  }
  if (issue.code === 'too_big') {
    if (text) return `Use ${issue.maximum} characters or fewer`;
    if (issue.origin === 'number')
      return issue.inclusive ? `Must be ${issue.maximum} or less` : `Must be less than ${issue.maximum}`;
  }
  if (issue.code === 'invalid_value') return empty ? 'Please choose one' : 'Choose one of the listed options';
  if (issue.code === 'invalid_format') {
    if (empty) return 'Please fill this in';
    if (issue.format === 'email') return 'Enter a valid email address';
    if (issue.format === 'uuid') return 'Please choose one from the list';
    if (issue.format === 'date') return 'Enter a valid date';
  }
  return undefined;
}

// Applies to every schema; a message written on a schema still wins.
z.config({ customError: plainMessage });
