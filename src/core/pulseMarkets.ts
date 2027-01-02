import { round2 } from './format'
import { LIVE_ASSET_MAP, type LiveAssetId } from './liveMarketFeed'
import { oddsBoostedRtp, oddsPayoutMultiplier, type OddsMode } from './oddsModeStore'
import { nextFloat } from './rng'

export type PulseFeedMode = 'hybrid' | 'real' | 'sim'
export type PulseWindowId = '10s' | '30s' | '1m' | '5m'
export type PulseBinarySide = 'YES' | 'NO'
export type PulseSideBetKind = 'BULLSEYE' | 'BREAKOUT'
export type PulseTicketKind = PulseBinarySide | PulseSideBetKind
export type LightningZoneSide = 'MOON' | 'CRASH'

export interface PulseWindowSpec {
  id: PulseWindowId
  label: string
  shortLabel: string
  durationSec: number
  durationMs: number
  lockoutSec: number
  tagline: string
}

export const PULSE_BASE_RTP_PCT = 96.0
export const PARLAY_STRICT_MAX_EV = 0.975
export const FLASH_LOCKOUT_SECONDS = 2
export const LOCKOUT_SECONDS = 3
export const MICRO_TICK_INTERVAL_MS = 250
export const MIN_IMPLIED_PROB = 0.05
export const MAX_IMPLIED_PROB = 0.95
export const EARLY_CASHOUT_SPREAD = 0.99
export const BULLSEYE_BAND_PCT = 0.0003 // ±0.03%
export const BREAKOUT_BAND_PCT = 0.0012 // ±0.12%
export const BULLSEYE_BASE_MULTIPLIER = 5.8
export const BREAKOUT_BASE_MULTIPLIER = 7.2
export const PARLAY_MIN_LEGS = 2
export const PARLAY_MAX_LEGS = 4

export const PULSE_WINDOWS: readonly PulseWindowSpec[] = [
  {
    id: '10s',
    label: '10s Flash',
    shortLabel: '10s',
    durationSec: 10,
    durationMs: 10_000,
    lockoutSec: FLASH_LOCKOUT_SECONDS,
    tagline: 'Ultra-fast 10-second adrenaline blitz',
  },
  {
    id: '30s',
    label: '30s Blitz',
    shortLabel: '30s',
    durationSec: 30,
    durationMs: 30_000,
    lockoutSec: LOCKOUT_SECONDS,
    tagline: 'Instant high-voltage binary sprint',
  },
  {
    id: '1m',
    label: '1m Sprint',
    shortLabel: '1m',
    durationSec: 60,
    durationMs: 60_000,
    lockoutSec: LOCKOUT_SECONDS,
    tagline: 'Tactical 60-second market momentum',
  },
  {
    id: '5m',
    label: '5m Polymarket',
    shortLabel: '5m',
    durationSec: 300,
    durationMs: 300_000,
    lockoutSec: LOCKOUT_SECONDS,
    tagline: 'Authentic 5-minute prediction round',
  },
] as const

export const PULSE_WINDOW_MAP: Record<PulseWindowId, PulseWindowSpec> = {
  '10s': PULSE_WINDOWS[0],
  '30s': PULSE_WINDOWS[1],
  '1m': PULSE_WINDOWS[2],
  '5m': PULSE_WINDOWS[3],
}

export function getWindowLockoutSeconds(windowId: PulseWindowId): number {
  return PULSE_WINDOW_MAP[windowId].lockoutSec
}

export interface BinaryPricingSnapshot {
  pYes: number
  pNo: number
  yesCents: number
  noCents: number
  yesMultiplier: number
  noMultiplier: number
  effectiveRtpPct: number
  deltaPct: number
  zScore: number
}

export interface LightningZone {
  id: string
  side: LightningZoneSide
  /** Positive fractional distance from strike (e.g. 0.0008 = 0.08%). */
  thresholdPct: number
  /** Signed fractional threshold (+0.0008 for MOON, -0.0008 for CRASH). */
  signedThresholdPct: number
  /** Trigger price boundary on the asset chart. */
  triggerPrice: number
  /** Multiplier applied to matching winning YES/NO shares: 2, 3, 5, or 10. */
  multiplier: 2 | 3 | 5 | 10
  label: string
}

export interface SideBetQuotes {
  bullseyeMultiplier: number
  breakoutMultiplier: number
  bullseyeBandPct: number
  breakoutBandPct: number
}

export interface StreakParlayState {
  streak: number
  bonusPct: number
  multiplier: number
  label: string
  nextThreshold: number | null
  nextBonusPct: number | null
}

export interface PulseTicket {
  id: string
  roundId: number
  assetId: LiveAssetId
  kind: PulseTicketKind
  stake: number
  entryPrice: number
  /** Implied probability at purchase time (0.05..0.95 for YES/NO; null for side-bets). */
  entryProb: number | null
  entryCents: number | null
  entryMultiplier: number
  createdAt: number
  elapsedSec: number
}

export interface EarlyCashOutQuote {
  canCashOut: boolean
  currentProb: number
  currentCents: number
  cashOutValue: number
  pnl: number
  roiPct: number
  effectiveMultiplier: number
}

export interface SettledTicketOutcome {
  ticket: PulseTicket
  outcome: 'win' | 'loss' | 'push'
  basePayout: number
  lightningZoneHit: LightningZone | null
  lightningMultiplier: number
  parlayBonusPct: number
  parlayMultiplier: number
  effectiveMultiplier: number
  payout: number
  pnl: number
}

export interface RoundSettlementResult {
  roundId: number
  strikePrice: number
  closePrice: number
  deltaPct: number
  winningSide: PulseBinarySide | 'TIE'
  hitLightningZone: LightningZone | null
  bullseyeHit: boolean
  breakoutHit: boolean
  totalStake: number
  totalPayout: number
  totalPnl: number
  effectiveRoundMultiplier: number
  previousStreak: number
  nextStreak: number
  appliedParlay: StreakParlayState
  ticketOutcomes: SettledTicketOutcome[]
}

export interface CrowdOrderEntry {
  id: string
  handle: string
  side: PulseTicketKind
  stakeGc: number
  priceCents: number | null
  multiplier: number
  isWhale: boolean
  createdAt: number
}

export interface CrowdPoolSnapshot {
  yesSharePct: number
  noSharePct: number
  yesPoolGc: number
  noPoolGc: number
}

export type RngFloatFn = (scope: string) => number

const CROWD_HANDLES: readonly string[] = [
  '@Kuroha',
  '@Vega',
  '@Sable',
  '@Kaito',
  '@Nyx',
  '@Riven',
  '@Mina',
  '@Sora',
  '@Dax',
  '@Lyra',
  '@Zed',
  '@Haze',
  '@Orin',
  '@Tessa',
]

function round4(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round((value + Number.EPSILON) * 10_000) / 10_000
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Asset volatility scale relative to BTC baseline so probability curves
 * respond proportionally across low-vol GOLD and high-vol SOL/DOGE.
 */
export function getAssetVolScale(assetId: LiveAssetId): number {
  const meta = LIVE_ASSET_MAP[assetId]
  const btcBase = LIVE_ASSET_MAP.BTC.simTickVol
  if (!meta || btcBase <= 0) return 1
  return clamp(meta.simTickVol / btcBase, 0.65, 1.75)
}

/**
 * Black-Scholes-inspired logistic binary pricing engine.
 *
 * Maps distance from Strike Price (`(current - strike) / strike`) normalized by
 * expected remaining volatility (`sigmaPerSec * sqrt(remainingSec)`) through the
 * smooth logistic normal-CDF approximation `1 / (1 + exp(-1.702 * z))`.
 *
 * Clamps implied probabilities cleanly to [0.05, 0.95] and applies
 * `oddsBoostedRtp(96.0, oddsMode)` for transparent Pulse Markets share multipliers.
 */
export function computeBinaryPricing(params: {
  currentPrice: number
  strikePrice: number
  remainingSec: number
  durationSec: number
  assetId?: LiveAssetId
  oddsMode?: OddsMode
}): BinaryPricingSnapshot {
  const {
    currentPrice,
    strikePrice,
    remainingSec,
    durationSec,
    assetId = 'BTC',
    oddsMode,
  } = params

  const safeStrike = Number.isFinite(strikePrice) && strikePrice > 0 ? strikePrice : 1
  const safeCurrent = Number.isFinite(currentPrice) && currentPrice > 0 ? currentPrice : safeStrike
  const safeDuration = Math.max(10, Number.isFinite(durationSec) ? durationSec : 30)
  const safeRemaining = clamp(Number.isFinite(remainingSec) ? remainingSec : safeDuration, 0, safeDuration)

  const deltaPct = (safeCurrent - safeStrike) / safeStrike
  const volScale = getAssetVolScale(assetId)
  // Per-second baseline volatility calibrated to 30s/1m/5m crypto & gold markets
  const baseSigmaPerSec = 0.000145 * volScale
  const tauSec = Math.max(0.45, safeRemaining)
  const remainingSigma = Math.max(0.000055 * volScale, baseSigmaPerSec * Math.sqrt(tauSec))

  const zScore = clamp(deltaPct / remainingSigma, -6, 6)
  // Smooth logistic approximation to Phi(z): exact 0.50 at z = 0, monotonic on R
  const rawProbYes = 1 / (1 + Math.exp(-1.702 * zScore))
  const pYes = round4(clamp(rawProbYes, MIN_IMPLIED_PROB, MAX_IMPLIED_PROB))
  const pNo = round4(1 - pYes)

  const yesCents = Math.round(pYes * 100)
  const noCents = 100 - yesCents

  const effectiveRtpPct = oddsBoostedRtp(PULSE_BASE_RTP_PCT, oddsMode)
  const rtpFactor = effectiveRtpPct / 100

  const yesMultiplier = round2(Math.max(1.01, rtpFactor / pYes))
  const noMultiplier = round2(Math.max(1.01, rtpFactor / pNo))

  return {
    pYes,
    pNo,
    yesCents,
    noCents,
    yesMultiplier,
    noMultiplier,
    effectiveRtpPct,
    deltaPct,
    zScore: round4(zScore),
  }
}

/**
 * Returns odds-mode-aware quotes for the Bullseye Pin (±0.03%) and
 * Breakout Surge (±0.12%) casino side-bets.
 */
export function computeSideBetQuotes(oddsMode?: OddsMode): SideBetQuotes {
  const baseRtp = PULSE_BASE_RTP_PCT / 100
  return {
    bullseyeMultiplier: oddsPayoutMultiplier(BULLSEYE_BASE_MULTIPLIER, baseRtp, oddsMode),
    breakoutMultiplier: oddsPayoutMultiplier(BREAKOUT_BASE_MULTIPLIER, baseRtp, oddsMode),
    bullseyeBandPct: BULLSEYE_BAND_PCT,
    breakoutBandPct: BREAKOUT_BAND_PCT,
  }
}

/**
 * Computes live mark-to-market Early Cash-Out value for a binary YES/NO ticket.
 *
 * Uses `stake * entryMultiplier * currentLiveProb * EARLY_CASHOUT_SPREAD` so:
 *  - Instant buy + sell at the identical tick always yields < stake (zero arbitrage).
 *  - Buying YES at 40¢ and cashing out at 79¢ locks in ~+90% instant profit,
 *    while holding through the 00:00 buzzer pays full ~2.41× (+141%).
 *  - Locked during the final 3 seconds (`remainingSec <= LOCKOUT_SECONDS`).
 */
export function computeEarlyCashOut(params: {
  ticket: PulseTicket
  pricing: BinaryPricingSnapshot
  remainingSec: number
  lockoutSec?: number
}): EarlyCashOutQuote {
  const { ticket, pricing, remainingSec, lockoutSec = LOCKOUT_SECONDS } = params

  if (ticket.kind !== 'YES' && ticket.kind !== 'NO') {
    return {
      canCashOut: false,
      currentProb: 0,
      currentCents: 0,
      cashOutValue: 0,
      pnl: 0,
      roiPct: 0,
      effectiveMultiplier: 0,
    }
  }

  const currentProb = ticket.kind === 'YES' ? pricing.pYes : pricing.pNo
  const currentCents = ticket.kind === 'YES' ? pricing.yesCents : pricing.noCents
  const canCashOut = remainingSec > lockoutSec && ticket.stake > 0

  const maxSettlementBase = ticket.stake * ticket.entryMultiplier
  const rawValue = ticket.stake * ticket.entryMultiplier * currentProb * EARLY_CASHOUT_SPREAD
  const cappedValue = Math.min(maxSettlementBase * 0.96, rawValue)
  const cashOutValue = round2(Math.max(0.01, cappedValue))
  const pnl = round2(cashOutValue - ticket.stake)
  const roiPct = ticket.stake > 0 ? round2((pnl / ticket.stake) * 100) : 0
  const effectiveMultiplier = ticket.stake > 0 ? round2(cashOutValue / ticket.stake) : 0

  return {
    canCashOut,
    currentProb,
    currentCents,
    cashOutValue,
    pnl,
    roiPct,
    effectiveMultiplier,
  }
}

function pickLightningTier(
  uTier: number,
  uOffset: number,
): { multiplier: 2 | 3 | 5 | 10; thresholdPct: number } {
  if (uTier < 0.48) {
    // 2x zone: 0.06% .. 0.08%
    const pct = round4(0.0006 + Math.round(uOffset * 2) * 0.0001)
    return { multiplier: 2, thresholdPct: pct }
  }
  if (uTier < 0.80) {
    // 3x zone: 0.08% .. 0.10%
    const pct = round4(0.0008 + Math.round(uOffset * 2) * 0.0001)
    return { multiplier: 3, thresholdPct: pct }
  }
  if (uTier < 0.94) {
    // 5x zone: 0.10% .. 0.12%
    const pct = round4(0.0010 + Math.round(uOffset * 2) * 0.0001)
    return { multiplier: 5, thresholdPct: pct }
  }
  // 10x rare lightning strike zone: 0.13% .. 0.15%
  const pct = round4(0.0013 + Math.round(uOffset * 2) * 0.0001)
  return { multiplier: 10, thresholdPct: pct }
}

/**
 * Deterministically spawns 2 glowing Lightning Strike Multiplier Zones
 * (one MOON ZONE above strike, one CRASH ZONE below strike) every round.
 */
export function generateLightningZones(params: {
  roundId: number
  assetId: LiveAssetId
  strikePrice: number
  rngFn?: RngFloatFn
}): [LightningZone, LightningZone] {
  const { roundId, assetId, strikePrice, rngFn = nextFloat } = params
  const safeStrike = Number.isFinite(strikePrice) && strikePrice > 0 ? strikePrice : 1

  const moonTier = pickLightningTier(
    rngFn(`pulse:lz:${assetId}:${roundId}:moon:tier`),
    rngFn(`pulse:lz:${assetId}:${roundId}:moon:off`),
  )
  const crashTier = pickLightningTier(
    rngFn(`pulse:lz:${assetId}:${roundId}:crash:tier`),
    rngFn(`pulse:lz:${assetId}:${roundId}:crash:off`),
  )

  const moonZone: LightningZone = {
    id: `lz-moon-${roundId}`,
    side: 'MOON',
    thresholdPct: moonTier.thresholdPct,
    signedThresholdPct: moonTier.thresholdPct,
    triggerPrice: safeStrike * (1 + moonTier.thresholdPct),
    multiplier: moonTier.multiplier,
    label: `MOON ZONE +${(moonTier.thresholdPct * 100).toFixed(2)}% · ${moonTier.multiplier}×`,
  }

  const crashZone: LightningZone = {
    id: `lz-crash-${roundId}`,
    side: 'CRASH',
    thresholdPct: crashTier.thresholdPct,
    signedThresholdPct: -crashTier.thresholdPct,
    triggerPrice: safeStrike * (1 - crashTier.thresholdPct),
    multiplier: crashTier.multiplier,
    label: `CRASH ZONE -${(crashTier.thresholdPct * 100).toFixed(2)}% · ${crashTier.multiplier}×`,
  }

  return [moonZone, crashZone]
}

/**
 * Checks whether `price` sits inside either Lightning Strike Zone.
 */
export function findHitLightningZone(
  price: number,
  strikePrice: number,
  zones: readonly LightningZone[],
): LightningZone | null {
  if (!Number.isFinite(price) || !Number.isFinite(strikePrice) || strikePrice <= 0) {
    return null
  }
  const deltaPct = (price - strikePrice) / strikePrice
  for (const zone of zones) {
    if (zone.side === 'MOON' && deltaPct >= zone.thresholdPct - 1e-9) {
      return zone
    }
    if (zone.side === 'CRASH' && deltaPct <= -zone.thresholdPct + 1e-9) {
      return zone
    }
  }
  return null
}

/**
 * Maps a consecutive winning prediction streak to the Hot-Hand Parlay Boost:
 *  - 0W / 1W -> 0% (1.00×)
 *  - 2W -> +10% (1.10×)
 *  - 3W -> +25% (1.25×)
 *  - 4W -> +50% (1.50×)
 *  - 5W+ -> +100% (2.00×)
 */
export function getStreakParlayBonus(streak: number): StreakParlayState {
  const safeStreak = Math.max(0, Math.floor(Number.isFinite(streak) ? streak : 0))
  if (safeStreak >= 5) {
    return {
      streak: safeStreak,
      bonusPct: 100,
      multiplier: 2.0,
      label: `${safeStreak}W ON FIRE · +100%`,
      nextThreshold: null,
      nextBonusPct: null,
    }
  }
  if (safeStreak === 4) {
    return {
      streak: 4,
      bonusPct: 50,
      multiplier: 1.5,
      label: '4W STREAK · +50%',
      nextThreshold: 5,
      nextBonusPct: 100,
    }
  }
  if (safeStreak === 3) {
    return {
      streak: 3,
      bonusPct: 25,
      multiplier: 1.25,
      label: '3W STREAK · +25%',
      nextThreshold: 4,
      nextBonusPct: 50,
    }
  }
  if (safeStreak === 2) {
    return {
      streak: 2,
      bonusPct: 10,
      multiplier: 1.1,
      label: '2W STREAK · +10%',
      nextThreshold: 3,
      nextBonusPct: 25,
    }
  }
  return {
    streak: safeStreak,
    bonusPct: 0,
    multiplier: 1.0,
    label: safeStreak === 1 ? '1W · NEXT WIN +10%' : '0W · BUILD STREAK',
    nextThreshold: 2,
    nextBonusPct: 10,
  }
}

/**
 * Evaluates all tickets held at the 00:00 market buzzer, computing:
 *  - Binary YES/NO resolution (exact tie refunds stake as 1.00× push)
 *  - Lightning Zone multiplier boosts for matching winning YES/NO shares
 *  - Bullseye Pin (±0.03%) & Breakout Surge (±0.12%) side-bet resolution
 *  - Consecutive Prediction Streak Parlay multiplier (preventing dual-side hedge farming)
 */
export function settleRound(params: {
  roundId: number
  strikePrice: number
  closePrice: number
  zones: readonly LightningZone[]
  tickets: readonly PulseTicket[]
  previousStreak: number
}): RoundSettlementResult {
  const { roundId, strikePrice, closePrice, zones, tickets, previousStreak } = params

  const safeStrike = Number.isFinite(strikePrice) && strikePrice > 0 ? strikePrice : 1
  const safeClose = Number.isFinite(closePrice) && closePrice > 0 ? closePrice : safeStrike
  const deltaPct = (safeClose - safeStrike) / safeStrike
  const absDeltaPct = Math.abs(deltaPct)

  const winningSide: PulseBinarySide | 'TIE' =
    absDeltaPct < 1e-11 ? 'TIE' : deltaPct > 0 ? 'YES' : 'NO'
  const hitLightningZone = findHitLightningZone(safeClose, safeStrike, zones)
  const bullseyeHit = absDeltaPct <= BULLSEYE_BAND_PCT + 1e-9
  const breakoutHit = absDeltaPct >= BREAKOUT_BAND_PCT - 1e-9

  const totalStake = round2(tickets.reduce((sum, t) => sum + t.stake, 0))

  // Pass 1: Evaluate base + lightning payouts before streak parlay so we can
  // verify genuine net profitability (blocks hedging YES + NO to farm streaks).
  const prelim = tickets.map((ticket) => {
    if (ticket.kind === 'YES' || ticket.kind === 'NO') {
      if (winningSide === 'TIE') {
        return {
          ticket,
          outcome: 'push' as const,
          basePayout: round2(ticket.stake),
          lightningZoneHit: null as LightningZone | null,
          lightningMultiplier: 1,
        }
      }
      const won = ticket.kind === winningSide
      if (!won) {
        return {
          ticket,
          outcome: 'loss' as const,
          basePayout: 0,
          lightningZoneHit: null as LightningZone | null,
          lightningMultiplier: 1,
        }
      }
      const matchesLightning =
        hitLightningZone !== null &&
        ((ticket.kind === 'YES' && hitLightningZone.side === 'MOON') ||
          (ticket.kind === 'NO' && hitLightningZone.side === 'CRASH'))
      const lightningMultiplier = matchesLightning ? hitLightningZone.multiplier : 1
      return {
        ticket,
        outcome: 'win' as const,
        basePayout: round2(ticket.stake * ticket.entryMultiplier),
        lightningZoneHit: matchesLightning ? hitLightningZone : null,
        lightningMultiplier,
      }
    }

    const sideWon = ticket.kind === 'BULLSEYE' ? bullseyeHit : breakoutHit
    if (!sideWon) {
      return {
        ticket,
        outcome: 'loss' as const,
        basePayout: 0,
        lightningZoneHit: null as LightningZone | null,
        lightningMultiplier: 1,
      }
    }
    return {
      ticket,
      outcome: 'win' as const,
      basePayout: round2(ticket.stake * ticket.entryMultiplier),
      lightningZoneHit: null as LightningZone | null,
      lightningMultiplier: 1,
    }
  })

  const prelimTotalPayout = round2(
    prelim.reduce((sum, item) => sum + round2(item.basePayout * item.lightningMultiplier), 0),
  )

  const hasTickets = tickets.length > 0
  const allPush = hasTickets && prelim.every((item) => item.outcome === 'push')
  const roundIsNetWin = hasTickets && prelimTotalPayout > totalStake

  const nextStreak = !hasTickets
    ? previousStreak
    : allPush
      ? previousStreak
      : roundIsNetWin
        ? previousStreak + 1
        : 0

  const appliedParlay = roundIsNetWin
    ? getStreakParlayBonus(nextStreak)
    : getStreakParlayBonus(0)

  // Pass 2: Apply parlay boost cleanly to winning tickets of a net-winning round.
  const ticketOutcomes: SettledTicketOutcome[] = prelim.map((item) => {
    if (item.outcome === 'loss') {
      return {
        ticket: item.ticket,
        outcome: 'loss',
        basePayout: 0,
        lightningZoneHit: null,
        lightningMultiplier: 1,
        parlayBonusPct: 0,
        parlayMultiplier: 1,
        effectiveMultiplier: 0,
        payout: 0,
        pnl: round2(-item.ticket.stake),
      }
    }

    if (item.outcome === 'push') {
      return {
        ticket: item.ticket,
        outcome: 'push',
        basePayout: round2(item.ticket.stake),
        lightningZoneHit: null,
        lightningMultiplier: 1,
        parlayBonusPct: 0,
        parlayMultiplier: 1,
        effectiveMultiplier: 1,
        payout: round2(item.ticket.stake),
        pnl: 0,
      }
    }

    const parlayMultiplier = appliedParlay.multiplier
    const parlayBonusPct = appliedParlay.bonusPct
    const effectiveMultiplier = round2(
      item.ticket.entryMultiplier * item.lightningMultiplier * parlayMultiplier,
    )
    const payout = round2(item.ticket.stake * effectiveMultiplier)
    const pnl = round2(payout - item.ticket.stake)

    return {
      ticket: item.ticket,
      outcome: 'win',
      basePayout: item.basePayout,
      lightningZoneHit: item.lightningZoneHit,
      lightningMultiplier: item.lightningMultiplier,
      parlayBonusPct,
      parlayMultiplier,
      effectiveMultiplier,
      payout,
      pnl,
    }
  })

  const totalPayout = round2(ticketOutcomes.reduce((sum, o) => sum + o.payout, 0))
  const totalPnl = round2(totalPayout - totalStake)
  const effectiveRoundMultiplier = totalStake > 0 ? round2(totalPayout / totalStake) : 0

  return {
    roundId,
    strikePrice: safeStrike,
    closePrice: safeClose,
    deltaPct,
    winningSide,
    hitLightningZone,
    bullseyeHit,
    breakoutHit,
    totalStake,
    totalPayout,
    totalPnl,
    effectiveRoundMultiplier,
    previousStreak,
    nextStreak,
    appliedParlay,
    ticketOutcomes,
  }
}

/**
 * Deterministic Hybrid Live micro-tick generator (250ms cadence).
 *
 * Continuously anchors to the real live Binance price via smooth mean reversion
 * while synthesizing snappy deterministic `nextFloat` sub-second up/down ticks
 * so 30s / 1m / 5m binary rounds stay tense down to the final millisecond.
 */
export function stepHybridPrice(params: {
  currentPrice: number
  realAnchorPrice: number
  assetId: LiveAssetId
  tickSeq: number
  prevMomentum: number
  rngFn?: RngFloatFn
}): { nextPrice: number; nextMomentum: number } {
  const {
    currentPrice,
    realAnchorPrice,
    assetId,
    tickSeq,
    prevMomentum,
    rngFn = nextFloat,
  } = params

  const safeAnchor = Number.isFinite(realAnchorPrice) && realAnchorPrice > 0 ? realAnchorPrice : 100
  const safeCurrent = Number.isFinite(currentPrice) && currentPrice > 0 ? currentPrice : safeAnchor
  const volScale = getAssetVolScale(assetId)

  const u1 = Math.max(1e-6, rngFn(`pulse:hybrid:${assetId}:${tickSeq}:a`))
  const u2 = rngFn(`pulse:hybrid:${assetId}:${tickSeq}:b`)
  const z = clamp(Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2), -2.9, 2.9)

  // Calibrated micro-tick sigma (~0.022% on BTC) with smooth mean-reversion pull toward real live anchor
  const microSigma = 0.00021 * volScale
  const deviation = (safeCurrent - safeAnchor) / safeAnchor
  const meanReversion = -deviation * 0.065
  const nextMomentum = prevMomentum * 0.34 + z * microSigma * 0.25
  const stepDelta = clamp(z * microSigma + nextMomentum + meanReversion, -0.0032, 0.0032)

  // Keep hybrid band cleanly bounded within ±0.45% of real live price
  const minBound = safeAnchor * 0.9955
  const maxBound = safeAnchor * 1.0045
  const nextPrice = clamp(safeCurrent * (1 + stepDelta), minBound, maxBound)

  return { nextPrice, nextMomentum }
}

/**
 * Deterministic SIM TURBO high-voltage price generator (250ms cadence).
 * Features lively momentum surges that regularly challenge Lightning & Breakout zones.
 */
export function stepSimTurboPrice(params: {
  currentPrice: number
  anchorPrice: number
  assetId: LiveAssetId
  tickSeq: number
  prevMomentum: number
  rngFn?: RngFloatFn
}): { nextPrice: number; nextMomentum: number } {
  const {
    currentPrice,
    anchorPrice,
    assetId,
    tickSeq,
    prevMomentum,
    rngFn = nextFloat,
  } = params

  const safeAnchor = Number.isFinite(anchorPrice) && anchorPrice > 0 ? anchorPrice : 100
  const safeCurrent = Number.isFinite(currentPrice) && currentPrice > 0 ? currentPrice : safeAnchor
  const volScale = getAssetVolScale(assetId)

  const u1 = Math.max(1e-6, rngFn(`pulse:sim:${assetId}:${tickSeq}:a`))
  const u2 = rngFn(`pulse:sim:${assetId}:${tickSeq}:b`)
  const uSpike = rngFn(`pulse:sim:${assetId}:${tickSeq}:spike`)
  const z = clamp(Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2), -3.1, 3.1)

  const burstFactor = uSpike > 0.91 ? 1.85 : 1.0
  const turboSigma = 0.00028 * volScale * burstFactor
  const deviation = (safeCurrent - safeAnchor) / safeAnchor
  const meanReversion = -deviation * 0.022
  const nextMomentum = prevMomentum * 0.42 + z * turboSigma * 0.28
  const stepDelta = clamp(z * turboSigma + nextMomentum + meanReversion, -0.0055, 0.0055)

  const nextPrice = clamp(safeCurrent * (1 + stepDelta), safeAnchor * 0.85, safeAnchor * 1.15)
  return { nextPrice, nextMomentum }
}

/**
 * Computes live YES vs NO Polymarket crowd liquidity pool split from
 * implied probability plus active player & crowd bias.
 */
export function computeCrowdPoolSnapshot(params: {
  pYes: number
  roundId: number
  elapsedSec: number
  playerYesGc: number
  playerNoGc: number
  rngFn?: RngFloatFn
}): CrowdPoolSnapshot {
  const { pYes, roundId, elapsedSec, playerYesGc, playerNoGc, rngFn = nextFloat } = params
  const baseDepth = 11_500 + Math.round(rngFn(`pulse:pool:${roundId}`) * 9_500)
  const timeGrowth = Math.max(0, elapsedSec) * 185
  const crowdTotal = baseDepth + timeGrowth
  const skew = clamp(0.18 + pYes * 0.64, 0.14, 0.86)

  const yesPoolGc = Math.round(crowdTotal * skew + Math.max(0, playerYesGc))
  const noPoolGc = Math.round(crowdTotal * (1 - skew) + Math.max(0, playerNoGc))
  const total = Math.max(1, yesPoolGc + noPoolGc)
  const yesSharePct = Math.round((yesPoolGc / total) * 100)
  const noSharePct = 100 - yesSharePct

  return {
    yesSharePct,
    noSharePct,
    yesPoolGc,
    noPoolGc,
  }
}

/**
 * Deterministically synthesizes a live crowd whale order for the scrolling
 * Polymarket order tape using `nextFloat`.
 */
export function generateCrowdOrder(params: {
  roundId: number
  orderSeq: number
  pricing: BinaryPricingSnapshot
  sideBets: SideBetQuotes
  nowMs: number
  rngFn?: RngFloatFn
}): CrowdOrderEntry {
  const { roundId, orderSeq, pricing, sideBets, nowMs, rngFn = nextFloat } = params
  const scope = `pulse:crowd:${roundId}:${orderSeq}`
  const handleIdx = Math.floor(rngFn(`${scope}:handle`) * CROWD_HANDLES.length) % CROWD_HANDLES.length
  const handle = CROWD_HANDLES[handleIdx]

  const uKind = rngFn(`${scope}:kind`)
  const uSize = rngFn(`${scope}:size`)
  const isWhale = uSize > 0.78

  const sizeLadder = isWhale
    ? [750, 1200, 1850, 2500, 4200]
    : [50, 120, 200, 350, 500]
  const sizeIdx = Math.floor(rngFn(`${scope}:amt`) * sizeLadder.length) % sizeLadder.length
  const stakeGc = sizeLadder[sizeIdx]

  let side: PulseTicketKind
  let priceCents: number | null
  let multiplier: number

  if (uKind < 0.11) {
    side = 'BULLSEYE'
    priceCents = null
    multiplier = sideBets.bullseyeMultiplier
  } else if (uKind < 0.21) {
    side = 'BREAKOUT'
    priceCents = null
    multiplier = sideBets.breakoutMultiplier
  } else {
    const pickYes = rngFn(`${scope}:dir`) < pricing.pYes
    side = pickYes ? 'YES' : 'NO'
    priceCents = pickYes ? pricing.yesCents : pricing.noCents
    multiplier = pickYes ? pricing.yesMultiplier : pricing.noMultiplier
  }

  return {
    id: `crowd-${roundId}-${orderSeq}`,
    handle,
    side,
    stakeGc,
    priceCents,
    multiplier,
    isWhale,
    createdAt: nowMs,
  }
}

/**
 * Formats seconds remaining cleanly as `MM:SS.t` for sub-10s urgency or `MM:SS`.
 */
export function formatMarketClock(remainingSec: number): string {
  const clamped = Math.max(0, Number.isFinite(remainingSec) ? remainingSec : 0)
  const mins = Math.floor(clamped / 60)
  const secs = clamped % 60
  if (clamped < 10) {
    return `${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`
  }
  return `${String(mins).padStart(2, '0')}:${String(Math.floor(secs)).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// Multi-Asset Parlay Slip Engine (2-4 Legs across BTC/ETH/SOL/GOLD/BNB/DOGE)
// ---------------------------------------------------------------------------

export interface ParlayLegInput {
  assetId: LiveAssetId
  side: PulseBinarySide
  currentPrice: number
  strikePrice: number
}

export interface ParlayLegQuote {
  assetId: LiveAssetId
  side: PulseBinarySide
  strikePrice: number
  currentPrice: number
  impliedProb: number
  cents: number
  legMultiplier: number
}

export interface MultiAssetParlayQuote {
  valid: boolean
  legCount: number
  legs: ParlayLegQuote[]
  baseMultiplier: number
  boostPct: number
  boostFactor: number
  combinedMultiplier: number
  label: string
}

export interface MultiAssetParlayTicket {
  id: string
  roundId: number
  windowId: PulseWindowId
  stake: number
  legs: ParlayLegQuote[]
  baseMultiplier: number
  boostPct: number
  combinedMultiplier: number
  createdAt: number
}

export interface SettledParlayLegOutcome {
  leg: ParlayLegQuote
  closePrice: number
  deltaPct: number
  winningSide: PulseBinarySide | 'TIE'
  outcome: 'win' | 'loss' | 'push'
}

export interface SettledParlayOutcome {
  ticket: MultiAssetParlayTicket
  outcome: 'win' | 'loss' | 'push'
  legOutcomes: SettledParlayLegOutcome[]
  effectiveMultiplier: number
  payout: number
  pnl: number
}

/**
 * Parlay Boost Ladder for Multi-Asset Parlays (calibrated so Strict-mode EV
 * stays squarely around ~96.0% and never exceeds 97.5%):
 *  - 2 legs -> +4%  (0.96^2 × 1.04 = 95.85% EV)
 *  - 3 legs -> +8%  (0.96^3 × 1.08 = 95.55% EV)
 *  - 4 legs -> +13% (0.96^4 × 1.13 = 95.98% EV)
 */
export function getParlayBoostPct(legCount: number): number {
  const n = Math.floor(Number.isFinite(legCount) ? legCount : 0)
  if (n >= 4) return 13
  if (n === 3) return 8
  if (n === 2) return 4
  return 0
}

/**
 * Quotes a 2-to-4-leg Multi-Asset Parlay slip using live Black-Scholes-inspired
 * binary pricing for each distinct asset leg, then applies the Parlay Boost ladder.
 */
export function computeMultiAssetParlayQuote(params: {
  legs: readonly ParlayLegInput[]
  remainingSec: number
  durationSec: number
  oddsMode?: OddsMode
}): MultiAssetParlayQuote {
  const { legs, remainingSec, durationSec, oddsMode } = params

  const seenAssets = new Set<LiveAssetId>()
  const uniqueLegs: ParlayLegInput[] = []
  for (const leg of legs) {
    if (seenAssets.has(leg.assetId)) continue
    seenAssets.add(leg.assetId)
    uniqueLegs.push(leg)
    if (uniqueLegs.length >= PARLAY_MAX_LEGS) break
  }

  const quotedLegs: ParlayLegQuote[] = uniqueLegs.map((leg) => {
    const snap = computeBinaryPricing({
      currentPrice: leg.currentPrice,
      strikePrice: leg.strikePrice,
      remainingSec,
      durationSec,
      assetId: leg.assetId,
      oddsMode,
    })
    const isYes = leg.side === 'YES'
    return {
      assetId: leg.assetId,
      side: leg.side,
      strikePrice: leg.strikePrice,
      currentPrice: leg.currentPrice,
      impliedProb: isYes ? snap.pYes : snap.pNo,
      cents: isYes ? snap.yesCents : snap.noCents,
      legMultiplier: isYes ? snap.yesMultiplier : snap.noMultiplier,
    }
  })

  const legCount = quotedLegs.length
  const valid = legCount >= PARLAY_MIN_LEGS && legCount <= PARLAY_MAX_LEGS
  const rawBase = quotedLegs.reduce((acc, item) => acc * item.legMultiplier, 1)
  const baseMultiplier = legCount > 0 ? round2(rawBase) : 0
  const boostPct = valid ? getParlayBoostPct(legCount) : 0
  const boostFactor = round4(1 + boostPct / 100)
  const resolvedMode: OddsMode = oddsMode ?? 'strict'
  const jointImpliedProb = quotedLegs.reduce((acc, item) => acc * item.impliedProb, 1)
  let combinedMultiplier = valid ? round2(rawBase * boostFactor) : baseMultiplier
  if (valid && resolvedMode === 'strict' && jointImpliedProb > 0) {
    const strictMaxMult = Math.floor((PARLAY_STRICT_MAX_EV / jointImpliedProb) * 100) / 100
    combinedMultiplier = Math.min(combinedMultiplier, Math.max(baseMultiplier, strictMaxMult))
  }
  const label = valid
    ? `${legCount}-Leg Parlay · ${combinedMultiplier.toFixed(2)}× + ${boostPct}% Parlay Boost!`
    : `Select ${PARLAY_MIN_LEGS}–${PARLAY_MAX_LEGS} assets to build a Parlay`

  return {
    valid,
    legCount,
    legs: quotedLegs,
    baseMultiplier,
    boostPct,
    boostFactor,
    combinedMultiplier,
    label,
  }
}

/**
 * Settles a Multi-Asset Parlay ticket at round close against each asset's close price.
 *  - Any losing leg settles the parlay as a loss (0 GC payout).
 *  - All tied legs settle as a 1.00× push (practice stake returned).
 *  - Winning parlays pay `stake * combinedMultiplier`; if any leg ties while others win,
 *    the tied leg voids to 1.00× and the remaining winning legs pay with their adjusted boost.
 */
export function settleMultiAssetParlay(params: {
  ticket: MultiAssetParlayTicket
  closePrices: Partial<Record<LiveAssetId, number>>
}): SettledParlayOutcome {
  const { ticket, closePrices } = params

  const legOutcomes: SettledParlayLegOutcome[] = ticket.legs.map((leg) => {
    const safeStrike = Number.isFinite(leg.strikePrice) && leg.strikePrice > 0 ? leg.strikePrice : 1
    const rawClose = closePrices[leg.assetId]
    const closePrice = Number.isFinite(rawClose) && (rawClose ?? 0) > 0 ? (rawClose as number) : safeStrike
    const deltaPct = (closePrice - safeStrike) / safeStrike
    const absDelta = Math.abs(deltaPct)

    const winningSide: PulseBinarySide | 'TIE' =
      absDelta < 1e-11 ? 'TIE' : deltaPct > 0 ? 'YES' : 'NO'

    const outcome: 'win' | 'loss' | 'push' =
      winningSide === 'TIE' ? 'push' : winningSide === leg.side ? 'win' : 'loss'

    return {
      leg,
      closePrice,
      deltaPct,
      winningSide,
      outcome,
    }
  })

  const hasLoss = legOutcomes.some((item) => item.outcome === 'loss')
  if (hasLoss || legOutcomes.length === 0) {
    return {
      ticket,
      outcome: 'loss',
      legOutcomes,
      effectiveMultiplier: 0,
      payout: 0,
      pnl: round2(-ticket.stake),
    }
  }

  const winningLegs = legOutcomes.filter((item) => item.outcome === 'win')
  if (winningLegs.length === 0) {
    return {
      ticket,
      outcome: 'push',
      legOutcomes,
      effectiveMultiplier: 1,
      payout: round2(ticket.stake),
      pnl: 0,
    }
  }

  const allWon = winningLegs.length === legOutcomes.length
  let effectiveMultiplier: number
  if (allWon) {
    effectiveMultiplier = ticket.combinedMultiplier
  } else {
    const survivingBase = winningLegs.reduce((acc, item) => acc * item.leg.legMultiplier, 1)
    const survivingProb = winningLegs.reduce((acc, item) => acc * item.leg.impliedProb, 1)
    const survivingBoostPct = getParlayBoostPct(winningLegs.length)
    const rawSurviving = round2(survivingBase * (1 + survivingBoostPct / 100))
    const survivingEvCap =
      survivingProb > 0
        ? Math.floor((PARLAY_STRICT_MAX_EV / survivingProb) * 100) / 100
        : rawSurviving
    effectiveMultiplier = Math.min(rawSurviving, Math.max(round2(survivingBase), survivingEvCap))
  }

  const payout = round2(ticket.stake * effectiveMultiplier)
  const pnl = round2(payout - ticket.stake)

  return {
    ticket,
    outcome: 'win',
    legOutcomes,
    effectiveMultiplier,
    payout,
    pnl,
  }
}
