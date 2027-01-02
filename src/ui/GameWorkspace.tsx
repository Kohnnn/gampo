import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BarChart3,
  HelpCircle,
  Info,
  Maximize2,
  Minimize2,
  Music,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react'
import { getGame } from '../core/catalog'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../core/oddsModeStore'
import { walletStore, type AppSkin } from '../core/walletStore'
import { audioEngine, bgmEngine, playSound } from '../core/audio'
import type { BetResult, GameSlug, LedgerEntry } from '../core/types'
import { BetDock } from './BetDock'
import { FairnessModal } from './FairnessModal'
import {
  GameFeatureSplash,
  type GameFeatureSplashPresentation,
  type GameFeatureSplashTab,
} from './GameFeatureSplash'
import { GamesForYouStrip } from './GamesForYouStrip'
import { LiveBetsTable } from './LiveBetsTable'
import { LiveStatsModal } from './LiveStatsModal'
import { openStudioJukebox } from './StudioJukeboxModal'

interface SettledGameRound {
  id: string
  won: boolean
  multiplier: number
  payout: number
  stake: number
}

interface HypeReaction {
  id: string
  label: string
  accentHex: string
}

function deriveGameRounds(
  history: readonly LedgerEntry[],
  slug: GameSlug,
  activeRound?: boolean,
): SettledGameRound[] {
  const rounds: SettledGameRound[] = []
  let pending: { id: string; stake: number } | null = null

  for (const entry of history) {
    if (entry.game !== slug) continue
    if (entry.kind === 'stake') {
      if (pending) {
        rounds.push({
          id: pending.id,
          won: false,
          multiplier: 0,
          payout: 0,
          stake: pending.stake,
        })
      }
      pending = { id: entry.id, stake: Math.abs(entry.amount) }
    } else if (entry.kind === 'return') {
      const stake = pending?.stake ?? 0
      const payout = entry.amount
      const metaMult = Number(entry.meta?.multiplier)
      const multiplier =
        Number.isFinite(metaMult) && metaMult > 0
          ? metaMult
          : stake > 0
            ? payout / stake
            : 0
      const won = payout > 0 && (stake === 0 || payout >= stake)
      rounds.push({
        id: entry.id,
        won,
        multiplier,
        payout,
        stake,
      })
      pending = null
    }
  }

  if (pending && !activeRound) {
    rounds.push({
      id: pending.id,
      won: false,
      multiplier: 0,
      payout: 0,
      stake: pending.stake,
    })
  }

  return rounds
}

function pickHypeReaction(
  round: SettledGameRound,
  streak: number,
  roundIndex: number,
): HypeReaction | null {
  if (!round.won) return null
  if (round.multiplier >= 10) {
    return { id: round.id, label: 'MEGA HIT!', accentHex: '#f5c451' }
  }
  if (round.multiplier >= 5) {
    return {
      id: round.id,
      label: roundIndex % 2 === 0 ? 'MEGA HIT!' : 'CRUSHING IT!',
      accentHex: '#f5c451',
    }
  }
  if (streak >= 4) {
    return { id: round.id, label: 'ON FIRE!', accentHex: '#fb923c' }
  }
  if (streak === 3) {
    return { id: round.id, label: 'CRUSHING IT!', accentHex: '#00e701' }
  }
  if (streak >= 2) {
    return { id: round.id, label: 'HOT HAND!', accentHex: '#00e701' }
  }
  return null
}

export interface GameWorkspaceProps {
  game: GameSlug
  children?: ReactNode
  onPlay?: (stake: number, mode: 'manual' | 'auto') => void
  results?: BetResult[]
  betDockChildren?: ReactNode
  hideBetDock?: boolean
  activeRound?: boolean
  onCashOut?: () => void
  minStake?: number
  maxStake?: number
  supportsAuto?: boolean
  onAutoTick?: () => Promise<{ profit: number; won: boolean } | void>
  hotkeyEnabled?: boolean
  expectedMultiplier?: number
  turboMode?: boolean
  skin?: AppSkin
  stake?: number
  onStakeChange?: (stake: number) => void
}

export function GameWorkspace({
  game,
  children,
  onPlay,
  results = [],
  betDockChildren,
  hideBetDock = false,
  activeRound,
  onCashOut,
  minStake,
  maxStake,
  supportsAuto,
  onAutoTick,
  hotkeyEnabled,
  expectedMultiplier,
  turboMode: turboModeProp,
  skin: skinProp,
  stake,
  onStakeChange,
}: GameWorkspaceProps) {
  void results
  const info = useMemo(() => getGame(game), [game])
  const pinned = walletStore((s) => s.pinnedGames.includes(game))
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const recordGameVisit = walletStore((s) => s.recordGameVisit)
  const bestMultiplier = walletStore((s) => s.bestMultiplierByGame[game] ?? 0)
  const soundMuted = walletStore((s) => s.soundMuted)
  const bgmEnabled = walletStore((s) => s.bgmEnabled)
  const toggleBgm = walletStore((s) => s.toggleBgm)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)
  const storeTurboMode = walletStore((s) => s.turboMode)
  const toggleTurboMode = walletStore((s) => s.toggleTurboMode)
  const storeSkin = walletStore((s) => s.skin)
  const history = walletStore((s) => s.history)
  const reducedMotion = walletStore((s) => s.reducedMotion)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = useMemo(() => getOddsModeConfig(oddsMode), [oddsMode])
  const effectiveRtpPct = useMemo(
    () => oddsBoostedRtp(info.rtpPct, oddsMode),
    [info.rtpPct, oddsMode],
  )

  const effectiveTurbo = turboModeProp ?? storeTurboMode
  const activeSkin = skinProp ?? storeSkin

  useEffect(() => { recordGameVisit(game) }, [game, recordGameVisit])

  const [fairness, setFairness] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [theater, setTheater] = useState(false)
  const [splashOpen, setSplashOpen] = useState<boolean>(false)
  const [splashTab, setSplashTab] = useState<GameFeatureSplashTab>('guide')
  const [splashPresentation, setSplashPresentation] =
    useState<GameFeatureSplashPresentation>('modal')
  const [hypeChip, setHypeChip] = useState<HypeReaction | null>(null)
  const infoPopoverRef = useRef<HTMLDivElement>(null)
  const lastReactedRoundRef = useRef<{ slug: GameSlug; id: string; seeded: boolean }>({
    slug: info.slug,
    id: '',
    seeded: false,
  })
  const hypeTimerRef = useRef<number | null>(null)

  const gameHistory = useMemo(
    () => history.filter((entry) => entry.game === info.slug),
    [history, info.slug],
  )

  const { settledCount, latestSettledRound, winStreak } = useMemo(() => {
    const rounds = deriveGameRounds(gameHistory, info.slug, activeRound)
    let streak = 0
    for (let i = rounds.length - 1; i >= 0; i -= 1) {
      if (rounds[i].won) streak += 1
      else break
    }
    return {
      settledCount: rounds.length,
      latestSettledRound: rounds.length > 0 ? rounds[rounds.length - 1] : null,
      winStreak: streak,
    }
  }, [gameHistory, info.slug, activeRound])

  useEffect(() => {
    const latest = latestSettledRound

    if (!lastReactedRoundRef.current.seeded || lastReactedRoundRef.current.slug !== info.slug) {
      const switchedSlug = lastReactedRoundRef.current.slug !== info.slug
      lastReactedRoundRef.current = {
        slug: info.slug,
        id: latest?.id ?? '',
        seeded: true,
      }
      if (switchedSlug) {
        setHypeChip(null)
        if (hypeTimerRef.current !== null) {
          window.clearTimeout(hypeTimerRef.current)
          hypeTimerRef.current = null
        }
      }
      return
    }

    if (!latest || latest.id === lastReactedRoundRef.current.id) return
    lastReactedRoundRef.current.id = latest.id

    const nextReaction = pickHypeReaction(latest, winStreak, settledCount)
    if (!nextReaction) return

    setHypeChip(nextReaction)
    if (hypeTimerRef.current !== null) {
      window.clearTimeout(hypeTimerRef.current)
    }
    hypeTimerRef.current = window.setTimeout(() => {
      setHypeChip(null)
      hypeTimerRef.current = null
    }, 2400)
  }, [latestSettledRound, settledCount, winStreak, info.slug])

  useEffect(() => {
    return () => {
      if (hypeTimerRef.current !== null) {
        window.clearTimeout(hypeTimerRef.current)
        hypeTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    bgmEngine.setGameTheme(info.slug, 'idle')
    return () => {
      bgmEngine.stopBgm()
    }
  }, [info.slug])

  useEffect(() => {
    setSplashTab('guide')
    setSplashPresentation('modal')
    setSplashOpen(false)
  }, [game, info.slug])

  useEffect(() => {
    if (!infoOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInfoOpen(false)
    }
    const onMouseDown = (event: MouseEvent) => {
      if (infoPopoverRef.current && !infoPopoverRef.current.contains(event.target as Node)) {
        setInfoOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onMouseDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onMouseDown)
    }
  }, [infoOpen])

  const handleToggleSound = useCallback(() => {
    const nextMuted = !soundMuted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
    if (!nextMuted) playSound('click')
  }, [soundMuted, setAudioPrefs])

  const handleToggleBgm = useCallback(() => {
    const nextEnabled = !bgmEnabled
    toggleBgm()
    bgmEngine.setEnabled(nextEnabled)
    playSound('click')
  }, [bgmEnabled, toggleBgm])

  const handleToggleTurbo = useCallback(() => {
    playSound('click')
    toggleTurboMode()
  }, [toggleTurboMode])

  const handleToggleTheater = useCallback(() => {
    playSound('click')
    setTheater((prev) => !prev)
  }, [])

  const handleOpenLiveStats = useCallback(() => {
    playSound('click')
    setStatsOpen((prev) => !prev)
  }, [])

  const handleOpenGuide = useCallback((tab: GameFeatureSplashTab = 'guide') => {
    playSound('click')
    setSplashTab(tab)
    setSplashPresentation('modal')
    setSplashOpen(true)
  }, [])

  const handleRequestOpenGuide = useCallback((tab: GameFeatureSplashTab = 'guide') => {
    setSplashTab(tab)
    setSplashPresentation('modal')
    setSplashOpen(true)
  }, [])

  const handleCloseSplash = useCallback(() => {
    setSplashOpen(false)
  }, [])

  return (
    <div
      data-workspace-skin={activeSkin}
      className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      <main
        className={`mx-auto px-2 py-1.5 transition-[max-width] duration-200 sm:px-5 sm:py-4 lg:px-6 ${
          theater || hideBetDock ? 'max-w-[1440px]' : 'max-w-[1280px]'
        } ${theater ? '!max-w-none' : ''}`}
      >
        {/* Single Unified Flush-Welded Split-Card Cinema Stage Cabinet */}
        <div className="gampo-glass relative overflow-x-clip rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_20px_54px_rgba(0,0,0,0.62)] ring-1 ring-white/[0.05] lg:overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px]"
            style={{
              background: `linear-gradient(90deg, transparent 4%, ${info.accent}99 50%, transparent 96%)`,
            }}
          />
          <div className="flex flex-col lg:flex-row">
            {/* Left 300px Flush BetDock Column (Stage-First order-2 & sticky thumb-dock on mobile, left order-1 on desktop) */}
            {!hideBetDock && (
              <div className="order-2 sticky bottom-0 z-30 w-full md:static md:z-auto lg:order-1 lg:flex lg:w-[300px] lg:shrink-0">
                <BetDock
                  game={game}
                  onPlay={onPlay}
                  activeRound={activeRound}
                  onCashOut={onCashOut}
                  minStake={minStake}
                  maxStake={maxStake}
                  supportsAuto={supportsAuto}
                  onAutoTick={onAutoTick}
                  hotkeyEnabled={hotkeyEnabled}
                  expectedMultiplier={expectedMultiplier}
                  turboMode={effectiveTurbo}
                  stake={stake}
                  onStakeChange={onStakeChange}
                  embedded
                >
                  {betDockChildren}
                </BetDock>
              </div>
            )}

            {/* Right Huge Centered Dark Stage Canvas (Stage-First order-1 on mobile/tablet, right order-2 on desktop) */}
            <section
              aria-label={`${info.title} stage`}
              className={`relative order-1 flex min-w-0 flex-1 items-center justify-center overflow-x-clip lg:overflow-hidden rounded-t-xl bg-[radial-gradient(circle_at_top,var(--bg-stage-glow),transparent_58%),var(--bg-canvas)] transition-[min-height] duration-200 lg:order-2 lg:rounded-none ${
                hideBetDock ? 'p-1.5 sm:p-3.5 lg:p-4' : 'p-2 sm:p-5'
              } ${
                theater
                  ? 'min-h-[260px] sm:min-h-[400px] lg:min-h-[650px]'
                  : 'min-h-[235px] sm:min-h-[360px] lg:min-h-[540px]'
              }`}
            >
              <div className="w-full">{children}</div>
              <GameFeatureSplash
                slug={game}
                open={splashOpen}
                onClose={handleCloseSplash}
                onRequestOpen={handleRequestOpenGuide}
                initialTab={splashTab}
                currentStake={stake}
                presentation={splashPresentation}
              />
            </section>
          </div>

          {/* Floating Non-Blocking Studio Hype Chip (out-of-flow so utility bar never shifts or wraps) */}
          <div className="pointer-events-none absolute bottom-[54px] left-3 z-30 sm:left-4">
            <AnimatePresence mode="wait">
              {hypeChip && (
                <motion.span
                  key={hypeChip.id}
                  aria-live="polite"
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.84, y: 4 }}
                  animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: -4 }}
                  transition={{ duration: reducedMotion ? 0.08 : 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.12em] shadow-lg backdrop-blur-md"
                  style={{
                    borderColor: `${hypeChip.accentHex}70`,
                    backgroundColor: `${hypeChip.accentHex}22`,
                    color: hypeChip.accentHex,
                  }}
                >
                  <Sparkles className="h-3 w-3 shrink-0" />
                  {hypeChip.label}
                </motion.span>
              )}
            </AnimatePresence>
          </div>

          {/* Slim 48px Utility Bar directly attached to bottom of game frame */}
          <div className="relative flex h-12 min-h-[48px] flex-nowrap items-center justify-between gap-2 rounded-b-xl border-t border-[var(--border)] bg-[var(--bg-panel)] px-3 sm:px-4 lg:rounded-none">
            {/* Left: Pure V1 Script GamPo Wordmark + Game Title + Live Boosted RTP + Win-Streak */}
            <div className="no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto">
              <Link
                to="/"
                title="Back to Lobby"
                aria-label="Back to GamPo Lobby"
                className="inline-flex shrink-0 items-center rounded-md py-0.5 transition hover:opacity-90"
              >
                <span className="gampo-wordmark text-[18px] md:text-[22px]">GamPo</span>
              </Link>

              <span className="h-4 w-px shrink-0 bg-[var(--border)]" aria-hidden="true" />

              <h1 className="shrink-0 whitespace-nowrap text-sm font-extrabold tracking-tight text-[var(--text-primary)]">
                {info.title}
              </h1>

              {bestMultiplier > 0 && (
                <span title={`Personal best ${bestMultiplier.toFixed(2)}×`} className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/12 px-2 py-0.5 text-[10px] font-black text-amber-300">
                  🏆 PB {bestMultiplier.toFixed(1)}×
                </span>
              )}

              <span
                title={`Odds Mode: ${oddsCfg.label} (Base ${info.rtpPct.toFixed(1)}% → Effective ${effectiveRtpPct.toFixed(1)}% RTP)`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-bold tabular-nums"
                style={{
                  borderColor: `${oddsCfg.accentHex}45`,
                  backgroundColor: `${oddsCfg.accentHex}16`,
                  color: oddsCfg.accentHex,
                }}
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full shadow-[0_0_6px_currentColor]"
                  style={{ backgroundColor: oddsCfg.accentHex, color: oddsCfg.accentHex }}
                />
                {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
              </span>

              {winStreak >= 2 && (
                <span
                  aria-live="polite"
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider tabular-nums ${
                    winStreak >= 4
                      ? 'border-orange-400/60 bg-gradient-to-r from-orange-500/25 via-amber-400/20 to-rose-500/25 text-amber-200 shadow-[0_0_12px_rgba(251,146,60,0.32)]'
                      : 'border-amber-400/45 bg-amber-500/16 text-amber-300'
                  }`}
                >
                  🔥 {winStreak}× STREAK
                </span>
              )}
            </div>

            {/* Right: Instant/Turbo, Sound, Theater Wide, Live Stats, Pin, Info Popover, Fairness Shield */}
            <div className="flex shrink-0 flex-nowrap items-center gap-1">
              {/* Instant / Turbo Lightning toggle */}
              <button
                type="button"
                onClick={handleToggleTurbo}
                aria-label={effectiveTurbo ? 'Disable turbo mode' : 'Enable turbo mode'}
                aria-pressed={effectiveTurbo}
                title={effectiveTurbo ? 'Turbo Mode On' : 'Instant / Turbo Mode'}
                className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                  effectiveTurbo
                    ? 'bg-[var(--accent-gold)]/15 text-[var(--accent-gold)] ring-1 ring-[var(--accent-gold)]/40'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Zap className={`h-4 w-4 ${effectiveTurbo ? 'fill-current' : ''}`} />
              </button>

              {/* Sound toggle */}
              <button
                type="button"
                onClick={handleToggleSound}
                aria-label={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
                title={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
                className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                  soundMuted
                    ? 'text-[var(--text-muted)]/60 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>

              {/* Studio BGM toggle */}
              <button
                type="button"
                onClick={handleToggleBgm}
                aria-label={bgmEnabled ? 'Disable studio BGM' : 'Enable studio BGM'}
                aria-pressed={bgmEnabled}
                title="Toggle Studio BGM"
                className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                  bgmEnabled && !soundMuted
                    ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/35'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Music className="h-4 w-4" />
              </button>

              {/* Studio Jukebox & Audio Mixer */}
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  openStudioJukebox()
                }}
                aria-label="Open Studio Jukebox & Audio Mixer"
                title="Studio Jukebox & Audio Mixer"
                className="grid h-8 w-8 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-amber-300"
              >
                <Sliders className="h-4 w-4" />
              </button>

              {/* Theater Wide Mode toggle */}
              <button
                type="button"
                onClick={handleToggleTheater}
                aria-label={theater ? 'Exit theater wide mode' : 'Enter theater wide mode'}
                aria-pressed={theater}
                title={theater ? 'Standard width' : 'Theater Wide Mode'}
                className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                  theater
                    ? 'bg-[var(--bg-surface-hover)] text-[var(--accent-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {theater ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>

              {/* Live Stats button (toggles floating Live Stats mini-modal) */}
              <button
                type="button"
                onClick={handleOpenLiveStats}
                aria-label="Toggle live session stats"
                aria-pressed={statsOpen}
                title="Live Session Stats & PnL"
                className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                  statsOpen
                    ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/35'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent-primary)]'
                }`}
              >
                <BarChart3 className="h-4 w-4" />
              </button>

              {/* Pin Star */}
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  togglePinnedGame(game)
                }}
                aria-label={pinned ? `Unpin ${info.title}` : `Pin ${info.title}`}
                aria-pressed={pinned}
                title={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
                className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                  pinned
                    ? 'text-[var(--accent-gold)] hover:bg-[var(--bg-surface-hover)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent-gold)]'
                }`}
              >
                <Star className={`h-4 w-4 ${pinned ? 'fill-current' : ''}`} />
              </button>

              {/* Info / Probability Popover */}
              <div ref={infoPopoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setInfoOpen((prev) => !prev)
                  }}
                  aria-label="Game probability and math info"
                  aria-expanded={infoOpen}
                  title="Probability & Math Summary"
                  className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                    infoOpen
                      ? 'bg-[var(--bg-surface-hover)] text-[var(--accent-secondary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Info className="h-4 w-4" />
                </button>

                {infoOpen && (
                  <div
                    role="dialog"
                    aria-label={`${info.title} probability summary`}
                    className="absolute bottom-11 right-0 z-50 w-[min(360px,calc(100vw-2rem))] rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-[0_18px_44px_rgba(0,0,0,0.58)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent-secondary)]">
                          Probability &amp; Math
                        </p>
                        <h2 className="mt-0.5 text-sm font-extrabold text-[var(--text-primary)]">
                          {info.title} · {info.subtitle}
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInfoOpen(false)}
                        aria-label="Close probability summary"
                        className="grid h-6 w-6 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <p className="mt-2.5 text-xs leading-5 text-[var(--text-secondary)]">
                      {info.probabilitySummary}
                    </p>

                    <div className="mt-3 grid grid-cols-3 gap-1.5 text-center text-[11px]">
                      <div className="rounded-lg bg-[var(--bg-canvas)] px-2 py-1.5">
                        <span className="block text-[9px] uppercase text-[var(--text-muted)]">RTP</span>
                        <strong className="font-extrabold text-[var(--accent-primary)] tabular-nums">
                          {info.rtpPct.toFixed(2)}%
                        </strong>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-canvas)] px-2 py-1.5">
                        <span className="block text-[9px] uppercase text-[var(--text-muted)]">Edge</span>
                        <strong className="font-extrabold text-[var(--text-primary)] tabular-nums">
                          {info.houseEdgePct.toFixed(2)}%
                        </strong>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-canvas)] px-2 py-1.5">
                        <span className="block text-[9px] uppercase text-[var(--text-muted)]">Engine</span>
                        <strong className="font-extrabold capitalize text-[var(--text-secondary)]">
                          {info.engine}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <span className="mx-0.5 h-4 w-px bg-[var(--border)]" aria-hidden="true" />

              {/* Universal 3-Pillar Feature Splash & Dynamic Paytable Guide */}
              <button
                type="button"
                onClick={() => handleOpenGuide('guide')}
                aria-label="Open feature guide and paytable"
                title="How to Play · Feature Guide & Paytable"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-amber-400/55 hover:bg-[var(--bg-surface-hover)] hover:text-amber-300"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>Guide</span>
              </button>

              {/* Quick Jump to Live Feed below the fold */}
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  document.getElementById('gampo-live-feed')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
                aria-label="Jump to live feed"
                title="Jump down to Live Feed"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2 text-[11px] font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-secondary)]/50 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <span aria-hidden="true">↓</span>
                <span className="hidden lg:inline">Feed</span>
              </button>

              {/* Fairness Shield */}
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  setFairness(true)
                }}
                aria-label="Verify fairness"
                title="Verify Provable Fairness"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent-primary)]"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Fairness</span>
              </button>
            </div>
          </div>
        </div>

        {/* Curated Related Games Discovery Carousel */}
        <GamesForYouStrip currentGame={game} className="mt-4" />

        {/* Sleek Tabbed Live Feed directly below the discovery shelf */}
        <div id="gampo-live-feed" className="mt-4 scroll-mt-20">
          <LiveBetsTable currentGame={game} />
        </div>
      </main>

      <FairnessModal open={fairness} onClose={() => setFairness(false)} game={game} />
      <LiveStatsModal open={statsOpen} onClose={() => setStatsOpen(false)} />
    </div>
  )
}
