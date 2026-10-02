-- The outfits beta is a SWITCH, per account (2 Oct).
--
-- Dominik, on the "Beta ›" link it shipped with: "The beta should be a switch
-- like it was before." Same shape as the stylist's old "New stylist (beta)"
-- switch: self-serve, saved on tap, off by default, and switching back loses
-- nothing because both pages read the same outfits and suitcases.
ALTER TABLE accounts ADD COLUMN outfits_beta INTEGER NOT NULL DEFAULT 0;
