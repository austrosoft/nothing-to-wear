-- Days in a suitcase, and the new Outfits view on for everyone (26 Dec).
--
-- A look in a suitcase can carry the DAY it is for ("Fri 1 Jan: this one").
-- On the membership row, not on the outfit: the same look can be Friday in one
-- suitcase and unplanned in another, and taking it out of the suitcase takes
-- its day along. A calendar date as text, YYYY-MM-DD, like `wears.worn_on` and
-- for the same reason: a day has no timezone. NULL is "no day yet", which is
-- every row that exists today.
ALTER TABLE suitcase_outfits ADD COLUMN planned_date TEXT;

-- Suitcases only show in the new Outfits view (024), which was off by default,
-- so a trip got planned without anybody finding them. Dominik: on, for
-- everyone. The switch stays, so an account can still go back. The column
-- DEFAULT stays 0 because SQLite cannot alter it without rebuilding the table;
-- signup writes 1 itself, as it does for the stylist (020).
UPDATE accounts SET outfits_beta = 1;
