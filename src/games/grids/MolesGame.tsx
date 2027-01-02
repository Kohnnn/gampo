import { useEffect, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-moles') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}
import { GridTileBoard, type GridTile, type GridTileKind } from '../../engines/grid'

const EMPTY_GRID: GridTile[] = Array.from({ length: 9 }, (_, index) => ({ id: index, kind: 'hidden' }))
const STREAK_LADDER = [1.32, 1.64, 1.96, 2.28, 2.6, 2.92]

export function MolesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [cells, setCells] = useState<GridTile[]>(EMPTY_GRID)
  const [hits, setHits] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [message, setMessage] = useState('Whack glowing gems and dodge the hidden bombs.')
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const oddsMode = oddsModeStore((state) => state.mode)
  const streakLadder = useMemo(
    () => STREAK_LADDER.map((m) => oddsPayoutMultiplier(m, 0.96, oddsMode)),
    [oddsMode],
  )
  const effectiveBombChance = Math.max(0.05, round2(1 - oddsWinChance(1 - 0.24, oddsMode)))
  const revealedCount = useMemo(() => cells.filter((cell) => cell.revealed).length, [cells])

  const finish = (payout: number, won: boolean, text: string) => {
    const result: BetResult = {
      id: `moles-${Date.now()}`,
      game: 'moles',
      stake,
      payout: round2(payout),
      net: round2(payout - stake),
      multiplier: round2(payout / Math.max(0.01, stake)),
      won,
      nonce: nextRoll('moles:result').nonce,
      createdAt: Date.now(),
    }
    setResults((previous) => [result, ...previous].slice(0, 10))
    setActive(false)
    setMessage(text)
    if (won && payout > 0) {
      setWinBurst(`+${formatCredits(round2(payout))}`)
      const mult = round2(payout / Math.max(0.01, stake))
      if (mult >= getBigWinThreshold('moles')) {
        setBigWin({ amount: round2(payout), multiplier: mult })
      } else {
        confetti({ particleCount: 70, spread: 68, origin: { y: 0.58 } })
      }
    } else {
      setWinBurst(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'moles')) return
    setBigWin(null)
    setStake(safeStake)
    setCells(EMPTY_GRID.map((cell, index) => ({ ...cell, id: index, revealed: false })))
    setHits(0)
    setMultiplier(1)
    setWinBurst(null)
    setActive(true)
    setMessage('Pick a tile. Every gem raises the streak multiplier.')
    playSound('chip')
  }

  const reveal = (index: number) => {
    if (!active || cells[index]?.revealed) return
    const bomb = nextFloat(`moles:bomb:${index}:${revealedCount}`) < effectiveBombChance
    const kind: GridTileKind = bomb ? 'bomb' : 'gem'
    const nextCells: GridTile[] = cells.map((cell, cellIndex): GridTile =>
      cellIndex === index ? { ...cell, revealed: true, kind, label: bomb ? 'BOMB' : 'GEM' } : cell,
    )
    setCells(nextCells)
    if (bomb) {
      playSound('explode')
      finish(0, false, 'A bomb tile ended the streak. Place a new practice stake to retry.')
      return
    }
    playSound('win')
    const nextHits = hits + 1
    const nextMultiplier = streakLadder[Math.min(streakLadder.length - 1, nextHits - 1)] ?? round2(1 + nextHits * 0.32)
    setHits(nextHits)
    setMultiplier(nextMultiplier)
    if (nextHits >= 6 || nextCells.every((cell) => cell.revealed)) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'moles', { multiplier: nextMultiplier, reason: 'clear' })
      playSound('bigwin')
      finish(payout, true, `Perfect gem streak at ${formatMultiplier(nextMultiplier)}!`)
      return
    }
    setMessage(`Gem #${nextHits} found! ${formatCredits(round2(stake * nextMultiplier))} ready to collect.`)
  }

  const cashOut = () => {
    if (!active || hits === 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'moles', { multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Gem streak secured at ${formatMultiplier(multiplier)}.`)
  }

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (active && hits > 0) {
      cashOut()
      return
    }
    if (!active) {
      start(readDockStake(stake))
    }
  }, Boolean(bigWin) || !active || hits > 0)

  return (
    <GameWorkspace
      game="moles"
      onPlay={start}
      activeRound={active}
      onCashOut={hits > 0 ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={streakLadder[Math.min(streakLadder.length - 1, hits)]}
      results={results}
      betDockChildren={
        <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
          <span className="text-[var(--text-muted)]">Gem Streak</span>
          <strong className="font-black text-[var(--accent-primary)] tabular-nums">
            {hits}/6 · {formatMultiplier(multiplier)}
          </strong>
        </div>
      }
    >
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <motion.span
            key={multiplier}
            initial={{ scale: 0.9 }}
            animate={{ scale: 1 }}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/12 px-3.5 py-1 text-xs font-black text-[var(--accent-primary)] tabular-nums"
          >
            {formatMultiplier(multiplier)} · {hits}/6 Gems
          </motion.span>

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

        {/* 6-Hit Multiplier Badges */}
        <div className="grid grid-cols-6 gap-1.5">
          {streakLadder.map((mult, idx) => {
            const reached = idx < hits
            const next = active && idx === hits
            return (
              <motion.div
                key={mult}
                animate={reached ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                className={`rounded-xl border py-1.5 text-center transition ${
                  reached
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                    : next
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-muted)]'
                }`}
              >
                <p className="text-[9px] font-bold uppercase">Hit {idx + 1}</p>
                <p className="text-xs font-black tabular-nums">{mult.toFixed(2)}×</p>
              </motion.div>
            )
          })}
        </div>

        <GridTileBoard
          rows={3}
          columns={3}
          game="moles"
          cells={cells}
          cashOutLabel={active ? `COLLECT ${formatMultiplier(multiplier)}` : 'Collect Return'}
          cashOutMultiplier={multiplier}
          onCashOut={active && hits > 0 ? cashOut : undefined}
          onTileClick={reveal}
        />

        <div className="flex h-9 items-center justify-center overflow-hidden">
          <AnimatePresence>
            {winBurst && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 px-4 py-1.5 text-xs font-black text-[var(--accent-primary)]"
              >
                <Sparkles className="h-4 w-4" /> Gem Streak Collected · {winBurst}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <p className="text-center text-xs font-semibold text-[var(--text-secondary)]" aria-live="polite">
          {message}
        </p>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="moles"
        gameTitle="Moles"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
