import { EBAY_CURRENCY, EBAY_LOCALE, EBAY_MARKETPLACE, type EbayConfig } from "./config";
import { getAppToken } from "./oauth";

type Fetch = typeof fetch;

export interface EbayErrorItem {
  errorId?: number;
  message?: string;
  longMessage?: string;
  parameters?: { name: string; value: string }[];
}

export class EbayApiError extends Error {
  constructor(public status: number, public errors: EbayErrorItem[], public path: string) {
    super(errors.map((e) => e.longMessage || e.message).filter(Boolean).join("; ") || `eBay HTTP ${status}`);
  }
}
/** Request outcome unknown (timeout, network drop, eBay 5xx) — must reconcile before retrying. */
export class EbayTransportError extends Error {
  constructor(message: string, public path: string) {
    super(message);
  }
}

export class EbayApi {
  constructor(
    private cfg: EbayConfig,
    private accessToken: string,
    private f: Fetch = fetch,
    private timeoutMs = 30_000,
  ) {}

  async call<T>(method: string, path: string, body?: unknown, token = this.accessToken): Promise<{ status: number; data: T }> {
    let res: Response;
    try {
      res = await this.f(`${this.cfg.apiBase}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "Content-Language": EBAY_LOCALE,
          "Accept-Language": EBAY_LOCALE,
          "X-EBAY-C-MARKETPLACE-ID": EBAY_MARKETPLACE,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new EbayTransportError(`Network error calling eBay: ${(e as Error).message}`, path);
    }
    const text = await res.text();
    let data: unknown = undefined;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = text;
    }
    if (res.status >= 500) {
      // eBay usually explains a 5xx in the body (e.g. errorId 25001 + details) — keep it so the seller sees why.
      const errs = ((data as { errors?: EbayErrorItem[] })?.errors ?? []) as EbayErrorItem[];
      const detail = errs
        .map((e) => [e.longMessage || e.message, ...(e.parameters ?? []).map((p) => `${p.name}: ${p.value}`)].filter(Boolean).join(" — "))
        .filter(Boolean)
        .join("; ");
      throw new EbayTransportError(`eBay server error ${res.status}${detail ? `: ${detail}` : ""}`, path);
    }
    if (!res.ok) {
      const errors = ((data as { errors?: EbayErrorItem[] })?.errors ?? []) as EbayErrorItem[];
      throw new EbayApiError(res.status, errors, path);
    }
    return { status: res.status, data: data as T };
  }

  // ---- Inventory ----
  /** PUT is idempotent, so a transient eBay 5xx is retried once before giving up. */
  async putInventoryItem(sku: string, item: unknown) {
    const path = `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`;
    try {
      return await this.call("PUT", path, item);
    } catch (e) {
      if (!(e instanceof EbayTransportError)) throw e;
      await new Promise((r) => setTimeout(r, 1500));
      return this.call("PUT", path, item);
    }
  }

  async getOffers(sku: string): Promise<EbayOffer[]> {
    try {
      const r = await this.call<{ offers?: EbayOffer[] }>(
        "GET",
        `/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${EBAY_MARKETPLACE}`,
      );
      return r.data?.offers ?? [];
    } catch (e) {
      if (e instanceof EbayApiError && e.status === 404) return [];
      throw e;
    }
  }

  async createOffer(offer: unknown) {
    const r = await this.call<{ offerId: string }>("POST", `/sell/inventory/v1/offer`, offer);
    return r.data.offerId;
  }

  updateOffer(offerId: string, offer: unknown) {
    return this.call("PUT", `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}`, offer);
  }

  async publishOffer(offerId: string) {
    const r = await this.call<{ listingId: string; warnings?: EbayErrorItem[] }>(
      "POST",
      `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/publish`,
    );
    return r.data;
  }

  /**
   * Ends the live listing for a published offer. Per eBay, the offer itself remains (UNPUBLISHED)
   * and a later publishOffer relists it under a new listing ID.
   */
  async withdrawOffer(offerId: string) {
    const r = await this.call<{ listingId?: string; warnings?: EbayErrorItem[] }>(
      "POST",
      `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/withdraw`,
    );
    return r.data ?? {};
  }

  async listLocations() {
    const r = await this.call<{ locations?: { merchantLocationKey: string; name?: string; location?: unknown }[] }>(
      "GET",
      `/sell/inventory/v1/location?limit=100`,
    );
    return r.data?.locations ?? [];
  }

  createLocation(key: string, postalCode: string, name: string) {
    return this.call("POST", `/sell/inventory/v1/location/${encodeURIComponent(key)}`, {
      location: { address: { postalCode, country: "GB" } },
      locationTypes: ["WAREHOUSE"],
      merchantLocationStatus: "ENABLED",
      name,
    });
  }

  /** Correct the address of an existing location (e.g. a postcode saved in the wrong format). */
  updateLocation(key: string, postalCode: string, name: string) {
    return this.call("POST", `/sell/inventory/v1/location/${encodeURIComponent(key)}/update_location_details`, {
      location: { address: { postalCode, country: "GB" } },
      name,
    });
  }

  // ---- Account (business policies) ----
  async listPolicies() {
    const q = `?marketplace_id=${EBAY_MARKETPLACE}`;
    const [f, p, r] = await Promise.all([
      this.call<{
        fulfillmentPolicies?: {
          fulfillmentPolicyId: string;
          name: string;
          shippingOptions?: { optionType?: string; shippingServices?: { freeShipping?: boolean; shippingCost?: { value?: string } }[] }[];
        }[];
      }>("GET", `/sell/account/v1/fulfillment_policy${q}`),
      this.call<{ paymentPolicies?: { paymentPolicyId: string; name: string }[] }>("GET", `/sell/account/v1/payment_policy${q}`),
      this.call<{ returnPolicies?: { returnPolicyId: string; name: string }[] }>("GET", `/sell/account/v1/return_policy${q}`),
    ]);
    return {
      fulfillment: (f.data?.fulfillmentPolicies ?? []).map((x) => {
        // Cheapest domestic service = what a UK buyer is charged for postage.
        const svcs = (x.shippingOptions ?? []).filter((o) => (o.optionType ?? "DOMESTIC") === "DOMESTIC").flatMap((o) => o.shippingServices ?? []);
        const costs = svcs.map((v) => (v.freeShipping ? 0 : Math.round(Number(v.shippingCost?.value ?? 0) * 100)));
        return { id: x.fulfillmentPolicyId, name: x.name, postagePence: costs.length ? Math.min(...costs) : null };
      }),
      payment: (p.data?.paymentPolicies ?? []).map((x) => ({ id: x.paymentPolicyId, name: x.name })),
      return: (r.data?.returnPolicies ?? []).map((x) => ({ id: x.returnPolicyId, name: x.name })),
    };
  }

  optInToBusinessPolicies() {
    return this.call("POST", `/sell/account/v1/program/opt_in`, { programType: "SELLING_POLICY_MANAGEMENT" });
  }

  /** Create one basic postage, payment and returns policy so the seller can publish. Idempotent by name. */
  async createStarterPolicies(): Promise<{ fulfillmentPolicyId: string; paymentPolicyId: string; returnPolicyId: string }> {
    const cat = [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }];
    const existing = await this.listPolicies();

    const fulfillmentPolicyId =
      existing.fulfillment.find((p) => p.name === "Standard postage")?.id ??
      (await this.createPolicy<{ fulfillmentPolicyId: string }>("fulfillment_policy", {
        name: "Standard postage",
        marketplaceId: EBAY_MARKETPLACE,
        categoryTypes: cat,
        handlingTime: { value: 1, unit: "DAY" },
        shippingOptions: [
          {
            optionType: "DOMESTIC",
            costType: "FLAT_RATE",
            shippingServices: [
              { sortOrder: 1, shippingServiceCode: "UK_RoyalMailSecondClassStandard", shippingCost: { value: "3.49", currency: EBAY_CURRENCY }, freeShipping: false },
            ],
          },
        ],
      })).fulfillmentPolicyId;

    const paymentPolicyId =
      existing.payment.find((p) => p.name === "Standard payment")?.id ??
      (await this.createPolicy<{ paymentPolicyId: string }>("payment_policy", {
        name: "Standard payment",
        marketplaceId: EBAY_MARKETPLACE,
        categoryTypes: cat,
      })).paymentPolicyId;

    // Create both a no-returns and a 30-day policy so the seller can pick. Default to no returns
    // (private sellers may use it); if an item is rejected, switch that item to 30-day returns.
    const noReturnsId =
      existing.return.find((p) => p.name === "No returns")?.id ??
      (await this.createPolicy<{ returnPolicyId: string }>("return_policy", {
        name: "No returns",
        marketplaceId: EBAY_MARKETPLACE,
        categoryTypes: cat,
        returnsAccepted: false,
      }).then((r) => r, () => null))?.returnPolicyId;

    const thirtyDayId =
      existing.return.find((p) => p.name === "30-day returns")?.id ??
      (await this.createPolicy<{ returnPolicyId: string }>("return_policy", {
        name: "30-day returns",
        marketplaceId: EBAY_MARKETPLACE,
        categoryTypes: cat,
        returnsAccepted: true,
        returnPeriod: { value: 30, unit: "DAY" },
        returnShippingCostPayer: "BUYER",
        refundMethod: "MONEY_BACK",
      })).returnPolicyId;

    return { fulfillmentPolicyId, paymentPolicyId, returnPolicyId: noReturnsId || thirtyDayId };
  }

  private async createPolicy<T>(kind: "fulfillment_policy" | "payment_policy" | "return_policy", body: unknown): Promise<T> {
    const r = await this.call<T>("POST", `/sell/account/v1/${kind}`, body);
    return r.data;
  }

  // ---- Taxonomy (application token) ----
  private async appCall<T>(path: string) {
    const token = await getAppToken(this.cfg, this.f);
    return (await this.call<T>("GET", path, undefined, token)).data;
  }

  /** Current live GB listings for a search term (free Browse API, application token). */
  async browseSearch(
    opts: { q?: string; gtin?: string; newOnly?: boolean },
  ): Promise<{ title: string; pricePence: number; url: string; condition: string; postagePence: number | null }[]> {
    type B = {
      itemSummaries?: {
        title?: string;
        price?: { value?: string; currency?: string };
        itemWebUrl?: string;
        condition?: string;
        shippingOptions?: { shippingCost?: { value?: string } }[];
      }[];
    };
    const params = new URLSearchParams({ limit: "30" }); // default = eBay "best match" relevance, not cheapest-first
    if (opts.gtin) params.set("gtin", opts.gtin);
    if (opts.q) params.set("q", opts.q);
    const filters = ["buyingOptions:{FIXED_PRICE}", "itemLocationCountry:GB"];
    if (opts.newOnly !== false) filters.push("conditions:{NEW}");
    params.set("filter", filters.join(","));
    const d = await this.appCall<B>(`/buy/browse/v1/item_summary/search?${params.toString()}`);
    return (d.itemSummaries ?? [])
      .filter((s) => s.price?.value && (s.price.currency ?? "GBP") === "GBP")
      .map((s) => ({
        title: s.title ?? "",
        pricePence: Math.round(Number(s.price!.value) * 100),
        url: s.itemWebUrl ?? "",
        condition: s.condition ?? "",
        postagePence: s.shippingOptions?.[0]?.shippingCost?.value != null ? Math.round(Number(s.shippingOptions[0].shippingCost.value) * 100) : null,
      }))
      .filter((s) => s.pricePence > 0);
  }

  async categoryTreeId() {
    const d = await this.appCall<{ categoryTreeId: string }>(
      `/commerce/taxonomy/v1/get_default_category_tree_id?marketplace_id=${EBAY_MARKETPLACE}`,
    );
    return d.categoryTreeId;
  }

  async suggestCategories(q: string) {
    const tree = await this.categoryTreeId();
    type S = {
      categorySuggestions?: {
        category: { categoryId: string; categoryName: string };
        categoryTreeNodeAncestors?: { categoryName: string }[];
      }[];
    };
    const d = await this.appCall<S>(
      `/commerce/taxonomy/v1/category_tree/${tree}/get_category_suggestions?q=${encodeURIComponent(q)}`,
    );
    return (d.categorySuggestions ?? []).map((s) => ({
      id: s.category.categoryId,
      name: s.category.categoryName,
      path: [...(s.categoryTreeNodeAncestors ?? []).map((a) => a.categoryName).reverse(), s.category.categoryName].join(" › "),
    }));
  }

  async requiredAspects(categoryId: string) {
    return (await this.requiredAspectDetails(categoryId)).map((a) => a.name);
  }

  /** Required item specifics for a category, with eBay's allowed/suggested values. */
  async requiredAspectDetails(categoryId: string): Promise<{ name: string; values: string[]; freeText: boolean }[]> {
    const tree = await this.categoryTreeId();
    type A = {
      aspects?: {
        localizedAspectName: string;
        aspectConstraint?: { aspectRequired?: boolean; aspectMode?: string };
        aspectValues?: { localizedValue: string }[];
      }[];
    };
    const d = await this.appCall<A>(
      `/commerce/taxonomy/v1/category_tree/${tree}/get_item_aspects_for_category?category_id=${encodeURIComponent(categoryId)}`,
    );
    return (d.aspects ?? [])
      .filter((a) => a.aspectConstraint?.aspectRequired)
      .map((a) => ({
        name: a.localizedAspectName,
        values: (a.aspectValues ?? []).map((v) => v.localizedValue).slice(0, 200),
        freeText: a.aspectConstraint?.aspectMode !== "SELECTION_ONLY",
      }));
  }
}

export interface EbayOffer {
  offerId: string;
  sku: string;
  status?: "PUBLISHED" | "UNPUBLISHED";
  availableQuantity?: number;
  pricingSummary?: { price?: { value?: string; currency?: string } };
  /** listingStatus: ACTIVE | OUT_OF_STOCK | INACTIVE | ENDED | EBAY_ENDED | NOT_LISTED (eBay ListingStatusEnum). */
  listing?: { listingId?: string; listingStatus?: string; soldQuantity?: number; listingOnHold?: boolean };
}
