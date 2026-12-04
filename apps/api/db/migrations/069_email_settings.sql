-- Email centre: per-email on/off switch and an optional edited subject / text.
-- One row per email type (the template key passed to notify). No row = the built-in defaults
-- (existing emails on, new ones such as subscription renewal reminders off).
CREATE TABLE email_settings (
  template text PRIMARY KEY CHECK (template ~ '^[A-Za-z_]{3,60}$'),
  enabled boolean NOT NULL,
  subject text CHECK (subject IS NULL OR length(btrim(subject)) BETWEEN 1 AND 200),
  body text CHECK (body IS NULL OR length(btrim(body)) BETWEEN 1 AND 5000),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
