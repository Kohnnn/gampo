// @ts-check
import { createObservatoryCut } from './projections.js'
import { reconcilePracticeCredits } from './reconciliation.js'
import { buildObservatoryDashboard } from './dashboardModel.js'
import { buildBlackjackExplorer } from './blackjackExplorer.js'
import { classifyIntegrityIncidents } from './incidentConsole.js'
import { buildPersonalProtection } from './personalProtection.js'
import { CROSS_GAME_CAPABILITIES } from './crossGameAdapters.js'
import { analyzeBlackjackMath } from './mathLab.js'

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
            'Read-only local session observation (partial coverage). Durable authority cutover remains gated under #50/#51/#62.',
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
            'Synthetic Blackjack reference cut exercising OBS-03..OBS-11. Not live wallet evidence (#50/#51/#62 remain open).',
    }
}
