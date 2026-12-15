/**
 * Request approval routing, kept free of the database so every edge case can be unit-tested.
 *
 * The chain is: requester → reporting manager (step 1) → named approver, e.g. the CCO (step 2)
 * → the fulfilling team (step 3). A step that makes no sense is skipped and the reason recorded;
 * a step that needs a person nobody can be is held for an admin to choose someone.
 */

export type RequestStage =
  | 'MANAGER'
  | 'APPROVER'
  | 'CHANGES_REQUESTED'
  | 'FULFILMENT'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

export const OPEN_APPROVAL_STAGES: readonly RequestStage[] = ['MANAGER', 'APPROVER'];
export const CLOSED_STAGES: readonly RequestStage[] = ['COMPLETED', 'REJECTED', 'CANCELLED'];

/** A person who may approve: `active` means they can sign in and act today. */
export interface Approver {
  id: string;
  name: string;
  active: boolean;
}

export interface RouteInput {
  requesterId: string;
  manager: Approver | null;
  approver: Approver | null;
  approverTitle: string;
}

export type NoteReason =
  | 'NO_MANAGER'
  | 'SELF_MANAGER'
  | 'MANAGER_INACTIVE'
  | 'APPROVER_ALREADY_APPROVED'
  | 'REQUESTER_IS_APPROVER'
  | 'NO_APPROVER'
  | 'APPROVER_INACTIVE'
  | 'NEEDS_ANOTHER_APPROVER';

export interface RouteNote {
  /** SKIPPED: the step was passed over. HELD: the step waits for an admin to choose someone. */
  kind: 'SKIPPED' | 'HELD';
  stage: 'MANAGER' | 'APPROVER';
  reason: NoteReason;
  text: string;
}

export interface Route {
  stage: 'MANAGER' | 'APPROVER' | 'FULFILMENT';
  /** Who the request now waits on; null at FULFILMENT (the team) or while held. */
  waitingOnId: string | null;
  notes: RouteNote[];
}

export function noteText(reason: NoteReason, input: Pick<RouteInput, 'manager' | 'approver' | 'approverTitle'>) {
  const title = input.approverTitle || 'named approver';
  switch (reason) {
    case 'NO_MANAGER':
      return 'No reporting manager is recorded in Zoho People, so the manager step was skipped.';
    case 'SELF_MANAGER':
      return 'The requester is their own reporting manager, so the manager step was skipped.';
    case 'MANAGER_INACTIVE':
      return `The reporting manager${input.manager ? ` (${input.manager.name})` : ''} has left IAC or their account is switched off, so the manager step was skipped.`;
    case 'APPROVER_ALREADY_APPROVED':
      return `The ${title} already approved this as reporting manager, so the ${title} step was skipped.`;
    case 'REQUESTER_IS_APPROVER':
      return `The requester is the ${title} and their manager has approved, so the ${title} step was skipped.`;
    case 'NO_APPROVER':
      return `No ${title} is chosen in request settings yet. An admin needs to choose one or reassign this request.`;
    case 'APPROVER_INACTIVE':
      return `The ${title}${input.approver ? ` (${input.approver.name})` : ''} has left IAC or their account is switched off. An admin needs to reassign this request.`;
    case 'NEEDS_ANOTHER_APPROVER':
      return `The requester is the ${title} and has no reporting manager to approve. An admin needs to choose someone else to approve.`;
  }
}

const note = (
  kind: RouteNote['kind'],
  stage: RouteNote['stage'],
  reason: NoteReason,
  input: RouteInput,
): RouteNote => ({ kind, stage, reason, text: noteText(reason, input) });

/** Where a newly submitted (or resubmitted) request goes first. */
export function routeOnSubmit(input: RouteInput): Route {
  const { manager, requesterId } = input;
  if (!manager) return withNotes(routeToApprover(input, []), [note('SKIPPED', 'MANAGER', 'NO_MANAGER', input)]);
  if (manager.id === requesterId)
    return withNotes(routeToApprover(input, []), [note('SKIPPED', 'MANAGER', 'SELF_MANAGER', input)]);
  if (!manager.active)
    return withNotes(routeToApprover(input, []), [note('SKIPPED', 'MANAGER', 'MANAGER_INACTIVE', input)]);
  return { stage: 'MANAGER', waitingOnId: manager.id, notes: [] };
}

/**
 * Step 2. `approvedBy` lists the people (other than the requester) who have already approved this
 * round, so nobody approves the same request twice and nobody approves only their own.
 */
export function routeToApprover(input: RouteInput, approvedBy: string[]): Route {
  const { approver, requesterId } = input;
  const othersApproved = approvedBy.some((id) => id !== requesterId);
  if (!approver)
    return { stage: 'APPROVER', waitingOnId: null, notes: [note('HELD', 'APPROVER', 'NO_APPROVER', input)] };
  if (approver.id === requesterId)
    return othersApproved
      ? { stage: 'FULFILMENT', waitingOnId: null, notes: [note('SKIPPED', 'APPROVER', 'REQUESTER_IS_APPROVER', input)] }
      : { stage: 'APPROVER', waitingOnId: null, notes: [note('HELD', 'APPROVER', 'NEEDS_ANOTHER_APPROVER', input)] };
  if (approvedBy.includes(approver.id))
    return {
      stage: 'FULFILMENT',
      waitingOnId: null,
      notes: [note('SKIPPED', 'APPROVER', 'APPROVER_ALREADY_APPROVED', input)],
    };
  if (!approver.active)
    return { stage: 'APPROVER', waitingOnId: null, notes: [note('HELD', 'APPROVER', 'APPROVER_INACTIVE', input)] };
  return { stage: 'APPROVER', waitingOnId: approver.id, notes: [] };
}

function withNotes(route: Route, before: RouteNote[]): Route {
  return { ...route, notes: [...before, ...route.notes] };
}

export type ApprovalAction = 'APPROVE' | 'REJECT' | 'SEND_BACK';

/** Whether this person can approve, reject or send back the request right now. */
export function canDecide(
  request: { stage: RequestStage; waitingOnId: string | null; requesterId: string },
  actorId: string,
): boolean {
  return (
    OPEN_APPROVAL_STAGES.includes(request.stage) &&
    request.waitingOnId === actorId &&
    request.requesterId !== actorId
  );
}

/** Reject and send back need a comment so the requester knows why. */
export function commentRequired(action: ApprovalAction): boolean {
  return action !== 'APPROVE';
}

/** The requester may cancel until something has been handed over or the request is closed. */
export function canCancel(
  request: { stage: RequestStage; requesterId: string },
  actorId: string,
  anyFulfilled: boolean,
): boolean {
  return request.requesterId === actorId && !CLOSED_STAGES.includes(request.stage) && !anyFulfilled;
}

/**
 * When every line is finished the request closes: REJECTED if nothing was given, else COMPLETED.
 * Returns null while a line still needs work.
 */
export function stageWhenLinesDone(statuses: string[]): 'COMPLETED' | 'REJECTED' | null {
  if (statuses.some((s) => s === 'PENDING' || s === 'APPROVED')) return null;
  return statuses.every((s) => s === 'REJECTED' || s === 'CANCELLED') ? 'REJECTED' : 'COMPLETED';
}

export const STAGE_LABEL: Record<RequestStage, string> = {
  MANAGER: 'With reporting manager',
  APPROVER: 'With named approver',
  CHANGES_REQUESTED: 'Sent back for changes',
  FULFILMENT: 'With the team',
  COMPLETED: 'Completed',
  REJECTED: 'Not approved',
  CANCELLED: 'Cancelled',
};
