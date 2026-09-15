"use client";

import { useState } from "react";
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

interface Props {
  value: ItemFormValues;
  onChange: (next: ItemFormValues) => void;
  /** Rendered under the form — usually the save/cancel buttons. */
  children?: React.ReactNode;
}

export default function ItemForm({ value, onChange, children }: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const set = <K extends keyof ItemFormValues>(key: K, next: ItemFormValues[K]) =>
    onChange({ ...value, [key]: next });

  const toggleSeason = (season: Season) =>
    set(
      "seasons",
      value.seasons.includes(season)
        ? value.seasons.filter((s) => s !== season)
        : [...value.seasons, season],
    );

  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor="name">
          Name
        </label>
        <input
          id="name"
          className="field"
          value={value.name}
          onChange={(e) => set("name", e.target.value)}
          placeholder="Navy linen button-down"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="category">
            Category
          </label>
          <select
            id="category"
            className="field"
            value={value.category}
            onChange={(e) => set("category", e.target.value as Category)}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="subcategory">
            Type
          </label>
          <input
            id="subcategory"
            className="field"
            value={value.subcategory}
            onChange={(e) => set("subcategory", e.target.value)}
            placeholder="oxford shirt"
          />
        </div>
      </div>

      {value.colors.length > 0 && (
        <div>
          <span className="label">Colours</span>
          <div className="flex flex-wrap gap-2">
            {value.colors.map((color, i) => (
              <span
                key={`${color.hex}-${i}`}
                className="inline-flex items-center gap-2 rounded-full border border-edge bg-sunk py-1 pl-1 pr-2 text-sm"
              >
                <span
                  className="size-6 rounded-full border border-edge"
                  style={{ backgroundColor: color.hex }}
                  aria-hidden
                />
                <input
                  className="w-24 bg-transparent outline-none"
                  value={color.name}
                  aria-label={`Name for ${color.hex}`}
                  onChange={(e) => {
                    const next = [...value.colors];
                    next[i] = { ...color, name: e.target.value };
                    set("colors", next);
                  }}
                />
                <button
                  type="button"
                  className="text-muted hover:text-danger"
                  aria-label={`Remove ${color.name}`}
                  onClick={() => set("colors", value.colors.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      <div>
        <span className="label">Seasons</span>
        <div className="flex flex-wrap gap-2">
          {SEASONS.map((season) => {
            const active = value.seasons.includes(season);
            return (
              <button
                key={season}
                type="button"
                onClick={() => toggleSeason(season)}
                aria-pressed={active}
                className={`rounded-full border px-3 py-1 text-sm capitalize transition-colors ${
                  active
                    ? "border-accent bg-accent text-accent-ink"
                    : "border-edge bg-surface text-muted hover:bg-sunk"
                }`}
              >
                {season}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Slider
          label="Formality"
          value={value.formality}
          hint={FORMALITY_LABELS[value.formality]}
          onChange={(n) => set("formality", n)}
        />
        <Slider
          label="Warmth"
          value={value.warmth}
          hint={WARMTH_LABELS[value.warmth]}
          onChange={(n) => set("warmth", n)}
        />
      </div>

      <div>
        <label className="label" htmlFor="styleDescription">
          How it styles
          <span className="ml-2 normal-case tracking-normal opacity-70">
            — this is what the stylist reads
          </span>
        </label>
        <textarea
          id="styleDescription"
          className="field min-h-24 resize-y"
          value={value.styleDescription}
          onChange={(e) => set("styleDescription", e.target.value)}
        />
      </div>

      <button
        type="button"
        className="text-sm font-medium text-muted hover:text-ink"
        onClick={() => setShowAdvanced((v) => !v)}
      >
        {showAdvanced ? "Fewer details" : "More details"}
      </button>

      {showAdvanced && (
        <div className="grid grid-cols-2 gap-3">
          <Text label="Brand" value={value.brand} onChange={(v) => set("brand", v)} />
          <Text label="Material" value={value.material} onChange={(v) => set("material", v)} />
          <Text label="Size" value={value.size} onChange={(v) => set("size", v)} />
          <Select
            label="Pattern"
            value={value.pattern}
            options={[...PATTERNS]}
            onChange={(v) => set("pattern", v)}
          />
          <Select
            label="Fit"
            value={value.fit}
            options={["", ...FITS]}
            onChange={(v) => set("fit", v)}
          />
          <Select
            label="Status"
            value={value.status}
            options={[...ITEM_STATUSES]}
            onChange={(v) => set("status", v)}
          />
          <div className="col-span-2">
            <label className="label" htmlFor="notes">
              Notes
            </label>
            <textarea
              id="notes"
              className="field min-h-16 resize-y"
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

function Slider({
  label,
  value,
  hint,
  onChange,
}: {
  label: string;
  value: number;
  hint: string;
  onChange: (n: number) => void;
}) {
  return (
    <div>
      <span className="label">
        {label} <span className="normal-case tracking-normal opacity-70">— {hint}</span>
      </span>
      <input
        type="range"
        min={1}
        max={5}
        step={1}
        value={value}
        aria-label={label}
        className="w-full accent-[var(--accent)]"
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

function Text({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="label" htmlFor={label}>
        {label}
      </label>
      <input id={label} className="field" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="label" htmlFor={label}>
        {label}
      </label>
      <select
        id={label}
        className="field"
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
    colors: v.colors,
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
