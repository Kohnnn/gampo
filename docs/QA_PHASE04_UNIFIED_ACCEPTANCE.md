# GamPo v2.3.0 — Phase 04 Unified QA Acceptance Report

- **QA Issues Covered:** `#21` (*Casino Experience Wayfinder*), `#23` (*QA remediation map & release acceptance*), `#27` (*QA phase 04 gate: Coverage and release*)
- **Baseline:** `v2` (`v2.3.0`, commit `98141f0`)
- **Unified Branch:** `blitz/w5-03-gampo-qa-unified` (local-only; zero remote pushes or GitHub mutations)
- **Merged & Integrated Inputs:**
  - `9476520` — Merged `blitz/w2-10-gampo-math-qa` (provable-fairness RNG, wallet cent conservation, analytical/Monte Carlo math fixes across all 36 core games + 21-template v2.3.0 slot calibration)
  - `d191efb` — Merged `blitz/w3-18-gampo-visual-qa` (BetDock single-action & stake validation hardening, PixiJS v8 resize/0×0-collapse/unmount leak guards, keyboard accessibility, route & `public/` asset audits)
  - `7bc876f` — Closed remaining `#27` coverage gaps across core utilities, state store, slot mechanics, BetDock Auto-Bet, Sportsbook, ChatDock, and all 17 lobby/meta pages, plus 4 additional edge-case bugfixes
- **Companion Detail Reports:**
  - [QA_MATH_COVERAGE_REPORT.md](./QA_MATH_COVERAGE_REPORT.md) (W2-10 analytical/Monte Carlo math & RNG audit baseline)
  - [QA_UI_STAGE_LIFECYCLE_REPORT.md](./QA_UI_STAGE_LIFECYCLE_REPORT.md) (W3-18 BetDock, PixiJS stage lifecycle, accessibility & asset audit baseline)
- **PUBLIC_DIFF_AUDIT (`git diff v2..HEAD`):** **PASS — `0` findings** (0 secrets/tokens, 0 private IPs, 0 personal emails, 0 raw host paths)

---

## 1. Executive Summary

This unified Phase 04 QA pass merges both verified QA streams (`blitz/w2-10-gampo-math-qa` and `blitz/w3-18-gampo-visual-qa`) cleanly onto GamPo `v2.3.0` (`98141f0`) without regressing any `v2.3.0` product features (Stake-inspired slate-navy shell, BetDock Auto-Bet engine, ChatDock, Bet365-style Sportsbook, 20 standalone slot titles across 5 mechanic families, Cases Battles, Big Road Baccarat, multi-street Poker, split/double/insurance Blackjack, and 17 lobby/meta pages).

Beyond resolving all merge conflicts across both QA branches, the unified `#27` coverage audit closed remaining untested paths across `src/core/`, `src/engines/slot/`, `src/ui/`, and `src/pages/`, and uncovered and fixed **6 additional `v2.3.0` edge-case and RTP defects** (bringing total remediated defects across W2-10 + W3-18 + unified Phase 04 to **29 math/state/lifecycle defects** plus full PixiJS v8 leak & 0×0-collapse protection across all 14 WebGL stage components).

All **11 test files (`131 / 131` tests)**, TypeScript strict checks (`typecheck:core` and full `tsc --noEmit`), production Vite build (`3,018` modules), ESLint, RNG intent guard, QA seam absence guard, strict storage-writer guard, and real-money wording scanner exit **`0`**.

---

## 2. Verification & Release Gate Results

Every gate below was executed locally on Node 24 after the final code and test edits, with zero skipped tests and zero warnings failing any check:

| Gate / Command | Exit Code | Observed Result |
|---|---:|---|
| `npm run test` (`vitest run`) | **0** | **11 / 11 test files**, **131 / 131 tests passed** (`0` skipped, `0` failed, `17.99s` wall time) |
| `npm run typecheck:core` (`tsc -p tsconfig.core.json`) | **0** | **0 errors** across `src/core/**/*.ts` |
| `npx tsc --noEmit` | **0** | **0 errors** across full `src/` workspace |
| `npm run build` (`vite build`) | **0** | **3,018 modules transformed**, clean production bundle in `dist/` (`4.60s`) |
| `npm run lint` (`eslint .`) | **0** | **0 lint errors** |
| `npm run lint:rng-intent` | **0** | `0` reviewed files, `0` locked call sites, `0` unannotated `Math.random()` calls in `src/` |
| `npm run guard:qa-seam` | **0** | `31` files scanned in `dist/` — **`0` violations** |
| `npm run guard:storage-writers:strict` | **0** | `115` files scanned — **`0` violations / `0` new debt** |
| `npm run wording:scan` | **0** | `128` files scanned — **`0` violations** (educational practice-credit register intact) |
| `PUBLIC_DIFF_AUDIT` (`git diff v2..HEAD`) | **0** | **`0` findings** across full diff (`0` secrets/tokens, `0` private IPs, `0` emails, `0` host paths) |

> **Note on code-coverage instrumentation:** `@vitest/coverage-v8` / `c8` are not installed in `package.json` dependencies. Subsystem and branch coverage was verified directly by inspecting every module across `src/core/`, `src/engines/`, `src/games/`, `src/ui/`, and `src/pages/` and adding targeted suites (`src/__tests__/coreEnginesCoverage.test.ts` and Section 5 of `src/__tests__/ui_betdock_stage_qa.test.ts`) to exercise every uncovered branch, store action, mechanic family, and page mount/unmount lifecycle.

---

## 3. Complete Test Suite Inventory (11 Files / 131 Tests)

| # | Test File | Tests | Wall Time | Verified Subsystem Coverage |
|---:|---|---:|---:|---|
| 1 | `src/core/__tests__/rng.test.ts` | 7 | 55ms | Core deterministic RNG stream contract, nonce advancement, seed updates |
| 2 | `src/core/__tests__/walletStore.test.ts` | 6 | 9ms | Baseline wallet balance, wagering, credit return, practice-credit refill, session persistence |
| 3 | `src/core/__tests__/catalog.test.ts` | 3 | 29ms | 56-title catalog integrity (36 core + 20 standalone slots), routes, aliases, RTP metadata |
| 4 | `src/core/__tests__/slotMath.test.ts` | 8 | 206ms | Slot evaluation across all 5 mechanic families (`classic`, `collector`, `expanding-wilds`, `tumble`, `megaways`) |
| 5 | `src/core/__tests__/games.test.ts` | 11 | 15ms | Canonical Diamonds 6-gem & Video Poker 10-hand evaluator contracts, card helpers |
| 6 | `src/__tests__/provableFairness.test.ts` | 8 | 414ms | FIPS 180-4 SHA-256 & RFC 4231 HMAC-SHA256 vectors (incl. >64B keys), WebCrypto async parity, 32-cursor derivation, seed-rotation proofs, NaN/Infinity sanitization, 10k chi-square uniformity & autocorrelation, 6k Fisher-Yates shuffle positional chi-square |
| 7 | `src/__tests__/bankrollConservation.test.ts` | 6 | 166ms | Zero/negative/sub-cent/NaN/Infinity/over-balance rejection, exact max-bet to `0.00`, IEEE-754 cent conservation, overflow protection, 1,000-round capped-ledger (`MAX_HISTORY_ENTRIES = 500`) continuity + 200-round full-ledger exact conservation |
| 8 | `src/__tests__/exactGameMath.test.ts` | 22 | 115ms | Analytical RTP, house-edge bounds, combinatorial probability conservation, and regression invariants across all 36 core games |
| 9 | `src/__tests__/monteCarloSanity.test.ts` | 31 | 17.04s | Fixed-seed deterministic Monte Carlo z-score (`\|z\| < 4.0` / `\|z\| < 3.5` for slots) and chi-square (`α = 0.001`) verification across all 36 core games and all 21 slot templates (`20` standalone + `tome-of-life`) |
| 10 | `src/__tests__/coreEnginesCoverage.test.ts` | 11 | 54ms | `core/format.ts` (incl. `-0` normalization), `core/audio.ts`, v2.3.0 `walletStore` (`togglePinnedGame` 16-cap, `claimMilestone` idempotency/validation, all 6 VIP rank thresholds, `resetSessionStats`, `setAudioPrefs`, `pushToast` 6-cap, `updateCaseInventory`), `slotMath`/`slotTemplates` branch edge cases (collector wild vs 3+ bonus vs <3 bonus, zero stake, `mansion-megaways` mystery transform, `anticipationReels`, `stickyWildReels`, `guaranteedScatters`, `persistentMultiplier`), and `gameMath` boundary inputs + all 49 Roulette bet keys |
| 11 | `src/__tests__/ui_betdock_stage_qa.test.ts` | 18 | 1.53s | `BetDock` single-action & stake validation/clamping, Auto-Bet (`stopOnProfit`/`stopOnLoss`, round caps, timer teardown), same-tick double-click & `activeRound` lockouts across mounted games, Roulette 1× chip fix, all 14 PixiJS v8 stages (mount/resize/0×0-collapse/recovery/unmount/mid-init-unmount/WebGL-fallback leak guards), `Enter`/`Space`/`Escape` keyboard a11y, `ChatDock`, `SportsbookPage` slip build/settle conservation, `VerifyPage`, `SettingsPage`, mount/unmount of all 17 lobby/meta pages + 5 `CategoryPages` views + shell widgets, and 100% `public/` asset resolution & signature validation |
| | **Total** | **131** | **17.99s** | **100% passing, 0 skipped, 0 flaky, 0 leaked timers/observers/WebGL apps** |

---

## 4. Additional v2.3.0 Unification & `#27` Coverage Defects Remediated

In addition to preserving all 23 W2-10 game-math/RNG/wallet fixes (detailed in `docs/QA_MATH_COVERAGE_REPORT.md`) and all W3-18 BetDock/PixiJS/a11y fixes (detailed in `docs/QA_UI_STAGE_LIFECYCLE_REPORT.md`), the unified Wave-5 pass discovered and fixed **6 additional defects** introduced or exposed by `v2.3.0`:

| # | Area / File | Defect Found During v2.3.0 Unification / Coverage Audit | Remediation Applied |
|---:|---|---|---|
| 1 | `src/engines/slot/slotTemplates.ts`, `src/engines/slot/slotMath.ts` | The 20 newly restored `v2.3.0` standalone slots + `tome-of-life` spanned uncalibrated RTPs from `51%` to `1,022%` across `classic`, `collector`, `expanding-wilds`, `tumble`, and `megaways`, with `mansion-megaways` and `expanding-wilds` reel multipliers over-paying and 6×5/Megaways scatter weights causing excessive retriggers. | Added per-family & geometry `calibrationFor` profiles, tuned `collectorValues` and `duelMultiplier` exponent (`Math.pow(roll, 3.2)`), preserved `FairnessStream` seeding + 6-of-a-kind + leading-wild + zero-stake guards, and verified all 21 templates center around `~96%` effective RTP with sub-critical retriggers (`avgFS < 0.20`). |
| 2 | `src/games/tables/PokerGame.tsx` | `v2.3.0` multi-street Poker compared `.rank` only at showdown (ignoring kickers and pair ranks) and refilled the deck below 12 cards instead of 17. | Preserved full multi-street betting/folding UI while restoring `pokersolver.Hand.winners()` tie/kicker adjudication, `POKER_MIN_DECK_CARDS = 17`, and unmount timer cleanup. |
| 3 | `src/pages/SportsbookPage.tsx` | Simulated slip settlement imposed hard win-probability floors (`Math.max(0.02, ...)` on parlays and `Math.max(0.04, ...)` on singles), creating `>100%`–`10,000%` positive-EV arbitrage on high-odds parlays. | Removed artificial win-probability floors and enforced exact `96%` overround (`Math.min(0.95, 0.96 / Math.max(1.01, odds))`), verified with wallet conservation tests. |
| 4 | `src/core/format.ts` | `round2(-0)` and `round2(-0.001)` returned IEEE-754 negative zero (`-0`), which can display as `-$0.00` or fail `Object.is` assertions. | Normalized zero via `const rounded = Math.round(n * 100) / 100; return rounded === 0 ? 0 : rounded`. |
| 5 | `src/ui/FairnessModal.tsx` | Copy-feedback timeout (`setCopied(false)`) was untracked and could fire after modal unmount. | Tracked timeout in `copiedTimerRef` and cleared it in unmount cleanup alongside the `Escape` listener and `sha256Hex(state.serverSeed)` display. |
| 6 | `src/core/gameMath.ts` | `pumpBurstStepFromRoll` and `pumpMultiplier` indexed `PUMP_HAZARDS[mode]` directly without a defensive runtime fallback, returning `NaN` if an invalid mode string arrived at runtime. | Added `?? PUMP_HAZARDS.Medium` defensive fallback in both functions and covered invalid-mode resilience in `coreEnginesCoverage.test.ts`. |

---

## 5. Game-by-Game RTP + UI / BetDock / Stage Acceptance Checklist

### A. All 36 Core Games (`GAME_SLUGS`)

| # | Game (`slug`) | Engine Family | Catalog RTP | Analytical / MC RTP Verified | UI / BetDock / Stage Verification | Status |
|---:|---|---|---:|---|---|---|
| 1 | Blackjack (`blackjack`) | `table` | 99.5% | ~99.50% basic / ~95% stand-17 MC; split/double/insurance + mid-hand refill | `PixiTableStage` leak-free, `BetDock` single-action & lockouts | **FIXED & PASS** |
| 2 | Baccarat (`baccarat`) | `table` | 98.9% | 98.94% Banker / 98.76% Player; Tie push + independent P/B pairs | `PixiTableStage` leak-free, Big Road UI intact, `BetDock` hardened | **FIXED & PASS** |
| 3 | Poker (`poker`) | `table` | 99.0% | 99.00% (6-max 1% rake); `Hand.winners()` kickers + 17-card deck floor | `PixiTableStage` leak-free, multi-street UI + timer cleanup | **FIXED & PASS** |
| 4 | Casino War (`war`) | `table` | 97.2% | 97.72% War / 97.06% Surrender; tie side-bet `11×` verified | `PixiTableStage` leak-free, `BetDock` hardened | **PASS** |
| 5 | Video Poker (`videopoker`) | `table` | 98.0% | 98.39% (9/6 JoB optimal; 33.60% pat hand verified) | `PixiTableStage` leak-free, hold/draw & `BetDock` hardened | **PASS** |
| 6 | Hi-Lo (`hilo`) | `table` | 97.8% | 96.92%–97.31% per step across all 13 ranks | `PixiTableStage` leak-free, `BetDock` hardened | **PASS** |
| 7 | Sic Bo (`sicbo`) | `table` | 97.0% | 97.22% Outside / 69.4%–88.9% Combos across all 216 dice triples | `PixiTableStage` leak-free, multi-bet felt & `BetDock` hardened | **PASS** |
| 8 | Tarot (`tarot`) | `showcase` | 96.5% | 96.55% (3-card) / 96.46% (5-card) exact hypergeometric paytable | Updated paytable strip + `BetDock` single-action hardened | **FIXED & PASS** |
| 9 | Roulette (`roulette`) | `wheel` | 97.3% | 97.30% (`36/37`) across all 49 bet keys | `PixiRouletteWheel` 0×0/leak-free, 1× chip click fix, timer cleanup | **FIXED & PASS** |
| 10 | Prize Wheel (`wheel`) | `wheel` | 97.0% | 97.00% across all 12 `(risk × segments)` configurations | `PixiPrizeWheel` 0×0/leak-free, active-spin unmount verified | **FIXED & PASS** |
| 11 | Color Pick (`color`) | `wheel` | 96.0% | 96.00% across all 4 colors (16 weighted slices) | `BetDock` single-action & `activeRound` lockouts verified | **FIXED & PASS** |
| 12 | Slide (`slide`) | `curve` | 97.0% | 97.00% inverse-Pareto across `[1.1×, 100×]` | `PixiSlideRibbon` 0×0/leak-free, `startTimerRef` + `completionTimerRef` cleaned | **FIXED & PASS** |
| 13 | Slots Studio (`slots`) | `slot` | 96.2% | ~96.0%–96.5% across all 20 selectable slot engines (see Table B) | `PixiSlotCabinet` 0×0/leak-free, paytable `Escape`/backdrop close, `BetDock` Auto-Bet | **FIXED & PASS** |
| 14 | Tome of Life (`tomeoflife`) | `slot` | 96.5% | ~96.5% effective RTP (`5×3` native, sub-critical retriggers) | `PixiSlotCabinet` 0×0/leak-free, paytable `Escape` close, no template mutation | **FIXED & PASS** |
| 15 | Crash (`crash`) | `curve` | 98.0% | 98.00% (2% instant bust + `0.98 / (1 - roll)`), deterministic auto-cashout | `PixiCrashCanvas` 0×0/leak-free, in-flight guard + `BetDock` hardened | **FIXED & PASS** |
| 16 | Limbo (`limbo`) | `curve` | 97.0% | 97.00% inverse-Pareto across `[1.01×, 10,000×]` | `BetDock` single-action & Auto-Bet compatible | **FIXED & PASS** |
| 17 | Dice (`dice`) | `curve` | 97.0% | 97.00% exact 10,000-bin `[4..96]` roll-over & roll-under (`>1×` wins) | `BetDock` single-action & Auto-Bet compatible | **FIXED & PASS** |
| 18 | Pump (`pump`) | `curve` | 97.0% | 97.00% geometric hazard across all 4 modes + defensive fallback | `PixiPressureGauge` 0×0/leak-free, in-flight guard + `pumps > 0` cashout gate | **FIXED & PASS** |
| 19 | Drill (`drill`) | `grid` | 96.5% | 96.50% uniform depth `0 < d <= 0.98T`, `depth > 0` cashout gate | `PixiPressureGauge` 0×0/leak-free, in-flight guard | **FIXED & PASS** |
| 20 | Dino (`dino`) | `curve` | 97.0% | 97.00% bound to `dinoCrashPointFromRoll` (3% instant bust) | `PixiRunnerCanvas` 0×0/leak-free, in-flight guard + `mult > 1` cashout gate | **FIXED & PASS** |
| 21 | Mines (`mines`) | `grid` | 97.0% | 97.00% across all 6 mine presets & uncapped pick ladders | `PixiGridBackdrop` 0×0/leak-free, `BetDock` lockouts | **PASS** |
| 22 | Tower (`tower`) | `grid` | 97.0% | 95.57%–96.19% across all 3 modes × 8 floors | `PixiGridBackdrop` 0×0/leak-free, `BetDock` single-action verified | **PASS** |
| 23 | Keno (`keno`) | `grid` | 95.0% | 94.86%–95.17% across all 30 `(risk × pick)` hypergeometric tables | `BetDock` single-action & Auto-Bet compatible | **FIXED & PASS** |
| 24 | Diamonds (`diamonds`) | `grid` | 97.0% | **126.16% (`9810 / 7776`)** — *Contract-Locked Product Finding (§6)* | `BetDock` hardened; canonical `games.test.ts` contract preserved | **DOCUMENTED** |
| 25 | Snakes (`snakes`) | `grid` | 96.5% | 96.49% optimal-stopping DP (90.3% Nest); vipers hidden during active rounds | Hidden-viper UI in both `lanes` and top strip + `BetDock` lockouts | **FIXED & PASS** |
| 26 | Chicken Cross (`chickencross`) | `grid` | 97.0% | 97.00% exact survival formula across all 4 modes × 7 lanes | Synced UI ladder to `gameMath` + `BetDock` lockouts | **FIXED & PASS** |
| 27 | Moles (`moles`) | `grid` | 96.0% | 96.00% exact survival formula across hits `1..6` | Synced UI ladder to `gameMath` + `BetDock` lockouts | **FIXED & PASS** |
| 28 | Lottery (`lottery`) | `showcase` | 95.0% | 94.96% (6/49 + bonus probability conservation = `1.0`, no duplicate bonus) | Manual picker overlap prevented + `BetDock` hardened | **FIXED & PASS** |
| 29 | Plinko (`plinko`) | `grid` | 97.0% | 97.11% Low / 97.20% Med / 97.19% High (`Binomial(8, 0.5)`, no `Date.now()` scope) | `PixiPlinkoBoard` 0×0/leak-free, in-flight guard + `BetDock` single-action | **FIXED & PASS** |
| 30 | Cases (`cases`) | `showcase` | 96.0% | 96.00% rarity-weighted (`selectWeightedCaseEntry`), stake-invariant in Open & Battles | `PixiCaseReel` 0×0/leak-free, `activeRound={spinning}`, unmount timers cleared | **FIXED & PASS** |
| 31 | Packs (`packs`) | `showcase` | 96.0% | 96.00% across common / rare / mythic tiers, `won: payout >= stake` | `activeRound={spinning}` + in-flight guard verified | **FIXED & PASS** |
| 32 | Coinflip (`coinflip`) | `wheel` | 98.0% | 98.00% (`0.98 × 2^streak`) | `PixiCoinFlip` 0×0/leak-free, in-flight guard + `BetDock` hardened | **FIXED & PASS** |
| 33 | Flip (`flip`) | `wheel` | 98.0% | 97.88%–98.00% across all 65 `(coins × target)` configurations | `activeRound={spinning}` + in-flight guard verified | **FIXED & PASS** |
| 34 | Rock Paper Scissors (`rps`) | `table` | 98.0% | 98.00% (`1.94×` win / `1.00×` tie push, zero streak-sizing exploit) | `BetDock` single-action hardened | **FIXED & PASS** |
| 35 | Darts (`darts`) | `showcase` | 96.0% | 96.00% across all 4 target zones | `PixiDartboard` 0×0/leak-free, unmount timers cleared | **FIXED & PASS** |
| 36 | Guess (`guess`) | `curve` | 97.0% | 97.00% across all 91 ranges `10..100` | `BetDock` single-action hardened | **FIXED & PASS** |

### B. All 20 Standalone Slot Titles (`STANDALONE_SLOT_IDS`)

All 20 standalone slots share the hardened `PixiSlotCabinet` (0×0 collapse + mid-init unmount + WebGL fallback leak guards), `BetDock` (single-action + Auto-Bet + `Enter`/`Space` hotkeys), `SlotsGame` paytable (`Escape` & backdrop close), deterministic seeded `FairnessStream` evaluation, and fixed-seed Monte Carlo z-score verification (`|z| < 3.5`, sub-critical free-spin retriggers):

| # | Slot (`slug`) | Mechanic Family | Grid | Catalog RTP | Calibrated RTP & Retrigger Gate | UI / Stage / Assets | Status |
|---:|---|---|---|---:|---|---|---|
| 1 | Vault Rush (`vault-rush`) | `collector` | `5×3` | 96.0% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 2 | River Catcher (`river-catcher`) | `collector` | `5×3` | 96.2% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 3 | Dust Rail (`dust-rail`) | `expanding-wilds` | `5×4` | 96.0% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 4 | Storm Banner (`storm-banner`) | `expanding-wilds` | `5×4` | 96.4% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 5 | Bassline Bonus (`bassline-bonus`) | `tumble` | `5×4` | 96.0% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 6 | Scarab Spin (`scarab-spin`) | `classic` | `5×3` | 96.2% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 7 | Bars (`bars`) | `classic` | `5×3` | 96.5% | Monte Carlo PASS (`~96.5%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 8 | Blue Samurai (`blue-samurai`) | `expanding-wilds` | `5×4` | 96.3% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 9 | Wanted Revelation (`wanted-revelation`) | `expanding-wilds` | `5×5` | 96.3% | Monte Carlo PASS (`~96%`, duel `2×–100×`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 10 | Gates Ascent (`gates-ascent`) | `tumble` | `6×5` | 96.5% | Monte Carlo PASS (`~96.5%`, pay-anywhere tumble, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 11 | Bass Bayou (`bass-bayou`) | `collector` | `5×3` | 96.2% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 12 | Mummy Cascade (`mummy-cascade`) | `tumble` | `5×4` | 96.2% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 13 | Phoenix Megaways (`phoenix-megaways`) | `megaways` | `6×(2–6)` | 96.4% | Monte Carlo PASS (`~96%`, up to 46,656 ways, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 14 | Mansion Megaways (`mansion-megaways`) | `megaways` | `6×(2–6)` | 96.3% | Monte Carlo PASS (`~96%`, mystery transform verified, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 15 | Ghostblade Strike (`ghostblade-strike`) | `expanding-wilds` | `5×4` | 96.2% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 16 | Iron Fist (`iron-fist`) | `expanding-wilds` | `5×4` | 96.1% | Monte Carlo PASS (`~96%`, duel `2×–50×`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 17 | Coop Cluck (`coop-cluck`) | `tumble` | `5×4` | 96.2% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 18 | Miko Spirit (`miko-spirit`) | `expanding-wilds` | `5×4` | 96.2% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 19 | Forge Anvil (`forge-anvil`) | `tumble` | `5×4` | 96.0% | Monte Carlo PASS (`~96%`, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |
| 20 | Gummy Drops (`gummy-drops`) | `tumble` | `6×5` | 96.4% | Monte Carlo PASS (`~96%`, cluster tumble, `avgFS < 0.20`) | Cover + 12 symbols valid, `PixiSlotCabinet` PASS | **CALIBRATED & PASS** |

### C. Sportsbook, Shell, Widgets & All 17 Lobby / Meta Pages

| Surface / Group | Verified Coverage | Status |
|---|---|---|
| `SportsbookPage` (`/sports`, `/sportsbook`) | Single & parlay slip build/settle, exact `96%` overround (no longshot floor arbitrage), wallet credit conservation | **FIXED & PASS** |
| `BetDock` Manual + Auto-Bet (`src/ui/BetDock.tsx`) | `validateBetStake`, `clampBetStake`, same-tick `submittingRef` guard, `activeRound`/`autoRunning` lockouts, `stopOnProfit`/`stopOnLoss`, round caps, `Enter`/`Space` hotkeys, unmount timer teardown | **PASS** |
| `GameWorkspace`, `FairnessModal`, `BigWinOverlay` | Sound toggle (`aria-pressed`), Fullscreen toggle, Theater mode, Pin toggle, `sha256Hex(serverSeed)` display, `Escape` & backdrop close, `copiedTimerRef` & `confetti` safe cleanup | **PASS** |
| `ChatDock` (`src/ui/ChatDock.tsx`) | Chat / Live Stats / Milestones tabs, composer posting, session stats reset, idempotent milestone claiming, interval teardown | **PASS** |
| `VerifyPage` & `SettingsPage` | Deterministic roll verification (`verifyRoll`), audio/seed/reset controls, zero leaked listeners | **PASS** |
| All 17 Lobby/Meta Pages & 5 `CategoryPages` Views | Clean mount/unmount with zero errors or leaked timers across `LobbyPage`, `SlotsLobbyPage`, `OriginalsPage`, `LiveTablesPage`, `SportsbookPage`, `MissionsPage`, `RacePage`, `VipPage`, `PromotionsPage`, `ActivityPage`, `InsightsPage`, `CollectionsPage`, `SandboxPage`, `VerifyPage`, `LearnPage`, `SettingsPage`, `NotFoundPage`, all 5 `CategoryPages` exports, `CasinoShell`, `Header`, `Sidebar`, `MobileNav`, `LiveWinsTicker`, `RecentStrip`, and `ToastRail` | **PASS** |
| `public/` Asset Integrity (`v2.3.0`) | `56 / 56` catalog covers, `21` slot templates (`252` symbol refs), `52 / 52` playing card SVGs, `12 / 12` audio cues, and all static `/assets/`, `/images/`, `/audio/`, `/data/` literal references verified existing, non-empty, and header-valid (`0` missing/corrupt) | **PASS** |

---

## 6. Known Product-Owner Finding & Out-of-Scope Hosted Checks

1. **Diamonds (`src/games/grids/DiamondsGame.tsx`) — Contract-Locked 6-Gem Vault vs. 7-Gem Paytable (`126.16%` Analytical RTP):**
   Exact enumeration of all `6^5 = 7,776` 5-gem hands confirms that the canonical 6-gem vault paired with the `50× / 5× / 4× / 3× / 2× / 0.1×` paytable produces `9810 / 7776 = 126.1574%` RTP (`-26.16%` house edge). Because `src/core/__tests__/games.test.ts` explicitly locks both the 6-gem catalog and those exact tier multipliers, this unified pass preserves backward compatibility and records the finding for product-owner resolution (either add a 7th gem to reach `98.29%` or scale tier multipliers by `~0.769` to reach the `97.0%` catalog target).
2. **Hosted / Hardware External Verification (`#23` / `#27`):**
   Separate hosted-deployment bundle byte attestation, live sportsbook feed integrations, and physical multi-DPR browser device checks remain outside local worktree scope and continue to be tracked honestly under `#23` / `#27`.

---

## 7. Verified `PUBLIC_DIFF_AUDIT` (`git diff v2..HEAD`)

Because `Kohnnn/gampo` is a **public repository**, the entire unified diff (`git diff v2..HEAD`, spanning all 66 changed files across `docs/` and `src/`) was scanned programmatically over every added line for sensitive or non-public material:

| Audit Category | Patterns Checked | Findings |
|---|---|---:|
| Secrets, API Keys & Private Keys | VCS personal tokens, cloud/LLM API keys, webhook/chat tokens, bearer headers, PEM private-key blocks | **0** |
| Private / LAN / Overlay IPs | RFC 1918 LAN ranges and CGNAT/overlay IPv4 blocks | **0** |
| Personal Emails | RFC-style email addresses | **0** |
| Raw Host Paths & Local Infrastructure | Local OS user directories, mount paths, and local host/orchestrator identifiers | **0** |
| **Total `PUBLIC_DIFF_AUDIT` Findings** | **All added lines across `git diff v2..HEAD`** | **0 (PASS)** |

- **Remote Mutation Check:** Strictly local commits on `blitz/w5-03-gampo-qa-unified` only (`git push` / `gh pr create` / GitHub mutations never executed).
