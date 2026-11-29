"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { NewItemButton, useCreateItem } from "@/components/NewItemButton";
import { PlatformPill, Sticker } from "@/components/Sticker";
import { Icon } from "@/components/ui/Icon";
import { Menu } from "@/components/ui/Menu";
import { useUi } from "@/components/ui/UiProvider";
import { plural, timeAgo } from "@/lib/format";
import { normaliseDraft } from "@/lib/listing/normalise";
import { summarise, type PlatformRowLite } from "@/lib/listing/summary";
import { PLATFORMS, type ListingDraft } from "@/lib/listing/types";
import { isImage } from "@/lib/pending";
import { supabaseBrowser } from "@/lib/supabase/browser";

type ApiRow = { id: string; updated_at: string; data: unknown; platform_listings: PlatformRowLite[] };
type Item = { id: string; updatedAt: string; draft: ListingDraft; rows: PlatformRowLite[]; sum: ReturnType<typeof summarise>; cover: string | null };
type Filter = "all" | "drafts" | "live" | "problems";

export default function Items() {
  const router = useRouter();
  const { toast, confirm } = useUi();
  const { create, busy } = useCreateItem();
  const sb = useRef(supabaseBrowser()).current;
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState("");
  const [ebay, setEbay] = useState<{ connected?: boolean; configured?: boolean } | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  async function load() {
    try {
      const r = await fetch("/api/listings");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't load your items");
      setItems(
        (j.listings as ApiRow[]).map((row) => {
          const draft = normaliseDraft(row.data);
          const coverId = draft.shared.photoIds[0];
          const cover = draft.photos.find((p) => p.id === coverId) ?? draft.photos[0];
          return {
            id: row.id,
            updatedAt: row.updated_at,
            draft,
            rows: row.platform_listings ?? [],
            sum: summarise(draft, row.platform_listings ?? []),
            cover: cover ? sb.storage.from("photos").getPublicUrl(cover.path).data.publicUrl : null,
          };
        }),
      );
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  useEffect(() => {
    load();
    fetch("/api/ebay/status").then((r) => r.json()).then(setEbay).catch(() => setEbay(null));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Drop photos anywhere on the page to start a new item.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; depth.current++; setDragging(true); };
    const leave = (e: DragEvent) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false); };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []).filter(isImage);
      if (files.length) create(files);
      else toast("Drop photos (JPG, PNG, WebP or HEIC) to start an item.", { tone: "bad" });
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [create, toast]);

  const counts = useMemo(() => {
    const c = { all: 0, drafts: 0, live: 0, problems: 0 };
    for (const it of items ?? []) {
      c.all++;
      if (it.sum.isLive) c.live++;
      else c.drafts++;
      if (it.sum.hasProblem) c.problems++;
    }
    return c;
  }, [items]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (items ?? []).filter((it) => {
      if (filter === "drafts" && it.sum.isLive) return false;
      if (filter === "live" && !it.sum.isLive) return false;
      if (filter === "problems" && !it.sum.hasProblem) return false;
      if (!needle) return true;
      const hay = [it.draft.shared.title, it.draft.shared.brand, ...Object.values(it.draft.shared.attributes)].join(" ").toLowerCase();
      return needle.split(/\s+/).every((w) => hay.includes(w));
    });
  }, [items, q, filter]);

  const liveValue = useMemo(
    () =>
      (items ?? [])
        .filter((it) => it.sum.states.ebay.kind === "live")
        .reduce((s, it) => s + (it.draft.shared.pricePence ?? 0) * Math.max(1, it.draft.shared.quantity), 0),
    [items],
  );

  async function remove(it: Item) {
    const title = it.draft.shared.title || "this untitled item";
    const ok = await confirm({
      title: "Delete this item?",
      body: `“${title}” and its photos will be deleted from Crosslister. This can't be undone.`,
      confirmLabel: "Delete item",
      danger: true,
    });
    if (!ok) return;
    const r = await fetch(`/api/listings/${it.id}`, { method: "DELETE" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return toast(j.error || "Couldn't delete the item", { tone: "bad" });
    setItems((list) => list?.filter((x) => x.id !== it.id) ?? null);
    toast("Item deleted");
  }

  async function duplicate(it: Item) {
    toast("Copying item and photos…");
    await create([], it.id);
  }

  const noEbay = ebay && ebay.configured !== false && ebay.connected === false;

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Items</h1>
          {items && items.length > 0 && (
            <p className="sub summary-line">
              <strong>{plural(counts.all, "item")}</strong>, {counts.live} live
              {liveValue > 0 && (
                <>
                  , <strong>£{(liveValue / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> of stock listed on eBay
                </>
              )}
            </p>
          )}
        </div>
        {items && items.length > 0 && (
          <div className="row">
            <button className="btn hide-sm" onClick={() => create([])} disabled={busy}>Start without photos</button>
            <NewItemButton label="New item from photos" />
          </div>
        )}
      </div>

      {noEbay && (
        <div className="banner">
          <div>
            <strong>Connect eBay to publish from here.</strong>
            <p className="small muted">You can draft and price items now. Publishing to eBay needs your account connected once.</p>
          </div>
          <Link href="/connections" className="btn btn-primary btn-sm">Connect eBay</Link>
        </div>
      )}

      {err && (
        <div className="note note-bad" role="alert">
          <Icon name="alert" />
          <div className="grow">{err}</div>
          <button className="btn btn-sm" onClick={() => { setErr(""); load(); }}>Try again</button>
        </div>
      )}

      {items === null && !err && (
        <div className="ledger" aria-busy="true" aria-label="Loading items">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="ledger-row" style={{ opacity: 1 - i * 0.2 }}>
              <div className="skeleton" style={{ width: 64, height: 64 }} />
              <div className="stack-sm"><div className="skeleton" style={{ height: 16, width: "60%" }} /><div className="skeleton" style={{ height: 12, width: "35%" }} /></div>
              <div className="skeleton" style={{ width: 70, height: 26 }} />
              <span />
            </div>
          ))}
        </div>
      )}

      {items && items.length === 0 && (
        <EmptyState onFiles={(f) => create(f)} onBlank={() => create([])} busy={busy} />
      )}

      {items && items.length > 0 && (
        <>
          <div className="toolbar">
            <label className="search">
              <Icon name="search" size={17} />
              <span className="sr-only">Search items</span>
              <input type="search" placeholder="Search by title, brand or detail" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <div className="filters" role="group" aria-label="Show">
              {(["all", "drafts", "live", "problems"] as Filter[]).map((f) => (
                <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {f === "all" ? "All" : f === "drafts" ? "Drafts" : f === "live" ? "Live" : "Problems"}
                  <span className="n">{counts[f]}</span>
                </button>
              ))}
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="panel empty-state">
              <h2>No items match</h2>
              <p>{q ? `Nothing matches “${q}”${filter !== "all" ? " in this view" : ""}.` : "Nothing in this view yet."}</p>
              <button className="btn" onClick={() => { setQ(""); setFilter("all"); }}>Show all items</button>
            </div>
          ) : (
            <ul className="ledger">
              {shown.map((it) => (
                <Row key={it.id} it={it} onOpen={() => router.push(`/listings/${it.id}`)} onDelete={() => remove(it)} onDuplicate={() => duplicate(it)} />
              ))}
            </ul>
          )}
          <p className="tiny muted hide-sm" style={{ marginTop: "0.75rem" }}>Tip: drop photos anywhere on this page to start a new item.</p>
        </>
      )}

      {dragging && (
        <div className="page-drop" aria-hidden>
          <div><Icon name="image" size={26} />Drop photos to start a new item</div>
        </div>
      )}
    </main>
  );
}

function Row({ it, onOpen, onDelete, onDuplicate }: { it: Item; onOpen: () => void; onDelete: () => void; onDuplicate: () => void }) {
  const d = it.draft;
  const title = d.shared.title.trim();
  const pills = PLATFORMS.filter((p) => it.sum.states[p].kind !== "off");
  const ebayUrl = it.sum.states.ebay.kind === "live" ? it.sum.states.ebay.url : null;
  return (
    <li className="ledger-row">
      {it.cover ? <img className="thumb" src={it.cover} alt="" loading="lazy" /> : <span className="thumb thumb-ph"><Icon name="image" /></span>}
      <div className="ledger-main">
        <Link href={`/listings/${it.id}`} className={`ledger-title${title ? "" : " untitled"}`}>{title || "Untitled item"}</Link>
        <div className="ledger-meta">
          {pills.length === 0 && <span className="tiny muted">No marketplace selected</span>}
          {pills.map((p) => (
            <PlatformPill key={p} platform={p} state={it.sum.states[p]} href={p === "ebay" ? ebayUrl : null} />
          ))}
          <span className="ledger-when">Edited {timeAgo(it.updatedAt)}</span>
        </div>
      </div>
      <div className="ledger-price">
        <Sticker pence={d.shared.pricePence} />
        {d.shared.quantity > 1 && <span className="qty">{d.shared.quantity} in stock</span>}
      </div>
      <Menu label={`Actions for ${title || "untitled item"}`} trigger={<Icon name="more" />}>
        {(close) => (
          <>
            <button className="menu-item" role="menuitem" onClick={() => { close(); onOpen(); }}><Icon name="edit" />Open</button>
            <button className="menu-item" role="menuitem" onClick={() => { close(); onDuplicate(); }}><Icon name="duplicate" />Duplicate</button>
            {ebayUrl && <a className="menu-item" role="menuitem" href={ebayUrl} target="_blank" rel="noreferrer" onClick={close}><Icon name="external" />View on eBay</a>}
            <div className="menu-sep" role="separator" />
            <button className="menu-item danger" role="menuitem" onClick={() => { close(); onDelete(); }}><Icon name="trash" />Delete</button>
          </>
        )}
      </Menu>
    </li>
  );
}

function EmptyState({ onFiles, onBlank, busy }: { onFiles: (f: File[]) => void; onBlank: () => void; busy: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className="panel">
      <div className="panel-body">
        <div
          className={`dropzone${over ? " is-over" : ""}`}
          style={{ padding: "3.5rem 1.5rem" }}
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.current?.click())}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={() => setOver(false)}
        >
          <Icon name="camera" size={34} stroke={1.5} />
          <h2>List your first item</h2>
          <p className="muted" style={{ maxWidth: "44ch" }}>
            Add a few photos of it. The AI drafts the title, description and details from them, then you set the price and publish.
          </p>
          <span className="btn btn-primary btn-lg" aria-hidden>{busy ? <span className="spinner" /> : <Icon name="plus" />}Choose photos</span>
          <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) onFiles(f); }} />
        </div>
        <p className="small muted" style={{ textAlign: "center", marginTop: "0.9rem" }}>
          No photos yet? <button className="textbtn" onClick={onBlank} disabled={busy}>Start a blank item</button>
        </p>
      </div>
    </div>
  );
}
