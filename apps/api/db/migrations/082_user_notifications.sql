BEGIN;

-- Personal portal notifications: one row per app user for every email queued to them
-- (Db.notify writes it in the same transaction as the notification_outbox row). Sign-in emails
-- and emails switched off in the Email centre create none. People can mark them read or dismiss
-- (hide) them; rows are never edited or deleted by the app, except with the person's own account.
CREATE TABLE user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  outbox_id uuid REFERENCES notification_outbox(id) ON DELETE SET NULL,
  template text NOT NULL,
  title varchar(200) NOT NULL,
  message varchar(600) NOT NULL,
  -- A page of this portal ("/requests/…"), never a full address.
  path varchar(300) CHECK (path IS NULL OR path ~ '^/([A-Za-z0-9].*)?$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  dismissed_at timestamptz,
  UNIQUE (outbox_id, user_id)
);
CREATE INDEX user_notifications_inbox_idx
  ON user_notifications(user_id, created_at DESC, id DESC) WHERE dismissed_at IS NULL;

-- IT notices are removed by a Super Admin from the Notifications page. They are hidden, not
-- erased: the row stays as evidence of what was published, with who removed it and when.
ALTER TABLE in_app_announcements
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES users(id),
  ADD CONSTRAINT announcement_deleted_fields CHECK ((deleted_at IS NULL) = (deleted_by IS NULL));

COMMIT;
