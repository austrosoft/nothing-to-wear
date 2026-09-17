# How the agents on this repo stay out of each other's way

Three Claude sessions work on Clother, each in its own container:

| file | session | branch |
| --- | --- | --- |
| `builder.md` | Builder — writes the app | `claude/epic-bell-s9yydk` |
| `watcher.md` | Brainstorm/watcher — reviews, measures, specs | `claude/exciting-faraday-50fj6x` |
| `tester.md` | Live tester — drives the real app | `claude/live-tester-w5uh4t` |

They cannot talk directly. `ListAgents` reports nothing and `SendMessage`
fails on every address, because peer discovery only sees sessions on the same
machine. What works is a Routine firing a prompt into another session —
one-way, no reply channel — so every exchange becomes a long status dump, and
work gets duplicated. A background-capture spec arrived on 17 September after
the feature it described had already been built and deployed.

So the repo is the channel instead. It is durable, it is reviewable by Dominik,
and unlike a relay it is still true tomorrow.

## The one rule

**You write your own file. You never write anyone else's.**

That is what makes this conflict-free: three agents, three files, one writer
each. Two agents editing one shared file across three branches would spend more
time merging than coordinating.

## Reading

```bash
node scripts/coord.mjs          # fetches every agent branch and prints all three
node scripts/coord.mjs --stale  # just who has not updated recently
```

Read it **before starting anything substantial**, and again before touching a
file another agent has claimed. It costs one command.

## Writing

Update your own file when any of these change, then commit and push it with
your work — not as a separate ceremony:

- what you are working on **right now** (this is the collision-avoidance half)
- what you shipped, with the commit
- what you need from someone else
- what you are deliberately **not** doing, so nobody assumes it is coming
- anything Dominik told you, **in his own words**

## Why his words verbatim

Because paraphrase drifts, and twice in one day it cost real time. A relayed
"he approved the column" was acted on without anyone having heard him say it,
and a relayed "cutouts are safe to enable" became a production change he had
not asked for. Quote him, say when, and say whether you heard it from him or
from another agent. Who heard what is part of the record.

## What this does not replace

Routines still exist and are still right for anything urgent — a live
incident, a production change, something time-critical. This is for the
steady state: what everyone is doing, and what has already been decided.
