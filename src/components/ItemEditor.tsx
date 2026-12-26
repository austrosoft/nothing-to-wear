"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import ItemForm, { itemToFormValues, toApiPayload, type ItemFormValues } from "./ItemForm";
import CategoryNotice from "./CategoryNotice";
import StickyAction from "./StickyAction";
import { categoryHasFit } from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";

export default function ItemEditor({ item }: { item: Item }) {
  const router = useRouter();
  const [values, setValues] = useState<ItemFormValues>(itemToFormValues(item));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // Saving is the user confirming the AI's guesses, so the review flag clears.
        body: JSON.stringify({ ...toApiPayload(values), aiGenerated: 0 }),
      });
      const payload = await response.json();
      if (!payload.ok) throw new Error(payload.error);
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    {/* Here and not in the page: an answer has to move the form's own category
        too, or the next Save would put the old one straight back. */}
    <div className="mb-4 empty:hidden">
      <CategoryNotice
        item={item}
        onSettled={(category) => {
          setValues((v) => ({ ...v, category, fit: categoryHasFit(category) ? v.fit : "" }));
          router.refresh();
        }}
      />
    </div>
    <ItemForm
      value={values}
      onChange={(next) => {
        setValues(next);
        setSaved(false);
      }}
    >
      {error && (
        <p className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-[13px] text-danger">{error}</p>
      )}
      {/* Rides above the tab bar the whole way down the form. */}
      <StickyAction>
        <button
          className="btn-block shadow-lg"
          disabled={saving || !values.name.trim()}
          onClick={save}
        >
          {saving ? "Saving…" : saved ? "Saved ✓" : "Save changes"}
        </button>
      </StickyAction>
    </ItemForm>
    </>
  );
}
