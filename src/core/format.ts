export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100
  return rounded === 0 ? 0 : rounded
}

export function formatCredits(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(round2(safe))} GC`
}

export function formatMultiplier(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  return `${round2(safe).toFixed(2)}x`
}

export function formatPct(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  return `${round2(safe).toFixed(2)}%`
}
