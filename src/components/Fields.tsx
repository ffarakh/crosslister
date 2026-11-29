"use client";
import { useEffect, useState } from "react";
import { formatPence, parsePounds } from "@/lib/listing/resolve";
import { CONDITIONS, CONDITION_LABEL, type Condition, type Provenance } from "@/lib/listing/types";
import { Icon } from "./ui/Icon";

const PROV_LABEL: Partial<Record<Provenance, string>> = {
  ai_label: "AI: from label",
  ai_visible: "AI: from photos",
  ai_guess: "AI guess",
};
const PROV_TITLE: Partial<Record<Provenance, string>> = {
  ai_label: "The AI read this from a label or the box. Check it, then confirm.",
  ai_visible: "The AI worked this out from the photos. Check it, then confirm.",
  ai_guess: "The AI guessed this. It must be confirmed or changed before publishing.",
};

/** Marks a value the AI filled in until the seller confirms or edits it. */
export function ProvBadge({ p, onConfirm }: { p?: Provenance; onConfirm?: () => void }) {
  if (!p || !p.startsWith("ai")) return null;
  return (
    <span className={`tag tag-ai${p === "ai_guess" ? " guess" : ""}`} title={PROV_TITLE[p]}>
      {PROV_LABEL[p]}
      {onConfirm && (
        <button type="button" onClick={onConfirm}>
          Confirm
        </button>
      )}
    </span>
  );
}

/** On a platform tab: is this value inherited from the shared listing, or this platform's own? */
export function InheritTag({ overridden, platformName, onReset }: { overridden: boolean; platformName: string; onReset: () => void }) {
  return overridden ? (
    <span className="inherit own" title={`This value is only used on ${platformName}`}>
      Only on {platformName}
      <button type="button" onClick={onReset}>Use shared</button>
    </span>
  ) : (
    <span className="inherit shared" title="Edit it here to change it for this platform only">Same as shared</span>
  );
}

export const fid = (scope: string, field: string) => `f-${scope}-${field.replace(/[^a-z0-9]+/gi, "_")}`;

export function FieldShell({
  id,
  label,
  hint,
  error,
  children,
  tags,
  counter,
}: {
  id?: string;
  label: string;
  hint?: React.ReactNode;
  error?: string;
  children: React.ReactNode;
  tags?: React.ReactNode;
  counter?: React.ReactNode;
}) {
  return (
    <div className={`field${error ? " has-err" : ""}`} data-field={id}>
      <div className="field-head">
        <label className="field-label" htmlFor={id}>{label}</label>
        {tags}
        {counter}
      </div>
      {children}
      {hint && <div className="field-hint">{hint}</div>}
      {error && <div className="field-error" role="alert">{error}</div>}
    </div>
  );
}

export function TextIn({ id, value, onChange, multiline, maxLength, placeholder, rows = 9 }: { id?: string; value: string; onChange: (v: string) => void; multiline?: boolean; maxLength?: number; placeholder?: string; rows?: number }) {
  return multiline ? (
    <textarea id={id} rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  ) : (
    <input id={id} value={value} maxLength={maxLength} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  );
}

export function PriceIn({ id, value, onChange }: { id?: string; value: number | null; onChange: (v: number | null) => void }) {
  const [txt, setTxt] = useState(value == null ? "" : (value / 100).toFixed(2));
  useEffect(() => {
    if (parsePounds(txt) !== value) setTxt(value == null ? "" : (value / 100).toFixed(2));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="affix">
      <span>£</span>
      <input
        id={id}
        inputMode="decimal"
        value={txt}
        placeholder="0.00"
        onChange={(e) => { setTxt(e.target.value); onChange(parsePounds(e.target.value)); }}
        onBlur={() => value != null && setTxt((value / 100).toFixed(2))}
      />
    </div>
  );
}

export function QtyIn({ id, value, onChange }: { id?: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="row" style={{ gap: "0.35rem" }}>
      <button type="button" className="btn btn-icon" aria-label="One fewer" disabled={value <= 1} onClick={() => onChange(Math.max(1, value - 1))}>
        <Icon name="minus" />
      </button>
      <input id={id} type="number" min={1} step={1} inputMode="numeric" value={value} style={{ textAlign: "center", minWidth: 0 }}
        onChange={(e) => onChange(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
      <button type="button" className="btn btn-icon" aria-label="One more" onClick={() => onChange(value + 1)}>
        <Icon name="plus" />
      </button>
    </div>
  );
}

export function ConditionIn({ id, value, onChange }: { id?: string; value: Condition | null; onChange: (v: Condition | null) => void }) {
  return (
    <select id={id} value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as Condition | null)}>
      <option value="">Choose…</option>
      {CONDITIONS.map((c) => (
        <option key={c} value={c}>{CONDITION_LABEL[c]}</option>
      ))}
    </select>
  );
}

export { formatPence };
