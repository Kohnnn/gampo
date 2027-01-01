import { useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Shuffle } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { PixiGridBackdrop, type PixiGridBackdropHandle } from '../../engines/grid'
import { nextInt, shuffle } from '../../core/rng'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

const TOTAL_TILES = 25
const MINE_COUNTS = Array.from({ length: 24 }, (_, idx) => idx + 1)

type TileState = {
  id: number
  kind: 'hidden' | 'gem' | 'bomb'
  revealed: boolean
  detonated?: boolean
  missed?: boolean
}

type WinBannerState = {
  multiplier: number
  profit: number
  payout: number
}

let minesPitchCtx: AudioContext | null = null

/** Escalating musical crystal chime that rises in pitch with each consecutive safe gem hit. */
function playEscalatingGemChime(step: number) {
  const { soundMuted, volume } = walletStore.getState()
  if (soundMuted || volume <= 0 || typeof window === 'undefined') return
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) {
      playSound('flip')
      return
    }
    if (!minesPitchCtx) minesPitchCtx = new AudioCtor()
    if (minesPitchCtx.state === 'suspended') {
      void minesPitchCtx.resume().catch(() => undefined)
    }
    // Semitone-escalating major pentatonic feel (base 440Hz, climbs cleanly per gem)
    const semitone = Math.min(20, step - 1)
    const baseFreq = 440 * Math.pow(2, semitone / 12)
    const now = minesPitchCtx.currentTime

    const osc1 = minesPitchCtx.createOscillator()
    const osc2 = minesPitchCtx.createOscillator()
    const gain = minesPitchCtx.createGain()

    osc1.type = 'sine'
    osc1.frequency.setValueAtTime(baseFreq, now)
    osc2.type = 'triangle'
    osc2.frequency.setValueAtTime(baseFreq * 1.5, now)

    const peak = Math.min(0.18, volume * 0.22)
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(peak, now + 0.014)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19)

    osc1.connect(gain)
    osc2.connect(gain)
    gain.connect(minesPitchCtx.destination)

    osc1.start(now)
    osc2.start(now)
    osc1.stop(now + 0.2)
    osc2.stop(now + 0.2)
  } catch {
    playSound('flip')
  }
}

function makeInitialTiles(): TileState[] {
  return Array.from({ length: TOTAL_TILES }, (_, index) => ({
    id: index,
    kind: 'hidden',
    revealed: false,
  }))
}

function minesMultiplier(picks: number, mineCount: number): number {
  if (picks <= 0) return 1
  let survivalProbability = 1
  for (let step = 0; step < picks; step += 1) {
    survivalProbability *= (TOTAL_TILES - mineCount - step) / (TOTAL_TILES - step)
  }
  if (survivalProbability <= 0) return 1
  return round2(Math.min(500, 0.97 / survivalProbability))
}

function EmeraldGemSvg({ dimmed }: { dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none h-[66%] w-[66%] select-none ${
        dimmed ? 'opacity-50 saturate-75' : 'drop-shadow-[0_0_14px_rgba(0,231,1,0.72)]'
      }`}
    >
      <defs>
        <linearGradient id="mines-gem-top" x1="18" y1="10" x2="62" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#b8ffbe" />
          <stop offset="45%" stopColor="#00e701" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <linearGradient id="mines-gem-left" x1="12" y1="24" x2="40" y2="72" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#065f46" />
        </linearGradient>
        <linearGradient id="mines-gem-right" x1="68" y1="24" x2="40" y2="72" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#022c22" />
        </linearGradient>
      </defs>
      {/* Outer faceted emerald silhouette */}
      <polygon points="24,12 56,12 70,30 40,70 10,30" fill="url(#mines-gem-top)" />
      {/* Crown side facets */}
      <polygon points="24,12 10,30 26,30" fill="#6ee7b7" fillOpacity="0.7" />
      <polygon points="56,12 70,30 54,30" fill="#047857" fillOpacity="0.75" />
      {/* Pavilion facets */}
      <polygon points="10,30 26,30 40,70" fill="url(#mines-gem-left)" />
      <polygon points="70,30 54,30 40,70" fill="url(#mines-gem-right)" />
      <polygon points="26,30 54,30 40,70" fill="#00e701" fillOpacity="0.55" />
      {/* Luminous table facet */}
      <polygon points="28,17 52,17 56,28 24,28" fill="#d9ffe0" fillOpacity="0.65" />
      {/* Crisp specular edges */}
      <polygon
        points="24,12 56,12 70,30 40,70 10,30"
        stroke="#a7f3d0"
        strokeOpacity="0.85"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M10 30H70M26 30L40 70L54 30M24 12L26 30M56 12L54 30" stroke="#ecfdf5" strokeOpacity="0.38" strokeWidth="1.1" />
    </svg>
  )
}

function NavalMineSvg({ detonated, dimmed }: { detonated?: boolean; dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none h-[68%] w-[68%] select-none ${
        detonated
          ? 'drop-shadow-[0_0_18px_rgba(255,48,88,0.95)]'
          : dimmed
            ? 'opacity-50 saturate-75'
            : 'drop-shadow-[0_0_10px_rgba(244,63,94,0.65)]'
      }`}
    >
      <defs>
        <radialGradient id="mines-bomb-body" cx="36%" cy="32%" r="65%">
          <stop offset="0%" stopColor="#64748b" />
          <stop offset="48%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#090d16" />
        </radialGradient>
        <radialGradient id="mines-bomb-core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff1f2" />
          <stop offset="40%" stopColor="#ff2e55" />
          <stop offset="100%" stopColor="#9f1239" />
        </radialGradient>
      </defs>
      {/* Fiery blast starburst behind detonated mine */}
      {detonated && (
        <path
          d="M40 3 L47 21 L66 11 L57 29 L77 35 L59 45 L71 64 L50 56 L40 77 L30 56 L9 64 L21 45 L3 35 L23 29 L14 11 L33 21 Z"
          fill="#ff2e55"
          fillOpacity="0.34"
        />
      )}
      {/* 8 naval mine spikes */}
      {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
        <g key={deg} transform={`rotate(${deg} 40 40)`}>
          <rect x="37" y="9" width="6" height="12" rx="2.5" fill="#334155" stroke="#0f172a" strokeWidth="1" />
          <circle cx="40" cy="11" r="2.2" fill={detonated ? '#fb7185' : '#94a3b8'} />
        </g>
      ))}
      {/* Main armored sphere */}
      <circle cx="40" cy="40" r="21" fill="url(#mines-bomb-body)" stroke="#475569" strokeWidth="1.6" />
      {/* Glowing crimson trigger core */}
      <circle cx="40" cy="40" r="8.5" fill="url(#mines-bomb-core)" />
      <circle cx="40" cy="40" r="8.5" stroke="#fda4af" strokeOpacity="0.7" strokeWidth="1.2" />
      {/* Metallic specular crescent */}
      <path d="M27 32 C29 26, 35 23, 41 23" stroke="#e2e8f0" strokeOpacity="0.45" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}

export function MinesGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)

  const [bombCount, setBombCount] = useState<number>(3)
  const [inRound, setInRound] = useState(false)
  const [picks, setPicks] = useState(0)
  const [cells, setCells] = useState<TileState[]>(makeInitialTiles)
  const [bombs, setBombs] = useState<Set<number>>(new Set())
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [winBanner, setWinBanner] = useState<WinBannerState | null>(null)
  const backdropRef = useRef<PixiGridBackdropHandle>(null)

  const safeTotal = TOTAL_TILES - bombCount
  const multiplier = useMemo(() => minesMultiplier(picks, bombCount), [picks, bombCount])
  const nextTileMultiplier = useMemo(
    () => (picks < safeTotal ? minesMultiplier(picks + 1, bombCount) : multiplier),
    [picks, safeTotal, bombCount, multiplier],
  )
  const profit = round2(roundStake * (multiplier - 1))
  const canCashOut = inRound && picks > 0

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
    const positions = shuffle('mines:bombs', Array.from({ length: TOTAL_TILES }, (_, index) => index)).slice(
      0,
      bombCount,
    )
    setBombs(new Set(positions))
    setCells(makeInitialTiles())
    setRoundStake(amount)
    setPicks(0)
    setWinBanner(null)
    setInRound(true)
    playSound('deal')
  }

  const cashOut = (picksOverride = picks) => {
    if (!inRound || picksOverride <= 0) return
    const effectiveMultiplier = minesMultiplier(picksOverride, bombCount)
    const payout = round2(roundStake * effectiveMultiplier)
    const collectedProfit = round2(payout - roundStake)
    creditReturn(payout, 'mines', { picks: picksOverride, mines: bombCount, multiplier: effectiveMultiplier })
    playSound('cashout')
    backdropRef.current?.triggerBurst(0.5, 0.5, '#00e701', 'win')
    finish(payout, true, { picks: picksOverride, mines: bombCount, multiplier: effectiveMultiplier })
    setWinBanner({
      multiplier: effectiveMultiplier,
      profit: collectedProfit,
      payout,
    })
    setCells((current) =>
      current.map((tile, idx) =>
        tile.revealed
          ? tile
          : {
              ...tile,
              revealed: true,
              kind: bombs.has(idx) ? 'bomb' : 'gem',
              missed: true,
            },
      ),
    )
    setInRound(false)
    setBombs(new Set())
  }

  const onTileClick = (index: number) => {
    if (!inRound || cells[index]?.revealed) return
    const isBomb = bombs.has(index)
    const nx = ((index % 5) + 0.5) / 5
    const ny = (Math.floor(index / 5) + 0.5) / 5
    backdropRef.current?.triggerBurst(nx, ny, isBomb ? '#ff2e55' : '#00e701', isBomb ? 'bomb' : 'gem')

    if (isBomb) {
      playSound('explode')
      setCells((current) =>
        current.map((tile, idx) => {
          if (idx === index) {
            return { ...tile, revealed: true, kind: 'bomb', detonated: true }
          }
          if (tile.revealed) return tile
          return {
            ...tile,
            revealed: true,
            kind: bombs.has(idx) ? 'bomb' : 'gem',
            missed: true,
          }
        }),
      )
      finish(0, false, { picks, bombs: bombCount })
      setWinBanner(null)
      setInRound(false)
      setPicks(0)
      return
    }

    const nextPicks = picks + 1
    playEscalatingGemChime(nextPicks)

    const nextCells = cells.map((tile, idx): TileState =>
      idx === index ? { ...tile, revealed: true, kind: 'gem' } : tile,
    )
    setCells(nextCells)
    setPicks(nextPicks)
    if (nextPicks >= safeTotal) {
      cashOut(nextPicks)
    }
  }

  const pickRandomTile = () => {
    if (!inRound) return
    const hiddenIndices = cells
      .map((tile, idx) => (!tile.revealed ? idx : -1))
      .filter((idx) => idx >= 0)
    if (!hiddenIndices.length) return
    const chosen = hiddenIndices[nextInt(`mines:random:${Date.now()}:${picks}`, hiddenIndices.length)]
    onTileClick(chosen)
  }

  return (
    <GameWorkspace
      game="mines"
      onPlay={startRound}
      activeRound={inRound}
      onCashOut={canCashOut ? () => cashOut() : undefined}
      supportsAuto={false}
      expectedMultiplier={inRound ? nextTileMultiplier : minesMultiplier(1, bombCount)}
      results={results}
      betDockChildren={
        <div className="space-y-3">
          {/* Stake 1:1 Mines Dropdown + Read-Only Gems Counter */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="mines-count-select"
                className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]"
              >
                Mines
              </label>
              <select
                id="mines-count-select"
                disabled={inRound}
                value={bombCount}
                onChange={(event) => {
                  setBombCount(Number(event.target.value))
                  playSound('click')
                }}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-extrabold tabular-nums text-white outline-none transition focus:border-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {MINE_COUNTS.map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">Gems</span>
              <div
                aria-label="Gems count"
                className="flex h-[34px] w-full items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 text-xs font-extrabold tabular-nums text-emerald-300"
              >
                {safeTotal}
              </div>
            </div>
          </div>

          {/* Compact Next Multiplier + Total Profit Readout */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Next Multiplier
                </p>
                <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-gold)]">
                  {formatMultiplier(nextTileMultiplier)}
                </p>
              </div>
              <div className="border-l border-[var(--border)] pl-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Total Profit ({formatMultiplier(multiplier)})
                </p>
                <p
                  className={`mt-0.5 text-sm font-black tabular-nums ${
                    profit > 0 ? 'text-[var(--accent-primary)]' : 'text-white'
                  }`}
                >
                  {profit > 0 ? `+${formatCredits(profit)}` : formatCredits(0)}
                </p>
              </div>
            </div>
          </div>

          {/* Pick Random Tile CTA during active round */}
          {inRound && (
            <button
              type="button"
              onClick={pickRandomTile}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#3a5465] bg-[#2f4553] px-3 py-2.5 text-xs font-extrabold text-white shadow-[0_3px_0_#1e3340] transition hover:bg-[#3a5465] active:translate-y-[2px] active:shadow-[0_1px_0_#1e3340]"
            >
              <Shuffle className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Pick Random Tile
            </button>
          )}
        </div>
      }
    >
      <div className="relative mx-auto flex w-full max-w-[520px] items-center justify-center py-2">
        <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-65" intensity={1.1} />

        {/* 5x5 Authentic Stake 3D Beveled Tile Grid */}
        <div
          className="relative z-10 grid w-full max-w-[464px] grid-cols-5 gap-2.5 sm:gap-3"
          role="grid"
          aria-label="5 by 5 mines vault board"
        >
          {cells.map((tile, index) => {
            const isGem = tile.revealed && tile.kind === 'gem'
            const isBomb = tile.revealed && tile.kind === 'bomb'
            const clickable = inRound && !tile.revealed

            return (
              <motion.button
                key={tile.id}
                type="button"
                disabled={!clickable}
                onClick={() => onTileClick(index)}
                aria-label={`Vault tile ${index + 1}`}
                initial={false}
                animate={
                  tile.revealed
                    ? { scale: tile.detonated ? [1.14, 1] : tile.missed ? 1 : [0.88, 1.05, 1] }
                    : { scale: 1 }
                }
                transition={{ duration: turboMode ? 0.08 : 0.22, ease: 'easeOut' }}
                className={`group relative flex aspect-square items-center justify-center overflow-hidden rounded-xl transition-all duration-150 ${
                  isGem
                    ? tile.missed
                      ? 'border border-[#1e3340] bg-[#071824]/85 opacity-55'
                      : 'border border-[#00e701]/45 bg-[radial-gradient(circle_at_50%_46%,rgba(0,231,1,0.28),rgba(7,24,36,0.96)_72%)] shadow-[inset_0_2px_10px_rgba(0,0,0,0.65),0_0_20px_rgba(0,231,1,0.22)]'
                    : isBomb
                      ? tile.detonated
                        ? 'border-2 border-rose-500 bg-[radial-gradient(circle_at_50%_50%,rgba(255,46,85,0.48),rgba(38,9,18,0.98)_72%)] shadow-[0_0_28px_rgba(244,63,94,0.62)]'
                        : 'border border-rose-500/25 bg-[#071824]/85 opacity-55'
                      : clickable
                        ? 'cursor-pointer bg-[#2f4553] shadow-[0_5px_0_#1e3340] hover:-translate-y-0.5 hover:bg-[#3a5465] hover:shadow-[0_6px_0_#1e3340] active:translate-y-[3px] active:shadow-[0_2px_0_#1e3340]'
                        : 'bg-[#2f4553]/85 shadow-[0_5px_0_#1e3340]/85 opacity-90'
                }`}
              >
                {!tile.revealed && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-1.5 top-1 h-[2px] rounded-full bg-white/10"
                  />
                )}

                {isGem && <EmeraldGemSvg dimmed={tile.missed} />}
                {isBomb && <NavalMineSvg detonated={tile.detonated} dimmed={tile.missed} />}
              </motion.button>
            )
          })}
        </div>

        {/* Stake-Style Centered Floating Win Modal over Grid upon Collecting */}
        <AnimatePresence>
          {winBanner && !inRound && (
            <motion.button
              type="button"
              initial={{ opacity: 0, scale: 0.86 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              onClick={() => setWinBanner(null)}
              aria-label={`Collected ${formatMultiplier(winBanner.multiplier)} for ${formatCredits(winBanner.payout)}`}
              className="absolute z-30 flex min-w-[204px] flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[#1a2c38]/95 px-7 py-5 text-center shadow-[0_16px_48px_rgba(0,0,0,0.72),0_0_32px_rgba(0,231,1,0.34)] backdrop-blur-sm"
            >
              <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                {formatMultiplier(winBanner.multiplier)}
              </span>
              <span className="my-2.5 h-px w-16 bg-[#2f4553]" aria-hidden="true" />
              <span className="text-sm font-extrabold tabular-nums text-white">
                +{formatCredits(winBanner.profit)}
              </span>
              <span className="mt-0.5 text-[11px] font-semibold tabular-nums text-[#b1bad3]">
                Return {formatCredits(winBanner.payout)}
              </span>
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </GameWorkspace>
  )
}
