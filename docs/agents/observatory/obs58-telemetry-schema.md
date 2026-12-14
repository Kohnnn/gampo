# #58 — Synthetic fairness replay and telemetry schema (v1)

OBS-09 is an unmounted, in-memory fixture reader and recorder. It does not read production history, RNG state, wallet state, storage, or app results. It performs no cryptography, makes no claim of game fairness and has **zero external export**: no OpenTelemetry SDK, collector, network, storage writer, or console logging. The mapping below specifies how to interpret local values, not an enabled pipeline.

## Replay evidence

`describeFairnessReplay({ route, algorithm: { name, version }, history, commitment, reveal, verification })` returns these enum fields with `basis: 'synthetic-classification'` and an explicit `status`. A bad shape, unknown enum value, or incompatible route/algorithm pair produces the same `unavailable` descriptor with unknown evidence and `verification: 'not-checked'`. Input is pre-adjudicated synthetic evidence; `matched` means a fixture reports that both the historical commitment and causal replay result matched. This module cannot establish that match, the chronology, or the truth of any fixture claim.

| `route` | Causal `algorithm.name` / `algorithm.version` | Possible status with sufficient evidence |
| --- | --- | --- |
| `fair-rng-sync` | `hash-to-32` / `fair-rng-hash-to-32-v1` | `deterministic_fallback` |
| `fair-rng-async` | `hash-to-32` / `fair-rng-hash-to-32-v1` when the fallback supplied the result; otherwise `hmac-sha256` / `fair-rng-hmac-sha256-v1` for the native HMAC result | `deterministic_fallback` only for the hash; HMAC alone is `unavailable` |
| `provably-fair` | `hmac-sha256` / `provably-fair-hmac-sha256-v1` | `verified` |
| `unknown` | `unknown` / `unknown` | `unavailable` |

The `unknown` algorithm pair is also permitted on a known route and never implies replayability. These versions are local schema identifiers for the reference implementations; they are not versions persisted by the native routes. The [local RNG](../../../src/utils/fairRng.js) selects the sync result with the lightweight hash. A later HMAC digest is only an annotation; a `fair-rng-hmac-sha256-v1` annotation on a sync fixture normalizes to the causal hash. The async route starts with the same hash and replaces it with the HMAC-derived result when available. Both local routes lack a server commitment protocol, even if a synthetic fixture supplies `committed-before`. [ProvablyFair](../../../src/utils/ProvablyFair.js) computes a SHA-256 commitment, has a seed rotation/reveal history and offers HMAC replay for the base roll. The versions distinguish these two HMAC uses: the local route includes a game discriminator in its HMAC message, while the class's base roll does not. These references do not establish any observed route's publication order, seed custody, result, or eligibility.

- `history`: `historical` | `active` | `unknown`; `commitment`: `committed-before` | `missing` | `unknown`; `reveal`: `revealed` | `not-revealed` | `unknown`; `verification`: `matched` | `mismatch` | `not-checked`.
- `verified` requires the recognized causal `provably-fair` algorithm, `historical`, `committed-before`, `revealed`, and `matched`. This classifies one fixture only.
- `deterministic_fallback` requires the recognized causal hash, `historical`, and `revealed`, with no reported `mismatch`. It describes ability to reproduce via a non-cryptographic algorithm, not proof of a prior commitment or a successful replay. A `mismatch` suppresses both status paths. Active, unknown, unrevealed and otherwise insufficient evidence is `unavailable`.

## Recording boundary

`createFairnessTelemetry(sink?)` provides `{ openTrace, record, snapshot }`. `openTrace()` returns an opaque handle valid only in that recorder. `record(event, handle?)` takes exactly one of these own-data shapes:

| Event `kind` | Other required fields |
| --- | --- |
| `round-started`, `round-blocked`, `settlement-failed`, `storage-error`, `duplicate-attempt`, `invariant-violation` | None |
| `round-settled` | `latencyMs`: integer fixture duration in milliseconds, 0–60,000 inclusive |

The discriminator, fields and replay algorithm record must be own data on a plain or null-prototype object. Missing or extra keys (including non-enumerable, symbol and sibling fields), accessors, unknown tags and out-of-range samples are rejected, not copied or coerced. Input accessors are never evaluated; reflection failures are treated as invalid input. The only duration retained is its fixed bucket. No seeds or digests (including fragments), cards, draw order, user or request IDs, financial amounts, reasons from the caller, tokens, exceptions, or live payloads are accepted. This is a schema guard for detached fixtures, not a mechanism to make arbitrary live inputs safe. Callers must not encode private information into otherwise allowed enums or measurements.

No ID is accepted from the caller. Handle identity is validated without inspecting any handle properties. The most recent 32 issued handles are valid; older, foreign, or forged handles are rejected. Linked rows expose only a recorder-local numeric `traceAlias` from 1 to 96, or `null` when unlinked. Aliases are reused only when neither a retained handle nor a row in the window uses them. Do not use an alias as a metric attribute or to join separate windows, sinks or recorder lifetimes.

A valid event and handle (if supplied) are accepted locally before its sink runs. Only the frozen `{ kind, traceAlias, latencyBucket }` row is given to the optional detached sink. A thrown exception or rejected promise counts as `sink-failure` without exposing the reason, stack, or input. At most eight deliveries can be in flight; excess valid rows are still recorded with a `sink-busy` diagnostic in place of a delivery. No retries, timeout or background scheduling: delivery uses the injected callback and JavaScript promise settlement only. `record` returns true for a valid observation, irrespective of sink behavior, and false for invalid observations. Neither value authorizes, changes, or confirms a game outcome or balance. Canonical fixture evaluation and recording are separate; enabling or disabling recording changes only this local view.

## Snapshot and OTel interpretation

`snapshot()` returns `schemaVersion: 1`, `basis: 'synthetic-local'`, the attempt `window` (`capacity`, `size`), `counters`, `dropReasons`, `gauges`, `histograms`, and `traces` (oldest to newest valid rows). The window is the last 64 `record` attempts in recorder order, including invalid attempts, not a wall-clock time series. No timestamps are retained. Counters and histogram buckets age out with their attempt. A failed asynchronous delivery adds a diagnostic only if its original slot remains in the window; it never inserts a late point or restores an evicted row. Snapshot objects, arrays, and rows are frozen. Gauges are current recorder state independent of window occupancy.

| Local field | OTel semantic kind / unit | Attributes and cardinality |
| --- | --- | --- |
| Seven event `counters` | Counts of occurrences (`{event}`): monotonic Counter *semantics* over new accepted attempts; snapshot is a bounded rolling count, not a monotonic stream | `event.kind` is the seven fixed event tags; at most seven series |
| `counters['diagnostic-drop']` and `dropReasons` | Counts of dropped observations or sink deliveries (`{drop}`): Counter semantics; local figures are rolling counts | Total has no attributes; a breakdown may use `drop.reason` with `invalid-event`, `invalid-trace`, `sink-failure`, `sink-busy` only (four series) |
| `gauges.retainedTraceHandles` | Observable Gauge, `{handle}`, 0–32 | No attributes |
| `gauges.pendingSinkCalls` | Observable Gauge, `{delivery}`, 0–8 | No attributes |
| `histograms.settlementLatencyMs` | Explicit-bucket Histogram, `ms` | No attributes; inclusive upper bounds `[5, 10, 25, 50, 100, 250, 1000, 5000]` and an overflow bucket up to 60,000 ms |
| `traces` | Local diagnostic rows only; not OTel spans or trace context | No metric labels; no trace/span ID, baggage, events, or exemplars export |

`latencyBucket` is the zero-based index into `bucketCounts` (overflow at index 8); it is `null` on other rows. There is no sample sum, min/max or retained raw duration; the local buckets are not an OTLP histogram data point. Each rolling count is in 0–64; a single slot carries at most one drop reason, and accepted rows may also count a sink drop. These windows are for snapshots only: summing overlapping snapshots would double-count. Gauge, counter, and histogram interpretations do not authorize an exporter, and neither the raw nor aggregate fixture evidence is sent anywhere.
