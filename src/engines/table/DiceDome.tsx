import { useCallback, useEffect, useRef, useState } from 'react'
import { motion, useAnimationControls } from 'framer-motion'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'

export interface DiceDomeProps {
  values?: [number, number, number]
  /** Increment to trigger an animated dome rattle + dice tumble from external Play controls. */
  rollKey?: number
  onRoll?: (values: [number, number, number]) => void
  disabled?: boolean
  turbo?: boolean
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

function Die3D({
  value,
  index,
  shaking,
  turbo,
}: {
  value: number
  index: number
  shaking: boolean
  turbo: boolean
}) {
  const safe = Math.min(6, Math.max(1, value))
  const isRedFace = safe === 1 || safe === 4

  return (
    <motion.span
      animate={
        shaking
          ? {
              y: turbo ? [0, -14, 0] : [0, -26, -6, -20, 0, -6, 0],
              x: turbo ? [0, (index - 1) * 4, 0] : [0, (index - 1) * 9, -(index - 1) * 6, (index - 1) * 4, 0],
              rotate: turbo ? [0, 180, 360] : [0, -34 + index * 24, 210, 345, 360],
              scale: [1, 1.08, 0.96, 1.04, 1],
            }
          : { y: 0, x: 0, rotate: 0, scale: 1 }
      }
      transition={{
        duration: turbo ? 0.18 : 0.68,
        delay: turbo ? 0 : index * 0.045,
        ease: [0.22, 1, 0.36, 1],
      }}
      className="relative block h-13 w-13 rounded-[11px] border border-[#e7d4a5] bg-[linear-gradient(155deg,#ffffff_0%,#fff8ea_55%,#ebe0c7_100%)] shadow-[inset_0_2px_2px_rgba(255,255,255,0.95),inset_0_-4px_7px_rgba(120,86,34,0.28),0_8px_16px_rgba(0,0,0,0.48)] sm:h-14 sm:w-14"
    >
      {/* Top glossy edge sheen */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-1.5 top-1 h-1.5 rounded-full bg-white/75"
      />
      {pipMap[safe].map(([left, top], pipIdx) => (
        <i
          key={pipIdx}
          className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)] ${
            safe === 1 ? 'h-3 w-3' : 'h-2.5 w-2.5'
          } ${isRedFace ? 'bg-[#dc2626]' : 'bg-[#182230]'}`}
          style={{ left: `${left}%`, top: `${top}%` }}
        />
      ))}
    </motion.span>
  )
}

export function DiceDome({
  values = [1, 4, 6],
  rollKey = 0,
  onRoll,
  disabled = false,
  turbo,
  className,
}: DiceDomeProps) {
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const isTurbo = turbo ?? storeTurbo
  const domeControls = useAnimationControls()
  const [dice, setDice] = useState<[number, number, number]>(values)
  const [shaking, setShaking] = useState(false)
  const prevRollKeyRef = useRef(rollKey)

  const animateShake = useCallback(
    async (finalValues: [number, number, number]) => {
      setShaking(true)
      playSound('tick')
      // Show rapid tumbling intermediate pips during shake
      const timer = !isTurbo
        ? window.setInterval(() => {
            setDice([
              nextInt('sicbo:tumble:1', 6) + 1,
              nextInt('sicbo:tumble:2', 6) + 1,
              nextInt('sicbo:tumble:3', 6) + 1,
            ])
          }, 85)
        : null

      await domeControls.start({
        x: isTurbo ? [0, -4, 4, 0] : [0, -7, 7, -6, 5, -3, 0],
        y: isTurbo ? [0, -5, 0] : [0, -8, 2, -6, 1, 0],
        rotate: isTurbo ? [0, -2, 2, 0] : [0, -3.5, 3.5, -2.5, 2, 0],
        transition: { duration: isTurbo ? 0.16 : 0.62, ease: 'easeInOut' },
      })

      if (timer !== null) window.clearInterval(timer)
      setDice([finalValues[0], finalValues[1], finalValues[2]])
      setShaking(false)
    },
    [domeControls, isTurbo],
  )

  useEffect(() => {
    if (rollKey !== prevRollKeyRef.current) {
      prevRollKeyRef.current = rollKey
      void animateShake([values[0], values[1], values[2]])
    } else {
      setDice([values[0], values[1], values[2]])
    }
  }, [animateShake, rollKey, values[0], values[1], values[2]])

  const roll = async () => {
    if (disabled || shaking) return
    const next: [number, number, number] = [
      nextInt('sicbo:dice:1', 6) + 1,
      nextInt('sicbo:dice:2', 6) + 1,
      nextInt('sicbo:dice:3', 6) + 1,
    ]
    await animateShake(next)
    onRoll?.(next)
  }

  return (
    <div className={`relative flex flex-col items-center gap-3 ${className ?? ''}`}>
      <motion.div
        animate={domeControls}
        className="relative flex flex-col items-center"
      >
        {/* Glass casino dice shaker dome */}
        <div
          className="relative flex min-h-32 min-w-64 items-end justify-center gap-3 overflow-hidden rounded-t-[130px] rounded-b-[28px] border-2 border-[#ffce00]/75 bg-[radial-gradient(ellipse_at_50%_18%,rgba(255,255,255,0.34),rgba(148,210,235,0.12)_38%,rgba(12,24,36,0.68)_100%)] px-8 pb-5 pt-10 shadow-[inset_0_0_34px_rgba(200,240,255,0.22),0_16px_38px_rgba(0,0,0,0.48)] backdrop-blur-sm"
          role="img"
          aria-label={`Dice ${dice.join(', ')}`}
        >
          {/* Curved glass specular reflection */}
          <div
            className="pointer-events-none absolute left-7 top-3 h-10 w-24 -rotate-12 rounded-[50%] bg-white/22 blur-[2px]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-x-4 bottom-0 h-5 bg-[linear-gradient(180deg,transparent,rgba(255,206,0,0.18))]"
            aria-hidden="true"
          />
          {dice.map((value, index) => (
            <Die3D key={index} value={value} index={index} shaking={shaking} turbo={isTurbo} />
          ))}
        </div>

        {/* Brushed brass metallic pedestal base */}
        <div
          aria-hidden="true"
          className="-mt-1.5 h-3.5 w-60 rounded-b-xl border border-[#ffce00]/65 bg-[linear-gradient(90deg,#78350f_0%,#f59e0b_25%,#fef08a_50%,#d97706_75%,#78350f_100%)] shadow-[0_8px_20px_rgba(0,0,0,0.55)]"
        />
      </motion.div>

      <button
        type="button"
        onClick={() => void roll()}
        disabled={disabled || shaking}
        className="rounded-full border border-[var(--accent-gold)]/65 bg-[var(--bg-panel)] px-4 py-1.5 text-[11px] font-black tracking-[0.18em] text-[var(--accent-gold)] uppercase shadow-md transition hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {shaking ? 'Shaking…' : 'Shake Dome'}
      </button>
    </div>
  )
}

export default DiceDome
