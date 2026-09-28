-- An alpha stylist that cannot ruin the existing one.
--
-- Dominik, 28 Sep: "I want to have a way to do alpha tests that don't ruin
-- existing experience. eg maybe a switch in the stylist to switch to the new
-- alpha version?"
--
--   alpha_access     0 | 1. Granted per account by the OWNER on /admin, never
--                    by the account itself. 0 means no switch is rendered at
--                    all: nobody else ever learns there is an alpha.
--   stylist_version  'classic' | 'alpha'. The account's own choice, and only
--                    honoured while alpha_access is 1 — revoking access puts
--                    an account back on classic without touching this column
--                    having to be remembered.
ALTER TABLE accounts ADD COLUMN alpha_access INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN stylist_version TEXT NOT NULL DEFAULT 'classic';
