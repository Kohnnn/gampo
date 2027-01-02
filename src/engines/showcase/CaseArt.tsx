import { useEffect, useState } from 'react'

export interface CaseArtProps {
  src?: string
  alt?: string
  rarity?: string
  className?: string
  loading?: 'eager' | 'lazy'
  size?: number
}

const rarityPalette: Record<string, string> = {
  common: '#94a3b8',
  uncommon: '#34d399',
  rare: '#38bdf8',
  epic: '#a855f7',
  legendary: '#f5c451',
  mythic: '#fb7185',
}

function isLocalAsset(src?: string): src is string {
  if (!src) return false
  return src.startsWith('/') || src.startsWith('data:') || src.startsWith('blob:')
}

function resolveCaseArtUrl(src?: string): string | null {
  if (!src) return null
  if (isLocalAsset(src)) return src
  if (
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
  ) {
    return null
  }
  return `/api/cases/img?u=${encodeURIComponent(src)}`
}

/**
 * Case art with production `/api/cases/img` proxy for CS crates/skins and an instant
 * crisp procedural vault-cube fallback layer underneath so there is zero blank dark box
 * while remote artwork preloads (and zero console errors locally).
 */
export function CaseArt({
  src,
  alt = 'Case artwork',
  rarity = 'common',
  className,
  loading = 'lazy',
  size,
}: CaseArtProps) {
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const color = rarityPalette[rarity.toLowerCase()] ?? '#10b981'
  const resolvedUrl = resolveCaseArtUrl(src)

  useEffect(() => {
    setFailed(false)
    setLoaded(false)
  }, [src])

  if (!resolvedUrl || failed) {
    return <Fallback alt={alt} rarity={rarity} color={color} className={className} size={size} />
  }

  return (
    <span
      className={className}
      style={{
        display: 'inline-grid',
        placeItems: 'center',
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 14,
        border: `1px solid ${color}66`,
        background: `radial-gradient(circle at 35% 25%, ${color}2e, transparent 52%), linear-gradient(145deg, #101b23, #070c12)`,
        boxShadow: `0 0 18px ${color}22`,
      }}
    >
      {/* Instant crisp fallback stays visible underneath until remote image paints */}
      {!loaded && (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            pointerEvents: 'none',
          }}
        >
          <Fallback alt={alt} rarity={rarity} color={color} size={size} embedded />
        </span>
      )}
      <img
        src={resolvedUrl}
        alt={alt}
        loading={loading}
        decoding="async"
        width={size}
        height={size}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false)
          setFailed(true)
        }}
        style={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          padding: 4,
          opacity: loaded ? 1 : 0,
          transition: 'opacity 180ms ease-out',
        }}
      />
    </span>
  )
}

function Fallback({
  alt,
  rarity,
  color,
  className,
  size,
  embedded = false,
}: {
  alt: string
  rarity: string
  color: string
  className?: string
  size?: number
  embedded?: boolean
}) {
  const [coverFailed, setCoverFailed] = useState(false)

  return (
    <div
      role={embedded ? undefined : 'img'}
      aria-label={embedded ? undefined : `${alt} (${rarity})`}
      className={className}
      style={{
        width: size ?? '100%',
        height: size ?? '100%',
        minWidth: size,
        minHeight: size,
        display: 'grid',
        placeItems: 'center',
        borderRadius: embedded ? 0 : 14,
        color,
        background: `radial-gradient(circle at 35% 25%, ${color}44, transparent 52%), linear-gradient(145deg, #101b23, #060a0f)`,
        border: embedded ? 'none' : `1px solid ${color}88`,
        boxShadow: embedded ? 'none' : `0 0 24px ${color}2e, inset 0 0 18px ${color}18`,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Painted local case artwork fallback with radial rarity aura & gloss sheen */}
      {!coverFailed ? (
        <div
          aria-hidden="true"
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
            display: 'grid',
            placeItems: 'center',
            overflow: 'hidden',
          }}
        >
          <img
            src="/assets/games/covers/cases.webp"
            alt=""
            loading="eager"
            decoding="async"
            draggable={false}
            onError={() => setCoverFailed(true)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              opacity: 0.9,
              filter: `saturate(1.08) drop-shadow(0 0 10px ${color}55)`,
            }}
          />
          {/* Radial rarity aura tint */}
          <span
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              background: `radial-gradient(circle at 50% 35%, ${color}38 0%, transparent 62%), linear-gradient(180deg, transparent 48%, rgba(6, 10, 15, 0.84) 100%)`,
            }}
          />
          {/* Subtle diagonal gloss sheen */}
          <span
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              background:
                'linear-gradient(135deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.05) 38%, transparent 56%)',
            }}
          />
        </div>
      ) : (
        /* Sleek CSS rarity emblem pill if even local image fails */
        <span
          aria-hidden="true"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: size && size < 56 ? '3px 7px' : '5px 10px',
            borderRadius: 999,
            border: `1px solid ${color}99`,
            background: `radial-gradient(circle at 30% 25%, ${color}42, rgba(8, 14, 21, 0.92))`,
            boxShadow: `0 0 14px ${color}44, inset 0 1px 0 rgba(255,255,255,0.25)`,
            fontSize: size && size < 56 ? 7.5 : 9,
            fontWeight: 900,
            letterSpacing: 1.2,
            textTransform: 'uppercase',
            color: '#f8fafc',
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              backgroundColor: color,
              boxShadow: `0 0 8px ${color}`,
            }}
          />
          {rarity}
        </span>
      )}

      {!coverFailed && (!size || size >= 56) && (
        <span
          style={{
            position: 'absolute',
            bottom: 6,
            zIndex: 2,
            padding: '2px 7px',
            borderRadius: 999,
            border: `1px solid ${color}80`,
            background: 'rgba(6, 11, 17, 0.82)',
            boxShadow: `0 0 10px ${color}33`,
            fontSize: 8.5,
            fontWeight: 800,
            letterSpacing: 1.3,
            textTransform: 'uppercase',
            color,
            backdropFilter: 'blur(4px)',
          }}
        >
          {rarity}
        </span>
      )}
    </div>
  )
}
