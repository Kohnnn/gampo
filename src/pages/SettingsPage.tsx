import { useState } from 'react'
import {
  AudioLines,
  Check,
  Gauge,
  KeyRound,
  Palette,
  RotateCcw,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react'
import { audioEngine, playSound } from '../core/audio'
import { getFairnessState, rotateSeeds } from '../core/rng'
import { formatCredits } from '../core/format'
import { STARTING_BALANCE, walletStore, type AppSkin } from '../core/walletStore'

const panel = 'rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-[var(--shadow-sm)]'

const SKIN_CARDS: ReadonlyArray<{
  id: AppSkin
  name: string
  badge: string
  tagline: string
  swatches: [string, string, string, string]
  preview: { canvas: string; panel: string; cta: string; accent: string; ink: string }
}> = [
  {
    id: 'stake',
    name: 'Stake Slate',
    badge: 'Matte Slate-Navy',
    tagline: 'Crisp matte slate-navy floor with neon-green CTA & electric-blue highlights.',
    swatches: ['#0f212e', '#1a2c38', '#00e701', '#1475e1'],
    preview: { canvas: '#0f212e', panel: '#1a2c38', cta: '#00e701', accent: '#1475e1', ink: '#013e01' },
  },
  {
    id: 'rainbet',
    name: 'Rainbet Midnight',
    badge: 'Indigo Glass',
    tagline: 'Deep obsidian-indigo glass canvas with violet neon glow, emerald CTA & gold accents.',
    swatches: ['#070a12', '#0e1424', '#7c3aed', '#22c55e'],
    preview: { canvas: '#070a12', panel: '#0e1424', cta: '#22c55e', accent: '#7c3aed', ink: '#022c14' },
  },
]

export default function SettingsPage() {
  const soundMuted = walletStore((s) => s.soundMuted)
  const bgmMuted = walletStore((s) => s.bgmMuted)
  const volume = walletStore((s) => s.volume)
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const skin = walletStore((s) => s.skin)
  const turboMode = walletStore((s) => s.turboMode)
  const balance = walletStore((s) => s.balance)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)
  const setSkin = walletStore((s) => s.setSkin)
  const setTurboMode = walletStore((s) => s.setTurboMode)
  const resetBalance = walletStore((s) => s.resetBalance)

  const [seed, setSeed] = useState(() => getFairnessState().clientSeed)
  const [clientSeed, setClientSeed] = useState('')
  const [resetOpen, setResetOpen] = useState(false)

  const updateVolume = (value: number) => {
    setAudioPrefs({ volume: value })
    audioEngine.setVolume(value)
  }

  const rotate = () => {
    const next = rotateSeeds(clientSeed)
    setSeed(next.clientSeed)
    setClientSeed('')
  }

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 text-[var(--text-primary)] sm:px-6">
      <header>
        <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[var(--accent-primary)]">
          Control Center
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight">Settings</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Choose your preferred casino skin, tune sound &amp; turbo speed, and manage your deterministic client seed.
        </p>
      </header>

      {/* Dual Skin Engine Selector */}
      <section className={`${panel} border-[var(--accent-primary)]/25`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Palette className="h-5 w-5 text-[var(--accent-highlight)]" />
            <div>
              <h2 className="text-lg font-extrabold">Appearance &amp; Dual-Skin Theme</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Instantly switches the full casino workspace and stays synced with the sidebar toggle.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 px-3 py-1 text-xs font-extrabold text-[var(--accent-primary)]">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: skin === 'stake' ? '#00e701' : '#7c3aed' }}
              aria-hidden="true"
            />
            {skin === 'stake' ? 'Stake Slate' : 'Rainbet Midnight'}
          </span>
        </div>

        {/* Segmented Quick Switcher */}
        <div
          role="group"
          aria-label="Dual skin switcher"
          className="mb-4 grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1"
        >
          {SKIN_CARDS.map((card) => {
            const active = skin === card.id
            return (
              <button
                key={`seg-${card.id}`}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (skin !== card.id) {
                    playSound('click')
                    setSkin(card.id)
                  }
                }}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-extrabold transition ${
                  active
                    ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-sm ring-1 ring-[var(--accent-primary)]/40'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: card.id === 'stake' ? '#00e701' : '#7c3aed' }}
                  aria-hidden="true"
                />
                <span>{card.name}</span>
              </button>
            )
          })}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {SKIN_CARDS.map((card) => {
            const active = skin === card.id
            return (
              <button
                key={card.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  playSound('click')
                  setSkin(card.id)
                }}
                className={`flex flex-col rounded-xl border p-4 text-left transition ${
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--bg-surface)] ring-1 ring-[var(--accent-primary)]/45 shadow-lg'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] hover:border-[var(--text-muted)]/60 hover:bg-[var(--bg-surface)]/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-extrabold text-[var(--text-primary)]">
                      {card.name}
                    </span>
                    <span className="ml-2 rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                      {card.badge}
                    </span>
                  </div>
                  {active && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-primary)]/15 px-2 py-0.5 text-[10px] font-extrabold text-[var(--accent-primary)]">
                      <Check className="h-3 w-3" /> Active
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs leading-5 text-[var(--text-secondary)]">
                  {card.tagline}
                </p>

                {/* Mini Workspace Preview Strip */}
                <div
                  className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 p-2"
                  style={{ backgroundColor: card.preview.canvas }}
                  aria-hidden="true"
                >
                  <div
                    className="flex h-8 w-14 flex-col justify-between rounded-md p-1.5"
                    style={{ backgroundColor: card.preview.panel }}
                  >
                    <span className="h-1.5 w-8 rounded-full bg-white/25" />
                    <span
                      className="h-2.5 w-full rounded-sm"
                      style={{ backgroundColor: card.preview.cta }}
                    />
                  </div>
                  <div className="flex flex-1 flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="h-1.5 w-12 rounded-full bg-white/20" />
                      <span
                        className="h-2 w-6 rounded-full"
                        style={{ backgroundColor: card.preview.accent }}
                      />
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {card.swatches.map((hex) => (
                        <span
                          key={hex}
                          className="h-3 rounded border border-white/15"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      </section>

      {/* Sound, Turbo & Motion */}
      <section className={panel}>
        <div className="mb-5 flex items-center gap-2">
          <AudioLines className="h-5 w-5 text-[var(--accent-secondary)]" />
          <h2 className="text-lg font-extrabold">Playback, Sound &amp; Motion</h2>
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
              <div className="font-bold">Sound effects</div>
              <div className="text-xs text-[var(--text-muted)]">
                Play feedback for actions and outcomes.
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
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition ${
                soundMuted
                  ? 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  : 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)]'
              }`}
            >
              {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              {soundMuted ? 'Muted' : 'On'}
            </button>
          </div>

          <label className="block">
            <span className="text-sm font-bold">
              Master volume{' '}
              <span className="text-[var(--text-muted)] tabular-nums">
                {Math.round(volume * 100)}%
              </span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step=".05"
              value={volume}
              onChange={(event) => updateVolume(Number(event.target.value))}
              className="mt-3 w-full accent-[var(--accent-primary)]"
            />
          </label>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-bold">Background music</div>
              <div className="text-xs text-[var(--text-muted)]">
                Keep ambient loops disabled while studying.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAudioPrefs({ bgmMuted: !bgmMuted })}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {bgmMuted ? 'Off' : 'On'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-bold">Reduced motion</div>
              <div className="text-xs text-[var(--text-muted)]">
                Use calmer transitions throughout the labs.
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
