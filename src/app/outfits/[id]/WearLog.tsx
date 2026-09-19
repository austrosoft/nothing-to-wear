"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import LongText from "@/components/LongText";

export type Verdict = "up" | "down";

export interface WearRow {
  id: string;
  wornOn: string;
  note: string | null;
  verdict: Verdict | null;
}

/**
 * "I wore this" — and, if there is something to say, what she would change.
 *
 * THE QUESTION IS THE FEATURE. A box labelled "Notes" gets nothing; "What would
 * you change next time?" gets "sleeves too warm" and "boots wrong with this
 * skirt", which are instructions the stylist can act on. Dominik asked for
 * exactly that loop: "you can go back to that style and say, next time I don't
 * like this, this, and this."
 *
 * The note is typed BEFORE the button rather than after it, so one wearing is
 * one insert. Filling a note in afterwards would mean updating a wear row, and
 * nothing updates a wear row — that is the same rule `item_analyses` lives by,
 * and for the same reason: the log is evidence, and evidence you can edit is
 * evidence about nothing.
 *
 * So the common case is still one tap. Leave the field alone and the button
 * logs a plain wearing; most wearings have nothing to say and a schema that
 * insists otherwise just trains people to type "fine".
 */
export default function WearLog({
  outfitId,
  initial,
  wearNotesOn,
  suggestions,
}: {
  outfitId: string;
  initial: WearRow[];
  wearNotesOn: boolean;
  suggestions: string[];
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [editing, setEditing] = useState<WearRow | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  /*
   * THE SERVER IS THE TRUTH; the local copy exists only so the new row appears
   * on the same tap instead of a round trip later.
   *
   * `useState(initial)` would read the prop once and then never again, so the
   * list would stop agreeing with the database the moment anything else
   * changed it — another tab, a second phone, or the account screen forgetting
   * the history — and the optimistic row would sit there looking real for as
   * long as the page stayed open.
   *
   * So the optimistic list is DROPPED whenever the server sends a different
   * set of ids, adjusted during render rather than in an effect (React's own
   * "adjusting state when a prop changes"): an effect here re-renders twice
   * and eslint rejects it.
   */
  const signature = initial.map((w) => w.id).join(",");
  const [pending, setPending] = useState<WearRow[] | null>(null);
  const [seen, setSeen] = useState(signature);
  if (seen !== signature) {
    setSeen(signature);
    setPending(null);
  }
  const wears = pending ?? initial;

  async function logIt() {
    setState("saving");
    setError(null);
    const wornOn = localDay();
    const trimmed = note.trim();

    try {
      const response = await fetch(`/api/outfits/${outfitId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          worn: true,
          wearNote: trimmed || null,
          wearVerdict: verdict,
          wornOn,
        }),
      });
      const payload = await response.json();
      if (!payload.ok)
        throw new Error(
          payload.error ?? `Could not record that (${response.status})`,
        );

      setPending((current) => {
        const base = current ?? initial;
        return [
          {
            id: `pending-${wornOn}-${base.length}`,
            wornOn,
            note: trimmed || null,
            verdict,
          },
          ...base,
        ];
      });
      setNote("");
      setVerdict(null);
      setState("idle");
      // The header's "Worn 3 times · last on …" is server-rendered from the
      // counters, so it is stale until the page re-reads them.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record that.");
      setState("error");
    }
  }

  return (
    <section className="mt-5">
      {/*
        The question IS the heading. A "Wear log" label above it would be a
        second uppercase line saying what the next four things are, and the
        thing she has to read is the question — a box labelled "Notes" gets
        nothing back.

        The placeholder is ONE example prefixed with "e.g." rather than the two
        it started as. Two examples in the field's own voice, sitting directly
        above a list of real notes, read as a note already written — the first
        screenshot of this screen has the empty field looking like the newest
        entry in the log.
      */}
      <div className="space-y-2">
        {/*
          The thumb, and it is here because it is the feedback that ACTUALLY
          ARRIVES. A sentence is richer and rarer; a thumb costs one tap, so it
          gets given on the days she would write nothing, which is most days.
          "I want my future dress styles to learn from things I liked and
          didn't like before."

          Tapping one does not log — it selects, and the button below is still
          the single commit. One wearing stays one insert, which is what makes
          the log append-only; a thumb that wrote immediately would need a
          second row or an update, and nothing updates a wear row.
        */}
        <p className="label mb-0">How was it?</p>
        <div className="flex gap-2">
          {(
            [
              ["up", "It worked"],
              ["down", "It didn't"],
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              aria-pressed={verdict === value}
              onClick={() =>
                setVerdict((current) => (current === value ? null : value))
              }
              className={`tap min-h-11 flex-1 rounded-xl border text-[14px] font-medium active:opacity-70 ${
                verdict === value
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-edge bg-sunk text-muted"
              }`}
            >
              {text}
            </button>
          ))}
        </div>

        <LongText
          id="wear-note"
          label="What would you change?"
          hint="optional"
          value={note}
          placeholder="e.g. sleeves too warm"
          onChange={setNote}
        />

        {/*
          HER OWN PHRASINGS, NOT OURS. The list is computed from past notes —
          see `noteSuggestions` — because a fixed taxonomy biases what she
          reports: she picks the nearest offered reason instead of the true
          one, and the record quietly becomes our categories rather than her
          judgement. His own example is the proof: "didn't go with my
          hairstyle" is on nobody's list and is exactly the kind of note worth
          keeping.

          A SHORTCUT PAST TYPING, NEVER A REPLACEMENT FOR IT. The field above
          stays, always. The moment a chip row can satisfy the form on its own
          the unanticipated notes stop arriving, and those are the valuable
          ones — which is also why this whole row is absent until she has
          written something to derive it from.

          UNDER the field rather than over it. Above, with the verdict buttons
          directly overhead and the question's label between, they read as more
          answers to "how was it?". Directly beneath the box they fill, they
          need no heading of their own to say what they are for — and a second
          heading is exactly what this screen does not have room for.

          Wraps rather than scrolling: every option has to be on screen. A
          reason a sideways drag away is a reason she will type instead, which
          defeats the point, and this is a short bounded set.
        */}
        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {suggestions.map((text) => (
              <button
                key={text}
                type="button"
                // A stable hook for the browser tests. A wear row is also a
                // button carrying a note's text, so "the button that says X"
                // matches two different things on this screen.
                data-chip
                aria-pressed={note.trim() === text}
                onClick={() =>
                  setNote((current) => (current.trim() === text ? "" : text))
                }
                className={`tap min-h-11 rounded-full border px-3.5 text-[13px] active:opacity-70 ${
                  note.trim() === text
                    ? "border-accent bg-accent text-accent-ink"
                    : "border-edge bg-sunk text-muted"
                }`}
              >
                {text}
              </button>
            ))}
          </div>
        )}

        <button
          className="btn-block"
          onClick={logIt}
          disabled={state === "saving"}
        >
          {state === "saving"
            ? "Saving…"
            : note.trim() || verdict
              ? "Wore it — save this"
              : "Wore it today"}
        </button>
      </div>

      {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}

      {/*
        Says where the notes go, and only while there are notes to go there.
        A feedback loop you cannot see the switch for is the version of this
        that makes the stylist feel haunted — so the line names the setting and
        links to it. When it is off it says so, which is the more important
        direction: she should not be typing into something that is muted.
      */}
      {wears.some((w) => w.note || w.verdict) && (
        <p className="mt-2.5 text-[12px] leading-relaxed text-muted">
          {wearNotesOn
            ? "The stylist reads your recent feedback when it dresses you. "
            : "The stylist is not reading these right now. "}
          <a
            href="/account"
            className="text-accent underline underline-offset-2"
          >
            {wearNotesOn ? "Turn it off" : "Turn it on"}
          </a>
        </p>
      )}

      {wears.length > 0 && (
        <>
          {/*
            NOT a count. "Worn 3 times" is already in the meta row at the top
            of this screen, and a second copy is the mistake the closet's
            "Reading"/"To check" chips were: the same number in two places,
            which start disagreeing the moment anything can move one of them.
            Here they WILL disagree — `wear_count` carries history from before
            this table existed and the log deliberately starts today — so the
            heading names the list instead of counting it.
          */}
          <p className="label mt-4">Wear log</p>
          <ul className="space-y-2">
            {wears.map((wear) => (
              <li key={wear.id}>
                {/*
                  A LOGGED WEARING IS EDITABLE. "Maybe I've decided I didn't
                  like it. Change the date if I decided, oops, I put it on the
                  wrong day."

                  It was built append-only, in `item_analyses`' image, and that
                  was my mistake: that table holds what the MODEL said and its
                  value is that a human correction cannot destroy the claim
                  being corrected. A wearing has one author. It is her record
                  of her own week, and a wrong date corrected is more honest
                  than a wrong date preserved.

                  A button rather than a link: the editor is a layer, the same
                  shape `LongText` uses, so the outfit screen underneath keeps
                  its scroll position.
                */}
                <button
                  type="button"
                  data-wear={wear.id}
                  onClick={() => setEditing(wear)}
                  className="card block w-full p-3 text-left active:bg-sunk"
                >
                  <p className="text-[12px] text-muted">
                    {formatDay(wear.wornOn)}
                    {wear.verdict && (
                      <>
                        {" · "}
                        <span
                          className={
                            wear.verdict === "up" ? "text-accent" : "text-ink"
                          }
                        >
                          {wear.verdict === "up" ? "Worked" : "Didn't work"}
                        </span>
                      </>
                    )}
                  </p>
                  {/*
                  Wraps rather than truncating. A wear note is a sentence she
                  wrote to be read back; cut short it is advice you cannot
                  follow, which is the styling-tip complaint in a quieter form.

                  "Worn, nothing to change." only when there is genuinely
                  nothing — a thumb IS something, and printing that line under
                  it would contradict the word beside the date.
                */}
                  {wear.note ? (
                    <p className="mt-1 text-[13px] leading-relaxed">
                      {wear.note}
                    </p>
                  ) : (
                    !wear.verdict && (
                      <p className="mt-1 text-[13px] text-muted">
                        Worn, nothing to change.
                      </p>
                    )
                  )}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {editing && (
        <WearEditor
          wear={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            setPending(null);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

/**
 * One wearing, open for correction.
 *
 * A LAYER RATHER THAN A ROUTE, the same shape `LongText` uses and for the same
 * reason: the outfit screen underneath keeps its scroll position, and the back
 * gesture closes this rather than leaving the garment.
 *
 * Three things can be wrong and they are independent — the day, the thumb, the
 * sentence — so all three sit on one screen under one Save. Delete is apart
 * from them and last, because it is the one that cannot be undone.
 */
function WearEditor({
  wear,
  onClose,
  onDone,
}: {
  wear: WearRow;
  onClose: () => void;
  onDone: () => void;
}) {
  const [wornOn, setWornOn] = useState(wear.wornOn);
  const [note, setNote] = useState(wear.note ?? "");
  const [verdict, setVerdict] = useState<Verdict | null>(wear.verdict);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(method: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/wears/${wear.id}`, {
        method,
        headers:
          body === undefined
            ? undefined
            : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const payload = await response.json();
      if (!payload.ok)
        throw new Error(
          payload.error ?? `That did not work (${response.status})`,
        );
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
      setBusy(false);
    }
  }

  useEffect(() => {
    // The hardware and gesture back close the layer instead of leaving the
    // outfit, which is what makes this read as a screen rather than a dialog.
    window.history.pushState({ wear: wear.id }, "");
    const onPop = () => onClose();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-canvas">
      <div className="flex h-[var(--header-h)] shrink-0 items-center gap-2 border-b border-edge px-4">
        <button
          type="button"
          onClick={onClose}
          className="tap -ml-2 flex items-center gap-1 px-2 text-[15px] font-semibold text-accent"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          Back
        </button>
        <h2 className="min-w-0 flex-1 truncate text-center text-[15px] font-semibold">
          This wearing
        </h2>
        <span className="w-[68px] shrink-0" aria-hidden />
      </div>

      <div className="space-y-4 px-4 py-4">
        <div>
          <label className="label" htmlFor={`worn-${wear.id}`}>
            Day you wore it
          </label>
          {/*
            A real date input: the phone's own picker beats three selects, and
            globals.css already holds every input at 16px so iOS does not zoom.
          */}
          <input
            id={`worn-${wear.id}`}
            type="date"
            className="field w-full"
            value={wornOn}
            onChange={(e) => setWornOn(e.target.value)}
          />
        </div>

        <div>
          <p className="label mb-0">How was it?</p>
          <div className="mt-2 flex gap-2">
            {(
              [
                ["up", "It worked"],
                ["down", "It didn't"],
              ] as const
            ).map(([value, text]) => (
              <button
                key={value}
                type="button"
                aria-pressed={verdict === value}
                onClick={() =>
                  setVerdict((current) => (current === value ? null : value))
                }
                className={`tap min-h-11 flex-1 rounded-xl border text-[14px] font-medium active:opacity-70 ${
                  verdict === value
                    ? "border-accent bg-accent text-accent-ink"
                    : "border-edge bg-sunk text-muted"
                }`}
              >
                {text}
              </button>
            ))}
          </div>
        </div>

        <LongText
          id={`note-${wear.id}`}
          label="What would you change?"
          hint="optional"
          value={note}
          placeholder="e.g. sleeves too warm"
          onChange={setNote}
        />

        {error && <p className="text-[13px] text-danger">{error}</p>}

        <button
          className="btn-block"
          disabled={busy}
          onClick={() =>
            void send("PATCH", { wornOn, note: note.trim() || null, verdict })
          }
        >
          {busy ? "Saving…" : "Save"}
        </button>

        {/*
          Apart from the others and last, because it is the one that cannot be
          undone. The confirm names what goes: a wearing logged by mistake is
          the common reason to be here, and losing a note she wrote is not.
        */}
        <button
          className="btn-ghost w-full text-danger"
          disabled={busy}
          onClick={() => {
            if (
              !window.confirm(
                "Delete this wearing? The outfit stays in your closet.",
              )
            )
              return;
            void send("DELETE");
          }}
        >
          Delete this wearing
        </button>
      </div>
    </div>
  );
}

/**
 * Today, in HER timezone.
 *
 * `toISOString().slice(0, 10)` is the obvious one-liner and it is wrong every
 * evening west of UTC: 8pm in New York is already tomorrow in UTC, so the
 * outfit she is wearing right now would be filed under a day she has not
 * reached. The server cannot know her day at all, which is why the client
 * sends it.
 */
function localDay(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * "2026-09-19" → "19 Sep 2026".
 *
 * Built from the parts rather than `new Date("2026-09-19")`, which the spec
 * says is UTC midnight — and which therefore renders as the 18th for anyone
 * behind UTC, turning the date she chose into the day before.
 */
function formatDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
