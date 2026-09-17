# Lessons

Mistakes that cost real time on this project, written down so they cost it once.
Each one is here because it was *believed* before it was checked.

## A check whose result the fixture decides is not checking the code

The closet felt choppy on the phone. Measurement said every navigation was
"instant", 60-80ms. Both were true, because the measurement ran against an
**empty closet** — and an empty database makes the entire image path free. The
actual bug was a full-resolution PNG loaded into a 140px grid cell, which costs
nothing when there are no cells.

This shipped twice while tooling reported success.

The general shape, which showed up three times in one day in three disguises:

| what was checked | why it could not fail |
| --- | --- |
| `npm run check \| grep ...` | the pipeline reported grep's exit status, not the build's |
| healthcheck on `/api/version` | the route touches nothing, so it answers 200 on a server whose every page 500s |
| navigation timing on an empty DB | no data means no work means no slowness to find |

**Before trusting a green check, ask what would have to be true for it to go
red.** If the answer depends on the fixture rather than on the code, it is
measuring the fixture.

### The fix is usually a per-element invariant, not a page total

Aggregate timings are a function of volume, so they need a big fixture before
they degrade. Invariants fail at N=1:

```js
// Fails on a single garment, on an almost-empty database.
assert(img.naturalWidth <= paintedWidth * devicePixelRatio * 2)
```

One photo, 3024px natural against ~458px painted, fails by 3.5x immediately.
`scripts/perf.mjs` does exactly this, and it was verified by pointing the code
back at the bug and confirming it exits non-zero.

## A test you just edited is a test you have not verified

After making the oversize check `object-fit` aware, it passed. That proved
nothing on its own — the change could equally have broken its ability to fail.
Re-running it against the deliberately-reintroduced bug is what made the pass
meaningful. Any change to a check needs both directions re-proved.

## "Optional" and "verified optional" are different claims

`LICENSING.md` twice stated that uninstalling the AGPL cutout package left a
working app. It did not, twice, for two different reasons — a bundler resolving
a dynamic import at build time, and then `tsc` still demanding the types. Both
were found by someone actually running the uninstall.

If a document claims a procedure works, the document should carry the command
that proves it, and that command should have been run.

## Localhost hides whole classes of bug

- A login redirect built from `req.url` worked perfectly on localhost and sent
  the phone to `https://0.0.0.0:8080/` in production, because in a route handler
  `req.url` is the address the server is *bound* to. Reproducing it needed the
  test server bound to `0.0.0.0` rather than `localhost`.
- Navigation measured against a local server on the same machine reports
  "instant" for everything, because there is no network and no distance.

## A module that runs on import cannot be tested

`scripts/backup.ts` dispatched its CLI at the top level, so
`import { snapshot } from "./scripts/backup"` took an unasked-for snapshot and
then called `process.exit` — silently killing the importing process. It was
found by writing a test that imported it, and it would never have been found by
running it. Guard CLI dispatch behind a check that the file is the program being
run.

## Two agents editing the same live config is an outage waiting to happen

A healthcheck path was pointed at a deliberately non-existent route as a
negative control, could not be reverted, and was then pushed over. Every
subsequent redeploy added another container contending for a single-attach
volume. Whoever holds a piece of infrastructure drives it; the other relays.

## `curl` cannot see a bug that only exists when you navigate

"When you click All, it doesn't show all — then I click Tops and the rest
appear." The obvious reading is that the query is wrong, and every server-side
check agreed it wasn't: `curl /api/items` returned all three garments, the
repository scoped both reads identically, `/closet` server-rendered correctly.

The bug was in the browser. The tab bar's Links carried `prefetch` — which is
`prefetch={true}`, a *full* prefetch that stores the rendered page **with its
data** and replays it for five minutes, `force-dynamic` or not. Tapping Closet
replayed the closet as it stood when the tab scrolled into view. A category chip
was a URL nothing had prefetched, so it came from the server and was correct.
Two screenshots of the same closet, minutes apart, said "3 pieces" and "1 piece"
— and *that* disagreement, not the missing garments, was the thing that pointed
at a cache rather than a query.

`curl`, `page.goto()` and every server test fetch a URL. A router cache only
exists for a *client-side navigation*, so none of them can reach this bug. The
check has to write on the server and then arrive at the page by clicking, which
is what `scripts/freshness.mjs` does.

**When the server is demonstrably right and the screen is demonstrably wrong,
stop re-reading the query.** Something between them is holding an old copy.

### And: a guard written after the fix proves nothing until it fails

`freshness.mjs` passed the moment it was written, which was worth exactly
nothing — it was written against a fixed build. Reverting the one-word fix,
rebuilding, and watching it report `showed 0, closet holds 2` is what made it a
test. Both directions, every time.
