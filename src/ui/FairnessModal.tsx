import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Copy, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { getFairnessState, rotateSeeds, sha256Hex, verifyRoll } from '../core/rng'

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
  const copiedTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = null
    }
  }, [])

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

  const hash = state.serverSeed
    ? sha256Hex(state.serverSeed)
    : 'Generate a round to reveal the server seed hash'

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
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#2f4553] bg-[#1a2c38] shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
        <div className="flex items-center justify-between border-b border-[#2f4553] px-5 py-4">
          <div>
            <p className="text-[10px] font-bold tracking-[0.2em] text-[#00e701] uppercase">
              Provably Fair
            </p>
            <h2 className="mt-0.5 text-lg font-extrabold text-white">Verify Practice Rolls</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-lg text-[#b1bad3] hover:bg-[#2f4553] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <span className="mb-1 block text-xs font-semibold text-[#b1bad3]">Server Seed Hash</span>
            <div className="flex items-center gap-2 rounded-lg border border-[#2f4553] bg-[#0f212e] p-3 font-mono text-xs text-[#b1bad3]">
              <span className="flex-1 truncate">{hash}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(hash)
                  setCopied(true)
                  if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
                  copiedTimerRef.current = window.setTimeout(() => {
                    copiedTimerRef.current = null
                    setCopied(false)
                  }, 1200)
                }}
                aria-label="Copy hash"
                className="text-[#7f94a8] transition hover:text-white"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
            {copied && <span className="mt-1 block text-[10px] text-[#00e701]">Copied to clipboard</span>}
          </div>

          <label className="block text-xs font-semibold text-[#b1bad3]">
            Client Seed
            <input
              value={client}
              onChange={(event) => setClient(event.target.value)}
              className="mt-1 w-full rounded-lg border border-[#2f4553] bg-[#0f212e] p-3 font-mono text-xs text-white outline-none focus:border-[#1475e1]"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#b1bad3]">
              Nonce
              <input
                type="number"
                min="0"
                value={n}
                onChange={(event) => setN(Number(event.target.value))}
                className="mt-1 w-full rounded-lg border border-[#2f4553] bg-[#0f212e] p-3 font-mono text-xs text-white outline-none focus:border-[#1475e1] tabular-nums"
              />
            </label>
            <div className="text-xs font-semibold text-[#b1bad3]">
              Scope
              <div className="mt-1 rounded-lg border border-[#2f4553] bg-[#0f212e] p-3 font-mono text-xs text-[#00e701]">
                {game}
              </div>
            </div>
          </div>

          {result !== null && (
            <div className="flex items-center gap-2 rounded-lg border border-[#00e701]/40 bg-[#00e701]/10 p-3 text-sm font-bold text-[#00e701] tabular-nums">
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2f4553] bg-[#213743] px-4 text-sm font-bold text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white"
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
