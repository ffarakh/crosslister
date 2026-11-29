import { PLATFORMS, type ListingDraft, type Platform } from "./types";
import { blockingCount, validatePlatform, type Issue } from "./validate";

/** A platform row as the API returns it (subset of public.platform_listings). */
export interface PlatformRowLite {
  platform: Platform;
  status: string;
  external_id?: string | null;
  external_url: string | null;
  last_error?: { message?: string } | null;
  content_hash?: string | null;
}

export type PlatformState =
  | { kind: "live"; url: string | null; id: string | null }
  | { kind: "ended" }
  | { kind: "publishing" }
  | { kind: "failed"; message?: string }
  | { kind: "uncertain"; message?: string }
  | { kind: "posted"; at: string; url?: string }
  | { kind: "ready" }
  | { kind: "todo"; count: number }
  | { kind: "off" };

export function platformState(draft: ListingDraft, platform: Platform, row: PlatformRowLite | undefined, issues?: Issue[]): PlatformState {
  if (platform === "ebay" && row) {
    switch (row.status) {
      case "published":
        return { kind: "live", url: row.external_url, id: row.external_id ?? null };
      case "ended":
        return { kind: "ended" };
      case "submitting":
        return { kind: "publishing" };
      case "failed":
        return { kind: "failed", message: row.last_error?.message };
      case "uncertain":
        return { kind: "uncertain", message: row.last_error?.message };
    }
  }
  if (platform !== "ebay") {
    const m = draft.manual?.[platform];
    if (m) return { kind: "posted", at: m.postedAt, url: m.url };
  }
  if (!draft.platforms[platform].enabled) return { kind: "off" };
  const n = blockingCount(issues ?? validatePlatform(draft, platform));
  return n ? { kind: "todo", count: n } : { kind: "ready" };
}

export function summarise(draft: ListingDraft, rows: PlatformRowLite[]) {
  const issues = Object.fromEntries(PLATFORMS.map((p) => [p, draft.platforms[p].enabled ? validatePlatform(draft, p) : []])) as Record<Platform, Issue[]>;
  const states = Object.fromEntries(
    PLATFORMS.map((p) => [p, platformState(draft, p, rows.find((r) => r.platform === p), issues[p])]),
  ) as Record<Platform, PlatformState>;
  const kinds = Object.values(states).map((s) => s.kind);
  return {
    issues,
    states,
    isLive: kinds.includes("live") || kinds.includes("posted"),
    hasProblem: kinds.includes("failed") || kinds.includes("uncertain"),
  };
}

/** Short words for a state, as shown next to a platform name. */
export function stateLabel(s: PlatformState, platform: Platform): string {
  switch (s.kind) {
    case "live":
      return "Live";
    case "ended":
      return "Ended";
    case "publishing":
      return "Publishing";
    case "failed":
      return "Failed";
    case "uncertain":
      return "Check status";
    case "posted":
      return "Posted";
    case "ready":
      return platform === "ebay" ? "Ready" : "Ready to post";
    case "todo":
      return `${s.count} to fix`;
    case "off":
      return "Not selected";
  }
}

export function stateDot(s: PlatformState): string {
  switch (s.kind) {
    case "live":
    case "posted":
      return "dot-live";
    case "failed":
      return "dot-bad";
    case "todo":
    case "uncertain":
    case "publishing":
      return "dot-warn";
    case "ready":
      return "dot-ring";
    default:
      return "";
  }
}

export const SHORT_LABEL: Record<Platform, string> = { ebay: "eBay", facebook: "Facebook", vinted: "Vinted" };
