import { useEffect, useRef, useState } from 'react'
import {
  Disc3,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  VolumeX,
} from 'lucide-react'
import {
  AMBIENCE_SCENES,
  getAudioMixState,
  getCurrentStudioTrack,
  nextStudioTrack,
  playSound,
  prevStudioTrack,
  sampleAudioSpectrum,
  setJukeboxMood,
  setMusicEnabled,
  subscribeAudioMix,
  type AudioMixState,
  type StudioJukeboxTrack,
} from '../core/audio'
import { walletStore } from '../core/walletStore'

export interface StudioAtmosphereBannerProps {
  className?: string
  contextLabel?: string
}

const SPECTRUM_BAR_COUNT = 12
const SPECTRUM_WIDTH = 48
const SPECTRUM_HEIGHT = 22
const STATIC_PLAYING_LEVELS = [0.34, 0.56, 0.78, 0.62, 0.9, 0.72, 0.52, 0.84, 0.68, 0.48, 0.64, 0.36] as const
const STATIC_PAUSED_LEVELS = [0.16, 0.22, 0.18, 0.26, 0.2, 0.24, 0.18, 0.22, 0.16, 0.2, 0.18, 0.14] as const

function resolveAmbienceTag(mix: AudioMixState, contextLabel?: string): string {
  if (mix.ambienceScene === 'off' || mix.ambienceVolume <= 0) {
    return 'Ambience Off'
  }
  if (mix.ambienceScene === 'auto') {
    if (mix.activeAmbienceFile) {
      const matched = AMBIENCE_SCENES.find((scene) => scene.src === mix.activeAmbienceFile)
      if (matched) return matched.label
    }
    return contextLabel ?? 'Macau VIP Lounge'
  }
  const found = AMBIENCE_SCENES.find((scene) => scene.id === mix.ambienceScene)
  return found?.label ?? 'Macau VIP Lounge'
}

function drawSpectrumBars(
  ctx: CanvasRenderingContext2D,
  levels: readonly number[],
  accentHex: string,
  active: boolean,
) {
  ctx.clearRect(0, 0, SPECTRUM_WIDTH, SPECTRUM_HEIGHT)
  const barWidth = 2.5
  const gap = 1.5
  const totalWidth = SPECTRUM_BAR_COUNT * barWidth + (SPECTRUM_BAR_COUNT - 1) * gap
  const offsetX = Math.floor((SPECTRUM_WIDTH - totalWidth) / 2)

  for (let i = 0; i < SPECTRUM_BAR_COUNT; i += 1) {
    const raw = levels[i] ?? 0
    const clamped = Math.min(1, Math.max(0.1, raw))
    const barHeight = Math.max(2, Math.round(clamped * (SPECTRUM_HEIGHT - 4)))
    const x = offsetX + i * (barWidth + gap)
    const y = SPECTRUM_HEIGHT - 2 - barHeight

    if (active) {
      const grad = ctx.createLinearGradient(x, y, x, SPECTRUM_HEIGHT - 2)
      grad.addColorStop(0, '#fde68a')
      grad.addColorStop(0.55, '#f5c451')
      grad.addColorStop(1, accentHex || '#10b981')
      ctx.fillStyle = grad
    } else {
      ctx.fillStyle = 'rgba(245, 196, 81, 0.28)'
    }

    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, barWidth, barHeight, 1.25)
    } else {
      ctx.rect(x, y, barWidth, barHeight)
    }
    ctx.fill()
  }
}

export function StudioAtmosphereBanner({
  className = '',
  contextLabel,
}: StudioAtmosphereBannerProps) {
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const soundMuted = walletStore((s) => s.soundMuted)

  const [audioState, setAudioState] = useState<{
    mix: AudioMixState
    track: StudioJukeboxTrack
  }>(() => ({
    mix: getAudioMixState(),
    track: getCurrentStudioTrack(),
  }))

  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const sync = () => {
      setAudioState({
        mix: getAudioMixState(),
        track: getCurrentStudioTrack(),
      })
    }
    sync()
    return subscribeAudioMix(sync)
  }, [])

  const { mix, track } = audioState
  const isMusicOn = mix.musicEnabled && mix.jukeboxMood !== 'silent'
  const isAudiblyPlaying = isMusicOn && !soundMuted && !mix.muted
  const ambienceTag = resolveAmbienceTag(mix, contextLabel)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    if (!isAudiblyPlaying || reducedMotion) {
      drawSpectrumBars(
        ctx,
        isAudiblyPlaying ? STATIC_PLAYING_LEVELS : STATIC_PAUSED_LEVELS,
        track.accentHex,
        isAudiblyPlaying,
      )
      return undefined
    }

    let rafId = 0
    let lastDraw = 0
    const smoothed = new Float32Array(SPECTRUM_BAR_COUNT)

    const tick = (now: number) => {
      if (now - lastDraw >= 33) {
        lastDraw = now
        const bins = sampleAudioSpectrum(SPECTRUM_BAR_COUNT)
        const levels: number[] = new Array(SPECTRUM_BAR_COUNT)
        for (let i = 0; i < SPECTRUM_BAR_COUNT; i += 1) {
          const target = Math.max(0.12, (bins[i] ?? 0) / 255)
          smoothed[i] = smoothed[i] * 0.55 + target * 0.45
          levels[i] = smoothed[i]
        }
        drawSpectrumBars(ctx, levels, track.accentHex, true)
      }
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [isAudiblyPlaying, reducedMotion, track.accentHex])

  const handlePrev = () => {
    playSound('click')
    prevStudioTrack()
  }

  const handleTogglePlay = () => {
    playSound('click')
    if (!isMusicOn && mix.jukeboxMood === 'silent') {
      setJukeboxMood('auto')
    }
    setMusicEnabled(!isMusicOn)
  }

  const handleNext = () => {
    playSound('click')
    nextStudioTrack()
  }

  const handleOpenJukebox = () => {
    playSound('click')
    document.dispatchEvent(new CustomEvent('gampo:open-jukebox'))
  }

  return (
    <section
      aria-label="Studio Atmosphere Audio Bar"
      data-testid="studio-atmosphere-banner"
      className={`relative flex min-h-[44px] w-full items-center justify-between gap-2 overflow-hidden rounded-xl border border-[#f5c451]/28 bg-[linear-gradient(96deg,rgba(10,16,28,0.92)_0%,rgba(17,24,38,0.88)_55%,rgba(34,25,11,0.88)_100%)] px-2.5 py-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.34),inset_0_1px_0_rgba(245,196,81,0.16)] backdrop-blur-md sm:gap-3 sm:px-3.5 ${className}`}
    >
      {/* Top Macau gold hairline accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#f5c451]/65 to-transparent"
      />

      {/* Left: 12-Bar Audio Visualizer + Soundtrack Metadata */}
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
        <div className="relative flex shrink-0 items-center justify-center rounded-lg border border-[#f5c451]/25 bg-black/45 px-1.5 py-1">
          <canvas
            ref={canvasRef}
            width={SPECTRUM_WIDTH}
            height={SPECTRUM_HEIGHT}
            aria-hidden="true"
            className="block h-[22px] w-[48px] shrink-0"
          />
          {soundMuted && (
            <span
              title="Audio muted"
              className="absolute -right-1 -top-1 grid h-3.5 w-3.5 place-items-center rounded-full border border-rose-400/60 bg-[#0d1421] text-rose-300"
            >
              <VolumeX className="h-2 w-2" />
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            {contextLabel && (
              <span className="hidden shrink-0 items-center gap-1 rounded-full border border-[#f5c451]/35 bg-[#f5c451]/12 px-2 py-[1px] text-[9px] font-black tracking-[0.14em] text-[#f5c451] uppercase lg:inline-flex">
                <Disc3 className={`h-2.5 w-2.5 ${isAudiblyPlaying && !reducedMotion ? 'animate-spin' : ''}`} />
                {contextLabel}
              </span>
            )}
            <span className="truncate text-[11px] font-extrabold leading-tight text-amber-50 sm:text-xs">
              {track.title}
            </span>
            <span aria-hidden="true" className="hidden shrink-0 text-[10px] text-[#f5c451]/50 sm:inline">
              ·
            </span>
            <span className="hidden truncate text-[11px] font-semibold text-amber-200/75 sm:inline">
              {track.genre}
            </span>
            <span aria-hidden="true" className="hidden shrink-0 text-[10px] text-[#f5c451]/50 sm:inline">
              ·
            </span>
            <span className="hidden shrink-0 truncate rounded-md border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-[1px] text-[10px] font-bold text-emerald-200 sm:inline-block">
              {ambienceTag}
            </span>
          </div>

          {/* Mobile compact sub-line (keeps single-row 44px height with zero overflow at 390px) */}
          <p className="mt-0.5 truncate text-[9.5px] font-semibold leading-tight text-amber-200/70 sm:hidden">
            {track.genre} · {ambienceTag}
          </p>
        </div>
      </div>

      {/* Right: Compact Transport Controls + Jukebox Trigger */}
      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        <button
          type="button"
          onClick={handlePrev}
          aria-label="Previous studio soundtrack"
          title="Previous track"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-amber-100/80 transition hover:border-[#f5c451]/45 hover:bg-[#f5c451]/14 hover:text-[#f5c451] active:scale-95"
        >
          <SkipBack className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={handleTogglePlay}
          aria-label={isMusicOn ? 'Pause studio soundtrack' : 'Play studio soundtrack'}
          title={isMusicOn ? 'Pause soundtrack' : 'Play soundtrack'}
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border transition active:scale-95 ${
            isAudiblyPlaying
              ? 'border-[#f5c451]/60 bg-[#f5c451]/18 text-[#fde68a] shadow-[0_0_12px_rgba(245,196,81,0.22)] hover:bg-[#f5c451]/28'
              : 'border-white/15 bg-white/[0.06] text-white/80 hover:border-[#f5c451]/45 hover:text-[#fde68a]'
          }`}
        >
          {isMusicOn ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
        </button>

        <button
          type="button"
          onClick={handleNext}
          aria-label="Next studio soundtrack"
          title="Next track"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-amber-100/80 transition hover:border-[#f5c451]/45 hover:bg-[#f5c451]/14 hover:text-[#f5c451] active:scale-95"
        >
          <SkipForward className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={handleOpenJukebox}
          data-testid="studio-banner-jukebox-btn"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[#f5c451]/45 bg-gradient-to-r from-[#f5c451]/22 to-amber-500/14 px-2 text-[10px] font-black tracking-wide text-[#fde68a] transition hover:border-[#f5c451]/80 hover:from-[#f5c451]/32 hover:to-amber-500/24 hover:text-white active:scale-95 sm:px-2.5 sm:text-[11px]"
        >
          <SlidersHorizontal className="h-3 w-3 shrink-0" />
          <span>Jukebox</span>
        </button>
      </div>
    </section>
  )
}

export default StudioAtmosphereBanner
