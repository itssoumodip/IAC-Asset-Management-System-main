import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canCancel,
  canDecide,
  commentRequired,
  routeOnSubmit,
  routeToApprover,
  stageWhenLinesDone,
  type RouteInput,
} from '../src/request-workflow';

const requester = 'req';
const manager = { id: 'mgr', name: 'Manager', active: true };
const cco = { id: 'cco', name: 'Chief', active: true };
const base: RouteInput = { requesterId: requester, manager, approver: cco, approverTitle: 'CCO' };

describe('request routing on submit', () => {
  it('goes to the reporting manager first', () => {
    assert.deepEqual(routeOnSubmit(base), { stage: 'MANAGER', waitingOnId: 'mgr', notes: [] });
  });

  it('skips a missing manager and goes to the named approver', () => {
    const route = routeOnSubmit({ ...base, manager: null });
    assert.equal(route.stage, 'APPROVER');
    assert.equal(route.waitingOnId, 'cco');
    assert.deepEqual(route.notes.map((n) => [n.kind, n.reason]), [['SKIPPED', 'NO_MANAGER']]);
  });

  it('skips the manager step when the requester is their own manager', () => {
    const route = routeOnSubmit({ ...base, manager: { ...manager, id: requester } });
    assert.equal(route.waitingOnId, 'cco');
    assert.equal(route.notes[0]!.reason, 'SELF_MANAGER');
  });

  it('skips a manager who has left or cannot sign in', () => {
    const route = routeOnSubmit({ ...base, manager: { ...manager, active: false } });
    assert.equal(route.stage, 'APPROVER');
    assert.equal(route.notes[0]!.reason, 'MANAGER_INACTIVE');
    assert.match(route.notes[0]!.text, /Manager/);
  });

  it('holds for an admin when nobody but the requester could approve', () => {
    // The CCO raises a request and has no manager: they must not approve their own request.
    const route = routeOnSubmit({ ...base, requesterId: 'cco', manager: null });
    assert.equal(route.stage, 'APPROVER');
    assert.equal(route.waitingOnId, null);
    assert.deepEqual(route.notes.map((n) => n.reason), ['NO_MANAGER', 'NEEDS_ANOTHER_APPROVER']);
  });
});

describe('request routing to the named approver', () => {
  it('waits on the named approver after the manager approves', () => {
    assert.deepEqual(routeToApprover(base, ['mgr']), { stage: 'APPROVER', waitingOnId: 'cco', notes: [] });
  });

  it('skips the step when the manager is the named approver', () => {
    const route = routeToApprover({ ...base, manager: cco }, ['cco']);
    assert.equal(route.stage, 'FULFILMENT');
    assert.equal(route.notes[0]!.reason, 'APPROVER_ALREADY_APPROVED');
  });

  it('skips the step when the requester is the named approver and their manager approved', () => {
    const route = routeToApprover({ ...base, requesterId: 'cco' }, ['mgr']);
    assert.equal(route.stage, 'FULFILMENT');
    assert.equal(route.notes[0]!.reason, 'REQUESTER_IS_APPROVER');
  });

  it('holds when no approver is chosen or the approver has left', () => {
    const none = routeToApprover({ ...base, approver: null }, ['mgr']);
    assert.deepEqual([none.stage, none.waitingOnId, none.notes[0]!.reason], ['APPROVER', null, 'NO_APPROVER']);
    const gone = routeToApprover({ ...base, approver: { ...cco, active: false } }, ['mgr']);
    assert.deepEqual([gone.stage, gone.waitingOnId, gone.notes[0]!.reason], ['APPROVER', null, 'APPROVER_INACTIVE']);
    assert.ok(gone.notes.every((n) => n.kind === 'HELD'));
  });
});

describe('request permissions', () => {
  const open = { stage: 'MANAGER' as const, waitingOnId: 'mgr', requesterId: requester };

  it('only the person it waits on decides, never the requester', () => {
    assert.equal(canDecide(open, 'mgr'), true);
    assert.equal(canDecide(open, 'cco'), false);
    assert.equal(canDecide({ ...open, waitingOnId: requester }, requester), false);
    assert.equal(canDecide({ ...open, stage: 'FULFILMENT' }, 'mgr'), false);
    assert.equal(canDecide({ ...open, waitingOnId: null }, 'mgr'), false);
  });

  it('reject and send back need a comment; approve does not', () => {
    assert.equal(commentRequired('APPROVE'), false);
    assert.equal(commentRequired('REJECT'), true);
    assert.equal(commentRequired('SEND_BACK'), true);
  });

  it('the requester can cancel until something is handed over', () => {
    assert.equal(canCancel({ stage: 'APPROVER', requesterId: requester }, requester, false), true);
    assert.equal(canCancel({ stage: 'FULFILMENT', requesterId: requester }, requester, false), true);
    assert.equal(canCancel({ stage: 'FULFILMENT', requesterId: requester }, requester, true), false);
    assert.equal(canCancel({ stage: 'COMPLETED', requesterId: requester }, requester, false), false);
    assert.equal(canCancel({ stage: 'MANAGER', requesterId: requester }, 'mgr', false), false);
  });
});

describe('closing a request from its lines', () => {
  it('stays open while a line needs work, then completes or is rejected', () => {
    assert.equal(stageWhenLinesDone(['FULFILLED', 'APPROVED']), null);
    assert.equal(stageWhenLinesDone(['FULFILLED', 'REJECTED']), 'COMPLETED');
    assert.equal(stageWhenLinesDone(['REJECTED', 'REJECTED']), 'REJECTED');
  });
});
