"use client";
import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useUi } from "@/components/ui/UiProvider";
import { formatPence } from "@/lib/listing/resolve";

type Opt = { id: string; name: string; postagePence?: number | null };
type Status = {
  configured: boolean;
  message?: string;
  env?: string;
  connected?: boolean;
  defaults?: Record<string, string>;
  policies?: { fulfillment: Opt[]; payment: Opt[]; return: Opt[] } | null;
  policyError?: string | null;
  locations?: { key: string; name: string }[];
};

export default function Connections() {
  const { toast, confirm } = useUi();
  const [s, setS] = useState<Status | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [postcode, setPostcode] = useState("");

  const load = async () => {
    try {
      const r = await fetch("/api/ebay/status");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't check eBay");
      setS(j);
      setLoadErr("");
    } catch (e) {
      setLoadErr((e as Error).message);
    }
  };

  useEffect(() => {
    const f = new URLSearchParams(window.location.search).get("ebay");
    if (f === "connected") toast("eBay connected");
    else if (f) setFlash(f);
    if (f) window.history.replaceState(null, "", "/connections");
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function call(key: string, url: string, body?: unknown, method = "POST", success?: string) {
    setBusy(key);
    try {
      const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Something went wrong");
      toast(success ?? j.note ?? "Saved");
      await load();
      return true;
    } catch (e) {
      toast((e as Error).message, { tone: "bad", duration: 8000 });
      return false;
    } finally {
      setBusy("");
    }
  }

  async function setDefault(key: string, value: string) {
    if (!s) return;
    const defaults = { ...(s.defaults ?? {}), [key]: value };
    setS({ ...s, defaults });
    await call(key, "/api/ebay/defaults", defaults, "PUT", "Default saved. New items will use it.");
  }

  async function disconnect() {
    const ok = await confirm({
      title: "Disconnect eBay?",
      body: "Live listings stay on eBay, but you won't be able to publish, update or end them from here until you connect again.",
      confirmLabel: "Disconnect",
      danger: true,
    });
    if (ok) call("disconnect", "/api/ebay/disconnect", undefined, "POST", "eBay disconnected");
  }

  const connected = !!s?.connected;
  const policiesOn = connected && !s?.policyError && !!s?.policies;
  const p = s?.policies;
  const d = s?.defaults ?? {};
  const has = (list: Opt[] | undefined, id?: string) => !!id && !!list?.some((o) => o.id === id);
  const policiesSet = policiesOn && has(p?.fulfillment, d.fulfillmentPolicyId) && has(p?.payment, d.paymentPolicyId) && has(p?.return, d.returnPolicyId);
  const locationSet = connected && !!d.merchantLocationKey && !!s?.locations?.some((l) => l.key === d.merchantLocationKey);
  const done = [connected, policiesOn, policiesSet, locationSet];
  const current = done.findIndex((x) => !x);
  const noPolicies = policiesOn && (p!.fulfillment.length + p!.payment.length + p!.return.length) === 0;

  const stepClass = (i: number) => `step${done[i] ? " done" : ""}${current === i ? " current" : ""}${i > 0 && !done[0] ? " locked" : ""}`;
  const select = (key: string, label: string, opts: Opt[]) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <select value={d[key] ?? ""} disabled={busy === key} onChange={(e) => setDefault(key, e.target.value)}>
        <option value="">Choose…</option>
        {opts.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
            {o.postagePence != null ? ` (${o.postagePence === 0 ? "free" : formatPence(o.postagePence)})` : ""}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <main className="page narrow">
      <div className="page-head">
        <div>
          <h1>Connections</h1>
          <p className="sub">Set up eBay once. Facebook and Vinted need nothing set up.</p>
        </div>
      </div>

      {flash && (
        <div className="note note-bad" role="alert" style={{ marginBottom: "1rem" }}>
          <Icon name="alert" />
          <div className="grow">
            <strong>eBay didn&apos;t connect.</strong>
            <div className="small">{flash}</div>
          </div>
          <button className="btn btn-sm btn-ghost" onClick={() => setFlash(null)} aria-label="Dismiss"><Icon name="x" size={15} /></button>
        </div>
      )}
      {loadErr && <div className="note note-bad" style={{ marginBottom: "1rem" }}><Icon name="alert" /><div className="grow">{loadErr}</div><button className="btn btn-sm" onClick={load}>Try again</button></div>}

      <section className="panel" aria-labelledby="ebay-h">
        <div className="panel-head" style={{ paddingBottom: "0.9rem", borderBottom: "1px solid var(--line)" }}>
          <div>
            <h2 id="ebay-h">eBay UK</h2>
            <p className="sub">Publishes, updates and ends listings for you through eBay&apos;s official seller API.</p>
          </div>
          {!s ? <span className="skeleton" style={{ width: 110, height: 24 }} /> : connected ? (
            <span className="tag tag-live"><span className="dot dot-live" />Connected{s.env === "sandbox" ? " (sandbox)" : ""}</span>
          ) : <span className="tag">Not connected</span>}
        </div>

        {s && s.configured === false ? (
          <div className="panel-body">
            <div className="note note-warn">
              <Icon name="alert" />
              <div>
                <strong>eBay keys aren&apos;t set up on this Crosslister yet.</strong>
                <div className="small">{s.message}. Add them in Vercel → Settings → Environment Variables, then redeploy.</div>
              </div>
            </div>
          </div>
        ) : (
          <ol className="steps">
            <li className={stepClass(0)}>
              <span className="step-n" aria-hidden />
              <div>
                <h3>Connect your eBay account</h3>
                <p className="desc">{connected ? "Connected. Crosslister can list on your eBay account." : "You sign in on eBay's own site and allow Crosslister to list for you. Your eBay password never comes here."}</p>
                {!connected && s && (
                  <div className="step-body"><div><a className="btn btn-primary" href="/api/ebay/connect"><Icon name="plug" size={16} />Connect eBay</a></div></div>
                )}
              </div>
            </li>

            <li className={stepClass(1)}>
              <span className="step-n" aria-hidden />
              <div>
                <h3>Turn on business policies</h3>
                <p className="desc">eBay needs this switched on before any app can publish. It&apos;s free and works for personal sellers too.</p>
                {connected && s?.policyError && (
                  <div className="step-body">
                    <p className="small muted">eBay said: {s.policyError}</p>
                    <div><button className="btn btn-primary" onClick={() => call("optin", "/api/ebay/optin")} disabled={busy === "optin"}>{busy === "optin" && <span className="spinner" />}Turn on business policies</button></div>
                    <p className="tiny muted">eBay can take a few minutes to switch it on. Come back and refresh this page.</p>
                  </div>
                )}
              </div>
            </li>

            <li className={stepClass(2)}>
              <span className="step-n" aria-hidden />
              <div>
                <h3>Postage, payment and returns</h3>
                <p className="desc">New items start with these. You can change them on any item.</p>
                {policiesOn && (
                  <div className="step-body">
                    {noPolicies && <p className="small">You don&apos;t have any policies yet. Create a standard set in one click: Royal Mail 2nd Class at £3.49, eBay payments, and no returns (with a 30-day option too).</p>}
                    <div>
                      <button className={`btn ${noPolicies ? "btn-primary" : ""}`} onClick={() => call("starter", "/api/ebay/starter-policies", undefined, "POST", "Policies created and set as defaults")} disabled={busy === "starter"}>
                        {busy === "starter" && <span className="spinner" />}
                        {noPolicies ? "Create standard policies" : "Add the standard policies"}
                      </button>
                    </div>
                    {!noPolicies && (
                      <div className="policy-grid">
                        {select("fulfillmentPolicyId", "Postage", p?.fulfillment ?? [])}
                        {select("paymentPolicyId", "Payment", p?.payment ?? [])}
                        {select("returnPolicyId", "Returns", p?.return ?? [])}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </li>

            <li className={stepClass(3)}>
              <span className="step-n" aria-hidden />
              <div>
                <h3>Where you post from</h3>
                <p className="desc">eBay shows buyers the town, never your full address.</p>
                {connected && (
                  <div className="step-body">
                    {(s?.locations?.length ?? 0) > 0 && (
                      <label className="field">
                        <span className="field-label">Location</span>
                        <select value={d.merchantLocationKey ?? ""} disabled={busy === "merchantLocationKey"} onChange={(e) => setDefault("merchantLocationKey", e.target.value)}>
                          <option value="">Choose…</option>
                          {s!.locations!.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}
                        </select>
                      </label>
                    )}
                    <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (postcode.trim()) call("location", "/api/ebay/location", { postalCode: postcode }, "POST", "Location saved").then((ok) => ok && setPostcode("")); }}>
                      <label className="sr-only" htmlFor="pc">Postcode</label>
                      <input id="pc" style={{ flex: "1 1 160px", maxWidth: 220 }} placeholder="Postcode, e.g. DY8 1AA" value={postcode} onChange={(e) => setPostcode(e.target.value)} autoComplete="postal-code" />
                      <button className="btn" disabled={!postcode.trim() || busy === "location"}>{busy === "location" && <span className="spinner" />}{s?.locations?.length ? "Add or fix location" : "Save location"}</button>
                    </form>
                  </div>
                )}
              </div>
            </li>
          </ol>
        )}
        {connected && (
          <div className="panel-foot">
            <span className="small muted">{current === -1 ? "All set. You can publish to eBay." : `${4 - done.filter(Boolean).length} ${4 - done.filter(Boolean).length === 1 ? "step" : "steps"} left.`}</span>
            <button className="textbtn danger small" onClick={disconnect} disabled={busy === "disconnect"}>Disconnect eBay</button>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="fb-h">
        <div className="panel-head">
          <h2 id="fb-h">Facebook Marketplace</h2>
          <span className="tag">You post it</span>
        </div>
        <div className="panel-body stack-sm">
          <p className="small">Facebook only lets approved businesses list through an app, and doesn&apos;t allow automated posting. So Crosslister does the prep and you do the posting:</p>
          <ul className="small" style={{ margin: 0, paddingLeft: "1.1rem" }}>
            <li>Title, price and a description with your collection and payment terms, each with a copy button</li>
            <li>All photos saved to your phone in one go</li>
            <li>A “Mark as posted” switch so your items list shows where everything is</li>
          </ul>
        </div>
      </section>

      <section className="panel" aria-labelledby="vinted-h">
        <div className="panel-head">
          <h2 id="vinted-h">Vinted</h2>
          <span className="tag">You post it</span>
        </div>
        <div className="panel-body stack-sm">
          <p className="small">Vinted&apos;s only listing API is for allowlisted Vinted Pro businesses, and its terms ban third-party listing tools. Crosslister prepares everything instead: the brand-new wording, item specifics, size and parcel size, ready to copy, plus your photos.</p>
        </div>
      </section>
    </main>
  );
}
