# GamPo UI, PixiJS Stage Resize, Leak Guard & BetDock Single-Action QA Report

- **Issues Advanced:** `#21` (*Casino Experience Wayfinder*), `#23` (*41 findings QA remediation*)
- **Scope:** UI shell, `BetDock` single-action & stake validation invariants, PixiJS v8 stage mount/resize/0×0-collapse/unmount lifecycle, keyboard accessibility, Lobby navigation, and `public/` asset resolution (strictly UI/Canvas/BetDock lifecycle; zero overlap with game-math tests).
- **Primary Test Suite:** `src/__tests__/ui_betdock_stage_qa.test.ts`

---

## 1. Findings Discovered & Remediated

### A. BetDock Single-Action Invariant & Stake Input Validation
| Area | Defect Identified | Fix Applied |
| :--- | :--- | :--- |
| `src/ui/BetDock.tsx` | Rapid same-tick double-clicks could invoke `onPlay` twice before React committed `activeRound={true}`. | Added synchronous `submittingRef` re-entrancy guard synchronized with `activeRound` and microtask release. |
| `src/ui/BetDock.tsx` | Numeric `NaN` / empty / `0` / negative / over-balance inputs could leak `NaN` into `<input value>` or silently coerce to `minStake` instead of disabling submission; stake input, mode toggle, and quick buttons stayed enabled during active rounds. | Switched to raw controlled `stakeText` with exported pure helpers `validateBetStake` and `clampBetStake`; set `aria-invalid`, disabled primary action on invalid/zero/negative/NaN/over-balance values, disabled stake/mode/quick controls while `activeRound` is active, and clamped `½`/`2×`/`Min`/`Max` within `[minStake, min(maxStake, balance)]`. |
| `src/games/showcase/CasesGame.tsx`, `FlipGame.tsx`, `PacksGame.tsx` | `spinning` state was not forwarded as `activeRound` to `GameWorkspace` (and `FlipGame`/`PacksGame` lacked an in-flight guard in `onPlay`), allowing double-triggers mid-animation. | Forwarded `activeRound={spinning}` and guarded `onPlay` while in-flight; cleared unmount timers in `CasesGame` and `DartsGame`. |
| `src/games/showcase/PlinkoGame.tsx`, `CoinFlipGame.tsx`, `src/games/curves/{Crash,Dino,Drill,Pump}Game.tsx` | `onPlay` / `startRound` / `startRun` handlers did not defensively return when a round was already active. | Added defensive in-flight early returns so programmatic or rapid triggers cannot double-debit practice credits. |
| `src/games/wheels/RouletteGame.tsx` | Passed both `onSelect` and `onNumberSelect` to `EuropeanFelt`, whose `emitNumber` invokes both callbacks — placing 2× chips on every single-number click; spin-start timeout was also uncleaned on unmount. | Removed redundant `onNumberSelect` prop so single-number selection places exactly 1× chip, and cleared `spinDelayTimerRef` on unmount. |
| `src/games/wheels/SlideGame.tsx` | Delayed slide-start `setTimeout` was not tracked or cancelled on unmount (only completion fallback timer was cleared). | Tracked and cleared both `startTimerRef` and `completionTimerRef` in `clearTimers()` on settlement and unmount. |

### B. PixiJS Stage Resize, 0×0 Container Collapse & Lifecycle Leak Guards
| Stage / Engine | Defect Identified | Fix Applied |
| :--- | :--- | :--- |
| `src/engines/wheel/PixiRouletteWheel.tsx`, `PixiPrizeWheel.tsx`, `PixiSlideRibbon.tsx` | Used Pixi `resizeTo: host` (risking uncontrolled `renderer.resize(0, 0)` on container collapse); unmounting while `app.init()` was pending returned early without destroying the late-initialized `Application`; ticker callbacks were never explicitly removed on cleanup. | Replaced `resizeTo: host` with single guarded `ResizeObserver` resizing via explicit positive dimensions and safely no-oping on 0×0 collapse; destroyed late-resolving `Application` when `disposed`; explicitly removed ticker callbacks and detached only the Pixi canvas (preserving React child overlays). |
| `src/engines/showcase/pixiShared.ts` (Plinko, CaseReel, CoinFlip, Dartboard) | `new ResizeObserver` lacked feature-detection guard; `catch` block called `app.destroy()` unguarded (risking unhandled rejection on WebGL init failure); `resize()` resized renderer to `1×1` during 0×0 collapse. | Guarded `typeof ResizeObserver !== 'undefined'`, wrapped destroy safely, added 0×0 collapse no-op after initial layout, and guaranteed canvas detachment on cleanup. Also fixed stale closure dimensions in `PixiCaseReel.tsx`. |
| `src/engines/slot/PixiSlotCabinet.tsx` | `init()` had no `try/catch`; unmounting before `app.init()` completed called `app.destroy()` unguarded (throwing in PixiJS v8); `layout()` lacked `cancelled` / `!app.renderer` / 0×0 collapse guards. | Added `try/catch` fallback, `appInitialized` lifecycle gating, 0×0 resize no-op guard, and safe observer/ticker/app teardown. |
| `src/engines/grid/PixiGridBackdrop.tsx` (Tower & Mines backdrop) | Used `resizeTo: host`, lacked `try/catch` around `app.init()`, never removed its ticker callback, and included `paused`/`onReady` in the mount effect dependencies (rebuilding WebGL app on prop updates). | Switched to refs for `paused`/`onReady`, added guarded `ResizeObserver` with 0×0 collapse protection, explicit ticker removal, and mid-init unmount destroy. |
| `src/engines/table/PixiTableStage.tsx` | Cleanup nulled `app = null` before `await app.init()` resolved, leaking the late-initialized `Application` on mid-init unmount; anonymous ticker callback was never removed. | Bound local `const instance = new Application()` so late-resolving init always destroys on unmount; tracked and removed `tickFn` explicitly; guarded `ResizeObserver` and 0×0 collapse. |
| `src/engines/curve/PixiCrashCanvas.tsx`, `PixiPressureGauge.tsx`, `PixiRunnerCanvas.tsx` | Unwrapped `await instance.init(...)`, unguarded `new ResizeObserver`, and unguarded `app.destroy()` in cleanup. | Added `try/catch` fallback, `ResizeObserver` availability and 0×0 collapse guards, and safe ticker/app teardown. |

### C. Keyboard Accessibility, Workspace Controls & Lobby Navigation
| Area | Defect Identified | Fix Applied |
| :--- | :--- | :--- |
| `src/ui/BetDock.tsx` | Pressing `Enter` in `#stake` did not submit a valid bet; no `Space` keyboard action shortcut when idle. | Added `Enter` submit handler on `#stake` and cleaned-up `window` `keydown` `Space` shortcut (ignored during `activeRound`, inside editable/interactive targets, or while any `[role="dialog"]` modal is open). |
| `src/ui/FairnessModal.tsx`, `src/ui/BigWinOverlay.tsx`, `src/games/slots/SlotsGame.tsx`, `TomeOfLifeGame.tsx` | Modals (`role="dialog"`) did not close on `Escape`. | Added cleaned-up `Escape` key listeners (plus backdrop click-to-close on `FairnessModal` and paytable dialogs) with zero leaked `window` listeners. |
| `src/ui/GameWorkspace.tsx` | Toolbar `Toggle sound` and `Fullscreen` buttons had no `onClick` handlers. | Wired `Toggle sound` to `walletStore` + `audioEngine` (`aria-pressed`) and `Fullscreen` to safe stage fullscreen toggle. |
| `src/pages/LobbyPage.tsx` | `Arcade` category pill routed back to `/` instead of `/live` (where `LiveTablesPage` renders `Tables & arcade`). | Routed `Arcade` pill cleanly to `/live`; verified all `Sidebar`, `LobbyPage`, and `MobileNav` links resolve to declared routes in `src/App.tsx`. |

---

## 2. Asset Resolution Audit (`public/`)

Automated audit verified every referenced raster, vector, audio, and data asset resolves to an existing, non-empty, header-valid file inside `public/`:

| Asset Group | Checked | Missing / Invalid | Signature Validation |
| :--- | :---: | :---: | :--- |
| `GAME_CATALOG` game covers (`src/core/catalog.ts`) | 36 | 0 | `RIFF....WEBP` |
| `SLOT_TEMPLATES` symbol artwork (6 templates × 9 symbols) | 54 | 0 | `RIFF....WEBP` |
| Playing card deck SVGs (`CardDeckView.tsx`, 13 × 4) | 52 | 0 | `<svg` |
| `AUDIO_MANIFEST` sound cues (`src/core/audio.ts`) | 12 | 0 | `RIFF....WAVE` / `OggS` |
| All static literal `/assets/`, `/images/`, `/audio/`, `/data/` paths across `src/` | 59+ | 0 | Non-empty & header-checked |

---

## 3. Verification Matrix

- **Unit & Lifecycle Suite (`npm run test`):** All existing core suites (`walletStore`, `catalog`, `rng`, `slotMath`, `games`) plus `src/__tests__/ui_betdock_stage_qa.test.ts` covering:
  - BetDock validation/clamping (`""`, `"0"`, negative, `NaN`, `Infinity`, over-balance, over-max, 0-balance)
  - Same-tick double-click and `activeRound` lockouts across mounted `RouletteGame`, `WheelGame`, `PlinkoGame`, `SlotsGame`, `SlideGame`, `TowerGame`, `CasesGame`, `FlipGame`, and `PacksGame`
  - Mount → resize → `0×0` container collapse → recovery → unmount leak verification across all 14 PixiJS stage components (0 leaked `ResizeObserver`, 0 leaked Pixi `Application`, 0 leaked tickers, 0 leaked `requestAnimationFrame`, 0 leaked `window` listeners, 0 invalid `0×0` renderer resizes)
  - Mid-init async unmount destruction across 8 PixiJS stages and WebGL init-failure graceful fallback
  - Active spin/slide + `0×0` collapse + mid-animation unmount for Roulette, PrizeWheel, SlideRibbon, and SlotCabinet
  - Keyboard accessibility (`Enter`, `Space`, `Escape`, `Ctrl+K`) and Lobby/Sidebar/MobileNav route resolution
  - Full `public/` asset resolution & file header integrity
- **Production Build & Repo Guards:** Verified with `npm run build`, `npx tsc --noEmit`, `npm run wording:scan`, `npm run guard:qa-seam`, `npm run guard:storage-writers`, and `npm run lint`.
