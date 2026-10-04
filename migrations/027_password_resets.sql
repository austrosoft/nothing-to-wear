-- A real password reset (reset-01): a one-time link, made by the owner from
-- /admin and handed to the person who forgot. No email is sent — Railway
-- blocks SMTP below Pro and the owner chose admin links for ~5 resets a year.
--
-- token_hash: SHA-256 of a 32-byte random token, NEVER the token. Same
-- reasoning as sessions.token_hash: a stolen database must not be a stolen set
-- of live links.
-- expires_at: one hour after created_at.
-- used_at: set by the single UPDATE that spends the link; null while live.
-- created_by: 'owner' (the /admin console) or 'self' (reserved for an emailed
-- flow, which was deliberately not built).
CREATE TABLE password_resets (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_by TEXT NOT NULL CHECK (created_by IN ('self', 'owner'))
);
CREATE UNIQUE INDEX password_resets_token ON password_resets(token_hash);
CREATE INDEX password_resets_account ON password_resets(account_id);
