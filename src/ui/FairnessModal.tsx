import { useState } from 'react'
import { CheckCircle2, Copy, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react'
import { getFairnessState, rotateSeeds, verifyRoll } from '../core/rng'
import {
  getOddsModeConfig,
  oddsModeStore,
  oddsSlotWeightModifiers,
} from '../core/oddsModeStore'

export interface FairnessModalProps {
  open: boolean
  onClose: () => void
  game?: string
  nonce?: number
}

export function FairnessModal({ open, onClose, game = 'gampo', nonce }: FairnessModalProps) {
  const [state, setState] = useState(() => getFairnessState())
  const [client, setClient] = useState(state.clientSeed)
  const [n, setN] = useState(nonce ?? state.nonce)
  const [result, setResult] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const activeMode = oddsModeStore((s) => s.mode)
  const modeCfg = getOddsModeConfig(activeMode)
  const slotMods = oddsSlotWeightModifiers(activeMode)

  if (!open) return null

  const hash = state.serverSeed || 'Generate a round to reveal the server seed hash'

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Provable fairness verifier"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div>
            <p className="text-[10px] font-bold tracking-[0.2em] text-[var(--accent-primary)] uppercase">
              Provably Fair
            </p>
            <h2 className="mt-0.5 text-lg font-extrabold text-[var(--text-primary)]">Verify Provably Fair Rolls</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Active Practice Odds Mode Disclosure */}
          <div
            className="rounded-xl border bg-[var(--bg-canvas)] p-3.5"
            style={{ borderColor: `${modeCfg.accentHex}55` }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                <Sparkles className="h-3.5 w-3.5" style={{ color: modeCfg.accentHex }} />
                Active Practice Odds Mode
              </span>
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-black"
                style={{
                  borderColor: `${modeCfg.accentHex}66`,
                  backgroundColor: `${modeCfg.accentHex}1a`,
                  color: modeCfg.accentHex,
                }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: modeCfg.accentHex }}
                />
                {modeCfg.label}
              </span>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2 text-center text-[11px] tabular-nums">
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1.5">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Win Lift
                </span>
                <strong className="font-black text-[var(--text-primary)]">
                  {modeCfg.winBoost.toFixed(2)}×
                </strong>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1.5">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Payout Boost
                </span>
                <strong className="font-black text-[var(--text-primary)]">
                  {modeCfg.payoutBoost.toFixed(2)}×
                </strong>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1.5">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  RTP Cap
                </span>
                <strong className="font-black" style={{ color: modeCfg.accentHex }}>
                  {modeCfg.id === 'strict' ? 'Baseline' : `≤ ${(modeCfg.maxRtp * 100).toFixed(1)}%`}
                </strong>
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
              Transparent math disclosure: practice rolls remain 100% deterministic from your seed + nonce;{' '}
              <strong className="text-[var(--text-secondary)]">{modeCfg.shortLabel}</strong> applies{' '}
              {modeCfg.id === 'strict'
                ? 'pure unmodified casino house-edge multipliers (1.00×)'
                : `a capped virtual practice lift (RTP ≤ ${(modeCfg.maxRtp * 100).toFixed(1)}%, slot bonus cadence ~${slotMods.bonusCadenceTarget} spins)`}
              .
            </p>
          </div>

          <div>
            <span className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Server Seed Hash</span>
            <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--text-secondary)]">
              <span className="flex-1 truncate">{hash}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(hash)
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 1200)
                }}
                aria-label="Copy hash"
                className="text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
            {copied && <span className="mt-1 block text-[10px] text-[var(--accent-primary)]">Copied to clipboard</span>}
          </div>

          <label className="block text-xs font-semibold text-[var(--text-secondary)]">
            Client Seed
            <input
              value={client}
              onChange={(event) => setClient(event.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-secondary)]"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[var(--text-secondary)]">
              Nonce
              <input
                type="number"
                min="0"
                value={n}
                onChange={(event) => setN(Number(event.target.value))}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-secondary)] tabular-nums"
              />
            </label>
            <div className="text-xs font-semibold text-[var(--text-secondary)]">
              Scope
              <div className="mt-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--accent-primary)]">
                {game}
              </div>
            </div>
          </div>

          {result !== null && (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 p-3 text-sm font-bold text-[var(--accent-primary)] tabular-nums">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              Deterministic Roll: {result.toFixed(8)}
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setResult(verifyRoll(state.serverSeed, client, n, game))}
              className="stake-cta-primary flex flex-1 items-center justify-center gap-2 rounded-lg p-3 text-sm font-extrabold"
            >
              <ShieldCheck className="h-4 w-4" />
              Verify Roll
            </button>
            <button
              type="button"
              onClick={() => {
                const next = rotateSeeds(client)
                setState(next)
                setClient(next.clientSeed)
                setN(0)
                setResult(null)
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 text-sm font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className="h-4 w-4" />
              Rotate
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
