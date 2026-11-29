"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { inferAspect } from "@/lib/listing/aspects";
import { formatPence } from "@/lib/listing/resolve";
import type { DeliveryMode, Platform, PlatformSpecific } from "@/lib/listing/types";
import { FieldShell, fid } from "../Fields";
import { Icon } from "../ui/Icon";
import { useEditor, type Update } from "./context";

function setFields<P extends Platform>(update: Update, p: P, patch: Partial<PlatformSpecific[P]>) {
  update((d) => ({ ...d, platforms: { ...d.platforms, [p]: { ...d.platforms[p], fields: { ...d.platforms[p].fields, ...patch } } } }));
}

function useIssue(platform: Platform) {
  const { issues, showErrors } = useEditor();
  return {
    err: (f: string) => (showErrors ? issues[platform].find((i) => i.field === f && i.severity === "error")?.message : undefined),
    warn: (f: string) => issues[platform].find((i) => i.field === f && i.severity === "warning")?.message,
  };
}

type Cat = { id: string; name: string; path: string };

export function EbaySettings() {
  const { draft, update, ebay } = useEditor();
  const f = draft.platforms.ebay.fields;
  const { err } = useIssue("ebay");
  const [q, setQ] = useState(draft.ai.categoryKeywords?.[0] ?? draft.shared.title.split(/\s+/).slice(0, 5).join(" "));
  const [cats, setCats] = useState<Cat[] | null>(null);
  const [catErr, setCatErr] = useState("");
  const [searching, setSearching] = useState(false);
  const [changing, setChanging] = useState(!f.categoryId);
  const auto = useRef(false);

  async function search(term = q) {
    if (!term.trim()) return;
    setSearching(true);
    setCatErr("");
    try {
      const j = await (await fetch(`/api/ebay/categories?q=${encodeURIComponent(term)}`)).json();
      if (j.error) setCatErr(j.error);
      else setCats(j.categories);
    } catch {
      setCatErr("Couldn't reach eBay. Check your connection and try again.");
    }
    setSearching(false);
  }

  // Suggest categories straight away when none is chosen yet.
  useEffect(() => {
    if (!f.categoryId && !auto.current && q.trim() && ebay?.configured !== false) {
      auto.current = true;
      search(q);
    }
  }, [f.categoryId, ebay?.configured]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Fetch a category's required item specifics + allowed values, pre-add blanks and auto-fill what we can infer. */
  async function loadAspects(categoryId: string, categoryPath: string) {
    const j = await (await fetch(`/api/ebay/aspects?categoryId=${categoryId}`)).json().catch(() => ({ error: "x" }));
    if (j.error) return;
    const required: string[] = j.required ?? [];
    const values: Record<string, string[]> = j.values ?? {};
    setFields(update, "ebay", { requiredAspects: required, aspectValues: values });
    update((d) => {
      const attrs = { ...d.shared.attributes };
      for (const a of required) {
        if (a.toLowerCase() === "brand") continue;
        if (!(a in attrs)) attrs[a] = "";
        if (!attrs[a]) {
          const guess = inferAspect(a, categoryPath, values[a] ?? []);
          if (guess) attrs[a] = guess;
        }
      }
      return { ...d, shared: { ...d.shared, attributes: attrs } };
    });
  }

  async function choose(c: Cat) {
    setCats(null);
    setChanging(false);
    setFields(update, "ebay", { categoryId: c.id, categoryName: c.path, requiredAspects: [], aspectValues: {} });
    await loadAspects(c.id, c.path);
  }

  // Items whose category was picked before allowed values were stored: load them once.
  useEffect(() => {
    if (f.categoryId && f.requiredAspects.length && !f.aspectValues) loadAspects(f.categoryId, f.categoryName);
  }, [f.categoryId]); // eslint-disable-line react-hooks/exhaustive-deps

  const policy = (key: "fulfillmentPolicyId" | "paymentPolicyId" | "returnPolicyId", label: string, opts: { id: string; name: string; postagePence?: number | null }[], hint?: string) => (
    <FieldShell id={fid("ebay", key)} label={label} error={err(key)} hint={hint}>
      <select id={fid("ebay", key)} value={f[key]} onChange={(e) => setFields(update, "ebay", { [key]: e.target.value })}>
        <option value="">Choose…</option>
        {opts.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
            {o.postagePence != null ? ` (${o.postagePence === 0 ? "free" : formatPence(o.postagePence)})` : ""}
          </option>
        ))}
      </select>
    </FieldShell>
  );

  const notConnected = ebay && !ebay.connected;

  return (
    <div className="field-grid">
      {notConnected && (
        <div className="note note-warn">
          <Icon name="plug" />
          <div className="grow">{ebay.configured === false ? ebay.message : "Connect your eBay account to choose postage, payment and returns policies."}</div>
          <Link href="/connections" className="btn btn-sm">Connections</Link>
        </div>
      )}

      <FieldShell id={fid("ebay", "categoryId")} label="eBay category" error={err("categoryId")}>
        {f.categoryId && !changing ? (
          <div className="chosen">
            <span className="grow" style={{ overflowWrap: "anywhere" }}>{f.categoryName || `Category ${f.categoryId}`}</span>
            <button type="button" className="btn btn-sm" onClick={() => { setChanging(true); if (!cats) search(); }}>Change</button>
          </div>
        ) : (
          <>
            <div className="row">
              <input id={fid("ebay", "categoryId")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="What is it? e.g. wireless headphones" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), search())} />
              <button type="button" className="btn" onClick={() => search()} disabled={!q.trim() || searching}>
                {searching ? <span className="spinner" /> : <Icon name="search" size={16} />}Find
              </button>
              {f.categoryId && <button type="button" className="btn btn-ghost" onClick={() => { setChanging(false); setCats(null); }}>Cancel</button>}
            </div>
            {catErr && <p className="field-error">{catErr}</p>}
            {cats && cats.length === 0 && <p className="field-hint">No suggestions. Try fewer words, like the product type.</p>}
            {cats && cats.length > 0 && (
              <ul className="picker" aria-label="Suggested categories">
                {cats.map((c) => {
                  const parts = c.path.split(" › ");
                  return (
                    <li key={c.id}>
                      <button type="button" onClick={() => choose(c)}>
                        <strong>{parts[parts.length - 1]}</strong>
                        {parts.length > 1 && <span className="path"> in {parts.slice(0, -1).join(" › ")}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </FieldShell>

      <div className="policy-grid">
        {policy("fulfillmentPolicyId", "Postage", ebay?.policies?.fulfillment ?? [], "Sets what the buyer pays for postage.")}
        {policy("paymentPolicyId", "Payment", ebay?.policies?.payment ?? [])}
        {policy("returnPolicyId", "Returns", ebay?.policies?.return ?? [])}
      </div>
      <FieldShell id={fid("ebay", "merchantLocationKey")} label="Item location" error={err("merchantLocationKey")} hint={<>Add or fix a location on <Link href="/connections" className="link">Connections</Link>.</>}>
        <select id={fid("ebay", "merchantLocationKey")} value={f.merchantLocationKey} onChange={(e) => setFields(update, "ebay", { merchantLocationKey: e.target.value })}>
          <option value="">Choose…</option>
          {(ebay?.locations ?? []).map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}
        </select>
      </FieldShell>
    </div>
  );
}

const FB_CATEGORIES = ["Electronics & computers", "Mobile phones", "Video games", "Clothing & shoes", "Health & beauty", "Toys & games", "Sports & outdoors", "Home & garden", "Household", "Jewellery & accessories", "Bags & luggage", "Baby & children", "Musical instruments", "Books, films & music", "Arts & crafts", "Office supplies", "Pet supplies", "Tools"];

export function FacebookSettings() {
  const { draft, update } = useEditor();
  const f = draft.platforms.facebook.fields;
  const { err } = useIssue("facebook");
  const modes: [DeliveryMode, string][] = [["collection", "Collection only"], ["both", "Collection or postage"], ["shipping", "Postage only"]];
  return (
    <div className="field-grid">
      <FieldShell id={fid("facebook", "category")} label="Facebook category" error={err("category")}>
        <input id={fid("facebook", "category")} list="fb-cats" value={f.category} onChange={(e) => setFields(update, "facebook", { category: e.target.value })} placeholder="Choose or type, e.g. Electronics & computers" />
        <datalist id="fb-cats">{FB_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
      </FieldShell>
      <FieldShell label="Delivery">
        <div className="choice" role="radiogroup" aria-label="Delivery">
          {modes.map(([m, label]) => (
            <label key={m}>
              <input type="radio" name="fb-delivery" checked={f.delivery === m} onChange={() => setFields(update, "facebook", { delivery: m })} />
              {label}
            </label>
          ))}
        </div>
      </FieldShell>
      {f.delivery !== "shipping" && (
        <FieldShell id={fid("facebook", "collectionLocation")} label="Collection area" error={err("collectionLocation")} hint="Town or area only, never your address. Set a default on your Profile.">
          <input id={fid("facebook", "collectionLocation")} value={f.collectionLocation} maxLength={60} onChange={(e) => setFields(update, "facebook", { collectionLocation: e.target.value })} placeholder="e.g. Stourbridge (DY8)" />
        </FieldShell>
      )}
    </div>
  );
}

const VINTED_CATEGORIES = ["Electronics", "Electronics › Audio", "Electronics › Video games & consoles", "Women › Clothing", "Women › Shoes", "Women › Beauty", "Men › Clothing", "Men › Shoes", "Men › Grooming", "Kids › Toys", "Home", "Entertainment › Books", "Hobbies & collectables", "Sports"];

export function VintedSettings() {
  const { draft, update } = useEditor();
  const f = draft.platforms.vinted.fields;
  const { err, warn } = useIssue("vinted");
  const sizes: [typeof f.parcelSize, string, string][] = [["small", "Small", "Fits a large envelope"], ["medium", "Medium", "Shoebox size"], ["large", "Large", "Moving box"]];
  return (
    <div className="field-grid">
      <FieldShell id={fid("vinted", "category")} label="Vinted category" error={err("category")}>
        <input id={fid("vinted", "category")} list="vinted-cats" value={f.category} onChange={(e) => setFields(update, "vinted", { category: e.target.value })} placeholder="Choose or type, e.g. Electronics › Audio" />
        <datalist id="vinted-cats">{VINTED_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
      </FieldShell>
      <div className="grid-2">
        <FieldShell id={fid("vinted", "size")} label="Size" error={err("size")} hint={warn("size") ?? "Use “One size” for things without a size."}>
          <input id={fid("vinted", "size")} value={f.size} onChange={(e) => setFields(update, "vinted", { size: e.target.value })} placeholder="e.g. UK 9, M, One size" />
        </FieldShell>
        <FieldShell id={fid("vinted", "parcelSize")} label="Parcel size" error={err("parcelSize")} hint="Vinted is postage only. Pick the size this item ships in.">
          <div className="choice" role="radiogroup" aria-label="Parcel size">
            {sizes.map(([v, label, hint]) => (
              <label key={v} title={hint}>
                <input type="radio" name="vinted-parcel" checked={f.parcelSize === v} onChange={() => setFields(update, "vinted", { parcelSize: v })} />
                {label}
              </label>
            ))}
          </div>
        </FieldShell>
      </div>
    </div>
  );
}
