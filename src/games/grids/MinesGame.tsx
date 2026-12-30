import { useMemo, useRef, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiGridBackdrop, GridTileBoard, type GridTile, type PixiGridBackdropHandle } from '../../engines/grid'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type Difficulty = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24

const emptyCells: GridTile[] = Array.from({ length: 25 }, (_, index) => ({ id: index, kind: 'hidden', label: '' }))

export function MinesGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [bombCount, setBombCount] = useState<Difficulty>(3)
  const [stake, setStake] = useState(10)
  const [inRound, setInRound] = useState(false)
  const [picks, setPicks] = useState(0)
  const [cells, setCells] = useState<GridTile[]>(emptyCells)
  const [bombs, setBombs] = useState<Set<number>>(new Set())
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const backdropRef = useRef<PixiGridBackdropHandle>(null)
  const safeTotal = 25 - bombCount
  const multiplier = picks > 0 ? round2(Math.min(20, 1 + picks * (0.44 + bombCount * 0.03))) : 1
  const profit = round2(roundStake * (multiplier - 1))
  const cashoutLabel = picks > 0 && inRound ? `CASH OUT ${formatMultiplier(multiplier)} (+${formatCredits(profit)})` : ''

  const revealCells = useMemo(() => cells, [cells])

  const finish = (payout: number, won: boolean, meta?: Record<string, unknown>) => {
    const result: BetResult = {
      id: `mines-${Date.now()}-${results.length}`,
      game: 'mines',
      stake: roundStake,
      payout,
      net: round2(payout - roundStake),
      multiplier: payout > 0 ? round2(payout / Math.max(1, roundStake)) : 0,
      won,
      createdAt: Date.now(),
      meta,
    }
    setResults((current) => [result, ...current].slice(0, 8))
  }

  const startRound = (amount: number) => {
    if (inRound || !placeStake(amount, 'mines')) return
    const positions = shuffle('mines:bombs', Array.from({ length: 25 }, (_, index) => index)).slice(0, bombCount)
    setBombs(new Set(positions))
    setCells(emptyCells.map((tile) => ({ ...tile, kind: 'hidden', revealed: false, disabled: false })))
    setRoundStake(amount)
    setStake(amount)
    setPicks(0)
    setInRound(true)
    playSound('deal')
  }

  const cashOut = (picksOverride = picks) => {
    if (!inRound || picksOverride <= 0) return
    const effectiveMultiplier = round2(Math.min(20, 1 + picksOverride * (0.44 + bombCount * 0.03)))
    const payout = round2(roundStake * effectiveMultiplier)
    creditReturn(payout, 'mines', { picks: picksOverride, multiplier: effectiveMultiplier })
    playSound('cashout')
    finish(payout, true, { picks: picksOverride, multiplier: effectiveMultiplier })
    setInRound(false)
    setBombs(new Set())
  }

  const onTileClick = (index: number) => {
    if (!inRound || cells[index]?.revealed) return
    const isBomb = bombs.has(index)
    const nextCells: GridTile[] = cells.map((tile, tileIndex): GridTile => tileIndex === index
      ? { ...tile, revealed: true, kind: isBomb ? 'bomb' : 'gem', label: isBomb ? '✹' : '◆', disabled: true }
      : tile)
    setCells(nextCells)
    backdropRef.current?.triggerBurst((index % 5 + 0.5) / 5, (Math.floor(index / 5) + 0.5) / 5, isBomb ? '#ff5b62' : '#36e5a0', isBomb ? 'bomb' : 'gem')
    playSound(isBomb ? 'explode' : 'flip')
    if (isBomb) {
      const revealed: GridTile[] = nextCells.map((tile, tileIndex): GridTile => bombs.has(tileIndex) ? { ...tile, revealed: true, kind: 'bomb', label: '✹' } : tile)
      setCells(revealed)
      finish(0, false, { picks, bombs: bombCount })
      setInRound(false)
      setPicks(0)
      return
    }
    const nextPicks = picks + 1
    setPicks(nextPicks)
    if (nextPicks >= safeTotal) cashOut(nextPicks)
  }

  return <GameWorkspace game="mines" onPlay={startRound} activeRound={inRound} onCashOut={cashOut} results={results} betDockChildren={<div className="space-y-2"><label className="block text-xs text-slate-400" htmlFor="mines-stake">Round size</label><input id="mines-stake" type="number" min={1} value={stake} onChange={(event) => setStake(Math.max(1, Number(event.target.value) || 1))} className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white"/><label className="block text-xs text-slate-400" htmlFor="bomb-count">Bombs</label><select id="bomb-count" value={bombCount} disabled={inRound} onChange={(event) => setBombCount(Number(event.target.value) as Difficulty)} className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white">{Array.from({ length: 24 }, (_, index) => index + 1).map((value) => <option key={value} value={value}>{value} bombs</option>)}</select></div>}>
    <div className="relative mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-emerald-400/20 bg-obsidian-950/60 p-3">
      <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-80" intensity={1.25} />
      <div className="relative z-10 space-y-3">
        <div className="flex items-center justify-between text-xs text-slate-300"><span>{bombCount} hidden hazards</span><span>{picks}/{safeTotal} safe reveals</span></div>
        <GridTileBoard rows={5} columns={5} cells={revealCells} game="mines" cashOutLabel={cashoutLabel} onCashOut={cashOut} cashOutMultiplier={undefined} onTileClick={onTileClick} />
        {inRound && picks === 0 && <p className="text-center text-xs text-slate-500">Reveal a crystal tile to build the return, then use the emerald action bar.</p>}
        {!inRound && <p className="text-center text-xs text-slate-500">Choose a round size in the dock, then reveal tiles one at a time.</p>}
      </div>
    </div>
  </GameWorkspace>
}
