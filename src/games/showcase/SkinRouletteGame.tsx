import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Crosshair,
  Crown,
  Flame,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextInt, nextRange, nextRoll, verifyRoll } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'

const GAME_SLUG = 'skin-roulette' as GameSlug
const BASE_RTP_PCT = 93.33

// Iconic CSGORoll 15-Slot alternating order
const ROULETTE_ORDER = [0, 11, 5, 10, 6, 9, 7, 8, 1, 14, 2, 13, 3, 12, 4] as const
type RoulettePocket = (typeof ROULETTE_ORDER)[number]
type RouletteLane = 'red' | 'bait' | 'green' | 'black'

const TILE_WIDTH = 78
const TILE_GAP = 6
const TILE_PITCH = TILE_WIDTH + TILE_GAP
const REEL_CYCLES = 9
const BAIT_POCKETS = new Set<number>([4, 11])

const QUICK_CHIPS = [
  { label: '1', amount: 1 },
  { label: '5', amount: 5 },
  { label: '25', amount: 25 },
  { label: '100', amount: 100 },
  { label: '1K', amount: 1_000 },
] as const

interface LaneSpec {
  id: RouletteLane
  label: string
  rangeLabel: string
  multiplier: number
  accent: string
  borderClass: string
  headerBg: string
  tileClass: string
}

const LANE_SPECS: readonly LaneSpec[] = [
  {
    id: 'red',
    label: 'CRIMSON RED',
    rangeLabel: '1–7 · 7 Slots',
    multiplier: 2,
    accent: '#ef4444',
    borderClass: 'border-rose-500/50 hover:border-rose-400',
    headerBg: 'bg-gradient-to-r from-rose-600/35 to-rose-950/55',
    tileClass: 'bg-gradient-to-b from-[#ef4444] to-[#991b1b] text-white',
  },
  {
    id: 'bait',
    label: 'GOLD BAIT',
    rangeLabel: '4 & 11 · 2 Slots',
    multiplier: 7,
    accent: '#f59e0b',
    borderClass: 'border-amber-400/55 hover:border-amber-300',
    headerBg: 'bg-gradient-to-r from-amber-500/30 to-amber-950/55',
    tileClass: 'bg-gradient-to-b from-[#f59e0b] to-[#b45309] text-slate-950',
  },
  {
    id: 'green',
    label: 'GREEN CROWN',
    rangeLabel: '0 · Bonus Drop',
    multiplier: 14,
    accent: '#00e701',
    borderClass: 'border-emerald-400/60 hover:border-emerald-300',
    headerBg: 'bg-gradient-to-r from-emerald-500/35 to-emerald-950/60',
    tileClass: 'bg-gradient-to-b from-[#00e701] to-[#047857] text-slate-950',
  },
  {
    id: 'black',
    label: 'OBSIDIAN BLACK',
    rangeLabel: '8–14 · 7 Slots',
    multiplier: 2,
    accent: '#94a3b8',
    borderClass: 'border-slate-500/50 hover:border-slate-300',
    headerBg: 'bg-gradient-to-r from-slate-700/50 to-slate-950/75',
    tileClass: 'bg-gradient-to-b from-[#283242] to-[#11161f] text-slate-100',
  },
]

interface SkinDropSpec {
  name: string
  wear: string
  floatVal: string
  bonusGc: number
  rarityHex: string
}

const BONUS_SKIN_DROPS: readonly SkinDropSpec[] = [
  { name: '★ Karambit | Gamma Doppler Emerald', wear: 'FN', floatVal: '0.0041', bonusGc: 250, rarityHex: '#00e701' },
  { name: '★ Butterfly Knife | Fade', wear: 'FN', floatVal: '0.0087', bonusGc: 200, rarityHex: '#f59e0b' },
  { name: 'AWP | Dragon Lore', wear: 'FN', floatVal: '0.0112', bonusGc: 300, rarityHex: '#fb7185' },
  { name: 'AK-47 | Wild Lotus', wear: 'FN', floatVal: '0.0194', bonusGc: 180, rarityHex: '#34d399' },
  { name: 'M4A4 | Howl', wear: 'MW', floatVal: '0.0721', bonusGc: 220, rarityHex: '#ef4444' },
  { name: '★ M9 Bayonet | Crimson Web', wear: 'MW', floatVal: '0.0815', bonusGc: 190, rarityHex: '#f43f5e' },
]

interface FloorBettor {
  id: string
  handle: string
  tag: string
  stake: number
  accent: string
}

const AI_HANDLES = [
  { handle: 's1mple_v', tag: 'LV92', accent: '#38bdf8' },
  { handle: 'KitsuneCS', tag: 'VIP', accent: '#f472b6' },
  { handle: 'NikoTap', tag: 'LV78', accent: '#fb923c' },
  { handle: 'Emerald0', tag: 'PRO', accent: '#00e701' },
  { handle: 'm0NESY_x', tag: 'LV88', accent: '#facc15' },
  { handle: 'Valkyrie', tag: 'VIP', accent: '#c084fc' },
  { handle: 'RopzPeak', tag: 'LV64', accent: '#60a5fa' },
  { handle: 'ZywOo14x', tag: 'PRO', accent: '#34d399' },
  { handle: 'ColdBait', tag: 'LV71', accent: '#fbbf24' },
  { handle: 'KarriganX', tag: 'LV59', accent: '#f87171' },
  { handle: 'ApexRush', tag: 'LV83', accent: '#a78bfa' },
  { handle: 'DeviceFN', tag: 'VIP', accent: '#2dd4bf' },
] as const

const AI_STAKE_POOL = [15, 25, 50, 100, 150, 250, 500, 750, 1200] as const

function buildDeterministicFloorBettors(roundSeed: number): Record<RouletteLane, FloorBettor[]> {
  const lanes: Record<RouletteLane, FloorBettor[]> = {
    red: [],
    bait: [],
    green: [],
    black: [],
  }
  const counts: Record<RouletteLane, number> = {
    red: 3,
    bait: 2,
    green: 2,
    black: 3,
  }
  let cursor = roundSeed * 7
  for (const lane of ['red', 'bait', 'green', 'black'] as const) {
    const n = counts[lane]
    for (let i = 0; i < n; i += 1) {
      const idx = (cursor + i * 3 + lane.length) % AI_HANDLES.length
      const stakeIdx = (cursor * 5 + i * 2 + lane.charCodeAt(0)) % AI_STAKE_POOL.length
      const profile = AI_HANDLES[idx]
      lanes[lane].push({
        id: `${lane}-${roundSeed}-${i}`,
        handle: profile.handle,
        tag: profile.tag,
        stake: AI_STAKE_POOL[stakeIdx],
        accent: profile.accent,
      })
      cursor += 1
    }
    lanes[lane].sort((a, b) => b.stake - a.stake)
  }
  return lanes
}

interface StreakHistoryItem {
  id: string
  pocket: RoulettePocket
  color: 'red' | 'green' | 'black'
  isBait: boolean
  nonce: number
}

function pocketColor(pocket: number): 'red' | 'green' | 'black' {
  if (pocket === 0) return 'green'
  return pocket <= 7 ? 'red' : 'black'
}

function pocketMatchesLane(pocket: number, lane: RouletteLane): boolean {
  if (lane === 'green') return pocket === 0
  if (lane === 'red') return pocket >= 1 && pocket <= 7
  if (lane === 'black') return pocket >= 8 && pocket <= 14
  return BAIT_POCKETS.has(pocket)
}

export function verifySkinRoulettePocket(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
): RoulettePocket {
  const roll = verifyRoll(serverSeed, clientSeed, nonce, 'skin-roulette')
  const idx = Math.min(ROULETTE_ORDER.length - 1, Math.floor(roll * ROULETTE_ORDER.length))
  return ROULETTE_ORDER[idx]
}

function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5)
}

export function SkinRouletteGame() {
  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const pushToast = useWalletStore((s) => s.pushToast)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const [laneStakes, setLaneStakes] = useState<Record<RouletteLane, number>>({
    red: 0,
    bait: 0,
    green: 0,
    black: 0,
  })
  const [lastLaneStakes, setLastLaneStakes] = useState<Record<RouletteLane, number> | null>(null)
  const [selectedChip, setSelectedChip] = useState<number>(25)
  const [defaultLane, setDefaultLane] = useState<RouletteLane>('red')

  const [spinning, setSpinning] = useState(false)
  const [roundCounter, setRoundCounter] = useState(1)
  const [lastPocket, setLastPocket] = useState<RoulettePocket | null>(null)
  const [history, setHistory] = useState<StreakHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])

  const [resultBanner, setResultBanner] = useState<{
    headline: string
    subline: string
    tone: 'green' | 'bait' | 'win' | 'lose'
  } | null>(null)
  const [skinDropBanner, setSkinDropBanner] = useState<SkinDropSpec | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const viewportRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const rafRef = useRef<number | null>(null)
  const dropTimerRef = useRef<number | null>(null)
  const currentOffsetRef = useRef(0)
  const spinningRef = useRef(false)
  const activePocketIndexRef = useRef(0)

  const aiFloor = useMemo(() => buildDeterministicFloorBettors(roundCounter), [roundCounter])

  const reelTiles = useMemo(() => {
    const out: RoulettePocket[] = []
    for (let cycle = 0; cycle < REEL_CYCLES; cycle += 1) {
      for (const pocket of ROULETTE_ORDER) {
        out.push(pocket)
      }
    }
    return out
  }, [])

  const totalBoardStake = useMemo(
    () => round2(laneStakes.red + laneStakes.bait + laneStakes.green + laneStakes.black),
    [laneStakes],
  )

  const lastBoardTotal = useMemo(
    () =>
      lastLaneStakes
        ? round2(
            lastLaneStakes.red +
              lastLaneStakes.bait +
              lastLaneStakes.green +
              lastLaneStakes.black,
          )
        : 0,
    [lastLaneStakes],
  )

  const distribution = useMemo(() => {
    const sample = history.slice(0, 100)
    const count = sample.length
    if (count === 0) {
      return { red: 47, black: 47, green: 6, bait: 13, count: 0 }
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

  const applyTransform = useCallback((offsetPx: number) => {
    currentOffsetRef.current = offsetPx
    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${-offsetPx}px, 0, 0)`
    }
  }, [])

  useEffect(() => {
    const centerCurrentPocket = () => {
      if (spinningRef.current) return
      const vpWidth = viewportRef.current?.clientWidth ?? 680
      const centeredOffset =
        activePocketIndexRef.current * TILE_PITCH + TILE_WIDTH / 2 - vpWidth / 2
      applyTransform(centeredOffset)
    }

    const initialIndex = ROULETTE_ORDER.length * 2 // Pocket 0 Crown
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
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
      if (dropTimerRef.current !== null) window.clearTimeout(dropTimerRef.current)
    }
  }, [applyTransform])

  const addLaneStake = useCallback(
    (lane: RouletteLane, delta: number) => {
      if (spinningRef.current) return
      const liveBalance = walletStore.getState().balance
      const currentTotal = round2(
        laneStakes.red + laneStakes.bait + laneStakes.green + laneStakes.black,
      )
      const available = round2(Math.max(0, liveBalance - currentTotal))
      if (available < 1) {
        playSound('lose')
        return
      }
      const add = round2(Math.min(delta, available))
      playSound('chip')
      triggerHaptic('tap')
      setDefaultLane(lane)
      setLaneStakes((prev) => ({ ...prev, [lane]: round2(prev[lane] + add) }))
      setResultBanner(null)
    },
    [laneStakes],
  )

  const clearLanes = useCallback(() => {
    if (spinningRef.current) return
    playSound('click')
    setLaneStakes({ red: 0, bait: 0, green: 0, black: 0 })
    setResultBanner(null)
  }, [])

  const doubleLanes = useCallback(() => {
    if (spinningRef.current) return
    const total = round2(
      laneStakes.red + laneStakes.bait + laneStakes.green + laneStakes.black,
    )
    if (total < 1) return
    const liveBalance = walletStore.getState().balance
    const scale = total * 2 <= liveBalance ? 2 : liveBalance > total ? liveBalance / total : 1
    if (scale <= 1) {
      playSound('lose')
      return
    }
    playSound('chip')
    setLaneStakes({
      red: round2(laneStakes.red * scale),
      bait: round2(laneStakes.bait * scale),
      green: round2(laneStakes.green * scale),
      black: round2(laneStakes.black * scale),
    })
  }, [laneStakes])

  const rebetLanes = useCallback(() => {
    if (spinningRef.current || !lastLaneStakes || lastBoardTotal < 1) return
    const liveBalance = walletStore.getState().balance
    if (liveBalance < 1) {
      playSound('lose')
      return
    }
    const scale = lastBoardTotal <= liveBalance ? 1 : liveBalance / lastBoardTotal
    playSound('chip')
    setLaneStakes({
      red: round2(lastLaneStakes.red * scale),
      bait: round2(lastLaneStakes.bait * scale),
      green: round2(lastLaneStakes.green * scale),
      black: round2(lastLaneStakes.black * scale),
    })
    setResultBanner(null)
  }, [lastBoardTotal, lastLaneStakes])

  const settleSpin = useCallback(
    (
      pocket: RoulettePocket,
      receipt: FairnessReceipt,
      wagered: Record<RouletteLane, number>,
      totalStake: number,
    ) => {
      let totalReturn = 0
      for (const spec of LANE_SPECS) {
        const amt = wagered[spec.id]
        if (amt > 0 && pocketMatchesLane(pocket, spec.id)) {
          const effMult =
            oddsMode === 'strict'
              ? spec.multiplier
              : oddsPayoutMultiplier(spec.multiplier, 0.9333, oddsMode)
          totalReturn = round2(totalReturn + amt * effMult)
        }
      }

      const color = pocketColor(pocket)
      const isBait = BAIT_POCKETS.has(pocket)
      const wonGreen = pocket === 0 && wagered.green > 0
      const wonBait = isBait && wagered.bait > 0

      // Bonus CS2 Skin Drop toast on Green 14× hit!
      let droppedSkin: SkinDropSpec | null = null
      if (pocket === 0) {
        const dropIdx = nextInt(`skin-roulette:drop:${receipt.nonce}`, BONUS_SKIN_DROPS.length)
        droppedSkin = BONUS_SKIN_DROPS[dropIdx] ?? BONUS_SKIN_DROPS[0]
        if (wonGreen) {
          totalReturn = round2(totalReturn + droppedSkin.bonusGc)
        }
        setSkinDropBanner(droppedSkin)
        if (dropTimerRef.current !== null) window.clearTimeout(dropTimerRef.current)
        dropTimerRef.current = window.setTimeout(() => {
          setSkinDropBanner(null)
          dropTimerRef.current = null
        }, 4200)
        pushToast({
          id: `cs2-drop-${receipt.nonce}-${Date.now()}`,
          title: 'GREEN 14× CS2 SKIN DROP!',
          message: `${droppedSkin.name} (${droppedSkin.wear} · ${droppedSkin.floatVal})${wonGreen ? ` +${droppedSkin.bonusGc} GC` : ''}`,
          tone: 'success',
          createdAt: Date.now(),
        })
      }

      const net = round2(totalReturn - totalStake)
      const effectiveMult = totalStake > 0 ? round2(totalReturn / totalStake) : 0

      if (totalReturn > 0) {
        creditReturn(totalReturn, GAME_SLUG, {
          pocket,
          color,
          isBait,
          multiplier: effectiveMult,
          skinDrop: droppedSkin?.name,
        })
      }

      setLastPocket(pocket)
      setHistory((prev) =>
        [
          {
            id: `sr-${receipt.nonce}-${Date.now()}`,
            pocket,
            color,
            isBait,
            nonce: receipt.nonce,
          },
          ...prev,
        ].slice(0, 100),
      )

      setResults((prev) =>
        [
          {
            id: `sr-${receipt.nonce}-${Date.now()}`,
            game: GAME_SLUG,
            stake: totalStake,
            payout: totalReturn,
            net,
            multiplier: effectiveMult,
            won: totalReturn >= totalStake && totalReturn > 0,
            nonce: receipt.nonce,
            roll: receipt.roll,
            fairness: receipt,
            createdAt: Date.now(),
            meta: { pocket, color, isBait },
          },
          ...prev,
        ].slice(0, 32),
      )

      if (wonGreen) {
        playSound('caseKnife')
        playSound('slotJackpot')
        triggerHaptic('bigWin')
        setResultBanner({
          headline: `GREEN CROWN 0 · 14× JACKPOT!`,
          subline: `+${formatCredits(totalReturn)} + ${droppedSkin?.name ?? 'Covert Drop'}`,
          tone: 'green',
        })
        setCutIn({
          id: `sr-green-${receipt.nonce}`,
          title: '14× GREEN CROWN!',
          subtitle: `${droppedSkin?.name ?? 'COVERT DROP'} · +${formatCompactGc(totalReturn)}`,
          badge: 'CS2 EMERALD DROP',
          mascotSrc: '/assets/games/hosts/host-vault-win.webp?v=2120',
          accentHex: '#00e701',
          secondaryHex: '#064e3b',
          durationMs: 940,
        })
        setBigWin({
          amount: totalReturn,
          multiplier: Math.max(14, effectiveMult),
          hitContext: 'GREEN 0 · 14× CROWN',
          hitSubdetail: droppedSkin ? `Bonus Drop: ${droppedSkin.name}` : undefined,
        })
      } else if (wonBait || (totalReturn > 0 && effectiveMult >= getBigWinThreshold(GAME_SLUG))) {
        playSound('caseRare')
        playSound('bigwin')
        triggerHaptic('bigWin')
        setResultBanner({
          headline: wonBait ? `GOLD BAIT #${pocket} · 7× HIT!` : `${color.toUpperCase()} #${pocket} · ${effectiveMult.toFixed(1)}×`,
          subline: `+${formatCredits(totalReturn)} returned`,
          tone: 'bait',
        })
        setCutIn({
          id: `sr-bait-${receipt.nonce}`,
          title: wonBait ? '7× GOLD BAIT!' : `${effectiveMult.toFixed(1)}× X14 HIT!`,
          subtitle: `SLOT #${pocket} · +${formatCompactGc(totalReturn)}`,
          badge: wonBait ? 'BAIT SNIPE' : 'ESPORTS ROLL',
          mascotSrc: '/assets/games/hosts/host-vault-win.webp?v=2120',
          accentHex: '#f59e0b',
          secondaryHex: '#451a03',
          durationMs: 860,
        })
        setBigWin({
          amount: totalReturn,
          multiplier: Math.max(wonBait ? 7 : effectiveMult, effectiveMult),
          hitContext: wonBait ? `GOLD BAIT #${pocket} (7×)` : `${color.toUpperCase()} #${pocket}`,
          hitSubdetail: `Total return ${formatCredits(totalReturn)}`,
        })
      } else if (totalReturn > 0) {
        playSound('win')
        triggerHaptic('win')
        setResultBanner({
          headline: `${color.toUpperCase()} #${pocket} WINS!`,
          subline: `+${formatCredits(totalReturn)} returned`,
          tone: 'win',
        })
      } else {
        playSound('lose')
        setResultBanner({
          headline: `LANDED ${color.toUpperCase()} #${pocket}${isBait ? ' (BAIT)' : ''}`,
          subline: 'Stack lanes or Rebet for the next roll',
          tone: 'lose',
        })
      }

      setRoundCounter((prev) => prev + 1)
      spinningRef.current = false
      setSpinning(false)
    },
    [creditReturn, oddsMode, pushToast],
  )

  const spinRibbon = useCallback(() => {
    if (spinningRef.current) return

    let activeLanes = { ...laneStakes }
    let totalStake = round2(
      activeLanes.red + activeLanes.bait + activeLanes.green + activeLanes.black,
    )

    if (totalStake < 1) {
      const liveBalance = walletStore.getState().balance
      if (liveBalance < 1) {
        playSound('lose')
        return
      }
      const fallback = round2(Math.min(selectedChip, liveBalance))
      activeLanes = { red: 0, bait: 0, green: 0, black: 0, [defaultLane]: fallback }
      totalStake = fallback
      setLaneStakes(activeLanes)
    }

    if (!placeStake(totalStake, GAME_SLUG)) {
      playSound('lose')
      return
    }

    setLastLaneStakes(activeLanes)
    setBigWin(null)
    setResultBanner(null)
    spinningRef.current = true
    setSpinning(true)
    playSound('caseOpen')
    triggerHaptic('spinKick')

    // Provably Fair 15-slot outcome via rng.nextRoll
    const receipt = nextRoll('skin-roulette')
    const outcomeSlot = Math.min(
      ROULETTE_ORDER.length - 1,
      Math.floor(receipt.roll * ROULETTE_ORDER.length),
    )
    const pocket = ROULETTE_ORDER[outcomeSlot]

    const vpWidth = viewportRef.current?.clientWidth ?? 680
    const currentSlot = activePocketIndexRef.current % ROULETTE_ORDER.length
    const startIndex = ROULETTE_ORDER.length + currentSlot
    const startOffset = startIndex * TILE_PITCH + TILE_WIDTH / 2 - vpWidth / 2
    applyTransform(startOffset)

    const landingCycle = turboMode || reducedMotion ? 4 : 6
    const targetIndex = landingCycle * ROULETTE_ORDER.length + outcomeSlot
    const nearMissJitter = nextRange('skin-roulette:jitter', -0.34, 0.34) * (TILE_WIDTH * 0.7)
    const targetOffset =
      targetIndex * TILE_PITCH + TILE_WIDTH / 2 - vpWidth / 2 + nearMissJitter

    const durationMs = reducedMotion ? 220 : turboMode ? 960 : 4100
    const startTs = performance.now()
    let lastTickIdx = Math.floor((startOffset + vpWidth / 2) / TILE_PITCH)

    const tickFrame = (now: number) => {
      const elapsed = now - startTs
      const progress = Math.min(1, elapsed / durationMs)
      const eased = easeOutQuint(progress)
      const offset = startOffset + (targetOffset - startOffset) * eased
      applyTransform(offset)

      const centerIdx = Math.floor((offset + vpWidth / 2) / TILE_PITCH)
      if (centerIdx !== lastTickIdx) {
        lastTickIdx = centerIdx
        playSound('caseTick', { step: Math.abs(centerIdx) % 6 })
      }

      if (progress < 1) {
        rafRef.current = window.requestAnimationFrame(tickFrame)
      } else {
        rafRef.current = null
        activePocketIndexRef.current = targetIndex
        settleSpin(pocket, receipt, activeLanes, totalStake)
      }
    }

    rafRef.current = window.requestAnimationFrame(tickFrame)
  }, [applyTransform, defaultLane, laneStakes, placeStake, reducedMotion, selectedChip, settleSpin, turboMode])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    spinRibbon()
  }, Boolean(bigWin) || !spinning)

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock activeRound={spinning} results={results}>
      {/* Dark Obsidian-Crimson-Emerald Esports Arena */}
      <div className="relative mx-auto flex w-full max-w-[1180px] flex-col gap-3 overflow-x-clip rounded-2xl border border-emerald-400/25 bg-[radial-gradient(ellipse_at_15%_0%,rgba(239,68,68,0.18),transparent_48%),radial-gradient(ellipse_at_85%_0%,rgba(0,231,1,0.16),transparent_48%),linear-gradient(180deg,#090c12_0%,#06080d_100%)] p-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.78)] sm:p-4">
        {/* Out-of-flow Bonus CS2 Skin Drop Toast on Green 14× (ZERO layout shift) */}
        <div className="pointer-events-none absolute inset-x-0 top-3 z-40 flex justify-center px-3">
          <AnimatePresence>
            {skinDropBanner && (
              <motion.div
                key={skinDropBanner.name}
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -14, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10 }}
                className="inline-flex items-center gap-2.5 rounded-xl border-2 border-[#00e701] bg-[#041b0c]/95 px-4 py-2 text-left shadow-[0_0_32px_rgba(0,231,1,0.55)] backdrop-blur-md"
              >
                <Crown className="h-5 w-5 shrink-0 text-[#00e701]" />
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#00e701]">
                    GREEN 14× BONUS CS2 SKIN DROP
                  </p>
                  <p className="truncate text-xs font-black text-white">
                    {skinDropBanner.name}{' '}
                    <span className="font-mono text-amber-300">
                      ({skinDropBanner.wear} · {skinDropBanner.floatVal})
                    </span>
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Esports Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/55 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-400/45 bg-emerald-500/15 text-[#00e701]">
              <Crosshair className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="text-xs font-black uppercase tracking-[0.16em] text-white sm:text-sm">
                  CS2 Skin Roulette X14
                </h2>
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-rose-300 ring-1 ring-rose-400/35">
                  15-Slot Ribbon
                </span>
              </div>
              <p className="text-[10px] font-semibold text-slate-400">
                Red 2× · Gold Bait 7× (4 &amp; 11) · Green Crown 14× + Skin Drop · Black 2×
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums">
            <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-slate-200">
              Balance:{' '}
              <strong className="text-[#00e701]">{formatCompactGc(balance)}</strong>
            </span>
            <span
              className="hidden items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black sm:inline-flex"
              style={{
                borderColor: `${oddsCfg.accentHex}45`,
                backgroundColor: `${oddsCfg.accentHex}15`,
                color: oddsCfg.accentHex,
              }}
            >
              <ShieldCheck className="h-3 w-3" />
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>

        {/* 100-ROLL LIVE STREAK TRAIN + RED / GREEN / BLACK DISTRIBUTION % */}
        <div className="rounded-xl border border-white/10 bg-[#0c1018]/90 p-2.5 sm:p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-black tabular-nums sm:text-[11px]">
              <span className="uppercase tracking-wider text-slate-400">
                100-Roll Streak Train ({distribution.count})
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/18 px-2 py-0.5 text-rose-300">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                Red {distribution.red}%
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/18 px-2 py-0.5 text-[#00e701]">
                <span className="h-2 w-2 rounded-full bg-[#00e701]" />
                Green {distribution.green}%
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-700/60 px-2 py-0.5 text-slate-200">
                <span className="h-2 w-2 rounded-full bg-slate-400" />
                Black {distribution.black}%
              </span>
              <span className="hidden items-center gap-1 rounded-md bg-amber-500/18 px-2 py-0.5 text-amber-300 sm:inline-flex">
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                Bait {distribution.bait}%
              </span>
            </div>

            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400">
              <Flame className="h-3 w-3 text-amber-400" />
              Round #{roundCounter}
            </span>
          </div>

          <div
            aria-label="100-roll live streak train"
            className="no-scrollbar flex min-h-[30px] items-center gap-1 overflow-x-auto border-t border-white/8 pt-2"
          >
            {history.length === 0 ? (
              <span className="text-[11px] font-medium text-slate-400">
                Spin the X14 ribbon to populate the 100-roll esports streak train.
              </span>
            ) : (
              history.map((item, idx) => (
                <span
                  key={item.id}
                  title={`Roll #${item.nonce}: Slot ${item.pocket}${item.isBait ? ' (BAIT 7×)' : ''}`}
                  className={`relative grid h-7 w-7 shrink-0 place-items-center rounded-md text-[11px] font-black tabular-nums ${
                    item.color === 'green'
                      ? 'bg-[#00c74d] text-slate-950 ring-1 ring-[#00e701]'
                      : item.color === 'red'
                        ? 'bg-[#dc2626] text-white'
                        : 'border border-white/15 bg-[#1e2633] text-slate-100'
                  } ${idx === 0 ? 'ring-2 ring-white' : ''}`}
                >
                  {item.pocket === 0 ? <Crown className="h-3.5 w-3.5" /> : item.pocket}
                  {item.isBait && (
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400 ring-1 ring-black"
                    />
                  )}
                </span>
              ))
            )}
          </div>
        </div>

        {/* ICONIC 15-SLOT HIGH-SPEED HORIZONTAL DECELERATION RIBBON */}
        <div className="relative w-full overflow-hidden rounded-2xl border-2 border-white/12 bg-[#070a10] py-4 shadow-[inset_0_10px_34px_rgba(0,0,0,0.85)] sm:py-6">
          {/* Out-of-flow floating settlement banner */}
          <div className="pointer-events-none absolute inset-x-0 top-1.5 z-30 flex justify-center px-3">
            <AnimatePresence>
              {resultBanner && !spinning && (
                <motion.div
                  key={resultBanner.headline}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -8, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6 }}
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[10.5px] font-black uppercase tracking-wider shadow-xl backdrop-blur-md ${
                    resultBanner.tone === 'green'
                      ? 'border-[#00e701] bg-emerald-950/92 text-[#00e701]'
                      : resultBanner.tone === 'bait'
                        ? 'border-amber-300 bg-amber-950/92 text-amber-200'
                        : resultBanner.tone === 'win'
                          ? 'border-emerald-400/70 bg-slate-950/92 text-emerald-200'
                          : 'border-white/20 bg-slate-950/90 text-slate-300'
                  }`}
                >
                  <span>{resultBanner.headline}</span>
                  <span className="opacity-85">· {resultBanner.subline}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Side fade vignettes */}
          <div className="pointer-events-none absolute inset-y-0 left-0 z-20 w-10 bg-gradient-to-r from-[#070a10] via-[#070a10]/85 to-transparent sm:w-24" />
          <div className="pointer-events-none absolute inset-y-0 right-0 z-20 w-10 bg-gradient-to-l from-[#070a10] via-[#070a10]/85 to-transparent sm:w-24" />

          {/* Crisp Neon Center Pointer */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center justify-between"
          >
            <span className="h-0 w-0 border-x-[8px] border-t-[10px] border-x-transparent border-t-[#00e701] drop-shadow-[0_0_10px_rgba(0,231,1,0.95)]" />
            <span className="w-[3px] flex-1 bg-gradient-to-b from-[#00e701] via-amber-300 to-[#00e701] shadow-[0_0_18px_rgba(0,231,1,0.9)]" />
            <span className="h-0 w-0 border-x-[8px] border-b-[10px] border-x-transparent border-b-[#00e701] drop-shadow-[0_0_10px_rgba(0,231,1,0.95)]" />
          </div>

          {/* Scrolling GPU Track */}
          <div ref={viewportRef} className="relative w-full overflow-hidden">
            <div
              ref={trackRef}
              className="flex items-center will-change-transform"
              style={{ gap: `${TILE_GAP}px` }}
            >
              {reelTiles.map((pocket, idx) => {
                const color = pocketColor(pocket)
                const isBait = BAIT_POCKETS.has(pocket)
                const isLanded =
                  !spinning && lastPocket === pocket && idx === activePocketIndexRef.current
                return (
                  <div
                    key={`${idx}-${pocket}`}
                    style={{ width: `${TILE_WIDTH}px` }}
                    className={`relative flex h-[76px] shrink-0 flex-col items-center justify-center rounded-xl border-2 select-none sm:h-[88px] ${
                      color === 'green'
                        ? 'border-[#00e701] bg-gradient-to-b from-[#00e701] to-[#047857] text-[#031b09] shadow-[inset_0_2px_0_rgba(255,255,255,0.45),0_0_24px_rgba(0,231,1,0.4)]'
                        : color === 'red'
                          ? 'border-rose-400/75 bg-gradient-to-b from-[#ef4444] to-[#991b1b] text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.22)]'
                          : 'border-slate-600/80 bg-gradient-to-b from-[#293342] to-[#11161f] text-slate-100 shadow-[inset_0_2px_0_rgba(255,255,255,0.12)]'
                    } ${isLanded ? 'ring-2 ring-white shadow-[0_0_28px_rgba(255,255,255,0.55)]' : ''}`}
                  >
                    {isBait && (
                      <span className="absolute -top-2 inset-x-1 flex items-center justify-center gap-0.5 rounded-full border border-amber-200 bg-gradient-to-r from-amber-600 via-amber-400 to-amber-600 px-1 py-[1px] text-[8px] font-black tracking-wider text-slate-950 shadow-[0_0_12px_rgba(245,158,11,0.75)]">
                        <Sparkles className="h-2.5 w-2.5" />
                        BAIT 7×
                      </span>
                    )}
                    {color === 'green' ? (
                      <div className="flex flex-col items-center">
                        <Crown className="h-6 w-6 stroke-[2.4]" />
                        <span className="text-[11px] font-black tracking-wider">0 · 14×</span>
                      </div>
                    ) : (
                      <span className="font-mono text-2xl font-black tabular-nums">
                        {pocket}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* DESKTOP CHIP CONSOLE & SPIN CTA (hidden on < md) */}
        <div className="hidden flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0c1018]/95 px-3.5 py-2.5 md:flex">
          <div className="flex items-center gap-1.5" role="group" aria-label="Select chip value">
            <span className="mr-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
              Chip
            </span>
            {QUICK_CHIPS.map((chip) => {
              const active = selectedChip === chip.amount
              return (
                <button
                  key={chip.label}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    triggerHaptic('tap')
                    playSound('chip')
                    setSelectedChip(chip.amount)
                  }}
                  className={`h-9 min-w-[44px] rounded-xl border px-2.5 text-xs font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
                    active
                      ? 'border-[#00e701] bg-[#00e701]/18 text-[#00e701] shadow-[0_0_14px_rgba(0,231,1,0.28)]'
                      : 'border-white/12 bg-black/50 text-slate-200 hover:border-white/30 hover:text-white'
                  }`}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={spinning || totalBoardStake < 1}
              onClick={clearLanes}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
            <button
              type="button"
              disabled={spinning || !lastLaneStakes || lastBoardTotal < 1}
              onClick={rebetLanes}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Rebet
            </button>
            <button
              type="button"
              disabled={spinning || totalBoardStake < 1}
              onClick={doubleLanes}
              className="inline-flex h-10 items-center rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-black text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
            >
              2×
            </button>
            <button
              type="button"
              data-testid="skin-roulette-spin-btn"
              disabled={spinning}
              onClick={spinRibbon}
              className="gampo-cta-primary inline-flex h-11 min-w-[196px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
            >
              <Crosshair className="h-4 w-4" />
              <span>
                {spinning
                  ? 'Rolling X14…'
                  : totalBoardStake >= 1
                    ? `SPIN X14 · ${formatCompactGc(totalBoardStake)}`
                    : `SPIN X14 (+${selectedChip})`}
              </span>
            </button>
          </div>
        </div>

        {/* 4 MULTI-SPOT BETTING COLUMNS + LIVE AI FLOOR BETTORS PER SIDE */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {LANE_SPECS.map((lane) => {
            const userStake = laneStakes[lane.id]
            const aiList = aiFloor[lane.id]
            const aiPot = aiList.reduce((acc, b) => acc + b.stake, 0)
            const totalSidePot = round2(aiPot + userStake)
            const effMult =
              oddsMode === 'strict'
                ? lane.multiplier
                : oddsPayoutMultiplier(lane.multiplier, 0.9333, oddsMode)
            const isLandedLane = !spinning && lastPocket !== null && pocketMatchesLane(lastPocket, lane.id)

            return (
              <div
                key={lane.id}
                className={`flex flex-col overflow-hidden rounded-2xl border-2 bg-[#0c1119]/95 transition ${lane.borderClass} ${
                  isLandedLane ? 'ring-2 ring-white/85 shadow-[0_0_24px_rgba(255,255,255,0.22)]' : ''
                }`}
              >
                {/* Clickable Multi-Spot Chip Stack Header */}
                <button
                  type="button"
                  disabled={spinning}
                  onClick={() => addLaneStake(lane.id, selectedChip)}
                  className={`flex flex-col gap-1.5 border-b border-white/10 p-3 text-left transition active:scale-[0.99] disabled:cursor-not-allowed ${lane.headerBg}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-white">
                      {lane.label}
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 font-mono text-xs font-black tabular-nums ${lane.tileClass}`}
                    >
                      {effMult}×
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="font-semibold text-slate-300">{lane.rangeLabel}</span>
                    <span className="font-mono font-black text-amber-300 tabular-nums">
                      {userStake > 0 ? `You: ${formatCompactGc(userStake)}` : `+${selectedChip} GC`}
                    </span>
                  </div>
                </button>

                {/* Live Floor Pot Bar */}
                <div className="flex items-center justify-between border-b border-white/8 bg-black/40 px-3 py-1.5 text-[10px] font-bold text-slate-400 tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3 w-3" />
                    {aiList.length + (userStake > 0 ? 1 : 0)} Bettors
                  </span>
                  <span className="font-mono text-slate-200">{formatCompactGc(totalSidePot)}</span>
                </div>

                {/* Animated Live AI Floor Bettors Stack */}
                <div className="flex flex-1 flex-col gap-1 p-2">
                  {userStake > 0 && (
                    <div className="flex items-center justify-between rounded-lg border border-[#00e701]/45 bg-[#00e701]/12 px-2 py-1 text-[11px] font-black">
                      <span className="text-[#00e701]">YOU</span>
                      <span className="font-mono text-white tabular-nums">
                        {formatCompactGc(userStake)}
                      </span>
                    </div>
                  )}
                  {aiList.map((bettor) => (
                    <motion.div
                      key={bettor.id}
                      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.2 }}
                      className="flex items-center justify-between rounded-lg border border-white/6 bg-white/[0.03] px-2 py-1 text-[10.5px]"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="rounded px-1 py-0.5 text-[8px] font-black"
                          style={{
                            backgroundColor: `${bettor.accent}22`,
                            color: bettor.accent,
                          }}
                        >
                          {bettor.tag}
                        </span>
                        <span className="truncate font-bold text-slate-200">{bettor.handle}</span>
                      </div>
                      <span className="shrink-0 font-mono font-bold text-slate-300 tabular-nums">
                        {bettor.stake} GC
                      </span>
                    </motion.div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* STICKY < md MOBILE THUMB BAR */}
      <div
        data-mobile-show-dock="true"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        {/* Row 1: Chip Pills + Clear */}
        <div className="flex items-center gap-1">
          <div className="grid min-w-0 flex-1 grid-cols-5 gap-1" role="group" aria-label="Quick chip pills">
            {QUICK_CHIPS.map((chip) => {
              const active = selectedChip === chip.amount
              return (
                <button
                  key={`sr-m-${chip.label}`}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    triggerHaptic('tap')
                    playSound('chip')
                    setSelectedChip(chip.amount)
                  }}
                  className={`h-7 rounded-lg border text-[10px] font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
                    active
                      ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>
          {totalBoardStake > 0 && (
            <button
              type="button"
              disabled={spinning}
              onClick={clearLanes}
              aria-label="Clear stakes"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Row 2: 1-Tap Red 2× | Bait 7× | Green 14× | Black 2× */}
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              { id: 'red' as const, label: 'Red 2×', cls: 'border-rose-500/70 bg-rose-900/80 text-white' },
              { id: 'bait' as const, label: 'Bait 7×', cls: 'border-amber-400/70 bg-amber-900/80 text-amber-100' },
              { id: 'green' as const, label: '0 · 14×', cls: 'border-[#00e701] bg-emerald-900/85 text-[#00e701]' },
              { id: 'black' as const, label: 'Blk 2×', cls: 'border-slate-500 bg-slate-800/90 text-slate-100' },
            ] as const
          ).map((btn) => {
            const amt = laneStakes[btn.id]
            return (
              <button
                key={`sr-spot-${btn.id}`}
                type="button"
                disabled={spinning}
                onClick={() => addLaneStake(btn.id, selectedChip)}
                className={`flex min-h-[40px] flex-col items-center justify-center rounded-xl border px-1 py-1 text-center active:scale-[0.97] disabled:opacity-45 ${btn.cls} ${
                  amt > 0 ? 'ring-1 ring-white' : ''
                }`}
              >
                <span className="text-[10.5px] font-black leading-tight">{btn.label}</span>
                <span className="text-[9px] font-bold text-amber-200 tabular-nums">
                  {amt > 0 ? formatCompactGc(amt, false) : `+${selectedChip}`}
                </span>
              </button>
            )
          })}
        </div>

        {/* Row 3: SPIN X14 CTA */}
        <button
          type="button"
          disabled={spinning}
          onClick={spinRibbon}
          className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Crosshair className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {spinning
              ? 'Rolling X14 Ribbon…'
              : totalBoardStake >= 1
                ? `SPIN X14 · ${formatCompactGc(totalBoardStake)}`
                : `SPIN X14 (+${selectedChip})`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="skin-roulette"
        gameTitle="CS2 Skin Roulette X14"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default SkinRouletteGame
