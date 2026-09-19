-- Real accounts: other people can use Clother now.
--
-- 004 created this table and the app never read it. `ACCOUNTS` in
-- accounts.ts was a hardcoded pair and the table sat beside it, agreeing by
-- coincidence. Its comment was explicit that this was NOT a user system and
-- that a real one would be "a different feature built on top of this, not a
-- rename of it". This is that feature, and the table becomes the truth.
--
-- SO NOTHING MOVES. The rows in `items`, `outfits` and `item_analyses` already
-- carry `account_id`, every read is already scoped by it, and the owner's
-- account row already exists with the id those rows name. The port adds
-- columns to a row that is already his rather than migrating a wardrobe.

-- Nullable on purpose, all three of them.
--
-- 'main' and 'test' predate any notion of a credential, so there is no honest
-- value to backfill and inventing one would mean inventing a password. NULL
-- says "this account cannot be signed in to", which is exactly true of both
-- until scripts/seed-account.ts gives one an email and a hash.
ALTER TABLE accounts ADD COLUMN email TEXT;
-- scrypt, with the salt and parameters inline. Never a password, never a fast
-- digest: a leaked table of SHA-256 passwords is a leaked table of passwords.
ALTER TABLE accounts ADD COLUMN password_hash TEXT;
-- Whether this account's label corrections may be kept as reference data.
-- Per account rather than assumed: consent the owner gave about his own
-- wardrobe is not consent a stranger gave about theirs. Signup says so in a
-- sentence, which is what makes it the deal he described rather than
-- collection nobody mentioned.
ALTER TABLE accounts ADD COLUMN trains INTEGER NOT NULL DEFAULT 1;

-- UNIQUE as an index rather than a column constraint, because SQLite cannot
-- ADD COLUMN ... UNIQUE. The effect is the same and it is the only thing
-- standing between two simultaneous signups and one address: a check-then-
-- insert in application code has a gap between the two halves that a second
-- request fits through.
--
-- SQLite treats NULLs as distinct in a unique index, which is what lets both
-- credential-less rows above coexist under it.
CREATE UNIQUE INDEX accounts_email_idx ON accounts(email);

-- One row per signed-in browser.
--
-- The token is hashed, like the shared-password cookie it replaces: a stolen
-- database must not be a stolen set of live logins. The hash is the primary
-- key because every request looks a session up by it and by nothing else.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  -- So a device list can be shown and an expiry sweep has something human to
  -- report. Never used to authenticate anything.
  user_agent TEXT
);

CREATE INDEX sessions_account_idx ON sessions(account_id);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);

-- Images were the isolation hole with teeth.
--
-- `/api/images/[id]` served any id to any caller. Harmless with one user, a way
-- to read someone else's wardrobe with two — and the ids are not secret, they
-- are printed in the HTML of every closet page, so it was not even obscurity.
--
-- The default is the EMPTY STRING rather than 'main', and that is the point of
-- it. SQLite cannot add a NOT NULL column without a default, and a default of
-- 'main' would mean any later insert that forgets an owner silently files a
-- stranger's photo into the owner's closet. An empty string matches no account,
-- so the same mistake fails closed and shows up as a missing image.
ALTER TABLE images ADD COLUMN account_id TEXT NOT NULL DEFAULT '';

-- Every existing image belongs to whoever owns the garment it hangs on.
UPDATE images
SET account_id = (
  SELECT i.account_id
  FROM item_images ii
  JOIN items i ON i.id = ii.item_id
  WHERE ii.image_id = images.id
  LIMIT 1
)
WHERE EXISTS (SELECT 1 FROM item_images ii WHERE ii.image_id = images.id);

-- Uploads that never became a garment — an abandoned capture, a failed analyse
-- — have no item to inherit from. This deployment has only ever had one real
-- closet, so they are his; on any later database this matches nothing.
UPDATE images SET account_id = 'main' WHERE account_id = '';

CREATE INDEX images_account_idx ON images(account_id);
