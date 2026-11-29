/**
 * Photos picked before an item exists (e.g. "New item" → choose photos) are held here in memory
 * while the app navigates to the new item's editor, which then uploads them. Client-side navigation
 * keeps this module alive, so no file ever has to be re-picked.
 */
const pending = new Map<string, File[]>();

export function stashFiles(listingId: string, files: File[]) {
  pending.set(listingId, files);
}

export function takeFiles(listingId: string): File[] {
  const f = pending.get(listingId) ?? [];
  pending.delete(listingId);
  return f;
}

export const isImage = (f: File) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name);
