# Licensing decision: background removal

**Status: personal use only. Do not host Clother for anyone but yourself.**

Decided 2026-09-15. Revisit before the first deploy that other people can reach.

> **2026-09-16 — that deploy has happened.** Clother is live on Railway at
> `<your-app>.up.railway.app`, auto-deploying the working branch, with
> no authentication in front of it. The first trigger below is therefore
> **tripped**: the URL is public, so anyone who has it can open the app, browse
> the wardrobe, and spend the owner's Anthropic credits through `/api/analyze`.
> Traffic was zero at the time of writing. The GitHub repository is private, so
> the fourth trigger is not tripped.
>
> This is a note, not a resolution. It stays here until the app is either put
> behind auth, or the dependency is swapped, or both.

## What was decided

Garment cutouts use `@imgly/background-removal-node`, which is **AGPL-3.0**.
It was chosen because it works: on a real photo of a navy sweater on a
patterned rug it removes the floor completely in ~3.5s on CPU, where every
heuristic tried before it failed badly (see `PROGRESS.md` §16-17).

The decision was to keep it for now and deal with the licence when hosting
becomes real, rather than delay cataloguing a wardrobe over a problem that does
not yet exist.

## Why this is fine today

The AGPL's obligation is triggered by **conveying the software to others**,
including letting them interact with it over a network. Running Clother on your
own machine, or on a server only you use, conveys it to nobody. Nothing is
owed.

## What triggers the swap

Any of these, and this has to be dealt with **first**:

- Hosting Clother somewhere other people can open it, even a handful of friends
- Putting it behind a login for anyone but you
- Shipping it as a product, free or paid
- Publishing the repository publicly while the dependency is still in it

At that point the AGPL would require offering every user the complete source of
**this entire application** under the AGPL — not just the library.

## How to swap it

Two files: `src/lib/vision/model-cutout.ts` and
`types/imgly-background-removal-node.d.ts`. Nothing else references the
dependency, and `cutout()` falls back to the flood fill when it is absent, so
removal degrades rather than breaks.

**This was verified rather than assumed, and it took three attempts to become
true.** Each attempt fixed a real layer and left another one broken:

1. A dynamic `import()` inside a try/catch is not optional at all. A bundler
   resolves the specifier at build time, so with the package uninstalled the
   app failed to compile with `Module not found` and the runtime fallback never
   ran, because there was no runtime.
2. The `turbopackOptional` comment fixed the bundler — and `next build` also
   runs `tsc`, which failed with `TS2307: Cannot find module` on the same line.
   Still a broken build, one layer up. (Found by a second agent who actually ran
   the uninstall; it had been claimed fixed here without being retested.)
3. `types/imgly-background-removal-node.d.ts` declares the one function this
   app calls, so the type checker is satisfied in both states. `@ts-ignore`
   would also silence it, but it disables checking on that line and this repo's
   eslint bans it outright — which `npm run build` does not catch and
   `npm run check` does. `@ts-expect-error` is worse: it errors on every build
   where the package IS installed.

That `.d.ts` is also the contract a replacement has to meet.

**Do not edit this paragraph without re-running the proof.** Both directions,
the whole pipeline, not just the build:

```bash
mv node_modules/@imgly /tmp/imgly-stash && npm run check   # must exit 0
mv /tmp/imgly-stash node_modules/@imgly && npm run check   # must exit 0
```

Verified at the commit that added the `.d.ts`: exit 0 both ways, with the smoke
test passing on the flood fill in the absent case.

Replace with a permissively licensed stack of the same class:

- `onnxruntime-node` — MIT
- U²-Net or ISNet weights — Apache-2.0

Same quality, same rough speed, no copyleft. This was not done initially only
because the sandbox the code was written in could not reach the model weights,
so it could not be tested — not because it is worse. It is the better option.

Then: `npm uninstall @imgly/background-removal-node && npm run recut`.

## Checking where it stands

```bash
npm ls @imgly/background-removal-node   # is it still here?
grep -rl "background-removal" src/      # should only ever be model-cutout.ts
```

The app logs a warning naming this file whenever the model loads with
`NODE_ENV=production`, which is the moment the question becomes live.
