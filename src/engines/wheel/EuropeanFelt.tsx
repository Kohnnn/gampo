import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { EUROPEAN_ROULETTE_NUMBERS } from './PixiRouletteWheel'

export type FeltBetKey =
  | `number:${number}`
  | 'low' | 'high' | 'even' | 'odd' | 'red' | 'black'
  | 'dozen:first' | 'dozen:second' | 'dozen:third'
  | 'column:first' | 'column:second' | 'column:third'

export interface PlacedChip {
  label?: string
  value?: number
  color?: string
}

export interface FrenchCallBetSpec {
  id: string
  label: string
  shortLabel: string
  numbers: readonly number[]
}

export const FRENCH_CALL_BETS: readonly FrenchCallBetSpec[] = [
  {
    id: 'call:voisins',
    label: 'Voisins du Zéro',
    shortLabel: 'Voisins',
    numbers: [22, 18, 29, 7, 28, 12, 35, 3, 26, 0, 32, 15, 19, 4, 21, 2, 25],
  },
  {
    id: 'call:tiers',
    label: 'Tiers du Cylindre',
    shortLabel: 'Tiers',
    numbers: [27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33],
  },
  {
    id: 'call:orphelins',
    label: 'Orphelins',
    shortLabel: 'Orphelins',
    numbers: [1, 20, 14, 31, 9, 17, 34, 6],
  },
  {
    id: 'call:zero',
    label: 'Zero Spiel',
    shortLabel: 'Zero Spiel',
    numbers: [12, 35, 3, 26, 0, 32, 15],
  },
]

export function getWheelNeighbors(centerNumber: number, radius = 2): number[] {
  const wheel = EUROPEAN_ROULETTE_NUMBERS
  const idx = wheel.indexOf(centerNumber as (typeof EUROPEAN_ROULETTE_NUMBERS)[number])
  if (idx === -1) return [centerNumber]
  const out: number[] = []
  for (let offset = -radius; offset <= radius; offset += 1) {
    const wrapped = (idx + offset + wheel.length) % wheel.length
    out.push(wheel[wrapped])
  }
  return out
}

export interface EuropeanFeltProps {
  selectedNumbers?: readonly number[]
  highlightedNumbers?: readonly number[]
  placedChips?: Partial<Record<FeltBetKey | string, PlacedChip | number>>
  onSelect?: (bet: FeltBetKey) => void
  onNumberSelect?: (number: number) => void
  onCallBetSelect?: (numbers: readonly number[], label: string) => void
  showRacetrack?: boolean
  racetrackEnabled?: boolean
  onRacetrackToggle?: (enabled: boolean) => void
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const BOARD_ROWS: readonly (readonly number[])[] = [
  [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36],
  [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35],
  [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34],
]

function numberTone(number: number): string {
  if (number === 0) return 'linear-gradient(180deg,#08a656,#06763d)'
  return REDS.has(number)
    ? 'linear-gradient(180deg,#c8233f,#93142a)'
    : 'linear-gradient(180deg,#24313d,#131b23)'
}

function chipFor(placedChips: EuropeanFeltProps['placedChips'], key: FeltBetKey): PlacedChip | null {
  const raw = placedChips?.[key]
  if (typeof raw === 'number') return { label: String(raw), value: raw }
  return raw ?? null
}

function ClayChipBadge({ chip }: { chip: PlacedChip }) {
  return (
    <span
      aria-label="placed chip"
      style={{
        position: 'absolute',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        minWidth: 24,
        height: 24,
        padding: '0 4px',
        display: 'grid',
        placeItems: 'center',
        borderRadius: '50%',
        color: '#1e1406',
        fontSize: 9.5,
        fontWeight: 900,
        background: chip.color ?? 'repeating-conic-gradient(from -10deg, #fff6cf 0deg 18deg, #e5b84b 18deg 60deg)',
        border: '1.5px solid #7d5816',
        boxShadow: '0 2px 0 #5b3e0d, 0 5px 10px rgba(0,0,0,0.6)',
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      <span
        style={{
          minWidth: 16,
          height: 16,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          background: '#fffaf0',
          padding: '0 2px',
        }}
      >
        {chip.label ?? chip.value ?? '•'}
      </span>
    </span>
  )
}

export function EuropeanFelt({
  selectedNumbers = [],
  highlightedNumbers = [],
  placedChips,
  onSelect,
  onNumberSelect,
  onCallBetSelect,
  showRacetrack = true,
  racetrackEnabled = false,
  onRacetrackToggle,
  className,
  style,
  children,
}: EuropeanFeltProps) {
  const [hovered, setHovered] = useState<number | null>(null)
  const [neighborsMode, setNeighborsMode] = useState(true)
  const [hoveredCall, setHoveredCall] = useState<readonly number[]>([])

  const hoverSet = useMemo(() => {
    const set = new Set<number>(hoveredCall)
    if (hovered !== null) {
      if (neighborsMode && racetrackEnabled) {
        getWheelNeighbors(hovered, 2).forEach((n) => set.add(n))
      } else {
        set.add(hovered)
      }
    }
    return set
  }, [hovered, hoveredCall, neighborsMode, racetrackEnabled])

  const active = useMemo(
    () => new Set([...selectedNumbers, ...highlightedNumbers]),
    [selectedNumbers, highlightedNumbers],
  )

  const emitNumber = (number: number) => {
    onNumberSelect?.(number)
    onSelect?.(`number:${number}`)
  }

  const emitWheelClick = (number: number) => {
    if (neighborsMode) {
      const group = getWheelNeighbors(number, 2)
      if (onCallBetSelect) {
        onCallBetSelect(group, `Neighbors ±2 (${number})`)
      } else {
        group.forEach((n) => emitNumber(n))
      }
      return
    }
    emitNumber(number)
  }

  const emitCallBet = (spec: FrenchCallBetSpec) => {
    if (onCallBetSelect) {
      onCallBetSelect(spec.numbers, spec.label)
    } else {
      spec.numbers.forEach((n) => emitNumber(n))
    }
  }

  const emitBet = (key: FeltBetKey) => onSelect?.(key)

  const buttonBase: CSSProperties = {
    position: 'relative',
    minHeight: 38,
    border: '1px solid rgba(232,194,104,.62)',
    borderRadius: 5,
    color: '#fff6d8',
    font: '800 13px/1 ui-sans-serif, system-ui, sans-serif',
    cursor: 'pointer',
    transition: 'transform 120ms ease, filter 120ms ease, box-shadow 120ms ease',
    overflow: 'visible',
  }

  const outsideButton = (key: FeltBetKey, label: string, tone: string): ReactNode => {
    const chip = chipFor(placedChips, key)
    return (
      <button type="button" key={key} onClick={() => emitBet(key)} style={{ ...buttonBase, background: tone }}>
        {label}
        {chip ? <ClayChipBadge chip={chip} /> : null}
      </button>
    )
  }

  return (
    <section
      className={className}
      style={{
        width: '100%',
        maxWidth: 880,
        padding: 14,
        borderRadius: 16,
        color: '#f8e7b4',
        background: 'radial-gradient(ellipse at 50% 20%, #0e5f44 0%, #073d2b 62%, #05261b 100%)',
        border: '1.5px solid rgba(230,190,98,.7)',
        boxShadow: 'inset 0 0 0 2px rgba(7,35,25,.9), 0 18px 40px rgba(0,0,0,.38)',
        ...style,
      }}
    >
      {showRacetrack ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              onClick={() => onRacetrackToggle?.(!racetrackEnabled)}
              style={{
                ...buttonBase,
                minHeight: 30,
                padding: '0 11px',
                fontSize: 11,
                background: racetrackEnabled ? '#b78227' : '#0f4734',
              }}
            >
              {racetrackEnabled ? 'French Racetrack: ON' : 'French Racetrack'}
            </button>
            {racetrackEnabled ? (
              <>
                <button
                  type="button"
                  onClick={() => setNeighborsMode((v) => !v)}
                  style={{
                    ...buttonBase,
                    minHeight: 30,
                    padding: '0 10px',
                    fontSize: 11,
                    background: neighborsMode ? '#145f46' : '#0c3326',
                    borderColor: neighborsMode ? '#f5cf6b' : 'rgba(232,194,104,.4)',
                  }}
                >
                  Neighbors ±2: {neighborsMode ? 'ON' : 'OFF'}
                </button>
                {FRENCH_CALL_BETS.map((spec) => (
                  <button
                    key={spec.id}
                    type="button"
                    onMouseEnter={() => setHoveredCall(spec.numbers)}
                    onMouseLeave={() => setHoveredCall([])}
                    onClick={() => emitCallBet(spec)}
                    style={{
                      ...buttonBase,
                      minHeight: 30,
                      padding: '0 10px',
                      fontSize: 11,
                      background: '#0d3f2e',
                    }}
                  >
                    {spec.label}
                  </button>
                ))}
              </>
            ) : null}
          </div>

          {racetrackEnabled ? (
            <div
              role="group"
              aria-label="French racetrack numbers"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(13, minmax(24px, 1fr))', gap: 3 }}
            >
              {EUROPEAN_ROULETTE_NUMBERS.map((number) => {
                const isLit = active.has(number) || hoverSet.has(number)
                return (
                  <button
                    type="button"
                    key={`track-${number}`}
                    onMouseEnter={() => setHovered(number)}
                    onMouseLeave={() => setHovered(null)}
                    onClick={() => emitWheelClick(number)}
                    style={{
                      ...buttonBase,
                      minHeight: 28,
                      fontSize: 11,
                      background: numberTone(number),
                      outline: isLit ? '2px solid #ffe69b' : undefined,
                      filter: isLit ? 'brightness(1.24)' : undefined,
                    }}
                  >
                    {number}
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(44px, .7fr) repeat(12, minmax(25px, 1fr)) minmax(44px, .75fr)',
          gridTemplateRows: 'repeat(3, minmax(42px, auto))',
          gap: 3,
        }}
      >
        <button
          type="button"
          onClick={() => emitNumber(0)}
          onPointerEnter={() => setHovered(0)}
          onPointerLeave={() => setHovered(null)}
          style={{
            ...buttonBase,
            gridRow: '1 / 4',
            background: numberTone(0),
            fontSize: 18,
            outline: active.has(0) || hoverSet.has(0) ? '2px solid #ffe69b' : undefined,
          }}
        >
          0
          {chipFor(placedChips, 'number:0') ? <ClayChipBadge chip={chipFor(placedChips, 'number:0') as PlacedChip} /> : null}
        </button>

        {BOARD_ROWS.flatMap((row, rowIdx) => [
          ...row.map((number) => {
            const key = `number:${number}` as FeltBetKey
            const chip = chipFor(placedChips, key)
            const selected = active.has(number) || hoverSet.has(number)
            return (
              <button
                type="button"
                key={number}
                onClick={() => emitNumber(number)}
                onPointerEnter={() => setHovered(number)}
                onPointerLeave={() => setHovered(null)}
                style={{
                  ...buttonBase,
                  background: numberTone(number),
                  filter: selected ? 'brightness(1.28)' : undefined,
                  transform: selected ? 'translateY(-1px)' : undefined,
                  boxShadow: selected ? '0 0 0 2px #ffe69b, 0 0 14px rgba(255,214,109,.48)' : undefined,
                }}
              >
                {number}
                {chip ? <ClayChipBadge chip={chip} /> : null}
              </button>
            )
          }),
          (() => {
            const key = (['column:third', 'column:second', 'column:first'] as const)[rowIdx]
            const chip = chipFor(placedChips, key)
            return (
              <button
                type="button"
                key={key}
                onClick={() => emitBet(key)}
                style={{ ...buttonBase, background: '#114835' }}
              >
                2:1
                {chip ? <ClayChipBadge chip={chip} /> : null}
              </button>
            )
          })(),
        ])}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 3, marginTop: 8 }}>
        {outsideButton('dozen:first', '1st 12', '#104c38')}
        {outsideButton('dozen:second', '2nd 12', '#104c38')}
        {outsideButton('dozen:third', '3rd 12', '#104c38')}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0,1fr))', gap: 3, marginTop: 3 }}>
        {outsideButton('low', '1–18', '#114835')}
        {outsideButton('even', 'EVEN', '#114835')}
        {outsideButton('red', 'RED', '#961f30')}
        {outsideButton('black', 'BLACK', '#19232c')}
        {outsideButton('odd', 'ODD', '#114835')}
        {outsideButton('high', '19–36', '#114835')}
      </div>
      {children}
    </section>
  )
}
