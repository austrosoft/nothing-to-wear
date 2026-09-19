# Plan: a lightweight account system

**Status: BUILT, 2026-09-19. All four decisions answered; reset deferred by
his choice. Section 9 is kept as the record of what was asked and said.**

> His answers, verbatim: **1) remove the cutout. 2) Ok skip reset for now.
> 3) it's the deal they get a free app we train on it. 4) railway same place.**
>
> On (3): implemented as collection WITH the deal stated, in one plain sentence
> above the signup button, and an `accounts.trains` column rather than an
> assumption. A deal only exists if both sides heard it; said out loud it is
> exactly what he described, and unsaid it would be collecting strangers'
> corrections without mentioning it. The column also means an account can be
> switched off later without rewriting what the table means.
>
> On (2): no `password_resets` table was created. Unused schema is rot, and the
> shape is in section 3 for whenever it is wanted. Until then
> `scripts/seed-account.ts` resets a password from the server.

What shipped, against the order in section 8:

1. AGPL dependency removed, with a build-time guard — `0690789`.
2. `migrations/009_accounts.sql`: credentials on the EXISTING accounts table
   (004 created it and the app never read it), a `sessions` table, and
   `images.account_id` backfilled from the garment each photo hangs on.
3. `currentAccountId()` fails closed and throws `UnauthorizedError`; `AccountId`
   is an opaque string; the env fallback is reachable only outside a request.
4. Signup, login, sign-out, session middleware, in-process rate limiting.
   `CLOTHER_PASSWORD` and the shared-password gate are gone.
5. `/api/images/[id]` checks ownership before reading a byte, and `saveImage()`
   dedupes within an account rather than across all of them.
6. Reset: deferred, per his answer.
7. `testing/isolation.mjs` — every "B cannot" paired with an "A can".

Two things found while building that were not in the plan:

- **`saveImage()` deduped by hash across every account.** Two people
  photographing the same mass-produced tee produce identical bytes, so the
  second upload would have returned the first person's row — one user's garment
  pointing at another user's image, rendering as a broken photo once the
  ownership check refused it.
- **Middleware cannot import `lib/auth.ts`.** It runs on the Edge runtime and
  `node:crypto` is not available there; the import took down every route in the
  app, including the login page. The cookie's name now lives in
  `lib/session-cookie.ts`, which imports nothing.

---

## Original plan, as written before any of it was built

Asked for on 2026-09-19: *"I've gotten interest about this app from others.
Could we build a light weight account system? Account creation, login, isolation
of closets... Nothing fancy (name email password) - probably also a password
reset capability."*

---

## 1. The blocker, and the cheap way through it

`LICENSING.md` lists the triggers that require swapping the cutout dependency
**first**, and this feature trips two of them by name:

> - Hosting Nothing to Wear somewhere other people can open it, even a handful of friends
> - Putting it behind a login for anyone but you

`@imgly/background-removal-node` is AGPL-3.0. Conveying the app to other users
over a network would oblige us to offer **every user the complete source of this
entire application** under the AGPL. That is a real obligation, not a formality,
and it attaches the moment someone who is not him can log in.

**The good news is that this is currently a `npm uninstall`.** Cutouts are
already disabled — `CLOTHER_CUTOUT` defaults to `none` — so the AGPL code path
is not merely optional, it is not running. `LICENSING.md` records that
`npm run check` was verified to exit 0 with the package absent, in both
directions.

So the sequence is:

```bash
npm uninstall @imgly/background-removal-node
npm run check        # proven to pass without it
```

Cutouts stay off, which is where he put them anyway ("I don't want the cutout at
the moment... later we'll return to it"). When they come back it is with the
permissive stack `LICENSING.md` already names — `onnxruntime-node` (MIT) plus
U²-Net or ISNet weights (Apache-2.0) — behind the same `.d.ts` contract.

**This does not have to block the build.** Everything in sections 3-7 can be
written and reviewed first; the uninstall has to land before the first non-owner
account exists, not before the first commit.

---

## 2. What "isolation" actually requires

Three of these are holes that exist today and are harmless only because there is
one user. With real accounts each becomes a way to see someone else's wardrobe.

**a. `currentAccountId()` fails OPEN.** No cookie means `DEFAULT_ACCOUNT`, which
is `main`, which is his closet. With real users a missing or expired session
would silently serve one person's clothes to another. It has to fail closed:
no session, no data, and the request never reaches a repository function.

**b. `/api/images/[id]` is not scoped at all.** Any authenticated request can
fetch any image by id. The ids are nanoids and hard to guess, which is
obscurity, not isolation — and ids are not secret: they appear in the HTML of
every closet page. Images need an owner and the route needs to check it.

**c. `AccountId` is a two-member literal union** (`"main" | "test"`) threaded
through the type system. That is load-bearing today — `isAccountId()` is what
stops a cookie naming an arbitrary closet — and it has to become an opaque
string validated against the database instead. This is the single biggest
mechanical change: the compiler will find the call sites, but there are many.

**d. Scripts fall back to `CLOTHER_ACCOUNT`, then to `main`.** Correct for
smoke/seed/backup, dangerous if it can ever be reached inside a request. The
fallback should be available only when there is no request at all.

Already fine: `items`, `outfits` and `item_analyses` all carry `account_id` and
are indexed on it, and every repository read is scoped. That work is done.

---

## 3. Schema

One new table, one migration, no changes to existing columns.

```
accounts
  id            text primary key      -- nanoid, opaque, appears in no URL
  email         text not null unique  -- stored lowercased and trimmed
  name          text not null
  password_hash text not null         -- scrypt, salt and params inline
  created_at    integer not null
  verified_at   integer               -- null until the email is confirmed
```

```
sessions
  token_hash    text primary key      -- SHA-256 of the cookie value
  account_id    text not null references accounts(id) on delete cascade
  created_at    integer not null
  expires_at    integer not null
  user_agent    text                  -- so "sign out everywhere" can show a list
```

```
password_resets
  token_hash    text primary key
  account_id    text not null references accounts(id) on delete cascade
  expires_at    integer not null      -- 30 minutes
  used_at       integer               -- single use, and kept to detect replay
```

Notes that matter:

- **Never store the session token or the reset token, only a hash.** A stolen
  database is then not a stolen set of logins. Same reasoning as the existing
  `passwordToken` cookie: the cookie holds a hash, never the secret.
- `accounts.id` is a nanoid rather than the email, because it lands in
  `items.account_id` on every row and an email address is a thing people change.
- `images` gains `account_id` too (see 2b). It is the one existing table that
  needs a new column, and the migration backfills it from `item_images`.

The existing two-closet feature survives as a per-user preference, not as the
identity: each account may still have "My closet" and "Test closet". That keeps
`scripts/` and the browser tests working, and it is what the tester asked for —
a disposable closet nobody has to read a real wardrobe to test against.

---

## 4. Login, in the shape this app already has

Middleware stays exactly where it is and keeps its job; only what it checks
changes. Today it compares a hash of one shared password. Tomorrow it looks up
a session token. The `OPEN_PATHS` list, the API-gets-401-and-a-page-gets-a-
redirect split, and the healthcheck exemption are all still right and should not
be touched.

- **Hashing: scrypt** from `node:crypto`. Built in, no dependency, deliberately
  slow. Not bcrypt (a dependency), not SHA-256 (fast, therefore wrong for
  passwords). Middleware runs on the Edge runtime and has no `node:crypto`, so
  hashing happens in a route handler and middleware only ever compares session
  token hashes — which Web Crypto can do.
- **Session cookie:** `httpOnly`, `secure`, `sameSite=lax`, 30 days, rotated on
  login. `lax` rather than `strict` so that following a link into the app does
  not land on the login screen.
- **Rate limiting:** login and reset both need it or the password is decorative.
  In-process token bucket keyed by email and by IP. This deployment is a single
  container, so in-process is honest; if it ever scales out, this is a lie that
  needs a shared store, and that should be written down at the top of the file.
- **What the owner sees:** `CLOTHER_PASSWORD` disappears. `configuredPassword()`
  and its "no password means no gate" behaviour go with it — that was right for
  a single-tenant app and is dangerous the moment a missing env var would expose
  everyone's closet. **The new gate fails closed.**

---

## 5. Password reset needs a decision he has to make

Everything above is self-contained. Reset is not: sending mail means a third
party who will see every user's email address, and the app currently talks to
nobody but Anthropic.

Three options, in the order I would pick them:

1. **Resend** — ~free at this volume, one API key, a good deliverability
   record, three lines of code. A US company processing user email addresses.
2. **SMTP through an account he already owns** — no new vendor, but Gmail-style
   SMTP gets rate limited and lands in spam once strangers are involved.
3. **No reset at first.** Ship signup and login; if someone is locked out he
   fixes it by hand. Honest for five friends, indefensible for fifty.

`data/` is a mounted volume, so one more environment variable is all the
infrastructure this needs whichever way it goes.

---

## 6. Porting his closet

His rows are `account_id = 'main'` and stay that way. The migration inserts one
account row whose `id` is literally `main`, so **not a single existing row
moves**. His wardrobe, his outfits, his corrections and his photos are untouched
by the port, which is the whole reason to do it this way rather than with a
nanoid and an update across every table.

`test` becomes a second account he owns, or a per-account closet under the
scheme in section 3 — either works, and it is a small decision I can make while
building unless he wants it made the other way.

**His password is set out of band, never in the repository.** A one-off script
reads it from the environment, hashes it, and writes the row:

```bash
CLOTHER_SEED_EMAIL=... CLOTHER_SEED_PASSWORD=... npx tsx scripts/seed-account.ts
```

The value he sent in chat will not appear in a migration, a commit, a fixture,
or a log line. It is also worth changing after the port: it has been sitting in
a chat log and in `CLOTHER_PASSWORD` as a shared secret, which is a different
threat model from a personal password.

---

## 7. The question I cannot answer for him

**`item_analyses` currently stores every correction anyone makes**, and
`CLAUDE.md` records his authorisation for that data narrowly:

> The corrections are authorised as golden/reference data for evaluation and
> training... That authorisation covers that use and no other.

That authorisation is his, about his household's judgements about their own
clothes. **It does not extend to other people's.** The moment a stranger
corrects a label, the table holds a third party's personal data collected
without their knowledge, for a purpose they were never told about.

This is not a blocker and it is not hard, but it has to be a decision rather
than a default. The options:

- **Only collect from accounts that have agreed**, with one plain sentence at
  signup. A checkbox nobody reads is worse than not collecting.
- **Collect from nobody but him** — a flag on the account, off by default. The
  eval set stops growing, and stays clean and clearly consented.
- **Collect from everyone silently.** I would not ship this, and I do not think
  he would want it once it is said out loud.

Whatever he picks, the analyse path needs a check, the answer needs recording in
`CLAUDE.md` next to the existing authorisation, and deleting an account must
take its analyses with it — `items` already cascades, and this should too.

---

## 8. Order of work

Each step is shippable and leaves the app working.

1. `npm uninstall @imgly/background-removal-node`, `npm run check`, update
   `LICENSING.md` to say the trigger was met and how. **Unblocks everything.**
2. Migration `009_accounts.sql` — the three tables, `images.account_id`, and the
   `main` account row. Drill the backup afterwards; the schema changed.
3. `currentAccountId()` fails closed; `AccountId` becomes an opaque validated
   string; scripts keep their env fallback but only outside a request.
4. Signup, login, logout, session middleware, rate limiting. `CLOTHER_PASSWORD`
   removed.
5. Scope `/api/images/[id]`. This is the isolation hole with teeth.
6. Password reset, per his answer to section 5.
7. `testing/isolation.mjs` — two accounts, and the assertion that each is blind
   to the other's garments, outfits, images AND image ids. The negative control
   is what makes it a test: sign in as B, request A's image id by hand, expect
   404.

Steps 1-3 are the port. Steps 4-7 are the feature.

---

## 9. What I need from him

1. **Licensing:** confirm the uninstall (section 1). It is the cheapest path and
   it changes nothing he uses today, but it is his call, not mine.
2. **Email provider** for reset, or "no reset at first" (section 5).
3. **`item_analyses` consent** for other people's corrections (section 7).
4. **Anything about hosting that I should know** — whether this stays on the one
   Railway container, and whether he is charging anyone, which changes the
   privacy story more than it changes the code.
