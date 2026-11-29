import { emptyDraft, type ListingDraft, type ManualPost } from "./types";

/** Merge a stored draft onto defaults so older rows gain new fields safely. Safe to use in the browser. */
export function normaliseDraft(raw: unknown): ListingDraft {
  const base = emptyDraft();
  const d = (raw ?? {}) as Partial<ListingDraft>;
  return {
    photos: Array.isArray(d.photos) ? d.photos : [],
    shared: { ...base.shared, ...(d.shared ?? {}) },
    platforms: {
      ebay: { ...base.platforms.ebay, ...(d.platforms?.ebay ?? {}), fields: { ...base.platforms.ebay.fields, ...(d.platforms?.ebay?.fields ?? {}) } },
      facebook: { ...base.platforms.facebook, ...(d.platforms?.facebook ?? {}), fields: { ...base.platforms.facebook.fields, ...(d.platforms?.facebook?.fields ?? {}) } },
      vinted: { ...base.platforms.vinted, ...(d.platforms?.vinted ?? {}), fields: { ...base.platforms.vinted.fields, ...(d.platforms?.vinted?.fields ?? {}) } },
    },
    ai: { ...base.ai, ...(d.ai ?? {}) },
    manual: cleanManual(d.manual),
  };
}

function cleanManual(m: unknown): ListingDraft["manual"] {
  const out: ListingDraft["manual"] = {};
  if (!m || typeof m !== "object") return out;
  for (const p of ["facebook", "vinted"] as const) {
    const v = (m as Record<string, Partial<ManualPost> | undefined>)[p];
    if (v && typeof v.postedAt === "string") {
      out[p] = { postedAt: v.postedAt.slice(0, 40) };
      if (typeof v.url === "string" && /^https:\/\//i.test(v.url)) out[p]!.url = v.url.slice(0, 500);
    }
  }
  return out;
}
