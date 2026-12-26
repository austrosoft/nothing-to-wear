"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import AddToSuitcase from "@/components/outfits-beta/AddToSuitcase";
import Sheet from "@/components/Sheet";
import LookPreview from "@/components/LookPreview";
import { ShortText } from "@/components/LongText";
import Thinking, { LONG_STAGES } from "@/components/Thinking";
import WearFor, { wearSummary } from "@/components/WearFor";
import { searchItems } from "@/lib/items/search";
import { imageUrl } from "@/lib/images/url";
import { newStylistSessionId, type StylistSession } from "@/lib/stylist-events-shared";
import { OUTFIT_SLOTS, WEAR_TYPE_LABELS, slotLimit, wearGapTitle, type OutfitSlot } from "@/lib/taxonomy";
import {
  COMPLETE_REQUEST,
  keepEntry,
  levelLabel,
  NUDGE_LABELS,
  REASONS,
  REASON_LABELS,
  WEAR_CHOICE_LABELS,
  lookSignature,
  type AlphaAnswer,
  type AlphaBoot,
  type AlphaLook,
  type AlphaPiece,
  type KeptPiece,
  type MemoryEntry,
  type NudgeId,
  type ReasonId,
  type WearChoice,
} from "@/lib/ai/stylist-alpha-types";

/**
 * The alpha stylist — the sketch's screens 1–8.
 *
 *   ask → spread (three looks) → board (one look, rounds 2+; swaps in place) → saved
 *
 * Everything she says lives in `memory` and is sent with EVERY round, not just
 * the next; the server enforces the hard parts (keep, not this, no colour, no
 * category, the wear filter) in code. Nothing here is persisted except a saved
 * look: "no" lasts this session only.
 *
 * Any failed request hands control back to the host, which shows one card
 * with Try again — the alpha never draws its own error screen.
 */

type Stage = "ask" | "spread" | "board" | "saved";

const FEELINGS = ["Cute", "Sharp", "Cosy", "Interesting", "Off-duty", "Formal, not stuffy"];
const TODAY = ["Walking a lot", "Cold out", "Warm out", "Rain"];

class AlphaError extends Error {
  /** The server's own sentence, when it gave one (a spent budget, say). */
  constructor(message: string, readonly say?: string) {
    super(message);
  }
}

/**
 * A picked chip is an OUTLINE, never the action's solid fill. With both in
 * mint, "Cute" and "Show me three" read as the same kind of thing (alpha-03
 * v2). Local rather than a change to `.chip-on`, which the closet filters use.
 */
const PICKED_CHIP =
  "border-accent text-accent bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]";

/** A small action, not a caption and not THE button: FAMILIAR's soft accent,
 *  a pill 32px tall (alpha-13). The caller gives it a 44px tap. */
const TINT_CHIP =
  "inline-flex min-h-8 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-3 text-[13px] font-semibold text-accent";

/** Called from handlers only; module-level so the purity lint sees no render call. */
/**
 * Where "On you" sits on the look (preview-01). Dominik chose after "How to
 * wear it", just above Save this look — "explain it and then show it"; right
 * after the pieces ("before-why") was the other candidate, and is this one
 * line. The `as` keeps both branches type-checked.
 */
const ON_YOU_AT = "after-how-to-wear" as "before-why" | "after-how-to-wear";

const now = () => Date.now();

/** Where the thing she is waiting for, or looking at, now lives. */
const toTop = () => {
  if (typeof window !== "undefined") window.scrollTo({ top: 0 });
};

export default function AlphaStylist({
  aiConfigured,
  boot,
  onFail,
}: {
  aiConfigured: boolean;
  boot: AlphaBoot;
  /** `why` is for the log; `say`, when there is one, is for her. */
  onFail: (why: string, say?: string) => void;
}) {
  const [stage, setStage] = useState<Stage>("ask");
  const [feeling, setFeeling] = useState("");
  const [today, setToday] = useState<string[]>([]);
  const [wear, setWear] = useState<WearChoice>("any");
  /* complete-01: pieces she brought from Mix & match or a garment page open
     the session as ordinary keeps — the server's keep rule does the rest. */
  const [memory, setMemory] = useState<MemoryEntry[]>(() => (boot.keeps ?? []).map(keepEntry));
  const [busy, setBusy] = useState<"spread" | "further" | "round" | "save" | "restyle" | null>(null);
  const [spread, setSpread] = useState<AlphaLook[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [look, setLook] = useState<AlphaLook | null>(null);
  /** Pieces SHE put in on "Make it yours" — the rest of the saved look is ours. */
  const [yours, setYours] = useState<string[]>([]);
  /*
   * ONE SWAP BACK AT A TIME (alpha-09). Dominik: "just having a one by one
   * reverse is better." Keyed by the piece NOW on the board: each entry is the
   * piece it replaced and whether that one counted as hers, so an undo puts
   * back exactly what was there, bookkeeping included. Covers only the look
   * on screen — a new look, a save or a new brief clears it.
   */
  const [undo, setUndo] = useState<Record<string, { piece: AlphaPiece; wasYours: boolean }[]>>({});

  /*
   * BACK AND FORWARD THROUGH ONE BRIEF (alpha-12). Dominik: "what happens if I
   * look at it and I'm like, no, I wanted the previous thing, actually...
   * maybe just back, back, back." Browser-style: every screen a model call (or
   * Explore) lands her on is an entry holding EVERYTHING she saw — so ‹ and ›
   * restore it exactly, instantly, with no model call. Her edits on a screen
   * (a swap, a keep, a removal, the card she picked) are written into that
   * entry in place; only a new model call or Explore from a past entry drops
   * the entries ahead of it. "Forget it" and Start over clear it all; a save
   * keeps it. In-app only — the OS back gesture belongs to the layers.
   */
  type Entry = {
    stage: "spread" | "board";
    spread: AlphaLook[];
    picked: number | null;
    look: AlphaLook | null;
    memory: MemoryEntry[];
    yours: string[];
    undo: Record<string, { piece: AlphaPiece; wasYours: boolean }[]>;
    shortfall: string | null;
    wearGaps: OutfitSlot[];
    explored: boolean;
  };
  const history = useRef<(Entry | null)[]>([]);
  const [at, setAt] = useState(-1);
  const [historyLength, setHistoryLength] = useState(0);
  /** A new screen from a model call: drop what was ahead, add a slot for it. */
  function branch(fresh = false) {
    history.current = fresh ? [null] : [...history.current.slice(0, at + 1), null];
    setAt(history.current.length - 1);
    setHistoryLength(history.current.length);
  }
  function clearHistory() {
    history.current = [];
    setAt(-1);
    setHistoryLength(0);
  }
  const [round, setRound] = useState(0);
  const [shortfall, setShortfall] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"none" | "cold" | "new" | "adjust" | "which" | "addAny" | { piece: AlphaPiece } | { add: OutfitSlot }>("none");
  const [saved, setSaved] = useState<{ id: string; seconds: number } | null>(null);
  const [lastMs, setLastMs] = useState<{ spread: number; round: number }>({
    spread: boot.spreadSeconds,
    round: boot.roundSeconds,
  });
  const shown = useRef<string[]>([]);
  /* Explored from THIS spread already? Coming back to the three and exploring
     again is no model call, so it is not another round on /admin. */
  const explored = useRef(false);
  const [wearGaps, setWearGaps] = useState<OutfitSlot[]>([]);

  // Whatever is on screen IS the current entry: edits land in it in place.
  useEffect(() => {
    if (at < 0 || (stage !== "spread" && stage !== "board")) return;
    history.current[at] = { stage, spread, picked, look, memory, yours, undo, shortfall, wearGaps, explored: explored.current };
  });
  function go(to: number) {
    const entry = history.current[to];
    if (!entry || busy) return;
    setStage(entry.stage);
    setSpread(entry.spread);
    setPicked(entry.picked);
    setLook(entry.look);
    setMemory(entry.memory);
    setYours(entry.yours);
    setUndo(entry.undo);
    setShortfall(entry.shortfall);
    setWearGaps(entry.wearGaps);
    setNotice(null);
    setSheet("none");
    explored.current = entry.explored;
    setAt(to);
    toTop();
  }
  const started = useRef(0);

  /*
   * MEASUREMENT, in Builder 2's stylist_events, tagged "alpha": one session
   * per brief, from the first spread to a save or leaving. Counts and times
   * only — the same contract classic keeps.
   */
  const sessionId = useRef<string | null>(null);
  const savedOnce = useRef(false);
  const sess = (roundNo: number): StylistSession | undefined =>
    sessionId.current
      ? { id: sessionId.current, round: roundNo, ms: now() - started.current, version: "alpha" }
      : undefined;
  const roundRef = useRef(0);
  const abandon = () => {
    const current = sess(roundRef.current);
    // Always ends the session — a saved one too, or the next brief would
    // reuse its id and never be counted.
    sessionId.current = null;
    if (!current || savedOnce.current) return;
    const body = JSON.stringify({ event: "session.abandon", session: current });
    try {
      if (!navigator.sendBeacon?.("/api/style/event", body)) {
        void fetch("/api/style/event", { method: "POST", body, keepalive: true });
      }
    } catch {
      // Measurement only: never in her way.
    }
    sessionId.current = null;
  };
  const abandonRef = useRef(abandon);
  useEffect(() => {
    roundRef.current = round;
    abandonRef.current = abandon;
  });
  useEffect(() => {
    const onHide = () => abandonRef.current();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      abandonRef.current();
    };
  }, []);

  /* alpha-11: "+ Other" — her own lines about today, typed on their own
     screen, feeding the brief exactly like the chips. Each is a chip with ×
     that a tap takes back, and "+ Other" stays for the next one: tapping her
     chip used to reopen the editor, so the only way to drop one was to delete
     the text (Dominik, 30 Sep). Same shape as "Not this, because…". */
  const [todayOthers, setTodayOthers] = useState<string[]>([]);
  /* While she rewrites the brief from a result (alpha-13): where to go back to. */
  const [editing, setEditing] = useState<{
    returnTo: number;
    feeling: string;
    today: string[];
    todayOthers: string[];
    wear: WearChoice;
  } | null>(null);
  /*
   * complete-01: the pieces she brought, while each is still kept. With any
   * of them in place the words are OPTIONAL — the pieces are the brief, and an
   * empty box asks for COMPLETE_REQUEST. Not while she is rewriting a brief:
   * submitting that starts a new one, which clears every keep.
   */
  const linkKeeps: KeptPiece[] = (boot.keeps ?? []).filter((k) =>
    memory.some((m) => m.kind === "keep" && m.value === k.itemId),
  );
  const typed = [feeling.trim(), ...today, ...todayOthers].filter(Boolean).join(". ");
  // Once a session has started from the pieces it keeps that brief, even if
  // she then drops every keep from "So far": a round must always have words.
  const request =
    typed || (boot.keeps?.length && !editing && (linkKeeps.length > 0 || historyLength > 0) ? COMPLETE_REQUEST : "");
  /** The brief as the top row shows it: her words, then the filter. */
  const requestLabel = [[feeling.trim(), ...today, ...todayOthers].filter(Boolean).join(", ") || request, wearSummary(wear)]
    .filter(Boolean)
    .join(" · ");

  async function call<T>(body: Record<string, unknown>): Promise<T> {
    const response = await fetch("/api/stylist-alpha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => null);
    if (!payload?.ok) {
      // A 429 carries a sentence meant for her; anything else is our fault.
      throw new AlphaError(`status ${response.status}`, response.status === 429 && typeof payload?.error === "string" ? payload.error : undefined);
    }
    return payload.data as T;
  }

  function fail(err: unknown) {
    if (err instanceof AlphaError) onFail(err.message, err.say);
    else onFail("exception");
  }

  function remember(entries: MemoryEntry[]) {
    setMemory((current) => {
      // A later tap about the same piece replaces the earlier one: keep then
      // "not this" means not this.
      const key = (m: MemoryEntry) => `${m.kind === "keep" || m.kind === "reject" ? "piece" : m.kind}:${m.value}`;
      const incoming = new Set(entries.map(key));
      return [...current.filter((m) => !incoming.has(key(m))), ...entries];
    });
  }

  /** `fresh`: round 1 of a new session, history started over — "Forget it"
   *  (move "new") and a new brief from the request line (alpha-13) both. */
  async function askSpread(further: boolean, mem: MemoryEntry[] = memory, move?: "new", fresh = move === "new") {
    if (!request.trim() || busy) return;
    if (!started.current) started.current = now();
    if (!sessionId.current) {
      sessionId.current = newStylistSessionId();
      savedOnce.current = false;
    }
    setBusy(further ? "further" : "spread");
    setNotice(null);
    toTop();
    try {
      const answer = await call<AlphaAnswer>({
        action: "spread",
        request,
        wear,
        memory: mem,
        shown: shown.current,
        further,
        move,
        // "Forget it" and a new brief are round 1 of a fresh session (alpha-12/13).
        session: sess(fresh ? 1 : round + 1),
      });
      setWearGaps(answer.wearGaps ?? []);
      if (answer.estimates) setLastMs(answer.estimates);
      shown.current = [...shown.current, ...answer.looks.map((l) => lookSignature(l.pieces))];
      setShortfall(answer.shortfall);
      if (!answer.looks.length) {
        setNotice(
          answer.exhausted
            ? "That is every new combination for this. Change what you asked for, or take something out of “So far”."
            : "Nothing in your closet fits everything you’ve said. Take something out of “So far” and try again.",
        );
      }
      setSpread(answer.looks);
      setPicked(null);
      explored.current = false;
      setRound((r) => (fresh ? 1 : r + 1));
      setStage("spread");
      setEditing(null);
      branch(fresh);
      toTop();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function nextRound(mem: MemoryEntry[] = memory) {
    if (!look || busy) return;
    setBusy("round");
    setNotice(null);
    toTop();
    const rejected = new Set(mem.filter((m) => m.kind === "reject").map((m) => m.value));
    try {
      const answer = await call<AlphaAnswer>({
        action: "round",
        request,
        wear,
        memory: mem,
        shown: shown.current,
        base: look.pieces.map((p) => p.itemId).filter((id) => !rejected.has(id)),
        // alpha-04: the server keeps all but two of these, or asks again.
        anchor: look.pieces.map((p) => p.itemId),
        move: "adjust",
        session: sess(round + 1),
      });
      setWearGaps(answer.wearGaps ?? []);
      if (answer.estimates) setLastMs(answer.estimates);
      setShortfall(answer.shortfall);
      const next = answer.looks[0];
      if (next) {
        shown.current = [...shown.current, lookSignature(next.pieces)];
        setLook({ ...next, level: look.level });
        setUndo({});
        branch();
        setRound((r) => r + 1);
        toTop();
      } else {
        setNotice(
          answer.exhausted
            ? "That is every close variation of this look. Love this one, or try Something new."
            : "Nothing close to this look fits everything you’ve said. Take something out of “So far”, or try Something new.",
        );
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!look || busy) return;
    setBusy("save");
    const seconds = Math.round((now() - started.current) / 1000);
    try {
      const outfit = await call<{ id: string }>({
        action: "save",
        name: look.name,
        request,
        rationale: look.why,
        pieces: look.pieces.map((p) => ({ itemId: p.itemId, slot: p.slot, styleNote: p.styleNote ?? null })),
        ours: look.pieces.filter((p) => !yours.includes(p.itemId)).length,
        rounds: Math.max(1, round),
        seconds,
        session: sess(Math.max(1, round)),
      });
      savedOnce.current = true;
      setUndo({});
      setSaved({ id: outfit.id, seconds });
      setStage("saved");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  /*
   * THE REQUEST IS THE WAY BACK TO THE START (alpha-13). Dominik, after Start
   * over went: there has to be a way to "erase this all completely", but
   * opt-in, and it should blend in. So the request line at the top of every
   * result is a field, like a search query: tapping it (or ‹ from the first
   * screen) opens the ask screen filled in. Submitting is a brand-new brief —
   * a new session, history and "So far" cleared. Leaving without submitting
   * puts back exactly what was there, including what she typed meanwhile.
   */
  // `editing` is declared up with the request, which reads it (complete-01).
  function editRequest() {
    if (busy || at < 0) return;
    setEditing({ returnTo: at, feeling, today, todayOthers, wear });
    setSheet("none");
    setStage("ask");
    toTop();
  }
  function backToLooks() {
    if (!editing) return;
    setFeeling(editing.feeling);
    setToday(editing.today);
    setTodayOthers(editing.todayOthers);
    setWear(editing.wear);
    const to = editing.returnTo;
    setEditing(null);
    go(to);
  }
  function submitAsk() {
    if (busy || !request.trim()) return;
    if (!editing && historyLength === 0) {
      void askSpread(false);
      return;
    }
    // A new brief: everything from the old one goes, and it is measured as
    // a new session (the old one abandoned unless it was saved).
    startOver();
    void askSpread(false, [], undefined, true);
  }

  function startOver() {
    abandon();
    setEditing(null);
    setWearGaps([]);
    setStage("ask");
    setMemory([]);
    setSpread([]);
    setLook(null);
    setYours([]);
    setUndo({});
    clearHistory();
    setRound(0);
    setShortfall(null);
    setNotice(null);
    setSaved(null);
    shown.current = [];
    started.current = 0;
  }

  // AlphaHost shows the setup note; this is only a guard.
  if (!aiConfigured) return null;

  /*
   * THE WAIT REPLACES WHAT IT IS ABOUT TO REPLACE, at the top (alpha-03).
   *
   * Dominik: "You click and then nothing happens... Why are there two
   * buttons?" A "Picking three…" button with a static card under it, near the
   * bottom of a form that stayed up, read as a tap that missed. Now the form
   * (or the looks, or the board) goes, and the one thing on screen is the
   * wait: her request, a live seconds counter and captions that advance —
   * the same component classic uses, so the two stylists feel the same.
   */
  const waiting =
    busy === "spread" || busy === "further" || busy === "round" ? (
      <Thinking
        stages={LONG_STAGES}
        blurb={
          busy === "spread"
            ? `Three looks, from safe to a real risk. Usually about ${lastMs.spread} seconds.`
            : busy === "further"
              ? `Three new looks, further from the last ones. Usually about ${lastMs.spread} seconds.`
              : `Changing what you asked and keeping the rest. Usually about ${lastMs.round} seconds.`
        }
      />
    ) : null;

  /* ---------------------------- 1 · the feeling ---------------------------- */
  if (stage === "ask" && waiting) {
    return (
      <div data-testid="alpha-waiting">
        <p className="label mb-0">Dressing you for</p>
        <p className="mt-1 text-[17px] font-semibold leading-snug">{request}</p>
        {waiting}
      </div>
    );
  }
  if (stage === "ask") {
    return (
      <form
        // alpha-11: "the spacing is a tiny bit too cramped" — 24px between
        // sections, 10px from a section's field to its chips.
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          submitAsk();
        }}
      >
        {editing && (
          <TopRow
            onBack={null}
            onForward={backToLooks}
            forwardLabel="Back to your looks"
            title={<p className="min-w-0 flex-1 truncate text-[14px] font-medium text-muted">New request</p>}
          />
        )}
        {!editing && linkKeeps.length > 0 && (
          <BuildingAround
            pieces={linkKeeps}
            disabled={Boolean(busy)}
            onDrop={(id) => setMemory(memory.filter((m) => !(m.kind === "keep" && m.value === id)))}
          />
        )}
        <div>
          <div className="flex items-center justify-between">
            <label className="label mb-0" htmlFor="alpha-feeling">
              How do you want to feel?
              {!editing && linkKeeps.length > 0 && (
                <span className="ml-1.5 font-normal normal-case tracking-normal">· optional</span>
              )}
            </label>
            {typed && (
              <button
                type="button"
                data-testid="alpha-clear"
                onClick={() => {
                  setFeeling("");
                  setToday([]);
                  setTodayOthers([]);
                }}
                className="tap -mr-1 px-1 text-[13px] font-medium text-accent active:opacity-70"
              >
                Clear
              </button>
            )}
          </div>
          <textarea
            id="alpha-feeling"
            rows={2}
            className="field resize-none text-[16px] leading-snug"
            placeholder={!editing && linkKeeps.length > 0 ? "e.g. dinner out, a bit sharper" : "cute but not trying too hard"}
            value={feeling}
            enterKeyHint="go"
            onChange={(e) => setFeeling(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submitAsk();
              }
            }}
            disabled={Boolean(busy)}
          />
          <div className="mt-2.5 flex flex-wrap gap-2">
            {FEELINGS.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={feeling === f}
                className={`chip active:opacity-70 ${feeling === f ? PICKED_CHIP : ""}`}
                onClick={() => setFeeling(feeling === f ? "" : f)}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="label">Today</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {TODAY.map((t) => {
              const on = today.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  className={`chip active:opacity-70 ${on ? PICKED_CHIP : ""}`}
                  onClick={() => setToday(on ? today.filter((x) => x !== t) : [...today, t])}
                >
                  {t}
                </button>
              );
            })}
            {todayOthers.map((o, i) => (
              <button
                key={`${o}-${i}`}
                type="button"
                data-testid="alpha-today-mine"
                aria-pressed
                aria-label={`Take back: ${o}`}
                onClick={() => setTodayOthers(todayOthers.filter((_, j) => j !== i))}
                className={`chip max-w-full active:opacity-70 ${PICKED_CHIP}`}
              >
                <span className="truncate">{o}</span>
                <span aria-hidden className="ml-1.5 opacity-70">×</span>
              </button>
            ))}
            <ShortText
              id="alpha-today-other"
              label="Anything else about today?"
              value=""
              placeholder="e.g. dinner on a terrace"
              onChange={(v) => {
                const said = v.trim().slice(0, 120);
                if (said && !todayOthers.includes(said)) setTodayOthers([...todayOthers, said]);
              }}
              trigger={(open) => (
                <button type="button" data-testid="alpha-today-other" onClick={open} className="chip active:opacity-70">
                  + Other
                </button>
              )}
            />
          </div>
        </div>

        {/*
          The hard filter (stylist-05's rule, imported), and the same control as
          classic (wear-02/03): always shown, an option greyed until she has
          tagged something for it. It is CONFIGURATION, so it sits with the
          other choices above the divider, never beside the action.
        */}
        <WearFor value={wear} onChange={setWear} counts={boot.wearCounts} />

        {/*
          THE ACTION, divided off from the choices (alpha-03 v2). Dominik: "it
          just looks like another selector. There should be a clear dividing
          line... a call to action." A 24px gap and a hairline, full width,
          52px, 17px semibold — and the only solid accent on the screen, since
          a picked chip is an outline now.

          Not sticky: the whole ask fits above the tab bar at 430x932, so a
          sticky bar would only detach the button from what it acts on.
        */}
        <div className="border-t border-edge pt-6">
          <button
            className="btn-block min-h-[52px] text-[17px] font-semibold"
            type="submit"
            data-testid="alpha-show-three"
            disabled={Boolean(busy) || !request.trim()}
          >
            Show me three
            <span className="text-[13px] font-normal opacity-70">· ~{lastMs.spread}s</span>
          </button>
        </div>
      </form>
    );
  }

  const top = (
    <TopRow
      // ‹ from the first screen is the ask screen, filled in (alpha-13).
      onBack={busy ? null : at > 0 ? () => go(at - 1) : editRequest}
      onForward={at >= 0 && at < historyLength - 1 && !busy ? () => go(at + 1) : null}
      title={
        <button
          type="button"
          data-testid="alpha-request"
          disabled={Boolean(busy)}
          onClick={editRequest}
          aria-label={`Change what you asked for: ${requestLabel}`}
          className="flex min-h-11 min-w-0 flex-1 items-center active:opacity-70"
        >
          <span className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-full border border-edge bg-surface pl-3.5 pr-3">
            <span className="min-w-0 flex-1 truncate text-left text-[14px] font-semibold">{requestLabel}</span>
            <span aria-hidden className="shrink-0 text-[14px] text-muted">✎</span>
          </span>
        </button>
      }
    />
  );
  const memoryRow = (
    <MemoryRow
      wear={wear}
      memory={memory}
      onForget={(m) => setMemory(memory.filter((x) => x !== m))}
    />
  );

  /* ---------------------------- 2 · the spread ---------------------------- */
  if (stage === "spread") {
    return (
      <div className="space-y-2.5">
        {top}
        {waiting ? <div data-testid="alpha-waiting">{waiting}</div> : (
          <>
        {memoryRow}
        {shortfall && <Shortfall text={shortfall} />}
        {notice && <Notice text={notice} />}
        {wear !== "any" && wearGaps.length > 0 && <WearGaps wear={wear} gaps={wearGaps} />}
        {spread.length > 0 && (
          <p className="text-[14px] font-medium" data-testid="alpha-spread-hint">
            Tap the one closest to what you want.
          </p>
        )}
        {/*
          THE ACTION SITS UNDER WHAT SHE PICKED (alpha-08). Dominik: "See how I
          pick and then the options are at the bottom? Options should appear
          below what you select." "Explore this outfit" lives inside the
          selected card and moves with the selection; it is still HIDDEN until
          a look is picked, never shown greyed. "None of these" is about all
          three, so it stays after them, alone.
        */}
        {spread.map((l, i) => (
          <div
            key={lookSignature(l.pieces)}
            data-testid="alpha-spread-look"
            data-selected={picked === i}
            className={`card overflow-hidden ${picked === i ? "border-accent ring-1 ring-accent" : ""}`}
          >
            <button
              type="button"
              aria-pressed={picked === i}
              onClick={() => setPicked(i)}
              className="block w-full space-y-1.5 p-2 text-left active:opacity-80"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {l.level && <LevelTag look={l} />}
                {l.newPairing && <NewPairing />}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {l.pieces.slice(0, 4).map((p) => (
                  <Tile key={p.itemId} piece={p} />
                ))}
              </div>
              <p className="text-[14px] font-semibold leading-tight">{l.name}</p>
              {/* The vision sells the choice; the why is for the explored look (alpha-13). */}
              <p className="font-serif text-[14px] italic leading-snug" data-testid="alpha-spread-vision">
                {l.vision}
              </p>
            </button>
            {/*
              Mounted in every card and opened with a grid-rows transition, so
              moving the pick is one smooth change — the old button closing as
              the new one opens — never a jump. At this page's height there is
              no scroll to give back when the card above shrinks, so the tapped
              card glides up by one button's height rather than snapping.
            */}
            <div
              className={`grid transition-[grid-template-rows] duration-150 ease-out motion-reduce:transition-none ${
                picked === i ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
              }`}
              aria-hidden={picked !== i}
              inert={picked !== i}
            >
              <div className="min-h-0 overflow-hidden">
                <div className="px-2 pb-2">
                <button
                  type="button"
                  className="btn-primary w-full"
                  data-testid={picked === i ? "alpha-go" : undefined}
                  onClick={() => {
                    setLook(l);
                    setUndo({});
                    // The three remember they were explored, so coming back
                    // and exploring again is not counted as another round.
                    const here = history.current[at];
                    if (here) history.current[at] = { ...here, explored: true };
                    branch();
                    if (!explored.current) setRound((r) => r + 1);
                    explored.current = true;
                    setStage("board");
                    toTop();
                  }}
                >
                  Explore this outfit
                </button>
                </div>
              </div>
            </div>
          </div>
        ))}
        <button type="button" className="btn-ghost w-full" data-testid="alpha-none" onClick={() => setSheet("cold")}>
          None of these, try again
        </button>
          </>
        )}
        <ColdSheet
          open={sheet === "cold"}
          onClose={() => setSheet("none")}
          onGo={(entries) => {
            setSheet("none");
            const mem = [...memory, ...entries];
            remember(entries);
            void askSpread(true, mem);
          }}
        />
      </div>
    );
  }

  /* ------------------------- 4–6 · the board, rounds 2+ ------------------------- */
  if (stage === "board" && look) {
    const rejected = new Set(memory.filter((m) => m.kind === "reject").map((m) => m.value));
    const kept = new Set(memory.filter((m) => m.kind === "keep").map((m) => m.value));
    const swappedIn = look.pieces.some((p) => yours.includes(p.itemId));
    /* layer-01: after she ADDED a piece the stylist rewrote the words for this
       exact set, so they describe what is on screen and stay. */
    const showWords = !swappedIn || look.styledSig === lookSignature(look.pieces);
    /* "ON YOU" (preview-01): clothes first, then the area to see them on her,
       the same width. A tinted action, never the solid fill, which is Save
       this look's. Keyed by the set: a swap is a different look, with its own
       (or no) kept picture. Where it sits is ON_YOU_AT. */
    const onYou = (
      <div className="pt-1">
        <LookPreview
          key={lookSignature(look.pieces)}
          itemIds={look.pieces.map((p) => p.itemId)}
          lookName={look.name}
          disabled={Boolean(busy)}
        />
      </div>
    );
    /* Slots she took out (alpha-07), from the one place that says so — the
       no_category entries in memory. Forget the "No bags" chip and the empty
       tile goes with it; there is no second copy to fall out of step. */
    const removed = [...slotsRemoved(memory)].filter((slot) => !look.pieces.some((p) => p.slot === slot));
    /** One step back — or, with `toStylist`, all the way to the stylist's pick. */
    const undoSwap = (current: AlphaPiece, toStylist = false) => {
      const stack = undo[current.itemId];
      const last = toStylist ? stack?.[0] : stack?.at(-1);
      if (!last) return;
      setLook({ ...look, pieces: look.pieces.map((p) => (p.itemId === current.itemId ? last.piece : p)) });
      // The piece going back is hers only if it was hers before the swap.
      setYours([...yours.filter((id) => id !== current.itemId), ...(last.wasYours ? [last.piece.itemId] : [])]);
      setUndo((u) => {
        const rest = without(u, current.itemId);
        return !toStylist && stack.length > 1 ? { ...rest, [last.piece.itemId]: stack.slice(0, -1) } : rest;
      });
      setSheet("none");
    };
    /*
     * ADD ANY PIECE (layer-01). Dominik: "we need a way to add something else,
     * even if you don't agree with it… and then you need to figure out how to
     * style it." Her piece goes in as she picked it: tops LAYER up to
     * `slotLimit`; any other full slot has its piece REPLACED (the sheet says
     * so before the tap). It becomes a keep, so More like this builds around
     * it too. Then one quick call rewrites the words for this exact set — her
     * pieces are never changed by it. A failure keeps her look and says so.
     */
    const addPiece = (piece: AlphaPiece, liftNo?: boolean) => {
      const inSlot = look.pieces.filter((p) => p.slot === piece.slot);
      const replaced = inSlot.length >= slotLimit(piece.slot) ? inSlot[inSlot.length - 1] : null;
      const pieces = replaced
        ? look.pieces.map((p) => (p.itemId === replaced.itemId ? piece : p))
        : [...look.pieces, piece];
      const mem = memory.filter(
        (m) =>
          !(m.kind === "no_category" && m.value === piece.slot) &&
          !(liftNo && m.kind === "reject" && m.value === piece.itemId) &&
          !(replaced && m.kind === "keep" && m.value === replaced.itemId),
      );
      const keep = keepEntry(piece);
      setMemory([...mem.filter((m) => !(m.kind === "keep" && m.value === piece.itemId)), keep]);
      const added = { ...look, pieces };
      setLook(added);
      setYours([...yours.filter((id) => id !== replaced?.itemId), piece.itemId]);
      if (replaced) setUndo((u) => without(u, replaced.itemId));
      setSheet("none");
      setNotice(null);
      setBusy("restyle");
      call<Pick<AlphaLook, "name" | "vision" | "why" | "pieces">>({
        action: "restyle",
        request,
        pieces: pieces.map((p) => ({ itemId: p.itemId, slot: p.slot })),
        session: sess(round),
      })
        .then((styled) => {
          // Her pieces stand; only the words and each piece's note change.
          const notes = new Map(styled.pieces.map((p) => [p.itemId, p.styleNote]));
          setLook({
            ...added,
            name: styled.name || added.name,
            vision: styled.vision,
            why: styled.why,
            pieces: pieces.map((p) => ({ ...p, styleNote: notes.get(p.itemId) ?? null })),
            styledSig: lookSignature(pieces),
          });
        })
        .catch(() => setNotice("Added. The stylist couldn't write it up just now, but the look is yours as it is."))
        .finally(() => setBusy(null));
    };
    const removePiece = (piece: AlphaPiece) => {
      if (look.pieces.length <= 1) return; // never an empty look
      // Taking the cardigan off is about the cardigan. "No tops" would strip the
      // tee under it from every later look (layer-02).
      const onlyThis = piece.layer || look.pieces.some((p) => p.slot === piece.slot && p.itemId !== piece.itemId);
      const entry: MemoryEntry = onlyThis
        ? { kind: "reject", value: piece.itemId, label: `Not: ${piece.name.length > 28 ? (piece.subcategory || piece.category).toLowerCase() : piece.name}` }
        : { kind: "no_category", value: piece.slot, label: `No ${plural(piece.slot)}` };
      setMemory([
        ...memory.filter(
          (m) => !((m.kind === "keep" || m.kind === "reject") && m.value === piece.itemId) && !(m.kind === "no_category" && m.value === piece.slot),
        ),
        entry,
      ]);
      setLook({ ...look, pieces: look.pieces.filter((p) => p.itemId !== piece.itemId) });
      setYours(yours.filter((id) => id !== piece.itemId));
      setUndo((u) => without(u, piece.itemId));
      setSheet("none");
      void call({ action: "remove", slot: piece.slot, session: sess(round) }).catch(() => {});
    };
    if (waiting) {
      return (
        <div className="space-y-2.5" data-testid="alpha-waiting">
          {top}
          {waiting}
        </div>
      );
    }
    return (
      <div className="space-y-2.5">
        {top}
        {/*
          WHERE YOU ARE AND WHERE YOU CAME FROM (alpha-04). Dominik: "It
          should always be clear where you're going and where you're coming
          from." The header carries the brief; this line names the look being
          explored, and the way back returns to the same three with the pick
          kept — no model call, nothing lost.
        */}
        <div className="space-y-0.5" data-testid="alpha-exploring">
          <p className="text-[15px] font-semibold leading-snug">
            <span className="font-normal text-muted">Exploring: </span>
            {look.name}
          </p>
          {spread.length > 0 && (
            <button
              type="button"
              data-testid="alpha-back-to-three"
              disabled={Boolean(busy)}
              onClick={() => {
                // The same move as ‹ when the three are one step back; from a
                // later round it finds the three this look came from.
                let to = at - 1;
                while (to >= 0 && history.current[to]?.stage !== "spread") to--;
                if (to >= 0) go(to);
                else {
                  setSheet("none");
                  setStage("spread");
                  toTop();
                }
              }}
              // alpha-13: a chip, not accent text that reads like a caption.
              className="flex min-h-11 items-center active:opacity-70"
            >
              <span className={TINT_CHIP}>
                <span aria-hidden>←</span> Back to the three
              </span>
            </button>
          )}
        </div>
        {/*
          THE VISION (alpha-13): the picture of wearing it, no label, under the
          name and above the board — so it reads as the look's caption, and
          "Why it works" below stays the practical half. Hidden after a swap
          of hers for the same reason `why` is: it would describe a look that
          is no longer on screen.
        */}
        {showWords && busy !== "restyle" && look.vision && (
          <p className="font-serif text-[16px] italic leading-snug" data-testid="alpha-vision">
            {look.vision}
          </p>
        )}
        {memoryRow}
        {shortfall && <Shortfall text={shortfall} />}
        {notice && <Notice text={notice} />}
        {wear !== "any" && wearGaps.length > 0 && <WearGaps wear={wear} gaps={wearGaps} />}
        <div className="flex flex-wrap items-center gap-1.5">
          {look.level && <LevelTag look={look} />}
          {look.newPairing && <NewPairing />}
        </div>
        {/* Two across is big enough to judge; past four pieces that pushes Love it
            off the screen, so three across. */}
        <div
          className={`grid gap-2 ${look.pieces.length + removed.length + 1 > 4 ? "grid-cols-3" : "grid-cols-2"}`}
        >
          {look.pieces.map((p) => (
            <div key={p.itemId}>
              <button
                type="button"
                data-testid="alpha-piece"
                disabled={Boolean(busy)}
                onClick={() => setSheet({ piece: p })}
                className="block w-full text-left active:opacity-70"
              >
                <Tile
                  piece={p}
                  big
                  kept={kept.has(p.itemId)}
                  dropped={rejected.has(p.itemId)}
                  mine={yours.includes(p.itemId)}
                  swap
                />
              </button>
              {undo[p.itemId]?.length ? <UndoChip stack={undo[p.itemId]} disabled={Boolean(busy)} onUndo={() => undoSwap(p)} /> : null}
            </div>
          ))}
          {removed.map((slot) => (
            <button
              key={`empty-${slot}`}
              type="button"
              data-testid="alpha-empty-slot"
              disabled={Boolean(busy)}
              onClick={() => setSheet({ add: slot })}
              className="grid aspect-square place-items-center rounded-xl border-2 border-dashed border-edge text-center active:opacity-70"
            >
              <span>
                <span className="block text-[14px] font-semibold text-muted">No {slot}</span>
                <span className="block text-[12px] text-accent">+ Add one</span>
              </span>
            </button>
          ))}
          {/* layer-01: any garment of hers, in any slot, even one already
              filled — "even if it's nonsensical, we should allow it". */}
          {look.pieces.length < 12 && (
            <button
              type="button"
              data-testid="alpha-add-any"
              disabled={Boolean(busy)}
              onClick={() => setSheet("addAny")}
              className="grid aspect-square place-items-center rounded-xl border-2 border-dashed border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[color-mix(in_srgb,var(--accent)_6%,transparent)] text-center active:opacity-70"
            >
              <span>
                <span className="block text-[22px] leading-none text-accent" aria-hidden>
                  +
                </span>
                <span className="mt-1 block text-[14px] font-semibold text-accent">Add a piece</span>
                <span className="block px-2 text-[11px] text-muted">Anything of yours</span>
              </span>
            </button>
          )}
        </div>
        {ON_YOU_AT === "before-why" && onYou}
        {/*
          SELLING THE IDEA (alpha-10). Dominik: "a little bit of that 'selling
          the idea', how to wear it, why this works, could also give
          inspiration." Both were already in the answer — `why` was an
          unlabelled grey line nobody read as a reason, and every piece's
          styleNote was never drawn. Between the board and Save, with room.
        */}
        <div className="space-y-4 pt-1">
          {/* After a swap of hers the sentence describes a look that is no
              longer on screen — dropped rather than left stale (alpha-06). */}
          {busy === "restyle" && <Restyling />}
          {showWords && busy !== "restyle" && (
            <div data-testid="alpha-why-block">
              <p className="label">Why it works</p>
              <p className="text-[15px] leading-snug" data-testid="alpha-why">
                {look.why}
              </p>
            </div>
          )}
          {look.gaveWay && (
            <p className="rounded-lg bg-[color-mix(in_srgb,var(--attention)_22%,transparent)] px-2.5 py-1.5 text-[12px] leading-snug">
              {look.gaveWay}
            </p>
          )}
          {busy !== "restyle" && <HowToWear pieces={look.pieces} />}
          <p className="text-[12px] text-muted" data-testid="alpha-board-hint">
            Tap any piece to swap it for something of yours.
          </p>
        </div>
        {ON_YOU_AT === "after-how-to-wear" && onYou}
        {/*
          THREE INTENTS ON A LOOK (alpha-06). Dominik: "one is keep it, one is I
          want to do something with it, and one is I want something new. And
          when I'm going to do something with it, either I'm going to swap
          something out myself or you're going to find me something." Saving is
          direct — the separate "Make it yours" screen is gone; the board is
          where a look becomes hers. Two layouts were compared and he chose B:
          all four intents on screen, "something new" as a quiet link.
        */}
        <div className="space-y-2 pt-1" data-testid="alpha-board">
          <button
            type="button"
            className="btn-primary w-full"
            data-testid="alpha-save"
            disabled={Boolean(busy)}
            onClick={() => void save()}
          >
            {busy === "save" ? "Saving…" : "Save this look"}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <div className="text-center">
              <button
                type="button"
                className="btn-ghost w-full"
                data-testid="alpha-swap-mode"
                disabled={Boolean(busy)}
                onClick={() => setSheet("which")}
              >
                Swap a piece
              </button>
              <p className="mt-0.5 text-[11px] text-muted">From your closet, no waiting</p>
            </div>
            <div className="text-center">
              <button
                type="button"
                className="btn-ghost w-full"
                data-testid="alpha-adjust"
                disabled={Boolean(busy)}
                onClick={() => setSheet("adjust")}
              >
                More like this · ~{lastMs.round}s
              </button>
              <p className="mt-0.5 text-[11px] text-muted">A piece or two changed</p>
            </div>
          </div>
          <button
            type="button"
            className="tap w-full text-center text-[13px] font-medium text-accent active:opacity-70"
            data-testid="alpha-new"
            disabled={Boolean(busy)}
            onClick={() => setSheet("new")}
          >
            Forget it, show me three different new looks · ~{lastMs.spread}s
          </button>
        </div>
        <WhichPieceSheet
          open={sheet === "which"}
          pieces={look.pieces}
          onClose={() => setSheet("none")}
          onPick={(p) => setSheet({ piece: p })}
          onRemove={look.pieces.length > 1 ? removePiece : null}
        />
        {typeof sheet === "object" && "add" in sheet && (
          <AddSheet
            slot={sheet.add}
            wear={wear}
            // Her no for this slot is what she is undoing: without dropping it
            // here, the list would be empty by construction.
            memory={memory.filter((m) => !(m.kind === "no_category" && m.value === sheet.add))}
            look={look}
            onClose={() => setSheet("none")}
            // Putting one back LIFTS the constraint, and the stylist writes
            // the look up around it (layer-01) — the same path as Add a piece.
            onPick={(piece, liftNo) => addPiece(piece, liftNo)}
            onFail={fail}
          />
        )}
        {sheet === "addAny" && (
          <AddAnySheet
            wear={wear}
            memory={memory}
            look={look}
            onClose={() => setSheet("none")}
            onPick={addPiece}
            onFail={fail}
          />
        )}
        <AdjustSheet
          open={sheet === "adjust"}
          nudges={look.nudges}
          onClose={() => setSheet("none")}
          onGo={(entries) => {
            setSheet("none");
            // A nudge replaces the same nudge from earlier; a note adds.
            const nudged = new Set(entries.filter((e) => e.kind === "nudge").map((e) => e.value));
            const mem = [...memory.filter((m) => !(m.kind === "nudge" && nudged.has(m.value))), ...entries];
            setMemory(mem);
            void nextRound(mem);
          }}
        />
        <ColdSheet
          open={sheet === "new"}
          onClose={() => setSheet("none")}
          onGo={(entries) => {
            setSheet("none");
            // The look missed as a SET — its pieces stay available in other
            // combinations. That is the difference from "Not this" on a piece.
            /*
             * "FORGET IT" MEANS FORGET IT (alpha-07). Every keep, "not this",
             * colour, reason, nudge, note, removal and earlier miss is dropped:
             * three new looks start from the brief alone. What stays is what is
             * not advice — the brief, the For filter, and the `shown`
             * signatures, which is what guarantees no combination repeats
             * (`miss` only steered AWAY from similar looks; exact repeats never
             * depended on it). The one exception is what she answers in THIS
             * sheet: it asks "what was off?", and ignoring the answer to the
             * question on screen would make the sheet a lie.
             */
            const mem = entries;
            setMemory(mem);
            // A full restart: the old session ends here and a new one starts.
            abandon();
            started.current = now();
            void askSpread(true, mem, "new");
          }}
        />
        {typeof sheet === "object" && "piece" in sheet && (
          <PieceSheet
            piece={sheet.piece}
            wear={wear}
            memory={memory}
            look={look}
            kept={kept.has(sheet.piece.itemId)}
            onClose={() => setSheet("none")}
            onRemember={(entries) => {
              remember(entries);
              setSheet("none");
            }}
            onUnkeep={() => {
              setMemory(memory.filter((m) => !(m.kind === "keep" && m.value === sheet.piece.itemId)));
              setSheet("none");
            }}
            onSwap={(next, liftNo) => {
              // In place, no model call. Hers from now on: counted on save as
              // not ours, and the why line gives way.
              const from = sheet.piece;
              // Picking a piece she said "Not this" to is her changing her mind.
              if (liftNo) setMemory((mem) => mem.filter((m) => !(m.kind === "reject" && m.value === next.itemId)));
              setLook({ ...look, pieces: look.pieces.map((p) => (p.itemId === from.itemId ? next : p)) });
              setYours([...yours.filter((id) => id !== from.itemId), next.itemId]);
              setUndo((u) => ({
                ...without(u, from.itemId),
                [next.itemId]: [...(u[from.itemId] ?? []), { piece: from, wasYours: yours.includes(from.itemId) }],
              }));
              setSheet("none");
              void call({ action: "swap", session: sess(round) }).catch(() => {});
            }}
            onRemove={look.pieces.length > 1 ? () => removePiece(sheet.piece) : null}
            putBack={undo[sheet.piece.itemId]?.at(-1)?.piece ?? null}
            onPutBack={() => undoSwap(sheet.piece)}
            stylistPick={stylistPickFor(undo[sheet.piece.itemId], sheet.piece)}
            onBackToPick={() => undoSwap(sheet.piece, true)}
            onFail={fail}
          />
        )}
      </div>
    );
  }

  /* ---------------------------- 8 · saved ---------------------------- */
  if (stage === "saved" && look && saved) {
    return (
      <Saved
        look={look}
        saved={saved}
        onDone={startOver}
        onBack={at >= 0 ? () => go(at) : null}
      />
    );
  }

  return null;
}

/* ------------------------------------------------------------------ *
 * Pieces of screen
 * ------------------------------------------------------------------ */

/*
 * BACK AND FORWARD, TOP LEFT, LIKE A BROWSER (alpha-13). Dominik: "those back
 * and forward buttons aren't very clear... the start over is very heavy...
 * I'd rather just have them go back, back, back... at the top left corner...
 * like browsers do." Two 44px buttons; then (alpha-13 d) "not dark or
 * heavy": light chevrons, no circle, ACCENT when there is somewhere to go and
 * grey when there is not (never hidden) — colour is what says it is tappable. Start over is gone: ‹ from the first screen is the ask screen, and
 * the request itself is the way to a new brief. No round dots (alpha-11) —
 * rounds are counted in stylist_events and /admin, not drawn.
 */
function TopRow({
  title,
  onBack,
  onForward,
  forwardLabel = "Forward",
}: {
  title: React.ReactNode;
  /** Null = nothing that way: the arrow stays, greyed (never hidden). */
  onBack: (() => void) | null;
  onForward: (() => void) | null;
  forwardLabel?: string;
}) {
  const arrow =
    "grid size-11 shrink-0 place-items-center text-accent active:opacity-60 disabled:text-muted disabled:opacity-40";
  return (
    <div className="-ml-1 flex min-h-11 items-center gap-1" data-testid="alpha-top-row">
      <button type="button" aria-label="Back" data-testid="alpha-history-back" disabled={!onBack} onClick={onBack ?? undefined} className={arrow}>
        <Chevron dir="back" />
      </button>
      <button type="button" aria-label={forwardLabel} data-testid="alpha-history-forward" disabled={!onForward} onClick={onForward ?? undefined} className={arrow}>
        <Chevron dir="forward" />
      </button>
      <div className="ml-1 flex min-w-0 flex-1">{title}</div>
    </div>
  );
}

function Chevron({ dir }: { dir: "back" | "forward" }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d={dir === "back" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

/*
 * AN ACTION LOOKS LIKE AN ACTION (alpha-13). Dominik, of the grey "↶ Undo"
 * under a swapped tile: "I actually didn't realize it was there... I thought
 * it was a title... it should be clear, like, oh, that's what the AI
 * recommended, and I can go back." A tinted pill (FAMILIAR's soft accent) that
 * says what one tap brings back: the stylist's own pick (✦, the Stylist tab's
 * mark) when that is what is underneath, otherwise the piece before. 32px of
 * pill in a 44px tap, hung straight off the tile it belongs to.
 */
function UndoChip({
  stack,
  disabled,
  onUndo,
}: {
  stack: { piece: AlphaPiece; wasYours: boolean }[];
  disabled: boolean;
  onUndo: () => void;
}) {
  const back = stack.at(-1)!;
  const toStylist = stack.length === 1 && !back.wasYours;
  return (
    <button
      type="button"
      data-testid="alpha-undo"
      disabled={disabled}
      onClick={onUndo}
      aria-label={toStylist ? `Back to the stylist's pick: ${back.piece.name}` : `Put back ${back.piece.name}`}
      className="flex min-h-11 w-full items-start justify-center pt-1 active:opacity-70"
    >
      <span className={`${TINT_CHIP} max-w-full`}>
        {toStylist ? (
          <>
            <Sparkle />
            <span className="truncate">Stylist&apos;s pick</span>
          </>
        ) : (
          <>
            <span aria-hidden>↶</span>
            <span className="truncate">Put back {back.piece.name}</span>
          </>
        )}
      </span>
    </button>
  );
}

/** The Stylist tab's mark, small — "this is what the AI recommended". */
function Sparkle() {
  return (
    // Nav.tsx's SparkIcon paths, filled at chip size.
    <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0" fill="currentColor" stroke="currentColor" strokeWidth={1} strokeLinejoin="round">
      <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9z" />
      <path d="M18.6 16.6 19 18l1.4.4-1.4.4-.4 1.4-.4-1.4-1.4-.4 1.4-.4z" />
    </svg>
  );
}

/** Everything she said, on screen, first chip the filter. Tap one to take it back. */
function MemoryRow({
  wear,
  memory,
  onForget,
}: {
  wear: WearChoice;
  memory: MemoryEntry[];
  onForget: (m: MemoryEntry) => void;
}) {
  if (wear === "any" && !memory.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-sunk px-2 py-1.5" data-testid="alpha-memory">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">So far</span>
      {wear !== "any" && <span className="rounded-full bg-ink px-2.5 py-1 text-[12px] font-medium text-canvas">{WEAR_CHOICE_LABELS[wear]}</span>}
      {memory.map((m, i) => (
        <button
          key={`${m.kind}-${m.value}-${i}`}
          type="button"
          onClick={() => onForget(m)}
          aria-label={`Forget: ${m.label}`}
          className={`min-h-8 rounded-full px-2.5 text-[12px] font-medium active:opacity-70 ${
            // Keeps are accent; every "no" is neutral. Red read as an error
            // (alpha-07 review): saying "no shoes" is a choice, not a fault.
            m.kind === "keep"
              ? "bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-accent"
              : "border border-edge bg-surface text-ink"
          }`}
        >
          {m.label} <span aria-hidden className="text-muted">×</span>
        </button>
      ))}
    </div>
  );
}

/**
 * complete-01: the pieces she brought, above the request — "Building around".
 * Each is a picked chip (outline, never the action's fill) with its photo at
 * the chip rendition and an × that drops it from the brief. Dropping the last
 * one makes the words required again; nothing else changes.
 */
function BuildingAround({
  pieces,
  disabled,
  onDrop,
}: {
  pieces: KeptPiece[];
  disabled: boolean;
  onDrop: (itemId: string) => void;
}) {
  return (
    <div data-testid="alpha-building-around">
      <p className="label">Building around</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {pieces.map((p) => (
          <button
            key={p.itemId}
            type="button"
            data-testid="alpha-kept-piece"
            data-item={p.itemId}
            disabled={disabled}
            onClick={() => onDrop(p.itemId)}
            aria-label={`Drop ${p.name} from this look`}
            className={`chip max-w-full gap-2 pl-1 pr-3 text-ink active:opacity-70 ${PICKED_CHIP}`}
          >
            <span className="size-9 shrink-0 overflow-hidden rounded-full bg-sunk">
              {p.imageId && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl(p.imageId, "chip")} alt="" className="size-full object-contain" />
              )}
            </span>
            <span className="min-w-0 truncate text-ink">{p.name}</span>
            <span aria-hidden className="text-muted">×</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-[13px] text-muted">Every look will include {pieces.length === 1 ? "it" : "these"}.</p>
    </div>
  );
}

/** "Familiar" only when a saved outfit proves it; otherwise the same look is
 *  "Safe" (alpha-05, levelLabel). */
function LevelTag({ look }: { look: AlphaLook }) {
  const level = look.level!;
  const tone =
    level === "familiar"
      ? "text-accent bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]"
      : level === "stretch"
        ? // Ink-mixed so it flips with the theme: --attention-ink is near-black in both, and vanished on dark.
          "text-[color-mix(in_srgb,var(--attention)_45%,var(--ink))] bg-[color-mix(in_srgb,var(--attention)_30%,transparent)]"
        : // Ink-tinted with an edge: bg-sunk alone vanished on a dark card.
          "text-ink bg-[color-mix(in_srgb,var(--ink)_16%,transparent)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--ink)_30%,transparent)]";
  return (
    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${tone}`}>
      {levelLabel(look)}
    </span>
  );
}

function NewPairing() {
  return (
    <span className="rounded-md bg-attention px-1.5 py-0.5 text-[11px] font-bold text-attention-ink" data-testid="alpha-new-pairing">
      New pairing
    </span>
  );
}

function Tile({
  piece,
  big = false,
  kept = false,
  dropped = false,
  mine = false,
  swap,
}: {
  piece: AlphaPiece;
  big?: boolean;
  kept?: boolean;
  dropped?: boolean;
  mine?: boolean;
  /** On the board: show the ⇄ badge — a tap swaps. */
  swap?: boolean;
}) {
  return (
    // The badge sits on this outer box, NOT inside the clipped one: its halo
    // was being cut off at the rounded corner (alpha-06 review).
    <div className="relative">
      <div
        className={`relative aspect-square overflow-hidden rounded-xl bg-sunk ${
          kept ? "ring-2 ring-accent" : ""
        } ${dropped ? "opacity-35" : ""}`}
      >
        {piece.imageId && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(piece.imageId, "card")}
            alt={piece.name}
            loading="lazy"
            decoding="async"
            className="size-full object-contain p-1"
          />
        )}
        {kept && (
          <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-accent text-[11px] font-bold text-accent-ink">
            ✓
          </span>
        )}
        {mine && (
          <span className="absolute left-1.5 top-1.5 rounded bg-ink px-1 text-[11px] font-bold text-canvas">yours</span>
        )}
        {big && (
          <span className="absolute inset-x-1.5 bottom-1 truncate text-center text-[11px] text-muted">{piece.name}</span>
        )}
      </div>
      {swap && !kept && (
        <span
          aria-hidden
          data-testid="alpha-swap-badge"
          className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full border border-edge bg-surface text-[13px] text-ink shadow-sm"
        >
          ⇄
        </span>
      )}
    </div>
  );
}

function Shortfall({ text }: { text: string }) {
  return (
    <div className="card border-l-4 border-l-attention px-3 py-2">
      <p className="text-[13px] font-semibold">Nothing quite right for that</p>
      <p className="mt-0.5 text-[12px] leading-snug">{text}</p>
    </div>
  );
}

/**
 * THE FILTER LEFT A SLOT EMPTY — said, and linked to the fix (the closet's
 * Select mode), rather than letting the model invent around it. Same wording
 * and link as classic's card.
 */
function WearGaps({ wear, gaps }: { wear: WearChoice; gaps: OutfitSlot[] }) {
  const list = gaps.length === 1 ? gaps[0] : `${gaps.slice(0, -1).join(", ")} or ${gaps.at(-1)}`;
  return (
    <div className="card border-l-4 border-l-attention px-3 py-2.5" data-testid="alpha-wear-gaps">
      <p className="text-[13px] font-semibold leading-snug">
        {wear === "any" ? null : wearGapTitle(wear, list)}
      </p>
      <p className="mt-0.5 text-[12px] leading-snug text-muted">
        {wear === "any" ? null : `Looks for ${WEAR_CHOICE_LABELS[wear].toLowerCase()} use only pieces marked ${WEAR_TYPE_LABELS[wear]} or Anytime.`}
      </p>
      <Link
        href={`/closet?select=1${gaps.length === 1 ? `&category=${gaps[0]}` : ""}`}
        className="tap inline-flex items-center text-[13px] font-medium text-accent"
      >
        Tag some in the closet
      </Link>
    </div>
  );
}

function Notice({ text }: { text: string }) {
  return <p className="card px-3 py-2.5 text-[13px] leading-relaxed">{text}</p>;
}


/* --------------------------- 6 · add a piece to an empty slot --------------------------- */

function AddSheet({
  slot,
  wear,
  memory,
  look,
  onClose,
  onPick,
  onFail,
}: {
  slot: OutfitSlot;
  wear: WearChoice;
  memory: MemoryEntry[];
  look: AlphaLook;
  onClose: () => void;
  onPick: (piece: AlphaPiece, liftNo?: boolean) => void;
  onFail: (err: unknown) => void;
}) {
  const options = useSwaps(slot, wear, memory, look, 9, onFail);
  const title = `Add ${withArticle(slot)}`;
  return (
    <Sheet open label={title} onClose={onClose} head={<p className="text-[17px] font-semibold">{title}</p>}>
      <div data-testid="alpha-add-sheet">
        {options === null ? (
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="aspect-square animate-pulse rounded-xl bg-sunk" />
            ))}
          </div>
        ) : options.length ? (
          <div className="grid grid-cols-3 gap-2">
            {options.map((o) => (
              <button key={o.itemId} type="button" className="text-left active:opacity-70" onClick={() => onPick(o)}>
                <Tile piece={o} big />
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[13px] text-muted">Nothing of yours goes here under what you&apos;ve said so far.</p>
        )}
        <SeeAll target={slot} wear={wear} memory={memory} look={look} onPick={onPick} onFail={onFail} />
      </div>
    </Sheet>
  );
}

/* --------------------------- 5c · add any piece (layer-01) --------------------------- */

const SLOT_WORD: Record<OutfitSlot, string> = {
  top: "Top",
  bottom: "Bottom",
  dress: "Dress",
  outerwear: "Outerwear",
  shoes: "Shoes",
  bag: "Bag",
  accessory: "Accessory",
  jewelry: "Jewellery",
};

/**
 * "+ Add a piece": pick a kind (a closed set, so it WRAPS), then any garment
 * of that kind. Every garment the For filter admits is listed — pieces she
 * said "Not this" to included, flagged — because this is her overruling the
 * stylist, which is the point. The line under the kinds says what the tap
 * will do BEFORE she taps: layer, add, or replace.
 */
function AddAnySheet({
  wear,
  memory,
  look,
  onClose,
  onPick,
  onFail,
}: {
  wear: WearChoice;
  memory: MemoryEntry[];
  look: AlphaLook;
  onClose: () => void;
  onPick: (piece: AlphaPiece, liftNo?: boolean) => void;
  onFail: (err: unknown) => void;
}) {
  const [slot, setSlot] = useState<OutfitSlot>("top");
  const [data, setData] = useState<Partial<Record<OutfitSlot, { pieces: ClosetPiece[]; hiddenByWear: number }>>>({});
  const failRef = useRef(onFail);
  const lookIds = look.pieces.map((p) => p.itemId);
  const bodyRef = useRef({ wear, memory, look: lookIds });
  useEffect(() => {
    if (data[slot]) return;
    let live = true;
    fetch("/api/stylist-alpha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "closet", slot, ...bodyRef.current }),
    })
      .then(async (r) => {
        const payload = await r.json().catch(() => null);
        if (!payload?.ok) throw new AlphaError(`status ${r.status}`);
        if (live) setData((d) => ({ ...d, [slot]: payload.data }));
      })
      .catch((err) => {
        if (live) failRef.current(err);
      });
    return () => {
      live = false;
    };
  }, [slot, data]);

  const inSlot = look.pieces.filter((p) => p.slot === slot);
  const full = inSlot.length >= slotLimit(slot);
  const effect = !inSlot.length
    ? null
    : full
      ? `Replaces your ${inSlot[inSlot.length - 1].name}.`
      : `Layered with your ${inSlot.map((p) => p.name).join(" and ")}.`;
  const current = data[slot];
  return (
    <Sheet
      open
      label="Add a piece"
      onClose={onClose}
      head={
        <div>
          <p className="text-[17px] font-semibold">Add a piece</p>
          <p className="text-[13px] text-muted">Anything of yours. The stylist will work it in.</p>
        </div>
      }
    >
      <div data-testid="alpha-add-any-sheet" className="space-y-3">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind of piece">
          {OUTFIT_SLOTS.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={s === slot}
              data-testid="alpha-add-any-slot"
              onClick={() => setSlot(s)}
              className={`min-h-9 rounded-full border px-3 text-[13px] font-medium active:opacity-70 ${
                s === slot ? PICKED_CHIP : "border-edge text-ink"
              }`}
            >
              {SLOT_WORD[s]}
            </button>
          ))}
        </div>
        {effect && (
          <p className="text-[12px] text-muted" data-testid="alpha-add-any-effect">
            {effect}
          </p>
        )}
        {!current ? (
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="aspect-square animate-pulse rounded-xl bg-sunk motion-reduce:animate-none" />
            ))}
          </div>
        ) : current.pieces.length ? (
          <div className="grid grid-cols-3 gap-2">
            {current.pieces.map((p) => (
              <button
                key={p.itemId}
                type="button"
                data-testid="alpha-add-any-piece"
                disabled={p.inLook}
                onClick={() => onPick(p, p.notThis)}
                className="text-left active:opacity-70 disabled:active:opacity-100"
              >
                <Tile piece={p} big dropped={p.inLook} />
                {p.inLook ? (
                  <span className="mt-0.5 block text-[11px] font-medium text-muted">In this look</span>
                ) : p.notThis ? (
                  <span className="mt-0.5 block text-[11px] font-medium text-muted">You said not this</span>
                ) : null}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[13px] text-muted">No {SLOT_WORD[slot].toLowerCase()} in your closet yet.</p>
        )}
        {current && current.hiddenByWear > 0 && (
          <p className="text-[12px] text-muted">
            {current.hiddenByWear} hidden by the For: {WEAR_CHOICE_LABELS[wear]} filter
          </p>
        )}
      </div>
    </Sheet>
  );
}

/** The words being rewritten around her piece: replaces them in place, animated. */
function Restyling() {
  return (
    <div className="space-y-2" data-testid="alpha-restyling" aria-live="polite">
      <p className="label">
        <span className="mr-1.5 inline-block size-2 animate-ping rounded-full bg-accent motion-reduce:animate-none" aria-hidden />
        Styling it in
      </p>
      {[92, 78, 60].map((w) => (
        <div
          key={w}
          className="h-3.5 animate-pulse rounded bg-sunk motion-reduce:animate-none"
          style={{ width: `${w}%` }}
        />
      ))}
    </div>
  );
}

/* --------------------------- 6 · which piece? --------------------------- */

/**
 * B's "Swap a piece": name the piece first, then its swaps (alpha-06 review).
 * A pulsing "mode" asked her to find the badge; a list asks one question.
 */
function WhichPieceSheet({
  open,
  pieces,
  onClose,
  onPick,
  onRemove,
}: {
  open: boolean;
  pieces: AlphaPiece[];
  onClose: () => void;
  onPick: (piece: AlphaPiece) => void;
  /** Null when only one piece is left — a look cannot be emptied. */
  onRemove: ((piece: AlphaPiece) => void) | null;
}) {
  return (
    <Sheet open={open} label="Which piece?" onClose={onClose} head={<p className="text-[17px] font-semibold">Which piece?</p>}>
      <div className="space-y-2" data-testid="alpha-which-sheet">
        {pieces.map((p) => (
          <div key={p.itemId} className="card flex items-center gap-1 pr-1">
            <button
              type="button"
              data-testid="alpha-which-piece"
              onClick={() => onPick(p)}
              className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-2 py-2 text-left active:opacity-70"
            >
              <span className="w-12 shrink-0">
                <Tile piece={p} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium">{p.name}</span>
                <span className="block text-[12px] capitalize text-muted">{p.slot} · swap</span>
              </span>
            </button>
            {onRemove && (
              <button
                type="button"
                data-testid="alpha-which-remove"
                aria-label={`Remove ${p.name} from the look`}
                onClick={() => onRemove(p)}
                className="tap grid min-w-11 place-items-center rounded-lg px-2 text-[13px] font-medium text-muted active:opacity-70"
              >
                × Remove
              </button>
            )}
          </div>
        ))}
      </div>
    </Sheet>
  );
}

/* --------------------------- 6 · adjust this one --------------------------- */

function AdjustSheet({
  open,
  nudges,
  onClose,
  onGo,
}: {
  open: boolean;
  nudges: NudgeId[];
  onClose: () => void;
  onGo: (entries: MemoryEntry[]) => void;
}) {
  const [picked, setPicked] = useState<NudgeId[]>([]);
  const [note, setNote] = useState("");
  const entries = (): MemoryEntry[] => [
    ...picked.map((n): MemoryEntry => ({ kind: "nudge", value: n, label: NUDGE_LABELS[n] })),
    ...(note.trim() ? [{ kind: "note" as const, value: note.trim().slice(0, 200), label: note.trim().slice(0, 40) }] : []),
  ];
  return (
    <Sheet
      open={open}
      label="More like this"
      onClose={onClose}
      head={
        <div>
          <p className="text-[17px] font-semibold">More like this</p>
          <p className="text-[13px] text-muted">We&apos;ll keep most of it and change a piece or two.</p>
        </div>
      }
    >
      <div className="space-y-3" data-testid="alpha-adjust-sheet">
        {nudges.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {nudges.map((n) => {
              const on = picked.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={on}
                  className={`chip active:opacity-70 ${on ? PICKED_CHIP : ""}`}
                  onClick={() => setPicked(on ? picked.filter((x) => x !== n) : [...picked, n])}
                >
                  {NUDGE_LABELS[n]}
                </button>
              );
            })}
          </div>
        )}
        <ShortText id="alpha-adjust-note" label="Or say it" value={note} placeholder="e.g. a lighter top" onChange={setNote} />
        <button type="button" className="btn-block" data-testid="alpha-adjust-go" onClick={() => onGo(entries())}>
          Show me the adjusted look
        </button>
      </div>
    </Sheet>
  );
}

/* --------------------------- 3 · none of these --------------------------- */

function ColdSheet({
  open,
  onClose,
  onGo,
}: {
  open: boolean;
  onClose: () => void;
  onGo: (entries: MemoryEntry[]) => void;
}) {
  const [reasons, setReasons] = useState<ReasonId[]>([]);
  const [note, setNote] = useState("");
  const entries = (): MemoryEntry[] => [
    ...reasons.map((r): MemoryEntry => ({ kind: "reason", value: r, label: REASON_LABELS[r] })),
    ...(note.trim() ? [{ kind: "note" as const, value: note.trim().slice(0, 200), label: note.trim().slice(0, 40) }] : []),
  ];
  return (
    <Sheet
      open={open}
      label="What was off? We'll try three new ones"
      onClose={onClose}
      head={
        <div>
          <p className="text-[17px] font-semibold">What was off?</p>
          <p className="text-[13px] text-muted">We&apos;ll try three new ones.</p>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {REASONS.map((r) => {
            const on = reasons.includes(r);
            return (
              <button
                key={r}
                type="button"
                aria-pressed={on}
                className={`chip active:opacity-70 ${on ? PICKED_CHIP : ""}`}
                onClick={() => setReasons(on ? reasons.filter((x) => x !== r) : [...reasons, r])}
              >
                {REASON_LABELS[r]}
              </button>
            );
          })}
        </div>
        <ShortText id="alpha-cold-note" label="Or say it" value={note} placeholder="e.g. no jeans today" onChange={setNote} />
        <button type="button" className="btn-block" onClick={() => onGo(entries())}>
          Show three new ones
        </button>
        <button type="button" className="tap w-full text-center text-[13px] text-muted" onClick={() => onGo([])}>
          Skip, just show three new ones
        </button>
      </div>
    </Sheet>
  );
}

/* --------------------------- 5 · tap a piece --------------------------- */

/** A copy of `record` without `key`. */
function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const copy = { ...record };
  delete copy[key];
  return copy;
}

/** The slots she removed: the no_category entries whose value is a slot. */
function slotsRemoved(memory: MemoryEntry[]): Set<OutfitSlot> {
  return new Set(
    memory
      .filter((m) => m.kind === "no_category" && (OUTFIT_SLOTS as readonly string[]).includes(m.value))
      .map((m) => m.value as OutfitSlot),
  );
}

/** "a bag", "an accessory", "shoes", "outerwear" — an empty slot's sheet
 *  title read "Add a shoes" before this. */
function withArticle(slot: OutfitSlot): string {
  if (slot === "shoes" || slot === "outerwear") return slot;
  if (slot === "jewelry") return "jewellery";
  return `${/^[aeiou]/.test(slot) ? "an" : "a"} ${slot}`;
}

const PLURAL: Record<string, string> = { dress: "dresses", jewelry: "jewellery", other: "others" };
const plural = (noun: string) => PLURAL[noun] ?? (noun.endsWith("s") ? noun : `${noun}s`);

/** The stylist's pick for this slot, once she is 2+ swaps from it — and never
 *  when she has swapped her way back to it: "Back to the stylist's pick
 *  (Green satchel)" on the Green satchel's own sheet offers nothing. */
function stylistPickFor(stack: { piece: AlphaPiece }[] | undefined, current: AlphaPiece): AlphaPiece | null {
  if (!stack || stack.length < 2) return null;
  const pick = stack[0].piece;
  return pick.itemId === current.itemId ? null : pick;
}

function PieceSheet({
  piece,
  wear,
  memory,
  look,
  kept,
  onClose,
  onRemember,
  onUnkeep,
  onSwap,
  onRemove,
  putBack,
  onPutBack,
  stylistPick,
  onBackToPick,
  onFail,
}: {
  piece: AlphaPiece;
  wear: WearChoice;
  memory: MemoryEntry[];
  look: AlphaLook;
  kept: boolean;
  onClose: () => void;
  onRemember: (entries: MemoryEntry[]) => void;
  onUnkeep: () => void;
  /** `liftNo`: she picked a piece she had said "Not this" to — lift that no. */
  onSwap: (next: AlphaPiece, liftNo?: boolean) => void;
  /** Null when this is the last piece: a look cannot be emptied. */
  onRemove: (() => void) | null;
  /** alpha-09: the piece this one replaced, if she swapped it in. */
  putBack: AlphaPiece | null;
  onPutBack: () => void;
  /** The piece the stylist put in this slot, once she is 2+ swaps from it. */
  stylistPick: AlphaPiece | null;
  onBackToPick: () => void;
  onFail: (err: unknown) => void;
}) {
  const swaps = useSwaps(piece, wear, memory, look, 6, onFail);
  const noun = (piece.subcategory || piece.category).toLowerCase();
  const short = piece.name.length > 28 ? noun : piece.name;
  const reject: MemoryEntry = { kind: "reject", value: piece.itemId, label: `Not: ${short}` };
  const [others, setOthers] = useState<string[]>([]);
  const otherEntries: MemoryEntry[] = others.map((o) => ({ kind: "note", value: `About the ${short}: ${o}`, label: o.slice(0, 40) }));
  const because: { label: string; entries: MemoryEntry[] }[] = [
    { label: `${noun.endsWith("s") && noun !== "dress" ? "These" : "This"} ${noun}`, entries: [reject] },
    ...(piece.colour
      ? [{ label: `No ${piece.colour} today`, entries: [reject, { kind: "no_colour" as const, value: piece.colour, label: `No ${piece.colour}` }] }]
      : []),
    /* "No <category> today" used to live here. It is "Remove from look" now
       (alpha-07): out of this look AND out of every later round — one control
       with one meaning, not two that sound the same and differ. */
    piece.formality >= 3
      ? { label: "Too formal", entries: [reject, { kind: "reason" as const, value: "too_formal" as const, label: "Too formal" }] }
      : { label: "Too casual", entries: [reject, { kind: "reason" as const, value: "too_casual" as const, label: "Too casual" }] },
    ...(piece.warmth >= 4
      ? [{ label: "Too warm", entries: [reject, { kind: "reason" as const, value: "too_warm" as const, label: "Too warm" }] }]
      : []),
  ];

  return (
    <Sheet open label={piece.name} onClose={onClose} head={<p className="truncate text-[17px] font-semibold">{piece.name}</p>}>
      <div className="space-y-3">
        {putBack && (
          <button
            type="button"
            data-testid="alpha-put-back"
            onClick={onPutBack}
            className="tap flex w-full items-center gap-2 rounded-xl border border-edge px-3 text-left active:opacity-70"
          >
            <span className="text-[14px] font-semibold">↶ Put back {putBack.name}</span>
          </button>
        )}
        {stylistPick && (
          <button
            type="button"
            data-testid="alpha-back-to-pick"
            onClick={onBackToPick}
            className="tap flex w-full items-center gap-2 rounded-xl border border-edge px-3 text-left active:opacity-70"
          >
            <span className="text-[14px] font-semibold">↶ Back to the stylist&apos;s pick ({stylistPick.name})</span>
          </button>
        )}
        <div data-testid="alpha-swap-for">
          <p className="label">Swap for one of yours</p>
          {swaps === null ? (
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="aspect-square animate-pulse rounded-xl bg-sunk" />
              ))}
            </div>
          ) : swaps.length ? (
            <div className="grid grid-cols-3 gap-2">
              {swaps.map((s) => (
                <button key={s.itemId} type="button" data-testid="alpha-swap-option" className="text-left active:opacity-70" onClick={() => onSwap(s)}>
                  <Tile piece={s} big />
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-muted">Nothing else in your closet goes in this slot.</p>
          )}
          <SeeAll target={piece} wear={wear} memory={memory} look={look} onPick={onSwap} onFail={onFail} />
        </div>

        {/* Take it out, and keep it out (alpha-07): "you generated a purse, but
            I don't want a purse". Words with the ×, never an icon alone. */}
        {onRemove ? (
          <button
            type="button"
            data-testid="alpha-remove"
            className="tap flex w-full items-center justify-between gap-2 rounded-xl border border-edge px-3 text-left active:opacity-70"
            onClick={onRemove}
          >
            <span className="text-[14px] font-semibold">× Remove from look</span>
            <span className="text-[12px] text-muted">also skipped in More like this</span>
          </button>
        ) : (
          <p className="text-[12px] text-muted">This is the last piece — swap it, or change what you asked for.</p>
        )}

        <button
          type="button"
          className="tap flex w-full items-center justify-between gap-2 rounded-xl border border-accent px-3 text-left text-accent active:opacity-70"
          onClick={() =>
            kept ? onUnkeep() : onRemember([{ kind: "keep", value: piece.itemId, label: `Keep: ${short}` }])
          }
        >
          <span className="text-[14px] font-semibold">{kept ? "Kept" : "Keep this"}</span>
          <span className="text-[12px] text-muted">every round builds around it</span>
        </button>

        {/*
          HER OWN REASONS (alpha-13 e). Dominik: an always-there "+ Other",
          typed on its own screen, as many as she likes, each its own chip
          she can take back. A suggested chip is still one tap and done; the
          typed ones wait on the sheet until she commits — with a chip, or
          with the button that appears once there is one — and ride along
          either way. Each reaches the model under "In their words", named
          for the piece, and rejects the piece like every chip here does.
        */}
        <div data-testid="alpha-because">
          <p className="label">Not this, because…</p>
          <div className="flex flex-wrap gap-2">
            {because.map((b) => (
              <button key={b.label} type="button" className="chip active:opacity-70" onClick={() => onRemember([...b.entries, ...otherEntries])}>
                {b.label}
              </button>
            ))}
            {others.map((o, i) => (
              <button
                key={`${o}-${i}`}
                type="button"
                data-testid="alpha-because-other"
                aria-label={`Take back: ${o}`}
                onClick={() => setOthers(others.filter((_, j) => j !== i))}
                className={`chip max-w-full active:opacity-70 ${PICKED_CHIP}`}
              >
                <span className="truncate">{o}</span>
                <span aria-hidden className="ml-1.5 opacity-70">×</span>
              </button>
            ))}
            <ShortText
              id="alpha-because-other"
              label={`What's wrong with the ${noun}?`}
              value=""
              placeholder="e.g. too shiny for daytime"
              onChange={(v) => {
                const said = v.trim().slice(0, 80);
                if (said && !others.includes(said)) setOthers([...others, said]);
              }}
              trigger={(open) => (
                <button type="button" data-testid="alpha-because-add" onClick={open} className="chip active:opacity-70">
                  + Other
                </button>
              )}
            />
          </div>
          {others.length > 0 && (
            <button
              type="button"
              data-testid="alpha-because-go"
              onClick={() => onRemember([reject, ...otherEntries])}
              className="btn-primary mt-3 w-full"
            >
              Not this {noun} — {others.length === 1 ? "for that reason" : `for those ${others.length} reasons`}
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/* --------------------------- 4b · how to wear it --------------------------- */

/** Head to toe, the order a person dresses in and reads a look. */
const HEAD_TO_TOE: OutfitSlot[] = ["outerwear", "top", "dress", "bottom", "shoes", "bag", "accessory", "jewelry"];

/**
 * The stylist's per-piece note, as a LIST — "Content never scrolls sideways"
 * was the primary user's complaint about tips in chips on classic. A piece with no
 * note has no row (a piece she swapped in never has one); no notes, no
 * section.
 */
function HowToWear({ pieces }: { pieces: AlphaPiece[] }) {
  const rows = pieces
    .filter((p) => p.styleNote?.trim())
    .sort((a, b) => HEAD_TO_TOE.indexOf(a.slot) - HEAD_TO_TOE.indexOf(b.slot));
  if (!rows.length) return null;
  return (
    <div data-testid="alpha-how-to-wear">
      <p className="label">How to wear it</p>
      <ul className="space-y-1.5">
        {rows.map((p) => (
          <li key={p.itemId} className="text-[13px] leading-snug" data-testid="alpha-tip">
            <span className="font-medium">{p.name}</span>
            <span className="text-muted"> — {p.styleNote}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* --------------------------- 5b · see all your <slot> --------------------------- */

type ClosetPiece = AlphaPiece & { notThis: boolean; inLook: boolean };

/**
 * "You only show 6. But what if I want to look through my entire closet"
 * (alpha-09). A quiet row after the six, and behind it a full-screen layer of
 * every garment for the slot. A layer, not a route — like LongText — so the
 * back gesture closes it and nothing else on the board is lost.
 */
function SeeAll({
  target,
  wear,
  memory,
  look,
  onPick,
  onFail,
}: {
  target: AlphaPiece | OutfitSlot;
  wear: WearChoice;
  memory: MemoryEntry[];
  look: AlphaLook;
  onPick: (piece: AlphaPiece, liftNo?: boolean) => void;
  onFail: (err: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ pieces: ClosetPiece[]; hiddenByWear: number } | null>(null);
  const body = useRef({
    action: "closet",
    wear,
    memory,
    ...(typeof target === "string" ? { slot: target } : { itemId: target.itemId }),
    look: look.pieces.map((p) => p.itemId),
  });
  const failRef = useRef(onFail);
  useEffect(() => {
    let live = true;
    fetch("/api/stylist-alpha", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body.current) })
      .then(async (r) => {
        const payload = await r.json().catch(() => null);
        if (!payload?.ok) throw new AlphaError(`status ${r.status}`);
        if (live) setData(payload.data);
      })
      .catch((err) => {
        if (live) failRef.current(err);
      });
    return () => {
      live = false;
    };
  }, []);
  const slot = typeof target === "string" ? target : target.slot;
  const noun = slot === "jewelry" ? "jewellery" : plural(slot);
  if (!data || !data.pieces.length) return null;
  return (
    <>
      <button
        type="button"
        data-testid="alpha-see-all"
        onClick={() => setOpen(true)}
        className="tap mt-2 flex w-full items-center justify-between rounded-xl px-1 text-left text-[13px] font-medium text-accent active:opacity-70"
      >
        <span>
          See all your {noun} ({data.pieces.length})
        </span>
        <span aria-hidden>›</span>
      </button>
      {open && (
        <SeeAllLayer
          noun={noun}
          wear={wear}
          data={data}
          onClose={() => setOpen(false)}
          onPick={(p) => onPick(p, p.notThis)}
        />
      )}
    </>
  );
}

function SeeAllLayer({
  noun,
  wear,
  data,
  onClose,
  onPick,
}: {
  noun: string;
  wear: WearChoice;
  data: { pieces: ClosetPiece[]; hiddenByWear: number };
  onClose: () => void;
  onPick: (piece: ClosetPiece) => void;
}) {
  const [q, setQ] = useState("");
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    // Back — gesture or chevron — closes the layer, not the look.
    window.history.pushState({ seeAll: true }, "");
    const onPop = () => closeRef.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // The closet's own search, so a typo or a plural behaves the same here.
  const searchable = useMemo(
    () => data.pieces.map((p) => ({ name: p.name, subcategory: p.subcategory, colors: p.colour ? [{ name: p.colour }] : [], piece: p })),
    [data.pieces],
  );
  const shown = searchItems(searchable, q).items.map((s) => s.piece);
  const title = `Your ${noun}`;
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-canvas" role="dialog" aria-label={title} data-testid="alpha-see-all-layer">
      <div className="flex h-[52px] shrink-0 items-center gap-1 border-b border-edge px-2">
        <button
          type="button"
          aria-label="Back"
          data-testid="alpha-see-all-back"
          onClick={() => window.history.back()}
          className="tap grid min-w-11 place-items-center text-[22px] text-accent active:opacity-70"
        >
          ‹
        </button>
        <p className="text-[17px] font-semibold">{title}</p>
      </div>
      <div className="shrink-0 px-4 py-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={`Search your ${noun}`}
          data-testid="alpha-see-all-search"
          className="w-full rounded-xl border border-edge bg-surface px-3 py-2.5"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4" style={{ paddingBottom: "calc(max(env(safe-area-inset-bottom), 1.25rem) + 1.25rem)" }}>
        {shown.length ? (
          <div className="grid grid-cols-2 gap-3">
            {shown.map((p) => (
              <button
                key={p.itemId}
                type="button"
                data-testid="alpha-see-all-piece"
                disabled={p.inLook}
                onClick={() => {
                  onPick(p);
                  window.history.back();
                }}
                className="text-left active:opacity-70 disabled:active:opacity-100"
              >
                <Tile piece={p} big dropped={p.notThis || p.inLook} />
                {p.inLook ? (
                  <span className="mt-0.5 block text-[11px] font-medium text-muted">In this look</span>
                ) : p.notThis ? (
                  <span className="mt-0.5 block text-[11px] font-medium text-muted">You said not this</span>
                ) : null}
              </button>
            ))}
          </div>
        ) : (
          <p className="py-6 text-center text-[13px] text-muted">Nothing called that in your {noun}.</p>
        )}
        {data.hiddenByWear > 0 && (
          <p className="pt-4 text-center text-[12px] text-muted" data-testid="alpha-see-all-hidden">
            {data.hiddenByWear} hidden by the For: {WEAR_CHOICE_LABELS[wear]} filter
          </p>
        )}
      </div>
    </div>
  );
}

function useSwaps(
  /** The piece to swap, or (alpha-07) the empty slot to fill. */
  target: AlphaPiece | OutfitSlot,
  wear: WearChoice,
  memory: MemoryEntry[],
  look: AlphaLook,
  limit: number,
  onFail: (err: unknown) => void,
) {
  const [swaps, setSwaps] = useState<AlphaPiece[] | null>(null);
  // Read once, when the sheet opens for this piece: later memory changes
  // close the sheet anyway.
  const body = useRef({
    action: "swaps",
    wear,
    memory,
    ...(typeof target === "string" ? { slot: target } : { itemId: target.itemId }),
    look: look.pieces.map((p) => p.itemId),
    limit,
  });
  const failRef = useRef(onFail);
  useEffect(() => {
    let live = true;
    fetch("/api/stylist-alpha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body.current),
    })
      .then(async (r) => {
        const payload = await r.json().catch(() => null);
        if (!payload?.ok) throw new AlphaError(`status ${r.status}`);
        if (live) setSwaps(payload.data as AlphaPiece[]);
      })
      .catch((err) => {
        if (live) failRef.current(err);
      });
    return () => {
      live = false;
    };
  }, []);
  return swaps;
}

/* --------------------------- 8 · saved --------------------------- */

function Saved({
  look,
  saved,
  onDone,
  onBack,
}: {
  look: AlphaLook;
  saved: { id: string; seconds: number };
  onDone: () => void;
  /** Saving keeps the history (alpha-12): she may save, then go back to look. */
  onBack: (() => void) | null;
}) {
  const [what, setWhat] = useState<string | null>(null);
  const [worn, setWorn] = useState<"idle" | "busy" | "done">("idle");
  const DELIGHT = [
    ["combination", "The combination"],
    ["forgotten", "A piece I'd forgotten"],
    ["today", "Right for today"],
  ] as const;
  return (
    <div className="space-y-3" data-testid="alpha-saved">
      <div className="flex min-h-11 items-center gap-2">
        {onBack && (
          <button type="button" aria-label="Back to the look" data-testid="alpha-saved-back" onClick={onBack} className="tap -ml-2 grid w-11 place-items-center text-[22px] leading-none text-muted active:opacity-70">
            ‹
          </button>
        )}
        <p className="flex-1 text-[15px] font-semibold">Saved</p>
        <button type="button" onClick={onDone} className="tap px-1 text-[13px] font-medium text-accent active:opacity-70">
          New outfit
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {look.pieces.slice(0, 8).map((p) => (
          <Tile key={p.itemId} piece={p} />
        ))}
      </div>
      {/* Rounds and time used to sit under the name. That is OUR metric, not
          hers — it lives in stylist_events and /admin only. */}
      <p className="text-[15px] font-semibold">{look.name}</p>
      <AddToSuitcase outfitId={saved.id} />
      <div>
        <p className="label">What made it? (optional)</p>
        <div className="flex flex-wrap gap-2">
          {DELIGHT.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={what === id}
              disabled={what !== null}
              className={`chip active:opacity-70 ${what === id ? "chip-on" : ""}`}
              onClick={() => {
                setWhat(id);
                void fetch("/api/stylist-alpha", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "delight", what: id }),
                }).catch(() => {});
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="btn-ghost w-full"
        disabled={worn !== "idle"}
        onClick={async () => {
          setWorn("busy");
          const d = new Date();
          const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          const r = await fetch(`/api/outfits/${saved.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ worn: true, wornOn: day }),
          }).catch(() => null);
          setWorn(r?.ok ? "done" : "idle");
        }}
      >
        {worn === "done" ? "Logged for today" : "Wear it today"}
      </button>
      <Link href={`/outfits/${saved.id}`} className="block text-center text-[13px] font-medium text-accent">
        View the look
      </Link>
    </div>
  );
}

