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
  ShieldCheck,
  Sparkles,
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
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'

// ---------------------------------------------------------------------------
// Constants & Exported Types
// ---------------------------------------------------------------------------

const GAME_SLUG = 'skin-jackpot' as GameSlug
const BASE_JACKPOT_RTP_PCT = 96.5
const MAX_SELECTED_SKINS = 5
const TWO_PI = Math.PI * 2

export const JACKPOT_GC_PRESETS = [25, 100, 250, 500, 1000, 2500, 5000] as const

export const JACKPOT_SLICE_COLORS = [
  '#00e701', // Player: Neon Emerald
  '#38bdf8', // Rival 1: Electric Cyan
  '#f5c451', // Rival 2: Champagne Gold
  '#ec4899', // Rival 3: Cyber Magenta
  '#a855f7', // Rival 4: Ultraviolet
  '#fb7185', // Rival 5: Crimson Rose
  '#2dd4bf', // Rival 6: Jade Teal
  '#fb923c', // Rival 7: Ember Orange
] as const

const RIVAL_HANDLES = [
  { name: 'MirageKing', tag: 'AWP' },
  { name: 'NukeSniper', tag: 'IGL' },
  { name: 'InfernoAce', tag: 'PRO' },
  { name: 'DustValkyrie', tag: 'MVP' },
  { name: 'AnubisGhost', tag: 'CLUTCH' },
  { name: 'VertigoWolf', tag: 'ENTRY' },
  { name: 'OverpassRex', tag: 'LURK' },
  { name: 'AncientNova', tag: 'RIFLE' },
  { name: 'TrainReaper', tag: 'ACE' },
] as const

export interface JackpotSkinItem {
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

export interface JackpotContender {
  id: string
  name: string
  tag: string
  isPlayer: boolean
  colorHex: string
  skins: JackpotSkinItem[]
  gcTicketValue: number
  totalValueGc: number
}

export interface JackpotWheelSegment {
  contenderId: string
  name: string
  isPlayer: boolean
  colorHex: string
  valueGc: number
  sharePct: number
  startPct: number
  endPct: number
  startRad: number
  endRad: number
  startTicket: number
  endTicket: number
}

export interface JackpotWinnerResolution {
  winner: JackpotContender | null
  winnerSegment: JackpotWheelSegment | null
  segments: JackpotWheelSegment[]
  totalPotGc: number
  totalTickets: number
  winningTicket: number
  roll01: number
  winningRollPct: number
  playerWinChancePct: number
  targetWheelAngleRad: number
}

// Calibrated fallback Buff163-style CS2 skin pool for instant play & offline/unit testing
const FALLBACK_CS2_SKINS: ReadonlyArray<{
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
  { name: 'Glock-18 | Oxide Blaze', weapon: 'Glock-18', rarity: 'Mil-Spec Grade', color: '#4b69ff', isRare: false, wear: 'FN', minFloat: 0, maxFloat: 0.85, valueGc: 4.5 },
  { name: 'USP-S | Cortex', weapon: 'USP-S', rarity: 'Classified', color: '#d32ce6', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 1, valueGc: 9.8 },
  { name: 'AK-47 | Slate', weapon: 'AK-47', rarity: 'Restricted', color: '#8847ff', isRare: false, wear: 'FN', minFloat: 0, maxFloat: 1, valueGc: 14.2 },
  { name: 'M4A4 | Neo-Noir', weapon: 'M4A4', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 0.9, valueGc: 24.5 },
  { name: 'AK-47 | Redline', weapon: 'AK-47', rarity: 'Classified', color: '#d32ce6', isRare: false, wear: 'FT', minFloat: 0.1, maxFloat: 0.7, valueGc: 34.0 },
  { name: 'AWP | Wildfire', weapon: 'AWP', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'FT', minFloat: 0.01, maxFloat: 0.7, valueGc: 54.0 },
  { name: 'Desert Eagle | Printstream', weapon: 'Desert Eagle', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 0.8, valueGc: 72.0 },
  { name: 'AK-47 | Inheritance', weapon: 'AK-47', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 0.8, valueGc: 112.0 },
  { name: 'AWP | Asiimov', weapon: 'AWP', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'FT', minFloat: 0.18, maxFloat: 1, valueGc: 148.0 },
  { name: 'M4A1-S | Printstream', weapon: 'M4A1-S', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 0.8, valueGc: 245.0 },
  { name: 'AK-47 | Vulcan', weapon: 'AK-47', rarity: 'Covert', color: '#eb4b4b', isRare: false, wear: 'MW', minFloat: 0, maxFloat: 0.9, valueGc: 365.0 },
  { name: '★ Flip Knife | Doppler', weapon: 'Flip Knife', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FN', minFloat: 0, maxFloat: 0.08, valueGc: 520.0 },
  { name: '★ Sport Gloves | Vice', weapon: 'Sport Gloves', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FT', minFloat: 0.06, maxFloat: 0.8, valueGc: 790.0 },
  { name: '★ Karambit | Tiger Tooth', weapon: 'Karambit', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FN', minFloat: 0, maxFloat: 0.08, valueGc: 1180.0 },
  { name: '★ M9 Bayonet | Gamma Doppler', weapon: 'M9 Bayonet', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FN', minFloat: 0, maxFloat: 0.08, valueGc: 1740.0 },
  { name: '★ Butterfly Knife | Fade', weapon: 'Butterfly Knife', rarity: 'Extraordinary', color: '#e4ae39', isRare: true, wear: 'FN', minFloat: 0, maxFloat: 0.08, valueGc: 2850.0 },
  { name: 'AWP | Dragon Lore', weapon: 'AWP', rarity: 'Covert', color: '#eb4b4b', isRare: true, wear: 'FT', minFloat: 0, maxFloat: 0.7, valueGc: 5400.0 },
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

function easeOutJackpot(t: number): number {
  const x = clamp(t, 0, 1)
  // Smooth cubic ease-out blended with gentle near-miss tension tail
  const cubic = 1 - Math.pow(1 - x, 3)
  const quartic = 1 - Math.pow(1 - x, 4)
  return 0.55 * cubic + 0.45 * quartic
}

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

function caseDropToJackpotSkin(drop: CaseDrop): JackpotSkinItem {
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
    patternSeed: Number.isFinite(Number(meta?.patternSeed)) ? Math.floor(Number(meta?.patternSeed)) : 412,
    patternTag: typeof meta?.patternTag === 'string' ? meta.patternTag : undefined,
    valueGc: dropValueGc(drop),
    sourceDropId: drop.id,
  }
}

function jackpotSkinToCaseDrop(skin: JackpotSkinItem, fairness: FairnessReceipt, idx: number): CaseDrop {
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
  const drop = rolledDropToCaseDrop(rolled, 'skin-jackpot')
  drop.id = `drop-skin-jackpot-${fairness.nonce}-${idx}-${skin.patternSeed}-${Date.now()}`
  return drop
}

const WEAPON_FALLBACK_SRC = '/assets/games/covers/cases.webp'

function handleSkinImageError(
  e: React.SyntheticEvent<HTMLImageElement>,
) {
  const img = e.currentTarget
  if (img.dataset.fallbackApplied === '1') return
  img.dataset.fallbackApplied = '1'
  img.src = WEAPON_FALLBACK_SRC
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
 * Pure deterministic segment builder for the CS2 Jackpot Wheel.
 * Maps each contender's GC value to exact proportional tickets, percentages, and radians.
 */
export function buildJackpotWheelSegments(
  contenders: readonly JackpotContender[],
): JackpotWheelSegment[] {
  const valid = contenders
    .map((c) => ({ contender: c, valueGc: sanitizePositive(c.totalValueGc) }))
    .filter((entry) => entry.valueGc > 0)

  if (valid.length === 0) return []

  const totalPotGc = round2(valid.reduce((sum, entry) => sum + entry.valueGc, 0))
  if (totalPotGc <= 0) return []

  const totalTickets = Math.max(1, Math.round(totalPotGc * 100))
  let pctCursor = 0
  let radCursor = 0
  let ticketCursor = 1

  return valid.map((entry, idx) => {
    const isLast = idx === valid.length - 1
    const fraction = entry.valueGc / totalPotGc
    const sharePct = round2(fraction * 100)
    const startPct = round2(pctCursor)
    const endPct = isLast ? 100 : round2(pctCursor + fraction * 100)
    const startRad = radCursor
    const endRad = isLast ? TWO_PI : radCursor + fraction * TWO_PI

    const ticketSpan = isLast
      ? Math.max(1, totalTickets - ticketCursor + 1)
      : Math.max(1, Math.round(fraction * totalTickets))
    const startTicket = Math.min(totalTickets, ticketCursor)
    const endTicket = isLast ? totalTickets : Math.min(totalTickets, ticketCursor + ticketSpan - 1)

    pctCursor += fraction * 100
    radCursor = endRad
    ticketCursor = Math.min(totalTickets, endTicket + 1)

    return {
      contenderId: entry.contender.id,
      name: entry.contender.name,
      isPlayer: entry.contender.isPlayer,
      colorHex: entry.contender.colorHex,
      valueGc: entry.valueGc,
      sharePct,
      startPct,
      endPct,
      startRad,
      endRad,
      startTicket,
      endTicket,
    }
  })
}

/**
 * Pure deterministic provably-fair winner selection for Skin Jackpot.
 * Maps uniform `roll01` in [0, 1) proportionally onto contender pot shares.
 */
export function pickJackpotWinner(
  contenders: readonly JackpotContender[],
  roll01: number,
): JackpotWinnerResolution {
  const safeRoll = Number.isFinite(roll01) ? clamp(roll01, 0, 0.9999999999) : 0
  const segments = buildJackpotWheelSegments(contenders)

  if (segments.length === 0) {
    return {
      winner: null,
      winnerSegment: null,
      segments: [],
      totalPotGc: 0,
      totalTickets: 0,
      winningTicket: 0,
      roll01: safeRoll,
      winningRollPct: 0,
      playerWinChancePct: 0,
      targetWheelAngleRad: 0,
    }
  }

  const totalPotGc = round2(segments.reduce((sum, s) => sum + s.valueGc, 0))
  const totalTickets = Math.max(1, Math.round(totalPotGc * 100))
  const winningTicket = Math.min(totalTickets, Math.floor(safeRoll * totalTickets) + 1)
  const targetValueCursor = safeRoll * totalPotGc

  let runningValue = 0
  let winnerIndex = segments.length - 1
  for (let i = 0; i < segments.length; i += 1) {
    runningValue += segments[i].valueGc
    if (targetValueCursor < runningValue) {
      winnerIndex = i
      break
    }
  }

  const winnerSegment = segments[winnerIndex]
  const winner = contenders.find((c) => c.id === winnerSegment.contenderId) ?? null
  const playerSegment = segments.find((s) => s.isPlayer)
  const playerWinChancePct = playerSegment ? round2((playerSegment.valueGc / totalPotGc) * 100) : 0

  // Exact wheel landing angle matching the roll inside the winning slice
  const segStartVal = segments
    .slice(0, winnerIndex)
    .reduce((sum, s) => sum + s.valueGc, 0)
  const localFraction =
    winnerSegment.valueGc > 0
      ? clamp((targetValueCursor - segStartVal) / winnerSegment.valueGc, 0.04, 0.96)
      : 0.5
  const targetWheelAngleRad =
    winnerSegment.startRad + (winnerSegment.endRad - winnerSegment.startRad) * localFraction

  return {
    winner,
    winnerSegment,
    segments,
    totalPotGc,
    totalTickets,
    winningTicket,
    roll01: safeRoll,
    winningRollPct: round2(safeRoll * 100),
    playerWinChancePct,
    targetWheelAngleRad,
  }
}

/**
 * Deterministically generate 4–7 rival CS2 contenders depositing Buff163-priced skins.
 */
export function generateJackpotRivals(
  playerStakeGc: number,
  catalog: readonly ArmorySkinEntry[],
  scope: string,
  requestedCount?: number,
): JackpotContender[] {
  const safeBase = Math.max(10, sanitizePositive(playerStakeGc) || 100)
  const rivalCount =
    typeof requestedCount === 'number' && Number.isFinite(requestedCount)
      ? Math.max(4, Math.min(7, Math.floor(requestedCount)))
      : 4 + nextInt(`${scope}:rivalCount`, 4) // 4..7 rivals

  const pool: ReadonlyArray<{
    id: string
    name: string
    weapon: string
    image: string
    rarity: string
    color: string
    isRare: boolean
    wear: WearShort
    minFloat: number
    maxFloat: number
    valueGc: number
  }> =
    catalog.length > 0
      ? catalog
          .filter((s) => s.valueGc > 0 && s.itemKind !== 'sticker')
          .map((s) => ({
            id: s.id,
            name: s.name,
            weapon: s.weapon,
            image: s.image,
            rarity: s.rarity,
            color: s.color,
            isRare: s.isRare,
            wear: s.wear,
            minFloat: s.minFloat,
            maxFloat: s.maxFloat,
            valueGc: sanitizePositive(s.valueGc),
          }))
      : FALLBACK_CS2_SKINS.map((s, idx) => ({
          id: `fb-jp-${idx}`,
          ...s,
          image: '',
        }))

  const sortedPool = [...pool].sort((a, b) => a.valueGc - b.valueGc)
  const rivals: JackpotContender[] = []
  const usedHandleIdx = new Set<number>()

  for (let r = 0; r < rivalCount; r += 1) {
    let handleIdx = nextInt(`${scope}:handle:${r}`, RIVAL_HANDLES.length)
    while (usedHandleIdx.has(handleIdx) && usedHandleIdx.size < RIVAL_HANDLES.length) {
      handleIdx = (handleIdx + 1) % RIVAL_HANDLES.length
    }
    usedHandleIdx.add(handleIdx)
    const profile = RIVAL_HANDLES[handleIdx]

    // Varied contender archetypes: small sniper, mid peer, or high-roller shark
    const multFactor =
      r === 0
        ? nextRange(`${scope}:mult:${r}`, 0.85, 1.45)
        : r === rivalCount - 1
          ? nextRange(`${scope}:mult:${r}`, 0.45, 1.15)
          : nextRange(`${scope}:mult:${r}`, 0.35, 1.25)

    const targetRivalGc = round2(Math.max(4, safeBase * multFactor))
    const skinCount = 1 + nextInt(`${scope}:skins:${r}`, 3) // 1..3 skins
    const skins: JackpotSkinItem[] = []
    let remainingGc = targetRivalGc

    for (let s = 0; s < skinCount; s += 1) {
      const slotsLeft = skinCount - s
      const sliceTarget = Math.max(2, remainingGc / slotsLeft)

      // Pick skins near sliceTarget from sorted Buff163 catalog
      const minBand = sliceTarget * 0.55
      const maxBand = sliceTarget * 1.45
      let candidates = sortedPool.filter((it) => it.valueGc >= minBand && it.valueGc <= maxBand)
      if (candidates.length === 0) {
        // Fallback to closest 8 items by absolute value delta
        candidates = [...sortedPool]
          .sort((a, b) => Math.abs(a.valueGc - sliceTarget) - Math.abs(b.valueGc - sliceTarget))
          .slice(0, 8)
      }

      const chosen = candidates[nextInt(`${scope}:pick:${r}:${s}`, candidates.length)]
      const floatValue = mintFloatInBand(
        chosen.wear,
        chosen.minFloat,
        chosen.maxFloat,
        `${scope}:float:${r}:${s}`,
      )
      const patternSeed = nextInt(`${scope}:seed:${r}:${s}`, 1000)
      const statTrak = !chosen.name.includes('Gloves') && nextFloat(`${scope}:st:${r}:${s}`) < 0.12
      const skinVal = round2(statTrak ? chosen.valueGc * 1.15 : chosen.valueGc)
      const patternTag = detectPatternCallout(chosen.name, patternSeed)

      skins.push({
        id: `rival-${r}-skin-${s}-${chosen.id}`,
        name: chosen.name,
        weapon: chosen.weapon,
        image: chosen.image,
        rarity: chosen.rarity,
        color: chosen.isRare ? '#e4ae39' : chosen.color,
        isRare: chosen.isRare,
        wear: chosen.wear,
        floatValue,
        statTrak,
        patternSeed,
        patternTag,
        valueGc: skinVal,
      })

      remainingGc = Math.max(2, remainingGc - skinVal)
    }

    const totalValueGc = round2(skins.reduce((sum, sk) => sum + sk.valueGc, 0))
    rivals.push({
      id: `rival-${r + 1}`,
      name: profile.name,
      tag: profile.tag,
      isPlayer: false,
      colorHex: JACKPOT_SLICE_COLORS[(r + 1) % JACKPOT_SLICE_COLORS.length],
      skins,
      gcTicketValue: 0,
      totalValueGc,
    })
  }

  return rivals
}

// ---------------------------------------------------------------------------
// HTML5 Canvas Neon Radial CS2 Jackpot Wheel Renderer
// ---------------------------------------------------------------------------

function drawJackpotWheelCanvas(
  canvas: HTMLCanvasElement,
  segments: readonly JackpotWheelSegment[],
  rotationRad: number,
  pointerKickRad: number,
  totalPotGc: number,
  activeSegment: JackpotWheelSegment | null,
  settledWinner: JackpotContender | null,
  spinning: boolean,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const rect = canvas.getBoundingClientRect()
  const cssSize = Math.max(220, Math.floor(Math.min(rect.width || 360, rect.height || 360)))
  const targetPx = Math.round(cssSize * dpr)
  if (canvas.width !== targetPx || canvas.height !== targetPx) {
    canvas.width = targetPx
    canvas.height = targetPx
  }

  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, cssSize, cssSize)

  const cx = cssSize / 2
  const cy = cssSize / 2
  const outerR = cssSize * 0.455
  const wheelR = cssSize * 0.425
  const innerHubR = cssSize * 0.215

  // Ambient emerald/obsidian radial backdrop glow
  const bgGlow = ctx.createRadialGradient(cx, cy, innerHubR * 0.4, cx, cy, outerR * 1.08)
  bgGlow.addColorStop(0, 'rgba(0, 231, 1, 0.14)')
  bgGlow.addColorStop(0.7, 'rgba(13, 17, 23, 0.92)')
  bgGlow.addColorStop(1, 'rgba(7, 11, 16, 0)')
  ctx.fillStyle = bgGlow
  ctx.beginPath()
  ctx.arc(cx, cy, outerR * 1.08, 0, TWO_PI)
  ctx.fill()

  // Outer obsidian tactical bezel + 60 degree notch ticks
  ctx.beginPath()
  ctx.arc(cx, cy, outerR, 0, TWO_PI)
  ctx.fillStyle = '#0c131d'
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = settledWinner?.isPlayer ? '#00e701' : '#253345'
  ctx.stroke()

  for (let i = 0; i < 60; i += 1) {
    const a = (i / 60) * TWO_PI - Math.PI / 2
    const major = i % 5 === 0
    const r0 = outerR - (major ? 7 : 4)
    const r1 = outerR - 1
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0)
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1)
    ctx.strokeStyle = major ? 'rgba(0, 231, 1, 0.55)' : 'rgba(148, 163, 184, 0.22)'
    ctx.lineWidth = major ? 1.6 : 1
    ctx.stroke()
  }

  // Draw rotating wheel slices (0 rad maps to 12 o'clock: -Math.PI/2)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(rotationRad)

  if (segments.length === 0) {
    ctx.beginPath()
    ctx.arc(0, 0, wheelR, 0, TWO_PI)
    ctx.fillStyle = '#15202e'
    ctx.fill()
  } else {
    for (const seg of segments) {
      const a0 = seg.startRad - Math.PI / 2
      const a1 = seg.endRad - Math.PI / 2
      const mid = (a0 + a1) / 2
      const span = a1 - a0
      const isWinnerHighlight = Boolean(settledWinner && settledWinner.id === seg.contenderId && !spinning)
      const isActiveSlice = Boolean(activeSegment && activeSegment.contenderId === seg.contenderId)

      // Slice radial gradient
      const grad = ctx.createRadialGradient(0, 0, innerHubR * 0.9, 0, 0, wheelR)
      grad.addColorStop(0, `${seg.colorHex}55`)
      grad.addColorStop(0.55, `${seg.colorHex}cc`)
      grad.addColorStop(1, seg.colorHex)

      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.arc(0, 0, wheelR, a0, a1)
      ctx.closePath()
      ctx.fillStyle = grad
      ctx.fill()

      if (isWinnerHighlight) {
        ctx.save()
        ctx.shadowColor = '#00e701'
        ctx.shadowBlur = 18
        ctx.lineWidth = 3
        ctx.strokeStyle = '#ffffff'
        ctx.stroke()
        ctx.restore()
      } else {
        ctx.lineWidth = isActiveSlice ? 2.2 : 1.5
        ctx.strokeStyle = '#091018'
        ctx.stroke()
      }

      // Draw crisp label on slices wide enough to read cleanly
      if (span >= 0.24) {
        ctx.save()
        ctx.rotate(mid)
        ctx.textAlign = 'right'
        ctx.textBaseline = 'middle'
        const labelR = wheelR - 14
        ctx.font = `900 ${cssSize < 300 ? 9.5 : 11}px system-ui, -apple-system, sans-serif`
        ctx.fillStyle = '#04120a'
        const shortName = seg.isPlayer ? 'YOU' : seg.name.slice(0, 9).toUpperCase()
        ctx.fillText(shortName, labelR, -5)
        ctx.font = `800 ${cssSize < 300 ? 8.5 : 9.5}px ui-monospace, monospace`
        ctx.fillStyle = 'rgba(4, 18, 10, 0.85)'
        ctx.fillText(`${seg.sharePct.toFixed(1)}%`, labelR, 7)
        ctx.restore()
      }
    }
  }

  // Glossy bevel rim ring over slices
  ctx.beginPath()
  ctx.arc(0, 0, wheelR, 0, TWO_PI)
  ctx.lineWidth = 3
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'
  ctx.stroke()

  ctx.restore()

  // Center Obsidian Hub Medallion
  const hubGrad = ctx.createRadialGradient(cx, cy - innerHubR * 0.35, 4, cx, cy, innerHubR)
  hubGrad.addColorStop(0, '#1a2535')
  hubGrad.addColorStop(1, '#090f17')
  ctx.beginPath()
  ctx.arc(cx, cy, innerHubR, 0, TWO_PI)
  ctx.fillStyle = hubGrad
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle =
    settledWinner && !spinning
      ? settledWinner.isPlayer
        ? '#00e701'
        : settledWinner.colorHex
      : activeSegment?.colorHex ?? '#00e701'
  ctx.stroke()

  // Hub text readouts
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const topLabel = spinning
    ? (activeSegment?.isPlayer ? 'YOU' : activeSegment?.name ?? 'SPINNING').toUpperCase()
    : settledWinner
      ? settledWinner.isPlayer
        ? 'JACKPOT WON'
        : `${settledWinner.name.toUpperCase()} WON`
      : 'TOTAL POT'

  ctx.font = `800 ${cssSize < 300 ? 8.5 : 9.5}px system-ui, sans-serif`
  ctx.fillStyle =
    settledWinner && !spinning
      ? settledWinner.isPlayer
        ? '#00e701'
        : '#f5c451'
      : '#94a3b8'
  ctx.fillText(topLabel.slice(0, 16), cx, cy - 16)

  ctx.font = `900 ${cssSize < 300 ? 14 : 17}px ui-monospace, monospace`
  ctx.fillStyle = '#ffffff'
  ctx.fillText(formatCredits(totalPotGc), cx, cy + 2)

  ctx.font = `700 ${cssSize < 300 ? 8.5 : 9.5}px ui-monospace, monospace`
  ctx.fillStyle = '#00e701'
  const subText = activeSegment
    ? `${activeSegment.sharePct.toFixed(1)}% SLICE`
    : `${segments.length} CONTENDERS`
  ctx.fillText(subText, cx, cy + 19)

  // Glowing Neon Emerald Pointer at 12 o'clock (deflects slightly as pegs pass!)
  ctx.save()
  ctx.translate(cx, cy - wheelR - 3)
  ctx.rotate(pointerKickRad)
  ctx.shadowColor = '#00e701'
  ctx.shadowBlur = 14
  ctx.beginPath()
  ctx.moveTo(0, 22)
  ctx.lineTo(-11, -6)
  ctx.lineTo(0, -2)
  ctx.lineTo(11, -6)
  ctx.closePath()
  ctx.fillStyle = '#00e701'
  ctx.fill()
  ctx.lineWidth = 1.8
  ctx.strokeStyle = '#eaffea'
  ctx.stroke()
  ctx.restore()

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Main Component: SkinJackpotGame
// ---------------------------------------------------------------------------

interface JackpotSettlementState {
  won: boolean
  winner: JackpotContender
  totalPotGc: number
  playerStakeGc: number
  winningTicket: number
  totalTickets: number
  fairness: FairnessReceipt
  wonRivalDrops: CaseDrop[]
  wonRivalValueGc: number
  claimStatus: 'pending' | 'kept' | 'sold'
}

export function SkinJackpotGame() {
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
  const effectiveRtpPct = oddsBoostedRtp(BASE_JACKPOT_RTP_PCT, oddsMode)

  const [catalog, setCatalog] = useState<ArmorySkinEntry[]>([])
  const [loadingCatalog, setLoadingCatalog] = useState(true)

  const [entryMode, setEntryMode] = useState<'skins' | 'ticket'>('ticket')
  const [selectedDropIds, setSelectedDropIds] = useState<Set<string>>(new Set())
  const [gcTicketStake, setGcTicketStake] = useState<number>(100)
  const [potSeedCounter, setPotSeedCounter] = useState<number>(1)

  const [rivals, setRivals] = useState<JackpotContender[]>(() =>
    generateJackpotRivals(100, [], 'skin-jackpot:init:1'),
  )
  const [spinning, setSpinning] = useState(false)
  const [spinNearEnd, setSpinNearEnd] = useState(false)
  const [wheelAngleRad, setWheelAngleRad] = useState(0)
  const [pointerKickRad, setPointerKickRad] = useState(0)
  const [settlement, setSettlement] = useState<JackpotSettlementState | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const spinningRef = useRef(false)
  const wheelAngleRef = useRef(0)

  // Unlocked CS2 skins available from player Armory
  const unlockedInventory = useMemo(
    () => caseInventory.filter((d) => !isDropLocked(d) && dropValueGc(d) > 0),
    [caseInventory],
  )

  // Default to Skins mode on initial load if player already holds unlocked skins
  const autoModeInitialized = useRef(false)
  useEffect(() => {
    if (autoModeInitialized.current) return
    autoModeInitialized.current = true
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
        setRivals(generateJackpotRivals(100, armory, 'skin-jackpot:loaded:1'))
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

  // Prune any selected skin IDs no longer present or now locked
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

  const safeTicketGc = useMemo(
    () => round2(clamp(gcTicketStake, 0, Math.max(0, balance))),
    [gcTicketStake, balance],
  )

  const playerEntryGc = entryMode === 'skins' ? selectedSkinsGc : safeTicketGc

  const playerContender: JackpotContender | null = useMemo(() => {
    if (playerEntryGc <= 0) return null
    const playerSkins = entryMode === 'skins' ? selectedDrops.map(caseDropToJackpotSkin) : []
    return {
      id: 'player-you',
      name: 'You',
      tag: entryMode === 'skins' ? `${playerSkins.length} SKIN${playerSkins.length === 1 ? '' : 'S'}` : 'GC TICKET',
      isPlayer: true,
      colorHex: JACKPOT_SLICE_COLORS[0],
      skins: playerSkins,
      gcTicketValue: entryMode === 'ticket' ? safeTicketGc : 0,
      totalValueGc: playerEntryGc,
    }
  }, [entryMode, playerEntryGc, safeTicketGc, selectedDrops])

  const contenders = useMemo(() => {
    return playerContender ? [playerContender, ...rivals] : [...rivals]
  }, [playerContender, rivals])

  const segments = useMemo(() => buildJackpotWheelSegments(contenders), [contenders])

  const totalPotGc = useMemo(
    () => round2(segments.reduce((sum, s) => sum + s.valueGc, 0)),
    [segments],
  )

  const totalTickets = useMemo(() => Math.max(1, Math.round(totalPotGc * 100)), [totalPotGc])

  const playerSegment = useMemo(
    () => segments.find((s) => s.isPlayer) ?? null,
    [segments],
  )

  const playerWinPct = playerSegment ? playerSegment.sharePct : 0

  // Determine which slice is currently under the 12 o'clock pointer
  const pointerAngleOnWheel = useMemo(() => {
    const normalized = (((-wheelAngleRad) % TWO_PI) + TWO_PI) % TWO_PI
    return normalized
  }, [wheelAngleRad])

  const activeSegment = useMemo(() => {
    if (segments.length === 0) return null
    return (
      segments.find(
        (seg) => pointerAngleOnWheel >= seg.startRad && pointerAngleOnWheel < seg.endRad,
      ) ?? segments[segments.length - 1]
    )
  }, [pointerAngleOnWheel, segments])

  // Render HTML5 Canvas Wheel whenever state/angle changes
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    drawJackpotWheelCanvas(
      canvas,
      segments,
      wheelAngleRad,
      pointerKickRad,
      totalPotGc,
      activeSegment,
      settlement?.winner ?? null,
      spinning,
    )
  }, [activeSegment, pointerKickRad, segments, settlement, spinning, totalPotGc, wheelAngleRad])

  // Re-render on window resize so canvas stays sharp across 360px-1920px
  useEffect(() => {
    const handleResize = () => {
      const canvas = canvasRef.current
      if (!canvas) return
      drawJackpotWheelCanvas(
        canvas,
        segments,
        wheelAngleRad,
        pointerKickRad,
        totalPotGc,
        activeSegment,
        settlement?.winner ?? null,
        spinning,
      )
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [activeSegment, pointerKickRad, segments, settlement, spinning, totalPotGc, wheelAngleRad])

  const toggleSkinSelect = useCallback((dropId: string) => {
    if (spinningRef.current) return
    playSound('click')
    triggerHaptic('tap')
    setEntryMode('skins')
    setSelectedDropIds((prev) => {
      const next = new Set(prev)
      if (next.has(dropId)) {
        next.delete(dropId)
      } else if (next.size < MAX_SELECTED_SKINS) {
        next.add(dropId)
      }
      return next
    })
  }, [])

  const handleRefreshPot = useCallback(() => {
    if (spinningRef.current) return
    playSound('click')
    triggerHaptic('tap')
    const nextSeed = potSeedCounter + 1
    setPotSeedCounter(nextSeed)
    const anchor = Math.max(25, playerEntryGc || 100)
    setRivals(generateJackpotRivals(anchor, catalog, `skin-jackpot:pot:${nextSeed}`))
    setSettlement(null)
  }, [catalog, playerEntryGc, potSeedCounter])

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
      action: 'quick-sell-jackpot-skins',
      count: settlement.wonRivalDrops.length,
      valueGc: settlement.wonRivalValueGc,
    })
    playSound('cashout')
    triggerHaptic('cashout')
    setSettlement((prev) => (prev ? { ...prev, claimStatus: 'sold' } : prev))
  }, [creditReturn, settlement, updateCaseInventory])

  const canSpin =
    !spinning &&
    playerEntryGc > 0 &&
    rivals.length >= 4 &&
    (entryMode === 'skins' ? selectedDrops.length >= 1 : safeTicketGc > 0 && safeTicketGc <= balance)

  const runJackpotSpin = useCallback(() => {
    if (spinningRef.current || !canSpin || !playerContender) return

    // Lock player's entry stake (skins or Virtual GC ticket)
    const stakedDropsSnapshot = entryMode === 'skins' ? [...selectedDrops] : []
    const stakedDropIdsSnapshot = new Set(stakedDropsSnapshot.map((d) => d.id))
    const stakedGcTicket = entryMode === 'ticket' ? safeTicketGc : 0

    if (entryMode === 'ticket') {
      if (!placeStake(stakedGcTicket, GAME_SLUG)) {
        playSound('lose')
        return
      }
    } else {
      updateCaseInventory((inv) => inv.filter((item) => !stakedDropIdsSnapshot.has(item.id)))
      setSelectedDropIds(new Set())
    }

    const activeContenders = [playerContender, ...rivals]
    const receipt = nextRoll(GAME_SLUG)
    const resolution = pickJackpotWinner(activeContenders, receipt.roll)
    if (!resolution.winner || !resolution.winnerSegment) return

    setSettlement(null)
    setBigWin(null)
    setSpinNearEnd(false)
    spinningRef.current = true
    setSpinning(true)
    playSound('caseOpen')
    playSound('goldFlip', { volumeScale: 0.8 })
    triggerHaptic('spinKick')

    // Compute smooth clockwise wheel rotation so `targetWheelAngleRad` stops at 12 o'clock
    const startAngle = wheelAngleRef.current
    const desiredMod = (((-resolution.targetWheelAngleRad) % TWO_PI) + TWO_PI) % TWO_PI
    const currentMod = ((startAngle % TWO_PI) + TWO_PI) % TWO_PI
    const forwardDelta = (desiredMod - currentMod + TWO_PI) % TWO_PI
    const fullSpins = reducedMotion ? 1 : turboMode ? 3 : 7
    const totalDeltaRad = fullSpins * TWO_PI + forwardDelta
    const durationMs = reducedMotion ? 450 : turboMode ? 1450 : 4600
    const startTs = performance.now()

    let lastCrossedSegmentId = activeSegment?.contenderId ?? ''
    let tickCount = 0
    let tensionTriggered = false

    const animate = (now: number) => {
      const progress = Math.min(1, (now - startTs) / durationMs)
      if (!tensionTriggered && progress >= 0.65) {
        tensionTriggered = true
        setSpinNearEnd(true)
      }
      const eased = easeOutJackpot(progress)
      const currentAngle = startAngle + totalDeltaRad * eased
      wheelAngleRef.current = currentAngle
      setWheelAngleRad(currentAngle)

      // Detect slice crossing for crisp audio tick + pointer deflection kick
      const ptrRad = (((-currentAngle) % TWO_PI) + TWO_PI) % TWO_PI
      const underPtr =
        resolution.segments.find((s) => ptrRad >= s.startRad && ptrRad < s.endRad) ??
        resolution.segments[resolution.segments.length - 1]

      if (underPtr && underPtr.contenderId !== lastCrossedSegmentId) {
        lastCrossedSegmentId = underPtr.contenderId
        tickCount += 1
        playSound('upgraderTick', { step: tickCount % 9 })
        setPointerKickRad(-0.24)
      } else {
        setPointerKickRad((prev) => (Math.abs(prev) < 0.01 ? 0 : prev * 0.78))
      }

      if (progress < 1) {
        rafRef.current = window.requestAnimationFrame(animate)
        return
      }

      rafRef.current = null
      setPointerKickRad(0)
      playSound('goldFlip', { rate: 1.08, volumeScale: 0.85 })

      const winner = resolution.winner!
      const playerWon = winner.isPlayer
      const rivalSkinsAll = rivals.flatMap((r) => r.skins)
      const wonRivalValueGc = round2(rivalSkinsAll.reduce((sum, sk) => sum + sk.valueGc, 0))
      const wonMult = playerEntryGc > 0 ? round2(resolution.totalPotGc / playerEntryGc) : 0

      let mintedRivalDrops: CaseDrop[] = []
      if (playerWon) {
        mintedRivalDrops = rivalSkinsAll.map((skin, idx) =>
          jackpotSkinToCaseDrop(skin, receipt, idx),
        )
        // Return player's staked skins (if any) AND add all won rival skins directly to Inventory
        updateCaseInventory((inv) => [...mintedRivalDrops, ...stakedDropsSnapshot, ...inv])
        recordContainerOpen(playerEntryGc, mintedRivalDrops)

        // If player joined via Virtual GC ticket, return their ticket stake to wallet balance
        if (stakedGcTicket > 0) {
          creditReturn(stakedGcTicket, GAME_SLUG, {
            action: 'jackpot-ticket-return',
            multiplier: wonMult,
            totalPotGc: resolution.totalPotGc,
          })
        }

        if (wonMult >= getBigWinThreshold('cases') || wonMult >= 4 || resolution.totalPotGc >= 500) {
          playSound('caseKnife')
          playSound('crowdCheer', { volumeScale: 0.92 })
          triggerHaptic('bigWin')
          confetti({ particleCount: 130, spread: 85, origin: { y: 0.5 } })
          setBigWin({
            amount: resolution.totalPotGc,
            multiplier: wonMult,
            hitContext: `JACKPOT POT SWEPT (${resolution.playerWinChancePct.toFixed(1)}% CHANCE)`,
            hitSubdetail: `Ticket #${resolution.winningTicket} / ${resolution.totalTickets} · +${mintedRivalDrops.length} CS2 Skins`,
          })
        } else {
          playSound('win')
          playSound('crowdCheer', { volumeScale: 0.78 })
          triggerHaptic('win')
          confetti({ particleCount: 70, spread: 68, origin: { y: 0.55 } })
        }
      } else {
        playSound('lose')
        triggerHaptic('mineBoom')
      }

      setSettlement({
        won: playerWon,
        winner,
        totalPotGc: resolution.totalPotGc,
        playerStakeGc: playerEntryGc,
        winningTicket: resolution.winningTicket,
        totalTickets: resolution.totalTickets,
        fairness: receipt,
        wonRivalDrops: mintedRivalDrops,
        wonRivalValueGc,
        claimStatus: 'pending',
      })

      const betResult: BetResult = {
        id: `skin-jackpot-${receipt.nonce}-${Date.now()}`,
        game: GAME_SLUG,
        stake: playerEntryGc,
        payout: playerWon ? resolution.totalPotGc : 0,
        net: round2((playerWon ? resolution.totalPotGc : 0) - playerEntryGc),
        multiplier: playerWon ? wonMult : 0,
        won: playerWon,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: {
          contenders: activeContenders.length,
          totalPotGc: resolution.totalPotGc,
          winChancePct: resolution.playerWinChancePct,
          winningTicket: resolution.winningTicket,
          winnerName: winner.name,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 15))

      spinningRef.current = false
      setSpinNearEnd(false)
      setSpinning(false)
    }

    rafRef.current = window.requestAnimationFrame(animate)
  }, [
    activeSegment?.contenderId,
    canSpin,
    creditReturn,
    entryMode,
    placeStake,
    playerContender,
    playerEntryGc,
    recordContainerOpen,
    reducedMotion,
    rivals,
    safeTicketGc,
    selectedDrops,
    turboMode,
    updateCaseInventory,
  ])

  const handleNextPot = useCallback(() => {
    if (spinningRef.current) return
    playSound('click')
    triggerHaptic('tap')
    const nextSeed = potSeedCounter + 1
    setPotSeedCounter(nextSeed)
    const anchor = Math.max(25, playerEntryGc || safeTicketGc || 100)
    setRivals(generateJackpotRivals(anchor, catalog, `skin-jackpot:pot:${nextSeed}`))
    setSettlement(null)
  }, [catalog, playerEntryGc, potSeedCounter, safeTicketGc])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (settlement && !spinning) {
      handleNextPot()
      return
    }
    if (canSpin) runJackpotSpin()
  }, Boolean(bigWin) || canSpin || Boolean(settlement && !spinning))

  const hostMood: TableHostMood = useMemo(() => {
    if (spinning) return spinNearEnd ? 'tension' : 'deal'
    if (settlement) {
      if (settlement.won) {
        const mult =
          settlement.playerStakeGc > 0 ? settlement.totalPotGc / settlement.playerStakeGc : 0
        return mult >= 3 ? 'bigwin' : 'win'
      }
      return 'bust'
    }
    return 'idle'
  }, [settlement, spinNearEnd, spinning])

  const hostCallout = useMemo(() => {
    if (spinning) return 'JACKPOT WHEEL SPINNING!'
    if (settlement?.won) {
      return `POT SWEPT! ${formatCredits(settlement.totalPotGc)} CLAIMED!`
    }
    if (settlement && !settlement.won) {
      return 'RIVAL TOOK THE POT — NEXT SPIN!'
    }
    return 'DEPOSIT SKINS TO CLAIM THE WHEEL!'
  }, [settlement, spinning])

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock activeRound={spinning} results={results}>
      <div className="flex w-full min-w-0 max-w-full flex-col gap-3 overflow-x-clip text-slate-100">
        {/* TOP JACKPOT TELEMETRY HEADER */}
        <div className="flex w-full min-w-0 max-w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#00e701]/25 bg-gradient-to-r from-[#0b131d] via-[#101824] to-[#0d1c16] p-3 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#00e701]/45 bg-[#00e701]/15 text-[#00e701] shadow-[0_0_16px_rgba(0,231,1,0.25)]">
              <Crown className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate text-sm font-black tracking-tight text-white sm:text-base">
                  CS2 Skin Jackpot Wheel
                </h2>
                <span className="rounded-full border border-[#00e701]/45 bg-[#00e701]/15 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-[#00e701]">
                  {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
                </span>
              </div>
              <p className="text-[11px] font-medium text-slate-400">
                Stake 1–5 CS2 Armory skins or Virtual GC ticket · Winner sweeps every skin in the pot
              </p>
            </div>
          </div>

          <div className="flex w-full min-w-0 max-w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
            <Live2DTableHost
              hostId="vault"
              mood={hostMood}
              callout={hostCallout}
              compact
              className="w-full min-w-0 max-w-full sm:w-auto sm:max-w-[290px]"
            />

            <div className="flex flex-wrap items-center gap-2 text-xs font-black tabular-nums">
              <div className="rounded-xl border border-white/10 bg-[#0a1018] px-3 py-1.5">
                <span className="block text-[9px] uppercase tracking-wider text-slate-400">Pot Value</span>
                <span className="text-[#f5c451]">{formatCredits(totalPotGc)}</span>
              </div>
              <div className="rounded-xl border border-[#00e701]/35 bg-[#00e701]/10 px-3 py-1.5">
                <span className="block text-[9px] uppercase tracking-wider text-[#00e701]">Your Odds</span>
                <span className="text-[#00e701]">{playerWinPct.toFixed(2)}%</span>
              </div>
              <button
                type="button"
                disabled={spinning}
                onClick={handleRefreshPot}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-[#121a26] px-3 text-xs font-extrabold text-slate-200 transition hover:border-[#00e701]/50 hover:text-white disabled:opacity-45"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingCatalog ? 'animate-spin text-[#00e701]' : ''}`} />
                <span>New Pot</span>
              </button>
            </div>
          </div>
        </div>

        {/* 3-COLUMN ARENA GRID (Wheel Stage First on Mobile < xl) */}
        <div className="grid w-full min-w-0 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,0.95fr)_minmax(290px,1.15fr)_minmax(0,1fr)]">
          {/* LEFT PANEL: Stake 1-5 Armory Skins OR Virtual GC Ticket */}
          <section className="order-3 flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 xl:order-1">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-white">
                  Your Pot Entry
                </h3>
                <p className="text-[10px] text-[var(--text-muted)]">
                  1–5 unlocked skins or Virtual GC ticket
                </p>
              </div>
              <span className="rounded-md bg-[#00e701]/15 px-2 py-0.5 text-[11px] font-black text-[#00e701] tabular-nums">
                {formatCredits(playerEntryGc)}
              </span>
            </div>

            {/* Entry Mode Switch */}
            <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
              <button
                type="button"
                disabled={spinning}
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
                disabled={spinning}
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
                <span>GC Ticket</span>
              </button>
            </div>

            {entryMode === 'ticket' ? (
              <div className="mt-3 flex flex-1 flex-col justify-between gap-3">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
                      <Coins className="h-3.5 w-3.5 text-[#f5c451]" />
                      Virtual GC Ticket Stake
                    </span>
                    <strong className="font-mono text-xs font-black text-[#00e701] tabular-nums">
                      {formatCredits(safeTicketGc)}
                    </strong>
                  </div>

                  <div className="mt-2.5 grid grid-cols-4 gap-1.5">
                    {JACKPOT_GC_PRESETS.map((preset) => {
                      const active = Math.abs(safeTicketGc - preset) < 0.01
                      const affordable = preset <= balance
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={spinning || !affordable}
                          onClick={() => {
                            playSound('chip')
                            triggerHaptic('tap')
                            setGcTicketStake(preset)
                          }}
                          className={`rounded-lg border py-1.5 text-[11px] font-black tabular-nums transition disabled:opacity-35 ${
                            active
                              ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                              : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-300 hover:border-white/25 hover:text-white'
                          }`}
                        >
                          {preset >= 1000 ? `${preset / 1000}K` : preset}
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      disabled={spinning || balance <= 0}
                      onClick={() => {
                        playSound('chip')
                        setGcTicketStake(round2(Math.min(5000, balance)))
                      }}
                      className="rounded-lg border border-amber-400/40 bg-amber-500/15 py-1.5 text-[11px] font-black text-amber-300 hover:bg-amber-500/25 disabled:opacity-35"
                    >
                      MAX
                    </button>
                  </div>

                  <input
                    type="range"
                    aria-label="Jackpot Virtual GC ticket amount"
                    min={10}
                    max={Math.max(25, Math.min(5000, Math.floor(balance)))}
                    step={5}
                    disabled={spinning || balance < 10}
                    value={Math.min(5000, safeTicketGc)}
                    onChange={(e) => setGcTicketStake(Number(e.target.value))}
                    className="mt-3 w-full accent-[#00e701]"
                  />

                  <div className="mt-2 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span>Available Credits: {formatCredits(balance)}</span>
                    <span>Tickets: {Math.round(safeTicketGc * 100).toLocaleString('en-US')}</span>
                  </div>
                </div>

                <div className="rounded-xl border border-[#00e701]/25 bg-[#00e701]/[0.06] p-3 text-[11px] leading-relaxed text-slate-300">
                  <p className="font-extrabold text-[#00e701]">Instant Ticket Entry</p>
                  <p className="mt-1 text-[10.5px] text-slate-400">
                    Win the spin to sweep all rival CS2 skins directly into your Armory plus your Virtual GC ticket back.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-2.5 flex flex-1 flex-col">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-bold text-[var(--text-secondary)]">
                    Selected {selectedDrops.length}/{MAX_SELECTED_SKINS} Skins
                  </span>
                  {selectedDropIds.size > 0 && (
                    <button
                      type="button"
                      disabled={spinning}
                      onClick={() => setSelectedDropIds(new Set())}
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-400 hover:underline"
                    >
                      <Trash2 className="h-3 w-3" /> Clear
                    </button>
                  )}
                </div>

                <div className="max-h-[340px] flex-1 space-y-1.5 overflow-y-auto pr-1">
                  {unlockedInventory.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 px-3 py-8 text-center">
                      <Package className="h-6 w-6 text-[var(--text-muted)]" />
                      <p className="mt-2 text-xs font-bold text-slate-200">No Unlocked CS2 Skins</p>
                      <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                        Switch to Virtual GC Ticket or unbox skins from CS2 Cases.
                      </p>
                      <div className="mt-3 flex flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEntryMode('ticket')}
                          className="rounded-lg bg-[#00e701] px-3 py-1.5 text-[11px] font-black text-[#04180b]"
                        >
                          Use GC Ticket
                        </button>
                        <Link
                          to="/cases"
                          className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-white/10"
                        >
                          Open Cases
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
                      const atLimit = !selected && selectedDropIds.size >= MAX_SELECTED_SKINS
                      return (
                        <button
                          key={drop.id}
                          type="button"
                          disabled={spinning || locked || atLimit}
                          onClick={() => toggleSkinSelect(drop.id)}
                          className={`flex w-full items-center gap-2 rounded-xl border p-2 text-left transition disabled:opacity-45 ${
                            selected
                              ? 'border-[#00e701] bg-[#00e701]/12 shadow-[0_0_12px_rgba(0,231,1,0.16)]'
                              : 'border-[var(--border)] bg-[var(--bg-canvas)] hover:border-white/25'
                          }`}
                        >
                          <div
                            className="relative grid h-11 w-14 shrink-0 place-items-center rounded-lg bg-[#0a0f16]"
                            style={{ borderBottom: `2px solid ${accent}` }}
                          >
                            <img
                              src={img || WEAPON_FALLBACK_SRC}
                              alt=""
                              onError={handleSkinImageError}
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

          {/* CENTER STAGE: HTML5 Canvas Radial Neon CS2 Jackpot Wheel */}
          <section className="order-1 flex min-w-0 flex-col items-center justify-between overflow-hidden rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_50%_35%,rgba(0,231,1,0.12),#0b1118_70%)] p-3 sm:p-4 xl:order-2">
            {/* Ticket Range + Live Slice Ticker */}
            <div className="flex w-full items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0d141f] px-2.5 py-1 font-bold text-slate-300 tabular-nums">
                <Users className="h-3.5 w-3.5 text-[#00e701]" />
                {contenders.length} Players · {totalTickets.toLocaleString('en-US')} Tix
              </span>
              {playerSegment ? (
                <span className="rounded-lg border border-[#00e701]/40 bg-[#00e701]/12 px-2.5 py-1 font-mono text-[10.5px] font-black text-[#00e701] tabular-nums">
                  #{playerSegment.startTicket.toLocaleString('en-US')}–#{playerSegment.endTicket.toLocaleString('en-US')}
                </span>
              ) : (
                <span className="rounded-lg border border-amber-400/35 bg-amber-500/12 px-2.5 py-1 text-[10.5px] font-black text-amber-300">
                  Add Entry to Join
                </span>
              )}
            </div>

            {/* Canvas Wheel Container */}
            <div className="relative my-2 flex aspect-square w-full max-w-[290px] items-center justify-center sm:max-w-[350px]">
              <canvas
                ref={canvasRef}
                aria-label="CS2 Skin Jackpot Wheel"
                className="h-full w-full"
              />
            </div>

            {/* Desktop Primary CTA */}
            <div className="w-full space-y-2.5">
              <button
                type="button"
                disabled={!canSpin}
                onClick={runJackpotSpin}
                className="gampo-cta-primary hidden w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black uppercase tracking-wider md:flex"
              >
                <Flame className="h-4 w-4" />
                {spinning
                  ? 'Spinning Jackpot Wheel…'
                  : `Enter Pot & Spin (${playerWinPct.toFixed(1)}% Win Chance)`}
              </button>

              {/* Reserved-Height Inline Pot Claim / Result Panel (Zero Layout Drift!) */}
              <div className="min-h-[112px]">
                {settlement && !spinning ? (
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
                            JACKPOT SWEPT! +{settlement.wonRivalDrops.length} CS2 Skins
                          </span>
                          <span className="font-mono text-[10px] font-bold text-slate-300 tabular-nums">
                            Ticket #{settlement.winningTicket.toLocaleString('en-US')} · Nonce #{settlement.fairness.nonce}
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
                          {settlement.winner.name} swept the {formatCredits(settlement.totalPotGc)} pot
                        </p>
                        <p className="font-mono text-[10px] text-slate-400 tabular-nums">
                          Winning Ticket #{settlement.winningTicket.toLocaleString('en-US')} /{' '}
                          {settlement.totalTickets.toLocaleString('en-US')} · Nonce #{settlement.fairness.nonce}
                        </p>
                        <button
                          type="button"
                          onClick={handleNextPot}
                          className="mt-1 rounded-lg border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-extrabold text-white hover:bg-white/15"
                        >
                          Load Fresh Pot
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex min-h-[112px] flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/55 px-3 text-center">
                    <p className="text-xs font-bold text-slate-300">
                      {spinning
                        ? 'Provably-fair ticket locked — slowing down onto winning slice…'
                        : 'Select skins or a Virtual GC ticket, then spin the CS2 Jackpot Wheel'}
                    </p>
                    <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">
                      Potential Return:{' '}
                      <strong className="text-[#00e701] tabular-nums">
                        {formatCredits(totalPotGc)} (
                        {playerEntryGc > 0 ? formatMultiplier(totalPotGc / playerEntryGc) : '—'})
                      </strong>
                    </p>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* STICKY MOBILE THUMB-DOCK (< md) */}
          <div
            data-mobile-thumb-bar="skin-jackpot-actions"
            className="order-2 sticky bottom-0 z-30 flex flex-col gap-1.5 rounded-2xl border border-[#00e701]/35 bg-[#0a121b]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.75)] backdrop-blur-md md:hidden"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
              <span className="truncate text-slate-300">
                Entry <strong className="font-black text-white">{formatCredits(playerEntryGc)}</strong> · Pot{' '}
                <strong className="font-black text-[#f5c451]">{formatCredits(totalPotGc)}</strong>
              </span>
              <span className="shrink-0 font-mono text-[11px] font-black text-[#00e701]">
                {playerWinPct.toFixed(1)}% WIN
              </span>
            </div>
            <button
              type="button"
              disabled={!canSpin}
              onClick={runJackpotSpin}
              className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Zap className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {spinning
                  ? 'Spinning Wheel…'
                  : `Spin Jackpot · ${formatCredits(playerEntryGc)}`}
              </span>
            </button>
          </div>

          {/* RIGHT PANEL: Pot Contenders & Deposited CS2 Skins */}
          <section className="order-4 flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 xl:order-3">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-white">
                  Pot Contenders ({contenders.length})
                </h3>
                <p className="text-[10px] text-[var(--text-muted)]">
                  Buff163-priced CS2 skins in current pot
                </p>
              </div>
              <span className="font-mono text-[11px] font-black text-[#f5c451] tabular-nums">
                {formatCredits(totalPotGc)}
              </span>
            </div>

            <div className="mt-2.5 max-h-[420px] flex-1 space-y-2 overflow-y-auto pr-1">
              {contenders.map((contender) => {
                const seg = segments.find((s) => s.contenderId === contender.id)
                const isWinner = Boolean(settlement && !spinning && settlement.winner.id === contender.id)
                return (
                  <div
                    key={contender.id}
                    className={`rounded-xl border p-2.5 transition ${
                      isWinner
                        ? 'border-[#00e701] bg-[#00e701]/12 shadow-[0_0_16px_rgba(0,231,1,0.2)]'
                        : contender.isPlayer
                          ? 'border-[#00e701]/45 bg-[#00e701]/[0.06]'
                          : 'border-[var(--border)] bg-[var(--bg-canvas)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full"
                          style={{
                            backgroundColor: contender.colorHex,
                            boxShadow: `0 0 8px ${contender.colorHex}`,
                          }}
                        />
                        <span className="truncate text-xs font-black text-white">
                          {contender.name}
                        </span>
                        <span
                          className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-black uppercase"
                          style={{
                            backgroundColor: `${contender.colorHex}24`,
                            color: contender.colorHex,
                          }}
                        >
                          {contender.tag}
                        </span>
                        {isWinner && <Crown className="h-3.5 w-3.5 shrink-0 text-[#f5c451]" />}
                      </div>

                      <div className="shrink-0 text-right tabular-nums">
                        <span className="block text-xs font-black text-white">
                          {formatCredits(contender.totalValueGc)}
                        </span>
                        <span
                          className="block font-mono text-[10px] font-black"
                          style={{ color: contender.colorHex }}
                        >
                          {(seg?.sharePct ?? 0).toFixed(2)}%
                        </span>
                      </div>
                    </div>

                    {/* Deposited CS2 Skins Strip */}
                    {contender.skins.length > 0 ? (
                      <div className="no-scrollbar mt-2 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5">
                        {contender.skins.map((skin) => (
                          <div
                            key={skin.id}
                            style={{ borderColor: `${skin.color}66`, backgroundColor: `${skin.color}14` }}
                            className="flex shrink-0 items-center gap-1.5 rounded-lg border px-1.5 py-1"
                          >
                            <img
                              src={skin.image || WEAPON_FALLBACK_SRC}
                              alt=""
                              loading="lazy"
                              onError={handleSkinImageError}
                              className="h-7 w-10 shrink-0 object-contain"
                            />
                            <div className="leading-tight">
                              <span className="block max-w-[104px] truncate text-[9.5px] font-extrabold text-white">
                                {skin.statTrak ? 'ST™ ' : ''}
                                {skin.name}
                              </span>
                              <span className="flex items-center gap-1 text-[9px] font-black tabular-nums">
                                <span style={{ color: skin.color }}>{skin.wear}</span>
                                <span className="text-[#00e701]">{formatCredits(skin.valueGc)}</span>
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-[#00e701]/35 bg-[#00e701]/10 px-2 py-1 text-[10px] font-bold text-[#00e701]">
                        <Ticket className="h-3.5 w-3.5 shrink-0" />
                        <span>Virtual GC Pot Ticket · {formatCredits(contender.gcTicketValue)}</span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="skin-jackpot"
        gameTitle="CS2 Skin Jackpot"
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default SkinJackpotGame
