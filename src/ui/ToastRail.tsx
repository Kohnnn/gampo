import { useEffect } from 'react'
import { X, CheckCircle2, Info, TriangleAlert, CircleX } from 'lucide-react'
import { walletStore } from '../core/walletStore'
import type { ToastItem } from '../core/types'

const toneMap = {
  info: { icon: Info, color: 'text-sky-300', ring: 'border-sky-400/30' },
  success: { icon: CheckCircle2, color: 'text-emerald-300', ring: 'border-emerald-400/30' },
  warning: { icon: TriangleAlert, color: 'text-gold-300', ring: 'border-gold-400/30' },
  error: { icon: CircleX, color: 'text-rose-300', ring: 'border-rose-400/30' },
} as const

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: () => void }) {
  const tone = toneMap[toast.tone ?? 'info']
  const Icon = tone.icon
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, toast.durationMs ?? 3500)
    return () => window.clearTimeout(timer)
  }, [onDismiss, toast.durationMs])
  return (
    <div className={`pointer-events-auto flex items-start gap-3 rounded-2xl border ${tone.ring} bg-obsidian-900/95 p-3 shadow-2xl shadow-black/30 backdrop-blur-xl`} role="status">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone.color}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {toast.title && <p className="text-xs font-semibold text-white">{toast.title}</p>}
        <p className="text-xs leading-5 text-slate-300">{toast.message}</p>
      </div>
      <button type="button" onClick={onDismiss} className="rounded-lg p-1 text-slate-500 transition hover:bg-white/10 hover:text-white" aria-label="Dismiss notification"><X className="h-3.5 w-3.5" /></button>
    </div>
  )
}

export function ToastRail({ items }: { items?: ToastItem[] } = {}) {
  const storeItems = walletStore((state) => state.toasts)
  const dismiss = walletStore((state) => state.dismissToast)
  const visible = items ?? storeItems
  return <aside className="pointer-events-none fixed top-16 right-4 z-50 flex w-[min(300px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">{visible.map((toast) => <ToastCard key={toast.id} toast={toast} onDismiss={() => dismiss(toast.id)} />)}</aside>
}
