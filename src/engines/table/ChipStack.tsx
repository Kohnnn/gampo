import { useMemo } from 'react'
import { motion } from 'framer-motion'

export type ChipValue = 1 | 5 | 25 | 100 | 500

export interface ChipStackProps {
  value?: ChipValue
  count?: number
  selectable?: boolean
  selected?: boolean
  onSelect?: (value: ChipValue) => void
  size?: 'sm' | 'md' | 'lg'
  label?: string
  animateEntry?: boolean
  className?: string
}

interface ClayChipPalette {
  body: string
  edge: string
  stripe: string
  inlay: string
  text: string
  ring: string
}

const CLAY_PALETTE: Record<ChipValue, ClayChipPalette> = {
  1: {
    body: '#e5e7eb',
    edge: '#94a3b8',
    stripe: '#1d4ed8',
    inlay: '#f8fafc',
    text: '#0f172a',
    ring: '#475569',
  },
  5: {
    body: '#c81e3a',
    edge: '#7f1125',
    stripe: '#f8fafc',
    inlay: '#fff5f7',
    text: '#9f1239',
    ring: '#fda4af',
  },
  25: {
    body: '#0c8a4b',
    edge: '#06552e',
    stripe: '#f5d26a',
    inlay: '#ecfdf5',
    text: '#065f46',
    ring: '#6ee7b7',
  },
  100: {
    body: '#182433',
    edge: '#090e15',
    stripe: '#eab308',
    inlay: '#1e293b',
    text: '#fde68a',
    ring: '#facc15',
  },
  500: {
    body: '#6b21a8',
    edge: '#3b0764',
    stripe: '#f5d26a',
    inlay: '#faf5ff',
    text: '#581c87',
    ring: '#d8b4fe',
  },
}

const VALUES: ChipValue[] = [1, 5, 25, 100, 500]

const SIZE_PX: Record<NonNullable<ChipStackProps['size']>, { disk: number; font: number; step: number }> = {
  sm: { disk: 30, font: 9, step: 2.5 },
  md: { disk: 44, font: 11, step: 3.2 },
  lg: { disk: 52, font: 12.5, step: 3.6 },
}

export function chipDenominationForAmount(amount: number): ChipValue {
  if (amount >= 500) return 500
  if (amount >= 100) return 100
  if (amount >= 25) return 25
  if (amount >= 5) return 5
  return 1
}

export function chipBreakdown(amount: number, maxChips = 6): Array<{ value: ChipValue; count: number }> {
  let remaining = Math.max(1, Math.floor(amount))
  const out: Array<{ value: ChipValue; count: number }> = []
  for (const denom of [...VALUES].reverse()) {
    const qty = Math.floor(remaining / denom)
    if (qty > 0) {
      out.push({ value: denom, count: Math.min(maxChips, qty) })
      remaining -= qty * denom
    }
    if (out.length >= 3) break
  }
  if (out.length === 0) out.push({ value: 1, count: 1 })
  return out
}

function ClayChipDisk({
  value,
  diameter,
  fontSize,
  label,
  showText = true,
}: {
  value: ChipValue
  diameter: number
  fontSize: number
  label?: string
  showText?: boolean
}) {
  const palette = CLAY_PALETTE[value]
  const display = label ?? String(value)

  return (
    <span
      className="relative grid select-none place-items-center rounded-full"
      style={{
        width: diameter,
        height: diameter,
        background: `repeating-conic-gradient(from -10deg, ${palette.stripe} 0deg 18deg, ${palette.body} 18deg 60deg)`,
        boxShadow: `0 3px 0 ${palette.edge}, 0 6px 12px rgba(0,0,0,0.55), inset 0 1px 1.5px rgba(255,255,255,0.45)`,
        border: `1.5px solid ${palette.edge}`,
      }}
    >
      {/* Inner recessed clay ring + denomination medallion */}
      <span
        className="grid place-items-center rounded-full font-black leading-none tracking-tight tabular-nums"
        style={{
          width: diameter * 0.68,
          height: diameter * 0.68,
          backgroundColor: palette.inlay,
          color: palette.text,
          border: `1.5px dashed ${palette.ring}`,
          boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.22)',
          fontSize,
        }}
      >
        {showText ? display : ''}
      </span>
    </span>
  )
}

function Stack({
  value,
  count,
  size = 'md',
  label,
  animateEntry = false,
  className,
}: {
  value: ChipValue
  count: number
  size?: 'sm' | 'md' | 'lg'
  label?: string
  animateEntry?: boolean
  className?: string
}) {
  const spec = SIZE_PX[size]
  const clamped = Math.min(10, Math.max(1, count))
  const layers = useMemo(() => Array.from({ length: clamped }), [clamped])
  const stackHeight = spec.disk + (clamped - 1) * spec.step + 4

  return (
    <motion.div
      initial={animateEntry ? { opacity: 0, y: 18, scale: 0.78 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 320, damping: 22 }}
      className={`relative shrink-0 ${className ?? ''}`}
      style={{ width: spec.disk, height: stackHeight }}
      aria-label={`${count} ${value} GC practice chips`}
    >
      {/* Ambient felt contact shadow */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 rounded-full bg-black/55 blur-[3px]"
        style={{ width: spec.disk * 0.92, height: spec.disk * 0.34 }}
      />
      {layers.map((_, index) => (
        <span
          key={index}
          className="absolute left-0 block"
          style={{ bottom: `${index * spec.step + 2}px`, zIndex: index + 1 }}
        >
          <ClayChipDisk
            value={value}
            diameter={spec.disk}
            fontSize={spec.font}
            label={index === clamped - 1 ? label : undefined}
            showText={index === clamped - 1}
          />
        </span>
      ))}
    </motion.div>
  )
}

export function ChipStack({
  value = 25,
  count = 1,
  selectable = false,
  selected = false,
  onSelect,
  size = 'md',
  label,
  animateEntry = false,
  className,
}: ChipStackProps) {
  if (selectable) {
    const spec = SIZE_PX[size]
    return (
      <div
        className={`flex flex-wrap items-end gap-2.5 ${className ?? ''}`}
        role="group"
        aria-label="Practice credit chip values"
      >
        {VALUES.map((chip) => {
          const isSelected = selected && chip === value
          return (
            <button
              key={chip}
              type="button"
              className={`rounded-full p-1 transition-all duration-150 ${
                isSelected
                  ? '-translate-y-1 scale-110 ring-2 ring-[#f5cf6b] ring-offset-2 ring-offset-[#0a1c17]'
                  : 'opacity-90 hover:-translate-y-0.5 hover:scale-105 hover:opacity-100'
              }`}
              onClick={() => onSelect?.(chip)}
              aria-pressed={isSelected}
              aria-label={`${chip} GC practice chip`}
            >
              <ClayChipDisk value={chip} diameter={spec.disk} fontSize={spec.font} />
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <Stack
      value={value}
      count={count}
      size={size}
      label={label}
      animateEntry={animateEntry}
      className={className}
    />
  )
}

export default ChipStack
