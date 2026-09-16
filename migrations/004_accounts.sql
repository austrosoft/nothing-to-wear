-- Separate closets in one database.
--
-- A tester filling the wardrobe with ZZ-TEST garments is not a one-off: any
-- automated run against the real app leaves its litter in the owner's closet.
-- An account scopes what you see, so a test run and a real wardrobe can share
-- a deployment without sharing a closet.
--
-- Deliberately not users-and-passwords. There is one person here; this is a
-- workspace, and the password gate in middleware is unchanged and still guards
-- everything. Accounts here are a partition, not an identity system.

CREATE TABLE accounts (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

INSERT INTO accounts (id, name, created_at) VALUES
  ('main', 'My closet',   unixepoch()),
  ('test', 'Test closet', unixepoch());

-- DEFAULT 'main' so every existing garment stays where its owner left it, and
-- so any INSERT written before this migration still works.
ALTER TABLE items   ADD COLUMN account_id TEXT NOT NULL DEFAULT 'main' REFERENCES accounts(id);
ALTER TABLE outfits ADD COLUMN account_id TEXT NOT NULL DEFAULT 'main' REFERENCES accounts(id);

-- Move the tester's litter out of the real closet rather than deleting it.
-- Reversible, and if the naming convention ever changes this simply moves
-- nothing rather than destroying something.
UPDATE items   SET account_id = 'test' WHERE name LIKE 'ZZ-TEST-%';
UPDATE outfits SET account_id = 'test' WHERE name LIKE 'ZZ-TEST-%';

CREATE INDEX items_account_idx   ON items(account_id);
CREATE INDEX outfits_account_idx ON outfits(account_id);
