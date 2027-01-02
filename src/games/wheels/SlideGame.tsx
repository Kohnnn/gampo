import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flame, Sparkles, Zap } from 'lucide-react'
import type { BetResult } from '../../core/types'
import { nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { PixiSlideRibbon, type PixiSlideRibbonHandle, type SlideRibbonTile } from '../../engines/wheel'

const VAULT_CUTIN_MASCOT = '/assets/games/hosts/host-vault-win.webp?v=2120'

const TILES: readonly SlideRibbonTile[] = [
  { label: '1.12×', multiplier: 1.12, color: '#475569' },
  { label: '1.35×', multiplier: 1.35, color: '#22d3ee' },
  { label: '1.75×', multiplier: 1.75, color: '#38bdf8' },
  { label: '2.25×', multiplier: 2.25, color: '#1475e1' },
  { label: '3.45×', multiplier: 3.45, color: '#00e701' },
  { label: '5.80×', multiplier: 5.8, color: '#10b981' },
  { label: '12.40×', multiplier: 12.4, color: '#a855f7' },
  { label: '24.80×', multiplier: 24.8, color: '#f97316' },
  { label: '50.00×', multiplier: 50, color: '#ed4163' },
  { label: '100.0×', multiplier: 100, color: '#ffce00' },
]
const TARGET_PRESETS = [1.1, 1.5, 2, 3, 5, 10, 25, 50, 100]

const TIER_LEGEND = [
  { mult: 2, label: '2×', tag: 'Neon Blue', color: '#1475e1' },
  { mult: 5, label: '5×', tag: 'Emerald', color: '#10b981' },
  { mult: 10, label: '10×', tag: 'Hyper Violet', color: '#a855f7' },
  { mult: 50, label: '50×', tag: 'Crimson', color: '#ed4163' },
  { mult: 100, label: '100×', tag: '24K Gold', color: '#ffce00' },
] as const

type ActiveRound = {
  stake: number
  target: number
  receipt: ReturnType<typeof nextRoll>
  sampledMultiplier: number
  outcomeIndex: number
}

function outcomeIndexFor(multiplier: number) {
  const index = TILES.findIndex((tile) => (tile.multiplier ?? 0) >= multiplier)
  return index === -1 ? TILES.length - 1 : index
}

function sampledMultiplierFor(roll: number) {
  return 1.1 + Math.pow(Math.min(1, Math.max(0, roll)), 2.15) * 98.9
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function badgeColorFor(mult: number): string {
  if (mult >= 50) return '#ffce00'
  if (mult >= 10) return '#a855f7'
  if (mult >= 3) return '#00e701'
  if (mult >= 2) return '#1475e1'
  return '#38bdf8'
}

export function SlideGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const [target, setTarget] = useState(2)
  const [dockStake, setDockStake] = useState(10)
  const [round, setRound] = useState<ActiveRound | null>(null)
  const [settled, setSettled] = useState<{ won: boolean; multiplier: number } | null>(null)
  const [winStreak, setWinStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [shockwaveKey, setShockwaveKey] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const ribbonRef = useRef<PixiSlideRibbonHandle | null>(null)
  const pendingRef = useRef<ActiveRound | null>(null)
  const completionTimerRef = useRef<number | null>(null)
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const clearCompletionTimer = () => {
    if (completionTimerRef.current !== null) {
      window.clearTimeout(completionTimerRef.current)
      completionTimerRef.current = null
    }
  }

  const settleRound = useCallback(
    (completedTile?: SlideRibbonTile) => {
      const active = pendingRef.current
      if (!active) return
      pendingRef.current = null
      clearCompletionTimer()
      const won = active.sampledMultiplier >= active.target
      const effectiveTarget = oddsPayoutMultiplier(active.target, 0.97, oddsMode)
      const payout = won ? round2(active.stake * effectiveTarget) : 0
      const net = round2(payout - active.stake)
      creditReturn(payout, 'slide', {
        target: active.target,
        sampledMultiplier: active.sampledMultiplier,
        ribbonTile: completedTile?.label,
        nonce: active.receipt.nonce,
      })
      const result: BetResult = {
        id: `slide-${active.receipt.nonce}-${Date.now()}`,
        game: 'slide',
        stake: active.stake,
        payout,
        net,
        multiplier: won ? effectiveTarget : 0,
        won,
        nonce: active.receipt.nonce,
        roll: active.receipt.roll,
        fairness: active.receipt,
        createdAt: Date.now(),
        meta: { target: active.target, sampledMultiplier: active.sampledMultiplier },
      }
      setResults((current) => [result, ...current].slice(0, 14))
      setSettled({ won, multiplier: active.sampledMultiplier })
      if (won) {
        setWinStreak((prev) => {
          const next = prev + 1
          setBestStreak((best) => Math.max(best, next))
          return next
        })
      } else {
        setWinStreak(0)
      }
      setShockwaveKey((k) => k + 1)
      setRound(null)
      playSound('slotWheelLand')
      if (won && effectiveTarget >= 10) {
        setCutIn({
          id: `slide-cutin-${active.receipt.nonce}-${Date.now()}`,
          title: `${effectiveTarget.toFixed(1)}× NEON SLIDE HIT!`,
          subtitle: `Landed ${formatMultiplier(active.sampledMultiplier)} · +${formatCredits(payout)}`,
          badge: 'OVERDRIVE LOCK',
          mascotSrc: VAULT_CUTIN_MASCOT,
          accentHex: badgeColorFor(effectiveTarget),
          secondaryHex: '#0f172a',
          durationMs: 920,
        })
      }
      if (won && effectiveTarget >= getBigWinThreshold('slide')) {
        setBigWin({ amount: payout, multiplier: effectiveTarget })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else {
        playSound(won ? 'win' : 'lose')
        triggerHaptic(won ? 'win' : 'slamStop')
      }

      const resolver = autoResolveRef.current
      if (resolver) {
        autoResolveRef.current = null
        resolver({ profit: net, won })
      }
    },
    [creditReturn, oddsMode],
  )

  useEffect(() => () => clearCompletionTimer(), [])

  const startSlide = useCallback(
    (stake: number) => {
      if (pendingRef.current) return false
      const safeStake = Number.isFinite(stake) ? Math.max(1, stake) : 1
      if (!placeStake(safeStake, 'slide')) {
        playSound('lose')
        return false
      }
      setBigWin(null)
      lastStakeRef.current = safeStake
      setDockStake(safeStake)
      const receipt = nextRoll('slide')
      const sampledMultiplier = sampledMultiplierFor(receipt.roll)
      const active: ActiveRound = {
        stake: safeStake,
        target,
        receipt,
        sampledMultiplier,
        outcomeIndex: outcomeIndexFor(sampledMultiplier),
      }
      pendingRef.current = active
      setSettled(null)
      setRound(active)
      playSound('spin')
      triggerHaptic('spinKick')
      window.setTimeout(() => ribbonRef.current?.slide(active.outcomeIndex), 60)
      completionTimerRef.current = window.setTimeout(() => settleRound(), turboMode ? 1100 : 3400)
      return true
    },
    [placeStake, settleRound, target, turboMode],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      startSlide(stake)
    },
    [startSlide],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('slide', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startSlide(stake)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startSlide])

  const activeIndex = round?.outcomeIndex ?? outcomeIndexFor(target)
  const targetPercent = ((target - 1.1) / (100 - 1.1)) * 100

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake('slide', lastStakeRef.current))
  }, Boolean(bigWin) || !round)

  return (
    <GameWorkspace
      game="slide"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={Boolean(round)}
      expectedMultiplier={oddsPayoutMultiplier(target, 0.97, oddsMode)}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)]">Target Multiplier</span>
            <strong className="font-black text-[var(--accent-gold)] tabular-nums">
              {formatMultiplier(target)}
            </strong>
          </div>
          <input
            aria-label="Target multiplier"
            type="range"
            min={1.1}
            max={100}
            step={0.1}
            value={target}
            onChange={(event) => setTarget(Number(event.target.value))}
            disabled={Boolean(round)}
            className="w-full accent-[var(--accent-primary)]"
            style={{ background: `linear-gradient(90deg,var(--accent-primary) ${targetPercent}%,rgba(255,255,255,.12) ${targetPercent}%)` }}
          />
          <div className="grid grid-cols-3 gap-1">
            {TARGET_PRESETS.slice(0, 6).map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={Boolean(round)}
                onClick={() => {
                  playSound('click')
                  setTarget(preset)
                }}
                className={`rounded-md border py-1.5 text-[11px] font-bold tabular-nums transition ${
                  target === preset
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                {formatMultiplier(preset)}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 overflow-x-clip">
        {/* Glowing Neon Ribbon Stage Header */}
        <div className="relative overflow-hidden rounded-2xl border border-cyan-400/40 bg-[linear-gradient(100deg,rgba(10,18,34,0.96)_0%,rgba(24,14,48,0.94)_52%,rgba(10,18,34,0.96)_100%)] px-4 py-3 shadow-[0_0_28px_rgba(34,211,238,0.16),inset_0_1px_0_rgba(255,255,255,0.15)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-cyan-300 to-transparent opacity-90"
          />
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/60 bg-cyan-400/15 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-cyan-200 shadow-[0_0_14px_rgba(34,211,238,0.3)]">
                <Zap className="h-3 w-3 text-cyan-300" />
                Neon Slide Stage
              </span>
              <motion.span
                key={`slide-streak-${winStreak}`}
                initial={{ scale: 0.86 }}
                animate={{ scale: 1 }}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-black tabular-nums ${
                  winStreak > 0
                    ? 'border-amber-400/75 bg-amber-400/20 text-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.34)]'
                    : 'border-white/15 bg-black/35 text-slate-400'
                }`}
              >
                <Flame className={`h-3 w-3 ${winStreak > 0 ? 'text-orange-400' : 'text-slate-500'}`} />
                Streak: {winStreak}
                {bestStreak > 1 && <span className="text-[10px] opacity-75">· Best {bestStreak}</span>}
              </motion.span>
            </div>

            <div className="inline-flex items-center gap-2 text-xs">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              <span className="font-semibold text-slate-300">Target</span>
              <strong
                className="rounded-lg border px-2.5 py-0.5 font-black tabular-nums"
                style={{
                  borderColor: `${badgeColorFor(target)}99`,
                  backgroundColor: `${badgeColorFor(target)}22`,
                  color: badgeColorFor(target),
                }}
              >
                {formatMultiplier(target)}
              </strong>
            </div>
          </div>

          {/* Streak History Pills */}
          <div
            aria-label="Recent slide outcomes"
            className="no-scrollbar mt-2.5 flex items-center gap-1.5 overflow-x-auto border-t border-white/10 pt-2"
          >
            <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              History
            </span>
            {results.length === 0 ? (
              <span className="text-[11px] font-semibold text-slate-500">Launch ribbon to log outcomes</span>
            ) : (
              results.slice(0, 12).map((item) => {
                const drawnMult = Number(item.meta?.sampledMultiplier ?? item.multiplier)
                const accent = badgeColorFor(drawnMult)
                return (
                  <span
                    key={item.id}
                    style={{
                      borderColor: `${accent}aa`,
                      backgroundColor: item.won ? `${accent}2e` : 'rgba(15,23,42,0.75)',
                      color: item.won ? '#ffffff' : '#94a3b8',
                      boxShadow: item.won && drawnMult >= 10 ? `0 0 12px ${accent}55` : undefined,
                    }}
                    className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums"
                  >
                    {drawnMult.toFixed(2)}×
                  </span>
                )
              })
            )}
          </div>
        </div>

        {/* Crisp Multiplier Tier Legend (2× / 5× / 10× / 50× / 100×) */}
        <div className="grid grid-cols-5 gap-1.5">
          {TIER_LEGEND.map((tier) => {
            const isSelected = target === tier.mult
            const isLandedTier = Boolean(settled && settled.multiplier >= tier.mult)
            return (
              <button
                key={tier.mult}
                type="button"
                disabled={Boolean(round)}
                onClick={() => {
                  playSound('click')
                  setTarget(tier.mult)
                }}
                style={{
                  borderColor: isSelected || isLandedTier ? tier.color : `${tier.color}48`,
                  backgroundColor: isSelected ? `${tier.color}28` : 'rgba(11,20,30,0.85)',
                  boxShadow: isSelected ? `0 0 18px ${tier.color}45` : undefined,
                }}
                className="flex flex-col items-center rounded-xl border px-2 py-2 text-center transition hover:brightness-115 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="text-sm font-black tabular-nums" style={{ color: tier.color }}>
                  {tier.label}
                </span>
                <span className="mt-0.5 truncate text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  {tier.tag}
                </span>
              </button>
            )
          })}
        </div>

        {/* High-Contrast Metallic Bezel Slide Ribbon Stage + Brass Pointer Glow + Shockwave Ring */}
        <div className="relative overflow-hidden rounded-2xl border-[3px] border-amber-400/50 bg-[linear-gradient(180deg,#253647_0%,#0f1c28_18%,#09131c_82%,#253647_100%)] p-2.5 shadow-[0_22px_50px_rgba(0,0,0,0.62),inset_0_2px_4px_rgba(255,255,255,0.22)]">
          {/* Crisp Brass Center Pointer Glow Top & Bottom */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-0.5 z-20 -translate-x-1/2"
          >
            <span className="block h-3.5 w-6 rounded-b-lg border border-amber-200 bg-gradient-to-b from-amber-200 via-amber-400 to-amber-700 shadow-[0_0_20px_rgba(251,191,36,0.9)]" />
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0.5 left-1/2 z-20 -translate-x-1/2"
          >
            <span className="block h-3.5 w-6 rounded-t-lg border border-amber-200 bg-gradient-to-t from-amber-200 via-amber-400 to-amber-700 shadow-[0_0_20px_rgba(251,191,36,0.9)]" />
          </div>

          {/* Dual Concentric Landing Impact Flash Rings centered on laser needle */}
          <AnimatePresence>
            {shockwaveKey > 0 && settled && (
              <>
                <motion.div
                  key={shockwaveKey}
                  initial={{ scale: 0.35, opacity: 0.95 }}
                  animate={{ scale: 2.2, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.62, ease: 'easeOut' }}
                  aria-hidden="true"
                  className={`pointer-events-none absolute left-1/2 top-1/2 z-20 h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 ${
                    settled.won
                      ? 'border-[#00e701] shadow-[0_0_36px_rgba(0,231,1,0.8)]'
                      : 'border-rose-500 shadow-[0_0_30px_rgba(244,63,94,0.7)]'
                  }`}
                />
                <motion.div
                  key={`slide-ring-inner-${shockwaveKey}`}
                  initial={{ scale: 0.55, opacity: 0.85 }}
                  animate={{ scale: 1.65, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.44, ease: 'easeOut' }}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 z-20 h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-300/85"
                />
              </>
            )}
          </AnimatePresence>

          <PixiSlideRibbon
            ref={ribbonRef}
            tiles={TILES}
            selectedIndex={activeIndex}
            sliding={false}
            turbo={turboMode}
            width="100%"
            height={216}
            onTileTick={(idx) => playSound('reelTick', { step: idx })}
            onComplete={(tile) => settleRound(tile)}
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center">
            <span className="rounded-full border border-amber-300/60 bg-[var(--bg-canvas)]/90 px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.2em] text-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.3)]">
              Brass Laser Settle Line
            </span>
          </div>
        </div>

        {/* Quick Preset Strip */}
        <div className="flex flex-wrap justify-center gap-1.5">
          {TARGET_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={Boolean(round)}
              onClick={() => {
                playSound('click')
                setTarget(preset)
              }}
              className={`rounded-lg border px-3 py-1.5 text-xs font-extrabold tabular-nums transition ${
                target === preset
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {formatMultiplier(preset)}
            </button>
          ))}
        </div>

        {/* Status Bar */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-bold ${
            round
              ? 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)]'
              : settled?.won
                ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                : settled
                  ? 'border-[var(--accent-danger)]/40 bg-[var(--accent-danger)]/10 text-[var(--accent-danger)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
          }`}
        >
          <span>
            {round
              ? `Sliding toward brass laser needle · Target ${formatMultiplier(round.target)}`
              : settled
                ? settled.won
                  ? `Target hit! Landed ${formatMultiplier(settled.multiplier)}`
                  : `Stopped at ${formatMultiplier(settled.multiplier)} (below ${formatMultiplier(target)})`
                : 'Select target multiplier and start round'}
          </span>
          {results.length > 0 && (
            <span className="text-[var(--text-primary)] tabular-nums">
              Return {formatCredits(results[0].payout)}
            </span>
          )}
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Quick Target Presets + Launch Slide CTA */}
      <div
        data-mobile-thumb-bar="slide-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-4 gap-1">
          {[2, 5, 10, 50].map((preset) => (
            <button
              key={`mobile-target-${preset}`}
              type="button"
              disabled={Boolean(round)}
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setTarget(preset)
              }}
              className={`min-h-[34px] rounded-xl border px-2 py-1 text-[11px] font-black tabular-nums transition active:scale-[0.97] disabled:opacity-45 ${
                target === preset
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {preset}×
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={Boolean(round)}
          onClick={() => handlePlay(readDockStake('slide', dockStake))}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Zap className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {round ? 'Sliding…' : `Slide (${formatMultiplier(target)}) · ${formatCredits(dockStake)}`}
          </span>
        </button>
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="slide"
        gameTitle="Slide"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default SlideGame
