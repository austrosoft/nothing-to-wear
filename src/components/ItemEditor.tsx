"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import ItemForm, { itemToFormValues, toApiPayload, type ItemFormValues } from "./ItemForm";
import type { Item } from "@/lib/items/repo";

export default function ItemEditor({ item }: { item: Item }) {
  const router = useRouter();
  const [values, setValues] = useState<ItemFormValues>(itemToFormValues(item));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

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
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true);
    try {
      await fetch(`/api/items/${item.id}`, { method: "DELETE" });
      router.push("/closet");
      router.refresh();
    } catch {
      setError("Could not delete this piece.");
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <ItemForm value={values} onChange={setValues}>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button className="btn-primary" disabled={saving || !values.name.trim()} onClick={save}>
            {saving ? "Saving…" : "Save changes"}
          </button>

          {confirmingDelete ? (
            <>
              <span className="text-sm text-muted">Delete this piece?</span>
              <button className="btn-ghost text-danger" onClick={remove} disabled={saving}>
                Yes, delete
              </button>
              <button className="btn-ghost" onClick={() => setConfirmingDelete(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button
              className="btn-ghost ml-auto text-muted"
              onClick={() => setConfirmingDelete(true)}
            >
              Delete
            </button>
          )}
        </div>
      </ItemForm>
    </div>
  );
}
