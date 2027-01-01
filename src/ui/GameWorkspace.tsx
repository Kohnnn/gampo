import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  BarChart3,
  Info,
  Maximize2,
  Minimize2,
  Music,
  ShieldCheck,
  Star,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react'
import { getGame } from '../core/catalog'
import { walletStore, type AppSkin } from '../core/walletStore'
import { audioEngine, bgmEngine, playSound } from '../core/audio'
import type { BetResult, GameSlug } from '../core/types'
import { BetDock } from './BetDock'
import { FairnessModal } from './FairnessModal'
import { LiveBetsTable } from './LiveBetsTable'
import { LiveStatsModal } from './LiveStatsModal'

export interface GameWorkspaceProps {
  game: GameSlug
  children?: ReactNode
  onPlay?: (stake: number, mode: 'manual' | 'auto') => void
  results?: BetResult[]
  betDockChildren?: ReactNode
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
}

export function GameWorkspace({
  game,
  children,
  onPlay,
  results = [],
  betDockChildren,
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
}: GameWorkspaceProps) {
  void results
  const info = getGame(game)
  const pinned = walletStore((s) => s.pinnedGames.includes(game))
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const soundMuted = walletStore((s) => s.soundMuted)
  const bgmEnabled = walletStore((s) => s.bgmEnabled)
  const toggleBgm = walletStore((s) => s.toggleBgm)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)
  const storeTurboMode = walletStore((s) => s.turboMode)
  const toggleTurboMode = walletStore((s) => s.toggleTurboMode)
  const storeSkin = walletStore((s) => s.skin)

  const effectiveTurbo = turboModeProp ?? storeTurboMode
  const activeSkin = skinProp ?? storeSkin

  const [fairness, setFairness] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [theater, setTheater] = useState(false)
  const infoPopoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bgmEngine.setGameTheme(info.slug, 'idle')
    return () => {
      bgmEngine.stopBgm()
    }
  }, [info.slug])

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

  const handleToggleSound = () => {
    const nextMuted = !soundMuted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
    if (!nextMuted) playSound('click')
  }

  const handleToggleBgm = () => {
    const nextEnabled = !bgmEnabled
    toggleBgm()
    bgmEngine.setEnabled(nextEnabled)
    playSound('click')
  }

  const handleToggleTurbo = () => {
    playSound('click')
    toggleTurboMode()
  }

  const handleToggleTheater = () => {
    playSound('click')
    setTheater((prev) => !prev)
  }

  const handleOpenLiveStats = () => {
    playSound('click')
    setStatsOpen((prev) => !prev)
  }

  return (
    <div
      data-workspace-skin={activeSkin}
      className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      <main
        className={`mx-auto px-3 py-4 transition-[max-width] duration-200 sm:px-5 lg:px-6 ${
          theater ? 'max-w-none' : 'max-w-[1280px]'
        }`}
      >
        {/* Single Unified Flush-Welded Split-Card Game Theater */}
        <div className="gampo-glass overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl">
          <div className="flex flex-col-reverse lg:flex-row">
            {/* Left 300px Flush BetDock Column (welded seamlessly with hairline border, zero gap) */}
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
              embedded
            >
              {betDockChildren}
            </BetDock>

            {/* Right Huge Centered Dark Stage Canvas */}
            <section
              aria-label={`${info.title} stage`}
              className={`flex min-w-0 flex-1 items-center justify-center bg-[radial-gradient(circle_at_top,var(--bg-stage-glow),transparent_58%),var(--bg-canvas)] p-4 transition-[min-height] duration-200 sm:p-6 ${
                theater ? 'min-h-[640px]' : 'min-h-[520px]'
              }`}
            >
              <div className="w-full">{children}</div>
            </section>
          </div>

          {/* Slim 48px Utility Bar directly attached to bottom of game frame */}
          <div className="relative flex min-h-[48px] flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1.5 sm:px-4">
            {/* Left: Pure V1 Script GamPo Wordmark + Game Title + subtle RTP pill */}
            <div className="flex min-w-0 items-center gap-2.5">
              <Link
                to="/"
                title="Back to Lobby"
                aria-label="Back to GamPo Lobby"
                className="inline-flex shrink-0 items-center rounded-md py-0.5 transition hover:opacity-90"
              >
                <span className="gampo-wordmark text-[22px]">GamPo</span>
              </Link>

              <span className="h-4 w-px shrink-0 bg-[var(--border)]" aria-hidden="true" />

              <h1 className="truncate text-sm font-extrabold tracking-tight text-[var(--text-primary)]">
                {info.title}
              </h1>

              <span className="shrink-0 rounded-md border border-[var(--accent-primary)]/25 bg-[var(--accent-primary)]/10 px-2 py-0.5 text-[10px] font-bold text-[var(--accent-primary)] tabular-nums">
                {info.rtpPct.toFixed(1)}% RTP
              </span>
            </div>

            {/* Right: Instant/Turbo, Sound, Theater Wide, Live Stats, Pin, Info Popover, Fairness Shield */}
            <div className="flex items-center gap-1">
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

        {/* Sleek Tabbed Live Practice Feed directly below the game frame */}
        <div className="mt-5">
          <LiveBetsTable currentGame={game} />
        </div>
      </main>

      <FairnessModal open={fairness} onClose={() => setFairness(false)} game={game} />
      <LiveStatsModal open={statsOpen} onClose={() => setStatsOpen(false)} />
    </div>
  )
}
