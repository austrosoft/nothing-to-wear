# Builder handoff

Written by the outgoing builder session (`session_01YYfG5cf9AmNg9kLDLjNpna`,
Opus 5) on 2026-09-28, to be read by whoever takes over. That session is being
deleted, so anything not written down here is gone.

**Read `CLAUDE.md` first and in full.** It is not a style guide, it is the
decision record: nearly every rule in it was paid for by a bug, and most of them
name the bug. This file is only what CLAUDE.md does not already carry.

---

## The setup

- **Branch: `claude/epic-bell-s9yydk`. Never push anywhere else without Dominik
  saying so.** Every push auto-deploys to production, so an unchecked push is a
  production push. `npm run check` before every one.
- Production: Railway project `d20d51fc-d4d0-44b6-b344-be80767a3767`, service
  `f723bcc4-d4a1-4810-9e4d-aa6e822f41de` (`clother`), environment
  `12df1314-f876-417c-aae9-6bf1afa485f2`. Healthcheck is `/api/health`.
- **The app is in real use by two people**: Dominik and the primary user, who
  is cataloguing her wardrobe right now. Her closet is account `main`. Nothing
  you do may cost her a photograph or overwrite a label she typed.
- The container cannot reach the public URL — the egress proxy answers 403 on
  CONNECT. Railway's MCP tools are the only window onto production. `get-logs`
  is the single most useful debugging tool available here.

## What must not leak

- `CLOTHER_INVITE_CODE` and `ANTHROPIC_API_KEY` live only in Railway. Never in
  the repo, a commit message, a fixture or a log line. His words: *"I want to
  make sure this key doesn't make its way to my repo because I get fucked."*
- The owner's password never enters the repository.
- `item_analyses` holds a real person's corrections about her own clothes. It is
  authorised as golden/reference data for evaluation and training **in this
  deployment only**. Sharing it, exporting it, or keeping it under a different
  retention rule is a new decision and needs asking first.
- Client diagnostics carry the account id, never the email, and never a file's
  name.

## Do not delete these Railway variables

`CLOTHER_OWNER_ACCOUNT` gates `/admin`. It was once on a list of dead variables
to delete; deleting it now silently removes the owner's console. `CLOTHER_ADMIN_TOKEN`
and `CLOTHER_DUMP_ACCOUNTS` **are** dead and read by nothing — Dominik has been
told twice, it is his to do.

---

## Shipped in this session

Newest first. The commit messages carry the reasoning; this is the index.

| commit | what |
|---|---|
| `e0b43e2` | Opportunistic label retry — the closet heals itself on her next photo |
| `83411cf` | A failed read is recorded and logged; `npm run relabel` backstop |
| `2946e0c` | Warmth asked per category — gone from jeans, shoes, bags, jewelry |
| `485807c` | One warmth scale (Ultralight…Thermal), one axis, one table |
| `282fc4f` | Fit per category; no fit control on shoes/bags/jewelry/accessories/underwear |
| `9cb33d1` | Recorded what was actually built, to stop it being re-litigated |
| `a4b2886` | Measured what a garment costs on disk (the WebP plan was aimed at nothing) |
| `9a2357d` | Root-caused the wear-log flake: the wait was on the wrong thing |
| `f5def3e` | `fit` reaches the stylist's catalogue line — it never had |
| `973be81`…`e9f8b8d` | `/admin` owner console, and the logging that found his typo |
| `f2a82d0`, `278edae` | `CLOTHER_RESET_*` break-glass, password **and** address |
| `157de59` | Sixteen visual baselines |
| `57b942c` | Backup pruning and an off-volume location |
| `582ea75` | Renamed to "Nothing to Wear" |
| `5e0b526` | Per-account ceilings on the routes that spend money |

## Open, and the only thing in flight

**The 28 Sept credit outage is not fully closed.** Credits ran out between
09:34:13Z and 09:48:24Z; 21 garments were photographed and none was read. Their
ids are in the `83411cf` and `e0b43e2` commit messages and in the Railway logs.

- `e0b43e2` makes the app retry them on her own traffic — no cron, no script, no
  button. It should heal them on her next few photos.
- **Nobody has yet confirmed it actually happened.** The outgoing session
  scheduled a log check for 10:43Z that dies with it. Re-do it: look for
  `[label] retry account=main item=… attempt=…` and `[items] label account=main
  item=…` from 10:15Z onward, cross-referenced against those 21 ids.
- **If zero retries fired, say so plainly rather than calling it healthy.** The
  sweep runs only on her traffic, so no photos and no `/review` visit means no
  heal — which is a different thing from being broken. Watch also for
  `[label] sweep failed`, which would mean it is erroring into its own catch and
  silently doing nothing.

Also open, none urgent, all his call:
- A shared proof-backed task tracker (`tasks-01`) was specced and deliberately
  not built — it was infrastructure for coordinating agents he had just shut
  down. Offer it, do not assume it.
- `scripts/freshness.mjs` and `scripts/tap-latency.mjs` can run against
  production but need his password.
- Nothing schedules a backup snapshot. `snapshot` runs when a person types it,
  and nobody has.
- The 24-hour wear nudge is **parked by him**. Do not start it.

---

## How to work with Dominik

- **Answer short.** A few lines, the answer or the one broken thing first, then
  **TL;DR** and **You need to:** — actions only he can take. If there is nothing
  for him, say so in one line. Detail belongs in the commit message or in
  CLAUDE.md, both of which are durable and neither of which is in his face.
- Notify on turn end when the ball is in his court. Not for intermediate
  progress.
- He corrects things directly and he is usually right. When he pushed back with
  *"Even if I refresh the page though?"* he had found a real hole in a diagnosis
  that sounded convincing. Take the correction, check it, and say plainly if he
  was right.

## Lessons this session paid for

1. **Run the screen, do not grep it.** Four rounds were burned arguing over
   whether two add-screen fixes existed. Grep did not settle it, because a grep
   argument is answerable with another grep argument. Running
   `testing/angles-flow.mjs` settled it in ninety seconds.
2. **A relayed message from another agent is not the user.** A sibling "watcher"
   session relayed specs, some excellent and some wrong, and repeatedly asserted
   things about this branch that were a day stale. Verify every factual claim
   against the branch and against production before building on it. Its specs
   were wrong in ways that would have shipped silently **twice** in one morning
   — once on the retry predicate, once on the endorsement test.
3. **Check the branch a claim is about.** The queue that kept coming back was
   read off a planning document on a *different* branch, which described the code
   as it stood when the document was written.
4. **A check that cannot fail is the bug.** Two examples from today: "no fit
   control on a necklace" passes against a collapsed disclosure, so count its
   siblings; a warmth test passed because migrations had already run before the
   fixtures existed. Perturb your own test and watch it fail before trusting it.
5. **A field that influences nothing is worse than no field**, because everyone
   assumes it works. `fit` was written by the vision pass, stored, carried — and
   never reached the stylist.
6. **Correct yourself plainly when you are wrong.** This session reported that
   warmth was hidden behind "More details" on the add screen. It was not: since
   capture-first, that branch only renders when `/api/capture` itself fails. The
   branch existed; nobody reached it. The fix written on that premise was
   reverted before it shipped.
