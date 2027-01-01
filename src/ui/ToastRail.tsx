import { useEffect } from 'react'
import { CheckCircle2, CircleX, Info, TriangleAlert, X } from 'lucide-react'
import { walletStore } from '../core/walletStore'
import type { ToastItem } from '../core/types'

const toneMap = {
  info: { icon: Info, color: 'text-[var(--accent-secondary)]', ring: 'border-[var(--accent-secondary)]/40' },
  success: { icon: CheckCircle2, color: 'text-[var(--accent-primary)]', ring: 'border-[var(--accent-primary)]/40' },
  warning: { icon: TriangleAlert, color: 'text-[var(--accent-gold)]', ring: 'border-[var(--accent-gold)]/40' },
  error: { icon: CircleX, color: 'text-[var(--accent-danger)]', ring: 'border-[var(--accent-danger)]/40' },
} as const

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: () => void }) {
  const tone = toneMap[toast.tone ?? 'info']
  const Icon = tone.icon
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, toast.durationMs ?? 3500)
    return () => window.clearTimeout(timer)
  }, [onDismiss, toast.durationMs])

  return (
    <div
      className={`pointer-events-auto flex items-start gap-3 rounded-xl border ${tone.ring} bg-[var(--bg-panel)]/95 p-3 shadow-[0_14px_34px_rgba(0,0,0,0.45)] backdrop-blur-md`}
      role="status"
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone.color}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {toast.title && <p className="text-xs font-bold text-[var(--text-primary)]">{toast.title}</p>}
        <p className="text-xs leading-5 text-[var(--text-secondary)]">{toast.message}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded-lg p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        aria-label="Dismiss notification"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

export function ToastRail({ items }: { items?: ToastItem[] } = {}) {
  const storeItems = walletStore((state) => state.toasts)
  const dismiss = walletStore((state) => state.dismissToast)
  const visible = items ?? storeItems

  return (
    <aside
      className="pointer-events-none fixed right-4 top-20 z-50 flex w-[min(310px,calc(100vw-2rem))] flex-col gap-2"
      aria-live="polite"
    >
      {visible.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={() => dismiss(toast.id)} />
      ))}
    </aside>
  )
}
