"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ItemForm, {
  EMPTY_ITEM,
  toApiPayload,
  type ItemFormValues,
} from "@/components/ItemForm";
import { PageHeader, Screen } from "@/components/PageHeader";
import StickyAction from "@/components/StickyAction";
import { imageUrl } from "@/lib/images/url";
import { describeFile, log, logOnce, PAGE_ID } from "@/lib/debug";
import { VERSION } from "@/lib/version";
import DiagnosticsCard from "@/components/DiagnosticsCard";
import type { GarmentAnalysis } from "@/lib/ai/schemas";
import { DEFAULT_WEAR_TYPE, type Category, type Season } from "@/lib/taxonomy";

/**
 * Capture-first. Cataloguing a wardrobe means doing this forty times in a row,
 * so the screen is a queue: shoot a batch, and review one garment at a time
 * with a thumbnail strip showing what is still labelling, ready or saved.
 * Everything but name, category, colours and seasons is folded away — those
 * four are what Claude gets wrong; the rest it gets right or leaves blank.
 *
 * One photo is one garment, because that is the fast path and most pieces do
 * not need more. A garment that does — a brand tag, a care label, a printed
 * back — takes extra angles, which are attached to the same draft and sent to
 * the vision pass together. That matters because brand, size and care are only
 * ever filled from text the model can actually read; it is forbidden to guess
 * them, so those fields stay blank until a photo shows them.
 */

type Phase =
  | "uploading"
  | "labelling"
  | "ready"
  | "saving"
  | "saved"
  | "failed";

/**
 * Five photos a garment, mirroring the server's cap. "The first picture is the
 * front. Then I can add two, three, four, let's say up to four other
 * pictures." The screen stops offering the camera at five rather than letting
 * the request be refused — `attachPhoto` still says no, because a client is
 * not a guard.
 */
const MAX_PHOTOS = 5;

function photoCount(draft: { angles: Angle[] } | null | undefined) {
  return draft ? 1 + draft.angles.length : 0;
}

/** An extra view of the same garment: the back, a brand tag, a care label. */
interface Angle {
  preview: string;
  imageId?: string;
}

interface Draft {
  key: string;
  /** Local object URL, shown until the stored rendition exists. */
  preview: string;
  imageId?: string;
  hasCutout?: boolean;
  /** Additional photos of this same garment, beyond the front. */
  angles: Angle[];
  phase: Phase;
  values: ItemFormValues;
  /** Set once the user types. Re-labelling must not overwrite their work. */
  edited?: boolean;
  /** Labelling or saving went wrong; the photo is still fine to fill in by hand. */
  error?: string;
  confidence?: number;
  savedId?: string;
  /** Saved, but the AI has not finished reading it yet. */
  reading?: boolean;
}

export default function AddPage() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  /*
   * "Next item" has been tapped and the next photo starts a new garment.
   *
   * THE WHOLE POINT OF capture-02. Two controls on this screen both opened the
   * camera and meant different things — one created a garment, one appended to
   * the open one — and his jeans ended up as four items: "I'm not going to
   * take more pictures until you guys make sure that in the picture upload, it
   * doesn't split them unless I have specifically clicked next."
   *
   * So while a garment is open there is exactly ONE way to open the camera and
   * it APPENDS. Creating is a separate, deliberate act, and this flag is how
   * that act is remembered between tapping it and the photo coming back.
   */
  const [pendingNew, setPendingNew] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const previews = useRef<string[]>([]);
  // Both of these exist for the visibility listener below, which is registered
  // once and must therefore reach the CURRENT drafts and the current analyze
  // function rather than the closure from the render that registered it.
  const draftsRef = useRef<Draft[]>([]);
  const analyzeRef = useRef<(key: string, imageId: string) => void>(() => {});

  /*
   * Kept in sync AFTER render, not during it.
   *
   * `ref.current = x` in the render body is a write during render: with
   * concurrent rendering a render can be thrown away, and the ref keeps the
   * value from the attempt that never committed. An effect only runs for the
   * render that did commit, which is the one the listener should see.
   */
  useEffect(() => {
    draftsRef.current = drafts;
  });
  useEffect(() => {
    analyzeRef.current = runAnalyze;
  });

  // Object URLs outlive the component unless we hand them back.
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  /*
   * Lifecycle tracing. A capture that produces a fresh `mount` and no `change`
   * means the tab was discarded while the camera was open: the page that asked
   * for the photo no longer exists to receive it.
   */
  useEffect(() => {
    const nav = typeof navigator === "undefined" ? undefined : navigator;
    logOnce("mount", "mount", {
      page: PAGE_ID,
      version: VERSION,
      standalone:
        typeof window !== "undefined" &&
        (window.matchMedia("(display-mode: standalone)").matches ||
          ("standalone" in nav! &&
            Boolean((nav as { standalone?: boolean }).standalone))),
      ua: nav?.userAgent.slice(0, 120),
    });

    const onShow = (e: PageTransitionEvent) =>
      log("pageshow", { restoredFromCache: e.persisted });
    const onHide = (e: PageTransitionEvent) =>
      log("pagehide", { mayBeCached: e.persisted });
    const onVis = () => {
      log("visibility", { state: document.visibilityState });
      if (document.visibilityState !== "visible") return;

      // iOS suspends a backgrounded tab and kills any request in flight, which
      // surfaces as a bare "Load failed". Labelling runs 7-20 seconds, so this
      // happens whenever attention wanders. Pick up where it left off rather
      // than leaving a photo sitting there looking broken.
      for (const draft of draftsRef.current) {
        if (
          draft.phase === "ready" &&
          draft.imageId &&
          looksDropped(draft.error)
        ) {
          log("retrying after resume", { imageId: draft.imageId });
          analyzeRef.current(draft.key, draft.imageId);
        }
      }
    };

    window.addEventListener("pageshow", onShow);
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const patch = (key: string, changes: Partial<Draft>) =>
    setDrafts((current) =>
      current.map((d) => (d.key === key ? { ...d, ...changes } : d)),
    );

  async function handleFiles(list: FileList | null) {
    // The change event fired but carried nothing. On iOS this is usually the
    // camera path: the tab was discarded while the camera had the screen, and
    // the page came back fresh. Say so — silence reads as a broken app.
    log("change event", { files: list?.length ?? 0 });
    if (!list?.length) {
      setUploadError(
        "No photo came back from the camera. iOS sometimes drops it when the " +
          "page is reloaded in the background — try Choose from library, or add " +
          "this app to your home screen and open it from there.",
      );
      return;
    }
    setUploadError(null);

    /*
     * APPEND UNLESS SPECIFICALLY ASKED OTHERWISE. A photo taken while a saved
     * garment is on screen belongs to that garment; only "Next item" starts a
     * new one. The old behaviour — every camera tap creating an item — is what
     * split one pair of jeans into four.
     */
    const open = draftsRef.current.find((d) => d.key === selected);
    if (!pendingNew && open?.savedId) {
      await addPhotoToSaved(open.key, list);
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    setPendingNew(false);

    const staged = Array.from(list).map((file, i) => {
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      return {
        file,
        draft: {
          key: `${Date.now()}-${i}`,
          preview,
          angles: [],
          phase: "uploading" as Phase,
          values: EMPTY_ITEM,
        } satisfies Draft,
      };
    });

    for (const { file } of staged) log("file received", describeFile(file));

    setDrafts((current) => [...current, ...staged.map((s) => s.draft)]);
    /*
     * ALWAYS THE NEW PHOTO. This was `current ?? staged[0].draft.key`, which
     * keeps whatever is already selected — right for the first photo of a
     * session and wrong for every one after it.
     *
     * It was reported while he was uploading his real wardrobe: "when I added
     * the next thing, it still shows the blue as the main... for a moment I
     * was like, oh, am I continually adding to the blue one?" The hero image
     * and the angle strip both render the SELECTED draft, so both stayed
     * pinned to garment one while garment two was being photographed.
     *
     * And it was not only a display bug. The previous garment's card is the
     * one carrying "Another angle of this piece", so the screen went on
     * offering an operation against the wrong garment: tap "Add next item" by
     * mistake, photograph the side of the piece you are still holding, and the
     * screen still shows the previous piece — so the angle you then add lands
     * on it, and you have two items where you wanted one. Moving the selection
     * is what makes the mis-tap visible in the moment rather than in the
     * closet afterwards.
     *
     * The way BACK is the draft tiles above: tapping a saved one returns to
     * that piece, which still offers "Another angle of this piece". "If I want
     * to go back, I can go back and add extra."
     */
    setSelected(staged[0].draft.key);
    if (fileInput.current) fileInput.current.value = "";

    // Two passes. Uploading is local and quick, so every photo gets a real
    // thumbnail fast; labelling is a vision call each, so it queues behind them
    // rather than firing a camera roll at the API at once.
    const uploaded: { key: string; imageId: string }[] = [];
    for (const { file, draft } of staged) {
      try {
        log("upload start", { name: file.name, size: file.size });
        const form = new FormData();
        form.append("files", file);
        const [image] = await postJson<{ id: string; hasCutout: boolean }[]>(
          "/api/images",
          form,
        );
        log("upload ok", { imageId: image.id, cutout: image.hasCutout });
        patch(draft.key, {
          imageId: image.id,
          hasCutout: image.hasCutout,
          phase: "labelling",
        });
        uploaded.push({ key: draft.key, imageId: image.id });
      } catch (err) {
        log("upload FAILED", { error: message(err) });
        patch(draft.key, { phase: "failed", error: message(err) });
        setUploadError(message(err));
      }
    }

    /*
     * Hand each photo straight to the closet. This is the loop she actually
     * stands in: photograph, photograph, photograph, in front of an open
     * wardrobe with dozens of pieces in it.
     *
     * It used to `await runAnalyze` here, one photo at a time, which meant 7-20
     * seconds of watching a spinner PER GARMENT before the next one could be
     * taken. /api/capture creates the garment immediately and starts the
     * reading behind it, so this returns in the time of a database insert and
     * the label catches up on its own.
     */
    for (const { key, imageId } of uploaded) {
      await captureItem(key, imageId);
    }
  }

  /**
   * Puts one photo in the closet and lets the AI catch up with it.
   *
   * The garment exists the moment this returns, which is what lets her walk
   * away. If the model never answers, the garment is still there with its
   * photo, marked as needing her — the photograph is the irreplaceable half
   * and it is never what gets lost.
   */
  async function captureItem(key: string, imageId: string) {
    try {
      log("capture start", { imageId });
      const { item, labelling } = await postJson<{
        item: { id: string };
        labelling: boolean;
      }>("/api/capture", { imageIds: [imageId] });
      log("capture ok", { itemId: item.id, labelling });
      patch(key, {
        phase: "saved",
        savedId: item.id,
        reading: labelling,
        error: undefined,
      });
    } catch (err) {
      // The photo is stored even when this fails, so offer the manual path
      // rather than losing it.
      log("capture FAILED", { error: message(err) });
      patch(key, { phase: "ready", error: message(err) });
    }
  }

  /**
   * Labels one draft. Separate from the upload loop so a failed read can be
   * retried without re-uploading the photo — the common case being that iOS
   * suspended a backgrounded tab and killed the request. Labelling takes 7-20
   * seconds, which is long enough that glancing at something else does it.
   */
  async function runAnalyze(key: string, imageId: string) {
    patch(key, { phase: "labelling", error: undefined });
    try {
      /*
       * Before paying for a run, ask whether one already finished.
       *
       * The server does not abandon labelling when the phone stops listening,
       * so the overwhelmingly common case on resume — tab suspended mid-label,
       * job completed anyway — is answered by a lookup rather than by a second
       * 20-second wait and a second charge. "none" means nothing has been
       * started for this photo and the POST below does the real work.
       */
      const existing = await collectAnalysis([imageId]);
      if (existing) {
        log("analyze recovered", { imageId, name: existing.name });
        patch(key, {
          phase: "ready",
          values: toFormValues(existing),
          confidence: existing.confidence,
          error: undefined,
        });
        return;
      }

      log("analyze start", { imageId });
      const analysis = await postJson<GarmentAnalysis>("/api/analyze", {
        imageIds: [imageId],
      });
      log("analyze ok", {
        name: analysis.name,
        confidence: analysis.confidence,
      });
      patch(key, {
        phase: "ready",
        values: toFormValues(analysis),
        confidence: analysis.confidence,
        error: undefined,
      });
    } catch (err) {
      // A missing API key (503) or a dropped request is not a dead end: the
      // photo is stored, so hand the user a form they can fill in by hand.
      log("analyze FAILED", { error: message(err) });
      patch(key, { phase: "ready", error: message(err) });
    }
  }

  /**
   * Another photo of a garment that is already in the closet.
   *
   * Angles used to belong to a draft, and the draft is gone the moment the
   * garment is saved — which is now immediately. He hit exactly that: "I
   * thought I could take the front picture, the side picture", took a second
   * photo, and got a second garment.
   *
   * So this attaches to the SAVED item and asks the server to read all of its
   * photos together. The server declines to re-label a garment she has already
   * confirmed, so a late richer answer can never overwrite her.
   */
  async function addPhotoToSaved(key: string, list: FileList | null) {
    const draft = draftsRef.current.find((d) => d.key === key);
    if (!list?.length || !draft?.savedId) return;

    patch(key, { phase: "uploading", error: undefined });
    try {
      const form = new FormData();
      form.append("files", list[0]);
      const [image] = await postJson<{ id: string }[]>("/api/images", form);
      const { labelling } = await postJson<{
        photos: number;
        labelling: boolean;
      }>(`/api/items/${draft.savedId}/photos`, { imageId: image.id });
      log("angle attached", { itemId: draft.savedId, labelling });
      patch(key, {
        phase: "saved",
        reading: labelling,
        // No preview: the strip renders the stored rendition once there is an
        // imageId, so an object URL here would only be a second source of truth.
        angles: [...draft.angles, { preview: "", imageId: image.id }],
        error: undefined,
      });
    } catch (err) {
      log("angle FAILED", { error: message(err) });
      patch(key, { phase: "saved", error: message(err) });
    }
  }

  async function save(draft: Draft): Promise<boolean> {
    if (!draft.imageId || !draft.values.name.trim()) return false;
    patch(draft.key, { phase: "saving", error: undefined });
    try {
      const item = await postJson<{ id: string }>("/api/items", {
        ...toApiPayload(draft.values),
        imageIds: [
          draft.imageId,
          ...draft.angles.flatMap((a) => (a.imageId ? [a.imageId] : [])),
        ],
        aiGenerated: 0,
      });
      patch(draft.key, { phase: "saved", savedId: item.id });
      return true;
    } catch (err) {
      patch(draft.key, { phase: "ready", error: message(err) });
      return false;
    }
  }

  /** Save, then move to the next garment still waiting — the whole loop, one tap. */
  async function saveAndAdvance(draft: Draft) {
    const done = await save(draft);
    if (!done) return;
    const rest = drafts.filter(
      (d) => d.key !== draft.key && d.phase !== "saved",
    );
    const after =
      rest.find((d) => drafts.indexOf(d) > drafts.indexOf(draft)) ?? rest[0];
    if (after) setSelected(after.key);
  }

  async function saveAll() {
    setSavingAll(true);
    for (const draft of drafts) {
      if (draft.phase === "ready" && draft.values.name.trim())
        await save(draft);
    }
    setSavingAll(false);
  }

  const current = drafts.find((d) => d.key === selected) ?? null;
  const ready = drafts.filter(
    (d) => d.phase === "ready" && d.values.name.trim(),
  ).length;
  const saved = drafts.filter((d) => d.phase === "saved").length;
  const working = drafts.some(
    (d) => d.phase === "uploading" || d.phase === "labelling",
  );

  const subtitle = drafts.length
    ? [
        ready ? `${ready} to review` : null,
        saved ? `${saved} saved` : null,
        working ? "working…" : null,
      ]
        .filter(Boolean)
        .join(" · ") || "One garment per photo"
    : "One garment per photo";

  return (
    <>
      <PageHeader
        title="Add"
        subtitle={subtitle}
        action={
          ready > 1 ? (
            <button
              className="tap -mr-2 px-2 text-[15px] font-semibold text-accent disabled:opacity-40"
              disabled={savingAll}
              onClick={saveAll}
            >
              {savingAll ? "Saving…" : `Save all ${ready}`}
            </button>
          ) : current?.savedId ? (
            /*
             * UP HERE, ~880px from where the thumb rests on the camera
             * control. Starting a new garment is the rarer, irreversible-ish
             * act — the one that split his jeans when it sat next to the one
             * he meant. The header is where it cannot be hit by accident, and
             * it reads as leaving this piece rather than as another way to
             * photograph it.
             */
            <button
              className={`tap -mr-2 px-2 text-[15px] font-semibold ${
                pendingNew ? "text-muted" : "text-accent"
              }`}
              onClick={() => setPendingNew((armed) => !armed)}
            >
              {pendingNew ? "Cancel" : "Next item"}
            </button>
          ) : saved > 0 ? (
            <Link
              href="/closet"
              className="tap -mr-2 flex items-center px-2 text-[15px] font-semibold text-accent"
            >
              Closet
            </Link>
          ) : undefined
        }
      />

      <Screen>
        {/*
          THE ONE CONTROL THAT OPENS THE CAMERA, and its label says which
          garment the photo will join. A second create-path lower down the
          screen is the shape of the bug this replaces.
        */}
        <Capture
          ref={fileInput}
          compact={drafts.length > 0}
          appending={Boolean(current?.savedId) && !pendingNew}
          full={photoCount(current) >= MAX_PHOTOS}
          onFiles={handleFiles}
        />

        {/*
          ARMED, AND THE PREVIOUS GARMENT HAS LEFT THE SCREEN.

          "When I add new, you see it says please take another picture. The old
          ones are still there, right? So I'm like, I don't know what to do
          with this... when you click add one, to go to the next article of
          clothing, then the old one should disappear, because then I just
          don't know what the fuck is going on."

          `Review` renders whatever is selected, and arming does not create a
          draft — so the banner sat directly above the previous piece's hero,
          its SAVED badge, its photo strip and its "In your closet" card. The
          screen showed two states at once and presented both as current.

          What stays while armed is what is still true: the camera, the pieces
          strip (his way back, and his reassurance the earlier ones still
          exist) and Cancel in the header. Everything else was a statement
          about a garment he has left.
        */}
        {pendingNew && (
          <div className="card mt-3 flex flex-col items-center gap-2 border-dashed px-6 py-10 text-center">
            <span className="flex size-16 items-center justify-center rounded-full bg-accent text-accent-ink">
              <CameraGlyph className="size-8" />
            </span>
            <span className="text-[17px] font-semibold">
              Piece {drafts.length + 1}
            </span>
            <span className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
              The next photo starts it. Tap Cancel above to go back to piece{" "}
              {drafts.length}.
            </span>
          </div>
        )}

        {uploadError && (
          <p className="card mt-3 border-danger/50 px-3.5 py-2.5 text-[13px] text-danger">
            {uploadError}
          </p>
        )}

        {/*
          TWO STRIPS OF 64px TILES CAN EXIST ON THIS SCREEN — the pieces in
          this session, here, and the photos of the open piece under the hero —
          and once both carry bare numbers they are genuinely confusable.
          Confusing "this piece's photos" with "this session's pieces" is the
          same class of mistake that split his jeans, so it is resolved rather
          than left to fall out: this row is labelled, and only while there is
          more than one piece to be ambiguous about. The photos row leads with
          "Front", which is a word rather than a number.
        */}
        {/*
          Labelled while ARMED even with a single piece: that is exactly the
          moment this strip is the only thing on screen saying the earlier
          pieces still exist, and an unlabelled row of tiles under a "Piece 2"
          card is the ambiguity the label is for.
        */}
        {(drafts.length > 1 || pendingNew) && (
          <p className="label mb-1 mt-3">This session</p>
        )}
        {drafts.length > 0 && (
          <div
            className={`scroll-row py-0.5 ${
              drafts.length > 1 || pendingNew ? "" : "mt-3"
            }`}
          >
            {drafts.map((draft, i) => (
              <Thumb
                key={draft.key}
                draft={draft}
                index={i + 1}
                /*
                  NOTHING IS CURRENT WHILE ARMED. Caught by looking at the
                  screen rather than by a test: with "Next item" tapped, tile 3
                  still said "3 Current" while the card above it said the next
                  photo starts piece 4. Green means "you are here", and he is
                  not there — the piece he is on has no tile yet.
                */
                on={!pendingNew && draft.key === selected}
                onSelect={() => setSelected(draft.key)}
              />
            ))}
          </div>
        )}

        {!pendingNew && current && (
          <Review
            key={current.key}
            draft={current}
            onChange={(values) => patch(current.key, { values, edited: true })}
            onRetry={
              current.imageId
                ? () => runAnalyze(current.key, current.imageId!)
                : undefined
            }
            onSave={() => saveAndAdvance(current)}
          />
        )}
        {/* Last thing on the page, deliberately: it is for the person
            debugging the app, not the person cataloguing a wardrobe. */}
        <DiagnosticsCard />
      </Screen>
    </>
  );
}

/**
 * The dominant control until there is something to review. `capture` opens the
 * camera straight onto the garment rather than the photo library.
 */
/**
 * Two explicit ways in, because they fail differently on iOS.
 *
 * "Take photo" carries `capture`, which sends Safari straight to the camera.
 * That is the fast path, but it is also the fragile one: iOS can discard a
 * backgrounded tab while the camera is open, and when it does the page comes
 * back freshly loaded and the `change` event never arrives — the app looks
 * like it simply ignored the photo. Running from the home screen rather than a
 * Safari tab makes that much less likely.
 *
 * "Choose photo" carries no `capture`, so iOS shows its own sheet (Take Photo /
 * Photo Library / Browse). It survives that discard, takes several photos at
 * once, and is the one to reach for when the camera button seems to do nothing.
 *
 * Both inputs sit OUTSIDE their labels. Nesting an input inside a label that
 * also points at it with `htmlFor` gives two activation paths for one tap.
 */
function Capture({
  ref,
  compact,
  appending,
  full,
  onFiles,
}: {
  ref: React.RefObject<HTMLInputElement | null>;
  compact: boolean;
  /** The photo will join the garment on screen, rather than start a new one. */
  appending: boolean;
  /** That garment already holds the maximum. */
  full: boolean;
  onFiles: (files: FileList | null) => void;
}) {
  const handle = (e: React.ChangeEvent<HTMLInputElement>) => {
    onFiles(e.target.files);
    // Let the same photo be picked twice in a row.
    e.target.value = "";
  };

  const inputs = (
    <>
      <input
        ref={ref}
        id="capture-camera"
        type="file"
        accept="image/*"
        // No `multiple`: `capture` means one shot, and pairing them is
        // contradictory enough that some iOS versions return nothing at all.
        capture="environment"
        className="sr-only"
        onClick={() => log("camera input activated")}
        onChange={handle}
      />
      <input
        id="capture-library"
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onClick={() => log("library input activated")}
        onChange={handle}
      />
    </>
  );

  if (compact) {
    return (
      <div className="flex gap-2">
        {/*
          THE LABEL SAYS WHICH GARMENT. One control, one meaning, and the
          meaning visible before the tap — the previous screen had two controls
          that both opened the camera and did different things, which is how a
          pair of jeans became four items.
        */}
        <label
          htmlFor="capture-camera"
          className={`btn-ghost flex-1 cursor-pointer ${full ? "pointer-events-none opacity-40" : ""}`}
        >
          <CameraGlyph className="size-5" />
          {appending ? "Another photo" : "Take photo"}
        </label>
        <label
          htmlFor="capture-library"
          className={`btn-ghost flex-1 cursor-pointer ${full ? "pointer-events-none opacity-40" : ""}`}
        >
          <LibraryGlyph className="size-5" />
          Choose
        </label>
        {inputs}
      </div>
    );
  }

  return (
    <div
      /* Subtract --kb as well: 100dvh does not shrink for the keyboard on iOS,
         so without it this card stays taller than the visible area and the
         sticky action bar overlaps its contents while typing. */
      className="card flex min-h-[calc(100dvh-var(--kb,0px)-var(--header-h)-var(--tabs-h)-env(safe-area-inset-top)-env(safe-area-inset-bottom)-2.5rem)]
                 flex-col items-center justify-center gap-3 border-dashed px-6 py-10 text-center"
    >
      <span className="flex size-20 items-center justify-center rounded-full bg-accent text-accent-ink">
        <CameraGlyph className="size-9" />
      </span>
      <span className="text-[17px] font-semibold">Photograph a garment</span>
      <span className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
        One piece per shot, laid flat on a plain surface. Shoot a whole batch —
        each one is cut out and labelled while you keep going.
      </span>
      <label
        htmlFor="capture-camera"
        className="btn-primary mt-1 w-full max-w-[15rem] cursor-pointer"
      >
        Take photo
      </label>
      <label
        htmlFor="capture-library"
        className="btn-ghost w-full max-w-[15rem] cursor-pointer"
      >
        Choose from library
      </label>
      {inputs}
    </div>
  );
}

function LibraryGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="8.5" cy="10" r="1.6" />
      <path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5" />
    </svg>
  );
}

/**
 * One garment in this session's strip: which piece it is, and whether it is
 * the one you are looking at.
 *
 * THE TICK IS GONE AND THE GREEN IS RE-POINTED. "You see those check marks?
 * That gets confusing. Because I don't know what is that related to... all I
 * see is two green boxes, two check marks."
 *
 * Two faults, compounding. The overlay covered the photo — `bg-accent/85`
 * across a 64px tile leaves the garment a ghost, and recognising the piece is
 * a thumbnail's only job. And it marked the thing that never varies: since
 * capture-first, `saved` is the RESTING STATE of every tile here, reached
 * within a second of the shutter and never left. A marker that is on for
 * everything always carries no information, while the bit that does vary —
 * which tile is current — was a 2px border at 64px on a phone.
 *
 * The first fix deleted the green outright and he corrected it: "I actually
 * like the green thing because I know which one's active, versus the ones that
 * aren't active anymore." He is right, and the correction is better than
 * either of us had it — the colour was never the problem, what it pointed at
 * was. So green now means THE PIECE YOU ARE ON, the finished ones go grey, and
 * the tint is a third of the tile rather than 85% of it so the garment still
 * reads through it.
 *
 * Every tile carries its number in capture order and the current one says
 * "Current": "one and two, like put a number... first article, second current
 * article."
 *
 * Full-bleed overlays are kept for `failed` and `busy` only — rare,
 * actionable, and therefore worth covering the photo for.
 */
function Thumb({
  draft,
  index,
  on,
  onSelect,
}: {
  draft: Draft;
  /** 1-based, in the order they were photographed. */
  index: number;
  on: boolean;
  onSelect: () => void;
}) {
  const busy = draft.phase === "uploading" || draft.phase === "labelling";
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={on ? "true" : undefined}
      aria-label={`Piece ${index}${on ? ", the one you are on" : ""} — ${
        draft.values.name || "untitled"
      }, ${STATE_LABEL[draft.phase]}`}
      className="shrink-0"
    >
      <span
        className={`cutout-bg relative block size-16 overflow-hidden rounded-xl border-2 ${
          on ? "border-accent" : "border-edge grayscale opacity-60"
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src(draft, "thumb")}
          alt=""
          className="size-full object-contain p-0.5"
        />
        {/*
          THE GREEN STAYS, POINTED AT SOMETHING THAT VARIES. "I actually like
          the green thing because I know which one's active, versus the ones
          that aren't active anymore." It used to mean `saved`, which is true
          of every tile all the time and therefore said nothing; it now means
          the piece you are on, which is the one bit of information in this
          row. The finished ones go grey behind it.

          A THIRD OF THE TILE, NOT 85%. "The green overlay is fine as long as
          maybe it's more opaque" — said against a complaint that the tile was
          a flat green square with a ghost of a garment in it. Recognising the
          piece is a thumbnail's only job, so the tint sits under the photo
          rather than over it. Checked at 430x932, not taken on the number.
        */}
        {on && (
          <span className="pointer-events-none absolute inset-0 bg-accent/30" />
        )}
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center bg-canvas/70">
            <Spinner />
          </span>
        )}
        {draft.phase === "failed" && (
          <span className="absolute inset-0 flex items-center justify-center bg-danger/85 text-[20px] font-bold text-white">
            !
          </span>
        )}
        {draft.phase === "ready" &&
          draft.confidence !== undefined &&
          draft.confidence < 0.5 && (
            <span className="absolute right-1 top-1 size-2.5 rounded-full bg-danger ring-2 ring-canvas" />
          )}
      </span>
      {/*
        11px, not 10. `PhotoTile` captions at 10 and that is a pre-existing
        miss against the type scale — nothing under 11px — fixed in the same
        pass rather than copied.
      */}
      <span
        className={`mt-0.5 block text-center text-[11px] leading-none ${
          on ? "font-semibold text-accent" : "text-muted"
        }`}
      >
        {on ? `${index} Current` : index}
      </span>
    </button>
  );
}

const STATE_LABEL: Record<Phase, string> = {
  uploading: "uploading",
  labelling: "labelling",
  ready: "ready to check",
  saving: "saving",
  saved: "saved",
  failed: "failed",
};

function Review({
  draft,
  onChange,
  onRetry,
  onSave,
}: {
  draft: Draft;
  onChange: (values: ItemFormValues) => void;
  /** A second photo of the garment this draft already became. */
  onRetry?: () => void;
  onSave: () => void;
}) {
  const lowConfidence =
    draft.confidence !== undefined && draft.confidence < 0.5;

  return (
    <div className="mt-3">
      <div className="card cutout-bg relative h-[220px] overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src(draft, "full")}
          alt=""
          className="size-full object-contain p-2"
        />
        <span className="absolute left-2 top-2 rounded-full bg-canvas/85 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted backdrop-blur">
          {STATE_LABEL[draft.phase]}
        </span>
      </div>

      {/*
        THE GARMENT'S OWN PHOTOS, and nothing else can appear here. The strip
        renders the SELECTED draft, so with the selection following the newest
        photo a tile can only ever belong to the piece on screen — "a tile
        belonging to a different piece must never be labelled an angle of this
        one".

        The "+ Angle" tile that used to lead this row is gone with `addAngles`.
        It was a fourth way to open the camera, and since capture-first a draft
        never reaches `ready` on this path, so it was also unreachable — a dead
        control for an intent that already has one.
      */}
      {draft.angles.length > 0 && (
        <div className="scroll-row mt-2 py-0.5">
          <PhotoTile src={src(draft, "thumb")} label="Front" />
          {draft.angles.map((angle, i) => (
            <PhotoTile
              key={angle.imageId ?? angle.preview}
              src={
                angle.imageId ? imageUrl(angle.imageId, "thumb") : angle.preview
              }
              label={`${i + 2}`}
            />
          ))}
        </div>
      )}
      {draft.phase === "saved" && draft.angles.length === 0 && (
        <p className="mt-1.5 text-[12px] leading-snug text-muted">
          Most pieces need one photo. Take another and it joins this piece — the
          back, a brand tag or a care label, and they are re-read together.
        </p>
      )}
      {photoCount(draft) >= MAX_PHOTOS && (
        <p className="mt-1.5 text-[12px] leading-snug text-muted">
          That is {MAX_PHOTOS} photos — enough for one piece. Tap Next item for
          the following one.
        </p>
      )}

      {draft.phase === "uploading" || draft.phase === "labelling" ? (
        <p className="mt-4 flex items-center justify-center gap-2 py-6 text-[14px] text-muted">
          <Spinner />
          {draft.phase === "uploading"
            ? "Storing the photo…"
            : "Claude is reading the photo…"}
        </p>
      ) : draft.phase === "saved" ? (
        /*
         * Cataloguing a wardrobe is a loop, not a single act, so the moment a
         * garment is saved the next question is always "another one?". Leaving
         * only a View link made the person hunt back up the page for the camera
         * between every piece. The two ways out of this state are now the two
         * things on it.
         *
         * "Add next" is a label rather than a button because the file inputs it
         * drives live in Capture, which is always mounted above — reaching them
         * by id costs nothing and avoids threading a ref through Review for a
         * control the page already owns.
         */
        <div className="card mt-3 p-3.5">
          <div className="flex items-center gap-3">
            <p className="flex-1 text-[14px] font-medium">
              {draft.reading ? (
                <>
                  In your closet.{" "}
                  <span className="font-normal text-muted">
                    Claude is reading it.
                  </span>
                </>
              ) : (
                "Saved to your closet."
              )}
            </p>
            <Link
              href={`/closet/${draft.savedId}`}
              className="tap text-[14px] font-semibold text-accent"
            >
              View
            </Link>
          </div>
          {/*
            ONE EXIT LEFT HERE, and that is the fix rather than a tidy-up.

            This card used to carry "Another angle of this piece" and "Add next
            item" — a second and a third way to open the camera, one of which
            appended and one of which created. Two controls on one screen that
            both open the camera and mean different things is what turned one
            pair of jeans into four items: "it doesn't split them unless I have
            specifically clicked next."

            So the camera lives in exactly one place now, at the top, and it
            appends to the piece on screen. Starting a new one is "Next item"
            in the header, ~880px away from where the thumb rests. What is left
            here is leaving the loop entirely.
          */}
          <div className="mt-3.5">
            <Link
              href="/closet"
              className="btn-ghost flex w-full items-center justify-center"
            >
              Done for now
            </Link>
          </div>
        </div>
      ) : draft.phase === "failed" ? (
        <p className="card mt-3 border-danger/50 px-3.5 py-3 text-[13px] text-danger">
          {draft.error ?? "This photo could not be stored."}
        </p>
      ) : (
        <>
          {draft.error && (
            <Notice tone="danger">
              {looksDropped(draft.error)
                ? "The connection dropped while Claude was reading this photo."
                : draft.error}{" "}
              <span className="opacity-80">
                {onRetry
                  ? "Try again, or fill it in yourself."
                  : "Fill it in yourself and save."}
              </span>
              {onRetry && (
                <button
                  type="button"
                  className="btn-ghost mt-2 w-full"
                  onClick={onRetry}
                >
                  Try again
                </button>
              )}
            </Notice>
          )}
          {!draft.error && lowConfidence && (
            <Notice tone="warn">
              Hard to read — check the name and colours before saving.
            </Notice>
          )}

          <div className="mt-3">
            <ItemForm mode="quick" value={draft.values} onChange={onChange}>
              <StickyAction>
                <button
                  className="btn-block shadow-lg"
                  disabled={
                    draft.phase === "saving" || !draft.values.name.trim()
                  }
                  onClick={onSave}
                >
                  {draft.phase === "saving" ? "Saving…" : "Save to closet"}
                </button>
              </StickyAction>
            </ItemForm>
          </div>
        </>
      )}
    </div>
  );
}

function PhotoTile({ src, label }: { src: string; label: string }) {
  return (
    <figure className="w-16 shrink-0">
      <div className="cutout-bg size-16 overflow-hidden rounded-xl border border-edge">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={label} className="size-full object-contain p-0.5" />
      </div>
      {/* 11px: the type scale's floor, and this was the one place under it. */}
      <figcaption className="mt-0.5 text-center text-[11px] leading-none text-muted">
        {label}
      </figcaption>
    </figure>
  );
}

function Notice({
  tone,
  children,
}: {
  tone: "warn" | "danger";
  children: React.ReactNode;
}) {
  return (
    <p
      className={`mt-3 rounded-xl px-3.5 py-2.5 text-[13px] leading-snug ${
        tone === "danger" ? "bg-danger/10 text-danger" : "bg-sunk text-ink"
      }`}
    >
      {children}
    </p>
  );
}

function Spinner() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5 animate-spin text-accent"
      fill="none"
      aria-hidden
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="2.5"
        opacity="0.25"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CameraGlyph({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2L8 5h8l1.5 2h2A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" />
      <circle cx="12" cy="13" r="3.4" />
    </svg>
  );
}

/**
 * The stored rendition once there is one, the local file until then.
 *
 * The cut version is asked for at a display size, never as the full-resolution
 * `cutout`: this preview sits in a tile a few hundred pixels across at most,
 * and a 12MP PNG in it costs the phone a visible stutter while it decodes.
 */
function src(draft: Draft, variant: "thumb" | "full") {
  if (!draft.imageId) return draft.preview;
  if (!draft.hasCutout) return imageUrl(draft.imageId, variant);
  return imageUrl(draft.imageId, variant === "thumb" ? "chip" : "detail");
}

/**
 * The finished answer for these photos, if the server has one.
 *
 * Returns null when there is nothing yet, including while a job is still
 * running — the caller's job is then to wait or to start one, and a null here
 * must never be mistaken for "the model had nothing to say".
 */
async function collectAnalysis(
  imageIds: string[],
): Promise<GarmentAnalysis | null> {
  try {
    const res = await getJson<{
      status: "done" | "running" | "none";
      analysis?: GarmentAnalysis;
    }>(`/api/analyze?imageIds=${imageIds.join(",")}`);
    return res.status === "done" && res.analysis ? res.analysis : null;
  } catch {
    // A lookup that fails must not break labelling; fall through to a real run.
    return null;
  }
}

/** Unwraps the `{ ok, data }` envelope every API route returns. */
async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const payload = await response.json();
  if (!payload.ok)
    throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload.data as T;
}

/** Unwraps the `{ ok, data }` envelope every API route returns. */
async function postJson<T>(url: string, body: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const response = await fetch(url, {
    method: "POST",
    headers: isForm ? undefined : { "Content-Type": "application/json" },
    body: isForm ? body : JSON.stringify(body),
  });
  const payload = await response.json();
  if (!payload.ok)
    throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload.data as T;
}

/**
 * Was this a dropped request rather than a refusal? A suspended tab aborts the
 * fetch, and each engine words that differently — none of them say anything
 * about the photo, which a 503 or a validation error would.
 */
function looksDropped(error?: string) {
  if (!error) return false;
  return /load failed|network|fetch|aborted|connection|timed out/i.test(error);
}

function message(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong.";
}

function toFormValues(a: GarmentAnalysis): ItemFormValues {
  return {
    name: a.name,
    category: a.category as Category,
    subcategory: a.subcategory ?? "",
    brand: a.brand ?? "",
    colors: a.colors,
    pattern: a.pattern,
    material: a.material ?? "",
    formality: a.formality,
    warmth: a.warmth,
    seasons: a.seasons as Season[],
    fit: a.fit ?? "",
    size: a.size ?? "",
    status: "owned",
    notes: "",
    styleDescription: a.styleDescription,
    // Never from the model: what a garment is FOR is hers to say. Until she
    // changes it, it is the app's Anytime and is not sent.
    wearType: DEFAULT_WEAR_TYPE,
    wearTypeChosen: false,
  };
}
