/** Request approval flow: shapes from /requests and the wording the pages show. */

export type RequestStage =
  | 'MANAGER'
  | 'APPROVER'
  | 'CHANGES_REQUESTED'
  | 'FULFILMENT'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';
export type LineStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'FULFILLED' | 'CANCELLED';

export interface CatalogItem {
  assetTypeCode: string;
  categoryCode: string;
  teamCode: string | null;
  teamName: string | null;
}
export interface RequestLine {
  id: string;
  assetType: string;
  category: string;
  quantity: number;
  specification?: string | null;
  status: LineStatus;
  decisionNote: string | null;
  teamCode: string | null;
  teamName: string | null;
  custom: boolean;
}
export interface RequestSummary {
  id: string;
  requestNumber: number;
  neededBy: string | null;
  remarks: string | null;
  createdAt: string;
  submittedAt: string | null;
  closedAt: string | null;
  stage: RequestStage;
  stageLabel: string;
  waitingOnId: string | null;
  waitingOnName: string | null;
  waitingOnHasPhoto: boolean;
  waitingOnInactive: boolean;
  requesterId: string;
  requesterName: string;
  requesterEmail: string;
  requesterDesignation: string | null;
  requesterHasPhoto: boolean;
  lastActivityAt: string | null;
  held: boolean;
  items: RequestLine[];
}
export type ActedAs = 'REQUESTER' | 'MANAGER' | 'APPROVER' | 'TEAM' | 'ADMIN' | 'SYSTEM';
export interface RequestEvent {
  id: string;
  action: string;
  actedAs: ActedAs;
  actedAsLabel: string | null;
  fromStage: string | null;
  toStage: string | null;
  comment: string | null;
  details: Record<string, unknown>;
  createdAt: string;
  itemName: string | null;
  actor: { id: string; name: string; hasPhoto: boolean } | null;
}
export interface RequestDetail extends RequestSummary {
  approverTitle: string;
  manager: { id: string; name: string; active: boolean; hasPhoto: boolean } | null;
  heldNote: string | null;
  myRole: { actedAs: ActedAs; label: string };
  events: RequestEvent[];
  can: { decide: boolean; comment: boolean; cancel: boolean; resubmit: boolean; reassign: boolean };
}

/** Badge tone value (see ui badgeTone) for each stage. */
export const stageTone: Record<RequestStage, string> = {
  MANAGER: 'PENDING',
  APPROVER: 'PENDING',
  CHANGES_REQUESTED: 'DISPUTED',
  FULFILMENT: 'OPEN',
  COMPLETED: 'COMPLETED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
};
export const lineLabel: Record<LineStatus, string> = {
  PENDING: 'Waiting for approval',
  APPROVED: 'Approved, to hand over',
  REJECTED: 'Not given',
  FULFILLED: 'Handed over',
  CANCELLED: 'Cancelled',
};
export const lineTone: Record<LineStatus, string> = {
  PENDING: 'PENDING',
  APPROVED: 'OPEN',
  REJECTED: 'REJECTED',
  FULFILLED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
};

/** "Waiting on …" line for a request: a person, the team(s), the requester, or nobody. */
export function waitingText(
  r: Pick<RequestSummary, 'stage' | 'waitingOnName' | 'held' | 'items'> & { waitingOnId?: string | null },
  approverTitle = 'approver',
  meId?: string,
): string {
  switch (r.stage) {
    case 'MANAGER':
    case 'APPROVER': {
      const role = r.stage === 'MANAGER' ? 'reporting manager' : approverTitle;
      if (r.held || !r.waitingOnName) return `Waiting for an admin to choose the ${role}`;
      if (meId && r.waitingOnId === meId) return `Waiting on you, as ${role}`;
      return `Waiting on ${r.waitingOnName} (${role})`;
    }
    case 'CHANGES_REQUESTED':
      return 'Waiting on the requester to make changes';
    case 'FULFILMENT': {
      const teams = [
        ...new Set(
          r.items.filter((i) => i.status === 'APPROVED' || i.status === 'PENDING').map((i) => i.teamName ?? i.teamCode).filter(Boolean),
        ),
      ];
      return teams.length ? `Waiting on the ${teams.join(' and ')} team to hand over` : 'With the team';
    }
    default:
      return 'Closed';
  }
}

/** One line of history in plain words, e.g. "Approved as CCO". */
export function eventTitle(
  e: Pick<RequestEvent, 'action' | 'actedAs' | 'actedAsLabel' | 'itemName' | 'toStage'> & { details?: Record<string, unknown> },
): string {
  const as = e.actedAsLabel ?? e.actedAs.toLowerCase();
  const item = e.itemName ? ` ${e.itemName}` : '';
  switch (e.action) {
    case 'SUBMITTED':
      return 'Raised the request';
    case 'RESUBMITTED':
      // A reply to a request sent back for changes sends it on unchanged.
      return e.details?.reply ? 'Replied and sent it back' : 'Changed and sent the request again';
    case 'APPROVED':
      return e.itemName ? `Approved${item} as ${as}` : `Approved as ${as}`;
    case 'REJECTED':
      return `Did not approve, as ${as}`;
    case 'SENT_BACK':
      return `Sent back for changes, as ${as}`;
    case 'COMMENTED':
      return `Commented as ${as}`;
    case 'REASSIGNED':
      return 'Reassigned the approval';
    case 'SKIPPED':
      return e.toStage === null ? 'Step skipped' : 'Step skipped';
    case 'HELD':
      return 'Waiting for an admin';
    case 'FULFILLED':
      return `Handed over${item}`;
    case 'DECLINED':
      return `Could not give${item}`;
    case 'CANCELLED':
      return 'Cancelled the request';
    case 'COMPLETED':
      return e.toStage === 'REJECTED' ? 'Request closed: nothing given' : 'Request completed';
    default:
      return e.action.replaceAll('_', ' ').toLowerCase();
  }
}

export type StepState = 'done' | 'current' | 'skipped' | 'pending' | 'stopped';
export interface Step {
  key: 'REQUESTER' | 'MANAGER' | 'APPROVER' | 'TEAM';
  label: string;
  state: StepState;
}

/**
 * The four steps (Raised → Reporting manager → named approver → Team) and where this request is,
 * worked out from its stage and its history since the last (re)submission.
 */
export function stepsFor(r: Pick<RequestDetail, 'stage' | 'events' | 'approverTitle'>): Step[] {
  const lastSubmit = r.events.map((e) => e.action).lastIndexOf('RESUBMITTED');
  const round = r.events.slice(Math.max(0, lastSubmit));
  const did = (stage: 'MANAGER' | 'APPROVER', action: string) =>
    round.some((e) => e.action === action && (action === 'SKIPPED' ? e.fromStage === stage : e.fromStage === stage));
  const state = (stage: 'MANAGER' | 'APPROVER'): StepState => {
    if (did(stage, 'APPROVED')) return 'done';
    if (did(stage, 'SKIPPED')) return 'skipped';
    if (r.stage === stage) return 'current';
    // Already moved past this step without anyone acting on it (no manager or approver on record).
    const order = ['MANAGER', 'APPROVER', 'FULFILMENT', 'COMPLETED'];
    if (order.indexOf(r.stage) > order.indexOf(stage)) return 'skipped';
    if ((r.stage === 'REJECTED' || r.stage === 'CHANGES_REQUESTED') && (did(stage, 'REJECTED') || did(stage, 'SENT_BACK')))
      return 'stopped';
    return 'pending';
  };
  const team: StepState =
    r.stage === 'FULFILMENT' ? 'current' : r.stage === 'COMPLETED' ? 'done' : 'pending';
  return [
    { key: 'REQUESTER', label: 'Raised', state: 'done' },
    { key: 'MANAGER', label: 'Manager', state: state('MANAGER') },
    { key: 'APPROVER', label: 'Approver', state: state('APPROVER') },
    { key: 'TEAM', label: 'IT / Admin', state: team },
  ];
}

/* ------------------------------------------------------------------ the item cart */

export interface CartLine {
  assetType: string;
  quantity: number;
  specification: string;
  custom: boolean;
  itItem: boolean;
  /** Shown to the requester: which team will handle it. */
  team: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Adds an item from the list, or (custom) one the requester typed in; never twice. */
export function addToCart(cart: CartLine[], line: Omit<CartLine, 'quantity' | 'specification'>): CartLine[] {
  const name = line.assetType.trim();
  if (!name || cart.some((c) => same(c.assetType, name))) return cart;
  return [...cart, { ...line, assetType: name, quantity: 1, specification: '' }];
}

/** The catalog entry a typed name matches, so a typed "laptop" uses the listed Laptop. */
export function matchCatalog(items: CatalogItem[], name: string): CatalogItem | undefined {
  return items.find((i) => same(i.assetTypeCode, name));
}

export function searchCatalog(items: CatalogItem[], query: string, category = ''): CatalogItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(
    (i) =>
      (!category || i.categoryCode === category) &&
      words.every((w) => `${i.assetTypeCode} ${i.categoryCode}`.toLowerCase().includes(w)),
  );
}

export function cartPayload(cart: CartLine[]) {
  return cart.map((c) => ({
    assetType: c.assetType,
    quantity: c.quantity,
    specification: c.specification.trim() || null,
    ...(c.custom ? { custom: true, itItem: c.itItem } : {}),
  }));
}

/** Turns a request's lines back into a cart, for editing after it is sent back. */
export function cartFromLines(lines: RequestLine[]): CartLine[] {
  return lines.map((l) => ({
    assetType: l.assetType,
    quantity: l.quantity,
    specification: l.specification ?? '',
    custom: l.custom,
    itItem: l.custom ? l.category === 'Other IT item' : (l.teamCode ?? '') === 'IT',
    team: l.teamName ?? l.teamCode ?? '',
  }));
}
