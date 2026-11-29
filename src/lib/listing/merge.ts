import type { ListingDraft } from "./types";

/**
 * The AI draft takes up to a minute, and the seller can keep editing meanwhile. The server returns
 * `fromAi` = the draft as it was when the run started, with the AI's suggestions applied. Combine it
 * with `now` (the seller's latest draft): anything the seller changed during the run wins; anything
 * they didn't touch takes the AI's value. Photos, platforms and prices always come from `now`.
 */
export function mergeAiDraft(before: ListingDraft, now: ListingDraft, fromAi: ListingDraft): ListingDraft {
  const out = structuredClone(now);
  const prov = { ...fromAi.ai.provenance };

  for (const k of ["title", "description", "brand"] as const) {
    if (now.shared[k] === before.shared[k]) out.shared[k] = fromAi.shared[k];
    else prov[k] = now.ai.provenance[k] ?? "user";
  }

  const attrs = { ...now.shared.attributes };
  for (const [name, v] of Object.entries(fromAi.shared.attributes)) {
    const key = `attr:${name}`;
    const touched = now.shared.attributes[name] !== before.shared.attributes[name];
    if (touched) {
      if (now.ai.provenance[key]) prov[key] = now.ai.provenance[key];
      else delete prov[key];
      continue;
    }
    if (!(name in now.shared.attributes) && name in before.shared.attributes) continue; // removed by the seller during the run
    attrs[name] = v;
  }
  // provenance for attributes the seller added during the run
  for (const name of Object.keys(now.shared.attributes)) {
    if (!(name in before.shared.attributes) && now.ai.provenance[`attr:${name}`]) prov[`attr:${name}`] = now.ai.provenance[`attr:${name}`];
  }
  out.shared.attributes = attrs;
  out.ai = { ...fromAi.ai, provenance: prov };
  return out;
}
