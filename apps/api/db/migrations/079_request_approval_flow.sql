BEGIN;

-- Request approval flow: requester → reporting manager → named approver (e.g. CCO) → fulfilling team.
-- The stage says where a request is; waiting_on_id says which person it waits on during the two
-- approval steps (NULL while it is held for an admin to choose someone).
ALTER TABLE asset_requests
  ADD COLUMN stage text NOT NULL DEFAULT 'FULFILMENT'
    CHECK (stage IN ('MANAGER','APPROVER','CHANGES_REQUESTED','FULFILMENT','COMPLETED','REJECTED','CANCELLED')),
  ADD COLUMN waiting_on_id uuid REFERENCES users(id),
  ADD COLUMN manager_id uuid REFERENCES users(id),
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN version int NOT NULL DEFAULT 1 CHECK (version > 0);

-- Requests raised before this flow: cancelled stay cancelled, finished ones are closed, and the rest
-- stay with the handling team, whose lead still decides their pending lines as before.
UPDATE asset_requests r SET
  submitted_at = r.created_at,
  stage = CASE
    WHEN r.cancelled_at IS NOT NULL THEN 'CANCELLED'
    WHEN NOT EXISTS (SELECT 1 FROM asset_request_items i WHERE i.request_id=r.id AND i.status<>'REJECTED') THEN 'REJECTED'
    WHEN NOT EXISTS (SELECT 1 FROM asset_request_items i WHERE i.request_id=r.id AND i.status IN ('PENDING','APPROVED')) THEN 'COMPLETED'
    ELSE 'FULFILMENT' END,
  closed_at = CASE
    WHEN r.cancelled_at IS NOT NULL THEN r.cancelled_at
    WHEN NOT EXISTS (SELECT 1 FROM asset_request_items i WHERE i.request_id=r.id AND i.status IN ('PENDING','APPROVED'))
      THEN coalesce((SELECT max(greatest(i.decided_at,i.fulfilled_at)) FROM asset_request_items i WHERE i.request_id=r.id), r.created_at)
    ELSE NULL END;
ALTER TABLE asset_requests ALTER COLUMN stage SET DEFAULT 'MANAGER';
CREATE INDEX asset_requests_waiting ON asset_requests(waiting_on_id) WHERE stage IN ('MANAGER','APPROVER');
CREATE INDEX asset_requests_stage ON asset_requests(stage, created_at);

-- An item the requester typed in because it is not in the list.
ALTER TABLE asset_request_items ADD COLUMN custom_item boolean NOT NULL DEFAULT false;

-- Every step of a request: who did it, the role they acted as, when, and their comment.
CREATE TABLE asset_request_events(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES asset_requests(id) ON DELETE CASCADE,
  item_id uuid REFERENCES asset_request_items(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES users(id),
  acted_as text NOT NULL CHECK (acted_as IN ('REQUESTER','MANAGER','APPROVER','TEAM','ADMIN','SYSTEM')),
  acted_as_label text CHECK (acted_as_label IS NULL OR length(acted_as_label) <= 120),
  action text NOT NULL CHECK (action IN ('SUBMITTED','RESUBMITTED','APPROVED','REJECTED','SENT_BACK','COMMENTED',
    'REASSIGNED','SKIPPED','HELD','FULFILLED','DECLINED','CANCELLED','COMPLETED')),
  from_stage text,
  to_stage text,
  comment text CHECK (comment IS NULL OR length(comment) <= 2000),
  details jsonb NOT NULL DEFAULT '{}',
  -- clock_timestamp: several steps recorded in one transaction keep their order.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX asset_request_events_request ON asset_request_events(request_id, created_at);
CREATE INDEX asset_request_events_actor ON asset_request_events(actor_id);

-- Older requests start their history with the submission.
INSERT INTO asset_request_events(request_id,actor_id,acted_as,acted_as_label,action,to_stage,comment,created_at)
SELECT r.id, r.requester_id, 'REQUESTER', 'Requester', 'SUBMITTED', 'FULFILMENT', r.remarks, r.created_at
  FROM asset_requests r;

-- Step 2: the named approver an admin chooses (today the CCO). One row.
CREATE TABLE request_approval_settings(
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  approver_id uuid REFERENCES users(id),
  approver_title text NOT NULL DEFAULT 'CCO' CHECK (length(btrim(approver_title)) BETWEEN 1 AND 60),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1 CHECK (version > 0)
);
INSERT INTO request_approval_settings(id) VALUES (true);

COMMIT;
