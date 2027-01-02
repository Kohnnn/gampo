import { useState } from 'react'
import { ArrowLeft, CheckCircle2, Fingerprint, ShieldCheck, Sparkles, XCircle } from 'lucide-react'
import { Link } from 'react-router-dom'
import { playSound } from '../core/audio'
import { formatPct } from '../core/format'
import { verifyRoll } from '../core/rng'

const QUICK_SCOPES = [
  'cyber-kitsune',
  'valkyrie-frost',
  'craps-live',
  'skin-roulette',
  'blackjack',
  'crash',
  'mines',
  'plinko',
] as const

export default function VerifyPage() {
  const [serverSeed, setServerSeed] = useState('')
  const [clientSeed, setClientSeed] = useState('')
  const [nonce, setNonce] = useState('1')
  const [scope, setScope] = useState('blackjack')
  const [claimed, setClaimed] = useState('')
  const [result, setResult] = useState<number | null>(null)
  const [error, setError] = useState('')

  const runVerification = () => {
    playSound('click')
    if (!serverSeed.trim() || !clientSeed.trim()) {
      setError('Enter both seed values to continue.')
      setResult(null)
      return
    }
    const parsedNonce = Number(nonce)
    if (!Number.isInteger(parsedNonce) || parsedNonce < 0) {
      setError('Nonce must be a non-negative whole number.')
      setResult(null)
      return
    }
    const roll = verifyRoll(serverSeed.trim(), clientSeed.trim(), parsedNonce, scope.trim())
    setResult(roll)
    setError('')
  }

  const matches =
    result !== null && claimed.trim() !== '' && Math.abs(result - Number(claimed)) < 1e-9

  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 overflow-x-clip px-3 py-6 text-[var(--text-primary)] sm:px-6 sm:py-8 lg:px-8">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0d1421] px-3 py-1.5 text-xs font-bold text-white/70 transition hover:border-[#f5c451]/45 hover:text-[#f5c451]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Lobby
        </Link>
      </div>

      <header className="rounded-3xl border border-[#f5c451]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(0,231,1,0.09),transparent_52%),#0d1421] p-5 shadow-[0_20px_50px_rgba(0,0,0,0.42)] sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#f5c451]/35 bg-[#f5c451]/15 text-[#f5c451]">
            <Fingerprint className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.24em] text-[#f5c451]">
              <Sparkles className="h-3.5 w-3.5" />
              Cryptographic Fairness Toolkit
            </p>
            <h1 className="mt-1.5 text-2xl font-black tracking-tight text-white sm:text-4xl">
              Provably-Fair Verifier
            </h1>
            <p className="mt-2 max-w-2xl text-xs leading-5 text-white/65 sm:text-sm sm:leading-6">
              Recompute any deterministic outcome from a server seed, client seed, nonce, and game scope. Identical inputs always produce the exact same verified roll.
            </p>
          </div>
        </div>
      </header>

      <section className="rounded-2xl border border-white/10 bg-[#0d1421]/90 p-4 shadow-[0_14px_38px_rgba(0,0,0,0.34)] sm:p-6">
        <div className="mb-4">
          <p className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-white/50">
            Quick Game Scope Presets
          </p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_SCOPES.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  playSound('click')
                  setScope(preset)
                }}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                  scope === preset
                    ? 'border-[#f5c451]/70 bg-[#f5c451]/18 text-[#f5c451]'
                    : 'border-white/10 bg-[#070b12] text-white/60 hover:border-white/25 hover:text-white'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-bold text-white/75">
            Server seed
            <input
              value={serverSeed}
              onChange={(event) => setServerSeed(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-[#f5c451]/60"
              placeholder="Paste server seed"
            />
          </label>
          <label className="text-xs font-bold text-white/75">
            Client seed
            <input
              value={clientSeed}
              onChange={(event) => setClientSeed(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-[#f5c451]/60"
              placeholder="Paste client seed"
            />
          </label>
          <label className="text-xs font-bold text-white/75">
            Nonce
            <input
              value={nonce}
              onChange={(event) => setNonce(event.target.value)}
              inputMode="numeric"
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-[#f5c451]/60"
            />
          </label>
          <label className="text-xs font-bold text-white/75">
            Scope
            <input
              value={scope}
              onChange={(event) => setScope(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-[#f5c451]/60"
            />
          </label>
          <label className="text-xs font-bold text-white/75 sm:col-span-2">
            Optional claimed roll
            <input
              value={claimed}
              onChange={(event) => setClaimed(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#070b12] px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-[#f5c451]/60"
              placeholder="0.00000000"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={runVerification}
          className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#f5c451] to-amber-500 px-5 py-3 text-xs font-black uppercase tracking-wider text-[#090d14] shadow-[0_0_20px_rgba(245,196,81,0.28)] transition hover:brightness-110 sm:w-auto"
        >
          <ShieldCheck size={17} />
          Verify Roll
        </button>

        {error && <p className="mt-4 text-xs font-bold text-rose-300">{error}</p>}
      </section>

      {result !== null && (
        <section className="rounded-2xl border border-[#00e701]/35 bg-[linear-gradient(135deg,rgba(0,231,1,0.1),rgba(245,196,81,0.06))] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#00e701]">
                Computed Outcome
              </p>
              <p className="mt-2 break-all font-mono text-2xl font-black text-white tabular-nums sm:text-3xl">
                {result.toFixed(10)}
              </p>
              <p className="mt-2 text-xs text-white/65">
                Normalized roll · <strong className="text-[#f5c451]">{formatPct(result * 100)}</strong> of the unit interval
              </p>
            </div>
            {claimed.trim() &&
              (matches ? (
                <CheckCircle2 size={30} className="shrink-0 text-[#00e701]" />
              ) : (
                <XCircle size={30} className="shrink-0 text-rose-400" />
              ))}
          </div>
          {claimed.trim() && (
            <p className={`mt-4 text-xs font-bold ${matches ? 'text-[#00e701]' : 'text-rose-300'}`}>
              {matches
                ? 'Verified: the claimed roll matches the recomputed value exactly.'
                : 'Mismatch: the claimed roll differs from the recomputed value.'}
            </p>
          )}
        </section>
      )}
    </main>
  )
}
