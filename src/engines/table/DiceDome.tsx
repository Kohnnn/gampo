import { useEffect, useState } from 'react'
import { motion, useAnimationControls } from 'framer-motion'
import { nextInt } from '../../core/rng'

export interface DiceDomeProps {
  values?: [number, number, number]
  onRoll?: (values: [number, number, number]) => void
  disabled?: boolean
  className?: string
}

const pipMap: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 22], [72, 22], [28, 50], [72, 50], [28, 78], [72, 78]],
}

function Die({ value }: { value: number }) {
  const safe = Math.min(6, Math.max(1, value))
  return (
    <span className="relative block h-12 w-12 rounded-lg border border-[#e3d2a3] bg-[#fffaf0] shadow-[inset_0_-3px_6px_rgba(116,80,32,0.2),0_4px_8px_rgba(0,0,0,0.3)]">
      {pipMap[safe].map(([left, top], index) => (
        <i
          key={index}
          className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#2b2230]"
          style={{ left: `${left}%`, top: `${top}%` }}
        />
      ))}
    </span>
  )
}

export function DiceDome({
  values = [1, 4, 6],
  onRoll,
  disabled = false,
  className,
}: DiceDomeProps) {
  const controls = useAnimationControls()
  const [dice, setDice] = useState<[number, number, number]>(values)

  useEffect(() => {
    setDice([values[0], values[1], values[2]])
  }, [values[0], values[1], values[2]])

  const roll = async () => {
    if (disabled) return
    const next: [number, number, number] = [
      nextInt('sicbo:dice:1', 6) + 1,
      nextInt('sicbo:dice:2', 6) + 1,
      nextInt('sicbo:dice:3', 6) + 1,
    ]
    await controls.start({
      rotateX: [0, 360, 720],
      rotateY: [0, -24, 14, 0],
      y: [0, -18, 0],
      transition: { type: 'spring', stiffness: 260, damping: 16, duration: 0.85 },
    })
    setDice(next)
    onRoll?.(next)
  }

  return (
    <div className={`relative flex flex-col items-center gap-3 ${className ?? ''}`}>
      <motion.div
        animate={controls}
        className="relative flex min-h-28 min-w-60 items-end justify-center gap-2 overflow-hidden rounded-[50%] border-2 border-[#d8b96a]/80 bg-[radial-gradient(ellipse_at_50%_20%,rgba(255,255,255,0.32),rgba(110,157,180,0.12)_40%,rgba(24,50,67,0.26)_100%)] px-8 pb-5 pt-8 shadow-[inset_0_0_30px_rgba(190,235,255,0.22),0_12px_30px_rgba(0,0,0,0.32)] backdrop-blur-sm"
        role="img"
        aria-label={`Dice ${dice.join(', ')}`}
      >
        <div
          className="pointer-events-none absolute inset-x-8 top-2 h-3 rounded-[50%] bg-white/20 blur-sm"
          aria-hidden="true"
        />
        {dice.map((value, index) => (
          <Die key={index} value={value} />
        ))}
      </motion.div>
      <button
        type="button"
        onClick={() => void roll()}
        disabled={disabled}
        className="rounded-full border border-[#d8b96a]/70 bg-[#2b182d] px-4 py-2 text-xs font-semibold tracking-[0.18em] text-[#f5d47f] uppercase transition hover:bg-[#4b2637] disabled:cursor-not-allowed disabled:opacity-50"
      >
        Shake dome
      </button>
    </div>
  )
}

export default DiceDome
