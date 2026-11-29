# Crosslister

List an item once, review per-marketplace versions, and publish to eBay in one click — with Facebook Marketplace and Vinted versions prepared for fast manual posting.

**Live:** https://crosslister-psi.vercel.app

## What it does

- **Start from photos.** "New item from photos" (or drop photos anywhere on the items page) creates the item, uploads the photos and starts the AI draft in one go. An AI draft (Claude, vision) reads *your* photos and writes the title, description and item specifics. It never invents brand, size, model or condition, and never edits or replaces photos. You can keep editing while it runs; your edits win.
- **Price check.** The draft looks up the item's RRP and the cheapest brand-new prices at UK retailers (with links), and the free eBay Browse API loads current live eBay listings automatically. A price ruler shows where your buyer's total sits against all of them, and every "Match" sets your price so the eBay buyer's all-in total (price + buyer protection + postage) equals the price you matched.
- **Photo check.** The AI rates your photos (good / usable / reshoot) with specific tips.
- **Shared listing + per-platform versions.** Every marketplace inherits the shared fields; edit a value on a platform tab to change it there only (e.g. £30 on eBay, £25 on Facebook). "Use shared" undoes it.
- **Validation before publishing**, including eBay's category-required item specifics (pre-added when you pick a category). Problems are grouped in the sidebar and jump you to the field.
- **One-click eBay publishing** through eBay's official Sell Inventory API with OAuth.
- **Managing live eBay listings.** Update the live listing after edits (the app tells you when it's out of date), "Sold one somewhere else" (lowers the eBay quantity, or ends the listing on the last one, so you can't oversell), end a listing, relist it, and refresh eBay's live status (active / out of stock / sold count).
- **Facebook Marketplace & Vinted helpers.** Neither platform offers a listing API to individual sellers, and both prohibit automated posting, so the app prepares each field separately with copy buttons (collection and cash terms for Facebook; brand-new wording, specifics and no-bundles for Vinted), saves all photos to your phone through the share sheet, and lets you mark the item as posted so the items list shows where everything is.
- **Items list** with cover photos, price tags, per-marketplace status, search, filters (drafts / live / problems), duplicate and delete.
- **Safe editing.** Autosave with a visible save state, retry on failure, a warning before closing with unsaved changes, undo for removed photos, and paste-to-upload for photos on desktop.
- **Light and dark themes**, a phone layout with a fixed publish bar, and keyboard-accessible dialogs and menus.

## Integration status

| Platform | Status |
|---|---|
| eBay UK | **Live** — official Sell Inventory + Account + Taxonomy + Browse APIs, OAuth, production keyset |
| Facebook Marketplace | Manual posting helper. No API is available for individual sellers. |
| Vinted UK | Manual posting helper. The only API (Vinted Pro Integrations) requires a Vinted Pro business account plus allowlisting. |

## Architecture

```
Browser (Next.js)                 Server (Next.js route handlers)                 External
Editor ── photos ───────────────────────────────────────────────────────────────▶ Supabase Storage
  │  shared fields + overrides ─▶ /api/listings ───────────────────────────────▶ Supabase Postgres (RLS)
  │  Draft from photos ─────────▶ /api/listings/:id/ai ────────────────────────▶ Anthropic API (vision + web search)
  │  Pricing ───────────────────▶ /api/ebay/comps ─────────────────────────────▶ eBay Browse API
  │  Review (final version + content hash) ◀─ /api/listings/:id/review
  ├─ Publish (confirmed hashes) ▶ /api/listings/:id/publish ─▶ orchestrator ──▶ eBay Inventory API
  └─ Update / end / status ─────▶ /api/listings/:id/ebay ────────────────────▶ eBay Inventory API
```

**Live listing management** uses the same Inventory API: `createOrReplaceInventoryItem` + `updateOffer` revise a published listing in place; `withdrawOffer` ends it (the offer stays, so `publishOffer` relists it under a new listing ID); `getOffers` reports listing status and sold quantity. An update only sends the exact version the seller confirmed (content-hash check), and an end that loses its response is checked against eBay rather than guessed.

**Publishing safety**
- Each platform publishes independently, so one failure never blocks the others.
- A Postgres claim function plus `unique(listing_id, platform)` prevent duplicate listings.
- A deterministic eBay SKU means eBay is checked for an existing live offer before anything is created.
- A timed-out publish is marked *uncertain* and reconciled with eBay before any retry.
- Publish is refused if the listing changed after it was reviewed (content-hash check).

## Security

- Every database table has Row Level Security; each user sees only their own data. There is no service-role key in the app.
- eBay OAuth tokens are encrypted at rest (AES-256-GCM).
- Strict Content-Security-Policy, HSTS, `X-Frame-Options: DENY`, nosniff, and locked-down Referrer and Permissions policies.
- Per-user rate limits, enforced in Postgres, on AI drafting, eBay lookups and publishing.
- eBay Marketplace Account Deletion notification endpoint (`/api/ebay/deletion`).
- Every API route except the OAuth callbacks requires sign-in. No dependency vulnerabilities at last audit.

## Setup

**You need:**
- A Supabase project
- An Anthropic API key (optional; enables AI drafting)
- An eBay developer account with a production keyset, a RuName, and the account-deletion endpoint registered

```bash
npm install
cp .env.example .env.local     # fill in values
# apply supabase/migrations/*.sql in order (SQL editor or `supabase db push`)
npm run dev
npm test                       # 81 tests
```

**Environment variables:**
- Supabase: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- App: `APP_URL`, `TOKEN_ENCRYPTION_KEY` (32 bytes, base64)
- AI: `ANTHROPIC_API_KEY`
- eBay: `EBAY_ENV` (`sandbox` or `production`), `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_RUNAME`, `EBAY_VERIFICATION_TOKEN`

**eBay settings to register:**
- RuName accept URL: `<APP_URL>/api/ebay/callback`
- RuName decline URL: `<APP_URL>/connections`
- Account-deletion endpoint: `<APP_URL>/api/ebay/deletion`, with the same verification token as `EBAY_VERIFICATION_TOKEN`

Sign-in is email + password (Supabase Auth). Turn off "Confirm email" and, for a private deployment, turn off new sign-ups once accounts exist.

## Tests

81 tests (Vitest), including real migrations run in an embedded Postgres:
- Inheritance and overrides
- Required-field validation
- Partial publishing failures
- Duplicate prevention, including simultaneous clicks
- Uncertain-result reconciliation
- Updating, ending and relisting live eBay listings (against a fake Inventory API with fault injection)
- Merging an AI draft with edits made while it ran
- eBay buyer protection and all-in pricing
- Per-user data isolation (RLS) and the claim lock
- AI safeguards
