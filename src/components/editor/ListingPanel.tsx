"use client";
import { useEffect } from "react";
import { PLATFORMS, type ManualPlatform, type Platform } from "@/lib/listing/types";
import { Icon } from "../ui/Icon";
import { tabForIssue } from "./Aside";
import { useEditor, PLATFORM_NAME, type Tab } from "./context";
import { ListingFields } from "./ListingFields";
import { ManualPost } from "./ManualPost";
import { EbaySettings, FacebookSettings, VintedSettings } from "./PlatformSettings";

export function ListingPanel() {
  const { draft, tab, setTab, issues } = useEditor();
  const enabled = PLATFORMS.filter((p) => draft.platforms[p].enabled);

  // A tab for a platform that was just switched off falls back to Shared.
  useEffect(() => {
    if (tab !== "shared" && !draft.platforms[tab].enabled) setTab("shared");
  }, [tab, draft.platforms, setTab]);

  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  for (const p of enabled)
    for (const i of issues[p]) {
      if (i.severity !== "error") continue;
      const t = tabForIssue(draft, i);
      const key = `${t}|${i.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      counts[t] = (counts[t] ?? 0) + 1;
    }

  const tabs: { id: Tab; label: string }[] = [{ id: "shared", label: "Shared details" }, ...enabled.map((p) => ({ id: p as Tab, label: PLATFORM_NAME[p] }))];

  return (
    <section className="panel" aria-labelledby="listing-h">
      <div className="panel-head">
        <div>
          <h2 id="listing-h">Listing</h2>
          <p className="sub">Shared details go everywhere. Each marketplace tab can change them for that marketplace only.</p>
        </div>
      </div>
      <div className="panel-body">
        <div className="tabs" role="tablist" aria-label="Listing versions">
          {tabs.map((t) => (
            <button key={t.id} role="tab" id={`tab-${t.id}`} aria-controls="tabpanel" aria-selected={tab === t.id} className="tab" onClick={() => setTab(t.id)}>
              {t.label}
              {counts[t.id] ? <span className="count" aria-label={`${counts[t.id]} to fix`}>{counts[t.id]}</span> : null}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="tabpanel" aria-labelledby={`tab-${tab}`} style={{ marginTop: "1.25rem" }}>
          {tab === "shared" ? <ListingFields tab="shared" /> : <PlatformTab platform={tab} />}
        </div>
        {enabled.length === 0 && (
          <p className="small muted" style={{ marginTop: "1rem" }}>
            <Icon name="info" size={15} /> No marketplace is switched on. Turn one on under “Sell on”.
          </p>
        )}
      </div>
    </section>
  );
}

function PlatformTab({ platform }: { platform: Platform }) {
  const name = PLATFORM_NAME[platform];
  return (
    <div>
      <div className="subsection">
        <div className="section-title"><h3>{name} settings</h3></div>
        {platform === "ebay" ? <EbaySettings /> : platform === "facebook" ? <FacebookSettings /> : <VintedSettings />}
      </div>
      {platform !== "ebay" && (
        <div className="subsection">
          <div className="section-title"><h3>Post it on {name}</h3></div>
          <ManualPost platform={platform as ManualPlatform} />
        </div>
      )}
      <div className="subsection">
        <div className="section-title">
          <h3>The {name} version</h3>
        </div>
        <p className="small muted" style={{ marginBottom: "1rem" }}>Same as the shared details unless you change something here. Changes here only affect {name}.</p>
        <ListingFields tab={platform} />
      </div>
    </div>
  );
}
