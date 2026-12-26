"use client";

import LongText, { ShortText } from "./LongText";
import SegmentedChoice from "./SegmentedChoice";

import { useEffect, useId, useRef, useState } from "react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  COLORS,
  categoryAsksWarmth,
  categoryHasFit,
  dedupeColors,
  FIT_LABELS,
  fitOptions,
  FORMALITY_LABELS,
  isLightColor,
  ITEM_STATUSES,
  normalizeColorName,
  PATTERNS,
  SEASONS,
  WARMTH_LABELS,
  WARMTH_STEPS,
  DEFAULT_WEAR_TYPE,
  WEAR_TYPE_LABELS,
  type Category,
  type ColorName,
  type Season,
  type WearType,
} from "@/lib/taxonomy";
import type { Item, ItemColor } from "@/lib/items/repo";

export interface ItemFormValues {
  name: string;
  category: Category;
  subcategory: string;
  brand: string;
  colors: ItemColor[];
  pattern: string;
  material: string;
  formality: number;
  warmth: number;
  seasons: Season[];
  fit: string;
  size: string;
  status: string;
  notes: string;
  styleDescription: string;
  /** What it is FOR. Anytime unless she changed it — see migration 019. */
  wearType: WearType;
  /**
   * Whether SHE chose `wearType`, or it is still the app's default. Only a
   * chosen value is sent, which is what lets the server mark it hers.
   */
  wearTypeChosen: boolean;
}

export const EMPTY_ITEM: ItemFormValues = {
  name: "",
  category: "top",
  subcategory: "",
  brand: "",
  colors: [],
  pattern: "solid",
  material: "",
  formality: 2,
  warmth: 3,
  seasons: [],
  fit: "",
  size: "",
  status: "owned",
  notes: "",
  styleDescription: "",
  wearType: DEFAULT_WEAR_TYPE,
  wearTypeChosen: false,
};

/**
 * Five discrete values read better as five thumb-sized segments than as a
 * 4px range track you have to drag precisely. The taxonomy label is the hint;
 * these are the short forms that fit a fifth of a 430px screen.
 */
const FORMALITY_STEPS = ["Lounge", "Casual", "Smart", "Dressy", "Formal"];
/** A spectrum, so Anytime — "both" — sits between the two restrictions. */
const WORN_FOR_ORDER = ["work", "anytime", "non_work"] as const satisfies readonly WearType[];
// WARMTH_STEPS is imported, not written here. A second hand-written list in a
// component is exactly how the warmth labels diverged from the taxonomy's.

interface Props {
  value: ItemFormValues;
  onChange: (next: ItemFormValues) => void;
  /**
   * `quick` keeps only the four things worth checking when you are labelling a
   * whole wardrobe — name, category, colours, seasons — and folds the rest
   * away. `full` also shows formality, warmth and the stylist prose.
   */
  mode?: "full" | "quick";
  /** Rendered under the form — usually the save button. */
  children?: React.ReactNode;
}

export default function ItemForm({ value, onChange, mode = "full", children }: Props) {
  // Several of these can be on screen at once on /add, so ids must be unique
  // per instance or every label points at the first draft's input.
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const [showMore, setShowMore] = useState(false);
  const quick = mode === "quick";

  const set = <K extends keyof ItemFormValues>(key: K, next: ItemFormValues[K]) =>
    onChange({ ...value, [key]: next });

  const toggleSeason = (season: Season) =>
    set(
      "seasons",
      value.seasons.includes(season)
        ? value.seasons.filter((s) => s !== season)
        : [...value.seasons, season],
    );

  /*
   * There is deliberately no Enter/Escape handler here any more.
   *
   * It existed because iOS paints a Done key on every text input and nothing
   * was listening, so pressing it left the keyboard up over the form. There are
   * now no text inputs in this form at all — every one of them opens on its own
   * screen, which owns its own Enter and Escape — so a handler here would be
   * code kept alive for a case that cannot occur.
   */
  return (
    <div className="space-y-4">
      <ShortText
        id={id("name")}
        label="Name"
        value={value.name}
        placeholder="Navy linen button-down"
        onChange={(v) => set("name", v)}
      />

      {/*
        What it is FOR, under Name and above Category — it was below Seasons,
        1.3 screens down: "I found it much lower in the selection". The
        Formality control's style, because three options are shown rather than
        hidden in a menu, and chips there were the bug: a fourth wall of pills
        on a form with 13 + 20 + 4. Ordered as a spectrum, so "both" sits in
        the middle. Not for work is preselected (022) and there is no
        tap-to-clear: every garment has one.
      */}
      <div>
        <span className="label">
          Worn for
          {value.wearType !== DEFAULT_WEAR_TYPE && (
            <span className="normal-case tracking-normal opacity-70"> — the stylist&apos;s For reads this</span>
          )}
        </span>
        <SegmentedChoice
          label="Worn for"
          testId="worn-for"
          options={WORN_FOR_ORDER.map((w) => ({ value: w, label: WEAR_TYPE_LABELS[w] }))}
          value={value.wearType}
          onChange={(w) => onChange({ ...value, wearType: w, wearTypeChosen: true })}
        />
      </div>

      <div>
        <span className="label">Category</span>
        {/*
          Moving a garment to a category with no fit CLEARS the fit rather than
          keeping it out of sight. The control disappears, so a value left
          behind is one nothing on the screen can show or correct — and it
          would still reach the stylist's catalogue line.
        */}
        <CategoryRow
          value={value.category}
          onChange={(c) => {
            set("category", c);
            if (!categoryHasFit(c) && value.fit) set("fit", "");
          }}
        />
      </div>

      <div>
        <span className="label">Colours</span>
        <ColorGrid value={value.colors} onChange={(next) => set("colors", next)} />
      </div>

      <div>
        <span className="label">Seasons</span>
        <div className="scroll-row py-0.5">
          {SEASONS.map((season) => {
            const on = value.seasons.includes(season);
            return (
              <button
                key={season}
                type="button"
                aria-pressed={on}
                onClick={() => toggleSeason(season)}
                className={`chip tap capitalize ${on ? "chip-on" : ""}`}
              >
                {season}
              </button>
            );
          })}
        </div>
      </div>

      {/*
        `quick` folds both scales away, and that is NOT why warmth felt missing.
        Since capture-first a photo goes straight to `saved`, so this form only
        renders on the quick path when /api/capture itself failed. The screen
        warmth is actually set on is /closet/[id], which is `full` — where it
        has always been here, in the main flow, above the fold.
      */}
      {!quick && <Scales value={value} set={set} />}

      {!quick && (
        <>
          <MyNotes id={id("notes")} value={value.notes} onChange={(v) => set("notes", v)} />
          <LongText
            id={id("style")}
            label="How it styles"
            hint="— the stylist reads this"
            value={value.styleDescription}
            placeholder="Pairs with… the mood it carries…"
            onChange={(v) => set("styleDescription", v)}
          />
        </>
      )}

      <button
        type="button"
        aria-expanded={showMore}
        className="tap flex w-full items-center justify-between rounded-xl border border-edge bg-surface px-3.5 text-[14px] font-medium text-muted active:bg-sunk"
        onClick={() => setShowMore((v) => !v)}
      >
        {showMore ? "Fewer details" : "More details"}
        <svg
          viewBox="0 0 24 24"
          className={`size-4 transition-transform ${showMore ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {showMore && (
        <div className="space-y-4">
          {quick && <Scales value={value} set={set} />}

          {quick && <MyNotes id={id("notes")} value={value.notes} onChange={(v) => set("notes", v)} />}

          {quick && (
            <LongText
              id={id("style")}
              label="How it styles"
              value={value.styleDescription}
              onChange={(v) => set("styleDescription", v)}
            />
          )}

          {/* Same screen as the prose fields. A rule with exceptions is a rule
              nobody can predict, and these are the ones typed while standing in
              front of a wardrobe with the keyboard up. */}
          <ShortText
            id={id("sub")}
            label="Type"
            value={value.subcategory}
            placeholder="oxford shirt"
            autoCapitalize="none"
            onChange={(v) => set("subcategory", v)}
          />
          <ShortText
            id={id("brand")}
            label="Brand"
            value={value.brand}
            autoCapitalize="words"
            onChange={(v) => set("brand", v)}
          />
          <ShortText
            id={id("material")}
            label="Material"
            value={value.material}
            placeholder="cotton, wool blend"
            autoCapitalize="none"
            onChange={(v) => set("material", v)}
          />
          <ShortText
            id={id("size")}
            label="Size"
            value={value.size}
            autoCapitalize="none"
            onChange={(v) => set("size", v)}
          />
          <Select
            id={id("pattern")}
            label="Pattern"
            value={value.pattern}
            options={[...PATTERNS]}
            onChange={(v) => set("pattern", v)}
          />
          {/*
            NO FIT CONTROL AT ALL on shoes, bags, jewelry, accessories and
            underwear — the form has been asking for the cut of a necklace.
            That is half the value of making fit per-category.

            The options carry the garment's CURRENT value even when the
            category no longer offers it, or narrowing a vocabulary would blank
            a fit somebody already chose. See `fitOptions`.
          */}
          {categoryHasFit(value.category) && (
            <Select
              id={id("fit")}
              label="Fit"
              value={value.fit}
              options={["", ...fitOptions(value.category, value.fit)]}
              labels={FIT_LABELS}
              onChange={(v) => set("fit", v)}
            />
          )}
          <Select
            id={id("status")}
            label="Status"
            value={value.status}
            options={[...ITEM_STATUSES]}
            onChange={(v) => set("status", v)}
          />
        </div>
      )}

      {/* Scroll clearance: the save button is sticky and floats over the form,
          and without this the NAME field can sit permanently underneath it. */}
      <div className="pb-14" />

      {children}
    </div>
  );
}

/**
 * Her words about a garment, where she can see them, and read by the stylist.
 *
 * item-notes-01. "Notes" sat at the bottom of "More details", and nothing sent
 * it to either stylist, so a note like "very expensive, only for special
 * occasions" was typed into a field that influenced nothing: the `style_for`
 * trap again. Dominik: "we should bring it up and add 'my notes' where user
 * can add any details".
 *
 * It sits directly ABOVE "How it styles" because the two are a pair: hers
 * first, the catalogued description after. The model never writes this field,
 * so everything in it is hers, and `serialiseItem` labels it that way.
 *
 * ONE example, prefixed "e.g.". A second example in the note's own voice reads
 * as a note already written (the wear-log lesson).
 */
function MyNotes({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <LongText
      id={id}
      label="My notes"
      hint="— the stylist reads this"
      value={value}
      placeholder="e.g. Expensive, save it for special occasions"
      onChange={onChange}
    />
  );
}

interface ScaleProps {
  value: ItemFormValues;
  set: <K extends keyof ItemFormValues>(key: K, next: ItemFormValues[K]) => void;
}

function Scales({ value, set }: ScaleProps) {
  return (
    <>
      <Segmented
        label="Formality"
        hint={FORMALITY_LABELS[value.formality]}
        steps={FORMALITY_STEPS}
        value={value.formality}
        onChange={(n) => set("formality", n)}
      />
      {/*
        "Jeans get warmth that doesn't make sense." Ultra/Light/Mid/Heavy/
        Thermal is a knit-weight scale and it reads as nonsense on denim, on
        shoes and on a handbag — the fit-on-a-necklace bug one field over.

        Hiding it CLEARS NOTHING and does not stop the vision pass reading it:
        `warmth` is NOT NULL DEFAULT 3, so a garment nobody asks about still
        arrives carrying a 3 that the stylist reads as a real answer. A value
        read off the photo is better than a column default, and bottoms carry
        real warmth signal — shorts against lined winter jeans is the
        distinction "it is cold outside" turns on.
      */}
      {/*
        The hint is the FULL word and the buttons are the short one — "Heavy"
        under the thumb, "Heavyweight" spelled out beneath it. Five full words
        do not fit a fifth of 430px each, and an abbreviation nothing expands is
        a worse label than a missing one. Both come off `WARMTH_SCALE`, so they
        cannot drift apart the way the two hand-written lists did.
      */}
      {categoryAsksWarmth(value.category) && (
        <Segmented
          label="Warmth"
          hint={WARMTH_LABELS[value.warmth]}
          steps={WARMTH_STEPS}
          value={value.warmth}
          onChange={(n) => set("warmth", n)}
        />
      )}
    </>
  );
}

/** What the API stores and the closet card has room to show. */
const MAX_COLORS = 6;

/**
 * The whole colour vocabulary, wrapped into a grid, every entry on screen.
 *
 * Deliberately not a `.scroll-row`: that row grew with the colours on the item
 * and pushed its own "+ Colour" button off the right edge — measured 84px past
 * the viewport with two colours present — so adding a third required
 * discovering that the row scrolled sideways. A closed vocabulary has a fixed
 * height instead of a growing width, so nothing can ever be off-screen.
 *
 * Tapping toggles, and that is the entire interaction. No add button, no ×, no
 * system colour picker: typing and hitting a small × are the two worst things
 * to ask of a thumb, and neither is needed once the list is closed.
 *
 * The circle shows the vocabulary's canonical hex. The hex kept on the item is
 * the one `palette.ts` measured from the garment's own pixels, which is what
 * search and the outfit board want — the user picks the bucket, the data keeps
 * the truth.
 */
export function ColorGrid({
  value,
  onChange,
}: {
  value: ItemColor[];
  onChange: (next: ItemColor[]) => void;
}) {
  // Deselecting must not destroy the measured shade: a mis-tap would silently
  // replace it with the vocabulary's stand-in on the way back in.
  const measured = useRef(new Map<string, string>());
  useEffect(() => {
    for (const color of value) measured.current.set(color.name, color.hex);
  }, [value]);

  const selected = new Set(value.map((c) => c.name));
  const atCap = value.length >= MAX_COLORS;

  const toggle = (name: ColorName, canonicalHex: string) => {
    if (selected.has(name)) {
      onChange(value.filter((c) => c.name !== name));
    } else if (!atCap) {
      onChange([...value, { name, hex: measured.current.get(name) ?? canonicalHex }]);
    }
  };

  return (
    <div className="grid grid-cols-5 gap-x-1 gap-y-1">
      {COLORS.map((entry) => {
        const on = selected.has(entry.name);
        const muted = !on && atCap;
        return (
          <button
            key={entry.name}
            type="button"
            aria-pressed={on}
            disabled={muted}
            title={muted ? "Six colours is the limit — deselect one first" : undefined}
            onClick={() => toggle(entry.name, entry.hex)}
            className={`tap flex w-full flex-col items-center gap-1 rounded-xl py-1
                        ${muted ? "opacity-35" : "active:bg-sunk"}`}
          >
            <span
              className={`flex size-11 shrink-0 items-center justify-center rounded-full
                          ${on ? "ring-2 ring-accent" : ""}`}
            >
              <span
                className="flex size-10 items-center justify-center rounded-full border border-edge"
                style={{ background: entry.swatch ?? entry.hex }}
              >
                {on && (
                  <svg
                    viewBox="0 0 24 24"
                    className={`size-5 ${isLightColor(entry.hex) ? "text-black/75" : "text-white"}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="m5 13 4 4 10-10" />
                  </svg>
                )}
              </span>
            </span>
            <span
              className={`w-full truncate text-center text-[11px] leading-tight
                          ${on ? "font-semibold text-ink" : "text-muted"}`}
            >
              {entry.name}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Thirteen categories will not fit across 430px, so they scroll — and the
 * chosen one is pulled into view rather than left off the right edge.
 * scrollLeft is set by hand: scrollIntoView() would also scroll the page.
 */
function CategoryRow({
  value,
  onChange,
}: {
  value: Category;
  onChange: (c: Category) => void;
}) {
  /*
   * Wraps, it does not scroll.
   *
   * As a `.scroll-row` at 430px this showed Tops, Bottoms, Dresses and
   * Outerwear — and cut Shoes off at the right edge, with nine of the thirteen
   * categories invisible. Reported as "shoes are missing"; they were there, a
   * sideways drag away, which is the same thing as missing. A closed
   * vocabulary the user must choose one of has to be visible in full; scrolling
   * is for filters and navigation, where the first few are the common ones and
   * the rest are a bonus.
   *
   * Costs two extra rows of height and is worth it.
   */
  return (
    <div className="flex flex-wrap gap-2 py-0.5">
      {CATEGORIES.map((c) => {
        const on = c === value;
        return (
          <button
            key={c}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(c)}
            className={`chip tap ${on ? "chip-on" : ""}`}
          >
            {CATEGORY_LABELS[c]}
          </button>
        );
      })}
    </div>
  );
}

function Segmented({
  label,
  hint,
  steps,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  steps: string[];
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <div>
      <span className="label">
        {label} <span className="normal-case tracking-normal opacity-70">— {hint}</span>
      </span>
      <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-2xl bg-sunk p-1">
        {steps.map((step, i) => {
          const n = i + 1;
          const on = value === n;
          return (
            <button
              key={step}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${label} ${n} of 5`}
              onClick={() => onChange(n)}
              className={`min-h-11 min-w-0 flex-1 rounded-xl px-0.5 text-[12px] font-medium transition-colors ${
                on ? "bg-accent text-accent-ink" : "text-muted active:bg-surface"
              }`}
            >
              {step}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Select({
  id,
  label,
  value,
  options,
  labels,
  hint,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: readonly string[];
  /** Display-only overrides. The stored value never changes. When given they
   *  are written as they should read, so nothing re-capitalises them. */
  labels?: Partial<Record<string, string>>;
  /** Beside the label, in the Formality/Warmth pattern. */
  hint?: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
        {hint && <span className="normal-case tracking-normal opacity-70"> — {hint}</span>}
      </label>
      <select
        id={id}
        className={`field ${labels ? "" : "capitalize"}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {labels?.[o] ?? (o || "—")}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Colours onto the vocabulary, keeping each one's measured hex. Items
 * catalogued before the vocabulary existed carry prose names — "near-black
 * navy" — and this is what lands them on a real swatch instead of dropping
 * them from the form. Repeats collapse: two photos of one garment can both
 * report navy.
 */
function toVocabulary(colors: ItemColor[]): ItemColor[] {
  return dedupeColors(
    colors
      .filter((c) => c.name.trim() || c.hex)
      .map((c) => ({ name: normalizeColorName(c.name, c.hex), hex: c.hex })),
  ).slice(0, MAX_COLORS);
}

/** Empty strings mean "not known" to the API, which wants null. */
export function toApiPayload(v: ItemFormValues) {
  const blank = (s: string) => (s.trim() ? s.trim() : null);
  return {
    name: v.name.trim(),
    category: v.category,
    subcategory: blank(v.subcategory),
    brand: blank(v.brand),
    colors: toVocabulary(v.colors),
    pattern: blank(v.pattern),
    material: blank(v.material),
    formality: v.formality,
    warmth: v.warmth,
    seasons: v.seasons,
    fit: blank(v.fit),
    size: blank(v.size),
    status: v.status,
    notes: blank(v.notes),
    styleDescription: blank(v.styleDescription),
    // Omitted until she changes it: its presence is what marks it hers.
    wearType: v.wearTypeChosen ? v.wearType : undefined,
  };
}

/** Stored item -> form state. */
export function itemToFormValues(item: Item): ItemFormValues {
  return {
    name: item.name,
    category: item.category as Category,
    subcategory: item.subcategory ?? "",
    brand: item.brand ?? "",
    colors: toVocabulary(item.colors),
    pattern: item.pattern ?? "solid",
    material: item.material ?? "",
    formality: item.formality,
    warmth: item.warmth,
    seasons: item.seasons,
    fit: item.fit ?? "",
    size: item.size ?? "",
    status: item.status,
    notes: item.notes ?? "",
    styleDescription: item.styleDescription ?? "",
    wearType: (item.wearType ?? DEFAULT_WEAR_TYPE) as WearType,
    wearTypeChosen: item.wearTypeSource === "her",
  };
}
