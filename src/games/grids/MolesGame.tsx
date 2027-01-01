import { useMemo, useState } from 'react'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { MOLES_BOMB_PROB, MOLES_MAX_HITS, molesMultiplier } from '../../core/gameMath'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { GridTileBoard, type GridTile, type GridTileKind } from '../../engines/grid'

const EMPTY_GRID: GridTile[] = Array.from({ length: 9 }, (_, index) => ({ id: index, kind: 'hidden' }))

export function MolesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [cells, setCells] = useState<GridTile[]>(EMPTY_GRID)
  const [hits, setHits] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [message, setMessage] = useState('Whack glowing gems and avoid the hidden bombs.')
  const [results, setResults] = useState<BetResult[]>([])
  const balance = useWalletStore(state => state.balance)
  const placeStake = useWalletStore(state => state.placeStake)
  const creditReturn = useWalletStore(state => state.creditReturn)
  const revealedCount = useMemo(() => cells.filter(cell => cell.revealed).length, [cells])

  const finish = (payout: number, won: boolean, text: string) => {
    const result: BetResult = { id: `moles-${Date.now()}`, game: 'moles', stake, payout, net: payout - stake, multiplier: payout / Math.max(0.01, stake), won, nonce: nextRoll('moles:result').nonce, createdAt: Date.now() }
    setResults(previous => [result, ...previous].slice(0, 8))
    setActive(false)
    setMessage(text)
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'moles')) return
    setStake(safeStake)
    setCells(EMPTY_GRID.map((cell, index) => ({ ...cell, id: index, revealed: false })))
    setHits(0)
    setMultiplier(1)
    setActive(true)
    setMessage('Pick a tile. Every gem raises the return.')
    playSound('chip')
  }

  const reveal = (index: number) => {
    if (!active || cells[index]?.revealed) return
    const bomb = nextFloat(`moles:bomb:${index}:${revealedCount}`) < MOLES_BOMB_PROB
    const kind: GridTileKind = bomb ? 'bomb' : 'gem'
    const nextCells: GridTile[] = cells.map((cell, cellIndex): GridTile => cellIndex === index ? { ...cell, revealed: true, kind, label: bomb ? 'BOMB' : 'GEM' } : cell)
    setCells(nextCells)
    if (bomb) {
      playSound('explode')
      finish(0, false, 'A bomb tile ended the round. The gems reset for the next practice run.')
      return
    }
    playSound('win')
    const nextHits = hits + 1
    const nextMultiplier = molesMultiplier(nextHits)
    setHits(nextHits)
    setMultiplier(nextMultiplier)
    if (nextHits >= MOLES_MAX_HITS || nextCells.every(cell => cell.revealed)) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'moles', { multiplier: nextMultiplier, reason: 'clear' })
      playSound('bigwin')
      finish(payout, true, `Gem streak complete at ${formatMultiplier(nextMultiplier)}.`)
      return
    }
    setMessage(`Gem found. ${formatCredits(round2(stake * nextMultiplier))} available to secure.`)
  }

  const cashOut = () => {
    if (!active || hits === 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'moles', { multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Gem streak secured at ${formatMultiplier(multiplier)}.`)
  }

  return <GameWorkspace game="moles" onPlay={start} activeRound={active} onCashOut={cashOut} results={results} betDockChildren={<p className="text-xs text-slate-500">Nine tiles hide gems and bombs. Stop after any gem streak to secure the shown return.</p>}>
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold-400/20 bg-black/20 p-4"><div><p className="text-xs uppercase tracking-[.24em] text-gold-300">Moles Arcade</p><p className="mt-1 text-sm text-slate-400">Whack a gem, dodge a bomb, and build a streak.</p></div><div className="text-right"><p className="text-xs text-slate-500">Streak</p><p className="text-2xl font-black text-gold-200">{formatMultiplier(multiplier)}</p></div></div>
      <GridTileBoard rows={3} columns={3} game="moles" cells={cells} cashOutLabel={active ? `CASH OUT ${formatMultiplier(multiplier)}` : 'Cash Out'} cashOutMultiplier={multiplier} onCashOut={active && hits > 0 ? cashOut : undefined} onTileClick={reveal} />
      <p className="text-center text-sm text-slate-400" aria-live="polite">{message}</p>
    </div>
  </GameWorkspace>
}
