-- Who the stylist is dressing.
--
-- The app had been assuming, and the prompt says "dress them" with no idea who
-- they are. Dominik is going to use it himself, not only the primary user, and his
-- answers and hers differ — so these are per ACCOUNT, which is only possible
-- now that accounts exist.
--
-- ON `accounts`, NOT ON `profile`. There is a `profile` table from 001 whose
-- own comment says "free text the stylist always sees". That comment has never
-- been true: nothing in src/lib/ai or src/app references the table, no screen
-- writes it, and it holds zero rows. It is scaffolding that was never wired up,
-- and it is single-row — `id` is always 'me' — which is exactly the shape the
-- account port spent a day removing. Resurrecting it would mean giving it an
-- account_id and a migration to move rows that do not exist. `accounts` is
-- already the per-person row every session reads. The dead table is left alone
-- rather than dropped, because dropping it is a separate decision from this one.

-- 'men' | 'women'. NULL only for the accounts that predate this column.
--
-- No default and no third value. Menswear and womenswear are different design
-- vocabularies — proportion, silhouette, what reads formal, what a blazer is
-- doing — and a stylist that hedges between them gives worse advice to
-- everyone. "There's clearly styles that are womenly and clearly styles that
-- are men. We're just going to go for the basic general."
--
-- Nullable in SQL because 'main' and 'test' exist and nobody can answer for
-- them; signup requires it, and an account without an answer simply does not
-- get the line in the prompt. Defaulting it would be worse than asking: a
-- wrong answer nobody was shown is indistinguishable from a right one.
ALTER TABLE accounts ADD COLUMN style_for TEXT;

-- A HINT, not a rule. "You can write something in there... I like preppy
-- things, kind of like a system prompt."
ALTER TABLE accounts ADD COLUMN about_me TEXT;

-- The things she does not want, ONE PER ROW.
--
-- A TABLE RATHER THAN A SECOND TEXT COLUMN, because they are added one at a
-- time and are read one at a time: "they're free form, but they're like added
-- one by one". A paragraph would blend them into each other and into `about_me`
-- — and that blending is the exact failure this feature has to avoid, because
-- these are CONSTRAINTS where about_me is a steer. "About me is more of a
-- suggestion, where things I don't like, the model should take into deep
-- consideration." Two different kinds of instruction need two different blocks
-- in the prompt, and two blocks need two sources.
--
-- Short, and deliberately so. Owning a garment already implies liking it, which
-- is why this list is needed at all and why a long one means the closet is
-- wrong rather than the prompt.
CREATE TABLE dislikes (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  -- "Green and blue together" — free text, because the useful ones are not
  -- drawn from any vocabulary we could write down in advance.
  text       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX dislikes_account_idx ON dislikes(account_id, created_at);
