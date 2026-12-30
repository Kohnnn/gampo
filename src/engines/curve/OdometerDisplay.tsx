import { motion } from 'framer-motion'
import { formatMultiplier } from '../../core/format'

export interface OdometerDisplayProps {
  value?: number
  target?: number
  min?: number
  max?: number
  label?: string
  className?: string
  onTargetChange?: (target: number) => void
}
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function OdometerDisplay({ value = 1, target = 2, min = 1, max = 100, label = 'Multiplier', className, onTargetChange }: OdometerDisplayProps) {
  const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0; const safeMin = Number.isFinite(min) ? min : 1; const safeMax = Math.max(safeMin + 0.01, Number.isFinite(max) ? max : 100); const safeTarget = clamp(Number.isFinite(target) ? target : safeMin, safeMin, safeMax); const sliderPercent = ((safeTarget - safeMin) / (safeMax - safeMin)) * 100
  return <div className={className} style={{ display: 'grid', gap: 10, color: '#f8fafc' }}>
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}><span style={{ fontSize: 11, letterSpacing: '0.16em', textTransform: 'uppercase', color: '#94a3b8' }}>{label}</span><motion.span key={safeValue.toFixed(3)} initial={{ y: -14, opacity: 0.25, filter: 'blur(5px)' }} animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }} transition={{ type: 'spring', stiffness: 380, damping: 24 }} style={{ fontVariantNumeric: 'tabular-nums', fontSize: 42, fontWeight: 800, lineHeight: 1, color: safeValue >= safeTarget ? '#fbbf24' : '#f8fafc', textShadow: '0 0 24px rgba(34,211,238,.35)' }}>{formatMultiplier(safeValue)}</motion.span></div>
    <div style={{ position: 'relative', padding: '8px 0 3px' }}><div style={{ height: 8, borderRadius: 999, background: 'linear-gradient(90deg,#0f172a,#164e63,#92400e)', boxShadow: '0 0 16px rgba(34,211,238,.22)' }} /><motion.div animate={{ left: `${sliderPercent}%` }} transition={{ type: 'spring', stiffness: 300, damping: 26 }} style={{ position: 'absolute', top: 1, width: 20, height: 20, marginLeft: -10, borderRadius: '50%', background: '#fef3c7', border: '2px solid #fbbf24', boxShadow: '0 0 18px #fbbf24, 0 0 38px rgba(251,191,36,.55)' }} /><input aria-label={`${label} target`} type="range" min={safeMin} max={safeMax} step="0.01" value={safeTarget} onChange={(event) => onTargetChange?.(Number(event.target.value))} style={{ position: 'absolute', inset: 0, width: '100%', opacity: 0, cursor: 'pointer' }} /></div>
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#64748b', fontVariantNumeric: 'tabular-nums' }}><span>{formatMultiplier(safeMin)}</span><span style={{ color: '#fbbf24' }}>Win zone {formatMultiplier(safeTarget)}</span><span>{formatMultiplier(safeMax)}</span></div>
  </div>
}
