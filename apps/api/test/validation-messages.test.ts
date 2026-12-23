import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import '../src/validation-messages';

const first = (schema: z.ZodType, value: unknown) => schema.safeParse(value).error?.issues[0]?.message;

test('rejected values are explained in plain words', () => {
  assert.equal(first(z.string().min(1), ''), 'Please fill this in');
  assert.equal(first(z.string(), undefined), 'Please fill this in');
  assert.equal(first(z.string().min(12), 'short'), 'Use at least 12 characters');
  assert.equal(first(z.string().max(3), 'long text'), 'Use 3 characters or fewer');
  assert.equal(first(z.number().positive(), 0), 'Must be more than 0');
  assert.equal(first(z.enum(['A', 'B']), 'C'), 'Choose one of the listed options');
  assert.equal(first(z.string().email(), 'x'), 'Enter a valid email address');
  assert.equal(first(z.string().uuid(), 'x'), 'Please choose one from the list');
});

test('a message written on a schema still wins', () => {
  assert.equal(first(z.string().min(3, 'Three letters please'), 'a'), 'Three letters please');
});
