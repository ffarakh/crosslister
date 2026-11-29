"use client";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { isImage, stashFiles } from "@/lib/pending";
import { Icon } from "./ui/Icon";
import { useUi } from "./ui/UiProvider";

/** Creates an item, optionally from photos. With photos, the editor uploads them and starts the AI draft. */
export function useCreateItem() {
  const router = useRouter();
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const create = useCallback(async (files: File[] = [], from?: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    const imgs = files.filter(isImage);
    if (files.length && !imgs.length) {
      busyRef.current = false;
      return toast("Those files aren't photos. Choose JPG, PNG, WebP or HEIC images.", { tone: "bad" });
    }
    setBusy(true);
    try {
      const r = await fetch("/api/listings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(from ? { from } : {}),
      });
      const j = await r.json();
      if (!r.ok || !j.id) throw new Error(j.error || "Couldn't create the item");
      if (imgs.length) stashFiles(j.id, imgs);
      router.push(`/listings/${j.id}`);
      // Reset once the editor has had time to take over (the button may still be mounted in the header).
      setTimeout(() => { busyRef.current = false; setBusy(false); }, 1500);
    } catch (e) {
      toast((e as Error).message, { tone: "bad" });
      busyRef.current = false;
      setBusy(false);
    }
  }, [router, toast]);
  return { create, busy };
}

export function NewItemButton({ className = "btn btn-primary", label = "New item", icon = true }: { className?: string; label?: string; icon?: boolean }) {
  const { create, busy } = useCreateItem();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className={className} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <span className="spinner" /> : icon ? <Icon name="plus" /> : null}
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) create(files);
        }}
      />
    </>
  );
}
