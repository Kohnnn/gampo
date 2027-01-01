# Gampo v2.2.0 — Provable-Fairness RNG & Casino Game-Math QA Coverage Report

- **QA Issues Advanced:** `#23` (*QA remediation map & release acceptance*) and `#27` (*QA phase 04 gate: Coverage and release*)
- **Baseline:** `v2.2.0` (`aeee4c2`)
- **Branch:** `blitz/w2-10-gampo-math-qa`
- **Scope:** Core cryptographic RNG & provable fairness (`src/core/rng.ts`), bankroll ledger conservation (`src/core/walletStore.ts`), slot engine & templates (`src/engines/slot/slotMath.ts`, `src/engines/slot/slotTemplates.ts`), pure game-math authority (`src/core/gameMath.ts`), all 36 shipped games across 6 engine families, and exhaustive deterministic Vitest QA suites (`src/__tests__/`).
- **PUBLIC_DIFF_AUDIT:** `0 findings` (verified via regex scan over `git diff v2..HEAD` for secrets, tokens, cookies, private IPs, personal emails, and raw host paths).

---

## 1. Executive Summary

A full cryptographic, analytical, and fixed-seed Monte Carlo audit of all **36 games** and **6 slot templates** shipped in Gampo v2.2.0 uncovered **23 genuine mathematical, state-race, edge-case, and bankroll defects** (including busted Blackjack hands winning, missing Baccarat tie pushes, >100%–8,866% inverted curve distributions on Limbo/Slide/Crash/Pump/Drill, uniform-bucket 502% RTP Plinko, runaway 6×5 Slot free-spin retriggers, dropped 6-of-a-kind slot wins, Poker kicker-ignoring `.rank` ties and 17-card deck underflow, IEEE-754 cent-drift wallet rejection, and unhashed server seed display in `FairnessModal`).

All remediable defects were fixed at the mathematical source in `src/core/rng.ts`, `src/core/walletStore.ts`, `src/core/gameMath.ts`, `src/engines/slot/slotMath.ts`, `src/engines/slot/slotTemplates.ts`, `src/ui/FairnessModal.tsx`, and the wired game components. One intentional contract-locked discrepancy (`Diamonds`: 6-gem vault vs. 7-gem paytable) is preserved to keep v2.1.0 `src/core/__tests__/games.test.ts` green and documented as an explicit product-owner finding below.

---

## 2. Verification & Gate Results

All checks ran cleanly on local Node 24 with exit code `0`:

| Gate / Command | Result | Details |
|---|---|---|
| `npm run test` (`vitest run`) | **PASS (0)** | **9 / 9 test files**, **75 / 75 tests passed** (5 baseline core suites + 4 new QA suites, 100% deterministic fixed seeds) |
| `npm run typecheck:core` (`tsc -p tsconfig.core.json`) | **PASS (0)** | 0 errors across `src/core/**/*.ts` including `gameMath.ts`, `rng.ts`, `walletStore.ts` |
| `npx tsc --noEmit` | **PASS (0)** | 0 errors across entire `src/` workspace |
| `npm run build` (`vite build`) | **PASS (0)** | Clean production bundle (`dist/`, 3,016 modules) |
| `npm run guard:qa-seam` | **PASS (0)** | 31 files scanned in `dist/` — 0 violations |
| `npm run guard:storage-writers:strict` | **PASS (0)** | 112 files scanned — 0 unguarded storage writers |
| `npm run lint` (`eslint .`) | **PASS (0)** | 0 lint errors |
| `npm run lint:rng-intent` | **PASS (0)** | 0 `Math.random()` occurrences in `src/` |
| `PUBLIC_DIFF_AUDIT` (`git diff v2..HEAD`) | **PASS (0)** | **0 findings** (zero secrets, private IPs, personal emails, or raw host paths) |

### Test Suite Inventory (9 Files / 75 Tests)

| Test File | Tests | Scope Covered |
|---|---:|---|
| `src/__tests__/provableFairness.test.ts` | 8 | FIPS 180-4 SHA-256 vectors, RFC 4231 HMAC-SHA256 vectors (incl. >64B keys), WebCrypto parity (`verifyRollAsync` & `verifyHmacRollAsync`), 32-cursor multi-block derivation, nonce monotonicity, seed-rotation retroactive proof, NaN/Infinity input sanitization, 10k chi-square uniformity + lag-1 autocorrelation, 6k Fisher-Yates shuffle positional chi-square |
| `src/__tests__/bankrollConservation.test.ts` | 5 | Zero/negative/sub-cent/NaN/Infinity/over-balance rejection, exact max-bet to `0.00`, IEEE-754 cent conservation (`0.30 - 0.10 - 0.20 === 0`), overflow protection (`Number.MAX_VALUE`), 1,000-round multi-game exact accounting & ledger `balanceAfter` invariants |
| `src/__tests__/exactGameMath.test.ts` | 22 | Analytical RTP, house-edge bounds, combinatorial probability conservation, and bug-regression assertions across all 36 games and 6 slot templates |
| `src/__tests__/monteCarloSanity.test.ts` | 16 | 100% deterministic fixed-seed Monte Carlo z-score (`|z| < 4.0`) and chi-square (`α = 0.001`) verification across all 36 games and all 6 slot templates |
| `src/core/__tests__/catalog.test.ts` | 3 | 36-game catalog completeness, routing, aliases, RTP metadata |
| `src/core/__tests__/games.test.ts` | 4 | Canonical v2.1.0 Diamonds 6-gem & Video Poker 10-hand evaluator contracts |
| `src/core/__tests__/rng.test.ts` | 7 | Existing core RNG unit contract |
| `src/core/__tests__/slotMath.test.ts` | 4 | Existing slot spin/wild/scatter/multiplier contract |
| `src/core/__tests__/walletStore.test.ts` | 6 | Existing wallet store unit contract |
| **Total** | **75** | **100% passing, 0 skipped, 0 flaky** |

---

## 3. Defects Uncovered & Remediated

| # | Area / Game | Root Cause Defect Found | Remediation Applied |
|---:|---|---|---|
| 1 | `core/rng.ts` | Missing RFC 2104 HMAC-SHA256 & multi-block cursor derivation; `NaN`/`Infinity` in `verifyRoll` / `nextInt` produced `NaN`/`Infinity`; reversed `nextRange(max, min)` inverted bounds. | Added `sha256Hex`, `hmacSha256Bytes`, `hmacSha256Hex`, `deriveCursorBytes`, `deriveCursorFloat`, `verifyHmacRoll`, `verifyHmacRollAsync`, `createSeededStream`; sanitized non-finite indices/limits/ranges. |
| 2 | `ui/FairnessModal.tsx` | Displayed unhashed raw `state.serverSeed` under the `"Server seed hash"` label. | Hashed active seed via `sha256Hex(state.serverSeed)` for display. |
| 3 | `core/walletStore.ts` | Unrounded IEEE-754 arithmetic caused cent drift (`0.3 - 0.1 = 0.19999999999999998 < 0.2`, rejecting valid bets); sub-cent dust stakes (`0.001`) & `Number.MAX_VALUE` overflow could corrupt balance. | Enforced `round2` cent conservation, sub-cent rejection (`safeAmount <= 0`), and finite non-negative overflow guards on `placeStake`, `creditReturn`, and `claimPracticeCredits`. |
| 4 | `Blackjack` | Busted player hands (`> 21`) won whenever `playerTotal > dealerTotal`; `hit()`/`double()` read stale `cards[0]` so dealer drew duplicate cards; double-down push returned `1x` instead of `2x`; dealer natural BJ tied non-natural 21; empty shoe lacked mid-hand refill. | Extracted `settleBlackjackHand` & `blackjackHandTotal`; bust always loses; explicit remaining deck & doubled stake passed to `finish()`; natural BJ precedence and mid-hand shoe refill enforced. |
| 5 | `Baccarat` | Tie outcomes forfeited Player & Banker stakes (`89.3%` RTP instead of `~98.9%`); single `pair` string masked simultaneous Banker Pair when Player also held a pair. | Restored standard Punto Banco Tie push (`1x`) for Player/Banker and evaluated `playerPair` & `bankerPair` independently. |
| 6 | `Poker (6-Max)` | Pot contained only hero's wager (winning showdown lost 5% net -> `15.8%` RTP); compared `hand.rank` only (ignoring kickers & pair ranks); deck refilled at `< 12` instead of `17` cards; failed raise left `heroTurn = false` permanently. | Enforced `POKER_MIN_DECK_CARDS = 17`, checked `placeStake` before locking turn, switched to `pokersolver.Hand.winners()`, and settled full 6-seat pot with 1% rake (`99.00%` RTP). |
| 7 | `Limbo` | Polynomial `1.01 + roll^2.35 * 9998.99` combined with `100 / ((1/target)*97)` multiplier yielded `202%`–`8,866%` RTP. | Replaced with exact provably-fair inverse-Pareto `floor((0.97 / (1 - roll)) * 100) / 100` paying exact `target` (`97.00%` RTP across `[1.01, 10000]`). |
| 8 | `Slide` | Polynomial `1.1 + roll^2.15 * 98.9` yielded `177.6%`–`1,400%` RTP. | Replaced with exact inverse-Pareto `slideOutcomeFromRoll` (`97.00%` RTP across `[1.1, 100]`). |
| 9 | `Crash` | Crash floor at `1.85x` allowed guaranteed `180%` RTP at `autoTarget = 1.80`; auto-cashout tick race; dual-line rejected valid single line when `balance === stake`. | Implemented standard 2% instant-bust + `0.98 / (1 - roll)` curve (`98.00%` RTP), deterministic auto-cashout precedence at exact `autoTarget`, and safe dual-line remainder handling. |
| 10 | `Dino` | Ignored `nextRoll('dino').roll` and grew multiplier deterministically to `12x` with 100% immediate cashout safety. | Bound round bust to `dinoCrashPointFromRoll(fairness.roll)` (`97.00%` RTP, 3% instant bust) and gated cashout on `multiplier > 1`. |
| 11 | `Dice` | Slider bounds `[2, 98]` allowed `98%` win chance with `97/98 = 0.9898x` winning payout (loss on win); `toFixed(2)` produced uneven `100.00` edge bin. | Clamped threshold to `[4, 96]` (`minMultiplier = 1.0104x > 1.00x`) and switched to exact 10,000-bin `floor(roll * 10000) / 100` (`97.00%` exact RTP). |
| 12 | `Pump` | Initial `1.08x` multiplier + `burstPoint >= 0.50` (`0.86` Easy) allowed risk-free cashout & `474%` RTP. | Switched to geometric `pumpBurstStepFromRoll(mode, roll)` starting at `pumps = 0, mult = 1.00` (cashout gated on `pumps > 0`), exact `0.97 / (1 - h)^k` pricing (`97.00%` RTP). |
| 13 | `Drill` | Initial `1.02x` multiplier + `collapseDepth >= 60%` allowed risk-free cashout & `436%` RTP. | Switched to uniform `collapseDepth ∈ (0, depthTarget)` with `0.965 / (1 - d/T)` pricing and cashout gated on `depth > 0` (`96.50%` RTP). |
| 14 | `Plinko` | Uniform bucket selection (`nextInt(9)`) yielded `105.6%` / `212.2%` / `502.2%` RTP; non-deterministic `Date.now()` in RNG scope; duplicated ladder tables. | Implemented true 8-peg `Binomial(8, 0.5)` deflection path (`plinkoBucketFromRolls`), shared `PLINKO_LADDERS` calibrated to `97.11%`–`97.20%` RTP, removed `Date.now()` from RNG scope. |
| 15 | `Prize Wheel` | `Medium` (`162.5%`) and `High` (`363.9%`) tables exceeded 100% RTP; mod-7/8/9 tiling distorted 10/20/30/50-slice wheels. | Built exact 10-slot base profiles (`sum = 9.70`) and `0.97 * N` high-risk jackpot slice -> exact `97.00%` RTP across all 12 `(risk × segments)` configs. |
| 16 | `Color Pick` | Equal 4/16 slice counts with `2x/3x/5x/14x` multipliers yielded `50%` (Emerald) to `350%` (Gold) RTP. | Weighted 16-slice wheel (`8 / 4 / 3 / 1`) with `1.92x / 3.84x / 5.12x / 15.36x` -> exact `96.00%` RTP on all 4 colors. |
| 17 | `Slots & Tome of Life` | 6-of-a-kind dropped (`payouts[6]` undefined); 6+ scatters paid `0`; leading `WILD` hardcoded base symbol to `A`; `6×5` geometry triggered runaway `avgFS = 0.992` (`14,464%` effective RTP) while `5×3` paid `36%`; `stake <= 0` defaulted to `1`; `TomeOfLifeGame` mutated global `slotTemplates`. | Added `payouts[6]` + highest-tier scatter lookup, fixed leading-wild resolution, zeroed payout on invalid/zero stake, set `tome-of-life` natively to `5×3`, and calibrated per-geometry weights/paytables to `~96%` effective RTP with `avgFS ∈ [0.15, 0.21]`. |
| 18 | `Keno` | Heuristic formula produced `8.8%` (Low 1-pick) to `115.4%` (High 10-pick) RTP. | Replaced with exact `N=40, K=10` hypergeometric-calibrated paytables (`94.86%`–`95.17%` RTP across all 30 configs). |
| 19 | `Lottery` | Original paytable returned `4.97%` RTP; manual picker allowed bonus ball to duplicate a main ticket number. | Calibrated 6/49 + bonus paytable (`250,000x / 5,000x / 250x / 25x / 7.8x` -> exact `94.96%` RTP) and prevented main/bonus overlap. |
| 20 | `Chicken Cross`, `Moles`, `Snakes` | Linear multipliers caused `125.9%` Easy Chicken, `100.3%` 1-hit Moles, and `149.5%` Nest Snakes (with visible vipers). | Replaced with exact survival formulas (`97.00%` Chicken, `96.00%` Moles) and optimal-stopping DP calibrated hidden-viper Snakes (`96.49%` max RTP). |
| 21 | `Cases` & `Packs` | Cases paid raw `valueGc` capped at `3x` (stake-size arbitrage); Packs returned `161%`–`632.5%` RTP (guaranteed profit). | Normalized rarity-weighted case tables to exact `96.00%` RTP scaling linearly with stake; calibrated Pack ladders to exact `96.00%` RTP with proper `won: payout >= stake`. |
| 22 | `CoinFlip`, `Flip`, `Darts`, `RPS`, `Guess` | CoinFlip compounded 7.5%/flip (`67.7%` at 5 streak); Flip gave `160%` (1 coin) to `0.1%` (10 coins); Darts gave `102.5%`–`130.2%`; RPS gave `74.2%`; Guess capped at `80x` (`80%` at range 100). | Calibrated exact binomial/survival/fair-odds tables: CoinFlip `98.00%`, Flip `98.00%`, Darts `96.00%`, RPS `98.00%` (`1.94x` win / `1.00x` tie push, zero streak-sizing exploit), Guess `97.00%` across `10..100`. |
| 23 | `Tarot` | 4/12 radiant spread paytables returned `203.64%` (3-card) and `257.58%` (5-card) RTP. | Calibrated exact hypergeometric paytables (`0.8 / 2.1 / 5.5` for 3-card -> `96.55%` RTP; `0.4 / 1.0 / 2.5 / 4.5` for 5-card -> `96.46%` RTP) and updated UI paytable strip. |

---

## 4. Game-by-Game Analytical & Monte Carlo RTP Audit (All 36 Games)

| # | Game (`slug`) | Family | Catalog Target | Exact Analytical RTP | House Edge | Status |
|---:|---|---|---:|---:|---:|---|
| 1 | Blackjack (`blackjack`) | table | 99.5% | ~99.50% (basic) / ~95% (stand-17 MC) | ~0.50% | **FIXED & PASS** |
| 2 | Baccarat (`baccarat`) | table | 98.9% | 98.94% (Banker) / 98.76% (Player) | 1.06% / 1.24% | **FIXED & PASS** |
| 3 | Poker (`poker`) | table | 99.0% | 99.00% (6-max 1% rake symmetry) | 1.00% | **FIXED & PASS** |
| 4 | Casino War (`war`) | table | 97.2% | 97.72% (War) / 97.06% (Surrender) | 2.28% / 2.94% | **PASS** |
| 5 | Video Poker (`videopoker`) | table | 98.0% | 98.39% (9/6 JoB optimal; 33.60% pat) | 1.61% | **PASS** |
| 6 | Hi-Lo (`hilo`) | table | 97.8% | 96.92%–97.31% per step (13 ranks) | ~3.00% | **PASS** |
| 7 | Sic Bo (`sicbo`) | table | 97.0% | 97.22% (Outside) / 69.4%–88.9% (Combos) | 2.78% (Outside) | **PASS** |
| 8 | Tarot (`tarot`) | showcase | 96.5% | 96.55% (3-card) / 96.46% (5-card) | 3.45% / 3.54% | **FIXED & PASS** |
| 9 | Roulette (`roulette`) | wheel | 97.3% | 97.30% (`36/37`, all 49 bet types) | 2.70% | **PASS** |
| 10 | Prize Wheel (`wheel`) | wheel | 97.0% | 97.00% (all 12 risk × segment configs) | 3.00% | **FIXED & PASS** |
| 11 | Color Pick (`color`) | wheel | 96.0% | 96.00% (all 4 colors, 16 weighted slices) | 4.00% | **FIXED & PASS** |
| 12 | Slide (`slide`) | curve | 97.0% | 97.00% (`1.1x..100x` inverse Pareto) | 3.00% | **FIXED & PASS** |
| 13 | Slots (`slots`) | slot | 96.0% | ~95.8%–96.4% effective (5 templates) | ~3.6%–4.2% | **FIXED & PASS** |
| 14 | Tome of Life (`tomeoflife`) | slot | 96.5% | ~96.5% effective (5×3 native) | ~3.5% | **FIXED & PASS** |
| 15 | Crash (`crash`) | curve | 98.0% | 98.00% (`1.01x..1000x`, 2% instant bust) | 2.00% | **FIXED & PASS** |
| 16 | Limbo (`limbo`) | curve | 97.0% | 97.00% (`1.01x..10,000x` inverse Pareto) | 3.00% | **FIXED & PASS** |
| 17 | Dice (`dice`) | curve | 97.0% | 97.00% (`[4..96]` over & under, >1x wins) | 3.00% | **FIXED & PASS** |
| 18 | Pump (`pump`) | curve | 97.0% | 97.00% (all 4 modes × step `k >= 1`) | 3.00% | **FIXED & PASS** |
| 19 | Drill (`drill`) | grid | 96.5% | 96.50% (all depths `0 < d <= 0.98T`) | 3.50% | **FIXED & PASS** |
| 20 | Dino (`dino`) | curve | 97.0% | 97.00% (`1.01x..12x`, 3% instant bust) | 3.00% | **FIXED & PASS** |
| 21 | Mines (`mines`) | grid | 97.0% | 97.00% (all 6 mine presets, uncapped picks) | 3.00% | **PASS** |
| 22 | Tower 8-Floor (`tower`) | grid | 97.0% | 95.57%–96.19% (all 3 modes × 8 floors) | 3.81%–4.43% | **PASS** |
| 23 | Keno (`keno`) | grid | 95.0% | 94.86%–95.17% (all 30 risk × pick configs) | ~5.00% | **FIXED & PASS** |
| 24 | Diamonds (`diamonds`) | grid | 97.0% | **126.16% (`9810 / 7776`)** — *see Finding §5* | **-26.16%** | **DOCUMENTED** |
| 25 | Snakes (`snakes`) | grid | 96.5% | 96.49% (optimal stopping DP; 90.3% Nest) | 3.51% | **FIXED & PASS** |
| 26 | Chicken Cross (`chickencross`) | grid | 97.0% | 97.00% (all 4 difficulties × 7 lanes) | 3.00% | **FIXED & PASS** |
| 27 | Moles (`moles`) | grid | 96.0% | 96.00% (hits `1..6`) | 4.00% | **FIXED & PASS** |
| 28 | Lottery (`lottery`) | showcase | 95.0% | 94.96% (6/49 + bonus conservation = 1.0) | 5.04% | **FIXED & PASS** |
| 29 | Plinko (`plinko`) | grid | 97.0% | 97.11% Low / 97.20% Med / 97.19% High | ~2.85% | **FIXED & PASS** |
| 30 | Cases (`cases`) | showcase | 96.0% | 96.00% (rarity-weighted, stake-invariant) | 4.00% | **FIXED & PASS** |
| 31 | Packs (`packs`) | showcase | 96.0% | 96.00% (common / rare / mythic) | 4.00% | **FIXED & PASS** |
| 32 | Coinflip (`coinflip`) | wheel | 98.0% | 98.00% (`0.98 * 2^streak`) | 2.00% | **FIXED & PASS** |
| 33 | Flip (`flip`) | wheel | 98.0% | 97.88%–98.00% (all 65 coin × target configs) | ~2.00% | **FIXED & PASS** |
| 34 | Rock Paper Scissors (`rps`) | table | 98.0% | 98.00% (`1.94x` win / `1.00x` tie push) | 2.00% | **FIXED & PASS** |
| 35 | Darts (`darts`) | showcase | 96.0% | 96.00% (all 4 target zones) | 4.00% | **FIXED & PASS** |
| 36 | Guess (`guess`) | curve | 97.0% | 97.00% (all 91 ranges `10..100`) | 3.00% | **FIXED & PASS** |

---

## 5. Open Product-Decision Finding (`#23` / `#27`)

- **Diamonds (`src/games/grids/DiamondsGame.tsx`) — 6-Gem Vault vs. 7-Gem Paytable (`126.16%` Theoretical RTP):**
  Exhaustive enumeration of all `6^5 = 7,776` 5-gem hands shows that Gampo's v2.1.0 canonical 6-gem catalog (`Diamond`, `Ruby`, `Emerald`, `Amethyst`, `Topaz`, `Sapphire`) paired with the 7-gem Stake paytable (`50x / 5x / 4x / 3x / 2x / 0.1x`) produces an exact analytical RTP of `9810 / 7776 = 126.1574%` (whereas 7 uniform gems with that paytable yield `98.29%` RTP). Because both the 6-gem catalog and the exact 7 tier multipliers are asserted by the existing v2.1.0 contract test `src/core/__tests__/games.test.ts`, this QA pass preserved backward compatibility and documented the finding for product-owner sign-off (either add a 7th gem asset or scale tier multipliers by `~0.769` to reach the `97.0%` catalog target).
- **Hosted-Gated External Checks (carried from `#27` / `#23`):** Separate hosted-production deployment byte attestation, live sportsbook provider feeds, and physical hardware DPR checks remain out of local worktree scope and honestly tracked under `#23` / `#27`.
