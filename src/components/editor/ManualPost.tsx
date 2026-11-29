"use client";
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { formatPence, resolveListing } from "@/lib/listing/resolve";
import { CONDITION_LABEL, type ListingDraft, type ManualPlatform, type ResolvedListing } from "@/lib/listing/types";
import { blockingCount } from "@/lib/listing/validate";
import { shortDate } from "@/lib/format";
import { Icon } from "../ui/Icon";
import { useUi } from "../ui/UiProvider";
import { useEditor, PLATFORM_NAME } from "./context";

const isNew = (r: ResolvedListing) => r.condition === "new_sealed" || r.condition === "new_unsealed";

/** Description tailored for Facebook: collection and payment terms (assembled from the draft, no AI). */
export function facebookDescription(r: ResolvedListing<"facebook">): string {
  const f = r.fields;
  const lines = [r.description.trim(), ""];
  if (f.delivery === "collection") lines.push(`📍 Collection only${f.collectionLocation ? ` from ${f.collectionLocation}` : ""}`);
  else if (f.delivery === "both") lines.push(`📍 Collection${f.collectionLocation ? ` from ${f.collectionLocation}` : ""} or postage`);
  else lines.push("📦 Postage available");
  if (f.delivery !== "shipping") lines.push("💷 Cash on collection preferred, bank transfer also fine");
  lines.push(r.condition === "new_sealed" ? "✅ Brand new and sealed. No returns." : r.condition ? `✅ Condition: ${CONDITION_LABEL[r.condition]}. No returns.` : "No returns.");
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Description tailored for Vinted: condition up front, the specifics, single-item sale. */
export function vintedDescription(r: ResolvedListing<"vinted">): string {
  const parts = [r.description.trim(), ""];
  parts.push(r.condition === "new_sealed" ? "✨ Brand new and sealed, never used." : isNew(r) ? "✨ Brand new, never used." : r.condition ? `Condition: ${CONDITION_LABEL[r.condition]}.` : "");
  if (r.brand.trim()) parts.push(`Brand: ${r.brand.trim()}`);
  for (const [k, v] of Object.entries(r.attributes)) if (v.trim() && k.toLowerCase() !== "brand") parts.push(`${k}: ${v}`);
  parts.push("", "Sold as a single item, no bundles. No returns.");
  return parts.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const OPEN_URL: Record<ManualPlatform, string> = {
  facebook: "https://www.facebook.com/marketplace/create/item",
  vinted: "https://www.vinted.co.uk/items/new",
};

export function ManualPost({ platform }: { platform: ManualPlatform }) {
  const { draft, update, issues } = useEditor();
  const { toast } = useUi();
  const sb = useRef(supabaseBrowser()).current;
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const name = PLATFORM_NAME[platform];
  const r = resolveListing(draft, platform);
  const description = platform === "facebook" ? facebookDescription(r as ResolvedListing<"facebook">) : vintedDescription(r as ResolvedListing<"vinted">);
  const photos = r.photos.map((p, i) => ({
    url: sb.storage.from("photos").getPublicUrl(p.path).data.publicUrl,
    name: `${(r.title || "item").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 40) || "item"}-${i + 1}.${p.path.split(".").pop() || "jpg"}`,
  }));
  const posted = draft.manual[platform];
  const todo = blockingCount(issues[platform]);

  const rows: [string, string][] = [
    ["Title", r.title],
    ["Price", r.pricePence != null ? (r.pricePence / 100).toFixed(2) : ""],
    ["Description", description],
    ["Category", r.fields.category],
    ["Condition", r.condition ? CONDITION_LABEL[r.condition] : ""],
  ];
  if (platform === "vinted") {
    const f = (r as ResolvedListing<"vinted">).fields;
    rows.push(["Brand", r.brand], ["Size", f.size], ["Parcel size", f.parcelSize ? f.parcelSize[0].toUpperCase() + f.parcelSize.slice(1) : ""]);
  } else {
    const f = (r as ResolvedListing<"facebook">).fields;
    if (f.delivery !== "shipping") rows.push(["Location", f.collectionLocation]);
  }

  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} copied`);
    } catch {
      toast("Couldn't copy automatically. Select the text and copy it instead.", { tone: "bad" });
    }
  }

  // Fetch the photos ahead of time: phones only allow the share sheet straight after a tap.
  const ready = useRef<{ key: string; files: Promise<File[]> } | null>(null);
  const key = photos.map((p) => p.url).join("|");
  const loadFiles = () => {
    if (ready.current?.key !== key) {
      const files = Promise.all(
        photos.map(async (p) => {
          const b = await (await fetch(p.url)).blob();
          return new File([b], p.name, { type: b.type || "image/jpeg" });
        }),
      );
      files.catch(() => { if (ready.current?.files === files) ready.current = null; });
      ready.current = { key, files };
    }
    return ready.current.files;
  };
  useEffect(() => {
    if (photos.length) void loadFiles().catch(() => {});
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  async function savePhotos() {
    setBusy(true);
    try {
      const files = await loadFiles();
      // Phones: the share sheet saves straight to the camera roll, ready for the app.
      let shared = false;
      if (typeof navigator.canShare === "function" && navigator.canShare({ files })) {
        try {
          await navigator.share({ files, title: r.title });
          shared = true;
        } catch (e) {
          if ((e as Error).name === "AbortError") shared = true; // they closed the share sheet
        }
      }
      if (!shared) {
        for (const f of files) {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(f);
          a.download = f.name;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
          await new Promise((res) => setTimeout(res, 250));
        }
        toast(`${files.length === 1 ? "Photo" : `${files.length} photos`} downloaded`);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast("Couldn't save the photos. Open each one and save it instead.", { tone: "bad" });
    }
    setBusy(false);
  }

  const markPosted = () =>
    update((d) => ({ ...d, manual: { ...d.manual, [platform]: { postedAt: new Date().toISOString(), ...(/^https:\/\//i.test(link.trim()) ? { url: link.trim() } : {}) } } }));
  const unmark = () =>
    update((d: ListingDraft) => {
      const m = { ...d.manual };
      delete m[platform];
      return { ...d, manual: m };
    });

  return (
    <div className="stack">
      {posted ? (
        <div className="posted">
          <span className="row"><Icon name="check" /><strong>Posted on {name}</strong><span className="small muted">{shortDate(posted.postedAt)}</span></span>
          <span className="row">
            {posted.url && <a className="btn btn-sm" href={posted.url} target="_blank" rel="noreferrer"><Icon name="external" size={15} />Open</a>}
            <button className="btn btn-sm btn-ghost" onClick={unmark}>Not posted</button>
          </span>
        </div>
      ) : (
        <p className="small muted">
          {name} has no listing API for personal sellers, so you post this one yourself. Everything below is ready to copy, field by field.
          {todo > 0 && <strong className="warn-text"> Fix {todo === 1 ? "1 thing" : `${todo} things`} on this tab first.</strong>}
        </p>
      )}

      <div className="copy-list">
        {rows.map(([k, v]) => (
          <div className="copy-row" key={k}>
            <span className="k">{k}</span>
            <span className="v">{v || <span className="muted">Not set</span>}</span>
            {v && (k === "Title" || k === "Price" || k === "Description" || k === "Location") ? (
              <button className="btn btn-sm" onClick={() => copy(k, v)}><Icon name="copy" size={15} />Copy</button>
            ) : <span />}
          </div>
        ))}
      </div>

      {photos.length > 0 && (
        <div className="row wrap" style={{ alignItems: "center" }}>
          <div className="mini-thumbs">{photos.slice(0, 6).map((p) => <img key={p.url} src={p.url} alt="" />)}</div>
          <button className="btn" onClick={savePhotos} disabled={busy}>
            {busy ? <span className="spinner" /> : <Icon name="download" size={16} />}
            Save {photos.length === 1 ? "photo" : `${photos.length} photos`}
          </button>
        </div>
      )}

      <div className="row wrap">
        <a className="btn" href={OPEN_URL[platform]} target="_blank" rel="noreferrer"><Icon name="external" size={16} />Open {name}</a>
        <button className="btn" onClick={() => copy("Full listing", `${r.title}\n\n${formatPence(r.pricePence)}\n\n${description}`)}><Icon name="copy" size={16} />Copy everything</button>
      </div>

      {!posted && (
        <div className="inset stack-sm">
          <label className="field-label" htmlFor={`posted-${platform}`}>Posted it? Mark it here so your items list shows it.</label>
          <div className="row wrap">
            <input id={`posted-${platform}`} className="grow" style={{ flex: "1 1 220px" }} placeholder={`Link to the ${name} listing (optional)`} value={link} onChange={(e) => setLink(e.target.value)} />
            <button className="btn btn-primary" onClick={markPosted}><Icon name="check" size={16} />Mark as posted</button>
          </div>
        </div>
      )}
    </div>
  );
}
