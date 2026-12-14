# GAMPO Wave 26 Hosted Vercel & Read-Only Observatory Acceptance

**Candidate:** `Kohnnn/gampo` `main` (built over verified `2f943f506341c5fe296fc16a3d58c7a1a18e7c42`)  
**Authoritative Hosted Production:** [https://gampo.vercel.app](https://gampo.vercel.app) (Vercel)

## 1. Hosted Vercel & Visual Verification (before Observatory UI connection)

- **SPA & Security Headers (`https://gampo.vercel.app/`):**
  - `HTTP/2 200` with `cache-control: public, max-age=0, must-revalidate`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: strict-origin-when-cross-origin`, `permissions-policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, `strict-transport-security: max-age=63072000; includeSubDomains`.
  - All primary SPA routes (`/`, `/originals`, `/blackjack`, `/slots`, `/cases`, `/sportsbook`, `/insights`, `/activity`, `/verify`) returned HTTP `200`.
- **Edge Sportsbook Feed (`https://gampo.vercel.app/api/sportsbook/free-feed`):**
  - `GET`: `HTTP/2 200`, `cache-control: no-store`, `x-content-type-options: nosniff`, serving `30` SportsGameOdds marquee events cleanly.
  - `POST`: `HTTP/2 405`, `allow: GET`, `cache-control: no-store`, `x-content-type-options: nosniff`.
- **Headless Chromium Visual Inspection:** Verified desktop (`1440x900`) rendering on `/`, `/sportsbook`, and `/insights` — practice balance (`GC 1,000.00`), onboarding disclosure modal, fixture board, and variance page all rendered without blank frames or overlays.

## 2. Integrated Read-Only Observatory Vertical Slice

- **Bridge (`src/observatory/liveSessionBridge.js`):** Pure read-only adapters `adaptLegacyHistoryToObservatory` (converts `useGlobalPnl()` local practice history to `legacy-game` schema-v1 events with `partial` coverage, zero storage/wallet writes) and `buildBlackjackReferenceSample` (deterministic synthetic authority cut + `buildBlackjackExplorer` + `classifyIntegrityIncidents` + `reconcilePracticeCredits` + `analyzeBlackjackMath`).
- **Lazy UI (`src/components/observatory/ObservatoryPanel.jsx`):** Lazily loaded on `/insights` and `/observatory` (`src/App.jsx`), keeping the startup bundle (`dist/assets/index-*.js`) unchanged and free of eager Observatory imports.

## 3. Remaining Owner-Gated / Open Release Items

- **Wallet Authority Cutover (`#50`, `#51`, `#62`):** Mounted UI remains explicitly labeled read-only (`authoritative: false`). Live `CreditContext` / IndexedDB settlement writers remain untouched (`PROTECTED_DIFF=0`); promoting durable authority facts over legacy `localStorage` remains gated on `#50` / `#51` / `#62` owner sign-off.
- **Hosted Edge Acceptance (`#40`):** Live multi-provider rotation and hosted soak remain external to offline CI.
- **Repository Protection:** `main` branch protection requires admin authorization by repo owner `Kohnnn`.
