"use client";
import { createContext, useContext } from "react";
import type { ListingDraft, Platform } from "@/lib/listing/types";
import type { Issue } from "@/lib/listing/validate";
import type { PlatformRowLite } from "@/lib/listing/summary";

export type Tab = "shared" | Platform;
export type Update = (fn: (d: ListingDraft) => ListingDraft) => void;

export type Opt = { id: string; name: string };
export interface EbayStatus {
  configured?: boolean;
  connected?: boolean;
  env?: string;
  message?: string;
  defaults?: Record<string, string>;
  policies?: { fulfillment: (Opt & { postagePence?: number | null })[]; payment: Opt[]; return: Opt[] } | null;
  policyError?: string | null;
  locations?: { key: string; name: string }[];
}

export interface EditorApi {
  id: string;
  draft: ListingDraft;
  update: Update;
  /** The newest draft, including edits not yet rendered. */
  getDraft: () => ListingDraft;
  flush: () => Promise<boolean>;
  issues: Record<Platform, Issue[]>;
  rows: PlatformRowLite[];
  reload: () => Promise<void>;
  tab: Tab;
  setTab: (t: Tab) => void;
  /** Switch to a tab and bring a field into view (used by the problem list). */
  focusField: (tab: Tab, field: string) => void;
  /** Inline field errors stay hidden on a fresh, empty item until it has content or the seller tries to publish. */
  showErrors: boolean;
  ebay: EbayStatus | null;
  /** Buyer postage (pence) from the chosen eBay postage policy, or null if unknown. */
  postagePence: number | null;
  openReview: () => void;
}

export const EditorCtx = createContext<EditorApi | null>(null);
export function useEditor() {
  const c = useContext(EditorCtx);
  if (!c) throw new Error("useEditor outside EditorCtx");
  return c;
}

export const PLATFORM_NAME: Record<Platform, string> = { ebay: "eBay", facebook: "Facebook", vinted: "Vinted" };
