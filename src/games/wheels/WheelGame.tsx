import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Crown, Flame, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { PixiPrizeWheel, type PrizeWheelSegment } from '../../engines/wheel'
import { nextRoll } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  type OddsMode,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

export type Risk = 'Low' | 'Medium' | 'High'
export type SegmentCount = 10 | 20 | 30 | 40 | 50
type Round = { stake: number; index: number; receiptRoll: number; nonce: number }

const VAULT_CUTIN_MASCOT = '/assets/games/hosts/host-vault-win.webp?v=2120'
const SEGMENT_COUNTS: readonly SegmentCount[] = [10, 20, 30, 40, 50]

export const RISK_TABLE: Record<Risk, readonly number[]> = {
  Low: [0, 1.2, 1.2, 1.2, 1.2, 0, 1.2, 1.2, 1.2, 1.2],
  Medium: [0, 1.5, 0, 1.5, 0, 2, 0, 1.5, 0, 3.1],
  High: [0, 0, 0, 0, 0, 0, 0, 0, 0, 9.6],
}

function segmentColorFor(mult: number): string {
  if (mult <= 0) return '#3b4e5c'
  if (mult < 1.5) return '#00e701'
  if (mult < 2) return '#1475e1'
  if (mult < 3) return '#ffce00'
  if (mult < 9) return '#a855f7'
  return '#ed4163'
}

export function makeSegments(count: SegmentCount, risk: Risk, oddsMode: OddsMode = 'strict'): PrizeWheelSegment[] {
  if (risk === 'High') {
    const baseHighMult = round2(count * 0.96)
    const highMult = oddsPayoutMultiplier(baseHighMult, 0.96, oddsMode)
    return Array.from({ length: count }, (_, idx) => {
      const value = idx === 0 ? highMult : 0
      return {
        label: `${value}×`,
        value,
        color: segmentColorFor(value),
      }
    })
  }
  const base = RISK_TABLE[risk]
  return Array.from({ length: count }, (_, idx) => {
    const rawTier = base[idx % base.length]
    const tier = rawTier > 0 ? oddsPayoutMultiplier(rawTier, 0.96, oddsMode) : 0
    return {
      label: `${tier}×`,
      value: tier,
      color: segmentColorFor(tier),
    }
  })
}

function resultId() {
  return `wheel-${Date.now().toString(36)}-${Math.trunc(performance.now())}`
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

const BEZEL_RIVETS = Array.from({ length: 24 }, (_, idx) => idx * 15)

export function WheelGame() {
  const [risk, setRisk] = useState<Risk>('Medium')
  const [segmentCount, setSegmentCount] = useState<SegmentCount>(20)
  const [dockStake, setDockStake] = useState(10)
  const [selectedIndex, setSelectedIndex] = useState<number | undefined>()
  const [spinning, setSpinning] = useState(false)
  const [lastReturn, setLastReturn] = useState<number | null>(null)
  const [lastMultiplier, setLastMultiplier] = useState<number | null>(null)
  const [winStreak, setWinStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [shockwaveKey, setShockwaveKey] = useState(0)
  const [shockwaveColor, setShockwaveColor] = useState('#00e701')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const roundRef = useRef<Round | null>(null)
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(96, oddsMode)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const segments = useMemo(() => makeSegments(segmentCount, risk, oddsMode), [segmentCount, risk, oddsMode])

  const legendEntries = useMemo(() => {
    const counts = new Map<number, number>()
    for (const seg of segments) {
      const m = Number(seg.value) || 0
      counts.set(m, (counts.get(m) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([mult, count]) => ({
        mult,
        count,
        chancePct: round2((count / segments.length) * 100),
        color: segmentColorFor(mult),
      }))
  }, [segments])

  const topMultiplier = useMemo(() => Math.max(...legendEntries.map((e) => e.mult)), [legendEntries])

  const startSpin = useCallback(
    (stake: number) => {
      if (spinning) return false
      if (!placeStake(stake, 'wheel')) return false
      setBigWin(null)
      lastStakeRef.current = stake
      setDockStake(stake)
      const receipt = nextRoll('wheel')
      const index = Math.min(segments.length - 1, Math.floor(receipt.roll * segments.length))
      roundRef.current = { stake, index, receiptRoll: receipt.roll, nonce: receipt.nonce }
      setSelectedIndex(index)
      setLastReturn(null)
      setSpinning(true)
      playSound('click')
      triggerHaptic('spinKick')
      return true
    },
    [placeStake, segments.length, spinning],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      startSpin(stake)
    },
    [startSpin],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('wheel', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startSpin(stake)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startSpin])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake('wheel', lastStakeRef.current))
  }, Boolean(bigWin) || !spinning)

  const handleComplete = (segment: PrizeWheelSegment, index: number) => {
    const round = roundRef.current
    if (!round) return
    const multiplier = Number(segment.value) || 0
    const payout = round2(Math.max(0, round.stake * multiplier))
    const net = round2(payout - round.stake)
    creditReturn(payout, 'wheel', { multiplier, segment: index, nonce: round.nonce })
    playSound('slotWheelLand')
    setShockwaveColor(segmentColorFor(multiplier))
    setShockwaveKey((k) => k + 1)

    if (payout >= round.stake) {
      setWinStreak((prev) => {
        const next = prev + 1
        setBestStreak((best) => Math.max(best, next))
        return next
      })
    } else {
      setWinStreak(0)
    }

    if (multiplier >= 10) {
      setCutIn({
        id: `wheel-cutin-${Date.now()}-${round.nonce}`,
        title: `${multiplier.toFixed(1)}× GOLDEN WHEEL!`,
        subtitle: `${risk} Risk · +${formatCredits(payout)}`,
        badge: 'CROWN SEGMENT',
        mascotSrc: VAULT_CUTIN_MASCOT,
        accentHex: '#fbbf24',
        secondaryHex: '#be123c',
        durationMs: 920,
      })
    }

    if (payout > 0) {
      if (multiplier >= getBigWinThreshold('wheel')) {
        setBigWin({ amount: payout, multiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else {
        playSound('win')
        triggerHaptic('win')
      }
    } else {
      playSound('lose')
      triggerHaptic('reelStop')
    }
    const result: BetResult = {
      id: resultId(),
      game: 'wheel',
      stake: round.stake,
      payout,
      net,
      multiplier,
      won: payout > 0,
      nonce: round.nonce,
      roll: round.receiptRoll,
      createdAt: Date.now(),
      meta: { risk, segments: segments.length },
    }
    setResults((current) => [result, ...current].slice(0, 14))
    setLastReturn(payout)
    setLastMultiplier(multiplier)
    setSpinning(false)
    roundRef.current = null

    const resolver = autoResolveRef.current
    if (resolver) {
      autoResolveRef.current = null
      resolver({ profit: net, won: payout >= round.stake })
    }
  }

  return (
    <GameWorkspace
      game="wheel"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={topMultiplier}
      results={results}
      activeRound={spinning}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-3">
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Risk</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(['Low', 'Medium', 'High'] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setRisk(value)
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                    risk === value
                      ? 'border-amber-400 bg-amber-400/18 text-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.2)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-40`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Segments</span>
            <div className="grid grid-cols-5 gap-1">
              {SEGMENT_COUNTS.map((value) => (
                <button
                  type="button"
                  key={value}
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setSegmentCount(value)
                  }}
                  className={`rounded-lg border px-1 py-2 text-xs font-extrabold tabular-nums transition ${
                    segmentCount === value
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-40`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
              {oddsCfg.shortLabel} Odds
            </span>
            <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 overflow-x-clip">
        {/* Luxury Studio Header: Streak Counter + Last Return + Recent Multipliers */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-[linear-gradient(90deg,rgba(20,16,30,0.92)_0%,rgba(12,24,36,0.92)_50%,rgba(20,16,30,0.92)_100%)] px-3.5 py-2 shadow-inner">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-200">
              <Crown className="h-3 w-3 text-amber-300" />
              Gold Wheel
            </span>
            <motion.span
              key={`wheel-streak-${winStreak}`}
              initial={{ scale: 0.86 }}
              animate={{ scale: 1 }}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-black tabular-nums transition ${
                winStreak > 0
                  ? 'border-amber-400/75 bg-amber-400/20 text-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.34)]'
                  : 'border-white/15 bg-black/35 text-slate-400'
              }`}
            >
              <Flame className={`h-3 w-3 ${winStreak > 0 ? 'text-orange-400' : 'text-slate-500'}`} />
              Streak: {winStreak}
              {bestStreak > 1 && <span className="text-[10px] opacity-75">· Best {bestStreak}</span>}
            </motion.span>
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              <span className="font-semibold text-[var(--text-muted)]">Last</span>
              <strong className="font-black text-[var(--accent-primary)] tabular-nums">
                {lastReturn == null ? '—' : `${lastReturn.toFixed(2)} GC`}
              </strong>
            </span>
          </div>

          <div
            aria-label="Recent wheel multipliers"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto"
          >
            {results.length === 0 ? (
              <span className="text-[11px] font-semibold text-slate-500">Spin to log multiplier history</span>
            ) : (
              results.slice(0, 10).map((item) => {
                const segColor = segmentColorFor(item.multiplier)
                return (
                  <span
                    key={item.id}
                    style={{
                      borderColor: `${segColor}aa`,
                      backgroundColor: item.won ? `${segColor}2b` : 'rgba(15,23,42,0.75)',
                      color: item.won ? '#ffffff' : '#94a3b8',
                    }}
                    className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums"
                  >
                    {item.multiplier.toFixed(2)}×
                  </span>
                )
              })
            )}
          </div>
        </div>

        {/* Luxury Metallic Gold Bezel Wheel Stage (Zero-SVG Brushed Gold Frame + Rivets) */}
        <div className="relative flex min-h-[436px] items-center justify-center overflow-x-clip overflow-y-hidden rounded-2xl border-2 border-amber-400/45 bg-[radial-gradient(circle_at_center,rgba(251,191,36,0.16),transparent_56%),linear-gradient(180deg,#122030_0%,#081019_100%)] p-5 shadow-[inset_0_1px_0_rgba(253,230,138,0.3),0_24px_56px_rgba(0,0,0,0.62)]">
          {/* Brushed Gold Metallic Bezel Frame with 24 Rivets */}
          <div className="relative flex items-center justify-center p-5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full p-[10px] shadow-[0_14px_34px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(254,249,195,0.6)]"
              style={{
                background:
                  'conic-gradient(from 45deg, #fef08a 0deg, #d97706 72deg, #fde68a 144deg, #92400e 216deg, #fbbf24 288deg, #fef08a 360deg)',
              }}
            >
              <div className="h-full w-full rounded-full border-2 border-yellow-100/75 bg-[#09121a]" />
              {BEZEL_RIVETS.map((deg) => {
                const rad = ((deg - 90) * Math.PI) / 180
                const leftPct = 50 + Math.cos(rad) * 48.6
                const topPct = 50 + Math.sin(rad) * 48.6
                const isMajor = deg % 45 === 0
                return (
                  <span
                    key={deg}
                    style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full ${
                      isMajor ? 'h-2 w-2 bg-yellow-100 shadow-[0_0_6px_#fef08a]' : 'h-1 w-1 bg-amber-200/85'
                    } ${spinning ? 'opacity-100' : 'opacity-80'}`}
                  />
                )
              })}
            </div>

            {/* Active 12-o'clock Gold Pointer Tick Glow */}
            <motion.div
              aria-hidden="true"
              animate={
                spinning
                  ? { scale: [1, 1.12, 0.96, 1.1, 1], y: [0, 2, 0] }
                  : lastMultiplier && lastMultiplier > 0
                    ? { scale: [1, 1.08, 1] }
                    : { scale: 1 }
              }
              transition={
                spinning
                  ? { duration: 0.24, repeat: Infinity, ease: 'easeInOut' }
                  : { duration: 0.45 }
              }
              className="pointer-events-none absolute -top-1 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center"
            >
              <span
                className={`h-6 w-9 rounded-t-full border-2 border-yellow-100 bg-gradient-to-b from-yellow-200 via-amber-400 to-amber-700 transition-shadow ${
                  spinning
                    ? 'shadow-[0_0_28px_rgba(253,224,71,0.98),0_0_48px_rgba(251,191,36,0.75)]'
                    : 'shadow-[0_0_18px_rgba(251,191,36,0.75)]'
                }`}
              />
              <span
                className="-mt-1.5 h-3.5 w-3.5 rotate-45 border-b-2 border-r-2 border-yellow-100 bg-amber-300"
                style={{
                  boxShadow: spinning
                    ? '0 0 22px rgba(253,224,71,1)'
                    : `0 0 14px ${lastMultiplier && lastMultiplier > 0 ? shockwaveColor : 'rgba(251,191,36,0.85)'}`,
                }}
              />
            </motion.div>

            {/* Dual Concentric Landing Impact Flash Rings */}
            <AnimatePresence>
              {shockwaveKey > 0 && !spinning && (
                <>
                  <motion.div
                    key={shockwaveKey}
                    initial={{ scale: 0.72, opacity: 0.95 }}
                    animate={{ scale: 1.18, opacity: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.65, ease: 'easeOut' }}
                    aria-hidden="true"
                    style={{ borderColor: shockwaveColor, boxShadow: `0 0 38px ${shockwaveColor}` }}
                    className="pointer-events-none absolute inset-4 z-20 rounded-full border-4"
                  />
                  <motion.div
                    key={`wheel-ring-inner-${shockwaveKey}`}
                    initial={{ scale: 0.82, opacity: 0.85 }}
                    animate={{ scale: 1.09, opacity: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.45, ease: 'easeOut' }}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-6 z-20 rounded-full border-2 border-yellow-100/80"
                  />
                </>
              )}
            </AnimatePresence>

            <div className="rounded-full bg-[#09121a] p-1 shadow-[inset_0_0_26px_rgba(0,0,0,0.88)]">
              <PixiPrizeWheel
                segments={segments}
                selectedIndex={selectedIndex}
                spinning={spinning}
                turbo={turboMode}
                centerLabel={lastMultiplier !== null ? `${lastMultiplier.toFixed(2)}×` : `${topMultiplier.toFixed(2)}×`}
                onSpinStart={() => playSound('spin')}
                onComplete={handleComplete}
                size={380}
              />
            </div>
          </div>
        </div>

        {/* Crisp Glowing Segment Legend Pills */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {legendEntries.map((entry) => {
            const isLanded = !spinning && lastMultiplier === entry.mult
            return (
              <motion.div
                key={entry.mult}
                animate={isLanded ? { scale: [1, 1.07, 1.03] } : { scale: 1 }}
                className={`relative flex min-w-[112px] flex-1 items-center justify-between gap-2 overflow-hidden rounded-full border px-3.5 py-2 transition ${
                  isLanded ? 'bg-black/65 ring-2 ring-white/85' : 'border-white/12 bg-[var(--bg-panel)]/90'
                }`}
                style={{
                  borderColor: isLanded ? entry.color : `${entry.color}66`,
                  boxShadow: isLanded ? `0 0 24px ${entry.color}70` : `inset 0 0 14px ${entry.color}18`,
                }}
              >
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: entry.color, boxShadow: `0 0 10px ${entry.color}` }}
                  />
                  <span className="text-sm font-black text-white tabular-nums">
                    {entry.mult.toFixed(2)}×
                  </span>
                </span>
                <span className="text-[10px] font-bold text-slate-300 tabular-nums">
                  {entry.chancePct}%
                </span>
              </motion.div>
            )
          })}
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Risk Toggle + Spin Wheel CTA */}
      <div
        data-mobile-thumb-bar="wheel-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1">
          {(['Low', 'Medium', 'High'] as const).map((value) => (
            <button
              key={`mobile-risk-${value}`}
              type="button"
              disabled={spinning}
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setRisk(value)
              }}
              className={`min-h-[34px] rounded-xl border px-2 py-1 text-[11px] font-black transition active:scale-[0.97] disabled:opacity-45 ${
                risk === value
                  ? 'border-amber-400 bg-amber-400/18 text-amber-300'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {value}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={spinning}
          onClick={() => handlePlay(readDockStake('wheel', dockStake))}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Crown className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {spinning ? 'Spinning…' : `Spin (${risk} · ${segmentCount}) · ${formatCredits(dockStake)}`}
          </span>
        </button>
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="wheel"
        gameTitle="Prize Wheel"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default WheelGame
