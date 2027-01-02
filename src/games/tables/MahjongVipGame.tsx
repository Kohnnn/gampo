import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Compass,
  Crown,
  Flame,
  Layers,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Trophy,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextRoll, shuffle } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore } from '../../core/walletStore'

const GAME_SLUG = 'mahjong-vip' as GameSlug
const BASE_RTP_PCT = 96.2
const HOST_WIN_CUTIN = '/assets/games/hosts/host-mahjong-win.webp?v=2160'
const MIN_STAKE = 10
const MAX_STAKE = 5_000

export type MahjongSuit = 'man' | 'pin' | 'sou' | 'wind' | 'dragon'

export type MahjongTileCode =
  | '1m' | '2m' | '3m' | '4m' | '5m' | '6m' | '7m' | '8m' | '9m'
  | '1p' | '2p' | '3p' | '4p' | '5p' | '6p' | '7p' | '8p' | '9p'
  | '1s' | '2s' | '3s' | '4s' | '5s' | '6s' | '7s' | '8s' | '9s'
  | 'E' | 'S' | 'W' | 'N'
  | 'R' | 'G' | 'Wh'

export type SeatId = 'east' | 'south' | 'west' | 'north'
export type MahjongMeldType = 'chow' | 'pong' | 'kong'

export interface MahjongTile {
  id: string
  code: MahjongTileCode
  suit: MahjongSuit
  rank: number
  label: string
  shortName: string
}

export interface MahjongMeld {
  type: MahjongMeldType
  tiles: MahjongTile[]
  claimedFrom?: SeatId | 'self'
}

export interface MahjongFanResult {
  isWin: boolean
  tierName: string
  yakuList: string[]
  fan: number
  multiplier: number
}

export interface MahjongDiscardEntry {
  id: string
  tile: MahjongTile
  seat: SeatId
  turn: number
}

export interface MahjongDiscardAdvice {
  recommendedCode: MahjongTileCode
  waitsAfterDiscard: MahjongTileCode[]
  liveWaitCount: number
  isTenpaiDiscard: boolean
  reason: string
}

export const MAHJONG_TILE_CODES: readonly MahjongTileCode[] = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N',
  'R', 'G', 'Wh',
] as const

const TILE_INDEX_BY_CODE: Readonly<Record<MahjongTileCode, number>> = Object.fromEntries(
  MAHJONG_TILE_CODES.map((code, idx) => [code, idx]),
) as Record<MahjongTileCode, number>

const ORPHAN_INDICES: readonly number[] = [
  0, 8,     // 1m, 9m
  9, 17,    // 1p, 9p
  18, 26,   // 1s, 9s
  27, 28, 29, 30, // E, S, W, N
  31, 32, 33,     // R, G, Wh
]

const DRAGON_INDICES: readonly number[] = [31, 32, 33] // R, G, Wh

const CN_NUMERALS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const

const TILE_META: Readonly<
  Record<MahjongTileCode, { suit: MahjongSuit; rank: number; label: string; shortName: string }>
> = {
  '1m': { suit: 'man', rank: 1, label: '1萬', shortName: '1 Char' },
  '2m': { suit: 'man', rank: 2, label: '2萬', shortName: '2 Char' },
  '3m': { suit: 'man', rank: 3, label: '3萬', shortName: '3 Char' },
  '4m': { suit: 'man', rank: 4, label: '4萬', shortName: '4 Char' },
  '5m': { suit: 'man', rank: 5, label: '5萬', shortName: '5 Char' },
  '6m': { suit: 'man', rank: 6, label: '6萬', shortName: '6 Char' },
  '7m': { suit: 'man', rank: 7, label: '7萬', shortName: '7 Char' },
  '8m': { suit: 'man', rank: 8, label: '8萬', shortName: '8 Char' },
  '9m': { suit: 'man', rank: 9, label: '9萬', shortName: '9 Char' },
  '1p': { suit: 'pin', rank: 1, label: '1筒', shortName: '1 Circle' },
  '2p': { suit: 'pin', rank: 2, label: '2筒', shortName: '2 Circle' },
  '3p': { suit: 'pin', rank: 3, label: '3筒', shortName: '3 Circle' },
  '4p': { suit: 'pin', rank: 4, label: '4筒', shortName: '4 Circle' },
  '5p': { suit: 'pin', rank: 5, label: '5筒', shortName: '5 Circle' },
  '6p': { suit: 'pin', rank: 6, label: '6筒', shortName: '6 Circle' },
  '7p': { suit: 'pin', rank: 7, label: '7筒', shortName: '7 Circle' },
  '8p': { suit: 'pin', rank: 8, label: '8筒', shortName: '8 Circle' },
  '9p': { suit: 'pin', rank: 9, label: '9筒', shortName: '9 Circle' },
  '1s': { suit: 'sou', rank: 1, label: '1索', shortName: '1 Bamboo' },
  '2s': { suit: 'sou', rank: 2, label: '2索', shortName: '2 Bamboo' },
  '3s': { suit: 'sou', rank: 3, label: '3索', shortName: '3 Bamboo' },
  '4s': { suit: 'sou', rank: 4, label: '4索', shortName: '4 Bamboo' },
  '5s': { suit: 'sou', rank: 5, label: '5索', shortName: '5 Bamboo' },
  '6s': { suit: 'sou', rank: 6, label: '6索', shortName: '6 Bamboo' },
  '7s': { suit: 'sou', rank: 7, label: '7索', shortName: '7 Bamboo' },
  '8s': { suit: 'sou', rank: 8, label: '8索', shortName: '8 Bamboo' },
  '9s': { suit: 'sou', rank: 9, label: '9索', shortName: '9 Bamboo' },
  E: { suit: 'wind', rank: 1, label: '東', shortName: 'East Wind' },
  S: { suit: 'wind', rank: 2, label: '南', shortName: 'South Wind' },
  W: { suit: 'wind', rank: 3, label: '西', shortName: 'West Wind' },
  N: { suit: 'wind', rank: 4, label: '北', shortName: 'North Wind' },
  R: { suit: 'dragon', rank: 1, label: '中', shortName: 'Red Dragon' },
  G: { suit: 'dragon', rank: 2, label: '發', shortName: 'Green Dragon' },
  Wh: { suit: 'dragon', rank: 3, label: '白', shortName: 'White Dragon' },
}

export const MAHJONG_FAN_LADDER = [
  {
    id: 'grand',
    multiplier: 50,
    fan: 13,
    title: 'Big Three Dragons / Thirteen Orphans',
    detail: 'All 3 Dragon Pongs or all 13 Terminals & Honors',
    accent: '#fde047',
  },
  {
    id: 'imperial',
    multiplier: 16,
    fan: 8,
    title: 'Seven Pairs / Full Flush (Qing Yi Se)',
    detail: '7 Pairs (Qi Dui) or Pure Single Numbered Suit',
    accent: '#f5cf6b',
  },
  {
    id: 'high',
    multiplier: 8,
    fan: 5,
    title: 'All Pongs / Half Flush (Hun Yi Se)',
    detail: '4 Triplets (Dui Dui Hu) or 1 Suit + Honors',
    accent: '#34d399',
  },
  {
    id: 'mid',
    multiplier: 4,
    fan: 3,
    title: 'All Chows (Ping Hu) / Dragon Pong',
    detail: '4 Sequences or any Red / Green / White Dragon Pong',
    accent: '#38bdf8',
  },
  {
    id: 'base',
    multiplier: 2,
    fan: 1,
    title: 'Chicken Hand / Standard Hu',
    detail: 'Any valid 4 Melds + 1 Pair winning hand',
    accent: '#cbd5e1',
  },
] as const

const STAKE_PRESETS = [10, 50, 100, 500, 1000, 5000] as const
const MOBILE_STAKE_PRESETS = [10, 100, 500, 1000, 5000] as const

const SEAT_META: Readonly<Record<SeatId, { wind: string; name: string; title: string }>> = {
  east: { wind: '東', name: 'You (East)', title: 'VIP Seat' },
  south: { wind: '南', name: 'Baron Wu', title: 'South Rival' },
  west: { wind: '西', name: 'Master Chen', title: 'West Rival' },
  north: { wind: '北', name: 'Lady Lin', title: 'North Rival' },
}

const NEXT_SEAT: Readonly<Record<SeatId, SeatId>> = {
  east: 'south',
  south: 'west',
  west: 'north',
  north: 'east',
}

type TileLike = MahjongTile | MahjongTileCode

function toTileCode(tile: TileLike): MahjongTileCode {
  return typeof tile === 'string' ? tile : tile.code
}

export function createMahjongTile(code: MahjongTileCode, copyIndex = 0): MahjongTile {
  const meta = TILE_META[code]
  return {
    id: `${code}-${copyIndex}`,
    code,
    suit: meta.suit,
    rank: meta.rank,
    label: meta.label,
    shortName: meta.shortName,
  }
}

export function sortMahjongTiles(tiles: readonly MahjongTile[]): MahjongTile[] {
  return [...tiles].sort((a, b) => {
    const diff = TILE_INDEX_BY_CODE[a.code] - TILE_INDEX_BY_CODE[b.code]
    if (diff !== 0) return diff
    return a.id.localeCompare(b.id)
  })
}

/**
 * Builds the complete authentic 136-tile Mahjong wall (34 unique tile kinds × 4 copies)
 * and shuffles it deterministically using `src/core/rng.ts`.
 */
export function createMahjongWall(scope = 'mahjong-vip:wall'): MahjongTile[] {
  const tiles: MahjongTile[] = []
  for (const code of MAHJONG_TILE_CODES) {
    for (let copy = 0; copy < 4; copy += 1) {
      tiles.push(createMahjongTile(code, copy))
    }
  }
  return shuffle(scope, tiles)
}

interface ResolvedMeld {
  type: MahjongMeldType
  firstIndex: number
}

function buildCountHistogram(tiles: readonly TileLike[]): Int8Array {
  const counts = new Int8Array(34)
  for (const tile of tiles) {
    const idx = TILE_INDEX_BY_CODE[toTileCode(tile)]
    if (idx !== undefined) counts[idx] += 1
  }
  return counts
}

function isValidTileCopyTotal(
  concealed: readonly TileLike[],
  openMelds: readonly MahjongMeld[],
): boolean {
  const totals = buildCountHistogram(concealed)
  for (const meld of openMelds) {
    for (const tile of meld.tiles) {
      const idx = TILE_INDEX_BY_CODE[tile.code]
      if (idx !== undefined) totals[idx] += 1
    }
  }
  for (let i = 0; i < 34; i += 1) {
    if (totals[i] > 4) return false
  }
  return true
}

function isThirteenOrphansHistogram(counts: Int8Array, totalTiles: number): boolean {
  if (totalTiles !== 14) return false
  let pairFound = false
  for (let i = 0; i < 34; i += 1) {
    const c = counts[i]
    if (c === 0) continue
    if (!ORPHAN_INDICES.includes(i)) return false
  }
  for (const idx of ORPHAN_INDICES) {
    const c = counts[idx]
    if (c === 0) return false
    if (c === 2) pairFound = true
    else if (c > 2) return false
  }
  return pairFound
}

function isSevenPairsHistogram(counts: Int8Array, totalTiles: number): boolean {
  if (totalTiles !== 14) return false
  let pairs = 0
  for (let i = 0; i < 34; i += 1) {
    const c = counts[i]
    if (c === 0) continue
    if (c === 2) pairs += 1
    else if (c === 4) pairs += 2
    else return false
  }
  return pairs === 7
}

function canFormMeldsOnly(counts: Int8Array, meldsNeeded: number): boolean {
  if (meldsNeeded === 0) {
    for (let i = 0; i < 34; i += 1) {
      if (counts[i] !== 0) return false
    }
    return true
  }

  let first = -1
  for (let i = 0; i < 34; i += 1) {
    if (counts[i] > 0) {
      first = i
      break
    }
  }
  if (first === -1) return false

  // Try Triplet (Pong)
  if (counts[first] >= 3) {
    counts[first] -= 3
    if (canFormMeldsOnly(counts, meldsNeeded - 1)) {
      counts[first] += 3
      return true
    }
    counts[first] += 3
  }

  // Try Sequence (Chow) within numbered suits (indices 0..26, rank 1..7)
  if (first < 27 && first % 9 <= 6 && counts[first + 1] > 0 && counts[first + 2] > 0) {
    counts[first] -= 1
    counts[first + 1] -= 1
    counts[first + 2] -= 1
    if (canFormMeldsOnly(counts, meldsNeeded - 1)) {
      counts[first] += 1
      counts[first + 1] += 1
      counts[first + 2] += 1
      return true
    }
    counts[first] += 1
    counts[first + 1] += 1
    counts[first + 2] += 1
  }

  return false
}

function collectMeldDecompositions(
  counts: Int8Array,
  meldsNeeded: number,
  acc: ResolvedMeld[],
  out: ResolvedMeld[][],
): void {
  if (out.length >= 24) return
  if (meldsNeeded === 0) {
    for (let i = 0; i < 34; i += 1) {
      if (counts[i] !== 0) return
    }
    out.push([...acc])
    return
  }

  let first = -1
  for (let i = 0; i < 34; i += 1) {
    if (counts[i] > 0) {
      first = i
      break
    }
  }
  if (first === -1) return

  if (counts[first] >= 3) {
    counts[first] -= 3
    acc.push({ type: 'pong', firstIndex: first })
    collectMeldDecompositions(counts, meldsNeeded - 1, acc, out)
    acc.pop()
    counts[first] += 3
  }

  if (first < 27 && first % 9 <= 6 && counts[first + 1] > 0 && counts[first + 2] > 0) {
    counts[first] -= 1
    counts[first + 1] -= 1
    counts[first + 2] -= 1
    acc.push({ type: 'chow', firstIndex: first })
    collectMeldDecompositions(counts, meldsNeeded - 1, acc, out)
    acc.pop()
    counts[first] += 1
    counts[first + 1] += 1
    counts[first + 2] += 1
  }
}

/**
 * Checks whether the concealed tiles (+ optional open melds) form a valid winning Mahjong hand:
 * - Standard 4 Melds + 1 Pair
 * - Seven Pairs (Qi Dui, concealed)
 * - Thirteen Orphans (Shi San Yao, concealed)
 */
export function isWinningMahjongHand(
  concealedTiles: readonly TileLike[],
  openMelds: readonly MahjongMeld[] = [],
): boolean {
  const meldsNeeded = 4 - openMelds.length
  if (meldsNeeded < 0) return false
  const expectedConcealed = meldsNeeded * 3 + 2
  if (concealedTiles.length !== expectedConcealed) return false
  if (!isValidTileCopyTotal(concealedTiles, openMelds)) return false

  const counts = buildCountHistogram(concealedTiles)

  if (openMelds.length === 0) {
    if (isThirteenOrphansHistogram(counts, concealedTiles.length)) return true
    if (isSevenPairsHistogram(counts, concealedTiles.length)) return true
  }

  for (let pairIdx = 0; pairIdx < 34; pairIdx += 1) {
    if (counts[pairIdx] >= 2) {
      counts[pairIdx] -= 2
      const ok = canFormMeldsOnly(counts, meldsNeeded)
      counts[pairIdx] += 2
      if (ok) return true
    }
  }

  return false
}

/**
 * Computes all waiting tiles (Tenpai waits) that complete a 13-tile (or open-meld-adjusted) hand.
 */
export function findWaitingTiles(
  concealedTiles: readonly TileLike[],
  openMelds: readonly MahjongMeld[] = [],
): MahjongTileCode[] {
  const meldsNeeded = 4 - openMelds.length
  if (meldsNeeded < 0) return []
  const expectedWaiting = meldsNeeded * 3 + 1
  if (concealedTiles.length !== expectedWaiting) return []

  const totalCounts = buildCountHistogram(concealedTiles)
  for (const meld of openMelds) {
    for (const tile of meld.tiles) {
      totalCounts[TILE_INDEX_BY_CODE[tile.code]] += 1
    }
  }

  const concealedCodes: MahjongTileCode[] = concealedTiles.map(toTileCode)
  const waits: MahjongTileCode[] = []

  for (let idx = 0; idx < 34; idx += 1) {
    if (totalCounts[idx] >= 4) continue
    const candidate = MAHJONG_TILE_CODES[idx]
    if (isWinningMahjongHand([...concealedCodes, candidate], openMelds)) {
      waits.push(candidate)
    }
  }

  return waits
}

export function canClaimPong(
  concealedTiles: readonly TileLike[],
  discardedTile: TileLike,
): boolean {
  const target = toTileCode(discardedTile)
  let matches = 0
  for (const tile of concealedTiles) {
    if (toTileCode(tile) === target) matches += 1
  }
  return matches >= 2
}

export function canClaimKong(
  concealedTiles: readonly TileLike[],
  discardedTile: TileLike,
): boolean {
  const target = toTileCode(discardedTile)
  let matches = 0
  for (const tile of concealedTiles) {
    if (toTileCode(tile) === target) matches += 1
  }
  return matches >= 3
}

export function getChowOptions(
  concealedTiles: readonly TileLike[],
  discardedTile: TileLike,
): [MahjongTileCode, MahjongTileCode][] {
  const targetCode = toTileCode(discardedTile)
  const meta = TILE_META[targetCode]
  if (!meta || meta.suit === 'wind' || meta.suit === 'dragon') return []

  const suffix = meta.suit === 'man' ? 'm' : meta.suit === 'pin' ? 'p' : 's'
  const r = meta.rank
  const present = new Set<MahjongTileCode>(concealedTiles.map(toTileCode))
  const options: [MahjongTileCode, MahjongTileCode][] = []

  const pairs: [number, number][] = [
    [r - 2, r - 1],
    [r - 1, r + 1],
    [r + 1, r + 2],
  ]

  for (const [a, b] of pairs) {
    if (a < 1 || b > 9) continue
    const codeA = `${a}${suffix}` as MahjongTileCode
    const codeB = `${b}${suffix}` as MahjongTileCode
    if (present.has(codeA) && present.has(codeB)) {
      options.push([codeA, codeB])
    }
  }

  return options
}

export function canClaimChow(
  concealedTiles: readonly TileLike[],
  discardedTile: TileLike,
): boolean {
  return getChowOptions(concealedTiles, discardedTile).length > 0
}

function getSuitProfile(
  concealedTiles: readonly TileLike[],
  openMelds: readonly MahjongMeld[],
): { numberedSuits: Set<MahjongSuit>; hasHonors: boolean } {
  const numberedSuits = new Set<MahjongSuit>()
  let hasHonors = false

  const visit = (code: MahjongTileCode) => {
    const suit = TILE_META[code].suit
    if (suit === 'wind' || suit === 'dragon') {
      hasHonors = true
    } else {
      numberedSuits.add(suit)
    }
  }

  for (const tile of concealedTiles) visit(toTileCode(tile))
  for (const meld of openMelds) {
    for (const tile of meld.tiles) visit(tile.code)
  }

  return { numberedSuits, hasHonors }
}

/**
 * Evaluates the authentic Mahjong Fan / Yaku payout tier for a winning hand:
 * - 50× : Big Three Dragons / Thirteen Orphans
 * - 16× : Seven Pairs (Qi Dui) / Full Flush (Qing Yi Se)
 * -  8× : All Pongs (Dui Dui Hu) / Half Flush (Hun Yi Se)
 * -  4× : All Chows (Ping Hu) / Dragon Pong
 * -  2× : Chicken Hand / Standard Hu
 */
export function scoreMahjongFan(
  concealedTiles: readonly TileLike[],
  openMelds: readonly MahjongMeld[] = [],
  options?: { isTsumo?: boolean },
): MahjongFanResult {
  if (!isWinningMahjongHand(concealedTiles, openMelds)) {
    return { isWin: false, tierName: 'No Hu', yakuList: [], fan: 0, multiplier: 0 }
  }

  const counts = buildCountHistogram(concealedTiles)
  const { numberedSuits, hasHonors } = getSuitProfile(concealedTiles, openMelds)
  const isFullFlush = numberedSuits.size === 1 && !hasHonors
  const isHalfFlush = numberedSuits.size === 1 && hasHonors

  // 1. Thirteen Orphans (50×)
  if (openMelds.length === 0 && isThirteenOrphansHistogram(counts, concealedTiles.length)) {
    const yakuList = ['Thirteen Orphans (Shi San Yao)']
    if (options?.isTsumo) yakuList.push('Self-Draw (Tsumo)')
    return {
      isWin: true,
      tierName: 'Thirteen Orphans',
      yakuList,
      fan: 13,
      multiplier: 50,
    }
  }

  let best: MahjongFanResult = {
    isWin: true,
    tierName: 'Standard Hu',
    yakuList: ['Chicken Hand / Standard Hu'],
    fan: 1,
    multiplier: 2,
  }

  const consider = (candidate: MahjongFanResult) => {
    if (
      candidate.multiplier > best.multiplier ||
      (candidate.multiplier === best.multiplier && candidate.yakuList.length > best.yakuList.length)
    ) {
      best = candidate
    }
  }

  // 2. Seven Pairs (16×)
  if (openMelds.length === 0 && isSevenPairsHistogram(counts, concealedTiles.length)) {
    const yakuList = ['Seven Pairs (Qi Dui)']
    if (isFullFlush) yakuList.unshift('Full Flush (Qing Yi Se)')
    else if (isHalfFlush) yakuList.push('Half Flush (Hun Yi Se)')
    if (options?.isTsumo) yakuList.push('Self-Draw (Tsumo)')
    consider({
      isWin: true,
      tierName: isFullFlush ? 'Full Flush · Seven Pairs' : 'Seven Pairs (Qi Dui)',
      yakuList,
      fan: 8,
      multiplier: 16,
    })
  }

  // 3. Standard 4-Meld + 1-Pair decompositions (evaluate every valid split to award max Yaku)
  const openResolved: ResolvedMeld[] = openMelds.map((meld) => {
    const sortedIndices = meld.tiles.map((t) => TILE_INDEX_BY_CODE[t.code]).sort((a, b) => a - b)
    return {
      type: meld.type,
      firstIndex: sortedIndices[0] ?? 0,
    }
  })
  const meldsNeeded = 4 - openMelds.length

  for (let pairIdx = 0; pairIdx < 34; pairIdx += 1) {
    if (counts[pairIdx] < 2) continue
    counts[pairIdx] -= 2
    const splits: ResolvedMeld[][] = []
    collectMeldDecompositions(counts, meldsNeeded, [], splits)
    counts[pairIdx] += 2

    for (const concealedSplit of splits) {
      const allMelds = [...openResolved, ...concealedSplit]
      const dragonPongs = new Set<number>()
      let pongOrKongCount = 0
      let chowCount = 0

      for (const meld of allMelds) {
        if (meld.type === 'pong' || meld.type === 'kong') {
          pongOrKongCount += 1
          if (DRAGON_INDICES.includes(meld.firstIndex)) {
            dragonPongs.add(meld.firstIndex)
          }
        } else {
          chowCount += 1
        }
      }

      const isBigThreeDragons = dragonPongs.size === 3
      const isAllPongs = pongOrKongCount === 4
      const isAllChows = chowCount === 4
      const hasDragonPong = dragonPongs.size >= 1

      const yakuList: string[] = []
      if (isBigThreeDragons) yakuList.push('Big Three Dragons (Da San Yuan)')
      if (isFullFlush) yakuList.push('Full Flush (Qing Yi Se)')
      if (isAllPongs) yakuList.push('All Pongs (Dui Dui Hu)')
      if (isHalfFlush) yakuList.push('Half Flush (Hun Yi Se)')
      if (isAllChows) yakuList.push('All Chows (Ping Hu)')
      if (!isBigThreeDragons && hasDragonPong) yakuList.push('Dragon Pong')
      if (yakuList.length === 0) yakuList.push('Chicken Hand / Standard Hu')
      if (options?.isTsumo) yakuList.push('Self-Draw (Tsumo)')

      let multiplier = 2
      let fan = 1
      let tierName = 'Standard Hu'

      if (isBigThreeDragons) {
        multiplier = 50
        fan = 13
        tierName = 'Big Three Dragons'
      } else if (isFullFlush) {
        multiplier = 16
        fan = 8
        tierName = 'Full Flush (Qing Yi Se)'
      } else if (isAllPongs) {
        multiplier = 8
        fan = 5
        tierName = 'All Pongs (Dui Dui Hu)'
      } else if (isHalfFlush) {
        multiplier = 8
        fan = 5
        tierName = 'Half Flush (Hun Yi Se)'
      } else if (isAllChows) {
        multiplier = 4
        fan = 3
        tierName = 'All Chows (Ping Hu)'
      } else if (hasDragonPong) {
        multiplier = 4
        fan = 3
        tierName = 'Dragon Pong'
      }

      consider({ isWin: true, tierName, yakuList, fan, multiplier })
    }
  }

  return best
}

function evaluateHandCohesion(codes: readonly MahjongTileCode[]): number {
  const counts = buildCountHistogram(codes)
  let score = 0

  // Completed triplets & pairs
  const work = new Int8Array(counts)
  for (let i = 0; i < 34; i += 1) {
    if (work[i] >= 3) {
      score += 14
      work[i] -= 3
    }
  }

  // Completed chows in numbered suits
  for (let suitBase = 0; suitBase < 27; suitBase += 9) {
    for (let r = 0; r <= 6; r += 1) {
      const idx = suitBase + r
      while (work[idx] > 0 && work[idx + 1] > 0 && work[idx + 2] > 0) {
        score += 13
        work[idx] -= 1
        work[idx + 1] -= 1
        work[idx + 2] -= 1
      }
    }
  }

  // Remaining pairs & suited proto-runs
  for (let i = 0; i < 34; i += 1) {
    if (work[i] >= 2) {
      score += i >= 31 ? 7 : 5.5 // Dragon pairs carry extra Fan potential
      work[i] -= 2
    }
  }

  for (let suitBase = 0; suitBase < 27; suitBase += 9) {
    for (let r = 0; r <= 7; r += 1) {
      const idx = suitBase + r
      if (work[idx] > 0 && work[idx + 1] > 0) {
        const isOpenEnded = r > 0 && r < 7
        score += isOpenEnded ? 4 : 2.5
        work[idx] -= 1
        work[idx + 1] -= 1
      }
    }
    for (let r = 0; r <= 6; r += 1) {
      const idx = suitBase + r
      if (work[idx] > 0 && work[idx + 2] > 0) {
        score += 1.8
        work[idx] -= 1
        work[idx + 2] -= 1
      }
    }
  }

  // Penalty for isolated wind/terminal tiles
  for (let i = 0; i < 34; i += 1) {
    if (work[i] > 0) {
      if (i >= 27 && i <= 30) score -= 1.6 * work[i]
      else if (i >= 31) score -= 0.4 * work[i]
      else if (i % 9 === 0 || i % 9 === 8) score -= 0.9 * work[i]
    }
  }

  return score
}

/**
 * Recommends the strongest discard for a 14-tile (or active-turn) hand:
 * prioritizes Tenpai discards with the widest live waiting tiles, or highest remaining hand cohesion.
 */
export function recommendMahjongDiscard(
  concealedTiles: readonly TileLike[],
  openMelds: readonly MahjongMeld[] = [],
  visibleCounts?: Readonly<Partial<Record<MahjongTileCode, number>>>,
): MahjongDiscardAdvice | null {
  if (concealedTiles.length === 0) return null
  const codes = concealedTiles.map(toTileCode)
  const seen = new Set<MahjongTileCode>()

  let bestTenpai: MahjongDiscardAdvice | null = null
  let bestCohesionCode: MahjongTileCode = codes[codes.length - 1]
  let bestCohesionScore = -Infinity

  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i]
    if (seen.has(code)) continue
    seen.add(code)

    const remaining = [...codes.slice(0, i), ...codes.slice(i + 1)]
    const waits = findWaitingTiles(remaining, openMelds)

    if (waits.length > 0) {
      let liveWaitCount = 0
      for (const w of waits) {
        const seenCopies = visibleCounts?.[w] ?? 0
        liveWaitCount += Math.max(0, 4 - seenCopies)
      }
      if (
        !bestTenpai ||
        liveWaitCount > bestTenpai.liveWaitCount ||
        (liveWaitCount === bestTenpai.liveWaitCount && waits.length > bestTenpai.waitsAfterDiscard.length)
      ) {
        bestTenpai = {
          recommendedCode: code,
          waitsAfterDiscard: waits,
          liveWaitCount,
          isTenpaiDiscard: true,
          reason: `Discard ${TILE_META[code].label} for Tenpai (${waits.length} wait${waits.length === 1 ? '' : 's'})`,
        }
      }
    }

    const cohesion = evaluateHandCohesion(remaining)
    if (cohesion > bestCohesionScore) {
      bestCohesionScore = cohesion
      bestCohesionCode = code
    }
  }

  if (bestTenpai) return bestTenpai

  return {
    recommendedCode: bestCohesionCode,
    waitsAfterDiscard: [],
    liveWaitCount: 0,
    isTenpaiDiscard: false,
    reason: `Trim ${TILE_META[bestCohesionCode].label} to sharpen melds`,
  }
}

function findConcealedKongCodes(concealedTiles: readonly MahjongTile[]): MahjongTileCode[] {
  const counts = buildCountHistogram(concealedTiles)
  const kongs: MahjongTileCode[] = []
  for (let i = 0; i < 34; i += 1) {
    if (counts[i] === 4) kongs.push(MAHJONG_TILE_CODES[i])
  }
  return kongs
}

// ============================================================================
// HIGH-DPI 3D-BEVELED IVORY & JADE MAHJONG TILE CANVAS RENDERER (ZERO SVG!)
// ============================================================================

const TILE_SPRITE_CACHE = new Map<string, HTMLCanvasElement>()

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

function drawPinCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  tone: 'jade' | 'sapphire' | 'crimson',
): void {
  const outerColors = {
    jade: ['#10b981', '#047857', '#022c22'],
    sapphire: ['#3b82f6', '#1d4ed8', '#172554'],
    crimson: ['#ef4444', '#b91c1c', '#450a0a'],
  }[tone]

  // Outer enameled rim
  const rimGrad = ctx.createRadialGradient(
    cx - radius * 0.25,
    cy - radius * 0.25,
    radius * 0.1,
    cx,
    cy,
    radius,
  )
  rimGrad.addColorStop(0, outerColors[0])
  rimGrad.addColorStop(0.7, outerColors[1])
  rimGrad.addColorStop(1, outerColors[2])

  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.fillStyle = rimGrad
  ctx.fill()

  // Inner ivory ring
  ctx.beginPath()
  ctx.arc(cx, cy, radius * 0.66, 0, Math.PI * 2)
  ctx.strokeStyle = '#fff9eb'
  ctx.lineWidth = Math.max(1, radius * 0.16)
  ctx.stroke()

  // Inner jewel core
  ctx.beginPath()
  ctx.arc(cx, cy, radius * 0.34, 0, Math.PI * 2)
  ctx.fillStyle = tone === 'crimson' ? '#fde047' : '#fffdf6'
  ctx.fill()

  ctx.beginPath()
  ctx.arc(cx, cy, radius * 0.18, 0, Math.PI * 2)
  ctx.fillStyle = outerColors[1]
  ctx.fill()
}

function drawBambooStick(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  tone: 'jade' | 'sapphire' | 'crimson',
  angleRad = 0,
): void {
  const palette = {
    jade: ['#34d399', '#059669', '#064e3b'],
    sapphire: ['#60a5fa', '#2563eb', '#1e3a8a'],
    crimson: ['#f87171', '#dc2626', '#7f1d1d'],
  }[tone]

  ctx.save()
  ctx.translate(x, y)
  if (angleRad !== 0) ctx.rotate(angleRad)

  const grad = ctx.createLinearGradient(-w / 2, 0, w / 2, 0)
  grad.addColorStop(0, palette[2])
  grad.addColorStop(0.35, palette[0])
  grad.addColorStop(0.65, palette[1])
  grad.addColorStop(1, palette[2])

  drawRoundedRectPath(ctx, -w / 2, -h / 2, w, h, w * 0.48)
  ctx.fillStyle = grad
  ctx.fill()

  // Center bamboo node notch
  ctx.fillStyle = '#fff9eb'
  ctx.fillRect(-w * 0.32, -h * 0.05, w * 0.64, Math.max(1.2, h * 0.1))

  // Top & bottom glossy highlights
  ctx.fillStyle = 'rgba(255,255,255,0.45)'
  ctx.fillRect(-w * 0.18, -h * 0.36, w * 0.22, h * 0.22)
  ctx.fillRect(-w * 0.18, h * 0.14, w * 0.22, h * 0.22)

  ctx.restore()
}

function drawJadeCraneEmblem(
  ctx: CanvasRenderingContext2D,
  fx: number,
  fy: number,
  fw: number,
  fh: number,
): void {
  const cx = fx + fw * 0.5
  const cy = fy + fh * 0.54
  const r = Math.min(fw, fh) * 0.33

  // Emerald tail fan feathers
  const featherAngles = [-0.65, -0.32, 0, 0.32, 0.65]
  for (const ang of featherAngles) {
    ctx.save()
    ctx.translate(cx, cy + r * 0.38)
    ctx.rotate(ang)
    ctx.beginPath()
    ctx.ellipse(0, -r * 0.72, r * 0.19, r * 0.68, 0, 0, Math.PI * 2)
    ctx.fillStyle = ang === 0 ? '#059669' : '#10b981'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(0, -r * 1.05, r * 0.11, 0, Math.PI * 2)
    ctx.fillStyle = '#f5cf6b'
    ctx.fill()
    ctx.restore()
  }

  // Crane body & neck
  ctx.beginPath()
  ctx.ellipse(cx, cy + r * 0.28, r * 0.36, r * 0.44, 0, 0, Math.PI * 2)
  ctx.fillStyle = '#047857'
  ctx.fill()

  ctx.beginPath()
  ctx.ellipse(cx, cy + r * 0.25, r * 0.22, r * 0.28, 0, 0, Math.PI * 2)
  ctx.fillStyle = '#fde68a'
  ctx.fill()

  // Head & ruby crest
  ctx.beginPath()
  ctx.arc(cx, cy - r * 0.36, r * 0.21, 0, Math.PI * 2)
  ctx.fillStyle = '#065f46'
  ctx.fill()

  ctx.beginPath()
  ctx.arc(cx, cy - r * 0.52, r * 0.11, 0, Math.PI * 2)
  ctx.fillStyle = '#dc2626'
  ctx.fill()

  // Golden beak
  ctx.beginPath()
  ctx.moveTo(cx + r * 0.16, cy - r * 0.38)
  ctx.lineTo(cx + r * 0.48, cy - r * 0.32)
  ctx.lineTo(cx + r * 0.16, cy - r * 0.25)
  ctx.closePath()
  ctx.fillStyle = '#f59e0b'
  ctx.fill()

  // Eye
  ctx.beginPath()
  ctx.arc(cx + r * 0.06, cy - r * 0.38, Math.max(1, r * 0.06), 0, Math.PI * 2)
  ctx.fillStyle = '#fffdf6'
  ctx.fill()
}

function drawTileFaceGlyph(
  ctx: CanvasRenderingContext2D,
  code: MahjongTileCode,
  fx: number,
  fy: number,
  fw: number,
  fh: number,
): void {
  const meta = TILE_META[code]
  const cx = fx + fw / 2

  // Corner micro-index for instant readability at all sizes
  const cornerText =
    meta.suit === 'man' || meta.suit === 'pin' || meta.suit === 'sou'
      ? String(meta.rank)
      : meta.suit === 'wind'
        ? code
        : code === 'R'
          ? '中'
          : code === 'G'
            ? '發'
            : '白'

  if (fw >= 28) {
    ctx.save()
    ctx.font = `800 ${Math.max(7, Math.round(fw * 0.21))}px ui-sans-serif, system-ui, sans-serif`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle =
      meta.suit === 'man' || code === 'R'
        ? '#b91c1c'
        : meta.suit === 'sou' || code === 'G'
          ? '#047857'
          : '#1e3a8a'
    ctx.fillText(cornerText, fx + fw * 0.1, fy + fh * 0.06)
    ctx.restore()
  }

  if (meta.suit === 'man') {
    // Upper calligraphy numeral (charcoal lacquer)
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 ${Math.round(fw * 0.5)}px "Noto Serif SC", "Songti SC", Georgia, serif`
    ctx.fillStyle = '#18222f'
    ctx.shadowColor = 'rgba(0,0,0,0.16)'
    ctx.shadowBlur = 1.5
    ctx.shadowOffsetY = 1
    ctx.fillText(CN_NUMERALS[meta.rank], cx, fy + fh * 0.34)

    // Lower imperial crimson 萬 seal
    const redGrad = ctx.createLinearGradient(cx, fy + fh * 0.5, cx, fy + fh * 0.9)
    redGrad.addColorStop(0, '#ef4444')
    redGrad.addColorStop(0.55, '#b91c1c')
    redGrad.addColorStop(1, '#7f1d1d')
    ctx.font = `900 ${Math.round(fw * 0.54)}px "Noto Serif SC", "Songti SC", Georgia, serif`
    ctx.fillStyle = redGrad
    ctx.fillText('萬', cx, fy + fh * 0.72)
    ctx.restore()
    return
  }

  if (meta.suit === 'pin') {
    const r = meta.rank
    if (r === 1) {
      // Grand imperial jade-and-gold rosette medallion
      const bigR = Math.min(fw * 0.34, fh * 0.27)
      const cy = fy + fh * 0.54
      drawPinCircle(ctx, cx, cy, bigR, 'jade')
      // Petals around center
      for (let i = 0; i < 8; i += 1) {
        const ang = (i * Math.PI) / 4
        ctx.beginPath()
        ctx.arc(
          cx + Math.cos(ang) * bigR * 0.56,
          cy + Math.sin(ang) * bigR * 0.56,
          bigR * 0.14,
          0,
          Math.PI * 2,
        )
        ctx.fillStyle = i % 2 === 0 ? '#dc2626' : '#f5cf6b'
        ctx.fill()
      }
      ctx.beginPath()
      ctx.arc(cx, cy, bigR * 0.22, 0, Math.PI * 2)
      ctx.fillStyle = '#dc2626'
      ctx.fill()
      return
    }

    const layouts: Record<number, Array<[number, number, 'jade' | 'sapphire' | 'crimson']>> = {
      2: [
        [0.5, 0.33, 'jade'],
        [0.5, 0.71, 'sapphire'],
      ],
      3: [
        [0.31, 0.27, 'sapphire'],
        [0.5, 0.52, 'crimson'],
        [0.69, 0.77, 'jade'],
      ],
      4: [
        [0.33, 0.33, 'sapphire'],
        [0.67, 0.33, 'jade'],
        [0.33, 0.71, 'jade'],
        [0.67, 0.71, 'sapphire'],
      ],
      5: [
        [0.31, 0.29, 'sapphire'],
        [0.69, 0.29, 'jade'],
        [0.5, 0.53, 'crimson'],
        [0.31, 0.77, 'jade'],
        [0.69, 0.77, 'sapphire'],
      ],
      6: [
        [0.33, 0.26, 'jade'],
        [0.67, 0.26, 'jade'],
        [0.33, 0.55, 'crimson'],
        [0.67, 0.55, 'crimson'],
        [0.33, 0.78, 'crimson'],
        [0.67, 0.78, 'crimson'],
      ],
      7: [
        [0.27, 0.24, 'jade'],
        [0.5, 0.31, 'jade'],
        [0.73, 0.38, 'jade'],
        [0.33, 0.6, 'crimson'],
        [0.67, 0.6, 'crimson'],
        [0.33, 0.8, 'crimson'],
        [0.67, 0.8, 'crimson'],
      ],
      8: [
        [0.34, 0.23, 'sapphire'],
        [0.66, 0.23, 'sapphire'],
        [0.34, 0.43, 'sapphire'],
        [0.66, 0.43, 'sapphire'],
        [0.34, 0.63, 'sapphire'],
        [0.66, 0.63, 'sapphire'],
        [0.34, 0.83, 'sapphire'],
        [0.66, 0.83, 'sapphire'],
      ],
      9: [
        [0.27, 0.26, 'jade'],
        [0.5, 0.26, 'jade'],
        [0.73, 0.26, 'jade'],
        [0.27, 0.53, 'crimson'],
        [0.5, 0.53, 'crimson'],
        [0.73, 0.53, 'crimson'],
        [0.27, 0.8, 'sapphire'],
        [0.5, 0.8, 'sapphire'],
        [0.73, 0.8, 'sapphire'],
      ],
    }

    const pts = layouts[r] ?? []
    const discR = r >= 7 ? fw * 0.115 : r >= 4 ? fw * 0.145 : fw * 0.175
    for (const [px, py, tone] of pts) {
      drawPinCircle(ctx, fx + fw * px, fy + fh * py, discR, tone)
    }
    return
  }

  if (meta.suit === 'sou') {
    const r = meta.rank
    if (r === 1) {
      drawJadeCraneEmblem(ctx, fx, fy, fw, fh)
      return
    }

    const stickW = Math.max(2.6, fw * (r >= 7 ? 0.11 : 0.13))
    const stickH = fh * (r >= 7 ? 0.21 : 0.25)

    const bambooLayouts: Record<
      number,
      Array<[number, number, 'jade' | 'sapphire' | 'crimson', number?]>
    > = {
      2: [
        [0.5, 0.35, 'sapphire'],
        [0.5, 0.7, 'jade'],
      ],
      3: [
        [0.5, 0.31, 'sapphire'],
        [0.34, 0.7, 'jade'],
        [0.66, 0.7, 'jade'],
      ],
      4: [
        [0.35, 0.34, 'sapphire'],
        [0.65, 0.34, 'jade'],
        [0.35, 0.71, 'jade'],
        [0.65, 0.71, 'sapphire'],
      ],
      5: [
        [0.3, 0.33, 'jade'],
        [0.7, 0.33, 'sapphire'],
        [0.5, 0.53, 'crimson'],
        [0.3, 0.73, 'sapphire'],
        [0.7, 0.73, 'jade'],
      ],
      6: [
        [0.3, 0.34, 'jade'],
        [0.5, 0.34, 'jade'],
        [0.7, 0.34, 'jade'],
        [0.3, 0.71, 'sapphire'],
        [0.5, 0.71, 'sapphire'],
        [0.7, 0.71, 'sapphire'],
      ],
      7: [
        [0.5, 0.24, 'crimson'],
        [0.29, 0.53, 'jade'],
        [0.5, 0.53, 'sapphire'],
        [0.71, 0.53, 'jade'],
        [0.29, 0.8, 'jade'],
        [0.5, 0.8, 'sapphire'],
        [0.71, 0.8, 'jade'],
      ],
      8: [
        [0.27, 0.32, 'jade'],
        [0.44, 0.34, 'jade', 0.36],
        [0.56, 0.34, 'jade', -0.36],
        [0.73, 0.32, 'jade'],
        [0.27, 0.72, 'sapphire'],
        [0.44, 0.7, 'sapphire', -0.36],
        [0.56, 0.7, 'sapphire', 0.36],
        [0.73, 0.72, 'sapphire'],
      ],
      9: [
        [0.29, 0.26, 'crimson'],
        [0.5, 0.26, 'sapphire'],
        [0.71, 0.26, 'jade'],
        [0.29, 0.53, 'crimson'],
        [0.5, 0.53, 'sapphire'],
        [0.71, 0.53, 'jade'],
        [0.29, 0.8, 'crimson'],
        [0.5, 0.8, 'sapphire'],
        [0.71, 0.8, 'jade'],
      ],
    }

    for (const [px, py, tone, ang] of bambooLayouts[r] ?? []) {
      drawBambooStick(ctx, fx + fw * px, fy + fh * py, stickW, stickH, tone, ang ?? 0)
    }
    return
  }

  if (meta.suit === 'wind') {
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 ${Math.round(fw * 0.68)}px "Noto Serif SC", "Songti SC", Georgia, serif`
    ctx.fillStyle = '#0f172a'
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)'
    ctx.shadowBlur = 2
    ctx.shadowOffsetY = 1
    ctx.fillText(meta.label, cx, fy + fh * 0.56)
    ctx.restore()
    return
  }

  // Dragons (R = 中, G = 發, Wh = 白 porcelain frame)
  if (code === 'Wh') {
    const padX = fw * 0.2
    const padY = fh * 0.2
    const bw = fw - padX * 2
    const bh = fh - padY * 2
    ctx.save()
    drawRoundedRectPath(ctx, fx + padX, fy + padY, bw, bh, fw * 0.08)
    ctx.strokeStyle = '#1d4ed8'
    ctx.lineWidth = Math.max(1.8, fw * 0.065)
    ctx.stroke()

    drawRoundedRectPath(ctx, fx + padX + fw * 0.08, fy + padY + fw * 0.08, bw - fw * 0.16, bh - fw * 0.16, fw * 0.04)
    ctx.strokeStyle = '#d97706'
    ctx.lineWidth = Math.max(1, fw * 0.03)
    ctx.stroke()
    ctx.restore()
    return
  }

  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `900 ${Math.round(fw * 0.68)}px "Noto Serif SC", "Songti SC", Georgia, serif`
  const grad = ctx.createLinearGradient(cx, fy + fh * 0.2, cx, fy + fh * 0.85)
  if (code === 'R') {
    grad.addColorStop(0, '#ef4444')
    grad.addColorStop(0.6, '#b91c1c')
    grad.addColorStop(1, '#7f1d1d')
  } else {
    grad.addColorStop(0, '#10b981')
    grad.addColorStop(0.6, '#047857')
    grad.addColorStop(1, '#064e3b')
  }
  ctx.fillStyle = grad
  ctx.shadowColor = code === 'R' ? 'rgba(185, 28, 28, 0.28)' : 'rgba(4, 120, 87, 0.28)'
  ctx.shadowBlur = 3
  ctx.shadowOffsetY = 1
  ctx.fillText(meta.label, cx, fy + fh * 0.56)
  ctx.restore()
}

function renderTileSpriteToCanvas(
  code: MahjongTileCode,
  w: number,
  h: number,
  dpr: number,
  faceDown: boolean,
): HTMLCanvasElement {
  const key = `${code}:${w}:${h}:${dpr}:${faceDown ? 'b' : 'f'}`
  const cached = TILE_SPRITE_CACHE.get(key)
  if (cached) return cached

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, w, h)

  const depthY = Math.max(3, Math.round(h * 0.085))
  const depthX = Math.max(1.5, Math.round(w * 0.04))
  const radius = Math.max(4, Math.round(w * 0.14))

  // 1. Drop shadow under 3D tile slab
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
  ctx.shadowBlur = Math.max(3, w * 0.12)
  ctx.shadowOffsetY = Math.max(2, h * 0.05)

  // 2. Emerald-Jade 3D extruded backing slab
  const jadeGrad = ctx.createLinearGradient(0, 0, w, h)
  jadeGrad.addColorStop(0, '#10b981')
  jadeGrad.addColorStop(0.45, '#047857')
  jadeGrad.addColorStop(1, '#022c22')
  drawRoundedRectPath(ctx, 0.5, 0.5, w - 1, h - 1, radius)
  ctx.fillStyle = jadeGrad
  ctx.fill()
  ctx.restore()

  if (faceDown) {
    // Luxury emerald-jade carved tile back with gold filigree rim
    const backGrad = ctx.createLinearGradient(0, 0, w, h)
    backGrad.addColorStop(0, '#0f9b6c')
    backGrad.addColorStop(0.55, '#065f46')
    backGrad.addColorStop(1, '#022c22')
    drawRoundedRectPath(ctx, 1, 1, w - 2, h - depthY * 0.55 - 1, radius)
    ctx.fillStyle = backGrad
    ctx.fill()

    // Gold inner filigree line
    drawRoundedRectPath(ctx, w * 0.14, h * 0.12, w * 0.72, h * 0.72, radius * 0.55)
    ctx.strokeStyle = 'rgba(245, 207, 107, 0.55)'
    ctx.lineWidth = Math.max(1, w * 0.03)
    ctx.stroke()

    // Specular highlight
    const gloss = ctx.createLinearGradient(0, 0, 0, h * 0.45)
    gloss.addColorStop(0, 'rgba(255,255,255,0.28)')
    gloss.addColorStop(1, 'rgba(255,255,255,0)')
    drawRoundedRectPath(ctx, 1.5, 1.5, w - 3, h * 0.42, radius)
    ctx.fillStyle = gloss
    ctx.fill()

    TILE_SPRITE_CACHE.set(key, canvas)
    return canvas
  }

  // 3. Mid Ivory-Bone Bevel Collar
  const faceW = w - depthX - 1
  const faceH = h - depthY - 1
  const collarGrad = ctx.createLinearGradient(0, 0, 0, h)
  collarGrad.addColorStop(0, '#f3ebd4')
  collarGrad.addColorStop(1, '#cbb992')
  drawRoundedRectPath(ctx, 0.5, depthY * 0.48, w - 1, h - depthY * 0.48 - 0.5, radius)
  ctx.fillStyle = collarGrad
  ctx.fill()

  // 4. Polished Warm Ivory Front Face
  const fx = 1
  const fy = depthY * 0.65
  const faceGrad = ctx.createLinearGradient(fx, fy, fx + faceW, fy + faceH)
  faceGrad.addColorStop(0, '#fffef9')
  faceGrad.addColorStop(0.55, '#faf4e3')
  faceGrad.addColorStop(1, '#ece1c4')
  drawRoundedRectPath(ctx, fx, fy, faceW, faceH, radius * 0.9)
  ctx.fillStyle = faceGrad
  ctx.fill()

  // Subtle carved rim line
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.lineWidth = 1
  ctx.stroke()

  // Subtle inner gold-ivory hairline chamfer
  drawRoundedRectPath(ctx, fx + 1.5, fy + 1.5, faceW - 3, faceH - 3, Math.max(2, radius * 0.72))
  ctx.strokeStyle = 'rgba(180, 152, 92, 0.24)'
  ctx.lineWidth = 0.8
  ctx.stroke()

  // 5. Painted Tile Motif
  drawTileFaceGlyph(ctx, code, fx, fy, faceW, faceH)

  // 6. Top studio porcelain sheen
  const sheen = ctx.createLinearGradient(fx, fy, fx, fy + faceH * 0.36)
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.42)')
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)')
  drawRoundedRectPath(ctx, fx + 1, fy + 1, faceW - 2, faceH * 0.34, radius * 0.75)
  ctx.fillStyle = sheen
  ctx.fill()

  if (TILE_SPRITE_CACHE.size > 400) {
    TILE_SPRITE_CACHE.clear()
  }
  TILE_SPRITE_CACHE.set(key, canvas)
  return canvas
}

const TILE_DIMENSIONS = {
  xs: { w: 28, h: 38 },
  sm: { w: 36, h: 50 },
  md: { w: 46, h: 64 },
  lg: { w: 54, h: 74 },
} as const

type TileSizeKey = keyof typeof TILE_DIMENSIONS

function MahjongTileCanvas({
  code,
  size = 'md',
  faceDown = false,
  className = '',
}: {
  code: MahjongTileCode
  size?: TileSizeKey
  faceDown?: boolean
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const { w, h } = TILE_DIMENSIONS[size]

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(3, typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2)
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const sprite = renderTileSpriteToCanvas(code, w, h, dpr, faceDown)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(sprite, 0, 0)
  }, [code, w, h, faceDown])

  return (
    <canvas
      ref={canvasRef}
      width={w * 2}
      height={h * 2}
      style={{ width: w, height: h }}
      aria-hidden="true"
      className={`block shrink-0 select-none ${className}`}
    />
  )
}

// ============================================================================
// EXPRESS 4-PLAYER CASINO MAHJONG COMPONENT
// ============================================================================

type GamePhase = 'idle' | 'player-discard' | 'claim-window' | 'ai-turn' | 'settled'

interface PendingClaimState {
  tile: MahjongTile
  fromSeat: SeatId
  canHu: boolean
  canKong: boolean
  canPong: boolean
  chowOptions: [MahjongTileCode, MahjongTileCode][]
}

interface RoundOutcomeSummary {
  winner: SeatId | 'draw'
  winMethod: 'tsumo' | 'ron' | 'tenpai-draw' | 'noten-draw' | 'rival-hu'
  tierName: string
  yakuList: string[]
  multiplier: number
  payout: number
  net: number
  stake: number
  winningTile?: MahjongTile
}

interface HandHistoryEntry {
  id: string
  roundNumber: number
  headline: string
  multiplier: number
  net: number
  won: boolean
}

interface LiveRoundEngineState {
  wall: MahjongTile[]
  hands: Record<SeatId, MahjongTile[]>
  melds: Record<SeatId, MahjongMeld[]>
  discards: MahjongDiscardEntry[]
  activeTurn: SeatId
  turnCounter: number
  stake: number
  receipt: FairnessReceipt | null
  drawnTileId: string | null
  pendingClaim: PendingClaimState | null
  phase: GamePhase
}

function createPreviewHand(): MahjongTile[] {
  const previewCodes: MahjongTileCode[] = [
    '1m', '2m', '3m',
    '4p', '5p', '6p',
    '7s', '8s', '9s',
    'G', 'G', 'G',
    'R', 'R',
  ]
  return previewCodes.map((code, i) => createMahjongTile(code, i % 4))
}

export function MahjongVipGame() {
  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT / 100, oddsMode) * 100

  const [stake, setStake] = useState<number>(100)
  const [phase, setPhase] = useState<GamePhase>('idle')
  const [activeTurn, setActiveTurn] = useState<SeatId>('east')
  const [wallCount, setWallCount] = useState<number>(83)
  const [playerHand, setPlayerHand] = useState<MahjongTile[]>(() => createPreviewHand())
  const [playerMelds, setPlayerMelds] = useState<MahjongMeld[]>([])
  const [drawnTileId, setDrawnTileId] = useState<string | null>(null)
  const [rivalCounts, setRivalCounts] = useState<Record<'south' | 'west' | 'north', number>>({
    south: 13,
    west: 13,
    north: 13,
  })
  const [rivalMelds, setRivalMelds] = useState<Record<'south' | 'west' | 'north', MahjongMeld[]>>({
    south: [],
    west: [],
    north: [],
  })
  const [discards, setDiscards] = useState<MahjongDiscardEntry[]>([])
  const [pendingClaim, setPendingClaim] = useState<PendingClaimState | null>(null)
  const [expressAuto, setExpressAuto] = useState<boolean>(false)
  const [outcome, setOutcome] = useState<RoundOutcomeSummary | null>(null)
  const [lastReceipt, setLastReceipt] = useState<FairnessReceipt | null>(null)
  const [history, setHistory] = useState<HandHistoryEntry[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(
    'Welcome to the Macau Jade Parlor! Set your GC stake and Deal Hand.',
  )
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext: string
    hitSubdetail: string
  } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const roundSeqRef = useRef<number>(0)
  const timerRef = useRef<number | null>(null)
  const engineRef = useRef<LiveRoundEngineState>({
    wall: [],
    hands: { east: [], south: [], west: [], north: [] },
    melds: { east: [], south: [], west: [], north: [] },
    discards: [],
    activeTurn: 'east',
    turnCounter: 0,
    stake: 100,
    receipt: null,
    drawnTileId: null,
    pendingClaim: null,
    phase: 'idle',
  })

  const clearScheduledTurn = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      clearScheduledTurn()
    }
  }, [clearScheduledTurn])

  const syncUiFromEngine = useCallback(() => {
    const e = engineRef.current
    setPhase(e.phase)
    setActiveTurn(e.activeTurn)
    setWallCount(e.wall.length)
    setPlayerHand([...e.hands.east])
    setPlayerMelds([...e.melds.east])
    setDrawnTileId(e.drawnTileId)
    setRivalCounts({
      south: e.hands.south.length,
      west: e.hands.west.length,
      north: e.hands.north.length,
    })
    setRivalMelds({
      south: [...e.melds.south],
      west: [...e.melds.west],
      north: [...e.melds.north],
    })
    setDiscards([...e.discards])
    setPendingClaim(e.pendingClaim)
  }, [])

  const inRound = phase === 'player-discard' || phase === 'claim-window' || phase === 'ai-turn'

  // Count visible tiles across player hand, all open melds, and discard river for live wait calculation
  const visibleTileCounts = useMemo(() => {
    const map: Partial<Record<MahjongTileCode, number>> = {}
    const bump = (code: MahjongTileCode) => {
      map[code] = (map[code] ?? 0) + 1
    }
    for (const t of playerHand) bump(t.code)
    for (const m of playerMelds) for (const t of m.tiles) bump(t.code)
    for (const m of rivalMelds.south) for (const t of m.tiles) bump(t.code)
    for (const m of rivalMelds.west) for (const t of m.tiles) bump(t.code)
    for (const m of rivalMelds.north) for (const t of m.tiles) bump(t.code)
    for (const d of discards) bump(d.tile.code)
    return map
  }, [discards, playerHand, playerMelds, rivalMelds])

  // Check self-draw Tsumo win & concealed Kong options during player's discard turn
  const canSelfTsumo = useMemo(() => {
    if (phase !== 'player-discard') return false
    return isWinningMahjongHand(playerHand, playerMelds)
  }, [phase, playerHand, playerMelds])

  const selfTsumoFan = useMemo(() => {
    if (!canSelfTsumo) return null
    return scoreMahjongFan(playerHand, playerMelds, { isTsumo: true })
  }, [canSelfTsumo, playerHand, playerMelds])

  const concealedKongCodes = useMemo(() => {
    if (phase !== 'player-discard') return []
    return findConcealedKongCodes(playerHand)
  }, [phase, playerHand])

  const pendingClaimHuFan = useMemo(() => {
    if (!pendingClaim?.canHu) return null
    return scoreMahjongFan([...playerHand, pendingClaim.tile], playerMelds, { isTsumo: false })
  }, [pendingClaim, playerHand, playerMelds])

  // Live Tenpai & Waiting-Tile Advisor computation
  const waitingTiles = useMemo(() => {
    if (!inRound) return []
    const expectedWaitLen = (4 - playerMelds.length) * 3 + 1
    if (playerHand.length === expectedWaitLen) {
      return findWaitingTiles(playerHand, playerMelds)
    }
    return []
  }, [inRound, playerHand, playerMelds])

  const discardAdvice = useMemo(() => {
    if (phase !== 'player-discard' || canSelfTsumo) return null
    return recommendMahjongDiscard(playerHand, playerMelds, visibleTileCounts)
  }, [canSelfTsumo, phase, playerHand, playerMelds, visibleTileCounts])

  const settleRound = useCallback(
    (summary: Omit<RoundOutcomeSummary, 'payout' | 'net'> & { baseMultiplier: number }) => {
      clearScheduledTurn()
      const e = engineRef.current
      e.phase = 'settled'
      e.pendingClaim = null
      setExpressAuto(false)

      const appliedMult =
        summary.baseMultiplier > 0
          ? summary.winMethod === 'tenpai-draw'
            ? summary.baseMultiplier
            : round2(oddsPayoutMultiplier(summary.baseMultiplier, BASE_RTP_PCT / 100, oddsMode))
          : 0
      const payout = appliedMult > 0 ? round2(summary.stake * appliedMult) : 0
      const net = round2(payout - summary.stake)

      if (payout > 0) {
        creditReturn(payout, GAME_SLUG, {
          multiplier: appliedMult,
          label: summary.tierName,
          winMethod: summary.winMethod,
          yaku: summary.yakuList,
        })
      }

      const finalOutcome: RoundOutcomeSummary = {
        winner: summary.winner,
        winMethod: summary.winMethod,
        tierName: summary.tierName,
        yakuList: summary.yakuList,
        multiplier: appliedMult,
        payout,
        net,
        stake: summary.stake,
        winningTile: summary.winningTile,
      }

      setOutcome(finalOutcome)
      syncUiFromEngine()

      const roundNumber = roundSeqRef.current
      const won = payout >= summary.stake && payout > 0
      const betResult: BetResult = {
        id: `mj-${roundNumber}-${Date.now()}`,
        game: GAME_SLUG,
        stake: summary.stake,
        payout,
        net,
        multiplier: appliedMult,
        won,
        nonce: e.receipt?.nonce,
        roll: e.receipt?.roll,
        fairness: e.receipt ?? undefined,
        createdAt: Date.now(),
        meta: {
          tierName: summary.tierName,
          winMethod: summary.winMethod,
          yakuList: summary.yakuList,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 20))
      setHistory((prev) =>
        [
          {
            id: betResult.id,
            roundNumber,
            headline:
              summary.winner === 'east'
                ? `${summary.winMethod === 'tsumo' ? 'TSUMO' : 'RON'} · ${summary.tierName}`
                : summary.winMethod === 'tenpai-draw'
                  ? 'TENPAI DRAW BONUS'
                  : summary.winMethod === 'noten-draw'
                    ? 'WALL EXHAUSTED DRAW'
                    : `${SEAT_META[summary.winner === 'draw' ? 'south' : summary.winner].name} HU`,
            multiplier: appliedMult,
            net,
            won,
          },
          ...prev,
        ].slice(0, 8),
      )

      if (summary.winner === 'east') {
        const threshold = getBigWinThreshold(GAME_SLUG)
        if (appliedMult >= threshold) {
          setHostMood('bigwin')
          setHostCallout(`${summary.tierName.toUpperCase()}! ${appliedMult}× PARLOR JACKPOT!`)
          playSound(appliedMult >= 16 ? 'megaFanfare' : 'bigwin')
          playSound('crowdCheer', { volumeScale: 0.9 })
          triggerHaptic('bigWin')
          setBigWin({
            amount: payout,
            multiplier: appliedMult,
            hitContext: `${summary.winMethod === 'tsumo' ? 'TSUMO' : 'RON'} · ${summary.tierName.toUpperCase()}`,
            hitSubdetail: `${summary.yakuList.join(' · ')} · ${formatCredits(summary.stake)} GC Stake`,
          })
          setCutIn({
            id: `mj-cutin-${roundNumber}`,
            title: summary.tierName.toUpperCase(),
            subtitle: `${appliedMult}× · +${formatCompactGc(payout)}`,
            badge: summary.winMethod === 'tsumo' ? 'TSUMO HU' : 'RON HU',
            mascotSrc: HOST_WIN_CUTIN,
            accentHex: '#34d399',
            secondaryHex: '#f5cf6b',
          })
        } else {
          setHostMood('win')
          setHostCallout(
            `${summary.winMethod === 'tsumo' ? 'TSUMO!' : 'HU!'} ${summary.tierName} pays ${appliedMult}× (+${formatCompactGc(payout)})!`,
          )
          playSound('win')
          playSound('crowdCheer', { volumeScale: 0.72 })
          triggerHaptic('win')
        }
      } else if (summary.winMethod === 'tenpai-draw') {
        setHostMood('win')
        setHostCallout(`Wall empty — Tenpai Ready bonus pays 1.25× (+${formatCompactGc(payout)})!`)
        playSound('cashout')
        triggerHaptic('cashout')
      } else {
        setHostMood('bust')
        setHostCallout(
          summary.winMethod === 'noten-draw'
            ? 'Wall exhausted (Noten). Deal fresh jade tiles for the next hand!'
            : `${SEAT_META[summary.winner === 'draw' ? 'south' : summary.winner].name} declared Hu! Ready for revenge?`,
        )
        playSound('lose')
        triggerHaptic('tap')
      }
    },
    [clearScheduledTurn, creditReturn, oddsMode, syncUiFromEngine],
  )

  const settleWallExhaustion = useCallback(() => {
    const e = engineRef.current
    const waits = findWaitingTiles(e.hands.east, e.melds.east)
    if (waits.length > 0) {
      settleRound({
        winner: 'draw',
        winMethod: 'tenpai-draw',
        tierName: `Tenpai Ready (${waits.map((c) => TILE_META[c].label).slice(0, 3).join(' ')})`,
        yakuList: ['Tenpai Noten-Bappu Bonus'],
        baseMultiplier: 1.25,
        multiplier: 1.25,
        stake: e.stake,
      })
    } else {
      settleRound({
        winner: 'draw',
        winMethod: 'noten-draw',
        tierName: 'Exhaustive Draw (Liu Ju)',
        yakuList: [],
        baseMultiplier: 0,
        multiplier: 0,
        stake: e.stake,
      })
    }
  }, [settleRound])

  // Forward-declared ref for recursive AI stepping
  const advanceTurnRef = useRef<(seat: SeatId) => void>(() => {})

  const runAiTurn = useCallback(
    (seat: 'south' | 'west' | 'north') => {
      const e = engineRef.current
      if (e.phase !== 'ai-turn') return

      if (e.wall.length === 0) {
        settleWallExhaustion()
        return
      }

      const drawn = e.wall.shift()!
      e.hands[seat] = [...e.hands[seat], drawn]
      e.turnCounter += 1

      // Check AI self-draw Tsumo
      if (isWinningMahjongHand(e.hands[seat], e.melds[seat])) {
        const rivalFan = scoreMahjongFan(e.hands[seat], e.melds[seat], { isTsumo: true })
        settleRound({
          winner: seat,
          winMethod: 'rival-hu',
          tierName: `${SEAT_META[seat].name} Tsumo (${rivalFan.tierName})`,
          yakuList: rivalFan.yakuList,
          baseMultiplier: 0,
          multiplier: 0,
          stake: e.stake,
          winningTile: drawn,
        })
        return
      }

      // AI picks weakest tile via smart discard advisor
      const advice = recommendMahjongDiscard(e.hands[seat], e.melds[seat])
      const discardCode = advice?.recommendedCode ?? e.hands[seat][e.hands[seat].length - 1].code
      const dropIdx = e.hands[seat].findIndex((t) => t.code === discardCode)
      const [discarded] = e.hands[seat].splice(dropIdx >= 0 ? dropIdx : 0, 1)
      e.hands[seat] = sortMahjongTiles(e.hands[seat])
      e.discards.push({
        id: `d-${e.turnCounter}-${discarded.id}`,
        tile: discarded,
        seat,
        turn: e.turnCounter,
      })

      playSound('tick', { volumeScale: 0.62 })
      playSound('mahjongTile', { volumeScale: 0.62 })

      // Check if Player (East) can claim Hu / Kong / Pong / Chow
      const canHu = isWinningMahjongHand([...e.hands.east, discarded], e.melds.east)
      const canKong = canClaimKong(e.hands.east, discarded) && e.wall.length > 0
      const canPong = canClaimPong(e.hands.east, discarded)
      const chowOptions = seat === 'north' ? getChowOptions(e.hands.east, discarded) : []

      if (canHu || canKong || canPong || chowOptions.length > 0) {
        e.phase = 'claim-window'
        e.pendingClaim = {
          tile: discarded,
          fromSeat: seat,
          canHu,
          canKong,
          canPong,
          chowOptions,
        }
        syncUiFromEngine()
        setHostMood('tension')
        if (canHu) {
          setHostCallout(`RON READY! Claim ${discarded.label} from ${SEAT_META[seat].name} to WIN!`)
          playSound('slotAnticipation')
          triggerHaptic('teasePulse')
        } else {
          const actions = [
            canKong ? 'KONG' : null,
            canPong ? 'PONG' : null,
            chowOptions.length > 0 ? 'CHOW' : null,
          ]
            .filter(Boolean)
            .join(' / ')
          setHostCallout(`${SEAT_META[seat].name} discarded ${discarded.label} — ${actions} available!`)
          playSound('tensionPulse')
        }
        return
      }

      syncUiFromEngine()
      advanceTurnRef.current(NEXT_SEAT[seat])
    },
    [settleRound, settleWallExhaustion, syncUiFromEngine],
  )

  const advanceTurn = useCallback(
    (nextSeat: SeatId) => {
      clearScheduledTurn()
      const e = engineRef.current
      if (e.phase === 'settled' || e.phase === 'idle') return

      e.activeTurn = nextSeat
      if (nextSeat === 'east') {
        if (e.wall.length === 0) {
          settleWallExhaustion()
          return
        }
        const drawn = e.wall.shift()!
        e.hands.east = [...sortMahjongTiles(e.hands.east), drawn]
        e.drawnTileId = drawn.id
        e.phase = 'player-discard'
        e.pendingClaim = null
        syncUiFromEngine()

        if (isWinningMahjongHand(e.hands.east, e.melds.east)) {
          const fan = scoreMahjongFan(e.hands.east, e.melds.east, { isTsumo: true })
          setHostMood('tension')
          setHostCallout(`TSUMO READY! ${fan.tierName} (${fan.multiplier}×) — Tap TSUMO (HU!)`)
          playSound('slotAnticipation')
          triggerHaptic('teasePulse')
        } else {
          const waits = findWaitingTiles(e.hands.east.slice(0, -1), e.melds.east)
          if (waits.length > 0) {
            setHostMood('tension')
            setHostCallout(`Tenpai hot! Drew ${drawn.label} — pick your discard carefully.`)
          } else {
            setHostMood('deal')
            setHostCallout(`Drew ${drawn.label}. Tap any tile to discard.`)
          }
          playSound('card', { volumeScale: 0.72 })
          playSound('mahjongTile', { volumeScale: 0.8 })
        }
        return
      }

      e.phase = 'ai-turn'
      syncUiFromEngine()
      const delayMs = reducedMotion ? 35 : storeTurbo || expressAuto ? 95 : 270
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        runAiTurn(nextSeat)
      }, delayMs)
    },
    [clearScheduledTurn, expressAuto, reducedMotion, runAiTurn, settleWallExhaustion, storeTurbo, syncUiFromEngine],
  )

  advanceTurnRef.current = advanceTurn

  const handleDealHand = useCallback(
    (overrideStake?: number) => {
      if (inRound) return
      const wager = round2(Math.max(MIN_STAKE, Math.min(MAX_STAKE, overrideStake ?? stake)))
      if (!placeStake(wager, GAME_SLUG)) {
        playSound('lose')
        setHostMood('bust')
        setHostCallout(`Need ${formatCredits(wager)} GC to open a Macau Parlor table.`)
        return
      }

      clearScheduledTurn()
      roundSeqRef.current += 1
      const receipt = nextRoll('mahjong-vip:hand')
      setLastReceipt(receipt)

      const wall = createMahjongWall(`mahjong-vip:wall:${receipt.nonce}`)
      const eastBase = sortMahjongTiles(wall.splice(0, 13))
      const southHand = sortMahjongTiles(wall.splice(0, 13))
      const westHand = sortMahjongTiles(wall.splice(0, 13))
      const northHand = sortMahjongTiles(wall.splice(0, 13))
      const firstDraw = wall.shift()!

      engineRef.current = {
        wall,
        hands: {
          east: [...eastBase, firstDraw],
          south: southHand,
          west: westHand,
          north: northHand,
        },
        melds: { east: [], south: [], west: [], north: [] },
        discards: [],
        activeTurn: 'east',
        turnCounter: 1,
        stake: wager,
        receipt,
        drawnTileId: firstDraw.id,
        pendingClaim: null,
        phase: 'player-discard',
      }

      setOutcome(null)
      setBigWin(null)
      setExpressAuto(false)
      syncUiFromEngine()

      playSound('deal')
      playSound('mahjongTile')
      triggerHaptic('spinKick')

      if (isWinningMahjongHand(engineRef.current.hands.east, [])) {
        setHostMood('tension')
        setHostCallout('BLESSING OF HEAVEN! Tsumo winning hand dealt — tap TSUMO (HU!)')
      } else {
        setHostMood('deal')
        setHostCallout(`Fresh 136-tile jade wall dealt! Drew ${firstDraw.label} — tap a tile to discard.`)
      }
    },
    [clearScheduledTurn, inRound, placeStake, stake, syncUiFromEngine],
  )

  const handlePlayerDiscard = useCallback(
    (tileId: string) => {
      const e = engineRef.current
      if (e.phase !== 'player-discard') return
      const idx = e.hands.east.findIndex((t) => t.id === tileId)
      if (idx === -1) return

      const [discarded] = e.hands.east.splice(idx, 1)
      e.hands.east = sortMahjongTiles(e.hands.east)
      e.drawnTileId = null
      e.turnCounter += 1
      e.discards.push({
        id: `d-${e.turnCounter}-${discarded.id}`,
        tile: discarded,
        seat: 'east',
        turn: e.turnCounter,
      })

      playSound('reelClack')
      playSound('mahjongTile')
      triggerHaptic('tap')

      // Check if any AI rival claims Ron on player's discard
      const rivalOrder: readonly ('south' | 'west' | 'north')[] = ['south', 'west', 'north']
      for (const rival of rivalOrder) {
        if (isWinningMahjongHand([...e.hands[rival], discarded], e.melds[rival])) {
          const rivalFan = scoreMahjongFan([...e.hands[rival], discarded], e.melds[rival], {
            isTsumo: false,
          })
          settleRound({
            winner: rival,
            winMethod: 'rival-hu',
            tierName: `${SEAT_META[rival].name} Ron (${rivalFan.tierName})`,
            yakuList: rivalFan.yakuList,
            baseMultiplier: 0,
            multiplier: 0,
            stake: e.stake,
            winningTile: discarded,
          })
          return
        }
      }

      const nextWaits = findWaitingTiles(e.hands.east, e.melds.east)
      if (nextWaits.length > 0) {
        setHostMood('tension')
        setHostCallout(
          `TENPAI READY! Waiting on ${nextWaits.map((c) => TILE_META[c].label).slice(0, 4).join(' · ')}!`,
        )
      }

      advanceTurn('south')
    },
    [advanceTurn, settleRound],
  )

  const handleDeclareTsumo = useCallback(() => {
    const e = engineRef.current
    if (e.phase !== 'player-discard') return
    const fan = scoreMahjongFan(e.hands.east, e.melds.east, { isTsumo: true })
    if (!fan.isWin) return
    const winTile = e.hands.east.find((t) => t.id === e.drawnTileId) ?? e.hands.east[e.hands.east.length - 1]
    settleRound({
      winner: 'east',
      winMethod: 'tsumo',
      tierName: fan.tierName,
      yakuList: fan.yakuList,
      baseMultiplier: fan.multiplier,
      multiplier: fan.multiplier,
      stake: e.stake,
      winningTile: winTile,
    })
  }, [settleRound])

  const handleConcealedKong = useCallback(
    (code: MahjongTileCode) => {
      const e = engineRef.current
      if (e.phase !== 'player-discard' || e.wall.length === 0) return
      const matching = e.hands.east.filter((t) => t.code === code)
      if (matching.length !== 4) return

      e.hands.east = e.hands.east.filter((t) => t.code !== code)
      e.melds.east = [...e.melds.east, { type: 'kong', tiles: matching, claimedFrom: 'self' }]
      const replacement = e.wall.pop()!
      e.hands.east = [...sortMahjongTiles(e.hands.east), replacement]
      e.drawnTileId = replacement.id

      playSound('slotStickyLock')
      playSound('mahjongTile', { rate: 1.08 })
      triggerHaptic('reelStop')
      setHostMood('tension')
      setHostCallout(`CONCEALED KONG (${TILE_META[code].label})! Drew replacement ${replacement.label}!`)
      syncUiFromEngine()
    },
    [syncUiFromEngine],
  )

  const handleClaimHu = useCallback(() => {
    const e = engineRef.current
    if (e.phase !== 'claim-window' || !e.pendingClaim?.canHu) return
    const winTile = e.pendingClaim.tile
    const finalHand = [...e.hands.east, winTile]
    const fan = scoreMahjongFan(finalHand, e.melds.east, { isTsumo: false })
    if (!fan.isWin) return
    e.hands.east = sortMahjongTiles(finalHand)
    e.discards.pop()
    settleRound({
      winner: 'east',
      winMethod: 'ron',
      tierName: fan.tierName,
      yakuList: fan.yakuList,
      baseMultiplier: fan.multiplier,
      multiplier: fan.multiplier,
      stake: e.stake,
      winningTile: winTile,
    })
  }, [settleRound])

  const handleClaimPong = useCallback(() => {
    const e = engineRef.current
    if (e.phase !== 'claim-window' || !e.pendingClaim?.canPong) return
    const { tile, fromSeat } = e.pendingClaim
    const removed: MahjongTile[] = []
    e.hands.east = e.hands.east.filter((t) => {
      if (t.code === tile.code && removed.length < 2) {
        removed.push(t)
        return false
      }
      return true
    })
    e.discards.pop()
    e.melds.east = [
      ...e.melds.east,
      { type: 'pong', tiles: [...removed, tile], claimedFrom: fromSeat },
    ]
    e.pendingClaim = null
    e.activeTurn = 'east'
    e.drawnTileId = null
    e.phase = 'player-discard'
    syncUiFromEngine()
    playSound('slotStickyLock')
    playSound('mahjongTile', { rate: 1.08 })
    triggerHaptic('reelStop')
    setHostMood('deal')
    setHostCallout(`PONG! Claimed ${tile.label} — now tap a tile to discard.`)
  }, [syncUiFromEngine])

  const handleClaimKong = useCallback(() => {
    const e = engineRef.current
    if (e.phase !== 'claim-window' || !e.pendingClaim?.canKong || e.wall.length === 0) return
    const { tile, fromSeat } = e.pendingClaim
    const removed: MahjongTile[] = []
    e.hands.east = e.hands.east.filter((t) => {
      if (t.code === tile.code && removed.length < 3) {
        removed.push(t)
        return false
      }
      return true
    })
    e.discards.pop()
    e.melds.east = [
      ...e.melds.east,
      { type: 'kong', tiles: [...removed, tile], claimedFrom: fromSeat },
    ]
    const replacement = e.wall.pop()!
    e.hands.east = [...sortMahjongTiles(e.hands.east), replacement]
    e.pendingClaim = null
    e.activeTurn = 'east'
    e.drawnTileId = replacement.id
    e.phase = 'player-discard'
    syncUiFromEngine()
    playSound('slotStickyLock')
    playSound('mahjongTile', { rate: 1.12 })
    triggerHaptic('reelStop')
    setHostMood('tension')
    setHostCallout(`KONG! Claimed ${tile.label} & drew replacement ${replacement.label}!`)
  }, [syncUiFromEngine])

  const handleClaimChow = useCallback(
    (pair: [MahjongTileCode, MahjongTileCode]) => {
      const e = engineRef.current
      if (e.phase !== 'claim-window' || !e.pendingClaim) return
      const { tile, fromSeat } = e.pendingClaim
      const picked: MahjongTile[] = []
      const needed = new Set<MahjongTileCode>(pair)

      e.hands.east = e.hands.east.filter((t) => {
        if (needed.has(t.code)) {
          needed.delete(t.code)
          picked.push(t)
          return false
        }
        return true
      })
      e.discards.pop()
      const chowTiles = sortMahjongTiles([...picked, tile])
      e.melds.east = [
        ...e.melds.east,
        { type: 'chow', tiles: chowTiles, claimedFrom: fromSeat },
      ]
      e.pendingClaim = null
      e.activeTurn = 'east'
      e.drawnTileId = null
      e.phase = 'player-discard'
      syncUiFromEngine()
      playSound('slotStickyLock')
      playSound('mahjongTile', { rate: 1.04 })
      triggerHaptic('reelStop')
      setHostMood('deal')
      setHostCallout(`CHOW ${chowTiles.map((t) => t.label).join('-')}! Tap a tile to discard.`)
    },
    [syncUiFromEngine],
  )

  const handlePassClaim = useCallback(() => {
    const e = engineRef.current
    if (e.phase !== 'claim-window' || !e.pendingClaim) return
    const fromSeat = e.pendingClaim.fromSeat
    e.pendingClaim = null
    playSound('click')
    triggerHaptic('tap')
    advanceTurn(NEXT_SEAT[fromSeat])
  }, [advanceTurn])

  // 1-Tap Express Auto-Play driver
  useEffect(() => {
    if (!expressAuto || !inRound) return undefined
    const autoDelay = reducedMotion ? 45 : 135
    const t = window.setTimeout(() => {
      if (phase === 'claim-window' && pendingClaim) {
        if (pendingClaim.canHu) {
          handleClaimHu()
        } else if (pendingClaim.canPong) {
          // Claim Pong if it brings hand closer to Tenpai or is a Dragon/Honor Pong
          const targetSuit = TILE_META[pendingClaim.tile.code].suit
          if (targetSuit === 'dragon' || waitingTiles.length === 0) {
            handleClaimPong()
          } else {
            handlePassClaim()
          }
        } else if (pendingClaim.chowOptions.length > 0 && waitingTiles.length === 0) {
          handleClaimChow(pendingClaim.chowOptions[0])
        } else {
          handlePassClaim()
        }
        return
      }

      if (phase === 'player-discard') {
        if (canSelfTsumo) {
          handleDeclareTsumo()
          return
        }
        const advised = discardAdvice?.recommendedCode
        const targetTile =
          (advised ? playerHand.find((tile) => tile.code === advised) : null) ??
          playerHand[playerHand.length - 1]
        if (targetTile) {
          handlePlayerDiscard(targetTile.id)
        }
      }
    }, autoDelay)

    return () => window.clearTimeout(t)
  }, [
    canSelfTsumo,
    discardAdvice,
    expressAuto,
    handleClaimChow,
    handleClaimHu,
    handleClaimPong,
    handleDeclareTsumo,
    handlePassClaim,
    handlePlayerDiscard,
    inRound,
    pendingClaim,
    phase,
    playerHand,
    reducedMotion,
    waitingTiles.length,
  ])

  const handleSpacebarAction = useCallback(() => {
    if (!inRound) {
      handleDealHand()
      return
    }
    if (phase === 'claim-window' && pendingClaim) {
      if (pendingClaim.canHu) handleClaimHu()
      else handlePassClaim()
      return
    }
    if (phase === 'player-discard') {
      if (canSelfTsumo) {
        handleDeclareTsumo()
        return
      }
      const targetCode = discardAdvice?.recommendedCode
      const tile =
        (targetCode ? playerHand.find((t) => t.code === targetCode) : null) ??
        playerHand[playerHand.length - 1]
      if (tile) handlePlayerDiscard(tile.id)
    }
  }, [
    canSelfTsumo,
    discardAdvice,
    handleClaimHu,
    handleDealHand,
    handleDeclareTsumo,
    handlePassClaim,
    handlePlayerDiscard,
    inRound,
    pendingClaim,
    phase,
    playerHand,
  ])

  useGameSpacebar(handleSpacebarAction, phase !== 'ai-turn')

  const adjustStake = (nextVal: number) => {
    if (inRound) return
    playSound('chip')
    triggerHaptic('tap')
    setStake(round2(Math.max(MIN_STAKE, Math.min(MAX_STAKE, Math.floor(nextVal)))))
  }

  const renderRivalBadge = (seat: 'south' | 'west' | 'north') => {
    const meta = SEAT_META[seat]
    const isTurn = inRound && activeTurn === seat
    const count = rivalCounts[seat]
    const melds = rivalMelds[seat]

    return (
      <div
        className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 transition ${
          isTurn
            ? 'border-[#f5cf6b]/85 bg-emerald-950/85 shadow-[0_0_16px_rgba(245,207,107,0.3)]'
            : 'border-emerald-300/20 bg-black/45'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg border text-xs font-black ${
              isTurn
                ? 'border-[#f5cf6b] bg-[#f5cf6b]/20 text-[#fde68a]'
                : 'border-emerald-400/35 bg-emerald-950/70 text-emerald-200'
            }`}
          >
            {meta.wind}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[11px] font-black text-white">{meta.name}</div>
            <div className="text-[9.5px] font-bold text-emerald-200/75 tabular-nums">
              {count} tiles{melds.length > 0 ? ` · ${melds.length} open` : ''}
            </div>
          </div>
        </div>

        {/* Compact 3D jade tile-back mini-rack */}
        <div className="hidden items-center -space-x-2.5 sm:flex" aria-hidden="true">
          {Array.from({ length: Math.min(5, count) }, (_, i) => (
            <MahjongTileCanvas key={`${seat}-back-${i}`} code="G" size="xs" faceDown />
          ))}
        </div>
      </div>
    )
  }

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock activeRound={inRound} results={results}>
      {/* Luxury Macau Emerald-Gold Jade Parlor Container */}
      <div
        className="relative mx-auto w-full max-w-[1200px] overflow-x-clip rounded-2xl border border-[#f5cf6b]/35 p-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.82)] sm:p-4"
        style={{
          backgroundImage: `
            radial-gradient(ellipse at 50% 14%, rgba(16, 185, 129, 0.25), transparent 56%),
            radial-gradient(ellipse at 85% 92%, rgba(245, 207, 107, 0.14), transparent 46%),
            linear-gradient(180deg, #071913 0%, #05251b 46%, #03120d 100%)
          `,
        }}
      >
        {/* TOP PARLOR TELEMETRY HEADER */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f5cf6b]/25 bg-black/55 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-400/55 bg-emerald-500/15 text-base font-black text-[#fde68a]">
              發
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-xs font-black uppercase tracking-[0.16em] text-[#fde68a] sm:text-sm">
                  Mahjong VIP
                </h2>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-emerald-300 ring-1 ring-emerald-400/40">
                  50× Max Fan
                </span>
                <span className="hidden rounded bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-200 ring-1 ring-amber-300/35 sm:inline-block">
                  136-Tile Parlor
                </span>
              </div>
              <p className="text-[10px] font-semibold text-emerald-100/70">
                Express 4-Player Macau Mahjong · Tenpai Advisor · Chow / Pong / Kong / Hu
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums">
            <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-slate-200">
              Balance:{' '}
              <strong className="text-[#fde68a]">{formatCompactGc(balance)}</strong>
            </span>
            <span
              className="hidden items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black sm:inline-flex"
              style={{
                borderColor: `${oddsCfg.accentHex}45`,
                backgroundColor: `${oddsCfg.accentHex}15`,
                color: oddsCfg.accentHex,
              }}
            >
              <ShieldCheck className="h-3 w-3" />
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>

        {/* LIVE2D EMERALD-GOLD QIPAO DEALER HOST: MEI-LING */}
        <div className="mb-3">
          <Live2DTableHost hostId="mahjong" mood={hostMood} callout={hostCallout} compact />
        </div>

        {/* MAIN EMERALD-JADE PARLOR FELT TABLE */}
        <div className="relative mb-3 rounded-2xl border-2 border-[#f5cf6b]/40 bg-[radial-gradient(ellipse_at_50%_42%,rgba(12,112,76,0.68),rgba(4,42,29,0.95)_70%,rgba(2,20,14,0.98)_100%)] p-2.5 shadow-[inset_0_12px_40px_rgba(0,0,0,0.72)] sm:p-4">
          {/* OUT-OF-FLOW SETTLED OUTCOME BANNER (Zero layout shift / noPopupDrift compliant) */}
          <div className="pointer-events-none absolute inset-x-0 top-2.5 z-20 flex justify-center px-3">
            <AnimatePresence>
              {outcome && phase === 'settled' && (
                <motion.div
                  key={`${outcome.tierName}-${outcome.payout}`}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -10, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className={`inline-flex flex-col items-center rounded-xl border px-4 py-1.5 text-center shadow-2xl backdrop-blur-md ${
                    outcome.winner === 'east' && outcome.multiplier >= 8
                      ? 'border-amber-300 bg-emerald-950/95 text-amber-100 shadow-[0_0_28px_rgba(251,191,36,0.58)]'
                      : outcome.winner === 'east' || outcome.winMethod === 'tenpai-draw'
                        ? 'border-emerald-300/80 bg-emerald-950/92 text-emerald-100 shadow-[0_0_22px_rgba(16,185,129,0.45)]'
                        : 'border-rose-400/60 bg-rose-950/90 text-rose-100'
                  }`}
                >
                  <span className="text-xs font-black uppercase tracking-wider">
                    {outcome.winner === 'east'
                      ? `${outcome.winMethod === 'tsumo' ? 'TSUMO HU!' : 'RON HU!'} · ${outcome.tierName} (${outcome.multiplier}×)`
                      : outcome.winMethod === 'tenpai-draw'
                        ? `TENPAI READY BONUS · 1.25×`
                        : outcome.tierName}
                  </span>
                  <span className="text-[10.5px] font-bold opacity-95 tabular-nums">
                    {outcome.payout > 0
                      ? `Collected +${formatCredits(outcome.payout)} GC (Net ${outcome.net >= 0 ? '+' : ''}${formatCredits(outcome.net)} GC)`
                      : `Stake ${formatCredits(outcome.stake)} GC · Tap Deal Hand to shuffle fresh wall`}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* 3 AI TABLE RIVALS STRIP (North / West / South) */}
          <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {renderRivalBadge('west')}
            {renderRivalBadge('north')}
            {renderRivalBadge('south')}
          </div>

          {/* CENTER DISCARD RIVER & WALL TELEMETRY COMPASS */}
          <div className="mb-3 rounded-xl border border-[#f5cf6b]/25 bg-black/38 p-2.5 shadow-[inset_0_4px_18px_rgba(0,0,0,0.5)]">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-1.5 text-[10px] font-black uppercase tracking-wider">
              <div className="flex items-center gap-2 text-emerald-200">
                <Compass className="h-3.5 w-3.5 text-[#f5cf6b]" />
                <span>Round Wind: 東 East</span>
                <span className="rounded-md border border-emerald-400/35 bg-emerald-950/75 px-1.5 py-0.5 text-[9.5px] text-emerald-200">
                  Turn: {SEAT_META[activeTurn].wind} {SEAT_META[activeTurn].name}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[#fde68a] tabular-nums">
                <Layers className="h-3.5 w-3.5 text-emerald-300" />
                <span>Wall: {wallCount} / 136</span>
                <span className="text-slate-300">Discards: {discards.length}</span>
              </div>
            </div>

            {/* Live Discard River (fixed min-height so board stays rock-steady) */}
            <div className="flex min-h-[96px] flex-wrap content-start items-center gap-1.5">
              {discards.length === 0 ? (
                <div className="flex w-full min-h-[88px] flex-col items-center justify-center gap-1 text-center">
                  <span className="text-xs font-black uppercase tracking-[0.2em] text-emerald-200/65">
                    Macau Jade Discard River
                  </span>
                  <span className="text-[10.5px] font-semibold text-emerald-100/50">
                    Discarded ivory tiles flow here in order · Watch rival drops for Pong, Chow, Kong &amp; Hu
                  </span>
                </div>
              ) : (
                discards.slice(-24).map((entry, idx, arr) => {
                  const isLatest = idx === arr.length - 1
                  return (
                    <div
                      key={entry.id}
                      title={`${SEAT_META[entry.seat].name} discarded ${entry.tile.label} (${entry.tile.shortName})`}
                      className={`relative rounded-md transition ${
                        isLatest
                          ? 'ring-2 ring-[#fde047] shadow-[0_0_16px_rgba(253,224,71,0.55)]'
                          : 'opacity-90'
                      }`}
                    >
                      <MahjongTileCanvas code={entry.tile.code} size="sm" />
                      <span className="pointer-events-none absolute -bottom-1 right-0.5 rounded bg-black/80 px-1 text-[8px] font-black text-emerald-200">
                        {SEAT_META[entry.seat].wind}
                      </span>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* LIVE TENPAI & WAITING-TILE ADVISOR PILL (Fixed reserved height, zero layout shift) */}
          <div className="mb-2.5 flex min-h-[44px] flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300/30 bg-black/50 px-3 py-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider ${
                  canSelfTsumo || pendingClaim?.canHu
                    ? 'border-amber-300 bg-amber-400/20 text-amber-200'
                    : waitingTiles.length > 0 || discardAdvice?.isTenpaiDiscard
                      ? 'border-emerald-300 bg-emerald-400/20 text-emerald-200'
                      : 'border-white/15 bg-white/5 text-slate-300'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                {canSelfTsumo
                  ? 'TSUMO WIN READY'
                  : pendingClaim?.canHu
                    ? 'RON HU READY'
                    : waitingTiles.length > 0
                      ? 'TENPAI READY'
                      : discardAdvice?.isTenpaiDiscard
                        ? '1 DISCARD TO TENPAI'
                        : 'TENPAI ADVISOR'}
              </span>

              {canSelfTsumo && selfTsumoFan ? (
                <span className="text-[11px] font-black text-[#fde68a]">
                  {selfTsumoFan.tierName} ({selfTsumoFan.multiplier}×) — Click TSUMO (HU!) now!
                </span>
              ) : waitingTiles.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] font-bold text-emerald-100">Waiting on:</span>
                  {waitingTiles.slice(0, 6).map((code) => {
                    const liveLeft = Math.max(0, 4 - (visibleTileCounts[code] ?? 0))
                    return (
                      <span
                        key={`wait-${code}`}
                        className="inline-flex items-center gap-1 rounded-md border border-[#f5cf6b]/55 bg-emerald-950/85 px-1.5 py-0.5 text-[10px] font-black text-[#fde68a]"
                      >
                        {TILE_META[code].label}
                        <span className="text-[9px] text-emerald-300">×{liveLeft}</span>
                      </span>
                    )
                  })}
                </div>
              ) : discardAdvice ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-200">
                    {discardAdvice.reason}
                  </span>
                  {discardAdvice.isTenpaiDiscard &&
                    discardAdvice.waitsAfterDiscard.slice(0, 4).map((w) => (
                      <span
                        key={`adv-wait-${w}`}
                        className="rounded border border-emerald-400/50 bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-black text-emerald-200"
                      >
                        Wait {TILE_META[w].label}
                      </span>
                    ))}
                </div>
              ) : (
                <span className="text-[11px] font-semibold text-slate-300/85">
                  {inRound
                    ? 'Watching rival discards — live waits & optimal discard hints update every draw.'
                    : 'Deal a hand to activate live Tenpai waiting-tile detection & discard suggestions.'}
                </span>
              )}
            </div>

            {inRound && (
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setExpressAuto((prev) => !prev)
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider transition ${
                  expressAuto
                    ? 'border-amber-300 bg-amber-400/20 text-amber-100 shadow-[0_0_12px_rgba(251,191,36,0.3)]'
                    : 'border-emerald-400/40 bg-emerald-950/75 text-emerald-200 hover:border-emerald-300'
                }`}
              >
                {expressAuto ? <Square className="h-3 w-3" /> : <Zap className="h-3 w-3" />}
                <span>{expressAuto ? 'Stop Express Auto' : '1-Tap Express Auto'}</span>
              </button>
            )}
          </div>

          {/* NON-BLOCKING INTERACTIVE CLAIM / TURN ACTION BAR (Reserved height, zero CLS) */}
          <div className="mb-3 flex min-h-[50px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f5cf6b]/30 bg-black/55 px-3 py-2">
            {phase === 'claim-window' && pendingClaim ? (
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MahjongTileCanvas code={pendingClaim.tile.code} size="xs" />
                  <div className="text-[11px] font-black text-[#fde68a]">
                    Claim {pendingClaim.tile.label} ({pendingClaim.tile.shortName}) from{' '}
                    {SEAT_META[pendingClaim.fromSeat].name}?
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {pendingClaim.canHu && (
                    <button
                      type="button"
                      onClick={handleClaimHu}
                      className="gampo-cta-primary inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-black uppercase tracking-wider shadow-[0_0_20px_rgba(0,231,1,0.45)] active:scale-95"
                    >
                      <Crown className="h-3.5 w-3.5" />
                      <span>
                        HU! WIN ({pendingClaimHuFan?.multiplier ?? 2}×)
                      </span>
                    </button>
                  )}
                  {pendingClaim.canKong && (
                    <button
                      type="button"
                      onClick={handleClaimKong}
                      className="rounded-lg border border-amber-300/80 bg-amber-400/20 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-amber-100 hover:bg-amber-400/30 active:scale-95"
                    >
                      KONG
                    </button>
                  )}
                  {pendingClaim.canPong && (
                    <button
                      type="button"
                      onClick={handleClaimPong}
                      className="rounded-lg border border-emerald-300/80 bg-emerald-500/25 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-emerald-100 hover:bg-emerald-500/35 active:scale-95"
                    >
                      PONG
                    </button>
                  )}
                  {pendingClaim.chowOptions.map((pair, idx) => (
                    <button
                      key={`chow-opt-${idx}`}
                      type="button"
                      onClick={() => handleClaimChow(pair)}
                      className="rounded-lg border border-sky-300/75 bg-sky-500/20 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-sky-100 hover:bg-sky-500/30 active:scale-95"
                    >
                      CHOW {TILE_META[pair[0]].rank}-{TILE_META[pair[1]].rank}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handlePassClaim}
                    className="rounded-lg border border-white/20 bg-white/5 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-slate-200 hover:bg-white/10 active:scale-95"
                  >
                    PASS
                  </button>
                </div>
              </div>
            ) : phase === 'player-discard' ? (
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[11px] font-bold text-emerald-100">
                  <Flame className="h-3.5 w-3.5 text-[#f5cf6b]" />
                  <span>
                    {canSelfTsumo
                      ? 'Winning hand complete! Declare TSUMO (HU!) to collect your Fan payout.'
                      : 'Your turn (East): click any ivory tile below to discard (Spacebar discards Advisor pick).'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {canSelfTsumo && (
                    <button
                      type="button"
                      onClick={handleDeclareTsumo}
                      className="gampo-cta-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-black uppercase tracking-wider shadow-[0_0_22px_rgba(0,231,1,0.5)] active:scale-95"
                    >
                      <Trophy className="h-3.5 w-3.5" />
                      <span>TSUMO (HU! {selfTsumoFan?.multiplier ?? 2}×)</span>
                    </button>
                  )}
                  {concealedKongCodes.map((code) => (
                    <button
                      key={`ckong-${code}`}
                      type="button"
                      onClick={() => handleConcealedKong(code)}
                      className="rounded-lg border border-amber-300/75 bg-amber-400/20 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-amber-100 hover:bg-amber-400/30 active:scale-95"
                    >
                      KONG {TILE_META[code].label}
                    </button>
                  ))}
                </div>
              </div>
            ) : phase === 'ai-turn' ? (
              <div className="flex w-full items-center justify-between text-[11px] font-bold text-emerald-200">
                <span>
                  {SEAT_META[activeTurn].wind} {SEAT_META[activeTurn].name} is drawing &amp; playing…
                </span>
                <span className="text-[10px] uppercase tracking-wider text-[#fde68a]">
                  Express Parlor Pace
                </span>
              </div>
            ) : (
              <div className="flex w-full flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-emerald-100/85">
                <span>
                  {phase === 'settled'
                    ? 'Hand complete! Adjust your GC stake or hit Deal Hand (Spacebar) for a fresh jade wall.'
                    : 'Previewing a Winning Jade Hand · Set your Virtual GC stake below and click Deal Hand.'}
                </span>
                <button
                  type="button"
                  onClick={() => handleDealHand()}
                  className="gampo-cta-primary hidden items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-black uppercase tracking-wider active:scale-95 md:inline-flex"
                >
                  {phase === 'settled' ? <RotateCcw className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  <span>{phase === 'settled' ? 'Deal Next Hand' : 'Deal Hand'}</span>
                </button>
              </div>
            )}
          </div>

          {/* PLAYER (EAST) OPEN MELDS + CONCEALED 3D IVORY-AND-JADE TILE RACK */}
          <div className="rounded-xl border border-[#f5cf6b]/35 bg-gradient-to-b from-black/45 to-emerald-950/65 p-2.5 sm:p-3.5">
            <div className="mb-2 flex items-center justify-between text-[10px] font-black uppercase tracking-wider">
              <span className="inline-flex items-center gap-1.5 text-[#fde68a]">
                <span className="grid h-5 w-5 place-items-center rounded border border-[#f5cf6b]/70 bg-[#f5cf6b]/15 text-[11px]">
                  東
                </span>
                Your Hand (East VIP) · {playerHand.length} Concealed
                {playerMelds.length > 0 ? ` · ${playerMelds.length} Open Meld${playerMelds.length > 1 ? 's' : ''}` : ''}
              </span>
              {phase === 'player-discard' && discardAdvice && (
                <span className="text-[10px] font-bold text-emerald-300">
                  Gold Halo = Advisor Discard
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-end gap-2 sm:gap-3">
              {/* Open Melds */}
              {playerMelds.length > 0 && (
                <div className="flex flex-wrap items-end gap-2 border-r border-white/15 pr-2.5">
                  {playerMelds.map((meld, mIdx) => (
                    <div
                      key={`meld-${mIdx}`}
                      className="flex flex-col items-center gap-1 rounded-lg border border-emerald-400/35 bg-black/35 p-1"
                    >
                      <div className="flex items-center gap-0.5">
                        {meld.tiles.map((t) => (
                          <MahjongTileCanvas key={t.id} code={t.code} size="sm" />
                        ))}
                      </div>
                      <span className="text-[8.5px] font-black uppercase tracking-wider text-emerald-300">
                        {meld.type}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Concealed Interactive Hand */}
              <div
                className="flex flex-wrap items-end gap-1 sm:gap-1.5"
                role="group"
                aria-label="Your concealed Mahjong tiles"
              >
                {playerHand.map((tile) => {
                  const isDrawn = tile.id === drawnTileId && phase === 'player-discard'
                  const isAdvised =
                    phase === 'player-discard' &&
                    !canSelfTsumo &&
                    discardAdvice?.recommendedCode === tile.code
                  const clickable = phase === 'player-discard'

                  return (
                    <motion.button
                      key={tile.id}
                      type="button"
                      disabled={!clickable}
                      onClick={() => handlePlayerDiscard(tile.id)}
                      whileHover={clickable && !reducedMotion ? { y: -8, scale: 1.04 } : undefined}
                      whileTap={clickable ? { scale: 0.95 } : undefined}
                      aria-label={`${tile.label} (${tile.shortName})${isDrawn ? ' — freshly drawn' : ''}${isAdvised ? ' — recommended discard' : ''}`}
                      title={
                        clickable
                          ? `Discard ${tile.label} (${tile.shortName})`
                          : `${tile.label} (${tile.shortName})`
                      }
                      className={`group relative rounded-lg p-0.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fde047] ${
                        isDrawn ? 'ml-1.5 sm:ml-2.5' : ''
                      } ${
                        clickable ? 'cursor-pointer' : 'cursor-default'
                      } ${
                        isAdvised
                          ? 'ring-2 ring-[#f5cf6b] shadow-[0_0_16px_rgba(245,207,107,0.52)]'
                          : isDrawn
                            ? 'ring-2 ring-emerald-300/85 shadow-[0_0_14px_rgba(52,211,153,0.45)]'
                            : 'hover:ring-1 hover:ring-emerald-300/60'
                      }`}
                    >
                      {isDrawn && (
                        <span className="pointer-events-none absolute -top-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full bg-emerald-400 px-1.5 py-0.2 text-[8px] font-black uppercase tracking-wider text-emerald-950 shadow">
                          NEW
                        </span>
                      )}
                      {isAdvised && !isDrawn && (
                        <span className="pointer-events-none absolute -top-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full bg-[#f5cf6b] px-1.5 py-0.2 text-[8px] font-black uppercase tracking-wider text-slate-950 shadow">
                          TIP
                        </span>
                      )}
                      <span className="hidden sm:block">
                        <MahjongTileCanvas code={tile.code} size="lg" />
                      </span>
                      <span className="block sm:hidden">
                        <MahjongTileCanvas code={tile.code} size="md" />
                      </span>
                    </motion.button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>

        {/* LOWER CONTROL GRID: STAKE CONTROLS + FAN PAYOUT LADDER + FAIRNESS & HISTORY */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          {/* 1. VIRTUAL GC STAKE CONSOLE */}
          <div className="rounded-xl border border-[#f5cf6b]/25 bg-black/50 p-3 lg:col-span-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10.5px] font-black uppercase tracking-[0.16em] text-[#fde68a]">
                Table Stake (Virtual GC)
              </span>
              <span className="font-mono text-xs font-black text-emerald-300 tabular-nums">
                {formatCredits(stake)} GC
              </span>
            </div>

            <div className="mb-2 flex items-center gap-1.5">
              <input
                id="stake-mahjong-vip"
                type="number"
                min={MIN_STAKE}
                max={MAX_STAKE}
                step={10}
                disabled={inRound}
                value={stake}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n)) setStake(Math.max(MIN_STAKE, Math.min(MAX_STAKE, Math.floor(n))))
                }}
                aria-label="Mahjong VIP Virtual GC stake"
                className="h-9 min-w-0 flex-1 rounded-lg border border-white/15 bg-black/60 px-2.5 font-mono text-xs font-black text-white tabular-nums focus:border-emerald-400 focus:outline-none disabled:opacity-50"
              />
              <button
                type="button"
                disabled={inRound}
                onClick={() => adjustStake(stake / 2)}
                className="h-9 rounded-lg border border-white/15 bg-white/5 px-2.5 text-[11px] font-black text-slate-200 hover:bg-white/10 disabled:opacity-40"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={inRound}
                onClick={() => adjustStake(stake * 2)}
                className="h-9 rounded-lg border border-white/15 bg-white/5 px-2.5 text-[11px] font-black text-slate-200 hover:bg-white/10 disabled:opacity-40"
              >
                2×
              </button>
            </div>

            <div className="mb-3 grid grid-cols-3 gap-1.5" role="group" aria-label="Stake presets">
              {STAKE_PRESETS.map((preset) => {
                const active = stake === preset
                return (
                  <button
                    key={`preset-${preset}`}
                    type="button"
                    disabled={inRound}
                    onClick={() => adjustStake(preset)}
                    className={`h-8 rounded-lg border text-[11px] font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
                      active
                        ? 'border-[#f5cf6b] bg-[#f5cf6b]/20 text-[#fde68a]'
                        : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-emerald-400/40'
                    }`}
                  >
                    {preset >= 1000 ? `${preset / 1000}K` : preset} GC
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              disabled={inRound}
              onClick={() => handleDealHand()}
              className="gampo-cta-primary hidden min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45 md:flex"
            >
              {phase === 'settled' ? <RotateCcw className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              <span>
                {phase === 'settled' ? 'DEAL NEXT HAND' : 'DEAL HAND'} · {formatCompactGc(stake)}
              </span>
            </button>
          </div>

          {/* 2. FAN / YAKU PAYOUT MULTIPLIER LADDER */}
          <div className="rounded-xl border border-[#f5cf6b]/25 bg-black/50 p-3 lg:col-span-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10.5px] font-black uppercase tracking-[0.16em] text-[#fde68a]">
                Fan / Yaku Multiplier Ladder
              </span>
              <span className="text-[9.5px] font-bold text-emerald-300">
                Tenpai Draw: 1.25×
              </span>
            </div>
            <div className="space-y-1.5">
              {MAHJONG_FAN_LADDER.map((row) => {
                const isWinnerTier =
                  outcome?.winner === 'east' && outcome.multiplier >= row.multiplier &&
                  (row.multiplier === 50 ||
                    (row.multiplier === 16 && outcome.multiplier < 50) ||
                    (row.multiplier === 8 && outcome.multiplier < 16) ||
                    (row.multiplier === 4 && outcome.multiplier < 8) ||
                    (row.multiplier === 2 && outcome.multiplier < 4))
                return (
                  <div
                    key={row.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition ${
                      isWinnerTier
                        ? 'border-[#fde047] bg-emerald-950/90 shadow-[0_0_14px_rgba(253,224,71,0.3)]'
                        : 'border-white/10 bg-white/[0.03]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-black text-white">{row.title}</div>
                      <div className="truncate text-[9.5px] font-medium text-slate-400">
                        {row.detail}
                      </div>
                    </div>
                    <span
                      className="shrink-0 rounded-md border px-2 py-0.5 font-mono text-xs font-black tabular-nums"
                      style={{
                        borderColor: `${row.accent}66`,
                        backgroundColor: `${row.accent}1a`,
                        color: row.accent,
                      }}
                    >
                      {row.multiplier}×
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {/* 3. PROVABLE FAIRNESS RECEIPT & RECENT HANDS */}
          <div className="rounded-xl border border-[#f5cf6b]/25 bg-black/50 p-3 lg:col-span-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10.5px] font-black uppercase tracking-[0.16em] text-[#fde68a]">
                Fairness &amp; Parlor Log
              </span>
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
            </div>

            {lastReceipt ? (
              <div className="mb-2.5 rounded-lg border border-emerald-400/25 bg-emerald-950/45 p-2 font-mono text-[9.5px] text-emerald-100/90">
                <div className="flex justify-between">
                  <span className="text-slate-400">Nonce:</span>
                  <span className="font-black text-[#fde68a]">#{lastReceipt.nonce}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Seed Hash:</span>
                  <span className="truncate pl-2">{lastReceipt.serverSeedHash.slice(0, 12)}…</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Client Seed:</span>
                  <span className="truncate pl-2">{lastReceipt.clientSeed.slice(0, 10)}…</span>
                </div>
              </div>
            ) : (
              <div className="mb-2.5 rounded-lg border border-white/10 bg-white/[0.03] p-2 text-[10px] text-slate-400">
                SHA-256 Provably Fair wall shuffle receipt appears here on your first deal.
              </div>
            )}

            <div className="space-y-1">
              {history.length === 0 ? (
                <p className="text-[10.5px] font-medium text-slate-400">
                  No completed hands yet. Deal to begin your Macau VIP session.
                </p>
              ) : (
                history.slice(0, 5).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1 text-[10.5px]"
                  >
                    <span className="min-w-0 truncate font-bold text-slate-100">
                      <span className="mr-1 font-mono text-[9.5px] text-slate-400">
                        #{item.roundNumber}
                      </span>
                      {item.headline}
                    </span>
                    <span
                      className={`shrink-0 font-mono text-[10.5px] font-black tabular-nums ${
                        item.net > 0
                          ? 'text-emerald-300'
                          : item.net === 0
                            ? 'text-sky-300'
                            : 'text-rose-300'
                      }`}
                    >
                      {item.net > 0 ? `+${formatCompactGc(item.net)}` : formatCompactGc(item.net)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* STICKY < md MOBILE THUMB DOCK */}
      <div
        data-mobile-thumb-bar="mahjong-vip-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[#f5cf6b]/35 bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        {!inRound ? (
          <>
            <div className="grid grid-cols-5 gap-1" role="group" aria-label="Mobile quick stakes">
              {MOBILE_STAKE_PRESETS.map((preset) => {
                const active = stake === preset
                return (
                  <button
                    key={`mj-m-stake-${preset}`}
                    type="button"
                    onClick={() => adjustStake(preset)}
                    className={`h-7 rounded-lg border text-[10px] font-black tabular-nums transition active:scale-95 ${
                      active
                        ? 'border-[#fde047] bg-[#fde047]/20 text-[#fde68a]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {preset >= 1000 ? `${preset / 1000}K` : preset}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={() => handleDealHand()}
              className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Play className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {phase === 'settled' ? 'DEAL NEXT' : 'DEAL HAND'} · {formatCompactGc(stake)}
              </span>
            </button>
          </>
        ) : phase === 'claim-window' && pendingClaim ? (
          <div className="grid grid-cols-2 gap-1.5">
            {pendingClaim.canHu ? (
              <button
                type="button"
                onClick={handleClaimHu}
                className="gampo-cta-primary col-span-2 flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-black uppercase active:scale-[0.97]"
              >
                <Crown className="h-4 w-4" />
                <span>HU! WIN ({pendingClaimHuFan?.multiplier ?? 2}×)</span>
              </button>
            ) : null}
            {pendingClaim.canPong && (
              <button
                type="button"
                onClick={handleClaimPong}
                className="flex min-h-[42px] items-center justify-center rounded-xl border border-emerald-400/75 bg-emerald-500/25 text-xs font-black uppercase text-emerald-100 active:scale-[0.97]"
              >
                PONG {pendingClaim.tile.label}
              </button>
            )}
            {pendingClaim.canKong && (
              <button
                type="button"
                onClick={handleClaimKong}
                className="flex min-h-[42px] items-center justify-center rounded-xl border border-amber-300/75 bg-amber-400/20 text-xs font-black uppercase text-amber-100 active:scale-[0.97]"
              >
                KONG {pendingClaim.tile.label}
              </button>
            )}
            {pendingClaim.chowOptions.length > 0 && (
              <button
                type="button"
                onClick={() => handleClaimChow(pendingClaim.chowOptions[0])}
                className="flex min-h-[42px] items-center justify-center rounded-xl border border-sky-400/75 bg-sky-500/20 text-xs font-black uppercase text-sky-100 active:scale-[0.97]"
              >
                CHOW {pendingClaim.tile.label}
              </button>
            )}
            <button
              type="button"
              onClick={handlePassClaim}
              className="flex min-h-[42px] items-center justify-center rounded-xl border border-white/20 bg-white/10 text-xs font-black uppercase text-slate-100 active:scale-[0.97]"
            >
              PASS
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {canSelfTsumo ? (
              <button
                type="button"
                onClick={handleDeclareTsumo}
                className="gampo-cta-primary flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-black uppercase active:scale-[0.97]"
              >
                <Trophy className="h-4 w-4" />
                <span>TSUMO ({selfTsumoFan?.multiplier ?? 2}×)</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={phase !== 'player-discard'}
                onClick={() => {
                  const targetCode = discardAdvice?.recommendedCode
                  const tile =
                    (targetCode ? playerHand.find((t) => t.code === targetCode) : null) ??
                    playerHand[playerHand.length - 1]
                  if (tile) handlePlayerDiscard(tile.id)
                }}
                className="gampo-cta-primary flex min-h-[46px] items-center justify-center gap-1 rounded-xl px-3 text-[11px] font-black uppercase active:scale-[0.97] disabled:opacity-45"
              >
                <span>
                  Discard {discardAdvice ? TILE_META[discardAdvice.recommendedCode].label : 'Tile'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setExpressAuto((prev) => !prev)
              }}
              className={`flex min-h-[46px] items-center justify-center gap-1 rounded-xl border px-3 text-[11px] font-black uppercase active:scale-[0.97] ${
                expressAuto
                  ? 'border-amber-300 bg-amber-400/20 text-amber-100'
                  : 'border-emerald-400/50 bg-emerald-950/75 text-emerald-100'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              <span>{expressAuto ? 'Stop Auto' : 'Express Auto'}</span>
            </button>
          </div>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="mahjong-vip"
        gameTitle="Mahjong VIP"
        mascotUrl={HOST_WIN_CUTIN}
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default MahjongVipGame
