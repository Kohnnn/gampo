import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  Flame,
  Keyboard,
  Layers,
  LineChart,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  WifiOff,
  X,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { getGame } from '../../core/catalog'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import {
  formatAssetPrice,
  LIVE_ASSET_MAP,
  LIVE_ASSETS,
  useLiveMarketFeed,
  type LiveAssetId,
  type LiveAssetMeta,
  type LiveTickEvent,
} from '../../core/liveMarketFeed'
import { getFairnessState, nextRoll, verifyRoll } from '../../core/rng'
import { bgmEngine, playSound } from '../../core/audio'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'

const GAME_SLUG = 'leverage-arena' as GameSlug
const CATALOG_BASE_RTP_PCT = getGame(GAME_SLUG).rtpPct
const MAX_CANDLES = 60
const TICKS_PER_CANDLE = 6
const MAX_OPEN_POSITIONS = 3

type FeedMode = 'live' | 'sim'
type TradeDirection = 'LONG' | 'SHORT'
type ChartDisplayMode = 'hybrid' | 'candles' | 'line'
type SettleReason = 'closed' | 'tp' | 'sl' | 'liquidated'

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
  houseEdge: number
  openedAt: number
  openedTick: number
  receipt: FairnessReceipt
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

const TP_PRESETS: readonly (number | null)[] = [null, 50, 100, 300, 1000]
const SL_PRESETS: readonly (number | null)[] = [null, 25, 50, 75]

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
 * Deterministic seeded price-tick step driven strictly by SHA-256 `verifyRoll`
 * from `src/core/rng.ts`. Used exclusively in SIM TURBO mode.
 */
function deterministicTickStep(
  streamSeed: string,
  asset: LiveAssetMeta,
  tickIndex: number,
  prevPrice: number,
  prevMomentum: number,
): { nextPrice: number; nextMomentum: number; wickUp: number; wickDown: number } {
  const u1 = Math.max(1e-7, verifyRoll(streamSeed, asset.id, tickIndex, 'lev:u1'))
  const u2 = verifyRoll(streamSeed, asset.id, tickIndex, 'lev:u2')
  const u3 = verifyRoll(streamSeed, asset.id, tickIndex, 'lev:u3')

  const gaussian = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  const clampedZ = Math.max(-3.3, Math.min(3.3, gaussian))
  const burstMultiplier = u3 > 0.92 ? 1.85 : u3 < 0.08 ? 0.62 : 1.0

  const basePrice = asset.fallbackBasePrice
  const deviation = (prevPrice - basePrice) / basePrice
  const meanReversion = -deviation * 0.008

  const nextMomentum = prevMomentum * 0.42 + clampedZ * asset.simTickVol * 0.24
  const pctChange = clampedZ * asset.simTickVol * burstMultiplier + nextMomentum + meanReversion

  const minFloor = basePrice * 0.45
  const maxCeil = basePrice * 1.95
  const nextPrice = Math.min(maxCeil, Math.max(minFloor, prevPrice * (1 + pctChange)))

  const wickSpread = Math.abs(clampedZ) * asset.simTickVol * 0.42 * prevPrice
  const wickUp = Math.max(prevPrice, nextPrice) + wickSpread * (0.3 + u2 * 0.7)
  const wickDown = Math.max(
    minFloor,
    Math.min(prevPrice, nextPrice) - wickSpread * (0.3 + (1 - u2) * 0.7),
  )

  return { nextPrice, nextMomentum, wickUp, wickDown }
}

function buildInitialSimHistory(
  streamSeed: string,
  asset: LiveAssetMeta,
): { candles: Candle[]; price: number; momentum: number; tickIndex: number; subTick: number } {
  const candles: Candle[] = []
  let price = asset.fallbackBasePrice
  let momentum = 0
  let tickIndex = 0
  const now = Date.now()

  for (let c = 0; c < 46; c += 1) {
    const open = price
    let high = price
    let low = price
    for (let s = 0; s < TICKS_PER_CANDLE; s += 1) {
      tickIndex += 1
      const step = deterministicTickStep(streamSeed, asset, tickIndex, price, momentum)
      price = step.nextPrice
      momentum = step.nextMomentum
      if (step.wickUp > high) high = step.wickUp
      if (step.wickDown < low) low = step.wickDown
    }
    candles.push({ open, high, low, close: price, time: now - (46 - c) * 1000 })
  }

  return { candles, price, momentum, tickIndex, subTick: 0 }
}

function computeStopLossPrice(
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

function computeTakeProfitPrice(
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

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  // Single source of truth shared with GameWorkspace (catalog.ts) — zero conflicting RTP numbers
  const effectiveRtpPct = oddsBoostedRtp(CATALOG_BASE_RTP_PCT, oddsMode)
  const houseEdge = useMemo(
    () => Math.max(0.004, Number((1 - effectiveRtpPct / 100).toFixed(4))),
    [effectiveRtpPct],
  )

  const [feedMode, setFeedMode] = useState<FeedMode>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'sim' : 'live',
  )
  const [assetId, setAssetId] = useState<LiveAssetId>('BTC')
  const [direction, setDirection] = useState<TradeDirection>('LONG')
  const [margin, setMargin] = useState<number>(25)
  const [leverageIndex, setLeverageIndex] = useState<number>(4) // default 250x
  const [takeProfitPct, setTakeProfitPct] = useState<number | null>(100)
  const [stopLossPct, setStopLossPct] = useState<number | null>(50)
  const [chartMode, setChartMode] = useState<ChartDisplayMode>('hybrid')
  const [quickCloseOnSpace, setQuickCloseOnSpace] = useState<boolean>(true)

  const [positions, setPositions] = useState<ActivePosition[]>([])
  const [livePrice, setLivePrice] = useState<number>(LIVE_ASSET_MAP.BTC.fallbackBasePrice)
  const [simChangePct, setSimChangePct] = useState<number>(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [tradeTape, setTradeTape] = useState<ClosedTradeEntry[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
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
  const feedModeRef = useRef<FeedMode>(feedMode)
  const assetIdRef = useRef<LiveAssetId>(assetId)
  const streamSeedRef = useRef<string>('')
  const candlesRef = useRef<Candle[]>([])
  const priceRef = useRef<number>(LIVE_ASSET_MAP.BTC.fallbackBasePrice)
  const anchorPriceRef = useRef<number>(LIVE_ASSET_MAP.BTC.fallbackBasePrice)
  const momentumRef = useRef<number>(0)
  const tickIndexRef = useRef<number>(0)
  const subTickRef = useRef<number>(0)
  const yBoundsRef = useRef<{ min: number; max: number } | null>(null)
  const positionsRef = useRef<ActivePosition[]>([])
  const burstRef = useRef<ShockwaveBurst | null>(null)
  const bannerTimerRef = useRef<number | null>(null)
  const bonusBgmRef = useRef<boolean>(false)
  const lastPriceCommitRef = useRef<number>(0)
  const trailingPriceTimerRef = useRef<number | null>(null)

  feedModeRef.current = feedMode
  assetIdRef.current = assetId
  positionsRef.current = positions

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
      // Protect any open practice margin on navigation away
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
      const showPrefix = activePos.feedMode === 'live'

      if (!silent) {
        if (reason === 'liquidated') {
          playSound('explode')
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
            `#${activePos.slotNumber} STOP-LOSS HIT · ${formatMultiplier(finalMult)}`,
            `Exited ${formatQuotePrice(exitPrice, spec.decimals, showPrefix)} · ${pnl >= 0 ? '+' : ''}${formatCredits(pnl)}`,
          )
        } else {
          const wonProfit = pnl > 0
          if (finalMult >= getBigWinThreshold('crash')) {
            setBigWin({ amount: payout, multiplier: round2(finalMult) })
            playSound('bigwin')
          } else if (wonProfit) {
            playSound('cashout')
          } else {
            playSound('click')
          }
          burstRef.current = {
            kind: reason === 'tp' ? 'tp' : 'closed',
            xRatio: 0.86,
            price: exitPrice,
            startedAt: performance.now(),
            label:
              reason === 'tp'
                ? `#${activePos.slotNumber} TP HIT · ${formatMultiplier(finalMult)}`
                : `#${activePos.slotNumber} CLOSED · ${formatMultiplier(finalMult)}`,
            sublabel: `${pnl >= 0 ? '+' : ''}${formatCredits(pnl)}`,
          }
          showBanner(
            reason === 'tp' ? 'tp' : 'closed',
            reason === 'tp'
              ? `#${activePos.slotNumber} TAKE-PROFIT HIT · ${formatMultiplier(finalMult)}`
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

      for (const pos of snapshot) {
        if (pos.assetId !== assetIdRef.current) continue

        const hitLiq =
          pos.direction === 'LONG'
            ? currentPrice <= pos.liquidationPrice
            : currentPrice >= pos.liquidationPrice
        if (hitLiq) {
          settlePosition(pos, pos.liquidationPrice, 'liquidated')
          continue
        }

        if (pos.stopLossPrice !== null) {
          const hitSl =
            pos.direction === 'LONG'
              ? currentPrice <= pos.stopLossPrice
              : currentPrice >= pos.stopLossPrice
          if (hitSl) {
            settlePosition(pos, currentPrice, 'sl')
            continue
          }
        }

        if (pos.takeProfitPrice !== null) {
          const hitTp =
            pos.direction === 'LONG'
              ? currentPrice >= pos.takeProfitPrice
              : currentPrice <= pos.takeProfitPrice
          if (hitTp) {
            settlePosition(pos, currentPrice, 'tp')
          }
        }
      }
    },
    [settlePosition],
  )

  // Low-latency tick callback directly from WebSocket / REST / Sim-Fallback feed
  const handleLiveFeedTick = useCallback(
    (tick: LiveTickEvent) => {
      if (feedModeRef.current !== 'live' || tick.assetId !== assetIdRef.current) return

      priceRef.current = tick.price
      tickIndexRef.current += 1

      const candles = candlesRef.current
      const bucketTime = Math.floor(tick.time / 60_000) * 60_000
      const tip = candles[candles.length - 1]
      if (!tip) {
        candlesRef.current = [
          { open: tick.price, high: tick.price, low: tick.price, close: tick.price, time: bucketTime },
        ]
      } else if (bucketTime > tip.time) {
        const nextOpen = tip.close
        candles.push({
          open: nextOpen,
          high: Math.max(nextOpen, tick.price),
          low: Math.min(nextOpen, tick.price),
          close: tick.price,
          time: bucketTime,
        })
        if (candles.length > MAX_CANDLES) candles.shift()
      } else {
        tip.close = tick.price
        if (tick.price > tip.high) tip.high = tick.price
        if (tick.price < tip.low) tip.low = tick.price
      }

      // Sync React header state tightly (with trailing flush) so header & Y-axis pill never drift
      const now = performance.now()
      const elapsed = now - lastPriceCommitRef.current
      if (elapsed >= 50 || positionsRef.current.length > 0) {
        if (trailingPriceTimerRef.current !== null) {
          window.clearTimeout(trailingPriceTimerRef.current)
          trailingPriceTimerRef.current = null
        }
        lastPriceCommitRef.current = now
        setLivePrice(tick.price)
      } else if (trailingPriceTimerRef.current === null) {
        trailingPriceTimerRef.current = window.setTimeout(() => {
          trailingPriceTimerRef.current = null
          lastPriceCommitRef.current = performance.now()
          setLivePrice(priceRef.current)
        }, Math.max(16, 50 - elapsed))
      }

      evaluateOpenPositions(tick.price)
    },
    [evaluateOpenPositions],
  )

  // Real Live Market Feed (active only when feedMode === 'live')
  const liveFeed = useLiveMarketFeed(assetId, feedMode === 'live', {
    onTick: handleLiveFeedTick,
  })

  // Sync liveFeed candles & price snapshots into Canvas refs (e.g. when initial 60 Binance klines load)
  useEffect(() => {
    if (feedMode !== 'live') return
    if (liveFeed.assetId !== assetId) return

    if (liveFeed.candles.length > 0) {
      candlesRef.current = liveFeed.candles.map((c) => ({
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        time: c.time,
      }))
    }
    priceRef.current = liveFeed.price
    setLivePrice(liveFeed.price)
    setStreamMeta((prev) => ({ ...prev, tick: liveFeed.tickCount }))
    evaluateOpenPositions(liveFeed.price)
  }, [
    assetId,
    evaluateOpenPositions,
    feedMode,
    liveFeed.assetId,
    liveFeed.candles,
    liveFeed.price,
    liveFeed.tickCount,
  ])

  // Reset chart Y-bounds cleanly whenever asset or feed mode switches
  useEffect(() => {
    yBoundsRef.current = null
    burstRef.current = null
  }, [assetId, feedMode])

  // Initialize deterministic SIM TURBO history when in SIM mode or changing asset
  useEffect(() => {
    if (feedMode !== 'sim') return
    const spec = LIVE_ASSET_MAP[assetId]
    const receipt = nextRoll(`leverage-arena:stream:${assetId}`)
    const seed = receipt.digest ?? `${receipt.serverSeedHash}:${receipt.clientSeed}:${receipt.nonce}`
    streamSeedRef.current = seed

    const init = buildInitialSimHistory(seed, spec)
    candlesRef.current = init.candles
    priceRef.current = init.price
    anchorPriceRef.current = init.candles[0]?.open ?? spec.fallbackBasePrice
    momentumRef.current = init.momentum
    tickIndexRef.current = init.tickIndex
    subTickRef.current = init.subTick
    yBoundsRef.current = null
    burstRef.current = null

    setLivePrice(init.price)
    setSimChangePct(round2(((init.price - anchorPriceRef.current) / anchorPriceRef.current) * 100))
    setStreamMeta({
      seedHash: receipt.serverSeedHash.slice(0, 12),
      clientSeed: receipt.clientSeed.slice(0, 12),
      nonce: receipt.nonce,
      tick: init.tickIndex,
    })
  }, [assetId, feedMode])

  // SIM TURBO deterministic tick loop (inactive when in LIVE REAL PRICE mode)
  useEffect(() => {
    if (feedMode !== 'sim') return
    const tickIntervalMs = turboMode ? 95 : reducedMotion ? 220 : 160
    const timer = window.setInterval(() => {
      const spec = LIVE_ASSET_MAP[assetId]
      const seed = streamSeedRef.current
      if (!seed) return

      const nextTick = tickIndexRef.current + 1
      tickIndexRef.current = nextTick

      const step = deterministicTickStep(seed, spec, nextTick, priceRef.current, momentumRef.current)
      priceRef.current = step.nextPrice
      momentumRef.current = step.nextMomentum

      const candles = candlesRef.current
      if (candles.length === 0 || subTickRef.current >= TICKS_PER_CANDLE) {
        subTickRef.current = 1
        const openPrice = candles.length > 0 ? candles[candles.length - 1].close : step.nextPrice
        candles.push({
          open: openPrice,
          high: Math.max(openPrice, step.wickUp),
          low: Math.min(openPrice, step.wickDown),
          close: step.nextPrice,
          time: Date.now(),
        })
        if (candles.length > MAX_CANDLES) {
          candles.shift()
        }
      } else {
        subTickRef.current += 1
        const currentCandle = candles[candles.length - 1]
        currentCandle.close = step.nextPrice
        if (step.wickUp > currentCandle.high) currentCandle.high = step.wickUp
        if (step.wickDown < currentCandle.low) currentCandle.low = step.wickDown
        currentCandle.time = Date.now()
      }

      setLivePrice(step.nextPrice)
      if (anchorPriceRef.current > 0) {
        setSimChangePct(
          round2(((step.nextPrice - anchorPriceRef.current) / anchorPriceRef.current) * 100),
        )
      }
      setStreamMeta((prev) => ({ ...prev, tick: nextTick }))
      evaluateOpenPositions(step.nextPrice)
    }, tickIntervalMs)

    return () => window.clearInterval(timer)
  }, [assetId, evaluateOpenPositions, feedMode, reducedMotion, turboMode])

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
      const isLiveMode = feedMode === 'live'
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

      // Clear background with deep obsidian gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, height)
      bgGrad.addColorStop(0, '#0a1017')
      bgGrad.addColorStop(0.55, '#0d141d')
      bgGrad.addColorStop(1, '#080c12')
      ctx.fillStyle = bgGrad
      ctx.fillRect(0, 0, width, height)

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
      for (const pos of openList) {
        const prefix = showSlotPrefix ? `#${pos.slotNumber} ` : ''
        drawLevelLine(
          pos.entryPrice,
          '#22d3ee',
          'rgba(8, 51, 68, 0.92)',
          `${prefix}ENTRY ${pos.direction} ${pos.leverage}×`,
          [8, 4],
          openList.length === 1,
        )
        if (pos.takeProfitPrice !== null && pos.takeProfitPct !== null) {
          drawLevelLine(
            pos.takeProfitPrice,
            '#00e701',
            'rgba(5, 46, 22, 0.92)',
            `${prefix}TP +${pos.takeProfitPct}%`,
            [5, 4],
            openList.length === 1,
          )
        }
        if (pos.stopLossPrice !== null && pos.stopLossPct !== null) {
          drawLevelLine(
            pos.stopLossPrice,
            '#f59e0b',
            'rgba(69, 26, 3, 0.92)',
            `${prefix}SL -${pos.stopLossPct}%`,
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

      // Shockwave Burst Animation
      const burst = burstRef.current
      if (burst) {
        const elapsed = nowMs - burst.startedAt
        const duration = reducedMotion ? 600 : 1450
        if (elapsed > duration) {
          burstRef.current = null
        } else {
          const p = elapsed / duration
          const bx = padLeft + chartW * burst.xRatio
          const by = Math.max(padTop + 24, Math.min(padTop + chartH - 24, priceToY(burst.price)))
          const isLiq = burst.kind === 'liquidated'
          const isSl = burst.kind === 'sl'
          const primaryRgb = isLiq ? '244, 63, 94' : isSl ? '245, 158, 11' : '0, 231, 1'

          if (isLiq && p < 0.35) {
            ctx.fillStyle = `rgba(244, 63, 94, ${(1 - p / 0.35) * 0.28})`
            ctx.fillRect(0, 0, width, height)
          }

          for (let ring = 0; ring < 3; ring += 1) {
            const rp = Math.max(0, p - ring * 0.12)
            if (rp <= 0 || rp >= 1) continue
            const radius = 14 + rp * (isLiq ? 135 : 105)
            ctx.beginPath()
            ctx.arc(bx, by, radius, 0, Math.PI * 2)
            ctx.strokeStyle = `rgba(${primaryRgb}, ${(1 - rp) * 0.85})`
            ctx.lineWidth = 3.2 * (1 - rp) + 0.8
            ctx.stroke()
          }

          const sparkCount = 14
          for (let s = 0; s < sparkCount; s += 1) {
            const angle = (s / sparkCount) * Math.PI * 2 + (s % 2) * 0.18
            const speed = 42 + ((s * 29) % 58)
            const sx = bx + Math.cos(angle) * speed * p
            const sy = by + Math.sin(angle) * speed * p
            const alpha = Math.max(0, 1 - p * 1.15)
            ctx.fillStyle = `rgba(${primaryRgb}, ${alpha})`
            ctx.beginPath()
            ctx.arc(sx, sy, 2.4 * (1 - p * 0.6), 0, Math.PI * 2)
            ctx.fill()
          }

          const fade = p > 0.72 ? (1 - p) / 0.28 : 1
          ctx.save()
          ctx.globalAlpha = Math.max(0, Math.min(1, fade))
          ctx.font = '900 13px "Inter", system-ui, sans-serif'
          ctx.textAlign = 'center'
          ctx.fillStyle = isLiq ? '#fda4af' : isSl ? '#fde68a' : '#86efac'
          ctx.fillText(
            burst.label,
            Math.min(width - 110, Math.max(100, bx - 40)),
            by - 16 - p * 22,
          )
          ctx.font = '800 11px "JetBrains Mono", ui-monospace, monospace'
          ctx.fillStyle = '#ffffff'
          ctx.fillText(
            burst.sublabel,
            Math.min(width - 110, Math.max(100, bx - 40)),
            by + 2 - p * 22,
          )
          ctx.restore()
        }
      }

      rafId = window.requestAnimationFrame(draw)
    }

    rafId = window.requestAnimationFrame(draw)
    return () => {
      window.cancelAnimationFrame(rafId)
      observer?.disconnect()
    }
  }, [assetId, chartMode, feedMode, reducedMotion])

  // Preview levels for the next order
  const previewLevels = useMemo(() => {
    const refPrice = livePrice
    const liqMove = (1 - houseEdge) / leverage
    const liqPrice = direction === 'LONG' ? refPrice * (1 - liqMove) : refPrice * (1 + liqMove)
    const tpPrice = computeTakeProfitPrice(refPrice, direction, leverage, houseEdge, takeProfitPct)
    const slPrice = computeStopLossPrice(refPrice, direction, leverage, houseEdge, stopLossPct)
    const notionalGc = round2(margin * leverage)
    return { liqPrice, tpPrice, slPrice, liqMovePct: round2(liqMove * 100), notionalGc }
  }, [direction, houseEdge, leverage, livePrice, margin, stopLossPct, takeProfitPct])

  // Live per-position metrics & aggregate portfolio totals
  const positionSnapshots = useMemo(() => {
    return positions.map((pos) => ({
      pos,
      metrics: computePositionMetrics(pos, livePrice),
    }))
  }, [livePrice, positions])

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

  const openPosition = useCallback(() => {
    if (positionsRef.current.length >= MAX_OPEN_POSITIONS) {
      playSound('click')
      showBanner(
        'info',
        `MAX ${MAX_OPEN_POSITIONS} ACTIVE POSITIONS`,
        'Close an open position before adding another entry.',
      )
      return
    }

    const liveBalance = walletStore.getState().balance
    const safeMargin = round2(Math.min(liveBalance, Math.max(1, margin)))
    if (safeMargin <= 0 || safeMargin > liveBalance || !placeStake(safeMargin, GAME_SLUG)) {
      playSound('lose')
      showBanner(
        'info',
        'INSUFFICIENT PRACTICE GC',
        'Lower your practice margin or claim virtual Practice GC.',
      )
      return
    }

    const receipt = nextRoll('leverage-arena')
    const entry = priceRef.current
    const liqMove = (1 - houseEdge) / leverage
    const liqPrice = direction === 'LONG' ? entry * (1 - liqMove) : entry * (1 + liqMove)
    const tpPrice = computeTakeProfitPrice(entry, direction, leverage, houseEdge, takeProfitPct)
    const slPrice = computeStopLossPrice(entry, direction, leverage, houseEdge, stopLossPct)

    const usedSlots = new Set(positionsRef.current.map((p) => p.slotNumber))
    let slotNumber = 1
    while (usedSlots.has(slotNumber) && slotNumber <= MAX_OPEN_POSITIONS) {
      slotNumber += 1
    }

    const nextPos: ActivePosition = {
      id: `lev-${Date.now()}-${receipt.nonce}`,
      slotNumber,
      assetId,
      feedMode,
      direction,
      margin: safeMargin,
      leverage,
      entryPrice: entry,
      liquidationPrice: liqPrice,
      takeProfitPct,
      takeProfitPrice: tpPrice,
      stopLossPct,
      stopLossPrice: slPrice,
      houseEdge,
      openedAt: Date.now(),
      openedTick: tickIndexRef.current,
      receipt,
    }

    const nextList = [...positionsRef.current, nextPos]
    positionsRef.current = nextList
    setPositions(nextList)
    setStreamMeta((prev) => ({
      ...prev,
      seedHash: receipt.serverSeedHash.slice(0, 12),
      clientSeed: receipt.clientSeed.slice(0, 12),
      nonce: receipt.nonce,
    }))
    playSound('tick')
  }, [
    assetId,
    direction,
    feedMode,
    houseEdge,
    leverage,
    margin,
    placeStake,
    showBanner,
    stopLossPct,
    takeProfitPct,
  ])

  const closeSinglePosition = useCallback(
    (posId: string) => {
      const target = positionsRef.current.find((p) => p.id === posId)
      if (!target) return
      settlePosition(target, priceRef.current, 'closed')
    },
    [settlePosition],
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
          'Close your open Practice GC positions before switching asset feeds.',
        )
        return
      }
      playSound('click')
      setAssetId(nextAsset)
    },
    [assetId, showBanner],
  )

  const handleFeedModeSwitch = useCallback(
    (nextMode: FeedMode) => {
      if (nextMode === feedMode) return
      if (positionsRef.current.length > 0) {
        playSound('click')
        showBanner(
          'info',
          'POSITIONS ACTIVE',
          'Close open Practice GC positions before switching Live vs Sim mode.',
        )
        return
      }
      playSound('click')
      setFeedMode(nextMode)
    },
    [feedMode, showBanner],
  )

  const safeMargin = round2(Math.min(Math.max(1, margin), Math.max(1, balance)))
  const canOpenMore =
    positions.length < MAX_OPEN_POSITIONS && safeMargin >= 1 && safeMargin <= balance
  const isLiveFeed = feedMode === 'live'
  const headerChangePct = isLiveFeed ? liveFeed.change24hPct : simChangePct

  const liveBadge = useMemo(() => {
    if (!isLiveFeed) {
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
        tone: 'border-[#00e701]/55 bg-[#00e701]/14 text-[#86efac]',
        dot: 'bg-[#00e701]',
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
  }, [isLiveFeed, liveFeed.status])

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={positions.length > 0}
      results={results}
      turboMode={turboMode}
    >
      <div className="mx-auto flex w-full max-w-[1380px] min-w-0 flex-col gap-3">
        {/* Top Live Market Mode Toggle + 6 Asset Tabs Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 shadow-inner">
          {/* LIVE REAL PRICE | SIM TURBO Switcher */}
          <div className="flex shrink-0 items-center gap-2">
            <div
              role="group"
              aria-label="Market price feed mode"
              className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5"
            >
              <button
                type="button"
                aria-pressed={isLiveFeed}
                onClick={() => handleFeedModeSwitch('live')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px] font-black uppercase tracking-wide transition ${
                  isLiveFeed
                    ? 'bg-[#00e701]/20 text-[#86efac] shadow-[0_0_14px_rgba(0,231,1,0.2)]'
                    : 'text-[var(--text-muted)] hover:text-white'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                <span>LIVE REAL PRICE</span>
              </button>
              <button
                type="button"
                aria-pressed={!isLiveFeed}
                onClick={() => handleFeedModeSwitch('sim')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px] font-black uppercase tracking-wide transition ${
                  !isLiveFeed
                    ? 'bg-cyan-500/20 text-cyan-200 shadow-[0_0_14px_rgba(34,211,238,0.2)]'
                    : 'text-[var(--text-muted)] hover:text-white'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>SIM TURBO</span>
              </button>
            </div>

            <span
              title={
                isLiveFeed
                  ? `Active feed source: ${liveFeed.sourceLabel}`
                  : 'Deterministic SHA-256 practice turbo simulator'
              }
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${liveBadge.tone}`}
            >
              <span
                className={`h-2 w-2 rounded-full ${liveBadge.dot} ${
                  liveBadge.pulse && !reducedMotion ? 'animate-pulse' : ''
                }`}
              />
              <span>{liveBadge.label}</span>
            </span>
          </div>

          {/* 6 Live Market Asset Tabs */}
          <div
            role="tablist"
            aria-label="Live and simulated practice assets"
            className="no-scrollbar flex min-w-0 max-w-full flex-1 items-center gap-1.5 overflow-x-auto"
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
                  className={`flex shrink-0 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
                    selected
                      ? 'border-[var(--accent-primary)]/70 bg-[var(--bg-surface)] text-white shadow-[0_0_16px_rgba(0,231,1,0.16)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 text-[var(--text-secondary)] hover:border-[var(--text-muted)] hover:text-white'
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: item.accentHex, boxShadow: `0 0 8px ${item.accentHex}` }}
                  />
                  <div className="leading-tight">
                    <div className="text-[11px] font-black tracking-tight">{item.shortLabel}</div>
                    <div className="text-[9px] font-semibold text-[var(--text-muted)]">
                      {isLiveFeed ? item.pairLabel : item.badge}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          <div className="hidden shrink-0 items-center gap-1.5 xl:flex">
            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
              <Activity className="h-3 w-3 text-[#00e701]" />
              Practice GC Only
            </span>
          </div>
        </div>

        {/* Main Split Layout: Stage-First Canvas (Right on Desktop) + Pro Trading Cockpit (Left on Desktop) */}
        <div className="grid min-w-0 gap-3.5 lg:grid-cols-[332px_minmax(0,1fr)] lg:items-start">
          {/* LEFT: Trading Cockpit (order-2 on mobile so live chart stays stage-first!) */}
          <section
            aria-label="Practice leverage trading cockpit"
            className="order-2 flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.4)] lg:order-1"
          >
            {/* Direction Toggle: LONG ▲ / SHORT ▼ */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-bold text-[var(--text-secondary)]">Position Direction</span>
                <span className="inline-flex items-center gap-1 font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  <Layers className="h-3 w-3 text-cyan-300" />
                  <span>
                    {positions.length}/{MAX_OPEN_POSITIONS} Open
                  </span>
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

            {/* Practice Margin (GC) + Adaptive Quick Chips */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <label htmlFor="leverage-margin-input" className="font-bold text-[var(--text-secondary)]">
                  Practice Margin (GC)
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

            {/* Auto Take-Profit (Emerald) + Auto Stop-Loss (Amber) */}
            <div className="space-y-2.5">
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
                    <Target className="h-3.5 w-3.5 text-[#00e701]" />
                    <span>Auto Take-Profit (TP)</span>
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
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                    <span>Auto Stop-Loss (SL)</span>
                  </span>
                  <span className="font-bold text-amber-300 tabular-nums">
                    {stopLossPct === null ? 'Off' : `-${stopLossPct}% ROI`}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {SL_PRESETS.map((preset) => {
                    const active = stopLossPct === preset
                    return (
                      <button
                        key={preset === null ? 'sl-off' : preset}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setStopLossPct(preset)
                        }}
                        className={`min-w-0 truncate rounded-lg border py-1.5 text-[10px] font-black tabular-nums transition ${
                          active
                            ? 'border-amber-400/80 bg-amber-500/20 text-amber-200'
                            : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-white'
                        }`}
                      >
                        {preset === null ? 'Off' : `-${preset}%`}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Next Position Order Summary Preview */}
            <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Practice Size</span>
                <span className="font-extrabold text-white tabular-nums">
                  {formatCompactCredits(previewLevels.notionalGc)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Est. Entry</span>
                <span className="font-mono font-bold text-cyan-300 tabular-nums">
                  {formatQuotePrice(livePrice, asset.decimals, isLiveFeed)}
                </span>
              </div>
              {previewLevels.tpPrice !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-[#86efac]">Take-Profit</span>
                  <span className="font-mono font-extrabold text-[#00e701] tabular-nums">
                    {formatQuotePrice(previewLevels.tpPrice, asset.decimals, isLiveFeed)}
                  </span>
                </div>
              )}
              {previewLevels.slPrice !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-amber-300">Stop-Loss</span>
                  <span className="font-mono font-extrabold text-amber-400 tabular-nums">
                    {formatQuotePrice(previewLevels.slPrice, asset.decimals, isLiveFeed)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[#fda4af]">
                  <ShieldAlert className="h-3 w-3" />
                  Est. Liquidation
                </span>
                <span className="font-mono font-extrabold text-[#f43f5e] tabular-nums">
                  {formatQuotePrice(previewLevels.liqPrice, asset.decimals, isLiveFeed)}{' '}
                  <span className="text-[10px] opacity-80">
                    ({previewLevels.liqMovePct.toFixed(2)}%)
                  </span>
                </span>
              </div>
            </div>

            {/* Primary Action Buttons: Open New Position (up to 3!) + Quick Close All when open */}
            <div className="space-y-2">
              <motion.button
                type="button"
                disabled={!canOpenMore}
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                onClick={openPosition}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black tracking-wide transition disabled:cursor-not-allowed disabled:opacity-45 ${
                  direction === 'LONG'
                    ? 'bg-gradient-to-b from-[#00e701] to-[#00c74d] text-[#041d08] shadow-[0_6px_24px_rgba(0,231,1,0.32)] hover:brightness-110'
                    : 'bg-gradient-to-b from-[#fb7185] to-[#e11d48] text-white shadow-[0_6px_24px_rgba(244,63,94,0.34)] hover:brightness-110'
                }`}
              >
                <Zap className="h-4 w-4 fill-current" />
                <span className="truncate">
                  {positions.length >= MAX_OPEN_POSITIONS
                    ? `MAX ${MAX_OPEN_POSITIONS} POSITIONS OPEN`
                    : `OPEN ${direction} ${leverage}× · ${formatCredits(safeMargin)}`}
                </span>
                {(!quickCloseOnSpace || positions.length === 0) && positions.length < MAX_OPEN_POSITIONS && (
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
                  {quickCloseOnSpace ? 'Open / Quick-Close' : 'Stack Up To 3×'}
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
                {oddsCfg.shortLabel} · {isLiveFeed ? 'Live Spread' : 'Practice Spread'}{' '}
                {(houseEdge * 100).toFixed(2)}%
              </span>
              <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
                {effectiveRtpPct.toFixed(1)}% RTP
              </span>
            </div>
          </section>

          {/* RIGHT: Live 60fps Canvas Price Arena + Multi-Position Strip + Closed Trade Tape */}
          <div className="order-1 flex min-w-0 flex-col gap-3 lg:order-2">
            {/* Price Ticker & Chart Display Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-2.5">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black tracking-tight text-white">
                    {isLiveFeed ? asset.pairLabel : `${asset.id}-SIM`}
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                    {isLiveFeed ? asset.displayName : 'Turbo Practice Index'}
                  </span>
                </div>
                <span
                  data-testid="leverage-live-price"
                  className="font-mono text-xl font-black tracking-tight text-white tabular-nums sm:text-2xl"
                >
                  {formatQuotePrice(livePrice, asset.decimals, isLiveFeed)}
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
                  <span className="ml-0.5 text-[9.5px] opacity-75">
                    {isLiveFeed ? '24h' : 'sim'}
                  </span>
                </span>
              </div>

              {/* Chart Mode Switcher */}
              <div className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5">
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

            {/* Multi-Position Active Trades Strip (Up to 3 Simultaneous Long/Short Positions!) */}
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
                        Active Positions ({positionSnapshots.length}/{MAX_OPEN_POSITIONS})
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
                  <div className="grid min-w-0 gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {positionSnapshots.map(({ pos, metrics }) => {
                      const inProfit = metrics.unrealizedPnl >= 0
                      const isLong = pos.direction === 'LONG'
                      const showPrefix = pos.feedMode === 'live'
                      return (
                        <div
                          key={pos.id}
                          className={`flex min-w-0 flex-col justify-between gap-2 rounded-xl border p-2.5 transition ${
                            inProfit
                              ? 'border-[#00e701]/45 bg-[#062013]/85'
                              : 'border-[#f43f5e]/45 bg-[#240912]/85'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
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

                            <button
                              type="button"
                              onClick={() => closeSinglePosition(pos.id)}
                              className="shrink-0 rounded-md bg-white px-2.5 py-1 text-[10px] font-black uppercase text-[#07111a] transition hover:brightness-95"
                            >
                              Close
                            </button>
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
                              <strong className="text-cyan-300">
                                {formatQuotePrice(pos.entryPrice, asset.decimals, showPrefix)}
                              </strong>
                            </span>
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
                                  metrics.safetyRatio < 0.35
                                    ? 'bg-[#f43f5e]'
                                    : metrics.safetyRatio < 0.65
                                      ? 'bg-amber-400'
                                      : 'bg-[#00e701]'
                                }`}
                                style={{ width: `${Math.round(metrics.safetyRatio * 100)}%` }}
                              />
                            </div>
                            <span className="font-mono text-[9.5px] font-bold text-slate-300 tabular-nums">
                              {metrics.distToLiqPct.toFixed(2)}% buf
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* 60fps Live HTML5 Canvas Chart Frame */}
            <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[#090e14] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_18px_40px_rgba(0,0,0,0.45)]">
              <div
                ref={canvasHostRef}
                className="relative h-[320px] w-full sm:h-[390px] lg:h-[430px]"
              >
                <canvas
                  ref={canvasRef}
                  aria-label={`${asset.pairLabel} live leverage candlestick chart`}
                  className="block h-full w-full"
                />
              </div>

              {/* Offline Fallback Subtle Corner Notice */}
              {isLiveFeed && liveFeed.status === 'sim-fallback' && (
                <div className="pointer-events-none absolute bottom-2 left-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-950/85 px-2.5 py-1 text-[10px] font-bold text-amber-200 backdrop-blur-sm">
                  <WifiOff className="h-3 w-3" />
                  <span>Network unavailable · running deterministic Practice Sim fallback</span>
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
            <div className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-[var(--text-secondary)]">
                  Recent Practice Trade Tape
                </span>
                <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 truncate font-mono text-[10px] font-semibold text-[var(--text-muted)]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#00e701]" />
                  <span className="truncate">
                    {isLiveFeed
                      ? `${liveFeed.sourceLabel} · ${asset.pairLabel} · Ticks #${liveFeed.tickCount} · Practice GC`
                      : `Seed ${streamMeta.seedHash}… · Nonce #${streamMeta.nonce} · Tick #${streamMeta.tick}`}
                  </span>
                </span>
              </div>

              <div
                aria-label="Recent closed leverage trades"
                className="no-scrollbar flex min-h-[34px] items-center gap-1.5 overflow-x-auto pb-0.5"
              >
                {tradeTape.length === 0 ? (
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    Open up to 3 simultaneous LONG or SHORT positions (press Space to trade) to record closed Practice GC trades.
                  </span>
                ) : (
                  tradeTape.map((entry) => {
                    const isWin = entry.pnl > 0
                    const isLiq = entry.reason === 'liquidated'
                    const isSl = entry.reason === 'sl'
                    return (
                      <span
                        key={entry.id}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold tabular-nums ${
                          isLiq
                            ? 'border-[#f43f5e]/55 bg-[#f43f5e]/15 text-[#fda4af]'
                            : isSl
                              ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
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
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="leverage-arena"
        gameTitle="1000× Leverage Arena"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default LeverageArenaGame
