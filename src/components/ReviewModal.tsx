"use client";
import { useEffect, useState } from "react";
import { ebayBuyerTotal } from "@/lib/fees";
import { formatPence } from "@/lib/listing/resolve";
import { CONDITION_LABEL, type ManualPlatform, type Platform, type ResolvedListing } from "@/lib/listing/types";
import type { Issue } from "@/lib/listing/validate";
import type { PlatformResult } from "@/lib/publish/orchestrator";
import { ManualPost } from "./editor/ManualPost";
import { useEditor, PLATFORM_NAME } from "./editor/context";
import { Dialog } from "./ui/Dialog";
import { Icon } from "./ui/Icon";

export type PlatformRow = {
  platform: Platform;
  status: string;
  external_id: string | null;
  external_url: string | null;
  last_error: { message?: string } | null;
};

type ReviewItem = {
  platform: Platform;
  resolved: ResolvedListing;
  photoUrls: (string | null)[];
  hash: string;
  issues: Issue[];
  integration: { status: string; note: string };
};

const FULL_NAME: Record<Platform, string> = { ebay: "eBay UK", facebook: "Facebook Marketplace", vinted: "Vinted" };

function delivery(r: ResolvedListing, policyName?: string, postage?: number | null): string {
  if (r.platform === "ebay") {
    const f = r.fields as ResolvedListing<"ebay">["fields"];
    if (!f.fulfillmentPolicyId) return "No postage policy chosen";
    return `${policyName ?? "Your postage policy"}${postage != null ? ` (${postage === 0 ? "free" : formatPence(postage)})` : ""}`;
  }
  if (r.platform === "facebook") {
    const f = r.fields as ResolvedListing<"facebook">["fields"];
    if (f.delivery === "shipping") return "Postage only";
    return `${f.delivery === "both" ? "Collection or postage" : "Collection only"}${f.collectionLocation ? `, ${f.collectionLocation}` : ""}`;
  }
  const f = r.fields as ResolvedListing<"vinted">["fields"];
  return f.parcelSize ? `Vinted postage, ${f.parcelSize} parcel` : "No parcel size chosen";
}

export function ReviewModal({ listingId, onClose, onPublished }: { listingId: string; onClose: () => void; onPublished: () => void }) {
  const { ebay, rows } = useEditor();
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [err, setErr] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [results, setResults] = useState<PlatformResult[] | null>(null);

  useEffect(() => {
    fetch(`/api/listings/${listingId}/review`)
      .then((r) => r.json())
      .then((j) => (j.error ? setErr(j.error) : setItems(j.platforms)))
      .catch(() => setErr("Couldn't prepare the review. Check your connection and try again."));
  }, [listingId]);

  const ready = items?.filter((i) => !i.issues.some((x) => x.severity === "error")) ?? [];
  const notReady = items?.filter((i) => i.issues.some((x) => x.severity === "error")) ?? [];
  const ebayLive = rows.find((r) => r.platform === "ebay")?.status === "published";

  async function publish() {
    setPublishing(true);
    setErr("");
    try {
      const reviewed = Object.fromEntries(ready.map((i) => [i.platform, i.hash]));
      const r = await fetch(`/api/listings/${listingId}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmed: true, reviewed }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Publishing failed");
      setResults(j.results);
      onPublished();
    } catch (e) {
      setErr((e as Error).message === "Failed to fetch" ? "The connection dropped. Nothing is published twice, so it's safe to try again." : (e as Error).message);
    }
    setPublishing(false);
  }

  const policy = (id: string) => ebay?.policies?.fulfillment.find((p) => p.id === id);

  if (results)
    return (
      <Dialog
        wide
        title="Published"
        description="Here's what happened on each marketplace."
        onClose={onClose}
        footer={<button className="btn btn-primary" onClick={onClose} data-autofocus>Done</button>}
      >
        <div className="stack">
          {[...results].sort((a, b) => (a.platform === "ebay" ? -1 : b.platform === "ebay" ? 1 : 0)).map((r) => <Result key={r.platform} r={r} />)}
        </div>
      </Dialog>
    );

  return (
    <Dialog
      wide
      title="Review and publish"
      description="This is exactly what each marketplace gets. eBay publishes for you; Facebook and Vinted come ready to paste."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Back to editing</button>
          <button className="btn btn-primary btn-lg" disabled={!ready.length || publishing || !items} onClick={publish} data-autofocus>
            {publishing ? <><span className="spinner" />Publishing</> : `Publish to selected platforms (${ready.length})`}
          </button>
        </>
      }
    >
      {err && <div className="note note-bad" role="alert" style={{ marginBottom: "1rem" }}><Icon name="alert" /><span>{err}</span></div>}
      {!items && !err && (
        <div className="review-grid" aria-busy="true">
          {[0, 1].map((i) => <div key={i} className="skeleton" style={{ height: 420, borderRadius: 12 }} />)}
        </div>
      )}
      {items && (
        <>
          <div className="review-grid">
            {items.map((i) => {
              const r = i.resolved;
              const errors = i.issues.filter((x) => x.severity === "error");
              const warns = i.issues.filter((x) => x.severity === "warning");
              const pol = i.platform === "ebay" ? policy((r.fields as ResolvedListing<"ebay">["fields"]).fulfillmentPolicyId) : undefined;
              const t = i.platform === "ebay" && r.pricePence ? ebayBuyerTotal(r.pricePence, pol?.postagePence ?? 0) : null;
              const photos = i.photoUrls.filter((u): u is string => !!u);
              const specs = Object.entries(r.attributes).filter(([, v]) => v.trim());
              return (
                <article key={i.platform} className="review-card" aria-label={FULL_NAME[i.platform]}>
                  <header>
                    <h3>{FULL_NAME[i.platform]}</h3>
                    {i.platform === "ebay" ? (
                      i.integration.status === "implemented" ? <span className="how auto"><Icon name="check" size={13} />Publishes for you</span> : <span className="how manual">Not connected</span>
                    ) : (
                      <span className="how manual">You post it</span>
                    )}
                  </header>
                  <div className="body">
                    {photos.length > 0 ? (
                      <div className="review-photos">
                        {photos.slice(0, 3).map((u, n) => <img key={n} src={u} alt={n === 0 ? "Cover photo" : ""} />)}
                        {photos.length > 3 && <span className="more">+{photos.length - 3}</span>}
                      </div>
                    ) : <p className="small bad-text">No photos</p>}
                    <h3>{r.title || <em className="muted">No title</em>}</h3>
                    <dl className="facts">
                      <dt>Price</dt>
                      <dd>
                        <strong>{formatPence(r.pricePence)}</strong>
                        {r.overridden.includes("pricePence") && <span className="muted"> ({PLATFORM_NAME[i.platform]} only)</span>}
                        {t && <div className="small muted">Buyer pays {formatPence(t.totalPence)} with buyer protection and postage</div>}
                      </dd>
                      <dt>Quantity</dt><dd>{r.quantity}</dd>
                      <dt>Condition</dt><dd>{r.condition ? CONDITION_LABEL[r.condition] : <span className="bad-text">Not set</span>}</dd>
                      {i.platform === "ebay" && <><dt>Category</dt><dd>{(r.fields as ResolvedListing<"ebay">["fields"]).categoryName || <span className="bad-text">Not chosen</span>}</dd></>}
                      <dt>Delivery</dt><dd>{delivery(r, pol?.name, pol?.postagePence)}</dd>
                      {r.brand && <><dt>Brand</dt><dd>{r.brand}</dd></>}
                      {specs.length > 0 && <><dt>Specifics</dt><dd>{specs.map(([k, v]) => `${k}: ${v}`).join(", ")}</dd></>}
                    </dl>
                    <details>
                      <summary>Description{r.overridden.includes("description") ? ` (${PLATFORM_NAME[i.platform]} only)` : ""}</summary>
                      <div className="desc-preview">{r.description}</div>
                    </details>
                    {(errors.length > 0 || warns.length > 0) && (
                      <ul className="issue-list">
                        {errors.map((x, n) => <li key={`e${n}`}><span className="dot dot-bad" />{x.message}</li>)}
                        {warns.map((x, n) => <li key={`w${n}`}><span className="dot dot-warn" />{x.message}</li>)}
                      </ul>
                    )}
                    {i.platform === "ebay" && ebayLive && <p className="small muted">Already live on eBay, so publishing won&apos;t create a second listing. Use “Update eBay listing” to change it.</p>}
                    {i.platform === "ebay" && i.integration.status !== "implemented" && <p className="small warn-text">{i.integration.note}</p>}
                  </div>
                </article>
              );
            })}
          </div>
          {notReady.length > 0 && (
            <div className="note note-warn" style={{ marginTop: "1rem" }}>
              <Icon name="alert" />
              <span>Not included until fixed: {notReady.map((i) => FULL_NAME[i.platform]).join(", ")}. The rest can go now.</span>
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}

function Result({ r }: { r: PlatformResult }) {
  const name = FULL_NAME[r.platform];
  switch (r.status) {
    case "published":
      return (
        <section className="result live">
          <div className="result-head">
            <span className="stamp">LIVE</span>
            <div className="grow">
              <h3>{name} listing is live</h3>
              <a className="link small" href={r.url} target="_blank" rel="noreferrer">View listing {r.externalId}</a>
            </div>
          </div>
          {r.warnings?.length ? <div className="result-body"><ul className="issue-list">{r.warnings.map((w) => <li key={w}><span className="dot dot-warn" />{w}</li>)}</ul></div> : null}
        </section>
      );
    case "already_published":
      return (
        <section className="result live">
          <div className="result-head">
            <span className="stamp plain">LIVE</span>
            <div className="grow">
              <h3>Already live on {name}</h3>
              <p className="small muted">Not sent again, so there&apos;s no duplicate. {r.url && <a className="link" href={r.url} target="_blank" rel="noreferrer">View listing</a>}</p>
            </div>
          </div>
        </section>
      );
    case "blocked":
      return (
        <section className="result">
          <div className="result-head">
            <span className="stamp plain">READY</span>
            <div className="grow">
              <h3>Ready for you to post on {name}</h3>
              <p className="small muted">{name} doesn&apos;t let apps post for personal sellers. Copy each field across, then mark it as posted.</p>
            </div>
          </div>
          <div className="result-body"><ManualPost platform={r.platform as ManualPlatform} /></div>
        </section>
      );
    case "uncertain":
      return (
        <section className="result uncertain">
          <div className="result-head">
            <span className="stamp warn">CHECK</span>
            <div className="grow"><h3>Not sure if it went live on {name}</h3><p className="small">{r.message}</p></div>
          </div>
        </section>
      );
    case "in_progress":
      return (
        <section className="result uncertain">
          <div className="result-head"><span className="stamp warn">WAIT</span><div className="grow"><h3>Already publishing to {name}</h3><p className="small">{r.message}</p></div></div>
        </section>
      );
    case "invalid":
      return (
        <section className="result failed">
          <div className="result-head"><span className="stamp bad">FIX</span><div className="grow"><h3>Not sent to {name}</h3><ul className="issue-list">{r.issues.filter((i) => i.severity === "error").map((i, n) => <li key={n}><span className="dot dot-bad" />{i.message}</li>)}</ul></div></div>
        </section>
      );
    case "failed":
      return (
        <section className="result failed">
          <div className="result-head">
            <span className="stamp bad">FAILED</span>
            <div className="grow">
              <h3>{name} didn&apos;t accept it</h3>
              <p className="small">{r.message}</p>
              <p className="tiny muted" style={{ marginTop: "0.3rem" }}>Nothing went live. Fix what {name} said, then publish again.</p>
            </div>
          </div>
        </section>
      );
  }
}
