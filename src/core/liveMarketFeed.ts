import { useEffect, useRef, useState } from 'react'
import { nextFloat } from './rng'

export type LiveAssetId = 'BTC' | 'ETH' | 'SOL' | 'GOLD' | 'BNB' | 'DOGE'

export type EquityIndexAnchorId = 'GAMPO-100'

export type MarketFeedStatus = 'connecting' | 'live-ws' | 'live-rest' | 'sim-fallback'

export interface LiveAssetMeta {
  id: LiveAssetId
  binanceSymbol: string
  krakenPair: string
  coinbasePair: string
  pairLabel: string
  shortLabel: string
  displayName: string
  badge: string
  decimals: number
  fallbackBasePrice: number
  simTickVol: number
  accentHex: string
  glowRgba: string
}

export interface EquityIndexAnchorMeta {
  id: EquityIndexAnchorId
  pairLabel: string
  shortLabel: string
  displayName: string
  badge: string
  decimals: number
  fallbackBasePrice: number
  simTickVol: number
  betaToBtc: number
  accentHex: string
  glowRgba: string
}

export interface MarketCandle {
  open: number
  high: number
  low: number
  close: number
  time: number
  volume?: number
}

export interface LiveTickEvent {
  assetId: LiveAssetId
  price: number
  qty: number
  time: number
  isBuyerMaker: boolean
  source: 'binance-ws' | 'binance-rest' | 'kraken-rest' | 'coinbase-rest' | 'sim'
}

export interface LiveMarketFeedState {
  assetId: LiveAssetId
  price: number
  prevPrice: number
  change24hPct: number
  candles: MarketCandle[]
  status: MarketFeedStatus
  connectionStatus: MarketFeedStatus
  sourceLabel: string
  tickCount: number
  lastTickTs: number
}

export interface UseLiveMarketFeedOptions {
  /** Low-latency callback fired on every tick before React state throttling. */
  onTick?: (tick: LiveTickEvent) => void
}

/**
 * Unified Live Hybrid engine cadence & cliff-prevention safety bounds.
 * Shared across Leverage Arena, Stock Market Live, and Pulse Markets.
 */
export const HYBRID_TICK_INTERVAL_MS = 250
/** Hard per-tick step cap (0.12% per 250ms tick) guaranteeing zero vertical cliff candles. */
export const HYBRID_MAX_STEP_PCT = 0.0012
/** Elastic Ornstein-Uhlenbeck tether band (±0.45% around latest live spot anchor). */
export const HYBRID_TETHER_BAND_PCT = 0.0045

export interface HybridTickState {
  price: number
  momentum: number
  regimeBias: number
  regimeTicksLeft: number
  tickSeq: number
}

export interface HybridStepResult {
  nextPrice: number
  high: number
  low: number
  nextState: HybridTickState
  stepPct: number
  clampedToAnchor: boolean
}

export interface LiveHybridTickEvent {
  assetId: LiveAssetId
  price: number
  high: number
  low: number
  realAnchorPrice: number
  time: number
  isBuyerMaker: boolean
  source: LiveTickEvent['source']
  anchorStatus: MarketFeedStatus
  wasReanchored: boolean
}

export interface LiveHybridMarketFeedState extends LiveMarketFeedState {
  realAnchorPrice: number
  anchorReady: boolean
}

export interface UseLiveHybridMarketFeedOptions {
  /** Low-latency callback fired on every 250ms hybrid tick & seamless initial re-anchor. */
  onTick?: (tick: LiveHybridTickEvent) => void
  /**
   * Optional predicate controlling whether historical candles can smoothly rescale
   * when the first real exchange quote arrives (return false while positions/tickets are open).
   */
  canReanchor?: () => boolean
  /** Optional volatility scale override (defaults to 1.0). */
  volMultiplier?: number
}

export const LIVE_ASSETS: readonly LiveAssetMeta[] = [
  {
    id: 'BTC',
    binanceSymbol: 'BTCUSDT',
    krakenPair: 'XBTUSD',
    coinbasePair: 'BTC-USD',
    pairLabel: 'BTC/USDT',
    shortLabel: 'BTC',
    displayName: 'Bitcoin Live',
    badge: 'Flagship',
    decimals: 2,
    fallbackBasePrice: 88450,
    simTickVol: 0.00042,
    accentHex: '#f5a623',
    glowRgba: 'rgba(245, 166, 35, 0.25)',
  },
  {
    id: 'ETH',
    binanceSymbol: 'ETHUSDT',
    krakenPair: 'ETHUSD',
    coinbasePair: 'ETH-USD',
    pairLabel: 'ETH/USDT',
    shortLabel: 'ETH',
    displayName: 'Ethereum Live',
    badge: 'Smart L1',
    decimals: 2,
    fallbackBasePrice: 2980,
    simTickVol: 0.0005,
    accentHex: '#38bdf8',
    glowRgba: 'rgba(56, 189, 248, 0.25)',
  },
  {
    id: 'SOL',
    binanceSymbol: 'SOLUSDT',
    krakenPair: 'SOLUSD',
    coinbasePair: 'SOL-USD',
    pairLabel: 'SOL/USDT',
    shortLabel: 'SOL',
    displayName: 'Solana Live',
    badge: 'High Beta',
    decimals: 3,
    fallbackBasePrice: 172.5,
    simTickVol: 0.00064,
    accentHex: '#00e701',
    glowRgba: 'rgba(0, 231, 1, 0.25)',
  },
  {
    id: 'GOLD',
    binanceSymbol: 'PAXGUSDT',
    krakenPair: 'PAXGUSD',
    coinbasePair: 'PAXG-USD',
    pairLabel: 'GOLD/USD',
    shortLabel: 'GOLD (PAXG)',
    displayName: 'Spot Gold via PAXG',
    badge: 'Bullion',
    decimals: 2,
    fallbackBasePrice: 3040,
    simTickVol: 0.00028,
    accentHex: '#fde047',
    glowRgba: 'rgba(253, 224, 71, 0.24)',
  },
  {
    id: 'BNB',
    binanceSymbol: 'BNBUSDT',
    krakenPair: 'BNBUSD',
    coinbasePair: 'BNB-USD',
    pairLabel: 'BNB/USDT',
    shortLabel: 'BNB',
    displayName: 'BNB Live',
    badge: 'Exchange',
    decimals: 2,
    fallbackBasePrice: 628,
    simTickVol: 0.00046,
    accentHex: '#facc15',
    glowRgba: 'rgba(250, 204, 21, 0.24)',
  },
  {
    id: 'DOGE',
    binanceSymbol: 'DOGEUSDT',
    krakenPair: 'XDGUSD',
    coinbasePair: 'DOGE-USD',
    pairLabel: 'DOGE/USDT',
    shortLabel: 'DOGE',
    displayName: 'Dogecoin Live',
    badge: 'Turbo Vol',
    decimals: 5,
    fallbackBasePrice: 0.245,
    simTickVol: 0.00074,
    accentHex: '#fb923c',
    glowRgba: 'rgba(251, 146, 60, 0.24)',
  },
] as const

export const LIVE_ASSET_MAP: Record<LiveAssetId, LiveAssetMeta> = {
  BTC: LIVE_ASSETS[0],
  ETH: LIVE_ASSETS[1],
  SOL: LIVE_ASSETS[2],
  GOLD: LIVE_ASSETS[3],
  BNB: LIVE_ASSETS[4],
  DOGE: LIVE_ASSETS[5],
}

export const EQUITY_INDEX_ANCHORS: Record<EquityIndexAnchorId, EquityIndexAnchorMeta> = {
  'GAMPO-100': {
    id: 'GAMPO-100',
    pairLabel: 'GAMPO-100',
    shortLabel: 'GAMPO-100',
    displayName: 'GamPo 100 Equity Composite',
    badge: 'Index',
    decimals: 2,
    fallbackBasePrice: 5850,
    simTickVol: 0.00046,
    betaToBtc: 0.28,
    accentHex: '#38bdf8',
    glowRgba: 'rgba(56, 189, 248, 0.25)',
  },
}

const MAX_CANDLES = 60
const WS_CONNECT_TIMEOUT_MS = 4000
const REST_POLL_INTERVAL_MS = 2000
const SIM_FALLBACK_INTERVAL_MS = 380
const UI_COMMIT_MIN_MS = 80
const FETCH_TIMEOUT_MS = 3500

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function formatAssetPrice(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return '0.00'
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

export function createInitialHybridState(initialPrice: number, tickSeq = 0): HybridTickState {
  const safePrice = Number.isFinite(initialPrice) && initialPrice > 0 ? initialPrice : 100
  return {
    price: safePrice,
    momentum: 0,
    regimeBias: 0,
    regimeTicksLeft: 0,
    tickSeq,
  }
}

/**
 * Seamlessly scales an existing array of candles proportionally so the final candle
 * closes cleanly at `targetAnchorPrice` with zero sudden vertical cliff or spike.
 */
export function rescaleCandlesToAnchor(
  candles: readonly MarketCandle[],
  targetAnchorPrice: number,
): MarketCandle[] {
  if (!Number.isFinite(targetAnchorPrice) || targetAnchorPrice <= 0 || candles.length === 0) {
    return candles.map((c) => ({ ...c }))
  }
  const tailClose = candles[candles.length - 1]?.close
  if (!Number.isFinite(tailClose) || tailClose <= 0) {
    return candles.map((c) => ({ ...c }))
  }
  const ratio = targetAnchorPrice / tailClose
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return candles.map((c) => ({ ...c }))
  }
  return candles.map((c) => {
    const open = c.open * ratio
    const close = c.close * ratio
    const high = Math.max(open, close, c.high * ratio)
    const low = Math.min(open, close, c.low * ratio)
    return {
      ...c,
      open,
      high,
      low,
      close,
    }
  })
}

/**
 * Guards historical exchange klines against single-candle seam cliffs so consecutive
 * opens stitch cleanly to the prior close without distorting genuine price structure.
 */
export function sanitizeCandleContinuity(
  candles: readonly MarketCandle[],
  maxSeamGapPct = 0.004,
): MarketCandle[] {
  if (candles.length <= 1) return candles.map((c) => ({ ...c }))
  const out: MarketCandle[] = [{ ...candles[0] }]
  for (let i = 1; i < candles.length; i += 1) {
    const prev = out[i - 1]
    const cur = { ...candles[i] }
    const seamGap = Math.abs(cur.open - prev.close) / Math.max(prev.close, 1e-9)
    if (seamGap > maxSeamGapPct && seamGap < 0.15) {
      cur.open = prev.close
      cur.high = Math.max(cur.high, cur.open, cur.close)
      cur.low = Math.min(cur.low, cur.open, cur.close)
    }
    out.push(cur)
  }
  return out
}

/**
 * Generates deterministic trailing 1-minute candles ending cleanly at `anchorPrice`
 * using provably-fair `nextFloat` exclusively.
 */
export function buildFallbackCandles(
  assetId: LiveAssetId,
  anchorPrice?: number,
  count = 48,
): MarketCandle[] {
  const meta = LIVE_ASSET_MAP[assetId]
  const endPrice =
    Number.isFinite(anchorPrice) && (anchorPrice ?? 0) > 0
      ? (anchorPrice as number)
      : meta.fallbackBasePrice
  const nowMinute = Math.floor(Date.now() / 60_000) * 60_000
  const candles: MarketCandle[] = new Array(count)
  let close = endPrice

  for (let i = count - 1; i >= 0; i -= 1) {
    const u1 = Math.max(1e-6, nextFloat(`live-fallback:${assetId}:u1:${i}`))
    const u2 = nextFloat(`live-fallback:${assetId}:u2:${i}`)
    const u3 = nextFloat(`live-fallback:${assetId}:u3:${i}`)
    const z = clampNum(Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2), -2.4, 2.4)
    const stepMove = clampNum(z * meta.simTickVol * 2.1, -0.0028, 0.0028)
    const open = clampNum(close / (1 + stepMove), endPrice * 0.96, endPrice * 1.04)
    const spread = Math.abs(close - open) * (0.35 + u3 * 0.65) + close * meta.simTickVol * 0.85
    const high = Math.max(open, close) + spread * (0.35 + u2 * 0.65)
    const low = Math.max(endPrice * 0.5, Math.min(open, close) - spread * (0.35 + (1 - u2) * 0.65))
    candles[i] = {
      open,
      high,
      low,
      close,
      time: nowMinute - (count - 1 - i) * 60_000,
    }
    close = open
  }

  return candles
}

/**
 * Unified Cliff-Free Live Hybrid Micro-Tick Engine (250ms cadence).
 *
 * Combines Sim-Turbo-grade momentum bursts, crisp candle wicks, and sharp reversals
 * with Ornstein-Uhlenbeck elastic mean reversion toward the latest real live spot price:
 * - Hard per-tick step cap (`maxStepPct <= 0.12%` per 250ms tick) prevents vertical cliff candles.
 * - Realistic elastic tether band (`±0.45%` around `realAnchorPrice`) keeps price naturally
 *   orbiting live exchange spot without artificial flat clamping.
 * - Strictly deterministic via `nextFloat` (zero unseeded `Math.random`).
 */
export function stepLiveHybridTick(params: {
  state: HybridTickState
  realAnchorPrice: number
  assetId: LiveAssetId | EquityIndexAnchorId
  volMultiplier?: number
  seedScope?: string
  rngFn?: (scope: string) => number
}): HybridStepResult {
  const {
    state,
    realAnchorPrice,
    assetId,
    volMultiplier = 1,
    seedScope = 'hybrid-live',
    rngFn = nextFloat,
  } = params

  const baseMeta =
    assetId === 'GAMPO-100' ? EQUITY_INDEX_ANCHORS['GAMPO-100'] : LIVE_ASSET_MAP[assetId]
  const safeAnchor =
    Number.isFinite(realAnchorPrice) && realAnchorPrice > 0
      ? realAnchorPrice
      : baseMeta.fallbackBasePrice
  const safePrev =
    Number.isFinite(state.price) && state.price > 0 ? state.price : safeAnchor

  const nextSeq = state.tickSeq + 1
  const scope = `${seedScope}:${assetId}:${nextSeq}`

  const u1 = Math.max(1e-6, rngFn(`${scope}:u1`))
  const u2 = rngFn(`${scope}:u2`)
  const uBurst = rngFn(`${scope}:burst`)
  const uWick = rngFn(`${scope}:wick`)

  // Manage lively micro-regimes (trend bursts, sharp reversals, choppy sprints)
  let regimeBias = state.regimeBias
  let regimeTicksLeft = state.regimeTicksLeft - 1
  if (regimeTicksLeft <= 0) {
    const uRegDir = rngFn(`${scope}:reg-dir`)
    const uRegLen = rngFn(`${scope}:reg-len`)
    const uRegMode = rngFn(`${scope}:reg-mode`)
    const dirSign = uRegDir >= 0.5 ? 1 : -1
    const baseSigma = baseMeta.simTickVol * clampNum(volMultiplier, 0.4, 2.2)
    // 25% sharp reversal/sprint burst, 45% smooth trend drift, 30% balanced chop
    if (uRegMode > 0.75) {
      regimeBias = dirSign * baseSigma * 0.58
    } else if (uRegMode > 0.3) {
      regimeBias = dirSign * baseSigma * 0.28
    } else {
      regimeBias = 0
    }
    regimeTicksLeft = 4 + Math.floor(uRegLen * 9) // 1.0s – 3.25s per micro-regime
  }

  // Box-Muller Gaussian impulse + occasional Sim-Turbo momentum surges & crisp reversals
  const z = clampNum(Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2), -2.75, 2.75)
  const sigma = baseMeta.simTickVol * 0.78 * clampNum(volMultiplier, 0.4, 2.2)
  const burstFactor = uBurst > 0.89 ? 1.62 : uBurst < 0.1 ? 0.65 : 1.0

  const deviation = (safePrev - safeAnchor) / safeAnchor
  const absDev = Math.abs(deviation)

  // Flip regime bias smoothly back toward anchor when nearing tether rim
  if (absDev > HYBRID_TETHER_BAND_PCT * 0.72 && Math.sign(regimeBias) === Math.sign(deviation)) {
    regimeBias = -Math.sign(deviation) * Math.abs(regimeBias) * 0.85
  }

  let stepPct: number
  let nextMomentum: number
  let clampedToAnchor = false

  if (absDev > HYBRID_TETHER_BAND_PCT) {
    // Smooth capped catch-up when live spot anchor shifted beyond ±0.45%:
    // glides steadily back into the tether band at <= 0.12% per 250ms tick with subtle organic flutter.
    const pullDir = -Math.sign(deviation)
    const flutter = z * sigma * 0.28
    const rawCatchup = pullDir * HYBRID_MAX_STEP_PCT * 0.88 + flutter
    stepPct = clampNum(rawCatchup, -HYBRID_MAX_STEP_PCT, HYBRID_MAX_STEP_PCT)
    nextMomentum = state.momentum * 0.45 + stepPct * 0.18
    clampedToAnchor = true
  } else {
    // Ornstein-Uhlenbeck elastic mean reversion inside the ±0.45% band:
    // gentle in the sweet spot (±0.28%), firmer elastic cushion near the ±0.45% rim.
    const corePull = -deviation * 0.075
    const rimExcess = Math.max(0, absDev - HYBRID_TETHER_BAND_PCT * 0.64)
    const rimCushion = -Math.sign(deviation) * rimExcess * 0.36
    const reversalKick = uBurst > 0.94 ? -Math.sign(state.momentum || z || 1) * sigma * 0.95 : 0

    nextMomentum = clampNum(
      state.momentum * 0.42 + z * sigma * 0.26 + regimeBias * 0.32,
      -HYBRID_MAX_STEP_PCT * 0.55,
      HYBRID_MAX_STEP_PCT * 0.55,
    )

    const rawDelta =
      z * sigma * burstFactor + nextMomentum + regimeBias + corePull + rimCushion + reversalKick
    stepPct = clampNum(rawDelta, -HYBRID_MAX_STEP_PCT, HYBRID_MAX_STEP_PCT)
  }

  let nextPrice = safePrev * (1 + stepPct)

  // When already inside the ±0.45% tether band, enforce band gently without exceeding max step
  if (!clampedToAnchor) {
    const bandMin = safeAnchor * (1 - HYBRID_TETHER_BAND_PCT)
    const bandMax = safeAnchor * (1 + HYBRID_TETHER_BAND_PCT)
    if (nextPrice < bandMin) {
      nextPrice = bandMin
      nextMomentum = Math.abs(nextMomentum) * 0.45
      clampedToAnchor = true
    } else if (nextPrice > bandMax) {
      nextPrice = bandMax
      nextMomentum = -Math.abs(nextMomentum) * 0.45
      clampedToAnchor = true
    }
  }

  const effectiveStepPct = (nextPrice - safePrev) / safePrev

  // Crisp realistic intra-tick candle wicks (strictly bounded against outlier spikes)
  const bodyAbs = Math.abs(nextPrice - safePrev)
  const maxWickPad = safePrev * (HYBRID_MAX_STEP_PCT * 0.55)
  const wickBase = Math.min(maxWickPad, bodyAbs * (0.3 + uWick * 0.55) + safePrev * sigma * 0.36)
  const high = Math.max(safePrev, nextPrice) + wickBase * (0.35 + u2 * 0.65)
  const low = Math.max(
    safeAnchor * 0.5,
    Math.min(safePrev, nextPrice) - wickBase * (0.35 + (1 - u2) * 0.65),
  )

  return {
    nextPrice,
    high,
    low,
    nextState: {
      price: nextPrice,
      momentum: nextMomentum,
      regimeBias,
      regimeTicksLeft,
      tickSeq: nextSeq,
    },
    stepPct: effectiveStepPct,
    clampedToAnchor,
  }
}

function deterministicSimStep(
  assetId: LiveAssetId,
  prevPrice: number,
  anchorPrice: number,
  tickSeq: number,
  prevMomentum: number,
): { nextPrice: number; nextMomentum: number } {
  const step = stepLiveHybridTick({
    state: {
      price: prevPrice,
      momentum: prevMomentum,
      regimeBias: 0,
      regimeTicksLeft: 1,
      tickSeq,
    },
    realAnchorPrice: anchorPrice,
    assetId,
    seedScope: 'live-sim',
  })
  return { nextPrice: step.nextPrice, nextMomentum: step.nextState.momentum }
}

async function fetchJsonWithTimeout(url: string, parentSignal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController()
  const timeoutId = globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  const onParentAbort = () => controller.abort()
  parentSignal?.addEventListener('abort', onParentAbort, { once: true })

  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    return await res.json()
  } finally {
    globalThis.clearTimeout(timeoutId)
    parentSignal?.removeEventListener('abort', onParentAbort)
  }
}

interface InitialSnapshotResult {
  candles: MarketCandle[]
  price: number
  change24hPct: number
  open24hPrice: number
  sourceLabel: string
  restSource: 'binance-rest' | 'kraken-rest' | 'coinbase-rest'
}

const BINANCE_REST_BASES = [
  'https://api.binance.com',
  'https://data-api.binance.vision',
] as const

async function fetchBinanceKlinesAndTicker(
  meta: LiveAssetMeta,
  signal: AbortSignal,
): Promise<InitialSnapshotResult | null> {
  for (const base of BINANCE_REST_BASES) {
    if (signal.aborted) return null
    try {
      const klinesRaw = await fetchJsonWithTimeout(
        `${base}/api/v3/klines?symbol=${meta.binanceSymbol}&interval=1m&limit=${MAX_CANDLES}`,
        signal,
      )
      if (!Array.isArray(klinesRaw) || klinesRaw.length === 0) continue

      const candles: MarketCandle[] = []
      for (const row of klinesRaw) {
        if (!Array.isArray(row) || row.length < 6) continue
        const time = Number(row[0])
        const open = Number(row[1])
        const high = Number(row[2])
        const low = Number(row[3])
        const close = Number(row[4])
        const volume = Number(row[5])
        if (
          Number.isFinite(time) &&
          Number.isFinite(open) &&
          Number.isFinite(high) &&
          Number.isFinite(low) &&
          Number.isFinite(close) &&
          close > 0
        ) {
          candles.push({
            open,
            high,
            low,
            close,
            time,
            volume: Number.isFinite(volume) ? volume : undefined,
          })
        }
      }
      if (candles.length === 0) continue

      const sanitized = sanitizeCandleContinuity(candles)
      let latestPrice = sanitized[sanitized.length - 1].close
      let change24hPct =
        sanitized[0].open > 0
          ? ((latestPrice - sanitized[0].open) / sanitized[0].open) * 100
          : 0
      let open24hPrice = sanitized[0].open

      try {
        const tickerRaw = (await fetchJsonWithTimeout(
          `${base}/api/v3/ticker/24hr?symbol=${meta.binanceSymbol}`,
          signal,
        )) as { lastPrice?: string; priceChangePercent?: string; openPrice?: string } | null
        const lastNum = Number(tickerRaw?.lastPrice)
        const pctNum = Number(tickerRaw?.priceChangePercent)
        const openNum = Number(tickerRaw?.openPrice)
        if (Number.isFinite(lastNum) && lastNum > 0) {
          latestPrice = lastNum
          const tip = sanitized[sanitized.length - 1]
          const tipGap = Math.abs(lastNum - tip.close) / Math.max(tip.close, 1e-9)
          if (tipGap < 0.015) {
            tip.close = lastNum
            if (lastNum > tip.high) tip.high = lastNum
            if (lastNum < tip.low) tip.low = lastNum
          }
        }
        if (Number.isFinite(pctNum)) change24hPct = pctNum
        if (Number.isFinite(openNum) && openNum > 0) open24hPrice = openNum
      } catch {
        // 24h ticker enrichment is optional when klines already succeeded.
      }

      return {
        candles: sanitized,
        price: latestPrice,
        change24hPct,
        open24hPrice,
        sourceLabel: 'BINANCE REST',
        restSource: 'binance-rest',
      }
    } catch {
      // Try next Binance endpoint.
    }
  }
  return null
}

async function fetchKrakenTicker(
  meta: LiveAssetMeta,
  signal: AbortSignal,
): Promise<{ price: number; open24hPrice: number; change24hPct: number } | null> {
  if (signal.aborted) return null
  try {
    const raw = (await fetchJsonWithTimeout(
      `https://api.kraken.com/0/public/Ticker?pair=${meta.krakenPair}`,
      signal,
    )) as { error?: unknown[]; result?: Record<string, { c?: string[]; o?: string }> } | null
    if (!raw || !raw.result || (Array.isArray(raw.error) && raw.error.length > 0)) return null
    const entry = Object.values(raw.result)[0]
    const price = Number(entry?.c?.[0])
    if (!Number.isFinite(price) || price <= 0) return null
    const open24h = Number(entry?.o)
    const open24hPrice = Number.isFinite(open24h) && open24h > 0 ? open24h : price
    const change24hPct = open24hPrice > 0 ? ((price - open24hPrice) / open24hPrice) * 100 : 0
    return { price, open24hPrice, change24hPct }
  } catch {
    return null
  }
}

async function fetchCoinbaseSpot(
  meta: LiveAssetMeta,
  signal: AbortSignal,
): Promise<number | null> {
  if (signal.aborted) return null
  try {
    const raw = (await fetchJsonWithTimeout(
      `https://api.coinbase.com/v2/prices/${meta.coinbasePair}/spot`,
      signal,
    )) as { data?: { amount?: string } } | null
    const price = Number(raw?.data?.amount)
    return Number.isFinite(price) && price > 0 ? price : null
  } catch {
    return null
  }
}

async function fetchInitialSnapshot(
  meta: LiveAssetMeta,
  signal: AbortSignal,
): Promise<InitialSnapshotResult | null> {
  const binance = await fetchBinanceKlinesAndTicker(meta, signal)
  if (binance) return binance

  const kraken = await fetchKrakenTicker(meta, signal)
  if (kraken) {
    return {
      candles: buildFallbackCandles(meta.id, kraken.price, 48),
      price: kraken.price,
      change24hPct: kraken.change24hPct,
      open24hPrice: kraken.open24hPrice,
      sourceLabel: 'KRAKEN REST',
      restSource: 'kraken-rest',
    }
  }

  const coinbasePrice = await fetchCoinbaseSpot(meta, signal)
  if (coinbasePrice !== null) {
    return {
      candles: buildFallbackCandles(meta.id, coinbasePrice, 48),
      price: coinbasePrice,
      change24hPct: 0,
      open24hPrice: coinbasePrice,
      sourceLabel: 'COINBASE REST',
      restSource: 'coinbase-rest',
    }
  }

  return null
}

async function fetchLiveRestPrice(
  meta: LiveAssetMeta,
  signal: AbortSignal,
): Promise<{
  price: number
  source: 'binance-rest' | 'kraken-rest' | 'coinbase-rest'
  label: string
} | null> {
  for (const base of BINANCE_REST_BASES) {
    if (signal.aborted) return null
    try {
      const raw = (await fetchJsonWithTimeout(
        `${base}/api/v3/ticker/price?symbol=${meta.binanceSymbol}`,
        signal,
      )) as { price?: string } | null
      const price = Number(raw?.price)
      if (Number.isFinite(price) && price > 0) {
        return { price, source: 'binance-rest', label: 'BINANCE REST' }
      }
    } catch {
      // Try next fallback endpoint.
    }
  }

  const kraken = await fetchKrakenTicker(meta, signal)
  if (kraken) {
    return { price: kraken.price, source: 'kraken-rest', label: 'KRAKEN REST' }
  }

  const coinbase = await fetchCoinbaseSpot(meta, signal)
  if (coinbase !== null) {
    return { price: coinbase, source: 'coinbase-rest', label: 'COINBASE REST' }
  }

  return null
}

function createInitialFeedState(assetId: LiveAssetId, enabled: boolean): LiveMarketFeedState {
  const meta = LIVE_ASSET_MAP[assetId]
  const candles = buildFallbackCandles(assetId, meta.fallbackBasePrice, 48)
  const price = candles[candles.length - 1]?.close ?? meta.fallbackBasePrice
  const status: MarketFeedStatus = enabled ? 'connecting' : 'sim-fallback'
  return {
    assetId,
    price,
    prevPrice: price,
    change24hPct: 0,
    candles,
    status,
    connectionStatus: status,
    sourceLabel: enabled ? 'ANCHOR SYNC' : 'ELASTIC HYBRID',
    tickCount: 0,
    lastTickTs: Date.now(),
  }
}

function createInitialHybridFeedState(assetId: LiveAssetId): LiveHybridMarketFeedState {
  const base = createInitialFeedState(assetId, true)
  return {
    ...base,
    realAnchorPrice: base.price,
    anchorReady: false,
  }
}

/**
 * Unified Live Hybrid real-time market price hook (zero API keys).
 *
 * 1. Anchors live spot price continuously via Binance WS → Binance REST → Kraken REST → Coinbase REST.
 * 2. Runs a smooth, mathematically cliff-free 250ms Ornstein-Uhlenbeck micro-tick engine
 *    (`maxStepPct <= 0.12%`, `±0.45%` tether band) so charts are ALWAYS lively and never stall or cliff.
 * 3. Proportionally rescales provisional seed candles when the first real spot price arrives
 *    (deferred safely if positions/tickets are already open) for zero initial jump or spike.
 */
export function useLiveHybridMarketFeed(
  assetId: LiveAssetId,
  options?: UseLiveHybridMarketFeedOptions,
): LiveHybridMarketFeedState {
  const [state, setState] = useState<LiveHybridMarketFeedState>(() =>
    createInitialHybridFeedState(assetId),
  )

  const onTickRef = useRef(options?.onTick)
  onTickRef.current = options?.onTick

  const canReanchorRef = useRef(options?.canReanchor)
  canReanchorRef.current = options?.canReanchor

  const volMultiplierRef = useRef(options?.volMultiplier ?? 1)
  volMultiplierRef.current = options?.volMultiplier ?? 1

  useEffect(() => {
    const meta = LIVE_ASSET_MAP[assetId]
    const seedState = createInitialHybridFeedState(assetId)
    setState(seedState)

    let disposed = false
    const abortController = new AbortController()
    let activeWs: WebSocket | null = null
    let wsWatchdogTimer: ReturnType<typeof globalThis.setTimeout> | null = null
    let restPollTimer: ReturnType<typeof globalThis.setInterval> | null = null
    let hybridTimer: ReturnType<typeof globalThis.setInterval> | null = null
    let reconnectProbeTimer: ReturnType<typeof globalThis.setTimeout> | null = null
    let pendingCommitTimer: ReturnType<typeof globalThis.setTimeout> | null = null

    let candles: MarketCandle[] = seedState.candles.map((c) => ({ ...c }))
    let hasRealCandles = false
    let hasRealAnchor = false
    let currentPrice = seedState.price
    let prevPrice = seedState.prevPrice
    let realAnchorPrice = seedState.price
    let open24hPrice = seedState.price
    let change24hPct = 0
    let status: MarketFeedStatus = 'connecting'
    let sourceLabel = 'ANCHOR SYNC'
    let activeSource: LiveTickEvent['source'] = 'sim'
    let tickCount = 0
    let lastTickTs = Date.now()
    let lastCommitTs = 0
    let consecutiveRestFailures = 0

    let hybridState = createInitialHybridState(seedState.price, 0)
    let deferredRealAnchor: { price: number; source: LiveTickEvent['source'] } | null = null
    let deferredSnapshot: InitialSnapshotResult | null = null

    const canSafelyReanchor = (): boolean => {
      try {
        return canReanchorRef.current ? canReanchorRef.current() : true
      } catch {
        return true
      }
    }

    const commitState = (force = false) => {
      if (disposed) return
      const now = Date.now()
      const elapsed = now - lastCommitTs
      if (!force && elapsed < UI_COMMIT_MIN_MS) {
        if (pendingCommitTimer === null) {
          pendingCommitTimer = globalThis.setTimeout(() => {
            pendingCommitTimer = null
            commitState(true)
          }, UI_COMMIT_MIN_MS - elapsed)
        }
        return
      }
      if (pendingCommitTimer !== null) {
        globalThis.clearTimeout(pendingCommitTimer)
        pendingCommitTimer = null
      }
      lastCommitTs = now
      setState({
        assetId,
        price: currentPrice,
        prevPrice,
        realAnchorPrice,
        anchorReady: hasRealAnchor,
        change24hPct,
        candles: candles.slice(),
        status,
        connectionStatus: status,
        sourceLabel,
        tickCount,
        lastTickTs,
      })
    }

    const appendCandleTick = (price: number, high: number, low: number, time: number) => {
      const bucketTime = Math.floor(time / 60_000) * 60_000
      const tip = candles[candles.length - 1]
      if (!tip) {
        candles = [{ open: price, high, low, close: price, time: bucketTime }]
      } else if (bucketTime > tip.time) {
        const nextOpen = tip.close
        candles.push({
          open: nextOpen,
          high: Math.max(nextOpen, high, price),
          low: Math.min(nextOpen, low, price),
          close: price,
          time: bucketTime,
        })
        if (candles.length > MAX_CANDLES) {
          candles.shift()
        }
      } else {
        tip.close = price
        if (high > tip.high) tip.high = high
        if (low < tip.low) tip.low = low
      }
    }

    /**
     * Smoothly re-centers historical provisional candles proportionally around the first
     * real exchange price so there is ZERO vertical cliff candle on initial load.
     */
    const applyInitialRealReanchor = (
      targetPrice: number,
      source: LiveTickEvent['source'],
      snapshot?: InitialSnapshotResult,
    ) => {
      if (disposed || !Number.isFinite(targetPrice) || targetPrice <= 0) return
      const now = Date.now()
      hasRealAnchor = true
      realAnchorPrice = targetPrice
      activeSource = source
      deferredRealAnchor = null

      if (snapshot) {
        hasRealCandles = true
        candles = sanitizeCandleContinuity(snapshot.candles)
        open24hPrice = snapshot.open24hPrice
        change24hPct = snapshot.change24hPct
        deferredSnapshot = null
      } else {
        candles = rescaleCandlesToAnchor(candles, targetPrice)
        open24hPrice = targetPrice
        change24hPct = 0
      }

      prevPrice = targetPrice
      currentPrice = targetPrice
      hybridState = createInitialHybridState(targetPrice, hybridState.tickSeq)
      lastTickTs = now

      onTickRef.current?.({
        assetId,
        price: targetPrice,
        high: targetPrice,
        low: targetPrice,
        realAnchorPrice: targetPrice,
        time: now,
        isBuyerMaker: false,
        source,
        anchorStatus: status,
        wasReanchored: true,
      })
      commitState(true)
    }

    /**
     * Updates the live real-exchange anchor price.
     * NEVER slams `currentPrice` after initial re-anchor — the 250ms OU stepper glides smoothly.
     */
    const ingestRealAnchorQuote = (price: number, source: LiveTickEvent['source']) => {
      if (disposed || !Number.isFinite(price) || price <= 0) return

      if (!hasRealAnchor) {
        if (canSafelyReanchor()) {
          applyInitialRealReanchor(price, source)
        } else {
          deferredRealAnchor = { price, source }
        }
        return
      }

      // Reject absurd corrupted feed outliers (>25% single-frame jump vs established real anchor)
      if (realAnchorPrice > 0 && Math.abs(price - realAnchorPrice) / realAnchorPrice > 0.25) {
        return
      }

      realAnchorPrice = price
      activeSource = source
      if (open24hPrice > 0) {
        change24hPct = ((price - open24hPrice) / open24hPrice) * 100
      }
    }

    const ingestSnapshot = (snapshot: InitialSnapshotResult) => {
      if (disposed) return

      if (!hasRealAnchor) {
        if (status === 'connecting') {
          status = 'live-rest'
          sourceLabel = snapshot.sourceLabel
        }
        if (canSafelyReanchor()) {
          applyInitialRealReanchor(snapshot.price, snapshot.restSource, snapshot)
        } else {
          deferredSnapshot = snapshot
        }
        return
      }

      // Real WS anchor already arrived earlier: enrich 24h stats & seamlessly stitch real 1m history
      open24hPrice = snapshot.open24hPrice
      if (open24hPrice > 0) {
        change24hPct = ((realAnchorPrice - open24hPrice) / open24hPrice) * 100
      }

      if (!hasRealCandles && canSafelyReanchor()) {
        hasRealCandles = true
        const cleanHistory = sanitizeCandleContinuity(snapshot.candles)
        // Proportionally kiss the live hybrid price at the rightmost tip so ZERO visual jump occurs
        const gap = Math.abs(currentPrice - snapshot.price) / Math.max(snapshot.price, 1e-9)
        candles = gap <= 0.02 ? rescaleCandlesToAnchor(cleanHistory, currentPrice) : cleanHistory
        if (gap > 0.02) {
          currentPrice = snapshot.price
          prevPrice = snapshot.price
          realAnchorPrice = snapshot.price
          hybridState = createInitialHybridState(snapshot.price, hybridState.tickSeq)
        }
        commitState(true)
      }
    }

    const clearWatchdog = () => {
      if (wsWatchdogTimer !== null) {
        globalThis.clearTimeout(wsWatchdogTimer)
        wsWatchdogTimer = null
      }
    }

    const stopRestPolling = () => {
      if (restPollTimer !== null) {
        globalThis.clearInterval(restPollTimer)
        restPollTimer = null
      }
    }

    const closeSocket = () => {
      if (activeWs) {
        try {
          activeWs.onopen = null
          activeWs.onmessage = null
          activeWs.onerror = null
          activeWs.onclose = null
          activeWs.close()
        } catch {
          // Ignore already-closed WebSocket errors.
        }
        activeWs = null
      }
    }

    const markOfflineElasticFallback = () => {
      if (disposed) return
      stopRestPolling()
      status = 'sim-fallback'
      sourceLabel = 'ELASTIC ANCHOR'
      activeSource = 'sim'
      commitState(true)
    }

    const isWsLive = (): boolean => status === 'live-ws'

    const pollRestOnce = async () => {
      if (disposed || isWsLive()) return
      const res = await fetchLiveRestPrice(meta, abortController.signal)
      if (disposed || isWsLive()) return

      if (res) {
        consecutiveRestFailures = 0
        status = 'live-rest'
        sourceLabel = res.label
        ingestRealAnchorQuote(res.price, res.source)
        commitState(true)
      } else {
        consecutiveRestFailures += 1
        if (consecutiveRestFailures >= 2) {
          markOfflineElasticFallback()
        }
      }
    }

    const startRestFallback = () => {
      if (disposed || isWsLive() || restPollTimer !== null) return
      void pollRestOnce()
      restPollTimer = globalThis.setInterval(() => {
        void pollRestOnce()
      }, REST_POLL_INTERVAL_MS)
    }

    const wsUrls = [
      `wss://stream.binance.com:9443/ws/${meta.binanceSymbol.toLowerCase()}@aggTrade`,
      `wss://data-stream.binance.vision/ws/${meta.binanceSymbol.toLowerCase()}@aggTrade`,
    ]

    const connectWebSocket = (urlIndex = 0) => {
      if (disposed) return
      if (typeof WebSocket === 'undefined') {
        startRestFallback()
        return
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        markOfflineElasticFallback()
        return
      }
      if (urlIndex >= wsUrls.length) {
        startRestFallback()
        return
      }

      closeSocket()
      clearWatchdog()

      let opened = false
      const wsUrl = wsUrls[urlIndex]
      const attemptTimeoutMs =
        urlIndex === 0 && wsUrls.length > 1 ? 2200 : Math.max(1800, WS_CONNECT_TIMEOUT_MS - 2200)

      wsWatchdogTimer = globalThis.setTimeout(() => {
        if (disposed || opened) return
        closeSocket()
        if (urlIndex + 1 < wsUrls.length) {
          connectWebSocket(urlIndex + 1)
        } else {
          startRestFallback()
        }
      }, attemptTimeoutMs)

      try {
        const ws = new WebSocket(wsUrl)
        activeWs = ws

        ws.onopen = () => {
          if (disposed) {
            closeSocket()
            return
          }
          opened = true
          clearWatchdog()
          stopRestPolling()
          status = 'live-ws'
          sourceLabel = 'BINANCE LIVE'
          commitState(true)
        }

        ws.onmessage = (event: MessageEvent) => {
          if (disposed) return
          try {
            const payload = JSON.parse(String(event.data)) as { p?: string }
            const price = Number(payload.p)
            if (Number.isFinite(price) && price > 0) {
              if (status !== 'live-ws') {
                status = 'live-ws'
                sourceLabel = 'BINANCE LIVE'
              }
              ingestRealAnchorQuote(price, 'binance-ws')
            }
          } catch {
            // Ignore malformed trade frames cleanly.
          }
        }

        ws.onerror = () => {
          if (disposed) return
        }

        ws.onclose = () => {
          if (disposed) return
          clearWatchdog()
          if (activeWs === ws) {
            activeWs = null
          }
          if (!opened && urlIndex + 1 < wsUrls.length) {
            connectWebSocket(urlIndex + 1)
            return
          }
          if (status === 'live-ws') {
            status = 'live-rest'
            sourceLabel = 'LIVE REST'
            commitState(true)
          }
          startRestFallback()
          if (reconnectProbeTimer === null) {
            reconnectProbeTimer = globalThis.setTimeout(() => {
              reconnectProbeTimer = null
              if (!disposed && status !== 'live-ws') {
                connectWebSocket(0)
              }
            }, 15_000)
          }
        }
      } catch {
        clearWatchdog()
        if (urlIndex + 1 < wsUrls.length) {
          connectWebSocket(urlIndex + 1)
        } else {
          startRestFallback()
        }
      }
    }

    // Continuous 250ms cliff-free Live Hybrid tick pump (always smooth & responsive)
    hybridTimer = globalThis.setInterval(() => {
      if (disposed) return

      // Apply any deferred initial real-spot re-anchor as soon as trades close
      if (!hasRealAnchor && canSafelyReanchor()) {
        if (deferredSnapshot) {
          applyInitialRealReanchor(
            deferredSnapshot.price,
            deferredSnapshot.restSource,
            deferredSnapshot,
          )
          return
        }
        if (deferredRealAnchor) {
          applyInitialRealReanchor(deferredRealAnchor.price, deferredRealAnchor.source)
          return
        }
      }

      const now = Date.now()
      const step = stepLiveHybridTick({
        state: hybridState,
        realAnchorPrice,
        assetId,
        volMultiplier: volMultiplierRef.current,
        seedScope: 'live-hybrid-engine',
      })

      prevPrice = currentPrice
      currentPrice = step.nextPrice
      hybridState = step.nextState
      tickCount += 1
      lastTickTs = now

      if (open24hPrice > 0) {
        change24hPct = ((currentPrice - open24hPrice) / open24hPrice) * 100
      }

      appendCandleTick(step.nextPrice, step.high, step.low, now)

      onTickRef.current?.({
        assetId,
        price: step.nextPrice,
        high: step.high,
        low: step.low,
        realAnchorPrice,
        time: now,
        isBuyerMaker: step.nextPrice < prevPrice,
        source: activeSource,
        anchorStatus: status,
        wasReanchored: false,
      })

      commitState(tickCount <= 2)
    }, HYBRID_TICK_INTERVAL_MS)

    const handleOnline = () => {
      if (disposed) return
      consecutiveRestFailures = 0
      connectWebSocket(0)
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline)
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      markOfflineElasticFallback()
    } else {
      void fetchInitialSnapshot(meta, abortController.signal).then((snapshot) => {
        if (disposed) return
        if (snapshot) {
          ingestSnapshot(snapshot)
        } else if (status === 'connecting') {
          consecutiveRestFailures += 1
        }
      })

      connectWebSocket(0)
    }

    return () => {
      disposed = true
      abortController.abort()
      clearWatchdog()
      stopRestPolling()
      closeSocket()
      if (hybridTimer !== null) {
        globalThis.clearInterval(hybridTimer)
        hybridTimer = null
      }
      if (reconnectProbeTimer !== null) {
        globalThis.clearTimeout(reconnectProbeTimer)
        reconnectProbeTimer = null
      }
      if (pendingCommitTimer !== null) {
        globalThis.clearTimeout(pendingCommitTimer)
        pendingCommitTimer = null
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline)
      }
    }
  }, [assetId])

  return state
}

/**
 * Browser-safe real-time market price hook with zero API keys (backwards-compatible anchor feed).
 *
 * 1. Fetches 60 recent 1-minute OHLC candles from Binance REST (with Kraken / Coinbase fallback).
 * 2. Streams real sub-second `aggTrade` ticks via Binance WebSocket.
 * 3. Smoothly rescales initial provisional candles proportionally on first real spot arrival
 *    to prevent vertical cliff spikes, and degrades cleanly to REST polling / elastic fallback offline.
 */
export function useLiveMarketFeed(
  assetId: LiveAssetId,
  enabled: boolean = true,
  options?: UseLiveMarketFeedOptions,
): LiveMarketFeedState {
  const [state, setState] = useState<LiveMarketFeedState>(() =>
    createInitialFeedState(assetId, enabled),
  )

  const onTickRef = useRef(options?.onTick)
  onTickRef.current = options?.onTick

  useEffect(() => {
    const meta = LIVE_ASSET_MAP[assetId]
    const seedState = createInitialFeedState(assetId, enabled)
    setState(seedState)

    if (!enabled) return

    let disposed = false
    const abortController = new AbortController()
    let activeWs: WebSocket | null = null
    let wsWatchdogTimer: ReturnType<typeof globalThis.setTimeout> | null = null
    let restPollTimer: ReturnType<typeof globalThis.setInterval> | null = null
    let simTimer: ReturnType<typeof globalThis.setInterval> | null = null
    let reconnectProbeTimer: ReturnType<typeof globalThis.setTimeout> | null = null

    let candles: MarketCandle[] = seedState.candles.map((c) => ({ ...c }))
    let hasRealCandles = false
    let currentPrice = seedState.price
    let prevPrice = seedState.prevPrice
    let open24hPrice = seedState.price
    let change24hPct = 0
    let status: MarketFeedStatus = 'connecting'
    let sourceLabel = 'ANCHOR SYNC'
    let tickCount = 0
    let lastTickTs = Date.now()
    let lastCommitTs = 0
    let pendingCommitTimer: ReturnType<typeof globalThis.setTimeout> | null = null
    let simTickSeq = 0
    let simMomentum = 0
    let consecutiveRestFailures = 0

    const commitState = (force = false) => {
      if (disposed) return
      const now = Date.now()
      const elapsed = now - lastCommitTs
      if (!force && elapsed < UI_COMMIT_MIN_MS) {
        if (pendingCommitTimer === null) {
          pendingCommitTimer = globalThis.setTimeout(() => {
            pendingCommitTimer = null
            commitState(true)
          }, UI_COMMIT_MIN_MS - elapsed)
        }
        return
      }
      if (pendingCommitTimer !== null) {
        globalThis.clearTimeout(pendingCommitTimer)
        pendingCommitTimer = null
      }
      lastCommitTs = now
      const snapshotCandles = candles.slice()
      setState({
        assetId,
        price: currentPrice,
        prevPrice,
        change24hPct,
        candles: snapshotCandles,
        status,
        connectionStatus: status,
        sourceLabel,
        tickCount,
        lastTickTs,
      })
    }

    const applyLivePriceTick = (
      price: number,
      qty: number,
      time: number,
      isBuyerMaker: boolean,
      source: LiveTickEvent['source'],
      forceCommit = false,
    ) => {
      if (disposed || !Number.isFinite(price) || price <= 0) return
      const lastTip = candles[candles.length - 1]
      const isCrossSourceJump =
        source !== 'sim' &&
        !hasRealCandles &&
        lastTip &&
        Math.abs(price - lastTip.close) / Math.max(price, 1e-9) > 0.002

      if (isCrossSourceJump) {
        // Proportionally rescale provisional seed candles smoothly around the first real spot price
        candles = rescaleCandlesToAnchor(candles, price)
        prevPrice = price
        open24hPrice = price
        change24hPct = 0
      } else {
        prevPrice = currentPrice
      }
      currentPrice = price
      tickCount += 1
      lastTickTs = time

      if (open24hPrice > 0) {
        change24hPct = ((price - open24hPrice) / open24hPrice) * 100
      }

      const bucketTime = Math.floor(time / 60_000) * 60_000
      const tip = candles[candles.length - 1]
      if (!tip) {
        candles = [{ open: price, high: price, low: price, close: price, time: bucketTime }]
      } else if (bucketTime > tip.time) {
        const nextOpen = tip.close
        candles.push({
          open: nextOpen,
          high: Math.max(nextOpen, price),
          low: Math.min(nextOpen, price),
          close: price,
          time: bucketTime,
        })
        if (candles.length > MAX_CANDLES) {
          candles.shift()
        }
      } else {
        tip.close = price
        if (price > tip.high) tip.high = price
        if (price < tip.low) tip.low = price
      }

      onTickRef.current?.({
        assetId,
        price,
        qty,
        time,
        isBuyerMaker,
        source,
      })

      commitState(forceCommit || isCrossSourceJump || tickCount <= 2)
    }

    const clearWatchdog = () => {
      if (wsWatchdogTimer !== null) {
        globalThis.clearTimeout(wsWatchdogTimer)
        wsWatchdogTimer = null
      }
    }

    const stopRestPolling = () => {
      if (restPollTimer !== null) {
        globalThis.clearInterval(restPollTimer)
        restPollTimer = null
      }
    }

    const stopSimFallback = () => {
      if (simTimer !== null) {
        globalThis.clearInterval(simTimer)
        simTimer = null
      }
    }

    const closeSocket = () => {
      if (activeWs) {
        try {
          activeWs.onopen = null
          activeWs.onmessage = null
          activeWs.onerror = null
          activeWs.onclose = null
          activeWs.close()
        } catch {
          // Ignore already-closed WebSocket errors.
        }
        activeWs = null
      }
    }

    const startSimFallback = () => {
      if (disposed || simTimer !== null) return
      stopRestPolling()
      status = 'sim-fallback'
      sourceLabel = 'ELASTIC ANCHOR'
      commitState(true)

      const anchor = currentPrice > 0 ? currentPrice : meta.fallbackBasePrice
      simTimer = globalThis.setInterval(() => {
        if (disposed) return
        simTickSeq += 1
        const step = deterministicSimStep(assetId, currentPrice, anchor, simTickSeq, simMomentum)
        simMomentum = step.nextMomentum
        applyLivePriceTick(step.nextPrice, 0, Date.now(), step.nextPrice < currentPrice, 'sim')
      }, SIM_FALLBACK_INTERVAL_MS)
    }

    const isWsLive = (): boolean => status === 'live-ws'

    const pollRestOnce = async () => {
      if (disposed || isWsLive()) return
      const res = await fetchLiveRestPrice(meta, abortController.signal)
      if (disposed || isWsLive()) return

      if (res) {
        consecutiveRestFailures = 0
        stopSimFallback()
        status = 'live-rest'
        sourceLabel = res.label
        applyLivePriceTick(res.price, 0, Date.now(), res.price < currentPrice, res.source, true)
      } else {
        consecutiveRestFailures += 1
        if (consecutiveRestFailures >= 2) {
          startSimFallback()
        }
      }
    }

    const startRestFallback = () => {
      if (disposed || isWsLive() || restPollTimer !== null) return
      void pollRestOnce()
      restPollTimer = globalThis.setInterval(() => {
        void pollRestOnce()
      }, REST_POLL_INTERVAL_MS)
    }

    const wsUrls = [
      `wss://stream.binance.com:9443/ws/${meta.binanceSymbol.toLowerCase()}@aggTrade`,
      `wss://data-stream.binance.vision/ws/${meta.binanceSymbol.toLowerCase()}@aggTrade`,
    ]

    const connectWebSocket = (urlIndex = 0) => {
      if (disposed) return
      if (typeof WebSocket === 'undefined') {
        startRestFallback()
        return
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        startSimFallback()
        return
      }
      if (urlIndex >= wsUrls.length) {
        startRestFallback()
        return
      }

      closeSocket()
      clearWatchdog()

      let opened = false
      const wsUrl = wsUrls[urlIndex]
      const attemptTimeoutMs =
        urlIndex === 0 && wsUrls.length > 1 ? 2200 : Math.max(1800, WS_CONNECT_TIMEOUT_MS - 2200)

      wsWatchdogTimer = globalThis.setTimeout(() => {
        if (disposed || opened) return
        closeSocket()
        if (urlIndex + 1 < wsUrls.length) {
          connectWebSocket(urlIndex + 1)
        } else {
          startRestFallback()
        }
      }, attemptTimeoutMs)

      try {
        const ws = new WebSocket(wsUrl)
        activeWs = ws

        ws.onopen = () => {
          if (disposed) {
            closeSocket()
            return
          }
          opened = true
          clearWatchdog()
          stopRestPolling()
          stopSimFallback()
          status = 'live-ws'
          sourceLabel = 'BINANCE LIVE'
          commitState(true)
        }

        ws.onmessage = (event: MessageEvent) => {
          if (disposed) return
          try {
            const payload = JSON.parse(String(event.data)) as {
              p?: string
              q?: string
              T?: number
              E?: number
              m?: boolean
            }
            const price = Number(payload.p)
            const qty = Number(payload.q ?? 0)
            const ts = Number(payload.T ?? payload.E ?? Date.now())
            const isBuyerMaker = Boolean(payload.m)
            if (Number.isFinite(price) && price > 0) {
              if (status !== 'live-ws') {
                status = 'live-ws'
                sourceLabel = 'BINANCE LIVE'
              }
              applyLivePriceTick(
                price,
                Number.isFinite(qty) ? qty : 0,
                Number.isFinite(ts) ? ts : Date.now(),
                isBuyerMaker,
                'binance-ws',
              )
            }
          } catch {
            // Ignore malformed trade frames cleanly.
          }
        }

        ws.onerror = () => {
          if (disposed) return
        }

        ws.onclose = () => {
          if (disposed) return
          clearWatchdog()
          if (activeWs === ws) {
            activeWs = null
          }
          if (!opened && urlIndex + 1 < wsUrls.length) {
            connectWebSocket(urlIndex + 1)
            return
          }
          if (status === 'live-ws') {
            status = 'live-rest'
            sourceLabel = 'LIVE REST'
            commitState(true)
          }
          startRestFallback()
          if (reconnectProbeTimer === null) {
            reconnectProbeTimer = globalThis.setTimeout(() => {
              reconnectProbeTimer = null
              if (!disposed && status !== 'live-ws') {
                connectWebSocket(0)
              }
            }, 15_000)
          }
        }
      } catch {
        clearWatchdog()
        if (urlIndex + 1 < wsUrls.length) {
          connectWebSocket(urlIndex + 1)
        } else {
          startRestFallback()
        }
      }
    }

    const handleOnline = () => {
      if (disposed) return
      consecutiveRestFailures = 0
      stopSimFallback()
      connectWebSocket(0)
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline)
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      startSimFallback()
    } else {
      void fetchInitialSnapshot(meta, abortController.signal).then((snapshot) => {
        if (disposed) return
        if (snapshot) {
          hasRealCandles = true
          candles = sanitizeCandleContinuity(snapshot.candles)
          open24hPrice = snapshot.open24hPrice
          if (status !== 'live-ws' || tickCount === 0) {
            prevPrice = snapshot.price
            currentPrice = snapshot.price
            change24hPct = snapshot.change24hPct
            if (status === 'connecting') {
              status = 'live-rest'
              sourceLabel = snapshot.sourceLabel
            }
          } else {
            const tip = candles[candles.length - 1]
            if (tip && Math.abs(currentPrice - tip.close) / Math.max(tip.close, 1e-9) < 0.02) {
              candles = rescaleCandlesToAnchor(candles, currentPrice)
            } else {
              currentPrice = snapshot.price
              prevPrice = snapshot.price
            }
            if (open24hPrice > 0) {
              change24hPct = ((currentPrice - open24hPrice) / open24hPrice) * 100
            }
          }
          commitState(true)
        } else if (status === 'connecting') {
          consecutiveRestFailures += 1
        }
      })

      connectWebSocket(0)
    }

    return () => {
      disposed = true
      abortController.abort()
      clearWatchdog()
      stopRestPolling()
      stopSimFallback()
      closeSocket()
      if (reconnectProbeTimer !== null) {
        globalThis.clearTimeout(reconnectProbeTimer)
        reconnectProbeTimer = null
      }
      if (pendingCommitTimer !== null) {
        globalThis.clearTimeout(pendingCommitTimer)
        pendingCommitTimer = null
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline)
      }
    }
  }, [assetId, enabled])

  return state
}

export default useLiveMarketFeed
