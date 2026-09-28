-- What happens in the stylist, per version, so the classic stylist and the
-- alpha can be compared on the same numbers (alpha-01, "measure from today").
--
-- Written for BOTH versions from the day it ships, so classic has a baseline
-- before the alpha has any users. 016 is Builder 3's alpha flags; the number
-- was fixed in advance so the two branches cannot collide.
--
-- NO GARMENT NAMES AND NO FREE TEXT. Ids of events, counts and times only:
-- this is for "how many rounds until she saves", not for reading what she
-- asked for or what she said about a look.
--
--   session_id  one brief on the client, from the first ask to a save or
--               abandonment. Random, not derived from anything of hers.
--   version     'classic' | 'alpha'
--   event       session.start | round.shown | round.reaction | look.saved
--               | session.abandon
--   round       1 for the first look, +1 per rerun of the same brief
--   looks/keep/reject  counts only
--   ms          milliseconds since the session started, as the client saw it
CREATE TABLE stylist_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  TEXT NOT NULL,
  session_id  TEXT NOT NULL,
  version     TEXT NOT NULL,
  event       TEXT NOT NULL,
  round       INTEGER NOT NULL DEFAULT 0,
  looks       INTEGER NOT NULL DEFAULT 0,
  keep        INTEGER NOT NULL DEFAULT 0,
  reject      INTEGER NOT NULL DEFAULT 0,
  ms          INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE INDEX stylist_events_session_idx ON stylist_events (session_id, event);
CREATE INDEX stylist_events_version_idx ON stylist_events (version, event, created_at);
