import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'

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

export interface EuropeanFeltProps {
  selectedNumbers?: readonly number[]
  highlightedNumbers?: readonly number[]
  placedChips?: Partial<Record<FeltBetKey | string, PlacedChip | number>>
  onSelect?: (bet: FeltBetKey) => void
  onNumberSelect?: (number: number) => void
  showRacetrack?: boolean
  racetrackEnabled?: boolean
  onRacetrackToggle?: (enabled: boolean) => void
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const NUMBERS = Array.from({ length: 36 }, (_, index) => index + 1)
const TRACK = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26]

function numberTone(number: number): string {
  if (number === 0) return '#16805f'
  return REDS.has(number) ? '#a92735' : '#1b242d'
}

function chipFor(placedChips: EuropeanFeltProps['placedChips'], key: FeltBetKey): PlacedChip | null {
  const raw = placedChips?.[key]
  if (typeof raw === 'number') return { label: String(raw), value: raw }
  return raw ?? null
}

function ChipBadge({ chip }: { chip: PlacedChip }) {
  return <span aria-label="placed chip" style={{ position: 'absolute', top: 4, left: '50%', transform: 'translateX(-50%)', minWidth: 23, height: 23, padding: '0 5px', display: 'grid', placeItems: 'center', borderRadius: '50%', color: '#21150b', fontSize: 10, fontWeight: 800, background: chip.color ?? 'linear-gradient(135deg,#ffdf73,#b67625)', boxShadow: '0 0 0 2px rgba(255,241,169,.8), 0 3px 8px rgba(0,0,0,.5)', pointerEvents: 'none' }}>{chip.label ?? chip.value ?? '•'}</span>
}

export function EuropeanFelt({ selectedNumbers = [], highlightedNumbers = [], placedChips, onSelect, onNumberSelect, showRacetrack = true, racetrackEnabled = false, onRacetrackToggle, className, style, children }: EuropeanFeltProps) {
  const [hovered, setHovered] = useState<number | null>(null)
  const active = useMemo(() => new Set([...selectedNumbers, ...highlightedNumbers]), [selectedNumbers, highlightedNumbers])
  const emitNumber = (number: number) => { onNumberSelect?.(number); onSelect?.(`number:${number}`) }
  const emitBet = (key: FeltBetKey) => onSelect?.(key)
  const buttonBase: CSSProperties = { position: 'relative', minHeight: 38, border: '1px solid rgba(243,203,109,.72)', borderRadius: 4, color: '#fff5d0', font: '700 13px/1 ui-sans-serif, system-ui, sans-serif', cursor: 'pointer', transition: 'transform 120ms ease, filter 120ms ease, box-shadow 120ms ease', overflow: 'hidden' }
  const outsideButton = (key: FeltBetKey, label: string, tone: string): ReactNode => {
    const chip = chipFor(placedChips, key)
    return <button type="button" key={key} onClick={() => emitBet(key)} style={{ ...buttonBase, background: tone }}>{label}{chip ? <ChipBadge chip={chip} /> : null}</button>
  }
  return <section className={className} style={{ width: '100%', maxWidth: 860, padding: 14, borderRadius: 14, color: '#f8e7b4', background: 'linear-gradient(145deg,#0b5b42 0%,#064732 56%,#073425 100%)', border: '1px solid rgba(240,194,92,.65)', boxShadow: 'inset 0 0 0 2px rgba(10,45,34,.9), 0 18px 40px rgba(0,0,0,.34)', ...style }}>
    {showRacetrack ? <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 12 }}>
      <button type="button" onClick={() => onRacetrackToggle?.(!racetrackEnabled)} style={{ ...buttonBase, minHeight: 30, padding: '0 10px', background: racetrackEnabled ? '#b77a29' : '#154b39' }}>{racetrackEnabled ? 'Racetrack on' : 'French racetrack'}</button>
      {racetrackEnabled ? <div role="group" aria-label="French racetrack numbers" style={{ display: 'grid', gridTemplateColumns: 'repeat(13,minmax(24px,1fr))', gap: 3, flex: 1 }}>{TRACK.map((number) => <button type="button" key={`track-${number}`} onClick={() => emitNumber(number)} style={{ ...buttonBase, minHeight: 29, background: numberTone(number), outline: active.has(number) ? '2px solid #ffe69b' : undefined }}>{number}</button>)}</div> : null}
    </div> : null}
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(44px, .7fr) repeat(12, minmax(25px, 1fr)) minmax(44px, .75fr)', gridTemplateRows: 'repeat(3, minmax(42px, auto))', gap: 3 }}>
      <button type="button" onClick={() => emitNumber(0)} style={{ ...buttonBase, gridRow: '1 / 4', background: numberTone(0), fontSize: 18, outline: active.has(0) ? '2px solid #ffe69b' : undefined }} onPointerEnter={() => setHovered(0)}>0{chipFor(placedChips, 'number:0') ? <ChipBadge chip={chipFor(placedChips, 'number:0') as PlacedChip} /> : null}</button>
      {NUMBERS.map((number) => {
        const key = `number:${number}` as FeltBetKey
        const chip = chipFor(placedChips, key)
        const selected = active.has(number) || hovered === number
        return <button type="button" key={number} onClick={() => emitNumber(number)} onPointerEnter={() => setHovered(number)} onPointerLeave={() => setHovered(null)} style={{ ...buttonBase, background: numberTone(number), filter: selected ? 'brightness(1.28)' : undefined, transform: selected ? 'translateY(-1px)' : undefined, boxShadow: active.has(number) ? '0 0 0 2px #ffe69b, 0 0 14px rgba(255,214,109,.46)' : undefined }}>{number}{chip ? <ChipBadge chip={chip} /> : null}</button>
      })}
      {(['column:first', 'column:second', 'column:third'] as const).map((key) => <button type="button" key={key} onClick={() => emitBet(key)} style={{ ...buttonBase, gridColumn: 14, gridRow: key.endsWith('first') ? 1 : key.endsWith('second') ? 2 : 3, background: '#174f3a' }}>2:1{chipFor(placedChips, key) ? <ChipBadge chip={chipFor(placedChips, key) as PlacedChip} /> : null}</button>)}
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 3, marginTop: 8 }}>{outsideButton('dozen:first', '1st 12', '#15533c')}{outsideButton('dozen:second', '2nd 12', '#15533c')}{outsideButton('dozen:third', '3rd 12', '#15533c')}</div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0,1fr))', gap: 3, marginTop: 3 }}>{outsideButton('low', '1–18', '#174f3a')}{outsideButton('even', 'EVEN', '#174f3a')}{outsideButton('red', 'RED', '#8f2732')}{outsideButton('black', 'BLACK', '#1b242d')}{outsideButton('odd', 'ODD', '#174f3a')}{outsideButton('high', '19–36', '#174f3a')}</div>
    {children}
  </section>
}
