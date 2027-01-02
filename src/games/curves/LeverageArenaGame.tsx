import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  CandlestickChart,
  Flame,
  Keyboard,
  Layers,
  LineChart,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  Timer,
  TrendingDown,
  TrendingUp,
  Users,
  WifiOff,
  X,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { getGame } from '../../core/catalog'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import {
  formatAssetPrice,
  LIVE_ASSET_MAP,
  LIVE_ASSETS,
  rescaleCandlesToAnchor,
  useLiveHybridMarketFeed,
  type LiveAssetId,
  type LiveHybridTickEvent,
} from '../../core/liveMarketFeed'
import { getFairnessState, nextRoll, verifyRoll } from '../../core/rng'
import { bgmEngine, playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'

const GAME_SLUG = 'leverage-arena' as GameSlug
const CATALOG_BASE_RTP_PCT = getGame(GAME_SLUG).rtpPct
const MAX_CANDLES = 60
const MAX_CANVAS_POSITION_LINES = 6

type FeedMode = 'hybrid'
type TradeDirection = 'LONG' | 'SHORT'
type ChartDisplayMode = 'hybrid' | 'candles' | 'line'
type ChartTimeframe = '1s' | '5s' | '15s' | '1m'
type BlitzDurationSec = null | 10 | 15 | 30 | 60
type SettleReason = 'closed' | 'tp' | 'trail-tp' | 'sl' | 'liquidated' | 'blitz-expired'

const BLITZ_TIMER_PRESETS: readonly { label: string; sec: BlitzDurationSec }[] = [
  { label: 'Manual', sec: null },
  { label: '10s', sec: 10 },
  { label: '15s', sec: 15 },
  { label: '30s', sec: 30 },
  { label: '1m', sec: 60 },
]

interface TimeframeOption {
  id: ChartTimeframe
  label: string
  bucketMs: number
}

const TIMEFRAME_OPTIONS: readonly TimeframeOption[] = [
  { id: '1s', label: '1s', bucketMs: 1_000 },
  { id: '5s', label: '5s', bucketMs: 5_000 },
  { id: '15s', label: '15s', bucketMs: 15_000 },
  { id: '1m', label: '1m', bucketMs: 60_000 },
]

const TIMEFRAME_MAP: Record<ChartTimeframe, TimeframeOption> = {
  '1s': TIMEFRAME_OPTIONS[0],
  '5s': TIMEFRAME_OPTIONS[1],
  '15s': TIMEFRAME_OPTIONS[2],
  '1m': TIMEFRAME_OPTIONS[3],
}

const FLOOR_TRADER_HANDLES: readonly string[] = [
  '@Kuroha',
  '@Vega',
  '@Sable',
  '@Kaito',
  '@Nyx',
  '@Riven',
  '@Mina',
  '@Zed',
  '@Sora',
  '@Dax',
  '@Lyra',
  '@Haze',
]

const ASSET_BASE_TRADERS: Record<LiveAssetId, number> = {
  BTC: 214,
  ETH: 168,
  SOL: 184,
  GOLD: 122,
  BNB: 108,
  DOGE: 176,
}

const ASSET_INDEX_SEED: Record<LiveAssetId, number> = {
  BTC: 1,
  ETH: 2,
  SOL: 3,
  GOLD: 4,
  BNB: 5,
  DOGE: 6,
}

interface LiveTickSample {
  price: number
  high: number
  low: number
  time: number
}

interface FloorGhostBubble {
  id: number
  handle: string
  tag: string
  kind: 'win' | 'liq'
  xRatio: number
  price: number
  startedAt: number
  durationMs: number
}

interface LeverageBigWinState {
  amount: number
  multiplier: number
  isMidGame: boolean
  presentationMode: 'side-ribbon' | 'center-modal'
  hitContext: string
  hitSubdetail: string
  roundKey: string
}

interface Candle {
  open: number
  high: number
  low: number
  close: number
  time: number
}

interface ActivePosition {
  id: string
  slotNumber: number
  assetId: LiveAssetId
  feedMode: FeedMode
  direction: TradeDirection
  margin: number
  leverage: number
  entryPrice: number
  liquidationPrice: number
  takeProfitPct: number | null
  takeProfitPrice: number | null
  stopLossPct: number | null
  stopLossPrice: number | null
  trailingStopPct: number | null
  peakRoiPct: number
  trailingStopRoiPct: number | null
  trailingStopPrice: number | null
  blitzDurationSec: BlitzDurationSec
  expiresAt: number | null
  houseEdge: number
  openedAt: number
  openedTick: number
  receipt: FairnessReceipt
}

export interface BracketEvaluationInput {
  direction: TradeDirection
  entryPrice: number
  liquidationPrice: number
  leverage: number
  houseEdge: number
  takeProfitPrice: number | null
  stopLossPrice: number | null
  trailingStopPct: number | null
  peakRoiPct: number
  trailingStopRoiPct: number | null
  trailingStopPrice: number | null
}

export interface BracketEvaluationResult {
  triggeredReason: 'liquidated' | 'tp' | 'sl' | 'trail-tp' | null
  exitPrice: number
  roiPct: number
  nextPeakRoiPct: number
  nextTrailingStopRoiPct: number | null
  nextTrailingStopPrice: number | null
  trailRatcheted: boolean
}

interface ClosedTradeEntry {
  id: string
  assetId: LiveAssetId
  feedMode: FeedMode
  direction: TradeDirection
  leverage: number
  margin: number
  entryPrice: number
  exitPrice: number
  payout: number
  pnl: number
  effectiveMultiplier: number
  roiPct: number
  reason: SettleReason
  nonce: number
  createdAt: number
}

interface ShockwaveBurst {
  kind: SettleReason
  xRatio: number
  price: number
  startedAt: number
  label: string
  sublabel: string
}

interface QuickMarginChip {
  label: string
  amount: number
  isPct?: boolean
}

const LEVERAGE_STOPS = [10, 25, 50, 100, 250, 500, 1000] as const
type LeverageStop = (typeof LEVERAGE_STOPS)[number]

export const TP_PRESETS: readonly (number | null)[] = [null, 25, 50, 100, 250]
export const SL_PRESETS: readonly (number | null)[] = [null, 20, 35, 50, 75]
export const TRAIL_STOP_PRESETS: readonly (number | null)[] = [null, 10, 20, 35]

function formatQuotePrice(value: number, decimals: number, showPrefix = true): string {
  const formatted = formatAssetPrice(value, decimals)
  return showPrefix ? `$${formatted}` : formatted
}

function formatCompactCredits(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  const abs = Math.abs(safe)
  const sign = safe < 0 ? '-' : ''
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)}B GC`
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M GC`
  if (abs >= 100_000) return `${sign}${(abs / 1_000).toFixed(1)}K GC`
  return formatCredits(safe)
}

function getAdaptiveQuickMargins(balance: number): QuickMarginChip[] {
  const safeCap = Math.max(1, balance)
  const raw: QuickMarginChip[] =
    balance >= 1_000_000
      ? [
          { label: '1K', amount: 1_000 },
          { label: '10K', amount: 10_000 },
          { label: '50K', amount: 50_000 },
          { label: '100K', amount: 100_000 },
          { label: '1%', amount: Math.max(1, Math.round(balance * 0.01)), isPct: true },
          { label: '5%', amount: Math.max(1, Math.round(balance * 0.05)), isPct: true },
        ]
      : balance >= 50_000
        ? [
            { label: '100', amount: 100 },
            { label: '1K', amount: 1_000 },
            { label: '5K', amount: 5_000 },
            { label: '25K', amount: 25_000 },
            { label: '1%', amount: Math.max(1, Math.round(balance * 0.01)), isPct: true },
            { label: '5%', amount: Math.max(1, Math.round(balance * 0.05)), isPct: true },
          ]
        : balance >= 5_000
          ? [
              { label: '25', amount: 25 },
              { label: '100', amount: 100 },
              { label: '500', amount: 500 },
              { label: '1K', amount: 1_000 },
              { label: '5%', amount: Math.max(1, Math.round(balance * 0.05)), isPct: true },
            ]
          : [
              { label: '10', amount: 10 },
              { label: '25', amount: 25 },
              { label: '50', amount: 50 },
              { label: '100', amount: 100 },
              { label: '250', amount: 250 },
            ]

  return raw.map((chip) => ({
    ...chip,
    amount: round2(Math.min(safeCap, Math.max(1, chip.amount))),
  }))
}

/**
 * Deterministically resamples 1m real-anchored candles + buffered 250ms Live Hybrid ticks
 * into the selected timeframe bucket (1s / 5s / 15s / 1m) while locking the
 * rightmost candle close to the live hybrid price with crisp wicks.
 */
function resampleLiveCandles(
  baseOneMinCandles: readonly Candle[],
  liveTicks: readonly LiveTickSample[],
  timeframe: ChartTimeframe,
  currentPrice: number,
): Candle[] {
  const tf = TIMEFRAME_MAP[timeframe]
  const bucketMs = tf.bucketMs
  const out: Candle[] = []
  const isCoherent = (p: number) =>
    Number.isFinite(p) &&
    p > 0 &&
    (currentPrice <= 0 || Math.abs(p - currentPrice) / currentPrice <= 0.12)

  const cleanBase = baseOneMinCandles.filter(
    (c) => isCoherent(c.open) && isCoherent(c.high) && isCoherent(c.low) && isCoherent(c.close),
  )

  if (timeframe === '1m') {
    for (const c of cleanBase.slice(-MAX_CANDLES)) {
      out.push({ open: c.open, high: c.high, low: c.low, close: c.close, time: c.time })
    }
  } else if (cleanBase.length > 0) {
    const subCount = Math.max(2, Math.round(60_000 / bucketMs))
    const barsNeeded = Math.ceil(MAX_CANDLES / subCount) + 1
    const tail = cleanBase.slice(-Math.min(cleanBase.length, Math.max(2, barsNeeded)))
    for (const bar of tail) {
      const bull = bar.close >= bar.open
      const firstExtreme = bull ? bar.low : bar.high
      const secondExtreme = bull ? bar.high : bar.low
      const pivots = [bar.open, firstExtreme, secondExtreme, bar.close]
      let prevClose = bar.open
      for (let s = 0; s < subCount; s += 1) {
        const t1 = (s + 1) / subCount
        const segFloat = t1 * (pivots.length - 1)
        const idx0 = Math.min(pivots.length - 1, Math.floor(segFloat))
        const idx1 = Math.min(pivots.length - 1, idx0 + 1)
        const frac = segFloat - idx0
        const nextClose = pivots[idx0] + (pivots[idx1] - pivots[idx0]) * frac
        const wickPad = Math.abs(bar.high - bar.low) * 0.08
        const segHigh = Math.min(bar.high, Math.max(prevClose, nextClose) + wickPad)
        const segLow = Math.max(bar.low, Math.min(prevClose, nextClose) - wickPad)
        out.push({
          open: prevClose,
          high: segHigh,
          low: segLow,
          close: nextClose,
          time: bar.time + s * bucketMs,
        })
        prevClose = nextClose
      }
    }
  }

  for (const tk of liveTicks) {
    if (!isCoherent(tk.price)) continue
    const bTime = Math.floor(tk.time / bucketMs) * bucketMs
    const tkHigh = isCoherent(tk.high) ? Math.max(tk.price, tk.high) : tk.price
    const tkLow = isCoherent(tk.low) ? Math.min(tk.price, tk.low) : tk.price
    const tip = out[out.length - 1]
    if (!tip) {
      out.push({ open: tk.price, high: tkHigh, low: tkLow, close: tk.price, time: bTime })
    } else if (bTime > tip.time) {
      const nextOpen = tip.close
      out.push({
        open: nextOpen,
        high: Math.max(nextOpen, tkHigh),
        low: Math.min(nextOpen, tkLow),
        close: tk.price,
        time: bTime,
      })
    } else {
      tip.close = tk.price
      if (tkHigh > tip.high) tip.high = tkHigh
      if (tkLow < tip.low) tip.low = tkLow
    }
  }

  const trimmed = out.slice(-MAX_CANDLES)
  if (trimmed.length > 0 && Number.isFinite(currentPrice) && currentPrice > 0) {
    const tip = trimmed[trimmed.length - 1]
    tip.close = currentPrice
    if (currentPrice > tip.high) tip.high = currentPrice
    if (currentPrice < tip.low) tip.low = currentPrice
  }
  return trimmed
}

function computeEmaSeries(closes: readonly number[], period: number): number[] {
  if (closes.length === 0) return []
  const k = 2 / (period + 1)
  const ema: number[] = [closes[0]]
  for (let i = 1; i < closes.length; i += 1) {
    ema.push(closes[i] * k + ema[i - 1] * (1 - k))
  }
  return ema
}

export function computeTrailingStopPrice(
  entryPrice: number,
  direction: TradeDirection,
  leverage: number,
  houseEdge: number,
  trailRoiPct: number,
): number {
  const move = (trailRoiPct / 100 + houseEdge) / leverage
  return direction === 'LONG' ? entryPrice * (1 + move) : entryPrice * (1 - move)
}

export function computeStopLossPrice(
  entryPrice: number,
  direction: TradeDirection,
  leverage: number,
  houseEdge: number,
  stopLossPct: number | null,
): number | null {
  if (stopLossPct === null || stopLossPct <= 0) return null
  // Solve effectiveMultiplier = 1 + rawMovePct * leverage - houseEdge = 1 - stopLossPct/100
  const adverseMove = Math.max(0.00001, (stopLossPct / 100 - houseEdge) / leverage)
  return direction === 'LONG' ? entryPrice * (1 - adverseMove) : entryPrice * (1 + adverseMove)
}

export function computeTakeProfitPrice(
  entryPrice: number,
  direction: TradeDirection,
  leverage: number,
  houseEdge: number,
  takeProfitPct: number | null,
): number | null {
  if (takeProfitPct === null || takeProfitPct <= 0) return null
  const gainMove = (takeProfitPct / 100 + houseEdge) / leverage
  return direction === 'LONG' ? entryPrice * (1 + gainMove) : entryPrice * (1 - gainMove)
}

/**
 * Pure deterministic TP / SL / Trailing Stop / Liquidation bracket evaluator.
 * Tracks peak PnL % per position, ratchets trailing stop strictly upward, and
 * detects the instant price crosses Liquidation, TP, SL, or Trailing Stop.
 */
export function evaluatePositionBrackets(
  pos: BracketEvaluationInput,
  currentPrice: number,
): BracketEvaluationResult {
  const rawMovePct =
    pos.direction === 'LONG'
      ? (currentPrice - pos.entryPrice) / pos.entryPrice
      : (pos.entryPrice - currentPrice) / pos.entryPrice
  const effectiveMultiplier = Math.max(0, 1 + rawMovePct * pos.leverage - pos.houseEdge)
  const roiPct = round2((effectiveMultiplier - 1) * 100)

  let nextPeakRoiPct = Math.max(pos.peakRoiPct, roiPct)
  let nextTrailingStopRoiPct = pos.trailingStopRoiPct
  let nextTrailingStopPrice = pos.trailingStopPrice
  let trailRatcheted = false

  const hitLiq =
    pos.direction === 'LONG'
      ? currentPrice <= pos.liquidationPrice
      : currentPrice >= pos.liquidationPrice
  if (hitLiq) {
    return {
      triggeredReason: 'liquidated',
      exitPrice: pos.liquidationPrice,
      roiPct: -100,
      nextPeakRoiPct,
      nextTrailingStopRoiPct,
      nextTrailingStopPrice,
      trailRatcheted: false,
    }
  }

  if (pos.trailingStopPct !== null && pos.trailingStopPct > 0) {
    nextPeakRoiPct = Math.max(pos.peakRoiPct, roiPct)
    const desiredTrailRoi = round2(Math.max(-95, nextPeakRoiPct - pos.trailingStopPct))
    if (nextTrailingStopRoiPct === null || desiredTrailRoi > nextTrailingStopRoiPct) {
      nextTrailingStopRoiPct = desiredTrailRoi
      nextTrailingStopPrice = computeTrailingStopPrice(
        pos.entryPrice,
        pos.direction,
        pos.leverage,
        pos.houseEdge,
        desiredTrailRoi,
      )
      trailRatcheted = true
    }
  }

  if (pos.takeProfitPrice !== null) {
    const hitTp =
      pos.direction === 'LONG'
        ? currentPrice >= pos.takeProfitPrice
        : currentPrice <= pos.takeProfitPrice
    if (hitTp) {
      return {
        triggeredReason: 'tp',
        exitPrice: currentPrice,
        roiPct,
        nextPeakRoiPct,
        nextTrailingStopRoiPct,
        nextTrailingStopPrice,
        trailRatcheted,
      }
    }
  }

  if (pos.stopLossPrice !== null) {
    const hitSl =
      pos.direction === 'LONG'
        ? currentPrice <= pos.stopLossPrice
        : currentPrice >= pos.stopLossPrice
    if (hitSl) {
      return {
        triggeredReason: 'sl',
        exitPrice: currentPrice,
        roiPct,
        nextPeakRoiPct,
        nextTrailingStopRoiPct,
        nextTrailingStopPrice,
        trailRatcheted,
      }
    }
  }

  if (nextTrailingStopPrice !== null) {
    const hitTrail =
      pos.direction === 'LONG'
        ? currentPrice <= nextTrailingStopPrice
        : currentPrice >= nextTrailingStopPrice
    if (hitTrail) {
      return {
        triggeredReason: 'trail-tp',
        exitPrice: currentPrice,
        roiPct,
        nextPeakRoiPct,
        nextTrailingStopRoiPct,
        nextTrailingStopPrice,
        trailRatcheted,
      }
    }
  }

  return {
    triggeredReason: null,
    exitPrice: currentPrice,
    roiPct,
    nextPeakRoiPct,
    nextTrailingStopRoiPct,
    nextTrailingStopPrice,
    trailRatcheted,
  }
}

function computePositionMetrics(position: ActivePosition, currentPrice: number) {
  const rawMovePct =
    position.direction === 'LONG'
      ? (currentPrice - position.entryPrice) / position.entryPrice
      : (position.entryPrice - currentPrice) / position.entryPrice

  const effectiveMultiplier = Math.max(0, 1 + rawMovePct * position.leverage - position.houseEdge)
  const currentReturn = round2(position.margin * effectiveMultiplier)
  const unrealizedPnl = round2(currentReturn - position.margin)
  const roiPct = round2((effectiveMultiplier - 1) * 100)

  const distToLiqPct =
    position.direction === 'LONG'
      ? ((currentPrice - position.liquidationPrice) / Math.max(1e-9, currentPrice)) * 100
      : ((position.liquidationPrice - currentPrice) / Math.max(1e-9, currentPrice)) * 100

  const initialLiqGapPct =
    (Math.abs(position.entryPrice - position.liquidationPrice) / Math.max(1e-9, position.entryPrice)) * 100

  const safetyRatio =
    initialLiqGapPct > 0 ? Math.max(0, Math.min(1, distToLiqPct / initialLiqGapPct)) : 0

  return {
    effectiveMultiplier,
    currentReturn,
    unrealizedPnl,
    roiPct,
    distToLiqPct: Math.max(0, distToLiqPct),
    safetyRatio,
  }
}

export function LeverageArenaGame() {
  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const turboMode = useWalletStore((s) => s.turboMode)
  const soundMuted = useWalletStore((s) => s.soundMuted)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  // Single source of truth shared with GameWorkspace (catalog.ts) — zero conflicting RTP numbers
  const effectiveRtpPct = oddsBoostedRtp(CATALOG_BASE_RTP_PCT, oddsMode)
  const houseEdge = useMemo(
    () => Math.max(0.004, Number((1 - effectiveRtpPct / 100).toFixed(4))),
    [effectiveRtpPct],
  )

  const [assetId, setAssetId] = useState<LiveAssetId>('BTC')
  const [direction, setDirection] = useState<TradeDirection>('LONG')
  const [margin, setMargin] = useState<number>(25)
  const [leverageIndex, setLeverageIndex] = useState<number>(4) // default 250x
  const [takeProfitPct, setTakeProfitPct] = useState<number | null>(100)
  const [customTpInput, setCustomTpInput] = useState<string>('')
  const [stopLossPct, setStopLossPct] = useState<number | null>(50)
  const [customSlInput, setCustomSlInput] = useState<string>('')
  const [trailingStopPct, setTrailingStopPct] = useState<number | null>(null)
  const [editingBracketId, setEditingBracketId] = useState<string | null>(null)
  const [blitzTimerSec, setBlitzTimerSec] = useState<BlitzDurationSec>(null)
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now())
  const [chartMode, setChartMode] = useState<ChartDisplayMode>('hybrid')
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('5s')
  const [showEma, setShowEma] = useState<boolean>(true)
  const [showFloorTape, setShowFloorTape] = useState<boolean>(true)
  const [quickCloseOnSpace, setQuickCloseOnSpace] = useState<boolean>(true)
  const [mobileControlsOpen, setMobileControlsOpen] = useState<boolean>(false)

  const [positions, setPositions] = useState<ActivePosition[]>([])
  const [livePrice, setLivePrice] = useState<number>(LIVE_ASSET_MAP.BTC.fallbackBasePrice)
  const [results, setResults] = useState<BetResult[]>([])
  const [tradeTape, setTradeTape] = useState<ClosedTradeEntry[]>([])
  const [bigWin, setBigWin] = useState<LeverageBigWinState | null>(null)
  const [statusBanner, setStatusBanner] = useState<{
    id: number
    kind: SettleReason | 'info'
    text: string
    detail: string
  } | null>(null)
  const [streamMeta, setStreamMeta] = useState<{
    seedHash: string
    clientSeed: string
    nonce: number
    tick: number
  }>(() => {
    const f = getFairnessState()
    return { seedHash: f.serverSeed.slice(0, 12), clientSeed: f.clientSeed, nonce: f.nonce, tick: 0 }
  })

  const asset = LIVE_ASSET_MAP[assetId]
  const leverage: LeverageStop = LEVERAGE_STOPS[leverageIndex] ?? 100
  const quickMargins = useMemo(() => getAdaptiveQuickMargins(balance), [balance])

  // Refs for 60fps canvas rendering & exact zero-drift price locking
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const assetIdRef = useRef<LiveAssetId>(assetId)
  const timeframeRef = useRef<ChartTimeframe>(timeframe)
  const showEmaRef = useRef<boolean>(showEma)
  const showFloorTapeRef = useRef<boolean>(showFloorTape)
  const streamSeedRef = useRef<string>('')
  const candlesRef = useRef<Candle[]>([])
  const liveBaseCandlesRef = useRef<Candle[]>([])
  const liveTickBufferRef = useRef<LiveTickSample[]>([])
  const priceRef = useRef<number>(LIVE_ASSET_MAP.BTC.fallbackBasePrice)
  const prevTickPriceRef = useRef<number>(LIVE_ASSET_MAP.BTC.fallbackBasePrice)
  const tickIndexRef = useRef<number>(0)
  const yBoundsRef = useRef<{ min: number; max: number } | null>(null)
  const positionsRef = useRef<ActivePosition[]>([])
  const burstRef = useRef<ShockwaveBurst | null>(null)
  const ghostBubblesRef = useRef<FloorGhostBubble[]>([])
  const lastGhostSpawnRef = useRef<number>(0)
  const ghostSeqRef = useRef<number>(0)
  const bannerTimerRef = useRef<number | null>(null)
  const bonusBgmRef = useRef<boolean>(false)
  const lastPriceCommitRef = useRef<number>(0)
  const trailingPriceTimerRef = useRef<number | null>(null)

  assetIdRef.current = assetId
  timeframeRef.current = timeframe
  showEmaRef.current = showEma
  showFloorTapeRef.current = showFloorTape
  positionsRef.current = positions

  const maybeSpawnFloorGhost = useCallback((nextPrice: number, prevPrice: number) => {
    if (!showFloorTapeRef.current) return
    const now = performance.now()
    if (now - lastGhostSpawnRef.current < 1250) return

    const spec = LIVE_ASSET_MAP[assetIdRef.current]
    const delta = nextPrice - prevPrice
    const absRel = Math.abs(delta) / Math.max(1e-9, prevPrice)
    const sharpMove = absRel >= spec.simTickVol * 0.48
    const cadenceHit = tickIndexRef.current % 8 === 0 && absRel > 0
    if (!sharpMove && !cadenceHit) return

    const seedBase = streamSeedRef.current || 'gampo-trading-floor-v1'
    const n = tickIndexRef.current
    const uHandle = verifyRoll(seedBase, assetIdRef.current, n, 'ghost:handle')
    const uKind = verifyRoll(seedBase, assetIdRef.current, n, 'ghost:kind')
    const uMag = verifyRoll(seedBase, assetIdRef.current, n, 'ghost:mag')
    const uX = verifyRoll(seedBase, assetIdRef.current, n, 'ghost:x')

    const handle =
      FLOOR_TRADER_HANDLES[Math.floor(uHandle * FLOOR_TRADER_HANDLES.length)] ?? '@Kuroha'
    const isLiq = uKind < (sharpMove ? 0.34 : 0.22)
    const roiJump = Math.round(48 + Math.pow(uMag, 1.3) * (sharpMove ? 340 : 185))
    const tag = isLiq ? 'LIQ' : `+${roiJump}%`

    lastGhostSpawnRef.current = now
    ghostSeqRef.current += 1
    const bubble: FloorGhostBubble = {
      id: ghostSeqRef.current,
      handle,
      tag,
      kind: isLiq ? 'liq' : 'win',
      xRatio: 0.2 + uX * 0.62,
      price: nextPrice,
      startedAt: now,
      durationMs: 2450,
    }
    ghostBubblesRef.current = [...ghostBubblesRef.current.slice(-3), bubble]
  }, [])

  const showBanner = useCallback(
    (kind: SettleReason | 'info', text: string, detail: string) => {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current)
      }
      if (trailingPriceTimerRef.current !== null) {
        window.clearTimeout(trailingPriceTimerRef.current)
        trailingPriceTimerRef.current = null
      }
      setStatusBanner({ id: Date.now(), kind, text, detail })
      bannerTimerRef.current = window.setTimeout(() => {
        setStatusBanner(null)
        bannerTimerRef.current = null
      }, turboMode ? 1700 : 3200)
    },
    [turboMode],
  )

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current)
      }
      if (trailingPriceTimerRef.current !== null) {
        window.clearTimeout(trailingPriceTimerRef.current)
        trailingPriceTimerRef.current = null
      }
      // Protect any open virtual margin on navigation away
      const stranded = positionsRef.current
      if (stranded.length > 0) {
        positionsRef.current = []
        const markPrice = priceRef.current
        for (const pos of stranded) {
          const m = computePositionMetrics(pos, markPrice)
          walletStore.getState().creditReturn(m.currentReturn, GAME_SLUG, {
            action: 'auto-close-unmount',
            assetId: pos.assetId,
            multiplier: m.effectiveMultiplier,
          })
        }
      }
    }
  }, [])

  const settlePosition = useCallback(
    (activePos: ActivePosition, exitPrice: number, reason: SettleReason, silent = false) => {
      const currentList = positionsRef.current
      if (!currentList.some((p) => p.id === activePos.id)) return

      const nextList = currentList.filter((p) => p.id !== activePos.id)
      positionsRef.current = nextList
      setPositions(nextList)

      const metrics = computePositionMetrics(activePos, exitPrice)
      const finalMult = reason === 'liquidated' ? 0 : metrics.effectiveMultiplier
      const payout = reason === 'liquidated' ? 0 : round2(activePos.margin * finalMult)
      const pnl = round2(payout - activePos.margin)
      const roiPct = reason === 'liquidated' ? -100 : round2((finalMult - 1) * 100)

      creditReturn(payout, GAME_SLUG, {
        assetId: activePos.assetId,
        feedMode: activePos.feedMode,
        direction: activePos.direction,
        leverage: activePos.leverage,
        entryPrice: activePos.entryPrice,
        exitPrice,
        reason,
        multiplier: finalMult,
        nonce: activePos.receipt.nonce,
      })

      const now = Date.now()
      const spec = LIVE_ASSET_MAP[activePos.assetId]
      const showPrefix = true
      const remainingOpen = nextList.length

      if (!silent) {
        if (reason === 'liquidated') {
          playSound('explode')
          playSound('slotSlam', { rate: 0.82, volumeScale: 0.65 })
          burstRef.current = {
            kind: 'liquidated',
            xRatio: 0.86,
            price: activePos.liquidationPrice,
            startedAt: performance.now(),
            label: `#${activePos.slotNumber} LIQUIDATED`,
            sublabel: `-${formatCredits(activePos.margin)}`,
          }
          showBanner(
            'liquidated',
            `#${activePos.slotNumber} LIQUIDATED · ${activePos.direction} ${activePos.leverage}×`,
            `Crossed ${formatQuotePrice(activePos.liquidationPrice, spec.decimals, showPrefix)} · -${formatCredits(activePos.margin)}`,
          )
        } else if (reason === 'sl') {
          playSound('lose')
          triggerHaptic('slamStop')
          burstRef.current = {
            kind: 'sl',
            xRatio: 0.86,
            price: exitPrice,
            startedAt: performance.now(),
            label: `#${activePos.slotNumber} SL HIT · ${formatMultiplier(finalMult)}`,
            sublabel: `${pnl >= 0 ? '+' : ''}${formatCredits(pnl)}`,
          }
          showBanner(
            'sl',
            `#${activePos.slotNumber} SL HIT · ${formatMultiplier(finalMult)}`,
            `Stop-Loss @ ${formatQuotePrice(exitPrice, spec.decimals, showPrefix)} · ${pnl >= 0 ? '+' : ''}${formatCredits(pnl)}`,
          )
        } else {
          const wonProfit = pnl > 0
          const isTpOrTrail = reason === 'tp' || reason === 'trail-tp'
          const hitContext = `${activePos.direction} ${activePos.leverage}× ${activePos.assetId}/USDT · ${roiPct >= 0 ? '+' : ''}${roiPct.toFixed(1)}% ROI`
          const hitSubdetail = `Entry ${formatQuotePrice(activePos.entryPrice, spec.decimals, showPrefix)} → Exit ${formatQuotePrice(exitPrice, spec.decimals, showPrefix)}`

          if (wonProfit) {
            triggerHaptic('win')
            if (remainingOpen > 0) {
              if (finalMult >= 1.5 || roiPct >= 50 || isTpOrTrail) {
                setBigWin({
                  amount: payout,
                  multiplier: round2(finalMult),
                  isMidGame: true,
                  presentationMode: 'side-ribbon',
                  hitContext,
                  hitSubdetail,
                  roundKey: activePos.id,
                })
              }
              if (isTpOrTrail || finalMult >= 2) {
                playSound('cashout')
                playSound('slotCoinShower', { volumeScale: 0.65 })
              } else {
                playSound('cashout')
              }
            } else if (finalMult >= getBigWinThreshold('crash') || roiPct >= 100) {
              setBigWin({
                amount: payout,
                multiplier: round2(finalMult),
                isMidGame: false,
                presentationMode: 'center-modal',
                hitContext,
                hitSubdetail,
                roundKey: activePos.id,
              })
              playSound('bigwin')
              playSound('slotCoinShower', { volumeScale: 0.78 })
            } else if (isTpOrTrail) {
              playSound('cashout')
              playSound('slotCoinShower', { volumeScale: 0.72 })
            } else {
              playSound('cashout')
            }
          } else {
            triggerHaptic('cashout')
            playSound('click')
          }

          burstRef.current = {
            kind:
              reason === 'trail-tp'
                ? 'trail-tp'
                : reason === 'tp'
                  ? 'tp'
                  : reason === 'blitz-expired'
                    ? 'blitz-expired'
                    : 'closed',
            xRatio: 0.86,
            price: exitPrice,
            startedAt: performance.now(),
            label:
              reason === 'trail-tp'
                ? `#${activePos.slotNumber} TRAILING STOP · ${formatMultiplier(finalMult)}`
                : reason === 'tp'
                  ? `#${activePos.slotNumber} TP HIT · ${formatMultiplier(finalMult)}`
                  : reason === 'blitz-expired'
                    ? `#${activePos.slotNumber} BLITZ ${activePos.blitzDurationSec ?? 15}s · ${formatMultiplier(finalMult)}`
                    : `#${activePos.slotNumber} CLOSED · ${formatMultiplier(finalMult)}`,
            sublabel: `${pnl >= 0 ? '+' : ''}${formatCredits(pnl)}`,
          }
          showBanner(
            reason === 'trail-tp'
              ? 'trail-tp'
              : reason === 'tp'
                ? 'tp'
                : reason === 'blitz-expired'
                  ? 'blitz-expired'
                  : 'closed',
            reason === 'trail-tp'
              ? `#${activePos.slotNumber} TRAILING STOP · ${formatMultiplier(finalMult)}`
              : reason === 'tp'
                ? `#${activePos.slotNumber} TP HIT · ${formatMultiplier(finalMult)}`
                : reason === 'blitz-expired'
                  ? `#${activePos.slotNumber} BLITZ ${activePos.blitzDurationSec ?? 15}s EXPIRED · ${formatMultiplier(finalMult)}`
                  : `#${activePos.slotNumber} CLOSED · ${formatMultiplier(finalMult)}`,
            `${pnl >= 0 ? '+' : ''}${formatCredits(pnl)} (${roiPct >= 0 ? '+' : ''}${roiPct.toFixed(1)}% ROI)`,
          )
        }
      }

      const closedEntry: ClosedTradeEntry = {
        id: activePos.id,
        assetId: activePos.assetId,
        feedMode: activePos.feedMode,
        direction: activePos.direction,
        leverage: activePos.leverage,
        margin: activePos.margin,
        entryPrice: activePos.entryPrice,
        exitPrice,
        payout,
        pnl,
        effectiveMultiplier: round2(finalMult),
        roiPct,
        reason,
        nonce: activePos.receipt.nonce,
        createdAt: now,
      }
      setTradeTape((prev) => [closedEntry, ...prev].slice(0, 16))

      const betResult: BetResult = {
        id: activePos.id,
        game: GAME_SLUG,
        stake: activePos.margin,
        payout,
        net: pnl,
        multiplier: round2(finalMult),
        won: payout > activePos.margin,
        nonce: activePos.receipt.nonce,
        roll: activePos.receipt.roll,
        fairness: activePos.receipt,
        createdAt: now,
        meta: {
          assetId: activePos.assetId,
          feedMode: activePos.feedMode,
          direction: activePos.direction,
          leverage: activePos.leverage,
          reason,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 12))
    },
    [creditReturn, showBanner],
  )

  const evaluateOpenPositions = useCallback(
    (currentPrice: number) => {
      const snapshot = positionsRef.current
      if (snapshot.length === 0) return

      let mutatedTrail = false
      for (const pos of snapshot) {
        if (pos.assetId !== assetIdRef.current) continue

        const evalRes = evaluatePositionBrackets(pos, currentPrice)
        if (evalRes.nextPeakRoiPct !== pos.peakRoiPct) {
          pos.peakRoiPct = evalRes.nextPeakRoiPct
        }
        if (evalRes.trailRatcheted) {
          pos.trailingStopRoiPct = evalRes.nextTrailingStopRoiPct
          pos.trailingStopPrice = evalRes.nextTrailingStopPrice
          mutatedTrail = true
        }
        if (evalRes.triggeredReason !== null) {
          settlePosition(pos, evalRes.exitPrice, evalRes.triggeredReason)
        }
      }

      if (mutatedTrail && positionsRef.current.length > 0) {
        setPositions([...positionsRef.current])
      }
    },
    [settlePosition],
  )

  // Unified candle & header publisher for cliff-free Live Hybrid 250ms ticks
  const applyMarketTickToChart = useCallback(
    (nextPrice: number, tickHigh: number, tickLow: number, tickTimeMs: number) => {
      const prevPrice = prevTickPriceRef.current
      prevTickPriceRef.current = nextPrice
      priceRef.current = nextPrice
      tickIndexRef.current += 1

      liveTickBufferRef.current.push({
        price: nextPrice,
        high: tickHigh,
        low: tickLow,
        time: tickTimeMs,
      })
      if (liveTickBufferRef.current.length > 480) {
        liveTickBufferRef.current.shift()
      }

      const bucketMs = TIMEFRAME_MAP[timeframeRef.current].bucketMs
      const candles = candlesRef.current
      const bucketTime = Math.floor(tickTimeMs / bucketMs) * bucketMs
      const tip = candles[candles.length - 1]
      if (!tip) {
        candlesRef.current = [
          { open: nextPrice, high: tickHigh, low: tickLow, close: nextPrice, time: bucketTime },
        ]
      } else if (bucketTime > tip.time) {
        const nextOpen = tip.close
        candles.push({
          open: nextOpen,
          high: Math.max(nextOpen, tickHigh, nextPrice),
          low: Math.min(nextOpen, tickLow, nextPrice),
          close: nextPrice,
          time: bucketTime,
        })
        if (candles.length > MAX_CANDLES) candles.shift()
      } else {
        tip.close = nextPrice
        if (tickHigh > tip.high) tip.high = tickHigh
        if (tickLow < tip.low) tip.low = tickLow
      }

      maybeSpawnFloorGhost(nextPrice, prevPrice)

      // Sync React header state tightly (with trailing flush) so header & Y-axis pill never drift
      const now = performance.now()
      const elapsed = now - lastPriceCommitRef.current
      if (elapsed >= 50 || positionsRef.current.length > 0) {
        if (trailingPriceTimerRef.current !== null) {
          window.clearTimeout(trailingPriceTimerRef.current)
          trailingPriceTimerRef.current = null
        }
        lastPriceCommitRef.current = now
        setLivePrice(nextPrice)
      } else if (trailingPriceTimerRef.current === null) {
        trailingPriceTimerRef.current = window.setTimeout(() => {
          trailingPriceTimerRef.current = null
          lastPriceCommitRef.current = performance.now()
          setLivePrice(priceRef.current)
        }, Math.max(16, 50 - elapsed))
      }

      setStreamMeta((prev) => ({ ...prev, tick: prev.tick + 1 }))
      evaluateOpenPositions(nextPrice)
    },
    [evaluateOpenPositions, maybeSpawnFloorGhost],
  )

  const canSafelyReanchor = useCallback(() => positionsRef.current.length === 0, [])

  // Low-latency tick callback directly from Unified Live Hybrid Engine
  const handleLiveHybridTick = useCallback(
    (tick: LiveHybridTickEvent) => {
      if (tick.assetId !== assetIdRef.current) return

      if (tick.wasReanchored) {
        liveTickBufferRef.current = []
        if (candlesRef.current.length > 0) {
          candlesRef.current = rescaleCandlesToAnchor(candlesRef.current, tick.price)
        }
        if (liveBaseCandlesRef.current.length > 0) {
          liveBaseCandlesRef.current = rescaleCandlesToAnchor(liveBaseCandlesRef.current, tick.price)
        }
        yBoundsRef.current = null
        prevTickPriceRef.current = tick.price
        priceRef.current = tick.price
        setLivePrice(tick.price)
        return
      }

      applyMarketTickToChart(tick.price, tick.high, tick.low, tick.time)
    },
    [applyMarketTickToChart],
  )

  // Unified Cliff-Free Live Hybrid Market Feed (Real Binance/Kraken/Coinbase Anchor + 250ms Fast Ticks)
  const liveFeed = useLiveHybridMarketFeed(assetId, {
    onTick: handleLiveHybridTick,
    canReanchor: canSafelyReanchor,
  })

  // Sync real-anchored 1m candles cleanly into Canvas refs when initial history loads or updates
  useEffect(() => {
    if (liveFeed.assetId !== assetId) return

    if (liveFeed.candles.length > 0) {
      liveBaseCandlesRef.current = liveFeed.candles.map((c) => ({
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        time: c.time,
      }))
      const currentTip = priceRef.current
      const feedTip = liveFeed.price
      const useFeedTip =
        positionsRef.current.length === 0 &&
        Math.abs(feedTip - currentTip) / Math.max(feedTip, 1e-9) > 0.02
      const lockedTip = useFeedTip ? feedTip : currentTip > 0 ? currentTip : feedTip
      if (useFeedTip) {
        liveTickBufferRef.current = []
        yBoundsRef.current = null
        prevTickPriceRef.current = lockedTip
        priceRef.current = lockedTip
        setLivePrice(lockedTip)
      }
      candlesRef.current = resampleLiveCandles(
        liveBaseCandlesRef.current,
        liveTickBufferRef.current,
        timeframeRef.current,
        lockedTip,
      )
    }
  }, [assetId, liveFeed.assetId, liveFeed.candles, liveFeed.price])

  // Reset chart Y-bounds & tick buffers cleanly whenever asset switches
  useEffect(() => {
    const base = LIVE_ASSET_MAP[assetId].fallbackBasePrice
    priceRef.current = base
    prevTickPriceRef.current = base
    setLivePrice(base)
    yBoundsRef.current = null
    burstRef.current = null
    ghostBubblesRef.current = []
    liveTickBufferRef.current = []
  }, [assetId])

  // Immediately re-aggregate candles whenever timeframe (1s / 5s / 15s / 1m) changes
  useEffect(() => {
    if (liveBaseCandlesRef.current.length > 0 || liveTickBufferRef.current.length > 0) {
      candlesRef.current = resampleLiveCandles(
        liveBaseCandlesRef.current,
        liveTickBufferRef.current,
        timeframe,
        priceRef.current,
      )
    }
    yBoundsRef.current = null
  }, [timeframe])

  // Clear ghost bubbles immediately when user toggles Floor Tape OFF
  useEffect(() => {
    if (!showFloorTape) {
      ghostBubblesRef.current = []
    }
  }, [showFloorTape])

  // Escalate BGM tension while any high-leverage position is open
  useEffect(() => {
    const highTension = positions.some((p) => p.leverage >= 100)
    if (highTension && !bonusBgmRef.current) {
      bonusBgmRef.current = true
      bgmEngine.setGameTheme('crash', 'bonus')
    } else if (!highTension && bonusBgmRef.current) {
      bonusBgmRef.current = false
      bgmEngine.setGameTheme('crash', 'idle')
    }
  }, [positions])

  // 60fps HTML5 Canvas Live Candlestick + Price Spline + Multi-Position Entry/TP/SL/Liq Renderer
  useEffect(() => {
    const host = canvasHostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 640
    let height = 380
    let rafId = 0

    const resize = () => {
      const rect = host.getBoundingClientRect()
      width = Math.max(280, Math.floor(rect.width))
      height = Math.max(260, Math.floor(rect.height))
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
      const spec = LIVE_ASSET_MAP[assetId]
      const isLiveMode = true
      const candles = candlesRef.current
      // Exact live tick price locked 1:1 with the header readout (ZERO drift!)
      const exactPrice = priceRef.current
      const openList = positionsRef.current

      // Aggregate unrealized P&L for ambient mood wash
      let totalUnrealizedPnl = 0
      let minSafetyRatio = 1
      for (const p of openList) {
        const m = computePositionMetrics(p, exactPrice)
        totalUnrealizedPnl += m.unrealizedPnl
        if (m.safetyRatio < minSafetyRatio) minSafetyRatio = m.safetyRatio
      }

      // Apply subtle damped micro-shake during Liquidation Shatter impact
      const activeBurst = burstRef.current
      let shakeX = 0
      let shakeY = 0
      if (!reducedMotion && activeBurst && activeBurst.kind === 'liquidated') {
        const shakeElapsed = nowMs - activeBurst.startedAt
        if (shakeElapsed >= 0 && shakeElapsed < 280) {
          const decay = 1 - shakeElapsed / 280
          shakeX = Math.sin(shakeElapsed * 0.085) * 5.2 * decay
          shakeY = Math.cos(shakeElapsed * 0.11) * 3.4 * decay
        }
      }

      ctx.save()
      if (shakeX !== 0 || shakeY !== 0) {
        ctx.translate(shakeX, shakeY)
      }

      // Clear background with deep obsidian gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, height)
      bgGrad.addColorStop(0, '#0a1017')
      bgGrad.addColorStop(0.55, '#0d141d')
      bgGrad.addColorStop(1, '#080c12')
      ctx.fillStyle = bgGrad
      ctx.fillRect(-10, -10, width + 20, height + 20)

      // Ambient P&L glow wash
      if (openList.length > 0) {
        const isProfit = totalUnrealizedPnl >= 0
        const dangerBoost = !isProfit ? (1 - minSafetyRatio) * 0.26 : 0
        const auraGrad = ctx.createRadialGradient(
          width * 0.5,
          isProfit ? 0 : height,
          10,
          width * 0.5,
          height * 0.5,
          width * 0.72,
        )
        if (isProfit) {
          auraGrad.addColorStop(0, 'rgba(0, 231, 1, 0.15)')
          auraGrad.addColorStop(1, 'rgba(0, 231, 1, 0)')
        } else {
          auraGrad.addColorStop(0, `rgba(244, 63, 94, ${0.14 + dangerBoost})`)
          auraGrad.addColorStop(1, 'rgba(244, 63, 94, 0)')
        }
        ctx.fillStyle = auraGrad
        ctx.fillRect(0, 0, width, height)
      }

      const axisWidth = width < 440 ? 70 : 86
      const padLeft = 12
      const padTop = 20
      const padBottom = 26
      const chartW = Math.max(120, width - padLeft - axisWidth)
      const chartH = Math.max(120, height - padTop - padBottom)

      // Compute dynamic Y-axis bounds including open position levels
      let rawMin = exactPrice
      let rawMax = exactPrice
      const maxLevOpen = openList.reduce((acc, p) => Math.max(acc, p.leverage), 0)
      const boundStart = maxLevOpen >= 250 ? Math.max(0, candles.length - 22) : 0
      for (let i = boundStart; i < candles.length; i += 1) {
        const c = candles[i]
        if (c.low < rawMin) rawMin = c.low
        if (c.high > rawMax) rawMax = c.high
      }

      const baseSpan = Math.max(rawMax - rawMin, exactPrice * 0.0008)
      for (const pos of openList) {
        rawMin = Math.min(rawMin, pos.entryPrice, pos.liquidationPrice)
        rawMax = Math.max(rawMax, pos.entryPrice, pos.liquidationPrice)
        if (pos.stopLossPrice !== null) {
          rawMin = Math.min(rawMin, pos.stopLossPrice)
          rawMax = Math.max(rawMax, pos.stopLossPrice)
        }
        if (pos.trailingStopPrice !== null) {
          rawMin = Math.min(rawMin, pos.trailingStopPrice)
          rawMax = Math.max(rawMax, pos.trailingStopPrice)
        }
        if (pos.takeProfitPrice !== null) {
          if (Math.abs(pos.takeProfitPrice - pos.entryPrice) <= baseSpan * 3.0) {
            rawMin = Math.min(rawMin, pos.takeProfitPrice)
            rawMax = Math.max(rawMax, pos.takeProfitPrice)
          }
        }
      }

      const minSpan = Math.max(exactPrice * 0.0005, rawMax - rawMin)
      const targetMin = rawMin - minSpan * 0.14
      const targetMax = rawMax + minSpan * 0.14

      if (!yBoundsRef.current) {
        yBoundsRef.current = { min: targetMin, max: targetMax }
      } else {
        const smoothY = reducedMotion ? 1 : 0.18
        yBoundsRef.current.min += (targetMin - yBoundsRef.current.min) * smoothY
        yBoundsRef.current.max += (targetMax - yBoundsRef.current.max) * smoothY
      }

      const yMin = yBoundsRef.current.min
      const yMax = Math.max(yMin + 1e-9, yBoundsRef.current.max)
      const priceToY = (p: number) => padTop + (1 - (p - yMin) / (yMax - yMin)) * chartH

      // Horizontal & vertical subtle grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)'
      ctx.lineWidth = 1
      const gridRows = 5
      ctx.font = '600 9.5px "JetBrains Mono", ui-monospace, monospace'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'

      for (let r = 0; r <= gridRows; r += 1) {
        const gy = padTop + (chartH * r) / gridRows
        const gp = yMax - ((yMax - yMin) * r) / gridRows
        ctx.beginPath()
        ctx.moveTo(padLeft, gy)
        ctx.lineTo(padLeft + chartW, gy)
        ctx.stroke()

        ctx.fillStyle = 'rgba(148, 163, 184, 0.65)'
        ctx.fillText(formatQuotePrice(gp, spec.decimals, isLiveMode), padLeft + chartW + 5, gy)
      }

      const gridCols = 6
      for (let c = 1; c < gridCols; c += 1) {
        const gx = padLeft + (chartW * c) / gridCols
        ctx.beginPath()
        ctx.moveTo(gx, padTop)
        ctx.lineTo(gx, padTop + chartH)
        ctx.stroke()
      }

      // Glowing Crimson Liquidation Zone Bands for all open positions
      const liqPulse = reducedMotion ? 0.5 : (Math.sin(nowMs / 280) + 1) / 2
      for (const pos of openList) {
        const liqY = Math.max(padTop, Math.min(padTop + chartH, priceToY(pos.liquidationPrice)))
        ctx.save()
        ctx.beginPath()
        if (pos.direction === 'LONG') {
          ctx.rect(padLeft, liqY, chartW, Math.max(0, padTop + chartH - liqY))
        } else {
          ctx.rect(padLeft, padTop, chartW, Math.max(0, liqY - padTop))
        }
        const bandGrad =
          pos.direction === 'LONG'
            ? ctx.createLinearGradient(0, liqY, 0, padTop + chartH)
            : ctx.createLinearGradient(0, liqY, 0, padTop)
        bandGrad.addColorStop(0, `rgba(244, 63, 94, ${0.22 + liqPulse * 0.08})`)
        bandGrad.addColorStop(1, 'rgba(136, 19, 55, 0.09)')
        ctx.fillStyle = bandGrad
        ctx.fill()
        ctx.clip()

        ctx.strokeStyle = 'rgba(244, 63, 94, 0.24)'
        ctx.lineWidth = 1.15
        for (let sx = -height; sx < width + height; sx += 18) {
          ctx.beginPath()
          ctx.moveTo(sx, padTop)
          ctx.lineTo(sx + height * 0.5, padTop + chartH)
          ctx.stroke()
        }
        ctx.restore()
      }

      // Plot Candlesticks + Spline Line
      const count = candles.length
      if (count > 0) {
        const rightHeadX = padLeft + chartW * 0.92
        const slotWidth = Math.max(3.8, Math.min(13, (rightHeadX - padLeft) / Math.max(count, 24)))
        const startX = rightHeadX - (count - 1) * slotWidth
        const bodyWidth = Math.max(2.4, slotWidth * 0.62)

        const points: Array<{ x: number; y: number }> = []

        for (let i = 0; i < count; i += 1) {
          const c = candles[i]
          const isLast = i === count - 1
          const closeVal = isLast ? exactPrice : c.close
          const highVal = isLast ? Math.max(c.high, exactPrice) : c.high
          const lowVal = isLast ? Math.min(c.low, exactPrice) : c.low
          const x = startX + i * slotWidth
          const yOpen = priceToY(c.open)
          const yClose = priceToY(closeVal)
          const yHigh = priceToY(highVal)
          const yLow = priceToY(lowVal)
          points.push({ x, y: yClose })

          if (chartMode !== 'line') {
            const bull = closeVal >= c.open
            const wickColor = bull ? 'rgba(0, 231, 1, 0.72)' : 'rgba(244, 63, 94, 0.78)'
            const fillColor = bull ? '#00e701' : '#f43f5e'

            ctx.strokeStyle = wickColor
            ctx.lineWidth = 1.25
            ctx.beginPath()
            ctx.moveTo(x, yHigh)
            ctx.lineTo(x, yLow)
            ctx.stroke()

            const top = Math.min(yOpen, yClose)
            const bodyH = Math.max(1.8, Math.abs(yClose - yOpen))
            ctx.fillStyle = fillColor
            ctx.globalAlpha = chartMode === 'hybrid' ? 0.74 : 0.92
            ctx.fillRect(x - bodyWidth / 2, top, bodyWidth, bodyH)
            ctx.globalAlpha = 1
          }
        }

        if (chartMode !== 'candles' && points.length > 1) {
          const lastPt = points[points.length - 1]
          const firstPt = points[0]
          const lineStroke =
            openList.length > 0
              ? totalUnrealizedPnl >= 0
                ? '#00e701'
                : '#fb7185'
              : spec.accentHex

          if (chartMode === 'line') {
            const areaGrad = ctx.createLinearGradient(0, padTop, 0, padTop + chartH)
            areaGrad.addColorStop(
              0,
              openList.length > 0
                ? totalUnrealizedPnl >= 0
                  ? 'rgba(0, 231, 1, 0.22)'
                  : 'rgba(244, 63, 94, 0.22)'
                : spec.glowRgba,
            )
            areaGrad.addColorStop(1, 'rgba(13, 17, 23, 0)')
            ctx.beginPath()
            ctx.moveTo(firstPt.x, padTop + chartH)
            for (const pt of points) ctx.lineTo(pt.x, pt.y)
            ctx.lineTo(lastPt.x, padTop + chartH)
            ctx.closePath()
            ctx.fillStyle = areaGrad
            ctx.fill()
          }

          ctx.save()
          ctx.beginPath()
          ctx.moveTo(points[0].x, points[0].y)
          for (let i = 1; i < points.length; i += 1) {
            ctx.lineTo(points[i].x, points[i].y)
          }
          ctx.strokeStyle = lineStroke
          ctx.lineWidth = chartMode === 'line' ? 2.6 : 2
          ctx.shadowColor = lineStroke
          ctx.shadowBlur = 10
          ctx.stroke()
          ctx.restore()

          const pulse = reducedMotion ? 0.5 : (Math.sin(nowMs / 240) + 1) / 2
          ctx.beginPath()
          ctx.arc(lastPt.x, lastPt.y, 6 + pulse * 6, 0, Math.PI * 2)
          ctx.fillStyle =
            lineStroke === '#fb7185'
              ? `rgba(251, 113, 133, ${0.28 - pulse * 0.18})`
              : `rgba(0, 231, 1, ${0.32 - pulse * 0.2})`
          ctx.fill()

          ctx.beginPath()
          ctx.arc(lastPt.x, lastPt.y, 4, 0, Math.PI * 2)
          ctx.fillStyle = '#ffffff'
          ctx.fill()
          ctx.lineWidth = 2
          ctx.strokeStyle = lineStroke
          ctx.stroke()
        }

        // Smooth Glowing Cyan EMA-9 & Amber EMA-21 Trend Ribbons
        if (showEmaRef.current && count >= 3) {
          const closes = candles.map((c, idx) => (idx === count - 1 ? exactPrice : c.close))
          const ema9 = computeEmaSeries(closes, 9)
          const ema21 = computeEmaSeries(closes, 21)

          // Translucent trend ribbon between EMA-9 and EMA-21
          ctx.save()
          ctx.beginPath()
          for (let i = 0; i < count; i += 1) {
            const x = startX + i * slotWidth
            const y = priceToY(ema9[i])
            if (i === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          for (let i = count - 1; i >= 0; i -= 1) {
            const x = startX + i * slotWidth
            const y = priceToY(ema21[i])
            ctx.lineTo(x, y)
          }
          ctx.closePath()
          const emaBull = ema9[count - 1] >= ema21[count - 1]
          ctx.fillStyle = emaBull ? 'rgba(34, 211, 238, 0.09)' : 'rgba(245, 158, 11, 0.09)'
          ctx.fill()

          // Glowing Cyan EMA-9 Curve
          ctx.beginPath()
          for (let i = 0; i < count; i += 1) {
            const x = startX + i * slotWidth
            const y = priceToY(ema9[i])
            if (i === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.strokeStyle = '#22d3ee'
          ctx.lineWidth = 1.6
          ctx.shadowColor = '#22d3ee'
          ctx.shadowBlur = 7
          ctx.stroke()

          // Glowing Amber EMA-21 Curve
          ctx.beginPath()
          for (let i = 0; i < count; i += 1) {
            const x = startX + i * slotWidth
            const y = priceToY(ema21[i])
            if (i === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.strokeStyle = '#f59e0b'
          ctx.lineWidth = 1.6
          ctx.shadowColor = '#f59e0b'
          ctx.shadowBlur = 7
          ctx.stroke()
          ctx.restore()

          // Compact EMA readout chip in top-left corner
          const ema9Tag = `EMA9 ${formatQuotePrice(ema9[count - 1], spec.decimals, isLiveMode)}`
          const ema21Tag = `EMA21 ${formatQuotePrice(ema21[count - 1], spec.decimals, isLiveMode)}`
          ctx.save()
          ctx.font = '700 9px "JetBrains Mono", ui-monospace, monospace'
          const w9 = ctx.measureText(ema9Tag).width
          const w21 = ctx.measureText(ema21Tag).width
          const chipW = w9 + w21 + 26
          ctx.fillStyle = 'rgba(7, 13, 21, 0.78)'
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.roundRect(padLeft + 4, 5, chipW, 16, 4)
          ctx.fill()
          ctx.stroke()
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          ctx.fillStyle = '#22d3ee'
          ctx.fillText(ema9Tag, padLeft + 10, 13)
          ctx.fillStyle = '#f59e0b'
          ctx.fillText(ema21Tag, padLeft + 18 + w9, 13)
          ctx.restore()
        }
      }

      // Live Floor Ghost Trade Bubbles (toggleable via Floor Tape pill)
      if (showFloorTapeRef.current && ghostBubblesRef.current.length > 0) {
        const surviving: FloorGhostBubble[] = []
        for (const ghost of ghostBubblesRef.current) {
          const age = nowMs - ghost.startedAt
          if (age >= ghost.durationMs) continue
          surviving.push(ghost)
          const p = Math.max(0, Math.min(1, age / ghost.durationMs))
          const easeOut = 1 - Math.pow(1 - p, 2)
          const alpha =
            p < 0.14 ? p / 0.14 : p > 0.65 ? Math.max(0, (1 - p) / 0.35) : 1
          const gx = padLeft + chartW * ghost.xRatio
          const baseY = Math.max(padTop + 34, Math.min(padTop + chartH - 22, priceToY(ghost.price)))
          const gy = baseY - 10 - easeOut * (reducedMotion ? 8 : 30)
          const label = `${ghost.handle} ${ghost.tag}`

          ctx.save()
          ctx.globalAlpha = alpha * 0.86
          ctx.font = '800 9.5px "JetBrains Mono", ui-monospace, monospace'
          const tw = ctx.measureText(label).width + 14
          const clampedX = Math.max(padLeft + 6, Math.min(padLeft + chartW - tw - 6, gx - tw / 2))
          const isLiqGhost = ghost.kind === 'liq'
          ctx.fillStyle = isLiqGhost ? 'rgba(56, 8, 22, 0.82)' : 'rgba(5, 34, 20, 0.82)'
          ctx.strokeStyle = isLiqGhost ? 'rgba(244, 63, 94, 0.72)' : 'rgba(0, 231, 1, 0.68)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.roundRect(clampedX, gy - 9, tw, 18, 9)
          ctx.fill()
          ctx.stroke()

          ctx.fillStyle = isLiqGhost ? '#fda4af' : '#86efac'
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          ctx.fillText(label, clampedX + 7, gy + 0.5)
          ctx.restore()
        }
        ghostBubblesRef.current = surviving
      }

      // Draw Entry, TP (emerald), SL (amber), and Liq (crimson) horizontal dashed overlays
      const usedLeftLabelYs: number[] = []
      const resolveLabelY = (rawY: number): number => {
        let candidate = Math.max(padTop + 10, Math.min(padTop + chartH - 10, rawY))
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const clash = usedLeftLabelYs.some((y) => Math.abs(y - candidate) < 18)
          if (!clash) break
          candidate = Math.min(padTop + chartH - 10, candidate + 19)
        }
        usedLeftLabelYs.push(candidate)
        return candidate
      }

      const drawLevelLine = (
        price: number,
        color: string,
        bgColor: string,
        labelText: string,
        dashPattern: number[],
        showAxisPill: boolean,
      ) => {
        const y = priceToY(price)
        if (y < padTop - 8 || y > padTop + chartH + 8) return
        const lineY = Math.max(padTop + 6, Math.min(padTop + chartH - 6, y))
        const pillCenterY = resolveLabelY(lineY)

        ctx.save()
        ctx.strokeStyle = color
        ctx.lineWidth = 1.65
        ctx.shadowColor = color
        ctx.shadowBlur = 7
        if (dashPattern.length > 0) ctx.setLineDash(dashPattern)
        ctx.beginPath()
        ctx.moveTo(padLeft, lineY)
        ctx.lineTo(padLeft + chartW, lineY)
        ctx.stroke()
        ctx.restore()

        // Left pill label
        ctx.font = '800 9.5px "Inter", system-ui, sans-serif'
        const labelW = ctx.measureText(labelText).width + 12
        const pillX = padLeft + 6
        const pillY = pillCenterY - 8.5
        ctx.fillStyle = bgColor
        ctx.strokeStyle = color
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(pillX, pillY, labelW, 17, 4.5)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(labelText, pillX + 6, pillCenterY + 0.5)

        if (showAxisPill) {
          const priceTag = formatQuotePrice(price, spec.decimals, isLiveMode)
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.roundRect(padLeft + chartW + 2, lineY - 8.5, axisWidth - 4, 17, 4)
          ctx.fill()
          ctx.fillStyle = '#061018'
          ctx.font = '800 9px "JetBrains Mono", ui-monospace, monospace'
          ctx.fillText(priceTag, padLeft + chartW + 5, lineY + 0.5)
        }
      }

      const showSlotPrefix = openList.length > 1
      const canvasPositions = openList.slice(-MAX_CANVAS_POSITION_LINES)
      for (const pos of canvasPositions) {
        const prefix = showSlotPrefix ? `#${pos.slotNumber} ` : ''
        drawLevelLine(
          pos.entryPrice,
          '#60a5fa',
          'rgba(15, 33, 66, 0.92)',
          `${prefix}ENTRY ${pos.direction} ${pos.leverage}×`,
          [8, 4],
          openList.length === 1,
        )
        if (pos.trailingStopPrice !== null && pos.trailingStopRoiPct !== null) {
          const trailPriceTag = formatQuotePrice(pos.trailingStopPrice, spec.decimals, isLiveMode)
          const trailRoiText = `${pos.trailingStopRoiPct >= 0 ? '+' : ''}${pos.trailingStopRoiPct.toFixed(0)}%`
          drawLevelLine(
            pos.trailingStopPrice,
            '#fb923c',
            'rgba(67, 20, 7, 0.94)',
            `${prefix}TRAIL ${pos.trailingStopPct ?? 20}% (${trailRoiText}) · ${trailPriceTag}`,
            [6, 3],
            openList.length === 1,
          )
        }
        if (pos.takeProfitPrice !== null && pos.takeProfitPct !== null) {
          const tpPriceTag = formatQuotePrice(pos.takeProfitPrice, spec.decimals, isLiveMode)
          drawLevelLine(
            pos.takeProfitPrice,
            '#00e701',
            'rgba(5, 46, 22, 0.92)',
            `${prefix}TP +${pos.takeProfitPct}% · ${tpPriceTag}`,
            [5, 4],
            openList.length === 1,
          )
        }
        if (pos.stopLossPrice !== null && pos.stopLossPct !== null) {
          const slPriceTag = formatQuotePrice(pos.stopLossPrice, spec.decimals, isLiveMode)
          drawLevelLine(
            pos.stopLossPrice,
            '#f43f5e',
            'rgba(69, 10, 26, 0.92)',
            `${prefix}SL -${pos.stopLossPct}% · ${slPriceTag}`,
            [5, 4],
            openList.length === 1,
          )
        }
        drawLevelLine(
          pos.liquidationPrice,
          '#f43f5e',
          'rgba(76, 5, 25, 0.94)',
          `${prefix}LIQ ZONE`,
          [4, 3],
          openList.length === 1,
        )
      }

      // Live Price Horizontal Dotted Guide + Axis Pill — LOCKED 1:1 TO exactPrice (ZERO DRIFT)
      const liveY = Math.max(padTop + 10, Math.min(padTop + chartH - 10, priceToY(exactPrice)))
      ctx.save()
      ctx.strokeStyle = 'rgba(244, 247, 251, 0.42)'
      ctx.lineWidth = 1
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(padLeft, liveY)
      ctx.lineTo(padLeft + chartW, liveY)
      ctx.stroke()
      ctx.restore()

      const liveTagColor =
        openList.length > 0
          ? totalUnrealizedPnl >= 0
            ? '#00e701'
            : '#f43f5e'
          : '#f4f7fb'
      ctx.fillStyle = liveTagColor
      ctx.beginPath()
      ctx.roundRect(padLeft + chartW + 2, liveY - 10, axisWidth - 4, 20, 4)
      ctx.fill()
      ctx.fillStyle = '#070b10'
      ctx.font = '800 9.5px "JetBrains Mono", ui-monospace, monospace'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(
        formatQuotePrice(exactPrice, spec.decimals, isLiveMode),
        padLeft + chartW + 5,
        liveY + 0.5,
      )

      // Enhanced Liquidation Shatter & Take-Profit Moon Shockwave Burst Animation
      const burst = burstRef.current
      if (burst) {
        const elapsed = nowMs - burst.startedAt
        const duration = reducedMotion ? 600 : 1600
        if (elapsed > duration) {
          burstRef.current = null
        } else {
          const p = elapsed / duration
          const bx = padLeft + chartW * burst.xRatio
          const by = Math.max(padTop + 24, Math.min(padTop + chartH - 24, priceToY(burst.price)))
          const isLiq = burst.kind === 'liquidated'
          const isSl = burst.kind === 'sl'
          const isTrail = burst.kind === 'trail-tp'
          const isMoon = burst.kind === 'tp' || isTrail
          const primaryRgb = isLiq
            ? '244, 63, 94'
            : isSl
              ? '245, 158, 11'
              : isTrail
                ? '34, 211, 238'
                : '0, 231, 1'

          // Edge flash vignette for Liquidation Shatter or Golden-Emerald Moonbeam wash for TP
          if (isLiq && p < 0.4) {
            const flashAlpha = (1 - p / 0.4) * 0.34
            const vig = ctx.createRadialGradient(
              width * 0.5,
              height * 0.5,
              width * 0.18,
              width * 0.5,
              height * 0.5,
              width * 0.72,
            )
            vig.addColorStop(0, `rgba(244, 63, 94, ${flashAlpha * 0.35})`)
            vig.addColorStop(1, `rgba(190, 18, 60, ${flashAlpha})`)
            ctx.fillStyle = vig
            ctx.fillRect(0, 0, width, height)
          } else if (isMoon && p < 0.45) {
            const moonAlpha = (1 - p / 0.45) * 0.24
            const moonGrad = ctx.createRadialGradient(bx, by, 8, bx, by, width * 0.55)
            moonGrad.addColorStop(0, `rgba(253, 224, 71, ${moonAlpha})`)
            moonGrad.addColorStop(0.5, `rgba(${primaryRgb}, ${moonAlpha * 0.7})`)
            moonGrad.addColorStop(1, 'rgba(0, 231, 1, 0)')
            ctx.fillStyle = moonGrad
            ctx.fillRect(0, 0, width, height)
          }

          for (let ring = 0; ring < 3; ring += 1) {
            const rp = Math.max(0, p - ring * 0.11)
            if (rp <= 0 || rp >= 1) continue
            const radius = 14 + rp * (isLiq ? 155 : isMoon ? 132 : 105)
            ctx.beginPath()
            ctx.arc(bx, by, radius, 0, Math.PI * 2)
            ctx.strokeStyle =
              isMoon && ring === 1
                ? `rgba(253, 224, 71, ${(1 - rp) * 0.85})`
                : `rgba(${primaryRgb}, ${(1 - rp) * 0.88})`
            ctx.lineWidth = (isLiq ? 3.8 : 3.2) * (1 - rp) + 0.8
            ctx.stroke()
          }

          if (isLiq) {
            // Polygonal glass-shatter shards flying outward with rotation & gravity
            const shardCount = 16
            for (let s = 0; s < shardCount; s += 1) {
              const angle = (s / shardCount) * Math.PI * 2 + (s % 3) * 0.14
              const speed = 55 + ((s * 37) % 85)
              const sx = bx + Math.cos(angle) * speed * p
              const sy = by + Math.sin(angle) * speed * p + 42 * p * p
              const alpha = Math.max(0, 1 - p * 1.15)
              const sz = (4.5 + (s % 4) * 1.8) * (1 - p * 0.45)
              ctx.save()
              ctx.translate(sx, sy)
              ctx.rotate(angle + p * (s % 2 === 0 ? 5.2 : -4.8))
              ctx.fillStyle = s % 3 === 0 ? `rgba(254, 205, 211, ${alpha})` : `rgba(244, 63, 94, ${alpha})`
              ctx.beginPath()
              ctx.moveTo(-sz, -sz * 0.5)
              ctx.lineTo(sz, 0)
              ctx.lineTo(-sz * 0.3, sz * 0.8)
              ctx.closePath()
              ctx.fill()
              ctx.restore()
            }
          } else {
            // Rising golden-emerald moonbeam comet sparks
            const sparkCount = isMoon ? 20 : 14
            for (let s = 0; s < sparkCount; s += 1) {
              const angle = (s / sparkCount) * Math.PI * 2 + (s % 2) * 0.18
              const speed = 46 + ((s * 29) % 66)
              const sx = bx + Math.cos(angle) * speed * p
              const sy = by + Math.sin(angle) * speed * p - (isMoon ? 28 * p : 0)
              const alpha = Math.max(0, 1 - p * 1.12)
              ctx.fillStyle =
                isMoon && s % 2 === 0
                  ? `rgba(253, 224, 71, ${alpha})`
                  : `rgba(${primaryRgb}, ${alpha})`
              ctx.beginPath()
              ctx.arc(sx, sy, (isMoon ? 3 : 2.4) * (1 - p * 0.55), 0, Math.PI * 2)
              ctx.fill()
            }
          }

          const fade = p > 0.72 ? (1 - p) / 0.28 : 1
          ctx.save()
          ctx.globalAlpha = Math.max(0, Math.min(1, fade))
          ctx.font = '900 13.5px "Inter", system-ui, sans-serif'
          ctx.textAlign = 'center'
          ctx.fillStyle = isLiq
            ? '#fda4af'
            : isSl
              ? '#fde68a'
              : isTrail
                ? '#67e8f9'
                : '#86efac'
          ctx.fillText(
            burst.label,
            Math.min(width - 115, Math.max(105, bx - 40)),
            by - 18 - p * 24,
          )
          ctx.font = '800 11.5px "JetBrains Mono", ui-monospace, monospace'
          ctx.fillStyle = '#ffffff'
          ctx.fillText(
            burst.sublabel,
            Math.min(width - 115, Math.max(105, bx - 40)),
            by + 1 - p * 24,
          )
          ctx.restore()
        }
      }

      ctx.restore()
      rafId = window.requestAnimationFrame(draw)
    }

    rafId = window.requestAnimationFrame(draw)
    return () => {
      window.cancelAnimationFrame(rafId)
      observer?.disconnect()
    }
  }, [assetId, chartMode, reducedMotion])

  // Preview levels for the next order
  const previewLevels = useMemo(() => {
    const refPrice = livePrice
    const liqMove = (1 - houseEdge) / leverage
    const liqPrice = direction === 'LONG' ? refPrice * (1 - liqMove) : refPrice * (1 + liqMove)
    const tpPrice = computeTakeProfitPrice(refPrice, direction, leverage, houseEdge, takeProfitPct)
    const slPrice = computeStopLossPrice(refPrice, direction, leverage, houseEdge, stopLossPct)
    const trailPrice =
      trailingStopPct !== null && trailingStopPct > 0
        ? computeTrailingStopPrice(refPrice, direction, leverage, houseEdge, -trailingStopPct)
        : null
    const notionalGc = round2(margin * leverage)
    return { liqPrice, tpPrice, slPrice, trailPrice, liqMovePct: round2(liqMove * 100), notionalGc }
  }, [direction, houseEdge, leverage, livePrice, margin, stopLossPct, takeProfitPct, trailingStopPct])

  // Live per-position metrics & aggregate portfolio totals
  const positionSnapshots = useMemo(() => {
    return positions.map((pos) => ({
      pos,
      metrics: computePositionMetrics(pos, livePrice),
    }))
  }, [livePrice, positions])

  // Liquidation Heartbeat Tension Audio when any open position falls below 25% buffer
  const hasCriticalLiqDanger = useMemo(
    () => positionSnapshots.some(({ metrics }) => metrics.safetyRatio < 0.25),
    [positionSnapshots],
  )

  useEffect(() => {
    if (!hasCriticalLiqDanger || soundMuted || turboMode) return
    playSound('c4Beep', { rate: 0.72, volumeScale: 0.36 })
    const timer = window.setInterval(() => {
      playSound('c4Beep', { rate: 0.72, volumeScale: 0.36 })
    }, 850)
    return () => window.clearInterval(timer)
  }, [hasCriticalLiqDanger, soundMuted, turboMode])

  // Blitz Auto-Close Countdown Engine: settles timed positions automatically on expiry
  const hasTimedPosition = useMemo(
    () => positions.some((p) => p.expiresAt !== null),
    [positions],
  )

  useEffect(() => {
    if (!hasTimedPosition) return
    const timer = window.setInterval(() => {
      const now = Date.now()
      setClockNowMs(now)
      const expired = positionsRef.current.filter(
        (p) => p.expiresAt !== null && now >= p.expiresAt,
      )
      for (const pos of expired) {
        settlePosition(pos, priceRef.current, 'blitz-expired')
      }
    }, 100)
    return () => window.clearInterval(timer)
  }, [hasTimedPosition, settlePosition])

  // Deterministic Live Casino Floor Crowd Sentiment (LONG % vs SHORT % + Active Floor Traders)
  const crowdSentiment = useMemo(() => {
    const candles = candlesRef.current
    const windowSize = Math.min(14, candles.length)
    let bullCount = 0
    for (let i = candles.length - windowSize; i < candles.length; i += 1) {
      const c = candles[i]
      if (c && c.close >= c.open) bullCount += 1
    }
    const bullRatio = windowSize > 0 ? bullCount / windowSize : 0.5
    const refCandle = candles[Math.max(0, candles.length - windowSize)]
    const refOpen = refCandle?.open ?? livePrice
    const relSlope = refOpen > 0 ? (livePrice - refOpen) / refOpen : 0
    const normMomentum = Math.tanh(relSlope / Math.max(0.00025, asset.simTickVol * 6.5))
    const seedIdx = ASSET_INDEX_SEED[assetId] ?? 1
    const wave = Math.sin(streamMeta.tick * 0.14 + seedIdx * 1.9) * 3.8

    const rawLong = 50 + (bullRatio - 0.5) * 24 + normMomentum * 16 + wave
    const longPct = Math.max(26, Math.min(76, Math.round(rawLong)))
    const shortPct = 100 - longPct
    const activeTraders = Math.max(
      72,
      Math.round(
        ASSET_BASE_TRADERS[assetId] +
          Math.sin(streamMeta.tick * 0.09 + seedIdx * 2.3) * 16 +
          Math.abs(longPct - 50) * 1.35 +
          positions.length * 4,
      ),
    )
    return { longPct, shortPct, activeTraders }
  }, [asset.simTickVol, assetId, livePrice, positions.length, streamMeta.tick])

  const aggregateStats = useMemo(() => {
    let totalMargin = 0
    let totalReturn = 0
    let totalPnl = 0
    for (const item of positionSnapshots) {
      totalMargin += item.pos.margin
      totalReturn += item.metrics.currentReturn
      totalPnl += item.metrics.unrealizedPnl
    }
    const roiPct = totalMargin > 0 ? round2((totalPnl / totalMargin) * 100) : 0
    return {
      totalMargin: round2(totalMargin),
      totalReturn: round2(totalReturn),
      totalPnl: round2(totalPnl),
      roiPct,
    }
  }, [positionSnapshots])

  const { hostMood, hostCallout } = useMemo<{ hostMood: TableHostMood; hostCallout: string }>(() => {
    if (positions.length > 0) {
      const underMarginPressure =
        positionSnapshots.some(
          ({ pos, metrics }) => pos.margin > 0 && metrics.unrealizedPnl <= -0.4 * pos.margin,
        ) ||
        (aggregateStats.totalMargin > 0 &&
          aggregateStats.totalPnl <= -0.4 * aggregateStats.totalMargin)

      if (underMarginPressure) {
        return {
          hostMood: 'tension',
          hostCallout: 'MARGIN PRESSURE — WATCH LIQ!',
        }
      }
      return {
        hostMood: 'deal',
        hostCallout: `${positions.length} LIVE POS · ${asset.shortLabel}`,
      }
    }

    const latestTrade = tradeTape[0]
    if (latestTrade) {
      if (latestTrade.margin > 0 && latestTrade.pnl >= latestTrade.margin * 2) {
        return {
          hostMood: 'bigwin',
          hostCallout: `MEGA +${Math.round(latestTrade.roiPct)}% · ${latestTrade.leverage}× ${latestTrade.assetId}!`,
        }
      }
      if (latestTrade.pnl > 0) {
        return {
          hostMood: 'win',
          hostCallout: `LOCKED +${Math.round(latestTrade.roiPct)}% · ${latestTrade.assetId}!`,
        }
      }
      return {
        hostMood: 'bust',
        hostCallout:
          latestTrade.reason === 'liquidated'
            ? `LIQUIDATED ON ${latestTrade.assetId} — RELOAD!`
            : `STOPPED OUT ON ${latestTrade.assetId} — NEXT SETUP!`,
      }
    }

    return {
      hostMood: 'idle',
      hostCallout: 'UP TO 1000× LIVE HYBRID DESK!',
    }
  }, [
    aggregateStats.totalMargin,
    aggregateStats.totalPnl,
    asset.shortLabel,
    positionSnapshots,
    positions.length,
    tradeTape,
  ])

  const changeMargin = useCallback(
    (nextVal: number) => {
      if (!Number.isFinite(nextVal)) {
        setMargin(1)
        return
      }
      const cap = Math.max(1, balance)
      setMargin(round2(Math.min(cap, Math.max(1, nextVal))))
    },
    [balance],
  )

  const openPosition = useCallback((overrideDirection?: TradeDirection) => {
    const activeDirection: TradeDirection = overrideDirection ?? direction
    if (overrideDirection && overrideDirection !== direction) {
      setDirection(overrideDirection)
    }
    const liveBalance = walletStore.getState().balance
    const safeMargin = round2(Math.min(liveBalance, Math.max(1, margin)))
    if (safeMargin <= 0 || safeMargin > liveBalance || !placeStake(safeMargin, GAME_SLUG)) {
      playSound('lose')
      showBanner(
        'info',
        'INSUFFICIENT VIRTUAL GC',
        'Lower your margin or claim Virtual GC.',
      )
      return
    }

    const receipt = nextRoll('leverage-arena')
    const entry = priceRef.current
    const liqMove = (1 - houseEdge) / leverage
    const liqPrice = activeDirection === 'LONG' ? entry * (1 - liqMove) : entry * (1 + liqMove)
    const tpPrice = computeTakeProfitPrice(entry, activeDirection, leverage, houseEdge, takeProfitPct)
    const slPrice = computeStopLossPrice(entry, activeDirection, leverage, houseEdge, stopLossPct)
    const initialTrailRoi =
      trailingStopPct !== null && trailingStopPct > 0 ? round2(-trailingStopPct) : null
    const initialTrailPrice =
      initialTrailRoi !== null
        ? computeTrailingStopPrice(entry, activeDirection, leverage, houseEdge, initialTrailRoi)
        : null

    const usedSlots = new Set(positionsRef.current.map((p) => p.slotNumber))
    let slotNumber = 1
    while (usedSlots.has(slotNumber)) {
      slotNumber += 1
    }

    const openedAt = Date.now()
    const nextPos: ActivePosition = {
      id: `lev-${openedAt}-${receipt.nonce}`,
      slotNumber,
      assetId,
      feedMode: 'hybrid',
      direction: activeDirection,
      margin: safeMargin,
      leverage,
      entryPrice: entry,
      liquidationPrice: liqPrice,
      takeProfitPct,
      takeProfitPrice: tpPrice,
      stopLossPct,
      stopLossPrice: slPrice,
      trailingStopPct,
      peakRoiPct: 0,
      trailingStopRoiPct: initialTrailRoi,
      trailingStopPrice: initialTrailPrice,
      blitzDurationSec: blitzTimerSec,
      expiresAt: blitzTimerSec !== null ? openedAt + blitzTimerSec * 1000 : null,
      houseEdge,
      openedAt,
      openedTick: tickIndexRef.current,
      receipt,
    }

    const nextList = [...positionsRef.current, nextPos]
    positionsRef.current = nextList
    setPositions(nextList)
    if (blitzTimerSec !== null) {
      setClockNowMs(openedAt)
    }
    setStreamMeta((prev) => ({
      ...prev,
      seedHash: receipt.serverSeedHash.slice(0, 12),
      clientSeed: receipt.clientSeed.slice(0, 12),
      nonce: receipt.nonce,
    }))
    triggerHaptic('spinKick')
    playSound('tick')
  }, [
    assetId,
    blitzTimerSec,
    direction,
    houseEdge,
    leverage,
    margin,
    placeStake,
    showBanner,
    stopLossPct,
    takeProfitPct,
    trailingStopPct,
  ])

  const updatePositionBrackets = useCallback(
    (
      posId: string,
      patch: {
        takeProfitPct?: number | null
        stopLossPct?: number | null
        trailingStopPct?: number | null
      },
    ) => {
      const currentPrice = priceRef.current
      const nextList = positionsRef.current.map((pos) => {
        if (pos.id !== posId) return pos
        const nextTpPct =
          patch.takeProfitPct !== undefined ? patch.takeProfitPct : pos.takeProfitPct
        const nextSlPct =
          patch.stopLossPct !== undefined ? patch.stopLossPct : pos.stopLossPct
        const nextTrailPct =
          patch.trailingStopPct !== undefined ? patch.trailingStopPct : pos.trailingStopPct

        const nextTpPrice = computeTakeProfitPrice(
          pos.entryPrice,
          pos.direction,
          pos.leverage,
          pos.houseEdge,
          nextTpPct,
        )
        const nextSlPrice = computeStopLossPrice(
          pos.entryPrice,
          pos.direction,
          pos.leverage,
          pos.houseEdge,
          nextSlPct,
        )

        const metrics = computePositionMetrics(pos, currentPrice)
        const peakRoi = Math.max(pos.peakRoiPct, metrics.roiPct)
        const nextTrailRoi =
          nextTrailPct !== null && nextTrailPct > 0
            ? round2(Math.max(-95, peakRoi - nextTrailPct))
            : null
        const nextTrailPrice =
          nextTrailRoi !== null
            ? computeTrailingStopPrice(
                pos.entryPrice,
                pos.direction,
                pos.leverage,
                pos.houseEdge,
                nextTrailRoi,
              )
            : null

        return {
          ...pos,
          takeProfitPct: nextTpPct,
          takeProfitPrice: nextTpPrice,
          stopLossPct: nextSlPct,
          stopLossPrice: nextSlPrice,
          trailingStopPct: nextTrailPct,
          peakRoiPct: peakRoi,
          trailingStopRoiPct: nextTrailRoi,
          trailingStopPrice: nextTrailPrice,
        }
      })
      positionsRef.current = nextList
      setPositions(nextList)
      playSound('click')
    },
    [],
  )

  const closeSinglePosition = useCallback(
    (posId: string) => {
      const target = positionsRef.current.find((p) => p.id === posId)
      if (!target) return
      settlePosition(target, priceRef.current, 'closed')
    },
    [settlePosition],
  )

  // 1-Click Flip Position: closes current position at live price & immediately opens opposite direction
  const flipPosition = useCallback(
    (posId: string) => {
      const target = positionsRef.current.find((p) => p.id === posId)
      if (!target) return

      const flipPrice = priceRef.current
      const priorMetrics = computePositionMetrics(target, flipPrice)
      const nextDirection: TradeDirection = target.direction === 'LONG' ? 'SHORT' : 'LONG'
      const preservedMargin = target.margin
      const preservedLeverage = target.leverage
      const preservedSlot = target.slotNumber
      const preservedTp = target.takeProfitPct
      const preservedSl = target.stopLossPct
      const preservedTrailPct = target.trailingStopPct
      const preservedHouseEdge = target.houseEdge

      // Close active leg silently so we can seamlessly re-open the opposite side in 1 click
      settlePosition(target, flipPrice, 'closed', true)

      const availableBalance = walletStore.getState().balance
      const reopenMargin = round2(Math.min(availableBalance, preservedMargin))
      if (reopenMargin < 1 || !placeStake(reopenMargin, GAME_SLUG)) {
        playSound('lose')
        showBanner(
          'info',
          `CLOSED #${preservedSlot} · LOW GC TO FLIP`,
          `Closed ${target.direction} (${priorMetrics.unrealizedPnl >= 0 ? '+' : ''}${formatCredits(priorMetrics.unrealizedPnl)})`,
        )
        return
      }

      const receipt = nextRoll('leverage-arena')
      const liqMove = (1 - preservedHouseEdge) / preservedLeverage
      const liqPrice =
        nextDirection === 'LONG' ? flipPrice * (1 - liqMove) : flipPrice * (1 + liqMove)
      const tpPrice = computeTakeProfitPrice(
        flipPrice,
        nextDirection,
        preservedLeverage,
        preservedHouseEdge,
        preservedTp,
      )
      const slPrice = computeStopLossPrice(
        flipPrice,
        nextDirection,
        preservedLeverage,
        preservedHouseEdge,
        preservedSl,
      )

      const flippedTrailRoi =
        preservedTrailPct !== null && preservedTrailPct > 0 ? round2(-preservedTrailPct) : null
      const flippedTrailPrice =
        flippedTrailRoi !== null
          ? computeTrailingStopPrice(
              flipPrice,
              nextDirection,
              preservedLeverage,
              preservedHouseEdge,
              flippedTrailRoi,
            )
          : null

      const flippedAt = Date.now()
      const flippedPos: ActivePosition = {
        id: `lev-${flippedAt}-${receipt.nonce}`,
        slotNumber: preservedSlot,
        assetId: target.assetId,
        feedMode: target.feedMode,
        direction: nextDirection,
        margin: reopenMargin,
        leverage: preservedLeverage,
        entryPrice: flipPrice,
        liquidationPrice: liqPrice,
        takeProfitPct: preservedTp,
        takeProfitPrice: tpPrice,
        stopLossPct: preservedSl,
        stopLossPrice: slPrice,
        trailingStopPct: preservedTrailPct,
        peakRoiPct: 0,
        trailingStopRoiPct: flippedTrailRoi,
        trailingStopPrice: flippedTrailPrice,
        blitzDurationSec: target.blitzDurationSec,
        expiresAt:
          target.blitzDurationSec !== null ? flippedAt + target.blitzDurationSec * 1000 : null,
        houseEdge: preservedHouseEdge,
        openedAt: flippedAt,
        openedTick: tickIndexRef.current,
        receipt,
      }

      const nextList = [...positionsRef.current, flippedPos]
      positionsRef.current = nextList
      setPositions(nextList)
      if (target.blitzDurationSec !== null) {
        setClockNowMs(flippedAt)
      }
      setDirection(nextDirection)
      setStreamMeta((prev) => ({
        ...prev,
        seedHash: receipt.serverSeedHash.slice(0, 12),
        clientSeed: receipt.clientSeed.slice(0, 12),
        nonce: receipt.nonce,
      }))
      triggerHaptic('spinKick')
      playSound('flip')
      const spec = LIVE_ASSET_MAP[target.assetId]
      showBanner(
        'info',
        `⇄ FLIPPED #${preservedSlot} TO ${nextDirection} ${preservedLeverage}×`,
        `Prev leg ${priorMetrics.unrealizedPnl >= 0 ? '+' : ''}${formatCredits(priorMetrics.unrealizedPnl)} · Entry ${formatQuotePrice(flipPrice, spec.decimals, true)}`,
      )
    },
    [placeStake, settlePosition, showBanner],
  )

  const closeAllPositions = useCallback(() => {
    const snapshot = [...positionsRef.current]
    if (snapshot.length === 0) return
    const exitPrice = priceRef.current
    let combinedPnl = 0
    let combinedReturn = 0
    let combinedMargin = 0

    for (const pos of snapshot) {
      const m = computePositionMetrics(pos, exitPrice)
      combinedMargin += pos.margin
      combinedReturn += m.currentReturn
      combinedPnl += m.unrealizedPnl
      settlePosition(pos, exitPrice, 'closed', snapshot.length > 1)
    }

    if (snapshot.length > 1) {
      const combinedMult = combinedMargin > 0 ? round2(combinedReturn / combinedMargin) : 0
      triggerHaptic(combinedPnl > 0 ? 'win' : 'cashout')
      playSound(combinedPnl > 0 ? 'cashout' : 'click')
      burstRef.current = {
        kind: 'closed',
        xRatio: 0.86,
        price: exitPrice,
        startedAt: performance.now(),
        label: `CLOSED ALL (${snapshot.length}) · ${formatMultiplier(combinedMult)}`,
        sublabel: `${combinedPnl >= 0 ? '+' : ''}${formatCredits(combinedPnl)}`,
      }
      showBanner(
        'closed',
        `CLOSED ALL ${snapshot.length} POSITIONS`,
        `Collected ${formatCredits(combinedReturn)} (${combinedPnl >= 0 ? '+' : ''}${formatCredits(combinedPnl)})`,
      )
    }
  }, [settlePosition, showBanner])

  // Spacebar Play hook: always suppresses scroll; opens or closes active position based on Quick-Close toggle
  const handleSpacebarTrigger = useCallback(() => {
    if (quickCloseOnSpace && positionsRef.current.length > 0) {
      const latest = positionsRef.current[positionsRef.current.length - 1]
      if (latest) {
        settlePosition(latest, priceRef.current, 'closed')
      }
      return
    }
    openPosition()
  }, [openPosition, quickCloseOnSpace, settlePosition])

  const handleShiftSpacebarTrigger = useCallback(() => {
    if (quickCloseOnSpace) {
      openPosition()
    } else if (positionsRef.current.length > 0) {
      const latest = positionsRef.current[positionsRef.current.length - 1]
      if (latest) {
        settlePosition(latest, priceRef.current, 'closed')
      }
    }
  }, [openPosition, quickCloseOnSpace, settlePosition])

  useGameSpacebar(handleSpacebarTrigger, true, {
    onShiftTrigger: handleShiftSpacebarTrigger,
  })

  const handleAssetSelect = useCallback(
    (nextAsset: LiveAssetId) => {
      if (positionsRef.current.length > 0 && nextAsset !== assetId) {
        playSound('click')
        showBanner(
          'info',
          'POSITIONS ACTIVE',
          'Close your open GC positions before switching asset feeds.',
        )
        return
      }
      playSound('click')
      setAssetId(nextAsset)
    },
    [assetId, showBanner],
  )

  const safeMargin = round2(Math.min(Math.max(1, margin), Math.max(1, balance)))
  const canOpenMore = safeMargin >= 1 && safeMargin <= balance
  const headerChangePct = liveFeed.change24hPct

  const liveSourceLabel = useMemo(() => {
    if (liveFeed.status === 'live-ws') return `${asset.pairLabel} · Live Anchor (Binance WS)`
    if (liveFeed.status === 'live-rest') return `${asset.pairLabel} · Live Anchor (${liveFeed.sourceLabel})`
    if (liveFeed.status === 'sim-fallback') return `${asset.pairLabel} · Elastic Anchor`
    return `${asset.pairLabel} · Syncing Live Anchor`
  }, [asset.pairLabel, liveFeed.sourceLabel, liveFeed.status])

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={positions.length > 0}
      results={results}
      turboMode={turboMode}
    >
      <div className="mx-auto flex w-full max-w-[1380px] min-w-0 flex-col gap-2 overflow-x-clip lg:gap-2.5">
        {/* Mobile (< lg) Compact Horizontal Asset Chips Strip */}
        <div
          role="tablist"
          aria-label="Mobile live hybrid market assets"
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:hidden"
        >
          {LIVE_ASSETS.map((item) => {
            const selected = item.id === assetId
            const lockedByPos = positions.length > 0 && !selected
            return (
              <button
                key={`mob-asset-${item.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                disabled={lockedByPos}
                onClick={() => handleAssetSelect(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-black transition disabled:opacity-45 ${
                  selected
                    ? 'border-[var(--accent-primary)]/80 bg-[var(--accent-primary)]/16 text-white shadow-[0_0_12px_rgba(0,231,1,0.18)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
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

        {/* Desktop (lg+) Top Live Hybrid Status + Responsive 6-Asset Bar */}
        <div className="hidden flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 shadow-inner lg:flex">
          {/* Row 1: Unified LIVE HYBRID Glowing Badge + Live Anchor Label + Virtual GC Pill */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
              <span
                title={`Unified Live Hybrid · ${liveSourceLabel} · Anchor ${formatQuotePrice(liveFeed.realAnchorPrice, asset.decimals, true)}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/60 bg-[#00e701]/14 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#86efac] shadow-[0_0_16px_rgba(0,231,1,0.18)]"
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full bg-[#00e701] shadow-[0_0_8px_#00e701] ${
                    !reducedMotion ? 'animate-pulse' : ''
                  }`}
                />
                <span className="truncate">LIVE HYBRID · REAL-ANCHORED FAST TICKS</span>
              </span>

              <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 font-mono text-[10px] font-bold text-cyan-200">
                <span className="truncate">{liveSourceLabel}</span>
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
                <Activity className="h-3 w-3 text-[#00e701]" />
                Virtual GC
              </span>
            </div>
          </div>

          {/* Row 2: All 6 Live Market Asset Tabs cleanly visible without clipping */}
          <div
            role="tablist"
            aria-label="Live hybrid market assets"
            className="grid grid-cols-3 gap-1.5 md:grid-cols-6"
          >
            {LIVE_ASSETS.map((item) => {
              const selected = item.id === assetId
              const lockedByPos = positions.length > 0 && !selected
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  disabled={lockedByPos}
                  onClick={() => handleAssetSelect(item.id)}
                  className={`flex min-w-0 items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left transition disabled:cursor-not-allowed disabled:opacity-45 sm:gap-2 sm:px-2.5 ${
                    selected
                      ? 'border-[var(--accent-primary)]/70 bg-[var(--bg-surface)] text-white shadow-[0_0_16px_rgba(0,231,1,0.16)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 text-[var(--text-secondary)] hover:border-[var(--text-muted)] hover:text-white'
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: item.accentHex, boxShadow: `0 0 8px ${item.accentHex}` }}
                  />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-[11px] font-black tracking-tight">
                      {item.shortLabel}
                    </div>
                    <div className="truncate text-[9px] font-semibold text-[var(--text-muted)]">
                      {item.pairLabel}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* Main Split Layout: Stage-First Canvas (Right on Desktop) + Pro Trading Cockpit (Left on Desktop) */}
        <div className="grid min-w-0 gap-3 lg:grid-cols-[324px_minmax(0,1fr)] lg:items-start">
          {/* LEFT: Desktop Trading Cockpit (100% intact on lg+; mobile uses Sticky Dual Thumb Trigger Bar + Controls Drawer) */}
          <section
            aria-label="Leverage trading cockpit"
            className="hidden min-w-0 flex-col gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 shadow-[0_14px_34px_rgba(0,0,0,0.4)] lg:order-1 lg:flex"
          >
            {/* Direction Toggle: LONG ▲ / SHORT ▼ */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-bold text-[var(--text-secondary)]">Position Direction</span>
                <span className="inline-flex items-center gap-1 font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  <Layers className="h-3 w-3 text-cyan-300" />
                  <span>{positions.length} Open</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Trade direction">
                <button
                  type="button"
                  aria-pressed={direction === 'LONG'}
                  onClick={() => {
                    playSound('click')
                    setDirection('LONG')
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-black tracking-wide transition ${
                    direction === 'LONG'
                      ? 'border-[#00e701] bg-[#00e701]/18 text-[#86efac] shadow-[0_0_20px_rgba(0,231,1,0.24)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-[#00e701]/45 hover:text-white'
                  }`}
                >
                  <TrendingUp className="h-4 w-4" />
                  <span>LONG ▲</span>
                </button>
                <button
                  type="button"
                  aria-pressed={direction === 'SHORT'}
                  onClick={() => {
                    playSound('click')
                    setDirection('SHORT')
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-black tracking-wide transition ${
                    direction === 'SHORT'
                      ? 'border-[#f43f5e] bg-[#f43f5e]/20 text-[#fda4af] shadow-[0_0_20px_rgba(244,63,94,0.26)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-[#f43f5e]/45 hover:text-white'
                  }`}
                >
                  <TrendingDown className="h-4 w-4" />
                  <span>SHORT ▼</span>
                </button>
              </div>
            </div>

            {/* Margin (GC) + Adaptive Quick Chips */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <label htmlFor="leverage-margin-input" className="font-bold text-[var(--text-secondary)]">
                  Margin (GC)
                </label>
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-muted)] tabular-nums">
                  <strong className="text-[var(--text-primary)]">{formatCompactCredits(balance)}</strong>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('chip')
                      changeMargin(balance)
                    }}
                    className="font-bold text-[var(--text-secondary)] hover:text-[var(--accent-primary)]"
                  >
                    Max
                  </button>
                </span>
              </div>

              <div className="flex items-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-input)] focus-within:border-[var(--accent-secondary)]">
                <input
                  id="leverage-margin-input"
                  type="number"
                  min={1}
                  max={Math.max(1, balance)}
                  step="any"
                  value={margin}
                  onChange={(e) => changeMargin(Number(e.target.value))}
                  className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums"
                />
                <span className="pr-2 text-[11px] font-black text-[var(--accent-gold)]">GC</span>
                <div className="flex border-l border-[var(--border)] bg-[var(--bg-panel)]">
                  <button
                    type="button"
                    onClick={() => {
                      playSound('chip')
                      changeMargin(Math.max(1, round2(safeMargin / 2)))
                    }}
                    className="px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-white"
                  >
                    ½
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('chip')
                      changeMargin(round2(safeMargin * 2))
                    }}
                    className="border-l border-[var(--border)] px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-white"
                  >
                    2×
                  </button>
                </div>
              </div>

              <div
                role="group"
                aria-label="Adaptive quick margin presets"
                className={`mt-1.5 grid gap-1 ${quickMargins.length >= 6 ? 'grid-cols-6' : 'grid-cols-5'}`}
              >
                {quickMargins.map((chip) => {
                  const selected = Math.abs(safeMargin - chip.amount) < 0.01
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      disabled={chip.amount > balance}
                      onClick={() => {
                        playSound('chip')
                        changeMargin(chip.amount)
                      }}
                      className={`min-w-0 truncate rounded-md border px-1 py-1 text-[10px] font-black tabular-nums transition disabled:opacity-35 ${
                        selected
                          ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                          : chip.isPct
                            ? 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)] hover:bg-[var(--accent-primary)]/20'
                            : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-white'
                      }`}
                    >
                      {chip.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Leverage Slider (10x -> 1000x) */}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="leverage-slider"
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--text-secondary)]"
                >
                  <Flame
                    className={`h-3.5 w-3.5 ${
                      leverage >= 500 ? 'text-[#f43f5e]' : 'text-[var(--accent-gold)]'
                    }`}
                  />
                  <span>Leverage Power</span>
                </label>
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-black tabular-nums ${
                    leverage >= 500
                      ? 'bg-[#f43f5e]/20 text-[#fda4af] ring-1 ring-[#f43f5e]/45'
                      : leverage >= 100
                        ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40'
                        : 'bg-[#00e701]/15 text-[#86efac] ring-1 ring-[#00e701]/35'
                  }`}
                >
                  {leverage.toLocaleString('en-US')}×
                </span>
              </div>

              <input
                id="leverage-slider"
                type="range"
                min={0}
                max={LEVERAGE_STOPS.length - 1}
                step={1}
                value={leverageIndex}
                onChange={(e) => {
                  playSound('click')
                  setLeverageIndex(Number(e.target.value))
                }}
                className="w-full accent-[#00e701]"
              />

              <div className="mt-2 grid grid-cols-7 gap-1">
                {LEVERAGE_STOPS.map((stop, idx) => {
                  const active = idx === leverageIndex
                  return (
                    <button
                      key={stop}
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setLeverageIndex(idx)
                      }}
                      className={`min-w-0 truncate rounded-md border px-0.5 py-1 text-[9.5px] font-black tabular-nums transition ${
                        active
                          ? stop >= 500
                            ? 'border-[#f43f5e] bg-[#f43f5e]/25 text-[#fda4af]'
                            : 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                          : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-white'
                      }`}
                    >
                      {stop === 1000 ? '1K×' : `${stop}×`}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Auto Take-Profit (Emerald), Auto Stop-Loss (Crimson/Amber) & Trailing Stop Brackets */}
            <div className="space-y-2.5">
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
                    <Target className="h-3.5 w-3.5 text-[#00e701]" />
                    <span>Take-Profit (TP %)</span>
                  </span>
                  <span className="font-bold text-[#86efac] tabular-nums">
                    {takeProfitPct === null ? 'Off' : `+${takeProfitPct}% ROI`}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {TP_PRESETS.map((preset) => {
                    const active = takeProfitPct === preset
                    return (
                      <button
                        key={preset === null ? 'tp-off' : preset}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setTakeProfitPct(preset)
                          setCustomTpInput('')
                        }}
                        className={`min-w-0 truncate rounded-lg border py-1.5 text-[10px] font-black tabular-nums transition ${
                          active
                            ? 'border-[#00e701]/80 bg-[#00e701]/18 text-[#86efac]'
                            : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-white'
                        }`}
                      >
                        {preset === null ? 'Off' : `+${preset}%`}
                      </button>
                    )
                  })}
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-[var(--text-muted)]">Custom TP %</span>
                  <input
                    type="number"
                    min={5}
                    max={2500}
                    step={5}
                    aria-label="Custom take profit percent"
                    placeholder="e.g. 150"
                    value={customTpInput}
                    onChange={(e) => {
                      const val = e.target.value
                      setCustomTpInput(val)
                      const num = Number(val)
                      if (Number.isFinite(num) && num >= 5) {
                        setTakeProfitPct(Math.min(2500, Math.round(num)))
                      } else if (val === '') {
                        setTakeProfitPct(null)
                      }
                    }}
                    className="w-24 rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 font-mono text-[10.5px] font-bold text-[#86efac] outline-none focus:border-[#00e701]"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
                    <ShieldAlert className="h-3.5 w-3.5 text-[#f43f5e]" />
                    <span>Stop-Loss (SL %)</span>
                  </span>
                  <span className="font-bold text-amber-300 tabular-nums">
                    {stopLossPct === null ? 'Off' : `-${stopLossPct}% ROI`}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {SL_PRESETS.map((preset) => {
                    const active = stopLossPct === preset
                    return (
                      <button
                        key={preset === null ? 'sl-off' : preset}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setStopLossPct(preset)
                          setCustomSlInput('')
                        }}
                        className={`min-w-0 truncate rounded-lg border py-1.5 text-[10px] font-black tabular-nums transition ${
                          active
                            ? 'border-[#f43f5e]/80 bg-[#f43f5e]/20 text-[#fda4af]'
                            : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-white'
                        }`}
                      >
                        {preset === null ? 'Off' : `-${preset}%`}
                      </button>
                    )
                  })}
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-[var(--text-muted)]">Custom SL %</span>
                  <input
                    type="number"
                    min={5}
                    max={95}
                    step={5}
                    aria-label="Custom stop loss percent"
                    placeholder="e.g. 40"
                    value={customSlInput}
                    onChange={(e) => {
                      const val = e.target.value
                      setCustomSlInput(val)
                      const num = Number(val)
                      if (Number.isFinite(num) && num >= 5) {
                        setStopLossPct(Math.min(95, Math.round(num)))
                      } else if (val === '') {
                        setStopLossPct(null)
                      }
                    }}
                    className="w-24 rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 font-mono text-[10.5px] font-bold text-amber-200 outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              {/* Trailing Stop Selector (Off | 10% | 20% | 35%) */}
              <div className="rounded-xl border border-amber-400/30 bg-amber-950/20 p-2">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-bold text-amber-200">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <span>Trailing Stop (Trail %)</span>
                  </span>
                  <span className="font-mono text-[10.5px] font-black text-amber-300 tabular-nums">
                    {trailingStopPct === null ? 'Off' : `${trailingStopPct}% Trail`}
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="Trailing stop percent presets"
                  className="grid grid-cols-4 gap-1"
                >
                  {TRAIL_STOP_PRESETS.map((preset) => {
                    const active = trailingStopPct === preset
                    return (
                      <button
                        key={preset === null ? 'trail-off' : preset}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          playSound('click')
                          setTrailingStopPct(preset)
                        }}
                        className={`min-w-0 truncate rounded-lg border py-1 text-[10px] font-black tabular-nums transition ${
                          active
                            ? 'border-amber-300/85 bg-amber-400/22 text-amber-100 shadow-[0_0_10px_rgba(251,146,60,0.28)]'
                            : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-white'
                        }`}
                      >
                        {preset === null ? 'Off' : `${preset}%`}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Blitz Auto-Close Timer Selector (Manual | 10s | 15s | 30s | 1m) */}
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
                    <Timer className="h-3.5 w-3.5 text-fuchsia-400" />
                    <span>Blitz Auto-Close Timer</span>
                  </span>
                  <span className="font-bold text-fuchsia-300 tabular-nums">
                    {blitzTimerSec === null
                      ? 'Manual'
                      : blitzTimerSec === 60
                        ? '1m Auto-Settle'
                        : `${blitzTimerSec}s Auto-Settle`}
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="Blitz auto-close trade timer"
                  className="grid grid-cols-5 gap-1"
                >
                  {BLITZ_TIMER_PRESETS.map((preset) => {
                    const active = blitzTimerSec === preset.sec
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          playSound('click')
                          setBlitzTimerSec(preset.sec)
                        }}
                        className={`min-w-0 truncate rounded-lg border py-1.5 text-[10px] font-black tabular-nums transition ${
                          active
                            ? 'border-fuchsia-400/80 bg-fuchsia-500/20 text-fuchsia-200 shadow-[0_0_12px_rgba(232,121,249,0.22)]'
                            : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Next Position Order Summary Preview */}
            <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Position Size</span>
                <span className="font-extrabold text-white tabular-nums">
                  {formatCompactCredits(previewLevels.notionalGc)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Est. Entry</span>
                <span className="font-mono font-bold text-cyan-300 tabular-nums">
                  {formatQuotePrice(livePrice, asset.decimals, true)}
                </span>
              </div>
              {previewLevels.tpPrice !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-[#86efac]">Take-Profit</span>
                  <span className="font-mono font-extrabold text-[#00e701] tabular-nums">
                    {formatQuotePrice(previewLevels.tpPrice, asset.decimals, true)}
                  </span>
                </div>
              )}
              {previewLevels.slPrice !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-amber-300">Stop-Loss</span>
                  <span className="font-mono font-extrabold text-amber-400 tabular-nums">
                    {formatQuotePrice(previewLevels.slPrice, asset.decimals, true)}
                  </span>
                </div>
              )}
              {previewLevels.trailPrice !== null && trailingStopPct !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-orange-300">Trailing Stop ({trailingStopPct}%)</span>
                  <span className="font-mono font-extrabold text-orange-300 tabular-nums">
                    {formatQuotePrice(previewLevels.trailPrice, asset.decimals, true)}
                  </span>
                </div>
              )}
              {blitzTimerSec !== null && (
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-fuchsia-300">
                    <Timer className="h-3 w-3" />
                    Blitz Auto-Close
                  </span>
                  <span className="font-mono font-extrabold text-fuchsia-200 tabular-nums">
                    {blitzTimerSec === 60 ? '1m' : `${blitzTimerSec}s`} Window
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[#fda4af]">
                  <ShieldAlert className="h-3 w-3" />
                  Est. Liquidation
                </span>
                <span className="font-mono font-extrabold text-[#f43f5e] tabular-nums">
                  {formatQuotePrice(previewLevels.liqPrice, asset.decimals, true)}{' '}
                  <span className="text-[10px] opacity-80">
                    ({previewLevels.liqMovePct.toFixed(2)}%)
                  </span>
                </span>
              </div>
            </div>

            {/* Primary Action Buttons: Open Unlimited Positions + Quick Close All when open */}
            <div className="space-y-2">
              <motion.button
                type="button"
                disabled={!canOpenMore}
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                onClick={() => openPosition()}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black tracking-wide transition disabled:cursor-not-allowed disabled:opacity-45 ${
                  direction === 'LONG'
                    ? 'bg-gradient-to-b from-[#00e701] to-[#00c74d] text-[#041d08] shadow-[0_6px_24px_rgba(0,231,1,0.32)] hover:brightness-110'
                    : 'bg-gradient-to-b from-[#fb7185] to-[#e11d48] text-white shadow-[0_6px_24px_rgba(244,63,94,0.34)] hover:brightness-110'
                }`}
              >
                <Zap className="h-4 w-4 fill-current" />
                <span className="truncate">
                  {`OPEN ${direction} ${leverage}× · ${formatCredits(safeMargin)}`}
                </span>
                {(!quickCloseOnSpace || positions.length === 0) && (
                  <kbd className="hidden rounded bg-black/20 px-1.5 py-0.5 font-mono text-[9.5px] font-black uppercase sm:inline">
                    Space
                  </kbd>
                )}
              </motion.button>

              {positions.length > 0 && (
                <button
                  type="button"
                  onClick={closeAllPositions}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-black uppercase tracking-wide transition ${
                    aggregateStats.totalPnl >= 0
                      ? 'border-[#00e701]/65 bg-[#00e701]/14 text-[#86efac] hover:bg-[#00e701]/22'
                      : 'border-amber-400/65 bg-amber-500/14 text-amber-200 hover:bg-amber-500/22'
                  }`}
                >
                  <span>
                    Close {positions.length === 1 ? 'Position' : `All (${positions.length})`} ·{' '}
                    {aggregateStats.totalPnl >= 0 ? '+' : ''}
                    {formatCredits(aggregateStats.totalPnl)}
                  </span>
                </button>
              )}

              {/* Spacebar Quick-Close Toggle */}
              <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-[10px]">
                <span className="inline-flex items-center gap-1.5 font-bold text-[var(--text-secondary)]">
                  <Keyboard className="h-3.5 w-3.5 text-cyan-300" />
                  <span>Spacebar Action</span>
                </span>
                <button
                  type="button"
                  aria-pressed={quickCloseOnSpace}
                  onClick={() => {
                    playSound('click')
                    setQuickCloseOnSpace((prev) => !prev)
                  }}
                  className={`rounded-md border px-2 py-0.5 font-black uppercase tracking-wider transition ${
                    quickCloseOnSpace
                      ? 'border-[#00e701]/50 bg-[#00e701]/15 text-[#86efac]'
                      : 'border-cyan-400/45 bg-cyan-500/12 text-cyan-200'
                  }`}
                >
                  {quickCloseOnSpace ? 'Open / Quick-Close' : 'Stack Unlimited'}
                </button>
              </div>
            </div>

            {/* Unified Odds Mode & RTP Transparency Pill (matches GameWorkspace 1:1!) */}
            <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
              <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: oddsCfg.accentHex }}
                />
                {oddsCfg.shortLabel} · Live Spread {(houseEdge * 100).toFixed(2)}%
              </span>
              <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
                {effectiveRtpPct.toFixed(1)}% RTP
              </span>
            </div>
          </section>

          {/* RIGHT: Live 60fps Canvas Price Arena + Multi-Position Strip + Closed Trade Tape */}
          <div className="order-1 flex min-w-0 max-w-full flex-col gap-2 overflow-x-clip lg:order-2 lg:gap-2.5">
            {/* Compact Aurelia Vault Host Stage Bar */}
            <div className="order-1 flex min-w-0 max-w-full flex-wrap items-center justify-between gap-2 overflow-x-clip rounded-2xl border border-amber-400/25 bg-gradient-to-r from-[#1a1408]/95 via-[var(--bg-panel)]/95 to-[#0b1320]/95 px-2.5 py-1.5 shadow-[0_10px_24px_rgba(0,0,0,0.38)]">
              <div className="min-w-0 flex-1">
                <Live2DTableHost hostId="vault" mood={hostMood} callout={hostCallout} compact />
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-[10px] font-black uppercase tracking-wider tabular-nums">
                <span className="rounded-full border border-amber-400/35 bg-amber-400/12 px-2 py-0.5 text-amber-200">
                  {leverage}× {asset.shortLabel}
                </span>
                {positions.length > 0 && (
                  <span
                    className={`rounded-full border px-2 py-0.5 ${
                      aggregateStats.totalPnl >= 0
                        ? 'border-[#00e701]/45 bg-[#00e701]/15 text-[#86efac]'
                        : 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                    }`}
                  >
                    {aggregateStats.roiPct >= 0 ? '+' : ''}
                    {aggregateStats.roiPct.toFixed(0)}%
                  </span>
                )}
              </div>
            </div>

            {/* Price Ticker & Chart Display Controls */}
            <div className="order-1 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-black tracking-tight text-white">
                    {asset.pairLabel}
                  </span>
                  <span className="hidden text-[11px] font-semibold text-[var(--text-muted)] sm:inline">
                    {asset.displayName}
                  </span>
                </div>
                <span
                  data-testid="leverage-live-price"
                  className="font-mono text-lg font-black tracking-tight text-white tabular-nums sm:text-2xl"
                >
                  {formatQuotePrice(livePrice, asset.decimals, true)}
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                    headerChangePct >= 0
                      ? 'bg-[#00e701]/15 text-[#86efac]'
                      : 'bg-[#f43f5e]/18 text-[#fda4af]'
                  }`}
                >
                  {headerChangePct >= 0 ? (
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowDownRight className="h-3.5 w-3.5" />
                  )}
                  {headerChangePct >= 0 ? '+' : ''}
                  {headerChangePct.toFixed(2)}%
                  <span className="ml-0.5 text-[9.5px] opacity-75">24h</span>
                </span>
              </div>

              {/* Chart Toolbar: Timeframe (1s|5s|15s|1m) + EMA 9/21 + Floor Tape + Hybrid|Candles|Line */}
              <div className="flex flex-wrap items-center gap-1.5">
                {/* Timeframe Selector */}
                <div
                  role="group"
                  aria-label="Chart candle timeframe"
                  className="flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5"
                >
                  {TIMEFRAME_OPTIONS.map((tf) => {
                    const active = timeframe === tf.id
                    return (
                      <button
                        key={tf.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          playSound('click')
                          setTimeframe(tf.id)
                        }}
                        className={`rounded-md px-2 py-1 font-mono text-[10px] font-black transition ${
                          active
                            ? 'bg-cyan-500/22 text-cyan-200'
                            : 'text-[var(--text-muted)] hover:text-white'
                        }`}
                      >
                        {tf.label}
                      </button>
                    )
                  })}
                </div>

                {/* EMA 9/21 Trend Ribbon Toggle */}
                <button
                  type="button"
                  aria-pressed={showEma}
                  onClick={() => {
                    playSound('click')
                    setShowEma((prev) => !prev)
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black uppercase tracking-wide transition ${
                    showEma
                      ? 'border-cyan-400/55 bg-cyan-500/16 text-cyan-200'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-white'
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
                  <span>EMA 9/21</span>
                </button>

                {/* Floor Tape Ghost Bubbles Toggle */}
                <button
                  type="button"
                  aria-pressed={showFloorTape}
                  onClick={() => {
                    playSound('click')
                    setShowFloorTape((prev) => !prev)
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black uppercase tracking-wide transition ${
                    showFloorTape
                      ? 'border-[#00e701]/50 bg-[#00e701]/14 text-[#86efac]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-white'
                  }`}
                >
                  <Users className="h-3 w-3" />
                  <span>Floor Tape</span>
                </button>

                {/* Chart Mode Switcher */}
                <div className="flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5">
                  {(
                    [
                      { id: 'hybrid', label: 'Hybrid', icon: Activity },
                      { id: 'candles', label: 'Candles', icon: CandlestickChart },
                      { id: 'line', label: 'Line', icon: LineChart },
                    ] as const
                  ).map((modeBtn) => {
                    const Icon = modeBtn.icon
                    const active = chartMode === modeBtn.id
                    return (
                      <button
                        key={modeBtn.id}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setChartMode(modeBtn.id)
                        }}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-extrabold transition ${
                          active
                            ? 'bg-[var(--bg-surface-hover)] text-white'
                            : 'text-[var(--text-muted)] hover:text-white'
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                        <span>{modeBtn.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Live Casino Floor Crowd Sentiment Bar (LONG % vs SHORT % · Active Floor Traders) */}
            <div className="order-4 flex flex-col gap-1.5 rounded-xl border border-[var(--border)] bg-[#0b131d]/90 px-3 py-2 lg:order-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-black uppercase tracking-wider tabular-nums">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[#86efac]">
                    <span className="h-2 w-2 rounded-full bg-[#00e701]" />
                    {crowdSentiment.longPct}% LONG
                  </span>
                  <span className="text-slate-600">|</span>
                  <span className="inline-flex items-center gap-1 text-[#fda4af]">
                    <span className="h-2 w-2 rounded-full bg-[#f43f5e]" />
                    {crowdSentiment.shortPct}% SHORT
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-slate-300">
                  <Users className="h-3 w-3 text-cyan-300" />
                  <span>{crowdSentiment.activeTraders} Active Floor Traders</span>
                </span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-black/50 p-[1px]">
                <div
                  className="h-full rounded-l-full bg-gradient-to-r from-[#059669] to-[#00e701] transition-all duration-300"
                  style={{ width: `${crowdSentiment.longPct}%` }}
                />
                <div
                  className="h-full rounded-r-full bg-gradient-to-r from-[#fb7185] to-[#e11d48] transition-all duration-300"
                  style={{ width: `${crowdSentiment.shortPct}%` }}
                />
              </div>
            </div>

            {/* Multi-Position Active Trades Strip (Unlimited Simultaneous Long/Short Positions) */}
            <div className="order-3 min-w-0">
            <AnimatePresence>
              {positionSnapshots.length > 0 && (
                <motion.div
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className="flex min-w-0 flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[#0b131e]/95 p-3 shadow-[0_12px_30px_rgba(0,0,0,0.42)]"
                >
                  {/* Aggregate Summary Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-black uppercase tracking-wider text-cyan-300">
                        <Layers className="h-3.5 w-3.5" />
                        Active Positions ({positionSnapshots.length})
                      </span>
                      <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                        Margin {formatCredits(aggregateStats.totalMargin)}
                      </span>
                      <span
                        className={`font-mono text-sm font-black tabular-nums ${
                          aggregateStats.totalPnl >= 0 ? 'text-[#00e701]' : 'text-[#fb7185]'
                        }`}
                      >
                        {aggregateStats.totalPnl >= 0 ? '+' : ''}
                        {formatCredits(aggregateStats.totalPnl)} ({aggregateStats.roiPct >= 0 ? '+' : ''}
                        {aggregateStats.roiPct.toFixed(1)}%)
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={closeAllPositions}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-3 py-1 text-[11px] font-black uppercase tracking-wide text-[#07111a] shadow transition hover:brightness-95"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Close All</span>
                    </button>
                  </div>

                  {/* Individual Position Rows */}
                  <div className="grid max-h-[260px] min-w-0 gap-2 overflow-y-auto pr-1 md:grid-cols-2 xl:grid-cols-3">
                    {positionSnapshots.map(({ pos, metrics }) => {
                      const inProfit = metrics.unrealizedPnl >= 0
                      const isLong = pos.direction === 'LONG'
                      const showPrefix = true
                      const isDanger = metrics.safetyRatio < 0.25
                      const blitzLeftSec =
                        pos.expiresAt !== null
                          ? Math.max(0, (pos.expiresAt - clockNowMs) / 1000)
                          : null
                      return (
                        <div
                          key={pos.id}
                          className={`flex min-w-0 flex-col justify-between gap-2 rounded-xl border p-2.5 transition ${
                            isDanger
                              ? `border-[#f43f5e] bg-[#2e0612]/95 ring-2 ring-[#f43f5e]/55 shadow-[0_0_22px_rgba(244,63,94,0.45)] ${
                                  reducedMotion ? '' : 'animate-pulse'
                                }`
                              : inProfit
                                ? 'border-[#00e701]/45 bg-[#062013]/85'
                                : 'border-[#f43f5e]/45 bg-[#240912]/85'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-black text-white">
                                #{pos.slotNumber}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-black uppercase ${
                                  isLong
                                    ? 'bg-[#00e701]/20 text-[#86efac]'
                                    : 'bg-[#f43f5e]/20 text-[#fda4af]'
                                }`}
                              >
                                {pos.direction} {pos.leverage}×
                              </span>
                              <span className="truncate text-[10.5px] font-bold text-slate-300 tabular-nums">
                                {formatCompactCredits(pos.margin)}
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                title="Edit TP / SL / Trailing Stop brackets on this active position"
                                onClick={() => {
                                  playSound('click')
                                  setEditingBracketId((cur) => (cur === pos.id ? null : pos.id))
                                }}
                                className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-1 text-[10px] font-black uppercase transition ${
                                  editingBracketId === pos.id
                                    ? 'border-amber-300 bg-amber-400/20 text-amber-100'
                                    : 'border-white/20 bg-white/5 text-slate-200 hover:border-amber-400/50 hover:text-amber-200'
                                }`}
                              >
                                <Target className="h-3 w-3" />
                                <span>TP/SL</span>
                              </button>
                              <button
                                type="button"
                                title={`Close and immediately open ${isLong ? 'SHORT' : 'LONG'} ${pos.leverage}×`}
                                onClick={() => flipPosition(pos.id)}
                                className="inline-flex items-center gap-0.5 rounded-md border border-cyan-400/55 bg-cyan-500/18 px-2 py-1 text-[10px] font-black uppercase text-cyan-100 transition hover:bg-cyan-500/30"
                              >
                                <ArrowLeftRight className="h-3 w-3" />
                                <span>Flip</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => closeSinglePosition(pos.id)}
                                className="rounded-md bg-white px-2.5 py-1 text-[10px] font-black uppercase text-[#07111a] transition hover:brightness-95"
                              >
                                Close
                              </button>
                            </div>
                          </div>

                          <div className="flex items-baseline justify-between gap-2 tabular-nums">
                            <span
                              className={`font-mono text-sm font-black ${
                                inProfit ? 'text-[#00e701]' : 'text-[#fb7185]'
                              }`}
                            >
                              {inProfit ? '+' : ''}
                              {formatCredits(metrics.unrealizedPnl)}
                            </span>
                            <span
                              className={`text-[11px] font-extrabold ${
                                inProfit ? 'text-[#86efac]' : 'text-[#fda4af]'
                              }`}
                            >
                              {metrics.roiPct >= 0 ? '+' : ''}
                              {metrics.roiPct.toFixed(1)}% · {formatMultiplier(metrics.effectiveMultiplier)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-[9.5px] text-slate-300 tabular-nums">
                            <span>
                              Entry{' '}
                              <strong className="text-sky-300">
                                {formatQuotePrice(pos.entryPrice, asset.decimals, showPrefix)}
                              </strong>
                            </span>
                            {pos.trailingStopPct !== null && (
                              <span className="rounded bg-orange-500/20 px-1.5 py-0.5 font-sans text-[9px] font-black uppercase text-orange-200">
                                {pos.trailingStopRoiPct !== null
                                  ? `TRAIL ${pos.trailingStopPct}% (${pos.trailingStopRoiPct >= 0 ? '+' : ''}${pos.trailingStopRoiPct.toFixed(0)}%) · Peak +${pos.peakRoiPct.toFixed(0)}%`
                                  : `TRAIL ${pos.trailingStopPct}%`}
                              </span>
                            )}
                            {pos.takeProfitPct !== null && (
                              <span className="rounded bg-[#00e701]/15 px-1.5 py-0.5 font-sans text-[9px] font-black text-[#86efac]">
                                TP +{pos.takeProfitPct}%
                              </span>
                            )}
                            {pos.stopLossPct !== null && (
                              <span className="rounded bg-[#f43f5e]/15 px-1.5 py-0.5 font-sans text-[9px] font-black text-[#fda4af]">
                                SL -{pos.stopLossPct}%
                              </span>
                            )}
                            {blitzLeftSec !== null && (
                              <span
                                className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-black tabular-nums ${
                                  blitzLeftSec <= 3
                                    ? 'bg-[#f43f5e]/30 text-[#fecdd3]'
                                    : blitzLeftSec <= 5
                                      ? 'bg-amber-500/25 text-amber-200'
                                      : 'bg-fuchsia-500/25 text-fuchsia-200'
                                }`}
                              >
                                <Timer className="h-2.5 w-2.5" />
                                {blitzLeftSec.toFixed(1)}s
                              </span>
                            )}
                            <span>
                              Liq{' '}
                              <strong className="text-[#fb7185]">
                                {formatQuotePrice(pos.liquidationPrice, asset.decimals, showPrefix)}
                              </strong>
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/55">
                              <div
                                className={`h-full rounded-full transition-all duration-150 ${
                                  metrics.safetyRatio < 0.25
                                    ? 'bg-[#f43f5e]'
                                    : metrics.safetyRatio < 0.55
                                      ? 'bg-amber-400'
                                      : 'bg-[#00e701]'
                                }`}
                                style={{ width: `${Math.round(metrics.safetyRatio * 100)}%` }}
                              />
                            </div>
                            <span
                              className={`font-mono text-[9.5px] font-bold tabular-nums ${
                                isDanger ? 'text-[#fda4af]' : 'text-slate-300'
                              }`}
                            >
                              {isDanger ? 'DANGER ' : ''}
                              {metrics.distToLiqPct.toFixed(2)}% buf
                            </span>
                          </div>

                          {/* Live Active Position TP / SL / Trailing Stop Editor */}
                          {editingBracketId === pos.id && (
                            <div className="mt-1 space-y-1.5 rounded-lg border border-white/15 bg-black/45 p-2 text-[9.5px]">
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold text-[#86efac]">TP</span>
                                <div className="flex flex-wrap gap-1">
                                  {TP_PRESETS.map((p) => (
                                    <button
                                      key={`pos-tp-${p ?? 'off'}`}
                                      type="button"
                                      onClick={() => updatePositionBrackets(pos.id, { takeProfitPct: p })}
                                      className={`rounded border px-1.5 py-0.5 font-black ${
                                        pos.takeProfitPct === p
                                          ? 'border-[#00e701] bg-[#00e701]/20 text-[#86efac]'
                                          : 'border-white/10 bg-white/5 text-slate-300'
                                      }`}
                                    >
                                      {p === null ? 'Off' : `+${p}%`}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold text-[#fda4af]">SL</span>
                                <div className="flex flex-wrap gap-1">
                                  {SL_PRESETS.map((p) => (
                                    <button
                                      key={`pos-sl-${p ?? 'off'}`}
                                      type="button"
                                      onClick={() => updatePositionBrackets(pos.id, { stopLossPct: p })}
                                      className={`rounded border px-1.5 py-0.5 font-black ${
                                        pos.stopLossPct === p
                                          ? 'border-[#f43f5e] bg-[#f43f5e]/20 text-[#fda4af]'
                                          : 'border-white/10 bg-white/5 text-slate-300'
                                      }`}
                                    >
                                      {p === null ? 'Off' : `-${p}%`}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold text-amber-300">Trail</span>
                                <div className="flex flex-wrap gap-1">
                                  {TRAIL_STOP_PRESETS.map((p) => (
                                    <button
                                      key={`pos-tr-${p ?? 'off'}`}
                                      type="button"
                                      onClick={() => updatePositionBrackets(pos.id, { trailingStopPct: p })}
                                      className={`rounded border px-1.5 py-0.5 font-black ${
                                        pos.trailingStopPct === p
                                          ? 'border-amber-300 bg-amber-400/20 text-amber-100'
                                          : 'border-white/10 bg-white/5 text-slate-300'
                                      }`}
                                    >
                                      {p === null ? 'Off' : `${p}%`}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            </div>

            {/* 60fps Live HTML5 Canvas Chart Frame */}
            <div className="order-2 relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[#090e14] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_18px_40px_rgba(0,0,0,0.45)] lg:order-4">
              <div
                ref={canvasHostRef}
                className="relative h-[34dvh] min-h-[195px] w-full sm:h-[320px] lg:h-[335px] 2xl:h-[390px]"
              >
                <canvas
                  ref={canvasRef}
                  aria-label={`${asset.pairLabel} live leverage candlestick chart`}
                  className="block h-full w-full"
                />
              </div>

              {/* Offline Elastic Anchor Subtle Corner Notice */}
              {liveFeed.status === 'sim-fallback' && (
                <div className="pointer-events-none absolute bottom-2 left-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-950/85 px-2.5 py-1 text-[10px] font-bold text-amber-200 backdrop-blur-sm">
                  <WifiOff className="h-3 w-3" />
                  <span>Network offline · Live Hybrid elastic anchor active</span>
                </div>
              )}

              {/* Floating Result / Liquidation Status Callout */}
              <AnimatePresence>
                {statusBanner && (
                  <motion.div
                    key={statusBanner.id}
                    role="status"
                    aria-live="polite"
                    initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -12, scale: 0.92 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -8, scale: 0.95 }}
                    className={`pointer-events-none absolute left-1/2 top-3 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 rounded-2xl border px-4 py-2 text-center backdrop-blur-md ${
                      statusBanner.kind === 'liquidated'
                        ? 'border-[#f43f5e]/80 bg-[#2b0711]/92 text-[#fecdd3] shadow-[0_10px_30px_rgba(244,63,94,0.35)]'
                        : statusBanner.kind === 'sl'
                          ? 'border-amber-400/80 bg-[#2a1704]/92 text-amber-100 shadow-[0_10px_28px_rgba(245,158,11,0.3)]'
                          : statusBanner.kind === 'trail-tp'
                            ? 'border-cyan-400/80 bg-[#042432]/92 text-cyan-100 shadow-[0_10px_30px_rgba(34,211,238,0.32)]'
                            : statusBanner.kind === 'tp' || statusBanner.kind === 'closed'
                              ? 'border-[#00e701]/75 bg-[#062413]/92 text-[#dcfce7] shadow-[0_10px_30px_rgba(0,231,1,0.3)]'
                              : 'border-cyan-400/60 bg-[#082032]/92 text-cyan-100'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider">
                      {statusBanner.kind === 'liquidated' || statusBanner.kind === 'sl' ? (
                        <ShieldAlert
                          className={`h-3.5 w-3.5 ${
                            statusBanner.kind === 'liquidated' ? 'text-[#fb7185]' : 'text-amber-300'
                          }`}
                        />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-[#00e701]" />
                      )}
                      {statusBanner.text}
                    </span>
                    <span className="text-[11px] font-bold tabular-nums opacity-90">
                      {statusBanner.detail}
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Closed Trade Tape + Feed / Provable Seed Verification Bar */}
            <div className="order-5 flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-[var(--text-secondary)]">
                  Recent Trade Tape
                </span>
                <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 truncate font-mono text-[10px] font-semibold text-[var(--text-muted)]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#00e701]" />
                  <span className="truncate">
                    {`LIVE HYBRID (${liveFeed.sourceLabel} Anchor ${formatQuotePrice(liveFeed.realAnchorPrice, asset.decimals, true)}) · ${asset.pairLabel} · Ticks #${streamMeta.tick} · Virtual GC`}
                  </span>
                </span>
              </div>

              <div
                aria-label="Recent closed leverage trades"
                className="no-scrollbar flex min-h-[34px] items-center gap-1.5 overflow-x-auto pb-0.5"
              >
                {tradeTape.length === 0 ? (
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    Open unlimited simultaneous LONG or SHORT positions (press Space to trade) to record closed GC trades.
                  </span>
                ) : (
                  tradeTape.map((entry) => {
                    const isWin = entry.pnl > 0
                    const isLiq = entry.reason === 'liquidated'
                    const isSl = entry.reason === 'sl'
                    const isTrail = entry.reason === 'trail-tp'
                    const isBlitz = entry.reason === 'blitz-expired'
                    return (
                      <span
                        key={entry.id}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold tabular-nums ${
                          isLiq
                            ? 'border-[#f43f5e]/55 bg-[#f43f5e]/15 text-[#fda4af]'
                            : isSl
                              ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
                              : isTrail
                                ? 'border-cyan-400/55 bg-cyan-500/16 text-cyan-200'
                                : isWin
                                  ? 'border-[#00e701]/55 bg-[#00e701]/14 text-[#86efac]'
                                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        <span>
                          {entry.assetId} {entry.direction} {entry.leverage}×
                        </span>
                        <span className="opacity-55">·</span>
                        <span>
                          {isLiq
                            ? 'LIQ'
                            : isSl
                              ? `SL ${formatMultiplier(entry.effectiveMultiplier)}`
                              : isTrail
                                ? `TRAIL ${formatMultiplier(entry.effectiveMultiplier)}`
                                : isBlitz
                                  ? `BLITZ ${formatMultiplier(entry.effectiveMultiplier)}`
                                  : formatMultiplier(entry.effectiveMultiplier)}
                        </span>
                        <span className="opacity-55">·</span>
                        <span>
                          {entry.pnl >= 0 ? '+' : ''}
                          {formatCredits(entry.pnl)}
                        </span>
                      </span>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        {/* MOBILE (< lg) STICKY BOTTOM DUAL THUMB TRIGGER BAR + EXPANDABLE CONTROLS */}
        <div
          aria-label="Mobile quick leverage trade bar"
          className="sticky bottom-0 z-30 mt-1 w-full min-w-0 space-y-2 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-12px_30px_rgba(0,0,0,0.5)] backdrop-blur-md lg:hidden"
        >
          <AnimatePresence>
            {mobileControlsOpen && (
              <motion.div
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                className="max-h-[46dvh] space-y-2.5 overflow-y-auto border-b border-[var(--border)] pb-2.5"
              >
                {/* Margin Input + Quick Chips */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-[var(--text-secondary)]">Margin (GC)</span>
                    <span className="font-mono text-[10.5px] font-bold text-slate-300 tabular-nums">
                      Bal {formatCompactCredits(balance)}
                    </span>
                  </div>
                  <div className="flex items-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-input)]">
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, balance)}
                      step="any"
                      aria-label="Mobile margin in GC"
                      value={margin}
                      onChange={(e) => changeMargin(Number(e.target.value))}
                      className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-xs font-extrabold text-white outline-none tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        playSound('chip')
                        changeMargin(Math.max(1, round2(safeMargin / 2)))
                      }}
                      className="border-l border-[var(--border)] px-2.5 py-1.5 text-[11px] font-bold text-slate-300"
                    >
                      ½
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('chip')
                        changeMargin(round2(safeMargin * 2))
                      }}
                      className="border-l border-[var(--border)] px-2.5 py-1.5 text-[11px] font-bold text-slate-300"
                    >
                      2×
                    </button>
                  </div>
                  <div className={`grid gap-1 ${quickMargins.length >= 6 ? 'grid-cols-6' : 'grid-cols-5'}`}>
                    {quickMargins.map((chip) => (
                      <button
                        key={`mob-m-${chip.label}`}
                        type="button"
                        disabled={chip.amount > balance}
                        onClick={() => {
                          playSound('chip')
                          changeMargin(chip.amount)
                        }}
                        className={`min-w-0 truncate rounded-md border py-1 text-[10px] font-black tabular-nums ${
                          Math.abs(safeMargin - chip.amount) < 0.01
                            ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                        }`}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Leverage Slider + Stops */}
                <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-[var(--text-secondary)]">Leverage</span>
                    <span className="font-mono text-xs font-black text-[#86efac] tabular-nums">
                      {leverage}×
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Mobile leverage slider"
                    min={0}
                    max={LEVERAGE_STOPS.length - 1}
                    step={1}
                    value={leverageIndex}
                    onChange={(e) => {
                      playSound('click')
                      setLeverageIndex(Number(e.target.value))
                    }}
                    className="w-full accent-[#00e701]"
                  />
                  <div className="grid grid-cols-7 gap-1">
                    {LEVERAGE_STOPS.map((stop, idx) => (
                      <button
                        key={`mob-lev-${stop}`}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setLeverageIndex(idx)
                        }}
                        className={`min-w-0 truncate rounded border py-1 text-[9.5px] font-black tabular-nums ${
                          idx === leverageIndex
                            ? 'border-[#00e701] bg-[#00e701]/20 text-[#86efac]'
                            : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-400'
                        }`}
                      >
                        {stop === 1000 ? '1K×' : `${stop}×`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* TP & SL Presets */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold text-[#86efac]">TP %</span>
                    <div className="grid grid-cols-5 gap-0.5">
                      {TP_PRESETS.map((preset) => (
                        <button
                          key={`mob-tp-${preset ?? 'off'}`}
                          type="button"
                          onClick={() => {
                            playSound('click')
                            setTakeProfitPct(preset)
                            setCustomTpInput('')
                          }}
                          className={`min-w-0 truncate rounded border py-1 text-[9px] font-black ${
                            takeProfitPct === preset
                              ? 'border-[#00e701] bg-[#00e701]/20 text-[#86efac]'
                              : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-400'
                          }`}
                        >
                          {preset === null ? 'Off' : `+${preset}`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold text-[#fda4af]">SL %</span>
                    <div className="grid grid-cols-5 gap-0.5">
                      {SL_PRESETS.map((preset) => (
                        <button
                          key={`mob-sl-${preset ?? 'off'}`}
                          type="button"
                          onClick={() => {
                            playSound('click')
                            setStopLossPct(preset)
                            setCustomSlInput('')
                          }}
                          className={`min-w-0 truncate rounded border py-1 text-[9px] font-black ${
                            stopLossPct === preset
                              ? 'border-[#f43f5e] bg-[#f43f5e]/20 text-[#fda4af]'
                              : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-400'
                          }`}
                        >
                          {preset === null ? 'Off' : `-${preset}`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Trailing Stop + Blitz Timer */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <span className="text-[9.5px] font-bold text-amber-300">Trail:</span>
                    {TRAIL_STOP_PRESETS.map((preset) => (
                      <button
                        key={`mob-trail-${preset ?? 'off'}`}
                        type="button"
                        aria-pressed={trailingStopPct === preset}
                        onClick={() => {
                          playSound('click')
                          setTrailingStopPct(preset)
                        }}
                        className={`rounded-md border px-1.5 py-1 text-[9.5px] font-black ${
                          trailingStopPct === preset
                            ? 'border-amber-300 bg-amber-400/20 text-amber-100'
                            : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-400'
                        }`}
                      >
                        {preset === null ? 'Off' : `${preset}%`}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    {BLITZ_TIMER_PRESETS.map((preset) => (
                      <button
                        key={`mob-blitz-${preset.label}`}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setBlitzTimerSec(preset.sec)
                        }}
                        className={`rounded-md border px-1.5 py-1 text-[9.5px] font-black ${
                          blitzTimerSec === preset.sec
                            ? 'border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200'
                            : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-400'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact Margin & Leverage Pill + Controls Toggle */}
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setMobileControlsOpen((v) => !v)
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-2.5 py-1.5 text-left"
            >
              <span className="truncate font-mono text-[11px] font-black text-white tabular-nums">
                {formatCompactCredits(safeMargin)} · {leverage}×
              </span>
              {blitzTimerSec !== null && (
                <span className="shrink-0 rounded bg-fuchsia-500/20 px-1 py-0.5 text-[9px] font-black text-fuchsia-200">
                  {blitzTimerSec === 60 ? '1m' : `${blitzTimerSec}s`}
                </span>
              )}
              {trailingStopPct !== null && (
                <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-black text-amber-200">
                  TRAIL {trailingStopPct}%
                </span>
              )}
            </button>

            {positions.length > 0 && (
              <button
                type="button"
                onClick={closeAllPositions}
                className={`shrink-0 rounded-xl border px-2.5 py-1.5 text-[10.5px] font-black tabular-nums ${
                  aggregateStats.totalPnl >= 0
                    ? 'border-[#00e701]/65 bg-[#00e701]/16 text-[#86efac]'
                    : 'border-amber-400/65 bg-amber-500/16 text-amber-200'
                }`}
              >
                Close ({positions.length})
              </button>
            )}

            <button
              type="button"
              aria-expanded={mobileControlsOpen}
              onClick={() => {
                playSound('click')
                setMobileControlsOpen((v) => !v)
              }}
              className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-black transition ${
                mobileControlsOpen
                  ? 'border-[#00e701]/70 bg-[#00e701]/16 text-[#86efac]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>⚙ Controls</span>
            </button>
          </div>

          {/* Giant Dual Thumb Triggers: LONG ↑ & SHORT ↓ */}
          <div className="grid grid-cols-2 gap-2">
            <motion.button
              type="button"
              disabled={!canOpenMore}
              whileTap={reducedMotion ? undefined : { scale: 0.97 }}
              onClick={() => openPosition('LONG')}
              className="flex min-h-[48px] min-w-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-[#00e701] to-[#00c74d] px-3 py-2 text-sm font-black tracking-wide text-[#041d08] shadow-[0_6px_20px_rgba(0,231,1,0.3)] active:brightness-110 disabled:opacity-45"
            >
              <TrendingUp className="h-4 w-4 shrink-0" />
              <span className="truncate">LONG ↑</span>
            </motion.button>
            <motion.button
              type="button"
              disabled={!canOpenMore}
              whileTap={reducedMotion ? undefined : { scale: 0.97 }}
              onClick={() => openPosition('SHORT')}
              className="flex min-h-[48px] min-w-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-[#fb7185] to-[#e11d48] px-3 py-2 text-sm font-black tracking-wide text-white shadow-[0_6px_20px_rgba(244,63,94,0.32)] active:brightness-110 disabled:opacity-45"
            >
              <TrendingDown className="h-4 w-4 shrink-0" />
              <span className="truncate">SHORT ↓</span>
            </motion.button>
          </div>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        presentationMode={bigWin?.presentationMode ?? 'auto'}
        isMidGame={bigWin?.isMidGame ?? false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        roundKey={bigWin?.roundKey}
        gameSlug="leverage-arena"
        gameTitle="1000× Leverage Arena"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default LeverageArenaGame
