-- Built-in email and password login, and the front-desk (reception) role.
ALTER TABLE users ADD COLUMN password_hash text;
-- Raised on "log out everywhere" and on every password change; older login tokens stop working.
ALTER TABLE users ADD COLUMN token_version int NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN last_login_at timestamptz;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'member', 'reception', 'trainer'));

-- A person needs some way to log in: a Firebase id or a password.
ALTER TABLE users ADD CONSTRAINT users_has_login CHECK (firebase_uid IS NOT NULL OR password_hash IS NOT NULL OR removed_at IS NOT NULL);
-- Emails are unique per gym for people who can log in.
CREATE UNIQUE INDEX users_email_login ON users (lower(email)) WHERE removed_at IS NULL AND password_hash IS NOT NULL;
