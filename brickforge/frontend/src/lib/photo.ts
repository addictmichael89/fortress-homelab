/** A photo small enough to send, as a data URL. */
export async function shrink(file: File): Promise<string> {
  const img = await createImageBitmap(file), k = Math.min(1, 1024 / Math.max(img.width, img.height)), c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/webp", 0.85);
}
