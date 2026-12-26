-- Wrong categories (find-01, 26 Dec). A sandal filed under Accessories is not
-- in Shoes, so in the builder it is a piece she does not own.
--
-- category_from     what the MODEL called it, when the name plainly said
--                   otherwise and the app moved it as the label landed. NULL
--                   means the app never moved it. It is what makes the move
--                   visible and undoable. The model's own answer is also kept
--                   untouched in item_analyses.
-- category_settled  1 once a PERSON has decided the category: undid the move,
--                   took or refused a suggestion, or picked one in the form.
--                   The app never moves or questions a settled garment again.
ALTER TABLE items ADD COLUMN category_from TEXT;
ALTER TABLE items ADD COLUMN category_settled INTEGER NOT NULL DEFAULT 0;
