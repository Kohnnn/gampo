# #61 — Observatory synthetic reliability benchmark

OBS-12 exercises a detached, disposable checkpoint against an independent synthetic source. On this fixture, storage refusal did not change the retained authority evidence or the unresolved round. Telemetry off, on, and with a throwing sink produced the same authority cut and practice-credit reconciliation. This is not a browser, wallet, authority, or native-storage acceptance run.

## Storage and replay

`runReliabilityBench()` returns `{ storeVersion, storage, delivery, isolation, telemetry, privacy }` and reads no runtime clock. The store is a fresh in-memory map keyed by synthetic profile alias. Each write replaces one serialized checkpoint only after its fault and quota checks pass. The quota is measured in JavaScript string code units, not browser bytes. Checkpoint v2 is a storage envelope; it does not change the Observatory event schema version (v1).

An independent fixture supplies events, coverage, and observed opening and closing balances. The benchmark uses `createObservatoryCut` and `reconcilePracticeCredits`; it does not infer those inputs from a cached total. A v2 checkpoint can be reused only after its epoch, cut revision, and normalized retained streams agree with the rebuild. A current-shaped checkpoint without source evidence yields no cut or reconciliation. A v1 wallet row may migrate as partial `legacy-wallet` evidence with no authority coordinates and an unknown timestamp, never as a debit, a grant, or proof of coverage. Validated legacy streams in a same-epoch checkpoint at or below the source revision can be carried forward unjoined; they cannot augment the authority stream.

The primary cut at revision 6 has a settled round (100 stake, 180 gross), an open acceptance (50 stake), its stage, a rejection, and a 25-cent grant. Two observations supply the opening 1,000 and closing 1,055 practice GC cents. The reconciliation reports `balanced`, an accepted debit of 150, gross of 180, a grant of 25, and zero residual. `round-open` remains open; the apparent balance does not settle it. Unless noted, recovery reproduces this cut, including all six authority event IDs and both diagnostics.

| Case | Read | Write | Recovery |
| --- | --- | --- | --- |
| `current` | `current` | `not-attempted` | Verified checkpoint |
| `absent` | `absent` | `stored` | Source rebuild |
| `quota` | `stale-checkpoint` | `quota` | Source rebuild; prior revision 5 blob unchanged |
| `writeFailure` | `stale-checkpoint` | `write-failed` | Source rebuild; prior blob unchanged |
| `readFailure` | `read-failed` | `not-attempted` | Source rebuild; prior blob unchanged |
| `corrupt` | `corrupt` | `stored` | Source rebuild replaces malformed JSON |
| `unavailable` | `unavailable` | `not-attempted` | Source rebuild without a store |
| `legacy`, `legacyReload` | `legacy`, then `current` | `upgraded`, then `not-attempted` | Source rebuild, then verified checkpoint on reload with the same source; the unjoined row survives |
| `unsupported` | `unsupported-version` | `not-attempted` | Source rebuild; v3 blob unchanged |
| `stale` | `stale-checkpoint` | `stored` | Source rebuild replaces revision 5 |
| `checkpointMismatch` | `checkpoint-mismatch` | `stored` | Same revision and IDs but altered debit (101 instead of 100); source rebuild replaces the blob |
| `retained`, `retainedReload` | `absent`, then `current` | `stored`, then `not-attempted` | With cap 7, only newer `diagnostic-2` survives; checkpoint reload preserves the same cut |
| `retentionBlocked` | `absent` | `retention-blocked` | Cap 5 cannot fit six protected authority rows; the full source view still includes all evidence and the unresolved round |
| `unverified` | `unverified-checkpoint` | `not-attempted` | No result without independent source; v2 blob unchanged |

The quota test sets the cap to the prior blob's length and attempts to replace it with a larger checkpoint. Retention can remove only diagnostic rows (oldest synthetic timestamp first, canonical event order for ties). It does not delete authoritative or legacy evidence to meet the cap. Reversed deliveries and equal duplicate acceptances/terminals yield the same projection and reconciliation as the original stream. A repeated acceptance ID with a different stake and a terminal whose durable sequence precedes its acceptance are separately rejected.

A second profile started with no checkpoint despite overlapping fixture aliases. Two modeled isolated tabs each began with a revision 6 checkpoint. After one received revision 7 with the actual synthetic terminal (+75 gross), only that tab showed the closed round and 1,130 closing cents. No shared-storage races, locking, leader election, browser events, atomic cross-tab transactions, or convergence guarantees were tested. `isolation.tabs.coordination` is `not-modeled`.

## Privacy and telemetry

The audit scanned 21 local surfaces, including Observatory cut streams and pages, JSON cut/dashboard/incident views, reconciliation, the metric and adapter registries and six adapter results, the Blackjack explorer, the incident console, Personal Protection, Math Lab results, fairness replay, telemetry snapshots and callback arguments, storage outcomes, and rejection messages. These are existing local views and sanitized recorder rows; there is no mounted exporter, collector, network sink, or retry here. The optional callbacks are in-memory only. The standalone run had networking disabled.

Negative controls attempted extra secret seed, hidden hole card, future draw order, token, private path, and raw error fields. A separate shape-valid two-card payload before public reveal had to be rejected. Replay returned its unavailable descriptor for the hostile token input, and telemetry recorded a diagnostic drop without delivering that input to the callback. Store and sink exceptions included hostile error/path values; the public report retained only outcome tags or counters. The run observed **12 successful rejection checks and zero canary hits**. This canary scan is not a general sanitizer or a proof about arbitrary strings: ID fields still require trusted synthetic aliases, and raw exception stacks, native payloads and profiles are not export formats.

| Mode | Accepted observations | Callback calls | Sink failures |
| --- | ---: | ---: | ---: |
| Off (no recorder) | 0 | 0 | 0 |
| On (detached recorder + in-memory callback) | 3 | 3 | 0 |
| Throwing callback | 3 | 3 | 3 |

Parity compares normalized authority-containing streams and the projected authority/reconciliation snapshot, not telemetry counters or elapsed time. Sink failures do not reject the valid local observations.

## Observed overhead

Offline Node `v24.20.0`, Linux x64. Each size contains exactly the indicated number of reversed synthetic authority records: accepted/terminal pairs (49, 499, or 2,499 respectively), one unresolved acceptance, and one grant. `measureReliabilityBench({ nowMs, warmups, samples })` times a checkpoint map lookup, JSON parse and envelope decode (`read`); `createObservatoryCut` including row validation/ordering (`project`); and `reconcilePracticeCredits` (`reconcile`). Setup, validation of each measured result, and aggregation are untimed. Readback of a checkpoint plus projection is not a measurement of native storage or of the entire recovery procedure.

The runtime timer is injected as Node `performance.now()`, independent of synthetic event clocks. The measured observation uses **5 warmups and 20 retained samples per size**, nearest-rank p50 and p95, in milliseconds (rounded for display). These observations are not SLOs or production/browser latency claims.

| Records | Read p50 | Read p95 | Project p50 | Project p95 | Reconcile p50 | Reconcile p95 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 0.103725 | 0.175423 | 0.254316 | 0.753659 | 0.019989 | 0.044550 |
| 1,000 | 0.865110 | 0.980920 | 2.115646 | 3.088733 | 0.062608 | 0.090678 |
| 5,000 | 4.182886 | 4.773519 | 10.113952 | 14.368488 | 0.290521 | 0.369393 |

Reproduce from the detached checkout with Node 24.20.0. The command emits JSON including unrounded measurements. The table records the integrated `obs6-verify-01` benchmark (exit 0).

```sh
ROOT=<workspace-root>
export TMPDIR="$ROOT/tmp"
bwrap --unshare-net --ro-bind / / --bind "$ROOT" "$ROOT" --dev /dev --proc /proc \
  --ro-bind "$PWD/node_modules" "$PWD/node_modules" --ro-bind "$PWD/.git" "$PWD/.git" \
  --chdir "$PWD" --setenv TMPDIR "$TMPDIR" --setenv npm_config_cache "$TMPDIR/npm-cache" \
  --setenv GIT_OPTIONAL_LOCKS 0 /bin/bash -c 'node --input-type=module -e '\''import { performance } from "node:perf_hooks"; import { runReliabilityBench, measureReliabilityBench } from "./src/observatory/reliabilityBench.js"; const run = runReliabilityBench(); console.log(JSON.stringify({ telemetryParity: run.telemetry.parity, privacy: run.privacy, timing: measureReliabilityBench({ nowMs: () => performance.now(), warmups: 5, samples: 20 }) }));'\'''
```
