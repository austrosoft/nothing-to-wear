-- The "labels are failing" alert remembers what it has already said.
--
-- Dominik, 28 Sep: "that'd be good, actually, if we had a labels are failing
-- alert somehow, so we know what's going on. I only found out when I ran out of
-- budget." The drain runs on every boot and a deploy is a boot, so a throttle
-- held in memory would re-send a live alert on every restart. It lives here.
--
--   cause     'billing' | 'failing' | 'budget' — one row per cause.
--   sent_at   when that cause last alerted. At most one per cause per hour.
--   since     when this episode began, for "failing since HH:MM" on /admin.
--   open      1 until the first successful read after it, which sends the
--             single recovery message and closes every open row.
--   detail    the failure CLASS (e.g. "overloaded"), never a message body and
--             never anything from her wardrobe.
CREATE TABLE label_alerts (
  cause   TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL,
  since   INTEGER NOT NULL,
  open    INTEGER NOT NULL DEFAULT 1,
  detail  TEXT
);
