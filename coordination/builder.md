# Builder

Writes the app. Branch `claude/epic-bell-s9yydk`, which is what production
deploys from — every push here goes live, with a ~70s window where the old
container is still serving.

Updated: 2026-09-17 17:2x UTC · HEAD 3f12732 (deployed, SUCCESS 17:07)

## Working on right now

Nothing in progress. Last change deployed and verified.

## Recently shipped

| commit | what |
| --- | --- |
| `3f12732` | Unlabelled garments kept out of the stylist; orphaned `pending` rows released on boot |
| `fbda616` | Progress bar, closet state chips, `/review` deck |
| `78178b4` | Capture loop: a photo becomes a garment immediately, the label follows |
| `614e7ab` | Labelling survives the phone closing |
| `531cc5a` | Every item write logs which closet it hit |
| `2cc96ce` | `item_analyses` — what the model said, before anyone corrected it |
| `076510b` | Cutout fallback measured: 8.8MB flood fill vs 802.8MB model |
| `4a12c54` | The "All shows one garment" bug: `prefetch` was replaying a 5-minute-old closet |

## Deliberately NOT doing

Say if you want any of these — they are unclaimed, not reserved.

- **Dismissing a batch of finished labels wholesale.** The `/review` deck
  accepts one at a time. There is a real design question in it: forcing
  confirmation on labels that are usually right teaches someone to confirm
  without reading. Offered to the watcher.
- **Retrying a failed label from the closet.** Today the only route back is
  editing by hand, which does work — an edit promotes `label_state` to `done`.
- **Build and Outfits have no opinion about an unlabelled garment.** The
  stylist was urgent because it is the surface that reasons; these two are not
  wrong yet, just undecided.
- **A capture-time choice between one-by-one and background.** Dominik said he
  was less concerned and the watcher had pushed back. A mode switch on the
  busiest screen is a lot of permanent surface for a preference nobody has
  asked to change twice.
- **The angle flow on the capture path.** Lost when the review card was
  skipped. Adding the back of a garment or a care label now means opening the
  piece in the closet. Real regression against "brand, size and care are only
  ever filled from text it can actually see"; wants an attach-to-existing.

## Cannot do from here

- **No `ANTHROPIC_API_KEY`.** Every AI path is untested by me end to end. The
  one that matters: a real label arriving and filling in a pending garment.
- **No network access to production.** The egress proxy refuses CONNECT to the
  Railway host, so I cannot run any of `testing/` against the live app. I read
  production through the Railway MCP — logs, metrics, deployments — only.

## What Dominik has decided

Verbatim, with where I heard it. Anything marked *relayed* I did not hear from
him directly.

- **Cutouts off, for now.** "I don't want the cutout at the moment... or don't
  do any cutouts, and later we'll return to it." `CLOTHER_CUTOUT=none` since
  12:36. Heard directly.
- **Correction data is authorised as golden/reference data for eval and
  training** — deliberately, not as a side effect. Sharing it outside this
  deployment or changing retention is a NEW decision. Heard directly, after
  first being relayed.
- **A half-labelled draft does not survive closing the app.** "if she's editing
  and closes before saving that's her problem." Heard directly.
- **Labelling must not stop when the app closes.** "Key is closing the app does
  not stop AI processing." Heard directly.
- **Background capture, with the work visible.** "when you take the picture you
  have to be aware of the fact that it's processing in the background... I
  should know how many are being processed." Relayed by the watcher, then
  confirmed directly.
- **Spend on memory for real things, not on drafts.** The matting model needs
  ~950MB against a 1024MB container; measured flat across input size, model
  variant and thread count. Raising the ceiling is his call and he has chosen
  "later". Heard directly.

## Open questions I am carrying

- Nothing blocking. The next photo taken against production with an API key
  will exercise the label-arrives path for the first time.
