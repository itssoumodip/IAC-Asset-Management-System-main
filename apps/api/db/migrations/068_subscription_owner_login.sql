-- Subscriptions: a responsible person (gets renewal reminders, answers for the plan) and the
-- login used for it. The password is stored only encrypted (AES-256-GCM, like other secrets) and
-- is never part of the subscription's normal response; it is read on request and the read is logged.
ALTER TABLE subscriptions
  ADD COLUMN responsible_user_id uuid REFERENCES users(id),
  ADD COLUMN login_username text CHECK (login_username IS NULL OR length(btrim(login_username)) BETWEEN 1 AND 254),
  ADD COLUMN login_secret_ciphertext text;
CREATE INDEX subscriptions_responsible_idx ON subscriptions(responsible_user_id) WHERE responsible_user_id IS NOT NULL;
