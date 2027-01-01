import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Expand, Info, ShieldCheck, Volume2, VolumeX } from 'lucide-react'
import { audioEngine } from '../core/audio'
import { getGame } from '../core/catalog'
import { walletStore } from '../core/walletStore'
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
}

export function GameWorkspace({
  game,
  children,
  onPlay,
  results = [],
  betDockChildren,
  activeRound,
  onCashOut,
}: GameWorkspaceProps) {
  const info = getGame(game)
  const stageRef = useRef<HTMLDivElement>(null)
  const [fairness, setFairness] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const soundMuted = walletStore((state) => state.soundMuted)
  const setAudioPrefs = walletStore((state) => state.setAudioPrefs)

  const toggleSound = () => {
    const nextMuted = !soundMuted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
  }

  const toggleFullscreen = () => {
    try {
      if (typeof document === 'undefined') return
      if (document.fullscreenElement) {
        void document.exitFullscreen?.()
      } else {
        void stageRef.current?.requestFullscreen?.()
      }
    } catch {
      /* Fullscreen API is optional in embedded/headless environments. */
    }
  }

  return (
    <div className="min-h-screen bg-obsidian-950 text-white">
      <div className="border-b border-white/10 bg-obsidian-900/70 px-4 py-3 md:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/" className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Lobby
          </Link>
          <span className="hidden h-4 w-px bg-white/10 sm:block" />
          <h1 className="text-lg font-semibold">{info.title}</h1>
          <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-1 text-[10px] capitalize text-emerald-300">
            {info.category}
          </span>
          <span className="rounded-full border border-gold-400/30 bg-gold-400/10 px-2 py-1 text-[10px] text-gold-200">
            {info.rtpPct.toFixed(2)}% RTP
          </span>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={toggleSound}
              aria-label="Toggle sound"
              aria-pressed={soundMuted}
              className="rounded-lg p-2 text-slate-500 hover:bg-white/10 hover:text-white"
            >
              {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label="Fullscreen"
              className="rounded-lg p-2 text-slate-500 hover:bg-white/10 hover:text-white"
            >
              <Expand className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setFairness(true)}
              aria-label="Fairness"
              className="rounded-lg p-2 text-slate-500 hover:bg-white/10 hover:text-emerald-300"
            >
              <ShieldCheck className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
      <main className="mx-auto flex max-w-[1600px] flex-col gap-4 p-4 lg:flex-row lg:p-6">
        <BetDock game={game} onPlay={onPlay} activeRound={activeRound} onCashOut={onCashOut}>
          {betDockChildren}
        </BetDock>
        <section className="min-w-0 flex-1 space-y-4">
          <div
            ref={stageRef}
            className="flex min-h-[440px] items-center justify-center rounded-3xl border border-white/10 bg-[radial-gradient(circle_at_top,rgba(16,185,129,.12),transparent_48%),#0d1421] p-4 shadow-2xl"
          >
            <div className="w-full">{children}</div>
          </div>
          <RecentStrip results={results} />
          <div className="rounded-2xl border border-white/10 bg-obsidian-900/60">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-slate-200"
            >
              <Info className="h-4 w-4 text-gold-300" />
              Probability &amp; math summary
              <span className="ml-auto text-xs text-slate-500">{expanded ? 'Hide' : 'Show'}</span>
            </button>
            {expanded && (
              <p className="border-t border-white/10 px-4 py-4 text-sm leading-6 text-slate-400">
                {info.probabilitySummary}
              </p>
            )}
          </div>
        </section>
      </main>
      <FairnessModal open={fairness} onClose={() => setFairness(false)} game={game} />
    </div>
  )
}
