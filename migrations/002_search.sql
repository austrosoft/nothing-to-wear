-- Full-text search over items.
--
-- A plain (self-contained) fts5 table rather than an external-content one:
-- deleting by item_id and re-inserting is a two-line sync, whereas
-- contentless tables require the previous row text to delete a row. The
-- duplicated text is negligible for a personal wardrobe.
--
-- `body` concatenates everything worth matching on — name, brand, category,
-- colours, material, pattern, notes and the AI style description — so a search
-- for "blue blouse" or "linen" hits regardless of which field held the word.

CREATE VIRTUAL TABLE items_fts USING fts5 (
  item_id UNINDEXED,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);
