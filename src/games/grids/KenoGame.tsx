import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { RotateCcw, Shuffle, X } from 'lucide-react'
import confetti from 'canvas-confetti'
import { GameWorkspace } from '../../ui'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type KenoRisk = 'classic' | 'low' | 'medium' | 'high'

const RISK_OPTIONS: ReadonlyArray<{ id: KenoRisk; label: string }> = [
  { id: 'classic', label: 'Classic' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
]

function combinations(n: number, k: number): number {
  if (k < 0 || k > n) return 0
  if (k === 0 || k === n) return 1
  const m = Math.min(k, n - k)
  let result = 1
  for (let i = 1; i <= m; i += 1) {
    result = (result * (n - i + 1)) / i
  }
  return result
}

function hypergeometricProb(picked: number, hits: number): number {
  if (picked <= 0 || hits < 0 || hits > picked || hits > 10) return 0
  return (combinations(picked, hits) * combinations(40 - picked, 10 - hits)) / combinations(40, 10)
}

function payoutFor(risk: KenoRisk, picked: number, matches: number): number {
  if (picked <= 0 || matches <= 0) return 0
  const prob = hypergeometricProb(picked, matches)
  if (prob <= 0) return 0
  const riskExponent =
    risk === 'low' ? 0.62 : risk === 'classic' ? 0.78 : risk === 'medium' ? 0.92 : 1.08
  const riskFloor =
    risk === 'low' ? 1 : risk === 'classic' ? (picked >= 5 ? 2 : 1) : risk === 'medium' ? (picked >= 4 ? 2 : 1) : Math.min(picked, picked >= 5 ? 3 : 2)
  if (matches < riskFloor) {
    return risk === 'low' && matches === 1 ? 0.5 : 0
  }
  const raw = Math.pow(1 / prob, riskExponent) * (risk === 'low' ? 0.65 : risk === 'classic' ? 0.68 : risk === 'medium' ? 0.64 : 0.62)
  return round2(Math.min(1000, Math.max(risk === 'low' ? 0.5 : 1, raw)))
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function KenoGemIcon({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'h-3 w-3' : 'h-7 w-7 sm:h-8 sm:w-8'
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`${cls} shrink-0 drop-shadow-[0_0_12px_rgba(0,231,1,0.75)]`}
    >
      <polygon points="20,10 44,10 56,24 32,56 8,24" fill="#00e701" />
      <polygon points="20,10 44,10 48,24 16,24" fill="#b8ffbe" fillOpacity="0.68" />
      <polygon points="8,24 22,24 32,56" fill="#059669" fillOpacity="0.72" />
      <polygon points="56,24 42,24 32,56" fill="#047857" fillOpacity="0.82" />
      <polygon
        points="20,10 44,10 56,24 32,56 8,24"
        stroke="#d1fae5"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function KenoGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)

  const [selected, setSelected] = useState<number[]>([])
  const [risk, setRisk] = useState<KenoRisk>('classic')
  const [inRound, setInRound] = useState(false)
  const [balls, setBalls] = useState<number[]>([])
  const [drawIndex, setDrawIndex] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [hoveredTier, setHoveredTier] = useState<number | null>(null)
  const [winBanner, setWinBanner] = useState<{ payout: number; multiplier: number; matches: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const activePicksRef = useRef<number[]>([])

  const drawn = useMemo(() => balls.slice(0, drawIndex), [balls, drawIndex])
  const drawnSet = useMemo(() => new Set(drawn), [drawn])
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const matches = useMemo(
    () => selected.filter((num) => drawnSet.has(num)).length,
    [drawnSet, selected],
  )
  const liveMultiplier = matches > 0 ? payoutFor(risk, selected.length, matches) : 0

  useEffect(() => {
    if (!inRound || drawIndex >= 10) return undefined
    const timer = window.setInterval(() => {
      setDrawIndex((current) => {
        const next = current + 1
        const nextBall = balls[next - 1]
        const picks = activePicksRef.current.length ? activePicksRef.current : selected
        playSound(picks.includes(nextBall) ? 'flip' : 'tick')

        if (next >= 10) {
          const finalBalls = balls.slice(0, 10)
          const finalMatches = picks.filter((number) => finalBalls.includes(number)).length
          const finalMultiplier = payoutFor(risk, picks.length || 1, finalMatches)
          const payout = round2(roundStake * finalMultiplier)
          const net = round2(payout - roundStake)

          if (payout > 0) {
            creditReturn(payout, 'keno', { risk, picked: picks.length, matches: finalMatches })
            setWinBanner({ payout, multiplier: finalMultiplier, matches: finalMatches })
            if (finalMultiplier >= 5) {
              playSound('bigwin')
              confetti({ particleCount: 70, spread: 65, origin: { y: 0.6 } })
            } else {
              playSound('win')
            }
          } else {
            setWinBanner(null)
            playSound('lose')
          }

          const result: BetResult = {
            id: `keno-${Date.now()}-${results.length}`,
            game: 'keno',
            stake: roundStake,
            payout,
            net,
            multiplier: finalMultiplier,
            won: payout >= roundStake && payout > 0,
            createdAt: Date.now(),
            meta: { risk, picked: picks.length, matches: finalMatches },
          }
          setResults((currentResults) => [result, ...currentResults].slice(0, 12))
          setInRound(false)

          const resolver = autoResolveRef.current
          if (resolver) {
            autoResolveRef.current = null
            resolver({ profit: net, won: payout >= roundStake && payout > 0 })
          }
        }
        return next
      })
    }, turboMode ? 40 : 145)
    return () => window.clearInterval(timer)
  }, [balls, creditReturn, drawIndex, inRound, risk, roundStake, selected, results.length, turboMode])

  const toggleNumber = (num: number) => {
    if (inRound) return
    setBalls([])
    setDrawIndex(0)
    setWinBanner(null)
    setSelected((current) =>
      current.includes(num)
        ? current.filter((value) => value !== num)
        : current.length < 10
          ? [...current, num].sort((a, b) => a - b)
          : current,
    )
    playSound('click')
  }

  const autoPick = useCallback(() => {
    if (inRound) return []
    const count = selected.length > 0 ? selected.length : 5
    const picks = shuffle(
      `keno:auto-pick:${Date.now()}`,
      Array.from({ length: 40 }, (_, index) => index + 1),
    )
      .slice(0, count)
      .sort((a, b) => a - b)
    setBalls([])
    setDrawIndex(0)
    setWinBanner(null)
    setSelected(picks)
    playSound('spin')
    return picks
  }, [inRound, selected.length])

  const clearTable = () => {
    if (inRound) return
    setSelected([])
    setBalls([])
    setDrawIndex(0)
    setWinBanner(null)
    playSound('click')
  }

  const startRound = useCallback(
    (stake: number, allowAutoQuickPick = false) => {
      if (inRound) return false
      let picks = selected
      if (picks.length < 1) {
        if (!allowAutoQuickPick) return false
        picks = autoPick()
      }
      if (!placeStake(stake, 'keno')) return false
      lastStakeRef.current = stake
      activePicksRef.current = picks
      setWinBanner(null)
      setRoundStake(stake)
      setBalls(shuffle(`keno:draw:${Date.now()}`, Array.from({ length: 40 }, (_, index) => index + 1)).slice(0, 10))
      setDrawIndex(0)
      setInRound(true)
      playSound('deal')
      return true
    },
    [autoPick, inRound, placeStake, selected],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      startRound(stake, true)
    },
    [startRound],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('keno', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startRound(stake, true)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startRound])

  const payoutLadder = useMemo(() => {
    const count = selected.length
    if (count === 0) return []
    return Array.from({ length: count + 1 }, (_, hits) => ({
      hits,
      mult: payoutFor(risk, count, hits),
      probPct: hypergeometricProb(count, hits) * 100,
    }))
  }, [risk, selected.length])

  const expectedMultiplier =
    payoutLadder.length > 0
      ? Math.max(...payoutLadder.map((t) => t.mult), 1)
      : payoutFor(risk, 5, 5)

  return (
    <GameWorkspace
      game="keno"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={inRound}
      expectedMultiplier={expectedMultiplier}
      results={results}
      betDockChildren={
        <div className="space-y-3">
          {/* Risk Selector: Classic | Low | Medium | High */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">Risk</span>
              <span className="font-bold text-[var(--text-muted)] tabular-nums">
                {selected.length}/10 Selected
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {RISK_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  disabled={inRound}
                  onClick={() => {
                    playSound('click')
                    setRisk(option.id)
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                    risk === option.id
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-45`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* Auto Pick & Clear Table Actions */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={inRound}
              onClick={() => autoPick()}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-[#3a5465] bg-[#2f4553] px-2.5 py-2.5 text-xs font-extrabold text-white shadow-[0_3px_0_#1e3340] transition hover:bg-[#3a5465] active:translate-y-[2px] active:shadow-[0_1px_0_#1e3340] disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Auto Pick
            </button>
            <button
              type="button"
              disabled={inRound}
              onClick={clearTable}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-2.5 text-xs font-extrabold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear Table
            </button>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto flex w-full max-w-[740px] flex-col gap-4 py-1">
        {/* Top Row: Live Hit Status + Recent Outcomes Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1 font-bold text-[var(--text-secondary)] tabular-nums">
              {inRound ? `Drawing ${drawIndex}/10` : `${selected.length}/10 Tiles`}
            </span>
            {(inRound || drawIndex > 0) && (
              <span className="rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/15 px-3 py-1 font-extrabold text-[var(--accent-primary)] tabular-nums">
                {matches} Hit{matches === 1 ? '' : 's'} · {formatMultiplier(liveMultiplier)}
              </span>
            )}
          </div>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* 5×8 (40-Tile) Authentic Stake 3D Beveled Slate Tile Grid */}
        <div className="relative">
          <div
            role="grid"
            aria-label="40-tile Keno board"
            className="grid grid-cols-8 gap-2 sm:gap-2.5"
          >
            {Array.from({ length: 40 }, (_, idx) => {
              const num = idx + 1
              const isSelected = selectedSet.has(num)
              const isDrawn = drawnSet.has(num)
              const isHit = isSelected && isDrawn
              const isMiss = !isSelected && isDrawn

              return (
                <motion.button
                  key={num}
                  type="button"
                  disabled={inRound}
                  onClick={() => toggleNumber(num)}
                  aria-label={`Keno tile ${num}${isHit ? ' hit' : isSelected ? ' selected' : isMiss ? ' missed' : ''}`}
                  aria-pressed={isSelected}
                  initial={false}
                  animate={
                    isHit
                      ? { scale: [0.88, 1.08, 1] }
                      : isMiss
                        ? { scale: [0.95, 1] }
                        : { scale: 1 }
                  }
                  transition={{ duration: turboMode ? 0.08 : 0.22 }}
                  className={`relative flex aspect-square items-center justify-center overflow-hidden rounded-xl text-sm font-black tabular-nums transition-all duration-150 sm:text-base ${
                    isHit
                      ? 'border-2 border-[#00e701] bg-[radial-gradient(circle_at_50%_46%,rgba(0,231,1,0.32),rgba(7,24,36,0.96)_74%)] text-white shadow-[0_0_22px_rgba(0,231,1,0.4)]'
                      : isSelected
                        ? 'bg-[#8b5cf6] text-white shadow-[0_4px_0_#5b21b6,0_0_16px_rgba(139,92,246,0.38)] hover:-translate-y-0.5 hover:bg-[#996ff9] active:translate-y-[2px]'
                        : isMiss
                          ? 'border border-[#ed4163]/35 bg-[#0a1620]/90 text-[#ed4163]'
                          : 'bg-[#2f4553] text-[var(--text-primary)] shadow-[0_4px_0_#1e3340] hover:-translate-y-0.5 hover:bg-[#3a5465] hover:shadow-[0_5px_0_#1e3340] active:translate-y-[2px] active:shadow-[0_2px_0_#1e3340]'
                  } disabled:cursor-default`}
                >
                  {!isHit && !isMiss && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-1.5 top-1 h-[2px] rounded-full bg-white/10"
                    />
                  )}

                  {isHit ? (
                    <div className="relative flex flex-col items-center justify-center">
                      <KenoGemIcon />
                      <span className="absolute text-[11px] font-black text-[#042410] drop-shadow-[0_1px_1px_rgba(255,255,255,0.6)]">
                        {num}
                      </span>
                    </div>
                  ) : isMiss ? (
                    <div className="relative flex flex-col items-center justify-center">
                      <X className="h-5 w-5 opacity-70 sm:h-6 sm:w-6" strokeWidth={2.75} />
                      <span className="text-[10px] font-bold opacity-60">{num}</span>
                    </div>
                  ) : (
                    <span>{num}</span>
                  )}
                </motion.button>
              )
            })}
          </div>

          {/* Floating Stake Win Modal on Match Collect */}
          <AnimatePresence>
            {winBanner && !inRound && (
              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.86 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.2 }}
                onClick={() => setWinBanner(null)}
                className="absolute left-1/2 top-1/2 z-30 flex min-w-[196px] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[var(--bg-panel)]/95 px-6 py-4 text-center shadow-[0_18px_48px_rgba(0,0,0,0.72),0_0_28px_rgba(0,231,1,0.34)] backdrop-blur-sm"
              >
                <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                  {formatMultiplier(winBanner.multiplier)}
                </span>
                <span className="my-2 h-px w-14 bg-[var(--border)]" aria-hidden="true" />
                <span className="text-sm font-extrabold tabular-nums text-[var(--text-primary)]">
                  {formatCredits(winBanner.payout)}
                </span>
                <span className="mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  {winBanner.matches} Gem Match{winBanner.matches === 1 ? '' : 'es'}
                </span>
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        {/* Stake Horizontal Hit-Tier Payout Ladder Bar with Probability Tooltip */}
        <div className="relative rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5">
          {payoutLadder.length === 0 ? (
            <div className="py-2 text-center text-xs font-bold text-[var(--text-muted)]">
              Select 1 – 10 numbers to view payout tiers &amp; hit probabilities
            </div>
          ) : (
            <>
              {/* Probability Tooltip for Hovered / Focused Tier */}
              <AnimatePresence>
                {hoveredTier !== null && payoutLadder[hoveredTier] && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.12 }}
                    className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[11px]"
                  >
                    <span className="font-bold text-[var(--text-secondary)]">
                      {payoutLadder[hoveredTier].hits} Hits · Payout{' '}
                      <strong className="text-[var(--accent-primary)] tabular-nums">
                        {payoutLadder[hoveredTier].mult.toFixed(2)}×
                      </strong>
                    </span>
                    <span className="font-bold text-[var(--text-secondary)] tabular-nums">
                      Hit Chance:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {payoutLadder[hoveredTier].probPct < 0.01
                          ? '<0.01%'
                          : `${payoutLadder[hoveredTier].probPct.toFixed(2)}%`}
                      </strong>
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Top Multiplier Row + Bottom Hit-Count Row */}
              <div
                className="grid gap-1.5"
                style={{ gridTemplateColumns: `repeat(${payoutLadder.length}, minmax(0, 1fr))` }}
              >
                {payoutLadder.map((tier, idx) => {
                  const isCurrentHit = drawIndex > 0 && matches === tier.hits
                  const isPaying = tier.mult > 0
                  return (
                    <button
                      key={tier.hits}
                      type="button"
                      onMouseEnter={() => setHoveredTier(idx)}
                      onMouseLeave={() => setHoveredTier(null)}
                      onFocus={() => setHoveredTier(idx)}
                      onBlur={() => setHoveredTier(null)}
                      title={`${tier.hits} hits: ${tier.mult.toFixed(2)}× (${tier.probPct.toFixed(3)}% chance)`}
                      className={`flex flex-col overflow-hidden rounded-lg border text-center transition ${
                        isCurrentHit
                          ? 'border-[#00e701] bg-[#00e701]/20 shadow-[0_0_16px_rgba(0,231,1,0.3)]'
                          : hoveredTier === idx
                            ? 'border-[var(--accent-secondary)] bg-[var(--bg-surface-hover)]'
                            : 'border-[var(--border)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      <span
                        className={`w-full py-1.5 text-[11px] font-black tabular-nums ${
                          isCurrentHit
                            ? 'text-[#00e701]'
                            : isPaying
                              ? 'text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {tier.mult.toFixed(2)}×
                      </span>
                      <span
                        className={`flex w-full items-center justify-center gap-0.5 border-t border-[var(--border)] py-1 text-[10px] font-extrabold tabular-nums ${
                          isCurrentHit
                            ? 'bg-[#00e701]/20 text-[#00e701]'
                            : 'bg-[var(--bg-canvas)]/70 text-[var(--text-secondary)]'
                        }`}
                      >
                        <span>{tier.hits}×</span>
                        <KenoGemIcon size="sm" />
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </GameWorkspace>
  )
}
