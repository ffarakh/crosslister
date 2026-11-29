"use client";
import { useState } from "react";
import { ConditionIn, FieldShell, InheritTag, PriceIn, ProvBadge, QtyIn, TextIn, fid } from "../Fields";
import { Icon } from "../ui/Icon";
import { isOverridden, resetAttributeOverride, resetOverride, resolveListing, setAttributeOverride, setOverride } from "@/lib/listing/resolve";
import type { InheritableFields, Platform } from "@/lib/listing/types";
import { useEditor, PLATFORM_NAME, type Tab } from "./context";

const EBAY_TITLE_MAX = 80;

/** Title, description, price, quantity, condition, brand and item specifics — on the shared tab or a platform tab. */
export function ListingFields({ tab }: { tab: Tab }) {
  const { draft, update, issues, showErrors } = useEditor();
  const isShared = tab === "shared";
  const platform = isShared ? null : (tab as Platform);
  const r = platform ? resolveListing(draft, platform) : null;
  const prov = draft.ai.provenance;
  const pname = platform ? PLATFORM_NAME[platform] : "";

  const val = <K extends keyof InheritableFields>(k: K): InheritableFields[K] => (isShared ? draft.shared[k] : (r![k] as InheritableFields[K]));
  const set = <K extends Exclude<keyof InheritableFields, "attributes">>(k: K, v: InheritableFields[K]) =>
    isShared
      ? update((d) => ({ ...d, shared: { ...d.shared, [k]: v }, ai: { ...d.ai, provenance: { ...d.ai.provenance, [k]: "user" } } }))
      : update((d) => setOverride(d, platform!, k, v));
  const confirm = (key: string) => update((d) => ({ ...d, ai: { ...d.ai, provenance: { ...d.ai.provenance, [key]: "confirmed" } } }));
  const errFor = (field: string) => {
    if (!showErrors) return undefined;
    if (isShared) {
      // On the shared tab, show a shared-field error if any enabled platform that inherits it has one.
      for (const p of Object.keys(issues) as Platform[]) {
        if (field !== "attributes" && isOverridden(draft, p, field as keyof InheritableFields)) continue;
        const hit = issues[p].find((i) => i.field === field && i.severity === "error");
        if (hit) return hit.message;
      }
      return undefined;
    }
    return issues[platform!].find((i) => i.field === field && i.severity === "error")?.message;
  };
  const tags = (k: keyof InheritableFields, provKey?: string) => (
    <>
      {platform && <InheritTag overridden={isOverridden(draft, platform, k)} platformName={pname} onReset={() => update((d) => resetOverride(d, platform, k))} />}
      {provKey && (isShared || !isOverridden(draft, platform!, k)) && <ProvBadge p={prov[provKey]} onConfirm={() => confirm(provKey)} />}
    </>
  );

  const title = val("title");
  const titleMax = !platform || platform === "ebay" ? EBAY_TITLE_MAX : 0;
  const ebayOn = draft.platforms.ebay.enabled;

  return (
    <div className="field-grid">
      <FieldShell
        id={fid(tab, "title")}
        label="Title"
        error={errFor("title")}
        tags={tags("title", "title")}
        counter={titleMax ? <span className={`counter${title.length > titleMax && (platform === "ebay" || ebayOn) ? " over" : ""}`}>{title.length}/{titleMax}</span> : <span className="counter">{title.length}</span>}
        hint={isShared && ebayOn ? "eBay allows 80 characters. Lead with brand, model and key details." : undefined}
      >
        <TextIn id={fid(tab, "title")} value={title} onChange={(v) => set("title", v)} />
      </FieldShell>

      <FieldShell id={fid(tab, "description")} label="Description" error={errFor("description")} tags={tags("description", "description")}>
        <TextIn id={fid(tab, "description")} multiline value={val("description")} onChange={(v) => set("description", v)} />
      </FieldShell>

      <div className="grid-3">
        <FieldShell id={fid(tab, "pricePence")} label="Price" error={errFor("pricePence")} tags={platform ? tags("pricePence") : undefined}
          hint={isShared ? "Your price. eBay buyers also pay buyer protection and postage." : undefined}>
          <PriceIn id={fid(tab, "pricePence")} value={val("pricePence")} onChange={(v) => set("pricePence", v)} />
        </FieldShell>
        <FieldShell id={fid(tab, "quantity")} label="Quantity" error={errFor("quantity")} tags={platform ? tags("quantity") : undefined}>
          <QtyIn id={fid(tab, "quantity")} value={val("quantity")} onChange={(v) => set("quantity", v)} />
        </FieldShell>
        <FieldShell id={fid(tab, "condition")} label="Condition" error={errFor("condition")} tags={platform ? tags("condition") : undefined}>
          <ConditionIn id={fid(tab, "condition")} value={val("condition")} onChange={(v) => set("condition", v)} />
        </FieldShell>
      </div>

      <FieldShell id={fid(tab, "brand")} label="Brand" error={errFor("brand")} tags={tags("brand", "brand")} hint="Leave empty if it's unbranded or you don't know.">
        <TextIn id={fid(tab, "brand")} value={val("brand")} onChange={(v) => set("brand", v)} />
      </FieldShell>

      <Specifics tab={tab} />
    </div>
  );
}

function Specifics({ tab }: { tab: Tab }) {
  const { draft, update, issues, showErrors } = useEditor();
  const isShared = tab === "shared";
  const platform = isShared ? null : (tab as Platform);
  const prov = draft.ai.provenance;
  const required = draft.platforms.ebay.enabled && (isShared || platform === "ebay") ? draft.platforms.ebay.fields.requiredAspects : [];
  const own = platform ? draft.platforms[platform].overrides.attributes ?? {} : {};
  const resolved = platform ? resolveListing(draft, platform).attributes : draft.shared.attributes;
  const names = Object.keys({ ...draft.shared.attributes, ...own });
  for (const req of required) if (req.toLowerCase() !== "brand" && !names.some((n) => n.toLowerCase() === req.toLowerCase())) names.push(req);

  const errFor = (name: string) => {
    if (!showErrors) return undefined;
    const ps = platform ? [platform] : (Object.keys(issues) as Platform[]);
    for (const p of ps) {
      const hit = issues[p].find((i) => i.field === `attr:${name}` && i.severity === "error");
      if (hit) return hit.message;
    }
    return undefined;
  };
  const warnFor = (name: string) => {
    const ps = platform ? [platform] : (Object.keys(issues) as Platform[]);
    for (const p of ps) {
      const hit = issues[p].find((i) => i.field === `attr:${name}` && i.severity === "warning" && /barcode/i.test(i.message));
      if (hit) return hit.message;
    }
    return undefined;
  };

  const setValue = (name: string, v: string) =>
    isShared
      ? update((d) => ({ ...d, shared: { ...d.shared, attributes: { ...d.shared.attributes, [name]: v } }, ai: { ...d.ai, provenance: { ...d.ai.provenance, [`attr:${name}`]: "user" } } }))
      : update((d) => setAttributeOverride(d, platform!, name, v));
  const removeShared = (name: string) =>
    update((d) => {
      const a = { ...d.shared.attributes };
      delete a[name];
      const pv = { ...d.ai.provenance };
      delete pv[`attr:${name}`];
      return { ...d, shared: { ...d.shared, attributes: a }, ai: { ...d.ai, provenance: pv } };
    });

  return (
    <div className="field">
      <div className="field-head">
        <span className="field-label">Item specifics</span>
        {required.length > 0 && <span className="field-hint">Marked <span className="bad-text strong">*</span> are required by eBay for this category</span>}
      </div>
      <div className="specs">
        {names.length === 0 && <div className="spec"><span className="small muted" style={{ gridColumn: "1 / -1" }}>None yet. Add details buyers search for, like model, colour or size.</span></div>}
        {names.map((name) => {
          const over = !isShared && Object.prototype.hasOwnProperty.call(own, name);
          const v = isShared ? draft.shared.attributes[name] ?? "" : over ? own[name] : resolved[name] ?? "";
          const err = errFor(name);
          const warn = !err ? warnFor(name) : undefined;
          const isReq = required.some((r) => r.toLowerCase() === name.toLowerCase());
          const options = draft.platforms.ebay.fields.aspectValues?.[name] ?? [];
          const listId = options.length ? `opts-${tab}-${name.replace(/[^a-z0-9]/gi, "")}` : undefined;
          const inputId = fid(tab, `attr:${name}`);
          return (
            <div key={name} className={`spec${err ? " has-err" : ""}`} data-field={inputId}>
              <label className="spec-name" htmlFor={inputId}>
                {name}
                {isReq && <span className="req" title="Required by eBay">*</span>}
              </label>
              <input
                id={inputId}
                value={v}
                list={listId}
                placeholder={options.length ? "Choose or type" : over ? `Not shown on ${PLATFORM_NAME[platform!]}` : undefined}
                onChange={(e) => setValue(name, e.target.value)}
              />
              {listId && <datalist id={listId}>{options.map((o) => <option key={o} value={o} />)}</datalist>}
              <div className="spec-tools">
                {!over && <ProvBadge p={prov[`attr:${name}`]} onConfirm={() => update((d) => ({ ...d, ai: { ...d.ai, provenance: { ...d.ai.provenance, [`attr:${name}`]: "confirmed" } } }))} />}
                {platform && over && <span className="inherit own">Only on {PLATFORM_NAME[platform]}<button type="button" onClick={() => update((d) => resetAttributeOverride(d, platform, name))}>Use shared</button></span>}
                {isShared && (
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Remove ${name}`} title="Remove" onClick={() => removeShared(name)}>
                    <Icon name="x" size={15} />
                  </button>
                )}
              </div>
              {err && <span className="field-error">{err}</span>}
              {warn && <span className="field-error" style={{ color: "var(--warn)" }}>{warn}</span>}
            </div>
          );
        })}
        <AddSpecific id={fid(tab, "add-spec")} onAdd={(name) => (isShared ? update((d) => ({ ...d, shared: { ...d.shared, attributes: { ...d.shared.attributes, [name]: d.shared.attributes[name] ?? "" } } })) : update((d) => setAttributeOverride(d, platform!, name, "")))} />
      </div>
      {platform && <p className="field-hint">Change a value here to use it on {PLATFORM_NAME[platform]} only. Clear it to leave it off {PLATFORM_NAME[platform]}.</p>}
    </div>
  );
}

function AddSpecific({ id, onAdd }: { id: string; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  const add = () => {
    const n = name.trim();
    if (!n) return;
    onAdd(n.slice(0, 40));
    setName("");
  };
  return (
    <div className="spec-add">
      <label className="sr-only" htmlFor={id}>New item specific</label>
      <input id={id} placeholder="Add a specific, e.g. Colour, Size, Model" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} />
      <button type="button" className="btn btn-sm" disabled={!name.trim()} onClick={add}><Icon name="plus" size={15} />Add</button>
    </div>
  );
}
