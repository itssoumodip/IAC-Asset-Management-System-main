-- Subscriptions can have several logins (a team account, an admin account, one per person...).
-- Each login has a name, a login ID and a password stored only encrypted (AES-256-GCM, as before),
-- and may be kept for one person (user_id); without one it is for everyone who uses the plan.
-- Passwords are never part of a normal response; each read is on request and logged.
CREATE TABLE subscription_logins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES subscriptions(id),
  label text CHECK (label IS NULL OR length(btrim(label)) BETWEEN 1 AND 100),
  username text CHECK (username IS NULL OR length(btrim(username)) BETWEEN 1 AND 254),
  secret_ciphertext text,
  user_id uuid REFERENCES users(id),
  position int NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (username IS NOT NULL OR secret_ciphertext IS NOT NULL)
);
CREATE INDEX subscription_logins_subscription_idx ON subscription_logins(subscription_id, position);
CREATE INDEX subscription_logins_user_idx ON subscription_logins(user_id) WHERE user_id IS NOT NULL;

-- Move each existing single login across (same encrypted password), then clear the old columns so
-- the password is kept in one place only. Nothing is lost: the values are copied first.
INSERT INTO subscription_logins(subscription_id, label, username, secret_ciphertext, position, created_at, updated_at)
SELECT id, 'Main login', login_username, login_secret_ciphertext, 0, now(), now()
  FROM subscriptions
 WHERE login_username IS NOT NULL OR login_secret_ciphertext IS NOT NULL;
UPDATE subscriptions SET login_username = NULL, login_secret_ciphertext = NULL
 WHERE login_username IS NOT NULL OR login_secret_ciphertext IS NOT NULL;
