import { useEffect, useMemo, useState } from 'react'

export interface CaseArtProps { src?: string; alt?: string; rarity?: string; className?: string; loading?: 'eager' | 'lazy'; size?: number }
const rarityPalette: Record<string, string> = { common: '#94a3b8', uncommon: '#34d399', rare: '#38bdf8', epic: '#a855f7', legendary: '#f5c451', mythic: '#fb7185' }

/** Case art with proxy-first loading, one direct retry, and a procedural rarity crest fallback. */
export function CaseArt({ src, alt = 'Case artwork', rarity = 'common', className, loading = 'lazy', size }: CaseArtProps) {
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const color = rarityPalette[rarity.toLowerCase()] ?? '#10b981'
  const proxyUrl = useMemo(() => src ? `/api/cases/img?u=${encodeURIComponent(src)}` : '', [src])
  useEffect(() => { setAttempt(0); setLoaded(false) }, [src])
  const imageUrl = attempt === 0 ? proxyUrl : src ?? ''
  if (!imageUrl || attempt > 1) return <Fallback alt={alt} rarity={rarity} color={color} className={className} size={size} />
  return <span className={className} style={{ display: 'inline-grid', placeItems: 'center', width: size, height: size, minWidth: size, minHeight: size, position: 'relative', overflow: 'hidden', background: "linear-gradient(110deg, #0b1218 20%, " + color + "22 45%, #0b1218 70%)", backgroundSize: '220% 100%', animation: loaded ? 'none' : 'case-art-shimmer 1.6s linear infinite' }}><img src={imageUrl} alt={alt} loading={loading} className={className} width={size} height={size} onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setAttempt((current) => current + 1) }} style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: loaded ? 1 : 0, transition: 'opacity 220ms ease' }} /><style>{'@keyframes case-art-shimmer{0%{background-position:220% 0}100%{background-position:-220% 0}}'}</style></span>
}
function Fallback({ alt, rarity, color, className, size }: { alt: string; rarity: string; color: string; className?: string; size?: number }) {
  return <div role="img" aria-label={`${alt} (${rarity})`} className={className} style={{ width: size, height: size, minWidth: size, minHeight: size, display: 'grid', placeItems: 'center', borderRadius: 12, color, background: `radial-gradient(circle at 35% 25%, ${color}55, transparent 42%), linear-gradient(145deg, #101b23, #05090c)`, border: `1px solid ${color}99`, boxShadow: `0 0 24px ${color}33`, position: 'relative', overflow: 'hidden' }}><span style={{ fontSize: size ? Math.max(18, size * 0.32) : 30, fontWeight: 900, letterSpacing: 1, textShadow: `0 0 12px ${color}` }}>{rarity.slice(0, 1).toUpperCase()}</span><span style={{ position: 'absolute', bottom: 7, fontSize: 9, letterSpacing: 1.5, textTransform: 'uppercase', opacity: 0.8 }}>{rarity}</span></div>
}
