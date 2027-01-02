import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import confetti from 'canvas-confetti'
import {
  Check,
  Coins,
  Crown,
  Flame,
  Lock,
  Package,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Swords,
  Ticket,
  Trash2,
  Trophy,
  Users,
  Zap,
} from 'lucide-react'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import {
  WEAR_BANDS,
  WEAR_META,
  buildArmoryCatalog,
  detectPatternCallout,
  formatFloatWear,
  loadCsPricesIndex,
  loadCustomCases,
  loadOfficialCases,
  rolledDropToCaseDrop,
  type ArmorySkinEntry,
  type RolledSkinDrop,
  type WearShort,
} from '../../core/csEconomy'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { nextFloat, nextInt, nextRange, nextRoll } from '../../core/rng'
import type { BetResult, CaseDrop, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore } from '../../core/walletStore'
import { BigWinOverlay, GameWorkspace } from '../../ui'

// ---------------------------------------------------------------------------
// Constants & Exported Types
// ---------------------------------------------------------------------------

const GAME_SLUG = 'skin-coinflip' as GameSlug
const BASE_COINFLIP_RTP_PCT = 98.0
const MAX_COINFLIP_SKINS = 3
const DEFAULT_MATCH_TOLERANCE_PCT = 10

export const COINFLIP_GC_PRESETS = [25, 100, 250, 500, 1000, 2500] as const

export type CoinflipSide = 'ct' | 't'

export interface CoinflipSkinAsset {
  id: string
  name: string
  weapon: string
  image: string
  rarity: string
  color: string
  isRare: boolean
  wear: WearShort
  floatValue: number
  statTrak: boolean
  patternSeed: number
  patternTag?: string
  valueGc: number
  sourceDropId?: string
}

export interface CoinflipOddsResult {
  playerValueGc: number
  rivalValueGc: number
  totalPotGc: number
  rawPlayerChance: number
  playerWinChance: number
  rivalWinChance: number
  playerWinPct: number
  rivalWinPct: number
  valueRatioDeltaPct: number
}

export interface MatchedRivalLoadout {
  rivalName: string
  rivalTag: string
  side: CoinflipSide
  skins: CoinflipSkinAsset[]
  totalValueGc: number
  deltaPct: number
  withinMatchBounds: boolean
}

export interface CoinflipRoom {
  id: string
  hostName: string
  hostTag: string
  hostSide: CoinflipSide
  skins: CoinflipSkinAsset[]
  totalValueGc: number
  minJoinGc: number
  maxJoinGc: number
}

export interface CoinflipOutcomeResolution {
  playerWon: boolean
  winningSide: CoinflipSide
  roll01: number
  odds: CoinflipOddsResult
}

const SIDE_META: Readonly<
  Record<
    CoinflipSide,
    {
      label: string
      shortLabel: string
      accentHex: string
      glowRgba: string
      borderClass: string
      bgClass: string
      textClass: string
    }
  >
> = {
  ct: {
    label: 'Counter-Terrorist (CT)',
    shortLabel: 'CT · Emerald',
    accentHex: '#00e701',
    glowRgba: 'rgba(0, 231, 1, 0.32)',
    borderClass: 'border-[#00e701]',
    bgClass: 'bg-[#00e701]/16',
    textClass: 'text-[#00e701]',
  },
  t: {
    label: 'Terrorist (T)',
    shortLabel: 'T · Gold',
    accentHex: '#f5c451',
    glowRgba: 'rgba(245, 196, 81, 0.34)',
    borderClass: 'border-[#f5c451]',
    bgClass: 'bg-[#f5c451]/16',
    textClass: 'text-[#f5c451]',
  },
}

const RIVAL_DUELISTS = [
  { name: 'KestrelCS', tag: 'AWP' },
  { name: 'ViperClutch', tag: 'PRO' },
  { name: 'FrostBite', tag: 'IGL' },
  { name: 'ObsidianAim', tag: 'MVP' },
  { name: 'EmeraldRush', tag: 'ENTRY' },
  { name: 'GoldTaps', tag: 'RIFLE' },
  { name: 'NovaShadow', tag: 'LURK' },
  { name: 'ApexFury', tag: 'ACE' },
] as const

const FALLBACK_COINFLIP_SKINS: ReadonlyArray<{
  name: string
  weapon: string
  rarity: string
  color: string
  isRare: boolean
  wear: WearShort
  minFloat: number
  maxFloat: number
  valueGc: number
}> = [
  { name: 'USP-S | Ticket to Hell', weapon: 'USP-S', rarity: 'Restricted', color: '#8847ff', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 0.76, valueGc: 5.0 },
  { name: 'Glock-18 | Vogue', weapon: 'Glock-18', rarity: 'Classified', color: '#d32ce6', isRare: false, wear: 'FN', minFloat: 0, maxFloat: 0.75, valueGc: 12.5 },
  { name: 'AK-47 | Slate', weapon: 'AK-47', rarity: 'Restricted', color: '#8847ff', isRare: false, wear: 'FN', minFloat: 0, maxFloat: 1, valueGc: 22.0 },
  { name: 'AK-47 | Redline', weapon: 'AK-47', rarity: 'Classified', color: '#d32ce6', isRare: false, wear: 'FT', minFloat: 0.1, maxFloat: 0.7, valueGc: 34.0 },
  { name: 'AWP | Wildfire', weapon: 'AWP', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'MW', minFloat: 0.01, maxFloat: 0.7, valueGc: 64.0 },
  { name: 'Desert Eagle | Printstream', weapon: 'Desert Eagle', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'FN', minFloat: 0, maxFloat: 0.8, valueGc: 95.0 },
  { name: 'AWP | Asiimov', weapon: 'AWP', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'FT', minFloat: 0.18, maxFloat: 1, valueGc: 145.0 },
  { name: 'M4A1-S | Printstream', weapon: 'M4A1-S', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 0.8, valueGc: 240.0 },
  { name: 'AK-47 | Vulcan', weapon: 'AK-47', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 0.9, valueGc: 380.0 },
  { name: '★ Flip Knife | Doppler', weapon: 'Flip Knife', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FN', minFloat: 0, maxFloat: 0.08, valueGc: 540.0 },
  { name: '★ Sport Gloves | Vice', weapon: 'Sport Gloves', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FT', minFloat: 0.06, maxFloat: 0.8, valueGc: 860.0 },
  { name: '★ Karambit | Gamma Doppler', weapon: 'Karambit', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FN', minFloat: 0, maxFloat: 0.08, valueGc: 1450.0 },
  { name: '★ Butterfly Knife | Fade', weapon: 'Butterfly Knife', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FN', minFloat: 0, maxFloat: 0.08, valueGc: 2650.0 },
] as const

// ---------------------------------------------------------------------------
// Pure Deterministic Helpers (Exported for Unit Testing)
// ---------------------------------------------------------------------------

function sanitizePositive(value: number): number {
  return Number.isFinite(value) && value > 0 ? round2(value) : 0
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function oppositeSide(side: CoinflipSide): CoinflipSide {
  return side === 'ct' ? 't' : 'ct'
}

/**
 * Computes transparent 1v1 coinflip odds from player vs rival staked values.
 * With `houseEdgePct = 0` (default), returns exact fair odds `playerVal / (playerVal + rivalVal)`.
 * Optional calibrated `houseEdgePct` (e.g. 2%) trims player chance proportionally.
 */
export function computeCoinflipOdds(
  playerValueGc: number,
  rivalValueGc: number,
  houseEdgePct = 0,
): CoinflipOddsResult {
  const safePlayer = sanitizePositive(playerValueGc)
  const safeRival = sanitizePositive(rivalValueGc)
  const totalPotGc = round2(safePlayer + safeRival)

  if (totalPotGc <= 0 || safePlayer <= 0 || safeRival <= 0) {
    const fallbackPlayer = safePlayer > 0 && safeRival <= 0 ? 1 : safePlayer <= 0 && safeRival > 0 ? 0 : 0.5
    return {
      playerValueGc: safePlayer,
      rivalValueGc: safeRival,
      totalPotGc,
      rawPlayerChance: fallbackPlayer,
      playerWinChance: fallbackPlayer,
      rivalWinChance: round2(1 - fallbackPlayer),
      playerWinPct: round2(fallbackPlayer * 100),
      rivalWinPct: round2((1 - fallbackPlayer) * 100),
      valueRatioDeltaPct: 0,
    }
  }

  const safeEdge = clamp(Number.isFinite(houseEdgePct) ? houseEdgePct : 0, 0, 15)
  const rawPlayerChance = safePlayer / totalPotGc
  const playerWinChance = clamp(rawPlayerChance * (1 - safeEdge / 100), 0.01, 0.99)
  const rivalWinChance = 1 - playerWinChance
  const playerWinPct = round2(playerWinChance * 100)
  const rivalWinPct = round2(100 - playerWinPct)
  const valueRatioDeltaPct = round2(((safeRival - safePlayer) / safePlayer) * 100)

  return {
    playerValueGc: safePlayer,
    rivalValueGc: safeRival,
    totalPotGc,
    rawPlayerChance,
    playerWinChance,
    rivalWinChance,
    playerWinPct,
    rivalWinPct,
    valueRatioDeltaPct,
  }
}

/**
 * Pure deterministic outcome resolver for 1v1 Skin Coinflip.
 */
export function resolveCoinflipOutcome(
  playerSide: CoinflipSide,
  playerValueGc: number,
  rivalValueGc: number,
  roll01: number,
  houseEdgePct = 0,
): CoinflipOutcomeResolution {
  const safeRoll = Number.isFinite(roll01) ? clamp(roll01, 0, 0.9999999999) : 0
  const odds = computeCoinflipOdds(playerValueGc, rivalValueGc, houseEdgePct)
  const playerWon = safeRoll < odds.playerWinChance
  const winningSide = playerWon ? playerSide : oppositeSide(playerSide)
  return {
    playerWon,
    winningSide,
    roll01: safeRoll,
    odds,
  }
}

function mintFloatInBand(wear: WearShort, minFloat: number, maxFloat: number, scope: string): number {
  const [bandLo, bandHi] = WEAR_BANDS[wear]
  const sLo = clamp(minFloat, 0, 0.9999)
  const sHi = clamp(maxFloat, sLo + 0.0001, 1)
  const lo = Math.max(sLo, bandLo)
  const hi = Math.min(sHi, bandHi)
  const raw = hi > lo ? nextRange(scope, lo, hi) : nextRange(scope, sLo, sHi)
  return Math.round(clamp(raw, 0, 0.999999) * 1_000_000) / 1_000_000
}

/**
 * Deterministically builds a rival CS2 skin loadout (1–3 skins) strictly within
 * `±tolerancePct` (default ±10%) of `playerStakeGc`.
 */
export function buildMatchedRivalLoadout(
  playerStakeGc: number,
  catalog: readonly ArmorySkinEntry[],
  scope: string,
  playerSide: CoinflipSide = 'ct',
  tolerancePct = DEFAULT_MATCH_TOLERANCE_PCT,
): MatchedRivalLoadout {
  const targetGc = Math.max(1, sanitizePositive(playerStakeGc) || 25)
  const safeTol = clamp(Number.isFinite(tolerancePct) ? tolerancePct : DEFAULT_MATCH_TOLERANCE_PCT, 1, 25)
  const minBound = round2(targetGc * (1 - safeTol / 100))
  const maxBound = round2(targetGc * (1 + safeTol / 100))
  const rivalSide = oppositeSide(playerSide)
  const profile = RIVAL_DUELISTS[nextInt(`${scope}:profile`, RIVAL_DUELISTS.length)]

  const pool =
    catalog.length > 0
      ? catalog
          .filter((s) => s.valueGc > 0 && s.itemKind !== 'sticker')
          .map((s) => ({
            id: s.id,
            name: s.name,
            weapon: s.weapon,
            image: s.image,
            rarity: s.rarity,
            color: s.isRare ? '#e4ae39' : s.color,
            isRare: s.isRare,
            wear: s.wear,
            minFloat: s.minFloat,
            maxFloat: s.maxFloat,
            valueGc: sanitizePositive(s.valueGc),
          }))
      : FALLBACK_COINFLIP_SKINS.map((s, idx) => ({
          id: `fb-cf-${idx}`,
          ...s,
          image: '',
        }))

  const toAsset = (
    src: (typeof pool)[number],
    idx: number,
    overrideValueGc?: number,
  ): CoinflipSkinAsset => {
    const floatValue = mintFloatInBand(
      src.wear,
      src.minFloat,
      src.maxFloat,
      `${scope}:float:${idx}`,
    )
    const patternSeed = nextInt(`${scope}:seed:${idx}`, 1000)
    const statTrak = !src.name.includes('Gloves') && nextFloat(`${scope}:st:${idx}`) < 0.14
    const val = overrideValueGc !== undefined ? round2(Math.max(0.5, overrideValueGc)) : src.valueGc
    return {
      id: `cf-rival-${idx}-${src.id}-${patternSeed}`,
      name: src.name,
      weapon: src.weapon,
      image: src.image,
      rarity: src.rarity,
      color: src.color,
      isRare: src.isRare,
      wear: src.wear,
      floatValue,
      statTrak,
      patternSeed,
      patternTag: detectPatternCallout(src.name, patternSeed),
      valueGc: val,
    }
  }

  let selectedSkins: CoinflipSkinAsset[] = []

  // 1. Prefer a natural 1-skin Buff163 match strictly inside [minBound, maxBound]
  const exactSingles = pool.filter((s) => s.valueGc >= minBound && s.valueGc <= maxBound)
  const preferMulti = nextFloat(`${scope}:multiPref`) < 0.42

  if (exactSingles.length > 0 && !preferMulti) {
    const chosen = exactSingles[nextInt(`${scope}:single`, exactSingles.length)]
    selectedSkins = [toAsset(chosen, 0)]
  }

  // 2. Try natural 2-skin pair summing inside [minBound, maxBound]
  if (selectedSkins.length === 0) {
    const underMax = pool.filter((s) => s.valueGc > 0 && s.valueGc < maxBound * 0.88)
    if (underMax.length >= 2) {
      const sampleLimit = Math.min(28, underMax.length)
      for (let attempt = 0; attempt < sampleLimit; attempt += 1) {
        const first = underMax[nextInt(`${scope}:pairA:${attempt}`, underMax.length)]
        const needMin = minBound - first.valueGc
        const needMax = maxBound - first.valueGc
        if (needMax <= 0) continue
        const partners = underMax.filter(
          (s) => s.valueGc >= needMin && s.valueGc <= needMax,
        )
        if (partners.length > 0) {
          const second = partners[nextInt(`${scope}:pairB:${attempt}`, partners.length)]
          selectedSkins = [toAsset(first, 0), toAsset(second, 1)]
          break
        }
      }
    }
  }

  // 3. Fallback to exact 1-skin match if multi-skin attempt didn't find a pair
  if (selectedSkins.length === 0 && exactSingles.length > 0) {
    const chosen = exactSingles[nextInt(`${scope}:singleFallback`, exactSingles.length)]
    selectedSkins = [toAsset(chosen, 0)]
  }

  // 4. Deterministic calibrated 1-2 skin fallback strictly inside ±tolerancePct
  if (selectedSkins.length === 0) {
    const sorted = [...pool].sort(
      (a, b) => Math.abs(a.valueGc - targetGc) - Math.abs(b.valueGc - targetGc),
    )
    const desiredTotal = round2(nextRange(`${scope}:calTotal`, minBound, maxBound))
    const primary = sorted[0]
    if (sorted.length >= 2 && desiredTotal >= 20 && nextFloat(`${scope}:split2`) < 0.45) {
      const shareA = round2(desiredTotal * nextRange(`${scope}:ratio`, 0.45, 0.65))
      const shareB = round2(Math.max(0.5, desiredTotal - shareA))
      selectedSkins = [toAsset(primary, 0, shareA), toAsset(sorted[1], 1, shareB)]
    } else {
      selectedSkins = [toAsset(primary, 0, desiredTotal)]
    }
  }

  const totalValueGc = round2(selectedSkins.reduce((sum, s) => sum + s.valueGc, 0))
  const deltaPct = round2(((totalValueGc - targetGc) / targetGc) * 100)
  const withinMatchBounds = Math.abs(deltaPct) <= safeTol + 0.05

  return {
    rivalName: profile.name,
    rivalTag: profile.tag,
    side: rivalSide,
    skins: selectedSkins,
    totalValueGc,
    deltaPct,
    withinMatchBounds,
  }
}

/**
 * Deterministically generates live open 1v1 rival Coinflip rooms across stake tiers.
 */
export function generateOpenCoinflipRooms(
  catalog: readonly ArmorySkinEntry[],
  scope: string,
  count = 6,
): CoinflipRoom[] {
  const safeCount = Math.max(1, Math.min(12, Math.floor(Number.isFinite(count) ? count : 6)))
  const tiers = [25, 75, 180, 420, 950, 2200, 3800, 5000]
  const rooms: CoinflipRoom[] = []

  for (let i = 0; i < safeCount; i += 1) {
    const baseTier = tiers[i % tiers.length]
    const jitteredStake = round2(baseTier * nextRange(`${scope}:tier:${i}`, 0.85, 1.18))
    const hostSide: CoinflipSide = nextFloat(`${scope}:side:${i}`) < 0.5 ? 'ct' : 't'
    const loadout = buildMatchedRivalLoadout(
      jitteredStake,
      catalog,
      `${scope}:room:${i}`,
      oppositeSide(hostSide),
      DEFAULT_MATCH_TOLERANCE_PCT,
    )
    rooms.push({
      id: `cf-room-${i + 1}-${Math.round(loadout.totalValueGc * 10)}`,
      hostName: loadout.rivalName,
      hostTag: loadout.rivalTag,
      hostSide,
      skins: loadout.skins,
      totalValueGc: loadout.totalValueGc,
      minJoinGc: round2(loadout.totalValueGc * 0.9),
      maxJoinGc: round2(loadout.totalValueGc * 1.1),
    })
  }

  return rooms
}

// ---------------------------------------------------------------------------
// Inventory & Asset Helpers
// ---------------------------------------------------------------------------

function dropValueGc(drop: CaseDrop): number {
  const val = Number(drop.value ?? (drop.meta as Record<string, unknown> | undefined)?.valueGc ?? 0)
  return sanitizePositive(val)
}

function dropImage(drop: CaseDrop): string {
  const meta = drop.meta as Record<string, unknown> | undefined
  return typeof meta?.image === 'string' ? meta.image : ''
}

function dropWearShort(drop: CaseDrop): WearShort {
  const meta = drop.meta as Record<string, unknown> | undefined
  const w = typeof meta?.wearShort === 'string' ? meta.wearShort : 'FT'
  if (w === 'FN' || w === 'MW' || w === 'FT' || w === 'WW' || w === 'BS') return w
  return 'FT'
}

function dropColor(drop: CaseDrop): string {
  const meta = drop.meta as Record<string, unknown> | undefined
  return typeof meta?.color === 'string' && meta.color.startsWith('#') ? meta.color : '#8847ff'
}

function dropFloatValue(drop: CaseDrop): number {
  const meta = drop.meta as Record<string, unknown> | undefined
  const f = Number(meta?.float)
  return Number.isFinite(f) && f >= 0 && f <= 1 ? f : 0.24
}

function isDropLocked(drop: CaseDrop): boolean {
  return Boolean((drop.meta as Record<string, unknown> | undefined)?.locked)
}

function caseDropToCoinflipSkin(drop: CaseDrop): CoinflipSkinAsset {
  const meta = drop.meta as Record<string, unknown> | undefined
  const name =
    typeof meta?.name === 'string' && meta.name.trim()
      ? meta.name.trim()
      : drop.label ?? 'CS2 Skin'
  return {
    id: drop.id,
    name,
    weapon: name.split('|')[0].replace(/^★\s*/, '').trim() || 'CS2',
    image: dropImage(drop),
    rarity: String(drop.rarity ?? meta?.rarity ?? 'Classified'),
    color: dropColor(drop),
    isRare: Boolean(meta?.isRare) || name.startsWith('★ '),
    wear: dropWearShort(drop),
    floatValue: dropFloatValue(drop),
    statTrak: Boolean(meta?.statTrak),
    patternSeed: Number.isFinite(Number(meta?.patternSeed)) ? Math.floor(Number(meta?.patternSeed)) : 318,
    patternTag: typeof meta?.patternTag === 'string' ? meta.patternTag : undefined,
    valueGc: dropValueGc(drop),
    sourceDropId: drop.id,
  }
}

function coinflipSkinToCaseDrop(
  skin: CoinflipSkinAsset,
  fairness: FairnessReceipt,
  idx: number,
): CaseDrop {
  const wearInfo = WEAR_META[skin.wear] ?? formatFloatWear(skin.floatValue)
  const rolled: RolledSkinDrop = {
    item: {
      id: skin.id,
      name: skin.name,
      image: skin.image,
      rarity: skin.rarity,
      color: skin.color,
      isRare: skin.isRare,
      minFloat: WEAR_BANDS[skin.wear][0],
      maxFloat: WEAR_BANDS[skin.wear][1],
      statTrak: skin.statTrak,
      medianValueGc: skin.valueGc,
      valueGc: skin.valueGc,
      wear: skin.wear,
    },
    name: skin.name,
    image: skin.image,
    rarity: skin.rarity,
    color: skin.color,
    isRare: skin.isRare,
    floatValue: skin.floatValue,
    wear: wearInfo.wear,
    wearShort: wearInfo.wearShort,
    wearBadgeColor: wearInfo.badgeColor,
    statTrak: skin.statTrak,
    patternSeed: skin.patternSeed,
    patternTag: skin.patternTag,
    valueGc: skin.valueGc,
    fairness: {
      ...fairness,
      nonce: fairness.nonce * 100 + idx,
    },
  }
  const drop = rolledDropToCaseDrop(rolled, 'skin-coinflip')
  drop.id = `drop-skin-coinflip-${fairness.nonce}-${idx}-${skin.patternSeed}-${Date.now()}`
  return drop
}

function buildWeaponFallbackSvg(rarityHex: string, label?: string): string {
  const safeHex = /^#[0-9a-fA-F]{3,8}$/.test(rarityHex) ? rarityHex : '#8847ff'
  const tag =
    (label ?? 'CS2')
      .replace(/[^a-zA-Z0-9★\- ]/g, '')
      .trim()
      .slice(0, 14) || 'CS2'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 84" width="120" height="84"><defs><radialGradient id="g" cx="50%" cy="42%" r="60%"><stop offset="0%" stop-color="${safeHex}" stop-opacity="0.35"/><stop offset="100%" stop-color="#0b141e" stop-opacity="0.96"/></radialGradient></defs><rect width="120" height="84" rx="10" fill="url(#g)" stroke="${safeHex}" stroke-opacity="0.55" stroke-width="1.5"/><path d="M18 47l14-8h34l9-6h18l9 5-4 6H80l-5 8h-9l2-8H44l-8 10h-9l4-10H20z" fill="${safeHex}" fill-opacity="0.28" stroke="${safeHex}" stroke-width="2" stroke-linejoin="round"/><text x="60" y="74" text-anchor="middle" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="8" font-weight="800" letter-spacing="0.8">${tag}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function handleSkinImageError(
  e: React.SyntheticEvent<HTMLImageElement>,
  rarityHex: string,
  label?: string,
) {
  const img = e.currentTarget
  if (img.dataset.fallbackApplied === '1') return
  img.dataset.fallbackApplied = '1'
  img.src = buildWeaponFallbackSvg(rarityHex, label)
}

// ---------------------------------------------------------------------------
// 3D-Feel Metallic CS2 Coin Canvas Renderer (with Specular & Electric Sparks)
// ---------------------------------------------------------------------------

interface CoinAnimFrame {
  flipAngleRad: number // 0 = CT face, Math.PI = T face
  liftPx: number // parabolic altitude during flip
  sparkBurst: number // 0..1 intensity of electric sparks
  settledSide: CoinflipSide | null
}

function drawMetallicCoinCanvas(
  canvas: HTMLCanvasElement,
  frame: CoinAnimFrame,
  idleSide: CoinflipSide,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const rect = canvas.getBoundingClientRect()
  const cssW = Math.max(210, Math.floor(rect.width || 260))
  const cssH = Math.max(210, Math.floor(rect.height || 260))
  const pxW = Math.round(cssW * dpr)
  const pxH = Math.round(cssH * dpr)
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW
    canvas.height = pxH
  }

  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, cssW, cssH)

  const cx = cssW / 2
  const baseCy = cssH * 0.52
  const coinR = Math.min(cssW, cssH) * 0.34
  const cy = baseCy - frame.liftPx

  const cosA = Math.cos(frame.flipAngleRad)
  const sinA = Math.sin(frame.flipAngleRad)
  const showingSide: CoinflipSide =
    frame.settledSide !== null
      ? frame.settledSide
      : cosA >= 0
        ? idleSide
        : oppositeSide(idleSide)

  const isCt = showingSide === 'ct'
  const primaryHex = isCt ? '#00e701' : '#f5c451'
  const rimDarkHex = isCt ? '#0a5e18' : '#78510d'
  const faceDarkHex = isCt ? '#071b10' : '#1b1507'

  // Ambient aura halo behind coin
  const aura = ctx.createRadialGradient(cx, cy, coinR * 0.25, cx, cy, coinR * 1.45)
  aura.addColorStop(0, isCt ? 'rgba(0, 231, 1, 0.28)' : 'rgba(245, 196, 81, 0.3)')
  aura.addColorStop(1, 'rgba(13, 17, 23, 0)')
  ctx.fillStyle = aura
  ctx.beginPath()
  ctx.arc(cx, cy, coinR * 1.45, 0, Math.PI * 2)
  ctx.fill()

  // Ground shadow (scales & softens with altitude)
  const shadowScale = clamp(1 - frame.liftPx / 120, 0.45, 1)
  ctx.save()
  ctx.translate(cx, baseCy + coinR + 12)
  ctx.scale(shadowScale, shadowScale * 0.24)
  const shGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, coinR)
  shGrad.addColorStop(0, 'rgba(0, 0, 0, 0.72)')
  shGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = shGrad
  ctx.beginPath()
  ctx.arc(0, 0, coinR, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // Deterministic electric sparks radiating during flip & impact slam
  if (frame.sparkBurst > 0.02) {
    const sparkCount = 16
    for (let i = 0; i < sparkCount; i += 1) {
      const baseAngle = (i / sparkCount) * Math.PI * 2 + frame.flipAngleRad * 0.25
      const wave = 0.65 + 0.35 * Math.sin(i * 2.7 + frame.flipAngleRad * 1.3)
      const innerD = coinR * (0.98 + (1 - frame.sparkBurst) * 0.15)
      const outerD = coinR * (1.12 + frame.sparkBurst * 0.42 * wave)
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(baseAngle) * innerD, cy + Math.sin(baseAngle) * innerD)
      ctx.lineTo(cx + Math.cos(baseAngle) * outerD, cy + Math.sin(baseAngle) * outerD)
      ctx.strokeStyle = i % 2 === 0 ? primaryHex : '#ffffff'
      ctx.globalAlpha = clamp(frame.sparkBurst * 0.9, 0, 1)
      ctx.lineWidth = i % 3 === 0 ? 2.4 : 1.4
      ctx.lineCap = 'round'
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  // 3D Coin Disc Projection
  const scaleY = Math.max(0.06, Math.abs(cosA))
  const edgeThickness = Math.max(2, Math.abs(sinA) * 14)

  ctx.save()
  ctx.translate(cx, cy)

  // Extruded metallic rim edge visible as the coin tilts
  const edgeOffsetY = sinA >= 0 ? edgeThickness * 0.5 : -edgeThickness * 0.5
  ctx.save()
  ctx.translate(0, edgeOffsetY)
  ctx.scale(1, scaleY)
  ctx.beginPath()
  ctx.arc(0, 0, coinR, 0, Math.PI * 2)
  ctx.fillStyle = rimDarkHex
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = primaryHex
  ctx.stroke()
  ctx.restore()

  // Main front metallic coin face
  ctx.save()
  ctx.scale(1, scaleY)

  // Outer milled rim
  const rimGrad = ctx.createLinearGradient(-coinR, -coinR, coinR, coinR)
  rimGrad.addColorStop(0, '#ffffff')
  rimGrad.addColorStop(0.22, primaryHex)
  rimGrad.addColorStop(0.55, rimDarkHex)
  rimGrad.addColorStop(0.85, primaryHex)
  rimGrad.addColorStop(1, '#fff9db')

  ctx.beginPath()
  ctx.arc(0, 0, coinR, 0, Math.PI * 2)
  ctx.fillStyle = rimGrad
  ctx.fill()

  // Inner brushed obsidian disc
  const innerR = coinR * 0.85
  const faceGrad = ctx.createRadialGradient(-innerR * 0.25, -innerR * 0.3, 4, 0, 0, innerR)
  faceGrad.addColorStop(0, isCt ? '#143322' : '#33260f')
  faceGrad.addColorStop(0.7, faceDarkHex)
  faceGrad.addColorStop(1, '#05080d')

  ctx.beginPath()
  ctx.arc(0, 0, innerR, 0, Math.PI * 2)
  ctx.fillStyle = faceGrad
  ctx.fill()

  // Tactical concentric reticle ring
  ctx.beginPath()
  ctx.arc(0, 0, innerR * 0.84, 0, Math.PI * 2)
  ctx.strokeStyle = `${primaryHex}66`
  ctx.lineWidth = 1.6
  ctx.setLineDash([5, 4])
  ctx.stroke()
  ctx.setLineDash([])

  // Engraved CT or T Emblem
  ctx.strokeStyle = primaryHex
  ctx.fillStyle = primaryHex
  ctx.lineWidth = 2.4

  if (isCt) {
    // CT Tactical Shield Crest
    ctx.beginPath()
    ctx.moveTo(0, -innerR * 0.56)
    ctx.lineTo(innerR * 0.42, -innerR * 0.34)
    ctx.lineTo(innerR * 0.36, innerR * 0.14)
    ctx.quadraticCurveTo(0, innerR * 0.54, 0, innerR * 0.56)
    ctx.quadraticCurveTo(0, innerR * 0.54, -innerR * 0.36, innerR * 0.14)
    ctx.lineTo(-innerR * 0.42, -innerR * 0.34)
    ctx.closePath()
    ctx.fillStyle = 'rgba(0, 231, 1, 0.14)'
    ctx.fill()
    ctx.stroke()
  } else {
    // T Star / Tactical Diamond Crest
    ctx.beginPath()
    const pts = 5
    for (let i = 0; i < pts * 2; i += 1) {
      const r = i % 2 === 0 ? innerR * 0.54 : innerR * 0.24
      const a = (i * Math.PI) / pts - Math.PI / 2
      const px = Math.cos(a) * r
      const py = Math.sin(a) * r
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fillStyle = 'rgba(245, 196, 81, 0.16)'
    ctx.fill()
    ctx.stroke()
  }

  // Bold metallic emblem typography
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `900 ${Math.round(coinR * 0.46)}px system-ui, -apple-system, sans-serif`
  ctx.fillStyle = '#ffffff'
  ctx.shadowColor = primaryHex
  ctx.shadowBlur = 10
  ctx.fillText(isCt ? 'CT' : 'T', 0, 2)
  ctx.shadowBlur = 0

  // Moving specular light reflection sweep across coin face
  const sweepPos = Math.sin(frame.flipAngleRad * 0.5) * coinR * 0.9
  const specGrad = ctx.createLinearGradient(
    sweepPos - coinR * 0.65,
    -coinR,
    sweepPos + coinR * 0.65,
    coinR,
  )
  specGrad.addColorStop(0, 'rgba(255,255,255,0)')
  specGrad.addColorStop(0.5, 'rgba(255,255,255,0.28)')
  specGrad.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.beginPath()
  ctx.arc(0, 0, coinR, 0, Math.PI * 2)
  ctx.fillStyle = specGrad
  ctx.fill()

  ctx.restore()
  ctx.restore()
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Main Component: SkinCoinflipGame
// ---------------------------------------------------------------------------

interface CoinflipSettlementState {
  won: boolean
  winningSide: CoinflipSide
  playerSide: CoinflipSide
  rivalName: string
  totalPotGc: number
  playerStakeGc: number
  odds: CoinflipOddsResult
  fairness: FairnessReceipt
  wonRivalDrops: CaseDrop[]
  wonRivalValueGc: number
  claimStatus: 'pending' | 'kept' | 'sold'
}

export function SkinCoinflipGame() {
  const balance = useWalletStore((s) => s.balance)
  const caseInventory = useWalletStore((s) => s.caseInventory)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const updateCaseInventory = useWalletStore((s) => s.updateCaseInventory)
  const recordContainerOpen = useWalletStore((s) => s.recordContainerOpen)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_COINFLIP_RTP_PCT, oddsMode)

  const [catalog, setCatalog] = useState<ArmorySkinEntry[]>([])
  const [loadingCatalog, setLoadingCatalog] = useState(true)

  const [viewMode, setViewMode] = useState<'create' | 'lobby'>('create')
  const [entryMode, setEntryMode] = useState<'skins' | 'ticket'>('ticket')
  const [playerSide, setPlayerSide] = useState<CoinflipSide>('ct')
  const [selectedDropIds, setSelectedDropIds] = useState<Set<string>>(new Set())
  const [gcStake, setGcStake] = useState<number>(100)

  const [matchSeed, setMatchSeed] = useState<number>(1)
  const [lobbySeed, setLobbySeed] = useState<number>(1)
  const [openRooms, setOpenRooms] = useState<CoinflipRoom[]>(() =>
    generateOpenCoinflipRooms([], 'skin-coinflip:lobby:1', 6),
  )
  const [activeLobbyRoom, setActiveLobbyRoom] = useState<CoinflipRoom | null>(null)

  const [flipping, setFlipping] = useState(false)
  const [animFrame, setAnimFrame] = useState<CoinAnimFrame>({
    flipAngleRad: 0,
    liftPx: 0,
    sparkBurst: 0,
    settledSide: null,
  })
  const [settlement, setSettlement] = useState<CoinflipSettlementState | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const flippingRef = useRef(false)

  const unlockedInventory = useMemo(
    () => caseInventory.filter((d) => !isDropLocked(d) && dropValueGc(d) > 0),
    [caseInventory],
  )

  const autoModeInit = useRef(false)
  useEffect(() => {
    if (autoModeInit.current) return
    autoModeInit.current = true
    if (unlockedInventory.length > 0) {
      setEntryMode('skins')
      setSelectedDropIds(new Set([unlockedInventory[0].id]))
    }
  }, [unlockedInventory])

  // Load real Buff163 CS2 skin catalog
  useEffect(() => {
    let mounted = true
    setLoadingCatalog(true)
    Promise.all([loadCsPricesIndex(), loadOfficialCases(), loadCustomCases()])
      .then(([pricesIndex, official, custom]) => {
        if (!mounted) return
        const armory = buildArmoryCatalog(pricesIndex, [...official, ...custom])
        setCatalog(armory)
        setOpenRooms(generateOpenCoinflipRooms(armory, 'skin-coinflip:lobby:loaded', 6))
        setLoadingCatalog(false)
      })
      .catch(() => {
        if (!mounted) return
        setLoadingCatalog(false)
      })
    return () => {
      mounted = false
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
    }
  }, [])

  // Keep selected drop IDs synced with unlocked Armory
  useEffect(() => {
    const validIds = new Set(unlockedInventory.map((d) => d.id))
    setSelectedDropIds((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (validIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [unlockedInventory])

  const selectedDrops = useMemo(
    () => unlockedInventory.filter((d) => selectedDropIds.has(d.id)),
    [unlockedInventory, selectedDropIds],
  )

  const selectedSkinsGc = useMemo(
    () => round2(selectedDrops.reduce((sum, d) => sum + dropValueGc(d), 0)),
    [selectedDrops],
  )

  const safeGcStake = useMemo(
    () => round2(clamp(gcStake, 0, Math.max(0, balance))),
    [gcStake, balance],
  )

  const playerStakeGc = entryMode === 'skins' ? selectedSkinsGc : safeGcStake
  const playerSkins = useMemo(
    () => (entryMode === 'skins' ? selectedDrops.map(caseDropToCoinflipSkin) : []),
    [entryMode, selectedDrops],
  )

  // Auto-matched rival loadout within ±10% of playerStakeGc (or selected Open Room)
  const matchedRival: MatchedRivalLoadout = useMemo(() => {
    if (activeLobbyRoom) {
      const target = Math.max(1, playerStakeGc || activeLobbyRoom.totalValueGc)
      const deltaPct = round2(((activeLobbyRoom.totalValueGc - target) / target) * 100)
      return {
        rivalName: activeLobbyRoom.hostName,
        rivalTag: activeLobbyRoom.hostTag,
        side: activeLobbyRoom.hostSide,
        skins: activeLobbyRoom.skins,
        totalValueGc: activeLobbyRoom.totalValueGc,
        deltaPct,
        withinMatchBounds: Math.abs(deltaPct) <= DEFAULT_MATCH_TOLERANCE_PCT + 0.05,
      }
    }
    return buildMatchedRivalLoadout(
      Math.max(10, playerStakeGc || 100),
      catalog,
      `skin-coinflip:match:${matchSeed}:${Math.round(playerStakeGc)}`,
      playerSide,
      DEFAULT_MATCH_TOLERANCE_PCT,
    )
  }, [activeLobbyRoom, catalog, matchSeed, playerSide, playerStakeGc])

  const effectivePlayerSide: CoinflipSide = activeLobbyRoom
    ? oppositeSide(activeLobbyRoom.hostSide)
    : playerSide

  // Strictly transparent odds (exact playerVal / (playerVal + rivalVal))
  const odds = useMemo(
    () => computeCoinflipOdds(playerStakeGc, matchedRival.totalValueGc, 0),
    [playerStakeGc, matchedRival.totalValueGc],
  )

  // Render 3D Metallic Coin Canvas
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    drawMetallicCoinCanvas(canvas, animFrame, effectivePlayerSide)
  }, [animFrame, effectivePlayerSide])

  useEffect(() => {
    const onResize = () => {
      const canvas = canvasRef.current
      if (!canvas) return
      drawMetallicCoinCanvas(canvas, animFrame, effectivePlayerSide)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [animFrame, effectivePlayerSide])

  const toggleSkinSelect = useCallback((dropId: string) => {
    if (flippingRef.current) return
    playSound('click')
    triggerHaptic('tap')
    setEntryMode('skins')
    setSelectedDropIds((prev) => {
      const next = new Set(prev)
      if (next.has(dropId)) {
        next.delete(dropId)
      } else if (next.size < MAX_COINFLIP_SKINS) {
        next.add(dropId)
      }
      return next
    })
  }, [])

  const handleJoinRoom = useCallback(
    (room: CoinflipRoom) => {
      if (flippingRef.current) return
      playSound('chip')
      triggerHaptic('tap')
      setActiveLobbyRoom(room)
      setPlayerSide(oppositeSide(room.hostSide))
      setSettlement(null)
      setAnimFrame({ flipAngleRad: 0, liftPx: 0, sparkBurst: 0, settledSide: null })

      // Automatically align GC ticket to room value if player is in ticket mode or has no matching skins
      const matchingSkin = unlockedInventory.find(
        (d) => dropValueGc(d) >= room.minJoinGc && dropValueGc(d) <= room.maxJoinGc,
      )
      if (matchingSkin) {
        setEntryMode('skins')
        setSelectedDropIds(new Set([matchingSkin.id]))
      } else {
        setEntryMode('ticket')
        setGcStake(round2(Math.min(balance, room.totalValueGc)))
      }
      setViewMode('create')
    },
    [balance, unlockedInventory],
  )

  const handleRefreshLobby = useCallback(() => {
    if (flippingRef.current) return
    playSound('click')
    triggerHaptic('tap')
    const next = lobbySeed + 1
    setLobbySeed(next)
    setOpenRooms(generateOpenCoinflipRooms(catalog, `skin-coinflip:lobby:${next}`, 6))
  }, [catalog, lobbySeed])

  const handleRematchRival = useCallback(() => {
    if (flippingRef.current) return
    playSound('click')
    triggerHaptic('tap')
    setActiveLobbyRoom(null)
    setMatchSeed((s) => s + 1)
    setSettlement(null)
    setAnimFrame({ flipAngleRad: 0, liftPx: 0, sparkBurst: 0, settledSide: null })
  }, [])

  const handleKeepWonSkins = useCallback(() => {
    if (!settlement || !settlement.won || settlement.claimStatus !== 'pending') return
    playSound('click')
    triggerHaptic('tap')
    setSettlement((prev) => (prev ? { ...prev, claimStatus: 'kept' } : prev))
  }, [settlement])

  const handleQuickSellWonSkins = useCallback(() => {
    if (!settlement || !settlement.won || settlement.claimStatus !== 'pending') return
    const wonIds = new Set(settlement.wonRivalDrops.map((d) => d.id))
    updateCaseInventory((inv) => inv.filter((item) => !wonIds.has(item.id)))
    creditReturn(settlement.wonRivalValueGc, GAME_SLUG, {
      action: 'quick-sell-coinflip-skins',
      count: settlement.wonRivalDrops.length,
      valueGc: settlement.wonRivalValueGc,
    })
    playSound('cashout')
    triggerHaptic('cashout')
    setSettlement((prev) => (prev ? { ...prev, claimStatus: 'sold' } : prev))
  }, [creditReturn, settlement, updateCaseInventory])

  const roomRangeValid = !activeLobbyRoom
    ? true
    : playerStakeGc >= activeLobbyRoom.minJoinGc - 0.05 &&
      playerStakeGc <= activeLobbyRoom.maxJoinGc + 0.05

  const canFlip =
    !flipping &&
    playerStakeGc > 0 &&
    matchedRival.totalValueGc > 0 &&
    roomRangeValid &&
    (entryMode === 'skins' ? selectedDrops.length >= 1 : safeGcStake > 0 && safeGcStake <= balance)

  const runCoinFlip = useCallback(() => {
    if (flippingRef.current || !canFlip) return

    const stakedDropsSnapshot = entryMode === 'skins' ? [...selectedDrops] : []
    const stakedDropIdsSnapshot = new Set(stakedDropsSnapshot.map((d) => d.id))
    const stakedGcAmount = entryMode === 'ticket' ? safeGcStake : 0

    if (entryMode === 'ticket') {
      if (!placeStake(stakedGcAmount, GAME_SLUG)) {
        playSound('lose')
        return
      }
    } else {
      updateCaseInventory((inv) => inv.filter((item) => !stakedDropIdsSnapshot.has(item.id)))
      setSelectedDropIds(new Set())
    }

    const receipt = nextRoll(GAME_SLUG)
    const outcome = resolveCoinflipOutcome(
      effectivePlayerSide,
      playerStakeGc,
      matchedRival.totalValueGc,
      receipt.roll,
      0,
    )

    setSettlement(null)
    setBigWin(null)
    flippingRef.current = true
    setFlipping(true)
    playSound('flip')
    triggerHaptic('spinKick')

    const totalHalfTurns = reducedMotion
      ? outcome.playerWon
        ? 2
        : 1
      : turboMode
        ? outcome.playerWon
          ? 6
          : 5
        : outcome.playerWon
          ? 12
          : 11

    const targetAngleRad = totalHalfTurns * Math.PI
    const durationMs = reducedMotion ? 420 : turboMode ? 1150 : 2550
    const startTs = performance.now()
    let lastHalfTurn = 0

    const animate = (now: number) => {
      const progress = Math.min(1, (now - startTs) / durationMs)
      const eased = 1 - Math.pow(1 - progress, 3)
      const angle = targetAngleRad * eased
      const liftPx = reducedMotion ? 0 : Math.sin(progress * Math.PI) * 44
      const sparkBurst =
        progress < 0.2
          ? 1 - progress / 0.2
          : progress > 0.86
            ? (progress - 0.86) / 0.14
            : 0.16 * (1 - progress)

      const halfTurn = Math.floor(angle / Math.PI)
      if (halfTurn > lastHalfTurn && progress < 0.96) {
        lastHalfTurn = halfTurn
        playSound('tick', { step: halfTurn % 6 })
      }

      setAnimFrame({
        flipAngleRad: angle,
        liftPx,
        sparkBurst,
        settledSide: progress >= 1 ? outcome.winningSide : null,
      })

      if (progress < 1) {
        rafRef.current = window.requestAnimationFrame(animate)
        return
      }

      rafRef.current = null
      const rivalSkinsSnapshot = [...matchedRival.skins]
      const wonRivalValueGc = round2(rivalSkinsSnapshot.reduce((s, sk) => s + sk.valueGc, 0))
      const wonMult = playerStakeGc > 0 ? round2(outcome.odds.totalPotGc / playerStakeGc) : 0

      let mintedDrops: CaseDrop[] = []
      if (outcome.playerWon) {
        mintedDrops = rivalSkinsSnapshot.map((sk, idx) => coinflipSkinToCaseDrop(sk, receipt, idx))
        updateCaseInventory((inv) => [...mintedDrops, ...stakedDropsSnapshot, ...inv])
        recordContainerOpen(playerStakeGc, mintedDrops)

        if (stakedGcAmount > 0) {
          creditReturn(stakedGcAmount, GAME_SLUG, {
            action: 'coinflip-ticket-return',
            side: effectivePlayerSide,
            winningSide: outcome.winningSide,
            multiplier: wonMult,
          })
        }

        if (outcome.odds.totalPotGc >= 500 || wonMult >= getBigWinThreshold('coinflip')) {
          playSound('bigwin')
          triggerHaptic('bigWin')
          confetti({ particleCount: 110, spread: 80, origin: { y: 0.5 } })
          setBigWin({
            amount: outcome.odds.totalPotGc,
            multiplier: wonMult,
            hitContext: `${outcome.winningSide.toUpperCase()} SIDE COINFLIP VICTORY`,
            hitSubdetail: `Beat ${matchedRival.rivalName} · +${mintedDrops.length} CS2 Skins`,
          })
        } else {
          playSound('win')
          triggerHaptic('win')
          confetti({ particleCount: 60, spread: 64, origin: { y: 0.55 } })
        }
      } else {
        playSound('lose')
        triggerHaptic('mineBoom')
      }

      setSettlement({
        won: outcome.playerWon,
        winningSide: outcome.winningSide,
        playerSide: effectivePlayerSide,
        rivalName: matchedRival.rivalName,
        totalPotGc: outcome.odds.totalPotGc,
        playerStakeGc,
        odds: outcome.odds,
        fairness: receipt,
        wonRivalDrops: mintedDrops,
        wonRivalValueGc,
        claimStatus: 'pending',
      })

      const betResult: BetResult = {
        id: `skin-coinflip-${receipt.nonce}-${Date.now()}`,
        game: GAME_SLUG,
        stake: playerStakeGc,
        payout: outcome.playerWon ? outcome.odds.totalPotGc : 0,
        net: round2((outcome.playerWon ? outcome.odds.totalPotGc : 0) - playerStakeGc),
        multiplier: outcome.playerWon ? wonMult : 0,
        won: outcome.playerWon,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: {
          playerSide: effectivePlayerSide,
          winningSide: outcome.winningSide,
          rivalName: matchedRival.rivalName,
          playerWinPct: outcome.odds.playerWinPct,
          totalPotGc: outcome.odds.totalPotGc,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 15))

      // If this was a joined lobby room, replace it cleanly after settlement
      if (activeLobbyRoom) {
        const joinedId = activeLobbyRoom.id
        setOpenRooms((prev) => prev.filter((r) => r.id !== joinedId))
      }

      flippingRef.current = false
      setFlipping(false)
    }

    rafRef.current = window.requestAnimationFrame(animate)
  }, [
    activeLobbyRoom,
    canFlip,
    creditReturn,
    effectivePlayerSide,
    entryMode,
    matchedRival.rivalName,
    matchedRival.skins,
    matchedRival.totalValueGc,
    placeStake,
    playerStakeGc,
    recordContainerOpen,
    reducedMotion,
    safeGcStake,
    selectedDrops,
    turboMode,
    updateCaseInventory,
  ])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (settlement && !flipping) {
      handleRematchRival()
      return
    }
    if (canFlip) runCoinFlip()
  }, Boolean(bigWin) || canFlip || Boolean(settlement && !flipping))

  const playerSideMeta = SIDE_META[effectivePlayerSide]
  const rivalSideMeta = SIDE_META[matchedRival.side]

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock activeRound={flipping} results={results}>
      <div className="flex w-full min-w-0 flex-col gap-3 overflow-x-clip text-slate-100">
        {/* TOP HEADER + CREATE / OPEN LOBBY TOGGLE */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#00e701]/25 bg-gradient-to-r from-[#0b131d] via-[#101824] to-[#1a150b] p-3 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#f5c451]/45 bg-gradient-to-br from-[#00e701]/20 to-[#f5c451]/25 text-[#f5c451] shadow-[0_0_16px_rgba(245,196,81,0.22)]">
              <Swords className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate text-sm font-black tracking-tight text-white sm:text-base">
                  CS2 Skin Coinflip 1v1
                </h2>
                <span className="rounded-full border border-[#00e701]/45 bg-[#00e701]/15 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-[#00e701]">
                  {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
                </span>
              </div>
              <p className="text-[11px] font-medium text-slate-400">
                1v1 ±10% matched CS2 skin duel · CT Emerald vs T Gold · Provably-fair flip
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0a1018] p-1">
            <button
              type="button"
              disabled={flipping}
              onClick={() => {
                playSound('click')
                setViewMode('create')
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-black transition ${
                viewMode === 'create'
                  ? 'bg-[#00e701] text-[#04180b]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Create Match
            </button>
            <button
              type="button"
              disabled={flipping}
              onClick={() => {
                playSound('click')
                setViewMode('lobby')
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-black transition ${
                viewMode === 'lobby'
                  ? 'bg-[#f5c451] text-[#171103]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Open Rooms ({openRooms.length})</span>
            </button>
          </div>
        </div>

        {/* LIVE OPEN 1v1 RIVAL ROOMS LOBBY */}
        {viewMode === 'lobby' ? (
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-white">
                  Open 1v1 Rival Coinflip Rooms
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Join any rival room within ±10% of their staked Buff163 CS2 loadout
                </p>
              </div>
              <button
                type="button"
                disabled={flipping}
                onClick={handleRefreshLobby}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-[var(--bg-canvas)] px-3 text-xs font-extrabold text-slate-200 hover:border-[#00e701]/50 hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingCatalog ? 'animate-spin text-[#00e701]' : ''}`} />
                Refresh Lobby
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
              {openRooms.map((room) => {
                const hostMeta = SIDE_META[room.hostSide]
                const joinMeta = SIDE_META[oppositeSide(room.hostSide)]
                return (
                  <div
                    key={room.id}
                    className="flex flex-col justify-between gap-2.5 rounded-2xl border border-white/10 bg-[var(--bg-canvas)] p-3 transition hover:border-white/25"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border text-[11px] font-black ${hostMeta.borderClass} ${hostMeta.bgClass} ${hostMeta.textClass}`}
                        >
                          {room.hostSide.toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-black text-white">{room.hostName}</p>
                          <span className="text-[10px] font-bold text-slate-400">
                            {room.hostTag} · {room.skins.length} Skin{room.skins.length === 1 ? '' : 's'}
                          </span>
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <span className="block text-sm font-black text-[#f5c451]">
                          {formatCredits(room.totalValueGc)}
                        </span>
                        <span className="block text-[9.5px] font-bold text-slate-400">
                          Join {formatCredits(room.minJoinGc)}–{formatCredits(room.maxJoinGc)}
                        </span>
                      </div>
                    </div>

                    <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto">
                      {room.skins.map((skin) => (
                        <div
                          key={skin.id}
                          style={{ borderColor: `${skin.color}66`, backgroundColor: `${skin.color}14` }}
                          className="flex shrink-0 items-center gap-1.5 rounded-lg border px-1.5 py-1"
                        >
                          <img
                            src={skin.image || buildWeaponFallbackSvg(skin.color, skin.name)}
                            alt=""
                            loading="lazy"
                            onError={(e) => handleSkinImageError(e, skin.color, skin.name)}
                            className="h-7 w-10 shrink-0 object-contain"
                          />
                          <div className="leading-tight">
                            <span className="block max-w-[100px] truncate text-[9.5px] font-extrabold text-white">
                              {skin.name}
                            </span>
                            <span className="text-[9px] font-black text-[#00e701] tabular-nums">
                              {skin.wear} · {formatCredits(skin.valueGc)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleJoinRoom(room)}
                      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#00e701]/50 bg-[#00e701]/15 text-xs font-black text-[#00e701] transition hover:bg-[#00e701] hover:text-[#04180b]"
                    >
                      <Swords className="h-3.5 w-3.5" />
                      Join as {joinMeta.shortLabel}
                    </button>
                  </div>
                )
              })}
            </div>
          </section>
        ) : (
          /* CREATE MATCH & 1v1 DUEL ARENA */
          <div className="grid w-full min-w-0 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,0.92fr)_minmax(320px,1.35fr)]">
            {/* LEFT PANEL: Stake 1-3 Skins or GC + CT/T Side Picker */}
            <section className="order-3 flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 xl:order-1">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                <div>
                  <h3 className="text-xs font-black uppercase tracking-wider text-white">
                    {activeLobbyRoom ? `Joined ${activeLobbyRoom.hostName}'s Room` : 'Configure 1v1 Stake'}
                  </h3>
                  <p className="text-[10px] text-[var(--text-muted)]">
                    {activeLobbyRoom
                      ? `Match ${formatCredits(activeLobbyRoom.minJoinGc)} – ${formatCredits(activeLobbyRoom.maxJoinGc)} (±10%)`
                      : 'Select 1–3 Armory skins or Virtual GC'}
                  </p>
                </div>
                {activeLobbyRoom ? (
                  <button
                    type="button"
                    disabled={flipping}
                    onClick={() => setActiveLobbyRoom(null)}
                    className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-2 py-1 text-[10px] font-black text-rose-300"
                  >
                    Leave Room
                  </button>
                ) : (
                  <span className="rounded-md bg-[#00e701]/15 px-2 py-0.5 text-[11px] font-black text-[#00e701] tabular-nums">
                    {formatCredits(playerStakeGc)}
                  </span>
                )}
              </div>

              {/* Pick Side: CT (Emerald) vs T (Gold) */}
              <div className="mt-2.5">
                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Choose Side
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(['ct', 't'] as const).map((side) => {
                    const meta = SIDE_META[side]
                    const active = effectivePlayerSide === side
                    return (
                      <button
                        key={side}
                        type="button"
                        disabled={flipping || Boolean(activeLobbyRoom)}
                        onClick={() => {
                          playSound('click')
                          triggerHaptic('tap')
                          setPlayerSide(side)
                          setAnimFrame({ flipAngleRad: 0, liftPx: 0, sparkBurst: 0, settledSide: null })
                        }}
                        className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-black transition disabled:opacity-55 ${
                          active
                            ? `${meta.borderClass} ${meta.bgClass} text-white`
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {side === 'ct' ? (
                          <Shield className="h-4 w-4 text-[#00e701]" />
                        ) : (
                          <Flame className="h-4 w-4 text-[#f5c451]" />
                        )}
                        <span>{meta.shortLabel}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Entry Mode Tabs */}
              <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
                <button
                  type="button"
                  disabled={flipping}
                  onClick={() => {
                    playSound('click')
                    setEntryMode('skins')
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-black transition ${
                    entryMode === 'skins'
                      ? 'bg-[#00e701] text-[#04180b]'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  <Package className="h-3.5 w-3.5" />
                  <span>My Skins ({unlockedInventory.length})</span>
                </button>
                <button
                  type="button"
                  disabled={flipping}
                  onClick={() => {
                    playSound('click')
                    setEntryMode('ticket')
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-black transition ${
                    entryMode === 'ticket'
                      ? 'bg-[#00e701] text-[#04180b]'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  <Ticket className="h-3.5 w-3.5" />
                  <span>GC Stake</span>
                </button>
              </div>

              {entryMode === 'ticket' ? (
                <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1 font-bold text-slate-300">
                      <Coins className="h-3.5 w-3.5 text-[#f5c451]" />
                      Virtual GC Entry
                    </span>
                    <strong className="font-mono text-xs font-black text-[#00e701] tabular-nums">
                      {formatCredits(safeGcStake)}
                    </strong>
                  </div>

                  <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                    {COINFLIP_GC_PRESETS.map((preset) => {
                      const active = Math.abs(safeGcStake - preset) < 0.01
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={flipping || preset > balance}
                          onClick={() => {
                            playSound('chip')
                            triggerHaptic('tap')
                            setGcStake(preset)
                          }}
                          className={`rounded-lg border py-1.5 text-[11px] font-black tabular-nums transition disabled:opacity-35 ${
                            active
                              ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                              : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-300 hover:text-white'
                          }`}
                        >
                          {preset >= 1000 ? `${preset / 1000}K GC` : `${preset} GC`}
                        </button>
                      )
                    })}
                  </div>

                  <input
                    type="range"
                    aria-label="Coinflip Virtual GC stake"
                    min={10}
                    max={Math.max(25, Math.min(5000, Math.floor(balance)))}
                    step={5}
                    disabled={flipping || balance < 10}
                    value={Math.min(5000, safeGcStake)}
                    onChange={(e) => setGcStake(Number(e.target.value))}
                    className="mt-3 w-full accent-[#00e701]"
                  />

                  <div className="mt-2 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span>Balance: {formatCredits(balance)}</span>
                    <span>Rival Auto-Match: ±10%</span>
                  </div>
                </div>
              ) : (
                <div className="mt-2.5 flex flex-1 flex-col">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-300">
                      Selected {selectedDrops.length}/{MAX_COINFLIP_SKINS} Skins
                    </span>
                    {selectedDropIds.size > 0 && (
                      <button
                        type="button"
                        disabled={flipping}
                        onClick={() => setSelectedDropIds(new Set())}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-400 hover:underline"
                      >
                        <Trash2 className="h-3 w-3" /> Clear
                      </button>
                    )}
                  </div>

                  <div className="max-h-[290px] flex-1 space-y-1.5 overflow-y-auto pr-1">
                    {unlockedInventory.length === 0 ? (
                      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 px-3 py-7 text-center">
                        <Package className="h-6 w-6 text-[var(--text-muted)]" />
                        <p className="mt-2 text-xs font-bold text-slate-200">No Unlocked CS2 Skins</p>
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                          Flip with a Virtual GC stake or unbox skins first.
                        </p>
                        <div className="mt-3 flex gap-2">
                          <button
                            type="button"
                            onClick={() => setEntryMode('ticket')}
                            className="rounded-lg bg-[#00e701] px-3 py-1.5 text-[11px] font-black text-[#04180b]"
                          >
                            Use GC Stake
                          </button>
                          <Link
                            to="/cases"
                            className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-extrabold text-white"
                          >
                            Cases
                          </Link>
                        </div>
                      </div>
                    ) : (
                      caseInventory.map((drop) => {
                        const locked = isDropLocked(drop)
                        const val = dropValueGc(drop)
                        if (val <= 0) return null
                        const selected = selectedDropIds.has(drop.id)
                        const accent = dropColor(drop)
                        const wear = dropWearShort(drop)
                        const img = dropImage(drop)
                        const atLimit = !selected && selectedDropIds.size >= MAX_COINFLIP_SKINS
                        return (
                          <button
                            key={drop.id}
                            type="button"
                            disabled={flipping || locked || atLimit}
                            onClick={() => toggleSkinSelect(drop.id)}
                            className={`flex w-full items-center gap-2 rounded-xl border p-2 text-left transition disabled:opacity-45 ${
                              selected
                                ? 'border-[#00e701] bg-[#00e701]/12'
                                : 'border-[var(--border)] bg-[var(--bg-canvas)] hover:border-white/25'
                            }`}
                          >
                            <div
                              className="relative grid h-11 w-14 shrink-0 place-items-center rounded-lg bg-[#0a0f16]"
                              style={{ borderBottom: `2px solid ${accent}` }}
                            >
                              <img
                                src={img || buildWeaponFallbackSvg(accent, drop.label)}
                                alt=""
                                onError={(e) => handleSkinImageError(e, accent, drop.label)}
                                className="max-h-9 max-w-12 object-contain"
                              />
                              {selected && (
                                <span className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-[#00e701] text-[#04180b]">
                                  <Check className="h-2.5 w-2.5 stroke-[3]" />
                                </span>
                              )}
                              {locked && (
                                <span className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-amber-400 text-slate-950">
                                  <Lock className="h-2.5 w-2.5" />
                                </span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[11px] font-bold text-white">
                                {drop.label ?? 'CS2 Skin'}
                              </p>
                              <div className="mt-0.5 flex items-center justify-between gap-1">
                                <span className="rounded bg-white/10 px-1 py-0.5 text-[9px] font-extrabold text-slate-300">
                                  {locked ? 'LOCKED' : wear}
                                </span>
                                <span className="text-[11px] font-black text-[#00e701] tabular-nums">
                                  {formatCredits(val)}
                                </span>
                              </div>
                            </div>
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* CENTER/RIGHT STAGE: 1v1 Duel Face-Off + 3D Metallic Canvas Coin */}
            <section className="order-1 flex min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_50%_32%,rgba(0,231,1,0.11),#0b1118_70%)] p-3 sm:p-4 xl:order-2">
              {/* Transparent Odds Telemetry Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0d141f]/90 px-3 py-2 text-xs tabular-nums">
                <span className={`font-black ${playerSideMeta.textClass}`}>
                  YOU ({effectivePlayerSide.toUpperCase()}): {odds.playerWinPct.toFixed(2)}%
                </span>
                <span className="rounded-full border border-white/12 bg-white/5 px-2.5 py-0.5 font-mono text-[11px] font-black text-white">
                  POT {formatCredits(odds.totalPotGc)}
                </span>
                <span className={`font-black ${rivalSideMeta.textClass}`}>
                  {matchedRival.rivalName} ({matchedRival.side.toUpperCase()}): {odds.rivalWinPct.toFixed(2)}%
                </span>
              </div>

              {/* 1v1 Duel Stage: Player Card | 3D Coin Canvas | Rival Card */}
              <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[minmax(0,1fr)_220px_minmax(0,1fr)]">
                {/* Player Side Card */}
                <div
                  className={`flex min-w-0 flex-col gap-2 rounded-2xl border p-3 transition ${
                    settlement && !flipping && settlement.won
                      ? 'border-[#00e701] bg-[#00e701]/12 shadow-[0_0_24px_rgba(0,231,1,0.25)]'
                      : `${playerSideMeta.borderClass}/45 bg-[#0e1622]/90`
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-black uppercase ${playerSideMeta.borderClass} ${playerSideMeta.bgClass} ${playerSideMeta.textClass}`}
                      >
                        {effectivePlayerSide.toUpperCase()}
                      </span>
                      <span className="text-xs font-black text-white">You</span>
                      {settlement && !flipping && settlement.won && (
                        <Crown className="h-3.5 w-3.5 text-[#f5c451]" />
                      )}
                    </div>
                    <span className="font-mono text-xs font-black text-[#00e701] tabular-nums">
                      {formatCredits(playerStakeGc)}
                    </span>
                  </div>

                  <div className="min-h-[82px] space-y-1.5">
                    {playerSkins.length > 0 ? (
                      playerSkins.map((sk) => (
                        <div
                          key={sk.id}
                          style={{ borderColor: `${sk.color}55` }}
                          className="flex items-center gap-2 rounded-lg border bg-[#090f17] p-1.5"
                        >
                          <img
                            src={sk.image || buildWeaponFallbackSvg(sk.color, sk.name)}
                            alt=""
                            onError={(e) => handleSkinImageError(e, sk.color, sk.name)}
                            className="h-8 w-11 shrink-0 object-contain"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[10px] font-extrabold text-white">{sk.name}</p>
                            <span className="text-[9.5px] font-black text-[#00e701] tabular-nums">
                              {sk.wear} · {formatCredits(sk.valueGc)}
                            </span>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="flex h-[82px] flex-col items-center justify-center rounded-lg border border-dashed border-[#00e701]/35 bg-[#00e701]/[0.06] p-2 text-center">
                        <Ticket className="h-4 w-4 text-[#00e701]" />
                        <span className="mt-1 text-[10.5px] font-black text-white">
                          Virtual GC Stake
                        </span>
                        <span className="font-mono text-[10px] font-bold text-[#00e701] tabular-nums">
                          {formatCredits(playerStakeGc)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Center 3D Metallic CS2 Coin Canvas */}
                <div className="relative mx-auto flex h-[220px] w-[220px] items-center justify-center">
                  <canvas
                    ref={canvasRef}
                    aria-label="CS2 Metallic Coin Flip"
                    className="h-full w-full"
                  />
                </div>

                {/* Rival Auto-Matched Card (±10%) */}
                <div
                  className={`flex min-w-0 flex-col gap-2 rounded-2xl border p-3 transition ${
                    settlement && !flipping && !settlement.won
                      ? 'border-[#f5c451] bg-[#f5c451]/12 shadow-[0_0_24px_rgba(245,196,81,0.25)]'
                      : `${rivalSideMeta.borderClass}/45 bg-[#0e1622]/90`
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-black uppercase ${rivalSideMeta.borderClass} ${rivalSideMeta.bgClass} ${rivalSideMeta.textClass}`}
                      >
                        {matchedRival.side.toUpperCase()}
                      </span>
                      <span className="truncate text-xs font-black text-white">
                        {matchedRival.rivalName}
                      </span>
                      {settlement && !flipping && !settlement.won && (
                        <Crown className="h-3.5 w-3.5 shrink-0 text-[#f5c451]" />
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-xs font-black text-[#f5c451] tabular-nums">
                      {formatCredits(matchedRival.totalValueGc)}
                    </span>
                  </div>

                  <div className="min-h-[82px] space-y-1.5">
                    {matchedRival.skins.map((sk) => (
                      <div
                        key={sk.id}
                        style={{ borderColor: `${sk.color}55` }}
                        className="flex items-center gap-2 rounded-lg border bg-[#090f17] p-1.5"
                      >
                        <img
                          src={sk.image || buildWeaponFallbackSvg(sk.color, sk.name)}
                          alt=""
                          onError={(e) => handleSkinImageError(e, sk.color, sk.name)}
                          className="h-8 w-11 shrink-0 object-contain"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[10px] font-extrabold text-white">
                            {sk.statTrak ? 'ST™ ' : ''}
                            {sk.name}
                          </p>
                          <span className="text-[9.5px] font-black text-[#f5c451] tabular-nums">
                            {sk.wear} · {formatCredits(sk.valueGc)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>
                      Match Δ: {matchedRival.deltaPct >= 0 ? '+' : ''}
                      {matchedRival.deltaPct.toFixed(1)}%
                    </span>
                    {!activeLobbyRoom && (
                      <button
                        type="button"
                        disabled={flipping}
                        onClick={handleRematchRival}
                        className="font-bold text-slate-300 hover:text-white disabled:opacity-40"
                      >
                        Re-Roll Rival ↻
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Desktop Flip CTA */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={!canFlip}
                  onClick={runCoinFlip}
                  className="gampo-cta-primary hidden w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black uppercase tracking-wider md:flex"
                >
                  <Swords className="h-4 w-4" />
                  {flipping
                    ? 'Flipping Metallic CS2 Coin…'
                    : !roomRangeValid
                      ? 'Adjust Stake to ±10% Room Band'
                      : `Flip Coin (${odds.playerWinPct.toFixed(1)}% Win · Pot ${formatCredits(odds.totalPotGc)})`}
                </button>

                {/* Reserved-Height Inline Settlement & Claim Panel (Zero Layout Drift) */}
                <div className="min-h-[106px]">
                  {settlement && !flipping ? (
                    <div
                      className={`rounded-xl border p-3 text-xs ${
                        settlement.won
                          ? 'border-[#00e701]/65 bg-[#00e701]/12'
                          : 'border-rose-500/55 bg-rose-500/12'
                      }`}
                    >
                      {settlement.won ? (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-black text-[#00e701]">
                              <Trophy className="h-4 w-4" />
                              {settlement.winningSide.toUpperCase()} WON! +{settlement.wonRivalDrops.length} Rival Skin
                              {settlement.wonRivalDrops.length === 1 ? '' : 's'}
                            </span>
                            <span className="font-mono text-[10px] text-slate-300 tabular-nums">
                              Roll {(settlement.fairness.roll * 100).toFixed(2)} &lt;{' '}
                              {settlement.odds.playerWinPct.toFixed(2)} · Nonce #{settlement.fairness.nonce}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            <button
                              type="button"
                              disabled={settlement.claimStatus !== 'pending'}
                              onClick={handleKeepWonSkins}
                              className="flex items-center justify-center gap-1.5 rounded-lg border border-[#00e701]/50 bg-[#0d151e] py-2 text-[11px] font-black text-[#00e701] transition hover:bg-[#00e701]/15 disabled:opacity-65"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              {settlement.claimStatus === 'kept'
                                ? 'Kept in Inventory ✓'
                                : settlement.claimStatus === 'sold'
                                  ? 'Sold for Virtual GC'
                                  : 'Keep in Inventory'}
                            </button>
                            <button
                              type="button"
                              disabled={settlement.claimStatus !== 'pending'}
                              onClick={handleQuickSellWonSkins}
                              className="flex items-center justify-center gap-1.5 rounded-lg border border-[#f5c451]/60 bg-[#f5c451]/20 py-2 text-[11px] font-black text-[#f5c451] transition hover:bg-[#f5c451]/30 disabled:opacity-45"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              Quick-Sell Won Skins (+{formatCredits(settlement.wonRivalValueGc)})
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-1.5 py-2 text-center">
                          <p className="font-black text-rose-300">
                            Coin landed {settlement.winningSide.toUpperCase()} — {settlement.rivalName} claimed the{' '}
                            {formatCredits(settlement.totalPotGc)} pot
                          </p>
                          <p className="font-mono text-[10px] text-slate-400 tabular-nums">
                            Roll {(settlement.fairness.roll * 100).toFixed(2)} vs{' '}
                            {settlement.odds.playerWinPct.toFixed(2)}% · Nonce #{settlement.fairness.nonce}
                          </p>
                          <button
                            type="button"
                            onClick={handleRematchRival}
                            className="mt-1 rounded-lg border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-extrabold text-white hover:bg-white/15"
                          >
                            New 1v1 Match
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex min-h-[106px] flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/55 px-3 text-center">
                      <p className="text-xs font-bold text-slate-300">
                        {flipping
                          ? 'Provably-fair coin in flight — awaiting metallic slam…'
                          : 'Pick CT Emerald or T Gold and flip against your ±10% matched rival'}
                      </p>
                      <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">
                        Exact Fair Odds:{' '}
                        <strong className="text-[#00e701] tabular-nums">
                          {odds.playerWinPct.toFixed(2)}%
                        </strong>{' '}
                        · Win Return:{' '}
                        <strong className="text-[#f5c451] tabular-nums">
                          {formatCredits(odds.totalPotGc)} (
                          {playerStakeGc > 0 ? formatMultiplier(odds.totalPotGc / playerStakeGc) : '—'})
                        </strong>
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* STICKY MOBILE THUMB-DOCK (< md) */}
            <div
              data-mobile-thumb-bar="skin-coinflip-actions"
              className="order-2 sticky bottom-0 z-30 flex flex-col gap-1.5 rounded-2xl border border-[#00e701]/35 bg-[#0a121b]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.75)] backdrop-blur-md md:hidden"
            >
              <div className="grid grid-cols-2 gap-1.5">
                {(['ct', 't'] as const).map((side) => {
                  const meta = SIDE_META[side]
                  const active = effectivePlayerSide === side
                  return (
                    <button
                      key={`mob-${side}`}
                      type="button"
                      disabled={flipping || Boolean(activeLobbyRoom)}
                      onClick={() => {
                        playSound('click')
                        triggerHaptic('tap')
                        setPlayerSide(side)
                      }}
                      className={`h-8 rounded-lg border text-[11px] font-black transition disabled:opacity-45 ${
                        active
                          ? `${meta.borderClass} ${meta.bgClass} text-white`
                          : 'border-white/12 bg-black/45 text-slate-300'
                      }`}
                    >
                      {meta.shortLabel}
                    </button>
                  )
                })}
              </div>

              <button
                type="button"
                disabled={!canFlip}
                onClick={runCoinFlip}
                className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-black uppercase tracking-wider active:scale-[0.98]"
              >
                <Zap className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  {flipping
                    ? 'Flipping Coin…'
                    : `Flip ${effectivePlayerSide.toUpperCase()} · ${formatCredits(playerStakeGc)} (${odds.playerWinPct.toFixed(1)}%)`}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="skin-coinflip"
        gameTitle="CS2 Skin Coinflip"
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default SkinCoinflipGame
