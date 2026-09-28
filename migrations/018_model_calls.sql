-- One row per Claude call, so cost can be read per feature (cost-01).
--
-- Dominik: "Let's for now track cost per feature. I think once we get that
-- then it starts making sense to understand how to best optimize." This is
-- MEASUREMENT, not cost-cutting: "getting good labels is better than 0.02$
-- savings", and labelling stays on the best model.
--
-- Tokens and timings only. No prompt, no answer, no garment data. Failed calls
-- are rows too (tokens 0, ok 0) — a bill with no matching rows is the bug.
--
-- PRICE IS NOT STORED. It is computed when read, from PRICES in
-- src/lib/ai/client.ts, so a price change never needs a data migration and a
-- wrong price is fixed in one place. An unknown model reads "?", never $0.
CREATE TABLE model_calls (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id         TEXT NOT NULL,
  feature            TEXT NOT NULL,
  model              TEXT NOT NULL,
  input_tokens       INTEGER NOT NULL DEFAULT 0,
  output_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  ms                 INTEGER NOT NULL DEFAULT 0,
  ok                 INTEGER NOT NULL DEFAULT 1,
  created_at         INTEGER NOT NULL
);

CREATE INDEX model_calls_time_idx ON model_calls (created_at, feature);
