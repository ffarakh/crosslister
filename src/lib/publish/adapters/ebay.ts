import { findGtin, isGtinKey, isValidGtin } from "@/lib/listing/gtin";
import { EbayApi, EbayApiError, EbayTransportError, type EbayOffer } from "@/lib/ebay/api";
import { EBAY_CURRENCY, EBAY_LOCALE, EBAY_MARKETPLACE, ebayItemUrl, type EbayEnv } from "@/lib/ebay/config";
import type { Condition, ResolvedListing } from "@/lib/listing/types";
import type { Outcome, PlatformAdapter, PublishContext } from "./types";

export const EBAY_CONDITION: Record<Condition, string> = {
  new_sealed: "NEW",
  new_unsealed: "NEW_OTHER",
  new_with_defects: "NEW_WITH_DEFECTS",
  used_excellent: "USED_EXCELLENT",
  used_very_good: "USED_VERY_GOOD",
  used_good: "USED_GOOD",
  used_acceptable: "USED_ACCEPTABLE",
  for_parts: "FOR_PARTS_OR_NOT_WORKING",
};

/** Deterministic SKU: every retry for this listing targets the same eBay inventory item/offer. */
export const skuFor = (listingId: string) => `CL-${listingId}`;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const toEbayDescription = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, "<br>")}</p>`)
    .join("");

// Item specifics eBay handles through dedicated fields — never send these as aspects.
const RESERVED_ASPECT = /^(condition|condition description|brand|price|quantity|sku|title|description)$/i;
const ASPECT_NAME_MAX = 40; // eBay limits
const ASPECT_VALUE_MAX = 65;
const ASPECTS_MAX = 45;

export function buildAspects(r: ResolvedListing): Record<string, string[]> {
  const aspects: Record<string, string[]> = {};
  for (const [k0, v0] of Object.entries(r.attributes)) {
    const k = k0.trim();
    const v = v0.trim();
    if (!k || !v || RESERVED_ASPECT.test(k) || isGtinKey(k) || /condition/i.test(k)) continue;
    if (Object.keys(aspects).length >= ASPECTS_MAX) break;
    aspects[k.slice(0, ASPECT_NAME_MAX)] = [v.slice(0, ASPECT_VALUE_MAX)];
  }
  if (r.brand.trim()) aspects["Brand"] = [r.brand.trim().slice(0, ASPECT_VALUE_MAX)];
  return aspects;
}

export function buildInventoryItem(r: ResolvedListing, photoUrls: string[]) {
  const aspects = buildAspects(r);

  // eBay requires a product identifier: Brand + MPN, or a GTIN (EAN/UPC).
  // Supply the brand (fallback "Unbranded"), an MPN (from attributes or "Does Not Apply"),
  // and the barcode only if its check digit is valid (a misread barcode makes eBay error out).
  const findAttr = (...names: string[]) => {
    for (const [k, v] of Object.entries(r.attributes)) {
      if (names.some((n) => k.toLowerCase().replace(/[^a-z]/g, "") === n) && v.trim()) return v.trim();
    }
    return "";
  };
  const brand = r.brand.trim() || "Unbranded";
  const mpn = (findAttr("mpn", "manufacturerpartnumber") || findAttr("model", "modelnumber", "skumodelnumber") || "Does Not Apply").slice(0, 65);
  const gtin = findGtin(r.attributes);

  const product: Record<string, unknown> = {
    title: r.title.trim().slice(0, 80),
    description: r.description.trim().slice(0, 4000),
    aspects,
    imageUrls: photoUrls,
    brand,
    mpn,
  };
  if (gtin && isValidGtin(gtin)) {
    if (gtin.length === 12) product.upc = [gtin];
    else product.ean = [gtin.length === 14 ? gtin.slice(1) : gtin];
  }

  return {
    availability: { shipToLocationAvailability: { quantity: r.quantity } },
    condition: EBAY_CONDITION[r.condition!],
    product,
    locale: EBAY_LOCALE,
  };
}

export function buildOffer(r: ResolvedListing<"ebay">, sku: string) {
  const f = r.fields;
  return {
    sku,
    marketplaceId: EBAY_MARKETPLACE,
    format: "FIXED_PRICE",
    listingDuration: "GTC",
    availableQuantity: r.quantity,
    categoryId: f.categoryId,
    listingDescription: toEbayDescription(r.description),
    listingPolicies: {
      fulfillmentPolicyId: f.fulfillmentPolicyId,
      paymentPolicyId: f.paymentPolicyId,
      returnPolicyId: f.returnPolicyId,
    },
    merchantLocationKey: f.merchantLocationKey,
    pricingSummary: { price: { value: (r.pricePence! / 100).toFixed(2), currency: EBAY_CURRENCY } },
  };
}

// eBay ListingStatusEnum values that mean the listing is no longer on the site.
const ENDED_STATUSES = new Set(["ENDED", "EBAY_ENDED", "NOT_LISTED"]);
const isLiveOffer = (o: EbayOffer) => o.status === "PUBLISHED" && !!o.listing?.listingId && !ENDED_STATUSES.has(o.listing?.listingStatus ?? "");
const publishedOf = (offers: EbayOffer[]) => offers.find(isLiveOffer);

function failed(e: unknown, step: string): Outcome {
  if (e instanceof EbayApiError)
    return { status: "failed", message: `eBay rejected ${step}: ${e.message}`, details: { httpStatus: e.status, errors: e.errors } };
  return { status: "failed", message: `${step} failed: ${(e as Error).message}` };
}

// ---------------------------------------------------------------------------
// Managing a listing after it's live: status, revise (push edits), end.
// ---------------------------------------------------------------------------

export interface EbayLiveStatus {
  live: boolean;
  offerId: string | null;
  listingId: string | null;
  url: string | null;
  /** eBay's listing status, e.g. ACTIVE, OUT_OF_STOCK, ENDED. null when there's no listing. */
  listingStatus: string | null;
  availableQuantity: number | null;
  soldQuantity: number | null;
  pricePence: number | null;
  onHold: boolean;
}

/** What eBay currently has for this item (read-only). */
export async function ebayLiveStatus(api: EbayApi, env: EbayEnv, listingId: string): Promise<EbayLiveStatus> {
  const offers = await api.getOffers(skuFor(listingId));
  const o = publishedOf(offers) ?? offers.find((x) => x.listing?.listingId) ?? offers[0];
  const lid = o?.listing?.listingId ?? null;
  const price = o?.pricingSummary?.price?.value;
  return {
    live: !!o && isLiveOffer(o),
    offerId: o?.offerId ?? null,
    listingId: lid,
    url: lid ? ebayItemUrl(env, lid) : null,
    listingStatus: o?.listing?.listingStatus ?? (o?.status === "UNPUBLISHED" ? "NOT_LISTED" : null),
    availableQuantity: o?.availableQuantity ?? null,
    soldQuantity: o?.listing?.soldQuantity ?? null,
    pricePence: price != null && price !== "" ? Math.round(Number(price) * 100) : null,
    onHold: Boolean(o?.listing?.listingOnHold),
  };
}

export type ManageOutcome =
  | { status: "updated"; url: string; listingId: string; warnings?: string[] }
  | { status: "ended" }
  | { status: "not_live"; message: string }
  | { status: "failed"; message: string; details?: unknown }
  | { status: "uncertain"; message: string };

/**
 * Push the current eBay version of the item to the live listing. Both calls are full replacements:
 * createOrReplaceInventoryItem updates live listings for that SKU, and updateOffer on a PUBLISHED
 * offer revises the listing (listingDescription is required there, and buildOffer always sends it).
 */
export async function reviseEbayListing(api: EbayApi, env: EbayEnv, listingId: string, r: ResolvedListing<"ebay">, photoUrls: string[]): Promise<ManageOutcome> {
  const sku = skuFor(listingId);
  let live: EbayOffer | undefined;
  try {
    live = publishedOf(await api.getOffers(sku));
  } catch (e) {
    return { status: "failed", message: `Couldn't reach eBay: ${(e as Error).message}` };
  }
  if (!live) return { status: "not_live", message: "This item isn't live on eBay, so there's nothing to update. Publish it instead." };

  try {
    await api.putInventoryItem(sku, buildInventoryItem(r, photoUrls));
    await api.updateOffer(live.offerId, buildOffer(r, sku));
  } catch (e) {
    if (e instanceof EbayTransportError)
      return { status: "uncertain", message: `Lost contact with eBay mid-update (${e.message}). Some changes may have gone through — refresh the eBay status and update again if needed.` };
    const f = failed(e, "the update") as { message: string; details?: unknown };
    return { status: "failed", message: f.message, details: f.details };
  }
  const id = live.listing!.listingId!;
  return { status: "updated", url: ebayItemUrl(env, id), listingId: id };
}

/** End the live listing (eBay withdrawOffer). The offer stays, so the item can be relisted later. */
export async function endEbayListing(api: EbayApi, listingId: string): Promise<ManageOutcome> {
  let live: EbayOffer | undefined;
  try {
    live = publishedOf(await api.getOffers(skuFor(listingId)));
  } catch (e) {
    return { status: "failed", message: `Couldn't reach eBay: ${(e as Error).message}` };
  }
  if (!live) return { status: "ended" }; // already ended on eBay (sold out, or ended on the eBay site)
  try {
    await api.withdrawOffer(live.offerId);
    return { status: "ended" };
  } catch (e) {
    if (e instanceof EbayTransportError) {
      try {
        if (!publishedOf(await api.getOffers(skuFor(listingId)))) return { status: "ended" };
      } catch {
        /* fall through */
      }
      return { status: "uncertain", message: `Lost contact with eBay while ending the listing (${e.message}). Refresh the eBay status to check.` };
    }
    const f = failed(e, "ending the listing") as { message: string; details?: unknown };
    return { status: "failed", message: f.message, details: f.details };
  }
}

export function createEbayAdapter(opts: { api: EbayApi; env: EbayEnv }): PlatformAdapter {
  const { api, env } = opts;
  const done = (listingId: string, warnings?: string[]): Outcome => ({
    status: "published",
    externalId: listingId,
    url: ebayItemUrl(env, listingId),
    warnings,
  });

  return {
    platform: "ebay",
    integrationStatus: () => "implemented",

    async reconcile(listingId) {
      const offers = await api.getOffers(skuFor(listingId));
      const pub = publishedOf(offers);
      return pub ? done(pub.listing!.listingId!) : { status: "not_found" };
    },

    async publish(resolved, ctx: PublishContext) {
      const r = resolved as ResolvedListing<"ebay">;
      const sku = skuFor(ctx.listingId);

      // Steps before publishOffer create nothing buyers can see, so transport errors there are plain failures.
      let offers: EbayOffer[];
      try {
        offers = await api.getOffers(sku);
        const already = publishedOf(offers);
        if (already) return done(already.listing!.listingId!, ["Already live on eBay — no duplicate created"]);
        await api.putInventoryItem(sku, buildInventoryItem(r, ctx.photoUrls));
      } catch (e) {
        return failed(e, "saving the inventory item");
      }

      let offerId: string;
      const offerBody = buildOffer(r, sku);
      try {
        const existing = offers[0];
        if (existing) {
          await api.updateOffer(existing.offerId, offerBody);
          offerId = existing.offerId;
        } else {
          offerId = await api.createOffer(offerBody);
        }
      } catch (e) {
        // an offer may have been created by a lost earlier response — look again once
        const again = await api.getOffers(sku).catch(() => []);
        if (again[0]) {
          offerId = again[0].offerId;
          try {
            await api.updateOffer(offerId, offerBody);
          } catch (e2) {
            return failed(e2, "updating the offer");
          }
        } else return failed(e, "creating the offer");
      }

      try {
        const res = await api.publishOffer(offerId);
        const warnings = (res.warnings ?? []).map((w) => w.longMessage || w.message || "").filter(Boolean);
        return done(res.listingId, warnings.length ? warnings : undefined);
      } catch (e) {
        if (e instanceof EbayTransportError) {
          // The listing may or may not be live. Check immediately; otherwise report uncertain.
          try {
            const pub = publishedOf(await api.getOffers(sku));
            if (pub) return done(pub.listing!.listingId!);
          } catch {
            /* fall through */
          }
          return {
            status: "uncertain",
            message: `Lost contact with eBay while publishing (${e.message}). It may be live — it will be checked before any retry, so no duplicate will be created.`,
          };
        }
        return failed(e, "publishing the offer");
      }
    },
  };
}
