import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notificationText, notificationTitle, portalPath } from '../src/user-notifications';

const origin = 'https://assets.example.org';

test('portalPath keeps portal pages and refuses other sites', () => {
  assert.equal(portalPath('/my-assets', origin), '/my-assets');
  assert.equal(portalPath('/requests?tab=team', origin), '/requests?tab=team');
  assert.equal(portalPath(`${origin}/transfers`, origin), '/transfers');
  assert.equal(portalPath(`${origin}/`, origin), '/');
  assert.equal(portalPath(origin, origin), '/');
  assert.equal(portalPath('https://evil.example.com/x', origin), null);
  assert.equal(portalPath('//evil.example.com/x', origin), null);
  assert.equal(portalPath('javascript:alert(1)', origin), null);
  assert.equal(portalPath('/a b', origin), null);
  assert.equal(portalPath(undefined, origin), null);
  assert.equal(portalPath(`/${'a'.repeat(400)}`, origin), null);
});

test('notificationText drops web addresses and tidies the text', () => {
  assert.equal(
    notificationText('Finance sent back the invoice.\nReason: wrong amount\n\n\n\nAttach a corrected invoice on the subscription page: https://x.org/subscriptions/1'),
    'Finance sent back the invoice.\nReason: wrong amount\n\nAttach a corrected invoice on the subscription page',
  );
  const long = notificationText('a'.repeat(900));
  assert.equal(long.length, 500);
  assert.ok(long.endsWith('…'));
});

test('notificationTitle is one line within the column size', () => {
  assert.equal(notificationTitle('  Asset  IAC-1\nassigned '), 'Asset IAC-1 assigned');
  assert.equal(notificationTitle('x'.repeat(300)).length, 200);
});
