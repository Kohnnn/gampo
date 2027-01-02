import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  Award,
  Bookmark,
  Check,
  Copy,
  Crosshair,
  Crown,
  Flame,
  Gem,
  Gift,
  Pause,
  Radio,
  Sparkles,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import {
  WIN_TIER_SPECS,
  classifyWinTier,
  getBigWinTiming,
  resolveBigWinPresentationMode,
  type BigWinPresentationMode,
  type WinCelebrationTier,
  type WinTierSpec,
} from '../core/bigWinThresholds'
import { formatCredits } from '../core/format'
import { progressionStore } from '../core/progressionStore'
import { walletStore } from '../core/walletStore'
import {
  SLOT_TEMPLATES,
  type SlotTemplate,
  type SlotTemplateId,
} from '../engines/slot/slotTemplates'

interface CameoSparkleSpec {
  left: string
  bottom: string
  sizePx: number
  delaySec: number
  durationSec: number
  isGold: boolean
}

const CAMEO_SPARKLES: readonly CameoSparkleSpec[] = [
  { left: '14%', bottom: '18%', sizePx: 4, delaySec: 0.0, durationSec: 1.45, isGold: true },
  { left: '28%', bottom: '28%', sizePx: 3, delaySec: 0.35, durationSec: 1.65, isGold: false },
  { left: '72%', bottom: '22%', sizePx: 4.5, delaySec: 0.18, durationSec: 1.5, isGold: true },
  { left: '84%', bottom: '34%', sizePx: 3, delaySec: 0.62, durationSec: 1.75, isGold: false },
  { left: '20%', bottom: '46%', sizePx: 3.5, delaySec: 0.85, durationSec: 1.55, isGold: true },
  { left: '64%', bottom: '40%', sizePx: 3, delaySec: 0.48, durationSec: 1.6, isGold: true },
  { left: '44%', bottom: '16%', sizePx: 3.5, delaySec: 1.05, durationSec: 1.4, isGold: false },
  { left: '78%', bottom: '52%', sizePx: 3.5, delaySec: 0.92, durationSec: 1.7, isGold: true },
]

export interface BigWinOverlayProps {
  amount: number
  multiplier?: number
  open?: boolean
  onClose?: () => void
  autoDismissMs?: number
  gameSlug?: string
  gameTitle?: string
  roundKey?: string
  mascotUrl?: string
  /** 'side-ribbon' = non-blocking corner pop-aside during active play; 'center-modal' = full celebration at round/bonus end; 'auto' resolves from isMidGame */
  presentationMode?: BigWinPresentationMode
  /** True while auto-spin, free-spin chain, or live multi-position trading is running -> renders non-blocking side-ribbon pop-aside */
  isMidGame?: boolean
  /** Contextual hit headline badge e.g. "20× MEGA BALL · 2 LINES" or "LONG 250× INDEX · +412% ROI" */
  hitContext?: string
  /** Secondary hit telemetry line e.g. "Entry 47,240 → Exit 47,490" or "Starlight Cascade ×12" */
  hitSubdetail?: string
  /** Optional explicit stake GC for Flex Vault cards (inferred from amount / multiplier if omitted) */
  stakeGc?: number
  /** True when replaying a saved hit from the Flex Vault — suppresses duplicate milestone bonus drops */
  isReplay?: boolean
}

interface MilestoneRelicSummary {
  relicTitle: string
}

interface MilestoneWinResult {
  awarded: boolean
  bonusGc: number
  bonusVipXp: number
  relic: MilestoneRelicSummary | null
}

type ProgressionWithMilestone = ReturnType<typeof progressionStore.getState> & {
  recordMilestoneWin?: (params: {
    roundKey: string
    gameSlug: string
    gameTitle: string
    multiplier: number
    payoutGc: number
  }) => MilestoneWinResult
}

interface TierVisualTheme {
  sublabel: string
  ringGradient: string
  cardBg: string
  titleGradient: string
  glowColor: string
  badgeBg: string
  barGradient: string
  medallionBg: string
  particleCount: number
  gemHex: string
  icon: typeof Sparkles
}

const TIER_ORDER: readonly WinCelebrationTier[] = ['nice', 'big', 'mega', 'super', 'epic']

const TIER_VISUALS: Record<WinCelebrationTier, TierVisualTheme> = {
  nice: {
    sublabel: 'CLEAN HIT',
    ringGradient: 'linear-gradient(135deg, #00e701 0%, #4ade80 55%, #10b981 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(0, 231, 1, 0.20) 0%, rgba(12, 24, 34, 0.96) 65%)',
    titleGradient: 'linear-gradient(180deg, #ffffff 0%, #a7f3d0 45%, #00e701 100%)',
    glowColor: 'rgba(0, 231, 1, 0.42)',
    badgeBg: 'rgba(0, 231, 1, 0.16)',
    barGradient: 'linear-gradient(90deg, #00c74d 0%, #00e701 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #dcfce7 0%, #22c55e 45%, #065f46 100%)',
    particleCount: 26,
    gemHex: '#00e701',
    icon: Sparkles,
  },
  big: {
    sublabel: 'GOLDEN HIT',
    ringGradient: 'linear-gradient(135deg, #fff3bf 0%, #ffd43b 48%, #f59f00 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(255, 212, 59, 0.24) 0%, rgba(22, 17, 9, 0.96) 65%)',
    titleGradient: 'linear-gradient(180deg, #fff9db 0%, #ffd43b 48%, #f59f00 100%)',
    glowColor: 'rgba(255, 212, 59, 0.52)',
    badgeBg: 'rgba(255, 212, 59, 0.18)',
    barGradient: 'linear-gradient(90deg, #f59f00 0%, #ffd43b 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #fff9db 0%, #ffd43b 45%, #b45309 100%)',
    particleCount: 42,
    gemHex: '#ffd43b',
    icon: Trophy,
  },
  mega: {
    sublabel: 'BLAZING STREAK',
    ringGradient: 'linear-gradient(135deg, #fff3bf 0%, #ff922b 50%, #e8590c 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(255, 146, 43, 0.28) 0%, rgba(28, 12, 7, 0.96) 65%)',
    titleGradient: 'linear-gradient(180deg, #fff3bf 0%, #ff922b 52%, #e8590c 100%)',
    glowColor: 'rgba(255, 146, 43, 0.58)',
    badgeBg: 'rgba(255, 146, 43, 0.20)',
    barGradient: 'linear-gradient(90deg, #e8590c 0%, #ffd43b 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #fff3bf 0%, #ff922b 45%, #9a3412 100%)',
    particleCount: 58,
    gemHex: '#ff922b',
    icon: Crown,
  },
  super: {
    sublabel: 'ELECTRIC SURGE',
    ringGradient: 'linear-gradient(135deg, #00e701 0%, #f06595 52%, #ae3ec9 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(240, 101, 149, 0.28) 0%, rgba(22, 10, 28, 0.96) 65%)',
    titleGradient: 'linear-gradient(180deg, #ecfdf5 0%, #6ee7b7 38%, #f06595 100%)',
    glowColor: 'rgba(240, 101, 149, 0.62)',
    badgeBg: 'rgba(240, 101, 149, 0.20)',
    barGradient: 'linear-gradient(90deg, #00e701 0%, #f06595 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #d1fae5 0%, #10b981 42%, #9d174d 100%)',
    particleCount: 74,
    gemHex: '#f06595',
    icon: Gem,
  },
  epic: {
    sublabel: 'MYTHIC SOVEREIGN',
    ringGradient: 'linear-gradient(135deg, #ffffff 0%, #99e9f2 30%, #ffd43b 65%, #ff6b6b 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(153, 233, 242, 0.30) 0%, rgba(10, 14, 32, 0.97) 65%)',
    titleGradient: 'linear-gradient(180deg, #ffffff 0%, #99e9f2 34%, #ffd43b 68%, #ff6b6b 100%)',
    glowColor: 'rgba(153, 233, 242, 0.68)',
    badgeBg: 'rgba(153, 233, 242, 0.22)',
    barGradient: 'linear-gradient(90deg, #99e9f2 0%, #ffd43b 50%, #ff6b6b 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #ffffff 0%, #67e8f9 36%, #f59e0b 72%, #991b1b 100%)',
    particleCount: 92,
    gemHex: '#99e9f2',
    icon: Flame,
  },
}

export type GameWinSkinId =
  | 'game-show-studio'
  | 'trading-terminal'
  | 'anime-slot'
  | 'arena-ko'
  | 'western-saloon'
  | 'olympus-thunder'
  | 'velvet-table'
  | 'cs2-tactical'
  | 'arcade-original'

export type GameWinParticleStyle =
  | 'studio-spotlight'
  | 'terminal-ticks'
  | 'anime-sparkles'
  | 'ko-sparks'
  | 'saloon-gold'
  | 'olympus-lightning'
  | 'velvet-chips'
  | 'tactical-shards'
  | 'arcade-neon'

export interface GameWinSkin {
  id: GameWinSkinId
  badgeLabel: string
  headerPill?: string
  showSubtitle?: string
  ringGradient: string
  cardBg: string
  barGradient: string
  sunbeamColor: string
  shockwaveColor: string
  secondaryShockwaveColor?: string
  glowColor: string
  gemHex: string
  accentHex: string
  defaultMascotUrl?: string
  copyLabel?: string
  particleStyle: GameWinParticleStyle
}

const GAME_SHOW_SUBTITLES: Record<string, string> = {
  'mega-ball': 'MEGA BALL MULTIPLIER DRAW',
  'crazy-pachinko': 'PACHINKO BONUS WALL',
  'crazy-wheel': 'SHOWDOWN STUDIO WHEEL',
  crazywheel: 'SHOWDOWN STUDIO WHEEL',
  'showdown-wheel': 'SHOWDOWN STUDIO WHEEL',
  'metropolis-tycoon': 'TYCOON BOARDWALK BONUS',
  'bankers-vault': 'VAULT BREACH PAYOUT',
  'funky-disco': 'DIGIWHEEL STUDIO GROOVE',
  'aviator-jetx': 'AVIATOR JETX EJECT',
  'lightning-roulette': 'HIGH-VOLTAGE LIGHTNING HIT',
  'bonus-battles': 'BONUS BATTLE ARENA SWEEP',
  bonusbattles: 'BONUS BATTLE ARENA SWEEP',
  'slot-bonus-battles': 'BONUS BATTLE ARENA SWEEP',
}

const TRADING_SUBTITLES: Record<string, string> = {
  'leverage-arena': 'PERPETUAL FUTURES EXECUTION',
  'stock-market-live': 'LIVE EQUITIES FLOOR EXECUTION',
  'pulse-markets': 'PULSE PREDICTION MARKET SETTLEMENT',
}

const VELVET_TABLE_SLUGS = new Set<string>([
  'blackjack',
  '21',
  'baccarat',
  'poker',
  'roulette',
  'videopoker',
  'video-poker',
  'hilo',
  'hilocards',
  'dragon-tiger',
  'sicbo',
  'sic-bo',
  'war',
  'casinowar',
  'casino-war',
  'tarot',
])

const CS2_TACTICAL_SLUGS = new Set<string>([
  'cases',
  'upgrader',
  'skin-upgrader',
  'roll',
  'roulette-15',
  'packs',
  'case-battles',
  'cs-cases',
])

function lookupSlotTemplate(slug: string): SlotTemplate | null {
  const normalized = slug === 'tomeoflife' ? 'tome-of-life' : slug
  if (Object.prototype.hasOwnProperty.call(SLOT_TEMPLATES, normalized)) {
    return SLOT_TEMPLATES[normalized as SlotTemplateId]
  }
  return null
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '').trim()
  if (cleaned.length !== 6) return `rgba(255, 212, 59, ${alpha})`
  const r = Number.parseInt(cleaned.slice(0, 2), 16)
  const g = Number.parseInt(cleaned.slice(2, 4), 16)
  const b = Number.parseInt(cleaned.slice(4, 6), 16)
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(255, 212, 59, ${alpha})`
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function resolveGameWinSkin(gameSlug?: string): GameWinSkin {
  const slug = (gameSlug ?? '').trim().toLowerCase()

  // 1. TV Game Show Broadcast Studio (9 live show titles)
  if (Object.prototype.hasOwnProperty.call(GAME_SHOW_SUBTITLES, slug)) {
    return {
      id: 'game-show-studio',
      headerPill: 'ON AIR · LIVE STUDIO HIT',
      showSubtitle: GAME_SHOW_SUBTITLES[slug],
      badgeLabel: 'LIVE STUDIO HIT',
      ringGradient: 'linear-gradient(135deg, #38bdf8 0%, #e879f9 50%, #facc15 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(56, 189, 248, 0.30) 0%, rgba(217, 70, 239, 0.16) 36%, rgba(8, 12, 30, 0.97) 74%)',
      barGradient: 'linear-gradient(90deg, #38bdf8 0%, #e879f9 50%, #facc15 100%)',
      sunbeamColor: '#38bdf8',
      shockwaveColor: '#e879f9',
      secondaryShockwaveColor: '#facc15',
      glowColor: 'rgba(56, 189, 248, 0.62)',
      gemHex: '#e879f9',
      accentHex: '#38bdf8',
      particleStyle: 'studio-spotlight',
    }
  }

  // 2. Wall Street / Perpetual Futures Trading Execution Card
  if (Object.prototype.hasOwnProperty.call(TRADING_SUBTITLES, slug)) {
    return {
      id: 'trading-terminal',
      headerPill: 'EXECUTION RECEIPT · VERIFIED',
      showSubtitle: TRADING_SUBTITLES[slug],
      badgeLabel: 'TRADE EXECUTED',
      ringGradient: 'linear-gradient(135deg, #34d399 0%, #10b981 52%, #f59e0b 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(16, 185, 129, 0.24) 0%, rgba(6, 12, 18, 0.98) 68%)',
      barGradient: 'linear-gradient(90deg, #10b981 0%, #34d399 55%, #f59e0b 100%)',
      sunbeamColor: '#10b981',
      shockwaveColor: '#34d399',
      secondaryShockwaveColor: '#f59e0b',
      glowColor: 'rgba(16, 185, 129, 0.56)',
      gemHex: '#34d399',
      accentHex: '#34d399',
      copyLabel: 'Copy PnL Card',
      particleStyle: 'terminal-ticks',
    }
  }

  // 3. Bespoke Heroine Flagship Slots (keep signature themes + enrich with mascot & mechanic badge)
  if (slug === 'iron-fist') {
    const tpl = SLOT_TEMPLATES['iron-fist']
    return {
      id: 'arena-ko',
      headerPill: 'CHAMPIONSHIP RING KNOCKOUT',
      showSubtitle: tpl.mechanicShortBadge,
      badgeLabel: 'ARENA KO',
      ringGradient: 'linear-gradient(135deg, #fff3bf 0%, #ff6b35 46%, #dc2626 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(239, 68, 68, 0.34) 0%, rgba(30, 10, 8, 0.97) 66%)',
      barGradient: 'linear-gradient(90deg, #dc2626 0%, #ff6b35 55%, #fbbf24 100%)',
      sunbeamColor: '#ff5722',
      shockwaveColor: '#ff6b35',
      secondaryShockwaveColor: '#fbbf24',
      glowColor: 'rgba(239, 68, 68, 0.66)',
      gemHex: '#ff5722',
      accentHex: '#ff6b35',
      defaultMascotUrl: '/assets/games/slots/mascots/iron-fist.webp',
      particleStyle: 'ko-sparks',
    }
  }
  if (slug === 'wanted-revelation') {
    const tpl = SLOT_TEMPLATES['wanted-revelation']
    return {
      id: 'western-saloon',
      headerPill: 'FRONTIER DUEL BOUNTY',
      showSubtitle: tpl.mechanicShortBadge,
      badgeLabel: 'SALOON BOUNTY',
      ringGradient: 'linear-gradient(135deg, #fef08a 0%, #f59e0b 50%, #9a3412 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(245, 158, 11, 0.32) 0%, rgba(28, 15, 7, 0.97) 66%)',
      barGradient: 'linear-gradient(90deg, #b45309 0%, #f59e0b 55%, #fef08a 100%)',
      sunbeamColor: '#f59e0b',
      shockwaveColor: '#fbbf24',
      secondaryShockwaveColor: '#f97316',
      glowColor: 'rgba(245, 158, 11, 0.62)',
      gemHex: '#f59e0b',
      accentHex: '#f6a141',
      defaultMascotUrl: '/assets/games/slots/mascots/wanted-revelation.webp',
      particleStyle: 'saloon-gold',
    }
  }
  if (slug === 'gates-ascent') {
    const tpl = SLOT_TEMPLATES['gates-ascent']
    return {
      id: 'olympus-thunder',
      headerPill: 'SUMMIT LIGHTNING BLESSING',
      showSubtitle: tpl.mechanicShortBadge,
      badgeLabel: 'OLYMPUS THUNDER',
      ringGradient: 'linear-gradient(135deg, #e0f2fe 0%, #38bdf8 46%, #fbbf24 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(56, 189, 248, 0.32) 0%, rgba(10, 18, 36, 0.97) 66%)',
      barGradient: 'linear-gradient(90deg, #0284c7 0%, #38bdf8 55%, #fbbf24 100%)',
      sunbeamColor: '#38bdf8',
      shockwaveColor: '#38bdf8',
      secondaryShockwaveColor: '#fbcd5b',
      glowColor: 'rgba(56, 189, 248, 0.64)',
      gemHex: '#38bdf8',
      accentHex: '#38bdf8',
      defaultMascotUrl: '/assets/games/slots/mascots/gates-ascent.webp',
      particleStyle: 'olympus-lightning',
    }
  }

  // 4. Anime Slots (Celestial Princess, Moonlight Trinity, and all 21 SLOT_TEMPLATES + slots studio)
  if (slug === 'celestial-princess') {
    return {
      id: 'anime-slot',
      headerPill: 'CELESTIAL STARLIGHT CELEBRATION',
      showSubtitle: 'STARLIGHT CASCADE',
      badgeLabel: 'STARLIGHT CASCADE',
      ringGradient: 'linear-gradient(135deg, #fff1f2 0%, #f472b6 48%, #fde047 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(244, 114, 182, 0.34) 0%, rgba(251, 146, 60, 0.14) 40%, rgba(22, 13, 46, 0.97) 72%)',
      barGradient: 'linear-gradient(90deg, #f472b6 0%, #fb923c 52%, #fde047 100%)',
      sunbeamColor: '#f472b6',
      shockwaveColor: '#f472b6',
      secondaryShockwaveColor: '#fde047',
      glowColor: 'rgba(244, 114, 182, 0.64)',
      gemHex: '#f472b6',
      accentHex: '#f472b6',
      defaultMascotUrl: '/assets/games/slots/mascots/celestial-princess.webp',
      particleStyle: 'anime-sparkles',
    }
  }
  if (slug === 'moonlight-trinity') {
    return {
      id: 'anime-slot',
      headerPill: 'LUNAR SANCTUARY CELEBRATION',
      showSubtitle: 'TRINITY OVERDRIVE',
      badgeLabel: 'TRINITY OVERDRIVE',
      ringGradient: 'linear-gradient(135deg, #f5d0fe 0%, #c084fc 48%, #f43f5e 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(192, 132, 252, 0.34) 0%, rgba(244, 63, 94, 0.14) 40%, rgba(16, 11, 40, 0.97) 72%)',
      barGradient: 'linear-gradient(90deg, #a855f7 0%, #f43f5e 52%, #fde047 100%)',
      sunbeamColor: '#c084fc',
      shockwaveColor: '#c084fc',
      secondaryShockwaveColor: '#f43f5e',
      glowColor: 'rgba(192, 132, 252, 0.64)',
      gemHex: '#c084fc',
      accentHex: '#c084fc',
      defaultMascotUrl: '/assets/games/slots/mascots/trinity-ruby.webp',
      particleStyle: 'anime-sparkles',
    }
  }

  const slotTemplate = lookupSlotTemplate(slug)
  if (slotTemplate) {
    const accent = slotTemplate.atmosphere.accentHex
    return {
      id: 'anime-slot',
      headerPill: `${slotTemplate.mechanicLabel.toUpperCase()} HIT`,
      showSubtitle: slotTemplate.uniqueTwistBadge,
      badgeLabel: slotTemplate.mechanicShortBadge,
      ringGradient: `linear-gradient(135deg, #fff9db 0%, ${accent} 52%, #f472b6 100%)`,
      cardBg: `radial-gradient(ellipse at 50% 0%, ${hexToRgba(accent, 0.32)} 0%, rgba(15, 14, 30, 0.97) 70%)`,
      barGradient: `linear-gradient(90deg, ${accent} 0%, #fde047 100%)`,
      sunbeamColor: accent,
      shockwaveColor: accent,
      secondaryShockwaveColor: '#fde047',
      glowColor: hexToRgba(accent, 0.62),
      gemHex: accent,
      accentHex: accent,
      defaultMascotUrl:
        slotTemplate.mascotWinAsset ?? `/assets/games/slots/mascots/${slotTemplate.id}.webp`,
      particleStyle: 'anime-sparkles',
    }
  }
  if (slug === 'slots' || slug === 'slots-lobby' || slug === 'slot-factory') {
    return {
      id: 'anime-slot',
      headerPill: 'MULTI-SLOT STUDIO CELEBRATION',
      showSubtitle: 'SIGNATURE REEL PAYOUT',
      badgeLabel: 'SLOT STUDIO',
      ringGradient: 'linear-gradient(135deg, #fff3bf 0%, #f5c84b 50%, #f472b6 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(245, 200, 75, 0.30) 0%, rgba(20, 14, 34, 0.97) 68%)',
      barGradient: 'linear-gradient(90deg, #f5c84b 0%, #f472b6 100%)',
      sunbeamColor: '#f5c84b',
      shockwaveColor: '#f5c84b',
      secondaryShockwaveColor: '#f472b6',
      glowColor: 'rgba(245, 200, 75, 0.60)',
      gemHex: '#f5c84b',
      accentHex: '#f5c84b',
      defaultMascotUrl: '/assets/games/slots/mascots/vault-rush.webp',
      particleStyle: 'anime-sparkles',
    }
  }

  // 5. High-Roller Velvet VIP Tables
  if (VELVET_TABLE_SLUGS.has(slug)) {
    return {
      id: 'velvet-table',
      headerPill: 'HIGH-ROLLER VELVET SALON',
      badgeLabel: 'VIP TABLE PAYOUT',
      ringGradient: 'linear-gradient(135deg, #fef08a 0%, #10b981 48%, #047857 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(16, 185, 129, 0.30) 0%, rgba(6, 26, 20, 0.97) 66%)',
      barGradient: 'linear-gradient(90deg, #059669 0%, #34d399 55%, #fef08a 100%)',
      sunbeamColor: '#10b981',
      shockwaveColor: '#34d399',
      secondaryShockwaveColor: '#ffd43b',
      glowColor: 'rgba(16, 185, 129, 0.58)',
      gemHex: '#34d399',
      accentHex: '#34d399',
      particleStyle: 'velvet-chips',
    }
  }

  // 6. CS2 Tactical Covert Unbox Spotlight
  if (CS2_TACTICAL_SLUGS.has(slug)) {
    return {
      id: 'cs2-tactical',
      headerPill: 'COVERT UNBOX SPOTLIGHT',
      badgeLabel: 'TACTICAL DROP',
      ringGradient: 'linear-gradient(135deg, #fb7185 0%, #f59e0b 48%, #22d3ee 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(244, 63, 94, 0.24) 0%, rgba(6, 182, 212, 0.16) 42%, rgba(7, 17, 25, 0.97) 72%)',
      barGradient: 'linear-gradient(90deg, #fb7185 0%, #f59e0b 50%, #22d3ee 100%)',
      sunbeamColor: '#22d3ee',
      shockwaveColor: '#fb7185',
      secondaryShockwaveColor: '#22d3ee',
      glowColor: 'rgba(34, 211, 238, 0.58)',
      gemHex: '#22d3ee',
      accentHex: '#22d3ee',
      particleStyle: 'tactical-shards',
    }
  }

  // 7. Electric Neon Arcade Originals (all 25 originals/arcade titles + fallback)
  return {
    id: 'arcade-original',
    headerPill: 'ELECTRIC ARCADE SURGE',
    badgeLabel: 'MULTIPLIER SURGE',
    ringGradient: 'linear-gradient(135deg, #22d3ee 0%, #00e701 48%, #a855f7 100%)',
    cardBg:
      'radial-gradient(ellipse at 50% 0%, rgba(34, 211, 238, 0.24) 0%, rgba(168, 85, 247, 0.14) 42%, rgba(9, 14, 28, 0.97) 72%)',
    barGradient: 'linear-gradient(90deg, #22d3ee 0%, #00e701 52%, #a855f7 100%)',
    sunbeamColor: '#22d3ee',
    shockwaveColor: '#00e701',
    secondaryShockwaveColor: '#a855f7',
    glowColor: 'rgba(0, 231, 1, 0.54)',
    gemHex: '#22d3ee',
    accentHex: '#00e701',
    particleStyle: 'arcade-neon',
  }
}

interface CoinParticle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  phase: number
  spinSpeed: number
  rot: number
  rotSpeed: number
  isGem: boolean
  delay: number
  age: number
}

function deterministicUnit(seed: number): number {
  const raw = Math.sin(seed * 12.9898 + 78.233) * 43758.5453123
  return raw - Math.floor(raw)
}

function specForTier(tier: WinCelebrationTier): WinTierSpec {
  return WIN_TIER_SPECS.find((item) => item.tier === tier) ?? WIN_TIER_SPECS[0]
}

function SkinEmblemIcon({ skinId, className }: { skinId: GameWinSkinId; className?: string }) {
  if (skinId === 'game-show-studio') return <Radio className={className} />
  if (skinId === 'trading-terminal') return <TrendingUp className={className} />
  if (skinId === 'cs2-tactical') return <Crosshair className={className} />
  if (skinId === 'arcade-original') return <Zap className={className} />
  if (skinId === 'anime-slot') return <Sparkles className={className} />
  return <Crown className={className} />
}

export function BigWinOverlay({
  amount,
  multiplier,
  open = true,
  onClose,
  autoDismissMs,
  gameSlug,
  gameTitle,
  roundKey,
  mascotUrl,
  presentationMode = 'auto',
  isMidGame = false,
  hitContext,
  hitSubdetail,
  stakeGc,
  isReplay = false,
}: BigWinOverlayProps) {
  const reducedMotionHook = useReducedMotion()
  const storeReducedMotion = walletStore((s) => s.reducedMotion)
  const turboMode = walletStore((s) => s.turboMode)
  const reduced = Boolean(reducedMotionHook || storeReducedMotion)

  const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0
  const effectiveMultiplier =
    multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0
      ? multiplier
      : 5

  const effectiveMode = resolveBigWinPresentationMode(presentationMode, isMidGame)

  const targetSpec = useMemo(
    () => classifyWinTier(effectiveMultiplier) ?? WIN_TIER_SPECS[0],
    [effectiveMultiplier],
  )
  const targetTierIdx = TIER_ORDER.indexOf(targetSpec.tier)

  const timing = useMemo(
    () =>
      getBigWinTiming({
        tier: targetSpec.tier,
        multiplier: effectiveMultiplier,
        mode: effectiveMode,
        turbo: turboMode,
        reducedMotion: reduced,
        autoDismissMs,
      }),
    [autoDismissMs, effectiveMode, effectiveMultiplier, reduced, targetSpec.tier, turboMode],
  )

  const gameSkin = useMemo(() => resolveGameWinSkin(gameSlug), [gameSlug])

  const [visible, setVisible] = useState(Boolean(open))
  const [phase, setPhase] = useState<'rolling' | 'holding'>('rolling')
  const [displayAmount, setDisplayAmount] = useState(0)
  const [activeTier, setActiveTier] = useState<WinCelebrationTier>('nice')
  const [shockwaveKey, setShockwaveKey] = useState(0)
  const [copied, setCopied] = useState(false)
  const [savedToVault, setSavedToVault] = useState(false)
  const [mascotLoadFailed, setMascotLoadFailed] = useState(false)
  const [isHovered, setIsHovered] = useState(false)
  const [isFocusedWithin, setIsFocusedWithin] = useState(false)
  const [milestoneBanner, setMilestoneBanner] = useState<{
    bonusGc: number
    bonusVipXp: number
    relicTitle: string | null
  } | null>(null)

  const isPaused = isHovered || isFocusedWithin

  const resolvedMascotUrl = useMemo(() => {
    const raw =
      mascotUrl && mascotUrl.trim().length > 0
        ? mascotUrl.trim()
        : gameSkin.defaultMascotUrl ?? null
    if (!raw) return null
    return raw.includes('?') ? raw : `${raw}?v=293`
  }, [gameSkin.defaultMascotUrl, mascotUrl])

  useEffect(() => {
    setMascotLoadFailed(false)
  }, [resolvedMascotUrl])

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const holdBarRef = useRef<HTMLSpanElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const openSeqRef = useRef(0)
  const recordedKeyRef = useRef<string | null>(null)
  const activeRoundKeyRef = useRef<string>('')
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wasOpenRef = useRef(false)
  const remainingHoldMsRef = useRef(timing.holdDurationMs)
  const isPausedRef = useRef(isPaused)
  isPausedRef.current = isPaused

  const activeSpec = useMemo(() => specForTier(activeTier), [activeTier])
  const visual = TIER_VISUALS[activeSpec.tier]
  const skinRingGradient = gameSkin.ringGradient
  const skinCardBg = gameSkin.cardBg
  const skinBarGradient = gameSkin.barGradient
  const skinGlowColor = gameSkin.glowColor
  const skinSunbeamHex = gameSkin.sunbeamColor
  const skinShockwaveHex = gameSkin.shockwaveColor
  const skinAccentHex = gameSkin.accentHex
  const TierIcon = visual.icon

  const dismiss = useCallback(() => {
    setVisible(false)
    onCloseRef.current?.()
  }, [])

  const fastForwardToHold = useCallback(() => {
    setDisplayAmount(safeAmount)
    setActiveTier(targetSpec.tier)
    remainingHoldMsRef.current = timing.holdDurationMs
    if (holdBarRef.current) {
      holdBarRef.current.style.transform = 'scaleX(1)'
    }
    setPhase('holding')
    setShockwaveKey((k) => k + 1)
    playSound('slotSlam')
  }, [safeAmount, targetSpec.tier, timing.holdDurationMs])

  const skipOrDismiss = useCallback(() => {
    if (phase === 'rolling' && !reduced && displayAmount < safeAmount * 0.98) {
      fastForwardToHold()
      return
    }
    dismiss()
  }, [dismiss, displayAmount, fastForwardToHold, phase, reduced, safeAmount])

  // Open lifecycle, milestone recording (once per roundKey), and entrance SFX
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      setVisible(false)
      setCopied(false)
      setSavedToVault(false)
      setIsHovered(false)
      setIsFocusedWithin(false)
      return undefined
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true
      openSeqRef.current += 1
    }

    const skipRollup = reduced || safeAmount === 0 || timing.rampDurationMs <= 0

    setVisible(true)
    setCopied(false)
    const vaultIdCandidate = roundKey ? `flex-${roundKey}` : null
    const alreadySaved = Boolean(
      isReplay ||
        (vaultIdCandidate &&
          walletStore.getState().flexVaultHits.some((item) => item.id === vaultIdCandidate)),
    )
    setSavedToVault(alreadySaved)
    setIsHovered(false)
    setIsFocusedWithin(false)
    setPhase(skipRollup ? 'holding' : 'rolling')
    setDisplayAmount(skipRollup ? safeAmount : 0)
    setActiveTier(skipRollup || effectiveMode === 'side-ribbon' ? targetSpec.tier : 'nice')
    setShockwaveKey((k) => k + 1)
    remainingHoldMsRef.current = timing.holdDurationMs
    if (holdBarRef.current) {
      holdBarRef.current.style.transform = 'scaleX(1)'
    }

    // Entrance audio cue (with TV Studio broadcast brass fanfare for game-show-studio)
    if (!turboMode) {
      if (gameSkin.id === 'game-show-studio') {
        if (targetSpec.tier === 'epic') {
          playSound('slotJackpot')
        } else {
          playSound('slotBonusIntro', { volumeScale: 0.78 })
        }
      } else if (skipRollup) {
        if (targetSpec.tier === 'epic') playSound('slotJackpot')
        else if (targetSpec.tier === 'super' || targetSpec.tier === 'mega') playSound('bigwin')
        else playSound('win')
      } else {
        playSound('win', { step: targetTierIdx > 0 ? 1 : 0 })
      }
    }

    // Record custom milestone reward once per qualifying MEGA / SUPER / EPIC round (skipped on Flex Vault replays)
    if (
      !isReplay &&
      (targetSpec.tier === 'mega' || targetSpec.tier === 'super' || targetSpec.tier === 'epic')
    ) {
      const effectiveKey =
        roundKey ||
        `win-${gameSlug ?? 'gampo'}-${Math.round(safeAmount * 100)}-${Math.round(effectiveMultiplier * 100)}-${openSeqRef.current}`
      activeRoundKeyRef.current = effectiveKey
      let bannerData = {
        bonusGc: targetSpec.bonusGcDrop,
        bonusVipXp: targetSpec.bonusVipXp,
        relicTitle: targetSpec.relicTitle,
      }
      if (recordedKeyRef.current !== effectiveKey) {
        recordedKeyRef.current = effectiveKey
        const prog = progressionStore.getState() as ProgressionWithMilestone
        const res = prog.recordMilestoneWin?.({
          roundKey: effectiveKey,
          gameSlug: gameSlug ?? 'arena',
          gameTitle: gameTitle ?? 'GamPo Arena',
          multiplier: effectiveMultiplier,
          payoutGc: safeAmount,
        })
        if (res) {
          bannerData = {
            bonusGc: res.bonusGc || targetSpec.bonusGcDrop,
            bonusVipXp: res.bonusVipXp || targetSpec.bonusVipXp,
            relicTitle: res.relic?.relicTitle ?? targetSpec.relicTitle,
          }
        }
      }
      setMilestoneBanner(bannerData)
    } else {
      setMilestoneBanner(null)
    }

    return undefined
  }, [
    effectiveMode,
    effectiveMultiplier,
    gameSkin.id,
    gameSlug,
    gameTitle,
    hitContext,
    isReplay,
    open,
    reduced,
    roundKey,
    safeAmount,
    targetSpec.bonusGcDrop,
    targetSpec.bonusVipXp,
    targetSpec.relicTitle,
    targetSpec.tier,
    targetTierIdx,
    timing.holdDurationMs,
    timing.rampDurationMs,
    turboMode,
  ])

  // Smooth rolling GC odometer + live tier escalation -> transitions cleanly to 'holding' on finish
  useEffect(() => {
    if (!open || !visible || phase !== 'rolling') return undefined
    if (reduced || safeAmount === 0 || timing.rampDurationMs <= 0) {
      setDisplayAmount(safeAmount)
      setActiveTier(targetSpec.tier)
      remainingHoldMsRef.current = timing.holdDurationMs
      setPhase('holding')
      return undefined
    }

    let rafId = 0
    const startTs = performance.now()
    let lastTierIndex = effectiveMode === 'side-ribbon' ? targetTierIdx : 0
    let lastTickTs = 0

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTs) / timing.rampDurationMs)
      const eased = 1 - Math.pow(1 - progress, 2.2)
      setDisplayAmount(safeAmount * eased)

      if (effectiveMode === 'center-modal') {
        const liveMult = effectiveMultiplier * eased
        const liveSpec = classifyWinTier(liveMult) ?? WIN_TIER_SPECS[0]
        const liveIndex = Math.min(targetTierIdx, TIER_ORDER.indexOf(liveSpec.tier))

        if (liveIndex > lastTierIndex) {
          lastTierIndex = liveIndex
          const nextTier = TIER_ORDER[liveIndex]
          setActiveTier(nextTier)
          setShockwaveKey((k) => k + 1)
          if (nextTier === 'epic') {
            playSound('slotJackpot')
          } else if (nextTier === 'super') {
            playSound('bigwin')
          } else if (nextTier === 'mega') {
            playSound('slotCoinShower')
          } else if (nextTier === 'big') {
            playSound('win', { step: 2 })
          }
        }
      }

      if (!turboMode && progress < 0.96 && now - lastTickTs >= 95) {
        lastTickTs = now
        playSound('tick', { rate: 0.96 + progress * 0.52, volumeScale: effectiveMode === 'side-ribbon' ? 0.2 : 0.32 })
      }

      if (progress < 1) {
        rafId = window.requestAnimationFrame(step)
      } else {
        setDisplayAmount(safeAmount)
        setActiveTier(targetSpec.tier)
        remainingHoldMsRef.current = timing.holdDurationMs
        if (holdBarRef.current) {
          holdBarRef.current.style.transform = 'scaleX(1)'
        }
        setPhase('holding')
      }
    }

    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [
    effectiveMode,
    effectiveMultiplier,
    open,
    phase,
    reduced,
    safeAmount,
    targetSpec.tier,
    targetTierIdx,
    timing.holdDurationMs,
    timing.rampDurationMs,
    turboMode,
    visible,
  ])

  // Post-rollup hold timer with pause-on-hover/focus and smooth hairline progress bar
  useEffect(() => {
    if (!open || !visible || phase !== 'holding') return undefined

    let rafId = 0
    let prevTs = performance.now()
    const totalHoldMs = Math.max(250, timing.holdDurationMs)

    const tickHold = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - prevTs))
      prevTs = now

      const tabHidden = typeof document !== 'undefined' && document.hidden
      if (!isPausedRef.current && !tabHidden) {
        remainingHoldMsRef.current = Math.max(0, remainingHoldMsRef.current - dt)
      }

      const ratio = Math.max(0, Math.min(1, remainingHoldMsRef.current / totalHoldMs))
      if (holdBarRef.current) {
        holdBarRef.current.style.transform = `scaleX(${ratio})`
      }

      if (remainingHoldMsRef.current <= 0) {
        setVisible(false)
        onCloseRef.current?.()
        return
      }

      rafId = window.requestAnimationFrame(tickHold)
    }

    rafId = window.requestAnimationFrame(tickHold)
    return () => window.cancelAnimationFrame(rafId)
  }, [open, phase, timing.holdDurationMs, visible])

  // Deterministic HTML5 <canvas> celebration shower in center-modal (ZERO Math.random())
  useEffect(() => {
    if (!open || !visible || reduced || effectiveMode !== 'center-modal') return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let width = window.innerWidth
    let height = window.innerHeight
    const dpr = Math.min(2, window.devicePixelRatio || 1)

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.max(1, Math.floor(width * dpr))
      canvas.height = Math.max(1, Math.floor(height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const count = TIER_VISUALS[targetSpec.tier].particleCount
    const gemHex = gameSkin.gemHex
    const accentHex = gameSkin.accentHex
    const particleStyle = gameSkin.particleStyle
    const seedBase = Math.round(safeAmount * 13 + effectiveMultiplier * 37) + 11
    const continuousShower = targetTierIdx >= 2

    const spawnParticle = (index: number, wave: number): CoinParticle => {
      const s = seedBase + index * 19.37 + wave * 101.3
      const u1 = deterministicUnit(s + 1)
      const u2 = deterministicUnit(s + 2)
      const u3 = deterministicUnit(s + 3)
      const u4 = deterministicUnit(s + 4)
      const spreadAngle = -Math.PI / 2 + (u1 - 0.5) * 1.18
      const speed = 560 + u2 * 440 + targetTierIdx * 45
      return {
        x: width * 0.5 + (u3 - 0.5) * Math.min(220, width * 0.24),
        y: height * 0.94 + u4 * 24,
        vx: Math.cos(spreadAngle) * speed,
        vy: Math.sin(spreadAngle) * speed,
        size: 7 + u3 * 7.5,
        phase: u4 * Math.PI * 2,
        spinSpeed: 5.5 + u1 * 7.5,
        rot: (u2 - 0.5) * 0.9,
        rotSpeed: (u3 - 0.5) * 4.2,
        isGem: index % 4 === 0,
        delay: wave === 0 ? u4 * 0.55 : 0,
        age: 0,
      }
    }

    const particles: CoinParticle[] = Array.from({ length: count }, (_, idx) => spawnParticle(idx, 0))
    const waves = new Array<number>(count).fill(0)

    let rafId = 0
    let prevTs = performance.now()
    const gravity = 980

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000))
      prevTs = now

      ctx.clearRect(0, 0, width, height)

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i]
        p.age += dt
        if (p.age < p.delay) continue

        p.x += p.vx * dt
        p.y += p.vy * dt
        p.vy += gravity * dt
        p.phase += p.spinSpeed * dt
        p.rot += p.rotSpeed * dt

        if (p.y > height + 40) {
          if (continuousShower) {
            waves[i] += 1
            particles[i] = spawnParticle(i, waves[i])
          }
          continue
        }

        const flipScale = Math.max(0.18, Math.abs(Math.cos(p.phase)))
        const alpha =
          p.y > height * 0.88
            ? Math.max(0, 1 - (p.y - height * 0.88) / (height * 0.16))
            : 0.94

        ctx.save()
        ctx.globalAlpha = alpha
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)

        if (p.isGem) {
          const r = p.size * 0.95
          if (particleStyle === 'ko-sparks') {
            ctx.beginPath()
            for (let k = 0; k < 8; k += 1) {
              const ang = (k / 8) * Math.PI * 2
              const rad = k % 2 === 0 ? r * 1.15 : r * 0.42
              if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad)
              else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad)
            }
            ctx.closePath()
            ctx.fillStyle = i % 8 === 0 ? '#fbbf24' : '#ff5722'
            ctx.fill()
            ctx.lineWidth = 1.2
            ctx.strokeStyle = '#fff3bf'
            ctx.stroke()
          } else if (particleStyle === 'olympus-lightning') {
            ctx.beginPath()
            ctx.moveTo(r * 0.25, -r * 1.15)
            ctx.lineTo(-r * 0.48, r * 0.05)
            ctx.lineTo(r * 0.05, r * 0.05)
            ctx.lineTo(-r * 0.25, r * 1.15)
            ctx.lineTo(r * 0.48, -r * 0.08)
            ctx.lineTo(-r * 0.05, -r * 0.08)
            ctx.closePath()
            ctx.fillStyle = '#38bdf8'
            ctx.fill()
            ctx.lineWidth = 1.2
            ctx.strokeStyle = '#e0f2fe'
            ctx.stroke()
          } else if (particleStyle === 'tactical-shards') {
            ctx.beginPath()
            for (let k = 0; k < 6; k += 1) {
              const ang = (k / 6) * Math.PI * 2
              const px = Math.cos(ang) * r
              const py = Math.sin(ang) * r
              if (k === 0) ctx.moveTo(px, py)
              else ctx.lineTo(px, py)
            }
            ctx.closePath()
            ctx.fillStyle = i % 8 === 0 ? '#fb7185' : i % 12 === 0 ? '#f59e0b' : '#22d3ee'
            ctx.fill()
            ctx.lineWidth = 1.3
            ctx.strokeStyle = '#ecfeff'
            ctx.stroke()
          } else if (particleStyle === 'anime-sparkles' || particleStyle === 'studio-spotlight') {
            // 4-point star sparkle
            ctx.beginPath()
            for (let k = 0; k < 8; k += 1) {
              const ang = (k / 8) * Math.PI * 2
              const rad = k % 2 === 0 ? r * 1.25 : r * 0.36
              if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad)
              else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad)
            }
            ctx.closePath()
            ctx.fillStyle =
              particleStyle === 'studio-spotlight'
                ? i % 8 === 0
                  ? '#38bdf8'
                  : i % 12 === 0
                    ? '#facc15'
                    : '#e879f9'
                : i % 8 === 0
                  ? '#fde047'
                  : accentHex
            ctx.fill()
            ctx.lineWidth = 1.2
            ctx.strokeStyle = '#ffffff'
            ctx.stroke()
          } else if (particleStyle === 'terminal-ticks') {
            // Crisp green/gold bullish candlestick bar
            ctx.strokeStyle = '#34d399'
            ctx.lineWidth = 1.5
            ctx.beginPath()
            ctx.moveTo(0, -r * 1.2)
            ctx.lineTo(0, r * 1.2)
            ctx.stroke()
            ctx.fillStyle = i % 8 === 0 ? '#f59e0b' : '#10b981'
            ctx.fillRect(-r * 0.42, -r * 0.65, r * 0.84, r * 1.3)
            ctx.strokeStyle = '#ecfdf5'
            ctx.lineWidth = 1
            ctx.strokeRect(-r * 0.42, -r * 0.65, r * 0.84, r * 1.3)
          } else {
            ctx.beginPath()
            ctx.moveTo(0, -r)
            ctx.lineTo(r * 0.78, 0)
            ctx.lineTo(0, r)
            ctx.lineTo(-r * 0.78, 0)
            ctx.closePath()
            ctx.fillStyle = gemHex
            ctx.fill()
            ctx.lineWidth = 1.4
            ctx.strokeStyle = 'rgba(255,255,255,0.85)'
            ctx.stroke()
            ctx.beginPath()
            ctx.moveTo(0, -r * 0.55)
            ctx.lineTo(r * 0.36, 0)
            ctx.lineTo(0, r * 0.55)
            ctx.lineTo(-r * 0.36, 0)
            ctx.closePath()
            ctx.fillStyle = 'rgba(255,255,255,0.45)'
            ctx.fill()
          }
        } else if (particleStyle === 'velvet-chips' && i % 2 === 0) {
          ctx.scale(flipScale, 1)
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 1.05, 0, Math.PI * 2)
          ctx.fillStyle = i % 4 === 0 ? '#059669' : '#065f46'
          ctx.fill()
          ctx.lineWidth = 2.2
          ctx.strokeStyle = '#ffd43b'
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.62, 0, Math.PI * 2)
          ctx.fillStyle = '#fef08a'
          ctx.fill()
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.42, 0, Math.PI * 2)
          ctx.fillStyle = '#047857'
          ctx.fill()
        } else if (particleStyle === 'arcade-neon' && i % 3 === 0) {
          ctx.scale(flipScale, 1)
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.95, 0, Math.PI * 2)
          ctx.fillStyle = i % 6 === 0 ? '#00e701' : '#22d3ee'
          ctx.fill()
          ctx.lineWidth = 1.6
          ctx.strokeStyle = '#f5d0fe'
          ctx.stroke()
        } else {
          ctx.scale(flipScale, 1)
          ctx.beginPath()
          ctx.arc(0, 0, p.size, 0, Math.PI * 2)
          const grad = ctx.createLinearGradient(-p.size, -p.size, p.size, p.size)
          grad.addColorStop(0, '#fff9db')
          grad.addColorStop(0.38, '#ffd43b')
          grad.addColorStop(0.75, '#f59f00')
          grad.addColorStop(1, '#92400e')
          ctx.fillStyle = grad
          ctx.fill()
          ctx.lineWidth = 1.5
          ctx.strokeStyle = '#fff3bf'
          ctx.stroke()

          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.68, 0, Math.PI * 2)
          ctx.lineWidth = 1
          ctx.strokeStyle = 'rgba(120, 53, 15, 0.55)'
          ctx.stroke()
        }
        ctx.restore()
      }

      rafId = window.requestAnimationFrame(drawFrame)
    }

    rafId = window.requestAnimationFrame(drawFrame)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
      ctx.clearRect(0, 0, width, height)
    }
  }, [
    effectiveMode,
    effectiveMultiplier,
    gameSkin.accentHex,
    gameSkin.gemHex,
    gameSkin.particleStyle,
    open,
    reduced,
    safeAmount,
    targetSpec.tier,
    targetTierIdx,
    visible,
  ])

  // Keyboard handling ONLY in center-modal mode (ZERO Spacebar/Escape interception in side-ribbon!)
  useEffect(() => {
    if (!visible || effectiveMode !== 'center-modal') return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        skipOrDismiss()
      } else if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault()
        skipOrDismiss()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [effectiveMode, skipOrDismiss, visible])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const handleOpenBonusChest = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      if (targetSpec.tier !== 'mega' && targetSpec.tier !== 'super' && targetSpec.tier !== 'epic') {
        return
      }
      const chestId = `bigwin-chest-${activeRoundKeyRef.current || roundKey || openSeqRef.current}`
      const title = `${targetSpec.label} Bonus Chest`
      const subtitle = `${gameTitle || 'GamPo Arena'} · ${effectiveMultiplier.toFixed(2)}× (${formatCredits(safeAmount)})`
      const gcReward = milestoneBanner?.bonusGc ?? targetSpec.bonusGcDrop
      const vipXpReward = milestoneBanner?.bonusVipXp ?? targetSpec.bonusVipXp
      const relicTitle = milestoneBanner?.relicTitle ?? targetSpec.relicTitle

      playSound('caseOpen')
      const chestPayload: Parameters<ReturnType<typeof progressionStore.getState>['openChestModal']>[0] & {
        allowMultiplierSpin?: boolean
      } = {
        id: chestId,
        title,
        subtitle,
        tierLabel: `${targetSpec.label} CHEST`,
        accentHex: targetSpec.accentHex,
        gcReward,
        vipXpReward,
        relicTitle,
        allowMultiplierSpin: true,
      }
      progressionStore.getState().openChestModal(chestPayload)
      dismiss()
    },
    [
      dismiss,
      effectiveMultiplier,
      gameTitle,
      milestoneBanner?.bonusGc,
      milestoneBanner?.bonusVipXp,
      milestoneBanner?.relicTitle,
      roundKey,
      safeAmount,
      targetSpec.accentHex,
      targetSpec.bonusGcDrop,
      targetSpec.bonusVipXp,
      targetSpec.label,
      targetSpec.relicTitle,
      targetSpec.tier,
    ],
  )

  const handleCopyHitCard = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      const title = gameTitle || (gameSlug ? gameSlug.toUpperCase() : 'GamPo Practice Arena')
      const multLabel =
        multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0
          ? `${multiplier.toFixed(2)}×`
          : `${effectiveMultiplier.toFixed(2)}×`
      const relicSuffix = milestoneBanner?.relicTitle
        ? ` · Relic Unlocked: ${milestoneBanner.relicTitle}`
        : ''
      const contextPart = hitContext ? ` · ${hitContext}` : ''
      const subdetailPart = hitSubdetail ? ` · ${hitSubdetail}` : ''

      const summary =
        gameSkin.id === 'trading-terminal'
          ? `GamPo Trading Floor · ${title}${contextPart || ` · ${targetSpec.label}`} (${multLabel}) · +${formatCredits(safeAmount)} (Virtual Practice GC)${subdetailPart}${relicSuffix}`
          : `${title} · ${targetSpec.label} (${multLabel})${contextPart} · +${formatCredits(safeAmount)} (Virtual Practice GC)${subdetailPart}${relicSuffix}`

      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(summary).catch(() => {})
      }
      playSound('click')
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopied(false)
        copyTimerRef.current = null
      }, 1800)
    },
    [
      effectiveMultiplier,
      gameSkin.id,
      gameSlug,
      gameTitle,
      hitContext,
      hitSubdetail,
      milestoneBanner?.relicTitle,
      multiplier,
      safeAmount,
      targetSpec.label,
    ],
  )

  const handleSaveToFlexVault = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      if (savedToVault) return
      const effectiveSlug = (gameSlug ?? 'arena').trim() || 'arena'
      const effectiveTitle = gameTitle || effectiveSlug.toUpperCase()
      const mult =
        multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0
          ? multiplier
          : effectiveMultiplier
      const resolvedStake =
        stakeGc !== undefined && Number.isFinite(stakeGc) && stakeGc >= 0
          ? stakeGc
          : mult > 0
            ? Math.round((safeAmount / mult) * 100) / 100
            : 0
      const saved = walletStore.getState().saveHitToFlexVault({
        id: roundKey ? `flex-${roundKey}` : undefined,
        game: effectiveSlug,
        gameTitle: effectiveTitle,
        multiplier: Math.round(mult * 100) / 100,
        payoutGc: Math.round(safeAmount * 100) / 100,
        stakeGc: resolvedStake,
        hitContext,
        hitSubdetail,
        mascotUrl: resolvedMascotUrl ?? undefined,
      })
      if (saved) {
        playSound('win', { step: 1 })
        setSavedToVault(true)
      }
    },
    [
      effectiveMultiplier,
      gameSlug,
      gameTitle,
      hitContext,
      hitSubdetail,
      multiplier,
      resolvedMascotUrl,
      roundKey,
      safeAmount,
      savedToVault,
      stakeGc,
    ],
  )

  const handleCollectAndContinue = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      playSound('cashout')
      dismiss()
    },
    [dismiss],
  )

  const handleCardBlurCapture = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null
    if (!event.currentTarget.contains(nextTarget)) {
      setIsFocusedWithin(false)
    }
  }, [])

  const multBadgeText =
    multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0
      ? `${multiplier.toFixed(2)}×`
      : `${effectiveMultiplier.toFixed(2)}×`

  return (
    <AnimatePresence>
      {visible && effectiveMode === 'side-ribbon' && (
        <div
          key={`side-ribbon-wrap-${safeAmount}-${multiplier ?? 0}-${roundKey ?? ''}`}
          data-bigwin-mode="side-ribbon"
          className="pointer-events-none fixed right-4 top-20 z-[80] w-[calc(100vw-2rem)] max-w-[340px]"
        >
          <motion.div
            data-win-skin={gameSkin.id}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, x: reduced ? 0 : 48, scale: reduced ? 1 : 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: reduced ? 0 : 44, scale: reduced ? 1 : 0.96 }}
            transition={{ duration: reduced ? 0.08 : 0.24, ease: [0.22, 1, 0.36, 1] }}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            onFocusCapture={() => setIsFocusedWithin(true)}
            onBlurCapture={handleCardBlurCapture}
            onClick={() => {
              if (phase === 'rolling') fastForwardToHold()
            }}
            className="pointer-events-auto relative overflow-hidden rounded-2xl p-[1.5px] shadow-2xl"
            style={{
              background: skinRingGradient,
              boxShadow: `0 14px 36px ${skinGlowColor}, 0 0 18px ${skinGlowColor}`,
            }}
          >
            <div
              className="relative overflow-hidden rounded-[15px] px-3 py-2.5 backdrop-blur-xl"
              style={{ background: skinCardBg }}
            >
              {gameSkin.id === 'trading-terminal' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-20"
                  style={{
                    backgroundImage:
                      'linear-gradient(to right, rgba(52,211,153,0.3) 1px, transparent 1px), linear-gradient(to bottom, rgba(52,211,153,0.3) 1px, transparent 1px)',
                    backgroundSize: '18px 18px',
                  }}
                />
              )}

              <div className="relative flex items-center gap-3">
                {/* Mini Heroine Cameo or Game-Family Emblem */}
                {resolvedMascotUrl && !mascotLoadFailed ? (
                  <div
                    data-testid="bigwin-live2d-cameo"
                    data-cameo-renderer="css-gpu"
                    className="relative flex h-[54px] w-[50px] shrink-0 items-end justify-center overflow-hidden rounded-xl border"
                    style={{
                      borderColor: `${skinAccentHex}99`,
                      background: `radial-gradient(ellipse at 50% 25%, ${skinAccentHex}48 0%, rgba(12, 14, 28, 0.94) 76%)`,
                      boxShadow: `0 0 16px ${skinGlowColor}`,
                    }}
                  >
                    <img
                      src={resolvedMascotUrl}
                      alt={`${gameTitle || gameSlug || 'Hero'} mini cameo`}
                      decoding="async"
                      onError={() => setMascotLoadFailed(true)}
                      className="max-h-[50px] max-w-[46px] select-none object-contain object-bottom"
                    />
                  </div>
                ) : (
                  <div
                    data-testid="bigwin-sovereign-crest"
                    aria-hidden="true"
                    className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-xl border"
                    style={{
                      borderColor: `${skinAccentHex}88`,
                      background: `radial-gradient(circle at 50% 35%, ${skinAccentHex}42 0%, rgba(10, 14, 26, 0.94) 75%)`,
                      boxShadow: `0 0 16px ${skinGlowColor}`,
                    }}
                  >
                    <SkinEmblemIcon
                      skinId={gameSkin.id}
                      className="h-5 w-5 drop-shadow-[0_0_8px_rgba(255,255,255,0.45)]"
                    />
                  </div>
                )}

                {/* Telemetry & Rolling Payout */}
                <div className="min-w-0 flex-1 text-left">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="truncate rounded-full border px-2 py-0.5 text-[9.5px] font-black uppercase tracking-[0.14em]"
                        style={{
                          borderColor: `${skinAccentHex}66`,
                          background: 'rgba(0, 0, 0, 0.48)',
                          color: skinAccentHex,
                        }}
                      >
                        {targetSpec.label} · {multBadgeText}
                      </span>
                      {isPaused && phase === 'holding' && (
                        <span
                          aria-label="Countdown paused"
                          className="inline-flex items-center gap-0.5 rounded-full bg-white/10 px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-wider text-slate-200"
                        >
                          <Pause className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        dismiss()
                      }}
                      aria-label="Dismiss win ribbon"
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-white/10 bg-black/40 text-slate-300 transition hover:bg-white/15 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <p className="mt-1 truncate text-[10.5px] font-extrabold uppercase tracking-[0.09em] text-slate-200">
                    {hitContext || gameSkin.showSubtitle || gameTitle || gameSkin.badgeLabel}
                  </p>

                  {hitSubdetail && (
                    <p className="truncate text-[10px] font-medium text-slate-300/85 tabular-nums">
                      {hitSubdetail}
                    </p>
                  )}

                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                    <p
                      className="bg-clip-text text-xl font-black leading-none text-transparent tabular-nums"
                      style={{ backgroundImage: visual.titleGradient }}
                    >
                      +{formatCredits(displayAmount)}
                    </p>

                    <div className="flex items-center gap-1">
                      {milestoneBanner && (
                        <button
                          type="button"
                          onClick={handleOpenBonusChest}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-300/50 bg-amber-400/20 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 transition hover:bg-amber-400/30"
                        >
                          <Gift className="h-3 w-3" />
                          <span>Chest</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleCopyHitCard}
                        aria-label={gameSkin.copyLabel ?? 'Copy hit card'}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2 py-1 text-[10px] font-bold text-slate-100 transition hover:border-white/35 hover:bg-white/20"
                      >
                        {copied ? (
                          <>
                            <Check className="h-3 w-3 text-[#00e701]" />
                            <span className="text-[#00e701]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveToFlexVault}
                        disabled={savedToVault}
                        aria-label={savedToVault ? 'Saved in Flex Vault' : 'Save to Flex Vault'}
                        title={savedToVault ? '✓ Saved in Vault' : 'Save to Flex Vault'}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                          savedToVault
                            ? 'border-[#00e701]/50 bg-[#00e701]/15 text-[#00e701]'
                            : 'border-amber-300/40 bg-amber-400/15 text-amber-100 hover:border-amber-300/70 hover:bg-amber-400/25'
                        }`}
                      >
                        {savedToVault ? (
                          <span>✓ Saved in Vault</span>
                        ) : (
                          <>
                            <Bookmark className="h-3 w-3" />
                            <span>Vault</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Post-rollup slim countdown bar (drains ONLY during hold, pauses on hover/focus) */}
              <span
                ref={holdBarRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] origin-left will-change-transform"
                style={{
                  background: skinBarGradient,
                  transform: 'scaleX(1)',
                }}
              />
            </div>
          </motion.div>
        </div>
      )}

      {visible && effectiveMode === 'center-modal' && (
        <motion.div
          key={`cinema-win-backdrop-${safeAmount}-${multiplier ?? 0}-${roundKey ?? ''}`}
          data-bigwin-mode="center-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.08 : 0.22 }}
          onClick={skipOrDismiss}
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/58 p-4 backdrop-blur-[3px]"
        >
          {/* Deterministic HTML5 Canvas Celebration Fountain */}
          {!reduced && (
            <canvas
              ref={canvasRef}
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-0 h-full w-full"
            />
          )}

          {/* Rotating Radial Sunbeams behind modal */}
          <div
            aria-hidden="true"
            className="gampo-sunbeam-spin pointer-events-none absolute z-[1] h-[460px] w-[460px] rounded-full opacity-45 blur-[1px]"
            style={{
              background: `repeating-conic-gradient(from 0deg, ${skinSunbeamHex}42 0deg 14deg, transparent 14deg 30deg)`,
              maskImage: 'radial-gradient(circle, rgba(0,0,0,0.92) 15%, transparent 70%)',
              WebkitMaskImage: 'radial-gradient(circle, rgba(0,0,0,0.92) 15%, transparent 70%)',
            }}
          />

          {/* Escalating Shockwave Pulse Ring on Tier-Up */}
          {!reduced && (
            <>
              <div
                key={`shockwave-${shockwaveKey}`}
                aria-hidden="true"
                className="gampo-shockwave-ring pointer-events-none absolute z-[2] h-64 w-64 rounded-full border-4"
                style={{
                  borderColor: skinShockwaveHex,
                  boxShadow: `0 0 36px ${skinGlowColor}`,
                }}
              />
              {gameSkin.secondaryShockwaveColor && (
                <div
                  key={`shockwave-secondary-${shockwaveKey}`}
                  aria-hidden="true"
                  className="gampo-shockwave-ring pointer-events-none absolute z-[2] h-80 w-80 rounded-full border-2 opacity-75"
                  style={{
                    borderColor: gameSkin.secondaryShockwaveColor,
                    animationDelay: '120ms',
                    boxShadow: `0 0 28px ${gameSkin.secondaryShockwaveColor}88`,
                  }}
                />
              )}
            </>
          )}

          <motion.div
            key={`win-card-${safeAmount}-${multiplier ?? 0}-${roundKey ?? ''}`}
            data-win-skin={gameSkin.id}
            data-bigwin-mode="center-modal"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: reduced ? 0 : 18, scale: reduced ? 1 : 0.86 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reduced ? 0 : -12, scale: reduced ? 1 : 0.94 }}
            transition={{ duration: reduced ? 0.08 : 0.28, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => {
              event.stopPropagation()
              skipOrDismiss()
            }}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            onFocusCapture={() => setIsFocusedWithin(true)}
            onBlurCapture={handleCardBlurCapture}
            className="relative z-10 w-full max-w-[460px] cursor-pointer select-none rounded-3xl p-[2px]"
            style={{
              background: skinRingGradient,
              boxShadow: `0 22px 64px ${skinGlowColor}, 0 0 32px ${skinGlowColor}`,
            }}
          >
            <div
              className="relative flex flex-col items-center overflow-hidden rounded-[22px] px-6 pb-5 pt-5 text-center backdrop-blur-xl"
              style={{ background: skinCardBg }}
            >
              {/* Theme-Specific Skin Accents inside Victory Card */}
              {gameSkin.id === 'game-show-studio' && (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 460 280"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 h-full w-full opacity-45"
                >
                  <polygon points="0,0 130,0 240,280 50,280" fill="url(#studio-beam-l)" />
                  <polygon points="460,0 330,0 220,280 410,280" fill="url(#studio-beam-r)" />
                  <defs>
                    <linearGradient id="studio-beam-l" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="studio-beam-r" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#e879f9" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#facc15" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                </svg>
              )}
              {gameSkin.id === 'trading-terminal' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-25"
                  style={{
                    backgroundImage:
                      'linear-gradient(to right, rgba(52,211,153,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(52,211,153,0.28) 1px, transparent 1px)',
                    backgroundSize: '22px 22px',
                  }}
                />
              )}
              {gameSkin.id === 'anime-slot' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2 rounded-2xl border opacity-45"
                  style={{
                    borderColor: `${skinAccentHex}66`,
                    boxShadow: `inset 0 0 28px ${skinGlowColor}`,
                  }}
                />
              )}
              {gameSkin.id === 'arena-ko' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-45"
                  style={{
                    background:
                      'radial-gradient(circle at 12% 10%, rgba(255, 87, 34, 0.55) 0%, transparent 40%), radial-gradient(circle at 88% 10%, rgba(251, 191, 36, 0.45) 0%, transparent 40%)',
                  }}
                />
              )}
              {gameSkin.id === 'olympus-thunder' && (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 400 220"
                  className="pointer-events-none absolute inset-0 h-full w-full opacity-55"
                >
                  <path
                    d="M28 12 L16 68 L36 68 L20 128"
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M372 16 L384 72 L364 72 L380 132"
                    fill="none"
                    stroke="#fbcd5b"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
              {gameSkin.id === 'western-saloon' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2 rounded-2xl border border-dashed border-amber-300/35"
                />
              )}
              {gameSkin.id === 'cs2-tactical' && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-2.5">
                  <span className="absolute left-0 top-0 h-4 w-4 border-l-2 border-t-2 border-rose-400/85" />
                  <span className="absolute right-0 top-0 h-4 w-4 border-r-2 border-t-2 border-cyan-400/85" />
                  <span className="absolute bottom-0 left-0 h-4 w-4 border-b-2 border-l-2 border-amber-400/85" />
                  <span className="absolute bottom-0 right-0 h-4 w-4 border-b-2 border-r-2 border-rose-400/85" />
                </div>
              )}
              {gameSkin.id === 'velvet-table' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2 rounded-2xl border border-emerald-300/30 shadow-[inset_0_0_26px_rgba(16,185,129,0.24)]"
                />
              )}
              {gameSkin.id === 'arcade-original' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-20"
                  style={{
                    backgroundImage:
                      'radial-gradient(circle at 18% 14%, rgba(34, 211, 238, 0.7) 0%, transparent 32%), radial-gradient(circle at 82% 16%, rgba(168, 85, 247, 0.65) 0%, transparent 34%)',
                  }}
                />
              )}

              {/* Close button */}
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  dismiss()
                }}
                aria-label="Dismiss win banner"
                className="absolute right-3 top-3 z-20 grid h-8 w-8 place-items-center rounded-xl border border-white/10 bg-black/40 text-slate-300 transition hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>

              {/* Top Skin Header Pill (ON AIR / EXECUTION RECEIPT / VIP SALON / etc.) */}
              {gameSkin.headerPill && (
                <div className="relative z-10 mb-3 flex flex-wrap items-center justify-center gap-1.5">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.18em]"
                    style={{
                      borderColor:
                        gameSkin.id === 'game-show-studio'
                          ? 'rgba(244, 63, 94, 0.6)'
                          : `${skinAccentHex}66`,
                      background:
                        gameSkin.id === 'game-show-studio'
                          ? 'rgba(244, 63, 94, 0.18)'
                          : 'rgba(0, 0, 0, 0.45)',
                      color:
                        gameSkin.id === 'game-show-studio' ? '#fda4af' : skinAccentHex,
                    }}
                  >
                    {gameSkin.id === 'game-show-studio' && (
                      <span className="h-1.5 w-1.5 rounded-full bg-rose-400 shadow-[0_0_8px_#fb7185]" />
                    )}
                    {gameSkin.id === 'trading-terminal' && (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                    )}
                    {gameSkin.headerPill}
                  </span>
                </div>
              )}

              {/* Centered Victory Emblem Stage: Glowing Circular/Portrait Studio Crest (when Heroine Cameo shown) or Wide Metallic Trophy Medallion */}
              <div className="relative z-10 mb-3 flex items-center justify-center">
                {resolvedMascotUrl && !mascotLoadFailed ? (
                  <div className="relative flex items-center justify-center">
                    {/* Ambient radial starlight glow */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute h-[132px] w-[132px] rounded-full blur-xl opacity-75"
                      style={{
                        background: `radial-gradient(circle, ${skinAccentHex}66 0%, ${activeSpec.accentHex}33 55%, transparent 78%)`,
                      }}
                    />

                    {/* Outer crisp rotating starlight orbit ring (2D plane rotation — never collapses edge-on) */}
                    <div
                      aria-hidden="true"
                      className={
                        reduced
                          ? 'pointer-events-none absolute h-[126px] w-[126px] rounded-full border border-dashed opacity-70'
                          : 'gampo-sunbeam-spin pointer-events-none absolute h-[126px] w-[126px] rounded-full border border-dashed opacity-80'
                      }
                      style={{
                        borderColor: `${skinAccentHex}cc`,
                        boxShadow: `0 0 20px ${skinGlowColor}`,
                      }}
                    />

                    {/* Pulsing secondary starlight halo ring */}
                    <motion.div
                      aria-hidden="true"
                      animate={
                        reduced
                          ? undefined
                          : { scale: [0.97, 1.05, 0.97], opacity: [0.55, 0.95, 0.55] }
                      }
                      transition={
                        reduced
                          ? undefined
                          : { duration: 2.2, repeat: Infinity, ease: 'easeInOut' }
                      }
                      className="pointer-events-none absolute h-[118px] w-[118px] rounded-full border"
                      style={{
                        borderColor: 'rgba(255, 243, 191, 0.72)',
                        boxShadow: `0 0 24px ${skinAccentHex}77`,
                      }}
                    />

                    {/* Centered Heroine Portrait Studio Crest */}
                    <div
                      data-testid="bigwin-live2d-cameo"
                      data-cameo-renderer="css-gpu"
                      className="relative flex h-[112px] w-[112px] shrink-0 items-end justify-center overflow-hidden rounded-full border-2 shadow-2xl"
                      style={{
                        borderColor: '#fff3bf',
                        background: `radial-gradient(circle at 50% 24%, ${skinAccentHex}5c 0%, rgba(18, 16, 40, 0.94) 74%)`,
                        boxShadow: `0 0 34px ${skinGlowColor}, inset 0 2px 10px rgba(255,255,255,0.42), inset 0 -6px 14px rgba(0,0,0,0.45)`,
                      }}
                    >
                      <div
                        aria-hidden="true"
                        className={
                          reduced
                            ? 'pointer-events-none absolute -inset-6 opacity-45'
                            : 'gampo-sunbeam-spin pointer-events-none absolute -inset-6 opacity-55'
                        }
                        style={{
                          background:
                            'repeating-conic-gradient(from 0deg, rgba(255, 212, 59, 0.36) 0deg 15deg, transparent 15deg 34deg)',
                          maskImage: 'radial-gradient(circle, rgba(0,0,0,0.95) 18%, transparent 72%)',
                          WebkitMaskImage:
                            'radial-gradient(circle, rgba(0,0,0,0.95) 18%, transparent 72%)',
                        }}
                      />

                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-2 top-0 h-full opacity-55"
                        style={{
                          background: `linear-gradient(180deg, rgba(255, 243, 191, 0.44) 0%, ${skinAccentHex}24 58%, transparent 96%)`,
                          clipPath: 'polygon(26% 0%, 74% 0%, 96% 100%, 4% 100%)',
                        }}
                      />

                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-1.5 h-2.5 w-[72%] rounded-full blur-[2px]"
                        style={{
                          background: `radial-gradient(ellipse at center, rgba(255, 243, 191, 0.92) 0%, ${skinAccentHex}88 55%, transparent 100%)`,
                        }}
                      />

                      <motion.img
                        src={resolvedMascotUrl}
                        alt={`${gameTitle || gameSlug || 'Hero'} victory cameo`}
                        decoding="async"
                        onError={() => setMascotLoadFailed(true)}
                        initial={reduced ? false : { scale: 0.76, y: 12, opacity: 0 }}
                        animate={
                          reduced
                            ? { scale: 1, y: 0, opacity: 1 }
                            : {
                                opacity: 1,
                                y: [0, -6, 0, -4, 0],
                                scale: [1.02, 1.08, 1.01, 1.06, 1.02],
                                rotate: [0, -2, 1, -1.5, 0],
                              }
                        }
                        transition={
                          reduced
                            ? { duration: 0.1 }
                            : {
                                opacity: { duration: 0.2 },
                                y: { duration: 0.96, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                                scale: { duration: 0.96, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                                rotate: { duration: 0.96, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                              }
                        }
                        className="relative z-10 max-h-[100px] max-w-[92px] select-none object-contain object-bottom will-change-transform"
                        style={{
                          filter: `drop-shadow(0 0 12px rgba(255, 212, 59, 0.85)) drop-shadow(0 0 6px ${skinAccentHex})`,
                        }}
                      />

                      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
                        {CAMEO_SPARKLES.map((sparkle, idx) => (
                          <span
                            key={idx}
                            className="absolute rounded-full"
                            style={{
                              left: sparkle.left,
                              bottom: sparkle.bottom,
                              width: `${sparkle.sizePx}px`,
                              height: `${sparkle.sizePx}px`,
                              backgroundColor: sparkle.isGold ? '#fff3bf' : skinAccentHex,
                              boxShadow: sparkle.isGold
                                ? '0 0 6px #ffd43b, 0 0 2px #ffffff'
                                : `0 0 6px ${skinAccentHex}`,
                              opacity: reduced ? 0.72 : undefined,
                              animation: reduced
                                ? undefined
                                : `gampo-spark-rise ${sparkle.durationSec}s ease-out ${sparkle.delaySec}s infinite`,
                            }}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Docked Tier Emblem Crest Pin (always flat & crisp — zero edge-on sliver) */}
                    <div
                      aria-hidden="true"
                      className="absolute -bottom-1 -right-1 z-30 grid h-8 w-8 place-items-center rounded-full border-2 shadow-xl"
                      style={{
                        borderColor: '#fff9db',
                        background: visual.medallionBg,
                        boxShadow: `0 0 16px ${visual.glowColor}, inset 0 1px 3px rgba(255,255,255,0.65)`,
                      }}
                    >
                      <TierIcon className="h-4 w-4 text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]" />
                    </div>
                  </div>
                ) : (
                  <div
                    data-testid="bigwin-sovereign-crest"
                    aria-hidden="true"
                    className="relative flex h-[108px] w-[108px] shrink-0 items-center justify-center"
                  >
                    {/* Soft metallic aura */}
                    <div
                      className="pointer-events-none absolute inset-0 rounded-full blur-xl opacity-80"
                      style={{
                        background: `radial-gradient(circle, ${activeSpec.accentHex}70 0%, ${skinAccentHex}35 55%, transparent 78%)`,
                      }}
                    />

                    {/* Outer 2D filigree starlight ring */}
                    <div
                      className={
                        reduced
                          ? 'pointer-events-none absolute inset-0 rounded-full border border-dashed opacity-75'
                          : 'gampo-sunbeam-spin pointer-events-none absolute inset-0 rounded-full border border-dashed opacity-85'
                      }
                      style={{
                        borderColor: `${skinAccentHex}bb`,
                        boxShadow: `0 0 18px ${skinGlowColor}`,
                      }}
                    />

                    {/* Wide Crisp Metallic Trophy Medallion with Gentle Specular Shimmer */}
                    <div
                      className="relative grid h-[88px] w-[88px] place-items-center overflow-hidden rounded-full border-2 shadow-2xl"
                      style={{
                        borderColor: '#fff9db',
                        background: visual.medallionBg,
                        boxShadow: `0 0 30px ${visual.glowColor}, inset 0 3px 8px rgba(255,255,255,0.7), inset 0 -6px 12px rgba(0,0,0,0.48)`,
                      }}
                    >
                      {/* Gentle subtle specular shimmer sweep across face */}
                      {!reduced && (
                        <motion.div
                          aria-hidden="true"
                          animate={{ x: ['-140%', '160%'] }}
                          transition={{
                            duration: 2.8,
                            repeat: Infinity,
                            repeatDelay: 1.4,
                            ease: 'easeInOut',
                          }}
                          className="pointer-events-none absolute inset-y-0 w-10 -skew-x-20 opacity-55"
                          style={{
                            background:
                              'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.75) 50%, transparent 100%)',
                          }}
                        />
                      )}

                      <div className="relative z-10 grid h-[68px] w-[68px] place-items-center rounded-full border border-white/50 bg-black/22 shadow-inner">
                        <TierIcon className="h-8 w-8 text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)]" />
                      </div>
                    </div>

                    {/* Studio / Tier Family Ribbon Pill */}
                    <span
                      className="absolute -bottom-1.5 z-20 inline-flex items-center gap-1 rounded-full border bg-slate-950/92 px-2.5 py-0.5 text-[8.5px] font-black uppercase tracking-[0.16em] shadow-lg"
                      style={{
                        borderColor: `${skinAccentHex}99`,
                        color: '#fff3bf',
                      }}
                    >
                      <SkinEmblemIcon skinId={gameSkin.id} className="h-2.5 w-2.5" />
                      {gameSkin.id === 'trading-terminal'
                        ? 'VERIFIED'
                        : gameSkin.id === 'game-show-studio'
                          ? 'STUDIO'
                          : gameSkin.id === 'cs2-tactical'
                            ? 'COVERT'
                            : gameSkin.id === 'arcade-original'
                              ? 'ARCADE'
                              : 'VIP'}
                    </span>
                  </div>
                )}
              </div>

              {/* Game Title + Skin Badge + Multiplier */}
              <div className="relative z-10 flex flex-wrap items-center justify-center gap-2">
                {gameTitle && (
                  <span className="rounded-full border border-white/15 bg-black/45 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-200">
                    {gameTitle}
                  </span>
                )}
                <span
                  className="rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.16em]"
                  style={{
                    borderColor: `${skinAccentHex}66`,
                    background: 'rgba(0, 0, 0, 0.42)',
                    color: skinAccentHex,
                  }}
                >
                  {gameSkin.showSubtitle ?? gameSkin.badgeLabel}
                </span>
                {multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0 && (
                  <span className="rounded-full border border-amber-300/45 bg-amber-400/15 px-2.5 py-0.5 text-xs font-black text-amber-200 tabular-nums">
                    {multiplier.toFixed(2)}×
                  </span>
                )}
              </div>

              {/* Tier Headline */}
              <h2
                className="relative z-10 mt-1.5 bg-clip-text text-4xl font-black tracking-tight text-transparent sm:text-5xl"
                style={{
                  backgroundImage: visual.titleGradient,
                  filter: `drop-shadow(0 4px 14px ${visual.glowColor})`,
                }}
              >
                {activeSpec.label}
              </h2>

              {/* Contextual Hit Telemetry Strip (Trading PnL Receipt or Game Hit Context) */}
              {(hitContext || hitSubdetail) && (
                <div
                  className={`relative z-10 mt-2.5 w-full rounded-xl border px-3.5 py-2 ${
                    gameSkin.id === 'trading-terminal'
                      ? 'border-emerald-400/35 bg-slate-950/85 font-mono text-left'
                      : 'border-white/12 bg-black/38 text-center'
                  }`}
                >
                  {hitContext && (
                    <p
                      className="text-[11px] font-black uppercase tracking-[0.12em]"
                      style={{ color: skinAccentHex }}
                    >
                      {hitContext}
                    </p>
                  )}
                  {hitSubdetail && (
                    <p className="mt-0.5 text-[11px] font-semibold text-slate-200/90 tabular-nums">
                      {hitSubdetail}
                    </p>
                  )}
                </div>
              )}

              {/* Smooth Rolling GC Odometer */}
              <div className="relative z-10 mt-3 w-full rounded-2xl border border-white/15 bg-black/52 px-5 py-2.5 shadow-inner">
                <p
                  className="bg-clip-text text-3xl font-black leading-none text-transparent tabular-nums sm:text-4xl"
                  style={{ backgroundImage: visual.titleGradient }}
                >
                  +{formatCredits(displayAmount)}
                </p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                  Virtual Practice Credits
                </p>
              </div>

              {/* Custom Milestone Reward Banner for MEGA / SUPER / EPIC */}
              {milestoneBanner && (
                <div
                  className="relative z-10 mt-3 w-full rounded-2xl border px-3.5 py-2.5 text-left shadow-lg"
                  style={{
                    borderColor: `${targetSpec.accentHex}66`,
                    background:
                      'linear-gradient(135deg, rgba(15, 23, 42, 0.90) 0%, rgba(30, 27, 46, 0.86) 100%)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em]"
                      style={{ color: targetSpec.accentHex }}
                    >
                      <Award className="h-3.5 w-3.5" />
                      MILESTONE REWARD UNLOCKED
                    </span>
                    {milestoneBanner.relicTitle && (
                      <span className="rounded-full border border-amber-300/45 bg-amber-400/20 px-2 py-0.5 text-[10px] font-black text-amber-200">
                        {milestoneBanner.relicTitle}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-extrabold tabular-nums">
                    {milestoneBanner.bonusGc > 0 && (
                      <span className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                        +{milestoneBanner.bonusGc.toLocaleString('en-US')} GC Bonus Drop
                      </span>
                    )}
                    {milestoneBanner.bonusVipXp > 0 && (
                      <span className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-sky-200">
                        +{milestoneBanner.bonusVipXp.toLocaleString('en-US')} VIP XP
                      </span>
                    )}
                  </div>
                  {(targetSpec.tier === 'mega' ||
                    targetSpec.tier === 'super' ||
                    targetSpec.tier === 'epic') && (
                    <button
                      type="button"
                      onClick={handleOpenBonusChest}
                      className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-black uppercase tracking-[0.12em] text-slate-950 shadow-lg transition hover:scale-[1.02] hover:brightness-110 active:scale-[0.98]"
                      style={{
                        borderColor: '#fff3bf',
                        background: `linear-gradient(135deg, #fff3bf 0%, ${targetSpec.accentHex} 55%, ${targetSpec.secondaryHex} 100%)`,
                        boxShadow: `0 0 24px ${targetSpec.accentHex}75, inset 0 1px 0 rgba(255,255,255,0.65)`,
                      }}
                    >
                      <Gift className="h-4 w-4 shrink-0" />
                      <span>
                        OPEN BONUS REWARD CHEST (+
                        {(milestoneBanner.bonusGc || targetSpec.bonusGcDrop).toLocaleString('en-US')} GC)
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Actions: Copy Hit Card + Save to Flex Vault + Collect & Continue (for 25x+ / Mega+) or Skip/Hold status */}
              <div className="relative z-10 mt-3.5 flex w-full flex-col gap-2">
                <div className="flex w-full flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyHitCard}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-[11px] font-bold text-slate-100 transition hover:border-white/35 hover:bg-white/18"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#00e701]" />
                        <span className="text-[#00e701]">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>{gameSkin.copyLabel ?? 'Copy Hit Card'}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveToFlexVault}
                    disabled={savedToVault}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-[11px] font-bold transition ${
                      savedToVault
                        ? 'border-[#00e701]/55 bg-[#00e701]/15 text-[#00e701]'
                        : 'border-amber-300/45 bg-amber-400/15 text-amber-100 hover:border-amber-300/75 hover:bg-amber-400/25'
                    }`}
                  >
                    {savedToVault ? (
                      <span>✓ Saved in Vault</span>
                    ) : (
                      <>
                        <Bookmark className="h-3.5 w-3.5" />
                        <span>Save to Flex Vault</span>
                      </>
                    )}
                  </button>
                </div>

                {timing.requiresCollectCta ? (
                  <button
                    type="button"
                    onClick={handleCollectAndContinue}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-300/60 bg-gradient-to-r from-[#00c74d] to-[#00e701] px-4 py-2 text-xs font-black uppercase tracking-[0.12em] text-slate-950 shadow-[0_0_20px_rgba(0,231,1,0.35)] transition hover:brightness-110 active:scale-[0.98]"
                  >
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                    <span>Collect &amp; Continue</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center justify-center gap-1 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-300/85">
                    {phase === 'rolling' ? (
                      'Click or Space to skip'
                    ) : isPaused ? (
                      <>
                        <Pause className="h-3 w-3 text-amber-300" />
                        <span className="text-amber-200">Hold Paused</span>
                      </>
                    ) : (
                      'Click or Space to continue'
                    )}
                  </span>
                )}
              </div>

              {timing.requiresCollectCta && isPaused && phase === 'holding' && (
                <p className="relative z-10 mt-1.5 inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-[0.14em] text-amber-200/90">
                  <Pause className="h-2.5 w-2.5" />
                  <span>Auto-close paused while hovering</span>
                </p>
              )}

              {/* Post-rollup countdown hairline (stays full while rolling, drains smoothly during hold, pauses on hover/focus) */}
              <span
                ref={holdBarRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] origin-left will-change-transform"
                style={{
                  background: skinBarGradient,
                  transform: 'scaleX(1)',
                }}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
