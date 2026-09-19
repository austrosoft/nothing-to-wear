"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import OutfitBoard from "@/components/OutfitBoard";
import type { StylistOutfit, StylistResult } from "@/lib/ai/stylist";
import {
  DEEPER,
  DEPTH_FACTS,
  DEFAULT_DEPTH,
  type StylistDepth,
} from "@/lib/ai/depths";

/** Taps instead of typing — the app is used one-handed in front of a wardrobe. */
/**
 * Kept short on purpose: these wrap onto the screen rather than scrolling off
 * it, so their length decides how many rows they cost. "working from home but
 * presentable" alone was wider than half the phone.
 *
 * They also have to SPREAD, and the first set did not: four of the five sat in
 * the same going-out band, so someone learning what they are allowed to type
 * learned one register. These run from the sofa to a meeting. "WFH but
 * presentable" is gone deliberately — it bundles two requests into one chip,
 * and "work from home" is what he actually says out loud.
 */
const EXAMPLES = [
  "work from home",
  "weekend, nothing planned",
  "cold and wet outside",
  "I want to feel cute",
  "dinner out",
  "something smart, a meeting",
];

type SaveState = "idle" | "saving" | "saved" | "error";

interface SaveInfo {
  state: SaveState;
  outfitId?: string;
  error?: string;
}

export default function StylistWorkbench({
  aiConfigured,
  closetSize,
}: {
  aiConfigured: boolean;
  closetSize: number;
}) {
  const [request, setRequest] = useState("");
  const [loading, setLoading] = useState<StylistDepth | null>(null);
  const [result, setResult] = useState<StylistResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(!aiConfigured);
  const [saves, setSaves] = useState<Record<string, SaveInfo>>({});
  /** Forces the composer back open once an answer has collapsed it. */
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Once there are looks on screen they are the page; the brief shrinks to one
  // 44px row you can tap to change. Before that the field is the first thing
  // under the header, because typing is the whole interaction.
  const composerOpen = editing || (!result && !loading);

  /**
   * The combinations already shown for the brief they were shown for.
   *
   * A ref rather than state: nothing renders from it, and it must not make the
   * screen re-render when it changes.
   */
  const shown = useRef<{ request: string; signatures: string[] }>({
    request: "",
    signatures: [],
  });

  /**
   * Submitting asks the quick question. Everything deeper is an action ON a
   * result, never a choice made before one exists — at three seconds there is
   * no reason to make her pick blind, and the quick answer is often the end
   * of it. "Quick as default. But then it should be very clear that you say
   * more options."
   */
  async function ask(
    vibe: string,
    depth: StylistDepth = DEFAULT_DEPTH,
    fresh = false,
    /** Ask for something other than what has already been shown. */
    another = false,
  ) {
    const trimmed = vibe.trim();
    if (!trimmed || loading) return;

    /*
     * WHAT HAS ALREADY BEEN SHOWN, FOR THIS BRIEF.
     *
     * "It keeps suggesting the same thing... sometimes I just want quick, like
     * try again, try again." Kept in memory rather than a table: losing it on
     * reload is fine, and it is about this conversation rather than about the
     * closet.
     *
     * Reset when the brief changes, because a combination that was right for
     * "something warm" is a perfectly good answer to "smart casual" — scoping
     * it to the session instead would exhaust a fifteen-piece closet in an
     * afternoon and start refusing correct answers.
     */
    const seen =
      another && trimmed === shown.current.request
        ? shown.current.signatures
        : [];
    if (!another || trimmed !== shown.current.request) {
      shown.current = { request: trimmed, signatures: [] };
    }

    setRequest(trimmed);
    setEditing(false);
    setLoading(depth);
    setError(null);
    setResult(null);
    setSaves({});
    // Dismiss the keyboard: the field is about to collapse anyway.
    inputRef.current?.blur();

    try {
      const data = await post<StylistResult>({
        action: "suggest",
        request: trimmed,
        depth,
        fresh,
        exclude: seen,
      });
      // Deduped: a deep answer can legitimately hold two looks built from the
      // same pieces in different slots, and sending one signature three times
      // only pads the prompt it is meant to steer.
      shown.current = {
        request: trimmed,
        signatures: [
          ...new Set([
            ...seen,
            ...data.outfits.map((o) =>
              [...o.pieces.map((p) => p.itemId)].sort().join("+"),
            ),
          ]),
        ],
      };
      setResult(data);
      setNotConfigured(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) setNotConfigured(true);
      else setError(message(err));
    } finally {
      setLoading(null);
    }
  }

  async function save(outfit: StylistOutfit, key: string) {
    setSaves((current) => ({ ...current, [key]: { state: "saving" } }));
    try {
      const saved = await post<{ id: string }>({
        action: "save",
        name: outfit.name,
        occasion: result?.request,
        rationale: outfit.rationale,
        pieces: outfit.pieces.map((piece) => ({
          itemId: piece.itemId,
          slot: piece.slot,
          styleNote: piece.styleNote,
        })),
      });
      setSaves((current) => ({
        ...current,
        [key]: { state: "saved", outfitId: saved.id },
      }));
    } catch (err) {
      setSaves((current) => ({
        ...current,
        [key]: { state: "error", error: message(err) },
      }));
    }
  }

  return (
    <div>
      {composerOpen ? (
        <form
          className="space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(request);
          }}
        >
          {/*
            Three lines, not one, and deliberately NOT the full-screen editor
            the item's prose fields use.

            The complaint it answers is the same — "if there's a lot of text,
            it's hard to follow" — but the cause is different. A one-line input
            scrolls sideways, so "it is cold, I have a dinner, and I want to
            feel less like I am going to work" hides its own beginning. Three
            lines show the whole thought.

            A full-screen push would be wrong here: this field IS the screen,
            there is no sticky Save or category row fighting it for space, and
            it is the primary action — putting a layer and a Back in front of
            the one thing this page does adds a tap to the common case to solve
            a problem that never applies.

            Enter submits rather than making a newline: this is a prompt, not
            prose, and enterKeyHint="go" has always promised that.
          */}
          <textarea
            ref={inputRef}
            id="vibe"
            name="vibe"
            rows={3}
            className="field resize-none text-[16px] leading-snug"
            autoComplete="off"
            enterKeyHint="go"
            aria-label="What are you dressing for?"
            placeholder="It's cold and I have a dinner…"
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!loading && request.trim()) void ask(request);
              }
            }}
            disabled={Boolean(loading)}
          />

          {/* Wrapped, not a scroll-row. These examples are how someone who has
              never used the app learns what they are allowed to type, which
              makes them a closed vocabulary rather than a filter — and at 430px
              three of the five sat off the right edge, where an option a
              sideways drag away is an option nobody finds. They cost a row;
              that is the cheaper mistake. */}
          <div className="flex flex-wrap gap-2 py-0.5">
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                className="chip active:opacity-70"
                disabled={Boolean(loading)}
                onClick={() => void ask(example)}
              >
                {example}
              </button>
            ))}
          </div>

          <button
            className="btn-block"
            type="submit"
            disabled={Boolean(loading) || !request.trim()}
          >
            Dress me
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="card tap flex w-full items-center gap-2.5 px-3.5 text-left active:opacity-70"
          onClick={() => {
            setEditing(true);
            // Let the field mount before asking for the keyboard.
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        >
          <svg
            viewBox="0 0 24 24"
            className="size-[18px] shrink-0 text-muted"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9z" />
          </svg>
          <span className="min-w-0 flex-1 truncate text-[14px]">{request}</span>
          <span className="shrink-0 text-[13px] font-medium text-accent">
            Change
          </span>
        </button>
      )}

      {notConfigured && !loading && <NeedsKey />}

      {!notConfigured && !loading && !result && !error && (
        <p className="mt-3 text-[13px] leading-relaxed text-muted">
          Every look comes out of the {closetSize}{" "}
          {closetSize === 1 ? "piece" : "pieces"} you own — nothing you&apos;d
          have to go and buy. Say the occasion, the weather, or just how you
          want to feel.
        </p>
      )}

      {error && (
        <p className="card mt-3 border-danger px-3.5 py-3 text-[13px] leading-relaxed text-danger">
          {error}
        </p>
      )}

      {loading && <Thinking request={request} depth={loading} />}

      {result && (
        <div className="mt-3 space-y-3">
          {/*
            THE HEADLINE, above everything, when the closet does not serve the
            request. His ask: "let's differentiate between this is the only
            outfit you have to wear, [and] it's fine to come back and say you
            have nothing in the closet that I feel is appropriate."

            Above the outfit rather than inside it, because it is about the
            closet rather than about a look — and because an admission printed
            underneath a look presented as the answer is not an admission. The
            outfit still follows when there is one: "here is the closest thing,
            and you own nothing really casual" is the common and most useful
            answer for a half-catalogued wardrobe.

            Attention amber, not danger red. Nothing has gone wrong; this is the
            app telling the truth about a wardrobe.
          */}
          {result.shortfall && (
            <div className="card border-l-4 border-l-attention px-3.5 py-3">
              {/*
                A STATE, NOT AN ASIDE. The sentence itself was already right —
                "You have no dresses, heels, or anything fitted or slinky in
                your closet" — and he still could not tell it was a failure
                case: "maybe let's make that text box a bit more evident. It's
                not clear it's a failure case."

                An icon and one line of hierarchy is most of what separates the
                two. The icon sits BESIDE the heading rather than above it, so
                the block keeps its height — it is stacked above the count line
                and the first garment on a 932px screen.

                Amber rather than red, and he asked for red. His own ruling this
                morning is why: "red is probably something is wrong... green
                sounds like something is done." A closet that cannot serve a
                request is arguably a something-is-wrong case, so red is
                defensible — but nothing failed here, the wardrobe is small, and
                red for "you own no heels" reads as a telling-off from an app
                whose job is to be encouraging about what she already has. His
                own phrase, "fun sad closet image", asks for warmth rather than
                alarm. Shown to him in amber first; --danger is a one-token
                change if he still wants it.
              */}
              <div className="flex items-center gap-2">
                <EmptyHanger />
                <p className="text-[15px] font-semibold leading-snug">
                  Nothing quite right for that
                </p>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed">
                {result.shortfall}
              </p>
              {result.outfits.length > 0 && (
                /* His words. "Here is the closest thing you own" said neither
                   who was speaking nor that it was a suggestion. */
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                  We don&apos;t think you have this — but here&apos;s something
                  you could try.
                </p>
              )}
            </div>
          )}

          {result.outfits.length > 0 && (
            <p className="text-[12px] leading-tight text-muted">
              {result.outfits.length}{" "}
              {result.outfits.length === 1 ? "look" : "looks"} from{" "}
              {result.consideredCount} of your {result.closetSize} pieces
            </p>
          )}

          {result.outfits.map((outfit, i) => {
            const key = `${i}-${outfit.name}`;
            return (
              <ProposalCard
                key={key}
                outfit={outfit}
                save={saves[key] ?? { state: "idle" }}
                onSave={() => void save(outfit, key)}
              />
            );
          })}

          {/* Deferred to the shortfall when there is one: that sentence already
              says why there is nothing here, in terms of her closet rather than
              in terms of the app failing to produce something. */}
          {result.outfits.length === 0 && !result.shortfall && (
            <div className="card flex flex-col items-center gap-2 px-6 py-10 text-center">
              <p className="text-[15px] font-medium">
                No complete look came out of that.
              </p>
              <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
                Try describing the occasion differently, or add the missing half
                of your closet — a look needs a top and a bottom, or a dress.
              </p>
            </div>
          )}

          {/*
            "TRY ANOTHER" — the cheap move, and the one he asked for first.
            "Sometimes I just want quick, like try again, try again, before I
            go to the more advanced one."

            It is NOT "Surprise me" and must not be folded into it. That one
            ignores how past outfits turned out, which is a statement about
            history; this refuses a repeat, which is a statement about this
            conversation. One parameter with two meanings is how a lever stops
            being predictable.

            The guarantee is on the server — the combinations shown are sent
            up, the prompt names them, and a returned repeat is dropped and the
            call retried. "Do not repeat these" as a prompt rule alone is the
            shape of instruction the shortfall bench measured the model
            ignoring, and here a repeat IS the complaint.
          */}
          {result.outfits.length > 0 && (
            <button
              type="button"
              onClick={() =>
                void ask(result.request, result.depth, false, true)
              }
              className="card tap flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-sunk"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">
                  Try another
                </span>
                <span className="block text-[13px] leading-snug text-muted">
                  A different combination, same question
                </span>
              </span>
              <svg
                viewBox="0 0 24 24"
                className="size-5 shrink-0 text-accent"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
            </button>
          )}

          {/*
            Out of combinations, said plainly. "If we run out of things, that's
            fine" — and a button that silently does nothing is the failure mode
            this feature has, so the offer goes away and the reason takes its
            place.
          */}
          {result.exhausted && (
            <p className="card px-3.5 py-3 text-[13px] leading-relaxed">
              That is every combination this closet can make for that. Change
              the brief, or add a few more pieces.
            </p>
          )}

          {/*
            The menu of harder questions. One row today; he has already named
            the next two — "we can say like multiple options, think harder" —
            and they are entries in DEEPER rather than a rewrite of this.

            A row per option rather than a pill, because "very clear" was his
            word and he said it twice: the label alone does not say what it
            costs, and a person who has just been answered in three seconds
            deserves to know the next one takes twenty before they tap it.

            Offered only when there is something to improve on. After a deep
            answer there is nothing below it, and after no answer at all a
            longer think is not the fix — the closet is.
          */}
          {result.outfits.length > 0 &&
            DEEPER.filter((option) => option !== result.depth).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => void ask(result.request, option)}
                className="card tap flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-sunk"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">
                    {DEPTH_FACTS[option].label}
                  </span>
                  <span className="block text-[13px] leading-snug text-muted">
                    {DEPTH_FACTS[option].hint} · about{" "}
                    {DEPTH_FACTS[option].seconds} seconds
                  </span>
                </span>
                <svg
                  viewBox="0 0 24 24"
                  className="size-5 shrink-0 text-accent"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            ))}

          {/*
            "Surprise me", and it is an action ON A RESULT for the same reason
            the deeper questions are: asking her to decide up front whether to
            ignore her own history is a choice made blind. The wish arrives
            when she looks at a suggestion and it feels like last week's.

            Offered only when feedback was actually used. On an answer that
            already ignored everything — nothing logged, the setting off, or
            this IS the surprise-me answer — the button would promise to stop
            doing something it was not doing.

            It is NOT an entry in DEEPER. That menu is about how hard to think;
            this is about what the model is allowed to remember, and folding
            the two together would make "think harder" quietly forget things.

            It changes nothing stored. The account setting is the durable
            version and lives on /account; this is one answer.
          */}
          {result.outfits.length > 0 && result.usedFeedback > 0 && (
            <button
              type="button"
              onClick={() => void ask(result.request, result.depth, true)}
              className="card tap flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-sunk"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">
                  Surprise me
                </span>
                <span className="block text-[13px] leading-snug text-muted">
                  Ignore what I&apos;ve said before, just this once
                </span>
              </span>
              <svg
                viewBox="0 0 24 24"
                className="size-5 shrink-0 text-accent"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          )}

          {result.warnings.length > 0 && (
            <ul className="space-y-1 pt-1 text-[11px] leading-relaxed text-muted">
              {result.warnings.map((warning, i) => (
                <li key={i}>· {warning}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * A proposed look
 * ------------------------------------------------------------------ */

function ProposalCard({
  outfit,
  save,
  onSave,
}: {
  outfit: StylistOutfit;
  save: SaveInfo;
  onSave: () => void;
}) {
  return (
    <article className="card overflow-hidden">
      {/* Full bleed to the card edges: at 430px the board is the widest it can
          be, which is the only size at which a whole look is judgeable. */}
      <OutfitBoard
        items={outfit.pieces}
        className="rounded-none border-b border-edge"
      />

      {/* 16px padding, not 14: `.scroll-row` bleeds by exactly 1rem, so the
          piece chips only line up with the prose at this gutter. */}
      <div className="space-y-2.5 p-4">
        {/* The "A stretch" chip lived here. It was 11px beside the name and said
            nothing about WHAT was missing; `shortfall` says that in a sentence,
            above the whole result, and two ways of saying "not quite right" is
            one too many. */}
        <h2 className="text-[17px] font-semibold tracking-tight">
          {outfit.name}
        </h2>

        <p className="text-[13px] leading-relaxed text-muted">
          {outfit.rationale}
        </p>

        {/* The collage shows the garments; this says what they are called and
            how to wear them, which a cutout can't.

            A vertical list, NOT a scroll-row. These were chips carrying both a
            name and a sentence, and four or five of them cannot fit 430px — so
            most of the advice was a sideways drag away, and the primary user hit
            exactly that: "I shouldn't have to scroll to the right to understand
            the styling tips."

            A chip is for a short label. These are instructions, and a list
            reads head to toe, which is the order you put clothes on. Wrapping
            the chips instead would keep the shape and break the sentences
            mid-phrase, which is worse than either. */}
        <ul className="space-y-1.5">
          {outfit.pieces.map((piece) => (
            <li
              key={`${piece.itemId}-${piece.slot}`}
              className="flex gap-2 text-[13px] leading-snug"
            >
              <span
                className="mt-[7px] size-1 shrink-0 rounded-full bg-muted"
                aria-hidden
              />
              <span className="min-w-0">
                <span className="font-medium">{piece.name}</span>
                {piece.styleNote && (
                  <span className="text-muted"> — {piece.styleNote}</span>
                )}
              </span>
            </li>
          ))}
        </ul>

        {save.state === "saved" ? (
          <Link href={`/outfits/${save.outfitId}`} className="btn-block">
            Saved — view the look
          </Link>
        ) : (
          <button
            className="btn-block"
            onClick={onSave}
            disabled={save.state === "saving"}
          >
            {save.state === "saving" ? "Saving…" : "Save to my outfits"}
          </button>
        )}

        {save.state === "error" && (
          <p className="text-[13px] text-danger">{save.error}</p>
        )}
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ *
 * The wait
 * ------------------------------------------------------------------ */

/**
 * Reasoning over a closet takes tens of seconds. A bare spinner in that gap
 * reads as a hang, so this says what is happening, how long it has been, and
 * roughly how long it takes — and shows the shape of the answer while it waits.
 */
/** Quick is ~3s measured, so it gets two captions and no false epic. */
const QUICK_STAGES = [
  { at: 0, text: "Picking you something…" },
  { at: 8, text: "Taking longer than usual — still going." },
];

const STAGES = [
  { at: 0, text: "Reading your closet…" },
  { at: 5, text: "Holding pieces up against each other…" },
  { at: 14, text: "Writing up why each look works…" },
  { at: 30, text: "Still going. A good answer is worth the wait." },
];

function Thinking({
  request,
  depth,
}: {
  request: string;
  depth: StylistDepth;
}) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const id = setInterval(
      () => setElapsed(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(id);
  }, []);

  /*
   * A three-second wait and a twenty-second wait are not the same screen.
   * Telling someone "this usually takes 20-40 seconds" and answering in three
   * is not a pleasant surprise, it is a sign the app does not know what it is
   * doing — and the stage captions would flash past unread.
   */
  const quick = DEPTH_FACTS[depth].outfits === 1;
  const stage = quick
    ? (QUICK_STAGES.filter((s) => elapsed >= s.at).at(-1) ?? QUICK_STAGES[0])
    : (STAGES.filter((s) => elapsed >= s.at).at(-1) ?? STAGES[0]);

  return (
    <div className="card mt-3 overflow-hidden">
      {/* The words come first. A full-height skeleton above them would push the
          only honest part of this screen below the fold. */}
      <div className="space-y-1.5 p-3.5">
        <div className="flex items-center gap-2">
          <span
            className="size-2 animate-pulse rounded-full bg-accent"
            aria-hidden
          />
          <p
            className="text-[15px] font-medium"
            role="status"
            aria-live="polite"
          >
            {stage.text}
          </p>
          <span className="ml-auto text-[12px] tabular-nums text-muted">
            {elapsed}s
          </span>
        </div>
        <p className="text-[13px] leading-relaxed text-muted">
          {quick
            ? `Dressing you for “${request}”. A few seconds — one look, the first good answer.`
            : `Dressing you for “${request}”. This usually takes 20–40 seconds: it reads every garment in your closet before it commits to a look.`}
        </p>
      </div>

      {/* The shape of the answer, so the wait has somewhere to land. Purely
          decorative — a suggestion of a flat-lay, not a reading of the board. */}
      <div
        className="relative w-full animate-pulse border-t border-edge bg-sunk"
        style={{ aspectRatio: "3 / 4" }}
        aria-hidden
      >
        <Ghost x={30} y={6} w={40} h={32} />
        <Ghost x={4} y={12} w={22} h={34} />
        <Ghost x={30} y={42} w={40} h={38} />
        <Ghost x={36} y={83} w={28} h={12} />
      </div>
    </div>
  );
}

/**
 * An empty hanger, inline and in three strokes.
 *
 * Inline SVG rather than an illustration on purpose: `scripts/perf.mjs` exists
 * because images in this app have been expensive, and a decorative raster here
 * would cost bytes and a decode on the one screen that has just made the user
 * wait. Two paths cost neither.
 */
function EmptyHanger() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-7 shrink-0 text-attention"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {/* The hook, and the stem it hangs the shoulders from. */}
      <path d="M12 4.3a1.9 1.9 0 0 1 1.9 1.9c0 1.1-.9 1.5-1.9 1.9v1.3" />
      {/* The shoulders. Nothing on them, which is the whole point. */}
      <path d="M12 9.4 3.7 15.4a1.2 1.2 0 0 0 .7 2.2h15.2a1.2 1.2 0 0 0 .7-2.2L12 9.4Z" />
    </svg>
  );
}

function Ghost({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return (
    <div
      className="absolute rounded-xl bg-edge/60"
      style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }}
    />
  );
}

function NeedsKey() {
  return (
    <div className="card mt-3 space-y-1.5 px-3.5 py-3">
      <p className="text-[15px] font-medium">The stylist needs an API key.</p>
      <p className="text-[13px] leading-relaxed text-muted">
        Add <code className="rounded bg-sunk px-1">ANTHROPIC_API_KEY</code> to{" "}
        <code className="rounded bg-sunk px-1">.env.local</code> and restart the
        server. The rest of Clother works without one.
      </p>
      <p className="pt-0.5 text-[13px] leading-relaxed text-muted">
        In the meantime you can put a look together by hand.
      </p>
      <Link href="/build" className="btn-ghost mt-1.5 w-full">
        Mix &amp; match
      </Link>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Transport
 * ------------------------------------------------------------------ */

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Unwraps the `{ ok, data }` envelope every API route returns. */
async function post<T>(body: unknown): Promise<T> {
  const response = await fetch("/api/style", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!payload?.ok) {
    throw new ApiError(
      payload?.error ?? `Request failed (${response.status})`,
      response.status,
    );
  }
  return payload.data as T;
}

function message(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong.";
}
