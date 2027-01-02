import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Disc3,
  Headphones,
  Music,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react'
import {
  AMBIENCE_SCENES,
  JUKEBOX_MOODS,
  STUDIO_JUKEBOX_TRACKS,
  audioEngine,
  getAmbienceScene,
  getAmbienceVolume,
  getAudioMixState,
  getCurrentStudioTrack,
  getMusicVolume,
  getSfxVolume,
  getStudioJukeboxTracks,
  getStudioShuffle,
  nextStudioTrack,
  playSound,
  prevStudioTrack,
  sampleAudioSpectrum,
  selectStudioTrack,
  setAmbienceScene,
  setAmbienceVolume,
  setJukeboxMood,
  setMusicEnabled,
  setMusicVolume,
  setSfxVolume,
  subscribeAudioMix,
  toggleStudioShuffle,
  type AmbienceSceneId,
  type StudioJukeboxTrack,
} from '../core/audio'
import { walletStore } from '../core/walletStore'

export const STUDIO_JUKEBOX_OPEN_EVENT = 'gampo:open-jukebox'

export function openStudioJukebox(): void {
  if (typeof document === 'undefined') return
  document.dispatchEvent(new CustomEvent(STUDIO_JUKEBOX_OPEN_EVENT))
}

export interface StudioJukeboxModalProps {
  open: boolean
  onClose: () => void
}

type PlaylistMoodFilter = 'all' | 'lounge' | 'arcade' | 'anime' | 'jazz'

const MOOD_FILTER_PILLS: readonly { id: PlaylistMoodFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'lounge', label: 'Lounge' },
  { id: 'arcade', label: 'Arcade' },
  { id: 'anime', label: 'Anime' },
  { id: 'jazz', label: 'Jazz' },
] as const

const AMBIENCE_SHORT_LABELS: Record<AmbienceSceneId, string> = {
  auto: 'Auto',
  'macau-lounge': 'Macau Lounge',
  'neon-rain': 'Neon Rain',
  'arena-crowd': 'Arena Crowd',
  off: 'Off',
}

const SPECTRUM_BAR_COUNT = 24

function EqualizerBars({
  playing,
  reducedMotion,
  accentHex,
  size = 'md',
}: {
  playing: boolean
  reducedMotion: boolean
  accentHex?: string
  size?: 'sm' | 'md'
}) {
  const heightCls = size === 'sm' ? 'h-3' : 'h-4'
  const barWidth = size === 'sm' ? 'w-[2.5px]' : 'w-[3px]'
  const color = playing ? (accentHex ?? '#f5c451') : 'rgba(148,163,184,0.45)'

  return (
    <span
      aria-hidden="true"
      className={`inline-flex ${heightCls} shrink-0 items-end gap-[2px]`}
    >
      {[0, 1, 2].map((barIdx) => {
        const restingHeight = playing ? (barIdx === 1 ? '85%' : barIdx === 0 ? '55%' : '68%') : '26%'
        const animate = playing && !reducedMotion
        return (
          <span
            key={barIdx}
            className={`${barWidth} rounded-full transition-all duration-200`}
            style={{
              backgroundColor: color,
              height: animate ? '100%' : restingHeight,
              transformOrigin: 'bottom center',
              animation: animate
                ? `gampoJukeboxEqBar ${0.58 + barIdx * 0.14}s ease-in-out ${barIdx * 0.11}s infinite alternate`
                : undefined,
            }}
          />
        )
      })}
    </span>
  )
}

export function StudioJukeboxModal({ open, onClose }: StudioJukeboxModalProps) {
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)

  const [mix, setMix] = useState(() => getAudioMixState())
  const [currentTrack, setCurrentTrack] = useState<StudioJukeboxTrack>(() => getCurrentStudioTrack())
  const [shuffleOn, setShuffleOn] = useState(() => getStudioShuffle())
  const [musicVol, setMusicVol] = useState(() => getMusicVolume())
  const [sfxVol, setSfxVol] = useState(() => getSfxVolume())
  const [ambienceVol, setAmbienceVol] = useState(() => getAmbienceVolume())
  const [ambienceScene, setAmbienceSceneState] = useState<AmbienceSceneId>(() => getAmbienceScene())
  const [moodFilter, setMoodFilter] = useState<PlaylistMoodFilter>('all')

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const smoothedBarsRef = useRef<Float32Array>(new Float32Array(SPECTRUM_BAR_COUNT))

  const syncFromAudio = useCallback(() => {
    setMix(getAudioMixState())
    setCurrentTrack(getCurrentStudioTrack())
    setShuffleOn(getStudioShuffle())
    setMusicVol(getMusicVolume())
    setSfxVol(getSfxVolume())
    setAmbienceVol(getAmbienceVolume())
    setAmbienceSceneState(getAmbienceScene())
  }, [])

  useEffect(() => {
    syncFromAudio()
    const unsubscribe = subscribeAudioMix(syncFromAudio)
    return unsubscribe
  }, [syncFromAudio])

  useEffect(() => {
    if (open) {
      syncFromAudio()
    }
  }, [open, syncFromAudio])

  // Escape key & scroll lock while open
  useEffect(() => {
    if (!open) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onClose])

  const allTracks = useMemo(() => {
    const tracks = getStudioJukeboxTracks()
    return tracks.length > 0 ? tracks : STUDIO_JUKEBOX_TRACKS
  }, [])

  const filteredTracks = useMemo(() => {
    if (moodFilter === 'all') return allTracks
    return allTracks.filter((track) => track.mood === moodFilter)
  }, [allTracks, moodFilter])

  const moodMetaMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const mood of JUKEBOX_MOODS) {
      map.set(mood.id, mood.label)
    }
    return map
  }, [])

  const isMusicOn = mix.musicEnabled && !mix.muted && mix.jukeboxMood !== 'silent'
  const isAutoMatchActive = mix.selectedTrackId === null && mix.jukeboxMood === 'auto'

  // Live 24-bar Audio Spectrum Canvas Visualizer
  useEffect(() => {
    if (!open) return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId: number | null = null
    let cancelled = false

    const drawFrame = (timestampMs: number) => {
      if (cancelled) return
      const rect = canvas.getBoundingClientRect()
      const cssWidth = Math.max(240, Math.floor(rect.width || 560))
      const cssHeight = Math.max(56, Math.floor(rect.height || 72))
      const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
      const targetW = Math.floor(cssWidth * dpr)
      const targetH = Math.floor(cssHeight * dpr)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.clearRect(0, 0, cssWidth, cssHeight)

      // Subtle VIP grid hairline
      ctx.strokeStyle = 'rgba(245, 196, 81, 0.08)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, cssHeight * 0.5)
      ctx.lineTo(cssWidth, cssHeight * 0.5)
      ctx.stroke()

      const bins = sampleAudioSpectrum(SPECTRUM_BAR_COUNT)
      const smoothed = smoothedBarsRef.current
      const padX = 8
      const usableW = cssWidth - padX * 2
      const gap = 4
      const barW = Math.max(3, (usableW - gap * (SPECTRUM_BAR_COUNT - 1)) / SPECTRUM_BAR_COUNT)
      const maxBarH = cssHeight - 12
      const baseY = cssHeight - 5

      const gradient = ctx.createLinearGradient(0, baseY, 0, 6)
      if (isMusicOn) {
        gradient.addColorStop(0, '#d97706')
        gradient.addColorStop(0.45, '#f5c451')
        gradient.addColorStop(0.82, '#10b981')
        gradient.addColorStop(1, '#00e701')
      } else {
        gradient.addColorStop(0, 'rgba(148, 163, 184, 0.18)')
        gradient.addColorStop(1, 'rgba(245, 196, 81, 0.28)')
      }

      const tSec = timestampMs / 1000

      for (let i = 0; i < SPECTRUM_BAR_COUNT; i += 1) {
        let targetNorm: number
        if (!isMusicOn) {
          targetNorm = reducedMotion
            ? 0.09
            : 0.08 + 0.04 * (0.5 + 0.5 * Math.sin(tSec * 1.4 + i * 0.35))
        } else if (reducedMotion) {
          const sampleNorm = (bins[i] ?? 0) / 255
          const fallbackWave = 0.28 + 0.34 * Math.exp(-Math.pow((i / (SPECTRUM_BAR_COUNT - 1) - 0.35) / 0.42, 2))
          targetNorm = Math.max(0.14, sampleNorm > 0.05 ? sampleNorm : fallbackWave)
        } else {
          targetNorm = Math.max(0.08, (bins[i] ?? 0) / 255)
        }

        const prev = smoothed[i] ?? 0.08
        const next = reducedMotion
          ? targetNorm
          : targetNorm > prev
            ? prev + (targetNorm - prev) * 0.36
            : prev + (targetNorm - prev) * 0.16
        smoothed[i] = next

        const barH = Math.max(4, Math.min(maxBarH, next * maxBarH))
        const x = padX + i * (barW + gap)
        const y = baseY - barH
        const radius = Math.min(3, barW / 2, barH / 2)

        ctx.fillStyle = gradient
        ctx.beginPath()
        ctx.moveTo(x, baseY)
        ctx.lineTo(x, y + radius)
        ctx.quadraticCurveTo(x, y, x + radius, y)
        ctx.lineTo(x + barW - radius, y)
        ctx.quadraticCurveTo(x + barW, y, x + barW, y + radius)
        ctx.lineTo(x + barW, baseY)
        ctx.closePath()
        ctx.fill()

        if (isMusicOn && next > 0.22) {
          ctx.fillStyle = 'rgba(254, 243, 199, 0.85)'
          ctx.fillRect(x, Math.max(3, y - 2.5), barW, 1.8)
        }
      }

      ctx.restore()

      if (!reducedMotion && !cancelled) {
        rafId = window.requestAnimationFrame(drawFrame)
      }
    }

    drawFrame(typeof performance !== 'undefined' ? performance.now() : Date.now())

    return () => {
      cancelled = true
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
    }
  }, [open, isMusicOn, reducedMotion, currentTrack.id, musicVol, ambienceVol])

  const handleTogglePlayPause = () => {
    playSound('click')
    if (isMusicOn) {
      setMusicEnabled(false)
      setAudioPrefs({ bgmEnabled: false, bgmMuted: true })
    } else {
      if (mix.muted) {
        setAudioPrefs({ soundMuted: false })
        audioEngine.setMuted(false)
      }
      if (mix.jukeboxMood === 'silent') {
        setJukeboxMood('auto')
      }
      setMusicEnabled(true)
      setAudioPrefs({ bgmEnabled: true, bgmMuted: false })
    }
    syncFromAudio()
  }

  const handleToggleMuteAll = () => {
    const nextMuted = !mix.muted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
    if (!nextMuted) playSound('click')
    syncFromAudio()
  }

  const handlePrevTrack = () => {
    playSound('click')
    if (mix.jukeboxMood === 'silent') {
      setJukeboxMood('auto')
    }
    prevStudioTrack()
    syncFromAudio()
  }

  const handleNextTrack = () => {
    playSound('click')
    if (mix.jukeboxMood === 'silent') {
      setJukeboxMood('auto')
    }
    nextStudioTrack()
    syncFromAudio()
  }

  const handleToggleShuffle = () => {
    playSound('click')
    toggleStudioShuffle()
    syncFromAudio()
  }

  const handleAutoMatchGame = () => {
    playSound('click')
    setJukeboxMood('auto')
    selectStudioTrack(null)
    if (!mix.musicEnabled) {
      setMusicEnabled(true)
      setAudioPrefs({ bgmEnabled: true, bgmMuted: false })
    }
    syncFromAudio()
  }

  const handleSelectTrack = (trackId: string) => {
    playSound('click')
    if (mix.muted) {
      setAudioPrefs({ soundMuted: false })
      audioEngine.setMuted(false)
    }
    if (mix.jukeboxMood === 'silent') {
      setJukeboxMood('auto')
    }
    if (!mix.musicEnabled) {
      setMusicEnabled(true)
      setAudioPrefs({ bgmEnabled: true, bgmMuted: false })
    }
    selectStudioTrack(trackId)
    syncFromAudio()
  }

  const handleMusicVolumeChange = (value: number) => {
    setMusicVol(value)
    setMusicVolume(value)
  }

  const handleSfxVolumeChange = (value: number) => {
    setSfxVol(value)
    setSfxVolume(value)
  }

  const handleAmbienceVolumeChange = (value: number) => {
    setAmbienceVol(value)
    setAmbienceVolume(value)
  }

  const handleSelectAmbienceScene = (sceneId: AmbienceSceneId) => {
    playSound('click')
    setAmbienceSceneState(sceneId)
    setAmbienceScene(sceneId)
    syncFromAudio()
  }

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Studio Jukebox and Audio Mixer"
      data-testid="studio-jukebox-modal"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
      className="fixed inset-0 z-50 flex items-end justify-center overflow-x-hidden bg-black/78 backdrop-blur-md sm:items-center sm:p-4"
    >
      <style>{`
        @keyframes gampoJukeboxEqBar {
          0% { transform: scaleY(0.28); }
          50% { transform: scaleY(0.95); }
          100% { transform: scaleY(0.46); }
        }
      `}</style>

      <div className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden overflow-x-hidden rounded-t-3xl border border-amber-400/25 bg-[linear-gradient(165deg,rgba(19,24,38,0.98)_0%,rgba(11,15,25,0.99)_55%,rgba(8,11,19,0.99)_100%)] text-slate-100 shadow-[0_28px_80px_rgba(0,0,0,0.85),0_0_48px_rgba(245,196,81,0.12)] sm:rounded-2xl">
        {/* Luxury Macau VIP Top Gold Shimmer Hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-amber-400/85 to-transparent"
        />

        {/* Mobile Grab Handle */}
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-amber-300/30 sm:hidden" aria-hidden="true" />

        {/* Modal Top Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-400/15 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-400/40 bg-gradient-to-br from-amber-400/20 via-amber-500/10 to-emerald-500/10 text-amber-300 shadow-[0_0_16px_rgba(245,196,81,0.18)]">
              <Disc3 className={`h-4 w-4 ${isMusicOn && !reducedMotion ? 'animate-spin' : ''}`} style={isMusicOn && !reducedMotion ? { animationDuration: '6s' } : undefined} />
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-[0.22em] text-amber-300/90">
                Macau VIP Audio Suite
              </p>
              <h2 className="truncate text-sm font-black tracking-tight text-white sm:text-base">
                Studio Jukebox &amp; 3-Channel Mixer
              </h2>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleMuteAll}
              aria-label={mix.muted ? 'Unmute all audio' : 'Mute all audio'}
              aria-pressed={mix.muted}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-extrabold transition ${
                mix.muted
                  ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                  : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/18'
              }`}
            >
              {mix.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{mix.muted ? 'Muted' : 'Live'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                playSound('click')
                onClose()
              }}
              aria-label="Close Studio Jukebox"
              className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-300 transition hover:border-amber-400/40 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-4 py-3.5 sm:px-5 sm:py-4">
          {/* Now Playing + Live 24-Bar Spectrum Visualizer + Transport */}
          <section
            aria-label="Now playing"
            className="relative overflow-hidden rounded-2xl border border-amber-400/20 bg-[radial-gradient(circle_at_top_right,rgba(245,196,81,0.12),transparent_55%),rgba(5,8,16,0.92)] p-3.5 shadow-inner sm:p-4"
          >
            {/* Now Playing Metadata Header */}
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <EqualizerBars
                    playing={isMusicOn}
                    reducedMotion={reducedMotion}
                    accentHex={currentTrack.accentHex}
                  />
                  <span className="text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
                    {isMusicOn ? 'Now Playing' : mix.muted ? 'Muted' : 'Paused'}
                  </span>
                  {isAutoMatchActive && (
                    <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-emerald-300">
                      Auto-Match
                    </span>
                  )}
                </div>

                <h3
                  data-testid="jukebox-now-playing-title"
                  className="mt-1 truncate text-base font-black tracking-tight text-white sm:text-lg"
                >
                  {currentTrack.title}
                </h3>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold">
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5"
                    style={{
                      borderColor: `${currentTrack.accentHex}55`,
                      backgroundColor: `${currentTrack.accentHex}1c`,
                      color: currentTrack.accentHex,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: currentTrack.accentHex }}
                    />
                    {currentTrack.genre}
                  </span>
                  <span className="rounded-full border border-white/12 bg-white/[0.06] px-2 py-0.5 font-mono text-amber-200 tabular-nums">
                    {currentTrack.bpm} BPM
                  </span>
                  <span className="truncate text-slate-400">
                    {currentTrack.artist} · CC0-1.0 Studio
                  </span>
                </div>
              </div>
            </div>

            {/* Live 24-Bar Audio Spectrum Canvas */}
            <div className="mt-3 overflow-hidden rounded-xl border border-amber-400/15 bg-black/55 px-1.5 py-1">
              <canvas
                ref={canvasRef}
                data-testid="jukebox-spectrum-canvas"
                aria-label="Live 24-bar audio spectrum visualizer"
                className="block h-[64px] w-full sm:h-[72px]"
              />
            </div>

            {/* Transport Controls */}
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePrevTrack}
                  aria-label="Previous studio track"
                  title="Previous track"
                  className="grid h-9 w-9 place-items-center rounded-xl border border-white/12 bg-white/[0.05] text-slate-200 transition hover:border-amber-400/45 hover:bg-amber-400/12 hover:text-amber-200 active:scale-95"
                >
                  <SkipBack className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={handleTogglePlayPause}
                  aria-label={isMusicOn ? 'Pause studio music' : 'Play studio music'}
                  aria-pressed={isMusicOn}
                  className={`inline-flex h-10 items-center gap-2 rounded-xl border px-4 text-xs font-black tracking-wide transition active:scale-95 ${
                    isMusicOn
                      ? 'border-amber-300/80 bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 text-slate-950 shadow-[0_0_22px_rgba(245,196,81,0.35)]'
                      : 'border-emerald-400/60 bg-gradient-to-r from-emerald-400 to-teal-300 text-slate-950 shadow-[0_0_18px_rgba(16,185,129,0.28)]'
                  }`}
                >
                  {isMusicOn ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
                  <span>{isMusicOn ? 'Pause' : 'Play'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleNextTrack}
                  aria-label="Next studio track"
                  title="Next track"
                  className="grid h-9 w-9 place-items-center rounded-xl border border-white/12 bg-white/[0.05] text-slate-200 transition hover:border-amber-400/45 hover:bg-amber-400/12 hover:text-amber-200 active:scale-95"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleShuffle}
                  aria-label={shuffleOn ? 'Disable shuffle' : 'Enable shuffle'}
                  aria-pressed={shuffleOn}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-extrabold transition active:scale-95 ${
                    shuffleOn
                      ? 'border-amber-400/65 bg-amber-400/18 text-amber-200 shadow-[0_0_14px_rgba(245,196,81,0.2)]'
                      : 'border-white/12 bg-white/[0.04] text-slate-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  <span>Shuffle</span>
                </button>

                <button
                  type="button"
                  onClick={handleAutoMatchGame}
                  aria-label="Auto-Match Game soundtrack"
                  aria-pressed={isAutoMatchActive}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-extrabold transition active:scale-95 ${
                    isAutoMatchActive
                      ? 'border-emerald-400/65 bg-emerald-500/18 text-emerald-200 shadow-[0_0_14px_rgba(16,185,129,0.22)]'
                      : 'border-white/12 bg-white/[0.04] text-slate-300 hover:border-emerald-400/40 hover:text-emerald-200'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Auto-Match Game</span>
                </button>
              </div>
            </div>
          </section>

          {/* 3-Channel Studio Mixer */}
          <section
            aria-label="3-Channel Studio Mixer"
            className="rounded-2xl border border-white/10 bg-[#080c17]/90 p-3.5 sm:p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-amber-300">
                <Sliders className="h-3.5 w-3.5" />
                3-Channel Studio Mixer
              </h3>
              <span className="font-mono text-[10px] font-bold text-slate-400">
                44.1 kHz STEREO
              </span>
            </div>

            <div className="space-y-3">
              {/* Channel 1: Music */}
              <label className="block">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-100">
                    <Music className="h-3.5 w-3.5 text-amber-300" />
                    Music
                  </span>
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-black text-amber-300 tabular-nums">
                    {Math.round(musicVol * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Music volume"
                  min="0"
                  max="1"
                  step="0.01"
                  value={musicVol}
                  onChange={(event) => handleMusicVolumeChange(Number(event.target.value))}
                  className="mt-1.5 w-full accent-amber-400"
                />
              </label>

              {/* Channel 2: SFX & Foley */}
              <label className="block border-t border-white/8 pt-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-100">
                    <Headphones className="h-3.5 w-3.5 text-emerald-300" />
                    SFX &amp; Foley
                  </span>
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-black text-emerald-300 tabular-nums">
                    {Math.round(sfxVol * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="SFX and Foley volume"
                  min="0"
                  max="1"
                  step="0.01"
                  value={sfxVol}
                  onChange={(event) => handleSfxVolumeChange(Number(event.target.value))}
                  className="mt-1.5 w-full accent-emerald-400"
                />
              </label>

              {/* Channel 3: Room Ambience + 5-Pill Scene Selector */}
              <div className="border-t border-white/8 pt-2.5">
                <label className="block">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-100">
                      <Waves className="h-3.5 w-3.5 text-sky-300" />
                      Room Ambience
                    </span>
                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-black text-sky-300 tabular-nums">
                      {Math.round(ambienceVol * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Room Ambience volume"
                    min="0"
                    max="1"
                    step="0.01"
                    value={ambienceVol}
                    onChange={(event) => handleAmbienceVolumeChange(Number(event.target.value))}
                    className="mt-1.5 w-full accent-sky-400"
                  />
                </label>

                <div
                  role="radiogroup"
                  aria-label="Room ambience scene"
                  className="mt-2.5 flex flex-wrap gap-1.5"
                >
                  {AMBIENCE_SCENES.map((scene) => {
                    const selected = ambienceScene === scene.id
                    return (
                      <button
                        key={scene.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        title={scene.subtitle}
                        onClick={() => handleSelectAmbienceScene(scene.id)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-extrabold transition active:scale-95 ${
                          selected
                            ? 'border-sky-400/75 bg-sky-500/20 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.2)]'
                            : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25 hover:text-white'
                        }`}
                      >
                        {AMBIENCE_SHORT_LABELS[scene.id] ?? scene.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* 14-Track Studio Playlist */}
          <section
            aria-label="Studio Playlist"
            className="rounded-2xl border border-white/10 bg-[#080c17]/90 p-3.5 sm:p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-300">
                  Studio Playlist
                </h3>
                <p className="text-[11px] text-slate-400">
                  {filteredTracks.length} of {allTracks.length} curated CC0-1.0 Studio tracks
                </p>
              </div>

              {/* Mood Filter Pills */}
              <div
                role="tablist"
                aria-label="Filter playlist by mood"
                className="flex flex-wrap items-center gap-1"
              >
                {MOOD_FILTER_PILLS.map((pill) => {
                  const active = moodFilter === pill.id
                  const tooltip = pill.id === 'all' ? 'All moods' : moodMetaMap.get(pill.id)
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      title={tooltip}
                      onClick={() => {
                        playSound('click')
                        setMoodFilter(pill.id)
                      }}
                      className={`rounded-full border px-2.5 py-1 text-[10.5px] font-extrabold transition ${
                        active
                          ? 'border-amber-400/70 bg-amber-400/20 text-amber-200'
                          : 'border-white/10 bg-white/[0.04] text-slate-400 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {pill.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="mt-3 max-h-[260px] space-y-1.5 overflow-y-auto pr-0.5">
              {filteredTracks.map((track) => {
                const isActive = track.id === currentTrack.id
                return (
                  <button
                    key={track.id}
                    type="button"
                    data-track-id={track.id}
                    aria-pressed={isActive}
                    onClick={() => handleSelectTrack(track.id)}
                    className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition active:scale-[0.99] ${
                      isActive
                        ? 'border-amber-400/65 bg-gradient-to-r from-amber-500/18 via-amber-400/10 to-emerald-500/10 text-white shadow-[0_0_16px_rgba(245,196,81,0.14)]'
                        : 'border-white/8 bg-white/[0.03] text-slate-200 hover:border-white/20 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full shadow-[0_0_8px_currentColor]"
                        style={{ backgroundColor: track.accentHex, color: track.accentHex }}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-black text-white">
                          {track.title}
                        </p>
                        <p className="truncate text-[10.5px] font-medium text-slate-400">
                          {track.genre}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {isActive && (
                        <EqualizerBars
                          playing={isMusicOn}
                          reducedMotion={reducedMotion}
                          accentHex={track.accentHex}
                          size="sm"
                        />
                      )}
                      <span className="rounded-md border border-white/10 bg-black/45 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200 tabular-nums">
                        {track.bpm} BPM
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

export default StudioJukeboxModal
