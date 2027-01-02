import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Crown, Dices, Flame, RotateCcw, Sparkles, Trash2 } from 'lucide-react'
import type { BetResult, FairnessReceipt } from '../../core/types'
import { nextRange, nextRoll } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { BigWinOverlay, GameWorkspace } from '../../ui'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-roll') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

// 15-tile horizontal roulette order
const ROLL_ORDER = [0, 11, 5, 10, 6, 9, 7, 8, 1, 14, 2, 13, 3, 12, 4] as const
type RollPocket = (typeof ROLL_ORDER)[number]
type RollLane = 'red' | 'green' | 'black' | 'bait'

const TILE_WIDTH = 78
const TILE_GAP = 6
const TILE_PITCH = TILE_WIDTH + TILE_GAP
const REEL_CYCLES = 9
const BAIT_NUMBERS = new Set<number>([4, 11])
const QUICK_CHIPS = [1, 10, 50, 100] as const

interface RollHistoryItem {
  id: string
  pocket: RollPocket
  color: 'red' | 'green' | 'black'
  isBait: boolean
  nonce: number
}

interface LaneMeta {
  id: RollLane
  label: string
  sublabel: string
  multiplier: number
  accent: string
  borderClass: string
  bgClass: string
  pillClass: string
}

const LANES: readonly LaneMeta[] = [
  {
    id: 'red',
    label: 'RED 1–7',
    sublabel: '7 of 15 pockets',
    multiplier: 2,
    accent: '#de4c41',
    borderClass: 'border-[#de4c41]/55 hover:border-[#de4c41]',
    bgClass: 'bg-gradient-to-b from-[#de4c41]/20 to-[#de4c41]/5',
    pillClass: 'bg-[#de4c41] text-white',
  },
  {
    id: 'green',
    label: 'GREEN 0',
    sublabel: '1 of 15 · Dice',
    multiplier: 14,
    accent: '#00e701',
    borderClass: 'border-[#00e701]/55 hover:border-[#00e701]',
    bgClass: 'bg-gradient-to-b from-[#00e701]/20 to-[#00c74d]/5',
    pillClass: 'bg-[#00c74d] text-[#041d08]',
  },
  {
    id: 'black',
    label: 'BLACK 8–14',
    sublabel: '7 of 15 pockets',
    multiplier: 2,
    accent: '#94a3b8',
    borderClass: 'border-[#3a4758] hover:border-[#64748b]',
    bgClass: 'bg-gradient-to-b from-[#26303d]/80 to-[#151b23]',
    pillClass: 'bg-[#26303d] text-white border border-white/15',
  },
  {
    id: 'bait',
    label: 'BAIT 4 & 11',
    sublabel: '2 of 15 · Gold',
    multiplier: 7,
    accent: '#f5a623',
    borderClass: 'border-[#f5a623]/60 hover:border-[#f5a623]',
    bgClass: 'bg-gradient-to-b from-[#f5a623]/20 to-[#f5a623]/5',
    pillClass: 'bg-[#f5a623] text-[#1a1102]',
  },
]

function pocketColor(pocket: number): 'red' | 'green' | 'black' {
  if (pocket === 0) return 'green'
  return pocket <= 7 ? 'red' : 'black'
}

function isBaitPocket(pocket: number): boolean {
  return BAIT_NUMBERS.has(pocket)
}

function pocketMatchesLane(pocket: number, lane: RollLane): boolean {
  if (lane === 'green') return pocket === 0
  if (lane === 'red') return pocket >= 1 && pocket <= 7
  if (lane === 'black') return pocket >= 8 && pocket <= 14
  return BAIT_NUMBERS.has(pocket)
}

function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5)
}

export function RollGame() {
  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const turboMode = useWalletStore((s) => s.turboMode)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(93.33, oddsMode)

  const [laneStakes, setLaneStakes] = useState<Record<RollLane, number>>({
    red: 0,
    green: 0,
    black: 0,
    bait: 0,
  })
  const [selectedChip, setSelectedChip] = useState<number>(10)
  const [defaultLane, setDefaultLane] = useState<RollLane>('red')
  const [spinning, setSpinning] = useState(false)
  const [lastPocket, setLastPocket] = useState<RollPocket | null>(null)
  const [lastSummary, setLastSummary] = useState<{
    pocket: RollPocket
    totalStake: number
    totalReturn: number
    won: boolean
  } | null>(null)
  const [history, setHistory] = useState<RollHistoryItem[]>([])
  const [greenStreak, setGreenStreak] = useState(0)
  const [bestGreenStreak, setBestGreenStreak] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  const viewportRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const rafRef = useRef<number | null>(null)
  const currentOffsetRef = useRef<number>(0)
  const spinningRef = useRef(false)
  const activePocketIndexRef = useRef<number>(0)

  const reelTiles = useMemo(() => {
    const out: RollPocket[] = []
    for (let cycle = 0; cycle < REEL_CYCLES; cycle += 1) {
      for (const pocket of ROLL_ORDER) {
        out.push(pocket)
      }
    }
    return out
  }, [])

  const totalBoardStake = useMemo(
    () => round2(laneStakes.red + laneStakes.green + laneStakes.black + laneStakes.bait),
    [laneStakes],
  )

  const distribution = useMemo(() => {
    const sample = history.slice(0, 100)
    const count = sample.length
    if (count === 0) {
      return { red: 0, black: 0, green: 0, bait: 0, count: 0 }
    }
    let red = 0
    let black = 0
    let green = 0
    let bait = 0
    for (const item of sample) {
      if (item.color === 'red') red += 1
      else if (item.color === 'black') black += 1
      else green += 1
      if (item.isBait) bait += 1
    }
    return {
      red: Math.round((red / count) * 100),
      black: Math.round((black / count) * 100),
      green: Math.round((green / count) * 100),
      bait: Math.round((bait / count) * 100),
      count,
    }
  }, [history])

  const droughtRadar = useMemo(() => {
    const greenIdx = history.findIndex((item) => item.pocket === 0)
    const baitIdx = history.findIndex((item) => item.isBait)
    const spinsSinceGreen = greenIdx === -1 ? history.length : greenIdx
    const spinsSinceBait = baitIdx === -1 ? history.length : baitIdx

    const sample20 = history.slice(0, 20)
    let red20 = 0
    let black20 = 0
    let green20 = 0
    let bait20 = 0
    for (const item of sample20) {
      if (item.color === 'red') red20 += 1
      else if (item.color === 'black') black20 += 1
      else green20 += 1
      if (item.isBait) bait20 += 1
    }

    return {
      spinsSinceGreen,
      greenSeen: greenIdx !== -1,
      spinsSinceBait,
      baitSeen: baitIdx !== -1,
      sampleCount: sample20.length,
      red20,
      black20,
      green20,
      bait20,
    }
  }, [history])

  const applyTransform = useCallback((offsetPx: number) => {
    currentOffsetRef.current = offsetPx
    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${-offsetPx}px, 0, 0)`
    }
  }, [])

  // Position reel cleanly on initial pocket 0 and keep centered on viewport resize
  useEffect(() => {
    const centerCurrentPocket = () => {
      if (spinningRef.current) return
      const vpWidth = viewportRef.current?.clientWidth ?? 680
      const centeredOffset =
        activePocketIndexRef.current * TILE_PITCH + TILE_WIDTH / 2 - vpWidth / 2
      applyTransform(centeredOffset)
    }

    const initialIndex = ROLL_ORDER.length * 2 // pocket 0 in cycle 2
    activePocketIndexRef.current = initialIndex
    centerCurrentPocket()

    const vpEl = viewportRef.current
    const observer =
      typeof ResizeObserver !== 'undefined' && vpEl
        ? new ResizeObserver(() => centerCurrentPocket())
        : null
    if (observer && vpEl) observer.observe(vpEl)

    return () => {
      observer?.disconnect()
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
      }
    }
  }, [applyTransform])

  const addLaneStake = useCallback(
    (lane: RollLane, delta: number) => {
      if (spinningRef.current) return
      playSound('chip')
      triggerHaptic('tap')
      setDefaultLane(lane)
      setLaneStakes((prev) => {
        const currentTotal = prev.red + prev.green + prev.black + prev.bait
        const available = Math.max(0, balance - currentTotal)
        const add = Math.min(delta, available)
        if (add <= 0) return prev
        return { ...prev, [lane]: round2(prev[lane] + add) }
      })
    },
    [balance],
  )

  const clearLanes = useCallback(() => {
    if (spinningRef.current) return
    playSound('click')
    setLaneStakes({ red: 0, green: 0, black: 0, bait: 0 })
  }, [])

  const doubleLanes = useCallback(() => {
    if (spinningRef.current) return
    playSound('chip')
    setLaneStakes((prev) => {
      const total = prev.red + prev.green + prev.black + prev.bait
      if (total <= 0) return prev
      const scale = total * 2 <= balance ? 2 : balance / total
      if (scale <= 1) return prev
      return {
        red: round2(prev.red * scale),
        green: round2(prev.green * scale),
        black: round2(prev.black * scale),
        bait: round2(prev.bait * scale),
      }
    })
  }, [balance])

  const settleSpin = useCallback(
    (
      pocket: RollPocket,
      receipt: FairnessReceipt,
      wageredLanes: Record<RollLane, number>,
      totalStake: number,
    ) => {
      let totalReturn = 0
      for (const lane of LANES) {
        const laneAmt = wageredLanes[lane.id]
        if (laneAmt > 0 && pocketMatchesLane(pocket, lane.id)) {
          const effMult = oddsPayoutMultiplier(lane.multiplier, 0.9333, oddsMode)
          totalReturn = round2(totalReturn + laneAmt * effMult)
        }
      }

      const net = round2(totalReturn - totalStake)
      const won = totalReturn > 0
      const effectiveMultiplier = totalStake > 0 ? round2(totalReturn / totalStake) : 0

      if (totalReturn > 0) {
        creditReturn(totalReturn, 'roll', {
          pocket,
          color: pocketColor(pocket),
          isBait: isBaitPocket(pocket),
          lanes: wageredLanes,
          nonce: receipt.nonce,
        })
      }

      const color = pocketColor(pocket)
      const bait = isBaitPocket(pocket)

      setLastPocket(pocket)
      setLastSummary({ pocket, totalStake, totalReturn, won })
      setHistory((prev) => [
        {
          id: `roll-${receipt.nonce}-${Date.now()}`,
          pocket,
          color,
          isBait: bait,
          nonce: receipt.nonce,
        },
        ...prev,
      ].slice(0, 100))

      setGreenStreak((prev) => {
        const next = pocket === 0 ? prev + 1 : 0
        if (next > bestGreenStreak) setBestGreenStreak(next)
        return next
      })

      const betResult: BetResult = {
        id: `roll-${receipt.nonce}-${Date.now()}`,
        game: 'roll',
        stake: totalStake,
        payout: totalReturn,
        net,
        multiplier: effectiveMultiplier,
        won: totalReturn >= totalStake && won,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { pocket, color, isBait: bait },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 16))

      if (won && pocket === 0 && wageredLanes.green > 0) {
        setBigWin({ amount: totalReturn, multiplier: effectiveMultiplier })
        playSound('slotJackpot')
        playSound('slotCoinShower', { volumeScale: 0.85 })
        triggerHaptic('bigWin')
      } else if (won && (effectiveMultiplier >= getBigWinThreshold('roll') || pocket === 0 || (bait && wageredLanes.bait > 0))) {
        setBigWin({ amount: totalReturn, multiplier: effectiveMultiplier })
        playSound('slotCoinShower')
        triggerHaptic('bigWin')
      } else if (won) {
        playSound('win')
        triggerHaptic('win')
      } else {
        playSound('lose')
      }

      spinningRef.current = false
      setSpinning(false)
    },
    [bestGreenStreak, creditReturn, oddsMode],
  )

  const spinReel = useCallback(
    (fallbackDockStake?: number) => {
      if (spinningRef.current) return

      let activeLanes = { ...laneStakes }
      let totalStake = round2(
        activeLanes.red + activeLanes.green + activeLanes.black + activeLanes.bait,
      )

      if (totalStake <= 0) {
        const stakeToUse = round2(Math.max(1, fallbackDockStake ?? selectedChip))
        activeLanes = { red: 0, green: 0, black: 0, bait: 0, [defaultLane]: stakeToUse }
        totalStake = stakeToUse
        setLaneStakes(activeLanes)
      }

      if (!placeStake(totalStake, 'roll')) {
        playSound('lose')
        return
      }

      setBigWin(null)
      spinningRef.current = true
      setSpinning(true)
      playSound('spin')
      triggerHaptic('spinKick')

      const receipt = nextRoll('roll')
      const outcomeSlot = Math.min(ROLL_ORDER.length - 1, Math.floor(receipt.roll * ROLL_ORDER.length))
      const pocket = ROLL_ORDER[outcomeSlot]

      const vpWidth = viewportRef.current?.clientWidth ?? 680
      // Reset seamlessly into cycle 1 preserving the current visual pocket
      const currentSlot = activePocketIndexRef.current % ROLL_ORDER.length
      const startIndex = ROLL_ORDER.length + currentSlot
      const startOffset = startIndex * TILE_PITCH + TILE_WIDTH / 2 - vpWidth / 2
      applyTransform(startOffset)

      // Travel 4–5 full cycles to land in cycle 6 with realistic near-miss intra-tile jitter
      const landingCycle = turboMode ? 4 : 6
      const targetIndex = landingCycle * ROLL_ORDER.length + outcomeSlot
      const nearMissJitter = nextRange('roll:jitter', -0.34, 0.34) * (TILE_WIDTH * 0.72)
      const targetOffset = targetIndex * TILE_PITCH + TILE_WIDTH / 2 - vpWidth / 2 + nearMissJitter

      const durationMs = turboMode ? 950 : 4100
      const startTs = performance.now()
      let lastTickIndex = Math.floor((startOffset + vpWidth / 2) / TILE_PITCH)

      const step = (now: number) => {
        const elapsed = now - startTs
        const progress = Math.min(1, elapsed / durationMs)
        const eased = easeOutQuint(progress)
        const offset = startOffset + (targetOffset - startOffset) * eased
        applyTransform(offset)

        const centerIdx = Math.floor((offset + vpWidth / 2) / TILE_PITCH)
        if (centerIdx !== lastTickIndex) {
          lastTickIndex = centerIdx
          playSound('caseTick', { step: Math.abs(centerIdx) % 6 })
        }

        if (progress < 1) {
          rafRef.current = window.requestAnimationFrame(step)
        } else {
          rafRef.current = null
          activePocketIndexRef.current = targetIndex
          settleSpin(pocket, receipt, activeLanes, totalStake)
        }
      }

      rafRef.current = window.requestAnimationFrame(step)
    },
    [applyTransform, defaultLane, laneStakes, placeStake, selectedChip, settleSpin, turboMode],
  )

  const handleWorkspacePlay = useCallback(
    (dockStake: number) => {
      spinReel(dockStake)
    },
    [spinReel],
  )

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handleWorkspacePlay(readDockStake(selectedChip))
  }, Boolean(bigWin) || !spinning)

  return (
    <GameWorkspace
      game="roll"
      onPlay={handleWorkspacePlay}
      activeRound={spinning}
      supportsAuto={false}
      expectedMultiplier={oddsPayoutMultiplier(
        defaultLane === 'green' ? 14 : defaultLane === 'bait' ? 7 : 2,
        0.9333,
        oddsMode,
      )}
      results={results}
      betDockChildren={
        <div className="space-y-3">
          {/* Quick Chip Selector */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">Lane Chip Size</span>
              <span className="font-bold text-[var(--accent-gold)] tabular-nums">
                +{selectedChip} GC
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {QUICK_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setSelectedChip(chip)
                  }}
                  className={`rounded-md border py-1.5 text-[11px] font-extrabold tabular-nums transition ${
                    selectedChip === chip
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-45`}
                >
                  +{chip}
                </button>
              ))}
            </div>
          </div>

          {/* Default Spacebar Lane */}
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">
              Quick Spacebar Lane
            </span>
            <div className="grid grid-cols-2 gap-1">
              {LANES.map((lane) => (
                <button
                  key={lane.id}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setDefaultLane(lane.id)
                  }}
                  className={`flex items-center justify-between rounded-md border px-2 py-1.5 text-[10px] font-extrabold transition ${
                    defaultLane === lane.id
                      ? 'border-[var(--accent-primary)] bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{lane.id.toUpperCase()}</span>
                  <span style={{ color: lane.accent }}>
                    {oddsPayoutMultiplier(lane.multiplier, 0.9333, oddsMode)}×
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Active Multi-Lane Stake Summary */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--text-muted)]">Active Board Stake</span>
              <strong className="font-black text-[var(--text-primary)] tabular-nums">
                {formatCredits(totalBoardStake)}
              </strong>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={spinning || totalBoardStake <= 0}
                onClick={doubleLanes}
                className="rounded-md border border-[var(--border)] bg-[var(--bg-surface)] py-1.5 text-[11px] font-bold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                2× Board
              </button>
              <button
                type="button"
                disabled={spinning || totalBoardStake <= 0}
                onClick={clearLanes}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] py-1.5 text-[11px] font-bold text-[var(--text-secondary)] transition hover:text-[var(--accent-danger)] disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
              {oddsCfg.shortLabel} Odds
            </span>
            <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>
      }
    >
      <div className="mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-2.5 overflow-x-clip sm:gap-4">
        {/* Top Telemetry Bar: Last 100 Rolls + Distribution + Triple-Green Streak */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2 shadow-lg sm:p-3">
          <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 sm:gap-2 sm:pb-2.5">
            <div className="flex flex-wrap items-center gap-1 text-[10px] font-bold sm:gap-2 sm:text-[11px]">
              <span className="uppercase tracking-wider text-[var(--text-muted)]">
                Last 100 ({distribution.count})
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-[#de4c41]/15 px-1.5 py-0.5 text-[#ff766b] tabular-nums sm:px-2">
                <span className="h-2 w-2 rounded-full bg-[#de4c41]" />
                Red {distribution.red}%
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-[#26303d] px-1.5 py-0.5 text-[#cbd5e1] tabular-nums sm:px-2">
                <span className="h-2 w-2 rounded-full bg-[#64748b]" />
                Black {distribution.black}%
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-[#00e701]/15 px-1.5 py-0.5 text-[#00e701] tabular-nums sm:px-2">
                <span className="h-2 w-2 rounded-full bg-[#00e701]" />
                Green {distribution.green}%
              </span>
              <span className="hidden items-center gap-1 rounded-md bg-[#f5a623]/15 px-2 py-0.5 text-[#f5a623] tabular-nums sm:inline-flex">
                <span className="h-2 w-2 rounded-full bg-[#f5a623]" />
                Bait {distribution.bait}%
              </span>
            </div>

            {/* Triple-Green Streak Tracker */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[10px] font-extrabold sm:gap-2 sm:px-2.5 sm:py-1 sm:text-[11px] ${
                greenStreak >= 3
                  ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
              title={`Triple-Green Streak tracker · Best streak: ${bestGreenStreak}`}
            >
              <Flame
                className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${greenStreak > 0 ? 'text-[#00e701]' : 'text-[var(--text-muted)]'}`}
              />
              <span>3× Green</span>
              <span className="flex items-center gap-1">
                {[0, 1, 2].map((slot) => (
                  <span
                    key={slot}
                    className={`h-2 w-2 rounded-full transition sm:h-2.5 sm:w-2.5 ${
                      greenStreak > slot
                        ? 'bg-[#00e701] shadow-[0_0_8px_#00e701]'
                        : 'bg-[var(--bg-surface-hover)]'
                    }`}
                  />
                ))}
              </span>
              <span className="tabular-nums text-[10px] text-[var(--text-muted)]">
                {Math.min(3, greenStreak)}/3
              </span>
            </div>
          </div>

          {/* Scrolling Last-100 Colored Pill Tape */}
          <div
            aria-label="Last 100 rolls tape"
            className="no-scrollbar flex min-h-[30px] items-center gap-1 overflow-x-auto border-t border-[var(--border)]/60 pt-2 sm:min-h-[34px] sm:gap-1.5 sm:pt-2.5"
          >
            {history.length === 0 ? (
              <span className="text-xs font-medium text-[var(--text-muted)]">
                Spin the 15-tile reel to populate the Last 100 tape.
              </span>
            ) : (
              history.map((item, idx) => (
                <span
                  key={item.id}
                  title={`Roll #${item.nonce}: ${item.pocket}${item.isBait ? ' (BAIT 7x)' : ''}`}
                  className={`relative grid h-7 w-7 shrink-0 place-items-center rounded-md text-[11px] font-black tabular-nums shadow-xs ${
                    item.color === 'green'
                      ? 'bg-[#00c74d] text-[#041d08] ring-1 ring-[#00e701]'
                      : item.color === 'red'
                        ? 'bg-[#de4c41] text-white'
                        : 'border border-white/15 bg-[#222b36] text-slate-100'
                  } ${idx === 0 ? 'ring-2 ring-white/80' : ''}`}
                >
                  {item.pocket}
                  {item.isBait && (
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#f5a623] ring-1 ring-[#0d1117]"
                    />
                  )}
                </span>
              ))
            )}
          </div>
        </div>

        {/* Green 0 (14x) & Gold Bait (7x) Drought / Streak Radar Bar */}
        <div
          aria-label="Green 0 and Gold Bait drought and streak radar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-2 shadow-md sm:gap-2.5 sm:px-3.5 sm:py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold ${
                droughtRadar.greenSeen && droughtRadar.spinsSinceGreen === 0
                  ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                  : droughtRadar.spinsSinceGreen >= 15
                    ? 'border-[#00e701]/70 bg-[#00e701]/12 text-[#00e701]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              <Dices className="h-3.5 w-3.5 text-[#00e701]" />
              <span>Green 0 (14×)</span>
              <span className="font-mono font-black text-white tabular-nums">
                {droughtRadar.greenSeen && droughtRadar.spinsSinceGreen === 0
                  ? 'JUST HIT!'
                  : `${droughtRadar.spinsSinceGreen} spins`}
              </span>
              {droughtRadar.spinsSinceGreen >= 15 && (
                <span className="rounded bg-[#00e701] px-1 py-0.5 text-[9px] font-black text-[#04180b]">
                  DUE
                </span>
              )}
            </div>

            <div
              className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold ${
                droughtRadar.baitSeen && droughtRadar.spinsSinceBait === 0
                  ? 'border-[#f5a623] bg-[#f5a623]/25 text-[#f5a623]'
                  : droughtRadar.spinsSinceBait >= 8
                    ? 'border-[#f5a623]/70 bg-[#f5a623]/12 text-[#f5a623]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              <Crown className="h-3.5 w-3.5 text-[#f5a623]" />
              <span>Gold Bait (7×)</span>
              <span className="font-mono font-black text-white tabular-nums">
                {droughtRadar.baitSeen && droughtRadar.spinsSinceBait === 0
                  ? 'JUST HIT!'
                  : `${droughtRadar.spinsSinceBait} spins`}
              </span>
              {droughtRadar.spinsSinceBait >= 8 && (
                <span className="rounded bg-[#f5a623] px-1 py-0.5 text-[9px] font-black text-[#1a1102]">
                  HOT
                </span>
              )}
            </div>
          </div>

          {/* Last-20 Distribution Pills */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-black tabular-nums">
            <span className="mr-0.5 uppercase tracking-wider text-[var(--text-muted)]">
              Last {droughtRadar.sampleCount || 20}:
            </span>
            <span className="rounded-md bg-[#de4c41]/20 px-2 py-1 text-[#ff766b]">
              Red {droughtRadar.red20}
            </span>
            <span className="rounded-md bg-[#26303d] px-2 py-1 text-slate-200">
              Black {droughtRadar.black20}
            </span>
            <span className="rounded-md bg-[#00e701]/20 px-2 py-1 text-[#00e701]">
              Green {droughtRadar.green20}
            </span>
            <span className="rounded-md bg-[#f5a623]/20 px-2 py-1 text-[#f5a623]">
              Bait {droughtRadar.bait20}
            </span>
          </div>
        </div>

        {/* 15-Tile Horizontal GPU Reel Stage (tightened on < md phones with 0px horizontal overflow) */}
        <div className="relative w-full overflow-hidden rounded-2xl border border-[var(--border)] bg-[#0a0e13] py-3.5 shadow-[inset_0_8px_30px_rgba(0,0,0,0.75)] sm:py-6">
          {/* Edge fade vignettes */}
          <div className="pointer-events-none absolute inset-y-0 left-0 z-20 w-10 bg-gradient-to-r from-[#0a0e13] via-[#0a0e13]/85 to-transparent sm:w-24" />
          <div className="pointer-events-none absolute inset-y-0 right-0 z-20 w-10 bg-gradient-to-l from-[#0a0e13] via-[#0a0e13]/85 to-transparent sm:w-24" />

          {/* Center Vertical Laser Needle */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center justify-between"
          >
            <span className="h-0 w-0 border-x-[7px] border-t-[9px] border-x-transparent border-t-[#00e701] drop-shadow-[0_0_8px_rgba(0,231,1,0.9)]" />
            <span className="w-[2.5px] flex-1 bg-gradient-to-b from-[#00e701] via-[#f5a623] to-[#00e701] shadow-[0_0_16px_rgba(0,231,1,0.85)]" />
            <span className="h-0 w-0 border-x-[7px] border-b-[9px] border-x-transparent border-b-[#00e701] drop-shadow-[0_0_8px_rgba(0,231,1,0.9)]" />
          </div>

          {/* Moving Reel Strip */}
          <div ref={viewportRef} className="relative w-full overflow-hidden">
            <div
              ref={trackRef}
              className="flex items-center will-change-transform"
              style={{ gap: `${TILE_GAP}px` }}
            >
              {reelTiles.map((pocket, idx) => {
                const color = pocketColor(pocket)
                const bait = isBaitPocket(pocket)
                const isLanded = !spinning && lastPocket === pocket && idx === activePocketIndexRef.current
                return (
                  <div
                    key={`${idx}-${pocket}`}
                    style={{ width: `${TILE_WIDTH}px` }}
                    className={`relative flex h-[72px] shrink-0 flex-col items-center justify-center rounded-xl border-2 select-none transition-shadow sm:h-[86px] ${
                      color === 'green'
                        ? 'border-[#00e701] bg-gradient-to-b from-[#00e701] to-[#009e3d] text-[#041d08] shadow-[inset_0_2px_0_rgba(255,255,255,0.45),0_0_22px_rgba(0,231,1,0.35)]'
                        : color === 'red'
                          ? 'border-[#f46b60]/70 bg-gradient-to-b from-[#e6554a] to-[#b53228] text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.22)]'
                          : 'border-[#3a4758] bg-gradient-to-b from-[#293443] to-[#171e27] text-slate-100 shadow-[inset_0_2px_0_rgba(255,255,255,0.12)]'
                    } ${isLanded ? 'ring-2 ring-white shadow-[0_0_26px_rgba(255,255,255,0.5)]' : ''}`}
                  >
                    {bait && (
                      <span className="absolute -top-2 inset-x-1.5 flex items-center justify-center gap-0.5 rounded-full border border-[#fde68a] bg-gradient-to-r from-[#d97706] via-[#f5a623] to-[#d97706] px-1 py-[1px] text-[8px] font-black tracking-wider text-[#1a1102] shadow-[0_0_12px_rgba(245,166,35,0.75)]">
                        <Crown className="h-2.5 w-2.5" />
                        BAIT 7×
                      </span>
                    )}

                    {color === 'green' ? (
                      <div className="flex flex-col items-center">
                        <Dices className="h-6 w-6 stroke-[2.4]" />
                        <span className="text-xs font-black tracking-wider">0 · 14×</span>
                      </div>
                    ) : (
                      <span className="text-2xl font-black tracking-tight tabular-nums">
                        {pocket}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Compact Sticky Bottom Mobile Quick-Bet Thumb Dock (< md): Red 2× | Green 14× | Black 2× */}
        <div
          data-mobile-thumb-bar="roll-quick-bet"
          className="sticky bottom-0 z-30 flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[#0c141d]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1">
              {QUICK_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setSelectedChip(chip)
                  }}
                  className={`rounded-lg border px-2 py-1 text-[10px] font-black tabular-nums transition ${
                    selectedChip === chip
                      ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  +{chip}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {totalBoardStake > 0 && (
                <button
                  type="button"
                  disabled={spinning}
                  onClick={clearLanes}
                  aria-label="Clear board stakes"
                  className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[#de4c41]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                disabled={spinning}
                onClick={() => spinReel(selectedChip)}
                className="gampo-cta-primary min-h-[30px] rounded-lg px-3 py-1 text-[11px] font-black uppercase tracking-wider active:scale-[0.98]"
              >
                {spinning
                  ? 'Rolling…'
                  : totalBoardStake > 0
                    ? `Spin · ${formatCredits(totalBoardStake)}`
                    : `Spin +${selectedChip}`}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                {
                  id: 'red' as const,
                  label: 'Red',
                  mult: `${oddsPayoutMultiplier(2, 0.9333, oddsMode)}×`,
                  cls: 'border-[#de4c41]/70 bg-gradient-to-b from-[#e6554a] to-[#b53228] text-white',
                },
                {
                  id: 'green' as const,
                  label: 'Green',
                  mult: `${oddsPayoutMultiplier(14, 0.9333, oddsMode)}×`,
                  cls: 'border-[#00e701] bg-gradient-to-b from-[#00e701] to-[#009e3d] text-[#041d08]',
                },
                {
                  id: 'black' as const,
                  label: 'Black',
                  mult: `${oddsPayoutMultiplier(2, 0.9333, oddsMode)}×`,
                  cls: 'border-[#475569] bg-gradient-to-b from-[#293443] to-[#171e27] text-slate-100',
                },
              ] as const
            ).map((btn) => {
              const staked = laneStakes[btn.id]
              return (
                <button
                  key={btn.id}
                  type="button"
                  disabled={spinning}
                  onClick={() => addLaneStake(btn.id, selectedChip)}
                  className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-1.5 py-1 text-center transition active:scale-[0.97] disabled:opacity-45 ${btn.cls} ${
                    staked > 0 ? 'ring-2 ring-white/80' : ''
                  }`}
                >
                  <span className="text-xs font-black leading-tight">
                    {btn.label} {btn.mult}
                  </span>
                  <span className="text-[9px] font-extrabold opacity-90 tabular-nums">
                    {staked > 0 ? formatCredits(staked) : `+${selectedChip} GC`}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Status / Outcome Strip + Quick Spin Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 sm:gap-3 sm:px-4 sm:py-2.5">
          <div className="flex items-center gap-2.5 text-xs font-bold">
            {spinning ? (
              <span className="inline-flex items-center gap-1.5 text-[#00e701]">
                <Sparkles className="h-4 w-4 animate-pulse" />
                Reel in motion · Provably-fair draw locked
              </span>
            ) : lastSummary ? (
              <span className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-black tabular-nums ${
                    pocketColor(lastSummary.pocket) === 'green'
                      ? 'bg-[#00c74d] text-[#041d08]'
                      : pocketColor(lastSummary.pocket) === 'red'
                        ? 'bg-[#de4c41] text-white'
                        : 'bg-[#26303d] text-white'
                  }`}
                >
                  #{lastSummary.pocket} {pocketColor(lastSummary.pocket).toUpperCase()}
                  {isBaitPocket(lastSummary.pocket) ? ' · BAIT 7×' : ''}
                </span>
                <span
                  className={
                    lastSummary.won ? 'text-[#00e701]' : 'text-[var(--text-secondary)]'
                  }
                >
                  {lastSummary.won
                    ? `Practice Return +${formatCredits(lastSummary.totalReturn)}`
                    : `Staked ${formatCredits(lastSummary.totalStake)} · No matching lane`}
                </span>
              </span>
            ) : (
              <span className="text-[var(--text-secondary)]">
                Click any lane below to stack multi-lane practice stakes, or press Space to spin.
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {QUICK_CHIPS.slice(0, 3).map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={spinning}
                onClick={() => {
                  playSound('click')
                  setSelectedChip(chip)
                }}
                className={`rounded-md border px-2 py-1 text-[11px] font-extrabold tabular-nums transition ${
                  selectedChip === chip
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                +{chip}
              </button>
            ))}
            <button
              type="button"
              disabled={spinning || totalBoardStake <= 0}
              onClick={clearLanes}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-secondary)] transition hover:text-[#de4c41] disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              Clear
            </button>
          </div>
        </div>

        {/* 4-Column Multi-Lane Betting Board (2×2 on phones, 4-col on xl) */}
        <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
          {LANES.map((lane) => {
            const staked = laneStakes[lane.id]
            const potentialReturn = round2(staked * lane.multiplier)
            const hitLast = !spinning && lastPocket !== null && pocketMatchesLane(lastPocket, lane.id)

            return (
              <div
                key={lane.id}
                className={`flex min-w-0 flex-col justify-between rounded-xl border p-2.5 transition sm:p-3.5 ${lane.borderClass} ${lane.bgClass} ${
                  hitLast ? 'ring-2 ring-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.22)]' : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`rounded-md px-2 py-0.5 text-[11px] font-black tracking-wide ${lane.pillClass}`}>
                      {lane.label}
                    </span>
                    <span
                      className="text-base font-black tabular-nums"
                      style={{ color: lane.accent }}
                    >
                      {lane.multiplier}×
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                    {lane.sublabel}
                  </p>
                </div>

                {/* Current Lane Stake */}
                <div className="my-3 flex items-baseline justify-between rounded-lg border border-white/10 bg-[#0d1117]/70 px-3 py-2">
                  <div>
                    <span className="block text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Lane Stake
                    </span>
                    <strong className="text-sm font-black text-white tabular-nums">
                      {formatCredits(staked)}
                    </strong>
                  </div>
                  <div className="text-right">
                    <span className="block text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Return
                    </span>
                    <strong className="text-xs font-extrabold tabular-nums" style={{ color: lane.accent }}>
                      {formatCredits(potentialReturn)}
                    </strong>
                  </div>
                </div>

                {/* Lane Action Buttons */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={spinning}
                    onClick={() => addLaneStake(lane.id, selectedChip)}
                    className="flex-1 rounded-lg border border-white/15 bg-[#151b23]/90 py-2 text-xs font-extrabold text-white transition hover:border-white/35 hover:bg-[#26303d] disabled:opacity-45"
                  >
                    +{selectedChip} GC
                  </button>
                  {staked > 0 && (
                    <button
                      type="button"
                      disabled={spinning}
                      onClick={() => {
                        playSound('click')
                        setLaneStakes((prev) => ({ ...prev, [lane.id]: 0 }))
                      }}
                      aria-label={`Clear ${lane.label} stake`}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-[#0d1117]/80 text-[var(--text-muted)] transition hover:border-[#de4c41]/60 hover:text-[#de4c41] disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="roll"
        gameTitle="Roll"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default RollGame
