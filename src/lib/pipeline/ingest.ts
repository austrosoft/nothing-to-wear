import { saveImage, ACCEPTED_MIME } from "@/lib/storage/images";
import type { ImageRow } from "@/lib/db/schema";

export interface IngestResult {
  image: ImageRow;
  /**
   * Always false now. Kept so callers and the API response shape do not change
   * while the cutout moves to a background pass.
   */
  hasCutout: boolean;
}

/**
 * Capture: store the upload and derive the renditions. Nothing else.
 *
 * The cutout used to run here and took 3-4.5s per photo, which made every
 * capture wait on it — unacceptable when the point is to photograph a whole
 * wardrobe in one sitting. It now happens off this path, against the retained
 * original, and appears when it is ready.
 */
export async function ingestPhoto(buffer: Buffer, mimeType: string): Promise<IngestResult> {
  if (!ACCEPTED_MIME.has(mimeType)) {
    throw new Error(`Unsupported image type: ${mimeType}`);
  }
  const image = await saveImage(buffer, mimeType);
  return { image, hasCutout: false };
}
