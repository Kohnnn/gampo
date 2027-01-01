import React, { useMemo } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Flame, ShieldCheck, Trophy } from 'lucide-react'

export interface Lane {
  label?: string
  multiplier?: number
  progress?: number
  status?: 'active' | 'safe' | 'hazard' | 'locked'
  color?: number
}

export interface LaneBoardProps {
  lanes?: readonly Lane[]
  activeLane?: number
  /** Visual presentation: 'highway' for Chicken Cross dark-asphalt traffic road, 'crystal' for Snakes path. */
  variant?: 'highway' | 'crystal'
  /** Active round state (enables next-lane interaction in highway mode). */
  active?: boolean
  /** Index of the lane currently occupied by the character (-1 = starting curb). */
  characterLane?: number
  /** Index of the lane where a hazard struck, if any. */
  bustLane?: number | null
  /** Whether fast turbo transitions are enabled. */
  turbo?: boolean
  className?: string
  style?: React.CSSProperties
  onLaneClick?: (index: number, lane: Lane) => void
  cashOutLabel?: string
  onCashOut?: () => void
}

const CAR_SPECS = [
  { body: '#ef4444', trim: '#fca5a5', glow: 'rgba(254,240,138,0.65)', duration: 3.1, delay: 0.2, reverse: false },
  { body: '#3b82f6', trim: '#93c5fd', glow: 'rgba(186,230,253,0.65)', duration: 2.5, delay: 1.1, reverse: true },
  { body: '#f59e0b', trim: '#fde68a', glow: 'rgba(254,249,195,0.68)', duration: 2.8, delay: 0.6, reverse: false },
  { body: '#a855f7', trim: '#d8b4fe', glow: 'rgba(233,213,255,0.62)', duration: 2.2, delay: 1.6, reverse: true },
  { body: '#10b981', trim: '#6ee7b7', glow: 'rgba(209,250,229,0.62)', duration: 2.6, delay: 0.4, reverse: false },
  { body: '#f97316', trim: '#fdba74', glow: 'rgba(254,215,170,0.66)', duration: 2.0, delay: 0.9, reverse: true },
  { body: '#ec4899', trim: '#f9a8d4', glow: 'rgba(251,207,232,0.64)', duration: 2.4, delay: 1.4, reverse: false },
] as const

function TopDownCarSvg({
  body,
  trim,
  glow,
  reverse,
}: {
  body: string
  trim: string
  glow: string
  reverse: boolean
}) {
  return (
    <svg
      viewBox="0 0 46 84"
      className="h-14 w-8 drop-shadow-[0_6px_12px_rgba(0,0,0,0.65)] sm:h-16 sm:w-9"
      style={{ transform: reverse ? 'rotate(180deg)' : undefined }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`beam-${body.replace('#', '')}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={glow} stopOpacity="0.85" />
          <stop offset="100%" stopColor={glow} stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Neon headlight cones */}
      <polygon points="8,14 2,0 18,0 15,14" fill={`url(#beam-${body.replace('#', '')})`} />
      <polygon points="31,14 28,0 44,0 38,14" fill={`url(#beam-${body.replace('#', '')})`} />
      {/* Chassis */}
      <rect x="7" y="13" width="32" height="58" rx="9" fill={body} stroke={trim} strokeWidth="1.4" />
      {/* Windshield & rear glass */}
      <rect x="11" y="22" width="24" height="12" rx="4" fill="#0f172a" fillOpacity="0.92" />
      <rect x="12" y="48" width="22" height="9" rx="3" fill="#0f172a" fillOpacity="0.85" />
      {/* Roof highlight */}
      <rect x="13" y="35" width="20" height="12" rx="3" fill={trim} fillOpacity="0.32" />
      {/* Headlights */}
      <rect x="10" y="13" width="6" height="3" rx="1.5" fill="#fef08a" />
      <rect x="30" y="13" width="6" height="3" rx="1.5" fill="#fef08a" />
      {/* Taillights */}
      <rect x="10" y="68" width="7" height="3" rx="1.2" fill="#fb7185" />
      <rect x="29" y="68" width="7" height="3" rx="1.2" fill="#fb7185" />
    </svg>
  )
}

function ChickenHopperSvg({ busted }: { busted?: boolean }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={`h-11 w-11 drop-shadow-[0_6px_12px_rgba(0,0,0,0.65)] sm:h-12 sm:w-12 ${
        busted ? 'rotate-[24deg] saturate-50' : ''
      }`}
      aria-hidden="true"
    >
      {/* Comb */}
      <path d="M24 14 C24 8 30 8 31 12 C33 7 39 8 39 14 Z" fill="#ef4444" />
      {/* Plump white-ivory body */}
      <ellipse cx="32" cy="36" rx="18" ry="16" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.8" />
      {/* Wing */}
      <path d="M18 35 C22 29 31 32 29 42 C24 44 17 41 18 35 Z" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.2" />
      {/* Golden beak */}
      <polygon points="46,27 57,31 46,35" fill="#f59e0b" stroke="#b45309" strokeWidth="1" />
      {/* Wattle */}
      <circle cx="46" cy="36" r="3" fill="#ef4444" />
      {/* Eye */}
      {busted ? (
        <g stroke="#0f172a" strokeWidth="2.4" strokeLinecap="round">
          <line x1="36" y1="24" x2="42" y2="30" />
          <line x1="42" y1="24" x2="36" y2="30" />
        </g>
      ) : (
        <>
          <circle cx="40" cy="27" r="3.4" fill="#0f172a" />
          <circle cx="41.2" cy="25.8" r="1.2" fill="#ffffff" />
        </>
      )}
      {/* Feet */}
      <path d="M26 51 L24 58 M26 55 L29 58 M38 51 L38 58 M38 55 L42 58" stroke="#f59e0b" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  )
}

function FeatherBurst() {
  const pieces = [
    { x: -34, y: -26, r: -40, color: '#ffffff' },
    { x: 32, y: -30, r: 52, color: '#fef08a' },
    { x: -28, y: 24, r: -65, color: '#fda4af' },
    { x: 36, y: 20, r: 35, color: '#ffffff' },
    { x: 0, y: -38, r: 15, color: '#fb7185' },
    { x: -40, y: 0, r: -25, color: '#fde68a' },
  ]
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
      {pieces.map((p, idx) => (
        <motion.span
          key={idx}
          initial={{ x: 0, y: 0, scale: 0.4, opacity: 1, rotate: 0 }}
          animate={{ x: p.x, y: p.y, scale: [0.6, 1.15, 0.85], opacity: [1, 0.95, 0], rotate: p.r }}
          transition={{ duration: 0.75, ease: 'easeOut' }}
          className="absolute h-3 w-1.5 rounded-full"
          style={{ backgroundColor: p.color, boxShadow: `0 0 8px ${p.color}` }}
        />
      ))}
    </div>
  )
}

function DustPuff() {
  return (
    <motion.div
      initial={{ opacity: 0.85, scale: 0.45 }}
      animate={{ opacity: 0, scale: 1.65 }}
      transition={{ duration: 0.42, ease: 'easeOut' }}
      className="pointer-events-none absolute bottom-5 h-7 w-12 rounded-full bg-white/30 blur-sm"
    />
  )
}

export function LaneBoard({
  lanes = [
    { label: 'Lane 1', progress: 0.2 },
    { label: 'Lane 2', progress: 0.4 },
    { label: 'Lane 3', progress: 0.7 },
  ],
  activeLane = 0,
  variant = 'crystal',
  active = false,
  characterLane = -1,
  bustLane = null,
  turbo = false,
  className,
  style,
  onLaneClick,
  cashOutLabel = 'Cash Out',
  onCashOut,
}: LaneBoardProps) {
  const safeLanes = useMemo(() => (lanes.length > 0 ? lanes : []), [lanes])

  if (variant === 'highway') {
    return (
      <div
        className={`relative overflow-hidden rounded-2xl border border-[#2f4553] bg-[#0b141c] shadow-[0_20px_50px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)] ${className ?? ''}`}
        style={style}
        aria-label="Multi-lane dark asphalt highway"
      >
        {/* Top & bottom highway curbs */}
        <div
          aria-hidden="true"
          className="h-2.5 w-full bg-[repeating-linear-gradient(90deg,#f59e0b_0_18px,#1e293b_18px_36px)] opacity-85"
        />

        <div className="relative grid grid-cols-7 bg-[linear-gradient(180deg,#121c26_0%,#0d151e_50%,#121c26_100%)]">
          {/* Subtle asphalt grain sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(56,189,248,0.05),transparent_70%)]"
          />

          {safeLanes.map((lane, idx) => {
            const isCleared = idx <= characterLane && bustLane !== idx
            const isHeroHere = idx === characterLane && bustLane !== idx
            const isBust = bustLane === idx
            const isNextUp = active && idx === characterLane + 1 && bustLane === null
            const isCoop = idx === safeLanes.length - 1
            const car = CAR_SPECS[idx % CAR_SPECS.length]
            const multText =
              lane.multiplier !== undefined ? `${lane.multiplier.toFixed(2)}×` : lane.label ?? `L${idx + 1}`

            return (
              <button
                key={idx}
                type="button"
                disabled={!isNextUp}
                onClick={() => isNextUp && onLaneClick?.(idx, lane)}
                aria-label={`${isCoop ? 'Coop' : `Lane ${idx + 1}`} ${multText}`}
                className={`group relative flex min-h-[250px] flex-col items-center justify-between overflow-hidden px-1 py-3.5 transition-colors sm:min-h-[280px] ${
                  idx > 0 ? 'border-l-2 border-dashed border-white/20' : ''
                } ${
                  isBust
                    ? 'bg-[radial-gradient(circle_at_50%_52%,rgba(237,65,99,0.34),rgba(20,9,16,0.92)_75%)]'
                    : isCleared
                      ? 'bg-[radial-gradient(circle_at_50%_52%,rgba(0,231,1,0.14),rgba(11,22,30,0.85)_78%)]'
                      : isNextUp
                        ? 'cursor-pointer bg-[radial-gradient(circle_at_50%_52%,rgba(255,206,0,0.12),rgba(16,28,39,0.9)_75%)] hover:bg-[radial-gradient(circle_at_50%_52%,rgba(255,206,0,0.22),rgba(22,38,52,0.92)_75%)]'
                        : 'bg-transparent'
                }`}
              >
                {/* Animated gliding neon-headlight traffic car on uncleared lanes */}
                {!isCleared && !isBust && (
                  <motion.div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 opacity-80"
                    initial={{ y: car.reverse ? -90 : 300 }}
                    animate={{ y: car.reverse ? 300 : -90 }}
                    transition={{
                      duration: car.duration,
                      delay: car.delay,
                      repeat: Infinity,
                      ease: 'linear',
                    }}
                  >
                    <TopDownCarSvg
                      body={car.body}
                      trim={car.trim}
                      glow={car.glow}
                      reverse={car.reverse}
                    />
                  </motion.div>
                )}

                {/* Tire screech skid marks on bust lane */}
                {isBust && (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-4 left-1/2 flex -translate-x-1/2 gap-3 opacity-60"
                    >
                      <span className="h-full w-1.5 rounded-full bg-black/80 shadow-[0_0_6px_rgba(237,65,99,0.6)]" />
                      <span className="h-full w-1.5 rounded-full bg-black/80 shadow-[0_0_6px_rgba(237,65,99,0.6)]" />
                    </div>
                    <FeatherBurst />
                  </>
                )}

                {/* Top lane badge / Golden trophy barrier on cleared lanes */}
                <div className="relative z-20 flex h-8 items-center justify-center">
                  {isCleared ? (
                    <motion.div
                      initial={{ scale: 0.5, y: -8 }}
                      animate={{ scale: 1, y: 0 }}
                      className="flex items-center gap-1 rounded-full border border-[#ffce00]/75 bg-[linear-gradient(180deg,rgba(255,206,0,0.28),rgba(180,83,9,0.35))] px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#ffce00] shadow-[0_0_14px_rgba(255,206,0,0.4)]"
                    >
                      <Trophy className="h-3 w-3" />
                      <span className="hidden sm:inline">Safe</span>
                    </motion.div>
                  ) : isCoop ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#ffce00]/50 bg-[#ffce00]/15 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#ffce00]">
                      <Trophy className="h-2.5 w-2.5" /> Coop
                    </span>
                  ) : (
                    <span className="rounded-md bg-black/45 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-slate-400">
                      L{idx + 1}
                    </span>
                  )}
                </div>

                {/* Center: Brushed-steel circular manhole multiplier shield OR hopping chicken */}
                <div className="relative z-20 flex h-24 w-full flex-col items-center justify-center">
                  {/* Brushed-steel manhole shield */}
                  <div
                    className={`relative flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 transition-all sm:h-16 sm:w-16 ${
                      isBust
                        ? 'border-[#ed4163] bg-[radial-gradient(circle_at_35%_30%,#4c1122,#1f070e_75%)] shadow-[0_0_24px_rgba(237,65,99,0.6)]'
                        : isCleared
                          ? 'border-[#00e701] bg-[radial-gradient(circle_at_35%_30%,#14452f,#082018_78%)] shadow-[0_0_20px_rgba(0,231,1,0.42)]'
                          : isNextUp
                            ? 'border-[#ffce00] bg-[radial-gradient(circle_at_30%_25%,#64748b,#334155_58%,#1e293b_100%)] shadow-[0_0_22px_rgba(255,206,0,0.48),inset_0_2px_4px_rgba(255,255,255,0.35)] group-hover:scale-105'
                            : 'border-[#475569] bg-[radial-gradient(circle_at_30%_25%,#475569,#273545_60%,#16202b_100%)] shadow-[inset_0_2px_3px_rgba(255,255,255,0.2),0_6px_14px_rgba(0,0,0,0.55)]'
                    }`}
                  >
                    {/* Manhole steel rivet ring */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-[3px] rounded-full border border-dashed border-white/20"
                    />
                    {isBust ? (
                      <Flame className="h-6 w-6 text-[#ff5c7c]" />
                    ) : isCleared && !isHeroHere ? (
                      <Check className="h-6 w-6 text-[#00e701]" strokeWidth={3} />
                    ) : (
                      <span
                        className={`text-[11px] font-black tabular-nums sm:text-xs ${
                          isNextUp ? 'text-[#fef08a]' : isCleared ? 'text-[#00e701]' : 'text-slate-100'
                        }`}
                      >
                        {multText}
                      </span>
                    )}
                  </div>

                  {/* Animated hopping character with parabolic jump arc + dust puff */}
                  <AnimatePresence>
                    {(isHeroHere || isBust) && (
                      <motion.div
                        key={`hopper-${idx}-${isBust ? 'bust' : 'safe'}`}
                        initial={
                          turbo
                            ? { opacity: 0, scale: 0.85 }
                            : { x: -38, y: -32, scale: 0.78, rotate: -10 }
                        }
                        animate={
                          isBust
                            ? { x: [0, -6, 6, -4, 0], y: [0, -14, 4], scale: [1, 1.12, 0.94] }
                            : { x: 0, y: [-28, 0, -4, 0], scale: [0.95, 1.06, 1], rotate: 0 }
                        }
                        transition={{ duration: turbo ? 0.14 : 0.42, ease: 'easeOut' }}
                        className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center"
                      >
                        {!isBust && <DustPuff />}
                        <ChickenHopperSvg busted={isBust} />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Bottom multiplier tag */}
                <span
                  className={`relative z-20 rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums sm:text-[11px] ${
                    isBust
                      ? 'bg-[#ed4163]/25 text-[#ff8fa3]'
                      : isCleared
                        ? 'bg-[#00e701]/20 text-[#00e701]'
                        : isNextUp
                          ? 'bg-[#ffce00] text-[#171204] shadow-[0_0_12px_rgba(255,206,0,0.45)]'
                          : 'bg-black/50 text-slate-300'
                  }`}
                >
                  {multText}
                </span>
              </button>
            )
          })}
        </div>

        {/* Bottom curb + optional Cash Out bar */}
        <div
          aria-hidden="true"
          className="h-2.5 w-full bg-[repeating-linear-gradient(90deg,#f59e0b_0_18px,#1e293b_18px_36px)] opacity-85"
        />
        {onCashOut && cashOutLabel && (
          <div className="border-t border-white/10 bg-[#0f212e] p-2.5">
            <button
              type="button"
              onClick={onCashOut}
              className="stake-cta-primary w-full rounded-xl py-2.5 text-xs font-black uppercase tracking-wider"
            >
              {cashOutLabel}
            </button>
          </div>
        )}
      </div>
    )
  }

  // Backwards-compatible Crystal Path variant (used by SnakesGame)
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[linear-gradient(180deg,#0f1d28_0%,#09131b_100%)] p-3.5 shadow-xl ${className ?? ''}`}
      style={style}
      aria-label="Crystal lane progression board"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {safeLanes.map((lane, index) => {
          const isCurrent = index === activeLane
          const isSafe = lane.status === 'safe'
          const isHazard = lane.status === 'hazard'
          const progressPct = Math.round(Math.min(1, Math.max(0, lane.progress ?? 0)) * 100)

          return (
            <button
              key={index}
              type="button"
              onClick={() => onLaneClick?.(index, lane)}
              className={`group relative flex flex-col gap-1.5 rounded-xl border px-3 py-2 text-left transition ${
                isCurrent
                  ? 'border-[#ffce00] bg-[#ffce00]/12 shadow-[0_0_18px_rgba(255,206,0,0.22)]'
                  : isHazard
                    ? 'border-[#ed4163]/55 bg-[#ed4163]/10'
                    : isSafe
                      ? 'border-[#00e701]/45 bg-[#00e701]/10'
                      : 'border-white/10 bg-[#0b151e]/80 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-extrabold text-white">
                  {isHazard ? (
                    <Flame className="h-3.5 w-3.5 text-[#ff5c7c]" />
                  ) : isSafe || isCurrent ? (
                    <ShieldCheck className={`h-3.5 w-3.5 ${isCurrent ? 'text-[#ffce00]' : 'text-[#00e701]'}`} />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-slate-500" />
                  )}
                  {lane.label ?? `Lane ${index + 1}`}
                </span>
                <span
                  className={`text-[10px] font-black uppercase ${
                    isCurrent
                      ? 'text-[#ffce00]'
                      : isHazard
                        ? 'text-[#ff8fa3]'
                        : isSafe
                          ? 'text-[#00e701]'
                          : 'text-slate-500'
                  }`}
                >
                  {isCurrent ? 'HERE' : isHazard ? 'VIPER' : isSafe ? 'CLEARED' : 'LOCKED'}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/50">
                <motion.div
                  className="h-full rounded-full"
                  initial={false}
                  animate={{ width: `${progressPct}%` }}
                  style={{
                    backgroundColor: isHazard ? '#ed4163' : isCurrent ? '#ffce00' : '#00e701',
                  }}
                />
              </div>
            </button>
          )
        })}
      </div>

      {onCashOut && cashOutLabel && (
        <button
          type="button"
          onClick={onCashOut}
          className="stake-cta-primary mt-3 w-full rounded-xl py-2.5 text-xs font-black uppercase tracking-wider"
        >
          {cashOutLabel}
        </button>
      )}
    </div>
  )
}
