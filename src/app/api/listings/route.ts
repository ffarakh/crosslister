import { z } from "zod";
import { loadListing } from "@/lib/listing/load";
import { emptyDraft, type ListingDraft, type Photo } from "@/lib/listing/types";
import { errorResponse, HttpError, requireUser, supabaseServer } from "@/lib/supabase/server";

export async function GET() {
  try {
    const sb = await supabaseServer();
    await requireUser(sb);
    const { data, error } = await sb
      .from("listings")
      .select("id, data, updated_at, platform_listings(platform, status, external_id, external_url, last_error)")
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    return Response.json({ listings: data });
  } catch (e) {
    return errorResponse(e);
  }
}

const Body = z.object({ from: z.string().uuid().optional() }).strict();

/** New empty item, or a copy of an existing one ({ from: id }) with its photos duplicated. */
export async function POST(req: Request) {
  try {
    const sb = await supabaseServer();
    const user = await requireUser(sb);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) throw new HttpError(400, "Invalid request");

    if (parsed.data.from) return Response.json(await duplicate(sb, user.id, parsed.data.from));

    const draft = emptyDraft();
    const { data: conn } = await sb.from("ebay_connections").select("defaults").eq("user_id", user.id).maybeSingle();
    Object.assign(draft.platforms.ebay.fields, pickDefaults(conn?.defaults));
    const area = (user.user_metadata as { fbCollectionArea?: string } | undefined)?.fbCollectionArea;
    if (area) draft.platforms.facebook.fields.collectionLocation = area;
    const { data, error } = await sb.from("listings").insert({ data: draft }).select("id").single();
    if (error) throw new Error(error.message);
    return Response.json({ id: data.id });
  } catch (e) {
    return errorResponse(e);
  }
}

async function duplicate(sb: Awaited<ReturnType<typeof supabaseServer>>, userId: string, fromId: string) {
  const { draft: src } = await loadListing(sb, fromId); // RLS: only your own items can be copied
  const copy: ListingDraft = structuredClone(src);
  copy.manual = {};
  copy.photos = [];

  const { data, error } = await sb.from("listings").insert({ data: copy }).select("id").single();
  if (error) throw new Error(error.message);
  const newId = data.id as string;

  // Copy each photo file into the new item's folder, so deleting one item never breaks the other.
  const idMap = new Map<string, string>();
  const photos: Photo[] = [];
  for (const p of src.photos) {
    if (!p.path.startsWith(`${userId}/`)) continue;
    const pid = crypto.randomUUID();
    const ext = p.path.split(".").pop() || "jpg";
    const path = `${userId}/${newId}/${pid}.${ext}`;
    const { error: cErr } = await sb.storage.from("photos").copy(p.path, path);
    if (cErr) continue;
    idMap.set(p.id, pid);
    photos.push({ id: pid, path });
  }
  const remap = (ids?: string[]) => ids?.map((i) => idMap.get(i)).filter((i): i is string => !!i);
  copy.photos = photos;
  copy.shared.photoIds = remap(src.shared.photoIds) ?? [];
  for (const k of Object.keys(copy.platforms) as (keyof ListingDraft["platforms"])[]) {
    const o = copy.platforms[k].overrides;
    if (o.photoIds) o.photoIds = remap(o.photoIds);
  }
  const { error: uErr } = await sb.from("listings").update({ data: copy, updated_at: new Date().toISOString() }).eq("id", newId);
  if (uErr) throw new Error(uErr.message);
  return { id: newId, photosCopied: photos.length, photosTotal: src.photos.length };
}

function pickDefaults(d: unknown) {
  const o = (d ?? {}) as Record<string, string>;
  const out: Record<string, string> = {};
  for (const k of ["fulfillmentPolicyId", "paymentPolicyId", "returnPolicyId", "merchantLocationKey"]) if (o[k]) out[k] = o[k];
  return out;
}
