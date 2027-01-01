import { useEffect, useMemo, useRef, useState } from 'react'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'

export interface CaseReelItem {
  id: string
  label: string
  rarity?: string
  color?: number
  image?: string
  valueGc?: number
}

export interface PixiCaseReelProps {
  items?: CaseReelItem[]
  spinning?: boolean
  selectedIndex?: number
  durationMs?: number
  compact?: boolean
  height?: number
  accentHex?: string
  seatLabel?: string
  className?: string
  onDrop?: (item: CaseReelItem) => void
}

const defaults: CaseReelItem[] = [
  { id: 'common', label: 'MP7 | Mil-Spec Finish', rarity: 'rare', color: 0x4b69ff, valueGc: 1.4 },
  { id: 'epic', label: 'M4A1-S | Restricted Finish', rarity: 'epic', color: 0x8847ff, valueGc: 3.4 },
  { id: 'legendary', label: 'AK-47 | Classified Finish', rarity: 'legendary', color: 0xd32ce6, valueGc: 11 },
  { id: 'mythic', label: 'AWP | Covert Finish', rarity: 'mythic', color: 0xeb4b4b, valueGc: 32 },
]

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

function toHex(color?: number, fallback = '#4b69ff'): string {
  if (typeof color !== 'number' || !Number.isFinite(color)) return fallback
  return `#${Math.max(0, Math.min(0xffffff, Math.floor(color))).toString(16).padStart(6, '0')}`
}

function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false
  const h = window.location.hostname
  return h === '127.0.0.1' || h === 'localhost'
}

export function resolveCaseImageUrl(src?: string): string | null {
  if (!src) return null
  if (src.startsWith('/') || src.startsWith('data:') || src.startsWith('blob:')) return src
  if (!/^https?:\/\//i.test(src)) return null
  return isLocalhost() ? src : `/api/cases/img?u=${encodeURIComponent(src)}`
}

function splitWeaponLabel(label: string): { weapon: string; finish: string } {
  const idx = label.indexOf('|')
  if (idx === -1) return { weapon: '', finish: label }
  return {
    weapon: label.slice(0, idx).trim(),
    finish: label.slice(idx + 1).trim(),
  }
}

function WeaponSilhouette({ color, compact }: { color: string; compact: boolean }) {
  return (
    <svg
      viewBox="0 0 120 56"
      fill="none"
      aria-hidden="true"
      className={compact ? 'h-9 w-20' : 'h-14 w-28'}
      style={{ filter: `drop-shadow(0 0 10px ${color}66)` }}
    >
      <path
        d="M10 31 L22 25 L54 25 L62 18 L92 18 L96 22 L112 22 L112 26 L95 26 L91 30 L74 30 L71 42 L61 42 L63 31 L48 31 L44 39 L37 39 L39 31 L26 31 L16 40 L8 37 Z"
        fill={color}
        fillOpacity="0.22"
        stroke={color}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <rect x="64" y="13" width="16" height="4" rx="1.5" fill={color} fillOpacity="0.55" />
    </svg>
  )
}

function ReelTileImage({
  src,
  alt,
  tintHex,
  compact,
  isWinner,
}: {
  src?: string
  alt: string
  tintHex: string
  compact: boolean
  isWinner: boolean
}) {
  const primaryUrl = resolveCaseImageUrl(src)
  const [stage, setStage] = useState<'primary' | 'direct' | 'fallback'>(primaryUrl ? 'primary' : 'fallback')

  useEffect(() => {
    setStage(primaryUrl ? 'primary' : 'fallback')
  }, [primaryUrl])

  const activeSrc =
    stage === 'primary'
      ? primaryUrl
      : stage === 'direct' && src && /^https?:\/\//i.test(src)
        ? src
        : null

  if (!activeSrc || stage === 'fallback') {
    return <WeaponSilhouette color={tintHex} compact={compact} />
  }

  return (
    <img
      src={activeSrc}
      alt={alt}
      loading="eager"
      decoding="async"
      draggable={false}
      onError={() => {
        if (stage === 'primary' && src && primaryUrl !== src && /^https?:\/\//i.test(src)) {
          setStage('direct')
        } else {
          setStage('fallback')
        }
      }}
      className={`pointer-events-none select-none object-contain transition-transform duration-300 ${
        compact ? 'h-[48px] w-[88px]' : 'h-[78px] w-[124px]'
      } ${isWinner ? 'scale-110' : ''}`}
      style={{
        filter: isWinner
          ? `drop-shadow(0 0 14px ${tintHex}cc) drop-shadow(0 4px 10px rgba(0,0,0,0.65))`
          : `drop-shadow(0 4px 8px rgba(0,0,0,0.55))`,
      }}
    />
  )
}

export function PixiCaseReel({
  items = defaults,
  spinning = false,
  selectedIndex,
  durationMs = 2400,
  compact = false,
  height,
  accentHex,
  seatLabel,
  className,
  onDrop,
}: PixiCaseReelProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const onDropRef = useRef(onDrop)
  onDropRef.current = onDrop

  const resolvedHeight = height ?? (compact ? 128 : 216)
  const tileW = compact ? 112 : 148
  const tileH = compact ? 84 : 138
  const gap = compact ? 6 : 8
  const stride = tileW + gap

  const source = items.length ? items : defaults

  const selected = useMemo(() => {
    const idx = Number.isFinite(selectedIndex)
      ? Math.floor(selectedIndex as number)
      : nextInt('case-reel:drop', source.length)
    return clamp(idx, 0, source.length - 1)
  }, [selectedIndex, source.length])

  // Build deterministic horizontal strip landing directly on `selected` at `winnerIdx`.
  const { strip, winnerIdx, landingJitter } = useMemo(() => {
    const totalScrollTiles = Math.max(24, Math.min(38, source.length * 2 + 16))
    const built: CaseReelItem[] = Array.from({ length: totalScrollTiles + 12 }, (_, idx) => {
      if (idx === totalScrollTiles) return source[selected]
      return source[(idx * 7 + selected + 3) % source.length]
    })
    const jitterRatio = ((selected * 37 + source.length * 13) % 11 - 5) / 34 // subtle ±14% inside winner tile
    return {
      strip: built,
      winnerIdx: totalScrollTiles,
      landingJitter: Math.round(jitterRatio * tileW),
    }
  }, [source, selected, tileW])

  const [settled, setSettled] = useState(!spinning)
  const [viewportWidth, setViewportWidth] = useState(640)

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return undefined
    const measure = () => {
      const w = el.clientWidth
      if (w > 0) setViewportWidth(w)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const track = trackRef.current
    if (!track) return undefined

    const centerX = viewportWidth / 2
    const targetOffset = winnerIdx * stride + tileW / 2 - centerX
    const finalOffset = targetOffset + (spinning ? landingJitter : 0)

    if (!spinning) {
      setSettled(true)
      track.style.transform = `translate3d(${-targetOffset}px, 0, 0)`
      return undefined
    }

    setSettled(false)
    const startOffset = Math.max(0, 2 * stride + tileW / 2 - centerX)
    const travel = finalOffset - startOffset
    const safeDuration = Math.max(320, durationMs)
    const startTs = performance.now()
    let lastCrossedTile = Math.floor((startOffset + centerX) / stride)
    let lastTickTs = 0
    let rafId = 0
    let completed = false

    track.style.transform = `translate3d(${-startOffset}px, 0, 0)`

    const step = (now: number) => {
      const elapsed = now - startTs
      const t = clamp(elapsed / safeDuration, 0, 1)
      // Smooth cubic-quintic deceleration curve like CS2/Rainbet reels
      const ease = 1 - Math.pow(1 - t, 3.8)
      const currentOffset = startOffset + travel * ease

      track.style.transform = `translate3d(${-currentOffset}px, 0, 0)`

      const currentTile = Math.floor((currentOffset + centerX) / stride)
      if (currentTile !== lastCrossedTile) {
        lastCrossedTile = currentTile
        if (now - lastTickTs >= 42) {
          lastTickTs = now
          playSound('tick')
        }
      }

      if (t < 1) {
        rafId = window.requestAnimationFrame(step)
      } else if (!completed) {
        completed = true
        // Gently center the winner tile cleanly after settling
        track.style.transition = 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)'
        track.style.transform = `translate3d(${-targetOffset}px, 0, 0)`
        setSettled(true)
        onDropRef.current?.(source[selected])
      }
    }

    track.style.transition = 'none'
    rafId = window.requestAnimationFrame(step)

    return () => {
      window.cancelAnimationFrame(rafId)
      track.style.transition = 'none'
    }
  }, [spinning, winnerIdx, stride, tileW, viewportWidth, durationMs, landingJitter, source, selected])

  const winnerItem = source[selected]
  const winnerHex = accentHex ?? toHex(winnerItem?.color, '#00e701')
  const needleHex = settled ? winnerHex : '#ffce00'

  return (
    <div
      className={className}
      style={{
        minHeight: resolvedHeight,
        height: resolvedHeight,
        width: '100%',
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 14,
      }}
      aria-label={seatLabel ? `${seatLabel} case opening reel` : 'Case opening reel'}
    >
      <div className="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[14px] border border-[#2f4553]/85 bg-[radial-gradient(ellipse_at_top,rgba(33,55,67,0.55),transparent_68%),#0d1c27]">
        {/* Subtle top accent rail */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px] transition-colors duration-300"
          style={{
            background: `linear-gradient(90deg, transparent, ${needleHex}, transparent)`,
            opacity: settled ? 0.85 : 0.45,
          }}
        />

        {/* Reel Viewport */}
        <div
          ref={viewportRef}
          className="relative flex flex-1 items-center overflow-hidden"
        >
          {/* Left & right vignette shadows */}
          <div
            className="pointer-events-none absolute inset-y-0 left-0 z-20 w-16 sm:w-24"
            style={{ background: 'linear-gradient(90deg, #0d1c27 12%, transparent)' }}
          />
          <div
            className="pointer-events-none absolute inset-y-0 right-0 z-20 w-16 sm:w-24"
            style={{ background: 'linear-gradient(270deg, #0d1c27 12%, transparent)' }}
          />

          {/* Center vertical laser indicator needle + top/bottom triangles */}
          <div className="pointer-events-none absolute inset-y-1.5 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center justify-between">
            <div
              className="h-0 w-0 border-x-[7px] border-t-[9px] border-x-transparent transition-colors duration-200"
              style={{
                borderTopColor: needleHex,
                filter: `drop-shadow(0 0 8px ${needleHex})`,
              }}
            />
            <div
              className="w-[2px] flex-1 transition-colors duration-200"
              style={{
                background: `linear-gradient(180deg, ${needleHex}, ${needleHex}cc 50%, ${needleHex})`,
                boxShadow: `0 0 12px ${needleHex}, 0 0 4px #ffffff`,
              }}
            />
            <div
              className="h-0 w-0 border-x-[7px] border-b-[9px] border-x-transparent transition-colors duration-200"
              style={{
                borderBottomColor: needleHex,
                filter: `drop-shadow(0 0 8px ${needleHex})`,
              }}
            />
          </div>

          {/* GPU-Accelerated Horizontal Strip */}
          <div
            ref={trackRef}
            className="flex items-center will-change-transform"
            style={{ gap: `${gap}px` }}
          >
            {strip.map((entry, idx) => {
              const tintHex = toHex(entry.color, '#4b69ff')
              const isWinnerTile = settled && idx === winnerIdx
              const { weapon, finish } = splitWeaponLabel(entry.label)

              return (
                <div
                  key={`${entry.id}-${idx}`}
                  className="relative flex shrink-0 flex-col items-center justify-between overflow-hidden rounded-xl border transition-all duration-300"
                  style={{
                    width: tileW,
                    height: tileH,
                    borderColor: isWinnerTile ? tintHex : `${tintHex}44`,
                    background: `radial-gradient(ellipse at 50% 28%, ${tintHex}${isWinnerTile ? '45' : '22'}, transparent 66%), linear-gradient(180deg, #162936 0%, #101f2b 100%)`,
                    boxShadow: isWinnerTile
                      ? `0 0 26px ${tintHex}55, inset 0 0 18px ${tintHex}28`
                      : 'inset 0 1px 0 rgba(255,255,255,0.05)',
                    transform: isWinnerTile ? 'scale(1.06)' : 'scale(1)',
                    zIndex: isWinnerTile ? 15 : 1,
                  }}
                >
                  {/* Top rarity aura sheen */}
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 h-[34%]"
                    style={{
                      background: `linear-gradient(180deg, ${tintHex}${isWinnerTile ? '38' : '1c'}, transparent)`,
                    }}
                  />

                  {/* Centered Weapon Skin Image */}
                  <div className="relative z-10 flex flex-1 w-full items-center justify-center px-2 pt-1.5">
                    <ReelTileImage
                      src={entry.image}
                      alt={entry.label}
                      tintHex={tintHex}
                      compact={compact}
                      isWinner={isWinnerTile}
                    />
                  </div>

                  {/* Crisp Weapon Name + GC Value */}
                  <div className="relative z-10 w-full px-2 pb-2 text-center leading-tight">
                    {weapon && !compact && (
                      <p className="truncate text-[9px] font-bold uppercase tracking-wider text-slate-400">
                        {weapon}
                      </p>
                    )}
                    <p
                      className={`truncate font-extrabold text-white ${
                        compact ? 'text-[10px]' : 'text-[11px]'
                      }`}
                    >
                      {finish}
                    </p>
                    {typeof entry.valueGc === 'number' && (
                      <p
                        className={`mt-0.5 font-black tabular-nums text-[#00e701] ${
                          compact ? 'text-[9px]' : 'text-[10px]'
                        }`}
                      >
                        {entry.valueGc.toFixed(1)} GC
                      </p>
                    )}
                  </div>

                  {/* Glowing Bottom Rarity Strip */}
                  <div
                    className="absolute inset-x-0 bottom-0 h-[3.5px]"
                    style={{
                      backgroundColor: tintHex,
                      boxShadow: `0 0 10px ${tintHex}`,
                    }}
                  />
                </div>
              )
            })}
          </div>
        </div>

        {/* Settled Winner / Seat Status Strip */}
        <div
          className={`relative z-20 flex items-center justify-center gap-2 border-t border-[#2f4553]/60 bg-[#0b1721]/95 px-3 ${
            compact ? 'h-[22px] text-[10px]' : 'h-[28px] text-xs'
          }`}
        >
          {settled && winnerItem ? (
            <>
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: winnerHex, boxShadow: `0 0 8px ${winnerHex}` }}
              />
              <span className="truncate font-extrabold text-white">
                {seatLabel ? `${seatLabel}: ` : ''}
                {winnerItem.label}
              </span>
              {typeof winnerItem.valueGc === 'number' && (
                <span className="shrink-0 font-black tabular-nums text-[#00e701]">
                  {winnerItem.valueGc.toFixed(2)} GC
                </span>
              )}
            </>
          ) : (
            <span className="font-bold tracking-wide text-amber-300">
              {seatLabel ? `${seatLabel} · Spinning…` : 'Rolling finishes…'}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
