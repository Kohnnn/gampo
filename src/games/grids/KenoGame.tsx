import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import { GameWorkspace } from '../../ui'
import { GridTileBoard, type GridTile } from '../../engines/grid'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type KenoRisk = 'low' | 'medium' | 'high'
const riskLabels: Record<KenoRisk, string> = { low: 'Low', medium: 'Med', high: 'High' }

const payoutFor = (risk: KenoRisk, picked: number, matches: number) => {
  if (matches === 0) return 0
  const base = risk === 'low' ? 0.35 : risk === 'medium' ? 0.5 : 0.75
  return round2(Math.max(0, (matches * matches * base) / Math.max(1, picked / 2)))
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function KenoGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const [selected, setSelected] = useState<number[]>([])
  const [risk, setRisk] = useState<KenoRisk>('medium')
  const [inRound, setInRound] = useState(false)
  const [balls, setBalls] = useState<number[]>([])
  const [drawIndex, setDrawIndex] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [winBurst, setWinBurst] = useState<{ payout: number; multiplier: number; matches: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const activePicksRef = useRef<number[]>([])

  const drawn = balls.slice(0, drawIndex)
  const matches = selected.filter((number) => drawn.includes(number)).length
  const liveMultiplier = matches > 0 ? payoutFor(risk, selected.length || 1, matches) : 0

  useEffect(() => {
    if (!inRound || drawIndex >= 10) return undefined
    const timer = window.setInterval(() => {
      setDrawIndex((current) => {
        const next = current + 1
        playSound('tick')
        if (next >= 10) {
          const finalBalls = balls.slice(0, 10)
          const picks = activePicksRef.current.length ? activePicksRef.current : selected
          const finalMatches = picks.filter((number) => finalBalls.includes(number)).length
          const finalMultiplier = payoutFor(risk, picks.length || 1, finalMatches)
          const payout = round2(roundStake * finalMultiplier)
          const net = round2(payout - roundStake)
          if (payout > 0) {
            creditReturn(payout, 'keno', { risk, picked: picks.length, matches: finalMatches })
            setWinBurst({ payout, multiplier: finalMultiplier, matches: finalMatches })
            if (finalMultiplier >= 3) {
              playSound('bigwin')
              confetti({ particleCount: 70, spread: 65, origin: { y: 0.6 } })
            } else {
              playSound('win')
            }
          } else {
            setWinBurst(null)
            playSound('lose')
          }
          const result: BetResult = {
            id: `keno-${Date.now()}-${results.length}`,
            game: 'keno',
            stake: roundStake,
            payout,
            net,
            multiplier: finalMultiplier,
            won: payout > 0,
            createdAt: Date.now(),
            meta: { risk, picked: picks.length, matches: finalMatches },
          }
          setResults((currentResults) => [result, ...currentResults].slice(0, 10))
          setInRound(false)

          const resolver = autoResolveRef.current
          if (resolver) {
            autoResolveRef.current = null
            resolver({ profit: net, won: payout >= roundStake })
          }
        }
        return next
      })
    }, turboMode ? 45 : 175)
    return () => window.clearInterval(timer)
  }, [balls, creditReturn, drawIndex, inRound, risk, roundStake, selected, results.length, turboMode])

  const cells = useMemo<GridTile[]>(
    () =>
      Array.from({ length: 40 }, (_, index) => {
        const number = index + 1
        const isDrawn = drawn.includes(number)
        const isSelected = selected.includes(number)
        return {
          id: number,
          kind: isDrawn ? 'ball' : isSelected ? 'gem' : 'hidden',
          label: String(number),
          revealed: isDrawn || isSelected,
          disabled: inRound,
          accent: isDrawn && isSelected ? '#00e701' : isDrawn ? '#ffce00' : isSelected ? '#1475e1' : undefined,
        }
      }),
    [drawn, inRound, selected],
  )

  const toggleNumber = (index: number) => {
    if (inRound) return
    const number = index + 1
    setSelected((current) =>
      current.includes(number) ? current.filter((value) => value !== number) : current.length < 10 ? [...current, number] : current,
    )
    playSound('click')
  }

  const quickPick = useCallback(() => {
    if (inRound) return []
    const picks = shuffle(
      'keno:quick-pick',
      Array.from({ length: 40 }, (_, index) => index + 1),
    )
      .slice(0, Math.max(1, selected.length || 5))
      .sort((a, b) => a - b)
    setSelected(picks)
    playSound('spin')
    return picks
  }, [inRound, selected.length])

  const clearPick = () => {
    if (!inRound) {
      setSelected([])
      setWinBurst(null)
      playSound('click')
    }
  }

  const startRound = useCallback(
    (stake: number, allowAutoQuickPick = false) => {
      if (inRound) return false
      let picks = selected
      if (picks.length < 1) {
        if (!allowAutoQuickPick) return false
        picks = quickPick()
      }
      if (!placeStake(stake, 'keno')) return false
      lastStakeRef.current = stake
      activePicksRef.current = picks
      setWinBurst(null)
      setRoundStake(stake)
      setBalls(shuffle('keno:draw', Array.from({ length: 40 }, (_, index) => index + 1)).slice(0, 10))
      setDrawIndex(0)
      setInRound(true)
      playSound('deal')
      return true
    },
    [inRound, placeStake, quickPick, selected],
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

  // Payout preview ladder for current selection count
  const payoutLadder = useMemo(() => {
    const count = Math.max(1, selected.length)
    return Array.from({ length: Math.min(count, 6) }, (_, idx) => {
      const m = idx + 1
      return { matches: m, mult: payoutFor(risk, count, m) }
    })
  }, [risk, selected.length])

  const expectedMultiplier = payoutLadder[payoutLadder.length - 1]?.mult ?? 2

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
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs text-[#b1bad3]">
            <span>Crystal picks</span>
            <strong className="text-[#00e701] tabular-nums">{selected.length}/10</strong>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(Object.keys(riskLabels) as KenoRisk[]).map((key) => (
              <button
                key={key}
                type="button"
                disabled={inRound}
                onClick={() => setRisk(key)}
                className={`rounded-lg border px-2 py-2 text-[11px] font-bold transition ${
                  risk === key
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3]'
                }`}
              >
                {riskLabels[key]}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={inRound}
              onClick={() => quickPick()}
              className="rounded-lg border border-[#ffce00]/45 bg-[#ffce00]/10 px-2 py-2 text-xs font-bold text-[#ffce00]"
            >
              Quick Pick
            </button>
            <button
              type="button"
              disabled={inRound}
              onClick={clearPick}
              className="rounded-lg border border-[#2f4553] bg-[#0f212e] px-2 py-2 text-xs font-bold text-[#b1bad3]"
            >
              Clear
            </button>
          </div>
          <p className="text-[10px] text-[#7f94a8]">Pick 1–10 tiles or hit Play for instant Quick Pick.</p>
        </div>
      }
    >
      <div className="relative mx-auto w-full max-w-3xl space-y-3 rounded-2xl border border-[#2f4553] bg-[#0f212e]/95 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-[#b1bad3] tabular-nums">10-Ball Draw Wave · {drawIndex}/10</span>
          <motion.span
            key={`${matches}-${liveMultiplier}`}
            initial={{ scale: 0.85 }}
            animate={{ scale: 1 }}
            className="rounded-full border border-[#00e701]/40 bg-[#00e701]/15 px-3 py-1 font-extrabold text-[#00e701] tabular-nums"
          >
            {matches} matches · {formatMultiplier(liveMultiplier)}
          </motion.span>
        </div>

        <GridTileBoard rows={5} columns={8} cells={cells} game="keno" onTileClick={toggleNumber} cashOutLabel="" />

        {/* Multiplier Step Badges */}
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
          {payoutLadder.map((tier) => {
            const hit = matches === tier.matches
            return (
              <motion.div
                key={tier.matches}
                animate={hit ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                className={`rounded-xl border px-2 py-1.5 text-center transition ${
                  hit
                    ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701] shadow-[0_0_14px_rgba(0,231,1,0.25)]'
                    : 'border-[#2f4553] bg-[#1a2c38] text-[#b1bad3]'
                }`}
              >
                <p className="text-[10px] font-bold uppercase opacity-75">{tier.matches} Hit</p>
                <p className="text-xs font-black tabular-nums">{formatMultiplier(tier.mult)}</p>
              </motion.div>
            )
          })}
        </div>

        {/* Win Burst Feedback */}
        <AnimatePresence>
          {winBurst && !inRound && (
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0 }}
              className="flex items-center justify-center gap-2 rounded-xl border border-[#00e701]/50 bg-[#00e701]/15 px-4 py-2.5 text-xs font-black text-[#00e701]"
            >
              <Sparkles className="h-4 w-4" />
              {winBurst.matches} Matches! {formatMultiplier(winBurst.multiplier)} · +{formatCredits(winBurst.payout)}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </GameWorkspace>
  )
}
