import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles, Tv } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextRoll, shuffle } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { GridTileBoard, type GridTile, type GridTileKind } from '../../engines/grid'

const VAULT_CUTIN_MASCOT = '/assets/games/hosts/host-vault-win.webp?v=2120'
const NUMBERS = Array.from({ length: 49 }, (_, index) => index + 1)
const BASE_TIERS: ReadonlyArray<[string, number, number]> = [
  ['6 matches', 25, 6],
  ['5 matches', 5, 5],
  ['4 matches', 2, 4],
  ['3 matches', 1, 3],
  ['Bonus only', 1.5, 0],
]

// Deterministic bouncing balls inside the studio blower chamber
const DRUM_BALLS = [
  { num: 7, color: '#fbbf24', cx: 112, cy: 108, dx: 26, dy: -34, dur: 1.7, delay: 0.0 },
  { num: 14, color: '#38bdf8', cx: 162, cy: 122, dx: -32, dy: -28, dur: 1.5, delay: 0.15 },
  { num: 23, color: '#fb7185', cx: 204, cy: 102, dx: -24, dy: 30, dur: 1.85, delay: 0.08 },
  { num: 31, color: '#34d399', cx: 136, cy: 138, dx: 34, dy: -42, dur: 1.45, delay: 0.22 },
  { num: 42, color: '#c084fc', cx: 184, cy: 136, dx: -28, dy: -38, dur: 1.6, delay: 0.12 },
  { num: 9, color: '#f97316', cx: 96, cy: 126, dx: 30, dy: -24, dur: 1.75, delay: 0.28 },
  { num: 49, color: '#fde047', cx: 156, cy: 84, dx: 22, dy: 32, dur: 1.55, delay: 0.05 },
  { num: 18, color: '#22d3ee', cx: 218, cy: 124, dx: -36, dy: -20, dur: 1.65, delay: 0.19 },
  { num: 27, color: '#f43f5e', cx: 124, cy: 86, dx: 28, dy: 28, dur: 1.8, delay: 0.31 },
] as const

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-lottery') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

/** Responsive Animated SVG Live Studio Ball Blower Drum */
function LiveBallBlowerDrum({
  drawing,
  revealedCount,
  latestBall,
  latestIsHit,
  latestIsBonus,
}: {
  drawing: boolean
  revealedCount: number
  latestBall: number | null
  latestIsHit: boolean
  latestIsBonus: boolean
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border-2 border-amber-400/40 bg-[radial-gradient(ellipse_at_50%_18%,rgba(251,191,36,0.16)_0%,rgba(14,22,42,0.96)_52%,#070c18_100%)] px-4 py-3 shadow-[inset_0_1px_0_rgba(253,230,138,0.28),0_20px_46px_rgba(0,0,0,0.58)]">
      {/* Studio Stage Top Header */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-amber-400/15 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">
          <Tv className="h-3 w-3 text-amber-300" />
          Live Studio Blower Drum
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-200 tabular-nums">
          <span className={`h-2 w-2 rounded-full ${drawing ? 'animate-pulse bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-300'}`} />
          {drawing ? `Drawing Ball ${revealedCount}/7` : revealedCount === 7 ? 'Draw Settled' : 'Chamber Ready'}
        </span>
      </div>

      {/* Animated SVG Crystal Chamber */}
      <div className="relative mx-auto flex max-w-[340px] items-center justify-center">
        <svg viewBox="0 0 320 192" className="h-[156px] w-full sm:h-[176px]" aria-hidden="true">
          <defs>
            <radialGradient id="drumGlass" cx="38%" cy="30%" r="68%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
              <stop offset="45%" stopColor="#38bdf8" stopOpacity="0.08" />
              <stop offset="85%" stopColor="#0f172a" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.28" />
            </radialGradient>
            <linearGradient id="goldCollar" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#92400e" />
              <stop offset="30%" stopColor="#fde047" />
              <stop offset="50%" stopColor="#fef9c3" />
              <stop offset="72%" stopColor="#d97706" />
              <stop offset="100%" stopColor="#78350f" />
            </linearGradient>
            <clipPath id="drumSphereClip">
              <circle cx="160" cy="96" r="72" />
            </clipPath>
          </defs>

          {/* Pedestal Base & Air Jet Turbine */}
          <path d="M104 166 L216 166 L232 186 L88 186 Z" fill="url(#goldCollar)" stroke="#fef08a" strokeWidth="1.2" />
          <rect x="134" y="156" width="52" height="12" rx="4" fill="#1e293b" stroke="#fbbf24" strokeWidth="1.4" />

          {/* Top Golden Chute Collar */}
          <rect x="142" y="10" width="36" height="18" rx="6" fill="url(#goldCollar)" stroke="#fef08a" strokeWidth="1.2" />

          {/* Glass Sphere Interior + Swirling Air Vortex */}
          <circle cx="160" cy="96" r="74" fill="#081224" stroke="url(#goldCollar)" strokeWidth="4" />
          <g clipPath="url(#drumSphereClip)">
            <motion.g
              animate={{ rotate: drawing ? 360 : 120 }}
              transition={{ duration: drawing ? 1.4 : 14, repeat: Infinity, ease: 'linear' }}
              style={{ transformOrigin: '160px 96px' }}
            >
              <path
                d="M106 118 Q160 58 216 108"
                fill="none"
                stroke="#38bdf8"
                strokeOpacity={drawing ? 0.45 : 0.16}
                strokeWidth="2.5"
                strokeDasharray="10 8"
              />
              <path
                d="M112 76 Q162 138 212 78"
                fill="none"
                stroke="#fbbf24"
                strokeOpacity={drawing ? 0.45 : 0.16}
                strokeWidth="2"
                strokeDasharray="8 10"
              />
            </motion.g>

            {/* Bouncing Animated Lottery Spheres */}
            {DRUM_BALLS.map((ball) => (
              <motion.g
                key={ball.num}
                animate={
                  drawing
                    ? {
                        x: [0, ball.dx, -ball.dx * 0.7, ball.dx * 0.45, 0],
                        y: [0, ball.dy, -ball.dy * 0.65, ball.dy * 0.35, 0],
                      }
                    : {
                        x: [0, ball.dx * 0.16, 0],
                        y: [0, -7, 0],
                      }
                }
                transition={{
                  duration: drawing ? ball.dur * 0.48 : ball.dur * 1.6,
                  delay: ball.delay,
                  repeat: Infinity,
                  ease: 'easeInOut',
                }}
              >
                <circle cx={ball.cx} cy={ball.cy} r="12" fill={ball.color} stroke="#ffffff" strokeOpacity="0.65" strokeWidth="1.2" />
                <circle cx={ball.cx - 3.5} cy={ball.cy - 4} r="3.5" fill="#ffffff" fillOpacity="0.55" />
                <circle cx={ball.cx} cy={ball.cy} r="6.5" fill="#ffffff" fillOpacity="0.92" />
                <text
                  x={ball.cx}
                  y={ball.cy + 2.8}
                  textAnchor="middle"
                  fontSize="7.5"
                  fontWeight="900"
                  fill="#0f172a"
                >
                  {ball.num}
                </text>
              </motion.g>
            ))}
          </g>

          {/* Outer Glass Specular Highlight */}
          <circle cx="160" cy="96" r="72" fill="url(#drumGlass)" />
          <path d="M114 54 A58 58 0 0 1 174 34" fill="none" stroke="#ffffff" strokeOpacity="0.5" strokeWidth="3" strokeLinecap="round" />
        </svg>

        {/* Live Ejected Ball Spotlight Callout */}
        <AnimatePresence mode="wait">
          {latestBall !== null && (
            <motion.div
              key={`ejected-${latestBall}-${revealedCount}`}
              initial={{ scale: 0.4, y: 14, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.7, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 360, damping: 20 }}
              className={`absolute right-1 top-2 flex flex-col items-center rounded-xl border px-3 py-1.5 backdrop-blur ${
                latestIsHit
                  ? 'border-amber-300 bg-amber-400/20 shadow-[0_0_24px_rgba(251,191,36,0.55)]'
                  : latestIsBonus
                    ? 'border-amber-400/70 bg-amber-500/15'
                    : 'border-cyan-400/45 bg-slate-900/85'
              }`}
            >
              <span className="text-[9px] font-black uppercase tracking-wider text-amber-200">
                {latestIsHit ? 'MATCH!' : latestIsBonus ? 'BONUS' : `BALL #${revealedCount}`}
              </span>
              <span className="text-lg font-black text-white tabular-nums">{latestBall}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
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
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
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
    () =>
      BASE_TIERS.map(([label, mult, matchReq]) => ({
        label,
        multValue: oddsPayoutMultiplier(mult, 0.95, oddsMode),
        formatted: `${oddsPayoutMultiplier(mult, 0.95, oddsMode).toFixed(2)}×`,
        matchReq,
      })),
    [oddsMode],
  )
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const activeTicketRef = useRef<{ ticket: number[]; bonus: number | null }>({ ticket: [], bonus: null })
  const drawn = drawNumbers.slice(0, revealedCount)

  const liveMainMatches = useMemo(() => {
    const mainDrawn = drawn.slice(0, 6)
    return ticket.filter((n) => mainDrawn.includes(n)).length
  }, [drawn, ticket])

  const liveBonusHit = drawn.length >= 7 && bonus !== null && drawn[6] === bonus
  const latestBall = drawn.length > 0 ? drawn[drawn.length - 1] : null
  const latestIsBonus = drawn.length === 7
  const latestIsHit =
    latestBall !== null && (latestIsBonus ? bonus === latestBall : ticket.includes(latestBall))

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
        if (multiplier >= 10) {
          setCutIn({
            id: `lottery-cutin-${Date.now()}`,
            title: `${multiplier.toFixed(1)}× STUDIO JACKPOT!`,
            subtitle: `${matches} Matched Balls${bonusHit ? ' + Bonus' : ''} · +${formatCredits(payout)}`,
            badge: 'GOLDEN DRAW',
            mascotSrc: VAULT_CUTIN_MASCOT,
            accentHex: '#fbbf24',
            secondaryHex: '#047857',
            durationMs: 920,
          })
        }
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
          : 'Draw complete. Build a new ticket for the next studio draw.',
      )
      playSound(payout > 0 ? (multiplier >= bigWinThreshold ? 'bigwin' : 'win') : 'lose')
      triggerHaptic(payout > 0 ? (multiplier >= bigWinThreshold ? 'bigWin' : 'win') : 'tap')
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
    triggerHaptic('tap')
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
    triggerHaptic('tap')
  }

  const clearTicket = () => {
    if (active || drawing) return
    setTicket([])
    setBonus(null)
    setWinBurst(null)
    setMessage('Ticket cleared. Choose six numbers and one bonus ball.')
    playSound('click')
    triggerHaptic('tap')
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
      setMessage('Live ball blower in motion — balls revealing one by one.')
      playSound('spin')
      triggerHaptic('spinKick')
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

  const meterProgressPct = Math.min(100, Math.round((liveMainMatches / 6) * 100))

  return (
    <GameWorkspace
      game="lottery"
      onPlay={(amount) => start(amount)}
      activeRound={active}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={oddsPayoutMultiplier(25, 0.95, oddsMode)}
      results={results}
      stake={stake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setStake(val)
      }}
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
      <div className="mx-auto max-w-3xl space-y-4 overflow-x-clip">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-amber-400/35 bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-bold text-[var(--text-secondary)] tabular-nums">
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

        {/* Live Studio Ball Blower Drum */}
        <LiveBallBlowerDrum
          drawing={drawing}
          revealedCount={revealedCount}
          latestBall={latestBall}
          latestIsHit={latestIsHit}
          latestIsBonus={latestIsBonus}
        />

        {/* Animated Drawn Ball Ribbon with Glowing Matched-Number Golden Spotlights */}
        <div
          className="relative flex min-h-[62px] flex-wrap items-center justify-center gap-2.5 overflow-hidden rounded-xl border border-amber-400/30 bg-[linear-gradient(180deg,rgba(17,24,39,0.92)_0%,rgba(9,14,24,0.96)_100%)] px-3 py-2.5"
          aria-live="polite"
        >
          <span className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-amber-300/80">
            Drawn Balls
          </span>
          <AnimatePresence>
            {drawn.map((number, idx) => {
              const isBonusBall = idx === 6
              const isHit = isBonusBall ? bonus === number : ticket.includes(number)
              return (
                <motion.div
                  key={`${number}-${idx}`}
                  initial={{ opacity: 0, scale: 0.35, y: -14 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 18 }}
                  className="relative flex items-center justify-center"
                >
                  {/* Golden Spotlight Cone behind matched balls */}
                  {isHit && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -inset-2 rounded-full bg-amber-300/45 blur-md"
                    />
                  )}
                  <span
                    className={`relative z-10 grid h-10 w-10 place-items-center rounded-full border-2 text-sm font-black tabular-nums ${
                      isHit
                        ? 'border-yellow-200 bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 text-[#1b1203] shadow-[0_0_22px_rgba(251,191,36,0.9)]'
                        : isBonusBall
                          ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                          : 'border-cyan-400/55 bg-cyan-500/15 text-[var(--text-primary)]'
                    }`}
                  >
                    {number}
                  </span>
                </motion.div>
              )
            })}
          </AnimatePresence>
          {drawn.length === 0 && (
            <span className="text-xs font-semibold text-slate-400">Spin the blower drum to draw 6 balls + Bonus</span>
          )}
        </div>

        {/* Ticket Match Tier Progress Meter */}
        <div className="rounded-xl border border-amber-400/25 bg-[var(--bg-panel)]/90 px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold">
            <span className="text-amber-200">
              Ticket Match Tier Meter · {liveMainMatches}/6 Matched
              {liveBonusHit ? ' + BONUS HIT!' : ''}
            </span>
            <span className="text-xs font-black text-[var(--accent-primary)] tabular-nums">
              {meterProgressPct}%
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/55 p-[2px]">
            <motion.div
              animate={{ width: `${Math.max(liveBonusHit ? 18 : 0, meterProgressPct)}%` }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-300 to-yellow-400 shadow-[0_0_12px_rgba(251,191,36,0.7)]"
            />
          </div>
        </div>

        <GridTileBoard rows={7} columns={7} game="lottery" cells={cells} onTileClick={(index) => toggleNumber(index + 1)} cashOutLabel="" />

        <div className="flex h-9 items-center justify-center overflow-hidden">
          <AnimatePresence>
            {winBurst && !drawing && (
              <motion.div
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-amber-300/60 bg-amber-400/18 px-4 py-1.5 text-xs font-black text-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.28)]"
              >
                <Sparkles className="h-4 w-4 text-amber-300" /> {winBurst}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {tiers.map((tier) => {
            const isTierActive =
              drawn.length > 0 &&
              ((tier.matchReq > 0 && liveMainMatches === tier.matchReq) ||
                (tier.matchReq === 0 && liveMainMatches < 3 && liveBonusHit))
            return (
              <div
                key={tier.label}
                className={`rounded-xl border p-2 text-center transition ${
                  isTierActive
                    ? 'border-amber-300 bg-amber-400/20 shadow-[0_0_18px_rgba(251,191,36,0.35)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)]'
                }`}
              >
                <p className={`text-[10px] font-semibold ${isTierActive ? 'text-amber-200' : 'text-[var(--text-muted)]'}`}>
                  {tier.label}
                </p>
                <p className="mt-0.5 text-sm font-black text-[var(--accent-primary)] tabular-nums">{tier.formatted}</p>
              </div>
            )
          })}
        </div>

        <p className="text-center text-xs font-semibold text-[var(--text-secondary)]">{message}</p>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Quick Pick | Bonus | Draw CTA */}
      <div
        data-mobile-thumb-bar="lottery-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          disabled={active || drawing}
          onClick={quickPick}
          className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-amber-400/45 bg-amber-400/15 px-3 py-2 text-xs font-extrabold text-amber-200 active:scale-[0.97] disabled:opacity-40"
        >
          Quick
        </button>
        <button
          type="button"
          disabled={active || drawing}
          onClick={() => {
            playSound('click')
            triggerHaptic('tap')
            setBonusMode((current) => !current)
          }}
          className={`flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border px-2.5 py-2 text-xs font-extrabold active:scale-[0.97] disabled:opacity-40 ${
            bonusMode
              ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
              : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
          }`}
        >
          B:{bonus ?? '—'}
        </button>
        <button
          type="button"
          disabled={active || drawing}
          onClick={() => start(readDockStake(stake))}
          className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {drawing ? `Drawing ${revealedCount}/7` : `Draw (${ticket.length}/6) · ${formatCredits(stake)}`}
          </span>
        </button>
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />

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
