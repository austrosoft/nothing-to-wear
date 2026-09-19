# Nothing to Wear

Your closet, catalogued — and an AI that dresses you from it.

Photograph what you own. Each garment is cut off its background, labelled and
filed. Then ask for an outfit in your own words, or build one by hand from
what's actually in your wardrobe.

```
Capture ──▶ Clean up ──▶ AI labelling ──▶ Wardrobe ──┐
(photo)     (cut out      (category,       (closet)  │
             garment)      colour, …)                │
                                                     ▼
              Your photo ──────────────────▶ Try-on engine ──▶ Result
              (full body)                    (garment + body)   (preview)
```

Everything runs on your own machine. Your photos stay on disk; the only thing
that leaves is the garment image sent to the Claude API for labelling.

## Getting started

```bash
npm install
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
npm run dev:lan
```

`dev:lan` binds to every interface and prints a QR code. Scan it with your phone,
and you can photograph your wardrobe straight into the app. Both devices need to
be on the same network — if the page won't load, it's almost always a firewall on
the computer rather than the server.

Plain `npm run dev` serves localhost only.

Without an API key everything still runs; the labelling and stylist features
return a clear error instead of failing silently.

## Using it

**Add pieces.** One garment per photo, laid flat on a plain surface. The app cuts
it out, reads it, and fills in the form — category, colours, fabric, formality,
which seasons it actually works in, and a short note on how it styles. Correct
anything it got wrong and save. Pieces it's unsure about are flagged.

One photo is enough for most things. For a garment that needs more — a brand
tag, a care label, a printed back — tap **+ Angle** to attach up to two more
photos of the same piece; they're read together rather than as separate items.
This is worth doing when you want brand, size or care filled in: those fields
are only ever taken from text the model can actually read in a photo, never
guessed, so they stay blank until something shows them.

**Closet.** Everything you own, filterable by category and searchable in plain
language — "blue blouse", "linen", "wool coat". Search covers colour names,
fabrics and the styling notes, not just titles.

**Stylist.** Describe the situation — "I want to feel cute", "formal but not
stuffy", "cold and colourful" — and get complete outfits assembled from your own
wardrobe, with the reasoning for each.

**Build.** Search, drop pieces into slots, and watch the outfit come together.

## Configuration

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Enables labelling and the stylist. |
| `CLOTHER_MODEL` | `claude-opus-5` | Set to `claude-sonnet-5` to cut the cost of bulk closet imports. |
| `CLOTHER_CUTOUT` | `auto` | `model`, `floodfill`, or `none` to disable. `auto` tries the model and falls back. |
| `CLOTHER_RENDERER` | `collage` | Which outfit renderer to use. |
| `CLOTHER_DATA_DIR` | `./data` | Where the database and photos live. |
| `PORT` | `3000` | Dev server port. |

## Development

```bash
npm run check   # types, lint, and the pipeline smoke test
npm run smoke   # end-to-end pipeline test — needs no API key, costs nothing
npm run build
```

`npm run smoke` drives capture → cutout → dedupe → palette → save → search →
update → delete against a throwaway database. Run it after touching anything in
`src/lib/`.

Architecture, decisions and their rationale are in [`PROGRESS.md`](PROGRESS.md);
conventions for anyone (or anything) writing code here are in
[`CLAUDE.md`](CLAUDE.md).

## Background removal, and a licence to be aware of

Garments are cut off their background by a local matting model
(`@imgly/background-removal-node`), which runs on your machine — nothing is
uploaded. It takes ~3 seconds per photo on a CPU and handles the backgrounds a
wardrobe is actually photographed on: rugs, beds, wooden floors. The previous
flood-fill approach only worked against a plain wall, and on a patterned rug it
would confidently remove the wrong half of the picture.

> **That package is AGPL-3.0, and Nothing to Wear is therefore personal-use-only right
> now.** Running it on your own machine, or a server only you use, owes nobody
> anything. Letting other people reach it — even a few friends — would oblige
> you to offer them this entire application's source under the AGPL.
>
> This was a deliberate "deal with it later" call, not an oversight. The swap
> is a single file and the replacement is genuinely better.
> **See [LICENSING.md](LICENSING.md) before you host this anywhere.**

`npm run recut` re-cuts photos already in your closet — useful after changing
strategy, and it prints how much of each frame it removed.

## Data

Everything lives under `data/` — `clother.db` and the photo renditions in
`data/uploads/`. It's gitignored. Back it up by copying that one directory;
delete it to start over.
