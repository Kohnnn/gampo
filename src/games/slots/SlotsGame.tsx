import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Award,
  BookmarkCheck,
  BookOpen,
  ChevronRight,
  Coins,
  Crown,
  Film,
  Flame,
  Gift,
  Layers,
  Lock,
  Play,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Star,
  Swords,
  X,
  Zap,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { BigWinOverlay, FairnessModal, GameFeatureSplash, GamesForYouStrip, LiveBetsTable } from '../../ui'
import type { GameFeatureSplashTab } from '../../ui/GameFeatureSplash'
import { BonusHuntDrawer } from '../../ui/BonusHuntDrawer'
import {
  DEFAULT_AUTO_SPIN_CONFIG,
  SlotCinemaConsole,
  type AutoSpinConfig,
} from '../../ui/SlotCinemaConsole'
import { bgmEngine, playSound } from '../../core/audio'
import { bountyStore } from '../../core/bountyStore'
import {
  bonusHuntStore,
  useBonusHuntStore,
  type QueuedBonusEntry,
  type RecordedReplay,
} from '../../core/bonusHuntStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { progressionStore } from '../../core/progressionStore'
import { nextFloat, nextInt, verifyRoll } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, GameSlug } from '../../core/types'
import {
  PixiSlotCabinet,
  STANDALONE_SLOT_IDS,
  evaluateSlot,
  slotTemplates,
  type PixiSlotCabinetHandle,
  type SlotEvaluation,
  type SlotSpinSpeed,
  type SlotTemplateId,
  type StandaloneSlotId,
} from '../../engines/slot'
import {
  SLOT_FS_GLOBAL_MULT_CAP,
  SLOT_FS_LEVEL_EXTRA_SPINS,
  SLOT_FS_LEVEL_MAX,
  SLOT_FS_LEVEL_TARGET,
  SLOT_FS_MULT_STEP_MIN_RATIO,
  allowsStickyWildBonusMode,
  chooseBookSpecialSymbol,
  clampBonusPayout,
  parseSlotMaxWin,
  rollHoldAndWinRespin,
  stickyWildReelCap,
  type HoldAndWinCoin,
  type HoldAndWinState,
  type RoamingWild,
  type SlotUniqueEvent,
  type SpinSlotOptions,
} from '../../engines/slot/slotMath'
import type { FeatureBuyTier, SlotSignatureMechanic } from '../../engines/slot/slotTemplates'

export interface SlotsGameProps {
  initialTemplateId?: SlotTemplateId
  standalone?: boolean
}

const studioTemplateIds: readonly StandaloneSlotId[] = STANDALONE_SLOT_IDS

type BonusBanner = {
  kind: 'intro' | 'recap'
  badge: string
  title: string
  subtitle: string
  detail?: string
  nextHuntEntry?: QueuedBonusEntry | null
}

type WantedBonusMode = 'train-robbery' | 'duel-at-dawn' | 'dead-mans-hand'
type DustRailCarBonus = 'engine-wilds' | 'gold-car-mult' | 'safe-sticky'

const DUST_RAIL_CAR_OPTIONS: ReadonlyArray<{
  id: DustRailCarBonus
  label: string
  badge: string
  summary: string
}> = [
  {
    id: 'engine-wilds',
    label: 'Engine Wilds',
    badge: 'EXTRA xNUDGE WILD',
    summary: 'Locomotive injects an extra Express Nudge Wild column on every Free Spin.',
  },
  {
    id: 'gold-car-mult',
    label: 'Gold Car 2×',
    badge: '+2× MULT FLOOR',
    summary: 'Locks a +2× multiplier floor onto every xNudge reel and winning Free Spin.',
  },
  {
    id: 'safe-sticky',
    label: 'Armored Safe Sticky',
    badge: '+3× STICKY UPGRADE',
    summary: 'Upgrades sticky Express Wild reels by +3× and holds expanded wilds locked.',
  },
]

const STORM_SYNC_COL_OPTIONS: ReadonlyArray<{
  cols: [number, number]
  label: string
  badge: string
  summary: string
}> = [
  {
    cols: [0, 1],
    label: 'Reels 1–2',
    badge: 'FRONT-LOAD LOCK',
    summary: 'Guarantees Columns 1 & 2 stay Thunder-Synced for frequent left-to-right starts.',
  },
  {
    cols: [1, 2],
    label: 'Reels 2–3',
    badge: 'CENTER-CORE LOCK',
    summary: 'Guarantees Columns 2 & 3 stay Thunder-Synced to bridge 4- and 5-reel combos.',
  },
  {
    cols: [2, 3],
    label: 'Reels 3–4',
    badge: 'POWER FINISH LOCK',
    summary: 'Guarantees Columns 3 & 4 stay Thunder-Synced for explosive 5-reel finishes.',
  },
]

const WANTED_BONUS_MODES: ReadonlyArray<{
  id: WantedBonusMode
  label: string
  badge: string
  costMultiplier: number
  summary: string
}> = [
  {
    id: 'train-robbery',
    label: 'Great Train Robbery',
    badge: '10 FS · STICKY WILDS',
    costMultiplier: 80,
    summary: '10 Free Spins where every expanded Wild reel locks sticky across the entire bonus.',
  },
  {
    id: 'duel-at-dawn',
    label: 'Duel at Dawn',
    badge: '10 FS · VS UP TO 100×',
    costMultiplier: 100,
    summary: '10 Free Spins with elevated VS Duel shootouts locking up to 100× multipliers.',
  },
  {
    id: 'dead-mans-hand',
    label: 'Dead Man’s Hand',
    badge: '2-PHASE COLLECT → SHOWDOWN',
    costMultiplier: 250,
    summary: 'Phase 1: 3-Respin Collect Wilds & Multipliers → Phase 2: 3 Showdown Spins applying ALL collected Wilds & total Multiplier.',
  },
]

const VEGAS_INTERACTIVE_WEDGES = [
  { label: '10×', mult: 10, color: '#1e293b', accent: '#38bdf8' },
  { label: '15×', mult: 15, color: '#3b1224', accent: '#fb7185' },
  { label: '25×', mult: 25, color: '#172554', accent: '#60a5fa' },
  { label: '40×', mult: 40, color: '#3b0764', accent: '#c084fc' },
  { label: '75×', mult: 75, color: '#064e3b', accent: '#34d399' },
  { label: '100×', mult: 100, color: '#7c2d12', accent: '#fb923c' },
  { label: '250×', mult: 250, color: '#701a75', accent: '#f472b6' },
  { label: 'GRAND 500×', mult: 500, color: '#713f12', accent: '#fde047' },
] as const

function VegasBonusWheelCanvas({
  rotationDeg,
  isSuper,
  landedIndex,
}: {
  rotationDeg: number
  isSuper: boolean
  landedIndex: number | null
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      const cssSize = Math.max(160, Math.min(rect.width || 240, rect.height || 240))
      const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2.5)
      const px = Math.round(cssSize * dpr)
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px
        canvas.height = px
      }

      const scale = cssSize / 220
      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cssSize, cssSize)
      ctx.translate(cssSize * 0.5, cssSize * 0.5)
      ctx.scale(scale, scale)

      const count = VEGAS_INTERACTIVE_WEDGES.length
      const stepRad = (Math.PI * 2) / count
      const radius = 104

      // Outer obsidian backing
      ctx.beginPath()
      ctx.arc(0, 0, radius + 3, 0, Math.PI * 2)
      ctx.fillStyle = '#0d040b'
      ctx.fill()

      // Shaded chrome wedges with metallic gold dividers
      for (let i = 0; i < count; i += 1) {
        const wedge = VEGAS_INTERACTIVE_WEDGES[i]
        const a0 = i * stepRad - Math.PI * 0.5
        const a1 = (i + 1) * stepRad - Math.PI * 0.5
        const midRad = (a0 + a1) * 0.5
        const isWinner = landedIndex === i

        // Wedge fill with radial luster
        const gx = Math.cos(midRad) * radius * 0.55
        const gy = Math.sin(midRad) * radius * 0.55
        const wedgeGrad = ctx.createRadialGradient(gx * 0.35, gy * 0.35, 14, 0, 0, radius)
        wedgeGrad.addColorStop(0, wedge.color)
        wedgeGrad.addColorStop(0.75, wedge.color)
        wedgeGrad.addColorStop(1, '#09030b')

        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.arc(0, 0, radius, a0, a1)
        ctx.closePath()
        ctx.fillStyle = wedgeGrad
        ctx.fill()

        // Inner accent rim glow
        if (isWinner || wedge.mult >= 250) {
          ctx.save()
          ctx.beginPath()
          ctx.moveTo(0, 0)
          ctx.arc(0, 0, radius, a0, a1)
          ctx.closePath()
          ctx.fillStyle = wedge.accent
          ctx.globalAlpha = isWinner ? 0.28 : 0.12
          ctx.fill()
          ctx.restore()
        }

        // Gold divider spoke
        ctx.strokeStyle = isWinner ? '#fef08a' : '#ffd166'
        ctx.lineWidth = isWinner ? 2.5 : 1.7
        ctx.stroke()

        // Crisp wedge label rotated radially
        ctx.save()
        ctx.rotate(midRad + Math.PI * 0.5)
        ctx.font = `900 ${wedge.mult >= 500 ? '9.2' : '12.2'}px Inter, system-ui, -apple-system, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.lineWidth = 3
        ctx.strokeStyle = 'rgba(10, 4, 14, 0.88)'
        ctx.strokeText(wedge.label, 0, -68)
        ctx.fillStyle = isWinner ? '#ffffff' : wedge.accent
        ctx.shadowColor = wedge.accent
        ctx.shadowBlur = isWinner ? 10 : 4
        ctx.fillText(wedge.label, 0, -68)
        ctx.restore()
      }

      // Outer metallic brass ring + 16 Vegas marquee peg rivets
      ctx.beginPath()
      ctx.arc(0, 0, radius, 0, Math.PI * 2)
      ctx.strokeStyle = '#ffd166'
      ctx.lineWidth = 2.6
      ctx.stroke()

      for (let p = 0; p < count * 2; p += 1) {
        const pegAngle = (p * Math.PI) / count - Math.PI * 0.5
        const pxPos = Math.cos(pegAngle) * (radius - 4.5)
        const pyPos = Math.sin(pegAngle) * (radius - 4.5)
        const isMain = p % 2 === 0
        ctx.save()
        ctx.beginPath()
        ctx.arc(pxPos, pyPos, isMain ? 3.2 : 2.1, 0, Math.PI * 2)
        ctx.fillStyle = isMain ? '#fef08a' : '#fbbf24'
        ctx.shadowColor = '#fde047'
        ctx.shadowBlur = isMain ? 6 : 3
        ctx.fill()
        ctx.restore()
      }

      // Center obsidian & gold medallion hub
      const hubGrad = ctx.createRadialGradient(-7, -8, 4, 0, 0, 30)
      hubGrad.addColorStop(0, isSuper ? '#422006' : '#2c0f24')
      hubGrad.addColorStop(0.65, '#140710')
      hubGrad.addColorStop(1, '#090207')

      ctx.save()
      ctx.beginPath()
      ctx.arc(0, 0, 28, 0, Math.PI * 2)
      ctx.fillStyle = hubGrad
      ctx.fill()
      ctx.strokeStyle = '#ffd166'
      ctx.lineWidth = 3.2
      ctx.shadowColor = 'rgba(255, 209, 102, 0.55)'
      ctx.shadowBlur = 8
      ctx.stroke()
      ctx.restore()

      // Inner gold filigree ring on hub
      ctx.beginPath()
      ctx.arc(0, 0, 23, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.35)'
      ctx.lineWidth = 1
      ctx.stroke()

      // Hub typography
      ctx.save()
      ctx.font = '900 10px Inter, system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#fff3bf'
      ctx.shadowColor = 'rgba(255, 209, 102, 0.65)'
      ctx.shadowBlur = 6
      ctx.fillText(isSuper ? 'VIP' : 'VEGAS', 0, isSuper ? -3.5 : 1)
      if (isSuper) {
        ctx.font = '800 6.8px Inter, system-ui, -apple-system, sans-serif'
        ctx.fillStyle = '#fde047'
        ctx.fillText('VEGAS', 0, 7)
      }
      ctx.restore()

      ctx.restore()
    }

    draw()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw()) : null
    ro?.observe(canvas)
    return () => {
      ro?.disconnect()
    }
  }, [isSuper, landedIndex])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="block h-full w-full rounded-full"
      style={{
        transform: `rotate(${rotationDeg}deg)`,
        willChange: 'transform',
      }}
    />
  )
}

type DeadMansHandState = {
  phase: 'collect' | 'showdown'
  respinsLeft: number
  collectedWilds: number
  collectedMult: number
  wave: number
  lastReveal: string
  pending: PendingSpin
}

type VaultDoorPickState = {
  pickedDoor: number | null
  revealedPrize: { label: string; detail: string; modifier: HoldAndWinCoin['modifier']; value: number } | null
  session: HoldSession
}

type VegasWheelStageState = {
  stake: number
  debit: number
  isSuper: boolean
  spinning: boolean
  rotationDeg: number
  landedIndex: number | null
  wonGc: number
  seed: string
}

const ASSET_CACHE_BUST = '?v=2120'
const FS_LEVEL_MAX = SLOT_FS_LEVEL_MAX
const FS_LEVEL_TARGET = SLOT_FS_LEVEL_TARGET
const FS_LEVEL_EXTRA_SPINS = SLOT_FS_LEVEL_EXTRA_SPINS
const MAX_LOCAL_REPLAYS = 12

function volatilityBoltsForSlot(volatility: string): number {
  switch (volatility) {
    case 'Low':
      return 2
    case 'Medium':
      return 3
    case 'Med-High':
      return 3
    case 'High':
      return 4
    case 'Very High':
    case 'Extreme':
      return 5
    default:
      return 4
  }
}

function volatilityLabelForBolts(bolts: number): string {
  if (bolts >= 5) return 'EXTREME'
  if (bolts === 4) return 'HIGH'
  if (bolts === 3) return 'MED-HIGH'
  return 'STEADY'
}

export type FreeSpinLevelProgress = {
  level: number
  collected: number
  target: number
  nextBonusMult: number
}

function countWildsAndScatters(
  grid: string[][],
  template: (typeof slotTemplates)[SlotTemplateId],
  reelHeights?: number[],
  excludedStickyWildCols?: readonly number[],
  expandedWildCols?: readonly number[],
): number {
  const wildId = template.symbols.find((s) => s.kind === 'wild')?.id
  const scatterId = template.symbols.find((s) => s.kind === 'scatter')?.id
  if (!wildId && !scatterId) return 0
  const stickySet =
    excludedStickyWildCols && excludedStickyWildCols.length > 0
      ? new Set(excludedStickyWildCols)
      : null
  const expandedSet =
    expandedWildCols && expandedWildCols.length > 0
      ? new Set(expandedWildCols)
      : null
  let count = 0
  for (let col = 0; col < grid.length; col += 1) {
    const column = grid[col] ?? []
    const activeH = Math.min(reelHeights?.[col] ?? column.length, column.length)
    const isAlreadySticky = Boolean(stickySet?.has(col))
    const isNewlyExpanded = !isAlreadySticky && Boolean(expandedSet?.has(col))
    let wildCountedInCol = false
    for (let row = 0; row < activeH; row += 1) {
      const symId = column[row]
      if (symId === scatterId) {
        count += 1
      } else if (symId === wildId && !isAlreadySticky) {
        if (isNewlyExpanded) {
          if (!wildCountedInCol) {
            count += 1
            wildCountedInCol = true
          }
        } else {
          count += 1
        }
      }
    }
  }
  return count
}

type PendingSpin = {
  stake: number
  roundDebit: number
  roundPayout: number
  freeRemaining: number
  freeTotal: number
  freeSpinsPlayed: number
  fsLevel: number
  fsCollected: number
  peakMultiplier: number
  featureTier?: FeatureBuyTier['id']
  featureTrigger: boolean
  bonusTriggeredInRound: boolean
  globalMultiplier: number
  stickyWildReels: number[]
  bookSpecialSymbolId?: string
  spots: Record<string, number>
  globalOrbMult: number
  orbHistory: number[]
  trailStep: number
  roamingWilds: RoamingWild[]
  huntBonusId?: string
  wantedMode?: WantedBonusMode
  selectedCarBonus?: DustRailCarBonus
  lockedSyncCols?: [number, number]
  bestSpinEval?: SlotEvaluation | null
}

type PreBonusOffer = {
  pending: PendingSpin
  freeSpins: number
  startMultiplier: number
  chosenBookLabel?: string
  triggerCostGc: number
}

type HoldSession = {
  state: HoldAndWinState
  initialCreditedValue: number
  respinIndex: number
  pending: PendingSpin
}

type ChestReward = {
  label: string
  extraSpins: number
  extraMult: number
  major: boolean
}

function rollPreBonusChest(slotId: string, chestIndex: number, sequence: number): ChestReward {
  const pick = nextInt(`slot:prebonus-chest:${slotId}:${chestIndex}:${sequence}`, 4)
  if (pick === 0) return { label: '+2 Free Spins', extraSpins: 2, extraMult: 0, major: false }
  if (pick === 1) return { label: '+4 Free Spins', extraSpins: 4, extraMult: 0, major: true }
  if (pick === 2) return { label: '+1× Start Multiplier', extraSpins: 0, extraMult: 1, major: false }
  return { label: '+2× Start Multiplier', extraSpins: 0, extraMult: 2, major: true }
}

function slotRouteForId(slotId: string): string {
  if (slotId === 'tome-of-life' || slotId === 'tomeoflife') return '/tome-of-life'
  return `/${slotId}`
}

function buildDeterministicReplayEvaluation(
  replay: RecordedReplay,
  slotId: SlotTemplateId,
): SlotEvaluation {
  const tpl = slotTemplates[slotId]
  const seed = replay.seed || replay.id
  const fairness = {
    serverSeedHash: seed.padEnd(16, '0'),
    clientSeed: 'replay-theater',
    nonce: Math.max(1, Math.floor(verifyRoll(seed, 'replay-nonce', 1, slotId) * 9999)),
    roll: verifyRoll(seed, 'replay-roll', 1, slotId),
    game: slotId,
    digest: seed,
    verifiedAt: replay.timestamp,
  }

  let grid: string[][]
  let reelHeights: number[]

  if (replay.snapshot && replay.snapshot.grid.length === tpl.reels) {
    grid = replay.snapshot.grid.map((col) => [...col])
    reelHeights = replay.snapshot.reelHeights.length === tpl.reels
      ? [...replay.snapshot.reelHeights]
      : Array.from({ length: tpl.reels }, () => tpl.rows)
  } else {
    const heroSym = tpl.symbols.find((s) => s.id.endsWith('-hero')) ?? tpl.symbols[0]
    const wildSym = tpl.symbols.find((s) => s.kind === 'wild') ?? heroSym
    reelHeights = Array.from({ length: tpl.reels }, () => tpl.rows)
    grid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => {
        if (row === Math.floor(tpl.rows / 2)) {
          return col === 2 ? wildSym.id : heroSym.id
        }
        const roll = verifyRoll(seed, 'replay-cell', col * 11 + row + 1, slotId)
        const idx = Math.floor(roll * tpl.symbols.length)
        return tpl.symbols[idx % tpl.symbols.length].id
      }),
    )
  }

  const baseEval = evaluateSlot(slotId, grid, replay.stakeGc, fairness, {
    reelHeights,
    allowCascades: false,
    secondChanceRescue: false,
    topTrackerRow: replay.snapshot?.topTrackerRow,
    syncedReels: replay.snapshot?.syncedReels,
  })

  return {
    ...baseEval,
    stake: replay.stakeGc,
    totalPayout: replay.totalWinGc,
    effectiveMultiplier: replay.totalMult,
    waysToWin: replay.snapshot?.waysToWin ?? baseEval.waysToWin,
    freeSpinsAwarded: replay.snapshot?.freeSpinsAwarded ?? baseEval.freeSpinsAwarded,
    bonusWheelMultiplier: replay.snapshot?.bonusWheelMultiplier ?? baseEval.bonusWheelMultiplier,
  }
}

function makeResult(
  result: SlotEvaluation,
  stake: number,
  gameSlug: GameSlug,
  templateId: SlotTemplateId,
  freeSpin: boolean,
): BetResult {
  const payout = round2(result.totalPayout)
  const refStake = stake > 0 ? stake : result.stake
  return {
    id: `slots-${Date.now().toString(36)}`,
    game: gameSlug,
    stake,
    payout,
    net: round2(payout - stake),
    multiplier: refStake > 0 ? round2(payout / refStake) : 0,
    won: payout > 0,
    nonce: result.fairness.nonce,
    roll: result.fairness.roll,
    fairness: result.fairness,
    createdAt: Date.now(),
    meta: {
      templateId,
      scatterCount: result.scatterCount,
      freeSpinsAwarded: result.freeSpinsAwarded,
      freeSpin,
      bonusTriggered: result.bonusTriggered,
      waysToWin: result.waysToWin,
      cascades: result.cascades.length,
      collectorTotal: result.collectorTotal,
      duelMultipliers: result.duelMultipliers,
      signatureMechanic: result.signatureMechanic,
    },
  }
}

function mechanicHighlights(sig: SlotSignatureMechanic): Array<{ label: string; detail: string }> {
  switch (sig) {
    case 'hold-and-win':
      return [
        { label: '3-Respin Lock', detail: 'Every new vault coin resets respins to 3.' },
        { label: 'Vault Modifiers', detail: 'Collector, Doubler ×2, Payer, and Mini–Grand coins.' },
        { label: 'Full-Board Grand', detail: 'Fill all 15 vaults to unlock the 5,000× GRAND.' },
      ]
    case 'collector-trail':
      return [
        { label: '12-Step Trail', detail: '4 Fisherman → 2× · 8 → 3× · 12 → 10× + Retriggers.' },
        { label: 'Credit Collect', detail: 'Fisherman Wild reels in all visible catch values.' },
        { label: 'Rescue Modifiers', detail: 'Dynamite & Hook rescues turn near-misses into catches.' },
      ]
    case 'duel-vs':
      return [
        { label: 'VS Shootout', detail: 'Wild reels expand full-height into Outlaw vs Marshal duels.' },
        { label: 'Up to 100×', detail: 'The winning fighter locks their multiplier onto the reel.' },
        { label: 'Sticky Bonus', detail: 'Expanded wild reels lock across Free Spins rounds.' },
      ]
    case 'orb-accumulator':
      return [
        { label: 'Pay-Anywhere', detail: '8+ matching symbols anywhere trigger cascading tumbles.' },
        { label: 'Winged Orbs', detail: '2× to 500× orbs fly into the Global Multiplier.' },
        { label: 'Persistent Total', detail: 'Global orb multiplier accumulates through Free Spins.' },
      ]
    case 'multiplier-spots':
      return [
        { label: 'Heat Spots', detail: 'Winning cells mark spots at 2× and double on repeat hits.' },
        { label: 'Up to 128×', detail: '2× → 4× → 8× → 16× → 32× → 64× → 128× per cell.' },
        { label: 'Sticky Bonus', detail: 'All marked spots persist for the entire Free Spins round.' },
      ]
    case 'katana-xsplit':
      return [
        { label: 'Katana xSplit', detail: 'Blade wilds slash horizontally or diagonally across cells.' },
        { label: '2× & 4× Splits', detail: 'Sliced symbols multiply payline returns by 2× or 4×.' },
        { label: 'Expanding Wilds', detail: 'Wild columns expand full-height with bonus multipliers.' },
      ]
    case 'xnudge-express':
      return [
        { label: 'Step-Up Nudges', detail: 'Express wilds nudge to fill the reel, adding +1× per step.' },
        { label: 'Stacked Multiplier', detail: 'Multiple xNudge columns combine on winning paylines.' },
        { label: 'Persistent Rails', detail: 'Super tier adds +2× bonus to every xNudge column.' },
      ]
    case 'roaming-lanterns':
      return [
        { label: 'Drifting Wilds', detail: 'Spirit Lantern wilds glide to neighboring cells every spin.' },
        { label: 'Path Fusion', detail: 'Crossing lanterns fuse together and surge their multiplier.' },
        { label: 'Step-Up Bonus', detail: 'Lanterns step up +1× during Free Spins.' },
      ]
    case 'thunder-sync':
      return [
        { label: 'Synced Reels', detail: '2 or 3 adjacent columns lock with identical cloned symbols.' },
        { label: 'Thunder Boost', detail: 'Twin synced wins gain 2× · Triple synced wins gain 3×.' },
        { label: 'Guaranteed Sync', detail: 'Every Free Spin fires synchronized lightning columns.' },
      ]
    case 'charge-meter':
      return [
        { label: '4-Stage Meter', detail: '5 → Wilds · 10 → Upgrade · 15 → Mega 3×3 · 20 → 5× OD.' },
        { label: 'Cascade Charge', detail: 'Every cleared tumble symbol charges the overhead meter.' },
        { label: 'Overdrive 5×', detail: 'Maxing the meter unleashes a 5× overdrive surge.' },
      ]
    case 'book-expand':
      return [
        { label: 'Sacred Selection', detail: '3+ Book scatters pick a random Special Expanding Symbol.' },
        { label: 'Full-Reel Sweep', detail: 'Special symbols expand vertically across entire columns.' },
        { label: 'Non-Adjacent Pay', detail: 'Expanded reels pay scatter-style across all 5 lines.' },
      ]
    case 'megaways-tracker':
      return [
        { label: 'Variable Reels', detail: '6 columns roll 2–6 rows + 4-cell horizontal Top Tracker.' },
        { label: 'Up to 117,649 Ways', detail: 'Top Tracker extends ways on columns 2–5 with cascades.' },
        { label: 'Mystery Shimmer', detail: 'Mystery doors reveal matching Manor premiums simultaneously.' },
      ]
    case 'vegas-wheel':
      return [
        { label: 'Neon Wheel', detail: 'Bonus triggers spin the overhead 2×–25× neon wheel.' },
        { label: 'VIP Chrome', detail: 'Super tier upgrades wheel floor to 5×–25× multipliers.' },
        { label: 'Classic Lines', detail: 'Crisp 5-reel classic paylines with steady hit rhythm.' },
      ]
    case 'sandstorm-chain':
      return [
        { label: 'Sandstorm Rescue', detail: 'Dead spins can unleash a Sandstorm forming 6+ matching relics.' },
        { label: 'Tumble Ladder', detail: 'Cascades climb 1× → 2× → 3× → 5× → 8× → 12× multipliers.' },
        { label: 'Pharaoh Super', detail: 'Super tier prioritizes premium hero sandstorm chains.' },
      ]
    case 'cluster-jumping-wilds':
      return [
        { label: '7×7 Cluster Pays', detail: '5+ orthogonally connected matching crystals pop & cascade.' },
        { label: 'Jumping Prism Wilds', detail: 'Wilds hop to adjacent cells after each win and climb up to 256×.' },
        { label: 'Persistent Bonus', detail: 'Jumping Prism Wilds stay locked across the entire Free Spins round.' },
      ]
    case 'xbomb-row-shatter':
      return [
        { label: '6×3 → 6×6 Shatter', detail: 'Every cascade win or xBomb shatters 1 locked row open up to 46,656 ways.' },
        { label: 'xBomb Multipliers', detail: 'xBomb Wilds blast adjacent cells and add +1× to the round multiplier.' },
        { label: 'Mystery Stacks', detail: 'Nudging Golden Mystery Stacks reveal high pays, 2×–100× coins, or +2 FS.' },
      ]
    case 'gold-plated-ways':
      return [
        { label: '4-5-5-5-4 · 2,000 Ways', detail: 'Gold-Plated tiles on middle reels 2–4 flip into glowing Wilds when they win.' },
        { label: 'Imperial Lantern Trail', detail: 'Cascades climb 1× → 2× → 3× → 5× in base play and 2× → 4× → 6× → 10× in Free Spins.' },
        { label: '100% Gold Reel 3', detail: 'Free Spins gild every tile on Reel 3 into guaranteed Gold-Plated Wild chains up to 25,000×.' },
      ]
  }
}

export function SlotsGame({ initialTemplateId, standalone = false }: SlotsGameProps) {
  const navigate = useNavigate()
  const cinemaRef = useRef<HTMLDivElement>(null)
  const cabinetRef = useRef<PixiSlotCabinetHandle>(null)
  const pendingRef = useRef<PendingSpin | null>(null)
  const holdSessionRef = useRef<HoldSession | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const uniqueEventTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sequenceRef = useRef(0)

  const resolvedInitial: SlotTemplateId =
    initialTemplateId && slotTemplates[initialTemplateId] ? initialTemplateId : 'vault-rush'

  const turboMode = useWalletStore((state) => state.turboMode)
  const setTurboMode = useWalletStore((state) => state.setTurboMode)
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const pushToast = useWalletStore((state) => state.pushToast)
  const togglePinnedGame = useWalletStore((state) => state.togglePinnedGame)
  const recordGameVisit = useWalletStore((state) => state.recordGameVisit)

  const collectMode = useBonusHuntStore((s) => s.collectMode)
  const pendingReplay = useBonusHuntStore((s) => s.pendingReplay)
  const openingBonus = useBonusHuntStore((s) =>
    s.openingIndex !== null ? s.queuedBonuses[s.openingIndex] ?? null : null,
  )

  const [templateId, setTemplateId] = useState<SlotTemplateId>(resolvedInitial)
  const [realmMode, setRealmMode] = useState<'olympus' | 'hades'>('olympus')
  const realmModeRef = useRef<'olympus' | 'hades'>('olympus')
  realmModeRef.current = realmMode
  const [instantMode, setInstantMode] = useState(false)
  const [ante, setAnte] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stake, setStake] = useState(10)
  const [lastWin, setLastWin] = useState(0)
  const [winPulseKey, setWinPulseKey] = useState(0)
  const [winStreak, setWinStreak] = useState(0)
  const [koComboRound, setKoComboRound] = useState(1)
  const koComboRoundRef = useRef(1)
  const [activeUniqueEvent, setActiveUniqueEvent] = useState<SlotUniqueEvent | null>(null)
  const drySpinStreakRef = useRef(0)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const [freeSpins, setFreeSpins] = useState(0)
  const [freeSpinsTotal, setFreeSpinsTotal] = useState(0)
  const [freeSpinLevelProgress, setFreeSpinLevelProgress] = useState<FreeSpinLevelProgress | null>(null)
  const [globalMult, setGlobalMult] = useState(1)
  const [results, setResults] = useState<BetResult[]>([])
  const [replayByResultId, setReplayByResultId] = useState<Record<string, RecordedReplay>>({})
  const [recentReplayIds, setRecentReplayIds] = useState<string[]>([])
  const replayMapRef = useRef<Map<string, RecordedReplay>>(new Map())
  const [paytableOpen, setPaytableOpen] = useState(false)
  const [featureBuyOpen, setFeatureBuyOpen] = useState(false)
  const [bonusHuntOpen, setBonusHuntOpen] = useState(false)
  const [fairnessOpen, setFairnessOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
    isBonusFinale?: boolean
  } | null>(null)
  const [bonusBanner, setBonusBanner] = useState<BonusBanner | null>(null)
  const [preBonusOffer, setPreBonusOffer] = useState<PreBonusOffer | null>(null)
  const [lastEvaluation, setLastEvaluation] = useState<SlotEvaluation | null>(null)

  // Bespoke Flagship Bonus Stage states
  const [deadMansHand, setDeadMansHand] = useState<DeadMansHandState | null>(null)
  const [vaultDoorPick, setVaultDoorPick] = useState<VaultDoorPickState | null>(null)
  const [vegasWheel, setVegasWheel] = useState<VegasWheelStageState | null>(null)
  const [vegasFlapKick, setVegasFlapKick] = useState(false)
  const [orbHistory, setOrbHistory] = useState<number[]>([])
  const vegasRafRef = useRef<number | null>(null)
  const dmhTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const vaultPickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Deterministic Slot Replay Theater state
  const [activeReplay, setActiveReplay] = useState<RecordedReplay | null>(null)
  const [replaySpeed, setReplaySpeed] = useState<SlotSpinSpeed>('normal')
  const replayModeRef = useRef(false)

  // Smart Auto-Spin state
  const [autoConfig, setAutoConfig] = useState<AutoSpinConfig>(DEFAULT_AUTO_SPIN_CONFIG)
  const [autoActive, setAutoActive] = useState(false)
  const [autoRemaining, setAutoRemaining] = useState<number | null>(null)
  const autoActiveRef = useRef(false)
  const autoConfigRef = useRef<AutoSpinConfig>(DEFAULT_AUTO_SPIN_CONFIG)
  const autoRemainingRef = useRef<number | null>(null)
  const autoNetRef = useRef(0)

  // Live signature mechanic states passed down to PixiSlotCabinet
  const [holdAndWinLive, setHoldAndWinLive] = useState<HoldAndWinState | null>(null)
  const [bookSpecialSymbolId, setBookSpecialSymbolId] = useState<string | null>(null)
  const [activeSpots, setActiveSpots] = useState<Record<string, number> | null>(null)
  const [collectorTrailStep, setCollectorTrailStep] = useState(0)
  const [globalOrbMult, setGlobalOrbMult] = useState(0)
  const [roamingWilds, setRoamingWilds] = useState<RoamingWild[] | null>(null)

  const speed: SlotSpinSpeed = instantMode ? 'instant' : turboMode ? 'turbo' : 'normal'
  const speedRef = useRef<SlotSpinSpeed>(speed)
  useEffect(() => {
    speedRef.current = speed
  }, [speed])

  const template = slotTemplates[templateId]
  const extTemplate = template as typeof template & {
    supportsRealmToggle?: boolean
    altBackdropAsset?: string
    altMascotAsset?: string
  }
  const supportsRealmToggle = Boolean(extTemplate.supportsRealmToggle)
  const activeAccentHex = supportsRealmToggle
    ? realmMode === 'hades'
      ? '#ef4444'
      : '#38bdf8'
    : template.atmosphere.accentHex
  const liveRtpPct = oddsBoostedRtp(template.nominalRtpPct, oddsMode)
  const workspaceGame = (standalone ? templateId : 'slots') as GameSlug
  const guideSlug = (templateId === 'tome-of-life' ? 'tomeoflife' : templateId) as GameSlug
  const [guideOpen, setGuideOpen] = useState(false)
  const [guideInitialTab, setGuideInitialTab] = useState<GameFeatureSplashTab>('guide')

  useEffect(() => {
    recordGameVisit(guideSlug)
    setGuideInitialTab('guide')
    setGuideOpen(false)
  }, [guideSlug, recordGameVisit])

  const pinned = useWalletStore((s) => s.pinnedGames.includes(workspaceGame))

  const stopAutoSpin = useCallback((reason?: string) => {
    if (autoTimerRef.current) {
      clearTimeout(autoTimerRef.current)
      autoTimerRef.current = null
    }
    const wasActive = autoActiveRef.current
    autoActiveRef.current = false
    autoRemainingRef.current = null
    setAutoActive(false)
    setAutoRemaining(null)
    if (wasActive && reason) {
      pushToast({
        id: `auto-stop-${Date.now()}`,
        title: 'Auto-Spin Stopped',
        message: reason,
        tone: 'info',
        createdAt: Date.now(),
      })
    }
  }, [pushToast])

  const showBanner = useCallback((banner: BonusBanner, durationMs = 3800) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    setBonusBanner(banner)
    if (!banner.nextHuntEntry) {
      bannerTimerRef.current = setTimeout(() => {
        setBonusBanner(null)
        bannerTimerRef.current = null
      }, durationMs)
    }
  }, [])

  const clearBanner = useCallback(() => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    bannerTimerRef.current = null
    setBonusBanner(null)
  }, [])

  const openRulesModal = useCallback(() => {
    setFeatureBuyOpen(false)
    setPaytableOpen(true)
    playSound('click')
  }, [])

  const openFeatureBuyModal = useCallback(() => {
    if (busy || freeSpins > 0 || preBonusOffer || deadMansHand || vaultDoorPick || vegasWheel || activeReplay) return
    setPaytableOpen(false)
    setFeatureBuyOpen(true)
    playSound('click')
  }, [activeReplay, busy, deadMansHand, freeSpins, preBonusOffer, vaultDoorPick, vegasWheel])

  useEffect(() => {
    if (!featureBuyOpen && !paytableOpen) return undefined
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFeatureBuyOpen(false)
        setPaytableOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [featureBuyOpen, paytableOpen])

  const selectSpeed = useCallback((option: SlotSpinSpeed) => {
    playSound('click')
    if (option === 'instant') {
      setInstantMode(true)
      setTurboMode(true)
    } else if (option === 'turbo') {
      setInstantMode(false)
      setTurboMode(true)
    } else {
      setInstantMode(false)
      setTurboMode(false)
    }
  }, [setTurboMode])

  const handleToggleFullscreen = useCallback(() => {
    const el = cinemaRef.current
    if (!el || typeof document === 'undefined') return
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {})
    } else {
      void el.requestFullscreen?.().catch(() => {})
    }
  }, [])

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const resetTemplateSession = useCallback(() => {
    stopAutoSpin()
    if (timerRef.current) clearTimeout(timerRef.current)
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    if (uniqueEventTimerRef.current) clearTimeout(uniqueEventTimerRef.current)
    if (dmhTimerRef.current) clearTimeout(dmhTimerRef.current)
    if (vaultPickTimerRef.current) clearTimeout(vaultPickTimerRef.current)
    if (vegasRafRef.current !== null) cancelAnimationFrame(vegasRafRef.current)
    holdSessionRef.current = null
    pendingRef.current = null
    replayModeRef.current = false
    setActiveReplay(null)
    setActiveUniqueEvent(null)
    setDeadMansHand(null)
    setVaultDoorPick(null)
    setVegasWheel(null)
    setOrbHistory([])
    setBusy(false)
    setPreBonusOffer(null)
    setHoldAndWinLive(null)
    setBookSpecialSymbolId(null)
    setActiveSpots(null)
    setCollectorTrailStep(0)
    setGlobalOrbMult(0)
    setRoamingWilds(null)
    setRealmMode('olympus')
    setLastEvaluation(null)
    setLastWin(0)
    setWinStreak(0)
    koComboRoundRef.current = 1
    setKoComboRound(1)
    drySpinStreakRef.current = 0
    setBigWin(null)
    clearBanner()
    setFreeSpins(0)
    setFreeSpinsTotal(0)
    setFreeSpinLevelProgress(null)
    setGlobalMult(1)
    setResults([])
    replayMapRef.current.clear()
    setReplayByResultId({})
    setRecentReplayIds([])
  }, [clearBanner, stopAutoSpin])

  useEffect(() => {
    if (initialTemplateId && slotTemplates[initialTemplateId]) {
      setTemplateId(initialTemplateId)
      resetTemplateSession()
    }
  }, [initialTemplateId, resetTemplateSession])

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    if (uniqueEventTimerRef.current) clearTimeout(uniqueEventTimerRef.current)
    if (autoTimerRef.current) clearTimeout(autoTimerRef.current)
    if (dmhTimerRef.current) clearTimeout(dmhTimerRef.current)
    if (vaultPickTimerRef.current) clearTimeout(vaultPickTimerRef.current)
    if (vegasRafRef.current !== null) cancelAnimationFrame(vegasRafRef.current)
    pendingRef.current = null
    holdSessionRef.current = null
    autoActiveRef.current = false
    bgmEngine.stopBgm()
  }, [])

  // Dynamic per-slot Idle -> Bonus BGM crossfade
  useEffect(() => {
    const inBonus = freeSpins > 0 || Boolean(holdAndWinLive?.triggered) || Boolean(deadMansHand) || Boolean(vegasWheel)
    bgmEngine.setSlotTheme(template.id, inBonus ? 'bonus' : 'idle')
  }, [deadMansHand, freeSpins, holdAndWinLive?.triggered, template.id, vegasWheel])

  const storeLocalReplay = useCallback((resultId: string, replay: RecordedReplay) => {
    const map = replayMapRef.current
    if (map.has(resultId)) map.delete(resultId)
    map.set(resultId, replay)
    while (map.size > MAX_LOCAL_REPLAYS) {
      const oldestKey = map.keys().next().value
      if (oldestKey === undefined) break
      map.delete(oldestKey)
    }
    const orderedIds = Array.from(map.keys()).reverse()
    const nextRecord: Record<string, RecordedReplay> = {}
    for (const key of orderedIds) {
      const rec = map.get(key)
      if (rec) nextRecord[key] = rec
    }
    setReplayByResultId(nextRecord)
    setRecentReplayIds(orderedIds)
  }, [])

  const addResult = useCallback((result: SlotEvaluation, betStake: number, freeSpin: boolean) => {
    const entry = makeResult(result, betStake, workspaceGame, templateId, freeSpin)
    entry.id = `slots-${Date.now().toString(36)}-${sequenceRef.current++}`
    setResults((current) => [entry, ...current].slice(0, MAX_LOCAL_REPLAYS))
    setLastEvaluation(result)
    const payout = round2(result.totalPayout)
    if (
      !replayModeRef.current &&
      payout > 0 &&
      (result.effectiveMultiplier >= 15 || entry.multiplier >= 15)
    ) {
      const refStake = betStake > 0 ? betStake : result.stake
      const hitMult = entry.multiplier > 0 ? entry.multiplier : round2(result.effectiveMultiplier)
      storeLocalReplay(entry.id, {
        id: entry.id,
        slotId: template.id,
        slotTitle: template.title,
        seed: result.fairness.digest || `${template.id}-${entry.id}`,
        stakeGc: refStake,
        totalMult: hitMult,
        totalWinGc: payout,
        bonusMode: freeSpin ? 'Free Spins' : undefined,
        timestamp: entry.createdAt,
        snapshot: {
          grid: result.grid.map((c) => [...c]),
          reelHeights: [...result.reelHeights],
          effectiveMultiplier: result.effectiveMultiplier,
          waysToWin: result.waysToWin,
          freeSpinsAwarded: result.freeSpinsAwarded,
          bonusWheelMultiplier: result.bonusWheelMultiplier,
          topTrackerRow: result.topTrackerRow ? [...result.topTrackerRow] : undefined,
          syncedReels: result.syncedReels ? [...result.syncedReels] : undefined,
        },
      })
    }
    if (payout > 0) {
      setLastWin(payout)
      setWinPulseKey((k) => k + 1)
    } else if (!freeSpin) {
      setLastWin(0)
    }
    // Zero modal stacking: >= 15x uses PixiSlotCabinet's extended 4-tier Beat 4 celebration; 10x-14.99x uses BigWinOverlay
    if (betStake > 0 && payout >= betStake * 10 && payout < betStake * 15) {
      const hitMult = payout / betStake
      setBigWin({
        amount: payout,
        multiplier: hitMult,
        hitContext: `${template.mechanicShortBadge} · ${hitMult.toFixed(1)}×`,
        hitSubdetail: freeSpin
          ? `Free Spins · ${result.waysToWin.toLocaleString('en-US')} Ways · ${formatMultiplier(result.effectiveMultiplier)}`
          : `${template.uniqueTwistBadge} · ${result.waysToWin.toLocaleString('en-US')} Ways`,
        isBonusFinale: false,
      })
      playSound('bigwin')
    } else if (betStake > 0 && payout >= betStake * 15) {
      playSound('bigwin')
    }
  }, [
    storeLocalReplay,
    template.id,
    template.mechanicShortBadge,
    template.title,
    template.uniqueTwistBadge,
    templateId,
    workspaceGame,
  ])

  const queue = useCallback((action: () => void) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    const activeSpeed = speedRef.current
    timerRef.current = setTimeout(action, activeSpeed === 'instant' ? 60 : activeSpeed === 'turbo' ? 120 : 240)
  }, [])

  const startFreeSpin = useCallback(() => {
    const pending = pendingRef.current
    if (!pending || pending.freeRemaining <= 0) return
    const freeSpinOptions: SpinSlotOptions & { realmMode?: 'olympus' | 'hades' } = {
      freeSpin: true,
      featureTier: pending.featureTier,
      persistentMultiplier: pending.globalMultiplier,
      stickyWildReels: pending.stickyWildReels,
      bookSpecialSymbolId: pending.bookSpecialSymbolId,
      previousSpots: Object.keys(pending.spots).length > 0 ? pending.spots : undefined,
      previousGlobalOrbMult: pending.globalOrbMult > 0 ? pending.globalOrbMult : undefined,
      previousTrailStep: pending.trailStep > 0 ? pending.trailStep : undefined,
      previousRoamingWilds: pending.roamingWilds.length > 0 ? pending.roamingWilds : undefined,
      koComboRound: templateId === 'iron-fist' ? koComboRoundRef.current : undefined,
      selectedCarBonus: pending.selectedCarBonus,
      lockedSyncCols: pending.lockedSyncCols,
      realmMode: supportsRealmToggle ? realmModeRef.current : undefined,
    }
    cabinetRef.current?.spin(speedRef.current, freeSpinOptions)
  }, [supportsRealmToggle, templateId])

  const startPaidSpinRef = useRef<(betStake: number, options?: { tier?: FeatureBuyTier }) => boolean>(() => false)

  const evaluateAutoContinuation = useCallback((roundStake: number, roundDebit: number, roundPayout: number, bonusTriggered: boolean) => {
    if (!autoActiveRef.current) return
    const cfg = autoConfigRef.current
    autoNetRef.current = round2(autoNetRef.current + (roundPayout - roundDebit))

    if (bonusTriggered && cfg.stopOnBonus) {
      stopAutoSpin('Bonus feature triggered.')
      return
    }
    if (cfg.stopOnBigWin50x && roundStake > 0 && roundPayout >= roundStake * 50) {
      stopAutoSpin(`Big Win ≥ 50× (${formatMultiplier(roundPayout / roundStake)}) reached!`)
      return
    }
    if (cfg.stopOnProfitEnabled && autoNetRef.current >= cfg.stopOnProfitGc) {
      stopAutoSpin(`Profit limit reached (+${formatCredits(autoNetRef.current)}).`)
      return
    }
    if (cfg.stopOnLossEnabled && autoNetRef.current <= -cfg.stopOnLossGc) {
      stopAutoSpin(`Loss limit reached (${formatCredits(autoNetRef.current)}).`)
      return
    }

    if (autoRemainingRef.current !== null) {
      const nextRem = autoRemainingRef.current - 1
      autoRemainingRef.current = nextRem
      setAutoRemaining(nextRem)
      if (nextRem <= 0) {
        stopAutoSpin('Scheduled spins completed.')
        return
      }
    }

    const delay = speedRef.current === 'instant' ? 90 : speedRef.current === 'turbo' ? 220 : 460
    if (autoTimerRef.current) clearTimeout(autoTimerRef.current)
    autoTimerRef.current = setTimeout(() => {
      if (!autoActiveRef.current) return
      const ok = startPaidSpinRef.current(stake)
      if (!ok) stopAutoSpin('Insufficient Virtual GC balance.')
    }, delay)
  }, [stake, stopAutoSpin])

  const recordHitReplayIfEligible = useCallback((
    stakeGc: number,
    totalWinGc: number,
    seed: string,
    bonusMode?: string,
    bestEval?: SlotEvaluation | null,
  ) => {
    if (replayModeRef.current || stakeGc <= 0 || totalWinGc <= 0) return
    const totalMult = round2(totalWinGc / stakeGc)
    if (totalMult < 20) return
    bonusHuntStore.getState().recordReplay({
      slotId: template.id,
      slotTitle: template.title,
      seed: seed || `${template.id}-${Date.now().toString(36)}`,
      stakeGc,
      totalMult,
      totalWinGc: round2(totalWinGc),
      bonusMode,
      snapshot: bestEval
        ? {
            grid: bestEval.grid,
            reelHeights: bestEval.reelHeights,
            effectiveMultiplier: bestEval.effectiveMultiplier,
            waysToWin: bestEval.waysToWin,
            freeSpinsAwarded: bestEval.freeSpinsAwarded,
            bonusWheelMultiplier: bestEval.bonusWheelMultiplier,
            topTrackerRow: bestEval.topTrackerRow,
            syncedReels: bestEval.syncedReels,
          }
        : undefined,
    })
  }, [template.id, template.title])

  const finishOrContinue = useCallback((pending: PendingSpin) => {
    if (pending.freeRemaining > 0) {
      setFreeSpins(pending.freeRemaining)
      setGlobalMult(pending.globalMultiplier)
      setFreeSpinLevelProgress({
        level: Math.min(FS_LEVEL_MAX, Math.max(1, pending.fsLevel)),
        collected: Math.max(0, pending.fsCollected),
        target: FS_LEVEL_TARGET,
        nextBonusMult: pending.globalMultiplier + 1,
      })
      queue(startFreeSpin)
      return
    }

    // Record settled spin telemetry in bonusHuntStore
    bonusHuntStore.getState().recordSessionSpin({
      slotId: template.id,
      slotTitle: template.title,
      stakeGc: pending.roundDebit,
      winGc: pending.roundPayout,
    })

    const roundMult = pending.stake > 0 ? round2(pending.roundPayout / pending.stake) : 0
    if (roundMult >= 10) {
      bountyStore.getState().recordBountyProgress(template.id, { multiplier: roundMult })
    }

    // Auto-record Replay Hall entry for >= 20x hits
    const modeLabel = pending.wantedMode
      ? WANTED_BONUS_MODES.find((m) => m.id === pending.wantedMode)?.label
      : pending.freeSpinsPlayed > 0
        ? 'Free Spins'
        : undefined
    recordHitReplayIfEligible(
      pending.stake,
      pending.roundPayout,
      pending.bestSpinEval?.fairness.digest ?? `${template.id}-${Date.now().toString(36)}`,
      modeLabel,
      pending.bestSpinEval,
    )

    let nextHuntEntry: QueuedBonusEntry | null = null
    if (pending.huntBonusId) {
      bonusHuntStore.getState().recordOpenedBonus(pending.huntBonusId, pending.roundPayout)
      nextHuntEntry = bonusHuntStore.getState().advanceOpening()
    }

    if (pending.freeSpinsPlayed > 0) {
      setLastWin(round2(pending.roundPayout))
      setWinPulseKey((k) => k + 1)
      showBanner(
        {
          kind: 'recap',
          badge: pending.huntBonusId ? 'BONUS HUNT OPENED' : modeLabel ? `${modeLabel.toUpperCase()} RECAP` : 'BONUS COMPLETE',
          title: `${formatCredits(pending.roundPayout)} Won`,
          subtitle: `${pending.freeSpinsPlayed} Free Spins · Peak ${formatMultiplier(pending.peakMultiplier)}`,
          detail: nextHuntEntry
            ? `Next queued bonus: ${nextHuntEntry.slotTitle}`
            : 'All Virtual GC returns credited.',
          nextHuntEntry,
        },
        4800,
      )
      if (pending.roundPayout >= pending.stake * 15) {
        const finaleMult = pending.roundPayout / Math.max(1, pending.stake)
        playSound('slotCoinShower')
        setBigWin({
          amount: round2(pending.roundPayout),
          multiplier: finaleMult,
          hitContext: `${(modeLabel ?? 'Free Spins').toUpperCase()} FINALE · ${finaleMult.toFixed(1)}×`,
          hitSubdetail: `${pending.freeSpinsPlayed} Free Spins · Peak ${formatMultiplier(pending.peakMultiplier)}`,
          isBonusFinale: true,
        })
      } else if (pending.roundPayout >= pending.stake * 10) {
        playSound('slotCoinShower')
      }
    }

    setDeadMansHand(null)
    setFreeSpins(0)
    setFreeSpinsTotal(0)
    setFreeSpinLevelProgress(null)
    setGlobalMult(1)
    setBookSpecialSymbolId(null)
    setActiveSpots(null)
    setCollectorTrailStep(0)
    setGlobalOrbMult(0)
    setOrbHistory([])
    setRoamingWilds(null)
    pendingRef.current = null
    setBusy(false)

    evaluateAutoContinuation(
      pending.stake,
      pending.roundDebit,
      pending.roundPayout,
      pending.bonusTriggeredInRound,
    )
  }, [evaluateAutoContinuation, queue, recordHitReplayIfEligible, showBanner, startFreeSpin, template.id, template.title])

  // Wanted Revelation: Launch one of the 3 selectable flagship bonus modes
  const launchWantedBonusMode = useCallback((offer: PreBonusOffer, mode: WantedBonusMode) => {
    setPreBonusOffer(null)
    if (mode === 'dead-mans-hand') {
      // Phase 1: 3-Respin Collect Wilds & Multipliers
      const dmhPending: PendingSpin = {
        ...offer.pending,
        wantedMode: 'dead-mans-hand',
        featureTier: 'super',
        freeRemaining: 3,
        freeTotal: 3,
        fsLevel: 1,
        fsCollected: 0,
      }
      pendingRef.current = dmhPending
      playSound('slotBonusIntro')
      setDeadMansHand({
        phase: 'collect',
        respinsLeft: 3,
        collectedWilds: 2,
        collectedMult: Math.max(2, offer.startMultiplier),
        wave: 0,
        lastReveal: 'Phase 1: Collect Wild cards & Multipliers (3 Respins reset on hit)!',
        pending: dmhPending,
      })
      return
    }

    const totalSpins = Math.max(10, offer.freeSpins)
    const startMult = mode === 'duel-at-dawn' ? Math.max(2, offer.startMultiplier) : Math.max(1, offer.startMultiplier)
    const nextPending: PendingSpin = {
      ...offer.pending,
      wantedMode: mode,
      featureTier: mode === 'duel-at-dawn' ? 'super' : 'standard',
      freeRemaining: totalSpins,
      freeTotal: totalSpins,
      fsLevel: 1,
      fsCollected: 0,
      globalMultiplier: startMult,
      stickyWildReels: mode === 'train-robbery' ? (offer.pending.stickyWildReels.length > 0 ? offer.pending.stickyWildReels : [2]) : [],
      peakMultiplier: Math.max(offer.pending.peakMultiplier, startMult),
    }
    pendingRef.current = nextPending
    setFreeSpins(totalSpins)
    setFreeSpinsTotal(totalSpins)
    setFreeSpinLevelProgress({
      level: 1,
      collected: 0,
      target: FS_LEVEL_TARGET,
      nextBonusMult: startMult + 1,
    })
    setGlobalMult(startMult)
    playSound('slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: mode === 'train-robbery' ? 'GREAT TRAIN ROBBERY' : 'DUEL AT DAWN',
        title: `${totalSpins} Free Spins Started`,
        subtitle:
          mode === 'train-robbery'
            ? 'Sticky Wild reels lock across the entire bonus!'
            : 'Elevated VS Duel shootouts up to 100× every spin!',
      },
      3200,
    )
    queue(startFreeSpin)
  }, [queue, showBanner, startFreeSpin])

  // Wanted Revelation: Step Dead Man's Hand Phase 1 Collect Respin -> Phase 2 Showdown
  const stepDeadMansHandCollect = useCallback(() => {
    setDeadMansHand((curr) => {
      if (!curr || curr.phase !== 'collect') return curr
      const nextWave = curr.wave + 1
      const hitRoll = nextInt(`wanted:dmh-hit:${sequenceRef.current}:${nextWave}`, 100)
      const landed = hitRoll < 48 && nextWave <= 6
      let addWilds = 0
      let addMult = 0
      if (landed) {
        addWilds = 1 + nextInt(`wanted:dmh-w:${sequenceRef.current}:${nextWave}`, 2)
        const multPool = [1, 1, 2, 2, 3, 5]
        addMult = multPool[nextInt(`wanted:dmh-m:${sequenceRef.current}:${nextWave}`, multPool.length)]
        playSound('slotHoldFill', { step: Math.min(10, nextWave) })
      } else {
        playSound('slotStop')
      }

      const nextWilds = Math.min(10, curr.collectedWilds + addWilds)
      const nextMult = Math.min(12, curr.collectedMult + addMult)
      const nextRespins = landed && nextWave < 6 ? 3 : curr.respinsLeft - 1

      if (nextRespins <= 0 || nextWave >= 6) {
        // Transition to Phase 2: 3 Showdown Spins applying ALL collected Wilds & total Multiplier!
        const wildReelCount = Math.min(3, Math.max(1, Math.ceil(nextWilds / 4)))
        const stickyCols = [1, 2, 3].slice(0, wildReelCount)
        const showdownPending: PendingSpin = {
          ...curr.pending,
          wantedMode: 'dead-mans-hand',
          featureTier: 'super',
          freeRemaining: 3,
          freeTotal: 3,
          fsLevel: 1,
          fsCollected: 0,
          globalMultiplier: nextMult,
          stickyWildReels: stickyCols,
          peakMultiplier: Math.max(curr.pending.peakMultiplier, nextMult),
        }
        pendingRef.current = showdownPending
        setFreeSpins(3)
        setFreeSpinsTotal(3)
        setFreeSpinLevelProgress({
          level: 1,
          collected: 0,
          target: FS_LEVEL_TARGET,
          nextBonusMult: nextMult + 1,
        })
        setGlobalMult(nextMult)
        playSound('slotDuelShot')
        showBanner(
          {
            kind: 'intro',
            badge: 'DEAD MAN’S HAND · PHASE 2 SHOWDOWN',
            title: `3 Showdown Spins · ${nextWilds} Wilds · ${nextMult}× Mult`,
            subtitle: `${stickyCols.length} Sticky Wild Reels locked for all 3 Showdown spins!`,
          },
          3600,
        )
        if (dmhTimerRef.current) clearTimeout(dmhTimerRef.current)
        dmhTimerRef.current = setTimeout(() => {
          setDeadMansHand(null)
          startFreeSpin()
        }, speedRef.current === 'instant' ? 140 : 760)
        return {
          ...curr,
          phase: 'showdown',
          respinsLeft: 0,
          collectedWilds: nextWilds,
          collectedMult: nextMult,
          wave: nextWave,
          lastReveal: `SHOWDOWN READY! ${nextWilds} Wilds + ${nextMult}× locked for 3 spins!`,
          pending: showdownPending,
        }
      }

      return {
        ...curr,
        respinsLeft: nextRespins,
        collectedWilds: nextWilds,
        collectedMult: nextMult,
        wave: nextWave,
        lastReveal: landed
          ? `Collected +${addWilds} Wilds & +${addMult}× Mult! Respins reset to 3.`
          : `Blank draw — ${nextRespins} collect respin${nextRespins === 1 ? '' : 's'} left.`,
      }
    })
  }, [showBanner, startFreeSpin])

  // Bars: Interactive 3D Neon Vegas Bonus Wheel Spin & Settlement
  const spinVegasBonusWheel = useCallback(() => {
    setVegasWheel((curr) => {
      if (!curr || curr.spinning || curr.landedIndex !== null) return curr
      const roll = nextFloat(`bars:neon-wheel:${sequenceRef.current++}`)
      const weights = curr.isSuper
        ? [8, 12, 20, 22, 18, 12, 6, 2]
        : [26, 24, 20, 14, 8, 5, 2.2, 0.8]
      const totalWeight = weights.reduce((a, b) => a + b, 0)
      let cursor = roll * totalWeight
      let targetIdx = 0
      for (let i = 0; i < weights.length; i += 1) {
        cursor -= weights[i]
        if (cursor <= 0) {
          targetIdx = i
          break
        }
      }

      const wedgeSpan = 360 / VEGAS_INTERACTIVE_WEDGES.length
      // Align chosen wedge center cleanly under top pointer (0 deg)
      const targetCenter = targetIdx * wedgeSpan + wedgeSpan / 2
      const finalRot = 360 * 6 + (360 - targetCenter)
      const durationMs = speedRef.current === 'instant' ? 350 : speedRef.current === 'turbo' ? 2200 : 4400
      const startTs = performance.now()
      let lastWedgeTick = -1

      playSound('slotStart')

      const animate = (now: number) => {
        const u = Math.min(1, (now - startTs) / durationMs)
        const eased = 1 - Math.pow(1 - u, 4)
        const deg = finalRot * eased
        const wedgeIdx = Math.floor(deg / wedgeSpan)
        if (wedgeIdx !== lastWedgeTick && u < 0.995) {
          lastWedgeTick = wedgeIdx
          playSound('upgraderTick', { rate: 0.85 + (1 - u) * 0.45, volumeScale: 0.55 })
          setVegasFlapKick(true)
          setTimeout(() => setVegasFlapKick(false), 65)
        }

        if (u < 1) {
          setVegasWheel((prev) => (prev ? { ...prev, rotationDeg: deg } : prev))
          vegasRafRef.current = requestAnimationFrame(animate)
        } else {
          const prize = VEGAS_INTERACTIVE_WEDGES[targetIdx]
          const roundMaxWinCap = Number((curr.stake * parseSlotMaxWin(template.maxWin)).toFixed(2))
          const priorRoundPayout = pendingRef.current?.roundPayout ?? 0
          const wheelCap = clampBonusPayout(priorRoundPayout, round2(curr.stake * prize.mult), roundMaxWinCap)
          const wonGc = wheelCap.effectivePayout
          playSound(prize.mult >= 100 ? 'slotJackpot' : 'slotWheelLand')
          creditReturn(wonGc, workspaceGame, {
            templateId: 'bars',
            vegasWheelBonus: true,
            multiplier: prize.mult,
            maxWinCapHit: wheelCap.hitCap,
          })
          bonusHuntStore.getState().recordSessionSpin({
            slotId: 'bars',
            slotTitle: template.title,
            stakeGc: curr.debit,
            winGc: wonGc,
          })
          recordHitReplayIfEligible(curr.stake, wonGc, curr.seed, `Vegas Wheel ${prize.label}`, lastEvaluation)
          setLastWin(wonGc)
          setWinPulseKey((k) => k + 1)
          setVegasWheel((prev) =>
            prev
              ? {
                  ...prev,
                  spinning: false,
                  rotationDeg: finalRot,
                  landedIndex: targetIdx,
                  wonGc,
                }
              : prev,
          )
        }
      }
      vegasRafRef.current = requestAnimationFrame(animate)

      return { ...curr, spinning: true }
    })
  }, [creditReturn, lastEvaluation, recordHitReplayIfEligible, template.title, workspaceGame])

  const closeVegasBonusWheel = useCallback(() => {
    if (vegasRafRef.current !== null) {
      cancelAnimationFrame(vegasRafRef.current)
      vegasRafRef.current = null
    }
    const finished = vegasWheel
    setVegasWheel(null)
    pendingRef.current = null
    setBusy(false)
    if (finished && finished.landedIndex !== null) {
      evaluateAutoContinuation(finished.stake, finished.debit, finished.wonGc, true)
    }
  }, [evaluateAutoContinuation, vegasWheel])

  // Launch Deterministic Slot Replay Playback
  const startReplayPlayback = useCallback((replay: RecordedReplay, speedOverride?: SlotSpinSpeed) => {
    if (!cabinetRef.current) return
    stopAutoSpin()
    setBigWin(null)
    clearBanner()
    setPreBonusOffer(null)
    setDeadMansHand(null)
    setVaultDoorPick(null)
    setVegasWheel(null)
    setFreeSpinLevelProgress(null)
    pendingRef.current = null
    holdSessionRef.current = null
    replayModeRef.current = true
    setActiveReplay(replay)
    setStake(replay.stakeGc)
    setLastWin(0)
    setBusy(true)
    const evalRes = buildDeterministicReplayEvaluation(replay, templateId)
    const chosenSpeed = speedOverride ?? replaySpeed
    cabinetRef.current.playReplay(evalRes, chosenSpeed)
  }, [clearBanner, replaySpeed, stopAutoSpin, templateId])

  const exitReplayMode = useCallback(() => {
    replayModeRef.current = false
    setActiveReplay(null)
    setBusy(false)
  }, [])

  // Auto-consume pendingReplay targeting this slot
  useEffect(() => {
    if (!pendingReplay) return
    if (pendingReplay.slotId !== template.id) return
    if (busy || freeSpins > 0 || preBonusOffer || deadMansHand || vaultDoorPick || vegasWheel) return
    if (!cabinetRef.current) return
    const consumed = bonusHuntStore.getState().consumePendingReplay()
    if (!consumed) return
    startReplayPlayback(consumed)
  }, [busy, deadMansHand, freeSpins, pendingReplay, preBonusOffer, startReplayPlayback, template.id, vaultDoorPick, vegasWheel])

  // Dust Rail: Launch Heist Train Car Selector bonus choice
  const launchDustRailCarBonus = useCallback((offer: PreBonusOffer, car: DustRailCarBonus) => {
    const carSpec = DUST_RAIL_CAR_OPTIONS.find((c) => c.id === car)
    const startMult = car === 'gold-car-mult' ? Math.max(2, offer.startMultiplier) : offer.startMultiplier
    const nextPending: PendingSpin = {
      ...offer.pending,
      selectedCarBonus: car,
      freeRemaining: offer.freeSpins,
      freeTotal: offer.freeSpins,
      fsLevel: 1,
      fsCollected: 0,
      globalMultiplier: startMult,
      stickyWildReels:
        car === 'safe-sticky'
          ? (offer.pending.stickyWildReels.length > 0 ? offer.pending.stickyWildReels : [2])
          : offer.pending.stickyWildReels,
      peakMultiplier: Math.max(offer.pending.peakMultiplier, startMult),
    }
    setPreBonusOffer(null)
    pendingRef.current = nextPending
    setFreeSpins(offer.freeSpins)
    setFreeSpinsTotal(offer.freeSpins)
    setFreeSpinLevelProgress({
      level: 1,
      collected: 0,
      target: FS_LEVEL_TARGET,
      nextBonusMult: startMult + 1,
    })
    setGlobalMult(startMult)
    playSound('slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: `DUST RAIL · ${carSpec?.badge ?? 'HEIST CAR'}`,
        title: `${carSpec?.label ?? 'Express Car'} · ${offer.freeSpins} Free Spins`,
        subtitle: carSpec?.summary ?? 'Heist Train Car modifier active across Free Spins!',
      },
      3200,
    )
    queue(startFreeSpin)
  }, [queue, showBanner, startFreeSpin])

  // Storm Banner: Launch Thunder Sync Column Lock bonus choice
  const launchStormColumnLock = useCallback((offer: PreBonusOffer, cols: [number, number]) => {
    const colLabel = `Reels ${cols[0] + 1}–${cols[1] + 1}`
    const nextPending: PendingSpin = {
      ...offer.pending,
      lockedSyncCols: cols,
      freeRemaining: offer.freeSpins,
      freeTotal: offer.freeSpins,
      fsLevel: 1,
      fsCollected: 0,
      globalMultiplier: offer.startMultiplier,
      peakMultiplier: Math.max(offer.pending.peakMultiplier, offer.startMultiplier),
    }
    setPreBonusOffer(null)
    pendingRef.current = nextPending
    setFreeSpins(offer.freeSpins)
    setFreeSpinsTotal(offer.freeSpins)
    setFreeSpinLevelProgress({
      level: 1,
      collected: 0,
      target: FS_LEVEL_TARGET,
      nextBonusMult: offer.startMultiplier + 1,
    })
    setGlobalMult(offer.startMultiplier)
    playSound('slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: 'STORM COLUMN LOCK',
        title: `${colLabel} Thunder-Synced · ${offer.freeSpins} Free Spins`,
        subtitle: `${colLabel} stay locked in unison for every Free Spin!`,
      },
      3200,
    )
    queue(startFreeSpin)
  }, [queue, showBanner, startFreeSpin])

  // Launch Free Spins from a Pre-Bonus Offer (optionally boosted by Mystery Chest)
  const launchPreBonusOffer = useCallback((
    offer: PreBonusOffer,
    chestBoost?: ChestReward,
  ) => {
    const totalSpins = offer.freeSpins + (chestBoost?.extraSpins ?? 0)
    const startMult = offer.startMultiplier + (chestBoost?.extraMult ?? 0)
    const nextPending: PendingSpin = {
      ...offer.pending,
      freeRemaining: totalSpins,
      freeTotal: totalSpins,
      fsLevel: 1,
      fsCollected: 0,
      globalMultiplier: startMult,
      peakMultiplier: Math.max(offer.pending.peakMultiplier, startMult),
    }
    setPreBonusOffer(null)
    pendingRef.current = nextPending
    setFreeSpins(totalSpins)
    setFreeSpinsTotal(totalSpins)
    setFreeSpinLevelProgress({
      level: 1,
      collected: 0,
      target: FS_LEVEL_TARGET,
      nextBonusMult: startMult + 1,
    })
    setGlobalMult(startMult)

    playSound(chestBoost?.major ? 'bigwin' : 'slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: chestBoost ? 'MYSTERY CHEST REVEAL!' : 'FREE SPINS ACTIVE',
        title: chestBoost ? `${chestBoost.label} · ${totalSpins} Free Spins` : `${totalSpins} Free Spins Started`,
        subtitle: offer.chosenBookLabel
          ? `Special Expanding Symbol: ${offer.chosenBookLabel} · ${startMult}× Mult`
          : `${template.mechanicBadge} · ${startMult}× Start Multiplier`,
      },
      3000,
    )
    queue(startFreeSpin)
  }, [queue, showBanner, startFreeSpin, template.mechanicBadge])

  // Bank a triggered bonus into the Multi-Slot Bonus Hunt queue
  const bankOfferToBonusHunt = useCallback((offer: PreBonusOffer) => {
    bonusHuntStore.getState().addQueuedBonus({
      slotId: template.id,
      slotTitle: template.title,
      stakeGc: offer.pending.stake,
      freeSpins: offer.freeSpins,
      globalMultiplier: offer.startMultiplier,
      triggerCostGc: offer.triggerCostGc,
    })
    bonusHuntStore.getState().recordSessionSpin({
      slotId: template.id,
      slotTitle: template.title,
      stakeGc: offer.pending.roundDebit,
      winGc: offer.pending.roundPayout,
    })
    playSound('chip')
    pushToast({
      id: `hunt-save-${Date.now()}`,
      title: 'Saved to Bonus Hunt',
      message: `${template.title} (${offer.freeSpins} FS @ ${formatCredits(offer.pending.stake)}) banked in your hunt queue.`,
      tone: 'success',
      createdAt: Date.now(),
    })
    setPreBonusOffer(null)
    setFreeSpins(0)
    setFreeSpinsTotal(0)
    setFreeSpinLevelProgress(null)
    setBookSpecialSymbolId(null)
    setGlobalMult(1)
    pendingRef.current = null
    setBusy(false)

    evaluateAutoContinuation(
      offer.pending.stake,
      offer.pending.roundDebit,
      offer.pending.roundPayout,
      true,
    )
  }, [evaluateAutoContinuation, pushToast, template.id, template.title])

  // Auto-launch a queued Bonus Hunt bonus when navigated/selected for opening
  useEffect(() => {
    if (!openingBonus || openingBonus.status !== 'opening') return
    if (openingBonus.slotId !== template.id) return
    if (busy || freeSpins > 0 || preBonusOffer || pendingRef.current || holdSessionRef.current) return
    if (!cabinetRef.current) return

    stopAutoSpin()
    setBigWin(null)
    clearBanner()

    let chosenBookId: string | undefined
    let chosenBookLabel = ''
    if (template.signatureMechanic === 'book-expand') {
      chosenBookId = chooseBookSpecialSymbol(template.id, `hunt-book-${openingBonus.id}`)
      chosenBookLabel = template.symbols.find((s) => s.id === chosenBookId)?.label ?? 'RELIC'
      setBookSpecialSymbolId(chosenBookId)
      playSound('slotBookFlip')
    }

    const startMult = Math.max(1, openingBonus.globalMultiplier)
    const huntPending: PendingSpin = {
      stake: openingBonus.stakeGc,
      roundDebit: 0,
      roundPayout: 0,
      freeRemaining: openingBonus.freeSpins,
      freeTotal: openingBonus.freeSpins,
      freeSpinsPlayed: 0,
      fsLevel: 1,
      fsCollected: 0,
      peakMultiplier: startMult,
      featureTrigger: false,
      bonusTriggeredInRound: true,
      globalMultiplier: startMult,
      stickyWildReels: [],
      bookSpecialSymbolId: chosenBookId,
      spots: {},
      globalOrbMult: 0,
      orbHistory: [],
      trailStep: 0,
      roamingWilds: [],
      huntBonusId: openingBonus.id,
      bestSpinEval: null,
    }

    setStake(openingBonus.stakeGc)
    pendingRef.current = huntPending
    setFreeSpins(openingBonus.freeSpins)
    setFreeSpinsTotal(openingBonus.freeSpins)
    setFreeSpinLevelProgress({
      level: 1,
      collected: 0,
      target: FS_LEVEL_TARGET,
      nextBonusMult: startMult + 1,
    })
    setGlobalMult(startMult)
    setBusy(true)
    playSound('slotBonusIntro')
    showBanner(
      {
        kind: 'intro',
        badge: 'BONUS HUNT OPENING',
        title: `${template.title} · ${openingBonus.freeSpins} Free Spins`,
        subtitle: chosenBookLabel
          ? `Special: ${chosenBookLabel} · Stake ${formatCredits(openingBonus.stakeGc)}`
          : `Stake ${formatCredits(openingBonus.stakeGc)} · ${startMult}× Start Multiplier`,
      },
      3000,
    )
    queue(startFreeSpin)
  }, [
    busy,
    clearBanner,
    freeSpins,
    openingBonus,
    preBonusOffer,
    queue,
    showBanner,
    startFreeSpin,
    stopAutoSpin,
    template.id,
    template.signatureMechanic,
    template.symbols,
    template.title,
  ])

  // Interactive Hold & Win 3-Respin Loop step executor (Vault Rush)
  const stepHoldAndWinRespin = useCallback(() => {
    const session = holdSessionRef.current
    if (!session) return
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }

    const nextIndex = session.respinIndex + 1
    const res = rollHoldAndWinRespin(
      templateId,
      session.pending.stake,
      session.state.lockedCoins,
      session.state.respinsLeft,
      `hw-${sequenceRef.current}-${nextIndex}`,
    )

    const roundMaxWinCap = Number((session.pending.stake * parseSlotMaxWin(template.maxWin)).toFixed(2))
    const rawBonusExtra = round2(Math.max(0, res.totalValue - session.initialCreditedValue))
    const capCheck = clampBonusPayout(session.pending.roundPayout, rawBonusExtra, roundMaxWinCap)
    const cappedTotalValue = Math.min(
      roundMaxWinCap,
      round2(session.initialCreditedValue + capCheck.effectivePayout),
    )
    const resFinished = res.finished || capCheck.hitCap

    const nextState: HoldAndWinState = {
      triggered: !resFinished,
      respinsLeft: resFinished ? 0 : res.respinsLeft,
      lockedCoins: res.lockedCoins,
      totalValue: cappedTotalValue,
    }
    session.state = nextState
    session.respinIndex = nextIndex
    setHoldAndWinLive({ ...nextState, triggered: true })

    if (res.newCoins.length > 0) {
      playSound('slotHoldFill', { step: Math.min(10, res.lockedCoins.length) })
    } else {
      playSound('slotStop')
    }
    if (res.jackpotDrop || capCheck.hitCap) {
      playSound('slotJackpot')
    }

    if (resFinished) {
      const bonusExtra = capCheck.effectivePayout
      if (bonusExtra > 0) {
        creditReturn(bonusExtra, workspaceGame, {
          templateId,
          holdAndWinFinal: true,
          lockedCoins: res.lockedCoins.length,
          jackpotTier: res.jackpotDrop?.tier,
          maxWinCapHit: capCheck.hitCap,
        })
      }
      const updatedTotal = capCheck.nextRoundPayout
      const finishedPending: PendingSpin = {
        ...session.pending,
        roundPayout: updatedTotal,
        freeRemaining: capCheck.hitCap ? 0 : session.pending.freeRemaining,
      }
      holdSessionRef.current = null
      setLastWin(round2(cappedTotalValue))
      setWinPulseKey((k) => k + 1)

      if (cappedTotalValue >= finishedPending.stake * 10 && cappedTotalValue < finishedPending.stake * 15) {
        const vaultMult = cappedTotalValue / Math.max(1, finishedPending.stake)
        playSound(res.jackpotDrop || capCheck.hitCap ? 'slotJackpot' : 'slotCoinShower')
        setBigWin({
          amount: round2(cappedTotalValue),
          multiplier: vaultMult,
          hitContext: capCheck.hitCap
            ? `MAX WIN CAP · ${template.maxWin}`
            : res.jackpotDrop
              ? `${res.jackpotDrop.tier.toUpperCase()} VAULT · ${vaultMult.toFixed(1)}×`
              : `${template.mechanicShortBadge} · ${vaultMult.toFixed(1)}×`,
          hitSubdetail: `${res.lockedCoins.length} Vault Coins Locked in ${nextIndex} Respins`,
          isBonusFinale: true,
        })
      } else if (cappedTotalValue >= finishedPending.stake * 15) {
        playSound(res.jackpotDrop || capCheck.hitCap ? 'slotJackpot' : 'slotCoinShower')
      }

      showBanner(
        {
          kind: 'recap',
          badge: capCheck.hitCap
            ? `MAX WIN REACHED (${template.maxWin})`
            : res.jackpotDrop
              ? `${res.jackpotDrop.tier.toUpperCase()} VAULT!`
              : 'HOLD & WIN RECAP',
          title: `${formatCredits(cappedTotalValue)} Vault Total`,
          subtitle: capCheck.hitCap
            ? `Maximum round cap (${template.maxWin}) reached — bonus complete!`
            : `${res.lockedCoins.length} Vault Coins Locked in ${nextIndex} Respins`,
          detail: bonusExtra > 0 ? `+${formatCredits(bonusExtra)} added from respins` : 'Vault collection complete',
        },
        4500,
      )

      holdTimerRef.current = setTimeout(() => {
        setHoldAndWinLive(null)
        finishOrContinue(finishedPending)
      }, speedRef.current === 'instant' ? 120 : speedRef.current === 'turbo' ? 380 : 720)
      return
    }

    const delay = speedRef.current === 'instant' ? 110 : speedRef.current === 'turbo' ? 360 : 780
    holdTimerRef.current = setTimeout(stepHoldAndWinRespin, delay)
  }, [creditReturn, finishOrContinue, showBanner, template.mechanicShortBadge, templateId, workspaceGame])

  // Vault Rush: Interactive Pick-a-Vault Steel Door before Respin 1
  const handlePickVaultDoor = useCallback((doorIdx: number) => {
    setVaultDoorPick((curr) => {
      if (!curr || curr.pickedDoor !== null) return curr
      const prizeRoll = nextInt(`vault:steel-door:${sequenceRef.current++}:${doorIdx}`, 3)
      const existing = [...curr.session.state.lockedCoins]
      const occupied = new Set(existing.map((c) => `${c.col}:${c.row}`))
      let openCol = 0
      let openRow = 0
      outer: for (let c = 0; c < template.reels; c += 1) {
        for (let r = 0; r < template.rows; r += 1) {
          if (!occupied.has(`${c}:${r}`)) {
            openCol = c
            openRow = r
            break outer
          }
        }
      }

      let revealedPrize: NonNullable<VaultDoorPickState['revealedPrize']>
      const nextCoins = existing.map((c) => ({ ...c }))
      if (prizeRoll === 0) {
        const sumVals = Math.max(10, nextCoins.reduce((s, c) => s + c.value, 0))
        nextCoins.push({ col: openCol, row: openRow, value: sumVals, modifier: 'collector' })
        revealedPrize = {
          label: `COLLECTOR (${sumVals}×)`,
          detail: 'Pre-locked Collector absorbs all starting vault coins!',
          modifier: 'collector',
          value: sumVals,
        }
      } else if (prizeRoll === 1) {
        for (const coin of nextCoins) {
          coin.value = Math.min(500, coin.value * 2)
        }
        nextCoins.push({ col: openCol, row: openRow, value: 10, modifier: 'doubler' })
        revealedPrize = {
          label: 'DOUBLER ×2',
          detail: 'All locked vault coins doubled + Doubler pre-locked!',
          modifier: 'doubler',
          value: 10,
        }
      } else {
        nextCoins.push({ col: openCol, row: openRow, value: 50, modifier: 'coin' })
        revealedPrize = {
          label: '50× GOLD COIN',
          detail: '50× Bullion Coin pre-locked onto the vault grid!',
          modifier: 'coin',
          value: 50,
        }
      }

      const nextTotalValue = round2(nextCoins.reduce((s, c) => s + c.value * curr.session.pending.stake, 0))
      const updatedState: HoldAndWinState = {
        ...curr.session.state,
        lockedCoins: nextCoins,
        totalValue: nextTotalValue,
      }
      const updatedSession: HoldSession = {
        ...curr.session,
        state: updatedState,
      }
      holdSessionRef.current = updatedSession
      setHoldAndWinLive({ ...updatedState, triggered: true })
      playSound('slotJackpot')

      if (vaultPickTimerRef.current) clearTimeout(vaultPickTimerRef.current)
      vaultPickTimerRef.current = setTimeout(() => {
        setVaultDoorPick(null)
        stepHoldAndWinRespin()
      }, speedRef.current === 'instant' ? 180 : 980)

      return {
        pickedDoor: doorIdx,
        revealedPrize,
        session: updatedSession,
      }
    })
  }, [stepHoldAndWinRespin, template.reels, template.rows])

  const handleSpinComplete = useCallback((evaluation: SlotEvaluation) => {
    // Deterministic Replay Mode: NEVER deduct or credit GC, never pollute session stats or re-record!
    if (replayModeRef.current) {
      setLastEvaluation(evaluation)
      setLastWin(round2(evaluation.totalPayout))
      setWinPulseKey((k) => k + 1)
      setBusy(false)
      return
    }

    const pending = pendingRef.current
    if (!pending) return
    const freeSpin = pending.freeRemaining > 0
    const rawPayout = round2(evaluation.totalPayout)
    const roundMaxWinCap = Number((pending.stake * parseSlotMaxWin(template.maxWin)).toFixed(2))
    const capCheck = clampBonusPayout(pending.roundPayout, rawPayout, roundMaxWinCap)
    const payout = capCheck.effectivePayout
    const updatedPayout = capCheck.nextRoundPayout
    const hitMaxWinCap = capCheck.hitCap
    const clampedEval: SlotEvaluation =
      payout !== rawPayout ? { ...evaluation, totalPayout: payout } : evaluation

    creditReturn(payout, workspaceGame, {
      templateId,
      multiplier: evaluation.effectiveMultiplier,
      freeSpin,
      featureTrigger: pending.featureTrigger,
      scatterCount: evaluation.scatterCount,
      maxWinCapHit: hitMaxWinCap,
    })
    addResult(clampedEval, freeSpin ? 0 : pending.stake, freeSpin)

    const spinMult = pending.stake > 0 ? round2(payout / pending.stake) : evaluation.effectiveMultiplier
    if (spinMult >= 10) {
      bountyStore.getState().recordBountyProgress(template.id, { multiplier: spinMult })
    }

    // Update live signature mechanic HUD states
    if (evaluation.multiplierSpots) setActiveSpots(evaluation.multiplierSpots)
    if (evaluation.collectorTrail) setCollectorTrailStep(evaluation.collectorTrail.trailStep)
    if (evaluation.globalOrbMultiplier !== undefined) setGlobalOrbMult(evaluation.globalOrbMultiplier)
    if (evaluation.roamingWilds) setRoamingWilds(evaluation.roamingWilds)

    const landedOrbs = (evaluation.multiplierOrbs ?? []).map((o) => o.value)
    const nextOrbHistory = landedOrbs.length > 0 ? [...pending.orbHistory, ...landedOrbs].slice(-18) : pending.orbHistory
    if (landedOrbs.length > 0) setOrbHistory(nextOrbHistory)

    const nextSpots = evaluation.multiplierSpots ?? pending.spots
    const nextOrbMult = evaluation.globalOrbMultiplier ?? pending.globalOrbMult
    const nextTrail = evaluation.collectorTrail?.trailStep ?? pending.trailStep
    const nextRoaming = evaluation.roamingWilds ?? pending.roamingWilds
    const nextPeak = Math.max(pending.peakMultiplier, evaluation.effectiveMultiplier)
    const nextBestEval =
      !pending.bestSpinEval || evaluation.totalPayout >= pending.bestSpinEval.totalPayout
        ? evaluation
        : pending.bestSpinEval

    const newlyAwarded =
      evaluation.freeSpinsAwarded +
      (pending.featureTrigger && !freeSpin && evaluation.freeSpinsAwarded === 0 ? template.freeSpinCount : 0)
    const triggeredBonus =
      newlyAwarded > 0 || Boolean(evaluation.bonusTriggered) || Boolean(evaluation.holdAndWin?.triggered)

    // Track dry-spin streak (pity/variance lift) & consecutive winning spin streak
    if (!freeSpin) {
      if (payout <= 0 && !triggeredBonus) {
        drySpinStreakRef.current += 1
      } else {
        drySpinStreakRef.current = 0
      }
    } else {
      drySpinStreakRef.current = 0
    }
    if (payout > 0) {
      setWinStreak((s) => s + 1)
    } else if (!triggeredBonus) {
      setWinStreak(0)
    }

    // Iron Fist KO Combo Round tracker (R1 -> R2 -> R3 on consecutive wins, resets on loss)
    if (templateId === 'iron-fist') {
      if (payout > 0) {
        const nextKo = Math.min(3, koComboRoundRef.current + 1)
        koComboRoundRef.current = nextKo
        setKoComboRound(nextKo)
      } else if (!triggeredBonus) {
        koComboRoundRef.current = 1
        setKoComboRound(1)
      }
    }

    // Surface non-blocking Unique Twist event badge whenever a unique twist triggers
    if (evaluation.uniqueEvent) {
      if (uniqueEventTimerRef.current) clearTimeout(uniqueEventTimerRef.current)
      setActiveUniqueEvent(evaluation.uniqueEvent)
      uniqueEventTimerRef.current = setTimeout(() => {
        setActiveUniqueEvent(null)
        uniqueEventTimerRef.current = null
      }, 3600)
    }

    // Flagship Stage 3: Bars Interactive 3D Neon Vegas Bonus Wheel when triggered
    if (
      !freeSpin &&
      template.id === 'bars' &&
      (pending.featureTrigger || evaluation.freeSpinsAwarded > 0 || evaluation.bonusTriggered)
    ) {
      if (autoActiveRef.current && autoConfigRef.current.stopOnBonus) {
        stopAutoSpin('Vegas Bonus Wheel triggered!')
      }
      playSound('slotBonusIntro')
      setVegasWheel({
        stake: pending.stake,
        debit: pending.roundDebit,
        isSuper: pending.featureTier === 'super',
        spinning: false,
        rotationDeg: 0,
        landedIndex: null,
        wonGc: 0,
        seed: evaluation.fairness.digest || `bars-wheel-${Date.now().toString(36)}`,
      })
      return
    }

    // Flagship Stage 2: Vault Rush Pick-a-Vault Steel Door BEFORE Hold & Win Respin 1!
    if (!freeSpin && template.signatureMechanic === 'hold-and-win' && evaluation.holdAndWin?.triggered) {
      if (autoActiveRef.current && autoConfigRef.current.stopOnBonus) {
        stopAutoSpin('Hold & Win Vault Bonus triggered!')
      }
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        peakMultiplier: nextPeak,
        freeRemaining: newlyAwarded,
        freeTotal: newlyAwarded,
        featureTrigger: false,
        bonusTriggeredInRound: true,
        spots: nextSpots,
        globalOrbMult: nextOrbMult,
        orbHistory: nextOrbHistory,
        trailStep: nextTrail,
        roamingWilds: nextRoaming,
        bestSpinEval: nextBestEval,
      }
      pendingRef.current = nextPending
      const nextSession: HoldSession = {
        state: { ...evaluation.holdAndWin },
        initialCreditedValue: evaluation.holdAndWin.totalValue,
        respinIndex: 0,
        pending: nextPending,
      }
      holdSessionRef.current = nextSession
      setHoldAndWinLive({ ...evaluation.holdAndWin })
      playSound('slotBonusIntro')

      if (template.id === 'vault-rush' && speedRef.current !== 'instant') {
        setVaultDoorPick({
          pickedDoor: null,
          revealedPrize: null,
          session: nextSession,
        })
        return
      }

      showBanner(
        {
          kind: 'intro',
          badge: 'HOLD & WIN TRIGGERED',
          title: `${evaluation.holdAndWin.lockedCoins.length} Vault Coins Locked!`,
          subtitle: '3 Respins · Any new coin resets respins back to 3',
          detail: 'Click Respin Vault or watch auto-respin cadence.',
        },
        3200,
      )
      const firstDelay = speedRef.current === 'instant' ? 120 : speedRef.current === 'turbo' ? 420 : 880
      holdTimerRef.current = setTimeout(stepHoldAndWinRespin, firstDelay)
      return
    }

    if (freeSpin) {
      const spinCollected = countWildsAndScatters(
        evaluation.grid,
        template,
        evaluation.reelHeights,
        pending.stickyWildReels,
        evaluation.expandedWildReels,
      )
      let nextFsLevel = Math.min(FS_LEVEL_MAX, Math.max(1, pending.fsLevel))
      let nextFsCollected = Math.max(0, pending.fsCollected) + spinCollected
      let levelUpTriggered = false
      let levelUpExtraSpins = 0
      let levelUpMultBonus = 0

      if (nextFsLevel < FS_LEVEL_MAX && nextFsCollected >= FS_LEVEL_TARGET) {
        nextFsLevel = Math.min(FS_LEVEL_MAX, nextFsLevel + 1)
        nextFsCollected = nextFsLevel >= FS_LEVEL_MAX ? FS_LEVEL_TARGET : nextFsCollected % FS_LEVEL_TARGET
        levelUpTriggered = true
        levelUpExtraSpins = FS_LEVEL_EXTRA_SPINS
        levelUpMultBonus = 1
      } else if (nextFsLevel >= FS_LEVEL_MAX) {
        nextFsCollected = FS_LEVEL_TARGET
      }

      const multCap = pending.wantedMode === 'dead-mans-hand' ? 12 : SLOT_FS_GLOBAL_MULT_CAP
      const bigWinMultStep = payout >= pending.stake * SLOT_FS_MULT_STEP_MIN_RATIO ? 1 : 0
      const nextMult = Math.min(multCap, pending.globalMultiplier + bigWinMultStep + levelUpMultBonus)
      const stickyAllowed = allowsStickyWildBonusMode(pending.wantedMode, pending.selectedCarBonus)
      const stickyCap = stickyWildReelCap(pending.featureTier, pending.wantedMode)
      const nextSticky = stickyAllowed
        ? Array.from(new Set([...pending.stickyWildReels, ...evaluation.expandedWildReels])).slice(0, stickyCap)
        : []
      const totalExtraSpins = evaluation.freeSpinsAwarded + levelUpExtraSpins
      const remaining = hitMaxWinCap ? 0 : pending.freeRemaining - 1 + totalExtraSpins
      const nextTotal = pending.freeTotal + (hitMaxWinCap ? 0 : totalExtraSpins)
      const nextPeakWithLevel = Math.max(nextPeak, nextMult)
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        freeRemaining: remaining,
        freeTotal: nextTotal,
        freeSpinsPlayed: pending.freeSpinsPlayed + 1,
        fsLevel: nextFsLevel,
        fsCollected: nextFsCollected,
        peakMultiplier: nextPeakWithLevel,
        globalMultiplier: nextMult,
        stickyWildReels: nextSticky,
        spots: nextSpots,
        globalOrbMult: nextOrbMult,
        orbHistory: nextOrbHistory,
        trailStep: nextTrail,
        roamingWilds: nextRoaming,
        bestSpinEval: nextBestEval,
      }
      pendingRef.current = nextPending
      setFreeSpins(remaining)
      setFreeSpinsTotal(nextTotal)
      setGlobalMult(nextMult)
      setFreeSpinLevelProgress({
        level: nextFsLevel,
        collected: nextFsCollected,
        target: FS_LEVEL_TARGET,
        nextBonusMult: Math.min(multCap, nextMult + 1),
      })
      if (hitMaxWinCap) {
        playSound('slotJackpot')
        showBanner(
          {
            kind: 'recap',
            badge: `MAX WIN CAP REACHED · ${template.maxWin}`,
            title: `${formatCredits(updatedPayout)} MAX WIN!`,
            subtitle: `Maximum payout (${template.maxWin}) achieved — remaining Free Spins concluded.`,
          },
          4800,
        )
        finishOrContinue({ ...nextPending, freeRemaining: 0 })
        return
      }
      if (levelUpTriggered) {
        playSound('slotBonusIntro')
        showBanner(
          {
            kind: 'intro',
            badge: evaluation.freeSpinsAwarded > 0 ? 'LEVEL UP + RETRIGGER!' : 'FREE SPINS LEVEL UP!',
            title: `LEVEL UP! LVL ${nextFsLevel} · +${FS_LEVEL_EXTRA_SPINS} FREE SPINS · ${nextMult}× MULT`,
            subtitle:
              evaluation.freeSpinsAwarded > 0
                ? `+${evaluation.freeSpinsAwarded} scatter retrigger · ${remaining} Free Spins remaining`
                : `${remaining} Free Spins remaining · ${
                    nextFsLevel >= FS_LEVEL_MAX
                      ? 'MAX LEVEL REACHED'
                      : `Collect ${FS_LEVEL_TARGET} Wild/Scatter for LVL ${nextFsLevel + 1}`
                  }`,
          },
          2800,
        )
      } else if (evaluation.freeSpinsAwarded > 0) {
        playSound('slotBonusIntro')
        showBanner(
          {
            kind: 'intro',
            badge: 'RETRIGGER!',
            title: `+${evaluation.freeSpinsAwarded} Extra Free Spins`,
            subtitle: `${remaining} Free Spins remaining · ${nextMult}× multiplier`,
          },
          2400,
        )
      }
      if (remaining > 0) queue(startFreeSpin)
      else finishOrContinue({ ...nextPending, freeRemaining: 0 })
      return
    }

    if (hitMaxWinCap) {
      playSound('slotJackpot')
      showBanner(
        {
          kind: 'recap',
          badge: `MAX WIN CAP REACHED · ${template.maxWin}`,
          title: `${formatCredits(updatedPayout)} MAX WIN!`,
          subtitle: `Maximum round payout (${template.maxWin}) reached on base spin.`,
        },
        4800,
      )
      finishOrContinue({
        ...pending,
        roundPayout: updatedPayout,
        freeRemaining: 0,
        peakMultiplier: nextPeak,
        orbHistory: nextOrbHistory,
        bestSpinEval: nextBestEval,
      })
      return
    }

    if (newlyAwarded > 0) {
      let chosenBookId = pending.bookSpecialSymbolId
      let chosenBookLabel = ''
      if (template.signatureMechanic === 'book-expand') {
        chosenBookId = chooseBookSpecialSymbol(template.id, `fs-book-${sequenceRef.current}`)
        chosenBookLabel = template.symbols.find((s) => s.id === chosenBookId)?.label ?? 'RELIC'
        setBookSpecialSymbolId(chosenBookId)
        playSound('slotBookFlip')
      }
      playSound('slotBonusIntro')

      const startMult = Math.max(1, pending.globalMultiplier)
      const initialStickyAllowed = allowsStickyWildBonusMode(pending.wantedMode, pending.selectedCarBonus)
      const initialStickyCap = stickyWildReelCap(pending.featureTier, pending.wantedMode)
      const nextPending: PendingSpin = {
        ...pending,
        roundPayout: updatedPayout,
        freeRemaining: newlyAwarded,
        freeTotal: newlyAwarded,
        freeSpinsPlayed: 0,
        fsLevel: 1,
        fsCollected: 0,
        peakMultiplier: Math.max(nextPeak, startMult),
        featureTrigger: false,
        bonusTriggeredInRound: true,
        globalMultiplier: startMult,
        stickyWildReels: initialStickyAllowed
          ? evaluation.expandedWildReels.slice(0, initialStickyCap)
          : [],
        bookSpecialSymbolId: chosenBookId,
        spots: nextSpots,
        globalOrbMult: nextOrbMult,
        orbHistory: nextOrbHistory,
        trailStep: nextTrail,
        roamingWilds: nextRoaming,
        bestSpinEval: nextBestEval,
      }

      const offer: PreBonusOffer = {
        pending: nextPending,
        freeSpins: newlyAwarded,
        startMultiplier: startMult,
        chosenBookLabel: chosenBookLabel || undefined,
        triggerCostGc: pending.roundDebit,
      }

      // If Wanted Revelation Feature Buy explicitly chose a mode, launch it directly!
      if (template.id === 'wanted-revelation' && pending.wantedMode) {
        launchWantedBonusMode(offer, pending.wantedMode)
        return
      }

      const isCollectMode = bonusHuntStore.getState().collectMode
      if (autoActiveRef.current) {
        if (autoConfigRef.current.stopOnBonus) {
          stopAutoSpin('Free Spins bonus triggered!')
          pendingRef.current = nextPending
          setPreBonusOffer(offer)
          return
        }
        if (isCollectMode) {
          bankOfferToBonusHunt(offer)
          return
        }
        launchPreBonusOffer(offer)
        return
      }

      // Present non-blocking Pre-Bonus card (Wanted 3-Mode Selector OR Start / 1-of-3 Chests / Save to Bonus Hunt)
      pendingRef.current = nextPending
      setPreBonusOffer(offer)
      return
    }

    finishOrContinue({
      ...pending,
      roundPayout: updatedPayout,
      peakMultiplier: nextPeak,
      orbHistory: nextOrbHistory,
      bestSpinEval: nextBestEval,
    })
  }, [
    addResult,
    bankOfferToBonusHunt,
    creditReturn,
    finishOrContinue,
    launchPreBonusOffer,
    launchWantedBonusMode,
    queue,
    showBanner,
    startFreeSpin,
    stepHoldAndWinRespin,
    stopAutoSpin,
    template,
    templateId,
    workspaceGame,
  ])

  const startPaidSpin = useCallback((
    betStake: number,
    options?: {
      tier?: FeatureBuyTier
      wantedMode?: WantedBonusMode
      customCostMultiplier?: number
    },
  ): boolean => {
    if (!autoActiveRef.current) setBigWin(null)
    clearBanner()
    setFeatureBuyOpen(false)
    setPaytableOpen(false)

    if (
      busy ||
      pendingRef.current ||
      holdSessionRef.current ||
      preBonusOffer ||
      deadMansHand ||
      vaultDoorPick ||
      vegasWheel ||
      activeReplay ||
      !cabinetRef.current
    ) {
      return false
    }

    const tier = options?.tier
    const boostTier = template.featureBuyTiers.find((t) => t.id === 'boost')
    const effectiveMult =
      options?.customCostMultiplier ?? (tier ? tier.costMultiplier : ante ? (boostTier?.costMultiplier ?? 1.5) : 1)
    const baseStake = round2(Math.max(0.5, betStake))
    const debit = round2(baseStake * effectiveMult)

    if (!placeStake(debit, workspaceGame)) {
      playSound('lose')
      pushToast({
        id: `slot-bal-${Date.now()}`,
        title: 'Insufficient Virtual GC',
        message: 'Lower your stake or refill Virtual GC from the wallet.',
        tone: 'warning',
        createdAt: Date.now(),
      })
      return false
    }

    playSound('chip')
    const isFeatureEntry = Boolean(
      options?.wantedMode || (tier && (tier.id === 'standard' || tier.id === 'super')),
    )
    const activeTierId: FeatureBuyTier['id'] | undefined =
      options?.wantedMode === 'dead-mans-hand' || options?.wantedMode === 'duel-at-dawn'
        ? 'super'
        : options?.wantedMode === 'train-robbery'
          ? 'standard'
          : tier?.id ?? (ante ? 'boost' : undefined)
    const startMult = tier?.startMultiplier ?? (options?.wantedMode === 'dead-mans-hand' ? 2 : 1)

    setHoldAndWinLive(null)
    setBookSpecialSymbolId(null)
    setActiveSpots(null)
    setCollectorTrailStep(0)
    setGlobalOrbMult(0)
    setOrbHistory([])
    setRoamingWilds(null)
    setFreeSpinLevelProgress(null)

    pendingRef.current = {
      stake: baseStake,
      roundDebit: debit,
      roundPayout: 0,
      freeRemaining: 0,
      freeTotal: 0,
      freeSpinsPlayed: 0,
      fsLevel: 1,
      fsCollected: 0,
      peakMultiplier: startMult,
      featureTier: activeTierId,
      featureTrigger: isFeatureEntry,
      bonusTriggeredInRound: false,
      globalMultiplier: startMult,
      stickyWildReels: [],
      spots: {},
      globalOrbMult: 0,
      orbHistory: [],
      trailStep: 0,
      roamingWilds: [],
      wantedMode: options?.wantedMode,
      bestSpinEval: null,
    }
    setStake(baseStake)
    setGlobalMult(startMult)
    setBusy(true)
    queue(() => {
      const spinOptions: SpinSlotOptions & {
        drySpinStreak?: number
        realmMode?: 'olympus' | 'hades'
      } = {
        featureTier: activeTierId,
        guaranteedScatters: options?.wantedMode ? (options.wantedMode === 'dead-mans-hand' ? 4 : 3) : (tier?.guaranteedScatters ?? 0),
        persistentMultiplier: startMult,
        drySpinStreak: drySpinStreakRef.current,
        koComboRound: templateId === 'iron-fist' ? koComboRoundRef.current : undefined,
        realmMode: supportsRealmToggle ? realmModeRef.current : undefined,
      }
      cabinetRef.current?.spin(speedRef.current, spinOptions)
    })
    return true
  }, [activeReplay, ante, busy, clearBanner, deadMansHand, placeStake, preBonusOffer, pushToast, queue, supportsRealmToggle, template.featureBuyTiers, templateId, vaultDoorPick, vegasWheel, workspaceGame])

  useEffect(() => {
    startPaidSpinRef.current = startPaidSpin
  }, [startPaidSpin])

  const handlePrimarySpin = useCallback(() => {
    setBigWin(null)
    if (activeReplay) {
      if (busy) {
        cabinetRef.current?.slamStop()
      } else {
        startReplayPlayback(activeReplay)
      }
      return
    }
    if (vegasWheel) {
      if (!vegasWheel.spinning && vegasWheel.landedIndex === null) {
        spinVegasBonusWheel()
      } else if (vegasWheel.landedIndex !== null) {
        closeVegasBonusWheel()
      }
      return
    }
    if (vaultDoorPick) {
      if (vaultDoorPick.pickedDoor === null) handlePickVaultDoor(0)
      return
    }
    if (deadMansHand) {
      if (deadMansHand.phase === 'collect') stepDeadMansHandCollect()
      return
    }
    if (preBonusOffer) {
      if (template.id === 'wanted-revelation') {
        launchWantedBonusMode(preBonusOffer, 'duel-at-dawn')
      } else if (template.id === 'dust-rail') {
        launchDustRailCarBonus(preBonusOffer, 'engine-wilds')
      } else if (template.id === 'storm-banner') {
        launchStormColumnLock(preBonusOffer, [0, 1])
      } else {
        launchPreBonusOffer(preBonusOffer)
      }
      return
    }
    if (holdSessionRef.current) {
      stepHoldAndWinRespin()
      return
    }
    if (busy || pendingRef.current) {
      cabinetRef.current?.slamStop()
      return
    }
    startPaidSpin(stake)
  }, [
    activeReplay,
    busy,
    closeVegasBonusWheel,
    deadMansHand,
    freeSpins,
    handlePickVaultDoor,
    launchDustRailCarBonus,
    launchPreBonusOffer,
    launchStormColumnLock,
    launchWantedBonusMode,
    preBonusOffer,
    spinVegasBonusWheel,
    stake,
    startPaidSpin,
    startReplayPlayback,
    stepDeadMansHandCollect,
    stepHoldAndWinRespin,
    template.id,
    vaultDoorPick,
    vegasWheel,
  ])

  const handleStartAuto = useCallback((cfg: AutoSpinConfig) => {
    if (busy || freeSpins > 0 || preBonusOffer || deadMansHand || vaultDoorPick || vegasWheel || activeReplay) return
    setAutoConfig(cfg)
    autoConfigRef.current = cfg
    autoActiveRef.current = true
    autoNetRef.current = 0
    const initialCount = cfg.count === 'infinite' ? null : cfg.count
    autoRemainingRef.current = initialCount
    setAutoActive(true)
    setAutoRemaining(initialCount)
    const ok = startPaidSpin(stake)
    if (!ok) stopAutoSpin('Insufficient Virtual GC balance.')
  }, [activeReplay, busy, deadMansHand, freeSpins, preBonusOffer, stake, startPaidSpin, stopAutoSpin, vaultDoorPick, vegasWheel])

  const handleBuyTier = useCallback((tier: FeatureBuyTier) => {
    stopAutoSpin()
    if (tier.id === 'boost') {
      setAnte(true)
      setFeatureBuyOpen(false)
      startPaidSpin(stake, { tier })
      return
    }
    startPaidSpin(stake, { tier })
  }, [stake, startPaidSpin, stopAutoSpin])

  const handleBuyWantedMode = useCallback((mode: WantedBonusMode, costMultiplier: number) => {
    stopAutoSpin()
    startPaidSpin(stake, { wantedMode: mode, customCostMultiplier: costMultiplier })
  }, [stake, startPaidSpin, stopAutoSpin])

  // Spacebar: spin when idle, interact with flagship bonus stages, or slam-stop mid-spin/celebration
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
        return
      }
      const target = event.target as HTMLElement | null
      if (target) {
        const tag = target.tagName
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          tag === 'BUTTON' ||
          target.isContentEditable
        ) {
          return
        }
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      if (document.querySelector('[data-bigwin-mode="center-modal"]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!autoActiveRef.current && freeSpins <= 0) setBigWin(null)
      if (vegasWheel) {
        if (!vegasWheel.spinning && vegasWheel.landedIndex === null) {
          spinVegasBonusWheel()
        } else if (vegasWheel.landedIndex !== null) {
          closeVegasBonusWheel()
        }
      } else if (vaultDoorPick) {
        if (vaultDoorPick.pickedDoor === null) handlePickVaultDoor(0)
      } else if (deadMansHand) {
        if (deadMansHand.phase === 'collect') stepDeadMansHandCollect()
      } else if (preBonusOffer) {
        if (template.id === 'wanted-revelation') {
          launchWantedBonusMode(preBonusOffer, 'duel-at-dawn')
        } else if (template.id === 'dust-rail') {
          launchDustRailCarBonus(preBonusOffer, 'engine-wilds')
        } else if (template.id === 'storm-banner') {
          launchStormColumnLock(preBonusOffer, [0, 1])
        } else {
          launchPreBonusOffer(preBonusOffer)
        }
      } else if (holdSessionRef.current) {
        stepHoldAndWinRespin()
      } else if (busy || pendingRef.current) {
        cabinetRef.current?.slamStop()
      } else if (activeReplay) {
        startReplayPlayback(activeReplay)
      } else if (!autoActiveRef.current) {
        // Also let Spacebar dismiss Beat 4 celebration overlay if active while idle
        cabinetRef.current?.slamStop()
        startPaidSpin(stake)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    activeReplay,
    busy,
    closeVegasBonusWheel,
    deadMansHand,
    freeSpins,
    handlePickVaultDoor,
    launchDustRailCarBonus,
    launchPreBonusOffer,
    launchStormColumnLock,
    launchWantedBonusMode,
    preBonusOffer,
    spinVegasBonusWheel,
    stake,
    startPaidSpin,
    startReplayPlayback,
    stepDeadMansHandCollect,
    stepHoldAndWinRespin,
    template.id,
    vaultDoorPick,
    vegasWheel,
  ])

  const handleJumpToSlot = useCallback((nextId: SlotTemplateId) => {
    if (nextId === 'tome-of-life') {
      navigate('/tome-of-life')
      return
    }
    if (standalone) {
      navigate(slotRouteForId(nextId))
      return
    }
    setTemplateId(nextId)
    resetTemplateSession()
  }, [navigate, resetTemplateSession, standalone])

  const speedLabel = speed === 'normal' ? 'Normal' : speed === 'turbo' ? 'Turbo' : 'Instant'
  const boostTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'boost'),
    [template.featureBuyTiers],
  )
  const standardTier = useMemo(
    () => template.featureBuyTiers.find((t) => t.id === 'standard') ?? template.featureBuyTiers[1],
    [template.featureBuyTiers],
  )
  const quickBuyPreviewDebit = round2(stake * (standardTier?.costMultiplier ?? 75))

  const telemetryCards = useMemo(() => {
    const cards: Array<[string, string]> = []
    if (template.signatureMechanic === 'hold-and-win') {
      cards.push([
        'Vault Coins',
        holdAndWinLive
          ? `${holdAndWinLive.lockedCoins.length} locked · ${holdAndWinLive.respinsLeft}/3 RS`
          : lastEvaluation?.holdAndWin?.lockedCoins.length
            ? `${lastEvaluation.holdAndWin.lockedCoins.length} coin${lastEvaluation.holdAndWin.lockedCoins.length === 1 ? '' : 's'}`
            : '3+ Locks Vault',
      ])
    } else if (template.signatureMechanic === 'collector-trail') {
      cards.push(['Fisherman Trail', `${collectorTrailStep}/12 · ${lastEvaluation?.collectorTrail?.stageMultiplier ?? 1}×`])
    } else if (template.signatureMechanic === 'multiplier-spots') {
      const spotVals = Object.values(activeSpots ?? lastEvaluation?.multiplierSpots ?? {})
      const maxSpot = spotVals.length > 0 ? Math.max(...spotVals) : 0
      cards.push(['Active Spots', maxSpot > 0 ? `${spotVals.length} · Peak ${maxSpot}×` : 'Up to 128×'])
    } else if (template.signatureMechanic === 'orb-accumulator') {
      cards.push(['Orb Accumulator', globalOrbMult > 0 ? `${globalOrbMult}× Global` : '2×–500× Orbs'])
    } else if (template.signatureMechanic === 'charge-meter') {
      const cm = lastEvaluation?.chargeMeter
      cards.push(['Charge Meter', cm ? `${cm.charge}/${cm.maxCharge} · Stage ${cm.stage}` : '0/20 · 4 Stages'])
    } else if (template.signatureMechanic === 'book-expand') {
      const symLabel = bookSpecialSymbolId
        ? template.symbols.find((s) => s.id === bookSpecialSymbolId)?.label ?? 'SPECIAL'
        : 'Awaiting Bonus'
      cards.push(['Book Special', symLabel])
    } else if (template.mechanicFamily === 'megaways') {
      cards.push(['Ways to Win', lastEvaluation ? `${lastEvaluation.waysToWin.toLocaleString()} ways` : 'Up to 117,649'])
    } else if (template.mechanicFamily === 'expanding-wilds') {
      const duelSum = lastEvaluation?.duelMultipliers.reduce((s, d) => s + d.value, 0) ?? 0
      cards.push([
        'Wild / Duel Boost',
        lastEvaluation && lastEvaluation.expandedWildReels.length > 0
          ? `${lastEvaluation.expandedWildReels.length} reel${lastEvaluation.expandedWildReels.length === 1 ? '' : 's'} · ${duelSum}×`
          : `Up to ${template.duelMaxMultiplier ?? 25}×`,
      ])
    } else {
      cards.push(['Signature', template.mechanicBadge])
    }

    cards.push(['Multiplier', lastEvaluation ? formatMultiplier(lastEvaluation.effectiveMultiplier) : `${globalMult}×`])
    cards.push(['Last Return', lastEvaluation ? formatCredits(lastEvaluation.totalPayout) : '0.00 GC'])
    cards.push([
      'Status',
      holdAndWinLive
        ? `Hold & Win (${holdAndWinLive.respinsLeft}/3)`
        : freeSpins > 0
          ? `Free Spins (${freeSpins})`
          : busy
            ? `Spinning · ${speedLabel}`
            : `Ready · ${speedLabel}`,
    ])
    return cards
  }, [
    activeSpots,
    bookSpecialSymbolId,
    busy,
    collectorTrailStep,
    freeSpins,
    globalMult,
    globalOrbMult,
    holdAndWinLive,
    lastEvaluation,
    speedLabel,
    template,
  ])

  const sigHighlights = useMemo(
    () => mechanicHighlights(template.signatureMechanic),
    [template.signatureMechanic],
  )

  const replayBlocked =
    busy ||
    freeSpins > 0 ||
    Boolean(holdAndWinLive) ||
    Boolean(preBonusOffer) ||
    Boolean(deadMansHand) ||
    Boolean(vaultDoorPick) ||
    Boolean(vegasWheel)

  const replayableWinBadges = useMemo(
    () =>
      recentReplayIds
        .map((id) => replayByResultId[id])
        .filter((rec): rec is RecordedReplay => Boolean(rec && rec.totalMult >= 15)),
    [recentReplayIds, replayByResultId],
  )

  return (
    <div className="min-h-screen overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <main className="mx-auto max-w-[1440px] px-2.5 py-1.5 sm:px-4 sm:py-2 lg:px-5">
        {/* Top Cinema Breadcrumb & Slot Header Bar (Desktop >= md, non-wrapping row so streak/FS pills never shift stage; mobile uses M1 44px mini-header) */}
        <header
          className="mb-1.5 hidden min-h-[52px] flex-nowrap items-center justify-between gap-1.5 rounded-2xl border bg-[var(--bg-panel)]/90 px-3 py-1.5 shadow-lg backdrop-blur-md md:flex"
          style={{ borderColor: `${template.atmosphere.accentHex}38` }}
        >
          <div className="no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto">
            <Link
              to="/"
              title="Back to GamPo Lobby"
              className="inline-flex shrink-0 items-center rounded-md py-0.5 transition hover:opacity-90"
            >
              <span className="gampo-wordmark text-[20px]">GamPo</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <Link
              to="/slots-lobby"
              className="shrink-0 whitespace-nowrap text-xs font-bold text-[var(--text-secondary)] transition hover:text-[var(--accent-gold)]"
            >
              Slots
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <h1 className="shrink-0 whitespace-nowrap text-sm font-black text-[var(--text-primary)] sm:text-base">
              {template.title}
            </h1>
            <span
              className="shrink-0 whitespace-nowrap rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
              style={{ color: template.atmosphere.accentHex }}
            >
              {template.mechanicBadge}
            </span>
            <span
              title={template.uniqueTwistDesc}
              className="shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider"
              style={{
                borderColor: `${template.atmosphere.accentHex}55`,
                background: `${template.atmosphere.accentHex}16`,
                color: template.atmosphere.accentHex,
              }}
            >
              ✦ {template.uniqueTwistBadge}
            </span>
            <span className="hidden shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] md:inline">
              {template.mechanicFamily === 'megaways' ? `${template.reels}×(2–6)+Top` : `${template.reels}×${template.rows}`} · {template.volatility}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-gold)]">
              Max {template.maxWin}
            </span>
            <span
              className="hidden shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-bold tabular-nums sm:inline"
              style={{
                borderColor: `${oddsCfg.accentHex}55`,
                background: `${oddsCfg.accentHex}18`,
                color: oddsCfg.accentHex,
              }}
            >
              {liveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
            </span>

            {!standalone && (
              <select
                aria-label="Switch studio slot"
                disabled={busy || freeSpins > 0}
                value={templateId}
                onChange={(e) => {
                  setTemplateId(e.target.value as SlotTemplateId)
                  resetTemplateSession()
                }}
                className="ml-1 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 text-xs font-semibold text-[var(--text-primary)] disabled:opacity-40"
              >
                {studioTemplateIds.map((id) => (
                  <option key={id} value={id}>
                    {slotTemplates[id].title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="no-scrollbar flex shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto">
            {templateId === 'iron-fist' && (
              <span
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-orange-400/60 bg-orange-500/20 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-orange-200 tabular-nums"
                title={template.uniqueTwistDesc}
              >
                🥊 KO R{koComboRound}/3
              </span>
            )}

            {winStreak >= 2 && (
              <span
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-orange-400/65 bg-gradient-to-r from-orange-500/25 via-amber-500/20 to-rose-500/25 px-2.5 py-1 text-[11px] font-black text-amber-200 shadow-[0_0_16px_rgba(251,146,60,0.35)] tabular-nums"
                aria-label={`${winStreak} winning spin streak`}
              >
                🔥 {winStreak}× STREAK
              </span>
            )}

            {collectMode && (
              <button
                type="button"
                onClick={() => setBonusHuntOpen(true)}
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-amber-400/55 bg-amber-500/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200"
              >
                <BookmarkCheck className="h-3 w-3 text-amber-300" />
                Collect On
              </button>
            )}

            {freeSpins > 0 && (
              <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-violet-300/50 bg-violet-500/20 px-2.5 py-1 text-[11px] font-bold text-violet-100 tabular-nums">
                <Flame className="h-3.5 w-3.5 text-fuchsia-300" />
                FS {freeSpins} · {globalMult}×
                {freeSpinLevelProgress && (
                  <span className="ml-0.5 rounded bg-fuchsia-400/25 px-1.5 py-0.5 text-[10px] font-black text-fuchsia-200">
                    LVL {freeSpinLevelProgress.level}
                    {freeSpinLevelProgress.level < FS_LEVEL_MAX
                      ? ` (${freeSpinLevelProgress.collected}/${freeSpinLevelProgress.target})`
                      : ' MAX'}
                  </span>
                )}
              </span>
            )}

            {holdAndWinLive && (
              <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-amber-300/60 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-100 tabular-nums">
                <Coins className="h-3.5 w-3.5 text-amber-300" />
                VAULT {holdAndWinLive.respinsLeft}/3 · {formatCredits(holdAndWinLive.totalValue)}
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                playSound('click')
                togglePinnedGame(workspaceGame)
              }}
              aria-label={pinned ? `Unpin ${template.title}` : `Pin ${template.title}`}
              aria-pressed={pinned}
              className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--border)] transition ${
                pinned
                  ? 'bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-gold)]'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${pinned ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => {
                playSound('click')
                setFairnessOpen(true)
              }}
              aria-label="Verify provable fairness"
              className="inline-flex h-8 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-[var(--accent-primary)]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Fairness</span>
            </button>
          </div>
        </header>

        {/* FULL-WIDTH 16:9 CINEMA CABINET + WELDED BOTTOM AAA CONSOLE */}
        <section
          ref={cinemaRef}
          aria-label={`${template.title} 16:9 cinema stage`}
          className={`overflow-x-clip rounded-2xl border bg-[#060912] shadow-2xl ${
            isFullscreen ? 'flex h-screen flex-col justify-between rounded-none border-0' : ''
          }`}
          style={{
            borderColor: `${activeAccentHex}48`,
            boxShadow: `0 0 64px ${activeAccentHex}24`,
          }}
        >
          {/* 16:9 Full-Width Stage — Strict 100dvh above-the-fold fit across 1366×768, 1440×900, 1920×1080 & mobile */}
          <div
            onClick={() => {
              if (preBonusOffer) return
              if (holdSessionRef.current) {
                stepHoldAndWinRespin()
              } else if (busy) {
                cabinetRef.current?.slamStop()
              }
            }}
            className={`relative w-full overflow-hidden rounded-t-2xl bg-[#060912] ${
              isFullscreen
                ? 'flex-1 rounded-none'
                : 'h-[min(calc(100dvh-195px),490px)] min-h-[290px] md:h-[min(calc(100dvh-225px),560px)] md:min-h-[340px]'
            } ${busy && !preBonusOffer ? 'cursor-pointer' : ''}`}
          >
            <PixiSlotCabinet
              ref={cabinetRef}
              templateId={templateId}
              stake={stake}
              spinSpeed={speed}
              freeSpins={freeSpins}
              realmMode={supportsRealmToggle ? realmMode : undefined}
              onRealmModeChange={supportsRealmToggle ? setRealmMode : undefined}
              realmToggleDisabled={busy || freeSpins > 0 || Boolean(preBonusOffer) || Boolean(holdAndWinLive)}
              activeUniqueEvent={
                !preBonusOffer && !deadMansHand && !vaultDoorPick && !vegasWheel
                  ? activeUniqueEvent
                  : null
              }
              globalMultiplier={globalMult}
              winStreak={winStreak}
              freeSpinLevelProgress={freeSpinLevelProgress}
              holdAndWinState={holdAndWinLive}
              bookSpecialSymbolId={bookSpecialSymbolId}
              activeSpots={activeSpots}
              collectorTrailStep={collectorTrailStep}
              globalOrbMultiplier={globalOrbMult}
              orbHistory={orbHistory}
              roamingWilds={roamingWilds}
              onSpinComplete={handleSpinComplete}
              onRequestSpin={handlePrimarySpin}
              onWinCountUp={(val) => setLastWin(round2(val))}
              onMilestoneWin={({ roundKey, multiplier, payoutGc }) => {
                if (replayModeRef.current) return
                const prog = progressionStore.getState() as ReturnType<typeof progressionStore.getState> & {
                  recordMilestoneWin?: (params: {
                    roundKey: string
                    gameSlug: string
                    gameTitle: string
                    multiplier: number
                    payoutGc: number
                  }) => unknown
                }
                prog.recordMilestoneWin?.({
                  roundKey,
                  gameSlug: template.id,
                  gameTitle: template.title,
                  multiplier,
                  payoutGc,
                })
              }}
              onOpenFeatureBuy={openFeatureBuyModal}
              cinemaMode={true}
              ariaLabel={`${template.title} virtual GC slot cabinet`}
              className="h-full w-full"
            />

            {/* REPLAY MODE · NO GC DEDUCTED Top Stage Banner */}
            {activeReplay && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute inset-x-3 top-2.5 z-[34] flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-400/70 bg-[#0b071c]/94 px-3.5 py-2 text-xs text-white shadow-[0_0_32px_rgba(139,92,246,0.45)] backdrop-blur-xl"
                role="region"
                aria-label="Deterministic replay theater controls"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-violet-500 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                    <Film className="h-3 w-3" />
                    REPLAY MODE · NO GC DEDUCTED
                  </span>
                  <span className="font-black text-amber-300 tabular-nums">
                    {formatMultiplier(activeReplay.totalMult)} · {formatCredits(activeReplay.totalWinGc)}
                  </span>
                  <span className="hidden text-[10px] text-slate-400 sm:inline">
                    Seed #{activeReplay.seed.slice(0, 10)}
                  </span>
                </div>
                <div className="no-scrollbar flex shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto">
                  <div className="inline-flex rounded-lg border border-white/15 bg-black/50 p-0.5">
                    {(['normal', 'turbo', 'instant'] as const).map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setReplaySpeed(sp)
                        }}
                        className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold capitalize transition ${
                          replaySpeed === sp ? 'bg-violet-500 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => startReplayPlayback(activeReplay)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-400 px-2.5 py-1 text-[11px] font-black text-slate-950 transition hover:brightness-110 disabled:opacity-40"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Replay
                  </button>
                  <button
                    type="button"
                    onClick={exitReplayMode}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/20"
                  >
                    <X className="h-3 w-3" />
                    Exit
                  </button>
                </div>
              </div>
            )}

            {/* FLAGSHIP STAGE 1: Wanted Revelation — Dead Man's Hand 2-Phase Collect Overlay */}
            {deadMansHand && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-0 z-[32] flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm"
                role="region"
                aria-label="Dead Man's Hand Phase 1 Collect Stage"
              >
                <div className="w-full max-w-md rounded-3xl border-2 border-amber-400/75 bg-gradient-to-b from-[#25130b] via-[#130a07] to-[#080403] p-5 text-center text-white shadow-[0_0_54px_rgba(246,161,65,0.45)]">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-amber-400/20 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">
                    <Swords className="h-3.5 w-3.5" />
                    DEAD MAN’S HAND · {deadMansHand.phase === 'collect' ? 'PHASE 1 COLLECT' : 'PHASE 2 SHOWDOWN'}
                  </div>
                  <h3 className="mt-2 text-xl font-black text-amber-100">
                    Collect Wilds &amp; Multipliers
                  </h3>
                  <p className="mt-1 text-xs text-amber-200/80">{deadMansHand.lastReveal}</p>

                  <div className="mt-4 grid grid-cols-3 gap-2.5">
                    <div className="rounded-2xl border border-amber-400/35 bg-black/55 p-3">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Wilds</p>
                      <p className="mt-0.5 text-2xl font-black text-amber-300 tabular-nums">
                        {deadMansHand.collectedWilds}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-orange-400/45 bg-black/55 p-3">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Mult</p>
                      <p className="mt-0.5 text-2xl font-black text-orange-300 tabular-nums">
                        {deadMansHand.collectedMult}×
                      </p>
                    </div>
                    <div className="rounded-2xl border border-rose-400/40 bg-black/55 p-3">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Respins</p>
                      <p className="mt-0.5 text-2xl font-black text-white tabular-nums">
                        {deadMansHand.respinsLeft}/3
                      </p>
                    </div>
                  </div>

                  {deadMansHand.phase === 'collect' ? (
                    <button
                      type="button"
                      onClick={stepDeadMansHandCollect}
                      className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-400 via-orange-400 to-rose-500 px-5 py-3 text-sm font-black text-slate-950 shadow-[0_0_28px_rgba(246,161,65,0.45)] transition hover:brightness-110 active:scale-[0.98]"
                    >
                      <RotateCw className="h-4 w-4" />
                      Draw Collect Hand ({deadMansHand.respinsLeft}/3 Respins)
                    </button>
                  ) : (
                    <p className="mt-4 text-xs font-black uppercase tracking-widest text-emerald-300">
                      Launching 3 Showdown Spins…
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* FLAGSHIP STAGE 2: Vault Rush — Pick-a-Vault Steel Door before Hold & Win Respin 1 */}
            {vaultDoorPick && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-0 z-[32] flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm"
                role="region"
                aria-label="Vault Rush Pick-a-Vault Steel Door"
              >
                <div className="w-full max-w-lg rounded-3xl border-2 border-amber-400/70 bg-gradient-to-b from-[#17263a] via-[#0c1422] to-[#060a12] p-5 text-center text-white shadow-[0_0_54px_rgba(245,200,75,0.38)]">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-amber-400/15 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">
                    <Lock className="h-3.5 w-3.5" />
                    VAULT RUSH · PICK-A-VAULT STEEL DOOR
                  </div>
                  <h3 className="mt-2 text-xl font-black text-white">
                    {vaultDoorPick.revealedPrize
                      ? vaultDoorPick.revealedPrize.label
                      : 'Crack 1 Armored Vault Before Respin 1'}
                  </h3>
                  <p className="mt-1 text-xs text-slate-300">
                    {vaultDoorPick.revealedPrize
                      ? vaultDoorPick.revealedPrize.detail
                      : 'Deterministically pre-locks a Collector, Doubler ×2, or 50× Gold Coin onto your Hold & Win grid!'}
                  </p>

                  <div className="mt-4 grid grid-cols-3 gap-3">
                    {(['Door I', 'Door II', 'Door III'] as const).map((doorName, idx) => {
                      const isPicked = vaultDoorPick.pickedDoor === idx
                      const isDisabled = vaultDoorPick.pickedDoor !== null
                      return (
                        <button
                          key={doorName}
                          type="button"
                          disabled={isDisabled}
                          onClick={() => handlePickVaultDoor(idx)}
                          className={`group flex flex-col items-center justify-center rounded-2xl border-2 px-3 py-5 transition-all ${
                            isPicked
                              ? 'scale-[1.04] border-emerald-300 bg-gradient-to-b from-emerald-500/35 to-amber-500/25 shadow-[0_0_28px_rgba(52,211,153,0.5)]'
                              : isDisabled
                                ? 'border-slate-700/60 bg-slate-900/50 opacity-45'
                                : 'border-amber-400/50 bg-gradient-to-b from-slate-700/60 via-slate-800/80 to-slate-950 hover:scale-[1.04] hover:border-amber-300 hover:shadow-[0_0_24px_rgba(245,200,75,0.4)]'
                          }`}
                        >
                          <div
                            className={`grid h-12 w-12 place-items-center rounded-full border-2 transition ${
                              isPicked
                                ? 'border-emerald-200 bg-emerald-400/25 text-emerald-200'
                                : 'border-amber-300/60 bg-slate-900/90 text-amber-300 group-hover:rotate-45'
                            }`}
                          >
                            <Lock className="h-5 w-5" />
                          </div>
                          <span className="mt-2.5 text-xs font-black uppercase tracking-wider text-amber-100">
                            {doorName}
                          </span>
                          <span className="mt-0.5 text-[10px] font-bold text-slate-400">
                            {isPicked && vaultDoorPick.revealedPrize
                              ? vaultDoorPick.revealedPrize.label
                              : 'ARMORED STEEL'}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* FLAGSHIP STAGE 3: Bars — Interactive Click-to-Spin 3D Neon Vegas Bonus Wheel */}
            {vegasWheel && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-0 z-[32] flex items-center justify-center bg-black/78 p-3 backdrop-blur-md"
                role="region"
                aria-label="Bars Interactive 3D Neon Vegas Bonus Wheel"
              >
                <div className="flex w-full max-w-md flex-col items-center rounded-3xl border-2 border-amber-300/75 bg-gradient-to-b from-[#330d20] via-[#170612] to-[#080207] px-5 py-4 text-center text-white shadow-[0_0_64px_rgba(255,107,107,0.42)]">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/60 bg-amber-400/15 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.22em] text-amber-200">
                    <Sparkles className="h-3.5 w-3.5" />
                    {vegasWheel.isSuper ? 'VIP CHROME VEGAS WHEEL' : 'NEON VEGAS BONUS WHEEL'}
                  </div>

                  {/* 3D Perspective Chrome Wheel */}
                  <div className="relative mt-3 flex items-center justify-center" style={{ perspective: '760px' }}>
                    {/* Brass Top Flapper Pointer */}
                    <div
                      aria-hidden="true"
                      className="absolute -top-2.5 z-20 transition-transform duration-75"
                      style={{
                        transform: vegasFlapKick ? 'rotate(-22deg)' : 'rotate(0deg)',
                      }}
                    >
                      <div className="h-0 w-0 border-x-[11px] border-t-[22px] border-x-transparent border-t-amber-300 drop-shadow-[0_0_10px_rgba(255,209,102,0.95)]" />
                    </div>

                    <div
                      className="relative h-52 w-52 rounded-full border-[5px] border-amber-300 shadow-[0_0_40px_rgba(255,209,102,0.55),inset_0_0_18px_rgba(0,0,0,0.8)] sm:h-60 sm:w-60"
                      style={{
                        transform: 'rotateX(10deg)',
                        transformStyle: 'preserve-3d',
                      }}
                    >
                      <VegasBonusWheelCanvas
                        rotationDeg={vegasWheel.rotationDeg}
                        isSuper={vegasWheel.isSuper}
                        landedIndex={vegasWheel.landedIndex}
                      />
                    </div>
                  </div>

                  {vegasWheel.landedIndex !== null ? (
                    <div className="mt-3 w-full space-y-2">
                      <p className="text-lg font-black text-amber-300 tabular-nums">
                        {VEGAS_INTERACTIVE_WEDGES[vegasWheel.landedIndex].label} HIT · +{formatCredits(vegasWheel.wonGc)}
                      </p>
                      <button
                        type="button"
                        onClick={closeVegasBonusWheel}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-400 to-teal-300 px-5 py-2.5 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-110"
                      >
                        Collect Virtual GC &amp; Continue
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={vegasWheel.spinning}
                      onClick={spinVegasBonusWheel}
                      className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-300 via-yellow-400 to-rose-400 px-6 py-3 text-sm font-black uppercase tracking-wider text-slate-950 shadow-[0_0_28px_rgba(255,209,102,0.5)] transition hover:brightness-110 disabled:opacity-55"
                    >
                      <RotateCw className={`h-4 w-4 ${vegasWheel.spinning ? 'animate-spin' : ''}`} />
                      {vegasWheel.spinning ? 'SPINNING VEGAS WHEEL…' : 'SPIN WHEEL'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Floating Hold & Win Respin Button (Vault Rush) */}
            {holdAndWinLive && (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    stepHoldAndWinRespin()
                  }}
                  className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-amber-300/80 bg-[#0d121f]/92 px-4 py-2 text-xs font-black text-amber-200 shadow-2xl backdrop-blur-md transition hover:bg-amber-500/25"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Respin Vault ({holdAndWinLive.respinsLeft}/3 Left)
                </button>
              </div>
            )}

            {/* Non-blocking Pre-Bonus Interactive Card (Wanted 3-Mode Selector OR Start / 1-of-3 Mystery Chests / Save to Bonus Hunt) */}
            {preBonusOffer && (
              <div
                className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center"
                role="region"
                aria-label="Free Spins Pre-Bonus Options"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto w-full max-w-xl rounded-2xl border bg-[#090e1c]/95 p-4 text-white shadow-[0_24px_64px_rgba(0,0,0,0.8)] backdrop-blur-xl"
                  style={{ borderColor: `${template.atmosphere.accentHex}99` }}
                >
                  {template.id === 'wanted-revelation' ? (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-[0.22em] text-amber-300">
                            Wanted Revelation · Select Bonus Mode
                          </p>
                          <h3 className="mt-0.5 text-lg font-black text-white">
                            Choose Your Shootout Bonus
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => bankOfferToBonusHunt(preBonusOffer)}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition ${
                            collectMode
                              ? 'border-amber-300 bg-amber-400 text-slate-950'
                              : 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          }`}
                        >
                          <BookmarkCheck className="h-3.5 w-3.5" />
                          Save Hunt
                        </button>
                      </div>
                      <div className="mt-3 grid gap-2 sm:grid-cols-3">
                        {WANTED_BONUS_MODES.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => launchWantedBonusMode(preBonusOffer, m.id)}
                            className="flex flex-col justify-between rounded-xl border border-amber-400/45 bg-gradient-to-b from-amber-500/18 to-black/50 p-3 text-left transition hover:scale-[1.02] hover:border-amber-300 hover:bg-amber-500/25"
                          >
                            <div>
                              <span className="inline-block rounded bg-amber-400/25 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-200">
                                {m.badge}
                              </span>
                              <p className="mt-1.5 text-xs font-black text-white">{m.label}</p>
                              <p className="mt-1 text-[10.5px] leading-4 text-slate-300">{m.summary}</p>
                            </div>
                            <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-black uppercase text-emerald-300">
                              <Play className="h-3 w-3 fill-current" />
                              Play Mode
                            </span>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : template.id === 'dust-rail' ? (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-[0.22em] text-amber-300">
                            Dust Rail · Heist Train Car Selector
                          </p>
                          <h3 className="mt-0.5 text-lg font-black text-white">
                            Choose Your Express Heist Car ({preBonusOffer.freeSpins} Free Spins)
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => bankOfferToBonusHunt(preBonusOffer)}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition ${
                            collectMode
                              ? 'border-amber-300 bg-amber-400 text-slate-950'
                              : 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          }`}
                        >
                          <BookmarkCheck className="h-3.5 w-3.5" />
                          Save Hunt
                        </button>
                      </div>
                      <div className="mt-3 grid gap-2 sm:grid-cols-3">
                        {DUST_RAIL_CAR_OPTIONS.map((car) => (
                          <button
                            key={car.id}
                            type="button"
                            onClick={() => launchDustRailCarBonus(preBonusOffer, car.id)}
                            className="flex flex-col justify-between rounded-xl border border-amber-400/45 bg-gradient-to-b from-amber-500/18 to-black/50 p-3 text-left transition hover:scale-[1.02] hover:border-amber-300 hover:bg-amber-500/25"
                          >
                            <div>
                              <span className="inline-block rounded bg-amber-400/25 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-200">
                                {car.badge}
                              </span>
                              <p className="mt-1.5 text-xs font-black text-white">{car.label}</p>
                              <p className="mt-1 text-[10.5px] leading-4 text-slate-300">{car.summary}</p>
                            </div>
                            <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-black uppercase text-emerald-300">
                              <Play className="h-3 w-3 fill-current" />
                              Board Car
                            </span>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : template.id === 'storm-banner' ? (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-[0.22em] text-sky-300">
                            Storm Banner · Thunder Sync Column Lock
                          </p>
                          <h3 className="mt-0.5 text-lg font-black text-white">
                            Lock Your Synced Lightning Reels ({preBonusOffer.freeSpins} Free Spins)
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => bankOfferToBonusHunt(preBonusOffer)}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition ${
                            collectMode
                              ? 'border-amber-300 bg-amber-400 text-slate-950'
                              : 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          }`}
                        >
                          <BookmarkCheck className="h-3.5 w-3.5" />
                          Save Hunt
                        </button>
                      </div>
                      <div className="mt-3 grid gap-2 sm:grid-cols-3">
                        {STORM_SYNC_COL_OPTIONS.map((opt) => (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => launchStormColumnLock(preBonusOffer, opt.cols)}
                            className="flex flex-col justify-between rounded-xl border border-sky-400/45 bg-gradient-to-b from-sky-500/18 to-black/50 p-3 text-left transition hover:scale-[1.02] hover:border-sky-300 hover:bg-sky-500/25"
                          >
                            <div>
                              <span className="inline-block rounded bg-sky-400/25 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-sky-200">
                                {opt.badge}
                              </span>
                              <p className="mt-1.5 text-xs font-black text-white">{opt.label}</p>
                              <p className="mt-1 text-[10.5px] leading-4 text-slate-300">{opt.summary}</p>
                            </div>
                            <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-black uppercase text-emerald-300">
                              <Play className="h-3 w-3 fill-current" />
                              Lock Reels
                            </span>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p
                            className="text-[10px] font-black uppercase tracking-[0.22em]"
                            style={{ color: template.atmosphere.accentHex }}
                          >
                            Free Spins Unlocked · Pre-Bonus Pick
                          </p>
                          <h3 className="mt-0.5 text-lg font-black text-white">
                            {preBonusOffer.freeSpins} Free Spins · {preBonusOffer.startMultiplier}× Start
                          </h3>
                          {preBonusOffer.chosenBookLabel && (
                            <p className="text-xs font-bold text-amber-300">
                              Special Expanding Symbol: {preBonusOffer.chosenBookLabel}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => launchPreBonusOffer(preBonusOffer)}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 px-3.5 py-2 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-110"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          Start Free Spins
                        </button>
                      </div>

                      {/* 1-Click Mystery Chest Pick */}
                      <div className="mt-3 rounded-xl border border-white/10 bg-black/35 p-2.5">
                        <p className="mb-2 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
                          <Gift className="h-3.5 w-3.5" />
                          Pick 1 of 3 Mystery Chests (+2/+4 Spins or +1×/+2× Mult)
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                          {[0, 1, 2].map((chestIdx) => (
                            <button
                              key={chestIdx}
                              type="button"
                              onClick={() => {
                                const reward = rollPreBonusChest(
                                  template.id,
                                  chestIdx,
                                  sequenceRef.current++,
                                )
                                launchPreBonusOffer(preBonusOffer, reward)
                              }}
                              className="group flex flex-col items-center justify-center rounded-xl border border-amber-400/40 bg-gradient-to-b from-amber-500/20 to-amber-900/15 px-2 py-2.5 text-center transition hover:scale-[1.03] hover:border-amber-300 hover:bg-amber-400/25"
                            >
                              <Gift className="h-5 w-5 text-amber-300 transition group-hover:scale-110" />
                              <span className="mt-1 text-[11px] font-black text-amber-100">
                                Chest {chestIdx + 1}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Save to Bonus Hunt option */}
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-400">
                          Single click launches immediately · Space also starts.
                        </span>
                        <button
                          type="button"
                          onClick={() => bankOfferToBonusHunt(preBonusOffer)}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition ${
                            collectMode
                              ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_20px_rgba(251,191,36,0.45)] hover:brightness-110'
                              : 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          }`}
                        >
                          <BookmarkCheck className="h-3.5 w-3.5" />
                          Save to Bonus Hunt
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Unique twist toast now renders inside PixiSlotCabinet Left Wing below the mechanic tower (zero footer overlap) */}

            {/* Non-blocking Bonus Intro / Bonus Recap floating toast card */}
            {bonusBanner && !preBonusOffer && (
              <div
                className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center"
                role="status"
                aria-live="polite"
              >
                <div
                  onClick={(e) => {
                    e.stopPropagation()
                    clearBanner()
                  }}
                  className="pointer-events-auto flex max-w-lg cursor-pointer items-center gap-3 rounded-2xl border bg-[#090e1a]/94 px-4 py-2.5 shadow-2xl backdrop-blur-md transition hover:scale-[1.01]"
                  style={{ borderColor: `${template.atmosphere.accentHex}99` }}
                >
                  <div
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
                    style={{ background: `${template.atmosphere.accentHex}25`, color: template.atmosphere.accentHex }}
                  >
                    {bonusBanner.kind === 'intro' ? <Sparkles className="h-4 w-4" /> : <Award className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className="text-[10px] font-black uppercase tracking-[.18em]"
                      style={{ color: template.atmosphere.accentHex }}
                    >
                      {bonusBanner.badge}
                    </p>
                    <p className="truncate text-sm font-black text-white">{bonusBanner.title}</p>
                    <p className="truncate text-[11px] text-slate-300">{bonusBanner.subtitle}</p>
                    {bonusBanner.detail && (
                      <p className="truncate text-[10px] text-slate-400">{bonusBanner.detail}</p>
                    )}
                  </div>
                  {bonusBanner.nextHuntEntry && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        const next = bonusBanner.nextHuntEntry
                        clearBanner()
                        if (next) {
                          navigate(slotRouteForId(next.slotId))
                        }
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-black text-slate-950 hover:brightness-110"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      Open Next
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Dismiss banner"
                    onClick={(e) => {
                      e.stopPropagation()
                      clearBanner()
                    }}
                    className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Seamless Docked Bottom AAA Slot Cinema Console */}
          <SlotCinemaConsole
            currentSlotId={templateId}
            accentHex={activeAccentHex}
            balance={balance}
            lastWin={lastWin}
            winPulseKey={winPulseKey}
            stake={stake}
            onStakeChange={setStake}
            ante={ante}
            anteLabel={boostTier?.label ? 'Ante' : 'Ante'}
            anteMultiplier={boostTier?.costMultiplier ?? 1.5}
            onToggleAnte={() => setAnte((v) => !v)}
            featureBuyCostGc={quickBuyPreviewDebit}
            featureBuyTierCount={template.featureBuyTiers.length}
            onOpenFeatureBuy={openFeatureBuyModal}
            speed={speed}
            onSelectSpeed={selectSpeed}
            spinning={busy && !preBonusOffer}
            freeSpinsRemaining={freeSpins}
            freeSpinsTotal={freeSpinsTotal}
            holdAndWinRespinsLeft={holdAndWinLive ? holdAndWinLive.respinsLeft : null}
            onSpin={handlePrimarySpin}
            onSlamStop={() => cabinetRef.current?.slamStop()}
            onOpenPaytable={openRulesModal}
            onOpenBonusHunt={() => setBonusHuntOpen(true)}
            onSelectSlot={handleJumpToSlot}
            isFullscreen={isFullscreen}
            onToggleFullscreen={handleToggleFullscreen}
            autoActive={autoActive}
            autoRemaining={autoRemaining}
            autoConfig={autoConfig}
            onAutoConfigChange={(next) => {
              setAutoConfig(next)
              autoConfigRef.current = next
            }}
            onStartAuto={handleStartAuto}
            onStopAuto={() => stopAutoSpin('Stopped by player.')}
          />
        </section>

        {/* Full-Width Live Mechanic Telemetry Strip (Zero Truncated Stats) */}
        <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {telemetryCards.map(([label, value]) => (
            <div
              key={label}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-2"
            >
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {label}
              </p>
              <p className="truncate text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
                {value}
              </p>
            </div>
          ))}
        </div>

        {/* One-Click Deterministic Replay Pills for Recent >= 15x Wins */}
        {replayableWinBadges.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-400/25 bg-[var(--bg-panel)]/85 px-3 py-2">
            <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-300">
              <Film className="h-3 w-3" />
              Watch Replays (≥15×)
            </span>
            <div className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto">
              {replayableWinBadges.map((replay) => (
                <button
                  key={replay.id}
                  type="button"
                  disabled={replayBlocked}
                  title="Watch deterministic replay (0 GC deducted)"
                  aria-label={`Watch deterministic replay of ${replay.totalMult.toFixed(1)}× hit (0 GC deducted)`}
                  onClick={() => {
                    playSound('click')
                    startReplayPlayback(replay)
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300/75 bg-gradient-to-r from-amber-400/95 to-yellow-300/95 px-2.5 py-0.5 text-[10px] font-black text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.35)] transition hover:scale-105 hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 tabular-nums"
                >
                  ▶ {replay.totalMult.toFixed(1)}×
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Curated Related Games For You + Live Feed */}
        <GamesForYouStrip currentGame={guideSlug} />
        <div className="mt-5">
          <LiveBetsTable currentGame={workspaceGame} />
        </div>
      </main>

      <GameFeatureSplash
        slug={guideSlug}
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onRequestOpen={(tab) => {
          setGuideInitialTab(tab ?? 'guide')
          setGuideOpen(true)
        }}
        initialTab={guideInitialTab}
        currentStake={stake}
        presentation="modal"
      />

      <BonusHuntDrawer
        open={bonusHuntOpen}
        onClose={() => setBonusHuntOpen(false)}
        currentSlotId={templateId}
        onJumpToSlot={(id) => handleJumpToSlot(id)}
      />

      <FairnessModal
        open={fairnessOpen}
        onClose={() => setFairnessOpen(false)}
        game={workspaceGame}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug={template.id}
        gameTitle={template.title}
        mascotUrl={
          supportsRealmToggle && realmMode === 'hades' && extTemplate.altMascotAsset
            ? `${extTemplate.altMascotAsset}${ASSET_CACHE_BUST}`
            : `/assets/games/slots/mascots/${template.id}.webp${ASSET_CACHE_BUST}`
        }
        isMidGame={autoActive || (freeSpins > 0 && !bigWin?.isBonusFinale)}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      {/* Ornate 3-Card Studio Feature Buy Showcase Modal */}
      {featureBuyOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 backdrop-blur-md sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`${template.title} studio feature buy showcase`}
          onClick={() => setFeatureBuyOpen(false)}
        >
          <div
            className="relative max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-3xl border-2 bg-gradient-to-b from-[#131a2f] via-[#0b101e] to-[#060912] p-4 text-slate-100 shadow-[0_28px_80px_rgba(0,0,0,0.85)] sm:p-6"
            style={{
              borderColor: `${template.atmosphere.accentHex}75`,
              boxShadow: `0 0 60px ${template.atmosphere.accentHex}24, 0 28px 80px rgba(0,0,0,0.85), inset 0 1px 0 rgba(255,255,255,0.16)`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top ornate gold/theme luminous shimmer rail */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 top-0 h-[2px] rounded-full opacity-90"
              style={{
                background: `linear-gradient(90deg, transparent, #fde047, ${template.atmosphere.accentHex}, #c084fc, transparent)`,
              }}
            />

            {/* Showcase Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.2em]"
                    style={{
                      borderColor: `${template.atmosphere.accentHex}66`,
                      backgroundColor: `${template.atmosphere.accentHex}1e`,
                      color: template.atmosphere.accentHex,
                    }}
                  >
                    <Sparkles className="h-3 w-3" />
                    Studio Feature Buy Showcase
                  </span>
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                    100% Virtual GC
                  </span>
                  <span
                    className="rounded-full border px-2 py-0.5 text-[10px] font-extrabold tabular-nums"
                    style={{
                      borderColor: `${oddsCfg.accentHex}45`,
                      backgroundColor: `${oddsCfg.accentHex}14`,
                      color: oddsCfg.accentHex,
                    }}
                  >
                    {liveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
                  </span>
                </div>
                <h3 className="mt-1.5 text-xl font-black tracking-tight text-white sm:text-2xl">
                  {template.title}
                </h3>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  <span className="rounded-lg border border-white/10 bg-black/45 px-2.5 py-1 tabular-nums">
                    Base Stake: <strong className="text-white">{formatCredits(stake)}</strong>
                  </span>
                  <span className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-1 tabular-nums">
                    Virtual Balance: <strong className="text-amber-200">{formatCredits(balance)}</strong>
                  </span>
                  <span className="hidden rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-semibold text-slate-300 sm:inline">
                    {template.mechanicBadge} · Max {template.maxWin}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFeatureBuyOpen(false)}
                aria-label="Close feature buy"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/12 bg-white/5 text-slate-300 transition hover:border-white/30 hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 3-Card Side-by-Side Ornate Showcase Grid */}
            <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-3">
              {template.id === 'wanted-revelation' ? (
                WANTED_BONUS_MODES.map((mode) => {
                  const modeCost = round2(stake * mode.costMultiplier)
                  const affordable = balance >= modeCost && !busy
                  const isDeadMans = mode.id === 'dead-mans-hand'
                  const isDuel = mode.id === 'duel-at-dawn'
                  const bolts = isDeadMans ? 5 : isDuel ? 4 : 3
                  const volLabel = volatilityLabelForBolts(bolts)
                  const tierEyebrow = isDeadMans
                    ? 'SUPER / EPIC BONUS'
                    : isDuel
                      ? 'STANDARD BONUS'
                      : 'BOOST BONUS'
                  const guarantees = isDeadMans
                    ? ['3-Respin Collect → Showdown', 'All Wilds + Total Mult']
                    : isDuel
                      ? ['10 Free Spins', 'VS Duels up to 100×']
                      : ['10 Free Spins', 'Sticky Expanded Wilds']

                  return (
                    <div
                      key={mode.id}
                      className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 p-4 transition-all duration-200 hover:-translate-y-0.5 ${
                        isDeadMans
                          ? 'border-amber-300/80 bg-gradient-to-b from-amber-500/20 via-fuchsia-950/65 to-[#090c18] shadow-[0_0_32px_rgba(251,191,36,0.24)]'
                          : isDuel
                            ? 'border-violet-400/65 bg-gradient-to-b from-violet-500/20 via-indigo-950/75 to-[#090c18] shadow-[0_0_24px_rgba(139,92,246,0.2)]'
                            : 'border-cyan-400/45 bg-gradient-to-b from-cyan-500/15 via-slate-900/90 to-[#090c18] shadow-[0_0_20px_rgba(34,211,238,0.14)]'
                      }`}
                    >
                      {/* Ornate inner rim sheen */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-4 top-0 h-px"
                        style={{
                          background: isDeadMans
                            ? 'linear-gradient(90deg, transparent, #fde047, transparent)'
                            : isDuel
                              ? 'linear-gradient(90deg, transparent, #c084fc, transparent)'
                              : 'linear-gradient(90deg, transparent, #67e8f9, transparent)',
                        }}
                      />

                      <div>
                        {/* Tier Eyebrow + Crest Icon */}
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.15em] ${
                              isDeadMans
                                ? 'bg-gradient-to-r from-amber-300 to-yellow-400 text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.5)]'
                                : isDuel
                                  ? 'bg-violet-400 text-slate-950'
                                  : 'bg-cyan-400 text-slate-950'
                            }`}
                          >
                            {isDeadMans ? (
                              <Crown className="h-3 w-3" />
                            ) : isDuel ? (
                              <Sparkles className="h-3 w-3" />
                            ) : (
                              <Flame className="h-3 w-3" />
                            )}
                            {tierEyebrow}
                          </span>
                          <span className="rounded-md border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                            {mode.costMultiplier}×
                          </span>
                        </div>

                        {/* Title + 1-Line Mechanic Summary */}
                        <h4 className="mt-3 text-base font-black text-white">{mode.label}</h4>
                        <p className="mt-1 line-clamp-2 min-h-[34px] text-[11.5px] leading-snug text-slate-300">
                          {mode.summary}
                        </p>

                        {/* 5-Bolt Volatility Meter */}
                        <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-black/45 px-2.5 py-1.5">
                          <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400">
                            Volatility
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className="flex items-center gap-0.5"
                              aria-label={`${bolts} of 5 volatility bolts`}
                            >
                              {[1, 2, 3, 4, 5].map((idx) => (
                                <Zap
                                  key={idx}
                                  className={`h-3 w-3 ${
                                    idx <= bolts
                                      ? isDeadMans
                                        ? 'fill-amber-300 text-amber-300 drop-shadow-[0_0_6px_rgba(251,191,36,0.85)]'
                                        : isDuel
                                          ? 'fill-violet-300 text-violet-300'
                                          : 'fill-cyan-300 text-cyan-300'
                                      : 'text-slate-700'
                                  }`}
                                />
                              ))}
                            </span>
                            <span
                              className={`text-[9.5px] font-black tracking-wider ${
                                isDeadMans
                                  ? 'text-amber-200'
                                  : isDuel
                                    ? 'text-violet-200'
                                    : 'text-cyan-200'
                              }`}
                            >
                              {volLabel}
                            </span>
                          </div>
                        </div>

                        {/* Guaranteed Feature Badges */}
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {guarantees.map((badge) => (
                            <span
                              key={badge}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[10px] font-extrabold text-slate-100"
                            >
                              <Star className="h-2.5 w-2.5 text-amber-300" />
                              {badge}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Cost Plate & Activate CTA */}
                      <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                        <div className="flex items-baseline justify-between rounded-xl border border-white/10 bg-black/55 px-3 py-2">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                            Cost ({mode.costMultiplier}×)
                          </span>
                          <span className="text-base font-black text-amber-200 tabular-nums">
                            {formatCredits(modeCost)}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={!affordable}
                          onClick={() => handleBuyWantedMode(mode.id, mode.costMultiplier)}
                          className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-black tracking-wide transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${
                            isDeadMans
                              ? 'bg-gradient-to-r from-amber-300 via-yellow-400 to-orange-400 text-slate-950 shadow-[0_0_20px_rgba(251,191,36,0.45)] hover:brightness-110'
                              : isDuel
                                ? 'bg-gradient-to-r from-violet-400 to-fuchsia-400 text-slate-950 shadow-[0_0_16px_rgba(167,139,250,0.4)] hover:brightness-110'
                                : 'bg-gradient-to-r from-cyan-400 to-emerald-400 text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.35)] hover:brightness-110'
                          }`}
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          Activate Bonus Buy
                        </button>
                      </div>
                    </div>
                  )
                })
              ) : (
                template.featureBuyTiers.map((tier) => {
                  const tierCost = round2(stake * tier.costMultiplier)
                  const affordable = balance >= tierCost && !busy
                  const isSuper = tier.id === 'super'
                  const isStandard = tier.id === 'standard'
                  const baseBolts = volatilityBoltsForSlot(template.volatility)
                  const bolts = isSuper
                    ? 5
                    : isStandard
                      ? Math.min(5, Math.max(3, baseBolts))
                      : Math.max(2, baseBolts - 1)
                  const volLabel = volatilityLabelForBolts(bolts)
                  const tierEyebrow = isSuper
                    ? 'SUPER / EPIC BONUS'
                    : isStandard
                      ? 'STANDARD BONUS'
                      : 'BOOST ANTE'

                  return (
                    <div
                      key={tier.id}
                      className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 p-4 transition-all duration-200 hover:-translate-y-0.5 ${
                        isSuper
                          ? 'border-amber-300/80 bg-gradient-to-b from-amber-500/20 via-fuchsia-950/65 to-[#090c18] shadow-[0_0_32px_rgba(251,191,36,0.24)]'
                          : isStandard
                            ? 'border-violet-400/65 bg-gradient-to-b from-violet-500/20 via-indigo-950/75 to-[#090c18] shadow-[0_0_24px_rgba(139,92,246,0.2)]'
                            : 'border-cyan-400/45 bg-gradient-to-b from-cyan-500/15 via-slate-900/90 to-[#090c18] shadow-[0_0_20px_rgba(34,211,238,0.14)]'
                      }`}
                    >
                      {/* Ornate inner top rim sheen */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-4 top-0 h-px"
                        style={{
                          background: isSuper
                            ? 'linear-gradient(90deg, transparent, #fde047, transparent)'
                            : isStandard
                              ? 'linear-gradient(90deg, transparent, #c084fc, transparent)'
                              : 'linear-gradient(90deg, transparent, #67e8f9, transparent)',
                        }}
                      />

                      <div>
                        {/* Tier Eyebrow + Multiplier Badge */}
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.15em] ${
                              isSuper
                                ? 'bg-gradient-to-r from-amber-300 to-yellow-400 text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.5)]'
                                : isStandard
                                  ? 'bg-violet-400 text-slate-950'
                                  : 'bg-cyan-400 text-slate-950'
                            }`}
                          >
                            {isSuper ? (
                              <Crown className="h-3 w-3" />
                            ) : isStandard ? (
                              <Sparkles className="h-3 w-3" />
                            ) : (
                              <Flame className="h-3 w-3" />
                            )}
                            {tierEyebrow}
                          </span>
                          <span className="rounded-md border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                            {tier.badge}
                          </span>
                        </div>

                        {/* Title + Crisp 1-Line Mechanic Summary */}
                        <h4 className="mt-3 text-base font-black text-white">{tier.label}</h4>
                        <p className="mt-1 line-clamp-2 min-h-[34px] text-[11.5px] leading-snug text-slate-300">
                          {tier.subtitle}
                        </p>

                        {/* 5-Bolt Volatility Meter */}
                        <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-black/45 px-2.5 py-1.5">
                          <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400">
                            Volatility
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className="flex items-center gap-0.5"
                              aria-label={`${bolts} of 5 volatility bolts`}
                            >
                              {[1, 2, 3, 4, 5].map((idx) => (
                                <Zap
                                  key={idx}
                                  className={`h-3 w-3 ${
                                    idx <= bolts
                                      ? isSuper
                                        ? 'fill-amber-300 text-amber-300 drop-shadow-[0_0_6px_rgba(251,191,36,0.85)]'
                                        : isStandard
                                          ? 'fill-violet-300 text-violet-300'
                                          : 'fill-cyan-300 text-cyan-300'
                                      : 'text-slate-700'
                                  }`}
                                />
                              ))}
                            </span>
                            <span
                              className={`text-[9.5px] font-black tracking-wider ${
                                isSuper
                                  ? 'text-amber-200'
                                  : isStandard
                                    ? 'text-violet-200'
                                    : 'text-cyan-200'
                              }`}
                            >
                              {volLabel}
                            </span>
                          </div>
                        </div>

                        {/* Guaranteed Scatters / Starting Multiplier Badges */}
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {tier.guaranteedScatters ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-violet-300/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-extrabold text-violet-100">
                              <Sparkles className="h-2.5 w-2.5 text-amber-300" />
                              {tier.guaranteedScatters} Guaranteed Scatters
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-cyan-300/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-extrabold text-cyan-100">
                              <Flame className="h-2.5 w-2.5 text-cyan-300" />
                              Boosted Feature Odds
                            </span>
                          )}
                          {tier.startMultiplier ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300/45 bg-amber-500/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-100">
                              <Star className="h-2.5 w-2.5 text-amber-300" />
                              {tier.startMultiplier}× Start Multiplier
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Live Stake-Scaled Cost Plate & Activate CTA */}
                      <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                        <div className="flex items-baseline justify-between rounded-xl border border-white/10 bg-black/55 px-3 py-2">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                            Cost ({tier.costMultiplier}×)
                          </span>
                          <span className="text-base font-black text-amber-200 tabular-nums">
                            {formatCredits(tierCost)}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={!affordable}
                          onClick={() => handleBuyTier(tier)}
                          className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-black tracking-wide transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${
                            isSuper
                              ? 'bg-gradient-to-r from-amber-300 via-yellow-400 to-orange-400 text-slate-950 shadow-[0_0_20px_rgba(251,191,36,0.45)] hover:brightness-110'
                              : isStandard
                                ? 'bg-gradient-to-r from-violet-400 to-fuchsia-400 text-slate-950 shadow-[0_0_16px_rgba(167,139,250,0.4)] hover:brightness-110'
                                : 'bg-gradient-to-r from-cyan-400 to-emerald-400 text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.35)] hover:brightness-110'
                          }`}
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          Activate Bonus Buy
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            <p className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              Uses Virtual GC credits only. No real money is wagered or paid out.
            </p>
          </div>
        </div>
      )}

      {/* Interactive Mechanic & Paytable Visual Guide Modal */}
      {paytableOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`${template.title} rules and paytable`}
          onClick={() => setPaytableOpen(false)}
        >
          <div
            className="max-h-[86vh] w-full max-w-2xl overflow-auto rounded-3xl border border-[var(--accent-gold)]/35 bg-[var(--bg-panel)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[.2em] text-[var(--accent-gold)]">
                  Rules, Signature Mechanic &amp; Paytable
                </p>
                <h3 className="mt-1 text-xl font-black text-[var(--text-primary)]">{template.title}</h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {template.mechanicBadge} ·{' '}
                  <span className="font-bold tabular-nums" style={{ color: oddsCfg.accentHex }}>
                    {liveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
                  </span>{' '}
                  · {template.volatility} Volatility · Max {template.maxWin}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaytableOpen(false)}
                aria-label="Close rules and paytable"
                className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="mt-4 rounded-2xl border bg-[var(--bg-canvas)]/75 p-3.5"
              style={{ borderColor: `${template.atmosphere.accentHex}45` }}
            >
              <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--text-primary)]">
                <Layers className="h-4 w-4" style={{ color: template.atmosphere.accentHex }} />
                {template.mechanicLabel}
              </div>
              <p className="mt-1.5 text-xs leading-5 text-[var(--text-secondary)]">{template.mechanicDescription}</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {sigHighlights.map((item) => (
                  <div key={item.label} className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-2.5">
                    <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: template.atmosphere.accentHex }}>
                      {item.label}
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-[.18em] text-[var(--text-muted)]">
                Symbol Payout Ladder (Multiplier of Stake)
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {template.symbols.map((symbol) => (
                  <div
                    key={symbol.id}
                    className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/65 px-3 py-2.5"
                  >
                    {symbol.proceduralRank ? (
                      <span
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border text-base font-black tracking-tight shadow-inner"
                        style={{
                          borderColor: `${template.atmosphere.accentHex}aa`,
                          background: 'linear-gradient(180deg, #243247 0%, #090f1a 100%)',
                          color: template.atmosphere.accentHex,
                          textShadow: '0 2px 4px rgba(0,0,0,0.85)',
                        }}
                      >
                        {symbol.label}
                      </span>
                    ) : (
                      <img
                        src={`${symbol.asset}${ASSET_CACHE_BUST}`}
                        alt={symbol.label}
                        className="h-10 w-10 shrink-0 rounded-lg bg-black/40 object-contain p-0.5"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="truncate text-sm font-bold"
                          style={{ color: `#${symbol.color.toString(16).padStart(6, '0')}` }}
                        >
                          {symbol.label}
                        </span>
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-[var(--text-secondary)]">
                          {symbol.kind}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                        3× {symbol.payouts[3] ?? 0} · 4× {symbol.payouts[4] ?? 0} · 5× {symbol.payouts[5] ?? 0}
                        {template.reels >= 6 && symbol.payouts[6] ? ` · 6× ${symbol.payouts[6]}` : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-[var(--accent-primary)]/25 bg-[var(--accent-primary)]/5 p-3 text-xs leading-5 text-[var(--text-secondary)]">
              <BookOpen className="mr-1.5 inline h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Landing 3+ Scatter symbols awards <strong>{template.freeSpinCount} Free Spins</strong> (plus +2 per extra scatter).
              Multi-tier Bonus Buy lets you trigger Boost, Standard, or Super bonus rounds using Virtual GC credits only.
              {' '}{template.rtpDisclosure}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
