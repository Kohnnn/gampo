import { useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  Bomb,
  Check,
  Coins,
  Crown,
  Disc3,
  Gauge,
  KeyRound,
  Music,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Swords,
  Volume2,
  VolumeX,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { audioEngine, playSound, type AudioEvent } from '../core/audio'
import {
  ODDS_MODES,
  oddsModeStore,
  oddsSlotWeightModifiers,
  type OddsMode,
} from '../core/oddsModeStore'
import { getFairnessState, rotateSeeds } from '../core/rng'
import { formatCredits } from '../core/format'
import { STARTING_BALANCE, walletStore } from '../core/walletStore'

const panel = 'rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-[var(--shadow-sm)]'

interface SfxPadDef {
  id: string
  label: string
  detail: string
  event: AudioEvent
  icon: LucideIcon
  accentClass: string
}

const SFX_TEST_PADS: readonly SfxPadDef[] = [
  {
    id: 'reel-spin',
    label: 'Reel Spin',
    detail: 'Cabinet motor',
    event: 'slotStart',
    icon: Disc3,
    accentClass: 'hover:border-sky-400/60 hover:bg-sky-500/12 text-sky-300',
  },
  {
    id: 'thunder-strike',
    label: 'Thunder Strike',
    detail: 'Olympus bolt',
    event: 'slotThunder',
    icon: Zap,
    accentClass: 'hover:border-cyan-400/60 hover:bg-cyan-500/12 text-cyan-300',
  },
  {
    id: 'katana-slash',
    label: 'Katana Slash',
    detail: 'xSplit steel',
    event: 'slotKatanaSlash',
    icon: Swords,
    accentClass: 'hover:border-indigo-400/60 hover:bg-indigo-500/12 text-indigo-300',
  },
  {
    id: 'coin-shower',
    label: 'Coin Shower',
    detail: 'GC payout cascade',
    event: 'slotCoinShower',
    icon: Coins,
    accentClass: 'hover:border-emerald-400/60 hover:bg-emerald-500/12 text-emerald-300',
  },
  {
    id: 'c4-detonate',
    label: 'C4 Detonate',
    detail: 'Tactical blast',
    event: 'c4Boom',
    icon: Bomb,
    accentClass: 'hover:border-rose-400/60 hover:bg-rose-500/12 text-rose-300',
  },
  {
    id: 'jackpot-fanfare',
    label: 'Jackpot Fanfare',
    detail: 'Grand brass hit',
    event: 'slotJackpot',
    icon: Crown,
    accentClass: 'hover:border-amber-400/60 hover:bg-amber-500/12 text-amber-300',
  },
]

export default function SettingsPage() {
  const soundMuted = walletStore((s) => s.soundMuted)
  const bgmEnabled = walletStore((s) => s.bgmEnabled)
  const volume = walletStore((s) => s.volume)
  const sfxVolume = walletStore((s) => s.sfxVolume)
  const bgmVolume = walletStore((s) => s.bgmVolume)
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const turboMode = walletStore((s) => s.turboMode)
  const balance = walletStore((s) => s.balance)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)
  const setSfxVolume = walletStore((s) => s.setSfxVolume)
  const setBgmVolume = walletStore((s) => s.setBgmVolume)
  const toggleBgm = walletStore((s) => s.toggleBgm)
  const setTurboMode = walletStore((s) => s.setTurboMode)
  const resetBalance = walletStore((s) => s.resetBalance)
  const oddsMode = oddsModeStore((s) => s.mode)
  const setOddsMode = oddsModeStore((s) => s.setMode)

  const [seed, setSeed] = useState(() => getFairnessState().clientSeed)
  const [clientSeed, setClientSeed] = useState('')
  const [resetOpen, setResetOpen] = useState(false)
  const [activePadId, setActivePadId] = useState<string | null>(null)
  const padTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (padTimerRef.current !== null) window.clearTimeout(padTimerRef.current)
    }
  }, [])

  const updateMasterVolume = (value: number) => {
    setAudioPrefs({ volume: value })
    audioEngine.setVolume(value)
  }

  const updateSfxVolume = (value: number) => {
    setSfxVolume(value)
  }

  const updateBgmVolume = (value: number) => {
    setBgmVolume(value)
  }

  const triggerTestPad = (pad: SfxPadDef) => {
    if (soundMuted) {
      setAudioPrefs({ soundMuted: false })
      audioEngine.setMuted(false)
    }
    playSound(pad.event)
    setActivePadId(pad.id)
    if (padTimerRef.current !== null) window.clearTimeout(padTimerRef.current)
    padTimerRef.current = window.setTimeout(() => {
      setActivePadId(null)
      padTimerRef.current = null
    }, 360)
  }

  const rotate = () => {
    const next = rotateSeeds(clientSeed)
    setSeed(next.clientSeed)
    setClientSeed('')
  }

  const effectiveSfxPct = soundMuted ? 0 : Math.round(volume * sfxVolume * 100)
  const effectiveBgmPct = soundMuted || !bgmEnabled ? 0 : Math.round(volume * bgmVolume * 100)

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 text-[var(--text-primary)] sm:px-6">
      <header>
        <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[var(--accent-primary)]">
          Control Center
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight">Settings</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Tune Practice Odds Mode, mix studio audio buses, audition 44.1 kHz sound effects, and manage your deterministic client seed.
        </p>
      </header>

      {/* Practice Odds Mode 3-Segment Radio Card */}
      <section className={`${panel} relative overflow-hidden`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[var(--accent-gold)]/75 to-transparent"
        />
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/12 text-[var(--accent-gold)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">Practice Odds Mode</h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Virtual GC simulator tuning · Provably-fair deterministic rolls stay verifiable in every mode
              </p>
            </div>
          </div>
          <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
            Practice GC Only
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label="Practice Odds Mode"
          className="grid gap-3 sm:grid-cols-3"
        >
          {ODDS_MODES.map((cfg) => {
            const selected = oddsMode === cfg.id
            const isDefault = cfg.id === 'strict'
            const slotMods = oddsSlotWeightModifiers(cfg.id)
            const winLiftPct = Number(((cfg.winBoost - 1) * 100).toFixed(1))
            const payoutLiftPct = Number(((cfg.payoutBoost - 1) * 100).toFixed(1))
            const winLiftLabel =
              cfg.winBoost > 1 ? `+${winLiftPct}% win lift` : '1.00× win odds'
            const payoutLiftLabel =
              cfg.payoutBoost > 1 ? `+${payoutLiftPct}% payout` : '1.00× payout'
            const rtpCapLabel =
              cfg.id === 'strict'
                ? `≤ ${(cfg.maxRtp * 100).toFixed(0)}% Baseline`
                : `≤ ${(cfg.maxRtp * 100).toFixed(1)}%`

            return (
              <button
                key={cfg.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  playSound('click')
                  setOddsMode(cfg.id as OddsMode)
                }}
                className={`group relative flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${
                  selected
                    ? 'bg-[var(--bg-canvas)] shadow-[0_0_24px_rgba(0,0,0,0.35)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 hover:border-white/25 hover:bg-[var(--bg-canvas)]'
                }`}
                style={
                  selected
                    ? {
                        borderColor: cfg.accentHex,
                        boxShadow: `0 0 22px ${cfg.accentHex}24`,
                      }
                    : undefined
                }
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex flex-wrap items-center gap-1.5 text-xs font-black tracking-wide"
                      style={{ color: selected ? cfg.accentHex : 'var(--text-primary)' }}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: cfg.accentHex }}
                      />
                      {cfg.label}
                      {isDefault && (
                        <span className="rounded-full border border-sky-400/45 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.12em] text-sky-300">
                          Default
                        </span>
                      )}
                    </span>
                    <span
                      className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                        selected ? 'border-transparent text-[#04150a]' : 'border-[var(--border)]'
                      }`}
                      style={selected ? { backgroundColor: cfg.accentHex } : undefined}
                    >
                      {selected && <Check className="h-3 w-3 stroke-[3]" />}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-[var(--text-muted)]">
                    {cfg.subtitle}
                  </p>
                </div>

                <dl className="mt-3 space-y-1 border-t border-[var(--border)]/70 pt-2.5 text-[11px] tabular-nums">
                  <div className="flex items-center justify-between">
                    <dt className="text-[var(--text-muted)]">Win chance</dt>
                    <dd className="font-extrabold text-[var(--text-primary)]">{winLiftLabel}</dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[var(--text-muted)]">Payout lift</dt>
                    <dd className="font-extrabold text-[var(--text-primary)]">{payoutLiftLabel}</dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[var(--text-muted)]">RTP cap</dt>
                    <dd className="font-extrabold" style={{ color: cfg.accentHex }}>
                      {rtpCapLabel}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[var(--text-muted)]">Slot bonus</dt>
                    <dd className="font-extrabold text-[var(--text-secondary)]">
                      ~{slotMods.bonusCadenceTarget} spins
                    </dd>
                  </div>
                </dl>
              </button>
            )
          })}
        </div>
      </section>

      {/* Studio Audio Mixer + Interactive SFX Test Pad */}
      <section className={`${panel} relative overflow-hidden`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[var(--accent-primary)]/70 to-transparent"
        />

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)]">
              <Sliders className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">Studio Audio Mixer</h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                44.1 kHz Stereo · Independent Master, SFX &amp; Ambient BGM Buses
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !soundMuted
              setAudioPrefs({ soundMuted: next })
              audioEngine.setMuted(next)
              if (!next) playSound('click')
            }}
            aria-pressed={soundMuted}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-extrabold transition ${
              soundMuted
                ? 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 text-[var(--accent-danger)]'
                : 'border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
            }`}
          >
            {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            {soundMuted ? 'All Audio Muted' : 'Audio Active'}
          </button>
        </div>

        {/* 3 Independent Bus Sliders */}
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-4">
          {/* Master Bus */}
          <label className="block">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                <Volume2 className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                Master Output
              </span>
              <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs font-black text-[var(--accent-primary)] tabular-nums">
                {Math.round(volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Master volume"
              min="0"
              max="1"
              step="0.01"
              value={volume}
              onChange={(event) => updateMasterVolume(Number(event.target.value))}
              className="mt-2.5 w-full accent-[var(--accent-primary)]"
            />
          </label>

          {/* SFX Bus */}
          <label className="block border-t border-[var(--border)]/60 pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
                Studio SFX Bus
                <span className="text-[10px] font-semibold normal-case tracking-normal text-[var(--text-muted)]">
                  (effective {effectiveSfxPct}%)
                </span>
              </span>
              <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
                {Math.round(sfxVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="SFX volume"
              min="0"
              max="1"
              step="0.01"
              value={sfxVolume}
              onChange={(event) => updateSfxVolume(Number(event.target.value))}
              className="mt-2.5 w-full accent-[var(--accent-gold)]"
            />
          </label>

          {/* Ambient BGM Bus */}
          <div className="border-t border-[var(--border)]/60 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="bgm-volume-slider"
                className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]"
              >
                <Music className="h-3.5 w-3.5 text-[var(--accent-secondary)]" />
                Ambient BGM Bus
                <span className="text-[10px] font-semibold normal-case tracking-normal text-[var(--text-muted)]">
                  (effective {effectiveBgmPct}%)
                </span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={bgmEnabled}
                  onClick={() => {
                    playSound('click')
                    toggleBgm()
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-extrabold transition ${
                    bgmEnabled
                      ? 'border-[var(--accent-secondary)]/55 bg-[var(--accent-secondary)]/15 text-[var(--accent-secondary-hover)]'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {bgmEnabled ? 'BGM On' : 'BGM Off'}
                </button>
                <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs font-black text-[var(--accent-secondary-hover)] tabular-nums">
                  {Math.round(bgmVolume * 100)}%
                </span>
              </div>
            </div>
            <input
              id="bgm-volume-slider"
              type="range"
              aria-label="Ambient BGM volume"
              min="0"
              max="1"
              step="0.01"
              value={bgmVolume}
              onChange={(event) => updateBgmVolume(Number(event.target.value))}
              className="mt-2.5 w-full accent-[var(--accent-secondary)]"
            />
          </div>
        </div>

        {/* Interactive 6-Pad Studio SFX Test Pad */}
        <div className="mt-5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                SFX Test Pad
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Click any pad to audition remastered 44.1 kHz studio SFX at your current mixer levels.
              </p>
            </div>
            <span className="hidden rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--text-muted)] sm:inline">
              6 STUDIO STEMS
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {SFX_TEST_PADS.map((pad) => {
              const Icon = pad.icon
              const isFiring = activePadId === pad.id
              return (
                <button
                  key={pad.id}
                  type="button"
                  onClick={() => triggerTestPad(pad)}
                  className={`group flex items-center gap-2.5 rounded-xl border bg-[var(--bg-canvas)] px-3 py-2.5 text-left transition active:scale-[0.98] ${
                    isFiring
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 shadow-[0_0_18px_rgba(0,231,1,0.22)]'
                      : `border-[var(--border)] ${pad.accentClass}`
                  }`}
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-[var(--bg-panel)] transition group-hover:scale-105">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-extrabold text-[var(--text-primary)]">
                      {pad.label}
                    </span>
                    <span className="block truncate text-[10px] font-medium text-[var(--text-muted)]">
                      {pad.detail}
                    </span>
                  </span>
                  <Play className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-60 transition group-hover:opacity-100" />
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* Playback Speed & Motion */}
      <section className={panel}>
        <div className="mb-5 flex items-center gap-2">
          <AudioLines className="h-5 w-5 text-[var(--accent-secondary)]" />
          <h2 className="text-lg font-extrabold">Playback &amp; Motion</h2>
        </div>
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-bold">Instant / Turbo mode</div>
              <div className="text-xs text-[var(--text-muted)]">
                Accelerate animations and auto-round cadence across game workspaces.
              </div>
            </div>
            <button
              type="button"
              aria-pressed={turboMode}
              onClick={() => {
                playSound('click')
                setTurboMode(!turboMode)
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition ${
                turboMode
                  ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Zap className={`h-3.5 w-3.5 ${turboMode ? 'fill-current' : ''}`} />
              {turboMode ? 'Turbo On' : 'Standard'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-bold">Reduced motion</div>
              <div className="text-xs text-[var(--text-muted)]">
                Use calmer transitions and odometer stepping throughout the labs.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAudioPrefs({ reducedMotion: !reducedMotion })}
              className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                reducedMotion
                  ? 'border-[var(--accent-secondary)]/50 bg-[var(--accent-secondary)]/15 text-[var(--accent-secondary-hover)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {reducedMotion ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>
      </section>

      {/* Client Seed */}
      <section className={panel}>
        <div className="mb-4 flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-[var(--accent-gold)]" />
          <h2 className="text-lg font-extrabold">Client Seed</h2>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">
          The client seed participates in deterministic roll verification. Rotate it when you want a fresh sequence.
        </p>
        <div className="mt-4 break-all rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2.5 font-mono text-xs text-[var(--text-secondary)]">
          {seed}
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            value={clientSeed}
            onChange={(event) => setClientSeed(event.target.value)}
            placeholder="Optional custom seed"
            className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent-secondary)]"
          />
          <button
            type="button"
            onClick={rotate}
            className="stake-cta-primary inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-extrabold"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Rotate Seed
          </button>
        </div>
      </section>

      {/* Practice Balance */}
      <section className={`${panel} border-[var(--accent-danger)]/30`}>
        <div className="mb-4 flex items-center gap-2">
          <Gauge className="h-5 w-5 text-[var(--accent-danger)]" />
          <h2 className="text-lg font-extrabold">Practice Balance</h2>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">
          Reset your local simulator balance and ledger to the starting allocation.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-[var(--text-secondary)] tabular-nums">
            Current <strong className="text-[var(--text-primary)]">{formatCredits(balance)}</strong>{' '}
            <span className="text-[var(--text-muted)]">· start {formatCredits(STARTING_BALANCE)}</span>
          </div>
          {resetOpen ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  resetBalance()
                  setResetOpen(false)
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-danger)] px-3 py-2 text-xs font-bold text-white"
              >
                <Check className="h-4 w-4" />
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setResetOpen(false)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="rounded-lg border border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/10 px-3 py-2 text-xs font-bold text-[var(--accent-danger)] transition hover:bg-[var(--accent-danger)]/20"
            >
              Reset Balance
            </button>
          )}
        </div>
      </section>

      <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
        <Volume2 className="h-4 w-4" />
        Preferences are saved automatically through your simulator profile.
      </div>
    </main>
  )
}
