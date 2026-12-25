// @ts-check
import { createObservatoryCut } from './projections.js'
import { reconcilePracticeCredits } from './reconciliation.js'
import { buildObservatoryDashboard } from './dashboardModel.js'
import { buildBlackjackExplorer } from './blackjackExplorer.js'
import { classifyIntegrityIncidents } from './incidentConsole.js'
import { buildPersonalProtection } from './personalProtection.js'
import { CROSS_GAME_CAPABILITIES } from './crossGameAdapters.js'
import { analyzeBlackjackMath } from './mathLab.js'
import {
    AUTHORITY_EXCLUDED_ROUTES,
    AUTHORITY_MIGRATED_GAMES,
    AUTHORITY_MIGRATED_ROUTES,
    AUTHORITY_TOTAL_PLAYABLE_ROUTES,
} from '../authority/gameLedger.js'

const safeIdRe = /^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,127}$/

/** @param {unknown} raw @param {string} fallback */
function safeId(raw, fallback) {
    if (typeof raw === 'string' && safeIdRe.test(raw)) return raw
    return fallback
}

/** @param {unknown} credits */
function toCents(credits) {
    if (typeof credits !== 'number' || !Number.isFinite(credits)) return null
    const rounded = Math.round(credits * 100)
    return Number.isSafeInteger(rounded) ? rounded : null
}

/**
 * Pure read-only bridge over legacy useGlobalPnl() history and balance.
 * Performs no storage, wallet, clock, or authority writes.
 * @param {{ alltimeHistory?: readonly Record<string, unknown>[], sessionHistory?: readonly Record<string, unknown>[], balanceCredits?: number | null }} [input]
 */
export function adaptLegacyHistoryToObservatory({
    alltimeHistory = [],
    sessionHistory = [],
    balanceCredits = null,
} = {}) {
    const rows = Array.isArray(alltimeHistory) ? alltimeHistory : []
    /** @type {Array<{ schemaVersion: 1, eventId: string, source: 'legacy-game', epoch: null, sequence: null, revision: null, clockProvenance: { kind: 'legacy-wall', timestampMs: number } | { kind: 'unknown', timestampMs: null }, coverage: 'partial', payload: { rowId: string, gameId: string, stakeCents: number, netCents: number } }>} */
    const events = []
    /** @type {Array<{ rowId: string, gameId: string, stakeCents: number, netCents: number, timestampMs: number | null, label: string }>} */
    const legacyRounds = []

    for (let i = 0; i < rows.length; i += 1) {
        const entry = rows[i]
        if (!entry || typeof entry !== 'object') continue
        const stakeCents = toCents(Number(entry.betAmount ?? 0))
        const netCents = toCents(Number(entry.profit ?? 0))
        if (stakeCents === null || stakeCents < 0 || netCents === null) continue
        const rawTs = typeof entry.ts === 'number' && Number.isSafeInteger(entry.ts) && entry.ts >= 0 ? entry.ts : null
        const rowId = `leg-row-${i + 1}`
        const gameId = safeId(entry.gameId, 'unknown')
        events.push({
            schemaVersion: 1,
            eventId: `leg-game-${i + 1}`,
            source: 'legacy-game',
            epoch: null,
            sequence: null,
            revision: null,
            clockProvenance: rawTs === null ? { kind: 'unknown', timestampMs: null } : { kind: 'legacy-wall', timestampMs: rawTs },
            coverage: 'partial',
            payload: { rowId, gameId, stakeCents, netCents },
        })
        legacyRounds.push({
            rowId,
            gameId,
            stakeCents,
            netCents,
            timestampMs: rawTs,
            label: typeof entry.label === 'string' ? entry.label : '',
        })
    }

    const closingCents = toCents(balanceCredits)
    const cut = createObservatoryCut({ epoch: 'legacy-local', cutRevision: 0, events })
    const reconciliation = reconcilePracticeCredits({
        cut,
        closingCents: closingCents !== null && closingCents >= 0 ? closingCents : null,
        coverage: 'partial',
    })
    const dashboard = buildObservatoryDashboard({
        cut,
        reconciliation: {
            closingCents: closingCents !== null && closingCents >= 0 ? closingCents : null,
            coverage: 'partial',
        },
    })
    const protection = buildPersonalProtection({ settlementCoverage: 'partial' })
    const capabilities = Object.entries(CROSS_GAME_CAPABILITIES).map(([family, spec]) => ({
        family,
        modes: spec.modes,
        authoritySupport: spec.authoritySupport,
        unavailable: spec.unavailable,
    }))

    return {
        mode: /** @type {const} */ ('legacy-partial'),
        authoritative: false,
        sessionRoundCount: Array.isArray(sessionHistory) ? sessionHistory.length : 0,
        legacyRoundCount: legacyRounds.length,
        legacyRounds: legacyRounds.slice(-20).reverse(),
        blackjackRounds: legacyRounds.filter(row => row.gameId === 'blackjack').slice(-10).reverse(),
        cut,
        reconciliation,
        dashboard,
        protection,
        capabilities,
        coverageNotice:
            'Read-only local browser session summary (partial coverage — durable ledger not yet connected).',
    }
}

/**
 * Deterministic synthetic Blackjack vertical-slice reference over OBS-01..OBS-12.
 * Pure, side-effect free, and explicitly labeled synthetic (non-authoritative).
 */
export function buildBlackjackReferenceSample() {
    const epoch = 'bj-ref-epoch'
    const cutRevision = 10
    const complete = /** @type {const} */ ('complete-within-cut')
    /** @param {number} ms */
    const clock = ms => ({ kind: /** @type {const} */ ('synthetic'), timestampMs: ms })
    /** @param {string} id @param {number} seq @param {any} payload @param {number} ms */
    const auth = (id, seq, payload, ms) => ({
        schemaVersion: /** @type {const} */ (1),
        eventId: id,
        source: /** @type {const} */ ('authority'),
        epoch,
        sequence: seq,
        revision: seq,
        coverage: complete,
        clockProvenance: clock(ms),
        payload,
    })

    const events = [
        auth('ref-grant-1', 1, { kind: 'committed', milestone: 'command-final' }, 1000),
        auth('ref-acc-1', 2, { kind: 'committed', milestone: 'accepted-start', roundId: 'bj-ref-1', stakeCents: 1000 }, 2000),
        auth('ref-act-1', 3, { kind: 'committed', milestone: 'stage' }, 2200),
        auth('ref-set-1', 4, { kind: 'committed', milestone: 'settled-result', roundId: 'bj-ref-1', stakeCents: 1000, grossCents: 2500 }, 2600),
        auth('ref-acc-2', 5, { kind: 'committed', milestone: 'accepted-start', roundId: 'bj-ref-2', stakeCents: 500 }, 4000),
        auth('ref-act-2', 6, { kind: 'committed', milestone: 'stage' }, 4300),
        auth('ref-set-2', 7, { kind: 'committed', milestone: 'settled-result', roundId: 'bj-ref-2', stakeCents: 500, grossCents: 0 }, 4700),
        auth('ref-acc-3', 8, { kind: 'committed', milestone: 'accepted-start', roundId: 'bj-ref-3', stakeCents: 1000 }, 6000),
        auth('ref-due-3', 9, { kind: 'committed', milestone: 'stage' }, 6400),
    ]

    const cut = createObservatoryCut({ epoch, cutRevision, events })
    const explorerReconciliation = {
        openingCents: 0,
        closingCents: 10000,
        coverage: complete,
        commandEffects: [
            { epoch, cutRevision, eventId: 'ref-grant-1', kind: /** @type {const} */ ('grant'), amountCents: 10000 },
        ],
    }
    const reconciliationInput = {
        ...explorerReconciliation,
        openingRecordId: 'ref-open',
        closingRecordId: 'ref-close',
    }

    const annotations = /** @type {const} */ ([
        {
            epoch,
            cutRevision,
            source: 'authority',
            eventId: 'ref-act-1',
            roundId: 'bj-ref-1',
            phase: 'player-action',
            operationId: 'op-1',
            handId: 'h-1',
            details: { action: 'deal', playerCards: [{ rank: 'A', suit: 'S' }, { rank: 'K', suit: 'D' }], dealerPublicCards: [{ rank: '6', suit: 'C' }] },
        },
        {
            epoch,
            cutRevision,
            source: 'authority',
            eventId: 'ref-set-1',
            roundId: 'bj-ref-1',
            operationId: 'op-1-settle',
            handId: 'h-1',
            creditRecordId: 'cr-1',
            details: { handResult: 'natural', natural: true, handStakeCents: 1000, handGrossCents: 2500 },
        },
        {
            epoch,
            cutRevision,
            source: 'authority',
            eventId: 'ref-act-2',
            roundId: 'bj-ref-2',
            phase: 'player-action',
            operationId: 'op-2',
            handId: 'h-2',
            details: { action: 'stand', playerCards: [{ rank: 'K', suit: 'D' }, { rank: '6', suit: 'C' }], dealerPublicCards: [{ rank: 'Q', suit: 'H' }] },
        },
        {
            epoch,
            cutRevision,
            source: 'authority',
            eventId: 'ref-set-2',
            roundId: 'bj-ref-2',
            operationId: 'op-2-settle',
            handId: 'h-2',
            creditRecordId: 'cr-2',
            details: { handResult: 'loss', natural: false, handStakeCents: 500, handGrossCents: 0 },
        },
        {
            epoch,
            cutRevision,
            source: 'authority',
            eventId: 'ref-due-3',
            roundId: 'bj-ref-3',
            phase: 'settlement-due',
            operationId: 'op-3-due',
            details: { natural: true, dueCents: 2500 },
        },
    ])

    const explorer = buildBlackjackExplorer({ cut, annotations, reconciliation: explorerReconciliation })
    const incidents = classifyIntegrityIncidents({ explorer, nowMs: 12000, naturalFinishThresholdMs: 5000 })
    const dashboard = buildObservatoryDashboard({
        cut,
        reconciliation: reconciliationInput,
        roundFacts: [
            { roundId: 'bj-ref-1', sessionId: 's-ref', game: 'blackjack', mode: 'manual', model: 'bj-v1' },
            { roundId: 'bj-ref-2', sessionId: 's-ref', game: 'blackjack', mode: 'manual', model: 'bj-v1' },
            { roundId: 'bj-ref-3', sessionId: 's-ref', game: 'blackjack', mode: 'manual', model: 'bj-v1', open: true },
        ],
        incidents,
    })
    const mathCohort = {
        kind: /** @type {const} */ ('synthetic-settled-fixture'),
        key: 'bj-ref-cohort.v1',
        modelKey: 'blackjack-accounting.v1',
        rulesKey: 'four-deck-s17.v1',
    }
    const math = analyzeBlackjackMath({
        cohort: mathCohort,
        coverage: complete,
        rounds: [
            {
                cohortKey: mathCohort.key,
                modelKey: mathCohort.modelKey,
                rulesKey: mathCohort.rulesKey,
                roundId: 'bj-ref-1',
                shoeId: 'shoe-ref-1',
                hands: [{ outcome: 'natural', stakeCents: 1000, grossCents: 2500, actions: ['deal'] }],
                dealer: { score: 16, bust: false },
                sideBets: [],
            },
            {
                cohortKey: mathCohort.key,
                modelKey: mathCohort.modelKey,
                rulesKey: mathCohort.rulesKey,
                roundId: 'bj-ref-2',
                shoeId: 'shoe-ref-1',
                hands: [{ outcome: 'loss', stakeCents: 500, grossCents: 0, actions: ['stand'] }],
                dealer: { score: 20, bust: false },
                sideBets: [],
            },
        ],
    })

    return {
        mode: /** @type {const} */ ('synthetic-reference'),
        authoritative: false,
        cut,
        explorer,
        incidents,
        dashboard,
        reconciliation: dashboard.reconciliation,
        math,
        coverageNotice:
            'Interactive sample Blackjack walkthrough using deterministic reference rounds (not live wallet history).',
    }
}

/** @typedef {'natural'|'win'|'loss'|'push'|'bust'|'surrender'} HandOutcome */
/** @type {ReadonlySet<HandOutcome>} */
const validHandOutcomes = new Set(['natural', 'win', 'loss', 'push', 'bust', 'surrender'])

/**
 * Pure read-only adapter projecting a `gampo_authority` IndexedDB snapshot into
 * live Observatory projections, Blackjack explorer, integrity incidents, and
 * exact practice-credit reconciliation. Performs zero storage or clock writes.
 * @param {{
 *   hasDatabase?: boolean,
 *   storageError?: string | null,
 *   meta?: Record<string, unknown> | null,
 *   wallet?: Record<string, unknown> | null,
 *   operations?: readonly Record<string, unknown>[],
 *   rounds?: readonly Record<string, unknown>[],
 *   finals?: readonly Record<string, unknown>[],
 * } | null} [snapshot]
 * @param {{ balanceCredits?: number | null }} [options]
 */
export function adaptAuthoritySnapshotToObservatory(snapshot = null, { balanceCredits = null } = {}) {
    const hasDatabase = Boolean(snapshot?.hasDatabase)
    const storageError = typeof snapshot?.storageError === 'string' && snapshot.storageError.length > 0
        ? snapshot.storageError
        : null
    const meta = snapshot?.meta && typeof snapshot.meta === 'object' ? snapshot.meta : null
    const wallet = snapshot?.wallet && typeof snapshot.wallet === 'object' ? snapshot.wallet : null
    const rawOps = Array.isArray(snapshot?.operations) ? snapshot.operations : []

    const capabilities = Object.entries(CROSS_GAME_CAPABILITIES).map(([family, spec]) => ({
        family,
        modes: spec.modes,
        authoritySupport: spec.authoritySupport,
        unavailable: spec.unavailable,
    }))

    const epoch = hasDatabase
        ? safeId(meta?.epoch, 'e1')
        : 'gampo-authority-uninitialized'

    const sortedOps = [...rawOps].sort((a, b) => {
        const sa = typeof a?.sequence === 'number' ? a.sequence : Number.MAX_SAFE_INTEGER
        const sb = typeof b?.sequence === 'number' ? b.sequence : Number.MAX_SAFE_INTEGER
        return sa - sb
    })

    /** @type {Array<{ seq: number, rev: number, roundId: string, operationId: string, gameId: string, stakeCents: number, grossCents: number, balanceAfterCents: number, handOutcome: HandOutcome | null }>} */
    const committedOps = []
    /** @type {Array<{ seq: number, rev: number }>} */
    const rejectedOps = []
    let hasInvalidRow = false
    let maxRevision = 0
    /** @type {Set<string>} */
    const seenRoundIds = new Set()

    for (let i = 0; i < sortedOps.length; i += 1) {
        const op = sortedOps[i]
        if (!op || typeof op !== 'object') {
            hasInvalidRow = true
            continue
        }
        const seq = op.sequence
        const rev = op.revision
        const result = op.result && typeof op.result === 'object'
            ? /** @type {Record<string, unknown>} */ (op.result)
            : null
        if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
            hasInvalidRow = true
            continue
        }
        if (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 0) {
            hasInvalidRow = true
            continue
        }
        if (!result) {
            hasInvalidRow = true
            continue
        }

        if (result.kind === 'committed' && result.milestone === 'settled-result') {
            const val = result.value && typeof result.value === 'object'
                ? /** @type {Record<string, unknown>} */ (result.value)
                : null
            if (!val) {
                hasInvalidRow = true
                continue
            }
            const stakeCents = toCents(Number(val.stake))
            const grossCents = toCents(Number(val.payout))
            const balanceAfterCents = toCents(Number(val.balanceAfter))
            if (
                stakeCents === null || stakeCents < 0
                || grossCents === null || grossCents < 0
                || balanceAfterCents === null || balanceAfterCents < 0
            ) {
                hasInvalidRow = true
                continue
            }
            const baseRoundId = safeId(val.roundId ?? op.roundId, `auth-round-${seq}`)
            if (seenRoundIds.has(baseRoundId)) {
                hasInvalidRow = true
                continue
            }
            seenRoundIds.add(baseRoundId)
            const operationId = safeId(val.operationId, `auth-op-${seq}`)
            const selectedObj = val.selected && typeof val.selected === 'object' && !Array.isArray(val.selected)
                ? /** @type {Record<string, unknown>} */ (val.selected)
                : null
            const gameId = safeId(selectedObj?.gameId, 'blackjack')
            const rawExit = typeof val.exitKind === 'string' ? val.exitKind : null
            const handOutcome = rawExit && validHandOutcomes.has(/** @type {HandOutcome} */ (rawExit))
                ? /** @type {HandOutcome} */ (rawExit)
                : null
            maxRevision = Math.max(maxRevision, rev)
            committedOps.push({
                seq,
                rev,
                roundId: baseRoundId,
                operationId,
                gameId,
                stakeCents,
                grossCents,
                balanceAfterCents,
                handOutcome,
            })
        } else if (result.kind === 'rejected') {
            maxRevision = Math.max(maxRevision, rev)
            rejectedOps.push({ seq, rev })
        } else {
            hasInvalidRow = true
        }
    }

    const walletRevision = typeof wallet?.revision === 'number' && Number.isSafeInteger(wallet.revision) && wallet.revision >= 0
        ? wallet.revision
        : null
    const walletBalanceCents = wallet ? toCents(Number(wallet.balance)) : null
    const fallbackClosingCents = toCents(balanceCredits)
    const closingCents = walletBalanceCents !== null && walletBalanceCents >= 0
        ? walletBalanceCents
        : (!hasDatabase && fallbackClosingCents !== null && fallbackClosingCents >= 0 ? fallbackClosingCents : null)

    /** @type {import('./schema.js').Coverage} */
    let coverage = 'absent'
    if (storageError || hasInvalidRow) {
        coverage = 'corrupt'
    } else if (!hasDatabase) {
        coverage = 'absent'
    } else if (committedOps.length === 0) {
        coverage = walletRevision === 0 ? 'complete-within-cut' : 'partial'
    } else if (
        committedOps.every((item, idx) => item.rev === idx + 1)
        && walletRevision !== null
        && walletRevision === committedOps.length
    ) {
        coverage = 'complete-within-cut'
    } else {
        coverage = 'partial'
    }

    /** @type {number | null} */
    let openingCents = null
    if (coverage === 'complete-within-cut') {
        if (committedOps.length > 0) {
            const first = committedOps[0]
            const derivedOpening = first.balanceAfterCents + first.stakeCents - first.grossCents
            if (Number.isSafeInteger(derivedOpening) && derivedOpening >= 0) {
                openingCents = derivedOpening
            } else {
                coverage = 'partial'
            }
        } else if (walletBalanceCents !== null && walletBalanceCents >= 0) {
            openingCents = walletBalanceCents
        }
    }

    const cutRevision = Math.max(maxRevision, walletRevision ?? 0)
    const unknownClock = /** @type {const} */ ({ kind: 'unknown', timestampMs: null })
    /** @type {Array<Record<string, unknown>>} */
    const events = []
    /** @type {Array<import('./blackjackExplorer.js').Annotation>} */
    const annotations = []
    /** @type {Array<{ roundId: string, sessionId: string, game: string, mode: string, model: string }>} */
    const roundFacts = []

    const sessionId = safeId(meta?.writerSessionId, 'live-authority-session')

    for (const item of committedOps) {
        const acceptId = `auth-acc-${item.seq}`
        const settleId = `auth-set-${item.seq}`
        events.push({
            schemaVersion: 1,
            eventId: acceptId,
            source: 'authority',
            epoch,
            sequence: item.seq * 2,
            revision: item.rev,
            clockProvenance: unknownClock,
            coverage,
            payload: {
                kind: 'committed',
                milestone: 'accepted-start',
                roundId: item.roundId,
                stakeCents: item.stakeCents,
            },
        })
        events.push({
            schemaVersion: 1,
            eventId: settleId,
            source: 'authority',
            epoch,
            sequence: item.seq * 2 + 1,
            revision: item.rev,
            clockProvenance: unknownClock,
            coverage,
            payload: {
                kind: 'committed',
                milestone: 'settled-result',
                roundId: item.roundId,
                stakeCents: item.stakeCents,
                grossCents: item.grossCents,
            },
        })

        /** @type {{ handResult?: HandOutcome, handStakeCents: number, handGrossCents: number }} */
        const details = {
            handStakeCents: item.stakeCents,
            handGrossCents: item.grossCents,
        }
        if (item.handOutcome !== null) {
            details.handResult = item.handOutcome
        }
        annotations.push({
            epoch,
            cutRevision,
            source: 'authority',
            eventId: settleId,
            roundId: item.roundId,
            operationId: item.operationId,
            handId: 'h-1',
            creditRecordId: `cr-${item.seq}`,
            details,
        })
        roundFacts.push({
            roundId: item.roundId,
            sessionId,
            game: item.gameId,
            mode: 'manual',
            model: `${item.gameId}-v1`,
        })
    }

    for (const rej of rejectedOps) {
        events.push({
            schemaVersion: 1,
            eventId: `auth-rej-${rej.seq}`,
            source: 'authority',
            epoch,
            sequence: rej.seq * 2,
            revision: rej.rev,
            clockProvenance: unknownClock,
            coverage,
            payload: { kind: 'rejected' },
        })
    }

    const cut = createObservatoryCut({ epoch, cutRevision, events })
    const explorerReconciliation = {
        openingCents,
        closingCents,
        coverage,
    }
    const reconciliation = reconcilePracticeCredits({
        cut,
        openingCents,
        closingCents,
        coverage,
    })
    const explorer = buildBlackjackExplorer({
        cut,
        annotations,
        reconciliation: explorerReconciliation,
    })
    const incidents = classifyIntegrityIncidents({ explorer })
    const dashboard = buildObservatoryDashboard({
        cut,
        reconciliation: {
            ...explorerReconciliation,
            ...(openingCents !== null ? { openingRecordId: 'auth-open' } : {}),
            ...(closingCents !== null ? { closingRecordId: 'auth-close' } : {}),
        },
        roundFacts,
        incidents,
    })
    const math = null
    const protection = buildPersonalProtection({ settlementCoverage: coverage })

    const distinctGames = [...new Set(committedOps.map(item => item.gameId))]
    const multiGame = distinctGames.some(g => g !== 'blackjack')
    const authorityRounds = committedOps.map(item => ({
        roundId: item.roundId,
        gameId: item.gameId,
        disposition: /** @type {const} */ ('settled'),
        acceptedStakeCents: item.stakeCents,
        committedGrossCents: item.grossCents,
        netCents: item.grossCents - item.stakeCents,
    }))

    const coverageNotice = storageError
        ? `Read-only live authority snapshot unavailable (${storageError}).`
        : !hasDatabase
            ? 'No durable authority ledger exists in this browser yet — settle a round on any migrated playable route (56/57 routes live; Sportsbook remains on V2 atomic localStorage) to populate live read-only reconciliation.'
            : coverage === 'complete-within-cut'
                ? multiGame
                    ? `Read-only live authority ledger (${committedOps.length} settled round${committedOps.length === 1 ? '' : 's'} across ${distinctGames.length} game${distinctGames.length === 1 ? '' : 's'}, revision ${cutRevision}, complete-within-cut).`
                    : `Read-only live Blackjack authority ledger (${committedOps.length} settled round${committedOps.length === 1 ? '' : 's'}, revision ${cutRevision}, complete-within-cut).`
                : multiGame
                    ? `Read-only live authority ledger (${committedOps.length} settled round${committedOps.length === 1 ? '' : 's'} across ${distinctGames.length} game${distinctGames.length === 1 ? '' : 's'}, coverage: ${coverage}).`
                    : `Read-only live Blackjack authority ledger (${committedOps.length} settled round${committedOps.length === 1 ? '' : 's'}, coverage: ${coverage}).`

    return {
        mode: /** @type {const} */ ('authority-live'),
        authoritative: true,
        hasDatabase,
        storageError,
        authorityRoundCount: committedOps.length,
        authorityRounds,
        distinctGames,
        migratedGames: AUTHORITY_MIGRATED_GAMES,
        migratedRoutes: AUTHORITY_MIGRATED_ROUTES,
        excludedRoutes: AUTHORITY_EXCLUDED_ROUTES,
        totalPlayableRoutes: AUTHORITY_TOTAL_PLAYABLE_ROUTES,
        cut,
        explorer,
        incidents,
        reconciliation,
        dashboard,
        math,
        protection,
        capabilities,
        coverageNotice,
    }
}
