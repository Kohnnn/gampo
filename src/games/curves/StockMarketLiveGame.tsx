import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Briefcase,
  CheckCircle2,
  Flame,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Square,
  TrendingDown,
  TrendingUp,
  WifiOff,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { getGame } from '../../core/catalog'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import {
  formatAssetPrice,
  LIVE_ASSET_MAP,
  useLiveMarketFeed,
  type LiveAssetId,
  type LiveTickEvent,
  type MarketCandle,
} from '../../core/liveMarketFeed'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextFloat } from '../../core/rng'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'
import { useWalletStore, walletStore } from '../../core/walletStore'

const GAME_SLUG = 'stock-market-live' as GameSlug
const CATALOG_BASE_RTP_PCT = getGame(GAME_SLUG).rtpPct
const STUDIO_PROFIT_COMMISSION = 0.01 // 1% studio execution commission on net profit at Collect Portfolio
const HISTORY_CANDLE_LIMIT = 20
const LIVE_ROUND_MS = 15_000
const NORMAL_ROUND_MS = 5000
const TURBO_ROUND_MS = 1500
const AUTO_RIDE_PAUSE_LIVE_MS = 2200
const AUTO_RIDE_PAUSE_NORMAL_MS = 1800
const AUTO_RIDE_PAUSE_TURBO_MS = 700
const TICK_WAYPOINTS = 18

export type MarketDirection = 'UP' | 'DOWN'
type StockFeedMode = 'live' | 'sim'
type RoundPhase = 'idle' | 'live' | 'cooldown'

const STOCK_LIVE_ASSETS: readonly LiveAssetId[] = ['BTC', 'ETH', 'SOL', 'GOLD']

/**
 * Real-time volatility scaling multipliers so genuine 15-second crypto & bullion
 * price moves (e.g. ±0.05% BTC) map transparently into exciting ±1%..±100%
 * Practice GC portfolio candle moves.
 */
const LIVE_VOL_AMPLIFIER: Record<LiveAssetId, number> = {
  BTC: 600,
  ETH: 500,
  SOL: 400,
  GOLD: 850,
  BNB: 550,
  DOGE: 360,
}

export interface FinishedCandle {
  id: string
  roundNumber: number
  closePct: number // -100 to +100
  highPct: number
  lowPct: number
  tradedDirection?: MarketDirection
  wonTrade?: boolean
  assetId?: LiveAssetId
  openPrice?: number
  closePrice?: number
  rawDeltaPct?: number
}

interface LiveCandleAnim {
  roundNumber: number
  startedAt: number
  durationMs: number
  isLiveMarket: boolean
  assetId: LiveAssetId
  openPrice: number
  livePrice: number
  rawDeltaPct: number
  waypoints: number[] // used in SIM TURBO mode
  closePct: number
  highPct: number
  lowPct: number
  currentPct: number
  runningHigh: number
  runningLow: number
  direction: MarketDirection
  mode: 'portfolio' | 'instant'
  instantStake: number
}

interface SettlementBurst {
  startedAt: number
  positive: boolean
  label: string
  sublabel: string
  closePct: number
}

interface QuickStakePreset {
  label: string
  amount: number
  isPct?: boolean
}

function formatUsdQuote(value: number, decimals: number): string {
  return `$${formatAssetPrice(value, decimals)}`
}

function computeScaledLiveReturn(
  openPrice: number,
  currentPrice: number,
  assetId: LiveAssetId,
): { rawDeltaPct: number; scaledPct: number } {
  if (openPrice <= 0 || !Number.isFinite(currentPrice)) {
    return { rawDeltaPct: 0, scaledPct: 0 }
  }
  const rawDeltaPct = ((currentPrice - openPrice) / openPrice) * 100
  const amp = LIVE_VOL_AMPLIFIER[assetId] ?? 500
  const scaledPct = round2(Math.max(-100, Math.min(100, rawDeltaPct * amp)))
  return { rawDeltaPct, scaledPct }
}

function mapLiveCandlesToHistory(
  rawCandles: readonly MarketCandle[],
  assetId: LiveAssetId,
): FinishedCandle[] {
  const slice = rawCandles.slice(-HISTORY_CANDLE_LIMIT)
  // 1-minute candles span 4x longer than 15s rounds -> use 0.28x of the 15s amplifier for historical backdrop
  const historyAmp = (LIVE_VOL_AMPLIFIER[assetId] ?? 500) * 0.28
  return slice.map((c, idx) => {
    const base = c.open > 0 ? c.open : Math.max(1e-6, c.close)
    const rawClosePct = ((c.close - base) / base) * 100
    const rawHighPct = ((c.high - base) / base) * 100
    const rawLowPct = ((c.low - base) / base) * 100
    const closePct = round2(Math.max(-98, Math.min(98, rawClosePct * historyAmp)))
    const highPct = round2(Math.max(0, closePct, Math.min(100, rawHighPct * historyAmp)))
    const lowPct = round2(Math.min(0, closePct, Math.max(-100, rawLowPct * historyAmp)))
    return {
      id: `live-hist-${assetId}-${c.time}-${idx}`,
      roundNumber: idx + 1,
      closePct,
      highPct,
      lowPct,
      assetId,
      openPrice: c.open,
      closePrice: c.close,
      rawDeltaPct: rawClosePct,
    }
  })
}

function getAdaptiveQuickStakes(balance: number): QuickStakePreset[] {
  const safeCap = Math.max(1, balance)
  const raw: QuickStakePreset[] =
    balance >= 1_000_000
      ? [
          { label: '1K', amount: 1_000 },
          { label: '10K', amount: 10_000 },
          { label: '50K', amount: 50_000 },
          { label: '100K', amount: 100_000 },
          { label: '1%', amount: Math.max(1, Math.round(balance * 0.01)), isPct: true },
          { label: '5%', amount: Math.max(1, Math.round(balance * 0.05)), isPct: true },
        ]
      : [
          { label: '10', amount: 10 },
          { label: '50', amount: 50 },
          { label: '250', amount: 250 },
          { label: '1K', amount: 1_000 },
        ]

  return raw.map((chip) => ({
    ...chip,
    amount: round2(Math.min(safeCap, Math.max(1, chip.amount))),
  }))
}

function formatSignedPct(value: number, decimals = 1): string {
  const safe = Number.isFinite(value) ? value : 0
  const sign = safe > 0 ? '+' : ''
  return `${sign}${safe.toFixed(decimals)}%`
}

/**
 * Samples a single SIM TURBO candle closing cleanly in [-100%, +100%],
 * exclusively driven by provably-fair `nextFloat`.
 */
function sampleCandleRound(
  roundNumber: number,
  chosenDir: MarketDirection,
  effectiveRtpPct: number,
): {
  closePct: number
  highPct: number
  lowPct: number
  waypoints: number[]
} {
  const uDir = nextFloat(`stock-market:dir:${roundNumber}`)
  const uMag = nextFloat(`stock-market:mag:${roundNumber}`)
  const uWickHi = nextFloat(`stock-market:wick-hi:${roundNumber}`)
  const uWickLo = nextFloat(`stock-market:wick-lo:${roundNumber}`)

  const expectedMeanMove = 0.02 + 0.98 / 2.65 // ~0.389811
  const targetRtp = Math.max(0.9, Math.min(0.996, effectiveRtpPct / 100))
  const pMatch = Math.max(
    0.42,
    Math.min(
      0.5,
      (1 - Math.max(0, 1 - targetRtp) / expectedMeanMove) / (2 - STUDIO_PROFIT_COMMISSION),
    ),
  )

  const matched = uDir < pMatch
  const magnitudeRatio = 0.02 + 0.98 * Math.pow(uMag, 1.65)
  const rawPct = Math.min(100, Math.max(1, round2(magnitudeRatio * 100)))
  const directionSign = chosenDir === 'UP' ? (matched ? 1 : -1) : matched ? -1 : 1
  const closePct = round2(directionSign * rawPct)

  const waypoints: number[] = [0]
  let runningHigh = Math.max(0, closePct)
  let runningLow = Math.min(0, closePct)
  const volatilityScale = Math.max(14, Math.abs(closePct) * 0.55)

  for (let i = 1; i < TICK_WAYPOINTS; i += 1) {
    const t = i / TICK_WAYPOINTS
    const uStep = nextFloat(`stock-market:wp:${roundNumber}:${i}`)
    const noise = (uStep * 2 - 1) * volatilityScale * Math.sin(t * Math.PI)
    const drift = closePct * Math.pow(t, 1.15)
    const val = Math.max(-99, Math.min(99, round2(drift + noise)))
    waypoints.push(val)
    if (val > runningHigh) runningHigh = val
    if (val < runningLow) runningLow = val
  }
  waypoints.push(closePct)

  const extraUpWick = uWickHi * 11
  const extraDownWick = uWickLo * 11
  const highPct = Math.min(100, round2(Math.max(runningHigh, 0, closePct) + extraUpWick))
  const lowPct = Math.max(-100, round2(Math.min(runningLow, 0, closePct) - extraDownWick))

  return { closePct, highPct, lowPct, waypoints }
}

function buildInitialSimCandles(): FinishedCandle[] {
  const seedCandles: FinishedCandle[] = []
  for (let i = 1; i <= HISTORY_CANDLE_LIMIT; i += 1) {
    const uDir = nextFloat(`stock-market:init:dir:${i}`)
    const uMag = nextFloat(`stock-market:init:mag:${i}`)
    const uHi = nextFloat(`stock-market:init:hi:${i}`)
    const uLo = nextFloat(`stock-market:init:lo:${i}`)
    const mag = Math.min(95, Math.max(3, round2((0.03 + 0.92 * Math.pow(uMag, 1.75)) * 100)))
    const closePct = uDir >= 0.5 ? mag : -mag
    const highPct = Math.min(100, round2(Math.max(0, closePct) + 3 + uHi * 14))
    const lowPct = Math.max(-100, round2(Math.min(0, closePct) - 3 - uLo * 14))
    seedCandles.push({
      id: `init-candle-${i}`,
      roundNumber: i,
      closePct,
      highPct,
      lowPct,
    })
  }
  return seedCandles
}

function SessionSparkline({ points }: { points: readonly number[] }) {
  const width = 320
  const height = 74
  const padX = 8
  const padY = 10

  const series = points.length >= 2 ? points : [0, ...(points.length === 1 ? points : [0])]
  const minVal = Math.min(0, ...series)
  const maxVal = Math.max(0, ...series)
  const span = Math.max(10, maxVal - minVal)
  const latest = series[series.length - 1] ?? 0
  const isPositive = latest >= 0

  const toX = (idx: number) =>
    padX + (idx / Math.max(1, series.length - 1)) * (width - padX * 2)
  const toY = (v: number) =>
    padY + (1 - (v - minVal) / span) * (height - padY * 2)

  const zeroY = toY(0)
  const linePath = series
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`)
    .join(' ')
  const areaPath = `${linePath} L ${toX(series.length - 1).toFixed(1)} ${zeroY.toFixed(1)} L ${toX(0).toFixed(1)} ${zeroY.toFixed(1)} Z`

  const strokeHex = isPositive ? '#10e87b' : '#fb5672'

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-[74px] w-full overflow-visible"
      role="img"
      aria-label={`Session P&L sparkline, current net ${formatCompactGc(latest)}`}
    >
      <defs>
        <linearGradient id="sm-spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeHex} stopOpacity="0.34" />
          <stop offset="100%" stopColor={strokeHex} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <line
        x1={padX}
        y1={zeroY}
        x2={width - padX}
        y2={zeroY}
        stroke="rgba(148,163,184,0.35)"
        strokeWidth="1"
        strokeDasharray="4 4"
      />
      <path d={areaPath} fill="url(#sm-spark-fill)" />
      <path
        d={linePath}
        fill="none"
        stroke={strokeHex}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={toX(series.length - 1)}
        cy={toY(latest)}
        r="3.8"
        fill="#ffffff"
        stroke={strokeHex}
        strokeWidth="2"
      />
    </svg>
  )
}

export function StockMarketLiveGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(CATALOG_BASE_RTP_PCT, oddsMode)

  const [feedMode, setFeedMode] = useState<StockFeedMode>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'sim' : 'live',
  )
  const [liveAssetId, setLiveAssetId] = useState<LiveAssetId>('BTC')

  const [speedMode, setSpeedMode] = useState<'normal' | 'turbo'>(() =>
    storeTurbo ? 'turbo' : 'normal',
  )
  useEffect(() => {
    setSpeedMode(storeTurbo ? 'turbo' : 'normal')
  }, [storeTurbo])
  const isTurbo = speedMode === 'turbo'
  const [autoRide, setAutoRide] = useState(false)

  const [direction, setDirection] = useState<MarketDirection>('UP')
  const [stakeInput, setStakeInput] = useState<number>(() => (balance >= 1_000_000 ? 10_000 : 50))
  const [portfolioValue, setPortfolioValue] = useState<number>(0)
  const [portfolioInvested, setPortfolioInvested] = useState<number>(0)
  const [candlesRidden, setCandlesRidden] = useState<number>(0)

  const [roundPhase, setRoundPhase] = useState<RoundPhase>('idle')
  const [livePctDisplay, setLivePctDisplay] = useState<number>(0)
  const [progressPct, setProgressPct] = useState<number>(0)
  const [roundRemainingSec, setRoundRemainingSec] = useState<number>(0)
  const [cooldownLeftMs, setCooldownLeftMs] = useState<number>(0)

  const [roundOpenPrice, setRoundOpenPrice] = useState<number | null>(null)
  const [roundRawDeltaPct, setRoundRawDeltaPct] = useState<number>(0)

  const [candles, setCandles] = useState<FinishedCandle[]>(() => buildInitialSimCandles())
  const [sessionPnlHistory, setSessionPnlHistory] = useState<number[]>([0])
  const [results, setResults] = useState<BetResult[]>([])
  const [statusMessage, setStatusMessage] = useState(
    'Allocate Practice GC to Portfolio or press Space for a 1-Click Live Candle Trade',
  )
  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [selectedCandle, setSelectedCandle] = useState<FinishedCandle | null>(null)

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])
  const activeAsset = LIVE_ASSET_MAP[liveAssetId]
  const isLiveFeedMode = feedMode === 'live'
  const liveVolAmp = LIVE_VOL_AMPLIFIER[liveAssetId]

  // Refs for 60fps Canvas rendering & safe async callbacks
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const candlesRef = useRef<FinishedCandle[]>(candles)
  const liveAnimRef = useRef<LiveCandleAnim | null>(null)
  const burstRef = useRef<SettlementBurst | null>(null)
  const roundSeqRef = useRef<number>(HISTORY_CANDLE_LIMIT)
  const portfolioValueRef = useRef<number>(portfolioValue)
  const portfolioInvestedRef = useRef<number>(portfolioInvested)
  const candlesRiddenRef = useRef<number>(candlesRidden)
  const directionRef = useRef<MarketDirection>(direction)
  const autoRideRef = useRef<boolean>(autoRide)
  const isTurboRef = useRef<boolean>(isTurbo)
  const feedModeRef = useRef<StockFeedMode>(feedMode)
  const liveAssetIdRef = useRef<LiveAssetId>(liveAssetId)
  const liveSpotPriceRef = useRef<number>(LIVE_ASSET_MAP.BTC.fallbackBasePrice)
  const effectiveRtpRef = useRef<number>(effectiveRtpPct)
  const seededLiveHistoryAssetRef = useRef<string | null>(null)
  const cooldownTimerRef = useRef<number | null>(null)
  const cooldownTickRef = useRef<number | null>(null)
  const settleTimerRef = useRef<number | null>(null)

  candlesRef.current = candles
  portfolioValueRef.current = portfolioValue
  portfolioInvestedRef.current = portfolioInvested
  candlesRiddenRef.current = candlesRidden
  directionRef.current = direction
  autoRideRef.current = autoRide
  isTurboRef.current = isTurbo
  feedModeRef.current = feedMode
  liveAssetIdRef.current = liveAssetId
  effectiveRtpRef.current = effectiveRtpPct

  // Low-latency real-time tick receiver for active 15s live market candles
  const handleLiveTick = useCallback((tick: LiveTickEvent) => {
    if (feedModeRef.current !== 'live' || tick.assetId !== liveAssetIdRef.current) return
    liveSpotPriceRef.current = tick.price

    const anim = liveAnimRef.current
    if (anim && anim.isLiveMarket && anim.assetId === tick.assetId) {
      const { rawDeltaPct, scaledPct } = computeScaledLiveReturn(
        anim.openPrice,
        tick.price,
        anim.assetId,
      )
      anim.livePrice = tick.price
      anim.rawDeltaPct = rawDeltaPct
      anim.currentPct = scaledPct
      anim.closePct = scaledPct
      if (scaledPct > anim.runningHigh) anim.runningHigh = scaledPct
      if (scaledPct < anim.runningLow) anim.runningLow = scaledPct
      anim.highPct = anim.runningHigh
      anim.lowPct = anim.runningLow
    }
  }, [])

  const liveFeed = useLiveMarketFeed(liveAssetId, isLiveFeedMode, {
    onTick: handleLiveTick,
  })

  // Keep liveSpotPriceRef & initial 20-candle history synced with live market feed
  useEffect(() => {
    if (!isLiveFeedMode) return
    if (liveFeed.assetId !== liveAssetId) return
    liveSpotPriceRef.current = liveFeed.price

    const anim = liveAnimRef.current
    if (anim && anim.isLiveMarket && anim.assetId === liveAssetId) {
      const { rawDeltaPct, scaledPct } = computeScaledLiveReturn(
        anim.openPrice,
        liveFeed.price,
        anim.assetId,
      )
      anim.livePrice = liveFeed.price
      anim.rawDeltaPct = rawDeltaPct
      anim.currentPct = scaledPct
      anim.closePct = scaledPct
      if (scaledPct > anim.runningHigh) anim.runningHigh = scaledPct
      if (scaledPct < anim.runningLow) anim.runningLow = scaledPct
      anim.highPct = anim.runningHigh
      anim.lowPct = anim.runningLow
    }

    // Seed 20-bar chart with real asset candles once per asset switch (when not actively ticking)
    const seedKey = `${liveAssetId}:${liveFeed.status === 'connecting' ? 'init' : 'ready'}`
    if (
      !liveAnimRef.current &&
      liveFeed.candles.length > 0 &&
      seededLiveHistoryAssetRef.current !== seedKey &&
      (seededLiveHistoryAssetRef.current === null ||
        !seededLiveHistoryAssetRef.current.startsWith(`${liveAssetId}:ready`))
    ) {
      seededLiveHistoryAssetRef.current = seedKey
      const mapped = mapLiveCandlesToHistory(liveFeed.candles, liveAssetId)
      if (mapped.length > 0) {
        setCandles(mapped)
        roundSeqRef.current = mapped.length
      }
    }
  }, [isLiveFeedMode, liveAssetId, liveFeed.assetId, liveFeed.candles, liveFeed.price, liveFeed.status])

  // Reset history cleanly when switching back to SIM TURBO mode
  useEffect(() => {
    if (isLiveFeedMode) return
    seededLiveHistoryAssetRef.current = null
    setRoundOpenPrice(null)
    setRoundRawDeltaPct(0)
    const simCandles = buildInitialSimCandles()
    setCandles(simCandles)
    roundSeqRef.current = simCandles.length
  }, [isLiveFeedMode])

  const clearScheduledTimers = useCallback(() => {
    if (cooldownTimerRef.current !== null) {
      window.clearTimeout(cooldownTimerRef.current)
      cooldownTimerRef.current = null
    }
    if (cooldownTickRef.current !== null) {
      window.clearInterval(cooldownTickRef.current)
      cooldownTickRef.current = null
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
  }, [])

  // Clean up timers & protect any uncollected Practice GC portfolio if navigating away
  useEffect(() => {
    return () => {
      clearScheduledTimers()
      const stranded = portfolioValueRef.current
      if (stranded > 0) {
        portfolioValueRef.current = 0
        walletStore.getState().creditReturn(round2(stranded), GAME_SLUG, {
          action: 'auto-return-unmount',
        })
      }
    }
  }, [clearScheduledTimers])

  // Compute Bull vs Bear sentiment meter from recent 20 candles
  const sentiment = useMemo(() => {
    let bulls = 0
    let bears = 0
    let sumPct = 0
    for (const c of candles) {
      if (c.closePct >= 0) bulls += 1
      else bears += 1
      sumPct += c.closePct
    }
    const total = Math.max(1, bulls + bears)
    const bullPct = Math.round((bulls / total) * 100)
    const bearPct = 100 - bullPct
    const avgPct = round2(sumPct / total)
    return { bulls, bears, bullPct, bearPct, avgPct }
  }, [candles])

  // Portfolio live valuation metrics
  const portfolioPnl = useMemo(
    () => round2(portfolioValue - portfolioInvested),
    [portfolioInvested, portfolioValue],
  )
  const portfolioRoiPct = useMemo(
    () => (portfolioInvested > 0 ? round2((portfolioPnl / portfolioInvested) * 100) : 0),
    [portfolioInvested, portfolioPnl],
  )
  const collectPreview = useMemo(() => {
    if (portfolioValue <= 0) {
      return { gross: 0, netProfit: 0, commission: 0, netCollect: 0 }
    }
    const netProfit = Math.max(0, round2(portfolioValue - portfolioInvested))
    const commission = round2(netProfit * STUDIO_PROFIT_COMMISSION)
    const netCollect = round2(Math.max(0, portfolioValue - commission))
    return { gross: portfolioValue, netProfit, commission, netCollect }
  }, [portfolioInvested, portfolioValue])

  const changeStake = useCallback(
    (nextVal: number) => {
      if (!Number.isFinite(nextVal)) {
        setStakeInput(1)
        return
      }
      const cap = Math.max(1, balance)
      setStakeInput(round2(Math.min(cap, Math.max(1, nextVal))))
    },
    [balance],
  )

  const safeStake = round2(Math.min(Math.max(1, stakeInput), Math.max(1, balance)))

  const pushSessionPnlDelta = useCallback((deltaGc: number) => {
    setSessionPnlHistory((prev) => {
      const last = prev[prev.length - 1] ?? 0
      return [...prev, round2(last + deltaGc)].slice(-40)
    })
  }, [])

  const startCandleRef = useRef<(mode: 'portfolio' | 'instant', instantStake?: number) => void>(
    () => {},
  )

  const scheduleAutoRideNext = useCallback(() => {
    clearScheduledTimers()
    if (!autoRideRef.current || portfolioValueRef.current < 0.01) {
      setRoundPhase('idle')
      setCooldownLeftMs(0)
      return
    }
    const pauseMs =
      feedModeRef.current === 'live'
        ? AUTO_RIDE_PAUSE_LIVE_MS
        : isTurboRef.current
          ? AUTO_RIDE_PAUSE_TURBO_MS
          : AUTO_RIDE_PAUSE_NORMAL_MS
    const startedAt = performance.now()
    setRoundPhase('cooldown')
    setCooldownLeftMs(pauseMs)

    cooldownTickRef.current = window.setInterval(() => {
      const left = Math.max(0, Math.round(pauseMs - (performance.now() - startedAt)))
      setCooldownLeftMs(left)
    }, 80)

    cooldownTimerRef.current = window.setTimeout(() => {
      clearScheduledTimers()
      setCooldownLeftMs(0)
      if (autoRideRef.current && portfolioValueRef.current >= 0.01) {
        startCandleRef.current('portfolio')
      } else {
        setRoundPhase('idle')
      }
    }, pauseMs)
  }, [clearScheduledTimers])

  const startCandleRound = useCallback(
    (mode: 'portfolio' | 'instant', instantStake = 0) => {
      if (liveAnimRef.current) return
      clearScheduledTimers()

      if (mode === 'portfolio' && portfolioValueRef.current < 0.01) {
        playSound('lose')
        setStatusMessage('Allocate Practice GC into your Portfolio before running a candle')
        return
      }

      const activeDirection = directionRef.current
      const usingLiveMarket = feedModeRef.current === 'live'
      const chosenAssetId = liveAssetIdRef.current
      const assetMeta = LIVE_ASSET_MAP[chosenAssetId]

      roundSeqRef.current += 1
      const roundNumber = roundSeqRef.current

      let durationMs: number
      let anim: LiveCandleAnim

      if (usingLiveMarket) {
        const openPrice = liveSpotPriceRef.current
        durationMs = LIVE_ROUND_MS
        setRoundOpenPrice(openPrice)
        setRoundRawDeltaPct(0)

        anim = {
          roundNumber,
          startedAt: performance.now(),
          durationMs,
          isLiveMarket: true,
          assetId: chosenAssetId,
          openPrice,
          livePrice: openPrice,
          rawDeltaPct: 0,
          waypoints: [0, 0],
          closePct: 0,
          highPct: 0,
          lowPct: 0,
          currentPct: 0,
          runningHigh: 0,
          runningLow: 0,
          direction: activeDirection,
          mode,
          instantStake,
        }
      } else {
        const sample = sampleCandleRound(roundNumber, activeDirection, effectiveRtpRef.current)
        durationMs = reducedMotion
          ? 450
          : isTurboRef.current
            ? TURBO_ROUND_MS
            : NORMAL_ROUND_MS
        setRoundOpenPrice(null)
        setRoundRawDeltaPct(0)

        anim = {
          roundNumber,
          startedAt: performance.now(),
          durationMs,
          isLiveMarket: false,
          assetId: chosenAssetId,
          openPrice: 0,
          livePrice: 0,
          rawDeltaPct: 0,
          waypoints: sample.waypoints,
          closePct: sample.closePct,
          highPct: sample.highPct,
          lowPct: sample.lowPct,
          currentPct: 0,
          runningHigh: 0,
          runningLow: 0,
          direction: activeDirection,
          mode,
          instantStake,
        }
      }

      liveAnimRef.current = anim
      setRoundPhase('live')
      setLivePctDisplay(0)
      setProgressPct(0)
      setRoundRemainingSec(durationMs / 1000)
      setHostMood('deal')
      setHostCallout(
        usingLiveMarket
          ? `${assetMeta.shortLabel} 15s ${activeDirection === 'UP' ? 'BULL ▲' : 'BEAR ▼'}`
          : activeDirection === 'UP'
            ? 'BULL POSITION LOCKED ▲'
            : 'BEAR POSITION LOCKED ▼',
      )
      setStatusMessage(
        usingLiveMarket
          ? `15s Live ${assetMeta.pairLabel} Candle #${roundNumber} · Open ${formatUsdQuote(anim.openPrice, assetMeta.decimals)} · Riding ${activeDirection === 'UP' ? 'UP ▲' : 'DOWN ▼'}…`
          : `Candle #${roundNumber} LIVE · Riding ${activeDirection === 'UP' ? 'UP (BULL ▲)' : 'DOWN (BEAR ▼)'}…`,
      )
      playSound('tick')

      settleTimerRef.current = window.setTimeout(() => {
        const activeAnim = liveAnimRef.current
        if (!activeAnim) return
        liveAnimRef.current = null
        settleTimerRef.current = null

        let finalPct = activeAnim.closePct
        let finalHigh = activeAnim.highPct
        let finalLow = activeAnim.lowPct
        let finalClosePrice = activeAnim.livePrice
        let finalRawDelta = activeAnim.rawDeltaPct

        if (activeAnim.isLiveMarket) {
          finalClosePrice = liveSpotPriceRef.current
          const computed = computeScaledLiveReturn(
            activeAnim.openPrice,
            finalClosePrice,
            activeAnim.assetId,
          )
          finalRawDelta = computed.rawDeltaPct
          finalPct = computed.scaledPct
          finalHigh = Math.max(activeAnim.runningHigh, finalPct, 0)
          finalLow = Math.min(activeAnim.runningLow, finalPct, 0)
          setRoundRawDeltaPct(finalRawDelta)
        }

        const matched =
          (activeAnim.direction === 'UP' && finalPct > 0) ||
          (activeAnim.direction === 'DOWN' && finalPct < 0)
        const signedImpactRatio =
          activeAnim.direction === 'UP' ? finalPct / 100 : -finalPct / 100

        const finished: FinishedCandle = {
          id: `candle-${Date.now()}-${activeAnim.roundNumber}`,
          roundNumber: activeAnim.roundNumber,
          closePct: finalPct,
          highPct: finalHigh,
          lowPct: finalLow,
          tradedDirection: activeAnim.direction,
          wonTrade: matched,
          assetId: activeAnim.isLiveMarket ? activeAnim.assetId : undefined,
          openPrice: activeAnim.isLiveMarket ? activeAnim.openPrice : undefined,
          closePrice: activeAnim.isLiveMarket ? finalClosePrice : undefined,
          rawDeltaPct: activeAnim.isLiveMarket ? finalRawDelta : undefined,
        }
        setCandles((prev) => [...prev, finished].slice(-HISTORY_CANDLE_LIMIT))
        setSelectedCandle(finished)
        setLivePctDisplay(finalPct)
        setProgressPct(100)
        setRoundRemainingSec(0)

        if (activeAnim.mode === 'instant') {
          const grossFactor = Math.max(0, 1 + signedImpactRatio)
          const grossReturn = round2(activeAnim.instantStake * grossFactor)
          const profit = Math.max(0, round2(grossReturn - activeAnim.instantStake))
          const commission = round2(profit * STUDIO_PROFIT_COMMISSION)
          const finalReturn = round2(Math.max(0, grossReturn - commission))
          const net = round2(finalReturn - activeAnim.instantStake)
          const mult = activeAnim.instantStake > 0 ? round2(finalReturn / activeAnim.instantStake) : 0

          if (finalReturn > 0) {
            creditReturn(finalReturn, GAME_SLUG, {
              mode: activeAnim.isLiveMarket ? 'instant-live-feed' : 'instant',
              assetId: activeAnim.isLiveMarket ? activeAnim.assetId : 'SIM',
              roundNumber: activeAnim.roundNumber,
              direction: activeAnim.direction,
              closePct: finalPct,
              commission,
              multiplier: mult,
            })
          }

          pushSessionPnlDelta(net)

          const betRes: BetResult = {
            id: finished.id,
            game: GAME_SLUG,
            stake: activeAnim.instantStake,
            payout: finalReturn,
            net,
            multiplier: mult,
            won: net > 0,
            createdAt: Date.now(),
            meta: {
              mode: activeAnim.isLiveMarket ? 'live-15s' : 'instant',
              assetId: activeAnim.isLiveMarket ? activeAnim.assetId : 'SIM',
              direction: activeAnim.direction,
              closePct: finalPct,
            },
          }
          setResults((prev) => [betRes, ...prev].slice(0, 12))

          burstRef.current = {
            startedAt: performance.now(),
            positive: net >= 0,
            label: `${formatSignedPct(finalPct)} CLOSE`,
            sublabel: `${net >= 0 ? '+' : ''}${formatCompactGc(net)}`,
            closePct: finalPct,
          }

          if (net > 0) {
            playSound(mult >= 1.75 ? 'bigwin' : 'win')
            setHostMood(mult >= 1.75 ? 'bigwin' : 'win')
            setHostCallout(
              `${activeAnim.direction === 'UP' ? 'BULL' : 'BEAR'} HIT ${formatSignedPct(finalPct)}!`,
            )
            setStatusMessage(
              `1-Click Trade Closed ${formatSignedPct(finalPct)} · Returned ${formatCompactGc(finalReturn)} (+${formatCompactGc(net)})`,
            )
          } else if (net === 0) {
            playSound('click')
            setHostMood('idle')
            setHostCallout('FLAT CLOSE · 0.0%')
            setStatusMessage(
              `Candle Closed Flat (0.0%) · Stake ${formatCompactGc(finalReturn)} Returned`,
            )
          } else {
            playSound('lose')
            setHostMood('bust')
            setHostCallout(`REVERSED ${formatSignedPct(finalPct)}`)
            setStatusMessage(
              `1-Click Trade Closed ${formatSignedPct(finalPct)} · Returned ${formatCompactGc(finalReturn)} (${formatCompactGc(net)})`,
            )
          }
          setRoundPhase('idle')
          return
        }

        // Compounding Portfolio Mode
        const prevVal = portfolioValueRef.current
        const nextVal = round2(Math.max(0, prevVal * (1 + signedImpactRatio)))
        const deltaGc = round2(nextVal - prevVal)
        const wiped = nextVal < 0.01
        const finalPortfolio = wiped ? 0 : nextVal

        portfolioValueRef.current = finalPortfolio
        setPortfolioValue(finalPortfolio)

        const nextRidden = candlesRiddenRef.current + 1
        candlesRiddenRef.current = nextRidden
        setCandlesRidden(nextRidden)

        burstRef.current = {
          startedAt: performance.now(),
          positive: deltaGc >= 0,
          label: wiped ? 'PORTFOLIO WIPED (-100%)' : `${formatSignedPct(finalPct)} CANDLE`,
          sublabel: `${deltaGc >= 0 ? '+' : ''}${formatCompactGc(deltaGc)}`,
          closePct: finalPct,
        }

        if (wiped) {
          const lostInvested = portfolioInvestedRef.current
          portfolioInvestedRef.current = 0
          setPortfolioInvested(0)
          candlesRiddenRef.current = 0
          setCandlesRidden(0)
          setAutoRide(false)
          autoRideRef.current = false
          pushSessionPnlDelta(-lostInvested)

          const wipeRes: BetResult = {
            id: finished.id,
            game: GAME_SLUG,
            stake: lostInvested,
            payout: 0,
            net: -lostInvested,
            multiplier: 0,
            won: false,
            createdAt: Date.now(),
            meta: { mode: 'portfolio-wipeout', closePct: finalPct },
          }
          setResults((prev) => [wipeRes, ...prev].slice(0, 12))
          playSound('explode')
          setHostMood('bust')
          setHostCallout('MAX DRAWDOWN -100%!')
          setStatusMessage('Portfolio hit -100% stop · Allocate new Practice GC to enter again')
          setRoundPhase('idle')
          return
        }

        if (deltaGc > 0) {
          playSound(Math.abs(finalPct) >= 50 ? 'bigwin' : 'win')
          setHostMood(Math.abs(finalPct) >= 50 ? 'bigwin' : 'win')
          setHostCallout(
            `${activeAnim.direction === 'UP' ? 'BULL' : 'BEAR'} SURGE ${formatSignedPct(finalPct)}!`,
          )
          setStatusMessage(
            `Portfolio compounded ${formatSignedPct(signedImpactRatio * 100)} (+${formatCompactGc(deltaGc)}) → ${formatCompactGc(finalPortfolio)}!`,
          )
        } else if (deltaGc === 0) {
          playSound('click')
          setHostMood('idle')
          setHostCallout('FLAT CLOSE · 0.0%')
          setStatusMessage(`Candle closed flat (0.0%) · Portfolio steady at ${formatCompactGc(finalPortfolio)}`)
        } else {
          playSound('lose')
          setHostMood('bust')
          setHostCallout(`PULLBACK ${formatSignedPct(finalPct)}`)
          setStatusMessage(
            `Candle closed ${formatSignedPct(finalPct)} (${formatCompactGc(deltaGc)}) · Portfolio now ${formatCompactGc(finalPortfolio)}`,
          )
        }

        if (autoRideRef.current && finalPortfolio >= 0.01) {
          scheduleAutoRideNext()
        } else {
          setRoundPhase('idle')
        }
      }, durationMs)
    },
    [clearScheduledTimers, creditReturn, pushSessionPnlDelta, reducedMotion, scheduleAutoRideNext],
  )

  startCandleRef.current = startCandleRound

  // Add Practice GC to Live Compounding Portfolio
  const handleAddToPortfolio = useCallback(() => {
    if (roundPhase === 'live') return
    const liveBalance = walletStore.getState().balance
    const amount = round2(Math.min(liveBalance, Math.max(1, stakeInput)))
    if (amount < 1 || amount > liveBalance || !placeStake(amount, GAME_SLUG)) {
      playSound('lose')
      setStatusMessage('Insufficient Practice GC bankroll for this allocation')
      return
    }

    const nextPortfolio = round2(portfolioValueRef.current + amount)
    const nextInvested = round2(portfolioInvestedRef.current + amount)
    portfolioValueRef.current = nextPortfolio
    portfolioInvestedRef.current = nextInvested
    setPortfolioValue(nextPortfolio)
    setPortfolioInvested(nextInvested)

    playSound('chip')
    setHostMood('tension')
    setHostCallout(`PORTFOLIO ${formatCompactGc(nextPortfolio)}`)
    setStatusMessage(
      `Allocated +${formatCompactGc(amount)} to Portfolio (${formatCompactGc(nextPortfolio)} live) · Press Space to Run Candle!`,
    )
  }, [placeStake, roundPhase, stakeInput])

  // 1-Click Instant Single-Candle Trade
  const handleInstantTrade = useCallback(() => {
    if (roundPhase === 'live') return
    if (portfolioValueRef.current > 0) {
      startCandleRound('portfolio')
      return
    }
    const liveBalance = walletStore.getState().balance
    const amount = round2(Math.min(liveBalance, Math.max(1, stakeInput)))
    if (amount < 1 || amount > liveBalance || !placeStake(amount, GAME_SLUG)) {
      playSound('lose')
      setStatusMessage('Insufficient Practice GC bankroll for 1-Click Trade')
      return
    }
    startCandleRound('instant', amount)
  }, [placeStake, roundPhase, stakeInput, startCandleRound])

  // Collect Portfolio back into walletStore anytime between rounds
  const handleCollectPortfolio = useCallback(() => {
    if (roundPhase === 'live') return
    const gross = portfolioValueRef.current
    if (gross <= 0) return

    clearScheduledTimers()
    setAutoRide(false)
    autoRideRef.current = false
    setRoundPhase('idle')
    setCooldownLeftMs(0)

    const invested = Math.max(0.01, portfolioInvestedRef.current)
    const ridden = candlesRiddenRef.current
    const netProfit = Math.max(0, round2(gross - invested))
    const commission = round2(netProfit * STUDIO_PROFIT_COMMISSION)
    const collectAmount = round2(Math.max(0, gross - commission))
    const netDelta = round2(collectAmount - invested)
    const mult = round2(collectAmount / invested)

    portfolioValueRef.current = 0
    portfolioInvestedRef.current = 0
    candlesRiddenRef.current = 0
    setPortfolioValue(0)
    setPortfolioInvested(0)
    setCandlesRidden(0)

    creditReturn(collectAmount, GAME_SLUG, {
      mode: 'portfolio-collect',
      invested,
      candlesRidden: ridden,
      commission,
      multiplier: mult,
    })

    pushSessionPnlDelta(netDelta)

    const collectResult: BetResult = {
      id: `sm-collect-${Date.now()}`,
      game: GAME_SLUG,
      stake: invested,
      payout: collectAmount,
      net: netDelta,
      multiplier: mult,
      won: netDelta > 0,
      createdAt: Date.now(),
      meta: { candlesRidden: ridden, commission },
    }
    setResults((prev) => [collectResult, ...prev].slice(0, 12))

    if (netDelta > 0 && (mult >= getBigWinThreshold('stock-market-live') || mult >= 3)) {
      setBigWin({ amount: collectAmount, multiplier: mult })
      playSound('bigwin')
      setHostMood('bigwin')
      setHostCallout(`PORTFOLIO COLLECTED ${formatMultiplier(mult)}!`)
    } else if (netDelta > 0) {
      playSound('slotCollect')
      setHostMood('win')
      setHostCallout(`LOCKED +${formatCompactGc(netDelta)}!`)
    } else {
      playSound('slotCollect')
      setHostMood('idle')
      setHostCallout('PORTFOLIO SETTLED')
    }

    setStatusMessage(
      `Collected ${formatCompactGc(collectAmount)} into Bankroll (${
        netDelta >= 0 ? `+${formatCompactGc(netDelta)}` : formatCompactGc(netDelta)
      } net${commission > 0 ? ` · 1% studio fee ${formatCompactGc(commission)}` : ''})`,
    )
  }, [clearScheduledTimers, creditReturn, pushSessionPnlDelta, roundPhase])

  const handleToggleAutoRide = useCallback(() => {
    playSound('click')
    setAutoRide((prev) => {
      const next = !prev
      autoRideRef.current = next
      if (next && roundPhase === 'idle' && portfolioValueRef.current >= 0.01) {
        startCandleRef.current('portfolio')
      } else if (!next && roundPhase === 'cooldown') {
        clearScheduledTimers()
        setRoundPhase('idle')
        setCooldownLeftMs(0)
      }
      return next
    })
  }, [clearScheduledTimers, roundPhase])

  const handleSwitchDirection = useCallback(() => {
    if (roundPhase === 'live') return
    playSound('click')
    setDirection((prev) => (prev === 'UP' ? 'DOWN' : 'UP'))
  }, [roundPhase])

  // Universal Spacebar Play Hook: Space launches round / 1-click trade; Shift+Space switches UP/DOWN!
  const handleSpacebarTrigger = useCallback(() => {
    if (liveAnimRef.current) return
    if (portfolioValueRef.current > 0) {
      startCandleRound('portfolio')
    } else {
      handleInstantTrade()
    }
  }, [handleInstantTrade, startCandleRound])

  useGameSpacebar(handleSpacebarTrigger, true, {
    onShiftTrigger: handleSwitchDirection,
  })

  // 60fps Canvas 2D Holographic Candlestick Broadcast Renderer
  useEffect(() => {
    const host = canvasHostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 640
    let height = 360
    let rafId = 0
    let lastUiSync = 0

    const resize = () => {
      const rect = host.getBoundingClientRect()
      width = Math.max(260, Math.floor(rect.width))
      height = Math.max(250, Math.floor(rect.height))
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    resize()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
    observer?.observe(host)

    const draw = (nowMs: number) => {
      // Update live candle interpolation (real live market feed OR SIM TURBO waypoints)
      const anim = liveAnimRef.current
      if (anim) {
        const elapsed = Math.max(0, nowMs - anim.startedAt)
        const progress = Math.min(1, elapsed / Math.max(1, anim.durationMs))

        if (anim.isLiveMarket) {
          // Real live ticks drive currentPct directly via handleLiveTick & liveSpotPriceRef
          const latestSpot = liveSpotPriceRef.current
          const { rawDeltaPct, scaledPct } = computeScaledLiveReturn(
            anim.openPrice,
            latestSpot,
            anim.assetId,
          )
          anim.livePrice = latestSpot
          anim.rawDeltaPct = rawDeltaPct
          anim.currentPct = scaledPct
          if (scaledPct > anim.runningHigh) anim.runningHigh = scaledPct
          if (scaledPct < anim.runningLow) anim.runningLow = scaledPct
        } else {
          const segFloat = progress * (anim.waypoints.length - 1)
          const idx0 = Math.min(anim.waypoints.length - 1, Math.floor(segFloat))
          const idx1 = Math.min(anim.waypoints.length - 1, idx0 + 1)
          const localT = segFloat - idx0
          const smoothT = localT * localT * (3 - 2 * localT)
          const interpPct =
            anim.waypoints[idx0] + (anim.waypoints[idx1] - anim.waypoints[idx0]) * smoothT
          anim.currentPct = interpPct
          if (interpPct > anim.runningHigh) anim.runningHigh = interpPct
          if (interpPct < anim.runningLow) anim.runningLow = interpPct
        }

        if (nowMs - lastUiSync >= 50 || progress >= 1) {
          lastUiSync = nowMs
          setLivePctDisplay(round2(anim.currentPct))
          setProgressPct(Math.round(progress * 100))
          setRoundRemainingSec(Math.max(0, (anim.durationMs - elapsed) / 1000))
          if (anim.isLiveMarket) {
            setRoundRawDeltaPct(anim.rawDeltaPct)
          }
        }
      }

      // 1. Cyber-Obsidian Holographic Broadcast Backdrop
      const bgGrad = ctx.createLinearGradient(0, 0, 0, height)
      bgGrad.addColorStop(0, '#070d16')
      bgGrad.addColorStop(0.5, '#0b1422')
      bgGrad.addColorStop(1, '#060a12')
      ctx.fillStyle = bgGrad
      ctx.fillRect(0, 0, width, height)

      // Ambient holographic bull/bear wash from active candle
      const activePct = anim
        ? anim.currentPct
        : (candlesRef.current[candlesRef.current.length - 1]?.closePct ?? 0)
      const auraGrad = ctx.createRadialGradient(
        width * 0.82,
        activePct >= 0 ? height * 0.28 : height * 0.72,
        12,
        width * 0.78,
        height * 0.5,
        width * 0.65,
      )
      if (activePct >= 0) {
        auraGrad.addColorStop(0, 'rgba(16, 232, 123, 0.16)')
        auraGrad.addColorStop(1, 'rgba(16, 232, 123, 0)')
      } else {
        auraGrad.addColorStop(0, 'rgba(251, 86, 114, 0.16)')
        auraGrad.addColorStop(1, 'rgba(251, 86, 114, 0)')
      }
      ctx.fillStyle = auraGrad
      ctx.fillRect(0, 0, width, height)

      const axisW = width < 420 ? 54 : 66
      const padLeft = 10
      const padTop = 24
      const padBottom = 26
      const chartW = Math.max(120, width - padLeft - axisW)
      const chartH = Math.max(120, height - padTop - padBottom)
      const pctToY = (pct: number) =>
        padTop + ((100 - Math.max(-100, Math.min(100, pct))) / 200) * chartH
      const zeroY = pctToY(0)

      // 2. Subtle Grid Lines (-100%, -50%, 0%, +50%, +100%)
      const levels = [100, 50, 0, -50, -100]
      ctx.font = '700 9.5px "JetBrains Mono", ui-monospace, monospace'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'

      for (const lv of levels) {
        const y = pctToY(lv)
        if (lv === 0) continue
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(padLeft, y)
        ctx.lineTo(padLeft + chartW, y)
        ctx.stroke()

        ctx.fillStyle = lv > 0 ? 'rgba(110, 231, 183, 0.65)' : 'rgba(253, 164, 175, 0.65)'
        ctx.fillText(`${lv > 0 ? '+' : ''}${lv}%`, padLeft + chartW + 6, y)
      }

      const vCols = 7
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.055)'
      for (let c = 1; c < vCols; c += 1) {
        const gx = padLeft + (chartW * c) / vCols
        ctx.beginPath()
        ctx.moveTo(gx, padTop)
        ctx.lineTo(gx, padTop + chartH)
        ctx.stroke()
      }

      // 3. Glowing Dashed 0.00% Open Reference Line
      ctx.save()
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 1.6
      ctx.shadowColor = '#38bdf8'
      ctx.shadowBlur = 10
      ctx.setLineDash([6, 5])
      ctx.beginPath()
      ctx.moveTo(padLeft, zeroY)
      ctx.lineTo(padLeft + chartW, zeroY)
      ctx.stroke()
      ctx.restore()

      ctx.fillStyle = 'rgba(14, 116, 144, 0.92)'
      ctx.beginPath()
      ctx.roundRect(padLeft + chartW + 3, zeroY - 9, axisW - 6, 18, 4)
      ctx.fill()
      ctx.fillStyle = '#e0f2fe'
      ctx.font = '800 9.5px "JetBrains Mono", ui-monospace, monospace'
      ctx.fillText('0.00%', padLeft + chartW + 7, zeroY + 0.5)

      // 4. Plot 20 Finished Glass Candles + Dedicated Right Hero Lane for Live Candle
      const finished = candlesRef.current
      const visibleCount = Math.min(HISTORY_CANDLE_LIMIT, finished.length)
      const totalSlots = HISTORY_CANDLE_LIMIT + 2.2
      const slotW = chartW / totalSlots
      const bodyW = Math.max(5, Math.min(20, slotW * 0.68))

      const drawGlassCandle = (
        cx: number,
        closePct: number,
        highPct: number,
        lowPct: number,
        w: number,
        isHero: boolean,
        alphaScale: number,
      ) => {
        const bull = closePct >= 0
        const yZero = zeroY
        const yClose = pctToY(closePct)
        const yHigh = pctToY(Math.max(highPct, 0, closePct))
        const yLow = pctToY(Math.min(lowPct, 0, closePct))

        const primaryHex = bull ? '#10e87b' : '#fb5672'
        const deepHex = bull ? '#046c3d' : '#881337'
        const lightHex = bull ? '#a7f3d0' : '#fecdd3'

        ctx.save()
        ctx.globalAlpha = alphaScale

        ctx.strokeStyle = primaryHex
        ctx.lineWidth = isHero ? 2.2 : 1.4
        ctx.beginPath()
        ctx.moveTo(cx, yHigh)
        ctx.lineTo(cx, yLow)
        ctx.stroke()

        const bodyTop = Math.min(yZero, yClose)
        const bodyH = Math.max(3, Math.abs(yClose - yZero))
        const bodyGrad = ctx.createLinearGradient(0, bodyTop, 0, bodyTop + bodyH)
        if (bull) {
          bodyGrad.addColorStop(0, 'rgba(16, 232, 123, 0.92)')
          bodyGrad.addColorStop(1, 'rgba(4, 108, 61, 0.58)')
        } else {
          bodyGrad.addColorStop(0, 'rgba(136, 19, 55, 0.62)')
          bodyGrad.addColorStop(1, 'rgba(251, 86, 114, 0.94)')
        }

        if (isHero) {
          ctx.shadowColor = primaryHex
          ctx.shadowBlur = 18
        }
        ctx.fillStyle = bodyGrad
        ctx.beginPath()
        ctx.roundRect(cx - w / 2, bodyTop, w, bodyH, Math.min(4, w * 0.28))
        ctx.fill()

        ctx.shadowBlur = 0
        ctx.strokeStyle = isHero ? lightHex : primaryHex
        ctx.lineWidth = isHero ? 1.8 : 1.1
        ctx.stroke()

        if (bodyH > 8) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
          ctx.fillRect(
            cx - w / 2 + 1.5,
            bodyTop + 1.5,
            Math.max(1, w * 0.3),
            Math.max(2, bodyH - 3),
          )
        }

        if (isHero) {
          const pillText = formatSignedPct(closePct, 1)
          ctx.font = '900 10.5px "JetBrains Mono", ui-monospace, monospace'
          const tw = ctx.measureText(pillText).width + 12
          const pillX = Math.max(padLeft + 4, Math.min(padLeft + chartW - tw - 4, cx - tw / 2))
          const pillY = bull
            ? Math.max(padTop + 2, yClose - 24)
            : Math.min(padTop + chartH - 22, yClose + 8)
          ctx.fillStyle = deepHex
          ctx.strokeStyle = primaryHex
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.roundRect(pillX, pillY, tw, 18, 5)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = '#ffffff'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(pillText, pillX + tw / 2, pillY + 9.5)
        }

        ctx.restore()
      }

      for (let i = 0; i < visibleCount; i += 1) {
        const candle = finished[finished.length - visibleCount + i]
        const cx = padLeft + (i + 0.65) * slotW
        const recencyAlpha = 0.48 + (i / Math.max(1, visibleCount - 1)) * 0.46
        drawGlassCandle(
          cx,
          candle.closePct,
          candle.highPct,
          candle.lowPct,
          bodyW,
          false,
          recencyAlpha,
        )
      }

      // 5. Dedicated LIVE ANIMATED CANDLE Studio Lane
      const heroX = padLeft + (HISTORY_CANDLE_LIMIT + 1.05) * slotW
      const heroW = Math.max(12, Math.min(28, slotW * 1.15))

      const railGrad = ctx.createLinearGradient(0, padTop, 0, padTop + chartH)
      railGrad.addColorStop(0, 'rgba(56, 189, 248, 0.04)')
      railGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.11)')
      railGrad.addColorStop(1, 'rgba(56, 189, 248, 0.04)')
      ctx.fillStyle = railGrad
      ctx.fillRect(heroX - heroW * 0.85, padTop, heroW * 1.7, chartH)

      if (anim) {
        drawGlassCandle(
          heroX,
          anim.currentPct,
          anim.runningHigh,
          anim.runningLow,
          heroW,
          true,
          1,
        )

        const liveY = pctToY(anim.currentPct)
        const liveHex = anim.currentPct >= 0 ? '#10e87b' : '#fb5672'

        ctx.save()
        ctx.strokeStyle = liveHex
        ctx.globalAlpha = 0.55
        ctx.lineWidth = 1.1
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(padLeft, liveY)
        ctx.lineTo(padLeft + chartW, liveY)
        ctx.stroke()
        ctx.restore()

        const pulse = reducedMotion ? 0.4 : (Math.sin(nowMs / 170) + 1) / 2
        ctx.beginPath()
        ctx.arc(heroX, liveY, 5 + pulse * 7, 0, Math.PI * 2)
        ctx.fillStyle =
          anim.currentPct >= 0
            ? `rgba(16, 232, 123, ${0.32 - pulse * 0.2})`
            : `rgba(251, 86, 114, ${0.32 - pulse * 0.2})`
        ctx.fill()

        ctx.fillStyle = liveHex
        ctx.beginPath()
        ctx.roundRect(padLeft + chartW + 3, liveY - 10, axisW - 6, 20, 4)
        ctx.fill()
        ctx.fillStyle = '#04120b'
        ctx.font = '900 9.5px "JetBrains Mono", ui-monospace, monospace'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(formatSignedPct(anim.currentPct, 1), padLeft + chartW + 6, liveY + 0.5)
      } else {
        const pulse = reducedMotion ? 0.5 : (Math.sin(nowMs / 360) + 1) / 2
        ctx.beginPath()
        ctx.arc(heroX, zeroY, 5 + pulse * 5, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(56, 189, 248, ${0.3 - pulse * 0.18})`
        ctx.fill()
        ctx.beginPath()
        ctx.arc(heroX, zeroY, 4, 0, Math.PI * 2)
        ctx.fillStyle = '#38bdf8'
        ctx.fill()

        ctx.font = '800 9px "Inter", system-ui, sans-serif'
        ctx.fillStyle = 'rgba(186, 230, 253, 0.85)'
        ctx.textAlign = 'center'
        ctx.fillText('NEXT', heroX, zeroY - 15)
      }

      // 6. Settlement Shockwave Burst
      const burst = burstRef.current
      if (burst) {
        const elapsed = nowMs - burst.startedAt
        const dur = reducedMotion ? 500 : 1400
        if (elapsed > dur) {
          burstRef.current = null
        } else {
          const p = elapsed / dur
          const by = pctToY(burst.closePct)
          const rgb = burst.positive ? '16, 232, 123' : '251, 86, 114'
          for (let r = 0; r < 2; r += 1) {
            const rp = Math.max(0, p - r * 0.14)
            if (rp <= 0 || rp >= 1) continue
            ctx.beginPath()
            ctx.arc(heroX, by, 10 + rp * 72, 0, Math.PI * 2)
            ctx.strokeStyle = `rgba(${rgb}, ${(1 - rp) * 0.78})`
            ctx.lineWidth = 2.6 * (1 - rp) + 0.8
            ctx.stroke()
          }
          const alpha = p > 0.72 ? (1 - p) / 0.28 : 1
          ctx.save()
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
          const lx = Math.max(96, Math.min(padLeft + chartW - 86, heroX - 42))
          const ly = Math.max(padTop + 26, Math.min(padTop + chartH - 22, by - 14 - p * 18))
          ctx.textAlign = 'center'
          ctx.font = '900 12px "Inter", system-ui, sans-serif'
          ctx.fillStyle = burst.positive ? '#6ee7b7' : '#fda4af'
          ctx.fillText(burst.label, lx, ly)
          ctx.font = '800 11px "JetBrains Mono", ui-monospace, monospace'
          ctx.fillStyle = '#ffffff'
          ctx.fillText(burst.sublabel, lx, ly + 15)
          ctx.restore()
        }
      }

      ctx.fillStyle = 'rgba(148, 163, 184, 0.56)'
      ctx.font = '700 9px "JetBrains Mono", ui-monospace, monospace'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'bottom'
      const caption =
        feedModeRef.current === 'live'
          ? `LAST ${visibleCount} BARS + LIVE 15s ${LIVE_ASSET_MAP[liveAssetIdRef.current].pairLabel} REAL TICK`
          : `LAST ${visibleCount} CANDLES + LIVE STUDIO TICK`
      ctx.fillText(caption, padLeft + 4, height - 6)

      rafId = window.requestAnimationFrame(draw)
    }

    rafId = window.requestAnimationFrame(draw)
    return () => {
      window.cancelAnimationFrame(rafId)
      observer?.disconnect()
    }
  }, [reducedMotion])

  const sessionNetLatest = sessionPnlHistory[sessionPnlHistory.length - 1] ?? 0
  const isLive = roundPhase === 'live'
  const hasPortfolio = portfolioValue > 0
  const liveProjectedPortfolio = useMemo(() => {
    if (!hasPortfolio) return 0
    if (!isLive) return portfolioValue
    const signedRatio = direction === 'UP' ? livePctDisplay / 100 : -livePctDisplay / 100
    return round2(Math.max(0, portfolioValue * (1 + signedRatio)))
  }, [direction, hasPortfolio, isLive, livePctDisplay, portfolioValue])

  const feedStatusBadge = useMemo(() => {
    if (!isLiveFeedMode) {
      return {
        label: 'SIM TURBO',
        tone: 'border-cyan-400/45 bg-cyan-500/12 text-cyan-200',
        dot: 'bg-cyan-400',
        pulse: false,
      }
    }
    if (liveFeed.status === 'live-ws') {
      return {
        label: 'BINANCE LIVE',
        tone: 'border-[#10e87b]/55 bg-[#10e87b]/14 text-[#6ee7b7]',
        dot: 'bg-[#10e87b]',
        pulse: true,
      }
    }
    if (liveFeed.status === 'live-rest') {
      return {
        label: 'LIVE REST',
        tone: 'border-emerald-400/50 bg-emerald-500/14 text-emerald-200',
        dot: 'bg-emerald-400',
        pulse: true,
      }
    }
    if (liveFeed.status === 'connecting') {
      return {
        label: 'CONNECTING',
        tone: 'border-amber-400/45 bg-amber-500/12 text-amber-200',
        dot: 'bg-amber-400',
        pulse: true,
      }
    }
    return {
      label: 'OFFLINE SIM',
      tone: 'border-amber-400/45 bg-amber-500/12 text-amber-200',
      dot: 'bg-amber-400',
      pulse: false,
    }
  }, [isLiveFeedMode, liveFeed.status])

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={isLive || hasPortfolio}
      results={results}
      turboMode={!isLiveFeedMode && isTurbo}
    >
      <div className="mx-auto flex w-full max-w-[1380px] min-w-0 flex-col gap-3">
        {/* LIVE REAL FEED (15s) | SIM TURBO (5s) SWITCHER + 4 LIVE ASSET SELECTOR BAR */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 shadow-inner">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Stock Market Live price feed mode"
              className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5"
            >
              <button
                type="button"
                disabled={isLive}
                aria-pressed={isLiveFeedMode}
                onClick={() => {
                  playSound('click')
                  setFeedMode('live')
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px] font-black uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  isLiveFeedMode
                    ? 'bg-[#10e87b]/20 text-[#6ee7b7] shadow-[0_0_14px_rgba(16,232,123,0.2)]'
                    : 'text-[var(--text-muted)] hover:text-white'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                <span>LIVE REAL FEED (15s)</span>
              </button>
              <button
                type="button"
                disabled={isLive}
                aria-pressed={!isLiveFeedMode}
                onClick={() => {
                  playSound('click')
                  setFeedMode('sim')
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px] font-black uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  !isLiveFeedMode
                    ? 'bg-cyan-500/20 text-cyan-200 shadow-[0_0_14px_rgba(34,211,238,0.2)]'
                    : 'text-[var(--text-muted)] hover:text-white'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>SIM TURBO (5s)</span>
              </button>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${feedStatusBadge.tone}`}
            >
              <span
                className={`h-2 w-2 rounded-full ${feedStatusBadge.dot} ${
                  feedStatusBadge.pulse && !reducedMotion ? 'animate-pulse' : ''
                }`}
              />
              <span>{feedStatusBadge.label}</span>
            </span>
          </div>

          {/* 4 Live Market Asset Tabs (BTC/USDT, ETH/USDT, SOL/USDT, GOLD) */}
          <div
            role="tablist"
            aria-label="Live market assets for 15s candle rounds"
            className="no-scrollbar flex min-w-0 max-w-full flex-1 items-center gap-1.5 overflow-x-auto sm:justify-end"
          >
            {STOCK_LIVE_ASSETS.map((id) => {
              const meta = LIVE_ASSET_MAP[id]
              const selected = isLiveFeedMode && liveAssetId === id
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  disabled={isLive}
                  onClick={() => {
                    playSound('click')
                    setLiveAssetId(id)
                    if (!isLiveFeedMode) setFeedMode('live')
                  }}
                  className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-black transition disabled:cursor-not-allowed disabled:opacity-45 ${
                    selected
                      ? 'border-[#10e87b]/65 bg-[var(--bg-surface)] text-white shadow-[0_0_14px_rgba(16,232,123,0.16)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 text-[var(--text-secondary)] hover:border-[var(--text-muted)] hover:text-white'
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: meta.accentHex, boxShadow: `0 0 6px ${meta.accentHex}` }}
                  />
                  <span>{meta.pairLabel}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* TOP BROADCAST STUDIO RIBBON: Live2D Market Anchor + Status + Bull vs Bear Sentiment Meter */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#22d3ee]/25 bg-gradient-to-r from-[#09131e] via-[#0d1929] to-[#09131e] p-2.5 shadow-[0_14px_34px_rgba(0,0,0,0.45)]">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <Live2DTableHost
              hostId="poker"
              mood={hostMood}
              callout={hostCallout}
              compact
              className="w-full sm:w-auto sm:max-w-[268px]"
            />
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full border border-[#10e87b]/40 bg-[#10e87b]/12 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#6ee7b7]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#10e87b]" />
                  {isLive
                    ? isLiveFeedMode
                      ? `LIVE 15s · ${roundRemainingSec.toFixed(1)}s`
                      : 'LIVE CANDLE'
                    : roundPhase === 'cooldown'
                      ? `NEXT IN ${(cooldownLeftMs / 1000).toFixed(1)}s`
                      : 'MARKET READY'}
                </span>
                <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-[#94a3b8]">
                  Virtual Practice Credits
                </span>
              </div>
              <p className="max-w-[540px] truncate text-[11px] font-semibold text-[#cbd5e1]">
                {statusMessage}
              </p>
            </div>
          </div>

          {/* Bull vs Bear Sentiment Meter */}
          <div className="w-full min-w-[220px] sm:w-auto sm:min-w-[270px]">
            <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider tabular-nums">
              <span className="shrink-0 text-[#6ee7b7]">BULL ▲ {sentiment.bullPct}%</span>
              <span className="shrink-0 text-[9px] text-[#94a3b8]">20-BAR</span>
              <span className="shrink-0 text-[#fda4af]">{sentiment.bearPct}% ▼ BEAR</span>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/10 p-[1px]">
              <div
                className="h-full rounded-l-full bg-gradient-to-r from-[#059669] to-[#10e87b] transition-all duration-300"
                style={{ width: `${sentiment.bullPct}%` }}
              />
              <div
                className="h-full rounded-r-full bg-gradient-to-r from-[#fb5672] to-[#be123c] transition-all duration-300"
                style={{ width: `${sentiment.bearPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* MAIN ARENA SPLIT: Stage-First Canvas Right (order-1 mobile), Trading Portfolio Cockpit Left (order-2 mobile) */}
        <div className="grid min-w-0 gap-3.5 lg:grid-cols-[336px_minmax(0,1fr)] lg:items-start">
          {/* LEFT: COMPOUNDING PORTFOLIO & 1-CLICK TRADING COCKPIT */}
          <section
            aria-label="Stock Market Live trading cockpit"
            className="order-2 flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.42)] lg:order-1"
          >
            {/* LIVE COMPOUNDING PORTFOLIO CARD */}
            <div
              className={`rounded-xl border p-3 transition ${
                hasPortfolio
                  ? portfolioPnl >= 0
                    ? 'border-[#10e87b]/55 bg-gradient-to-b from-[#07261a] to-[#081715] shadow-[0_0_24px_rgba(16,232,123,0.16)]'
                    : 'border-[#fb5672]/55 bg-gradient-to-b from-[#280b15] to-[#140a10] shadow-[0_0_22px_rgba(251,86,114,0.16)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-[#94a3b8]">
                  <Briefcase className="h-3.5 w-3.5 text-[#38bdf8]" />
                  Live Trading Portfolio
                </span>
                {candlesRidden > 0 && (
                  <span className="rounded-full bg-[#38bdf8]/15 px-2 py-0.5 text-[10px] font-black text-[#7dd3fc] tabular-nums">
                    {candlesRidden} {candlesRidden === 1 ? 'Candle' : 'Candles'}
                  </span>
                )}
              </div>

              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <strong
                  title={formatCredits(portfolioValue)}
                  className="truncate text-2xl font-black tracking-tight text-white tabular-nums"
                >
                  {formatCompactGc(portfolioValue)}
                </strong>
                {hasPortfolio && (
                  <span
                    className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-black tabular-nums ${
                      portfolioPnl >= 0
                        ? 'bg-[#10e87b]/18 text-[#6ee7b7]'
                        : 'bg-[#fb5672]/18 text-[#fda4af]'
                    }`}
                  >
                    {portfolioPnl >= 0 ? '+' : ''}
                    {portfolioRoiPct.toFixed(1)}%
                  </span>
                )}
              </div>

              <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#94a3b8] tabular-nums">
                <span>Invested: {formatCompactGc(portfolioInvested)}</span>
                <span
                  className={
                    portfolioPnl > 0
                      ? 'font-bold text-[#6ee7b7]'
                      : portfolioPnl < 0
                        ? 'font-bold text-[#fda4af]'
                        : ''
                  }
                >
                  P&amp;L: {portfolioPnl >= 0 ? '+' : ''}
                  {formatCompactGc(portfolioPnl)}
                </span>
              </div>

              {hasPortfolio && (
                <div className="mt-2.5 space-y-1.5">
                  <motion.button
                    type="button"
                    disabled={isLive}
                    whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                    onClick={handleCollectPortfolio}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#fde047]/80 bg-gradient-to-b from-[#fde047] via-[#eab308] to-[#ca8a04] px-3 py-2.5 text-xs font-black uppercase tracking-wide text-[#1a1102] shadow-[0_6px_22px_rgba(234,179,8,0.36)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span className="truncate">
                      Collect Portfolio (+{formatCompactGc(collectPreview.netCollect)})
                    </span>
                  </motion.button>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#94a3b8]">
                    <span>
                      {collectPreview.commission > 0
                        ? `1% studio fee on profit: -${formatCompactGc(collectPreview.commission)}`
                        : '0% fee until in profit · Collect anytime'}
                    </span>
                    <button
                      type="button"
                      disabled={isLive}
                      title="Shortcut: Shift + Space"
                      onClick={handleSwitchDirection}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#38bdf8]/40 bg-[#38bdf8]/12 px-2 py-0.5 font-black text-[#7dd3fc] transition hover:bg-[#38bdf8]/22 disabled:opacity-40"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      <span>Switch UP ↔ DOWN</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* POSITION DIRECTION SELECTOR: UP (BULL ▲) vs DOWN (BEAR ▼) */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-bold text-[var(--text-secondary)]">Position Direction</span>
                <span className="font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  {isLive ? 'Locked Until Close' : 'Shift+Space to Flip'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Candle direction">
                <button
                  type="button"
                  disabled={isLive}
                  aria-pressed={direction === 'UP'}
                  onClick={() => {
                    playSound('click')
                    setDirection('UP')
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border-2 py-2.5 text-xs font-black tracking-wide transition disabled:opacity-55 ${
                    direction === 'UP'
                      ? 'border-[#10e87b] bg-[#10e87b]/18 text-[#86efac] shadow-[0_0_20px_rgba(16,232,123,0.28)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-[#10e87b]/50 hover:text-white'
                  }`}
                >
                  <TrendingUp className="h-4 w-4" />
                  <span>UP (BULL ▲)</span>
                </button>
                <button
                  type="button"
                  disabled={isLive}
                  aria-pressed={direction === 'DOWN'}
                  onClick={() => {
                    playSound('click')
                    setDirection('DOWN')
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border-2 py-2.5 text-xs font-black tracking-wide transition disabled:opacity-55 ${
                    direction === 'DOWN'
                      ? 'border-[#fb5672] bg-[#fb5672]/20 text-[#fda4af] shadow-[0_0_20px_rgba(251,86,114,0.28)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-[#fb5672]/50 hover:text-white'
                  }`}
                >
                  <TrendingDown className="h-4 w-4" />
                  <span>DOWN (BEAR ▼)</span>
                </button>
              </div>
            </div>

            {/* PRACTICE STAKE INPUT + ADAPTIVE QUICK STAKES */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <label htmlFor="sm-stake-input" className="font-bold text-[var(--text-secondary)]">
                  Practice Stake (GC)
                </label>
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-muted)] tabular-nums">
                  <strong title={formatCredits(balance)} className="text-[var(--text-primary)]">
                    {formatCompactGc(balance)}
                  </strong>
                  <span>·</span>
                  <button
                    type="button"
                    disabled={isLive}
                    onClick={() => {
                      playSound('chip')
                      changeStake(balance)
                    }}
                    className="font-bold text-[var(--text-secondary)] hover:text-[var(--accent-primary)] disabled:opacity-40"
                  >
                    Max
                  </button>
                </span>
              </div>

              <div className="flex items-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-input)] focus-within:border-[#38bdf8]">
                <input
                  id="sm-stake-input"
                  type="number"
                  min={1}
                  max={Math.max(1, balance)}
                  step="any"
                  disabled={isLive}
                  value={stakeInput}
                  onChange={(e) => changeStake(Number(e.target.value))}
                  className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-55"
                />
                <span className="pr-2 text-[11px] font-black text-[var(--accent-gold)]">GC</span>
                <div className="flex border-l border-[var(--border)] bg-[var(--bg-panel)]">
                  <button
                    type="button"
                    disabled={isLive}
                    onClick={() => {
                      playSound('chip')
                      changeStake(Math.max(1, round2(safeStake / 2)))
                    }}
                    className="px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-white disabled:opacity-40"
                  >
                    ½
                  </button>
                  <button
                    type="button"
                    disabled={isLive}
                    onClick={() => {
                      playSound('chip')
                      changeStake(round2(safeStake * 2))
                    }}
                    className="border-l border-[var(--border)] px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-white disabled:opacity-40"
                  >
                    2×
                  </button>
                </div>
              </div>

              <div
                role="group"
                aria-label="Adaptive high-roller quick stakes"
                className={`mt-1.5 grid gap-1 ${
                  quickStakes.length >= 6 ? 'grid-cols-6' : 'grid-cols-4'
                }`}
              >
                {quickStakes.map((chip) => {
                  const selected = Math.abs(safeStake - chip.amount) < 0.01
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      disabled={isLive || chip.amount > balance}
                      onClick={() => {
                        playSound('chip')
                        changeStake(chip.amount)
                      }}
                      className={`min-w-0 truncate rounded-md border px-1 py-1 text-[10px] font-black tabular-nums transition disabled:opacity-35 ${
                        selected
                          ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                          : chip.isPct
                            ? 'border-[#10e87b]/40 bg-[#10e87b]/10 text-[#6ee7b7] hover:bg-[#10e87b]/20'
                            : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-white'
                      }`}
                    >
                      {chip.label}
                    </button>
                  )
                })}
              </div>

              <button
                type="button"
                disabled={isLive || balance < 1}
                onClick={handleAddToPortfolio}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#38bdf8]/55 bg-[#0c2d42]/80 px-3 py-2 text-xs font-black text-[#bae6fd] transition hover:border-[#38bdf8] hover:bg-[#113d59] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Briefcase className="h-3.5 w-3.5" />
                <span>Add Stake to Portfolio (+{formatCompactGc(safeStake)})</span>
              </button>
            </div>

            {/* PRIMARY EXECUTION CTAs + SPEED + AUTO-RIDE */}
            <div className="space-y-2 border-t border-[var(--border)] pt-2.5">
              {hasPortfolio ? (
                <motion.button
                  type="button"
                  disabled={isLive}
                  whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                  onClick={() => startCandleRound('portfolio')}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    direction === 'UP'
                      ? 'bg-gradient-to-b from-[#10e87b] to-[#059669] text-[#031d10] shadow-[0_6px_26px_rgba(16,232,123,0.34)] hover:brightness-110'
                      : 'bg-gradient-to-b from-[#fb5672] to-[#be123c] text-white shadow-[0_6px_26px_rgba(251,86,114,0.34)] hover:brightness-110'
                  }`}
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span className="truncate">
                    {isLive
                      ? isLiveFeedMode
                        ? `Live ${roundRemainingSec.toFixed(1)}s…`
                        : 'Candle Ticking Live…'
                      : `Run ${isLiveFeedMode ? '15s Live' : 'Next'} Candle · ${direction === 'UP' ? 'BULL ▲' : 'BEAR ▼'}`}
                  </span>
                  {!isLive && (
                    <kbd className="hidden rounded bg-black/20 px-1.5 py-0.5 font-mono text-[9.5px] font-black uppercase sm:inline">
                      Space
                    </kbd>
                  )}
                </motion.button>
              ) : (
                <motion.button
                  type="button"
                  disabled={isLive || balance < 1}
                  whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                  onClick={handleInstantTrade}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black tracking-wide transition disabled:cursor-not-allowed disabled:opacity-45 ${
                    direction === 'UP'
                      ? 'bg-gradient-to-b from-[#10e87b] to-[#059669] text-[#031d10] shadow-[0_6px_26px_rgba(16,232,123,0.34)] hover:brightness-110'
                      : 'bg-gradient-to-b from-[#fb5672] to-[#be123c] text-white shadow-[0_6px_26px_rgba(251,86,114,0.34)] hover:brightness-110'
                  }`}
                >
                  <Zap className="h-4 w-4 fill-current" />
                  <span className="truncate">
                    {isLive
                      ? isLiveFeedMode
                        ? `Live ${roundRemainingSec.toFixed(1)}s…`
                        : 'Candle Ticking Live…'
                      : `1-Click ${direction === 'UP' ? 'UP ▲' : 'DOWN ▼'} · ${formatCompactGc(safeStake)}`}
                  </span>
                  {!isLive && (
                    <kbd className="hidden rounded bg-black/20 px-1.5 py-0.5 font-mono text-[9.5px] font-black uppercase sm:inline">
                      Space
                    </kbd>
                  )}
                </motion.button>
              )}

              {/* Speed Mode (Live 15s Vol Info OR 5s Normal / 1.5s Turbo) + Auto-Ride Toggle */}
              <div className="grid grid-cols-2 gap-1.5">
                {isLiveFeedMode ? (
                  <div className="flex items-center justify-center gap-1 rounded-lg border border-[#10e87b]/35 bg-[#071f16] px-2 py-1.5 text-[10px] font-extrabold text-[#6ee7b7] tabular-nums">
                    <Radio className="h-3 w-3 shrink-0" />
                    <span className="truncate">15s · {liveVolAmp}× Scale</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setSpeedMode('normal')
                      }}
                      className={`rounded-md py-1.5 font-extrabold transition ${
                        !isTurbo
                          ? 'bg-[var(--bg-surface-hover)] text-white'
                          : 'text-[var(--text-muted)] hover:text-white'
                      }`}
                    >
                      5s Normal
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setSpeedMode('turbo')
                      }}
                      className={`rounded-md py-1.5 font-extrabold transition ${
                        isTurbo
                          ? 'bg-[#fde047]/20 text-[#fef08a]'
                          : 'text-[var(--text-muted)] hover:text-white'
                      }`}
                    >
                      1.5s Turbo
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  aria-pressed={autoRide}
                  disabled={!hasPortfolio && !autoRide}
                  onClick={handleToggleAutoRide}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-black transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    autoRide
                      ? 'border-[#fb5672] bg-[#fb5672]/20 text-[#fda4af]'
                      : 'border-[#38bdf8]/40 bg-[#38bdf8]/10 text-[#7dd3fc] hover:bg-[#38bdf8]/20'
                  }`}
                >
                  {autoRide ? (
                    <>
                      <Square className="h-3 w-3 fill-current" />
                      <span>Stop Auto-Ride</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-3 w-3" />
                      <span>Auto-Ride</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Odds Mode & Strict RTP Transparency Pill */}
            <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-2.5 py-1.5 text-[10px] font-bold">
              <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#10e87b]" />
                {isLiveFeedMode
                  ? `${activeAsset.pairLabel} · ${liveVolAmp}× Vol Scale`
                  : `${oddsCfg.shortLabel} · -100% to +100%`}
              </span>
              <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
                {effectiveRtpPct.toFixed(1)}% RTP
              </span>
            </div>
          </section>

          {/* RIGHT: 60FPS CANVAS HOLOGRAPHIC CANDLESTICK STAGE + 20-CANDLE TICKER + SESSION P&L SPARKLINE */}
          <div className="order-1 flex min-w-0 flex-col gap-3 lg:order-2">
            {/* Holographic Studio Chart Container */}
            <div className="relative min-w-0 overflow-hidden rounded-2xl border border-[#38bdf8]/30 bg-[#070d16] shadow-[0_18px_46px_rgba(0,0,0,0.58)]">
              {/* Studio Chart Header Overlay */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0a1320]/90 px-3.5 py-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-black tracking-tight text-white">
                    <Activity className="h-4 w-4 text-[#38bdf8]" />
                    {isLiveFeedMode ? `${activeAsset.pairLabel} LIVE` : 'GMPO-LIVE SIM INDEX'}
                  </span>
                  {isLiveFeedMode && (
                    <span className="font-mono text-xs font-black text-cyan-200 tabular-nums">
                      {formatUsdQuote(liveFeed.price, activeAsset.decimals)}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-0.5 rounded-lg border px-2.5 py-0.5 font-mono text-sm font-black tabular-nums ${
                      livePctDisplay >= 0
                        ? 'border-[#10e87b]/50 bg-[#10e87b]/15 text-[#6ee7b7]'
                        : 'border-[#fb5672]/50 bg-[#fb5672]/15 text-[#fda4af]'
                    }`}
                  >
                    {livePctDisplay >= 0 ? (
                      <ArrowUpRight className="h-4 w-4" />
                    ) : (
                      <ArrowDownRight className="h-4 w-4" />
                    )}
                    {formatSignedPct(livePctDisplay, 1)}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                      direction === 'UP'
                        ? 'border-[#10e87b]/50 bg-[#10e87b]/12 text-[#86efac]'
                        : 'border-[#fb5672]/50 bg-[#fb5672]/12 text-[#fda4af]'
                    }`}
                  >
                    {direction === 'UP' ? 'BULL ▲' : 'BEAR ▼'}
                  </span>
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-[#94a3b8] tabular-nums">
                    <span>
                      {isLiveFeedMode
                        ? isLive
                          ? `${roundRemainingSec.toFixed(1)}s`
                          : '15.0s'
                        : isTurbo
                          ? '1.5s'
                          : '5.0s'}
                    </span>
                    <div className="h-1.5 w-14 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#38bdf8] to-[#10e87b] transition-all duration-75"
                        style={{ width: `${isLive ? progressPct : 0}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Real Live Market Open -> Live Tick -> Scaled % Return Telemetry Bar */}
              {isLiveFeedMode && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#07111e]/95 px-3.5 py-1.5 font-mono text-[10.5px] text-slate-300 tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-slate-400">
                      Open{' '}
                      <strong className="text-cyan-300">
                        {formatUsdQuote(
                          roundOpenPrice ?? liveFeed.price,
                          activeAsset.decimals,
                        )}
                      </strong>
                    </span>
                    <span className="text-slate-500">→</span>
                    <span className="text-slate-400">
                      Live Tick{' '}
                      <strong className="text-white">
                        {formatUsdQuote(liveFeed.price, activeAsset.decimals)}
                      </strong>
                      {roundOpenPrice !== null && (
                        <span
                          className={`ml-1 ${
                            roundRawDeltaPct >= 0 ? 'text-[#6ee7b7]' : 'text-[#fda4af]'
                          }`}
                        >
                          ({roundRawDeltaPct >= 0 ? '+' : ''}
                          {roundRawDeltaPct.toFixed(4)}%)
                        </span>
                      )}
                    </span>
                    <span className="text-slate-500">→</span>
                    <span className="text-slate-400">
                      Scaled{' '}
                      <strong
                        className={livePctDisplay >= 0 ? 'text-[#10e87b]' : 'text-[#fb5672]'}
                      >
                        {formatSignedPct(livePctDisplay, 1)}
                      </strong>{' '}
                      <span className="text-[9.5px] text-slate-400">({liveVolAmp}×)</span>
                    </span>
                  </div>
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                    {liveFeed.sourceLabel} · Ticks #{liveFeed.tickCount}
                  </span>
                </div>
              )}

              {/* 60fps Canvas 2D Stage */}
              <div
                ref={canvasHostRef}
                className="relative h-[290px] w-full min-w-0 sm:h-[360px] lg:h-[390px]"
              >
                <canvas
                  ref={canvasRef}
                  aria-label="Stock Market Live 60fps candlestick chart showing last 20 candles and live ticking candle"
                  className="block h-full w-full"
                />

                {/* Offline Fallback Notice in Live Feed Mode */}
                {isLiveFeedMode && liveFeed.status === 'sim-fallback' && (
                  <div className="pointer-events-none absolute bottom-6 left-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-950/85 px-2.5 py-1 text-[10px] font-bold text-amber-200 backdrop-blur-sm">
                    <WifiOff className="h-3 w-3" />
                    <span>Offline · deterministic Practice Sim ticks active</span>
                  </div>
                )}

                {/* Live Active Portfolio Floating Pill inside Stage */}
                <AnimatePresence>
                  {hasPortfolio && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-xl border border-[#38bdf8]/40 bg-[#06111c]/90 px-2.5 py-1.5 backdrop-blur-sm"
                    >
                      <Flame className="h-3.5 w-3.5 text-[#fde047]" />
                      <div className="leading-tight">
                        <span className="block text-[9px] font-extrabold uppercase tracking-wider text-[#94a3b8]">
                          {isLive ? 'Live Mark-to-Tick' : 'Live Portfolio'}
                        </span>
                        <span
                          className={`text-xs font-black tabular-nums ${
                            isLive
                              ? liveProjectedPortfolio >= portfolioValue
                                ? 'text-[#6ee7b7]'
                                : 'text-[#fda4af]'
                              : 'text-white'
                          }`}
                        >
                          {formatCompactGc(liveProjectedPortfolio)}
                        </span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* 20-CANDLE HISTORY TICKER + SESSION P&L SPARKLINE */}
            <div className="grid min-w-0 gap-3 md:grid-cols-[1.35fr_0.95fr]">
              {/* 20-Candle History Ticker */}
              <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
                <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-extrabold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                    <BarChart3 className="h-3.5 w-3.5 text-[#38bdf8]" />
                    20-Candle History Ticker
                  </span>
                  <span className="font-mono text-[10px] font-bold text-[#94a3b8] tabular-nums">
                    Avg {formatSignedPct(sentiment.avgPct, 1)}
                  </span>
                </div>

                <div className="w-full min-w-0 overflow-x-auto pb-1">
                  <div className="flex w-max items-center gap-1.5">
                    {[...candles].reverse().map((c) => {
                      const bull = c.closePct >= 0
                      const isPicked = selectedCandle?.id === c.id
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedCandle(c)}
                          title={`Candle #${c.roundNumber}: Close ${formatSignedPct(c.closePct)} (H ${formatSignedPct(c.highPct)} / L ${formatSignedPct(c.lowPct)})`}
                          className={`flex shrink-0 flex-col items-center rounded-lg border px-2 py-1.5 font-mono text-[10px] font-black tabular-nums transition hover:scale-105 ${
                            bull
                              ? 'border-[#10e87b]/40 bg-[#08261a] text-[#6ee7b7]'
                              : 'border-[#fb5672]/40 bg-[#2a0b15] text-[#fda4af]'
                          } ${isPicked ? 'ring-1 ring-[#fde047]' : ''}`}
                        >
                          <span className="text-[8.5px] font-bold opacity-70">#{c.roundNumber}</span>
                          <span>{formatSignedPct(c.closePct, 0)}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {selectedCandle && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[10.5px] text-[#94a3b8] tabular-nums">
                    <span>
                      Candle #{selectedCandle.roundNumber}
                      {selectedCandle.assetId ? ` (${selectedCandle.assetId})` : ''}:{' '}
                      <strong
                        className={
                          selectedCandle.closePct >= 0 ? 'text-[#6ee7b7]' : 'text-[#fda4af]'
                        }
                      >
                        {formatSignedPct(selectedCandle.closePct, 1)}
                      </strong>
                      {selectedCandle.openPrice !== undefined &&
                        selectedCandle.closePrice !== undefined &&
                        selectedCandle.assetId && (
                          <span className="ml-1.5 font-mono text-[9.5px] text-slate-400">
                            {formatUsdQuote(
                              selectedCandle.openPrice,
                              LIVE_ASSET_MAP[selectedCandle.assetId].decimals,
                            )}{' '}
                            →{' '}
                            {formatUsdQuote(
                              selectedCandle.closePrice,
                              LIVE_ASSET_MAP[selectedCandle.assetId].decimals,
                            )}
                          </span>
                        )}
                    </span>
                    <span>
                      High {formatSignedPct(selectedCandle.highPct, 1)} · Low{' '}
                      {formatSignedPct(selectedCandle.lowPct, 1)}
                    </span>
                  </div>
                )}
              </div>

              {/* Session P&L Sparkline */}
              <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-extrabold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                    Session P&amp;L Curve
                  </span>
                  <span
                    className={`font-mono text-xs font-black tabular-nums ${
                      sessionNetLatest >= 0 ? 'text-[#6ee7b7]' : 'text-[#fda4af]'
                    }`}
                  >
                    {sessionNetLatest >= 0 ? '+' : ''}
                    {formatCompactGc(sessionNetLatest)}
                  </span>
                </div>
                <SessionSparkline points={sessionPnlHistory} />
              </div>
            </div>
          </div>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="stock-market-live"
        gameTitle="Stock Market Live"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default StockMarketLiveGame
