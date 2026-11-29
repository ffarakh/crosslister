"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ebayBuyerTotal, itemPriceForBuyerTotal } from "@/lib/fees";
import { formatPence, resolveListing } from "@/lib/listing/resolve";
import type { ListingDraft } from "@/lib/listing/types";
import { Sticker } from "../Sticker";
import { Icon } from "../ui/Icon";
import { useUi } from "../ui/UiProvider";
import { useEditor } from "./context";

type Comp = { title: string; pricePence: number; url: string; condition: string; postagePence: number | null; totalPence: number };
type Comps = { comps: Comp[]; min: number | null; median: number | null; count: number; matchedBy?: string };

const STOP = new Set(["new", "sealed", "brand", "bnib", "bnwt", "with", "tags", "and", "the", "in", "box", "-", "–", "unused", "genuine", "authentic"]);
const safeUrl = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : undefined);

/** Best search phrase for this exact product: brand + model if known, else a cleaned-up title. */
export function smartQuery(d: ListingDraft): string {
  const attrs = d.shared.attributes;
  const find = (...keys: string[]) => Object.entries(attrs).find(([k, v]) => keys.includes(k.toLowerCase().replace(/[^a-z]/g, "")) && v.trim())?.[1].trim() ?? "";
  const model = find("model", "mpn");
  const brand = d.shared.brand.trim();
  if (brand && model) return model.toLowerCase().includes(brand.toLowerCase()) ? model : `${brand} ${model}`;
  const words = d.shared.title.split(/\s+/).filter((w) => w && !STOP.has(w.toLowerCase()));
  return words.slice(0, 7).join(" ") || d.ai.itemType || "";
}

function barcodeOf(d: ListingDraft): string {
  for (const [k, v] of Object.entries(d.shared.attributes)) {
    if (/ean|upc|gtin|barcode/i.test(k)) {
      const digits = v.replace(/\D/g, "");
      if (digits.length >= 8) return digits;
    }
  }
  return "";
}

/** eBay's condition text, shortened for a badge. */
function shortCondition(c: string): string {
  const s = c.trim();
  if (!s) return "Not stated";
  if (/^new with tags/i.test(s)) return "New, tags";
  if (/^new without tags/i.test(s)) return "New, no tags";
  if (/^new with defects/i.test(s)) return "New, defects";
  if (/^new other|^opened/i.test(s)) return "New (other)";
  if (/^new/i.test(s)) return "New";
  if (/refurb/i.test(s)) return "Refurbished";
  if (/parts|not working/i.test(s)) return "For parts";
  if (/^used|pre-owned/i.test(s)) return "Used";
  return s.length > 14 ? s.slice(0, 13) + "…" : s;
}
const isPlainNew = (c: string) => /^new$|^brand new/i.test(c.trim());

export function PricingPanel() {
  const { draft, update, postagePence, ebay } = useEditor();
  const { toast } = useUi();
  const ai = draft.ai;
  const ebayOn = draft.platforms.ebay.enabled;
  const post = postagePence ?? 0;
  const [query, setQuery] = useState(() => smartQuery(draft));
  const [comps, setComps] = useState<Comps | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const gtin = barcodeOf(draft);
  const auto = useRef(false);

  // The query follows the draft until the seller types their own.
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) setQuery(smartQuery(draft));
  }, [draft.shared.title, draft.shared.brand, draft.shared.attributes]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadComps(q = query) {
    if (!q.trim() && !gtin) return;
    setLoading(true);
    setErr("");
    try {
      const params = new URLSearchParams({ q: q.trim() });
      if (gtin) params.set("gtin", gtin);
      if (draft.shared.brand.trim()) params.set("brand", draft.shared.brand.trim());
      const r = await fetch(`/api/ebay/comps?${params.toString()}`);
      const j = await r.json();
      if (!r.ok || !Array.isArray(j.comps)) setErr(j.error || "Couldn't load eBay prices");
      else setComps({ comps: j.comps, min: j.min ?? null, median: j.median ?? null, count: j.count ?? j.comps.length, matchedBy: j.matchedBy });
    } catch {
      setErr("Couldn't reach eBay. Check your connection and try again.");
    }
    setLoading(false);
  }

  // Look up live eBay prices automatically once there's something to search for.
  useEffect(() => {
    if (auto.current || ebay?.configured === false) return;
    if ((ai.generatedAt || draft.shared.title.trim()) && (query.trim() || gtin)) {
      auto.current = true;
      loadComps();
    }
  }, [ai.generatedAt, query, gtin, ebay?.configured]); // eslint-disable-line react-hooks/exhaustive-deps

  const myPrice = ebayOn ? resolveListing(draft, "ebay").pricePence : draft.shared.pricePence;
  const myAllIn = myPrice ? (ebayOn ? ebayBuyerTotal(myPrice, post).totalPence : myPrice) : null;

  /** Set YOUR price so the buyer's all-in total equals `allIn` (eBay), or set it directly otherwise. */
  function match(allIn: number, what: string) {
    const item = ebayOn ? itemPriceForBuyerTotal(allIn, post) : allIn;
    update((d) => ({ ...d, shared: { ...d.shared, pricePence: item }, ai: { ...d.ai, provenance: { ...d.ai.provenance, pricePence: "user" } } }));
    toast(ebayOn ? `Price set to ${formatPence(item)} so the eBay buyer pays ${formatPence(allIn)} (${what})` : `Price set to ${formatPence(item)} (${what})`);
  }

  const hasResearch = !!(ai.rrp || ai.marketOffers?.length || ai.priceEstimate || comps?.count);
  const ebaySearch = (sold: boolean) =>
    `https://www.ebay.co.uk/sch/i.html?${new URLSearchParams({ _nkw: query || draft.shared.title, LH_ItemCondition: "1000", ...(sold ? { LH_Sold: "1", LH_Complete: "1" } : { LH_BIN: "1" }) }).toString()}`;

  return (
    <section className="panel" aria-labelledby="pricing-h">
      <div className="panel-head">
        <div>
          <h2 id="pricing-h">Price check</h2>
          <p className="sub">{ebayOn ? "Everything here is what a buyer pays in total, postage included." : "What the item sells for elsewhere."}</p>
        </div>
      </div>
      <div className="panel-body stack-lg">
        {hasResearch && <Ruler ai={ai} comps={comps} you={myAllIn} />}

        {ai.priceEstimate && (
          <div className="suggest">
            <div>
              <div className="small muted">Suggested price, brand new</div>
              <div className="range">{formatPence(ai.priceEstimate.lowPence)} to {formatPence(ai.priceEstimate.highPence)}</div>
              {ai.priceEstimate.basis && <p className="small muted" style={{ maxWidth: "60ch", marginTop: "0.2rem" }}>{ai.priceEstimate.basis}</p>}
            </div>
            <button className="btn" onClick={() => match(Math.round((ai.priceEstimate!.lowPence + ai.priceEstimate!.highPence) / 2), "middle of the suggested range")}>Match the middle</button>
          </div>
        )}

        <div className="price-cols">
          <div className="price-src">
            <h3>Shops, brand new</h3>
            {!ai.generatedAt ? (
              <p className="small muted">Draft with AI to look up the RRP and the cheapest shop prices.</p>
            ) : (
              <ul className="offer-list">
                {ai.rrp ? (
                  <li>
                    <span className="clamp-1">RRP{ai.rrp.source ? <span className="muted"> at {safeUrl(ai.rrp.url) ? <a href={safeUrl(ai.rrp.url)} target="_blank" rel="noreferrer">{ai.rrp.source}</a> : ai.rrp.source}</span> : null}</span>
                    <span className="amt">{formatPence(ai.rrp.pricePence)}</span>
                    <button className="btn btn-sm" onClick={() => match(ai.rrp!.pricePence, "RRP")}>Match</button>
                  </li>
                ) : (
                  <li><span className="muted small">No RRP found</span><span /><span /></li>
                )}
                {(ai.marketOffers ?? []).map((o, i) => (
                  <li key={i}>
                    {safeUrl(o.url) ? <a href={safeUrl(o.url)} target="_blank" rel="noreferrer">{o.retailer}</a> : <span>{o.retailer}</span>}
                    <span className="amt">{formatPence(o.pricePence)}</span>
                    <button className="btn btn-sm" onClick={() => match(o.pricePence, o.retailer)}>Match</button>
                  </li>
                ))}
                {ai.rrp && !ai.marketOffers?.length && <li><span className="muted small">No other shop prices found</span><span /><span /></li>}
              </ul>
            )}
          </div>

          <div className="price-src">
            <h3>On eBay right now</h3>
            {ebay?.configured === false ? (
              <p className="small muted">Needs eBay keys set up to search eBay.</p>
            ) : (
              <>
                <form className="row" onSubmit={(e) => { e.preventDefault(); typed.current = true; loadComps(); }} style={{ marginBottom: "0.6rem" }}>
                  <label className="sr-only" htmlFor="comp-q">Search eBay for</label>
                  <input id="comp-q" value={query} onChange={(e) => { typed.current = true; setQuery(e.target.value); }} placeholder="Brand and model" />
                  <button className="btn" disabled={loading || (!query.trim() && !gtin)}>{loading ? <span className="spinner" /> : <Icon name="search" size={16} />}Search</button>
                </form>
                {err && <p className="field-error">{err}</p>}
                {loading && !comps && <div className="stack-sm">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 34 }} />)}</div>}
                {comps && (comps.count === 0 ? (
                  <p className="small muted">No matching listings on eBay UK right now. Try just the brand and model.</p>
                ) : (
                  <>
                    <p className="small" style={{ marginBottom: "0.5rem" }}>
                      {comps.count} {comps.count === 1 ? "listing" : "listings"}
                      {comps.matchedBy === "barcode" ? ", matched by barcode" : comps.matchedBy === "search (any condition)" ? ", including used (none new)" : ""}.
                      {" "}Cheapest <strong>{formatPence(comps.min)}</strong>, typical <strong>{formatPence(comps.median)}</strong>.
                      {comps.median != null && <> <button className="textbtn" onClick={() => match(comps.median!, "typical eBay price")}>Match typical</button></>}
                    </p>
                    <ul className="offer-list">
                      {comps.comps.slice(0, 6).map((c, i) => (
                        <li key={i} className="comp">
                          {safeUrl(c.url) ? <a href={safeUrl(c.url)} target="_blank" rel="noreferrer" title={c.title}>{c.title}</a> : <span className="clamp-1">{c.title}</span>}
                          <span className={`cond ${isPlainNew(c.condition) ? "cond-new" : "cond-other"}`} title={c.condition || "Condition not stated"}>{shortCondition(c.condition)}</span>
                          <span className="amt">
                            {formatPence(c.totalPence)}
                            <small>{c.postagePence ? `incl. ${formatPence(c.postagePence)} post` : c.postagePence === 0 ? "free post" : "post not stated"}</small>
                          </span>
                          <button className="btn btn-sm" onClick={() => match(c.totalPence, "eBay listing")}>Match</button>
                        </li>
                      ))}
                    </ul>
                  </>
                ))}
                <p className="small" style={{ marginTop: "0.6rem" }}>
                  <a className="link" href={ebaySearch(true)} target="_blank" rel="noreferrer">Recently sold on eBay</a>
                  <span className="muted"> and </span>
                  <a className="link" href={ebaySearch(false)} target="_blank" rel="noreferrer">all live listings</a>
                </p>
              </>
            )}
          </div>
        </div>
        {ebayOn && <p className="tiny muted">Match sets your price so the eBay buyer&apos;s total (your price, buyer protection and postage) equals that amount.</p>}
      </div>
    </section>
  );
}

type Mark = { x: number; label: string; amount: number; lane: "above" | "below"; align?: "l" | "c" | "r" };

function Ruler({ ai, comps, you }: { ai: ListingDraft["ai"]; comps: Comps | null; you: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width || 600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const model = useMemo(() => {
    const vals: number[] = [];
    if (ai.rrp) vals.push(ai.rrp.pricePence);
    const shop = ai.marketOffers?.length ? Math.min(...ai.marketOffers.map((o) => o.pricePence)) : null;
    if (shop) vals.push(shop);
    const compTotals = (comps?.comps ?? []).map((c) => c.totalPence);
    vals.push(...compTotals);
    if (ai.priceEstimate) vals.push(ai.priceEstimate.lowPence, ai.priceEstimate.highPence);
    if (you) vals.push(you);
    if (vals.length < 2) return null;
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (hi - lo < 200) { lo -= 100; hi += 100; }
    const pad = (hi - lo) * 0.06;
    lo -= pad;
    hi += pad;
    const x = (v: number) => ((v - lo) / (hi - lo)) * 100;

    const marks: Mark[] = [];
    if (ai.rrp) marks.push({ x: x(ai.rrp.pricePence), label: "RRP", amount: ai.rrp.pricePence, lane: "above" });
    if (shop) marks.push({ x: x(shop), label: "Cheapest shop", amount: shop, lane: "above" });
    if (comps?.min != null && comps.count) marks.push({ x: x(comps.min), label: "eBay cheapest", amount: comps.min, lane: "below" });
    if (comps?.median != null && comps.count > 2) marks.push({ x: x(comps.median), label: "eBay typical", amount: comps.median, lane: "below" });
    // Keep labels apart (measured in pixels, as edge labels hang to one side): move a crowded
    // label to the other lane, or drop its text and keep just the tick.
    const W = Math.max(240, width);
    const alignOf = (m: Mark): Mark["align"] => ((m.x / 100) * W < 48 ? "l" : (m.x / 100) * W > W - 48 ? "r" : "c");
    const span = (m: Mark): [number, number] => {
      const w = Math.max(m.label.length, 7) * 6.6 + 10;
      const cx = (m.x / 100) * W;
      return m.align === "l" ? [cx - 4, cx - 4 + w] : m.align === "r" ? [cx + 4 - w, cx + 4] : [cx - w / 2, cx + w / 2];
    };
    const placed: Mark[] = [];
    for (const m0 of [...marks].sort((a, b) => a.x - b.x)) {
      const m = { ...m0, align: alignOf(m0) };
      const [a, b] = span(m);
      const clash = (lane: Mark["lane"]) =>
        placed.some((p) => {
          if (p.lane !== lane || !p.label) return false;
          const [c, d] = span(p);
          return a < d + 6 && c < b + 6;
        });
      if (!clash(m.lane)) placed.push(m);
      else if (!clash(m.lane === "above" ? "below" : "above")) placed.push({ ...m, lane: m.lane === "above" ? "below" : "above" });
      else placed.push({ ...m, label: "" });
    }
    return {
      x,
      marks: placed,
      comps: (comps?.comps ?? []).map((c) => ({ x: x(c.totalPence), used: !isPlainNew(c.condition), t: `${formatPence(c.totalPence)}: ${c.title}` })),
      band: ai.priceEstimate ? { l: x(ai.priceEstimate.lowPence), r: x(ai.priceEstimate.highPence) } : null,
      you: you ? x(you) : null,
    };
  }, [ai, comps, you, width]);

  if (!model) return null;
  return (
    <div ref={box}>
      <div className="ruler" role="img" aria-label={`Price comparison${you ? `: your buyer total ${formatPence(you)}` : ""}`}>
        <div className="ruler-track">
          {model.band && <div className="ruler-band" style={{ left: `${model.band.l}%`, width: `${Math.max(1, model.band.r - model.band.l)}%` }} />}
          {model.comps.map((c, i) => <span key={i} className={`ruler-comp${c.used ? " used" : ""}`} style={{ left: `${c.x}%` }} title={c.t} />)}
        </div>
        {model.marks.map((m) => (
          <div key={`${m.amount}-${m.lane}-${m.label}`} className={`ruler-mark ${m.lane}${m.align === "l" ? " edge-l" : m.align === "r" ? " edge-r" : ""}`} style={{ left: `${m.x}%` }}>
            {m.label && <span className="lbl">{m.label}<small>{formatPence(m.amount)}</small></span>}
          </div>
        ))}
        {model.you != null && (
          <>
            <span className="ruler-you-tick" style={{ left: `${model.you}%` }} aria-hidden />
            <div className="ruler-you" style={{ left: `${Math.min(92, Math.max(8, model.you))}%` }} title="What your buyer pays">
              <Sticker pence={you} />
            </div>
          </>
        )}
      </div>
      <div className="ruler-legend">
        {model.you != null && <span><i className="you" />What your buyer pays</span>}
        {model.comps.length > 0 && <span><i />eBay listing, new</span>}
        {model.comps.some((c) => c.used) && <span><i className="used" />eBay listing, other condition</span>}
        {model.band && <span><i className="band" />AI suggested range</span>}
      </div>
    </div>
  );
}
