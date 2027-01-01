import { Application, Assets, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Award, Crown, Flame, Gem, Gift, Info, Sparkles, Trophy, Zap } from 'lucide-react'
import { playSound } from '../../core/audio'
import { classifyWinTier, type WinTierSpec } from '../../core/bigWinThresholds'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { progressionStore } from '../../core/progressionStore'
import { walletStore } from '../../core/walletStore'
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

type SlotUniqueEvent = {
  twistId: string
  headline: string
  detail: string
  bonusMultiplier?: number
  affectedCells?: Array<[number, number]>
  accentHex?: string
}

export type SlotSpinSpeed = 'normal' | 'turbo' | 'instant'

export interface PixiSlotCabinetHandle {
  spin: (speed?: SlotSpinSpeed, options?: SpinSlotOptions) => void
  playReplay: (evaluation: SlotEvaluation, speed?: SlotSpinSpeed) => void
  slamStop: () => void
}

export interface PixiSlotCabinetProps {
  templateId?: SlotTemplateId | string
  stake?: number
  spinSpeed?: SlotSpinSpeed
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
  onSpinComplete?: (result: SlotEvaluation) => void
  onWinCountUp?: (currentGc: number) => void
  onMilestoneWin?: (info: {
    roundKey: string
    tier: 'mega' | 'super' | 'epic'
    multiplier: number
    payoutGc: number
  }) => void
  onOpenFeatureBuy?: () => void
  onOpenRules?: () => void
  cinemaMode?: boolean
  className?: string
  ariaLabel?: string
}

type MascotChoreographyState = 'idle' | 'tease' | 'attack' | 'celebrate' | 'near-miss'
type MascotMood = 'idle' | 'tease' | 'celebrate' | 'near-miss'
type WinTierId = 'big' | 'mega' | 'super' | 'epic'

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
}

const speedDurations: Record<SlotSpinSpeed, number> = { normal: 1.75, turbo: 0.72, instant: 0 }
const ASSET_CACHE_BUST = '?v=293'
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
  const isTurbo = speed === 'turbo'
  const sig = template.signatureMechanic
  if (sig === 'duel-vs' && ((res.duelShowdowns?.length ?? 0) > 0 || res.duelMultipliers.length > 0)) {
    return isTurbo ? 0.55 : 1.18
  }
  if (sig === 'orb-accumulator' && (res.multiplierOrbs?.length ?? 0) > 0) {
    const count = res.multiplierOrbs!.length
    return isTurbo ? 0.55 : Math.min(1.4, 0.52 + count * 0.22)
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
    res.collectorTotal > 0 ||
    res.duelMultipliers.length > 0
  if (hasOtherFeature) {
    return isTurbo ? 0.52 : 1.02
  }
  return isTurbo ? 0.18 : 0.26
}

function computeBeat3Duration(res: SlotEvaluation, speed: SlotSpinSpeed): number {
  if (speed === 'instant' || res.totalPayout <= 0) return 0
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
    case 'rock-equalizer':
      return 'forged-frontier'
  }
}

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
  const styleFamily = resolveRankPlateStyleFamily(cabinetTheme)

  const isDoubleChar = label.length >= 2
  const fontSize = isDoubleChar ? 118 : 138
  const maxGlyphW = isDoubleChar ? 176 : 162
  const glyphX = 128
  const glyphY = 132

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
    const inner = r * 0.28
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

  // Soft outer ambient aura behind the sculpted plaque
  const aura = ctx.createRadialGradient(128, 128, 22, 128, 128, 120)
  aura.addColorStop(0, `${glowHex}52`)
  aura.addColorStop(0.66, `${rimHex}1e`)
  aura.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = aura
  ctx.beginPath()
  ctx.moveTo(128 + 120, 128)
  ctx.arc(128, 128, 120, 0, Math.PI * 2)
  ctx.fill()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  if (styleFamily === 'shrine-katana') {
    // 1. SHRINE / CYBER KATANA: Lacquered notched-corner crest plaque with glowing katana edge hairline,
    // ornate top/bottom sakura/cyber trim bars & subtle diagonal katana metallic gradient lettering
    const isCyber = cabinetTheme === 'cyber-katana'
    const lacquerTop = isCyber ? '#143352' : '#4a1b34'
    const lacquerBot = isCyber ? '#050c17' : '#11060f'
    const edgeGlow = isCyber ? '#7dd3fc' : '#ffb3d1'
    const barGold = isCyber ? '#4cc9f0' : '#f7d070'

    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceNotchedCrest(16, 22)
    const bodyGrad = ctx.createLinearGradient(20, 16, 236, 240)
    bodyGrad.addColorStop(0, lacquerTop)
    bodyGrad.addColorStop(0.52, deepHex)
    bodyGrad.addColorStop(1, lacquerBot)
    ctx.fillStyle = bodyGrad
    ctx.fill()
    ctx.restore()

    // Clipped inner lacquer texture & katana edge sheen
    ctx.save()
    traceNotchedCrest(16, 22)
    ctx.clip()

    ctx.strokeStyle = isCyber ? 'rgba(125, 211, 252, 0.065)' : 'rgba(255, 196, 218, 0.065)'
    ctx.lineWidth = 4
    for (let i = -260; i < 320; i += 18) {
      ctx.beginPath()
      ctx.moveTo(i, 256)
      ctx.lineTo(i + 256, 0)
      ctx.stroke()
    }

    const lacquerSheen = ctx.createLinearGradient(24, 20, 190, 160)
    lacquerSheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)')
    lacquerSheen.addColorStop(0.45, 'rgba(255, 255, 255, 0.03)')
    lacquerSheen.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = lacquerSheen
    ctx.fillRect(0, 0, size, size)
    ctx.restore()

    // Outer beveled rim + glowing katana edge hairline
    traceNotchedCrest(16, 22)
    const rimGrad = ctx.createLinearGradient(16, 16, 240, 240)
    rimGrad.addColorStop(0, '#fff7e6')
    rimGrad.addColorStop(0.32, barGold)
    rimGrad.addColorStop(0.68, rimHex)
    rimGrad.addColorStop(1, accentHex)
    ctx.lineWidth = 6.5
    ctx.strokeStyle = rimGrad
    ctx.stroke()

    ctx.save()
    ctx.shadowColor = edgeGlow
    ctx.shadowBlur = 10
    traceNotchedCrest(25, 17)
    ctx.lineWidth = 1.9
    ctx.strokeStyle = isCyber ? '#bae6fd' : '#ffe4f0'
    ctx.stroke()
    ctx.restore()

    // Ornate top & bottom sakura / cyber trim bars
    for (const barY of [15, 231]) {
      const barGrad = ctx.createLinearGradient(68, barY, 188, barY + 10)
      barGrad.addColorStop(0, '#140c18')
      barGrad.addColorStop(0.22, barGold)
      barGrad.addColorStop(0.5, '#ffffff')
      barGrad.addColorStop(0.78, barGold)
      barGrad.addColorStop(1, '#140c18')
      ctx.beginPath()
      ctx.roundRect(70, barY, 116, 10, 5)
      ctx.fillStyle = barGrad
      ctx.fill()
      ctx.lineWidth = 1.4
      ctx.strokeStyle = '#120810'
      ctx.stroke()

      drawDiamond(128, barY + 5, 11, 7, edgeGlow, '#ffffff')
      drawDiamond(88, barY + 5, 4.5, 4.5, '#fffbeb')
      drawDiamond(168, barY + 5, 4.5, 4.5, '#fffbeb')
    }

    // Side katana notches
    for (const sx of [16, 240]) {
      drawDiamond(sx, 128, 6, 12, barGold, '#120810')
    }

    // Sharp stylized typography with diagonal katana metallic gradient
    ctx.font = `900 ${fontSize}px "Trebuchet MS", "Arial Black", Impact, sans-serif`
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.88)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 7
    ctx.lineJoin = 'round'
    ctx.lineWidth = 13
    ctx.strokeStyle = '#0c0711'
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)
    ctx.restore()

    ctx.lineJoin = 'round'
    ctx.lineWidth = 4.8
    ctx.strokeStyle = barGold
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)

    const katanaGrad = ctx.createLinearGradient(56, 62, 200, 196)
    katanaGrad.addColorStop(0, '#ffffff')
    katanaGrad.addColorStop(0.26, hiHex)
    katanaGrad.addColorStop(0.47, rimHex)
    katanaGrad.addColorStop(0.53, '#ffffff')
    katanaGrad.addColorStop(0.76, trimHex)
    katanaGrad.addColorStop(1, accentHex)
    ctx.fillStyle = katanaGrad
    ctx.fillText(label, glyphX, glyphY, maxGlyphW)
  } else if (styleFamily === 'olympus-marble') {
    // 2. OLYMPUS MARBLE: Chiseled fluted gold-and-ivory octagonal medallion with Greek corner key-ticks,
    // inner laurel arc & radiant chiseled gold serif typography
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceOctagon(14, 44)
    const outerMarble = ctx.createLinearGradient(20, 14, 236, 242)
    outerMarble.addColorStop(0, '#fff9e6')
    outerMarble.addColorStop(0.28, '#f0d17c')
    outerMarble.addColorStop(0.55, '#c7972e')
    outerMarble.addColorStop(0.82, '#f5e1a4')
    outerMarble.addColorStop(1, '#8c6416')
    ctx.fillStyle = outerMarble
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#3b2806'
    ctx.stroke()
    ctx.restore()

    // Recessed ivory-gold fluted inner medallion
    traceOctagon(28, 36)
    const innerMarble = ctx.createLinearGradient(0, 28, 0, 228)
    innerMarble.addColorStop(0, '#2e415e')
    innerMarble.addColorStop(0.48, '#172336')
    innerMarble.addColorStop(1, '#0c1220')
    ctx.fillStyle = innerMarble
    ctx.fill()

    // Clipped vertical classical marble flutes + inner laurel wreath arc
    ctx.save()
    traceOctagon(28, 36)
    ctx.clip()

    for (let i = 0; i < 7; i += 1) {
      const fx = 44 + i * 28
      const fluteGrad = ctx.createLinearGradient(fx - 10, 0, fx + 10, 0)
      fluteGrad.addColorStop(0, 'rgba(255, 246, 214, 0.02)')
      fluteGrad.addColorStop(0.5, 'rgba(255, 246, 214, 0.11)')
      fluteGrad.addColorStop(1, 'rgba(0, 0, 0, 0.12)')
      ctx.fillStyle = fluteGrad
      ctx.fillRect(fx - 10, 28, 20, 200)
    }

    // Symmetrical inner golden laurel arcs (left & right lower curves)
    const laurelR = 82
    const drawLaurelSide = (startA: number, endA: number, sideDir: number) => {
      ctx.beginPath()
      ctx.moveTo(128 + Math.cos(startA) * laurelR, 130 + Math.sin(startA) * laurelR)
      ctx.arc(128, 130, laurelR, startA, endA)
      ctx.lineWidth = 2.4
      ctx.strokeStyle = 'rgba(247, 208, 102, 0.78)'
      ctx.stroke()

      const leafCount = 6
      for (let k = 0; k < leafCount; k += 1) {
        const u = (k + 0.5) / leafCount
        const ang = startA + (endA - startA) * u
        const lx = 128 + Math.cos(ang) * laurelR
        const ly = 130 + Math.sin(ang) * laurelR
        ctx.save()
        ctx.translate(lx, ly)
        ctx.rotate(ang + sideDir * 0.55)
        ctx.beginPath()
        ctx.ellipse(0, 0, 7.5, 3.2, 0, 0, Math.PI * 2)
        ctx.fillStyle = '#fde68a'
        ctx.fill()
        ctx.restore()
      }
    }
    drawLaurelSide(Math.PI * 0.62, Math.PI * 1.18, -1)
    drawLaurelSide(-Math.PI * 0.18, Math.PI * 0.38, 1)
    ctx.restore()

    // Inner bevel stroke
    traceOctagon(28, 36)
    ctx.lineWidth = 3.2
    ctx.strokeStyle = '#fff3c4'
    ctx.stroke()

    // Greek corner key-ticks on all 4 chamfered octagon corners
    ctx.strokeStyle = '#6b470c'
    ctx.lineWidth = 2.4
    const keyCorners: Array<[number, number, number, number]> = [
      [34, 34, 1, 1],
      [222, 34, -1, 1],
      [34, 222, 1, -1],
      [222, 222, -1, -1],
    ]
    for (const [kx, ky, dx, dy] of keyCorners) {
      ctx.beginPath()
      ctx.moveTo(kx + dx * 18, ky - dy * 4)
      ctx.lineTo(kx + dx * 6, ky + dy * 8)
      ctx.lineTo(kx + dx * 11, ky + dy * 13)
      ctx.lineTo(kx + dx * 4, ky + dy * 20)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(kx + dx * 16, ky - dy * 2)
      ctx.lineTo(kx + dx * 8, ky + dy * 6)
      ctx.strokeStyle = '#fff8db'
      ctx.lineWidth = 1.2
      ctx.stroke()
      ctx.strokeStyle = '#6b470c'
      ctx.lineWidth = 2.4
    }

    // Radiant chiseled gold serif typography
    ctx.font = `900 ${fontSize + 2}px Georgia, "Times New Roman", serif`
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 7
    ctx.lineJoin = 'miter'
    ctx.lineWidth = 12
    ctx.strokeStyle = '#171006'
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)
    ctx.restore()

    ctx.lineJoin = 'round'
    ctx.lineWidth = 4.5
    ctx.strokeStyle = '#b47d16'
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)

    const goldSerif = ctx.createLinearGradient(0, 62, 0, 200)
    goldSerif.addColorStop(0, '#ffffff')
    goldSerif.addColorStop(0.24, '#fff4bf')
    goldSerif.addColorStop(0.52, '#f5c84b')
    goldSerif.addColorStop(0.76, '#b87d14')
    goldSerif.addColorStop(1, '#ffe484')
    ctx.fillStyle = goldSerif
    ctx.fillText(label, glyphX, glyphY, maxGlyphW)
  } else if (styleFamily === 'deco-shield') {
    // 3. VAULT / VEGAS / ARENA: Luxury Art-Deco chamfered steel-and-brass jewel shield with
    // recessed diamond bevels, corner bolts, brushed metallic sweep & thick 3D embossed gold-chrome lettering
    const steelTop =
      cabinetTheme === 'vegas-chrome' ? '#43182f' : cabinetTheme === 'iron-arena' ? '#3d241b' : '#2a3c52'
    const steelBot =
      cabinetTheme === 'vegas-chrome' ? '#12050c' : cabinetTheme === 'iron-arena' ? '#100805' : '#080e18'

    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceOctagon(14, 34)
    const bezelGrad = ctx.createLinearGradient(14, 14, 242, 242)
    bezelGrad.addColorStop(0, '#fff7cc')
    bezelGrad.addColorStop(0.25, trimHex)
    bezelGrad.addColorStop(0.52, '#7d5610')
    bezelGrad.addColorStop(0.78, trimHex)
    bezelGrad.addColorStop(1, '#fff2b2')
    ctx.fillStyle = bezelGrad
    ctx.fill()
    ctx.lineWidth = 3.2
    ctx.strokeStyle = '#140c04'
    ctx.stroke()
    ctx.restore()

    // Recessed armored brushed-steel core
    traceOctagon(27, 27)
    const plateGrad = ctx.createLinearGradient(0, 27, 0, 229)
    plateGrad.addColorStop(0, steelTop)
    plateGrad.addColorStop(0.5, deepHex)
    plateGrad.addColorStop(1, steelBot)
    ctx.fillStyle = plateGrad
    ctx.fill()

    // Clipped brushed-metal grain & diagonal metallic highlight sweep
    ctx.save()
    traceOctagon(27, 27)
    ctx.clip()

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)'
    ctx.lineWidth = 1.2
    for (let y = 30; y < 228; y += 5) {
      ctx.beginPath()
      ctx.moveTo(24, y)
      ctx.lineTo(232, y)
      ctx.stroke()
    }

    const sweepGrad = ctx.createLinearGradient(34, 28, 178, 186)
    sweepGrad.addColorStop(0, 'rgba(255, 255, 255, 0)')
    sweepGrad.addColorStop(0.42, 'rgba(255, 255, 255, 0.16)')
    sweepGrad.addColorStop(0.56, 'rgba(255, 255, 255, 0.05)')
    sweepGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = sweepGrad
    ctx.fillRect(0, 0, size, size)
    ctx.restore()

    // Recessed diamond bevels
    traceOctagon(27, 27)
    ctx.lineWidth = 3
    ctx.strokeStyle = '#070b12'
    ctx.stroke()

    traceOctagon(35, 22)
    ctx.lineWidth = 1.8
    ctx.strokeStyle = `${hiHex}99`
    ctx.stroke()

    // 4 midpoint Art-Deco faceted jewel diamonds on outer bezel
    drawDiamond(128, 21, 7, 5, '#fffbeb', '#5c3c08')
    drawDiamond(128, 235, 7, 5, '#fffbeb', '#5c3c08')
    drawDiamond(21, 128, 5, 7, '#fffbeb', '#5c3c08')
    drawDiamond(235, 128, 5, 7, '#fffbeb', '#5c3c08')

    // 8 metallic corner bolts along chamfered shield edges
    const bolts: Array<[number, number]> = [
      [48, 24], [24, 48],
      [208, 24], [232, 48],
      [48, 232], [24, 208],
      [208, 232], [232, 208],
    ]
    for (const [bx, by] of bolts) {
      ctx.beginPath()
      ctx.moveTo(bx + 5.2, by)
      ctx.arc(bx, by, 5.2, 0, Math.PI * 2)
      ctx.fillStyle = '#0d1520'
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(bx + 3.8, by)
      ctx.arc(bx, by, 3.8, 0, Math.PI * 2)
      ctx.fillStyle = '#e2e8f0'
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(bx - 1.2 + 1.3, by - 1.2)
      ctx.arc(bx - 1.2, by - 1.2, 1.3, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
    }

    // Thick 3D embossed gold-chrome lettering
    ctx.font = `900 ${fontSize}px "Arial Black", Impact, Arial, sans-serif`
    ctx.lineJoin = 'round'
    for (const depth of [6, 4, 2]) {
      ctx.lineWidth = 13
      ctx.strokeStyle = depth === 6 ? '#070a10' : '#4a2e06'
      ctx.strokeText(label, glyphX, glyphY + depth, maxGlyphW)
    }

    ctx.lineWidth = 5.5
    ctx.strokeStyle = trimHex
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)

    const chromeGold = ctx.createLinearGradient(0, 62, 0, 198)
    chromeGold.addColorStop(0, '#ffffff')
    chromeGold.addColorStop(0.24, '#fff4bf')
    chromeGold.addColorStop(0.50, trimHex)
    chromeGold.addColorStop(0.58, '#8a580c')
    chromeGold.addColorStop(0.82, '#ffe07d')
    chromeGold.addColorStop(1, '#ffffff')
    ctx.fillStyle = chromeGold
    ctx.fillText(label, glyphX, glyphY, maxGlyphW)
  } else if (styleFamily === 'carved-cartouche') {
    // 4. EGYPT / ARCANE: Carved sandstone/obsidian cartouche tablet with luminous turquoise/amethyst
    // corner gemstones, engraved side-flutes & gilded hieroglyph-inspired bevel lettering
    const isArcane = cabinetTheme === 'arcane-tome'
    const stoneTop = isArcane ? '#3b2163' : '#7b542b'
    const stoneMid = isArcane ? '#1f1038' : '#492e14'
    const stoneBot = isArcane ? '#0c051a' : '#211307'
    const gemCore = isArcane ? '#e879f9' : '#2dd4bf'
    const gemDeep = isArcane ? '#7e22ce' : '#0f766e'
    const gemRim = isArcane ? '#f5d0fe' : '#99f6e4'
    const goldEdge = isArcane ? '#d8b4fe' : '#f6c954'

    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    ctx.beginPath()
    ctx.roundRect(20, 16, 216, 224, 40)
    const stoneGrad = ctx.createLinearGradient(0, 16, 0, 240)
    stoneGrad.addColorStop(0, stoneTop)
    stoneGrad.addColorStop(0.5, stoneMid)
    stoneGrad.addColorStop(1, stoneBot)
    ctx.fillStyle = stoneGrad
    ctx.fill()
    ctx.lineWidth = 6
    ctx.strokeStyle = goldEdge
    ctx.stroke()
    ctx.restore()

    // Stepped carved temple end-caps at top and bottom of the cartouche
    for (const capY of [12, 232]) {
      ctx.beginPath()
      ctx.roundRect(62, capY, 132, 12, 6)
      ctx.fillStyle = goldEdge
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = stoneBot
      ctx.stroke()
    }

    // Inner recessed tablet well
    ctx.beginPath()
    ctx.roundRect(40, 32, 176, 192, 24)
    const wellGrad = ctx.createLinearGradient(0, 32, 0, 224)
    wellGrad.addColorStop(0, isArcane ? '#170a2b' : '#2b190a')
    wellGrad.addColorStop(0.5, deepHex)
    wellGrad.addColorStop(1, '#08040e')
    ctx.fillStyle = wellGrad
    ctx.fill()
    ctx.lineWidth = 2.4
    ctx.strokeStyle = `${goldEdge}aa`
    ctx.stroke()

    // Engraved vertical side-flutes along left and right stone flanks
    for (const fx of [28, 33, 223, 228]) {
      ctx.beginPath()
      ctx.moveTo(fx, 64)
      ctx.lineTo(fx, 192)
      ctx.lineWidth = 2.6
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)'
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(fx + 1.4, 64)
      ctx.lineTo(fx + 1.4, 192)
      ctx.lineWidth = 1.1
      ctx.strokeStyle = `${goldEdge}77`
      ctx.stroke()
    }

    // Engraved micro-glyph ticks along top & bottom tablet lips
    for (let t = 0; t < 5; t += 1) {
      const tx = 84 + t * 22
      ctx.fillStyle = `${goldEdge}99`
      ctx.fillRect(tx - 3, 39, 6, 4)
      ctx.fillRect(tx - 3, 213, 6, 4)
    }

    // 4 luminous turquoise / amethyst corner gemstones in gold bezels
    const gems: Array<[number, number]> = [
      [44, 46],
      [212, 46],
      [44, 210],
      [212, 210],
    ]
    for (const [gx, gy] of gems) {
      ctx.save()
      ctx.shadowColor = gemCore
      ctx.shadowBlur = 10
      drawDiamond(gx, gy, 10, 12, goldEdge, stoneBot)
      const gGrad = ctx.createRadialGradient(gx - 2, gy - 3, 1, gx, gy, 9)
      gGrad.addColorStop(0, '#ffffff')
      gGrad.addColorStop(0.35, gemRim)
      gGrad.addColorStop(0.7, gemCore)
      gGrad.addColorStop(1, gemDeep)
      drawDiamond(gx, gy, 7.2, 8.8, gemCore)
      ctx.fillStyle = gGrad
      ctx.fill()
      ctx.restore()
    }

    // Gilded hieroglyph-inspired bevel lettering
    ctx.font = `900 ${fontSize}px Georgia, "Palatino Linotype", serif`
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.88)'
    ctx.shadowBlur = 12
    ctx.shadowOffsetY = 7
    ctx.lineJoin = 'round'
    ctx.lineWidth = 13
    ctx.strokeStyle = isArcane ? '#120521' : '#1a0d04'
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)
    ctx.restore()

    ctx.lineJoin = 'round'
    ctx.lineWidth = 5
    ctx.strokeStyle = gemCore
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)

    const giltGrad = ctx.createLinearGradient(0, 62, 0, 196)
    giltGrad.addColorStop(0, '#ffffff')
    giltGrad.addColorStop(0.26, '#fef3c7')
    giltGrad.addColorStop(0.55, isArcane ? '#e9d5ff' : '#f59e0b')
    giltGrad.addColorStop(0.82, isArcane ? '#a855f7' : '#b45309')
    giltGrad.addColorStop(1, '#fde68a')
    ctx.fillStyle = giltGrad
    ctx.fillText(label, glyphX, glyphY, maxGlyphW)
  } else if (styleFamily === 'candy-pillow') {
    // 5. CANDY / ARCADE: Glossy rounded sugar-glazed pillow gem with curved top specular candy highlight,
    // pastel neon double-rim & juicy glossy inflated lettering
    const isArcade = cabinetTheme === 'arcade-coop'
    const neonInner = isArcade ? '#ffd166' : '#65e7ff'

    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.58)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    ctx.beginPath()
    ctx.roundRect(16, 16, 224, 224, 58)
    const candyGrad = ctx.createRadialGradient(128, 92, 14, 128, 134, 142)
    if (isArcade) {
      candyGrad.addColorStop(0, '#ffe48c')
      candyGrad.addColorStop(0.45, '#f59e0b')
      candyGrad.addColorStop(0.82, '#b45309')
      candyGrad.addColorStop(1, '#451a03')
    } else {
      candyGrad.addColorStop(0, '#ff9be0')
      candyGrad.addColorStop(0.46, '#ec4899')
      candyGrad.addColorStop(0.82, '#86198f')
      candyGrad.addColorStop(1, '#3b0764')
    }
    ctx.fillStyle = candyGrad
    ctx.fill()
    ctx.restore()

    // Clipped curved top specular candy highlight + bottom jelly bounce
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(16, 16, 224, 224, 58)
    ctx.clip()

    const topGlaze = ctx.createLinearGradient(0, 20, 0, 106)
    topGlaze.addColorStop(0, 'rgba(255, 255, 255, 0.62)')
    topGlaze.addColorStop(0.65, 'rgba(255, 255, 255, 0.14)')
    topGlaze.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.beginPath()
    ctx.ellipse(128, 56, 92, 42, 0, 0, Math.PI * 2)
    ctx.fillStyle = topGlaze
    ctx.fill()

    // Crisp glossy upper-left jelly bean specular dot
    ctx.save()
    ctx.translate(64, 56)
    ctx.rotate(-0.45)
    ctx.beginPath()
    ctx.ellipse(0, 0, 16, 7.5, 0, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)'
    ctx.fill()
    ctx.restore()

    // Soft bottom candy bounce rim
    ctx.beginPath()
    ctx.ellipse(128, 222, 82, 22, 0, 0, Math.PI * 2)
    ctx.fillStyle = isArcade ? 'rgba(255, 232, 148, 0.24)' : 'rgba(101, 231, 255, 0.24)'
    ctx.fill()
    ctx.restore()

    // Pastel neon double-rim
    ctx.beginPath()
    ctx.roundRect(16, 16, 224, 224, 58)
    ctx.lineWidth = 7
    ctx.strokeStyle = '#fff5fc'
    ctx.stroke()

    ctx.save()
    ctx.shadowColor = neonInner
    ctx.shadowBlur = 10
    ctx.beginPath()
    ctx.roundRect(25, 25, 206, 206, 49)
    ctx.lineWidth = 3.8
    ctx.strokeStyle = neonInner
    ctx.stroke()
    ctx.restore()

    // Playful sugar-glaze sparkles
    drawFourPointSpark(194, 56, 10, '#ffffff')
    drawFourPointSpark(56, 198, 8, '#fff7cc')

    // Juicy glossy inflated lettering
    ctx.font = `900 ${fontSize}px "Arial Rounded MT Bold", "Trebuchet MS", "Arial Black", sans-serif`
    ctx.save()
    ctx.shadowColor = isArcade ? 'rgba(69, 26, 3, 0.85)' : 'rgba(59, 7, 100, 0.85)'
    ctx.shadowBlur = 12
    ctx.shadowOffsetY = 7
    ctx.lineJoin = 'round'
    ctx.lineWidth = 15
    ctx.strokeStyle = isArcade ? '#3a1504' : '#32064a'
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)
    ctx.restore()

    ctx.lineJoin = 'round'
    ctx.lineWidth = 6.5
    ctx.strokeStyle = '#ffffff'
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)

    const juicyGrad = ctx.createLinearGradient(0, 62, 0, 198)
    juicyGrad.addColorStop(0, '#ffffff')
    juicyGrad.addColorStop(0.28, hiHex)
    juicyGrad.addColorStop(0.62, trimHex)
    juicyGrad.addColorStop(1, accentHex)
    ctx.fillStyle = juicyGrad
    ctx.fillText(label, glyphX, glyphY, maxGlyphW)

    // Upper bubble sheen across letters
    ctx.save()
    ctx.beginPath()
    ctx.rect(36, 46, 184, 72)
    ctx.clip()
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)'
    ctx.fillText(label, glyphX, glyphY - 3, maxGlyphW)
    ctx.restore()
  } else {
    // 6. WESTERN / BAYOU / FLAME / FORGE / GOTHIC / ROCK: Forged hammered-iron & molten-gold frontier crest
    // with corner notched spurs, warm inner ember glow & bold double-beveled display lettering
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.82)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 6
    traceFrontierCrest(16, 22)
    const ironGrad = ctx.createLinearGradient(0, 16, 0, 240)
    ironGrad.addColorStop(0, '#362a26')
    ironGrad.addColorStop(0.48, deepHex)
    ironGrad.addColorStop(1, '#0b0706')
    ctx.fillStyle = ironGrad
    ctx.fill()
    ctx.restore()

    // Clipped hammered-iron dimples & warm inner ember glow
    ctx.save()
    traceFrontierCrest(16, 22)
    ctx.clip()

    const emberGlow = ctx.createRadialGradient(128, 174, 14, 128, 148, 114)
    emberGlow.addColorStop(0, `${rimHex}70`)
    emberGlow.addColorStop(0.5, `${glowHex}32`)
    emberGlow.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = emberGlow
    ctx.fillRect(0, 0, size, size)

    for (let d = 0; d < 12; d += 1) {
      const ux = deterministicUnit(d * 17.3 + 4.1)
      const uy = deterministicUnit(d * 29.7 + 9.3)
      const dx = 36 + ux * 184
      const dy = 36 + uy * 184
      const dr = 8 + (d % 3) * 4
      ctx.beginPath()
      ctx.moveTo(dx + dr, dy)
      ctx.arc(dx, dy, dr, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)'
      ctx.fill()
      const dimpleR = dr * 0.82
      ctx.beginPath()
      ctx.moveTo(dx + Math.cos(0.15) * dimpleR, dy + 1.5 + Math.sin(0.15) * dimpleR)
      ctx.arc(dx, dy + 1.5, dimpleR, 0.15, Math.PI - 0.15)
      ctx.strokeStyle = 'rgba(255, 224, 168, 0.11)'
      ctx.lineWidth = 1.2
      ctx.stroke()
    }
    ctx.restore()

    // Forged molten-gold outer border + recessed ember inner bevel
    traceFrontierCrest(16, 22)
    const forgeRim = ctx.createLinearGradient(16, 16, 240, 240)
    forgeRim.addColorStop(0, '#fff4cc')
    forgeRim.addColorStop(0.32, trimHex)
    forgeRim.addColorStop(0.58, '#6e2e10')
    forgeRim.addColorStop(0.84, rimHex)
    forgeRim.addColorStop(1, '#ffe49e')
    ctx.lineWidth = 7
    ctx.strokeStyle = forgeRim
    ctx.stroke()

    traceFrontierCrest(26, 17)
    ctx.lineWidth = 2
    ctx.strokeStyle = `${hiHex}80`
    ctx.stroke()

    // Corner forged spur studs + side wrought-iron bolts
    const spurStuds: Array<[number, number]> = [
      [33, 33],
      [223, 33],
      [33, 223],
      [223, 223],
    ]
    for (const [sx, sy] of spurStuds) {
      drawDiamond(sx, sy, 6.5, 6.5, '#fff3bf', '#3b1808')
    }
    for (const bx of [26, 230]) {
      ctx.beginPath()
      ctx.moveTo(bx + 5.5, 128)
      ctx.arc(bx, 128, 5.5, 0, Math.PI * 2)
      ctx.fillStyle = trimHex
      ctx.fill()
      ctx.lineWidth = 1.6
      ctx.strokeStyle = '#140904'
      ctx.stroke()
    }

    // Bold double-beveled display lettering
    ctx.font = `900 ${fontSize}px Impact, "Arial Black", Arial, sans-serif`
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.90)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 8
    ctx.lineJoin = 'round'
    ctx.lineWidth = 15
    ctx.strokeStyle = '#0e0704'
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)
    ctx.restore()

    ctx.lineJoin = 'round'
    ctx.lineWidth = 6.5
    ctx.strokeStyle = trimHex
    ctx.strokeText(label, glyphX, glyphY, maxGlyphW)

    const moltenText = ctx.createLinearGradient(0, 62, 0, 198)
    moltenText.addColorStop(0, '#ffffff')
    moltenText.addColorStop(0.24, '#fff3bf')
    moltenText.addColorStop(0.54, trimHex)
    moltenText.addColorStop(0.80, glowHex)
    moltenText.addColorStop(1, hiHex)
    ctx.fillStyle = moltenText
    ctx.fillText(label, glyphX, glyphY, maxGlyphW)

    ctx.save()
    ctx.beginPath()
    ctx.rect(34, 42, 188, 86)
    ctx.clip()
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)'
    ctx.fillText(label, glyphX, glyphY - 2, maxGlyphW)
    ctx.restore()
  }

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
) {
  view.panel.clear()
  // Translucent dark-glass cell so the vivid widescreen world glows cleanly right behind the reels
  view.panel.roundRect(0, 0, width, height, 10)
  view.panel.fill({
    color: cascadeGlow ? 0x3b2a08 : expandedWild ? 0x2a1f09 : highlighted ? 0x261d0b : 0x070d18,
    alpha: cascadeGlow ? 0.62 : expandedWild ? 0.56 : highlighted ? 0.52 : 0.36,
  })
  view.panel.stroke({
    color: cascadeGlow ? 0xfff3b0 : expandedWild || highlighted ? rimColor : rimColor,
    width: cascadeGlow ? 3 : expandedWild ? 2.4 : highlighted ? 2.2 : 1.05,
    alpha: cascadeGlow ? 0.98 : expandedWild || highlighted ? 0.94 : 0.28,
  })

  // Subtle top-edge inner glass specular highlight
  if (width > 24 && height > 20) {
    view.panel.moveTo(9, 1.8)
    view.panel.lineTo(width - 9, 1.8)
    view.panel.stroke({
      color: 0xffffff,
      width: 1.2,
      alpha: highlighted || cascadeGlow ? 0.32 : 0.12,
    })
  }

  view.mask.clear()
  view.mask.roundRect(2, 2, Math.max(4, width - 4), Math.max(4, height - 4), 8)
  view.mask.fill(0xffffff)
  view.label.style.fill = color
  view.label.style.fontSize = Math.min(26, Math.max(11, height * 0.3))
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
    symbol.kind === 'multiplier'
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

  container.addChild(panelGraphic, maskGraphic, art, label, coinContainer)
  const view: CellView = {
    container,
    panel: panelGraphic,
    mask: maskGraphic,
    label,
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

  // Pulsing radiant bonus aura border around the reel frame
  if (isBonusMode) {
    g.roundRect(frameX - 12, frameY - 11, frameW + 24, frameH + 22, 20)
    g.stroke({ color: trim, width: 4.5 + pulse * 2.5, alpha: 0.24 + pulse * 0.28 })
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
 * Zero-GC-churn Cinema Slot Mascot-to-Reel Attack Choreography renderer.
 * Fires from the right-wing mascot origin (stageW * 0.86, stageH * 0.44) directly
 * onto active signature feature cells / columns or top winning cells.
 */
function drawMascotAttackFx(
  g: Graphics,
  attack: MascotAttackState,
  stageW: number,
  stageH: number,
  clock: number,
) {
  g.clear()
  if (attack.targets.length === 0) return

  const u = Math.max(0, Math.min(1, attack.age / Math.max(0.1, attack.duration)))
  const originX = stageW * 0.86
  const originY = stageH * 0.44
  const fade = u < 0.66 ? 1 : Math.max(0, 1 - (u - 0.66) / 0.34)
  const travelRaw = Math.min(1, u / 0.42)
  const travel = 1 - Math.pow(1 - travelRaw, 3)
  const impactU = Math.max(0, Math.min(1, (u - 0.28) / 0.72))
  const pulse = 0.5 + 0.5 * Math.sin(clock * 28)
  const tickSeed = attack.seed + Math.floor(attack.age * 26)
  const mech = attack.mechanic

  // 1. BRANCHING SKY-TO-REEL ZEUS LIGHTNING BOLTS (orb-accumulator / gates-ascent)
  if (mech === 'orb-accumulator') {
    const originGlow = Math.max(0, 1 - u * 1.35)
    if (originGlow > 0.02) {
      g.circle(originX, originY, 16 + (1 - originGlow) * 26)
      g.fill({ color: 0xa855f7, alpha: originGlow * 0.35 })
      g.circle(originX, originY, 9)
      g.fill({ color: 0xfef08a, alpha: originGlow * 0.92 })
    }

    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const skyOffset = Math.sin(attack.seed * 0.7 + idx * 5.7) * 38
      const skyX = Math.max(24, Math.min(stageW - 24, target.x + skyOffset))
      const skyY = 0
      const skyTipX = skyX + (target.x - skyX) * travel
      const skyTipY = skyY + (target.y - skyY) * travel

      // Storm-cloud crown flash at top of stage above each targeted orb
      if (fade > 0.05) {
        g.ellipse(skyX, 6, 46 + pulse * 14, 15 + pulse * 5)
        g.fill({ color: 0xa855f7, alpha: fade * 0.38 })
        g.ellipse(skyX, 4, 24 + pulse * 8, 8)
        g.fill({ color: 0xfef08a, alpha: fade * 0.65 })
      }

      // Primary sky-to-reel branching Zeus bolt striking directly down onto the Multiplier Orb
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
        1.18,
      )

      // Secondary Zeus hand-to-orb channel arc connecting the right-wing hero into the strike
      const tipX = originX + (target.x - originX) * travel
      const tipY = originY + (target.y - originY) * travel
      strokeAttackLightning(
        g,
        originX,
        originY,
        tipX,
        tipY,
        tickSeed + idx * 17,
        9,
        14,
        0xa855f7,
        0x38bdf8,
        0xfffbe6,
        fade * 0.82,
        0.78,
      )

      // Deterministic branching lightning offshoots splitting from the sky-to-reel bolt
      for (let b = 0; b < 3; b += 1) {
        const frac = b === 0 ? 0.28 : b === 1 ? 0.54 : 0.76
        if (travel < frac + 0.06) continue
        const bx1 = skyX + (target.x - skyX) * frac
        const by1 = skyY + (target.y - skyY) * frac
        const baseAngle = Math.atan2(target.y - skyY, target.x - skyX)
        const sideSign = b % 2 === 0 ? -1 : 1
        const forkAngle = baseAngle + sideSign * (0.48 + b * 0.08) + Math.sin(tickSeed + idx * 7 + b * 11) * 0.16
        const forkLen = (38 + (idx % 3) * 14 + b * 6) * Math.min(1, (travel - frac) * 3.4)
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
          fade * 0.88,
          0.56,
        )
      }

      // Impact electric shock ring + radial corona around each Multiplier Orb cell
      if (impactU > 0) {
        const ringAlpha = (1 - impactU) * 0.96
        const ringR = Math.min(target.w, target.h) * (0.30 + impactU * 0.64)
        g.circle(target.x, target.y, ringR)
        g.stroke({ color: 0xa855f7, width: 6.5 * (1 - impactU) + 1.5, alpha: ringAlpha * 0.6 })
        g.circle(target.x, target.y, ringR * 0.82)
        g.stroke({ color: 0xfef08a, width: 2.8, alpha: ringAlpha })
        g.circle(target.x, target.y, Math.min(target.w, target.h) * 0.28 * (1 - impactU))
        g.fill({ color: 0xffffff, alpha: ringAlpha * 0.85 })
        for (let s = 0; s < 8; s += 1) {
          const sa = (s / 8) * Math.PI * 2 + attack.age * 8 + idx
          const r0 = ringR * 0.68
          const r1 = ringR * 1.28
          g.moveTo(target.x + Math.cos(sa) * r0, target.y + Math.sin(sa) * r0)
          g.lineTo(target.x + Math.cos(sa) * r1, target.y + Math.sin(sa) * r1)
          g.stroke({ color: s % 2 === 0 ? 0xfffbe6 : 0xc084fc, width: 1.8, alpha: ringAlpha * 0.92 })
        }
      }
    }
    return
  }

  // 2. FULL-FRAME DIAGONAL KATANA SLASH BEAMS + CYAN/VIOLET AFTER-IMAGES (katana-xsplit / blue-samurai, ghostblade-strike)
  if (mech === 'katana-xsplit') {
    const slashProgress = Math.min(1, u / 0.56)
    const slashEase = 1 - Math.pow(1 - slashProgress, 3)

    // Blade-draw flash at Samurai's katana origin
    if (u < 0.34) {
      const f = 1 - u / 0.34
      g.moveTo(originX - 32 * f, originY + 20 * f)
      g.lineTo(originX + 26 * f, originY - 20 * f)
      g.stroke({ color: 0xc084fc, width: 9 * f, alpha: 0.55 * f, cap: 'round' })
      g.moveTo(originX - 28 * f, originY + 18 * f)
      g.lineTo(originX + 22 * f, originY - 18 * f)
      g.stroke({ color: 0x38bdf8, width: 6 * f, alpha: 0.85 * f, cap: 'round' })
      g.circle(originX, originY, 11 * f)
      g.fill({ color: 0xffffff, alpha: 0.95 * f })
    }

    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const endX = Math.max(24, target.x - target.w * 0.85)
      const headX = originX + (endX - originX) * slashEase
      const headY = originY + (target.y - originY) * slashEase
      const arcSpan = Math.max(38, target.h * 0.65)

      // Full-frame diagonal katana slash beam slicing edge-to-edge through the target xSplit cell
      const diagSlope = idx % 2 === 0 ? -0.34 : -0.26
      const fullX1 = Math.max(12, target.x - stageW * 0.44)
      const fullY1 = target.y - (target.x - fullX1) * diagSlope
      const fullX2 = Math.min(stageW - 12, target.x + stageW * 0.44)
      const fullY2 = target.y + (fullX2 - target.x) * diagSlope
      const curSlashX = fullX2 + (fullX1 - fullX2) * slashEase
      const curSlashY = fullY2 + (fullY1 - fullY2) * slashEase

      // Cyan & violet spectral after-image echo beams offset parallel to the blade path
      for (const echo of [
        { dy: -9, color: 0xc084fc, width: 11, alpha: 0.34 },
        { dy: 8, color: 0x38bdf8, width: 10, alpha: 0.38 },
      ]) {
        g.moveTo(fullX2, fullY2 + echo.dy)
        g.lineTo(curSlashX, curSlashY + echo.dy)
        g.stroke({ color: echo.color, width: echo.width * fade, alpha: echo.alpha * fade, cap: 'round' })
      }
      // Razor primary katana slash beam
      g.moveTo(fullX2, fullY2)
      g.lineTo(curSlashX, curSlashY)
      g.stroke({ color: 0x38bdf8, width: 8 * fade, alpha: 0.68 * fade, cap: 'round' })
      g.moveTo(fullX2, fullY2)
      g.lineTo(curSlashX, curSlashY)
      g.stroke({ color: 0xffffff, width: 2.8 * fade, alpha: 0.98 * fade, cap: 'round' })

      // Glowing electric-cyan + violet dual crescent slash blades flying right-to-left
      g.moveTo(headX + 26, headY - arcSpan * 0.95)
      g.quadraticCurveTo(headX - 22, headY, headX + 26, headY + arcSpan * 0.95)
      g.quadraticCurveTo(headX + 2, headY, headX + 26, headY - arcSpan * 0.95)
      g.fill({ color: 0xc084fc, alpha: 0.42 * fade })

      g.moveTo(headX + 18, headY - arcSpan)
      g.quadraticCurveTo(headX - 30, headY, headX + 18, headY + arcSpan)
      g.quadraticCurveTo(headX - 6, headY, headX + 18, headY - arcSpan)
      g.fill({ color: 0x38bdf8, alpha: 0.58 * fade })

      g.moveTo(headX + 15, headY - arcSpan * 0.92)
      g.quadraticCurveTo(headX - 24, headY, headX + 15, headY + arcSpan * 0.92)
      g.stroke({ color: 0xffffff, width: 3.4, alpha: 0.98 * fade, cap: 'round' })

      // Deterministic cyan/violet spark trail behind crescent
      for (let s = 0; s < 6; s += 1) {
        const sp = 0.14 + s * 0.13
        const sx = headX + (originX - headX) * sp * 0.55
        const sy = headY + (originY - headY) * sp * 0.55 + Math.sin(attack.seed + s * 9.3 + idx * 5) * 18
        const sr = (2.4 + (s % 3) * 1.1) * fade
        g.poly([sx, sy - sr * 1.4, sx + sr, sy, sx, sy + sr * 1.4, sx - sr, sy])
        g.fill({ color: s % 3 === 0 ? 0xffffff : s % 2 === 0 ? 0x7dd3fc : 0xd8b4fe, alpha: 0.9 * fade })
      }

      // Impact cross-cut glint right across the sliced cell
      if (impactU > 0) {
        const gAlpha = (1 - impactU) * 0.96
        const spanX = target.w * (0.56 + impactU * 0.44)
        const spanY = target.h * (0.38 + impactU * 0.24)
        g.moveTo(target.x - spanX, target.y + spanY + 5)
        g.lineTo(target.x + spanX, target.y - spanY + 5)
        g.stroke({ color: 0xc084fc, width: 6 * gAlpha + 1, alpha: gAlpha * 0.48, cap: 'round' })
        g.moveTo(target.x - spanX, target.y + spanY)
        g.lineTo(target.x + spanX, target.y - spanY)
        g.stroke({ color: 0x38bdf8, width: 7.5 * gAlpha + 1, alpha: gAlpha * 0.62, cap: 'round' })
        g.moveTo(target.x - spanX, target.y + spanY)
        g.lineTo(target.x + spanX, target.y - spanY)
        g.stroke({ color: 0xffffff, width: 2.4, alpha: gAlpha, cap: 'round' })
      }
    }
    return
  }

  // 3. REVOLVER MUZZLE BLASTS / KO PUNCH IMPACT SHOCKWAVES (duel-vs / wanted-revelation, iron-fist)
  if (mech === 'duel-vs') {
    // Blazing muzzle flash burst at right wing
    if (u < 0.48) {
      const mf = 1 - u / 0.48
      const spikes = 10
      for (let i = 0; i < spikes; i += 1) {
        const a = (i / spikes) * Math.PI * 2 + 0.25
        const r = (i % 2 === 0 ? 38 : 20) * (0.5 + mf * 0.72)
        g.moveTo(originX, originY)
        g.lineTo(originX + Math.cos(a) * r, originY + Math.sin(a) * r)
        g.stroke({ color: i % 2 === 0 ? 0xfef08a : 0xf97316, width: 4.8 * mf + 1, alpha: 0.92 * mf, cap: 'round' })
      }
      g.circle(originX, originY, 17 * mf)
      g.fill({ color: 0xffffff, alpha: 0.96 * mf })
    }

    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      // Twin blazing amber-gold tracer shots / KO shock blasts staggered onto each expanding VS column
      for (let shot = 0; shot < 2; shot += 1) {
        const delay = shot * 0.09
        const su = Math.max(0, Math.min(1, (u - delay) / 0.56))
        if (su <= 0) continue
        const sTravel = 1 - Math.pow(1 - Math.min(1, su / 0.36), 3)
        const sFade = su < 0.62 ? 1 : Math.max(0, 1 - (su - 0.62) / 0.38)
        const ty = target.y + (shot === 0 ? -target.colH * 0.17 : target.colH * 0.17)
        const oy = originY + (shot === 0 ? -10 : 12)
        const hx = originX + (target.x - originX) * sTravel
        const hy = oy + (ty - oy) * sTravel
        const tx = originX + (hx - originX) * Math.max(0, sTravel - 0.55)
        const tyTail = oy + (hy - oy) * Math.max(0, sTravel - 0.55)

        // Blazing tracer streak
        g.moveTo(tx, tyTail)
        g.lineTo(hx, hy)
        g.stroke({ color: 0xf97316, width: 10 * sFade, alpha: 0.44 * sFade, cap: 'round' })
        g.moveTo(tx, tyTail)
        g.lineTo(hx, hy)
        g.stroke({ color: 0xfcd34d, width: 4.5 * sFade, alpha: 0.94 * sFade, cap: 'round' })
        g.moveTo(tx, tyTail)
        g.lineTo(hx, hy)
        g.stroke({ color: 0xffffff, width: 1.9 * sFade, alpha: 0.98 * sFade, cap: 'round' })

        // Double concussive shockwave + flying brass/ember streaks on VS column impact
        if (su >= 0.28) {
          const imp = Math.min(1, (su - 0.28) / 0.72)
          const ia = (1 - imp) * 0.96
          const ringR = 16 + imp * 54
          g.circle(target.x, ty, ringR)
          g.stroke({ color: 0xf97316, width: 5.2 * ia + 1, alpha: ia * 0.85 })
          g.circle(target.x, ty, ringR * 0.68)
          g.stroke({ color: 0xfef08a, width: 3.0 * ia + 0.6, alpha: ia * 0.95 })
          g.circle(target.x, ty, 14 * ia)
          g.fill({ color: 0xfffbeb, alpha: ia * 0.92 })
          for (let ray = 0; ray < 10; ray += 1) {
            const ra = (ray / 10) * Math.PI * 2 + shot * 0.35
            const rStart = 8 + imp * 10
            const rEnd = 20 + imp * 46 + (ray % 2) * 10
            g.moveTo(target.x + Math.cos(ra) * rStart, ty + Math.sin(ra) * rStart)
            g.lineTo(target.x + Math.cos(ra) * rEnd, ty + Math.sin(ra) * rEnd)
            g.stroke({ color: ray % 2 === 0 ? 0xfef08a : 0xf97316, width: 2.4 * ia + 0.5, alpha: ia, cap: 'round' })
          }
        }
      }
    }
    return
  }

  // 4. FOCUSED EMERALD SAFE-CRACKER LASER BEAM (hold-and-win / vault-rush)
  if (mech === 'hold-and-win') {
    g.circle(originX, originY, 13 + pulse * 5)
    g.fill({ color: 0x10b981, alpha: 0.36 * fade })
    g.circle(originX, originY, 6)
    g.fill({ color: 0xd1fae5, alpha: 0.96 * fade })

    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const tipX = originX + (target.x - originX) * travel
      const tipY = originY + (target.y - originY) * travel

      // Pulsing bright emerald laser beam
      g.moveTo(originX, originY)
      g.lineTo(tipX, tipY)
      g.stroke({ color: 0x10b981, width: (9 + pulse * 3.5) * fade, alpha: 0.30 * fade, cap: 'round' })
      g.moveTo(originX, originY)
      g.lineTo(tipX, tipY)
      g.stroke({ color: 0x34d399, width: 3.6 * fade, alpha: 0.88 * fade, cap: 'round' })
      g.moveTo(originX, originY)
      g.lineTo(tipX, tipY)
      g.stroke({ color: 0xecfdf5, width: 1.5 * fade, alpha: 0.98 * fade, cap: 'round' })

      // Deterministic photon beads racing along the laser
      for (let p = 0; p < 2; p += 1) {
        const pt = (attack.age * 3.2 + p * 0.5 + idx * 0.17) % 1
        if (pt > travel) continue
        const px = originX + (target.x - originX) * pt
        const py = originY + (target.y - originY) * pt
        g.circle(px, py, 4.2 * fade)
        g.fill({ color: 0xd1fae5, alpha: 0.92 * fade })
      }

      // Scanning reticle locking onto the vault coin cell
      if (impactU > 0) {
        const lockEase = 1 - Math.pow(1 - Math.min(1, impactU * 1.8), 3)
        const boxW = target.w * (1.18 - lockEase * 0.24)
        const boxH = target.h * (1.18 - lockEase * 0.24)
        const rx = target.x - boxW / 2
        const ry = target.y - boxH / 2
        const corner = Math.min(14, boxW * 0.24)
        const rAlpha = fade * 0.96

        // 4 corner lock-on brackets
        g.moveTo(rx, ry + corner).lineTo(rx, ry).lineTo(rx + corner, ry)
        g.moveTo(rx + boxW - corner, ry).lineTo(rx + boxW, ry).lineTo(rx + boxW, ry + corner)
        g.moveTo(rx + boxW, ry + boxH - corner).lineTo(rx + boxW, ry + boxH).lineTo(rx + boxW - corner, ry + boxH)
        g.moveTo(rx + corner, ry + boxH).lineTo(rx, ry + boxH).lineTo(rx, ry + boxH - corner)
        g.stroke({ color: 0x34d399, width: 2.8, alpha: rAlpha, cap: 'round', join: 'round' })

        // Center circular scanning reticle
        const retR = Math.min(target.w, target.h) * (0.34 - lockEase * 0.06)
        g.circle(target.x, target.y, retR)
        g.stroke({ color: 0x6ee7b7, width: 1.8, alpha: rAlpha * 0.85 })
        g.moveTo(target.x - retR - 5, target.y).lineTo(target.x - retR + 4, target.y)
        g.moveTo(target.x + retR - 4, target.y).lineTo(target.x + retR + 5, target.y)
        g.moveTo(target.x, target.y - retR - 5).lineTo(target.x, target.y - retR + 4)
        g.moveTo(target.x, target.y + retR - 4).lineTo(target.x, target.y + retR + 5)
        g.stroke({ color: 0xecfdf5, width: 1.6, alpha: rAlpha })
      }
    }
    return
  }

  // 5. ARCANE GOLDEN RUNE BEAM (book-expand / scarab-spin, tome-of-life)
  if (mech === 'book-expand') {
    const sigilR = 16 + pulse * 6
    g.circle(originX, originY, sigilR)
    g.stroke({ color: attack.primaryColor, width: 2.2, alpha: 0.72 * fade })
    g.poly([originX, originY - sigilR, originX + sigilR, originY, originX, originY + sigilR, originX - sigilR, originY])
    g.stroke({ color: attack.secondaryColor, width: 1.5, alpha: 0.82 * fade })

    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const cpx = (originX + target.x) * 0.5
      const cpy = Math.min(originY, target.y) - 68 - (idx % 2) * 24

      // Shimmering gold/emerald magical arc sampled deterministically up to `travel`
      const steps = 14
      const maxStep = Math.max(1, Math.floor(steps * travel))
      const drawArcPass = (color: number, width: number, passAlpha: number) => {
        g.moveTo(originX, originY)
        for (let s = 1; s <= maxStep; s += 1) {
          const t = (s / steps) * travel
          const omt = 1 - t
          const px = omt * omt * originX + 2 * omt * t * cpx + t * t * target.x
          const py = omt * omt * originY + 2 * omt * t * cpy + t * t * target.y
          g.lineTo(px, py)
        }
        g.stroke({ color, width, alpha: passAlpha, cap: 'round', join: 'round' })
      }
      drawArcPass(attack.secondaryColor, 10 * fade, 0.28 * fade)
      drawArcPass(attack.primaryColor, 4.4 * fade, 0.88 * fade)
      drawArcPass(0xfffbeb, 1.8 * fade, 0.98 * fade)

      // Orbiting diamond runes flying along the arcane beam
      for (let r = 0; r < 5; r += 1) {
        const rt = ((r + 0.5) / 5) * travel
        const omt = 1 - rt
        const bx = omt * omt * originX + 2 * omt * rt * cpx + rt * rt * target.x
        const by = omt * omt * originY + 2 * omt * rt * cpy + rt * rt * target.y
        const orbitPhase = attack.age * 14 + r * 1.4 + idx
        const rx = bx + Math.cos(orbitPhase) * 11
        const ry = by + Math.sin(orbitPhase) * 11
        const rs = 4.6 * fade
        g.poly([rx, ry - rs, rx + rs * 0.8, ry, rx, ry + rs, rx - rs * 0.8, ry])
        g.fill({ color: r % 2 === 0 ? attack.primaryColor : attack.secondaryColor, alpha: 0.94 * fade })
        g.stroke({ color: 0xffffff, width: 1, alpha: 0.9 * fade })
      }

      // Expanding column rune aura on arrival
      if (impactU > 0) {
        const ia = (1 - impactU) * 0.95
        g.roundRect(target.colX - 3, target.colTopY - 3, target.w + 6, target.colH + 6, 13)
        g.stroke({ color: attack.primaryColor, width: 4.5 * ia + 1, alpha: ia * 0.85 })
        const haloR = 18 + impactU * 38
        g.circle(target.x, target.y, haloR)
        g.stroke({ color: attack.secondaryColor, width: 2.2, alpha: ia * 0.9 })
      }
    }
    return
  }

  // 6. GOLDEN CAST LINE & SPLASH ARC (collector-trail / river-catcher, bass-bayou)
  if (mech === 'collector-trail') {
    for (let idx = 0; idx < attack.targets.length; idx += 1) {
      const target = attack.targets[idx]
      const cpx = (originX + target.x) * 0.5
      const cpy = Math.max(22, Math.min(originY, target.y) - 108 - (idx % 3) * 18)

      const steps = 16
      const maxStep = Math.max(1, Math.floor(steps * travel))
      const drawCastPass = (color: number, width: number, passAlpha: number) => {
        g.moveTo(originX, originY)
        for (let s = 1; s <= maxStep; s += 1) {
          const t = (s / steps) * travel
          const omt = 1 - t
          const px = omt * omt * originX + 2 * omt * t * cpx + t * t * target.x
          const py = omt * omt * originY + 2 * omt * t * cpy + t * t * target.y
          g.lineTo(px, py)
        }
        g.stroke({ color, width, alpha: passAlpha, cap: 'round', join: 'round' })
      }
      drawCastPass(0x2dd4bf, 7.5 * fade, 0.30 * fade)
      drawCastPass(0xffd24d, 3.0 * fade, 0.92 * fade)
      drawCastPass(0xffffff, 1.3 * fade, 0.95 * fade)

      // Golden lure bobber at cast tip
      const omtTip = 1 - travel
      const tipX = omtTip * omtTip * originX + 2 * omtTip * travel * cpx + travel * travel * target.x
      const tipY = omtTip * omtTip * originY + 2 * omtTip * travel * cpy + travel * travel * target.y
      g.circle(tipX, tipY, 6 * fade)
      g.fill({ color: 0xffd24d, alpha: 0.96 * fade })
      g.stroke({ color: 0xffffff, width: 1.5, alpha: 0.95 * fade })

      // Turquoise splash rings & water droplets hooking each bonus-fish cell
      if (impactU > 0) {
        const ia = (1 - impactU) * 0.95
        const rx = 14 + impactU * 38
        const ry = 8 + impactU * 18
        g.ellipse(target.x, target.y + 8, rx, ry)
        g.stroke({ color: 0x2dd4bf, width: 3.2 * ia + 0.8, alpha: ia })
        g.ellipse(target.x, target.y + 8, rx * 0.62, ry * 0.62)
        g.stroke({ color: 0xccfbf1, width: 2 * ia + 0.5, alpha: ia * 0.9 })
        for (let d = 0; d < 5; d += 1) {
          const spread = (d - 2) * 14
          const dx = target.x + spread * (0.4 + impactU * 0.9)
          const dy = target.y - Math.sin(impactU * Math.PI) * (22 + (d % 2) * 12) + impactU * 10
          g.circle(dx, dy, 2.8 * ia + 0.7)
          g.fill({ color: d % 2 === 0 ? 0x99f6e4 : 0xffd24d, alpha: ia })
        }
      }
    }
    return
  }

  // 7. REMAINING MECHANICS: themed energy lance / ember wave / star burst / spirit wisp
  const isThunder = mech === 'thunder-sync'
  const isStarBurst = mech === 'vegas-wheel' || mech === 'multiplier-spots'
  const isWisp = mech === 'roaming-lanterns'
  const isEmberWave = mech === 'megaways-tracker' || mech === 'sandstorm-chain'

  g.circle(originX, originY, 12 + pulse * 5)
  g.fill({ color: attack.primaryColor, alpha: 0.32 * fade })
  g.circle(originX, originY, 5.5)
  g.fill({ color: 0xffffff, alpha: 0.92 * fade })

  for (let idx = 0; idx < attack.targets.length; idx += 1) {
    const target = attack.targets[idx]
    if (isThunder) {
      const tipX = originX + (target.x - originX) * travel
      const tipY = originY + (target.y - originY) * travel
      strokeAttackLightning(
        g,
        originX,
        originY,
        tipX,
        tipY,
        tickSeed + idx * 23,
        9,
        13,
        attack.primaryColor,
        attack.secondaryColor,
        0xffffff,
        fade,
        0.95,
      )
    } else {
      const cpx = (originX + target.x) * 0.5
      const bow = isWisp
        ? Math.sin(attack.age * 11 + idx * 2.1) * 52
        : isEmberWave
          ? -44 + (idx % 2 === 0 ? -18 : 22)
          : -34 - (idx % 3) * 16
      const cpy = (originY + target.y) * 0.5 + bow
      const steps = 14
      const maxStep = Math.max(1, Math.floor(steps * travel))

      const drawRibbon = (color: number, width: number, passAlpha: number) => {
        g.moveTo(originX, originY)
        for (let s = 1; s <= maxStep; s += 1) {
          const t = (s / steps) * travel
          const omt = 1 - t
          const px = omt * omt * originX + 2 * omt * t * cpx + t * t * target.x
          const py = omt * omt * originY + 2 * omt * t * cpy + t * t * target.y
          g.lineTo(px, py)
        }
        g.stroke({ color, width, alpha: passAlpha, cap: 'round', join: 'round' })
      }
      drawRibbon(attack.primaryColor, (isEmberWave ? 11 : 8.5) * fade, 0.34 * fade)
      drawRibbon(attack.secondaryColor, 3.8 * fade, 0.88 * fade)
      drawRibbon(0xffffff, 1.6 * fade, 0.96 * fade)

      // Trailing themed motes (stars for star burst, spirit wisps, or ember flecks / chevrons)
      for (let m = 0; m < 4; m += 1) {
        const mt = Math.max(0.08, travel - m * 0.14)
        const omt = 1 - mt
        const mx = omt * omt * originX + 2 * omt * mt * cpx + mt * mt * target.x
        const my = omt * omt * originY + 2 * omt * mt * cpy + mt * mt * target.y
        const ms = (5.4 - m * 0.8) * fade
        if (isStarBurst) {
          g.poly([
            mx, my - ms * 1.4,
            mx + ms * 0.45, my - ms * 0.45,
            mx + ms * 1.4, my,
            mx + ms * 0.45, my + ms * 0.45,
            mx, my + ms * 1.4,
            mx - ms * 0.45, my + ms * 0.45,
            mx - ms * 1.4, my,
            mx - ms * 0.45, my - ms * 0.45,
          ])
          g.fill({ color: m % 2 === 0 ? 0xffffff : attack.primaryColor, alpha: 0.95 * fade })
        } else {
          g.circle(mx, my, ms)
          g.fill({ color: m % 2 === 0 ? attack.secondaryColor : attack.primaryColor, alpha: 0.86 * fade })
        }
      }
    }

    // Target impact burst ring
    if (impactU > 0) {
      const ia = (1 - impactU) * 0.95
      const ringR = 14 + impactU * 38
      g.circle(target.x, target.y, ringR)
      g.stroke({ color: attack.primaryColor, width: 4.4 * ia + 1, alpha: ia * 0.85 })
      g.circle(target.x, target.y, ringR * 0.62)
      g.stroke({ color: attack.secondaryColor, width: 2 * ia + 0.6, alpha: ia })
    }
  }
}

function defaultTelemetryForTemplate(template: SlotTemplate): CinemaHudTelemetry {
  return {
    waysToWin: template.mechanicFamily === 'megaways' ? 46656 : 0,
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
  onSpinComplete,
  onWinCountUp,
  onMilestoneWin,
  onOpenFeatureBuy,
  onOpenRules,
  cinemaMode = true,
  className,
  ariaLabel = 'Pixi slot cabinet',
}, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const readyRef = useRef(false)
  const queuedSpinRef = useRef<QueuedSpin | null>(null)
  const spinRef = useRef<SpinState | null>(null)
  const onCompleteRef = useRef(onSpinComplete)
  const onWinCountUpRef = useRef(onWinCountUp)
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
  const themeSpec = CABINET_THEME_STYLES[template.cabinetTheme] ?? CABINET_THEME_STYLES['vault-steel']
  const backdropUrl = withAssetVersion(`/assets/games/slots/backdrops/${template.id}.webp`)
  const mascotUrl = withAssetVersion(`/assets/games/slots/mascots/${template.id}.webp`)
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
  const lastMascotLookRef = useRef<{ x: number; y: number }>({ x: -0.22, y: 0 })
  const calloutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const celebrationAutoHideRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const pushMascotLook = useCallback((rawX: number, rawY: number, lockMs = 0) => {
    const x = Math.max(-1, Math.min(1, rawX))
    const y = Math.max(-1, Math.min(1, rawY))
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (lockMs > 0) {
      mascotLookLockUntilRef.current = now + lockMs
    } else if (now < mascotLookLockUntilRef.current) {
      return
    }
    const prev = lastMascotLookRef.current
    if (Math.abs(x - prev.x) < 0.025 && Math.abs(y - prev.y) < 0.025) return
    lastMascotLookRef.current = { x, y }
    setMascotLook({ x, y })
  }, [])

  const aimMascotAtCell = useCallback(
    (col: number, row: number, colRows: number) => {
      const denomCols = Math.max(1, template.reels - 1)
      const denomRows = Math.max(1, colRows - 1)
      const normCol = Math.max(0, Math.min(1, col / denomCols))
      const normRow = Math.max(0, Math.min(1, row / denomRows))
      // Reels sit left of the right-wing hero: leftmost reel = -0.95, rightmost = -0.22
      const lookX = -0.95 + normCol * 0.73
      const lookY = -0.62 + normRow * 1.18
      pushMascotLook(lookX, lookY, 950)
    },
    [pushMascotLook, template.reels],
  )
  const aimMascotAtCellRef = useRef(aimMascotAtCell)
  aimMascotAtCellRef.current = aimMascotAtCell

  const handleCabinetPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (reducedMotion) return
      const root = cabinetRootRef.current
      if (!root) return
      const rect = root.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      // Anchor gaze origin near the right-wing hero (86% width, 54% height)
      const heroX = rect.left + rect.width * 0.86
      const heroY = rect.top + rect.height * 0.54
      const relX = (event.clientX - heroX) / Math.max(1, rect.width * 0.62)
      const relY = (event.clientY - heroY) / Math.max(1, rect.height * 0.48)
      pushMascotLook(relX, relY)
    },
    [pushMascotLook, reducedMotion],
  )

  const handleCabinetPointerLeave = useCallback(() => {
    pushMascotLook(-0.22, 0)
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

  useEffect(() => {
    setBackdropLoaded(false)
    setBackdropFailed(false)
    setMascotFailed(false)
    setHudTelemetry(defaultTelemetryForTemplate(template))
    setCelebration(null)
    setMascotMood('idle')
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
  }, [backdropUrl, clearAttackAndCallout, template])

  useEffect(() => {
    if (isBonusMode && !prevBonusModeRef.current) {
      pushMascotMood('tease', 950)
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
  useEffect(() => { speedRef.current = spinSpeed }, [spinSpeed])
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
    const anticipationExtra = speed === 'instant' ? 0 : result.anticipationReels.length * (speed === 'turbo' ? 0.18 : 0.42)
    spinRef.current = {
      result,
      elapsed: 0,
      speed,
      stopped: Array.from({ length: template.reels }, () => speed === 'instant'),
      stopTimes: Array.from({ length: template.reels }, () => (speed === 'instant' ? 0 : -1)),
      slammed: false,
      skipPostStop: false,
      lastCycle: Array.from({ length: template.reels }, () => -1),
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
      isReplay,
    }
    playSound('slotStart')
  }, [template])

  const startSpinInternal = useCallback((requestedSpeed?: SlotSpinSpeed, options?: SpinSlotOptions) => {
    const app = appRef.current
    if (!app || spinRef.current) return
    if (!readyRef.current) {
      queuedSpinRef.current = { speed: requestedSpeed, options }
      return
    }
    // Never stack win overlays, callout stamps, or attack beams across consecutive spins
    setCelebration(null)
    clearAttackAndCallout()
    const speed = requestedSpeed ?? speedRef.current
    const result = spinSlot(template.id, stakeRef.current, options)
    launchEvaluationSpin(result, speed, false)
  }, [clearAttackAndCallout, launchEvaluationSpin, template.id])

  const playReplayInternal = useCallback((evaluation: SlotEvaluation, requestedSpeed?: SlotSpinSpeed) => {
    const app = appRef.current
    if (!app) return
    if (!readyRef.current) {
      queuedSpinRef.current = { speed: requestedSpeed, replayEvaluation: evaluation }
      return
    }
    spinRef.current = null
    setCelebration(null)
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
        playSound('slotSlam')
      }
      return
    }

    active.slammed = true
    for (let col = 0; col < active.stopped.length; col += 1) {
      if (!active.stopped[col]) {
        active.stopped[col] = true
        active.stopTimes[col] = active.elapsed
      }
    }
    active.allStoppedAt = active.elapsed
    active.postStopElapsed = 0
    active.settleTime = active.elapsed
    playSound('slotSlam')
  }, [skipOrDismissCelebration])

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
    const cabinet = new Container()
    const reelClipMask = new Graphics()
    const reelLayer = new Container()
    reelLayer.mask = reelClipMask
    const overlayLayer = new Container()
    const signatureLayer = new Container()
    const fxLayer = new Container()
    const particles = new Container()
    const attackLayer = new Graphics()
    stage.addChild(ambientLayer, cabinet, reelClipMask, reelLayer, overlayLayer, signatureLayer, fxLayer, particles, attackLayer)

    const columnViews: CellView[][] = []
    const columnContainers: Container[] = []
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
    fxLayer.addChild(winImpactRing, anticipationVignette, multiplierOrbsLayer, floatingPopupsLayer, cascadeBadgeContainer)

    const bezelGfx = new Graphics()
    const glow = new Graphics()
    const spotlight = new Graphics()
    const streaks = new Graphics()
    const ambientPool: AmbientParticle[] = []
    const burstPool: BurstParticle[] = []
    const flyingOrbs: FlyingMultiplierOrb[] = []
    const floatingPopups: FloatingWinPopup[] = []

    const atm = template.atmosphere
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
    const leftBadgeText = new Text({
      text: template.mechanicFamily === 'megaways' ? 'WAYS: 46,656' : template.mechanicShortBadge,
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
      shakeTime = 0
      shakeIntensity = 0
      shakeDirX = 0
      shakeDirY = 1
      anticipationVignette.clear()
      stage.pivot.set(0, 0)
      stage.scale.set(1, 1)
      stage.position.set(0, 0)
    }

    const drawAnticipationVignette = (elapsed: number) => {
      anticipationVignette.clear()
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 9.5)
      const edgeW = Math.max(22, Math.min(54, width * 0.055))
      const edgeH = Math.max(18, Math.min(44, height * 0.075))
      const outerAlpha = 0.14 + pulse * 0.16
      const rimAlpha = 0.42 + pulse * 0.34

      // Soft pulsing golden vignette edge glow around the stage perimeter
      anticipationVignette.rect(0, 0, width, edgeH)
      anticipationVignette.rect(0, height - edgeH, width, edgeH)
      anticipationVignette.rect(0, edgeH, edgeW, Math.max(0, height - edgeH * 2))
      anticipationVignette.rect(width - edgeW, edgeH, edgeW, Math.max(0, height - edgeH * 2))
      anticipationVignette.fill({ color: 0xffb703, alpha: outerAlpha })

      anticipationVignette.roundRect(3, 3, Math.max(8, width - 6), Math.max(8, height - 6), 14)
      anticipationVignette.stroke({ color: 0xffe57f, width: 3.5 + pulse * 2.5, alpha: rimAlpha })
      anticipationVignette.roundRect(10, 10, Math.max(8, width - 20), Math.max(8, height - 20), 12)
      anticipationVignette.stroke({ color: 0xffc83d, width: 1.8, alpha: rimAlpha * 0.55 })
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

    const getSymbolTextureKey = (symbol: (typeof template.symbols)[number]) =>
      symbol.proceduralRank ? `procedural:${template.id}:${symbol.id}` : withAssetVersion(symbol.asset)

    const getHeroBannerTexture = (): Texture | null => {
      const mascotTex = loadedTextures.get(mascotTextureUrl)
      if (mascotTex) return mascotTex
      const heroSym = template.symbols.find((s) => s.id.endsWith('-hero')) ?? template.symbols.find((s) => s.kind === 'wild')
      if (heroSym) {
        return loadedTextures.get(getSymbolTextureKey(heroSym)) ?? null
      }
      return null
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
      triggerMascotAttackUi(detection.triggered, detection.detail, Math.round(duration * 1000) + 30)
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

    const setArtwork = (cell: CellView, path: string, w: number, h: number) => {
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
          cell.art.visible = false
          cell.art.alpha = 0
          cell.label.visible = true
        })
    }

    const buildAmbientParticles = () => {
      ambientLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      ambientPool.length = 0
      const mode = template.ambientParticle

      for (let i = 0; i < AMBIENT_COUNT; i += 1) {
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
    }

    const updateAmbientParticles = (dt: number, clock: number, boosted: boolean) => {
      const mode = template.ambientParticle
      const boostMul = boosted ? 1.55 : 1.0
      for (let i = 0; i < ambientPool.length; i += 1) {
        const p = ambientPool[i]
        if (mode === 'equalizer-bars' && i < 16) {
          const wave = 0.25 + 0.75 * Math.abs(Math.sin(clock * (2.6 + p.speed) + p.phase))
          p.gfx.scale.y = (0.3 + wave * 1.15) * (boosted ? 1.25 : 1)
          p.gfx.alpha = p.baseAlpha * (0.65 + wave * 0.5)
          continue
        }

        p.x += (p.vx + Math.sin(clock * p.speed + p.phase) * 8) * dt * boostMul
        p.y += p.vy * dt * boostMul

        if (p.x < -16) p.x = width + 14
        if (p.x > width + 16) p.x = -14
        if (p.y < -16) p.y = height + 14
        if (p.y > height + 16) p.y = -14

        p.gfx.position.set(p.x, p.y)
        if (mode === 'petals' || mode === 'feathers' || mode === 'arcane-runes') {
          p.gfx.rotation = Math.sin(clock * p.speed + p.phase) * 0.9
        }
        const twinkle = 0.55 + 0.45 * Math.sin(clock * (p.speed * 1.7) + p.phase)
        p.gfx.alpha = Math.min(0.95, p.baseAlpha * twinkle * (boosted ? 1.35 : 1))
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
      cascadeBadgeContainer.position.set(frameX + frameW / 2, frameY + 26)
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
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + ((i % 3) - 1) * 0.14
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
      const isCandy = template.id === 'gummy-drops'
      const isForge = template.id === 'forge-anvil'
      const isMummy = template.id === 'mummy-cascade'
      const shardPrimary = isCandy ? 0xff66c4 : isForge ? 0xff6b35 : isMummy ? 0xffcf5a : atm.rim
      const shardSecondary = isCandy ? 0x65e7ff : isForge ? 0xfef08a : isMummy ? 0x55d79b : atm.glow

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

        // Crisp angular flying shatter shards (candy crystals / sandstone chips / embers / feathers)
        for (let i = 0; i < 8; i += 1) {
          const angle = (Math.PI * 2 * i) / 8 + deterministicUnit(col * 17 + row * 31 + i * 7) * 0.35
          const spd = 88 + (i % 4) * 38
          const shard = new Graphics()
          const sSize = 3.6 + (i % 3) * 1.4
          shard.poly([0, -sSize * 1.25, sSize * 0.85, 0, 0, sSize, -sSize * 0.85, 0])
          shard.fill({ color: i % 3 === 0 ? 0xffffff : i % 2 === 0 ? shardPrimary : shardSecondary, alpha: 0.98 })
          shard.stroke({ color: 0xffffff, width: 0.9, alpha: 0.72 })
          shard.position.set(cx, cy)
          particles.addChild(shard)
          pushBurstParticle({
            gfx: shard,
            vx: Math.cos(angle) * spd,
            vy: Math.sin(angle) * spd - 52,
            life: 0,
            maxLife: 0.38 + (i % 4) * 0.07,
            gravity: 310,
            rotSpeed: (i % 2 === 0 ? 1 : -1) * (8 + (i % 3) * 4),
          })
        }

        spawnRadialSparks(cx, cy, 8, shardPrimary, shardSecondary)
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

    /** Animated glowing Bezier payline ribbons with traveling light beads & optional single-line focus cycling. */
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
      const winsToDraw = result.wins.slice(0, 6)
      const hasFocus =
        typeof focusedWinIndex === 'number' &&
        focusedWinIndex >= 0 &&
        focusedWinIndex < winsToDraw.length &&
        winsToDraw.length > 1
      const ribbonColors = [0xffd43b, 0x65e7ff, 0xff7ad9, 0x65e0b0, 0xff922b, 0xc084fc]

      winsToDraw.forEach((win, winIdx) => {
        const isFocused = !hasFocus || winIdx === focusedWinIndex
        const alphaScale = isFocused ? 1 : 0.22
        const byCol = new Map<number, Array<{ cx: number; cy: number }>>()
        for (const [col, row] of win.cells) {
          const pt = getCellCenter(col, row, heights)
          const bucket = byCol.get(col) ?? []
          bucket.push({ cx: pt.cx, cy: pt.cy })
          byCol.set(col, bucket)
        }
        const orderedCols = Array.from(byCol.keys()).sort((a, b) => a - b)
        if (orderedCols.length >= 2) {
          const anchors = orderedCols.map((col) => {
            const pts = byCol.get(col)!
            const avgY = pts.reduce((sum, p) => sum + p.cy, 0) / pts.length
            return { cx: pts[0].cx, cy: avgY }
          })

          const ribbonColor = ribbonColors[winIdx % ribbonColors.length]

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
          strokeBezierRibbon(9 + pulse * 3, ribbonColor, 0.16 + pulse * 0.14)
          strokeBezierRibbon(4.2, ribbonColor, 0.56 + pulse * 0.25)
          strokeBezierRibbon(1.9, 0xffffff, 0.85 + pulse * 0.14)

          // Traveling light beads racing smoothly along the ribbon segments
          if (isFocused) {
            const segCount = anchors.length - 1
            for (let b = 0; b < 2; b += 1) {
              const globalT = (pulseTime * 0.92 + b * 0.5 + winIdx * 0.17) % 1
              const scaled = globalT * segCount
              const segIdx = Math.min(segCount - 1, Math.floor(scaled))
              const segT = scaled - segIdx
              const a = anchors[segIdx]
              const c = anchors[segIdx + 1]
              const bx = a.cx + (c.cx - a.cx) * segT
              const by = a.cy + (c.cy - a.cy) * segT

              winLineOverlay.circle(bx, by, 7)
              winLineOverlay.fill({ color: ribbonColor, alpha: 0.36 })
              winLineOverlay.circle(bx, by, 3.6)
              winLineOverlay.fill({ color: 0xffffff, alpha: 0.98 })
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

        winLineOverlay.roundRect(x - 2, y - 2, cellW + 4, dynH + 4, 11)
        winLineOverlay.stroke({
          color: 0xffd43b,
          width: 2.5 + pulse * 1.4,
          alpha: 0.52 + pulse * 0.44,
        })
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

    const drawScatterAnticipation = (
      activeAnticipationCols: number[],
      primaryCol: number,
      grid: string[][],
      heights: number[],
      stopped: boolean[],
      elapsed: number,
    ) => {
      anticipationOverlay.clear()
      const scatterSym = template.symbols.find((s) => s.kind === 'scatter')

      if (activeAnticipationCols.length > 0) {
        // Subtle theatrical dimming on already-stopped non-anticipation columns so spotlight beam pops
        const antSet = new Set(activeAnticipationCols)
        const ay = frameY + pad
        const colH = frameH - pad * 2
        for (let col = 0; col < template.reels; col += 1) {
          if (antSet.has(col)) continue
          const ax = frameX + pad + col * (cellW + gap)
          anticipationOverlay.roundRect(ax, ay, cellW, colH, 10)
          anticipationOverlay.fill({ color: 0x03060d, alpha: 0.28 })
        }
      }

      if (scatterSym) {
        const scatterPulse = 0.5 + 0.5 * Math.sin(elapsed * 14)
        for (let col = 0; col < template.reels; col += 1) {
          if (!stopped[col]) continue
          const activeH = Math.min(heights[col] ?? template.rows, grid[col]?.length ?? template.rows)
          for (let row = 0; row < activeH; row += 1) {
            if (grid[col]?.[row] === scatterSym.id) {
              const dynH = getColumnCellHeight(col, heights)
              const sx = frameX + pad + col * (cellW + gap)
              const sy = frameY + pad + row * (dynH + gap)
              anticipationOverlay.roundRect(sx - 2, sy - 2, cellW + 4, dynH + 4, 11)
              anticipationOverlay.stroke({
                color: 0xffce00,
                width: 3 + scatterPulse,
                alpha: 0.65 + scatterPulse * 0.34,
              })
            }
          }
        }
      }

      if (activeAnticipationCols.length === 0) return

      const ay = frameY + pad
      const colH = frameH - pad * 2
      const beatCycle = (elapsed * 2.6) % 1
      const heartbeat =
        beatCycle < 0.16
          ? Math.sin((beatCycle / 0.16) * Math.PI)
          : beatCycle > 0.24 && beatCycle < 0.42
            ? Math.sin(((beatCycle - 0.24) / 0.18) * Math.PI) * 0.8
            : 0
      const pulse = 0.45 + heartbeat * 0.55
      const boltTick = Math.floor(elapsed * 24)

      // Whole-frame heartbeat aura
      anticipationOverlay.roundRect(frameX - 4, frameY - 4, frameW + 8, frameH + 8, 16)
      anticipationOverlay.stroke({ color: 0xffce00, width: 3.4 + heartbeat * 3.4, alpha: 0.26 + heartbeat * 0.48 })

      for (const col of activeAnticipationCols) {
        const isPrimary = col === primaryCol
        const intensity = isPrimary ? 1 : 0.62
        const ax = frameX + pad + col * (cellW + gap)

        // Bright pulsing vertical spotlight beam extending through the spinning reel
        anticipationOverlay.rect(ax - 3, frameY - 26, cellW + 6, frameH + 52)
        anticipationOverlay.fill({ color: 0xffe57f, alpha: (0.09 + pulse * 0.11) * intensity })
        anticipationOverlay.rect(ax + cellW * 0.18, frameY - 20, cellW * 0.64, frameH + 40)
        anticipationOverlay.fill({ color: 0xffffff, alpha: (0.06 + pulse * 0.08) * intensity })

        anticipationOverlay.roundRect(ax - 6, ay - 6, cellW + 12, colH + 12, 16)
        anticipationOverlay.stroke({ color: 0xffb700, width: 6.5, alpha: (0.24 + pulse * 0.36) * intensity })

        anticipationOverlay.roundRect(ax - 2.5, ay - 2.5, cellW + 5, colH + 5, 13)
        anticipationOverlay.stroke({ color: 0xffe97a, width: 3, alpha: (0.76 + pulse * 0.24) * intensity })

        drawLightningBolt(anticipationOverlay, ax - 2, ay + 4, ax - 2, ay + colH - 4, boltTick + col * 13, 6.5, intensity)
        drawLightningBolt(anticipationOverlay, ax + cellW + 2, ay + 4, ax + cellW + 2, ay + colH - 4, boltTick + col * 29 + 7, 6.5, intensity)

        if (isPrimary) {
          const sweepY = ay + ((elapsed * 340) % Math.max(12, colH - 18))
          anticipationOverlay.roundRect(ax + 2, sweepY, cellW - 4, 16, 8)
          anticipationOverlay.fill({ color: 0xffe57f, alpha: 0.28 + pulse * 0.2 })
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
      const heroTex = getHeroBannerTexture()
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
          // ALL NON-DUEL EXPANDING WILDS (Miko Spirit, Ghostblade Strike, Blue Samurai, Dust Rail,
          // Storm Banner, Book Expand, etc.): Clean, single full-height framed Hero Wild Banner
          // with theme-accented luminous aura, subtle foil shimmer & unobstructed centered hero art
          const heroBackdrop = new Graphics()
          // Rich vertical sanctuary/spotlight glow behind hero artwork
          heroBackdrop.roundRect(colX + 4, curY + 4, cellW - 8, curH - 8, 9)
          heroBackdrop.fill({ color: atm.surface, alpha: 0.52 })
          heroBackdrop.roundRect(colX + cellW * 0.14, curY + 8, cellW * 0.72, curH - 16, 10)
          heroBackdrop.fill({ color: rimPrimary, alpha: 0.17 + pulse * 0.08 })
          heroBackdrop.roundRect(colX + cellW * 0.28, curY + 22, cellW * 0.44, curH - 48, 8)
          heroBackdrop.fill({ color: atm.highlight, alpha: 0.10 + pulse * 0.06 })
          heroBackdrop.mask = clipMask
          banner.addChild(heroBackdrop)

          // Single centered full-height hero artwork (zero diagonal clash cut, natural colors)
          const artTex = isBookCol ? (bookTex ?? heroTex) : heroTex
          if (artTex) {
            const sp = new Sprite(artTex)
            const isPortraitHero = !isBookCol && artTex.height > artTex.width * 1.12
            const heroBreath = reducedMotionRef.current ? 0 : Math.sin(colPhase * 0.85)
            const fitScale = isPortraitHero
              ? Math.min((cellW * 1.56) / Math.max(1, artTex.width), (curH * 0.84) / Math.max(1, artTex.height))
              : Math.min((cellW * 0.90) / Math.max(1, artTex.width), (curH * 0.66) / Math.max(1, artTex.height))
            sp.anchor.set(0.5, isPortraitHero ? 0.46 : 0.5)
            sp.scale.set(fitScale * (1 + heroBreath * 0.022))
            sp.position.set(
              colX + cellW / 2,
              curY + curH * 0.47 + heroBreath * 1.8,
            )
            sp.mask = clipMask
            banner.addChild(sp)
          }

          // Subtle luxury foil shimmer & gentle theme ambient motes (never cutting across the portrait face)
          const sheenGfx = new Graphics()
          const shimmerProgress = (breathTime * 0.42 + col * 0.27) % 1
          const sheenY = curY - 40 + shimmerProgress * (curH + 80)
          sheenGfx.poly([
            colX - 4, sheenY + 14,
            colX + cellW + 4, sheenY - 14,
            colX + cellW + 4, sheenY + 10,
            colX - 4, sheenY + 38,
          ])
          sheenGfx.fill({ color: 0xffffff, alpha: 0.08 + pulse * 0.04 })

          // Gentle floating outer-margin sparkles matching theme atmosphere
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
      ].join('|')

      const rebuildCards = nextKey !== lastSignatureKey
      if (rebuildCards) {
        lastSignatureKey = nextKey
        signatureCards.removeChildren().forEach((c) => c.destroy({ children: true }))
        renderTopTrackerBar(result?.topTrackerRow, Boolean(allStopped && result?.mysteryRevealedSymbolId))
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
          badge.position.set(frameX + frameW / 2, frameY + 26)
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
          st.position.set(frameX + frameW / 2, frameY + 24)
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
        const colCells = columnViews[columnIndex]
        if (!colCells) continue
        const activeRows = Math.min(heights[columnIndex] ?? template.rows, colCells.length)
        const dynamicCellH = getColumnCellHeight(columnIndex, heights)
        const column = grid[columnIndex] ?? []
        const squish = columnSquish?.[columnIndex] ?? 0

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
            cell.container.scale.set(1 + dropBounce * 0.14, 1 - dropBounce * 0.12)
          } else if (isJellySlot && Math.abs(squish) > 0.002) {
            cell.container.scale.set(1 + squish * 0.11, 1 - squish * 0.09)
          } else {
            cell.container.scale.set(1, 1)
          }
          cell.container.alpha = isPulseCell ? (cascadeVis?.pulseAlpha ?? 1) : 1

          const symbolId = column[rowIndex]
          const symbol = template.symbols.find((item) => item.id === symbolId) ?? template.symbols[rowIndex % template.symbols.length]
          cell.symbolKind = symbol.kind
          cell.isLiving = isLivingSymbol(symbol)
          cell.isImpact = isImpactSymbol(symbol)
          const highlight = !isSpinning && stopped.every(Boolean) && showSettledWinPulse && winSet.has(cellKey)
          const isExpandedCol = expandedSet.has(columnIndex)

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
          )
          cell.art.position.set(cellW / 2, dynamicCellH / 2)
          cell.label.position.set(cellW / 2, dynamicCellH / 2)
          setArtwork(cell, getSymbolTextureKey(symbol), cellW, dynamicCellH)

          const collectedItem = collectorMap.get(cellKey)
          if (collectedItem !== undefined) {
            drawStickyCoinMedallion(cell, collectedItem.value, cellW, dynamicCellH, coinLockProgress, collectedItem.modifier)
          } else {
            cell.coinContainer.visible = false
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
    ) => {
      cellFxOverlay.clear()
      const disableMotion = isInstant || reducedMotionRef.current

      winChoreoKeySet.clear()
      if (!disableMotion && showWinChoreo && winCells && winCells.length > 0) {
        for (let i = 0; i < winCells.length; i += 1) {
          winChoreoKeySet.add(`${winCells[i][0]}:${winCells[i][1]}`)
        }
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

          // 2. Crisp Landing Slam Squash-and-Stretch (scaleX: 1.13, scaleY: 0.89 -> 1.0) + landing flash ring
          if (cell.landedAt >= 0 && cell.isImpact) {
            const age = idleClock - cell.landedAt
            if (age >= 0 && age < 0.30) {
              const u = age / 0.30
              const env = Math.pow(1 - u, 1.8) * Math.cos(u * Math.PI * 1.35)
              sxMul *= 1 + 0.13 * env
              syMul *= 1 - 0.11 * env

              const ringAlpha = (1 - u) * 0.88
              const ringColor = cell.symbolKind === 'bonus' ? atm.rim : 0xffd43b
              const ringR = Math.min(cellW, dynH) * (0.28 + u * 0.34)
              cellFxOverlay.circle(cx, cy, ringR)
              cellFxOverlay.stroke({ color: ringColor, width: 3.4 * (1 - u) + 0.7, alpha: ringAlpha })
              cellFxOverlay.circle(cx, cy, ringR * 0.78)
              cellFxOverlay.stroke({ color: 0xfffbeb, width: 1.4, alpha: ringAlpha * 0.85 })
            } else {
              cell.landedAt = -1
            }
          }

          // 3. Animated Winning Cell Choreography during Beat 3 & settled win state
          if (winChoreoKeySet.size > 0 && winChoreoKeySet.has(`${col}:${row}`)) {
            const winBeat = 0.5 + 0.5 * Math.sin(idleClock * 8.2 + col * 0.7 + row * 0.9)
            const popScale = 1.055 + 0.065 * winBeat
            sxMul *= popScale
            syMul *= popScale
            rot += Math.sin(idleClock * 10.5 + col * 1.1 + row * 1.5) * 0.048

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
      streaks.clear()
      winImpactPulse = 0
      settledCascadeBadgeFade = 0
      cascadeBadgeContainer.visible = false
      winCounter.scale.set(1)
      resetCameraStage()

      const reelTop = frameY + pad
      for (let col = 0; col < columnContainers.length; col += 1) {
        const colContainer = columnContainers[col]
        if (!colContainer) continue
        colContainer.scale.set(1, 1)
        colContainer.position.set(frameX + pad + col * (cellW + gap), reelTop)
        colContainer.alpha = 1
      }
      for (let col = 0; col < columnViews.length; col += 1) {
        const colCells = columnViews[col]
        if (!colCells) continue
        for (let row = 0; row < colCells.length; row += 1) {
          const cell = colCells[row]
          cell.landedAt = -1
          cell.container.scale.set(1, 1)
          cell.container.alpha = 1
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
      const topReserve = (isWidescreenCinema ? 62 : isMobilePortrait ? 64 : 52) + topTrackerSpace
      // On narrow mobile portraits, reserve bottom corner space so the compact Live2D cameo (w-24 h-28) NEVER obscures any reel cell
      const bottomReserve = isMobilePortrait ? 116 : 34
      const availW = isWidescreenCinema
        ? Math.round(width * 0.58)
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
      frameX = Math.round((width - frameW) / 2)
      frameY = isMobilePortrait
        ? Math.round(topReserve + Math.max(0, (availH - frameH) * 0.25))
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

      reelLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      columnViews.length = 0
      columnContainers.length = 0

      const maxRowSlots = Math.max(template.rows, template.maxRows ?? template.rows)
      for (let column = 0; column < template.reels; column += 1) {
        const columnContainer = new Container()
        columnContainer.position.set(frameX + pad + column * (cellW + gap), frameY + pad)
        reelLayer.addChild(columnContainer)
        columnContainers.push(columnContainer)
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
      const maxRes = isCoarseOrMobileDevice() ? 1.5 : 2
      await app.init({
        antialias: true,
        backgroundAlpha: 0,
        preference: 'webgl',
        resolution: Math.min(maxRes, Math.max(1, globalThis.devicePixelRatio || 1)),
        autoDensity: true,
      })
      if (cancelled || !host) {
        app.destroy(true, { children: true, texture: false, context: true })
        return
      }

      for (const sym of template.symbols) {
        if (sym.proceduralRank) {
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
          ...template.symbols.filter((sym) => !sym.proceduralRank).map((sym) => withAssetVersion(sym.asset)),
          mascotTextureUrl,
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
            playSound('win')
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

        // Redraw architectural bezel periodically for Vegas marquee bulbs & bonus pulse aura
        if (bezelAnimTick >= 0.14 && (spec.cornerStyle === 'marquee' || liveBonus || spec.cornerStyle === 'torii' || spec.cornerStyle === 'cyber')) {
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

          // Tactile 65ms micro hit-stop freeze on big hits, duel slams, katana slashes & Zeus orb impacts
          if (hitStopRemaining > 0 && !active?.skipPostStop) {
            hitStopRemaining = Math.max(0, hitStopRemaining - dt)
            return
          }
        }

        updateAmbientParticles(dt, idleClock, Boolean(active || showSettledWinPulse || liveBonus))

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

        // Update dedicated zero-GC-churn Mascot-to-Reel Attack FX layer
        const liveAttack = attackStateRef.current
        if (liveAttack) {
          liveAttack.age += dt
          if (liveAttack.age >= liveAttack.duration) {
            attackStateRef.current = null
            attackLayer.clear()
            attackLayerDirty = false
          } else {
            drawMascotAttackFx(attackLayer, liveAttack, width, height, idleClock)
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
          animateLivingCells(
            currentReelHeights,
            null,
            settledWinCells,
            Boolean(showSettledWinPulse && lastSettledEval && lastSettledEval.totalPayout > 0),
            false,
          )

          if (showSettledWinPulse && lastSettledEval) {
            if (lastSettledEval.totalPayout > 0) {
              drawWinLinePulses(lastSettledEval, currentReelHeights, idleClock, settledWinCells)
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

        active.elapsed += dt
        const duration = speedDurations[active.speed]
        const reelTop = frameY + pad
        const heights = getColumnHeights(active.result)
        const anticipationSet = new Set(active.result.anticipationReels)
        const scatterSym = template.symbols.find((s) => s.kind === 'scatter')
        let allStopped = true
        let primaryAnticipationCol = -1
        const activeAnticipationCols: number[] = []
        const columnSquish = Array.from({ length: template.reels }, () => 0)

        winLineOverlay.clear()

        for (let column = 0; column < template.reels; column += 1) {
          const extraWait =
            active.speed === 'instant'
              ? 0
              : active.result.anticipationReels.filter((c) => c <= column).length * (active.speed === 'turbo' ? 0.16 : 0.38)
          const scheduledStopAt = active.speed === 'instant' ? 0 : duration * (0.54 + column * 0.095) + extraWait
          const wasStopped = active.stopped[column]
          if (!wasStopped && active.elapsed >= scheduledStopAt) {
            active.stopped[column] = true
            active.stopTimes[column] = active.elapsed
          }
          if (!wasStopped && active.stopped[column] && active.speed !== 'instant') {
            spawnColumnStopPuff(column)
            // Arm Landing Slam Squash-and-Stretch + golden/theme landing flash ring on Wild/Scatter/Bonus/Multiplier cells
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
              const hasScatter = Boolean(
                scatterSym && active.result.grid[column]?.slice(0, activeH).includes(scatterSym.id),
              )
              if (hasScatter && !active.scatterSoundCols.has(column)) {
                active.scatterSoundCols.add(column)
                active.scatterSoundCount += 1
                const scatterScaleRate = [1.0, 1.25, 1.5, 2.0][Math.min(3, active.scatterSoundCount - 1)]
                playSound('slotScatter', {
                  step: active.scatterSoundCount - 1,
                  rate: scatterScaleRate,
                  pan: ((column / Math.max(1, template.reels - 1)) - 0.5) * 0.45,
                })
                const scatterRow = scatterSym
                  ? active.result.grid[column]?.slice(0, activeH).indexOf(scatterSym.id) ?? 0
                  : 0
                aimMascotAtCellRef.current(column, Math.max(0, scatterRow), activeH)
              } else {
                playSound('slotStop', { pan: ((column / Math.max(1, template.reels - 1)) - 0.5) * 0.45 })
              }
            }
          }

          const stopAt = active.stopTimes[column] >= 0 ? active.stopTimes[column] : scheduledStopAt
          const columnContainer = columnContainers[column]
          if (columnContainer) {
            const settleDur = active.slammed ? 0.20 : isStepperSlot ? 0.22 : 0.28
            const settle = active.stopped[column] ? Math.min(1, Math.max(0, (active.elapsed - stopAt) / settleDur)) : 0
            if (active.stopped[column]) {
              // Per-column easeOutBack bouncy spring stop!
              const backCurve = easeOutBack(settle, isStepperSlot ? 2.4 : isJellySlot ? 2.2 : 1.75)
              const springOffset = (1 - backCurve) * (active.slammed ? 20 : isStepperSlot ? 24 : 18)
              columnContainer.position.y = reelTop + springOffset
              const squishAmt = Math.sin(settle * Math.PI) * (1 - settle)
              columnSquish[column] = squishAmt
              columnContainer.scale.y = 1 + squishAmt * (isStepperSlot ? 0.05 : 0.065)
            } else {
              columnContainer.scale.y = 1
              columnContainer.position.y = reelTop + Math.sin(active.elapsed * 32 + column) * 3.2
            }
          }

          if (!active.stopped[column]) {
            allStopped = false
            if (anticipationSet.has(column)) {
              const prevStopped = column === 0 || active.stopped[column - 1]
              if (prevStopped && primaryAnticipationCol < 0) {
                primaryAnticipationCol = column
                if (!active.anticipationPlayedCols.has(column) && active.speed !== 'instant') {
                  active.anticipationPlayedCols.add(column)
                  playSound('slotAnticipation')
                }
                if (!active.anticipationMoodSent && active.speed !== 'instant') {
                  active.anticipationMoodSent = true
                  pushMascotMood('tease')
                }
              }
              if (primaryAnticipationCol >= 0) {
                activeAnticipationCols.push(column)
              }
            }

            const cycle = Math.floor(active.elapsed * (anticipationSet.has(column) ? 28 : 22) + column * 3)
            if (cycle !== active.lastCycle[column]) {
              active.lastCycle[column] = cycle
              const activeRows = heights[column] ?? template.rows
              const dynH = getColumnCellHeight(column, heights)
              const colCells = columnViews[column] ?? []
              for (let row = 0; row < colCells.length; row += 1) {
                const cell = colCells[row]
                if (row >= activeRows) {
                  cell.container.visible = false
                  continue
                }
                cell.container.visible = true
                cell.container.pivot.set(cellW / 2, dynH / 2)
                cell.container.position.set(cellW / 2, row * (dynH + gap) + dynH / 2)
                cell.container.scale.set(1)
                cell.container.alpha = 1
                const symbol = template.symbols[(cycle + row + column) % template.symbols.length]
                cell.symbolKind = symbol.kind
                cell.isLiving = isLivingSymbol(symbol)
                cell.isImpact = isImpactSymbol(symbol)
                cell.landedAt = -1
                cell.label.text = symbol.label
                cell.coinContainer.visible = false
                drawCell(cell, symbolColor(cycle + row), false, cellW, dynH, atm.rim)
                setArtwork(cell, getSymbolTextureKey(symbol), cellW, dynH)
              }
            }
          }
        }

        if (allStopped) {
          if (active.allStoppedAt === null) {
            active.allStoppedAt = active.elapsed
          }
          active.postStopElapsed += dt
          anticipationOverlay.clear()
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
          )
          if (activeAnticipationCols.length > 0 && !reducedMotionRef.current) {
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
        const turboScale = active.speed === 'turbo' ? 0.65 : 1.0
        const phaseADur = 0.24 * turboScale
        const phaseBDur = 0.28 * turboScale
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

          // BEAT 3: Trigger win line fanfare, big-hit 65ms hit-stop, de-duplicated popups, and coin fountain!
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
            for (const [key, maxDropPx] of rawDrops.entries()) {
              const parts = key.split(':')
              const colIdx = Number(parts[0]) || 0
              const rowIdx = Number(parts[1]) || 0
              const colRows = heights[colIdx] ?? template.rows
              // Staggered column + bottom-to-top row gravity drop-bounce
              const cellDelay = (colIdx * 0.015 + Math.max(0, colRows - 1 - rowIdx) * 0.011) * turboScale
              const u = Math.max(0, Math.min(1, (localT - cellDelay) / Math.max(0.05, phaseBDur - cellDelay)))
              let dropRem = 0
              if (u < 0.76) {
                const fallU = u / 0.76
                dropRem = maxDropPx * (1 - fallU * fallU)
              } else {
                const bounceU = (u - 0.76) / 0.24
                const bounceArc = Math.sin(bounceU * Math.PI)
                dropRem = Math.min(14, maxDropPx * 0.14) * bounceArc
                dropBounceScale.set(key, bounceArc * (1 - bounceU * 0.5))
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
            )
            animateLivingCells(heights, active.stopped, undefined, false, false)
            winLineOverlay.clear()
          } else {
            const phaseU = Math.min(1, localT / Math.max(0.01, phaseADur))
            const isFinalStep = activeStepIdx === totalCascades - 1
            const pulseSet = new Set(step.winningCells.map(([c, r]) => `${c}:${r}`))

            if (phaseU >= 0.72 && !active.cascadeBurstPlayed.has(activeStepIdx)) {
              active.cascadeBurstPlayed.add(activeStepIdx)
              spawnCascadeShatterBurst(step.winningCells, heights)
              if (step.stepPayout > 0 && step.winningCells.length > 0) {
                const mid = step.winningCells[Math.floor(step.winningCells.length / 2)]
                const pt = getCellCenter(mid[0], mid[1], heights)
                spawnFloatingWinPopup(pt.cx, pt.cy, step.stepPayout, pt.dynH * 0.46)
              }
              playSound('slotCascade', { step: activeStepIdx })
              if (activeStepIdx >= 2) triggerShake(3.2, 0.16)
            }

            let pulseScale = 1
            let pulseAlpha = 1
            if (phaseU < 0.72) {
              const rise = phaseU / 0.72
              pulseScale = 1 + 0.16 * Math.sin(rise * (Math.PI / 2))
            } else if (!isFinalStep) {
              const shatterU = (phaseU - 0.72) / 0.28
              pulseScale = 1.16 * (1 - shatterU * 0.85)
              pulseAlpha = Math.max(0, 1 - shatterU)
            } else {
              const settleU = (phaseU - 0.72) / 0.28
              pulseScale = 1.16 - 0.16 * settleU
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
            )
            animateLivingCells(heights, active.stopped, step.winningCells, true, false)
            drawWinLinePulses(active.result, heights, active.elapsed, step.winningCells)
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
          )
          const inBeat3Win = allStopped && active.result.totalPayout > 0 && active.postStopElapsed >= beat3Start
          animateLivingCells(
            heights,
            active.stopped,
            finalWinningCells ?? active.result.winningCells,
            inBeat3Win,
            false,
          )
          if (inBeat3Win) {
            drawWinLinePulses(active.result, heights, active.elapsed, finalWinningCells, focusedWinIdx)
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
        if (!allStopped) {
          for (let stripe = 0; stripe < 8; stripe += 1) {
            const y = frameY + pad + ((active.elapsed * 260 + stripe * 32) % Math.max(1, frameH - pad * 2))
            streaks.rect(frameX + pad, y, frameW - pad * 2, 2)
            streaks.fill({ color: atm.glow, alpha: 0.05 + stripe * 0.008 })
          }
        }

        const readyToFinish =
          allStopped &&
          (active.speed === 'instant' ||
            active.skipPostStop ||
            (active.postStopElapsed >= totalPostStopDur && flyingOrbs.length === 0))

        if (readyToFinish) {
          columnContainers.forEach((col) => {
            col.scale.y = 1
            col.position.y = reelTop
          })
          anticipationOverlay.clear()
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
            playSound('win')
            if (active.speed !== 'instant' && !wasSkipped && finishedRatio >= 15) {
              triggerWinCelebration(finishedResult.totalPayout, finishedResult.stake, finishedRoundKey, active.isReplay)
            } else if (isScatterNearMiss) {
              pushMascotMood('near-miss', 1100)
            } else if (finishedRatio >= 5 || finishedResult.bonusTriggered || finishedResult.freeSpinsAwarded > 0) {
              pushMascotMood('celebrate', 1650)
            } else if (active.anticipationMoodSent) {
              pushMascotMood('idle')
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
      const preservingSameTemplate = preservedTemplateIdRef.current === template.id && Boolean(preservedGridRef.current)
      if (!preservingSameTemplate) {
        queuedSpinRef.current = null
      }
      const internal = app as Application & {
        __slotObserver?: ResizeObserver
        __slotVisibilityObserver?: IntersectionObserver
        __slotVisibilityHandler?: () => void
        __slotTicker?: (ticker: { deltaTime: number }) => void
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
      proceduralTextures.forEach((tex) => {
        try { tex.destroy(true) } catch { /* ignore */ }
      })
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
  const accentHex = template.atmosphere.accentHex
  const mascotSecondaryHex = hexColor(template.atmosphere.highlight)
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
  const mascotBubbleText =
    mascotHypeCallout ??
    (mascotRigState === 'celebrate'
      ? getMascotCelebrateCallout(template.signatureMechanic)
      : mascotRigState === 'near-miss'
        ? 'SO CLOSE!'
        : null)

  const renderLeftWingMechanicTower = () => {
    const sig = template.signatureMechanic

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
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-amber-200">
            <span>HOLD & WIN</span>
            <span>{liveHwRespins}/3</span>
          </div>
          <div className="flex items-center justify-center gap-2 py-0.5">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="h-3.5 w-3.5 rounded-full border transition-all"
                style={{
                  borderColor: '#fff3bf',
                  background: i < liveHwRespins ? '#f5c84b' : 'rgba(30,41,59,0.75)',
                  boxShadow: i < liveHwRespins ? '0 0 10px rgba(245,200,75,0.85)' : 'none',
                }}
              />
            ))}
          </div>
          <div className="rounded-lg border border-amber-400/25 bg-slate-950/65 px-2 py-1 text-center">
            <div className="text-[9px] font-bold uppercase text-slate-400">
              Coins {liveHwLocked}/{maxCells}
            </div>
            <div className="text-xs font-black text-amber-300">{formatGc(liveHwTotal)}</div>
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
      return (
        <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-black uppercase tracking-wider text-amber-200">ACTIVE WAYS</div>
          <div
            className="rounded-lg border bg-slate-950/75 px-2 py-1.5 font-black text-amber-300"
            style={{ borderColor: `${accentHex}66` }}
          >
            <div className="text-base leading-tight">{Math.max(64, hudTelemetry.waysToWin).toLocaleString()}</div>
            <div className="text-[9px] font-bold uppercase text-slate-400">Up to 117,649</div>
          </div>
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-300">
            <span>Cascade</span>
            <span className="font-black text-white">{Math.max(1, hudTelemetry.cascadeMult)}×</span>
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
      return (
        <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-black uppercase tracking-wider text-pink-200">LANTERNS</div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded-lg border border-pink-400/25 bg-slate-950/65 px-1.5 py-1">
              <div className="text-[9px] text-slate-400">Active</div>
              <div className="text-sm font-black text-white">{liveLanternCount}</div>
            </div>
            <div className="rounded-lg border border-pink-400/25 bg-slate-950/65 px-1.5 py-1">
              <div className="text-[9px] text-slate-400">Peak</div>
              <div className="text-sm font-black text-pink-300">{liveLanternPeak}×</div>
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
      onPointerMove={handleCabinetPointerMove}
      onPointerLeave={handleCabinetPointerLeave}
      className={[
        'relative w-full overflow-hidden select-none',
        cinemaMode ? 'min-h-[420px] sm:aspect-[16/9] sm:min-h-[480px] lg:min-h-[560px]' : 'min-h-[380px]',
        className ?? '',
      ].join(' ')}
      style={{
        background: themeSpec.backdropGradient,
        boxShadow: isBonusMode ? `inset 0 0 64px ${accentHex}55` : undefined,
      }}
    >
      {/* Inline scoped keyframes for hero mascot idle breathing & bonus radiance */}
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
          0% { transform: scale(1.42) translateY(-10px) rotate(-2deg); opacity: 0; }
          16% { transform: scale(0.96) translateY(0px) rotate(-1deg); opacity: 1; }
          26% { transform: scale(1.03) translateY(0px) rotate(-1deg); opacity: 1; }
          78% { transform: scale(1) translateY(0px) rotate(-1deg); opacity: 1; }
          100% { transform: scale(0.92) translateY(-14px) rotate(-1deg); opacity: 0; }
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

      {/* Live Glowing Bonus Marquee Pill + Optional Free Spins Level-Up Progress Bar */}
      {isBonusMode && (
        <div className="pointer-events-none absolute inset-x-0 top-1.5 z-20 flex flex-col items-center gap-1 px-2">
          <div
            className="flex items-center gap-2 rounded-full border px-4 py-1 text-[11px] font-black uppercase tracking-[0.16em] text-amber-100 shadow-2xl backdrop-blur-md"
            style={{
              borderColor: accentHex,
              background: 'rgba(10, 12, 22, 0.86)',
              boxShadow: `0 0 24px ${accentHex}88`,
            }}
          >
            <Sparkles className="h-3.5 w-3.5" style={{ color: accentHex }} />
            <span>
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
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          zIndex: 10,
          opacity: texturesReady ? 1 : 0,
          transition: 'opacity 180ms ease-out',
        }}
      />

      {/* MOBILE COMPACT SLIM TOP PILL (< 768px): Feature Buy + Active Twist (replaces bulky desktop left wing) */}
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
        </div>
      )}

      {/* MOBILE COMPACT LIVE2D HERO CORNER CAMEO (< 768px): single active mascot mount when !isDesktopViewport */}
      {cinemaMode && !isDesktopViewport && !mascotFailed && (
        <div
          data-mobile-mascot-cameo="true"
          data-mascot-state={mascotRigState}
          className="pointer-events-none absolute bottom-1 right-1 z-[15] flex h-28 w-24 items-end justify-center md:hidden"
        >
          <div
            aria-hidden="true"
            className="absolute bottom-1 h-20 w-20 rounded-full blur-xl"
            style={{
              background:
                mascotRigState === 'celebrate'
                  ? 'radial-gradient(circle, rgba(255,212,59,0.68) 0%, transparent 72%)'
                  : `radial-gradient(circle, ${accentHex}55 0%, transparent 72%)`,
            }}
          />
          <button
            type="button"
            aria-label="Hype Hero Mascot"
            title="Tap hero for hype!"
            onClick={handleMascotHypeTap}
            className="pointer-events-auto relative z-10 h-full w-full cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-none"
          >
            <PixiLive2DMascot
              src={mascotUrl}
              alt={`${template.title} hero mascot`}
              mood={mascotRigState}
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
          </button>
        </div>
      )}

      {/* LEFT WING (~19% stage width on widescreen): Feature Buy Crest + Live Signature Mechanic HUD Tower */}
      {cinemaMode && (
        <div className="pointer-events-none absolute inset-y-0 left-0 z-20 hidden w-[19.5%] max-w-[210px] min-w-[144px] flex-col justify-between p-3 md:flex">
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
                Virtual Practice GC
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

          {/* Middle/Bottom: Compact Live Signature Mechanic HUD Tower */}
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

          {/* Subtle bottom-left practice-credit & max-win chip */}
          <div className="rounded-xl border border-white/10 bg-slate-950/70 px-2.5 py-1.5 text-center backdrop-blur-sm">
            <div className="text-[9px] font-black uppercase tracking-wider text-slate-300">
              MAX WIN · <span style={{ color: accentHex }}>{template.maxWin}</span>
            </div>
            <div className="text-[8.5px] font-semibold text-slate-300 tabular-nums">
              <span style={{ color: oddsCfg.accentHex }}>
                {liveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel.toUpperCase()}
              </span>{' '}
              · Practice GC
            </div>
          </div>
        </div>
      )}

      {/* RIGHT WING (~21% stage width on widescreen): single active mascot mount when isDesktopViewport */}
      {cinemaMode && isDesktopViewport && !mascotFailed && (
        <div
          data-mascot-state={mascotRigState}
          className="pointer-events-none absolute inset-y-0 right-0 z-[15] hidden w-[21%] max-w-[240px] min-w-[140px] items-end justify-center pb-2 pr-2 md:flex"
        >
          {/* Theme-tinted Ambient / Charging / Celebratory Halo Ring behind Mascot */}
          <div
            aria-hidden="true"
            className="absolute bottom-8 h-48 w-44 rounded-full blur-2xl transition-all duration-200"
            style={{
              background:
                mascotRigState === 'attack'
                  ? `radial-gradient(circle, rgba(255,255,255,0.48) 0%, ${accentHex}bb 44%, transparent 74%)`
                  : mascotRigState === 'tease'
                    ? `radial-gradient(circle, rgba(255,212,59,0.75) 0%, ${accentHex}66 52%, transparent 76%)`
                    : mascotRigState === 'celebrate'
                      ? `radial-gradient(circle, rgba(255,212,59,0.72) 0%, ${accentHex}66 52%, transparent 76%)`
                      : mascotRigState === 'near-miss'
                        ? 'radial-gradient(circle, rgba(248,113,113,0.45) 0%, rgba(148,163,184,0.22) 55%, transparent 76%)'
                        : `radial-gradient(circle, ${accentHex}44 0%, transparent 72%)`,
              opacity: mascotRigState === 'idle' ? (isBonusMode ? 0.8 : 0.62) : 0.98,
              transform:
                mascotRigState === 'attack'
                  ? 'scale(1.36) translateX(-12px)'
                  : mascotRigState === 'tease' || mascotRigState === 'celebrate'
                    ? 'scale(1.24)'
                    : 'scale(1)',
            }}
          />

          {/* Theme-tinted Crisp Ambient Halo Ring */}
          <div
            aria-hidden="true"
            className="absolute bottom-14 h-36 w-36 rounded-full border transition-all duration-200"
            style={{
              borderColor:
                mascotRigState === 'tease'
                  ? 'rgba(255, 212, 59, 0.85)'
                  : mascotRigState === 'celebrate'
                    ? '#ffd43b'
                    : mascotRigState === 'near-miss'
                      ? 'rgba(248, 113, 113, 0.55)'
                      : `${accentHex}55`,
              boxShadow:
                mascotRigState === 'tease'
                  ? `0 0 28px rgba(255, 212, 59, 0.72), inset 0 0 18px ${accentHex}66`
                  : mascotRigState === 'celebrate'
                    ? `0 0 30px rgba(255, 212, 59, 0.68), inset 0 0 18px ${accentHex}55`
                    : `0 0 16px ${accentHex}30`,
              opacity: mascotRigState === 'tease' || mascotRigState === 'celebrate' ? 0.95 : 0.42,
              transform: mascotRigState === 'tease' ? 'scale(1.14)' : mascotRigState === 'celebrate' ? 'scale(1.18)' : 'scale(1)',
            }}
          />

          {/* Deterministic Floating Sparks behind Mascot (ZERO Math.random()) */}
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
                  background: mascotRigState === 'celebrate' || mascotRigState === 'tease' ? '#ffd43b' : accentHex,
                  boxShadow: `0 0 10px ${mascotRigState === 'celebrate' ? '#ffd43b' : accentHex}`,
                  animation: `gampo-spark-rise ${spark.durationSec}s ease-out ${spark.delaySec}s infinite`,
                }}
              />
            ))}
          </div>

          {/* Celebratory radial flash burst on attack / celebrate */}
          {(mascotRigState === 'attack' || mascotRigState === 'celebrate') && (
            <div
              aria-hidden="true"
              className="absolute bottom-20 h-32 w-32 animate-ping rounded-full opacity-35"
              style={{ background: mascotRigState === 'celebrate' ? '#ffd43b' : accentHex }}
            />
          )}

          {/* Golden Floor Spotlight Ellipse during Celebrate (or subtle contact shadow otherwise) */}
          {mascotRigState === 'celebrate' ? (
            <div
              aria-hidden="true"
              className="absolute bottom-0.5 h-6 w-[84%] rounded-full blur-[3px]"
              style={{
                background: 'radial-gradient(ellipse at center, rgba(255, 226, 102, 0.92) 0%, rgba(245, 159, 0, 0.45) 55%, transparent 78%)',
                boxShadow: '0 0 24px rgba(255, 212, 59, 0.72)',
              }}
            />
          ) : (
            <div
              aria-hidden="true"
              className="absolute bottom-1 h-4 w-3/4 rounded-full bg-black/60 blur-md"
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
            className="pointer-events-auto relative z-10 flex h-[88%] w-full cursor-pointer items-end justify-center rounded-2xl border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
          >
            <PixiLive2DMascot
              src={mascotUrl}
              alt={`${template.title} hero mascot`}
              mood={mascotRigState}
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
          </button>
        </div>
      )}

      {/* PUNCHY NON-BLOCKING ARCADE MECHANIC CALLOUT STAMP (~950ms, auto-clears, never stacks, sits cleanly below Logo Plaque) */}
      {calloutStamp && !celebration && (
        <div
          key={calloutStamp.id}
          aria-live="polite"
          className="pointer-events-none absolute inset-x-0 top-[7%] z-[22] flex justify-center px-4"
        >
          <div
            className="relative flex flex-col items-center rounded-2xl border-2 px-5 py-2 text-center shadow-2xl backdrop-blur-sm"
            style={{
              borderColor: calloutStamp.primaryHex,
              background: `linear-gradient(150deg, rgba(6, 10, 20, 0.92) 0%, rgba(15, 23, 42, 0.88) 55%, ${calloutStamp.primaryHex}30 100%)`,
              boxShadow: `0 0 34px ${calloutStamp.primaryHex}88, 0 10px 26px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.35)`,
              animation: 'gampoCalloutStamp 950ms cubic-bezier(0.22, 1.35, 0.36, 1) forwards',
            }}
          >
            <span
              className="bg-clip-text text-xl font-black italic tracking-[0.08em] text-transparent sm:text-2xl"
              style={{
                backgroundImage: `linear-gradient(180deg, #ffffff 0%, ${calloutStamp.secondaryHex} 45%, ${calloutStamp.primaryHex} 100%)`,
                filter: `drop-shadow(0 2px 10px ${calloutStamp.primaryHex}bb)`,
              }}
            >
              {calloutStamp.label}
            </span>
            {calloutStamp.detail && (
              <span
                className="mt-0.5 rounded-full border px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.18em] text-white"
                style={{
                  borderColor: `${calloutStamp.secondaryHex}88`,
                  background: 'rgba(5, 8, 16, 0.72)',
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
            <svg
              aria-hidden="true"
              viewBox="0 0 600 320"
              className="pointer-events-none absolute inset-0 h-full w-full opacity-70"
            >
              <path
                d="M78 12 L52 108 L86 108 L44 238"
                fill="none"
                stroke="#38bdf8"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M522 14 L548 112 L514 112 L556 242"
                fill="none"
                stroke="#fbcd5b"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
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
