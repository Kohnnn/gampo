import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Howler } from 'howler'
import {
  BarChart3,
  Check,
  Crown,
  Keyboard,
  Play,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { formatCredits, round2 } from '../core/format'
import {
  getGameGuide,
  type GameGuidePillar,
  type GameGuideSpec,
} from '../core/gameGuides'
import {
  ODDS_MODES,
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
} from '../core/oddsModeStore'
import type { GameSlug } from '../core/types'
import { walletStore } from '../core/walletStore'

export type GameFeatureSplashTab = 'guide' | 'paytable'
export type GameFeatureSplashPresentation = 'stage' | 'modal'

export interface GameFeatureSplashProps {
  slug: GameSlug | string
  open: boolean
  onClose: () => void
  onRequestOpen?: (tab?: GameFeatureSplashTab) => void
  initialTab?: GameFeatureSplashTab
  currentStake?: number
  presentation?: GameFeatureSplashPresentation
}

interface GuideEventDetail {
  slug?: string
  tab?: GameFeatureSplashTab | 'features' | 'controls'
}

const QUICK_PREVIEW_STAKES = [1, 5, 10, 25, 100] as const

/** Deterministic sparkle positions so overlay shimmer never uses Math.random(). */
const SPLASH_SPARKLES: ReadonlyArray<{
  left: string
  top: string
  size: number
  opacity: number
}> = [
  { left: '6%', top: '14%', size: 3, opacity: 0.7 },
  { left: '16%', top: '28%', size: 2, opacity: 0.5 },
  { left: '28%', top: '11%', size: 4, opacity: 0.65 },
  { left: '42%', top: '19%', size: 2.5, opacity: 0.55 },
  { left: '59%', top: '9%', size: 3.5, opacity: 0.7 },
  { left: '74%', top: '22%', size: 2.5, opacity: 0.5 },
  { left: '88%', top: '13%', size: 4, opacity: 0.75 },
  { left: '93%', top: '34%', size: 2.5, opacity: 0.55 },
  { left: '11%', top: '76%', size: 3, opacity: 0.5 },
  { left: '86%', top: '79%', size: 3.5, opacity: 0.6 },
]

function unlockStudioAudio() {
  try {
    const ctx = Howler.ctx
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {
        /* ignore browser autoplay promise rejection */
      })
    }
  } catch {
    /* ignore audio context access issues in headless environments */
  }
}

function formatMultiplierChip(mult: number, display?: string): string {
  if (display) return display
  const rounded = round2(mult)
  if (rounded >= 100) {
    return `${Math.round(rounded).toLocaleString('en-US')}×`
  }
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2).replace(/0$/, '')}×`
}

interface PillarVisualProps {
  pillar: GameGuidePillar
  coverUrl: string
  accentHex: string
  isSpotlight: boolean
}

function PillarVisual({ pillar, coverUrl, accentHex, isSpotlight }: PillarVisualProps) {
  const candidates = useMemo(() => {
    const list = [pillar.visualUrl, pillar.fallbackVisualUrl, coverUrl].filter(
      (url): url is string => Boolean(url),
    )
    return Array.from(new Set(list))
  }, [pillar.visualUrl, pillar.fallbackVisualUrl, coverUrl])

  const [candidateIdx, setCandidateIdx] = useState(0)
  useEffect(() => {
    setCandidateIdx(0)
  }, [pillar.visualUrl, pillar.fallbackVisualUrl, coverUrl])

  const activeSrc = candidates[candidateIdx]
  const isVignetteOrCover =
    Boolean(activeSrc) &&
    (activeSrc.includes('/vignettes/') ||
      activeSrc.includes('/covers/') ||
      activeSrc.includes('/backdrops/'))

  const handleError = useCallback(() => {
    setCandidateIdx((prev) => prev + 1)
  }, [])

  if (pillar.isMascotPortrait) {
    return (
      <div
        className="relative flex h-36 sm:h-40 w-full items-end justify-center overflow-hidden rounded-xl border border-white/10"
        style={{
          background: `radial-gradient(circle at 50% 62%, ${accentHex}38 0%, rgba(11,15,24,0.88) 72%)`,
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 bottom-0 h-24 rounded-full blur-2xl"
          style={{ backgroundColor: `${accentHex}45` }}
        />
        {activeSrc ? (
          <img
            src={activeSrc}
            alt={pillar.mascotName ? `${pillar.mascotName} mascot` : pillar.title}
            onError={handleError}
            className="relative z-10 h-full w-full object-contain object-bottom px-2 pt-1.5 drop-shadow-[0_12px_22px_rgba(0,0,0,0.82)] transition-transform duration-500 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="relative z-10 flex h-full w-full items-center justify-center">
            <Crown className="h-12 w-12 text-amber-300/80" />
          </div>
        )}

        {pillar.maxWinHighlight && (
          <div className="absolute inset-x-2 bottom-2 z-20 flex items-center justify-center">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/70 bg-gradient-to-r from-amber-500/95 via-yellow-300/95 to-amber-500/95 px-3 py-0.5 text-[11px] font-black tracking-[0.12em] text-[#170f02] uppercase shadow-[0_4px_18px_rgba(245,196,81,0.5)]">
              <Crown className="h-3 w-3 shrink-0" />
              <span>MAX WIN · {pillar.maxWinHighlight}</span>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className="relative flex h-36 sm:h-40 w-full items-center justify-center overflow-hidden rounded-xl border border-white/10"
      style={{
        background: `radial-gradient(circle at 50% 42%, ${accentHex}2e 0%, rgba(10,14,22,0.92) 74%)`,
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-24 w-24 rounded-full blur-2xl"
        style={{ backgroundColor: `${accentHex}38` }}
      />
      {activeSrc ? (
        <img
          src={activeSrc}
          alt={pillar.title}
          onError={handleError}
          className={`relative z-10 h-full w-full transition-transform duration-500 group-hover:scale-[1.05] ${
            isVignetteOrCover
              ? 'object-cover'
              : 'object-contain p-3 drop-shadow-[0_10px_20px_rgba(0,0,0,0.75)]'
          }`}
        />
      ) : (
        <div className="relative z-10 grid h-14 w-14 place-items-center rounded-2xl border border-white/15 bg-white/5">
          <Sparkles className="h-7 w-7" style={{ color: accentHex }} />
        </div>
      )}

      {isVignetteOrCover && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0b0f18]/85 via-transparent to-black/20"
        />
      )}

      {isSpotlight && pillar.maxWinHighlight && (
        <div className="absolute inset-x-2 bottom-2 z-20 flex items-center justify-center">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/70 bg-gradient-to-r from-amber-500/95 via-yellow-300/95 to-amber-500/95 px-3 py-0.5 text-[11px] font-black tracking-[0.12em] text-[#170f02] uppercase shadow-[0_4px_18px_rgba(245,196,81,0.5)]">
            <Crown className="h-3 w-3 shrink-0" />
            <span>MAX WIN · {pillar.maxWinHighlight}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function PaytableIcon({ src, label, accentHex }: { src?: string; label: string; accentHex?: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [src])

  if (!src || failed) {
    return (
      <div
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border text-[11px] font-black uppercase"
        style={{
          borderColor: `${accentHex ?? '#f5c451'}55`,
          backgroundColor: `${accentHex ?? '#f5c451'}1a`,
          color: accentHex ?? '#f5c451',
        }}
      >
        {label.slice(0, 2)}
      </div>
    )
  }

  return (
    <div
      className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg border bg-black/45 p-1"
      style={{ borderColor: `${accentHex ?? '#f5c451'}44` }}
    >
      <img
        src={src}
        alt={label}
        onError={() => setFailed(true)}
        className="h-full w-full object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]"
      />
    </div>
  )
}

export function GameFeatureSplash({
  slug,
  open,
  onClose,
  onRequestOpen,
  initialTab = 'guide',
  currentStake,
  presentation = 'stage',
}: GameFeatureSplashProps) {
  const guide: GameGuideSpec = useMemo(() => getGameGuide(slug), [slug])
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const isDismissed = walletStore((s) => s.dismissedIntros.includes(guide.slug))
  const setIntroDismissed = walletStore((s) => s.setIntroDismissed)

  const oddsMode = oddsModeStore((s) => s.mode)
  const setOddsMode = oddsModeStore((s) => s.setMode)
  const oddsCfg = useMemo(() => getOddsModeConfig(oddsMode), [oddsMode])
  const effectiveRtpPct = useMemo(
    () => oddsBoostedRtp(guide.rtpPct, oddsMode),
    [guide.rtpPct, oddsMode],
  )

  const [eventOpen, setEventOpen] = useState(false)
  const [eventPresentation, setEventPresentation] = useState<GameFeatureSplashPresentation | null>(
    null,
  )
  const [activeTab, setActiveTab] = useState<GameFeatureSplashTab>(initialTab)
  const [backdropFailed, setBackdropFailed] = useState(false)

  const resolvedInitialStake =
    typeof currentStake === 'number' && Number.isFinite(currentStake) && currentStake > 0
      ? round2(currentStake)
      : 10
  const [previewStake, setPreviewStake] = useState<number>(resolvedInitialStake)

  useEffect(() => {
    setBackdropFailed(false)
  }, [guide.backdropUrl])

  useEffect(() => {
    if (typeof currentStake === 'number' && Number.isFinite(currentStake) && currentStake > 0) {
      setPreviewStake(round2(currentStake))
    }
  }, [currentStake])

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab)
    }
  }, [open, initialTab, guide.slug])

  useEffect(() => {
    setEventOpen(false)
    setEventPresentation(null)
  }, [guide.slug])

  const isVisible = open || eventOpen
  const effectivePresentation: GameFeatureSplashPresentation =
    eventPresentation ?? presentation

  const handleDismiss = useCallback(() => {
    unlockStudioAudio()
    playSound('click')
    setEventOpen(false)
    setEventPresentation(null)
    onClose()
  }, [onClose])

  const dismissRef = useRef(handleDismiss)
  dismissRef.current = handleDismiss

  // Global event bridge so standalone slot consoles (`Paytable` / `Guide`) open this exact modal
  useEffect(() => {
    if (typeof document === 'undefined') return

    const onOpenGuideEvent = (event: Event) => {
      const custom = event as CustomEvent<GuideEventDetail | undefined>
      const detail = custom.detail
      if (detail?.slug) {
        const requestedGuide = getGameGuide(detail.slug)
        if (requestedGuide.slug !== guide.slug) return
      }
      const nextTab: GameFeatureSplashTab =
        detail?.tab === 'paytable' || detail?.tab === 'controls' ? 'paytable' : 'guide'
      setActiveTab(nextTab)
      if (onRequestOpen) {
        onRequestOpen(nextTab)
      } else {
        setEventPresentation('modal')
        setEventOpen(true)
      }
    }

    document.addEventListener('gampo:open-guide', onOpenGuideEvent)
    return () => {
      document.removeEventListener('gampo:open-guide', onOpenGuideEvent)
    }
  }, [guide.slug, onRequestOpen])

  // CRITICAL KEYBOARD ISOLATION: Capture-phase Space / Enter / Escape dismisses splash without triggering underlying game spin
  useEffect(() => {
    if (!isVisible || typeof window === 'undefined') return

    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      const isSpace = event.code === 'Space' || event.key === ' '
      const isEnter = event.key === 'Enter'
      const isEscape = event.key === 'Escape'
      if (!isSpace && !isEnter && !isEscape) return
      if (event.metaKey || event.ctrlKey || event.altKey) return

      const target = event.target instanceof Element ? event.target : null
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'checkbox'))
      ) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()

      if (event.repeat) return
      dismissRef.current()
    }

    window.addEventListener('keydown', handleCaptureKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleCaptureKeyDown, true)
    }
  }, [isVisible])

  const handleToggleDismissForever = useCallback(
    (checked: boolean) => {
      unlockStudioAudio()
      playSound('click')
      setIntroDismissed(guide.slug, checked)
    },
    [guide.slug, setIntroDismissed],
  )

  const handleSwitchTab = useCallback((next: GameFeatureSplashTab) => {
    unlockStudioAudio()
    playSound('click')
    setActiveTab(next)
  }, [])

  const isModal = effectivePresentation === 'modal'

  const overlayContent = (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          key={`splash-${guide.slug}-${effectivePresentation}`}
          role="dialog"
          aria-modal="true"
          aria-label={`${guide.title} feature guide and paytable`}
          data-feature-splash={guide.slug}
          initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.08 : 0.2 }}
          className={
            isModal
              ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-md sm:p-5'
              : 'absolute inset-0 z-30 flex flex-col overflow-hidden rounded-[inherit]'
          }
          onMouseDown={(event) => {
            if (isModal && event.target === event.currentTarget) {
              handleDismiss()
            }
          }}
        >
          <motion.div
            initial={
              reducedMotion
                ? { opacity: 1 }
                : { opacity: 0, scale: isModal ? 0.96 : 0.985, y: isModal ? 12 : 4 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: isModal ? 0.97 : 0.99 }
            }
            transition={{ duration: reducedMotion ? 0.08 : 0.24, ease: [0.22, 1, 0.36, 1] }}
            className={`relative flex w-full flex-col overflow-hidden text-[var(--text-primary)] ${
              isModal
                ? 'max-h-[92vh] max-w-[1040px] rounded-2xl border shadow-[0_28px_80px_rgba(0,0,0,0.85)]'
                : 'h-full min-h-full flex-1'
            }`}
            style={{
              borderColor: isModal ? `${guide.accentHex}55` : undefined,
              backgroundColor: '#080c13',
            }}
          >
            {/* Full-bleed atmospheric backdrop + themed cinema vignette */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              {!backdropFailed && (
                <img
                  src={guide.backdropUrl}
                  alt=""
                  onError={() => setBackdropFailed(true)}
                  className="h-full w-full scale-105 object-cover opacity-35 blur-[8px]"
                />
              )}
              <div
                className="absolute inset-0"
                style={{
                  background: `radial-gradient(ellipse 75% 50% at 50% 4%, ${guide.accentHex}34 0%, transparent 62%), radial-gradient(ellipse 65% 45% at 88% 92%, ${guide.secondaryHex}24 0%, transparent 60%), linear-gradient(180deg, rgba(8,12,19,0.72) 0%, rgba(7,10,16,0.92) 52%, rgba(6,9,14,0.98) 100%)`,
                }}
              />
              {/* Ornate luminous top rim */}
              <div
                className="absolute inset-x-0 top-0 h-[2px]"
                style={{
                  background: `linear-gradient(90deg, transparent 5%, ${guide.accentHex} 50%, transparent 95%)`,
                }}
              />
              {/* Subtle deterministic golden/accent dust sparkles */}
              {SPLASH_SPARKLES.map((dot, idx) => (
                <span
                  key={idx}
                  className="absolute rounded-full"
                  style={{
                    left: dot.left,
                    top: dot.top,
                    width: `${dot.size}px`,
                    height: `${dot.size}px`,
                    opacity: dot.opacity,
                    backgroundColor: idx % 2 === 0 ? '#fde68a' : guide.accentHex,
                    boxShadow: `0 0 ${dot.size * 3}px ${idx % 2 === 0 ? '#f5c451' : guide.accentHex}`,
                  }}
                />
              ))}
            </div>

            {/* Scrollable inner body */}
            <div className="relative z-10 flex min-h-0 flex-1 flex-col justify-between overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
              {/* Top Studio Crest + Mode Tabs + Starburst Epic Stamp */}
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {/* Left: Studio Crest, Metallic Title, 5-Bolt Volatility, Dynamic RTP */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-black tracking-[0.2em] uppercase"
                        style={{
                          borderColor: `${guide.accentHex}55`,
                          backgroundColor: `${guide.accentHex}1c`,
                          color: guide.accentHex,
                        }}
                      >
                        <Sparkles className="h-3 w-3 shrink-0" />
                        {guide.studioSubtitle}
                      </span>

                      {guide.epicBonusStamp && (
                        <span
                          className="inline-flex -rotate-2 items-center gap-1 rounded-md border border-amber-300/75 bg-gradient-to-r from-amber-500/90 via-yellow-300/95 to-orange-400/90 px-2.5 py-0.5 text-[10px] font-black tracking-[0.14em] text-[#1c1002] uppercase shadow-[0_0_20px_rgba(245,196,81,0.45)]"
                        >
                          <Zap className="h-3 w-3 fill-current" />
                          {guide.epicBonusStamp}
                        </span>
                      )}
                    </div>

                    <h2 className="mt-1.5 bg-gradient-to-b from-white via-white to-slate-300 bg-clip-text text-2xl font-black tracking-tight text-transparent uppercase drop-shadow-[0_3px_12px_rgba(0,0,0,0.75)] sm:text-3xl">
                      {guide.title}
                    </h2>

                    {/* 5-Bolt Volatility Lightning Meter + Effective RTP Pill + Max Win */}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <div
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-black/45 px-2.5 py-1 text-[10px] font-extrabold tracking-[0.12em] uppercase"
                        aria-label={`Volatility ${guide.volatilityLevel} out of 5 (${guide.volatilityLabel})`}
                      >
                        <span className="text-slate-400">VOLATILITY</span>
                        <span className="inline-flex items-center gap-0.5">
                          {[1, 2, 3, 4, 5].map((bolt) => {
                            const lit = bolt <= guide.volatilityLevel
                            return (
                              <Zap
                                key={bolt}
                                className={`h-3.5 w-3.5 transition ${
                                  lit
                                    ? 'fill-amber-400 text-amber-300 drop-shadow-[0_0_6px_rgba(251,191,36,0.8)]'
                                    : 'text-slate-600/70'
                                }`}
                              />
                            )
                          })}
                        </span>
                        <span className="ml-0.5 text-amber-200">{guide.volatilityLabel}</span>
                      </div>

                      <span
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-extrabold tabular-nums"
                        style={{
                          borderColor: `${oddsCfg.accentHex}50`,
                          backgroundColor: `${oddsCfg.accentHex}1a`,
                          color: oddsCfg.accentHex,
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 rounded-full shadow-[0_0_6px_currentColor]"
                          style={{ backgroundColor: oddsCfg.accentHex }}
                        />
                        {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
                      </span>

                      <span className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[10px] font-black tracking-[0.1em] text-amber-200 uppercase">
                        <Crown className="h-3 w-3 text-amber-300" />
                        MAX {guide.maxWin}
                      </span>
                    </div>
                  </div>

                  {/* Right: 2 Crisp Mode Tabs + Close Button */}
                  <div className="flex shrink-0 items-center gap-2">
                    <div
                      role="tablist"
                      aria-label="Guide sections"
                      className="inline-flex rounded-xl border border-white/12 bg-black/55 p-1 backdrop-blur-sm"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'guide'}
                        onClick={() => handleSwitchTab('guide')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                          activeTab === 'guide'
                            ? 'bg-white/14 text-white shadow-sm ring-1 ring-white/20'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                        <span>Feature Guide</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'paytable'}
                        onClick={() => handleSwitchTab('paytable')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                          activeTab === 'paytable'
                            ? 'bg-white/14 text-white shadow-sm ring-1 ring-white/20'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <BarChart3 className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Paytable &amp; Controls</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleDismiss}
                      aria-label="Close feature guide"
                      title="Close (Esc)"
                      className="grid h-9 w-9 place-items-center rounded-xl border border-white/12 bg-black/55 text-slate-300 transition hover:border-white/30 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Main Tab Content */}
                {activeTab === 'guide' ? (
                  <div className="mt-1 grid grid-cols-1 gap-3.5 md:grid-cols-3">
                    {guide.pillars.map((pillar, index) => {
                      const stepNum = `0${index + 1}`
                      const isSpotlight = index === 2
                      return (
                        <article
                          key={`${guide.slug}-pillar-${index}`}
                          className="group relative flex flex-col overflow-hidden rounded-2xl border bg-[#0e1420]/90 p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.52)] transition duration-200 hover:-translate-y-0.5"
                          style={{
                            borderColor: isSpotlight
                              ? 'rgba(251, 191, 36, 0.42)'
                              : `${guide.accentHex}38`,
                          }}
                        >
                          {/* Ornate themed top glow rim */}
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                            style={{
                              background: isSpotlight
                                ? 'linear-gradient(90deg, transparent, #f5c451, transparent)'
                                : `linear-gradient(90deg, transparent, ${guide.accentHex}, transparent)`,
                            }}
                          />

                          {/* Pillar Header */}
                          <div className="mb-2.5 flex items-center justify-between gap-2">
                            <span
                              className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-black tracking-[0.14em] uppercase"
                              style={{
                                borderColor: isSpotlight
                                  ? 'rgba(251, 191, 36, 0.45)'
                                  : `${guide.accentHex}45`,
                                backgroundColor: isSpotlight
                                  ? 'rgba(251, 191, 36, 0.14)'
                                  : `${guide.accentHex}18`,
                                color: isSpotlight ? '#fde68a' : guide.accentHex,
                              }}
                            >
                              {pillar.tag}
                            </span>
                            <span className="font-mono text-[10px] font-extrabold text-slate-500">
                              {stepNum}
                            </span>
                          </div>

                          {/* Illustrated Visual Showcase */}
                          <PillarVisual
                            pillar={pillar}
                            coverUrl={guide.coverUrl}
                            accentHex={isSpotlight ? '#f5c451' : guide.accentHex}
                            isSpotlight={isSpotlight}
                          />

                          {/* Pillar Copy */}
                          <h3 className="mt-3 text-sm font-black tracking-tight text-white">
                            {pillar.title}
                          </h3>
                          <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-300/90">
                            {pillar.description}
                          </p>

                          {/* Floating Multiplier / Feature Chips */}
                          {pillar.chips && pillar.chips.length > 0 && (
                            <div className="mt-3 flex flex-wrap items-center gap-1.5">
                              {pillar.chips.map((chip) => (
                                <span
                                  key={chip}
                                  className="inline-flex items-center rounded-md border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[10px] font-black tracking-[0.08em] text-slate-100 uppercase"
                                >
                                  {chip}
                                </span>
                              ))}
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                ) : (
                  /* TAB 2: Dynamic Stake-Scaled Paytable, Controls & Odds Mode RTP Breakdown */
                  <div className="mt-1 flex flex-col gap-3.5">
                    {/* Live Stake Scaler Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-extrabold tracking-[0.12em] text-slate-400 uppercase">
                          Dynamic Payout Preview Stake
                        </span>
                        <span className="rounded-md border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-xs font-black text-emerald-300 tabular-nums">
                          {formatCredits(previewStake)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {QUICK_PREVIEW_STAKES.map((amt) => {
                          const selected = Math.abs(previewStake - amt) < 0.001
                          return (
                            <button
                              key={amt}
                              type="button"
                              onClick={() => {
                                playSound('click')
                                setPreviewStake(amt)
                              }}
                              className={`rounded-lg border px-2.5 py-1 text-[11px] font-extrabold tabular-nums transition ${
                                selected
                                  ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                                  : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25 hover:text-white'
                              }`}
                            >
                              {amt} GC
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Paytable Rows Grid */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {guide.paytableRows.map((row) => (
                        <div
                          key={row.id}
                          className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-[#0e1420]/90 p-2.5"
                        >
                          <PaytableIcon
                            src={row.iconUrl}
                            label={row.label}
                            accentHex={row.accentHex ?? guide.accentHex}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-extrabold text-white">
                                {row.label}
                              </span>
                              {row.badge && (
                                <span
                                  className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-black tracking-wider uppercase"
                                  style={{
                                    backgroundColor: `${row.accentHex ?? guide.accentHex}24`,
                                    color: row.accentHex ?? guide.accentHex,
                                  }}
                                >
                                  {row.badge}
                                </span>
                              )}
                            </div>

                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {row.tiers.map((tier) => (
                                <div
                                  key={`${row.id}-${tier.label}`}
                                  className="inline-flex items-baseline gap-1 rounded-md border border-white/8 bg-black/45 px-1.5 py-0.5 text-[10px] tabular-nums"
                                >
                                  <span className="font-bold text-slate-400">{tier.label}</span>
                                  <span className="font-black text-amber-300">
                                    {formatMultiplierChip(tier.multiplier, tier.display)}
                                  </span>
                                  {tier.multiplier > 0 && (
                                    <span className="font-semibold text-emerald-300">
                                      ({formatCredits(tier.multiplier * previewStake)})
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>

                            {row.note && (
                              <p className="mt-1 text-[10px] leading-snug text-slate-400">
                                {row.note}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Controls + Practice Odds RTP Breakdown */}
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {/* Keyboard & Quick Controls */}
                      <div className="rounded-xl border border-white/10 bg-black/40 p-3">
                        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-extrabold tracking-[0.12em] text-slate-300 uppercase">
                          <Keyboard className="h-3.5 w-3.5 text-sky-400" />
                          <span>Controls &amp; Shortcuts</span>
                        </div>
                        <div className="space-y-1.5">
                          {guide.controls.map((ctrl) => (
                            <div
                              key={ctrl.keys}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <kbd className="rounded-md border border-white/15 bg-white/[0.08] px-2 py-0.5 font-mono text-[10px] font-bold text-slate-100">
                                {ctrl.keys}
                              </kbd>
                              <span className="text-right text-[11px] text-slate-300">
                                {ctrl.action}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Practice Odds Mode RTP Breakdown */}
                      <div className="rounded-xl border border-white/10 bg-black/40 p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11px] font-extrabold tracking-[0.12em] text-slate-300 uppercase">
                            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                            <span>Practice Odds Modes · RTP</span>
                          </div>
                          <span className="text-[10px] text-slate-400">
                            Base {guide.rtpPct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {ODDS_MODES.map((m) => {
                            const active = oddsMode === m.id
                            const rtp = oddsBoostedRtp(guide.rtpPct, m.id)
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  playSound('click')
                                  setOddsMode(m.id)
                                }}
                                className={`flex flex-col items-start rounded-lg border p-2 text-left transition ${
                                  active
                                    ? 'bg-white/[0.09] shadow-sm'
                                    : 'border-white/8 bg-white/[0.02] opacity-80 hover:opacity-100'
                                }`}
                                style={{
                                  borderColor: active ? `${m.accentHex}88` : undefined,
                                }}
                              >
                                <span
                                  className="text-[10px] font-black tracking-wider uppercase"
                                  style={{ color: m.accentHex }}
                                >
                                  {m.shortLabel}
                                </span>
                                <span className="mt-0.5 text-sm font-black text-white tabular-nums">
                                  {rtp.toFixed(2)}%
                                </span>
                                <span className="text-[9px] text-slate-400">
                                  {active ? 'Active Mode' : 'Click to use'}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                        <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
                          {guide.probabilitySummary} Virtual practice credits (GC) only — no real money is wagered or paid out.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom Action Strip */}
              <div className="mt-4 flex flex-col items-center justify-between gap-3 border-t border-white/10 pt-3.5 sm:flex-row">
                <label className="inline-flex cursor-pointer select-none items-center gap-2 text-xs font-semibold text-slate-300 transition hover:text-white">
                  <span className="relative inline-flex h-4 w-4 items-center justify-center">
                    <input
                      type="checkbox"
                      checked={isDismissed}
                      onChange={(event) => {
                        handleToggleDismissForever(event.target.checked)
                        event.currentTarget.blur()
                      }}
                      className="peer sr-only"
                    />
                    <span
                      className={`grid h-4 w-4 place-items-center rounded border transition ${
                        isDismissed
                          ? 'border-emerald-400 bg-emerald-500 text-[#041d08]'
                          : 'border-white/25 bg-black/50 text-transparent'
                      }`}
                    >
                      <Check className="h-3 w-3 stroke-[3]" />
                    </span>
                  </span>
                  <span>Don&apos;t show intro again for this game</span>
                </label>

                <button
                  type="button"
                  onClick={handleDismiss}
                  className="gampo-cta-primary group relative inline-flex w-full items-center justify-center gap-2.5 overflow-hidden rounded-xl px-6 py-3 text-xs font-black tracking-[0.14em] uppercase sm:w-auto sm:min-w-[320px] sm:text-sm"
                >
                  <Play className="h-4 w-4 fill-current transition-transform group-hover:scale-110" />
                  <span>CLICK OR PRESS SPACE TO CONTINUE</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  if (isModal && typeof document !== 'undefined') {
    return createPortal(overlayContent, document.body)
  }

  return overlayContent
}

export default GameFeatureSplash
