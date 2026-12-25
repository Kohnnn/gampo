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

## 2. Integrated Read-Only Observatory Vertical Slice & Live Authority Readback

- **Non-Creating Read-Only Ledger Reader (`src/authority/blackjackLedger.js`):** Added `readBlackjackAuthoritySnapshot()`, which checks `indexedDB.databases()` for `gampo_authority` before opening (and aborts `onupgradeneeded` defensively) so fresh or malformed-predecessor profiles never instantiate or mutate IndexedDB. When present, reads `meta`, `wallet`, `operations`, `rounds`, and `finals` in a single `readonly` transaction and closes the connection cleanly.
- **Pure Bridge (`src/observatory/liveSessionBridge.js`):**
  - `adaptLegacyHistoryToObservatory`: converts `useGlobalPnl()` local practice history to `legacy-game` schema-v1 events with `partial` coverage (zero storage/wallet writes).
  - `adaptAuthoritySnapshotToObservatory`: projects committed `gampo_authority` IndexedDB snapshots into live Observatory cuts, `Blackjack Round Explorer` rows, `Integrity Incidents`, and exact practice-credit reconciliation (`complete-within-cut` / `balanced` only when consecutive revisions `1..N` match `wallet.revision`; degrades cleanly to `absent`/`partial`/`corrupt` otherwise, never fabricating synthetic Math Lab cohorts).
  - `buildBlackjackReferenceSample`: deterministic synthetic authority walkthrough (explicitly labeled non-authoritative).
- **Lazy UI (`src/components/observatory/ObservatoryPanel.jsx`):** Lazily loaded on `/insights` and `/observatory` (`src/App.jsx`), exposing `Local Session`, `Live Authority`, and `Blackjack Reference Slice (Synthetic)` tabs with zero write paths (`guard:storage-writers` `0` new debt, `guard:qa-seam` `0` violations).
- **2026-12-25 Verification Summary:** `2,602/2,602` Vitest tests passed, `0` ESLint errors on touched files, `0` `wording:scan` violations, `0` Trivy HIGH/CRITICAL vulnerabilities on `package-lock.json`, `122/122` native Chromium route checks (`57` playable + `4` observatory/activity routes at `1440×960` and `390×844`), `27/27` malformed-predecessor quarantine checks (`0` DB creations on `/blackjack` and `/observatory`), and Chromium + Firefox two-tab + reload + live `/observatory` balanced reconciliation (`GC 995.00 -> GC 1,005.00`, `Residual: GC 0.00`, `Integrity Incidents (0)`).

## 3. Remaining Owner-Gated / Open Release Items

- **Full Multi-Game Wallet Authority Migration (`#50`, `#51`, `#62`):** Blackjack settled finals now feed the read-only `Live Authority` Observatory view without mutating or creating `gampo_authority` on uninitialized/malformed profiles. Migrating the remaining non-Blackjack game writers off legacy `localStorage` remains gated on explicit owner sign-off.
- **Hosted Edge Acceptance (`#40`):** Live multi-provider rotation and hosted soak remain external to offline CI.
- **Repository Protection:** `main` branch protection requires admin authorization by repo owner `Kohnnn`.
