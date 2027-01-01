import { useEffect, useMemo, useState } from 'react'
import type { BetResult } from '../../core/types'
import { nextRoll, shuffle } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { lotteryMultiplier } from '../../core/gameMath'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { GridTileBoard, type GridTile, type GridTileKind } from '../../engines/grid'

const NUMBERS = Array.from({ length: 49 }, (_, index) => index + 1)
const TIERS = [['6 matches', '250,000x'], ['5 matches', '5,000x'], ['4 matches', '250x'], ['3 matches', '25x'], ['Bonus only', '7.80x']]

export function LotteryGame() {
  const [stake, setStake] = useState(10)
  const [ticket, setTicket] = useState<number[]>([])
  const [bonus, setBonus] = useState<number | null>(null)
  const [bonusMode, setBonusMode] = useState(false)
  const [active, setActive] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [drawNumbers, setDrawNumbers] = useState<number[]>([])
  const [revealedCount, setRevealedCount] = useState(0)
  const [message, setMessage] = useState('Choose six ticket numbers and one bonus ball.')
  const [results, setResults] = useState<BetResult[]>([])
  const balance = useWalletStore(state => state.balance)
  const placeStake = useWalletStore(state => state.placeStake)
  const creditReturn = useWalletStore(state => state.creditReturn)
  const drawn = drawNumbers.slice(0, revealedCount)
  const cells = useMemo<GridTile[]>(() => NUMBERS.map(number => {
    const isDrawn = drawn.includes(number)
    const isSelected = ticket.includes(number) || bonus === number
    const kind: GridTileKind = isDrawn ? 'ball' : isSelected ? 'gem' : 'number'
    return { id: number, kind, value: number, label: String(number), revealed: true, accent: isDrawn ? '#f2c95c' : isSelected ? '#38dca2' : '#385f55' }
  }), [bonus, drawn, ticket])

  const finish = (winning: number[]) => {
    const drawnMain = winning.slice(0, 6)
    const winningBonus = winning[6]
    const matches = ticket.filter(number => drawnMain.includes(number)).length
    const bonusHit = bonus !== null && bonus === winningBonus
    const multiplier = lotteryMultiplier(matches, bonusHit)
    const payout = round2(stake * multiplier)
    if (payout > 0) creditReturn(payout, 'lottery', { matches, bonusHit, multiplier })
    const result: BetResult = { id: `lottery-${Date.now()}`, game: 'lottery', stake, payout, net: payout - stake, multiplier, won: payout > 0, nonce: nextRoll('lottery:result').nonce, createdAt: Date.now(), meta: { matches, bonusHit, winningBonus } }
    setResults(previous => [result, ...previous].slice(0, 8))
    setActive(false); setDrawing(false)
    setMessage(payout > 0 ? `${matches} matches${bonusHit ? ' plus the bonus ball' : ''}. ${formatCredits(payout)} returned.` : 'Draw complete. Build a new ticket for the next practice draw.')
    playSound(payout > 0 ? 'win' : 'lose')
  }

  useEffect(() => {
    if (!drawing || drawNumbers.length < 7) return
    const timer = window.setTimeout(() => {
      const nextCount = revealedCount + 1
      setRevealedCount(nextCount); playSound('tick')
      if (nextCount >= 7) finish(drawNumbers)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [drawNumbers, drawing, revealedCount])

  const toggleNumber = (number: number) => {
    if (active || drawing) return
    if (bonusMode) {
      if (ticket.includes(number)) return
      setBonus(current => current === number ? null : number)
      return
    }
    if (bonus === number) return
    setTicket(current => current.includes(number) ? current.filter(value => value !== number) : current.length >= 6 ? current : [...current, number])
  }
  const quickPick = () => {
    if (active || drawing) return
    const picks = shuffle('lottery:quick-pick', NUMBERS)
    setTicket(picks.slice(0, 6).sort((a, b) => a - b)); setBonus(picks[6]); setBonusMode(false); playSound('click')
  }
  const clearTicket = () => {
    if (active || drawing) return
    setTicket([]); setBonus(null); setMessage('Ticket cleared. Choose six numbers and one bonus ball.'); playSound('click')
  }
  const start = (amount: number) => {
    if (ticket.length !== 6 || bonus === null) { setMessage('Select six numbers and a bonus ball before starting.'); playSound('click'); return }
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'lottery')) return
    setStake(safeStake); setDrawNumbers(shuffle('lottery:draw', NUMBERS).slice(0, 7)); setRevealedCount(0); setActive(true); setDrawing(true); setMessage('The crystal draw is revealing one ball at a time.'); playSound('spin')
  }

  return <GameWorkspace game="lottery" onPlay={start} activeRound={active} results={results} betDockChildren={<p className="text-xs text-slate-500">Six main numbers plus a bonus ball are compared with a seven-ball practice draw.</p>}>
    <div className="space-y-4">
      <div className="rounded-2xl border border-gold-400/20 bg-black/20 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs uppercase tracking-[.24em] text-gold-300">Crystal Lottery</p><p className="mt-1 text-sm text-slate-400">Build a six-number ticket, add a bonus ball, then watch the draw wave.</p></div><div className="text-right"><p className="text-xs text-slate-500">Ticket</p><p className="text-sm font-bold text-gold-100">{ticket.length}/6 · Bonus {bonus ?? '—'}</p></div></div></div>
      <div className="flex flex-wrap gap-2"><button type="button" onClick={quickPick} disabled={active} className="rounded-lg bg-emerald-400 px-3 py-2 text-xs font-bold text-obsidian-950 disabled:opacity-40">Quick Pick</button><button type="button" onClick={clearTicket} disabled={active} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 disabled:opacity-40">Clear</button><button type="button" onClick={() => setBonusMode(current => !current)} disabled={active} className={`rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-40 ${bonusMode ? 'border-gold-300/60 bg-gold-300/15 text-gold-100' : 'border-white/10 text-slate-300'}`}>{bonusMode ? 'Selecting Bonus Ball' : 'Select Bonus Ball'}</button></div>
      <GridTileBoard rows={7} columns={7} game="lottery" cells={cells} onTileClick={index => toggleNumber(index + 1)} />
      <div className="flex flex-wrap items-center justify-center gap-2" aria-live="polite"><span className="text-xs uppercase tracking-[.18em] text-slate-500">Revealed</span>{drawn.map(number => <span key={number} className="grid h-9 w-9 place-items-center rounded-full border border-gold-300/70 bg-gold-300/15 text-sm font-black text-gold-100">{number}</span>)}{drawing && <span className="text-xs text-emerald-200">Ball {revealedCount}/7</span>}</div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{TIERS.map(([label, value]) => <div key={label} className="rounded-xl border border-white/10 bg-black/20 p-2 text-center"><p className="text-[10px] text-slate-500">{label}</p><p className="mt-1 text-sm font-bold text-emerald-200">{value}</p></div>)}</div>
      <p className="text-center text-sm text-slate-400">{message}</p>
    </div>
  </GameWorkspace>
}
