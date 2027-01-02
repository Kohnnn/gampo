import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextRoll, shuffle } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { GridTileBoard, type GridTile, type GridTileKind } from '../../engines/grid'

const NUMBERS = Array.from({ length: 49 }, (_, index) => index + 1)
const BASE_TIERS: ReadonlyArray<[string, number]> = [
  ['6 matches', 25],
  ['5 matches', 5],
  ['4 matches', 2],
  ['3 matches', 1],
  ['Bonus only', 1.5],
]

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-lottery') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function LotteryGame() {
  const [stake, setStake] = useState(10)
  const [ticket, setTicket] = useState<number[]>([])
  const [bonus, setBonus] = useState<number | null>(null)
  const [bonusMode, setBonusMode] = useState(false)
  const [active, setActive] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [drawNumbers, setDrawNumbers] = useState<number[]>([])
  const [revealedCount, setRevealedCount] = useState(0)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [message, setMessage] = useState('Choose six ticket numbers and one bonus ball.')
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const tiers = useMemo(
    () => BASE_TIERS.map(([label, mult]) => [label, `${oddsPayoutMultiplier(mult, 0.95, oddsMode).toFixed(2)}×`] as const),
    [oddsMode],
  )
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const activeTicketRef = useRef<{ ticket: number[]; bonus: number | null }>({ ticket: [], bonus: null })
  const drawn = drawNumbers.slice(0, revealedCount)

  const cells = useMemo<GridTile[]>(
    () =>
      NUMBERS.map((number) => {
        const isDrawn = drawn.includes(number)
        const isSelected = ticket.includes(number) || bonus === number
        const kind: GridTileKind = isDrawn ? 'ball' : isSelected ? 'gem' : 'number'
        return {
          id: number,
          kind,
          value: number,
          label: String(number),
          revealed: true,
          accent: isDrawn && isSelected ? '#00e701' : isDrawn ? '#ffce00' : isSelected ? '#1475e1' : '#2f4553',
        }
      }),
    [bonus, drawn, ticket],
  )

  const finish = useCallback(
    (winning: number[]) => {
      const drawnMain = winning.slice(0, 6)
      const winningBonus = winning[6]
      const currentTicket = activeTicketRef.current.ticket.length === 6 ? activeTicketRef.current.ticket : ticket
      const currentBonus = activeTicketRef.current.bonus ?? bonus
      const matches = currentTicket.filter((number) => drawnMain.includes(number)).length
      const bonusHit = currentBonus !== null && currentBonus === winningBonus
      const baseMultiplier =
        matches >= 6 ? 25 : matches === 5 ? 5 : matches === 4 ? 2 : matches === 3 ? 1 : bonusHit ? 1.5 : 0
      const multiplier = baseMultiplier > 0 ? oddsPayoutMultiplier(baseMultiplier, 0.95, oddsMode) : 0
      const payout = round2(stake * multiplier)
      const net = round2(payout - stake)
      const bigWinThreshold = getBigWinThreshold('lottery')
      if (payout > 0) {
        creditReturn(payout, 'lottery', { matches, bonusHit, multiplier })
        setWinBurst(`${matches} Match${matches === 1 ? '' : 'es'}${bonusHit ? ' + Bonus' : ''} · +${formatCredits(payout)}`)
        if (multiplier >= bigWinThreshold) {
          setBigWin({ amount: payout, multiplier })
        } else {
          confetti({ particleCount: 90, spread: 75, origin: { y: 0.55 } })
        }
      } else {
        setWinBurst(null)
      }
      const result: BetResult = {
        id: `lottery-${Date.now()}`,
        game: 'lottery',
        stake,
        payout,
        net,
        multiplier,
        won: payout > 0,
        nonce: nextRoll('lottery:result').nonce,
        createdAt: Date.now(),
        meta: { matches, bonusHit, winningBonus },
      }
      setResults((previous) => [result, ...previous].slice(0, 10))
      setActive(false)
      setDrawing(false)
      setMessage(
        payout > 0
          ? `${matches} matches${bonusHit ? ' plus the bonus ball' : ''}! ${formatCredits(payout)} returned.`
          : 'Draw complete. Build a new ticket for the next practice draw.',
      )
      playSound(payout > 0 ? (multiplier >= bigWinThreshold ? 'bigwin' : 'win') : 'lose')
      const resolve = autoResolveRef.current
      if (resolve) {
        autoResolveRef.current = null
        resolve({ profit: net, won: payout >= stake })
      }
    },
    [bonus, creditReturn, oddsMode, stake, ticket],
  )

  useEffect(() => {
    if (!drawing || drawNumbers.length < 7) return
    const timer = window.setTimeout(() => {
      const nextCount = revealedCount + 1
      setRevealedCount(nextCount)
      playSound('tick')
      if (nextCount >= 7) finish(drawNumbers)
    }, turboMode ? 55 : 260)
    return () => window.clearTimeout(timer)
  }, [drawNumbers, drawing, finish, revealedCount, turboMode])

  const toggleNumber = (number: number) => {
    if (active || drawing) return
    if (bonusMode) {
      setBonus((current) => (current === number ? null : number))
      return
    }
    setTicket((current) =>
      current.includes(number) ? current.filter((value) => value !== number) : current.length >= 6 ? current : [...current, number],
    )
  }

  const quickPick = () => {
    if (active || drawing) return
    const picks = shuffle('lottery:quick-pick', NUMBERS)
    setTicket(picks.slice(0, 6).sort((a, b) => a - b))
    setBonus(picks[6])
    setBonusMode(false)
    playSound('click')
  }

  const clearTicket = () => {
    if (active || drawing) return
    setTicket([])
    setBonus(null)
    setWinBurst(null)
    setMessage('Ticket cleared. Choose six numbers and one bonus ball.')
    playSound('click')
  }

  const start = useCallback(
    (amount: number) => {
      if (active || drawing) return false
      let currentTicket = ticket
      let currentBonus = bonus
      if (currentTicket.length !== 6 || currentBonus === null) {
        const picks = shuffle('lottery:auto-pick', NUMBERS)
        currentTicket = picks.slice(0, 6).sort((a, b) => a - b)
        currentBonus = picks[6]
        setTicket(currentTicket)
        setBonus(currentBonus)
        setBonusMode(false)
      }
      const safeStake = Math.max(1, Math.min(amount, balance))
      if (!placeStake(safeStake, 'lottery')) return false
      setBigWin(null)
      lastStakeRef.current = safeStake
      activeTicketRef.current = { ticket: currentTicket, bonus: currentBonus }
      setWinBurst(null)
      setStake(safeStake)
      setDrawNumbers(shuffle('lottery:draw', NUMBERS).slice(0, 7))
      setRevealedCount(0)
      setActive(true)
      setDrawing(true)
      setMessage('Crystal draw in progress — balls revealing one by one.')
      playSound('spin')
      return true
    },
    [active, balance, bonus, drawing, placeStake, ticket],
  )

  const handleAutoTick = useCallback(async () => {
    const amount = readDockStake(lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!start(amount)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [start])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    start(readDockStake(lastStakeRef.current))
  }, Boolean(bigWin) || (!active && !drawing))

  return (
    <GameWorkspace
      game="lottery"
      onPlay={(amount) => start(amount)}
      activeRound={active}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={oddsPayoutMultiplier(25, 0.95, oddsMode)}
      results={results}
      betDockChildren={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)]">Ticket</span>
            <strong className="font-black text-[var(--accent-gold)] tabular-nums">
              {ticket.length}/6 · B: {bonus ?? '—'}
            </strong>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={quickPick}
              disabled={active}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-xs font-extrabold text-[var(--accent-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
            >
              Quick Pick
            </button>
            <button
              type="button"
              onClick={clearTicket}
              disabled={active}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] py-2 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              Clear
            </button>
          </div>
          <button
            type="button"
            onClick={() => setBonusMode((current) => !current)}
            disabled={active}
            className={`w-full rounded-lg border py-2 text-xs font-extrabold transition disabled:opacity-40 ${
              bonusMode
                ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
            }`}
          >
            {bonusMode ? 'Picking Bonus Ball…' : 'Select Bonus Ball'}
          </button>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-bold text-[var(--text-secondary)] tabular-nums">
            Ticket {ticket.length}/6 · Bonus <strong className="text-[var(--accent-gold)]">{bonus ?? '—'}</strong>
          </span>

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
                {item.multiplier.toFixed(1)}×
              </span>
            ))}
          </div>
        </div>

        <GridTileBoard rows={7} columns={7} game="lottery" cells={cells} onTileClick={(index) => toggleNumber(index + 1)} cashOutLabel="" />

        {/* Animated Drawn Ball Ribbon */}
        <div className="flex min-h-[48px] flex-wrap items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2" aria-live="polite">
          <span className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[var(--text-muted)]">Revealed</span>
          <AnimatePresence>
            {drawn.map((number, idx) => {
              const isBonusBall = idx === 6
              const isHit = isBonusBall ? bonus === number : ticket.includes(number)
              return (
                <motion.span
                  key={`${number}-${idx}`}
                  initial={{ opacity: 0, scale: 0.4, y: -12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 18 }}
                  className={`grid h-9 w-9 place-items-center rounded-full border-2 text-sm font-black tabular-nums ${
                    isHit
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                      : isBonusBall
                        ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                        : 'border-[var(--accent-secondary)]/60 bg-[var(--accent-secondary)]/15 text-[var(--text-primary)]'
                  }`}
                >
                  {number}
                </motion.span>
              )
            })}
          </AnimatePresence>
          {drawing && <span className="text-xs font-bold text-[var(--accent-primary)]">Ball {revealedCount}/7</span>}
        </div>

        <div className="flex h-9 items-center justify-center overflow-hidden">
          <AnimatePresence>
            {winBurst && !drawing && (
              <motion.div
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 px-4 py-1.5 text-xs font-black text-[var(--accent-primary)]"
              >
                <Sparkles className="h-4 w-4" /> {winBurst}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {tiers.map(([label, value]) => (
            <div key={label} className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2 text-center">
              <p className="text-[10px] font-semibold text-[var(--text-muted)]">{label}</p>
              <p className="mt-0.5 text-sm font-black text-[var(--accent-primary)] tabular-nums">{value}</p>
            </div>
          ))}
        </div>

        <p className="text-center text-xs font-semibold text-[var(--text-secondary)]">{message}</p>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="lottery"
        gameTitle="Lottery"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
