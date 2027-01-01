import { useEffect, useRef, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { PixiDartboard } from '../../engines/showcase'
import { nextFloat } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, GameSlug } from '../../core/types'

const game: GameSlug = 'darts'
const tiers = [
  { id: 'easy', label: 'Easy', multiplier: 1.25, chance: 0.82 },
  { id: 'med', label: 'Med', multiplier: 2.1, chance: 0.58 },
  { id: 'hard', label: 'Hard', multiplier: 4.2, chance: 0.31 },
  { id: 'expert', label: 'Expert', multiplier: 8.5, chance: 0.14 },
] as const

export function DartsGame() {
  const [tierId, setTierId] = useState<(typeof tiers)[number]['id']>('med')
  const [throwing, setThrowing] = useState(false)
  const [hit, setHit] = useState<number | null>(null)
  const [hitOutcome, setHitOutcome] = useState<boolean | null>(null)
  const [throwKey, setThrowKey] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const throwTimerRef = useRef<number | null>(null)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const tier = tiers.find((item) => item.id === tierId) ?? tiers[1]

  useEffect(() => () => {
    if (throwTimerRef.current !== null) {
      window.clearTimeout(throwTimerRef.current)
      throwTimerRef.current = null
    }
  }, [])

  const onPlay = (stake: number) => {
    if (throwing || !placeStake(stake, game)) return
    const success = nextFloat(`darts:${tier.id}:hit`) < tier.chance
    setHit(null)
    setHitOutcome(success)
    setThrowKey((k) => k + 1)
    setThrowing(true)
    playSound('deal')
    if (throwTimerRef.current !== null) window.clearTimeout(throwTimerRef.current)
    throwTimerRef.current = window.setTimeout(() => {
      throwTimerRef.current = null
      setThrowing(false)
      const payout = success ? stake * tier.multiplier : 0
      if (payout > 0) creditReturn(payout, game, { tier: tier.id })
      setHit(success ? tier.multiplier : 0)
      playSound(success ? (tier.id === 'expert' ? 'bigwin' : 'win') : 'lose')
      const result: BetResult = {
        id: `darts-${Date.now()}`,
        game,
        stake,
        payout,
        net: payout - stake,
        multiplier: success ? tier.multiplier : 0,
        won: success,
        createdAt: Date.now(),
        meta: { tier: tier.id, chance: tier.chance },
      }
      setResults((items) => [result, ...items].slice(0, 8))
    }, 820)
  }

  return (
    <GameWorkspace game={game} onPlay={onPlay} activeRound={throwing} results={results}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {tiers.map((item) => (
            <button
              type="button"
              key={item.id}
              onClick={() => {
                if (!throwing) {
                  setTierId(item.id)
                  setHit(null)
                  setHitOutcome(null)
                  playSound('click')
                }
              }}
              className={`rounded-xl border p-3 text-left transition ${
                tier.id === item.id
                  ? 'border-gold-300 bg-gold-400/15 shadow-[0_0_18px_rgba(245,196,81,0.18)]'
                  : 'border-white/10 bg-black/20 hover:border-white/25'
              }`}
            >
              <div className="text-sm font-bold text-white">{item.label}</div>
              <div className="mt-1 text-xs text-slate-400">{Math.round(item.chance * 100)}% target</div>
              <div className="mt-1 text-lg font-black tabular-nums text-gold-300">{item.multiplier.toFixed(2)}x</div>
            </button>
          ))}
        </div>

        <div className="flex items-center justify-center rounded-2xl border border-gold-400/15 bg-[radial-gradient(circle_at_50%_45%,rgba(245,196,81,0.08),rgba(6,10,16,0.92)_68%)] p-4">
          <PixiDartboard
            key={throwKey}
            throwing={throwing}
            multiplier={tier.multiplier}
            chance={tier.chance}
            hitOutcome={hitOutcome}
            tierLabel={tier.label}
            onHit={() => undefined}
          />
        </div>

        <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm">
          <span className="text-slate-300">
            {throwing
              ? 'Dart in flight…'
              : hit === null
                ? `Selected ${tier.label} (${Math.round(tier.chance * 100)}% zone) — throw from the dock`
                : hit > 0
                  ? `Target struck! ${hit.toFixed(2)}x return`
                  : 'Missed the glowing target ring'}
          </span>
          <span className="font-bold text-emerald-300">{Math.round(tier.chance * 100)}% zone</span>
        </div>
      </div>
    </GameWorkspace>
  )
}
