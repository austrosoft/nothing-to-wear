"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  COLORS,
  dedupeColors,
  FITS,
  FORMALITY_LABELS,
  isLightColor,
  ITEM_STATUSES,
  normalizeColorName,
  PATTERNS,
  SEASONS,
  WARMTH_LABELS,
  type Category,
  type ColorName,
  type Season,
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
};

/**
 * Five discrete values read better as five thumb-sized segments than as a
 * 4px range track you have to drag precisely. The taxonomy label is the hint;
 * these are the short forms that fit a fifth of a 430px screen.
 */
const FORMALITY_STEPS = ["Lounge", "Casual", "Smart", "Dressy", "Formal"];
const WARMTH_STEPS = ["Airy", "Light", "Mid", "Warm", "Heavy"];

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

  /**
   * Enter and Escape on a phone keyboard.
   *
   * Every text field here already carries enterKeyHint="done", so iOS paints a
   * Done key — and nothing was listening for it, so pressing it did nothing and
   * the keyboard stayed up over whatever you were trying to read next. Blurring
   * is what actually lowers it.
   *
   * One handler on the wrapper rather than a prop on every field, because
   * keydown bubbles and the alternative is remembering to wire this up on each
   * input somebody adds later — which is exactly how it came to be missing.
   *
   * Enter is deliberately ignored inside a textarea: styleDescription is prose,
   * and there a return means a new line, not "I am finished". Escape lowers the
   * keyboard without reverting anything — undo is a different feature, and
   * silently discarding what someone just typed is a worse bug than the one
   * being fixed.
   */
  const dismissOnDone = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const tag = target.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA") return;
    if (e.key === "Escape" || (e.key === "Enter" && tag === "INPUT")) {
      e.preventDefault();
      target.blur();
    }
  };

  return (
    <div className="space-y-4" onKeyDown={dismissOnDone}>
      <div>
        <label className="label" htmlFor={id("name")}>
          Name
        </label>
        <input
          id={id("name")}
          className="field"
          value={value.name}
          enterKeyHint="done"
          autoCapitalize="sentences"
          onChange={(e) => set("name", e.target.value)}
          placeholder="Navy linen button-down"
        />
      </div>

      <div>
        <span className="label">Category</span>
        <CategoryRow value={value.category} onChange={(c) => set("category", c)} />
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

      {!quick && <Scales value={value} set={set} />}

      {!quick && (
        <div>
          <label className="label" htmlFor={id("style")}>
            How it styles
            <span className="ml-1.5 normal-case tracking-normal opacity-70">
              — the stylist reads this
            </span>
          </label>
          <textarea
            id={id("style")}
            className="field min-h-24 resize-y text-[15px]"
            value={value.styleDescription}
            onChange={(e) => set("styleDescription", e.target.value)}
            placeholder="Pairs with… the mood it carries…"
          />
        </div>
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

          {quick && (
            <div>
              <label className="label" htmlFor={id("style")}>
                How it styles
              </label>
              <textarea
                id={id("style")}
                className="field min-h-20 resize-y text-[15px]"
                value={value.styleDescription}
                onChange={(e) => set("styleDescription", e.target.value)}
              />
            </div>
          )}

          <Text
            id={id("sub")}
            label="Type"
            value={value.subcategory}
            placeholder="oxford shirt"
            onChange={(v) => set("subcategory", v)}
          />
          <Text id={id("brand")} label="Brand" value={value.brand} onChange={(v) => set("brand", v)} />
          <Text
            id={id("material")}
            label="Material"
            value={value.material}
            placeholder="cotton, wool blend"
            onChange={(v) => set("material", v)}
          />
          <Text id={id("size")} label="Size" value={value.size} onChange={(v) => set("size", v)} />
          <Select
            id={id("pattern")}
            label="Pattern"
            value={value.pattern}
            options={[...PATTERNS]}
            onChange={(v) => set("pattern", v)}
          />
          <Select
            id={id("fit")}
            label="Fit"
            value={value.fit}
            options={["", ...FITS]}
            onChange={(v) => set("fit", v)}
          />
          <Select
            id={id("status")}
            label="Status"
            value={value.status}
            options={[...ITEM_STATUSES]}
            onChange={(v) => set("status", v)}
          />
          <div>
            <label className="label" htmlFor={id("notes")}>
              Notes
            </label>
            <textarea
              id={id("notes")}
              className="field min-h-20 resize-y text-[15px]"
              value={value.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </div>
        </div>
      )}

      {/* Scroll clearance: the save button is sticky and floats over the form,
          and without this the NAME field can sit permanently underneath it. */}
      <div className="pb-14" />

      {children}
    </div>
  );
}

function Scales({
  value,
  set,
}: {
  value: ItemFormValues;
  set: <K extends keyof ItemFormValues>(key: K, next: ItemFormValues[K]) => void;
}) {
  return (
    <>
      <Segmented
        label="Formality"
        hint={FORMALITY_LABELS[value.formality]}
        steps={FORMALITY_STEPS}
        value={value.formality}
        onChange={(n) => set("formality", n)}
      />
      <Segmented
        label="Warmth"
        hint={WARMTH_LABELS[value.warmth]}
        steps={WARMTH_STEPS}
        value={value.warmth}
        onChange={(n) => set("warmth", n)}
      />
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
function ColorGrid({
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

function Text({
  id,
  label,
  value,
  placeholder,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="field"
        value={value}
        placeholder={placeholder}
        autoCapitalize="none"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function Select({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="field capitalize"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o || "—"}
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
  };
}
