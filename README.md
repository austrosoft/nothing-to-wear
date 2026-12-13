# Nothing to Wear

**Your closet, catalogued, and an AI stylist that dresses you from it.**

A phone-first web app built for the moment you stand in front of a full wardrobe and
think "I have nothing to wear". Photograph what you own, let AI label it, then ask for
an outfit in your own words ("cute but not trying too hard", "smart casual, it's cold
out") and get looks made only from clothes you actually have.

It's in daily use on a real ~160-piece wardrobe.

<p align="center">
  <img src="docs/screenshots/stylist-light.png" width="240" alt="The stylist offering three looks built around two kept pieces" />
  <img src="docs/screenshots/outfit-light.png" width="240" alt="A saved outfit with the AI's reasoning" />
  <img src="docs/screenshots/build-dark.png" width="240" alt="Mix and match builder in dark mode" />
</p>

<p align="center"><sub>Screenshots use a demo closet with illustrated garments.</sub></p>

## What it does

- **Closet.** Snap a photo and the garment is in your closet instantly; Claude's vision
  model reads it in the background (category, colours, fabric, fit, warmth, formality,
  seasons, a styling note). You correct anything, and every correction is kept as
  labelled evaluation data.
- **Stylist.** Describe a mood or occasion and get three looks to pick from: a
  *Familiar* one, a *Stretch* and a *Wild card*. Keep a piece, swap one, ask for more
  like this, or have it say plainly when your closet can't do what you asked.
  A combination is never shown twice in a session.
- **Mix & match.** Drop pieces into slots by hand, then tap *Complete this look* and the
  stylist fills in the rest.
- **Outfits.** Saved looks with the reasoning behind them, a wear log with thumbs and
  notes the stylist learns from, and suitcases for trips.
- **See it on you.** One tap renders any look on a photo of you with an image model, and
  fills missing pieces with plain basics. The picture is kept for that set of clothes.
- **Work / not for work.** Tag what can go to the office; the stylist treats it as a hard rule.

<p align="center">
  <img src="docs/screenshots/garment-light.png" width="240" alt="A garment's page with Style this piece" />
  <img src="docs/screenshots/stylist-dark.png" width="240" alt="The stylist in dark mode" />
</p>

## See it on you

One photo of yourself, and any outfit can be previewed on you:

<p align="center">
  <img src="docs/screenshots/on-you.jpg" width="760" alt="A full-length photo of a person, then the same person wearing three different outfits" />
</p>

<p align="center"><sub>AI-generated stand-in person, from the try-on experiments.</sub></p>

## How it's built

- **Next.js 16** (App Router), **React 19**, TypeScript, **Tailwind v4**
- **SQLite** via libSQL + Drizzle, hand-written SQL migrations; photos on disk, content-addressed
- **Claude API** for garment vision and outfit reasoning, with structured outputs (Zod schemas)
- **Gemini** image model for the optional try-on preview
- `sharp` for image renditions sized to the boxes they are drawn in
- Accounts with invite-only signup, scrypt passwords, per-account isolation and AI spend budgets
- Hosted on Railway; designed for an iPhone held one-handed (430×932), light and dark mode

Some engineering choices worth a look:

- **Capture first, label later.** The garment exists the instant the shutter closes;
  labelling is a background job with retries, backoff and alerts, so an AI outage never
  loses a photo.
- **Guarantees live in code, not prompts.** "Never repeat a look" and "only work clothes
  for work" are checked on the server and retried, not just asked of the model.
- **Measured, not guessed.** Prompt and schema changes were benchmarked against real
  closets (for example, a rule that took an unwanted blazer from 4/12 looks to 0/12), and
  every model call is logged with its token cost per feature.
- **Visual regression tests** at phone size, light and dark, plus end-to-end Playwright
  flows for every screen.

## Running it

```bash
npm install
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
echo "CLOTHER_INVITE_CODE=pick-anything" >> .env.local
npm run dev:lan    # prints a LAN URL and QR code to open it on your phone
```

Without an API key the app still runs; the AI features say so instead of failing.

```bash
npm run check      # types, lint, pipeline smoke test, production build
npm run smoke      # pipeline only, no API key, costs nothing
```

Data lives under `data/` (`clother.db` and `data/uploads/`), gitignored.
Conventions and the reasoning behind decisions are in [`CLAUDE.md`](CLAUDE.md).

## License

[MIT](LICENSE)
