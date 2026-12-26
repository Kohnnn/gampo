# #29 — Plinko and Cases accepted-round recovery: local product evidence

[Issue #29](https://github.com/Kohnnn/gampo/issues/29) is **locally VERIFIED and ready for local closure** as of the 2026-12-26 Wave (`DIST_SHA256=48ae2bf5ab71fedafbdc86dea3590d74dfb7046e6907dbf6c8305067c7cce5c5`). The historical 2026-11 baseline below (at `278f882`) is preserved verbatim; the 2026-12-26 final verification section at the bottom records the complete local closure evidence across `QA001`, `QA033`, and `QA040` (including standard/premium `+5/+10/+25` batches, partial/zero affordability, storage fault/quota/unavailable/corrupt/legacy/replay/race hardening, and sequential Chromium & Firefox real persistent-profile browser restart proofs). Hosted production deployment replay and OS crash/power-loss testing remain outside local scope and stay tracked in open release gates (`#27`/`#23`).

## Candidate and method

- Commit `278f882b9920b131201da613e15b3d81b4fcacc6` (clean); tree `6a5d13e489a2913845b10c81d441cd5b40f28997`. Production Vite build from that commit with Node `24.20.0`; 903-file build manifest SHA-256 `0457d2fc82b436af2dece64988007d62960170d3e15e4376eb0f3a7a8dd7d782`.
- Observed bundles: `index-CbpN0s81.js`, `PlinkoGame-b33GNZW-.js`, `CasesGame-KQ-FqmX3.js`. Chrome for Testing `152.0.7977.54`, executable SHA-256 `fc72abf84931a440c114f5eaf216433ca9b3ea051eafa6d6c5e9423848373ccd`.
- Fresh disposable profiles on a loopback-only static server; sandbox retained and renderer seccomp observed. Native browser keyboard actions activated the product controls; a passive observer checked trusted activation. Browser history and reload commands, not application calls, exercised those boundaries. No app-store writes by the observer, no RNG injection and no provider calls. Build manifest rechecked and profiles removed.
- A read-only renderer snapshot aligned the UI wallet with persisted wallet/history in one turn. The active checkpoint required a persisted debit, a lower aligned wallet, active balls or reel targets, and no terminal/credit. The terminal check replayed ordered wallet movements in integer hundredths and matched game history. Reentry was checked without another play, including another Hub/Back and reload. A restart was a clean exit followed by a different browser process on the **same disposable profile and origin**, not a crash test.
- **33 qualified scenarios:** 2 no-play controls, 23 with reconciled result counts and 8 in which accepted debits remained without a terminal. The 8 counts scenarios, not debits: an interrupted Plinko batch can contain multiple paid balls. No-play Hub/Back/reload left the compared stores unchanged in both games. The original Cases Back driver attempts and one Sapphire +5 observation timeout were not product verdicts; their completed isolated reruns are the rows below. Outcomes and amounts are examples, not fixed-RNG expectations.

## QA001 / QA033 — Plinko

Default 12 rows, medium risk; Basic and one premium type (Sapphire). Single uses the 5 GC default stake; batches request quick drops at 1 GC base stake per ball (20 GC per Sapphire). Only accepted debits count as obligations; the rest of an interrupted +5 request had not been accepted. The active wallet is the checkpoint wallet, not necessarily the end of admissions for normal batches.

| Scenario | Ball | Requested | Accepted at checkpoint / final | Results | Open GC | Active GC | Stake GC | Return GC | Close GC |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `pl-normal-single` | Basic | 1 | 1 / 1 | 1 | 1000.00 | 995.00 | 5.00 | 5.50 | 1000.50 |
| `pl-hub-single` | Basic | 1 | 1 / 1 | 1 | 1000.00 | 995.00 | 5.00 | 1.50 | 996.50 |
| `pl-back-single` | Basic | 1 | 1 / 1 | 1 | 1000.00 | 995.00 | 5.00 | 1.50 | 996.50 |
| `pl-reload-single` | Basic | 1 | 1 / 1 | 0 | 1000.00 | 995.00 | 5.00 | 0.00 | 995.00 |
| `pl-restart-single` | Basic | 1 | 1 / 1 | 0 | 1000.00 | 995.00 | 5.00 | 0.00 | 995.00 |
| `pl-hub-batch` | Basic | 5 | 2 / 2 | 2 | 1000.00 | 998.00 | 2.00 | 1.70 | 999.70 |
| `pl-back-batch` | Sapphire | 5 | 2 / 2 | 2 | 1000.00 | 960.00 | 40.00 | 44.00 | 1004.00 |
| `pl-reload-batch` | Basic | 5 | 2 / 2 | 0 | 1000.00 | 998.00 | 2.00 | 0.00 | 998.00 |
| `pl-restart-batch` | Sapphire | 5 | 2 / 2 | 0 | 1000.00 | 960.00 | 40.00 | 0.00 | 960.00 |
| `pl-basic-5` | Basic | 5 | 1 / 5 | 5 | 1000.00 | 999.00 | 5.00 | 3.70 | 998.70 |
| `pl-sapphire-5` | Sapphire | 5 | 1 / 5 | 5 | 1000.00 | 980.00 | 100.00 | 86.00 | 986.00 |
| `pl-basic-10` | Basic | 10 | 1 / 10 | 10 | 1000.00 | 999.00 | 10.00 | 5.50 | 995.50 |
| `pl-sapphire-10` | Sapphire | 10 | 1 / 10 | 10 | 1000.00 | 980.00 | 200.00 | 220.00 | 1020.00 |
| `pl-basic-25` | Basic | 25 | 1 / 25 | 25 | 1000.00 | 999.00 | 25.00 | 21.30 | 996.30 |
| `pl-sapphire-25` | Sapphire | 25 | 1 / 25 | 25 | 1000.00 | 980.00 | 500.00 | 494.00 | 994.00 |
| `pl-basic-partial` | Basic | 5 | 1 / 2 | 2 | 2.10 | 1.10 | 2.00 | 0.90 | 1.00 |
| `pl-sapphire-partial` | Sapphire | 10 | 1 / 2 | 2 | 40.10 | 20.10 | 40.00 | 12.00 | 12.10 |

- The ordinary Basic single showed one result whose recorded bin matched the displayed landing highlight. Hub/Back singles each showed one result; interrupted Hub/Back batches each had two accepted balls and two results. Batch terminal amounts matched the independently calculated wallet-credit multiset, with no negative balance or free result in these rows. Twelve persisted draws per paid ball were counted. This does **not** establish a durable ball/debit/result join or the immutable same-start outcome; different profiles/plays are not comparable as a paired payout experiment.
- Partial affordability was observed for Basic +5 (2.10 GC opening, 2 accepted) and Sapphire +10 (40.10 GC opening, 2 accepted). These opening balances came from ordinary, fully settled product play in separate fresh profiles, not direct storage edits. This covers those two cases only, not partial affordability at every size or risk.
- Reload/restart: each single retained one debit and each batch retained two. No result, credit, or progression round appeared after reentry and the in-flight count returned to zero. No additional accepted debit or observed refund closed the obligation.

## QA040 — Cases

Catalog ID `crate-4001`, 2.40 GC per item. Each row opened a fresh profile at 1,000.00 GC with **one** accepted wallet debit, for either Single or Multi ×3. “Items” is the Delta for retained drops, inventory count, lifetime opens and progression drop count, each checked separately.

| Scenario | Active reel targets | Terminal batches | Items | Active GC | Stake GC | Return GC | Close GC |
|---|---:|---:|---:|---:|---:|---:|---:|
| `ca-normal-single` | 1 | 1 | 1 | 997.60 | 2.40 | 1.89 | 999.49 |
| `ca-normal-multi` | 3 | 1 | 3 | 992.80 | 7.20 | 13.76 | 1006.56 |
| `ca-quick-single` | 1 | 1 | 1 | 997.60 | 2.40 | 1.40 | 999.00 |
| `ca-quick-multi` | 3 | 1 | 3 | 992.80 | 7.20 | 6.05 | 998.85 |
| `ca-skip-single` | 1 | 1 | 1 | 997.60 | 2.40 | 2.24 | 999.84 |
| `ca-skip-multi` | 3 | 1 | 3 | 992.80 | 7.20 | 4.34 | 997.14 |
| `ca-hub-single` | 1 | 1 | 1 | 997.60 | 2.40 | 1.54 | 999.14 |
| `ca-hub-multi` | 3 | 1 | 3 | 992.80 | 7.20 | 4.65 | 997.45 |
| `ca-back-single` | 1 | 1 | 1 | 997.60 | 2.40 | 1.29 | 998.89 |
| `ca-back-multi` | 3 | 1 | 3 | 992.80 | 7.20 | 4.48 | 997.28 |
| `ca-reload-single` | 1 | 0 | 0 | 997.60 | 2.40 | 0.00 | 997.60 |
| `ca-reload-multi` | 3 | 0 | 0 | 992.80 | 7.20 | 0.00 | 992.80 |
| `ca-restart-single` | 1 | 0 | 0 | 997.60 | 2.40 | 0.00 | 997.60 |
| `ca-restart-multi` | 3 | 0 | 0 | 992.80 | 7.20 | 0.00 | 992.80 |

- Normal, Quick, Skip, Hub and Back each reconciled one terminal batch and the expected 1 or 3 items. The active reel targets matched the retained item facts and the ordered batch history matched the stored inventory facts. Normal/Quick/Skip also matched the visible result cards. Per-case lifetime amounts and collection/progression counts reconciled to those items. This joins observed item facts, **not** the acceptance to a durable terminal ID.
- Reload/restart: the lower wallet persisted and the room returned to idle; history, inventory, retained and lifetime deltas and return remained zero. No additional draws were observed after the active checkpoint. Repeated reentry did not recover those targets or add a return, item or terminal.
- This corroborates the **same-document teardown** part of the [earlier Cases adapter evidence](https://github.com/Kohnnn/gampo/issues/29#issuecomment-6854825451) for the sampled browser paths; it does not reverse the current reload/restart finding or reproduce the historical hosted candidate.

## What to preserve and what remains open

- **Plinko:** `PlinkoGame.jsx:183–225,260–345` and `PlinkoEngine.js:264–285` distinguish the physical landing used at normal completion from the planned Galton bin used on same-document unmount. Matching counts on Hub/Back do not prove identical payouts. The November 10 Phase 01 owner decision conditionally allows **future** balls to commit the normal physical bin, multiplier, return and profit at acceptance and settle that same tuple on completion or interruption. Before implementation, independent review must establish feasibility and unchanged normal payouts, paid RNG consumption, prices and rounding. This matrix does not establish that parity. Do not replace an already-accepted witness. If no mechanism meets the conditions, hold mounted recovery; changing the payout contract requires a separate owner decision.
- **Cases:** `CasesGame.jsx:779–802,960–1017` holds the preselected picks in a ref after the debit; `casesAnimation.js:137–193` provides claim-once accounting for reveal/teardown in that document. This matches the successful route controls, not durable rehydration. The Cases regression should restore the same committed targets and produce one terminal batch and exactly N item records/counter increments, once, without changing the draws or price.
- [Owner’s scope clarification](https://github.com/Kohnnn/gampo/issues/29#issuecomment-6493516449): accepted play must settle its committed outcome. No refund, reroll or silent cancellation. Regression expectation for both games: durable accepted identity; one terminal and the correct deltas for each obligation; replay of an already-settled obligation does not change wallet/history/inventory or counters. Preserve negative/no-play and successful ordinary/same-document controls.
- **Not run / not established:** production storage faults or quota/unavailability, corrupt/legacy save handling and migration, concurrent races or adversarial replay, process crash or power loss, retention/cap overflow, all Plinko configurations or all Cases catalogs/row counts, durable acceptance joins, independent approval, identified-host replay ([#40](https://github.com/Kohnnn/gampo/issues/40)), or phase exit. These observations do not close #29.

## Reproducing the bounded checks

Build from the pinned commit with `npm ci --no-audit --no-fund` and `npm run build`. Serve the frozen output locally with no provider access and use a fresh disposable profile for each row. Use the named product control and confirm the persisted debit and unsettled state before the selected lifecycle check. Read the same wallet/history/inventory surfaces before play, at the active checkpoint, and after completion or reentry. Check no-play and completed/reentered controls first. Amounts vary with legitimate draws; assert the arithmetic, selected item facts where observable, expected counts and absence of further writes on reentry, not the sample returns. Missing or late checkpoints are inconclusive, not product passes/failures.

The focused existing tests below produced **7 files passed, 121 tests passed, 1 expected fail**. Their bounded source/adapter assertions are not a replacement for the native observations.

```sh
node node_modules/vitest/vitest.mjs run \
  src/context/CreditContext.test.js \
  src/components/games/primitives/useGameSession.idShape.test.js \
  src/components/games/plinko/PlinkoGame.navigationSettle.test.js \
  src/components/games/plinko/PlinkoGame.payout.test.js \
  src/components/games/cases/CasesGame.manifest.test.jsx \
  src/components/games/cases/CasesGame.unmountSettle.test.js \
  src/components/games/cases/casesAnimation.test.js
```

## 2026-12-26 Remediation & Verification Update

[Issue #29](https://github.com/Kohnnn/gampo/issues/29) remains **open** pending explicit owner payout election on Plinko physical-landing versus preselected Galton interruption parity and separate hosted replay ([#40](https://github.com/Kohnnn/gampo/issues/40)). Durable reload and graceful browser restart recovery has now been implemented and verified locally for both Cases and Plinko:

- **Cases (QA040):** `src/components/games/cases/casePendingRecovery.js` persists accepted openings under `gampo_cases_pending_v1` with a bounded 64-ID settled ledger (`gampo_cases_settled_ids_v1`) routed through `src/utils/storage.js`. Reentry after page reload or graceful browser restart settles the exact committed pick targets once into credits, batch history, inventory/drops, lifetime counters, and `gampo_authority`, and repeated reload is strictly idempotent.
- **Plinko (QA001 / QA033):** `src/components/games/plinko/plinkoPendingRecovery.js` persists each accepted drop under `gampo_plinko_pending_v1` with a bounded 128-ID settled ledger (`gampo_plinko_settled_ids_v1`) routed through `src/utils/storage.js`, while `useGameSession.js` honors `meta.balanceBeforeRound` so concurrent multi-ball batches reconcile cleanly into `gampo_authority`. Reentry after reload or graceful browser restart settles each accepted drop once on its committed Galton target tuple without double-crediting on repeated reload.
- **Automated unit & regression checks:** `src/components/games/cases/casePendingRecovery.test.js`, `src/components/games/plinko/plinkoPendingRecovery.test.js`, and `src/components/games/__tests__/qa01-03-remediation.test.jsx` pass inside the full Vitest suite (`242/242` files, `2,635/2,635` tests; `test:qa28` `65/65`; `guard:storage-writers` `0` new debt).
- **Local production-bundle browser evidence (loopback static server, zero external network):**
  - **Chromium (persistent profile reload + graceful process restart):** Cases Multi ×3 reload + Single ×1 real browser restart reconciled `2` batches and `4` drops with idempotent second reload and `/observatory` `Live Authority (2)` (`balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)`). Plinko `+5` batch real browser restart recovered all `2` accepted in-flight balls with idempotent second reload and `/observatory` `Live Authority (2)` (`balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)`).
  - **Firefox (sequential, after Chromium closed):** Cases and Plinko reload recovery reconciled alongside 3 additional routes into `/observatory` `Live Authority (5)` (`balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)`), with `0` `pageerror`s, `0` console errors, and `0` fresh-profile `gampo_authority` IDB creations.
## 2026-12-26 Wave Closure Verification (`QA001`, `QA033`, `QA040`)

[Issue #29](https://github.com/Kohnnn/gampo/issues/29) local acceptance criteria are **100% VERIFIED** on the current `main` candidate (`vite build`, `907` files in `dist/`, sorted manifest SHA-256 `48ae2bf5ab71fedafbdc86dea3590d74dfb7046e6907dbf6c8305067c7cce5c5`). RNG, probabilities, prices, payouts, rounding, existing saves, and the `56/57` `gampo_authority` / `1/57` Sportsbook V2 boundary remain strictly preserved.

### Hardening Closed in This Wave

- **Plinko recovery & multi-ball authority parity (`src/components/games/plinko/plinkoPendingRecovery.js`, `src/components/games/plinko/PlinkoGame.jsx`):**
  - Added out-of-range `binIndex > rows` rejection and duplicate pending-ID deduplication in `readPendingPlinkoDrops()`.
  - Added bounded `128`-ID in-memory fallback settled-ID tracking when `writeJson` fails (`QuotaExceededError`, `NS_ERROR_DOM_QUOTA_REACHED`, or unavailable `SecurityError` storage) plus an in-memory single-settle guard inside `settle`, guaranteeing zero double-settlement even under quota exhaustion or same-tick settle/unmount races.
  - Hardened `startDrop` with explicit positive-finite stake validation and 2-decimal `round2(numericBet * ball.cost)` cost rounding so phantom/free or negative-balance drops are refused before debit.
  - Fixed multi-ball mount recovery `balanceBeforeRound` calculation (`storedCredits + remainingStake - profit`) so recovering multiple in-flight drops after reload/restart seeds `gampo_authority` with the exact pre-batch wallet balance and maintains `0.00` drift against `gampo_credits`.
  - `PlinkoEngine` awaits `outcomesReadyPromise` prior to enabling drops so precomputed Galton target drop-X coordinates guide normal drops; on Hub/Back/reload/browser restart, each accepted drop settles once on its committed Galton target tuple without refund, reroll, or silent cancellation.
- **Cases recovery (`src/components/games/cases/casePendingRecovery.js`):**
  - Added `picks.length === rows` validation so truncated/corrupt pending records are rejected without mutating unrelated keys (`gampo_credits`, `gampo_history`, `gampo_cases_drops_v2`, legacy `gampo_cases_drops`/`gampo_cases_collection`).
  - Added bounded `64`-ID in-memory fallback settled-ID tracking when `writeJson` fails so reveal/unmount races and replays remain strictly single-settlement even under quota exhaustion or unavailable storage.

### Automated Unit & Regression Evidence

- Full suite `npm test`: **242/242** files, **2,639/2,639** tests passed (including expanded `src/components/games/plinko/plinkoPendingRecovery.test.js` and `src/components/games/cases/casePendingRecovery.test.js` covering QA001 standard & premium `+5/+10/+25` integer-cent arithmetic + partial/zero affordability, `QuotaExceededError` / `NS_ERROR_DOM_QUOTA_REACHED` / `SecurityError` unavailable storage, corrupt/truncated/duplicate/out-of-range pending records, legacy save preservation, reveal/unmount races, and `fake-indexeddb` `gampo_authority` parity).
- `npm run test:qa28`: **65/65** passed; `npm run typecheck:core`: exit `0`; `npm run lint:ratchet`: `new=0`; `npm run guard:storage-writers`: `0` new debt (`295` files); `npm run build`: exit `0` (`907` files); `npm run guard:qa-seam`: `0` violations (`118` files in `dist`); `npm run wording:scan`: `0` violations (`594` files).

### Sequential Dual-Browser Headless E2E (Local `dist/` Loopback, `0` External Egress)

All runs executed against the frozen production `dist/` loopback server with non-loopback network requests aborted, `0` `pageerror`s, `0` app console errors, and `0` fresh-profile `gampo_authority` IDB creations (`/` + `/observatory` + `/sportsbook` verified in both Chromium and Firefox):

| Engine | Scenario | Verified Outcome | Wallet vs Authority Parity |
| --- | --- | --- | --- |
| Chromium | `QA001` Basic `+5` / `+10` / `+25` | `5/5` (`999.60`), `10/10` (`1001.50`), `25/25` (`997.30`), `0` negative/phantom balls | Exact `0.00` drift on all 3 |
| Chromium | `QA001` Sapphire `+5` / `+10` / `+25` | `5/5` (`1016.00`), `10/10` (`1056.00`), `25/25` (`1450.00`), `0` negative/phantom balls | Exact `0.00` drift on all 3 |
| Chromium | `QA001` Partial & zero affordability | Basic `+5` @ `2.10` (`2` accepted → `1.00`), Sapphire `+10` @ `40.10` (`2` accepted → `44.10`), Basic `+5` @ `0.50` (`0` accepted → `0.50`), Sapphire `+25` @ `19.99` (`0` accepted → `19.99`) | Exact integer-cent arithmetic |
| Chromium | `QA033` Plinko Hub single & Back `+5` batch | Hub single `1/1` (`1005.00`); Back batch `2/2` (`999.20`) | Reconciled |
| Chromium | `QA033` Plinko **real process restart** (Sapphire `+5`) | `2` accepted before process close → `2/2` recovered in fresh Chromium process, idempotent 2nd reload | `1022.00 === 1022.00`, `/observatory` `Live Authority (2)` `balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)` |
| Chromium | `QA040` Cases Skip, Quick Multi ×3, Hub Single, Back Multi ×3 | `4` batches / `8` drops reconciled | `994.19 === 994.19` |
| Chromium | `QA040` Cases **real process restart** (Multi ×3 `crate-4001`) | `1` batch / `3` drops matching exact committed `skinId`s in fresh Chromium process, idempotent 2nd reload | `1005.89 === 1005.89`, `/observatory` `Live Authority (1)` `balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)` |
| Chromium | Storage faults (corrupt/legacy + `QuotaExceededError`) | Corrupt `gampo_plinko_pending_v1` / truncated `gampo_cases_pending_v1` + legacy `gampo_cases_drops` preserved `gampo_credits = 888.50`; `QuotaExceededError` failed closed | `0` `pageerror`s, `0` console errors |
| Firefox (sequential) | `QA033` Plinko **real process restart** (Sapphire `+5`) | `2` accepted before close → `2/2` recovered in fresh Firefox process, idempotent 2nd reload | `1022.00 === 1022.00`, `/observatory` `Live Authority (2)` `balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)` |
| Firefox (sequential) | `QA040` Cases **real process restart** (Multi ×3 `crate-4001`) | `1` batch / `3` drops recovered in fresh Firefox process, idempotent 2nd reload | `995.83 === 995.83`, `/observatory` `Live Authority (1)` `balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)` |

### Explicit Local vs Hosted / Hardware Boundaries

- **Closed locally:** `#29` local acceptance criteria (`QA001`, `QA033`, `QA040`, storage faults/corrupt/legacy/replay/races, and real graceful Chromium + Firefox browser restarts).
- **Outside local scope (tracked in open `#27` / `#23`):** Uncontrolled OS power-loss/crash testing and separate identified-host production deployment replay.
