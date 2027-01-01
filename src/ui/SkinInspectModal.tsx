import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowUpRight,
  Check,
  Coins,
  Layers,
  Lock,
  Package,
  Plus,
  Repeat,
  Shield,
  Sparkles,
  Star,
  Tag,
  Unlock,
  X,
} from 'lucide-react'
import { playSound } from '../core/audio'
import {
  formatFloatWear,
  inferItemKind,
  WEAR_META,
  type CsItemKind,
  type DopplerPhase,
  type FloatWearInfo,
  type WearShort,
} from '../core/csEconomy'
import { formatCredits, round2 } from '../core/format'
import type { AppliedSticker, CaseDrop } from '../core/types'
import { useWalletStore } from '../core/walletStore'
import { resolveCaseImageUrl } from '../engines/showcase/PixiCaseReel'

export interface SkinInspectModalProps {
  drop: CaseDrop | null
  onClose: () => void
  onSell?: (drop: CaseDrop) => void
  onSendToTradeUp?: (drop: CaseDrop) => void
}

export type InventoryRarityBucket =
  | 'consumer'
  | 'industrial'
  | 'milSpec'
  | 'restricted'
  | 'classified'
  | 'covert'
  | 'rare'
  | 'sticker'

export interface ParsedDropInfo {
  baseName: string
  displayName: string
  weapon: string
  finish: string
  image: string
  rarity: string
  rarityBucket: InventoryRarityBucket
  rarityRank: number
  color: string
  itemKind: CsItemKind
  isSticker: boolean
  isKnife: boolean
  isGlove: boolean
  isRare: boolean
  isStatTrak: boolean
  isSouvenir: boolean
  floatValue: number | null
  wearInfo: FloatWearInfo | null
  phase?: DopplerPhase
  patternSeed?: number
  patternTag?: string
  originLabel: string
  valueGc: number
  locked: boolean
  favorite: boolean
  appliedStickers: AppliedSticker[]
}

const RARITY_BUCKET_COLOR: Record<InventoryRarityBucket, string> = {
  consumer: '#b0c3d9',
  industrial: '#5e98d9',
  milSpec: '#4b69ff',
  restricted: '#8847ff',
  classified: '#d32ce6',
  covert: '#eb4b4b',
  rare: '#e4ae39',
  sticker: '#38bdf8',
}

const RARITY_BUCKET_RANK: Record<InventoryRarityBucket, number> = {
  consumer: 1,
  industrial: 2,
  sticker: 3,
  milSpec: 4,
  restricted: 5,
  classified: 6,
  covert: 7,
  rare: 8,
}

const FLOAT_BANDS: ReadonlyArray<{
  key: WearShort
  label: string
  widthPct: number
  color: string
}> = [
  { key: 'FN', label: '0.00', widthPct: 7, color: '#22c55e' },
  { key: 'MW', label: '0.07', widthPct: 8, color: '#38bdf8' },
  { key: 'FT', label: '0.15', widthPct: 23, color: '#a855f7' },
  { key: 'WW', label: '0.38', widthPct: 7, color: '#f59e0b' },
  { key: 'BS', label: '0.45', widthPct: 55, color: '#ef4444' },
]

function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())
}

function formatCaseIdFallback(rawId: string): string {
  if (!rawId) return ''
  return rawId
    .replace(/^(?:case|souvenir|collection|capsule|custom|daily-free)-/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function extractCanonicalBaseName(drop: CaseDrop): string {
  const metaName = typeof drop.meta?.name === 'string' ? drop.meta.name.trim() : ''
  if (metaName) return metaName
  return String(drop.label ?? drop.caseId ?? 'CS2 Item')
    .replace(/^★\s*StatTrak™\s*/i, '★ ')
    .replace(/^StatTrak™\s*/i, '')
    .replace(/\s*\((?:Phase [1-4]|Ruby|Sapphire|Black Pearl|Emerald)\)/i, '')
    .replace(/\s*\[(?:FN|MW|FT|WW|BS)\]\s*$/i, '')
    .trim()
}

export function isStickerDrop(drop: CaseDrop): boolean {
  if (drop.meta?.itemKind === 'sticker') return true
  const label = typeof drop.label === 'string' ? drop.label : ''
  const metaName = typeof drop.meta?.name === 'string' ? drop.meta.name : ''
  return label.startsWith('Sticker |') || metaName.startsWith('Sticker |')
}

export function parseCaseDrop(drop: CaseDrop): ParsedDropInfo {
  const meta = drop.meta ?? {}
  const baseName = extractCanonicalBaseName(drop)
  const displayName = (typeof drop.label === 'string' && drop.label.trim()) ? drop.label.trim() : baseName
  const sticker = isStickerDrop(drop)
  const inferredKind = sticker
    ? 'sticker'
    : (typeof meta.itemKind === 'string'
        ? (meta.itemKind as CsItemKind)
        : inferItemKind({
            name: baseName,
            isRare: Boolean(meta.isRare) || baseName.startsWith('★ '),
          }))

  const isKnife = inferredKind === 'knife'
  const isGlove = inferredKind === 'glove'
  const rawRarity = String(drop.rarity ?? meta.rarity ?? (sticker ? 'High Grade' : 'Mil-Spec Grade'))
  const lowerRarity = rawRarity.toLowerCase()
  const isRare =
    !sticker &&
    (Boolean(meta.isRare) ||
      isKnife ||
      isGlove ||
      baseName.startsWith('★ ') ||
      lowerRarity.includes('contraband') ||
      lowerRarity.includes('extraordinary') ||
      lowerRarity.includes('rare special'))

  let rarityBucket: InventoryRarityBucket
  if (sticker) {
    rarityBucket = 'sticker'
  } else if (isRare) {
    rarityBucket = 'rare'
  } else if (lowerRarity.includes('covert')) {
    rarityBucket = 'covert'
  } else if (lowerRarity.includes('classified') || lowerRarity.includes('exotic')) {
    rarityBucket = 'classified'
  } else if (lowerRarity.includes('restricted') || lowerRarity.includes('remarkable')) {
    rarityBucket = 'restricted'
  } else if (lowerRarity.includes('mil-spec') || lowerRarity.includes('high grade')) {
    rarityBucket = 'milSpec'
  } else if (lowerRarity.includes('industrial')) {
    rarityBucket = 'industrial'
  } else if (lowerRarity.includes('consumer')) {
    rarityBucket = 'consumer'
  } else {
    rarityBucket = 'milSpec'
  }

  const color = isValidHexColor(meta.color)
    ? meta.color.trim()
    : RARITY_BUCKET_COLOR[rarityBucket]

  const isStatTrak =
    !sticker && (Boolean(meta.statTrak) || /StatTrak/i.test(displayName))
  const isSouvenir =
    !sticker &&
    (Boolean(meta.souvenir) ||
      Boolean(meta.isSouvenir) ||
      /^Souvenir\b/i.test(baseName) ||
      /^Souvenir\b/i.test(displayName) ||
      String(meta.originCaseId ?? drop.caseId ?? '').toLowerCase().includes('souvenir'))

  const rawFloat = Number(meta.float)
  const hasFloat = !sticker && meta.float !== undefined && meta.float !== null && Number.isFinite(rawFloat) && rawFloat >= 0 && rawFloat <= 1
  const floatValue = hasFloat ? rawFloat : null

  let wearInfo: FloatWearInfo | null = null
  if (!sticker) {
    if (floatValue !== null) {
      wearInfo = formatFloatWear(floatValue)
    } else if (typeof meta.wearShort === 'string' && meta.wearShort in WEAR_META) {
      wearInfo = { ...WEAR_META[meta.wearShort as WearShort] }
    }
  }

  const phase = typeof meta.phase === 'string' && meta.phase.trim()
    ? (meta.phase.trim() as DopplerPhase)
    : undefined

  const rawSeed = Number(meta.patternSeed)
  const patternSeed =
    meta.patternSeed !== undefined && meta.patternSeed !== null && Number.isFinite(rawSeed)
      ? Math.max(0, Math.floor(rawSeed))
      : undefined

  const patternTag =
    typeof meta.patternTag === 'string' && meta.patternTag.trim()
      ? meta.patternTag.trim()
      : undefined

  const originLabel =
    typeof meta.collectionName === 'string' && meta.collectionName.trim()
      ? meta.collectionName.trim()
      : typeof meta.originCaseName === 'string' && meta.originCaseName.trim()
        ? meta.originCaseName.trim()
        : formatCaseIdFallback(
            typeof meta.originCaseId === 'string' && meta.originCaseId.trim()
              ? meta.originCaseId.trim()
              : drop.caseId,
          )

  const rawValue = Number(drop.value ?? meta.valueGc ?? 0)
  const valueGc = Number.isFinite(rawValue) && rawValue >= 0 ? round2(rawValue) : 0

  const appliedStickers: AppliedSticker[] = Array.isArray(meta.appliedStickers)
    ? (meta.appliedStickers as AppliedSticker[]).filter(
        (entry) => entry && typeof entry === 'object' && typeof entry.name === 'string',
      )
    : []

  const pipeIdx = baseName.indexOf('|')
  const weapon = pipeIdx >= 0 ? baseName.slice(0, pipeIdx).trim() : sticker ? 'Sticker' : ''
  const finish = pipeIdx >= 0 ? baseName.slice(pipeIdx + 1).trim() : baseName

  return {
    baseName,
    displayName,
    weapon,
    finish,
    image: typeof meta.image === 'string' ? meta.image : '',
    rarity: rawRarity,
    rarityBucket,
    rarityRank: RARITY_BUCKET_RANK[rarityBucket],
    color,
    itemKind: inferredKind,
    isSticker: sticker,
    isKnife,
    isGlove,
    isRare,
    isStatTrak,
    isSouvenir,
    floatValue,
    wearInfo,
    phase,
    patternSeed,
    patternTag,
    originLabel,
    valueGc,
    locked: Boolean(meta.locked),
    favorite: Boolean(meta.favorite),
    appliedStickers,
  }
}

export function getDopplerPhaseClasses(phase: DopplerPhase): string {
  switch (phase) {
    case 'Ruby':
      return 'border-rose-400/60 bg-gradient-to-r from-rose-600/35 via-red-500/35 to-pink-500/35 text-rose-200'
    case 'Sapphire':
      return 'border-sky-400/60 bg-gradient-to-r from-blue-600/35 via-sky-500/35 to-indigo-500/35 text-sky-200'
    case 'Emerald':
      return 'border-emerald-400/60 bg-gradient-to-r from-emerald-500/35 via-green-400/35 to-teal-400/35 text-emerald-200'
    case 'Black Pearl':
      return 'border-fuchsia-400/60 bg-gradient-to-r from-purple-900/60 via-fuchsia-700/40 to-slate-900/80 text-fuchsia-200'
    default:
      return 'border-indigo-400/55 bg-gradient-to-r from-indigo-500/30 via-fuchsia-500/30 to-cyan-500/30 text-indigo-100'
  }
}

function FallbackSilhouette({
  color,
  isSticker,
  className = 'h-32 w-56',
}: {
  color: string
  isSticker: boolean
  className?: string
}) {
  if (isSticker) {
    return (
      <svg
        viewBox="0 0 96 96"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ filter: `drop-shadow(0 0 18px ${color}66)` }}
      >
        <path
          d="M48 10 L78 24 L84 56 L62 84 L34 84 L12 56 L18 24 Z"
          fill={color}
          fillOpacity="0.18"
          stroke={color}
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <path
          d="M48 26 L55 41 L71 43 L59 54 L62 70 L48 62 L34 70 L37 54 L25 43 L41 41 Z"
          fill={color}
          fillOpacity="0.45"
        />
      </svg>
    )
  }

  return (
    <svg
      viewBox="0 0 160 72"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ filter: `drop-shadow(0 0 18px ${color}66)` }}
    >
      <path
        d="M12 40 L28 32 L72 32 L84 22 L124 22 L130 28 L150 28 L150 34 L128 34 L122 40 L98 40 L94 56 L80 56 L84 40 L64 40 L58 51 L48 51 L51 40 L34 40 L20 52 L10 48 Z"
        fill={color}
        fillOpacity="0.2"
        stroke={color}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <rect x="86" y="16" width="22" height="5" rx="2" fill={color} fillOpacity="0.55" />
    </svg>
  )
}

export function SkinArtwork({
  src,
  alt,
  color,
  isSticker = false,
  className = 'max-h-52 w-auto max-w-full',
  fallbackClassName = 'h-32 w-56',
}: {
  src?: string
  alt: string
  color: string
  isSticker?: boolean
  className?: string
  fallbackClassName?: string
}) {
  const primaryUrl = resolveCaseImageUrl(src)
  const [stage, setStage] = useState<'primary' | 'direct' | 'fallback'>(
    primaryUrl ? 'primary' : 'fallback',
  )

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
    return <FallbackSilhouette color={color} isSticker={isSticker} className={fallbackClassName} />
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
      className={`select-none object-contain ${className}`}
      style={{
        filter: `drop-shadow(0 12px 24px rgba(0,0,0,0.65)) drop-shadow(0 0 22px ${color}55)`,
      }}
    />
  )
}

export function SkinInspectModal({
  drop,
  onClose,
  onSell,
  onSendToTradeUp,
}: SkinInspectModalProps): React.ReactElement | null {
  const navigate = useNavigate()

  const liveDrop = useWalletStore((s) =>
    drop ? (s.caseInventory.find((d) => d.id === drop.id) ?? drop) : null,
  )
  const isInInventory = useWalletStore((s) =>
    Boolean(drop && s.caseInventory.some((d) => d.id === drop.id)),
  )
  const caseInventory = useWalletStore((s) => s.caseInventory)
  const toggleDropLock = useWalletStore((s) => s.toggleDropLock)
  const toggleDropFavorite = useWalletStore((s) => s.toggleDropFavorite)
  const applyStickerToDrop = useWalletStore((s) => s.applyStickerToDrop)
  const bulkSellDrops = useWalletStore((s) => s.bulkSellDrops)

  const [pickerOpenForSlot, setPickerOpenForSlot] = useState<number | null>(null)
  const [craftMessage, setCraftMessage] = useState<string | null>(null)

  useEffect(() => {
    setPickerOpenForSlot(null)
    setCraftMessage(null)
  }, [drop?.id])

  useEffect(() => {
    if (!drop) return undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [drop, onClose])

  useEffect(() => {
    if (!craftMessage) return undefined
    const timer = window.setTimeout(() => setCraftMessage(null), 3200)
    return () => window.clearTimeout(timer)
  }, [craftMessage])

  const availableStickers = useMemo(() => {
    return caseInventory
      .filter((item) => item.id !== liveDrop?.id && isStickerDrop(item))
      .map((item) => ({ drop: item, info: parseCaseDrop(item) }))
      .sort((a, b) => b.info.valueGc - a.info.valueGc)
  }, [caseInventory, liveDrop?.id])

  if (!drop || !liveDrop) return null

  const info = parseCaseDrop(liveDrop)
  const floatPercent =
    info.floatValue !== null ? Math.min(100, Math.max(0, info.floatValue * 100)) : null

  const handleToggleLock = () => {
    if (!isInInventory) return
    playSound('click')
    toggleDropLock(liveDrop.id)
  }

  const handleToggleFavorite = () => {
    if (!isInInventory) return
    playSound('click')
    toggleDropFavorite(liveDrop.id)
  }

  const handleApplySticker = (stickerDrop: CaseDrop, stickerName: string) => {
    if (!isInInventory) return
    const ok = applyStickerToDrop(liveDrop.id, stickerDrop.id)
    if (ok) {
      playSound('caseRare')
      setPickerOpenForSlot(null)
      setCraftMessage(`Applied ${stickerName.replace(/^Sticker \|\s*/i, '')} to slot #${info.appliedStickers.length + 1}`)
    }
  }

  const handleSell = () => {
    if (!isInInventory || info.locked) return
    playSound('cashout')
    if (onSell) {
      onSell(liveDrop)
    } else {
      bulkSellDrops([liveDrop.id])
    }
    onClose()
  }

  const handleTradeUp = () => {
    playSound('click')
    if (onSendToTradeUp) {
      onSendToTradeUp(liveDrop)
    } else {
      navigate('/cases?tab=trade')
    }
    onClose()
  }

  const handleUpgrader = () => {
    playSound('click')
    onClose()
    navigate('/upgrader')
  }

  const stickerSlots = Array.from({ length: 4 }, (_, idx) => info.appliedStickers[idx] ?? null)
  const totalStickerValue = round2(
    info.appliedStickers.reduce((sum, st) => sum + (Number.isFinite(st.valueGc) ? st.valueGc : 0), 0),
  )

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Inspect ${info.displayName}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-3 backdrop-blur-md sm:p-5"
    >
      <div className="gampo-glass relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_28px_72px_rgba(0,0,0,0.75)]">
        {/* Top Rarity Accent Bar */}
        <div
          className="h-1.5 w-full shrink-0"
          style={{
            background: `linear-gradient(90deg, transparent 0%, ${info.color} 22%, ${info.color} 78%, transparent 100%)`,
            boxShadow: `0 0 18px ${info.color}aa`,
          }}
        />

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto">
          {/* Header Row */}
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border)]/80 px-5 py-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-extrabold tracking-wider uppercase"
                  style={{
                    borderColor: `${info.color}66`,
                    backgroundColor: `${info.color}1f`,
                    color: info.color,
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: info.color }}
                  />
                  {info.rarity}
                </span>

                {info.wearInfo && (
                  <span
                    className="rounded-md border px-2 py-0.5 text-[10px] font-extrabold tracking-wide uppercase"
                    style={{
                      borderColor: `${info.wearInfo.badgeColor}66`,
                      backgroundColor: `${info.wearInfo.badgeColor}20`,
                      color: info.wearInfo.badgeColor,
                    }}
                    title={info.wearInfo.wear}
                  >
                    {info.wearInfo.wearShort} · {info.wearInfo.wear}
                  </span>
                )}

                {info.isStatTrak && (
                  <span className="rounded-md border border-orange-500/60 bg-orange-500/20 px-2 py-0.5 text-[10px] font-black tracking-wide text-orange-300">
                    StatTrak™
                  </span>
                )}

                {info.isSouvenir && (
                  <span className="rounded-md border border-amber-400/60 bg-amber-400/20 px-2 py-0.5 text-[10px] font-black tracking-wide text-amber-200">
                    Souvenir
                  </span>
                )}

                {info.phase && (
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold tracking-wide ${getDopplerPhaseClasses(info.phase)}`}
                  >
                    {info.phase}
                  </span>
                )}

                {info.patternSeed !== undefined && (
                  <span className="rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
                    Seed #{info.patternSeed}
                  </span>
                )}

                {info.patternTag && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-cyan-400/60 bg-gradient-to-r from-cyan-500/25 via-emerald-400/25 to-amber-400/25 px-2 py-0.5 text-[10px] font-black tracking-wide text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.22)]">
                    <Sparkles className="h-3 w-3 text-cyan-300" />
                    {info.patternTag}
                  </span>
                )}

                {!isInInventory && (
                  <span className="rounded-md border border-slate-500/40 bg-slate-500/15 px-2 py-0.5 text-[10px] font-bold tracking-wide text-slate-300 uppercase">
                    Archived Record
                  </span>
                )}
              </div>

              <h2 className="mt-2 truncate text-xl font-black tracking-tight text-[var(--text-primary)] sm:text-2xl">
                {info.weapon && !info.isSticker ? (
                  <>
                    <span className="font-semibold text-[var(--text-secondary)]">{info.weapon}</span>
                    <span className="mx-1.5 text-[var(--text-muted)]">|</span>
                    <span>{info.finish}</span>
                  </>
                ) : (
                  info.baseName
                )}
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Showcase Hero Stage */}
          <div
            className="relative flex flex-col items-center justify-center overflow-hidden px-6 py-7"
            style={{
              background: `radial-gradient(ellipse 68% 60% at 50% 48%, ${info.color}36 0%, ${info.color}12 42%, transparent 74%), linear-gradient(180deg, #0c1219 0%, #111822 100%)`,
            }}
          >
            {/* Subtle Floor Grid Accent */}
            <div
              className="pointer-events-none absolute inset-0 opacity-20"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.16) 1px, transparent 0)',
                backgroundSize: '20px 20px',
              }}
            />

            {/* Status indicators top-left / top-right inside hero */}
            <div className="absolute left-4 top-3 flex items-center gap-1.5">
              {info.originLabel && (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] backdrop-blur-sm">
                  <Package className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                  {info.originLabel}
                </span>
              )}
            </div>

            <div className="absolute right-4 top-3 flex items-center gap-1.5">
              {info.locked && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-500/20 px-2 py-1 text-[10px] font-extrabold text-amber-200 backdrop-blur-sm">
                  <Lock className="h-3 w-3" />
                  Locked
                </span>
              )}
              {info.favorite && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/20 px-2 py-1 text-[10px] font-extrabold text-[var(--accent-gold)] backdrop-blur-sm">
                  <Star className="h-3 w-3 fill-current" />
                  Favorite
                </span>
              )}
            </div>

            {/* Large Centered Skin Artwork */}
            <div className="relative z-10 flex min-h-[190px] w-full items-center justify-center py-2">
              <SkinArtwork
                src={info.image}
                alt={info.displayName}
                color={info.color}
                isSticker={info.isSticker}
                className={info.isSticker ? 'h-44 w-44' : 'max-h-52 w-auto max-w-[88%]'}
                fallbackClassName={info.isSticker ? 'h-36 w-36' : 'h-32 w-60'}
              />
            </div>

            {/* Buff163 Market Ref Value Strip */}
            <div className="relative z-10 mt-2 flex flex-wrap items-center justify-center gap-3 rounded-xl border border-white/10 bg-black/55 px-4 py-2 backdrop-blur-md">
              <div className="flex items-center gap-2">
                <Tag className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                <span className="text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                  Buff163 Market Ref
                </span>
              </div>
              <span className="text-lg font-black text-[var(--accent-primary)] tabular-nums">
                {formatCredits(info.valueGc)}
              </span>
              {totalStickerValue > 0 && (
                <span className="rounded-md border border-sky-400/35 bg-sky-400/10 px-2 py-0.5 text-[10px] font-bold text-sky-300 tabular-nums">
                  +{formatCredits(totalStickerValue)} stickers crafted
                </span>
              )}
            </div>
          </div>

          {/* CS2 Wear & Float Bar (non-stickers) */}
          {!info.isSticker && info.floatValue !== null && info.wearInfo && (
            <div className="border-t border-[var(--border)]/80 bg-[var(--bg-panel)] px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold tracking-wider text-[var(--text-muted)] uppercase">
                    Float Value
                  </span>
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase"
                    style={{
                      backgroundColor: `${info.wearInfo.badgeColor}22`,
                      color: info.wearInfo.badgeColor,
                    }}
                  >
                    {info.wearInfo.wear}
                  </span>
                </div>
                <span className="font-mono text-sm font-black text-[var(--text-primary)] tabular-nums">
                  {info.floatValue.toFixed(6)}
                </span>
              </div>

              {/* 5-Band Color-Coded Float Meter */}
              <div className="relative mt-3 pb-5 pt-2">
                <div className="flex h-3 w-full overflow-hidden rounded-full border border-white/10 bg-black/50">
                  {FLOAT_BANDS.map((band) => (
                    <div
                      key={band.key}
                      style={{
                        width: `${band.widthPct}%`,
                        backgroundColor: band.color,
                      }}
                      className="h-full opacity-85 transition-opacity hover:opacity-100"
                      title={`${band.key} (${WEAR_META[band.key].wear})`}
                    />
                  ))}
                </div>

                {/* Glowing Needle Indicator */}
                {floatPercent !== null && (
                  <div
                    className="pointer-events-none absolute top-0.5 -translate-x-1/2"
                    style={{ left: `${floatPercent.toFixed(3)}%` }}
                  >
                    <div className="mx-auto h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-white drop-shadow-[0_0_6px_rgba(255,255,255,0.95)]" />
                    <div className="mx-auto h-4 w-[2.5px] rounded-full bg-white shadow-[0_0_10px_#ffffff,0_0_6px_#00e701]" />
                  </div>
                )}

                {/* Scale Markers */}
                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                  <span>0.00 FN</span>
                  <span>0.07 MW</span>
                  <span>0.15 FT</span>
                  <span>0.38 WW</span>
                  <span>0.45 BS</span>
                  <span>1.00</span>
                </div>
              </div>
            </div>
          )}

          {/* 4-Slot Sticker Craft Bench (non-sticker skins) */}
          {!info.isSticker && (
            <div className="border-t border-[var(--border)]/80 bg-[#10161e] px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-[var(--accent-primary)]" />
                  <h3 className="text-xs font-extrabold tracking-wider text-[var(--text-primary)] uppercase">
                    4-Slot Sticker Craft Bench
                  </h3>
                </div>
                <span className="font-mono text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
                  {info.appliedStickers.length} / 4 Applied
                </span>
              </div>

              {craftMessage && (
                <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/12 px-3 py-1.5 text-xs font-bold text-[var(--accent-primary)]">
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  <span>{craftMessage}</span>
                </div>
              )}

              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {stickerSlots.map((applied, idx) => {
                  const isPickerActive = pickerOpenForSlot === idx
                  if (applied) {
                    const shortName = applied.name.replace(/^Sticker \|\s*/i, '')
                    return (
                      <div
                        key={`slot-${idx}-${applied.id}`}
                        title={applied.name}
                        className="flex flex-col items-center justify-between rounded-xl border border-sky-400/35 bg-[var(--bg-surface)]/85 p-2.5 text-center"
                      >
                        <div className="flex h-12 w-12 items-center justify-center">
                          <SkinArtwork
                            src={applied.image}
                            alt={applied.name}
                            color="#38bdf8"
                            isSticker
                            className="h-12 w-12"
                            fallbackClassName="h-10 w-10"
                          />
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-[10px] font-bold leading-tight text-[var(--text-primary)]">
                          {shortName}
                        </p>
                        <span className="mt-1 text-[10px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                          {formatCredits(applied.valueGc)}
                        </span>
                      </div>
                    )
                  }

                  return (
                    <button
                      key={`empty-slot-${idx}`}
                      type="button"
                      disabled={!isInInventory}
                      onClick={() => {
                        playSound('click')
                        setPickerOpenForSlot((prev) => (prev === idx ? null : idx))
                      }}
                      className={`group flex min-h-[104px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-2.5 text-center transition ${
                        isPickerActive
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                          : 'border-[var(--border)] bg-[var(--bg-panel)]/70 text-[var(--text-muted)] hover:border-[var(--accent-primary)]/50 hover:text-[var(--text-primary)]'
                      } disabled:cursor-not-allowed disabled:opacity-45`}
                    >
                      <span className="grid h-8 w-8 place-items-center rounded-lg border border-current/25 bg-black/25">
                        <Plus className="h-4 w-4" />
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-wider">
                        Slot {idx + 1}
                      </span>
                      <span className="text-[10px] opacity-80">
                        {isInInventory ? 'Apply Sticker' : 'Unavailable'}
                      </span>
                    </button>
                  )
                })}
              </div>

              {/* Inline Sticker Picker Drawer */}
              {pickerOpenForSlot !== null && isInInventory && (
                <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
                  <div className="flex items-center justify-between gap-2 pb-2">
                    <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                      Select a sticker from your stash to craft onto Slot {pickerOpenForSlot + 1}:
                    </span>
                    <button
                      type="button"
                      onClick={() => setPickerOpenForSlot(null)}
                      className="text-[11px] font-bold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Cancel
                    </button>
                  </div>

                  {availableStickers.length > 0 ? (
                    <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                      {availableStickers.map(({ drop: stDrop, info: stInfo }) => (
                        <button
                          key={stDrop.id}
                          type="button"
                          onClick={() => handleApplySticker(stDrop, stInfo.baseName)}
                          className="flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2 text-left transition hover:border-[var(--accent-primary)]/60 hover:bg-[var(--bg-surface)]"
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-black/30 p-1">
                            <SkinArtwork
                              src={stInfo.image}
                              alt={stInfo.displayName}
                              color={stInfo.color}
                              isSticker
                              className="h-9 w-9"
                              fallbackClassName="h-8 w-8"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold text-[var(--text-primary)]">
                              {stInfo.baseName.replace(/^Sticker \|\s*/i, '')}
                            </p>
                            <p className="text-[11px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                              {formatCredits(stInfo.valueGc)}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-md bg-[var(--accent-primary)]/15 px-2 py-1 text-[10px] font-extrabold text-[var(--accent-primary)]">
                            Apply
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-between gap-3 rounded-lg border border-[var(--border)]/70 bg-[var(--bg-panel)]/70 px-4 py-4 text-center sm:flex-row sm:text-left">
                      <div>
                        <p className="text-xs font-bold text-[var(--text-primary)]">
                          No stickers in your stash yet
                        </p>
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          Unbox CS2 Sticker Capsules to collect holo, foil, and gold stickers for crafting.
                        </p>
                      </div>
                      <Link
                        to="/cases?cat=capsules"
                        onClick={onClose}
                        className="gampo-cta-primary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-extrabold"
                      >
                        Open Sticker Capsules
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border)] bg-[#0c1118] px-5 py-3.5">
          {/* Left: Lock & Favorite Toggles */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isInInventory}
              onClick={handleToggleLock}
              title={
                info.locked
                  ? 'Unlock item to allow selling or Trade-Up'
                  : 'Lock item to protect it from accidental bulk selling'
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                info.locked
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-amber-400/40 hover:text-[var(--text-primary)]'
              }`}
            >
              {info.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              {info.locked ? 'Unlock' : 'Lock'}
            </button>

            <button
              type="button"
              disabled={!isInInventory}
              onClick={handleToggleFavorite}
              title={info.favorite ? 'Remove from Favorites' : 'Mark as Favorite'}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                info.favorite
                  ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                  : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-gold)]/40 hover:text-[var(--text-primary)]'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${info.favorite ? 'fill-current' : ''}`} />
              Favorite
            </button>
          </div>

          {/* Right: Economy & Lab CTAs */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleUpgrader}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface-hover)]"
            >
              <ArrowUpRight className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Send to Upgrader
            </button>

            <button
              type="button"
              disabled={info.isSticker}
              title={
                info.isSticker
                  ? 'Stickers cannot be used in Trade-Up Contracts'
                  : 'Open Trade-Up Contract bench'
              }
              onClick={handleTradeUp}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-violet-400/60 hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Repeat className="h-3.5 w-3.5 text-violet-300" />
              Send to Trade-Up
            </button>

            <button
              type="button"
              disabled={!isInInventory || info.locked}
              onClick={handleSell}
              title={
                !isInInventory
                  ? 'This archived item is no longer in your active stash'
                  : info.locked
                    ? 'Unlock this item before selling'
                    : `Sell for ${formatCredits(info.valueGc)}`
              }
              className="gampo-cta-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold tabular-nums"
            >
              {info.locked ? <Shield className="h-3.5 w-3.5" /> : <Coins className="h-3.5 w-3.5" />}
              Sell for {formatCredits(info.valueGc)}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
