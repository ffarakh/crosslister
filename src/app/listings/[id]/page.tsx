"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fid } from "@/components/Fields";
import { useCreateItem } from "@/components/NewItemButton";
import { ReviewModal } from "@/components/ReviewModal";
import { Sticker } from "@/components/Sticker";
import { AiSection, type AiRun } from "@/components/editor/AiSection";
import { EbayLive, PriceBlock, PublishPanel, tabForIssue } from "@/components/editor/Aside";
import { EditorCtx, type EbayStatus, type EditorApi, type Tab } from "@/components/editor/context";
import { ListingPanel } from "@/components/editor/ListingPanel";
import { PhotoPanel, usePhotoUpload } from "@/components/editor/PhotoPanel";
import { PricingPanel } from "@/components/editor/PricingPanel";
import { Icon } from "@/components/ui/Icon";
import { useUi } from "@/components/ui/UiProvider";
import { ebayBuyerTotal } from "@/lib/fees";
import { mergeAiDraft } from "@/lib/listing/merge";
import { normaliseDraft } from "@/lib/listing/normalise";
import { formatPence, resolveListing } from "@/lib/listing/resolve";
import type { PlatformRowLite } from "@/lib/listing/summary";
import { PLATFORMS, type ListingDraft, type Platform } from "@/lib/listing/types";
import { validatePlatform, type Issue } from "@/lib/listing/validate";
import { takeFiles } from "@/lib/pending";

type SaveState = "saved" | "saving" | "unsaved" | "error";

export default function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { toast, confirm } = useUi();
  const { create: createItem } = useCreateItem();

  const [draft, setDraft] = useState<ListingDraft | null>(null);
  const [rows, setRows] = useState<PlatformRowLite[]>([]);
  const [loadErr, setLoadErr] = useState("");
  const [save, setSave] = useState<SaveState>("saved");
  const [saveErr, setSaveErr] = useState("");
  const [tab, setTab] = useState<Tab>("shared");
  const [aiOn, setAiOn] = useState<boolean | null>(null);
  const [ebay, setEbay] = useState<EbayStatus | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [notes, setNotes] = useState("");
  const [aiRun, setAiRun] = useState<AiRun>({ busy: false, startedAt: null, error: "" });
  const [triedReview, setTriedReview] = useState(false);

  const latest = useRef<ListingDraft | null>(null);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<boolean> | null>(null);
  const pendingFiles = useRef<{ id: string; files: File[] } | null>(null);

  // ---------- loading & saving ----------
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/listings/${id}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't load this item");
      if (!dirty.current) {
        const d = normaliseDraft(j.draft);
        latest.current = d;
        setDraft(d);
      }
      setRows(j.platformRows ?? []);
    } catch (e) {
      setLoadErr((e as Error).message);
    }
  }, [id]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (inflight.current) await inflight.current;
    if (!dirty.current || !latest.current) return true;
    dirty.current = false;
    const body = JSON.stringify({ draft: latest.current });
    setSave("saving");
    const p = (async () => {
      try {
        const r = await fetch(`/api/listings/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `Save failed (${r.status})`);
        setSave(dirty.current ? "unsaved" : "saved");
        return true;
      } catch (e) {
        dirty.current = true;
        setSaveErr((e as Error).message === "Failed to fetch" ? "You're offline or the server didn't answer." : (e as Error).message);
        setSave("error");
        return false;
      }
    })();
    inflight.current = p;
    const ok = await p;
    inflight.current = null;
    return ok;
  }, [id]);

  const update = useCallback(
    (fn: (d: ListingDraft) => ListingDraft) => {
      const cur = latest.current;
      if (!cur) return;
      const next = fn(cur);
      latest.current = next;
      setDraft(next);
      dirty.current = true;
      setSave("unsaved");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), 800);
    },
    [flush],
  );

  const { upload, uploading } = usePhotoUpload(id, update);

  // ---------- AI ----------
  const runAi = useCallback(async () => {
    if (!(await flush())) return toast("Couldn't save your changes, so the AI draft didn't start. Try again.", { tone: "bad" });
    const before = structuredClone(latest.current!);
    setAiRun({ busy: true, startedAt: Date.now(), error: "" });
    try {
      const r = await fetch(`/api/listings/${id}/ai`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ notes }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `The AI request failed (${r.status})`);
      const merged = mergeAiDraft(before, latest.current!, normaliseDraft(j.draft));
      latest.current = merged;
      setDraft(merged);
      dirty.current = true;
      await flush();
      setAiRun({ busy: false, startedAt: null, error: "" });
      const n = merged.ai.questions.length + merged.ai.uncertainties.length;
      toast(n ? `Draft ready. ${n === 1 ? "One thing" : `${n} things`} to check.` : "Draft ready. Check it over, then set your price.");
    } catch (e) {
      const msg = (e as Error).message;
      setAiRun({ busy: false, startedAt: null, error: msg === "Failed to fetch" ? "The connection dropped. Check your internet, then try again." : msg });
    }
  }, [flush, id, notes, toast]);
  const runAiRef = useRef(runAi);
  runAiRef.current = runAi;

  // ---------- first load: item, features, eBay status, photos picked before the item existed ----------
  useEffect(() => {
    if (pendingFiles.current?.id !== id) pendingFiles.current = { id, files: takeFiles(id) };
    const features = fetch("/api/features").then((r) => r.json()).catch(() => ({ ai: false }));
    (async () => {
      const [, f] = await Promise.all([load(), features]);
      setAiOn(Boolean(f.ai));
      const files = pendingFiles.current?.id === id ? pendingFiles.current.files : [];
      if (pendingFiles.current) pendingFiles.current.files = [];
      if (!files.length || !latest.current) return;
      const res = await upload(files);
      if (res.failed.length) toast(`Couldn't upload ${res.failed.length === 1 ? "a photo" : `${res.failed.length} photos`}: ${res.failed[0]}`, { tone: "bad", duration: 7000 });
      if (res.ok && f.ai) runAiRef.current();
    })();
    fetch("/api/ebay/status").then((r) => r.json()).then(setEbay).catch(() => setEbay(null));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never lose edits: warn before closing the tab, and save when leaving the page in-app.
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        void flush();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", before);
    return () => {
      window.removeEventListener("beforeunload", before);
      if (dirty.current && latest.current)
        fetch(`/api/listings/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ draft: latest.current }), keepalive: true }).catch(() => {});
    };
  }, [id, flush]);

  // Paste images straight into the item (desktop).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (files.length) {
        e.preventDefault();
        upload(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [upload]);

  useEffect(() => {
    document.body.classList.add("has-bottombar");
    return () => document.body.classList.remove("has-bottombar");
  }, []);

  // ---------- derived ----------
  const issues = useMemo(() => {
    if (!draft) return { ebay: [], facebook: [], vinted: [] } as Record<Platform, Issue[]>;
    return Object.fromEntries(PLATFORMS.map((p) => [p, draft.platforms[p].enabled ? validatePlatform(draft, p) : []])) as Record<Platform, Issue[]>;
  }, [draft]);

  const postagePence = useMemo(() => {
    if (!draft) return null;
    const pol = ebay?.policies?.fulfillment.find((p) => p.id === draft.platforms.ebay.fields.fulfillmentPolicyId);
    return pol?.postagePence ?? null;
  }, [ebay, draft]);

  const focusField = useCallback((t: Tab, field: string) => {
    setTab(t);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const key = fid(t, field);
        const el = field === "photoIds" ? document.getElementById("photos-h") : document.getElementById(key) ?? document.querySelector<HTMLElement>(`[data-field="${key}"]`);
        if (!el) return;
        const box = (el.closest(".field, .spec") as HTMLElement | null) ?? el;
        box.scrollIntoView({ behavior: "smooth", block: "center" });
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) el.focus({ preventScroll: true });
        box.classList.remove("field-flash");
        void box.offsetWidth;
        box.classList.add("field-flash");
      }),
    );
  }, []);

  const api: EditorApi | null = useMemo(
    () =>
      draft
        ? {
            id,
            draft,
            update,
            getDraft: () => latest.current!,
            flush,
            issues,
            rows,
            reload: load,
            tab,
            setTab,
            focusField: (t: Tab, f: string) => { setTriedReview(true); focusField(t, f); },
            showErrors: triedReview || !!draft.ai.generatedAt || !!draft.shared.title.trim() || !!draft.shared.description.trim(),
            ebay,
            postagePence,
            openReview: () => { setTriedReview(true); setReviewing(true); },
          }
        : null,
    [id, draft, update, flush, issues, rows, load, tab, focusField, ebay, postagePence, triedReview],
  );

  if (loadErr && !draft)
    return (
      <main className="page narrow">
        <div className="panel empty-state">
          <h2>{/not found/i.test(loadErr) ? "This item doesn't exist" : "Couldn't open this item"}</h2>
          <p>{/not found/i.test(loadErr) ? "It may have been deleted, or it belongs to another account." : loadErr}</p>
          <div className="row">
            <Link href="/" className="btn">Back to items</Link>
            {!/not found/i.test(loadErr) && <button className="btn btn-primary" onClick={() => { setLoadErr(""); load(); }}>Try again</button>}
          </div>
        </div>
      </main>
    );

  if (!api || !draft)
    return (
      <main className="page">
        <div className="skeleton" style={{ height: 18, width: 80, marginBottom: 12 }} />
        <div className="skeleton" style={{ height: 34, width: "50%", marginBottom: 24 }} />
        <div className="editor">
          <div className="editor-main"><div className="skeleton" style={{ height: 380, borderRadius: 12 }} /><div className="skeleton" style={{ height: 240, borderRadius: 12 }} /></div>
          <div className="editor-aside"><div className="skeleton" style={{ height: 260, borderRadius: 12 }} /></div>
        </div>
      </main>
    );

  const ebayPrice = draft.platforms.ebay.enabled ? resolveListing(draft, "ebay").pricePence : null;
  const allIn = ebayPrice ? ebayBuyerTotal(ebayPrice, postagePence ?? 0).totalPence : null;
  const errorCount = new Set(PLATFORMS.filter((p) => draft.platforms[p].enabled).flatMap((p) => issues[p].filter((i) => i.severity === "error").map((i) => `${tabForIssue(draft, i)}|${i.message}`))).size;
  const anyOn = PLATFORMS.some((p) => draft.platforms[p].enabled);

  async function remove() {
    const ok = await confirm({ title: "Delete this item?", body: "The item and its photos are deleted from Crosslister. This can't be undone.", confirmLabel: "Delete item", danger: true });
    if (!ok) return;
    if (timer.current) clearTimeout(timer.current);
    const r = await fetch(`/api/listings/${id}`, { method: "DELETE" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return toast(j.error || "Couldn't delete the item", { tone: "bad" });
    dirty.current = false;
    toast("Item deleted");
    router.push("/");
  }

  async function duplicate() {
    if (!(await flush())) return toast("Couldn't save first, so nothing was copied.", { tone: "bad" });
    toast("Copying item and photos…");
    await createItem([], id);
  }

  return (
    <EditorCtx.Provider value={api}>
      <main className="page">
        <div className="editor-head">
          <div style={{ minWidth: 0 }}>
            <Link href="/" className="crumb"><Icon name="back" size={16} />Items</Link>
            <h1 className="clamp-2">{draft.shared.title.trim() || "New item"}</h1>
          </div>
          <SaveIndicator state={save} error={saveErr} onRetry={() => void flush()} />
        </div>

        <div className="editor">
          <div className="editor-main">
            <PhotoPanel upload={upload} uploading={uploading} ai={<AiSection enabled={aiOn} run={aiRun} onRun={runAi} notes={notes} setNotes={setNotes} uploading={uploading} />} />
            <PricingPanel />
            <ListingPanel />
          </div>
          <aside className="editor-aside" aria-label="Price and publishing">
            <PriceBlock />
            {rows.some((r) => r.platform === "ebay" && r.status !== "idle" && r.status !== "submitting" && r.status !== "blocked") ? (
              <>
                <EbayLive />
                <PublishPanel />
              </>
            ) : (
              <PublishPanel />
            )}
            <div className="row between" style={{ padding: "0 0.25rem" }}>
              <button className="textbtn quiet small" onClick={duplicate}>Duplicate item</button>
              <button className="textbtn danger small" onClick={remove}>Delete item</button>
            </div>
          </aside>
        </div>
      </main>

      <div className="bottombar">
        <Sticker pence={draft.shared.pricePence} />
        {allIn != null && <span className="small muted">eBay total {formatPence(allIn)}</span>}
        <button className="btn btn-primary" disabled={!anyOn} onClick={async () => { await flush(); setTriedReview(true); setReviewing(true); }}>
          Review{errorCount ? ` (${errorCount} to fix)` : " and publish"}
        </button>
      </div>

      {reviewing && <ReviewModal listingId={id} onClose={() => setReviewing(false)} onPublished={() => void load()} />}
    </EditorCtx.Provider>
  );
}

function SaveIndicator({ state, error, onRetry }: { state: SaveState; error: string; onRetry: () => void }) {
  if (state === "error")
    return (
      <span className="savestate bad" role="alert" title={error}>
        <Icon name="alert" size={16} />Not saved
        <button className="btn btn-sm" onClick={onRetry}>Retry</button>
      </span>
    );
  return (
    <span className="savestate" aria-live="polite">
      {state === "saving" ? <><span className="spinner" style={{ width: 13, height: 13 }} />Saving</> : state === "unsaved" ? "Editing" : <><Icon name="check" size={15} />Saved</>}
    </span>
  );
}
