import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Flame,
  Keyboard,
  Lock,
  Repeat,
  Rocket,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import {
  createInitialHybridState,
  formatAssetPrice,
  LIVE_ASSET_MAP,
  LIVE_ASSETS,
  stepLiveHybridTick,
  useLiveHybridMarketFeed,
  type HybridTickState,
  type LiveAssetId,
  type LiveHybridTickEvent,
} from '../../core/liveMarketFeed'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore, type OddsMode } from '../../core/oddsModeStore'
import {
  BREAKOUT_BAND_PCT,
  BULLSEYE_BAND_PCT,
  MICRO_TICK_INTERVAL_MS,
  PARLAY_MAX_LEGS,
  PARLAY_MIN_LEGS,
  PARLAY_STRICT_MAX_EV,
  PULSE_BASE_RTP_PCT,
  PULSE_WINDOW_MAP,
  PULSE_WINDOWS,
  computeBinaryPricing,
  computeCrowdPoolSnapshot,
  computeEarlyCashOut,
  computeMultiAssetParlayQuote,
  computeSideBetQuotes,
  findHitLightningZone,
  formatMarketClock,
  generateCrowdOrder,
  generateLightningZones,
  getParlayBoostPct,
  getStreakParlayBonus,
  settleMultiAssetParlay,
  settleRound,
  type CrowdOrderEntry,
  type LightningZone,
  type MultiAssetParlayTicket,
  type PulseBinarySide,
  type PulseTicket,
  type PulseTicketKind,
  type PulseWindowId,
  type RoundSettlementResult,
} from '../../core/pulseMarkets'
import { nextFloat, nextRoll } from '../../core/rng'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'
import { useWalletStore } from '../../core/walletStore'

const GAME_SLUG = 'pulse-markets' as GameSlug
const SETTLE_COOLDOWN_MS = 2600
const MAX_PRICE_POINTS = 1400
const CROWD_TAPE_LIMIT = 14
const HISTORY_LIMIT = 14

// ============================================================================
// Multi-Pulse 2–4 Leg Directional Parlay Engine (1.9×^n + Strict EV Clamp)
// ============================================================================

export const MULTI_PULSE_MIN_LEGS = PARLAY_MIN_LEGS
export const MULTI_PULSE_MAX_LEGS = PARLAY_MAX_LEGS
export const MULTI_PULSE_BASE_LEG_MULT = 1.9
export const MULTI_PULSE_MAX_COMBINED_MULT = 14.5
export const MULTI_PULSE_STRICT_EV_CAP = 0.96

export type MultiPulseDirection = 'UP' | 'DOWN'

export interface MultiPulseLegInput {
  assetId: LiveAssetId
  direction: MultiPulseDirection
  strikePrice?: number
  currentPrice?: number
}

export interface MultiPulseParlayQuote {
  valid: boolean
  legCount: number
  legs: Array<{
    assetId: LiveAssetId
    direction: MultiPulseDirection
    side: PulseBinarySide
    strikePrice: number
    currentPrice: number
    impliedProb: number
    legMultiplier: number
  }>
  rawFormulaMultiplier: number
  boostPct: number
  combinedMultiplier: number
  jointImpliedProb: number
  expectedEv: number
  summaryLabel: string
}

/**
 * Bundles 2–4 simultaneous 5-minute directional markets (e.g., BTC UP + ETH UP + GOLD DOWN)
 * into a single combined boosted multiplier ticket (`1.9×^n` baseline with tiered boost),
 * strictly clamped to house-edge EV (<= 0.96 in Strict mode) and capped cleanly at 14.5×.
 */
export function computeMultiPulseParlay(
  legs: readonly MultiPulseLegInput[],
  options: { oddsMode?: OddsMode; remainingSec?: number; durationSec?: number } = {},
): MultiPulseParlayQuote {
  const oddsMode: OddsMode = options.oddsMode ?? 'strict'
  const durationSec = options.durationSec ?? 300
  const remainingSec = options.remainingSec ?? durationSec

  const seen = new Set<LiveAssetId>()
  const deduped: MultiPulseLegInput[] = []
  for (const leg of legs) {
    if (seen.has(leg.assetId)) continue
    seen.add(leg.assetId)
    deduped.push(leg)
    if (deduped.length >= MULTI_PULSE_MAX_LEGS) break
  }

  const resolvedLegs = deduped.map((leg) => {
    const fallback = LIVE_ASSET_MAP[leg.assetId]?.fallbackBasePrice ?? 100
    const strikePrice = Number.isFinite(leg.strikePrice) && (leg.strikePrice ?? 0) > 0 ? (leg.strikePrice as number) : fallback
    const currentPrice = Number.isFinite(leg.currentPrice) && (leg.currentPrice ?? 0) > 0 ? (leg.currentPrice as number) : strikePrice
    const side: PulseBinarySide = leg.direction === 'UP' ? 'YES' : 'NO'
    const atStrike = Math.abs(currentPrice - strikePrice) / Math.max(1e-9, strikePrice) < 1e-7

    if (atStrike) {
      return {
        assetId: leg.assetId,
        direction: leg.direction,
        side,
        strikePrice,
        currentPrice,
        impliedProb: 0.5,
        legMultiplier: MULTI_PULSE_BASE_LEG_MULT,
      }
    }

    const pricing = computeBinaryPricing({
      currentPrice,
      strikePrice,
      remainingSec,
      durationSec,
      assetId: leg.assetId,
      oddsMode,
    })
    const impliedProb = side === 'YES' ? pricing.pYes : pricing.pNo
    const rawLegMult = side === 'YES' ? pricing.yesMultiplier : pricing.noMultiplier
    // Keep 5-minute parlay legs anchored cleanly to the 1.90× baseline scale
    const legMultiplier = round2(Math.min(rawLegMult, (MULTI_PULSE_STRICT_EV_CAP / Math.max(0.05, impliedProb))))
    return {
      assetId: leg.assetId,
      direction: leg.direction,
      side,
      strikePrice,
      currentPrice,
      impliedProb,
      legMultiplier,
    }
  })

  const legCount = resolvedLegs.length
  const valid = legCount >= MULTI_PULSE_MIN_LEGS && legCount <= MULTI_PULSE_MAX_LEGS
  const rawBase = resolvedLegs.reduce((acc, l) => acc * l.legMultiplier, 1)
  const rawFormulaMultiplier = legCount > 0 ? round2(rawBase) : 0
  const boostPct = valid ? getParlayBoostPct(legCount) : 0
  const jointImpliedProb = resolvedLegs.reduce((acc, l) => acc * l.impliedProb, 1)

  let combinedMultiplier = valid ? round2(rawBase * (1 + boostPct / 100)) : 0
  if (valid) {
    if (oddsMode === 'strict' && jointImpliedProb > 0) {
      const strictEvCapMult =
        Math.floor((Math.min(MULTI_PULSE_STRICT_EV_CAP, PARLAY_STRICT_MAX_EV) / jointImpliedProb) * 100) /
        100
      combinedMultiplier = Math.min(combinedMultiplier, strictEvCapMult)
    }
    combinedMultiplier = round2(Math.min(MULTI_PULSE_MAX_COMBINED_MULT, Math.max(1.01, combinedMultiplier)))
  }

  const expectedEv = valid ? round2(jointImpliedProb * combinedMultiplier * 10000) / 10000 : 0
  const summaryLabel = valid
    ? resolvedLegs.map((l) => `${l.assetId} ${l.direction}`).join(' + ')
    : `Pick ${MULTI_PULSE_MIN_LEGS}–${MULTI_PULSE_MAX_LEGS} markets`

  return {
    valid,
    legCount,
    legs: resolvedLegs,
    rawFormulaMultiplier,
    boostPct,
    combinedMultiplier,
    jointImpliedProb,
    expectedEv,
    summaryLabel,
  }
}

export function settleMultiPulseParlay(
  ticket: MultiAssetParlayTicket,
  closePrices: Partial<Record<LiveAssetId, number>>,
) {
  return settleMultiAssetParlay({ ticket, closePrices })
}

type RoundPhase = 'open' | 'locked' | 'settled'

interface PricePoint {
  timeMs: number
  elapsedSec: number
  price: number
}

interface CanvasBurst {
  startedAt: number
  tone: 'win' | 'lightning' | 'cashout' | 'loss' | 'push'
  headline: string
  subline: string
}

interface SettledMarketSummary {
  id: string
  roundId: number
  assetId: LiveAssetId
  windowId: PulseWindowId
  strikePrice: number
  closePrice: number
  deltaPct: number
  winningSide: PulseBinarySide | 'TIE'
  lightningMultiplier: number
  bullseyeHit: boolean
  breakoutHit: boolean
  playerStaked: number
  playerPayout: number
  playerPnl: number
  effectiveMult: number
  createdAt: number
}

interface PulseBigWinState {
  amount: number
  multiplier: number
  hitContext: string
  hitSubdetail: string
  roundKey: string
}

interface QuickStakeChip {
  label: string
  amount: number
}

interface MultiAssetQuoteMapEntry {
  price: number
  strike: number
}

type MultiAssetQuoteMap = Record<LiveAssetId, MultiAssetQuoteMapEntry>

function createInitialMultiAssetMap(): MultiAssetQuoteMap {
  return {
    BTC: { price: LIVE_ASSET_MAP.BTC.fallbackBasePrice, strike: LIVE_ASSET_MAP.BTC.fallbackBasePrice },
    ETH: { price: LIVE_ASSET_MAP.ETH.fallbackBasePrice, strike: LIVE_ASSET_MAP.ETH.fallbackBasePrice },
    SOL: { price: LIVE_ASSET_MAP.SOL.fallbackBasePrice, strike: LIVE_ASSET_MAP.SOL.fallbackBasePrice },
    GOLD: { price: LIVE_ASSET_MAP.GOLD.fallbackBasePrice, strike: LIVE_ASSET_MAP.GOLD.fallbackBasePrice },
    BNB: { price: LIVE_ASSET_MAP.BNB.fallbackBasePrice, strike: LIVE_ASSET_MAP.BNB.fallbackBasePrice },
    DOGE: { price: LIVE_ASSET_MAP.DOGE.fallbackBasePrice, strike: LIVE_ASSET_MAP.DOGE.fallbackBasePrice },
  }
}

function createInitialMultiAssetNumberMap(): Record<LiveAssetId, number> {
  return {
    BTC: LIVE_ASSET_MAP.BTC.fallbackBasePrice,
    ETH: LIVE_ASSET_MAP.ETH.fallbackBasePrice,
    SOL: LIVE_ASSET_MAP.SOL.fallbackBasePrice,
    GOLD: LIVE_ASSET_MAP.GOLD.fallbackBasePrice,
    BNB: LIVE_ASSET_MAP.BNB.fallbackBasePrice,
    DOGE: LIVE_ASSET_MAP.DOGE.fallbackBasePrice,
  }
}

function createInitialMultiAssetHybridStateMap(): Record<LiveAssetId, HybridTickState> {
  return {
    BTC: createInitialHybridState(LIVE_ASSET_MAP.BTC.fallbackBasePrice),
    ETH: createInitialHybridState(LIVE_ASSET_MAP.ETH.fallbackBasePrice),
    SOL: createInitialHybridState(LIVE_ASSET_MAP.SOL.fallbackBasePrice),
    GOLD: createInitialHybridState(LIVE_ASSET_MAP.GOLD.fallbackBasePrice),
    BNB: createInitialHybridState(LIVE_ASSET_MAP.BNB.fallbackBasePrice),
    DOGE: createInitialHybridState(LIVE_ASSET_MAP.DOGE.fallbackBasePrice),
  }
}

function getAdaptiveQuickStakes(balance: number): QuickStakeChip[] {
  const cap = Math.max(1, balance)
  const presets: QuickStakeChip[] =
    balance >= 1_000_000
      ? [
          { label: '1K', amount: 1_000 },
          { label: '10K', amount: 10_000 },
          { label: '50K', amount: 50_000 },
          { label: '100K', amount: 100_000 },
        ]
      : [
          { label: '10', amount: 10 },
          { label: '50', amount: 50 },
          { label: '250', amount: 250 },
          { label: '1K', amount: 1_000 },
        ]
  return presets.map((p) => ({
    label: p.label,
    amount: round2(Math.min(cap, Math.max(1, p.amount))),
  }))
}

function formatSignedDeltaPct(deltaFrac: number): string {
  const pct = deltaFrac * 100
  const sign = pct > 0 ? '+' : ''
  return `${sign}${pct.toFixed(3)}%`
}

function formatQuoteValue(price: number, decimals: number): string {
  return formatAssetPrice(price, decimals)
}

export function PulseMarketsGame() {
  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = useMemo(() => getOddsModeConfig(oddsMode), [oddsMode])
  const effectiveRtpPct = useMemo(
    () => oddsBoostedRtp(PULSE_BASE_RTP_PCT, oddsMode),
    [oddsMode],
  )
  const sideBetQuotes = useMemo(() => computeSideBetQuotes(oddsMode), [oddsMode])

  // Core market controls
  const [assetId, setAssetId] = useState<LiveAssetId>('BTC')
  const [windowId, setWindowId] = useState<PulseWindowId>('30s')
  const [stakeInput, setStakeInput] = useState<string>('50')
  const [spaceSide, setSpaceSide] = useState<PulseBinarySide>('YES')
  const [rolloverEnabled, setRolloverEnabled] = useState<boolean>(false)
  const [hoverSideBet, setHoverSideBet] = useState<'BULLSEYE' | 'BREAKOUT' | null>(null)
  const [multiPulseMode, setMultiPulseMode] = useState<boolean>(false)
  const [mobileParlayOpen, setMobileParlayOpen] = useState<boolean>(false)

  // Live round state (mirrored to refs for 60fps canvas & deterministic timer callbacks)
  const initialAssetMeta = LIVE_ASSET_MAP.BTC
  const [roundId, setRoundId] = useState<number>(1)
  const [roundPhase, setRoundPhase] = useState<RoundPhase>('open')
  const [remainingSec, setRemainingSec] = useState<number>(PULSE_WINDOW_MAP['30s'].durationSec)
  const [cooldownSec, setCooldownSec] = useState<number>(0)
  const [strikePrice, setStrikePrice] = useState<number>(initialAssetMeta.fallbackBasePrice)
  const [displayPrice, setDisplayPrice] = useState<number>(initialAssetMeta.fallbackBasePrice)
  const [zones, setZones] = useState<[LightningZone, LightningZone]>(() =>
    generateLightningZones({
      roundId: 1,
      assetId: 'BTC',
      strikePrice: initialAssetMeta.fallbackBasePrice,
    }),
  )
  const [activeTickets, setActiveTickets] = useState<PulseTicket[]>([])
  const [parlaySelections, setParlaySelections] = useState<
    Array<{ assetId: LiveAssetId; side: PulseBinarySide }>
  >([
    { assetId: 'BTC', side: 'YES' },
    { assetId: 'ETH', side: 'YES' },
    { assetId: 'GOLD', side: 'NO' },
  ])
  const [activeParlays, setActiveParlays] = useState<MultiAssetParlayTicket[]>([])
  const [multiAssetQuotes, setMultiAssetQuotes] = useState<MultiAssetQuoteMap>(() =>
    createInitialMultiAssetMap(),
  )
  const [winStreak, setWinStreak] = useState<number>(0)
  const [crowdTape, setCrowdTape] = useState<CrowdOrderEntry[]>([])
  const [settledHistory, setSettledHistory] = useState<SettledMarketSummary[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'emerald' | 'rose' | 'gold' | 'violet' | 'slate'
    title: string
    detail: string
  } | null>(null)
  const [bigWin, setBigWin] = useState<PulseBigWinState | null>(null)

  const assetMeta = LIVE_ASSET_MAP[assetId]
  const windowSpec = PULSE_WINDOW_MAP[windowId]

  // Refs for real-time engine & canvas loop
  const assetIdRef = useRef<LiveAssetId>(assetId)
  const windowIdRef = useRef<PulseWindowId>(windowId)
  const oddsModeRef = useRef(oddsMode)
  const rolloverEnabledRef = useRef(rolloverEnabled)
  const reducedMotionRef = useRef(reducedMotion)
  const hoverSideBetRef = useRef<'BULLSEYE' | 'BREAKOUT' | null>(hoverSideBet)

  assetIdRef.current = assetId
  windowIdRef.current = windowId
  oddsModeRef.current = oddsMode
  rolloverEnabledRef.current = rolloverEnabled
  reducedMotionRef.current = reducedMotion
  hoverSideBetRef.current = hoverSideBet

  const roundIdRef = useRef<number>(1)
  const roundPhaseRef = useRef<RoundPhase>('open')
  const roundStartedAtRef = useRef<number>(Date.now())
  const roundEndsAtRef = useRef<number>(Date.now() + PULSE_WINDOW_MAP['30s'].durationMs)
  const settleEndsAtRef = useRef<number>(0)
  const strikePriceRef = useRef<number>(initialAssetMeta.fallbackBasePrice)
  const displayPriceRef = useRef<number>(initialAssetMeta.fallbackBasePrice)
  const realAnchorPriceRef = useRef<number>(initialAssetMeta.fallbackBasePrice)
  const tickSeqRef = useRef<number>(0)
  const crowdSeqRef = useRef<number>(0)
  const lastHeartbeatSecRef = useRef<number>(-1)
  const zonesRef = useRef<[LightningZone, LightningZone]>(zones)
  const ticketsRef = useRef<PulseTicket[]>([])
  const parlaysRef = useRef<MultiAssetParlayTicket[]>([])
  const assetPricesRef = useRef<Record<LiveAssetId, number>>(createInitialMultiAssetNumberMap())
  const assetStrikesRef = useRef<Record<LiveAssetId, number>>(createInitialMultiAssetNumberMap())
  const assetAnchorsRef = useRef<Record<LiveAssetId, number>>(createInitialMultiAssetNumberMap())
  const assetHybridStatesRef = useRef<Record<LiveAssetId, HybridTickState>>(
    createInitialMultiAssetHybridStateMap(),
  )
  const winStreakRef = useRef<number>(0)
  const lastBinarySideRef = useRef<PulseBinarySide>('YES')
  const pendingRolloverRef = useRef<{ side: PulseBinarySide; amount: number } | null>(null)
  const priceHistoryRef = useRef<PricePoint[]>([
    { timeMs: Date.now(), elapsedSec: 0, price: initialAssetMeta.fallbackBasePrice },
  ])
  const burstRef = useRef<CanvasBurst | null>(null)
  const yRangeRef = useRef<{ min: number; max: number } | null>(null)
  const bannerTimerRef = useRef<number | null>(null)

  const canvasWrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const showBanner = useCallback(
    (
      tone: 'emerald' | 'rose' | 'gold' | 'violet' | 'slate',
      title: string,
      detail: string,
      durationMs = 3600,
    ) => {
      setStatusBanner({ tone, title, detail })
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current)
      }
      bannerTimerRef.current = window.setTimeout(() => {
        setStatusBanner(null)
        bannerTimerRef.current = null
      }, durationMs)
    },
    [],
  )

  const canSafelyReanchor = useCallback(
    () => ticketsRef.current.length === 0 && parlaysRef.current.length === 0,
    [],
  )

  // Unified Cliff-Free Live Hybrid feed (Binance/Kraken/Coinbase Anchor + 250ms Fast Ticks)
  const handleLiveHybridTick = useCallback((tick: LiveHybridTickEvent) => {
    if (tick.assetId !== assetIdRef.current) return
    if (!Number.isFinite(tick.price) || tick.price <= 0) return

    realAnchorPriceRef.current = tick.realAnchorPrice

    // Smoothly re-center chart history proportionally on first real spot anchor arrival (zero cliff!)
    if (tick.wasReanchored && canSafelyReanchor()) {
      const now = tick.time
      const prevPrice = displayPriceRef.current
      const scaleRatio = prevPrice > 0 ? tick.price / prevPrice : 1
      const scaledHistory =
        priceHistoryRef.current.length > 0 && Number.isFinite(scaleRatio) && scaleRatio > 0
          ? priceHistoryRef.current.map((pt) => ({ ...pt, price: pt.price * scaleRatio }))
          : [{ timeMs: now, elapsedSec: 0, price: tick.price }]

      displayPriceRef.current = tick.price
      strikePriceRef.current = tick.price
      assetPricesRef.current[tick.assetId] = tick.price
      assetStrikesRef.current[tick.assetId] = tick.price
      assetAnchorsRef.current[tick.assetId] = tick.realAnchorPrice
      const freshZones = generateLightningZones({
        roundId: roundIdRef.current,
        assetId: tick.assetId,
        strikePrice: tick.price,
      })
      zonesRef.current = freshZones
      priceHistoryRef.current = scaledHistory
      yRangeRef.current = null
      setStrikePrice(tick.price)
      setDisplayPrice(tick.price)
      setZones(freshZones)
      setMultiAssetQuotes((prev) => ({
        ...prev,
        [tick.assetId]: { price: tick.price, strike: tick.price },
      }))
      return
    }

    if (roundPhaseRef.current === 'settled') return

    const spec = PULSE_WINDOW_MAP[windowIdRef.current]
    const elapsedSec = Math.min(
      spec.durationSec,
      Math.max(0, (tick.time - roundStartedAtRef.current) / 1000),
    )
    displayPriceRef.current = tick.price
    assetPricesRef.current[tick.assetId] = tick.price
    assetAnchorsRef.current[tick.assetId] = tick.realAnchorPrice
    priceHistoryRef.current.push({ timeMs: tick.time, elapsedSec, price: tick.price })
    if (priceHistoryRef.current.length > MAX_PRICE_POINTS) {
      priceHistoryRef.current.splice(0, priceHistoryRef.current.length - MAX_PRICE_POINTS)
    }
    setDisplayPrice(tick.price)
  }, [canSafelyReanchor])

  const liveFeed = useLiveHybridMarketFeed(assetId, {
    onTick: handleLiveHybridTick,
    canReanchor: canSafelyReanchor,
  })

  // Start a fresh prediction round with locked Strike Price & 2 deterministic Lightning Zones
  const startFreshRound = useCallback(
    (opts: {
      nextRoundId: number
      targetAssetId: LiveAssetId
      targetWindowId: PulseWindowId
      anchorPrice: number
      consumeRollover?: boolean
    }) => {
      const {
        nextRoundId,
        targetAssetId,
        targetWindowId,
        anchorPrice,
        consumeRollover = false,
      } = opts

      const spec = PULSE_WINDOW_MAP[targetWindowId]
      const safeAnchor =
        Number.isFinite(anchorPrice) && anchorPrice > 0
          ? anchorPrice
          : LIVE_ASSET_MAP[targetAssetId].fallbackBasePrice
      const now = Date.now()

      const freshZones = generateLightningZones({
        roundId: nextRoundId,
        assetId: targetAssetId,
        strikePrice: safeAnchor,
      })

      roundIdRef.current = nextRoundId
      roundPhaseRef.current = 'open'
      roundStartedAtRef.current = now
      roundEndsAtRef.current = now + spec.durationMs
      settleEndsAtRef.current = 0
      strikePriceRef.current = safeAnchor
      displayPriceRef.current = safeAnchor
      lastHeartbeatSecRef.current = -1
      zonesRef.current = freshZones
      ticketsRef.current = []
      parlaysRef.current = []
      priceHistoryRef.current = [{ timeMs: now, elapsedSec: 0, price: safeAnchor }]
      yRangeRef.current = null

      // Lock fresh strike prices across all 6 assets for the new round & Parlay Slip
      assetPricesRef.current[targetAssetId] = safeAnchor
      assetAnchorsRef.current[targetAssetId] = safeAnchor
      const freshMultiMap = createInitialMultiAssetMap()
      for (const item of LIVE_ASSETS) {
        const spot =
          item.id === targetAssetId
            ? safeAnchor
            : Number.isFinite(assetPricesRef.current[item.id]) && assetPricesRef.current[item.id] > 0
              ? assetPricesRef.current[item.id]
              : item.fallbackBasePrice
        assetPricesRef.current[item.id] = spot
        assetStrikesRef.current[item.id] = spot
        assetAnchorsRef.current[item.id] = spot
        assetHybridStatesRef.current[item.id] = createInitialHybridState(
          spot,
          assetHybridStatesRef.current[item.id]?.tickSeq ?? 0,
        )
        freshMultiMap[item.id] = { price: spot, strike: spot }
      }

      setRoundId(nextRoundId)
      setRoundPhase('open')
      setRemainingSec(spec.durationSec)
      setCooldownSec(0)
      setStrikePrice(safeAnchor)
      setDisplayPrice(safeAnchor)
      setZones(freshZones)
      setActiveTickets([])
      setActiveParlays([])
      setMultiAssetQuotes(freshMultiMap)

      // Seed 4 fresh crowd orders for immediate live trading floor energy
      const openingPricing = computeBinaryPricing({
        currentPrice: safeAnchor,
        strikePrice: safeAnchor,
        remainingSec: spec.durationSec,
        durationSec: spec.durationSec,
        assetId: targetAssetId,
        oddsMode: oddsModeRef.current,
      })
      const openingSideBets = computeSideBetQuotes(oddsModeRef.current)
      const seedOrders: CrowdOrderEntry[] = []
      for (let i = 0; i < 4; i += 1) {
        crowdSeqRef.current += 1
        seedOrders.push(
          generateCrowdOrder({
            roundId: nextRoundId,
            orderSeq: crowdSeqRef.current,
            pricing: openingPricing,
            sideBets: openingSideBets,
            nowMs: now - (3 - i) * 700,
          }),
        )
      }
      setCrowdTape(seedOrders.reverse())

      // Execute Double-Or-Nothing Rollover if armed & previous round won
      const pendingRollover = pendingRolloverRef.current
      pendingRolloverRef.current = null
      if (consumeRollover && rolloverEnabledRef.current && pendingRollover) {
        const currentBal = useWalletStore.getState().balance
        const rideStake = round2(Math.min(currentBal, pendingRollover.amount))
        if (rideStake >= 1 && placeStake(rideStake, GAME_SLUG)) {
          const receipt = nextRoll('pulse-markets')
          const side = pendingRollover.side
          const mult = side === 'YES' ? openingPricing.yesMultiplier : openingPricing.noMultiplier
          const prob = side === 'YES' ? openingPricing.pYes : openingPricing.pNo
          const cents = side === 'YES' ? openingPricing.yesCents : openingPricing.noCents
          const rolledTicket: PulseTicket = {
            id: `pm-roll-${nextRoundId}-${receipt.nonce}`,
            roundId: nextRoundId,
            assetId: targetAssetId,
            kind: side,
            stake: rideStake,
            entryPrice: safeAnchor,
            entryProb: prob,
            entryCents: cents,
            entryMultiplier: mult,
            createdAt: now,
            elapsedSec: 0,
          }
          ticketsRef.current = [rolledTicket]
          setActiveTickets([rolledTicket])
          playSound('chip', { rate: 1.12 })
          showBanner(
            'gold',
            `ROLLOVER LAUNCHED · ${formatCredits(rideStake)} ON ${side} ${side === 'YES' ? '↑' : '↓'}`,
            `Riding your last win into Round #${nextRoundId} @ ${cents}¢ (${formatMultiplier(mult)})`,
          )
        }
      }
    },
    [placeStake, showBanner],
  )

  // Settle the active market round at 00:00 buzzer
  const executeRoundSettlement = useCallback(() => {
    if (roundPhaseRef.current === 'settled') return

    const now = Date.now()
    const currentRoundId = roundIdRef.current
    const currentAssetId = assetIdRef.current
    const currentWindowId = windowIdRef.current
    const strike = strikePriceRef.current
    const closePrice = displayPriceRef.current
    const currentZones = zonesRef.current
    const heldTickets = ticketsRef.current.slice()
    const heldParlays = parlaysRef.current.slice()
    const prevStreak = winStreakRef.current

    assetPricesRef.current[currentAssetId] = closePrice
    const closePricesSnapshot: Record<LiveAssetId, number> = { ...assetPricesRef.current }

    roundPhaseRef.current = 'settled'
    settleEndsAtRef.current = now + SETTLE_COOLDOWN_MS
    setRoundPhase('settled')
    setRemainingSec(0)
    setCooldownSec(Math.ceil(SETTLE_COOLDOWN_MS / 1000))

    const settlement: RoundSettlementResult = settleRound({
      roundId: currentRoundId,
      strikePrice: strike,
      closePrice,
      zones: currentZones,
      tickets: heldTickets,
      previousStreak: prevStreak,
    })

    // Settle all Multi-Asset Parlay tickets held into round close
    const parlayOutcomes = heldParlays.map((ticket) =>
      settleMultiAssetParlay({
        ticket,
        closePrices: closePricesSnapshot,
      }),
    )
    const parlayTotalStake = round2(parlayOutcomes.reduce((s, o) => s + o.ticket.stake, 0))
    const parlayTotalPayout = round2(parlayOutcomes.reduce((s, o) => s + o.payout, 0))
    const parlayTotalPnl = round2(parlayTotalPayout - parlayTotalStake)
    const parlayMaxWin = parlayOutcomes.reduce(
      (best, item) => (item.outcome === 'win' && item.effectiveMultiplier > best.mult
        ? { mult: item.effectiveMultiplier, payout: item.payout, legs: item.ticket.legs.length, boost: item.ticket.boostPct }
        : best),
      { mult: 0, payout: 0, legs: 0, boost: 0 },
    )

    if (parlayOutcomes.length > 0) {
      if (parlayTotalPayout > 0) {
        creditReturn(parlayTotalPayout, GAME_SLUG, {
          roundId: currentRoundId,
          windowId: currentWindowId,
          parlayCount: parlayOutcomes.length,
          multiplier: parlayTotalStake > 0 ? round2(parlayTotalPayout / parlayTotalStake) : 0,
        })
      }
      const parlayBetResults: BetResult[] = parlayOutcomes.map((o) => ({
        id: `pulse-parlay-${o.ticket.id}-${now}`,
        game: GAME_SLUG,
        stake: o.ticket.stake,
        payout: o.payout,
        net: o.pnl,
        multiplier: o.effectiveMultiplier,
        won: o.outcome === 'win',
        createdAt: now,
        meta: {
          parlay: true,
          windowId: currentWindowId,
          legs: o.legOutcomes.map((l) => `${l.leg.assetId}:${l.leg.side}:${l.outcome}`),
        },
      }))
      setResults((prev) => [...parlayBetResults, ...prev].slice(0, 14))
    }

    // Heartbeat buzzer ring on market expiry
    playSound('bankerRing', {
      volumeScale: heldTickets.length > 0 || heldParlays.length > 0 ? 0.92 : 0.35,
    })

    if (heldParlays.length > 0 && heldTickets.length === 0) {
      if (parlayTotalPnl > 0) {
        triggerHaptic('win')
        const bigWinThreshold = getBigWinThreshold('pulse-markets')
        if (parlayMaxWin.mult >= bigWinThreshold || parlayMaxWin.mult >= 4) {
          playSound('bigwin')
          playSound('slotCoinShower', { volumeScale: 0.78 })
          setBigWin({
            amount: parlayMaxWin.payout,
            multiplier: parlayMaxWin.mult,
            hitContext: `${parlayMaxWin.legs}-LEG MULTI-ASSET PARLAY · +${parlayMaxWin.boost}% BOOST`,
            hitSubdetail: `Round #${currentRoundId} · ${PULSE_WINDOW_MAP[currentWindowId].label} Clean Sweep`,
            roundKey: `pm-parlay-r${currentRoundId}-${now}`,
          })
        } else {
          playSound('win')
        }
        burstRef.current = {
          startedAt: performance.now(),
          tone: 'lightning',
          headline: `PARLAY CASHED · ${formatMultiplier(parlayMaxWin.mult)}`,
          subline: `+${formatCredits(parlayTotalPnl)} across ${parlayMaxWin.legs} legs`,
        }
        showBanner(
          'gold',
          `MULTI-ASSET PARLAY WON! +${formatCredits(parlayTotalPnl)}`,
          `Hit ${parlayOutcomes.filter((o) => o.outcome === 'win').length}/${parlayOutcomes.length} parlay slip(s) at ${formatMultiplier(parlayMaxWin.mult)}`,
          4200,
        )
      } else if (parlayTotalPnl === 0 && parlayTotalPayout > 0) {
        playSound('click')
        showBanner('slate', 'PARLAY PUSH · STAKE RETURNED', `${formatCredits(parlayTotalPayout)} refunded`)
      } else {
        playSound('lose')
        burstRef.current = {
          startedAt: performance.now(),
          tone: 'loss',
          headline: 'PARLAY MISSED AT BUZZER',
          subline: `${formatCredits(parlayTotalPnl)} · Next round ready`,
        }
        showBanner('rose', 'MULTI-ASSET PARLAY MISSED', `${formatCredits(parlayTotalPnl)} net on Round #${currentRoundId}`)
      }
    } else if (heldParlays.length > 0 && parlayTotalPnl > 0 && parlayMaxWin.mult >= 4) {
      playSound('slotCoinShower', { volumeScale: 0.72 })
      showBanner(
        'gold',
        `PARLAY + MARKET COMBO! +${formatCredits(round2(settlement.totalPnl + parlayTotalPnl))}`,
        `${parlayMaxWin.legs}-Leg Parlay cashed ${formatMultiplier(parlayMaxWin.mult)} (+${formatCredits(parlayTotalPnl)})`,
        4400,
      )
    }

    if (heldTickets.length > 0) {
      creditReturn(settlement.totalPayout, GAME_SLUG, {
        roundId: currentRoundId,
        assetId: currentAssetId,
        windowId: currentWindowId,
        winningSide: settlement.winningSide,
        multiplier: settlement.effectiveRoundMultiplier,
        lightningMultiplier: settlement.hitLightningZone?.multiplier ?? 1,
        streak: settlement.nextStreak,
      })

      winStreakRef.current = settlement.nextStreak
      setWinStreak(settlement.nextStreak)

      const hitLightningBoost = settlement.ticketOutcomes.some(
        (o) => o.outcome === 'win' && o.lightningMultiplier > 1,
      )
      const hitSideBetWin = settlement.ticketOutcomes.some(
        (o) =>
          o.outcome === 'win' &&
          (o.ticket.kind === 'BULLSEYE' || o.ticket.kind === 'BREAKOUT'),
      )

      const deltaText = formatSignedDeltaPct(settlement.deltaPct)
      const spec = LIVE_ASSET_MAP[currentAssetId]

      if (settlement.totalPnl > 0) {
        triggerHaptic('win')
        if (hitLightningBoost) {
          playSound('thunder', { volumeScale: 0.9 })
          playSound('slotCoinShower', { volumeScale: 0.8 })
        }
        const bigWinThreshold = getBigWinThreshold('pulse-markets')
        const qualifiesBigWin =
          settlement.effectiveRoundMultiplier >= bigWinThreshold ||
          (settlement.effectiveRoundMultiplier >= 2.8 &&
            (hitLightningBoost || hitSideBetWin || settlement.appliedParlay.bonusPct >= 25))

        if (qualifiesBigWin) {
          playSound('bigwin')
          const parts: string[] = [
            `${spec.shortLabel} ${settlement.winningSide === 'YES' ? 'YES ↑' : settlement.winningSide === 'NO' ? 'NO ↓' : 'TIE'}`,
          ]
          if (hitLightningBoost && settlement.hitLightningZone) {
            parts.push(`⚡ ${settlement.hitLightningZone.multiplier}× LIGHTNING`)
          }
          if (hitSideBetWin) {
            parts.push(settlement.bullseyeHit ? '🎯 BULLSEYE PIN' : '🚀 BREAKOUT SURGE')
          }
          if (settlement.appliedParlay.bonusPct > 0) {
            parts.push(`🔥 ${settlement.nextStreak}W +${settlement.appliedParlay.bonusPct}%`)
          }
          setBigWin({
            amount: settlement.totalPayout,
            multiplier: settlement.effectiveRoundMultiplier,
            hitContext: parts.join(' · '),
            hitSubdetail: `Strike ${formatQuoteValue(strike, spec.decimals)} → Close ${formatQuoteValue(closePrice, spec.decimals)} (${deltaText})`,
            roundKey: `pm-r${currentRoundId}-${now}`,
          })
        } else {
          playSound('win')
        }

        burstRef.current = {
          startedAt: performance.now(),
          tone: hitLightningBoost ? 'lightning' : 'win',
          headline: hitLightningBoost && settlement.hitLightningZone
            ? `⚡ ${settlement.hitLightningZone.multiplier}× LIGHTNING HIT · ${formatMultiplier(settlement.effectiveRoundMultiplier)}`
            : `${settlement.winningSide} ${settlement.winningSide === 'YES' ? '↑' : '↓'} WINS · ${formatMultiplier(settlement.effectiveRoundMultiplier)}`,
          subline: `+${formatCredits(settlement.totalPnl)}${settlement.appliedParlay.bonusPct > 0 ? ` · 🔥 +${settlement.appliedParlay.bonusPct}% PARLAY` : ''}`,
        }

        showBanner(
          hitLightningBoost ? 'gold' : 'emerald',
          hitLightningBoost && settlement.hitLightningZone
            ? `⚡ ${settlement.hitLightningZone.multiplier}× LIGHTNING BOOST! +${formatCredits(settlement.totalPnl)}`
            : `MARKET WON! +${formatCredits(settlement.totalPnl)} (${formatMultiplier(settlement.effectiveRoundMultiplier)})`,
          `Closed ${formatQuoteValue(closePrice, spec.decimals)} (${deltaText}) vs Strike ${formatQuoteValue(strike, spec.decimals)}`,
          4200,
        )

        // Stage Double-Or-Nothing Rollover if armed
        if (rolloverEnabledRef.current) {
          const winningBinary = settlement.ticketOutcomes.find(
            (o) =>
              o.outcome === 'win' && (o.ticket.kind === 'YES' || o.ticket.kind === 'NO'),
          )
          const nextSide: PulseBinarySide =
            winningBinary && (winningBinary.ticket.kind === 'YES' || winningBinary.ticket.kind === 'NO')
              ? winningBinary.ticket.kind
              : lastBinarySideRef.current
          pendingRolloverRef.current = {
            side: nextSide,
            amount: settlement.totalPayout,
          }
        }
      } else if (settlement.totalPnl === 0 && settlement.totalPayout > 0) {
        playSound('click')
        burstRef.current = {
          startedAt: performance.now(),
          tone: 'push',
          headline: 'EXACT STRIKE TIE · PUSH',
          subline: `${formatCredits(settlement.totalPayout)} returned`,
        }
        showBanner(
          'slate',
          'EXACT STRIKE TIE · 1.00× PUSH',
          `Closed right on ${formatQuoteValue(strike, spec.decimals)} · Stake returned`,
        )
      } else {
        playSound('lose')
        pendingRolloverRef.current = null
        burstRef.current = {
          startedAt: performance.now(),
          tone: 'loss',
          headline: `${settlement.winningSide === 'YES' ? 'YES ↑' : 'NO ↓'} SETTLED`,
          subline: `${formatCredits(settlement.totalPnl)} · Streak Reset`,
        }
        showBanner(
          'rose',
          `BUZZER SETTLED ${settlement.winningSide} (${deltaText})`,
          `${formatCredits(settlement.totalPnl)} net · Fresh market opening now`,
        )
      }

      const betResult: BetResult = {
        id: `pulse-r${currentRoundId}-${now}`,
        game: GAME_SLUG,
        stake: settlement.totalStake,
        payout: settlement.totalPayout,
        net: settlement.totalPnl,
        multiplier: settlement.effectiveRoundMultiplier,
        won: settlement.totalPnl > 0,
        createdAt: now,
        meta: {
          assetId: currentAssetId,
          windowId: currentWindowId,
          winningSide: settlement.winningSide,
          deltaPct: settlement.deltaPct,
          lightningMultiplier: settlement.hitLightningZone?.multiplier ?? 1,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 14))
    } else {
      burstRef.current = {
        startedAt: performance.now(),
        tone: settlement.hitLightningZone ? 'lightning' : 'push',
        headline:
          settlement.winningSide === 'TIE'
            ? 'MARKET TIE'
            : `${settlement.winningSide} ${settlement.winningSide === 'YES' ? '↑' : '↓'} WINS`,
        subline: settlement.hitLightningZone
          ? `⚡ ${settlement.hitLightningZone.multiplier}× ${settlement.hitLightningZone.side} ZONE · ${formatSignedDeltaPct(settlement.deltaPct)}`
          : formatSignedDeltaPct(settlement.deltaPct),
      }
    }

    const summary: SettledMarketSummary = {
      id: `settled-${currentRoundId}-${now}`,
      roundId: currentRoundId,
      assetId: currentAssetId,
      windowId: currentWindowId,
      strikePrice: strike,
      closePrice,
      deltaPct: settlement.deltaPct,
      winningSide: settlement.winningSide,
      lightningMultiplier: settlement.hitLightningZone?.multiplier ?? 1,
      bullseyeHit: settlement.bullseyeHit,
      breakoutHit: settlement.breakoutHit,
      playerStaked: round2(settlement.totalStake + parlayTotalStake),
      playerPayout: round2(settlement.totalPayout + parlayTotalPayout),
      playerPnl: round2(settlement.totalPnl + parlayTotalPnl),
      effectiveMult:
        settlement.totalStake + parlayTotalStake > 0
          ? round2((settlement.totalPayout + parlayTotalPayout) / (settlement.totalStake + parlayTotalStake))
          : 0,
      createdAt: now,
    }
    setSettledHistory((prev) => [summary, ...prev].slice(0, HISTORY_LIMIT))
    ticketsRef.current = []
    parlaysRef.current = []
    setActiveTickets([])
    setActiveParlays([])
  }, [creditReturn, showBanner])

  // 250ms Round Clock, Multi-Asset Parlay Hybrid Stepper & Crowd Tape Pulse
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now()
      const phase = roundPhaseRef.current
      const spec = PULSE_WINDOW_MAP[windowIdRef.current]

      if (phase === 'settled') {
        const leftMs = settleEndsAtRef.current - now
        if (leftMs <= 0) {
          const nextAnchor =
            displayPriceRef.current > 0
              ? displayPriceRef.current
              : realAnchorPriceRef.current > 0
                ? realAnchorPriceRef.current
                : LIVE_ASSET_MAP[assetIdRef.current].fallbackBasePrice
          startFreshRound({
            nextRoundId: roundIdRef.current + 1,
            targetAssetId: assetIdRef.current,
            targetWindowId: windowIdRef.current,
            anchorPrice: nextAnchor,
            consumeRollover: true,
          })
        } else {
          setCooldownSec(Math.max(1, Math.ceil(leftMs / 1000)))
        }
        return
      }

      const msLeft = roundEndsAtRef.current - now
      const secLeft = Math.max(0, msLeft / 1000)
      const elapsedSec = Math.min(spec.durationSec, Math.max(0, (now - roundStartedAtRef.current) / 1000))
      tickSeqRef.current += 1

      // Primary asset price is driven cliff-free by useLiveHybridMarketFeed;
      // step the other 5 assets through the same unified stepLiveHybridTick for Parlay quotes
      const latestPrice = displayPriceRef.current
      assetPricesRef.current[assetIdRef.current] = latestPrice
      const nextQuotes = createInitialMultiAssetMap()
      for (const item of LIVE_ASSETS) {
        if (item.id === assetIdRef.current) {
          nextQuotes[item.id] = {
            price: latestPrice,
            strike: strikePriceRef.current,
          }
          continue
        }
        const anchor = assetAnchorsRef.current[item.id]
        const prevState = assetHybridStatesRef.current[item.id]
        const stepped = stepLiveHybridTick({
          state: prevState,
          realAnchorPrice: anchor,
          assetId: item.id,
          seedScope: 'pulse-parlay-hybrid',
        })
        assetHybridStatesRef.current[item.id] = stepped.nextState
        assetPricesRef.current[item.id] = stepped.nextPrice
        nextQuotes[item.id] = {
          price: stepped.nextPrice,
          strike: assetStrikesRef.current[item.id],
        }
      }
      setMultiAssetQuotes(nextQuotes)

      const lockoutSec = spec.lockoutSec

      // Final urgency audio countdown (10s for 30s/1m/5m, 5s for 10s Flash)
      const heartbeatStart = Math.min(10, Math.max(5, Math.floor(spec.durationSec * 0.5)))
      if (secLeft > 0 && secLeft <= heartbeatStart) {
        const ceilSec = Math.ceil(secLeft)
        if (ceilSec !== lastHeartbeatSecRef.current && ceilSec >= 1 && ceilSec <= heartbeatStart) {
          lastHeartbeatSecRef.current = ceilSec
          const hasTickets = ticketsRef.current.length > 0 || parlaysRef.current.length > 0
          playSound('tick', {
            rate: 0.96 + (heartbeatStart - ceilSec) * 0.045,
            volumeScale: hasTickets ? (ceilSec <= lockoutSec ? 0.9 : 0.58) : ceilSec <= lockoutSec ? 0.42 : 0.24,
          })
        }
      }

      // Transition to final lockout or 00:00 buzzer settlement
      if (msLeft <= 0) {
        executeRoundSettlement()
        return
      }

      if (secLeft <= lockoutSec && phase === 'open') {
        roundPhaseRef.current = 'locked'
        setRoundPhase('locked')
      }
      setRemainingSec(secLeft)

      // Deterministic crowd whale tape injection (~38% chance per 250ms tick -> ~1.5 orders/sec)
      if (nextFloat(`pulse:tape-gate:${roundIdRef.current}:${tickSeqRef.current}:${Math.floor(elapsedSec * 4)}`) < 0.36) {
        crowdSeqRef.current += 1
        const livePricing = computeBinaryPricing({
          currentPrice: latestPrice,
          strikePrice: strikePriceRef.current,
          remainingSec: secLeft,
          durationSec: spec.durationSec,
          assetId: assetIdRef.current,
          oddsMode: oddsModeRef.current,
        })
        const order = generateCrowdOrder({
          roundId: roundIdRef.current,
          orderSeq: crowdSeqRef.current,
          pricing: livePricing,
          sideBets: computeSideBetQuotes(oddsModeRef.current),
          nowMs: now,
        })
        setCrowdTape((prev) => [order, ...prev].slice(0, CROWD_TAPE_LIMIT))
      }
    }, MICRO_TICK_INTERVAL_MS)

    return () => window.clearInterval(timer)
  }, [executeRoundSettlement, startFreshRound])

  // Clean up status banner timer on unmount
  useEffect(() => {
    return () => {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current)
      }
    }
  }, [])

  // Derived live pricing, liquidity pool, and zone status
  const pricing = useMemo(
    () =>
      computeBinaryPricing({
        currentPrice: displayPrice,
        strikePrice,
        remainingSec,
        durationSec: windowSpec.durationSec,
        assetId,
        oddsMode,
      }),
    [displayPrice, strikePrice, remainingSec, windowSpec.durationSec, assetId, oddsMode],
  )

  const activeLightningZone = useMemo(
    () => findHitLightningZone(displayPrice, strikePrice, zones),
    [displayPrice, strikePrice, zones],
  )

  const streakState = useMemo(() => getStreakParlayBonus(winStreak), [winStreak])
  const nextWinStreakPreview = useMemo(
    () => getStreakParlayBonus(winStreak + 1),
    [winStreak],
  )

  const playerYesGc = useMemo(
    () =>
      activeTickets
        .filter((t) => t.kind === 'YES')
        .reduce((sum, t) => sum + t.stake, 0),
    [activeTickets],
  )
  const playerNoGc = useMemo(
    () =>
      activeTickets
        .filter((t) => t.kind === 'NO')
        .reduce((sum, t) => sum + t.stake, 0),
    [activeTickets],
  )

  const crowdPool = useMemo(
    () =>
      computeCrowdPoolSnapshot({
        pYes: pricing.pYes,
        roundId,
        elapsedSec: Math.max(0, windowSpec.durationSec - remainingSec),
        playerYesGc,
        playerNoGc,
      }),
    [pricing.pYes, roundId, windowSpec.durationSec, remainingSec, playerYesGc, playerNoGc],
  )

  const parsedStake = useMemo(() => {
    const num = Number(stakeInput)
    if (!Number.isFinite(num) || num <= 0) return 0
    return round2(num)
  }, [stakeInput])

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])

  const isInBullseyeNow = Math.abs(pricing.deltaPct) <= BULLSEYE_BAND_PCT
  const isInBreakoutNow = Math.abs(pricing.deltaPct) >= BREAKOUT_BAND_PCT
  const canBuy =
    roundPhase === 'open' &&
    remainingSec > windowSpec.lockoutSec &&
    parsedStake >= 1 &&
    parsedStake <= balance

  // Live Multi-Pulse Parlay Slip Quote (2-4 legs, strict EV clamp, capped cleanly)
  const parlayQuote = useMemo(() => {
    const rawQuote = computeMultiAssetParlayQuote({
      legs: parlaySelections.map((sel) => ({
        assetId: sel.assetId,
        side: sel.side,
        currentPrice: multiAssetQuotes[sel.assetId]?.price ?? LIVE_ASSET_MAP[sel.assetId].fallbackBasePrice,
        strikePrice: multiAssetQuotes[sel.assetId]?.strike ?? LIVE_ASSET_MAP[sel.assetId].fallbackBasePrice,
      })),
      remainingSec,
      durationSec: windowSpec.durationSec,
      oddsMode,
    })
    const cappedCombined = rawQuote.valid
      ? round2(Math.min(MULTI_PULSE_MAX_COMBINED_MULT, rawQuote.combinedMultiplier))
      : rawQuote.combinedMultiplier
    return {
      ...rawQuote,
      combinedMultiplier: cappedCombined,
    }
  }, [parlaySelections, multiAssetQuotes, remainingSec, windowSpec.durationSec, oddsMode])

  const applyClassicMultiPulsePreset = useCallback(() => {
    playSound('chip', { volumeScale: 0.5 })
    setParlaySelections([
      { assetId: 'BTC', side: 'YES' },
      { assetId: 'ETH', side: 'YES' },
      { assetId: 'GOLD', side: 'NO' },
    ])
    setMultiPulseMode(true)
  }, [])

  const toggleParlayLeg = useCallback((targetAsset: LiveAssetId, side: PulseBinarySide) => {
    playSound('click')
    setParlaySelections((current) => {
      const existingIdx = current.findIndex((item) => item.assetId === targetAsset)
      if (existingIdx >= 0) {
        if (current[existingIdx].side === side) {
          return current.filter((item) => item.assetId !== targetAsset)
        }
        return current.map((item, idx) => (idx === existingIdx ? { ...item, side } : item))
      }
      if (current.length >= PARLAY_MAX_LEGS) {
        return [...current.slice(1), { assetId: targetAsset, side }]
      }
      return [...current, { assetId: targetAsset, side }]
    })
  }, [])

  const applyMomentumParlayPreset = useCallback(() => {
    playSound('chip', { volumeScale: 0.5 })
    const scored = LIVE_ASSETS.map((meta) => {
      const q = multiAssetQuotes[meta.id]
      const delta = q && q.strike > 0 ? (q.price - q.strike) / q.strike : 0
      return {
        assetId: meta.id,
        side: (delta >= 0 ? 'YES' : 'NO') as PulseBinarySide,
        strength: Math.abs(delta),
      }
    }).sort((a, b) => b.strength - a.strength)
    setParlaySelections(
      scored.slice(0, 3).map(({ assetId: aId, side }) => ({ assetId: aId, side })),
    )
  }, [multiAssetQuotes])

  const handlePlaceParlay = useCallback(() => {
    const spec = PULSE_WINDOW_MAP[windowIdRef.current]
    if (roundPhaseRef.current !== 'open') {
      playSound('lose', { volumeScale: 0.35 })
      showBanner(
        'slate',
        'ORDERBOOK LOCKED',
        `Final ${spec.lockoutSec}-second buzzer lock — next round opens in moments`,
        2200,
      )
      return
    }
    if (!parlayQuote.valid) {
      playSound('click')
      showBanner(
        'slate',
        'SELECT 2–4 PARLAY LEGS',
        `Pick between ${PARLAY_MIN_LEGS} and ${PARLAY_MAX_LEGS} assets to lock a Multi-Asset Parlay`,
        2200,
      )
      return
    }
    const stake = round2(Number(stakeInput))
    const liveBalance = useWalletStore.getState().balance
    if (!Number.isFinite(stake) || stake < 1 || stake > liveBalance) {
      playSound('lose', { volumeScale: 0.35 })
      showBanner(
        'rose',
        'INSUFFICIENT VIRTUAL GC',
        `Enter between 1 GC and ${formatCredits(liveBalance)}`,
        2400,
      )
      return
    }
    if (!placeStake(stake, GAME_SLUG)) return

    const now = Date.now()
    const receipt = nextRoll('pulse-markets:parlay')
    const newParlay: MultiAssetParlayTicket = {
      id: `pm-parlay-${roundIdRef.current}-${receipt.nonce}`,
      roundId: roundIdRef.current,
      windowId: windowIdRef.current,
      stake,
      legs: parlayQuote.legs,
      baseMultiplier: parlayQuote.baseMultiplier,
      boostPct: parlayQuote.boostPct,
      combinedMultiplier: parlayQuote.combinedMultiplier,
      createdAt: now,
    }
    const nextParlays = [newParlay, ...parlaysRef.current]
    parlaysRef.current = nextParlays
    setActiveParlays(nextParlays)
    triggerHaptic('spinKick')
    playSound('chip', { rate: 1.18 })
    showBanner(
      'gold',
      `PARLAY LOCKED · ${newParlay.legs.length}-LEG ${formatMultiplier(newParlay.combinedMultiplier)}`,
      `${formatCredits(stake)} staked (+${newParlay.boostPct}% Boost) · Pays ${formatCredits(round2(stake * newParlay.combinedMultiplier))}`,
      3000,
    )
    setCrowdTape((prev) =>
      [
        {
          id: `you-parlay-${newParlay.id}`,
          handle: '@You',
          side: 'BREAKOUT' as PulseTicketKind,
          stakeGc: stake,
          priceCents: null,
          multiplier: newParlay.combinedMultiplier,
          isWhale: stake >= 250,
          createdAt: now,
        },
        ...prev,
      ].slice(0, CROWD_TAPE_LIMIT),
    )
  }, [parlayQuote, placeStake, showBanner, stakeInput])

  // Buy YES / NO / BULLSEYE / BREAKOUT ticket
  const handleBuyTicket = useCallback(
    (kind: PulseTicketKind) => {
      const specLock = PULSE_WINDOW_MAP[windowIdRef.current].lockoutSec
      if (roundPhaseRef.current !== 'open') {
        playSound('lose', { volumeScale: 0.35 })
        showBanner(
          'slate',
          'ORDERBOOK LOCKED',
          `Final ${specLock}-second buzzer lock — next round opens in moments`,
          2200,
        )
        return
      }

      const stake = round2(Number(stakeInput))
      const liveBalance = useWalletStore.getState().balance
      if (!Number.isFinite(stake) || stake < 1 || stake > liveBalance) {
        playSound('lose', { volumeScale: 0.35 })
        showBanner(
          'rose',
          'INSUFFICIENT VIRTUAL GC',
          `Enter between 1 GC and ${formatCredits(liveBalance)}`,
          2400,
        )
        return
      }

      if (!placeStake(stake, GAME_SLUG)) return

      const now = Date.now()
      const spec = PULSE_WINDOW_MAP[windowIdRef.current]
      const secLeft = Math.max(0, (roundEndsAtRef.current - now) / 1000)
      const elapsedSec = Math.min(spec.durationSec, Math.max(0, (now - roundStartedAtRef.current) / 1000))
      const livePrice = displayPriceRef.current
      const livePricing = computeBinaryPricing({
        currentPrice: livePrice,
        strikePrice: strikePriceRef.current,
        remainingSec: secLeft,
        durationSec: spec.durationSec,
        assetId: assetIdRef.current,
        oddsMode: oddsModeRef.current,
      })
      const liveSideBets = computeSideBetQuotes(oddsModeRef.current)
      const receipt = nextRoll('pulse-markets')

      let entryProb: number | null = null
      let entryCents: number | null = null
      let entryMultiplier: number

      if (kind === 'YES') {
        entryProb = livePricing.pYes
        entryCents = livePricing.yesCents
        entryMultiplier = livePricing.yesMultiplier
        lastBinarySideRef.current = 'YES'
      } else if (kind === 'NO') {
        entryProb = livePricing.pNo
        entryCents = livePricing.noCents
        entryMultiplier = livePricing.noMultiplier
        lastBinarySideRef.current = 'NO'
      } else if (kind === 'BULLSEYE') {
        entryMultiplier = liveSideBets.bullseyeMultiplier
      } else {
        entryMultiplier = liveSideBets.breakoutMultiplier
      }

      const ticket: PulseTicket = {
        id: `pm-${roundIdRef.current}-${receipt.nonce}`,
        roundId: roundIdRef.current,
        assetId: assetIdRef.current,
        kind,
        stake,
        entryPrice: livePrice,
        entryProb,
        entryCents,
        entryMultiplier,
        createdAt: now,
        elapsedSec,
      }

      const nextList = [ticket, ...ticketsRef.current]
      ticketsRef.current = nextList
      setActiveTickets(nextList)

      triggerHaptic('spinKick')
      playSound('chip', { rate: kind === 'YES' ? 1.06 : kind === 'NO' ? 0.96 : 1.15 })

      // Also echo player's own order onto the live crowd tape!
      setCrowdTape((prev) =>
        [
          {
            id: `you-${ticket.id}`,
            handle: '@You',
            side: kind,
            stakeGc: stake,
            priceCents: entryCents,
            multiplier: entryMultiplier,
            isWhale: stake >= 500,
            createdAt: now,
          },
          ...prev,
        ].slice(0, CROWD_TAPE_LIMIT),
      )
    },
    [placeStake, showBanner, stakeInput],
  )

  // Early Cash-Out of a single binary YES/NO ticket
  const handleCashOutTicket = useCallback(
    (ticketId: string) => {
      if (roundPhaseRef.current !== 'open') return
      const target = ticketsRef.current.find((t) => t.id === ticketId)
      if (!target || (target.kind !== 'YES' && target.kind !== 'NO')) return

      const now = Date.now()
      const spec = PULSE_WINDOW_MAP[windowIdRef.current]
      const secLeft = Math.max(0, (roundEndsAtRef.current - now) / 1000)
      const livePricing = computeBinaryPricing({
        currentPrice: displayPriceRef.current,
        strikePrice: strikePriceRef.current,
        remainingSec: secLeft,
        durationSec: spec.durationSec,
        assetId: assetIdRef.current,
        oddsMode: oddsModeRef.current,
      })

      const quote = computeEarlyCashOut({
        ticket: target,
        pricing: livePricing,
        remainingSec: secLeft,
        lockoutSec: spec.lockoutSec,
      })
      if (!quote.canCashOut) return

      const remainingList = ticketsRef.current.filter((t) => t.id !== ticketId)
      ticketsRef.current = remainingList
      setActiveTickets(remainingList)

      creditReturn(quote.cashOutValue, GAME_SLUG, {
        roundId: target.roundId,
        assetId: target.assetId,
        kind: target.kind,
        earlyCashOut: true,
        multiplier: quote.effectiveMultiplier,
      })

      if (quote.pnl > 0) {
        triggerHaptic('win')
        playSound('cashout')
        if (quote.effectiveMultiplier >= 1.8) {
          playSound('slotCoinShower', { volumeScale: 0.65 })
        }
        if (quote.effectiveMultiplier >= 3.0) {
          const meta = LIVE_ASSET_MAP[target.assetId]
          setBigWin({
            amount: quote.cashOutValue,
            multiplier: quote.effectiveMultiplier,
            hitContext: `EARLY CASH-OUT · ${target.kind} ${target.entryCents ?? 50}¢ → ${quote.currentCents}¢`,
            hitSubdetail: `${meta.shortLabel} · +${quote.roiPct.toFixed(1)}% Mark-to-Market Lock`,
            roundKey: `pm-co-${target.id}`,
          })
        }
      } else {
        triggerHaptic('cashout')
        playSound('click')
      }

      burstRef.current = {
        startedAt: performance.now(),
        tone: quote.pnl >= 0 ? 'cashout' : 'push',
        headline: `CASHED OUT ${target.kind} @ ${quote.currentCents}¢`,
        subline: `${quote.pnl >= 0 ? '+' : ''}${formatCredits(quote.pnl)} (${quote.roiPct >= 0 ? '+' : ''}${quote.roiPct.toFixed(1)}%)`,
      }

      showBanner(
        quote.pnl >= 0 ? 'emerald' : 'slate',
        `CASHED OUT ${target.kind} FOR ${formatCredits(quote.cashOutValue)}`,
        `Bought @ ${target.entryCents ?? 50}¢ → Sold @ ${quote.currentCents}¢ (${quote.roiPct >= 0 ? '+' : ''}${quote.roiPct.toFixed(1)}%)`,
        3200,
      )

      setResults((prev) =>
        [
          {
            id: `co-${target.id}`,
            game: GAME_SLUG,
            stake: target.stake,
            payout: quote.cashOutValue,
            net: quote.pnl,
            multiplier: quote.effectiveMultiplier,
            won: quote.pnl > 0,
            createdAt: now,
            meta: {
              assetId: target.assetId,
              kind: target.kind,
              earlyCashOut: true,
            },
          },
          ...prev,
        ].slice(0, 14),
      )
    },
    [creditReturn, showBanner],
  )

  const handleCashOutAll = useCallback(() => {
    if (roundPhaseRef.current !== 'open') return
    const binaryTickets = ticketsRef.current.filter(
      (t) => t.kind === 'YES' || t.kind === 'NO',
    )
    if (binaryTickets.length === 0) return

    const now = Date.now()
    const spec = PULSE_WINDOW_MAP[windowIdRef.current]
    const secLeft = Math.max(0, (roundEndsAtRef.current - now) / 1000)
    if (secLeft <= spec.lockoutSec) return

    const livePricing = computeBinaryPricing({
      currentPrice: displayPriceRef.current,
      strikePrice: strikePriceRef.current,
      remainingSec: secLeft,
      durationSec: spec.durationSec,
      assetId: assetIdRef.current,
      oddsMode: oddsModeRef.current,
    })

    let totalOut = 0
    let totalStake = 0
    for (const t of binaryTickets) {
      const q = computeEarlyCashOut({
        ticket: t,
        pricing: livePricing,
        remainingSec: secLeft,
        lockoutSec: spec.lockoutSec,
      })
      if (q.canCashOut) {
        totalOut = round2(totalOut + q.cashOutValue)
        totalStake = round2(totalStake + t.stake)
      }
    }
    if (totalOut <= 0) return

    const remainingList = ticketsRef.current.filter(
      (t) => t.kind !== 'YES' && t.kind !== 'NO',
    )
    ticketsRef.current = remainingList
    setActiveTickets(remainingList)

    const pnl = round2(totalOut - totalStake)
    const mult = totalStake > 0 ? round2(totalOut / totalStake) : 0
    creditReturn(totalOut, GAME_SLUG, {
      roundId: roundIdRef.current,
      earlyCashOut: true,
      batchCount: binaryTickets.length,
      multiplier: mult,
    })

    playSound(pnl >= 0 ? 'cashout' : 'click')
    burstRef.current = {
      startedAt: performance.now(),
      tone: pnl >= 0 ? 'cashout' : 'push',
      headline: `CASHED OUT ${binaryTickets.length} TICKETS`,
      subline: `${pnl >= 0 ? '+' : ''}${formatCredits(pnl)}`,
    }
    showBanner(
      pnl >= 0 ? 'emerald' : 'slate',
      `BATCH CASH-OUT · ${formatCredits(totalOut)}`,
      `Closed ${binaryTickets.length} binary tickets (${pnl >= 0 ? '+' : ''}${formatCredits(pnl)})`,
      3200,
    )
  }, [creditReturn, showBanner])

  // Switch Asset / Prediction Window (blocked cleanly while tickets/parlays are open)
  const handleSelectAsset = useCallback(
    (nextAsset: LiveAssetId) => {
      if (nextAsset === assetIdRef.current) return
      if (ticketsRef.current.length > 0 || parlaysRef.current.length > 0) {
        playSound('click')
        showBanner(
          'slate',
          'ACTIVE TICKETS OPEN',
          'Cash out early or wait for the 00:00 buzzer before switching assets',
          2400,
        )
        return
      }
      playSound('click')
      const meta = LIVE_ASSET_MAP[nextAsset]
      realAnchorPriceRef.current = meta.fallbackBasePrice
      pendingRolloverRef.current = null
      assetIdRef.current = nextAsset
      setAssetId(nextAsset)
      startFreshRound({
        nextRoundId: roundIdRef.current + 1,
        targetAssetId: nextAsset,
        targetWindowId: windowIdRef.current,
        anchorPrice: meta.fallbackBasePrice,
      })
    },
    [showBanner, startFreshRound],
  )

  const handleSelectWindow = useCallback(
    (nextWindow: PulseWindowId) => {
      if (nextWindow === windowIdRef.current) return
      if (ticketsRef.current.length > 0 || parlaysRef.current.length > 0) {
        playSound('click')
        showBanner(
          'slate',
          'ACTIVE TICKETS OPEN',
          'Settle or cash out open tickets before changing market duration',
          2200,
        )
        return
      }
      playSound('click')
      windowIdRef.current = nextWindow
      setWindowId(nextWindow)
      startFreshRound({
        nextRoundId: roundIdRef.current + 1,
        targetAssetId: assetIdRef.current,
        targetWindowId: nextWindow,
        anchorPrice: displayPriceRef.current,
      })
    },
    [showBanner, startFreshRound],
  )

  // Spacebar quick-buy (Space = preferred side, Shift+Space = opposite side)
  useGameSpacebar(
    () => handleBuyTicket(spaceSide),
    roundPhase === 'open' && !bigWin,
    {
      onShiftTrigger: () => handleBuyTicket(spaceSide === 'YES' ? 'NO' : 'YES'),
    },
  )

  // 60FPS High-DPI HTML5 Canvas Renderer
  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = canvasWrapRef.current
    if (!canvas || !wrap) return

    let rafId = 0
    let cssW = Math.max(280, wrap.clientWidth)
    let cssH = Math.max(260, wrap.clientHeight)

    const resize = () => {
      cssW = Math.max(280, wrap.clientWidth)
      cssH = Math.max(260, wrap.clientHeight)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(cssW * dpr)
      canvas.height = Math.round(cssH * dpr)
    }
    resize()

    const ro = new ResizeObserver(resize)
    ro.observe(wrap)

    const draw = (nowPerf: number) => {
      rafId = window.requestAnimationFrame(draw)
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const dpr = canvas.width / Math.max(1, cssW)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const w = cssW
      const h = cssH
      const padLeft = 14
      const padRight = w < 460 ? 74 : 92
      const padTop = 34
      const padBottom = 26
      const chartW = Math.max(100, w - padLeft - padRight)
      const chartH = Math.max(120, h - padTop - padBottom)

      const nowWall = Date.now()
      const spec = PULSE_WINDOW_MAP[windowIdRef.current]
      const meta = LIVE_ASSET_MAP[assetIdRef.current]
      const strike = strikePriceRef.current
      const livePrice = displayPriceRef.current
      const currentZones = zonesRef.current
      const [moonZone, crashZone] = currentZones
      const phase = roundPhaseRef.current
      const secLeft =
        phase === 'settled' ? 0 : Math.max(0, (roundEndsAtRef.current - nowWall) / 1000)
      const elapsedSec =
        phase === 'settled'
          ? spec.durationSec
          : Math.min(spec.durationSec, Math.max(0, (nowWall - roundStartedAtRef.current) / 1000))

      const reduced = reducedMotionRef.current
      const pulse = reduced ? 0.5 : (Math.sin(nowPerf / 260) + 1) / 2
      const fastPulse = reduced ? 0.5 : (Math.sin(nowPerf / 115) + 1) / 2

      // 1. Deep Obsidian-Navy Trading Floor Backdrop
      const bgGrad = ctx.createRadialGradient(w * 0.45, h * 0.15, 20, w * 0.5, h * 0.55, w * 0.85)
      bgGrad.addColorStop(0, '#0d192b')
      bgGrad.addColorStop(0.55, '#070e1a')
      bgGrad.addColorStop(1, '#040811')
      ctx.fillStyle = bgGrad
      ctx.fillRect(0, 0, w, h)

      // Determine visible X-time window (full duration for 30s/1m, smooth 60s rolling horizon for 5m)
      const spanSec = spec.durationSec <= 60 ? spec.durationSec : 60
      let viewStartSec = 0
      let viewEndSec = spanSec
      if (spec.durationSec > 60) {
        if (elapsedSec > 46) {
          viewEndSec = Math.min(spec.durationSec, elapsedSec + 14)
          viewStartSec = Math.max(0, viewEndSec - 60)
        }
      }

      const timeToX = (sec: number) =>
        padLeft + ((sec - viewStartSec) / Math.max(1, viewEndSec - viewStartSec)) * chartW

      // Filter visible price history
      const allPts = priceHistoryRef.current
      const visiblePts = allPts.filter((p) => p.elapsedSec >= viewStartSec - 1)
      if (visiblePts.length === 0) {
        visiblePts.push({ timeMs: nowWall, elapsedSec, price: livePrice })
      }

      // Compute smooth auto-framed Y bounds covering strike, price trajectory & both Lightning Zones
      let targetMin = Math.min(strike, livePrice, crashZone.triggerPrice)
      let targetMax = Math.max(strike, livePrice, moonZone.triggerPrice)
      for (const pt of visiblePts) {
        if (pt.price < targetMin) targetMin = pt.price
        if (pt.price > targetMax) targetMax = pt.price
      }

      const hasBreakoutFocus =
        hoverSideBetRef.current === 'BREAKOUT' ||
        ticketsRef.current.some((t) => t.kind === 'BREAKOUT')
      if (hasBreakoutFocus) {
        targetMin = Math.min(targetMin, strike * (1 - BREAKOUT_BAND_PCT * 1.08))
        targetMax = Math.max(targetMax, strike * (1 + BREAKOUT_BAND_PCT * 1.08))
      }

      const rawSpan = Math.max(strike * 0.0018, targetMax - targetMin)
      const padY = rawSpan * 0.24
      const desiredMin = targetMin - padY
      const desiredMax = targetMax + padY

      if (!yRangeRef.current) {
        yRangeRef.current = { min: desiredMin, max: desiredMax }
      } else {
        const lerp = reduced ? 0.45 : 0.16
        yRangeRef.current.min += (desiredMin - yRangeRef.current.min) * lerp
        yRangeRef.current.max += (desiredMax - yRangeRef.current.max) * lerp
      }

      const yMin = yRangeRef.current.min
      const yMax = Math.max(yMin + strike * 0.0004, yRangeRef.current.max)
      const priceToY = (p: number) =>
        padTop + (1 - (p - yMin) / (yMax - yMin)) * chartH

      const strikeY = priceToY(strike)
      const moonY = priceToY(moonZone.triggerPrice)
      const crashY = priceToY(crashZone.triggerPrice)
      const inMoonNow = livePrice >= moonZone.triggerPrice
      const inCrashNow = livePrice <= crashZone.triggerPrice

      // 2. Subtle Gridlines + Right Price Axis
      ctx.save()
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)'
      ctx.lineWidth = 1
      ctx.setLineDash([3, 5])
      const gridRows = 5
      for (let i = 0; i <= gridRows; i += 1) {
        const gy = padTop + (chartH / gridRows) * i
        ctx.beginPath()
        ctx.moveTo(padLeft, gy)
        ctx.lineTo(padLeft + chartW, gy)
        ctx.stroke()

        const gridPrice = yMax - ((yMax - yMin) / gridRows) * i
        ctx.fillStyle = 'rgba(148, 163, 184, 0.62)'
        ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(formatQuoteValue(gridPrice, meta.decimals), padLeft + chartW + 8, gy)
      }
      ctx.restore()

      // 3. ⚡ MOON LIGHTNING ZONE (Top Neon Gold Band)
      const moonTop = padTop
      const moonBottom = Math.min(padTop + chartH, Math.max(padTop + 14, moonY))
      if (moonBottom > moonTop) {
        ctx.save()
        const moonGrad = ctx.createLinearGradient(0, moonTop, 0, moonBottom)
        moonGrad.addColorStop(
          0,
          inMoonNow
            ? `rgba(250, 204, 21, ${0.32 + pulse * 0.14})`
            : `rgba(245, 196, 81, ${0.15 + pulse * 0.07})`,
        )
        moonGrad.addColorStop(
          1,
          inMoonNow ? 'rgba(245, 158, 11, 0.18)' : 'rgba(245, 158, 11, 0.05)',
        )
        ctx.fillStyle = moonGrad
        ctx.fillRect(padLeft, moonTop, chartW, moonBottom - moonTop)

        ctx.strokeStyle = inMoonNow ? '#fde047' : 'rgba(250, 204, 21, 0.72)'
        ctx.lineWidth = inMoonNow ? 1.8 : 1.2
        ctx.setLineDash([6, 4])
        ctx.beginPath()
        ctx.moveTo(padLeft, moonBottom)
        ctx.lineTo(padLeft + chartW, moonBottom)
        ctx.stroke()
        ctx.setLineDash([])

        // Glowing MOON ZONE pill
        const moonTag = `⚡ MOON ZONE +${(moonZone.thresholdPct * 100).toFixed(2)}% · ${moonZone.multiplier}× BOOST`
        ctx.font = '800 9.5px "JetBrains Mono", ui-monospace, monospace'
        const mtw = ctx.measureText(moonTag).width + 14
        const pillY = Math.max(padTop + 4, moonBottom - 20)
        ctx.fillStyle = inMoonNow ? 'rgba(250, 204, 21, 0.28)' : 'rgba(28, 22, 7, 0.85)'
        ctx.strokeStyle = inMoonNow ? '#fde047' : 'rgba(250, 204, 21, 0.55)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(padLeft + 8, pillY, mtw, 17, 5)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = '#fef08a'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(moonTag, padLeft + 15, pillY + 8.5)
        ctx.restore()
      }

      // 4. ⚡ CRASH LIGHTNING ZONE (Bottom Neon Violet Band)
      const crashTop = Math.max(padTop, Math.min(padTop + chartH - 14, crashY))
      const crashBottom = padTop + chartH
      if (crashBottom > crashTop) {
        ctx.save()
        const crashGrad = ctx.createLinearGradient(0, crashTop, 0, crashBottom)
        crashGrad.addColorStop(
          0,
          inCrashNow ? 'rgba(192, 132, 252, 0.2)' : 'rgba(168, 85, 247, 0.06)',
        )
        crashGrad.addColorStop(
          1,
          inCrashNow
            ? `rgba(192, 132, 252, ${0.34 + pulse * 0.14})`
            : `rgba(168, 85, 247, ${0.18 + pulse * 0.07})`,
        )
        ctx.fillStyle = crashGrad
        ctx.fillRect(padLeft, crashTop, chartW, crashBottom - crashTop)

        ctx.strokeStyle = inCrashNow ? '#e879f9' : 'rgba(192, 132, 252, 0.72)'
        ctx.lineWidth = inCrashNow ? 1.8 : 1.2
        ctx.setLineDash([6, 4])
        ctx.beginPath()
        ctx.moveTo(padLeft, crashTop)
        ctx.lineTo(padLeft + chartW, crashTop)
        ctx.stroke()
        ctx.setLineDash([])

        const crashTag = `⚡ CRASH ZONE -${(crashZone.thresholdPct * 100).toFixed(2)}% · ${crashZone.multiplier}× BOOST`
        ctx.font = '800 9.5px "JetBrains Mono", ui-monospace, monospace'
        const ctw = ctx.measureText(crashTag).width + 14
        const pillY = Math.min(padTop + chartH - 21, crashTop + 4)
        ctx.fillStyle = inCrashNow ? 'rgba(192, 132, 252, 0.30)' : 'rgba(26, 10, 42, 0.86)'
        ctx.strokeStyle = inCrashNow ? '#f0abfc' : 'rgba(192, 132, 252, 0.58)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(padLeft + 8, pillY, ctw, 17, 5)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = '#f5d0fe'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(crashTag, padLeft + 15, pillY + 8.5)
        ctx.restore()
      }

      // 5. Optional Side-Bet Corridor Highlights (Bullseye ±0.03% & Breakout ±0.12%)
      const showBullseye =
        hoverSideBetRef.current === 'BULLSEYE' ||
        ticketsRef.current.some((t) => t.kind === 'BULLSEYE')
      if (showBullseye) {
        const yHi = priceToY(strike * (1 + BULLSEYE_BAND_PCT))
        const yLo = priceToY(strike * (1 - BULLSEYE_BAND_PCT))
        ctx.save()
        ctx.fillStyle = 'rgba(34, 211, 238, 0.14)'
        ctx.fillRect(padLeft, yHi, chartW, Math.max(4, yLo - yHi))
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.72)'
        ctx.lineWidth = 1
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(padLeft, yHi)
        ctx.lineTo(padLeft + chartW, yHi)
        ctx.moveTo(padLeft, yLo)
        ctx.lineTo(padLeft + chartW, yLo)
        ctx.stroke()
        ctx.restore()
      }

      if (hasBreakoutFocus) {
        const yUp = priceToY(strike * (1 + BREAKOUT_BAND_PCT))
        const yDn = priceToY(strike * (1 - BREAKOUT_BAND_PCT))
        ctx.save()
        ctx.strokeStyle = 'rgba(244, 114, 182, 0.78)'
        ctx.lineWidth = 1.2
        ctx.setLineDash([4, 4])
        ctx.beginPath()
        ctx.moveTo(padLeft, yUp)
        ctx.lineTo(padLeft + chartW, yUp)
        ctx.moveTo(padLeft, yDn)
        ctx.lineTo(padLeft + chartW, yDn)
        ctx.stroke()
        ctx.restore()
      }

      // 6. Vertical 00:00 Expiry Finish Wall (when visible in X horizon)
      if (spec.durationSec <= viewEndSec + 0.1) {
        const finishX = timeToX(spec.durationSec)
        ctx.save()
        const urgent = secLeft > 0 && secLeft <= 10
        ctx.strokeStyle = urgent
          ? `rgba(251, 191, 36, ${0.55 + fastPulse * 0.4})`
          : 'rgba(248, 250, 252, 0.25)'
        ctx.lineWidth = urgent ? 2 : 1.2
        ctx.setLineDash([5, 4])
        ctx.beginPath()
        ctx.moveTo(finishX, padTop)
        ctx.lineTo(finishX, padTop + chartH)
        ctx.stroke()
        ctx.restore()

        // Lockout shaded final strip right before finish wall (2s on 10s Flash, 3s on 30s/1m/5m)
        const lockX = timeToX(Math.max(viewStartSec, spec.durationSec - spec.lockoutSec))
        if (finishX > lockX) {
          ctx.save()
          ctx.fillStyle =
            secLeft <= spec.lockoutSec && phase !== 'settled'
              ? `rgba(244, 63, 94, ${0.14 + fastPulse * 0.1})`
              : 'rgba(244, 63, 94, 0.05)'
          ctx.fillRect(lockX, padTop, finishX - lockX, chartH)
          ctx.restore()
        }
      }

      // 7. Glowing Strike Price ("PRICE TO BEAT") Horizontal Dashed White/Gold Line
      ctx.save()
      ctx.strokeStyle = '#fef3c7'
      ctx.lineWidth = 1.6
      ctx.shadowColor = 'rgba(250, 204, 21, 0.65)'
      ctx.shadowBlur = 8
      ctx.setLineDash([8, 5])
      ctx.beginPath()
      ctx.moveTo(padLeft, strikeY)
      ctx.lineTo(padLeft + chartW, strikeY)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.shadowBlur = 0

      // Left STRIKE pill
      const strikeLabel = `PRICE TO BEAT · ${formatQuoteValue(strike, meta.decimals)}`
      ctx.font = '800 9.5px "JetBrains Mono", ui-monospace, monospace'
      const stw = ctx.measureText(strikeLabel).width + 12
      const syClamped = Math.max(padTop + 20, Math.min(padTop + chartH - 20, strikeY))
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.75)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(padLeft + 8, syClamped - 9, stw, 18, 5)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#fef9c3'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(strikeLabel, padLeft + 14, syClamped)
      ctx.restore()

      // 8. Live Price Curve & Strike-Anchored Area Fill
      const pts: { x: number; y: number; price: number }[] = visiblePts.map((p) => ({
        x: Math.max(padLeft, Math.min(padLeft + chartW, timeToX(p.elapsedSec))),
        y: Math.max(padTop + 2, Math.min(padTop + chartH - 2, priceToY(p.price))),
        price: p.price,
      }))
      const liveTipX = Math.max(padLeft, Math.min(padLeft + chartW, timeToX(elapsedSec)))
      const liveTipY = Math.max(padTop + 2, Math.min(padTop + chartH - 2, priceToY(livePrice)))
      const lastRecorded = pts[pts.length - 1]
      if (!lastRecorded || Math.abs(liveTipX - lastRecorded.x) > 0.5 || Math.abs(liveTipY - lastRecorded.y) > 0.5) {
        pts.push({ x: liveTipX, y: liveTipY, price: livePrice })
      }

      const aboveStrike = livePrice >= strike
      const strokeColor = inMoonNow
        ? '#facc15'
        : inCrashNow
          ? '#e879f9'
          : aboveStrike
            ? '#00e701'
            : '#fb7185'

      if (pts.length >= 2) {
        // Fill area between live price curve and Strike line
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(pts[0].x, strikeY)
        for (const p of pts) ctx.lineTo(p.x, p.y)
        ctx.lineTo(pts[pts.length - 1].x, strikeY)
        ctx.closePath()

        const fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + chartH)
        if (aboveStrike) {
          fillGrad.addColorStop(0, inMoonNow ? 'rgba(250, 204, 21, 0.28)' : 'rgba(0, 231, 1, 0.24)')
          fillGrad.addColorStop(1, 'rgba(0, 231, 1, 0.03)')
        } else {
          fillGrad.addColorStop(0, 'rgba(251, 113, 133, 0.03)')
          fillGrad.addColorStop(1, inCrashNow ? 'rgba(232, 121, 249, 0.30)' : 'rgba(251, 113, 133, 0.24)')
        }
        ctx.fillStyle = fillGrad
        ctx.fill()

        // Smooth glowing curve stroke
        ctx.beginPath()
        ctx.moveTo(pts[0].x, pts[0].y)
        for (let i = 1; i < pts.length; i += 1) {
          ctx.lineTo(pts[i].x, pts[i].y)
        }
        ctx.strokeStyle = strokeColor
        ctx.lineWidth = 2.6
        ctx.lineJoin = 'round'
        ctx.lineCap = 'round'
        ctx.shadowColor = strokeColor
        ctx.shadowBlur = 11
        ctx.stroke()
        ctx.restore()
      }

      // 9. Plot Player's Active Ticket Entry Pins on Canvas
      const openTickets = ticketsRef.current
      for (const t of openTickets) {
        if (t.elapsedSec < viewStartSec - 0.5) continue
        const tx = Math.max(padLeft + 4, Math.min(padLeft + chartW - 4, timeToX(t.elapsedSec)))
        const ty = Math.max(padTop + 10, Math.min(padTop + chartH - 10, priceToY(t.entryPrice)))
        const pinColor =
          t.kind === 'YES'
            ? '#00e701'
            : t.kind === 'NO'
              ? '#fb7185'
              : t.kind === 'BULLSEYE'
                ? '#22d3ee'
                : '#f472b6'
        const pinText =
          t.kind === 'YES' || t.kind === 'NO'
            ? `${t.kind} ${t.entryCents ?? 50}¢`
            : t.kind === 'BULLSEYE'
              ? 'PIN'
              : 'BRK'

        ctx.save()
        ctx.beginPath()
        ctx.arc(tx, ty, 4.5, 0, Math.PI * 2)
        ctx.fillStyle = pinColor
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 1.4
        ctx.stroke()

        ctx.font = '800 8.5px "JetBrains Mono", ui-monospace, monospace'
        const ptw = ctx.measureText(pinText).width + 8
        const bx = Math.max(padLeft + 2, Math.min(padLeft + chartW - ptw - 2, tx - ptw / 2))
        const by = ty > padTop + 26 ? ty - 22 : ty + 8
        ctx.fillStyle = 'rgba(7, 13, 24, 0.88)'
        ctx.strokeStyle = pinColor
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(bx, by, ptw, 14, 4)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = '#f8fafc'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(pinText, bx + ptw / 2, by + 7)
        ctx.restore()
      }

      // 10. Pulsing Live Head Beacon + Right-Axis Live Price Pill
      ctx.save()
      ctx.beginPath()
      ctx.arc(liveTipX, liveTipY, 7 + pulse * 7, 0, Math.PI * 2)
      ctx.fillStyle =
        strokeColor === '#fb7185'
          ? `rgba(251, 113, 133, ${0.32 - pulse * 0.2})`
          : strokeColor === '#facc15'
            ? `rgba(250, 204, 21, ${0.38 - pulse * 0.22})`
            : strokeColor === '#e879f9'
              ? `rgba(232, 121, 249, ${0.38 - pulse * 0.22})`
              : `rgba(0, 231, 1, ${0.34 - pulse * 0.2})`
      ctx.fill()

      ctx.beginPath()
      ctx.arc(liveTipX, liveTipY, 4.4, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.strokeStyle = strokeColor
      ctx.lineWidth = 2.2
      ctx.stroke()

      // Right-axis glowing live quote badge
      const rightTag = formatQuoteValue(livePrice, meta.decimals)
      const tagX = padLeft + chartW + 4
      const tagW = padRight - 8
      const tagY = Math.max(padTop + 10, Math.min(padTop + chartH - 10, liveTipY))
      ctx.fillStyle = strokeColor
      ctx.beginPath()
      ctx.roundRect(tagX, tagY - 10, tagW, 20, 5)
      ctx.fill()
      ctx.fillStyle = '#040811'
      ctx.font = '900 10px "JetBrains Mono", ui-monospace, monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(rightTag, tagX + tagW / 2, tagY)
      ctx.restore()

      // 11. Bottom Time Axis Labels
      ctx.save()
      ctx.font = '600 9.5px "JetBrains Mono", ui-monospace, monospace'
      ctx.fillStyle = 'rgba(148, 163, 184, 0.58)'
      ctx.textBaseline = 'bottom'
      const ticks = 4
      for (let i = 0; i <= ticks; i += 1) {
        const secVal = viewStartSec + ((viewEndSec - viewStartSec) / ticks) * i
        const tx = timeToX(secVal)
        ctx.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center'
        const label =
          Math.abs(secVal - spec.durationSec) < 0.25
            ? '00:00 BUZZER'
            : `-${formatMarketClock(Math.max(0, spec.durationSec - secVal))}`
        ctx.fillText(label, tx, h - 6)
      }
      ctx.restore()

      // 12. Final Tension Border Vignette
      const urgencyThreshold = Math.min(10, Math.max(4, spec.durationSec * 0.45))
      if (phase !== 'settled' && secLeft > 0 && secLeft <= urgencyThreshold) {
        ctx.save()
        const isLocked = secLeft <= spec.lockoutSec
        ctx.strokeStyle = isLocked
          ? `rgba(244, 63, 94, ${0.35 + fastPulse * 0.45})`
          : `rgba(251, 191, 36, ${0.22 + fastPulse * 0.3})`
        ctx.lineWidth = isLocked ? 3.5 : 2
        ctx.strokeRect(1.5, 1.5, w - 3, h - 3)
        ctx.restore()
      }

      // 13. Settlement / Cash-Out Shockwave Callout Overlay
      const burst = burstRef.current
      if (burst) {
        const age = nowPerf - burst.startedAt
        const duration = 2200
        if (age >= duration) {
          burstRef.current = null
        } else {
          const p = age / duration
          const alpha = p < 0.12 ? p / 0.12 : p > 0.7 ? Math.max(0, (1 - p) / 0.3) : 1
          const ringR = 14 + p * (reduced ? 28 : 96)
          const burstColor =
            burst.tone === 'lightning'
              ? '#facc15'
              : burst.tone === 'win' || burst.tone === 'cashout'
                ? '#00e701'
                : burst.tone === 'loss'
                  ? '#fb7185'
                  : '#94a3b8'

          ctx.save()
          ctx.globalAlpha = alpha * 0.55
          ctx.beginPath()
          ctx.arc(liveTipX, liveTipY, ringR, 0, Math.PI * 2)
          ctx.strokeStyle = burstColor
          ctx.lineWidth = 2.5 * (1 - p * 0.6)
          ctx.stroke()

          ctx.globalAlpha = alpha
          ctx.font = '900 12px "JetBrains Mono", ui-monospace, monospace'
          const hw = ctx.measureText(burst.headline).width
          ctx.font = '700 10.5px "JetBrains Mono", ui-monospace, monospace'
          const sw = ctx.measureText(burst.subline).width
          const boxW = Math.min(chartW - 16, Math.max(hw, sw) + 30)
          const boxH = 44
          const bx = padLeft + (chartW - boxW) / 2
          const by = padTop + 26 - (reduced ? 0 : Math.min(10, p * 22))

          ctx.fillStyle = 'rgba(7, 13, 24, 0.92)'
          ctx.strokeStyle = burstColor
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.roundRect(bx, by, boxW, boxH, 10)
          ctx.fill()
          ctx.stroke()

          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillStyle = burstColor
          ctx.font = '900 12px "JetBrains Mono", ui-monospace, monospace'
          ctx.fillText(burst.headline, bx + boxW / 2, by + 16)
          ctx.fillStyle = '#f8fafc'
          ctx.font = '700 10.5px "JetBrains Mono", ui-monospace, monospace'
          ctx.fillText(burst.subline, bx + boxW / 2, by + 32)
          ctx.restore()
        }
      }
    }

    rafId = window.requestAnimationFrame(draw)
    return () => {
      window.cancelAnimationFrame(rafId)
      ro.disconnect()
    }
  }, [])

  // Live anchor source label for unified Live Hybrid status pill
  const liveSourceLabel = useMemo(() => {
    if (liveFeed.status === 'live-ws') return `${assetMeta.pairLabel} · Live Anchor (Binance WS)`
    if (liveFeed.status === 'live-rest') return `${assetMeta.pairLabel} · Live Anchor (${liveFeed.sourceLabel})`
    if (liveFeed.status === 'sim-fallback') return `${assetMeta.pairLabel} · Elastic Anchor`
    return `${assetMeta.pairLabel} · Syncing Live Anchor`
  }, [assetMeta.pairLabel, liveFeed.sourceLabel, liveFeed.status])

  const binaryTicketCount = useMemo(
    () => activeTickets.filter((t) => t.kind === 'YES' || t.kind === 'NO').length,
    [activeTickets],
  )

  const totalOpenStake = useMemo(
    () =>
      round2(
        activeTickets.reduce((sum, t) => sum + t.stake, 0) +
          activeParlays.reduce((sum, p) => sum + p.stake, 0),
      ),
    [activeParlays, activeTickets],
  )

  const hasOpenPositions = activeTickets.length > 0 || activeParlays.length > 0
  const openTicketCount = activeTickets.length + activeParlays.length

  const { hostMood, hostCallout } = useMemo<{ hostMood: TableHostMood; hostCallout: string }>(() => {
    if (openTicketCount > 0) {
      const secondsLeft = Math.max(1, Math.ceil(remainingSec))
      if (remainingSec <= 10) {
        return {
          hostMood: 'tension',
          hostCallout: `FINAL ${secondsLeft}S — LOCK IN!`,
        }
      }
      return {
        hostMood: 'deal',
        hostCallout: `${openTicketCount} PULSE TICKET${openTicketCount > 1 ? 'S' : ''} LIVE!`,
      }
    }

    const latestResult = results[0]
    if (latestResult) {
      if (latestResult.won) {
        const winMult =
          latestResult.multiplier > 0
            ? latestResult.multiplier
            : latestResult.stake > 0
              ? round2(latestResult.payout / latestResult.stake)
              : 1
        const streakTag = winStreak >= 2 ? ` · ${winStreak} STREAK!` : ''
        if (winMult >= 2.5) {
          return {
            hostMood: 'bigwin',
            hostCallout: `LIGHTNING HIT ${winMult.toFixed(2)}×${streakTag}`,
          }
        }
        return {
          hostMood: 'win',
          hostCallout: `PULSE WON ${winMult.toFixed(2)}×${streakTag}`,
        }
      }
      return {
        hostMood: 'bust',
        hostCallout: 'BUZZER MISSED — CALL THE NEXT PULSE!',
      }
    }

    return {
      hostMood: 'idle',
      hostCallout: 'CALL THE NEXT PULSE!',
    }
  }, [openTicketCount, remainingSec, results, winStreak])

  const progressPct = Math.max(
    0,
    Math.min(100, (remainingSec / Math.max(1, windowSpec.durationSec)) * 100),
  )

  const [moonZone, crashZone] = zones

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={hasOpenPositions}
      results={results}
      turboMode={turboMode}
    >
      <div className="mx-auto flex w-full max-w-[1380px] min-w-0 flex-col gap-2 overflow-x-clip lg:gap-2.5">
        {/* MOBILE (< lg) COMPACT HORIZONTAL ASSET CHIPS STRIP */}
        <div
          role="tablist"
          aria-label="Mobile live prediction markets"
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:hidden"
        >
          {LIVE_ASSETS.map((item) => {
            const selected = item.id === assetId
            const locked = hasOpenPositions && !selected
            return (
              <button
                key={`mob-pm-${item.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                disabled={locked}
                onClick={() => handleSelectAsset(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-black transition disabled:opacity-45 ${
                  selected
                    ? 'border-[#00e701]/80 bg-[#00e701]/14 text-white shadow-[0_0_12px_rgba(0,231,1,0.16)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-300'
                }`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: item.accentHex }}
                />
                <span>{item.shortLabel}</span>
              </button>
            )
          })}
        </div>

        {/* DESKTOP (lg+) TOP MARKET COMMAND BAR */}
        <div className="hidden flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5 shadow-inner lg:flex">
          {/* Row 1: Unified LIVE HYBRID Badge + Prediction Windows + Live Anchor Status */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
              {/* Single Unified LIVE HYBRID Glowing Status Badge */}
              <span
                title={`Unified Live Hybrid · ${liveSourceLabel} · Anchor ${formatQuoteValue(liveFeed.realAnchorPrice, assetMeta.decimals)}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/60 bg-[#00e701]/14 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#86efac] shadow-[0_0_16px_rgba(0,231,1,0.18)]"
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full bg-[#00e701] shadow-[0_0_8px_#00e701] ${
                    !reducedMotion ? 'animate-pulse' : ''
                  }`}
                />
                <span className="truncate">LIVE HYBRID · REAL-ANCHORED FAST TICKS</span>
              </span>

              {/* 4 Prediction Windows (10s Flash / 30s Blitz / 1m Sprint / 5m Pulse) */}
              <div
                role="group"
                aria-label="Prediction market duration"
                className="inline-flex flex-wrap rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5"
              >
                {PULSE_WINDOWS.map((win) => {
                  const active = windowId === win.id
                  const isFlash = win.id === '10s'
                  return (
                    <button
                      key={win.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectWindow(win.id)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-black uppercase tracking-wide transition sm:px-2.5 sm:py-1.5 ${
                        active
                          ? isFlash
                            ? 'bg-fuchsia-500/25 text-fuchsia-200 shadow-[0_0_14px_rgba(232,121,249,0.28)]'
                            : 'bg-amber-400/20 text-amber-200 shadow-[0_0_12px_rgba(250,204,21,0.18)]'
                          : isFlash
                            ? 'text-fuchsia-300/85 hover:text-fuchsia-100'
                            : 'text-[var(--text-muted)] hover:text-white'
                      }`}
                    >
                      {isFlash ? (
                        <Zap className="h-3 w-3 shrink-0" />
                      ) : (
                        <Clock className="h-3 w-3 shrink-0" />
                      )}
                      <span>{win.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Right Status Cluster */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 font-mono text-[10px] font-bold text-cyan-200">
                <span className="truncate">{liveSourceLabel}</span>
              </span>

              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${
                  winStreak >= 2
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                    : 'border-white/10 bg-white/5 text-slate-300'
                }`}
              >
                <Flame className={`h-3 w-3 ${winStreak >= 2 ? 'text-amber-400' : 'text-slate-400'}`} />
                <span>{streakState.label}</span>
              </span>

              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
                <ShieldCheck className="h-3 w-3 text-[#00e701]" />
                <span>Virtual GC</span>
              </span>
            </div>
          </div>

          {/* Row 2: 6 Live Selectable Assets (Zero Clipping at 360px -> 1920px) */}
          <div
            role="tablist"
            aria-label="Live prediction markets"
            className="grid grid-cols-3 gap-1.5 sm:grid-cols-6"
          >
            {LIVE_ASSETS.map((item) => {
              const selected = item.id === assetId
              const locked = hasOpenPositions && !selected
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  disabled={locked}
                  onClick={() => handleSelectAsset(item.id)}
                  className={`flex min-w-0 items-center justify-between gap-1.5 rounded-xl border px-2 py-1.5 text-left transition sm:px-2.5 ${
                    selected
                      ? 'border-[#00e701]/60 bg-[#00e701]/10 text-white shadow-[0_0_16px_rgba(0,231,1,0.14)]'
                      : locked
                        ? 'cursor-not-allowed border-[var(--border)] bg-[var(--bg-canvas)]/50 text-slate-500 opacity-60'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.accentHex }}
                    />
                    <span className="truncate text-xs font-black tracking-tight">
                      {item.shortLabel}
                    </span>
                  </div>
                  <span className="hidden text-[9.5px] font-bold uppercase tracking-wider text-slate-400 xl:inline">
                    {item.badge}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* MAIN 2-COLUMN TRADING + ARENA */}
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-[minmax(0,1fr)_356px]">
          {/* LEFT COLUMN: LIVE PULSE MARKETS CHART + CROWD POOL + ACTIVE TICKETS */}
          <div className="flex min-w-0 max-w-full flex-col gap-2.5 overflow-x-clip">
            {/* Compact Nova Show Host Stage Bar */}
            <div className="flex min-w-0 max-w-full flex-wrap items-center justify-between gap-2 overflow-x-clip rounded-2xl border border-fuchsia-400/25 bg-gradient-to-r from-[#170c26]/95 via-[var(--bg-panel)]/95 to-[#0b1322]/95 px-2.5 py-1.5 shadow-[0_10px_24px_rgba(0,0,0,0.38)]">
              <div className="min-w-0 flex-1">
                <Live2DTableHost hostId="gameshow" mood={hostMood} callout={hostCallout} compact />
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-[10px] font-black uppercase tracking-wider tabular-nums">
                <span className="rounded-full border border-fuchsia-400/35 bg-fuchsia-500/15 px-2 py-0.5 text-fuchsia-200">
                  {assetMeta.shortLabel} · {windowSpec.label}
                </span>
                {winStreak >= 2 && (
                  <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-amber-200">
                    {winStreak}🔥
                  </span>
                )}
              </div>
            </div>

            {/* LIVE CHART CARD */}
            <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-xl">
              {/* Top Telemetry Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[#08101d]/90 px-3 py-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-slate-300">
                      #{roundId} · {assetMeta.pairLabel} · {windowSpec.label}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-black uppercase ${
                        pricing.deltaPct >= 0
                          ? 'bg-[#00e701]/15 text-[#86efac]'
                          : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {pricing.deltaPct >= 0 ? (
                        <TrendingUp className="h-3 w-3" />
                      ) : (
                        <TrendingDown className="h-3 w-3" />
                      )}
                      <span>{formatSignedDeltaPct(pricing.deltaPct)} vs Strike</span>
                    </span>
                    {activeLightningZone && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/50 bg-amber-400/20 px-2 py-0.5 text-[10px] font-black uppercase text-amber-200">
                        <Zap className="h-3 w-3 text-amber-300" />
                        <span>
                          IN {activeLightningZone.side} {activeLightningZone.multiplier}× ZONE!
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-baseline gap-3">
                    <span
                      data-testid="pulse-live-price"
                      className={`font-mono text-2xl font-black tracking-tight tabular-nums sm:text-3xl ${
                        activeLightningZone
                          ? 'text-amber-300'
                          : pricing.deltaPct >= 0
                            ? 'text-[#00e701]'
                            : 'text-rose-400'
                      }`}
                    >
                      {formatQuoteValue(displayPrice, assetMeta.decimals)}
                    </span>
                    <span className="font-mono text-xs font-bold text-amber-200/90 tabular-nums">
                      Strike: {formatQuoteValue(strikePrice, assetMeta.decimals)}
                    </span>
                  </div>
                </div>

                {/* Countdown Buzzer Clock */}
                <div className="flex items-center gap-2.5">
                  <div
                    className={`flex flex-col items-end rounded-xl border px-3 py-1.5 ${
                      roundPhase === 'settled'
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                        : roundPhase === 'locked'
                          ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                          : remainingSec <= Math.min(10, Math.max(4, windowSpec.durationSec * 0.45))
                            ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
                            : 'border-white/10 bg-[#040811] text-white'
                    }`}
                  >
                    <span className="flex items-center gap-1 text-[9.5px] font-black uppercase tracking-widest opacity-80">
                      {roundPhase === 'locked' ? (
                        <>
                          <Lock className="h-2.5 w-2.5" />
                          <span>LOCKED · BUZZER</span>
                        </>
                      ) : roundPhase === 'settled' ? (
                        <>
                          <Sparkles className="h-2.5 w-2.5" />
                          <span>NEXT IN {cooldownSec}S</span>
                        </>
                      ) : (
                        <>
                          <Clock className="h-2.5 w-2.5" />
                          <span>TIME TO SETTLE</span>
                        </>
                      )}
                    </span>
                    <span className="font-mono text-xl font-black leading-tight tabular-nums sm:text-2xl">
                      {roundPhase === 'settled' ? '00:00.0' : formatMarketClock(remainingSec)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Thin Neon Countdown Progress Strip */}
              <div className="h-1 w-full bg-slate-900">
                <div
                  className={`h-full transition-[width] duration-200 ${
                    roundPhase === 'locked'
                      ? 'bg-rose-500'
                      : remainingSec <= Math.min(10, Math.max(4, windowSpec.durationSec * 0.45))
                        ? 'bg-amber-400'
                        : 'bg-gradient-to-r from-[#00e701] via-emerald-400 to-cyan-400'
                  }`}
                  style={{ width: `${roundPhase === 'settled' ? 0 : progressPct}%` }}
                />
              </div>

              {/* Live HTML5 Canvas Chart */}
              <div
                ref={canvasWrapRef}
                className="relative h-[34dvh] min-h-[195px] w-full select-none sm:h-[320px] lg:h-[330px] 2xl:h-[380px]"
              >
                <canvas
                  ref={canvasRef}
                  aria-label={`Live ${assetMeta.shortLabel} prediction market chart`}
                  className="block h-full w-full"
                />

                {/* Top-Right Compact Lightning Zone Summary Pills */}
                <div className="pointer-events-none absolute top-2 right-20 hidden items-center gap-1.5 sm:flex">
                  <span className="rounded-md border border-amber-400/40 bg-[#070e1a]/85 px-2 py-0.5 font-mono text-[10px] font-black text-amber-200">
                    ⚡ MOON {moonZone.multiplier}×
                  </span>
                  <span className="rounded-md border border-fuchsia-400/40 bg-[#070e1a]/85 px-2 py-0.5 font-mono text-[10px] font-black text-fuchsia-200">
                    ⚡ CRASH {crashZone.multiplier}×
                  </span>
                </div>

                {/* Animated Status Banner Toast */}
                <AnimatePresence>
                  {statusBanner && (
                    <motion.div
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className={`pointer-events-none absolute bottom-3 left-3 right-3 mx-auto flex max-w-md flex-col items-center rounded-xl border px-3 py-2 text-center backdrop-blur-md sm:left-4 sm:right-24 ${
                        statusBanner.tone === 'gold'
                          ? 'border-amber-400/60 bg-amber-950/85 text-amber-100'
                          : statusBanner.tone === 'emerald'
                            ? 'border-[#00e701]/60 bg-emerald-950/85 text-emerald-100'
                            : statusBanner.tone === 'rose'
                              ? 'border-rose-500/60 bg-rose-950/85 text-rose-100'
                              : statusBanner.tone === 'violet'
                                ? 'border-violet-400/60 bg-violet-950/85 text-violet-100'
                                : 'border-slate-500/50 bg-slate-900/90 text-slate-100'
                      }`}
                    >
                      <span className="text-xs font-black uppercase tracking-wide">
                        {statusBanner.title}
                      </span>
                      <span className="text-[11px] font-medium opacity-85">
                        {statusBanner.detail}
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* LIVE CROWD LIQUIDITY POOL BAR + WHALE TAPE */}
              <div className="border-t border-[var(--border)] bg-[#070d18] px-3 py-2">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-black">
                  <span className="inline-flex items-center gap-1.5 text-[#86efac]">
                    <Users className="h-3.5 w-3.5 text-[#00e701]" />
                    <span>
                      {crowdPool.yesSharePct}% YES ↑ · {crowdPool.yesPoolGc.toLocaleString('en-US')} GC
                    </span>
                  </span>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    Live Orderbook Liquidity
                  </span>
                  <span className="text-rose-300">
                    {crowdPool.noPoolGc.toLocaleString('en-US')} GC · {crowdPool.noSharePct}% NO ↓
                  </span>
                </div>

                {/* Split Sentiment Bar */}
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-900">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-[#00e701] transition-[width] duration-300"
                    style={{ width: `${crowdPool.yesSharePct}%` }}
                  />
                  <div
                    className="h-full bg-gradient-to-r from-rose-500 to-pink-500 transition-[width] duration-300"
                    style={{ width: `${crowdPool.noSharePct}%` }}
                  />
                </div>

                {/* Scrolling Crowd Whale Tape */}
                <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {crowdTape.map((item) => {
                    const isYou = item.handle === '@You'
                    const badgeTone =
                      item.side === 'YES'
                        ? 'border-[#00e701]/35 bg-[#00e701]/10 text-[#86efac]'
                        : item.side === 'NO'
                          ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                          : item.side === 'BULLSEYE'
                            ? 'border-cyan-400/35 bg-cyan-500/10 text-cyan-200'
                            : 'border-fuchsia-400/35 bg-fuchsia-500/10 text-fuchsia-200'
                    return (
                      <span
                        key={item.id}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                          isYou
                            ? 'border-amber-400/70 bg-amber-400/20 text-amber-100'
                            : badgeTone
                        }`}
                      >
                        <span className="font-black">{item.handle}</span>
                        <span className="opacity-75">bought</span>
                        <span className="font-black">
                          {item.stakeGc.toLocaleString('en-US')} GC
                        </span>
                        <span>{item.side}</span>
                        <span className="opacity-80">
                          {item.priceCents !== null
                            ? `@ ${item.priceCents}¢`
                            : `@ ${formatMultiplier(item.multiplier)}`}
                        </span>
                      </span>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* ACTIVE TICKETS & EARLY CASH-OUT DESK */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-white">
                    Active Round Tickets ({activeTickets.length + activeParlays.length})
                  </span>
                  {totalOpenStake > 0 && (
                    <span className="rounded-md bg-white/5 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-300">
                      At Risk: {formatCredits(totalOpenStake)}
                    </span>
                  )}
                </div>

                {binaryTicketCount >= 2 && roundPhase === 'open' && (
                  <button
                    type="button"
                    onClick={handleCashOutAll}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-400/15 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-amber-200 transition hover:bg-amber-400/25"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Cash Out All ({binaryTicketCount})</span>
                  </button>
                )}
              </div>

              {activeTickets.length === 0 && activeParlays.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-white/10 bg-[var(--bg-canvas)]/60 px-3.5 py-3 text-xs text-slate-400">
                  <span>
                    No tickets in Round #{roundId} yet — buy{' '}
                    <strong className="text-[#86efac]">YES ↑</strong>,{' '}
                    <strong className="text-rose-300">NO ↓</strong>, a{' '}
                    <strong className="text-cyan-300">Side-Bet</strong>, or a{' '}
                    <strong className="text-amber-300">Multi-Asset Parlay</strong> before the final{' '}
                    {windowSpec.lockoutSec}s lock!
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-bold text-slate-300">
                    <Keyboard className="h-3.5 w-3.5 text-amber-300" />
                    <span>SPACE → {spaceSide}</span>
                  </span>
                </div>
              ) : (
                <div className="grid max-h-[320px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                  {activeParlays.map((parlay) => {
                    const projectedReturn = round2(parlay.stake * parlay.combinedMultiplier)
                    const liveHits = parlay.legs.filter((leg) => {
                      const q = multiAssetQuotes[leg.assetId]
                      if (!q) return false
                      const diff = q.price - leg.strikePrice
                      return leg.side === 'YES' ? diff > 0 : diff < 0
                    }).length

                    return (
                      <div
                        key={parlay.id}
                        className="flex flex-col justify-between gap-2 rounded-xl border border-amber-400/45 bg-gradient-to-b from-amber-950/35 to-[#070e1a] p-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-black uppercase text-amber-200">
                                ⚡ {parlay.legs.length}-LEG PARLAY
                              </span>
                              <span className="font-mono text-xs font-black text-white">
                                {formatCredits(parlay.stake)}
                              </span>
                            </div>
                            <span className="font-mono text-[10px] text-amber-200/85">
                              +{parlay.boostPct}% Boost · Pays {formatCredits(projectedReturn)}
                            </span>
                          </div>
                          <span className="font-mono text-xs font-black text-amber-300">
                            {formatMultiplier(parlay.combinedMultiplier)}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {parlay.legs.map((leg) => {
                            const q = multiAssetQuotes[leg.assetId]
                            const delta = q && leg.strikePrice > 0 ? (q.price - leg.strikePrice) / leg.strikePrice : 0
                            const winning = leg.side === 'YES' ? delta > 0 : delta < 0
                            return (
                              <span
                                key={`${parlay.id}-${leg.assetId}`}
                                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[9.5px] font-black ${
                                  winning
                                    ? 'border-[#00e701]/50 bg-[#00e701]/15 text-[#86efac]'
                                    : 'border-rose-500/40 bg-rose-500/12 text-rose-200'
                                }`}
                              >
                                <span>{leg.assetId}</span>
                                <span>{leg.side === 'YES' ? '↑' : '↓'}</span>
                                <span>{winning ? '✓' : '·'}</span>
                              </span>
                            )
                          })}
                        </div>

                        <div className="flex items-center justify-between rounded-lg border border-amber-400/25 bg-black/30 px-2.5 py-1 font-mono text-[10px] font-bold">
                          <span className="text-slate-300">SETTLES AT 00:00</span>
                          <span className={liveHits === parlay.legs.length ? 'text-[#00e701]' : 'text-amber-200'}>
                            {liveHits}/{parlay.legs.length} LEGS LIVE
                          </span>
                        </div>
                      </div>
                    )
                  })}

                  {activeTickets.map((ticket) => {
                    const isBinary = ticket.kind === 'YES' || ticket.kind === 'NO'
                    const cashOutQuote = isBinary
                      ? computeEarlyCashOut({
                          ticket,
                          pricing,
                          remainingSec,
                          lockoutSec: windowSpec.lockoutSec,
                        })
                      : null
                    const potentialBaseWin = round2(ticket.stake * ticket.entryMultiplier)
                    const matchingZone =
                      ticket.kind === 'YES'
                        ? moonZone
                        : ticket.kind === 'NO'
                          ? crashZone
                          : null

                    return (
                      <div
                        key={ticket.id}
                        className="flex flex-col justify-between gap-2 rounded-xl border border-white/10 bg-[#070e1a] p-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-black uppercase ${
                                  ticket.kind === 'YES'
                                    ? 'bg-[#00e701]/20 text-[#86efac]'
                                    : ticket.kind === 'NO'
                                      ? 'bg-rose-500/20 text-rose-200'
                                      : ticket.kind === 'BULLSEYE'
                                        ? 'bg-cyan-500/20 text-cyan-200'
                                        : 'bg-fuchsia-500/20 text-fuchsia-200'
                                }`}
                              >
                                {ticket.kind === 'YES'
                                  ? 'YES ↑'
                                  : ticket.kind === 'NO'
                                    ? 'NO ↓'
                                    : ticket.kind === 'BULLSEYE'
                                      ? '🎯 BULLSEYE'
                                      : '🚀 BREAKOUT'}
                              </span>
                              <span className="font-mono text-xs font-black text-white">
                                {formatCredits(ticket.stake)}
                              </span>
                            </div>
                            <span className="font-mono text-[10.5px] text-slate-400">
                              {isBinary
                                ? `Entry ${ticket.entryCents}¢ → Live ${cashOutQuote?.currentCents ?? 50}¢ · Max ${formatCredits(potentialBaseWin)}`
                                : `Target ${ticket.kind === 'BULLSEYE' ? '±0.03%' : '±0.12%'} · Pays ${formatCredits(potentialBaseWin)}`}
                            </span>
                            {matchingZone && (
                              <span className="font-mono text-[10px] font-bold text-amber-300/90">
                                ⚡ Up to {formatCredits(round2(potentialBaseWin * matchingZone.multiplier))} in {matchingZone.side} {matchingZone.multiplier}×
                              </span>
                            )}
                          </div>

                          <span className="font-mono text-xs font-black text-amber-300">
                            {formatMultiplier(ticket.entryMultiplier)}
                          </span>
                        </div>

                        {isBinary && cashOutQuote ? (
                          <button
                            type="button"
                            disabled={!cashOutQuote.canCashOut}
                            onClick={() => handleCashOutTicket(ticket.id)}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 font-mono text-[11px] font-black transition ${
                              !cashOutQuote.canCashOut
                                ? 'cursor-not-allowed border border-rose-500/30 bg-rose-500/10 text-rose-300/80'
                                : cashOutQuote.pnl >= 0
                                  ? 'border border-[#00e701]/60 bg-[#00e701]/18 text-[#86efac] hover:bg-[#00e701]/28'
                                  : 'border border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                            }`}
                          >
                            <span>
                              {cashOutQuote.canCashOut
                                ? `CASH OUT ${formatCredits(cashOutQuote.cashOutValue)}`
                                : 'LOCKED · SWEAT BUZZER'}
                            </span>
                            <span>
                              {cashOutQuote.roiPct >= 0 ? '+' : ''}
                              {cashOutQuote.roiPct.toFixed(1)}%
                            </span>
                          </button>
                        ) : (
                          <div className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 font-mono text-[10.5px] font-bold text-slate-300">
                            <span>LOCKS TO 00:00 BUZZER</span>
                            <span
                              className={
                                (ticket.kind === 'BULLSEYE' && isInBullseyeNow) ||
                                (ticket.kind === 'BREAKOUT' && isInBreakoutNow)
                                  ? 'text-[#00e701]'
                                  : 'text-slate-400'
                              }
                            >
                              {(ticket.kind === 'BULLSEYE' && isInBullseyeNow) ||
                              (ticket.kind === 'BREAKOUT' && isInBreakoutNow)
                                ? 'IN ZONE NOW'
                                : 'TRACKING'}
                            </span>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* RECENT SETTLED MARKETS STRIP */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-400">
                  Recent Settled Markets
                </span>
                <span className="text-[10px] font-bold text-slate-500">
                  {settledHistory.length} settled
                </span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {settledHistory.length === 0 ? (
                  <span className="text-xs text-slate-500">
                    Waiting for Round #{roundId} buzzer settlement...
                  </span>
                ) : (
                  settledHistory.map((item) => {
                    const isYes = item.winningSide === 'YES'
                    const isTie = item.winningSide === 'TIE'
                    return (
                      <span
                        key={item.id}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10.5px] font-black ${
                          isTie
                            ? 'border-slate-500/40 bg-slate-800/70 text-slate-200'
                            : isYes
                              ? 'border-[#00e701]/40 bg-[#00e701]/12 text-[#86efac]'
                              : 'border-rose-500/40 bg-rose-500/12 text-rose-200'
                        }`}
                      >
                        <span className="opacity-65">#{item.roundId}</span>
                        <span>{item.assetId}</span>
                        <span>{isTie ? 'TIE' : isYes ? 'YES ↑' : 'NO ↓'}</span>
                        <span className="opacity-80">{formatSignedDeltaPct(item.deltaPct)}</span>
                        {item.lightningMultiplier > 1 && (
                          <span className="text-amber-300">⚡{item.lightningMultiplier}×</span>
                        )}
                        {item.playerStaked > 0 && (
                          <span
                            className={
                              item.playerPnl >= 0 ? 'text-[#00e701]' : 'text-rose-300'
                            }
                          >
                            {item.playerPnl >= 0 ? '+' : ''}
                            {formatCredits(item.playerPnl)}
                          </span>
                        )}
                      </span>
                    )
                  })
                )}
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: DESKTOP ORDER TICKET + MULTI-PULSE PARLAY TOGGLE + SIDE-BETS + STREAK PARLAY */}
          <div className="hidden min-w-0 flex-col gap-2.5 lg:flex">
            {/* Sleek Single-Pulse vs Multi-Pulse Parlay Mode Toggle */}
            <div
              role="group"
              aria-label="Pulse order mode"
              className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-1"
            >
              <button
                type="button"
                aria-pressed={!multiPulseMode}
                onClick={() => {
                  playSound('click')
                  setMultiPulseMode(false)
                }}
                className={`rounded-xl px-2.5 py-2 text-[11px] font-black uppercase tracking-wide transition ${
                  !multiPulseMode
                    ? 'bg-[#00e701]/20 text-[#86efac] ring-1 ring-[#00e701]/50'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Single Market
              </button>
              <button
                type="button"
                data-testid="multi-pulse-parlay-toggle"
                aria-pressed={multiPulseMode}
                onClick={() => {
                  playSound('click')
                  setMultiPulseMode(true)
                  if (!hasOpenPositions && windowId !== '5m') {
                    handleSelectWindow('5m')
                  }
                }}
                className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-[11px] font-black uppercase tracking-wide transition ${
                  multiPulseMode
                    ? 'bg-amber-400/22 text-amber-200 ring-1 ring-amber-400/60 shadow-[0_0_14px_rgba(250,204,21,0.2)]'
                    : 'text-amber-300/80 hover:text-amber-100'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Multi-Pulse Parlay</span>
              </button>
            </div>

            {/* 1. BINARY SHARE ORDER TICKET */}
            <div className="flex flex-col gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 shadow-xl">
              {/* Stake Input + Adaptive Chips */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold">
                  <span className="uppercase tracking-wider text-slate-400">
                    Ticket Stake (GC)
                  </span>
                  <span className="font-mono text-slate-300">
                    Bal: <strong className="text-white">{formatCredits(balance)}</strong>
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <input
                      type="number"
                      min={1}
                      step="any"
                      aria-label="Ticket stake in virtual GC"
                      value={stakeInput}
                      onChange={(e) => setStakeInput(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-sm font-black text-white outline-none transition focus:border-[#00e701]"
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[10px] font-black text-slate-500">
                      GC
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      setStakeInput(String(Math.max(1, round2(parsedStake / 2))))
                    }}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs font-black text-slate-300 hover:border-white/25 hover:text-white"
                  >
                    ½
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      setStakeInput(String(Math.min(balance, Math.max(1, round2(parsedStake * 2)))))
                    }}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs font-black text-slate-300 hover:border-white/25 hover:text-white"
                  >
                    2×
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      setStakeInput(String(Math.max(1, Math.floor(balance))))
                    }}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[11px] font-black text-amber-300 hover:border-amber-400/50"
                  >
                    MAX
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {quickStakes.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        playSound('chip', { volumeScale: 0.45 })
                        setStakeInput(String(chip.amount))
                      }}
                      className="rounded-lg border border-white/10 bg-white/5 py-1 font-mono text-[11px] font-black text-slate-200 transition hover:border-[#00e701]/50 hover:bg-[#00e701]/10"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dual Binary YES ↑ vs NO ↓ Share Buy Buttons */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!canBuy}
                  onClick={() => handleBuyTicket('YES')}
                  className={`group relative flex flex-col items-start justify-between gap-1.5 rounded-2xl border p-3 text-left transition ${
                    canBuy
                      ? 'border-[#00e701]/60 bg-gradient-to-b from-[#00e701]/24 to-emerald-950/60 text-white shadow-[0_0_24px_rgba(0,231,1,0.16)] hover:scale-[1.01] hover:border-[#00e701] active:scale-[0.99]'
                      : 'cursor-not-allowed border-white/10 bg-white/5 text-slate-500 opacity-55'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-sm font-black tracking-wide text-[#86efac]">
                      <ArrowUpRight className="h-4 w-4" />
                      <span>YES ↑</span>
                    </span>
                    <span className="rounded-md bg-black/40 px-1.5 py-0.5 font-mono text-xs font-black text-white">
                      {pricing.yesCents}¢
                    </span>
                  </div>

                  <div className="flex w-full items-baseline justify-between">
                    <span className="font-mono text-xl font-black tabular-nums text-white">
                      {formatMultiplier(pricing.yesMultiplier)}
                    </span>
                    <span className="font-mono text-[10px] font-black text-amber-300">
                      ⚡×{moonZone.multiplier}
                    </span>
                  </div>

                  <span className="font-mono text-[10px] font-bold text-emerald-200/85">
                    Win {formatCredits(round2(parsedStake * pricing.yesMultiplier))}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canBuy}
                  onClick={() => handleBuyTicket('NO')}
                  className={`group relative flex flex-col items-start justify-between gap-1.5 rounded-2xl border p-3 text-left transition ${
                    canBuy
                      ? 'border-rose-500/60 bg-gradient-to-b from-rose-500/24 to-rose-950/60 text-white shadow-[0_0_24px_rgba(244,63,94,0.16)] hover:scale-[1.01] hover:border-rose-400 active:scale-[0.99]'
                      : 'cursor-not-allowed border-white/10 bg-white/5 text-slate-500 opacity-55'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-sm font-black tracking-wide text-rose-200">
                      <ArrowDownRight className="h-4 w-4" />
                      <span>NO ↓</span>
                    </span>
                    <span className="rounded-md bg-black/40 px-1.5 py-0.5 font-mono text-xs font-black text-white">
                      {pricing.noCents}¢
                    </span>
                  </div>

                  <div className="flex w-full items-baseline justify-between">
                    <span className="font-mono text-xl font-black tabular-nums text-white">
                      {formatMultiplier(pricing.noMultiplier)}
                    </span>
                    <span className="font-mono text-[10px] font-black text-fuchsia-300">
                      ⚡×{crashZone.multiplier}
                    </span>
                  </div>

                  <span className="font-mono text-[10px] font-bold text-rose-200/85">
                    Win {formatCredits(round2(parsedStake * pricing.noMultiplier))}
                  </span>
                </button>
              </div>

              {/* Spacebar Quick-Buy Selector */}
              <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[10.5px]">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-400">
                  <Keyboard className="h-3.5 w-3.5 text-amber-300" />
                  <span>SPACE Quick-Buy</span>
                </span>
                <div className="inline-flex rounded-lg border border-white/10 bg-black/30 p-0.5">
                  {(['YES', 'NO'] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setSpaceSide(side)
                      }}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-black ${
                        spaceSide === side
                          ? side === 'YES'
                            ? 'bg-[#00e701]/25 text-[#86efac]'
                            : 'bg-rose-500/25 text-rose-200'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {side} {side === 'YES' ? '↑' : '↓'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 2. 🎯 HIGH-VOLTAGE CASINO SIDE-BETS */}
            <div className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-white">
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  <span>Casino Side-Bets</span>
                </span>
                <span className="text-[10px] font-bold text-slate-400">
                  Stacks w/ Streak Parlay
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!canBuy}
                  onMouseEnter={() => setHoverSideBet('BULLSEYE')}
                  onMouseLeave={() => setHoverSideBet(null)}
                  onClick={() => handleBuyTicket('BULLSEYE')}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition ${
                    canBuy
                      ? isInBullseyeNow
                        ? 'border-cyan-400/75 bg-cyan-500/18 text-white shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                        : 'border-cyan-400/35 bg-cyan-950/35 text-cyan-100 hover:border-cyan-400/75'
                      : 'cursor-not-allowed border-white/10 bg-white/5 text-slate-500 opacity-55'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-[11px] font-black uppercase text-cyan-200">
                      <Target className="h-3.5 w-3.5" />
                      <span>Bullseye</span>
                    </span>
                    <span className="font-mono text-xs font-black text-amber-300">
                      {formatMultiplier(sideBetQuotes.bullseyeMultiplier)}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-cyan-200/80">
                    Pin ±0.03% of Strike
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canBuy}
                  onMouseEnter={() => setHoverSideBet('BREAKOUT')}
                  onMouseLeave={() => setHoverSideBet(null)}
                  onClick={() => handleBuyTicket('BREAKOUT')}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition ${
                    canBuy
                      ? isInBreakoutNow
                        ? 'border-fuchsia-400/75 bg-fuchsia-500/20 text-white shadow-[0_0_16px_rgba(232,121,249,0.2)]'
                        : 'border-fuchsia-400/35 bg-fuchsia-950/35 text-fuchsia-100 hover:border-fuchsia-400/75'
                      : 'cursor-not-allowed border-white/10 bg-white/5 text-slate-500 opacity-55'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-[11px] font-black uppercase text-fuchsia-200">
                      <Rocket className="h-3.5 w-3.5" />
                      <span>Breakout</span>
                    </span>
                    <span className="font-mono text-xs font-black text-amber-300">
                      {formatMultiplier(sideBetQuotes.breakoutMultiplier)}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-fuchsia-200/80">
                    Surge ±0.12%+ Move
                  </span>
                </button>
              </div>
            </div>

            {/* 2.5 ⚡ MULTI-PULSE PARLAY SLIP (2-4 LEGS WITH 1.9×^n + STRICT EV CLAMP) */}
            <div
              data-testid="multi-pulse-parlay-slip"
              className={`flex flex-col gap-2.5 rounded-2xl border p-3.5 shadow-lg transition ${
                multiPulseMode
                  ? 'border-amber-300/75 bg-gradient-to-b from-[#1d1c2e] to-[var(--bg-panel)] ring-1 ring-amber-400/35'
                  : 'border-amber-400/35 bg-gradient-to-b from-[#13192a] to-[var(--bg-panel)]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-200">
                  <Zap className="h-3.5 w-3.5 text-amber-300" />
                  <span>Multi-Pulse Parlay ({windowId})</span>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={applyClassicMultiPulsePreset}
                    className="rounded-md border border-cyan-400/40 bg-cyan-400/12 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-cyan-200 transition hover:bg-cyan-400/22"
                  >
                    BTC↑ ETH↑ GOLD↓
                  </button>
                  <button
                    type="button"
                    onClick={applyMomentumParlayPreset}
                    className="rounded-md border border-amber-400/40 bg-amber-400/15 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-amber-200 transition hover:bg-amber-400/25"
                  >
                    3L Auto
                  </button>
                  {parlaySelections.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setParlaySelections([])
                      }}
                      className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-bold text-slate-400 hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* 6-Asset UP/DOWN Multi-Pulse Leg Picker Grid */}
              <div className="grid grid-cols-2 gap-1.5">
                {LIVE_ASSETS.map((item) => {
                  const selectedLeg = parlaySelections.find((s) => s.assetId === item.id)
                  const q = multiAssetQuotes[item.id]
                  const delta = q && q.strike > 0 ? (q.price - q.strike) / q.strike : 0
                  return (
                    <div
                      key={`parlay-pick-${item.id}`}
                      className={`flex min-w-0 items-center justify-between gap-1 rounded-xl border px-2 py-1.5 transition ${
                        selectedLeg
                          ? 'border-amber-400/55 bg-amber-500/10'
                          : 'border-white/10 bg-[var(--bg-canvas)]/75'
                      }`}
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-[10.5px] font-black text-white">
                          {item.id}
                        </span>
                        <span
                          className={`font-mono text-[9.5px] font-bold tabular-nums ${
                            delta >= 0 ? 'text-[#86efac]' : 'text-rose-300'
                          }`}
                        >
                          {delta >= 0 ? '+' : ''}
                          {(delta * 100).toFixed(2)}%
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-pressed={selectedLeg?.side === 'YES'}
                          onClick={() => toggleParlayLeg(item.id, 'YES')}
                          className={`rounded-md px-1.5 py-1 text-[9.5px] font-black transition ${
                            selectedLeg?.side === 'YES'
                              ? 'bg-[#00e701] text-slate-950 shadow-[0_0_10px_rgba(0,231,1,0.4)]'
                              : 'border border-white/10 bg-white/5 text-slate-300 hover:border-[#00e701]/50 hover:text-[#86efac]'
                          }`}
                        >
                          UP ↑
                        </button>
                        <button
                          type="button"
                          aria-pressed={selectedLeg?.side === 'NO'}
                          onClick={() => toggleParlayLeg(item.id, 'NO')}
                          className={`rounded-md px-1.5 py-1 text-[9.5px] font-black transition ${
                            selectedLeg?.side === 'NO'
                              ? 'bg-rose-500 text-white shadow-[0_0_10px_rgba(244,63,94,0.4)]'
                              : 'border border-white/10 bg-white/5 text-slate-300 hover:border-rose-500/50 hover:text-rose-200'
                          }`}
                        >
                          DN ↓
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Combined Parlay Quote Banner & Unlimited GC Lock CTA */}
              <div className="rounded-xl border border-amber-400/35 bg-[#070e1a] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-black">
                  <span className="text-amber-200">{parlayQuote.label}</span>
                  {parlayQuote.valid && (
                    <span className="font-mono text-xs text-[#00e701] tabular-nums">
                      Win {formatCredits(round2(parsedStake * parlayQuote.combinedMultiplier))}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                  <span>1.9×^n · 2L +4% · 3L +8% · 4L +13% (Cap {MULTI_PULSE_MAX_COMBINED_MULT}×)</span>
                  <span className="font-mono font-bold text-slate-300">
                    {parlaySelections.length}/{PARLAY_MAX_LEGS} legs
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!canBuy || !parlayQuote.valid}
                  onClick={handlePlaceParlay}
                  className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-black uppercase tracking-wide transition ${
                    canBuy && parlayQuote.valid
                      ? 'bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 text-slate-950 shadow-[0_0_20px_rgba(250,204,21,0.3)] hover:brightness-110 active:scale-[0.99]'
                      : 'cursor-not-allowed border border-white/10 bg-white/5 text-slate-500'
                  }`}
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>
                    {parlayQuote.valid
                      ? `Place ${parlayQuote.legCount}-Leg Multi-Pulse (${formatCredits(parsedStake)})`
                      : 'Pick 2–4 Assets Above'}
                  </span>
                </button>
              </div>
            </div>

            {/* 3. 🔥 STREAK PARLAY LADDER + DOUBLE-OR-NOTHING ROLLOVER */}
            <div className="flex flex-col gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-white">
                  <Flame className="h-3.5 w-3.5 text-amber-400" />
                  <span>Hot-Hand Parlay Streak</span>
                </span>
                <span className="font-mono text-[11px] font-black text-amber-300">
                  Next Win: +{nextWinStreakPreview.bonusPct}%
                </span>
              </div>

              {/* 4-Step Parlay Tier Pills */}
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { req: 2, label: '2W', bonus: '+10%' },
                  { req: 3, label: '3W', bonus: '+25%' },
                  { req: 4, label: '4W', bonus: '+50%' },
                  { req: 5, label: '5W+', bonus: '+100%' },
                ].map((step) => {
                  const unlocked = winStreak >= step.req
                  const isNext = winStreak + 1 === step.req
                  return (
                    <div
                      key={step.req}
                      className={`flex flex-col items-center rounded-xl border py-1.5 font-mono transition ${
                        unlocked
                          ? 'border-amber-400/75 bg-amber-400/20 text-amber-200 shadow-[0_0_12px_rgba(250,204,21,0.18)]'
                          : isNext
                            ? 'border-amber-400/35 bg-amber-500/10 text-amber-100'
                            : 'border-white/10 bg-[var(--bg-canvas)] text-slate-400'
                      }`}
                    >
                      <span className="text-[10px] font-black">{step.label}</span>
                      <span className="text-[11px] font-black">{step.bonus}</span>
                    </div>
                  )
                })}
              </div>

              {/* 1-Click Double-Or-Nothing Rollover Toggle */}
              <button
                type="button"
                role="switch"
                aria-checked={rolloverEnabled}
                onClick={() => {
                  playSound('click')
                  setRolloverEnabled((prev) => {
                    const next = !prev
                    if (!next) pendingRolloverRef.current = null
                    return next
                  })
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                  rolloverEnabled
                    ? 'border-amber-400/70 bg-gradient-to-r from-amber-500/20 to-orange-500/15 text-amber-100'
                    : 'border-white/10 bg-[var(--bg-canvas)] text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Repeat
                    className={`h-4 w-4 shrink-0 ${
                      rolloverEnabled ? 'text-amber-300' : 'text-slate-400'
                    }`}
                  />
                  <div className="flex flex-col">
                    <span className="text-[11px] font-black uppercase tracking-wide">
                      Double-Or-Nothing Rollover
                    </span>
                    <span className="text-[10px] opacity-75">
                      Auto-rides winning payout into next market
                    </span>
                  </div>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                    rolloverEnabled
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-white/10 text-slate-400'
                  }`}
                >
                  {rolloverEnabled ? 'ARMED' : 'OFF'}
                </span>
              </button>

              {/* Unified Odds Mode & RTP Transparency Strip */}
              <div className="flex flex-wrap items-center justify-between gap-1 rounded-xl border border-white/10 bg-[var(--bg-canvas)]/70 px-2.5 py-1.5 text-[10.5px] text-slate-400">
                <span>
                  Odds Mode:{' '}
                  <strong style={{ color: oddsCfg.accentHex }}>{oddsCfg.shortLabel}</strong>
                </span>
                <span className="font-mono font-bold text-slate-300">
                  RTP {effectiveRtpPct.toFixed(2)}%
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* MOBILE (< lg) STICKY BOTTOM DUAL THUMB TRIGGER BAR + EXPANDABLE PARLAY/SIDE-BETS */}
        <div
          aria-label="Mobile quick prediction market bar"
          className="sticky bottom-0 z-30 mt-1 w-full min-w-0 space-y-2 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-12px_30px_rgba(0,0,0,0.5)] backdrop-blur-md lg:hidden"
        >
          <AnimatePresence>
            {mobileParlayOpen && (
              <motion.div
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                className="max-h-[48dvh] space-y-2.5 overflow-y-auto border-b border-[var(--border)] pb-2.5"
              >
                {/* Stake & Window Row */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-300">Stake &amp; Window</span>
                    <span className="font-mono text-[10.5px] font-bold text-slate-300 tabular-nums">
                      Bal {formatCredits(balance)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      step="any"
                      aria-label="Mobile prediction stake in GC"
                      value={stakeInput}
                      onChange={(e) => setStakeInput(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs font-black text-white outline-none"
                    />
                    {quickStakes.map((chip) => (
                      <button
                        key={`mob-pm-s-${chip.label}`}
                        type="button"
                        onClick={() => {
                          playSound('chip', { volumeScale: 0.45 })
                          setStakeInput(String(chip.amount))
                        }}
                        className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 font-mono text-[10px] font-black text-slate-200"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {PULSE_WINDOWS.map((win) => (
                      <button
                        key={`mob-pm-w-${win.id}`}
                        type="button"
                        onClick={() => handleSelectWindow(win.id)}
                        className={`rounded-lg border py-1 text-[10px] font-black uppercase ${
                          windowId === win.id
                            ? 'border-amber-400/70 bg-amber-400/20 text-amber-200'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-400'
                        }`}
                      >
                        {win.id}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Casino Side-Bets: Bullseye & Breakout */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!canBuy}
                    onClick={() => handleBuyTicket('BULLSEYE')}
                    className="flex items-center justify-between rounded-xl border border-cyan-400/45 bg-cyan-950/40 px-2.5 py-2 text-left text-[11px] font-black text-cyan-100 disabled:opacity-45"
                  >
                    <span>🎯 Bullseye</span>
                    <span className="font-mono text-amber-300">
                      {formatMultiplier(sideBetQuotes.bullseyeMultiplier)}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!canBuy}
                    onClick={() => handleBuyTicket('BREAKOUT')}
                    className="flex items-center justify-between rounded-xl border border-fuchsia-400/45 bg-fuchsia-950/40 px-2.5 py-2 text-left text-[11px] font-black text-fuchsia-100 disabled:opacity-45"
                  >
                    <span>🚀 Breakout</span>
                    <span className="font-mono text-amber-300">
                      {formatMultiplier(sideBetQuotes.breakoutMultiplier)}
                    </span>
                  </button>
                </div>

                {/* Multi-Asset Parlay Slip */}
                <div className="space-y-1.5 rounded-xl border border-amber-400/35 bg-[#09111f] p-2">
                  <div className="flex items-center justify-between text-[10.5px] font-black text-amber-200">
                    <span>⚡ Multi-Asset Parlay ({parlaySelections.length}/{PARLAY_MAX_LEGS})</span>
                    <button
                      type="button"
                      onClick={applyMomentumParlayPreset}
                      className="rounded border border-amber-400/45 bg-amber-400/15 px-1.5 py-0.5 text-[9.5px] text-amber-200"
                    >
                      3-Leg Auto
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {LIVE_ASSETS.map((item) => {
                      const sel = parlaySelections.find((s) => s.assetId === item.id)
                      return (
                        <div
                          key={`mob-pl-${item.id}`}
                          className="flex items-center justify-between gap-1 rounded-lg border border-white/10 bg-[var(--bg-canvas)] px-1.5 py-1"
                        >
                          <span className="truncate text-[9.5px] font-black text-white">{item.id}</span>
                          <div className="flex gap-0.5">
                            <button
                              type="button"
                              onClick={() => toggleParlayLeg(item.id, 'YES')}
                              className={`rounded px-1 py-0.5 text-[8.5px] font-black ${
                                sel?.side === 'YES' ? 'bg-[#00e701] text-slate-950' : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              Y
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleParlayLeg(item.id, 'NO')}
                              className={`rounded px-1 py-0.5 text-[8.5px] font-black ${
                                sel?.side === 'NO' ? 'bg-rose-500 text-white' : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              N
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={!canBuy || !parlayQuote.valid}
                    onClick={handlePlaceParlay}
                    className="flex w-full items-center justify-center gap-1 rounded-lg bg-amber-400 py-1.5 text-[11px] font-black uppercase text-slate-950 disabled:opacity-40"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    <span>
                      {parlayQuote.valid
                        ? `Lock ${parlayQuote.legCount}L Parlay · ${formatMultiplier(parlayQuote.combinedMultiplier)}`
                        : 'Pick 2–4 Assets'}
                    </span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact Stake & Window Pill + ⚡ Parlay / Side-Bets Toggle */}
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setMobileParlayOpen((v) => !v)
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-2.5 py-1.5 text-left"
            >
              <span className="truncate font-mono text-[11px] font-black text-white tabular-nums">
                {formatCredits(parsedStake)} · {windowId}
              </span>
              <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9.5px] font-black text-amber-200 tabular-nums">
                {roundPhase === 'settled' ? '00:00' : formatMarketClock(remainingSec)}
              </span>
            </button>

            <button
              type="button"
              aria-expanded={mobileParlayOpen}
              onClick={() => {
                playSound('click')
                setMobileParlayOpen((v) => !v)
              }}
              className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-black transition ${
                mobileParlayOpen
                  ? 'border-amber-400/80 bg-amber-400/20 text-amber-200'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-amber-200'
              }`}
            >
              <span>⚡ Parlay / Side-Bets</span>
            </button>
          </div>

          {/* Giant Dual Thumb Triggers: YES ↑ & NO ↓ */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!canBuy}
              onClick={() => handleBuyTicket('YES')}
              className="flex min-h-[48px] min-w-0 items-center justify-between gap-1 rounded-xl border border-[#00e701]/70 bg-gradient-to-b from-[#00e701] to-[#00c74d] px-3 py-2 text-[#041d08] shadow-[0_6px_20px_rgba(0,231,1,0.28)] active:scale-[0.98] disabled:opacity-45"
            >
              <span className="truncate text-sm font-black">YES ↑</span>
              <span className="shrink-0 rounded bg-black/15 px-1.5 py-0.5 font-mono text-[11px] font-black tabular-nums">
                {pricing.yesCents}¢ · {formatMultiplier(pricing.yesMultiplier)}
              </span>
            </button>
            <button
              type="button"
              disabled={!canBuy}
              onClick={() => handleBuyTicket('NO')}
              className="flex min-h-[48px] min-w-0 items-center justify-between gap-1 rounded-xl border border-rose-400/70 bg-gradient-to-b from-[#fb7185] to-[#e11d48] px-3 py-2 text-white shadow-[0_6px_20px_rgba(244,63,94,0.3)] active:scale-[0.98] disabled:opacity-45"
            >
              <span className="truncate text-sm font-black">NO ↓</span>
              <span className="shrink-0 rounded bg-black/20 px-1.5 py-0.5 font-mono text-[11px] font-black tabular-nums">
                {pricing.noCents}¢ · {formatMultiplier(pricing.noMultiplier)}
              </span>
            </button>
          </div>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug={'pulse-markets' as GameSlug}
        gameTitle="Pulse Markets 5M"
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        isMidGame={false}
        roundKey={bigWin?.roundKey}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default PulseMarketsGame
