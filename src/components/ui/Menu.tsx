"use client";
import { useEffect, useRef, useState } from "react";

/** Dropdown menu: closes on outside click, Escape, or choosing an item. */
export function Menu({
  label,
  trigger,
  triggerClass = "btn btn-ghost btn-icon",
  children,
  head,
}: {
  label: string;
  trigger: React.ReactNode;
  triggerClass?: string;
  children: (close: () => void) => React.ReactNode;
  head?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>(".menu .menu-item")?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="menu-wrap" ref={ref}>
      <button ref={btn} className={triggerClass} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}>
        {trigger}
      </button>
      {open && (
        <div className="menu" role="menu" onClick={(e) => e.stopPropagation()}>
          {head && <div className="menu-head">{head}</div>}
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
