import { useEffect, useState } from 'react'
import { CheckCircle2, Copy, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { getFairnessState, rotateSeeds, verifyRoll } from '../core/rng'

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

  useEffect(() => {
    if (!open || typeof window === 'undefined') return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null
  const hash = state.serverSeed || 'Generate a round to reveal the server seed hash'

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Provably fair verification"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-xl rounded-3xl border border-gold-400/20 bg-obsidian-900">
        <div className="flex items-center justify-between border-b border-white/10 p-5">
          <div>
            <p className="text-[10px] tracking-[.22em] text-gold-300 uppercase">Provably fair</p>
            <h2 className="text-xl font-semibold text-white">Verify this simulator</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5 text-slate-500" />
          </button>
        </div>
        <div className="space-y-4 p-5">
          <div>
            <span className="mb-1 block text-xs text-slate-500">Server seed hash</span>
            <div className="flex gap-2 rounded-xl border border-white/10 bg-black/20 p-3 font-mono text-xs text-slate-300">
              <span className="flex-1 truncate">{hash}</span>
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(hash)}
                aria-label="Copy hash"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <label className="block text-xs text-slate-500">
            Client seed
            <input
              value={client}
              onChange={(e) => setClient(e.target.value)}
              className="mt-1 w-full rounded-xl border border-white/10 bg-black/20 p-3 font-mono text-xs text-white"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-500">
              Nonce
              <input
                type="number"
                min="0"
                value={n}
                onChange={(e) => setN(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/20 p-3 font-mono text-xs text-white"
              />
            </label>
            <div className="text-xs text-slate-500">
              Scope
              <div className="mt-1 rounded-xl border border-white/10 bg-black/20 p-3 font-mono text-emerald-300">
                {game}
              </div>
            </div>
          </div>
          {result !== null && (
            <div className="flex gap-2 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-200">
              <CheckCircle2 className="h-4 w-4" />
              Roll {result.toFixed(8)}
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setResult(verifyRoll(state.serverSeed, client, n, game))}
              className="flex-1 rounded-xl bg-emerald-500 p-3 text-sm font-bold text-obsidian-950"
            >
              <ShieldCheck className="mr-2 inline h-4 w-4" />
              Verify roll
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
              className="rounded-xl border border-white/10 px-4 text-sm text-slate-300"
            >
              <RefreshCw className="mr-1 inline h-4 w-4" />
              Rotate
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
