import { useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiCaseReel } from '../../engines/showcase'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, GameSlug } from '../../core/types'

type Choice = 'rock' | 'paper' | 'scissors'
const choices: Choice[] = ['rock', 'paper', 'scissors']
const beats: Record<Choice, Choice> = { rock: 'scissors', paper: 'rock', scissors: 'paper' }
const icons: Record<Choice, string> = { rock: '🪨', paper: '📄', scissors: '✂️' }
const game: GameSlug = 'rps'

export function RpsGame() {
  const [choice, setChoice] = useState<Choice>('rock')
  const [opponent, setOpponent] = useState<Choice>('rock')
  const [round, setRound] = useState(0)
  const [streak, setStreak] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const multiplier = useMemo(() => Math.min(8, 1.8 + streak * 0.35), [streak])
  const onPlay = (stake: number) => {
    if (!placeStake(stake, game)) return
    const enemy = choices[nextInt('rps:opponent', choices.length)]
    setOpponent(enemy)
    setRound((value) => value + 1)
    const won = beats[choice] === enemy
    const tied = choice === enemy
    const payout = won ? stake * multiplier : tied ? stake * 0.25 : 0
    if (payout > 0) creditReturn(payout, game, { choice, opponent: enemy, streak: won ? streak + 1 : streak })
    const nextStreak = won ? streak + 1 : 0
    setStreak(nextStreak)
    playSound(won ? 'win' : tied ? 'click' : 'lose')
    const result: BetResult = { id: `rps-${Date.now()}-${round}`, game, stake, payout, net: payout - stake, multiplier: payout ? payout / stake : 0, won, createdAt: Date.now(), meta: { choice, opponent: enemy, tied } }
    setResults((items) => [result, ...items].slice(0, 8))
  }
  return <GameWorkspace game={game} onPlay={onPlay} results={results}>
    <div className="space-y-4">
      <div className="rounded-2xl border border-emerald-300/20 bg-black/20 p-4 text-center">
        <div className="mb-2 text-xs uppercase tracking-[.25em] text-slate-500">Round {round || 'ready'} · streak {streak}</div>
        <div className="grid grid-cols-3 items-center gap-3"><div><div className="text-5xl">{icons[choice]}</div><p className="mt-2 text-sm font-semibold capitalize">You · {choice}</p></div><div className="relative flex h-20 items-center justify-center"><div className="absolute h-16 w-16 animate-pulse rounded-full bg-emerald-400/20 blur-xl" /><div className="relative text-2xl font-black text-emerald-300 drop-shadow-[0_0_14px_rgba(52,211,153,.8)]">VS</div></div><div><div className="text-5xl">{icons[opponent]}</div><p className="mt-2 text-sm font-semibold capitalize">Rival · {opponent}</p></div></div>
      </div>
      <div className="grid grid-cols-3 gap-2">{choices.map((item) => <button key={item} type="button" onClick={() => { setChoice(item); playSound('click') }} className={`rounded-2xl border p-4 text-center transition ${choice === item ? 'border-emerald-300 bg-emerald-400/15 text-white' : 'border-white/10 bg-black/20 text-slate-300'}`}><span className="text-3xl">{icons[item]}</span><span className="mt-2 block text-xs font-semibold uppercase tracking-wider">{item}</span></button>)}</div>
      <div className="rounded-2xl border border-white/10 bg-black/20 p-4"><div className="flex items-center justify-between text-sm"><span className="text-slate-400">Current streak multiplier</span><span className="font-bold text-gold-300">{multiplier.toFixed(2)}x</span></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-gold-300" style={{ width: `${Math.min(100, multiplier / 8 * 100)}%` }} /></div></div>
      <PixiCaseReel items={choices.map((item) => ({ id: item, label: item.toUpperCase(), rarity: 'rare', color: item === choice ? 0x10b981 : 0x64748b }))} spinning={false} className="h-20 opacity-80" />
    </div>
  </GameWorkspace>
}
