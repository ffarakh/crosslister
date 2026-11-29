"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { initials } from "@/components/SiteHeader";
import { Icon } from "@/components/ui/Icon";
import { useUi } from "@/components/ui/UiProvider";
import { shortDate } from "@/lib/format";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { getTheme, setTheme, type ThemeChoice } from "@/lib/theme";

type EbayStatus = { connected?: boolean; env?: string; configured?: boolean };

export default function Profile() {
  const router = useRouter();
  const { toast } = useUi();
  const sb = useRef(supabaseBrowser()).current;
  const [user, setUser] = useState<User | null>(null);
  const [itemCount, setItemCount] = useState<number | null>(null);
  const [ebay, setEbay] = useState<EbayStatus | null>(null);
  const [area, setArea] = useState("");
  const [savedArea, setSavedArea] = useState("");
  const [saving, setSaving] = useState(false);
  const [theme, setThemeState] = useState<ThemeChoice>("system");

  useEffect(() => {
    setThemeState(getTheme());
    sb.auth.getUser().then(({ data }) => {
      if (!data.user) return router.replace("/login");
      setUser(data.user);
      const a = (data.user.user_metadata as { fbCollectionArea?: string })?.fbCollectionArea ?? "";
      setArea(a);
      setSavedArea(a);
    });
    sb.from("listings").select("id", { count: "exact", head: true }).then(({ count }) => setItemCount(count ?? 0));
    fetch("/api/ebay/status").then((r) => r.json()).then(setEbay).catch(() => {});
  }, [sb, router]);

  async function saveArea(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const { error } = await sb.auth.updateUser({ data: { fbCollectionArea: area.trim() } });
    setSaving(false);
    if (error) return toast(error.message, { tone: "bad" });
    setSavedArea(area.trim());
    toast("Saved. New items will use this area.");
  }

  async function signOut() {
    await sb.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  if (!user)
    return (
      <main className="page narrow">
        <div className="skeleton" style={{ height: 56, width: 280, marginBottom: 24 }} />
        <div className="skeleton" style={{ height: 180, borderRadius: 12 }} />
      </main>
    );

  return (
    <main className="page narrow">
      <div className="profile-head">
        <span className="avatar lg" aria-hidden>{initials(user.email)}</span>
        <div style={{ minWidth: 0 }}>
          <h1 className="clamp-1" style={{ fontSize: "1.5rem" }}>{user.email?.split("@")[0]}</h1>
          <p className="muted clamp-1">{user.email}</p>
        </div>
      </div>

      <section className="panel" aria-labelledby="prefs-h">
        <div className="panel-head"><div><h2 id="prefs-h">Selling preferences</h2><p className="sub">Used for every new item. You can still change them per item.</p></div></div>
        <form className="panel-body stack" onSubmit={saveArea}>
          <label className="field">
            <span className="field-label">Facebook collection area</span>
            <input value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Stourbridge (DY8)" maxLength={60} />
            <span className="field-hint">Shown to Facebook buyers. Use a town or area, never your full address.</span>
          </label>
          <div><button className="btn btn-primary" disabled={saving || area.trim() === savedArea}>{saving && <span className="spinner" />}Save</button></div>
        </form>
      </section>

      <section className="panel" aria-labelledby="look-h">
        <div className="panel-head"><h2 id="look-h">Appearance</h2></div>
        <div className="panel-body">
          <div className="choice" role="radiogroup" aria-label="Theme">
            {([["system", "Match device", "monitor"], ["light", "Light", "sun"], ["dark", "Dark", "moon"]] as const).map(([v, label, icon]) => (
              <label key={v}>
                <input type="radio" name="theme" checked={theme === v} onChange={() => { setTheme(v); setThemeState(v); }} />
                <Icon name={icon} size={16} />
                {label}
              </label>
            ))}
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="mk-h">
        <div className="panel-head"><h2 id="mk-h">Marketplaces</h2><Link href="/connections" className="btn btn-sm">Manage</Link></div>
        <div className="panel-body">
          <div className="mkt">
            <span>eBay UK</span>
            {!ebay ? <span className="skeleton" style={{ width: 90, height: 22 }} /> : ebay.connected ? <span className="tag tag-live"><span className="dot dot-live" />Connected</span> : <span className="tag">Not connected</span>}
          </div>
          <div className="mkt"><span>Facebook Marketplace</span><span className="tag">You post it</span></div>
          <div className="mkt"><span>Vinted</span><span className="tag">You post it</span></div>
        </div>
      </section>

      <section className="panel" aria-labelledby="acct-h">
        <div className="panel-head"><h2 id="acct-h">Account</h2></div>
        <div className="panel-body stack">
          <dl className="kv">
            <dt>Email</dt><dd>{user.email}</dd>
            <dt>Member since</dt><dd>{user.created_at ? shortDate(user.created_at) : "—"}</dd>
            <dt>Items</dt><dd>{itemCount ?? "…"}</dd>
          </dl>
          <div><button className="btn btn-danger" onClick={signOut}><Icon name="logout" size={16} />Sign out</button></div>
        </div>
      </section>
    </main>
  );
}
