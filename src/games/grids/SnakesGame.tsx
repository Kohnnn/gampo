import { useEffect, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Crown, Dices, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextInt, nextRoll, shuffle } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-snakes') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

const MULTIPLIERS = [1, 1.12, 1.28, 1.5, 1.8, 2.2, 2.8, 3.6, 4.8, 6.4]
const CUTIN_MASCOT_SRC = '/assets/games/hosts/host-gameshow-win.webp?v=2120'

// 10 temple board nodes arranged in an S-bend serpentine path (top L->R, bottom R->L)
const BOARD_NODES: ReadonlyArray<{ idx: number; x: number; y: number }> = [
  { idx: 0, x: 76, y: 66 },
  { idx: 1, x: 198, y: 66 },
  { idx: 2, x: 320, y: 66 },
  { idx: 3, x: 442, y: 66 },
  { idx: 4, x: 564, y: 66 },
  { idx: 5, x: 564, y: 176 },
  { idx: 6, x: 442, y: 176 },
  { idx: 7, x: 320, y: 176 },
  { idx: 8, x: 198, y: 176 },
  { idx: 9, x: 76, y: 176 },
]

const DIE_PIPS: Record<number, ReadonlyArray<[number, number]>> = {
  1: [[28, 28]],
  2: [[16, 16], [40, 40]],
  3: [[16, 16], [28, 28], [40, 40]],
  4: [[16, 16], [40, 16], [16, 40], [40, 40]],
  5: [[16, 16], [40, 16], [28, 28], [16, 40], [40, 40]],
  6: [[16, 14], [40, 14], [16, 28], [40, 28], [16, 42], [40, 42]],
}

function TempleDieSvg({ value, label }: { value: number | null; label: string }) {
  const pips = value ? DIE_PIPS[value] ?? [] : []
  return (
    <svg
      viewBox="0 0 56 56"
      className="h-auto w-full max-w-[46px] select-none"
      aria-label={value ? `${label}: ${value}` : `${label}: ready`}
    >
      <defs>
        <linearGradient id={`die-face-${label}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#090f1a" />
        </linearGradient>
      </defs>
      <rect
        x="3"
        y="3"
        width="50"
        height="50"
        rx="12"
        fill={`url(#die-face-${label})`}
        stroke={value ? '#fbbf24' : '#334155'}
        strokeWidth="2.4"
      />
      {value ? (
        pips.map(([cx, cy], idx) => (
          <circle
            key={idx}
            cx={cx}
            cy={cy}
            r="4.6"
            fill={value === 6 ? '#00e701' : '#fef08a'}
          />
        ))
      ) : (
        <text
          x="28"
          y="34"
          textAnchor="middle"
          fill="#64748b"
          fontSize="18"
          fontWeight="900"
          fontFamily="Inter, system-ui, sans-serif"
        >
          ?
        </text>
      )}
    </svg>
  )
}

export function SnakesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [position, setPosition] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [viperTiles, setViperTiles] = useState<Set<number>>(new Set())
  const [dice, setDice] = useState<[number, number] | null>(null)
  const [rollKey, setRollKey] = useState(0)
  const [rollsTaken, setRollsTaken] = useState(0)
  const [bustedAt, setBustedAt] = useState<number | null>(null)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [message, setMessage] = useState('Place a stake to enter the emerald temple path.')
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const balance = useWalletStore((state) => state.balance)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const oddsMode = oddsModeStore((state) => state.mode)

  const effectiveMultipliers = useMemo(
    () => MULTIPLIERS.map((value, idx) => (idx === 0 ? 1 : oddsPayoutMultiplier(value, 0.965, oddsMode))),
    [oddsMode],
  )

  const remainingSerpents = useMemo(() => {
    let count = 0
    for (const tile of viperTiles) {
      if (tile > position) count += 1
    }
    return count
  }, [position, viperTiles])

  const remainingTilesAhead = Math.max(0, MULTIPLIERS.length - 1 - position)
  const aheadRiskPct = remainingTilesAhead > 0
    ? Math.round((remainingSerpents / remainingTilesAhead) * 100)
    : 0

  const finish = (payout: number, won: boolean, text: string) => {
    const mult = round2(payout / Math.max(0.01, stake))
    const result: BetResult = {
      id: `snakes-${Date.now()}`,
      game: 'snakes',
      stake,
      payout: round2(payout),
      net: round2(payout - stake),
      multiplier: mult,
      won,
      nonce: nextRoll('snakes:result').nonce,
      roll: nextFloat('snakes:result-roll'),
      createdAt: Date.now(),
    }
    setResults((previous) => [result, ...previous].slice(0, 10))
    setActive(false)
    setMessage(text)
    if (won && payout > 0) {
      setWinBurst(`+${formatCredits(round2(payout))}`)
      if (mult >= 10) {
        setCutIn({
          id: `snakes-cutin-${Date.now()}`,
          title: `TEMPLE CROWN ${formatMultiplier(mult)}`,
          subtitle: `GOLDEN SERPENT ESCAPE · +${formatCredits(round2(payout))}`,
          badge: 'TEMPLE JACKPOT',
          mascotSrc: CUTIN_MASCOT_SRC,
          accentHex: '#fbbf24',
          secondaryHex: '#064e3b',
        })
      }
      if (mult >= getBigWinThreshold('snakes')) {
        setBigWin({ amount: round2(payout), multiplier: mult })
        triggerHaptic('bigWin')
      } else {
        triggerHaptic('cashout')
        if (!reducedMotion) {
          confetti({ particleCount: 75, spread: 70, origin: { y: 0.58 } })
        }
      }
    } else {
      setWinBurst(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'snakes')) return
    setBigWin(null)
    setCutIn(null)
    setStake(safeStake)
    setPosition(0)
    setBustedAt(null)
    setRollsTaken(0)
    setMultiplier(1)
    setWinBurst(null)
    const viperCount = oddsMode === 'lucky' ? 2 : 3
    setViperTiles(
      new Set(
        shuffle(
          'snakes:vipers',
          Array.from({ length: MULTIPLIERS.length - 2 }, (_, index) => index + 1),
        ).slice(0, viperCount),
      ),
    )
    setDice(null)
    setActive(true)
    setMessage('Roll 2d6 to advance across the temple treasure tiles and dodge crimson serpents.')
    playSound('chip')
    triggerHaptic('spinKick')
  }

  const rollDice = () => {
    if (!active) return
    const first = nextInt('snakes:dice-a', 6) + 1
    const second = nextInt('snakes:dice-b', 6) + 1
    setDice([first, second])
    setRollKey((k) => k + 1)
    setRollsTaken((r) => r + 1)
    playSound('diceRoll')
    playSound('diceLand')
    const stepDelta = Math.max(1, Math.ceil((first + second) / 3))
    const nextPosition = Math.min(MULTIPLIERS.length - 1, position + stepDelta)
    const viper = viperTiles.has(nextPosition) && nextPosition < MULTIPLIERS.length - 1
    if (viper) {
      playSound('explode')
      triggerHaptic('mineBoom')
      setPosition(nextPosition)
      setBustedAt(nextPosition)
      finish(0, false, `Serpent strike on Tile ${nextPosition}! Start another temple run when ready.`)
      return
    }
    const nextMultiplier = effectiveMultipliers[nextPosition]
    setPosition(nextPosition)
    setMultiplier(nextMultiplier)
    if (nextPosition === MULTIPLIERS.length - 1) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'snakes', { multiplier: nextMultiplier, reason: 'nest' })
      playSound('bigwin')
      finish(payout, true, `Golden Nest reached! ${formatCredits(payout)} returned.`)
      return
    }
    playSound('win', { step: nextPosition })
    triggerHaptic('win')
    setMessage(`Advanced +${stepDelta} to Tile ${nextPosition}! Current return ${formatCredits(round2(stake * nextMultiplier))}.`)
  }

  const cashOut = () => {
    if (!active || position === 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'snakes', { multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Temple treasure secured at ${formatMultiplier(multiplier)}.`)
  }

  useGameSpacebar(
    () => {
      if (bigWin) {
        setBigWin(null)
        return
      }
      if (active) {
        rollDice()
        return
      }
      start(readDockStake(stake))
    },
    true,
    {
      onShiftTrigger: () => {
        if (active && position > 0) cashOut()
      },
    },
  )

  const activeNode = BOARD_NODES[position] ?? BOARD_NODES[0]
  const diceStepPreview = dice ? Math.max(1, Math.ceil((dice[0] + dice[1]) / 3)) : null
  const liveReturn = round2(stake * multiplier)

  return (
    <GameWorkspace
      game="snakes"
      onPlay={start}
      activeRound={active}
      onCashOut={position > 0 ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={effectiveMultipliers[Math.min(effectiveMultipliers.length - 1, position + 1)]}
      results={results}
      stake={stake}
      onStakeChange={setStake}
      betDockChildren={
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-lg border border-amber-400/25 bg-[var(--bg-canvas)] px-3 py-2 text-xs">
            <span className="text-[var(--text-muted)]">Temple Tile</span>
            <strong className="font-black text-[var(--accent-primary)] tabular-nums">
              {position}/{MULTIPLIERS.length - 1} · {formatMultiplier(multiplier)}
            </strong>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-1.5 text-[11px]">
            <span className="text-[var(--text-muted)]">Serpents Ahead</span>
            <span className="font-extrabold text-rose-300 tabular-nums">{remainingSerpents}</span>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto w-full max-w-4xl space-y-3.5 overflow-x-clip">
        {/* Top Multiplier & Recent Results Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <motion.span
              key={multiplier}
              initial={reducedMotion ? false : { scale: 0.9 }}
              animate={{ scale: 1 }}
              className="inline-flex items-center gap-2 rounded-full border border-amber-400/45 bg-amber-400/12 px-3.5 py-1 text-xs font-black text-amber-200 tabular-nums shadow-[0_0_16px_rgba(251,191,36,0.2)]"
            >
              <Crown className="h-3.5 w-3.5 text-amber-300" />
              {formatMultiplier(multiplier)} · Tile {position}/9
            </motion.span>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-extrabold text-emerald-300 tabular-nums">
              <ShieldCheck className="h-3.5 w-3.5" /> Rolls {rollsTaken}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-extrabold text-rose-300 tabular-nums">
              <ShieldAlert className="h-3.5 w-3.5" /> Risk {aheadRiskPct}%
            </span>
          </div>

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
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Glowing Emerald-Gold Temple Dice Board */}
        <div className="relative overflow-hidden rounded-3xl border border-amber-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(16,185,129,0.2)_0%,rgba(7,22,19,0.96)_48%,rgba(5,9,15,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,191,36,0.28)] sm:p-5">
          {/* Temple Header Telemetry */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/25 bg-[#061813]/85 px-3.5 py-2">
            <span className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-200">
              Emerald-Gold Temple Track
            </span>
            <span className="text-[11px] font-bold text-emerald-300 tabular-nums">
              {active
                ? `Live Return: ${formatCredits(liveReturn)}`
                : `Max Nest: ${effectiveMultipliers[effectiveMultipliers.length - 1].toFixed(2)}×`}
            </span>
          </div>

          {/* Illuminated Responsive SVG Snake-Board Track */}
          <div className="rounded-2xl border border-amber-400/20 bg-[#050d12]/80 p-2 sm:p-3">
            <svg
              viewBox="0 0 640 242"
              className="h-auto w-full select-none"
              role="img"
              aria-label={`Emerald-Gold Temple snake board, token on tile ${position}`}
            >
              <defs>
                <linearGradient id="temple-path-gold" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#00e701" />
                  <stop offset="50%" stopColor="#fbbf24" />
                  <stop offset="100%" stopColor="#f59e0b" />
                </linearGradient>
                <radialGradient id="temple-token-glow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#fef08a" stopOpacity="0.95" />
                  <stop offset="55%" stopColor="#fbbf24" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
                </radialGradient>
              </defs>

              {/* Subtle temple floor stone lines */}
              <rect x="14" y="14" width="612" height="214" rx="20" fill="#071516" stroke="#1e3a34" strokeWidth="1.5" />

              {/* Serpentine S-track base conduit */}
              <path
                d="M 76 66 L 564 66 C 608 66 608 176 564 176 L 76 176"
                fill="none"
                stroke="#132e2a"
                strokeWidth="18"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M 76 66 L 564 66 C 608 66 608 176 564 176 L 76 176"
                fill="none"
                stroke="url(#temple-path-gold)"
                strokeOpacity="0.48"
                strokeWidth="4"
                strokeDasharray="10 8"
                strokeLinecap="round"
              />

              {/* Illuminated cleared segments */}
              {BOARD_NODES.slice(0, -1).map((node, i) => {
                const next = BOARD_NODES[i + 1]
                const cleared = i < position && bustedAt === null
                if (!cleared) return null
                if (i === 4) {
                  return (
                    <path
                      key={`seg-${i}`}
                      d="M 564 66 C 608 66 608 176 564 176"
                      fill="none"
                      stroke="#00e701"
                      strokeWidth="6"
                      strokeLinecap="round"
                    />
                  )
                }
                return (
                  <line
                    key={`seg-${i}`}
                    x1={node.x}
                    y1={node.y}
                    x2={next.x}
                    y2={next.y}
                    stroke="#00e701"
                    strokeWidth="6"
                    strokeLinecap="round"
                  />
                )
              })}

              {/* 10 Temple Pedestal Nodes */}
              {BOARD_NODES.map((node) => {
                const mult = effectiveMultipliers[node.idx]
                const isViper = viperTiles.has(node.idx)
                const isCurrent = position === node.idx
                const isPassed = node.idx < position
                const isNest = node.idx === MULTIPLIERS.length - 1
                const isStart = node.idx === 0
                const isHitSerpent = bustedAt === node.idx

                const fill = isHitSerpent
                  ? '#450a0a'
                  : isCurrent
                    ? '#1c2b12'
                    : isViper
                      ? '#2b0b14'
                      : isNest
                        ? '#2b2007'
                        : isPassed
                          ? '#072a1c'
                          : '#0d1b24'

                const stroke = isHitSerpent || isViper
                  ? '#f43f5e'
                  : isCurrent
                    ? '#fde047'
                    : isNest
                      ? '#fbbf24'
                      : isPassed
                        ? '#00e701'
                        : '#334155'

                return (
                  <g key={node.idx} transform={`translate(${node.x}, ${node.y})`}>
                    {/* Pedestal shadow */}
                    <rect x="-42" y="-32" width="84" height="64" rx="14" fill="rgba(0,0,0,0.45)" transform="translate(0,4)" />
                    {/* Temple stone tile */}
                    <rect
                      x="-42"
                      y="-32"
                      width="84"
                      height="64"
                      rx="14"
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isCurrent || isHitSerpent ? 3 : 1.8}
                    />

                    {/* Top mini tag */}
                    <text
                      x="0"
                      y="-14"
                      textAnchor="middle"
                      fill={isViper ? '#fda4af' : isNest ? '#fde047' : isPassed ? '#86efac' : '#94a3b8'}
                      fontSize="9"
                      fontWeight="800"
                      letterSpacing="0.08em"
                      fontFamily="Inter, system-ui, sans-serif"
                    >
                      {isStart ? 'GATE' : isNest ? 'CROWN NEST' : isViper ? 'SERPENT' : `TILE ${node.idx}`}
                    </text>

                    {/* Serpent emblem OR Golden Multiplier */}
                    {isViper ? (
                      <g>
                        {/* Coiled crimson serpent SVG icon */}
                        <path
                          d="M -14 12 C -14 2 -4 2 0 7 C 4 12 14 10 14 2 C 14 -3 7 -5 2 -2"
                          fill="none"
                          stroke="#fb7185"
                          strokeWidth="3.2"
                          strokeLinecap="round"
                        />
                        <circle cx="13" cy="0" r="3" fill="#f43f5e" />
                        <path d="M 16 -1 L 21 -3 M 16 1 L 21 2" stroke="#fda4af" strokeWidth="1.2" strokeLinecap="round" />
                      </g>
                    ) : (
                      <text
                        x="0"
                        y="13"
                        textAnchor="middle"
                        fill={isCurrent ? '#fef08a' : isNest ? '#fbbf24' : isPassed ? '#00e701' : '#f8fafc'}
                        fontSize={isNest ? '17' : '15'}
                        fontWeight="900"
                        fontFamily="Inter, system-ui, sans-serif"
                      >
                        {mult.toFixed(2)}×
                      </text>
                    )}

                    {/* Bottom tile status dot */}
                    <circle
                      cx="0"
                      cy="23"
                      r="2.4"
                      fill={isViper ? '#f43f5e' : isPassed || isCurrent ? '#00e701' : '#334155'}
                    />
                  </g>
                )
              })}

              {/* Animated Live Player Token (Golden Temple Scarab) */}
              <motion.g
                initial={false}
                animate={{ x: activeNode.x, y: activeNode.y - 34 }}
                transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 360, damping: 24 }}
              >
                <circle cx="0" cy="0" r="20" fill="url(#temple-token-glow)" />
                <polygon
                  points="0,-13 11,0 0,13 -11,0"
                  fill={bustedAt !== null ? '#ef4444' : '#fbbf24'}
                  stroke="#fef9c3"
                  strokeWidth="2"
                />
                <circle cx="0" cy="0" r="4" fill={bustedAt !== null ? '#450a0a' : '#052e16'} />
              </motion.g>
            </svg>
          </div>

          {/* Rolling 2d6 Visual Dice Dock + Direct Actions */}
          <div className="mt-4 flex flex-col items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-[#07151a]/90 p-3.5 sm:flex-row">
            <div className="flex items-center gap-3">
              <motion.div
                key={`die-a-${rollKey}`}
                initial={rollKey > 0 && !reducedMotion ? { rotate: -22, scale: 0.78 } : false}
                animate={{ rotate: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                className="w-11 shrink-0"
              >
                <TempleDieSvg value={dice ? dice[0] : null} label="Die A" />
              </motion.div>
              <motion.div
                key={`die-b-${rollKey}`}
                initial={rollKey > 0 && !reducedMotion ? { rotate: 22, scale: 0.78 } : false}
                animate={{ rotate: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18, delay: 0.04 }}
                className="w-11 shrink-0"
              >
                <TempleDieSvg value={dice ? dice[1] : null} label="Die B" />
              </motion.div>

              <div className="text-left">
                <p className="text-[10px] font-black uppercase tracking-wider text-amber-300/80">
                  2d6 Temple Roll
                </p>
                <p className="text-sm font-black text-white tabular-nums">
                  {dice ? `${dice[0]} + ${dice[1]} = ${dice[0] + dice[1]}` : 'Ready to roll'}
                </p>
                <p className="text-[11px] font-bold text-emerald-300 tabular-nums">
                  {diceStepPreview ? `Moved +${diceStepPreview} tile${diceStepPreview > 1 ? 's' : ''}` : 'Advances +1 to +4 tiles'}
                </p>
              </div>
            </div>

            <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={rollDice}
                disabled={!active}
                className="stake-cta-primary inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-black disabled:opacity-40 sm:flex-none"
              >
                <Dices className="h-4 w-4" />
                Roll 2 Dice
              </motion.button>
              {active && position > 0 && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={cashOut}
                  className="flex-1 rounded-xl border border-amber-300/80 bg-amber-400/20 px-4 py-3 text-sm font-black text-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.22)] transition hover:bg-amber-400/30 sm:flex-none"
                >
                  Collect {formatCredits(liveReturn)}
                </motion.button>
              )}
            </div>
          </div>
        </div>

        {/* Win Burst Banner */}
        <div className="flex h-9 items-center justify-center overflow-hidden">
          <AnimatePresence>
            {winBurst && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[#00e701]/55 bg-[#00e701]/15 px-4 py-1.5 text-xs font-black text-[#00e701]"
              >
                <Sparkles className="h-4 w-4 text-amber-300" /> Temple Path Won · {winBurst}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <p className="text-center text-xs font-semibold text-[var(--text-secondary)]" aria-live="polite">
          {message}
        </p>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Roll 2d6 / Collect / Enter Temple CTA */}
      <div
        data-mobile-thumb-bar="snakes-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active ? (
          <>
            <button
              type="button"
              onClick={rollDice}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Dices className="h-4 w-4 shrink-0" />
              <span className="truncate">Roll 2d6 · Tile {position}/9</span>
            </button>
            {position > 0 && (
              <button
                type="button"
                onClick={cashOut}
                className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-amber-300/80 bg-amber-400/20 px-3 py-2 text-xs font-black text-amber-200 active:scale-[0.97]"
              >
                <Crown className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span className="tabular-nums">{formatCredits(liveReturn)}</span>
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setStake((prev) => Math.max(1, round2(prev / 2)))
              }}
              className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-black text-[var(--text-secondary)] active:scale-[0.97]"
            >
              ½
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setStake((prev) => round2(prev * 2))
              }}
              className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-black text-[var(--text-secondary)] active:scale-[0.97]"
            >
              2×
            </button>
            <button
              type="button"
              onClick={() => start(readDockStake(stake))}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Dices className="h-4 w-4 shrink-0" />
              <span className="truncate">Enter Temple · {formatCredits(stake)}</span>
            </button>
          </>
        )}
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="snakes"
        gameTitle="Snakes"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
