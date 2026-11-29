"use client";
import { useEffect, useMemo, useState } from "react";
import { ebayBuyerTotal, itemPriceForBuyerTotal } from "@/lib/fees";
import { contentHash, formatPence, isOverridden, parsePounds, resolveListing, setOverride } from "@/lib/listing/resolve";
import { platformState, stateDot, stateLabel } from "@/lib/listing/summary";
import { PLATFORMS, type ListingDraft, type Platform } from "@/lib/listing/types";
import type { Issue } from "@/lib/listing/validate";
import { Icon } from "../ui/Icon";
import { useUi } from "../ui/UiProvider";
import { useEditor, PLATFORM_NAME, type Tab } from "./context";

const INHERITED = new Set(["title", "description", "pricePence", "quantity", "condition", "brand", "photoIds"]);

/** Where an issue can be fixed: the platform tab for platform settings/overrides, else Shared. */
export function tabForIssue(draft: ListingDraft, i: Issue): Tab {
  const o = draft.platforms[i.platform].overrides;
  if (i.field.startsWith("attr:")) {
    const name = i.field.slice(5);
    const required = i.platform === "ebay" && draft.platforms.ebay.fields.requiredAspects.includes(name);
    return o.attributes && name in o.attributes ? i.platform : required ? "ebay" : "shared";
  }
  if (i.field === "photoIds") return "shared";
  if (INHERITED.has(i.field)) return i.field in o ? i.platform : "shared";
  return i.platform;
}

export function PriceBlock() {
  const { draft, update, postagePence, ebay } = useEditor();
  const { toast } = useUi();
  const price = draft.shared.pricePence;
  const [txt, setTxt] = useState(price == null ? "" : (price / 100).toFixed(2));
  const [target, setTarget] = useState("");
  useEffect(() => {
    if (parsePounds(txt) !== price) setTxt(price == null ? "" : (price / 100).toFixed(2));
  }, [price]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPrice = (p: number | null) =>
    update((d) => ({ ...d, shared: { ...d.shared, pricePence: p }, ai: { ...d.ai, provenance: { ...d.ai.provenance, pricePence: "user" } } }));

  const ebayOn = draft.platforms.ebay.enabled;
  const ebayPrice = ebayOn ? resolveListing(draft, "ebay").pricePence : null;
  const t = ebayPrice ? ebayBuyerTotal(ebayPrice, postagePence ?? 0) : null;
  const policyName = ebay?.policies?.fulfillment.find((p) => p.id === draft.platforms.ebay.fields.fulfillmentPolicyId)?.name;
  const own = PLATFORMS.filter((p) => draft.platforms[p].enabled && isOverridden(draft, p, "pricePence"));

  function setTargetPrice() {
    const allIn = parsePounds(target);
    if (!allIn) return;
    const item = itemPriceForBuyerTotal(allIn, postagePence ?? 0);
    if (isOverridden(draft, "ebay", "pricePence")) update((d) => setOverride(d, "ebay", "pricePence", item));
    else setPrice(item);
    setTarget("");
    toast(`Price set to ${formatPence(item)}. The eBay buyer pays ${formatPence(ebayBuyerTotal(item, postagePence ?? 0).totalPence)} in total.`);
  }

  return (
    <section className="panel price-block" aria-label="Price">
      <div className="label-row">
        <label className="field-label" htmlFor="aside-price">Your price</label>
        {draft.shared.quantity > 1 && <span className="tag tag-line num">{draft.shared.quantity} in stock</span>}
      </div>
      <label className={`sticker sticker-lg${price == null ? " empty" : ""}`}>
        <span className="cur">£</span>
        <input
          id="aside-price"
          inputMode="decimal"
          value={txt}
          placeholder="0.00"
          style={{ width: `${Math.max(4, txt.length) + 0.3}ch` }}
          aria-label="Your price in pounds"
          onChange={(e) => { setTxt(e.target.value); setPrice(parsePounds(e.target.value)); }}
          onBlur={() => price != null && setTxt((price / 100).toFixed(2))}
        />
      </label>

      {ebayOn && (
        <>
          <dl className="breakdown">
            <dt>{isOverridden(draft, "ebay", "pricePence") ? "eBay price" : "Your price"}</dt>
            <dd>{formatPence(ebayPrice)}</dd>
            <dt>Buyer protection</dt>
            <dd>{t ? formatPence(t.protectionPence) : "—"}</dd>
            <dt title={policyName}>Postage{policyName ? "" : " (choose a policy)"}</dt>
            <dd>{postagePence == null ? "—" : postagePence === 0 ? "Free" : formatPence(postagePence)}</dd>
            <dt className="total">eBay buyer pays</dt>
            <dd className="total">{t ? formatPence(t.totalPence) : "—"}</dd>
          </dl>
          <form className="target" onSubmit={(e) => { e.preventDefault(); setTargetPrice(); }}>
            <label htmlFor="target-total">Make the buyer pay</label>
            <span className="affix"><span>£</span><input id="target-total" inputMode="decimal" placeholder={t ? (t.totalPence / 100).toFixed(2) : "79.99"} value={target} onChange={(e) => setTarget(e.target.value)} /></span>
            <button className="btn btn-sm" disabled={!parsePounds(target)}>Set</button>
          </form>
        </>
      )}
      {own.length > 0 && (
        <p className="tiny muted" style={{ marginTop: "0.75rem" }}>
          Own prices: {own.map((p, i) => <span key={p}>{i ? ", " : ""}{PLATFORM_NAME[p]} {formatPence(resolveListing(draft, p).pricePence)}</span>)}
        </p>
      )}
    </section>
  );
}

/** Which marketplaces to sell on, what's left to fix, and the one button that publishes. */
export function PublishPanel() {
  const { draft, update, rows, issues, setTab, focusField, openReview, flush } = useEditor();
  const enabled = PLATFORMS.filter((p) => draft.platforms[p].enabled);
  const all = enabled.flatMap((p) => issues[p]);
  const group = (sev: Issue["severity"]) => {
    const m = new Map<string, { issue: Issue; platforms: Platform[] }>();
    for (const i of all.filter((x) => x.severity === sev)) {
      const g = m.get(i.message);
      if (g) g.platforms.push(i.platform);
      else m.set(i.message, { issue: i, platforms: [i.platform] });
    }
    return [...m.values()];
  };
  const errors = group("error");
  const warnings = group("warning");
  const live = rows.find((r) => r.platform === "ebay")?.status === "published";
  const where = (ps: Platform[]) => (ps.length === enabled.length && ps.length > 1 ? "All marketplaces" : ps.map((p) => PLATFORM_NAME[p]).join(", "));

  return (
    <section className="panel" aria-labelledby="publish-h">
      <div className="panel-head"><h2 id="publish-h">Sell on</h2></div>
      <ul className="sell-on" style={{ marginTop: "0.6rem" }}>
        {PLATFORMS.map((p) => {
          const on = draft.platforms[p].enabled;
          const st = platformState(draft, p, rows.find((r) => r.platform === p), issues[p]);
          const shown = on || st.kind === "live" || st.kind === "posted" ? st : null;
          return (
            <li key={p}>
              <span className="switch">
                <input type="checkbox" role="switch" checked={on} aria-label={`Sell on ${PLATFORM_NAME[p]}`}
                  onChange={(e) => update((d) => ({ ...d, platforms: { ...d.platforms, [p]: { ...d.platforms[p], enabled: e.target.checked } } }))} />
                <span />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="name">{p === "ebay" ? "eBay UK" : p === "facebook" ? "Facebook Marketplace" : "Vinted"}</div>
                <div className="state">
                  {shown ? <><span className={`dot ${stateDot(shown)}`} />{stateLabel(shown, p)}</> : p === "ebay" ? "Publishes for you" : "You post it, it's prepared for you"}
                </div>
              </div>
              {st.kind === "live" && st.url ? (
                <a className="btn btn-sm" href={st.url} target="_blank" rel="noreferrer">View</a>
              ) : on ? (
                <button className="btn btn-sm btn-ghost" onClick={() => setTab(p)}>Edit</button>
              ) : <span />}
            </li>
          );
        })}
      </ul>
      <div className="panel-body stack" style={{ borderTop: "1px solid var(--line)" }}>
        {enabled.length === 0 ? (
          <p className="small muted">Switch on at least one marketplace.</p>
        ) : errors.length === 0 ? (
          <p className="small row"><Icon name="check" className="ok-text" />Everything required is filled in.</p>
        ) : (
          <div>
            <p className="small strong" style={{ marginBottom: "0.3rem" }}>{errors.length === 1 ? "1 thing to fix first" : `${errors.length} things to fix first`}</p>
            <ul className="problems">
              {errors.slice(0, 5).map(({ issue, platforms }) => (
                <li key={issue.message}>
                  <button onClick={() => focusField(tabForIssue(draft, issue), issue.field)}>
                    <span className="dot dot-bad" />
                    <span>{issue.message}<span className="where">{where(platforms)}</span></span>
                  </button>
                </li>
              ))}
            </ul>
            {errors.length > 5 && <p className="tiny muted" style={{ marginTop: "0.25rem", paddingLeft: "0.45rem" }}>and {errors.length - 5} more</p>}
          </div>
        )}
        {warnings.length > 0 && (
          <details>
            <summary>{warnings.length === 1 ? "1 thing to double-check" : `${warnings.length} things to double-check`}</summary>
            <ul className="problems">
              {warnings.map(({ issue, platforms }) => (
                <li key={issue.message}>
                  <button onClick={() => focusField(tabForIssue(draft, issue), issue.field)}>
                    <span className="dot dot-warn" />
                    <span>{issue.message}<span className="where">{where(platforms)}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <button className="btn btn-primary btn-lg btn-block" disabled={enabled.length === 0} onClick={async () => { await flush(); openReview(); }}>
          {live ? "Review" : "Review and publish"}
        </button>
      </div>
    </section>
  );
}

type Live = { live: boolean; listingStatus: string | null; availableQuantity: number | null; soldQuantity: number | null; pricePence: number | null; url: string | null; onHold: boolean };

/** Managing the eBay listing after it's live: status, update, sold elsewhere, end, relist. */
export function EbayLive() {
  const { id, draft, update, getDraft, rows, flush, reload, openReview } = useEditor();
  const { toast, confirm } = useUi();
  const row = rows.find((r) => r.platform === "ebay");
  const [status, setStatus] = useState<Live | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState<"" | "update" | "end" | "sold">("");
  const [hash, setHash] = useState<string | null>(null);

  const resolved = useMemo(() => resolveListing(draft, "ebay"), [draft]);
  useEffect(() => {
    let off = false;
    contentHash(resolved).then((h) => !off && setHash(h));
    return () => { off = true; };
  }, [resolved]);

  async function check(quiet = false) {
    setChecking(true);
    try {
      const r = await fetch(`/api/listings/${id}/ebay`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setStatus(j);
      if (!quiet) toast(j.live ? "eBay listing is live" : "This listing isn't live on eBay");
      if ((row?.status === "published") !== j.live) await reload();
    } catch (e) {
      if (!quiet) toast((e as Error).message || "Couldn't check eBay", { tone: "bad" });
    }
    setChecking(false);
  }

  useEffect(() => {
    if (row && (row.status === "published" || row.status === "uncertain")) check(true);
  }, [row?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!row || !["published", "ended", "failed", "uncertain"].includes(row.status)) return null;

  async function revise(h: string) {
    setBusy("update");
    try {
      const r = await fetch(`/api/listings/${id}/ebay`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "revise", hash: h }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "eBay didn't accept the update");
      toast("eBay listing updated");
      await reload();
      check(true);
    } catch (e) {
      toast((e as Error).message, { tone: "bad", duration: 9000 });
    }
    setBusy("");
  }

  async function onUpdate() {
    const t = resolved.pricePence ? ebayBuyerTotal(resolved.pricePence, 0) : null;
    const ebayQty = status?.availableQuantity;
    const qtyChanges = ebayQty != null && ebayQty !== resolved.quantity;
    const ok = await confirm({
      title: "Update the eBay listing?",
      body: (
        <div className="stack-sm">
          <p className="muted">The live listing will change to match this item now:</p>
          <dl className="facts">
            <dt>Title</dt><dd>{resolved.title}</dd>
            <dt>Price</dt><dd>{formatPence(resolved.pricePence)}{t ? ` (plus buyer protection and postage)` : ""}</dd>
            <dt>Quantity</dt><dd>{resolved.quantity}{qtyChanges ? ` (eBay shows ${ebayQty} now)` : ""}</dd>
            <dt>Photos</dt><dd>{resolved.photos.length}</dd>
          </dl>
          {qtyChanges && ebayQty! < resolved.quantity && (
            <div className="note note-warn"><Icon name="alert" /><span className="small">eBay has {ebayQty} left, probably because some sold on eBay. Updating sets it back to {resolved.quantity}. Lower the quantity here first if you don&apos;t have that many.</span></div>
          )}
        </div>
      ),
      confirmLabel: "Update on eBay",
    });
    if (!ok) return;
    if (!(await flush())) return toast("Save failed, so nothing was sent to eBay. Try again.", { tone: "bad" });
    await revise(await contentHash(resolveListing(getDraft(), "ebay")));
  }

  async function end(reason: "seller" | "sold") {
    setBusy(reason === "sold" ? "sold" : "end");
    try {
      const r = await fetch(`/api/listings/${id}/ebay`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "end" }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "eBay didn't end the listing");
      toast(reason === "sold" ? "Marked as sold. The eBay listing has ended." : "eBay listing ended");
      await reload();
      setStatus(null);
    } catch (e) {
      toast((e as Error).message, { tone: "bad", duration: 9000 });
    }
    setBusy("");
  }

  async function onEnd() {
    const ok = await confirm({
      title: "End the eBay listing?",
      body: "It comes off eBay straight away. The item stays here, so you can relist it later with one click.",
      confirmLabel: "End listing",
      danger: true,
    });
    if (ok) end("seller");
  }

  async function onSoldElsewhere() {
    const qty = resolved.quantity;
    if (qty <= 1) {
      const ok = await confirm({
        title: "Sold it somewhere else?",
        body: "This was the last one, so the eBay listing will end now to stop a second buyer paying for it.",
        confirmLabel: "End eBay listing",
        danger: true,
      });
      if (ok) end("sold");
      return;
    }
    const ebayQty = status?.availableQuantity;
    const ok = await confirm({
      title: "Sold one somewhere else?",
      body: `eBay will show ${qty - 1} available${ebayQty != null ? ` (it shows ${ebayQty} now)` : ` instead of ${qty}`}, so you can't oversell.`,
      confirmLabel: `Lower to ${qty - 1}`,
    });
    if (!ok) return;
    setBusy("sold");
    update((d) => (isOverridden(d, "ebay", "quantity") ? setOverride(d, "ebay", "quantity", qty - 1) : { ...d, shared: { ...d.shared, quantity: qty - 1 } }));
    if (!(await flush())) {
      setBusy("");
      return toast("Save failed, so nothing was sent to eBay. Try again.", { tone: "bad" });
    }
    await revise(await contentHash(resolveListing(getDraft(), "ebay")));
  }

  if (row.status === "ended")
    return (
      <section className="panel">
        <div className="panel-head"><h2>Ended on eBay</h2><span className="tag">Ended</span></div>
        <div className="panel-body stack">
          <p className="small muted">This item isn&apos;t on eBay any more. Relisting creates a fresh listing with what you have here now.</p>
          <button className="btn btn-block" onClick={async () => { await flush(); openReview(); }}><Icon name="refresh" size={16} />Relist on eBay</button>
        </div>
      </section>
    );

  if (row.status === "failed")
    return (
      <section className="panel">
        <div className="panel-head"><h2>eBay didn&apos;t publish</h2><span className="tag tag-bad">Failed</span></div>
        <div className="panel-body stack">
          <p className="small">{row.last_error?.message ?? "The last attempt failed."}</p>
          <p className="tiny muted">Fix what eBay said, then publish again. Nothing went live, so there&apos;s no duplicate risk.</p>
        </div>
      </section>
    );

  if (row.status === "uncertain")
    return (
      <section className="panel">
        <div className="panel-head"><h2>Check eBay</h2><span className="tag tag-warn">Unconfirmed</span></div>
        <div className="panel-body stack">
          <p className="small">The connection dropped while publishing, so it may or may not be live. Checking asks eBay directly. Nothing is sent twice.</p>
          <button className="btn btn-block" onClick={() => check()} disabled={checking}>{checking ? <span className="spinner" /> : <Icon name="refresh" size={16} />}Check with eBay</button>
        </div>
      </section>
    );

  const changed = hash && row.content_hash && hash !== row.content_hash;
  const sold = status?.soldQuantity ?? null;
  const lstat = status?.listingStatus;
  return (
    <section className="panel live-box" aria-labelledby="live-h">
      <div className="panel-head">
        <h2 id="live-h">Live on eBay</h2>
        <button className="btn btn-ghost btn-icon btn-sm" onClick={() => check()} disabled={checking} aria-label="Refresh from eBay" title="Refresh from eBay">
          {checking ? <span className="spinner" /> : <Icon name="refresh" size={16} />}
        </button>
      </div>
      <div className="panel-body">
        {status && (
          <dl className="live-stats">
            <div><dt>Status</dt><dd className="small">{lstat === "OUT_OF_STOCK" ? "Out of stock" : lstat === "ACTIVE" ? "Active" : lstat ? lstat.toLowerCase().replace(/_/g, " ") : "—"}</dd></div>
            <div><dt>Available</dt><dd>{status.availableQuantity ?? "—"}</dd></div>
            <div><dt>Sold</dt><dd>{sold ?? "—"}</dd></div>
          </dl>
        )}
        {status?.onHold && <div className="note note-bad"><Icon name="alert" /><span className="small">eBay has put this listing on hold. Check your eBay messages.</span></div>}
        {status?.availableQuantity != null && status.availableQuantity < resolved.quantity && (sold ?? 0) > 0 && (
          <div className="note note-warn">
            <Icon name="info" />
            <div className="small">
              {status.availableQuantity === 0 ? (
                <>{sold} sold on eBay and none are left there. If you have no more, end the listing.</>
              ) : (
                <>
                  {sold} sold on eBay, so eBay has {status.availableQuantity} left but this item says {resolved.quantity}.{" "}
                  <button className="textbtn" onClick={() => update((d) => (isOverridden(d, "ebay", "quantity") ? setOverride(d, "ebay", "quantity", status.availableQuantity!) : { ...d, shared: { ...d.shared, quantity: status.availableQuantity! } }))}>Use {status.availableQuantity}</button>
                </>
              )}
            </div>
          </div>
        )}
        {changed ? (
          <p className="changed"><Icon name="info" size={16} />You&apos;ve changed this item since it went live. Update eBay to match.</p>
        ) : (
          <p className="small muted">The eBay listing matches what&apos;s here.</p>
        )}
        <button className={`btn btn-block ${changed ? "btn-primary" : ""}`} onClick={onUpdate} disabled={!!busy}>
          {busy === "update" ? <span className="spinner" /> : <Icon name="refresh" size={16} />}Update eBay listing
        </button>
        <button className="btn btn-block" onClick={onSoldElsewhere} disabled={!!busy}>
          {busy === "sold" ? <span className="spinner" /> : <Icon name="check" size={16} />}Sold one somewhere else
        </button>
        <div className="row between">
          {row.external_url && <a className="link small" href={row.external_url} target="_blank" rel="noreferrer">View on eBay</a>}
          <button className="textbtn danger small" onClick={onEnd} disabled={!!busy}>{busy === "end" ? "Ending…" : "End listing"}</button>
        </div>
      </div>
    </section>
  );
}
