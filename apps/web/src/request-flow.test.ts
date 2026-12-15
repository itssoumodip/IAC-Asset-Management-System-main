import { describe, expect, it } from 'vitest';
import {
  addToCart,
  cartFromLines,
  cartPayload,
  eventTitle,
  matchCatalog,
  searchCatalog,
  stepsFor,
  waitingText,
  type RequestEvent,
  type RequestLine,
} from './request-flow';

const catalog = [
  { assetTypeCode: 'Laptop', categoryCode: 'IT Equipment', teamCode: 'IT', teamName: 'IT' },
  { assetTypeCode: 'Office Chair', categoryCode: 'Furniture', teamCode: 'ADM', teamName: 'Admin' },
];
const event = (action: string, extra: Partial<RequestEvent> = {}): RequestEvent => ({
  id: action,
  action,
  actedAs: 'MANAGER',
  actedAsLabel: 'Reporting manager',
  fromStage: null,
  toStage: null,
  comment: null,
  details: {},
  createdAt: '2026-12-15T10:00:00Z',
  itemName: null,
  actor: null,
  ...extra,
});
const line = (over: Partial<RequestLine> = {}): RequestLine => ({
  id: '1',
  assetType: 'Laptop',
  category: 'IT Equipment',
  quantity: 1,
  status: 'APPROVED',
  decisionNote: null,
  teamCode: 'IT',
  teamName: 'IT',
  custom: false,
  ...over,
});

describe('request cart', () => {
  it('adds listed and typed-in items once each and sends custom items with their kind', () => {
    let cart = addToCart([], { assetType: 'Laptop', custom: false, itItem: true, team: 'IT' });
    cart = addToCart(cart, { assetType: ' laptop ', custom: true, itItem: true, team: 'IT' });
    cart = addToCart(cart, { assetType: 'Desk mat', custom: true, itItem: false, team: 'Admin' });
    expect(cart.map((c) => c.assetType)).toEqual(['Laptop', 'Desk mat']);
    expect(cartPayload(cart)).toEqual([
      { assetType: 'Laptop', quantity: 1, specification: null },
      { assetType: 'Desk mat', quantity: 1, specification: null, custom: true, itItem: false },
    ]);
  });

  it('searches by any word, matches typed names to the list, and rebuilds a cart', () => {
    expect(searchCatalog(catalog, 'chair furn').map((i) => i.assetTypeCode)).toEqual(['Office Chair']);
    expect(searchCatalog(catalog, '', 'Furniture')).toHaveLength(1);
    expect(matchCatalog(catalog, 'LAPTOP')?.assetTypeCode).toBe('Laptop');
    expect(cartFromLines([line({ custom: true, assetType: 'Mat', category: 'Other item', teamCode: 'ADM' })])[0]).toMatchObject({
      custom: true,
      itItem: false,
    });
  });
});

describe('request wording', () => {
  it('says who a request is waiting on', () => {
    expect(waitingText({ stage: 'MANAGER', waitingOnName: 'Asha', held: false, items: [] })).toBe(
      'Waiting on Asha (reporting manager)',
    );
    expect(waitingText({ stage: 'APPROVER', waitingOnName: null, held: true, items: [] }, 'CCO')).toBe(
      'Waiting for an admin to choose the CCO',
    );
    expect(waitingText({ stage: 'FULFILMENT', waitingOnName: null, held: false, items: [line(), line({ teamName: 'Admin' })] })).toBe(
      'Waiting on the IT and Admin team to hand over',
    );
  });

  it('describes history entries with the role the person acted as', () => {
    expect(eventTitle(event('APPROVED', { actedAsLabel: 'CCO' }))).toBe('Approved as CCO');
    expect(eventTitle(event('FULFILLED', { itemName: 'Laptop' }))).toBe('Handed over Laptop');
    expect(eventTitle(event('SENT_BACK'))).toBe('Sent back for changes, as Reporting manager');
  });

  it('works out the step tracker, including skipped steps and a fresh round after changes', () => {
    const steps = stepsFor({
      stage: 'APPROVER',
      approverTitle: 'CCO',
      events: [event('SUBMITTED'), event('SKIPPED', { fromStage: 'MANAGER' })],
    });
    expect(steps.map((s) => s.state)).toEqual(['done', 'skipped', 'current', 'pending']);
    const again = stepsFor({
      stage: 'MANAGER',
      approverTitle: 'CCO',
      events: [event('APPROVED', { fromStage: 'MANAGER' }), event('SENT_BACK', { fromStage: 'APPROVER' }), event('RESUBMITTED')],
    });
    expect(again.map((s) => s.state)).toEqual(['done', 'current', 'pending', 'pending']);
  });
});

describe('wording for the person it waits on', () => {
  it('says "you" to the person a request is waiting on, and names them to others', () => {
    const r = { stage: 'APPROVER' as const, waitingOnId: 'me', waitingOnName: 'Rina', held: false, items: [] };
    expect(waitingText(r, 'approver', 'me')).toBe('Waiting on you, as approver');
    expect(waitingText(r, 'approver', 'someone-else')).toBe('Waiting on Rina (approver)');
  });
  it('a reply to a request sent back reads as a reply, not a change', () => {
    expect(eventTitle({ ...event('RESUBMITTED'), details: { reply: true } })).toBe('Replied and sent it back');
    expect(eventTitle(event('RESUBMITTED'))).toBe('Changed and sent the request again');
  });
});
