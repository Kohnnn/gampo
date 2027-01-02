import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { round2 } from './format'
import { nextFloat } from './rng'
import { hashFnv1a, type MarketKind, type MarketSelection, type SportCategory, type SportsFixture } from './sportsbookFeed'

// ============================================================================
// Constants & Strict House-Edge Calibration (~96.0% RTP)
// ============================================================================

export const SPORTSBOOK_STORAGE_KEY = 'gampo_v2_sportsbook_v3'
export const STRICT_SPORTSBOOK_RTP = 0.96
export const MAX_PARLAY_MULTIPLIER = 2500
export const MAX_SGP_MULTIPLIER = 150
export const CASHOUT_MARGIN = 0.95
const MAX_OPEN_TICKETS = 40
const MAX_SETTLED_TICKETS = 60

export type TicketMode = 'singles' | 'parlay' | 'system-2'
export type OddsDrift = 'up' | 'down' | 'flat'
export type TicketOutcome = 'open' | 'won' | 'partial' | 'lost' | 'cashed-out'

export interface SgpSubLeg {
  id: string
  category: string
  label: string
  odds: number
}

export interface SlipPick {
  selectionId: string
  fixtureId: string
  sport: SportCategory
  league: string
  fixtureLabel: string
  marketKind: MarketKind
  marketTitle: string
  side: string
  label: string
  shortLabel: string
  lockedOdds: number
  isEstimated: boolean
  bookmaker?: string | null
  isSgp?: boolean
  sgpLegs?: SgpSubLeg[]
}

export interface TicketLeg {
  selectionId: string
  fixtureId: string
  sport: SportCategory
  league: string
  fixtureLabel: string
  marketTitle: string
  side: string
  label: string
  lockedOdds: number
  result?: 'pending' | 'won' | 'lost'
  isSgp?: boolean
  sgpLegs?: SgpSubLeg[]
}

export interface SportsbookTicket {
  id: string
  mode: TicketMode
  legs: TicketLeg[]
  stake: number
  comboCount: number
  stakePerCombo: number
  baseOdds: number
  boostPct: number
  effectiveOdds: number
  potentialPayout: number
  payout: number
  outcome: TicketOutcome
  placedAt: number
  settledAt?: number
  summary: string
}

export interface TicketQuote {
  mode: TicketMode
  valid: boolean
  reason: string | null
  legCount: number
  comboCount: number
  stake: number
  stakePerCombo: number
  baseOdds: number
  boostPct: number
  effectiveOdds: number
  potentialPayout: number
  strictExpectedRtp: number
}

export interface LiveQuoteState {
  odds: number
  prevOdds: number
  drift: OddsDrift
}

export interface LiveFixtureSimState {
  fixtureId: string
  progress: number // 0..1 simulated match progression
  homeScore: number
  awayScore: number
  clockDisplay: string
  possessionHome: number
  ballX: number
  ballY: number
  attackingSide: 'home' | 'away' | 'neutral'
  playByPlay: string
  momentumBars: number[]
  quotes: Record<string, LiveQuoteState>
}

export interface OddsPolicyChange {
  selectionId: string
  label: string
  oldOdds: number
  newOdds: number
  direction: 'up' | 'down'
}

export interface OddsPolicyEvaluation {
  status: 'ok' | 'auto-upgraded' | 'needs-confirmation'
  updatedPicks: SlipPick[]
  changes: OddsPolicyChange[]
}

export interface EarlyCashoutQuote {
  available: boolean
  cashoutValue: number
  profitDelta: number
  pctOfPotential: number
  trend: OddsDrift
  reason?: string
}

export interface SettlementResult {
  ticket: SportsbookTicket
  wonCount: number
  totalLegs: number
  winningCombos: number
}

// ============================================================================
// Pure Sportsbook Math Helpers
// ============================================================================

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Tiered practice Parlay Boost up to +30% on 4+ legs (6+ reaches full +30%). */
export function parlayBoostPercent(legCount: number): number {
  if (legCount >= 6) return 30
  if (legCount === 5) return 25
  if (legCount === 4) return 20
  if (legCount === 3) return 12
  if (legCount === 2) return 5
  return 0
}

/** Number of 2-leg combinations C(n, 2) for System (2-of-N). */
export function system2ComboCount(legCount: number): number {
  if (legCount < 2) return 0
  return (legCount * (legCount - 1)) / 2
}

/** Enumerate all 2-leg index pairs for System (2-of-N). */
export function enumeratePairs(legCount: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = []
  for (let i = 0; i < legCount; i += 1) {
    for (let j = i + 1; j < legCount; j += 1) {
      pairs.push([i, j])
    }
  }
  return pairs
}

/**
 * Calibrate per-leg win probability under Strict ~96.0% RTP.
 * For Singles: p = 0.96 / odds => E[return] = 0.96 * stake.
 * For Parlays with tiered boost: guarantees exact joint EV <= STRICT_SPORTSBOOK_RTP.
 */
export function strictLegWinProbabilities(
  legOdds: readonly number[],
  boostPct = 0,
  targetRtp = STRICT_SPORTSBOOK_RTP,
): number[] {
  const safeOdds = legOdds.map((o) => clamp(Number(o) || 1.05, 1.02, MAX_PARLAY_MULTIPLIER))
  const rawProbs = safeOdds.map((o) => clamp(targetRtp / o, 0.004, 0.955))
  if (safeOdds.length <= 1) return rawProbs

  const boostMult = 1 + Math.max(0, boostPct) / 100
  const baseProduct = safeOdds.reduce((acc, o) => acc * o, 1)
  const effectiveOdds = Math.min(MAX_PARLAY_MULTIPLIER, round2(baseProduct * boostMult))
  const rawJointProb = rawProbs.reduce((acc, p) => acc * p, 1)
  const rawExpectedRtp = rawJointProb * effectiveOdds

  if (rawExpectedRtp <= targetRtp) {
    return rawProbs
  }

  // Scale each leg probability uniformly by (targetRtp / rawExpectedRtp)^(1/k)
  // so that prod(calibrated) * effectiveOdds === targetRtp strictly.
  const perLegScale = Math.pow(targetRtp / rawExpectedRtp, 1 / safeOdds.length)
  return rawProbs.map((p) => clamp(p * perLegScale, 0.002, 0.955))
}

/** Compute deterministic Same-Game Parlay (SGP) combo selection from 2-4 props on one fixture. */
export function composeSgpSelection(
  fixture: SportsFixture,
  props: readonly MarketSelection[],
): SlipPick | null {
  if (props.length < 2) return null
  const unique = props.slice(0, 4)

  // Reject conflicting exclusive groups
  const groups = new Set<string>()
  for (const prop of unique) {
    if (prop.sgpExclusiveGroup) {
      if (groups.has(prop.sgpExclusiveGroup)) return null
      groups.add(prop.sgpExclusiveGroup)
    }
  }

  const rawProduct = unique.reduce((acc, p) => acc * Math.max(1.04, p.odds), 1)
  // Apply mild correlation dampener per extra leg so SGP prices remain realistic
  const correlationFactor = Math.pow(0.94, unique.length - 1)
  const combinedOdds = clamp(round2(rawProduct * correlationFactor), 1.2, MAX_SGP_MULTIPLIER)

  const legs: SgpSubLeg[] = unique.map((p) => ({
    id: p.id,
    category: p.sgpCategory || 'Prop',
    label: p.label,
    odds: p.odds,
  }))

  return {
    selectionId: `${fixture.id}:sgp:${unique.map((p) => p.side).sort().join('+')}`,
    fixtureId: fixture.id,
    sport: fixture.sport,
    league: fixture.league,
    fixtureLabel: `${fixture.homeTeam} vs ${fixture.awayTeam}`,
    marketKind: 'sgp-prop',
    marketTitle: `Same-Game Parlay (${unique.length} legs)`,
    side: 'sgp',
    label: unique.map((p) => p.shortLabel).join(' + '),
    shortLabel: `SGP ${unique.length}L`,
    lockedOdds: combinedOdds,
    isEstimated: true,
    bookmaker: 'GamPo SGP',
    isSgp: true,
    sgpLegs: legs,
  }
}

/** Quote a slip in Singles, Parlay, or System (2-of-N) mode. */
export function quoteSlip(
  picks: readonly SlipPick[],
  mode: TicketMode,
  stake: number,
  singleStakes: Readonly<Record<string, number>> = {},
): TicketQuote {
  const safeStake = Math.max(0, round2(Number(stake) || 0))
  const legCount = picks.length

  if (legCount === 0) {
    return {
      mode,
      valid: false,
      reason: 'Select at least one market to build a ticket.',
      legCount: 0,
      comboCount: 0,
      stake: 0,
      stakePerCombo: 0,
      baseOdds: 0,
      boostPct: 0,
      effectiveOdds: 0,
      potentialPayout: 0,
      strictExpectedRtp: STRICT_SPORTSBOOK_RTP,
    }
  }

  if (mode === 'singles') {
    let totalStake = 0
    let totalPayout = 0
    for (const pick of picks) {
      const s = Math.max(0, round2(Number(singleStakes[pick.selectionId] ?? safeStake) || 0))
      totalStake += s
      totalPayout += round2(s * pick.lockedOdds)
    }
    totalStake = round2(totalStake)
    totalPayout = round2(totalPayout)
    const avgOdds = totalStake > 0 ? round2(totalPayout / totalStake) : round2(picks[0].lockedOdds)
    return {
      mode,
      valid: totalStake > 0,
      reason: totalStake > 0 ? null : 'Enter a practice GC stake greater than 0.',
      legCount,
      comboCount: legCount,
      stake: totalStake,
      stakePerCombo: legCount > 0 ? round2(totalStake / legCount) : 0,
      baseOdds: avgOdds,
      boostPct: 0,
      effectiveOdds: avgOdds,
      potentialPayout: totalPayout,
      strictExpectedRtp: STRICT_SPORTSBOOK_RTP,
    }
  }

  if (mode === 'parlay') {
    if (legCount < 2) {
      return {
        mode,
        valid: false,
        reason: 'Parlay requires 2 or more selections.',
        legCount,
        comboCount: 0,
        stake: safeStake,
        stakePerCombo: 0,
        baseOdds: picks[0]?.lockedOdds ?? 0,
        boostPct: 0,
        effectiveOdds: picks[0]?.lockedOdds ?? 0,
        potentialPayout: 0,
        strictExpectedRtp: STRICT_SPORTSBOOK_RTP,
      }
    }

    const baseOdds = Math.min(
      MAX_PARLAY_MULTIPLIER,
      round2(picks.reduce((acc, p) => acc * p.lockedOdds, 1)),
    )
    const boostPct = parlayBoostPercent(legCount)
    const effectiveOdds = Math.min(MAX_PARLAY_MULTIPLIER, round2(baseOdds * (1 + boostPct / 100)))
    const potentialPayout = round2(safeStake * effectiveOdds)
    const probs = strictLegWinProbabilities(
      picks.map((p) => p.lockedOdds),
      boostPct,
    )
    const jointProb = probs.reduce((acc, p) => acc * p, 1)
    const strictExpectedRtp = round2(jointProb * effectiveOdds * 10000) / 10000

    return {
      mode,
      valid: safeStake > 0,
      reason: safeStake > 0 ? null : 'Enter a practice GC stake greater than 0.',
      legCount,
      comboCount: 1,
      stake: safeStake,
      stakePerCombo: safeStake,
      baseOdds,
      boostPct,
      effectiveOdds,
      potentialPayout,
      strictExpectedRtp,
    }
  }

  // System (2-of-N)
  if (legCount < 3) {
    return {
      mode,
      valid: false,
      reason: 'System 2-of-N requires 3 or more selections.',
      legCount,
      comboCount: system2ComboCount(legCount),
      stake: safeStake,
      stakePerCombo: 0,
      baseOdds: 0,
      boostPct: 0,
      effectiveOdds: 0,
      potentialPayout: 0,
      strictExpectedRtp: round2(STRICT_SPORTSBOOK_RTP * STRICT_SPORTSBOOK_RTP * 10000) / 10000,
    }
  }

  const pairs = enumeratePairs(legCount)
  const comboCount = pairs.length
  const stakePerCombo = safeStake / comboCount
  let maxPayoutRaw = 0
  let expectedReturnRaw = 0

  for (const [i, j] of pairs) {
    const pairOdds = Math.min(MAX_PARLAY_MULTIPLIER, round2(picks[i].lockedOdds * picks[j].lockedOdds))
    const pI = clamp(STRICT_SPORTSBOOK_RTP / picks[i].lockedOdds, 0.004, 0.955)
    const pJ = clamp(STRICT_SPORTSBOOK_RTP / picks[j].lockedOdds, 0.004, 0.955)
    maxPayoutRaw += stakePerCombo * pairOdds
    expectedReturnRaw += stakePerCombo * pairOdds * pI * pJ
  }

  const potentialPayout = round2(maxPayoutRaw)
  const effectiveOdds = safeStake > 0 ? round2(potentialPayout / safeStake) : 0
  const strictExpectedRtp = safeStake > 0 ? round2((expectedReturnRaw / safeStake) * 10000) / 10000 : STRICT_SPORTSBOOK_RTP * STRICT_SPORTSBOOK_RTP

  return {
    mode,
    valid: safeStake > 0,
    reason: safeStake > 0 ? null : 'Enter a practice GC stake greater than 0.',
    legCount,
    comboCount,
    stake: safeStake,
    stakePerCombo: round2(stakePerCombo),
    baseOdds: effectiveOdds,
    boostPct: 0,
    effectiveOdds,
    potentialPayout,
    strictExpectedRtp,
  }
}

// ============================================================================
// Accept Higher Odds Policy
// ============================================================================

export function evaluateOddsPolicy(
  picks: readonly SlipPick[],
  liveOddsBySelectionId: Readonly<Record<string, number>>,
  acceptHigherOdds: boolean,
): OddsPolicyEvaluation {
  const changes: OddsPolicyChange[] = []
  let hasShortened = false
  let hasLengthened = false

  const updatedPicks = picks.map((pick) => {
    const current = liveOddsBySelectionId[pick.selectionId]
    if (!Number.isFinite(current) || current <= 1.01) return pick
    const diff = round2(current - pick.lockedOdds)
    if (Math.abs(diff) < 0.01) return pick

    if (diff > 0) {
      hasLengthened = true
      changes.push({
        selectionId: pick.selectionId,
        label: pick.label,
        oldOdds: pick.lockedOdds,
        newOdds: round2(current),
        direction: 'up',
      })
      return { ...pick, lockedOdds: round2(current) }
    }

    hasShortened = true
    changes.push({
      selectionId: pick.selectionId,
      label: pick.label,
      oldOdds: pick.lockedOdds,
      newOdds: round2(current),
      direction: 'down',
    })
    return { ...pick, lockedOdds: round2(current) }
  })

  if (changes.length === 0) {
    return { status: 'ok', updatedPicks, changes }
  }

  if (hasShortened) {
    return { status: 'needs-confirmation', updatedPicks, changes }
  }

  if (hasLengthened && acceptHigherOdds) {
    return { status: 'auto-upgraded', updatedPicks, changes }
  }

  return { status: 'needs-confirmation', updatedPicks, changes }
}

// ============================================================================
// Deterministic Ticket Settlement via src/core/rng.ts (ZERO Math.random)
// ============================================================================

let ticketSeq = 1

export function createTicketId(prefix = 'sb'): string {
  ticketSeq += 1
  return `${prefix}-${Date.now().toString(36)}-${ticketSeq}`
}

export function buildOpenTicketsFromSlip(
  picks: readonly SlipPick[],
  mode: TicketMode,
  stake: number,
  singleStakes: Readonly<Record<string, number>> = {},
  nowMs = Date.now(),
): SportsbookTicket[] {
  const quote = quoteSlip(picks, mode, stake, singleStakes)
  if (!quote.valid) return []

  if (mode === 'singles') {
    const tickets: SportsbookTicket[] = []
    for (const pick of picks) {
      const legStake = Math.max(0, round2(Number(singleStakes[pick.selectionId] ?? stake) || 0))
      if (legStake <= 0) continue
      tickets.push({
        id: createTicketId('sgl'),
        mode: 'singles',
        legs: [
          {
            selectionId: pick.selectionId,
            fixtureId: pick.fixtureId,
            sport: pick.sport,
            league: pick.league,
            fixtureLabel: pick.fixtureLabel,
            marketTitle: pick.marketTitle,
            side: pick.side,
            label: pick.label,
            lockedOdds: pick.lockedOdds,
            result: 'pending',
            isSgp: pick.isSgp,
            sgpLegs: pick.sgpLegs,
          },
        ],
        stake: legStake,
        comboCount: 1,
        stakePerCombo: legStake,
        baseOdds: pick.lockedOdds,
        boostPct: 0,
        effectiveOdds: pick.lockedOdds,
        potentialPayout: round2(legStake * pick.lockedOdds),
        payout: 0,
        outcome: 'open',
        placedAt: nowMs,
        summary: `${pick.label} (${pick.fixtureLabel})`,
      })
    }
    return tickets
  }

  return [
    {
      id: createTicketId(mode === 'system-2' ? 'sys2' : 'prl'),
      mode,
      legs: picks.map((pick) => ({
        selectionId: pick.selectionId,
        fixtureId: pick.fixtureId,
        sport: pick.sport,
        league: pick.league,
        fixtureLabel: pick.fixtureLabel,
        marketTitle: pick.marketTitle,
        side: pick.side,
        label: pick.label,
        lockedOdds: pick.lockedOdds,
        result: 'pending',
        isSgp: pick.isSgp,
        sgpLegs: pick.sgpLegs,
      })),
      stake: quote.stake,
      comboCount: quote.comboCount,
      stakePerCombo: quote.stakePerCombo,
      baseOdds: quote.baseOdds,
      boostPct: quote.boostPct,
      effectiveOdds: quote.effectiveOdds,
      potentialPayout: quote.potentialPayout,
      payout: 0,
      outcome: 'open',
      placedAt: nowMs,
      summary: picks.map((p) => p.label).join(' + '),
    },
  ]
}

export function settleTicket(
  ticket: SportsbookTicket,
  options: { nowMs?: number; rng?: (scope: string) => number; targetRtp?: number } = {},
): SettlementResult {
  const nowMs = options.nowMs ?? Date.now()
  const draw = options.rng ?? nextFloat
  const targetRtp = options.targetRtp ?? STRICT_SPORTSBOOK_RTP

  const legOdds = ticket.legs.map((l) => l.lockedOdds)
  const probs =
    ticket.mode === 'parlay'
      ? strictLegWinProbabilities(legOdds, ticket.boostPct, targetRtp)
      : legOdds.map((o) => clamp(targetRtp / o, 0.004, 0.955))

  const legWonFlags: boolean[] = ticket.legs.map((leg, idx) => {
    const roll = draw(`sportsbook:settle:${ticket.id}:${idx}:${leg.selectionId}`)
    return roll < probs[idx]
  })

  const settledLegs: TicketLeg[] = ticket.legs.map((leg, idx) => ({
    ...leg,
    result: legWonFlags[idx] ? 'won' : 'lost',
  }))
  const wonCount = legWonFlags.filter(Boolean).length

  let payout = 0
  let winningCombos = 0
  let outcome: TicketOutcome = 'lost'

  if (ticket.mode === 'singles') {
    if (wonCount === 1) {
      payout = ticket.potentialPayout
      winningCombos = 1
      outcome = 'won'
    }
  } else if (ticket.mode === 'parlay') {
    if (wonCount === ticket.legs.length) {
      payout = ticket.potentialPayout
      winningCombos = 1
      outcome = 'won'
    }
  } else {
    // System (2-of-N): every pair where both legs won pays stakePerCombo * O_i * O_j
    const pairs = enumeratePairs(ticket.legs.length)
    const exactStakePerCombo = pairs.length > 0 ? ticket.stake / pairs.length : 0
    let rawReturn = 0
    for (const [i, j] of pairs) {
      if (legWonFlags[i] && legWonFlags[j]) {
        winningCombos += 1
        const pairOdds = Math.min(MAX_PARLAY_MULTIPLIER, round2(ticket.legs[i].lockedOdds * ticket.legs[j].lockedOdds))
        rawReturn += exactStakePerCombo * pairOdds
      }
    }
    payout = round2(rawReturn)
    if (winningCombos === pairs.length && pairs.length > 0) {
      outcome = 'won'
    } else if (winningCombos > 0) {
      outcome = 'partial'
    } else {
      outcome = 'lost'
    }
  }

  return {
    ticket: {
      ...ticket,
      legs: settledLegs,
      payout,
      outcome,
      settledAt: nowMs,
    },
    wonCount,
    totalLegs: ticket.legs.length,
    winningCombos,
  }
}

// ============================================================================
// Early Cashout Valuation (Live Progress & Odds-Aware)
// ============================================================================

export function calculateEarlyCashout(
  ticket: SportsbookTicket,
  liveStates: Readonly<Record<string, LiveFixtureSimState>>,
): EarlyCashoutQuote {
  if (ticket.outcome !== 'open' || ticket.legs.length === 0 || ticket.stake <= 0) {
    return {
      available: false,
      cashoutValue: 0,
      profitDelta: 0,
      pctOfPotential: 0,
      trend: 'flat',
      reason: 'Ticket is not open',
    }
  }

  const legProbs = ticket.legs.map((leg) => {
    const sim = liveStates[leg.fixtureId]
    const liveQuote = sim?.quotes[leg.selectionId]
    const liveOdds = liveQuote?.odds ?? leg.lockedOdds
    const baseLiveProb = clamp(STRICT_SPORTSBOOK_RTP / Math.max(1.03, liveOdds), 0.03, 0.94)

    if (!sim) return baseLiveProb

    // Apply subtle score-progress lean for match-winner sides
    const scoreDiff = sim.homeScore - sim.awayScore
    let progressBoost = 0
    if (leg.side === 'home' && scoreDiff !== 0) {
      progressBoost = clamp(scoreDiff * 0.055 * (0.4 + sim.progress * 0.6), -0.22, 0.22)
    } else if (leg.side === 'away' && scoreDiff !== 0) {
      progressBoost = clamp(-scoreDiff * 0.055 * (0.4 + sim.progress * 0.6), -0.22, 0.22)
    } else if (leg.side === 'draw') {
      progressBoost = scoreDiff === 0 ? 0.08 * sim.progress : -0.14 * (0.5 + sim.progress * 0.5)
    } else if (leg.side === 'over') {
      progressBoost = clamp((sim.homeScore + sim.awayScore) * 0.025 * sim.progress - 0.03 * sim.progress, -0.12, 0.16)
    } else if (leg.side === 'under') {
      progressBoost = clamp(0.06 * sim.progress - (sim.homeScore + sim.awayScore) * 0.03, -0.16, 0.14)
    }

    return clamp(baseLiveProb + progressBoost, 0.03, 0.94)
  })

  let fairValue = 0
  if (ticket.mode === 'system-2') {
    const pairs = enumeratePairs(ticket.legs.length)
    const exactStakePerCombo = pairs.length > 0 ? ticket.stake / pairs.length : 0
    for (const [i, j] of pairs) {
      const pairOdds = Math.min(MAX_PARLAY_MULTIPLIER, round2(ticket.legs[i].lockedOdds * ticket.legs[j].lockedOdds))
      fairValue += exactStakePerCombo * pairOdds * legProbs[i] * legProbs[j]
    }
  } else {
    const jointProb = legProbs.reduce((acc, p) => acc * p, 1)
    fairValue = ticket.potentialPayout * jointProb
  }

  const minFloor = round2(ticket.stake * 0.1)
  const maxCeiling = round2(ticket.potentialPayout * 0.94)
  const cashoutValue = clamp(round2(fairValue * CASHOUT_MARGIN), minFloor, Math.max(minFloor, maxCeiling))
  const profitDelta = round2(cashoutValue - ticket.stake)
  const pctOfPotential = ticket.potentialPayout > 0 ? round2((cashoutValue / ticket.potentialPayout) * 100) : 0
  const trend: OddsDrift = profitDelta > 0.05 ? 'up' : profitDelta < -0.05 ? 'down' : 'flat'

  return {
    available: true,
    cashoutValue,
    profitDelta,
    pctOfPotential,
    trend,
  }
}

// ============================================================================
// Live Simulation Heartbeat (Radar Pitch/Court Telemetry & Odds Drift)
// ============================================================================

const PLAY_EVENTS: Readonly<Record<SportCategory, readonly string[]>> = {
  Soccer: [
    'Dangerous counter-attack down the wing',
    'Corner kick cleared near the six-yard box',
    'Sharp through-ball splits the back line',
    'Keeper fingertips a curling shot wide',
    'High press forces turnover in midfield',
  ],
  Basketball: [
    'Step-back three splashes from the wing',
    'Fast-break alley-oop finishes above the rim',
    'Pick-and-roll lob draws defensive rotation',
    'Crucial block at the rim sparks transition',
    'Pull-up mid-range jumper off the screen',
  ],
  Esports: [
    'Clean execute onto A-site with full utility',
    'Clutch 1v2 retake swings round economy',
    'Baron / Roshan fight erupts in river pit',
    'Opening entry frag secures map control',
    'Force-buy upset flips momentum bars',
  ],
  Football: [
    'Play-action strike gains 24 yards downfield',
    'Red-zone blitz forces hurried throwaway',
    'Outside zone run breaks into open turf',
    'Key 3rd-and-7 conversion keeps drive alive',
  ],
  Hockey: [
    'One-timer from the circle rings off iron',
    'Power-play cycle pins defenders deep',
    'Pad save denies point-blank deflection',
    'Breakaway rush sparked by outlet pass',
  ],
  Baseball: [
    'Line drive double splits the right-center gap',
    'Back-door slider paints the outside corner',
    'Runners on the corners with one away',
    'Diving web gem steals extra bases',
  ],
  Tennis: [
    'Cross-court forehand winner kisses the line',
    'Ace down the T saves break point',
    '19-shot baseline rally ends with drop shot',
    'Deep return pressures second serve',
  ],
  Motorsport: [
    'DRS overtakes cleanly into Turn 1 braking zone',
    'Purple sector 2 closes gap under 0.8s',
    'Undercut pit stop jumps into clean air',
    'Late-braking defense holds racing line',
  ],
  MMA: [
    'Crisp jab-cross combination backs opponent to cage',
    'Level-change takedown lands in center octagon',
    'Heavy calf kick slows forward pressure',
    'Scramble back to feet sparks crowd roar',
  ],
}

export function createInitialLiveSim(fixture: SportsFixture): LiveFixtureSimState {
  const seed = hashFnv1a(fixture.id)
  const quotes: Record<string, LiveQuoteState> = {}
  const allSelections = [
    ...fixture.markets.moneyline,
    ...fixture.markets.spread,
    ...fixture.markets.total,
    ...fixture.markets.sgpProps,
  ]
  for (const sel of allSelections) {
    const diff = sel.odds - sel.prevOdds
    quotes[sel.id] = {
      odds: sel.odds,
      prevOdds: sel.prevOdds,
      drift: diff > 0.015 ? 'up' : diff < -0.015 ? 'down' : 'flat',
    }
  }

  const initialProgress = fixture.status === 'live' ? 0.35 + ((seed % 45) / 100) : 0.05
  const possessionHome = 44 + (seed % 14)
  const momentumBars = Array.from({ length: 12 }, (_, idx) => {
    const h = hashFnv1a(`${fixture.id}:bar:${idx}`) % 100
    return Math.round((h - 50) * 1.4)
  })
  const lines = PLAY_EVENTS[fixture.sport]
  const playByPlay = fixture.status === 'live' ? lines[seed % lines.length] : `Pre-match line active · ${fixture.clock}`

  return {
    fixtureId: fixture.id,
    progress: initialProgress,
    homeScore: fixture.homeScore,
    awayScore: fixture.awayScore,
    clockDisplay: fixture.clock,
    possessionHome,
    ballX: 38 + (seed % 26),
    ballY: 28 + ((seed >>> 4) % 44),
    attackingSide: possessionHome >= 50 ? 'home' : 'away',
    playByPlay,
    momentumBars,
    quotes,
  }
}

export function stepLiveSim(
  fixture: SportsFixture,
  prev: LiveFixtureSimState,
  tick: number,
): LiveFixtureSimState {
  const h = hashFnv1a(`${fixture.id}:tick:${tick}`)
  const unit = (h % 10000) / 10000
  const isLive = fixture.status === 'live'

  const nextProgress = isLive ? clamp(prev.progress + 0.015, 0.05, 0.96) : prev.progress
  const nextPoss = clamp(prev.possessionHome + Math.round((unit - 0.5) * 6), 34, 66)
  const attackingSide: 'home' | 'away' | 'neutral' =
    unit > 0.56 ? 'home' : unit < 0.44 ? 'away' : 'neutral'
  const ballX = attackingSide === 'home' ? 58 + (h % 32) : attackingSide === 'away' ? 10 + (h % 32) : 42 + (h % 16)
  const ballY = 18 + ((h >>> 5) % 64)

  const lines = PLAY_EVENTS[fixture.sport]
  const playByPlay = isLive
    ? lines[(h >>> 3) % lines.length]
    : prev.playByPlay

  const nextBar = Math.round((unit - 0.5) * 140)
  const momentumBars = [...prev.momentumBars.slice(1), nextBar]

  // Subtle deterministic live odds drift on ~30% of selections per tick
  const quotes: Record<string, LiveQuoteState> = {}
  for (const [selId, quote] of Object.entries(prev.quotes)) {
    const sh = hashFnv1a(`${selId}:t:${tick}`)
    const moveGate = (sh % 100) / 100
    if (moveGate < 0.28) {
      const pctMove = (((sh >>> 7) % 100) / 100 - 0.5) * (isLive ? 0.055 : 0.025)
      const nextOdds = clamp(round2(quote.odds * (1 + pctMove)), 1.03, 100)
      const diff = nextOdds - quote.odds
      quotes[selId] = {
        odds: nextOdds,
        prevOdds: quote.odds,
        drift: diff > 0.005 ? 'up' : diff < -0.005 ? 'down' : 'flat',
      }
    } else {
      quotes[selId] = {
        ...quote,
        drift: 'flat',
      }
    }
  }

  return {
    ...prev,
    progress: nextProgress,
    possessionHome: nextPoss,
    ballX,
    ballY,
    attackingSide,
    playByPlay,
    momentumBars,
    quotes,
  }
}

// ============================================================================
// Persisted Zustand Store (via readStorage / writeStorage — ZERO raw localStorage)
// ============================================================================

interface PersistedSportsbookState {
  picks: SlipPick[]
  slipMode: TicketMode
  acceptHigherOdds: boolean
  stake: number
  singleStakes: Record<string, number>
  openTickets: SportsbookTicket[]
  settledTickets: SportsbookTicket[]
}

const DEFAULT_PERSISTED: PersistedSportsbookState = {
  picks: [],
  slipMode: 'parlay',
  acceptHigherOdds: true,
  stake: 50,
  singleStakes: {},
  openTickets: [],
  settledTickets: [],
}

function loadInitialSportsbookState(): PersistedSportsbookState {
  const stored = readStorage<Partial<PersistedSportsbookState> | null>(SPORTSBOOK_STORAGE_KEY, null)
  if (!stored || typeof stored !== 'object') return { ...DEFAULT_PERSISTED }

  const slipMode: TicketMode =
    stored.slipMode === 'singles' || stored.slipMode === 'parlay' || stored.slipMode === 'system-2'
      ? stored.slipMode
      : 'parlay'

  return {
    picks: Array.isArray(stored.picks) ? stored.picks.slice(0, 12) : [],
    slipMode,
    acceptHigherOdds: typeof stored.acceptHigherOdds === 'boolean' ? stored.acceptHigherOdds : true,
    stake: Number.isFinite(Number(stored.stake)) && Number(stored.stake) > 0 ? round2(Number(stored.stake)) : 50,
    singleStakes: stored.singleStakes && typeof stored.singleStakes === 'object' ? stored.singleStakes : {},
    openTickets: Array.isArray(stored.openTickets) ? stored.openTickets.slice(0, MAX_OPEN_TICKETS) : [],
    settledTickets: Array.isArray(stored.settledTickets) ? stored.settledTickets.slice(0, MAX_SETTLED_TICKETS) : [],
  }
}

function persistSportsbookState(state: PersistedSportsbookState): void {
  writeStorage(SPORTSBOOK_STORAGE_KEY, {
    picks: state.picks.slice(0, 12),
    slipMode: state.slipMode,
    acceptHigherOdds: state.acceptHigherOdds,
    stake: state.stake,
    singleStakes: state.singleStakes,
    openTickets: state.openTickets.slice(0, MAX_OPEN_TICKETS),
    settledTickets: state.settledTickets.slice(0, MAX_SETTLED_TICKETS),
  })
}

export interface SportsbookStoreState extends PersistedSportsbookState {
  togglePick: (pick: SlipPick) => 'added' | 'removed' | 'replaced'
  addSgpPick: (pick: SlipPick) => void
  removePick: (selectionId: string) => void
  clearPicks: () => void
  setSlipMode: (mode: TicketMode) => void
  setAcceptHigherOdds: (enabled: boolean) => void
  setStake: (amount: number) => void
  setSingleStake: (selectionId: string, amount: number) => void
  replacePicks: (picks: SlipPick[]) => void
  addOpenTickets: (tickets: SportsbookTicket[]) => void
  markTicketSettled: (ticketId: string, settled: SportsbookTicket) => void
  recordSettledTickets: (tickets: SportsbookTicket[]) => void
  clearHistory: () => void
  resetStore: () => void
}

export const useSportsbookStore = create<SportsbookStoreState>((set, get) => ({
  ...loadInitialSportsbookState(),

  togglePick(pick) {
    const current = get().picks
    const exactMatch = current.some((p) => p.selectionId === pick.selectionId)
    if (exactMatch) {
      const nextPicks = current.filter((p) => p.selectionId !== pick.selectionId)
      set({ picks: nextPicks })
      return 'removed'
    }

    const sameFixtureIdx = current.findIndex((p) => p.fixtureId === pick.fixtureId)
    if (sameFixtureIdx >= 0) {
      const nextPicks = current.map((p, idx) => (idx === sameFixtureIdx ? pick : p))
      set({ picks: nextPicks })
      return 'replaced'
    }

    const nextPicks = [...current.slice(0, 11), pick]
    const nextSingleStakes = { ...get().singleStakes, [pick.selectionId]: get().stake }
    set({
      picks: nextPicks,
      singleStakes: nextSingleStakes,
      slipMode: nextPicks.length === 1 ? 'singles' : get().slipMode === 'singles' && nextPicks.length >= 2 ? 'parlay' : get().slipMode,
    })
    return 'added'
  },

  addSgpPick(pick) {
    const current = get().picks.filter((p) => p.fixtureId !== pick.fixtureId)
    const nextPicks = [...current.slice(0, 11), pick]
    set({
      picks: nextPicks,
      singleStakes: { ...get().singleStakes, [pick.selectionId]: get().stake },
    })
  },

  removePick(selectionId) {
    set((state) => ({
      picks: state.picks.filter((p) => p.selectionId !== selectionId),
    }))
  },

  clearPicks() {
    set({ picks: [] })
  },

  setSlipMode(mode) {
    set({ slipMode: mode })
  },

  setAcceptHigherOdds(enabled) {
    set({ acceptHigherOdds: Boolean(enabled) })
  },

  setStake(amount) {
    const safe = Math.max(0, round2(Number(amount) || 0))
    set({ stake: safe })
  },

  setSingleStake(selectionId, amount) {
    const safe = Math.max(0, round2(Number(amount) || 0))
    set((state) => ({
      singleStakes: { ...state.singleStakes, [selectionId]: safe },
    }))
  },

  replacePicks(picks) {
    set({ picks: picks.slice(0, 12) })
  },

  addOpenTickets(tickets) {
    if (!tickets.length) return
    set((state) => ({
      openTickets: [...tickets, ...state.openTickets].slice(0, MAX_OPEN_TICKETS),
    }))
  },

  markTicketSettled(ticketId, settled) {
    set((state) => ({
      openTickets: state.openTickets.filter((t) => t.id !== ticketId),
      settledTickets: [settled, ...state.settledTickets].slice(0, MAX_SETTLED_TICKETS),
    }))
  },

  recordSettledTickets(tickets) {
    if (!tickets.length) return
    set((state) => ({
      settledTickets: [...tickets, ...state.settledTickets].slice(0, MAX_SETTLED_TICKETS),
    }))
  },

  clearHistory() {
    set({ settledTickets: [] })
  },

  resetStore() {
    set({ ...DEFAULT_PERSISTED })
  },
}))

useSportsbookStore.subscribe((state) => {
  persistSportsbookState(state)
})

export const sportsbookStore = useSportsbookStore
