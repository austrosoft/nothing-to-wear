"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { imageUrl } from "@/lib/images/url";

/**
 * The photos on a garment: look at them, add one, take one off, read them again.
 *
 * "When I go open an existing thing. I should be able to retake pictures,
 * which causes the AI to retrigger... update pictures, you can remove
 * pictures, add new pictures, and there's a note there that says, hey, if you
 * do this, by the way, we will reprocess it, so any information might get
 * lost."
 *
 * THE WARNING NAMES THE COST INSTEAD OF WAVING AT IT. "Any information might
 * get lost" is the kind of warning people click through. `reviewed_via`
 * already knows whether a human endorsed these labels — `edited` and
 * `confirmed` are endorsements, `opened` and `dismissed` are not — so a
 * garment nobody has read gets a quiet line, and one she named gets told what
 * re-reading will take.
 *
 * RE-READING IS ITS OWN BUTTON. Adding or removing a photo does not trigger
 * it: each read is a paid call and it replaces words she may have typed, and
 * neither is a thing to do on her behalf because she tidied a picture.
 */
export default function PhotoManager({
  itemId,
  itemName,
  photos,
  endorsed,
  aiConfigured,
}: {
  itemId: string;
  itemName: string;
  photos: string[];
  /** She confirmed or edited these labels — so a re-read takes something. */
  endorsed: boolean;
  aiConfigured: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reread, setReread] = useState(false);

  async function send(url: string, method: string, body?: unknown) {
    setBusy(method + url);
    setError(null);
    try {
      const response = await fetch(url, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const payload = await response.json();
      if (!payload.ok) throw new Error(payload.error ?? `That did not work (${response.status})`);
      router.refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function addPhoto(files: FileList | null) {
    if (!files?.length) return;
    setBusy("upload");
    setError(null);
    try {
      const form = new FormData();
      form.append("files", files[0]);
      const upload = await fetch("/api/images", { method: "POST", body: form });
      const payload = await upload.json();
      if (!payload.ok) throw new Error(payload.error ?? "That photo could not be stored.");
      const [image] = payload.data as { id: string }[];
      await send(`/api/items/${itemId}/photos`, "POST", { imageId: image.id });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That photo could not be stored.");
      setBusy(null);
    }
  }

  const single = photos.length === 1;

  return (
    <section>
      {photos.length === 0 ? (
        <div className="card px-4 py-10 text-center text-[13px] text-muted">No photo</div>
      ) : (
        <div className={single ? "" : "scroll-row py-0.5"}>
          {photos.map((imageId, index) => (
            <figure
              key={imageId}
              className={`card cutout-bg relative overflow-hidden ${
                single ? "h-[260px] w-full" : "h-[240px] w-[78vw] max-w-[320px]"
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl(imageId, "detail")}
                alt={itemName}
                className="size-full object-contain p-2"
              />
              {index === 0 && photos.length > 1 && (
                <span className="absolute left-2 top-2 rounded-full bg-canvas/85 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted backdrop-blur">
                  Front
                </span>
              )}
              {/*
                The last photo keeps no Remove. A garment with no picture has
                nothing to show in the grid and nothing to re-read, and turning
                "remove" into "delete the whole piece" is helpfulness nobody
                asks for twice — that control is in the header and says so.
              */}
              {photos.length > 1 && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => {
                    if (!window.confirm("Remove this photo from this piece?")) return;
                    void send(`/api/items/${itemId}/photos`, "DELETE", { imageId });
                  }}
                  className="tap absolute bottom-2 right-2 min-h-11 rounded-full bg-canvas/90 px-3.5 text-[13px] font-medium text-danger backdrop-blur active:opacity-70"
                >
                  Remove
                </button>
              )}
            </figure>
          ))}
        </div>
      )}

      <div className="mt-2 flex gap-2">
        <label
          htmlFor="add-photo"
          className="btn-ghost flex flex-1 cursor-pointer items-center justify-center"
        >
          {busy === "upload" ? "Adding…" : "Add a photo"}
          <input
            id="add-photo"
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              void addPhoto(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        {aiConfigured && photos.length > 0 && (
          <button
            type="button"
            className="btn-ghost flex-1"
            disabled={busy !== null}
            onClick={() => setReread((open) => !open)}
          >
            Read again
          </button>
        )}
      </div>

      {reread && (
        <div className="card mt-2 p-3.5">
          <p className="text-[13px] leading-relaxed">
            {endorsed ? (
              <>
                You named this <strong>{itemName}</strong> and checked its details. Reading the
                photos again replaces what you wrote with what Claude sees now.
              </>
            ) : (
              <>Claude will read these photos again and rewrite the details from them.</>
            )}
          </p>
          <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
            It goes back on your list to check afterwards.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="btn-ghost flex-1"
              disabled={busy !== null}
              onClick={async () => {
                if (await send(`/api/items/${itemId}/reread`, "POST")) setReread(false);
              }}
            >
              {busy?.includes("reread") ? "Sending…" : "Read them again"}
            </button>
            <button type="button" className="btn-ghost flex-1" onClick={() => setReread(false)}>
              Keep what I have
            </button>
          </div>
        </div>
      )}

      {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
    </section>
  );
}
