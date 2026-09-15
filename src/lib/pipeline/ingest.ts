import { saveImage, writeVariant, ACCEPTED_MIME } from "@/lib/storage/images";
import { cutout } from "@/lib/vision/cutout";
import type { ImageRow } from "@/lib/db/schema";

export interface IngestResult {
  image: ImageRow;
  /** True when a clean cutout was produced and stored. */
  hasCutout: boolean;
  /** Fraction of the frame the cutout removed, when one was made. */
  cutoutCoverage?: number;
}

/**
 * The "capture → clean up" half of the pipeline: store the photo, then try to
 * lift the garment off its background. A failed or implausible cut is not an
 * error — callers simply fall back to the original photo.
 */
export async function ingestPhoto(
  buffer: Buffer,
  mimeType: string,
): Promise<IngestResult> {
  if (!ACCEPTED_MIME.has(mimeType)) {
    throw new Error(`Unsupported image type: ${mimeType}`);
  }

  const image = await saveImage(buffer, mimeType);

  const cut = await cutout(buffer);
  if (!cut) return { image, hasCutout: false };

  await writeVariant(image.id, "cutout", cut.png);
  return { image, hasCutout: true, cutoutCoverage: cut.coverage };
}
