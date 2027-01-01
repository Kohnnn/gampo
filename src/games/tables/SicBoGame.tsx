import { useCallback, useRef, useState } from 'react'
import { Dices, Sparkles } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { ChipStack, DiceDome, PixiTableStage } from '../../engines/table'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

export interface SicBoBetOption {
  readonly id: string
  readonly label: string
  readonly subtitle: string
  readonly multiplier: number
  readonly group: 'outside' | 'combo' | 'total'
  readonly targetTotal?: number
}

const OUTSIDE_BETS: readonly SicBoBetOption[] = [
  { id: 'small', label: 'Small', subtitle: '4–10 (no triple)', multiplier: 2, group: 'outside' },
  { id: 'big', label: 'Big', subtitle: '11–17 (no triple)', multiplier: 2, group: 'outside' },
  { id: 'odd', label: 'Odd', subtitle: 'Odd sum (no triple)', multiplier: 2, group: 'outside' },
  { id: 'even', label: 'Even', subtitle: 'Even sum (no triple)', multiplier: 2, group: 'outside' },
]

const COMBO_BETS: readonly SicBoBetOption[] = [
  { id: 'any-double', label: 'Any Double', subtitle: 'Two+ matching dice', multiplier: 2, group: 'combo' },
  { id: 'any-triple', label: 'Any Triple', subtitle: 'All 3 dice match', multiplier: 30, group: 'combo' },
]

const TOTAL_MULTIPLIERS: Record<number, number> = {
  4: 60,
  5: 30,
  6: 18,
  7: 12,
  8: 8,
  9: 6,
  10: 6,
  11: 6,
  12: 6,
  13: 8,
  14: 12,
  15: 18,
  16: 30,
  17: 60,
}

const EXACT_TOTAL_BETS: readonly SicBoBetOption[] = Array.from({ length: 14 }, (_, idx) => {
  const total = idx + 4
  const mult = TOTAL_MULTIPLIERS[total]
  return {
    id: `total-${total}`,
    label: `Total ${total}`,
    subtitle: `Exact sum ${total}`,
    multiplier: mult,
    group: 'total',
    targetTotal: total,
  }
})

const ALL_BETS: readonly SicBoBetOption[] = [...OUTSIDE_BETS, ...COMBO_BETS, ...EXACT_TOTAL_BETS]

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-sicbo') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function evaluateSicBoBet(bet: SicBoBetOption, dice: [number, number, number]): boolean {
  const total = dice[0] + dice[1] + dice[2]
  const isTriple = dice[0] === dice[1] && dice[1] === dice[2]
  const hasDouble = new Set(dice).size < 3

  switch (bet.id) {
    case 'small':
      return total >= 4 && total <= 10 && !isTriple
    case 'big':
      return total >= 11 && total <= 17 && !isTriple
    case 'odd':
      return total % 2 === 1 && !isTriple
    case 'even':
      return total % 2 === 0 && !isTriple
    case 'any-double':
      return hasDouble
    case 'any-triple':
      return isTriple
    default:
      return bet.targetTotal !== undefined && total === bet.targetTotal
  }
}

export function SicBoGame() {
  const [selectedId, setSelectedId] = useState<string>('small')
  const [activeStake, setActiveStake] = useState(10)
  const [dice, setDice] = useState<[number, number, number]>([1, 4, 6])
  const [rollCount, setRollCount] = useState(0)
  const rollSeqRef = useRef(0)
  const [outcomeTone, setOutcomeTone] = useState<'idle' | 'win' | 'lose'>('idle')
  const [message, setMessage] = useState('Choose a field on the felt and shake the dome')
  const [results, setResults] = useState<BetResult[]>([])

  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const selectedBet = ALL_BETS.find((bet) => bet.id === selectedId) ?? OUTSIDE_BETS[0]
  const currentTotal = dice[0] + dice[1] + dice[2]
  const isTriple = dice[0] === dice[1] && dice[1] === dice[2]

  const resolveRoll = useCallback((values: [number, number, number], stake = activeStake): { profit: number; won: boolean } | null => {
    if (!placeStake(stake, 'sicbo')) return null

    setDice(values)
    rollSeqRef.current += 1
    setRollCount(rollSeqRef.current)

    const total = values[0] + values[1] + values[2]
    const won = evaluateSicBoBet(selectedBet, values)
    const payout = won ? round2(stake * selectedBet.multiplier) : 0

    if (won) {
      creditReturn(payout, 'sicbo', {
        field: selectedBet.label,
        total,
        multiplier: selectedBet.multiplier,
      })
      setOutcomeTone('win')
      setMessage(
        `${selectedBet.label} hits on ${values.join('-')} (Total ${total}) · ${formatCredits(payout)} practice payout`,
      )
      playSound(selectedBet.multiplier >= 12 ? 'bigwin' : 'win')
    } else {
      setOutcomeTone('lose')
      setMessage(
        `Rolled ${values.join('-')} (Total ${total}) · ${selectedBet.label} missed`,
      )
      playSound('lose')
    }

    const net = round2(payout - stake)
    const result: BetResult = {
      id: `sicbo-${Date.now()}-${rollSeqRef.current}`,
      game: 'sicbo',
      stake,
      payout,
      net,
      multiplier: won ? selectedBet.multiplier : 0,
      won,
      createdAt: Date.now(),
      meta: { field: selectedBet.label, dice: values, total },
    }
    setResults((current) => [result, ...current].slice(0, 8))
    return { profit: net, won }
  }, [activeStake, creditReturn, placeStake, selectedBet])

  const handlePlay = useCallback((stake: number) => {
    setActiveStake(stake)
    resolveRoll(
      [
        nextInt('sicbo:bet:1', 6) + 1,
        nextInt('sicbo:bet:2', 6) + 1,
        nextInt('sicbo:bet:3', 6) + 1,
      ],
      stake,
    )
  }, [resolveRoll])

  const handleAutoTick = useCallback(async () => {
    const tickStake = readDockStake(activeStake)
    setActiveStake(tickStake)
    const outcome = resolveRoll(
      [
        nextInt('sicbo:auto:1', 6) + 1,
        nextInt('sicbo:auto:2', 6) + 1,
        nextInt('sicbo:auto:3', 6) + 1,
      ],
      tickStake,
    )
    return outcome ?? { profit: 0, won: false }
  }, [activeStake, resolveRoll])

  return (
    <GameWorkspace
      game="sicbo"
      onPlay={handlePlay}
      results={results}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={selectedBet.multiplier}
      turboMode={turboMode}
      betDockChildren={
        <div className="space-y-2.5">
          <div className="rounded-xl border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/10 p-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--accent-gold)]">
                Active Selection
              </span>
              <span className="rounded-md bg-[var(--accent-gold)] px-2 py-0.5 text-xs font-black text-[var(--bg-canvas)]">
                {selectedBet.multiplier}x
              </span>
            </div>
            <p className="mt-1 text-base font-black text-[var(--text-primary)]">{selectedBet.label}</p>
            <p className="text-[11px] text-[var(--text-secondary)]">{selectedBet.subtitle}</p>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {[...OUTSIDE_BETS, ...COMBO_BETS].map((bet) => (
              <button
                key={bet.id}
                type="button"
                onClick={() => setSelectedId(bet.id)}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  selectedId === bet.id
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--text-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <span>{bet.label}</span>
                <strong className="text-[var(--accent-gold)]">{bet.multiplier}x</strong>
              </button>
            ))}
          </div>
        </div>
      }
    >
      <PixiTableStage>
        <div className="relative z-10 flex min-h-[470px] flex-col items-center justify-between gap-5 p-4 sm:p-6">
          {/* Dome + Live Roll Telemetry */}
          <div className="flex w-full max-w-3xl flex-col items-center justify-between gap-4 sm:flex-row">
            <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-4 py-3 backdrop-blur-md">
              <ChipStack value={25} count={2} />
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                  Selected Field
                </p>
                <p className="text-base font-black text-[var(--accent-gold)]">
                  {selectedBet.label}{' '}
                  <span className="text-[var(--accent-primary)]">{selectedBet.multiplier}x</span>
                </p>
                <p className="text-[11px] text-[var(--text-secondary)]">{selectedBet.subtitle}</p>
              </div>
            </div>

            <DiceDome values={dice} turbo={turboMode} onRoll={(values) => resolveRoll(values)} />

            <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-4 py-3 backdrop-blur-md">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--accent-gold)]/35 bg-[var(--accent-gold)]/10 text-[var(--accent-gold)]">
                <Dices className="h-5 w-5" />
              </span>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                  Dice Sum
                </p>
                <p className="text-xl font-black text-[var(--text-primary)] tabular-nums">
                  {currentTotal}
                  <span className="ml-2 text-xs font-semibold text-[var(--accent-gold)]">
                    {isTriple ? 'TRIPLE' : currentTotal <= 10 ? 'SMALL' : 'BIG'}
                  </span>
                </p>
              </div>
            </div>
          </div>

          {/* Grouped Luxury Sic Bo Betting Board */}
          <div className="w-full max-w-3xl space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3.5 backdrop-blur-md">
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--text-muted)]">
                Outside &amp; Combination Fields
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
                {[...OUTSIDE_BETS, ...COMBO_BETS].map((bet) => {
                  const active = selectedId === bet.id
                  return (
                    <button
                      key={bet.id}
                      type="button"
                      onClick={() => setSelectedId(bet.id)}
                      className={`flex flex-col items-center justify-center rounded-xl border px-2.5 py-2.5 text-center transition ${
                        active
                          ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--text-primary)] shadow-[0_0_18px_rgba(255,206,0,0.28)]'
                          : 'border-[var(--border)] bg-[var(--bg-panel)]/80 text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/45 hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="text-xs font-extrabold">{bet.label}</span>
                      <span
                        className={`mt-1 rounded-full px-2 py-0.5 text-[10px] font-black ${
                          active
                            ? 'bg-[var(--accent-gold)] text-[var(--bg-canvas)]'
                            : 'bg-[var(--bg-surface)] text-[var(--accent-gold)]'
                        }`}
                      >
                        {bet.multiplier}x
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--text-muted)]">
                  Exact Three-Dice Totals (4 – 17)
                </p>
                <span className="text-[10px] text-[var(--text-muted)]">
                  Authentic 60x / 30x / 18x / 12x / 8x / 6x payouts
                </span>
              </div>
              <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                {EXACT_TOTAL_BETS.map((bet) => {
                  const active = selectedId === bet.id
                  const justHit = rollCount > 0 && currentTotal === bet.targetTotal
                  return (
                    <button
                      key={bet.id}
                      type="button"
                      onClick={() => setSelectedId(bet.id)}
                      className={`flex flex-col items-center justify-center rounded-xl border py-2 transition ${
                        active
                          ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/25 text-[var(--text-primary)] shadow-[0_0_16px_rgba(255,206,0,0.3)]'
                          : justHit
                            ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                            : 'border-[var(--border)] bg-[var(--bg-panel)]/80 text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/45'
                      }`}
                    >
                      <span className="text-sm font-black leading-none tabular-nums">{bet.targetTotal}</span>
                      <span
                        className={`mt-1 text-[10px] font-bold ${
                          active ? 'text-[var(--text-primary)]' : 'text-[var(--accent-gold)]'
                        }`}
                      >
                        {bet.multiplier}x
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Outcome Banner */}
          <div
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold sm:text-sm ${
              outcomeTone === 'win'
                ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : outcomeTone === 'lose'
                  ? 'border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)]/75 text-[var(--text-secondary)]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold)]" />
            <span>{message}</span>
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}
