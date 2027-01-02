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
  Play,
  Radio,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { triggerHaptic } from '../core/haptics'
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
import { spinReplayStore } from '../core/spinReplayStore'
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
  /** Optional deterministic replay ID (from spinReplayStore) enabling 1-click "Replay Spin" */
  replayId?: string
  /** Optional handler invoked when the user clicks "Replay Spin" */
  onReplaySpin?: (replayId?: string) => void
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
  crestGradient: string
  crestRimHex: string
  crestEdgeHex: string
  crestShadowHex: string
  flashHex: string
  glowColor: string
  badgeBg: string
  barGradient: string
  medallionBg: string
  particleCount: number
  gemHex: string
  icon: typeof Sparkles
}

type TheatricalCrestTier = WinCelebrationTier | 'max'

const TIER_ORDER: readonly WinCelebrationTier[] = ['nice', 'big', 'mega', 'super', 'epic']
const THEATRICAL_CREST_ORDER: readonly TheatricalCrestTier[] = [
  'nice',
  'big',
  'mega',
  'super',
  'epic',
  'max',
]
const MAX_WIN_MULTIPLIER_THRESHOLD = 500

// All 29 slot mascots that ship dedicated celebratory `-win.webp` artwork (100% 29/29 parity)
const ASSET_CACHE_BUST = '?v=2120'
const KNOWN_WIN_POSE_MASCOT_SLUGS = new Set<string>([
  'bars',
  'bass-bayou',
  'bassline-bonus',
  'blue-samurai',
  'celestial-princess',
  'coop-cluck',
  'cyber-kitsune',
  'dragons-fortune',
  'dust-rail',
  'forge-anvil',
  'gates-ascent',
  'ghostblade-strike',
  'gummy-drops',
  'iron-fist',
  'mansion-megaways',
  'miko-spirit',
  'mummy-cascade',
  'phoenix-megaways',
  'river-catcher',
  'scarab-spin',
  'storm-banner',
  'tome-of-life',
  'trinity-amethyst',
  'trinity-ruby',
  'trinity-sapphire',
  'valkyrie-frost',
  'vault-rush',
  'wanted-revelation',
  'zeus-vs-hades',
  'crimson-empress',
  'neon-siren-2099',
  'astral-valkyrie',
  'sakura-phantom',
  'prism-pop',
  'obsidian-shatter',
  'jade-qipao-ways',
])

function resolveMascotCandidates(rawUrl: string | null): { primary: string | null; fallback: string | null } {
  if (!rawUrl) return { primary: null, fallback: null }
  const trimmed = rawUrl.trim()
  if (!trimmed) return { primary: null, fallback: null }
  const withVersion = trimmed.includes('?') ? trimmed : `${trimmed}${ASSET_CACHE_BUST}`
  const qIndex = withVersion.indexOf('?')
  const pathPart = qIndex >= 0 ? withVersion.slice(0, qIndex) : withVersion
  const queryPart = qIndex >= 0 ? withVersion.slice(qIndex) : ''

  // Already a `-win.webp` asset: provide base `.webp` as safe fallback
  const winMatch = pathPart.match(/^(.*\/)([a-z0-9-]+)-win\.webp$/i)
  if (winMatch) {
    const [, prefix, slug] = winMatch
    return {
      primary: withVersion,
      fallback: `${prefix}${slug}.webp${queryPart}`,
    }
  }

  // Known flagship mascot `.webp` -> auto-upgrade to `-win.webp` with graceful fallback to original
  const baseMatch = pathPart.match(/^(.*\/)([a-z0-9-]+)\.webp$/i)
  if (baseMatch) {
    const [, prefix, slug] = baseMatch
    if (KNOWN_WIN_POSE_MASCOT_SLUGS.has(slug.toLowerCase())) {
      return {
        primary: `${prefix}${slug}-win.webp${queryPart}`,
        fallback: withVersion,
      }
    }
  }

  return { primary: withVersion, fallback: null }
}

function classifyTheatricalCrestTier(multiplier: number): TheatricalCrestTier {
  if (Number.isFinite(multiplier) && multiplier >= MAX_WIN_MULTIPLIER_THRESHOLD) {
    return 'max'
  }
  const spec = classifyWinTier(multiplier)
  return spec?.tier ?? 'nice'
}

function labelForTheatricalCrest(tier: TheatricalCrestTier): string {
  if (tier === 'max') return 'MAX WIN'
  return specForTier(tier).label
}

const TIER_VISUALS: Record<TheatricalCrestTier, TierVisualTheme> = {
  nice: {
    sublabel: 'CLEAN HIT',
    ringGradient: 'linear-gradient(135deg, #00e701 0%, #4ade80 55%, #10b981 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(0, 231, 1, 0.20) 0%, rgba(12, 24, 34, 0.96) 65%)',
    titleGradient: 'linear-gradient(180deg, #ffffff 0%, #d1fae5 42%, #00e701 100%)',
    crestGradient: 'linear-gradient(180deg, #123c2c 0%, #072219 52%, #04140e 100%)',
    crestRimHex: '#86efac',
    crestEdgeHex: '#00e701',
    crestShadowHex: '#03361c',
    flashHex: '#00e701',
    glowColor: 'rgba(0, 231, 1, 0.45)',
    badgeBg: 'rgba(0, 231, 1, 0.16)',
    barGradient: 'linear-gradient(90deg, #00c74d 0%, #00e701 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #dcfce7 0%, #22c55e 45%, #065f46 100%)',
    particleCount: 30,
    gemHex: '#00e701',
    icon: Sparkles,
  },
  big: {
    sublabel: 'GOLDEN HIT',
    ringGradient: 'linear-gradient(135deg, #fff3bf 0%, #ffd43b 48%, #f59f00 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(255, 212, 59, 0.24) 0%, rgba(22, 17, 9, 0.96) 65%)',
    titleGradient: 'linear-gradient(180deg, #fffef0 0%, #ffe066 44%, #f59f00 100%)',
    crestGradient: 'linear-gradient(180deg, #623b08 0%, #3a1f04 54%, #211002 100%)',
    crestRimHex: '#fff3bf',
    crestEdgeHex: '#ffd43b',
    crestShadowHex: '#4e2400',
    flashHex: '#ffd43b',
    glowColor: 'rgba(255, 212, 59, 0.58)',
    badgeBg: 'rgba(255, 212, 59, 0.18)',
    barGradient: 'linear-gradient(90deg, #f59f00 0%, #ffd43b 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #fff9db 0%, #ffd43b 45%, #b45309 100%)',
    particleCount: 48,
    gemHex: '#ffd43b',
    icon: Trophy,
  },
  mega: {
    sublabel: 'BLAZING STREAK',
    ringGradient: 'linear-gradient(135deg, #fff3bf 0%, #ff922b 50%, #e8590c 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(255, 146, 43, 0.28) 0%, rgba(28, 12, 7, 0.96) 65%)',
    titleGradient: 'linear-gradient(180deg, #fff8db 0%, #ffb347 46%, #e8590c 100%)',
    crestGradient: 'linear-gradient(180deg, #74270a 0%, #451305 52%, #240802 100%)',
    crestRimHex: '#ffe8a3',
    crestEdgeHex: '#ff922b',
    crestShadowHex: '#591602',
    flashHex: '#ff922b',
    glowColor: 'rgba(255, 146, 43, 0.64)',
    badgeBg: 'rgba(255, 146, 43, 0.20)',
    barGradient: 'linear-gradient(90deg, #e8590c 0%, #ffd43b 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #fff3bf 0%, #ff922b 45%, #9a3412 100%)',
    particleCount: 64,
    gemHex: '#ff922b',
    icon: Crown,
  },
  super: {
    sublabel: 'ELECTRIC SURGE',
    ringGradient: 'linear-gradient(135deg, #00e701 0%, #f06595 52%, #ae3ec9 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(240, 101, 149, 0.28) 0%, rgba(22, 10, 28, 0.96) 65%)',
    titleGradient: 'linear-gradient(180deg, #fff5fa 0%, #f9a8d4 40%, #f06595 72%, #c026d3 100%)',
    crestGradient: 'linear-gradient(180deg, #5e1449 0%, #36092c 52%, #1d0418 100%)',
    crestRimHex: '#fbcfe8',
    crestEdgeHex: '#f06595',
    crestShadowHex: '#4a0732',
    flashHex: '#f06595',
    glowColor: 'rgba(240, 101, 149, 0.68)',
    badgeBg: 'rgba(240, 101, 149, 0.20)',
    barGradient: 'linear-gradient(90deg, #00e701 0%, #f06595 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #fce7f3 0%, #f06595 44%, #86198f 100%)',
    particleCount: 80,
    gemHex: '#f06595',
    icon: Gem,
  },
  epic: {
    sublabel: 'MYTHIC SOVEREIGN',
    ringGradient: 'linear-gradient(135deg, #ffffff 0%, #99e9f2 30%, #ffd43b 65%, #ff6b6b 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(153, 233, 242, 0.30) 0%, rgba(10, 14, 32, 0.97) 65%)',
    titleGradient: 'linear-gradient(180deg, #ffffff 0%, #a5f3fc 36%, #ffd43b 70%, #fb7185 100%)',
    crestGradient: 'linear-gradient(180deg, #163a5f 0%, #101f44 52%, #090e26 100%)',
    crestRimHex: '#cffafe',
    crestEdgeHex: '#38bdf8',
    crestShadowHex: '#0b2244',
    flashHex: '#67e8f9',
    glowColor: 'rgba(103, 232, 249, 0.72)',
    badgeBg: 'rgba(153, 233, 242, 0.22)',
    barGradient: 'linear-gradient(90deg, #99e9f2 0%, #ffd43b 50%, #ff6b6b 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #ffffff 0%, #67e8f9 36%, #f59e0b 72%, #991b1b 100%)',
    particleCount: 96,
    gemHex: '#99e9f2',
    icon: Flame,
  },
  max: {
    sublabel: 'LEGENDARY MAX CAP',
    ringGradient: 'linear-gradient(135deg, #ffffff 0%, #fef08a 26%, #f472b6 54%, #38bdf8 80%, #ffffff 100%)',
    cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(254, 240, 138, 0.34) 0%, rgba(16, 10, 34, 0.97) 66%)',
    titleGradient: 'linear-gradient(180deg, #ffffff 0%, #fef08a 34%, #f472b6 66%, #38bdf8 100%)',
    crestGradient: 'linear-gradient(180deg, #4b1d5e 0%, #240c3d 48%, #100722 100%)',
    crestRimHex: '#ffffff',
    crestEdgeHex: '#fde047',
    crestShadowHex: '#3b0764',
    flashHex: '#fef08a',
    glowColor: 'rgba(254, 240, 138, 0.78)',
    badgeBg: 'rgba(254, 240, 138, 0.24)',
    barGradient: 'linear-gradient(90deg, #38bdf8 0%, #f472b6 50%, #fde047 100%)',
    medallionBg: 'radial-gradient(circle at 30% 25%, #ffffff 0%, #fef08a 34%, #f472b6 68%, #4c1d95 100%)',
    particleCount: 112,
    gemHex: '#fef08a',
    icon: Crown,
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
  'sky-blimp': 'SKY BLIMP ALTITUDE SHOW',
  skyblimp: 'SKY BLIMP ALTITUDE SHOW',
  'sky-blimp-live': 'SKY BLIMP ALTITUDE SHOW',
  'derby-live': 'CYBER DERBY PHOTO FINISH',
  derbylive: 'CYBER DERBY PHOTO FINISH',
  'cyber-derby': 'CYBER DERBY PHOTO FINISH',
  'horse-racing': 'CYBER DERBY PHOTO FINISH',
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
  'craps-live',
  'craps',
  'crapslive',
  'craps-underground',
  'lightning-dice',
  'lightningdice',
  'ultimate-holdem',
  'ultimateholdem',
  'uth',
  'mahjong-vip',
  'mahjong',
  'mahjongvip',
  'macau-mahjong',
  'baccarat-squeeze',
  'baccaratsqueeze',
  'squeeze-baccarat',
  'three-card-poker',
  'threecardpoker',
  '3-card-poker',
  '3cp',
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
  'skin-roulette',
  'skinroulette',
  'cs2-skin-roulette',
  'roulette-x14',
  'skin-jackpot',
  'skinjackpot',
  'cs2-jackpot',
  'skin-coinflip',
  'skincoinflip',
  'cs2-coinflip',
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

  // 1. TV Game Show Broadcast Studio (10 live show titles)
  if (Object.prototype.hasOwnProperty.call(GAME_SHOW_SUBTITLES, slug)) {
    const isSkyBlimp = slug === 'sky-blimp' || slug === 'skyblimp' || slug === 'sky-blimp-live'
    const isDerbyLive = slug === 'derby-live' || slug === 'derbylive' || slug === 'cyber-derby' || slug === 'horse-racing'
    return {
      id: 'game-show-studio',
      headerPill: isDerbyLive ? 'PHOTO FINISH · DERBY WINNER' : 'ON AIR · LIVE STUDIO HIT',
      showSubtitle: GAME_SHOW_SUBTITLES[slug],
      badgeLabel: isDerbyLive ? 'DERBY PHOTO FINISH' : 'LIVE STUDIO HIT',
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
      ...(isSkyBlimp || isDerbyLive ? { defaultMascotUrl: '/assets/games/hosts/host-gameshow-win.webp' } : {}),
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
  if (slug === 'zeus-vs-hades' || slug === 'zeusvshades' || slug === 'zeus-hades') {
    const tpl = SLOT_TEMPLATES['zeus-vs-hades']
    return {
      id: 'olympus-thunder',
      headerPill: 'ZEUS VS HADES REALM CLASH',
      showSubtitle: tpl.mechanicShortBadge,
      badgeLabel: 'REALM VS DUEL',
      ringGradient: 'linear-gradient(135deg, #38bdf8 0%, #fde047 50%, #f97316 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(56, 189, 248, 0.30) 0%, rgba(249, 115, 22, 0.16) 40%, rgba(10, 14, 30, 0.97) 70%)',
      barGradient: 'linear-gradient(90deg, #0284c7 0%, #38bdf8 46%, #f97316 100%)',
      sunbeamColor: '#38bdf8',
      shockwaveColor: '#38bdf8',
      secondaryShockwaveColor: '#f97316',
      glowColor: 'rgba(56, 189, 248, 0.66)',
      gemHex: '#38bdf8',
      accentHex: '#38bdf8',
      defaultMascotUrl: '/assets/games/slots/mascots/zeus-vs-hades-win.webp',
      particleStyle: 'olympus-lightning',
    }
  }
  if (slug === 'cyber-kitsune' || slug === 'cyberkitsune' || slug === 'kitsune') {
    const tpl = SLOT_TEMPLATES['cyber-kitsune']
    return {
      id: 'anime-slot',
      headerPill: 'NEO-TOKYO 9-TAIL SLASH',
      showSubtitle: tpl.mechanicShortBadge,
      badgeLabel: '9-TAIL SLASH',
      ringGradient: 'linear-gradient(135deg, #ffe4e6 0%, #f43f5e 48%, #22d3ee 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(244, 63, 94, 0.34) 0%, rgba(34, 211, 238, 0.14) 40%, rgba(14, 8, 28, 0.97) 72%)',
      barGradient: 'linear-gradient(90deg, #f43f5e 0%, #ec4899 52%, #22d3ee 100%)',
      sunbeamColor: '#f43f5e',
      shockwaveColor: '#f43f5e',
      secondaryShockwaveColor: '#22d3ee',
      glowColor: 'rgba(244, 63, 94, 0.66)',
      gemHex: '#f43f5e',
      accentHex: '#f43f5e',
      defaultMascotUrl: '/assets/games/slots/mascots/cyber-kitsune-win.webp',
      particleStyle: 'anime-sparkles',
    }
  }
  if (slug === 'valkyrie-frost' || slug === 'valkyriefrost' || slug === 'frost-throne') {
    const tpl = SLOT_TEMPLATES['valkyrie-frost']
    return {
      id: 'anime-slot',
      headerPill: "VALKYRIE'S FROST THRONE",
      showSubtitle: tpl.mechanicShortBadge,
      badgeLabel: 'FROST VAULT',
      ringGradient: 'linear-gradient(135deg, #f0f9ff 0%, #38bdf8 48%, #818cf8 100%)',
      cardBg:
        'radial-gradient(ellipse at 50% 0%, rgba(56, 189, 248, 0.34) 0%, rgba(129, 140, 248, 0.14) 40%, rgba(8, 16, 32, 0.97) 72%)',
      barGradient: 'linear-gradient(90deg, #0284c7 0%, #38bdf8 52%, #e0f2fe 100%)',
      sunbeamColor: '#38bdf8',
      shockwaveColor: '#38bdf8',
      secondaryShockwaveColor: '#e0f2fe',
      glowColor: 'rgba(56, 189, 248, 0.66)',
      gemHex: '#38bdf8',
      accentHex: '#38bdf8',
      defaultMascotUrl: '/assets/games/slots/mascots/valkyrie-frost-win.webp',
      particleStyle: 'anime-sparkles',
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
    const isCrapsLive =
      slug === 'craps-live' || slug === 'craps' || slug === 'crapslive' || slug === 'craps-underground'
    const isMahjongVip =
      slug === 'mahjong-vip' || slug === 'mahjong' || slug === 'mahjongvip' || slug === 'macau-mahjong'
    const isBaccaratSqueeze =
      slug === 'baccarat-squeeze' || slug === 'baccaratsqueeze' || slug === 'squeeze-baccarat'
    const isThreeCardPoker =
      slug === 'three-card-poker' || slug === 'threecardpoker' || slug === '3-card-poker' || slug === '3cp'
    const tableHostUrl = isCrapsLive
      ? '/assets/games/hosts/host-roulette-win.webp'
      : isMahjongVip
        ? '/assets/games/hosts/host-mahjong-win.webp'
        : isBaccaratSqueeze
          ? '/assets/games/hosts/host-baccarat-win.webp'
          : isThreeCardPoker
            ? '/assets/games/hosts/host-poker-win.webp'
            : undefined
    return {
      id: 'velvet-table',
      headerPill: isCrapsLive
        ? 'CRAPS LIVE UNDERGROUND'
        : isMahjongVip
          ? 'MACAU MAHJONG VIP PARLOR'
          : isBaccaratSqueeze
            ? 'VIP BACCARAT SQUEEZE SALON'
            : isThreeCardPoker
              ? 'THREE CARD POKER VIP'
              : 'HIGH-ROLLER VELVET SALON',
      ...(isCrapsLive
        ? { showSubtitle: 'UNDERGROUND VIP CRAPS' }
        : isMahjongVip
          ? { showSubtitle: 'MACAU 136-TILE FAN WIN' }
          : isBaccaratSqueeze
            ? { showSubtitle: 'NATURAL SQUEEZE PAYOUT' }
            : isThreeCardPoker
              ? { showSubtitle: 'PAIR PLUS & 6-CARD BONUS' }
              : {}),
      badgeLabel: isCrapsLive
        ? 'HOT SHOOTER HIT'
        : isMahjongVip
          ? 'TSUMO / HU PAYOUT'
          : isBaccaratSqueeze
            ? 'SALON SQUEEZE WIN'
            : isThreeCardPoker
              ? 'VEGAS 3-CARD HIT'
              : 'VIP TABLE PAYOUT',
      ringGradient: 'linear-gradient(135deg, #fef08a 0%, #10b981 48%, #047857 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(16, 185, 129, 0.30) 0%, rgba(6, 26, 20, 0.97) 66%)',
      barGradient: 'linear-gradient(90deg, #059669 0%, #34d399 55%, #fef08a 100%)',
      sunbeamColor: '#10b981',
      shockwaveColor: '#34d399',
      secondaryShockwaveColor: '#ffd43b',
      glowColor: 'rgba(16, 185, 129, 0.58)',
      gemHex: '#34d399',
      accentHex: '#34d399',
      ...(tableHostUrl ? { defaultMascotUrl: tableHostUrl } : {}),
      particleStyle: 'velvet-chips',
    }
  }

  // 6. CS2 Tactical Covert Unbox Spotlight
  if (CS2_TACTICAL_SLUGS.has(slug)) {
    const isSkinRoulette =
      slug === 'skin-roulette' ||
      slug === 'skinroulette' ||
      slug === 'cs2-skin-roulette' ||
      slug === 'roulette-x14'
    return {
      id: 'cs2-tactical',
      headerPill: isSkinRoulette ? 'CS2 SKIN ROULETTE X14' : 'COVERT UNBOX SPOTLIGHT',
      ...(isSkinRoulette ? { showSubtitle: '15-TILE X14 TACTICAL WHEEL' } : {}),
      badgeLabel: isSkinRoulette ? 'X14 CROWN HIT' : 'TACTICAL DROP',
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
      ...(isSkinRoulette ? { defaultMascotUrl: '/assets/games/hosts/host-vault-win.webp' } : {}),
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
  replayId,
  onReplaySpin,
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
  const targetCrestTier = useMemo(
    () => classifyTheatricalCrestTier(effectiveMultiplier),
    [effectiveMultiplier],
  )
  const targetCrestIdx = THEATRICAL_CREST_ORDER.indexOf(targetCrestTier)
  // Start center-modal theatrical progression at BIG WIN for all 15x+ hits (escalating BIG -> MEGA -> SUPER -> EPIC -> MAX)
  const initialRollingCrestTier: TheatricalCrestTier =
    targetCrestIdx >= THEATRICAL_CREST_ORDER.indexOf('big') ? 'big' : targetCrestTier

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
  const [activeTier, setActiveTier] = useState<TheatricalCrestTier>(initialRollingCrestTier)
  const [shockwaveKey, setShockwaveKey] = useState(0)
  const [copied, setCopied] = useState(false)
  const [savedToVault, setSavedToVault] = useState(false)
  const [mascotFallbackStep, setMascotFallbackStep] = useState<0 | 1 | 2>(0)
  const [isHovered, setIsHovered] = useState(false)
  const [isFocusedWithin, setIsFocusedWithin] = useState(false)
  const [milestoneBanner, setMilestoneBanner] = useState<{
    bonusGc: number
    bonusVipXp: number
    relicTitle: string | null
  } | null>(null)

  const isPaused = isHovered || isFocusedWithin

  const mascotCandidates = useMemo(() => {
    const raw =
      mascotUrl && mascotUrl.trim().length > 0
        ? mascotUrl.trim()
        : gameSkin.defaultMascotUrl ?? null
    return resolveMascotCandidates(raw)
  }, [gameSkin.defaultMascotUrl, mascotUrl])

  const resolvedMascotUrl =
    mascotFallbackStep === 0
      ? mascotCandidates.primary
      : mascotFallbackStep === 1
        ? mascotCandidates.fallback
        : null
  const mascotLoadFailed = mascotFallbackStep >= 2 || !resolvedMascotUrl

  useEffect(() => {
    setMascotFallbackStep(0)
  }, [mascotCandidates.primary, mascotCandidates.fallback])

  const handleMascotError = useCallback(() => {
    setMascotFallbackStep((prev) => {
      if (prev === 0 && mascotCandidates.fallback) return 1
      return 2
    })
  }, [mascotCandidates.fallback])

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
  const burstSignalRef = useRef(0)

  const activeCrestLabel = useMemo(() => labelForTheatricalCrest(activeTier), [activeTier])
  const visual = TIER_VISUALS[activeTier]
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
    setActiveTier(targetCrestTier)
    remainingHoldMsRef.current = timing.holdDurationMs
    if (holdBarRef.current) {
      holdBarRef.current.style.transform = 'scaleX(1)'
    }
    setPhase('holding')
    burstSignalRef.current += 1
    setShockwaveKey((k) => k + 1)
    triggerHaptic('bigWin')
    playSound('slotSlam')
  }, [safeAmount, targetCrestTier, timing.holdDurationMs])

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
    setActiveTier(
      skipRollup || effectiveMode === 'side-ribbon' ? targetCrestTier : initialRollingCrestTier,
    )
    burstSignalRef.current += 1
    setShockwaveKey((k) => k + 1)
    remainingHoldMsRef.current = timing.holdDurationMs
    if (holdBarRef.current) {
      holdBarRef.current.style.transform = 'scaleX(1)'
    }

    // Entrance haptic + audio cue
    if (effectiveMode === 'center-modal') {
      triggerHaptic(targetTierIdx >= 1 ? 'bigWin' : 'win')
    }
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
    initialRollingCrestTier,
    isReplay,
    open,
    reduced,
    roundKey,
    safeAmount,
    targetCrestTier,
    targetSpec.bonusGcDrop,
    targetSpec.bonusVipXp,
    targetSpec.relicTitle,
    targetSpec.tier,
    targetTierIdx,
    timing.holdDurationMs,
    timing.rampDurationMs,
    turboMode,
  ])

  // Smooth rolling GC odometer + live progressive tier escalation (BIG -> MEGA -> SUPER -> EPIC -> MAX)
  useEffect(() => {
    if (!open || !visible || phase !== 'rolling') return undefined
    if (reduced || safeAmount === 0 || timing.rampDurationMs <= 0) {
      setDisplayAmount(safeAmount)
      setActiveTier(targetCrestTier)
      remainingHoldMsRef.current = timing.holdDurationMs
      setPhase('holding')
      return undefined
    }

    let rafId = 0
    const startTs = performance.now()
    let lastCrestIndex =
      effectiveMode === 'side-ribbon'
        ? targetCrestIdx
        : THEATRICAL_CREST_ORDER.indexOf(initialRollingCrestTier)
    let lastTickTs = 0

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTs) / timing.rampDurationMs)
      const eased = 1 - Math.pow(1 - progress, 2.2)
      setDisplayAmount(safeAmount * eased)

      if (effectiveMode === 'center-modal') {
        const liveMult = effectiveMultiplier * eased
        const liveCrestTier = classifyTheatricalCrestTier(liveMult)
        const liveIndex = Math.min(targetCrestIdx, THEATRICAL_CREST_ORDER.indexOf(liveCrestTier))

        if (liveIndex > lastCrestIndex) {
          lastCrestIndex = liveIndex
          const nextTier = THEATRICAL_CREST_ORDER[liveIndex]
          setActiveTier(nextTier)
          burstSignalRef.current += 1
          setShockwaveKey((k) => k + 1)
          triggerHaptic('bigWin')
          if (nextTier === 'max' || nextTier === 'epic') {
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
        setActiveTier(targetCrestTier)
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
    initialRollingCrestTier,
    open,
    phase,
    reduced,
    safeAmount,
    targetCrestIdx,
    targetCrestTier,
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

    const count = TIER_VISUALS[targetCrestTier].particleCount
    const gemHex = gameSkin.gemHex
    const accentHex = gameSkin.accentHex
    const particleStyle = gameSkin.particleStyle
    const seedBase = Math.round(safeAmount * 13 + effectiveMultiplier * 37) + 11
    const continuousShower = targetTierIdx >= 1

    const spawnParticle = (index: number, wave: number, boost = false): CoinParticle => {
      const s = seedBase + index * 19.37 + wave * 101.3
      const u1 = deterministicUnit(s + 1)
      const u2 = deterministicUnit(s + 2)
      const u3 = deterministicUnit(s + 3)
      const u4 = deterministicUnit(s + 4)
      const spreadAngle = -Math.PI / 2 + (u1 - 0.5) * (boost ? 1.48 : 1.24)
      const speed = (boost ? 680 : 590) + u2 * 460 + targetTierIdx * 48
      return {
        x: width * 0.5 + (u3 - 0.5) * Math.min(240, width * 0.28),
        y: height * 0.96 + u4 * 26,
        vx: Math.cos(spreadAngle) * speed,
        vy: Math.sin(spreadAngle) * speed,
        size: 7.5 + u3 * 8,
        phase: u4 * Math.PI * 2,
        spinSpeed: 5.8 + u1 * 7.8,
        rot: (u2 - 0.5) * 0.9,
        rotSpeed: (u3 - 0.5) * 4.4,
        isGem: index % 3 === 0,
        delay: wave === 0 && !boost ? u4 * 0.5 : 0,
        age: 0,
      }
    }

    const particles: CoinParticle[] = Array.from({ length: count }, (_, idx) => spawnParticle(idx, 0))
    const waves = new Array<number>(count).fill(0)
    let lastObservedBurst = burstSignalRef.current

    let rafId = 0
    let prevTs = performance.now()
    const gravity = 960

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000))
      prevTs = now

      // Inject an energetic extra coin & diamond surge whenever a tier-up shockwave fires
      if (burstSignalRef.current !== lastObservedBurst) {
        lastObservedBurst = burstSignalRef.current
        const surgeSlots = Math.min(18, particles.length)
        for (let k = 0; k < surgeSlots; k += 1) {
          const idx = (k * 3 + lastObservedBurst * 5) % particles.length
          waves[idx] += 1
          particles[idx] = spawnParticle(idx, waves[idx], true)
        }
      }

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
    targetCrestTier,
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
      const title = gameTitle || (gameSlug ? gameSlug.toUpperCase() : 'GamPo Casino Floor')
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
          ? `GamPo Trading Floor · ${title}${contextPart || ` · ${targetSpec.label}`} (${multLabel}) · +${formatCredits(safeAmount)} (Virtual GC)${subdetailPart}${relicSuffix}`
          : `${title} · ${targetSpec.label} (${multLabel})${contextPart} · +${formatCredits(safeAmount)} (Virtual GC)${subdetailPart}${relicSuffix}`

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

  const resolvedReplayId = useMemo(() => {
    if (replayId && replayId.trim()) return replayId.trim()
    if (gameSlug) {
      const latest = spinReplayStore.getState().getLatestReplayForSlot(gameSlug)
      if (latest) return latest.id
    }
    return null
  }, [gameSlug, replayId])

  const handleReplaySpin = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      playSound('click')
      if (onReplaySpin) {
        onReplaySpin(resolvedReplayId ?? undefined)
        onClose?.()
        return
      }
      if (resolvedReplayId) {
        spinReplayStore.getState().setActiveReplayId(resolvedReplayId)
        if (typeof window !== 'undefined') {
          try {
            const url = new URL(window.location.href)
            url.searchParams.set('replay', resolvedReplayId)
            window.history.replaceState({}, '', url.toString())
            window.dispatchEvent(new CustomEvent('gampo:spin-replay', { detail: { replayId: resolvedReplayId } }))
          } catch {
            // ignore URL update failures in restricted environments
          }
        }
        onClose?.()
      }
    },
    [onClose, onReplaySpin, resolvedReplayId],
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
                      onError={handleMascotError}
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
          data-win-skin={gameSkin.id}
          data-win-tier={activeTier}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.08 : 0.24 }}
          onClick={skipOrDismiss}
          className="fixed inset-0 z-[85] flex items-center justify-center overflow-y-auto overflow-x-hidden bg-black/72 p-3 backdrop-blur-md sm:p-6"
        >
          {/* Dark Theatrical Radial Stage Vignette (ZERO boxy modal card border!) */}
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-0"
            style={{
              background: `radial-gradient(ellipse at 50% 42%, ${hexToRgba(visual.crestEdgeHex, 0.22)} 0%, ${hexToRgba(skinSunbeamHex, 0.10)} 30%, rgba(5, 7, 16, 0.68) 64%, rgba(0, 0, 0, 0.92) 100%)`,
            }}
          />

          {/* Live Physics Coin & Jewel Fountain Canvas behind the crest */}
          {!reduced && (
            <canvas
              ref={canvasRef}
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-[1] h-full w-full"
            />
          )}

          {/* Rotating Golden Sunbeams + Anime Speed-Lines Burst radiating behind the heroine */}
          <div
            aria-hidden="true"
            className={
              reduced
                ? 'pointer-events-none fixed left-1/2 top-[44%] z-[2] h-[680px] w-[680px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-45 sm:h-[900px] sm:w-[900px]'
                : 'gampo-sunbeam-spin pointer-events-none fixed left-1/2 top-[44%] z-[2] h-[680px] w-[680px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-58 sm:h-[900px] sm:w-[900px]'
            }
            style={{
              background: `repeating-conic-gradient(from 0deg, rgba(255, 212, 59, 0.34) 0deg 10deg, transparent 10deg 22deg, ${hexToRgba(skinSunbeamHex, 0.24)} 22deg 28deg, transparent 28deg 40deg)`,
              maskImage: 'radial-gradient(circle, rgba(0,0,0,0.95) 8%, rgba(0,0,0,0.55) 40%, transparent 72%)',
              WebkitMaskImage:
                'radial-gradient(circle, rgba(0,0,0,0.95) 8%, rgba(0,0,0,0.55) 40%, transparent 72%)',
            }}
          />

          {/* Secondary Crisp Anime Speed-Line Starburst (counter-rotating) */}
          {!reduced && (
            <motion.div
              aria-hidden="true"
              animate={{ rotate: [360, 0] }}
              transition={{ duration: 22, repeat: Infinity, ease: 'linear' }}
              className="pointer-events-none fixed left-1/2 top-[44%] z-[2] h-[760px] w-[760px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-42 sm:h-[1020px] sm:w-[1020px]"
              style={{
                background: `repeating-conic-gradient(from 4deg, rgba(255, 255, 255, 0.26) 0deg 2deg, transparent 2deg 13deg, ${hexToRgba(visual.crestEdgeHex, 0.28)} 13deg 15deg, transparent 15deg 24deg)`,
                maskImage: 'radial-gradient(circle, transparent 16%, rgba(0,0,0,0.85) 38%, transparent 72%)',
                WebkitMaskImage:
                  'radial-gradient(circle, transparent 16%, rgba(0,0,0,0.85) 38%, transparent 72%)',
              }}
            />
          )}

          {/* Gold / Chromatic Screen Flash + Explosive Expanding Double Shockwave Rings on every tier-up */}
          {!reduced && (
            <>
              <motion.div
                key={`tier-flash-${shockwaveKey}`}
                aria-hidden="true"
                initial={{ opacity: 0.56 }}
                animate={{ opacity: 0 }}
                transition={{ duration: 0.42, ease: 'easeOut' }}
                className="pointer-events-none fixed inset-0 z-[3]"
                style={{
                  background: `radial-gradient(circle at 50% 44%, #ffffff 0%, ${hexToRgba(visual.flashHex, 0.72)} 28%, ${hexToRgba(skinShockwaveHex, 0.28)} 62%, transparent 92%)`,
                }}
              />
              <div
                key={`shockwave-${shockwaveKey}`}
                aria-hidden="true"
                className="gampo-shockwave-ring pointer-events-none fixed left-1/2 top-[44%] z-[3] h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full border-4"
                style={{
                  borderColor: visual.crestEdgeHex,
                  boxShadow: `0 0 46px ${visual.glowColor}, inset 0 0 24px ${visual.glowColor}`,
                }}
              />
              <div
                key={`shockwave-secondary-${shockwaveKey}`}
                aria-hidden="true"
                className="gampo-shockwave-ring pointer-events-none fixed left-1/2 top-[44%] z-[3] h-96 w-96 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 opacity-80"
                style={{
                  borderColor: gameSkin.secondaryShockwaveColor ?? '#fff3bf',
                  animationDelay: '110ms',
                  boxShadow: `0 0 34px ${skinGlowColor}`,
                }}
              />
            </>
          )}

          {/* Top-right floating translucent dismiss button */}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              dismiss()
            }}
            aria-label="Dismiss win banner"
            className="fixed right-3 top-3 z-30 grid h-9 w-9 place-items-center rounded-full border border-white/20 bg-black/50 text-slate-200 backdrop-blur-md transition hover:border-white/45 hover:bg-white/15 hover:text-white sm:right-5 sm:top-5"
          >
            <X className="h-4 w-4" />
          </button>

          {/* Frameless Theatrical AAA Casino Celebration Stage (ZERO boxed card!) */}
          <motion.div
            key={`win-stage-${safeAmount}-${multiplier ?? 0}-${roundKey ?? ''}`}
            data-win-skin={gameSkin.id}
            data-bigwin-mode="center-modal"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: reduced ? 0 : 22, scale: reduced ? 1 : 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reduced ? 0 : -14, scale: reduced ? 1 : 0.94 }}
            transition={{ duration: reduced ? 0.08 : 0.3, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => {
              event.stopPropagation()
              skipOrDismiss()
            }}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            onFocusCapture={() => setIsFocusedWithin(true)}
            onBlurCapture={handleCardBlurCapture}
            className="relative z-10 my-auto flex w-full max-w-[680px] cursor-pointer select-none flex-col items-center px-2 py-2 text-center"
          >
            {/* Optional floating top live-studio / execution pill */}
            {gameSkin.headerPill && (
              <div className="mb-1.5 flex items-center justify-center">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] backdrop-blur-md"
                  style={{
                    borderColor:
                      gameSkin.id === 'game-show-studio'
                        ? 'rgba(244, 63, 94, 0.65)'
                        : `${skinAccentHex}77`,
                    background:
                      gameSkin.id === 'game-show-studio'
                        ? 'rgba(244, 63, 94, 0.22)'
                        : 'rgba(6, 10, 22, 0.56)',
                    color: gameSkin.id === 'game-show-studio' ? '#fda4af' : '#fff3bf',
                    boxShadow: `0 0 18px ${hexToRgba(skinAccentHex, 0.35)}`,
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

            {/* Full-Figure Popping Heroine Stage (h-48 sm:h-64 bursting freely above crest — NEVER a tiny circle!) */}
            <div className="relative z-10 flex w-full items-end justify-center">
              {resolvedMascotUrl && !mascotLoadFailed ? (
                <div
                  data-testid="bigwin-live2d-cameo"
                  data-cameo-renderer="frameless-stage"
                  className="relative -mb-5 flex h-48 w-full max-w-[340px] items-end justify-center overflow-visible sm:-mb-7 sm:h-64 sm:max-w-[420px]"
                >
                  {/* Radiant feathered back-stage halo behind heroine */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-[12%] bottom-2 top-4 rounded-full blur-3xl opacity-85"
                    style={{
                      background: `radial-gradient(ellipse at 50% 54%, ${hexToRgba(visual.crestEdgeHex, 0.68)} 0%, ${hexToRgba(skinAccentHex, 0.38)} 46%, transparent 76%)`,
                    }}
                  />

                  {/* Luminous feathered stage floor halo */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-1 h-7 w-[78%] rounded-full blur-md"
                    style={{
                      background: `radial-gradient(ellipse at center, rgba(255, 249, 219, 0.92) 0%, ${hexToRgba(visual.crestEdgeHex, 0.65)} 48%, transparent 82%)`,
                    }}
                  />

                  {/* Full-Figure Heroine bursting freely above tier crest */}
                  <motion.img
                    src={resolvedMascotUrl}
                    alt={`${gameTitle || gameSlug || 'Hero'} victory celebration`}
                    decoding="async"
                    onError={handleMascotError}
                    initial={reduced ? false : { scale: 0.72, y: 28, opacity: 0 }}
                    animate={
                      reduced
                        ? { scale: 1, y: 0, opacity: 1 }
                        : {
                            opacity: 1,
                            y: [0, -8, 0, -5, 0],
                            scale: [1, 1.045, 0.995, 1.03, 1],
                            rotate: [0, -1.4, 1.1, -0.8, 0],
                          }
                    }
                    transition={
                      reduced
                        ? { duration: 0.1 }
                        : {
                            opacity: { duration: 0.24 },
                            y: { duration: 1.55, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                            scale: { duration: 1.55, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                            rotate: { duration: 1.55, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                          }
                    }
                    className="relative z-10 h-48 w-auto max-w-[92%] select-none object-contain object-bottom will-change-transform sm:h-64"
                    style={{
                      filter: `drop-shadow(0 0 22px rgba(255, 212, 59, 0.78)) drop-shadow(0 0 12px ${hexToRgba(skinAccentHex, 0.8)}) drop-shadow(0 14px 26px rgba(0, 0, 0, 0.72))`,
                    }}
                  />

                  {/* Floating starlight sparkles drifting around full-figure heroine */}
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-visible">
                    {CAMEO_SPARKLES.map((sparkle, idx) => (
                      <span
                        key={idx}
                        className="absolute rounded-full"
                        style={{
                          left: sparkle.left,
                          bottom: sparkle.bottom,
                          width: `${sparkle.sizePx + 1.5}px`,
                          height: `${sparkle.sizePx + 1.5}px`,
                          backgroundColor: sparkle.isGold ? '#fff9db' : skinAccentHex,
                          boxShadow: sparkle.isGold
                            ? '0 0 10px #ffd43b, 0 0 4px #ffffff'
                            : `0 0 10px ${skinAccentHex}`,
                          opacity: reduced ? 0.75 : undefined,
                          animation: reduced
                            ? undefined
                            : `gampo-spark-rise ${sparkle.durationSec}s ease-out ${sparkle.delaySec}s infinite`,
                        }}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <div
                  data-testid="bigwin-sovereign-crest"
                  aria-hidden="true"
                  className="relative mb-2 flex h-32 w-32 items-center justify-center sm:h-40 sm:w-40"
                >
                  <div
                    className="pointer-events-none absolute -inset-4 rounded-full blur-2xl opacity-85"
                    style={{
                      background: `radial-gradient(circle, ${visual.crestEdgeHex}88 0%, ${skinAccentHex}44 52%, transparent 78%)`,
                    }}
                  />
                  <div
                    className={
                      reduced
                        ? 'pointer-events-none absolute inset-0 rounded-full border-2 border-dashed opacity-75'
                        : 'gampo-sunbeam-spin pointer-events-none absolute inset-0 rounded-full border-2 border-dashed opacity-85'
                    }
                    style={{
                      borderColor: `${visual.crestRimHex}cc`,
                      boxShadow: `0 0 26px ${visual.glowColor}`,
                    }}
                  />
                  <div
                    className="relative grid h-24 w-24 place-items-center overflow-hidden rounded-full border-2 shadow-2xl sm:h-28 sm:w-28"
                    style={{
                      borderColor: '#fff9db',
                      background: visual.medallionBg,
                      boxShadow: `0 0 38px ${visual.glowColor}, inset 0 3px 10px rgba(255,255,255,0.72), inset 0 -8px 16px rgba(0,0,0,0.48)`,
                    }}
                  >
                    {!reduced && (
                      <motion.div
                        aria-hidden="true"
                        animate={{ x: ['-150%', '170%'] }}
                        transition={{
                          duration: 2.4,
                          repeat: Infinity,
                          repeatDelay: 1.1,
                          ease: 'easeInOut',
                        }}
                        className="pointer-events-none absolute inset-y-0 w-12 -skew-x-20 opacity-60"
                        style={{
                          background:
                            'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.82) 50%, transparent 100%)',
                        }}
                      />
                    )}
                    <div className="relative z-10 grid h-[74px] w-[74px] place-items-center rounded-full border border-white/55 bg-black/22 shadow-inner sm:h-[88px] sm:w-[88px]">
                      <TierIcon className="h-10 w-10 text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.7)] sm:h-12 sm:w-12" />
                    </div>
                  </div>
                  <span
                    className="absolute -bottom-1 z-20 inline-flex items-center gap-1 rounded-full border bg-slate-950/90 px-3 py-0.5 text-[9.5px] font-black uppercase tracking-[0.16em] shadow-lg"
                    style={{
                      borderColor: `${visual.crestRimHex}aa`,
                      color: '#fff3bf',
                    }}
                  >
                    <SkinEmblemIcon skinId={gameSkin.id} className="h-3 w-3" />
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

            {/* Progressive 3D Sculpted Metallic Tier Crest (BIG -> MEGA -> SUPER -> EPIC -> MAX) */}
            <motion.div
              key={`sculpted-crest-${activeTier}`}
              initial={reduced ? false : { scale: 0.62, y: 14, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              transition={
                reduced
                  ? { duration: 0.08 }
                  : {
                      type: 'spring',
                      stiffness: 440,
                      damping: 20,
                      mass: 0.72,
                    }
              }
              className="relative z-20 flex w-full max-w-[490px] items-center justify-center px-2"
            >
              {/* Sculpted Ornamental Metallic Wings flanking the crest */}
              <div
                aria-hidden="true"
                className="pointer-events-none hidden h-10 w-12 -mr-3 -skew-x-24 rounded-l-md border-y-2 border-l-2 sm:block"
                style={{
                  borderColor: visual.crestRimHex,
                  background: `linear-gradient(90deg, transparent 0%, ${hexToRgba(visual.crestEdgeHex, 0.78)} 100%)`,
                  boxShadow: `0 6px 0 ${visual.crestShadowHex}, 0 0 22px ${visual.glowColor}`,
                }}
              />

              {/* Center 3D Extruded Beveled Metallic Crest Shield */}
              <div
                className="relative flex max-w-full min-w-[248px] flex-col items-center justify-center overflow-hidden rounded-2xl border-[2.5px] px-5 py-2.5 sm:min-w-[360px] sm:px-11 sm:py-3"
                style={{
                  borderColor: visual.crestRimHex,
                  background: visual.crestGradient,
                  boxShadow: `0 6px 0 ${visual.crestShadowHex}, 0 14px 36px rgba(0, 0, 0, 0.78), 0 0 42px ${visual.glowColor}, inset 0 2px 0 rgba(255, 255, 255, 0.65), inset 0 -3px 8px rgba(0, 0, 0, 0.55)`,
                }}
              >
                {/* Brushed metallic bevel top sheen */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-1/2 opacity-25"
                  style={{
                    background: 'linear-gradient(180deg, #ffffff 0%, transparent 100%)',
                  }}
                />

                {/* Animated specular light sweep across sculpted crest */}
                {!reduced && (
                  <motion.div
                    aria-hidden="true"
                    animate={{ x: ['-150%', '190%'] }}
                    transition={{
                      duration: 1.9,
                      repeat: Infinity,
                      repeatDelay: 1.4,
                      ease: 'easeInOut',
                    }}
                    className="pointer-events-none absolute inset-y-0 w-16 -skew-x-24 opacity-55"
                    style={{
                      background:
                        'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.85) 50%, transparent 100%)',
                    }}
                  />
                )}

                {/* Corner diamond rivets */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-2 h-1.5 w-1.5 rotate-45"
                  style={{ backgroundColor: visual.crestRimHex, boxShadow: `0 0 6px ${visual.crestEdgeHex}` }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 top-2 h-1.5 w-1.5 rotate-45"
                  style={{ backgroundColor: visual.crestRimHex, boxShadow: `0 0 6px ${visual.crestEdgeHex}` }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-2 left-2.5 h-1.5 w-1.5 rotate-45"
                  style={{ backgroundColor: visual.crestRimHex, boxShadow: `0 0 6px ${visual.crestEdgeHex}` }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-2 right-2.5 h-1.5 w-1.5 rotate-45"
                  style={{ backgroundColor: visual.crestRimHex, boxShadow: `0 0 6px ${visual.crestEdgeHex}` }}
                />

                <div className="relative z-10 flex items-center justify-center gap-2 sm:gap-2.5">
                  <TierIcon
                    className="h-5 w-5 shrink-0 sm:h-7 sm:w-7"
                    style={{
                      color: visual.crestRimHex,
                      filter: `drop-shadow(0 2px 6px rgba(0,0,0,0.8)) drop-shadow(0 0 12px ${visual.crestEdgeHex})`,
                    }}
                  />
                  <h2
                    className="bg-clip-text text-3xl font-black uppercase italic leading-none tracking-tight text-transparent sm:text-5xl"
                    style={{
                      backgroundImage: visual.titleGradient,
                      filter: `drop-shadow(0 3px 0 ${visual.crestShadowHex}) drop-shadow(0 6px 14px rgba(0,0,0,0.82)) drop-shadow(0 0 18px ${visual.glowColor})`,
                    }}
                  >
                    {activeCrestLabel}
                  </h2>
                  <TierIcon
                    className="h-5 w-5 shrink-0 sm:h-7 sm:w-7"
                    style={{
                      color: visual.crestRimHex,
                      filter: `drop-shadow(0 2px 6px rgba(0,0,0,0.8)) drop-shadow(0 0 12px ${visual.crestEdgeHex})`,
                    }}
                  />
                </div>
              </div>

              <div
                aria-hidden="true"
                className="pointer-events-none hidden h-10 w-12 -ml-3 skew-x-24 rounded-r-md border-y-2 border-r-2 sm:block"
                style={{
                  borderColor: visual.crestRimHex,
                  background: `linear-gradient(270deg, transparent 0%, ${hexToRgba(visual.crestEdgeHex, 0.78)} 100%)`,
                  boxShadow: `0 6px 0 ${visual.crestShadowHex}, 0 0 22px ${visual.glowColor}`,
                }}
              />
            </motion.div>

            {/* Giant Gold-Leaf Beveled Rolling Odometer (+156,000 GC) with live heartbeat pop during count-up */}
            <motion.div
              animate={
                reduced
                  ? undefined
                  : phase === 'rolling'
                    ? { scale: [1, 1.055, 1] }
                    : { scale: 1 }
              }
              transition={
                reduced
                  ? undefined
                  : phase === 'rolling'
                    ? { duration: 0.34, repeat: Infinity, ease: 'easeInOut' }
                    : { type: 'spring', stiffness: 360, damping: 20 }
              }
              className="relative z-20 mt-3.5 flex flex-col items-center sm:mt-4"
            >
              <p
                className="max-w-full break-words bg-clip-text text-[34px] font-black leading-none tracking-tight text-transparent tabular-nums sm:text-6xl"
                style={{
                  backgroundImage:
                    'linear-gradient(180deg, #fffef5 0%, #fff0a8 26%, #ffd43b 54%, #f59f00 78%, #b45309 100%)',
                  filter:
                    'drop-shadow(0 3px 0 #5c2800) drop-shadow(0 6px 14px rgba(0, 0, 0, 0.9)) drop-shadow(0 0 30px rgba(255, 212, 59, 0.62))',
                }}
              >
                +{formatCredits(displayAmount)}
              </p>

              {/* Clean Subtitle Pill (e.g. CELESTIAL PRINCESS 1000 · 54.94×) */}
              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 sm:mt-3">
                <span
                  className="inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-[11px] font-black uppercase tracking-[0.14em] text-amber-50 backdrop-blur-md sm:text-xs"
                  style={{
                    borderColor: `${visual.crestRimHex}55`,
                    background: 'rgba(6, 10, 24, 0.62)',
                    boxShadow: `0 4px 18px rgba(0,0,0,0.45), 0 0 14px ${hexToRgba(visual.crestEdgeHex, 0.25)}`,
                  }}
                >
                  <span>{gameTitle || gameSkin.showSubtitle || gameSkin.badgeLabel}</span>
                  <span aria-hidden="true" className="text-amber-300/80">
                    ·
                  </span>
                  <span className="text-amber-300 tabular-nums">{multBadgeText}</span>
                </span>
              </div>

              {/* Optional Contextual Hit Telemetry as sleek translucent pill */}
              {(hitContext || hitSubdetail) && (
                <div
                  className={`mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-full border border-white/15 bg-black/52 px-3.5 py-1 backdrop-blur-md ${
                    gameSkin.id === 'trading-terminal' ? 'font-mono' : ''
                  }`}
                >
                  {hitContext && (
                    <span
                      className="text-[10.5px] font-black uppercase tracking-[0.12em]"
                      style={{ color: skinAccentHex }}
                    >
                      {hitContext}
                    </span>
                  )}
                  {hitContext && hitSubdetail && (
                    <span aria-hidden="true" className="text-slate-400">
                      ·
                    </span>
                  )}
                  {hitSubdetail && (
                    <span className="text-[10.5px] font-semibold text-slate-200 tabular-nums">
                      {hitSubdetail}
                    </span>
                  )}
                </div>
              )}

              <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-300/75">
                Virtual GC
              </p>
            </motion.div>

            {/* Optional Translucent Milestone Reward Strip + Open Milestone Chest Pill (MEGA / SUPER / EPIC) */}
            {milestoneBanner && (
              <div className="relative z-20 mt-3 flex flex-col items-center gap-2">
                <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-extrabold tabular-nums">
                  <span
                    className="inline-flex items-center gap-1 rounded-full border bg-black/55 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] backdrop-blur-md"
                    style={{
                      borderColor: `${targetSpec.accentHex}66`,
                      color: targetSpec.accentHex,
                    }}
                  >
                    <Award className="h-3 w-3" />
                    Milestone Unlocked
                  </span>
                  {milestoneBanner.relicTitle && (
                    <span className="rounded-full border border-amber-300/50 bg-amber-400/18 px-2.5 py-0.5 text-[10.5px] font-black text-amber-200 backdrop-blur-md">
                      {milestoneBanner.relicTitle}
                    </span>
                  )}
                  {milestoneBanner.bonusGc > 0 && (
                    <span className="rounded-full border border-emerald-400/40 bg-emerald-500/18 px-2.5 py-0.5 text-[10.5px] text-emerald-200 backdrop-blur-md">
                      +{milestoneBanner.bonusGc.toLocaleString('en-US')} GC Bonus
                    </span>
                  )}
                  {milestoneBanner.bonusVipXp > 0 && (
                    <span className="rounded-full border border-sky-400/40 bg-sky-500/18 px-2.5 py-0.5 text-[10.5px] text-sky-200 backdrop-blur-md">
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
                    className="inline-flex items-center justify-center gap-2 rounded-full border px-5 py-2 text-xs font-black uppercase tracking-[0.12em] text-slate-950 shadow-xl transition hover:scale-[1.03] hover:brightness-110 active:scale-[0.98]"
                    style={{
                      borderColor: '#fff9db',
                      background: `linear-gradient(135deg, #fff9db 0%, ${targetSpec.accentHex} 55%, ${targetSpec.secondaryHex} 100%)`,
                      boxShadow: `0 0 28px ${hexToRgba(targetSpec.accentHex, 0.72)}, inset 0 1px 0 rgba(255,255,255,0.75)`,
                    }}
                  >
                    <Gift className="h-4 w-4 shrink-0" />
                    <span>
                      Open Milestone Chest (+
                      {(milestoneBanner.bonusGc || targetSpec.bonusGcDrop).toLocaleString('en-US')} GC)
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Minimalist Translucent Floating Action Pills cleanly beneath */}
            <div className="relative z-20 mt-4 flex w-full flex-wrap items-center justify-center gap-2 sm:mt-5 sm:gap-2.5">
              {(onReplaySpin || resolvedReplayId) && (
                <button
                  type="button"
                  onClick={handleReplaySpin}
                  data-testid="bigwin-replay-spin-btn"
                  className="inline-flex items-center justify-center gap-1.5 rounded-full border border-violet-300/60 bg-violet-500/24 px-3.5 py-2 text-[11px] font-bold text-violet-100 backdrop-blur-md transition hover:border-violet-200 hover:bg-violet-500/38 sm:px-4 sm:text-xs"
                >
                  <Play className="h-3.5 w-3.5 fill-current text-violet-200" />
                  <span>Replay Spin</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleSaveToFlexVault}
                disabled={savedToVault}
                className={`inline-flex items-center justify-center gap-1.5 rounded-full border px-3.5 py-2 text-[11px] font-bold backdrop-blur-md transition sm:px-4 sm:text-xs ${
                  savedToVault
                    ? 'border-[#00e701]/60 bg-[#00e701]/18 text-[#00e701]'
                    : 'border-amber-300/45 bg-black/48 text-amber-100 hover:border-amber-300/80 hover:bg-amber-400/20'
                }`}
              >
                {savedToVault ? (
                  <span>✓ Saved in Vault</span>
                ) : (
                  <>
                    <Star className="h-3.5 w-3.5 fill-amber-300 text-amber-300" />
                    <span>Save to Flex Vault</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleCopyHitCard}
                className="inline-flex items-center justify-center gap-1.5 rounded-full border border-white/22 bg-black/48 px-3.5 py-2 text-[11px] font-bold text-slate-100 backdrop-blur-md transition hover:border-white/45 hover:bg-white/15 sm:px-4 sm:text-xs"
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
                onClick={
                  timing.requiresCollectCta
                    ? handleCollectAndContinue
                    : (event) => {
                        event.stopPropagation()
                        skipOrDismiss()
                      }
                }
                className={
                  timing.requiresCollectCta
                    ? 'inline-flex items-center justify-center gap-1.5 rounded-full border border-emerald-300/75 bg-gradient-to-r from-[#00c74d] to-[#00e701] px-5 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-slate-950 shadow-[0_0_24px_rgba(0,231,1,0.45)] transition hover:scale-[1.03] hover:brightness-110 active:scale-[0.98] sm:px-6 sm:text-xs'
                    : 'inline-flex items-center justify-center gap-1.5 rounded-full border border-white/28 bg-white/14 px-4 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-white backdrop-blur-md transition hover:border-white/50 hover:bg-white/22 sm:px-5 sm:text-xs'
                }
              >
                <Check className="h-3.5 w-3.5 stroke-[3]" />
                <span>{phase === 'rolling' ? 'Skip / Space' : 'Collect / Space'}</span>
              </button>
            </div>

            {/* Subtle Hold Paused indicator + frameless floating countdown hairline */}
            <div className="relative z-20 mt-3 flex flex-col items-center gap-1.5">
              {isPaused && phase === 'holding' && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-black/50 px-2.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.14em] text-amber-200 backdrop-blur-md">
                  <Pause className="h-2.5 w-2.5" />
                  <span>Hold Paused</span>
                </span>
              )}

              <div className="h-[3px] w-44 overflow-hidden rounded-full bg-white/15 sm:w-56">
                <span
                  ref={holdBarRef}
                  aria-hidden="true"
                  className="pointer-events-none block h-full w-full origin-left will-change-transform"
                  style={{
                    background: skinBarGradient,
                    transform: 'scaleX(1)',
                  }}
                />
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
