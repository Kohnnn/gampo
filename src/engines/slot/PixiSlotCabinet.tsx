import { Application, Assets, BlurFilter, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Award, Crown, Flame, Gem, Gift, Info, Sparkles, Trophy, Zap } from 'lucide-react'
import { bgmEngine, pentatonicRateForStep, playSound } from '../../core/audio'
import { classifyWinTier, type WinTierSpec } from '../../core/bigWinThresholds'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { resolvePerfProfile, usePerfTierStore } from '../../core/perfTierStore'
import { progressionStore } from '../../core/progressionStore'
import { nextFloat } from '../../core/rng'
import {
  buildDeterministicReplayEvaluation,
  spinReplayStore,
  type SpinReplayBetMode,
} from '../../core/spinReplayStore'
import { pushStreamEvent } from '../../core/streamHypeStore'
import { walletStore } from '../../core/walletStore'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import {
  getSlotTemplate,
  type SlotAtmosphere,
  type SlotCabinetTheme,
  type SlotSignatureMechanic,
  type SlotSymbolDefinition,
  type SlotTemplate,
  type SlotTemplateId,
} from './slotTemplates'
import {
  spinSlot,
  type HoldAndWinCoin,
  type HoldAndWinState,
  type RoamingWild,
  type SlotEvaluation,
  type SpinSlotOptions,
} from './slotMath'
import { PixiLive2DMascot } from './PixiLive2DMascot'

export type BonusVolatilityPickId = 'safe' | 'balanced' | 'degen'

export interface BonusVolatilityPickSpec {
  id: BonusVolatilityPickId
  label: string
  subtitle: string
  spinDelta: number
  startMultiplier: number
  badge: string
}

export const BONUS_VOLATILITY_PICKS: readonly BonusVolatilityPickSpec[] = [
  {
    id: 'safe',
    label: 'Safe High-FS',
    subtitle: '+4 Extra Spins · 1× Start',
    spinDelta: 4,
    startMultiplier: 1,
    badge: 'LOW RISK',
  },
  {
    id: 'balanced',
    label: 'Balanced',
    subtitle: 'Standard Spins · 2× Start',
    spinDelta: 0,
    startMultiplier: 2,
    badge: 'BALANCED',
  },
  {
    id: 'degen',
    label: 'Degen Sticky Mult',
    subtitle: '-2 Spins · 4× Sticky Start',
    spinDelta: -2,
    startMultiplier: 4,
    badge: 'HIGH VOL',
  },
] as const

export interface BonusGambleWheelOutcome {
  won: boolean
  roll: number
  winThreshold: number
  upgradedSpinsDelta: number
  upgradedStartMult: number
  consolationStakeMult: number
}

/**
 * Provably-fair Bonus Entry Gamble Wheel via `src/core/rng.ts`:
 * 55% upgrade to Super Bonus (+4 FS & +2× start multiplier); miss grants 3× consolation stake.
 */
export function rollBonusGambleWheel(slotId: string, scope = 'bonus-gamble'): BonusGambleWheelOutcome {
  const winThreshold = 0.55
  const roll = nextFloat(`slot:${slotId}:${scope}`)
  const won = roll < winThreshold
  return {
    won,
    roll,
    winThreshold,
    upgradedSpinsDelta: won ? 4 : 0,
    upgradedStartMult: won ? 2 : 1,
    consolationStakeMult: won ? 0 : 3,
  }
}

// Module-level LRU texture eviction registry (retains max 2 slot texture bundles in GPU memory)
const SLOT_TEXTURE_LRU_MAX = 2
const slotTextureBundleLru = new Map<SlotTemplateId, Set<string>>()

function registerSlotTextureBundle(slotId: SlotTemplateId, urls: readonly string[]): void {
  const normalized = new Set(urls.filter((u) => Boolean(u) && !u.startsWith('procedural:')))
  // Re-insert to mark as most-recently used
  slotTextureBundleLru.delete(slotId)
  slotTextureBundleLru.set(slotId, normalized)

  while (slotTextureBundleLru.size > SLOT_TEXTURE_LRU_MAX) {
    const oldestKey = slotTextureBundleLru.keys().next().value as SlotTemplateId | undefined
    if (!oldestKey || oldestKey === slotId) break
    const oldestUrls = slotTextureBundleLru.get(oldestKey)
    slotTextureBundleLru.delete(oldestKey)
    if (!oldestUrls || oldestUrls.size === 0) continue

    const stillReferenced = new Set<string>()
    for (const activeSet of slotTextureBundleLru.values()) {
      for (const u of activeSet) stillReferenced.add(u)
    }
    const toUnload = Array.from(oldestUrls).filter((u) => !stillReferenced.has(u))
    if (toUnload.length > 0) {
      void Assets.unload(toUnload).catch(() => {
        // Safe no-op if an asset was already evicted or never cached
      })
    }
  }
}

type SlotUniqueEvent = {
  twistId: string
  headline: string
  detail: string
  bonusMultiplier?: number
  affectedCells?: Array<[number, number]>
  accentHex?: string
}

export type SlotSpinSpeed = 'normal' | 'turbo' | 'super-turbo' | 'instant'

export interface PixiSlotCabinetHandle {
  spin: (speed?: SlotSpinSpeed, options?: SpinSlotOptions) => void
  playReplay: (evaluation: SlotEvaluation, speed?: SlotSpinSpeed) => void
  slamStop: () => void
}

export interface PixiSlotCabinetProps {
  templateId?: SlotTemplateId | string
  stake?: number
  spinSpeed?: SlotSpinSpeed
  onSpinSpeedChange?: (speed: SlotSpinSpeed) => void
  freeSpins?: number
  globalMultiplier?: number
  holdAndWinState?: (HoldAndWinState & { active?: boolean }) | null
  bookSpecialSymbolId?: string | null
  activeSpots?: Record<string, number> | null
  collectorTrailStep?: number
  globalOrbMultiplier?: number
  orbHistory?: number[]
  roamingWilds?: RoamingWild[] | null
  winStreak?: number
  freeSpinLevelProgress?: {
    level: number
    collected: number
    target: number
    nextBonusMult: number
  } | null
  /** Optional active unique mechanic event docked cleanly inside the left side-panel below the mechanic HUD card. */
  activeUniqueEvent?: SlotUniqueEvent | null
  /** Optional Dual-Realm mode for Zeus vs Hades ('olympus' = High Vol sapphire-gold, 'hades' = Extreme Vol crimson-gold). */
  realmMode?: 'olympus' | 'hades'
  onRealmModeChange?: (mode: 'olympus' | 'hades') => void
  realmToggleDisabled?: boolean
  onSpinComplete?: (result: SlotEvaluation) => void
  onRequestSpin?: () => void
  onWinCountUp?: (currentGc: number) => void
  onMilestoneWin?: (info: {
    roundKey: string
    tier: 'mega' | 'super' | 'epic'
    multiplier: number
    payoutGc: number
  }) => void
  onOpenFeatureBuy?: () => void
  onOpenRules?: () => void
  /** Optional in-cabinet Bonus Entry Decision callback (Collect / Gamble Wheel / Volatility Pick). */
  onBonusEntryDecision?: (decision: {
    action: 'collect' | 'gamble-win' | 'gamble-miss' | 'volatility'
    freeSpins: number
    startMultiplier: number
    volatilityPick?: BonusVolatilityPickId
    consolationGc?: number
  }) => void
  /** When true, triggers compact in-cabinet Gamble Wheel + Volatility Pick on natural FS triggers (never on initial mount). */
  enableCabinetBonusEntry?: boolean
  cinemaMode?: boolean
  className?: string
  ariaLabel?: string
}

type MascotChoreographyState = 'idle' | 'tease' | 'attack' | 'celebrate' | 'near-miss' | 'win' | 'overdrive'
type MascotMood = 'idle' | 'tease' | 'celebrate' | 'near-miss' | 'win' | 'overdrive'
type WinTierId = 'big' | 'mega' | 'super' | 'epic'

type ExtendedSlotSymbol = SlotSymbolDefinition & {
  illustratedCharm?: boolean
  useIllustratedAsset?: boolean
}

type ExtendedSlotTemplate = SlotTemplate & {
  expandedWildAsset?: string
  mascotWinAsset?: string
  altBackdropAsset?: string
  altMascotAsset?: string
  supportsRealmToggle?: boolean
}

const RANK_LABELS = new Set(['10', 'J', 'Q', 'K', 'A'])
const SHRINE_KATANA_PROCEDURAL_SLOTS = new Set<string>(['ghostblade-strike', 'miko-spirit'])

function shouldUseProceduralRankCharm(
  symbol: SlotSymbolDefinition,
  templateId?: SlotTemplateId | string,
): boolean {
  const ext = symbol as ExtendedSlotSymbol
  if (ext.illustratedCharm || ext.useIllustratedAsset) {
    return false
  }
  if (symbol.proceduralRank === true) {
    return true
  }
  // Preserve ultra-crisp sakura/torii shrine-katana charms on ghostblade-strike & miko-spirit ONLY;
  // all other slots use their real engraved metallic slot-rank-*-{10,J,Q,K,A}.webp sprites (with procedural fallback on load error).
  if (
    templateId &&
    SHRINE_KATANA_PROCEDURAL_SLOTS.has(templateId) &&
    symbol.kind === 'regular' &&
    RANK_LABELS.has(symbol.label.toUpperCase())
  ) {
    return true
  }
  return false
}

type WinCelebrationState = {
  id: number
  roundKey: string
  targetAmount: number
  ratio: number
  targetTier: WinTierId
  isReplay: boolean
}

type CalloutStampState = {
  id: number
  label: string
  detail?: string
  primaryHex: string
  secondaryHex: string
}

type MascotAttackTarget = {
  x: number
  y: number
  col: number
  row: number
  colX: number
  colTopY: number
  colH: number
  w: number
  h: number
}

type MascotAttackState = {
  mechanic: SlotSignatureMechanic
  age: number
  duration: number
  seed: number
  primaryColor: number
  secondaryColor: number
  targets: MascotAttackTarget[]
}

type CinemaHudTelemetry = {
  waysToWin: number
  splitCount: number
  maxSplitFactor: number
  splitDirection: 'diagonal' | 'horizontal'
  orbTotal: number
  lastOrbs: number[]
  trailStep: number
  hwRespins: number
  hwLocked: number
  hwTotalValue: number
  hwActive: boolean
  chargeValue: number
  chargeMax: number
  chargeStage: number
  chargeModifier?: string
  spotCount: number
  peakSpotMult: number
  bookSymbolId: string | null
  duelCount: number
  lastDuelMult: number
  nudgeSteps: number
  nudgeMult: number
  syncedCount: number
  lanternCount: number
  maxLanternMult: number
  wheelMult: number | null
  sandstormActive: boolean
  cascadeMult: number
  lastWinAmount: number
  mysteryRevealed: boolean
}

type CellView = {
  container: Container
  panel: Graphics
  mask: Graphics
  label: Text
  badgeContainer: Container
  badgeBg: Graphics
  badgeText: Text
  coinContainer: Container
  coinBg: Graphics
  coinFlash: Graphics
  coinText: Text
  art: Sprite
  assetPath?: string
  baseArtScale: number
  symbolKind: SlotSymbolDefinition['kind']
  isLiving: boolean
  isImpact: boolean
  landedAt: number
  focusAlpha: number
}

type BurstParticle = {
  gfx: Graphics
  vx: number
  vy: number
  life: number
  maxLife: number
  gravity: number
  isCoin?: boolean
  isRing?: boolean
  spinPhase?: number
  spinSpeed?: number
  rotSpeed?: number
}

type AmbientParticle = {
  gfx: Graphics
  x: number
  y: number
  vx: number
  vy: number
  size: number
  phase: number
  speed: number
  baseAlpha: number
}

type FlyingMultiplierOrb = {
  container: Container
  p0x: number
  p0y: number
  p1x: number
  p1y: number
  p2x: number
  p2y: number
  delay: number
  duration: number
  age: number
  trailTimer: number
  value: number
  toSummitTower?: boolean
}

type FloatingWinPopup = {
  container: Container
  startX: number
  startY: number
  age: number
  duration: number
}

type CascadeVisualState = {
  pulseCells: Set<string>
  pulseScale: number
  pulseAlpha: number
  dropOffsets: Map<string, number>
  dropBounceScale?: Map<string, number>
}

type SpinState = {
  result: SlotEvaluation
  elapsed: number
  speed: SlotSpinSpeed
  stopped: boolean[]
  stopTimes: number[]
  slammed: boolean
  skipPostStop: boolean
  lastCycle: number[]
  preSpinGrid: string[][] | null
  colScrollPx: number[]
  colVelocityPx: number[]
  colStopStep: number[]
  colDecelStartPos: number[]
  colDecelStartTime: number[]
  colDecelEndPos: number[]
  colSpinSpeedRatio: number[]
  anticipationPlayedCols: Set<number>
  scatterSoundCols: Set<number>
  scatterSoundCount: number
  allStoppedAt: number | null
  postStopElapsed: number
  beat2Duration: number
  beat3Duration: number
  cascadeBurstPlayed: Set<number>
  cascadeBadgeStep: number
  cascadeBadgeAnim: number
  cascadeBadgeMult: number
  duelSlamPlayed: boolean
  duelSlamAtTime: number
  duelFlipTickTimer: number
  katanaSlashedCols: Set<number>
  holdCoinLockedCount: number
  orbLaunchIndex: number
  collectPlayed: boolean
  winLinePlayed: boolean
  winLockPulseTriggered: boolean
  signatureSfxPlayed: boolean
  bigHitImpactPlayed: boolean
  coinFountainSpawned: boolean
  winPopupsSpawned: boolean
  odometerTickTimer: number
  lastOdometerEmit: number
  orbsSpawnedSteps: Set<number>
  hasFlyingOrbs: boolean
  settleTime: number
  anticipationMoodSent: boolean
  teaseCols: number[]
  teaseTickTimer: number
  teaseTickCount: number
  teaseSparkTimer: number
  teaseLandedHit: boolean
  teaseFlashCol: number
  teaseFlashAge: number
  teaseFlashHit: boolean
  tensionDucked: boolean
  teaseStreamSent: boolean
  bonusPortalTriggered: boolean
  bonusPortalAge: number
  bonusPortalScatterCells: Array<[number, number]>
  cutInTriggered: boolean
  isReplay: boolean
}

type QueuedSpin = {
  speed?: SlotSpinSpeed
  options?: SpinSlotOptions
  replayEvaluation?: SlotEvaluation
}

type CabinetCornerStyle =
  | 'rivet'
  | 'dock'
  | 'saloon'
  | 'column'
  | 'equalizer'
  | 'chevron'
  | 'marquee'
  | 'cyber'
  | 'flame'
  | 'gothic'
  | 'hazard'
  | 'arcade'
  | 'torii'
  | 'forge'
  | 'candy'
  | 'arcane'

type CabinetThemeSpec = {
  backdropGradient: string
  bonusLighting: string
  bezelColor: number
  trimColor: number
  innerAccent: number
  cornerStyle: CabinetCornerStyle
}

const CABINET_THEME_STYLES: Record<SlotCabinetTheme, CabinetThemeSpec> = {
  'vault-steel': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #1e334b 0%, #0d1624 58%, #060a12 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(245, 200, 75, 0.34) 0%, rgba(180, 83, 9, 0.16) 55%, rgba(4, 7, 14, 0.55) 100%)',
    bezelColor: 0x1d2b3d,
    trimColor: 0xf5c84b,
    innerAccent: 0x94a3b8,
    cornerStyle: 'rivet',
  },
  'bayou-dock': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #164038 0%, #0b201c 58%, #050f0d 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(101, 224, 176, 0.30) 0%, rgba(255, 210, 77, 0.16) 55%, rgba(4, 12, 10, 0.55) 100%)',
    bezelColor: 0x1c352f,
    trimColor: 0x65e0b0,
    innerAccent: 0xffd24d,
    cornerStyle: 'dock',
  },
  'western-saloon': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #4a2a19 0%, #24130b 58%, #0e0704 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(246, 161, 65, 0.36) 0%, rgba(185, 28, 28, 0.22) 55%, rgba(12, 5, 3, 0.58) 100%)',
    bezelColor: 0x3b2214,
    trimColor: 0xf6a141,
    innerAccent: 0xffe3a1,
    cornerStyle: 'saloon',
  },
  'olympus-marble': {
    backdropGradient: 'radial-gradient(ellipse at 50% 20%, #2a3a54 0%, #141c2c 55%, #070b14 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 35%, rgba(251, 205, 91, 0.36) 0%, rgba(88, 184, 255, 0.22) 55%, rgba(5, 9, 18, 0.54) 100%)',
    bezelColor: 0x263142,
    trimColor: 0xfbcd5b,
    innerAccent: 0x9dd7ff,
    cornerStyle: 'column',
  },
  'rock-equalizer': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #3a154b 0%, #190c26 56%, #090512 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 40%, rgba(255, 95, 183, 0.36) 0%, rgba(76, 201, 240, 0.20) 55%, rgba(9, 4, 18, 0.56) 100%)',
    bezelColor: 0x2a1238,
    trimColor: 0xff5fb7,
    innerAccent: 0x4cc9f0,
    cornerStyle: 'equalizer',
  },
  'egypt-sandstone': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #4a3019 0%, #23160c 58%, #0e0905 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 40%, rgba(255, 207, 90, 0.38) 0%, rgba(217, 119, 6, 0.20) 55%, rgba(12, 7, 3, 0.56) 100%)',
    bezelColor: 0x362417,
    trimColor: 0xffcf5a,
    innerAccent: 0x55d79b,
    cornerStyle: 'chevron',
  },
  'vegas-chrome': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #4b182d 0%, #230c18 58%, #0d050a 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(255, 209, 102, 0.36) 0%, rgba(255, 107, 107, 0.22) 55%, rgba(12, 4, 8, 0.56) 100%)',
    bezelColor: 0x331624,
    trimColor: 0xffd166,
    innerAccent: 0xff6b6b,
    cornerStyle: 'marquee',
  },
  'cyber-katana': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #113452 0%, #091a2d 56%, #040b14 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(76, 201, 240, 0.34) 0%, rgba(220, 38, 38, 0.20) 56%, rgba(3, 8, 16, 0.56) 100%)',
    bezelColor: 0x10253a,
    trimColor: 0x4cc9f0,
    innerAccent: 0x9ce8ff,
    cornerStyle: 'cyber',
  },
  'phoenix-flame': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #521f0e 0%, #280d06 58%, #100503 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 40%, rgba(255, 107, 58, 0.40) 0%, rgba(251, 191, 36, 0.20) 55%, rgba(14, 4, 2, 0.56) 100%)',
    bezelColor: 0x3a170c,
    trimColor: 0xff6b3a,
    innerAccent: 0xffbd54,
    cornerStyle: 'flame',
  },
  'gothic-manor': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #311d4d 0%, #170d26 58%, #090512 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 40%, rgba(164, 124, 255, 0.36) 0%, rgba(190, 24, 93, 0.20) 55%, rgba(8, 4, 16, 0.58) 100%)',
    bezelColor: 0x241738,
    trimColor: 0xa47cff,
    innerAccent: 0xe28aff,
    cornerStyle: 'gothic',
  },
  'iron-arena': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #442b20 0%, #20130e 58%, #0c0705 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(255, 123, 58, 0.38) 0%, rgba(220, 38, 38, 0.22) 55%, rgba(12, 6, 4, 0.58) 100%)',
    bezelColor: 0x31231c,
    trimColor: 0xff7b3a,
    innerAccent: 0xffbb62,
    cornerStyle: 'hazard',
  },
  'arcade-coop': {
    backdropGradient: 'radial-gradient(ellipse at 50% 24%, #4a341b 0%, #24190d 58%, #0e0a05 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(255, 209, 102, 0.36) 0%, rgba(255, 157, 77, 0.20) 55%, rgba(12, 8, 4, 0.54) 100%)',
    bezelColor: 0x382817,
    trimColor: 0xffd166,
    innerAccent: 0xff9d4d,
    cornerStyle: 'arcade',
  },
  'dojo-torii': {
    backdropGradient: 'radial-gradient(ellipse at 50% 24%, #471d3c 0%, #210e20 58%, #0c050d 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(255, 141, 180, 0.36) 0%, rgba(213, 155, 255, 0.22) 55%, rgba(12, 4, 12, 0.56) 100%)',
    bezelColor: 0x34172f,
    trimColor: 0xff8db4,
    innerAccent: 0xd59bff,
    cornerStyle: 'torii',
  },
  'forge-ember': {
    backdropGradient: 'radial-gradient(ellipse at 50% 24%, #4b2314 0%, #23100a 58%, #0e0604 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 42%, rgba(255, 174, 68, 0.38) 0%, rgba(239, 68, 68, 0.22) 55%, rgba(12, 5, 3, 0.56) 100%)',
    bezelColor: 0x341b13,
    trimColor: 0xffae44,
    innerAccent: 0xff633b,
    cornerStyle: 'forge',
  },
  'candy-cloud': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #471d4d 0%, #230f2b 58%, #0e0614 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 40%, rgba(255, 102, 196, 0.36) 0%, rgba(101, 231, 255, 0.22) 55%, rgba(12, 5, 18, 0.54) 100%)',
    bezelColor: 0x36193f,
    trimColor: 0xff66c4,
    innerAccent: 0x65e7ff,
    cornerStyle: 'candy',
  },
  'arcane-tome': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #311a54 0%, #160c29 58%, #080412 100%)',
    bonusLighting: 'radial-gradient(ellipse at 50% 40%, rgba(192, 132, 252, 0.38) 0%, rgba(245, 208, 254, 0.18) 55%, rgba(8, 4, 18, 0.56) 100%)',
    bezelColor: 0x24153d,
    trimColor: 0xc084fc,
    innerAccent: 0xf5d0fe,
    cornerStyle: 'arcane',
  },
}

const CINEMA_VIGNETTE = 'radial-gradient(ellipse at center, transparent 42%, rgba(4, 7, 14, 0.68) 100%)'

type Beat4ThemeSkinId =
  | 'arena-ko'
  | 'western-saloon'
  | 'olympus-thunder'
  | 'neon-vegas'
  | 'royal-gold'

interface Beat4ThemeSkin {
  id: Beat4ThemeSkinId
  flavorTag: string
  sunbeamHex: string
  secondaryHex: string
  sparkPrimary: number
  sparkSecondary: number
  backdropOverlay: string
}

function getBeat4ThemeSkin(templateId: SlotTemplateId | string): Beat4ThemeSkin {
  if (templateId === 'iron-fist') {
    return {
      id: 'arena-ko',
      flavorTag: 'ARENA KO',
      sunbeamHex: '#ff4d2e',
      secondaryHex: '#ff922b',
      sparkPrimary: 0xff4d2e,
      sparkSecondary: 0xffb703,
      backdropOverlay:
        'radial-gradient(circle at 20% 20%, rgba(255, 77, 46, 0.34) 0%, transparent 45%), radial-gradient(circle at 80% 20%, rgba(255, 146, 43, 0.32) 0%, transparent 45%)',
    }
  }
  if (templateId === 'wanted-revelation') {
    return {
      id: 'western-saloon',
      flavorTag: 'WANTED BOUNTY',
      sunbeamHex: '#f6a141',
      secondaryHex: '#ffd43b',
      sparkPrimary: 0xf6a141,
      sparkSecondary: 0xfff3bf,
      backdropOverlay:
        'radial-gradient(ellipse at 50% 45%, rgba(246, 161, 65, 0.28) 0%, rgba(120, 45, 12, 0.22) 55%, transparent 80%)',
    }
  }
  if (templateId === 'gates-ascent') {
    return {
      id: 'olympus-thunder',
      flavorTag: 'OLYMPUS THUNDER',
      sunbeamHex: '#38bdf8',
      secondaryHex: '#fbcd5b',
      sparkPrimary: 0x38bdf8,
      sparkSecondary: 0xfbcd5b,
      backdropOverlay:
        'radial-gradient(ellipse at 50% 35%, rgba(56, 189, 248, 0.32) 0%, rgba(251, 205, 91, 0.16) 52%, transparent 80%)',
    }
  }
  if (templateId === 'bars') {
    return {
      id: 'neon-vegas',
      flavorTag: 'VEGAS LASER',
      sunbeamHex: '#ff4fd8',
      secondaryHex: '#ffd166',
      sparkPrimary: 0xff4fd8,
      sparkSecondary: 0x38bdf8,
      backdropOverlay:
        'linear-gradient(125deg, rgba(255, 79, 216, 0.20) 0%, transparent 38%, rgba(56, 189, 248, 0.20) 64%, transparent 100%)',
    }
  }
  return {
    id: 'royal-gold',
    flavorTag: 'ROYAL GOLD',
    sunbeamHex: '#ffd43b',
    secondaryHex: '#fff3bf',
    sparkPrimary: 0xffd43b,
    sparkSecondary: 0xfff3bf,
    backdropOverlay:
      'radial-gradient(ellipse at 50% 45%, rgba(255, 212, 59, 0.24) 0%, transparent 72%)',
  }
}

function isCoarseOrMobileDevice(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768)
}

const WIN_TIER_META: Record<
  WinTierId,
  { label: string; sublabel: string; grad: string; border: string; glow: string; badgeBg: string }
> = {
  big: {
    label: 'BIG WIN',
    sublabel: 'GOLDEN HIT',
    grad: 'linear-gradient(180deg, #fff9db 0%, #ffd43b 48%, #f59f00 100%)',
    border: '#ffd43b',
    glow: 'rgba(255, 212, 59, 0.55)',
    badgeBg: 'rgba(30, 20, 6, 0.90)',
  },
  mega: {
    label: 'MEGA WIN',
    sublabel: 'BLAZING STREAK',
    grad: 'linear-gradient(180deg, #fff3bf 0%, #ff922b 52%, #e8590c 100%)',
    border: '#ff922b',
    glow: 'rgba(255, 146, 43, 0.62)',
    badgeBg: 'rgba(36, 12, 6, 0.92)',
  },
  super: {
    label: 'SUPER WIN',
    sublabel: 'ELECTRIC SURGE',
    grad: 'linear-gradient(180deg, #ffdeeb 0%, #f06595 45%, #ae3ec9 100%)',
    border: '#f06595',
    glow: 'rgba(240, 101, 149, 0.68)',
    badgeBg: 'rgba(32, 8, 28, 0.92)',
  },
  epic: {
    label: 'EPIC WIN',
    sublabel: 'MYTHIC JACKPOT',
    grad: 'linear-gradient(180deg, #ffffff 0%, #99e9f2 32%, #ffd43b 68%, #ff6b6b 100%)',
    border: '#99e9f2',
    glow: 'rgba(153, 233, 242, 0.72)',
    badgeBg: 'rgba(12, 16, 36, 0.94)',
  },
}

const MECHANIC_CALLOUT_META: Record<
  SlotSignatureMechanic,
  { label: string; primaryHex: string; secondaryHex: string; primaryNum: number; secondaryNum: number }
> = {
  'katana-xsplit': {
    label: 'KATANA xSPLIT!',
    primaryHex: '#38bdf8',
    secondaryHex: '#e0f2fe',
    primaryNum: 0x38bdf8,
    secondaryNum: 0xe0f2fe,
  },
  'orb-accumulator': {
    label: 'THUNDER ORB!',
    primaryHex: '#a855f7',
    secondaryHex: '#fbcd5b',
    primaryNum: 0xa855f7,
    secondaryNum: 0xfbcd5b,
  },
  'duel-vs': {
    label: 'VS DUEL!',
    primaryHex: '#f59e0b',
    secondaryHex: '#fb7185',
    primaryNum: 0xf59e0b,
    secondaryNum: 0xfef08a,
  },
  'hold-and-win': {
    label: 'VAULT LOCKED!',
    primaryHex: '#34d399',
    secondaryHex: '#f5c84b',
    primaryNum: 0x10b981,
    secondaryNum: 0x6ee7b7,
  },
  'book-expand': {
    label: 'BOOK EXPAND!',
    primaryHex: '#fbcd5b',
    secondaryHex: '#34d399',
    primaryNum: 0xfbcd5b,
    secondaryNum: 0x34d399,
  },
  'megaways-tracker': {
    label: 'MEGAWAYS MYSTERY!',
    primaryHex: '#ff8a3d',
    secondaryHex: '#ffd43b',
    primaryNum: 0xff6b3a,
    secondaryNum: 0xffd43b,
  },
  'collector-trail': {
    label: 'BIG CATCH!',
    primaryHex: '#2dd4bf',
    secondaryHex: '#ffd24d',
    primaryNum: 0x2dd4bf,
    secondaryNum: 0xffd24d,
  },
  'xnudge-express': {
    label: 'xNUDGE EXPRESS!',
    primaryHex: '#f59e0b',
    secondaryHex: '#fff3bf',
    primaryNum: 0xf59e0b,
    secondaryNum: 0xfff3bf,
  },
  'thunder-sync': {
    label: 'THUNDER SYNC!',
    primaryHex: '#38bdf8',
    secondaryHex: '#93c5fd',
    primaryNum: 0x38bdf8,
    secondaryNum: 0xe0f2fe,
  },
  'charge-meter': {
    label: 'OVERDRIVE!',
    primaryHex: '#ff5fb7',
    secondaryHex: '#4cc9f0',
    primaryNum: 0xff5fb7,
    secondaryNum: 0x4cc9f0,
  },
  'multiplier-spots': {
    label: 'CANDY SPOTS!',
    primaryHex: '#ff66c4',
    secondaryHex: '#65e7ff',
    primaryNum: 0xff66c4,
    secondaryNum: 0x65e7ff,
  },
  'roaming-lanterns': {
    label: 'LANTERN WILD!',
    primaryHex: '#ff8db4',
    secondaryHex: '#d59bff',
    primaryNum: 0xff8db4,
    secondaryNum: 0xd59bff,
  },
  'sandstorm-chain': {
    label: 'SANDSTORM!',
    primaryHex: '#f59e0b',
    secondaryHex: '#fde68a',
    primaryNum: 0xf59e0b,
    secondaryNum: 0xfde68a,
  },
  'vegas-wheel': {
    label: 'VEGAS WHEEL!',
    primaryHex: '#ffd166',
    secondaryHex: '#ff6b6b',
    primaryNum: 0xffd166,
    secondaryNum: 0xff6b6b,
  },
  'cluster-jumping-wilds': {
    label: 'PRISM SYNERGY!',
    primaryHex: '#38bdf8',
    secondaryHex: '#e879f9',
    primaryNum: 0x38bdf8,
    secondaryNum: 0xe879f9,
  },
  'xbomb-row-shatter': {
    label: 'xBOMB SHATTER!',
    primaryHex: '#f97316',
    secondaryHex: '#fbbf24',
    primaryNum: 0xf97316,
    secondaryNum: 0xfbbf24,
  },
  'gold-plated-ways': {
    label: 'GOLD → WILD!',
    primaryHex: '#34d399',
    secondaryHex: '#fbbf24',
    primaryNum: 0x34d399,
    secondaryNum: 0xfbbf24,
  },
}

const speedDurations: Record<SlotSpinSpeed, number> = {
  normal: 1.75,
  turbo: 0.72,
  'super-turbo': 0.2,
  instant: 0,
}
const TEASE_STAGGER_NORMAL = 0.65
const TEASE_STAGGER_TURBO = 0.18
const TEASE_STAGGER_SUPER_TURBO = 0.04

function computeTeaseCols(template: SlotTemplate, result: SlotEvaluation): number[] {
  const scatterIds = new Set(
    template.symbols.filter((s) => s.kind === 'scatter').map((s) => s.id),
  )
  const teaseSet = new Set<number>()
  if (scatterIds.size > 0) {
    let seenScatters = 0
    for (let col = 0; col < template.reels; col += 1) {
      if (seenScatters >= 2) {
        teaseSet.add(col)
      }
      const activeH = Math.min(
        result.reelHeights?.[col] ?? template.rows,
        result.grid[col]?.length ?? template.rows,
      )
      for (let row = 0; row < activeH; row += 1) {
        if (scatterIds.has(result.grid[col]?.[row] ?? '')) {
          seenScatters += 1
        }
      }
    }
  }
  for (const col of result.anticipationReels ?? []) {
    if (col >= 0 && col < template.reels) {
      teaseSet.add(col)
    }
  }
  return Array.from(teaseSet).sort((a, b) => a - b)
}
const ASSET_CACHE_BUST = '?v=2120'
const DUEL_FLIP_CYCLE = [2, 5, 10, 25, 3, 15, 50, 8] as const
const MULTIPLIER_ORB_VALUES = [2, 5, 10, 25, 50] as const
const VEGAS_WHEEL_WEDGES = [2, 3, 5, 8, 10, 15, 25] as const
const AMBIENT_COUNT = 32
const symbolColor = (index: number) => [0xf5c451, 0x63d7c4, 0xf59e0b, 0x93c5fd, 0xc4b5fd, 0xfda4af][index % 6]

function withAssetVersion(url: string): string {
  if (!url || url.startsWith('procedural:') || url.includes('?')) return url
  return `${url}${ASSET_CACHE_BUST}`
}

const MASCOT_CELEBRATE_CALLOUTS: Partial<Record<SlotSignatureMechanic, string>> = {
  'duel-vs': 'SHOWDOWN!',
  'orb-accumulator': 'ZEUS STRIKES!',
  'hold-and-win': 'VAULT CRACKED!',
  'katana-xsplit': 'KATANA SLICE!',
  'book-expand': 'BOOK AWAKENS!',
  'collector-trail': 'BIG CATCH!',
  'megaways-tracker': 'MEGA WAYS!',
  'xnudge-express': 'FULL STEAM!',
  'thunder-sync': 'THUNDER LOCK!',
  'charge-meter': 'OVERDRIVE!',
  'multiplier-spots': 'SUGAR RUSH!',
  'roaming-lanterns': 'SPIRIT BLESSING!',
  'sandstorm-chain': 'PHARAOH FURY!',
  'vegas-wheel': 'VEGAS GOLD!',
  'cluster-jumping-wilds': 'WILD JUMPED → 8×!',
  'xbomb-row-shatter': 'ROW SHATTERED! 46,656 WAYS!',
  'gold-plated-ways': 'GOLD → WILD! 10× LANTERN!',
}

const MASCOT_IDLE_SPARKS: ReadonlyArray<{ leftPct: number; bottomPct: number; size: number; delaySec: number; durationSec: number }> =
  Array.from({ length: 6 }, (_, idx) => {
    const angle = (idx + 1) * 1.18
    return {
      leftPct: 16 + Math.round(((Math.sin(angle * 2.1) + 1) * 0.5) * 68),
      bottomPct: 14 + idx * 11,
      size: 4 + (idx % 3) * 2,
      delaySec: Number(((idx * 0.55) % 2.8).toFixed(2)),
      durationSec: Number((2.4 + (idx % 3) * 0.65).toFixed(2)),
    }
  })

const MASCOT_HYPE_CALLOUTS: Partial<Record<SlotSignatureMechanic, readonly string[]>> = {
  'duel-vs': ["LET'S RIDE!", 'LOCKED & LOADED!', 'DRAW AT DAWN!'],
  'orb-accumulator': ['FEEL THE THUNDER!', 'FORTUNE FAVORS US!', 'OLYMPUS RISES!'],
  'hold-and-win': ['VAULT READY!', 'LOCKED & LOADED!', 'CRACK THE SAFE!'],
  'katana-xsplit': ['LOCKED & LOADED!', 'RAZOR SHARP!', 'FORTUNE FAVORS US!'],
  'book-expand': ['FORTUNE FAVORS US!', 'TURN THE PAGE!', 'ANCIENT POWER!'],
  'collector-trail': ["LET'S RIDE!", 'BIG CATCH AHEAD!', 'FORTUNE FAVORS US!'],
  'megaways-tracker': ["LET'S RIDE!", 'MAX WAYS READY!', 'FORTUNE FAVORS US!'],
  'xnudge-express': ["LET'S RIDE!", 'FULL STEAM AHEAD!', 'LOCKED & LOADED!'],
  'thunder-sync': ['FEEL THE THUNDER!', 'SYNCED & READY!', 'LOCKED & LOADED!'],
  'charge-meter': ['FEEL THE THUNDER!', 'LOCKED & LOADED!', 'MAX CHARGE!'],
  'multiplier-spots': ['FORTUNE FAVORS US!', 'SWEET STREAK!', "LET'S RIDE!"],
  'roaming-lanterns': ['FORTUNE FAVORS US!', 'SPIRITS ALIGNED!', 'GLOW BRIGHT!'],
  'sandstorm-chain': ['FORTUNE FAVORS US!', 'SANDS SHIFTING!', 'VAULT READY!'],
  'vegas-wheel': ["LET'S RIDE!", 'SPIN FOR GOLD!', 'FORTUNE FAVORS US!'],
  'cluster-jumping-wilds': ['HOP & DOUBLE!', 'WILD JUMPED → 8×!', 'CRYSTAL CASCADE!'],
  'xbomb-row-shatter': ['BLOW THE LOCKS!', 'ROW SHATTERED! 46,656 WAYS!', 'SHATTER ALL ROWS!'],
  'gold-plated-ways': ['GOLD → WILD! 10× LANTERN!', '2,000 WAYS READY!', 'IMPERIAL LANTERN TRAIL!'],
}

const DEFAULT_MASCOT_HYPE_CALLOUTS: readonly string[] = [
  "LET'S RIDE!",
  'FEEL THE THUNDER!',
  'LOCKED & LOADED!',
  'VAULT READY!',
  'FORTUNE FAVORS US!',
]

function getMascotHypeCallout(mechanic: SlotSignatureMechanic, tapIndex: number): string {
  const pool = MASCOT_HYPE_CALLOUTS[mechanic] ?? DEFAULT_MASCOT_HYPE_CALLOUTS
  return pool[Math.abs(tapIndex) % pool.length] ?? "LET'S RIDE!"
}

function getMascotCelebrateCallout(mechanic: SlotSignatureMechanic): string {
  return MASCOT_CELEBRATE_CALLOUTS[mechanic] ?? 'JACKPOT!'
}

function tierForRatio(ratio: number): WinTierId | null {
  const spec = classifyWinTier(ratio)
  if (!spec || spec.tier === 'nice') return null
  return spec.tier
}

function computeBeat2Duration(template: SlotTemplate, res: SlotEvaluation, speed: SlotSpinSpeed): number {
  if (speed === 'instant') return 0
  if (speed === 'super-turbo') {
    const hasBonusPortal = res.freeSpinsAwarded > 0 || (res.bonusTriggered && res.scatterCount >= 3)
    return hasBonusPortal ? 0.24 : 0.12
  }
  const isTurbo = speed === 'turbo'
  const sig = template.signatureMechanic
  const hasBonusPortal = res.freeSpinsAwarded > 0 || (res.bonusTriggered && res.scatterCount >= 3)
  const portalFloor = hasBonusPortal ? (isTurbo ? 0.62 : 1.18) : 0
  if (sig === 'duel-vs' && ((res.duelShowdowns?.length ?? 0) > 0 || res.duelMultipliers.length > 0)) {
    return Math.max(portalFloor, isTurbo ? 0.55 : 1.18)
  }
  if (sig === 'orb-accumulator' && (res.multiplierOrbs?.length ?? 0) > 0) {
    const count = res.multiplierOrbs!.length
    return Math.max(portalFloor, isTurbo ? 0.55 : Math.min(1.4, 0.52 + count * 0.22))
  }
  if (sig === 'katana-xsplit' && (res.splitCells?.length ?? 0) > 0) {
    const distinctCols = new Set(res.splitCells!.map((sc) => sc.col)).size
    return isTurbo ? 0.55 : Math.min(1.35, 0.48 + distinctCols * 0.18)
  }
  if (sig === 'hold-and-win' && (res.holdAndWin?.triggered || res.collectedValues.length > 0)) {
    const coinCount = res.holdAndWin?.lockedCoins.length ?? res.collectedValues.length
    return isTurbo ? 0.55 : Math.min(1.35, 0.46 + Math.min(6, coinCount) * 0.16)
  }
  const hasOtherFeature =
    (res.bookExpandedReels?.length ?? 0) > 0 ||
    (res.nudgeReels?.length ?? 0) > 0 ||
    (res.syncedReels?.length ?? 0) >= 2 ||
    Boolean(res.bonusWheelMultiplier) ||
    Boolean(res.sandstormTriggered) ||
    Boolean(res.mysteryRevealedSymbolId) ||
    (res.chargeMeter?.stage ?? 0) > 0 ||
    (res.goldWildFlips?.length ?? 0) > 0 ||
    res.collectorTotal > 0 ||
    res.duelMultipliers.length > 0
  if (hasOtherFeature) {
    return Math.max(portalFloor, isTurbo ? 0.52 : 1.02)
  }
  return Math.max(portalFloor, isTurbo ? 0.18 : 0.26)
}

function computeBeat3Duration(res: SlotEvaluation, speed: SlotSpinSpeed): number {
  if (speed === 'instant' || res.totalPayout <= 0) return 0
  if (speed === 'super-turbo') return 0.2
  const multRatio = res.stake > 0 ? res.totalPayout / res.stake : 1
  const normalDur = Math.min(2.6, Math.max(1.1, 1.1 + Math.log2(Math.max(1, multRatio)) * 0.32))
  return speed === 'turbo' ? Math.min(1.2, Math.max(0.55, normalDur * 0.48)) : normalDur
}

function formatGc(value: number): string {
  if (value >= 10000) return `${value.toLocaleString(undefined, { maximumFractionDigits: 0 })} GC`
  return `${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} GC`
}

function hexColor(color: number): string {
  return `#${Math.max(0, Math.min(0xffffff, Math.floor(color))).toString(16).padStart(6, '0')}`
}

function parseHexToNum(hex: string, fallback: number): number {
  const clean = hex.replace('#', '')
  const parsed = Number.parseInt(clean, 16)
  return Number.isFinite(parsed) ? parsed : fallback
}

function deterministicUnit(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return s - Math.floor(s)
}

function getColumnHeights(result: SlotEvaluation): number[] {
  return (result as SlotEvaluation & { columnHeights?: number[] }).columnHeights ?? result.reelHeights
}

/** True easeOutBack spring overshoot for crisp tactile reel stops & cascade landings. */
function easeOutBack(t: number, overshoot = 1.70158): number {
  const u = Math.max(0, Math.min(1, t))
  const c3 = overshoot + 1
  return 1 + c3 * Math.pow(u - 1, 3) + overshoot * Math.pow(u - 1, 2)
}

function easeOutBackSubtle(t: number): number {
  return easeOutBack(t, 1.15)
}

function computeCascadeDropMap(
  prevWinningCells: Array<[number, number]>,
  heights: number[],
  reels: number,
  defaultRows: number,
  getColCellH: (col: number, h: number[]) => number,
  gap: number,
): Map<string, number> {
  const removed = new Set(prevWinningCells.map(([c, r]) => `${c}:${r}`))
  const drops = new Map<string, number>()

  for (let col = 0; col < reels; col += 1) {
    const activeH = heights[col] ?? defaultRows
    const dynH = getColCellH(col, heights)
    const rowStride = dynH + gap
    const survivors: number[] = []
    for (let row = 0; row < activeH; row += 1) {
      if (!removed.has(`${col}:${row}`)) survivors.push(row)
    }
    const missing = activeH - survivors.length
    if (missing <= 0) continue

    for (let newRow = 0; newRow < activeH; newRow += 1) {
      if (newRow < missing) {
        drops.set(`${col}:${newRow}`, (missing + 0.65) * rowStride)
      } else {
        const oldRow = survivors[newRow - missing]
        const fallRows = newRow - oldRow
        if (fallRows > 0) {
          drops.set(`${col}:${newRow}`, fallRows * rowStride)
        }
      }
    }
  }
  return drops
}

type RankPlateStyleFamily =
  | 'shrine-katana'
  | 'rock-equalizer'
  | 'olympus-marble'
  | 'deco-shield'
  | 'carved-cartouche'
  | 'candy-pillow'
  | 'forged-frontier'

function resolveRankPlateStyleFamily(cabinetTheme: SlotCabinetTheme): RankPlateStyleFamily {
  switch (cabinetTheme) {
    case 'dojo-torii':
    case 'cyber-katana':
      return 'shrine-katana'
    case 'rock-equalizer':
      return 'rock-equalizer'
    case 'olympus-marble':
      return 'olympus-marble'
    case 'vault-steel':
    case 'vegas-chrome':
    case 'iron-arena':
      return 'deco-shield'
    case 'egypt-sandstone':
    case 'arcane-tome':
      return 'carved-cartouche'
    case 'candy-cloud':
    case 'arcade-coop':
      return 'candy-pillow'
    case 'western-saloon':
    case 'bayou-dock':
    case 'phoenix-flame':
    case 'forge-ember':
    case 'gothic-manor':
      return 'forged-frontier'
  }
}

type CanonicalRankKey = '10' | 'J' | 'Q' | 'K' | 'A'

function normalizeRankKey(label: string): CanonicalRankKey {
  const up = label.trim().toUpperCase()
  if (up === '10' || up === 'J' || up === 'Q' || up === 'K' || up === 'A') return up
  return 'A'
}

/**
 * Draws lush 3D-shaded illustrated theme artifacts/charms for every low-pay rank (10/J/Q/K/A)
 * across all 16 cabinet themes (7 distinct art families × 5 bespoke rank silhouettes = 35 charms),
 * with a sleek compact metallic micro-badge in the bottom-right corner so 85% of every tile is
 * vibrant illustrated gem/artifact artwork instead of boring giant letters.
 */
function createProceduralRankTexture(
  label: string,
  atm: SlotAtmosphere,
  cabinetTheme: SlotCabinetTheme,
): Texture {
  if (typeof document === 'undefined') return Texture.WHITE
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return Texture.WHITE

  const rimHex = hexColor(atm.rim)
  const glowHex = hexColor(atm.glow)
  const hiHex = hexColor(atm.highlight)
  const deepHex = hexColor(atm.surfaceDeep)
  const themeSpec = CABINET_THEME_STYLES[cabinetTheme] ?? CABINET_THEME_STYLES['vault-steel']
  const trimHex = hexColor(themeSpec.trimColor)
  const accentHex = hexColor(themeSpec.innerAccent)
  const family = resolveRankPlateStyleFamily(cabinetTheme)
  const rank = normalizeRankKey(label)
  const isCyber = cabinetTheme === 'cyber-katana'
  const isArcane = cabinetTheme === 'arcane-tome'
  const isArcade = cabinetTheme === 'arcade-coop'

  ctx.clearRect(0, 0, size, size)

  const traceNotchedCrest = (p: number, notch: number) => {
    const s = size
    ctx.beginPath()
    ctx.moveTo(p + notch, p)
    ctx.lineTo(s - p - notch, p)
    ctx.lineTo(s - p - notch, p + notch)
    ctx.lineTo(s - p, p + notch)
    ctx.lineTo(s - p, s - p - notch)
    ctx.lineTo(s - p - notch, s - p - notch)
    ctx.lineTo(s - p - notch, s - p)
    ctx.lineTo(p + notch, s - p)
    ctx.lineTo(p + notch, s - p - notch)
    ctx.lineTo(p, s - p - notch)
    ctx.lineTo(p, p + notch)
    ctx.lineTo(p + notch, p + notch)
    ctx.closePath()
  }

  const traceOctagon = (p: number, cut: number) => {
    const s = size
    ctx.beginPath()
    ctx.moveTo(p + cut, p)
    ctx.lineTo(s - p - cut, p)
    ctx.lineTo(s - p, p + cut)
    ctx.lineTo(s - p, s - p - cut)
    ctx.lineTo(s - p - cut, s - p)
    ctx.lineTo(p + cut, s - p)
    ctx.lineTo(p, s - p - cut)
    ctx.lineTo(p, p + cut)
    ctx.closePath()
  }

  const traceFrontierCrest = (p: number, spur: number) => {
    const s = size
    const mid = s * 0.5
    ctx.beginPath()
    ctx.moveTo(p + spur * 1.45, p + 4)
    ctx.lineTo(mid, p)
    ctx.lineTo(s - p - spur * 1.45, p + 4)
    ctx.lineTo(s - p - spur * 0.55, p + spur * 0.55)
    ctx.lineTo(s - p, p + spur * 1.45)
    ctx.lineTo(s - p - 4, mid)
    ctx.lineTo(s - p, s - p - spur * 1.45)
    ctx.lineTo(s - p - spur * 0.55, s - p - spur * 0.55)
    ctx.lineTo(s - p - spur * 1.45, s - p - 4)
    ctx.lineTo(mid, s - p)
    ctx.lineTo(p + spur * 1.45, s - p - 4)
    ctx.lineTo(p + spur * 0.55, s - p - spur * 0.55)
    ctx.lineTo(p, s - p - spur * 1.45)
    ctx.lineTo(p + 4, mid)
    ctx.lineTo(p, p + spur * 1.45)
    ctx.lineTo(p + spur * 0.55, p + spur * 0.55)
    ctx.closePath()
  }

  const drawDiamond = (dx: number, dy: number, rx: number, ry: number, fill: string, stroke?: string) => {
    ctx.beginPath()
    ctx.moveTo(dx, dy - ry)
    ctx.lineTo(dx + rx, dy)
    ctx.lineTo(dx, dy + ry)
    ctx.lineTo(dx - rx, dy)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    if (stroke) {
      ctx.lineWidth = 1.6
      ctx.strokeStyle = stroke
      ctx.stroke()
    }
  }

  const drawFourPointSpark = (sx: number, sy: number, r: number, color: string) => {
    const inner = r * 0.27
    ctx.beginPath()
    ctx.moveTo(sx, sy - r)
    ctx.lineTo(sx + inner, sy - inner)
    ctx.lineTo(sx + r, sy)
    ctx.lineTo(sx + inner, sy + inner)
    ctx.lineTo(sx, sy + r)
    ctx.lineTo(sx - inner, sy + inner)
    ctx.lineTo(sx - r, sy)
    ctx.lineTo(sx - inner, sy - inner)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }

  const drawHeartPath = (cx: number, cy: number, s: number) => {
    ctx.beginPath()
    ctx.moveTo(cx, cy + s * 0.88)
    ctx.bezierCurveTo(cx - s * 1.15, cy + s * 0.22, cx - s * 1.12, cy - s * 0.72, cx - s * 0.48, cy - s * 0.78)
    ctx.bezierCurveTo(cx - s * 0.14, cy - s * 0.82, cx, cy - s * 0.46, cx, cy - s * 0.34)
    ctx.bezierCurveTo(cx, cy - s * 0.46, cx + s * 0.14, cy - s * 0.82, cx + s * 0.48, cy - s * 0.78)
    ctx.bezierCurveTo(cx + s * 1.12, cy - s * 0.72, cx + s * 1.15, cy + s * 0.22, cx, cy + s * 0.88)
    ctx.closePath()
  }

  const drawStarPath = (cx: number, cy: number, points: number, outerR: number, innerR: number, rot = -Math.PI / 2) => {
    ctx.beginPath()
    for (let i = 0; i < points * 2; i += 1) {
      const ang = rot + (i * Math.PI) / points
      const rad = i % 2 === 0 ? outerR : innerR
      const px = cx + Math.cos(ang) * rad
      const py = cy + Math.sin(ang) * rad
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
  }

  // ── LAYER 1: SCULPTED THEME MEDALLION BACKING FRAME ──────────────────────────
  const aura = ctx.createRadialGradient(128, 126, 20, 128, 126, 122)
  aura.addColorStop(0, `${glowHex}54`)
  aura.addColorStop(0.65, `${rimHex}20`)
  aura.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = aura
  ctx.beginPath()
  ctx.moveTo(128 + 122, 126)
  ctx.arc(128, 126, 122, 0, Math.PI * 2)
  ctx.fill()

  if (family === 'shrine-katana') {
    const lacquerTop = isCyber ? '#102844' : '#3a1228'
    const lacquerBot = isCyber ? '#040914' : '#0f050d'
    const edgeGlow = isCyber ? '#7dd3fc' : '#ffb3d1'
    const barGold = isCyber ? '#4cc9f0' : '#f7d070'

    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceNotchedCrest(14, 20)
    const bodyGrad = ctx.createLinearGradient(18, 14, 238, 242)
    bodyGrad.addColorStop(0, lacquerTop)
    bodyGrad.addColorStop(0.55, deepHex)
    bodyGrad.addColorStop(1, lacquerBot)
    ctx.fillStyle = bodyGrad
    ctx.fill()
    ctx.restore()

    ctx.save()
    traceNotchedCrest(14, 20)
    ctx.clip()
    const innerHalo = ctx.createRadialGradient(122, 118, 12, 124, 122, 104)
    innerHalo.addColorStop(0, isCyber ? 'rgba(56,189,248,0.22)' : 'rgba(255,141,180,0.24)')
    innerHalo.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = innerHalo
    ctx.fillRect(0, 0, size, size)
    ctx.restore()

    traceNotchedCrest(14, 20)
    const rimGrad = ctx.createLinearGradient(14, 14, 242, 242)
    rimGrad.addColorStop(0, '#fff7e6')
    rimGrad.addColorStop(0.35, barGold)
    rimGrad.addColorStop(0.7, rimHex)
    rimGrad.addColorStop(1, accentHex)
    ctx.lineWidth = 6
    ctx.strokeStyle = rimGrad
    ctx.stroke()

    traceNotchedCrest(22, 16)
    ctx.lineWidth = 1.6
    ctx.strokeStyle = `${edgeGlow}aa`
    ctx.stroke()
    drawDiamond(128, 16, 8, 5, edgeGlow, '#fffbeb')
  } else if (family === 'rock-equalizer') {
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceOctagon(14, 28)
    const stageGrad = ctx.createLinearGradient(16, 14, 240, 242)
    stageGrad.addColorStop(0, '#2a1040')
    stageGrad.addColorStop(0.52, '#130824')
    stageGrad.addColorStop(1, '#070412')
    ctx.fillStyle = stageGrad
    ctx.fill()
    ctx.restore()

    ctx.save()
    traceOctagon(14, 28)
    ctx.clip()
    const neonGlow = ctx.createRadialGradient(124, 120, 14, 124, 122, 108)
    neonGlow.addColorStop(0, 'rgba(255, 95, 183, 0.28)')
    neonGlow.addColorStop(0.58, 'rgba(76, 201, 240, 0.16)')
    neonGlow.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = neonGlow
    ctx.fillRect(0, 0, size, size)
    // Subtle synthwave scanlines
    ctx.strokeStyle = 'rgba(76, 201, 240, 0.06)'
    ctx.lineWidth = 1.4
    for (let y = 26; y < 232; y += 8) {
      ctx.beginPath()
      ctx.moveTo(18, y)
      ctx.lineTo(238, y)
      ctx.stroke()
    }
    ctx.restore()

    traceOctagon(14, 28)
    const neonRim = ctx.createLinearGradient(14, 14, 242, 242)
    neonRim.addColorStop(0, '#ff7ad9')
    neonRim.addColorStop(0.38, '#ffd166')
    neonRim.addColorStop(0.7, '#4cc9f0')
    neonRim.addColorStop(1, '#ff5fb7')
    ctx.lineWidth = 6.2
    ctx.strokeStyle = neonRim
    ctx.stroke()

    traceOctagon(22, 24)
    ctx.lineWidth = 1.8
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.72)'
    ctx.stroke()
  } else if (family === 'olympus-marble') {
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.74)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceOctagon(13, 40)
    const outerGold = ctx.createLinearGradient(16, 14, 240, 242)
    outerGold.addColorStop(0, '#fff9e6')
    outerGold.addColorStop(0.3, '#f0d17c')
    outerGold.addColorStop(0.6, '#b8861c')
    outerGold.addColorStop(1, '#f5e1a4')
    ctx.fillStyle = outerGold
    ctx.fill()
    ctx.lineWidth = 2.8
    ctx.strokeStyle = '#3b2806'
    ctx.stroke()
    ctx.restore()

    traceOctagon(23, 34)
    const innerBlue = ctx.createLinearGradient(0, 24, 0, 232)
    innerBlue.addColorStop(0, '#273a58')
    innerBlue.addColorStop(0.55, '#121d31')
    innerBlue.addColorStop(1, '#080e1c')
    ctx.fillStyle = innerBlue
    ctx.fill()
    ctx.lineWidth = 2.4
    ctx.strokeStyle = '#fff3c4'
    ctx.stroke()
  } else if (family === 'deco-shield') {
    const steelTop =
      cabinetTheme === 'vegas-chrome' ? '#3a1429' : cabinetTheme === 'iron-arena' ? '#341e16' : '#203247'
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceOctagon(13, 32)
    const bezelGrad = ctx.createLinearGradient(14, 14, 242, 242)
    bezelGrad.addColorStop(0, '#fff7cc')
    bezelGrad.addColorStop(0.28, trimHex)
    bezelGrad.addColorStop(0.56, '#7d5610')
    bezelGrad.addColorStop(0.84, trimHex)
    bezelGrad.addColorStop(1, '#fff2b2')
    ctx.fillStyle = bezelGrad
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#140c04'
    ctx.stroke()
    ctx.restore()

    traceOctagon(23, 26)
    const coreGrad = ctx.createLinearGradient(0, 24, 0, 232)
    coreGrad.addColorStop(0, steelTop)
    coreGrad.addColorStop(0.55, deepHex)
    coreGrad.addColorStop(1, '#070b14')
    ctx.fillStyle = coreGrad
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = `${hiHex}88`
    ctx.stroke()
  } else if (family === 'carved-cartouche') {
    const stoneTop = isArcane ? '#341a58' : '#6b4722'
    const stoneBot = isArcane ? '#0b0418' : '#1b0f06'
    const goldEdge = isArcane ? '#d8b4fe' : '#f6c954'

    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    ctx.beginPath()
    ctx.roundRect(16, 14, 224, 228, 38)
    const stoneGrad = ctx.createLinearGradient(0, 14, 0, 242)
    stoneGrad.addColorStop(0, stoneTop)
    stoneGrad.addColorStop(0.5, deepHex)
    stoneGrad.addColorStop(1, stoneBot)
    ctx.fillStyle = stoneGrad
    ctx.fill()
    ctx.lineWidth = 6
    ctx.strokeStyle = goldEdge
    ctx.stroke()
    ctx.restore()

    ctx.beginPath()
    ctx.roundRect(28, 26, 200, 204, 28)
    ctx.fillStyle = isArcane ? '#140826' : '#221308'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = `${goldEdge}99`
    ctx.stroke()
  } else if (family === 'candy-pillow') {
    const neonInner = isArcade ? '#ffd166' : '#65e7ff'
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.58)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    ctx.beginPath()
    ctx.roundRect(14, 14, 228, 228, 56)
    const pillowGrad = ctx.createRadialGradient(124, 92, 16, 128, 132, 146)
    if (isArcade) {
      pillowGrad.addColorStop(0, '#593310')
      pillowGrad.addColorStop(0.65, '#2b1506')
      pillowGrad.addColorStop(1, '#140903')
    } else {
      pillowGrad.addColorStop(0, '#581c6b')
      pillowGrad.addColorStop(0.62, '#2d0c42')
      pillowGrad.addColorStop(1, '#160524')
    }
    ctx.fillStyle = pillowGrad
    ctx.fill()
    ctx.restore()

    ctx.beginPath()
    ctx.roundRect(14, 14, 228, 228, 56)
    ctx.lineWidth = 6.5
    ctx.strokeStyle = '#fff5fc'
    ctx.stroke()

    ctx.beginPath()
    ctx.roundRect(23, 23, 210, 210, 48)
    ctx.lineWidth = 3.2
    ctx.strokeStyle = neonInner
    ctx.stroke()
  } else {
    // forged-frontier
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.82)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceFrontierCrest(14, 20)
    const ironGrad = ctx.createLinearGradient(0, 14, 0, 242)
    ironGrad.addColorStop(0, '#33241e')
    ironGrad.addColorStop(0.52, deepHex)
    ironGrad.addColorStop(1, '#090504')
    ctx.fillStyle = ironGrad
    ctx.fill()
    ctx.restore()

    ctx.save()
    traceFrontierCrest(14, 20)
    ctx.clip()
    const emberHalo = ctx.createRadialGradient(124, 132, 14, 124, 128, 108)
    emberHalo.addColorStop(0, `${rimHex}44`)
    emberHalo.addColorStop(0.65, `${glowHex}18`)
    emberHalo.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = emberHalo
    ctx.fillRect(0, 0, size, size)
    ctx.restore()

    traceFrontierCrest(14, 20)
    const forgeRim = ctx.createLinearGradient(14, 14, 242, 242)
    forgeRim.addColorStop(0, '#fff4cc')
    forgeRim.addColorStop(0.32, trimHex)
    forgeRim.addColorStop(0.64, '#6e2e10')
    forgeRim.addColorStop(1, '#ffe49e')
    ctx.lineWidth = 6.5
    ctx.strokeStyle = forgeRim
    ctx.stroke()

    traceFrontierCrest(23, 16)
    ctx.lineWidth = 1.8
    ctx.strokeStyle = `${hiHex}77`
    ctx.stroke()
  }

  // ── LAYER 2: BESPOKE 3D-SHADED ILLUSTRATED THEME ARTIFACT / CHARM (85% OF TILE) ──
  const cx = 123
  const cy = 121

  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
  ctx.shadowBlur = 16
  ctx.shadowOffsetY = 7

  if (family === 'shrine-katana') {
    if (rank === '10') {
      // 10 = Sakura Petal Blossom (5 notched translucent cherry blossom petals + golden stamen burst)
      const pTop = isCyber ? '#7dd3fc' : '#ffe4f0'
      const pMid = isCyber ? '#38bdf8' : '#ff8db4'
      const pBot = isCyber ? '#0369a1' : '#be185d'
      for (let i = 0; i < 5; i += 1) {
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / 5
        ctx.save()
        ctx.translate(cx, cy)
        ctx.rotate(ang)
        ctx.beginPath()
        ctx.moveTo(0, -10)
        ctx.bezierCurveTo(28, -22, 40, -60, 14, -78)
        ctx.lineTo(0, -64)
        ctx.lineTo(-14, -78)
        ctx.bezierCurveTo(-40, -60, -28, -22, 0, -10)
        ctx.closePath()
        const pg = ctx.createRadialGradient(0, -48, 4, 0, -34, 62)
        pg.addColorStop(0, '#ffffff')
        pg.addColorStop(0.28, pTop)
        pg.addColorStop(0.68, pMid)
        pg.addColorStop(1, pBot)
        ctx.fillStyle = pg
        ctx.fill()
        ctx.lineWidth = 2.6
        ctx.strokeStyle = '#fff5fa'
        ctx.stroke()
        ctx.restore()
      }
      // Golden stamen filaments + luminous blossom heart
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      for (let s = 0; s < 10; s += 1) {
        const a = (s * Math.PI * 2) / 10
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.lineTo(cx + Math.cos(a) * 28, cy + Math.sin(a) * 28)
        ctx.strokeStyle = '#fde68a'
        ctx.lineWidth = 2.2
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(a) * 28 + 3.8, cy + Math.sin(a) * 28)
        ctx.arc(cx + Math.cos(a) * 28, cy + Math.sin(a) * 28, 3.8, 0, Math.PI * 2)
        ctx.fillStyle = '#fffbeb'
        ctx.fill()
      }
      const coreG = ctx.createRadialGradient(cx - 3, cy - 3, 2, cx, cy, 16)
      coreG.addColorStop(0, '#ffffff')
      coreG.addColorStop(0.5, '#fbbf24')
      coreG.addColorStop(1, '#b45309')
      ctx.beginPath()
      ctx.moveTo(cx + 15, cy)
      ctx.arc(cx, cy, 15, 0, Math.PI * 2)
      ctx.fillStyle = coreG
      ctx.fill()
    } else if (rank === 'J') {
      // J = Jade Omamori Charm (tapered jade brocade talisman pouch + crimson-gold knot & emblem)
      // Top braided cord loop
      ctx.beginPath()
      ctx.moveTo(cx - 12, cy - 52)
      ctx.bezierCurveTo(cx - 24, cy - 86, cx + 24, cy - 86, cx + 12, cy - 52)
      ctx.lineWidth = 6.5
      ctx.strokeStyle = '#f59e0b'
      ctx.stroke()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = '#fef3c7'
      ctx.stroke()

      // Tapered brocade charm body
      ctx.beginPath()
      ctx.moveTo(cx - 34, cy - 52)
      ctx.lineTo(cx + 34, cy - 52)
      ctx.lineTo(cx + 54, cy - 22)
      ctx.lineTo(cx + 50, cy + 68)
      ctx.quadraticCurveTo(cx, cy + 78, cx - 50, cy + 68)
      ctx.lineTo(cx - 54, cy - 22)
      ctx.closePath()
      const jadeGrad = ctx.createLinearGradient(cx - 54, cy - 50, cx + 54, cy + 72)
      jadeGrad.addColorStop(0, '#a7f3d0')
      jadeGrad.addColorStop(0.32, '#10b981')
      jadeGrad.addColorStop(0.72, '#047857')
      jadeGrad.addColorStop(1, '#022c22')
      ctx.fillStyle = jadeGrad
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#fcd34d'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Inner gold embroidered panel
      ctx.beginPath()
      ctx.roundRect(cx - 28, cy - 14, 56, 66, 8)
      ctx.fillStyle = 'rgba(255, 251, 235, 0.92)'
      ctx.fill()
      ctx.lineWidth = 2.4
      ctx.strokeStyle = '#d97706'
      ctx.stroke()
      drawDiamond(cx, cy + 19, 16, 22, '#059669', '#fbbf24')
      drawDiamond(cx, cy + 19, 7, 10, '#fef08a')

      // Crimson-gold omamori bow across neck
      ctx.beginPath()
      ctx.roundRect(cx - 42, cy - 34, 84, 12, 6)
      ctx.fillStyle = '#e11d48'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#fde68a'
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx + 11, cy - 28)
      ctx.arc(cx, cy - 28, 11, 0, Math.PI * 2)
      ctx.fillStyle = '#fbbf24'
      ctx.fill()
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()
    } else if (rank === 'Q') {
      // Q = Golden Kitsune Bell (burnished gold suzu shrine bell + crimson silk knot)
      // Crimson braided ribbon loops above bell
      ctx.beginPath()
      ctx.ellipse(cx - 26, cy - 52, 24, 13, -0.35, 0, Math.PI * 2)
      ctx.ellipse(cx + 26, cy - 52, 24, 13, 0.35, 0, Math.PI * 2)
      ctx.fillStyle = '#e11d48'
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = '#fda4af'
      ctx.stroke()

      // Plump spherical golden shrine bell
      const bellG = ctx.createRadialGradient(cx - 22, cy - 22, 10, cx, cy + 8, 72)
      bellG.addColorStop(0, '#ffffff')
      bellG.addColorStop(0.22, '#fef08a')
      bellG.addColorStop(0.58, '#f59e0b')
      bellG.addColorStop(0.88, '#92400e')
      bellG.addColorStop(1, '#451a03')
      ctx.beginPath()
      ctx.moveTo(cx + 62, cy + 8)
      ctx.arc(cx, cy + 8, 62, 0, Math.PI * 2)
      ctx.fillStyle = bellG
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Embossed equatorial gold band
      ctx.beginPath()
      ctx.roundRect(cx - 64, cy + 2, 128, 12, 6)
      const bandG = ctx.createLinearGradient(cx - 64, cy, cx + 64, cy)
      bandG.addColorStop(0, '#78350f')
      bandG.addColorStop(0.35, '#fef08a')
      bandG.addColorStop(0.55, '#ffffff')
      bandG.addColorStop(0.85, '#d97706')
      bandG.addColorStop(1, '#451a03')
      ctx.fillStyle = bandG
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#451a03'
      ctx.stroke()

      // Classic bell sound slit & dark keyhole bottom
      ctx.beginPath()
      ctx.moveTo(cx - 32, cy + 40)
      ctx.quadraticCurveTo(cx, cy + 52, cx + 32, cy + 40)
      ctx.lineWidth = 7.5
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#290d02'
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx + 12, cy + 44)
      ctx.arc(cx, cy + 44, 12, 0, Math.PI * 2)
      ctx.fillStyle = '#290d02'
      ctx.fill()
      // Top loop eyelet
      ctx.beginPath()
      ctx.moveTo(cx + 14, cy - 52)
      ctx.arc(cx, cy - 52, 14, 0, Math.PI * 2)
      ctx.fillStyle = '#fbbf24'
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()
    } else if (rank === 'K') {
      // K = Crimson Folding Fan (open semicircular pleated Japanese Sensu with golden rising sun)
      const pivotX = cx
      const pivotY = cy + 62
      const fanR = 104
      const startA = -Math.PI * 0.87
      const endA = -Math.PI * 0.13
      const pleats = 7

      ctx.beginPath()
      ctx.moveTo(pivotX, pivotY)
      ctx.arc(pivotX, pivotY, fanR, startA, endA)
      ctx.closePath()
      const fanG = ctx.createRadialGradient(pivotX, pivotY - 46, 12, pivotX, pivotY - 30, fanR)
      fanG.addColorStop(0, '#fff7ed')
      fanG.addColorStop(0.24, '#f59e0b')
      fanG.addColorStop(0.55, '#dc2626')
      fanG.addColorStop(0.92, '#7f1d1d')
      fanG.addColorStop(1, '#450a0a')
      ctx.fillStyle = fanG
      ctx.fill()
      ctx.lineWidth = 4.5
      ctx.strokeStyle = '#fde68a'
      ctx.stroke()

      ctx.save()
      ctx.beginPath()
      ctx.moveTo(pivotX, pivotY)
      ctx.arc(pivotX, pivotY, fanR - 3, startA, endA)
      ctx.closePath()
      ctx.clip()
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Golden sun motif on fan paper
      const sunG = ctx.createRadialGradient(pivotX, pivotY - 56, 4, pivotX, pivotY - 56, 36)
      sunG.addColorStop(0, '#ffffff')
      sunG.addColorStop(0.5, '#fde047')
      sunG.addColorStop(1, 'rgba(245,158,11,0)')
      ctx.fillStyle = sunG
      ctx.beginPath()
      ctx.moveTo(pivotX + 36, pivotY - 56)
      ctx.arc(pivotX, pivotY - 56, 36, 0, Math.PI * 2)
      ctx.fill()

      // Pleat ribs
      for (let p = 1; p < pleats; p += 1) {
        const a = startA + ((endA - startA) * p) / pleats
        ctx.beginPath()
        ctx.moveTo(pivotX, pivotY)
        ctx.lineTo(pivotX + Math.cos(a) * fanR, pivotY + Math.sin(a) * fanR)
        ctx.strokeStyle = p % 2 === 0 ? 'rgba(254, 240, 138, 0.75)' : 'rgba(69, 10, 10, 0.55)'
        ctx.lineWidth = 2.6
        ctx.stroke()
      }
      // Inner wooden sticks arc
      ctx.beginPath()
      ctx.moveTo(pivotX, pivotY)
      ctx.arc(pivotX, pivotY, 44, startA, endA)
      ctx.closePath()
      ctx.fillStyle = '#451a03'
      ctx.fill()
      ctx.strokeStyle = '#fbbf24'
      ctx.lineWidth = 2.2
      ctx.stroke()
      ctx.restore()

      // Gold pivot rivet + dangling tassel
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.beginPath()
      ctx.moveTo(pivotX + 10, pivotY)
      ctx.arc(pivotX, pivotY, 10, 0, Math.PI * 2)
      ctx.fillStyle = '#fef08a'
      ctx.fill()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = '#78350f'
      ctx.stroke()
    } else {
      // A = Gilded Torii Crest (vermilion & gold curved Japanese shrine gate before radiant moon halo)
      const moonG = ctx.createRadialGradient(cx, cy - 4, 8, cx, cy - 4, 72)
      moonG.addColorStop(0, '#fffbeb')
      moonG.addColorStop(0.55, isCyber ? 'rgba(56,189,248,0.45)' : 'rgba(253,224,71,0.48)')
      moonG.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = moonG
      ctx.beginPath()
      ctx.moveTo(cx + 72, cy - 4)
      ctx.arc(cx, cy - 4, 72, 0, Math.PI * 2)
      ctx.fill()

      const toriiFill = ctx.createLinearGradient(cx - 70, cy - 68, cx + 70, cy + 68)
      toriiFill.addColorStop(0, '#ff6b6b')
      toriiFill.addColorStop(0.45, '#dc2626')
      toriiFill.addColorStop(1, '#7f1d1d')

      // Twin grounded pillars
      for (const px of [cx - 42, cx + 42]) {
        ctx.beginPath()
        ctx.roundRect(px - 9, cy - 48, 18, 118, 4)
        ctx.fillStyle = toriiFill
        ctx.fill()
        ctx.lineWidth = 2.6
        ctx.strokeStyle = '#fde68a'
        ctx.stroke()
        // Obsidian plinth foot
        ctx.beginPath()
        ctx.roundRect(px - 13, cy + 54, 26, 16, 4)
        ctx.fillStyle = '#1e1b2e'
        ctx.fill()
        ctx.strokeStyle = '#fbbf24'
        ctx.stroke()
      }

      // Lower tie-beam (Nuki)
      ctx.beginPath()
      ctx.roundRect(cx - 64, cy - 26, 128, 14, 5)
      ctx.fillStyle = toriiFill
      ctx.fill()
      ctx.lineWidth = 2.6
      ctx.strokeStyle = '#fde68a'
      ctx.stroke()

      // Curved upper Kasagi roof beam with gilded upturned tips
      ctx.beginPath()
      ctx.moveTo(cx - 78, cy - 66)
      ctx.quadraticCurveTo(cx, cy - 44, cx + 78, cy - 66)
      ctx.lineTo(cx + 72, cy - 44)
      ctx.quadraticCurveTo(cx, cy - 28, cx - 72, cy - 44)
      ctx.closePath()
      const roofG = ctx.createLinearGradient(cx, cy - 68, cx, cy - 34)
      roofG.addColorStop(0, '#fef08a')
      roofG.addColorStop(0.38, '#f59e0b')
      roofG.addColorStop(0.7, '#dc2626')
      roofG.addColorStop(1, '#7f1d1d')
      ctx.fillStyle = roofG
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      // Center golden shrine plaque
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.beginPath()
      ctx.roundRect(cx - 12, cy - 42, 24, 26, 4)
      ctx.fillStyle = '#1e1b2e'
      ctx.fill()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()
      drawDiamond(cx, cy - 29, 6, 8, '#fde047')
    }
  } else if (family === 'rock-equalizer') {
    if (rank === '10') {
      // 10 = Neon Soundwave Prism (3D crystal diamond prism enclosing glowing neon EQ bars)
      ctx.beginPath()
      ctx.moveTo(cx, cy - 78)
      ctx.lineTo(cx + 72, cy)
      ctx.lineTo(cx, cy + 78)
      ctx.lineTo(cx - 72, cy)
      ctx.closePath()
      const prismG = ctx.createLinearGradient(cx - 66, cy - 68, cx + 66, cy + 68)
      prismG.addColorStop(0, '#67e8f9')
      prismG.addColorStop(0.35, '#2563eb')
      prismG.addColorStop(0.7, '#a21caf')
      prismG.addColorStop(1, '#ff5fb7')
      ctx.fillStyle = prismG
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#e0f2fe'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Inner facet bevel
      ctx.beginPath()
      ctx.moveTo(cx, cy - 58)
      ctx.lineTo(cx + 52, cy)
      ctx.lineTo(cx, cy + 58)
      ctx.lineTo(cx - 52, cy)
      ctx.closePath()
      ctx.fillStyle = 'rgba(11, 6, 26, 0.72)'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)'
      ctx.stroke()

      // 5 glowing neon equalizer bars inside the prism
      const barH = [26, 48, 66, 44, 28]
      const barColors = ['#4cc9f0', '#38bdf8', '#fde047', '#ff5fb7', '#f472b6']
      for (let b = 0; b < 5; b += 1) {
        const bx = cx - 34 + b * 17
        const bh = barH[b]
        ctx.beginPath()
        ctx.roundRect(bx - 5.5, cy - bh / 2, 11, bh, 4)
        ctx.fillStyle = barColors[b]
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 1.2
        ctx.stroke()
      }
    } else if (rank === 'J') {
      // J = Cyber Cassette (retro-futuristic neon cyber tape deck shell with glowing cyan dual reels)
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(-0.08)
      ctx.beginPath()
      ctx.roundRect(-72, -48, 144, 96, 14)
      const shellG = ctx.createLinearGradient(-72, -48, 72, 48)
      shellG.addColorStop(0, '#4c1d95')
      shellG.addColorStop(0.5, '#1e1b4b')
      shellG.addColorStop(1, '#0f172a')
      ctx.fillStyle = shellG
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#ff5fb7'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Bright neon top stripe label
      ctx.beginPath()
      ctx.roundRect(-60, -37, 120, 52, 8)
      const lblG = ctx.createLinearGradient(-60, -37, 60, 15)
      lblG.addColorStop(0, '#ff5fb7')
      lblG.addColorStop(0.5, '#c084fc')
      lblG.addColorStop(1, '#4cc9f0')
      ctx.fillStyle = lblG
      ctx.fill()
      // Inner transparent tape window
      ctx.beginPath()
      ctx.roundRect(-48, -22, 96, 30, 8)
      ctx.fillStyle = '#09071a'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#e0f2fe'
      ctx.stroke()

      // Twin glowing cyan tape reels
      for (const rx of [-24, 24]) {
        ctx.beginPath()
        ctx.moveTo(rx + 12, -7)
        ctx.arc(rx, -7, 12, 0, Math.PI * 2)
        ctx.fillStyle = '#38bdf8'
        ctx.fill()
        ctx.beginPath()
        ctx.moveTo(rx + 5, -7)
        ctx.arc(rx, -7, 5, 0, Math.PI * 2)
        ctx.fillStyle = '#0f172a'
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 1.6
        ctx.stroke()
      }

      // Bottom beveled deck trapezoid
      ctx.beginPath()
      ctx.moveTo(-44, 48)
      ctx.lineTo(-34, 26)
      ctx.lineTo(34, 26)
      ctx.lineTo(44, 48)
      ctx.closePath()
      ctx.fillStyle = '#312e81'
      ctx.fill()
      ctx.lineWidth = 2.4
      ctx.strokeStyle = '#67e8f9'
      ctx.stroke()
      ctx.restore()
    } else if (rank === 'Q') {
      // Q = Glowing Vinyl Disc (3D obsidian LP record with iridescent micro-grooves & neon magenta label)
      const discR = 74
      const discG = ctx.createRadialGradient(cx - 22, cy - 22, 8, cx, cy, discR)
      discG.addColorStop(0, '#334155')
      discG.addColorStop(0.38, '#0f172a')
      discG.addColorStop(0.75, '#020617')
      discG.addColorStop(1, '#1e293b')
      ctx.beginPath()
      ctx.moveTo(cx + discR, cy)
      ctx.arc(cx, cy, discR, 0, Math.PI * 2)
      ctx.fillStyle = discG
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#4cc9f0'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Iridescent specular light wedges across the vinyl
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(cx + discR - 2, cy)
      ctx.arc(cx, cy, discR - 2, 0, Math.PI * 2)
      ctx.clip()
      for (const baseA of [-0.7, 2.4]) {
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.arc(cx, cy, discR, baseA, baseA + 0.52)
        ctx.closePath()
        ctx.fillStyle = baseA < 0 ? 'rgba(103, 232, 249, 0.28)' : 'rgba(255, 95, 183, 0.28)'
        ctx.fill()
      }
      // Concentric neon vinyl grooves
      for (let gr = 34; gr <= 66; gr += 7) {
        ctx.beginPath()
        ctx.moveTo(cx + gr, cy)
        ctx.arc(cx, cy, gr, 0, Math.PI * 2)
        ctx.strokeStyle = gr % 14 === 0 ? 'rgba(76,201,240,0.42)' : 'rgba(255,255,255,0.16)'
        ctx.lineWidth = 1.3
        ctx.stroke()
      }
      ctx.restore()

      // Vibrant hot-pink & gold center record label
      const lblG = ctx.createRadialGradient(cx - 6, cy - 6, 3, cx, cy, 27)
      lblG.addColorStop(0, '#fff5fa')
      lblG.addColorStop(0.35, '#ff5fb7')
      lblG.addColorStop(0.8, '#be185d')
      lblG.addColorStop(1, '#500724')
      ctx.beginPath()
      ctx.moveTo(cx + 27, cy)
      ctx.arc(cx, cy, 27, 0, Math.PI * 2)
      ctx.fillStyle = lblG
      ctx.fill()
      ctx.lineWidth = 2.6
      ctx.strokeStyle = '#fde047'
      ctx.stroke()

      // Spindle center hole
      ctx.beginPath()
      ctx.moveTo(cx + 6.5, cy)
      ctx.arc(cx, cy, 6.5, 0, Math.PI * 2)
      ctx.fillStyle = '#090512'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()
    } else if (rank === 'K') {
      // K = Cat-Ear Holo Headphones (cyber DJ over-ear headphones with neon cat ears & cyan LED rings)
      // Glowing triangular cat ears mounted on top arch
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(cx + side * 20, cy - 42)
        ctx.lineTo(cx + side * 50, cy - 78)
        ctx.lineTo(cx + side * 56, cy - 28)
        ctx.closePath()
        ctx.fillStyle = '#1e1b4b'
        ctx.fill()
        ctx.lineWidth = 3.5
        ctx.strokeStyle = '#ff5fb7'
        ctx.stroke()

        // Inner neon pink cat-ear triangle glow
        ctx.beginPath()
        ctx.moveTo(cx + side * 28, cy - 44)
        ctx.lineTo(cx + side * 46, cy - 66)
        ctx.lineTo(cx + side * 50, cy - 36)
        ctx.closePath()
        ctx.fillStyle = '#ff7ad9'
        ctx.fill()
      }

      // Metallic headband arch
      ctx.beginPath()
      ctx.moveTo(cx - 60, cy + 12)
      ctx.arc(cx, cy + 12, 60, Math.PI, 0)
      ctx.lineWidth = 14
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#334155'
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx - 60, cy + 12)
      ctx.arc(cx, cy + 12, 60, Math.PI, 0)
      ctx.lineWidth = 5
      ctx.strokeStyle = '#67e8f9'
      ctx.stroke()

      // Left & right cushioned glowing earcups
      for (const side of [-1, 1]) {
        const ex = cx + side * 54
        const ey = cy + 28
        ctx.beginPath()
        ctx.roundRect(ex - 16, ey - 30, 32, 60, 14)
        const cupG = ctx.createLinearGradient(ex - 16, ey - 30, ex + 16, ey + 30)
        cupG.addColorStop(0, '#4cc9f0')
        cupG.addColorStop(0.5, '#1e1b4b')
        cupG.addColorStop(1, '#ff5fb7')
        ctx.fillStyle = cupG
        ctx.fill()
        ctx.lineWidth = 3.2
        ctx.strokeStyle = '#ffffff'
        ctx.stroke()

        ctx.shadowBlur = 0
        ctx.shadowOffsetY = 0
        ctx.beginPath()
        ctx.roundRect(ex - 7, ey - 17, 14, 34, 7)
        ctx.fillStyle = '#ff5fb7'
        ctx.fill()
      }
      // Soundwave line between earcups
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.beginPath()
      ctx.moveTo(cx - 32, cy + 28)
      ctx.lineTo(cx - 20, cy + 12)
      ctx.lineTo(cx - 8, cy + 44)
      ctx.lineTo(cx + 6, cy + 8)
      ctx.lineTo(cx + 20, cy + 40)
      ctx.lineTo(cx + 32, cy + 28)
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#fde047'
      ctx.stroke()
    } else {
      // A = Golden Stage Mic (vintage-cyber chrome & gold studio mic with glowing grille & yoke stand)
      // Pedestal base & yoke cradle
      ctx.beginPath()
      ctx.moveTo(cx - 36, cy + 72)
      ctx.quadraticCurveTo(cx, cy + 56, cx + 36, cy + 72)
      ctx.closePath()
      ctx.fillStyle = '#f59e0b'
      ctx.fill()
      ctx.lineWidth = 2.6
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.beginPath()
      ctx.roundRect(cx - 6, cy + 38, 12, 26, 4)
      ctx.fillStyle = '#fbbf24'
      ctx.fill()

      ctx.beginPath()
      ctx.moveTo(cx - 46, cy + 2)
      ctx.arc(cx, cy + 2, 46, Math.PI, 0, true)
      ctx.lineWidth = 7.5
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#fcd34d'
      ctx.stroke()

      // Metallic golden capsule head
      ctx.beginPath()
      ctx.roundRect(cx - 33, cy - 72, 66, 94, 33)
      const micG = ctx.createLinearGradient(cx - 33, cy - 72, cx + 33, cy + 22)
      micG.addColorStop(0, '#ffffff')
      micG.addColorStop(0.28, '#fef08a')
      micG.addColorStop(0.58, '#f59e0b')
      micG.addColorStop(0.85, '#b45309')
      micG.addColorStop(1, '#ffe484')
      ctx.fillStyle = micG
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Slotted neon-backlit capsule ribs
      for (let ry = cy - 52; ry <= cy + 6; ry += 12) {
        const halfW = Math.abs(ry - (cy - 24)) > 22 ? 20 : 27
        ctx.beginPath()
        ctx.roundRect(cx - halfW, ry - 3, halfW * 2, 6, 3)
        ctx.fillStyle = ry === cy - 28 || ry === cy - 16 ? '#ff5fb7' : '#1e1b4b'
        ctx.fill()
      }
      // Center vertical chrome rib
      ctx.beginPath()
      ctx.roundRect(cx - 4.5, cy - 70, 9, 90, 4)
      ctx.fillStyle = '#fffbeb'
      ctx.fill()
    }
  } else if (family === 'olympus-marble') {
    if (rank === '10') {
      // 10 = Sapphire Crystal (triple faceted royal-sapphire crystal spire cluster)
      const drawCrystal = (ox: number, oy: number, w: number, h: number, rot: number) => {
        ctx.save()
        ctx.translate(ox, oy)
        ctx.rotate(rot)
        ctx.beginPath()
        ctx.moveTo(0, -h * 0.56)
        ctx.lineTo(w * 0.5, -h * 0.18)
        ctx.lineTo(w * 0.36, h * 0.5)
        ctx.lineTo(-w * 0.36, h * 0.5)
        ctx.lineTo(-w * 0.5, -h * 0.18)
        ctx.closePath()
        const cg = ctx.createLinearGradient(-w * 0.5, -h * 0.5, w * 0.5, h * 0.5)
        cg.addColorStop(0, '#e0f2fe')
        cg.addColorStop(0.28, '#38bdf8')
        cg.addColorStop(0.68, '#1d4ed8')
        cg.addColorStop(1, '#172554')
        ctx.fillStyle = cg
        ctx.fill()
        ctx.lineWidth = 3
        ctx.strokeStyle = '#bae6fd'
        ctx.stroke()

        // Bright center facet highlight
        ctx.beginPath()
        ctx.moveTo(0, -h * 0.54)
        ctx.lineTo(w * 0.18, -h * 0.14)
        ctx.lineTo(0, h * 0.44)
        ctx.lineTo(-w * 0.24, -h * 0.14)
        ctx.closePath()
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)'
        ctx.fill()
        ctx.restore()
      }
      drawCrystal(cx - 38, cy + 16, 40, 88, -0.34)
      drawCrystal(cx + 38, cy + 18, 38, 84, 0.32)
      drawCrystal(cx, cy - 2, 62, 138, 0)
    } else if (rank === 'J') {
      // J = Emerald Ring (sculpted gold signet ring topped with gleaming faceted emerald stone)
      ctx.beginPath()
      ctx.ellipse(cx, cy + 16, 56, 46, 0, 0, Math.PI * 2)
      ctx.lineWidth = 18
      const ringG = ctx.createLinearGradient(cx - 60, cy - 30, cx + 60, cy + 66)
      ringG.addColorStop(0, '#fff9db')
      ringG.addColorStop(0.3, '#f5c84b')
      ringG.addColorStop(0.68, '#b45309')
      ringG.addColorStop(1, '#fde68a')
      ctx.strokeStyle = ringG
      ctx.stroke()
      ctx.lineWidth = 2.4
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      // Step-cut rectangular emerald crown jewel set at top of ring
      const gx = cx
      const gy = cy - 34
      ctx.beginPath()
      ctx.moveTo(gx - 28, gy - 26)
      ctx.lineTo(gx + 28, gy - 26)
      ctx.lineTo(gx + 38, gy - 14)
      ctx.lineTo(gx + 38, gy + 14)
      ctx.lineTo(gx + 28, gy + 26)
      ctx.lineTo(gx - 28, gy + 26)
      ctx.lineTo(gx - 38, gy + 14)
      ctx.lineTo(gx - 38, gy - 14)
      ctx.closePath()
      const emG = ctx.createLinearGradient(gx - 36, gy - 26, gx + 36, gy + 26)
      emG.addColorStop(0, '#d1fae5')
      emG.addColorStop(0.3, '#34d399')
      emG.addColorStop(0.7, '#059669')
      emG.addColorStop(1, '#064e3b')
      ctx.fillStyle = emG
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.beginPath()
      ctx.roundRect(gx - 20, gy - 13, 40, 26, 4)
      ctx.fillStyle = 'rgba(209, 250, 229, 0.42)'
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.6
      ctx.stroke()
    } else if (rank === 'Q') {
      // Q = Ruby Winged Heart (faceted crimson ruby heart flanked by golden-ivory Pegasus wings)
      for (const side of [-1, 1]) {
        ctx.save()
        ctx.translate(cx, cy)
        ctx.scale(side, 1)
        for (let f = 0; f < 3; f += 1) {
          ctx.beginPath()
          ctx.moveTo(22, -16 + f * 12)
          ctx.quadraticCurveTo(68 - f * 6, -48 + f * 18, 84 - f * 12, -26 + f * 24)
          ctx.quadraticCurveTo(60 - f * 8, -8 + f * 22, 20, 6 + f * 10)
          ctx.closePath()
          const wg = ctx.createLinearGradient(20, -40, 82, 20)
          wg.addColorStop(0, '#fffbeb')
          wg.addColorStop(0.55, '#fde68a')
          wg.addColorStop(1, '#d97706')
          ctx.fillStyle = wg
          ctx.fill()
          ctx.lineWidth = 2.2
          ctx.strokeStyle = '#78350f'
          ctx.stroke()
        }
        ctx.restore()
      }
      // Faceted ruby heart centerpiece
      drawHeartPath(cx, cy + 6, 52)
      const rubyG = ctx.createRadialGradient(cx - 14, cy - 12, 6, cx, cy + 6, 56)
      rubyG.addColorStop(0, '#ffe4e6')
      rubyG.addColorStop(0.28, '#fb7185')
      rubyG.addColorStop(0.66, '#e11d48')
      rubyG.addColorStop(1, '#881337')
      ctx.fillStyle = rubyG
      ctx.fill()
      ctx.lineWidth = 3.8
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()
    } else if (rank === 'K') {
      // K = Golden Hourglass (twin gilded temple columns + glowing celestial turquoise sand)
      // Top & bottom curved glass bulbs
      ctx.beginPath()
      ctx.moveTo(cx - 38, cy - 56)
      ctx.quadraticCurveTo(cx - 40, cy - 12, cx - 6, cy)
      ctx.quadraticCurveTo(cx - 40, cy + 12, cx - 38, cy + 56)
      ctx.lineTo(cx + 38, cy + 56)
      ctx.quadraticCurveTo(cx + 40, cy + 12, cx + 6, cy)
      ctx.quadraticCurveTo(cx + 40, cy - 12, cx + 38, cy - 56)
      ctx.closePath()
      const glassG = ctx.createLinearGradient(cx - 40, cy, cx + 40, cy)
      glassG.addColorStop(0, 'rgba(186, 230, 253, 0.55)')
      glassG.addColorStop(0.5, 'rgba(15, 23, 42, 0.72)')
      glassG.addColorStop(1, 'rgba(186, 230, 253, 0.45)')
      ctx.fillStyle = glassG
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = '#e0f2fe'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Luminous golden celestial sand in top & bottom chambers + stream
      ctx.beginPath()
      ctx.moveTo(cx - 26, cy - 30)
      ctx.lineTo(cx + 26, cy - 30)
      ctx.lineTo(cx, cy - 4)
      ctx.closePath()
      ctx.fillStyle = '#fde047'
      ctx.fill()

      ctx.beginPath()
      ctx.moveTo(cx, cy + 20)
      ctx.lineTo(cx + 32, cy + 54)
      ctx.lineTo(cx - 32, cy + 54)
      ctx.closePath()
      ctx.fillStyle = '#fbbf24'
      ctx.fill()

      ctx.beginPath()
      ctx.moveTo(cx, cy - 4)
      ctx.lineTo(cx, cy + 26)
      ctx.strokeStyle = '#fef9c3'
      ctx.lineWidth = 3.2
      ctx.stroke()

      // Twin golden flanking pillars + top/bottom sculpted endplates
      for (const px of [cx - 46, cx + 46]) {
        ctx.beginPath()
        ctx.roundRect(px - 4.5, cy - 58, 9, 116, 4)
        ctx.fillStyle = '#f5c84b'
        ctx.fill()
        ctx.strokeStyle = '#78350f'
        ctx.lineWidth = 1.6
        ctx.stroke()
      }
      for (const py of [cy - 68, cy + 54]) {
        ctx.beginPath()
        ctx.roundRect(cx - 56, py, 112, 14, 7)
        const plateG = ctx.createLinearGradient(cx - 56, py, cx + 56, py)
        plateG.addColorStop(0, '#b45309')
        plateG.addColorStop(0.5, '#fef08a')
        plateG.addColorStop(1, '#92400e')
        ctx.fillStyle = plateG
        ctx.fill()
        ctx.strokeStyle = '#fffbeb'
        ctx.lineWidth = 2.2
        ctx.stroke()
      }
    } else {
      // A = Starlight Crown (regal 5-point Olympian diadem crown + blazing starlight jewel)
      ctx.beginPath()
      ctx.moveTo(cx - 60, cy + 44)
      ctx.lineTo(cx - 72, cy - 28)
      ctx.lineTo(cx - 34, cy + 2)
      ctx.lineTo(cx, cy - 54)
      ctx.lineTo(cx + 34, cy + 2)
      ctx.lineTo(cx + 72, cy - 28)
      ctx.lineTo(cx + 60, cy + 44)
      ctx.closePath()
      const crownG = ctx.createLinearGradient(cx, cy - 54, cx, cy + 48)
      crownG.addColorStop(0, '#ffffff')
      crownG.addColorStop(0.28, '#fef08a')
      crownG.addColorStop(0.65, '#f59e0b')
      crownG.addColorStop(1, '#92400e')
      ctx.fillStyle = crownG
      ctx.fill()
      ctx.lineWidth = 3.8
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Embossed crown base band + royal jewels
      ctx.beginPath()
      ctx.roundRect(cx - 62, cy + 32, 124, 22, 9)
      ctx.fillStyle = '#b45309'
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()

      drawDiamond(cx, cy + 43, 10, 7, '#38bdf8', '#ffffff')
      drawDiamond(cx - 34, cy + 43, 8, 6, '#fb7185', '#fef08a')
      drawDiamond(cx + 34, cy + 43, 8, 6, '#34d399', '#fef08a')
      drawFourPointSpark(cx, cy - 60, 22, '#fffbeb')
      drawFourPointSpark(cx, cy - 60, 12, '#38bdf8')
    }
  } else if (family === 'deco-shield') {
    if (rank === '10') {
      // 10 = Emerald Gem (step-cut octagonal luxury Art-Deco emerald jewel)
      const drawOct = (r: number) => {
        const k = r * 0.44
        ctx.beginPath()
        ctx.moveTo(cx - r + k, cy - r)
        ctx.lineTo(cx + r - k, cy - r)
        ctx.lineTo(cx + r, cy - r + k)
        ctx.lineTo(cx + r, cy + r - k)
        ctx.lineTo(cx + r - k, cy + r)
        ctx.lineTo(cx - r + k, cy + r)
        ctx.lineTo(cx - r, cy + r - k)
        ctx.lineTo(cx - r, cy - r + k)
        ctx.closePath()
      }
      drawOct(68)
      const emOuter = ctx.createLinearGradient(cx - 68, cy - 68, cx + 68, cy + 68)
      emOuter.addColorStop(0, '#d1fae5')
      emOuter.addColorStop(0.32, '#10b981')
      emOuter.addColorStop(0.68, '#047857')
      emOuter.addColorStop(1, '#022c22')
      ctx.fillStyle = emOuter
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#a7f3d0'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      drawOct(46)
      const emInner = ctx.createLinearGradient(cx - 46, cy - 46, cx + 46, cy + 46)
      emInner.addColorStop(0, '#ecfdf5')
      emInner.addColorStop(0.42, '#34d399')
      emInner.addColorStop(1, '#059669')
      ctx.fillStyle = emInner
      ctx.fill()
      ctx.lineWidth = 2.4
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()

      // Facet bridge lines
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        ctx.beginPath()
        ctx.moveTo(cx + sx * 46 * 0.72, cy + sy * 46 * 0.72)
        ctx.lineTo(cx + sx * 68 * 0.72, cy + sy * 68 * 0.72)
        ctx.strokeStyle = 'rgba(255,255,255,0.65)'
        ctx.lineWidth = 2
        ctx.stroke()
      }
    } else if (rank === 'J') {
      // J = Sapphire Keycard (beveled tilted metallic VIP vault access card with gold chip)
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(-0.14)
      ctx.beginPath()
      ctx.roundRect(-72, -46, 144, 92, 14)
      const cardG = ctx.createLinearGradient(-72, -46, 72, 46)
      cardG.addColorStop(0, '#60a5fa')
      cardG.addColorStop(0.35, '#1d4ed8')
      cardG.addColorStop(0.75, '#1e3a8a')
      cardG.addColorStop(1, '#0f172a')
      ctx.fillStyle = cardG
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#fde68a'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Metallic top security strip
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)'
      ctx.fillRect(-70, -28, 140, 16)
      // Gold EMV security chip
      ctx.beginPath()
      ctx.roundRect(-52, 0, 32, 26, 5)
      const chipG = ctx.createLinearGradient(-52, 0, -20, 26)
      chipG.addColorStop(0, '#fffbeb')
      chipG.addColorStop(0.5, '#f5c84b')
      chipG.addColorStop(1, '#b45309')
      ctx.fillStyle = chipG
      ctx.fill()
      ctx.strokeStyle = '#78350f'
      ctx.lineWidth = 1.6
      ctx.stroke()
      // Keycard vault emblem on right
      drawDiamond(34, 14, 18, 18, '#38bdf8', '#fffbeb')
      drawDiamond(34, 14, 8, 8, '#ffffff')
      ctx.restore()
    } else if (rank === 'Q') {
      // Q = Gold Bullion Bar (3D isometric solid-gold ingot bar with stamped luster)
      ctx.save()
      ctx.translate(cx, cy + 4)
      ctx.rotate(-0.12)
      // Lower beveled gold base
      ctx.beginPath()
      ctx.moveTo(-74, 30)
      ctx.lineTo(-54, -36)
      ctx.lineTo(54, -36)
      ctx.lineTo(74, 30)
      ctx.closePath()
      const sideG = ctx.createLinearGradient(-74, -36, 74, 30)
      sideG.addColorStop(0, '#fef08a')
      sideG.addColorStop(0.45, '#d97706')
      sideG.addColorStop(1, '#78350f')
      ctx.fillStyle = sideG
      ctx.fill()
      ctx.lineWidth = 3.6
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Gleaming top flat ingot face
      ctx.beginPath()
      ctx.moveTo(-54, 12)
      ctx.lineTo(-40, -28)
      ctx.lineTo(40, -28)
      ctx.lineTo(54, 12)
      ctx.closePath()
      const topG = ctx.createLinearGradient(-44, -28, 44, 12)
      topG.addColorStop(0, '#ffffff')
      topG.addColorStop(0.32, '#fef08a')
      topG.addColorStop(0.66, '#f59e0b')
      topG.addColorStop(1, '#fde68a')
      ctx.fillStyle = topG
      ctx.fill()
      ctx.lineWidth = 2.4
      ctx.strokeStyle = '#b45309'
      ctx.stroke()

      // Stamped purity bars
      ctx.fillStyle = 'rgba(120, 53, 15, 0.72)'
      ctx.fillRect(-26, -13, 52, 5)
      ctx.fillRect(-18, -3, 36, 4)
      ctx.restore()
    } else if (rank === 'K') {
      // K = Ruby Crown Crest (faceted crimson shield crest crowned by sharp Art-Deco gold coronet)
      ctx.beginPath()
      ctx.moveTo(cx - 48, cy - 20)
      ctx.lineTo(cx + 48, cy - 20)
      ctx.lineTo(cx + 42, cy + 28)
      ctx.lineTo(cx, cy + 72)
      ctx.lineTo(cx - 42, cy + 28)
      ctx.closePath()
      const shieldG = ctx.createLinearGradient(cx - 48, cy - 20, cx + 48, cy + 72)
      shieldG.addColorStop(0, '#fda4af')
      shieldG.addColorStop(0.35, '#e11d48')
      shieldG.addColorStop(0.75, '#9f1239')
      shieldG.addColorStop(1, '#4c0519')
      ctx.fillStyle = shieldG
      ctx.fill()
      ctx.lineWidth = 4.2
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()

      // Golden coronet perched atop shield
      ctx.beginPath()
      ctx.moveTo(cx - 42, cy - 26)
      ctx.lineTo(cx - 50, cy - 62)
      ctx.lineTo(cx - 20, cy - 42)
      ctx.lineTo(cx, cy - 76)
      ctx.lineTo(cx + 20, cy - 42)
      ctx.lineTo(cx + 50, cy - 62)
      ctx.lineTo(cx + 42, cy - 26)
      ctx.closePath()
      const corG = ctx.createLinearGradient(cx, cy - 76, cx, cy - 26)
      corG.addColorStop(0, '#ffffff')
      corG.addColorStop(0.45, '#fde047')
      corG.addColorStop(1, '#b45309')
      ctx.fillStyle = corG
      ctx.fill()
      ctx.lineWidth = 2.8
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      drawDiamond(cx, cy + 16, 20, 28, '#ff4d6d', '#fffbeb')
    } else {
      // A = Diamond Vault Emblem (brilliant-cut ice diamond framed inside a precision gold vault wheel)
      // Outer rotary gold vault ring with 6 spokes
      ctx.beginPath()
      ctx.moveTo(cx + 72, cy)
      ctx.arc(cx, cy, 72, 0, Math.PI * 2)
      ctx.lineWidth = 10
      ctx.strokeStyle = '#f5c84b'
      ctx.stroke()
      ctx.lineWidth = 2.4
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()
      for (let s = 0; s < 6; s += 1) {
        const a = (s * Math.PI) / 3
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(a) * 32, cy + Math.sin(a) * 32)
        ctx.lineTo(cx + Math.cos(a) * 70, cy + Math.sin(a) * 70)
        ctx.strokeStyle = '#fde68a'
        ctx.lineWidth = 5.5
        ctx.stroke()
      }
      // Brilliant-cut diamond centerpiece
      ctx.beginPath()
      ctx.moveTo(cx - 34, cy - 42)
      ctx.lineTo(cx + 34, cy - 42)
      ctx.lineTo(cx + 54, cy - 12)
      ctx.lineTo(cx, cy + 54)
      ctx.lineTo(cx - 54, cy - 12)
      ctx.closePath()
      const diaG = ctx.createLinearGradient(cx - 50, cy - 42, cx + 50, cy + 54)
      diaG.addColorStop(0, '#ffffff')
      diaG.addColorStop(0.32, '#bae6fd')
      diaG.addColorStop(0.68, '#38bdf8')
      diaG.addColorStop(1, '#1d4ed8')
      ctx.fillStyle = diaG
      ctx.fill()
      ctx.lineWidth = 3.2
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.beginPath()
      ctx.moveTo(cx - 52, cy - 12)
      ctx.lineTo(cx + 52, cy - 12)
      ctx.moveTo(cx - 22, cy - 42)
      ctx.lineTo(cx - 18, cy - 12)
      ctx.lineTo(cx, cy + 52)
      ctx.lineTo(cx + 18, cy - 12)
      ctx.lineTo(cx + 22, cy - 42)
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'
      ctx.lineWidth = 2.2
      ctx.stroke()
    }
  } else if (family === 'carved-cartouche') {
    if (rank === '10') {
      // 10 = Turquoise Scarab (sacred winged scarab beetle holding a radiant gold sun orb)
      // Golden sun orb clutched at top
      ctx.beginPath()
      ctx.moveTo(cx + 16, cy - 58)
      ctx.arc(cx, cy - 58, 16, 0, Math.PI * 2)
      ctx.fillStyle = '#fde047'
      ctx.fill()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      // Curved gold scarab legs
      ctx.lineWidth = 5
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#f59e0b'
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(cx + side * 24, cy - 28)
        ctx.quadraticCurveTo(cx + side * 56, cy - 42, cx + side * 36, cy - 60)
        ctx.moveTo(cx + side * 38, cy + 4)
        ctx.lineTo(cx + side * 64, cy + 8)
        ctx.moveTo(cx + side * 32, cy + 36)
        ctx.quadraticCurveTo(cx + side * 58, cy + 52, cx + side * 44, cy + 68)
        ctx.stroke()
      }

      // Sculpted luminous turquoise scarab shell
      ctx.beginPath()
      ctx.ellipse(cx, cy + 12, 42, 54, 0, 0, Math.PI * 2)
      const scarabG = ctx.createRadialGradient(cx - 14, cy - 8, 6, cx, cy + 12, 58)
      scarabG.addColorStop(0, '#ccfbf1')
      scarabG.addColorStop(0.35, '#2dd4bf')
      scarabG.addColorStop(0.75, '#0f766e')
      scarabG.addColorStop(1, '#042f2e')
      ctx.fillStyle = scarabG
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#fde68a'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.beginPath()
      ctx.moveTo(cx - 38, cy - 10)
      ctx.quadraticCurveTo(cx, cy - 2, cx + 38, cy - 10)
      ctx.moveTo(cx, cy - 5)
      ctx.lineTo(cx, cy + 64)
      ctx.strokeStyle = '#fef08a'
      ctx.lineWidth = 3.2
      ctx.stroke()
    } else if (rank === 'J') {
      // J = Golden Ankh (ornate 3D beveled temple-gold Key of Life with turquoise inlay)
      const ankhG = ctx.createLinearGradient(cx - 46, cy - 72, cx + 46, cy + 74)
      ankhG.addColorStop(0, '#ffffff')
      ankhG.addColorStop(0.26, '#fef08a')
      ankhG.addColorStop(0.62, '#f59e0b')
      ankhG.addColorStop(1, '#92400e')

      // Vertical shaft + horizontal crossbar
      ctx.beginPath()
      ctx.roundRect(cx - 13, cy - 6, 26, 80, 7)
      ctx.roundRect(cx - 52, cy - 10, 104, 22, 8)
      ctx.fillStyle = ankhG
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      // Teardrop upper loop
      ctx.beginPath()
      ctx.moveTo(cx, cy - 8)
      ctx.bezierCurveTo(cx - 46, cy - 26, cx - 38, cy - 78, cx, cy - 78)
      ctx.bezierCurveTo(cx + 38, cy - 78, cx + 46, cy - 26, cx, cy - 8)
      ctx.closePath()
      ctx.lineWidth = 17
      ctx.strokeStyle = ankhG
      ctx.stroke()
      ctx.lineWidth = 2.8
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Center turquoise / amethyst temple gem inlay
      drawDiamond(cx, cy + 1, 12, 12, isArcane ? '#e879f9' : '#2dd4bf', '#ffffff')
    } else if (rank === 'Q') {
      // Q = Eye of Horus (gilded Wedjat eye with bold lapis arch, glowing turquoise iris & spiral curl)
      // Bold arching lapis eyebrow
      ctx.beginPath()
      ctx.moveTo(cx - 70, cy - 22)
      ctx.quadraticCurveTo(cx - 8, cy - 66, cx + 70, cy - 26)
      ctx.lineWidth = 12
      ctx.lineCap = 'round'
      ctx.strokeStyle = isArcane ? '#c084fc' : '#38bdf8'
      ctx.stroke()
      ctx.lineWidth = 3
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()

      // Almond eye sclera + golden kohl liner tail
      ctx.beginPath()
      ctx.moveTo(cx - 64, cy)
      ctx.quadraticCurveTo(cx - 4, cy - 42, cx + 56, cy)
      ctx.quadraticCurveTo(cx - 4, cy + 34, cx - 64, cy)
      ctx.closePath()
      ctx.fillStyle = '#fffbeb'
      ctx.fill()
      ctx.lineWidth = 5.5
      ctx.strokeStyle = '#f59e0b'
      ctx.stroke()

      // Extending tail + falcon drop + spiral cheek curl
      ctx.beginPath()
      ctx.moveTo(cx + 50, cy)
      ctx.lineTo(cx + 78, cy - 4)
      ctx.moveTo(cx - 6, cy + 18)
      ctx.lineTo(cx - 12, cy + 68)
      ctx.moveTo(cx + 6, cy + 18)
      ctx.quadraticCurveTo(cx + 38, cy + 44, cx + 52, cy + 66)
      ctx.quadraticCurveTo(cx + 66, cy + 52, cx + 44, cy + 42)
      ctx.lineWidth = 6.5
      ctx.strokeStyle = '#fde047'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Luminous turquoise iris + golden pupil
      const irisG = ctx.createRadialGradient(cx - 4, cy - 4, 3, cx, cy, 20)
      irisG.addColorStop(0, '#ffffff')
      irisG.addColorStop(0.35, isArcane ? '#e879f9' : '#2dd4bf')
      irisG.addColorStop(0.85, isArcane ? '#7e22ce' : '#0f766e')
      irisG.addColorStop(1, '#042f2e')
      ctx.beginPath()
      ctx.moveTo(cx + 19, cy)
      ctx.arc(cx, cy, 19, 0, Math.PI * 2)
      ctx.fillStyle = irisG
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(cx + 7, cy)
      ctx.arc(cx, cy, 7, 0, Math.PI * 2)
      ctx.fillStyle = '#0f172a'
      ctx.fill()
    } else if (rank === 'K') {
      // K = Amethyst Lotus (blooming sacred multi-petal radiant amethyst lotus flower)
      const drawPetal = (ang: number, w: number, h: number, light: string, dark: string) => {
        ctx.save()
        ctx.translate(cx, cy + 44)
        ctx.rotate(ang)
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.bezierCurveTo(w, -h * 0.35, w * 0.85, -h * 0.8, 0, -h)
        ctx.bezierCurveTo(-w * 0.85, -h * 0.8, -w, -h * 0.35, 0, 0)
        ctx.closePath()
        const pg = ctx.createLinearGradient(0, -h, 0, 0)
        pg.addColorStop(0, '#fdf4ff')
        pg.addColorStop(0.35, light)
        pg.addColorStop(1, dark)
        ctx.fillStyle = pg
        ctx.fill()
        ctx.lineWidth = 2.6
        ctx.strokeStyle = '#fef08a'
        ctx.stroke()
        ctx.restore()
      }
      drawPetal(-0.92, 24, 92, '#c084fc', '#581c87')
      drawPetal(0.92, 24, 92, '#c084fc', '#581c87')
      drawPetal(-0.48, 28, 108, '#e879f9', '#6b21a8')
      drawPetal(0.48, 28, 108, '#e879f9', '#6b21a8')
      drawPetal(0, 34, 122, '#f5d0fe', '#9333ea')
      // Golden lotus heart chalice
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.beginPath()
      ctx.ellipse(cx, cy + 46, 36, 12, 0, 0, Math.PI * 2)
      ctx.fillStyle = '#fbbf24'
      ctx.fill()
      ctx.strokeStyle = '#fffbeb'
      ctx.lineWidth = 2.4
      ctx.stroke()
    } else {
      // A = Pharaoh Sun Disc (blazing molten-gold solar disc with twin winged rays)
      // Radiant sunbeams
      drawStarPath(cx, cy, 12, 76, 50)
      const rayG = ctx.createRadialGradient(cx, cy, 14, cx, cy, 76)
      rayG.addColorStop(0, '#fffbeb')
      rayG.addColorStop(0.55, '#fbbf24')
      rayG.addColorStop(1, '#b45309')
      ctx.fillStyle = rayG
      ctx.fill()
      ctx.lineWidth = 2.8
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()

      // Twin royal golden wings spreading across the disc
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(cx + side * 26, cy - 10)
        ctx.quadraticCurveTo(cx + side * 66, cy - 30, cx + side * 80, cy - 4)
        ctx.quadraticCurveTo(cx + side * 56, cy + 20, cx + side * 24, cy + 16)
        ctx.closePath()
        ctx.fillStyle = isArcane ? '#c084fc' : '#2dd4bf'
        ctx.fill()
        ctx.lineWidth = 2.8
        ctx.strokeStyle = '#fef08a'
        ctx.stroke()
      }

      // Blazing molten gold sun sphere
      const sunG = ctx.createRadialGradient(cx - 12, cy - 12, 6, cx, cy, 38)
      sunG.addColorStop(0, '#ffffff')
      sunG.addColorStop(0.35, '#fef08a')
      sunG.addColorStop(0.75, '#f59e0b')
      sunG.addColorStop(1, '#b45309')
      ctx.beginPath()
      ctx.moveTo(cx + 38, cy)
      ctx.arc(cx, cy, 38, 0, Math.PI * 2)
      ctx.fillStyle = sunG
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()
    }
  } else if (family === 'candy-pillow') {
    if (rank === '10') {
      // 10 = Peach Jelly Heart (plump translucent 3D sugar-glazed peach gummy heart)
      drawHeartPath(cx, cy + 4, 68)
      const peachG = ctx.createRadialGradient(cx - 18, cy - 18, 8, cx, cy + 6, 76)
      peachG.addColorStop(0, '#fff7ed')
      peachG.addColorStop(0.28, '#fdba74')
      peachG.addColorStop(0.65, '#fb7185')
      peachG.addColorStop(1, '#be123c')
      ctx.fillStyle = peachG
      ctx.fill()
      ctx.lineWidth = 4.5
      ctx.strokeStyle = '#fff1f2'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Glossy jelly bean specular highlight
      ctx.save()
      ctx.translate(cx - 26, cy - 22)
      ctx.rotate(-0.55)
      ctx.beginPath()
      ctx.ellipse(0, 0, 18, 9, 0, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)'
      ctx.fill()
      ctx.restore()
    } else if (rank === 'J') {
      // J = Mint Star Drop (puffy rounded 5-point frosted mint-aqua candy star)
      ctx.lineJoin = 'round'
      drawStarPath(cx, cy + 2, 5, 72, 37)
      const mintG = ctx.createRadialGradient(cx - 16, cy - 18, 8, cx, cy + 4, 74)
      mintG.addColorStop(0, '#ffffff')
      mintG.addColorStop(0.32, '#99f6e4')
      mintG.addColorStop(0.68, '#14b8a6')
      mintG.addColorStop(1, '#0f766e')
      ctx.fillStyle = mintG
      ctx.fill()
      ctx.lineWidth = 5
      ctx.strokeStyle = '#f0fdfa'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      drawStarPath(cx, cy + 2, 5, 44, 22)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)'
      ctx.fill()
    } else if (rank === 'Q') {
      // Q = Berry Swirl Lollipop (spiral berry-and-cream candy disc on striped stick)
      // Candy stick angled down-left
      ctx.beginPath()
      ctx.moveTo(cx - 10, cy + 28)
      ctx.lineTo(cx - 46, cy + 78)
      ctx.lineWidth = 11
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#fff5f8'
      ctx.stroke()
      ctx.lineWidth = 4
      ctx.strokeStyle = '#ff66c4'
      ctx.stroke()

      const lcX = cx + 8
      const lcY = cy - 12
      const lr = 56
      const lolliG = ctx.createRadialGradient(lcX - 16, lcY - 16, 6, lcX, lcY, lr)
      lolliG.addColorStop(0, '#ffe4f5')
      lolliG.addColorStop(0.45, '#ec4899')
      lolliG.addColorStop(1, '#831843')
      ctx.beginPath()
      ctx.moveTo(lcX + lr, lcY)
      ctx.arc(lcX, lcY, lr, 0, Math.PI * 2)
      ctx.fillStyle = lolliG
      ctx.fill()
      ctx.lineWidth = 4.5
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Glossy spiral swirl arms
      ctx.beginPath()
      for (let step = 0; step <= 44; step += 1) {
        const t = step / 44
        const ang = t * Math.PI * 5.2
        const rad = t * (lr - 8)
        const sx = lcX + Math.cos(ang) * rad
        const sy = lcY + Math.sin(ang) * rad
        if (step === 0) ctx.moveTo(sx, sy)
        else ctx.lineTo(sx, sy)
      }
      ctx.strokeStyle = '#fffbeb'
      ctx.lineWidth = 7.5
      ctx.lineCap = 'round'
      ctx.stroke()
    } else if (rank === 'K') {
      // K = Glazed Sugar Gem (cushion-cut cotton-candy bonbon crystal)
      ctx.beginPath()
      ctx.moveTo(cx, cy - 72)
      ctx.quadraticCurveTo(cx + 68, cy - 48, cx + 68, cy)
      ctx.quadraticCurveTo(cx + 68, cy + 48, cx, cy + 72)
      ctx.quadraticCurveTo(cx - 68, cy + 48, cx - 68, cy)
      ctx.quadraticCurveTo(cx - 68, cy - 48, cx, cy - 72)
      ctx.closePath()
      const sugarG = ctx.createLinearGradient(cx - 64, cy - 68, cx + 64, cy + 68)
      sugarG.addColorStop(0, '#67e8f9')
      sugarG.addColorStop(0.45, '#c084fc')
      sugarG.addColorStop(0.78, '#ec4899')
      sugarG.addColorStop(1, '#701a75')
      ctx.fillStyle = sugarG
      ctx.fill()
      ctx.lineWidth = 4.5
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      drawDiamond(cx, cy, 42, 46, 'rgba(255,255,255,0.30)', '#ffffff')
      drawFourPointSpark(cx - 24, cy - 26, 12, '#ffffff')
    } else {
      // A = Golden Gummy Crown (glossy honey-gold jelly royal crown with candy drop tips)
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(cx - 58, cy + 46)
      ctx.lineTo(cx - 68, cy - 24)
      ctx.lineTo(cx - 30, cy + 6)
      ctx.lineTo(cx, cy - 48)
      ctx.lineTo(cx + 30, cy + 6)
      ctx.lineTo(cx + 68, cy - 24)
      ctx.lineTo(cx + 58, cy + 46)
      ctx.closePath()
      const gumG = ctx.createLinearGradient(cx, cy - 50, cx, cy + 50)
      gumG.addColorStop(0, '#fffbeb')
      gumG.addColorStop(0.32, '#fde047')
      gumG.addColorStop(0.72, '#f59e0b')
      gumG.addColorStop(1, '#c2410c')
      ctx.fillStyle = gumG
      ctx.fill()
      ctx.lineWidth = 4.5
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Round candy pearls on crown peaks
      for (const [bx, by, col] of [
        [cx - 68, cy - 30, '#ff66c4'],
        [cx, cy - 54, '#65e7ff'],
        [cx + 68, cy - 30, '#ff66c4'],
      ] as Array<[number, number, string]>) {
        ctx.beginPath()
        ctx.moveTo(bx + 11, by)
        ctx.arc(bx, by, 11, 0, Math.PI * 2)
        ctx.fillStyle = col
        ctx.fill()
        ctx.lineWidth = 2.6
        ctx.strokeStyle = '#ffffff'
        ctx.stroke()
      }
      ctx.beginPath()
      ctx.roundRect(cx - 58, cy + 32, 116, 20, 10)
      ctx.fillStyle = '#ea580c'
      ctx.fill()
      ctx.strokeStyle = '#fef08a'
      ctx.lineWidth = 3
      ctx.stroke()
    }
  } else {
    // forged-frontier
    if (rank === '10') {
      // 10 = Iron Spur (forged gunmetal & brass cowboy spur with 8-point spinning rowel wheel)
      // 8-point rowel wheel
      drawStarPath(cx + 34, cy - 26, 8, 36, 17)
      const rowelG = ctx.createRadialGradient(cx + 30, cy - 30, 4, cx + 34, cy - 26, 36)
      rowelG.addColorStop(0, '#ffffff')
      rowelG.addColorStop(0.45, '#fde047')
      rowelG.addColorStop(1, '#92400e')
      ctx.fillStyle = rowelG
      ctx.fill()
      ctx.lineWidth = 2.8
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      // Curved forged iron heel yoke + shank
      ctx.beginPath()
      ctx.moveTo(cx + 12, cy - 10)
      ctx.lineTo(cx - 10, cy + 8)
      ctx.lineWidth = 14
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#cbd5e1'
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(cx - 58, cy - 26)
      ctx.bezierCurveTo(cx - 66, cy + 44, cx + 10, cy + 68, cx + 44, cy + 30)
      ctx.lineWidth = 18
      ctx.lineCap = 'round'
      const ironYoke = ctx.createLinearGradient(cx - 60, cy - 20, cx + 46, cy + 56)
      ironYoke.addColorStop(0, '#94a3b8')
      ironYoke.addColorStop(0.5, '#475569')
      ironYoke.addColorStop(1, '#1e293b')
      ctx.strokeStyle = ironYoke
      ctx.stroke()
      ctx.lineWidth = 3.2
      ctx.strokeStyle = '#f5c84b'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      for (const [rx, ry] of [
        [cx - 58, cy - 26],
        [cx + 44, cy + 30],
        [cx + 34, cy - 26],
      ]) {
        ctx.beginPath()
        ctx.moveTo(rx + 8, ry)
        ctx.arc(rx, ry, 8, 0, Math.PI * 2)
        ctx.fillStyle = '#fbbf24'
        ctx.fill()
        ctx.strokeStyle = '#fffbeb'
        ctx.lineWidth = 2
        ctx.stroke()
      }
    } else if (rank === 'J') {
      // J = Brass Compass (polished antique brass pocket compass with crimson/ivory needle)
      // Top bail loop
      ctx.beginPath()
      ctx.moveTo(cx + 15, cy - 64)
      ctx.arc(cx, cy - 64, 15, 0, Math.PI * 2)
      ctx.lineWidth = 6
      ctx.strokeStyle = '#fde68a'
      ctx.stroke()

      // Outer brass casing
      ctx.beginPath()
      ctx.moveTo(cx + 62, cy + 8)
      ctx.arc(cx, cy + 8, 62, 0, Math.PI * 2)
      const brassG = ctx.createLinearGradient(cx - 62, cy - 54, cx + 62, cy + 70)
      brassG.addColorStop(0, '#fffbeb')
      brassG.addColorStop(0.35, '#f59e0b')
      brassG.addColorStop(0.72, '#92400e')
      brassG.addColorStop(1, '#fde68a')
      ctx.fillStyle = brassG
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Midnight compass face
      ctx.beginPath()
      ctx.moveTo(cx + 47, cy + 8)
      ctx.arc(cx, cy + 8, 47, 0, Math.PI * 2)
      ctx.fillStyle = '#0f172a'
      ctx.fill()
      ctx.lineWidth = 2.2
      ctx.strokeStyle = '#fde68a'
      ctx.stroke()

      // Cardinal ticks
      for (let t = 0; t < 8; t += 1) {
        const a = (t * Math.PI) / 4
        const r0 = t % 2 === 0 ? 32 : 38
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(a) * r0, cy + 8 + Math.sin(a) * r0)
        ctx.lineTo(cx + Math.cos(a) * 44, cy + 8 + Math.sin(a) * 44)
        ctx.strokeStyle = '#fde68a'
        ctx.lineWidth = t % 2 === 0 ? 3 : 1.6
        ctx.stroke()
      }

      // Red-North / Ivory-South double compass needle
      ctx.save()
      ctx.translate(cx, cy + 8)
      ctx.rotate(0.55)
      ctx.beginPath()
      ctx.moveTo(0, -38)
      ctx.lineTo(10, 0)
      ctx.lineTo(-10, 0)
      ctx.closePath()
      ctx.fillStyle = '#ef4444'
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(0, 38)
      ctx.lineTo(10, 0)
      ctx.lineTo(-10, 0)
      ctx.closePath()
      ctx.fillStyle = '#e2e8f0'
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(6, 0)
      ctx.arc(0, 0, 6, 0, Math.PI * 2)
      ctx.fillStyle = '#fde047'
      ctx.fill()
      ctx.restore()
    } else if (rank === 'Q') {
      // Q = Molten Horseshoe (glowing forged iron-to-molten-gold lucky horseshoe with nail slots)
      ctx.beginPath()
      ctx.moveTo(cx - 46, cy - 54)
      ctx.bezierCurveTo(cx - 72, cy + 44, cx - 34, cy + 68, cx, cy + 68)
      ctx.bezierCurveTo(cx + 34, cy + 68, cx + 72, cy + 44, cx + 46, cy - 54)
      ctx.lineWidth = 26
      ctx.lineCap = 'round'
      const shoeG = ctx.createLinearGradient(cx, cy - 58, cx, cy + 72)
      shoeG.addColorStop(0, '#fff7ed')
      shoeG.addColorStop(0.28, '#fbbf24')
      shoeG.addColorStop(0.65, '#f97316')
      shoeG.addColorStop(1, '#dc2626')
      ctx.strokeStyle = shoeG
      ctx.stroke()

      ctx.lineWidth = 4
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Stamped nail slots along horseshoe curve
      const nails: Array<[number, number]> = [
        [cx - 48, cy - 22],
        [cx - 46, cy + 12],
        [cx - 28, cy + 44],
        [cx + 28, cy + 44],
        [cx + 46, cy + 12],
        [cx + 48, cy - 22],
      ]
      for (const [nx, ny] of nails) {
        ctx.beginPath()
        ctx.moveTo(nx + 4.5, ny)
        ctx.arc(nx, ny, 4.5, 0, Math.PI * 2)
        ctx.fillStyle = '#451a03'
        ctx.fill()
      }
    } else if (rank === 'K') {
      // K = Crimson Ace Seal (scalloped wax sovereign seal with embossed gold spade/ace crest)
      drawStarPath(cx, cy, 14, 72, 60)
      const waxG = ctx.createRadialGradient(cx - 18, cy - 18, 10, cx, cy, 74)
      waxG.addColorStop(0, '#fb7185')
      waxG.addColorStop(0.45, '#dc2626')
      waxG.addColorStop(0.85, '#7f1d1d')
      waxG.addColorStop(1, '#450a0a')
      ctx.fillStyle = waxG
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#fde68a'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.beginPath()
      ctx.moveTo(cx + 48, cy)
      ctx.arc(cx, cy, 48, 0, Math.PI * 2)
      ctx.strokeStyle = '#fbbf24'
      ctx.lineWidth = 3
      ctx.stroke()

      // Embossed gilded Ace Spade emblem in seal center
      ctx.beginPath()
      ctx.moveTo(cx, cy - 36)
      ctx.bezierCurveTo(cx + 38, cy - 2, cx + 34, cy + 24, cx + 10, cy + 18)
      ctx.lineTo(cx + 16, cy + 34)
      ctx.lineTo(cx - 16, cy + 34)
      ctx.lineTo(cx - 10, cy + 18)
      ctx.bezierCurveTo(cx - 34, cy + 24, cx - 38, cy - 2, cx, cy - 36)
      ctx.closePath()
      const spadeG = ctx.createLinearGradient(cx, cy - 36, cx, cy + 34)
      spadeG.addColorStop(0, '#ffffff')
      spadeG.addColorStop(0.4, '#fde047')
      spadeG.addColorStop(1, '#b45309')
      ctx.fillStyle = spadeG
      ctx.fill()
      ctx.lineWidth = 2.2
      ctx.strokeStyle = '#450a0a'
      ctx.stroke()
    } else {
      // A = Golden Sheriff Star (gleaming 6-point ball-tipped beveled marshal star badge)
      drawStarPath(cx, cy, 6, 72, 34, -Math.PI / 2)
      const starG = ctx.createRadialGradient(cx - 18, cy - 18, 6, cx, cy, 74)
      starG.addColorStop(0, '#ffffff')
      starG.addColorStop(0.3, '#fef08a')
      starG.addColorStop(0.68, '#f59e0b')
      starG.addColorStop(1, '#92400e')
      ctx.fillStyle = starG
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#fffbeb'
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      // Ball-tips at all 6 star vertices
      for (let i = 0; i < 6; i += 1) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 3
        const tx = cx + Math.cos(ang) * 72
        const ty = cy + Math.sin(ang) * 72
        ctx.beginPath()
        ctx.moveTo(tx + 7.5, ty)
        ctx.arc(tx, ty, 7.5, 0, Math.PI * 2)
        ctx.fillStyle = '#fef08a'
        ctx.fill()
        ctx.lineWidth = 2
        ctx.strokeStyle = '#78350f'
        ctx.stroke()
      }
      // Engraved inner marshal medallion
      ctx.beginPath()
      ctx.moveTo(cx + 22, cy)
      ctx.arc(cx, cy, 22, 0, Math.PI * 2)
      ctx.fillStyle = '#b45309'
      ctx.fill()
      ctx.lineWidth = 2.8
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()
      drawDiamond(cx, cy, 9, 9, '#fffbeb')
    }
  }
  ctx.restore()

  // Crisp upper specular star sparkles accentuating the artifact
  drawFourPointSpark(60, 56, 11, '#ffffff')
  drawFourPointSpark(194, 62, 8.5, hiHex)

  // ── LAYER 3: COMPACT METALLIC MICRO-BADGE (`10`/`J`/`Q`/`K`/`A`) IN BOTTOM-RIGHT CORNER ──
  const badgeW = label.length >= 2 ? 62 : 48
  const badgeH = 44
  const badgeX = size - badgeW - 14
  const badgeY = size - badgeH - 14
  const badgeCx = badgeX + badgeW * 0.5
  const badgeCy = badgeY + badgeH * 0.5

  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)'
  ctx.shadowBlur = 10
  ctx.shadowOffsetY = 3
  ctx.beginPath()
  ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 12)
  const badgeBg = ctx.createLinearGradient(badgeX, badgeY, badgeX, badgeY + badgeH)
  badgeBg.addColorStop(0, '#1e293b')
  badgeBg.addColorStop(0.5, '#0b1020')
  badgeBg.addColorStop(1, '#040711')
  ctx.fillStyle = badgeBg
  ctx.fill()
  const badgeRim = ctx.createLinearGradient(badgeX, badgeY, badgeX + badgeW, badgeY + badgeH)
  badgeRim.addColorStop(0, '#fffbeb')
  badgeRim.addColorStop(0.45, trimHex)
  badgeRim.addColorStop(1, rimHex)
  ctx.lineWidth = 3.2
  ctx.strokeStyle = badgeRim
  ctx.stroke()
  ctx.restore()

  // Upper glass bevel highlight inside micro-badge
  ctx.beginPath()
  ctx.roundRect(badgeX + 4, badgeY + 3, badgeW - 8, badgeH * 0.38, 7)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)'
  ctx.fill()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `900 ${label.length >= 2 ? 27 : 30}px "Arial Black", Impact, Arial, sans-serif`
  ctx.lineJoin = 'round'
  ctx.lineWidth = 5
  ctx.strokeStyle = '#050812'
  ctx.strokeText(label, badgeCx, badgeCy + 1.5, badgeW - 10)
  const microGrad = ctx.createLinearGradient(badgeCx, badgeY + 6, badgeCx, badgeY + badgeH - 6)
  microGrad.addColorStop(0, '#ffffff')
  microGrad.addColorStop(0.55, '#fef08a')
  microGrad.addColorStop(1, trimHex)
  ctx.fillStyle = microGrad
  ctx.fillText(label, badgeCx, badgeCy + 1.5, badgeW - 10)

  return Texture.from(canvas)
}

function drawCell(
  view: CellView,
  color: number,
  highlighted: boolean,
  width: number,
  height: number,
  rimColor: number,
  expandedWild = false,
  cascadeGlow = false,
  specialGlowColor?: number,
) {
  view.panel.clear()
  // Translucent dark-glass cell so the vivid widescreen world glows cleanly right behind the reels
  view.panel.roundRect(0, 0, width, height, 10)
  view.panel.fill({
    color: cascadeGlow
      ? 0x3b2a08
      : expandedWild
        ? 0x2a1f09
        : highlighted
          ? 0x261d0b
          : specialGlowColor !== undefined
            ? 0x101728
            : 0x070d18,
    alpha: cascadeGlow ? 0.62 : expandedWild ? 0.56 : highlighted ? 0.52 : specialGlowColor !== undefined ? 0.50 : 0.36,
  })
  const strokeCol = cascadeGlow
    ? 0xfff3b0
    : specialGlowColor !== undefined && !expandedWild
      ? specialGlowColor
      : rimColor
  view.panel.stroke({
    color: strokeCol,
    width: cascadeGlow ? 3 : expandedWild ? 2.4 : highlighted ? 2.2 : specialGlowColor !== undefined ? 1.9 : 1.05,
    alpha: cascadeGlow ? 0.98 : expandedWild || highlighted ? 0.94 : specialGlowColor !== undefined ? 0.85 : 0.28,
  })

  // Subtle top-edge inner glass specular highlight
  if (width > 24 && height > 20) {
    view.panel.moveTo(9, 1.8)
    view.panel.lineTo(width - 9, 1.8)
    view.panel.stroke({
      color: 0xffffff,
      width: 1.2,
      alpha: highlighted || cascadeGlow || specialGlowColor !== undefined ? 0.32 : 0.12,
    })
  }

  view.mask.clear()
  view.mask.roundRect(2, 2, Math.max(4, width - 4), Math.max(4, height - 4), 8)
  view.mask.fill(0xffffff)
  view.label.style.fill = color
  view.label.style.fontSize = Math.min(26, Math.max(11, height * 0.3))
}

function drawSpecialSymbolBadge(
  cell: CellView,
  badgeText: string | undefined,
  glowColor: number,
  cellW: number,
  cellH: number,
) {
  if (!badgeText || cellW < 36 || cellH < 36) {
    cell.badgeContainer.visible = false
    return
  }
  cell.badgeContainer.visible = true
  const fontSize = Math.max(7.5, Math.min(10.5, cellW * 0.105))
  cell.badgeText.style.fontSize = fontSize
  cell.badgeText.text = badgeText
  const pillW = Math.min(cellW - 8, Math.max(36, Math.ceil(cell.badgeText.width + 12)))
  const pillH = Math.max(14, Math.min(18, cellH * 0.2))
  const cx = cellW * 0.5
  const cy = cellH - pillH * 0.5 - 3
  cell.badgeContainer.position.set(cx, cy)

  cell.badgeBg.clear()
  cell.badgeBg.roundRect(-pillW / 2, -pillH / 2 + 1, pillW, pillH, pillH / 2)
  cell.badgeBg.fill({ color: 0x02050c, alpha: 0.72 })
  cell.badgeBg.roundRect(-pillW / 2, -pillH / 2, pillW, pillH, pillH / 2)
  cell.badgeBg.fill({ color: 0x0a1020, alpha: 0.94 })
  cell.badgeBg.stroke({ color: glowColor, width: 1.5, alpha: 0.96 })
  cell.badgeText.position.set(0, 0.5)
}

function isLivingSymbol(symbol: SlotSymbolDefinition): boolean {
  return (
    symbol.kind !== 'regular' ||
    symbol.id.endsWith('-hero') ||
    symbol.id.endsWith('-mid1') ||
    symbol.id.endsWith('-mid2')
  )
}

function isImpactSymbol(symbol: SlotSymbolDefinition): boolean {
  return (
    symbol.kind === 'wild' ||
    symbol.kind === 'scatter' ||
    symbol.kind === 'bonus' ||
    symbol.kind === 'multiplier' ||
    symbol.id.endsWith('-hero')
  )
}

function createCell(width: number, height: number, rimColor: number): CellView {
  const container = new Container()
  const panelGraphic = new Graphics()
  const maskGraphic = new Graphics()
  const art = new Sprite(Texture.WHITE)
  art.anchor.set(0.5)
  art.visible = false
  art.alpha = 0
  art.mask = maskGraphic

  const label = new Text({
    text: '',
    style: new TextStyle({
      fontFamily: 'Arial, sans-serif',
      fontSize: Math.min(26, Math.max(11, height * 0.3)),
      fontWeight: '700',
      fill: 0xffffff,
      align: 'center',
    }),
  })
  label.anchor.set(0.5)
  label.visible = false

  const badgeContainer = new Container()
  badgeContainer.visible = false
  const badgeBg = new Graphics()
  const badgeText = new Text({
    text: '',
    style: new TextStyle({
      fontFamily: '"Arial Black", Arial, sans-serif',
      fontSize: 9.5,
      fontWeight: '900',
      fill: 0xfff8dc,
      letterSpacing: 0.5,
      align: 'center',
    }),
  })
  badgeText.anchor.set(0.5)
  badgeContainer.addChild(badgeBg, badgeText)

  const coinContainer = new Container()
  coinContainer.visible = false
  const coinBg = new Graphics()
  const coinFlash = new Graphics()
  const coinText = new Text({
    text: '',
    style: new TextStyle({
      fontFamily: '"Arial Black", Arial, sans-serif',
      fontSize: 11,
      fontWeight: '900',
      fill: 0x1a0f00,
      align: 'center',
    }),
  })
  coinText.anchor.set(0.5)
  coinContainer.addChild(coinBg, coinText, coinFlash)

  container.addChild(panelGraphic, maskGraphic, art, label, badgeContainer, coinContainer)
  const view: CellView = {
    container,
    panel: panelGraphic,
    mask: maskGraphic,
    label,
    badgeContainer,
    badgeBg,
    badgeText,
    coinContainer,
    coinBg,
    coinFlash,
    coinText,
    art,
    baseArtScale: 1,
    symbolKind: 'regular',
    isLiving: false,
    isImpact: false,
    landedAt: -1,
    focusAlpha: 1,
  }
  drawCell(view, 0xffffff, false, width, height, rimColor)
  art.position.set(width / 2, height / 2)
  label.position.set(width / 2, height / 2)
  container.pivot.set(width / 2, height / 2)
  return view
}

function coinStyleForModifier(modifier?: HoldAndWinCoin['modifier']): {
  outer: number
  inner: number
  rim: number
  textColor: number
  tag: string
} {
  switch (modifier) {
    case 'collector':
      return { outer: 0x34d399, inner: 0x059669, rim: 0xd1fae5, textColor: 0x022c22, tag: 'COL ' }
    case 'doubler':
      return { outer: 0xc084fc, inner: 0x7e22ce, rim: 0xf3e8ff, textColor: 0xffffff, tag: '×2 ' }
    case 'payer':
      return { outer: 0x38bdf8, inner: 0x0284c7, rim: 0xe0f2fe, textColor: 0x082f49, tag: '+' }
    case 'mini':
      return { outer: 0x60a5fa, inner: 0x1d4ed8, rim: 0xdbeafe, textColor: 0xffffff, tag: 'MINI ' }
    case 'minor':
      return { outer: 0xa78bfa, inner: 0x5b21b6, rim: 0xede9fe, textColor: 0xffffff, tag: 'MIN ' }
    case 'major':
      return { outer: 0xfb7185, inner: 0xbe123c, rim: 0xffe4e6, textColor: 0xffffff, tag: 'MAJ ' }
    case 'grand':
      return { outer: 0xfef08a, inner: 0xd97706, rim: 0xffffff, textColor: 0x1c0f00, tag: 'GRAND ' }
    default:
      return { outer: 0xf5c84b, inner: 0xd99b1e, rim: 0xfff5c2, textColor: 0x1a0f00, tag: '' }
  }
}

function drawStickyCoinMedallion(
  cell: CellView,
  value: number,
  cellW: number,
  cellH: number,
  lockProgress: number,
  modifier?: HoldAndWinCoin['modifier'],
) {
  const radius = Math.min(24, Math.max(14, Math.min(cellW, cellH) * 0.27))
  const cx = cellW / 2
  const cy = Math.max(radius + 3, cellH - radius - 4)
  const palette = coinStyleForModifier(modifier)

  cell.coinContainer.visible = true
  cell.coinContainer.position.set(cx, cy)

  const popScale = lockProgress < 1 ? 1 + Math.sin(lockProgress * Math.PI) * 0.28 : 1
  cell.coinContainer.scale.set(popScale)

  cell.coinBg.clear()
  cell.coinBg.circle(0, 1.5, radius + 2.5)
  cell.coinBg.fill({ color: 0x05080f, alpha: 0.78 })

  cell.coinBg.circle(0, 0, radius)
  cell.coinBg.fill({ color: palette.outer, alpha: 0.99 })
  cell.coinBg.stroke({ color: palette.rim, width: 1.9, alpha: 0.96 })

  cell.coinBg.circle(0, 0, Math.max(4, radius - 3))
  cell.coinBg.fill({ color: palette.inner, alpha: 0.98 })
  cell.coinBg.stroke({ color: 0x090d16, width: 1.1, alpha: 0.55 })

  cell.coinBg.ellipse(0, -radius * 0.34, radius * 0.56, radius * 0.24)
  cell.coinBg.fill({ color: 0xffffff, alpha: 0.38 })

  cell.coinText.text = modifier === 'grand' ? 'GRAND' : `${palette.tag}${value}×`
  cell.coinText.style.fill = palette.textColor
  cell.coinText.style.fontSize = cell.coinText.text.length > 5 ? 8.5 : radius >= 18 ? 11 : 9.5
  cell.coinText.position.set(0, 0.5)

  cell.coinFlash.clear()
  if (lockProgress < 1) {
    const flashAlpha = Math.max(0, 1 - lockProgress)
    cell.coinFlash.circle(0, 0, radius + lockProgress * radius * 0.95)
    cell.coinFlash.stroke({ color: palette.rim, width: 2.6 * flashAlpha + 0.5, alpha: flashAlpha * 0.92 })
    cell.coinFlash.circle(0, 0, radius)
    cell.coinFlash.fill({ color: 0xffffff, alpha: flashAlpha * 0.5 })
  }
}

/**
 * Draws an architectural per-game cabinet frame tightly around the centered reel bay,
 * leaving the surrounding 16:9 widescreen artwork & hero wings completely open.
 */
function drawArchitecturalCabinetFrame(
  g: Graphics,
  spec: CabinetThemeSpec,
  atm: SlotAtmosphere,
  frameX: number,
  frameY: number,
  frameW: number,
  frameH: number,
  plaqueW: number,
  plaqueY: number,
  isBonusMode: boolean,
  clock: number,
) {
  g.clear()
  const cx = frameX + frameW / 2
  const cs = spec.cornerStyle
  const pulse = 0.5 + 0.5 * Math.sin(clock * 5.2)
  const trim = isBonusMode ? 0xffd43b : spec.trimColor
  const inner = isBonusMode ? 0xfff3bf : spec.innerAccent

  // Outer atmospheric drop shadow tightly hugging the reel frame
  g.roundRect(frameX - 10, frameY - 8, frameW + 20, frameH + 18, 18)
  g.fill({ color: 0x03060d, alpha: 0.42 })

  // Main architectural bezel rim tightly framing the reel bay
  g.roundRect(frameX - 7, frameY - 6, frameW + 14, frameH + 12, 16)
  g.fill({ color: spec.bezelColor, alpha: 0.72 })
  g.stroke({ color: trim, width: isBonusMode ? 3.2 : 2.4, alpha: isBonusMode ? 0.98 : 0.90 })

  // Inner metallic filigree trim line
  g.roundRect(frameX - 3, frameY - 2, frameW + 6, frameH + 4, 13)
  g.stroke({ color: inner, width: 1.1, alpha: isBonusMode ? 0.72 : 0.45 })

  // Pulsing radiant golden-crimson bonus aura border around the reel frame
  if (isBonusMode) {
    const crimsonPulse = 0.5 + 0.5 * Math.sin(clock * 6.8 + 1.1)
    g.roundRect(frameX - 18, frameY - 17, frameW + 36, frameH + 34, 24)
    g.stroke({ color: 0xf43f5e, width: 7.5 + crimsonPulse * 4.5, alpha: 0.16 + crimsonPulse * 0.22 })
    g.roundRect(frameX - 13, frameY - 12, frameW + 26, frameH + 24, 21)
    g.stroke({ color: 0xffd43b, width: 4.5 + pulse * 3.0, alpha: 0.30 + pulse * 0.34 })
    g.roundRect(frameX - 9, frameY - 8, frameW + 18, frameH + 16, 18)
    g.stroke({ color: 0xfff3bf, width: 1.8 + pulse * 0.9, alpha: 0.45 + pulse * 0.32 })
  }

  // Per-game architectural crown & flanking structure
  const roofBaseY = frameY - 6

  if (cs === 'torii' || cs === 'cyber') {
    // Lacquered Torii / Cyber-Samurai upturned roof eaves perched above the reel bay
    const wingExt = 22
    g.poly([
      frameX - wingExt, roofBaseY - 12,
      frameX - 6, roofBaseY - 4,
      frameX + frameW + 6, roofBaseY - 4,
      frameX + frameW + wingExt, roofBaseY - 12,
      frameX + frameW + wingExt - 5, roofBaseY - 2,
      frameX + frameW + 8, roofBaseY + 3,
      frameX - 8, roofBaseY + 3,
      frameX - wingExt + 5, roofBaseY - 2,
    ])
    g.fill({ color: cs === 'torii' ? 0x5c142e : 0x0d2138, alpha: 0.95 })
    g.stroke({ color: trim, width: 2.2, alpha: 0.96 })

    // Lower secondary torii tie-beam
    g.roundRect(frameX - 14, roofBaseY + 1, frameW + 28, 5, 2)
    g.fill({ color: trim, alpha: 0.85 })

    // Lacquered side trim pillars with cyber/shrine seam accents
    for (const px of [frameX - 11, frameX + frameW + 5]) {
      g.roundRect(px, frameY + 2, 6, frameH - 4, 3)
      g.fill({ color: spec.bezelColor, alpha: 0.92 })
      g.stroke({ color: trim, width: 1.3, alpha: 0.82 })
      g.moveTo(px + 3, frameY + 14)
      g.lineTo(px + 3, frameY + frameH - 14)
      g.stroke({ color: inner, width: 1.4, alpha: 0.55 + pulse * 0.3 })
    }
  } else if (cs === 'column') {
    // Olympian classical marble pediment & fluted flanking pillars
    const pedW = Math.min(frameW + 26, frameW + 30)
    g.poly([
      cx, roofBaseY - 30,
      cx - pedW / 2, roofBaseY,
      cx + pedW / 2, roofBaseY,
    ])
    g.fill({ color: 0x1f2a3c, alpha: 0.90 })
    g.stroke({ color: trim, width: 2.3, alpha: 0.94 })

    // Marble architrave molding
    g.roundRect(frameX - 15, roofBaseY - 2, frameW + 30, 7, 3)
    g.fill({ color: 0x2d3a4f, alpha: 0.95 })
    g.stroke({ color: trim, width: 1.6, alpha: 0.9 })

    // Left & right fluted marble-gold columns
    for (const side of [-1, 1]) {
      const colX = side < 0 ? frameX - 15 : frameX + frameW + 5
      // Column shaft
      g.roundRect(colX, frameY + 8, 10, frameH - 16, 2)
      g.fill({ color: 0x2a364a, alpha: 0.92 })
      g.stroke({ color: trim, width: 1.4, alpha: 0.85 })
      // Fluted vertical lines
      g.moveTo(colX + 3.5, frameY + 12)
      g.lineTo(colX + 3.5, frameY + frameH - 12)
      g.moveTo(colX + 6.5, frameY + 12)
      g.lineTo(colX + 6.5, frameY + frameH - 12)
      g.stroke({ color: inner, width: 0.9, alpha: 0.45 })
      // Capital & plinth
      g.roundRect(colX - 2, frameY + 2, 14, 7, 2)
      g.roundRect(colX - 2, frameY + frameH - 9, 14, 7, 2)
      g.fill({ color: trim, alpha: 0.92 })
    }
  } else if (cs === 'rivet') {
    // Riveted Armored Steel Vault Arch
    g.poly([
      frameX + 18, roofBaseY - 20,
      frameX + frameW - 18, roofBaseY - 20,
      frameX + frameW + 8, roofBaseY + 2,
      frameX - 8, roofBaseY + 2,
    ])
    g.fill({ color: 0x1a2636, alpha: 0.94 })
    g.stroke({ color: trim, width: 2.2, alpha: 0.92 })
    // Heavy brass rivets along top & bottom steel flange
    const rivetSteps = 7
    for (let i = 0; i <= rivetSteps; i += 1) {
      const rx = frameX + 10 + (i / rivetSteps) * (frameW - 20)
      g.circle(rx, frameY - 3, 2.5)
      g.circle(rx, frameY + frameH + 3, 2.5)
      g.fill({ color: trim, alpha: 0.94 })
    }
  } else if (cs === 'saloon' || cs === 'dock') {
    // Weathered Western Timber Saloon / Bayou Dock Beams with iron brackets
    g.roundRect(frameX - 18, roofBaseY - 12, frameW + 36, 15, 4)
    g.fill({ color: cs === 'saloon' ? 0x3b2113 : 0x183029, alpha: 0.95 })
    g.stroke({ color: trim, width: 2, alpha: 0.9 })
    // Vertical side timber posts
    for (const px of [frameX - 12, frameX + frameW + 5]) {
      g.roundRect(px, frameY + 2, 7, frameH - 4, 2)
      g.fill({ color: cs === 'saloon' ? 0x321c10 : 0x142822, alpha: 0.92 })
      g.stroke({ color: trim, width: 1.3, alpha: 0.78 })
    }
    // Corner iron stud plates
    for (const [bx, by] of [
      [frameX - 10, frameY - 4],
      [frameX + frameW + 10, frameY - 4],
      [frameX - 10, frameY + frameH + 4],
      [frameX + frameW + 10, frameY + frameH + 4],
    ]) {
      g.circle(bx, by, 3.6)
      g.fill({ color: trim, alpha: 0.95 })
      g.circle(bx - 1, by - 1, 1.3)
      g.fill({ color: 0xffffff, alpha: 0.75 })
    }
  } else if (cs === 'marquee') {
    // Art-Deco Chrome Vegas Frame with Chasing Marquee Bulbs
    g.roundRect(frameX - 11, frameY - 10, frameW + 22, frameH + 20, 18)
    g.stroke({ color: 0xe2e8f0, width: 2.2, alpha: 0.85 })
    const phase = Math.floor(clock * 6)
    const hBulbs = Math.max(10, Math.floor(frameW / 32))
    for (let i = 0; i <= hBulbs; i += 1) {
      const bx = frameX + (i / hBulbs) * frameW
      const litTop = (i + phase) % 2 === 0
      g.circle(bx, frameY - 7, 2.7)
      g.fill({ color: litTop ? 0xfff3bf : 0xff6b6b, alpha: litTop ? 0.98 : 0.72 })
      g.circle(bx, frameY + frameH + 7, 2.7)
      g.fill({ color: !litTop ? 0xfff3bf : 0xff6b6b, alpha: !litTop ? 0.98 : 0.72 })
    }
    const vBulbs = Math.max(6, Math.floor(frameH / 38))
    for (let i = 1; i < vBulbs; i += 1) {
      const by = frameY + (i / vBulbs) * frameH
      const lit = (i + phase) % 2 === 0
      g.circle(frameX - 7, by, 2.6)
      g.circle(frameX + frameW + 7, by, 2.6)
      g.fill({ color: lit ? 0xffd166 : 0xff6b6b, alpha: lit ? 0.96 : 0.7 })
    }
  } else if (cs === 'gothic' || cs === 'arcane') {
    // Gothic Pointed Stone Arch & Arcane Finials
    g.poly([
      cx, roofBaseY - 32,
      cx - frameW * 0.24, roofBaseY - 16,
      frameX - 10, roofBaseY + 2,
      frameX + frameW + 10, roofBaseY + 2,
      cx + frameW * 0.24, roofBaseY - 16,
    ])
    g.fill({ color: 0x1d1130, alpha: 0.92 })
    g.stroke({ color: trim, width: 2.2, alpha: 0.95 })
    for (const [fx, fy] of [
      [frameX - 8, frameY - 4],
      [frameX + frameW + 8, frameY - 4],
      [frameX - 8, frameY + frameH + 4],
      [frameX + frameW + 8, frameY + frameH + 4],
    ]) {
      g.poly([fx, fy - 7, fx + 6, fy, fx, fy + 7, fx - 6, fy])
      g.fill({ color: trim, alpha: 0.9 })
      g.stroke({ color: inner, width: 1.2, alpha: 0.95 })
    }
  } else if (cs === 'equalizer' || cs === 'hazard') {
    // Neon Cyber Stage / Iron Arena Angled Truss Brackets
    for (const [bx, by, dx, dy] of [
      [frameX - 10, frameY - 9, 1, 1],
      [frameX + frameW + 10, frameY - 9, -1, 1],
      [frameX - 10, frameY + frameH + 9, 1, -1],
      [frameX + frameW + 10, frameY + frameH + 9, -1, -1],
    ]) {
      g.moveTo(bx, by + dy * 24)
      g.lineTo(bx, by)
      g.lineTo(bx + dx * 28, by)
      g.stroke({ color: trim, width: 3.4, alpha: 0.98 })
      g.moveTo(bx + dx * 5, by + dy * 5)
      g.lineTo(bx + dx * 20, by + dy * 5)
      g.stroke({ color: inner, width: 1.5, alpha: 0.8 })
    }
  } else if (cs === 'chevron') {
    // Egyptian Winged Sandstone Cornice
    g.poly([
      frameX - 16, roofBaseY - 12,
      frameX + frameW + 16, roofBaseY - 12,
      frameX + frameW + 6, roofBaseY + 2,
      frameX - 6, roofBaseY + 2,
    ])
    g.fill({ color: 0x342113, alpha: 0.95 })
    g.stroke({ color: trim, width: 2.2, alpha: 0.94 })
  } else if (cs === 'candy' || cs === 'arcade') {
    // Scalloped Frosted Candy / Barn Arcade Awning Trim
    const scallopCount = Math.max(8, Math.floor(frameW / 34))
    const sw = frameW / scallopCount
    for (let i = 0; i < scallopCount; i += 1) {
      const sx = frameX + (i + 0.5) * sw
      g.circle(sx, roofBaseY + 1, sw * 0.42)
      g.fill({ color: i % 2 === 0 ? trim : inner, alpha: 0.88 })
    }
  } else {
    // Flame / Forge Winged Crest
    g.poly([
      cx, roofBaseY - 26,
      cx - frameW * 0.34, roofBaseY - 10,
      frameX - 14, roofBaseY + 2,
      frameX + frameW + 14, roofBaseY + 2,
      cx + frameW * 0.34, roofBaseY - 10,
    ])
    g.fill({ color: spec.bezelColor, alpha: 0.94 })
    g.stroke({ color: trim, width: 2.2, alpha: 0.95 })
  }

  // Embossed Metallic Logo Plaque perched cleanly centered over the top arch
  const pw = Math.min(frameW - 16, Math.max(176, plaqueW))
  const ph = 30
  const halfW = pw / 2
  const cut = 11
  const py = plaqueY

  // Plaque drop shadow
  g.poly([
    cx - halfW + cut, py - ph / 2 + 3,
    cx + halfW - cut, py - ph / 2 + 3,
    cx + halfW + 2, py + 3,
    cx + halfW - cut, py + ph / 2 + 3,
    cx - halfW + cut, py + ph / 2 + 3,
    cx - halfW - 2, py + 3,
  ])
  g.fill({ color: 0x020409, alpha: 0.82 })

  // Plaque metallic shield body
  g.poly([
    cx - halfW + cut, py - ph / 2,
    cx + halfW - cut, py - ph / 2,
    cx + halfW, py,
    cx + halfW - cut, py + ph / 2,
    cx - halfW + cut, py + ph / 2,
    cx - halfW, py,
  ])
  g.fill({ color: atm.surfaceDeep, alpha: 0.97 })
  g.stroke({ color: trim, width: 2.4, alpha: 0.98 })

  // Inner top sheen & metallic pinstripe
  g.poly([
    cx - halfW + cut + 3, py - ph / 2 + 3,
    cx + halfW - cut - 3, py - ph / 2 + 3,
    cx + halfW - 4, py,
    cx + halfW - cut - 3, py + ph / 2 - 3,
    cx - halfW + cut + 3, py + ph / 2 - 3,
    cx - halfW + 4, py,
  ])
  g.stroke({ color: inner, width: 1, alpha: 0.55 })
}

function spotHeatPalette(mult: number): { bg: number; stroke: number; text: number } {
  if (mult >= 64) return { bg: 0xbe123c, stroke: 0xfef08a, text: 0xffffff }
  if (mult >= 16) return { bg: 0x9333ea, stroke: 0xf5d0fe, text: 0xffffff }
  if (mult >= 8) return { bg: 0xd97706, stroke: 0xfef08a, text: 0x1a0f00 }
  if (mult >= 4) return { bg: 0xec4899, stroke: 0xfbcfe8, text: 0xffffff }
  return { bg: 0x0284c7, stroke: 0xbae6fd, text: 0xffffff }
}

function computeActiveMechanicPill(template: SlotTemplate, result: SlotEvaluation, cascadeMult: number): string {
  const sig = template.signatureMechanic
  const badge = template.mechanicShortBadge

  if (template.mechanicFamily === 'megaways') {
    return `WAYS: ${result.waysToWin.toLocaleString()}`
  }
  if (sig === 'duel-vs' && result.duelMultipliers.length > 0) {
    const sum = result.duelMultipliers.reduce((s, d) => s + d.value, 0)
    return `${badge} · ${sum}×`
  }
  if (sig === 'katana-xsplit') {
    if (result.splitCells && result.splitCells.length > 0) {
      const peak = Math.max(...result.splitCells.map((c) => c.splitFactor))
      return `${badge} · ${peak}×`
    }
    if (result.duelMultipliers.length > 0) {
      const sum = result.duelMultipliers.reduce((s, d) => s + d.value, 0)
      return `${badge} · ${sum}×`
    }
  }
  if (sig === 'orb-accumulator') {
    const orbTotal = result.globalOrbMultiplier ?? 0
    if (orbTotal > 0) return `${badge} · ${orbTotal}×`
  }
  if (sig === 'xnudge-express' && result.nudgeReels && result.nudgeReels.length > 0) {
    const sum = result.nudgeReels.reduce((s, n) => s + n.multiplier, 0)
    return `${badge} · ${sum}×`
  }
  if (sig === 'thunder-sync' && result.syncedReels && result.syncedReels.length >= 2) {
    return `${badge} · ${result.syncedReels.length}×`
  }
  if (sig === 'roaming-lanterns' && result.roamingWilds && result.roamingWilds.length > 0) {
    const peak = Math.max(...result.roamingWilds.map((w) => w.multiplier))
    return `${badge} · ${peak}×`
  }
  if (result.cascades.length > 0 && cascadeMult > 1) {
    return `${badge} · ${cascadeMult}×`
  }
  if (result.collectorTotal > 0) {
    return `COLLECT +${result.collectorTotal.toFixed(0)}`
  }
  if (result.duelMultipliers.length > 0) {
    const sum = result.duelMultipliers.reduce((s, d) => s + d.value, 0)
    return `${badge} · ${sum}×`
  }
  return badge
}

function detectSignatureMechanicActivation(
  template: SlotTemplate,
  res: SlotEvaluation,
  liveHoldAndWinActive: boolean,
): {
  triggered: boolean
  detail?: string
  targetCells: Array<{ col: number; row: number; fullColumn?: boolean }>
  specialTargetMode?: 'top-tracker' | 'wheel-center'
} {
  const sig = template.signatureMechanic
  const midRow = Math.floor(template.rows / 2)

  if (sig === 'orb-accumulator' && res.multiplierOrbs && res.multiplierOrbs.length > 0) {
    const sum = res.multiplierOrbs.reduce((acc, orb) => acc + orb.value, 0)
    return {
      triggered: true,
      detail: `+${sum}× ORB SURGE`,
      targetCells: res.multiplierOrbs.slice(0, 6).map((orb) => ({ col: orb.col, row: orb.row })),
    }
  }

  if (sig === 'katana-xsplit' && res.splitCells && res.splitCells.length > 0) {
    const peak = Math.max(...res.splitCells.map((sc) => sc.splitFactor))
    return {
      triggered: true,
      detail: `${res.splitCells.length} SLICED · ×${peak}`,
      targetCells: res.splitCells.slice(0, 6).map((sc) => ({ col: sc.col, row: sc.row })),
    }
  }

  if (sig === 'duel-vs' && ((res.duelShowdowns && res.duelShowdowns.length > 0) || res.duelMultipliers.length > 0)) {
    const cols = Array.from(
      new Set([
        ...(res.duelShowdowns?.map((d) => d.column) ?? []),
        ...res.duelMultipliers.map((d) => d.column),
      ]),
    )
    const peak = res.duelShowdowns?.length
      ? Math.max(...res.duelShowdowns.map((d) => d.winningMult))
      : Math.max(...res.duelMultipliers.map((d) => d.value))
    return {
      triggered: true,
      detail: `${cols.length > 1 ? `${cols.length} DUELS · ` : ''}${peak}× SHOWDOWN`,
      targetCells: cols.slice(0, 4).map((col) => ({ col, row: midRow, fullColumn: true })),
    }
  }

  if (
    sig === 'hold-and-win' &&
    (res.holdAndWin?.triggered || (liveHoldAndWinActive && res.collectedValues.length > 0))
  ) {
    const coins = res.holdAndWin?.lockedCoins?.length
      ? res.holdAndWin.lockedCoins.map((c) => ({ col: c.col, row: c.row }))
      : res.collectedValues.map((c) => ({ col: c.column, row: c.row }))
    return {
      triggered: true,
      detail: `${coins.length} VAULT COINS`,
      targetCells: coins.slice(0, 6),
    }
  }

  if (sig === 'book-expand' && res.bookExpandedReels && res.bookExpandedReels.length > 0) {
    return {
      triggered: true,
      detail: `${res.bookExpandedReels.length} EXPANDED REELS`,
      targetCells: res.bookExpandedReels.slice(0, 5).map((col) => ({ col, row: midRow, fullColumn: true })),
    }
  }

  if (
    sig === 'collector-trail' &&
    ((res.collectorTotal > 0 && res.collectedValues.length > 0) || Boolean(res.collectorTrail?.rescueTriggered))
  ) {
    const targets =
      res.collectedValues.length > 0
        ? res.collectedValues.slice(0, 6).map((c) => ({ col: c.column, row: c.row }))
        : [{ col: Math.floor(template.reels / 2), row: midRow }]
    const detail = res.collectorTrail?.rescueTriggered
      ? res.collectorTrail.rescueType === 'dynamite'
        ? 'DYNAMITE RESCUE'
        : 'HOOK RESCUE'
      : `${res.collectedValues.length} FISH HOOKED`
    return {
      triggered: true,
      detail,
      targetCells: targets,
    }
  }

  if (sig === 'xnudge-express' && res.nudgeReels && res.nudgeReels.length > 0) {
    const topMult = Math.max(...res.nudgeReels.map((n) => n.multiplier))
    return {
      triggered: true,
      detail: `${topMult}× NUDGE WILD`,
      targetCells: res.nudgeReels.slice(0, 4).map((n) => ({ col: n.column, row: midRow, fullColumn: true })),
    }
  }

  if (sig === 'thunder-sync' && res.syncedReels && res.syncedReels.length >= 2) {
    return {
      triggered: true,
      detail: `${res.syncedReels.length} REELS LOCKED`,
      targetCells: res.syncedReels.slice(0, 4).map((col) => ({ col, row: midRow, fullColumn: true })),
    }
  }

  if (sig === 'charge-meter' && res.chargeMeter && res.chargeMeter.stage > 0) {
    const cells = res.winningCells.slice(0, 4).map(([col, row]) => ({ col, row }))
    return {
      triggered: true,
      detail: `STAGE ${res.chargeMeter.stage}/4`,
      targetCells: cells.length > 0 ? cells : [{ col: Math.floor(template.reels / 2), row: midRow }],
    }
  }

  if (sig === 'vegas-wheel' && res.bonusWheelMultiplier && res.bonusWheelMultiplier > 0) {
    return {
      triggered: true,
      detail: `${res.bonusWheelMultiplier}× BONUS SPIN`,
      targetCells: [{ col: Math.floor(template.reels / 2), row: midRow }],
      specialTargetMode: 'wheel-center',
    }
  }

  if (sig === 'megaways-tracker' && res.mysteryRevealedSymbolId) {
    return {
      triggered: true,
      detail: `${res.waysToWin.toLocaleString()} WAYS`,
      targetCells: [1, 2, 3, 4].map((col) => ({ col: Math.min(template.reels - 1, col), row: 0 })),
      specialTargetMode: 'top-tracker',
    }
  }

  if (sig === 'sandstorm-chain' && res.sandstormTriggered) {
    const cells = res.winningCells.slice(0, 4).map(([col, row]) => ({ col, row }))
    return {
      triggered: true,
      detail: 'CHAIN RESCUE',
      targetCells:
        cells.length > 0
          ? cells
          : [1, 2, 3].map((col) => ({ col: Math.min(template.reels - 1, col), row: midRow })),
    }
  }

  if (sig === 'multiplier-spots' && res.multiplierSpots && Object.keys(res.multiplierSpots).length > 0 && res.totalPayout > 0) {
    const ranked = Object.entries(res.multiplierSpots)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
    const peak = ranked[0]?.[1] ?? 2
    const targetCells = ranked
      .map(([key]) => {
        const [c, r] = key.split(':').map(Number)
        return Number.isFinite(c) && Number.isFinite(r) ? { col: c, row: r } : null
      })
      .filter((v): v is { col: number; row: number } => v !== null)
    return {
      triggered: true,
      detail: `PEAK ${peak}× HEAT`,
      targetCells: targetCells.length > 0 ? targetCells : [{ col: Math.floor(template.reels / 2), row: midRow }],
    }
  }

  if (sig === 'roaming-lanterns' && res.roamingWilds && res.roamingWilds.length > 0) {
    const peak = Math.max(...res.roamingWilds.map((w) => w.multiplier))
    return {
      triggered: true,
      detail: `${res.roamingWilds.length} WILD · ${peak}×`,
      targetCells: res.roamingWilds.slice(0, 4).map((w) => ({ col: w.col, row: w.row })),
    }
  }

  return { triggered: false, targetCells: [] }
}

/**
 * Draws a deterministic jagged lightning polyline onto a shared Pixi Graphics layer
 * with zero per-frame object allocation.
 */
function strokeAttackLightning(
  g: Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  segments: number,
  amplitude: number,
  outerColor: number,
  midColor: number,
  coreColor: number,
  alpha: number,
  widthScale = 1,
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.max(1, Math.hypot(dx, dy))
  const nx = -dy / len
  const ny = dx / len

  const drawPass = (color: number, width: number, passAlpha: number) => {
    g.moveTo(x1, y1)
    for (let i = 1; i < segments; i += 1) {
      const t = i / segments
      const taper = Math.sin(t * Math.PI)
      const offset = Math.sin(seed * 12.9898 + i * 78.233) * amplitude * taper
      g.lineTo(x1 + dx * t + nx * offset, y1 + dy * t + ny * offset)
    }
    g.lineTo(x2, y2)
    g.stroke({ color, width: width * widthScale, alpha: passAlpha, cap: 'round', join: 'round' })
  }

  drawPass(outerColor, 9.5, alpha * 0.34)
  drawPass(midColor, 4.2, alpha * 0.82)
  drawPass(coreColor, 1.8, alpha * 0.98)
}

/**
 * Computes the exact rendered mascot hand / turntable / weapon chest-side anchor
 * matching the right-wing DOM box + PixiLive2DMascot bottom-anchored fit, so magic
 * beams NEVER originate from empty air above the mascot's head on any viewport size.
 */
function computeMascotBeamOrigin(
  stageW: number,
  stageH: number,
  mascotTexAspect = 0.74,
): { originX: number; originY: number } {
  const safeAspect = Math.max(0.45, Math.min(1.4, mascotTexAspect))
  if (stageW < 768) {
    const cameoSize = 56
    const boxLeft = Math.max(0, stageW - cameoSize - 8)
    const boxTop = 6
    return {
      originX: boxLeft + cameoSize * 0.42,
      originY: boxTop + cameoSize * 0.55,
    }
  }
  const wingW = Math.max(175, Math.min(310, stageW * 0.26))
  const boxW = Math.max(48, wingW - 4)
  const boxH = Math.max(48, (stageH - 4) * 0.96)
  const boxLeft = stageW - wingW
  const boxTop = stageH - 4 - boxH

  // Match PixiLive2DMascot opaque-bounds layoutPlane portrait bounds inside the widened right-wing button
  const padX = Math.max(2, boxW * 0.015)
  const padTop = Math.max(4, boxH * 0.025)
  const padBottom = Math.max(2, boxH * 0.01)
  const availW = Math.max(24, boxW - padX * 2)
  const availH = Math.max(24, boxH - padTop - padBottom)
  const drawH = Math.min(availH, (availW * 1.16) / safeAspect)
  const drawW = drawH * safeAspect
  const spriteLeft = boxLeft + (boxW - drawW) * 0.5
  const spriteTop = boxTop + boxH - padBottom - drawH

  return {
    originX: spriteLeft + drawW * 0.24,
    originY: spriteTop + drawH * 0.44,
  }
}

function drawAttackStarSpark(
  g: Graphics,
  cx: number,
  cy: number,
  r: number,
  color: number,
  alpha: number,
) {
  if (alpha <= 0.02 || r <= 0.4) return
  const inner = r * 0.3
  g.poly([
    cx, cy - r,
    cx + inner, cy - inner,
    cx + r, cy,
    cx + inner, cy + inner,
    cx, cy + r,
    cx - inner, cy + inner,
    cx - r, cy,
    cx - inner, cy - inner,
  ])
  g.fill({ color, alpha })
}

/**
 * Draws a silky curved quadratic Bezier glowing magic arc with soft outer bloom
 * and twinkling 4-point star sparks drifting along the curve.
 */
function drawCurvedMagicArc(
  g: Graphics,
  x0: number,
  y0: number,
  cpx: number,
  cpy: number,
  x1: number,
  y1: number,
  travel: number,
  outerColor: number,
  midColor: number,
  coreColor: number,
  fade: number,
  age: number,
  seed: number,
  widthScale = 1,
) {
  const steps = 18
  const maxStep = Math.max(1, Math.floor(steps * travel))
  const strokeCurve = (color: number, width: number, alpha: number) => {
    g.moveTo(x0, y0)
    for (let s = 1; s <= maxStep; s += 1) {
      const t = (s / steps) * travel
      const omt = 1 - t
      const px = omt * omt * x0 + 2 * omt * t * cpx + t * t * x1
      const py = omt * omt * y0 + 2 * omt * t * cpy + t * t * y1
      g.lineTo(px, py)
    }
    g.stroke({ color, width: width * widthScale, alpha, cap: 'round', join: 'round' })
  }

  // Soft atmospheric outer bloom -> luminous mid arc -> silky white-hot core
  strokeCurve(outerColor, 14 * fade, 0.16 * fade)
  strokeCurve(outerColor, 7.6 * fade, 0.32 * fade)
  strokeCurve(midColor, 3.6 * fade, 0.84 * fade)
  strokeCurve(coreColor, 1.5 * fade, 0.96 * fade)

  // Subtle 4-point star sparks sparkling gently along the Bezier ribbon
  for (let m = 0; m < 5; m += 1) {
    const mt = ((m + 0.35) / 5) * travel
    if (mt <= 0.04) continue
    const omt = 1 - mt
    const bx = omt * omt * x0 + 2 * omt * mt * cpx + mt * mt * x1
    const by = omt * omt * y0 + 2 * omt * mt * cpy + mt * mt * y1
    const drift = Math.sin(age * 11 + seed + m * 2.1) * 7.5
    const twinkle = 0.55 + 0.45 * Math.sin(age * 16 + m * 1.9 + seed)
    const sr = (3.4 + (m % 2) * 1.7) * fade * twinkle
    drawAttackStarSpark(
      g,
      bx + Math.cos(m * 1.7 + seed) * 5,
      by + drift,
      sr,
      m % 2 === 0 ? coreColor : midColor,
      0.88 * fade * twinkle,
    )
  }
}

/**
 * Zero-GC-churn Cinema Slot Mascot-to-Reel Attack Choreography renderer.
 * Fires from the calibrated mascot hand / turntable / weapon chest-side anchor
 * along silky curved quadratic Bezier glowing magic arcs rendered strictly
 * underneath floating `+X GC` win popups.
 */
function drawMascotAttackFx(
  g: Graphics,
  attack: MascotAttackState,
  stageW: number,
  stageH: number,
  clock: number,
  mascotTexAspect = 0.74,
) {
  g.clear()
  if (attack.targets.length === 0) return

  const u = Math.max(0, Math.min(1, attack.age / Math.max(0.1, attack.duration)))
  const { originX, originY } = computeMascotBeamOrigin(stageW, stageH, mascotTexAspect)
  const fade = u < 0.66 ? 1 : Math.max(0, 1 - (u - 0.66) / 0.34)
  const travelRaw = Math.min(1, u / 0.42)
  const travel = 1 - Math.pow(1 - travelRaw, 3)
  const impactU = Math.max(0, Math.min(1, (u - 0.28) / 0.72))
  const pulse = 0.5 + 0.5 * Math.sin(clock * 28)
  const tickSeed = attack.seed + Math.floor(attack.age * 26)
  const mech = attack.mechanic

  // Soft magical bloom + sparkle burst anchored right at the mascot's hand / weapon
  if (fade > 0.04) {
    g.circle(originX, originY, 18 + pulse * 6)
    g.fill({ color: attack.primaryColor, alpha: 0.22 * fade })
    g.circle(originX, originY, 8 + pulse * 2.5)
    g.fill({ color: attack.secondaryColor, alpha: 0.45 * fade })
    drawAttackStarSpark(g, originX, originY, (10 + pulse * 4) * fade, 0xffffff, 0.92 * fade)
  }

  // 1. ZEUS LIGHTNING + CURVED ARCANE HAND CHANNEL (orb-accumulator / gates-ascent)
  if (mech === 'orb-accumulator') {
    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const skyOffset = Math.sin(attack.seed * 0.7 + idx * 5.7) * 38
      const skyX = Math.max(24, Math.min(stageW - 24, target.x + skyOffset))
      const skyY = 0
      const skyTipX = skyX + (target.x - skyX) * travel
      const skyTipY = skyY + (target.y - skyY) * travel

      if (fade > 0.05) {
        g.ellipse(skyX, 6, 46 + pulse * 14, 15 + pulse * 5)
        g.fill({ color: 0xa855f7, alpha: fade * 0.34 })
        g.ellipse(skyX, 4, 24 + pulse * 8, 8)
        g.fill({ color: 0xfef08a, alpha: fade * 0.6 })
      }

      strokeAttackLightning(
        g,
        skyX,
        skyY,
        skyTipX,
        skyTipY,
        tickSeed + idx * 29 + 5,
        11,
        19,
        0x9333ea,
        0xfbcd5b,
        0xffffff,
        fade,
        1.08,
      )

      // Silky curved quadratic Bezier glowing channel arc from Zeus's hand into each Multiplier Orb
      const cpx = (originX + target.x) * 0.5
      const cpy = Math.min(originY, target.y) - 56 - (idx % 3) * 18
      drawCurvedMagicArc(
        g,
        originX,
        originY,
        cpx,
        cpy,
        target.x,
        target.y,
        travel,
        0xa855f7,
        0x38bdf8,
        0xfffbe6,
        fade * 0.88,
        attack.age,
        attack.seed + idx * 17,
        0.92,
      )

      for (let b = 0; b < 3; b += 1) {
        const frac = b === 0 ? 0.28 : b === 1 ? 0.54 : 0.76
        if (travel < frac + 0.06) continue
        const bx1 = skyX + (target.x - skyX) * frac
        const by1 = skyY + (target.y - skyY) * frac
        const baseAngle = Math.atan2(target.y - skyY, target.x - skyX)
        const sideSign = b % 2 === 0 ? -1 : 1
        const forkAngle = baseAngle + sideSign * (0.48 + b * 0.08) + Math.sin(tickSeed + idx * 7 + b * 11) * 0.16
        const forkLen = (36 + (idx % 3) * 12 + b * 6) * Math.min(1, (travel - frac) * 3.4)
        const bx2 = bx1 + Math.cos(forkAngle) * forkLen
        const by2 = by1 + Math.sin(forkAngle) * forkLen
        strokeAttackLightning(
          g,
          bx1,
          by1,
          bx2,
          by2,
          tickSeed + idx * 31 + b * 19,
          4,
          8,
          0xc084fc,
          0xfde047,
          0xffffff,
          fade * 0.82,
          0.54,
        )
      }

      if (impactU > 0) {
        const ringAlpha = (1 - impactU) * 0.94
        const ringR = Math.min(target.w, target.h) * (0.3 + impactU * 0.62)
        g.circle(target.x, target.y, ringR)
        g.stroke({ color: 0xa855f7, width: 6 * (1 - impactU) + 1.5, alpha: ringAlpha * 0.58 })
        g.circle(target.x, target.y, ringR * 0.82)
        g.stroke({ color: 0xfef08a, width: 2.6, alpha: ringAlpha })
        drawAttackStarSpark(g, target.x, target.y, ringR * 0.45, 0xffffff, ringAlpha * 0.9)
      }
    }
    return
  }

  // 2. CURVED KATANA ENERGY ARC + CRESCENT SLASHES (katana-xsplit / blue-samurai, ghostblade-strike)
  if (mech === 'katana-xsplit') {
    const slashProgress = Math.min(1, u / 0.56)
    const slashEase = 1 - Math.pow(1 - slashProgress, 3)

    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const cpx = (originX + target.x) * 0.5
      const cpy = (originY + target.y) * 0.5 - 46 + (idx % 2 === 0 ? -16 : 20)
      const omtS = 1 - slashEase
      const headX = omtS * omtS * originX + 2 * omtS * slashEase * cpx + slashEase * slashEase * target.x
      const headY = omtS * omtS * originY + 2 * omtS * slashEase * cpy + slashEase * slashEase * target.y
      const arcSpan = Math.max(36, target.h * 0.62)

      // Silky curved cyan-violet katana energy arc from hand into target cell
      drawCurvedMagicArc(
        g,
        originX,
        originY,
        cpx,
        cpy,
        target.x,
        target.y,
        slashEase,
        0xc084fc,
        0x38bdf8,
        0xffffff,
        fade * 0.9,
        attack.age,
        attack.seed + idx * 13,
        0.95,
      )

      // Glowing electric-cyan + violet dual crescent slash blades sweeping along the curve
      g.moveTo(headX + 24, headY - arcSpan * 0.92)
      g.quadraticCurveTo(headX - 22, headY, headX + 24, headY + arcSpan * 0.92)
      g.quadraticCurveTo(headX + 2, headY, headX + 24, headY - arcSpan * 0.92)
      g.fill({ color: 0xc084fc, alpha: 0.38 * fade })

      g.moveTo(headX + 16, headY - arcSpan)
      g.quadraticCurveTo(headX - 28, headY, headX + 16, headY + arcSpan)
      g.quadraticCurveTo(headX - 6, headY, headX + 16, headY - arcSpan)
      g.fill({ color: 0x38bdf8, alpha: 0.54 * fade })

      g.moveTo(headX + 13, headY - arcSpan * 0.9)
      g.quadraticCurveTo(headX - 22, headY, headX + 13, headY + arcSpan * 0.9)
      g.stroke({ color: 0xffffff, width: 3.1, alpha: 0.96 * fade, cap: 'round' })

      if (impactU > 0) {
        const gAlpha = (1 - impactU) * 0.94
        const spanX = target.w * (0.52 + impactU * 0.4)
        const spanY = target.h * (0.36 + impactU * 0.22)
        g.moveTo(target.x - spanX, target.y + spanY)
        g.quadraticCurveTo(target.x, target.y - 10, target.x + spanX, target.y - spanY)
        g.stroke({ color: 0x38bdf8, width: 7 * gAlpha + 1, alpha: gAlpha * 0.56, cap: 'round' })
        g.moveTo(target.x - spanX, target.y + spanY)
        g.quadraticCurveTo(target.x, target.y - 10, target.x + spanX, target.y - spanY)
        g.stroke({ color: 0xffffff, width: 2.2, alpha: gAlpha, cap: 'round' })
        drawAttackStarSpark(g, target.x, target.y, 12 * gAlpha, 0xe0f2fe, gAlpha)
      }
    }
    return
  }

  // 3. REVOLVER / KO SHOWDOWN CURVED BLAZING ARCS & SHOCKWAVES (duel-vs / wanted-revelation, iron-fist)
  if (mech === 'duel-vs') {
    if (u < 0.48) {
      const mf = 1 - u / 0.48
      drawAttackStarSpark(g, originX, originY, 26 * mf, 0xf97316, 0.72 * mf)
      drawAttackStarSpark(g, originX, originY, 15 * mf, 0xfffbeb, 0.96 * mf)
    }

    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      for (let shot = 0; shot < 2; shot += 1) {
        const delay = shot * 0.09
        const su = Math.max(0, Math.min(1, (u - delay) / 0.56))
        if (su <= 0) continue
        const sTravel = 1 - Math.pow(1 - Math.min(1, su / 0.36), 3)
        const sFade = su < 0.62 ? 1 : Math.max(0, 1 - (su - 0.62) / 0.38)
        const ty = target.y + (shot === 0 ? -target.colH * 0.16 : target.colH * 0.16)
        const oy = originY + (shot === 0 ? -8 : 10)
        const cpx = (originX + target.x) * 0.5
        const cpy = (oy + ty) * 0.5 + (shot === 0 ? -36 : 30)

        drawCurvedMagicArc(
          g,
          originX,
          oy,
          cpx,
          cpy,
          target.x,
          ty,
          sTravel,
          0xf97316,
          0xfcd34d,
          0xffffff,
          sFade,
          attack.age,
          attack.seed + idx * 19 + shot * 7,
          0.95,
        )

        if (su >= 0.28) {
          const imp = Math.min(1, (su - 0.28) / 0.72)
          const ia = (1 - imp) * 0.94
          const ringR = 16 + imp * 50
          g.circle(target.x, ty, ringR)
          g.stroke({ color: 0xf97316, width: 4.8 * ia + 1, alpha: ia * 0.8 })
          g.circle(target.x, ty, ringR * 0.68)
          g.stroke({ color: 0xfef08a, width: 2.6 * ia + 0.6, alpha: ia * 0.94 })
          drawAttackStarSpark(g, target.x, ty, 15 * ia, 0xfffbeb, ia)
        }
      }
    }
    return
  }

  // 4. CURVED EMERALD VAULT MAGIC ARC + SCANNING LOCK RETICLE (hold-and-win / vault-rush)
  if (mech === 'hold-and-win') {
    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const cpx = (originX + target.x) * 0.5
      const cpy = Math.min(originY, target.y) - 42 - (idx % 3) * 18

      drawCurvedMagicArc(
        g,
        originX,
        originY,
        cpx,
        cpy,
        target.x,
        target.y,
        travel,
        0x10b981,
        0x34d399,
        0xecfdf5,
        fade,
        attack.age,
        attack.seed + idx * 23,
        0.92,
      )

      if (impactU > 0) {
        const lockEase = 1 - Math.pow(1 - Math.min(1, impactU * 1.8), 3)
        const boxW = target.w * (1.16 - lockEase * 0.22)
        const boxH = target.h * (1.16 - lockEase * 0.22)
        const rx = target.x - boxW / 2
        const ry = target.y - boxH / 2
        const corner = Math.min(14, boxW * 0.24)
        const rAlpha = fade * 0.94

        g.moveTo(rx, ry + corner).lineTo(rx, ry).lineTo(rx + corner, ry)
        g.moveTo(rx + boxW - corner, ry).lineTo(rx + boxW, ry).lineTo(rx + boxW, ry + corner)
        g.moveTo(rx + boxW, ry + boxH - corner).lineTo(rx + boxW, ry + boxH).lineTo(rx + boxW - corner, ry + boxH)
        g.moveTo(rx + corner, ry + boxH).lineTo(rx, ry + boxH).lineTo(rx, ry + boxH - corner)
        g.stroke({ color: 0x34d399, width: 2.6, alpha: rAlpha, cap: 'round', join: 'round' })

        const retR = Math.min(target.w, target.h) * (0.32 - lockEase * 0.05)
        g.circle(target.x, target.y, retR)
        g.stroke({ color: 0x6ee7b7, width: 1.8, alpha: rAlpha * 0.85 })
      }
    }
    return
  }

  // 5. ARCANE GOLDEN RUNE ARC (book-expand / scarab-spin, tome-of-life)
  if (mech === 'book-expand') {
    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const cpx = (originX + target.x) * 0.5
      const cpy = Math.min(originY, target.y) - 68 - (idx % 2) * 24

      drawCurvedMagicArc(
        g,
        originX,
        originY,
        cpx,
        cpy,
        target.x,
        target.y,
        travel,
        attack.secondaryColor,
        attack.primaryColor,
        0xfffbeb,
        fade,
        attack.age,
        attack.seed + idx * 11,
        1.0,
      )

      if (impactU > 0) {
        const ia = (1 - impactU) * 0.94
        g.roundRect(target.colX - 3, target.colTopY - 3, target.w + 6, target.colH + 6, 13)
        g.stroke({ color: attack.primaryColor, width: 4.2 * ia + 1, alpha: ia * 0.82 })
        const haloR = 18 + impactU * 36
        g.circle(target.x, target.y, haloR)
        g.stroke({ color: attack.secondaryColor, width: 2.2, alpha: ia * 0.88 })
      }
    }
    return
  }

  // 6. GOLDEN CAST LINE & SPLASH ARC (collector-trail / river-catcher, bass-bayou)
  if (mech === 'collector-trail') {
    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const cpx = (originX + target.x) * 0.5
      const cpy = Math.max(22, Math.min(originY, target.y) - 104 - (idx % 3) * 18)

      drawCurvedMagicArc(
        g,
        originX,
        originY,
        cpx,
        cpy,
        target.x,
        target.y,
        travel,
        0x2dd4bf,
        0xffd24d,
        0xffffff,
        fade,
        attack.age,
        attack.seed + idx * 15,
        0.86,
      )

      const omtTip = 1 - travel
      const tipX = omtTip * omtTip * originX + 2 * omtTip * travel * cpx + travel * travel * target.x
      const tipY = omtTip * omtTip * originY + 2 * omtTip * travel * cpy + travel * travel * target.y
      g.circle(tipX, tipY, 5.5 * fade)
      g.fill({ color: 0xffd24d, alpha: 0.95 * fade })
      g.stroke({ color: 0xffffff, width: 1.4, alpha: 0.95 * fade })

      if (impactU > 0) {
        const ia = (1 - impactU) * 0.94
        const rx = 14 + impactU * 36
        const ry = 8 + impactU * 18
        g.ellipse(target.x, target.y + 8, rx, ry)
        g.stroke({ color: 0x2dd4bf, width: 3 * ia + 0.8, alpha: ia })
        g.ellipse(target.x, target.y + 8, rx * 0.62, ry * 0.62)
        g.stroke({ color: 0xccfbf1, width: 1.8 * ia + 0.5, alpha: ia * 0.9 })
      }
    }
    return
  }

  // 7. ALL REMAINING MECHANICS (charge-meter / bassline-bonus, roaming-lanterns / miko-spirit,
  // thunder-sync, multiplier-spots, vegas-wheel, megaways-tracker, sandstorm-chain, xnudge-express):
  // Silky curved quadratic Bezier glowing magic arcs with soft outer bloom + subtle star sparks!
  const isWisp = mech === 'roaming-lanterns'
  const isEmberWave = mech === 'megaways-tracker' || mech === 'sandstorm-chain'

  for (let idx = 0; idx < attack.targets.length; idx += 1) {
    const target = attack.targets[idx]
    const cpx = (originX + target.x) * 0.5
    const bow = isWisp
      ? Math.sin(attack.age * 9 + idx * 2.1) * 48 - 22
      : isEmberWave
        ? -48 + (idx % 2 === 0 ? -18 : 22)
        : -44 - (idx % 3) * 18
    const cpy = Math.max(24, (originY + target.y) * 0.5 + bow)

    drawCurvedMagicArc(
      g,
      originX,
      originY,
      cpx,
      cpy,
      target.x,
      target.y,
      travel,
      attack.primaryColor,
      attack.secondaryColor,
      0xffffff,
      fade,
      attack.age,
      attack.seed + idx * 23,
      isEmberWave ? 1.06 : 0.94,
    )

    if (impactU > 0) {
      const ia = (1 - impactU) * 0.94
      const ringR = 14 + impactU * 36
      g.circle(target.x, target.y, ringR)
      g.stroke({ color: attack.primaryColor, width: 4 * ia + 1, alpha: ia * 0.82 })
      g.circle(target.x, target.y, ringR * 0.62)
      g.stroke({ color: attack.secondaryColor, width: 2 * ia + 0.6, alpha: ia })
      drawAttackStarSpark(g, target.x, target.y, 11 * ia, 0xffffff, ia * 0.95)
    }
  }
}

function defaultTelemetryForTemplate(template: SlotTemplate): CinemaHudTelemetry {
  const defaultWays =
    template.mechanicFamily === 'megaways'
      ? template.maxRows && template.maxRows < 6
        ? Math.pow(template.maxRows, template.reels)
        : 46656
      : 0
  return {
    waysToWin: defaultWays,
    splitCount: 0,
    maxSplitFactor: 1,
    splitDirection: 'diagonal',
    orbTotal: 0,
    lastOrbs: [],
    trailStep: 0,
    hwRespins: 3,
    hwLocked: 0,
    hwTotalValue: 0,
    hwActive: false,
    chargeValue: 0,
    chargeMax: 24,
    chargeStage: 0,
    spotCount: 0,
    peakSpotMult: 1,
    bookSymbolId: null,
    duelCount: 0,
    lastDuelMult: 0,
    nudgeSteps: 0,
    nudgeMult: 1,
    syncedCount: 0,
    lanternCount: 0,
    maxLanternMult: 1,
    wheelMult: null,
    sandstormActive: false,
    cascadeMult: 1,
    lastWinAmount: 0,
    mysteryRevealed: false,
  }
}

export const PixiSlotCabinet = forwardRef<PixiSlotCabinetHandle, PixiSlotCabinetProps>(function PixiSlotCabinet({
  templateId = 'vault-rush',
  stake = 1,
  spinSpeed = 'normal',
  freeSpins = 0,
  globalMultiplier = 1,
  holdAndWinState = null,
  bookSpecialSymbolId = null,
  activeSpots = null,
  collectorTrailStep = 0,
  globalOrbMultiplier = 0,
  orbHistory,
  roamingWilds = null,
  winStreak = 0,
  freeSpinLevelProgress = null,
  activeUniqueEvent = null,
  realmMode = 'olympus',
  onRealmModeChange,
  realmToggleDisabled = false,
  onSpinComplete,
  onRequestSpin,
  onWinCountUp,
  onMilestoneWin,
  onOpenFeatureBuy,
  onOpenRules,
  onBonusEntryDecision,
  enableCabinetBonusEntry = false,
  cinemaMode = true,
  className,
  ariaLabel = 'Pixi slot cabinet',
}, ref) {
  const perfMode = usePerfTierStore((s) => s.mode)
  const perfProfile = resolvePerfProfile(perfMode)
  const perfProfileRef = useRef(perfProfile)
  perfProfileRef.current = perfProfile

  const [cabinetReplayBadge, setCabinetReplayBadge] = useState<{
    id: string
    winMultiplier: number
    totalPayout: number
  } | null>(null)
  const [bonusEntryOverlay, setBonusEntryOverlay] = useState<{
    baseFreeSpins: number
    stakeGc: number
    gambleResolved?: BonusGambleWheelOutcome | null
  } | null>(null)
  const enableCabinetBonusEntryRef = useRef(enableCabinetBonusEntry)
  enableCabinetBonusEntryRef.current = enableCabinetBonusEntry
  const onBonusEntryDecisionRef = useRef(onBonusEntryDecision)
  onBonusEntryDecisionRef.current = onBonusEntryDecision
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const readyRef = useRef(false)
  const queuedSpinRef = useRef<QueuedSpin | null>(null)
  const spinRef = useRef<SpinState | null>(null)
  const onCompleteRef = useRef(onSpinComplete)
  const onRequestSpinRef = useRef(onRequestSpin)
  const onWinCountUpRef = useRef(onWinCountUp)
  const touchGestureRef = useRef<{ x: number; y: number; ts: number } | null>(null)
  const lastTouchActionTsRef = useRef(0)
  onRequestSpinRef.current = onRequestSpin
  const onMilestoneWinRef = useRef(onMilestoneWin)
  const reportedMilestoneKeysRef = useRef<Set<string>>(new Set())
  const prevBonusModeRef = useRef(false)
  const stakeRef = useRef(stake)
  const speedRef = useRef<SlotSpinSpeed>(spinSpeed)
  const freeSpinsRef = useRef(freeSpins)
  const globalMultRef = useRef(globalMultiplier)
  const holdAndWinPropRef = useRef<(HoldAndWinState & { active?: boolean }) | null>(holdAndWinState)
  const bookSpecialPropRef = useRef<string | null>(bookSpecialSymbolId)
  const activeSpotsPropRef = useRef<Record<string, number> | null>(activeSpots)
  const trailStepPropRef = useRef<number>(collectorTrailStep)
  const globalOrbPropRef = useRef<number>(globalOrbMultiplier)
  const roamingWildsPropRef = useRef<RoamingWild[] | null>(roamingWilds)
  const cinemaModeRef = useRef<boolean>(cinemaMode)
  const celebrationIdRef = useRef(0)
  const celebrationRef = useRef<WinCelebrationState | null>(null)
  const celebrationSkippedRef = useRef(false)
  const celebrationCoinTickRef = useRef(0)
  const calloutIdRef = useRef(0)
  const attackStateRef = useRef<MascotAttackState | null>(null)

  const template = getSlotTemplate(templateId)
  const extTemplate = template as ExtendedSlotTemplate
  const supportsRealmToggle = Boolean(extTemplate.supportsRealmToggle)
  const activeRealm: 'olympus' | 'hades' = supportsRealmToggle && realmMode === 'hades' ? 'hades' : 'olympus'
  const realmModeRef = useRef<'olympus' | 'hades'>(activeRealm)
  realmModeRef.current = activeRealm
  const themeSpec = CABINET_THEME_STYLES[template.cabinetTheme] ?? CABINET_THEME_STYLES['vault-steel']
  const backdropUrl = withAssetVersion(
    supportsRealmToggle && activeRealm === 'hades' && extTemplate.altBackdropAsset
      ? extTemplate.altBackdropAsset
      : `/assets/games/slots/backdrops/${template.id}.webp`,
  )
  // Keep PixiLive2DMascot bound to the stable base mascot URL so toggling Olympus <-> Hades
  // never calls app.destroy() on a sibling PixiJS v8 Application mid-frame.
  const mascotUrl = withAssetVersion(`/assets/games/slots/mascots/${template.id}.webp`)
  const mascotWinUrl = extTemplate.mascotWinAsset
    ? withAssetVersion(extTemplate.mascotWinAsset)
    : undefined
  const altHadesMascotUrl =
    supportsRealmToggle && extTemplate.altMascotAsset
      ? withAssetVersion(extTemplate.altMascotAsset)
      : undefined
  const isHadesRealmActive = Boolean(supportsRealmToggle && activeRealm === 'hades' && altHadesMascotUrl)
  const activeCutInMascotUrlRef = useRef<string>(
    isHadesRealmActive && altHadesMascotUrl ? altHadesMascotUrl : (mascotWinUrl ?? mascotUrl),
  )
  activeCutInMascotUrlRef.current =
    isHadesRealmActive && altHadesMascotUrl ? altHadesMascotUrl : (mascotWinUrl ?? mascotUrl)
  const isHoldAndWinActive = Boolean(holdAndWinState?.active || holdAndWinState?.triggered)
  const isBonusMode = freeSpins > 0 || isHoldAndWinActive

  const [texturesReady, setTexturesReady] = useState(false)
  const [backdropLoaded, setBackdropLoaded] = useState(false)
  const [backdropFailed, setBackdropFailed] = useState(false)
  const [mascotFailed, setMascotFailed] = useState(false)
  const [mascotMood, setMascotMood] = useState<MascotMood>('idle')
  const [mascotAttacking, setMascotAttacking] = useState(false)
  const [mascotHypeCallout, setMascotHypeCallout] = useState<string | null>(null)
  const [mascotHypeTick, setMascotHypeTick] = useState(0)
  const [mascotLook, setMascotLook] = useState<{ x: number; y: number }>({ x: -0.22, y: 0 })
  const [calloutStamp, setCalloutStamp] = useState<CalloutStampState | null>(null)
  const [cutInPayload, setCutInPayload] = useState<AnimeCutInPayload | null>(null)
  const [hudTelemetry, setHudTelemetry] = useState<CinemaHudTelemetry>(() => defaultTelemetryForTemplate(template))
  const [celebration, setCelebration] = useState<WinCelebrationState | null>(null)
  const [celebrationDisplay, setCelebrationDisplay] = useState(0)
  const [celebrationSkipped, setCelebrationSkipped] = useState(false)
  const [celebrationTierPulse, setCelebrationTierPulse] = useState(0)
  const [webglRecoveryKey, setWebglRecoveryKey] = useState(0)
  const [summitTowerPulsing, setSummitTowerPulsing] = useState(false)
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(min-width: 768px)').matches
    }
    return window.innerWidth >= 768
  })

  const reducedMotion = walletStore((s) => s.reducedMotion)
  const reducedMotionRef = useRef(reducedMotion)
  const webglRecoveryCountRef = useRef(0)
  const preservedTemplateIdRef = useRef<SlotTemplateId | null>(null)
  const preservedGridRef = useRef<string[][] | null>(null)
  const preservedReelHeightsRef = useRef<number[] | null>(null)
  const preservedEvalRef = useRef<SlotEvaluation | null>(null)
  const preservedShowWinPulseRef = useRef(false)
  const preservedActiveSpinRef = useRef<SpinState | null>(null)
  const summitTowerPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const liveRtpPct = oddsBoostedRtp(template.nominalRtpPct, oddsMode)

  const triggerSummitTowerPulse = useCallback(() => {
    if (summitTowerPulseTimerRef.current) clearTimeout(summitTowerPulseTimerRef.current)
    setSummitTowerPulsing(true)
    summitTowerPulseTimerRef.current = setTimeout(() => {
      summitTowerPulseTimerRef.current = null
      setSummitTowerPulsing(false)
    }, 520)
  }, [])
  const triggerSummitTowerPulseRef = useRef(triggerSummitTowerPulse)
  triggerSummitTowerPulseRef.current = triggerSummitTowerPulse

  useEffect(() => {
    reducedMotionRef.current = reducedMotion
  }, [reducedMotion])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mql = window.matchMedia('(min-width: 768px)')
    const syncViewport = (event?: MediaQueryListEvent) => {
      setIsDesktopViewport(event ? event.matches : mql.matches)
    }
    syncViewport()
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', syncViewport)
      return () => mql.removeEventListener('change', syncViewport)
    }
    mql.addListener(syncViewport)
    return () => mql.removeListener(syncViewport)
  }, [])

  const cabinetRootRef = useRef<HTMLDivElement | null>(null)
  const mascotResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mascotAttackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mascotHypeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mascotHypeCountRef = useRef(0)
  const mascotLookLockUntilRef = useRef(0)
  const mascotPointerThrottleTsRef = useRef(0)
  const mascotPointerGazeRef = useRef<{ x: number; y: number }>({ x: -0.22, y: 0 })
  const lastMascotLookRef = useRef<{ x: number; y: number }>({ x: -0.22, y: 0 })
  const calloutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const celebrationAutoHideRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cutInIdRef = useRef(0)

  const triggerAnimeCutIn = useCallback(
    (spec: {
      title: string
      subtitle?: string
      badge?: string
      accentHex?: string
      secondaryHex?: string
      durationMs?: number
    }) => {
      if (mascotFailed) return
      cutInIdRef.current += 1
      setCutInPayload({
        id: `${template.id}-${cutInIdRef.current}`,
        title: spec.title,
        subtitle: spec.subtitle,
        badge: spec.badge,
        mascotSrc: activeCutInMascotUrlRef.current,
        accentHex: spec.accentHex ?? template.atmosphere.accentHex,
        secondaryHex: spec.secondaryHex ?? '#0f172a',
        durationMs: spec.durationMs ?? 860,
      })
    },
    [mascotFailed, template.atmosphere.accentHex, template.id],
  )
  const triggerAnimeCutInRef = useRef(triggerAnimeCutIn)
  triggerAnimeCutInRef.current = triggerAnimeCutIn

  const pushMascotLook = useCallback((rawX: number, rawY: number, lockMs = 0, bypassThrottle = false) => {
    const clampedX = Math.max(-1, Math.min(1, rawX))
    const clampedY = Math.max(-1, Math.min(1, rawY))
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (lockMs > 0) {
      mascotLookLockUntilRef.current = Math.max(mascotLookLockUntilRef.current, now + lockMs)
    } else {
      if (now < mascotLookLockUntilRef.current || attackStateRef.current !== null) {
        return
      }
      if (!bypassThrottle && now - mascotPointerThrottleTsRef.current < 48) {
        return
      }
      mascotPointerThrottleTsRef.current = now
    }
    // Quantize passive pointer gaze to 0.05 steps so React never spams renders; snaps stay full precision
    const x = lockMs > 0 ? clampedX : Math.round(clampedX * 20) / 20
    const y = lockMs > 0 ? clampedY : Math.round(clampedY * 20) / 20
    const prev = lastMascotLookRef.current
    if (Math.abs(x - prev.x) < 0.025 && Math.abs(y - prev.y) < 0.025) return
    lastMascotLookRef.current = { x, y }
    setMascotLook({ x, y })
  }, [])

  const aimMascotAtCell = useCallback(
    (col: number, row: number, colRows: number, lockMs = 950) => {
      const denomCols = Math.max(1, template.reels - 1)
      const denomRows = Math.max(1, colRows - 1)
      const normCol = Math.max(0, Math.min(1, col / denomCols))
      const normRow = Math.max(0, Math.min(1, row / denomRows))
      // Reels sit left of the right-wing hero: leftmost reel = -0.95, rightmost = -0.22
      const lookX = -0.95 + normCol * 0.73
      const lookY = -0.62 + normRow * 1.18
      pushMascotLook(lookX, lookY, lockMs, true)
    },
    [pushMascotLook, template.reels],
  )
  const aimMascotAtCellRef = useRef(aimMascotAtCell)
  aimMascotAtCellRef.current = aimMascotAtCell

  const handleCabinetPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (reducedMotionRef.current) return
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      if (now < mascotLookLockUntilRef.current || attackStateRef.current !== null) return
      if (now - mascotPointerThrottleTsRef.current < 48) return
      const root = cabinetRootRef.current
      if (!root) return
      const rect = root.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      // Anchor gaze origin near the right-wing hero (86% width, 54% height)
      const heroX = rect.left + rect.width * 0.86
      const heroY = rect.top + rect.height * 0.54
      const relX = (event.clientX - heroX) / Math.max(1, rect.width * 0.62)
      const relY = (event.clientY - heroY) / Math.max(1, rect.height * 0.48)
      mascotPointerGazeRef.current = { x: relX, y: relY }
      pushMascotLook(relX, relY)
    },
    [pushMascotLook],
  )

  const handleCabinetPointerLeave = useCallback(() => {
    mascotPointerGazeRef.current = { x: -0.22, y: 0 }
    pushMascotLook(-0.22, 0, 0, true)
  }, [pushMascotLook])

  const clearAttackAndCallout = useCallback(() => {
    attackStateRef.current = null
    if (mascotAttackTimerRef.current) {
      clearTimeout(mascotAttackTimerRef.current)
      mascotAttackTimerRef.current = null
    }
    if (calloutTimerRef.current) {
      clearTimeout(calloutTimerRef.current)
      calloutTimerRef.current = null
    }
    setMascotAttacking(false)
    setCalloutStamp(null)
  }, [])

  const triggerUniqueEventCallout = useCallback(
    (uniqueEvent: SlotUniqueEvent, lungeDurationMs = 700) => {
      if (mascotAttackTimerRef.current) {
        clearTimeout(mascotAttackTimerRef.current)
        mascotAttackTimerRef.current = null
      }
      setMascotAttacking(true)
      mascotAttackTimerRef.current = setTimeout(() => {
        mascotAttackTimerRef.current = null
        setMascotAttacking(false)
      }, lungeDurationMs)

      if (calloutTimerRef.current) {
        clearTimeout(calloutTimerRef.current)
        calloutTimerRef.current = null
      }
      const primary = uniqueEvent.accentHex || template.atmosphere.accentHex
      const multSuffix =
        uniqueEvent.bonusMultiplier &&
        uniqueEvent.bonusMultiplier > 1 &&
        !uniqueEvent.detail.includes(`${uniqueEvent.bonusMultiplier}×`)
          ? ` · ${uniqueEvent.bonusMultiplier}×`
          : ''
      calloutIdRef.current += 1
      setCalloutStamp({
        id: calloutIdRef.current,
        label: uniqueEvent.headline,
        detail: `${uniqueEvent.detail}${multSuffix}`,
        primaryHex: primary,
        secondaryHex: '#fff3bf',
      })
      calloutTimerRef.current = setTimeout(() => {
        calloutTimerRef.current = null
        setCalloutStamp(null)
      }, 1150)
    },
    [template.atmosphere.accentHex],
  )
  const triggerUniqueEventCalloutRef = useRef(triggerUniqueEventCallout)
  triggerUniqueEventCalloutRef.current = triggerUniqueEventCallout

  const triggerMascotAttackUi = useCallback(
    (showCallout: boolean, detail?: string, lungeDurationMs = 660) => {
      if (mascotAttackTimerRef.current) {
        clearTimeout(mascotAttackTimerRef.current)
        mascotAttackTimerRef.current = null
      }
      setMascotAttacking(true)
      mascotAttackTimerRef.current = setTimeout(() => {
        mascotAttackTimerRef.current = null
        setMascotAttacking(false)
      }, lungeDurationMs)

      if (showCallout) {
        if (calloutTimerRef.current) {
          clearTimeout(calloutTimerRef.current)
          calloutTimerRef.current = null
        }
        const meta = MECHANIC_CALLOUT_META[template.signatureMechanic]
        calloutIdRef.current += 1
        setCalloutStamp({
          id: calloutIdRef.current,
          label: meta.label,
          detail,
          primaryHex: meta.primaryHex,
          secondaryHex: meta.secondaryHex,
        })
        calloutTimerRef.current = setTimeout(() => {
          calloutTimerRef.current = null
          setCalloutStamp(null)
        }, 950)
      }
    },
    [template.signatureMechanic],
  )

  const pushMascotMood = useCallback((mood: MascotMood, revertAfterMs?: number) => {
    if (mascotResetTimerRef.current) {
      clearTimeout(mascotResetTimerRef.current)
      mascotResetTimerRef.current = null
    }
    setMascotMood(mood)
    if (revertAfterMs && revertAfterMs > 0) {
      mascotResetTimerRef.current = setTimeout(() => {
        mascotResetTimerRef.current = null
        setMascotMood('idle')
      }, revertAfterMs)
    }
  }, [])

  const triggerMascotTeasePulse = useCallback(
    (mood: MascotMood = 'tease', revertAfterMs?: number) => {
      pushMascotMood(mood, revertAfterMs)
      setMascotHypeTick((t) => t + 1)
    },
    [pushMascotMood],
  )
  const triggerMascotTeasePulseRef = useRef(triggerMascotTeasePulse)
  triggerMascotTeasePulseRef.current = triggerMascotTeasePulse

  useEffect(() => {
    setBackdropLoaded(false)
    setBackdropFailed(false)
  }, [backdropUrl])

  useEffect(() => {
    setMascotFailed(false)
  }, [mascotUrl])

  useEffect(() => {
    setHudTelemetry(defaultTelemetryForTemplate(template))
    setCelebration(null)
    setCutInPayload(null)
    setMascotMood('idle')
    bgmEngine.setTensionDuck(false)
    setMascotHypeCallout(null)
    setSummitTowerPulsing(false)
    lastMascotLookRef.current = { x: -0.22, y: 0 }
    setMascotLook({ x: -0.22, y: 0 })
    if (preservedTemplateIdRef.current !== template.id) {
      preservedTemplateIdRef.current = null
      preservedGridRef.current = null
      preservedReelHeightsRef.current = null
      preservedEvalRef.current = null
      preservedShowWinPulseRef.current = false
      preservedActiveSpinRef.current = null
    }
    clearAttackAndCallout()
  }, [clearAttackAndCallout, template])

  useEffect(() => {
    if (isBonusMode && !prevBonusModeRef.current) {
      playSound('bonusTransform')
      triggerHaptic('bigWin')
      pushMascotMood('overdrive', 1400)
    }
    prevBonusModeRef.current = isBonusMode
  }, [isBonusMode, pushMascotMood])

  useEffect(() => {
    return () => {
      if (mascotResetTimerRef.current) clearTimeout(mascotResetTimerRef.current)
      if (mascotAttackTimerRef.current) clearTimeout(mascotAttackTimerRef.current)
      if (mascotHypeTimerRef.current) clearTimeout(mascotHypeTimerRef.current)
      if (calloutTimerRef.current) clearTimeout(calloutTimerRef.current)
      if (celebrationAutoHideRef.current) clearTimeout(celebrationAutoHideRef.current)
      if (summitTowerPulseTimerRef.current) clearTimeout(summitTowerPulseTimerRef.current)
      bgmEngine.setTensionDuck(false)
    }
  }, [])

  const handleMascotHypeTap = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      const tapIdx = mascotHypeCountRef.current
      mascotHypeCountRef.current += 1
      const callout = getMascotHypeCallout(template.signatureMechanic, tapIdx)
      setMascotHypeCallout(callout)
      setMascotHypeTick((t) => t + 1)
      playSound('chip', { rate: 1.06 + (tapIdx % 3) * 0.08 })

      if (mascotHypeTimerRef.current) clearTimeout(mascotHypeTimerRef.current)
      mascotHypeTimerRef.current = setTimeout(() => {
        mascotHypeTimerRef.current = null
        setMascotHypeCallout(null)
      }, 1750)
    },
    [template.signatureMechanic],
  )

  // Keep refs synced for instant Spacebar/click skip during Beat 4 celebration
  useEffect(() => {
    celebrationRef.current = celebration
  }, [celebration])
  useEffect(() => {
    celebrationSkippedRef.current = celebrationSkipped
  }, [celebrationSkipped])

  // Beat 4: Extended Tiered Win Celebration Count-Up (BIG 2.6s / MEGA 3.6s / SUPER 4.6s / EPIC 5.6s)
  useEffect(() => {
    if (!celebration) return undefined
    if (celebrationAutoHideRef.current) {
      clearTimeout(celebrationAutoHideRef.current)
      celebrationAutoHideRef.current = null
    }

    if (celebrationSkipped) {
      setCelebrationDisplay(celebration.targetAmount)
      celebrationAutoHideRef.current = setTimeout(() => {
        setCelebration(null)
      }, 950)
      return undefined
    }

    let rafId = 0
    const startTs = performance.now()
    const baseMs =
      celebration.targetTier === 'epic'
        ? 5600
        : celebration.targetTier === 'super'
          ? 4600
          : celebration.targetTier === 'mega'
            ? 3600
            : 2600
    const rollDurationMs = speedRef.current === 'turbo' ? Math.round(baseMs * 0.62) : baseMs
    let lastTickTs = 0
    let lastTierAnnounced: WinTierId = 'big'

    const step = (now: number) => {
      const u = Math.min(1, (now - startTs) / rollDurationMs)
      // Gentle ease-out so the player watches the GC odometer climb through BIG -> MEGA -> SUPER -> EPIC
      const eased = 1 - Math.pow(1 - u, 2.15)
      const val = celebration.targetAmount * eased
      setCelebrationDisplay(val)

      // Smooth tier escalation chime + shockwave pulse as rolling GC crosses 35x / 75x / 150x
      const liveRatio = stakeRef.current > 0 ? val / stakeRef.current : 0
      const liveTier = tierForRatio(Math.max(15, liveRatio)) ?? 'big'
      if (liveTier !== lastTierAnnounced) {
        lastTierAnnounced = liveTier
        setCelebrationTierPulse((pulse) => pulse + 1)
        if (liveTier === 'epic') {
          playSound('slotJackpot')
        } else if (liveTier === 'super') {
          playSound('bigwin')
        } else {
          playSound('slotCoinShower')
        }
      }

      // Throttled rhythmic coin count-up ticks during Beat 4
      if (now - lastTickTs >= 90 && u < 0.98) {
        lastTickTs = now
        playSound('tick', { rate: 0.95 + u * 0.55, volumeScale: 0.36 })
      }

      if (u < 1) {
        rafId = requestAnimationFrame(step)
      } else {
        setCelebrationDisplay(celebration.targetAmount)
        celebrationAutoHideRef.current = setTimeout(() => {
          setCelebration(null)
        }, 1450)
      }
    }
    rafId = requestAnimationFrame(step)

    return () => {
      cancelAnimationFrame(rafId)
      if (celebrationAutoHideRef.current) {
        clearTimeout(celebrationAutoHideRef.current)
        celebrationAutoHideRef.current = null
      }
    }
  }, [celebration, celebrationSkipped])

  const triggerWinCelebration = useCallback((
    amount: number,
    currentStake: number,
    roundKey: string,
    isReplay: boolean,
  ) => {
    if (currentStake <= 0 || amount <= 0) return
    const ratio = amount / currentStake
    const tier = tierForRatio(ratio)
    if (!tier) return
    celebrationIdRef.current += 1
    setCelebrationSkipped(false)
    setCelebrationDisplay(0)
    setCelebrationTierPulse((pulse) => pulse + 1)
    celebrationCoinTickRef.current = 0
    setCelebration({
      id: celebrationIdRef.current,
      roundKey,
      targetAmount: amount,
      ratio,
      targetTier: tier,
      isReplay,
    })
    pushMascotMood('celebrate', tier === 'epic' ? 5800 : tier === 'super' ? 4800 : tier === 'mega' ? 3800 : 2800)

    if (!isReplay && (tier === 'mega' || tier === 'super' || tier === 'epic')) {
      if (!reportedMilestoneKeysRef.current.has(roundKey)) {
        reportedMilestoneKeysRef.current.add(roundKey)
        if (reportedMilestoneKeysRef.current.size > 128) {
          const oldest = reportedMilestoneKeysRef.current.values().next().value
          if (oldest) reportedMilestoneKeysRef.current.delete(oldest)
        }
        onMilestoneWinRef.current?.({
          roundKey,
          tier,
          multiplier: ratio,
          payoutGc: amount,
        })
      }
    }
  }, [pushMascotMood])

  const skipOrDismissCelebration = useCallback((): boolean => {
    const activeCel = celebrationRef.current
    if (!activeCel) return false
    if (!celebrationSkippedRef.current) {
      setCelebrationSkipped(true)
      setCelebrationDisplay(activeCel.targetAmount)
      playSound('slotSlam')
    } else {
      setCelebration(null)
    }
    return true
  }, [])

  const handleCelebrationClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      skipOrDismissCelebration()
    },
    [skipOrDismissCelebration],
  )

  useEffect(() => { onCompleteRef.current = onSpinComplete }, [onSpinComplete])
  useEffect(() => { onWinCountUpRef.current = onWinCountUp }, [onWinCountUp])
  useEffect(() => { onMilestoneWinRef.current = onMilestoneWin }, [onMilestoneWin])
  useEffect(() => { stakeRef.current = stake }, [stake])
  useEffect(() => {
    speedRef.current = spinSpeed
  }, [spinSpeed])
  useEffect(() => { freeSpinsRef.current = freeSpins }, [freeSpins])
  useEffect(() => { globalMultRef.current = globalMultiplier }, [globalMultiplier])
  useEffect(() => { holdAndWinPropRef.current = holdAndWinState }, [holdAndWinState])
  useEffect(() => { bookSpecialPropRef.current = bookSpecialSymbolId }, [bookSpecialSymbolId])
  useEffect(() => { activeSpotsPropRef.current = activeSpots }, [activeSpots])
  useEffect(() => { trailStepPropRef.current = collectorTrailStep }, [collectorTrailStep])
  useEffect(() => { globalOrbPropRef.current = globalOrbMultiplier }, [globalOrbMultiplier])
  useEffect(() => { roamingWildsPropRef.current = roamingWilds }, [roamingWilds])
  useEffect(() => { cinemaModeRef.current = cinemaMode }, [cinemaMode])

  const syncTelemetryFromResult = useCallback((res: SlotEvaluation) => {
    const spots = activeSpotsPropRef.current ?? res.multiplierSpots ?? {}
    const spotVals = Object.values(spots)
    const lanterns = roamingWildsPropRef.current ?? res.roamingWilds ?? []
    const hw = holdAndWinPropRef.current ?? res.holdAndWin ?? null
    setHudTelemetry({
      waysToWin: res.waysToWin,
      splitCount: res.splitCells?.length ?? 0,
      maxSplitFactor: res.splitCells?.length ? Math.max(...res.splitCells.map((s) => s.splitFactor)) : 1,
      splitDirection: res.splitCells?.[0]?.direction ?? 'diagonal',
      orbTotal: Math.max(globalOrbPropRef.current, res.globalOrbMultiplier ?? 0),
      lastOrbs: (res.multiplierOrbs ?? []).map((o) => o.value).slice(0, 4),
      trailStep: Math.max(trailStepPropRef.current, res.collectorTrail?.trailStep ?? 0),
      hwRespins: hw?.respinsLeft ?? 3,
      hwLocked: hw?.lockedCoins.length ?? 0,
      hwTotalValue: hw?.totalValue ?? 0,
      hwActive: Boolean(hw?.triggered || (hw as { active?: boolean } | null)?.active),
      chargeValue: res.chargeMeter?.charge ?? 0,
      chargeMax: res.chargeMeter?.maxCharge ?? 24,
      chargeStage: res.chargeMeter?.stage ?? 0,
      chargeModifier: res.chargeMeter?.triggeredModifier,
      spotCount: spotVals.length,
      peakSpotMult: spotVals.length > 0 ? Math.max(...spotVals) : 1,
      bookSymbolId: bookSpecialPropRef.current ?? res.bookSpecialSymbolId ?? null,
      duelCount: res.duelShowdowns?.length ?? res.duelMultipliers.length,
      lastDuelMult: res.duelShowdowns?.length
        ? Math.max(...res.duelShowdowns.map((d) => d.winningMult))
        : res.duelMultipliers.length
          ? Math.max(...res.duelMultipliers.map((d) => d.value))
          : 0,
      nudgeSteps: res.nudgeReels?.reduce((s, n) => s + n.steps, 0) ?? 0,
      nudgeMult: res.nudgeReels?.length ? Math.max(...res.nudgeReels.map((n) => n.multiplier)) : 1,
      syncedCount: res.syncedReels?.length ?? 0,
      lanternCount: lanterns.length,
      maxLanternMult: lanterns.length > 0 ? Math.max(...lanterns.map((l) => l.multiplier)) : 1,
      wheelMult: res.bonusWheelMultiplier ?? null,
      sandstormActive: Boolean(res.sandstormTriggered),
      cascadeMult: res.cascadeMultiplier,
      lastWinAmount: res.totalPayout,
      mysteryRevealed: Boolean(res.mysteryRevealedSymbolId),
    })
  }, [])

  const launchEvaluationSpin = useCallback((
    result: SlotEvaluation,
    speed: SlotSpinSpeed,
    isReplay = false,
  ) => {
    const teaseCols = computeTeaseCols(template, result)
    const teaseStep =
      speed === 'instant'
        ? 0
        : speed === 'super-turbo'
          ? TEASE_STAGGER_SUPER_TURBO
          : speed === 'turbo'
            ? TEASE_STAGGER_TURBO
            : TEASE_STAGGER_NORMAL
    const anticipationExtra = teaseCols.length * teaseStep
    spinRef.current = {
      result,
      elapsed: 0,
      speed,
      stopped: Array.from({ length: template.reels }, () => speed === 'instant'),
      stopTimes: Array.from({ length: template.reels }, () => (speed === 'instant' ? 0 : -1)),
      slammed: false,
      skipPostStop: false,
      lastCycle: Array.from({ length: template.reels }, () => -1),
      preSpinGrid: null,
      colScrollPx: Array.from({ length: template.reels }, () => 0),
      colVelocityPx: Array.from({ length: template.reels }, () => 0),
      colStopStep: Array.from({ length: template.reels }, () => -1),
      colDecelStartPos: Array.from({ length: template.reels }, () => -1),
      colDecelStartTime: Array.from({ length: template.reels }, () => -1),
      colDecelEndPos: Array.from({ length: template.reels }, () => -1),
      colSpinSpeedRatio: Array.from({ length: template.reels }, () => 0),
      anticipationPlayedCols: new Set<number>(),
      scatterSoundCols: new Set<number>(),
      scatterSoundCount: 0,
      allStoppedAt: speed === 'instant' ? 0 : null,
      postStopElapsed: 0,
      beat2Duration: computeBeat2Duration(template, result, speed),
      beat3Duration: computeBeat3Duration(result, speed),
      cascadeBurstPlayed: new Set<number>(),
      cascadeBadgeStep: -1,
      cascadeBadgeAnim: 0,
      cascadeBadgeMult: 1,
      duelSlamPlayed: false,
      duelSlamAtTime: -1,
      duelFlipTickTimer: 0,
      katanaSlashedCols: new Set<number>(),
      holdCoinLockedCount: 0,
      orbLaunchIndex: 0,
      collectPlayed: false,
      winLinePlayed: false,
      winLockPulseTriggered: false,
      signatureSfxPlayed: false,
      bigHitImpactPlayed: false,
      coinFountainSpawned: false,
      winPopupsSpawned: false,
      odometerTickTimer: 0,
      lastOdometerEmit: -1,
      orbsSpawnedSteps: new Set<number>(),
      hasFlyingOrbs: false,
      settleTime: speedDurations[speed] + anticipationExtra,
      anticipationMoodSent: false,
      teaseCols,
      teaseTickTimer: 0,
      teaseTickCount: 0,
      teaseSparkTimer: 0,
      teaseLandedHit: false,
      teaseFlashCol: -1,
      teaseFlashAge: 0,
      teaseFlashHit: false,
      tensionDucked: false,
      teaseStreamSent: false,
      bonusPortalTriggered: false,
      bonusPortalAge: 0,
      bonusPortalScatterCells: [],
      cutInTriggered: false,
      isReplay,
    }
    bgmEngine.setTensionDuck(false)
    playSound('slotKick')
    triggerHaptic('spinKick')
  }, [template])

  const startSpinInternal = useCallback((requestedSpeed?: SlotSpinSpeed, options?: SpinSlotOptions) => {
    const app = appRef.current
    if (!app || spinRef.current) return
    if (!readyRef.current) {
      queuedSpinRef.current = { speed: requestedSpeed, options }
      return
    }
    // Never stack win overlays, callout stamps, cut-ins, or attack beams across consecutive spins
    setCelebration(null)
    setCutInPayload(null)
    clearAttackAndCallout()
    const speed = requestedSpeed ?? speedRef.current
    const spinOpts = supportsRealmToggle
      ? ({ ...options, realmMode: (options as (SpinSlotOptions & { realmMode?: 'olympus' | 'hades' }) | undefined)?.realmMode ?? realmModeRef.current } as SpinSlotOptions)
      : options
    const result = spinSlot(template.id, stakeRef.current, spinOpts)
    launchEvaluationSpin(result, speed, false)
  }, [clearAttackAndCallout, launchEvaluationSpin, supportsRealmToggle, template.id])

  const playReplayInternal = useCallback((evaluation: SlotEvaluation, requestedSpeed?: SlotSpinSpeed) => {
    const app = appRef.current
    if (!app) return
    if (!readyRef.current) {
      queuedSpinRef.current = { speed: requestedSpeed, replayEvaluation: evaluation }
      return
    }
    spinRef.current = null
    setCelebration(null)
    setCutInPayload(null)
    clearAttackAndCallout()
    const speed = requestedSpeed ?? speedRef.current
    launchEvaluationSpin(evaluation, speed, true)
  }, [clearAttackAndCallout, launchEvaluationSpin])

  const slamStopInternal = useCallback(() => {
    if (skipOrDismissCelebration()) return
    const active = spinRef.current
    if (!active) return
    if (active.stopped.every(Boolean)) {
      // Instant 1-click / Spacebar skip during Beat 2 showdown or Beat 3 win count-up!
      if (!active.skipPostStop) {
        active.skipPostStop = true
        playSound('slotSlamStop')
        triggerHaptic('slamStop')
      }
      return
    }

    active.slammed = true
    active.teaseFlashCol = -1
    active.teaseFlashAge = 0
    if (active.tensionDucked) {
      active.tensionDucked = false
      bgmEngine.setTensionDuck(false)
    }
    for (let col = 0; col < active.stopped.length; col += 1) {
      if (!active.stopped[col]) {
        active.stopped[col] = true
        active.stopTimes[col] = active.elapsed
      }
      active.colSpinSpeedRatio[col] = 0
      active.colVelocityPx[col] = 0
    }
    active.allStoppedAt = active.elapsed
    active.postStopElapsed = 0
    active.settleTime = active.elapsed
    if (active.anticipationMoodSent) {
      pushMascotMood('idle')
    }
    playSound('slotSlamStop')
    triggerHaptic('slamStop')
  }, [pushMascotMood, skipOrDismissCelebration])

  // Spacebar instant Slam-Stop mid-spin (zero stuck spin lock; never interferes with focused inputs)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (spinRef.current || celebrationRef.current) {
        event.preventDefault()
        slamStopInternal()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [slamStopInternal])

  // Seed-Deterministic ?replay=<id> URL param & BigWinOverlay "Replay Spin" event auto-player (zero wallet mutation!)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const triggerByReplayId = (replayId: string | null) => {
      if (!replayId) return
      const record = spinReplayStore.getState().getReplayById(replayId)
      if (!record || record.slotId !== template.id) return
      const evaluation = buildDeterministicReplayEvaluation(record)
      setCabinetReplayBadge({
        id: record.id,
        winMultiplier: record.winMultiplier,
        totalPayout: record.totalPayout,
      })
      playReplayInternal(evaluation, speedRef.current === 'instant' ? 'turbo' : speedRef.current)
    }

    const params = new URLSearchParams(window.location.search)
    const initialReplayId = params.get('replay')
    if (initialReplayId) {
      triggerByReplayId(initialReplayId)
    }

    const handleCustomReplay = (event: Event) => {
      const detail = (event as CustomEvent<{ replayId?: string }>).detail
      if (detail?.replayId) {
        triggerByReplayId(detail.replayId)
      }
    }
    window.addEventListener('gampo:spin-replay', handleCustomReplay)
    return () => window.removeEventListener('gampo:spin-replay', handleCustomReplay)
  }, [playReplayInternal, template.id])

  const handleCanvasTouchStart = useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0]
    if (!touch) return
    touchGestureRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      ts: Date.now(),
    }
  }, [])

  const handleCanvasTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const start = touchGestureRef.current
      touchGestureRef.current = null
      if (!start) return
      const touch = event.changedTouches[0]
      if (!touch) return

      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      const move = Math.hypot(dx, dy)
      const duration = Date.now() - start.ts

      if (spinRef.current) {
        // Quick tap on spinning reels -> instant slam stop
        if (duration < 220 && move < 12) {
          lastTouchActionTsRef.current = Date.now()
          slamStopInternal()
          triggerHaptic('slamStop')
        }
        return
      }

      // Swipe down when idle -> trigger spin
      if (!celebrationRef.current && dy >= 44 && Math.abs(dy) > Math.abs(dx) * 1.4) {
        lastTouchActionTsRef.current = Date.now()
        triggerHaptic('spinKick')
        onRequestSpinRef.current?.()
      }
    },
    [slamStopInternal],
  )

  useImperativeHandle(
    ref,
    () => ({
      spin: startSpinInternal,
      playReplay: playReplayInternal,
      slamStop: slamStopInternal,
    }),
    [playReplayInternal, slamStopInternal, startSpinInternal],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    const isSameTemplateRecovery =
      preservedTemplateIdRef.current === template.id &&
      Boolean(preservedGridRef.current) &&
      Boolean(preservedEvalRef.current)
    readyRef.current = false
    if (!isSameTemplateRecovery) {
      queuedSpinRef.current = null
      setTexturesReady(false)
    }

    const app = new Application()
    appRef.current = app

    const stage = new Container()
    const ambientLayer = new Container()
    const bonusWashGfx = new Graphics()
    bonusWashGfx.eventMode = 'none'
    const cabinet = new Container()
    const reelClipMask = new Graphics()
    const reelLayer = new Container()
    reelLayer.mask = reelClipMask
    const barrelDepthOverlay = new Graphics()
    barrelDepthOverlay.eventMode = 'none'
    const overlayLayer = new Container()
    const signatureLayer = new Container()
    const attackLayer = new Graphics()
    const particles = new Container()
    const fxLayer = new Container()
    // Render mascot magic beams strictly underneath floating `+X GC` win popups (fxLayer)
    attackLayer.zIndex = 60
    particles.zIndex = 70
    fxLayer.zIndex = 90
    stage.addChild(ambientLayer, bonusWashGfx, cabinet, reelClipMask, reelLayer, barrelDepthOverlay, overlayLayer, signatureLayer, attackLayer, particles, fxLayer)

    const columnViews: CellView[][] = []
    const columnBufferCells: CellView[] = []
    const columnContainers: Container[] = []
    // True GPU vertical-only BlurFilter per spinning reel column (reused across spins, zero per-frame array churn)
    const columnBlurFilters: BlurFilter[] = Array.from(
      { length: template.reels },
      () => new BlurFilter({ strengthX: 0, strengthY: 0, quality: 2, kernelSize: 5 }),
    )
    const columnBlurFilterSlots: BlurFilter[][] = columnBlurFilters.map((blur) => [blur])
    const columnBlurAttached: boolean[] = Array.from({ length: template.reels }, () => false)
    const cellFxOverlay = new Graphics()
    const winLineOverlay = new Graphics()
    const anticipationOverlay = new Graphics()
    const expandedWildLayer = new Container()
    overlayLayer.addChild(cellFxOverlay, winLineOverlay, anticipationOverlay, expandedWildLayer)

    const signatureGfx = new Graphics()
    const signatureCards = new Container()
    const topTrackerContainer = new Container()
    const specialRevealLayer = new Container()
    signatureLayer.addChild(signatureGfx, signatureCards, topTrackerContainer, specialRevealLayer)

    const multiplierOrbsLayer = new Container()
    const floatingPopupsLayer = new Container()
    const winImpactRing = new Graphics()
    const anticipationVignette = new Graphics()
    const cascadeBadgeContainer = new Container()
    cascadeBadgeContainer.visible = false
    const cascadeBadgeBg = new Graphics()
    const cascadeBadgeText = new Text({
      text: 'CASCADE 2×',
      style: new TextStyle({
        fontFamily: '"Arial Black", Impact, Arial, sans-serif',
        fontSize: 15,
        fontWeight: '900',
        fill: 0x0b0f18,
        letterSpacing: 1.2,
        align: 'center',
      }),
    })
    cascadeBadgeText.anchor.set(0.5)
    cascadeBadgeContainer.addChild(cascadeBadgeBg, cascadeBadgeText)

    // Part 2: Reusable zero-allocation floating `+{payout} GC` payline showcase pill
    const linePayoutPillContainer = new Container()
    linePayoutPillContainer.visible = false
    const linePayoutPillBg = new Graphics()
    const linePayoutPillText = new Text({
      text: '+0.00 GC',
      style: new TextStyle({
        fontFamily: '"Arial Black", Impact, Arial, sans-serif',
        fontSize: 14,
        fontWeight: '900',
        fill: 0xfff8dc,
        stroke: { color: 0x1c0d00, width: 3.8 },
        letterSpacing: 0.45,
        align: 'center',
      }),
    })
    linePayoutPillText.anchor.set(0.5)
    linePayoutPillContainer.addChild(linePayoutPillBg, linePayoutPillText)

    // Part 3: 3-Scatter Bonus Portal Convergence (golden tethers + expanding portal ring + FREE SPINS UNLOCKED stamp)
    const bonusPortalLayer = new Graphics()
    const bonusPortalStampContainer = new Container()
    bonusPortalStampContainer.visible = false
    const bonusPortalStampBg = new Graphics()
    const bonusPortalStampTitle = new Text({
      text: 'FREE SPINS UNLOCKED',
      style: new TextStyle({
        fontFamily: '"Arial Black", Impact, Arial, sans-serif',
        fontSize: 18,
        fontWeight: '900',
        fill: 0xfff9db,
        stroke: { color: 0x261000, width: 4.5 },
        letterSpacing: 1.4,
        align: 'center',
      }),
    })
    bonusPortalStampTitle.anchor.set(0.5)
    bonusPortalStampTitle.position.set(0, -8)
    const bonusPortalStampSub = new Text({
      text: 'BONUS PORTAL ACTIVATED',
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 10.5,
        fontWeight: '900',
        fill: 0xfef08a,
        letterSpacing: 1.6,
        align: 'center',
      }),
    })
    bonusPortalStampSub.anchor.set(0.5)
    bonusPortalStampSub.position.set(0, 12)
    bonusPortalStampContainer.addChild(bonusPortalStampBg, bonusPortalStampTitle, bonusPortalStampSub)

    fxLayer.addChild(
      winImpactRing,
      anticipationVignette,
      bonusPortalLayer,
      multiplierOrbsLayer,
      floatingPopupsLayer,
      cascadeBadgeContainer,
      linePayoutPillContainer,
      bonusPortalStampContainer,
    )

    const bezelGfx = new Graphics()
    const glow = new Graphics()
    const spotlight = new Graphics()
    const streaks = new Graphics()
    const ambientPool: AmbientParticle[] = []
    const bonusEmberPool: AmbientParticle[] = []
    const burstPool: BurstParticle[] = []
    const flyingOrbs: FlyingMultiplierOrb[] = []
    const floatingPopups: FloatingWinPopup[] = []

    const atm = template.atmosphere
    const templateAccentNum = parseHexToNum(template.atmosphere.accentHex, atm.glow)
    const spec = CABINET_THEME_STYLES[template.cabinetTheme] ?? CABINET_THEME_STYLES['vault-steel']
    const isJellySlot = template.id === 'gummy-drops' || template.id === 'coop-cluck'
    const isStepperSlot = template.id === 'bars'

    const title = new Text({
      text: template.title.toUpperCase(),
      style: new TextStyle({
        fontFamily: '"Arial Black", Impact, Arial, sans-serif',
        fontSize: 13.5,
        fontWeight: '900',
        fill: atm.highlight,
        stroke: { color: 0x05080f, width: 3 },
        letterSpacing: 1.6,
      }),
    })
    title.anchor.set(0.5, 0.5)

    const winCounterBg = new Graphics()
    const winCounter = new Text({
      text: '0.00 GC',
      style: new TextStyle({
        fontFamily: '"Arial Black", Arial, sans-serif',
        fontSize: 12,
        fontWeight: '900',
        fill: atm.rim,
        align: 'center',
      }),
    })
    winCounter.anchor.set(0.5, 0.5)

    const leftBadgeGlow = new Graphics()
    const leftBadgeBg = new Graphics()
    const initialWaysLabel =
      template.mechanicFamily === 'megaways'
        ? `WAYS: ${(template.maxRows && template.maxRows < 6 ? Math.pow(template.maxRows, template.reels) : 46656).toLocaleString()}`
        : template.mechanicShortBadge
    const leftBadgeText = new Text({
      text: initialWaysLabel,
      style: new TextStyle({
        fontFamily: '"Arial Black", Arial, sans-serif',
        fontSize: 9.5,
        fontWeight: '900',
        fill: atm.highlight,
        letterSpacing: 0.6,
      }),
    })
    leftBadgeText.anchor.set(0, 0.5)

    const rightBadgeBg = new Graphics()
    const rightBadgeText = new Text({
      text: '1× MULT',
      style: new TextStyle({
        fontFamily: '"Arial Black", Arial, sans-serif',
        fontSize: 9.5,
        fontWeight: '900',
        fill: 0x070b14,
        letterSpacing: 0.5,
      }),
    })
    rightBadgeText.anchor.set(1, 0.5)

    const hasTopTracker = template.signatureMechanic === 'megaways-tracker'

    let width = 960
    let height = 540
    let frameX = 200
    let frameY = 72
    let frameW = 560
    let frameH = 420
    let cellW = 104
    let cellH = 100
    let plaqueY = 44
    const pad = 8
    const gap = 6
    let initialized = false
    let idleClock = 0
    let winImpactPulse = 0
    let settledCascadeBadgeFade = 0
    let shakeTime = 0
    let shakeDuration = 0.25
    let shakeIntensity = 0
    let shakeDirX = 0
    let shakeDirY = 1
    let cameraZoom = 1
    let cameraTargetZoom = 1
    let hitStopRemaining = 0
    let winLockRimTimer = 0
    let lastSignatureKey = ''
    let lastExpandedKey = ''
    let attackLayerDirty = false
    const winChoreoKeySet = new Set<string>()

    const triggerCameraImpact = (
      intensity: number,
      duration = 0.26,
      dirX = 0,
      dirY = 1,
      hitStopSec = 0,
    ) => {
      if (reducedMotionRef.current || spinRef.current?.speed === 'instant') return
      const mag = Math.hypot(dirX, dirY) || 1
      shakeDirX = dirX / mag
      shakeDirY = dirY / mag
      shakeIntensity = Math.max(shakeIntensity, intensity)
      shakeDuration = Math.max(0.12, duration)
      shakeTime = shakeDuration
      if (hitStopSec > 0) {
        hitStopRemaining = Math.max(hitStopRemaining, hitStopSec)
      }
    }

    const triggerShake = (intensity: number, duration = 0.26) => {
      triggerCameraImpact(intensity, duration, 0, 1, 0)
    }

    const resetCameraStage = () => {
      cameraZoom = 1
      cameraTargetZoom = 1
      hitStopRemaining = 0
      winLockRimTimer = 0
      shakeTime = 0
      shakeIntensity = 0
      shakeDirX = 0
      shakeDirY = 1
      anticipationVignette.clear()
      stage.pivot.set(0, 0)
      stage.scale.set(1, 1)
      stage.position.set(0, 0)
    }

    const setColumnMotionBlur = (column: number, speedRatio: number) => {
      const colContainer = columnContainers[column]
      const blur = columnBlurFilters[column]
      if (!colContainer || !blur) return
      if (!reducedMotionRef.current && perfProfileRef.current.enableBlurFilters && speedRatio > 0.08) {
        blur.strengthX = 0
        blur.strengthY = Math.min(11, speedRatio * 10.5)
        if (!columnBlurAttached[column]) {
          colContainer.filters = columnBlurFilterSlots[column]
          columnBlurAttached[column] = true
        }
      } else {
        if (blur.strengthY !== 0) blur.strengthY = 0
        if (blur.strengthX !== 0) blur.strengthX = 0
        if (columnBlurAttached[column] || colContainer.filters) {
          colContainer.filters = null
          columnBlurAttached[column] = false
        }
      }
    }

    const clearAllColumnMotionBlur = () => {
      for (let col = 0; col < columnContainers.length; col += 1) {
        setColumnMotionBlur(col, 0)
      }
    }

    /** Lightweight static curved cylindrical reel-drum barrel depth vignette + metallic vertical column dividers. */
    const drawBarrelDepthOverlay = () => {
      barrelDepthOverlay.clear()
      const winX = frameX + pad
      const winY = frameY + pad
      const winW = Math.max(1, frameW - pad * 2)
      const winH = Math.max(1, frameH - pad * 2)
      const drumX = winX - 2
      const drumY = winY - 2
      const drumW = winW + 4
      const drumH = winH + 4
      const shadowZoneH = drumH * 0.14
      const bands = 12
      const bandH = shadowZoneH / bands

      // Smooth multi-band top & bottom recessed barrel inner shadows (top 14% and bottom 14%, alpha 0.42 -> 0)
      for (let i = 0; i < bands; i += 1) {
        const frac = i / bands
        const falloff = Math.pow(1 - frac, 1.85)
        const alpha = 0.42 * falloff
        const topY = drumY + i * bandH
        const botY = drumY + drumH - (i + 1) * bandH
        barrelDepthOverlay.rect(drumX, topY, drumW, bandH + 0.5)
        barrelDepthOverlay.fill({ color: 0x02050c, alpha })
        barrelDepthOverlay.rect(drumX, botY, drumW, bandH + 0.5)
        barrelDepthOverlay.fill({ color: 0x02050c, alpha })
      }

      // Subtle recessed drum bezel shadow lips at top & bottom window edges
      barrelDepthOverlay.moveTo(drumX + 6, drumY + 1)
      barrelDepthOverlay.lineTo(drumX + drumW - 6, drumY + 1)
      barrelDepthOverlay.stroke({ color: 0x000000, width: 1.5, alpha: 0.42 })
      barrelDepthOverlay.moveTo(drumX + 6, drumY + drumH - 1)
      barrelDepthOverlay.lineTo(drumX + drumW - 6, drumY + drumH - 1)
      barrelDepthOverlay.stroke({ color: 0x000000, width: 1.5, alpha: 0.42 })

      // Whisper-thin metallic vertical separator highlights between columns
      for (let col = 1; col < template.reels; col += 1) {
        const sepX = winX + col * (cellW + gap) - gap * 0.5
        barrelDepthOverlay.moveTo(sepX - 0.6, winY + 4)
        barrelDepthOverlay.lineTo(sepX - 0.6, winY + winH - 4)
        barrelDepthOverlay.stroke({ color: 0x03060f, width: 1.4, alpha: 0.34 })
        barrelDepthOverlay.moveTo(sepX + 0.6, winY + 6)
        barrelDepthOverlay.lineTo(sepX + 0.6, winY + winH - 6)
        barrelDepthOverlay.stroke({ color: atm.highlight, width: 0.9, alpha: 0.11 })
        // Curved cylindrical barrel crown catch-light along the middle 54% of each column divider
        const midTop = winY + winH * 0.23
        const midBot = winY + winH * 0.77
        barrelDepthOverlay.moveTo(sepX + 0.6, midTop)
        barrelDepthOverlay.lineTo(sepX + 0.6, midBot)
        barrelDepthOverlay.stroke({ color: 0xffffff, width: 0.85, alpha: 0.14 })
      }
    }

    const drawAnticipationVignette = (elapsed: number) => {
      anticipationVignette.clear()
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 9.5)
      const edgeW = Math.max(22, Math.min(54, width * 0.055))
      const edgeH = Math.max(18, Math.min(44, height * 0.075))
      const outerAlpha = 0.14 + pulse * 0.16
      const rimAlpha = 0.42 + pulse * 0.34

      // Soft pulsing golden + electric cyan vignette edge glow around the stage perimeter
      anticipationVignette.rect(0, 0, width, edgeH)
      anticipationVignette.rect(0, height - edgeH, width, edgeH)
      anticipationVignette.rect(0, edgeH, edgeW, Math.max(0, height - edgeH * 2))
      anticipationVignette.rect(width - edgeW, edgeH, edgeW, Math.max(0, height - edgeH * 2))
      anticipationVignette.fill({ color: 0xffb703, alpha: outerAlpha })

      anticipationVignette.roundRect(3, 3, Math.max(8, width - 6), Math.max(8, height - 6), 14)
      anticipationVignette.stroke({ color: 0xffe57f, width: 3.5 + pulse * 2.5, alpha: rimAlpha })
      anticipationVignette.roundRect(9, 9, Math.max(8, width - 18), Math.max(8, height - 18), 12)
      anticipationVignette.stroke({ color: 0x38bdf8, width: 2.0 + pulse * 1.2, alpha: rimAlpha * 0.62 })
    }

    const initialEval = isSameTemplateRecovery
      ? preservedEvalRef.current!
      : spinSlot(template.id, stakeRef.current)
    let currentGrid: string[][] = isSameTemplateRecovery
      ? preservedGridRef.current!
      : initialEval.grid
    let currentReelHeights: number[] =
      isSameTemplateRecovery && preservedReelHeightsRef.current
        ? preservedReelHeightsRef.current
        : getColumnHeights(initialEval)
    let lastSettledEval: SlotEvaluation | null = initialEval
    let showSettledWinPulse = isSameTemplateRecovery ? preservedShowWinPulseRef.current : false
    if (isSameTemplateRecovery) {
      winCounter.text = `${(lastSettledEval?.totalPayout ?? 0).toFixed(2)} GC`
    }

    const assetLoads = new Map<string, Promise<Texture>>()
    const loadedTextures = new Map<string, Texture>()
    const proceduralTextures: Texture[] = []
    const mascotTextureUrl = withAssetVersion(`/assets/games/slots/mascots/${template.id}.webp`)
    const rawExpandedWildAsset = (template as ExtendedSlotTemplate).expandedWildAsset
    const expandedWildTextureUrl = rawExpandedWildAsset ? withAssetVersion(rawExpandedWildAsset) : null

    const getSymbolTextureKey = (symbol: (typeof template.symbols)[number]) =>
      shouldUseProceduralRankCharm(symbol, template.id)
        ? `procedural:${template.id}:${symbol.id}`
        : withAssetVersion(symbol.asset)

    const getHeroBannerTexture = (): Texture | null => {
      const mascotTex = loadedTextures.get(mascotTextureUrl)
      if (mascotTex) return mascotTex
      const heroSym = template.symbols.find((s) => s.id.endsWith('-hero')) ?? template.symbols.find((s) => s.kind === 'wild')
      if (heroSym) {
        return loadedTextures.get(getSymbolTextureKey(heroSym)) ?? null
      }
      return null
    }

    const getExpandedWildBannerTexture = (): { tex: Texture | null; isDedicatedSplash: boolean } => {
      if (expandedWildTextureUrl) {
        const dedicated = loadedTextures.get(expandedWildTextureUrl)
        if (dedicated) return { tex: dedicated, isDedicatedSplash: true }
      }
      return { tex: getHeroBannerTexture(), isDedicatedSplash: false }
    }

    const getColumnCellHeight = (colIndex: number, heights: number[]) => {
      const rowsForCol = Math.max(1, heights[colIndex] ?? template.rows)
      return Math.max(26, (frameH - pad * 2 - gap * (rowsForCol - 1)) / rowsForCol)
    }

    const getCellCenter = (col: number, row: number, heights: number[]) => {
      const dynH = getColumnCellHeight(col, heights)
      const cx = frameX + pad + col * (cellW + gap) + cellW / 2
      const cy = frameY + pad + row * (dynH + gap) + dynH / 2
      return { cx, cy, dynH }
    }

    const launchMascotAttack = (res: SlotEvaluation, heights: number[], speed: SlotSpinSpeed) => {
      const liveHwActive = Boolean(holdAndWinPropRef.current?.active || holdAndWinPropRef.current?.triggered)
      const detection = detectSignatureMechanicActivation(template, res, liveHwActive)
      const isStrongWin = res.stake > 0 && res.totalPayout >= res.stake * 5
      if (!detection.triggered && !isStrongWin) return

      const rawTargets: Array<{ col: number; row: number; fullColumn?: boolean }> =
        detection.targetCells.length > 0
          ? detection.targetCells
          : res.winningCells.length > 0
            ? res.winningCells.slice(0, 3).map(([col, row]) => ({ col, row }))
            : [{ col: Math.floor(template.reels / 2), row: Math.floor(template.rows / 2) }]

      const resolvedTargets: MascotAttackTarget[] = rawTargets.map((item) => {
        const clampedCol = Math.max(0, Math.min(template.reels - 1, item.col))
        const maxRowForCol = Math.max(0, (heights[clampedCol] ?? template.rows) - 1)
        const clampedRow = Math.max(0, Math.min(maxRowForCol, item.row))
        const { cx, cy, dynH } = getCellCenter(clampedCol, clampedRow, heights)
        const colX = frameX + pad + clampedCol * (cellW + gap)
        const colTopY = frameY + pad
        const colH = frameH - pad * 2

        if (detection.specialTargetMode === 'wheel-center') {
          return {
            x: frameX + frameW / 2,
            y: frameY + frameH / 2,
            col: clampedCol,
            row: clampedRow,
            colX,
            colTopY,
            colH,
            w: cellW,
            h: dynH,
          }
        }
        if (detection.specialTargetMode === 'top-tracker') {
          return {
            x: cx,
            y: Math.max(20, frameY - 23),
            col: clampedCol,
            row: 0,
            colX,
            colTopY,
            colH,
            w: cellW,
            h: 30,
          }
        }

        return {
          x: cx,
          y: item.fullColumn ? frameY + frameH * 0.5 : cy,
          col: clampedCol,
          row: clampedRow,
          colX,
          colTopY,
          colH,
          w: cellW,
          h: dynH,
        }
      })

      const meta = MECHANIC_CALLOUT_META[template.signatureMechanic]
      const duration = speed === 'turbo' ? 0.55 : 0.65
      attackStateRef.current = {
        mechanic: template.signatureMechanic,
        age: 0,
        duration,
        seed: Math.abs(res.fairness.nonce) + 19,
        primaryColor:
          template.signatureMechanic === 'megaways-tracker' || template.signatureMechanic === 'charge-meter'
            ? atm.rim
            : meta.primaryNum,
        secondaryColor:
          template.signatureMechanic === 'book-expand' && template.id === 'tome-of-life'
            ? 0xc084fc
            : template.signatureMechanic === 'megaways-tracker' || template.signatureMechanic === 'charge-meter'
              ? atm.glow
              : meta.secondaryNum,
        targets: resolvedTargets,
      }
      if (resolvedTargets.length > 0) {
        const avgCol = resolvedTargets.reduce((sum, t) => sum + t.col, 0) / resolvedTargets.length
        const avgRow = resolvedTargets.reduce((sum, t) => sum + t.row, 0) / resolvedTargets.length
        aimMascotAtCellRef.current(
          avgCol,
          avgRow,
          heights[Math.round(avgCol)] ?? template.rows,
          Math.max(950, Math.round(duration * 1000) + 180),
        )
      }
      triggerMascotAttackUi(detection.triggered, detection.detail, Math.round(duration * 1000) + 30)

      // Part 5: Fire dramatic Persona-style AnimeCutInOverlay on signature xSplit / Duel / KO / Thunder attacks
      const liveSpin = spinRef.current
      if (
        detection.triggered &&
        speed !== 'instant' &&
        liveSpin &&
        !liveSpin.cutInTriggered &&
        (template.signatureMechanic === 'katana-xsplit' ||
          template.signatureMechanic === 'duel-vs' ||
          template.signatureMechanic === 'thunder-sync' ||
          template.id === 'iron-fist')
      ) {
        liveSpin.cutInTriggered = true
        const cutInTitle =
          template.id === 'iron-fist'
            ? 'ARENA KO STRIKE!'
            : template.signatureMechanic === 'katana-xsplit'
              ? 'KATANA xSPLIT!'
              : template.signatureMechanic === 'duel-vs'
                ? 'HIGH NOON DUEL!'
                : 'THUNDER SYNC!'
        triggerAnimeCutInRef.current({
          title: cutInTitle,
          subtitle: detection.detail ?? `${template.title.toUpperCase()} SIGNATURE STRIKE`,
          badge: template.mechanicShortBadge,
          accentHex: meta.primaryHex,
          secondaryHex: template.atmosphere.accentHex,
          durationMs: speed === 'turbo' ? 560 : 780,
        })
      }
    }

    // Scale every symbol texture to fill 88-92% of the square cell interior
    const fitArt = (cell: CellView, tex: Texture, w: number, h: number) => {
      const maxW = Math.max(14, w * 0.90)
      const maxH = Math.max(14, h * 0.90)
      const scale = Math.min(maxW / Math.max(1, tex.width), maxH / Math.max(1, tex.height))
      cell.baseArtScale = scale
      cell.art.scale.set(scale)
      cell.art.rotation = 0
      cell.art.position.set(w / 2, h / 2)
    }

    const applyLoadedTexture = (cell: CellView, tex: Texture, w: number, h: number) => {
      cell.art.texture = tex
      cell.art.visible = true
      cell.art.alpha = 1
      cell.label.visible = false
      fitArt(cell, tex, w, h)
    }

    const setArtwork = (
      cell: CellView,
      path: string,
      w: number,
      h: number,
      fallbackSymbol?: SlotSymbolDefinition,
    ) => {
      const cached = loadedTextures.get(path)
      if (cached) {
        cell.assetPath = path
        applyLoadedTexture(cell, cached, w, h)
        return
      }
      if (cell.assetPath === path) {
        cell.art.position.set(w / 2, h / 2)
        cell.label.position.set(w / 2, h / 2)
        return
      }
      cell.assetPath = path
      cell.art.visible = false
      cell.art.alpha = 0
      cell.label.visible = false

      const load = assetLoads.get(path) ?? Assets.load<Texture>(path)
      assetLoads.set(path, load)
      void load
        .then((texture) => {
          loadedTextures.set(path, texture)
          if (cancelled || cell.assetPath !== path) return
          applyLoadedTexture(cell, texture, w, h)
        })
        .catch(() => {
          if (cancelled || cell.assetPath !== path) return
          // Texture-load error fallback for rank symbols: synthesize a procedural charm only when the WebP fails to load
          if (
            fallbackSymbol &&
            fallbackSymbol.kind === 'regular' &&
            RANK_LABELS.has(fallbackSymbol.label.toUpperCase())
          ) {
            const fbKey = `procedural-fb:${template.id}:${fallbackSymbol.id}`
            let fbTex = loadedTextures.get(fbKey)
            if (!fbTex) {
              fbTex = createProceduralRankTexture(fallbackSymbol.label, atm, template.cabinetTheme)
              loadedTextures.set(fbKey, fbTex)
              proceduralTextures.push(fbTex)
            }
            loadedTextures.set(path, fbTex)
            applyLoadedTexture(cell, fbTex, w, h)
            return
          }
          cell.art.visible = false
          cell.art.alpha = 0
          cell.label.visible = true
        })
    }

    const drawBonusAtmosphereWash = (clock: number) => {
      bonusWashGfx.clear()
      const cx = frameX + frameW / 2
      const cy = frameY + frameH / 2
      const pulse = 0.5 + 0.5 * Math.sin(clock * 3.4)
      const stormPulse = 0.5 + 0.5 * Math.sin(clock * 5.6 + 1.3)
      const baseRx = Math.max(frameW * 0.62, 160)
      const baseRy = Math.max(frameH * 0.62, 130)

      // Outer crimson-accent storm halo wash behind the reel bay
      bonusWashGfx.ellipse(cx, cy, baseRx * (1.14 + pulse * 0.08), baseRy * (1.16 + pulse * 0.08))
      bonusWashGfx.fill({ color: 0xf43f5e, alpha: 0.11 + stormPulse * 0.08 })

      // Mid template-accent radiant eclipse cloud
      bonusWashGfx.ellipse(cx, cy, baseRx * (0.94 + stormPulse * 0.06), baseRy * (0.96 + stormPulse * 0.06))
      bonusWashGfx.fill({ color: templateAccentNum, alpha: 0.15 + pulse * 0.1 })

      // Core electric gold energy wash tightly illuminating the reels
      bonusWashGfx.ellipse(cx, cy, baseRx * 0.72, baseRy * 0.72)
      bonusWashGfx.fill({ color: 0xffd43b, alpha: 0.12 + pulse * 0.09 })

      // Animated rotating eclipse rays (skipped in reducedMotion)
      if (!reducedMotionRef.current) {
        const rayCount = 8
        const rot = clock * 0.36
        const rayR = Math.max(baseRx, baseRy) * 1.18
        for (let r = 0; r < rayCount; r += 1) {
          const a0 = rot + (r * Math.PI * 2) / rayCount
          const a1 = a0 + 0.16
          bonusWashGfx.poly([
            cx,
            cy,
            cx + Math.cos(a0) * rayR,
            cy + Math.sin(a0) * rayR,
            cx + Math.cos(a1) * rayR,
            cy + Math.sin(a1) * rayR,
          ])
          bonusWashGfx.fill({
            color: r % 2 === 0 ? 0xffd43b : r % 4 === 1 ? templateAccentNum : 0xf43f5e,
            alpha: 0.055 + (r % 2 === 0 ? pulse : stormPulse) * 0.055,
          })
        }
      }

      // Pulsing eclipse ring halo framing the reel cabinet
      bonusWashGfx.roundRect(frameX - 24, frameY - 22, frameW + 48, frameH + 44, 28)
      bonusWashGfx.stroke({
        color: 0xffd43b,
        width: 3 + pulse * 2.5,
        alpha: 0.18 + pulse * 0.18,
      })
      bonusWashGfx.roundRect(frameX - 32, frameY - 30, frameW + 64, frameH + 60, 32)
      bonusWashGfx.stroke({
        color: 0xf43f5e,
        width: 2.2 + stormPulse * 2.2,
        alpha: 0.12 + stormPulse * 0.16,
      })
    }

    const buildAmbientParticles = () => {
      ambientLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      ambientPool.length = 0
      bonusEmberPool.length = 0
      const mode = template.ambientParticle
      const scaledAmbientCount = Math.max(4, Math.round(AMBIENT_COUNT * perfProfileRef.current.particleScale))

      for (let i = 0; i < scaledAmbientCount; i += 1) {
        const g = new Graphics()
        const u1 = deterministicUnit(i * 17 + 3)
        const u2 = deterministicUnit(i * 31 + 11)
        const u3 = deterministicUnit(i * 47 + 23)
        let x = u1 * width
        let y = u2 * height
        let vx = 0
        let vy = 0
        let size = 2 + u3 * 3
        let baseAlpha = 0.25 + u3 * 0.36

        if (mode === 'gold-dust') {
          g.circle(0, 0, size * 0.65)
          g.fill({ color: i % 2 === 0 ? 0xfde68a : atm.rim, alpha: 0.92 })
          vx = (u3 - 0.5) * 14
          vy = -8 - u2 * 14
        } else if (mode === 'bubbles') {
          const r = 2.5 + u3 * 5
          g.circle(0, 0, r)
          g.stroke({ color: 0x99f6e4, width: 1.2, alpha: 0.8 })
          g.circle(-r * 0.3, -r * 0.3, Math.max(0.8, r * 0.25))
          g.fill({ color: 0xffffff, alpha: 0.7 })
          vx = (u3 - 0.5) * 10
          vy = -18 - u1 * 24
          size = r
        } else if (mode === 'embers') {
          g.circle(0, 0, 1.8 + u3 * 2.5)
          g.fill({ color: i % 3 === 0 ? 0xfff3b0 : i % 2 === 0 ? 0xff7b29 : 0xffb703, alpha: 0.95 })
          vx = (u1 - 0.5) * 20
          vy = -26 - u3 * 36
        } else if (mode === 'lightning-rain') {
          g.moveTo(0, 0)
          g.lineTo(-4, 14 + u3 * 12)
          g.stroke({ color: i % 4 === 0 ? 0xffffff : 0x7dd3fc, width: 1.3, alpha: 0.82 })
          vx = -42
          vy = 190 + u3 * 90
          baseAlpha = 0.24 + u2 * 0.28
        } else if (mode === 'equalizer-bars') {
          if (i < 16) {
            const barW = Math.max(8, (frameW - 12) / 16 - 3)
            g.roundRect(0, -24, barW, 24, 3)
            g.fill({ color: i % 2 === 0 ? 0xff5fb7 : 0x4cc9f0, alpha: 0.55 })
            x = frameX + 6 + i * ((frameW - 12) / 16)
            y = frameY + frameH - 4
            baseAlpha = 0.35
          } else {
            g.circle(0, 0, 2.2)
            g.fill({ color: i % 2 === 0 ? 0xff80c8 : 0x7dd3fc, alpha: 0.9 })
            vx = (u1 - 0.5) * 14
            vy = -16 - u3 * 16
          }
        } else if (mode === 'sandstorm') {
          g.roundRect(0, 0, 12 + u3 * 24, 1.6, 1)
          g.fill({ color: i % 2 === 0 ? 0xf6c453 : 0xfde68a, alpha: 0.72 })
          vx = 85 + u3 * 90
          vy = 8 + (u2 - 0.5) * 14
        } else if (mode === 'neon-grid') {
          g.poly([0, -4, 4, 0, 0, 4, -4, 0])
          g.stroke({ color: i % 2 === 0 ? 0xffd166 : 0xff6b6b, width: 1.3, alpha: 0.88 })
          vx = (u1 - 0.5) * 16
          vy = -12 - u3 * 16
        } else if (mode === 'petals') {
          g.ellipse(0, 0, 5 + u3 * 2.5, 2.6)
          g.fill({ color: i % 2 === 0 ? 0xffa6c9 : 0xffdce8, alpha: 0.88 })
          vx = 18 + u3 * 16
          vy = 22 + u1 * 18
        } else if (mode === 'candy-sparkles') {
          g.poly([0, -4.5, 1.3, -1.3, 4.5, 0, 1.3, 1.3, 0, 4.5, -1.3, 1.3, -4.5, 0, -1.3, -1.3])
          g.fill({ color: i % 3 === 0 ? 0xff66c4 : i % 3 === 1 ? 0x65e7ff : 0xfef08a, alpha: 0.92 })
          vx = (u1 - 0.5) * 12
          vy = -14 - u3 * 18
        } else if (mode === 'feathers') {
          g.ellipse(0, 0, 6, 2.2)
          g.fill({ color: i % 2 === 0 ? 0xfff1bd : 0xffd166, alpha: 0.82 })
          vx = (u1 - 0.5) * 14
          vy = 16 + u3 * 14
        } else if (mode === 'arcane-runes') {
          g.poly([0, -5, 4, 0, 0, 5, -4, 0])
          g.stroke({ color: i % 2 === 0 ? 0xc084fc : 0xf5d0fe, width: 1.4, alpha: 0.88 })
          vx = (u1 - 0.5) * 8
          vy = -10 - u3 * 12
        } else {
          g.moveTo(-3.5, 0)
          g.lineTo(3.5, 0)
          g.moveTo(0, -3.5)
          g.lineTo(0, 3.5)
          g.stroke({ color: i % 2 === 0 ? 0xd4ecff : 0x5fd1ff, width: 1.2, alpha: 0.9 })
          vx = 14 + (u1 - 0.5) * 14
          vy = 20 + u3 * 24
        }

        g.position.set(x, y)
        g.alpha = baseAlpha
        ambientLayer.addChild(g)
        ambientPool.push({
          gfx: g,
          x,
          y,
          vx,
          vy,
          size,
          phase: u1 * Math.PI * 2,
          speed: 1.2 + u3 * 2.4,
          baseAlpha,
        })
      }

      // Dedicated accelerated upward rising embers & 4-point starbursts active during Bonus / Free-Spins Mode
      const bonusEmberCount = 18
      for (let b = 0; b < bonusEmberCount; b += 1) {
        const g = new Graphics()
        const u1 = deterministicUnit(b * 29 + 7)
        const u2 = deterministicUnit(b * 53 + 19)
        const u3 = deterministicUnit(b * 71 + 41)
        const isStarburst = b % 3 === 0
        const emberColor = b % 3 === 0 ? 0xfff3bf : b % 3 === 1 ? 0xffd43b : b % 2 === 0 ? 0xf43f5e : templateAccentNum
        const size = isStarburst ? 4.2 + u3 * 3.4 : 2.1 + u3 * 2.8

        if (isStarburst) {
          g.poly([0, -size, size * 0.28, -size * 0.28, size, 0, size * 0.28, size * 0.28, 0, size, -size * 0.28, size * 0.28, -size, 0, -size * 0.28, -size * 0.28])
          g.fill({ color: emberColor, alpha: 0.95 })
          g.circle(0, 0, size * 0.34)
          g.fill({ color: 0xffffff, alpha: 0.85 })
        } else {
          g.circle(0, 0, size * 1.45)
          g.fill({ color: 0xf43f5e, alpha: 0.28 })
          g.circle(0, 0, size)
          g.fill({ color: emberColor, alpha: 0.96 })
        }

        const x = u1 * width
        const y = u2 * height
        g.position.set(x, y)
        g.visible = false
        ambientLayer.addChild(g)
        bonusEmberPool.push({
          gfx: g,
          x,
          y,
          vx: (u3 - 0.5) * 28,
          vy: -(68 + u2 * 76),
          size,
          phase: u1 * Math.PI * 2,
          speed: 2.2 + u3 * 3.2,
          baseAlpha: 0.55 + u3 * 0.4,
        })
      }
    }

    const updateAmbientParticles = (dt: number, clock: number, boosted: boolean, isBonus = false) => {
      const mode = template.ambientParticle
      const boostMul = isBonus ? 1.85 : boosted ? 1.55 : 1.0
      for (let i = 0; i < ambientPool.length; i += 1) {
        const p = ambientPool[i]
        if (mode === 'equalizer-bars' && i < 16) {
          const wave = 0.25 + 0.75 * Math.abs(Math.sin(clock * (2.6 + p.speed) + p.phase))
          p.gfx.scale.y = (0.3 + wave * 1.15) * (isBonus ? 1.42 : boosted ? 1.25 : 1)
          p.gfx.alpha = p.baseAlpha * (0.65 + wave * 0.5)
          continue
        }

        p.x += (p.vx + Math.sin(clock * p.speed + p.phase) * 8) * dt * boostMul
        p.y += (isBonus && p.vy > 0 ? -Math.abs(p.vy) * 0.85 : p.vy) * dt * boostMul

        if (p.x < -16) p.x = width + 14
        if (p.x > width + 16) p.x = -14
        if (p.y < -16) p.y = height + 14
        if (p.y > height + 16) p.y = -14

        p.gfx.position.set(p.x, p.y)
        if (mode === 'petals' || mode === 'feathers' || mode === 'arcane-runes') {
          p.gfx.rotation = Math.sin(clock * p.speed + p.phase) * 0.9
        }
        const twinkle = 0.55 + 0.45 * Math.sin(clock * (p.speed * 1.7) + p.phase)
        p.gfx.alpha = Math.min(0.95, p.baseAlpha * twinkle * (isBonus ? 1.45 : boosted ? 1.35 : 1))
      }

      const showEmbers = isBonus && !reducedMotionRef.current
      for (let b = 0; b < bonusEmberPool.length; b += 1) {
        const ember = bonusEmberPool[b]
        ember.gfx.visible = showEmbers
        if (!showEmbers) continue
        ember.x += (ember.vx + Math.sin(clock * ember.speed + ember.phase) * 18) * dt
        ember.y += ember.vy * dt
        if (ember.y < -18) {
          ember.y = height + 14
          ember.x = ((b * 97 + Math.floor(clock * 31)) % Math.max(1, Math.floor(width)))
        }
        if (ember.x < -18) ember.x = width + 14
        if (ember.x > width + 18) ember.x = -14
        ember.gfx.position.set(ember.x, ember.y)
        const flicker = 0.55 + 0.45 * Math.sin(clock * (ember.speed * 2.4) + ember.phase)
        ember.gfx.scale.set(0.75 + flicker * 0.45)
        ember.gfx.rotation = clock * (b % 2 === 0 ? 2.2 : -1.8) + ember.phase
        ember.gfx.alpha = Math.min(0.98, ember.baseAlpha * flicker)
      }
    }

    const updateBottomFrameRail = (
      leftLabel: string,
      rightLabel: string,
      highlightRight: boolean,
      megawaysGlowPulse = 0,
    ) => {
      const railY = Math.min(height - 15, frameY + frameH + 17)

      leftBadgeText.text = leftLabel
      const leftW = Math.max(82, Math.ceil(leftBadgeText.width + 20))
      const leftX = frameX

      leftBadgeGlow.clear()
      if (template.mechanicFamily === 'megaways') {
        const glowAlpha = 0.24 + megawaysGlowPulse * 0.30
        leftBadgeGlow.roundRect(leftX - 2, railY - 12, leftW + 4, 24, 12)
        leftBadgeGlow.stroke({ color: atm.glow, width: 2.6, alpha: glowAlpha })
      }

      leftBadgeBg.clear()
      leftBadgeBg.roundRect(leftX, railY - 10, leftW, 20, 10)
      leftBadgeBg.fill({ color: atm.surfaceDeep, alpha: 0.92 })
      leftBadgeBg.stroke({
        color: template.mechanicFamily === 'megaways' ? 0xffe57f : atm.rim,
        width: 1.3,
        alpha: 0.86,
      })
      leftBadgeText.style.fill = template.mechanicFamily === 'megaways' ? 0xfff5c2 : atm.highlight
      leftBadgeText.position.set(leftX + 10, railY)

      // Center Win Counter pill
      const wcW = Math.max(96, Math.ceil(winCounter.width + 24))
      const wcX = frameX + frameW / 2
      winCounterBg.clear()
      winCounterBg.roundRect(wcX - wcW / 2, railY - 11, wcW, 22, 11)
      winCounterBg.fill({ color: 0x050912, alpha: 0.92 })
      winCounterBg.stroke({ color: atm.rim, width: 1.4, alpha: 0.88 })
      winCounter.position.set(wcX, railY)

      // Right Multiplier / Free Spins pill — sized dynamically to prevent truncation
      rightBadgeText.text = rightLabel
      const rightW = Math.max(72, Math.ceil(rightBadgeText.width + 20))
      const rightX = frameX + frameW - rightW
      rightBadgeBg.clear()
      rightBadgeBg.roundRect(rightX, railY - 10, rightW, 20, 10)
      rightBadgeBg.fill({ color: highlightRight ? atm.rim : atm.surfaceDeep, alpha: 0.94 })
      rightBadgeBg.stroke({ color: atm.rim, width: 1.3, alpha: 0.9 })
      rightBadgeText.style.fill = highlightRight ? 0x070b14 : atm.highlight
      rightBadgeText.position.set(frameX + frameW - 10, railY)
    }

    const updateCascadeBadge = (multiplier: number, animAge: number, alphaOverride = 1) => {
      cascadeBadgeContainer.visible = alphaOverride > 0.02
      if (!cascadeBadgeContainer.visible) return

      // Glowing escalating cascade badge palette: 2x -> 3x -> 5x -> 10x+
      const tier =
        multiplier >= 10
          ? { fill: 0xfef08a, outer: 0xf43f5e, stroke: 0xffffff, inner: 0xb45309, text: 0x1a0800, glowR: 9, font: 17 }
          : multiplier >= 5
            ? { fill: 0xc084fc, outer: 0x38bdf8, stroke: 0xfff3bf, inner: 0x581c87, text: 0xffffff, glowR: 7, font: 16 }
            : multiplier >= 3
              ? { fill: 0xf97316, outer: 0xfde047, stroke: 0xfff7ed, inner: 0x7c2d12, text: 0xffffff, glowR: 5.5, font: 15.5 }
              : { fill: 0xffd24d, outer: atm.rim, stroke: 0xffffff, inner: 0x9a5b00, text: 0x0b0f18, glowR: 4, font: 15 }

      cascadeBadgeText.style.fontSize = tier.font
      cascadeBadgeText.style.fill = tier.text
      cascadeBadgeText.text = multiplier >= 10 ? `⚡ CASCADE ${multiplier}× ⚡` : `CASCADE ${multiplier}×`
      const bw = Math.max(142, Math.ceil(cascadeBadgeText.width + 34))
      const bh = multiplier >= 10 ? 34 : multiplier >= 5 ? 32 : 30
      const pulse = 0.5 + 0.5 * Math.sin(idleClock * 11)

      cascadeBadgeBg.clear()
      // Outer radiant halo escalating with cascade tier
      cascadeBadgeBg.roundRect(-bw / 2 - tier.glowR, -bh / 2 - tier.glowR, bw + tier.glowR * 2, bh + tier.glowR * 2, 22)
      cascadeBadgeBg.fill({ color: tier.outer, alpha: 0.24 + pulse * 0.22 })
      cascadeBadgeBg.roundRect(-bw / 2 - 3, -bh / 2 - 3, bw + 6, bh + 6, 18)
      cascadeBadgeBg.stroke({ color: tier.outer, width: 2.2, alpha: 0.65 + pulse * 0.3 })
      // Main metallic pill body
      cascadeBadgeBg.roundRect(-bw / 2, -bh / 2, bw, bh, bh / 2)
      cascadeBadgeBg.fill({ color: tier.fill, alpha: 0.98 })
      cascadeBadgeBg.stroke({ color: tier.stroke, width: multiplier >= 5 ? 2.6 : 2.2, alpha: 0.98 })
      cascadeBadgeBg.roundRect(-bw / 2 + 2.5, -bh / 2 + 2.5, bw - 5, bh - 5, bh / 2 - 2)
      cascadeBadgeBg.stroke({ color: tier.inner, width: 1.3, alpha: 0.65 })
      // Corner glints on 5x+ cascades
      if (multiplier >= 5) {
        const sparkR = 4.5 + pulse * 2.5
        for (const sx of [-bw / 2 + 8, bw / 2 - 8]) {
          cascadeBadgeBg.poly([
            sx, -sparkR,
            sx + sparkR * 0.35, -sparkR * 0.35,
            sx + sparkR, 0,
            sx + sparkR * 0.35, sparkR * 0.35,
            sx, sparkR,
            sx - sparkR * 0.35, sparkR * 0.35,
            sx - sparkR, 0,
            sx - sparkR * 0.35, -sparkR * 0.35,
          ])
          cascadeBadgeBg.fill({ color: 0xffffff, alpha: 0.92 })
        }
      }

      const popT = Math.min(1, animAge / 0.26)
      const peakScale = multiplier >= 10 ? 1.56 : multiplier >= 5 ? 1.48 : 1.42
      const scale = popT < 1 ? peakScale - (peakScale - 1) * easeOutBackSubtle(popT) : 1 + (multiplier >= 5 ? pulse * 0.045 : 0)
      cascadeBadgeContainer.position.set(frameX + frameW / 2, Math.max(20, plaqueY))
      cascadeBadgeContainer.scale.set(scale)
      cascadeBadgeContainer.alpha = alphaOverride
    }

    const pushBurstParticle = (particle: BurstParticle) => {
      if (burstPool.length >= 260) {
        const evicted = burstPool.shift()
        if (evicted) {
          try { evicted.gfx.destroy() } catch { /* ignore */ }
        }
      }
      burstPool.push(particle)
    }

    const spawnRadialSparks = (cx: number, cy: number, count: number, colorA: number, colorB: number) => {
      const scaledCount = Math.max(2, Math.round(count * perfProfileRef.current.particleScale))
      for (let i = 0; i < scaledCount; i += 1) {
        const angle = (Math.PI * 2 * i) / scaledCount + ((i % 3) - 1) * 0.14
        const spd = 65 + (i % 4) * 34
        const g = new Graphics()
        const r = 2 + (i % 3) * 0.9
        g.circle(0, 0, r)
        g.fill({ color: i % 3 === 0 ? 0xffffff : i % 2 === 0 ? colorA : colorB, alpha: 0.98 })
        g.position.set(cx, cy)
        particles.addChild(g)
        pushBurstParticle({
          gfx: g,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd - 36,
          life: 0,
          maxLife: 0.42 + (i % 4) * 0.08,
          gravity: 190,
        })
      }
    }

    /** Subtle dust/spark impact puff when each reel column snaps into place left-to-right. */
    const spawnColumnStopPuff = (colIndex: number) => {
      const cx = frameX + pad + colIndex * (cellW + gap) + cellW / 2
      const cy = frameY + frameH - pad - 2
      for (let i = 0; i < 6; i += 1) {
        const dir = i % 2 === 0 ? -1 : 1
        const g = new Graphics()
        const r = 1.8 + (i % 3) * 0.85
        g.circle(0, 0, r)
        g.fill({ color: i % 3 === 0 ? 0xffffff : atm.glow, alpha: 0.78 })
        g.position.set(cx + dir * (6 + (i % 3) * 10), cy)
        particles.addChild(g)
        pushBurstParticle({
          gfx: g,
          vx: dir * (36 + (i % 3) * 26),
          vy: -(24 + (i % 3) * 18),
          life: 0,
          maxLife: 0.28 + (i % 3) * 0.06,
          gravity: 110,
        })
      }
    }

    /** Floating `+X GC` win popup offset cleanly to the upper rim of winning cells so symbol faces stay unobstructed. */
    const spawnFloatingWinPopup = (cx: number, cy: number, amount: number, upperRimOffset = cellH * 0.46) => {
      if (amount <= 0) return
      const isBigPop = amount >= stakeRef.current * 10
      const popup = new Container()
      const txtStr = `+${amount >= 100 ? amount.toFixed(0) : amount.toFixed(2)} GC`
      const label = new Text({
        text: txtStr,
        style: new TextStyle({
          fontFamily: '"Arial Black", Impact, Arial, sans-serif',
          fontSize: isBigPop ? 15.5 : 12.5,
          fontWeight: '900',
          fill: 0xfff8dc,
          stroke: { color: 0x1c0d00, width: 3.6 },
          letterSpacing: 0.4,
        }),
      })
      label.anchor.set(0.5)

      const bg = new Graphics()
      const bw = Math.ceil(label.width + 16)
      const bh = isBigPop ? 23 : 20
      const br = bh / 2
      // Subtle grounding drop shadow
      bg.roundRect(-bw / 2, -bh / 2 + 1.5, bw, bh, br)
      bg.fill({ color: 0x050300, alpha: 0.56 })
      // Sleek compact metallic gold-and-obsidian pill body
      bg.roundRect(-bw / 2, -bh / 2, bw, bh, br)
      bg.fill({ color: 0x1a1205, alpha: 0.92 })
      bg.stroke({ color: 0xf5c84b, width: 1.6, alpha: 0.98 })
      // Upper metallic gold bevel sheen + crisp specular hairline
      bg.roundRect(-bw / 2 + 1.5, -bh / 2 + 1.2, bw - 3, bh * 0.44, br)
      bg.fill({ color: 0xffdf7a, alpha: 0.24 })
      bg.moveTo(-bw / 2 + 8, -bh / 2 + 1.6)
      bg.lineTo(bw / 2 - 8, -bh / 2 + 1.6)
      bg.stroke({ color: 0xfffbeb, width: 0.9, alpha: 0.72 })

      popup.addChild(bg, label)
      const clampedX = Math.max(frameX + bw / 2 + 6, Math.min(frameX + frameW - bw / 2 - 6, cx))
      const clampedY = Math.max(frameY + 22, Math.min(frameY + frameH - 22, cy - upperRimOffset))
      popup.position.set(clampedX, clampedY)
      floatingPopupsLayer.addChild(popup)

      floatingPopups.push({
        container: popup,
        startX: clampedX,
        startY: clampedY,
        age: 0,
        duration: 1.18,
      })
    }

    const spawnWinPopupsForResult = (res: SlotEvaluation, heights: number[]) => {
      if (res.totalPayout <= 0) return
      if (res.wins.length > 0) {
        const multBoost = Math.max(1, res.effectiveMultiplier / Math.max(1, res.multiplier))
        // Group & de-duplicate wins by (col, row) anchor cell so duplicate badges NEVER stack
        const grouped = new Map<string, { col: number; row: number; amount: number }>()
        for (const win of res.wins) {
          if (win.cells.length === 0 || win.amount <= 0) continue
          const midCell = win.cells[Math.floor(win.cells.length / 2)]
          const key = `${midCell[0]}:${midCell[1]}`
          const existing = grouped.get(key)
          const winGc = win.amount * multBoost
          if (existing) {
            existing.amount += winGc
          } else {
            grouped.set(key, { col: midCell[0], row: midCell[1], amount: winGc })
          }
        }

        const placed: Array<{ x: number; y: number }> = []
        const entries = Array.from(grouped.values()).slice(0, 4)
        for (const item of entries) {
          const pt = getCellCenter(item.col, item.row, heights)
          const rimOffset = pt.dynH * 0.46
          let targetX = pt.cx
          let targetY = Math.max(frameY + 22, pt.cy - rimOffset)
          // Resolve any remaining visual collision along the upper rim (minimum 26px Y or 88px X gap)
          for (let attempt = 0; attempt < 5; attempt += 1) {
            const collides = placed.some(
              (p) => Math.abs(p.x - targetX) < 88 && Math.abs(p.y - targetY) < 26,
            )
            if (!collides) break
            targetY -= 26
            if (targetY < frameY + 22) {
              targetY = Math.max(frameY + 22, pt.cy - rimOffset)
              targetX += (attempt % 2 === 0 ? 1 : -1) * (54 + Math.floor(attempt / 2) * 32)
            }
          }
          placed.push({ x: targetX, y: targetY })
          spawnFloatingWinPopup(targetX, targetY, item.amount, 0)
        }
      } else {
        spawnFloatingWinPopup(frameX + frameW / 2, frameY + frameH * 0.44, res.totalPayout)
      }
    }

    const spawnCoinFountain = (count = 28) => {
      const originX = width / 2
      const originY = frameY + frameH - 12
      for (let i = 0; i < count; i += 1) {
        const spread = (deterministicUnit(i * 19 + 5) - 0.5) * 2
        const vx = spread * 250
        const vy = -(280 + deterministicUnit(i * 37 + 9) * 210)
        const coin = new Graphics()
        const radius = 6.5 + (i % 3) * 1.5
        coin.circle(0, 0, radius)
        coin.fill({ color: 0xf5c84b, alpha: 0.98 })
        coin.stroke({ color: 0xfff7cc, width: 1.5, alpha: 0.95 })
        coin.circle(0, 0, radius * 0.62)
        coin.stroke({ color: 0xb45309, width: 1.1, alpha: 0.85 })
        coin.position.set(originX + spread * 56, originY)
        particles.addChild(coin)
        pushBurstParticle({
          gfx: coin,
          vx,
          vy,
          life: 0,
          maxLife: 1.15 + deterministicUnit(i * 13 + 7) * 0.48,
          gravity: 540,
          isCoin: true,
          spinPhase: i * 0.7,
          spinSpeed: 8 + (i % 5) * 2.4,
        })
      }
    }

    const spawnCascadeShatterBurst = (cells: Array<[number, number]>, heights: number[]) => {
      const seen = new Set<string>()
      const pScale = perfProfileRef.current.particleScale
      const isCandy = template.id === 'gummy-drops'
      const isForge = template.id === 'forge-anvil' || template.id === 'obsidian-shatter'
      const isMummy = template.id === 'mummy-cascade'
      const isJade = template.signatureMechanic === 'gold-plated-ways'
      const shardPrimary = isJade
        ? 0xffd43b
        : isCandy
          ? 0xff66c4
          : isForge
            ? 0xff6b35
            : isMummy
              ? 0xffcf5a
              : atm.rim
      const shardSecondary = isJade
        ? 0x34d399
        : isCandy
          ? 0x65e7ff
          : isForge
            ? 0xfef08a
            : isMummy
              ? 0x55d79b
              : atm.glow
      const shardCount = Math.max(4, Math.round(12 * pScale))

      for (const [col, row] of cells) {
        const key = `${col}:${row}`
        if (seen.has(key)) continue
        seen.add(key)
        const { cx, cy, dynH } = getCellCenter(col, row, heights)

        // Expanding crisp shatter pop ring on the removed cell
        const popRing = new Graphics()
        const baseR = Math.min(cellW, dynH) * 0.26
        popRing.circle(0, 0, baseR)
        popRing.stroke({ color: shardPrimary, width: 3.4, alpha: 0.96 })
        popRing.circle(0, 0, baseR * 0.65)
        popRing.stroke({ color: 0xffffff, width: 1.8, alpha: 0.92 })
        popRing.position.set(cx, cy)
        particles.addChild(popRing)
        pushBurstParticle({
          gfx: popRing,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 0.28,
          gravity: 0,
          isRing: true,
        })

        // White-hot flash core burst on shatter ignition
        const hotCore = new Graphics()
        const coreR = Math.min(cellW, dynH) * 0.30
        hotCore.circle(0, 0, coreR)
        hotCore.fill({ color: 0xffffff, alpha: 0.92 })
        hotCore.circle(0, 0, coreR * 0.58)
        hotCore.fill({ color: 0xfff3bf, alpha: 0.96 })
        hotCore.position.set(cx, cy)
        particles.addChild(hotCore)
        pushBurstParticle({
          gfx: hotCore,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 0.14,
          gravity: 0,
          isRing: true,
        })

        // Crisp angular flying outward crystal shards (scaled by perf.particleScale)
        for (let i = 0; i < shardCount; i += 1) {
          const angle = (Math.PI * 2 * i) / shardCount + deterministicUnit(col * 17 + row * 31 + i * 7) * 0.32
          const spd = 104 + (i % 4) * 44
          const shard = new Graphics()
          const sSize = 3.8 + (i % 3) * 1.5
          shard.poly([0, -sSize * 1.35, sSize * 0.85, 0, 0, sSize * 1.05, -sSize * 0.85, 0])
          shard.fill({ color: i % 3 === 0 ? 0xffffff : i % 2 === 0 ? shardPrimary : shardSecondary, alpha: 0.98 })
          shard.stroke({ color: 0xffffff, width: 1.0, alpha: 0.82 })
          shard.position.set(cx, cy)
          particles.addChild(shard)
          pushBurstParticle({
            gfx: shard,
            vx: Math.cos(angle) * spd,
            vy: Math.sin(angle) * spd - 58,
            life: 0,
            maxLife: 0.40 + (i % 4) * 0.07,
            gravity: 320,
            rotSpeed: (i % 2 === 0 ? 1 : -1) * (9 + (i % 3) * 4),
          })
        }

        spawnRadialSparks(cx, cy, 10, shardPrimary, shardSecondary)
      }
    }

    /** Steel-row shatter debris & expanding molten shockwave ring for obsidian-shatter unlocks (scaled by perf.particleScale). */
    const spawnRowUnlockShatterBurst = (rowIndex: number) => {
      const pScale = perfProfileRef.current.particleScale
      const winX = frameX + pad
      const winW = frameW - pad * 2
      const ry = frameY + pad + rowIndex * (cellH + gap) + cellH * 0.5
      const centerX = winX + winW * 0.5

      const shockRing = new Graphics()
      shockRing.ellipse(0, 0, Math.max(36, winW * 0.16), Math.max(14, cellH * 0.42))
      shockRing.stroke({ color: 0xf97316, width: 4.0, alpha: 0.96 })
      shockRing.ellipse(0, 0, Math.max(22, winW * 0.09), Math.max(9, cellH * 0.25))
      shockRing.stroke({ color: 0xfef08a, width: 2.2, alpha: 0.94 })
      shockRing.position.set(centerX, ry)
      particles.addChild(shockRing)
      pushBurstParticle({
        gfx: shockRing,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 0.36,
        gravity: 0,
        isRing: true,
      })

      const debrisCount = Math.max(6, Math.round(22 * pScale))
      for (let i = 0; i < debrisCount; i += 1) {
        const u = (i + 0.5) / debrisCount
        const px = winX + u * winW
        const shard = new Graphics()
        const wShard = 5 + (i % 3) * 2.4
        const hShard = 3.2 + (i % 2) * 2
        shard.poly([-wShard, -hShard * 0.6, wShard * 0.7, -hShard, wShard, hShard * 0.7, -wShard * 0.6, hShard])
        shard.fill({ color: i % 3 === 0 ? 0xf97316 : i % 2 === 0 ? 0x94a3b8 : 0xfbbf24, alpha: 0.98 })
        shard.stroke({ color: 0xfffbeb, width: 0.9, alpha: 0.85 })
        shard.position.set(px, ry)
        particles.addChild(shard)
        const dir = u < 0.5 ? -1 : 1
        pushBurstParticle({
          gfx: shard,
          vx: dir * (70 + (i % 5) * 32) + (deterministicUnit(i * 19 + rowIndex * 7) - 0.5) * 80,
          vy: -(95 + (i % 4) * 38),
          life: 0,
          maxLife: 0.48 + (i % 4) * 0.08,
          gravity: 420,
          rotSpeed: dir * (10 + (i % 4) * 4),
        })
      }
    }

    /** Golden lotus shockwave + emerald-gold shard burst when a Gold-Plated tile flips into a Wild on jade-qipao-ways. */
    const spawnGoldWildFlipBurst = (cells: Array<[number, number]>, heights: number[]) => {
      const pScale = perfProfileRef.current.particleScale
      const shardsPerCell = Math.max(4, Math.round(14 * pScale))
      for (const [col, row] of cells) {
        const { cx, cy, dynH } = getCellCenter(col, row, heights)
        const lotusRing = new Graphics()
        const baseR = Math.min(cellW, dynH) * 0.30
        lotusRing.circle(0, 0, baseR)
        lotusRing.stroke({ color: 0xffd43b, width: 3.8, alpha: 0.98 })
        lotusRing.circle(0, 0, baseR * 0.62)
        lotusRing.stroke({ color: 0x34d399, width: 2.2, alpha: 0.94 })
        lotusRing.position.set(cx, cy)
        particles.addChild(lotusRing)
        pushBurstParticle({
          gfx: lotusRing,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 0.36,
          gravity: 0,
          isRing: true,
        })

        for (let i = 0; i < shardsPerCell; i += 1) {
          const angle = (Math.PI * 2 * i) / shardsPerCell + deterministicUnit(col * 23 + row * 17 + i * 11) * 0.25
          const spd = 88 + (i % 4) * 36
          const g = new Graphics()
          const sz = 3.4 + (i % 3) * 1.4
          g.poly([0, -sz * 1.4, sz * 0.8, 0, 0, sz * 1.1, -sz * 0.8, 0])
          g.fill({ color: i % 3 === 0 ? 0xfffbeb : i % 2 === 0 ? 0xffd43b : 0x34d399, alpha: 0.98 })
          g.position.set(cx, cy)
          particles.addChild(g)
          pushBurstParticle({
            gfx: g,
            vx: Math.cos(angle) * spd,
            vy: Math.sin(angle) * spd - 44,
            life: 0,
            maxLife: 0.44 + (i % 3) * 0.08,
            gravity: 250,
            rotSpeed: (i % 2 === 0 ? 1 : -1) * (10 + (i % 3) * 3),
          })
        }
      }
    }

    const triggerMascotReaction = (state: 'attack' | MascotMood, durationMs = 650) => {
      if (state === 'attack') {
        triggerMascotAttackUi(false, undefined, durationMs)
      } else {
        pushMascotMood(state, durationMs)
      }
    }

    /**
     * Bespoke PixiJS Heroine-to-Reel Synergy Attack VFX sweeping from the right-wing
     * Live2D heroine anchor onto active cascade and feature cells on `particles`.
     */
    const spawnHeroineSynergyAttack = (
      kind: 'jade-fan-sweep' | 'prism-laser-cascade' | 'obsidian-crystal-shockwave',
      targetCells: Array<[number, number]>,
      heights: number[],
    ) => {
      if (targetCells.length === 0) return
      const isReduced = reducedMotionRef.current
      const pScale = perfProfileRef.current.particleScale * (isReduced ? 0.4 : 1)
      const originX = frameX + frameW + 18
      const originY = frameY + frameH * 0.42

      const deduped: Array<[number, number]> = []
      const seen = new Set<string>()
      const maxTargets = isReduced ? 4 : 8
      for (const [rawCol, rawRow] of targetCells) {
        const col = Math.max(0, Math.min(template.reels - 1, rawCol))
        const maxRow = Math.max(0, (heights[col] ?? template.rows) - 1)
        const row = Math.max(0, Math.min(maxRow, rawRow))
        const key = `${col}:${row}`
        if (seen.has(key)) continue
        seen.add(key)
        deduped.push([col, row])
        if (deduped.length >= maxTargets) break
      }
      if (deduped.length === 0) return

      const avgCol = deduped.reduce((sum, [c]) => sum + c, 0) / deduped.length
      const avgRow = deduped.reduce((sum, [, r]) => sum + r, 0) / deduped.length
      aimMascotAtCellRef.current(avgCol, avgRow, heights[Math.round(avgCol)] ?? template.rows, 860)

      const flarePrimary =
        kind === 'jade-fan-sweep'
          ? 0x34d399
          : kind === 'prism-laser-cascade'
            ? 0x38bdf8
            : 0xf97316
      const flareSecondary =
        kind === 'jade-fan-sweep'
          ? 0xffd43b
          : kind === 'prism-laser-cascade'
            ? 0xe879f9
            : 0xfbbf24

      // Heroine anchor energy release flare
      const originFlare = new Graphics()
      originFlare.circle(0, 0, 18)
      originFlare.fill({ color: flarePrimary, alpha: 0.34 })
      originFlare.circle(0, 0, 11)
      originFlare.stroke({ color: flareSecondary, width: 2.6, alpha: 0.95 })
      originFlare.position.set(originX, originY)
      particles.addChild(originFlare)
      pushBurstParticle({
        gfx: originFlare,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 0.34,
        gravity: 0,
        isRing: true,
      })

      if (kind === 'jade-fan-sweep') {
        // 5 curved emerald & 24K gold silk fan energy ribbons sweeping from heroine anchor to targets
        const ribbonCount = 5
        for (let r = 0; r < ribbonCount; r += 1) {
          const [col, row] = deduped[r % deduped.length]
          const { cx, cy } = getCellCenter(col, row, heights)
          const fanOffset = (r - 2) * 34
          const ctrlX = (originX + cx) * 0.5 + (r - 2) * 14
          const ctrlY = (originY + cy) * 0.5 + fanOffset - 26
          const ribbonColor = r % 2 === 0 ? 0x34d399 : 0xffd43b
          const accentColor = r % 2 === 0 ? 0xffd43b : 0x34d399

          const ribbon = new Graphics()
          ribbon.moveTo(originX, originY + (r - 2) * 4)
          ribbon.quadraticCurveTo(ctrlX, ctrlY, cx, cy)
          ribbon.stroke({ color: ribbonColor, width: 10.5, alpha: 0.34, cap: 'round' })
          ribbon.moveTo(originX, originY + (r - 2) * 4)
          ribbon.quadraticCurveTo(ctrlX, ctrlY, cx, cy)
          ribbon.stroke({ color: accentColor, width: 4.2, alpha: 0.88, cap: 'round' })
          ribbon.moveTo(originX, originY + (r - 2) * 4)
          ribbon.quadraticCurveTo(ctrlX, ctrlY, cx, cy)
          ribbon.stroke({ color: 0xfffbeb, width: 1.6, alpha: 0.96, cap: 'round' })
          particles.addChild(ribbon)
          pushBurstParticle({
            gfx: ribbon,
            vx: isReduced ? 0 : -18,
            vy: isReduced ? 0 : (r - 2) * 7,
            life: 0,
            maxLife: 0.44 + r * 0.025,
            gravity: 0,
          })
        }

        // Floating jade-gold lotus petals sweeping along trajectories + emerald-gold impact rings at every target cell
        const petalsPerTarget = isReduced ? 2 : Math.max(3, Math.round(5 * pScale))
        for (let tIdx = 0; tIdx < deduped.length; tIdx += 1) {
          const [col, row] = deduped[tIdx]
          const { cx, cy, dynH } = getCellCenter(col, row, heights)
          const dx = cx - originX
          const dy = cy - originY

          const impactRing = new Graphics()
          const ringR = Math.min(cellW, dynH) * 0.32
          impactRing.circle(0, 0, ringR)
          impactRing.stroke({ color: 0xffd43b, width: 3.6, alpha: 0.98 })
          impactRing.circle(0, 0, ringR * 0.64)
          impactRing.stroke({ color: 0x34d399, width: 2.4, alpha: 0.94 })
          impactRing.position.set(cx, cy)
          particles.addChild(impactRing)
          pushBurstParticle({
            gfx: impactRing,
            vx: 0,
            vy: 0,
            life: 0,
            maxLife: 0.38,
            gravity: 0,
            isRing: true,
          })

          for (let i = 0; i < petalsPerTarget; i += 1) {
            const u1 = deterministicUnit(col * 31 + row * 19 + tIdx * 13 + i * 7 + 3)
            const u2 = deterministicUnit(col * 17 + row * 29 + tIdx * 11 + i * 23 + 9)
            const tPos = 0.25 + u1 * 0.65
            const px = originX + dx * tPos + (u2 - 0.5) * 26
            const py = originY + dy * tPos - Math.sin(tPos * Math.PI) * 28 + (u1 - 0.5) * 18
            const petal = new Graphics()
            const pw = 5.2 + (i % 3) * 1.4
            const ph = 2.8 + (i % 2) * 1.1
            petal.poly([0, -ph, pw, 0, 0, ph, -pw * 0.72, 0])
            petal.fill({ color: i % 3 === 0 ? 0xffd43b : i % 2 === 0 ? 0x34d399 : 0xfffbeb, alpha: 0.96 })
            petal.stroke({ color: 0xfffbeb, width: 0.7, alpha: 0.85 })
            petal.position.set(px, py)
            petal.rotation = Math.atan2(dy, dx) + (u2 - 0.5) * 0.9
            particles.addChild(petal)
            pushBurstParticle({
              gfx: petal,
              vx: dx * (0.42 + u1 * 0.35),
              vy: dy * (0.42 + u1 * 0.35) - 24 + (u2 - 0.5) * 32,
              life: 0,
              maxLife: 0.44 + u2 * 0.16,
              gravity: 85,
              rotSpeed: (i % 2 === 0 ? 1 : -1) * (5.5 + u1 * 5),
            })
          }
        }
        return
      }

      if (kind === 'prism-laser-cascade') {
        // Multi-spectral neon cyan, magenta & gold prismatic laser beams + holographic star sparks + diamond pulse rings
        const sparksPerTarget = isReduced ? 2 : Math.max(4, Math.round(7 * pScale))
        for (let tIdx = 0; tIdx < deduped.length; tIdx += 1) {
          const [col, row] = deduped[tIdx]
          const { cx, cy, dynH } = getCellCenter(col, row, heights)
          const dx = cx - originX
          const dy = cy - originY
          const dist = Math.max(1, Math.hypot(dx, dy))
          const nx = -dy / dist
          const ny = dx / dist

          // Chromatic split prismatic laser beam
          const beam = new Graphics()
          beam.moveTo(originX, originY)
          beam.lineTo(cx, cy)
          beam.stroke({ color: 0x38bdf8, width: 9.5, alpha: 0.28, cap: 'round' })
          beam.moveTo(originX + nx * 2.4, originY + ny * 2.4)
          beam.lineTo(cx + nx * 2.4, cy + ny * 2.4)
          beam.stroke({ color: 0x38bdf8, width: 3.1, alpha: 0.92, cap: 'round' })
          beam.moveTo(originX - nx * 2.4, originY - ny * 2.4)
          beam.lineTo(cx - nx * 2.4, cy - ny * 2.4)
          beam.stroke({ color: 0xe879f9, width: 3.1, alpha: 0.92, cap: 'round' })
          beam.moveTo(originX, originY)
          beam.lineTo(cx, cy)
          beam.stroke({ color: 0xfef08a, width: 1.9, alpha: 0.98, cap: 'round' })
          particles.addChild(beam)
          pushBurstParticle({
            gfx: beam,
            vx: 0,
            vy: 0,
            life: 0,
            maxLife: 0.36 + (tIdx % 3) * 0.04,
            gravity: 0,
          })

          // Diamond pulse ring at target cell
          const diamond = new Graphics()
          const dR = Math.min(cellW, dynH) * 0.36
          diamond.poly([0, -dR, dR, 0, 0, dR, -dR, 0])
          diamond.stroke({ color: 0x38bdf8, width: 3.4, alpha: 0.98 })
          diamond.poly([0, -dR * 0.62, dR * 0.62, 0, 0, dR * 0.62, -dR * 0.62, 0])
          diamond.stroke({ color: 0xe879f9, width: 2.2, alpha: 0.94 })
          diamond.circle(0, 0, dR * 0.22)
          diamond.fill({ color: 0xfef08a, alpha: 0.85 })
          diamond.position.set(cx, cy)
          particles.addChild(diamond)
          pushBurstParticle({
            gfx: diamond,
            vx: 0,
            vy: 0,
            life: 0,
            maxLife: 0.38,
            gravity: 0,
            isRing: true,
          })

          // Holographic 4-point star refraction sparks
          for (let i = 0; i < sparksPerTarget; i += 1) {
            const u1 = deterministicUnit(col * 37 + row * 13 + tIdx * 17 + i * 11 + 5)
            const u2 = deterministicUnit(col * 19 + row * 23 + tIdx * 7 + i * 29 + 1)
            const angle = (Math.PI * 2 * i) / sparksPerTarget + (u1 - 0.5) * 0.35
            const spd = 82 + u2 * 124
            const star = new Graphics()
            const sr = 3.4 + (i % 3) * 1.4
            star.poly([
              0, -sr,
              sr * 0.32, -sr * 0.32,
              sr, 0,
              sr * 0.32, sr * 0.32,
              0, sr,
              -sr * 0.32, sr * 0.32,
              -sr, 0,
              -sr * 0.32, -sr * 0.32,
            ])
            const starColor = i % 3 === 0 ? 0x38bdf8 : i % 3 === 1 ? 0xe879f9 : 0xfef08a
            star.fill({ color: starColor, alpha: 0.98 })
            star.stroke({ color: 0xffffff, width: 0.7, alpha: 0.85 })
            star.position.set(cx, cy)
            particles.addChild(star)
            pushBurstParticle({
              gfx: star,
              vx: Math.cos(angle) * spd,
              vy: Math.sin(angle) * spd - 26,
              life: 0,
              maxLife: 0.38 + u1 * 0.16,
              gravity: 130,
              rotSpeed: (i % 2 === 0 ? 1 : -1) * (8 + u2 * 8),
            })
          }
        }
        return
      }

      // 'obsidian-crystal-shockwave': molten-orange, amber & dark obsidian crystal lances + volcanic shockwaves + ember sparks
      const embersPerTarget = isReduced ? 2 : Math.max(4, Math.round(7 * pScale))
      for (let tIdx = 0; tIdx < deduped.length; tIdx += 1) {
        const [col, row] = deduped[tIdx]
        const { cx, cy, dynH } = getCellCenter(col, row, heights)
        const dx = cx - originX
        const dy = cy - originY
        const angle = Math.atan2(dy, dx)

        // Molten crystal lance trajectory trail
        const trail = new Graphics()
        trail.moveTo(originX, originY)
        trail.lineTo(cx, cy)
        trail.stroke({ color: 0xf97316, width: 10, alpha: 0.32, cap: 'round' })
        trail.moveTo(originX, originY)
        trail.lineTo(cx, cy)
        trail.stroke({ color: 0xfbbf24, width: 3.2, alpha: 0.92, cap: 'round' })
        particles.addChild(trail)
        pushBurstParticle({
          gfx: trail,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 0.38 + (tIdx % 3) * 0.04,
          gravity: 0,
        })

        // Flying dark obsidian crystal lance edged in molten amber
        const lance = new Graphics()
        lance.poly([14, 0, -4, -5.2, -14, 0, -4, 5.2])
        lance.fill({ color: 0x1c1917, alpha: 0.98 })
        lance.stroke({ color: 0xfbbf24, width: 1.8, alpha: 0.98 })
        lance.position.set(originX + dx * 0.35, originY + dy * 0.35)
        lance.rotation = angle
        particles.addChild(lance)
        pushBurstParticle({
          gfx: lance,
          vx: dx * 1.45,
          vy: dy * 1.45,
          life: 0,
          maxLife: 0.34,
          gravity: 0,
        })

        // Expanding volcanic shockwave ring at target cell
        const shockwave = new Graphics()
        const sR = Math.min(cellW, dynH) * 0.38
        shockwave.circle(0, 0, sR)
        shockwave.fill({ color: 0x1c1917, alpha: 0.28 })
        shockwave.stroke({ color: 0xf97316, width: 4.4, alpha: 0.98 })
        shockwave.circle(0, 0, sR * 0.64)
        shockwave.stroke({ color: 0xfbbf24, width: 2.6, alpha: 0.96 })
        shockwave.position.set(cx, cy)
        particles.addChild(shockwave)
        pushBurstParticle({
          gfx: shockwave,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 0.42,
          gravity: 0,
          isRing: true,
        })

        // Volcanic ember & obsidian shard sparks
        for (let i = 0; i < embersPerTarget; i += 1) {
          const u1 = deterministicUnit(col * 41 + row * 17 + tIdx * 19 + i * 13 + 7)
          const u2 = deterministicUnit(col * 23 + row * 31 + tIdx * 11 + i * 7 + 2)
          const eAngle = (Math.PI * 2 * i) / embersPerTarget + (u1 - 0.5) * 0.4
          const spd = 95 + u2 * 140
          const ember = new Graphics()
          const ew = 3.2 + (i % 3) * 1.5
          const eh = 2.4 + (i % 2) * 1.2
          if (i % 3 === 0) {
            ember.poly([-ew, -eh * 0.6, ew * 0.8, -eh, ew, eh * 0.7, -ew * 0.5, eh])
            ember.fill({ color: 0x27272a, alpha: 0.98 })
            ember.stroke({ color: 0xf97316, width: 1.1, alpha: 0.95 })
          } else {
            ember.circle(0, 0, 2.2 + (i % 3) * 0.9)
            ember.fill({ color: i % 2 === 0 ? 0xf97316 : 0xfbbf24, alpha: 0.98 })
          }
          ember.position.set(cx, cy)
          particles.addChild(ember)
          pushBurstParticle({
            gfx: ember,
            vx: Math.cos(eAngle) * spd,
            vy: Math.sin(eAngle) * spd - 52,
            life: 0,
            maxLife: 0.44 + u1 * 0.18,
            gravity: 310,
            rotSpeed: (i % 2 === 0 ? 1 : -1) * (9 + u2 * 7),
          })
        }
      }
    }

    // Part 2: Floating `+{payout} GC` payline showcase pill directly over the center cell of the active payline
    const updateLinePayoutPill = (
      win: SlotEvaluation['wins'][number] | null,
      heights: number[],
      localAge: number,
      multBoost: number,
    ) => {
      if (!win || win.cells.length === 0 || win.amount <= 0) {
        linePayoutPillContainer.visible = false
        return
      }
      const payoutGc = win.amount * Math.max(1, multBoost)
      const midCell = win.cells[Math.floor(win.cells.length / 2)]
      const pt = getCellCenter(midCell[0], midCell[1], heights)
      const txtStr = `+${payoutGc >= 100 ? payoutGc.toFixed(0) : payoutGc.toFixed(2)} GC`
      if (linePayoutPillText.text !== txtStr) {
        linePayoutPillText.text = txtStr
      }
      const bw = Math.max(88, Math.ceil(linePayoutPillText.width + 22))
      const bh = 26
      const br = bh / 2

      linePayoutPillBg.clear()
      // Luminous golden ambient halo
      linePayoutPillBg.roundRect(-bw / 2 - 4, -bh / 2 - 4, bw + 8, bh + 8, br + 4)
      linePayoutPillBg.fill({ color: 0xffd43b, alpha: 0.28 })
      // Grounding shadow
      linePayoutPillBg.roundRect(-bw / 2, -bh / 2 + 2, bw, bh, br)
      linePayoutPillBg.fill({ color: 0x050300, alpha: 0.65 })
      // Obsidian gold-rimmed pill body
      linePayoutPillBg.roundRect(-bw / 2, -bh / 2, bw, bh, br)
      linePayoutPillBg.fill({ color: 0x160f04, alpha: 0.96 })
      linePayoutPillBg.stroke({ color: 0xffd43b, width: 2.1, alpha: 0.98 })
      // Specular bevel highlight
      linePayoutPillBg.roundRect(-bw / 2 + 2, -bh / 2 + 1.5, bw - 4, bh * 0.42, br)
      linePayoutPillBg.fill({ color: 0xfff3bf, alpha: 0.25 })

      const popScale = reducedMotionRef.current
        ? 1
        : localAge < 0.22
          ? easeOutBack(localAge / 0.22, 1.9)
          : 1 + 0.03 * Math.sin(localAge * 7.5)
      const fadeOut = localAge > 1.18 ? Math.max(0.25, 1 - (localAge - 1.18) / 0.17) : 1
      const clampedX = Math.max(frameX + bw / 2 + 8, Math.min(frameX + frameW - bw / 2 - 8, pt.cx))
      const clampedY = Math.max(frameY + bh / 2 + 8, Math.min(frameY + frameH - bh / 2 - 8, pt.cy))

      linePayoutPillContainer.visible = true
      linePayoutPillContainer.position.set(clampedX, clampedY)
      linePayoutPillContainer.scale.set(popScale)
      linePayoutPillContainer.alpha = fadeOut
    }

    // Part 3: 3-Scatter Bonus Portal Convergence (golden energy tethers -> grid center -> expanding portal ring + FREE SPINS UNLOCKED stamp)
    const drawBonusPortalConvergence = (
      scatterCells: Array<[number, number]>,
      heights: number[],
      age: number,
      freeSpinsAwarded: number,
    ) => {
      bonusPortalLayer.clear()
      const totalDur = 1.16
      if (age <= 0 || age >= totalDur) {
        bonusPortalStampContainer.visible = false
        return
      }
      const centerX = frameX + frameW / 2
      const centerY = frameY + frameH / 2
      const tetherU = Math.min(1, age / 0.42)
      const portalU = Math.max(0, Math.min(1, (age - 0.18) / 0.72))
      const fadeOut = age > 0.88 ? Math.max(0, 1 - (age - 0.88) / (totalDur - 0.88)) : 1

      // Luminous golden energy tethers shooting from every landed Scatter cell into grid center
      for (let i = 0; i < scatterCells.length; i += 1) {
        const [col, row] = scatterCells[i]
        const pt = getCellCenter(col, row, heights)
        const bend = (i % 2 === 0 ? -1 : 1) * 28
        const midX = (pt.cx + centerX) * 0.5 + (pt.cy < centerY ? bend : -bend)
        const midY = (pt.cy + centerY) * 0.5 - 18
        const curX = (1 - tetherU) * (1 - tetherU) * pt.cx + 2 * (1 - tetherU) * tetherU * midX + tetherU * tetherU * centerX
        const curY = (1 - tetherU) * (1 - tetherU) * pt.cy + 2 * (1 - tetherU) * tetherU * midY + tetherU * tetherU * centerY

        // Scatter source beacon flare
        bonusPortalLayer.circle(pt.cx, pt.cy, 12 + (1 - portalU) * 8)
        bonusPortalLayer.fill({ color: 0xffd43b, alpha: 0.34 * fadeOut })
        bonusPortalLayer.circle(pt.cx, pt.cy, 6)
        bonusPortalLayer.fill({ color: 0xfffef0, alpha: 0.92 * fadeOut })

        // Outer golden plasma tether + razor white core
        bonusPortalLayer.moveTo(pt.cx, pt.cy)
        bonusPortalLayer.quadraticCurveTo(midX, midY, curX, curY)
        bonusPortalLayer.stroke({ color: 0xffb703, width: 8.5, alpha: 0.36 * fadeOut, cap: 'round' })
        bonusPortalLayer.moveTo(pt.cx, pt.cy)
        bonusPortalLayer.quadraticCurveTo(midX, midY, curX, curY)
        bonusPortalLayer.stroke({ color: 0xfffbeb, width: 2.8, alpha: 0.95 * fadeOut, cap: 'round' })

        // Traveling golden head comet along tether
        if (tetherU < 0.98) {
          bonusPortalLayer.circle(curX, curY, 9)
          bonusPortalLayer.fill({ color: 0xffd43b, alpha: 0.55 * fadeOut })
          bonusPortalLayer.circle(curX, curY, 4.5)
          bonusPortalLayer.fill({ color: 0xffffff, alpha: 0.98 * fadeOut })
        }
      }

      // Expanding Bonus Trigger Portal Ring Flash at center of reel grid
      if (portalU > 0) {
        const ringMaxR = Math.min(frameW, frameH) * 0.54
        const r1 = 18 + portalU * ringMaxR
        const r2 = 12 + Math.max(0, portalU - 0.14) * ringMaxR * 0.85
        const ringAlpha = (1 - portalU) * 0.95 * fadeOut
        // Center luminous flash core
        const flashEnv = Math.sin(Math.min(1, portalU * 1.45) * Math.PI)
        bonusPortalLayer.circle(centerX, centerY, 26 + flashEnv * 38)
        bonusPortalLayer.fill({ color: 0xfff3bf, alpha: 0.38 * flashEnv * fadeOut })
        bonusPortalLayer.circle(centerX, centerY, r1)
        bonusPortalLayer.stroke({ color: 0xffd43b, width: 6.5 * (1 - portalU) + 1.4, alpha: ringAlpha })
        if (r2 > 12) {
          bonusPortalLayer.circle(centerX, centerY, r2)
          bonusPortalLayer.stroke({ color: 0xffffff, width: 3.2 * (1 - portalU) + 0.8, alpha: ringAlpha * 0.92 })
        }

        // Bold Golden `FREE SPINS UNLOCKED` Stamp bursting cleanly in center
        const stampSub =
          freeSpinsAwarded > 0
            ? `+${freeSpinsAwarded} FREE SPINS AWARDED`
            : 'BONUS FEATURE UNLOCKED'
        if (bonusPortalStampSub.text !== stampSub) {
          bonusPortalStampSub.text = stampSub
        }
        const sw = Math.max(248, Math.ceil(Math.max(bonusPortalStampTitle.width, bonusPortalStampSub.width) + 46))
        const sh = 56
        bonusPortalStampBg.clear()
        bonusPortalStampBg.roundRect(-sw / 2 - 6, -sh / 2 - 6, sw + 12, sh + 12, 22)
        bonusPortalStampBg.fill({ color: 0xffd43b, alpha: 0.32 })
        bonusPortalStampBg.roundRect(-sw / 2, -sh / 2, sw, sh, 18)
        bonusPortalStampBg.fill({ color: 0x1b0e02, alpha: 0.95 })
        bonusPortalStampBg.stroke({ color: 0xffd43b, width: 3.0, alpha: 0.98 })
        bonusPortalStampBg.roundRect(-sw / 2 + 3, -sh / 2 + 3, sw - 6, sh - 6, 15)
        bonusPortalStampBg.stroke({ color: 0xfff9db, width: 1.1, alpha: 0.72 })

        const stampScale = reducedMotionRef.current
          ? 1
          : portalU < 0.28
            ? easeOutBack(portalU / 0.28, 2.0)
            : 1 + 0.035 * Math.sin(age * 11)
        bonusPortalStampContainer.visible = true
        bonusPortalStampContainer.position.set(centerX, centerY)
        bonusPortalStampContainer.scale.set(stampScale)
        bonusPortalStampContainer.alpha = fadeOut
      } else {
        bonusPortalStampContainer.visible = false
      }
    }

    const spawnDuelImpactSparks = (col: number, heights: number[]) => {
      const pt = getCellCenter(col, Math.floor((heights[col] ?? template.rows) / 2), heights)
      const isIronFist = template.id === 'iron-fist'

      // Expanding concussive shockwave ring across the duel column
      const ring = new Graphics()
      ring.circle(0, 0, Math.max(22, cellW * 0.36))
      ring.stroke({ color: isIronFist ? 0xff4d2e : 0xf6a141, width: 4.2, alpha: 0.96 })
      ring.circle(0, 0, Math.max(14, cellW * 0.22))
      ring.stroke({ color: 0xfff3bf, width: 2.2, alpha: 0.96 })
      ring.position.set(pt.cx, pt.cy)
      particles.addChild(ring)
      pushBurstParticle({
        gfx: ring,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 0.34,
        gravity: 0,
        isRing: true,
      })

      // Flying brass casings / KO ember sparks erupting from the rattling column
      for (let i = 0; i < 16; i += 1) {
        const u1 = deterministicUnit(col * 29 + i * 13 + 3)
        const u2 = deterministicUnit(col * 19 + i * 23 + 11)
        const angle = (Math.PI * 2 * i) / 16 + (u1 - 0.5) * 0.28
        const spd = 115 + u2 * 165
        const g = new Graphics()
        if (i % 3 === 0) {
          // Glinting brass shell / fiery ember sliver
          g.roundRect(-4, -1.8, 8, 3.6, 1.5)
          g.fill({ color: isIronFist ? 0xff6b35 : 0xffd43b, alpha: 0.98 })
          g.stroke({ color: 0xfffbeb, width: 0.8, alpha: 0.9 })
        } else {
          g.circle(0, 0, 2.2 + (i % 3) * 0.9)
          g.fill({ color: i % 2 === 0 ? 0xfef08a : isIronFist ? 0xff4d2e : 0xf97316, alpha: 0.96 })
        }
        g.position.set(pt.cx + (u1 - 0.5) * cellW * 0.45, pt.cy + (u2 - 0.5) * frameH * 0.28)
        particles.addChild(g)
        pushBurstParticle({
          gfx: g,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd - 64,
          life: 0,
          maxLife: 0.46 + u1 * 0.26,
          gravity: 380,
          rotSpeed: (i % 2 === 0 ? 1 : -1) * (10 + u2 * 10),
        })
      }
    }

    const spawnGoldenBurst = (cells: Array<[number, number]>, heights: number[]) => {
      const seen = new Set<string>()
      for (const [col, row] of cells) {
        const key = `${col}:${row}`
        if (seen.has(key)) continue
        seen.add(key)
        const { cx, cy } = getCellCenter(col, row, heights)
        spawnRadialSparks(cx, cy, 8, atm.rim, atm.glow)
      }
    }

    const spawnWingedOrb = (
      cx: number,
      cy: number,
      orbValue: number,
      colorNum: number,
      delay: number,
      duration: number,
      orbIdx = 0,
    ) => {
      const aimSummitTower =
        template.signatureMechanic === 'orb-accumulator' && cinemaModeRef.current && width >= 768
      const targetX = aimSummitTower ? width * 0.10 : frameX + frameW / 2
      const targetY = aimSummitTower ? height * 0.50 : Math.min(height - 15, frameY + frameH + 17)
      const orbContainer = new Container()
      const orbGfx = new Graphics()

      orbGfx.poly([-14, -2, -29, -12, -24, 2, -28, 8, -14, 5])
      orbGfx.fill({ color: 0xfff3b0, alpha: 0.85 })
      orbGfx.poly([14, -2, 29, -12, 24, 2, 28, 8, 14, 5])
      orbGfx.fill({ color: 0xfff3b0, alpha: 0.85 })

      orbGfx.circle(0, 0, 24)
      orbGfx.fill({ color: colorNum, alpha: 0.28 })
      orbGfx.circle(0, 0, 17)
      orbGfx.fill({ color: colorNum, alpha: 0.96 })
      orbGfx.stroke({ color: 0xfff7cc, width: 2.3, alpha: 0.98 })
      orbGfx.ellipse(-3, -6, 7, 3.5)
      orbGfx.fill({ color: 0xffffff, alpha: 0.55 })

      const orbLabel = new Text({
        text: `${orbValue}×`,
        style: new TextStyle({
          fontFamily: '"Arial Black", Arial, sans-serif',
          fontSize: orbValue >= 100 ? 10.5 : 12,
          fontWeight: '900',
          fill: 0xffffff,
          stroke: { color: 0x1e0b00, width: 3 },
          align: 'center',
        }),
      })
      orbLabel.anchor.set(0.5)
      orbContainer.addChild(orbGfx, orbLabel)
      orbContainer.position.set(cx, cy)
      multiplierOrbsLayer.addChild(orbContainer)

      const bowDir = cx < targetX ? -1 : 1
      const p1x = aimSummitTower
        ? Math.max(32, Math.min(width - 32, (cx + targetX) * 0.5 - 24 + (orbIdx % 3 - 1) * 28))
        : Math.max(28, Math.min(width - 28, (cx + targetX) * 0.5 + bowDir * 86))
      const p1y = aimSummitTower
        ? Math.max(24, Math.min(cy, targetY) - 104 - (orbIdx % 3) * 18)
        : Math.max(24, Math.min(cy, targetY) - 64)

      flyingOrbs.push({
        container: orbContainer,
        p0x: cx,
        p0y: cy,
        p1x,
        p1y,
        p2x: targetX,
        p2y: targetY,
        delay,
        duration,
        age: 0,
        trailTimer: 0,
        value: orbValue,
        toSummitTower: aimSummitTower,
      })
    }

    const spawnMultiplierOrbsForGrid = (
      grid: string[][],
      heights: number[],
      result: SlotEvaluation,
      stepIndex: number,
      speed: SlotSpinSpeed,
    ): boolean => {
      if (stepIndex === 0 && result.multiplierOrbs && result.multiplierOrbs.length > 0) {
        let hasMassiveOrb = false
        const staggerStep = speed === 'turbo' ? 0.11 : 0.22
        result.multiplierOrbs.forEach((orb, idx) => {
          const { cx, cy } = getCellCenter(orb.col, orb.row, heights)
          const colorNum = parseHexToNum(orb.color, 0xfbbf24)
          if (orb.value >= 25) hasMassiveOrb = true
          spawnWingedOrb(
            cx,
            cy,
            orb.value,
            colorNum,
            idx * staggerStep,
            speed === 'turbo' ? 0.42 : 0.66,
            idx,
          )
          // Electrified sky-impact spark pop on each Zeus orb cell
          spawnRadialSparks(cx, cy, 10, 0xfbcd5b, 0xa855f7)
        })
        playSound('slotOrbFly', { step: 0 })
        if (hasMassiveOrb) {
          playSound('slotThunder')
          triggerCameraImpact(6.4, 0.30, 0.18, 0.98, 0.065)
        } else {
          triggerCameraImpact(4.4, 0.22, 0.15, 0.99, 0.065)
        }
        return true
      }

      // Physical flying multiplier projectiles for Jumping Prism Wilds (prism-pop), xBombs (obsidian-shatter), and winning Duel Wilds
      if (stepIndex === 0) {
        let extraLaunched = 0
        const stagger = speed === 'turbo' ? 0.08 : 0.14
        if (result.jumpingWilds && result.jumpingWilds.length > 0 && result.totalPayout > 0) {
          const prismTargets: Array<[number, number]> = []
          for (const jw of result.jumpingWilds) {
            if (jw.multiplier < 2 && jw.hops === 0) continue
            const { cx, cy } = getCellCenter(jw.col, jw.row, heights)
            spawnWingedOrb(cx, cy, jw.multiplier, 0x38bdf8, extraLaunched * stagger, speed === 'turbo' ? 0.38 : 0.58, extraLaunched)
            spawnRadialSparks(cx, cy, 8, 0x38bdf8, 0xe879f9)
            prismTargets.push([jw.col, jw.row])
            extraLaunched += 1
          }
          if (template.id === 'prism-pop' && prismTargets.length > 0) {
            spawnHeroineSynergyAttack('prism-laser-cascade', prismTargets, heights)
            triggerMascotReaction('attack', 660)
          }
        }
        if (result.xbombDetonations && result.xbombDetonations.length > 0) {
          const xbombTargets: Array<[number, number]> = []
          for (const det of result.xbombDetonations) {
            const { cx, cy } = getCellCenter(det.col, det.row, heights)
            spawnWingedOrb(cx, cy, det.multAfter, 0xf97316, extraLaunched * stagger, speed === 'turbo' ? 0.38 : 0.58, extraLaunched)
            spawnRadialSparks(cx, cy, 10, 0xf97316, 0xfbbf24)
            xbombTargets.push([det.col, det.row])
            extraLaunched += 1
          }
          if (template.id === 'obsidian-shatter' && xbombTargets.length > 0) {
            spawnHeroineSynergyAttack('obsidian-crystal-shockwave', xbombTargets, heights)
            triggerMascotReaction('attack', 680)
          }
        }
        if (result.goldWildFlips && result.goldWildFlips.length > 0 && result.lanternTrail) {
          const firstFlip = result.goldWildFlips[0]
          const { cx, cy } = getCellCenter(firstFlip.col, firstFlip.row, heights)
          spawnWingedOrb(
            cx,
            cy,
            result.lanternTrail.currentMultiplier,
            0x34d399,
            extraLaunched * stagger,
            speed === 'turbo' || speed === 'super-turbo' ? 0.34 : 0.56,
            extraLaunched,
          )
          spawnRadialSparks(cx, cy, 10, 0xffd43b, 0x34d399)
          extraLaunched += 1
          if (template.id === 'jade-qipao-ways') {
            const flipTargets = result.goldWildFlips.map((f) => [f.col, f.row] as [number, number])
            spawnHeroineSynergyAttack('jade-fan-sweep', flipTargets, heights)
            triggerMascotReaction('attack', 660)
          }
        }
        if (result.duelMultipliers && result.duelMultipliers.length > 0 && result.totalPayout > 0) {
          for (const dm of result.duelMultipliers) {
            const { cx, cy } = getCellCenter(dm.column, Math.floor((heights[dm.column] ?? template.rows) / 2), heights)
            spawnWingedOrb(cx, cy, dm.value, 0xfbbf24, extraLaunched * stagger, speed === 'turbo' ? 0.38 : 0.58, extraLaunched)
            extraLaunched += 1
          }
        }
        if (extraLaunched > 0) {
          playSound('slotOrbFly', { step: extraLaunched })
          triggerCameraImpact(4.2, 0.22, 0.12, 0.98, 0.04)
          return true
        }
      }

      const multSymbols = new Set(template.symbols.filter((s) => s.kind === 'multiplier').map((s) => s.id))
      if (multSymbols.size === 0) return false

      let spawned = 0
      for (let col = 0; col < template.reels; col += 1) {
        const activeH = Math.min(heights[col] ?? template.rows, grid[col]?.length ?? template.rows)
        for (let row = 0; row < activeH; row += 1) {
          if (!multSymbols.has(grid[col]?.[row] ?? '')) continue
          const { cx, cy } = getCellCenter(col, row, heights)
          const seed = Math.abs(result.fairness.nonce + col * 17 + row * 31 + stepIndex * 11)
          const poolOffset = result.effectiveMultiplier >= 10 ? 2 : result.effectiveMultiplier >= 4 ? 1 : 0
          const valIdx = Math.min(
            MULTIPLIER_ORB_VALUES.length - 1,
            poolOffset + (seed % (MULTIPLIER_ORB_VALUES.length - poolOffset)),
          )
          const orbValue = MULTIPLIER_ORB_VALUES[valIdx]
          spawnWingedOrb(
            cx,
            cy,
            orbValue,
            0xff7a00,
            spawned * (speed === 'turbo' ? 0.05 : 0.085),
            speed === 'turbo' ? 0.36 : 0.56,
            spawned,
          )
          spawned += 1
        }
      }
      if (spawned > 0) {
        playSound('slotOrbFly', { step: stepIndex })
      }
      return spawned > 0
    }

    /** Clip a 45-degree diagonal strip c0 <= (x - left) + (y - top) <= c1 strictly inside [left, left+w] x [top, top+h]. */
    const drawClippedDiagonalGleam = (
      g: Graphics,
      left: number,
      top: number,
      w: number,
      h: number,
      c0: number,
      c1: number,
      color: number,
      alpha: number,
    ) => {
      if (alpha <= 0.005 || w <= 2 || h <= 2 || c1 <= c0) return
      let poly: Array<[number, number]> = [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ]
      const clipHalfPlane = (pts: Array<[number, number]>, evalFn: (px: number, py: number) => number) => {
        const out: Array<[number, number]> = []
        const len = pts.length
        for (let i = 0; i < len; i += 1) {
          const a = pts[i]
          const b = pts[(i + 1) % len]
          const fa = evalFn(a[0], a[1])
          const fb = evalFn(b[0], b[1])
          const aIn = fa >= 0
          const bIn = fb >= 0
          if (aIn) out.push(a)
          if (aIn !== bIn) {
            const denom = fa - fb
            const t = Math.abs(denom) > 1e-6 ? fa / denom : 0
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
          }
        }
        return out
      }
      poly = clipHalfPlane(poly, (px, py) => px + py - c0)
      if (poly.length < 3) return
      poly = clipHalfPlane(poly, (px, py) => c1 - (px + py))
      if (poly.length < 3) return
      const flat: number[] = []
      for (let i = 0; i < poly.length; i += 1) {
        flat.push(left + poly[i][0], top + poly[i][1])
      }
      g.poly(flat)
      g.fill({ color, alpha: Math.min(0.28, alpha) })
    }

    /** Animated glowing Bezier payline ribbons with traveling neon energy comets, clipped cell specular glint & 45ms lock rim pulse. */
    const drawWinLinePulses = (
      result: SlotEvaluation | null,
      heights: number[],
      pulseTime: number,
      activeCellsOverride?: Array<[number, number]>,
      focusedWinIndex?: number | null,
    ) => {
      winLineOverlay.clear()
      if (!result) return

      const pulse = 0.5 + 0.5 * Math.sin(pulseTime * 6.5)
      const lockRimStrength = winLockRimTimer > 0 ? Math.min(1, winLockRimTimer / 0.045) : 0
      const winsToDraw = result.wins.slice(0, 6)
      const hasFocus =
        typeof focusedWinIndex === 'number' &&
        focusedWinIndex >= 0 &&
        focusedWinIndex < winsToDraw.length &&
        winsToDraw.length > 1
      const ribbonColors = [0xffd43b, 0x65e7ff, 0xff7ad9, 0x65e0b0, 0xff922b, 0xc084fc]

      winsToDraw.forEach((win, winIdx) => {
        const isFocused = !hasFocus || winIdx === focusedWinIndex
        const alphaScale = isFocused ? 1 : 0.24
        const byCol = new Map<number, Array<{ cx: number; cy: number }>>()
        for (const [col, row] of win.cells) {
          const pt = getCellCenter(col, row, heights)
          const bucket = byCol.get(col) ?? []
          bucket.push({ cx: pt.cx, cy: pt.cy })
          byCol.set(col, bucket)
        }
        const orderedCols = Array.from(byCol.keys()).sort((a, b) => a - b)
        let anchors: Array<{ cx: number; cy: number }> = []
        if (orderedCols.length >= 2) {
          anchors = orderedCols.map((col) => {
            const pts = byCol.get(col)!
            const avgY = pts.reduce((sum, p) => sum + p.cy, 0) / pts.length
            return { cx: pts[0].cx, cy: avgY }
          })
        } else if (orderedCols.length === 1 && win.cells.length >= 2) {
          anchors = [...win.cells]
            .sort((a, b) => a[1] - b[1])
            .map(([col, row]) => {
              const pt = getCellCenter(col, row, heights)
              return { cx: pt.cx, cy: pt.cy }
            })
        }

        if (anchors.length >= 2) {
          const isGoldWays = template.signatureMechanic === 'gold-plated-ways'
          const isClusterMech =
            template.signatureMechanic === 'cluster-jumping-wilds' || template.mechanicFamily === 'tumble'
          const ribbonColor = isGoldWays
            ? (winIdx % 2 === 0 ? 0xffd43b : 0x34d399)
            : ribbonColors[winIdx % ribbonColors.length]

          // For 7x7 Prism Pop clusters & tumble clusters: draw crackling glowing Bezier plasma web connecting adjacent winning cells!
          if (isClusterMech && win.cells.length >= 4) {
            const uniquePts = new Map<string, { col: number; row: number; cx: number; cy: number }>()
            for (const [c, r] of win.cells) {
              const key = `${c}:${r}`
              if (!uniquePts.has(key)) {
                const pt = getCellCenter(c, r, heights)
                uniquePts.set(key, { col: c, row: r, cx: pt.cx, cy: pt.cy })
              }
            }
            const drawnEdges = new Set<string>()
            for (const pt of uniquePts.values()) {
              for (const [dc, dr] of [[1, 0], [0, 1]] as const) {
                const neighbor = uniquePts.get(`${pt.col + dc}:${pt.row + dr}`)
                if (!neighbor) continue
                const edgeKey = `${pt.col}:${pt.row}->${neighbor.col}:${neighbor.row}`
                if (drawnEdges.has(edgeKey)) continue
                drawnEdges.add(edgeKey)
                const bend = Math.sin(pulseTime * 11 + pt.col * 2.1 + pt.row * 1.7) * 6.5
                const mx = (pt.cx + neighbor.cx) * 0.5 + (dr === 1 ? bend : 0)
                const my = (pt.cy + neighbor.cy) * 0.5 + (dc === 1 ? bend : 0)
                winLineOverlay.moveTo(pt.cx, pt.cy)
                winLineOverlay.quadraticCurveTo(mx, my, neighbor.cx, neighbor.cy)
                winLineOverlay.stroke({
                  color: ribbonColor,
                  width: 6.8 + pulse * 2.4,
                  alpha: (0.28 + pulse * 0.16) * alphaScale,
                  cap: 'round',
                })
                winLineOverlay.moveTo(pt.cx, pt.cy)
                winLineOverlay.quadraticCurveTo(mx, my, neighbor.cx, neighbor.cy)
                winLineOverlay.stroke({
                  color: 0xfffef0,
                  width: 1.9,
                  alpha: (0.86 + pulse * 0.12) * alphaScale,
                  cap: 'round',
                })
              }
            }
          }

          // For 2,000-Ways gold-plated-ways & Megaways multi-row columns: draw branching Bezier plasma arcs to every winning cell in each column!
          if (orderedCols.length >= 2) {
            for (let cIdx = 0; cIdx < orderedCols.length - 1; cIdx += 1) {
              const fromPts = byCol.get(orderedCols[cIdx]) ?? []
              const toPts = byCol.get(orderedCols[cIdx + 1]) ?? []
              if (fromPts.length > 1 || toPts.length > 1) {
                for (let a = 0; a < Math.min(3, fromPts.length); a += 1) {
                  for (let b = 0; b < Math.min(3, toPts.length); b += 1) {
                    const pa = fromPts[a]
                    const pb = toPts[b]
                    const midX = (pa.cx + pb.cx) * 0.5
                    const midY = (pa.cy + pb.cy) * 0.5 + ((a - b) * 9)
                    winLineOverlay.moveTo(pa.cx, pa.cy)
                    winLineOverlay.quadraticCurveTo(midX, midY, pb.cx, pb.cy)
                    winLineOverlay.stroke({
                      color: ribbonColor,
                      width: 3.4 + pulse * 1.1,
                      alpha: (0.34 + pulse * 0.16) * alphaScale,
                      cap: 'round',
                    })
                  }
                }
              }
            }
          }

          const strokeBezierRibbon = (strokeWidth: number, color: number, alpha: number) => {
            winLineOverlay.moveTo(anchors[0].cx, anchors[0].cy)
            if (anchors.length === 2) {
              const mx = (anchors[0].cx + anchors[1].cx) / 2
              const my = (anchors[0].cy + anchors[1].cy) / 2 - 8
              winLineOverlay.quadraticCurveTo(mx, my, anchors[1].cx, anchors[1].cy)
            } else {
              for (let i = 1; i < anchors.length - 1; i += 1) {
                const xc = (anchors[i].cx + anchors[i + 1].cx) / 2
                const yc = (anchors[i].cy + anchors[i + 1].cy) / 2
                winLineOverlay.quadraticCurveTo(anchors[i].cx, anchors[i].cy, xc, yc)
              }
              const last = anchors[anchors.length - 1]
              winLineOverlay.lineTo(last.cx, last.cy)
            }
            winLineOverlay.stroke({ color, width: strokeWidth, alpha: alpha * alphaScale, cap: 'round', join: 'round' })
          }

          // Wide soft atmospheric neon halo + glowing ribbon + razor white core
          strokeBezierRibbon(9 + pulse * 3 + lockRimStrength * 3, ribbonColor, 0.16 + pulse * 0.14 + lockRimStrength * 0.22)
          strokeBezierRibbon(4.2 + lockRimStrength * 1.4, ribbonColor, 0.56 + pulse * 0.25)
          strokeBezierRibbon(1.9 + lockRimStrength * 0.8, 0xffffff, 0.85 + pulse * 0.14)

          // Crackling neon plasma arc flicker along focused Bezier payline/ways chain
          if (isFocused && !reducedMotionRef.current) {
            for (let i = 0; i < anchors.length - 1; i += 1) {
              const a = anchors[i]
              const b = anchors[i + 1]
              const subSegs = 4
              winLineOverlay.moveTo(a.cx, a.cy)
              for (let s = 1; s < subSegs; s += 1) {
                const frac = s / subSegs
                const jag =
                  Math.sin(pulseTime * 26 + i * 3.7 + s * 5.3 + winIdx * 1.9) * (3.2 + pulse * 2.2)
                winLineOverlay.lineTo(
                  a.cx + (b.cx - a.cx) * frac,
                  a.cy + (b.cy - a.cy) * frac + jag,
                )
              }
              winLineOverlay.lineTo(b.cx, b.cy)
              winLineOverlay.stroke({
                color: isGoldWays ? 0xfff3bf : ribbonColor,
                width: 1.5,
                alpha: 0.68 * alphaScale,
                cap: 'round',
              })
            }
          }

          // 1-2 bright animated traveling energy comets (luminous white-gold core + 4 tapering trail dots)
          if (!reducedMotionRef.current) {
            const segCount = anchors.length - 1
            const cumLen: number[] = [0]
            let totalLen = 0
            for (let i = 0; i < segCount; i += 1) {
              totalLen += Math.hypot(anchors[i + 1].cx - anchors[i].cx, anchors[i + 1].cy - anchors[i].cy)
              cumLen.push(totalLen)
            }
            if (totalLen > 1) {
              const samplePolyline = (uClamped: number) => {
                const targetDist = Math.max(0, Math.min(1, uClamped)) * totalLen
                let segIdx = segCount - 1
                for (let i = 0; i < segCount; i += 1) {
                  if (targetDist <= cumLen[i + 1] || i === segCount - 1) {
                    segIdx = i
                    break
                  }
                }
                const segStart = cumLen[segIdx]
                const segSpan = Math.max(0.001, cumLen[segIdx + 1] - segStart)
                const segT = (targetDist - segStart) / segSpan
                const a = anchors[segIdx]
                const b = anchors[segIdx + 1]
                return {
                  x: a.cx + (b.cx - a.cx) * segT,
                  y: a.cy + (b.cy - a.cy) * segT,
                }
              }

              const cometCount = isFocused ? 2 : 1
              const cycleSpan = 1.16
              for (let c = 0; c < cometCount; c += 1) {
                const headU = ((pulseTime * 0.84 + c * (cycleSpan * 0.5) + winIdx * 0.21) % cycleSpan + cycleSpan) % cycleSpan
                // 4 tapering trail dots smoothly interpolated behind the comet head along the polyline
                for (let tIdx = 4; tIdx >= 1; tIdx -= 1) {
                  const trailU = headU - tIdx * 0.034
                  if (trailU < 0 || trailU > 1) continue
                  const tp = samplePolyline(trailU)
                  const edgeFade = Math.min(1, trailU / 0.06, (1 - trailU) / 0.06)
                  const trailAlpha = edgeFade * alphaScale
                  const outerR = Math.max(1.4, 5.2 - tIdx * 0.85)
                  const innerR = Math.max(0.9, 2.7 - tIdx * 0.42)
                  winLineOverlay.circle(tp.x, tp.y, outerR)
                  winLineOverlay.fill({ color: ribbonColor, alpha: (0.40 - tIdx * 0.07) * trailAlpha })
                  winLineOverlay.circle(tp.x, tp.y, innerR)
                  winLineOverlay.fill({
                    color: tIdx <= 2 ? 0xfff3bf : 0xffd43b,
                    alpha: (0.86 - tIdx * 0.16) * trailAlpha,
                  })
                }
                // Luminous white-gold comet core
                if (headU <= 1) {
                  const hp = samplePolyline(headU)
                  const edgeFade = Math.min(1, headU / 0.04, (1 - headU) / 0.04)
                  const headAlpha = edgeFade * alphaScale
                  winLineOverlay.circle(hp.x, hp.y, 9.2)
                  winLineOverlay.fill({ color: ribbonColor, alpha: 0.28 * headAlpha })
                  winLineOverlay.circle(hp.x, hp.y, 5.6)
                  winLineOverlay.fill({ color: 0xffd43b, alpha: 0.64 * headAlpha })
                  winLineOverlay.circle(hp.x, hp.y, 3.2)
                  winLineOverlay.fill({ color: 0xfffef0, alpha: 0.98 * headAlpha })
                }
              }
            }
          }
        }
      })

      const highlightCells =
        activeCellsOverride ??
        (hasFocus ? winsToDraw[focusedWinIndex!]?.cells ?? result.winningCells : result.winningCells)
      const seenCells = new Set<string>()
      for (const [col, row] of highlightCells) {
        const key = `${col}:${row}`
        if (seenCells.has(key)) continue
        seenCells.add(key)
        const { dynH } = getCellCenter(col, row, heights)
        const x = frameX + pad + col * (cellW + gap)
        const y = frameY + pad + row * (dynH + gap)

        // Subtle clipped diagonal white-gold specular gleam sweeping inside each winning cell panel (alpha <= 0.28)
        if (!reducedMotionRef.current) {
          const inset = 4
          const gw = cellW - inset * 2
          const gh = dynH - inset * 2
          const span = gw + gh
          const wideBand = Math.min(gw, gh) * 0.34
          const coreBand = Math.min(gw, gh) * 0.12
          const sweepPeriod = 1.45
          const rawCycle = (pulseTime * 0.95 - col * 0.11 - row * 0.07) % sweepPeriod
          const cycle = rawCycle < 0 ? rawCycle + sweepPeriod : rawCycle
          if (cycle < 0.72) {
            const u = cycle / 0.72
            const env = Math.sin(u * Math.PI)
            const centerPos = -wideBand * 0.5 + u * (span + wideBand)
            drawClippedDiagonalGleam(
              winLineOverlay,
              x + inset,
              y + inset,
              gw,
              gh,
              centerPos - wideBand * 0.5,
              centerPos + wideBand * 0.5,
              0xffe885,
              0.14 * env,
            )
            drawClippedDiagonalGleam(
              winLineOverlay,
              x + inset,
              y + inset,
              gw,
              gh,
              centerPos - coreBand * 0.5,
              centerPos + coreBand * 0.5,
              0xfffef0,
              0.24 * env,
            )
          }
        }

        winLineOverlay.roundRect(x - 2, y - 2, cellW + 4, dynH + 4, 11)
        winLineOverlay.stroke({
          color: 0xffd43b,
          width: 2.5 + pulse * 1.4,
          alpha: 0.52 + pulse * 0.44,
        })

        // Crisp 45ms golden rim pulse on initial winning-line lock
        if (lockRimStrength > 0) {
          winLineOverlay.roundRect(x + 2, y + 2, cellW - 4, dynH - 4, 9)
          winLineOverlay.fill({ color: 0xfff3bf, alpha: 0.20 * lockRimStrength })
          winLineOverlay.roundRect(x - 4, y - 4, cellW + 8, dynH + 8, 13)
          winLineOverlay.stroke({
            color: 0xffd43b,
            width: 4.2 * lockRimStrength + 0.8,
            alpha: 0.94 * lockRimStrength,
          })
          winLineOverlay.roundRect(x - 1, y - 1, cellW + 2, dynH + 2, 11)
          winLineOverlay.stroke({
            color: 0xfffef0,
            width: 2.2 * lockRimStrength + 0.4,
            alpha: 0.98 * lockRimStrength,
          })
        }
      }
    }

    const drawLightningBolt = (
      g: Graphics,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      seed: number,
      amplitude: number,
      alpha: number,
      outerColor = 0xffc800,
      coreColor = 0xfffbe0,
    ) => {
      const segments = 9
      const dx = x2 - x1
      const dy = y2 - y1
      const len = Math.max(1, Math.hypot(dx, dy))
      const nx = -dy / len
      const ny = dx / len

      const pts: Array<{ x: number; y: number }> = [{ x: x1, y: y1 }]
      for (let i = 1; i < segments; i += 1) {
        const t = i / segments
        const jitter = Math.sin(seed * 12.9898 + i * 78.233) * amplitude
        pts.push({
          x: x1 + dx * t + nx * jitter,
          y: y1 + dy * t + ny * jitter,
        })
      }
      pts.push({ x: x2, y: y2 })

      g.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y)
      g.stroke({ color: outerColor, width: 5.2, alpha: alpha * 0.42, cap: 'round', join: 'round' })

      g.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y)
      g.stroke({ color: coreColor, width: 1.8, alpha: alpha * 0.96, cap: 'round', join: 'round' })
    }

    const restoreAllReelBrightness = () => {
      for (let col = 0; col < columnBufferCells.length; col += 1) {
        const buf = columnBufferCells[col]
        if (!buf) continue
        buf.container.visible = false
        buf.container.scale.set(1, 1)
        buf.container.alpha = 1
      }
      for (let col = 0; col < columnViews.length; col += 1) {
        const colCells = columnViews[col]
        if (!colCells) continue
        for (let row = 0; row < colCells.length; row += 1) {
          const cell = colCells[row]
          if (cell.art.tint !== 0xffffff) cell.art.tint = 0xffffff
          if (cell.panel.tint !== 0xffffff) cell.panel.tint = 0xffffff
          cell.focusAlpha = 1
          if (cell.container.alpha !== 1) cell.container.alpha = 1
        }
      }
    }

    const spawnTeaseSparks = (col: number, tickSeed: number) => {
      const ax = frameX + pad + col * (cellW + gap)
      const ay = frameY + pad
      const colH = frameH - pad * 2
      for (let i = 0; i < 4; i += 1) {
        const u1 = deterministicUnit(tickSeed * 19 + col * 31 + i * 13)
        const u2 = deterministicUnit(tickSeed * 23 + col * 17 + i * 29)
        const onLeftEdge = i % 2 === 0
        const px = onLeftEdge
          ? ax + (u1 - 0.35) * 10
          : ax + cellW + (u1 - 0.65) * 10
        const py = ay + colH * (0.28 + u2 * 0.72)
        const spark = new Graphics()
        const isCyan = (tickSeed + i) % 2 === 1
        const color = isCyan ? 0x38bdf8 : 0xffd43b
        const core = isCyan ? 0xe0f2fe : 0xfffbeb
        const r = 2.4 + (i % 3) * 0.9
        spark.poly([0, -r * 1.45, r * 0.75, 0, 0, r * 1.45, -r * 0.75, 0])
        spark.fill({ color, alpha: 0.95 })
        spark.circle(0, 0, r * 0.45)
        spark.fill({ color: core, alpha: 0.98 })
        spark.position.set(px, py)
        particles.addChild(spark)
        pushBurstParticle({
          gfx: spark,
          vx: (onLeftEdge ? -1 : 1) * (12 + u1 * 24),
          vy: -(135 + u2 * 95),
          life: 0,
          maxLife: 0.42 + u1 * 0.22,
          gravity: -50,
        })
      }
    }

    const spawnScatterTeaseHitBurst = (col: number, row: number, heights: number[]) => {
      const pt = getCellCenter(col, row, heights)
      // Dual golden + electric cyan expanding celebratory shockwave rings
      for (let idx = 0; idx < 2; idx += 1) {
        const ring = new Graphics()
        const baseR = Math.max(20, cellW * (idx === 0 ? 0.34 : 0.24))
        ring.circle(0, 0, baseR)
        ring.stroke({
          color: idx === 0 ? 0xffd43b : 0x38bdf8,
          width: idx === 0 ? 4.4 : 2.8,
          alpha: 0.96,
        })
        ring.position.set(pt.cx, pt.cy)
        particles.addChild(ring)
        pushBurstParticle({
          gfx: ring,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: idx === 0 ? 0.38 : 0.30,
          gravity: 0,
          isRing: true,
        })
      }
      spawnRadialSparks(pt.cx, pt.cy, 20, 0xffd43b, 0x38bdf8)
    }

    const drawScatterAnticipation = (
      activeAnticipationCols: number[],
      primaryCol: number,
      grid: string[][],
      heights: number[],
      stopped: boolean[],
      elapsed: number,
      scatterIds: Set<string>,
      teaseFlash?: { col: number; age: number; hit: boolean } | null,
    ) => {
      anticipationOverlay.clear()

      const ay = frameY + pad
      const colH = frameH - pad * 2

      // Post-tease celebratory scatter hit flash OR clean near-miss exhale fade
      if (teaseFlash && teaseFlash.col >= 0 && teaseFlash.col < template.reels) {
        const maxAge = teaseFlash.hit ? 0.38 : 0.24
        if (teaseFlash.age < maxAge) {
          const u = teaseFlash.age / maxAge
          const fade = 1 - u
          const fx = frameX + pad + teaseFlash.col * (cellW + gap)
          if (teaseFlash.hit) {
            anticipationOverlay.roundRect(fx - 4, ay - 4, cellW + 8, colH + 8, 14)
            anticipationOverlay.fill({ color: 0xfff3bf, alpha: 0.42 * fade })
            anticipationOverlay.roundRect(fx - 6, ay - 6, cellW + 12, colH + 12, 16)
            anticipationOverlay.stroke({ color: 0x38bdf8, width: 5.5 * fade + 1, alpha: 0.85 * fade })
            anticipationOverlay.roundRect(fx - 2, ay - 2, cellW + 4, colH + 4, 13)
            anticipationOverlay.stroke({ color: 0xffd43b, width: 3.5 * fade + 1, alpha: 0.96 * fade })
          } else {
            anticipationOverlay.roundRect(fx - 2, ay - 2, cellW + 4, colH + 4, 12)
            anticipationOverlay.stroke({ color: 0x94a3b8, width: 2.2 * fade, alpha: 0.45 * fade })
          }
        }
      }

      if (activeAnticipationCols.length > 0 && !reducedMotionRef.current) {
        // Subtle extra dim only on non-scatter cells inside scatter-bearing columns (non-scatter columns smoothly lerp alpha -> 0.70!)
        const antSet = new Set(activeAnticipationCols)
        for (let col = 0; col < template.reels; col += 1) {
          if (antSet.has(col) || !stopped[col]) continue
          const activeH = Math.min(heights[col] ?? template.rows, grid[col]?.length ?? template.rows)
          let colHasScatter = false
          for (let r = 0; r < activeH; r += 1) {
            if (scatterIds.has(grid[col]?.[r] ?? '')) {
              colHasScatter = true
              break
            }
          }
          if (!colHasScatter) continue
          const dynH = getColumnCellHeight(col, heights)
          const ax = frameX + pad + col * (cellW + gap)
          for (let row = 0; row < activeH; row += 1) {
            if (scatterIds.has(grid[col]?.[row] ?? '')) continue
            const sy = frameY + pad + row * (dynH + gap)
            anticipationOverlay.roundRect(ax + 1, sy + 1, cellW - 2, dynH - 2, 10)
            anticipationOverlay.fill({ color: 0x030712, alpha: 0.16 })
          }
        }
      }

      // Luminous golden + cyan beacon frame on all landed scatter symbols during tease
      if (scatterIds.size > 0 && activeAnticipationCols.length > 0) {
        const scatterPulse = 0.5 + 0.5 * Math.sin(elapsed * 15)
        for (let col = 0; col < template.reels; col += 1) {
          if (!stopped[col]) continue
          const activeH = Math.min(heights[col] ?? template.rows, grid[col]?.length ?? template.rows)
          for (let row = 0; row < activeH; row += 1) {
            if (scatterIds.has(grid[col]?.[row] ?? '')) {
              const dynH = getColumnCellHeight(col, heights)
              const sx = frameX + pad + col * (cellW + gap)
              const sy = frameY + pad + row * (dynH + gap)
              anticipationOverlay.roundRect(sx - 5, sy - 5, cellW + 10, dynH + 10, 14)
              anticipationOverlay.stroke({
                color: 0x38bdf8,
                width: 4.5 + scatterPulse * 2,
                alpha: 0.32 + scatterPulse * 0.32,
              })
              anticipationOverlay.roundRect(sx - 2, sy - 2, cellW + 4, dynH + 4, 11)
              anticipationOverlay.stroke({
                color: 0xffd43b,
                width: 3.2 + scatterPulse * 1.2,
                alpha: 0.78 + scatterPulse * 0.22,
              })
            }
          }
        }
      }

      if (activeAnticipationCols.length === 0) return

      const beatCycle = (elapsed * 2.8) % 1
      const heartbeat =
        beatCycle < 0.16
          ? Math.sin((beatCycle / 0.16) * Math.PI)
          : beatCycle > 0.24 && beatCycle < 0.42
            ? Math.sin(((beatCycle - 0.24) / 0.18) * Math.PI) * 0.8
            : 0
      const pulse = 0.45 + heartbeat * 0.55
      const boltTick = Math.floor(elapsed * 26)

      // Whole-frame heartbeat aura (golden outer + subtle electric cyan inner)
      anticipationOverlay.roundRect(frameX - 4, frameY - 4, frameW + 8, frameH + 8, 16)
      anticipationOverlay.stroke({ color: 0xffce00, width: 3.4 + heartbeat * 3.4, alpha: 0.28 + heartbeat * 0.48 })

      for (const col of activeAnticipationCols) {
        const isPrimary = col === primaryCol
        const intensity = isPrimary ? 1 : 0.62
        const ax = frameX + pad + col * (cellW + gap)

        // Dramatic vertical luminous spotlight beam tightly locked to the primary teasing reel column
        if (isPrimary) {
          const beamTopW = cellW * 0.52
          const beamTopX = ax + (cellW - beamTopW) / 2
          // Theatrical top-down funnel spotlight cone illuminating the teasing reel from above
          anticipationOverlay.poly([
            beamTopX,
            0,
            beamTopX + beamTopW,
            0,
            ax + cellW + 10,
            ay + colH + 18,
            ax - 10,
            ay + colH + 18,
          ])
          anticipationOverlay.fill({ color: 0xffe57f, alpha: 0.11 + pulse * 0.11 })

          // High-contrast core spotlight column shaft locked tightly to the teasing reel
          anticipationOverlay.rect(ax + cellW * 0.1, 0, cellW * 0.8, ay + colH + 12)
          anticipationOverlay.fill({ color: 0xffffff, alpha: 0.08 + pulse * 0.09 })
        }

        // Bright pulsing golden/accent vertical plasma spotlight wash around the teasing reel
        anticipationOverlay.rect(ax - 5, frameY - 28, cellW + 10, frameH + 56)
        anticipationOverlay.fill({ color: atm.glow, alpha: (0.06 + pulse * 0.08) * intensity })
        anticipationOverlay.rect(ax - 2, frameY - 24, cellW + 4, frameH + 48)
        anticipationOverlay.fill({ color: 0xffe57f, alpha: (0.09 + pulse * 0.11) * intensity })
        anticipationOverlay.rect(ax + cellW * 0.18, frameY - 18, cellW * 0.64, frameH + 36)
        anticipationOverlay.fill({ color: 0xffffff, alpha: (0.06 + pulse * 0.08) * intensity })

        // Animated vertical golden/accent plasma spotlight curtain + fast upward-drifting speed-line rails
        if (!reducedMotionRef.current) {
          const plasmaBands = 6
          const plasmaBandH = colH / plasmaBands
          for (let pb = 0; pb < plasmaBands; pb += 1) {
            const wave = 0.5 + 0.5 * Math.sin(elapsed * 12.5 - pb * 0.9 + col * 0.7)
            const bandY = ay + pb * plasmaBandH
            anticipationOverlay.rect(ax + 2, bandY, cellW - 4, plasmaBandH + 0.5)
            anticipationOverlay.fill({
              color: pb % 2 === 0 ? 0xffd43b : atm.rim,
              alpha: (0.035 + wave * 0.095) * intensity,
            })
          }

          // Fast upward-drifting thin translucent speed-lines along the teasing column frame rails
          const speedLineCount = isPrimary ? 10 : 6
          for (let sl = 0; sl < speedLineCount; sl += 1) {
            const onLeftSide = sl % 2 === 0
            const laneIdx = Math.floor(sl / 2)
            const edgeJitter = laneIdx === 0 ? -3.5 : laneIdx === 1 ? 1.5 : laneIdx === 2 ? 6.5 : laneIdx === 3 ? 11.5 : -6.5
            const lx = onLeftSide ? ax + edgeJitter : ax + cellW - edgeJitter
            const segLen = Math.min(colH * 0.34, 28 + (sl % 4) * 16)
            const speedPx = (isPrimary ? 760 : 560) + (sl % 3) * 135
            const travelSpan = colH + segLen
            const progress = ((elapsed * speedPx + sl * 59 + col * 37) % travelSpan)
            const headY = ay + colH - progress
            const sy0 = Math.max(ay, headY)
            const sy1 = Math.min(ay + colH, headY + segLen)
            if (sy1 > sy0 + 2) {
              const lineColor = sl % 3 === 0 ? 0xfffbeb : sl % 3 === 1 ? 0xffd43b : atm.glow
              const lineAlpha = (isPrimary ? 0.44 : 0.28) * (0.65 + pulse * 0.35)
              anticipationOverlay.rect(lx, sy0, sl % 3 === 0 ? 1.6 : 1.15, sy1 - sy0)
              anticipationOverlay.fill({ color: lineColor, alpha: lineAlpha })
              if (isPrimary && headY >= ay && headY <= ay + colH - 4) {
                anticipationOverlay.circle(lx + 0.7, headY + 1.5, 2.0)
                anticipationOverlay.fill({ color: 0xfffef0, alpha: Math.min(0.85, lineAlpha * 1.45) })
              }
            }
          }
        }

        // Layered pulsing high-contrast crimson/cyan + molten gold + white spotlight rim locked to teasing reel
        anticipationOverlay.roundRect(ax - 10, ay - 10, cellW + 20, colH + 20, 19)
        anticipationOverlay.stroke({
          color: isPrimary ? 0xf43f5e : 0x38bdf8,
          width: (isPrimary ? 6.5 : 4.5) + pulse * 3.0,
          alpha: (0.22 + pulse * 0.34) * intensity,
        })

        anticipationOverlay.roundRect(ax - 7, ay - 7, cellW + 14, colH + 14, 16)
        anticipationOverlay.stroke({ color: 0x38bdf8, width: 4.8 + pulse * 2.2, alpha: (0.28 + pulse * 0.36) * intensity })

        anticipationOverlay.roundRect(ax - 4, ay - 4, cellW + 8, colH + 8, 14)
        anticipationOverlay.stroke({ color: 0xffc800, width: 4.6 + pulse * 1.4, alpha: (0.48 + pulse * 0.42) * intensity })

        anticipationOverlay.roundRect(ax - 1.5, ay - 1.5, cellW + 3, colH + 3, 12)
        anticipationOverlay.stroke({ color: 0xffffff, width: 2.4 + pulse * 0.8, alpha: (0.85 + pulse * 0.15) * intensity })

        // Dual-tone electric edge lightning arcs (gold on left, cyan on right, shimmering)
        drawLightningBolt(
          anticipationOverlay,
          ax - 2.5,
          ay + 4,
          ax - 2.5,
          ay + colH - 4,
          boltTick + col * 13,
          6.8,
          intensity,
          0xffc800,
          0xfffbe0,
        )
        drawLightningBolt(
          anticipationOverlay,
          ax + cellW + 2.5,
          ay + 4,
          ax + cellW + 2.5,
          ay + colH - 4,
          boltTick + col * 29 + 7,
          6.8,
          intensity,
          0x38bdf8,
          0xe0f2fe,
        )

        // Glowing top & bottom energy emitter bars
        anticipationOverlay.roundRect(ax + 4, ay - 5, cellW - 8, 5, 3)
        anticipationOverlay.fill({ color: 0x67e8f9, alpha: (0.65 + pulse * 0.35) * intensity })
        anticipationOverlay.roundRect(ax + 4, ay + colH, cellW - 8, 5, 3)
        anticipationOverlay.fill({ color: 0xffd43b, alpha: (0.7 + pulse * 0.3) * intensity })

        // Rising upward golden & cyan shimmer waves (traveling bottom -> top)
        if (isPrimary) {
          const travelH = Math.max(16, colH - 18)
          const riseGoldY = ay + colH - 18 - ((elapsed * 330) % travelH)
          anticipationOverlay.roundRect(ax + 2, riseGoldY, cellW - 4, 15, 8)
          anticipationOverlay.fill({ color: 0xffe57f, alpha: 0.28 + pulse * 0.22 })

          const riseCyanY = ay + colH - 14 - (((elapsed * 330) + travelH * 0.5) % travelH)
          anticipationOverlay.roundRect(ax + 4, riseCyanY, cellW - 8, 10, 6)
          anticipationOverlay.fill({ color: 0x67e8f9, alpha: 0.24 + pulse * 0.18 })
        }
      }
    }

    /**
     * Renders FULL-HEIGHT ILLUSTRATED VERTICAL COLUMN BANNERS for Expanding Wild, VS Duel,
     * xNudge, Book Expand, and Thunder Sync columns with clipped Hero Mascot artwork,
     * glowing rim VFX, and bold ornate multiplier medallions.
     */
    const renderExpandedWildOverlays = (
      result: SlotEvaluation | null,
      show: boolean,
      animProgress = 1,
      breathTime = 0,
      forceRebuild = false,
      duelFlipStep = -1,
      duelSlamRecoil = 0,
    ) => {
      if (!show || !result) {
        if (expandedWildLayer.children.length > 0) {
          expandedWildLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
        }
        lastExpandedKey = ''
        return
      }

      const showdownMap = new Map<number, NonNullable<SlotEvaluation['duelShowdowns']>[number]>()
      result.duelShowdowns?.forEach((d) => showdownMap.set(d.column, d))
      const nudgeMap = new Map<number, NonNullable<SlotEvaluation['nudgeReels']>[number]>()
      result.nudgeReels?.forEach((n) => nudgeMap.set(n.column, n))
      const duelCols = new Map<number, number>()
      result.duelMultipliers.forEach((d) => duelCols.set(d.column, d.value))
      const bookCols = new Set(result.bookExpandedReels ?? [])

      const cols = Array.from(
        new Set([
          ...result.expandedWildReels,
          ...Array.from(duelCols.keys()),
          ...Array.from(showdownMap.keys()),
          ...Array.from(nudgeMap.keys()),
          ...Array.from(bookCols),
        ]),
      )
      if (cols.length === 0) {
        if (expandedWildLayer.children.length > 0) {
          expandedWildLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
        }
        lastExpandedKey = ''
        return
      }

      // Quantize clash & Live2D motion at ~24fps while settled so animations feel crisp with minimal GPU churn
      const animBucket = animProgress < 1 ? Math.floor(animProgress * 30) : Math.floor(breathTime * 24) % 240
      const recoilBucket = Math.round(Math.max(0, Math.min(1, duelSlamRecoil)) * 16)
      const nextExpandedKey = `${cols.join(',')}|${animBucket}|${result.fairness.nonce}|${duelFlipStep}|${recoilBucket}`
      if (!forceRebuild && nextExpandedKey === lastExpandedKey) return
      lastExpandedKey = nextExpandedKey

      expandedWildLayer.removeChildren().forEach((child) => child.destroy({ children: true }))

      const expandT = 1 - Math.pow(1 - Math.max(0, Math.min(1, animProgress)), 3)
      const pulse = 0.5 + 0.5 * Math.sin(breathTime * 6)
      const sig = template.signatureMechanic
      const tplId = template.id
      const expandedBannerArt = getExpandedWildBannerTexture()
      const heroTex = expandedBannerArt.tex
      const hasDedicatedSplash = expandedBannerArt.isDedicatedSplash
      const bookSymId = bookSpecialPropRef.current ?? result.bookSpecialSymbolId ?? null
      const bookSym = bookSymId ? template.symbols.find((s) => s.id === bookSymId) : null
      const bookTex = bookSym ? loadedTextures.get(getSymbolTextureKey(bookSym)) ?? null : null

      for (const col of cols) {
        const showdown = showdownMap.get(col)
        const nudge = nudgeMap.get(col)
        const duelVal = duelCols.get(col)
        const isBookCol = bookCols.has(col)
        const isTrueDuelCol = sig === 'duel-vs' || Boolean(showdown)
        const colX = frameX + pad + col * (cellW + gap)
        const colY = frameY + pad
        const colH = frameH - pad * 2
        const curH = Math.max(36, colH * expandT)
        const curY = colY + (colH - curH) / 2

        const rimPrimary = isTrueDuelCol
          ? 0xf6a141
          : sig === 'katana-xsplit'
            ? 0x38bdf8
            : sig === 'thunder-sync'
              ? 0x60a5fa
              : isBookCol
                ? 0xfbcd5b
                : atm.rim

        const isDuelFlipping = isTrueDuelCol && !isBookCol && duelFlipStep >= 0 && (Boolean(showdown) || duelVal !== undefined)
        const colPhase = breathTime * 4.4 + col * 1.37
        const winnerIsTop = showdown
          ? showdown.leftMult >= showdown.rightMult
          : col % 2 === 0
        const duelSettled = !isDuelFlipping && animProgress >= 0.65

        // Clipped full-column illustrated banner container
        const banner = new Container()
        const isDuelColumn = isTrueDuelCol && !isBookCol
        // Physically rattle ONLY true VS Duel columns during muzzle blasts / KO punch impact & medallion slam
        if (isDuelColumn && !reducedMotionRef.current && (isDuelFlipping || duelSlamRecoil > 0.02)) {
          const rattleAmp = duelSlamRecoil > 0.02 ? 7.5 * duelSlamRecoil : 3.4
          const rattleX = Math.sin(breathTime * 74 + col * 3.1 + duelFlipStep * 1.9) * rattleAmp
          const rattleY = Math.cos(breathTime * 89 + col * 2.3) * rattleAmp * 0.55
          banner.position.set(rattleX, rattleY)
        }
        const clipMask = new Graphics()
        clipMask.roundRect(colX, curY, cellW, curH, 11)
        clipMask.fill(0xffffff)

        const innerBg = new Graphics()
        innerBg.roundRect(colX, curY, cellW, curH, 11)
        innerBg.fill({ color: isDuelColumn ? 0x160910 : atm.surfaceDeep, alpha: 0.93 })
        banner.addChild(clipMask, innerBg)

        if (isDuelColumn) {
          // STRICTLY FOR `duel-vs` / SHOWDOWN SLOTS:
          // Animated Split-Reel Live2D Challenger-vs-Champion Clash Choreography
          const splitOsc = isDuelFlipping
            ? (duelFlipStep % 2 === 0 ? 0.065 : -0.065)
            : duelSettled
              ? (winnerIsTop ? 0.06 : -0.06) + Math.sin(colPhase * 1.1) * 0.015
              : Math.sin(colPhase * 1.8) * 0.035
          const splitMidY = curY + curH * (0.48 + splitOsc)
          const slashTilt = Math.min(24, curH * 0.085) * (col % 2 === 0 ? 1 : -1)
          const leftSplitY = Math.max(curY + 26, Math.min(curY + curH - 44, splitMidY + slashTilt))
          const rightSplitY = Math.max(curY + 26, Math.min(curY + curH - 44, splitMidY - slashTilt))

          const topActiveSurge = isDuelFlipping
            ? duelFlipStep % 2 === 0
            : duelSettled && winnerIsTop
          const botActiveSurge = isDuelFlipping
            ? duelFlipStep % 2 === 1
            : duelSettled && !winnerIsTop

          // Top Half Clip & Crimson-Amber Challenger Arena Backdrop
          const topClip = new Graphics()
          topClip.poly([colX, curY, colX + cellW, curY, colX + cellW, rightSplitY, colX, leftSplitY])
          topClip.fill(0xffffff)
          const topBg = new Graphics()
          topBg.poly([colX, curY, colX + cellW, curY, colX + cellW, rightSplitY, colX, leftSplitY])
          topBg.fill({ color: topActiveSurge ? 0x3f1014 : 0x260b10, alpha: 0.94 })
          topBg.roundRect(colX + cellW * 0.12, curY + 4, cellW * 0.76, Math.max(16, splitMidY - curY), 8)
          topBg.fill({ color: topActiveSurge ? 0xff6b35 : 0xf43f5e, alpha: topActiveSurge ? 0.34 + pulse * 0.16 : 0.18 })
          topBg.mask = clipMask
          banner.addChild(topClip, topBg)

          // Bottom Half Clip & Cyan-Gold Champion Arena Backdrop
          const botClip = new Graphics()
          botClip.poly([colX, leftSplitY, colX + cellW, rightSplitY, colX + cellW, curY + curH, colX, curY + curH])
          botClip.fill(0xffffff)
          const botBg = new Graphics()
          botBg.poly([colX, leftSplitY, colX + cellW, rightSplitY, colX + cellW, curY + curH, colX, curY + curH])
          botBg.fill({ color: botActiveSurge ? 0x0a2940 : 0x071829, alpha: 0.94 })
          botBg.roundRect(colX + cellW * 0.12, splitMidY - 4, cellW * 0.76, Math.max(16, curY + curH - splitMidY), 8)
          botBg.fill({ color: botActiveSurge ? 0x38bdf8 : 0x0ea5e9, alpha: botActiveSurge ? 0.32 + pulse * 0.16 : 0.18 })
          botBg.mask = clipMask
          banner.addChild(botClip, botBg)

          // Live Sinusoidal Live2D Breathing + Squash/Stretch + Winner Surge Sprites inside Top & Bottom Halves
          if (heroTex) {
            const topHalfH = Math.max(32, splitMidY - curY)
            const botHalfH = Math.max(32, curY + curH - splitMidY)

            // Top Challenger: battle lean + crimson-amber tint + live sinusoidal squash/stretch
            const topBreath = Math.sin(colPhase * 1.45)
            const topSurgeScale = topActiveSurge ? 1.09 + pulse * 0.05 : duelSettled ? 0.93 : 1.0
            const topFit = Math.max((cellW * 1.08) / Math.max(1, heroTex.width), (topHalfH * 1.24) / Math.max(1, heroTex.height))
            const topSp = new Sprite(heroTex)
            topSp.anchor.set(0.5, 0.34)
            topSp.scale.set(
              topFit * topSurgeScale * (1 + topBreath * 0.048),
              topFit * topSurgeScale * (1 - topBreath * 0.038),
            )
            topSp.rotation = -0.10 + Math.sin(colPhase * 1.9) * 0.055
            topSp.position.set(
              colX + cellW * 0.48 + Math.cos(colPhase * 1.6) * 3.5,
              curY + topHalfH * 0.48 + topBreath * 2.5,
            )
            topSp.tint = topActiveSurge ? 0xffd1b3 : 0xe89c8a
            topSp.alpha = duelSettled && !winnerIsTop ? 0.60 : 0.98
            topSp.mask = topClip
            banner.addChild(topSp)

            // Bottom Champion: mirrored counter-stance (scale.x < 0) + cyan-gold tint + live sinusoidal motion
            const botBreath = Math.cos(colPhase * 1.35)
            const botSurgeScale = botActiveSurge ? 1.09 + pulse * 0.05 : duelSettled ? 0.93 : 1.0
            const botFit = Math.max((cellW * 1.08) / Math.max(1, heroTex.width), (botHalfH * 1.18) / Math.max(1, heroTex.height))
            const botSp = new Sprite(heroTex)
            botSp.anchor.set(0.5, 0.40)
            botSp.scale.set(
              -(botFit * botSurgeScale * (1 + botBreath * 0.048)),
              botFit * botSurgeScale * (1 - botBreath * 0.038),
            )
            botSp.rotation = 0.09 + Math.cos(colPhase * 1.75) * 0.05
            botSp.position.set(
              colX + cellW * 0.52 - Math.sin(colPhase * 1.55) * 3.5,
              splitMidY + botHalfH * 0.46 - botBreath * 2.5,
            )
            botSp.tint = botActiveSurge ? 0xdbf4ff : 0x8ec5e8
            botSp.alpha = duelSettled && winnerIsTop ? 0.60 : 0.98
            botSp.mask = botClip
            banner.addChild(botSp)
          }

          // Winner-Side Surge Radiant Halo + Half Rim Highlights
          const splitRim = new Graphics()
          splitRim.moveTo(colX + 2, leftSplitY - 2)
          splitRim.lineTo(colX + 2, curY + 4)
          splitRim.lineTo(colX + cellW - 2, curY + 4)
          splitRim.lineTo(colX + cellW - 2, rightSplitY - 2)
          splitRim.stroke({
            color: topActiveSurge ? 0xffb703 : 0xf43f5e,
            width: topActiveSurge ? 3.2 : 1.8,
            alpha: topActiveSurge ? 0.95 : 0.65,
          })
          splitRim.moveTo(colX + 2, leftSplitY + 2)
          splitRim.lineTo(colX + 2, curY + curH - 4)
          splitRim.lineTo(colX + cellW - 2, curY + curH - 4)
          splitRim.lineTo(colX + cellW - 2, rightSplitY + 2)
          splitRim.stroke({
            color: botActiveSurge ? 0xffd43b : 0x38bdf8,
            width: botActiveSurge ? 3.2 : 1.8,
            alpha: botActiveSurge ? 0.95 : 0.65,
          })

          if (duelSettled || isDuelFlipping) {
            const surgeCenterX = colX + cellW * 0.5
            const surgeCenterY = topActiveSurge
              ? curY + Math.max(24, (splitMidY - curY) * 0.48)
              : splitMidY + Math.max(24, (curY + curH - splitMidY) * 0.42)
            const surgeColor = topActiveSurge ? 0xff9f43 : 0x38bdf8
            for (let r = 0; r < 6; r += 1) {
              const ang = (r / 6) * Math.PI * 2 + colPhase * 0.6
              const reach = Math.min(cellW * 0.56, 38) * (0.72 + pulse * 0.32)
              splitRim.moveTo(surgeCenterX, surgeCenterY)
              splitRim.lineTo(surgeCenterX + Math.cos(ang) * reach, surgeCenterY + Math.sin(ang) * reach)
              splitRim.stroke({ color: surgeColor, width: 2.2, alpha: 0.32 + pulse * 0.28 })
            }
          }
          splitRim.mask = clipMask
          banner.addChild(splitRim)

          // Animated Glowing Diagonal Plasma Clash Divider Slash + Duel Clash VFX
          const clashFx = new Graphics()
          const midX = colX + cellW * 0.5
          const midY = (leftSplitY + rightSplitY) * 0.5
          const segCount = 6

          for (let pass = 0; pass < 3; pass += 1) {
            const strokeColor = pass === 0 ? 0xf43f5e : pass === 1 ? 0xffd43b : 0xffffff
            const strokeW = pass === 0 ? 9.5 : pass === 1 ? 4.8 : 2.1
            const strokeAlpha = pass === 0 ? 0.38 + pulse * 0.24 : pass === 1 ? 0.88 : 0.98
            for (let s = 0; s <= segCount; s += 1) {
              const u = s / segCount
              const sx = colX - 2 + (cellW + 4) * u
              const syBase = leftSplitY + (rightSplitY - leftSplitY) * u
              const jag =
                s === 0 || s === segCount
                  ? 0
                  : Math.sin(breathTime * 22 + s * 2.7 + col * 3.1) * (pass === 0 ? 5.5 : 3.4)
              if (s === 0) clashFx.moveTo(sx, syBase + jag)
              else clashFx.lineTo(sx, syBase + jag)
            }
            clashFx.stroke({ color: strokeColor, width: strokeW, alpha: strokeAlpha })
          }

          const flareR = 7 + pulse * 6
          clashFx.circle(midX, midY, flareR * 1.45)
          clashFx.fill({ color: 0xffd43b, alpha: 0.32 + pulse * 0.22 })
          clashFx.circle(midX, midY, flareR * 0.55)
          clashFx.fill({ color: 0xffffff, alpha: 0.95 })

          if (tplId === 'iron-fist') {
            // Boxing Glove Impact Shockwaves & Arena Ring Flash
            for (let r = 0; r < 3; r += 1) {
              const ringCycle = (breathTime * 1.85 + r * 0.33 + col * 0.17) % 1
              const rad = 8 + ringCycle * Math.max(cellW * 0.62, 42)
              const alpha = (1 - ringCycle) * 0.88
              clashFx.circle(midX, midY, rad)
              clashFx.stroke({ color: r % 2 === 0 ? 0xff4d2e : 0xffd43b, width: 3.2 * (1 - ringCycle) + 1, alpha })
            }
            for (let k = 0; k < 8; k += 1) {
              const ang = (k / 8) * Math.PI * 2 + colPhase * 0.35
              const inner = 10 + pulse * 4
              const outer = 22 + deterministicUnit(k * 7.3 + col * 3.1) * 18
              clashFx.moveTo(midX + Math.cos(ang) * inner, midY + Math.sin(ang) * inner)
              clashFx.lineTo(midX + Math.cos(ang) * outer, midY + Math.sin(ang) * outer)
              clashFx.stroke({ color: k % 2 === 0 ? 0xfff3bf : 0xff6b35, width: 2.2, alpha: 0.78 })
            }
            const ringFlashAlpha = 0.12 + 0.22 * Math.abs(Math.sin(breathTime * 9 + col))
            clashFx.rect(colX, curY, cellW, 12)
            clashFx.fill({ color: 0xffb703, alpha: ringFlashAlpha })
          } else if (tplId === 'wanted-revelation') {
            // Crossed Revolver Muzzle Flashes & Rising Gunsmoke Sparks
            const flashOffsetX = cellW * 0.26
            const flashPulse = 0.5 + 0.5 * Math.sin(breathTime * 14 + col * 2.1)
            for (const side of [-1, 1]) {
              const fx = midX + side * flashOffsetX
              const fy = midY - side * slashTilt * 0.45
              for (let ray = 0; ray < 6; ray += 1) {
                const ang = (ray / 6) * Math.PI * 2 + breathTime * 2.5 * side
                const len = (9 + (ray % 2) * 8) * (0.7 + flashPulse * 0.55)
                clashFx.moveTo(fx, fy)
                clashFx.lineTo(fx + Math.cos(ang) * len, fy + Math.sin(ang) * len)
                clashFx.stroke({ color: ray % 2 === 0 ? 0xfff3bf : 0xf6a141, width: 2.2, alpha: 0.88 })
              }
              clashFx.circle(fx, fy, 4.5 + flashPulse * 3)
              clashFx.fill({ color: 0xffffff, alpha: 0.9 })
            }
            for (let s = 0; s < 8; s += 1) {
              const u1 = deterministicUnit(s * 13.1 + col * 5.7)
              const life = (breathTime * (0.65 + u1 * 0.45) + deterministicUnit(s * 19.3)) % 1
              const sx = colX + cellW * (0.14 + u1 * 0.72) + Math.sin(breathTime * 3.5 + s) * 5
              const sy = curY + curH * (0.86 - life * 0.76)
              const alpha = Math.sin(life * Math.PI)
              if (s % 2 === 0) {
                clashFx.circle(sx, sy, 4 + life * 6)
                clashFx.fill({ color: 0xcbd5e1, alpha: alpha * 0.24 })
              } else {
                clashFx.circle(sx, sy, 2.2)
                clashFx.fill({ color: 0xffd43b, alpha: alpha * 0.92 })
              }
            }
          } else {
            for (let pIdx = 0; pIdx < 8; pIdx += 1) {
              const u = deterministicUnit(pIdx * 15.7 + col * 3.9)
              const life = (breathTime * (0.95 + u * 0.5) + u) % 1
              const ang = (pIdx / 8) * Math.PI * 2 + colPhase * 0.4
              const px = midX + Math.cos(ang) * life * cellW * 0.46
              const py = midY + Math.sin(ang) * life * cellW * 0.46
              clashFx.circle(px, py, 2.2)
              clashFx.fill({ color: pIdx % 2 === 0 ? 0xfff3bf : rimPrimary, alpha: (1 - life) * 0.9 })
            }
          }

          clashFx.mask = clipMask
          banner.addChild(clashFx)
        } else {
          // ALL NON-DUEL EXPANDING WILDS:
          // - When template.expandedWildAsset is available, render that dedicated tall dramatic close-up
          //   portrait with clean cover-fit framing masked inside the beveled golden reel window.
          // - Otherwise, frame a dramatic 1.45x anime cut-in portrait close-up on upper torso/face with
          //   glowing emblem vignette & dynamic speedlines so it NEVER looks like a shrunken side-mascot copy!
          const heroBackdrop = new Graphics()
          heroBackdrop.roundRect(colX + 4, curY + 4, cellW - 8, curH - 8, 9)
          heroBackdrop.fill({ color: atm.surfaceDeep, alpha: 0.74 })
          heroBackdrop.roundRect(colX + cellW * 0.1, curY + 8, cellW * 0.8, curH - 16, 10)
          heroBackdrop.fill({ color: rimPrimary, alpha: 0.22 + pulse * 0.1 })

          // Dynamic anime cut-in speedlines + radiant emblem halo behind fallback portraits
          if (!isBookCol && !hasDedicatedSplash) {
            const emblemCx = colX + cellW * 0.5
            const emblemCy = curY + curH * 0.38
            const emblemR = Math.min(cellW * 0.44, 48)
            heroBackdrop.circle(emblemCx, emblemCy, emblemR * 1.15)
            heroBackdrop.fill({ color: atm.glow, alpha: 0.18 + pulse * 0.08 })
            heroBackdrop.circle(emblemCx, emblemCy, emblemR * 0.82)
            heroBackdrop.stroke({ color: 0xfff3bf, width: 1.6, alpha: 0.42 + pulse * 0.22 })

            // Angled anime cut-in speedlines streaming diagonally behind the heroine
            for (let sl = 0; sl < 9; sl += 1) {
              const frac = sl / 8
              const sy = curY + 12 + frac * (curH - 24)
              const slant = 28 + (sl % 3) * 14
              heroBackdrop.moveTo(colX - 8, sy + slant)
              heroBackdrop.lineTo(colX + cellW + 8, sy - slant)
              heroBackdrop.stroke({
                color: sl % 2 === 0 ? 0xffffff : rimPrimary,
                width: sl % 3 === 0 ? 2.1 : 1.1,
                alpha: 0.12 + (sl % 2) * 0.08 + pulse * 0.06,
              })
            }
          }
          heroBackdrop.mask = clipMask
          banner.addChild(heroBackdrop)

          const artTex = isBookCol ? (bookTex ?? heroTex) : heroTex
          if (artTex) {
            const sp = new Sprite(artTex)
            const isPortraitHero = !isBookCol && artTex.height > artTex.width * 1.08
            const heroBreath = reducedMotionRef.current ? 0 : Math.sin(colPhase * 0.85)
            const texW = Math.max(1, artTex.width)
            const texH = Math.max(1, artTex.height)
            if (!isBookCol && hasDedicatedSplash) {
              // Dedicated tall dramatic close-up portrait splash with clean cover-fit framing
              const coverScale = Math.max(cellW / texW, curH / texH)
              sp.anchor.set(0.5, 0.46)
              sp.scale.set(coverScale * (1 + heroBreath * 0.018))
              sp.position.set(colX + cellW * 0.5, curY + curH * 0.48 + heroBreath * 1.4)
            } else if (!isBookCol && isPortraitHero) {
              // Fallback anime cut-in close-up: 1.45x cover crop-zoom framed tightly on upper torso/face
              const baseCover = Math.max(cellW / texW, curH / texH)
              const cutInScale = baseCover * 1.45
              sp.anchor.set(0.5, 0.27)
              sp.scale.set(cutInScale * (1 + heroBreath * 0.02))
              sp.position.set(colX + cellW * 0.5, curY + curH * 0.44 + heroBreath * 1.5)
            } else {
              const fitScale = Math.min((cellW * 0.92) / texW, (curH * 0.68) / texH)
              sp.anchor.set(0.5, 0.5)
              sp.scale.set(fitScale * (1 + heroBreath * 0.022))
              sp.position.set(colX + cellW * 0.5, curY + curH * 0.47 + heroBreath * 1.6)
            }
            sp.mask = clipMask
            banner.addChild(sp)
          }

          // Subtle glowing perimeter vignette & foil shimmer framing the portrait cleanly
          const sheenGfx = new Graphics()
          if (!isBookCol && !hasDedicatedSplash) {
            sheenGfx.roundRect(colX + 2, curY + 2, cellW - 4, curH - 4, 10)
            sheenGfx.stroke({ color: rimPrimary, width: 9, alpha: 0.22 + pulse * 0.08 })
          }
          const shimmerProgress = (breathTime * 0.42 + col * 0.27) % 1
          const sheenY = curY - 40 + shimmerProgress * (curH + 80)
          sheenGfx.poly([
            colX - 4, sheenY + 14,
            colX + cellW + 4, sheenY - 14,
            colX + cellW + 4, sheenY + 10,
            colX - 4, sheenY + 38,
          ])
          sheenGfx.fill({ color: 0xffffff, alpha: 0.08 + pulse * 0.04 })

          for (let m = 0; m < 6; m += 1) {
            const u1 = deterministicUnit(m * 13.7 + col * 4.9)
            const life = (breathTime * (0.45 + u1 * 0.35) + deterministicUnit(m * 23.1)) % 1
            const side = m % 2 === 0 ? 0.12 + u1 * 0.16 : 0.72 + u1 * 0.16
            const mx = colX + cellW * side
            const my = curY + curH * (0.86 - life * 0.72)
            sheenGfx.circle(mx, my, 1.8 + (m % 2) * 0.9)
            sheenGfx.fill({ color: m % 2 === 0 ? 0xfff8dc : rimPrimary, alpha: Math.sin(life * Math.PI) * 0.72 })
          }
          sheenGfx.mask = clipMask
          banner.addChild(sheenGfx)
        }

        // Bottom & top contrast bands inside column so crests & multiplier medallions pop
        const bands = new Graphics()
        bands.roundRect(colX, curY + curH - Math.min(58, curH * 0.30), cellW, Math.min(58, curH * 0.30), 9)
        bands.fill({ color: 0x05080f, alpha: 0.70 })
        bands.roundRect(colX, curY, cellW, Math.min(30, curH * 0.18), 9)
        bands.fill({ color: 0x05080f, alpha: 0.62 })
        bands.mask = clipMask
        banner.addChild(bands)

        // Theme-accented beveled frame + clean edge accents (zero diagonal face cuts)
        const frame = new Graphics()
        frame.roundRect(colX - 3, curY - 3, cellW + 6, curH + 6, 14)
        frame.stroke({ color: rimPrimary, width: 4.5, alpha: 0.30 + pulse * 0.24 })
        frame.roundRect(colX - 1, curY - 1, cellW + 2, curH + 2, 12)
        frame.stroke({ color: isDuelColumn ? 0xfff3bf : rimPrimary, width: 2.5, alpha: 0.96 })
        frame.roundRect(colX + 2.5, curY + 2.5, cellW - 5, curH - 5, 9.5)
        frame.stroke({ color: 0xfff8dc, width: 1.15, alpha: 0.68 + pulse * 0.18 })

        // Beveled metallic corner brackets
        const bk = Math.min(13, cellW * 0.14)
        const bx1 = colX + 3
        const bx2 = colX + cellW - 3
        const by1 = curY + 3
        const by2 = curY + curH - 3
        frame.moveTo(bx1, by1 + bk)
        frame.lineTo(bx1, by1)
        frame.lineTo(bx1 + bk, by1)
        frame.moveTo(bx2 - bk, by1)
        frame.lineTo(bx2, by1)
        frame.lineTo(bx2, by1 + bk)
        frame.moveTo(bx1, by2 - bk)
        frame.lineTo(bx1, by2)
        frame.lineTo(bx1 + bk, by2)
        frame.moveTo(bx2 - bk, by2)
        frame.lineTo(bx2, by2)
        frame.lineTo(bx2, by2 - bk)
        frame.stroke({ color: 0xfff3bf, width: 2.1, alpha: 0.94 })

        if (sig === 'katana-xsplit') {
          // Clean glowing cyber-katana outer rail highlights (strictly along frame edges)
          const railColor = tplId === 'ghostblade-strike' ? 0xc084fc : 0x7dd3fc
          frame.moveTo(colX - 1, curY + 28)
          frame.lineTo(colX - 1, curY + curH - 44)
          frame.moveTo(colX + cellW + 1, curY + 28)
          frame.lineTo(colX + cellW + 1, curY + curH - 44)
          frame.stroke({ color: railColor, width: 2.2, alpha: 0.68 + pulse * 0.28 })
        } else if (nudge) {
          // xNudge vertical golden rail chevrons placed cleanly along the outer margins
          for (let s = 0; s < 3; s += 1) {
            const cy = curY + 42 + s * ((curH - 110) / 2)
            for (const mx of [colX + 9, colX + cellW - 9]) {
              frame.moveTo(mx - 4, cy + 4)
              frame.lineTo(mx, cy - 3)
              frame.lineTo(mx + 4, cy + 4)
            }
          }
          frame.stroke({ color: 0xffd43b, width: 2, alpha: 0.62 + pulse * 0.34 })
        } else if (sig === 'thunder-sync') {
          const tick = Math.floor(breathTime * 16)
          drawLightningBolt(frame, colX, curY + 6, colX, curY + curH - 6, tick + col * 11, 4.5, 0.9, 0x58b8ff, 0xe8f7ff)
          drawLightningBolt(frame, colX + cellW, curY + 6, colX + cellW, curY + curH - 6, tick + col * 23, 4.5, 0.9, 0x58b8ff, 0xe8f7ff)
        }
        banner.addChild(frame)

        // Top column header tag (never truncated, theme-accurate)
        if (animProgress >= 0.25) {
          const topLabelStr = isDuelColumn
            ? tplId === 'iron-fist'
              ? 'KO DUEL'
              : 'VS DUEL'
            : nudge
              ? `xNUDGE +${nudge.steps}`
              : isBookCol
                ? 'EXPAND'
                : sig === 'katana-xsplit'
                  ? 'xSPLIT WILD'
                  : 'WILD'
          const isWideTopTag = topLabelStr.length >= 9
          const topTag = new Text({
            text: topLabelStr,
            style: new TextStyle({
              fontFamily: '"Arial Black", Impact, Arial, sans-serif',
              fontSize: isWideTopTag
                ? Math.min(9.5, Math.max(7.5, cellW * 0.095))
                : Math.min(11, Math.max(8.5, cellW * 0.115)),
              fontWeight: '900',
              fill: 0xfff3bf,
              stroke: { color: 0x05080f, width: 3 },
              letterSpacing: isWideTopTag ? 0.45 : 0.8,
            }),
          })
          topTag.anchor.set(0.5)
          topTag.position.set(colX + cellW / 2, curY + 14)
          banner.addChild(topTag)
        }

        // VS Showdown mini clash strip above the multiplier medallion (STRICTLY for true duel-vs columns)
        if (isDuelColumn && showdown && animProgress >= 0.3) {
          const activeFighter =
            isDuelFlipping
              ? duelFlipStep % 2 === 0
                ? `${showdown.fighterLeft} ${showdown.leftMult}×`
                : `${showdown.fighterRight} ${showdown.rightMult}×`
              : `${showdown.leftMult}× vs ${showdown.rightMult}×`
          const clash = new Text({
            text: activeFighter,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: Math.min(10, Math.max(8.5, cellW * 0.105)),
              fontWeight: '900',
              fill: isDuelFlipping ? (duelFlipStep % 2 === 0 ? 0xfef08a : 0x7dd3fc) : 0xffd43b,
              stroke: { color: 0x05080f, width: 3 },
            }),
          })
          clash.anchor.set(0.5)
          clash.position.set(colX + cellW / 2, curY + curH - 52)
          banner.addChild(clash)
        }

        // Bold Slamming Ornate Multiplier Medallion at center-bottom of the vertical column banner
        if (animProgress >= 0.32) {
          const medT = Math.min(1, (animProgress - 0.32) / 0.34)
          const slamOvershoot = duelSlamRecoil > 0.02 ? duelSlamRecoil * (isDuelColumn ? 0.56 : 0.28) : 0
          const medScale = isDuelFlipping
            ? 1.08 + (duelFlipStep % 2 === 0 ? 0.12 : -0.05)
            : medT < 1
              ? 1.52 - 0.52 * easeOutBack(medT) + slamOvershoot
              : 1 + pulse * 0.05 + slamOvershoot
          let multVal = showdown?.winningMult ?? nudge?.multiplier ?? duelVal
          if (isDuelFlipping) {
            if (showdown) {
              const flipPool = [showdown.leftMult, showdown.rightMult, 2, 5, 10]
              multVal = flipPool[(duelFlipStep + col) % flipPool.length]
            } else {
              multVal = DUEL_FLIP_CYCLE[(duelFlipStep + col) % DUEL_FLIP_CYCLE.length]
            }
          }
          const medTextStr = multVal !== undefined ? `${multVal}×` : isBookCol ? (bookSym?.label ?? 'BOOK') : 'WILD'

          const med = new Container()
          med.position.set(colX + cellW / 2, curY + curH - 25)
          med.scale.set(medScale)

          const mw = Math.min(cellW - 8, Math.max(58, cellW * 0.78))
          const mh = 30
          const cut = 8
          const plate = new Graphics()
          // Concussive shockwave ring slamming around the winning multiplier medallion
          if (duelSlamRecoil > 0.02) {
            const invRecoil = 1 - duelSlamRecoil
            plate.circle(0, 0, Math.max(mw, mh) * (0.45 + invRecoil * 0.65))
            plate.stroke({ color: 0xfef08a, width: 3.6 * duelSlamRecoil + 0.8, alpha: duelSlamRecoil * 0.92 })
          }
          // Pulsing halo behind medallion (duel winner color for VS duels; theme rimPrimary for non-duel banners)
          plate.poly([
            -mw / 2 + cut, -mh / 2 - 3,
            mw / 2 - cut, -mh / 2 - 3,
            mw / 2 + 3, 0,
            mw / 2 - cut, mh / 2 + 3,
            -mw / 2 + cut, mh / 2 + 3,
            -mw / 2 - 3, 0,
          ])
          plate.fill({
            color: isDuelColumn ? (winnerIsTop ? 0xff6b35 : 0x38bdf8) : rimPrimary,
            alpha: 0.34 + pulse * 0.22,
          })

          // Ornate metallic shield plate
          plate.poly([
            -mw / 2 + cut, -mh / 2,
            mw / 2 - cut, -mh / 2,
            mw / 2, 0,
            mw / 2 - cut, mh / 2,
            -mw / 2 + cut, mh / 2,
            -mw / 2, 0,
          ])
          plate.fill({ color: 0x0d1322, alpha: 0.98 })
          plate.stroke({ color: 0xffd43b, width: 2.4, alpha: 0.98 })

          const medLabel = new Text({
            text: medTextStr,
            style: new TextStyle({
              fontFamily: '"Arial Black", Impact, Arial, sans-serif',
              fontSize: medTextStr.length >= 4 ? Math.min(13.5, cellW * 0.145) : Math.min(16, cellW * 0.175),
              fontWeight: '900',
              fill: 0xfff3bf,
              stroke: { color: 0x1a0b00, width: 3 },
              letterSpacing: 0.4,
            }),
          })
          medLabel.anchor.set(0.5)
          med.addChild(plate, medLabel)
          banner.addChild(med)
        }

        expandedWildLayer.addChild(banner)
      }
    }

    const renderTopTrackerBar = (trackerRow: string[] | undefined, mysteryRevealed: boolean) => {
      topTrackerContainer.removeChildren().forEach((child) => child.destroy({ children: true }))
      if (!hasTopTracker) return

      const barH = 30
      const barY = frameY - barH - 8
      const startCol = 1
      const barX = frameX + pad + startCol * (cellW + gap)
      const barW = 4 * cellW + 3 * gap

      const bg = new Graphics()
      bg.roundRect(barX - 4, barY - 2, barW + 8, barH + 4, 9)
      bg.fill({ color: atm.surfaceDeep, alpha: 0.90 })
      bg.stroke({
        color: mysteryRevealed ? 0xe28aff : atm.rim,
        width: mysteryRevealed ? 2.2 : 1.5,
        alpha: 0.94,
      })
      topTrackerContainer.addChild(bg)

      const row = trackerRow ?? []
      for (let i = 0; i < 4; i += 1) {
        const cx = barX + i * (cellW + gap)
        const cellG = new Graphics()
        cellG.roundRect(cx, barY, cellW, barH, 6)
        cellG.fill({ color: mysteryRevealed ? 0x3b1d5a : 0x09101d, alpha: 0.78 })
        cellG.stroke({ color: mysteryRevealed ? 0xf5d0fe : atm.glow, width: 1, alpha: 0.65 })
        topTrackerContainer.addChild(cellG)

        const symId = row[i]
        const sym = template.symbols.find((s) => s.id === symId) ?? template.symbols[i % template.symbols.length]
        const texKey = getSymbolTextureKey(sym)
        const tex = loadedTextures.get(texKey)
        if (tex) {
          const sp = new Sprite(tex)
          sp.anchor.set(0.5)
          const sc = Math.min((cellW - 8) / Math.max(1, tex.width), (barH - 4) / Math.max(1, tex.height))
          sp.scale.set(sc)
          sp.position.set(cx + cellW / 2, barY + barH / 2)
          topTrackerContainer.addChild(sp)
        } else {
          const txt = new Text({
            text: sym.label,
            style: new TextStyle({
              fontFamily: 'Arial, sans-serif',
              fontSize: 10,
              fontWeight: '800',
              fill: atm.highlight,
            }),
          })
          txt.anchor.set(0.5)
          txt.position.set(cx + cellW / 2, barY + barH / 2)
          topTrackerContainer.addChild(txt)
        }
      }
    }

    /**
     * Renders bespoke 3D Golden Book page-turn flip banner (Scarab Spin / Tome of Life)
     * and Slamming Mystery Doors reveal (Phoenix / Mansion Megaways).
     */
    const renderSpecialRevealAccents = (
      result: SlotEvaluation | null,
      allStopped: boolean,
      postStopElapsed: number,
    ) => {
      specialRevealLayer.removeChildren().forEach((c) => c.destroy({ children: true }))
      if (!allStopped || !result) return

      // 1. Animated 3D Golden Book Page-Turn Flip Banner (Scarab Spin & Tome of Life)
      if (
        template.signatureMechanic === 'book-expand' &&
        postStopElapsed < 0.95 &&
        ((result.bookExpandedReels && result.bookExpandedReels.length > 0) || result.bonusTriggered)
      ) {
        const u = Math.min(1, postStopElapsed / 0.85)
        const fadeOut = u > 0.78 ? Math.max(0, 1 - (u - 0.78) / 0.22) : 1
        const bookCx = frameX + frameW / 2
        const bookCy = frameY + frameH * 0.42
        const bw = 116
        const bh = 74

        const book = new Container()
        book.position.set(bookCx, bookCy)
        book.alpha = fadeOut
        book.scale.set(u < 0.2 ? 0.7 + (u / 0.2) * 0.35 : 1.05)

        const g = new Graphics()
        // Golden radial glow behind book
        g.circle(0, 0, 74)
        g.fill({ color: 0xfbcd5b, alpha: 0.24 * fadeOut })
        // Left & right open golden pages
        g.roundRect(-bw / 2, -bh / 2, bw / 2 - 2, bh, 6)
        g.roundRect(2, -bh / 2, bw / 2 - 2, bh, 6)
        g.fill({ color: 0xfef3c7, alpha: 0.96 })
        g.stroke({ color: 0xd97706, width: 2.5, alpha: 0.98 })
        // Spine
        g.roundRect(-3, -bh / 2 - 2, 6, bh + 4, 3)
        g.fill({ color: 0x92400e, alpha: 0.98 })

        // Turning 3D page flipping across the spine
        const pagePhase = (u * 2.2) % 1
        const pageScaleX = Math.cos(pagePhase * Math.PI)
        const page = new Graphics()
        page.roundRect(0, -bh / 2 + 2, bw / 2 - 4, bh - 4, 4)
        page.fill({ color: 0xfffbeb, alpha: 0.95 })
        page.stroke({ color: 0xf59e0b, width: 1.5, alpha: 0.95 })
        page.scale.x = pageScaleX

        book.addChild(g, page)

        // Special symbol emblem centered over open book
        const bookSymId = bookSpecialPropRef.current ?? result.bookSpecialSymbolId
        const sym = bookSymId ? template.symbols.find((s) => s.id === bookSymId) : null
        const tex = sym ? loadedTextures.get(getSymbolTextureKey(sym)) : null
        if (tex) {
          const sp = new Sprite(tex)
          sp.anchor.set(0.5)
          const sc = Math.min(44 / Math.max(1, tex.width), 44 / Math.max(1, tex.height))
          sp.scale.set(sc)
          sp.position.set(bw * 0.24, 0)
          book.addChild(sp)
        }
        specialRevealLayer.addChild(book)
      }

      // 2. Slamming Mystery Doors Reveal (Phoenix Megaways & Mansion Megaways)
      if (
        template.signatureMechanic === 'megaways-tracker' &&
        result.mysteryRevealedSymbolId &&
        postStopElapsed < 0.72
      ) {
        const u = Math.min(1, postStopElapsed / 0.56)
        const openEase = 1 - Math.pow(1 - u, 3)
        const doorAlpha = u > 0.8 ? Math.max(0, 1 - (u - 0.8) / 0.2) : 0.95
        const doorColor = template.id === 'mansion-megaways' ? 0x2a1647 : 0x451a0a
        const doorTrim = template.id === 'mansion-megaways' ? 0xe28aff : 0xffbd54

        const g = new Graphics()
        const barY = frameY - 38
        const barH = 30
        const barX = frameX + pad + cellW + gap
        const barW = 4 * cellW + 3 * gap
        const halfW = (barW / 2) * (1 - openEase * 0.88)

        if (halfW > 4) {
          // Left slamming shutter door
          g.roundRect(barX, barY, halfW, barH, 5)
          g.fill({ color: doorColor, alpha: doorAlpha })
          g.stroke({ color: doorTrim, width: 1.8, alpha: doorAlpha })
          // Right slamming shutter door
          g.roundRect(barX + barW - halfW, barY, halfW, barH, 5)
          g.fill({ color: doorColor, alpha: doorAlpha })
          g.stroke({ color: doorTrim, width: 1.8, alpha: doorAlpha })
          // Light burst spilling through the widening gap
          const gapW = barW - halfW * 2
          if (gapW > 4) {
            g.rect(barX + halfW, barY, gapW, barH)
            g.fill({ color: doorTrim, alpha: (1 - openEase) * 0.45 })
          }
        }
        specialRevealLayer.addChild(g)
      }
    }

    const renderSignatureOverlays = (
      result: SlotEvaluation | null,
      heights: number[],
      allStopped: boolean,
      clock: number,
      postStopElapsed: number,
      maxKatanaCols?: number,
    ) => {
      signatureGfx.clear()
      const sig = template.signatureMechanic
      const pulse = 0.5 + 0.5 * Math.sin(clock * 6)

      const expandedColsSet = new Set<number>(
        allStopped && result
          ? [
              ...(result.expandedWildReels ?? []),
              ...(result.duelShowdowns?.map((d) => d.column) ?? []),
              ...(result.duelMultipliers?.map((d) => d.column) ?? []),
              ...(result.nudgeReels?.map((n) => n.column) ?? []),
              ...(result.bookExpandedReels ?? []),
            ]
          : [],
      )

      const spotsMap = activeSpotsPropRef.current ?? result?.multiplierSpots ?? null
      const rawLanterns = roamingWildsPropRef.current ?? result?.roamingWilds ?? []
      const visibleLanterns = rawLanterns.filter((l) => !expandedColsSet.has(l.col))
      const wheelMult = allStopped ? result?.bonusWheelMultiplier : undefined
      const sandstorm = Boolean(allStopped && result?.sandstormTriggered)

      const nonExpandedSplitCells = result?.splitCells?.filter((s) => !expandedColsSet.has(s.col))
      const visibleSplitCells =
        nonExpandedSplitCells && typeof maxKatanaCols === 'number'
          ? (() => {
              const sortedCols = Array.from(new Set(nonExpandedSplitCells.map((s) => s.col))).sort((a, b) => a - b)
              const allowedCols = new Set(sortedCols.slice(0, Math.max(0, maxKatanaCols)))
              return nonExpandedSplitCells.filter((s) => allowedCols.has(s.col))
            })()
          : nonExpandedSplitCells

      const nextKey = [
        sig,
        allStopped ? '1' : '0',
        Array.from(expandedColsSet).sort((a, b) => a - b).join(','),
        spotsMap ? Object.entries(spotsMap).map(([k, v]) => `${k}=${v}`).join(',') : '',
        result?.collectorTrail?.rescueType ?? '',
        visibleLanterns.map((l) => `${l.col}:${l.row}:${l.multiplier}`).join(','),
        visibleSplitCells?.map((s) => `${s.col}:${s.row}:${s.splitFactor}:${s.direction}`).join(',') ?? '',
        result?.syncedReels?.join(',') ?? '',
        wheelMult ?? '',
        sandstorm ? '1' : '0',
        result?.topTrackerRow?.join(',') ?? '',
        result?.mysteryRevealedSymbolId ?? '',
        result?.jumpingWilds?.map((w) => `${w.col}:${w.row}:${w.multiplier}`).join(',') ?? '',
        result?.unlockedRows ?? '',
        result?.goldPlatedCells?.map(([c, r]) => `${c}:${r}`).join(',') ?? '',
        result?.lanternTrail?.currentMultiplier ?? '',
      ].join('|')

      const rebuildCards = nextKey !== lastSignatureKey
      if (rebuildCards) {
        lastSignatureKey = nextKey
        signatureCards.removeChildren().forEach((c) => c.destroy({ children: true }))
        renderTopTrackerBar(result?.topTrackerRow, Boolean(allStopped && result?.mysteryRevealedSymbolId))

        // Prism Pop: render glowing rainbow multiplier badges on active Jumping Wilds
        if (sig === 'cluster-jumping-wilds' && result?.jumpingWilds?.length) {
          for (const jw of result.jumpingWilds) {
            const { cx, cy } = getCellCenter(jw.col, jw.row, heights)
            const badge = new Container()
            const pill = new Graphics()
            pill.roundRect(-22, -11, 44, 22, 11)
            pill.fill({ color: 0x0b1024, alpha: 0.92 })
            pill.stroke({ color: jw.multiplier >= 4 ? 0xfef08a : 0x38bdf8, width: 2, alpha: 0.96 })
            const txt = new Text({
              text: `${jw.multiplier}×`,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 11,
                fontWeight: '900',
                fill: jw.multiplier >= 4 ? 0xfef08a : 0x7dd3fc,
              }),
            })
            txt.anchor.set(0.5)
            badge.addChild(pill, txt)
            badge.position.set(cx, cy + cellH * 0.28)
            signatureCards.addChild(badge)
          }
        }

        // Obsidian Shatter: render metallic steel lock bars over locked bottom rows (>= unlockedRows)
        if (sig === 'xbomb-row-shatter') {
          const unlocked = result?.unlockedRows ?? template.minRows ?? 3
          const maxR = template.maxRows ?? 6
          if (unlocked < maxR) {
            const winX = frameX + pad
            const winW = frameW - pad * 2
            for (let r = unlocked; r < maxR; r += 1) {
              const lockY = frameY + pad + r * (cellH + gap)
              const lockBar = new Graphics()
              lockBar.roundRect(winX + 4, lockY + 2, winW - 8, Math.max(12, cellH - 4), 8)
              lockBar.fill({ color: 0x0c0e14, alpha: 0.84 })
              lockBar.stroke({ color: 0x475569, width: 1.6, alpha: 0.8 })
              const lockTxt = new Text({
                text: `LOCKED STEEL ROW ${r + 1} · SHATTER WITH WIN OR xBOMB`,
                style: new TextStyle({
                  fontFamily: '"Arial Black", Arial, sans-serif',
                  fontSize: Math.max(8.5, Math.min(11, cellH * 0.24)),
                  fontWeight: '900',
                  fill: 0x94a3b8,
                  letterSpacing: 1.1,
                }),
              })
              lockTxt.anchor.set(0.5)
              lockTxt.position.set(winX + winW / 2, lockY + cellH / 2)
              const rowWrap = new Container()
              rowWrap.addChild(lockBar, lockTxt)
              signatureCards.addChild(rowWrap)
            }
          }
        }

        // Jade Qipao Ways: render subtle Imperial Lantern Trail badge on Gold-Plated middle reel cells
        if (sig === 'gold-plated-ways' && result?.goldPlatedCells?.length) {
          for (const [gc, gr] of result.goldPlatedCells) {
            const dynH = getColumnCellHeight(gc, heights)
            const gx = frameX + pad + gc * (cellW + gap)
            const gy = frameY + pad + gr * (dynH + gap)
            const tag = new Text({
              text: 'GOLD',
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 7.5,
                fontWeight: '900',
                fill: 0x1a0e00,
                letterSpacing: 0.6,
              }),
            })
            tag.anchor.set(0.5)
            tag.position.set(gx + cellW - 18, gy + 9)
            signatureCards.addChild(tag)
          }
        }
      }

      // 0. GOLD-PLATED SHIMMERING BORDER FRAMES & SPECULAR SHEEN (Jade Qipao Ways)
      if (sig === 'gold-plated-ways' && result?.goldPlatedCells?.length) {
        for (const [gc, gr] of result.goldPlatedCells) {
          const dynH = getColumnCellHeight(gc, heights)
          const gx = frameX + pad + gc * (cellW + gap)
          const gy = frameY + pad + gr * (dynH + gap)
          // Ornate glowing gold-plated outer & inner border frame
          signatureGfx.roundRect(gx + 1, gy + 1, cellW - 2, dynH - 2, 10)
          signatureGfx.fill({ color: 0xffd43b, alpha: 0.14 + pulse * 0.08 })
          signatureGfx.stroke({ color: 0xffd43b, width: 2.6 + pulse * 0.8, alpha: 0.86 + pulse * 0.14 })
          signatureGfx.roundRect(gx + 3.5, gy + 3.5, cellW - 7, dynH - 7, 8)
          signatureGfx.stroke({ color: 0xfff3bf, width: 1.1, alpha: 0.62 + pulse * 0.25 })
          // Top-right gold stamp pill
          signatureGfx.roundRect(gx + cellW - 33, gy + 3, 30, 12, 5)
          signatureGfx.fill({ color: 0xffd43b, alpha: 0.96 })
          // Animated diagonal gold specular sheen sweeping across every Gold-Plated tile
          if (!reducedMotionRef.current) {
            const span = cellW + dynH
            const band = Math.min(cellW, dynH) * 0.28
            const rawCyc = (clock * 1.1 - gc * 0.19 - gr * 0.13) % 1.9
            const cyc = rawCyc < 0 ? rawCyc + 1.9 : rawCyc
            if (cyc < 0.82) {
              const u = cyc / 0.82
              const env = Math.sin(u * Math.PI)
              const cPos = -band * 0.5 + u * (span + band)
              drawClippedDiagonalGleam(
                signatureGfx,
                gx + 3,
                gy + 3,
                cellW - 6,
                dynH - 6,
                cPos - band * 0.5,
                cPos + band * 0.5,
                0xfff3bf,
                0.22 * env,
              )
            }
          }
        }
      }

      // 1. FISHERMAN COLLECTOR BEAMS & RESCUE BANNER (River Catcher, Bass Bayou)
      if (sig === 'collector-trail') {
        if (allStopped && result && result.collectorTotal > 0 && result.collectedValues.length > 0) {
          const targetY = Math.min(height - 15, frameY + frameH + 17)
          for (const item of result.collectedValues) {
            const { cx, cy } = getCellCenter(item.column, item.row, heights)
            signatureGfx.moveTo(cx, cy)
            signatureGfx.lineTo(frameX + frameW / 2, targetY)
            signatureGfx.stroke({ color: 0x65e0b0, width: 2.2 + pulse * 1.4, alpha: 0.38 + pulse * 0.34 })
            signatureGfx.circle(cx, cy, 5 + pulse * 3)
            signatureGfx.fill({ color: 0xffd24d, alpha: 0.42 + pulse * 0.32 })
          }
        }
        if (rebuildCards && allStopped && result?.collectorTrail?.rescueTriggered) {
          const rescueLbl = result.collectorTrail.rescueType === 'dynamite' ? 'DYNAMITE RESCUE!' : 'HOOK RESCUE!'
          const badge = new Text({
            text: rescueLbl,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 13.5,
              fontWeight: '900',
              fill: 0xfff3b0,
              stroke: { color: 0x052e16, width: 4 },
            }),
          })
          badge.anchor.set(0.5)
          badge.position.set(frameX + frameW / 2, Math.max(18, frameY - 14))
          signatureCards.addChild(badge)
        }
      }

      // 2. MULTIPLIER SPOTS (Gummy Drops, Coop Cluck)
      if (sig === 'multiplier-spots' && spotsMap) {
        for (const [key, mult] of Object.entries(spotsMap)) {
          const [cStr, rStr] = key.split(':')
          const col = Number(cStr)
          const row = Number(rStr)
          if (!Number.isFinite(col) || !Number.isFinite(row)) continue
          const dynH = getColumnCellHeight(col, heights)
          const x = frameX + pad + col * (cellW + gap)
          const y = frameY + pad + row * (dynH + gap)
          const pal = spotHeatPalette(mult)

          signatureGfx.roundRect(x + 1, y + 1, cellW - 2, dynH - 2, 9)
          signatureGfx.fill({ color: pal.bg, alpha: 0.20 + pulse * 0.09 })
          signatureGfx.stroke({ color: pal.stroke, width: 2, alpha: 0.78 + pulse * 0.22 })

          const pillW = mult >= 100 ? 36 : 30
          signatureGfx.roundRect(x + cellW - pillW - 3, y + 3, pillW, 16, 6)
          signatureGfx.fill({ color: pal.bg, alpha: 0.96 })
          signatureGfx.stroke({ color: pal.stroke, width: 1.2, alpha: 0.95 })

          if (rebuildCards) {
            const st = new Text({
              text: `${mult}×`,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 9.5,
                fontWeight: '900',
                fill: pal.text,
              }),
            })
            st.anchor.set(0.5)
            st.position.set(x + cellW - pillW / 2 - 3, y + 11)
            signatureCards.addChild(st)
          }
        }
      }

      // 3. ENHANCED KATANA xSPLIT: Crescent Slash Arcs + Visibly Split Twin/Quad Mini-Symbols!
      if (sig === 'katana-xsplit' && allStopped && result && visibleSplitCells?.length) {
        for (const sc of visibleSplitCells) {
          if (expandedColsSet.has(sc.col)) continue
          const dynH = getColumnCellHeight(sc.col, heights)
          const x = frameX + pad + sc.col * (cellW + gap)
          const y = frameY + pad + sc.row * (dynH + gap)

          // Rebuilt split twin/quad mini-symbols inside sliced cells
          if (rebuildCards) {
            const splitContainer = new Container()
            const splitMask = new Graphics()
            splitMask.roundRect(x + 2, y + 2, cellW - 4, dynH - 4, 8)
            splitMask.fill(0xffffff)

            const splitBg = new Graphics()
            splitBg.roundRect(x + 2, y + 2, cellW - 4, dynH - 4, 8)
            splitBg.fill({ color: 0x061426, alpha: 0.86 })
            splitBg.stroke({ color: 0x38bdf8, width: 2, alpha: 0.95 })
            splitContainer.addChild(splitMask, splitBg)

            const symId = result.grid[sc.col]?.[sc.row]
            const sym = template.symbols.find((s) => s.id === symId) ?? template.symbols[0]
            const tex = loadedTextures.get(getSymbolTextureKey(sym))

            if (tex) {
              const positions: Array<[number, number]> =
                sc.splitFactor >= 4
                  ? [
                      [x + cellW * 0.28, y + dynH * 0.28],
                      [x + cellW * 0.72, y + dynH * 0.28],
                      [x + cellW * 0.28, y + dynH * 0.72],
                      [x + cellW * 0.72, y + dynH * 0.72],
                    ]
                  : sc.direction === 'diagonal'
                    ? [
                        [x + cellW * 0.30, y + dynH * 0.30],
                        [x + cellW * 0.70, y + dynH * 0.70],
                      ]
                    : [
                        [x + cellW * 0.50, y + dynH * 0.28],
                        [x + cellW * 0.50, y + dynH * 0.72],
                      ]
              const miniFrac = sc.splitFactor >= 4 ? 0.42 : 0.48
              for (const [mx, my] of positions) {
                const mini = new Sprite(tex)
                mini.anchor.set(0.5)
                const ms = Math.min((cellW * miniFrac) / Math.max(1, tex.width), (dynH * miniFrac) / Math.max(1, tex.height))
                mini.scale.set(ms)
                mini.position.set(mx, my)
                mini.mask = splitMask
                splitContainer.addChild(mini)
              }
            }

            // Crisp glowing ×2 / ×4 split badge
            const badgeBg = new Graphics()
            badgeBg.roundRect(x + 3, y + 3, 29, 17, 6)
            badgeBg.fill({ color: 0x0284c7, alpha: 0.98 })
            badgeBg.stroke({ color: 0xe0f2fe, width: 1.4, alpha: 0.98 })
            const spTxt = new Text({
              text: `×${sc.splitFactor}`,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 10,
                fontWeight: '900',
                fill: 0xffffff,
              }),
            })
            spTxt.anchor.set(0.5)
            spTxt.position.set(x + 17.5, y + 11.5)
            splitContainer.addChild(badgeBg, spTxt)
            signatureCards.addChild(splitContainer)
          }

          // Full-frame diagonal katana slash beams with cyan & violet spectral after-images slicing xSplit cells
          const cx = x + cellW * 0.5
          const cy = y + dynH * 0.5
          const isGhostblade = template.id === 'ghostblade-strike'
          const primarySlashColor = isGhostblade ? 0xc084fc : 0x38bdf8
          const afterImageColor = isGhostblade ? 0x38bdf8 : 0xc084fc
          const slashFresh = Math.max(0.28, 1 - Math.min(1, postStopElapsed / 1.15) * 0.65)
          const slope = sc.direction === 'diagonal' ? -0.36 : -0.14
          const beamX1 = frameX - 20
          const beamY1 = Math.max(frameY - 12, Math.min(frameY + frameH + 12, cy - (cx - beamX1) * slope))
          const beamX2 = frameX + frameW + 20
          const beamY2 = Math.max(frameY - 12, Math.min(frameY + frameH + 12, cy + (beamX2 - cx) * slope))

          // Cyan & violet parallel after-image slash echoes spanning the full reel frame
          signatureGfx.moveTo(beamX1, beamY1 - 7)
          signatureGfx.lineTo(beamX2, beamY2 - 7)
          signatureGfx.stroke({ color: afterImageColor, width: (7.5 + pulse * 2.5) * slashFresh, alpha: (0.28 + pulse * 0.16) * slashFresh, cap: 'round' })

          signatureGfx.moveTo(beamX1, beamY1 + 6)
          signatureGfx.lineTo(beamX2, beamY2 + 6)
          signatureGfx.stroke({ color: primarySlashColor, width: (6 + pulse * 2) * slashFresh, alpha: (0.26 + pulse * 0.18) * slashFresh, cap: 'round' })

          // Full-frame primary glowing katana beam + razor white steel core
          signatureGfx.moveTo(beamX1, beamY1)
          signatureGfx.lineTo(beamX2, beamY2)
          signatureGfx.stroke({ color: primarySlashColor, width: (10 + pulse * 3) * slashFresh, alpha: (0.40 + pulse * 0.22) * slashFresh, cap: 'round' })
          signatureGfx.moveTo(beamX1, beamY1)
          signatureGfx.lineTo(beamX2, beamY2)
          signatureGfx.stroke({ color: 0xffffff, width: 2.6 * slashFresh + 0.6, alpha: (0.84 + pulse * 0.14) * slashFresh, cap: 'round' })

          // Local sweeping crescent arc & electric blade sparks right across the sliced cell
          const sx1 = x - 4
          const sy1 = sc.direction === 'diagonal' ? y + dynH + 2 : y + dynH / 2
          const sx2 = x + cellW + 4
          const sy2 = sc.direction === 'diagonal' ? y - 2 : y + dynH / 2
          const cpx = x + cellW * 0.52
          const cpy = (sy1 + sy2) * 0.5 - (sc.direction === 'diagonal' ? 14 : 11)

          signatureGfx.moveTo(sx1, sy1)
          signatureGfx.quadraticCurveTo(cpx, cpy, sx2, sy2)
          signatureGfx.stroke({ color: primarySlashColor, width: 8 + pulse * 3, alpha: 0.36 + pulse * 0.24, cap: 'round' })

          signatureGfx.moveTo(sx1, sy1)
          signatureGfx.quadraticCurveTo(cpx, cpy, sx2, sy2)
          signatureGfx.stroke({ color: 0xffffff, width: 2.6, alpha: 0.98, cap: 'round' })

          // Electric blade sparks at slash endpoints
          signatureGfx.circle(sx2 - 2, sy2 + 1, 3 + pulse * 2)
          signatureGfx.fill({ color: 0xe0f2fe, alpha: 0.88 })
          signatureGfx.circle(sx1 + 2, sy1 - 1, 2.4 + pulse * 1.4)
          signatureGfx.fill({ color: afterImageColor, alpha: 0.78 })
        }
      }

      // 4. ROAMING SPIRIT LANTERNS (Miko Spirit)
      if (sig === 'roaming-lanterns' && visibleLanterns.length > 0) {
        const bob = Math.sin(clock * 4.2) * 3.5
        for (const lantern of visibleLanterns) {
          if (expandedColsSet.has(lantern.col)) continue
          const { cx, cy, dynH } = getCellCenter(lantern.col, lantern.row, heights)
          const ly = cy + bob
          signatureGfx.circle(cx, ly, Math.min(cellW, dynH) * 0.38)
          signatureGfx.fill({ color: 0xff8db4, alpha: 0.18 + pulse * 0.10 })
          signatureGfx.stroke({ color: 0xffe6f0, width: 2.2, alpha: 0.92 })

          signatureGfx.roundRect(cx - 22, ly + dynH * 0.18, 44, 16, 8)
          signatureGfx.fill({ color: 0xbe185d, alpha: 0.96 })
          signatureGfx.stroke({ color: 0xffe6f0, width: 1.2, alpha: 0.92 })

          if (rebuildCards) {
            const lt = new Text({
              text: `${lantern.multiplier}× WILD`,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 8.5,
                fontWeight: '900',
                fill: 0xfff5f8,
              }),
            })
            lt.anchor.set(0.5)
            lt.position.set(cx, cy + dynH * 0.18 + 8)
            signatureCards.addChild(lt)
          }
        }
      }

      // 5. THUNDER SYNC RAILS (Storm Banner)
      if (sig === 'thunder-sync' && result?.syncedReels && result.syncedReels.length >= 2) {
        const minCol = Math.min(...result.syncedReels)
        const maxCol = Math.max(...result.syncedReels)
        const sx1 = frameX + pad + minCol * (cellW + gap) - 3
        const sx2 = frameX + pad + maxCol * (cellW + gap) + cellW + 3
        const sy1 = frameY + pad - 3
        const sy2 = frameY + frameH - pad + 3
        const boltSeed = Math.floor(clock * 20)

        signatureGfx.roundRect(sx1, sy1, sx2 - sx1, sy2 - sy1, 12)
        signatureGfx.stroke({ color: 0x58b8ff, width: 3.5, alpha: 0.55 + pulse * 0.4 })
        drawLightningBolt(signatureGfx, sx1 + 4, sy1, sx2 - 4, sy1, boltSeed, 4.5, 0.92, 0x58b8ff, 0xe8f7ff)
        drawLightningBolt(signatureGfx, sx1 + 4, sy2, sx2 - 4, sy2, boltSeed + 17, 4.5, 0.92, 0x58b8ff, 0xe8f7ff)

        if (rebuildCards) {
          const syncTxt = new Text({
            text: `SYNCED ×${result.syncedReels.length}`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 10.5,
              fontWeight: '900',
              fill: 0xe8f7ff,
              stroke: { color: 0x071323, width: 3.5 },
            }),
          })
          syncTxt.anchor.set(0.5)
          syncTxt.position.set((sx1 + sx2) / 2, sy1 + 12)
          signatureCards.addChild(syncTxt)
        }
      }

      // 6. VEGAS BONUS MULTIPLIER WHEEL (Bars)
      if (sig === 'vegas-wheel' && wheelMult && allStopped) {
        const cx = frameX + frameW / 2
        const cy = frameY + frameH / 2
        const r = Math.min(78, Math.min(frameW, frameH) * 0.28)
        const spinPhase = Math.max(0, 1 - postStopElapsed / 0.58)
        const rot = spinPhase * spinPhase * Math.PI * 5.5

        signatureGfx.circle(cx, cy, r + 10)
        signatureGfx.fill({ color: 0x09040b, alpha: 0.90 })
        signatureGfx.stroke({ color: 0xffd166, width: 3.8, alpha: 0.98 })

        const count = VEGAS_WHEEL_WEDGES.length
        for (let i = 0; i < count; i += 1) {
          const a0 = rot + (i / count) * Math.PI * 2
          const a1 = rot + ((i + 1) / count) * Math.PI * 2
          signatureGfx.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r)
          signatureGfx.arc(cx, cy, r, a0, a1)
          signatureGfx.lineTo(cx, cy)
          signatureGfx.closePath()
          signatureGfx.fill({ color: i % 2 === 0 ? 0x3b1224 : 0x5c1836, alpha: 0.95 })
          signatureGfx.stroke({ color: 0xffd166, width: 1.4, alpha: 0.8 })
        }

        // Deflecting pointer ticker at top
        const tickKick = spinPhase > 0.05 ? Math.sin(spinPhase * 42) * 3.5 : 0
        signatureGfx.poly([cx + tickKick, cy - r + 5, cx - 7, cy - r - 12, cx + 7, cy - r - 12])
        signatureGfx.fill({ color: 0xfff0bc, alpha: 0.98 })

        signatureGfx.circle(cx, cy, r * 0.46)
        signatureGfx.fill({ color: 0xffd166, alpha: 0.98 })
        signatureGfx.stroke({ color: 0xffffff, width: 2.2, alpha: 0.96 })

        if (rebuildCards) {
          const wt = new Text({
            text: `WHEEL\n${wheelMult}×`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 13.5,
              fontWeight: '900',
              fill: 0x1a0812,
              align: 'center',
            }),
          })
          wt.anchor.set(0.5)
          wt.position.set(cx, cy)
          signatureCards.addChild(wt)
        }
      }

      // 7. SANDSTORM CHAIN SWEEP (Mummy Cascade)
      if (sig === 'sandstorm-chain' && sandstorm) {
        const sweepX = frameX + ((clock * 420) % Math.max(1, frameW))
        for (let i = 0; i < 6; i += 1) {
          const sy = frameY + 24 + i * ((frameH - 48) / 5)
          signatureGfx.moveTo(frameX + 12, sy)
          signatureGfx.bezierCurveTo(
            frameX + frameW * 0.35, sy - 16 + Math.sin(clock * 8 + i) * 10,
            frameX + frameW * 0.65, sy + 16 - Math.sin(clock * 8 + i) * 10,
            frameX + frameW - 12, sy,
          )
          signatureGfx.stroke({ color: 0xffb35b, width: 3.5, alpha: 0.25 + pulse * 0.22 })
        }
        signatureGfx.roundRect(sweepX - 28, frameY + 6, 56, frameH - 12, 16)
        signatureGfx.fill({ color: 0xf57c4a, alpha: 0.08 })

        if (rebuildCards) {
          const st = new Text({
            text: 'SANDSTORM CHAIN RESCUE!',
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 12.5,
              fontWeight: '900',
              fill: 0xffe0a4,
              stroke: { color: 0x1c0d05, width: 4 },
            }),
          })
          st.anchor.set(0.5)
          st.position.set(frameX + frameW / 2, Math.max(18, frameY - 14))
          signatureCards.addChild(st)
        }
      }

      renderSpecialRevealAccents(result, allStopped, postStopElapsed)
    }

    const renderSymbols = (
      grid: string[][],
      heights: number[],
      isSpinning: boolean,
      stopped: boolean[],
      activeResult: SlotEvaluation | null,
      activeWinningCells?: Array<[number, number]>,
      cascadeVis?: CascadeVisualState,
      coinLockProgress = 1,
      columnSquish?: number[],
      maxVisibleCoins?: number,
      teaseActive = false,
      columnLandingScaleX?: number[],
      columnLandingScaleY?: number[],
    ) => {
      const winList = activeWinningCells ?? activeResult?.winningCells ?? []
      const winSet = new Set(winList.map(([x, y]) => `${x}:${y}`))
      const expandedSet = new Set(!isSpinning && stopped.every(Boolean) ? (activeResult?.expandedWildReels ?? []) : [])

      const collectorMap = new Map<string, { value: number; modifier?: HoldAndWinCoin['modifier'] }>()
      const liveHw = holdAndWinPropRef.current ?? activeResult?.holdAndWin
      if (liveHw && liveHw.lockedCoins.length > 0 && (!isSpinning || Boolean(holdAndWinPropRef.current))) {
        const limit =
          typeof maxVisibleCoins === 'number' && !holdAndWinPropRef.current
            ? Math.max(0, maxVisibleCoins)
            : liveHw.lockedCoins.length
        liveHw.lockedCoins.slice(0, limit).forEach((c) => collectorMap.set(`${c.col}:${c.row}`, { value: c.value, modifier: c.modifier }))
      } else if (!isSpinning && stopped.every(Boolean) && activeResult?.collectedValues.length) {
        const limit = typeof maxVisibleCoins === 'number' ? Math.max(0, maxVisibleCoins) : activeResult.collectedValues.length
        activeResult.collectedValues.slice(0, limit).forEach((c) => collectorMap.set(`${c.column}:${c.row}`, { value: c.value }))
      }

      for (let columnIndex = 0; columnIndex < template.reels; columnIndex += 1) {
        if (isSpinning && !stopped[columnIndex]) continue
        const bufCell = columnBufferCells[columnIndex]
        if (bufCell && bufCell.container.visible) {
          bufCell.container.visible = false
        }
        const colCells = columnViews[columnIndex]
        if (!colCells) continue
        const activeRows = Math.min(heights[columnIndex] ?? template.rows, colCells.length)
        const dynamicCellH = getColumnCellHeight(columnIndex, heights)
        const column = grid[columnIndex] ?? []
        const squish = columnSquish?.[columnIndex] ?? 0
        const landSx = columnLandingScaleX?.[columnIndex] ?? 1
        const landSy = columnLandingScaleY?.[columnIndex] ?? 1

        for (let rowIndex = 0; rowIndex < colCells.length; rowIndex += 1) {
          const cell = colCells[rowIndex]
          if (rowIndex >= activeRows) {
            cell.container.visible = false
            continue
          }
          cell.container.visible = true
          const cellKey = `${columnIndex}:${rowIndex}`
          const dropPx = cascadeVis?.dropOffsets.get(cellKey) ?? 0
          const dropBounce = cascadeVis?.dropBounceScale?.get(cellKey) ?? 0
          const isPulseCell = Boolean(cascadeVis?.pulseCells.has(cellKey))

          cell.container.pivot.set(cellW / 2, dynamicCellH / 2)
          cell.container.position.set(cellW / 2, rowIndex * (dynamicCellH + gap) + dynamicCellH / 2 - dropPx)

          if (isPulseCell) {
            const ps = cascadeVis?.pulseScale ?? 1
            cell.container.scale.set(isJellySlot ? ps * 1.04 : ps, isJellySlot ? ps * 0.96 : ps)
          } else if (Math.abs(dropBounce) > 0.002) {
            cell.container.scale.set(1 + dropBounce * 0.06, 1 - dropBounce * 0.075)
          } else if (Math.abs(landSx - 1) > 0.001 || Math.abs(landSy - 1) > 0.001) {
            cell.container.scale.set(landSx, landSy)
          } else if (isJellySlot && Math.abs(squish) > 0.002) {
            cell.container.scale.set(1 + squish * 0.09, 1 - squish * 0.08)
          } else {
            cell.container.scale.set(1, 1)
          }
          const symbolId = column[rowIndex]
          const symbol = template.symbols.find((item) => item.id === symbolId) ?? template.symbols[rowIndex % template.symbols.length]
          cell.symbolKind = symbol.kind
          cell.isLiving = isLivingSymbol(symbol)
          cell.isImpact = isImpactSymbol(symbol)
          let colHasScatter = false
          if (teaseActive && isSpinning && stopped[columnIndex]) {
            for (let r = 0; r < activeRows; r += 1) {
              const s = template.symbols.find((item) => item.id === column[r])
              if (s?.kind === 'scatter') {
                colHasScatter = true
                break
              }
            }
          }
          // Non-scatter columns smoothly lerp columnContainer.alpha -> 0.70; scatter columns stay full 1.0 with subtle non-scatter tint
          const dimCellInScatterCol = Boolean(teaseActive && isSpinning && stopped[columnIndex] && colHasScatter && symbol.kind !== 'scatter')
          cell.art.tint = dimCellInScatterCol ? 0xb8c4d9 : 0xffffff
          cell.panel.tint = dimCellInScatterCol ? 0xc6d0e0 : 0xffffff
          const baseAlpha = isPulseCell ? (cascadeVis?.pulseAlpha ?? 1) : dimCellInScatterCol ? 0.82 : 1
          cell.container.alpha = baseAlpha * (isPulseCell ? 1 : cell.focusAlpha)
          const highlight = !isSpinning && stopped.every(Boolean) && showSettledWinPulse && winSet.has(cellKey)
          const isExpandedCol = expandedSet.has(columnIndex)

          const specialGlow = symbol.kind !== 'regular' ? (symbol.glowColor ?? symbol.color) : undefined
          cell.label.text = symbol.label
          drawCell(
            cell,
            symbolColor(rowIndex + columnIndex),
            highlight,
            cellW,
            dynamicCellH,
            atm.rim,
            isExpandedCol,
            isPulseCell,
            specialGlow,
          )
          cell.art.position.set(cellW / 2, dynamicCellH / 2)
          cell.label.position.set(cellW / 2, dynamicCellH / 2)
          setArtwork(cell, getSymbolTextureKey(symbol), cellW, dynamicCellH, symbol)

          const collectedItem = collectorMap.get(cellKey)
          if (collectedItem !== undefined) {
            cell.badgeContainer.visible = false
            drawStickyCoinMedallion(cell, collectedItem.value, cellW, dynamicCellH, coinLockProgress, collectedItem.modifier)
          } else {
            cell.coinContainer.visible = false
            drawSpecialSymbolBadge(
              cell,
              symbol.kind !== 'regular' ? symbol.badgeText : undefined,
              specialGlow ?? atm.rim,
              cellW,
              dynamicCellH,
            )
          }
        }
      }
    }

    /**
     * Zero-allocation Living Reel Symbol motion & choreography:
     * 1. Idle/settled organic breathing & micro tilt sway on Premium/Wild/Bonus/Scatter/Multiplier cells.
     * 2. Crisp Landing Slam Squash-and-Stretch (1.13, 0.89 -> 1.0) + golden/theme landing flash ring.
     * 3. Animated Winning Cell Choreography (rhythmic scale pop, tilt wobble, corner sparkles & shockwave rings).
     */
    const animateLivingCells = (
      heights: number[],
      stoppedFlags: boolean[] | null,
      winCells: Array<[number, number]> | undefined,
      showWinChoreo: boolean,
      isInstant: boolean,
      dt = 0.016,
      nonWinDimAlpha = 0.42,
      cascadeHotFlashStrength = 0,
    ) => {
      cellFxOverlay.clear()
      const disableMotion = isInstant || reducedMotionRef.current

      winChoreoKeySet.clear()
      const hasWinFocus = Boolean(showWinChoreo && winCells && winCells.length > 0 && !isInstant)
      if (hasWinFocus && winCells) {
        for (let i = 0; i < winCells.length; i += 1) {
          winChoreoKeySet.add(`${winCells[i][0]}:${winCells[i][1]}`)
        }
      }
      const focusLerp = Math.min(1, dt * 11.5)

      for (let col = 0; col < columnBufferCells.length; col += 1) {
        const buf = columnBufferCells[col]
        if (!buf) continue
        buf.container.visible = false
        buf.container.scale.set(1, 1)
        buf.focusAlpha = 1
        buf.container.alpha = 1
      }
      for (let col = 0; col < columnViews.length; col += 1) {
        const colCells = columnViews[col]
        if (!colCells) continue
        const colStopped = stoppedFlags ? Boolean(stoppedFlags[col]) : true
        const activeRows = Math.min(heights[col] ?? template.rows, colCells.length)
        const dynH = getColumnCellHeight(col, heights)
        const colLeftX = frameX + pad + col * (cellW + gap)

        for (let row = 0; row < activeRows; row += 1) {
          const cell = colCells[row]
          if (!cell.container.visible || !cell.art.visible) continue
          const baseScale = cell.baseArtScale > 0 ? cell.baseArtScale : cell.art.scale.x
          const cellKey = `${col}:${row}`
          const isFocusedWinner = hasWinFocus && winChoreoKeySet.has(cellKey)

          // Part 1: Win Focus Vignette — smoothly dim non-winning cells to 0.42 (0.45 during sequential line loop) while winners stay 1.0!
          const targetFocusAlpha =
            !colStopped || isInstant
              ? 1
              : hasWinFocus
                ? isFocusedWinner
                  ? 1
                  : nonWinDimAlpha
                : 1
          if (isInstant || reducedMotionRef.current) {
            cell.focusAlpha = targetFocusAlpha
          } else {
            cell.focusAlpha += (targetFocusAlpha - cell.focusAlpha) * focusLerp
            if (Math.abs(cell.focusAlpha - targetFocusAlpha) < 0.004) {
              cell.focusAlpha = targetFocusAlpha
            }
          }
          if (colStopped && !isFocusedWinner) {
            cell.container.alpha = cell.focusAlpha
          } else if (colStopped && isFocusedWinner && !spinRef.current) {
            cell.container.alpha = cell.focusAlpha
          }

          if (disableMotion || !colStopped) {
            if (cell.art.scale.x !== baseScale || cell.art.scale.y !== baseScale) {
              cell.art.scale.set(baseScale, baseScale)
            }
            if (cell.art.rotation !== 0) cell.art.rotation = 0
            if (disableMotion) cell.landedAt = -1
            continue
          }

          let sxMul = 1
          let syMul = 1
          let rot = 0

          // 1. Subtle organic breathing & micro tilt sway on Premium, Wild, Bonus, Scatter, Multiplier cells
          if (cell.isLiving) {
            const breath = 1 + 0.026 * Math.sin(idleClock * 3.1 + col * 0.9 + row * 1.2)
            sxMul *= breath
            syMul *= breath
            rot += 0.022 * Math.sin(idleClock * 2.15 + col * 1.3 + row * 0.85)
          }

          const cellTopY = frameY + pad + row * (dynH + gap)
          const cx = colLeftX + cellW * 0.5
          const cy = cellTopY + dynH * 0.5

          // 2. Crisp Landing Slam Squash-and-Stretch + golden/accent rim flash on Scatter, Wild, Bonus & Hero landings
          if (cell.landedAt >= 0 && cell.isImpact) {
            const age = idleClock - cell.landedAt
            if (age >= 0 && age < 0.34) {
              const u = age / 0.34
              const env = Math.pow(1 - u, 1.8) * Math.cos(u * Math.PI * 1.35)
              sxMul *= 1 + 0.11 * env
              syMul *= 1 - 0.09 * env

              const ringAlpha = (1 - u) * 0.9
              const ringColor =
                cell.symbolKind === 'scatter' || cell.symbolKind === 'wild'
                  ? 0xffd43b
                  : cell.symbolKind === 'bonus'
                    ? atm.rim
                    : atm.highlight
              // Subtle golden/accent rim flash hug around the landed special/hero cell
              cellFxOverlay.roundRect(colLeftX + 1, cellTopY + 1, cellW - 2, dynH - 2, 10)
              cellFxOverlay.stroke({ color: ringColor, width: 3.0 * (1 - u) + 0.8, alpha: ringAlpha * 0.92 })
              cellFxOverlay.roundRect(colLeftX + 3, cellTopY + 3, cellW - 6, dynH - 6, 8)
              cellFxOverlay.stroke({ color: 0xfffbeb, width: 1.2, alpha: ringAlpha * 0.65 })
              // Expanding luminous halo ring
              const ringR = Math.min(cellW, dynH) * (0.28 + u * 0.36)
              cellFxOverlay.circle(cx, cy, ringR)
              cellFxOverlay.stroke({ color: ringColor, width: 3.2 * (1 - u) + 0.6, alpha: ringAlpha * 0.82 })
            } else {
              cell.landedAt = -1
            }
          }

          // 3. Animated Winning Cell Choreography during Beat 3, cascades & settled win state (scale-pop 1.10-1.13 + glow!)
          if (isFocusedWinner) {
            const winBeat = 0.5 + 0.5 * Math.sin(idleClock * 8.2 + col * 0.7 + row * 0.9)
            const popScale = 1.095 + 0.035 * winBeat
            sxMul *= popScale
            syMul *= popScale
            rot += Math.sin(idleClock * 10.5 + col * 1.1 + row * 1.5) * 0.044

            // Part 4: Stage 1 90ms White-Hot Incandescent Flash right before cascade shatter!
            if (cascadeHotFlashStrength > 0.02) {
              cellFxOverlay.roundRect(colLeftX + 1, cellTopY + 1, cellW - 2, dynH - 2, 10)
              cellFxOverlay.fill({ color: 0xffffff, alpha: Math.min(0.86, cascadeHotFlashStrength * 0.82) })
              cellFxOverlay.roundRect(colLeftX - 3, cellTopY - 3, cellW + 6, dynH + 6, 13)
              cellFxOverlay.stroke({
                color: 0xfffbeb,
                width: 3.8 * cascadeHotFlashStrength + 1,
                alpha: Math.min(1, cascadeHotFlashStrength * 0.98),
              })
            }

            // Subtle expanding golden shockwave ring around winning cell
            const ringU = (idleClock * 1.25 + col * 0.19 + row * 0.27) % 1
            const ringR = Math.min(cellW, dynH) * (0.26 + ringU * 0.34)
            cellFxOverlay.circle(cx, cy, ringR)
            cellFxOverlay.stroke({
              color: 0xffd43b,
              width: 2.2 * (1 - ringU) + 0.4,
              alpha: (1 - ringU) * 0.62,
            })

            // Glowing twinkling 4-point corner sparkles on opposite corners
            const sparkA = 0.45 + 0.55 * Math.sin(idleClock * 9.5 + col * 1.7 + row * 2.3)
            const sparkB = 0.45 + 0.55 * Math.cos(idleClock * 9.5 + col * 2.1 + row * 1.4)
            const inset = 7
            const drawCornerSpark = (sx: number, sy: number, strength: number, color: number) => {
              const r = 3.2 + strength * 3.4
              const inner = r * 0.32
              cellFxOverlay.poly([
                sx, sy - r,
                sx + inner, sy - inner,
                sx + r, sy,
                sx + inner, sy + inner,
                sx, sy + r,
                sx - inner, sy + inner,
                sx - r, sy,
                sx - inner, sy - inner,
              ])
              cellFxOverlay.fill({ color, alpha: 0.42 + strength * 0.56 })
            }
            drawCornerSpark(colLeftX + inset, cellTopY + inset, sparkA, 0xfffbeb)
            drawCornerSpark(colLeftX + cellW - inset, cellTopY + dynH - inset, sparkA, 0xffd43b)
            drawCornerSpark(colLeftX + cellW - inset, cellTopY + inset, sparkB, atm.highlight)
            drawCornerSpark(colLeftX + inset, cellTopY + dynH - inset, sparkB, 0xfffbeb)
          }

          cell.art.scale.set(baseScale * sxMul, baseScale * syMul)
          cell.art.rotation = rot
        }
      }
    }

    /** Bulletproof cleanup of all transient FX, orbs, popups & transforms for Instant + Auto rapid loops. */
    const clearTransientFxForInstant = () => {
      for (let i = flyingOrbs.length - 1; i >= 0; i -= 1) {
        try { flyingOrbs[i].container.destroy({ children: true }) } catch { /* ignore */ }
      }
      flyingOrbs.length = 0

      for (let i = floatingPopups.length - 1; i >= 0; i -= 1) {
        try { floatingPopups[i].container.destroy({ children: true }) } catch { /* ignore */ }
      }
      floatingPopups.length = 0

      for (let i = burstPool.length - 1; i >= 0; i -= 1) {
        try { burstPool[i].gfx.destroy() } catch { /* ignore */ }
      }
      burstPool.length = 0

      if (specialRevealLayer.children.length > 0) {
        specialRevealLayer.removeChildren().forEach((child) => {
          try { child.destroy({ children: true }) } catch { /* ignore */ }
        })
      }

      attackStateRef.current = null
      attackLayer.clear()
      attackLayerDirty = false
      winImpactRing.clear()
      anticipationOverlay.clear()
      cellFxOverlay.clear()
      bonusPortalLayer.clear()
      bonusPortalStampContainer.visible = false
      linePayoutPillContainer.visible = false
      streaks.clear()
      winImpactPulse = 0
      settledCascadeBadgeFade = 0
      cascadeBadgeContainer.visible = false
      winCounter.scale.set(1)
      clearAllColumnMotionBlur()
      resetCameraStage()
      restoreAllReelBrightness()

      const reelTop = frameY + pad
      for (let col = 0; col < columnContainers.length; col += 1) {
        const colContainer = columnContainers[col]
        if (!colContainer) continue
        colContainer.scale.set(1, 1)
        colContainer.position.set(frameX + pad + col * (cellW + gap), reelTop)
        colContainer.alpha = 1
      }
      for (let col = 0; col < columnBufferCells.length; col += 1) {
        const buf = columnBufferCells[col]
        if (!buf) continue
        buf.container.visible = false
        buf.container.scale.set(1, 1)
        buf.container.alpha = 1
      }
      for (let col = 0; col < columnViews.length; col += 1) {
        const colCells = columnViews[col]
        if (!colCells) continue
        for (let row = 0; row < colCells.length; row += 1) {
          const cell = colCells[row]
          cell.landedAt = -1
          cell.container.scale.set(1, 1)
          cell.container.alpha = 1
          cell.art.tint = 0xffffff
          cell.panel.tint = 0xffffff
          cell.art.rotation = 0
          if (cell.baseArtScale > 0) {
            cell.art.scale.set(cell.baseArtScale, cell.baseArtScale)
          }
        }
      }
    }

    const layout = () => {
      width = Math.max(320, host.clientWidth || 960)
      height = Math.max(360, host.clientHeight || 540)

      const isWidescreenCinema = cinemaModeRef.current && width >= 768
      const isMobilePortrait = cinemaModeRef.current && width < 640
      const topTrackerSpace = hasTopTracker ? 38 : 0
      const topReserve = (isWidescreenCinema ? 68 : isMobilePortrait ? 64 : 56) + topTrackerSpace
      // Compact mobile Live2D badge now docks neatly in the slim top pill, freeing bottom height for ~35% larger reels
      const bottomReserve = isMobilePortrait ? 22 : 34
      // Reserve exact left-wing (19%, 144–204px) & widened right-wing (26%, 175–310px) clearances so reels NEVER overlap wings on 1024px–1440px
      const leftWingW = isWidescreenCinema ? Math.max(144, Math.min(204, Math.round(width * 0.19))) : 0
      const rightWingW = isWidescreenCinema ? Math.max(175, Math.min(310, Math.round(width * 0.26))) : 0
      const wingBezelMargin = 16
      const safeLeftX = leftWingW + wingBezelMargin
      const safeRightX = width - rightWingW - wingBezelMargin
      const safeCorridorW = Math.max(240, safeRightX - safeLeftX)
      const availW = isWidescreenCinema
        ? Math.min(Math.round(width * 0.58), safeCorridorW)
        : isMobilePortrait
          ? Math.max(260, Math.round(width * 0.96))
          : Math.max(260, width - 22)
      const availH = Math.max(196, height - topReserve - bottomReserve)

      // Lock every reel cell to near-square proportions (cellW / cellH in [0.94, 1.12])
      const maxCellW = (availW - pad * 2 - gap * (template.reels - 1)) / template.reels
      const maxCellH = (availH - pad * 2 - gap * (template.rows - 1)) / template.rows
      const baseSide = Math.max(28, Math.min(maxCellW, maxCellH))
      let nextCellW = Math.min(maxCellW, baseSide * 1.06)
      let nextCellH = Math.min(maxCellH, baseSide)
      const ratio = nextCellW / Math.max(1, nextCellH)
      if (ratio > 1.12) {
        nextCellW = nextCellH * 1.10
      } else if (ratio < 0.94) {
        nextCellH = nextCellW / 0.95
      }

      cellW = Math.max(28, Math.floor(nextCellW))
      cellH = Math.max(28, Math.floor(nextCellH))
      frameW = Math.round(pad * 2 + template.reels * cellW + (template.reels - 1) * gap)
      frameH = Math.round(pad * 2 + template.rows * cellH + (template.rows - 1) * gap)
      const centeredFrameX = Math.round((width - frameW) / 2)
      frameX = isWidescreenCinema
        ? Math.max(safeLeftX, Math.min(centeredFrameX, Math.max(safeLeftX, safeRightX - frameW)))
        : centeredFrameX
      frameY = isMobilePortrait
        ? Math.round(topReserve + Math.max(0, (availH - frameH) * 0.45))
        : Math.round(topReserve + Math.max(0, (availH - frameH) / 2))
      plaqueY = hasTopTracker ? Math.max(18, frameY - 56) : Math.max(20, frameY - 22)

      const reusableCabinetChildren = new Set([
        bezelGfx,
        glow,
        spotlight,
        streaks,
        title,
        winCounterBg,
        winCounter,
        leftBadgeGlow,
        leftBadgeBg,
        leftBadgeText,
        rightBadgeBg,
        rightBadgeText,
      ])
      cabinet.removeChildren().forEach((child) => {
        if (!reusableCabinetChildren.has(child as Graphics | Text)) child.destroy({ children: true })
      })
      cabinet.position.set(0, 0)

      const liveBonus =
        freeSpinsRef.current > 0 ||
        Boolean(holdAndWinPropRef.current?.triggered || holdAndWinPropRef.current?.active)
      const plaqueWidth = Math.ceil(title.width + 40)
      drawArchitecturalCabinetFrame(
        bezelGfx,
        spec,
        atm,
        frameX,
        frameY,
        frameW,
        frameH,
        plaqueWidth,
        plaqueY,
        liveBonus,
        idleClock,
      )
      cabinet.addChild(bezelGfx)

      // Translucent smoked-glass reel bay backing so the vivid widescreen world glows behind reels
      glow.clear()
      glow.roundRect(frameX, frameY, frameW, frameH, 12)
      glow.fill({ color: atm.surfaceDeep, alpha: 0.34 })
      glow.stroke({ color: atm.glow, width: 1.6, alpha: 0.72 })
      cabinet.addChild(glow)

      spotlight.clear()
      spotlight.roundRect(frameX + 3, frameY + 3, frameW - 6, frameH - 6, 10)
      spotlight.stroke({ color: atm.rim, width: 1.4, alpha: 0.32 })
      cabinet.addChild(spotlight)

      streaks.clear()
      cabinet.addChild(streaks)

      reelClipMask.clear()
      reelClipMask.roundRect(frameX + pad - 3, frameY + pad - 3, frameW - pad * 2 + 6, frameH - pad * 2 + 6, 10)
      reelClipMask.fill(0xffffff)
      drawBarrelDepthOverlay()

      buildAmbientParticles()

      title.position.set(frameX + frameW / 2, plaqueY)
      cabinet.addChild(title)
      cabinet.addChild(leftBadgeGlow, leftBadgeBg, leftBadgeText, winCounterBg, winCounter, rightBadgeBg, rightBadgeText)

      const defaultLeft =
        template.mechanicFamily === 'megaways'
          ? `WAYS: ${(lastSettledEval?.waysToWin ?? 46656).toLocaleString()}`
          : template.mechanicShortBadge
      const defaultRight =
        freeSpinsRef.current > 0
          ? `FS ${freeSpinsRef.current} · ${Math.max(1, globalMultRef.current)}×`
          : `${Math.max(1, globalMultRef.current)}× MULT`
      updateBottomFrameRail(defaultLeft, defaultRight, freeSpinsRef.current > 0 || globalMultRef.current > 1, 0.4)

      clearAllColumnMotionBlur()
      columnBlurAttached.fill(false)
      reelLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      columnViews.length = 0
      columnBufferCells.length = 0
      columnContainers.length = 0

      const maxRowSlots = Math.max(template.rows, template.maxRows ?? template.rows)
      for (let column = 0; column < template.reels; column += 1) {
        const columnContainer = new Container()
        columnContainer.position.set(frameX + pad + column * (cellW + gap), frameY + pad)
        reelLayer.addChild(columnContainer)
        columnContainers.push(columnContainer)

        // Extra wrap-around buffer cell for silky sub-pixel continuous vertical reel scrolling
        const bufferCell = createCell(cellW, cellH, atm.rim)
        bufferCell.container.visible = false
        columnContainer.addChild(bufferCell.container)
        columnBufferCells.push(bufferCell)

        const cells: CellView[] = []
        for (let row = 0; row < maxRowSlots; row += 1) {
          const cell = createCell(cellW, cellH, atm.rim)
          cell.container.position.set(cellW / 2, row * (cellH + gap) + cellH / 2)
          columnContainer.addChild(cell.container)
          cells.push(cell)
        }
        columnViews.push(cells)
      }

      lastSignatureKey = ''
      lastExpandedKey = ''
      resetCameraStage()
      initialized = true
      app.renderer.resize(width, height)
      renderSymbols(
        currentGrid,
        currentReelHeights,
        false,
        Array.from({ length: template.reels }, () => true),
        lastSettledEval,
      )
      renderExpandedWildOverlays(lastSettledEval, showSettledWinPulse, 1, idleClock, true)
      renderSignatureOverlays(lastSettledEval, currentReelHeights, true, idleClock, 1)
      if (showSettledWinPulse && lastSettledEval && lastSettledEval.totalPayout > 0) {
        drawWinLinePulses(lastSettledEval, currentReelHeights, idleClock)
      } else {
        winLineOverlay.clear()
      }
    }

    const handleResize = () => {
      if (initialized) layout()
    }

    const init = async () => {
      const perf = perfProfileRef.current
      await app.init({
        antialias: perf.resolvedTier !== 'lite',
        backgroundAlpha: 0,
        preference: 'webgl',
        resolution: Math.min(perf.maxDpr, Math.max(1, globalThis.devicePixelRatio || 1)),
        autoDensity: true,
      })
      app.ticker.maxFPS = perf.targetFps
      if (cancelled || !host) {
        app.destroy(true, { children: true, texture: false, context: true })
        return
      }

      for (const sym of template.symbols) {
        if (shouldUseProceduralRankCharm(sym, template.id)) {
          const key = getSymbolTextureKey(sym)
          if (!loadedTextures.has(key)) {
            const tex = createProceduralRankTexture(sym.label, atm, template.cabinetTheme)
            loadedTextures.set(key, tex)
            proceduralTextures.push(tex)
          }
        }
      }

      const uniqueUrls = Array.from(
        new Set([
          ...template.symbols
            .filter((sym) => !shouldUseProceduralRankCharm(sym, template.id))
            .map((sym) => withAssetVersion(sym.asset)),
          mascotTextureUrl,
          ...(expandedWildTextureUrl ? [expandedWildTextureUrl] : []),
        ]),
      )
      await Promise.allSettled(
        uniqueUrls.map(async (url) => {
          const load = assetLoads.get(url) ?? Assets.load<Texture>(url)
          assetLoads.set(url, load)
          const texture = await load
          loadedTextures.set(url, texture)
          return texture
        }),
      )
      registerSlotTextureBundle(template.id, uniqueUrls)

      if (cancelled || !host) {
        app.destroy(true, { children: true, texture: false, context: true })
        return
      }

      app.stage.addChild(stage)
      host.appendChild(app.canvas)
      app.canvas.style.display = 'block'
      app.canvas.style.width = '100%'
      app.canvas.style.height = '100%'
      app.canvas.setAttribute('aria-label', ariaLabel)

      layout()
      readyRef.current = true
      setTexturesReady(true)

      if (isSameTemplateRecovery) {
        preservedTemplateIdRef.current = null
        preservedGridRef.current = null
        preservedReelHeightsRef.current = null
        preservedEvalRef.current = null
        preservedShowWinPulseRef.current = false
      }

      if (isSameTemplateRecovery && preservedActiveSpinRef.current) {
        spinRef.current = preservedActiveSpinRef.current
        preservedActiveSpinRef.current = null
      } else if (queuedSpinRef.current) {
        const queued = queuedSpinRef.current
        queuedSpinRef.current = null
        if (queued.replayEvaluation) {
          playReplayInternal(queued.replayEvaluation, queued.speed)
        } else {
          startSpinInternal(queued.speed, queued.options)
        }
      }

      let bezelAnimTick = 0
      let settledWinClock = 0
      let wasBonusWashDrawn = false

      const ticker = (tickerArg: { deltaTime: number }) => {
        if (!initialized) return
        const dt = Math.min(0.05, tickerArg.deltaTime / 60)
        idleClock += dt
        bezelAnimTick += dt

        const liveBonus =
          freeSpinsRef.current > 0 ||
          Boolean(holdAndWinPropRef.current?.triggered || holdAndWinPropRef.current?.active)

        const active = spinRef.current

        // BULLETPROOF INSTANT + AUTO FAST-PATH: clear all transient FX/transforms & paint final grid once with zero leaks
        if (active && active.speed === 'instant') {
          if (active.tensionDucked) {
            active.tensionDucked = false
            bgmEngine.setTensionDuck(false)
          }
          settledWinClock = 0
          clearTransientFxForInstant()
          const heights = getColumnHeights(active.result)
          currentReelHeights = heights
          lastSettledEval = active.result
          showSettledWinPulse =
            active.result.totalPayout > 0 ||
            active.result.duelMultipliers.length > 0 ||
            (active.result.bookExpandedReels?.length ?? 0) > 0
          const finalCascades = active.result.cascades
          const finalWinCells =
            finalCascades.length > 0
              ? finalCascades[finalCascades.length - 1].winningCells
              : active.result.winningCells
          currentGrid =
            finalCascades.length > 0
              ? finalCascades[finalCascades.length - 1].grid
              : active.result.grid

          const allStoppedFlags = Array.from({ length: template.reels }, () => true)
          renderSymbols(currentGrid, heights, false, allStoppedFlags, active.result, finalWinCells, undefined, 1)
          renderExpandedWildOverlays(active.result, showSettledWinPulse, 1, idleClock, true, -1, 0)
          renderSignatureOverlays(active.result, heights, true, idleClock, 1)
          if (active.result.totalPayout > 0) {
            drawWinLinePulses(active.result, heights, idleClock, finalWinCells)
            onWinCountUpRef.current?.(active.result.totalPayout)
          } else {
            winLineOverlay.clear()
          }

          const leftHeader =
            template.mechanicFamily === 'megaways'
              ? `WAYS: ${active.result.waysToWin.toLocaleString()}`
              : computeActiveMechanicPill(template, active.result, active.result.cascadeMultiplier)
          const rightHeader =
            freeSpinsRef.current > 0
              ? `FS ${freeSpinsRef.current} · ${Math.max(1, globalMultRef.current)}×`
              : `${active.result.effectiveMultiplier.toFixed(active.result.effectiveMultiplier % 1 === 0 ? 0 : 1)}× MULT`
          winCounter.text = `${active.result.totalPayout.toFixed(2)} GC`
          updateBottomFrameRail(
            leftHeader,
            rightHeader,
            active.result.totalPayout > 0 || freeSpinsRef.current > 0,
            0.5,
          )
          glow.alpha = 0.9
          spotlight.alpha = active.result.totalPayout > 0 ? 0.6 : 0.2

          const finishedResult = active.result
          spinRef.current = null
          syncTelemetryFromResult(finishedResult)
          const finishedRatio = finishedResult.stake > 0 ? finishedResult.totalPayout / finishedResult.stake : 0
          const isScatterNearMiss =
            finishedResult.scatterCount >= 2 &&
            finishedResult.freeSpinsAwarded === 0 &&
            !finishedResult.bonusTriggered
          if (finishedResult.totalPayout > 0) {
            if (!active.isReplay && finishedRatio >= 10) {
              const betMode: SpinReplayBetMode =
                freeSpinsRef.current > 0 ? 'free-spin' : 'base'
              spinReplayStore.getState().recordNotableSpin({
                slotId: template.id,
                clientSeed: finishedResult.fairness.clientSeed,
                serverSeedHash: finishedResult.fairness.serverSeedHash,
                nonce: finishedResult.fairness.nonce,
                stake: finishedResult.stake,
                betMode,
                oddsMode: oddsModeStore.getState().mode,
                winMultiplier: finishedRatio,
                totalPayout: finishedResult.totalPayout,
                snapshot: {
                  grid: finishedResult.grid,
                  reelHeights: finishedResult.reelHeights,
                  effectiveMultiplier: finishedResult.effectiveMultiplier,
                  totalPayout: finishedResult.totalPayout,
                  waysToWin: finishedResult.waysToWin,
                  freeSpinsAwarded: finishedResult.freeSpinsAwarded,
                  bonusWheelMultiplier: finishedResult.bonusWheelMultiplier,
                  topTrackerRow: finishedResult.topTrackerRow,
                  syncedReels: finishedResult.syncedReels,
                },
              })
            }
            if (
              !active.isReplay &&
              finishedResult.freeSpinsAwarded > 0 &&
              enableCabinetBonusEntryRef.current &&
              active.speed !== 'instant'
            ) {
              setBonusEntryOverlay({
                baseFreeSpins: finishedResult.freeSpinsAwarded,
                stakeGc: finishedResult.stake,
                gambleResolved: null,
              })
            }
            playSound('win')
            triggerHaptic(finishedRatio >= 15 ? 'bigWin' : 'win')
            if (finishedRatio >= 5 || finishedResult.bonusTriggered || finishedResult.freeSpinsAwarded > 0) {
              pushMascotMood('celebrate', 1200)
            }
          } else {
            playSound('lose')
            if (isScatterNearMiss) pushMascotMood('near-miss', 900)
          }
          onCompleteRef.current?.(finishedResult)
          return
        }

        // Dynamic Bonus Storm/Eclipse radiant energy wash behind the reels
        if (liveBonus) {
          drawBonusAtmosphereWash(idleClock)
          wasBonusWashDrawn = true
        } else if (wasBonusWashDrawn) {
          bonusWashGfx.clear()
          wasBonusWashDrawn = false
        }

        // Redraw architectural bezel periodically for Vegas marquee bulbs & golden-crimson bonus pulse aura
        const bezelStep = liveBonus ? 0.08 : 0.14
        if (bezelAnimTick >= bezelStep && (spec.cornerStyle === 'marquee' || liveBonus || spec.cornerStyle === 'torii' || spec.cornerStyle === 'cyber')) {
          bezelAnimTick = 0
          drawArchitecturalCabinetFrame(
            bezelGfx,
            spec,
            atm,
            frameX,
            frameY,
            frameW,
            frameH,
            Math.ceil(title.width + 40),
            plaqueY,
            liveBonus,
            idleClock,
          )
        }

        // Dynamic Camera Kinetics: smooth anticipation zoom + deterministic damped directional screen shake
        if (reducedMotionRef.current) {
          if (cameraZoom !== 1 || shakeTime > 0 || hitStopRemaining > 0) {
            resetCameraStage()
          }
        } else {
          let shakeOffX = 0
          let shakeOffY = 0
          if (shakeTime > 0) {
            shakeTime = Math.max(0, shakeTime - dt)
            const decay = shakeTime / Math.max(0.01, shakeDuration)
            const kick = Math.sin((1 - decay) * Math.PI * 5.5) * shakeIntensity * decay
            const perp = Math.cos(idleClock * 92) * shakeIntensity * decay * 0.32
            shakeOffX = shakeDirX * kick - shakeDirY * perp
            shakeOffY = shakeDirY * kick + shakeDirX * perp
            if (shakeTime <= 0) {
              shakeIntensity = 0
            }
          }

          if (!active) cameraTargetZoom = 1
          cameraZoom += (cameraTargetZoom - cameraZoom) * Math.min(1, dt * 8.5)
          if (Math.abs(cameraZoom - 1) <= 0.0005 && cameraTargetZoom === 1) {
            cameraZoom = 1
          }

          if (cameraZoom > 1.0005 || shakeTime > 0) {
            const pivotX = frameX + frameW / 2
            const pivotY = frameY + frameH / 2
            stage.pivot.set(pivotX, pivotY)
            stage.scale.set(cameraZoom, cameraZoom)
            stage.position.set(pivotX + shakeOffX, pivotY + shakeOffY)
          } else if (stage.scale.x !== 1 || stage.position.x !== 0 || stage.position.y !== 0 || stage.pivot.x !== 0) {
            stage.pivot.set(0, 0)
            stage.scale.set(1, 1)
            stage.position.set(0, 0)
          }

          // Tactile 45ms/65ms micro hit-stop freeze on winning-line lock, big hits, duel slams, katana slashes & Zeus orb impacts
          if (hitStopRemaining > 0 && !active?.skipPostStop) {
            hitStopRemaining = Math.max(0, hitStopRemaining - dt)
            return
          }
        }
        if (winLockRimTimer > 0) {
          winLockRimTimer = Math.max(0, winLockRimTimer - dt)
        }

        updateAmbientParticles(dt, idleClock, Boolean(active || showSettledWinPulse || liveBonus), liveBonus)

        // Update radial sparks, shatter pop rings/shards, column stop puffs & coin fountain particles
        for (let i = burstPool.length - 1; i >= 0; i -= 1) {
          const p = burstPool[i]
          p.life += dt
          const lifeRatio = Math.min(1, p.life / Math.max(0.01, p.maxLife))
          if (p.isRing) {
            const ringScale = 0.45 + lifeRatio * 1.38
            p.gfx.scale.set(ringScale)
            p.gfx.alpha = Math.max(0, (1 - lifeRatio) * 0.92)
          } else {
            p.gfx.position.x += p.vx * dt
            p.gfx.position.y += p.vy * dt
            p.vy += p.gravity * dt
            if (p.isCoin && p.spinSpeed) {
              p.spinPhase = (p.spinPhase ?? 0) + p.spinSpeed * dt
              p.gfx.scale.x = Math.max(0.22, Math.abs(Math.cos(p.spinPhase)))
            } else if (p.rotSpeed) {
              p.gfx.rotation += p.rotSpeed * dt
            }
            p.gfx.alpha = Math.max(0, 1 - Math.pow(lifeRatio, 1.4))
          }
          if (p.life >= p.maxLife) {
            p.gfx.destroy()
            burstPool.splice(i, 1)
          }
        }

        // Update floating `+X GC` win popups rising smoothly above winning cells
        for (let i = floatingPopups.length - 1; i >= 0; i -= 1) {
          const pop = floatingPopups[i]
          pop.age += dt
          const u = Math.min(1, pop.age / pop.duration)
          const popScale = u < 0.18 ? easeOutBack(u / 0.18, 1.9) : 1
          pop.container.scale.set(popScale)
          pop.container.position.set(pop.startX, pop.startY - u * 44)
          pop.container.alpha = u > 0.65 ? Math.max(0, 1 - (u - 0.65) / 0.35) : 1
          if (u >= 1) {
            pop.container.destroy({ children: true })
            floatingPopups.splice(i, 1)
          }
        }

        // Update flying winged multiplier orbs along quadratic Bezier curves
        const railY = Math.min(height - 15, frameY + frameH + 17)
        for (let i = flyingOrbs.length - 1; i >= 0; i -= 1) {
          const orb = flyingOrbs[i]
          orb.age += dt
          if (orb.age < orb.delay) {
            const charge = 0.88 + Math.sin(orb.age * 28) * 0.14
            orb.container.scale.set(charge)
            continue
          }
          const u = Math.min(1, (orb.age - orb.delay) / orb.duration)
          const t = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2
          const omt = 1 - t
          const bx = omt * omt * orb.p0x + 2 * omt * t * orb.p1x + t * t * orb.p2x
          const by = omt * omt * orb.p0y + 2 * omt * t * orb.p1y + t * t * orb.p2y
          orb.container.position.set(bx, by)

          const flyScale = u < 0.2 ? 0.8 + (u / 0.2) * 0.44 : 1.24 - ((u - 0.2) / 0.8) * 0.42
          orb.container.scale.set(flyScale)

          orb.trailTimer += dt
          if (orb.trailTimer >= 0.032 && u < 0.94) {
            orb.trailTimer = 0
            const ember = new Graphics()
            ember.circle(0, 0, 2.5)
            ember.fill({ color: 0xffc83d, alpha: 0.9 })
            ember.position.set(bx, by)
            particles.addChild(ember)
            const trailJitter = Math.sin(idleClock * 97 + i * 19 + orb.age * 43)
            pushBurstParticle({
              gfx: ember,
              vx: trailJitter * 14,
              vy: 14 + Math.abs(Math.cos(idleClock * 71 + i * 13)) * 18,
              life: 0,
              maxLife: 0.26,
              gravity: 40,
            })
          }

          if (u >= 1) {
            orb.container.destroy({ children: true })
            flyingOrbs.splice(i, 1)
            winImpactPulse = 1.0
            if (orb.toSummitTower) {
              spawnRadialSparks(orb.p2x, orb.p2y, 14, 0xfbcd5b, 0xa855f7)
              triggerSummitTowerPulseRef.current()
            } else {
              spawnRadialSparks(frameX + frameW / 2, railY, 10, 0xffe57f, 0xff8c00)
            }
            playSound('slotWinLine', { step: Math.min(8, Math.floor(Math.log2(Math.max(1, orb.value)))) })
          }
        }

        winImpactRing.clear()
        if (winImpactPulse > 0) {
          winImpactPulse = Math.max(0, winImpactPulse - dt * 2.4)
          const inv = 1 - winImpactPulse
          winImpactRing.ellipse(frameX + frameW / 2, railY, 44 + inv * 54, 12 + inv * 16)
          winImpactRing.stroke({ color: 0xffe57f, width: 3.4 * winImpactPulse + 0.5, alpha: winImpactPulse * 0.9 })
          winImpactRing.ellipse(frameX + frameW / 2, railY, 34 + inv * 24, 10 + inv * 8)
          winImpactRing.fill({ color: 0xffc800, alpha: winImpactPulse * 0.28 })
          winCounter.scale.set(1 + winImpactPulse * 0.30)
        } else {
          winCounter.scale.set(1)
        }

        // Update dedicated zero-GC-churn Mascot-to-Reel Attack FX layer (rendered strictly below floating win popups)
        const liveAttack = attackStateRef.current
        if (liveAttack) {
          liveAttack.age += dt
          if (liveAttack.age >= liveAttack.duration) {
            attackStateRef.current = null
            attackLayer.clear()
            attackLayerDirty = false
          } else {
            const mTex = loadedTextures.get(mascotTextureUrl)
            const mascotAspect = mTex && mTex.height > 0 ? mTex.width / mTex.height : 0.74
            drawMascotAttackFx(attackLayer, liveAttack, width, height, idleClock, mascotAspect)
            attackLayerDirty = true
          }
        } else if (attackLayerDirty) {
          attackLayer.clear()
          attackLayerDirty = false
        }

        // Pour continuous theme-matched celebratory coins & sparks while Beat 4 Tiered Win Celebration is rolling
        if (celebrationRef.current && !celebrationSkippedRef.current) {
          celebrationCoinTickRef.current += dt
          if (celebrationCoinTickRef.current >= 0.42) {
            celebrationCoinTickRef.current = 0
            spawnCoinFountain(12)
            const beat4Theme = getBeat4ThemeSkin(template.id)
            const burstX = frameX + frameW * (0.25 + 0.5 * deterministicUnit(idleClock * 17 + 3))
            const burstY = frameY + frameH * (0.22 + 0.35 * deterministicUnit(idleClock * 23 + 7))
            spawnRadialSparks(burstX, burstY, 10, beat4Theme.sparkPrimary, beat4Theme.sparkSecondary)
          }
        }

        if (!active) {
          cameraTargetZoom = 1
          anticipationVignette.clear()
          bonusPortalLayer.clear()
          bonusPortalStampContainer.visible = false
          clearAllColumnMotionBlur()
          const idleAlphaLerp = Math.min(1, dt * 12)
          for (let col = 0; col < columnContainers.length; col += 1) {
            const colContainer = columnContainers[col]
            if (!colContainer || colContainer.alpha === 1) continue
            colContainer.alpha += (1 - colContainer.alpha) * idleAlphaLerp
            if (Math.abs(1 - colContainer.alpha) < 0.005) colContainer.alpha = 1
          }
          if (settledCascadeBadgeFade > 0) {
            settledCascadeBadgeFade = Math.max(0, settledCascadeBadgeFade - dt * 0.85)
            cascadeBadgeContainer.alpha = Math.min(1, settledCascadeBadgeFade)
            if (settledCascadeBadgeFade <= 0.01) cascadeBadgeContainer.visible = false
          }
          if (holdAndWinPropRef.current) {
            renderSymbols(
              currentGrid,
              currentReelHeights,
              false,
              Array.from({ length: template.reels }, () => true),
              lastSettledEval,
              undefined,
              undefined,
              1,
            )
            winCounter.text = `${holdAndWinPropRef.current.totalValue.toFixed(2)} GC`
          }
          renderSignatureOverlays(lastSettledEval, currentReelHeights, true, idleClock, 1)

          const settledWinCells =
            lastSettledEval && lastSettledEval.cascades.length > 0
              ? lastSettledEval.cascades[lastSettledEval.cascades.length - 1].winningCells
              : lastSettledEval?.winningCells
          const hasSettledWin = Boolean(showSettledWinPulse && lastSettledEval && lastSettledEval.totalPayout > 0)

          // Part 2: Sequential Payline Showcase Loop every 1.35s when >= 2 winning lines landed!
          const settledMultiLine =
            hasSettledWin &&
            !holdAndWinPropRef.current &&
            lastSettledEval !== null &&
            lastSettledEval.wins.length >= 2

          let showcaseCells = settledWinCells
          let showcaseLineIdx: number | null = null
          if (settledMultiLine && lastSettledEval) {
            settledWinClock += dt
            const winsCount = Math.min(6, lastSettledEval.wins.length)
            const cycleIdx = Math.floor(settledWinClock / 1.35) % winsCount
            const lineAge = settledWinClock % 1.35
            const activeLine = lastSettledEval.wins[cycleIdx]
            showcaseLineIdx = cycleIdx
            showcaseCells = activeLine?.cells ?? settledWinCells
            const lineMultBoost = Math.max(
              1,
              lastSettledEval.effectiveMultiplier / Math.max(1, lastSettledEval.multiplier),
            )
            updateLinePayoutPill(activeLine ?? null, currentReelHeights, lineAge, lineMultBoost)
          } else {
            linePayoutPillContainer.visible = false
          }

          animateLivingCells(
            currentReelHeights,
            null,
            showcaseCells,
            hasSettledWin,
            false,
            dt,
            settledMultiLine ? 0.45 : 0.42,
          )

          if (showSettledWinPulse && lastSettledEval) {
            if (lastSettledEval.totalPayout > 0) {
              drawWinLinePulses(
                lastSettledEval,
                currentReelHeights,
                idleClock,
                showcaseCells,
                showcaseLineIdx,
              )
              spotlight.alpha = 0.52 + Math.sin(idleClock * 4.5) * 0.22
            }
            if (
              lastSettledEval.duelMultipliers.length > 0 ||
              lastSettledEval.expandedWildReels.length > 0 ||
              (lastSettledEval.bookExpandedReels?.length ?? 0) > 0
            ) {
              renderExpandedWildOverlays(lastSettledEval, true, 1, idleClock)
            }
          }
          if (template.mechanicFamily === 'megaways') {
            const megPulse = 0.5 + 0.5 * Math.sin(idleClock * 3.4)
            const waysLabel = `WAYS: ${(lastSettledEval?.waysToWin ?? 46656).toLocaleString()}`
            const rightText =
              freeSpinsRef.current > 0
                ? `FS ${freeSpinsRef.current} · ${Math.max(1, globalMultRef.current)}×`
                : `${Math.max(1, globalMultRef.current)}× MULT`
            updateBottomFrameRail(waysLabel, rightText, freeSpinsRef.current > 0 || globalMultRef.current > 1, megPulse)
          }
          return
        }

        if (!active.preSpinGrid) {
          active.preSpinGrid = currentGrid.map((colArr) => [...colArr])
          settledWinClock = 0
          linePayoutPillContainer.visible = false
          bonusPortalLayer.clear()
          bonusPortalStampContainer.visible = false
          restoreAllReelBrightness()
        }

        active.elapsed += dt
        const reelTop = frameY + pad
        const heights = getColumnHeights(active.result)
        const anticipationSet = new Set(active.teaseCols)
        const scatterIds = new Set(template.symbols.filter((s) => s.kind === 'scatter').map((s) => s.id))
        const multiplierIds = new Set(template.symbols.filter((s) => s.kind === 'multiplier').map((s) => s.id))
        const isSuperTurboSpin = active.speed === 'super-turbo'
        const isTurboSpin = active.speed === 'turbo' || isSuperTurboSpin
        const kickStagger = isSuperTurboSpin ? 0.005 : isTurboSpin ? 0.016 : 0.032
        const kickDur = isSuperTurboSpin ? 0.016 : isTurboSpin ? 0.048 : 0.075
        const accelDur = isSuperTurboSpin ? 0.018 : isTurboSpin ? 0.055 : 0.095
        const decelDur = isSuperTurboSpin ? 0.025 : isTurboSpin ? 0.075 : 0.135
        const colStagger = isSuperTurboSpin ? 0.018 : isTurboSpin ? 0.040 : 0.090
        const baseStopAt = isSuperTurboSpin ? 0.08 : isTurboSpin ? 0.34 : 0.72
        let allStopped = true
        let primaryAnticipationCol = -1
        const activeAnticipationCols: number[] = []
        const columnSquish = Array.from({ length: template.reels }, () => 0)
        const columnLandingScaleX = Array.from({ length: template.reels }, () => 1)
        const columnLandingScaleY = Array.from({ length: template.reels }, () => 1)

        winLineOverlay.clear()

        const resolveStripSymbol = (col: number, stripIdx: number, activeRows: number): SlotSymbolDefinition => {
          const stopStep = active.colStopStep[col]
          if (stopStep >= 0) {
            const finalRow = stopStep - stripIdx
            if (finalRow >= 0 && finalRow < activeRows) {
              const targetId = active.result.grid[col]?.[finalRow]
              const found = template.symbols.find((s) => s.id === targetId)
              if (found) return found
            }
          }
          if (stripIdx <= 0 && stripIdx > -activeRows) {
            const preCol = active.preSpinGrid?.[col]
            const preId = preCol?.[-stripIdx]
            if (preId) {
              const found = template.symbols.find((s) => s.id === preId)
              if (found) return found
            }
          }
          const symLen = Math.max(1, template.symbols.length)
          const hashIdx = (((stripIdx * 7 + col * 13 + 5) % symLen) + symLen) % symLen
          return template.symbols[hashIdx]
        }

        const paintSpinningCell = (
          cell: CellView,
          symbol: SlotSymbolDefinition,
          dynH: number,
          centerY: number,
          stretchX: number,
          stretchY: number,
          colorSeed: number,
          forceRedraw = false,
        ) => {
          cell.container.visible = true
          cell.container.pivot.set(cellW / 2, dynH / 2)
          cell.container.position.set(cellW / 2, centerY)
          cell.container.scale.set(stretchX, stretchY)
          cell.focusAlpha = 1
          cell.container.alpha = 1
          cell.art.tint = 0xffffff
          cell.panel.tint = 0xffffff
          cell.art.rotation = 0
          cell.coinContainer.visible = false

          const texKey = getSymbolTextureKey(symbol)
          const needsRedraw =
            forceRedraw || cell.assetPath !== texKey || Math.abs(cell.art.position.y - dynH / 2) > 0.5
          if (needsRedraw) {
            cell.symbolKind = symbol.kind
            cell.isLiving = isLivingSymbol(symbol)
            cell.isImpact = isImpactSymbol(symbol)
            cell.landedAt = -1
            cell.label.text = symbol.label
            const spinSpecialGlow = symbol.kind !== 'regular' ? (symbol.glowColor ?? symbol.color) : undefined
            drawCell(cell, symbolColor(colorSeed), false, cellW, dynH, atm.rim, false, false, spinSpecialGlow)
            cell.art.position.set(cellW / 2, dynH / 2)
            cell.label.position.set(cellW / 2, dynH / 2)
            drawSpecialSymbolBadge(
              cell,
              symbol.kind !== 'regular' ? symbol.badgeText : undefined,
              spinSpecialGlow ?? atm.rim,
              cellW,
              dynH,
            )
            setArtwork(cell, texKey, cellW, dynH, symbol)
          }
        }

        for (let column = 0; column < template.reels; column += 1) {
          const extraWait =
            active.speed === 'instant' || active.slammed
              ? 0
              : active.teaseCols.filter((c) => c <= column).length *
                (isSuperTurboSpin
                  ? TEASE_STAGGER_SUPER_TURBO
                  : isTurboSpin
                    ? TEASE_STAGGER_TURBO
                    : TEASE_STAGGER_NORMAL)
          const scheduledStopAt = active.speed === 'instant' ? 0 : baseStopAt + column * colStagger + extraWait
          const wasStopped = active.stopped[column]
          if (!wasStopped && active.elapsed >= scheduledStopAt) {
            active.stopped[column] = true
            active.stopTimes[column] = active.elapsed
            active.colSpinSpeedRatio[column] = 0
            active.colVelocityPx[column] = 0
            const bufCell = columnBufferCells[column]
            if (bufCell) bufCell.container.visible = false
          }
          if (!wasStopped && active.stopped[column] && active.speed !== 'instant') {
            spawnColumnStopPuff(column)
            // Arm Landing Slam Squash-and-Stretch + golden/accent rim flash on Scatter, Wild, Bonus & Hero landings
            const stopColCells = columnViews[column] ?? []
            const stopColGrid = active.result.grid[column] ?? []
            const stopActiveRows = Math.min(heights[column] ?? template.rows, stopColCells.length)
            for (let row = 0; row < stopActiveRows; row += 1) {
              const landedSym = template.symbols.find((s) => s.id === stopColGrid[row])
              if (landedSym && isImpactSymbol(landedSym)) {
                stopColCells[row].landedAt = idleClock
              }
            }
            if (!active.slammed) {
              const activeH = Math.min(heights[column] ?? template.rows, active.result.grid[column]?.length ?? template.rows)
              const colSlice = active.result.grid[column]?.slice(0, activeH) ?? []
              const scatterRow = colSlice.findIndex((symId) => scatterIds.has(symId))
              const hasScatter = scatterRow >= 0
              const colPan = ((column / Math.max(1, template.reels - 1)) - 0.5) * 0.45
              if (hasScatter && !active.scatterSoundCols.has(column)) {
                active.scatterSoundCols.add(column)
                active.scatterSoundCount += 1
                const scatterScaleRate = [1.0, 1.25, 1.5, 2.0][Math.min(3, active.scatterSoundCount - 1)]
                playSound('slotScatter', {
                  step: active.scatterSoundCount - 1,
                  rate: scatterScaleRate,
                  pan: colPan,
                })
                triggerHaptic('scatter')
                aimMascotAtCellRef.current(column, Math.max(0, scatterRow), activeH)
                if (anticipationSet.has(column)) {
                  // Celebratory 3rd+ scatter landing flash & heroine hype reaction!
                  active.teaseLandedHit = true
                  active.teaseFlashCol = column
                  active.teaseFlashAge = 0.001
                  active.teaseFlashHit = true
                  spawnScatterTeaseHitBurst(column, Math.max(0, scatterRow), heights)
                  triggerCameraImpact(5.6, 0.26, 0, -1, 0.05)
                  triggerMascotTeasePulseRef.current('celebrate', 1650)
                }
              } else {
                playSound('slotStop', { pan: colPan })
                triggerHaptic('tap')
                // Snap hero mascot gaze straight to landed multiplier orbs / multiplier symbols during spins
                const landedOrb = active.result.multiplierOrbs?.find((orb) => orb.col === column)
                const multRow = landedOrb ? landedOrb.row : colSlice.findIndex((symId) => multiplierIds.has(symId))
                if (multRow >= 0) {
                  aimMascotAtCellRef.current(column, multRow, activeH, 950)
                }
                if (
                  anticipationSet.has(column) &&
                  active.teaseCols.length > 0 &&
                  column === active.teaseCols[active.teaseCols.length - 1] &&
                  !active.teaseLandedHit
                ) {
                  // Clean near-miss sigh when the final teasing reel misses the 3rd scatter
                  active.teaseFlashCol = column
                  active.teaseFlashAge = 0.001
                  active.teaseFlashHit = false
                  playSound('tick', { rate: 0.68, volumeScale: 0.34, pan: colPan })
                  pushMascotMood('near-miss', 1200)
                }
              }
            }
          }

          const stopAt = active.stopTimes[column] >= 0 ? active.stopTimes[column] : scheduledStopAt
          const columnContainer = columnContainers[column]
          if (columnContainer) {
            if (active.stopped[column]) {
              setColumnMotionBlur(column, 0)
              const bufCell = columnBufferCells[column]
              if (bufCell) bufCell.container.visible = false
              columnContainer.scale.set(1, 1)

              if (active.slammed || reducedMotionRef.current) {
                // Phase 5: Slam-stop snaps spring cleanly to 0px rest with zero misaligned symbol offsets
                columnContainer.position.y = reelTop
              } else {
                // Phase 3: Real underdamped spring overshoot (+15px past rest -> smooth settle to 0px over 140ms)
                const settleDur = isSuperTurboSpin ? 0.055 : isTurboSpin ? 0.115 : 0.14
                const u = Math.min(1, Math.max(0, (active.elapsed - stopAt) / settleDur))
                if (u < 1) {
                  const overshootPx = isStepperSlot ? 17 : 15
                  const springY =
                    overshootPx * 2.48 * Math.sin(u * Math.PI * 1.55) * Math.exp(-u * 2.4) * (1 - u)
                  columnContainer.position.y = reelTop + springY
                  columnSquish[column] = Math.sin(u * Math.PI) * (1 - u)

                  // Subtle landing squash-and-stretch (scaleY: 0.93 -> 1.03 -> 1.0, scaleX: 1.04 -> 0.98 -> 1.0)
                  if (u < 0.48) {
                    const s = Math.sin((u / 0.48) * Math.PI)
                    columnLandingScaleY[column] = 1 - 0.07 * s
                    columnLandingScaleX[column] = 1 + 0.04 * s
                  } else {
                    const s = Math.sin(((u - 0.48) / 0.52) * Math.PI)
                    columnLandingScaleY[column] = 1 + 0.03 * s
                    columnLandingScaleX[column] = 1 - 0.02 * s
                  }
                } else {
                  columnContainer.position.y = reelTop
                }
              }
            } else {
              columnContainer.scale.set(1, 1)
              columnContainer.position.y = reelTop
            }
          }

          if (!active.stopped[column]) {
            allStopped = false
            const prevStopped = column === 0 || active.stopped[column - 1]
            const isTeaseActiveCol = anticipationSet.has(column) && prevStopped
            if (anticipationSet.has(column)) {
              if (prevStopped && primaryAnticipationCol < 0) {
                primaryAnticipationCol = column
                if (!active.anticipationPlayedCols.has(column) && active.speed !== 'instant' && !active.slammed) {
                  active.anticipationPlayedCols.add(column)
                  active.teaseTickTimer = 0
                  active.teaseTickCount = 0
                  active.teaseSparkTimer = 0
                  playSound('slotAnticipation')
                  triggerHaptic('teasePulse')
                  if (!active.tensionDucked) {
                    active.tensionDucked = true
                    bgmEngine.setTensionDuck(true)
                  }
                  if (!active.teaseStreamSent && !active.isReplay) {
                    active.teaseStreamSent = true
                    pushStreamEvent({ kind: 'tease', game: template.id })
                  }
                  const activeH = heights[column] ?? template.rows
                  aimMascotAtCellRef.current(column, Math.floor(activeH / 2), activeH)
                  triggerMascotTeasePulseRef.current('tease')
                  active.anticipationMoodSent = true
                }
              }
              if (primaryAnticipationCol >= 0) {
                activeAnticipationCols.push(column)
              }
            }

            const colCells = columnViews[column] ?? []
            const bufferCell = columnBufferCells[column]
            const activeRows = Math.min(heights[column] ?? template.rows, colCells.length)
            const dynH = getColumnCellHeight(column, heights)
            const rowStride = Math.max(1, dynH + gap)
            const localT = active.elapsed - column * kickStagger

            // Hide unused row slots on Megaways columns
            for (let row = activeRows; row < colCells.length; row += 1) {
              colCells[row].container.visible = false
            }

            let speedRatio = 0
            let stretchX = 1
            let stretchY = 1

            if (localT <= 0) {
              // Staggered pre-kick rest (32ms left-to-right wave)
              active.colScrollPx[column] = 0
              active.colVelocityPx[column] = 0
              speedRatio = 0
            } else if (localT < kickDur && active.colDecelStartTime[column] < 0) {
              // Phase 1: Anticipation Kickback (0..75ms crisp -14px upward wind-up via easeOutQuad)
              const ku = localT / kickDur
              const easeOutQuad = 1 - (1 - ku) * (1 - ku)
              active.colScrollPx[column] = reducedMotionRef.current ? 0 : -14 * easeOutQuad
              active.colVelocityPx[column] = 0
              speedRatio = 0
              stretchY = 1 + 0.025 * easeOutQuad
              stretchX = 1 - 0.015 * easeOutQuad
            } else {
              const cruiseSpeed = rowStride * (isTeaseActiveCol ? (isTurboSpin ? 30 : 25) : isTurboSpin ? 26 : 19.5)
              const decelWindowStart = scheduledStopAt - decelDur

              if (active.elapsed >= decelWindowStart) {
                // Phase 3 Approach: Seamless deceleration feeding exact final landed symbols from above
                if (active.colDecelStartTime[column] < 0) {
                  active.colDecelStartTime[column] = active.elapsed
                  active.colDecelStartPos[column] = Math.max(0, active.colScrollPx[column])
                  const curVel = Math.max(rowStride * 10, active.colVelocityPx[column] || cruiseSpeed)
                  const minStepsAhead = Math.max(
                    activeRows + 1,
                    Math.ceil((curVel * decelDur * 0.65) / rowStride),
                  )
                  const curStep = Math.floor(active.colDecelStartPos[column] / rowStride)
                  active.colStopStep[column] = curStep + minStepsAhead
                  active.colDecelEndPos[column] = active.colStopStep[column] * rowStride
                }
                const remDur = Math.max(0.016, scheduledStopAt - active.colDecelStartTime[column])
                const du = Math.min(1, Math.max(0, (active.elapsed - active.colDecelStartTime[column]) / remDur))
                const decelEase = 0.62 * du + 0.38 * (1 - (1 - du) * (1 - du))
                active.colScrollPx[column] =
                  active.colDecelStartPos[column] +
                  (active.colDecelEndPos[column] - active.colDecelStartPos[column]) * decelEase
                speedRatio = Math.max(0.05, 1 - du * 0.95)
              } else {
                // Phase 2: Smooth S-curve acceleration into Silky Motion-Blur Cruise
                const spinT = Math.max(0, localT - kickDur)
                const accelU = Math.min(1, spinT / accelDur)
                const smoothAccel = accelU * accelU * (3 - 2 * accelU)
                const targetVel = cruiseSpeed * smoothAccel
                active.colVelocityPx[column] += (targetVel - active.colVelocityPx[column]) * Math.min(1, dt * 24)
                active.colScrollPx[column] += active.colVelocityPx[column] * dt
                speedRatio = Math.min(isTeaseActiveCol ? 1.18 : 1.0, active.colVelocityPx[column] / Math.max(1, cruiseSpeed))
              }

              // Vertical directional motion stretch (scaleY: 1.14..1.20 at cruise, unwinding cleanly on approach)
              if (!reducedMotionRef.current) {
                stretchY = 1 + speedRatio * 0.17
                stretchX = 1 - speedRatio * 0.032
              }
            }

            active.colSpinSpeedRatio[column] = speedRatio
            setColumnMotionBlur(column, speedRatio)

            // Continuous sub-pixel vertical wrap across (activeRows + 1) cells with ZERO stuttering jumps
            const scrollPx = active.colScrollPx[column]
            const stepIndex = Math.floor(scrollPx / rowStride)
            const subPx = scrollPx - stepIndex * rowStride
            const isFirstSpinFrame = active.lastCycle[column] < 0
            if (isFirstSpinFrame) active.lastCycle[column] = 0

            if (bufferCell) {
              const topStripIdx = stepIndex + 1
              const topSym = resolveStripSymbol(column, topStripIdx, activeRows)
              paintSpinningCell(
                bufferCell,
                topSym,
                dynH,
                -rowStride + subPx + dynH / 2,
                stretchX,
                stretchY,
                Math.abs(topStripIdx) + column,
                isFirstSpinFrame,
              )
            }
            for (let row = 0; row < activeRows; row += 1) {
              const cell = colCells[row]
              const stripIdx = stepIndex - row
              const sym = resolveStripSymbol(column, stripIdx, activeRows)
              paintSpinningCell(
                cell,
                sym,
                dynH,
                row * rowStride + subPx + dynH / 2,
                stretchX,
                stretchY,
                Math.abs(stripIdx) + column,
                isFirstSpinFrame,
              )
            }
          }
        }

        // Advance post-tease landing flash timer cleanly
        if (active.teaseFlashCol >= 0) {
          active.teaseFlashAge += dt
          if (active.teaseFlashAge >= (active.teaseFlashHit ? 0.38 : 0.24)) {
            active.teaseFlashCol = -1
            active.teaseFlashAge = 0
          }
        }

        // Escalating tension tick cues (rate 1.15 -> 1.55) + rising golden/cyan sparks during TEASE MODE
        if (
          !allStopped &&
          primaryAnticipationCol >= 0 &&
          active.speed !== 'instant' &&
          !active.slammed
        ) {
          const tickStep = active.speed === 'turbo' ? 0.065 : 0.105
          active.teaseTickTimer += dt
          if (active.teaseTickTimer >= tickStep) {
            active.teaseTickTimer = 0
            const teaseRate = Math.min(1.55, 1.15 + active.teaseTickCount * 0.055)
            active.teaseTickCount += 1
            playSound('tick', {
              rate: teaseRate,
              volumeScale: 0.52,
              pan: ((primaryAnticipationCol / Math.max(1, template.reels - 1)) - 0.5) * 0.45,
            })
          }
          if (!reducedMotionRef.current) {
            const sparkStep = active.speed === 'turbo' ? 0.055 : 0.085
            active.teaseSparkTimer += dt
            if (active.teaseSparkTimer >= sparkStep) {
              active.teaseSparkTimer = 0
              spawnTeaseSparks(primaryAnticipationCol, Math.floor(active.elapsed * 30))
            }
          }
        }

        const teaseFlashSpec =
          active.teaseFlashCol >= 0 && active.speed !== 'instant' && !active.slammed
            ? { col: active.teaseFlashCol, age: active.teaseFlashAge, hit: active.teaseFlashHit }
            : null

        const isTeaseModeActive = Boolean(
          !allStopped && activeAnticipationCols.length > 0 && !active.slammed && active.speed !== 'instant',
        )

        // Smooth 2-scatter tease spotlight dimming on already-stopped non-scatter columns (scatter columns stay full 1.0)
        const teaseSpotlightActive = Boolean(
          primaryAnticipationCol >= 0 &&
            !allStopped &&
            !reducedMotionRef.current &&
            active.speed !== 'instant' &&
            !active.slammed,
        )
        const colAlphaLerp = Math.min(1, dt * 11)
        for (let col = 0; col < columnContainers.length; col += 1) {
          const colContainer = columnContainers[col]
          if (!colContainer) continue
          let targetAlpha = 1
          if (teaseSpotlightActive && active.stopped[col]) {
            const activeH = Math.min(heights[col] ?? template.rows, active.result.grid[col]?.length ?? template.rows)
            let colHasScatter = false
            for (let r = 0; r < activeH; r += 1) {
              if (scatterIds.has(active.result.grid[col]?.[r] ?? '')) {
                colHasScatter = true
                break
              }
            }
            if (!colHasScatter) {
              targetAlpha = 0.7
            }
          }
          if (active.slammed || active.speed === 'instant' || reducedMotionRef.current) {
            colContainer.alpha = 1
          } else {
            colContainer.alpha += (targetAlpha - colContainer.alpha) * colAlphaLerp
            if (Math.abs(colContainer.alpha - targetAlpha) < 0.004) {
              colContainer.alpha = targetAlpha
            }
          }
        }

        if (allStopped) {
          if (active.allStoppedAt === null) {
            active.allStoppedAt = active.elapsed
          }
          if (active.tensionDucked) {
            active.tensionDucked = false
            bgmEngine.setTensionDuck(false)
          }
          restoreAllReelBrightness()
          active.postStopElapsed += dt
          if (teaseFlashSpec) {
            drawScatterAnticipation(
              [],
              -1,
              active.result.grid,
              heights,
              active.stopped,
              active.elapsed,
              scatterIds,
              teaseFlashSpec,
            )
          } else {
            anticipationOverlay.clear()
          }
          cameraTargetZoom = 1
          anticipationVignette.clear()
        } else {
          drawScatterAnticipation(
            activeAnticipationCols,
            primaryAnticipationCol,
            active.result.grid,
            heights,
            active.stopped,
            active.elapsed,
            scatterIds,
            teaseFlashSpec,
          )
          if (isTeaseModeActive && !reducedMotionRef.current) {
            cameraTargetZoom = 1.032
            drawAnticipationVignette(active.elapsed)
          } else {
            cameraTargetZoom = 1
            anticipationVignette.clear()
          }
        }

        currentReelHeights = heights
        showSettledWinPulse = allStopped

        // Bottom frame mechanic badge — NEVER displays `VS ·` on Blue Samurai or non-Duel slots!
        let leftHeaderText: string
        if (template.mechanicFamily === 'megaways') {
          if (allStopped) {
            leftHeaderText = `WAYS: ${active.result.waysToWin.toLocaleString()}`
          } else {
            let liveWays = 1
            for (let c = 0; c < template.reels; c += 1) {
              if (active.stopped[c]) {
                liveWays *= heights[c] ?? template.rows
              } else {
                const span = (template.maxRows ?? 6) - (template.minRows ?? 2) + 1
                liveWays *= (template.minRows ?? 2) + (Math.floor(active.elapsed * 18 + c * 5) % span)
              }
            }
            leftHeaderText = `WAYS: ${liveWays.toLocaleString()}`
          }
        } else if (allStopped) {
          leftHeaderText = computeActiveMechanicPill(template, active.result, active.cascadeBadgeMult)
        } else {
          leftHeaderText = template.mechanicShortBadge
        }

        const rightText =
          freeSpinsRef.current > 0
            ? `FS ${freeSpinsRef.current} · ${Math.max(1, globalMultRef.current)}×`
            : `${active.result.effectiveMultiplier.toFixed(active.result.effectiveMultiplier % 1 === 0 ? 0 : 1)}× MULT`
        updateBottomFrameRail(
          leftHeaderText,
          rightText,
          allStopped && (active.result.totalPayout > 0 || freeSpinsRef.current > 0),
          0.5 + 0.5 * Math.sin(active.elapsed * 10),
        )

        const cascades = active.result.cascades
        const runCascadePhysics = allStopped && cascades.length > 0 && active.speed !== 'instant'
        const turboScale =
          active.speed === 'super-turbo' ? 0.34 : active.speed === 'turbo' ? 0.65 : 1.0
        // Part 4: 2-Stage Cascade Shatter (Stage 1 highlight + 90ms white-hot flash -> Stage 2 outward crystal shatter & column-staggered gravity refill)
        const phaseADur = 0.34 * turboScale
        const phaseBDur = 0.30 * turboScale
        const stepCycleDur = phaseBDur + phaseADur
        const cascadeTotalDur = runCascadePhysics
          ? phaseADur + Math.max(0, cascades.length - 1) * stepCycleDur + 0.22 * turboScale
          : 0

        const beat2Dur = active.beat2Duration
        const beat3Start = Math.max(beat2Dur, cascadeTotalDur)
        const beat3Dur = active.beat3Duration
        const totalPostStopDur = active.speed === 'instant' ? 0 : beat3Start + beat3Dur

        // Beat 2 showdown state tracking
        const isDuelSlot = template.signatureMechanic === 'duel-vs'
        const hasDuelShowdown =
          isDuelSlot &&
          ((active.result.duelShowdowns?.length ?? 0) > 0 || active.result.duelMultipliers.length > 0)
        const duelSlamAt = active.speed === 'turbo' ? 0.42 : 0.90
        let activeDuelFlipStep = -1
        let maxKatanaCols: number | undefined
        let maxHoldCoins: number | undefined

        if (allStopped && active.speed !== 'instant' && !active.skipPostStop) {
          // Part 3: 3-Scatter Bonus Portal Convergence (luminous golden tethers -> grid center -> expanding portal ring + FREE SPINS UNLOCKED stamp + AnimeCutInOverlay!)
          const bonusPortalEligible =
            active.result.freeSpinsAwarded > 0 ||
            (active.result.bonusTriggered && active.result.scatterCount >= 3)
          if (bonusPortalEligible) {
            if (!active.bonusPortalTriggered) {
              active.bonusPortalTriggered = true
              active.bonusPortalAge = 0.001
              const scatterCoords: Array<[number, number]> = []
              for (let c = 0; c < template.reels; c += 1) {
                const activeH = Math.min(heights[c] ?? template.rows, active.result.grid[c]?.length ?? template.rows)
                for (let r = 0; r < activeH; r += 1) {
                  if (scatterIds.has(active.result.grid[c]?.[r] ?? '')) {
                    scatterCoords.push([c, r])
                  }
                }
              }
              active.bonusPortalScatterCells = scatterCoords
              active.cutInTriggered = true
              playSound('slotBonusIntro')
              triggerHaptic('bigWin')
              triggerCameraImpact(6.4, 0.34, 0, -1, 0.065)
              spawnRadialSparks(frameX + frameW / 2, frameY + frameH / 2, 26, 0xffd43b, 0xfffbeb)
              triggerAnimeCutInRef.current({
                title: 'FREE SPINS UNLOCKED!',
                subtitle:
                  active.result.freeSpinsAwarded > 0
                    ? `+${active.result.freeSpinsAwarded} FREE SPINS · ${template.title.toUpperCase()}`
                    : `${template.title.toUpperCase()} BONUS PORTAL`,
                badge: `${Math.max(3, active.result.scatterCount)} SCATTERS`,
                accentHex: '#ffd43b',
                secondaryHex: template.atmosphere.accentHex,
                durationMs: active.speed === 'turbo' ? 620 : 920,
              })
            } else {
              active.bonusPortalAge += dt
            }
            drawBonusPortalConvergence(
              active.bonusPortalScatterCells,
              heights,
              active.bonusPortalAge,
              active.result.freeSpinsAwarded,
            )
          }

          // BEAT 2A: Duel VS rapid alternating Outlaw vs Sheriff multiplier flip (~0.9s) + gunshot sparks -> SLAM!
          if (hasDuelShowdown) {
            if (active.postStopElapsed < duelSlamAt) {
              activeDuelFlipStep = Math.floor(active.postStopElapsed * 15)
              active.duelFlipTickTimer += dt
              if (active.duelFlipTickTimer >= 0.14) {
                active.duelFlipTickTimer = 0
                playSound('tick', { rate: 1.08 + (activeDuelFlipStep % 4) * 0.12, volumeScale: 0.45 })
                const duelCols = Array.from(
                  new Set([
                    ...(active.result.duelShowdowns?.map((d) => d.column) ?? []),
                    ...active.result.duelMultipliers.map((d) => d.column),
                  ]),
                )
                for (const col of duelCols) {
                  const pt = getCellCenter(col, Math.floor(template.rows / 2), heights)
                  spawnRadialSparks(pt.cx, pt.cy, 6, 0xfef08a, 0xf97316)
                }
              }
            } else if (!active.duelSlamPlayed) {
              active.duelSlamPlayed = true
              active.duelSlamAtTime = active.postStopElapsed
              playSound('slotDuelShot')
              triggerCameraImpact(7.2, 0.34, -0.92, 0.38, 0.065)
              const duelCols = Array.from(
                new Set([
                  ...(active.result.duelShowdowns?.map((d) => d.column) ?? []),
                  ...active.result.duelMultipliers.map((d) => d.column),
                ]),
              )
              for (const col of duelCols) {
                spawnDuelImpactSparks(col, heights)
              }
            }
          } else if (active.result.duelMultipliers.length > 0 && !active.duelSlamPlayed) {
            active.duelSlamPlayed = true
            active.duelSlamAtTime = active.postStopElapsed
            playSound('slotSlam')
            triggerCameraImpact(4.5, 0.24, -0.8, 0.6, 0.065)
          }

          // BEAT 2B: Katana xSplit staggered reel-by-reel slashes (0.18s apart Normal, 0.09s Turbo) with steel glint!
          if (template.signatureMechanic === 'katana-xsplit' && active.result.splitCells && active.result.splitCells.length > 0) {
            const sortedCols = Array.from(new Set(active.result.splitCells.map((sc) => sc.col))).sort((a, b) => a - b)
            const slashInterval = active.speed === 'turbo' ? 0.09 : 0.18
            const revealedCount = Math.min(sortedCols.length, Math.floor(active.postStopElapsed / slashInterval) + 1)
            maxKatanaCols = revealedCount
            for (let idx = 0; idx < revealedCount; idx += 1) {
              const col = sortedCols[idx]
              if (!active.katanaSlashedCols.has(col)) {
                active.katanaSlashedCols.add(col)
                playSound('slotKatanaSlash', { step: idx })
                triggerCameraImpact(5.2, 0.22, -0.86, 0.51, idx === 0 ? 0.065 : 0)
                const colSplits = active.result.splitCells.filter((sc) => sc.col === col)
                for (const sc of colSplits) {
                  const pt = getCellCenter(sc.col, sc.row, heights)
                  spawnRadialSparks(pt.cx, pt.cy, 12, 0x38bdf8, 0xc084fc)
                }
              }
            }
          }

          // BEAT 2C: Hold & Win sequential vault coin lock-in with chime escalation
          if (template.signatureMechanic === 'hold-and-win') {
            const totalCoins = active.result.holdAndWin?.lockedCoins.length ?? active.result.collectedValues.length
            if (totalCoins > 0) {
              const lockInterval = active.speed === 'turbo' ? 0.08 : 0.16
              const lockedNow = Math.min(totalCoins, Math.floor(active.postStopElapsed / lockInterval) + 1)
              maxHoldCoins = lockedNow
              while (active.holdCoinLockedCount < lockedNow) {
                const idx = active.holdCoinLockedCount
                active.holdCoinLockedCount += 1
                playSound('slotHoldFill', { step: Math.min(10, idx + 1) })
                const c = active.result.holdAndWin?.lockedCoins[idx]
                const cv = active.result.collectedValues[idx]
                const targetCol = c ? c.col : cv?.column ?? 0
                const targetRow = c ? c.row : cv?.row ?? 0
                const pt = getCellCenter(targetCol, targetRow, heights)
                spawnRadialSparks(pt.cx, pt.cy, 10, 0xfef08a, 0x34d399)
              }
            }
          }

          // BEAT 2D: Orb Accumulator rising pentatonic chimes staggered 0.22s apart as each orb launches!
          if (
            template.signatureMechanic === 'orb-accumulator' &&
            active.result.multiplierOrbs &&
            active.result.multiplierOrbs.length > 0
          ) {
            const orbStep = active.speed === 'turbo' ? 0.11 : 0.22
            const launchedSoFar = Math.min(
              active.result.multiplierOrbs.length,
              Math.floor(active.postStopElapsed / orbStep) + 1,
            )
            while (active.orbLaunchIndex < launchedSoFar) {
              const idx = active.orbLaunchIndex
              active.orbLaunchIndex += 1
              if (idx > 0) {
                playSound('slotOrbFly', { step: idx })
              }
            }
          }

          if (active.result.collectedValues.length > 0 && !active.collectPlayed && template.signatureMechanic !== 'hold-and-win') {
            active.collectPlayed = true
            playSound('slotCollect')
          }

          if (!active.signatureSfxPlayed) {
            active.signatureSfxPlayed = true
            const res = active.result
            let signatureFired = false
            if (res.splitCells && res.splitCells.length > 0) {
              signatureFired = true
            }
            if (res.nudgeReels && res.nudgeReels.length > 0) {
              playSound('slotNudge', { step: res.nudgeReels[0].steps })
              triggerShake(3.5, 0.2)
              signatureFired = true
            }
            if (res.syncedReels && res.syncedReels.length >= 2) {
              playSound('slotThunder')
              triggerShake(5, 0.26)
              signatureFired = true
            }
            if (res.chargeMeter && res.chargeMeter.stage > 0) {
              playSound('slotMeterCharge', { step: res.chargeMeter.stage })
              signatureFired = true
            }
            if (res.bookExpandedReels && res.bookExpandedReels.length > 0) {
              playSound('slotBookFlip', { step: res.bookExpandedReels.length })
              triggerShake(4, 0.24)
              signatureFired = true
            }
            if (res.mysteryRevealedSymbolId) {
              playSound('slotMystery')
              signatureFired = true
            }
            if (res.bonusWheelMultiplier) {
              playSound('slotWheelLand')
              signatureFired = true
            }
            if (res.sandstormTriggered) {
              playSound('slotMystery')
              triggerShake(5, 0.28)
              signatureFired = true
            }
            if (res.multiplierSpots && Object.keys(res.multiplierSpots).length > 0 && res.totalPayout > 0) {
              const peak = Math.max(...Object.values(res.multiplierSpots))
              playSound('slotSpotDouble', { step: Math.min(8, Math.floor(Math.log2(Math.max(2, peak)))) })
              signatureFired = true
            }
            if (res.holdAndWin?.triggered) {
              signatureFired = true
            }
            const uniqueEvent = (res as SlotEvaluation & { uniqueEvent?: SlotUniqueEvent }).uniqueEvent
            launchMascotAttack(res, heights, active.speed)
            if (uniqueEvent?.headline) {
              signatureFired = true
              const eventColorNum = parseHexToNum(uniqueEvent.accentHex || template.atmosphere.accentHex, atm.rim)
              const affected = uniqueEvent.affectedCells ?? []
              if (affected.length > 0) {
                for (const [rawCol, rawRow] of affected) {
                  const clampedCol = Math.max(0, Math.min(template.reels - 1, rawCol))
                  const maxRowForCol = Math.max(0, (heights[clampedCol] ?? template.rows) - 1)
                  const clampedRow = Math.max(0, Math.min(maxRowForCol, rawRow))
                  const { cx, cy } = getCellCenter(clampedCol, clampedRow, heights)
                  spawnRadialSparks(cx, cy, 16, eventColorNum, 0xfff3bf)
                }
                const avgCol = affected.reduce((sum, cell) => sum + cell[0], 0) / affected.length
                const avgRow = affected.reduce((sum, cell) => sum + cell[1], 0) / affected.length
                aimMascotAtCellRef.current(avgCol, avgRow, heights[Math.round(avgCol)] ?? template.rows)
              }
              triggerUniqueEventCalloutRef.current(uniqueEvent)
            } else if (res.winningCells.length > 0) {
              const avgCol = res.winningCells.reduce((sum, cell) => sum + cell[0], 0) / res.winningCells.length
              const avgRow = res.winningCells.reduce((sum, cell) => sum + cell[1], 0) / res.winningCells.length
              aimMascotAtCellRef.current(avgCol, avgRow, heights[Math.round(avgCol)] ?? template.rows)
            }
            if (signatureFired || res.totalPayout > 0) {
              pushMascotMood('celebrate', 1800)
            }
          }

          if (active.result.totalPayout > 0 && !active.orbsSpawnedSteps.has(0)) {
            active.orbsSpawnedSteps.add(0)
            const initialGrid = cascades.length > 0 ? cascades[0].grid : active.result.grid
            if (spawnMultiplierOrbsForGrid(initialGrid, heights, active.result, 0, active.speed)) {
              active.hasFlyingOrbs = true
            }
          }

          // BEAT 3: Trigger 45ms impact hit-stop micro-pulse on initial win lock, win line fanfare, big-hit 65ms impact, popups & coin fountain!
          if (
            !active.winLockPulseTriggered &&
            active.result.totalPayout > 0 &&
            (active.postStopElapsed >= beat3Start || (runCascadePhysics && cascades.length > 0))
          ) {
            active.winLockPulseTriggered = true
            winLockRimTimer = 0.045
            if (!reducedMotionRef.current) {
              triggerCameraImpact(2.6, 0.16, 0, 1, 0.045)
            }
          }

          if (active.postStopElapsed >= beat3Start && active.result.totalPayout > 0) {
            if (
              !active.bigHitImpactPlayed &&
              active.result.stake > 0 &&
              active.result.totalPayout >= active.result.stake * 5
            ) {
              active.bigHitImpactPlayed = true
              const hitRatio = active.result.totalPayout / active.result.stake
              triggerCameraImpact(hitRatio >= 25 ? 7.4 : hitRatio >= 10 ? 5.8 : 4.6, 0.30, 0, 1, 0.065)
            }
            if (!runCascadePhysics && !active.winLinePlayed) {
              active.winLinePlayed = true
              playSound('slotWinLine')
            }

            if (!active.winPopupsSpawned && !runCascadePhysics) {
              active.winPopupsSpawned = true
              spawnWinPopupsForResult(active.result, heights)
            }

            if (
              !active.coinFountainSpawned &&
              active.result.stake > 0 &&
              (active.result.totalPayout >= active.result.stake * 10 || active.result.jackpotDrop)
            ) {
              active.coinFountainSpawned = true
              const multRatio = active.result.totalPayout / active.result.stake
              spawnCoinFountain(multRatio >= 35 ? 42 : multRatio >= 15 ? 32 : 22)
              triggerShake(multRatio >= 25 ? 7 : 4.5, 0.34)
              if (active.result.jackpotDrop || multRatio >= 50) {
                playSound('slotJackpot')
              } else {
                playSound('slotCoinShower')
              }
            }
          }
        }

        const coinLockProgress = Math.min(1, active.postStopElapsed / (0.38 * turboScale))
        const duelAnimProgress = Math.min(1, active.postStopElapsed / (0.32 * turboScale))

        // Beat 3 payline cycling index (0.45s per line Normal, 0.24s Turbo) when multiple lines win
        let focusedWinIdx: number | null = null
        if (allStopped && active.result.wins.length > 1 && active.postStopElapsed >= beat3Start && beat3Dur > 0) {
          const lineCycleStep = active.speed === 'turbo' ? 0.24 : 0.45
          const b3Elapsed = Math.max(0, active.postStopElapsed - beat3Start)
          if (b3Elapsed < beat3Dur * 0.85) {
            focusedWinIdx = Math.floor(b3Elapsed / lineCycleStep) % Math.min(6, active.result.wins.length)
          }
        }

        if (runCascadePhysics && active.postStopElapsed < cascadeTotalDur) {
          const t = active.postStopElapsed
          const totalCascades = cascades.length

          let activeStepIdx = 0
          let inDropPhase = false
          let localT = t

          if (t < phaseADur) {
            activeStepIdx = 0
            inDropPhase = false
            localT = t
          } else if (totalCascades > 1) {
            const afterFirst = t - phaseADur
            const rawStep = 1 + Math.floor(afterFirst / stepCycleDur)
            if (rawStep < totalCascades) {
              activeStepIdx = rawStep
              const rem = afterFirst - (rawStep - 1) * stepCycleDur
              if (rem < phaseBDur) {
                inDropPhase = true
                localT = rem
              } else {
                inDropPhase = false
                localT = rem - phaseBDur
              }
            } else {
              activeStepIdx = totalCascades - 1
              inDropPhase = false
              localT = phaseADur
            }
          } else {
            activeStepIdx = 0
            inDropPhase = false
            localT = phaseADur
          }

          const step = cascades[activeStepIdx]
          currentGrid = step.grid

          if (activeStepIdx > 0 && !inDropPhase && !active.orbsSpawnedSteps.has(activeStepIdx)) {
            active.orbsSpawnedSteps.add(activeStepIdx)
            if (spawnMultiplierOrbsForGrid(step.grid, heights, active.result, activeStepIdx, active.speed)) {
              active.hasFlyingOrbs = true
            }
          }

          if (activeStepIdx > 0 || totalCascades === 1) {
            if (active.cascadeBadgeStep !== activeStepIdx) {
              active.cascadeBadgeStep = activeStepIdx
              active.cascadeBadgeAnim = 0
              active.cascadeBadgeMult = step.cascadeMultiplier
            } else {
              active.cascadeBadgeAnim += dt
            }
            updateCascadeBadge(step.cascadeMultiplier, active.cascadeBadgeAnim, 1)
          } else {
            cascadeBadgeContainer.visible = false
          }

          if (inDropPhase && activeStepIdx > 0) {
            const prevStep = cascades[activeStepIdx - 1]
            const rawDrops = computeCascadeDropMap(
              prevStep.winningCells,
              heights,
              template.reels,
              template.rows,
              getColumnCellHeight,
              gap,
            )
            const animatedDrops = new Map<string, number>()
            const dropBounceScale = new Map<string, number>()
            const maxColDrop = new Map<number, number>()
            for (const [key, maxDropPx] of rawDrops.entries()) {
              const colIdx = Number(key.split(':')[0]) || 0
              maxColDrop.set(colIdx, Math.max(maxColDrop.get(colIdx) ?? 1, maxDropPx))
            }
            for (const [key, maxDropPx] of rawDrops.entries()) {
              const parts = key.split(':')
              const colIdx = Number(parts[0]) || 0
              const rowIdx = Number(parts[1]) || 0
              const colRows = heights[colIdx] ?? template.rows
              // Phase 4: Real quadratic gravity drop (0.5 * g * t^2) with crisp column-staggered refill & elastic bounce
              const cellDelay = (colIdx * 0.022 + Math.max(0, colRows - 1 - rowIdx) * 0.01) * turboScale
              const availDur = Math.max(0.06, phaseBDur - cellDelay)
              const bounceDur = availDur * 0.28
              const maxFallDur = Math.max(0.04, availDur - bounceDur)
              const colPeak = maxColDrop.get(colIdx) ?? maxDropPx
              const fallDur = Math.max(0.04, maxFallDur * Math.sqrt(maxDropPx / Math.max(1, colPeak)))
              const gravityAccel = (2 * maxDropPx) / Math.max(0.0004, fallDur * fallDur)
              const tCell = localT - cellDelay

              let dropRem = 0
              if (tCell <= 0) {
                dropRem = maxDropPx
              } else if (tCell < fallDur) {
                dropRem = Math.max(0, maxDropPx - 0.5 * gravityAccel * tCell * tCell)
              } else {
                // Staggered spring-overshoot bounce landing (easeOutBack recoil + crisp squash-and-stretch)
                const bounceU = Math.min(1, (tCell - fallDur) / Math.max(0.02, bounceDur))
                const springOvershoot = (1 - easeOutBack(bounceU, 2.05)) * Math.min(15, maxDropPx * 0.14)
                dropRem = -springOvershoot
                dropBounceScale.set(key, Math.sin(bounceU * Math.PI * 1.6) * (1 - bounceU) * 1.15)
              }
              animatedDrops.set(key, dropRem)
            }
            renderSymbols(
              step.grid,
              heights,
              false,
              active.stopped,
              active.result,
              [],
              {
                pulseCells: new Set<string>(),
                pulseScale: 1,
                pulseAlpha: 1,
                dropOffsets: animatedDrops,
                dropBounceScale,
              },
              coinLockProgress,
              columnSquish,
              maxHoldCoins,
              false,
              columnLandingScaleX,
              columnLandingScaleY,
            )
            animateLivingCells(heights, active.stopped, undefined, false, false, dt, 1)
            winLineOverlay.clear()
          } else {
            const phaseU = Math.min(1, localT / Math.max(0.01, phaseADur))
            const isFinalStep = activeStepIdx === totalCascades - 1
            const pulseSet = new Set(step.winningCells.map(([c, r]) => `${c}:${r}`))

            // Stage 1: Crisp ~90ms white-hot incandescent flash right before outward shard burst (phaseU 0.38..0.64)
            let cascadeHotFlash = 0
            if (phaseU >= 0.38 && phaseU < 0.65) {
              const flashU = (phaseU - 0.38) / 0.27
              cascadeHotFlash = Math.sin(flashU * Math.PI)
            }

            if (phaseU >= 0.62 && !active.cascadeBurstPlayed.has(activeStepIdx)) {
              active.cascadeBurstPlayed.add(activeStepIdx)
              spawnCascadeShatterBurst(step.winningCells, heights)
              if (template.signatureMechanic === 'xbomb-row-shatter') {
                const det = active.result.xbombDetonations?.[activeStepIdx]
                const detRow = det?.shatteredRow
                const targetRow =
                  detRow ?? Math.min((template.maxRows ?? 6) - 1, (template.minRows ?? 3) + activeStepIdx)
                const rowShattered =
                  targetRow >= (template.minRows ?? 3) && targetRow < (active.result.unlockedRows ?? 6)
                if (rowShattered) {
                  spawnRowUnlockShatterBurst(targetRow)
                }
                if (template.id === 'obsidian-shatter' && (det || rowShattered)) {
                  const shockTargets: Array<[number, number]> = []
                  if (det) shockTargets.push([det.col, det.row])
                  if (rowShattered) {
                    for (let c = 0; c < template.reels; c += 2) {
                      shockTargets.push([c, targetRow])
                    }
                  }
                  if (shockTargets.length > 0) {
                    spawnHeroineSynergyAttack('obsidian-crystal-shockwave', shockTargets, heights)
                    triggerMascotReaction('attack', 680)
                  }
                }
              }
              if (template.signatureMechanic === 'gold-plated-ways' && active.result.goldWildFlips?.length) {
                const stepFlips = active.result.goldWildFlips
                  .filter((f) => f.step === activeStepIdx + 1)
                  .map((f) => [f.col, f.row] as [number, number])
                if (stepFlips.length > 0) {
                  spawnGoldWildFlipBurst(stepFlips, heights)
                  if (template.id === 'jade-qipao-ways') {
                    spawnHeroineSynergyAttack('jade-fan-sweep', stepFlips, heights)
                    triggerMascotReaction('attack', 660)
                  }
                }
              }
              if (
                template.id === 'prism-pop' &&
                (activeStepIdx >= 1 || (active.result.jumpingWilds?.length ?? 0) > 0)
              ) {
                const jwTargets: Array<[number, number]> =
                  active.result.jumpingWilds?.map((jw) => [jw.col, jw.row] as [number, number]) ?? []
                const prismCascadeTargets =
                  jwTargets.length > 0 ? jwTargets : step.winningCells.slice(0, 6)
                if (prismCascadeTargets.length > 0) {
                  spawnHeroineSynergyAttack('prism-laser-cascade', prismCascadeTargets, heights)
                  triggerMascotReaction('attack', 640)
                }
              }
              if (step.stepPayout > 0 && step.winningCells.length > 0) {
                const mid = step.winningCells[Math.floor(step.winningCells.length / 2)]
                const pt = getCellCenter(mid[0], mid[1], heights)
                spawnFloatingWinPopup(pt.cx, pt.cy, step.stepPayout, pt.dynH * 0.46)
              }
              playSound('slotCascade', {
                step: activeStepIdx,
                rate: pentatonicRateForStep(activeStepIdx),
              })
              triggerHaptic('cascade')
              if (activeStepIdx >= 2) triggerShake(3.2, 0.16)
            }

            // Winning symbol pop: crisp scale 1.0 -> 1.18 -> white-hot flash -> 0 shatter burst!
            let pulseScale = 1
            let pulseAlpha = 1
            if (phaseU < 0.62) {
              const rise = phaseU / 0.62
              const easeOut = 1 - Math.pow(1 - rise, 2.2)
              pulseScale = 1 + 0.18 * easeOut
            } else if (!isFinalStep) {
              const shatterU = (phaseU - 0.62) / 0.38
              pulseScale = 1.18 * Math.max(0, 1 - shatterU * shatterU)
              pulseAlpha = Math.max(0, 1 - shatterU * 1.18)
            } else {
              const settleU = (phaseU - 0.62) / 0.38
              pulseScale = 1.18 - 0.18 * settleU
              pulseAlpha = 1
            }

            renderSymbols(
              step.grid,
              heights,
              false,
              active.stopped,
              active.result,
              step.winningCells,
              {
                pulseCells: pulseSet,
                pulseScale,
                pulseAlpha,
                dropOffsets: new Map<string, number>(),
              },
              coinLockProgress,
              columnSquish,
              maxHoldCoins,
              false,
              columnLandingScaleX,
              columnLandingScaleY,
            )
            animateLivingCells(
              heights,
              active.stopped,
              step.winningCells,
              true,
              false,
              dt,
              0.42,
              cascadeHotFlash,
            )
            drawWinLinePulses(active.result, heights, idleClock, step.winningCells)
          }
          renderExpandedWildOverlays(active.result, false)
        } else {
          if (!allStopped) {
            cascadeBadgeContainer.visible = false
          }
          const finalGrid =
            runCascadePhysics && cascades.length > 0
              ? cascades[cascades.length - 1].grid
              : active.result.grid
          const finalWinningCells =
            runCascadePhysics && cascades.length > 0
              ? cascades[cascades.length - 1].winningCells
              : undefined
          currentGrid = finalGrid
          renderSymbols(
            finalGrid,
            heights,
            !allStopped,
            active.stopped,
            active.result,
            finalWinningCells,
            undefined,
            coinLockProgress,
            columnSquish,
            maxHoldCoins,
            isTeaseModeActive,
            columnLandingScaleX,
            columnLandingScaleY,
          )
          const inBeat3Win = allStopped && active.result.totalPayout > 0 && active.postStopElapsed >= beat3Start
          const beat3FocusCells =
            inBeat3Win && focusedWinIdx !== null && active.result.wins[focusedWinIdx]
              ? active.result.wins[focusedWinIdx].cells
              : finalWinningCells ?? active.result.winningCells
          animateLivingCells(
            heights,
            active.stopped,
            beat3FocusCells,
            inBeat3Win,
            false,
            dt,
            0.42,
          )
          if (inBeat3Win) {
            drawWinLinePulses(active.result, heights, idleClock, beat3FocusCells, focusedWinIdx)
          }
          const duelSlamRecoil =
            active.duelSlamAtTime >= 0
              ? Math.max(0, 1 - (active.postStopElapsed - active.duelSlamAtTime) / 0.36)
              : 0
          renderExpandedWildOverlays(
            active.result,
            allStopped,
            duelAnimProgress,
            active.elapsed,
            false,
            activeDuelFlipStep,
            duelSlamRecoil,
          )
          if (
            allStopped &&
            active.postStopElapsed >= beat3Start &&
            !active.cascadeBurstPlayed.has(0) &&
            active.result.winningCells.length > 0 &&
            active.speed !== 'instant'
          ) {
            active.cascadeBurstPlayed.add(0)
            spawnGoldenBurst(active.result.winningCells, heights)
          }
        }

        renderSignatureOverlays(active.result, heights, allStopped, active.elapsed, active.postStopElapsed, maxKatanaCols)

        // BEAT 3: Smooth Rolling Win Odometer Count-Up (0.00 GC -> finalWin GC) with throttled rhythmic ticks!
        let liveOdometerVal = 0
        if (active.result.totalPayout > 0 && allStopped) {
          if (active.speed === 'instant' || active.skipPostStop || beat3Dur <= 0) {
            liveOdometerVal = active.result.totalPayout
          } else if (active.postStopElapsed >= beat3Start) {
            const b3Progress = Math.min(1, (active.postStopElapsed - beat3Start) / Math.max(0.05, beat3Dur))
            const easedCounter = 1 - Math.pow(1 - b3Progress, 2.3)
            liveOdometerVal = active.result.totalPayout * easedCounter

            // Rhythmic coin tick audio (throttled cleanly every ~80ms)
            if (b3Progress < 0.97) {
              active.odometerTickTimer += dt
              if (active.odometerTickTimer >= 0.08) {
                active.odometerTickTimer = 0
                playSound('tick', { rate: 0.92 + b3Progress * 0.5, volumeScale: 0.40 })
              }
            }

            // Emit smoothly to bottom SlotCinemaConsole Last Win (GC) readout
            if (Math.abs(liveOdometerVal - active.lastOdometerEmit) >= 0.01) {
              active.lastOdometerEmit = liveOdometerVal
              onWinCountUpRef.current?.(liveOdometerVal)
            }
          }
        }
        winCounter.text = `${liveOdometerVal.toFixed(2)} GC`

        const pulse = 0.85 + Math.sin(active.elapsed * 7) * 0.08
        glow.alpha = allStopped ? pulse : 0.92
        spotlight.alpha = allStopped && active.result.totalPayout > 0 ? 0.65 + Math.sin(active.elapsed * 5) * 0.25 : 0.2

        streaks.clear()
        if (!allStopped && !reducedMotionRef.current) {
          // Subtle vertical directional speed-streak sheen lines behind each currently-cruising reel column
          const bayH = Math.max(1, frameH - pad * 2)
          for (let col = 0; col < template.reels; col += 1) {
            if (active.stopped[col]) continue
            const spdRatio = active.colSpinSpeedRatio[col] ?? 0
            if (spdRatio < 0.12) continue
            const colX = frameX + pad + col * (cellW + gap)
            for (let lane = 0; lane < 4; lane += 1) {
              const lx = colX + cellW * (0.14 + lane * 0.24)
              const segH = Math.min(bayH * 0.42, 34 + (lane % 2) * 20)
              const travelY = ((active.elapsed * (520 + lane * 95) + col * 67 + lane * 43) % (bayH + segH)) - segH
              const sy0 = Math.max(frameY + pad, frameY + pad + travelY)
              const sy1 = Math.min(frameY + pad + bayH, frameY + pad + travelY + segH)
              if (sy1 > sy0 + 2) {
                streaks.rect(lx, sy0, lane % 2 === 0 ? 1.8 : 1.2, sy1 - sy0)
                streaks.fill({
                  color: lane === 1 ? 0xffffff : atm.glow,
                  alpha: Math.min(0.24, spdRatio * (lane === 1 ? 0.14 : 0.12)),
                })
              }
            }
          }
        }

        const readyToFinish =
          allStopped &&
          (active.speed === 'instant' ||
            active.skipPostStop ||
            (active.postStopElapsed >= totalPostStopDur && flyingOrbs.length === 0))

        if (readyToFinish) {
          if (active.tensionDucked) {
            active.tensionDucked = false
            bgmEngine.setTensionDuck(false)
          }
          clearAllColumnMotionBlur()
          bonusPortalLayer.clear()
          bonusPortalStampContainer.visible = false
          settledWinClock = 0
          columnContainers.forEach((col) => {
            col.scale.set(1, 1)
            col.position.y = reelTop
            if (active.slammed || active.speed === 'instant' || reducedMotionRef.current) {
              col.alpha = 1
            }
          })
          columnBufferCells.forEach((buf) => {
            buf.container.visible = false
          })
          anticipationOverlay.clear()
          restoreAllReelBrightness()
          lastSettledEval = active.result
          showSettledWinPulse =
            active.result.totalPayout > 0 ||
            active.result.duelMultipliers.length > 0 ||
            (active.result.bookExpandedReels?.length ?? 0) > 0
          settledCascadeBadgeFade = cascadeBadgeContainer.visible ? 1.4 : 0

          if (active.result.cascades.length > 0) {
            currentGrid = active.result.cascades[active.result.cascades.length - 1].grid
          } else {
            currentGrid = active.result.grid
          }
          renderSymbols(
            currentGrid,
            heights,
            false,
            Array.from({ length: template.reels }, () => true),
            active.result,
            active.result.cascades.length > 0
              ? active.result.cascades[active.result.cascades.length - 1].winningCells
              : active.result.winningCells,
            undefined,
            1,
          )
          renderExpandedWildOverlays(active.result, showSettledWinPulse, 1, idleClock, true, -1)
          renderSignatureOverlays(active.result, heights, true, idleClock, totalPostStopDur)

          if (active.result.totalPayout > 0) {
            drawWinLinePulses(active.result, heights, idleClock)
            onWinCountUpRef.current?.(active.result.totalPayout)
          } else {
            winLineOverlay.clear()
          }
          winCounter.text = `${active.result.totalPayout.toFixed(2)} GC`
          const finishedResult = active.result
          const wasSkipped = active.skipPostStop
          spinRef.current = null
          syncTelemetryFromResult(finishedResult)

          const isScatterNearMiss =
            finishedResult.scatterCount >= 2 &&
            finishedResult.freeSpinsAwarded === 0 &&
            !finishedResult.bonusTriggered
          const finishedRatio = finishedResult.stake > 0 ? finishedResult.totalPayout / finishedResult.stake : 0
          const finishedRoundKey =
            finishedResult.fairness.digest ||
            `${template.id}-${finishedResult.fairness.nonce}-${celebrationIdRef.current + 1}`

          if (finishedResult.totalPayout > 0) {
            if (!active.isReplay && finishedRatio >= 10) {
              const betMode: SpinReplayBetMode =
                freeSpinsRef.current > 0 ? 'free-spin' : 'base'
              spinReplayStore.getState().recordNotableSpin({
                slotId: template.id,
                clientSeed: finishedResult.fairness.clientSeed,
                serverSeedHash: finishedResult.fairness.serverSeedHash,
                nonce: finishedResult.fairness.nonce,
                stake: finishedResult.stake,
                betMode,
                oddsMode: oddsModeStore.getState().mode,
                winMultiplier: finishedRatio,
                totalPayout: finishedResult.totalPayout,
                snapshot: {
                  grid: finishedResult.grid,
                  reelHeights: finishedResult.reelHeights,
                  effectiveMultiplier: finishedResult.effectiveMultiplier,
                  totalPayout: finishedResult.totalPayout,
                  waysToWin: finishedResult.waysToWin,
                  freeSpinsAwarded: finishedResult.freeSpinsAwarded,
                  bonusWheelMultiplier: finishedResult.bonusWheelMultiplier,
                  topTrackerRow: finishedResult.topTrackerRow,
                  syncedReels: finishedResult.syncedReels,
                },
              })
            }
            if (
              !active.isReplay &&
              finishedResult.freeSpinsAwarded > 0 &&
              enableCabinetBonusEntryRef.current &&
              active.speed !== 'instant'
            ) {
              setBonusEntryOverlay({
                baseFreeSpins: finishedResult.freeSpinsAwarded,
                stakeGc: finishedResult.stake,
                gambleResolved: null,
              })
            }
            playSound('win')
            triggerHaptic(finishedRatio >= 15 ? 'bigWin' : 'win')
            if (active.speed !== 'instant' && !wasSkipped && finishedRatio >= 25 && !active.cutInTriggered) {
              triggerAnimeCutInRef.current({
                title:
                  finishedRatio >= 150
                    ? 'EPIC OVERDRIVE!'
                    : finishedRatio >= 75
                      ? 'SUPER STRIKE!'
                      : 'MEGA HIT!',
                subtitle: `${template.title.toUpperCase()} · +${formatGc(finishedResult.totalPayout)}`,
                badge: `${finishedRatio.toFixed(1)}× WIN`,
                accentHex: '#ffd43b',
                secondaryHex: template.atmosphere.accentHex,
                durationMs: 880,
              })
            }
            if (active.speed !== 'instant' && !wasSkipped && finishedRatio >= 15) {
              triggerWinCelebration(finishedResult.totalPayout, finishedResult.stake, finishedRoundKey, active.isReplay)
            } else if (isScatterNearMiss) {
              pushMascotMood('near-miss', 1100)
            } else if (finishedRatio >= 5 || finishedResult.bonusTriggered || finishedResult.freeSpinsAwarded > 0) {
              pushMascotMood('celebrate', 1650)
            } else {
              pushMascotMood('win', 1450)
            }
          } else {
            playSound('lose')
            if (isScatterNearMiss) {
              pushMascotMood('near-miss', 1100)
            } else if (active.anticipationMoodSent) {
              pushMascotMood('idle')
            }
          }
          onCompleteRef.current?.(finishedResult)
        }
      }

      app.ticker.add(ticker)
      const fpsSyncTicker = () => {
        const perf = perfProfileRef.current
        const isActive = Boolean(spinRef.current || celebrationRef.current || flyingOrbs.length > 0)
        const target = isActive ? perf.targetFps : perf.idleFps
        if (app.ticker.maxFPS !== target) {
          app.ticker.maxFPS = target
        }
      }
      app.ticker.add(fpsSyncTicker)
      const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null
      observer?.observe(host)

      // Auto-pause main WebGL ticker when tab is hidden or cabinet scrolls off-viewport
      let isTabHidden = typeof document !== 'undefined' ? document.hidden : false
      let isInViewport = true
      let isWebglContextLost = false
      let webglRecoveryTimer: ReturnType<typeof setTimeout> | null = null
      const syncCabinetTicker = () => {
        if (cancelled) return
        const shouldRun = !isTabHidden && isInViewport && !isWebglContextLost
        try {
          if (shouldRun) {
            if (!app.ticker.started) app.ticker.start()
          } else if (app.ticker.started) {
            app.ticker.stop()
          }
        } catch {
          // ignore teardown race
        }
      }
      const onVisibilityChange = () => {
        isTabHidden = document.hidden
        syncCabinetTicker()
      }
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange)
      }
      const visibilityObserver =
        typeof IntersectionObserver !== 'undefined'
          ? new IntersectionObserver(
              (entries) => {
                const entry = entries[0]
                if (!entry) return
                isInViewport = entry.isIntersecting
                syncCabinetTicker()
              },
              { threshold: 0.01 },
            )
          : null
      visibilityObserver?.observe(host)

      // WebGL Context-Loss Auto-Recovery: preserve exact visible reels and cleanly rebuild if context isn't restored within 400ms
      const canvasEl = app.canvas
      const onWebglContextLost = (event: Event) => {
        event.preventDefault()
        isWebglContextLost = true
        readyRef.current = false
        syncCabinetTicker()

        preservedTemplateIdRef.current = template.id
        preservedGridRef.current = currentGrid
        preservedReelHeightsRef.current = currentReelHeights
        preservedEvalRef.current = lastSettledEval
        preservedShowWinPulseRef.current = showSettledWinPulse
        if (spinRef.current) {
          preservedActiveSpinRef.current = spinRef.current
        }

        if (webglRecoveryTimer) {
          clearTimeout(webglRecoveryTimer)
          webglRecoveryTimer = null
        }
        if (webglRecoveryCountRef.current < 5 && !cancelled) {
          const backoffMs = 400 + webglRecoveryCountRef.current * 140
          webglRecoveryTimer = setTimeout(() => {
            webglRecoveryTimer = null
            if (cancelled || !isWebglContextLost) return
            webglRecoveryCountRef.current += 1
            setWebglRecoveryKey((k) => k + 1)
          }, backoffMs)
        }
      }

      const onWebglContextRestored = () => {
        isWebglContextLost = false
        if (webglRecoveryTimer) {
          clearTimeout(webglRecoveryTimer)
          webglRecoveryTimer = null
        }
        if (cancelled) return
        readyRef.current = true
        if (initialized) {
          lastSignatureKey = ''
          lastExpandedKey = ''
          layout()
        }
        syncCabinetTicker()
        if (queuedSpinRef.current && !spinRef.current) {
          const queued = queuedSpinRef.current
          queuedSpinRef.current = null
          if (queued.replayEvaluation) {
            playReplayInternal(queued.replayEvaluation, queued.speed)
          } else {
            startSpinInternal(queued.speed, queued.options)
          }
        }
      }

      canvasEl.addEventListener('webglcontextlost', onWebglContextLost, false)
      canvasEl.addEventListener('webglcontextrestored', onWebglContextRestored, false)
      syncCabinetTicker()

      type CabinetInternalApp = Application & {
        __slotObserver?: ResizeObserver
        __slotVisibilityObserver?: IntersectionObserver
        __slotVisibilityHandler?: () => void
        __slotTicker?: typeof ticker
        __slotFpsTicker?: typeof fpsSyncTicker
        __slotCanvas?: HTMLCanvasElement
        __slotOnContextLost?: (event: Event) => void
        __slotOnContextRestored?: () => void
        __slotClearRecoveryTimer?: () => void
      }
      const internalApp = app as CabinetInternalApp
      internalApp.__slotObserver = observer ?? undefined
      internalApp.__slotVisibilityObserver = visibilityObserver ?? undefined
      internalApp.__slotVisibilityHandler = onVisibilityChange
      internalApp.__slotTicker = ticker
      internalApp.__slotFpsTicker = fpsSyncTicker
      internalApp.__slotCanvas = canvasEl
      internalApp.__slotOnContextLost = onWebglContextLost
      internalApp.__slotOnContextRestored = onWebglContextRestored
      internalApp.__slotClearRecoveryTimer = () => {
        if (webglRecoveryTimer) {
          clearTimeout(webglRecoveryTimer)
          webglRecoveryTimer = null
        }
      }
    }
    void init()
    return () => {
      cancelled = true
      readyRef.current = false
      bgmEngine.setTensionDuck(false)
      const preservingSameTemplate = preservedTemplateIdRef.current === template.id && Boolean(preservedGridRef.current)
      if (!preservingSameTemplate) {
        queuedSpinRef.current = null
      }
      const internal = app as Application & {
        __slotObserver?: ResizeObserver
        __slotVisibilityObserver?: IntersectionObserver
        __slotVisibilityHandler?: () => void
        __slotTicker?: (ticker: { deltaTime: number }) => void
        __slotFpsTicker?: () => void
        __slotCanvas?: HTMLCanvasElement
        __slotOnContextLost?: (event: Event) => void
        __slotOnContextRestored?: () => void
        __slotClearRecoveryTimer?: () => void
      }
      internal.__slotClearRecoveryTimer?.()
      if (internal.__slotCanvas && internal.__slotOnContextLost) {
        internal.__slotCanvas.removeEventListener('webglcontextlost', internal.__slotOnContextLost, false)
      }
      if (internal.__slotCanvas && internal.__slotOnContextRestored) {
        internal.__slotCanvas.removeEventListener('webglcontextrestored', internal.__slotOnContextRestored, false)
      }
      internal.__slotObserver?.disconnect()
      internal.__slotVisibilityObserver?.disconnect()
      if (internal.__slotVisibilityHandler && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', internal.__slotVisibilityHandler)
      }
      if (internal.__slotTicker) app.ticker.remove(internal.__slotTicker)
      if (internal.__slotFpsTicker) app.ticker.remove(internal.__slotFpsTicker)
      flyingOrbs.forEach((orb) => {
        try { orb.container.destroy({ children: true }) } catch { /* ignore */ }
      })
      flyingOrbs.length = 0
      floatingPopups.forEach((pop) => {
        try { pop.container.destroy({ children: true }) } catch { /* ignore */ }
      })
      floatingPopups.length = 0
      burstPool.forEach((p) => {
        try { p.gfx.destroy() } catch { /* ignore */ }
      })
      burstPool.length = 0
      ambientPool.length = 0
      bonusEmberPool.length = 0
      bonusWashGfx.clear()
      proceduralTextures.forEach((tex) => {
        try { tex.destroy(true) } catch { /* ignore */ }
      })
      columnContainers.forEach((col) => {
        try { col.filters = null } catch { /* ignore */ }
      })
      columnBlurAttached.fill(false)
      columnBlurFilters.forEach((blur) => {
        try { blur.destroy() } catch { /* ignore */ }
      })
      columnBlurFilters.length = 0
      columnBlurFilterSlots.length = 0
      attackStateRef.current = null
      attackLayer.clear()
      app.destroy(true, { children: true, texture: false, context: true })
      appRef.current = null
      spinRef.current = null
      if (host) host.replaceChildren()
    }
  }, [ariaLabel, playReplayInternal, pushMascotMood, startSpinInternal, syncTelemetryFromResult, template, triggerMascotAttackUi, triggerWinCelebration, webglRecoveryKey])

  // Compute live Left Wing Signature HUD values (merging live props + spin telemetry)
  const standardBuyTier =
    template.featureBuyTiers.find((t) => t.id === 'standard') ??
    template.featureBuyTiers[1] ??
    template.featureBuyTiers[0]
  const buyCostGc = Math.max(1, stake * (standardBuyTier?.costMultiplier ?? 80))

  const liveTrailStep = Math.max(collectorTrailStep, hudTelemetry.trailStep)
  const liveOrbTotal = Math.max(globalOrbMultiplier, hudTelemetry.orbTotal)
  const liveSpotsObj = activeSpots ?? {}
  const liveSpotVals = Object.values(liveSpotsObj)
  const liveSpotCount = liveSpotVals.length > 0 ? liveSpotVals.length : hudTelemetry.spotCount
  const livePeakSpot = liveSpotVals.length > 0 ? Math.max(...liveSpotVals) : hudTelemetry.peakSpotMult
  const liveBookId = bookSpecialSymbolId ?? hudTelemetry.bookSymbolId
  const liveBookSym = liveBookId ? template.symbols.find((s) => s.id === liveBookId) : null
  const liveHwRespins = holdAndWinState?.respinsLeft ?? hudTelemetry.hwRespins
  const liveHwLocked = holdAndWinState?.lockedCoins.length ?? hudTelemetry.hwLocked
  const liveHwTotal = holdAndWinState?.totalValue ?? hudTelemetry.hwTotalValue
  const liveLanterns = roamingWilds ?? []
  const liveLanternCount = liveLanterns.length > 0 ? liveLanterns.length : hudTelemetry.lanternCount
  const liveLanternPeak = liveLanterns.length > 0 ? Math.max(...liveLanterns.map((l) => l.multiplier)) : hudTelemetry.maxLanternMult

  // Dynamic Win Celebration Tier escalation during roll-up
  const activeCelebrationRatio = celebration && stake > 0 ? celebrationDisplay / stake : 0
  const displayTierId: WinTierId = celebration
    ? celebrationSkipped
      ? celebration.targetTier
      : tierForRatio(Math.max(15, activeCelebrationRatio)) ?? 'big'
    : 'big'
  const displayTier = WIN_TIER_META[displayTierId]
  const displayTierSpec: WinTierSpec | null = celebration
    ? classifyWinTier(
        displayTierId === 'epic'
          ? 150
          : displayTierId === 'super'
            ? 75
            : displayTierId === 'mega'
              ? 35
              : 15,
      )
    : null
  const celebrationTargetTierSpec: WinTierSpec | null = celebration
    ? classifyWinTier(celebration.ratio)
    : null
  const celebrationChestSpec: WinTierSpec | null =
    celebration && !celebration.isReplay && celebrationTargetTierSpec && celebrationTargetTierSpec.bonusGcDrop > 0
      ? celebrationTargetTierSpec
      : null
  const DisplayMedallionIcon =
    displayTierId === 'epic'
      ? Flame
      : displayTierId === 'super'
        ? Gem
        : displayTierId === 'mega'
          ? Crown
          : Trophy

  const shimmerCols = template.reels
  const shimmerRows = Math.min(template.rows, 5)
  const accentHex = supportsRealmToggle
    ? activeRealm === 'hades'
      ? '#ef4444'
      : '#38bdf8'
    : template.atmosphere.accentHex
  const mascotSecondaryHex = supportsRealmToggle
    ? activeRealm === 'hades'
      ? '#f59e0b'
      : '#fbcd5b'
    : hexColor(template.atmosphere.highlight)
  const beat4Skin = getBeat4ThemeSkin(template.id)

  const mascotRigState: MascotChoreographyState = mascotAttacking ? 'attack' : mascotMood
  const mascotStreakLevel: number = (() => {
    const streak = Math.max(0, winStreak)
    const mult = Math.max(1, globalMultiplier)
    const orb = Math.max(0, liveOrbTotal)
    if (
      streak >= 5 ||
      mult >= 10 ||
      orb >= 25 ||
      (isBonusMode && (streak >= 3 || mult >= 5 || orb >= 10))
    ) {
      return 3
    }
    if (
      streak >= 3 ||
      mult >= 4 ||
      orb >= 8 ||
      (isBonusMode && (streak >= 1 || mult >= 2 || orb >= 2))
    ) {
      return 2
    }
    if (streak >= 1 || mult >= 2 || orb >= 2 || isBonusMode) {
      return 1
    }
    return 0
  })()
  const mascotLiveMood: MascotChoreographyState =
    mascotRigState === 'celebrate' && (mascotStreakLevel >= 3 || hudTelemetry.chargeStage >= 4)
      ? 'overdrive'
      : mascotRigState
  const isMascotWinMood =
    mascotLiveMood === 'celebrate' || mascotLiveMood === 'win' || mascotLiveMood === 'overdrive'
  const mascotBubbleText = (() => {
    if (mascotHypeCallout) return mascotHypeCallout
    if (mascotRigState === 'tease') return '2 SCATTERS! ONE MORE!'
    if (mascotRigState === 'near-miss') return 'SO CLOSE!'
    if (isMascotWinMood) {
      const sig = template.signatureMechanic
      if (sig === 'xbomb-row-shatter') {
        const ways = Math.max(729, hudTelemetry.waysToWin)
        return ways >= 46656
          ? 'ROW SHATTERED! 46,656 WAYS!'
          : `ROW SHATTERED! ${ways.toLocaleString()} WAYS!`
      }
      if (sig === 'gold-plated-ways') {
        const trailPeak = Math.max(isBonusMode ? 2 : 1, hudTelemetry.cascadeMult)
        return trailPeak >= 10
          ? 'GOLD → WILD! 10× LANTERN!'
          : `GOLD → WILD! ${Math.max(2, trailPeak)}× LANTERN!`
      }
      if (sig === 'cluster-jumping-wilds') {
        const jumpPeak = Math.max(2, hudTelemetry.cascadeMult, globalMultiplier)
        return `WILD JUMPED → ${jumpPeak}×!`
      }
      return getMascotCelebrateCallout(sig)
    }
    return null
  })()

  const renderLeftWingMechanicTower = () => {
    const sig = template.signatureMechanic

    if (sig === 'gold-plated-ways') {
      const ladder = isBonusMode ? [2, 4, 6, 10] : [1, 2, 3, 5]
      const currentTrail = Math.max(ladder[0], hudTelemetry.cascadeMult)
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-emerald-200">
            <span>LANTERN TRAIL</span>
            <span className="rounded bg-amber-400/25 px-1.5 py-0.5 text-amber-200 tabular-nums">
              {currentTrail}×
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1 text-center">
            {ladder.map((stepVal) => {
              const lit = currentTrail >= stepVal
              return (
                <div
                  key={stepVal}
                  className="rounded-md border px-1 py-1 text-[10px] font-black tabular-nums transition-all"
                  style={{
                    borderColor: lit ? '#fbbf24' : 'rgba(52,211,153,0.22)',
                    background: lit
                      ? 'linear-gradient(180deg, rgba(251,191,36,0.34), rgba(16,185,129,0.26))'
                      : 'rgba(4,15,11,0.72)',
                    color: lit ? '#fef3c7' : '#64748b',
                    boxShadow: lit ? '0 0 10px rgba(251,191,36,0.35)' : 'none',
                  }}
                >
                  {stepVal}×
                </div>
              )
            })}
          </div>
          <div className="rounded-lg border border-emerald-400/25 bg-slate-950/65 px-2 py-1 text-center">
            <div className="text-[8.5px] font-bold uppercase text-emerald-200/90">
              {isBonusMode ? 'REEL 3 · 100% GOLD' : '4-5-5-5-4 · 2,000 WAYS'}
            </div>
            <div className="text-[10px] font-black text-amber-300">GOLD → WILD FLIP</div>
          </div>
        </div>
      )
    }

    if (sig === 'cluster-jumping-wilds') {
      const peakPrism = Math.max(1, globalMultiplier)
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-sky-200">
            <span>JUMPING PRISMS</span>
            <span className="rounded bg-sky-500/25 px-1.5 py-0.5 text-sky-100">{peakPrism}×</span>
          </div>
          <div className="rounded-lg border border-sky-400/25 bg-slate-950/65 px-2 py-1.5 text-center">
            <div className="text-[9px] font-bold uppercase text-slate-400">7×7 Cluster Synergy</div>
            <div className="text-xs font-black text-fuchsia-300">UP TO 256× WILD</div>
          </div>
        </div>
      )
    }

    if (sig === 'xbomb-row-shatter') {
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-orange-200">
            <span>xBOMB SHATTER</span>
            <span className="rounded bg-orange-500/25 px-1.5 py-0.5 text-amber-200">{Math.max(1, globalMultiplier)}×</span>
          </div>
          <div className="rounded-lg border border-orange-400/25 bg-slate-950/65 px-2 py-1.5 text-center">
            <div className="text-[9px] font-bold uppercase text-slate-400">Active Ways</div>
            <div className="text-xs font-black text-amber-300 tabular-nums">
              {hudTelemetry.waysToWin.toLocaleString()} / 46,656
            </div>
          </div>
        </div>
      )
    }

    if (sig === 'katana-xsplit') {
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-sky-200">
            <span>{template.mechanicShortBadge}</span>
            <span className="rounded bg-sky-500/25 px-1.5 py-0.5 text-sky-100">×{Math.max(2, hudTelemetry.maxSplitFactor)}</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-center">
            <div className="rounded-lg border border-sky-400/25 bg-slate-950/65 px-1.5 py-1.5">
              <div className="text-[9px] font-bold uppercase text-slate-400">Sliced</div>
              <div className="text-sm font-black text-white">{hudTelemetry.splitCount}</div>
            </div>
            <div className="rounded-lg border border-sky-400/25 bg-slate-950/65 px-1.5 py-1.5">
              <div className="text-[9px] font-bold uppercase text-slate-400">Max Split</div>
              <div className="text-sm font-black text-sky-300">×{hudTelemetry.maxSplitFactor}</div>
            </div>
          </div>
          <div className="flex gap-1">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-1.5 flex-1 rounded-full transition-all"
                style={{
                  background: idx < hudTelemetry.splitCount ? accentHex : 'rgba(148,163,184,0.22)',
                  boxShadow: idx < hudTelemetry.splitCount ? `0 0 8px ${accentHex}` : 'none',
                }}
              />
            ))}
          </div>
        </div>
      )
    }

    if (sig === 'orb-accumulator') {
      const summitRungs = [250, 100, 50, 25, 10, 2]
      const recentOrbs = (orbHistory && orbHistory.length > 0 ? orbHistory : hudTelemetry.lastOrbs).slice(-6)
      return (
        <div className="space-y-2 text-center">
          <div className="flex items-center justify-between text-[9.5px] font-black uppercase tracking-wider text-amber-200">
            <span className="inline-flex items-center gap-1">
              <Zap className="h-3 w-3 text-amber-300" />
              SUMMIT TOWER
            </span>
            {isBonusMode && (
              <span className="rounded bg-violet-500/35 px-1.5 py-0.5 text-[8.5px] font-black text-amber-200">
                PERSISTENT
              </span>
            )}
          </div>
          <div
            data-summit-tower-pulse={summitTowerPulsing ? 'true' : 'false'}
            className={`mx-auto grid h-14 w-14 place-items-center rounded-full border-2 font-black text-white shadow-lg transition-all duration-300 ${
              isBonusMode ? 'ring-2 ring-violet-400/70' : ''
            } ${summitTowerPulsing ? 'scale-115 ring-4 ring-amber-300/90' : ''}`}
            style={{
              borderColor: summitTowerPulsing ? '#fef08a' : accentHex,
              background: summitTowerPulsing
                ? `radial-gradient(circle at 35% 30%, #fffbebcc, #fbcd5baa 42%, #7e22ce 84%)`
                : isBonusMode
                  ? `radial-gradient(circle at 35% 30%, #c084fc88, ${accentHex}55 48%, #160c28 82%)`
                  : `radial-gradient(circle at 35% 30%, ${accentHex}66, #1a1204 72%)`,
              boxShadow: summitTowerPulsing
                ? '0 0 36px rgba(251,205,91,0.92), 0 0 56px rgba(168,85,247,0.72)'
                : `0 0 ${isBonusMode ? 28 : 20}px ${isBonusMode ? '#a855f788' : `${accentHex}55`}`,
            }}
          >
            <span className="text-base leading-none tabular-nums">{Math.max(1, liveOrbTotal)}×</span>
          </div>
          {/* Vertical Olympus Lightning Summit Ladder */}
          <div className="space-y-1 px-0.5">
            {summitRungs.map((rung) => {
              const reached = liveOrbTotal >= rung
              return (
                <div
                  key={rung}
                  className="flex items-center justify-between rounded-md border px-1.5 py-0.5 text-[9px] font-black tabular-nums transition-all"
                  style={{
                    borderColor: reached ? '#fbcd5b' : 'rgba(148,163,184,0.18)',
                    background: reached
                      ? 'linear-gradient(90deg, rgba(168,85,247,0.34), rgba(251,205,91,0.28))'
                      : 'rgba(8,12,24,0.55)',
                    color: reached ? '#fef08a' : '#64748b',
                    boxShadow: reached ? '0 0 10px rgba(251,205,91,0.28)' : 'none',
                  }}
                >
                  <span>{rung >= 250 ? 'ZEUS PEAK' : `${rung}× TIER`}</span>
                  <span>{reached ? '⚡' : '—'}</span>
                </div>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1 pt-0.5">
            {recentOrbs.length > 0 ? (
              recentOrbs.map((val, idx) => (
                <span
                  key={`${val}-${idx}`}
                  className="rounded-full border border-amber-300/45 bg-violet-600/35 px-1.5 py-0.5 text-[9px] font-black text-amber-200 tabular-nums"
                >
                  +{val}×
                </span>
              ))
            ) : (
              <span className="text-[9.5px] font-bold text-slate-300">2× – 500× Zeus Orbs</span>
            )}
          </div>
        </div>
      )
    }

    if (sig === 'collector-trail') {
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-emerald-200">
            <span>FISHER TRAIL</span>
            <span>{liveTrailStep}/12</span>
          </div>
          <div className="grid grid-cols-3 gap-1 text-center text-[9px] font-black">
            {[
              { step: 4, label: '2×' },
              { step: 8, label: '3×' },
              { step: 12, label: '10×' },
            ].map((m) => (
              <div
                key={m.step}
                className="rounded-md border px-1 py-0.5"
                style={{
                  borderColor: liveTrailStep >= m.step ? '#ffd24d' : 'rgba(148,163,184,0.25)',
                  background: liveTrailStep >= m.step ? 'rgba(255,210,77,0.24)' : 'rgba(6,15,13,0.65)',
                  color: liveTrailStep >= m.step ? '#fff3bf' : '#94a3b8',
                }}
              >
                {m.label}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-6 gap-1 pt-0.5">
            {Array.from({ length: 12 }, (_, idx) => (
              <div
                key={idx}
                className="h-2 rounded-sm transition-all"
                style={{
                  background:
                    idx < liveTrailStep
                      ? idx === 3 || idx === 7 || idx === 11
                        ? '#ffd24d'
                        : '#34d399'
                      : 'rgba(148,163,184,0.20)',
                }}
              />
            ))}
          </div>
        </div>
      )
    }

    if (sig === 'hold-and-win') {
      const maxCells = template.reels * template.rows
      const isCrimsonEmpress = template.id === 'crimson-empress'
      return (
        <div className="space-y-1.5">
          <div
            className={`flex items-center justify-between text-[10px] font-black uppercase tracking-wider ${
              isCrimsonEmpress ? 'text-rose-200' : 'text-amber-200'
            }`}
          >
            <span>{isCrimsonEmpress ? 'DRAGON ORBS' : 'HOLD & WIN'}</span>
            <span className={isCrimsonEmpress ? 'text-amber-300' : undefined}>{liveHwRespins}/3</span>
          </div>
          <div className="flex items-center justify-center gap-2 py-0.5">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="h-3.5 w-3.5 rounded-full border transition-all"
                style={{
                  borderColor: isCrimsonEmpress ? '#fde68a' : '#fff3bf',
                  background:
                    i < liveHwRespins
                      ? isCrimsonEmpress
                        ? 'radial-gradient(circle at 35% 35%, #fef08a 0%, #f43f5e 70%)'
                        : '#f5c84b'
                      : 'rgba(30,41,59,0.75)',
                  boxShadow:
                    i < liveHwRespins
                      ? isCrimsonEmpress
                        ? '0 0 10px rgba(244,63,94,0.85), 0 0 6px rgba(251,191,36,0.75)'
                        : '0 0 10px rgba(245,200,75,0.85)'
                      : 'none',
                }}
              />
            ))}
          </div>
          <div
            className={`rounded-lg border ${
              isCrimsonEmpress ? 'border-rose-400/35' : 'border-amber-400/25'
            } bg-slate-950/65 px-2 py-1 text-center`}
          >
            <div className="text-[9px] font-bold uppercase text-slate-400">
              {isCrimsonEmpress ? 'Orbs' : 'Coins'} {liveHwLocked}/{maxCells}
            </div>
            <div className={`text-xs font-black ${isCrimsonEmpress ? 'text-amber-300' : 'text-amber-300'}`}>
              {formatGc(liveHwTotal)}
            </div>
          </div>
        </div>
      )
    }

    if (sig === 'charge-meter') {
      const stages = ['1 · WILD', '2 · UPGRADE', '3 · MEGA 3×3', '4 · 5× OD']
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-white">
            <span>{template.mechanicShortBadge}</span>
            <span style={{ color: accentHex }}>{hudTelemetry.chargeStage}/4</span>
          </div>
          <div className="space-y-1">
            {stages.map((label, idx) => {
              const lit = hudTelemetry.chargeStage >= idx + 1
              return (
                <div
                  key={label}
                  className="flex items-center justify-between rounded-md border px-2 py-1 text-[9px] font-black tracking-wide transition-all"
                  style={{
                    borderColor: lit ? accentHex : 'rgba(148,163,184,0.20)',
                    background: lit ? `${accentHex}33` : 'rgba(9,13,22,0.65)',
                    color: lit ? '#ffffff' : '#94a3b8',
                  }}
                >
                  <span>{label}</span>
                  <span>{lit ? 'ON' : '—'}</span>
                </div>
              )
            })}
          </div>
        </div>
      )
    }

    if (sig === 'multiplier-spots') {
      return (
        <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-black uppercase tracking-wider text-pink-200">{template.mechanicShortBadge}</div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded-lg border border-pink-400/25 bg-slate-950/65 px-1.5 py-1.5">
              <div className="text-[9px] font-bold uppercase text-slate-400">Spots</div>
              <div className="text-sm font-black text-white">{liveSpotCount}</div>
            </div>
            <div className="rounded-lg border border-pink-400/25 bg-slate-950/65 px-1.5 py-1.5">
              <div className="text-[9px] font-bold uppercase text-slate-400">Peak</div>
              <div className="text-sm font-black text-pink-300">{livePeakSpot}×</div>
            </div>
          </div>
          <div className="text-[9px] font-bold uppercase tracking-wide text-slate-300">Doubles up to 128×</div>
        </div>
      )
    }

    if (sig === 'book-expand') {
      return (
        <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-black uppercase tracking-wider text-amber-200">SPECIAL SYMBOL</div>
          <div
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl border bg-slate-950/80 p-1.5"
            style={{ borderColor: liveBookSym ? '#ffd43b' : `${accentHex}55` }}
          >
            {liveBookSym ? (
              <img src={withAssetVersion(liveBookSym.asset)} alt={liveBookSym.label} className="h-full w-full object-contain" />
            ) : (
              <span className="text-[10px] font-black uppercase text-amber-200/80">3+ BOOK</span>
            )}
          </div>
          <div className="text-[10px] font-black uppercase text-white">
            {liveBookSym ? liveBookSym.label : 'Awaiting Bonus'}
          </div>
        </div>
      )
    }

    if (sig === 'megaways-tracker') {
      const isNeonSiren = template.id === 'neon-siren-2099'
      const isSakuraPhantom = template.id === 'sakura-phantom'
      const maxWaysCap =
        template.maxRows && template.maxRows < 6 ? Math.pow(template.maxRows, template.reels) : 117649
      return (
        <div className="space-y-1.5 text-center">
          <div
            className={`text-[10px] font-black uppercase tracking-wider ${
              isNeonSiren ? 'text-cyan-200' : isSakuraPhantom ? 'text-rose-200' : 'text-amber-200'
            }`}
          >
            {isNeonSiren ? 'OVERDRIVE WAYS' : isSakuraPhantom ? 'BLOOD MOON xWAYS' : 'ACTIVE WAYS'}
          </div>
          <div
            className={`rounded-lg border bg-slate-950/75 px-2 py-1.5 font-black ${
              isNeonSiren
                ? 'text-cyan-300'
                : isSakuraPhantom
                  ? 'border-rose-400/35 text-rose-300'
                  : 'text-amber-300'
            }`}
            style={{
              borderColor: isNeonSiren
                ? 'rgba(232,121,249,0.45)'
                : isSakuraPhantom
                  ? undefined
                  : `${accentHex}66`,
              boxShadow: isNeonSiren
                ? '0 0 14px rgba(34,211,238,0.22)'
                : isSakuraPhantom
                  ? '0 0 14px rgba(244,63,94,0.24)'
                  : undefined,
            }}
          >
            <div className="text-base leading-tight">{Math.max(64, hudTelemetry.waysToWin).toLocaleString()}</div>
            <div
              className={`text-[9px] font-bold uppercase ${
                isNeonSiren
                  ? 'text-fuchsia-300/85'
                  : isSakuraPhantom
                    ? 'text-rose-300/85'
                    : 'text-slate-400'
              }`}
            >
              Up to {maxWaysCap.toLocaleString()}
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-300">
            <span>{isNeonSiren ? 'Overdrive' : isSakuraPhantom ? 'Blood Moon' : 'Cascade'}</span>
            <span
              className={`font-black ${
                isNeonSiren ? 'text-fuchsia-300' : isSakuraPhantom ? 'text-rose-300' : 'text-white'
              }`}
            >
              {Math.max(1, hudTelemetry.cascadeMult)}×
            </span>
          </div>
        </div>
      )
    }

    if (sig === 'duel-vs') {
      return (
        <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-black uppercase tracking-wider text-amber-200">{template.mechanicShortBadge}</div>
          <div className="rounded-lg border border-amber-400/30 bg-slate-950/70 px-2 py-1.5">
            <div className="text-[9px] font-bold uppercase text-slate-400">Top Duel</div>
            <div className="text-base font-black text-amber-300">
              {hudTelemetry.lastDuelMult > 0 ? `${hudTelemetry.lastDuelMult}×` : `UP TO ${template.duelMaxMultiplier ?? 100}×`}
            </div>
          </div>
          <div className="text-[9px] font-bold uppercase text-slate-300">Full-Reel Showdowns</div>
        </div>
      )
    }

    if (sig === 'xnudge-express') {
      return (
        <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-black uppercase tracking-wider text-amber-200">xNUDGE EXPRESS</div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded-lg border border-amber-400/25 bg-slate-950/65 px-1.5 py-1">
              <div className="text-[9px] text-slate-400">Steps</div>
              <div className="text-sm font-black text-white">+{hudTelemetry.nudgeSteps}</div>
            </div>
            <div className="rounded-lg border border-amber-400/25 bg-slate-950/65 px-1.5 py-1">
              <div className="text-[9px] text-slate-400">Mult</div>
              <div className="text-sm font-black text-amber-300">{hudTelemetry.nudgeMult}×</div>
            </div>
          </div>
        </div>
      )
    }

    if (sig === 'thunder-sync') {
      return (
        <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-black uppercase tracking-wider text-sky-200">THUNDER SYNC</div>
          <div className="rounded-lg border border-sky-400/30 bg-slate-950/70 px-2 py-1.5">
            <div className="text-[9px] text-slate-400">Synced Reels</div>
            <div className="text-base font-black text-sky-300">
              {hudTelemetry.syncedCount >= 2 ? `${hudTelemetry.syncedCount} LOCKED` : '2–3 REELS'}
            </div>
          </div>
        </div>
      )
    }

    if (sig === 'roaming-lanterns') {
      const isFrost = template.id === 'valkyrie-frost'
      const isAstral = template.id === 'astral-valkyrie'
      const headerTextClass = isAstral
        ? 'text-indigo-200'
        : isFrost
          ? 'text-cyan-200'
          : 'text-pink-200'
      const boxBorderClass = isAstral
        ? 'border-indigo-400/35'
        : isFrost
          ? 'border-cyan-400/25'
          : 'border-pink-400/25'
      const peakTextClass = isAstral
        ? 'text-amber-300'
        : isFrost
          ? 'text-cyan-300'
          : 'text-pink-300'
      return (
        <div className="space-y-1.5 text-center">
          <div className={`text-[10px] font-black uppercase tracking-wider ${headerTextClass}`}>
            {isAstral ? 'ECLIPSE FRAMES' : isFrost ? 'FROST WILDS' : 'LANTERNS'}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className={`rounded-lg border ${boxBorderClass} bg-slate-950/65 px-1.5 py-1`}>
              <div className="text-[9px] text-slate-400">Active</div>
              <div className="text-sm font-black text-white">{liveLanternCount}</div>
            </div>
            <div className={`rounded-lg border ${boxBorderClass} bg-slate-950/65 px-1.5 py-1`}>
              <div className="text-[9px] text-slate-400">Peak</div>
              <div className={`text-sm font-black ${peakTextClass}`}>{liveLanternPeak}×</div>
            </div>
          </div>
        </div>
      )
    }

    if (sig === 'vegas-wheel') {
      return (
        <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-black uppercase tracking-wider text-amber-200">VEGAS WHEEL</div>
          <div className="rounded-lg border border-amber-400/30 bg-slate-950/70 px-2 py-1.5">
            <div className="text-[9px] text-slate-400">Multiplier</div>
            <div className="text-base font-black text-amber-300">
              {hudTelemetry.wheelMult ? `${hudTelemetry.wheelMult}× HIT` : '2× – 25×'}
            </div>
          </div>
        </div>
      )
    }

    // sandstorm-chain & default
    return (
      <div className="space-y-1.5 text-center">
        <div className="text-[10px] font-black uppercase tracking-wider text-amber-200">{template.mechanicShortBadge}</div>
        <div className="rounded-lg border border-amber-400/30 bg-slate-950/70 px-2 py-1.5">
          <div className="text-[9px] text-slate-400">Cascade Mult</div>
          <div className="text-base font-black text-amber-300">{Math.max(1, hudTelemetry.cascadeMult)}×</div>
        </div>
        {hudTelemetry.sandstormActive && (
          <div className="text-[9px] font-black uppercase text-orange-300">SANDSTORM ACTIVE</div>
        )}
      </div>
    )
  }

  return (
    <div
      ref={cabinetRootRef}
      data-slot-cabinet-root="true"
      data-spin-speed={spinSpeed}
      onPointerMove={handleCabinetPointerMove}
      onPointerLeave={handleCabinetPointerLeave}
      className={[
        'relative w-full overflow-hidden select-none',
        cinemaMode
          ? 'min-h-[320px] md:min-h-[340px] [@media(max-height:500px)_and_(orientation:landscape)]:min-h-[220px] [@media(max-height:500px)_and_(orientation:landscape)]:h-[calc(100dvh-52px)]'
          : 'min-h-[340px]',
        className ?? '',
      ].join(' ')}
      style={{
        background: themeSpec.backdropGradient,
        boxShadow: isBonusMode ? `inset 0 0 64px ${accentHex}55` : undefined,
      }}
    >
      {/* Inline scoped keyframes for hero mascot idle breathing, bonus radiance & compact landscape phone layout */}
      <style>{`
        @keyframes gampoMascotFloat {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-9px); }
        }
        @keyframes gampoMascotHypeFlex {
          0% { transform: scale(1) translateY(0px) rotate(0deg); }
          22% { transform: scale(1.11, 0.93) translateY(-10px) rotate(-2.5deg); }
          48% { transform: scale(0.96, 1.07) translateY(-14px) rotate(2deg); }
          74% { transform: scale(1.04) translateY(-4px) rotate(-1deg); }
          100% { transform: scale(1) translateY(0px) rotate(0deg); }
        }
        @keyframes gampoBonusPulse {
          0%, 100% { opacity: 0.72; }
          50% { opacity: 1; }
        }
        @keyframes gampoWinBurst {
          0% { transform: scale(0.74); opacity: 0; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes gampoCalloutStamp {
          0% { transform: scale(1.1) translateY(-6px); opacity: 0; }
          16% { transform: scale(0.98) translateY(0px); opacity: 1; }
          26% { transform: scale(1.02) translateY(0px); opacity: 1; }
          80% { transform: scale(1) translateY(0px); opacity: 1; }
          100% { transform: scale(0.96) translateY(-6px); opacity: 0; }
        }
        [data-landscape-spin-btn="true"] {
          display: none;
        }
        @media (max-height: 500px) and (orientation: landscape) {
          [data-slot-cabinet-root="true"] {
            min-height: 220px !important;
            max-height: 100dvh;
          }
          [data-mobile-top-pill="true"] {
            top: 2px !important;
            padding-left: 4px;
            padding-right: 4px;
          }
          [data-landscape-spin-btn="true"] {
            display: inline-flex !important;
          }
        }
      `}</style>

      {/* Full-bleed Vivid Widescreen Backdrop at opacity: 0.90 */}
      {!backdropFailed && (
        <img
          src={backdropUrl}
          alt=""
          aria-hidden="true"
          onLoad={() => setBackdropLoaded(true)}
          onError={() => setBackdropFailed(true)}
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover transition-all duration-700"
          style={{
            opacity: backdropLoaded ? 0.90 : 0,
            filter: isBonusMode ? 'saturate(1.25) contrast(1.08) brightness(1.06)' : 'saturate(1.08)',
            transform: isBonusMode ? 'scale(1.03)' : 'scale(1)',
          }}
        />
      )}

      {/* Subtle outer radial cinema vignette — keeps the world bright & alive */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: CINEMA_VIGNETTE }}
      />

      {/* Dual-Realm Atmospheric Accent Wash (Olympus sapphire-gold vs Hades molten crimson-gold) */}
      {supportsRealmToggle && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-all duration-500"
          style={{
            background:
              activeRealm === 'hades'
                ? 'radial-gradient(ellipse at 50% 25%, rgba(239, 68, 68, 0.24) 0%, rgba(245, 158, 11, 0.10) 48%, rgba(18, 4, 6, 0.42) 100%)'
                : 'radial-gradient(ellipse at 50% 25%, rgba(56, 189, 248, 0.22) 0%, rgba(251, 205, 91, 0.10) 48%, rgba(6, 12, 26, 0.36) 100%)',
          }}
        />
      )}

      {/* Dual-Realm Mode Selector Pill (Olympus High Vol | Hades Extreme Vol) */}
      {supportsRealmToggle && !isBonusMode && onRealmModeChange && (
        <div
          data-realm-toggle="true"
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute left-1/2 top-11 z-[25] -translate-x-1/2 md:top-2.5"
        >
          <div
            role="group"
            aria-label="Choose Olympus or Hades realm volatility"
            className="inline-flex items-center gap-0.5 rounded-full border border-white/20 bg-[#070b16]/90 p-0.5 shadow-[0_8px_28px_rgba(0,0,0,0.68)] backdrop-blur-md"
          >
            <button
              type="button"
              disabled={realmToggleDisabled || isBonusMode}
              aria-pressed={activeRealm === 'olympus'}
              onClick={(e) => {
                e.stopPropagation()
                if (activeRealm === 'olympus') return
                playSound('click')
                triggerHaptic('tap')
                onRealmModeChange('olympus')
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[9.5px] font-black uppercase tracking-wider transition disabled:cursor-not-allowed disabled:opacity-50 sm:px-3 sm:text-[10px] ${
                activeRealm === 'olympus'
                  ? 'bg-gradient-to-r from-sky-400 via-cyan-300 to-amber-300 text-slate-950 shadow-[0_0_16px_rgba(56,189,248,0.65)]'
                  : 'text-slate-300 hover:text-sky-200'
              }`}
            >
              <span>⚡ OLYMPUS</span>
              <span className="hidden opacity-80 sm:inline">(High Vol)</span>
            </button>
            <button
              type="button"
              disabled={realmToggleDisabled || isBonusMode}
              aria-pressed={activeRealm === 'hades'}
              onClick={(e) => {
                e.stopPropagation()
                if (activeRealm === 'hades') return
                playSound('click')
                triggerHaptic('tap')
                onRealmModeChange('hades')
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[9.5px] font-black uppercase tracking-wider transition disabled:cursor-not-allowed disabled:opacity-50 sm:px-3 sm:text-[10px] ${
                activeRealm === 'hades'
                  ? 'bg-gradient-to-r from-rose-500 via-red-500 to-amber-400 text-white shadow-[0_0_18px_rgba(239,68,68,0.72)]'
                  : 'text-slate-300 hover:text-rose-200'
              }`}
            >
              <span>🔥 HADES</span>
              <span className="hidden opacity-85 sm:inline">(Extreme Vol)</span>
            </button>
          </div>
        </div>
      )}

      {/* Full Bonus Stage Dramatic Lighting Transformation */}
      {isBonusMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-500"
          style={{
            background: themeSpec.bonusLighting,
            animation: 'gampoBonusPulse 2.4s ease-in-out infinite',
          }}
        />
      )}

      {/* Live Glowing BONUS MODE Energy Aura Badge + Optional Free Spins Level-Up Progress Bar (0px layout shift) */}
      {isBonusMode && (
        <div
          data-bonus-mode-badge="true"
          className={`pointer-events-none absolute inset-x-0 top-12 z-20 flex flex-col items-center gap-1 px-2 transition-opacity duration-150 md:top-1.5 ${
            calloutStamp && !celebration ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <div
            className="flex items-center gap-2 rounded-full border px-3.5 py-1 text-[10.5px] font-black uppercase tracking-[0.15em] text-amber-100 shadow-2xl backdrop-blur-md sm:px-4 sm:text-[11px]"
            style={{
              borderColor: '#ffd43b',
              background: `linear-gradient(135deg, rgba(24,8,16,0.92) 0%, ${accentHex}38 52%, rgba(244,63,94,0.34) 100%)`,
              boxShadow: `0 0 26px ${accentHex}88, 0 0 14px rgba(244,63,94,0.55), inset 0 1px 0 rgba(255,243,191,0.35)`,
            }}
          >
            <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-rose-500 px-2 py-0.5 text-[9px] font-black tracking-[0.14em] text-slate-950 shadow-[0_0_10px_rgba(255,212,59,0.7)]">
              <Sparkles className="h-2.5 w-2.5" />
              <span>BONUS MODE</span>
            </span>
            <span className="tabular-nums">
              {isHoldAndWinActive
                ? `HOLD & WIN · ${liveHwRespins}/3 RESPINS`
                : `FREE SPINS · ${freeSpins} LEFT · ${Math.max(1, globalMultiplier)}×`}
            </span>
          </div>

          {freeSpinLevelProgress && !isHoldAndWinActive && (() => {
            const safeTarget = Math.max(1, freeSpinLevelProgress.target)
            const safeCollected = Math.max(0, Math.min(safeTarget, freeSpinLevelProgress.collected))
            const segCount = Math.min(10, safeTarget)
            const litSegs =
              safeTarget <= 10
                ? safeCollected
                : Math.round((safeCollected / safeTarget) * segCount)
            return (
              <div
                data-freespin-level-bar="true"
                className="flex flex-wrap items-center justify-center gap-2 rounded-full border px-3 py-0.5 text-[9.5px] font-black uppercase tracking-[0.12em] text-amber-100/95 shadow-lg backdrop-blur-md"
                style={{
                  borderColor: `${accentHex}88`,
                  background: 'rgba(8, 12, 24, 0.78)',
                  boxShadow: `0 0 18px ${accentHex}44, inset 0 1px 0 rgba(255,255,255,0.14)`,
                }}
              >
                <span className="tabular-nums text-amber-200">
                  LVL {freeSpinLevelProgress.level} · {safeCollected}/{safeTarget} WILDS → +3 FS &amp;{' '}
                  {freeSpinLevelProgress.nextBonusMult}×
                </span>
                <div className="flex items-center gap-1" aria-hidden="true">
                  {Array.from({ length: segCount }, (_, idx) => {
                    const lit = idx < litSegs
                    return (
                      <span
                        key={idx}
                        className="h-1.5 w-3.5 rounded-full transition-all duration-300"
                        style={{
                          background: lit
                            ? `linear-gradient(90deg, ${accentHex}, #fde047)`
                            : 'rgba(148, 163, 184, 0.24)',
                          boxShadow: lit ? `0 0 8px ${accentHex}` : 'none',
                        }}
                      />
                    )
                  })}
                </div>
              </div>
            )
          })()}
        </div>
      )}

      {/* PIXI TRANSPARENT FULL-STAGE LAYER (Ambient Particles, Centered Square-Cell Reels, Architectural Frame, VFX) */}
      <div
        ref={hostRef}
        aria-label={ariaLabel}
        onTouchStart={handleCanvasTouchStart}
        onTouchEnd={handleCanvasTouchEnd}
        onClick={(e) => {
          if (Date.now() - lastTouchActionTsRef.current < 400) {
            e.stopPropagation()
          }
        }}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          zIndex: 10,
          opacity: texturesReady ? 1 : 0,
          transition: 'opacity 180ms ease-out',
          touchAction: 'manipulation',
        }}
      />

      {/* MOBILE COMPACT SLIM TOP PILL (< 768px): Feature Buy + Active Twist + Integrated Compact Live2D Badge (zero reel overlap) */}
      {cinemaMode && (
        <div
          data-mobile-top-pill="true"
          className="pointer-events-none absolute inset-x-2 top-1.5 z-20 flex items-center justify-between gap-1.5 md:hidden"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onOpenFeatureBuy?.()
            }}
            aria-label={`Open ${template.title} Feature Buy`}
            className="pointer-events-auto inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.1em] text-white shadow-lg backdrop-blur-md active:scale-95"
            style={{
              borderColor: `${accentHex}cc`,
              background: `linear-gradient(135deg, rgba(10,14,26,0.92) 0%, ${accentHex}38 100%)`,
              boxShadow: `0 0 14px ${accentHex}44`,
            }}
          >
            <Zap className="h-3 w-3 shrink-0" style={{ color: accentHex }} />
            <span>Buy</span>
            <span className="rounded-full bg-black/45 px-1.5 py-0.5 text-[9px] text-amber-200 tabular-nums">
              {standardBuyTier?.costMultiplier ?? 80}×
            </span>
          </button>

          <div
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[9.5px] font-black uppercase tracking-[0.1em] text-slate-100 shadow-lg backdrop-blur-md"
            style={{
              borderColor: `${accentHex}66`,
              background: 'rgba(6, 10, 20, 0.86)',
            }}
          >
            <Sparkles className="h-3 w-3 shrink-0" style={{ color: accentHex }} />
            <span className="truncate">{template.mechanicShortBadge}</span>
            {globalMultiplier > 1 && (
              <span className="shrink-0 text-amber-300 tabular-nums">{globalMultiplier}×</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {onOpenRules && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenRules()
                }}
                aria-label={`Open ${template.title} paytable and rules`}
                className="pointer-events-auto grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/15 bg-slate-950/80 text-slate-200 backdrop-blur-md"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Sleek Compact Top Character Badge (< 768px): enlarged to 56px (60px on bonus/win) while staying strictly above topReserve (64px) for zero reel overlap on 390px mobile */}
            {!isDesktopViewport && !mascotFailed && (
              <div
                data-mobile-mascot-cameo="true"
                data-mascot-state={mascotRigState}
                data-compact-mobile-mascot={perfProfile.compactMobileMascot ? 'css-badge' : 'pixi'}
                className={`pointer-events-auto relative flex shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-slate-950/88 shadow-lg backdrop-blur-md transition-transform duration-300 ${
                  perfProfile.compactMobileMascot &&
                  (mascotRigState === 'celebrate' || mascotRigState === 'win' || mascotRigState === 'tease' || isBonusMode)
                    ? 'h-[60px] w-[60px] scale-105'
                    : 'h-14 w-14'
                }`}
                style={{
                  borderColor: mascotRigState === 'celebrate' || isBonusMode ? '#fde047' : `${accentHex}aa`,
                  boxShadow:
                    mascotRigState === 'celebrate' || isBonusMode
                      ? '0 0 18px rgba(255,212,59,0.78)'
                      : `0 0 12px ${accentHex}44`,
                }}
              >
                <button
                  type="button"
                  aria-label="Hype Hero Mascot"
                  title="Tap hero for hype!"
                  onClick={handleMascotHypeTap}
                  className="relative z-10 h-full w-full cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-none"
                >
                  {perfProfile.compactMobileMascot ? (
                    <img
                      src={
                        isHadesRealmActive && altHadesMascotUrl
                          ? altHadesMascotUrl
                          : (mascotRigState === 'celebrate' || mascotRigState === 'win') && mascotWinUrl
                            ? mascotWinUrl
                            : mascotUrl
                      }
                      alt={`${template.title} hero mascot`}
                      onError={() => setMascotFailed(true)}
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <>
                      <div className={`h-full w-full transition-opacity duration-300 ${isHadesRealmActive ? 'opacity-0' : 'opacity-100'}`}>
                        <PixiLive2DMascot
                          src={mascotUrl}
                          winPoseAsset={mascotWinUrl}
                          alt={`${template.title} hero mascot`}
                          mood={mascotLiveMood}
                          awakened={isBonusMode}
                          streakLevel={mascotStreakLevel}
                          accentHex={accentHex}
                          secondaryHex={mascotSecondaryHex}
                          lookTargetX={mascotLook.x}
                          lookTargetY={mascotLook.y}
                          hypePulseSeq={mascotHypeTick}
                          reducedMotion={reducedMotion}
                          compactCameo
                          onError={() => setMascotFailed(true)}
                          className="h-full w-full"
                        />
                      </div>
                      {altHadesMascotUrl && (
                        <img
                          src={altHadesMascotUrl}
                          alt={`${template.title} Hades realm mascot`}
                          className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-300 ${
                            isHadesRealmActive ? 'opacity-100' : 'opacity-0'
                          }`}
                        />
                      )}
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* LEFT WING (~19% stage width on widescreen): Feature Buy Crest + Live Signature Mechanic HUD Tower + Docked Mechanic Toast */}
      {cinemaMode && (
        <div className="pointer-events-none absolute inset-y-0 left-0 z-20 hidden w-[19%] max-w-[204px] min-w-[144px] flex-col justify-between p-3 md:flex">
          {/* Top: Glowing Themed FEATURE BUY Button/Crest */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenFeatureBuy?.()
              }}
              aria-label={`Open ${template.title} Feature Buy`}
              className="pointer-events-auto group relative w-full overflow-hidden rounded-2xl border px-3 py-2.5 text-left transition duration-200 hover:scale-[1.03] active:scale-[0.98]"
              style={{
                borderColor: `${accentHex}cc`,
                background: `linear-gradient(155deg, rgba(12,18,32,0.88) 0%, ${accentHex}2a 100%)`,
                boxShadow: `0 0 24px ${accentHex}38, inset 0 1px 0 rgba(255,255,255,0.22)`,
              }}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.14em]"
                  style={{ color: accentHex }}
                >
                  <Zap className="h-3 w-3" />
                  FEATURE BUY
                </span>
                <span className="rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-black text-amber-200">
                  {standardBuyTier?.costMultiplier ?? 80}×
                </span>
              </div>
              <div className="mt-1 text-sm font-black tracking-tight text-white">
                {formatGc(buyCostGc)}
              </div>
              <div className="text-[9px] font-semibold uppercase tracking-wide text-slate-300/90">
                Virtual GC
              </div>
            </button>

            {onOpenRules && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenRules()
                }}
                aria-label={`Open ${template.title} paytable and rules`}
                className="pointer-events-auto flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-slate-950/70 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-200 backdrop-blur-md transition hover:border-white/35 hover:text-white"
              >
                <Info className="h-3 w-3" />
                Paytable & Rules
              </button>
            )}
          </div>

          {/* Middle/Bottom: Compact Live Signature Mechanic HUD Tower + Floating Left-Wing Event Toast */}
          <div className="relative">
            <div
              className={`rounded-2xl border p-2.5 shadow-xl backdrop-blur-md transition-all duration-300 ${
                summitTowerPulsing && template.signatureMechanic === 'orb-accumulator' ? 'scale-[1.06]' : ''
              }`}
              style={{
                borderColor:
                  summitTowerPulsing && template.signatureMechanic === 'orb-accumulator'
                    ? '#fef08a'
                    : `${accentHex}55`,
                background:
                  summitTowerPulsing && template.signatureMechanic === 'orb-accumulator'
                    ? 'rgba(34, 14, 58, 0.88)'
                    : 'rgba(6, 10, 20, 0.76)',
                boxShadow:
                  summitTowerPulsing && template.signatureMechanic === 'orb-accumulator'
                    ? '0 0 34px rgba(251,205,91,0.75), 0 0 52px rgba(168,85,247,0.55), inset 0 1px 0 rgba(255,255,255,0.36)'
                    : 'inset 0 1px 0 rgba(255,255,255,0.12), 0 8px 24px rgba(0,0,0,0.45)',
              }}
            >
              {renderLeftWingMechanicTower()}
            </div>

            {activeUniqueEvent && !celebration && (
              <div
                data-left-wing-mechanic-toast="true"
                role="status"
                aria-live="polite"
                className="pointer-events-none absolute inset-x-0 top-full z-20 mt-2 w-full max-w-[200px] rounded-xl border bg-[#070b16]/90 px-2.5 py-1.5 shadow-xl backdrop-blur-md"
                style={{
                  borderColor: `${activeUniqueEvent.accentHex ?? accentHex}88`,
                  boxShadow: `0 0 18px ${activeUniqueEvent.accentHex ?? accentHex}30`,
                }}
              >
                <div className="flex items-center gap-1.5">
                  <Sparkles
                    className="h-3 w-3 shrink-0"
                    style={{ color: activeUniqueEvent.accentHex ?? accentHex }}
                  />
                  <span
                    className="truncate text-[9.5px] font-black uppercase tracking-wider"
                    style={{ color: activeUniqueEvent.accentHex ?? accentHex }}
                  >
                    {activeUniqueEvent.headline}
                  </span>
                  {activeUniqueEvent.bonusMultiplier && activeUniqueEvent.bonusMultiplier > 1 && (
                    <span className="ml-auto shrink-0 rounded-full bg-amber-400 px-1.5 py-0.5 text-[8.5px] font-black text-slate-950 tabular-nums">
                      {activeUniqueEvent.bonusMultiplier}×
                    </span>
                  )}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[9px] leading-snug text-slate-200">
                  {activeUniqueEvent.detail}
                </p>
              </div>
            )}
          </div>

          {/* Subtle bottom-left Virtual GC & max-win chip */}
          <div className="rounded-xl border border-white/10 bg-slate-950/70 px-2.5 py-1.5 text-center backdrop-blur-sm">
            <div className="text-[9px] font-black uppercase tracking-wider text-slate-300">
              MAX WIN · <span style={{ color: accentHex }}>{template.maxWin}</span>
            </div>
            <div className="text-[8.5px] font-semibold text-slate-300 tabular-nums">
              <span style={{ color: oddsCfg.accentHex }}>
                {liveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel.toUpperCase()}
              </span>{' '}
              · Virtual GC
            </div>
          </div>
        </div>
      )}

      {/* MOBILE LANDSCAPE PHONE QUICK-SPIN TRIGGER (strictly visible under max-height: 500px & orientation: landscape) */}
      {cinemaMode && onRequestSpin && !celebration && (
        <button
          type="button"
          data-landscape-spin-btn="true"
          aria-label={`Spin ${template.title}`}
          onClick={(e) => {
            e.stopPropagation()
            if (spinRef.current) {
              slamStopInternal()
            } else {
              onRequestSpinRef.current?.()
            }
          }}
          className="pointer-events-auto absolute bottom-2 right-2.5 z-[23] items-center justify-center gap-1 rounded-full border-2 border-amber-200 px-3.5 py-2 text-[10.5px] font-black uppercase tracking-[0.14em] text-slate-950 shadow-[0_0_24px_rgba(251,191,36,0.65)] active:scale-95"
          style={{
            background: `linear-gradient(135deg, #fef08a 0%, ${accentHex} 100%)`,
          }}
        >
          <Zap className="h-3.5 w-3.5 fill-current" />
          <span>SPIN</span>
        </button>
      )}

      {/* RIGHT WING (~26% stage width on widescreen): single active mascot mount when isDesktopViewport */}
      {cinemaMode && isDesktopViewport && !mascotFailed && (
        <div
          data-mascot-state={mascotRigState}
          className="pointer-events-none absolute inset-y-0 right-0 z-[15] hidden w-[26%] max-w-[310px] min-w-[175px] items-end justify-center pb-1 pr-1 md:flex"
        >
          {/* Theme-tinted Ambient / Charging / Celebratory Halo Ring behind Mascot */}
          <div
            aria-hidden="true"
            className="absolute bottom-6 h-64 w-56 rounded-full blur-2xl transition-all duration-200"
            style={{
              background:
                mascotRigState === 'attack'
                  ? `radial-gradient(circle, rgba(255,255,255,0.48) 0%, ${accentHex}bb 44%, transparent 74%)`
                  : mascotRigState === 'tease'
                    ? `radial-gradient(circle, rgba(255,212,59,0.75) 0%, ${accentHex}66 52%, transparent 76%)`
                    : isMascotWinMood
                      ? `radial-gradient(circle, rgba(255,212,59,0.72) 0%, ${accentHex}66 52%, transparent 76%)`
                      : mascotRigState === 'near-miss'
                        ? 'radial-gradient(circle, rgba(248,113,113,0.45) 0%, rgba(148,163,184,0.22) 55%, transparent 76%)'
                        : `radial-gradient(circle, ${accentHex}44 0%, transparent 72%)`,
              opacity: mascotRigState === 'idle' ? (isBonusMode ? 0.8 : 0.62) : 0.98,
              transform:
                mascotRigState === 'attack'
                  ? 'scale(1.36) translateX(-12px)'
                  : mascotRigState === 'tease' || isMascotWinMood
                    ? 'scale(1.24)'
                    : 'scale(1)',
            }}
          />

          {/* Theme-tinted Crisp Ambient Halo Ring */}
          <div
            aria-hidden="true"
            className="absolute bottom-12 h-48 w-48 rounded-full border transition-all duration-200"
            style={{
              borderColor:
                mascotRigState === 'tease'
                  ? 'rgba(255, 212, 59, 0.85)'
                  : isMascotWinMood
                    ? '#ffd43b'
                    : mascotRigState === 'near-miss'
                      ? 'rgba(248, 113, 113, 0.55)'
                      : `${accentHex}55`,
              boxShadow:
                mascotRigState === 'tease'
                  ? `0 0 28px rgba(255, 212, 59, 0.72), inset 0 0 18px ${accentHex}66`
                  : isMascotWinMood
                    ? `0 0 30px rgba(255, 212, 59, 0.68), inset 0 0 18px ${accentHex}55`
                    : `0 0 16px ${accentHex}30`,
              opacity: mascotRigState === 'tease' || isMascotWinMood ? 0.95 : 0.42,
              transform: mascotRigState === 'tease' ? 'scale(1.14)' : isMascotWinMood ? 'scale(1.18)' : 'scale(1)',
            }}
          />

          {/* Deterministic Floating Sparks behind Mascot (seeded deterministicUnit) */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 bottom-6 top-16 overflow-hidden">
            {MASCOT_IDLE_SPARKS.map((spark, idx) => (
              <span
                key={idx}
                className="absolute rounded-full"
                style={{
                  left: `${spark.leftPct}%`,
                  bottom: `${spark.bottomPct}%`,
                  width: `${spark.size}px`,
                  height: `${spark.size}px`,
                  background: isMascotWinMood || mascotRigState === 'tease' ? '#ffd43b' : accentHex,
                  boxShadow: `0 0 10px ${isMascotWinMood ? '#ffd43b' : accentHex}`,
                  animation: `gampo-spark-rise ${spark.durationSec}s ease-out ${spark.delaySec}s infinite`,
                }}
              />
            ))}
          </div>

          {/* Celebratory radial flash burst on attack / win / celebrate / overdrive */}
          {(mascotRigState === 'attack' || isMascotWinMood) && (
            <div
              aria-hidden="true"
              className="absolute bottom-20 h-32 w-32 animate-ping rounded-full opacity-35"
              style={{ background: isMascotWinMood ? '#ffd43b' : accentHex }}
            />
          )}

          {/* Feathered Luminous Floor Glow Pedestal (zero harsh dark cutoff behind heroine feet!) */}
          {isMascotWinMood ? (
            <div
              aria-hidden="true"
              className="absolute bottom-0.5 h-7 w-[86%] rounded-full blur-[5px]"
              style={{
                background: 'radial-gradient(ellipse at center, rgba(255, 232, 128, 0.88) 0%, rgba(245, 159, 0, 0.42) 52%, transparent 78%)',
                boxShadow: '0 0 26px rgba(255, 212, 59, 0.64)',
              }}
            />
          ) : (
            <div
              aria-hidden="true"
              className="absolute bottom-0.5 h-6 w-[82%] rounded-full blur-[6px]"
              style={{
                background: `radial-gradient(ellipse at center, ${accentHex}66 0%, ${accentHex}24 50%, transparent 78%)`,
              }}
            />
          )}

          {/* Floating Mascot Callout Speech Bubble (Hype tap, Celebrate mechanic callout, or Near-Miss "SO CLOSE!") */}
          {mascotBubbleText && (
            <div
              key={`${mascotRigState}-${mascotHypeTick}-${mascotBubbleText}`}
              className="gampo-callout-pop absolute right-3 top-[10%] z-20 max-w-[175px]"
            >
              <div
                className="relative rounded-2xl border-2 px-3 py-1.5 text-center shadow-2xl backdrop-blur-md"
                style={{
                  borderColor: !mascotHypeCallout && mascotRigState === 'near-miss' ? '#f87171' : '#ffd43b',
                  background:
                    !mascotHypeCallout && mascotRigState === 'near-miss'
                      ? 'linear-gradient(150deg, rgba(35, 10, 14, 0.94) 0%, rgba(15, 23, 42, 0.92) 100%)'
                      : `linear-gradient(150deg, rgba(18, 12, 4, 0.94) 0%, ${accentHex}38 100%)`,
                  boxShadow:
                    !mascotHypeCallout && mascotRigState === 'near-miss'
                      ? '0 0 20px rgba(248, 113, 113, 0.48)'
                      : `0 0 24px ${accentHex}75, 0 6px 18px rgba(0, 0, 0, 0.6)`,
                }}
              >
                <span
                  className="block text-[11px] font-black uppercase italic tracking-[0.12em]"
                  style={{
                    color: !mascotHypeCallout && mascotRigState === 'near-miss' ? '#fecaca' : '#fff3bf',
                  }}
                >
                  {mascotBubbleText}
                </span>
                <span
                  aria-hidden="true"
                  className="absolute -bottom-1.5 right-7 h-3 w-3 rotate-45 border-b-2 border-r-2"
                  style={{
                    borderColor: !mascotHypeCallout && mascotRigState === 'near-miss' ? '#f87171' : '#ffd43b',
                    background:
                      !mascotHypeCallout && mascotRigState === 'near-miss'
                        ? 'rgba(24, 15, 24, 0.94)'
                        : 'rgba(18, 12, 4, 0.94)',
                  }}
                />
              </div>
            </div>
          )}

          {/* Interactive 5-State WebGL Live2D Mesh Mascot Button */}
          <button
            type="button"
            aria-label="Hype Hero Mascot"
            title="Tap hero for hype!"
            onClick={handleMascotHypeTap}
            className="pointer-events-auto relative z-10 flex h-[96%] w-full cursor-pointer items-end justify-center rounded-2xl border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
          >
            <div className={`h-full w-full transition-opacity duration-300 ${isHadesRealmActive ? 'opacity-0' : 'opacity-100'}`}>
              <PixiLive2DMascot
                src={mascotUrl}
                winPoseAsset={mascotWinUrl}
                alt={`${template.title} hero mascot`}
                mood={mascotLiveMood}
                awakened={isBonusMode}
                streakLevel={mascotStreakLevel}
                accentHex={accentHex}
                secondaryHex={mascotSecondaryHex}
                lookTargetX={mascotLook.x}
                lookTargetY={mascotLook.y}
                hypePulseSeq={mascotHypeTick}
                reducedMotion={reducedMotion}
                onError={() => setMascotFailed(true)}
                className="h-full w-full"
              />
            </div>
            {altHadesMascotUrl && (
              <img
                src={altHadesMascotUrl}
                alt={`${template.title} Hades realm mascot`}
                className={`pointer-events-none absolute inset-0 h-full w-full object-contain object-bottom transition-all duration-300 ${
                  isHadesRealmActive ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
                }`}
                style={{
                  filter: 'drop-shadow(0 0 22px rgba(239, 68, 68, 0.65)) drop-shadow(0 8px 18px rgba(0, 0, 0, 0.72))',
                }}
              />
            )}
          </button>
        </div>
      )}

      {/* SLIM FLOATING TOP MARQUEE EVENT PILL (docked strictly ABOVE frameY / top: 6px, max-h: 38px — NEVER obscures Row 0 symbols!) */}
      {calloutStamp && !celebration && (
        <div
          key={calloutStamp.id}
          data-event-marquee="true"
          aria-live="polite"
          className="pointer-events-none absolute inset-x-0 top-[6px] z-[24] flex justify-center px-3"
        >
          <div
            className="inline-flex max-h-[38px] max-w-[92%] items-center gap-2 overflow-hidden rounded-full border px-3.5 py-1 text-center shadow-2xl backdrop-blur-md"
            style={{
              borderColor: calloutStamp.primaryHex,
              background: `linear-gradient(150deg, rgba(6, 10, 20, 0.94) 0%, rgba(15, 23, 42, 0.92) 55%, ${calloutStamp.primaryHex}34 100%)`,
              boxShadow: `0 0 24px ${calloutStamp.primaryHex}77, 0 6px 18px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.32)`,
              animation: 'gampoCalloutStamp 950ms cubic-bezier(0.22, 1.35, 0.36, 1) forwards',
            }}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: calloutStamp.primaryHex }} />
            <span
              className="shrink-0 whitespace-nowrap bg-clip-text text-xs font-black italic leading-none tracking-[0.08em] text-transparent sm:text-sm"
              style={{
                backgroundImage: `linear-gradient(180deg, #ffffff 0%, ${calloutStamp.secondaryHex} 45%, ${calloutStamp.primaryHex} 100%)`,
                filter: `drop-shadow(0 1px 6px ${calloutStamp.primaryHex}aa)`,
              }}
            >
              {calloutStamp.label}
            </span>
            {calloutStamp.detail && (
              <span
                className="truncate rounded-full border px-2 py-0.5 text-[9px] font-black uppercase leading-none tracking-[0.12em] text-white sm:max-w-[260px]"
                style={{
                  borderColor: `${calloutStamp.secondaryHex}77`,
                  background: 'rgba(5, 8, 16, 0.78)',
                }}
              >
                {calloutStamp.detail}
              </span>
            )}
          </div>
        </div>
      )}

      {/* TIERED WIN CELEBRATION OVERLAY (BIG >=15x -> MEGA >=35x -> SUPER >=75x -> EPIC >=150x) with Theme-Specific Beat 4 Skins */}
      {celebration && (
        <div
          role="button"
          tabIndex={0}
          data-beat4-skin={beat4Skin.id}
          onClick={handleCelebrationClick}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') handleCelebrationClick(e as unknown as React.MouseEvent)
          }}
          aria-label={`${displayTier.label} ${formatGc(celebration.targetAmount)} — click to continue`}
          className="absolute inset-0 z-30 flex cursor-pointer items-center justify-center overflow-hidden bg-black/50 backdrop-blur-[2px]"
        >
          {/* Theme-Specific Beat 4 Ambient Stage Backdrop */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ background: beat4Skin.backdropOverlay }}
          />

          {/* Theme-Specific Beat 4 Signature Backdrop VFX */}
          {beat4Skin.id === 'neon-vegas' && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden opacity-65">
              <div
                className="absolute -left-1/4 top-1/2 h-1.5 w-[150%] -rotate-12 blur-[1px]"
                style={{ background: 'linear-gradient(90deg, transparent, #ff4fd8, #ffd166, transparent)' }}
              />
              <div
                className="absolute -left-1/4 top-1/2 h-1.5 w-[150%] rotate-12 blur-[1px]"
                style={{ background: 'linear-gradient(90deg, transparent, #38bdf8, #ff4fd8, transparent)' }}
              />
            </div>
          )}

          {beat4Skin.id === 'olympus-thunder' && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden opacity-75">
              {/* Subtle high-voltage ambient flash glow */}
              <div
                className="absolute inset-0"
                style={{
                  background:
                    'radial-gradient(circle at 14% 38%, rgba(56, 189, 248, 0.24), transparent 38%), radial-gradient(circle at 86% 38%, rgba(251, 205, 91, 0.24), transparent 38%)',
                }}
              />
              {/* Left high-voltage cyan jagged lightning bolt */}
              <div
                className="absolute left-[7%] top-[4%] h-[76%] w-[12%] min-w-[44px] max-w-[78px]"
                style={{
                  filter:
                    'drop-shadow(0 0 10px rgba(56, 189, 248, 0.92)) drop-shadow(0 0 22px rgba(56, 189, 248, 0.55))',
                }}
              >
                <div
                  className="h-full w-full"
                  style={{
                    background: 'linear-gradient(180deg, #e0f2fe 0%, #38bdf8 48%, rgba(56, 189, 248, 0.15) 100%)',
                    clipPath:
                      'polygon(58% 0%, 72% 0%, 40% 36%, 78% 36%, 22% 100%, 50% 46%, 20% 46%)',
                  }}
                />
              </div>
              {/* Right high-voltage gold jagged lightning bolt */}
              <div
                className="absolute right-[7%] top-[4%] h-[76%] w-[12%] min-w-[44px] max-w-[78px]"
                style={{
                  filter:
                    'drop-shadow(0 0 10px rgba(251, 205, 91, 0.92)) drop-shadow(0 0 22px rgba(251, 205, 91, 0.55))',
                }}
              >
                <div
                  className="h-full w-full"
                  style={{
                    background: 'linear-gradient(180deg, #fffbeb 0%, #fbcd5b 48%, rgba(251, 205, 91, 0.15) 100%)',
                    clipPath:
                      'polygon(42% 0%, 28% 0%, 60% 36%, 22% 36%, 78% 100%, 50% 46%, 80% 46%)',
                  }}
                />
              </div>
            </div>
          )}

          {/* Rotating Radial Sunbeams behind Banner (Theme-tinted) */}
          <div
            aria-hidden="true"
            className="gampo-sunbeam-spin pointer-events-none absolute h-[460px] w-[460px] rounded-full opacity-55"
            style={{
              background: `repeating-conic-gradient(from 0deg, ${beat4Skin.sunbeamHex}48 0deg 14deg, transparent 14deg 30deg)`,
              maskImage: 'radial-gradient(circle, rgba(0,0,0,0.92) 15%, transparent 68%)',
              WebkitMaskImage: 'radial-gradient(circle, rgba(0,0,0,0.92) 15%, transparent 68%)',
            }}
          />

          {/* Escalating Shockwave Pulse Ring on Tier-Up */}
          <div
            key={`tier-shockwave-${celebrationTierPulse}`}
            aria-hidden="true"
            className="gampo-shockwave-ring pointer-events-none absolute h-56 w-56 rounded-full border-4"
            style={{
              borderColor: beat4Skin.id === 'royal-gold' ? displayTier.border : beat4Skin.sunbeamHex,
              boxShadow: `0 0 36px ${displayTier.glow}`,
            }}
          />

          {/* Arena KO Secondary Ring Flash Shockwave */}
          {beat4Skin.id === 'arena-ko' && (
            <div
              key={`ko-shockwave-${celebrationTierPulse}`}
              aria-hidden="true"
              className="gampo-shockwave-ring pointer-events-none absolute h-72 w-72 rounded-full border-[3px]"
              style={{
                borderColor: '#ff922b',
                animationDelay: '110ms',
                boxShadow: '0 0 42px rgba(255, 77, 46, 0.72)',
              }}
            />
          )}

          <div
            className="relative z-10 flex min-w-[290px] max-w-[440px] flex-col items-center rounded-3xl border-2 px-7 py-5 text-center shadow-2xl"
            style={{
              borderColor: beat4Skin.id === 'royal-gold' ? displayTier.border : beat4Skin.sunbeamHex,
              background: displayTier.badgeBg,
              boxShadow: `0 0 64px ${displayTier.glow}, inset 0 1px 0 rgba(255,255,255,0.28)`,
              animation: 'gampoWinBurst 260ms cubic-bezier(0.22, 1.32, 0.36, 1) forwards',
            }}
          >
            {/* Western Saloon Wanted Poster inner dashed border */}
            {beat4Skin.id === 'western-saloon' && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-2 rounded-2xl border border-dashed border-amber-300/45"
              />
            )}

            {/* 3D Spinning Embossed Metallic Tier Medallion Crest */}
            <div className="relative -mt-10 mb-2 flex items-center justify-center">
              <div
                aria-hidden="true"
                className="absolute h-16 w-16 rounded-full blur-lg"
                style={{ background: displayTier.glow }}
              />
              <div
                className="gampo-medallion-spin relative grid h-14 w-14 place-items-center rounded-full border-2 shadow-2xl"
                style={{
                  borderColor: '#fff9db',
                  background: `radial-gradient(circle at 30% 25%, #ffffff 0%, ${displayTier.border} 48%, #1e1b2e 100%)`,
                  boxShadow: `0 0 24px ${displayTier.glow}, inset 0 2px 5px rgba(255,255,255,0.65), inset 0 -3px 8px rgba(0,0,0,0.45)`,
                }}
              >
                <div className="grid h-10 w-10 place-items-center rounded-full border border-white/50 bg-black/20">
                  <DisplayMedallionIcon className="h-5 w-5 text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                </div>
              </div>
            </div>

            <div className="text-[10px] font-black uppercase tracking-[0.26em] text-amber-200/90">
              {beat4Skin.flavorTag} · {displayTier.sublabel} · {celebration.ratio.toFixed(1)}×
            </div>
            <div
              className="mt-0.5 bg-clip-text text-4xl font-black tracking-tight text-transparent sm:text-5xl"
              style={{
                backgroundImage: displayTier.grad,
                filter: `drop-shadow(0 4px 12px ${displayTier.glow})`,
              }}
            >
              {displayTier.label}
            </div>
            <div className="mt-2 rounded-full border border-amber-300/40 bg-black/55 px-5 py-1.5 text-2xl font-black tabular-nums text-amber-100 shadow-inner sm:text-3xl">
              {formatGc(celebrationDisplay)}
            </div>

            {/* Custom Milestone Reward Pill for MEGA / SUPER / EPIC Wins */}
            {displayTierSpec && displayTierSpec.bonusGcDrop > 0 && !celebration.isReplay && (
              <div
                className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border px-3 py-1.5 text-[10.5px] font-black tracking-wide text-amber-100 shadow-lg"
                style={{
                  borderColor: `${displayTierSpec.accentHex}77`,
                  background: 'rgba(10, 14, 28, 0.85)',
                }}
              >
                <Award className="h-3.5 w-3.5 shrink-0" style={{ color: displayTierSpec.accentHex }} />
                <span className="text-emerald-300">
                  +{displayTierSpec.bonusGcDrop.toLocaleString('en-US')} GC Bonus
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-sky-200">
                  +{displayTierSpec.bonusVipXp.toLocaleString('en-US')} VIP XP
                </span>
                {displayTierSpec.relicTitle && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="text-amber-300">
                      {displayTierSpec.relicTitle} Unlocked
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Interactive Bonus Reward Chest Button inside Beat 4 Celebration (MEGA / SUPER / EPIC >= 35x) */}
            {celebrationChestSpec && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  playSound('caseOpen')
                  const chestPayload: Parameters<ReturnType<typeof progressionStore.getState>['openChestModal']>[0] & {
                    allowMultiplierSpin?: boolean
                  } = {
                    id: `slot-chest-${celebration.roundKey}`,
                    title: `${celebrationChestSpec.label} Bonus Chest`,
                    subtitle: `${template.title} · ${celebration.ratio.toFixed(2)}× (${formatGc(celebration.targetAmount)})`,
                    tierLabel: `${celebrationChestSpec.label} CHEST`,
                    accentHex: celebrationChestSpec.accentHex,
                    gcReward: celebrationChestSpec.bonusGcDrop,
                    vipXpReward: celebrationChestSpec.bonusVipXp,
                    relicTitle: celebrationChestSpec.relicTitle,
                    allowMultiplierSpin: true,
                  }
                  progressionStore.getState().openChestModal(chestPayload)
                  setCelebration(null)
                }}
                className="mt-2.5 inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-black uppercase tracking-[0.11em] text-slate-950 shadow-xl transition hover:scale-[1.03] hover:brightness-110 active:scale-[0.98]"
                style={{
                  borderColor: '#fff3bf',
                  background: `linear-gradient(135deg, #fff3bf 0%, ${celebrationChestSpec.accentHex} 55%, ${celebrationChestSpec.secondaryHex} 100%)`,
                  boxShadow: `0 0 26px ${celebrationChestSpec.accentHex}80, inset 0 1px 0 rgba(255,255,255,0.65)`,
                }}
              >
                <Gift className="h-4 w-4 shrink-0" />
                <span>
                  🎁 OPEN BONUS REWARD CHEST (+{celebrationChestSpec.bonusGcDrop.toLocaleString('en-US')} GC)
                </span>
              </button>
            )}

            <div className="mt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-300/80">
              Click anywhere to skip
            </div>
          </div>
        </div>
      )}

      {/* Subtle Out-Of-Flow REPLAY MODE Badge (triggered via ?replay=<id> or BigWinOverlay "Replay Spin", ZERO balance mutation) */}
      {cabinetReplayBadge && (
        <div
          data-testid="cabinet-replay-mode-badge"
          role="status"
          aria-live="polite"
          className="pointer-events-auto absolute left-1/2 top-2 z-[28] flex -translate-x-1/2 items-center gap-2 rounded-full border border-violet-300/70 bg-[#0c071e]/92 px-3.5 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-violet-100 shadow-[0_0_24px_rgba(139,92,246,0.5)] backdrop-blur-md"
        >
          <Sparkles className="h-3 w-3 text-violet-300" />
          <span>REPLAY MODE · NO BALANCE CHANGE</span>
          <span className="text-amber-300 tabular-nums">{cabinetReplayBadge.winMultiplier.toFixed(1)}×</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setCabinetReplayBadge(null)
              spinReplayStore.getState().setActiveReplayId(null)
            }}
            className="ml-1 rounded-full border border-white/20 px-1.5 py-0.5 text-[9px] text-slate-200 hover:bg-white/15"
          >
            Exit
          </button>
        </div>
      )}

      {/* Compact In-Cabinet Bonus Entry Decision Overlay (Gamble for Super Bonus 55% Risk Wheel + Volatility Pick — ONLY on natural Free Spins trigger!) */}
      {bonusEntryOverlay && (
        <div
          data-testid="cabinet-bonus-entry-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Free Spins Bonus Entry Options"
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute inset-0 z-[32] flex items-center justify-center bg-black/72 p-3 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-amber-300/55 bg-gradient-to-b from-[#17122e] via-[#0e1022] to-[#080a16] p-4 text-white shadow-[0_0_48px_rgba(251,191,36,0.28)]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.16em] text-amber-200">
                <Crown className="h-3 w-3 text-amber-300" />
                Free Spins Triggered · {bonusEntryOverlay.baseFreeSpins} FS
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Provably Fair RNG
              </span>
            </div>

            {bonusEntryOverlay.gambleResolved ? (
              <div className="mt-3 rounded-xl border border-white/15 bg-black/40 p-3 text-center">
                <p
                  className={`text-sm font-black uppercase ${
                    bonusEntryOverlay.gambleResolved.won ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {bonusEntryOverlay.gambleResolved.won
                    ? `SUPER BONUS UPGRADED! +${bonusEntryOverlay.gambleResolved.upgradedSpinsDelta} FS & ${bonusEntryOverlay.gambleResolved.upgradedStartMult}× START!`
                    : `GAMBLE MISSED · ${bonusEntryOverlay.gambleResolved.consolationStakeMult}× CONSOLATION (${formatGc(bonusEntryOverlay.stakeGc * bonusEntryOverlay.gambleResolved.consolationStakeMult)})`}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const g = bonusEntryOverlay.gambleResolved!
                    onBonusEntryDecisionRef.current?.({
                      action: g.won ? 'gamble-win' : 'gamble-miss',
                      freeSpins: g.won ? bonusEntryOverlay.baseFreeSpins + g.upgradedSpinsDelta : 0,
                      startMultiplier: g.won ? g.upgradedStartMult : 1,
                      consolationGc: g.won ? 0 : bonusEntryOverlay.stakeGc * g.consolationStakeMult,
                    })
                    setBonusEntryOverlay(null)
                  }}
                  className="mt-3 w-full rounded-xl bg-gradient-to-r from-amber-400 to-emerald-400 px-4 py-2 text-xs font-black uppercase tracking-wider text-slate-950"
                >
                  Continue
                </button>
              </div>
            ) : (
              <>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playSound('bonusTransform')
                      onBonusEntryDecisionRef.current?.({
                        action: 'collect',
                        freeSpins: bonusEntryOverlay.baseFreeSpins,
                        startMultiplier: 1,
                      })
                      setBonusEntryOverlay(null)
                    }}
                    className="rounded-xl border border-emerald-400/55 bg-emerald-500/18 px-3 py-2.5 text-left transition hover:bg-emerald-500/28"
                  >
                    <div className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                      1-Tap Safe
                    </div>
                    <div className="mt-0.5 text-xs font-black text-white">Collect Standard FS</div>
                    <div className="text-[10px] text-slate-300">
                      {bonusEntryOverlay.baseFreeSpins} Free Spins · 1×
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      playSound('slotWheelLand')
                      const outcome = rollBonusGambleWheel(template.id, `gamble-${Date.now()}`)
                      setBonusEntryOverlay((prev) => (prev ? { ...prev, gambleResolved: outcome } : null))
                    }}
                    className="rounded-xl border border-amber-400/60 bg-amber-500/18 px-3 py-2.5 text-left transition hover:bg-amber-500/30"
                  >
                    <div className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                      55% Risk Wheel
                    </div>
                    <div className="mt-0.5 text-xs font-black text-white">Gamble for Super FS</div>
                    <div className="text-[10px] text-slate-300">Win: +4 FS &amp; 2× · Miss: 3×</div>
                  </button>
                </div>

                <div className="mt-2.5">
                  <p className="mb-1.5 text-[9.5px] font-black uppercase tracking-[0.16em] text-slate-400">
                    Or Choose Volatility Pick
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {BONUS_VOLATILITY_PICKS.map((pick) => (
                      <button
                        key={pick.id}
                        type="button"
                        onClick={() => {
                          playSound('bonusTransform')
                          onBonusEntryDecisionRef.current?.({
                            action: 'volatility',
                            freeSpins: Math.max(4, bonusEntryOverlay.baseFreeSpins + pick.spinDelta),
                            startMultiplier: pick.startMultiplier,
                            volatilityPick: pick.id,
                          })
                          setBonusEntryOverlay(null)
                        }}
                        className="rounded-xl border border-white/15 bg-white/[0.05] p-2 text-center transition hover:border-amber-300/60 hover:bg-white/10"
                      >
                        <div className="text-[9px] font-black uppercase text-amber-300">{pick.badge}</div>
                        <div className="mt-0.5 text-[10.5px] font-black text-white">{pick.label}</div>
                        <div className="mt-0.5 text-[9px] text-slate-300">{pick.subtitle}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Persona-5 / Pachislot Full-Heroine Diagonal Anime Cut-In Overlay (Free Spins, 25x+ Mega Hits & Signature Attacks) */}
      <AnimeCutInOverlay
        payload={cutInPayload}
        onComplete={() => setCutInPayload(null)}
        reducedMotion={reducedMotion}
      />

      {/* Initial Texture Loading Shimmer */}
      {!texturesReady && (
        <div
          role="status"
          aria-label={`Loading ${template.title} cabinet textures`}
          className="pointer-events-none absolute inset-0 z-[25] flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-gradient-to-b from-[#0b1320]/85 via-[#09101b]/85 to-[#060a12]/85 p-4"
        >
          <div className="flex items-center justify-between">
            <div className="h-5 w-28 animate-pulse rounded-full bg-slate-800/90" />
            <div className="h-4 w-36 animate-pulse rounded-full bg-slate-700/80" />
            <div className="h-5 w-20 animate-pulse rounded-full bg-slate-800/90" />
          </div>
          <div
            className="mx-auto my-3 grid w-[58%] flex-1 gap-2 rounded-xl border border-slate-700/50 bg-[#0d1624]/80 p-3"
            style={{ gridTemplateColumns: `repeat(${shimmerCols}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: shimmerCols * shimmerRows }, (_, idx) => (
              <div
                key={idx}
                className="animate-pulse rounded-lg border border-slate-700/40 bg-gradient-to-br from-slate-800/85 via-slate-700/50 to-slate-900/90"
                style={{ animationDelay: `${(idx % shimmerCols) * 90}ms` }}
              />
            ))}
          </div>
          <div className="mx-auto h-3 w-64 animate-pulse rounded-full bg-slate-800/80" />
        </div>
      )}
    </div>
  )
})

PixiSlotCabinet.displayName = 'PixiSlotCabinet'
