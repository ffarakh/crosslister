"use client";
import Link from "next/link";
import { useEffect } from "react";

/** Shown instead of a blank "Application error" if a page crashes. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="page narrow">
      <div className="panel empty-state">
        <h2>Something on this page broke</h2>
        <p>Your saved work is safe. Try loading the page again. If it keeps happening, go back to your items.</p>
        <div className="row">
          <button className="btn btn-primary" onClick={reset}>Try again</button>
          <Link href="/" className="btn">Back to items</Link>
        </div>
        {error.digest && <p className="tiny muted">Reference: {error.digest}</p>}
      </div>
    </main>
  );
}
