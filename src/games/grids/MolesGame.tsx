import { useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { MOLES_BOMB_PROB, MOLES_MAX_HITS, molesMultiplier } from '../../core/gameMath'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { GridTileBoard, type GridTile, type GridTileKind } from '../../engines/grid'

const EMPTY_GRID: GridTile[] = Array.from({ length: 9 }, (_, index) => ({ id: index, kind: 'hidden' }))
const STREAK_LADDER = Array.from({ length: MOLES_MAX_HITS }, (_, index) => molesMultiplier(index + 1))

export function MolesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [cells, setCells] = useState<GridTile[]>(EMPTY_GRID)
  const [hits, setHits] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [message, setMessage] = useState('Whack glowing gems and dodge the hidden bombs.')
  const [results, setResults] = useState<BetResult[]>([])

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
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
      confetti({ particleCount: 70, spread: 68, origin: { y: 0.58 } })
    } else {
      setWinBurst(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'moles')) return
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
    const bomb = nextFloat(`moles:bomb:${index}:${revealedCount}`) < MOLES_BOMB_PROB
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
    const nextMultiplier = molesMultiplier(nextHits)
    setHits(nextHits)
    setMultiplier(nextMultiplier)
    if (nextHits >= MOLES_MAX_HITS || nextCells.every((cell) => cell.revealed)) {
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

  return (
    <GameWorkspace
      game="moles"
      onPlay={start}
      activeRound={active}
      onCashOut={hits > 0 ? cashOut : undefined}
      supportsAuto={false}
      results={results}
      betDockChildren={
        <p className="text-xs text-[#7f94a8]">
          Nine tiles hide gems and bombs. Collect after any gem hit to lock in your streak multiplier.
        </p>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2f4553] bg-[#0f212e] p-4">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#ffce00]">Moles Arcade</p>
            <p className="mt-1 text-sm text-[#b1bad3]">Whack a gem, dodge a bomb, and climb the 6-hit ladder.</p>
          </div>
          <motion.div
            key={multiplier}
            initial={{ scale: 0.8 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 380, damping: 18 }}
            className="rounded-xl border border-[#00e701]/40 bg-[#00e701]/10 px-4 py-2 text-right"
          >
            <p className="text-[10px] font-bold uppercase text-[#7f94a8]">Streak ({hits}/6)</p>
            <p className="text-2xl font-black text-[#00e701] tabular-nums">{formatMultiplier(multiplier)}</p>
          </motion.div>
        </div>

        {/* 6-Hit Multiplier Badges */}
        <div className="grid grid-cols-6 gap-1.5">
          {STREAK_LADDER.map((mult, idx) => {
            const reached = idx < hits
            const next = active && idx === hits
            return (
              <motion.div
                key={mult}
                animate={reached ? { scale: [1, 1.1, 1] } : { scale: 1 }}
                className={`rounded-xl border py-1.5 text-center transition ${
                  reached
                    ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                    : next
                      ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00]'
                      : 'border-[#2f4553] bg-[#0f212e] text-[#7f94a8]'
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

        <AnimatePresence>
          {winBurst && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[#00e701]/50 bg-[#00e701]/15 px-4 py-2 text-xs font-black text-[#00e701]"
            >
              <Sparkles className="h-4 w-4" /> Gem Streak Collected · {winBurst}
            </motion.div>
          )}
        </AnimatePresence>

        <p className="text-center text-sm text-[#b1bad3]" aria-live="polite">
          {message}
        </p>
      </div>
    </GameWorkspace>
  )
}
