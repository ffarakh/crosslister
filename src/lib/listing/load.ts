import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/supabase/server";
import { normaliseDraft } from "./normalise";

export { normaliseDraft };

export async function loadListing(sb: SupabaseClient, id: string) {
  const { data, error } = await sb.from("listings").select("id, data, updated_at").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new HttpError(404, "Listing not found"); // RLS hides other users' rows → 404, not 403
  return { id: data.id as string, draft: normaliseDraft(data.data), updatedAt: data.updated_at as string };
}
