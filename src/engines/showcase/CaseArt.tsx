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
        background: `radial-gradient(circle at 35% 25%, ${color}44, transparent 48%), linear-gradient(145deg, #101b23, #060a0f)`,
        border: embedded ? 'none' : `1px solid ${color}88`,
        boxShadow: embedded ? 'none' : `0 0 24px ${color}2e, inset 0 0 18px ${color}18`,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        style={{
          width: size ? Math.max(22, size * 0.42) : 34,
          height: size ? Math.max(22, size * 0.42) : 34,
          marginBottom: size && size < 56 ? 2 : 10,
        }}
      >
        <polygon
          points="32,6 56,20 56,44 32,58 8,44 8,20"
          stroke="currentColor"
          strokeWidth="2.5"
          fill="currentColor"
          fillOpacity="0.16"
        />
        <polyline points="8,20 32,34 56,20" stroke="currentColor" strokeWidth="2" strokeOpacity="0.85" />
        <line x1="32" y1="34" x2="32" y2="58" stroke="currentColor" strokeWidth="2" strokeOpacity="0.85" />
      </svg>
      {(!size || size >= 56) && (
        <span
          style={{
            position: 'absolute',
            bottom: 6,
            fontSize: 8.5,
            fontWeight: 800,
            letterSpacing: 1.4,
            textTransform: 'uppercase',
            opacity: 0.92,
          }}
        >
          {rarity}
        </span>
      )}
    </div>
  )
}
