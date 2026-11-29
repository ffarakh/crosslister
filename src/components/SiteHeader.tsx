"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { BrandMark, Icon } from "./ui/Icon";
import { Menu } from "./ui/Menu";
import { NewItemButton } from "./NewItemButton";

export function initials(email?: string | null) {
  if (!email) return "?";
  const name = email.split("@")[0].replace(/[^a-zA-Z0-9]/g, " ").trim();
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? email[0]) + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function SiteHeader() {
  const router = useRouter();
  const pathname = usePathname();
  const sb = useRef(supabaseBrowser()).current;
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    sb.auth.getUser().then(({ data }) => setUser(data.user));
    const { data: sub } = sb.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null));
    return () => sub.subscription.unsubscribe();
  }, [sb]);

  async function signOut() {
    await sb.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const onLogin = pathname === "/login";
  const itemsOn = pathname === "/" || pathname.startsWith("/listings");

  return (
    <header className="topbar">
      <Link href="/" className="brand" aria-label="Crosslister home">
        <BrandMark />
        <span className="brand-word">Crosslister</span>
      </Link>
      {!onLogin && user && (
        <>
          <nav className="topnav" aria-label="Main">
            <Link href="/" aria-current={itemsOn ? "page" : undefined}>Items</Link>
            <Link href="/connections" aria-current={pathname.startsWith("/connections") ? "page" : undefined}>Connections</Link>
          </nav>
          <div className="topbar-end">
            {pathname !== "/" && <span className="hide-sm"><NewItemButton className="btn btn-primary btn-sm" /></span>}
            <Menu
              label="Account"
              triggerClass="avatar"
              trigger={initials(user.email)}
              head={<><div className="strong small">Signed in</div><div className="tiny muted clamp-1" title={user.email ?? ""}>{user.email}</div></>}
            >
              {(close) => (
                <>
                  <Link href="/profile" className="menu-item" role="menuitem" onClick={close}><Icon name="user" />Profile &amp; preferences</Link>
                  <Link href="/connections" className="menu-item" role="menuitem" onClick={close}><Icon name="plug" />Connections</Link>
                  <div className="menu-sep" />
                  <button className="menu-item danger" role="menuitem" onClick={signOut}><Icon name="logout" />Sign out</button>
                </>
              )}
            </Menu>
          </div>
        </>
      )}
    </header>
  );
}
