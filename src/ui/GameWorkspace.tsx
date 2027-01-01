import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  Expand,
  Info,
  Minimize2,
  ShieldCheck,
  Star,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { getGame } from '../core/catalog'
import { walletStore } from '../core/walletStore'
import { audioEngine, playSound } from '../core/audio'
import type { BetResult, GameSlug } from '../core/types'
import { BetDock } from './BetDock'
import { RecentStrip } from './RecentStrip'
import { FairnessModal } from './FairnessModal'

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
}: GameWorkspaceProps) {
  const info = getGame(game)
  const pinned = walletStore((s) => s.pinnedGames.includes(game))
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const soundMuted = walletStore((s) => s.soundMuted)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)

  const [fairness, setFairness] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [theater, setTheater] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)

  const handleToggleSound = () => {
    const nextMuted = !soundMuted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
    if (!nextMuted) playSound('click')
  }

  const handleToggleFullscreen = () => {
    playSound('click')
    try {
      if (typeof document === 'undefined') return
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => setTheater((prev) => !prev))
        setTheater(false)
      } else if (stageRef.current?.requestFullscreen) {
        void stageRef.current.requestFullscreen().catch(() => setTheater((prev) => !prev))
      } else {
        setTheater((prev) => !prev)
      }
    } catch {
      /* Fullscreen API is optional in embedded/headless environments. */
      setTheater((prev) => !prev)
    }
  }

  return (
    <div className="min-h-screen bg-[#0f212e] text-white">
      {/* Top Game Sub-Header */}
      <div className="border-b border-[#2f4553] bg-[#1a2c38]/90 px-4 py-3 md:px-6">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2.5">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4553] bg-[#213743] px-2.5 py-1.5 text-xs font-semibold text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Lobby
          </Link>

          <span className="hidden h-4 w-px bg-[#2f4553] sm:block" />

          <h1 className="text-base font-extrabold tracking-tight text-white sm:text-lg">
            {info.title}
          </h1>

          <span className="rounded-md bg-[#213743] px-2 py-1 text-[10px] font-bold tracking-wider capitalize text-[#b1bad3]">
            {info.category}
          </span>

          <span className="rounded-md border border-[#00e701]/30 bg-[#00e701]/10 px-2 py-1 text-[10px] font-bold text-[#00e701] tabular-nums">
            {info.rtpPct.toFixed(2)}% RTP
          </span>

          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                togglePinnedGame(game)
              }}
              aria-label={pinned ? `Unpin ${info.title}` : `Pin ${info.title}`}
              title={pinned ? 'Unpin from sidebar' : 'Pin game to sidebar'}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                pinned
                  ? 'border-[#ffce00]/50 bg-[#ffce00]/15 text-[#ffce00]'
                  : 'border-[#2f4553] bg-[#213743] text-[#b1bad3] hover:bg-[#2f4553] hover:text-white'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${pinned ? 'fill-current' : ''}`} />
              <span className="hidden sm:inline">{pinned ? 'Pinned' : 'Pin'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleSound}
              aria-label="Toggle sound"
              aria-pressed={soundMuted}
              title={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
              className="grid h-8 w-8 place-items-center rounded-lg border border-[#2f4553] bg-[#213743] text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white"
            >
              {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label="Fullscreen"
              title={theater ? 'Exit theater mode' : 'Fullscreen stage'}
              className="grid h-8 w-8 place-items-center rounded-lg border border-[#2f4553] bg-[#213743] text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white"
            >
              {theater ? <Minimize2 className="h-4 w-4" /> : <Expand className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                playSound('click')
                setFairness(true)
              }}
              aria-label="Fairness"
              title="Verify provable fairness"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4553] bg-[#213743] px-2.5 py-1.5 text-xs font-bold text-[#b1bad3] transition hover:border-[#00e701]/50 hover:bg-[#2f4553] hover:text-[#00e701]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Fairness</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <main className="mx-auto flex max-w-[1600px] flex-col gap-4 p-4 lg:flex-row lg:p-6">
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
        >
          {betDockChildren}
        </BetDock>

        <section className="min-w-0 flex-1 space-y-4">
          <div
            ref={stageRef}
            className={`flex items-center justify-center rounded-2xl border border-[#2f4553] bg-[radial-gradient(circle_at_top,rgba(20,117,225,0.14),transparent_52%),#1a2c38] p-4 shadow-[0_18px_48px_rgba(0,0,0,0.42)] transition ${
              theater ? 'min-h-[72vh]' : 'min-h-[460px]'
            }`}
          >
            <div className="w-full">{children}</div>
          </div>

          <RecentStrip results={results} />

          <div className="rounded-2xl border border-[#2f4553] bg-[#1a2c38]">
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-bold text-white transition hover:bg-[#213743]/60"
            >
              <Info className="h-4 w-4 text-[#1475e1]" />
              Probability &amp; Math Summary
              <span className="ml-auto text-xs font-semibold text-[#7f94a8]">
                {expanded ? 'Hide' : 'Show'}
              </span>
            </button>
            {expanded && (
              <div className="border-t border-[#2f4553] px-4 py-4 text-sm leading-6 text-[#b1bad3]">
                <p>{info.probabilitySummary}</p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  <span className="rounded-md bg-[#0f212e] px-2.5 py-1 text-[#00e701] tabular-nums">
                    Theoretical RTP: {info.rtpPct.toFixed(2)}%
                  </span>
                  <span className="rounded-md bg-[#0f212e] px-2.5 py-1 text-[#b1bad3] tabular-nums">
                    House Edge: {info.houseEdgePct.toFixed(2)}%
                  </span>
                  <span className="rounded-md bg-[#0f212e] px-2.5 py-1 capitalize text-[#7f94a8]">
                    Engine: {info.engine}
                  </span>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>

      <FairnessModal open={fairness} onClose={() => setFairness(false)} game={game} />
    </div>
  )
}
