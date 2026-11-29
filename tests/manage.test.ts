import { describe, expect, it } from "vitest";
import { EbayApi } from "@/lib/ebay/api";
import type { EbayConfig } from "@/lib/ebay/config";
import { resolveListing, setOverride, setShared } from "@/lib/listing/resolve";
import { createEbayAdapter, ebayLiveStatus, endEbayListing, reviseEbayListing, skuFor } from "@/lib/publish/adapters/ebay";
import { MemoryPublishStore, publishListing, type PublishArgs } from "@/lib/publish/orchestrator";
import { FakeEbay } from "./fake-ebay";
import { readyDraft } from "./fixtures";

const cfg: EbayConfig = { env: "sandbox", clientId: "id", clientSecret: "s", ruName: "ru", apiBase: "https://api.sandbox.ebay.com", authBase: "https://auth.sandbox.ebay.com" };
const LID = "11111111-2222-3333-4444-555555555555";
const PHOTOS = ["https://img.example/p1.jpg", "https://img.example/p2.jpg"];

async function live(draft = readyDraft()) {
  const ebay = new FakeEbay();
  const api = new EbayApi(cfg, "tok", ebay.fetch);
  const store = new MemoryPublishStore();
  const args: PublishArgs = {
    listingId: LID,
    draft,
    platforms: ["ebay"],
    adapters: { ebay: createEbayAdapter({ api, env: "sandbox" }) },
    store,
    photoUrlsFor: async () => PHOTOS,
  };
  const [res] = await publishListing(args);
  expect(res.status).toBe("published");
  return { ebay, api, store, args };
}

describe("updating a live eBay listing", () => {
  it("pushes the new price, quantity and title to the same listing — no second listing", async () => {
    const { ebay, api } = await live();
    const before = ebay.liveListings()[0].listingId;
    let d = setShared(readyDraft(), "pricePence", 2750);
    d = setShared(d, "quantity", 3);
    d = setShared(d, "title", "Black wireless headphones — price drop");
    const out = await reviseEbayListing(api, "sandbox", LID, resolveListing(d, "ebay"), PHOTOS);
    expect(out).toMatchObject({ status: "updated", listingId: before });
    const offer = [...ebay.offers.values()][0].body as any;
    expect(offer.pricingSummary.price.value).toBe("27.50");
    expect(offer.availableQuantity).toBe(3);
    expect((ebay.items.get(skuFor(LID)) as any).product.title).toBe("Black wireless headphones — price drop");
    expect((ebay.items.get(skuFor(LID)) as any).availability.shipToLocationAvailability.quantity).toBe(3);
    expect(ebay.liveListings()).toHaveLength(1);
    expect(ebay.calls.filter((c) => c.path.endsWith("/publish"))).toHaveLength(1);
  });

  it("uses the eBay-only price when the eBay tab overrides it", async () => {
    const { ebay, api } = await live();
    const d = setOverride(setShared(readyDraft(), "pricePence", 2000), "ebay", "pricePence", 2600);
    await reviseEbayListing(api, "sandbox", LID, resolveListing(d, "ebay"), PHOTOS);
    expect(([...ebay.offers.values()][0].body as any).pricingSummary.price.value).toBe("26.00");
  });

  it("reports eBay's reason when eBay rejects the update", async () => {
    const { ebay, api } = await live();
    ebay.faults.push({ on: "update_offer", kind: "error400", message: "You can't change the format of a listing with sales." });
    const out = await reviseEbayListing(api, "sandbox", LID, resolveListing(readyDraft(), "ebay"), PHOTOS);
    expect(out).toMatchObject({ status: "failed", message: expect.stringContaining("with sales") });
  });

  it("refuses to update something that isn't live", async () => {
    const ebay = new FakeEbay();
    const api = new EbayApi(cfg, "tok", ebay.fetch);
    const out = await reviseEbayListing(api, "sandbox", LID, resolveListing(readyDraft(), "ebay"), PHOTOS);
    expect(out.status).toBe("not_live");
    expect(ebay.calls.some((c) => c.method === "PUT")).toBe(false);
  });
});

describe("ending and relisting", () => {
  it("ends the listing on eBay and reports it as ended", async () => {
    const { ebay, api } = await live();
    const out = await endEbayListing(api, LID);
    expect(out.status).toBe("ended");
    expect(ebay.liveListings()).toHaveLength(0);
    expect(ebay.endedListings).toHaveLength(1);
  });

  it("ending twice is harmless", async () => {
    const { ebay, api } = await live();
    await endEbayListing(api, LID);
    expect((await endEbayListing(api, LID)).status).toBe("ended");
    expect(ebay.endedListings).toHaveLength(1);
  });

  it("a lost response while ending is checked against eBay, not guessed", async () => {
    const { ebay, api } = await live();
    ebay.faults.push({ on: "withdraw", kind: "timeout_after_commit" });
    expect((await endEbayListing(api, LID)).status).toBe("ended");
  });

  it("relisting after ending creates exactly one new live listing", async () => {
    const { ebay, store, args } = await live();
    const first = ebay.liveListings()[0].listingId;
    await endEbayListing(new EbayApi(cfg, "tok", ebay.fetch), LID);
    // the route records the end; mirror that in the store
    store.rows.set(`${LID}:ebay`, { ...store.rows.get(`${LID}:ebay`)!, status: "ended" });
    const [again] = await publishListing(args);
    expect(again.status).toBe("published");
    const now = ebay.liveListings();
    expect(now).toHaveLength(1);
    expect(now[0].listingId).not.toBe(first);
  });

  it("an item that was ended can't be 'already published' by accident", async () => {
    const { ebay, store, args } = await live();
    await endEbayListing(new EbayApi(cfg, "tok", ebay.fetch), LID);
    store.rows.set(`${LID}:ebay`, { ...store.rows.get(`${LID}:ebay`)!, status: "ended" });
    const [res] = await publishListing(args);
    expect(res.status).not.toBe("already_published");
  });
});

describe("live status", () => {
  it("reads listing status, quantity, sold count and price from eBay", async () => {
    const { ebay, api } = await live(setShared(readyDraft(), "quantity", 2));
    [...ebay.offers.values()][0].soldQuantity = 1;
    const st = await ebayLiveStatus(api, "sandbox", LID);
    expect(st).toMatchObject({ live: true, listingStatus: "ACTIVE", availableQuantity: 2, soldQuantity: 1, pricePence: 3000 });
    expect(st.url).toContain(`/itm/${st.listingId}`);
  });

  it("shows not live once ended", async () => {
    const { api } = await live();
    await endEbayListing(api, LID);
    const st = await ebayLiveStatus(api, "sandbox", LID);
    expect(st.live).toBe(false);
  });

  it("nothing on eBay yet", async () => {
    const ebay = new FakeEbay();
    const st = await ebayLiveStatus(new EbayApi(cfg, "tok", ebay.fetch), "sandbox", LID);
    expect(st).toMatchObject({ live: false, listingId: null, offerId: null });
  });
});
