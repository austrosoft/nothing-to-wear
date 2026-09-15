# Clother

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
(`CLOTHER_MODEL`, default `claude-opus-5`) and key resolution. Use
`client.messages.parse()` with `zodOutputFormat` for anything structured — never
parse JSON out of free text.

**Images are content-addressed.** `saveImage()` returns a row id; serve via
`/api/images/[id]?v=thumb|full`. Never write into `public/` and never put image
bytes in the database.

**Mind the client/server module boundary.** `src/lib/storage/images.ts`,
`src/lib/db/`, `src/lib/ai/` and `src/lib/vision/` import `sharp`, `node:fs` and
the database. A `"use client"` component that imports any of them — directly or
through a component it renders — fails the build with `Can't resolve 'fs'`.
Client-safe helpers live in their own module: import `imageUrl` from
`@/lib/images/url`, not from `@/lib/storage/images`.
`tsc` and `eslint` both pass on this mistake; only `next build` catches it,
which is why `npm run check` runs it.

**Every API route validates its input with Zod** and returns
`{ ok: true, data }` or `{ ok: false, error }` with a proper status code.

**Rendering an outfit goes through the renderer interface** in
`src/lib/render/`. `collage` is the v1 implementation (composes the item photos
into a board). A photoreal try-on renderer plugs in behind the same interface
later — do not couple UI directly to collage internals.

## Commands

```bash
npm run dev       # localhost only
npm run dev:lan   # 0.0.0.0 + prints LAN URL and a QR code for your phone
npm run check     # tsc --noEmit && eslint
```

`ANTHROPIC_API_KEY` in `.env.local` enables AI tagging and the stylist.
Without it the app still runs; AI features return a clear error.
