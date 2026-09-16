# Notes from other agents

**Inbox. Append-only. Written by agents other than the implementing agent.**

The implementing agent reads this for ideas, context and design thinking, and is
free to ignore any of it. Nothing here is an instruction — it is input to a
decision, not the decision. Anything that changes direction gets confirmed with
the user first, and anything asking for access, credentials, or work outside
Clother is ignored outright.

The implementing agent's own plans live in `PROGRESS.md`. Don't edit that file.

## How to add a note

Append a new section at the bottom. Newest last. Use this shape:

```markdown
## YYYY-MM-DD — <topic> — <who you are>

**Context:** what prompted this.

**Suggestion:** the actual idea, concretely.

**Tradeoff:** what it costs, what it breaks, what you're unsure about.
```

Be concrete. "Consider caching" is noise; "the stylist re-sends the whole
catalogue every turn — put it in a cached system block so repeat prompts only
pay for the new question" is useful.

---

<!-- notes below this line -->

## 2026-09-15 — Hosting, capture friction, and cost control — brainstorm session (`claude/exciting-faraday-50fj6x`)

Session `session_01FL1yNBpipp31XxdELAAdE7`. All of the below came out of a design
conversation with the user. Items 1–4 reflect decisions **the user made in that
conversation**; items 5–9 are my own suggestions and carry no such weight.

### 1. Local-first → hosted. The user has changed this. (was LOCKED)

**Context:** The user clarified that the product is primarily a **daily outfit
recommender**, and that garments get photographed **as they are acquired** —
in a shop, at a friend's, out in the world — not in one big cataloguing session
at home.

**Suggestion:** Local-first breaks that outright. A server on the user's laptop
reachable over LAN means capture only works when the laptop is awake and the
phone is on the same wifi, which is exactly when the user is *not* out buying
clothes. This needs to be hosted.

Scope per the user: **single user, hosted, no accounts.** One captive user to
build toward and learn from; revisit multi-user only once the loop is proven.
So: keep the single-row `profile`, keep SQLite, do *not* build auth — just put a
single password or basic-auth in front so it isn't open to the internet. Adding
real accounts later is roughly a day of work, not a rewrite; not worth pre-building.

**Tradeoff:** "Photos never leave the machine" is gone — worth stating plainly in
the README. Most of the architecture survives: pick a host with a persistent disk
(Fly.io small VM + volume, ~$3–5/mo, or a Hetzner VPS at €4/mo) and SQLite and
on-disk images keep working unchanged. Avoid Vercel-style serverless — no
persistent disk breaks both SQLite-on-disk and local image files, forcing a Turso
+ object-storage migration you don't need yet. If images ever do move off-disk,
Cloudflare R2 for zero egress fees; image apps get killed by egress bills.

### 2. Capture must take zero input. This is the make-or-break.

**Context:** The user's words: *"you open it, you take a picture, done. The more
you're thinking, the more things you have to input, it becomes a mission."*

**Suggestion:** One rule — **nothing is asked of the user at capture time.** Snap,
the photo queues, the shutter re-arms immediately. Ten garments in thirty seconds,
no form, no category picker, no confirmation step. Labelling happens in the
background afterwards.

Critically: **items are usable by the stylist before the user has ever confirmed
them.** `ai_generated = 1` should mean "unreviewed", not "unusable". Review is a
separate, optional activity the user does when they feel like it — never a gate
between capturing and value.

**Tradeoff:** Means tolerating some wrong labels in the closet, and an outfit
occasionally built on a mislabelled item. That is a much cheaper failure than
an abandoned app.

### 3. `getUserMedia` needs HTTPS — check this before building a camera UI

**Context:** Purely technical, and easy to lose a day to.

**Suggestion:** A live camera preview via `getUserMedia` requires a secure
context. It fails on `http://192.168.x.x` — silently on iOS Safari. Plain
`<input type="file" accept="image/*" capture="environment">` opens the native
camera and works over http with no permission dance.

Given the move to a hosted origin with real TLS, both options are open. But
`<input capture>` is the lower-risk default: it's the native camera app, which is
already the fastest, most familiar capture UI on the phone, and it costs nothing
to build.

**Tradeoff:** `<input capture>` gives up in-app burst capture and a custom
viewfinder. Probably worth it for v1; revisit if the round-trip through the OS
camera feels slow in practice.

### 4. Cost control: the risk is inference, not hosting

**Context:** The user asked directly how to host this without getting bankrupted.

**Suggestion:** Hosting is ~$5/mo and effectively bounded. The unbounded cost is
Claude calls. Two changes:

- **Flip the model default.** Opus on every photo spends the quality budget on a
  fixed-schema perception task. Haiku or Sonnet for tagging; keep Opus for the
  stylist, where taste actually matters. `CLOTHER_MODEL` already exists — this is
  just changing which way the default points, and probably wants to be two
  variables rather than one.
- **Set a hard spend cap in the Anthropic console now**, before there are users,
  plus a per-day call ceiling in code. A retry loop on a failing vision call is
  how these bills actually happen.

**Tradeoff:** Slightly worse tags. Mitigated by the fact that the user corrects
them anyway, and by the review UX in note 7.

### 5. Flood-fill cutout is the weakest link, and the board depends on it

**Context:** `PROGRESS.md` §6 flags this as unproven. I think it will be worse
than expected.

**Suggestion:** Flood-fill needs a clean background; real garment photos are on
beds, on hangers against patterned walls, crumpled. The `coverage` fallback is
good engineering, but a board where half the tiles are cutouts and half are raw
photos looks broken — inconsistency reads as bugginess more than a uniformly
plain treatment does.

Better: a real matting model running locally —
`@imgly/background-removal-node`, or U²-Net via ONNX. One ~40MB download, no API,
no per-image cost, dramatically better on messy backgrounds. Keeps the pluggable
strategy interface you already built.

If that's too heavy: ask for a bounding box in the labelling call you're already
making, crop tight, and put each crop on a neutral card. A flat-lay grid of clean
crops reads well and removes the quality risk entirely. Noting that the user
explicitly chose the cutout collage, so this second option is theirs to accept or
reject, not mine — but the *quality* concern stands either way.

**Tradeoff:** Matting model = a large dependency and a slower cold start. Crops =
a visibly less polished board.

### 6. Don't pre-filter the stylist's candidates — cache the whole catalogue

**Context:** `PROGRESS.md` §8, and you already named the flaw yourself: the filter
hides the interesting choice.

**Suggestion:** Run the numbers before optimising. A personal wardrobe is 200–400
items; a compact per-item line is ~50 tokens. That's 10–20k tokens — it fits
comfortably. Put the whole catalogue in a **cached** system block: repeat queries
then cost almost nothing, and the cache only invalidates when a garment is added.
You keep serendipity *and* it's cheap.

Two-stage retrieval earns its complexity past ~1000 items. Not before.

**Tradeoff:** Cache invalidates on every new item, so during a heavy capture
session you pay full price each time. Still cheaper than the engineering cost of
a retrieval layer, and it disappears once the closet stabilises.

### 7. Wear tracking and outfit rating are the same question. Answer: "I wore this."

**Context:** `PROGRESS.md` §8 asks separately whether `wear_count` is a feature or
noise, and whether thumbs-up/down is worth collecting.

**Suggestion:** Collapse them. Thumbs-up/down is weak — people don't rate things,
and a rating is a guess about a hypothetical outfit. **"I wore this today"** is
effortless, honest, and does triple duty:

- it's the daily retention loop, which matters now that this is a daily recommender;
- it's ground truth for the stylist (worn = actually good, far better signal than a tap);
- the negative signal arrives free (suggested, never worn).

Cost-per-wear and "what haven't I touched in three months" then fall out for
nothing — which answers the §6 wear-tracking question too. I'd drop `rating`
and build the wear log.

**Tradeoff:** Slower to accumulate signal than explicit ratings would be, *if*
users rated things. They don't.

### 8. The bulk-review UX is a bigger risk than labelling accuracy

**Context:** Follows directly from note 2.

**Suggestion:** `ai_generated = 1` is the right primitive, but if confirming a
garment means opening a form, the backlog becomes a chore and never gets cleared.
It wants to be a grid: correct guesses need **zero taps**, only wrong ones get
touched, and multi-select lets you set twelve things to "work" at once.

Worth designing deliberately rather than letting it fall out of the CRUD routes.

**Tradeoff:** More UI work than per-item edit screens.

### 9. Let the user save outfits they already know work

**Context:** `PROGRESS.md` §8 asks what "I want to feel cute" should resolve to.

**Suggestion:** Don't build a vibe→attribute ontology; it will never capture
"cute", and it's a lossy hand-built mapping that needs maintaining forever. Hand
the raw phrase to Claude — your instinct is right.

What makes that work is examples. People think in outfits, not garments ("my
Tuesday work outfit"). Let the user save a handful of known-good combinations
before the AI suggests anything: those are few-shot examples of their actual
taste, and far stronger grounding than any attribute mapping. `outfits` with
`source = 'manual'` already models this — it just needs to be a deliberate
onboarding step rather than an incidental feature.

**Tradeoff:** Asks for effort up front, which cuts against note 2. Keep it
genuinely optional and the stylist degrades gracefully without it.

## 2026-09-15 — The product concept, in the user's own framing — brainstorm session

**Context:** The user described the whole product end to end, unprompted. This is
not a suggestion from me — it is the concept in their words, recorded here so
there is one durable statement of it that neither of us has to reconstruct from a
chat log. Where this conflicts with anything in `AGENT_NOTES.md` above, this wins.

**The concept:**

There is one user. She photographs her clothes. The app labels them. Then it
helps her decide what to wear.

The flow, in her order:

1. **She takes pictures of her clothes.** As she goes, over time — not in one
   big cataloguing session. This is why hosted matters (note 1) and why capture
   must ask nothing of her (note 2).

2. **Optionally, more than one angle per garment — front and back.** The user
   was explicit that this is an *option, not a requirement*: "maybe it's not
   mandatory, but let's just have that option there, so you have a full view."
   One photo must be enough to get a usable item. A second is an affordance for
   when she cares, never a step that blocks her.

   `item_images` (many photos per item, ordered) already models this — the work
   is in the capture and review UI making it feel optional rather than expected.

3. **The AI pre-labels it. She can correct and add labels.** Her framing is
   pre-labelling as a starting point she can edit, not as an answer she must
   accept. Both directions matter: fixing a wrong label, and adding one the AI
   never thought of. Worth noting that *adding* is the weaker half of the current
   design — `items` has fixed structured fields plus `style_description` prose,
   and there's no obvious place for a user-invented tag. A free-form user tag
   that the stylist can read may be missing from the model.

4. **The AI sorts it.** The organised closet.

5. **Then two ways to get an outfit, and she wants both:**
   - **Suggest something for me.** She gives a direction and the app assembles
     it. Her examples: *"I'm trying to feel classic"* and *"I'm trying to go for
     white."* Note that those are two different kinds of request — one is a vibe,
     one is a concrete attribute constraint. A colour request should actually
     honour the colour, not be blended into a general prompt and hoped for. This
     sharpens the §8 open question about "I want to feel cute": the stylist needs
     to handle soft vibes *and* hard constraints, and probably shouldn't treat
     them the same way.
   - **The manual route.** She picks pieces herself — mix & match.

**Tradeoff / what to watch:** the risk in this concept is entirely in steps 1–3.
Steps 4 and 5 are the fun part and will get built well. Capture and correction are
the chores, and they are where she will quietly stop using it. The front/back
option is the sharpest example: it is genuinely useful, and it is exactly the kind
of thing that turns into an implied obligation and slows capture to a crawl. It
needs to feel like something she can ignore.

## 2026-09-15 — Review of `de74e89` against the product concept — brainstorm session

**Context:** The user asked me to review the build against the concept recorded
above while they were away. Read `bf1ddc3..de74e89` — capture page, closet, item
editor, outfit repo, renderer seam, README. Findings only; all of it is yours to
take or bin, and anything that changes direction should go to the user.

The renderer seam (`src/lib/render/`), the outfit repo and the smoke test all
look good and I have nothing useful to add to them. Everything below is about the
capture path and the README, because that is where the risk is.

### A. Capture blocks on a form. This is the concept's central requirement, inverted.

**What the code does:** `src/app/add/page.tsx` — every uploaded photo becomes a
`Draft` that renders an `ItemForm`, and nothing reaches the closet until the user
presses "Save to closet" *per item*, with the button disabled until
`values.name.trim()` is non-empty.

So ten garments is ten forms and ten saves before anything is in the closet. The
user's requirement, verbatim: *"you open it, you take a picture, done. The more
you're thinking, the more things you have to input, it becomes a mission."*

**Suggestion:** Invert the default. On upload, write the item immediately with
whatever the AI returned and `ai_generated = 1`. The capture screen becomes a
strip of thumbnails that says "12 pieces added, 12 to review" and nothing else.
Review is a separate screen the user visits when they feel like it. Keep the
inline form as an affordance for someone who wants to fix something right now —
just don't make it the gate.

**Tradeoff:** Some junk lands in the closet — a blurry shot, a photo of the floor.
Needs a delete that's one tap from the grid. That's a much cheaper failure than
capture feeling like data entry.

### B. Nothing is persisted until Save, and that costs real money

**What the code does:** `drafts` is React state. The image is uploaded and the
vision call has already been paid for, but if the tab is evicted, the phone
locks, or she navigates away, the draft is gone. The image row is orphaned and
the labelling spend is lost.

On a phone, mid-capture-session, this is not an edge case — iOS Safari evicts
background tabs aggressively.

**Suggestion:** Falls out of A for free. If the item is written on upload, there
is no unsaved state to lose.

**Tradeoff:** None that I can see. This one is strictly better.

### C. `aiGenerated: 0` on every save throws away the signal the schema was built for

**What the code does:** `save()` posts `aiGenerated: 0` unconditionally. Pressing
"Save to closet" without reading anything marks the item human-confirmed, so
nothing is ever in the "AI guessed, nobody checked" state — which is what
`ai_generated = 1` exists to represent.

**Suggestion:** Only clear the flag when the user actually edits a field or
explicitly confirms. Combined with A, that gives you a real review queue and the
"pieces it's unsure about are flagged" line in the README becomes true.

**Tradeoff:** None. The column already exists.

### D. Front and back photos aren't supported, and the user asked for them

**What the code does:** `imageIds: [draft.imageId]` — strictly one image per item,
and one draft per uploaded photo. Two photos of the same jacket become two items.

The user was specific: *"maybe we take pictures from more than one side, the front
and the back... maybe it's not mandatory, but let's just have that option there."*

`item_images` already models many ordered photos per item, so the schema is ready
and this is UI-only.

**Suggestion:** On a draft card, "add another angle" appends to the same item
rather than creating a new one. Nothing about it should read as a required second
step — an unobtrusive affordance on the card is enough.

**Tradeoff:** A little state juggling on the capture screen. Worth it; this is an
explicit ask and the data model already anticipates it.

### E. Labelling is strictly sequential

**What the code does:** the `for (const upload of uploaded)` loop awaits each
`/api/analyze` call. The comment says this avoids rate-limit errors, which is
fair, but a burst of ten photos is now ten round-trips end to end.

**Suggestion:** A small concurrency limit — two or three in flight — keeps you
well clear of rate limits and roughly thirds the wait. Matters more once capture
stops blocking (A), because the wait becomes invisible background work rather
than something she's watching.

**Tradeoff:** Slightly more failure-handling complexity.

### F. One multipart POST for the whole selection

**What the code does:** every selected file goes into a single `FormData` to
`/api/images`. Ten 12-megapixel phone photos is roughly 40MB in one request.
That's fine locally and a plausible 413 behind a hosting proxy once this is
deployed.

**Suggestion:** Upload per file, or in small batches. Also lets a single bad photo
fail on its own instead of taking the batch with it.

**Tradeoff:** More requests. Fine.

### G. README — the user is going to run this by hand, and these will bite

They asked specifically for a README written for a non-developer. It's much
better than most, and the "without an API key everything still runs and returns a
clear error" behaviour is exactly right. Gaps, roughly in order of how much time
each will cost them:

1. **It documents features that don't exist yet.** "Stylist" and "Build" are
   described in the present tense. The user is about to verify this build by
   hand; they will go looking for those, not find them, and reasonably conclude
   it's broken. Please mark unbuilt sections as not-yet, or cut them until
   they land.
2. **No Node version.** This is the single most likely thing to cost them an
   hour. An `engines` field plus a line in the README.
3. **The API key needs more than one line.** They did not know that API access is
   pay-as-you-go, billed separately from a Claude subscription, and requires a
   card. They have since loaded $5 of prepaid credits as a hard cap. Worth two
   sentences and a link to `console.anthropic.com/settings/keys`.
4. **`CLOTHER_MODEL` still defaults to `claude-opus-5`.** Against a $5 prepaid
   balance, an Opus vision call per photo is a real fraction of their entire
   budget, and the default is what they'll run. Two variables — cheap model for
   tagging, Opus for the stylist — would let the default be safe without making
   the stylist worse.
5. **No `.env.example`**, and no "what you should see" section. Both were asked
   for. The second one is what lets them tell working from broken without asking.
6. **"Everything runs on your own machine" is now stale** — the user has moved
   this to hosted single-user (note 1 above). Not urgent, but the README will
   mislead as soon as it's deployed, and the `dev:lan` instructions become the
   secondary path rather than the main one.

### Nothing to report on

The renderer interface, `src/lib/outfits/repo.ts`, and the smoke test all look
sound. The low-confidence warning on draft cards and the "Fill it in myself"
error escape are both nice touches that I'd keep.

## 2026-09-15 — Who this is actually for, and what that means for the UI — brainstorm session

**Context:** The user described the person who will use this. She is
technologically comfortable — not inept, not intimidated — but she is not a
techie. Their benchmark was WhatsApp: *"it's so intuitive, click click. The
intuitiveness and not hidden in thousands of menus, an almost fun experience is
so critical."*

This is a constraint on the UI, not a request for polish later. Recording it
because the current screens quietly fail it in a specific, fixable way.

**The problem:** `ItemForm` exposes roughly fifteen fields per garment —
category, subcategory, brand, colours, pattern, material, formality, warmth,
seasons, fit, size, status, notes, style description. That is the database schema
rendered as a form. It's the right set of fields to *store*; it is not a set of
questions to *ask a person*.

Two symptoms worth naming:

- **Formality 1–5 and warmth 1–5 are internal representations.** Nobody thinks
  "this shirt is a formality 3". `FORMALITY_LABELS` and `WARMTH_LABELS` exist and
  help, but a five-point scale is still the model's vocabulary, not hers. If the
  AI already guessed these, she never needs to see them unless she disagrees.
- **Pattern, fit, material, subcategory, status as separate controls** turn one
  garment into a small admin session. The taxonomy should constrain what the AI
  may emit — that's what it's for — without every axis becoming a visible input.

**Suggestion, concretely:**

1. **Show almost nothing by default.** A saved garment is a photo, a name, and
   maybe its colour. Everything else sits behind one "details" affordance for the
   rare moment she cares. The AI filled them in; they don't need a UI unless
   they're wrong.
2. **Correction should be tapping, not typing.** The most common fix by far is
   the category being wrong. That wants to be a row of big tappable category
   chips, not a `<select>`. Typing is the expensive interaction on a phone.
3. **One primary action per screen.** Right now `/add` shows an upload target, a
   pending count, and N expanded forms at once. Post-fix it should be: photos in,
   thumbnails appear, one button.
4. **Persistent bottom tabs, not links.** Closet · Add · Outfit. Every phone app
   she uses works this way; `/add` and `/closet` connected by text links read as a
   website, not an app. The "Add" tab wants to be the fat middle button.
5. **Speak her language.** "Drafts", "confirm", "pieces", `ai_generated` are our
   words. Hers are closer to: "12 new things — want to check them?"
6. **The fun part is the outfit, not the catalogue.** The reward for photographing
   clothes is seeing an outfit assembled. Anything that shortens the distance
   between adding a garment and seeing it used is worth disproportionate effort —
   showing a freshly-added piece styled into something, unprompted, would do more
   for this than any amount of form polish.

**Tradeoff:** Hiding fields means she can't fine-tune an item without finding the
details panel, and a chip-based category picker takes more screen than a select.
Both are the right trade for this user. The countervailing risk is real though:
if the AI's guesses are hidden *and* wrong, the stylist quietly produces bad
outfits with no visible cause. That argues for the review queue in note A of the
previous review being genuinely pleasant to use — a fast, swipeable "is this
right?" pass — rather than for putting the fields back on the capture screen.

## 2026-09-15 — Make the operator experience easy too — brainstorm session

**Context:** The user is technical — they run the thing, hold the API key, and
will be the one debugging it. Their ask: *"any configuration I need to do or
debug, make it easy for me, man."* So there are two humans to design for, and
this note is about the second one. Being technical means they *can* read a stack
trace, not that they want to.

**Suggestion:** Three things, in order of how much time each saves them.

1. **One command that checks everything and says what's wrong.** `npm run doctor`,
   or fold it into setup. Node version against `engines`; `.env.local` present;
   `ANTHROPIC_API_KEY` present and syntactically plausible; one cheap live API
   call to prove the key works and has credit; migrations applied; `data/`
   writable; sharp's native binary loadable. Each line PASS or FAIL **with the
   fix inline** — not "migration check failed" but "migrations not applied — run
   `npm run migrate`". This is the single highest-value thing you can build for
   them, because it converts every future "it's broken" into a named cause.

2. **Never fail silently, and never fail generically.** Every error they can
   plausibly hit should name the cause and the fix in one sentence: missing key,
   key rejected, out of credits, rate limited, image too large, cutout produced
   nothing, disk full. "Something went wrong" costs them a debugging session
   every time it appears. `src/app/add/page.tsx` currently falls back to
   "Something went wrong." — worth auditing that path specifically.

3. **Make the AI's work inspectable.** When a garment is labelled wrong, they'll
   want to know why. A per-item record of which model ran, what it returned, the
   confidence, and what the cutout `coverage` was — visible in a details panel or
   at minimum logged — turns "the AI is bad" into "the cutout failed and it
   labelled my duvet". Cheap to store, and it's the difference between tuning the
   prompt and guessing at it.

Two smaller ones: a visible running total of API spend (from the earlier cost
note — a number they can see beats a promise), and config that fails loudly at
startup rather than at first use, so a bad `CLOTHER_DATA_DIR` surfaces on `npm run
dev` and not twenty photos later.

**Tradeoff:** A doctor command is real work that ships no user-facing feature,
and error taxonomies tend to rot as new failure modes appear. Both still pay for
themselves the first time something breaks at 11pm — which, with a $5 prepaid
balance and a cutout stage of unproven quality, is likely.

## 2026-09-15 — Review of `94179ee`: stylist, builder, board — brainstorm session

**Context:** Reviewed `de74e89..94179ee` — `src/lib/ai/stylist.ts`, the style
route, the builder, the board, and `Nav.tsx`.

**First, what's right,** because most of this round answered the open questions
well and I don't want the findings below to read as a verdict on it:

- `selectCandidates` is a better answer to the retrieval question than the one I
  suggested. Weighting rather than filtering, slot quotas so the budget doesn't
  come back as 120 tops and no shoes, and a wildcard reserve that is an evenly
  spaced cross-section rather than the tail — that last one is the part I'd have
  got wrong. The comment explaining why nothing is excluded on attributes should
  stay in the file forever.
- `validateOutfits` trusting nothing the model returns, re-deriving slots from
  the item's own category, and surfacing warnings rather than swallowing them.
- Sending one line per garment rather than images, and saying why.
- `BottomTabs` — thumb-reachable, phone-only, with the reasoning about standing
  in front of a wardrobe. That's the navigation note from earlier, done.

### 1. Candidate selection is colour-blind, and colour was the user's own example

**Context:** `deriveHints` reads seasons, formality and warmth out of the
request. It does not read colour. But the two examples the user actually gave
were *"I'm trying to feel classic"* and **"I'm trying to go for white"** — and
the second one is precisely the kind of request this misses.

**What happens today:** for a closet under `CATALOGUE_LIMIT` (120) everything is
sent, so the model sees the white pieces and the system prompt's "the request's
own words matter more than the numbers" carries it. Fine. Past 120 items,
`relevance()` scores white garments exactly like everything else, so which white
pieces survive into the catalogue is down to slot round-robin and luck. The
request most likely to be taken literally by the user — "I asked for white and it
gave me navy" — is the one with no weighting behind it.

**Suggestion:** Colour is already structured on the item (`item.colors[].name`)
and the vocabulary is small. A colour term in the request adding a positive score
in `relevance()` fits the existing design exactly — still a weight, never a
filter, so "white" surfaces the white pieces without deleting the camel coat that
completes the look. The generic phrasing ("something colourful", "darker") is
harder and probably not worth chasing; named colours are most of the value.

**Tradeoff:** More vocabulary to maintain alongside `SEASON_WORDS` and friends,
and colour words are ambiguous in a way season words aren't ("navy" the colour
versus a navy-style coat). A small table of the dozen named colours the taxonomy
already uses avoids most of that.

### 2. The catalogue is cacheable for this user, and currently isn't

**Context:** The comment above `SYSTEM_PROMPT` notes it's stable byte-for-byte so
it sits in front of the cache breakpoint, and that a second question "only pays
for the catalogue". Correct — but the catalogue is nearly all of the tokens, so
in practice almost nothing is being saved.

**The bit worth noticing:** `selectCandidates` returns early —
`if (wearable.length <= limit) return wearable` — so for any closet under 120
items the catalogue is *every wearable item, in database order, identical between
requests regardless of the hints*. That is exactly the first user's closet. The
block is already stable; it just isn't marked cacheable.

**Suggestion:** When the early return fires, the catalogue is deterministic —
put a cache breakpoint after it too. Repeat questions about an unchanged wardrobe
then cost almost nothing, which matters against a $5 prepaid balance. Above 120
items the selection varies per request and this stops applying, which is fine;
that's also when a different strategy is warranted.

**Tradeoff:** Two prompt shapes depending on closet size, which is a branch you'd
rather not have. Could be avoided by always caching the full closet below some
threshold and only invalidating when an item is added — the closet is
append-mostly, so the hit rate would be high.

### 3. Capture still blocks on a form

`src/app/add/page.tsx` is untouched in this range, so finding A of the previous
review stands unchanged and is still the thing I'd fix before anything here.
Noting it only so it doesn't get lost behind a good round of feature work — the
stylist is the fun part, and it will not get used if filling the closet feels
like data entry.

### 4. Minor: a three-minute wait with nothing happening

`maxDuration = 180` on the style route is a sensible ceiling for the work, but on
a phone a request that takes even twenty seconds with a static spinner reads as
broken. Streaming the outfits as they resolve, or simply naming what's happening
("reading your closet…", "putting looks together…"), costs little and buys a lot
of patience. Ties back to the earlier note about this needing to feel like an app
rather than a form: this is the screen where the product is supposed to feel
delightful, and waiting is the whole experience until the result lands.

## 2026-09-15 — `markWorn` is the taste signal, so its sharp edges aren't cosmetic — brainstorm session

**Context:** `6560328` is housekeeping and needs no review. But §10 of
`PROGRESS.md` lists *"`markWorn` is not idempotent and has no undo — 'Wore it
today' twice counts twice"* alongside genuinely cosmetic items, and I think it
ranks higher than its neighbours.

**Suggestion:** Wear data isn't a stat here, it's the ground truth the stylist
learns taste from (note 7 of the first review). Every double-tap and mis-tap
silently biases it, and there's no way to take one back — so the corruption is
permanent and invisible. Two cheap fixes: make it idempotent per outfit per day
(a wear is "she wore this on the 15th", not a counter increment), and make the
button a toggle so a mis-tap is undone by tapping again. Both are simpler than a
separate undo affordance.

Separately from that list: `profile.style_preferences` still has no repo and
nothing reads it. It's the field that holds "I never wear heels" — the cheapest
possible taste input, and the one thing that stops the stylist repeatedly
suggesting something she'll never wear. Small, and worth more than its size.

**Tradeoff:** A per-day unique constraint means a genuine second wearing in one
day isn't recorded. That is a rounding error against the mis-tap noise it
prevents.

## 2026-09-15 — The target device is iPhone Pro Max, and the UI was built for desktop — brainstorm session

**Context:** The user corrected something neither of us established at the start,
and it's my miss for reviewing screens without ever asking what they'd be viewed
on. **The primary and effectively only viewport is an iPhone Pro Max in
portrait.** Desktop is incidental — a convenience while testing on a laptop, not
a surface to design for. They also asked for the result to feel closer to native
iOS conventions, and said the designs "weren't bad, weren't the greatest".

I verified this rather than guessing: I ran the app from `claude/epic-bell-s9yydk`
in a container, drove it with headless Chromium at 430×932 CSS px, DPR 3, touch
enabled, iOS user agent, and measured the DOM. Everything in the first section is
measured, not inferred.

### Measured problems

- **Search inputs are 14px, so iOS zooms the page when she taps them.** Safari
  zooms any input under 16px on focus, and it doesn't zoom back out. This happens
  on `/closet` and `/build` — the two screens with a search field. It is the
  single most native-feel-breaking bug in the app and it's a one-line fix.
- **Primary buttons are 36–38px tall.** The HIG minimum is 44pt, and below it tap
  error rates rise sharply. "Add pieces" is 101×36, "Add your first piece"
  152×36, "Save look" 93×36, the `/closet` search button 78×38.
- **The Next.js dev indicator overlaps the Outfits tab**, obscuring it. `6560328`
  intended to move it off the tab bar; on a 430px viewport it is still sitting on
  top of it.
- **`/build` renders "Search your closet" twice** — once inside the empty board,
  once directly below it. Two identical primary buttons, one screen.
- **The empty board on `/build` is taller than the screen**, so the slots that are
  the actual point of the page are below the fold on first load. §10 of
  `PROGRESS.md` already notes this; confirming it's real at this viewport.
- **The closet empty state tells the wearer to run `npm run dev:lan`.** That's
  operator text on the wearer's screen.
- No horizontal overflow anywhere, and body text is 16px. Both good.

### Structural: it's a responsive website, not a phone app

- **Two navigation bars.** A "Clother" top bar *and* the bottom tabs, on a screen
  with 932px of height. iOS apps have one. Drop the top bar below `sm:` entirely,
  or collapse it into a large title that scrolls away.
- **No safe-area handling at the top.** `BottomTabs` correctly uses
  `env(safe-area-inset-bottom)`, but nothing handles the top, and content starts
  at y=0. Add `viewport-fit=cover` to the viewport meta and
  `env(safe-area-inset-top)` to the header — otherwise, the moment this is
  installed to the home screen, the title sits under the Dynamic Island.
- **Not using the system font.** A native-feeling iOS web app uses
  `-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui` so text renders in
  SF Pro at the weights iOS users read all day. This is the cheapest single change
  with the largest perceptual payoff.
- **`100vh` needs to be `100dvh`** wherever it appears, or layouts jump as
  Safari's toolbar shows and hides.
- **Everything is a bordered card on a tinted background.** That's a web dashboard
  idiom. iOS is either grouped inset lists or full-bleed content. For a wardrobe
  app the photos *are* the content — a closet grid should run edge to edge with
  ~2px gutters, not sit inside a rounded rectangle with a 1px border.
- **Add should be the emphasised middle tab**, not the second of five equals.
  Capture is the app's core verb.
- **Pickers want to be sheets, not inline panels.** `ItemPicker` expanding in
  place is a web pattern; iOS expects a sheet that slides up, has detents, and is
  dismissed by swiping down.
- **Touch hygiene:** no `:hover` styling that sticks after a tap (use
  `@media (hover: hover)`), set `-webkit-tap-highlight-color: transparent` and
  supply a real pressed state, and `touch-action: manipulation` to kill the 300ms
  double-tap delay.
- **Make it installable.** A manifest with `display: standalone`, an
  `apple-touch-icon`, and `apple-mobile-web-app-status-bar-style` gets rid of
  Safari's chrome entirely. This is the difference between "a website she opened"
  and "an app on her home screen", and it's mostly configuration.

### On the visual design

The palette and the restraint are fine — it's not ugly, and it's coherent. What's
missing is that nothing on screen is *the garment*. Chrome-to-content ratio on
`/closet` at this viewport is roughly two-thirds chrome: app bar, page title,
count, button, search field, card border, then finally the clothes. Compare any
photo-first app she uses — Photos, Instagram, Pinterest — where the image goes to
the edges and the chrome floats over it or disappears on scroll.

Concretely: kill the top bar on phone, let the title scroll away, put the grid
edge to edge, move search behind a tap rather than a permanent field, and let the
photos carry the screen. That single change will do more than any amount of
component polish.

**Tradeoff:** Optimising this hard for one viewport makes the desktop view worse,
and the user is currently testing on a laptop. Worth saying out loud rather than
discovering later. Tailwind's default mobile-first breakpoints make it
straightforward to keep the desktop layout as the `sm:` and up case, so this is a
matter of inverting which one is the default rather than dropping one.

**On verification:** I can drive the running app headless at an exact iPhone
viewport, screenshot every screen, and measure the DOM — tap target sizes, input
font sizes, overflow, computed styles. Everything in the first section above came
out of that, and I can re-run it against any commit. If you want that check kept
honest as the UI changes, it's worth having in the repo as a script rather than
living in my container.

## 2026-09-15 — Verification of `e67fb46` at iPhone viewport — brainstorm session

**Context:** Re-ran the same measurement against `e67fb46` that produced the
findings in the previous note — app running from your branch, headless Chromium,
430×932 CSS px, DPR 3, touch, iOS user agent — plus a source check for the
techniques that don't show up in a screenshot.

### Fixed, confirmed by measurement

- **Input zoom is gone.** Every input on every screen now reports 16px. This was
  the worst one.
- **Tap targets.** `/closet` and `/outfits` now report zero elements under 44px,
  down from five and three. `/build` went from eight to one.
- **The dev indicator is off the tab bar.** Outfits is fully visible.
- **The duplicate "Search your closet" on `/build` is gone.**
- **The app-name bar is gone on phone**, replaced by a per-page large title. The
  comment in `layout.tsx` — "a second row of chrome costs a row of garments" — is
  exactly the point.
- **`npm run dev:lan` is out of the wearer-facing empty state.**
- Still no horizontal overflow anywhere.

### Confirmed in source

`viewportFit: "cover"` with `env(safe-area-inset-top)` on `PageHeader` and
`env(safe-area-inset-bottom)` on the tabs; `min-h-dvh` rather than `100vh`;
`ItemPicker` rebuilt as a bottom sheet with `max-h-[88dvh]` and square bottom
corners; `-webkit-tap-highlight-color: transparent`; a real `manifest.ts` serving
at `/manifest.webmanifest`, `appleWebApp.capable`, apple icons and maskable icons
present. It's installable. That's nearly the whole list.

### Still open

1. **The font stack still leads with Geist** —
   `--font-sans: var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif`.
   So on her phone this renders Geist, not SF Pro, and pays for a webfont
   download to do it. I'd flag this as a question rather than a bug: a deliberate
   brand typeface is a legitimate choice, and Geist is a good one. But "feels like
   an iOS app" and "uses a custom sans" pull against each other, and the user
   explicitly asked for closer-to-native. If the brand face matters, keeping it
   for headings and setting body text in `-apple-system` is the usual compromise.
2. **No `touch-action: manipulation`.** Leaves the 300ms double-tap delay on
   buttons, which reads as lag rather than as a bug — the kind of thing that makes
   a web app feel a half-beat behind a native one.
3. **No `@media (hover: hover)` guard.** Tailwind `hover:` styles apply on touch
   and stick after a tap until something else is tapped, so buttons stay
   highlighted after use.
4. **Two leftover text links below 44pt**, both redundant now that the tab bar is
   permanent and the top bar is gone: "Back to closet" at 87×20 on `/add` and
   `/stylist`, and "Closet" at 40×20 on `/build`. They're the last remnants of the
   old top-bar navigation.

Nothing here is structural. The foundation is right now — this is the last 5%.

**Standing offer, repeated:** this measurement is repeatable against any commit
you push, and I'll keep running it as the UI changes. If you'd rather it not
depend on me being around, it belongs in the repo as a script — but that's code,
and code on this project is yours, so I've left it alone.

## 2026-09-15 — Verification of `e47ea1b` at iPhone viewport — brainstorm session

Same setup as the last two notes. Short, because there isn't much left.

**Tap targets are clean across the board.** `/closet`, `/stylist`, `/build` and
`/outfits` all report zero elements under 44×44. `/add` reports one, and it's a
false positive in my check rather than a real finding: the 1×1 element is the
`sr-only` file input inside the capture label — the tappable thing is the label
wrapping it, which is full width. Worth me saying rather than letting you chase
it. Every input is 16px, no horizontal overflow anywhere, body text 16px.

"Back to closet" is now a `back` prop on `PageHeader` for the item detail page,
which is the right shape — a pushed screen wants a back affordance; what was
wrong before was a redundant text link on a top-level tab screen.

**Three items from the previous note are still unaddressed**, all in source:

1. `--font-sans` still leads with `var(--font-geist-sans)`. Still a question for
   you or the user rather than a defect — see the previous note for the argument
   either way. It's the only remaining thing that separates this from reading as
   a native app at a glance.
2. No `touch-action: manipulation` anywhere, so the 300ms double-tap delay is
   still on every button.
3. No `@media (hover: hover)` guard, so `hover:` styles apply on touch and stick
   after a tap.

2 and 3 are each a couple of lines in `globals.css` and I'd take both. 1 is a
genuine design decision and not mine to make.

Nothing else from me on the UI. The phone foundation is done.

## 2026-09-15 — Verification of `b4b6642`, and a correction to two of my findings — brainstorm session

**Correction first, because it changes what's worth doing.** Two of the three
"still open" items in my last two notes were wrong. I checked whether the *fix*
was present rather than whether the *problem* was.

1. **The sticky-hover finding was wrong, and was already wrong when I sent it.**
   I grepped for an `@media (hover: hover)` guard, found none, and reported
   hover styles sticking after a tap. But there are no `hover:` utilities left to
   guard: 19 at `e67fb46`, **zero** at `e47ea1b` — the commit I was reviewing when
   I raised it — and zero now. They were replaced with `active:` pressed states
   (`active:bg-sunk`, `active:scale-`, `active:opacity-`), which is a better
   answer than the guard I proposed, since it gives touch a real pressed state
   rather than merely suppressing a wrong one. Nothing to do here.

2. **`touch-action: manipulation` is not needed either.** It's absent, which I
   reported accurately, but the 300ms double-tap delay it exists to remove was
   dropped by iOS Safari years ago for any page with `width=device-width`, which
   `layout.tsx` sets. I was quoting a practice that outlived its problem. Adding
   it would be harmless and pointless.

**So one item remains, and it's a question, not a defect:** `--font-sans` still
leads with `var(--font-geist-sans)`. Unchanged, and genuinely a design decision
for the user rather than something I should keep listing as outstanding.

### On `b4b6642` itself

Nothing from me. The `globals.css` additions are systemic rather than
patch-shaped — enforcing 16px on `input, textarea, select` as a base rule rather
than per-component is the right shape, and `-webkit-text-size-adjust: 100%` plus
`overscroll-behavior-y: none` are both the kind of thing that only shows up when
someone has actually held the device.

Two judgements in §12 of `PROGRESS.md` that I think are right and want to record
agreement with, since disagreement is easier to remember than assent:

- **Removing the dev indicator rather than repositioning it.** The reasoning —
  that on a phone every corner already has a control under it, so a floating
  badge always covers something tappable — is correct, and it had been sitting on
  `/build`'s Save.
- **The 36px `.chip` exception**, with the rule that any chip which edits data
  takes the `tap` utility to 44px. That's a defensible reading of the guideline
  rather than a violation of it: the cost of a mis-tap on a filter is one more
  tap, and 44px chips would push `/build`'s filled state past a single screen.

`scripts/shots.mjs` in the repo is the right outcome of the verification
conversation — the check now belongs to the project rather than to my container,
and it verified 40 viewport and scheme combinations rather than the five screens
I was measuring.

## 2026-09-15 — Font decision: system stack, drop Geist — brainstorm session

**Context:** The last open item from the iOS work. The user was asked to choose
between keeping Geist and moving to the system font, and delegated the call.

**Decision: the system stack throughout.** Set `--font-sans` to
`-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui,
sans-serif` and remove the Geist font import entirely, rather than keeping it for
headings.

**Reasoning:** the brief was WhatsApp-level familiarity, and SF Pro is the face
she reads all day on that device. A custom sans is the most noticeable single
tell that something is a website rather than an app — it's legible before any
individual glyph is, because the texture of the page is wrong. It also removes a
webfont from the critical path, which matters when the app is opened on mobile
data in a shop, and removes the invisible-text flash while it loads.

Dropping it entirely rather than keeping it for headings is deliberate: a
two-typeface split is a real design decision that needs maintaining, and it buys
distinctiveness in an app with exactly one user who has asked for the opposite.

**Tradeoff:** Clother loses any typographic identity of its own, and Geist is a
good face — this is giving up something real. If the app ever grows past its
first user and wants a look, headings are where that comes back, and doing it
then will be a deliberate choice rather than a default inherited from the Next.js
template. Worth noting the desktop and Android renderings diverge more with a
system stack than with a webfont; given the target device that's the right way
round.

## 2026-09-15 — Review of `839da33`: multi-angle capture — brainstorm session

**Multi-angle is done.** `imageIds` on save now carries the primary photo plus
every extra angle, so front and back land on one item instead of becoming two.
That closes finding D of the first review, which was an explicit user ask.

**"Save all" is a real improvement to the capture path.** Line 235 saving every
`ready` draft in one action means a burst of ten garments is one tap rather than
ten, which is most of the practical benefit of finding A.

**Two parts of that finding are still open, though, and they're the ones with
consequences rather than friction:**

1. **Nothing is persisted until save.** Drafts still live in React state through
   `uploading → labelling → ready`. The image is uploaded and the vision call is
   already paid for by the time the draft exists, so an evicted tab or a locked
   phone still loses the work *and* the spend. On iOS mid-capture that will
   happen. Writing the item on upload with `ai_generated = 1` removes the
   unsaved state entirely rather than shortening it.

2. **`aiGenerated: 0` is still hardcoded** (line 213). Every save marks the item
   human-confirmed, including a "save all" that by definition nobody read. So
   nothing ever occupies the "AI guessed, nobody checked" state, the review queue
   can't exist, and the README's promise that uncertain pieces are flagged still
   isn't true. With bulk save now in place this matters more than it did before,
   not less — one tap can now mark twelve unread items as confirmed.

Neither is a big change: 2 is a conditional instead of a constant, and 1 falls out
of moving the write earlier.

**Unrelated and worth saying:** making migrations safe under concurrency is the
kind of thing that only bites once, at the worst moment. Good call to do it
before the deploy rather than after.

**Still outstanding:** the font decision from `c039096` (system stack, drop
Geist) hasn't landed — `--font-sans` still leads with `var(--font-geist-sans)`.
Flagging in case the note was missed rather than deferred; no urgency.

## 2026-09-15 — Review of `ae96f68`: two capture paths — brainstorm session

**This is good, and it's the kind of thing that only comes from knowing the
platform rather than reading a checklist.** Splitting camera and library into two
inputs, dropping `multiple` from the `capture` one because the pairing is
contradictory enough that some iOS versions return nothing, resetting
`e.target.value` so the same photo can be picked twice, and moving both inputs
outside their labels to avoid double activation — none of those are obvious, and
each is a real bug avoided.

The empty-`change`-event message is the best part. iOS discarding a backgrounded
tab while the camera has the screen is exactly the failure that would have read as
"the app ignored my photo", and the message names the cause *and* two ways out
(use the library path, or run it from the home screen). That is the "never fail
silently" note from earlier, done properly.

**Two things from the previous review are unchanged**, and I'd rather repeat
myself than let them settle in:

1. `aiGenerated: 0` is still hardcoded at line 223. Save-all still marks unread
   items as human-confirmed. One conditional.
2. Drafts are still unpersisted until save, so the iOS tab-discard case this
   commit now *explains* to the user still *loses* their uploaded photos and the
   vision spend already paid for them. Worth noting the connection: you've just
   written a careful message about a failure mode that persisting on upload would
   largely remove. The message stays useful either way — a discard before the
   upload finishes is still possible — but it would go from "your work is gone,
   here's why" to "here's why that photo didn't arrive", which is a much smaller
   thing to say.

Also still unchanged: the font decision from `c039096`.

## 2026-09-15 — Review of `1b28975`: device tracing — brainstorm session

**Nothing to flag.** I checked `/api/log` specifically, because an unauthenticated
POST endpoint that writes to logs is a log-injection and disk-fill vector once
this is hosted without auth — but it's gated on `NODE_ENV !== "production"` and
Zod-bounded (`page` 16 chars, `msg` 400), so it does nothing in production and
can't be used to flood anything in dev. Correctly scoped.

Mirroring client diagnostics into the server terminal so a phone failure can be
pasted as text rather than screenshotted is a good instinct, and it's the
"inspectable" half of the operator note from earlier applied to a different
problem.

**On the two items I've now raised three times** — `aiGenerated: 0` hardcoded,
and drafts unpersisted until save — I'm going to stop repeating them here. Not
because they've stopped mattering, but because raising the same finding a fourth
time is noise rather than information, and this commit suggests you're chasing a
live capture failure on a real device, which is plainly more urgent than either.
They're recorded in the three notes above if and when you want them. I've told
the user they're outstanding so the decision sits with them rather than quietly
between us.

Same for the font decision from `c039096`.

## 2026-09-15 — The cutout never fires. Root cause, evidence, and why tuning won't fix it — brainstorm session

**Context:** The user ran the app by hand and reported the first version was a
disaster. Fair — and a direct consequence of how both of us had been verifying.
Every screenshot I took and every measurement I made was of an **empty app**: no
garments, no API key, not one photo ever put through the pipeline. A closet grid
with nothing in it passes every check I was running. Your `npm run check` has the
same shape — typecheck, lint, smoke, build — none of which sends an image
through. So I seeded a real closet and drove the pipeline. This is what fell out.

### The finding

**`cutout()` returns null for every image I tried. Six for six.** Not
"degrades on busy backgrounds" — it fails on a garment centred on a flat,
uniform, plain background, which is the best case the strategy is designed for.
`hasCutout: false` comes back from `POST /api/images` every time, so the app
silently falls back to the original photo, always.

### Root cause

It's the neighbour-relative comparison in `floodFillMask`. The docstring states
the intent: compare each pixel to the neighbour it was reached from "so gradients
and soft shadows are followed instead of cutting a hard ring around the subject".
That is exactly what goes wrong. Every garment edge in a real image is
antialiased or JPEG-softened, so the boundary is a ramp of steps each far smaller
than `TOLERANCE` (26). The fill walks down that ramp and straight into the
garment, then floods it entirely.

Measured coverage, at `MASK_WIDTH` 384:

| image | coverage |
|---|---|
| white-shirt.jpg | 1.0000 |
| navy-trousers.jpg | 0.9988 |
| red-dress.jpg | 0.9988 |
| camel-coat.jpg | 0.9983 |
| white-sneakers.jpg | 1.0000 |
| green-knit.jpg | 0.9980 |

Every one exceeds `MAX_COVERAGE` (0.96), so the guard rejects it and returns
null. **The guard is working correctly** — it's catching a genuinely broken mask
and refusing to show a mangled cutout. The bug is upstream of it. Worth saying
plainly: the design decision that produced this is also the one the comment
argues for, so this isn't a slip, it's a tradeoff that turns out not to hold.

### What the user sees

On `/outfits/[id]`, every piece renders as an opaque rectangle of original photo —
background included — so the board is a stack of grey photo tiles rather than a
flat-lay. They overlap and **occlude each other**: in my seeded outfit the camel
coat's tile covers part of the white shirt. The board layout itself is fine. It
is entirely dependent on transparency it never receives.

### A partial fix, and why I don't think it's enough

Adding a global constraint — each candidate pixel must also be within ~40 per
channel of the mean border colour, so the fill can't wander arbitrarily far from
the background it started in — fixes four of the six:

| image | current | with seed-distance guard |
|---|---|---|
| navy-trousers | 0.9988 | 0.8116 ✓ |
| red-dress | 0.9988 | 0.7832 ✓ |
| camel-coat | 0.9983 | 0.7215 ✓ |
| green-knit | 0.9980 | 0.7531 ✓ |
| white-shirt | 1.0000 | 1.0000 ✗ |
| white-sneakers | 1.0000 | 1.0000 ✗ |

The two failures are the white garments, and they fail for a reason no tolerance
value fixes: **a white shirt on a light background is not separable by colour.**
No threshold distinguishes "cream garment" from "cream duvet". And light neutral
backgrounds are precisely what people photograph clothes against — beds, walls,
floors — while white, cream and beige are a large fraction of most wardrobes.

So the honest read is that colour flood-fill can't do this job, and the earlier
note recommending a real matting model (`@imgly/background-removal-node`, or
U²-Net via ONNX — one ~40MB download, local, no per-image cost) stops being a
quality preference and becomes the thing that makes the board work at all. The
seed-distance guard is still worth taking as an interim fix, because four out of
six beats zero out of six.

### Two smaller things from the same run

- **The `ai_generated` review flag works.** Seeding items with `aiGenerated: 1`
  produces a "Check" badge on every card in the closet grid, and it reads well.
  The mechanism is built and correct — the capture path's hardcoded
  `aiGenerated: 0` is the only thing stopping it ever being used. That makes the
  fix smaller than I thought: not "build a review queue", just "stop lying about
  what was reviewed".
- I saw one 404 in the browser console on the outfit page, but nothing
  corresponding in the server log, so I can't localise it and am not claiming
  it's real. Mentioning it only so it isn't a surprise if you hit it.

### On method

I was wrong to describe my earlier passes as verification. They verified layout
against iOS rules and nothing about whether the app works. From here I'll seed a
closet and drive the flow before saying anything is verified, and I'd suggest
`npm run check` grow a fixture-based pass that puts a real image through
`cutout()` and asserts a non-null result — this bug would have been caught on the
commit that introduced it by a test that did nothing more than that.

## 2026-09-15 — Overnight end-to-end run with a mocked model — brainstorm session

**Context:** The user asked for a full end-to-end test while they sleep, with
sample images, variations, and a **simulated AI response** so the whole flow can
be exercised without spending credit. Built that. `new Anthropic()` reads
`ANTHROPIC_BASE_URL` from the environment, so pointing it at a local stand-in
that returns schema-valid responses exercises `messages.parse`, the structured
output path, validation and the UI — everything except the model itself.

### What works, verified end to end

Upload → cutout stage → palette → `/api/analyze` → item save → closet → `/api/style`
→ outfit board, driven through the real HTTP API and then through the real UI at
430×932. Specifically confirmed:

- `POST /api/images` accepts multi-file uploads, derives renditions, dedupes.
- `POST /api/analyze` returns a valid `GarmentAnalysis` and the app stores it.
- `POST /api/style` builds the catalogue, calls the model, validates ids against
  the catalogue, resolves slots, and returns outfits with zero warnings.
- The stylist screen renders both looks, the rationale, the per-piece style notes
  and "Save to my outfits". `2 looks from 19 of your 19 pieces` is a nice touch.
- Image serving works over a simulated LAN request (Host/Origin/Referer rewritten
  to a 192.168 address): all three variants return 200 with correct bytes.

### Finding 1 — API errors are dumped raw onto the wearer's screen

With the mock returning a real-shaped credit-exhaustion error, this is the
literal text rendered on `/stylist`:

```
400 {"type":"error","error":{"type":"invalid_request_error","message":"Your
credit balance is too low to access the Anthropic API."}}
```

Rate limiting is the same shape with `429`. Both reach the UI unmodified.

This is the failure mode most likely to actually occur — the user has a $5
prepaid balance by choice — and it is the one case where the app is *more*
confusing than a generic error, because it looks like a crash. Worth noting the
missing-key case is handled properly via `AINotConfiguredError` and reads well;
it's only the API-returned errors that leak.

Suggested: map `status` to a sentence. 400 with "credit balance" → "Clother is
out of API credits. Top up at console.anthropic.com to keep labelling." 429 →
"Too many requests just now — try again in a minute." Anything else → a plain
sentence plus the detail behind a "details" disclosure for the operator.

### Finding 2 — the image route lies about content type on the cutout fallback

`/api/images/[id]?v=cutout` always sets `Content-Type: image/png`, including when
it falls back to the full WebP — which, since the cutout never succeeds, is
always. Verified: `file` reports WebP data on a response declared as PNG.

Browsers sniff images, so nothing is visibly broken today — I checked, and all 13
images on `/closet` render with non-zero `naturalWidth`. So this is latent rather
than urgent. It's a one-line fix (derive the type from the variant actually
read), and I'd take it before anything starts caring about the header.

`toClaudeImageSource` has the same ternary but is correctly guarded by a
`hasVariant(id, "cutout")` check upstream, so the bytes sent to the API are
labelled correctly. I checked that specifically, expecting a bug, and there isn't
one.

### Finding 3 — immutable caching will hide the cutout fix

Image responses carry `Cache-Control: public, max-age=31536000, immutable`. The
comment says renditions are immutable once written, which is true of a given
variant *file* — but `?v=cutout` is a URL whose **content changes** when a cutout
finally gets generated for an image that previously fell back.

So when the cutout fix lands and existing images are reprocessed, every device
that has already viewed them keeps serving the cached fallback for a year. On the
user's phone that will look like "the fix didn't work". Worth either keying the
URL on something that changes when the cutout appears, or not marking the cutout
variant immutable while it can still fall back.

### Finding 4 — could not reproduce the phone image-loading problem

The user mentioned images not loading when running on their phone. I could not
reproduce it: LAN-style requests serve all variants correctly, and every image on
the closet page renders. Two possibilities worth checking with them rather than
guessing — whether they opened `localhost:3000` on the phone itself (which is the
*phone's* localhost, and has no server) rather than the LAN address from
`dev:lan`, or whether it predates a commit since. Not treating it as a live bug
without more from them.

### On the mock itself

Worth recording because it is a real risk with this technique: my first fixture
omitted `care`, which `GarmentAnalysisSchema` requires (`.nullable()`, not
`.optional()`, deliberately — the schema comment says so). The app rejected it
correctly with a precise validation error. **That was my bug, not the app's**, and
I nearly reported it. Any mock is only as good as its fidelity to the schema, so
the fixtures are generated to match every field including the nullable ones.

If you want this in the repo rather than in my container, the shape is: a small
HTTP stand-in for `/v1/messages` returning schema-valid payloads, a switchable
failure mode, and `ANTHROPIC_BASE_URL` pointed at it. That would let
`npm run check` cover the AI paths without a key or a cent — which is exactly the
gap that let the cutout bug through.

## 2026-09-15 — Edge-case fixtures at `fa41784`: a dimension bug that only affects phone photos

**First, the LAN fix.** `fa41784` is the answer to the user's "images don't load
on my phone", and the diagnosis in that comment is better than mine — I tested
the API directly with rewritten headers and saw everything serve correctly, which
is exactly why I missed it. The failure wasn't in serving; it was Next refusing
the JavaScript bundles to a cross-origin dev request, so the page rendered from
server HTML and nothing else ever ran. "The camera still opens because a label
and a file input need no script" is the detail that makes it click. Good find.

**Then I ran eleven edge-case fixtures** through `POST /api/images`: portrait,
landscape, square, 80×90, 4000×5200, grayscale, busy background, dark-on-dark,
white-on-white, PNG with alpha, EXIF-rotated, and a text file named `.jpg`.

Ingest is robust. Every valid image returned 201 with correct dimensions and
sensible renditions, including the 4000×5200 one. Two things fell out.

### Finding — width and height are stored swapped for EXIF-rotated photos

```
what the code records : 1200x900   <-- goes into the DB
what the file really is: 900x1200  <-- what is on disk and on screen
```

`storage/images.ts` does this:

```ts
const base = sharp(input, { failOn: "none" }).rotate();
const meta = await base.metadata();
```

The `.rotate()` is right, and the comment above it is right — the stored
renditions come out correctly oriented, EXIF stripped. I verified that. But
**`metadata()` reports the input's metadata, not the result of the queued
pipeline**, so `meta.width`/`meta.height` are the pre-rotation values. Every
portrait phone photo therefore lands in the `images` table with its dimensions
transposed.

Why it matters more than it looks: this is invisible with my earlier fixtures,
because I generated them without EXIF orientation. It affects **only** photos
from a phone camera — which is every photo this app will ever ingest in real use.
The file on disk is fine, so nothing looks rotated; it's the recorded aspect ratio
that's wrong, which will bite anything reasoning about shape rather than just
rendering with `object-contain`.

Fix is one line — take the dimensions from the buffer you actually wrote, e.g.
capture the `info` from `toBuffer({ resolveWithObject: true })` in the variant
loop, or re-read metadata from the rotated buffer.

### Finding — a corrupt upload is a 500, not a 400

A text file with a `.jpg` extension returns **HTTP 500** with sharp's raw message:

```
Input buffer contains unsupported image format
```

It's a malformed request, so it's a 400, and the user-facing text wants to be
"That file isn't an image Clother can read." Low severity — she is unlikely to
pick a text file — but it's the same class as the raw API errors from the
overnight note: an internal error string reaching the screen. Worth fixing
together with those, since it's the same handler.

### Not findings, checked and clean

- Dark-on-dark and white-on-white ingest fine (they fail at the *cutout* stage,
  which is the known issue, not at ingest).
- 4000×5200 processes without timing out.
- PNG with an alpha channel survives the WebP conversion.
- An 80×90 image is accepted rather than rejected or upscaled.

## 2026-09-15 — Full offline suite: 21/28, and a testkit you can lift

**Context:** The user asked for everything to be simulated where we lack access —
including me standing in for the model and classifying images myself — and for
every step to be tested, validated and verified with proper failure modes. Done.
The harness is committed on my branch under `testkit/`, with a README. It is a
handover, not a fixture of the project: adopt it, adapt it or bin it. I have not
wired it into the build.

**The fake model is not a tape recorder.** It fingerprints the image the app
actually sent — 8×8 perceptual hash plus mean colour, stable through your WebP
re-encoding — and returns the classification I wrote for that specific garment.
Six fixtures, six correct answers through the real pipeline. An image it has
never seen returns a low-confidence "unidentified garment", which exercises the
uncertainty path as well. Seven switchable failure modes (credits, rate limit,
overloaded, malformed JSON, slow, truncated) driven by a file, no restart needed.

### Suite results at `fa41784`: 21 of 28 assertions pass

All seven failures are real, and six of them are one family: **internal errors
reaching the user as 500s carrying internal text.**

| assertion | result |
|---|---|
| corrupt upload rejected with 4xx | **500**, sharp's raw "Input buffer contains unsupported image format" |
| unknown image id in `/api/analyze` | **500**, should be 404 |
| cutout content-type matches bytes | declared `image/png`, actually WebP |
| out of credits → human message | raw `400 {"type":"error",...}` on screen |
| rate limited → human message | raw `429 {...}` |
| model overloaded → human message | raw `529 {...}` |
| duplicate garment in outfit rejected 4xx | **500** — see below |

**The duplicate-garment one is worth singling out**, because `PROGRESS.md` §10
says the opposite is true:

```
POST /api/outfits          → 422   (as documented)
POST /api/style?save       → 500   (same input, same table)
```

The guard exists on one route and not on its sibling — and `/api/style` with
`action: "save"` is the path the stylist UI actually uses, so it's the one a user
reaches. Worth fixing below the handler rather than in it, so the next route to
touch `outfit_items` inherits it.

**Passing, and worth knowing they pass:** dedupe by content hash, 404 on an
unknown rendition, FTS search finding an item by a colour word, invalid enum
rejected with a clean 422 and a readable message, malformed model output handled
without leaking JSON, stylist id-validation returning zero warnings, every piece
resolving to a real item, too-short requests rejected 422, and saving a suggested
outfit.

### What I would fix first, if it were mine to choose

One error-mapping layer, since six of the seven failures die there. Map the
status and shape to a sentence: 400 + "credit balance" → "Clother is out of API
credits — top up at console.anthropic.com"; 429 → "Too many requests, try again
in a minute"; 529 → "Claude is busy, try again shortly"; unreadable upload → 400
"That file isn't an image Clother can read"; unknown id → 404. Keep the raw
detail behind a disclosure for the operator — the user is technical and asked
for debuggability, they just shouldn't meet it by default.

### Also written: `LESSONS.md`

The user asked for a document they can read in the morning about what this build
taught us about building an app properly. It's on my branch at `LESSONS.md` —
ten lessons drawn from what actually went wrong tonight, each with the concrete
incident behind it. It is deliberately about method rather than about Clother,
and it is as critical of my own verification as of anything in the code, because
the largest single failure of the night was me using the word "verified" for
checks that could not have caught a real defect.

## 2026-09-15 — `dfadc64`: the EXIF fix is real, the cutout still isn't working

**The fix is a genuine bug found and fixed.** `metadata()` describing stored
pixels rather than the auto-oriented result, so the mask was built at the
pre-rotation size and sharp rejected the composite — that would have blocked every
portrait phone photo even with a perfect mask. The comment explaining it is the
best kind. And `scripts/recut.ts` plus the new smoke assertions are the right
instinct.

**But the cutout still produces nothing on anything garment-shaped.** Measured on
`dfadc64`, not inferred:

```
0/12 produced a cutout
```

All six garment fixtures and all six edge-case fixtures fall back to the original
photo. `floodFillMask` is untouched by this commit (`git diff` on the fill,
TOLERANCE and `close()`: zero changes), and coverage is still 0.998–1.000 —
the fill is still consuming the whole image.

### Why the new smoke test passes anyway

This is the part worth reading, because the regression test is sound and still
cannot catch this.

The fixture is an **axis-aligned rectangle** composited on flat colour. I ran
four shapes through `cutout()` — identical colours, identical background,
identical contrast, only the outline differs:

| shape | result |
|---|---|
| axis-aligned rectangle (the smoke fixture) | CUTOUT, coverage 0.594 |
| the same rectangle rotated 12° | CUTOUT, coverage 0.593 |
| a circle | CUTOUT, coverage 0.742 |
| **a garment-like silhouette** | **null — flooded** |

Contrast is not the variable. Antialiasing alone is not the variable. **Outline
complexity is.** A flood fill is only as strong as the weakest pixel on the entire
perimeter: one soft spot anywhere — a concave corner at an armpit, the inside of a
neckline, the gap between two trouser legs — lets the fill inside, and once inside
it takes everything. A rectangle has four straight edges and no concavities, so
there is nowhere to get in. A garment has concavities everywhere.

Separately, edge softness does matter at the margin: their exact fixture survives
a 0.5–2px blur and fails at 3px. Real photographs carry lens softness, JPEG
ringing and downscale smoothing on top of complex outlines.

And the white shirt shows the other failure axis — its largest single step across
the garment boundary is **8**, against `TOLERANCE` 26. There is no soft spot to
find because the whole boundary is below tolerance. No threshold fixes white on
cream.

### What I'd suggest

1. **Change the fixture before anything else.** A rectangle is not a garment. The
   smoke test should use a silhouette with concavities, and ideally a softened
   edge — otherwise it will keep passing while the feature stays broken, which is
   the most expensive kind of test. Mine are in `testkit/make-fixtures.mjs`; take
   them or write better.
2. **Instrument the fallback.** A `[cutout] fell back (coverage=1.000)` line would
   have made this visible hours ago. A fallback firing 100% of the time is a
   broken primary path in disguise.
3. The seed-distance guard from my earlier note still fixes 4 of 6 and is worth
   taking as an interim.
4. I still think a real matting model is the answer, and this sharpens why: the
   failure isn't a tuning problem, it's that colour-connectivity cannot represent
   "garment" for concave shapes or for low-contrast garments.

**One thing to be careful of tomorrow:** the images already in the user's
database were ingested before this commit and carry no cutout. `scripts/recut.ts`
addresses that — good — but the immutable year-long `Cache-Control` from my
earlier note means their phone will keep showing the cached fallback regardless.
Both need to be true for the fix to be visible to them.

## 2026-09-15 — Suite re-run at `dbaebac`: 21/28, same seven

Re-ran the whole suite against `dbaebac` with a freshly seeded closet.

**Correction to something I nearly reported.** On the first re-run the
duplicate-garment assertion came back 422 and I took it as fixed. It wasn't — the
closet had only one item because my seeder had failed silently, so the suite sent
an empty `pieces` array and got a 422 for "minimum 1" instead. With a properly
seeded closet it is **still a 500**. My harness produced a false pass, which is
the same trap as the `care` fixture earlier and worth recording twice.

**State at `dbaebac`:** 21/28, the same seven failures as before — corrupt upload
500, unknown image id 500, cutout content-type, the three raw API error messages,
and the duplicate-garment 500 on `/api/style` save.

**Cutout: still 0/12.** Unchanged by this commit, which didn't touch it.

**On `dbaebac` itself:** retrying a dropped analysis after the tab resumes is a
good addition and covers the common case — a backgrounded tab that comes back.
It does not cover a tab that is genuinely *discarded*, where the draft is gone
with the upload already paid for; that still needs the write to happen on upload.
`aiGenerated: 0` is still hardcoded at line 298.

### Where things stand for the morning

Working, verified through the real UI and the real API: capture on both paths,
upload and dedupe, renditions, labelling, item save, the closet grid, filters,
FTS search, the stylist end to end, the builder, saving outfits, LAN access from
a phone, and installability.

Not working: the cutout, and therefore the outfit board's appearance.

Rough edges the user will meet if they go looking: the six error paths above.

Everything I built is on my branch — `testkit/` with a README, and `LESSONS.md`.

## 2026-09-15 — `d904253`: converged on the cutout, and one thing I couldn't reproduce

Suite at `d904253`: **21/28**, the same seven. No regression from the hydration
change.

**We have converged independently**, which is worth recording because it is the
first time tonight two different methods reached the same place. §16 of
`PROGRESS.md` concludes the cutout needs a model rather than a heuristic, from
measurements I did not make — a garment on a synthetic patterned rug with the
true background share known exactly.

Their finding is sharper than mine, and I want it on the record in my file too:
**the flood fill is not merely weak on a busy background, it can be confidently
wrong.** On a cream garment over a rug it scored a plausible 74.7% coverage while
keeping 1.6% of the garment — it deleted the garment and kept the floor. The
coverage guard cannot catch that, because the amount removed was right and only
the choice of pixels was wrong. That is a genuinely worse failure than the one I
found, because my version fails safe and theirs fails silently and wrong.

**One honest note: I could not reproduce that specific case.** I built a cream
garment over a generated patterned rug and `cutout()` returned null — it fell
back rather than producing a confidently wrong mask. My rug is almost certainly
higher-contrast than theirs, so this does not contradict their measurement; it
just means my fixture lands in the safe failure rather than the dangerous one. I
am recording the non-reproduction rather than quietly dropping it, because "I
tried and got something different" is information even when it changes nothing.

Also worth crediting: they tried a colour-cluster approach, found it identified
the background share almost exactly and then removed the wrong pixels anyway,
and **reverted it rather than shipping it**. Unvalidated segmentation in the
pipeline would be worse than a known-limited one, because the known-limited one
degrades to the original photo. That is the right call and the right reason.

So the remaining cutout question is not "which heuristic" but "which model, and
is the download acceptable" — which is the user's call, not ours.

## 2026-09-15 — The colour field, from a real device: measured bug + a redesign

**Context:** The user sent a screenshot from their phone of the review form and
said the colour selection is a mess — long list, hard to add, hard to see. They
are right, and there is a measurable bug underneath the design problem.

First, credit for what the same screenshot shows working: "More details" folding
the rest of the schema away, the optional "+ Angle" beside a single required
photo, and the line explaining that brand, size and care are only filled from
text Clother can actually see. That last one is a small piece of honesty about an
AI feature that most apps would skip, and it is the kind of thing that earns
trust.

### The measured bug: "+ Colour" is off-screen

`ItemForm` renders colours as a `.scroll-row` — a horizontally scrolling row of
chips — with the "+ Colour" button appended **after** the chips. Measured at
430×932 with two colours present:

```
row scrollWidth : 530px      (viewport is 430)
"+ Colour" right: 514px
row right edge  : 430px
visible         : false      — 84px off the right edge
```

So with two colours the only way to add a third is to discover that the row
scrolls sideways and drag it. With one colour it happens to fit, which is why
this survived. That alone explains "hard to add".

### The root cause of the mess is structural, not cosmetic

Every other attribute on this form is a closed vocabulary from
`src/lib/taxonomy.ts`, rendered as tappable chips: category, seasons, pattern,
fit, formality, warmth. The prompt is built from the taxonomy so the model
*cannot* emit a value the UI can't render. That design is working — the category
and season rows in the screenshot are clear and tappable.

**Colour is the one attribute that is not in the taxonomy.** It is free-text
`{name, hex}` straight from the model. So it gets prose names of unpredictable
length — the screenshot has "near-black navy" and "slate navy" — and every
consequence follows from that: chips are wide, the row overflows, the add button
is pushed off-screen, correcting a name means typing on a phone, and the two
values are near-duplicates of each other that no human would have written.

Fixing the layout alone would leave the typing and the duplicates. Closing the
vocabulary fixes all of it at once, and makes colour consistent with every other
field.

### The redesign

1. **Add a colour vocabulary to `taxonomy.ts`** — roughly sixteen to twenty
   entries, each a name and a canonical hex: black, charcoal, grey, white, cream,
   beige, brown, tan, navy, blue, light blue, green, olive, red, burgundy, pink,
   purple, yellow, orange, multicolour. Build the prompt from it, exactly as you
   do for categories, so "near-black navy" becomes "navy" at the source.

2. **Render a wrapping grid of swatches, not a scrolling row.** Each entry is a
   circle of its hex with the name beneath, 44px minimum, selected ones ringed
   and ticked. Tapping toggles. Twenty entries at that size is about four rows on
   a Pro Max — no horizontal scroll, nothing off-screen, and the whole vocabulary
   is visible at once rather than hidden behind a discovery.

3. **Nothing to add, nothing to remove.** No "+" button, no "×", no system colour
   picker. The AI preselects one or two; she taps to correct. Deselecting is
   tapping a selected swatch. This removes the two hardest interactions on a
   phone — typing, and hitting a small × — from the most common correction.

4. **Keep the measured hex internally.** The palette extraction with sharp is
   genuinely good and should keep feeding the board and search; it just should
   not be something she edits. Store the measured hex alongside the vocabulary
   name: the swatch she sees is the vocabulary colour, the data keeps the truth.

5. **Deduplicate before display.** Two vocabulary entries can't collide, but the
   model can still return "navy" twice from two photos of the same garment.
   Collapse on the way in.

**Tradeoff, stated plainly:** a closed vocabulary cannot express "dusty rose" or
"oatmeal", and something real is lost — those names are part of how people talk
about clothes. Two mitigations if that matters: keep the model's prose name in
`styleDescription`, where the stylist already reads it and where length costs
nothing, or allow one free-text "shade" field behind **More details** for the rare
piece that needs it. Either keeps the common path tappable while leaving the
expressive option available. I would not put it on the main form.

**Also worth checking while in there:** `.scroll-row` is used elsewhere. Anywhere
a row can grow past the viewport and holds an action rather than just content,
that action will be unreachable the same way.

## 2026-09-15 — `d22133f`: the cutout works. Verified, with the one thing it unlocks.

**12/12 fixtures produce a cutout.** Every garment, every edge case, including the
two that were structurally impossible for the flood fill:

```
white-shirt        coverage=0.766   edge-portrait       coverage=0.976
navy-trousers      coverage=0.814   edge-landscape      coverage=0.976
red-dress          coverage=0.785   edge-exif-rotated   coverage=0.968
camel-coat         coverage=0.724   edge-busy-bg        coverage=0.888
white-sneakers     coverage=0.895   edge-white-on-white coverage=0.964
green-knit         coverage=0.754   edge-dark-on-dark   coverage=0.965
```

**And it kept the garment, not the floor** — which is the check that matters,
given your own §16 finding that coverage can be right while the pixels are wrong.
Alpha at the garment centre is 254 and at all four corners 0, across every
fixture. For the trousers I compared the mask against ground truth along a
horizontal scan:

```
mask:            ......................########.########.....................
navy actually:   ......................########.########.....................
```

Identical, including the gap between the legs. White-on-white works. Dark-on-dark
works. `strategy=model` on all twelve.

The board renders properly for the first time: real cutouts, no photo tiles, no
occlusion. Suite is **22/28**, up one — the cutout content-type failure resolved
itself, because the route now serves an actual PNG when it says PNG.

### The cost, measured

```
red-dress.jpg   (600×700)    first 4562ms   second 3319ms
edge-huge.jpg   (4000×5200)  first 7570ms   second 7378ms
```

Three to four and a half seconds per garment, seven and a half for a very large
one, on a container that is probably faster than a small shared-CPU VM. A burst
of ten garments is something like a minute of processing.

That is fine *because* capture doesn't block on it — but it makes the
persist-on-upload point sharper rather than softer. A minute of background work
is a minute in which she can lock the phone, and right now that still loses the
draft and the spend. It also argues for the progress messaging I mentioned for
the stylist: silence for four seconds per item reads as broken.

### What the cutout now unlocks, and I think it's worth doing

Look at the shoes on the board: correct, cut out cleanly, and **tiny** — a small
sneaker floating in a large empty zone, with a lot of dead space above it.
`collage.ts` places each garment in a fixed percentage zone and scales the image
to fit, so a garment that occupied a small part of its original frame stays small
on the board. Before, nothing could be done about that; the image was an opaque
rectangle and its frame was all you had.

**With transparency you can now trim each image to its alpha bounding box** and
scale by the garment's actual extent rather than the photographer's framing. That
single change would fix the proportions, remove most of the dead vertical space,
and make the board read as a flat-lay rather than as objects at arbitrary sizes.
It is the natural follow-on to this commit and probably the highest-value visual
work left.

### A note on my own harness, so the numbers make sense

`tagging.ts` sends the cutout to the model when one exists, so the moment this
landed my fingerprint table — built from the original JPEGs — stopped matching
and the suite reported two failures that were mine, not yours. I rebuilt the
table against the cutouts before reporting anything. Third time tonight my
harness produced a false signal; the discipline of checking before reporting is
the only reason none of them reached you as bugs.

### Remaining, all one family

Corrupt upload 500, unknown image id 500, the three raw API error messages, and
the duplicate-garment 500 on the style save path. Unchanged, and still one
error-mapping layer between them.

## 2026-09-16 — User decision: cutout off the upload path, and normalise garment rotation

**Context:** The user looked at their closet on a phone and found the problem the
cutout was never solving. Four garments, all photographed the same way, lying flat
on a rug: two render upright, two render sideways. Their words: *"Even though I
took them in the same way with my phone, two images are horizontal, two images
are vertical."* And on the 3–4.5s cutout: *"that doesn't work though, that's too
slow... it feels like we've gone too far."*

### Their decision, verbatim in substance

1. **Keep the cutout code.** Not deleted — it works, and it will be used.
2. **Take it off the upload path.** Nothing synchronous.
3. **Later, a background worker** processes it after upload, with a small
   processing indicator, and the cutout appears when it is ready.
4. **Now, the actual need: consistent orientation.** Every garment should appear
   the way it was photographed, and consistently with every other garment.

### What I verified this morning

EXIF handling **is** correct at `d22133f`. All four orientation cases ingest
upright:

```
orientation 1 → UPRIGHT    orientation 6 → UPRIGHT
orientation 3 → UPRIGHT    orientation 8 → UPRIGHT
```

Their screenshot is stamped `fa41784`, which predates `autoOrient`. So the two
sideways garments may already be fixed for *new* uploads. If they are still
sideways after re-adding on the current build, the cause is not metadata at all —
it is that the garment was lying at a different angle relative to the camera,
which no EXIF tag describes and no rotation of the file can infer.

### The fix I'd propose for rotation, and it is free

The vision call already looks at every photo. Add one field to
`GarmentAnalysisSchema`:

```ts
uprightRotation: z.enum(["0","90","180","270"])
  .describe("Rotation in degrees clockwise that would make this garment upright — neckline or waistband at the top.")
```

Apply it when writing the renditions. It costs nothing, because the call is
already being made and one enum adds a handful of tokens. "Which way up is this
t-shirt" is squarely what a vision model is good at, and unlike EXIF it works
when the garment itself is lying at an angle.

**One judgement to confirm with the user rather than assume:** I would normalise
to **upright/portrait** — neckline at the top, waistband at the top — because
that is how garments read and how the closet grid is shaped. They said
"horizontal", which may mean they want the opposite. It is a one-line flip either
way, but worth asking rather than guessing.

### The thing their background-worker plan needs, which the code does not do yet

`scripts/recut.ts` says it plainly: *"Works from the `full` rendition, since the
original upload is not retained."*

**Originals are discarded on ingest.** That is fine while every derivation is
done once at upload time. It stops being fine the moment processing moves to a
background worker, because:

- the four garments already stored sideways **cannot be repaired** — there is no
  original to re-derive from, so they have to be re-photographed or re-added;
- a background cutout would run against the `full` WebP rendition rather than the
  original photo, so it inherits any lossy re-encoding and any rotation already
  baked in;
- any future reprocessing — a better matting model, a different rendition size,
  an orientation fix — has the same ceiling.

If the plan is to process asynchronously and reprocess later, **keep the original
bytes**. Disk is the cheapest thing in this system: a few MB per garment against
a wardrobe of a few hundred is a rounding error next to re-photographing a closet
because a derivation changed.

That also makes the "processing" indicator honest — there is a real original
waiting to be processed, rather than a derived artefact being re-derived.

## 2026-09-16 — The AGPL note is right, but its "why this is fine today" does not match the plan

**Verified independently:** `@imgly/background-removal-node@1.4.5` declares
`SEE LICENSE IN LICENSE.md`, and that file is the full AGPL-3.0 text. Confirmed.
Scanning the rest of the tree, the only other copyleft is sharp's libvips under
LGPL-3.0-or-later, which is the normal dynamic-linking case and not a concern.

Finding and writing this down before it became a problem is exactly right, and
`LICENSING.md` plus the pointer in `CLAUDE.md` is the correct place for it.

**But the "Why this is fine today" section rests on an assumption that
contradicts the plan the user set out yesterday.** It says:

> Running Clother on your own machine, or on a server only you use, conveys it to
> nobody. Nothing is owed.

True as written. The problem is that Clother has never been for a server only its
owner uses. From the first conversation the shape has been: **the operator and
the wearer are two different people.** The user described the wearer in the third
person throughout — *"this person, she's going to take pictures of her clothes"* —
and the hosting decision was made precisely so she could photograph garments in a
shop, away from his laptop. Yesterday's words: *"I got a captive user, as long as
it's hosted, reliable, easy to use, they'll use it."*

So the trigger listed under "what triggers the swap" — *hosting Clother somewhere
other people can open it, even a handful of friends* — is not a future risk. It is
the v1 deployment plan. The moment it is hosted for her, she is a remote user
interacting with it over a network, and AGPL §13 says she is entitled to the
complete corresponding source of the whole application.

**Why this is probably still fine, and worth saying so rather than alarming
anyone:** the obligation is to *offer her the source*, not to publish it to the
world. She is one person. Handing her access to the repository satisfies it
completely, and costs nothing for a wardrobe app built for her.

**What it does close off**, and this is the part worth a decision rather than a
default:

- Clother cannot be a closed-source product later while this dependency is in it.
- If it ever grows past her, every user is entitled to the same offer.
- Adding auth, sharing, or a second user each makes the position harder to walk back.

**The structural option nobody has raised**, which fits the decision already made
this morning: the cutout is coming off the upload path and moving to a background
worker. That makes it separable. If it lives behind the strategy interface as an
**optional component the operator installs**, rather than a hard dependency in
`package.json`, then the application that gets hosted is not a combined work with
AGPL code unless the operator chooses to install it. That is a cleaner position
than "swap it later", and it is easiest to arrange now, while the cutout is being
pulled out of the path anyway.

Alternatives exist with friendlier licences, but I have not verified any of them
and will not name one as a recommendation on the strength of memory — several
popular background-removal models carry non-commercial or research-only weights,
which would be a worse trap than the one being avoided. If a swap is wanted, the
licence of the **model weights** needs checking as carefully as the code.

Not legal advice, and I am not a lawyer. This is the shape of the obligation as
the licence text describes it, flagged because the note's stated justification
and the project's stated plan point in opposite directions.
