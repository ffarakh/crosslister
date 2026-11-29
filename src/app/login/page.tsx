"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { supabaseBrowser } from "@/lib/supabase/browser";

/** Email + password sign-in. No emails are sent, so no rate limits or expiring links. */
export default function Login() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    const sb = supabaseBrowser();
    const creds = { email: email.trim(), password };
    const { data, error } = mode === "signin" ? await sb.auth.signInWithPassword(creds) : await sb.auth.signUp(creds);
    setBusy(false);
    if (error) return setMsg(friendly(error.message));
    if (mode === "signup" && !data.session)
      return setMsg("Your account was created, but Supabase is waiting for email confirmation. Turn off “Confirm email” in Supabase → Authentication, then sign in.");
    router.replace("/");
    router.refresh();
  }

  const signin = mode === "signin";

  return (
    <main className="auth">
      <section className="auth-hero">
        <div className="auth-tagline">
          <span className="sticker sticker-xl auth-sticker" aria-hidden><span className="cur">£</span>79.99</span>
          <div>
            <h1>One set of photos. Three marketplaces.</h1>
            <p>Crosslister drafts the listing from your photos, checks what the item is selling for, and publishes it to eBay. Facebook and Vinted versions come ready to paste.</p>
          </div>
        </div>
        <div className="auth-where" aria-label="Sells on">
          <span>eBay UK</span>
          <span>Facebook Marketplace</span>
          <span>Vinted</span>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-box">
          <h2>{signin ? "Sign in" : "Create your account"}</h2>
          <p className="sub">{signin ? "Welcome back. Your items are where you left them." : "Use an email and a password of 8 or more characters."}</p>
          <form onSubmit={submit} className="auth-form" noValidate={false}>
            <label className="field">
              <span className="field-label">Email</span>
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" placeholder="you@example.com" />
            </label>
            <label className="field">
              <span className="field-head">
                <span className="field-label">Password</span>
                <button type="button" className="textbtn quiet small" style={{ marginLeft: "auto" }} onClick={() => setShow((s) => !s)}>
                  {show ? "Hide" : "Show"}
                </button>
              </span>
              <input
                type={show ? "text" : "password"}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={signin ? "current-password" : "new-password"}
              />
            </label>
            {msg && (
              <div className="note note-bad" role="alert">
                <Icon name="alert" />
                <span>{msg}</span>
              </div>
            )}
            <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
              {busy && <span className="spinner" />}
              {signin ? "Sign in" : "Create account"}
            </button>
          </form>
          <p className="auth-switch">
            {signin ? "New here? " : "Already have an account? "}
            <button className="textbtn" onClick={() => { setMode(signin ? "signup" : "signin"); setMsg(""); }}>
              {signin ? "Create an account" : "Sign in instead"}
            </button>
          </p>
        </div>
      </section>
    </main>
  );
}

function friendly(m: string) {
  if (/invalid login credentials/i.test(m)) return "That email and password don't match. Check them and try again.";
  if (/signups not allowed|signup.*disabled/i.test(m)) return "New accounts are switched off for this Crosslister. Ask the owner to create one for you.";
  if (/already registered/i.test(m)) return "That email already has an account. Sign in instead.";
  if (/password should be at least/i.test(m)) return "Use a password of at least 8 characters.";
  if (/rate limit/i.test(m)) return "Too many attempts. Wait a minute, then try again.";
  return m;
}
