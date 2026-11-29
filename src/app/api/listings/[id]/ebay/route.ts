import { z } from "zod";
import { rateLimit } from "@/lib/ratelimit";
import { ebayApiFor } from "@/lib/ebay/connection";
import { loadListing } from "@/lib/listing/load";
import { contentHash, resolveListing } from "@/lib/listing/resolve";
import { validatePlatform } from "@/lib/listing/validate";
import { ebayLiveStatus, endEbayListing, reviseEbayListing, type ManageOutcome } from "@/lib/publish/adapters/ebay";
import { errorResponse, HttpError, requireUser, supabaseServer } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";

export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

async function connection(sb: SupabaseClient, userId: string) {
  const conn = await ebayApiFor(sb, userId);
  if (!conn) throw new HttpError(400, "eBay isn't connected. Connect it on the Connections page.");
  return conn;
}

async function row(sb: SupabaseClient, id: string) {
  const { data } = await sb.from("platform_listings").select("status, external_id, external_url").eq("listing_id", id).eq("platform", "ebay").maybeSingle();
  return data as { status: string; external_id: string | null; external_url: string | null } | null;
}

async function record(sb: SupabaseClient, id: string, patch: Record<string, unknown>, event: { status: string; detail: unknown }) {
  await sb.from("platform_listings").update({ ...patch, updated_at: new Date().toISOString() }).eq("listing_id", id).eq("platform", "ebay");
  await sb.from("publish_events").insert({ listing_id: id, platform: "ebay", status: event.status, detail: event.detail });
}

/** What eBay has right now for this item. Also corrects our record if the listing ended on eBay's side. */
export async function GET(_: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const sb = await supabaseServer();
    const user = await requireUser(sb);
    await rateLimit(sb, "ebay_lookup", 40, 60);
    await loadListing(sb, id); // 404 unless it's yours
    const { api, cfg } = await connection(sb, user.id);
    const st = await ebayLiveStatus(api, cfg.env, id);
    const r = await row(sb, id);
    if (r?.status === "published" && !st.live) await record(sb, id, { status: "ended" }, { status: "ended", detail: { source: "status check", listingStatus: st.listingStatus } });
    if (r && r.status !== "published" && r.status !== "submitting" && st.live)
      await record(sb, id, { status: "published", external_id: st.listingId, external_url: st.url, last_error: null }, { status: "published", detail: { source: "status check" } });
    return Response.json(st);
  } catch (e) {
    return errorResponse(e);
  }
}

const Body = z.discriminatedUnion("action", [
  // hash = the eBay version the seller saw when they pressed "Update"; guarantees we send exactly that.
  z.object({ action: z.literal("revise"), hash: z.string().min(10) }),
  z.object({ action: z.literal("end") }),
]);

export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const sb = await supabaseServer();
    const user = await requireUser(sb);
    await rateLimit(sb, "publish", 30, 60);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) throw new HttpError(400, "Unknown action");
    const { draft } = await loadListing(sb, id);
    const current = await row(sb, id);
    if (current?.status !== "published") throw new HttpError(409, "This item isn't live on eBay.");
    const { api, cfg } = await connection(sb, user.id);

    let out: ManageOutcome;
    if (parsed.data.action === "revise") {
      const r = resolveListing(draft, "ebay");
      const errors = validatePlatform(draft, "ebay").filter((i) => i.severity === "error");
      if (errors.length) throw new HttpError(400, `Fix these first: ${errors.map((i) => i.message).join("; ")}`);
      const hash = await contentHash(r);
      if (hash !== parsed.data.hash) throw new HttpError(409, "The item changed while you were confirming. Check it and press Update again.");
      const photoUrls = r.photos.map((ph) => sb.storage.from("photos").getPublicUrl(ph.path).data.publicUrl);
      out = await reviseEbayListing(api, cfg.env, id, r, photoUrls);
      if (out.status === "updated")
        await record(sb, id, { content_hash: hash, external_id: out.listingId, external_url: out.url, last_error: null }, { status: "revised", detail: out });
      else if (out.status === "not_live") await record(sb, id, { status: "ended" }, { status: "ended", detail: out });
      else await sb.from("publish_events").insert({ listing_id: id, platform: "ebay", status: `revise_${out.status}`, detail: out });
    } else {
      out = await endEbayListing(api, id);
      if (out.status === "ended") await record(sb, id, { status: "ended", last_error: null }, { status: "ended", detail: { source: "seller" } });
      else await sb.from("publish_events").insert({ listing_id: id, platform: "ebay", status: `end_${out.status}`, detail: out });
    }

    const httpStatus = out.status === "updated" || out.status === "ended" ? 200 : out.status === "uncertain" ? 504 : out.status === "not_live" ? 409 : 502;
    return Response.json(httpStatus === 200 ? out : { ...out, error: (out as { message: string }).message }, { status: httpStatus });
  } catch (e) {
    return errorResponse(e);
  }
}
