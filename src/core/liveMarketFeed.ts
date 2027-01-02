import { useEffect, useRef, useState } from 'react'
import { nextFloat } from './rng'

export type LiveAssetId = 'BTC' | 'ETH' | 'SOL' | 'GOLD' | 'BNB' | 'DOGE'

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

const MAX_CANDLES = 60
const WS_CONNECT_TIMEOUT_MS = 4000
const REST_POLL_INTERVAL_MS = 2000
const SIM_FALLBACK_INTERVAL_MS = 380
const UI_COMMIT_MIN_MS = 80
const FETCH_TIMEOUT_MS = 3500

export function formatAssetPrice(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return '0.00'
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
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
  const endPrice = Number.isFinite(anchorPrice) && (anchorPrice ?? 0) > 0
    ? (anchorPrice as number)
    : meta.fallbackBasePrice
  const nowMinute = Math.floor(Date.now() / 60_000) * 60_000
  const candles: MarketCandle[] = new Array(count)
  let close = endPrice

  for (let i = count - 1; i >= 0; i -= 1) {
    const u1 = Math.max(1e-6, nextFloat(`live-fallback:${assetId}:u1:${i}`))
    const u2 = nextFloat(`live-fallback:${assetId}:u2:${i}`)
    const u3 = nextFloat(`live-fallback:${assetId}:u3:${i}`)
    const z = Math.max(-2.6, Math.min(2.6, Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)))
    const stepMove = z * meta.simTickVol * 2.4
    const open = Math.max(endPrice * 0.65, Math.min(endPrice * 1.45, close / (1 + stepMove)))
    const spread = Math.abs(close - open) * (0.35 + u3 * 0.7) + close * meta.simTickVol * 0.9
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

function deterministicSimStep(
  assetId: LiveAssetId,
  prevPrice: number,
  anchorPrice: number,
  tickSeq: number,
  prevMomentum: number,
): { nextPrice: number; nextMomentum: number } {
  const meta = LIVE_ASSET_MAP[assetId]
  const u1 = Math.max(1e-6, nextFloat(`live-sim:${assetId}:${tickSeq}:a`))
  const u2 = nextFloat(`live-sim:${assetId}:${tickSeq}:b`)
  const z = Math.max(-3.0, Math.min(3.0, Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)))
  const deviation = anchorPrice > 0 ? (prevPrice - anchorPrice) / anchorPrice : 0
  const meanReversion = -deviation * 0.008
  const nextMomentum = prevMomentum * 0.38 + z * meta.simTickVol * 0.22
  const deltaPct = z * meta.simTickVol + nextMomentum + meanReversion
  const minFloor = anchorPrice * 0.5
  const maxCeil = anchorPrice * 1.8
  const nextPrice = Math.min(maxCeil, Math.max(minFloor, prevPrice * (1 + deltaPct)))
  return { nextPrice, nextMomentum }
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
          candles.push({ open, high, low, close, time, volume: Number.isFinite(volume) ? volume : undefined })
        }
      }
      if (candles.length === 0) continue

      let latestPrice = candles[candles.length - 1].close
      let change24hPct =
        candles[0].open > 0
          ? ((latestPrice - candles[0].open) / candles[0].open) * 100
          : 0
      let open24hPrice = candles[0].open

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
          const tip = candles[candles.length - 1]
          tip.close = lastNum
          if (lastNum > tip.high) tip.high = lastNum
          if (lastNum < tip.low) tip.low = lastNum
        }
        if (Number.isFinite(pctNum)) change24hPct = pctNum
        if (Number.isFinite(openNum) && openNum > 0) open24hPrice = openNum
      } catch {
        // 24h ticker enrichment is optional when klines already succeeded.
      }

      return {
        candles,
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
): Promise<{ price: number; source: 'binance-rest' | 'kraken-rest' | 'coinbase-rest'; label: string } | null> {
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
    sourceLabel: enabled ? 'CONNECTING' : 'SIM TURBO',
    tickCount: 0,
    lastTickTs: Date.now(),
  }
}

/**
 * Browser-safe real-time market price hook with zero API keys.
 *
 * 1. Fetches 60 recent 1-minute OHLC candles from Binance REST (with Kraken / Coinbase fallback).
 * 2. Streams real sub-second `aggTrade` ticks via Binance WebSocket (`wss://stream.binance.com:9443/ws/...`).
 * 3. Automatically degrades to 2s REST polling if WS disconnects or fails within 4s,
 *    and degrades to deterministic `nextFloat` simulation (`sim-fallback`) when completely offline.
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
    let sourceLabel = 'CONNECTING'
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
        Math.abs(price - lastTip.close) / Math.max(price, 1e-9) > 0.02

      if (isCrossSourceJump) {
        // Re-anchor provisional fallback candles cleanly to the first live exchange price
        // so a stale fallback quote (e.g. $88K) never creates a giant vertical spike against live price ($47K).
        candles = buildFallbackCandles(assetId, price, 48)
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
      sourceLabel = 'OFFLINE SIM'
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
          // onclose always fires after onerror; let onclose coordinate fallback.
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

    // Immediate offline fast-path
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      startSimFallback()
    } else {
      // 1. Kick off initial 60x 1m OHLC candles + 24h ticker fetch in parallel
      void fetchInitialSnapshot(meta, abortController.signal).then((snapshot) => {
        if (disposed) return
        if (snapshot) {
          hasRealCandles = true
          candles = snapshot.candles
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
            // Merge live tip into fresh historical candles only if price is coherent with exchange snapshot
            const tip = candles[candles.length - 1]
            if (tip && Math.abs(currentPrice - tip.close) / Math.max(tip.close, 1e-9) < 0.05) {
              tip.close = currentPrice
              if (currentPrice > tip.high) tip.high = currentPrice
              if (currentPrice < tip.low) tip.low = currentPrice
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

      // 2. Simultaneously open live WebSocket stream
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
