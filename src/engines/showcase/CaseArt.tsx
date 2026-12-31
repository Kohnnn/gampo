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
  if (typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    return null
  }
  return `/api/cases/img?u=${encodeURIComponent(src)}`
}

/** Case art with production `/api/cases/img` proxy for CS crates/skins and a clean procedural vault-cube fallback. */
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
        borderRadius: 12,
        background: `linear-gradient(110deg, #0b1218 20%, ${color}22 45%, #0b1218 70%)`,
      }}
    >
      <img
        src={resolvedUrl}
        alt={alt}
        loading={loading}
        className={className}
        width={size}
        height={size}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false)
          setFailed(true)
        }}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          opacity: loaded ? 1 : 0,
          transition: 'opacity 220ms ease',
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
}: {
  alt: string
  rarity: string
  color: string
  className?: string
  size?: number
}) {
  return (
    <div
      role="img"
      aria-label={`${alt} (${rarity})`}
      className={className}
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        display: 'grid',
        placeItems: 'center',
        borderRadius: 14,
        color,
        background: `radial-gradient(circle at 35% 25%, ${color}44, transparent 48%), linear-gradient(145deg, #101b23, #060a0f)`,
        border: `1px solid ${color}88`,
        boxShadow: `0 0 24px ${color}2e, inset 0 0 18px ${color}18`,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        style={{
          width: size ? Math.max(24, size * 0.44) : 34,
          height: size ? Math.max(24, size * 0.44) : 34,
          marginBottom: 10,
        }}
      >
        <polygon
          points="32,6 56,20 56,44 32,58 8,44 8,20"
          stroke="currentColor"
          strokeWidth="2.5"
          fill="currentColor"
          fillOpacity="0.14"
        />
        <polyline points="8,20 32,34 56,20" stroke="currentColor" strokeWidth="2" strokeOpacity="0.8" />
        <line x1="32" y1="34" x2="32" y2="58" stroke="currentColor" strokeWidth="2" strokeOpacity="0.8" />
      </svg>
      <span
        style={{
          position: 'absolute',
          bottom: 7,
          fontSize: 9,
          fontWeight: 800,
          letterSpacing: 1.5,
          textTransform: 'uppercase',
          opacity: 0.9,
        }}
      >
        {rarity}
      </span>
    </div>
  )
}
