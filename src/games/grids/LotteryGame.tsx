import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextRoll, shuffle } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { GridTileBoard, type GridTile, type GridTileKind } from '../../engines/grid'

const NUMBERS = Array.from({ length: 49 }, (_, index) => index + 1)
const TIERS = [
  ['6 matches', '25.00×'],
  ['5 matches', '5.00×'],
  ['4 matches', '2.00×'],
  ['3 matches', '1.00×'],
  ['Bonus only', '1.50×'],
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
  const [message, setMessage] = useState('Choose six ticket numbers and one bonus ball.')
  const [results, setResults] = useState<BetResult[]>([])

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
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
      const multiplier =
        matches >= 6 ? 25 : matches === 5 ? 5 : matches === 4 ? 2 : matches === 3 ? 1 : bonusHit ? 1.5 : 0
      const payout = round2(stake * multiplier)
      const net = round2(payout - stake)
      if (payout > 0) {
        creditReturn(payout, 'lottery', { matches, bonusHit, multiplier })
        setWinBurst(`${matches} Match${matches === 1 ? '' : 'es'}${bonusHit ? ' + Bonus' : ''} · +${formatCredits(payout)}`)
        confetti({ particleCount: 90, spread: 75, origin: { y: 0.55 } })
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
      playSound(payout > 0 ? (multiplier >= 5 ? 'bigwin' : 'win') : 'lose')
      const resolve = autoResolveRef.current
      if (resolve) {
        autoResolveRef.current = null
        resolve({ profit: net, won: payout >= stake })
      }
    },
    [bonus, creditReturn, stake, ticket],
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

  return (
    <GameWorkspace
      game="lottery"
      onPlay={(amount) => start(amount)}
      activeRound={active}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={25}
      results={results}
      betDockChildren={
        <p className="text-xs text-[#7f94a8]">
          Six main numbers plus one bonus ball compared against a seven-ball practice draw.
        </p>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2f4553] bg-[#0f212e] p-4">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#ffce00]">Crystal Lottery</p>
            <p className="mt-1 text-sm text-[#b1bad3]">Build a 6-number ticket, add a bonus ball, then watch the draw wave.</p>
          </div>
          <div className="rounded-xl border border-[#2f4553] bg-[#1a2c38] px-3.5 py-2 text-right">
            <p className="text-[10px] font-bold uppercase text-[#7f94a8]">Ticket</p>
            <p className="text-sm font-black text-[#ffce00] tabular-nums">
              {ticket.length}/6 · Bonus {bonus ?? '—'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={quickPick}
            disabled={active}
            className="rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black text-[#0f212e] transition hover:brightness-110 disabled:opacity-40"
          >
            Quick Pick
          </button>
          <button
            type="button"
            onClick={clearTicket}
            disabled={active}
            className="rounded-xl border border-[#2f4553] bg-[#0f212e] px-3.5 py-2 text-xs font-bold text-[#b1bad3] hover:text-white disabled:opacity-40"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => setBonusMode((current) => !current)}
            disabled={active}
            className={`rounded-xl border px-3.5 py-2 text-xs font-extrabold transition disabled:opacity-40 ${
              bonusMode
                ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00]'
                : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3]'
            }`}
          >
            {bonusMode ? 'Selecting Bonus Ball…' : 'Select Bonus Ball'}
          </button>
        </div>

        <GridTileBoard rows={7} columns={7} game="lottery" cells={cells} onTileClick={(index) => toggleNumber(index + 1)} cashOutLabel="" />

        {/* Animated Drawn Ball Ribbon */}
        <div className="flex min-h-[48px] flex-wrap items-center justify-center gap-2 rounded-xl border border-[#2f4553] bg-[#0f212e] px-3 py-2" aria-live="polite">
          <span className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#7f94a8]">Revealed</span>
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
                      ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701] shadow-[0_0_16px_rgba(0,231,1,0.3)]'
                      : isBonusBall
                        ? 'border-[#ffce00] bg-[#ffce00]/20 text-[#ffce00]'
                        : 'border-[#1475e1]/60 bg-[#1475e1]/15 text-white'
                  }`}
                >
                  {number}
                </motion.span>
              )
            })}
          </AnimatePresence>
          {drawing && <span className="text-xs font-bold text-[#00e701]">Ball {revealedCount}/7</span>}
        </div>

        <AnimatePresence>
          {winBurst && !drawing && (
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[#00e701]/50 bg-[#00e701]/15 px-4 py-2 text-xs font-black text-[#00e701]"
            >
              <Sparkles className="h-4 w-4" /> {winBurst}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {TIERS.map(([label, value]) => (
            <div key={label} className="rounded-xl border border-[#2f4553] bg-[#0f212e] p-2 text-center">
              <p className="text-[10px] font-semibold text-[#7f94a8]">{label}</p>
              <p className="mt-0.5 text-sm font-black text-[#00e701] tabular-nums">{value}</p>
            </div>
          ))}
        </div>

        <p className="text-center text-sm text-[#b1bad3]">{message}</p>
      </div>
    </GameWorkspace>
  )
}
