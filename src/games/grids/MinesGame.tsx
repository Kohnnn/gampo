import { useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { GameWorkspace } from '../../ui'
import { PixiGridBackdrop, type PixiGridBackdropHandle } from '../../engines/grid'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

const MINE_PRESETS = [1, 3, 5, 10, 16, 20] as const
type MinePreset = (typeof MINE_PRESETS)[number]

type TileState = {
  id: number
  kind: 'hidden' | 'gem' | 'bomb'
  revealed: boolean
  detonated?: boolean
  missed?: boolean
}

const TOTAL_TILES = 25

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

export function MinesGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const [bombCount, setBombCount] = useState<MinePreset>(3)
  const [inRound, setInRound] = useState(false)
  const [picks, setPicks] = useState(0)
  const [cells, setCells] = useState<TileState[]>(makeInitialTiles)
  const [bombs, setBombs] = useState<Set<number>>(new Set())
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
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
    setInRound(true)
    playSound('deal')
  }

  const cashOut = (picksOverride = picks) => {
    if (!inRound || picksOverride <= 0) return
    const effectiveMultiplier = minesMultiplier(picksOverride, bombCount)
    const payout = round2(roundStake * effectiveMultiplier)
    creditReturn(payout, 'mines', { picks: picksOverride, mines: bombCount, multiplier: effectiveMultiplier })
    playSound('cashout')
    backdropRef.current?.triggerBurst(0.5, 0.5, '#f5c451', 'win')
    finish(payout, true, { picks: picksOverride, mines: bombCount, multiplier: effectiveMultiplier })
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
    backdropRef.current?.triggerBurst(nx, ny, isBomb ? '#ff5b62' : '#36e5a0', isBomb ? 'bomb' : 'gem')
    playSound(isBomb ? 'explode' : 'flip')

    if (isBomb) {
      setCells((current) =>
        current.map((tile, idx) => {
          if (idx === index) {
            return { ...tile, revealed: true, kind: 'bomb', detonated: true }
          }
          if (bombs.has(idx)) {
            return { ...tile, revealed: true, kind: 'bomb', missed: true }
          }
          return tile
        }),
      )
      finish(0, false, { picks, bombs: bombCount })
      setInRound(false)
      setPicks(0)
      return
    }

    const nextCells = cells.map((tile, idx): TileState =>
      idx === index ? { ...tile, revealed: true, kind: 'gem' } : tile,
    )
    setCells(nextCells)
    const nextPicks = picks + 1
    setPicks(nextPicks)
    if (nextPicks >= safeTotal) {
      cashOut(nextPicks)
    }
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
          <div>
            <p className="mb-1.5 text-xs text-slate-400">Mines count</p>
            <div className="grid grid-cols-3 gap-1.5">
              {MINE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={inRound}
                  onClick={() => {
                    setBombCount(preset)
                    playSound('click')
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-bold tabular-nums transition ${
                    bombCount === preset
                      ? 'border-gold-300/75 bg-gold-400/20 text-gold-100 shadow-[0_0_12px_rgba(245,196,81,0.2)]'
                      : 'border-white/10 bg-black/25 text-slate-400 hover:border-white/25 hover:text-white'
                  } disabled:opacity-45`}
                >
                  {preset} {preset === 1 ? 'mine' : 'mines'}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-gold-400/20 bg-[linear-gradient(180deg,rgba(15,23,28,0.9),rgba(8,13,18,0.95))] p-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Current Multiplier</p>
                <p className="mt-1 text-lg font-black tabular-nums text-emerald-300">
                  {formatMultiplier(multiplier)}
                </p>
              </div>
              <div className="border-l border-white/10 pl-3">
                <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Next Tile</p>
                <p className="mt-1 text-lg font-black tabular-nums text-gold-200">
                  {formatMultiplier(nextTileMultiplier)}
                </p>
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2 text-[11px] text-slate-400">
              <span>Safe gems left</span>
              <span className="font-bold tabular-nums text-white">
                {Math.max(0, safeTotal - picks)} / {safeTotal}
              </span>
            </div>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-gold-400/25 bg-[radial-gradient(circle_at_50%_0%,rgba(245,196,81,0.08),transparent_55%),#070e12] p-4 shadow-2xl">
        <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-85" intensity={1.25} />
        <div className="relative z-10 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <span className="inline-flex items-center gap-2 rounded-full border border-gold-400/25 bg-black/35 px-3 py-1">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
              {bombCount} hidden {bombCount === 1 ? 'mine' : 'mines'}
            </span>
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-black/35 px-3 py-1 font-semibold text-emerald-200">
              {picks} / {safeTotal} safe gems revealed
            </span>
          </div>

          <div
            className="mx-auto grid w-full max-w-[440px] grid-cols-5 gap-2.5"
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
                      ? { rotateY: [turboMode ? 0 : 90, 0], scale: tile.detonated ? [1.12, 1] : [1.06, 1] }
                      : { rotateY: 0, scale: 1 }
                  }
                  transition={{ duration: turboMode ? 0.08 : 0.24, ease: 'easeOut' }}
                  whileTap={clickable ? { scale: 0.94 } : undefined}
                  className={`group relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border transition-all duration-150 ${
                    isGem
                      ? tile.missed
                        ? 'border-emerald-400/25 bg-emerald-950/35 opacity-60'
                        : 'border-emerald-300/80 bg-[radial-gradient(circle_at_50%_42%,rgba(52,211,153,0.34),rgba(7,31,26,0.96))] shadow-[0_0_20px_rgba(52,211,153,0.32),inset_0_1px_0_rgba(167,243,208,0.4)]'
                      : isBomb
                        ? tile.detonated
                          ? 'border-rose-400 bg-[radial-gradient(circle_at_50%_50%,rgba(244,63,94,0.52),rgba(42,10,18,0.98))] shadow-[0_0_26px_rgba(244,63,94,0.65)]'
                          : 'border-rose-400/35 bg-rose-950/45 opacity-75'
                        : clickable
                          ? 'cursor-pointer border-gold-400/40 bg-[linear-gradient(155deg,#1d2730_0%,#111820_54%,#0a0f15_100%)] shadow-[inset_0_1px_0_rgba(245,196,81,0.32),inset_0_-3px_0_rgba(0,0,0,0.65),0_6px_14px_rgba(0,0,0,0.5)] hover:-translate-y-0.5 hover:border-gold-300/80 hover:shadow-[0_0_20px_rgba(245,196,81,0.28),inset_0_1px_0_rgba(254,243,199,0.5)] active:translate-y-0'
                          : 'border-gold-400/20 bg-[linear-gradient(155deg,#172028_0%,#0f161d_56%,#090e13_100%)] shadow-[inset_0_1px_0_rgba(245,196,81,0.16),inset_0_-2px_0_rgba(0,0,0,0.55)]'
                  }`}
                >
                  {!tile.revealed && (
                    <>
                      <span
                        className={`pointer-events-none absolute inset-[4px] rounded-[8px] border ${
                          clickable ? 'border-gold-300/20 group-hover:border-gold-300/45' : 'border-white/[0.05]'
                        }`}
                      />
                      <span
                        className={`h-2.5 w-2.5 rotate-45 rounded-[2px] border transition-transform duration-150 ${
                          clickable
                            ? 'border-gold-300/60 bg-gold-400/25 group-hover:scale-125 group-hover:bg-gold-300/60'
                            : 'border-gold-400/20 bg-gold-400/10'
                        }`}
                      />
                    </>
                  )}

                  {isGem && (
                    <img
                      src="/assets/games/mines/gem-green.webp"
                      alt="Revealed emerald gem"
                      className={`pointer-events-none h-[72%] w-[72%] object-contain drop-shadow-[0_0_12px_rgba(52,211,153,0.75)] ${
                        tile.missed ? 'opacity-65 saturate-75' : ''
                      }`}
                      draggable={false}
                    />
                  )}

                  {isBomb && (
                    <>
                      {tile.detonated && (
                        <img
                          src="/assets/games/mines/bomb-explosion.webp"
                          alt=""
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 m-auto h-[95%] w-[95%] object-contain opacity-95"
                          draggable={false}
                        />
                      )}
                      <img
                        src="/assets/games/mines/bomb.webp"
                        alt="Revealed mine"
                        className={`pointer-events-none relative z-10 h-[70%] w-[70%] object-contain drop-shadow-[0_0_12px_rgba(244,63,94,0.8)] ${
                          tile.missed ? 'opacity-80' : ''
                        }`}
                        draggable={false}
                      />
                    </>
                  )}
                </motion.button>
              )
            })}
          </div>

          <div className="mx-auto max-w-[440px]">
            <button
              type="button"
              disabled={!canCashOut}
              onClick={() => cashOut()}
              className={`w-full rounded-xl border-2 px-4 py-3 text-sm font-black tracking-wide transition ${
                canCashOut
                  ? 'cursor-pointer border-emerald-300 bg-emerald-500 text-obsidian-950 shadow-[0_0_24px_rgba(52,211,153,0.55)] hover:bg-emerald-400'
                  : 'cursor-not-allowed border-white/10 bg-obsidian-900/75 text-slate-500'
              }`}
            >
              {canCashOut
                ? `CASH OUT ${formatMultiplier(multiplier)} (+${formatCredits(profit)})`
                : inRound
                  ? 'Reveal a Safe Tile to Build Return'
                  : 'Place Practice Bet in the Dock to Open Vault'}
            </button>
          </div>
        </div>
      </div>
    </GameWorkspace>
  )
}
