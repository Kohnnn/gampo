import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  Flame,
  LineChart,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { getFairnessState, nextRoll, verifyRoll } from '../../core/rng'
import { bgmEngine, playSound } from '../../core/audio'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'

const GAME_SLUG = 'leverage-arena' as GameSlug
const BASE_RTP_PCT = 96.5
const MAX_CANDLES = 56
const TICKS_PER_CANDLE = 6

type MarketId = 'BTC-SIM' | 'ETH-SIM' | 'SOL-SIM' | 'GOLD-SIM'
type TradeDirection = 'LONG' | 'SHORT'
type ChartDisplayMode = 'hybrid' | 'candles' | 'line'

interface MarketSpec {
  id: MarketId
  name: string
  badge: string
  basePrice: number
  tickVol: number
  decimals: number
  accentHex: string
  glowRgba: string
}

interface Candle {
  open: number
  high: number
  low: number
  close: number
  tickIndex: number
}

interface ActivePosition {
  id: string
  market: MarketId
  direction: TradeDirection
  margin: number
  leverage: number
  entryPrice: number
  liquidationPrice: number
  takeProfitPct: number | null
  takeProfitPrice: number | null
  houseEdge: number
  openedAt: number
  openedTick: number
  receipt: FairnessReceipt
}

interface ClosedTradeEntry {
  id: string
  market: MarketId
  direction: TradeDirection
  leverage: number
  margin: number
  entryPrice: number
  exitPrice: number
  payout: number
  pnl: number
  effectiveMultiplier: number
  roiPct: number
  reason: 'closed' | 'tp' | 'liquidated'
  nonce: number
  createdAt: number
}

interface ShockwaveBurst {
  kind: 'liquidated' | 'cashout' | 'tp'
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

const MARKETS: readonly MarketSpec[] = [
  {
    id: 'BTC-SIM',
    name: 'Alpha Index Sim',
    badge: 'High Vol',
    basePrice: 96420,
    tickVol: 0.00044,
    decimals: 2,
    accentHex: '#f5a623',
    glowRgba: 'rgba(245, 166, 35, 0.25)',
  },
  {
    id: 'ETH-SIM',
    name: 'Beta Index Sim',
    badge: 'Swift Vol',
    basePrice: 3420,
    tickVol: 0.00052,
    decimals: 2,
    accentHex: '#38bdf8',
    glowRgba: 'rgba(56, 189, 248, 0.25)',
  },
  {
    id: 'SOL-SIM',
    name: 'Gamma Index Sim',
    badge: 'Turbo Vol',
    basePrice: 188.5,
    tickVol: 0.00066,
    decimals: 3,
    accentHex: '#00e701',
    glowRgba: 'rgba(0, 231, 1, 0.25)',
  },
  {
    id: 'GOLD-SIM',
    name: 'Bullion Index Sim',
    badge: 'Steady Vol',
    basePrice: 2740,
    tickVol: 0.0003,
    decimals: 2,
    accentHex: '#fde047',
    glowRgba: 'rgba(253, 224, 71, 0.24)',
  },
] as const

const MARKET_BY_ID: Record<MarketId, MarketSpec> = {
  'BTC-SIM': MARKETS[0],
  'ETH-SIM': MARKETS[1],
  'SOL-SIM': MARKETS[2],
  'GOLD-SIM': MARKETS[3],
}

const LEVERAGE_STOPS = [10, 25, 50, 100, 250, 500, 1000] as const
type LeverageStop = (typeof LEVERAGE_STOPS)[number]

const TP_PRESETS: readonly (number | null)[] = [null, 50, 100, 300, 1000]

function formatIndexPrice(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return '0.00'
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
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
 * from `src/core/rng.ts`. Produces realistic candle wicks, volatility clusters,
 * and gentle mean-reversion around the synthetic index anchor.
 */
function deterministicTickStep(
  streamSeed: string,
  market: MarketSpec,
  tickIndex: number,
  prevPrice: number,
  prevMomentum: number,
): { nextPrice: number; nextMomentum: number; wickUp: number; wickDown: number } {
  const u1 = Math.max(1e-7, verifyRoll(streamSeed, market.id, tickIndex, 'lev:u1'))
  const u2 = verifyRoll(streamSeed, market.id, tickIndex, 'lev:u2')
  const u3 = verifyRoll(streamSeed, market.id, tickIndex, 'lev:u3')

  // Box-Muller normal variate from two deterministic SHA-256 uniform rolls
  const gaussian = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  const clampedZ = Math.max(-3.3, Math.min(3.3, gaussian))

  // Volatility cluster burst on ~8% of ticks for exhilarating wick action
  const burstMultiplier = u3 > 0.92 ? 1.85 : u3 < 0.08 ? 0.62 : 1.0

  // Gentle mean reversion keeps the synthetic practice index anchored sensibly
  const deviation = (prevPrice - market.basePrice) / market.basePrice
  const meanReversion = -deviation * 0.008

  // Subtle short-term momentum persistence
  const nextMomentum = prevMomentum * 0.42 + clampedZ * market.tickVol * 0.24
  const pctChange = clampedZ * market.tickVol * burstMultiplier + nextMomentum + meanReversion

  const minFloor = market.basePrice * 0.45
  const maxCeil = market.basePrice * 1.95
  const nextPrice = Math.min(maxCeil, Math.max(minFloor, prevPrice * (1 + pctChange)))

  const wickSpread = Math.abs(clampedZ) * market.tickVol * 0.42 * prevPrice
  const wickUp = Math.max(prevPrice, nextPrice) + wickSpread * (0.3 + u2 * 0.7)
  const wickDown = Math.max(minFloor, Math.min(prevPrice, nextPrice) - wickSpread * (0.3 + (1 - u2) * 0.7))

  return { nextPrice, nextMomentum, wickUp, wickDown }
}

function buildInitialHistory(
  streamSeed: string,
  market: MarketSpec,
): { candles: Candle[]; price: number; momentum: number; tickIndex: number; subTick: number } {
  const candles: Candle[] = []
  let price = market.basePrice
  let momentum = 0
  let tickIndex = 0

  for (let c = 0; c < 44; c += 1) {
    const open = price
    let high = price
    let low = price
    for (let s = 0; s < TICKS_PER_CANDLE; s += 1) {
      tickIndex += 1
      const step = deterministicTickStep(streamSeed, market, tickIndex, price, momentum)
      price = step.nextPrice
      momentum = step.nextMomentum
      if (step.wickUp > high) high = step.wickUp
      if (step.wickDown < low) low = step.wickDown
    }
    candles.push({ open, high, low, close: price, tickIndex })
  }

  return { candles, price, momentum, tickIndex, subTick: 0 }
}

function computePositionMetrics(position: ActivePosition, livePrice: number) {
  const rawMovePct =
    position.direction === 'LONG'
      ? (livePrice - position.entryPrice) / position.entryPrice
      : (position.entryPrice - livePrice) / position.entryPrice

  const effectiveMultiplier = Math.max(0, 1 + rawMovePct * position.leverage - position.houseEdge)
  const currentReturn = round2(position.margin * effectiveMultiplier)
  const unrealizedPnl = round2(currentReturn - position.margin)
  const roiPct = round2((effectiveMultiplier - 1) * 100)

  const distToLiqPct =
    position.direction === 'LONG'
      ? ((livePrice - position.liquidationPrice) / livePrice) * 100
      : ((position.liquidationPrice - livePrice) / livePrice) * 100

  const initialLiqGapPct =
    (Math.abs(position.entryPrice - position.liquidationPrice) / position.entryPrice) * 100

  const safetyRatio = initialLiqGapPct > 0 ? Math.max(0, Math.min(1, distToLiqPct / initialLiqGapPct)) : 0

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
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)
  const houseEdge = useMemo(
    () => Math.max(0.004, Number((1 - effectiveRtpPct / 100).toFixed(4))),
    [effectiveRtpPct],
  )

  const [marketId, setMarketId] = useState<MarketId>('BTC-SIM')
  const [direction, setDirection] = useState<TradeDirection>('LONG')
  const [margin, setMargin] = useState<number>(25)
  const [leverageIndex, setLeverageIndex] = useState<number>(4) // default 250x
  const [takeProfitPct, setTakeProfitPct] = useState<number | null>(100)
  const [chartMode, setChartMode] = useState<ChartDisplayMode>('hybrid')

  const [position, setPosition] = useState<ActivePosition | null>(null)
  const [livePrice, setLivePrice] = useState<number>(MARKETS[0].basePrice)
  const [sessionChangePct, setSessionChangePct] = useState<number>(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [tradeTape, setTradeTape] = useState<ClosedTradeEntry[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [statusBanner, setStatusBanner] = useState<{
    id: number
    kind: 'liquidated' | 'cashout' | 'tp' | 'info'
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

  const market = MARKET_BY_ID[marketId]
  const leverage: LeverageStop = LEVERAGE_STOPS[leverageIndex] ?? 100
  const quickMargins = useMemo(() => getAdaptiveQuickMargins(balance), [balance])

  // Refs for 60fps canvas rendering without unnecessary React re-renders
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamSeedRef = useRef<string>('')
  const candlesRef = useRef<Candle[]>([])
  const priceRef = useRef<number>(MARKETS[0].basePrice)
  const displayPriceRef = useRef<number>(MARKETS[0].basePrice)
  const anchorPriceRef = useRef<number>(MARKETS[0].basePrice)
  const momentumRef = useRef<number>(0)
  const tickIndexRef = useRef<number>(0)
  const subTickRef = useRef<number>(0)
  const yBoundsRef = useRef<{ min: number; max: number } | null>(null)
  const positionRef = useRef<ActivePosition | null>(null)
  const burstRef = useRef<ShockwaveBurst | null>(null)
  const bannerTimerRef = useRef<number | null>(null)
  const bonusBgmRef = useRef<boolean>(false)

  positionRef.current = position

  const showBanner = useCallback(
    (kind: 'liquidated' | 'cashout' | 'tp' | 'info', text: string, detail: string) => {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current)
      }
      setStatusBanner({ id: Date.now(), kind, text, detail })
      bannerTimerRef.current = window.setTimeout(() => {
        setStatusBanner(null)
        bannerTimerRef.current = null
      }, turboMode ? 1600 : 3200)
    },
    [turboMode],
  )

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current)
      }
    }
  }, [])

  // Initialize deterministic market history whenever symbol changes (only allowed while flat)
  useEffect(() => {
    const spec = MARKET_BY_ID[marketId]
    const receipt = nextRoll(`leverage-arena:stream:${marketId}`)
    const seed = receipt.digest ?? `${receipt.serverSeedHash}:${receipt.clientSeed}:${receipt.nonce}`
    streamSeedRef.current = seed

    const init = buildInitialHistory(seed, spec)
    candlesRef.current = init.candles
    priceRef.current = init.price
    displayPriceRef.current = init.price
    anchorPriceRef.current = init.candles[0]?.open ?? spec.basePrice
    momentumRef.current = init.momentum
    tickIndexRef.current = init.tickIndex
    subTickRef.current = init.subTick
    yBoundsRef.current = null
    burstRef.current = null

    setLivePrice(init.price)
    setSessionChangePct(round2(((init.price - anchorPriceRef.current) / anchorPriceRef.current) * 100))
    setStreamMeta({
      seedHash: receipt.serverSeedHash.slice(0, 12),
      clientSeed: receipt.clientSeed.slice(0, 12),
      nonce: receipt.nonce,
      tick: init.tickIndex,
    })
  }, [marketId])

  const settlePosition = useCallback(
    (activePos: ActivePosition, exitPrice: number, reason: 'closed' | 'tp' | 'liquidated') => {
      if (!positionRef.current || positionRef.current.id !== activePos.id) return
      positionRef.current = null
      setPosition(null)

      const metrics = computePositionMetrics(activePos, exitPrice)
      const finalMult = reason === 'liquidated' ? 0 : metrics.effectiveMultiplier
      const payout = reason === 'liquidated' ? 0 : round2(activePos.margin * finalMult)
      const pnl = round2(payout - activePos.margin)
      const roiPct = reason === 'liquidated' ? -100 : round2((finalMult - 1) * 100)

      creditReturn(payout, GAME_SLUG, {
        market: activePos.market,
        direction: activePos.direction,
        leverage: activePos.leverage,
        entryPrice: activePos.entryPrice,
        exitPrice,
        reason,
        multiplier: finalMult,
        nonce: activePos.receipt.nonce,
      })

      const now = Date.now()
      const spec = MARKET_BY_ID[activePos.market]
      if (reason === 'liquidated') {
        playSound('explode')
        burstRef.current = {
          kind: 'liquidated',
          xRatio: 0.86,
          price: activePos.liquidationPrice,
          startedAt: performance.now(),
          label: 'LIQUIDATED',
          sublabel: `-${formatCredits(activePos.margin)}`,
        }
        showBanner(
          'liquidated',
          `LIQUIDATED · ${activePos.direction} ${activePos.leverage}×`,
          `Crossed ${formatIndexPrice(activePos.liquidationPrice, spec.decimals)} · -${formatCredits(activePos.margin)}`,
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
          kind: reason === 'tp' ? 'tp' : 'cashout',
          xRatio: 0.86,
          price: exitPrice,
          startedAt: performance.now(),
          label: reason === 'tp' ? `TP HIT · ${formatMultiplier(finalMult)}` : `CLOSED · ${formatMultiplier(finalMult)}`,
          sublabel: `${pnl >= 0 ? '+' : ''}${formatCredits(pnl)}`,
        }
        showBanner(
          reason === 'tp' ? 'tp' : 'cashout',
          reason === 'tp'
            ? `TAKE-PROFIT HIT · ${formatMultiplier(finalMult)}`
            : `POSITION CLOSED · ${formatMultiplier(finalMult)}`,
          `${pnl >= 0 ? '+' : ''}${formatCredits(pnl)} (${roiPct >= 0 ? '+' : ''}${roiPct.toFixed(1)}% ROI)`,
        )
      }

      const closedEntry: ClosedTradeEntry = {
        id: activePos.id,
        market: activePos.market,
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
      setTradeTape((prev) => [closedEntry, ...prev].slice(0, 14))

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
          market: activePos.market,
          direction: activePos.direction,
          leverage: activePos.leverage,
          reason,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 10))
    },
    [creditReturn, showBanner],
  )

  // Live deterministic tick generator
  useEffect(() => {
    const tickIntervalMs = turboMode ? 95 : reducedMotion ? 220 : 165
    const timer = window.setInterval(() => {
      const spec = MARKET_BY_ID[marketId]
      const seed = streamSeedRef.current
      if (!seed) return

      const nextTick = tickIndexRef.current + 1
      tickIndexRef.current = nextTick

      const step = deterministicTickStep(seed, spec, nextTick, priceRef.current, momentumRef.current)
      priceRef.current = step.nextPrice
      momentumRef.current = step.nextMomentum

      // Update or append candle
      const candles = candlesRef.current
      if (candles.length === 0 || subTickRef.current >= TICKS_PER_CANDLE) {
        subTickRef.current = 1
        const openPrice = candles.length > 0 ? candles[candles.length - 1].close : step.nextPrice
        candles.push({
          open: openPrice,
          high: Math.max(openPrice, step.wickUp),
          low: Math.min(openPrice, step.wickDown),
          close: step.nextPrice,
          tickIndex: nextTick,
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
        currentCandle.tickIndex = nextTick
      }

      setLivePrice(step.nextPrice)
      if (anchorPriceRef.current > 0) {
        setSessionChangePct(
          round2(((step.nextPrice - anchorPriceRef.current) / anchorPriceRef.current) * 100),
        )
      }
      setStreamMeta((prev) => ({ ...prev, tick: nextTick }))

      // Check active position liquidation & auto take-profit triggers
      const activePos = positionRef.current
      if (activePos && activePos.market === marketId) {
        const hitLiq =
          activePos.direction === 'LONG'
            ? step.nextPrice <= activePos.liquidationPrice
            : step.nextPrice >= activePos.liquidationPrice

        if (hitLiq) {
          settlePosition(activePos, activePos.liquidationPrice, 'liquidated')
          return
        }

        if (activePos.takeProfitPrice !== null) {
          const hitTp =
            activePos.direction === 'LONG'
              ? step.nextPrice >= activePos.takeProfitPrice
              : step.nextPrice <= activePos.takeProfitPrice

          if (hitTp) {
            settlePosition(activePos, step.nextPrice, 'tp')
            return
          }
        }
      }
    }, tickIntervalMs)

    return () => window.clearInterval(timer)
  }, [marketId, reducedMotion, settlePosition, turboMode])

  // Escalate BGM tension while a high-leverage position is open
  useEffect(() => {
    const highTension = Boolean(position && position.leverage >= 100)
    if (highTension && !bonusBgmRef.current) {
      bonusBgmRef.current = true
      bgmEngine.setGameTheme('crash', 'bonus')
    } else if (!highTension && bonusBgmRef.current) {
      bonusBgmRef.current = false
      bgmEngine.setGameTheme('crash', 'idle')
    }
  }, [position])

  // 60fps HTML5 Canvas Live Candlestick + Price Spline + Entry/Liq/TP Renderer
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
      const spec = MARKET_BY_ID[marketId]
      const candles = candlesRef.current
      const targetPrice = priceRef.current
      // Smooth 60fps spring lerp on the visual price head
      const lerpFactor = reducedMotion ? 1 : 0.24
      displayPriceRef.current += (targetPrice - displayPriceRef.current) * lerpFactor
      const smoothPrice = displayPriceRef.current
      const activePos = positionRef.current

      // Clear background with deep obsidian gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, height)
      bgGrad.addColorStop(0, '#0a1017')
      bgGrad.addColorStop(0.55, '#0d141d')
      bgGrad.addColorStop(1, '#080c12')
      ctx.fillStyle = bgGrad
      ctx.fillRect(0, 0, width, height)

      // Live P&L ambient glow wash on chart edges
      if (activePos) {
        const liveMetrics = computePositionMetrics(activePos, smoothPrice)
        const isProfit = liveMetrics.unrealizedPnl >= 0
        const dangerBoost = !isProfit ? (1 - liveMetrics.safetyRatio) * 0.26 : 0
        const auraGrad = ctx.createRadialGradient(
          width * 0.5,
          isProfit ? 0 : height,
          10,
          width * 0.5,
          height * 0.5,
          width * 0.72,
        )
        if (isProfit) {
          auraGrad.addColorStop(0, 'rgba(0, 231, 1, 0.16)')
          auraGrad.addColorStop(1, 'rgba(0, 231, 1, 0)')
        } else {
          auraGrad.addColorStop(0, `rgba(244, 63, 94, ${0.14 + dangerBoost})`)
          auraGrad.addColorStop(1, 'rgba(244, 63, 94, 0)')
        }
        ctx.fillStyle = auraGrad
        ctx.fillRect(0, 0, width, height)
      }

      const axisWidth = width < 440 ? 64 : 78
      const padLeft = 12
      const padTop = 20
      const padBottom = 26
      const chartW = Math.max(120, width - padLeft - axisWidth)
      const chartH = Math.max(120, height - padTop - padBottom)

      // Compute Y-axis price bounds (zoom to recent candles on 250x+ positions so ENTRY/LIQ stay dramatic)
      let rawMin = smoothPrice
      let rawMax = smoothPrice
      const boundStart =
        activePos && activePos.leverage >= 250 ? Math.max(0, candles.length - 22) : 0
      for (let i = boundStart; i < candles.length; i += 1) {
        const c = candles[i]
        if (c.low < rawMin) rawMin = c.low
        if (c.high > rawMax) rawMax = c.high
      }
      if (activePos) {
        rawMin = Math.min(rawMin, activePos.entryPrice, activePos.liquidationPrice)
        rawMax = Math.max(rawMax, activePos.entryPrice, activePos.liquidationPrice)
        if (activePos.takeProfitPrice !== null) {
          // Include TP in view if within 3.2x current chart span so high-leverage lines stay crisp
          const span = Math.max(rawMax - rawMin, spec.basePrice * 0.001)
          if (Math.abs(activePos.takeProfitPrice - activePos.entryPrice) <= span * 2.8) {
            rawMin = Math.min(rawMin, activePos.takeProfitPrice)
            rawMax = Math.max(rawMax, activePos.takeProfitPrice)
          }
        }
      }

      const minSpan = Math.max(spec.basePrice * 0.0008, rawMax - rawMin)
      const targetMin = rawMin - minSpan * 0.14
      const targetMax = rawMax + minSpan * 0.14

      if (!yBoundsRef.current) {
        yBoundsRef.current = { min: targetMin, max: targetMax }
      } else {
        const smoothY = reducedMotion ? 1 : 0.16
        yBoundsRef.current.min += (targetMin - yBoundsRef.current.min) * smoothY
        yBoundsRef.current.max += (targetMax - yBoundsRef.current.max) * smoothY
      }

      const yMin = yBoundsRef.current.min
      const yMax = Math.max(yMin + 1e-6, yBoundsRef.current.max)
      const priceToY = (p: number) => padTop + (1 - (p - yMin) / (yMax - yMin)) * chartH

      // Horizontal & vertical subtle terminal grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)'
      ctx.lineWidth = 1
      const gridRows = 5
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace'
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
        ctx.fillText(formatIndexPrice(gp, spec.decimals), padLeft + chartW + 6, gy)
      }

      const gridCols = 6
      for (let c = 1; c < gridCols; c += 1) {
        const gx = padLeft + (chartW * c) / gridCols
        ctx.beginPath()
        ctx.moveTo(gx, padTop)
        ctx.lineTo(gx, padTop + chartH)
        ctx.stroke()
      }

      // Draw Crimson Danger Zone Band beyond Liquidation Line when position is open
      if (activePos) {
        const liqY = Math.max(padTop, Math.min(padTop + chartH, priceToY(activePos.liquidationPrice)))
        ctx.save()
        ctx.beginPath()
        if (activePos.direction === 'LONG') {
          ctx.rect(padLeft, liqY, chartW, Math.max(0, padTop + chartH - liqY))
        } else {
          ctx.rect(padLeft, padTop, chartW, Math.max(0, liqY - padTop))
        }
        ctx.fillStyle = 'rgba(244, 63, 94, 0.14)'
        ctx.fill()
        ctx.clip()

        // Diagonal crimson hazard stripes
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.22)'
        ctx.lineWidth = 1.2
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
        const slotWidth = Math.max(4, Math.min(13, (rightHeadX - padLeft) / Math.max(count, 24)))
        const startX = rightHeadX - (count - 1) * slotWidth
        const bodyWidth = Math.max(2.5, slotWidth * 0.62)

        const points: Array<{ x: number; y: number }> = []

        for (let i = 0; i < count; i += 1) {
          const c = candles[i]
          const isLast = i === count - 1
          const closeVal = isLast ? smoothPrice : c.close
          const highVal = isLast ? Math.max(c.high, smoothPrice) : c.high
          const lowVal = isLast ? Math.min(c.low, smoothPrice) : c.low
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

            // Wick
            ctx.strokeStyle = wickColor
            ctx.lineWidth = 1.25
            ctx.beginPath()
            ctx.moveTo(x, yHigh)
            ctx.lineTo(x, yLow)
            ctx.stroke()

            // Candle body
            const top = Math.min(yOpen, yClose)
            const bodyH = Math.max(1.8, Math.abs(yClose - yOpen))
            ctx.fillStyle = fillColor
            ctx.globalAlpha = chartMode === 'hybrid' ? 0.72 : 0.92
            ctx.fillRect(x - bodyWidth / 2, top, bodyWidth, bodyH)
            ctx.globalAlpha = 1
          }
        }

        // Neon Price Line (shown in hybrid & line modes)
        if (chartMode !== 'candles' && points.length > 1) {
          const lastPt = points[points.length - 1]
          const firstPt = points[0]
          const lineStroke = activePos
            ? computePositionMetrics(activePos, smoothPrice).unrealizedPnl >= 0
              ? '#00e701'
              : '#fb7185'
            : spec.accentHex

          if (chartMode === 'line') {
            const areaGrad = ctx.createLinearGradient(0, padTop, 0, padTop + chartH)
            areaGrad.addColorStop(0, activePos ? 'rgba(0, 231, 1, 0.22)' : spec.glowRgba)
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

          // Pulsing Live Price Head Beacon
          const pulse = reducedMotion ? 0.5 : (Math.sin(nowMs / 240) + 1) / 2
          ctx.beginPath()
          ctx.arc(lastPt.x, lastPt.y, 6 + pulse * 6, 0, Math.PI * 2)
          ctx.fillStyle = lineStroke === '#fb7185'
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

      // Helper to render glowing horizontal price levels (ENTRY, LIQ, TP)
      const drawLevelLine = (
        price: number,
        color: string,
        bgColor: string,
        labelText: string,
        dashed: boolean,
      ) => {
        const y = priceToY(price)
        if (y < padTop - 6 || y > padTop + chartH + 6) return
        const clampedY = Math.max(padTop + 8, Math.min(padTop + chartH - 8, y))

        ctx.save()
        ctx.strokeStyle = color
        ctx.lineWidth = dashed ? 1.6 : 1.9
        ctx.shadowColor = color
        ctx.shadowBlur = 8
        if (dashed) ctx.setLineDash([6, 4])
        ctx.beginPath()
        ctx.moveTo(padLeft, clampedY)
        ctx.lineTo(padLeft + chartW, clampedY)
        ctx.stroke()
        ctx.restore()

        // Left pill label
        ctx.font = '800 10px "Inter", system-ui, sans-serif'
        const labelW = ctx.measureText(labelText).width + 14
        const pillX = padLeft + 6
        const pillY = clampedY - 9
        ctx.fillStyle = bgColor
        ctx.strokeStyle = color
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(pillX, pillY, labelW, 18, 5)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(labelText, pillX + 7, clampedY + 0.5)

        // Right axis price tag
        const priceTag = formatIndexPrice(price, spec.decimals)
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.roundRect(padLeft + chartW + 3, clampedY - 9, axisWidth - 6, 18, 4)
        ctx.fill()
        ctx.fillStyle = '#061018'
        ctx.font = '800 9.5px "JetBrains Mono", ui-monospace, monospace'
        ctx.fillText(priceTag, padLeft + chartW + 6, clampedY + 0.5)
      }

      if (activePos) {
        drawLevelLine(
          activePos.entryPrice,
          '#22d3ee',
          'rgba(8, 51, 68, 0.92)',
          `ENTRY ${activePos.direction} ${activePos.leverage}×`,
          false,
        )
        drawLevelLine(
          activePos.liquidationPrice,
          '#f43f5e',
          'rgba(76, 5, 25, 0.94)',
          'LIQ DANGER ZONE',
          true,
        )
        if (activePos.takeProfitPrice !== null && activePos.takeProfitPct !== null) {
          drawLevelLine(
            activePos.takeProfitPrice,
            '#00e701',
            'rgba(5, 46, 22, 0.92)',
            `TP +${activePos.takeProfitPct}%`,
            true,
          )
        }
      }

      // Live Price Horizontal Dotted Guide + Axis Pill
      const liveY = Math.max(padTop + 10, Math.min(padTop + chartH - 10, priceToY(smoothPrice)))
      ctx.save()
      ctx.strokeStyle = 'rgba(244, 247, 251, 0.35)'
      ctx.lineWidth = 1
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(padLeft, liveY)
      ctx.lineTo(padLeft + chartW, liveY)
      ctx.stroke()
      ctx.restore()

      const liveTagColor = activePos
        ? computePositionMetrics(activePos, smoothPrice).unrealizedPnl >= 0
          ? '#00e701'
          : '#f43f5e'
        : '#f4f7fb'
      ctx.fillStyle = liveTagColor
      ctx.beginPath()
      ctx.roundRect(padLeft + chartW + 3, liveY - 10, axisWidth - 6, 20, 4)
      ctx.fill()
      ctx.fillStyle = '#070b10'
      ctx.font = '800 10px "JetBrains Mono", ui-monospace, monospace'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(formatIndexPrice(smoothPrice, spec.decimals), padLeft + chartW + 6, liveY + 0.5)

      // Shockwave Burst Animation (Liquidation crimson blast or Cashout/TP emerald rings)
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
          const primaryRgb = isLiq ? '244, 63, 94' : '0, 231, 1'

          if (isLiq && p < 0.35) {
            ctx.fillStyle = `rgba(244, 63, 94, ${(1 - p / 0.35) * 0.28})`
            ctx.fillRect(0, 0, width, height)
          }

          // 3 Expanding Shockwave Rings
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

          // Deterministic radial sparks (pure indexed angular spread)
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

          // Center callout tag
          const fade = p > 0.72 ? (1 - p) / 0.28 : 1
          ctx.save()
          ctx.globalAlpha = Math.max(0, Math.min(1, fade))
          ctx.font = '900 13px "Inter", system-ui, sans-serif'
          ctx.textAlign = 'center'
          ctx.fillStyle = isLiq ? '#fda4af' : '#86efac'
          ctx.fillText(burst.label, Math.min(width - 110, Math.max(100, bx - 40)), by - 16 - p * 22)
          ctx.font = '800 11px "JetBrains Mono", ui-monospace, monospace'
          ctx.fillStyle = '#ffffff'
          ctx.fillText(burst.sublabel, Math.min(width - 110, Math.max(100, bx - 40)), by + 2 - p * 22)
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
  }, [chartMode, marketId, reducedMotion])

  // Preview levels when flat
  const previewLevels = useMemo(() => {
    const refPrice = livePrice
    const liqMove = (1 - houseEdge) / leverage
    const liqPrice =
      direction === 'LONG' ? refPrice * (1 - liqMove) : refPrice * (1 + liqMove)
    const tpPrice =
      takeProfitPct !== null
        ? direction === 'LONG'
          ? refPrice * (1 + (takeProfitPct / 100 + houseEdge) / leverage)
          : refPrice * (1 - (takeProfitPct / 100 + houseEdge) / leverage)
        : null
    const notionalGc = round2(margin * leverage)
    return { liqPrice, tpPrice, liqMovePct: round2(liqMove * 100), notionalGc }
  }, [direction, houseEdge, leverage, livePrice, margin, takeProfitPct])

  const liveMetrics = useMemo(
    () => (position ? computePositionMetrics(position, livePrice) : null),
    [livePrice, position],
  )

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
    if (positionRef.current) return
    const liveBalance = useWalletStore.getState().balance
    const safeMargin = round2(Math.min(liveBalance, Math.max(1, margin)))
    if (safeMargin <= 0 || safeMargin > liveBalance || !placeStake(safeMargin, GAME_SLUG)) {
      playSound('lose')
      showBanner('info', 'INSUFFICIENT PRACTICE CREDITS', 'Lower your practice margin or claim practice credits.')
      return
    }

    const receipt = nextRoll('leverage-arena')
    const entry = priceRef.current
    const liqMove = (1 - houseEdge) / leverage
    const liqPrice = direction === 'LONG' ? entry * (1 - liqMove) : entry * (1 + liqMove)
    const tpPrice =
      takeProfitPct !== null
        ? direction === 'LONG'
          ? entry * (1 + (takeProfitPct / 100 + houseEdge) / leverage)
          : entry * (1 - (takeProfitPct / 100 + houseEdge) / leverage)
        : null

    const nextPos: ActivePosition = {
      id: `lev-${Date.now()}-${receipt.nonce}`,
      market: marketId,
      direction,
      margin: safeMargin,
      leverage,
      entryPrice: entry,
      liquidationPrice: liqPrice,
      takeProfitPct,
      takeProfitPrice: tpPrice,
      houseEdge,
      openedAt: Date.now(),
      openedTick: tickIndexRef.current,
      receipt,
    }
    positionRef.current = nextPos
    setPosition(nextPos)
    setStreamMeta((prev) => ({
      ...prev,
      seedHash: receipt.serverSeedHash.slice(0, 12),
      clientSeed: receipt.clientSeed.slice(0, 12),
      nonce: receipt.nonce,
    }))
    playSound('tick')
  }, [direction, houseEdge, leverage, margin, marketId, placeStake, showBanner, takeProfitPct])

  const closePositionNow = useCallback(() => {
    const activePos = positionRef.current
    if (!activePos) return
    settlePosition(activePos, priceRef.current, 'closed')
  }, [settlePosition])

  const handleMarketSelect = useCallback((nextMarket: MarketId) => {
    if (positionRef.current) {
      playSound('click')
      showBanner('info', 'POSITION ACTIVE', 'Close your open practice position before switching index feeds.')
      return
    }
    playSound('click')
    setMarketId(nextMarket)
  }, [showBanner])

  const safeMargin = round2(Math.min(Math.max(1, margin), Math.max(1, balance)))
  const canOpen = !position && safeMargin >= 1 && safeMargin <= balance

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={Boolean(position)}
      results={results}
      turboMode={turboMode}
    >
      <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-3">
        {/* Top Synthetic Index Switcher Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 shadow-inner">
          <div
            role="tablist"
            aria-label="Synthetic practice price feeds"
            className="no-scrollbar flex min-w-0 max-w-full flex-1 items-center gap-1.5 overflow-x-auto"
          >
            {MARKETS.map((item) => {
              const selected = item.id === marketId
              const lockedByPos = Boolean(position && !selected)
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  disabled={lockedByPos}
                  onClick={() => handleMarketSelect(item.id)}
                  className={`flex shrink-0 items-center gap-2 rounded-xl border px-3 py-1.5 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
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
                    <div className="text-xs font-black tracking-tight">{item.id}</div>
                    <div className="text-[9.5px] font-semibold text-[var(--text-muted)]">
                      {item.badge}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/35 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-cyan-200">
              <Activity className="h-3 w-3" />
              Practice Sim · GC Only
            </span>
          </div>
        </div>

        {/* Main Split Layout: Stage-First Canvas (Right on Desktop) + Pro Trading Cockpit (Left on Desktop) */}
        <div className="grid min-w-0 gap-3.5 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start">
          {/* LEFT: Trading Cockpit (order-2 on mobile so live chart stays stage-first!) */}
          <section
            aria-label="Practice leverage trading cockpit"
            className="order-2 flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.4)] lg:order-1"
          >
            {/* Direction Toggle: LONG ▲ / SHORT ▼ */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-bold text-[var(--text-secondary)]">Position Direction</span>
                <span className="font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  {market.id}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Trade direction">
                <button
                  type="button"
                  disabled={Boolean(position)}
                  aria-pressed={direction === 'LONG'}
                  onClick={() => {
                    playSound('click')
                    setDirection('LONG')
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-black tracking-wide transition disabled:opacity-55 ${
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
                  disabled={Boolean(position)}
                  aria-pressed={direction === 'SHORT'}
                  onClick={() => {
                    playSound('click')
                    setDirection('SHORT')
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-black tracking-wide transition disabled:opacity-55 ${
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

            {/* Practice Margin (GC) + Adaptive High-Roller Quick Chips */}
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
                    disabled={Boolean(position)}
                    onClick={() => {
                      playSound('chip')
                      changeMargin(balance)
                    }}
                    className="font-bold text-[var(--text-secondary)] hover:text-[var(--accent-primary)] disabled:opacity-40"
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
                  disabled={Boolean(position)}
                  value={margin}
                  onChange={(e) => changeMargin(Number(e.target.value))}
                  className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-55"
                />
                <span className="pr-2 text-[11px] font-black text-[var(--accent-gold)]">GC</span>
                <div className="flex border-l border-[var(--border)] bg-[var(--bg-panel)]">
                  <button
                    type="button"
                    disabled={Boolean(position)}
                    onClick={() => {
                      playSound('chip')
                      changeMargin(Math.max(1, round2(safeMargin / 2)))
                    }}
                    className="px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-white disabled:opacity-40"
                  >
                    ½
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(position)}
                    onClick={() => {
                      playSound('chip')
                      changeMargin(round2(safeMargin * 2))
                    }}
                    className="border-l border-[var(--border)] px-2.5 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-white disabled:opacity-40"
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
                      disabled={Boolean(position) || chip.amount > balance}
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
                  <Flame className={`h-3.5 w-3.5 ${leverage >= 500 ? 'text-[#f43f5e]' : 'text-[var(--accent-gold)]'}`} />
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
                disabled={Boolean(position)}
                value={leverageIndex}
                onChange={(e) => {
                  playSound('click')
                  setLeverageIndex(Number(e.target.value))
                }}
                className="w-full accent-[#00e701] disabled:opacity-50"
              />

              <div className="mt-2 grid grid-cols-7 gap-1">
                {LEVERAGE_STOPS.map((stop, idx) => {
                  const active = idx === leverageIndex
                  return (
                    <button
                      key={stop}
                      type="button"
                      disabled={Boolean(position)}
                      onClick={() => {
                        playSound('click')
                        setLeverageIndex(idx)
                      }}
                      className={`min-w-0 truncate rounded-md border px-0.5 py-1 text-[9.5px] font-black tabular-nums transition disabled:opacity-45 ${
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

            {/* Optional Auto Take-Profit Presets */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
                  <Target className="h-3.5 w-3.5 text-[#00e701]" />
                  <span>Auto Take-Profit</span>
                </span>
                <span className="font-bold text-[var(--text-muted)] tabular-nums">
                  {takeProfitPct === null ? 'Manual Close' : `+${takeProfitPct}% ROI`}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {TP_PRESETS.map((preset) => {
                  const active = takeProfitPct === preset
                  return (
                    <button
                      key={preset === null ? 'off' : preset}
                      type="button"
                      disabled={Boolean(position)}
                      onClick={() => {
                        playSound('click')
                        setTakeProfitPct(preset)
                      }}
                      className={`rounded-lg border py-1.5 text-[10px] font-black tabular-nums transition disabled:opacity-45 ${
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

            {/* Exact Position Order Summary Preview */}
            <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Practice Size</span>
                <span className="font-extrabold text-white tabular-nums">
                  {formatCompactCredits(position ? round2(position.margin * position.leverage) : previewLevels.notionalGc)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">
                  {position ? 'Locked Entry' : 'Est. Entry'}
                </span>
                <span className="font-mono font-bold text-cyan-300 tabular-nums">
                  {formatIndexPrice(position ? position.entryPrice : livePrice, market.decimals)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[#fda4af]">
                  <ShieldAlert className="h-3 w-3" />
                  Est. Liquidation
                </span>
                <span className="font-mono font-extrabold text-[#f43f5e] tabular-nums">
                  {formatIndexPrice(
                    position ? position.liquidationPrice : previewLevels.liqPrice,
                    market.decimals,
                  )}{' '}
                  <span className="text-[10px] opacity-80">
                    ({previewLevels.liqMovePct.toFixed(2)}%)
                  </span>
                </span>
              </div>
              {(position ? position.takeProfitPrice : previewLevels.tpPrice) !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-[#86efac]">Auto Take-Profit</span>
                  <span className="font-mono font-extrabold text-[#00e701] tabular-nums">
                    {formatIndexPrice(
                      (position ? position.takeProfitPrice : previewLevels.tpPrice) ?? livePrice,
                      market.decimals,
                    )}
                  </span>
                </div>
              )}
            </div>

            {/* Primary Action Button: Open Position or Close Position */}
            {position && liveMetrics ? (
              <motion.button
                type="button"
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                onClick={closePositionNow}
                className={`flex w-full flex-col items-center justify-center rounded-xl px-4 py-3 text-center transition ${
                  liveMetrics.unrealizedPnl >= 0
                    ? 'bg-gradient-to-b from-[#00e701] to-[#00b843] text-[#041d08] shadow-[0_6px_26px_rgba(0,231,1,0.38)] hover:brightness-110'
                    : 'bg-gradient-to-b from-[#f59e0b] to-[#d97706] text-[#1a0d00] shadow-[0_6px_24px_rgba(245,158,11,0.34)] hover:brightness-110'
                }`}
              >
                <span className="text-sm font-black uppercase tracking-wide">
                  CLOSE POSITION · {formatMultiplier(liveMetrics.effectiveMultiplier)}
                </span>
                <span className="mt-0.5 text-[11px] font-extrabold tabular-nums opacity-90">
                  Collect {formatCredits(liveMetrics.currentReturn)} (
                  {liveMetrics.unrealizedPnl >= 0 ? '+' : ''}
                  {formatCredits(liveMetrics.unrealizedPnl)})
                </span>
              </motion.button>
            ) : (
              <motion.button
                type="button"
                disabled={!canOpen}
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                onClick={openPosition}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black tracking-wide transition disabled:cursor-not-allowed disabled:opacity-45 ${
                  direction === 'LONG'
                    ? 'bg-gradient-to-b from-[#00e701] to-[#00c74d] text-[#041d08] shadow-[0_6px_24px_rgba(0,231,1,0.32)] hover:brightness-110'
                    : 'bg-gradient-to-b from-[#fb7185] to-[#e11d48] text-white shadow-[0_6px_24px_rgba(244,63,94,0.34)] hover:brightness-110'
                }`}
              >
                <Zap className="h-4 w-4 fill-current" />
                <span>
                  OPEN {direction} {leverage}× · {formatCredits(safeMargin)}
                </span>
              </motion.button>
            )}

            {/* Odds Mode & Practice Disclaimer Pill */}
            <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
              <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
                {oddsCfg.shortLabel} Odds · Spread {(houseEdge * 100).toFixed(2)}%
              </span>
              <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
                {effectiveRtpPct.toFixed(1)}% RTP
              </span>
            </div>
          </section>

          {/* RIGHT: Live 60fps Canvas Price Arena + Position HUD + Closed Trade Tape */}
          <div className="order-1 flex min-w-0 flex-col gap-3 lg:order-2">
            {/* Price Ticker & Chart Display Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-2.5">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black tracking-tight text-white">{market.id}</span>
                  <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                    {market.name}
                  </span>
                </div>
                <span className="font-mono text-xl font-black tracking-tight text-white tabular-nums sm:text-2xl">
                  {formatIndexPrice(livePrice, market.decimals)}
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                    sessionChangePct >= 0
                      ? 'bg-[#00e701]/15 text-[#86efac]'
                      : 'bg-[#f43f5e]/18 text-[#fda4af]'
                  }`}
                >
                  {sessionChangePct >= 0 ? (
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowDownRight className="h-3.5 w-3.5" />
                  )}
                  {sessionChangePct >= 0 ? '+' : ''}
                  {sessionChangePct.toFixed(2)}%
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

            {/* Active Live Position P&L Telemetry Banner */}
            <AnimatePresence>
              {position && liveMetrics && (
                <motion.div
                  key={position.id}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition-shadow ${
                    liveMetrics.unrealizedPnl >= 0
                      ? 'border-[#00e701]/65 bg-[#062214]/92 shadow-[0_0_28px_rgba(0,231,1,0.22)]'
                      : 'border-[#f43f5e]/65 bg-[#260912]/92 shadow-[0_0_28px_rgba(244,63,94,0.26)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                    <div>
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
                        {position.direction} · {position.leverage}×
                      </div>
                      <div className="text-xs font-bold text-cyan-300 tabular-nums">
                        Margin {formatCredits(position.margin)}
                      </div>
                    </div>

                    <div className="h-7 w-px bg-white/10" aria-hidden="true" />

                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                        Unrealized P&amp;L
                      </div>
                      <div
                        className={`text-lg font-black leading-tight tabular-nums ${
                          liveMetrics.unrealizedPnl >= 0 ? 'text-[#00e701]' : 'text-[#fb7185]'
                        }`}
                      >
                        {liveMetrics.unrealizedPnl >= 0 ? '+' : ''}
                        {formatCredits(liveMetrics.unrealizedPnl)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                        ROI · Mult
                      </div>
                      <div className="flex items-center gap-1.5 tabular-nums">
                        <span
                          className={`text-sm font-black ${
                            liveMetrics.roiPct >= 0 ? 'text-[#86efac]' : 'text-[#fda4af]'
                          }`}
                        >
                          {liveMetrics.roiPct >= 0 ? '+' : ''}
                          {liveMetrics.roiPct.toFixed(1)}%
                        </span>
                        <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-xs font-black text-white">
                          {formatMultiplier(liveMetrics.effectiveMultiplier)}
                        </span>
                      </div>
                    </div>

                    <div className="min-w-[110px]">
                      <div className="flex items-center justify-between text-[10px] font-bold text-slate-300 tabular-nums">
                        <span>Liq Buffer</span>
                        <span className={liveMetrics.safetyRatio < 0.35 ? 'text-[#fb7185]' : 'text-cyan-300'}>
                          {liveMetrics.distToLiqPct.toFixed(3)}%
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-black/50">
                        <div
                          className={`h-full rounded-full transition-all duration-150 ${
                            liveMetrics.safetyRatio < 0.35
                              ? 'bg-[#f43f5e]'
                              : liveMetrics.safetyRatio < 0.65
                                ? 'bg-amber-400'
                                : 'bg-[#00e701]'
                          }`}
                          style={{ width: `${Math.round(liveMetrics.safetyRatio * 100)}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={closePositionNow}
                    className="shrink-0 rounded-xl bg-white px-4 py-2 text-xs font-black uppercase tracking-wide text-[#07111a] shadow-lg transition hover:brightness-95"
                  >
                    Close Now
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* 60fps Live HTML5 Canvas Chart Frame */}
            <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[#090e14] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_18px_40px_rgba(0,0,0,0.45)]">
              <div
                ref={canvasHostRef}
                className="relative h-[320px] w-full sm:h-[385px] lg:h-[420px]"
              >
                <canvas
                  ref={canvasRef}
                  aria-label={`${market.id} synthetic live price candlestick chart`}
                  className="block h-full w-full"
                />
              </div>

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
                        : statusBanner.kind === 'tp' || statusBanner.kind === 'cashout'
                          ? 'border-[#00e701]/75 bg-[#062413]/92 text-[#dcfce7] shadow-[0_10px_30px_rgba(0,231,1,0.3)]'
                          : 'border-cyan-400/60 bg-[#082032]/92 text-cyan-100'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider">
                      {statusBanner.kind === 'liquidated' ? (
                        <ShieldAlert className="h-3.5 w-3.5 text-[#fb7185]" />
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

            {/* Closed Trade Tape + Provable Seed Verification Bar */}
            <div className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-[var(--text-secondary)]">
                  Recent Practice Trade Tape
                </span>
                <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 truncate font-mono text-[10px] font-semibold text-[var(--text-muted)]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#00e701]" />
                  <span className="truncate">
                    Seed {streamMeta.seedHash}… · Nonce #{streamMeta.nonce} · Tick #{streamMeta.tick}
                  </span>
                </span>
              </div>

              <div
                aria-label="Recent closed leverage trades"
                className="no-scrollbar flex min-h-[34px] items-center gap-1.5 overflow-x-auto pb-0.5"
              >
                {tradeTape.length === 0 ? (
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    Open a LONG or SHORT synthetic position to record your closed trade tape.
                  </span>
                ) : (
                  tradeTape.map((entry) => {
                    const isWin = entry.pnl > 0
                    const isLiq = entry.reason === 'liquidated'
                    return (
                      <span
                        key={entry.id}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold tabular-nums ${
                          isLiq
                            ? 'border-[#f43f5e]/55 bg-[#f43f5e]/15 text-[#fda4af]'
                            : isWin
                              ? 'border-[#00e701]/55 bg-[#00e701]/14 text-[#86efac]'
                              : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        <span>
                          {entry.direction} {entry.leverage}×
                        </span>
                        <span className="opacity-55">·</span>
                        <span>
                          {isLiq ? 'LIQ' : `${formatMultiplier(entry.effectiveMultiplier)}`}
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
