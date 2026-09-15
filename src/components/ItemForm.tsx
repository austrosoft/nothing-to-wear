"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  FITS,
  FORMALITY_LABELS,
  ITEM_STATUSES,
  PATTERNS,
  SEASONS,
  WARMTH_LABELS,
  type Category,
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

  const setColor = (i: number, next: Partial<ItemColor>) =>
    set(
      "colors",
      value.colors.map((c, j) => (j === i ? { ...c, ...next } : c)),
    );

  return (
    <div className="space-y-4">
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
        <div className="scroll-row py-0.5">
          {value.colors.map((color, i) => (
            <span
              key={i}
              className="inline-flex h-11 items-center gap-1 rounded-full border border-edge bg-surface pl-1.5 pr-1"
            >
              {/* The swatch is the colour picker: tapping it opens the system one. */}
              <span
                className="relative size-8 shrink-0 rounded-full ring-1 ring-black/10"
                style={{ backgroundColor: color.hex }}
              >
                <input
                  type="color"
                  value={color.hex}
                  aria-label={`Shade for ${color.name || "colour"}`}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                  onChange={(e) => setColor(i, { hex: e.target.value })}
                />
              </span>
              <input
                className="min-w-0 bg-transparent text-[15px] outline-none"
                style={{ width: `${Math.min(14, Math.max(5, color.name.length + 1))}ch` }}
                value={color.name}
                aria-label={`Name for colour ${i + 1}`}
                placeholder="colour"
                autoCapitalize="none"
                onChange={(e) => setColor(i, { name: e.target.value })}
              />
              <button
                type="button"
                className="flex size-9 shrink-0 items-center justify-center rounded-full text-[18px] leading-none text-muted active:bg-sunk"
                aria-label={`Remove ${color.name || "colour"}`}
                onClick={() => set("colors", value.colors.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </span>
          ))}
          <button
            type="button"
            className="chip tap"
            onClick={() =>
              set("colors", [...value.colors, { name: "", hex: "#808080" }].slice(0, 6))
            }
            disabled={value.colors.length >= 6}
          >
            + Colour
          </button>
        </div>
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
  const row = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = row.current;
    const chip = container?.querySelector<HTMLElement>('[data-on="true"]');
    if (!container || !chip) return;
    container.scrollLeft = chip.offsetLeft - (container.clientWidth - chip.offsetWidth) / 2;
  }, [value]);

  return (
    <div ref={row} className="scroll-row relative py-0.5">
      {CATEGORIES.map((c) => {
        const on = c === value;
        return (
          <button
            key={c}
            type="button"
            data-on={on}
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

/** Empty strings mean "not known" to the API, which wants null. */
export function toApiPayload(v: ItemFormValues) {
  const blank = (s: string) => (s.trim() ? s.trim() : null);
  return {
    name: v.name.trim(),
    category: v.category,
    subcategory: blank(v.subcategory),
    brand: blank(v.brand),
    // A half-typed colour has no name yet; the API rejects one, so drop it.
    colors: v.colors.filter((c) => c.name.trim()).map((c) => ({ name: c.name.trim(), hex: c.hex })),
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
    colors: item.colors,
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
