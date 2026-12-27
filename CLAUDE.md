# Nothing to Wear

Personal wardrobe app. Three pillars:

1. **Closet** — catalogue every garment you own from photos, labelled by AI, corrected by you.
2. **Stylist** — describe a vibe or occasion ("I want to feel cute", "formal but not stuffy"), the AI assembles outfits from what you actually own.
3. **Mix & match** — search your closet, drop items into slots by hand, see the outfit board.

Local-first: SQLite on disk, images on disk, no cloud dependency except the Claude API.

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript, Tailwind v4
- SQLite via `@libsql/client` + Drizzle ORM (typed queries only — see migrations below)
- Claude API via `@anthropic-ai/sdk` for vision tagging and outfit reasoning
- `sharp` for thumbnails

## Layout

```
migrations/NNN_name.sql   Hand-written SQL. Source of truth for the schema.
scripts/dev-lan.mjs       Dev server on 0.0.0.0 + LAN URL + QR code for phone.
data/clother.db           SQLite file (gitignored).
data/uploads/             Original images + derived thumbs (gitignored).
src/lib/db/schema.ts      Drizzle table defs. MUST mirror migrations/.
src/lib/db/index.ts       Client + auto-migrate on first import.
src/lib/storage/images.ts Save/read/serve images and thumbnails.
src/lib/ai/               Claude client, prompts, structured schemas.
src/lib/taxonomy.ts       Categories, seasons, formality, slots. Single source of truth.
src/app/api/              Route handlers.
src/components/           Shared UI.
```

## Rules

**Migrations are the schema.** To change the schema, add a new `migrations/NNN_*.sql`
file and update `src/lib/db/schema.ts` to match. Never edit an applied migration.
Migrations run automatically on first DB access and are tracked in `_migrations`.

**Taxonomy lives in `src/lib/taxonomy.ts`.** Categories, seasons, formality levels,
patterns and outfit slots are defined once there and imported everywhere — UI filters,
AI prompts, and validation all read from it. Do not hardcode these lists anywhere else.

**Claude calls go through `src/lib/ai/client.ts`.** It owns model selection
(`CLOTHER_MODEL`, default `claude-opus-5-6`) and key resolution. Use
`client.messages.parse()` with `zodOutputFormat` for anything structured — never
parse JSON out of free text.

**`src/lib/ai/label-eval.ts` compares labelling models on real corrections.** It
runs once per run id, on the server that holds the photos, when
`CLOTHER_LABEL_EVAL` is set, and stops at $1. Only counts reach the log, never a
garment. Read "corrected" and "left alone" separately: a field she left alone
still holds the first model's answer, so that half favours Claude.

**There is one stylist, and the model is not the lever.** It is
`src/lib/ai/stylist-alpha.ts` behind `/api/stylist-alpha`, drawn by
`components/stylist-alpha/`. `src/lib/ai/stylist.ts` is its shared half — the
catalogue line, candidate selection, the profile and wear-note blocks and
`validateOutfits` — and holds no prompt and makes no call. The classic
stylist (`StylistWorkbench`, `/api/style`, `depths.ts`) is deleted: "you can
remove the old thing. We don't need that in the code base anymore."

The lesson classic measured still sets the shape: Opus at high effort writing
three outfits was 18.9s; the same model at low effort writing ONE was 3.1s —
output tokens went 1360 to 190 and took the wait with them. The size of the
ask and the effort are the levers, not the model.

- `stylist-alpha-types.ts` is **client-safe** — the screen needs the names, and
  `stylist-alpha.ts` pulls in the database and the SDK.
- **The stylist does not hang off `CLOTHER_MODEL`.** It runs on `QUICK_MODEL`
  (in `stylist.ts`). `CLOTHER_MODEL` is the default for photo tagging; sharing
  it means the next person who sets it to save money on bulk labelling silently
  changes the stylist too. Sonnet over Haiku was a choice about voice, not
  speed — Haiku is faster and cheaper and names every look "Effortlessly put
  together".
- **`shortfall` lets it decline, and the bar is "not appropriate", never "not
  ideal".** One nullable sentence on the whole answer — not per outfit, because
  it is about the closet against the request, and because an answer with NO
  outfit has to be able to carry it. A small closet is not a shortfall; a closet
  with nothing casual in it, asked to dress someone for the sofa, is. It may
  come WITH the closest thing she owns, and that middle case is the common one
  for a half-catalogued wardrobe. It replaced the per-outfit `confidence`
  score, which only ever drew an 11px "A stretch" chip: a number nobody sees is
  a worse answer than a sentence saying what is missing.

  The failure mode of this feature is not that it stays silent, it is that it
  fires on requests a full closet serves fine. The bar belongs in the prompt and
  the check belongs in an eval over closet sizes — at 48 garments nothing should
  fire.
- **A combination is never shown twice in a session, and the GUARANTEE IS IN
  CODE.** "It keeps suggesting the same thing... And of course, if we run out
  of things, that's fine. Like the same combination should not appear twice."

  The prompt names what has been shown and the server checks the answer: a
  returned repeat is dropped and the call retried, up to `RETRIES`. "Do not
  repeat these" as a prompt rule alone is the shape of instruction the
  shortfall bench measured the model ignoring — and here a repeat IS the
  complaint, so he spots the failure instantly. The prompt saves the retry most
  of the time; the filter is what makes it true.

  **A combination is the SET, not a garment** (`lookSignature`). The same
  trousers with a different top is a different outfit and is where variety
  comes from in a fifteen-piece closet; excluding used garments would empty it
  in three taps.

  **Scoped to the session — one brief — not to the account.** A combination
  that was right for "something warm" is a fine answer to "smart casual".

  Out of combinations, the offer goes away and the reason takes its place. A
  button that silently does nothing is this feature's failure mode.
- **The `name` field needs its own instruction, and low effort is why.**
  Classic's quick path shipped "Wrap Dress Cute Day" and "Easy Elegance"
  against deep's "Olive Silk, Dark Leather" — with the same model it had been
  benchmarked on. The description was "short evocative name, max 5 words", and
  a prompt that says spend no effort weighing things spends none on the name
  either. Raising the effort did not fix it; describing the field did, for
  free, and the stylist carries that description. Anything else that reads flat
  is a description to sharpen before it is a model to change.
- Whatever it costs is on the button before it is tapped, and the numbers round
  UP (`estimateSeconds`, the measured 75th percentile): classic's quick benched
  3.1s and measured 4.0s live, deep benched 18.9s and measured 16.5s. An
  optimistic number is the one that makes the app feel slow.
- **The actions on a result sit ABOVE THE LOOK, not below it.** Learned on
  classic's result screen: "Move options up. They're very hidden." As
  full-width rows under the outfit they were off the bottom of a 932px screen;
  moving those rows up as they were hid the ANSWER instead. Compact chips
  solved both. Wrapped, not scrolled — a closed set, so every option has to be
  on screen.

- **The prompt says what outerwear is FOR, and that is what stops the blazer.**
  A seven-garment closet returned blazer + graphic tee + jeans for both
  "something fun" and "something colorful", because the old rule — "add nothing
  unless it earns its place" — never said what earns it. Measured across six
  requests by three repeats: unclipping descriptions took a casual blazer from
  4/12 to 3/12, the outerwear rule took it to 0/12, and the meeting guardrail
  held at 3/3 in every arm. A fix that stops the blazer at a meeting is worse
  than the bug.
- **Temperature requests sort on the warmth numbers, and a warmth `shortfall`
  requires having used the warmest thing.** Asked for "warm, it is cold
  outside" the stylist picked a `w2` tee over the `w3` sweatshirt — the warmest
  top in the closet — and then apologised that the closet held no heavy knit.
  Telling her the closet is lacking while ignoring the thing that would have
  helped is worse than either half alone.
- **When a field misbehaves, fix the FIELD'S description before adding a prompt
  rule.** Four things went wrong with the stylist's output in one day. Flat
  outfit names, names containing garments that were not in the look, and
  `shortfall` pivoting to a different request were all fixed by rewriting that
  field's `.describe()`; only the outerwear question — which is about what an
  outfit IS, not about how one field reads — was won by a rule in the prompt
  body. Two prompt rules aimed at the pivot did nothing at all.

  And the counter-lesson, measured: adding a description to `rationale` telling
  it to stay in the request's words made the substitution WORSE, 4/8 to 6/8.
  Instructing a field to discuss the gap invites it to name what is on the
  other side of the gap. More prose about prose is not the next step when prose
  about prose has stopped working.
- **`shortfall` names the gap and STOPS.** Asked for "seductive" it answered
  "there's nothing overtly seductive like a slip dress or heels here, so this
  leans on the blazer's rock-and-roll edge instead". He is fine with it saying
  the closet falls short; he objects to it then answering a different request.
  The field's description forbids describing the substitute and forbids the word
  "instead" — measured 3/8 down to 0/8. The rationale still pivots in 3 of 8 and
  that is unsolved; do not claim otherwise.
- **A look is never named after a garment it does not contain.** "Navy
  Sweatshirt, Grey Denim" on a look of white tee, blazer, jeans and Converse.
  That is not the flat-name problem the name description already fixes, it is a
  wrong name, and it is in the description too. Deliberately NOT a validation
  check: names are built from colours and materials, so any substring match
  against catalogue garments flags "Olive Silk, Dark Leather" the moment a
  garment called "olive silk shirt" exists in another slot.
- **`fit` IS ON THE CATALOGUE LINE, and it was not for a long time.** The
  vision pass writes `items.fit` on every photo, the column stores it and the
  repo carries it — and `serialiseItem`, the only thing the stylist ever reads
  about a garment, left it out. So the app asked a model to judge silhouette,
  kept the answer, and then assembled outfits blind to it. That is the
  `style_for` trap one row over: a field that influences nothing is worse than
  no field, because everyone assumes it works.

  Silhouette is also the half of "do these go together" that colour and
  formality cannot carry — oversized over relaxed is a different outfit from
  slim over slim in the same colours at the same formality.

  An unset fit reads "unstated", never a guess. Most garments predate the
  field, and defaulting them to "regular" would be the model reading OUR
  default back as her wardrobe.

  **The vocabulary is PER CATEGORY, and he dictated it.** `FITS` was seven
  category-blind words, so a bootcut jean and a flowy skirt both came out
  "relaxed" — and the form asked for the fit of a necklace. "Anything for pants
  should be skinny, slim, straight, boot cut, baggy... And for t-shirts...
  slim, normal, oversized."

  - `CATEGORY_FITS` in `taxonomy.ts` is the map, and an EMPTY LIST means the
    control does not render at all. Shoes, bags, jewelry, accessories and
    underwear get no fit — **that half is as much of the point as the new
    words**. Categories he did not name keep the original seven: narrowing a
    vocabulary nobody asked about hides real choices for nothing.
  - **`FITS` only ever grows.** The four new values are appended and the
    original seven are untouched, so no label already written to a garment
    becomes invalid. Storage stays one flat column.
  - **"Normal" is a LABEL on the stored value `regular`.** He said normal;
    adding a second value meaning the same thing would put two
    indistinguishable options in one dropdown and split the data behind them.
  - **A garment's CURRENT fit is always offered, even when its category no
    longer lists it.** `fitOptions()` appends it. Without that, a top stored as
    "flowy" opens on a form offering slim/normal/oversized, matches nothing and
    saves back blank — a vocabulary change silently wiping a field she filled
    in. A taxonomy edit must never edit garments as a side-effect.
  - **Changing a garment to a fit-less category CLEARS its fit**, rather than
    leaving a value behind that no screen can show or correct and that still
    reaches the stylist's catalogue line.
  - **The gate is enforced where an analysis becomes a garment**, not only in
    the prompt. `fitForCategory()` runs at both `applyAnalysis` sites, because
    "use this vocabulary" is the shape of prompt instruction the shortfall
    bench measured the model ignoring — and a "slim" bracelet would have no
    control to correct it with.

  **The sweater half of this request was already built, and adding a field for
  it would have been the `style_for` trap again.** He also asked for
  thin/normal/thick/very thick on sweaters. That is `warmth`, which exists end
  to end — see the scale below.

```bash
npx tsx testing/fit-vocabulary.mjs   # the removals and the legacy value, not the happy path
```

  Its teeth are the legacy case and the "only grows" check. The UI half is
  verified by hand and has a trap worth knowing: the fit control is inside a
  fold, so "no fit select on a necklace" passes against a fold that is merely
  CLOSED. Count `pattern` and `status` in the same breath — they share the
  fold, so fit=0 with pattern=1 is the gate working and fit=0 with pattern=0 is
  a measurement of nothing.

- **The warmth scale is ONE table, and it does not change axis halfway up.**
There were two label sets for this one field and both rendered on the same
control: the buttons read Airy/Light/Mid/Warm/Heavy from a list hand-written in
`ItemForm`, the hint underneath read Very light/Light/Medium/Warm/Very warm
from `taxonomy.ts`. Nothing could keep them in sync because nothing knew the
other existed.

The duplication was the visible half. Underneath it, **both sets changed axis at
step 4** — Airy/Light/Mid and Very light/Light/Medium are WEIGHT; "Warm" and
"Very warm" are TEMPERATURE. That is why neither read cleanly. The garment trade
sizes knits by weight, so the scale is weight all the way up: Ultralight,
Lightweight, Midweight, Heavyweight, Thermal.

- **`WARMTH_SCALE` is the table; everything else is derived from it.**
  `WARMTH_LABELS` (the hint), `WARMTH_STEPS` (the buttons) and
  `warmthForPrompt()` all come off it, so a future edit cannot desync them.
  `short` lives beside `label` in `taxonomy.ts` rather than in a component —
  writing it in the component is exactly how this diverged.
- **The gloss is not decoration, and dropping it would regress a measured fix.**
  These labels are the vocabulary in the stylist's catalogue line and in BOTH
  system prompts. "Temperature requests sort on the warmth numbers" was won
  after the stylist picked a `w2` tee over a `w3` sweatshirt for "warm, it is
  cold outside" — and five weight words contain no temperature term at all. So
  a person reads `Heavyweight` and the model is told `w4 heavyweight (warm)`.
  The test asserts every step keeps a temperature term.
- **Labelling only. Stored values stay 1-5 integers**, no migration, and nothing
  loses the setting it has.
- **The buttons are measured, not counted.** Five full words do not fit a fifth
  of 430px; the short forms do, verified by reading `scrollWidth` against
  `clientWidth` on the rendered control rather than by guessing at character
  counts.

**WARMTH IS NOT HIDDEN ON THE ADD SCREEN, and a report saying so was wrong.**
It looked like `mode="quick"` folded it into "More details" on `/add`. Since
capture-first a photo goes straight to `saved`, so that branch only renders when
`/api/capture` itself FAILS — the everyday screen for setting warmth is
`/closet/[id]`, which is `mode="full"`, where it has always sat in the main
flow above the fold. Checking a branch exists is not checking a person reaches
it; drive the screen.

```bash
npx tsx testing/warmth-scale.mjs   # one table, and the gloss the stylist needs
```

**Warmth is asked about PER CATEGORY too, and the gate is not symmetric with
`fit`.** "Jeans get warmth that doesn't make sense." Ultra/Light/Mid/Heavy/
Thermal is a knit-weight scale and it reads as nonsense on denim, on shoes and
on a handbag — the fit-on-a-necklace bug one field over, written with the fit
table open. Warmth is offered on `top`, `outerwear`, `dress`, `activewear`,
`sleepwear` and `accessory`; not on `bottom`, `shoes`, `bag`, `jewelry`,
`swimwear`, `underwear` or `other`. `accessory` keeps it because a scarf is a
garment whose entire purpose is warmth.

**`CATEGORY_WARMTH` gates the FORM ONLY, and `warmth INTEGER NOT NULL DEFAULT
3` is why.** `fit` is nullable, so not asking stores nothing and the stylist
reads "unstated". Warmth cannot be absent: every row has one. Gate the tagging
prompt as well and every pair of jeans arrives carrying a 3 that
`serialiseItem` hands the stylist as "midweight (moderately warm)" —
indistinguishable from a real answer, and uncorrectable because the control is
now hidden. So the vision pass still reads warmth on every garment and the
stylist still uses it: a value read off the photo beats a column default, and
bottoms carry real signal for "warm, it is cold outside" — denim shorts against
lined winter jeans.

The cost, stated rather than hidden: a bottom's warmth is no longer correctable
from the form. That is the trade taken — an uncorrectable photo-read value on a
field she was never going to set, against a fake 3 on every pair of trousers in
the closet. **If `warmth` ever becomes nullable, this asymmetry should go**, and
the test asserts the column is still `NOT NULL DEFAULT 3` so that the day it
changes, something says so.

```bash
npx tsx testing/warmth-gate.mjs   # the gate, and the two things it must NOT gate
```

**The catalogue's description budget is spread, not per garment.** It was a
  flat 260 characters each, which is right at 120 garments and was the bug at
  seven: every description is longer than that, so every line was cut, and a
  blazer's "lifts plain jeans and a white tee as easily as it sharpens a slip
  dress or tailored trousers" reached the model as "so it lifts plain j". That
  does not lose advice, it INVERTS it — only the half recommending jeans
  survived, and the stylist then put the blazer with jeans in every look. It
  read as a lazy model and was a truncation. `descriptionAllowance()` divides a
  30k budget across the catalogue and floors at the old 260, so the ceiling does
  not move; `clip` now ends at a sentence, or at worst a word, never inside one.

```bash
node testing/catalogue-budget.mjs   # descriptions survive whole, and the old clip still inverts
```

**Finding a garment is `src/lib/items/search.ts`, and it runs in the browser**
(find-01, 26 Dec, from the first field report on a closet of 200+). Client-safe
and shared by the picker, the closet page, `/api/items?q=` and the stylist's
See all. It replaced SQLite full-text search, which only matched the start of a
word: "dresses" found no dress and "jumper" no sweater.

- **The picker loads the WHOLE closet once per opening.** It used to ask for the
  newest 120 and then filter to the slot, so older garments could not be
  browsed to at all. Never put a limit back on it.
- **Three passes: facts, then styling prose, then spelling.** Prose talks about
  OTHER clothes ("lifts plain jeans"), so it only answers when the facts do not.
  A respelling is announced ("Closest:"). A known garment word is never a typo
  of another one: "skirt" must not find a shirt.
- **No empty list without a way out**: the slot the matches are in, "Show all",
  or clearing the filter. A search or colour ends with the sheet, season and
  work stay; a search with nothing in the next slot is dropped on the switch.
- Synonyms are one table in `items/words.ts`. The 002 index is still written but
  nothing reads it.
- **One Filter button** (`ItemFilterPanel`, `items/filter.ts`): colour, season,
  work or not. No occasion: garments do not carry one. A garment with no season
  passes a season filter.

**A name that contradicts its category wins, once, and she can undo it**
(`items/category-check.ts`, migration 029). "Black sandals" filed under
Accessories is missing from Shoes. The guard runs where a label becomes a
garment (`applyLabel`, `applyToUnedited`), moves only what is plain, and keeps
the model's category in `category_from` for the Undo. Anything doubtful is a
question on the garment's page and its review card. Either answer sets
`category_settled` and it is never raised again. Cardigans, vests and
overshirts are never judged: those are layers. Existing garments are not moved;
`slotsForItem` offers a misfiled one in both slots until somebody answers.

```bash
npx tsx testing/find.mts             # search, categories, filter: no server
npx tsx testing/category-guard.mts   # the move, the undo, and that it stays undone
node testing/find-flow.mjs           # the phone, with 130 garments and the oldest wanted
```

**Images are content-addressed.** `saveImage()` returns a row id; serve via
`/api/images/[id]?v=thumb|full|card|detail`. Never write into `public/` and
never put image bytes in the database.

**Never put `?v=cutout` in an `<img>`.** A cutout is a PNG at the full
resolution of the source photo — right as the source the other renditions are
derived from, and for a future try-on renderer or an export, and wrong in the
UI. There are three cut sizes, and they come from measuring the boxes on the target
phone at devicePixelRatio 3 rather than from round numbers: `chip` (192px) for
boxes up to 64px, `card` (560px) for the closet cell — `px-4` gutter and
`grid-cols-2 gap-3` make that (430-32-12)/2 = 193px, less `p-1.5` — and
`detail` (1280px) for a full-bleed image. A single size cannot serve all three:
560 into a 56px chip is three times what that box can show, and 360 into the
grid cell is two thirds of what it needs and looks soft.
This is not a micro-optimisation: the closet was loading a multi-megabyte PNG
per cell into a 140px box, and one page was doing it into a 56px box. The bytes
were the smaller half — decoding a 3024x4032 PNG costs the phone's main thread
tens of milliseconds *per image*, which is what "the buttons are laggy" turned
out to mean. `scripts/perf.mjs` fails on any image more than 2x, or less than
0.9x, the size it is actually painted at — both directions are defects, and it
accounts for `object-fit`, because a portrait garment letterboxed in a square
cell paints far narrower than its box and a naive check calls it soft.

**Mind the client/server module boundary.** `src/lib/storage/images.ts`,
`src/lib/db/`, `src/lib/ai/` and `src/lib/vision/` import `sharp`, `node:fs` and
the database. A `"use client"` component that imports any of them — directly or
through a component it renders — fails the build with `Can't resolve 'fs'`.
Client-safe helpers live in their own module: import `imageUrl` from
`@/lib/images/url`, not from `@/lib/storage/images`.
`tsc` and `eslint` both pass on this mistake; only `next build` catches it,
which is why `npm run check` runs it.

Beware the false positive: running `next build` while a `next start` or
`next dev` server is reading the same `.next` directory produces this exact
error — a `Module not found: Can't resolve 'fs'` with an import trace through a
`"use client"` component that does not actually import it. Before believing
such a trace, read the named file: if its imports are clean, stop every server,
`rm -rf .next`, and build again. Chasing a phantom boundary violation costs
more than the rebuild does.

**Accounts: one account is one closet, and everything fails closed.**
Other people use this now, which changed what "account" means — it was a
preference naming one of two hardcoded closets, with one shared password on the
front door. See `ACCOUNTS.md` for the plan and the decisions behind it.

- **`currentAccountId()` is the boundary, not the middleware.** It throws
  `UnauthorizedError` when no session resolves, and every repository read
  already calls it — so isolation is a property of the path the data takes
  rather than a checklist of routes somebody will miss an entry in. It used to
  fall back to `main`, the owner's closet, whenever a cookie was missing. With
  strangers in the database that same line shows one person another's wardrobe.
- **Middleware is the front door, not the lock.** It runs on the Edge runtime,
  which has no `node:crypto` and no database, so it can only ask whether a
  session cookie exists and redirect those without one. A forged cookie gets
  past it and then finds nothing. Anything middleware imports must be
  Edge-safe: the cookie's name lives in `lib/session-cookie.ts`, which imports
  NOTHING, because importing `lib/auth.ts` there breaks every route in the app
  with "Native module not found: node:crypto" — including the login page you
  would need to fix it.
- **Outside a request, `CLOTHER_ACCOUNT` names the closet, and only outside
  one.** `cookies()` throws when there is no request, which is exactly how a
  script is told from a browser. That distinction is load-bearing: if the env
  fallback were reachable from a signed-out request, a server variable would
  become a way to read any closet. Scripts that write must set it — `smoke`,
  `recut` and `guard:cutout` do, in package.json.
- **Passwords are scrypt from `node:crypto`**, salt and parameters stored
  inline. Never a fast digest: a leaked table of SHA-256 passwords is a leaked
  table of passwords. Session tokens are stored hashed for the same reason a
  stolen database must not be a stolen set of live logins. Login verifies a hash
  even when no account matched, so the timing does not answer the question the
  wording refuses to.
- **The owner's password never enters the repository.**
  `scripts/seed-account.ts` reads it from the environment and writes only the
  hash. Run again, it resets — which is also the answer to "I forgot mine"
  until there is a reset flow.
- **Images are owned.** `/api/images/[id]` checks before it reads a byte, and
  404s for someone else's id as well as for one that does not exist — a 403
  would confirm the id is real. `saveImage()` dedupes by hash WITHIN an account:
  matching across accounts meant two people who own the same white tee shared a
  row, so one person's garment pointed at another person's photo.

- **Your name and email are editable, and changing them KEEPS your sessions.**
  Nothing could change either — the owner's account was made by a bootstrap
  rather than by the signup form, so one wrong email was a thing only a
  database could fix, exactly the gap the password had. The email is the login
  identifier, so moving it asks for the password; but it is a person updating
  their details, not the "somebody else has my password" signal, and signing
  her phone out over housekeeping would be a punishment. That contrast with
  the password change is asserted, in both directions.
- **A duplicate-email catch must use `isUniqueConstraintError`, never a regex
  on `err.message`.** Drizzle wraps the driver error: the message reads
  "Failed query: insert into accounts...", with the word UNIQUE nowhere in it.
  Signup had that regex and the sentence was simply unreachable — a
  simultaneous signup got a generic failure instead of "that email already has
  a closet". The helper walks the `cause` chain, which is the only place the
  code lives. Found by a test of the account-details route, which had the same
  shape.
- **A failure must be visible from where the person LANDS after the action.**
  For a form that redirects, that is the top of the page; for an in-place
  control, beside the control. This screen had one `{error && …}` and it sat
  inside the PASSWORD form, while `/api/account` redirected its failures to the
  same `?error=` — so the sentence explaining why an email would not save
  rendered under a different heading, past the stylist settings, off the bottom
  of a 430x932 screen. "I had no clue why it wasn't working. It just wasn't
  doing shit. Like it should be clear."

  Inline-above-each-button would not have fixed it: these forms answer 303, so
  the browser reloads scrolled to the top. A banner where the page lands is the
  only placement that serves both forms, and it NAMES THE ACTION — two forms
  share this page, so "that is not your password" could belong to either.

  **One `?error=` for two forms is the bug underneath the bug.** Each carries
  its own key (`failed=details` | `password` | `settings`), or a password
  failure surfaces on the details form even when the placement is right.

  **A rejected save must not throw away what was typed.** `defaultValue` reads
  the database, so a failed email change silently restored the old address and
  he retyped it without learning what was wrong. The name and email ride back
  in the query string; the password never does.

  A test that asserts the redirect and the database row passes against a page
  that renders the error off-screen. Assert the banner is visible and inside
  the viewport.
- **Changing a password kills every session, including the one doing it** —
  which then gets a fresh one. Someone changes a password because they think
  another person has it, so leaving that person signed in is the one outcome it
  must not produce; "all of them" is a rule with nothing to get wrong, where an
  exception for the current browser is. The current password is required even
  though the session already proves identity: a session is a browser somebody
  left unlocked, a password is the person.

- **A forgotten password is recoverable ONLY from Railway, and that is a
  stopgap.** "I screwed something up and the primary user can't log in anymore." An
  account with a live hash and a forgotten password was unrecoverable through
  the app: there is no forgot-password flow, and `bootstrapOwner` only ever
  fills a BLANK.

  `CLOTHER_RESET_ACCOUNT` (an email or an account id) plus
  `CLOTHER_RESET_PASSWORD` and/or `CLOTHER_RESET_EMAIL` fix that account once
  at boot. Remove them afterwards.

  **The ADDRESS is there because that is what actually broke.** The first
  version reset a password only, and the lockout it was written for was not a
  password: "I think I mistyped your email." He changed the primary user's address,
  typed it wrong, the app took it, and the account's only handle became a
  string nobody could read. A password-only break-glass fixes nothing when you
  cannot name the account — so it takes an account ID too, which is the one
  handle a typo cannot take away.

  **An address already in use is refused rather than crashed into.**
  `accounts.email` is UNIQUE and this runs INSIDE the boot path, so the update
  would throw where nothing catches it and the app would not start. That is a
  worse outcome than an account still being lost, and trying his own address
  while correcting a typo is an obvious thing to do.

  **Correcting an address does not end sessions; resetting a password does.**
  The same distinction `/api/account` already draws — housekeeping is not a
  credential in doubt, and signing her phone out over a typo is a punishment.

  **It is a SEPARATE function from `bootstrapOwner` because it inverts that
  one's central rule.** "Never overwrite" is exactly what makes it safe to
  leave `CLOTHER_OWNER_*` configured for ever; folding an override into it
  would destroy that property quietly. The two look alike and do opposite
  things — do not merge them, and `testing/password-reset.mjs` asserts
  `bootstrapOwner` still refuses.

  **An environment variable rather than an endpoint.** It needs Railway
  access, which is the strongest credential in this system and already his
  alone — anyone holding it can deploy arbitrary code, so this widens nothing
  — and it leaves no route to find, rate-limit or forget about.

  **A typo must be LOUD.** An unmatched account is the likely failure and the
  one with no safety net: silence looks exactly like success, and he would
  delete the variables believing it had worked while she is still locked out.

  **It nags on every boot while the variables are set.** The real hazard is
  forgetting them: left in place, a deploy after she picks her own password
  puts this one back, and she has no idea why. A boot where the password
  already matches is a no-op, so the nag is what limits the window.

  Sessions for that account die with the reset, the same rule `/api/password`
  lives by — and in practice nobody loses anything, since an account that
  cannot log in has no live session.

  **Before reaching for it, two things cost nothing.** The login limiter is
  keyed `login:${email}` at ten per fifteen minutes, so repeated attempts lock
  someone out whatever they type — and that bucket is in-process, so any
  deploy clears it. And if the address was changed recently, they may be
  typing the old one.

  **This is not the forgot-password flow.** That is the owner's reset link
  (reset-01, below); this stays for the case it cannot serve — the owner
  locked out himself.

```bash
node testing/password-reset.mjs   # the refusals, not the happy path
```

- **There is an owner's console at `/admin`, and it is the most dangerous
  surface in the app.** "You need a way to be able to get in and at least find
  who the accounts are. Like, we have no manage back-end management platform?
  That's insane." He had mistyped the primary user's address and nothing could read it
  back.

  **The owner is named OUTSIDE the database.** `lib/owner.ts` compares the
  session's account against `CLOTHER_OWNER_ACCOUNT`, so admin is not a column,
  not a flag and not grantable — there is no row anybody can write, through a
  signup or a restored backup, that makes an account an admin. **Unset means
  NOBODY**, the same fail-closed shape as `signupOpen()`.

  That variable now has a SECOND JOB. It was on the list of dead ones to
  delete once the owner had a password; deleting it now silently removes the
  console instead.

  **404, never 403** — a 403 tells a stranger the console is real and that
  they are one account away from it. **The page must call `notFound()`**, not
  throw: a Server Component that throws `NotFoundError` renders a 500, which
  is the worst of the three, because it confirms the route exists AND makes
  the app look broken. Measured — it answered 500 to a signed-in stranger
  until that line existed.

  **Every action route is gated on its own.** A page gate protects a page;
  these are POST endpoints anybody can call directly, and "the UI does not
  show the button" has never stopped anyone.

  **Addresses and counts, never wardrobes, and NO DELETE.** He is the owner,
  not an audience, and not building it is far easier than taking it away.
  Deleting an account takes its photos and its analyses, which does not belong
  one tap from a list on a phone.

  **The account id is rendered verbatim, in monospace.** Ids are
  case-sensitive and `CLOTHER_RESET_ACCOUNT` matches one exactly, so an
  `uppercase` label class turned `AbCdEfGhIjKl` into a string that silently
  matches nothing — and the break-glass would then report "does not match any
  account" about an id copied off this very screen. Caught by looking at the
  rendered page; no assertion would have seen it.

  **It does not replace the `CLOTHER_RESET_*` break-glass and must not.** The
  console needs a working owner session, and the case it cannot serve is the
  owner being locked out himself — which is one typo away at all times. Break-
  glass must not depend on being able to log in.

  **A SERVER-RENDERED ROW NEEDS `router.refresh()` AFTER AN ACTION.** Without
  it the address in the row comes from a prop that never updates, so a change
  that landed perfectly left the screen showing the OLD address — reported as
  "I keep typing it but nothing updates". That is worse than a silent failure:
  the app was saying the change had not happened when it had, and the button's
  own disabled test compares against the same stale prop, so it stayed enabled
  and invited another go at a change already made.

  It shipped because every assertion drove the API with `fetch` and then read
  the DATABASE. Nothing tapped the button and then read the SCREEN. The test
  now does both, and both halves are needed: scoped to the page body the check
  passed even with the refresh removed, because the address just typed is
  still sitting in the input field. It reads the ROW'S OWN HEADER.

```bash
node testing/admin.mjs   # a non-owner gets 404 from EVERY route, asserted per route
```

  That file starts its own dev servers, so stop any other one first. Two
  things in it are worth keeping if it is ever rewritten: each boot carries a
  unique `CLOTHER_VERSION` and the poll waits for THAT string, because
  `spawn("npx")` leaves the real `next` process alive when the wrapper is
  killed — the first server survived a "restart", kept the port, and answered
  with no owner configured while every owner assertion failed for reasons
  unrelated to the code. And the page fetches use `redirect: "manual"`, or
  middleware's 307 to `/login` becomes a 200 and "a non-owner gets 200 from
  /admin" reads as a wide-open console.

  **Activity (`lib/activity.ts`) is counts and times, built from existing
  tables, no migration.** Per account: last active, and today / 7-day counts
  of garments added (`items.created_at`), stylist runs (`session.start`),
  looks saved (`outfits.created_at`, every source) and wears logged
  (`wears.created_at`, not `worn_on`); below, the same four per UTC day for 14
  days. Sessions have no last-used column, so "last active" is the latest
  thing the account DID or a sign-in — it undercounts somebody who only
  browses. Two things it must NOT count: `items.updated_at` and `model_calls`,
  which the boot drain writes with nobody there, and migration 020's
  `switch-default` rows, which stamped every classic account at deploy time.

```bash
npx tsx testing/admin-activity.mts   # hand-made rows, no server; and no wardrobe text in the render
```

- **A forgotten password is a ONE-TIME LINK THE OWNER MAKES, and email was
  deliberately not built** (reset-01). Railway blocks SMTP below Pro, and for
  ~5 resets a year he chose a link from `/admin` over a mail provider to set
  up and keep alive. Login's quiet "Forgot password?" opens `/forgot`, which
  is one sentence — ask the person who invited you — and NO FORM: a form that
  collects an address and sends nothing is the silent button this app keeps
  naming.

  - **One tap in the row, shown once.** `POST /api/admin/reset-link`, gated on
    its own (404 for anyone else, like every admin route), returns the link;
    the row shows it with Copy and "Works once, for 1 hour." Tinted, never
    solid — it is not the page's next tap. A reload cannot show it again:
    the server keeps only a hash.
  - **`password_resets` (027) stores SHA-256 of a 32-byte token, never the
    token** — the session-token reasoning. Lookup is equality on the hash,
    which is what makes it timing-safe. A new link deletes the account's
    earlier unused ones.
  - **Single use is ONE UPDATE** (`used_at` set where null and unexpired,
    `RETURNING`), so two taps cannot both set a password. The password is
    validated BEFORE the link is spent — a typo must not burn it. Same rule as
    `/api/password` (`NewPassword` in `auth.ts`), and signup's: 8+, no confirm.
  - **Every session dies, then the browser using the link gets a fresh one**
    and lands on `/closet?reset=1`, which says so in one line.
  - `/reset` checks the link before drawing the form, and expired, used and
    made-up all get one card: "This link has expired or was already used."
    `referrer: no-referrer`, because the token is in the URL.
  - The link's origin is `CLOTHER_PUBLIC_URL`, else `RAILWAY_PUBLIC_DOMAIN`,
    else the Host — never `req.url` (`0.0.0.0:8080`, see the login route).
  - If email is ever wanted: the Gmail API over HTTPS with only the
    `gmail.send` scope works where SMTP does not, and `created_by` already
    allows `'self'`. Not built because he said not to.

```bash
node testing/password-reset-flow.mjs           # 404 for a non-owner, once, an hour, sessions die
node testing/password-reset-flow.mjs --shots   # + coordination/ux/reset-01/
```

- **Signup is invite-gated, and the RATE LIMIT is the security, not the code.**
  It was open to anyone who reached the URL: a stranger got a closet and spent
  his Anthropic credits. His call — "let's gate the sign up... invite code is
  required, and we'll just have one invite code" — one shared code, no
  per-invite tracking, deliberately simple.

  A four-digit code is 10,000 possibilities and falls to a script in minutes
  unless something stops the guessing. The limiter that already existed is
  keyed on `signup:${email}`, so an attacker varying the email gets a fresh
  bucket every request and it constrains code guessing NOT AT ALL. The invite
  check is keyed on the ADDRESS, checked before the email bucket, and only a
  WRONG code spends an attempt — so ten guesses per fifteen minutes puts
  exhausting the space out of reach and nobody who has the code is ever told
  to come back later.

  **The address is the RIGHTMOST `x-forwarded-for` entry.** That header is
  client-controlled: whatever the client sends is prepended to what the proxy
  adds, so keying on the leftmost value hands an attacker a fresh bucket per
  request. Behind exactly one trusted proxy — which is what Railway is — the
  rightmost entry is the one that proxy wrote. Carry `rate-limit.ts`'s own
  caveat with it: in-process, real on one container, silently doubles on two.

  **The gate is read off the raw form, before any other field is validated.**
  It briefly was not, and the bug is instructive: the day `styleFor` became
  required, every request without it got "Pick menswear or womenswear" and
  never reached the invite check at all. A gate a malformed request walks past
  is not a gate.

  **`CLOTHER_INVITE_CODE`, never the source**, and **unset means CLOSED**. The
  signup screen renders a "signups are closed" card rather than a form that
  cannot succeed. `auth.ts` explains at length why the old
  `configuredPassword()` failing open was lethal once strangers could be in
  the database; this is the same shape and gets the same answer.

  A wrong code says "That invite code is not right." plainly. The code is
  shared, so there is nothing to protect by being coy, and a vague error costs
  the primary user a support call when she mistypes it.

```bash
node testing/invite.mjs      # half of it runs with no server: "unset means closed" needs one
```

  Every browser test signs up, so the dev server they drive needs
  `CLOTHER_INVITE_CODE=test-invite` — each file's header says so.

- **The stylist is told WHO it is dressing, and three fields say so.** The app
  had been assuming its user was a woman — the prompt said "dress them" with
  no idea who they were. They are per ACCOUNT, which is only possible now that
  accounts exist, because his answers and hers differ.

  - `accounts.style_for` is `men` | `women`, **required at signup, no default,
    no third value**. Menswear and womenswear are different design
    vocabularies — proportion, silhouette, what reads formal, what a layer is
    doing — and a stylist that hedges gives worse advice to everyone. Asked at
    registration rather than in settings, because it changes every suggestion
    from the first request and asking later means the first answers were
    wrong. Nothing is preselected: a value nobody looked at is
    indistinguishable from a wrong one. Null only on accounts older than
    migration 012, and a null omits the line rather than guessing.
  - `accounts.about_me` is a STEER. "I like preppy things, kind of like a
    system prompt."
  - The `dislikes` table is CONSTRAINTS, one per row, "added one by one".

  **The difference between the last two is the feature, and it has to survive
  into the prompt.** "About me is more of a suggestion, where things I don't
  like, the model should take into deep consideration." Two blocks, different
  language — `Steer towards:` against `Never do these. These are not
  preferences:` — because blended into one paragraph the hard rules quietly
  become preferences. The prompt body then says what each heading MEANS, or
  they are just two paragraphs the model weighs however it likes.

  **The rules are about COMBINATIONS, and there is nothing to filter.** An
  item-level ban enforced in code was specced and he overruled it: "if someone
  has something in their closet they hate, then my question is, why did you
  upload it? Go delete it. I think rules, though, should live in the prompt...
  if you say, I don't like blazers with black jeans, that should be a rule that
  you can put in." A filter would solve a problem that should not exist — it
  lets a wrong closet persist while growing a second parallel way of saying
  "not this", two sources of truth for one fact. Delete already works and
  already means delete. A rule naming a single garment is answered by deleting
  the garment, not by filtering it.

  **The UI promises BEST EFFORT; the prompt does not soften.** "We should put
  something there that's like, AI will try its best to follow it. We shouldn't
  like guarantee it's not going to happen... but sometimes it can get
  creative." Those are two different audiences and they are allowed to differ:
  the model is told these are not preferences, in the firmest language the
  prompt has, and the person is told the stylist will do its best. A rule
  presented to a person as a guarantee turns every miss into a bug report, and
  nobody was going to be delighted by a promise we cannot keep.

  Worth measuring on the bench that gave the blazer 4/12 and 0/12: how often a
  rule is actually honoured. At 9 in 10 the copy is right; at 6 in 10 it should
  be softer still.

  `"surprise me"` does **not** clear this. Ignoring how past outfits turned out
  is not permission to dress a man in womenswear or to break a written rule.

  The dead `profile` table from 001 was NOT resurrected. Its own comment says
  "free text the stylist always sees" and that has never been true — nothing
  references it, no screen writes it, it holds zero rows, and it is single-row
  (`id` is always `'me'`), which is the shape the account port spent a day
  removing. It is left in place rather than dropped; that is a separate
  decision.

  **Not tested here, and somebody has to:** that the two values of `style_for`
  actually produce different outfits. That is an eval against a real model over
  a real closet, the way the outerwear rule was measured. A field that
  influences nothing is worse than no field, because everyone assumes it works.

```bash
node testing/profile.mjs     # two blocks, two kinds of instruction, and one closet's rules stay its own
```

```bash
node testing/isolation.mjs   # two accounts, and every "B cannot" paired with an "A can"
```

  That pairing is the whole design of that file. A test that only asserts 404s
  passes just as well against an app that is entirely broken.

**What a garment is FOR — Work / Non-work / Anytime — is hers, and the stylist
obeys it.** Dominik, from watching her: *"she has clothes for specific occasions,
and when she later looks for work — there is strict restriction on what she can
wear."* She had been typing "use Zadig and Voltaire only, that is my work
clothes" into the prompt, because nothing else could say it.

- **Every garment has a wear type — Anytime by default — and
  `wear_type_source` says who chose it** (015, then 019). It was nullable with
  no default so that "she hasn't said" stayed distinguishable from an answer.
  He overruled the default: *"default should be anytime, you can't have no
  default"* — told first that this puts every untouched garment into her Work
  looks, since Work = work + anytime. The distinguishability rule survived by
  moving into its own column: `'default'` is the app's Anytime, `'her'` is the
  form or Select mode. Migration 019 marked every existing tag `her` BEFORE
  filling the nulls as `anytime`/`default`. The labeller, capture and
  `applyToUnedited` never touch either column. A null (only code older than
  019 can write one) reads as Anytime everywhere, which is what makes 019 safe
  to leave in place if the UI is ever reverted.
- **The form sends `wearType` only once she changes it**, and its presence is
  what makes it hers — so saving a garment without touching the control
  leaves the default the app's. Null in a PATCH or in Select mode means
  "Reset to Anytime": back to the default, not her answer.
- **Three quiet controls, because every knob loses her** (wear-02, after a UX
  review of wear-01, which he called sloppy: *"why a bubble for everything…
  the more we lose them in knobs and switches the more we lose"*).
  Labels say what the tag RESTRICTS: Anytime / Work only / Not for work.
  - Garment form: a SEGMENTED control (the Formality style) under Name,
    above Category, ordered as a spectrum — Work only | Anytime | Not for
    work. It was below Seasons, 1.3 screens down. Three options are shown,
    not hidden in a menu; chips there were a fourth wall of pills and signal
    "pick several". No tap-to-clear, no "not set".
  - Stylist: ONE segmented control, `For [ Anything | Work | Not work ]`,
    under the request and above the examples (`WearFor`; `SegmentedChoice` is
    the track it and the garment form's control share). The three chips it
    replaced sat under "Dress me" in the example prompts' shape and read as
    more prompts. **It is ALWAYS rendered, and an option
    with none of its own tag behind it is DISABLED**, with one line under the
    track saying why and linking to Select mode. It used to be hidden until
    she had tagged something, and hidden read as removed — Dominik, 29 Sep:
    *"how else am I supposed to switch it on? ... grayed out so people know...
    otherwise they are not aware."* (wear-03)
    Not persisted across reloads; kept across reruns; the collapsed request
    says "· Work". Why segmented and not a dropdown or chips:
    `coordination/ux/knowledge-base.md` §4 on the watcher branch.
  - Closet: Select is the HEADER action (the account link moved into the
    subtitle), "Select pieces / 3 selected / Done", and the bar is two
    decisions — Work only, Not for work — plus a quiet "Reset to Anytime" and a
    six-second Undo that puts back exactly what was there. The wear
    chips after the categories are gone: that choice is in the one Filter
    (find-01).
    Cards say "· Work only" / "· Not for work" and nothing for Anytime.
- **The stylist's Any · Work · Non-work is the FIRST HARD FILTER, and that does
  not contradict "weights, never filters".** That rule is about what the app
  INFERS from a request; this is a rule she STATES. Work = work + anytime,
  Not work = non_work + anytime. Applied BEFORE
  `selectCandidates` so the wildcard reserve cannot bring a piece back, and an
  answer naming anything outside it is REJECTED WHOLE and asked again — not
  trimmed, because a look missing a piece is not the look she judged. A slot the
  filter empties ("no work shoes") is said and linked to Select mode, never
  invented around.
- **Keep / Not this on a look.** Kept pieces must be in every later look
  (enforced in `validateOutfits`), rejected ones leave the catalogue, and
  everything she said carries to every later round of the session and clears
  for a new brief. Counts only reach `stylist_events`.

```bash
node testing/work-filter.mjs   # 019 replayed from the file; the three controls on screen
node testing/alpha.mjs         # the stylist's half: the prompt per filter, and every round keeps her word
```

**Tops LAYER, and a look that loses a piece is never shown** (layer-01).
The stylist proposed a vest over a black ribbed long sleeve; `top` held one
piece, so `validateOutfits` silently dropped the long sleeve while the vest's
styleNote went on saying "over the black ribbed long sleeve" — and try-on
invented a white one to match. `slotLimit()` in `taxonomy.ts` lets `top` hold
three (validation, the outfits schema, the builder's load); every other single
slot stays one. And `alphaSuggest` rejects WHOLE any look that lost a piece in
validation: its words were written about the piece that is gone.

**A cardigan is a LAYER, its category stays Tops, and the board never leaves a
piece out** (layer-02). A cardigan saved over a dress was in the outfit and
missing from the board, because the collage dropped every top and bottom when
there was a dress. Dominik chose a "layer" marking over moving cardigans to
Outerwear, which would muddle that filter and the stylist.

- **`isLayer()` in `taxonomy.ts` reads it off the name and subcategory;
  nothing is stored.** The labeller already writes "cardigan", so the whole
  closet was right the day it shipped, with no re-read and no new control. A
  wrong answer is fixed by editing the name or type. "Vest" is left out on
  purpose, and a "kimono-sleeve blouse" is an ordinary top.
- **The board draws every piece.** Layers, jackets and anything worn with a
  dress go beside the body, and a layer is drawn OVER its neighbour. The test
  walks every slot combination for a missing piece. `BoardItem.layer` is
  required so a new screen cannot forget it.
- **Builder:** a cardigan joins the top it goes over, a new top keeps the
  cardigan on, and either replaces its own kind (`withTopPick`).
- **Stylist:** the catalogue line reads `top, layer`. Taking a cardigan off a
  look is a "Not:" on that piece, never "No tops", which would strip the tee
  from every later look. **Try-on:** a cardigan with nothing under it gets the
  white tee, like a jacket.
- Not measured: how often the real model now puts a layer over a dress.

```bash
npx tsx testing/layers.mts     # what is a layer, and every board combination
node testing/layers-flow.mjs   # the builder, the saved look and the stylist; stub Anthropic
```

**"+ Add a piece" is her overruling the stylist, on purpose.** *"Even if it's
nonsensical, we should allow it. And then we generate things based on that."*
The last tile on the board; a kind, then ANY garment the For filter admits (a
"Not this" piece included, flagged). A top layers up to three; any other full
slot is REPLACED, and the sheet says which before the tap. The piece becomes a
keep, and one `restyleLook` call (`style_restyle`, low effort, `QUICK_MODEL`,
the stylist budget) rewrites name, vision, why and every styleNote for
exactly the pieces on screen — handed those pieces only, never what was there
before. Her pieces are never changed by it; a failure keeps her look and says
so in a line. The empty-slot "+ Add one" takes the same path.

```bash
node testing/add-piece.mjs   # stub Anthropic; both tops kept, layer vs replace, the rewrite, a failure
```

**"Complete this look" OPENS THE STYLIST; the builder grows no AI of its own**
(complete-01). His words: *"you add one, two or three pieces, then ask the AI
how to complete the look. It takes you to the stylist, which shows three ideas,
same as today. From the closet, picking a garment also gets you there."*

- **One place, one mechanism.** `/stylist?keep=a,b` (`stylistKeepHref`) opens
  the stylist with those pieces as ordinary `keep` memory entries — the same
  entry the Keep tap writes, so `pool()`, the KEEP prompt line and
  `validateOutfits`' `required` do the rest. A second prompt in the builder
  would be a second stylist, and every lesson above was won on this one.
- **The page validates the ids against her OWNED, labelled garments** — the
  list the stylist draws from — and drops anything else without a word: a
  foreign id is never acknowledged, and an unread piece is not in the
  catalogue, so keeping it would do nothing. One per single slot, first wins.
- **Words become optional only while a linked keep is in place**: an empty box
  asks for `COMPLETE_REQUEST`. Drop every keep (the × on "Building around")
  and an empty request is not a request again. A new brief still clears the
  keeps, as it always has.
- **Builder:** tinted `✦ Complete this look` under the board — hidden on an
  empty board, greyed with "This look has every piece it needs. Take one
  out to get ideas." when there is nothing left to add (a dress covers top and bottom).
  Search your closet stays the one solid action. **Closet:** tinted `✦ Style
  this piece` under the photo, only for an owned, read garment whose category
  has a slot.
- Every slot kept is not a hang: the same set cannot be shown twice, so it
  answers one look after at most two calls.

```bash
node testing/complete-look.mjs   # foreign ids dropped, keeps reach the model, the three button states
```

**A saved look can be edited, put away for later, or got rid of — and the
three never look alike** (outfit-edit-01, 9 Oct). Dominik: outfits needed a
delete, a clear meaning for the archive, piece editing in place, and an "AI
inspired" state. The words are his, closet words: **"Put away for later"**
("Put away" where space is tight; the archive page is titled Put away) and
**"Get rid of"**. "Archive" and "Delete" are filing-cabinet words.

- **Put away = not right for now.** Out of Outfits and suggestions, wear
  history kept, back any time — and the screen says so in one line next to
  the action and on the Put away page, because the difference from getting
  rid of it IS the wear history. **Get rid of** is red text, behind an
  in-page sheet ("Get rid of this look? Its wear history goes too. This can't
  be undone."), cascades pieces, wears and suitcase membership, and lands on
  /outfits. The builder's old `window.confirm` delete now opens the same sheet.
  The kept "on you" picture is keyed by the SET, so it goes only when no other
  outfit of hers holds those pieces.
- **Edit pieces and Add to suitcase are the two chips under the board; Put
  away for later and Get rid of are two quiet full-width rows at the END of the page** (after the
  pieces and the wear log), split by a hairline, each with its one-line
  meaning underneath — Get rid of in red text (outfit-actions-02: three chips
  plus a wrapped explanation under the look read as clutter). None is solid.
- **Edit pieces is `/build?outfit=<id>`**, which always PATCHed the same row;
  Back and Save now return to the look's own page, where the change is read.
- **`ai_inspired` is decided on the SET (`lookSignature`), in the route,
  against the row as it was.** The builder re-sends every piece on every save,
  so "pieces present" is not "pieces changed", and a rename or a re-sort is not
  a different outfit. One way: inspired never goes back to created; manual
  never becomes AI anything. The label is "✦ AI created" / "✦ AI inspired",
  tinted — and NOTHING for a look she built: "Hand-made" on every manual card
  was a marker on the default case.
- **A piece change re-describes the look, and a failure CLEARS the old
  sentence.** A "Why this works" about a blazer on a look with no blazer is not
  stale, it is wrong. `lib/ai/redescribe.ts`: one call on `QUICK_MODEL`, low
  effort, the stylist's own `NAME_DESCRIPTION` / `WHY_DESCRIPTION` (exported,
  not copied), metered as `outfit_redescribe`, charged to the stylist budget,
  run AFTER the edit commits so the save never waits on its success. **The model
  is handed the new pieces only** — it cannot write "instead of the blazer"
  about a blazer it never saw, which is cheaper and surer than a rule telling
  it not to (the shortfall lesson). "You asked" is kept and given as context.
- **The name is replaced only when the model wrote it: `outfits.name_by`
  (028).** `'ai'` from the stylist's save, `'her'` the moment a PATCH changes
  the name, NULL = unknown = kept. Backfilled from evidence — a stylist outfit
  whose `updated_at` still equals `created_at` has never been edited — the
  same rule as `PLACEHOLDER_NAME`: a value the app wrote must stay
  distinguishable from one she gave.

```bash
node testing/outfit-edit.mjs           # stub Anthropic; same id, the new pieces only, a failure clears
SHOTS=1 node testing/outfit-edit.mjs   # + coordination/ux/outfit-edit-01/
```

**Suitcases: the feature existed and a trip was planned without it**
(suitcase-days-01, 26 Dec). They only show in the new Outfits view, which was
off by default, and "Add to suitcase" was a row most people scroll past.

- **The new Outfits view is on for every account** (031, and signup writes 1).
  The switch stays; the classic list is one tap back. `/outfits` redirects, so
  anything it is handed in the URL (`?archived=`, the Undo line) must be passed
  along or it is silently lost.
- **Add to suitcase is where a look is SAVED, not only where it is kept**: a
  chip on the look's page, on the stylist's Saved screen and in the builder
  right after Save. One component; without `suitcases` it asks when it opens.
  Naming a new suitcase there puts the look in it at once, no Done.
- **A day lives on the MEMBERSHIP row** (`suitcase_outfits.planned_date`), so a
  look is Friday in one suitcase and unplanned in another. It is text, one
  look has at most one day per suitcase, several looks can share a day, and it
  never puts a look in a suitcase by itself (404).
- **`DaySheet` is our own month, not `<input type="date">`**: iOS fills an
  empty one with today and fires a change on open, which files a look under a
  day nobody chose. No headings until something has a day.
- **A change made with `fetch` needs `router.refresh()`, and a URL changed with
  `replaceState` must be handed `null`, not `history.state`.** Without the
  first, the browser's Back replays the old ticks; with the second wrong, Next
  keeps the old URL and Back opens the other tab.

```bash
npx tsx testing/outfits-beta.mjs   # needs a dev server on 3750, see its header
```

**There is ONE stylist since 30 Sep, and the switch is history.** Dominik:
*"we can remove this as beta. This is now the official screen. Remove the beta
switch... we're ready for this to be prime time now."* (alpha-13 f). Every
account gets the new stylist (`stylist-alpha.ts`, `AlphaStylist`), including
accounts that had switched back to classic. The header switch, the `/account`
row and the `/admin` per-account toggle are gone; `/api/stylist-version` and
`/api/admin/alpha` are deleted (Next's own 404, nothing written); signup no
longer writes a `version.switch` row. `/admin` still shows the switch numbers, labelled as
history that ended at that ship — they are the record of how the beta went.

- **The classic stylist is deleted** (alpha-13 g, on Dominik's go-ahead):
  `StylistWorkbench`, `/api/style`, `depths.ts`, the classic half of
  `stylist.ts` and `lib/stylist-version.ts` down to `switchSummary`. Going back
  means the git history, not a flag.
- **A failure is a card with Try again**, not a fall back to classic. It never
  shows a blank screen, and a spent budget shows the server's own sentence.
- **The measured stylist lessons in this file were won against classic's
  prompt.** Two were missing from the new one and were ported on 30 Sep: a
  warmth shortfall requires having used the warmest thing, and
  menswear/womenswear is a convention to style within, never to hedge. The
  outerwear rule, the shortfall bar and the name/shortfall `.describe()` fixes
  were already there. Quick/deep, `DEEPER`, "Try another" and "Surprise me"
  went with classic; the stylist's equivalents are the spread, More like this,
  None of these and Forget it.

**The stylist is measured per version, and the table cannot hold a word of
hers.** `stylist_events` (migration 017, `lib/stylist-events.ts`) records
session.start, round.shown, round.reaction, look.saved and session.abandon, each
tagged with the stylist that wrote it, with a round number, counts and ms since
the session started. It was built so the alpha was judged against classic's
baseline instead of a feeling; rows tagged `classic` are that history, and
every new row is `alpha`.
The schema has NO text column, and the test asserts the column list, because the
day someone adds "just the request, for debugging" is the day her words leave
the product. A session is one brief on the phone; a rerun is a round; leaving,
or starting a new brief unsaved, is an abandonment reported by `sendBeacon` to
`/api/style/event`. Recording never throws into the request it rides on.
`/admin` shows sessions, share saved, and median rounds and time to the first
save, per version. The alpha passes `version: "alpha"` and imports the same
module (`stylist-events-shared.ts` is client-safe).

```bash
npx tsx testing/stylist-events.mts   # the /admin numbers, from hand-built events
```

**Every Claude call is a cost row, priced when read.** *"Let's for now track
cost per feature... once we get that then it starts making sense to understand
how to best optimize."* And the standing rule: *"getting good labels is better
than 0.02$ savings"* — this is measurement, not a reason to downgrade a model.

- `metered()` in `lib/ai/usage.ts` wraps each call where it is made and writes
  `model_calls` (migration 018): feature (`label | label_retry | style_alpha`,
  plus `style_quick | style_deep`, classic's, now history only), model, the four token counts from
  `response.usage`, ms, ok. FAILED calls are rows too, with zero tokens. No
  prompt, no answer, no garment — the test asserts the column list.
- **No dollar amount is stored.** `PRICES` in `lib/ai/client.ts` is the only
  place a price lives, so fixing a rate fixes every past row. A model missing
  from it reads "?" on `/admin`, never $0, and so does any total containing it.
  Add a row there the day a model changes.
- `/admin` → Cost: today (UTC), 7 and 30 days, per feature and per account.
  The watcher compares it with the Anthropic bill; more than ~15% apart means
  the price table or the logging is wrong.
- A call made outside a request (the boot drain) is metered with the account
  the job already carries — never a guessed one, and never skipped.

```bash
npx tsx testing/cost.mts   # priced when read, "?" not $0, failures counted, windows
```

**Two Gemini keys, spent in order** (`lib/ai/gemini-keys.ts`). *"We just use
that for any image stuff until it runs out, and then you let me know. And then
we go back to the original Gemini key."* `GEMINI_API_KEY_PRIMARY` is prepaid
credit bought on the wrong project. While it lasts, try-on uses it before
`GEMINI_API_KEY`, and labels run on Gemini Helium instead of Claude. Labels
never touch the original key: without primary credit they are Claude's.

- **Out of credit is Google's word**: a 402, or the 429 that says the
  prepayment credits are depleted. A plain 429 is a rate limit, not empty.
- The request that finds out carries on with the fallback, so she never sees it.
  One alert, remembered in `label_alerts` under a fingerprint of the key, and
  asked again once a day in case Google was wrong or it was topped up.
- A label Gemini fails for any reason is read by Claude in the same job.

```bash
npx tsx testing/gemini-keys.mts   # both APIs stubbed: order, fallback, one alert, recheck
```

**Every API route validates its input with Zod** and returns
`{ ok: true, data }` or `{ ok: false, error }` with a proper status code.

**`/api/health` is the deploy gate — keep it honest.** It imports the database
*inside* its try block, opens it and runs one query, so it fails when the data
directory is wrong or a migration breaks. `/api/version` proves only that Next
booted: it touches nothing and answers 200 on a server whose every page 500s.
Railway's healthcheck points at `/api/health` via `railway.json`, so a deploy
that cannot reach its own data is never promoted over a working one. Both
directions are verifiable locally:

```bash
curl -s localhost:3000/api/health                                  # 200
CLOTHER_DATA_DIR=/dev/null/nope npm start  # then the same curl    # 503 + reason
```

It answers on a public URL, so it says ok or not and nothing else (sec-02):
`{ status, version, database }`, and a bare "Database unreachable" on 503 with
the detail in Railway's log. It used to name the data directory, whether the
Anthropic key was set and the driver's own error text; `/api/version` named
the Node version and environment. Nothing read any of it.

**Client diagnostics are logged in production, and carry no names.** He asked
for it: "anything you can log in production is good... so you could see what
happened, you could trace it back." `/api/log` used to parse the body and then
log only when `NODE_ENV !== "production"`, so every entry a phone sent from the
live app was accepted and dropped — the one instrument built for this class of
bug was off in the only place the bug happens. When a pair of jeans was split
into four items, the proxy stream gave paths and timings but could not say
WHICH control fired.

- **The account id, never the email.** It is the field that ties entries
  together; the address adds nothing to that.
- **`describeFile` sends type and size, not the NAME.** The name is the only
  field there that carries anything of hers, and across every capture bug
  chased so far it has not once answered a question. A 0-byte file or an
  unexpected `image/heic` has.
- **Bounded per account**, because the client fires several entries per photo
  and `keepalive` means a backgrounded tab keeps posting. One line when the
  budget runs out, then silence — a limiter that truncates without saying so is
  the same invisible failure as an error rendered off-screen.
- `data` is truncated rather than trusted. Every sender is ours today; a route
  that assumes that forever is one refactor from logging a garment's
  description.

**These land in Railway's log store — outside the data directory and outside
`scripts/backup.ts`** — and they are per-deployment and short-lived, on a
project that deploys several times an hour. So this is for debugging something
that JUST happened, not a record. If a durable error trail is ever wanted, that
is a table in SQLite where the volume and the backup drill already cover it,
not a log level.

```bash
node testing/logging.mjs /tmp/dev.log   # needs the dev server's stdout redirected to that file
```

**The routes that spend money have a ceiling, and it is per account.**
`tooManyAttempts` guarded the four credential routes correctly and nothing
else, so any account that existed could spend his Anthropic credits as fast as
it could issue requests. That is the open-signup problem one door further in —
the invite code stops a stranger getting a closet, and nothing stopped a
closet spending. It matters now because the app is going to people he has not
met.

- **Two budgets, never one.** Cataloguing a wardrobe is the heaviest
  legitimate use of this app. A single bucket would mean an afternoon of
  photographing silently switching the stylist off, with nothing on screen to
  explain it.
- **The numbers are set so a real session never meets them.** A limit that
  fires on him turns a working app into a broken one, for a threat that has
  not happened. His heaviest day was seventeen garments in an afternoon;
  `label` is 240 an hour and `stylist` is 60.
- **It counts REQUESTS, not upstream calls.** "Try another" can retry inside
  one request when the model repeats a combination. A person issues requests,
  so that is the thing to bound, and the retry ceiling is small and fixed.
- **`/api/capture` degrades, it does not refuse.** That route's one promise is
  that the garment exists the instant the shutter closes. A spent budget is a
  reason not to READ the photo, never a reason to lose it — it takes the same
  path as no API key, and the garment lands needing a name. Hence
  `withinBudget` beside `spendModelCall`: same counter, and the caller decides
  what "no" means.
- **A refusal says what it is.** 429 and a sentence — a stylist that silently
  stops working is a bug report, and "labelling paused" without "your garments
  are saved" reads as the photos being gone.

`rate-limit.ts`'s own caveat comes with it: in-process, real on one container,
silently doubled on two.

```bash
node testing/ai-budget.mjs   # the budgets do not touch each other, and a photo still becomes a garment
```

**And a DAILY ceiling on top, counted from `model_calls`** (sec-01, 13 Dec
security audit). The hourly bucket stops a burst, not a patient script — 240
labels an hour is ~$10 an hour — and the balances are PREPAID with no
auto-reload, so the failure is the credit hitting zero and the app breaking for
her. His numbers, set so reaching one means "something is wrong": labels 500 a
closet and 800 across everyone, stylist (`style_alpha`, `style_restyle`,
`outfit_redescribe`) 80 and 300. Her busiest days were ~160 labels and 13
stylist calls. Past it: 429, "You've gone past today's limit. Please contact
support.", and one alert per cap per UTC day. Counted from the table rather
than memory because the in-process buckets forget everything on a deploy.
Routes call `spendToday`; callers that must not throw (capture, the drain,
redescribe, a photo attach) call `withinBudgetToday`.

- **Every paid route spends from a budget.** `/api/items/[id]/reread` did not —
  a re-read was unlimited paid vision calls — and attaching a photo re-read
  without asking. If a new route calls a model, it calls `spendToday` first.
- **Alerts beyond labels:** every signup (a count, nothing else), a cap being
  hit, and the first time a UTC day's spend passes `CLOTHER_SPEND_ALERT_USD`
  (default $2). Written to `label_alerts` with `open = 0` and the day in the
  cause, so each fires once a day and none reads as a label outage.
- **Login:** a missing address verifies against `decoyHash()`, because
  `verifyPassword` returns at once on null and the ~100ms gap said which
  addresses have closets. Also 30 tries per address per 15 minutes on top of
  the per-email bucket, and `next` refuses a backslash (`/\evil` is `//evil`
  to a browser).
- **Signup:** wrong invite codes from everyone together stop at 50 an hour.
  During an attack that turns away a real invitee too; accepted.
- Production sends HSTS, `X-Frame-Options: DENY`, nosniff and a referrer
  policy; no `x-powered-by`.

```bash
node testing/security.mjs   # fresh dev server on 3100: it spends the invite bucket on purpose
```

**sec-02 (26 Dec, second audit).** Photos are `Cache-Control: private` —
they are her wardrobe and her full-body try-on photo, and `public` invited any
shared cache to keep them a year. `POST /api/images` asks for the session
before reading the body (middleware passes any cookie that EXISTS) and takes
at most 20 files. `x-forwarded-for` is trusted only on Railway or with
`TRUST_PROXY=1` — off a proxy it is whatever the client sent, so every test
server that sends it needs `TRUST_PROXY=1`. Secrets (invite code, lab token)
compare through `sameSecret`, which hashes both sides so the length is not a
timing signal. `/api/log` checks the session before parsing and folds
newlines, so an entry cannot forge a second log line. An alert that fails to
send logs the error's NAME: its message can quote the secret ntfy URL.

**Answer short. Put what he has to do at the end.**

He asked for this directly: "You need to speak shorter to me, buddy... there's
a massive wall of text and I have no clue. We gotta work better here. Like,
TLDRs at the end, things I need to do."

Default to a few lines. Lead with the answer or the one thing that is wrong.
End with **TL;DR** and, when there is one, **You need to:** — a short list of
actions only he can take. If there is nothing for him, say so in one line.

Detail belongs in the commit message, in `coordination/builder.md`, or here —
all three are durable and none of them is in his face. A long reply is not
thoroughness, it is a cost he pays to find the one sentence that concerned him.

**Notify on turn end.** When you finish a turn and the next move is the user's,
send a `PushNotification` saying what happened in one line. Do not notify for
intermediate progress you are about to continue past. The test is "the ball is
in their court", not "this was important" — a missed message costs them more
than a dismissed one.

The tool suppresses itself when they are actively watching the terminal and
reports "not sent"; that is the expected result, not a failure, so do not retry
or work around it.

**The AGPL cutout dependency is gone, and a guard keeps it gone.** The app is
hosted for other people now, which is the trigger `LICENSING.md` always named,
and the answer was "remove the cutout" — cutouts had been disabled for weeks, so
it was an uninstall. `scripts/cutout-isolation.mts` fails the build if either
`@imgly` package returns to `package.json`, because `model-cutout.ts` still
names it and reinstalling looks like a one-line dependency bump rather than a
licensing decision. Cutouts come back on `onnxruntime-node` (MIT) with U²-Net or
ISNet weights (Apache-2.0), behind the same `.d.ts` contract.

**Cutouts go through `CutoutStrategy`** in `src/lib/vision/`. `model` (a local
matting model) is the default via `auto`, with `floodfill` as the fallback for
when the optional dependency is absent. The model dependency is AGPL-3.0 and is
lazily imported from `model-cutout.ts` alone, so it can be removed or replaced
without touching anything else — which is required before hosting this app for
anyone but yourself.

A lazy `import()` in a try/catch is **not** enough to make a dependency
optional: bundlers resolve the specifier at build time, so a missing package
fails the build and the catch never runs. That import carries a
`turbopackOptional` comment, which is what actually makes it optional. Any
future optional dependency needs the same, and needs testing by uninstalling
it — `npm run check` with the package removed is the only thing that proves it.

**Photographing is a loop, so the garment comes first and the label follows.**
`POST /api/capture` creates the item the instant the photo lands and hands the
reading to a job that outlives the request. Three photos take under a second;
the old flow, which waited for the model before the garment existed, took 7-20
seconds *each* and meant standing in front of the wardrobe watching a spinner.

That trade only holds if the outstanding work is visible, so three things carry
it and all three have to keep working:

- `label_state` on the item — `pending` | `done` | `failed`. NOT the `status`
  column, which is where a garment is in her life; a piece can be `owned` and
  still halfway through being read.
- `reviewed_at` — null while a garment is still outstanding. NOT `ai_generated`,
  which records that a model wrote it: that is a permanent fact and the thing
  `item_analyses` is evaluated against, so repurposing it would corrupt the
  eval set.
- `reviewed_via` — HOW it stopped being outstanding. See below.
- **Three touch points, and the bar is not one of the two that act.**
  `<ProgressBar/>` in `layout.tsx` says HOW MANY and opens the queue — nothing
  else. The badge on each closet card says WHICH, and opening that garment is
  itself the acknowledgement. "Dismiss all" is its own control, on `/review`.
  Dominik, after first describing the bar as carrying the bulk action and then
  moving it: "This dismiss all should be its own thing. The review thing just
  takes you maybe to the page or just informs you... So technically there are
  three touch points." The closet's "Reading" and "To check" chips were a
  fourth copy of the count and are gone — do not add another, and do not put an
  action back on the bar: it sits under the notch where a thumb reaches for the
  header.
- **The badges are never red and never green.** "Red is probably something is
  wrong. Any more neutral colour, maybe yellow. Green sounds like something is
  done, so I wouldn't do that." Nothing is broken about an unlabelled garment
  and nothing is finished about an unconfirmed one. Dark ink = being read,
  neutral = "Check", `--attention` amber = "Needs a name".

`applyLabel` writes only while the garment is still `pending`, so a slow model
can never overwrite a person who gave up waiting and typed it herself. A failed
read is marked `failed` rather than left pending — a spinner that never
resolves is the version of this that makes the app look broken, which is the
thing it exists to prevent.

**`ai_generated` MUST NOT BE SET BEFORE A MODEL HAS WRITTEN.** `/api/capture`
created garments with `aiGenerated: willLabel ? 1 : 0` — claiming AI authorship
the instant the shutter closed. `markLabelFailed` branches on that flag, on the
premise stated one paragraph down that a 1 means a model has SUCCEEDED at least
once. So a garment whose FIRST read failed was filed as `done` rather than
`failed`: still called "New piece", never read by anything, and sitting in the
review deck looking labelled.

Found when the Anthropic credits ran out mid-session on 28 Sept. Twenty-one
garments were photographed in the fourteen minutes between 09:34:13Z and
09:48:24Z and none was read. It is `applyLabel` that sets the flag, and only
`applyLabel`.

**AND FOURTEEN MINUTES OF TOTAL FAILURE LOGGED NOTHING.** The window had to be
reconstructed from the ABSENCE of `[items] label` between two timestamps.
Swallowing the PROMISE is correct and stays — nobody is awaiting it and an
unhandled rejection takes the server down — but swallowing the OUTCOME is not.
The catch in `analysis-queue.ts` now writes `[label] failed account= item=` with
the reason.

```bash
CLOTHER_ACCOUNT=main npm run relabel          # DRY RUN — what was never read
CLOTHER_ACCOUNT=main npm run relabel -- --run # spends money
```

**Its predicate is the whole design, and the obvious one is wrong.**
`label_state IN ('pending','failed')` looks right and finds NONE of those 21 —
they are `done` with `ai_generated = 1`, flags that say the opposite of what
happened. So it asks the EVIDENCE: is there an `item_analyses` row covering this
garment's photos? `recordAnalysis` writes one only after a model answers, so its
absence is the one fact a wrong flag cannot fake. Matched on photos with the
subset rule `linkAnalysesToItem` uses, because capture-path analyses carry a
null `item_id`.

It skips `confirmed` and `edited` and re-reads `opened` and `dismissed` —
`reviewed_via`, never `reviewed_at`, because re-reading replaces labels and a
glance is not an endorsement. It moves a garment back to `pending` first or
`applyLabel` refuses and the money is spent for nothing.

```bash
npx tsx testing/label-failure.mjs   # no server, no key: a state machine and two conditions
```

**THE CLOSET HEALS ITSELF, ON TRAFFIC SHE IS ALREADY MAKING.** A script somebody
has to run is not a retry: credits returned at 09:48:24Z and those 21 were still
unread two hours later, because nobody had thought to ask. So `/api/capture`
picks up two stragglers behind each new garment's own read, and `/review` kicks
the same sweep. This is the pattern `auth.ts` already states the reason for — **a
sweep that needs a cron is a sweep that stops running** — and it is deliberately
NOT a job queue, a worker or a cron. Two columns, one query, a cap and a backoff.

- **`label_attempts` is what stops it billing for ever.** A photo the model can
  never read — a 0-byte upload, a corrupt JPEG — would otherwise be retried on
  every capture at a cost per try. Five attempts across 1m/5m/25m/2h/10h spans
  about half a day, which covers a top-up that takes minutes and one that takes
  until evening. Bumped on EVERY attempt, capture included.
- **The backoff is computed in JS, not in SQL, and that is not a style choice.**
  `power(5, min(attempts, 4))` needs SQLite's math functions, which are a
  compile-time option; if they are missing the query throws, the sweep's own
  catch swallows it, and it silently does nothing — precisely the invisible
  failure this change exists to remove. SQL applies the shortest backoff, JS
  applies the exact one.
- **`reviewed_via IS NULL` IS THE WRONG TEST, and it was in the spec.** Only
  `confirmed` and `edited` are endorsements. `opened` and `dismissed` are not —
  she looked at an unnamed garment, or cleared the queue — so gating on null
  would let one glance leave a garment permanently unlabellable, which is the
  rule this is supposed to enforce. Caught by a test fixture, not by reading.
- **Migration 013 REPAIRS the rows the `ai_generated` bug produced**, and without
  that the sweep heals nothing: those 21 are `done`, so a `label_state` query
  skips them and reports success. The repair is narrow — placeholder name,
  `ai_generated = 1`, `label_state = 'done'`, not endorsed — and every clause is
  load-bearing.
- `npm run relabel` stays as the manual backstop, and asks the analyses table
  rather than the flags.

```bash
npx tsx testing/label-retry.mts   # the repair, the endorsement line, the cap and the backoff
```

  It replays the repair FROM THE MIGRATION FILE rather than from a copy, so it
  cannot keep passing after somebody edits the real one.

**A SAVE ENDORSES WHAT SHE COULD SEE, NOT A PLACEHOLDER TITLE.** After 013
shipped, not one of the 21 was retried: between 10:14 and 10:17Z, minutes before
the deploy, she had saved every one through the form while it was still called
"New piece" — `reviewed_via = 'edited'`, so the sweep rightly left her labels
alone. But the API was down; the name was never hers. *"She didn't put new title
herself. Come on, man."* — and then, of the whole card: *"If you see something
she edited, I'm happy to keep her changes, but things she didn't edit, we should
fix."* "New piece" means nothing ever read it. So the sweep has a second,
lower-priority queue, `eligibleForNaming`: endorsed, still "New piece", same cap
and backoff. Its read goes through `applyToUnedited`, which fills every field
STILL AT ITS CAPTURE DEFAULT and keeps every field she moved off it — the row
does not record which fields she touched, so the value is the evidence. Only
while the name is still the placeholder and `updated_at` is unchanged since the
read; `reviewed_via` stays as she saved it. Logged as `[label] unread-retry` and
`[items] label-unedited`.

**A FAILED RE-READ MUST NOT UNNAME A GARMENT THAT HAS A NAME.** Attaching a
photo puts a piece back to `pending`, so one photographed three times is read
three times; when read two failed, the card went amber and said "Needs a name"
on a garment called "Mustang faded grey slim jeans". `markLabelFailed` tests
`ai_generated` — set by `applyLabel`, so a 1 means a model has successfully
named this piece at some point — and returns it to `done` instead. Only a
garment that has never been read is `failed`, which is what that badge is for.

**A badge must use the same definition as the count above it.** "Check" keyed
on `ai_generated` alone, which is a permanent fact about WHO wrote the label,
so every AI-named garment wore it for ever — including ones already opened,
confirmed or edited — while the progress bar counted `reviewedAt IS NULL` and
said there was nothing left. Two numbers for one fact, disagreeing on screen.
The badge now uses `aiGenerated === 1 && reviewedAt === null`, the same
condition the item screen uses to decide whether opening counts.

**ONE CONTROL OPENS THE CAMERA, AND IT APPENDS.** A photo taken while a
garment is on screen joins that garment. Starting a new one is "Next item" in
the header, and nothing else starts one.

He stopped uploading his wardrobe over the alternative: "I'm not going to take
more pictures until you guys make sure that in the picture upload, it doesn't
split them unless I have specifically clicked next. It should be simple. The
first picture is the front. Then I can add two, three, four, let's say up to
four other pictures. And then when I click next, those are grouped together."

The cause was TWO controls on one screen that both opened the camera and meant
different things — `capture-camera` created a garment, `more-<key>` appended to
the open one — so a pair of jeans became four items. Taking the green off the
button lowers that rate; it does not make it zero. One control with one meaning
does.

- **Never add a second way to open the camera on this screen.** That is the
  defect, not the styling. `addAngles` and the `+ Angle` tile are gone: since
  capture-first, a draft never reaches `ready` on this path, so they were also
  unreachable — a dead control for an intent that already had one.
- **"Next item" lives in the 52px header**, ~880px from where the thumb rests
  on the camera. It is the rarer act and the one that used to be hit by
  accident. It arms the next photo rather than doing anything itself, and says
  so on screen while armed.
- **Five photos a garment, read three.** `MAX_PHOTOS_PER_ITEM` in the repo is
  the guard; the screen stops offering the camera at five and says why. The
  vision call still takes `slice(0, 3)` — storing a picture and reading it are
  different budgets, and the back of a garment is worth keeping whether or not
  the model looks at it. A sixth is declined with a 409, never silently
  dropped.
- **The label on the camera says which garment the photo joins** — "Another
  photo" against "Take photo". One control, one meaning, and the meaning
  visible before the tap.

- **GREEN MEANS THE PIECE YOU ARE ON. Grey means done.** It used to mean
  `saved`, which since capture-first is the RESTING STATE of every tile in that
  strip — green within a second of the shutter and never otherwise. A marker
  that is on for everything, always, carries no information, while the bit that
  does vary was a 2px border at 64px on a phone. "You see those check marks?
  That gets confusing. Because I don't know what is that related to."

  The first fix deleted the green and he corrected it: "I actually like the
  green thing because I know which one's active, versus the ones that aren't
  active anymore." The colour was never the problem; what it pointed at was.
  The tint is now about a third of the tile rather than 85%, because
  recognising the garment is a thumbnail's only job.

  Every tile carries its number in capture order and the current one says
  "Current" — "one and two, like put a number... first article, second current
  article". **Nothing is current while "Next item" is armed**: the piece he is
  on has no tile yet. Full-bleed overlays are kept for `failed` and `busy`
  only — rare, actionable, worth covering a photo for.
- **Arming "Next item" takes the previous garment OFF the screen.** "When I add
  new, you see it says please take another picture. The old ones are still
  there, right? So I'm like, I don't know what to do with this." Arming creates
  no draft, so `Review` went on rendering the piece he had just left — hero,
  SAVED badge, photo strip and "In your closet" card — under a banner saying
  the next photo starts a new one. Two states at once, both presented as
  current. What stays while armed is what is still true: the camera, the
  session strip, and Cancel.
- **Two strips of 64px tiles can be on this screen, and they must not be
  confusable.** The pieces in this session, and the photos of the open piece.
  Once both carry bare numbers, mistaking one for the other is the same class
  of error that split his jeans — so the session row is labelled ("This
  session", and only while there is more than one piece to be ambiguous
  about), and the photos row leads with "Front", a word rather than a number.
  Resolve this deliberately if either row changes.

```bash
node testing/angles-flow.mjs    # five photos, one garment, and one create-path
```

  Its first assertion is the one with teeth and it is deliberately not the
  happy path: while a garment is open the page must contain EXACTLY ONE file
  input that can create an item. Every happy-path step in that file would have
  passed on the build that split his jeans.

```bash
node testing/capture-loop.mjs   # photo -> closet, timed, with no API key
node testing/review-flow.mjs    # the bar, the deck, and agreeing once
```

Both need a dev server on 3100. `capture-loop` runs without a key ON PURPOSE:
the label then cannot arrive at all, so if the garments still land immediately
it is genuinely not gated on the model.

**Leaving the queue is easy; `reviewed_via` is what keeps that honest.** Two
things take a garment out of review without anyone confirming a label: opening
it marks it seen — "if I even just look at it, it should dismiss it, I
shouldn't have to go click save" — and "Dismiss" clears the whole queue in one
tap, from its own control in the `/review` header — the one screen you can only
have reached deliberately, which is what lets it skip a confirm. Both are right, and both make `reviewed_at` alone useless as evidence:
a bulk dismissal would otherwise be indistinguishable from a considered yes.

So `reviewed_via` records which it was, and `markReviewed` only ever moves UP
this ladder:

```
dismissed  <  opened  <  confirmed  <  edited
```

`edited` and `confirmed` are endorsements; `opened` and `dismissed` are not.
Anything evaluating `item_analyses` against a human label reads `reviewed_via`,
never `reviewed_at`. A glance at a garment she corrected last week must not
downgrade it — that is what upgrade-only means, and it is done in SQL so two
taps racing cannot land the weaker one last.

**AN ENDORSEMENT COVERS THE FIELDS SHE AUTHORED, NEVER THE ONES SHE PASSED
OVER.** Dominik, twice, about the 28 Sep outage garments she had saved while
they were still "New piece": *"If someone physically, manually changed
something from the default, we honor it... But if they didn't, especially now
in an outage situation, then just rerun the labeler and have it correct.
Otherwise, you leave them in a worse state... They don't know there was an
outage going on."*

`reviewed_via` records which GESTURE ended a review. It does not record what
she meant by each FIELD, and those were being read as one fact. A value still
identical to what the app itself wrote is a default, not an answer, whatever
the row says. A value that differs is hers and cannot be touched. This
sharpens the ladder rather than weakening it: what `confirmed` and `edited`
stop protecting is the app's own placeholder wearing her signature.

- **The absolutes stay.** Anything she typed is hers for ever. A rename
  mid-read wins (`applyToUnedited` writes only if `updated_at` is unchanged).
  `item_analyses` stays append-only, with a repair recorded at its real
  timestamp and never backdated. `reviewed_via` is never moved DOWN to make a
  garment eligible.
- **The general form outlives this bug: a value the app writes on her behalf
  (placeholder, default, fallback) must stay distinguishable from one she
  gave.** Once the two are stored identically, a later repair has to choose
  between overwriting her work and abandoning its own. `PLACEHOLDER_NAME` is
  the only reason this one was recoverable. `formality 2` and `warmth 3` are
  NOT distinguishable — a garment she deliberately set to 3 reads as untouched
  — and that is a known weak spot. The next field that gets a silent default
  needs a marker.
- **A name she typed keeps the name, not the whole row.** `applyToUnedited`
  keeps her name and category and still fills every field at its capture
  default. A garment she named herself, with blank colours and prose, gets a
  fresh read for the blanks (`eligibleForFill`, keyed on missing style prose,
  which she never types and every answer writes). Refusing the whole row
  because the name was hers left six garments half-empty on 28 Sep.
- **THE USER IS NEVER PART OF THE REPAIR LOOP. A fix that needs her to tap
  something is not finished.** Dominik, when told to have her open Review to
  drain the outage: *"The user is not there to help us fix their issues...
  asking me to go and do something to help you is not part of the game
  here."* Her normal use may ALSO trigger a repair (two per capture, and on
  /review); it must never be what completes one.
- **So the drain runs in-process: `startDrain` in `lib/ai/retry-labels.ts`,**
  started on every boot (`src/instrumentation.ts`, never in `next build`) and
  by every failed read. It takes one garment at a time with a pause, sleeps
  until the soonest backoff is due, honours the label budget, and STOPS when
  nothing it could act on is left. One per process, guarded on globalThis. It
  is not a cron: an external scheduler can be forgotten, and this starts with
  the process. The five-attempt cap is why a deploy loop cannot multiply it.
- **Verify it from the log, never by asking her:** `[label] drain start
  remaining=N`, `[label] drain item=<id> result=filled|named|refused|failed`,
  `[label] drain done remaining=N`, and the `[label] census` lines, which
  audit every closet for garments unread or still called "New piece".

**"LABELS ARE FAILING" IS TOLD TO HIM, NOT FOUND IN A SCREENSHOT.** *"that'd
be good, actually, if we had a labels are failing alert somehow, so we know
what's going on. I only found out when I ran out of budget."* `lib/alerts.ts`.

- **One channel: a plain-text POST to `CLOTHER_ALERT_URL`** — ntfy.sh as-is
  (`https://ntfy.sh/<secret topic>`), swappable for a Slack or Discord webhook
  without code. Unset, it logs `[alert] not sent (no CLOTHER_ALERT_URL): …`.
- **When:** the first billing failure (it will not heal itself); three other
  failures in a row within ten minutes, named by CLASS; the label budget being
  spent; and ONE "working again" on the first good read after any of them.
- **Throttled in the database** (`label_alerts`, migration 014), one per cause
  per hour. The drain runs on every boot and every deploy is a boot, so a
  throttle in memory would re-send a live alert on each restart.
- **No wardrobe data leaves in it** — cause, a count, a time. Never a garment,
  an email, or Anthropic's own error text. **Never in the way:** fire-and-forget
  with a timeout, every path swallows its own errors, and NOT tied to
  `/api/health` — running out of credit must not block the deploy that fixes it.
- `/admin` shows the same state: Working, or Failing since HH:MM UTC (cause),
  and how many garments wait.

```bash
node testing/alert.mjs   # one alert, none on repeat or restart, one recovery; removing the call fails 12
```

```bash
npx tsx testing/label-retry.mts   # eligibility, the per-field fill, and her fields surviving it
node testing/label-drain.mjs      # the boot drain, with a stub Anthropic and nobody using the app
```

Two rules around the bulk button, both easy to get wrong:

- **It does not touch `failed` reads.** They have no label to decline and no
  name — dismissing them would drop the garment, not the chore. So the deck can
  still have cards in it after "Dismiss all", and the button deliberately says a
  smaller number than the deck shows.
- **What it dismisses stays findable.** `/review` carries a line saying how many
  were dismissed unread, linking to `/closet?state=unseen`; opening one there
  upgrades it to `opened` and the count goes down. Without that the button is a
  black hole and dismissing becomes a decision nobody meant to make. That chip
  appears only while the filter is on — she dismissed them to stop being asked,
  so a permanent badge would be the same nag wearing a quieter face.

  `state=unseen` is NOT the old "To check" filter under a new name, and nothing
  else can stand in for it: dismissing marks a garment reviewed, so a
  what-needs-checking filter is empty the instant the button is pressed. Only
  "AI-labelled and never actually read" finds them, which is what `reviewed_via`
  is for.

```bash
node testing/dismiss-flow.mjs   # looking is enough, dismiss all, and the ladder
```

**Photos can be added, removed and re-read from the garment itself.** "I should
be able to retake pictures, which causes the AI to retrigger... update
pictures, you can remove pictures, add new pictures, and there's a note there
that says, hey, if you do this, by the way, we will reprocess it."

- **A RE-READ MUST MOVE THE GARMENT BACK TO `pending`, or it is a silent
  no-op.** `applyLabel` writes only while a garment is pending — the guard that
  stops a slow model overwriting somebody who gave up waiting and typed the
  name herself. Forget it and the call is made, the money is spent, and nothing
  changes. That is what the keyed pass of `testing/photos.mjs` exists to catch.
- **It is the ONE place `reviewed_via` moves DOWN the ladder**, and that is
  deliberate rather than a hole in the upgrade-only rule. The labels genuinely
  become AI-written again, so `reviewed_at` clears and `reviewed_via` resets:
  nobody has read THESE labels. Everywhere else, a glance must never downgrade
  a garment she corrected last week.
- **The warning names the cost instead of waving at it.** "Any information
  might get lost" is what people click through. `reviewed_via` already knows
  whether a human endorsed the labels — `edited`/`confirmed` yes,
  `opened`/`dismissed`/null no — so a garment nobody read gets a quiet line and
  one she named gets told what re-reading will take.
- **Re-reading is its own button.** Adding or removing a photo does not trigger
  it: each read is a paid vision call and it replaces words she may have typed.
  `attachPhoto` still re-reads on its own, but only for a garment nobody has
  reviewed, where nothing of hers is at stake.
- **The last photo cannot be removed** (409, "delete the piece instead"), and
  removing the front promotes the next one with no prompt. Turning "remove"
  into "delete the whole garment" is helpfulness nobody asks for twice.
- **The image row survives if another garment still uses it.** Photos are
  content-addressed and deduped WITHIN a closet, so the same shot on two
  garments is one row; dropping it because one let go would blank the other.
  Same check `deleteItem` makes, and the test asserts it.
- `item_analyses` needed nothing: it is append-only and already expects a
  garment to be analysed more than once. A re-read is a new row with its own
  model and variant, which is what it was built for.

```bash
node testing/photos.mjs   # run it BOTH ways — the keyed pass is the one with teeth
```

  It branches on the route's own 503 rather than on a flag, because `next dev`
  will not start a second server against the same `.next` directory. Without a
  key it proves the refusal is clean and changes nothing; with one it proves
  the garment lands back in the queue.

**The wear log is a log, and the stylist reads it back.** `outfits.wear_count`
says 3. It cannot say that the third time the sleeves were too warm, or that
the boots were wrong with that skirt — and those sentences are what Dominik
asked for: *"you can go back to that style and say, next time I don't like
this, this, and this. It's almost like extra instructions... next time when the
AI is generating, maybe it can cross-reference similar ones."*

So `wears` holds one row per wearing, with room for what she thought. The
counter stays authoritative for HOW MANY, the log for WHAT HAPPENED AND WHEN,
and for outfits older than the table they disagree — which is why nothing on
screen prints both numbers.

- **A wearing is editable, and the day is the reason.** I first wrote this
  table append-only, in `item_analyses`' image, and defended it. That was
  wrong, and Dominik said so: *"logs should be editable. I should be able to
  edit it, change it. Maybe I've decided I didn't like it. Change the date if I
  decided, oops, I put it on the wrong day. Like I wore it yesterday,
  right?... by default it's today, but you can go back and edit it if
  necessary."*

  The analogy does not transfer. `item_analyses` has TWO authors — the model
  and the person — and the disagreement between them is the asset, so letting
  either overwrite the other destroys the evidence. A wearing has ONE author.
  Correcting her own note is not tampering with a record of somebody else's
  answer, it is the record getting closer to what happened. An uneditable log
  does not become more truthful, it becomes a list of things she cannot fix,
  and the first wrong date teaches her not to bother.

  What survives from the old rule is the shape: `outfits.notes` — one
  overwritable field where the second note destroys the first — is still the
  bug, because it loses a WEARING, not a correction. One row per wearing, each
  with its own day and its own note, each editable and deletable on its own.
  `PATCH`/`DELETE /api/wears/[id]`, and both keep the counters honest:
  `deleteWear` decrements `wear_count` with a floor at zero, and
  `refreshLastWorn` re-points `last_worn_at` at the newest remaining wearing
  so the outfit card cannot go on advertising a day that no longer exists.
- **NOT backfilled.** An outfit with `wear_count` 3 and one `last_worn_at`
  could become one row or three. One row is a lie about how often, three is a
  lie about when, and neither would be distinguishable later from something she
  actually logged.
- **The question is the feature.** A box labelled "Notes" gets nothing; "What
  would you change?" gets "sleeves too warm". Its placeholder is ONE example
  prefixed with "e.g.": two examples in the field's own voice, sitting above a
  list of real notes, read as a note already written.
- **The thumb is the feedback that actually arrives.** A sentence is richer and
  rarer; a thumb costs one tap, so it gets given on the days she would write
  nothing, which is most days. `wears.verdict` is `up` | `down` | null, and
  null is the common case — a boolean would force every silent wearing to be a
  yes or a no. It is on the WEARING, never on `outfits.rating`: that column is
  one overwritable integer per outfit, so a second answer would destroy the
  first, and the same look being right in September and wrong in December is
  the most useful thing this table can record. Retrieval takes rows with
  EITHER signal; a query that required a note would throw away most of it.

  The thumb selects, it does not log — the button below is still the single
  commit, so one wearing stays one insert.
- **Quick-pick chips are built from HER past notes, never from a list we
  wrote.** "Later we can kind of recommend things so that we get a sense. It
  was like, didn't like the colors, was too warm, wrong weather, didn't go with
  my hairstyle." That last example is the argument against writing the list
  ourselves: it is on nobody's taxonomy and is exactly the kind of note that
  makes this data worth keeping. A fixed set biases what she reports — she
  picks the nearest offered reason instead of the true one, and the record
  quietly becomes our categories rather than her judgement.

  So `noteSuggestions()` is a most-recently-used shortcut computed from
  `wears.note`, and it is deliberately NOT in `taxonomy.ts` — that rule is for
  closed vocabularies, and this is a different kind of thing. It returns
  nothing for the first few weeks, which is correct: there is no shortcut
  until she has typed. Only short notes become chips; a chip is a label, and a
  paragraph in one is the styling-tip bug again.

  **The free text never goes away.** Chips are a shortcut past typing, not a
  replacement — the moment the row can satisfy the form on its own, the
  unanticipated notes stop arriving and those are the valuable ones. The row
  sits UNDER the field it fills: above, with the verdict buttons overhead, it
  reads as more answers to "how was it?".
- **There is no 0-10 rating. He decided that: "Skip 0-10."** It was proposed
  alongside the thumb and the notes, recommended against, and dropped — more
  effort than a thumb, less information than a sentence, and people cluster at
  7-8 so the number would mean little to her later and nothing to the model.
  Settled, not pending: do not re-propose it, and do not reach for a numeric
  score the next time richer feedback seems wanted. The answer to that is a
  better question in the text field, the way the outfit `name` was fixed by
  describing the field rather than by changing the model.
- **"Start from scratch" is TWO features, and one control must never be both.**
  Not wanting the stylist to use the feedback this morning is a setting: it is
  reversible and it KEEPS every row, which is the asset the whole feature
  exists to build. Deleting the history is separate, destructive, behind a
  confirm, and actually deletes — the app's rule everywhere. Wanting different
  suggestions today is not asking to lose a year of wear data.

  `forgetWearHistory()` leaves `wear_count` and `last_worn_at` alone: they are
  the counters, they predate the log, and zeroing them would erase how often
  she has worn something as a side-effect of clearing what she said about it.
- **"Surprise me" was per-request and an action ON a result** — a classic
  feature, deleted with it; the reasoning stands for anything that replaces
  it. The wish
  arrives when she looks at a suggestion and it feels like last week's, so
  asking her to decide up front whether to ignore her own history is a choice
  made blind — the same reason the deeper questions are result actions. It is
  NOT an entry in `DEEPER`: that menu is how hard to think, this is what the
  model may remember, and folding them together would make "think harder"
  quietly forget things. It writes nothing, and it is offered only when
  `usedFeedback > 0` — on an answer that already ignored everything the button
  would promise to stop doing something it was not doing.
- **The 24-hour nudge is PARKED by him** — "let's not think about it right
  now". Recorded rather than carried in anyone's head. It matters because the
  feature depends on feedback arriving and the only moment she knows whether
  the outfit worked is the end of the day; it is not cheap because iOS web push
  needs the app on the home screen, running standalone, with permission
  granted. `manifest.ts` makes it possible, so it is not blocked. Do not start
  it.
- **`worn_on` is a DATE and the CLIENT sends it.** The server cannot know her
  day — 8pm in New York is already tomorrow in UTC, so a server-side "today"
  files this evening's outfit under a day she has not reached.
  `new Date("2026-09-19")` is UTC midnight and renders as the 18th behind UTC,
  so the date is built from its parts in both directions.

  `last_worn_at` follows the DAY, not the clock: logging yesterday's outfit, or
  correcting a wearing onto an earlier date, must not leave the outfit card
  saying she wore it today. `dayToSeconds()` puts it at MIDDAY UTC rather than
  midnight, so the stored instant renders as the right date on either side of
  the line — midnight is the one value that cannot survive a timezone.
- **Retrieval is RECENCY, not similarity.** Garment overlap is the right answer
  for "notes about outfits like this one" and the wrong one here: at proposal
  time the stylist has up to 120 candidate garments and no proposal yet, so
  "overlaps the candidates" matches almost everything. The window is also the
  safety valve — fed back forever, "too warm" quietly retires a jumper and
  nobody can find out why. `WEAR_NOTE_WINDOW` is that number, and it is the
  first thing to look at when the stylist does something inexplicable.
- **The switch must not be silent.** Default ON — feedback given to be listened
  to is worth nothing if the default is silence — and visible on `/account`,
  with the outfit screen saying which way it is set. Off sends the prompt
  byte-for-byte as it was before this feature existed: `serialiseWearNotes([])`
  returns `""`, because an empty "Recent wear notes:" heading invites the model
  to explain the silence.
- A `wearNote` without `worn: true` is a **400**, not a quiet no-op. The note
  belongs to a wearing; if none is being logged it has nowhere to go.

```bash
node testing/wear-log.mjs   # two notes survive each other, the thumb, editing a wearing, and both "start fresh" controls
```

  **No fixture string may appear in the screen's own chrome.** That file has
  been bitten three times, each making an assertion that could not fail: a
  fixture note of exactly the field's placeholder ("sleeves too warm") passed
  "the notes are gone" against a page that had merely rendered the empty
  field, the same string made "the chip cleared" pass against a field showing
  that placeholder, and `9 Sept 2026` is a substring of the `19 Sept 2026` in
  the header.

  **A WAIT MUST BE SCOPED TO THE THING BEING ASSERTED, and the fourth biting
  was this.** Correcting a wearing's date flaked 1 run in 3. Instrumented, the
  row read the OLD day at +200ms, +500ms and +1000ms and the new one at
  +1500ms — and the wait was exactly `waitForTimeout(1500)`, sitting on the
  boundary of the `router.refresh()` round trip. A fixed wait makes a test
  fail on a slow machine and pass on a fast one, which this file's own
  `eventually()` helper exists to avoid.

  Three fixes made it WORSE before one made it better, and all three are worth
  not repeating:

  - Clicking Save in a retry loop — the editor closes on the first success, so
    every later tap fought the closing layer.
  - Waiting on the PATCH response — the server answers well before the refresh
    lands, so it read the row EARLIER than 1500ms did. An occasional failure
    became a reliable one.
  - `eventually()` itself, which polls `document.body.innerText`: it returned
    the moment "2 Sept 2026" appeared anywhere on the page, passed while the
    row still read 5 Sept, and failed 8 runs out of 8.

  The working version waits on the ROW containing that note to contain that
  date. Same lesson as the admin console's row header, one screen over: a
  page-wide check passes for the wrong reason.

**`item_analyses` is append-only, and that is the whole feature.** It stores
what the model said about a garment, written on the analyse path *before* the
edit screen exists, and never updated afterwards. `items` holds only a garment's
current row, so without this the moment someone corrects a label the evidence
that the model was wrong is destroyed — and that disagreement is the most
valuable thing this app produces: a human answer to a question the model already
answered, about a real wardrobe.

It is a table rather than a column on `items` for reasons that are structural,
not stylistic: at analyse time there is no item yet, one garment can be analysed
more than once (adding a photo re-reads them all), and `updateItem` patches
whatever it is handed — a column would sit one field name away from being
overwritten. Nothing updates an answer. The only field ever filled in later is
`item_id`, and only from null.

The model and the variant are stored beside the answer because they change it:
the same photo at a smaller size lost a brand label the same model read at full
size. An answer without its conditions is much weaker evidence, and the
conditions are not recoverable afterwards.

Deleting a garment cascades and takes its answers. This is a wardrobe belonging
to two people, not a corpus — delete has to mean delete, the same way removing a
garment already removes its photos.

```bash
npx tsx scripts/analyses.ts          # how many pairs, and what gets corrected
npx tsx scripts/analyses.ts export   # the labelled pairs, one JSON object a line
```

**What it is allowed to be used for, and that boundary is the owner's.** The
corrections are authorised as golden/reference data for evaluation and
training — deliberately, not as an incidental side-effect of storing a row.
That authorisation covers that use and no other. Sharing the pairs outside this
deployment, or keeping them under a different retention rule, is a *new*
decision and needs asking first: the rows are a record of one person's
judgement about her own clothes, and consent to measure a model against them is
not consent to publish them. There is no export endpoint, no sync and no
third-party call anywhere in this feature, and adding one is the moment to
stop and ask rather than the moment to be clever.

**Rendering an outfit goes through the renderer interface** in
`src/lib/render/`. `collage` is the v1 implementation (composes the item photos
into a board). A photoreal try-on renderer plugs in behind the same interface
later — do not couple UI directly to collage internals.

**"Preview how I look" is kept, keyed by the SET of garments** (preview-01,
migration 026). *"Any outfit (either saved or generated) has a button to
'preview how I look' which then saves it for future (you can always
regenerate)."* `look_previews` is keyed by `lookSignature()` per account, not
by outfit row, so the picture made on a stylist look is the one the saved
outfit — and any other outfit with the same pieces — shows. One component,
`components/LookPreview.tsx`, on the stylist's look and `/outfits/[id]`; the
beta cards show the small "On you" picture. It is SECONDARY everywhere: *"the
clothes, the main part; how it looks on you is kind of an added benefit"*.

**Clothes first, then "On you", one width.** The first layout put a small
tile beside the look: *"a bit weird to have a small box then a big box. Maybe
clothes first then the area to see it on yourself?"* And then *"explain it
and then show it"*, EVERYWHERE: on `/outfits/[id]` (and so the beta's opened
look) it sits straight after the You asked / Why this works card, or right
before the pieces list when there is none; on the stylist after How to wear
it, just above Save this look (`ON_YOU_AT` in `AlphaStylist`, one line to
move). Same width, one card for every state: the offer (3:4, capped at
360px, a faint silhouette, a TINTED "Preview how I look" — never solid, Save
stays the one solid button), the wait (same card, sheen, live seconds), the
picture (`full`, capped at 60svh), then "Filled in" and a quiet Regenerate.
A failure scrolls itself into view. The beta CARDS keep a 36x48 inset.

**No price on it.** *"you don't need to tell them the price"* — no "~4¢" on
any preview control; `/try-on` keeps its readout because it is a test tool.

**Regenerate from the SAME photo asks first; from a changed one it does not.**
The same inputs make much the same picture, so when the preview was made from
the photo still kept (`fromCurrentPhoto`, on the GET too) an in-page sheet
says "Same photo as last time" and offers New photo (the picker; kept, then
regenerated from it), Try again anyway, Cancel. Never `window.confirm`. A
preview from an earlier photo STAYS when the photo changes, says "Made from
an earlier photo of you", and regenerates straight through.

- A kept preview is returned with NO model call; only Regenerate spends.
  Regenerate deletes the old picture unless `imageInUse()` (which now counts
  previews) says otherwise. Deleting a garment drops every preview that held it.
- The picture gets a `chip` rendition cut at save time: asking the image route
  for a chip it lacks starts a CUTOUT, and this is a person.
- **The face reference.** The kept photo's head-and-hair box is measured ONCE
  (`lib/ai/face-box.ts`, Haiku, feature `tryon_face`), stored on the account
  naming the photo, and sent as image 2 — measured to keep faces closer at the
  same speed and cost. It never blocks a picture: no key, a failed call or
  "no face" all mean no close-up.

```bash
node testing/look-preview.mjs   # stubbed Gemini + Anthropic; kept, cached, regenerated, isolated, capped
```

**The app is called "Nothing to Wear", and the name is a LABEL, never a
sentence subject.** His call: *"One thing I'd like to do is change the app's
name from Clother to 'Nothing to Wear'. And that's a fun, fun little name."* It
is the sentence the app exists to answer.

The name is a negative phrase, which a mechanical find-and-replace turns into
copy that says the opposite of what it means: "Photograph a few pieces and
Nothing to Wear will label them for you" parses, for the length of a breath, as
nothing labelling anything. So the name goes where a name goes — page titles,
the manifest, the sign-in header, the account fallback — and body copy says
"the app", "we", or nothing at all. Sentence-initial is fine ("Nothing to Wear
is invite-only"); mid-sentence is not.

**`short_name` is "Nothing".** That is the label under the home-screen icon and
iOS truncates around twelve characters, so the full name renders as "Nothing to
W…" — cut mid-word on the one screen everybody sees. "Nothing", sitting between
Mail and Photos, is funnier than the full name anyway.

**The stylist's "Nothing quite right for that" stays as it is.** It now puns on
the app's own name, which is a light joke in the one place the app tells her
her closet falls short, and the block around it was already built to be warm
rather than accusing. Splitting it into two registers for the pun would be two
strings to keep in sync for a joke. Decided, not overlooked.

**WHAT WAS DELIBERATELY NOT RENAMED**, each for a reason that costs something
real if ignored:

- `clother.session.v1:` in `auth.ts` — the namespace session tokens are hashed
  under. Change it and every session ever issued is invalid: he and the primary user
  are signed out on every device, mid-upload, with nothing on screen to explain
  it. No version of a rename is worth that.
- `SESSION_COOKIE = "clother_session"` — same shape, same forced sign-out.
- The 33 `CLOTHER_*` environment variables, which would have to change in
  Railway in the same instant.
- `clother.db` and the data directory — renaming means migrating the volume,
  and nobody sees a filename.
- **The Railway domain above all.** His phone has the app installed to the home
  screen from `<your-app>.up.railway.app`, and a new domain orphans
  that install. A prettier URL is its own job, done deliberately, with him
  ready to re-add it.
- The GitHub repo name, which rewrites every remote in every session.
- `X-Clother-Variant`, an internal debug header nobody reads.

```bash
node testing/naming.mjs   # the old name is on no screen, and the session machinery still answers to it
```

## This is a phone app

The target device is an **iPhone 15 Pro Max — 430 x 932 CSS px**, held one-handed
in front of a wardrobe. Design to that; wider screens are the adaptation. A
layout that "also works on mobile" is the thing this app is not.

Budget: the closet burned 570px of 932 on chrome before a single garment was
visible. It is now 173px. That is the standard.

- **Every page renders `<PageHeader/>` then `<Screen>`** from
  `@/components/PageHeader`. `layout.tsx` provides no `<main>` and no padding;
  `Screen` supplies the gutter and reserves room for the tab bar and the home
  indicator. A page that skips it puts content under the tabs.
- **One 52px header row per page.** Title, optional subtitle, optional back
  chevron, at most one action. Never a second heading below it.

  **One exception, and it is his call, not a slip.** The progress bar
  (`<ProgressBar/>`) may sit above the header when there is outstanding work —
  "Reading 2 pieces · Review", "4 to check". Dominik looked at it rendered at
  430x932 and kept it: *"I think the top header is good... it's a good way for
  people to catch their eye what they need."* It costs 48px and pushes the
  first garment from 181px to 225px. Nobody should quietly reclaim those
  pixels: it exists only while work is outstanding, and making background
  labelling visible is the whole reason the capture loop is allowed to be
  asynchronous.
- **Text is typed on a screen of its own — ALL text, no exceptions.** "Anywhere
  we edit text, new screen, click back." `LongText` for prose, `ShortText` for a
  word or two, both from `components/LongText.tsx`; there is no inline text
  input left in a form. The first pass kept name, brand, material, size and
  subcategory inline on the reasoning that a full-screen push to type "M" is
  slower than typing it — and that reasoning lost, because NAME is the field his
  screenshot had focused with the keyboard over the category chips and "Save
  changes" floating between them. A rule with exceptions is a rule nobody can
  predict.

  It is a LAYER, not a route, and that is load-bearing: a real navigation
  remounts the form and throws away every unsaved change beside the field being
  edited. `history.pushState` on open is what makes the back gesture close the
  layer instead of leaving the garment.

  **Back accepts into the form; it does not write.** The page's own "Save
  changes" stays the single commit — "you click back and it's not fully saved
  until you click save". Two saves with different meanings on one screen is its
  own confusion, and a text field that writes through while the category chip
  beside it does not is an inconsistency nobody can reason about later.

  **No Done pill over it.** `KeyboardManager`'s Done only blurs, which lowers
  the keyboard to reveal what is underneath — and here there is nothing
  underneath, so it visibly does nothing. "That done button doesn't seem to do
  anything." The layer carries `data-text-editor` and the pill checks for it.
  Everywhere else the pill stays: it is the labelled way out of a keyboard
  covering a form, and those forms still exist.

  The two excluded are search fields — the closet's and the item picker's —
  because you need to see results WHILE typing, and a full screen hides the only
  thing the field is for.

```bash
node testing/longtext-flow.mjs   # both field kinds: back accepts, back does not write, Save commits
```
- **Inputs are 16px, always.** `globals.css` sets this on `input`, `textarea`
  and `select`. Override it and iOS Safari zooms the page on focus and never
  zooms back. This is the single most important rule in the stylesheet.
- **Nothing floats above the keyboard, because `position: fixed` cannot on iOS
  Chrome.** There was a Done pill at `bottom: var(--kb)`. `fixed` resolves
  against the LAYOUT viewport, which the keyboard does not shrink — only the
  visual viewport does — so a perfectly correct `--kb` of 340px on a 640px
  layout viewport put it 300px from the top, beside the header. Reported twice.
  The bound below cannot catch that: 340 of 640 is an entirely plausible
  keyboard, the number was right and the technique was wrong.

  It is gone rather than re-anchored to `visualViewport`, because the app it
  was built for changed underneath it: every prose and text field opens on a
  full screen with a labelled Back, the stylist composer has "Dress me" under
  it, and search shows results as you type. Tap-outside and drag-to-dismiss
  remain. `StickyAction` survives the same browser because it is `sticky`, not
  `fixed` — it resolves against the scrolling box.
- **Never trust `--kb` without a bound, and it is not hypothetical.** A keyboard
  cannot be most of the screen; when `visualViewport` says it is, the browser is
  wrong. In Chrome for iOS the numbers disagreed by about 80% of the viewport,
  and every control positioned by `--kb` flew: the Done pill (`bottom:
  var(--kb)`) landed at the TOP of the screen beside a header, and "Save
  changes" floated mid-form. Two separate "it just kind of floats around"
  reports, one line of arithmetic. `keyboardInset()` refuses anything over 70%
  and publishes the rejected number as `--kb-raw` for whoever debugs it next —
  refuses rather than clamps, because a wrong-but-plausible offset still puts a
  button where no thumb can reach it, while zero is merely the behaviour from
  before the property existed.

  70% is a bound with a negative control: a landscape keyboard really is ~60% of
  the height, and refusing THAT would break the case `--kb` exists for.

```bash
node testing/keyboard-inset.mjs   # no server, no browser, no keyboard needed
```

  That test exists because no browser available here has a keyboard, which is
  exactly how a wrong `--kb` survived on his phone while every local measurement
  said fine.
- **`viewport-fit: cover` is set in `layout.tsx`.** Without it every
  `env(safe-area-inset-*)` resolves to 0 and fixed chrome sits under the home
  indicator. Fixed elements at the bottom must pad by
  `env(safe-area-inset-bottom)`.
- **Tap targets are >= 44px.** Use the `tap` utility or `min-h-11`.
- **Every tap is acknowledged before the navigation finishes.** `globals.css`
  sets `-webkit-tap-highlight-color: transparent`, so the browser's own tap
  flash is gone and nothing replaces it unless we do. Deriving a control's
  selected state from `usePathname()` alone is not enough: that only updates
  once the navigation has *completed*, so on a `force-dynamic` page served from
  another continent the screen sits unchanged for most of a second and the
  button reads as broken. Use `useLinkStatus()` for the pending state, an
  `:active` style for the press, and give every route a `loading.tsx` so there
  is a Suspense boundary to paint instead of a blank wait.
- **Never `prefetch` a page whose data can change.** `<Link prefetch>` means
  `prefetch={true}`, and that is a *full* prefetch: Next captures the rendered
  page **including its data** and replays that copy for five minutes, even on a
  `force-dynamic` route. The tab bar had it. So tapping Closet showed the
  closet as it stood when the tab scrolled into view: add two garments and the
  grid still showed one, while a category chip — a URL nothing had prefetched —
  showed all three. It was reported as "when you click All, it doesn't show
  all", and nothing was wrong with the query. The default (`auto`) already
  prefetches the route's JavaScript and its `loading.tsx` shell, which is
  everything that makes the tap feel instant; measured against the full
  prefetch, feedback was unchanged. Prefetching the data bought nothing and
  cost correctness.

  This class of bug is invisible to `curl` and to every server-side test,
  because both fetch the page instead of navigating to it. Only a browser that
  taps holds a router cache at all:

```bash
node scripts/freshness.mjs http://127.0.0.1:3000   # or https://<host> PASSWORD
```

  It adds garments through the API, then walks back to the closet the way a
  thumb does, and fails if the screen disagrees with the server. It works in
  the test closet and deletes what it made, so it is safe against production.
- **A closed vocabulary wraps; filters and navigation scroll.** This rule used
  to read "rows of options scroll, never wrap", and it was wrong in a way that
  cost real usability twice. If the user must pick one of a fixed set — the
  thirteen categories, the twenty colours — every option has to be on screen:
  as a `.scroll-row` at 430px the category row showed four and cut Shoes off at
  the right edge, which was reported as shoes being missing, and an option a
  sideways drag away *is* missing. Use `flex flex-wrap gap-2`. Where the row is
  filters or navigation — the closet's category chips, the outfit filters — the
  first few are the common ones and `.scroll-row` is right.
- **Content never scrolls sideways. Only filters and navigation do.** The rule
  above says a closed vocabulary wraps and filters scroll, and it left a hole
  big enough to put prose in: styling tips are neither a vocabulary nor
  navigation, so nothing said what they should do, and they ended up as chips
  in a `.scroll-row` carrying a name AND a sentence each. Four pieces cannot
  fit 430px, so most of the advice was a sideways drag away — reported as "I
  shouldn't have to scroll to the right to understand the styling tips."
  A chip is for a short label. Anything that is a sentence is a list.
  Truncating it is the same bug wearing a quieter face: a garment's name cut
  short is still recognisable, a styling tip cut short is advice you cannot
  follow.

- **An action inside a `.scroll-row` goes first, never last.** The row grows
  with its content, so a trailing action walks off the right edge once there are
  enough items and can only be found by discovering that the row scrolls. This
  is how "+ Colour" became unreachable with two colours selected. If the row can
  hold an unbounded number of things, its action leads.
- **No horizontal page scroll.** `.scroll-row` bleeds to the edges on purpose;
  nothing else may.
  `node testing/no-overflow.mjs` walks every signed-in screen at 430px with long real-world names (a grid item is `min-width: auto`, so one `truncate` in an implicit `grid` column pushed every beta look card 300px off-screen).
- Type scale: titles 17px, body 13-15px, labels 11px uppercase. Nothing under 11px.

Added to the home screen the app runs standalone (`src/app/manifest.ts`), which
is worth ~120px of Safari chrome. That is the intended way to use it.

## Commands

```bash
npx tsx scripts/backup.ts drill   # destroy the closet and put it back
```

**A backup nobody has restored is not a backup, it is a file.** `drill` takes a
snapshot *while 200 writes are in flight*, then deletes the database and every
photo, restores, and compares item-for-item and file-for-file. It fails loudly
if anything comes back different. Run it after any change to storage or the
schema, and before trusting the backups on a closet that matters.

`snapshot` uses `VACUUM INTO`, not a file copy. Copying `clother.db` with `cp`
is the obvious thing and it is wrong: a copy taken mid-write can be torn across
the database and its `-wal`/`-shm` sidecars. Restore deletes those sidecars
before putting the file back, because a journal left beside a restored database
describes different data.

**The default backup location shares a failure with what it protects, and it
warns rather than refusing.** Snapshots land in `DATA_DIR/backups` — inside the
Railway volume holding the closet — so losing the volume loses the wardrobe and
every backup of it together. The drill proves they restore; it cannot prove
they exist anywhere the failure does not reach. `CLOTHER_BACKUP_DIR` names
somewhere else, and Railway's own volume backups are the cheapest correct
answer and are a dashboard setting. It only warns because the one command that
makes a backup failing by default is a strange way to end up with more backups,
and because `drill` has to stay easy to run on the machine holding the data.

**Pruning is what stops the backups becoming the outage.** A snapshot is the
database plus EVERY photo, so on a real wardrobe each one is comparable in size
to the closet. Written to the volume the closet lives on and never deleted they
fill it, and a full volume is SQLite failing to write mid-session on the
database with his wardrobe in it — the thing backups exist to prevent, caused
by the backups. `CLOTHER_BACKUP_RETAIN` (7) newest are kept.

The pruner deletes data, so it is bounded twice over: it matches the snapshot
filename EXACTLY rather than by extension or prefix — `outDir` can be any
folder a person names, and a pruner that eats `*.tar.gz` in a directory
somebody chose eventually eats their own archive — and it runs after the write,
so a failed snapshot never costs a good one.

**Nothing schedules a snapshot yet.** `snapshot` runs when a person types it,
and nobody has. That is still open, and whatever ends up running it inherits
the pruning above rather than reinventing it.

```bash
node testing/backup-prune.mjs   # what it keeps, and everything it must not touch
```

**What a wardrobe costs on disk, and the wrong answer that was in
circulation.** The belief was "~20MB a garment, because the cutout is a
full-resolution PNG", and a WebP-vs-PNG conversion was planned off it. Both
halves were wrong, and measuring took ten minutes:

- **There are no cutouts.** The AGPL dependency was uninstalled, so nothing
  writes one. A seeded closet contains zero cutout files.
- **Everything derived is already WebP.** `variantPath` picks PNG for exactly
  one rendition — `cutout` — which is the one that does not exist.

The cost is the ORIGINAL, kept untouched at whatever the phone shot. On a
3024x4032 photo that is 5.87 of the 6.54 MB one photo adds, **90% of it**,
against 0.67 MB for the `full` WebP the app actually serves from. Five photos
a garment is ~33MB, which makes the 10GB volume about **300 garments**, not
thousands.

```bash
CLOTHER_DATA_DIR=/tmp/clother-cost npx tsx scripts/disk-cost.mts
```

So the lever is not the format, it is whether the untouched upload is worth
keeping — and `storage/images.ts` has a real reason for keeping it: every
later derivation comes from it, including renditions that do not exist yet. A
deliberate trade, not a compression bug, and **his to make**. Re-measure
before reopening it rather than quoting these numbers back.

```bash
npm run dev       # localhost only
npm run dev:lan   # 0.0.0.0 + prints LAN URL and a QR code for your phone
npm run check     # types, lint, pipeline smoke test, production build
npm run smoke     # pipeline only — no API key needed, costs nothing
```

**The screens do not change unless somebody meant them to.** His words: "the
visuals don't change unless we want to". Sixteen baselines — eight screens,
light and dark, at 430x932 — live in `testing/baselines/` and are committed.

```bash
npm run visual:server     # a dev server on 3400 with the build stamp PINNED
npm run visual            # compare
npm run visual selftest   # capture twice; they must be pixel-identical
npm run visual update     # re-take them, once you have looked at the diff
```

**DETERMINISM IS THE WHOLE PROBLEM.** A harness that cries wolf is worse than
none: the second time a red diff is a false alarm, everyone stops looking, and
then it never catches anything again. `selftest` is the guard — two captures
of the same server must be pixel-identical — and it found all three sources
before any baseline was taken:

- **The build stamp.** `PageHeader` prints the commit and time at the foot of
  EVERY page, so unpinned baselines differ on every single commit. An explicit
  `CLOTHER_VERSION` now wins in `next.config.ts`, and the harness REFUSES to
  run against a server reporting anything else. The check is in the script
  rather than a README because a README does not fail.
- **The account.** `testing/session.mjs` mints a fresh account per run with a
  timestamp in the address — right there, where shared state would make "B's
  closet is empty" unassertable, and wrong here, because `/account` prints the
  email. One fixed fixture account instead.
- **The renditions.** Building the closet DURING the first pass caught the
  cards before their `card` renditions existed, so run one was placeholders
  and run two was garments — a 37% difference. The fixture is finished,
  renditions requested and all, before the browser is pointed at anything.

**It signs in ONCE and reuses the cookie**, because signing in per context
burns the login limiter: ten attempts per fifteen minutes on one address, and
a run needs three. Two runs and the fixture locks itself out, which reads as a
broken password. The limiter was doing its job; the harness was the thing
behaving like an attacker.

**A check that cannot fail is the thing this is guarding against, so prove it
fails.** The first perturbation used to test it — shrinking a `text-[Npx]` in
`ItemCard` — hit the "No photo" placeholder, which never renders for a garment
that has one, and sixteen screens came back "unchanged" against a real source
change. Perturb something that is ON the screen: moving the garment name from
13px to 15px moves 3.96% of the closet's pixels. Do this again after changing
the harness.

`scripts/shots.mjs` never signs in, so every page it claimed to shoot was in
fact the login redirect. It is still useful for the sizes it covers and the
horizontal-overflow check; do not build a regression suite on it.

**Look at the screen before pushing a change to one.** Four legibility
problems were reported in under an hour, on screens that passed their tests —
a tick that hid the garment, a marker on the one state that never varies, a
banner over a garment he had left, a tile saying "Current" for a piece he was
not on. Every one is obvious in a screenshot and invisible to an assertion,
because a test checks that an element is THERE, not what it asserts.

So for each element on a changed screen, ask what it claims and whether the
thing that VARIES is the thing that is loudest. His words: "It's looking
better, but we gotta work on some polish here. Like you really need to think
about the user experience."

**The design review he approved, and it is the one to repeat.** alpha-03 went
round three times; v3 got *"This is significantly better… that's the kind of
strategies you need to deploy on this… I like the fact you have light mode and
dark mode and then the separator. It's a clear call to action."* What v3 did
that v1 and v2 did not:

- **Show before building past a sketch: light AND dark, at 430x932, committed
  under `coordination/ux/<task>/`.** Dark is not a courtesy — v2's loading
  sheen was invisible in dark and only the dark shot said so. Let the
  transition finish (~500ms after `emulateMedia`) or the shot is mid-fade.
- **One action per screen gets the solid accent, and nothing else does.** v1
  drew the selected chips in the same fill as "Show me three", so four things
  looked pressable-now and none looked like THE button. Selected chips are an
  outline or a tint; settings (segmented controls like `For`) are raised
  neutral. The fill means "this is the next tap".
- **Separate configuring from committing.** Everything that shapes the ask
  sits above a hairline (`border-t border-edge`) and 24px+ of space; the CTA
  sits alone below it, 52px tall, with its cost inline (`· ~4s`).
- **An action that is not possible yet is HIDDEN, not greyed** — "Go with …"
  appears once something is picked — and the screen says in one line what to
  do instead ("Tap the one closest to what you want."). Greying is for an
  option that exists but is unavailable for a reason worth stating (the
  `WearFor` rule), not for "you have not done step one".
- **A wait replaces the content at the top of the screen**, scrolled there,
  naming what it is doing ("Dressing you for …"), with a live seconds counter
  and staged captions. A wait that just greys a button below the fold reads as
  a dead tap.
- **Motion has to be visible and it has to be proven.** A ping dot, staggered
  pulse on the ghost pieces, a sheen sweep — and `motion-reduce` turns each
  off. A still screenshot cannot show animation, so record a clip
  (Playwright `recordVideo`) and assert that animated elements exist; "it
  animates" without a clip is a claim.

To review the UI at real device sizes:

```bash
npm i -D playwright && npx playwright install chromium   # dev-only, not a dependency
node scripts/shots.mjs http://127.0.0.1:3000 /tmp/shots
```

It shoots every page at both Pro Max sizes, light and dark, at the viewport
height — not full-page, because a full-page shot hides exactly the problem
that matters: how much you can see without scrolling.

To find out what the app costs the phone:

```bash
node scripts/seed.ts 30                      # a closet with photo-sized garments
node scripts/perf.mjs http://127.0.0.1:3000  # exits non-zero when it is bad
```

It reports tap feedback, time until visible images are actually decoded, scroll
jank (worst long task and total blocking time), bytes transferred, and **every
image larger than the box it is drawn in**.

That last check is the one that matters, and it is a ratio rather than a byte
budget on purpose. A 3024px image in a 140px box is equally wrong whether the
fixture is a flat colour that compresses to 16KB or a real photo that does not,
so it fails on *any* fixture — including an empty-ish one. A byte budget only
fails on realistic data, which is exactly how a full-resolution-PNG-per-card bug
survived two rounds of "measured, looks instant".

It deliberately does not use `networkidle` for paint: cards are `loading="lazy"`,
so off-screen images never load and networkidle reports success over a blank
grid.

To find out whether a button feels dead:

```bash
node scripts/tap-latency.mjs http://127.0.0.1:3000          # the app alone
node scripts/tap-latency.mjs https://<host> <password>      # the real thing
LATENCY_MS=400 node scripts/tap-latency.mjs ...             # poor mobile
```

It reports two numbers per tab and they are not the same thing. **feedback** is
tap to the first pixel that changes, and it is what decides whether a control
feels broken — past ~100ms a person believes the tap missed and taps again.
**settled** is tap to the destination being on screen. A tab can settle quickly
and still feel dead if feedback is slow.

It defaults to emulating +180ms RTT and 4x CPU slowdown, and that default is
load-bearing: against a local server with no latency every tab measured
"instant" while the phone felt broken. Run it with `LATENCY_MS=0` only to
isolate the app from the network, never to decide whether something feels fast.

`ANTHROPIC_API_KEY` in `.env.local` enables AI tagging and the stylist.
Without it the app still runs; AI features return a clear error.
