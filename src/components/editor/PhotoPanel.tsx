"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { isImage } from "@/lib/pending";
import type { ListingDraft, Photo } from "@/lib/listing/types";
import { Icon } from "../ui/Icon";
import { useUi } from "../ui/UiProvider";
import { useEditor, type Update } from "./context";

const MAX_EDGE = 2000;
const MAX_PHOTOS = 24;
/** Instant previews for photos uploaded in this session (photo id → object URL). */
const localPreview = new Map<string, string>();

/** Downscale only (no filters, no retouching) so uploads are fast and fit marketplace/AI size limits. */
async function downscale(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.type === "image/jpeg") return file;
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b ?? file), "image/jpeg", 0.92));
  } catch {
    return file; // e.g. HEIC the browser can't decode — upload as-is
  }
}

export function usePhotoUpload(listingId: string, update: Update) {
  const sb = useRef(supabaseBrowser()).current;
  const [uploading, setUploading] = useState(0);

  const upload = useCallback(
    async (files: File[]): Promise<{ ok: number; failed: string[] }> => {
      const imgs = files.filter(isImage);
      const failed: string[] = files.filter((f) => !isImage(f)).map((f) => `${f.name} isn't a photo`);
      if (!imgs.length) return { ok: 0, failed };
      const { data: u } = await sb.auth.getUser();
      if (!u.user) return { ok: 0, failed: ["You're signed out. Sign in again to upload."] };
      setUploading((n) => n + imgs.length);
      let ok = 0;
      const one = async (file: File) => {
        try {
          const id = crypto.randomUUID();
          const blob = await downscale(file);
          const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : blob.type === "image/heic" ? "heic" : "jpg";
          const path = `${u.user!.id}/${listingId}/${id}.${ext}`;
          const { error } = await sb.storage.from("photos").upload(path, blob, { contentType: blob.type || "image/jpeg" });
          if (error) throw error;
          localPreview.set(id, URL.createObjectURL(blob));
          update((d) => ({ ...d, photos: [...d.photos, { id, path }], shared: { ...d.shared, photoIds: [...d.shared.photoIds, id] } }));
          ok++;
        } catch (e) {
          failed.push(`${file.name}: ${(e as Error).message}`);
        } finally {
          setUploading((n) => n - 1);
        }
      };
      // three at a time, in the order chosen
      const queue = [...imgs];
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
        while (queue.length) await one(queue.shift()!);
      }));
      return { ok, failed };
    },
    [sb, listingId, update],
  );

  return { upload, uploading };
}

export function photoSrc(sb: ReturnType<typeof supabaseBrowser>, p: Photo) {
  return localPreview.get(p.id) ?? sb.storage.from("photos").getPublicUrl(p.path).data.publicUrl;
}

export function PhotoPanel({ upload, uploading, ai }: { upload: (f: File[]) => Promise<{ ok: number; failed: string[] }>; uploading: number; ai: React.ReactNode }) {
  const { draft, update } = useEditor();
  const { toast } = useUi();
  const sb = useRef(supabaseBrowser()).current;
  const input = useRef<HTMLInputElement>(null);
  const [overAdd, setOverAdd] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  const ordered: Photo[] = draft.shared.photoIds.map((id) => draft.photos.find((p) => p.id === id)).filter((p): p is Photo => !!p);
  const room = MAX_PHOTOS - ordered.length;

  async function add(files: File[]) {
    if (!files.length) return;
    const take = files.slice(0, Math.max(0, room));
    if (take.length < files.length) toast(`eBay allows ${MAX_PHOTOS} photos, so only the first ${take.length} were added.`);
    const { failed } = await upload(take);
    if (failed.length) toast(`Couldn't upload ${failed.length === 1 ? "a photo" : `${failed.length} photos`}: ${failed[0]}`, { tone: "bad", duration: 7000 });
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= ordered.length || from === to) return;
    update((d) => {
      const ids = [...d.shared.photoIds];
      const [x] = ids.splice(from, 1);
      ids.splice(to, 0, x);
      return { ...d, shared: { ...d.shared, photoIds: ids } };
    });
  }

  function remove(p: Photo, index: number) {
    let snapshot: ListingDraft | null = null;
    update((d) => {
      snapshot = d;
      const drop = (ids?: string[]) => ids?.filter((i) => i !== p.id);
      const platforms = structuredClone(d.platforms);
      for (const k of Object.keys(platforms) as (keyof typeof platforms)[]) {
        const o = platforms[k].overrides;
        if (o.photoIds) o.photoIds = drop(o.photoIds);
      }
      return { ...d, platforms, photos: d.photos.filter((x) => x.id !== p.id), shared: { ...d.shared, photoIds: drop(d.shared.photoIds)! } };
    });
    let undone = false;
    toast(index === 0 ? "Cover photo removed" : "Photo removed", {
      action: {
        label: "Undo",
        onClick: () => {
          undone = true;
          const snap = snapshot as ListingDraft | null;
          if (!snap) return;
          update((d) => ({
            ...d,
            photos: d.photos.some((x) => x.id === p.id) ? d.photos : [...d.photos, p],
            shared: { ...d.shared, photoIds: insertAt(d.shared.photoIds, p.id, index) },
            platforms: snap.platforms,
          }));
        },
      },
      onClose: () => {
        if (!undone) sb.storage.from("photos").remove([p.path]).catch(() => {});
      },
    });
  }

  const onFilesDrop = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes("Files")) return false;
    e.preventDefault();
    add(Array.from(e.dataTransfer.files));
    return true;
  };

  const picker = (
    <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; add(f); }} />
  );

  return (
    <section className="panel" aria-labelledby="photos-h">
      <div className="panel-head">
        <div>
          <h2 id="photos-h">Photos</h2>
          <p className="sub">{ordered.length ? "The first photo is the cover. Drag to reorder." : "Your own photos are used as they are: resized, never edited."}</p>
        </div>
        {ordered.length > 0 && <span className="tag tag-line num">{ordered.length} of {MAX_PHOTOS}</span>}
      </div>
      <div className="panel-body">
        {ordered.length === 0 && !uploading ? (
          <div
            className={`dropzone${overAdd ? " is-over" : ""}`}
            role="button"
            tabIndex={0}
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.current?.click())}
            onDragOver={(e) => { e.preventDefault(); setOverAdd(true); }}
            onDragLeave={() => setOverAdd(false)}
            onDrop={(e) => { setOverAdd(false); onFilesDrop(e); }}
          >
            <Icon name="camera" size={30} stroke={1.5} />
            <strong>Add photos of the item</strong>
            <span className="small">Front, back, the label or barcode, and any marks. Drop them here or choose files.</span>
            <span className="btn btn-primary" aria-hidden><Icon name="plus" />Choose photos</span>
          </div>
        ) : (
          <div className={`photo-grid${ordered.length ? " has-cover" : ""}`}>
            {ordered.map((p, i) => (
              <figure
                key={p.id}
                className={`photo${dragFrom === i ? " dragging" : ""}${dragOver === i && dragFrom !== null && dragFrom !== i ? " drop-target" : ""}`}
                draggable
                onDragStart={(e) => { setDragFrom(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); }}
                onDragEnd={() => { setDragFrom(null); setDragOver(null); }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(i); }}
                onDrop={(e) => {
                  if (onFilesDrop(e)) return;
                  e.preventDefault();
                  if (dragFrom !== null) move(dragFrom, i);
                  setDragFrom(null);
                  setDragOver(null);
                }}
                style={{ margin: 0 }}
              >
                <img src={photoSrc(sb, p)} alt={`Photo ${i + 1}${i === 0 ? " (cover)" : ""}`} draggable={false} />
                {i === 0 && <span className="cover-tag">Cover</span>}
                <div className="photo-tools">
                  {i > 0 && <button type="button" onClick={() => move(i, 0)} aria-label={`Make photo ${i + 1} the cover`} title="Make cover"><Icon name="star" size={15} /></button>}
                  {i > 0 && <button type="button" onClick={() => move(i, i - 1)} aria-label={`Move photo ${i + 1} earlier`} title="Move earlier"><Icon name="left" size={15} /></button>}
                  {i < ordered.length - 1 && <button type="button" onClick={() => move(i, i + 1)} aria-label={`Move photo ${i + 1} later`} title="Move later"><Icon name="right" size={15} /></button>}
                  <button type="button" onClick={() => remove(p, i)} aria-label={`Remove photo ${i + 1}`} title="Remove"><Icon name="trash" size={15} /></button>
                </div>
              </figure>
            ))}
            {Array.from({ length: uploading }, (_, n) => (
              <div key={`up${n}`} className="photo photo-uploading" aria-label="Uploading photo"><span className="spinner" /></div>
            ))}
            {room > 0 && (
              <button
                type="button"
                className={`photo-add${overAdd ? " is-over" : ""}`}
                onClick={() => input.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setOverAdd(true); }}
                onDragLeave={() => setOverAdd(false)}
                onDrop={(e) => { setOverAdd(false); onFilesDrop(e); }}
              >
                <Icon name="plus" size={22} />
                Add photos
              </button>
            )}
          </div>
        )}
        {picker}
        {ai}
      </div>
    </section>
  );
}

function insertAt(ids: string[], id: string, index: number) {
  const rest = ids.filter((x) => x !== id);
  rest.splice(Math.min(index, rest.length), 0, id);
  return rest;
}
