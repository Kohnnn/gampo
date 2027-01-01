import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Award, Check, Copy, Crown, Flame, Gem, Gift, Sparkles, Trophy, X } from 'lucide-react'
import { playSound } from '../core/audio'
import {
  WIN_TIER_SPECS,
  classifyWinTier,
  type WinCelebrationTier,
  type WinTierSpec,
} from '../core/bigWinThresholds'
import { formatCredits } from '../core/format'
import { progressionStore } from '../core/progressionStore'
import { walletStore } from '../core/walletStore'
import { STANDALONE_SLOT_IDS } from '../engines/slot/slotTemplates'

const SLOT_MASCOT_SLUGS = new Set<string>([...STANDALONE_SLOT_IDS, 'tome-of-life'])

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
    particleCount: 24,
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
    particleCount: 40,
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

interface GameWinSkin {
  id: 'default' | 'arena-ko' | 'western-saloon' | 'olympus-thunder' | 'velvet-table' | 'cs2-tactical'
  badgeLabel?: string
  ringGradient?: string
  cardBg?: string
  sunbeamColor?: string
  shockwaveColor?: string
  secondaryShockwaveColor?: string
  glowColor?: string
  gemHex?: string
  accentHex?: string
  particleStyle: 'classic' | 'ko-sparks' | 'saloon-gold' | 'olympus-lightning' | 'velvet-chips' | 'tactical-shards'
}

function resolveGameWinSkin(gameSlug?: string): GameWinSkin {
  const slug = (gameSlug ?? '').trim().toLowerCase()
  if (slug === 'iron-fist') {
    return {
      id: 'arena-ko',
      badgeLabel: 'ARENA KO',
      ringGradient: 'linear-gradient(135deg, #fff3bf 0%, #ff6b35 46%, #dc2626 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(239, 68, 68, 0.34) 0%, rgba(30, 10, 8, 0.97) 66%)',
      sunbeamColor: '#ff5722',
      shockwaveColor: '#ff6b35',
      secondaryShockwaveColor: '#fbbf24',
      glowColor: 'rgba(239, 68, 68, 0.66)',
      gemHex: '#ff5722',
      accentHex: '#ff6b35',
      particleStyle: 'ko-sparks',
    }
  }
  if (slug === 'wanted-revelation') {
    return {
      id: 'western-saloon',
      badgeLabel: 'SALOON BOUNTY',
      ringGradient: 'linear-gradient(135deg, #fef08a 0%, #f59e0b 50%, #9a3412 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(245, 158, 11, 0.32) 0%, rgba(28, 15, 7, 0.97) 66%)',
      sunbeamColor: '#f59e0b',
      shockwaveColor: '#fbbf24',
      secondaryShockwaveColor: '#f97316',
      glowColor: 'rgba(245, 158, 11, 0.62)',
      gemHex: '#f59e0b',
      accentHex: '#f6a141',
      particleStyle: 'saloon-gold',
    }
  }
  if (slug === 'gates-ascent') {
    return {
      id: 'olympus-thunder',
      badgeLabel: 'OLYMPUS THUNDER',
      ringGradient: 'linear-gradient(135deg, #e0f2fe 0%, #38bdf8 46%, #fbbf24 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(56, 189, 248, 0.32) 0%, rgba(10, 18, 36, 0.97) 66%)',
      sunbeamColor: '#38bdf8',
      shockwaveColor: '#38bdf8',
      secondaryShockwaveColor: '#fbcd5b',
      glowColor: 'rgba(56, 189, 248, 0.64)',
      gemHex: '#38bdf8',
      accentHex: '#38bdf8',
      particleStyle: 'olympus-lightning',
    }
  }
  if (
    slug === 'blackjack' ||
    slug === 'baccarat' ||
    slug === 'poker' ||
    slug === 'roulette' ||
    slug === 'video-poker' ||
    slug === 'hilo'
  ) {
    return {
      id: 'velvet-table',
      badgeLabel: 'VELVET VIP',
      ringGradient: 'linear-gradient(135deg, #fef08a 0%, #10b981 48%, #047857 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(16, 185, 129, 0.30) 0%, rgba(6, 26, 20, 0.97) 66%)',
      sunbeamColor: '#10b981',
      shockwaveColor: '#34d399',
      secondaryShockwaveColor: '#ffd43b',
      glowColor: 'rgba(16, 185, 129, 0.58)',
      gemHex: '#34d399',
      accentHex: '#10b981',
      particleStyle: 'velvet-chips',
    }
  }
  if (
    slug === 'cases' ||
    slug === 'upgrader' ||
    slug === 'roll' ||
    slug === 'case-battles' ||
    slug === 'cs-cases'
  ) {
    return {
      id: 'cs2-tactical',
      badgeLabel: 'TACTICAL DROP',
      ringGradient: 'linear-gradient(135deg, #6ee7b7 0%, #06b6d4 52%, #0f766e 100%)',
      cardBg: 'radial-gradient(ellipse at 50% 0%, rgba(6, 182, 212, 0.28) 0%, rgba(7, 19, 26, 0.97) 66%)',
      sunbeamColor: '#22d3ee',
      shockwaveColor: '#34d399',
      secondaryShockwaveColor: '#22d3ee',
      glowColor: 'rgba(34, 211, 238, 0.58)',
      gemHex: '#22d3ee',
      accentHex: '#22d3ee',
      particleStyle: 'tactical-shards',
    }
  }
  return {
    id: 'default',
    particleStyle: 'classic',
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

function tierDurationMs(tier: WinCelebrationTier, turbo: boolean): number {
  if (turbo) {
    if (tier === 'epic') return 1450
    if (tier === 'super') return 1300
    if (tier === 'mega') return 1150
    return 900
  }
  if (tier === 'epic') return 6000
  if (tier === 'super') return 5000
  if (tier === 'mega') return 4200
  if (tier === 'big') return 3200
  return 2300
}

function tierRampMs(tier: WinCelebrationTier, turbo: boolean): number {
  if (turbo) return 420
  if (tier === 'epic') return 3200
  if (tier === 'super') return 2600
  if (tier === 'mega') return 2000
  if (tier === 'big') return 1350
  return 620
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

  const targetSpec = useMemo(
    () => classifyWinTier(effectiveMultiplier) ?? WIN_TIER_SPECS[0],
    [effectiveMultiplier],
  )
  const targetTierIdx = TIER_ORDER.indexOf(targetSpec.tier)

  const [visible, setVisible] = useState(Boolean(open))
  const [skipped, setSkipped] = useState(false)
  const [displayAmount, setDisplayAmount] = useState(0)
  const [activeTier, setActiveTier] = useState<WinCelebrationTier>('nice')
  const [shockwaveKey, setShockwaveKey] = useState(0)
  const [copied, setCopied] = useState(false)
  const [mascotLoadFailed, setMascotLoadFailed] = useState(false)
  const [milestoneBanner, setMilestoneBanner] = useState<{
    bonusGc: number
    bonusVipXp: number
    relicTitle: string | null
  } | null>(null)

  const resolvedMascotUrl = useMemo(() => {
    if (mascotUrl && mascotUrl.trim().length > 0) {
      return mascotUrl.includes('?') ? mascotUrl : `${mascotUrl}?v=293`
    }
    if (gameSlug && SLOT_MASCOT_SLUGS.has(gameSlug)) {
      return `/assets/games/slots/mascots/${gameSlug}.webp?v=293`
    }
    return null
  }, [gameSlug, mascotUrl])

  useEffect(() => {
    setMascotLoadFailed(false)
  }, [resolvedMascotUrl])

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const openSeqRef = useRef(0)
  const recordedKeyRef = useRef<string | null>(null)
  const activeRoundKeyRef = useRef<string>('')
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wasOpenRef = useRef(false)

  const durationMs = autoDismissMs ?? tierDurationMs(targetSpec.tier, turboMode)
  const rampDurationMs = Math.min(Math.max(220, durationMs * 0.62), tierRampMs(targetSpec.tier, turboMode))

  const activeSpec = useMemo(() => specForTier(activeTier), [activeTier])
  const visual = TIER_VISUALS[activeSpec.tier]
  const gameSkin = useMemo(() => resolveGameWinSkin(gameSlug), [gameSlug])
  const skinRingGradient = gameSkin.ringGradient ?? visual.ringGradient
  const skinCardBg = gameSkin.cardBg ?? visual.cardBg
  const skinGlowColor = gameSkin.glowColor ?? visual.glowColor
  const skinSunbeamHex = gameSkin.sunbeamColor ?? activeSpec.accentHex
  const skinShockwaveHex = gameSkin.shockwaveColor ?? activeSpec.accentHex
  const skinAccentHex = gameSkin.accentHex ?? activeSpec.accentHex
  const TierIcon = visual.icon

  const dismiss = useCallback(() => {
    setVisible(false)
    onCloseRef.current?.()
  }, [])

  const skipOrDismiss = useCallback(() => {
    if (!skipped && !reduced && displayAmount < safeAmount * 0.98) {
      setSkipped(true)
      setDisplayAmount(safeAmount)
      setActiveTier(targetSpec.tier)
      setShockwaveKey((k) => k + 1)
      playSound('slotSlam')
      return
    }
    dismiss()
  }, [dismiss, displayAmount, reduced, safeAmount, skipped, targetSpec.tier])

  // Open lifecycle, milestone recording (once per roundKey), and auto-dismiss timer
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      setVisible(false)
      setCopied(false)
      return undefined
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true
      openSeqRef.current += 1
    }

    setVisible(true)
    setSkipped(false)
    setCopied(false)
    setActiveTier(reduced ? targetSpec.tier : 'nice')
    setShockwaveKey((k) => k + 1)

    // Entrance audio cue
    if (!turboMode) {
      if (reduced) {
        if (targetSpec.tier === 'epic') playSound('slotJackpot')
        else if (targetSpec.tier === 'super' || targetSpec.tier === 'mega') playSound('bigwin')
        else playSound('win')
      } else {
        playSound('win', { step: targetTierIdx > 0 ? 1 : 0 })
      }
    }

    // Record custom milestone reward once per qualifying MEGA / SUPER / EPIC round
    if (targetSpec.tier === 'mega' || targetSpec.tier === 'super' || targetSpec.tier === 'epic') {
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

    const timer = window.setTimeout(() => {
      setVisible(false)
      onCloseRef.current?.()
    }, Math.max(250, durationMs))

    return () => window.clearTimeout(timer)
  }, [
    durationMs,
    effectiveMultiplier,
    gameSlug,
    gameTitle,
    open,
    reduced,
    roundKey,
    safeAmount,
    targetSpec.bonusGcDrop,
    targetSpec.bonusVipXp,
    targetSpec.relicTitle,
    targetSpec.tier,
    targetTierIdx,
    turboMode,
  ])

  // Smooth rolling GC odometer + live tier escalation (NICE -> BIG -> MEGA -> SUPER -> EPIC)
  useEffect(() => {
    if (!open || !visible) return undefined
    if (reduced || skipped || safeAmount === 0) {
      setDisplayAmount(safeAmount)
      setActiveTier(targetSpec.tier)
      return undefined
    }

    let rafId = 0
    const startTs = performance.now()
    let lastTierIndex = 0
    let lastTickTs = 0

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTs) / rampDurationMs)
      const eased = 1 - Math.pow(1 - progress, 2.2)
      setDisplayAmount(safeAmount * eased)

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

      if (!turboMode && progress < 0.96 && now - lastTickTs >= 95) {
        lastTickTs = now
        playSound('tick', { rate: 0.96 + progress * 0.52, volumeScale: 0.32 })
      }

      if (progress < 1) {
        rafId = window.requestAnimationFrame(step)
      } else {
        setDisplayAmount(safeAmount)
        setActiveTier(targetSpec.tier)
      }
    }

    setDisplayAmount(0)
    setActiveTier('nice')
    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [
    effectiveMultiplier,
    open,
    rampDurationMs,
    reduced,
    safeAmount,
    skipped,
    targetSpec.tier,
    targetTierIdx,
    turboMode,
    visible,
  ])

  // Deterministic HTML5 <canvas> metallic gold/gem coin fountain shower (ZERO Math.random())
  useEffect(() => {
    if (!open || !visible || reduced) return undefined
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
    const gemHex = gameSkin.gemHex ?? TIER_VISUALS[targetSpec.tier].gemHex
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
        const alpha = p.y > height * 0.88 ? Math.max(0, 1 - (p.y - height * 0.88) / (height * 0.16)) : 0.94

        ctx.save()
        ctx.globalAlpha = alpha
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)

        if (p.isGem) {
          const r = p.size * 0.92
          if (particleStyle === 'ko-sparks') {
            // Crimson-orange KO impact burst star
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
            // Electric cyan lightning bolt shard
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
            // CS2 tactical emerald-cyan chevron/hex shard
            ctx.beginPath()
            for (let k = 0; k < 6; k += 1) {
              const ang = (k / 6) * Math.PI * 2
              const px = Math.cos(ang) * r
              const py = Math.sin(ang) * r
              if (k === 0) ctx.moveTo(px, py)
              else ctx.lineTo(px, py)
            }
            ctx.closePath()
            ctx.fillStyle = i % 8 === 0 ? '#10b981' : '#22d3ee'
            ctx.fill()
            ctx.lineWidth = 1.3
            ctx.strokeStyle = '#ecfeff'
            ctx.stroke()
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
            // Inner specular facet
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
          // Emerald velvet & gold casino chip rain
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
        } else {
          // Metallic 3D-foreshortened GC gold coin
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

          // Inner embossed rim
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
  }, [effectiveMultiplier, gameSkin.gemHex, gameSkin.particleStyle, open, reduced, safeAmount, targetSpec.tier, targetTierIdx, visible])

  // Instant 1-click / Spacebar skip or Escape dismiss
  useEffect(() => {
    if (!visible) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismiss()
      } else if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault()
        skipOrDismiss()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dismiss, skipOrDismiss, visible])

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
      const summary = `${title} · ${targetSpec.label} (${multLabel}) · +${formatCredits(safeAmount)} (Virtual Practice GC)${relicSuffix}`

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
    [effectiveMultiplier, gameSlug, gameTitle, milestoneBanner?.relicTitle, multiplier, safeAmount, targetSpec.label],
  )

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key={`cinema-win-backdrop-${safeAmount}-${multiplier ?? 0}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.08 : 0.22 }}
          onClick={skipOrDismiss}
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[3px]"
        >
          {/* Deterministic HTML5 Canvas Coin & Gem Fountain */}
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
            className="gampo-sunbeam-spin pointer-events-none absolute z-[1] h-[440px] w-[440px] rounded-full opacity-45 blur-[1px]"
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
            key={`win-card-${safeAmount}-${multiplier ?? 0}`}
            data-win-skin={gameSkin.id}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: reduced ? 0 : 18, scale: reduced ? 1 : 0.86 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reduced ? 0 : -12, scale: reduced ? 1 : 0.94 }}
            transition={{ duration: reduced ? 0.08 : 0.28, ease: [0.22, 1, 0.36, 1] }}
            onClick={skipOrDismiss}
            className="relative z-10 w-full max-w-[440px] cursor-pointer select-none rounded-3xl p-[2px]"
            style={{
              background: skinRingGradient,
              boxShadow: `0 22px 64px ${skinGlowColor}, 0 0 32px ${skinGlowColor}`,
            }}
          >
            <div
              className="relative flex flex-col items-center overflow-hidden rounded-[22px] px-6 pb-5 pt-6 text-center backdrop-blur-xl"
              style={{ background: skinCardBg }}
            >
              {/* Theme-Specific Skin Accents inside Victory Card */}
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
                  <span className="absolute left-0 top-0 h-4 w-4 border-l-2 border-t-2 border-emerald-400/80" />
                  <span className="absolute right-0 top-0 h-4 w-4 border-r-2 border-t-2 border-cyan-400/80" />
                  <span className="absolute bottom-0 left-0 h-4 w-4 border-b-2 border-l-2 border-cyan-400/80" />
                  <span className="absolute bottom-0 right-0 h-4 w-4 border-b-2 border-r-2 border-emerald-400/80" />
                </div>
              )}
              {gameSkin.id === 'velvet-table' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2 rounded-2xl border border-emerald-300/25 shadow-[inset_0_0_24px_rgba(16,185,129,0.22)]"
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
                className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-xl border border-white/10 bg-black/35 text-slate-300 transition hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>

              {/* Spotlighted Victory Stage: Zero-WebGL GPU-Accelerated Hero Celebration Cameo (or GamPo Sovereign Crown Crest) + 3D Spinning Tier Medallion */}
              <div className="relative mb-3 flex items-center justify-center gap-4">
                {resolvedMascotUrl && !mascotLoadFailed ? (
                  <div
                    data-testid="bigwin-live2d-cameo"
                    data-cameo-renderer="css-gpu"
                    className="relative flex h-[96px] w-[86px] shrink-0 items-end justify-center overflow-hidden rounded-2xl border shadow-2xl"
                    style={{
                      borderColor: `${activeSpec.accentHex}99`,
                      background: `radial-gradient(ellipse at 50% 22%, ${activeSpec.accentHex}52 0%, rgba(16, 18, 34, 0.92) 72%)`,
                      boxShadow: `0 0 30px ${visual.glowColor}, inset 0 1px 0 rgba(255,255,255,0.34)`,
                    }}
                  >
                    {/* Golden Rotating Spotlight Rays behind Hero */}
                    <div
                      aria-hidden="true"
                      className={
                        reduced
                          ? 'pointer-events-none absolute -inset-6 opacity-50'
                          : 'gampo-sunbeam-spin pointer-events-none absolute -inset-6 opacity-60'
                      }
                      style={{
                        background: `repeating-conic-gradient(from 0deg, rgba(255, 212, 59, 0.36) 0deg 15deg, transparent 15deg 34deg)`,
                        maskImage: 'radial-gradient(circle, rgba(0,0,0,0.95) 18%, transparent 72%)',
                        WebkitMaskImage: 'radial-gradient(circle, rgba(0,0,0,0.95) 18%, transparent 72%)',
                      }}
                    />

                    {/* Vertical Golden Spotlight Cone */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-1 top-0 h-full opacity-55"
                      style={{
                        background: `linear-gradient(180deg, rgba(255, 243, 191, 0.44) 0%, ${activeSpec.accentHex}24 58%, transparent 96%)`,
                        clipPath: 'polygon(30% 0%, 70% 0%, 96% 100%, 4% 100%)',
                      }}
                    />

                    {/* Layered Concentric CSS Aura Rings */}
                    <motion.div
                      aria-hidden="true"
                      animate={
                        reduced
                          ? undefined
                          : { scale: [0.92, 1.08, 0.92], opacity: [0.48, 0.85, 0.48] }
                      }
                      transition={
                        reduced
                          ? undefined
                          : { duration: 1.8, repeat: Infinity, ease: 'easeInOut' }
                      }
                      className="pointer-events-none absolute left-1/2 top-1/2 h-[68px] w-[68px] -translate-x-1/2 -translate-y-1/2 rounded-full border"
                      style={{
                        borderColor: `${activeSpec.accentHex}aa`,
                        boxShadow: `0 0 18px ${activeSpec.accentHex}80`,
                      }}
                    />
                    <motion.div
                      aria-hidden="true"
                      animate={
                        reduced
                          ? undefined
                          : { scale: [1.04, 0.9, 1.04], opacity: [0.75, 0.35, 0.75] }
                      }
                      transition={
                        reduced
                          ? undefined
                          : { duration: 1.5, repeat: Infinity, ease: 'easeInOut' }
                      }
                      className="pointer-events-none absolute left-1/2 top-1/2 h-[50px] w-[50px] -translate-x-1/2 -translate-y-1/2 rounded-full border"
                      style={{
                        borderColor: 'rgba(255, 243, 191, 0.75)',
                        boxShadow: '0 0 14px rgba(255, 212, 59, 0.55)',
                      }}
                    />

                    {/* Glowing Stage Floor Disc */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-1 h-2.5 w-[74%] rounded-full blur-[2px]"
                      style={{
                        background: `radial-gradient(ellipse at center, rgba(255, 243, 191, 0.9) 0%, ${activeSpec.accentHex}88 55%, transparent 100%)`,
                      }}
                    />

                    {/* Spring Hop-Bounce GPU-Accelerated Hero Cameo Image */}
                    <motion.img
                      src={resolvedMascotUrl}
                      alt={`${gameTitle || gameSlug || 'Hero'} victory cameo`}
                      decoding="async"
                      onError={() => setMascotLoadFailed(true)}
                      initial={reduced ? false : { scale: 0.72, y: 12, opacity: 0 }}
                      animate={
                        reduced
                          ? { scale: 1, y: 0, opacity: 1 }
                          : {
                              opacity: 1,
                              y: [0, -7, 0, -5, 0],
                              scale: [1.02, 1.09, 1.01, 1.07, 1.02],
                              rotate: [0, -2.5, 1.2, -1.8, 0],
                            }
                      }
                      transition={
                        reduced
                          ? { duration: 0.1 }
                          : {
                              opacity: { duration: 0.2 },
                              y: { duration: 0.92, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                              scale: { duration: 0.92, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                              rotate: { duration: 0.92, repeat: Infinity, ease: [0.22, 1, 0.36, 1] },
                            }
                      }
                      className="relative z-10 max-h-[88px] max-w-[78px] select-none object-contain object-bottom will-change-transform"
                      style={{
                        filter: `drop-shadow(0 0 12px rgba(255, 212, 59, 0.85)) drop-shadow(0 0 6px ${activeSpec.accentHex})`,
                      }}
                    />

                    {/* Deterministic Floating Celebration Sparkle Dots (ZERO Math.random()) */}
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
                            backgroundColor: sparkle.isGold ? '#fff3bf' : activeSpec.accentHex,
                            boxShadow: sparkle.isGold
                              ? '0 0 6px #ffd43b, 0 0 2px #ffffff'
                              : `0 0 6px ${activeSpec.accentHex}`,
                            opacity: reduced ? 0.72 : undefined,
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
                    className="relative grid h-[80px] w-[80px] shrink-0 place-items-center rounded-2xl border shadow-2xl"
                    style={{
                      borderColor: `${activeSpec.accentHex}88`,
                      background: `radial-gradient(circle at 50% 35%, ${activeSpec.accentHex}48 0%, rgba(12, 16, 30, 0.92) 74%)`,
                      boxShadow: `0 0 26px ${visual.glowColor}, inset 0 1px 0 rgba(255, 255, 255, 0.32)`,
                    }}
                  >
                    <div
                      className={reduced ? 'absolute inset-1.5 rounded-full border border-dashed' : 'gampo-sunbeam-spin absolute inset-1.5 rounded-full border border-dashed'}
                      style={{ borderColor: `${activeSpec.accentHex}99` }}
                    />
                    <div
                      className="relative grid h-12 w-12 place-items-center rounded-full border"
                      style={{
                        borderColor: '#fff3bf',
                        background: `radial-gradient(circle at 30% 25%, #fff9db 0%, ${activeSpec.accentHex} 55%, #1e1b2e 100%)`,
                        boxShadow: `0 0 18px ${visual.glowColor}`,
                      }}
                    >
                      <Crown className="h-6 w-6 text-slate-950 drop-shadow-[0_1px_4px_rgba(255,255,255,0.65)]" />
                    </div>
                    <span
                      className="absolute bottom-1 rounded-full bg-black/75 px-1.5 py-[1px] text-[7.5px] font-black uppercase tracking-[0.16em]"
                      style={{ color: '#fff3bf' }}
                    >
                      SOVEREIGN
                    </span>
                  </div>
                )}

                <div className="relative flex items-center justify-center">
                  <div
                    aria-hidden="true"
                    className="absolute h-20 w-20 rounded-full blur-xl"
                    style={{ background: `${activeSpec.accentHex}55` }}
                  />
                  <div
                    className="gampo-medallion-spin relative grid h-16 w-16 place-items-center rounded-full border-2 shadow-2xl"
                    style={{
                      borderColor: '#fff9db',
                      background: visual.medallionBg,
                      boxShadow: `0 0 26px ${visual.glowColor}, inset 0 2px 6px rgba(255,255,255,0.65), inset 0 -4px 10px rgba(0,0,0,0.45)`,
                    }}
                  >
                    <div className="grid h-12 w-12 place-items-center rounded-full border border-white/45 bg-black/20">
                      <TierIcon className="h-6 w-6 text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Game Title + Sublabel + Multiplier */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {gameTitle && (
                  <span className="rounded-full border border-white/15 bg-black/40 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-200">
                    {gameTitle}
                  </span>
                )}
                <span
                  className="rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.18em]"
                  style={{
                    borderColor: `${skinAccentHex}66`,
                    background: visual.badgeBg,
                    color: skinAccentHex,
                  }}
                >
                  {gameSkin.badgeLabel ?? visual.sublabel}
                </span>
                {multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0 && (
                  <span className="rounded-full border border-amber-300/45 bg-amber-400/15 px-2.5 py-0.5 text-xs font-black text-amber-200 tabular-nums">
                    {multiplier.toFixed(2)}×
                  </span>
                )}
              </div>

              {/* Tier Headline */}
              <h2
                className="mt-1.5 bg-clip-text text-4xl font-black tracking-tight text-transparent sm:text-5xl"
                style={{
                  backgroundImage: visual.titleGradient,
                  filter: `drop-shadow(0 4px 14px ${visual.glowColor})`,
                }}
              >
                {activeSpec.label}
              </h2>

              {/* Smooth Rolling GC Odometer */}
              <div className="mt-3 w-full rounded-2xl border border-white/15 bg-black/50 px-5 py-2.5 shadow-inner">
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
                  className="mt-3 w-full rounded-2xl border px-3.5 py-2.5 text-left shadow-lg"
                  style={{
                    borderColor: `${targetSpec.accentHex}66`,
                    background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.88) 0%, rgba(30, 27, 46, 0.84) 100%)',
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

              {/* Actions: Copy Hit Card + Skip/Dismiss hint */}
              <div className="mt-3.5 flex w-full items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleCopyHitCard}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3 py-1.5 text-[11px] font-bold text-slate-100 transition hover:border-white/35 hover:bg-white/15"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#00e701]" />
                      <span className="text-[#00e701]">Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Hit Card</span>
                    </>
                  )}
                </button>

                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-300/80">
                  Click or Space to {skipped ? 'close' : 'skip'}
                </span>
              </div>

              {/* Auto-dismiss countdown hairline */}
              <motion.span
                aria-hidden="true"
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: Math.max(0.25, durationMs / 1000), ease: 'linear' }}
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] origin-left"
                style={{ background: visual.barGradient }}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
