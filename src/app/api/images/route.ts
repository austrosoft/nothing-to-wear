import { z } from "zod";
import { fail, handleError, ok } from "@/lib/api";
import { ingestPhoto } from "@/lib/pipeline/ingest";
import { currentAccountId } from "@/lib/accounts";

export const runtime = "nodejs";
/** Phone photos are large; allow a generous window for a batch upload. */
export const maxDuration = 120;

const MAX_BYTES = 25 * 1024 * 1024;
/** Five photos a garment; a batch of four garments is plenty for one request. */
const MAX_FILES = 20;

/** Accepts one or more photos under the `files` field of a multipart form. */
export async function POST(request: Request) {
  try {
    /*
     * The session FIRST (sec-02). Middleware only checks that a cookie exists,
     * so a made-up one got past it, and this route then buffered every upload
     * into memory before ingestPhoto() asked who was sending them. A 401 now
     * costs the server nothing.
     */
    await currentAccountId();
    const form = await request.formData();
    const files = form.getAll("files").filter((f): f is File => f instanceof File);

    if (!files.length) return fail("No files uploaded — send them as `files`.", 422);
    if (files.length > MAX_FILES) {
      return fail(`Up to ${MAX_FILES} photos at a time.`, 413);
    }

    const results = [];
    for (const file of files) {
      if (file.size > MAX_BYTES) {
        return fail(`${file.name} is larger than 25MB.`, 413);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const result = await ingestPhoto(buffer, file.type);
      results.push({
        id: result.image.id,
        width: result.image.width,
        height: result.image.height,
        hasCutout: result.hasCutout,
      });
    }

    return ok(results, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

export const UploadResultSchema = z.object({
  id: z.string(),
  width: z.number(),
  height: z.number(),
  hasCutout: z.boolean(),
});
