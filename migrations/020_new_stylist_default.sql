-- The new stylist is the default (beta-default, 30 Sep).
--
-- Dominik, 05:50Z: "Btw can you have beta mode by default on."
--
-- Every account that has NEVER touched the switch moves to 'alpha'. An account
-- with any version.switch row made a choice — either way — and keeps it: a
-- default must never overrule something she did. New signups write 'alpha'
-- themselves (api/signup); the column DEFAULT stays 'classic' because SQLite
-- cannot alter a default without rebuilding the table, and signup is the only
-- writer of new rows.
--
-- This supersedes 016's "classic until she switches". 016 is not edited:
-- an applied migration is never changed.
--
-- /admin must not read these as self-serve opt-ins, so each flip is recorded
-- as a version.switch with the 'default' source (session_id 'switch-default',
-- counts only, no text) — the same row shape a tap writes, told apart by its
-- source. A later switch back to classic is then a real, countable revert.
--
-- Order matters: the events are written FIRST, from the accounts that qualify,
-- and the update is keyed on those events — so the two cannot disagree.
INSERT INTO stylist_events (account_id, session_id, version, event, round, looks, keep, reject, ms, created_at)
SELECT a.id, 'switch-default', 'alpha', 'version.switch', 0, 0, 0, 0, 0, CAST(strftime('%s', 'now') AS INTEGER)
FROM accounts a
WHERE a.stylist_version = 'classic'
  AND NOT EXISTS (
    SELECT 1 FROM stylist_events e WHERE e.account_id = a.id AND e.event = 'version.switch'
  );

UPDATE accounts
SET stylist_version = 'alpha'
WHERE stylist_version = 'classic'
  AND id IN (SELECT account_id FROM stylist_events WHERE session_id = 'switch-default' AND event = 'version.switch');
