import { useEffect, useState } from 'react'
import { Sparkles, TrendingUp } from 'lucide-react'
import { nextFloat, nextInt } from '../core/rng'
import { formatCredits } from '../core/format'
import { catalog } from '../core/catalog'

export interface LiveWin {
  id: string
  player: string
  game: string
  amount: number
  multiplier: number
}

export function LiveWinsTicker({ intervalMs = 4200 }: { intervalMs?: number } = {}) {
  const [win, setWin] = useState<LiveWin>(() => makeWin())
  useEffect(() => {
    const timer = window.setInterval(() => setWin(makeWin()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])

  return (
    <div
      className="flex min-w-0 items-center gap-2 overflow-hidden rounded-lg border border-[#2f4553] bg-[#1a2c38] px-3 py-1.5 text-[11px] text-[#b1bad3]"
      aria-label="Recent practice-credit wins"
    >
      <span className="h-2 w-2 shrink-0 rounded-full bg-[#00e701]" aria-hidden="true" />
      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#ffce00]" />
      <span className="truncate">
        <strong className="text-white">{win.player}</strong> landed{' '}
        <strong className="text-white tabular-nums">{formatCredits(win.amount)}</strong> on{' '}
        <span className="text-white">{win.game}</span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1 rounded bg-[#00e701]/15 px-1.5 py-0.5 font-bold text-[#00e701] tabular-nums">
        <TrendingUp className="h-3 w-3" />
        {win.multiplier.toFixed(2)}×
      </span>
    </div>
  )
}

function makeWin(): LiveWin {
  const game = catalog[nextInt('ticker:game', catalog.length)]
  const amount = Math.round(nextFloat('ticker:amount') * 760 + 40)
  const multiplier = 1.2 + nextFloat('ticker:multiplier') * 8.8
  const player = ['Nova', 'Atlas', 'Mira', 'Sable', 'Juno', 'Orion'][nextInt('ticker:player', 6)]
  return {
    id: `${Date.now()}-${nextInt('ticker:id', 10000)}`,
    player,
    game: game.title,
    amount,
    multiplier,
  }
}
