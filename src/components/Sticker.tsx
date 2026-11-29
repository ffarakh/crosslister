import type { Platform } from "@/lib/listing/types";
import { SHORT_LABEL, stateDot, stateLabel, type PlatformState } from "@/lib/listing/summary";

/** The yellow price sticker. Only prices wear it. */
export function Sticker({ pence, size, className = "", title }: { pence: number | null | undefined; size?: "lg" | "xl"; className?: string; title?: string }) {
  const cls = `sticker${size ? ` sticker-${size}` : ""}${pence == null ? " empty" : ""} ${className}`.trim();
  if (pence == null) return <span className={cls} title={title}>No price</span>;
  const [pounds, pennies] = (pence / 100).toFixed(2).split(".");
  return (
    <span className={cls} title={title}>
      <span className="cur">£</span>
      {Number(pounds).toLocaleString("en-GB")}.{pennies}
    </span>
  );
}

export function PlatformPill({ platform, state, href }: { platform: Platform; state: PlatformState; href?: string | null }) {
  const body = (
    <>
      <span className={`dot ${stateDot(state)}`} />
      <b>{SHORT_LABEL[platform]}</b>
      <span>{stateLabel(state, platform)}</span>
    </>
  );
  if (href)
    return (
      <a className="plat" href={href} target="_blank" rel="noreferrer" title={`Open on ${SHORT_LABEL[platform]}`}>
        {body}
      </a>
    );
  return <span className="plat">{body}</span>;
}
