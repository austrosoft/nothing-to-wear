/**
 * Client-safe: what a phone photo of a PERSON becomes before it leaves the
 * phone (try-on). 2048 on the long edge, the size the server sends to the
 * image model (preview-01 raised it from 1600/1024 — a small face in a
 * head-to-toe photo needs the pixels). Upright, JPEG 0.9.
 */
export const PERSON_UPLOAD_PX = 2048;

export async function shrinkPersonPhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, PERSON_UPLOAD_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
    return blob ?? file;
  } catch {
    // A format the browser cannot decode goes as it is; the server says so if it cannot either.
    return file;
  }
}
