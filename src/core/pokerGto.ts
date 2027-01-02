/**
 * Poker GTO Solver Engine, Live Street Coach, Range Matrix, Decision Grader,
 * and Malmuth-Harville ICM Calculator for GamPo v2.9.0.
 *
 * Pure, deterministic TypeScript module:
 * - Pure deterministic seeded Mulberry32 PRNG for Monte Carlo equity
 * - Zero direct storage writes
 * - Graceful inline fallback if /data/poker/*.json cannot be fetched
 */

import { round2 } from './format'

export type PokerSuitShort = 'c' | 'd' | 'h' | 's'
export type PokerSuitLong = 'clubs' | 'diamonds' | 'hearts' | 'spades'

export type CardInput =
  | string
  | {
      rank: string
      suit: PokerSuitLong | PokerSuitShort
    }

export type PokerPosition = 'UTG' | 'MP' | 'CO' | 'BTN' | 'SB' | 'BB'
export type GtoStreet = 'preflop' | 'flop' | 'turn' | 'river'
export type ExploitMode = 'balanced' | 'overfold' | 'station' | 'maniac'
export type HeroActionType = 'fold' | 'check' | 'call' | 'raise'
export type DecisionGradeTier = 'Optimal' | 'Acceptable' | 'Inaccuracy' | 'Blunder'

export type PostflopTextureKey =
  | 'rainbow-high'
  | 'rainbow-paired-high'
  | 'two-tone-middling'
  | 'two-tone-low-conn'
  | 'mono-mid'
  | 'rainbow-low'

export const RANK_ORDER = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const
export const POKER_POSITIONS: readonly PokerPosition[] = ['UTG', 'MP', 'CO', 'BTN', 'SB', 'BB'] as const
export const EXPLOIT_MODES: readonly {
  id: ExploitMode
  label: string
  shortLabel: string
  description: string
}[] = [
  {
    id: 'balanced',
    label: 'Balanced (GTO)',
    shortLabel: 'Balanced',
    description: 'Unexploitable equilibrium frequencies across all streets.',
  },
  {
    id: 'overfold',
    label: 'Vs Overfolder',
    shortLabel: 'Overfold',
    description: 'Widen steals and c-bet bluffs against nits who fold too often.',
  },
  {
    id: 'station',
    label: 'Vs Calling Station',
    shortLabel: 'Station',
    description: 'Cut bluffs sharply and value-bet thinner with larger sizing.',
  },
  {
    id: 'maniac',
    label: 'Vs Maniac',
    shortLabel: 'Maniac',
    description: 'Trap medium-strong hands, check-call wider, and trim light bluffs.',
  },
] as const

const RANK_TO_GRID_IDX: Record<string, number> = Object.fromEntries(
  RANK_ORDER.map((r, idx) => [r, idx]),
)

const RANK_TO_VAL: Record<string, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  T: 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
}

const SUIT_TO_SHORT: Record<string, PokerSuitShort> = {
  c: 'c',
  clubs: 'c',
  d: 'd',
  diamonds: 'd',
  h: 'h',
  hearts: 'h',
  s: 's',
  spades: 's',
}

const SUIT_TO_INT: Record<PokerSuitShort, number> = {
  c: 0,
  d: 1,
  h: 2,
  s: 3,
}

// ---------------------------------------------------------------------------
// Dataset Types
// ---------------------------------------------------------------------------

export interface RawActionMix {
  raise?: number
  call?: number
  fold?: number
}

export interface ActionFrequencies {
  fold: number
  call: number
  raise: number
}

export interface PreflopScenarioChart {
  size?: string
  notes?: string
  ranges?: Record<string, RawActionMix>
}

export interface PreflopDataset {
  schemaVersion: number
  format: string
  notes?: string
  positions: Partial<Record<PokerPosition, Record<string, PreflopScenarioChart>>>
}

export interface PostflopSizingEntry {
  size: string
  freq: number
}

export interface PostflopChartNode {
  advantage?: { nut: number; range: number }
  mdf?: number
  sizings: PostflopSizingEntry[]
  value?: string[]
  bluff?: string[]
  marginal?: string[]
}

export interface ExploitDeltaSpec {
  label: string
  delta: string
  evDelta?: { gto: number; exploit: number; unit: string }
}

export interface PostflopDataset {
  schemaVersion: number
  format: string
  notes?: string
  textures: Record<string, { label: string; exampleBoards?: string[] }>
  matchup: Record<
    string,
    Record<string, Partial<Record<'flop' | 'turn' | 'river', Record<string, PostflopChartNode>>>>
  >
  exploits: Partial<Record<Exclude<ExploitMode, 'balanced'>, ExploitDeltaSpec>>
}

// ---------------------------------------------------------------------------
// Card Normalization & 169-Hand Canonicalization
// ---------------------------------------------------------------------------

export function normalizeCardCode(card: CardInput | null | undefined): string | null {
  if (!card) return null
  if (typeof card === 'string') {
    const trimmed = card.trim()
    if (trimmed.length < 2) return null
    const isTen = trimmed.startsWith('10')
    const rankRaw = isTen ? 'T' : trimmed[0].toUpperCase()
    const suitRaw = trimmed.slice(isTen ? 2 : 1).toLowerCase()
    const suit = SUIT_TO_SHORT[suitRaw]
    if (!suit || !(rankRaw in RANK_TO_VAL)) return null
    return `${rankRaw}${suit}`
  }
  const rankRaw = card.rank === '10' ? 'T' : String(card.rank ?? '').trim().toUpperCase()
  const suit = SUIT_TO_SHORT[String(card.suit ?? '').trim().toLowerCase()]
  if (!suit || !(rankRaw in RANK_TO_VAL)) return null
  return `${rankRaw}${suit}`
}

/**
 * Canonicalizes a 2-card Texas Hold'em starting hand into standard 169-grid notation:
 * - Pairs: "AA", "TT", "22"
 * - Suited: "AKs", "T9s"
 * - Offsuit: "AKo", "QJo"
 */
export function canonicalizeHand(card1: CardInput, card2: CardInput): string | null {
  const c1 = normalizeCardCode(card1)
  const c2 = normalizeCardCode(card2)
  if (!c1 || !c2) return null
  const r1 = c1[0]
  const r2 = c2[0]
  const s1 = c1[1]
  const s2 = c2[1]
  const idx1 = RANK_TO_GRID_IDX[r1]
  const idx2 = RANK_TO_GRID_IDX[r2]
  if (idx1 === undefined || idx2 === undefined) return null
  if (r1 === r2) return `${r1}${r1}`
  const [hi, lo] = idx1 < idx2 ? [r1, r2] : [r2, r1]
  return `${hi}${lo}${s1 === s2 ? 's' : 'o'}`
}

export function handCodeAt(row: number, col: number): string {
  const rRow = RANK_ORDER[row]
  const rCol = RANK_ORDER[col]
  if (row === col) return `${rRow}${rRow}`
  if (row < col) return `${rRow}${rCol}s`
  return `${rCol}${rRow}o`
}

export function gridCellForHand(code: string | null | undefined): { row: number; col: number } | null {
  if (!code) return null
  const cleaned = code.trim()
  if (cleaned.length === 2) {
    const idx = RANK_TO_GRID_IDX[cleaned[0].toUpperCase()]
    if (idx === undefined || cleaned[0].toUpperCase() !== cleaned[1].toUpperCase()) return null
    return { row: idx, col: idx }
  }
  if (cleaned.length !== 3) return null
  const r1 = RANK_TO_GRID_IDX[cleaned[0].toUpperCase()]
  const r2 = RANK_TO_GRID_IDX[cleaned[1].toUpperCase()]
  const suffix = cleaned[2].toLowerCase()
  if (r1 === undefined || r2 === undefined || r1 === r2) return null
  if (suffix === 's') return { row: Math.min(r1, r2), col: Math.max(r1, r2) }
  if (suffix === 'o') return { row: Math.max(r1, r2), col: Math.min(r1, r2) }
  return null
}

/** Ordered 13x13 matrix of all 169 canonical starting hands (row-major, A..2). */
export const ALL_169_HANDS: readonly string[] = (() => {
  const list: string[] = []
  for (let row = 0; row < 13; row++) {
    for (let col = 0; col < 13; col++) {
      list.push(handCodeAt(row, col))
    }
  }
  return Object.freeze(list)
})()

export function combosForHandCode(code: string): number {
  if (code.length === 2) return 6
  return code.endsWith('s') ? 4 : 12
}

// ---------------------------------------------------------------------------
// Board Texture Classification
// ---------------------------------------------------------------------------

export interface BoardTextureInfo {
  suit: 'monotone' | 'two-tone' | 'rainbow'
  rankBucket: 'high' | 'middling' | 'low'
  paired: boolean
  trips: boolean
  connected: boolean
  wetness: 'dry' | 'medium' | 'wet'
  topRank: number
  bucketKey: PostflopTextureKey
  rawKey: string
  label: string
  tags: string[]
}

const TEXTURE_LABELS: Record<PostflopTextureKey, string> = {
  'rainbow-high': 'Rainbow High-Card Dry',
  'rainbow-paired-high': 'Paired High-Card',
  'two-tone-middling': 'Two-Tone Middling / Wet',
  'two-tone-low-conn': 'Low Connected / Dynamic',
  'mono-mid': 'Monotone Flush-Heavy',
  'rainbow-low': 'Rainbow Low Disconnected',
}

export function classifyBoardTexture(board: readonly CardInput[]): BoardTextureInfo | null {
  if (!board || board.length < 3) return null
  const normalized = board
    .slice(0, 5)
    .map((c) => normalizeCardCode(c))
    .filter((c): c is string => c !== null)
  if (normalized.length < 3) return null

  const ranksAll = normalized.map((c) => RANK_TO_VAL[c[0]]).sort((a, b) => b - a)
  const flopRanks = normalized
    .slice(0, 3)
    .map((c) => RANK_TO_VAL[c[0]])
    .sort((a, b) => b - a)
  const suits = normalized.map((c) => c[1] as PokerSuitShort)

  const suitCounts: Record<PokerSuitShort, number> = { c: 0, d: 0, h: 0, s: 0 }
  for (const s of suits) suitCounts[s] += 1
  const maxSuit = Math.max(suitCounts.c, suitCounts.d, suitCounts.h, suitCounts.s)

  const suit: BoardTextureInfo['suit'] =
    maxSuit >= 3 ? 'monotone' : maxSuit === 2 ? 'two-tone' : 'rainbow'

  const rankCounts = new Map<number, number>()
  for (const r of ranksAll) rankCounts.set(r, (rankCounts.get(r) ?? 0) + 1)
  const maxRankCount = Math.max(...rankCounts.values())
  const paired = maxRankCount >= 2
  const trips = maxRankCount >= 3

  const topRank = ranksAll[0]
  const rankBucket: BoardTextureInfo['rankBucket'] =
    topRank >= 12 ? 'high' : topRank >= 8 ? 'middling' : 'low'

  // Check connectivity: any 3 distinct board ranks within a 4-rank window (including wheel A-5-4..A-3-2)
  const uniqueRanks = Array.from(new Set(ranksAll)).sort((a, b) => b - a)
  const uniqueWithWheel = uniqueRanks.includes(14) ? [...uniqueRanks, 1] : uniqueRanks
  let connected = false
  if (uniqueWithWheel.length >= 3) {
    for (let i = 0; i <= uniqueWithWheel.length - 3; i++) {
      if (uniqueWithWheel[i] - uniqueWithWheel[i + 2] <= 4) {
        connected = true
        break
      }
    }
  } else if (flopRanks[0] - flopRanks[2] <= 4 && !trips) {
    connected = true
  }

  const wetness: BoardTextureInfo['wetness'] =
    suit === 'monotone' || (suit === 'two-tone' && connected) || (connected && !paired && topRank <= 11)
      ? 'wet'
      : suit === 'rainbow' && !connected
        ? 'dry'
        : 'medium'

  let bucketKey: PostflopTextureKey
  if (suit === 'monotone') {
    bucketKey = 'mono-mid'
  } else if (paired && rankBucket === 'high') {
    bucketKey = 'rainbow-paired-high'
  } else if (suit === 'two-tone' && rankBucket === 'low' && connected) {
    bucketKey = 'two-tone-low-conn'
  } else if (suit === 'two-tone' && (rankBucket === 'middling' || connected)) {
    bucketKey = 'two-tone-middling'
  } else if (rankBucket === 'high') {
    bucketKey = 'rainbow-high'
  } else if (rankBucket === 'low' && connected) {
    bucketKey = 'two-tone-low-conn'
  } else if (rankBucket === 'low') {
    bucketKey = 'rainbow-low'
  } else {
    bucketKey = connected ? 'two-tone-middling' : 'rainbow-high'
  }

  const suitSlug = suit === 'monotone' ? 'mono' : suit
  const rawKey = `${suitSlug}-${paired ? 'paired-' : ''}${rankBucket}${connected ? '-conn' : ''}`

  const tags: string[] = [
    suit === 'monotone' ? 'Monotone' : suit === 'two-tone' ? 'Two-Tone' : 'Rainbow',
    rankBucket === 'high' ? 'High-Card' : rankBucket === 'middling' ? 'Middling' : 'Low',
  ]
  if (trips) tags.push('Trips')
  else if (paired) tags.push('Paired')
  if (connected) tags.push('Connected')
  tags.push(wetness === 'wet' ? 'Wet' : wetness === 'dry' ? 'Dry' : 'Medium')

  return {
    suit,
    rankBucket,
    paired,
    trips,
    connected,
    wetness,
    topRank,
    bucketKey,
    rawKey,
    label: TEXTURE_LABELS[bucketKey],
    tags,
  }
}

// ---------------------------------------------------------------------------
// Inline Fallback Datasets + Cached JSON Loader
// ---------------------------------------------------------------------------

export const FALLBACK_PREFLOP_DATA: PreflopDataset = {
  schemaVersion: 1,
  format: '6max-ring-100bb',
  notes: 'Inline baseline 6-max GTO preflop charts used while JSON loads or in offline test mode.',
  positions: {
    UTG: {
      rfi: {
        size: '2.5bb',
        ranges: {
          AA: { raise: 1 }, KK: { raise: 1 }, QQ: { raise: 1 }, JJ: { raise: 1 }, TT: { raise: 1 },
          '99': { raise: 1 }, '88': { raise: 1 }, '77': { raise: 1 }, '66': { raise: 1 },
          '55': { raise: 0.6, fold: 0.4 }, '44': { raise: 0.4, fold: 0.6 },
          AKs: { raise: 1 }, AQs: { raise: 1 }, AJs: { raise: 1 }, ATs: { raise: 1 }, A5s: { raise: 1 }, A4s: { raise: 1 },
          KQs: { raise: 1 }, KJs: { raise: 1 }, KTs: { raise: 1 }, QJs: { raise: 1 }, QTs: { raise: 1 }, JTs: { raise: 1 },
          T9s: { raise: 0.7, fold: 0.3 }, '98s': { raise: 0.5, fold: 0.5 },
          AKo: { raise: 1 }, AQo: { raise: 1 }, AJo: { raise: 1 }, ATo: { raise: 0.7, fold: 0.3 }, KQo: { raise: 1 },
        },
      },
    },
    MP: {
      rfi: {
        size: '2.5bb',
        ranges: {
          AA: { raise: 1 }, KK: { raise: 1 }, QQ: { raise: 1 }, JJ: { raise: 1 }, TT: { raise: 1 },
          '99': { raise: 1 }, '88': { raise: 1 }, '77': { raise: 1 }, '66': { raise: 1 }, '55': { raise: 1 },
          AKs: { raise: 1 }, AQs: { raise: 1 }, AJs: { raise: 1 }, ATs: { raise: 1 }, A9s: { raise: 1 }, A5s: { raise: 1 },
          KQs: { raise: 1 }, KJs: { raise: 1 }, KTs: { raise: 1 }, QJs: { raise: 1 }, QTs: { raise: 1 }, JTs: { raise: 1 },
          T9s: { raise: 1 }, '98s': { raise: 1 }, '87s': { raise: 0.8, fold: 0.2 },
          AKo: { raise: 1 }, AQo: { raise: 1 }, AJo: { raise: 1 }, ATo: { raise: 1 }, KQo: { raise: 1 }, KJo: { raise: 1 },
        },
      },
    },
    CO: {
      rfi: {
        size: '2.5bb',
        ranges: {
          AA: { raise: 1 }, KK: { raise: 1 }, QQ: { raise: 1 }, JJ: { raise: 1 }, TT: { raise: 1 },
          '99': { raise: 1 }, '88': { raise: 1 }, '77': { raise: 1 }, '66': { raise: 1 }, '55': { raise: 1 }, '44': { raise: 1 },
          AKs: { raise: 1 }, AQs: { raise: 1 }, AJs: { raise: 1 }, ATs: { raise: 1 }, A9s: { raise: 1 }, A5s: { raise: 1 },
          KQs: { raise: 1 }, KJs: { raise: 1 }, KTs: { raise: 1 }, K9s: { raise: 1 }, QJs: { raise: 1 }, QTs: { raise: 1 },
          JTs: { raise: 1 }, T9s: { raise: 1 }, '98s': { raise: 1 }, '87s': { raise: 1 }, '76s': { raise: 1 },
          AKo: { raise: 1 }, AQo: { raise: 1 }, AJo: { raise: 1 }, ATo: { raise: 1 }, KQo: { raise: 1 }, KJo: { raise: 1 }, QJo: { raise: 1 },
        },
      },
    },
    BTN: {
      rfi: {
        size: '2.5bb',
        ranges: {
          AA: { raise: 1 }, KK: { raise: 1 }, QQ: { raise: 1 }, JJ: { raise: 1 }, TT: { raise: 1 },
          '99': { raise: 1 }, '88': { raise: 1 }, '77': { raise: 1 }, '66': { raise: 1 }, '55': { raise: 1 },
          '44': { raise: 1 }, '33': { raise: 1 }, '22': { raise: 1 },
          AKs: { raise: 1 }, AQs: { raise: 1 }, AJs: { raise: 1 }, ATs: { raise: 1 }, A9s: { raise: 1 }, A8s: { raise: 1 },
          A7s: { raise: 1 }, A6s: { raise: 1 }, A5s: { raise: 1 }, A4s: { raise: 1 }, A3s: { raise: 1 }, A2s: { raise: 1 },
          KQs: { raise: 1 }, KJs: { raise: 1 }, KTs: { raise: 1 }, K9s: { raise: 1 }, K8s: { raise: 1 },
          QJs: { raise: 1 }, QTs: { raise: 1 }, Q9s: { raise: 1 }, JTs: { raise: 1 }, J9s: { raise: 1 },
          T9s: { raise: 1 }, '98s': { raise: 1 }, '87s': { raise: 1 }, '76s': { raise: 1 }, '65s': { raise: 1 }, '54s': { raise: 1 },
          AKo: { raise: 1 }, AQo: { raise: 1 }, AJo: { raise: 1 }, ATo: { raise: 1 }, A9o: { raise: 1 },
          KQo: { raise: 1 }, KJo: { raise: 1 }, KTo: { raise: 1 }, QJo: { raise: 1 }, QTo: { raise: 1 }, JTo: { raise: 1 }, T9o: { raise: 1 },
        },
      },
      'vs-bb-3bet': {
        size: 'facing 11bb',
        ranges: {
          AA: { raise: 1 }, KK: { raise: 1 }, QQ: { raise: 0.7, call: 0.3 }, JJ: { raise: 0.4, call: 0.6 },
          TT: { call: 1 }, '99': { call: 1 }, '88': { call: 1 }, '77': { call: 0.8, fold: 0.2 },
          AKs: { raise: 1 }, AQs: { raise: 0.5, call: 0.5 }, AJs: { call: 1 }, ATs: { call: 1 },
          A5s: { raise: 0.6, call: 0.4 }, KQs: { call: 1 }, KJs: { call: 1 }, QJs: { call: 1 },
          AKo: { raise: 0.7, call: 0.3 }, AQo: { call: 0.5, fold: 0.5 },
        },
      },
    },
    SB: {
      rfi: {
        size: '3bb',
        ranges: {
          AA: { raise: 1 }, KK: { raise: 1 }, QQ: { raise: 1 }, JJ: { raise: 1 }, TT: { raise: 1 },
          '99': { raise: 1 }, '88': { raise: 1 }, '77': { raise: 1 }, '66': { raise: 1 }, '55': { raise: 1 },
          AKs: { raise: 1 }, AQs: { raise: 1 }, AJs: { raise: 1 }, ATs: { raise: 1 }, A5s: { raise: 1 },
          KQs: { raise: 1 }, KJs: { raise: 1 }, KTs: { raise: 1 }, QJs: { raise: 1 }, JTs: { raise: 1 },
          T9s: { raise: 1 }, AKo: { raise: 1 }, AQo: { raise: 1 }, AJo: { raise: 1 }, KQo: { raise: 1 },
        },
      },
    },
    BB: {
      'vs-btn-open': {
        size: 'facing 2.5bb',
        ranges: {
          AA: { raise: 1 }, KK: { raise: 1 }, QQ: { raise: 1 }, JJ: { raise: 0.7, call: 0.3 },
          TT: { raise: 0.4, call: 0.6 }, '99': { raise: 0.2, call: 0.8 }, '88': { call: 1 }, '77': { call: 1 },
          '66': { call: 1 }, '55': { call: 1 }, '44': { call: 1 }, '33': { call: 1 }, '22': { call: 1 },
          AKs: { raise: 1 }, AQs: { raise: 0.8, call: 0.2 }, AJs: { raise: 0.5, call: 0.5 }, ATs: { raise: 0.3, call: 0.7 },
          A5s: { raise: 0.6, call: 0.4 }, KQs: { raise: 0.6, call: 0.4 }, KJs: { raise: 0.4, call: 0.6 },
          QJs: { call: 1 }, JTs: { call: 1 }, T9s: { call: 1 }, '98s': { call: 1 }, '87s': { call: 1 },
          AKo: { raise: 1 }, AQo: { raise: 0.6, call: 0.4 }, AJo: { raise: 0.4, call: 0.6 }, KQo: { raise: 0.5, call: 0.5 },
        },
      },
    },
  },
}

export const FALLBACK_POSTFLOP_DATA: PostflopDataset = {
  schemaVersion: 1,
  format: '6max-ring-100bb',
  textures: {
    'rainbow-high': { label: 'Rainbow A/K/Q-high disconnected' },
    'rainbow-paired-high': { label: 'Rainbow paired A/K-high' },
    'two-tone-middling': { label: 'Two-tone T/9/8-high with FD' },
    'two-tone-low-conn': { label: 'Two-tone low-connected' },
    'mono-mid': { label: 'Monotone middling' },
    'rainbow-low': { label: 'Rainbow low disconnected' },
  },
  matchup: {
    'BTN-vs-BB': {
      'rfi-call': {
        flop: {
          'rainbow-high': {
            advantage: { nut: 18, range: 6 },
            mdf: 0.6,
            sizings: [
              { size: '33%', freq: 0.78 },
              { size: '75%', freq: 0.08 },
              { size: 'check', freq: 0.14 },
            ],
            value: ['AA', 'KK', 'AKs', 'AKo', 'AQs', 'AQo', 'AJs'],
            bluff: ['KQs', 'T9s', '98s', '87s', '76s', '65s'],
            marginal: ['TT', '99', '88', '77', 'QJs', 'JTs'],
          },
          'rainbow-paired-high': {
            advantage: { nut: 22, range: 8 },
            mdf: 0.5,
            sizings: [
              { size: '33%', freq: 0.85 },
              { size: 'check', freq: 0.15 },
            ],
            value: ['KK', 'AA', 'KQs', 'KJs', 'QQ'],
            bluff: ['A5s', 'A4s', 'T9s', '98s'],
            marginal: ['QJs', 'JTs'],
          },
          'two-tone-middling': {
            advantage: { nut: 6, range: 2 },
            mdf: 0.62,
            sizings: [
              { size: '33%', freq: 0.45 },
              { size: '75%', freq: 0.25 },
              { size: 'check', freq: 0.3 },
            ],
            value: ['TT', '99', '88', 'ATs', 'T9s'],
            bluff: ['AhKh', 'AhQh', 'KhQh'],
            marginal: ['QJs', 'JTs'],
          },
          'two-tone-low-conn': {
            advantage: { nut: 4, range: 0 },
            mdf: 0.65,
            sizings: [
              { size: '33%', freq: 0.4 },
              { size: 'check', freq: 0.6 },
            ],
            value: ['77', '66', '55', '76s', '65s'],
            bluff: ['AhJh', 'KhQh'],
            marginal: ['A7s', 'A6s'],
          },
          'mono-mid': {
            advantage: { nut: 12, range: -2 },
            mdf: 0.68,
            sizings: [
              { size: '33%', freq: 0.5 },
              { size: '75%', freq: 0.05 },
              { size: 'check', freq: 0.45 },
            ],
            value: ['AhX', 'KhQh', 'KhJh'],
            bluff: ['AsKs', 'AsQs'],
            marginal: ['TT', '99', '88'],
          },
          'rainbow-low': {
            advantage: { nut: 6, range: 1 },
            mdf: 0.62,
            sizings: [
              { size: '33%', freq: 0.65 },
              { size: 'check', freq: 0.35 },
            ],
            value: ['AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88'],
            bluff: ['KQs', 'QJs', 'JTs', 'T9s'],
            marginal: ['AKo', 'AQo', 'AJo'],
          },
        },
        turn: {
          default: {
            advantage: { nut: 6, range: 2 },
            mdf: 0.55,
            sizings: [
              { size: '50%', freq: 0.45 },
              { size: 'check', freq: 0.55 },
            ],
            value: ['nut hands'],
            bluff: ['draws'],
            marginal: ['medium hands'],
          },
        },
        river: {
          default: {
            advantage: { nut: 6, range: 2 },
            mdf: 0.5,
            sizings: [
              { size: '75%', freq: 0.4 },
              { size: 'check', freq: 0.6 },
            ],
            value: ['nut hands', 'two pair+'],
            bluff: ['missed draws'],
            marginal: ['bluff-catchers'],
          },
        },
      },
    },
    default: {
      'rfi-call': {
        flop: {
          default: {
            advantage: { nut: 0, range: 0 },
            mdf: 0.6,
            sizings: [
              { size: '33%', freq: 0.55 },
              { size: 'check', freq: 0.45 },
            ],
            value: ['AA', 'KK', 'QQ', 'JJ', 'TT'],
            bluff: ['KQs', 'QJs', 'JTs', 'T9s'],
            marginal: ['AKo', 'AQo', 'AJo'],
          },
        },
      },
    },
  },
  exploits: {
    overfold: {
      label: 'Opponent overfolds vs c-bet',
      delta: 'Increase c-bet frequency by ~12% across boards. Add small-size bluffs (any backdoor).',
      evDelta: { gto: 0.42, exploit: 0.61, unit: 'bb' },
    },
    station: {
      label: 'Calling station',
      delta: 'Cut bluff frequency to ~30% of GTO. Increase value-bet sizing one tier.',
      evDelta: { gto: 0.42, exploit: 0.55, unit: 'bb' },
    },
    maniac: {
      label: 'Maniac (raises light)',
      delta: 'Tighten c-bets to ~50% of GTO; trap medium-strong hands by check-calling.',
      evDelta: { gto: 0.42, exploit: 0.49, unit: 'bb' },
    },
  },
}

let cachedPreflop: PreflopDataset | null = null
let cachedPostflop: PostflopDataset | null = null
let preflopPromise: Promise<PreflopDataset> | null = null
let postflopPromise: Promise<PostflopDataset> | null = null

export function setGtoDatasets(preflop?: PreflopDataset | null, postflop?: PostflopDataset | null): void {
  if (preflop) {
    cachedPreflop = preflop
    preflopPromise = Promise.resolve(preflop)
  }
  if (postflop) {
    cachedPostflop = postflop
    postflopPromise = Promise.resolve(postflop)
  }
}

export function clearGtoCache(): void {
  cachedPreflop = null
  cachedPostflop = null
  preflopPromise = null
  postflopPromise = null
}

export function getCachedDatasets(): { preflop: PreflopDataset; postflop: PostflopDataset } {
  return {
    preflop: cachedPreflop ?? FALLBACK_PREFLOP_DATA,
    postflop: cachedPostflop ?? FALLBACK_POSTFLOP_DATA,
  }
}

export async function loadPreflopData(): Promise<PreflopDataset> {
  if (cachedPreflop) return cachedPreflop
  if (!preflopPromise) {
    preflopPromise = (async () => {
      try {
        if (typeof fetch !== 'function') {
          cachedPreflop = FALLBACK_PREFLOP_DATA
          return cachedPreflop
        }
        const res = await fetch('/data/poker/preflop.json')
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json = (await res.json()) as PreflopDataset
        if (!json?.positions) throw new Error('Invalid preflop schema')
        cachedPreflop = json
        return json
      } catch {
        cachedPreflop = FALLBACK_PREFLOP_DATA
        return FALLBACK_PREFLOP_DATA
      }
    })()
  }
  return preflopPromise
}

export async function loadPostflopData(): Promise<PostflopDataset> {
  if (cachedPostflop) return cachedPostflop
  if (!postflopPromise) {
    postflopPromise = (async () => {
      try {
        if (typeof fetch !== 'function') {
          cachedPostflop = FALLBACK_POSTFLOP_DATA
          return cachedPostflop
        }
        const res = await fetch('/data/poker/postflop.json')
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json = (await res.json()) as PostflopDataset
        if (!json?.matchup) throw new Error('Invalid postflop schema')
        cachedPostflop = json
        return json
      } catch {
        cachedPostflop = FALLBACK_POSTFLOP_DATA
        return FALLBACK_POSTFLOP_DATA
      }
    })()
  }
  return postflopPromise
}

export async function loadGtoDatasets(): Promise<{
  preflop: PreflopDataset
  postflop: PostflopDataset
}> {
  const [preflop, postflop] = await Promise.all([loadPreflopData(), loadPostflopData()])
  return { preflop, postflop }
}

// ---------------------------------------------------------------------------
// Frequency Helpers & Preflop Lookup + Range Matrix Builder
// ---------------------------------------------------------------------------

export function normalizeFrequencies(raw: Partial<ActionFrequencies>): ActionFrequencies {
  const fold = Math.max(0, Number.isFinite(raw.fold) ? (raw.fold as number) : 0)
  const call = Math.max(0, Number.isFinite(raw.call) ? (raw.call as number) : 0)
  const raise = Math.max(0, Number.isFinite(raw.raise) ? (raw.raise as number) : 0)
  const total = fold + call + raise
  if (total <= 0) return { fold: 1, call: 0, raise: 0 }
  return {
    fold: round2(fold / total),
    call: round2(call / total),
    raise: round2(Math.max(0, 1 - round2(fold / total) - round2(call / total))),
  }
}

export function getAvailableScenarios(
  preflopData: PreflopDataset,
  position: PokerPosition,
): string[] {
  const posEntry = preflopData.positions?.[position]
  if (!posEntry) return []
  return Object.keys(posEntry).filter((key) => {
    const chart = posEntry[key]
    return Boolean(chart?.ranges && Object.keys(chart.ranges).length > 0)
  })
}

export function formatScenarioLabel(scenario: string): string {
  switch (scenario) {
    case 'rfi':
      return 'RFI (Open)'
    case 'vs-bb-3bet':
      return 'vs BB 3-Bet'
    case 'vs-btn-open':
      return 'BB Defense vs BTN'
    case 'vs-co-open':
      return 'BB Defense vs CO'
    case 'vs-mp-open':
      return 'BB Defense vs MP'
    case 'vs-utg-open':
      return 'BB Defense vs UTG'
    default:
      return scenario.replace(/-/g, ' ').toUpperCase()
  }
}

function preflopHandStrengthScore(code: string): number {
  const cell = gridCellForHand(code)
  if (!cell) return 0
  const isPair = code.length === 2
  const isSuited = code.endsWith('s')
  const rHi = 14 - Math.min(cell.row, cell.col)
  const rLo = 14 - Math.max(cell.row, cell.col)
  const gap = rHi - rLo
  if (isPair) return 0.52 + ((rHi - 2) / 12) * 0.48
  const base = ((rHi - 2) * 1.45 + (rLo - 2) * 0.75) / 26.4
  const suitBonus = isSuited ? 0.11 : 0
  const connBonus = gap <= 2 ? 0.06 : gap === 3 ? 0.03 : 0
  return Math.max(0.05, Math.min(0.95, base + suitBonus + connBonus))
}

export function applyPreflopExploit(
  base: ActionFrequencies,
  handCode: string,
  exploitMode: ExploitMode,
  facingAction: boolean,
): ActionFrequencies {
  if (exploitMode === 'balanced') return base
  const strength = preflopHandStrengthScore(handCode)
  let { fold, call, raise } = base

  if (exploitMode === 'overfold') {
    // Opponents fold too much -> steal / 3-bet / open wider
    const stealLift = facingAction ? 0.14 : 0.22
    const playable = strength >= 0.42
    if (playable || raise > 0 || call > 0) {
      const fromFold = Math.min(fold, stealLift * (playable ? 1 : 0.45))
      const fromCall = Math.min(call, facingAction ? 0.08 : 0.05)
      fold -= fromFold
      call -= fromCall
      raise += fromFold + fromCall
    }
  } else if (exploitMode === 'station') {
    // Calling stations rarely fold -> trim speculative/mixed opens & bluffs, keep premium value raising
    const isSpeculative = base.raise < 0.99 || strength < 0.72
    if (isSpeculative) {
      const cutRaise = raise * 0.45
      raise -= cutRaise
      if (facingAction && strength >= 0.48) {
        call += cutRaise * 0.65
        fold += cutRaise * 0.35
      } else {
        fold += cutRaise
      }
    } else if (strength >= 0.78) {
      const toRaise = Math.min(call, 0.25)
      call -= toRaise
      raise += toRaise
    }
  } else if (exploitMode === 'maniac') {
    // Maniacs 3-bet and pressure light -> trap medium-strong hands by calling more, trim light raises
    if (strength >= 0.55 && strength < 0.88) {
      const trapShift = Math.min(raise, 0.3)
      raise -= trapShift
      call += trapShift
    } else if (strength < 0.52) {
      const trim = raise * 0.5
      raise -= trim
      fold += trim
    }
    if (facingAction && strength >= 0.5) {
      const defendMore = Math.min(fold, 0.2)
      fold -= defendMore
      call += defendMore
    }
  }

  return normalizeFrequencies({ fold, call, raise })
}

export interface PreflopLookupResult {
  handCode: string
  position: PokerPosition
  scenario: string
  sizeLabel: string
  notes: string
  baseFrequencies: ActionFrequencies
  frequencies: ActionFrequencies
  inChart: boolean
}

export function lookupPreflopFrequencies(
  handCode: string,
  position: PokerPosition,
  scenario: string | undefined,
  preflopData: PreflopDataset = getCachedDatasets().preflop,
  exploitMode: ExploitMode = 'balanced',
): PreflopLookupResult {
  const available = getAvailableScenarios(preflopData, position)
  const resolvedScenario =
    scenario && preflopData.positions?.[position]?.[scenario]?.ranges
      ? scenario
      : available[0] ?? 'rfi'

  const chart = preflopData.positions?.[position]?.[resolvedScenario]
  const rawMix = chart?.ranges?.[handCode]
  const inChart = Boolean(rawMix)

  let baseFrequencies: ActionFrequencies
  if (!rawMix) {
    baseFrequencies = { fold: 1, call: 0, raise: 0 }
  } else {
    const raise = rawMix.raise ?? 0
    const call = rawMix.call ?? 0
    const explicitFold = rawMix.fold
    const fold = explicitFold !== undefined ? explicitFold : Math.max(0, 1 - raise - call)
    baseFrequencies = normalizeFrequencies({ fold, call, raise })
  }

  const facingAction = resolvedScenario !== 'rfi'
  const frequencies = applyPreflopExploit(baseFrequencies, handCode, exploitMode, facingAction)

  return {
    handCode,
    position,
    scenario: resolvedScenario,
    sizeLabel: chart?.size ?? (facingAction ? 'facing 2.5bb' : '2.5bb'),
    notes: chart?.notes ?? preflopData.notes ?? '',
    baseFrequencies,
    frequencies,
    inChart,
  }
}

export interface RangeMatrixCell {
  hand: string
  row: number
  col: number
  raise: number
  call: number
  fold: number
  dominant: 'raise' | 'call' | 'fold'
  inRange: boolean
  combos: number
}

export interface RangeMatrixSummary {
  raisePct: number
  callPct: number
  foldPct: number
  vpipPct: number
  totalCombos: number
}

export function buildRangeMatrix(
  preflopData: PreflopDataset,
  position: PokerPosition,
  scenario?: string,
  exploitMode: ExploitMode = 'balanced',
): {
  position: PokerPosition
  scenario: string
  sizeLabel: string
  notes: string
  cells: RangeMatrixCell[]
  summary: RangeMatrixSummary
} {
  const available = getAvailableScenarios(preflopData, position)
  const resolvedScenario =
    scenario && preflopData.positions?.[position]?.[scenario]?.ranges
      ? scenario
      : available[0] ?? 'rfi'
  const chart = preflopData.positions?.[position]?.[resolvedScenario]

  let raiseCombos = 0
  let callCombos = 0
  let foldCombos = 0
  let totalCombos = 0

  const cells: RangeMatrixCell[] = []
  for (let row = 0; row < 13; row++) {
    for (let col = 0; col < 13; col++) {
      const hand = handCodeAt(row, col)
      const lookup = lookupPreflopFrequencies(hand, position, resolvedScenario, preflopData, exploitMode)
      const { raise, call, fold } = lookup.frequencies
      const dominant: 'raise' | 'call' | 'fold' =
        raise >= call && raise >= fold ? 'raise' : call >= fold ? 'call' : 'fold'
      const combos = combosForHandCode(hand)
      raiseCombos += combos * raise
      callCombos += combos * call
      foldCombos += combos * fold
      totalCombos += combos
      cells.push({
        hand,
        row,
        col,
        raise,
        call,
        fold,
        dominant,
        inRange: raise + call >= 0.05,
        combos,
      })
    }
  }

  const safeTotal = totalCombos || 1326
  const raisePct = round2((raiseCombos / safeTotal) * 100)
  const callPct = round2((callCombos / safeTotal) * 100)
  const foldPct = round2((foldCombos / safeTotal) * 100)

  return {
    position,
    scenario: resolvedScenario,
    sizeLabel: chart?.size ?? '2.5bb',
    notes: chart?.notes ?? '',
    cells,
    summary: {
      raisePct,
      callPct,
      foldPct,
      vpipPct: round2(raisePct + callPct),
      totalCombos,
    },
  }
}

// ---------------------------------------------------------------------------
// Postflop Chart Lookup
// ---------------------------------------------------------------------------

export interface PostflopLookupResult {
  matchup: string
  street: 'flop' | 'turn' | 'river'
  texture: BoardTextureInfo
  node: PostflopChartNode
  usedFallback: boolean
}

export function lookupPostflopNode(
  board: readonly CardInput[],
  street: 'flop' | 'turn' | 'river',
  matchup = 'BTN-vs-BB',
  postflopData: PostflopDataset = getCachedDatasets().postflop,
): PostflopLookupResult | null {
  const texture = classifyBoardTexture(board)
  if (!texture) return null

  const matchupEntry =
    postflopData.matchup?.[matchup] ??
    postflopData.matchup?.['BTN-vs-BB'] ??
    postflopData.matchup?.default
  const actionBucket = matchupEntry?.['rfi-call']
  const streetBucket = actionBucket?.[street] ?? postflopData.matchup?.['BTN-vs-BB']?.['rfi-call']?.[street]

  let node =
    streetBucket?.[texture.bucketKey] ??
    streetBucket?.default ??
    postflopData.matchup?.['BTN-vs-BB']?.['rfi-call']?.flop?.[texture.bucketKey] ??
    postflopData.matchup?.default?.['rfi-call']?.flop?.default

  let usedFallback = false
  if (!streetBucket?.[texture.bucketKey]) {
    usedFallback = true
  }
  if (!node) {
    usedFallback = true
    node = FALLBACK_POSTFLOP_DATA.matchup.default['rfi-call'].flop!.default
  }

  return {
    matchup: postflopData.matchup?.[matchup] ? matchup : 'BTN-vs-BB',
    street,
    texture,
    node,
    usedFallback,
  }
}

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32 + FNV-1a) & Fast 7-Card Hand Evaluator
// ---------------------------------------------------------------------------

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export function createMulberry32(seed: number | string): () => number {
  let state = typeof seed === 'number' ? seed >>> 0 : fnv1a32(seed)
  if (state === 0) state = 0x9e3779b9
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function cardCodeToInt(code: string): number {
  const rankIdx = RANK_TO_VAL[code[0]] - 2 // 0..12
  const suitIdx = SUIT_TO_INT[code[1] as PokerSuitShort] // 0..3
  return suitIdx * 13 + rankIdx
}

function findStraightHigh(rankMask: number): number {
  // rankMask uses bits 0..12 for 2..A
  for (let hi = 12; hi >= 4; hi--) {
    const windowMask = 0x1f << (hi - 4)
    if ((rankMask & windowMask) === windowMask) return hi + 2
  }
  // Wheel straight: A-2-3-4-5 -> bit 12 and bits 0..3
  if ((rankMask & 0x100f) === 0x100f) return 5
  return 0
}

function packScore(cat: number, r0 = 0, r1 = 0, r2 = 0, r3 = 0, r4 = 0): number {
  return (cat << 20) | (r0 << 16) | (r1 << 12) | (r2 << 8) | (r3 << 4) | r4
}

/**
 * Fast exact 5-to-7-card poker hand evaluator returning a monotonically ordered
 * 24-bit integer rank (higher always beats lower; ties have equal scores).
 */
export function evaluateCardsFast(cardInts: readonly number[]): number {
  const rankCounts = new Uint8Array(13)
  const suitMasks = new Int32Array(4)
  const suitCounts = new Uint8Array(4)
  let allRankMask = 0

  for (let i = 0; i < cardInts.length; i++) {
    const c = cardInts[i]
    const r = c % 13
    const s = (c - r) / 13
    rankCounts[r] += 1
    suitCounts[s] += 1
    suitMasks[s] |= 1 << r
    allRankMask |= 1 << r
  }

  // Check Flush / Straight Flush
  let flushSuit = -1
  for (let s = 0; s < 4; s++) {
    if (suitCounts[s] >= 5) {
      flushSuit = s
      break
    }
  }
  if (flushSuit !== -1) {
    const sfHigh = findStraightHigh(suitMasks[flushSuit])
    if (sfHigh > 0) return packScore(8, sfHigh)
  }

  // Categorize rank multiplicities
  let quad = -1
  let trips1 = -1
  let trips2 = -1
  let pair1 = -1
  let pair2 = -1

  for (let r = 12; r >= 0; r--) {
    const cnt = rankCounts[r]
    if (cnt === 4) {
      quad = r
    } else if (cnt === 3) {
      if (trips1 === -1) trips1 = r
      else if (trips2 === -1) trips2 = r
    } else if (cnt === 2) {
      if (pair1 === -1) pair1 = r
      else if (pair2 === -1) pair2 = r
    }
  }

  // Four of a Kind
  if (quad !== -1) {
    let kicker = 0
    for (let r = 12; r >= 0; r--) {
      if (r !== quad && rankCounts[r] > 0) {
        kicker = r
        break
      }
    }
    return packScore(7, quad, kicker)
  }

  // Full House
  if (trips1 !== -1 && (trips2 !== -1 || pair1 !== -1)) {
    const fullPair = trips2 !== -1 ? Math.max(trips2, pair1) : pair1
    return packScore(6, trips1, fullPair)
  }

  // Flush
  if (flushSuit !== -1) {
    const mask = suitMasks[flushSuit]
    const top5: number[] = []
    for (let r = 12; r >= 0 && top5.length < 5; r--) {
      if ((mask & (1 << r)) !== 0) top5.push(r)
    }
    return packScore(5, top5[0] ?? 0, top5[1] ?? 0, top5[2] ?? 0, top5[3] ?? 0, top5[4] ?? 0)
  }

  // Straight
  const straightHigh = findStraightHigh(allRankMask)
  if (straightHigh > 0) return packScore(4, straightHigh)

  // Three of a Kind
  if (trips1 !== -1) {
    const kickers: number[] = []
    for (let r = 12; r >= 0 && kickers.length < 2; r--) {
      if (r !== trips1 && rankCounts[r] > 0) kickers.push(r)
    }
    return packScore(3, trips1, kickers[0] ?? 0, kickers[1] ?? 0)
  }

  // Two Pair
  if (pair1 !== -1 && pair2 !== -1) {
    let kicker = 0
    for (let r = 12; r >= 0; r--) {
      if (r !== pair1 && r !== pair2 && rankCounts[r] > 0) {
        kicker = r
        break
      }
    }
    return packScore(2, pair1, pair2, kicker)
  }

  // One Pair
  if (pair1 !== -1) {
    const kickers: number[] = []
    for (let r = 12; r >= 0 && kickers.length < 3; r--) {
      if (r !== pair1 && rankCounts[r] > 0) kickers.push(r)
    }
    return packScore(1, pair1, kickers[0] ?? 0, kickers[1] ?? 0, kickers[2] ?? 0)
  }

  // High Card
  const top5: number[] = []
  for (let r = 12; r >= 0 && top5.length < 5; r--) {
    if (rankCounts[r] > 0) top5.push(r)
  }
  return packScore(0, top5[0] ?? 0, top5[1] ?? 0, top5[2] ?? 0, top5[3] ?? 0, top5[4] ?? 0)
}

const HAND_CATEGORY_NAMES = [
  'High Card',
  'One Pair',
  'Two Pair',
  'Three of a Kind',
  'Straight',
  'Flush',
  'Full House',
  'Four of a Kind',
  'Straight Flush',
] as const

export interface EquityEstimate {
  equity: number
  winPct: number
  tiePct: number
  samples: number
  seed: string
  handCategory: string
  madeStrengthTier: number
}

export interface MonteCarloEquityInput {
  hero: readonly CardInput[]
  board?: readonly CardInput[]
  opponents?: number
  samples?: number
  seed?: string
}

/**
 * Deterministic seeded Monte Carlo equity simulator (default 300 iterations).
 * Uses Mulberry32 seeded by cards + explicit seed (fully deterministic).
 */
export function estimateMonteCarloEquity({
  hero,
  board = [],
  opponents = 1,
  samples = 300,
  seed,
}: MonteCarloEquityInput): EquityEstimate {
  const heroCodes = hero.map(normalizeCardCode).filter((c): c is string => c !== null)
  const boardCodes = board.map(normalizeCardCode).filter((c): c is string => c !== null).slice(0, 5)

  const resolvedSeed = seed ?? `eq:${heroCodes.join('')}|${boardCodes.join('')}|opp:${opponents}|n:${samples}`

  if (heroCodes.length < 2) {
    return {
      equity: 0,
      winPct: 0,
      tiePct: 0,
      samples: 0,
      seed: resolvedSeed,
      handCategory: 'Unassigned',
      madeStrengthTier: 0,
    }
  }

  const heroInts = heroCodes.slice(0, 2).map(cardCodeToInt)
  const boardInts = boardCodes.map(cardCodeToInt)
  const dead = new Set<number>([...heroInts, ...boardInts])

  const remainingDeck: number[] = []
  for (let c = 0; c < 52; c++) {
    if (!dead.has(c)) remainingDeck.push(c)
  }

  const oppCount = Math.max(1, Math.min(8, Math.floor(opponents)))
  const iterCount = Math.max(50, Math.min(1000, Math.floor(samples)))
  const boardNeed = Math.max(0, 5 - boardInts.length)
  const cardsNeeded = boardNeed + oppCount * 2

  const currentScore =
    heroInts.length + boardInts.length >= 5
      ? evaluateCardsFast([...heroInts, ...boardInts])
      : 0
  const currentCategoryIdx =
    heroInts.length + boardInts.length >= 5
      ? Math.min(8, Math.max(0, currentScore >> 20))
      : heroInts[0] % 13 === heroInts[1] % 13
        ? 1
        : 0

  if (cardsNeeded > remainingDeck.length) {
    return {
      equity: 0.5,
      winPct: 50,
      tiePct: 0,
      samples: 0,
      seed: resolvedSeed,
      handCategory: HAND_CATEGORY_NAMES[currentCategoryIdx],
      madeStrengthTier: currentCategoryIdx,
    }
  }

  const rng = createMulberry32(resolvedSeed)
  const deck = remainingDeck.slice()
  const deckLen = deck.length
  const runBoard = new Array<number>(5)
  const heroHand = new Array<number>(7)
  const oppHand = new Array<number>(7)

  let wins = 0
  let ties = 0
  let equitySum = 0

  for (let iter = 0; iter < iterCount; iter++) {
    // Partial Fisher-Yates shuffle for only cardsNeeded elements
    for (let k = 0; k < cardsNeeded; k++) {
      const swapIdx = k + Math.floor(rng() * (deckLen - k))
      const tmp = deck[k]
      deck[k] = deck[swapIdx]
      deck[swapIdx] = tmp
    }

    let cursor = 0
    for (let b = 0; b < boardInts.length; b++) runBoard[b] = boardInts[b]
    for (let b = boardInts.length; b < 5; b++) runBoard[b] = deck[cursor++]

    heroHand[0] = heroInts[0]
    heroHand[1] = heroInts[1]
    for (let b = 0; b < 5; b++) heroHand[2 + b] = runBoard[b]
    const heroScore = evaluateCardsFast(heroHand)

    let beaten = false
    let tieCount = 0
    for (let o = 0; o < oppCount; o++) {
      oppHand[0] = deck[cursor++]
      oppHand[1] = deck[cursor++]
      for (let b = 0; b < 5; b++) oppHand[2 + b] = runBoard[b]
      const oppScore = evaluateCardsFast(oppHand)
      if (oppScore > heroScore) {
        beaten = true
        break
      }
      if (oppScore === heroScore) tieCount += 1
    }

    if (!beaten) {
      if (tieCount === 0) {
        wins += 1
        equitySum += 1
      } else {
        ties += 1
        equitySum += 1 / (tieCount + 1)
      }
    }
  }

  const equity = equitySum / iterCount
  return {
    equity: round2(equity * 1000) / 1000,
    winPct: round2((wins / iterCount) * 100),
    tiePct: round2((ties / iterCount) * 100),
    samples: iterCount,
    seed: resolvedSeed,
    handCategory:
      heroInts.length + boardInts.length >= 5
        ? HAND_CATEGORY_NAMES[currentCategoryIdx]
        : heroInts[0] % 13 === heroInts[1] % 13
          ? 'Pocket Pair'
          : 'Unpaired Preflop',
    madeStrengthTier: currentCategoryIdx,
  }
}

// ---------------------------------------------------------------------------
// Live Street-by-Street GTO Coach
// ---------------------------------------------------------------------------

export interface CoachInput {
  hero: readonly CardInput[]
  board: readonly CardInput[]
  street: GtoStreet
  position: PokerPosition
  pot: number
  toCall: number
  effectiveStack: number
  bigBlind: number
  opponents: number
  exploitMode: ExploitMode
  scenario?: string
  matchup?: string
  seed?: string
  samples?: number
}

export interface GtoAdvice {
  street: GtoStreet
  handCode: string
  position: PokerPosition
  scenario: string
  exploitMode: ExploitMode
  frequencies: ActionFrequencies
  recommendedAction: HeroActionType
  sizingAdvice: string
  potOdds: number
  potOddsPct: number
  spr: number
  mdf: number
  equity: EquityEstimate
  evDeltaBb: number
  texture: BoardTextureInfo | null
  handBucket: 'value' | 'bluff' | 'marginal' | 'draw' | 'air'
  rationale: string
  exploitNote: string | null
}

function detectDrawOnBoard(heroCodes: readonly string[], boardCodes: readonly string[]): boolean {
  if (boardCodes.length < 3 || boardCodes.length >= 5) return false
  const all = [...heroCodes, ...boardCodes]
  const suitCounts: Record<string, number> = {}
  const ranks = new Set<number>()
  for (const c of all) {
    suitCounts[c[1]] = (suitCounts[c[1]] ?? 0) + 1
    ranks.add(RANK_TO_VAL[c[0]])
  }
  const hasFlushDraw = Object.values(suitCounts).some((cnt) => cnt === 4)
  if (hasFlushDraw) return true

  // Check 4-card straight draw (OESD or gutshot)
  const vals = Array.from(ranks)
  if (ranks.has(14)) vals.push(1)
  for (let start = 1; start <= 10; start++) {
    let hit = 0
    for (let k = start; k < start + 5; k++) {
      if (vals.includes(k)) hit += 1
    }
    if (hit === 4) return true
  }
  return false
}

function pickRecommendedAction(freq: ActionFrequencies, toCall: number): HeroActionType {
  if (toCall <= 0) {
    return freq.raise >= freq.call ? 'raise' : 'check'
  }
  if (freq.raise >= freq.call && freq.raise >= freq.fold) return 'raise'
  if (freq.call >= freq.fold) return 'call'
  return 'fold'
}

export function getGtoAdvice(
  input: CoachInput,
  datasets: { preflop?: PreflopDataset; postflop?: PostflopDataset } = {},
): GtoAdvice {
  const cached = getCachedDatasets()
  const preflopData = datasets.preflop ?? cached.preflop
  const postflopData = datasets.postflop ?? cached.postflop

  const heroCodes = input.hero.map(normalizeCardCode).filter((c): c is string => c !== null)
  const boardCodes = input.board.map(normalizeCardCode).filter((c): c is string => c !== null)
  const handCode = heroCodes.length >= 2 ? canonicalizeHand(heroCodes[0], heroCodes[1]) ?? '72o' : '72o'

  const safePot = Math.max(1, input.pot)
  const safeCall = Math.max(0, input.toCall)
  const safeBb = Math.max(1, input.bigBlind)
  const potOdds = safeCall > 0 ? safeCall / (safePot + safeCall) : 0
  const potOddsPct = round2(potOdds * 100)
  const spr = round2(Math.max(0, input.effectiveStack) / safePot)
  const mdf = safeCall > 0 ? round2(safePot / (safePot + safeCall)) : 1

  const equity = estimateMonteCarloEquity({
    hero: heroCodes,
    board: boardCodes,
    opponents: Math.max(1, input.opponents),
    samples: input.samples ?? 300,
    seed: input.seed,
  })

  const exploitSpec =
    input.exploitMode !== 'balanced' ? postflopData.exploits?.[input.exploitMode] ?? null : null

  // ---- PREFLOP BRANCH ----
  if (input.street === 'preflop' || boardCodes.length < 3) {
    const inferredScenario =
      input.scenario ??
      (input.position === 'BB'
        ? 'vs-btn-open'
        : safeCall > safeBb * 2.5 && input.position === 'BTN'
          ? 'vs-bb-3bet'
          : 'rfi')

    const pre = lookupPreflopFrequencies(
      handCode,
      input.position,
      inferredScenario,
      preflopData,
      input.exploitMode,
    )

    // Never recommend folding when checking is free
    const adjustedFreq =
      safeCall <= 0 && pre.frequencies.fold > 0
        ? normalizeFrequencies({
            fold: 0,
            call: pre.frequencies.call + pre.frequencies.fold,
            raise: pre.frequencies.raise,
          })
        : pre.frequencies

    const recommendedAction = pickRecommendedAction(adjustedFreq, safeCall)
    const handBucket: GtoAdvice['handBucket'] =
      adjustedFreq.raise >= 0.65
        ? 'value'
        : adjustedFreq.call >= 0.45
          ? 'marginal'
          : adjustedFreq.raise >= 0.2
            ? 'bluff'
            : 'air'

    const baseEvBb = round2((equity.equity - potOdds) * (safePot / safeBb) * 0.45)
    const exploitLiftBb =
      exploitSpec?.evDelta ? round2(exploitSpec.evDelta.exploit - exploitSpec.evDelta.gto) : 0
    const evDeltaBb = round2(baseEvBb + (input.exploitMode === 'balanced' ? 0 : exploitLiftBb))

    const sizingAdvice =
      recommendedAction === 'raise'
        ? `${pre.sizeLabel.toUpperCase()} (${input.position} ${formatScenarioLabel(pre.scenario)})`
        : recommendedAction === 'call'
          ? `Call ${round2(safeCall / safeBb)} BB (${potOddsPct}% pot odds)`
          : recommendedAction === 'check'
            ? 'Check option'
            : 'Fold preflop'

    const exploitNote =
      input.exploitMode === 'overfold'
        ? 'Overfold exploit: widened open/steal range to punish excessive preflop folds.'
        : input.exploitMode === 'station'
          ? 'Station exploit: trimmed speculative bluffs and prioritized high-card value raises.'
          : input.exploitMode === 'maniac'
            ? 'Maniac exploit: mixed traps and wider calls to let aggressive opponents over-bluff.'
            : null

    const rationale =
      `${handCode} from ${input.position} (${formatScenarioLabel(pre.scenario)}): ` +
      `${Math.round(adjustedFreq.raise * 100)}% Raise / ${Math.round(adjustedFreq.call * 100)}% ${safeCall > 0 ? 'Call' : 'Check'} / ${Math.round(adjustedFreq.fold * 100)}% Fold. ` +
      `Est. ${round2(equity.equity * 100)}% equity vs ${Math.max(1, input.opponents)} opp${input.opponents === 1 ? '' : 's'} at ${spr} SPR.` +
      (exploitNote ? ` ${exploitNote}` : '')

    return {
      street: 'preflop',
      handCode,
      position: input.position,
      scenario: pre.scenario,
      exploitMode: input.exploitMode,
      frequencies: adjustedFreq,
      recommendedAction,
      sizingAdvice,
      potOdds: round2(potOdds * 1000) / 1000,
      potOddsPct,
      spr,
      mdf,
      equity,
      evDeltaBb,
      texture: null,
      handBucket,
      rationale,
      exploitNote,
    }
  }

  // ---- POSTFLOP BRANCH (FLOP / TURN / RIVER) ----
  const postStreet: 'flop' | 'turn' | 'river' =
    input.street === 'flop' || input.street === 'turn' || input.street === 'river'
      ? input.street
      : boardCodes.length === 3
        ? 'flop'
        : boardCodes.length === 4
          ? 'turn'
          : 'river'

  const postLookup = lookupPostflopNode(boardCodes, postStreet, input.matchup ?? 'BTN-vs-BB', postflopData)
  const texture = postLookup?.texture ?? classifyBoardTexture(boardCodes)
  const node = postLookup?.node ?? FALLBACK_POSTFLOP_DATA.matchup.default['rfi-call'].flop!.default

  const chartCheckFreq =
    node.sizings.find((s) => s.size.toLowerCase() === 'check')?.freq ?? 0.4
  const chartBetFreq = Math.max(0.05, Math.min(0.95, 1 - chartCheckFreq))
  const primaryBetSize =
    node.sizings
      .filter((s) => s.size.toLowerCase() !== 'check')
      .sort((a, b) => b.freq - a.freq)[0]?.size ?? '50%'

  const hasDraw = detectDrawOnBoard(heroCodes, boardCodes)
  const eq = equity.equity
  const madeTier = equity.madeStrengthTier

  // Classify Hero's hand into Value / Marginal / Draw / Bluff / Air
  const inChartValue = Boolean(node.value?.includes(handCode))
  const inChartBluff = Boolean(node.bluff?.includes(handCode))
  let handBucket: GtoAdvice['handBucket']
  if (madeTier >= 2 || (madeTier >= 1 && eq >= 0.66) || (inChartValue && madeTier >= 1 && eq >= 0.56)) {
    handBucket = 'value'
  } else if (madeTier === 1) {
    handBucket = 'marginal'
  } else if (hasDraw && postStreet !== 'river') {
    handBucket = 'draw'
  } else if (inChartBluff || (eq >= 0.32 && postStreet === 'flop')) {
    handBucket = 'bluff'
  } else {
    handBucket = 'air'
  }

  let fold = 0
  let call = 0
  let raise = 0

  if (safeCall <= 0) {
    // Checked to hero: mix between Check (call slot) and Bet (raise slot)
    if (handBucket === 'value') {
      raise = Math.min(0.95, Math.max(0.68, chartBetFreq + 0.22))
      call = 1 - raise
    } else if (handBucket === 'draw') {
      raise = Math.min(0.75, Math.max(0.35, chartBetFreq * 0.9))
      call = 1 - raise
    } else if (handBucket === 'marginal') {
      raise = Math.min(0.45, chartBetFreq * 0.48)
      call = 1 - raise
    } else if (handBucket === 'bluff') {
      raise = Math.min(0.6, chartBetFreq * 0.72)
      call = 1 - raise
    } else {
      raise = Math.min(0.28, chartBetFreq * 0.35)
      call = 1 - raise
    }

    // Apply postflop exploit deltas when checked to hero
    if (input.exploitMode === 'overfold') {
      const boost = handBucket === 'value' ? 0.08 : 0.18
      raise = Math.min(0.96, raise + boost)
      call = Math.max(0.04, 1 - raise)
    } else if (input.exploitMode === 'station') {
      if (handBucket === 'bluff' || handBucket === 'air') {
        raise = round2(raise * 0.3)
        call = 1 - raise
      } else if (handBucket === 'value') {
        raise = Math.min(0.96, raise + 0.14)
        call = Math.max(0.04, 1 - raise)
      } else if (handBucket === 'marginal' && eq >= 0.58) {
        raise = Math.min(0.78, raise + 0.08)
        call = Math.max(0.22, 1 - raise)
      }
    } else if (input.exploitMode === 'maniac') {
      // Tighten c-bets ~50% of GTO and trap medium-strong hands by checking
      raise = round2(raise * 0.52)
      call = 1 - raise
    }
  } else {
    // Facing a bet: compare equity vs potOdds and MDF
    const edge = eq - potOdds
    if (handBucket === 'value' && edge >= 0.18) {
      raise = Math.min(0.8, 0.42 + edge)
      call = Math.max(0.18, 1 - raise)
      fold = 0
    } else if (edge >= 0.04 || (handBucket === 'draw' && edge >= -0.06)) {
      raise = handBucket === 'draw' ? 0.24 : 0.12
      call = Math.max(0.55, 1 - raise - 0.05)
      fold = Math.max(0, 1 - raise - call)
    } else if (edge >= -0.09) {
      raise = handBucket === 'bluff' ? 0.12 : 0.05
      call = Math.max(0.25, Math.min(0.6, node.mdf ?? mdf))
      fold = Math.max(0, 1 - raise - call)
    } else {
      raise = handBucket === 'bluff' ? 0.08 : 0.02
      call = Math.max(0.04, Math.min(0.22, eq * 0.5))
      fold = Math.max(0, 1 - raise - call)
    }

    // Apply postflop exploit deltas when facing a bet
    if (input.exploitMode === 'overfold') {
      // Light bluff-raises gain extra fold equity
      const addRaise = handBucket === 'value' ? 0.08 : 0.16
      const fromFold = Math.min(fold, addRaise)
      const fromCall = Math.min(call, Math.max(0, addRaise - fromFold))
      fold -= fromFold
      call -= fromCall
      raise += fromFold + fromCall
    } else if (input.exploitMode === 'station') {
      // Station rarely bluffs and never folds to bluff raises -> cut bluff raises, tighten calls with weak hands
      if (handBucket === 'bluff' || handBucket === 'air') {
        fold += raise * 0.75 + call * 0.35
        raise *= 0.25
        call *= 0.65
      } else if (handBucket === 'value') {
        const shift = Math.min(call, 0.2)
        call -= shift
        raise += shift
      }
    } else if (input.exploitMode === 'maniac') {
      // Maniac bluffs wide -> call down wider, trap strong hands instead of inflating unnecessarily
      if (handBucket === 'value') {
        const trap = Math.min(raise, 0.26)
        raise -= trap
        call += trap
      } else if (handBucket === 'marginal' || handBucket === 'draw' || eq >= potOdds * 0.72) {
        const defend = Math.min(fold, 0.26)
        fold -= defend
        call += defend
      }
    }
  }

  const frequencies = normalizeFrequencies({ fold, call, raise })
  const recommendedAction = pickRecommendedAction(frequencies, safeCall)

  const sizingAdvice =
    recommendedAction === 'raise'
      ? input.exploitMode === 'station' && handBucket === 'value'
        ? `${primaryBetSize === '33%' ? '66%' : '100%'} Pot (Value Tier Up)`
        : safeCall > 0
          ? `Raise ~2.7x (${primaryBetSize} pot leverage)`
          : `Bet ${primaryBetSize} Pot`
      : recommendedAction === 'call'
        ? `Call ${round2(safeCall / safeBb)} BB (Need ${potOddsPct}% eq)`
        : recommendedAction === 'check'
          ? input.exploitMode === 'maniac' && handBucket === 'value'
            ? 'Check-Trap (Induce Bluffs)'
            : 'Check Back / Pot Control'
          : 'Fold (Below Pot Odds)'

  const gtoEvBb = round2((eq - potOdds) * (safePot / safeBb) * 0.55)
  const exploitBonusBb =
    exploitSpec?.evDelta ? round2(exploitSpec.evDelta.exploit - exploitSpec.evDelta.gto) : 0
  const evDeltaBb = round2(gtoEvBb + (input.exploitMode === 'balanced' ? 0 : exploitBonusBb))

  const exploitNote = exploitSpec ? `${exploitSpec.label}: ${exploitSpec.delta}` : null
  const texLabel = texture?.label ?? 'Standard Texture'
  const rationale =
    `${postStreet.toUpperCase()} on ${texLabel} (${handBucket.toUpperCase()} · ${equity.handCategory}): ` +
    `${round2(eq * 100)}% equity` +
    (safeCall > 0 ? ` vs ${potOddsPct}% pot odds (MDF ${Math.round((node.mdf ?? mdf) * 100)}%). ` : ` at ${spr} SPR. `) +
    `Recommended: ${recommendedAction.toUpperCase()} (${sizingAdvice}).` +
    (exploitNote ? ` ${exploitNote}` : '')

  return {
    street: postStreet,
    handCode,
    position: input.position,
    scenario: `${postLookup?.matchup ?? 'BTN-vs-BB'} · ${texture?.bucketKey ?? 'default'}`,
    exploitMode: input.exploitMode,
    frequencies,
    recommendedAction,
    sizingAdvice,
    potOdds: round2(potOdds * 1000) / 1000,
    potOddsPct,
    spr,
    mdf: round2((node.mdf ?? mdf) * 100) / 100,
    equity,
    evDeltaBb,
    texture,
    handBucket,
    rationale,
    exploitNote,
  }
}

// ---------------------------------------------------------------------------
// Decision Grader & Hand History Recorder
// ---------------------------------------------------------------------------

export interface DecisionGrade {
  grade: DecisionGradeTier
  chosenAction: HeroActionType
  recommendedAction: HeroActionType
  chosenFreq: number
  bestFreq: number
  evLossBb: number
  accuracyScore: number
  summary: string
}

export interface GradedDecisionEntry {
  street: GtoStreet
  action: HeroActionType
  grade: DecisionGradeTier
  evLossBb: number
  accuracyScore: number
  recommendedAction: HeroActionType
  frequencies: ActionFrequencies
  sizingAdvice: string
  rationale: string
  equityPct: number
  potOddsPct: number
  pot: number
  toCall: number
  boardCodes: string[]
  timestamp: number
}

export interface HandHistoryRecord {
  id: string
  handNumber: number
  timestamp: number
  heroCards: string[]
  heroHandCode: string
  position: PokerPosition
  exploitMode: ExploitMode
  finalBoard: string[]
  pot: number
  heroNet: number
  outcome: 'win' | 'loss' | 'fold'
  decisions: GradedDecisionEntry[]
  averageAccuracy: number
  totalEvLossBb: number
}

export interface SessionGradeSummary {
  totalDecisions: number
  accuracyPct: number
  totalEvLossBb: number
  counts: Record<DecisionGradeTier, number>
}

export function gradeDecision(
  actionInput: HeroActionType | 'check-call',
  advice: GtoAdvice,
  potBb = 10,
  toCall = 0,
): DecisionGrade {
  const chosenAction: HeroActionType =
    actionInput === 'check-call' ? (toCall > 0 ? 'call' : 'check') : actionInput

  const chosenFreq =
    chosenAction === 'fold'
      ? advice.frequencies.fold
      : chosenAction === 'raise'
        ? advice.frequencies.raise
        : advice.frequencies.call

  const bestFreq = Math.max(
    advice.frequencies.fold,
    advice.frequencies.call,
    advice.frequencies.raise,
  )
  const freqGap = Math.max(0, bestFreq - chosenFreq)
  const scalePot = Math.max(2, potBb)

  let grade: DecisionGradeTier
  if (chosenAction === 'fold' && toCall <= 0 && advice.potOdds === 0) {
    grade = 'Blunder'
  } else if (chosenAction === advice.recommendedAction || chosenFreq >= 0.45 || freqGap <= 0.1) {
    grade = 'Optimal'
  } else if (chosenFreq >= 0.2 || freqGap <= 0.32) {
    grade = 'Acceptable'
  } else if (chosenFreq >= 0.08 || freqGap <= 0.55) {
    grade = 'Inaccuracy'
  } else {
    grade = 'Blunder'
  }

  const evLossBb =
    grade === 'Optimal'
      ? 0
      : round2(
          Math.max(
            0.05,
            freqGap * scalePot * (grade === 'Blunder' ? 0.34 : grade === 'Inaccuracy' ? 0.2 : 0.09),
          ),
        )

  const accuracyScore =
    grade === 'Optimal'
      ? 100
      : grade === 'Acceptable'
        ? Math.round(78 + Math.max(0, 1 - freqGap) * 16)
        : grade === 'Inaccuracy'
          ? Math.round(45 + Math.max(0, 1 - freqGap) * 25)
          : Math.max(5, Math.round(chosenFreq * 100))

  const summary =
    grade === 'Optimal'
      ? `Optimal ${chosenAction.toUpperCase()} (${Math.round(chosenFreq * 100)}% GTO freq).`
      : `${grade}: chose ${chosenAction.toUpperCase()} (${Math.round(chosenFreq * 100)}%) instead of ${advice.recommendedAction.toUpperCase()} (${Math.round(bestFreq * 100)}%) · -${evLossBb} BB.`

  return {
    grade,
    chosenAction,
    recommendedAction: advice.recommendedAction,
    chosenFreq: round2(chosenFreq),
    bestFreq: round2(bestFreq),
    evLossBb,
    accuracyScore,
    summary,
  }
}

export function summarizeSessionGrades(
  records: readonly HandHistoryRecord[],
  inProgressDecisions: readonly GradedDecisionEntry[] = [],
): SessionGradeSummary {
  const allDecisions: GradedDecisionEntry[] = [
    ...inProgressDecisions,
    ...records.flatMap((r) => r.decisions),
  ]
  const counts: Record<DecisionGradeTier, number> = {
    Optimal: 0,
    Acceptable: 0,
    Inaccuracy: 0,
    Blunder: 0,
  }
  if (allDecisions.length === 0) {
    return { totalDecisions: 0, accuracyPct: 100, totalEvLossBb: 0, counts }
  }

  let accSum = 0
  let evLossSum = 0
  for (const d of allDecisions) {
    counts[d.grade] += 1
    accSum += d.accuracyScore
    evLossSum += d.evLossBb
  }

  return {
    totalDecisions: allDecisions.length,
    accuracyPct: round2(accSum / allDecisions.length),
    totalEvLossBb: round2(evLossSum),
    counts,
  }
}

// ---------------------------------------------------------------------------
// Malmuth-Harville ICM Tournament Equity Calculator (2–9 Players)
// ---------------------------------------------------------------------------

export interface IcmPlayerResult {
  index: number
  stack: number
  chipPct: number
  icmPct: number
  icmEquity: number
  chipEvEquity: number
  icmDiff: number
  icmDiffPct: number
}

export interface IcmCalculation {
  totalChips: number
  totalPrizePool: number
  players: IcmPlayerResult[]
}

export interface IcmPreset {
  id: string
  label: string
  stacks: number[]
  payouts: number[]
}

export const ICM_PRESETS: readonly IcmPreset[] = [
  {
    id: '3-max-spin',
    label: '3-Max Spin',
    stacks: [850, 450, 200],
    payouts: [1050, 450],
  },
  {
    id: '6-max-sng',
    label: '6-Max SNG',
    stacks: [1800, 1300, 1100, 800, 600, 400],
    payouts: [1950, 1050],
  },
  {
    id: 'final-table-6',
    label: 'Final Table 6',
    stacks: [3200, 2400, 1800, 1200, 900, 500],
    payouts: [4000, 2500, 1700, 1000, 800],
  },
] as const

/**
 * Exact Malmuth-Harville ICM equity calculation for 2–9 players.
 * Uses exact subset DP over remaining player bitmasks (O(n * 2^n), max 4,608 ops for 9 players).
 */
export function calculateIcm(
  rawStacks: readonly number[],
  rawPayouts: readonly number[],
): IcmCalculation {
  const clampedStacks = rawStacks.slice(0, 9).map((s) => (Number.isFinite(s) && s > 0 ? s : 0))
  const totalChips = clampedStacks.reduce((sum, s) => sum + s, 0)
  const cleanPayouts = rawPayouts
    .slice(0, clampedStacks.length)
    .map((p) => (Number.isFinite(p) && p > 0 ? p : 0))
  const totalPrizePool = cleanPayouts.reduce((sum, p) => sum + p, 0)

  if (clampedStacks.length === 0 || totalChips <= 0 || totalPrizePool <= 0) {
    return {
      totalChips,
      totalPrizePool,
      players: clampedStacks.map((stack, index) => ({
        index,
        stack,
        chipPct: 0,
        icmPct: 0,
        icmEquity: 0,
        chipEvEquity: 0,
        icmDiff: 0,
        icmDiffPct: 0,
      })),
    }
  }

  // Filter active positive-stack indices for exact Malmuth-Harville DP
  const activeIndices: number[] = []
  const activeStacks: number[] = []
  for (let i = 0; i < clampedStacks.length; i++) {
    if (clampedStacks[i] > 0) {
      activeIndices.push(i)
      activeStacks.push(clampedStacks[i])
    }
  }

  const m = activeStacks.length
  const paidPlaces = Math.min(m, cleanPayouts.length)
  const activeEquities = new Float64Array(m)

  const stateCount = 1 << m
  const fullMask = stateCount - 1
  const dp = new Float64Array(stateCount)
  const maskStackSum = new Float64Array(stateCount)
  const maskPopcount = new Uint8Array(stateCount)

  for (let mask = 1; mask < stateCount; mask++) {
    const lsb = mask & -mask
    const bitIdx = Math.clz32(lsb) ^ 31
    const prev = mask ^ lsb
    maskStackSum[mask] = maskStackSum[prev] + activeStacks[bitIdx]
    maskPopcount[mask] = maskPopcount[prev] + 1
  }

  dp[fullMask] = 1
  for (let mask = fullMask; mask >= 1; mask--) {
    const prob = dp[mask]
    if (prob <= 0) continue
    const place = m - maskPopcount[mask]
    if (place >= paidPlaces) continue
    const remTotal = maskStackSum[mask]
    if (remTotal <= 0) continue
    const prize = cleanPayouts[place]

    for (let i = 0; i < m; i++) {
      if ((mask & (1 << i)) === 0) continue
      const pathProb = prob * (activeStacks[i] / remTotal)
      activeEquities[i] += pathProb * prize
      if (place + 1 < paidPlaces) {
        dp[mask ^ (1 << i)] += pathProb
      }
    }
  }

  const fullEquities = new Array<number>(clampedStacks.length).fill(0)
  for (let i = 0; i < m; i++) {
    fullEquities[activeIndices[i]] = activeEquities[i]
  }

  const players: IcmPlayerResult[] = clampedStacks.map((stack, index) => {
    const chipShare = stack / totalChips
    const icmEq = fullEquities[index]
    const chipEvEq = chipShare * totalPrizePool
    const chipPct = round2(chipShare * 100)
    const icmPct = round2((icmEq / totalPrizePool) * 100)
    return {
      index,
      stack,
      chipPct,
      icmPct,
      icmEquity: round2(icmEq),
      chipEvEquity: round2(chipEvEq),
      icmDiff: round2(icmEq - chipEvEq),
      icmDiffPct: round2(icmPct - chipPct),
    }
  })

  return {
    totalChips: round2(totalChips),
    totalPrizePool: round2(totalPrizePool),
    players,
  }
}

// ---------------------------------------------------------------------------
// Interactive Postflop Solver Tree (Range/Nut Advantage + Multi-Sizing Tree)
// ---------------------------------------------------------------------------

export type PostflopPosition = 'IP' | 'OOP'
export type PostflopPotType = 'SRP' | '3BP'

export interface SolvePostflopSpotParams {
  heroCards: [CardInput, CardInput]
  board: readonly CardInput[]
  position: PostflopPosition
  potType: PostflopPotType
  exploitMode: ExploitMode
  postflopData?: PostflopDataset
  seed?: string
  samples?: number
}

export interface PostflopActionTree {
  checkPct: number
  betSmallPct: number
  betLargePct: number
  checkRaisePct: number
}

export interface PostflopSpotSolution {
  heroCards: [string, string]
  heroHandCode: string
  board: string[]
  street: 'flop' | 'turn' | 'river'
  position: PostflopPosition
  potType: PostflopPotType
  exploitMode: ExploitMode
  texture: BoardTextureInfo
  rangeAdvantagePct: number
  villainRangeAdvantagePct: number
  nutAdvantagePct: number
  villainNutAdvantagePct: number
  actionTree: PostflopActionTree
  cbetTotalPct: number
  equity: EquityEstimate
  equityPct: number
  handClass: string
  handBucket: 'value' | 'draw' | 'marginal' | 'bluff' | 'air'
  recommendedLine: string
  rationale: string
}

export interface PostflopTexturePreset {
  id: string
  label: string
  shortLabel: string
  board: [string, string, string]
  heroCards: [string, string]
  position: PostflopPosition
  potType: PostflopPotType
}

export const POSTFLOP_TEXTURE_PRESETS: readonly PostflopTexturePreset[] = [
  {
    id: 'ak7-dry',
    label: 'A♠ K♦ 7♣ Dry',
    shortLabel: 'A♠ K♦ 7♣ Dry',
    board: ['As', 'Kd', '7c'],
    heroCards: ['Ah', 'Qh'],
    position: 'IP',
    potType: 'SRP',
  },
  {
    id: '986-wet',
    label: '9♥ 8♥ 6♣ Wet',
    shortLabel: '9♥ 8♥ 6♣ Wet',
    board: ['9h', '8h', '6c'],
    heroCards: ['Ts', '9s'],
    position: 'OOP',
    potType: 'SRP',
  },
  {
    id: 'qq4-paired',
    label: 'Q♠ Q♦ 4♣ Paired',
    shortLabel: 'Q♠ Q♦ 4♣ Paired',
    board: ['Qs', 'Qd', '4c'],
    heroCards: ['Kd', 'Jd'],
    position: 'IP',
    potType: 'SRP',
  },
  {
    id: 'j72-mono',
    label: 'J♥ 7♥ 2♥ Monotone',
    shortLabel: 'J♥ 7♥ 2♥ Mono',
    board: ['Jh', '7h', '2h'],
    heroCards: ['Ah', '9c'],
    position: 'IP',
    potType: '3BP',
  },
] as const

function detectDetailedDraws(
  heroCodes: readonly string[],
  boardCodes: readonly string[],
): { hasFlushDraw: boolean; hasOesd: boolean; hasGutshot: boolean } {
  if (boardCodes.length < 3 || boardCodes.length >= 5) {
    return { hasFlushDraw: false, hasOesd: false, hasGutshot: false }
  }
  const all = [...heroCodes, ...boardCodes]
  const suitCounts: Record<string, number> = {}
  const heroSuitCounts: Record<string, number> = {}
  for (const c of all) suitCounts[c[1]] = (suitCounts[c[1]] ?? 0) + 1
  for (const c of heroCodes) heroSuitCounts[c[1]] = (heroSuitCounts[c[1]] ?? 0) + 1
  const hasFlushDraw = Object.entries(suitCounts).some(
    ([suit, cnt]) => cnt === 4 && (heroSuitCounts[suit] ?? 0) >= 1,
  )

  const rankSet = new Set<number>(all.map((c) => RANK_TO_VAL[c[0]]))
  const heroRankSet = new Set<number>(heroCodes.map((c) => RANK_TO_VAL[c[0]]))
  const vals = Array.from(rankSet)
  if (rankSet.has(14)) vals.push(1)

  let hasOesd = false
  let hasGutshot = false
  for (let start = 1; start <= 10; start++) {
    let hit = 0
    let usesHero = false
    const missing: number[] = []
    for (let r = start; r < start + 5; r++) {
      const normalizedR = r === 1 ? 14 : r
      if (vals.includes(r)) {
        hit += 1
        if (heroRankSet.has(normalizedR)) usesHero = true
      } else {
        missing.push(r)
      }
    }
    if (hit === 4 && usesHero) {
      if (missing[0] === start || missing[0] === start + 4) {
        if (start > 1 && start < 10) hasOesd = true
        else hasGutshot = true
      } else {
        hasGutshot = true
      }
    }
  }

  return { hasFlushDraw, hasOesd, hasGutshot }
}

function classifyPostflopHandClass(
  heroCodes: readonly string[],
  boardCodes: readonly string[],
  madeTier: number,
): { handClass: string; bucket: 'value' | 'draw' | 'marginal' | 'bluff' | 'air' } {
  const heroRanks = heroCodes.map((c) => RANK_TO_VAL[c[0]]).sort((a, b) => b - a)
  const boardRanks = boardCodes.map((c) => RANK_TO_VAL[c[0]]).sort((a, b) => b - a)
  const isPocketPair = heroRanks[0] === heroRanks[1]
  const topBoard = boardRanks[0] ?? 2
  const secondBoard = boardRanks[1] ?? 2

  const boardRankCounts = new Map<number, number>()
  for (const r of boardRanks) boardRankCounts.set(r, (boardRankCounts.get(r) ?? 0) + 1)

  const draws = detectDetailedDraws(heroCodes, boardCodes)

  if (madeTier >= 8) return { handClass: 'Straight Flush', bucket: 'value' }
  if (madeTier === 7) return { handClass: 'Four of a Kind', bucket: 'value' }
  if (madeTier === 6) return { handClass: 'Full House', bucket: 'value' }
  if (madeTier === 5) return { handClass: 'Flush', bucket: 'value' }
  if (madeTier === 4) return { handClass: 'Straight', bucket: 'value' }
  if (madeTier === 3) {
    if (isPocketPair && (boardRankCounts.get(heroRanks[0]) ?? 0) >= 1) {
      return { handClass: 'Set', bucket: 'value' }
    }
    return { handClass: 'Trips', bucket: 'value' }
  }
  if (madeTier === 2) {
    const heroPairsOnBoard = heroRanks.filter((r) => (boardRankCounts.get(r) ?? 0) === 1).length
    if (heroPairsOnBoard >= 2) return { handClass: 'Two Pair', bucket: 'value' }
    if (isPocketPair && heroRanks[0] > topBoard) return { handClass: 'Overpair (Paired Board)', bucket: 'value' }
    return { handClass: 'Two Pair', bucket: 'value' }
  }
  if (madeTier === 1) {
    if (isPocketPair) {
      if (heroRanks[0] > topBoard) return { handClass: 'Overpair', bucket: 'value' }
      if (heroRanks[0] > secondBoard) return { handClass: 'Second Pocket Pair', bucket: 'marginal' }
      return { handClass: 'Underpair', bucket: 'marginal' }
    }
    const pairedHeroRank = heroRanks.find((r) => (boardRankCounts.get(r) ?? 0) === 1)
    if (pairedHeroRank !== undefined) {
      const kicker = heroRanks.find((r) => r !== pairedHeroRank) ?? heroRanks[1]
      if (pairedHeroRank === topBoard) {
        if (kicker >= 11) return { handClass: 'Top Pair Good Kicker', bucket: 'value' }
        return { handClass: 'Top Pair Weak Kicker', bucket: 'marginal' }
      }
      if (pairedHeroRank === secondBoard) return { handClass: 'Middle Pair', bucket: 'marginal' }
      return { handClass: 'Bottom Pair', bucket: 'marginal' }
    }
    // Board pair only
    if (draws.hasFlushDraw && (draws.hasOesd || draws.hasGutshot)) {
      return { handClass: 'Combo Draw', bucket: 'draw' }
    }
    if (draws.hasFlushDraw) return { handClass: 'Flush Draw', bucket: 'draw' }
    if (draws.hasOesd) return { handClass: 'Open-Ended Straight Draw', bucket: 'draw' }
    if (heroRanks[0] === 14) return { handClass: 'Ace High (Paired Board)', bucket: 'bluff' }
    return { handClass: 'Air', bucket: 'air' }
  }

  if (draws.hasFlushDraw && (draws.hasOesd || draws.hasGutshot)) {
    return { handClass: 'Combo Draw', bucket: 'draw' }
  }
  if (draws.hasFlushDraw) return { handClass: 'Flush Draw', bucket: 'draw' }
  if (draws.hasOesd) return { handClass: 'Open-Ended Straight Draw', bucket: 'draw' }
  if (draws.hasGutshot) return { handClass: 'Gutshot Straight Draw', bucket: 'bluff' }
  if (heroRanks[0] > topBoard && heroRanks[1] > topBoard) {
    return { handClass: 'Overcards', bucket: 'bluff' }
  }
  if (heroRanks[0] === 14) return { handClass: 'Ace High', bucket: 'bluff' }
  return { handClass: 'Air', bucket: 'air' }
}

function normalizeTreeTo100(
  raw: { check: number; betSmall: number; betLarge: number; checkRaise: number },
  allowCheckRaise: boolean,
): PostflopActionTree {
  const vals = [
    Math.max(0, raw.check),
    Math.max(0, raw.betSmall),
    Math.max(0, raw.betLarge),
    allowCheckRaise ? Math.max(0, raw.checkRaise) : 0,
  ]
  const total = vals[0] + vals[1] + vals[2] + vals[3]
  if (total <= 0) {
    return { checkPct: 100, betSmallPct: 0, betLargePct: 0, checkRaisePct: 0 }
  }
  const scaled = vals.map((v) => (v / total) * 100)
  const floors = scaled.map((v) => Math.floor(v))
  let remainder = 100 - floors.reduce((s, n) => s + n, 0)
  const order = scaled
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac)

  for (let k = 0; k < order.length && remainder > 0; k++) {
    if (!allowCheckRaise && order[k].i === 3) continue
    floors[order[k].i] += 1
    remainder -= 1
  }
  if (remainder > 0) floors[0] += remainder

  return {
    checkPct: floors[0],
    betSmallPct: floors[1],
    betLargePct: floors[2],
    checkRaisePct: allowCheckRaise ? floors[3] : 0,
  }
}

/**
 * Interactive Postflop Solver Tree Engine.
 * Evaluates exact texture, range & nut advantage, multi-sizing GTO action tree
 * (Check / Bet 33% / Bet 75% / Check-Raise), deterministic equity, hand class,
 * and exploit adjustments.
 */
export function solvePostflopSpot(params: SolvePostflopSpotParams): PostflopSpotSolution {
  const heroCodes = params.heroCards
    .map(normalizeCardCode)
    .filter((c): c is string => c !== null)
  const safeHero: [string, string] = [heroCodes[0] ?? 'As', heroCodes[1] ?? 'Kd']
  const boardCodes = params.board
    .map(normalizeCardCode)
    .filter((c): c is string => c !== null)
    .slice(0, 5)
  const safeBoard = boardCodes.length >= 3 ? boardCodes : ['As', 'Kd', '7c']

  const street: 'flop' | 'turn' | 'river' =
    safeBoard.length >= 5 ? 'river' : safeBoard.length === 4 ? 'turn' : 'flop'

  const texture =
    classifyBoardTexture(safeBoard) ??
    classifyBoardTexture(['As', 'Kd', '7c'])!

  const postflopData = params.postflopData ?? getCachedDatasets().postflop
  const lookup = lookupPostflopNode(safeBoard, street, 'BTN-vs-BB', postflopData)
  const node = lookup?.node

  const heroHandCode = canonicalizeHand(safeHero[0], safeHero[1]) ?? 'AKo'
  const equity = estimateMonteCarloEquity({
    hero: safeHero,
    board: safeBoard,
    opponents: 1,
    samples: params.samples ?? 260,
    seed:
      params.seed ??
      `solve-postflop:${safeHero.join('')}:${safeBoard.join('')}:${params.position}:${params.potType}`,
  })
  const equityPct = round2(equity.equity * 100)
  const { handClass, bucket: handBucket } = classifyPostflopHandClass(
    safeHero,
    safeBoard,
    equity.madeStrengthTier,
  )

  // Compute Range Advantage % & Nut Advantage % by texture, position, and potType
  const boardRanks = safeBoard.map((c) => RANK_TO_VAL[c[0]])
  const broadwayCount = boardRanks.filter((r) => r >= 11).length

  let ipRangeAdv = 52
  let ipNutAdv = 54

  switch (texture.bucketKey) {
    case 'rainbow-high':
      ipRangeAdv = 56.5 + (texture.topRank === 14 ? 1.5 : 0.5) + (broadwayCount >= 2 ? 1.5 : 0)
      ipNutAdv = 61 + (broadwayCount >= 2 ? 3 : 0)
      break
    case 'rainbow-paired-high':
      ipRangeAdv = 57.5 + (texture.topRank >= 13 ? 1.5 : 0)
      ipNutAdv = 62.5
      break
    case 'rainbow-low':
      ipRangeAdv = 53.5
      ipNutAdv = 56
      break
    case 'mono-mid':
      ipRangeAdv = 51.5
      ipNutAdv = 53.5
      break
    case 'two-tone-middling':
      ipRangeAdv = texture.connected ? 48.5 : 51.5
      ipNutAdv = texture.connected ? 46 : 51
      break
    case 'two-tone-low-conn':
      ipRangeAdv = 46.5
      ipNutAdv = 44
      break
  }

  // Incorporate subtle node advantage calibration if present
  if (node?.advantage) {
    ipRangeAdv += Math.max(-2, Math.min(2, node.advantage.range * 0.15))
    ipNutAdv += Math.max(-3, Math.min(3, node.advantage.nut * 0.12))
  }

  // 3-Bet pots condense preflop aggressor range toward high broadways & overpairs
  if (params.potType === '3BP') {
    if (texture.rankBucket === 'high' || texture.paired) {
      ipRangeAdv += 3.5
      ipNutAdv += 4.5
    } else if (texture.connected && texture.wetness === 'wet') {
      ipRangeAdv -= 1.5
      ipNutAdv -= 1
    } else {
      ipRangeAdv += 2
      ipNutAdv += 2.5
    }
  }

  // Position perspective: IP enjoys range realization; OOP suffers positional tax
  const rangeAdvantagePct = round2(
    Math.max(
      34,
      Math.min(
        68,
        params.position === 'IP' ? ipRangeAdv : Math.min(54, 96 - ipRangeAdv),
      ),
    ),
  )
  const nutAdvantagePct = round2(
    Math.max(
      32,
      Math.min(
        72,
        params.position === 'IP' ? ipNutAdv : Math.min(58, 100 - ipNutAdv),
      ),
    ),
  )
  const villainRangeAdvantagePct = round2(100 - rangeAdvantagePct)
  const villainNutAdvantagePct = round2(100 - nutAdvantagePct)

  // Baseline Multi-Sizing Action Tree from board texture & position
  let check = 0.34
  let betSmall = 0.44
  let betLarge = 0.22
  let checkRaise = 0

  if (texture.bucketKey === 'rainbow-high' || texture.bucketKey === 'rainbow-paired-high') {
    // High-card dry / paired boards favor high-frequency small range c-bets (33%)
    check = params.position === 'IP' ? 0.18 : 0.46
    betSmall = params.position === 'IP' ? 0.66 : 0.32
    betLarge = params.position === 'IP' ? 0.16 : 0.1
    checkRaise = params.position === 'OOP' ? 0.12 : 0
  } else if (texture.bucketKey === 'two-tone-low-conn' || (texture.bucketKey === 'two-tone-middling' && texture.connected)) {
    // Wet connected boards check frequently and polarize bets into 75% pot + OOP check-raises
    check = params.position === 'IP' ? 0.46 : 0.56
    betSmall = params.position === 'IP' ? 0.2 : 0.12
    betLarge = params.position === 'IP' ? 0.34 : 0.14
    checkRaise = params.position === 'OOP' ? 0.18 : 0
  } else if (texture.bucketKey === 'mono-mid') {
    // Monotone boards use small sizing & high check frequencies
    check = params.position === 'IP' ? 0.45 : 0.58
    betSmall = params.position === 'IP' ? 0.47 : 0.25
    betLarge = params.position === 'IP' ? 0.08 : 0.05
    checkRaise = params.position === 'OOP' ? 0.12 : 0
  } else {
    // Medium / low rainbow
    check = params.position === 'IP' ? 0.32 : 0.5
    betSmall = params.position === 'IP' ? 0.46 : 0.26
    betLarge = params.position === 'IP' ? 0.22 : 0.12
    checkRaise = params.position === 'OOP' ? 0.12 : 0
  }

  // 3BP favors slightly more compact small-sizing c-bets due to lower SPR
  if (params.potType === '3BP') {
    betSmall += 0.09
    betLarge = Math.max(0.05, betLarge - 0.04)
    check = Math.max(0.1, check - 0.05)
  }

  // Hand-specific solver weighting (value, draw, marginal, bluff, air)
  if (handBucket === 'value') {
    check *= 0.42
    betSmall += texture.wetness === 'dry' ? 0.18 : 0.06
    betLarge += texture.wetness === 'wet' ? 0.24 : 0.14
    if (params.position === 'OOP') checkRaise += 0.12
  } else if (handBucket === 'draw') {
    check *= 0.72
    betSmall += 0.08
    betLarge += 0.14
    if (params.position === 'OOP') checkRaise += 0.1
  } else if (handBucket === 'marginal') {
    check += 0.24
    betSmall *= 0.85
    betLarge *= 0.38
    if (params.position === 'OOP') checkRaise *= 0.4
  } else if (handBucket === 'bluff') {
    betSmall += 0.08
    betLarge += 0.04
    if (params.position === 'OOP') checkRaise += 0.04
  } else {
    // Air
    check += 0.28
    betSmall *= 0.65
    betLarge *= 0.45
    if (params.position === 'OOP') checkRaise *= 0.35
  }

  // Street polarization (turn/river polarize more into 75% pot & check)
  if (street === 'turn') {
    betLarge *= 1.25
    betSmall *= 0.72
  } else if (street === 'river') {
    betLarge *= 1.4
    betSmall *= 0.55
    check *= 1.15
  }

  // Apply Exploit Mode Adjustments
  if (params.exploitMode === 'overfold') {
    check *= 0.58
    betSmall += 0.18
    betLarge += 0.06
    if (params.position === 'OOP') checkRaise += 0.06
  } else if (params.exploitMode === 'station') {
    if (handBucket === 'value') {
      betLarge += 0.24
      betSmall *= 0.68
      check *= 0.45
    } else if (handBucket === 'air' || handBucket === 'bluff') {
      check += 0.45
      betSmall *= 0.3
      betLarge *= 0.22
      checkRaise *= 0.25
    } else {
      betLarge *= 0.6
      check += 0.12
    }
  } else if (params.exploitMode === 'maniac') {
    check += 0.32
    betSmall *= 0.52
    betLarge *= 0.55
    if (params.position === 'OOP' && handBucket === 'value') {
      checkRaise += 0.12
    }
  }

  const actionTree = normalizeTreeTo100(
    { check, betSmall, betLarge, checkRaise },
    params.position === 'OOP',
  )
  const cbetTotalPct = actionTree.betSmallPct + actionTree.betLargePct

  // Pick primary recommended line
  const candidates: { label: string; pct: number }[] = [
    { label: 'Check', pct: actionTree.checkPct },
    { label: 'Bet 33% Pot', pct: actionTree.betSmallPct },
    { label: 'Bet 75% Pot', pct: actionTree.betLargePct },
  ]
  if (params.position === 'OOP') {
    candidates.push({ label: 'Check-Raise', pct: actionTree.checkRaisePct })
  }
  candidates.sort((a, b) => b.pct - a.pct)
  const recommendedLine = candidates[0].label

  const advantagePhrase =
    rangeAdvantagePct >= 55
      ? `${params.position} commands a strong ${rangeAdvantagePct}% range advantage (${nutAdvantagePct}% nut share), rewarding high-frequency small c-bets.`
      : rangeAdvantagePct <= 46
        ? `Villain holds the texture edge (${villainRangeAdvantagePct}% range share), so ${params.position} protects checks and polarizes aggression.`
        : `Ranges are closely contested (${rangeAdvantagePct}% vs ${villainRangeAdvantagePct}%), favoring a mixed sizing tree around board wetness.`

  const exploitPhrase =
    params.exploitMode === 'overfold'
      ? ' Overfold exploit widens small bluffs and c-bet pressure.'
      : params.exploitMode === 'station'
        ? handBucket === 'value'
          ? ' Station exploit sizes up to 75% pot for maximum thin value.'
          : ' Station exploit trims bluffs and shifts marginal/air combos into checks.'
        : params.exploitMode === 'maniac'
          ? ' Maniac exploit checks more to induce bluffs and trap aggressive stabs.'
          : ''

  const rationale =
    `${handClass} (${heroHandCode}, ${equityPct}% eq) on ${texture.label} (${params.potType} ${params.position}): ` +
    `${advantagePhrase} Primary solver line: ${recommendedLine} (${candidates[0].pct}%).${exploitPhrase}`

  return {
    heroCards: safeHero,
    heroHandCode,
    board: safeBoard,
    street,
    position: params.position,
    potType: params.potType,
    exploitMode: params.exploitMode,
    texture,
    rangeAdvantagePct,
    villainRangeAdvantagePct,
    nutAdvantagePct,
    villainNutAdvantagePct,
    actionTree,
    cbetTotalPct,
    equity,
    equityPct,
    handClass,
    handBucket,
    recommendedLine,
    rationale,
  }
}

// ---------------------------------------------------------------------------
// Deterministic GTO Spot Trainer Drill Engine (Zero Math.random)
// ---------------------------------------------------------------------------

export type TrainingSpotFilter = 'all' | 'preflop' | 'postflop'
export type TrainingAction = 'fold' | 'call' | 'raise'

export interface TrainingSpot {
  id: string
  seed: number
  street: 'preflop' | 'flop' | 'turn'
  position: PokerPosition
  vsPosition: PokerPosition
  potBb: number
  stackBb: number
  heroCards: [string, string]
  heroHandCode: string
  board: string[]
  facingAction: string
  facingBetBb: number
  potType: PostflopPotType
  correctTree: ActionFrequencies
  bestAction: TrainingAction
  sizingLabel: string
  rationale: string
}

export interface TrainingGradeResult {
  grade: DecisionGradeTier
  evLossBb: number
  frequencyPct: number
  bestAction: TrainingAction
  bestFrequencyPct: number
  explanation: string
}

const ALL_52_CARD_CODES: readonly string[] = (() => {
  const suits: PokerSuitShort[] = ['s', 'h', 'd', 'c']
  const list: string[] = []
  for (const s of suits) {
    for (const r of RANK_ORDER) {
      list.push(`${r}${s}`)
    }
  }
  return Object.freeze(list)
})()

const INTERESTING_PREFLOP_HANDS: readonly [string, string][] = [
  ['As', 'Ks'], ['Ah', 'Qd'], ['Ks', 'Qs'], ['Jc', 'Tc'], ['Ts', '9s'],
  ['9h', '8h'], ['As', '5s'], ['Kh', 'Jh'], ['Qd', 'Jd'], ['7s', '7d'],
  ['5c', '5d'], ['Ac', 'Jc'], ['Kd', 'Td'], ['8s', '7s'], ['As', '4s'],
  ['Qh', 'Th'], ['Jc', '9c'], ['6s', '6h'], ['Ad', '9d'], ['Kc', 'Qd'],
  ['Ah', 'Td'], ['Qs', 'Jc'], ['4s', '4d'], ['9d', '7d'], ['Ks', '8s'],
] as const

function drawDeterministicDeck(rng: () => number, count: number): string[] {
  const deck = ALL_52_CARD_CODES.slice()
  for (let i = 0; i < count; i++) {
    const swapIdx = i + Math.floor(rng() * (deck.length - i))
    const tmp = deck[i]
    deck[i] = deck[swapIdx]
    deck[swapIdx] = tmp
  }
  return deck.slice(0, count)
}

function bestTrainingActionFromTree(tree: ActionFrequencies, facingBetBb: number): TrainingAction {
  if (facingBetBb <= 0) {
    return tree.raise >= tree.call ? 'raise' : 'call'
  }
  if (tree.raise >= tree.call && tree.raise >= tree.fold) return 'raise'
  if (tree.call >= tree.fold) return 'call'
  return 'fold'
}

export function generateTrainingSpot(
  seed: number,
  filter: TrainingSpotFilter = 'all',
  preflopData: PreflopDataset = getCachedDatasets().preflop,
  postflopData: PostflopDataset = getCachedDatasets().postflop,
): TrainingSpot {
  const safeSeed = Number.isFinite(seed) ? Math.floor(seed) : 1
  const rng = createMulberry32(`gampo:spot-trainer:${filter}:${safeSeed}`)

  const streetRoll = rng()
  const street: 'preflop' | 'flop' | 'turn' =
    filter === 'preflop'
      ? 'preflop'
      : filter === 'postflop'
        ? streetRoll < 0.65
          ? 'flop'
          : 'turn'
        : streetRoll < 0.45
          ? 'preflop'
          : streetRoll < 0.8
            ? 'flop'
            : 'turn'

  const stackBb = [60, 80, 100, 100, 120][Math.floor(rng() * 5)]

  if (street === 'preflop') {
    // Choose a realistic 6-Max preflop node
    const scenarioPool: {
      position: PokerPosition
      vsPosition: PokerPosition
      scenario: string
      potBb: number
      facingBetBb: number
      facingAction: string
      potType: PostflopPotType
    }[] = [
      { position: 'UTG', vsPosition: 'BB', scenario: 'rfi', potBb: 1.5, facingBetBb: 1, facingAction: 'Folded to you in UTG · Open RFI?', potType: 'SRP' },
      { position: 'MP', vsPosition: 'BB', scenario: 'rfi', potBb: 1.5, facingBetBb: 1, facingAction: 'Folded to you in MP · Open RFI?', potType: 'SRP' },
      { position: 'CO', vsPosition: 'BB', scenario: 'rfi', potBb: 1.5, facingBetBb: 1, facingAction: 'Folded to you in CO · Open RFI?', potType: 'SRP' },
      { position: 'BTN', vsPosition: 'BB', scenario: 'rfi', potBb: 1.5, facingBetBb: 1, facingAction: 'Folded to you on BTN · Steal RFI?', potType: 'SRP' },
      { position: 'SB', vsPosition: 'BB', scenario: 'rfi', potBb: 1.5, facingBetBb: 0.5, facingAction: 'Folded to you in SB · Open 3 BB?', potType: 'SRP' },
      { position: 'BB', vsPosition: 'BTN', scenario: 'vs-btn-open', potBb: 4, facingBetBb: 1.5, facingAction: 'BTN opens 2.5 BB · Defend BB?', potType: 'SRP' },
      { position: 'BTN', vsPosition: 'BB', scenario: 'vs-bb-3bet', potBb: 13.5, facingBetBb: 8.5, facingAction: 'You opened 2.5 BB · BB 3-bets to 11 BB', potType: '3BP' },
    ]
    const pick = scenarioPool[Math.floor(rng() * scenarioPool.length)]

    // 70% playable/borderline hands so drills are rich & instructional, 30% full random deck
    let heroCards: [string, string]
    if (rng() < 0.7) {
      const idx = Math.floor(rng() * INTERESTING_PREFLOP_HANDS.length)
      const [rawA, rawB] = INTERESTING_PREFLOP_HANDS[idx]
      const cA = normalizeCardCode(rawA) ?? 'As'
      const cB = normalizeCardCode(rawB) ?? 'Ks'
      heroCards = cA !== cB ? [cA, cB] : ['As', 'Kd']
    } else {
      const drawn = drawDeterministicDeck(rng, 2)
      heroCards = [drawn[0], drawn[1]]
    }

    const heroHandCode = canonicalizeHand(heroCards[0], heroCards[1]) ?? 'AKs'
    const pre = lookupPreflopFrequencies(
      heroHandCode,
      pick.position,
      pick.scenario,
      preflopData,
      'balanced',
    )
    const correctTree = normalizeFrequencies(pre.frequencies)
    const bestAction = bestTrainingActionFromTree(correctTree, pick.facingBetBb)
    const sizingLabel =
      bestAction === 'raise'
        ? pick.scenario === 'vs-bb-3bet'
          ? '4-Bet 24 BB'
          : pick.scenario === 'vs-btn-open'
            ? '3-Bet 11 BB'
            : `Open ${pre.sizeLabel.toUpperCase()}`
        : bestAction === 'call'
          ? `Call ${pick.facingBetBb} BB`
          : 'Fold Preflop'

    const rationale =
      `${heroHandCode} in ${pick.position} (${formatScenarioLabel(pick.scenario)}): ` +
      `GTO baseline plays ${Math.round(correctTree.raise * 100)}% Raise, ${Math.round(correctTree.call * 100)}% Call, ` +
      `and ${Math.round(correctTree.fold * 100)}% Fold (${sizingLabel}).`

    return {
      id: `spot-pre-${safeSeed}-${heroHandCode}-${pick.position}`,
      seed: safeSeed,
      street: 'preflop',
      position: pick.position,
      vsPosition: pick.vsPosition,
      potBb: pick.potBb,
      stackBb,
      heroCards,
      heroHandCode,
      board: [],
      facingAction: pick.facingAction,
      facingBetBb: pick.facingBetBb,
      potType: pick.potType,
      correctTree,
      bestAction,
      sizingLabel,
      rationale,
    }
  }

  // POSTFLOP SPOT (FLOP OR TURN)
  const boardLen = street === 'flop' ? 3 : 4
  const drawn = drawDeterministicDeck(rng, 2 + boardLen)
  const heroCards: [string, string] = [drawn[0], drawn[1]]
  const board = drawn.slice(2, 2 + boardLen)
  const heroHandCode = canonicalizeHand(heroCards[0], heroCards[1]) ?? 'AKo'

  const matchupPool: { position: PokerPosition; vsPosition: PokerPosition; isIp: boolean }[] = [
    { position: 'BTN', vsPosition: 'BB', isIp: true },
    { position: 'CO', vsPosition: 'BB', isIp: true },
    { position: 'BB', vsPosition: 'BTN', isIp: false },
    { position: 'SB', vsPosition: 'BB', isIp: false },
  ]
  const matchup = matchupPool[Math.floor(rng() * matchupPool.length)]
  const potType: PostflopPotType = rng() < 0.35 ? '3BP' : 'SRP'
  const potBb =
    potType === '3BP'
      ? street === 'flop'
        ? 22
        : 36
      : street === 'flop'
        ? 6.5
        : 12.5

  const facingBetRoll = rng()
  const facingBetBb =
    facingBetRoll < 0.45
      ? 0
      : facingBetRoll < 0.78
        ? round2(potBb * 0.33)
        : round2(potBb * 0.66)

  const facingAction =
    facingBetBb === 0
      ? `${matchup.vsPosition} checks to you (${potType})`
      : `${matchup.vsPosition} bets ${facingBetBb} BB (${facingBetBb <= potBb * 0.4 ? '33%' : '66%'} pot)`

  const bbUnit = 10
  const advice = getGtoAdvice(
    {
      hero: heroCards,
      board,
      street,
      position: matchup.position,
      pot: potBb * bbUnit,
      toCall: facingBetBb * bbUnit,
      effectiveStack: stackBb * bbUnit,
      bigBlind: bbUnit,
      opponents: 1,
      exploitMode: 'balanced',
      matchup: 'BTN-vs-BB',
      seed: `trainer-postflop:${safeSeed}:${heroCards.join('')}:${board.join('')}`,
      samples: 220,
    },
    { preflop: preflopData, postflop: postflopData },
  )

  const postSolution = solvePostflopSpot({
    heroCards,
    board,
    position: matchup.isIp ? 'IP' : 'OOP',
    potType,
    exploitMode: 'balanced',
    postflopData,
    seed: `trainer-solve:${safeSeed}:${heroCards.join('')}:${board.join('')}`,
    samples: 220,
  })

  const correctTree = normalizeFrequencies(advice.frequencies)
  const bestAction = bestTrainingActionFromTree(correctTree, facingBetBb)
  const sizingLabel = advice.sizingAdvice

  const rationale =
    `${postSolution.handClass} (${round2(advice.equity.equity * 100)}% eq) on ${postSolution.texture.label} ` +
    `(${postSolution.rangeAdvantagePct}% range share): ${advice.recommendedAction.toUpperCase()} — ${sizingLabel}.`

  return {
    id: `spot-${street}-${safeSeed}-${heroHandCode}-${matchup.position}`,
    seed: safeSeed,
    street,
    position: matchup.position,
    vsPosition: matchup.vsPosition,
    potBb,
    stackBb,
    heroCards,
    heroHandCode,
    board,
    facingAction,
    facingBetBb,
    potType,
    correctTree,
    bestAction,
    sizingLabel,
    rationale,
  }
}

export function gradeTrainingAnswer(
  spot: TrainingSpot,
  chosenAction: TrainingAction,
): TrainingGradeResult {
  const chosenFreq = spot.correctTree[chosenAction] ?? 0
  const bestFreq = spot.correctTree[spot.bestAction] ?? 1
  const freqGap = Math.max(0, bestFreq - chosenFreq)
  const frequencyPct = Math.round(chosenFreq * 100)
  const bestFrequencyPct = Math.round(bestFreq * 100)

  let grade: DecisionGradeTier
  if (chosenAction === 'fold' && spot.facingBetBb <= 0) {
    grade = 'Blunder'
  } else if (chosenAction === spot.bestAction || chosenFreq >= 0.45 || freqGap <= 0.1) {
    grade = 'Optimal'
  } else if (chosenFreq >= 0.2 || freqGap <= 0.32) {
    grade = 'Acceptable'
  } else if (chosenFreq >= 0.08 || freqGap <= 0.55) {
    grade = 'Inaccuracy'
  } else {
    grade = 'Blunder'
  }

  const evLossBb =
    grade === 'Optimal'
      ? 0
      : round2(
          Math.max(
            0.08,
            freqGap *
              Math.max(2, spot.potBb) *
              (grade === 'Blunder' ? 0.32 : grade === 'Inaccuracy' ? 0.18 : 0.08),
          ),
        )

  const actionLabel = (act: TrainingAction) => {
    if (act === 'fold') return 'FOLD'
    if (act === 'call') return spot.facingBetBb > 0 ? 'CALL' : 'CHECK'
    return spot.facingBetBb > 0 ? 'RAISE' : 'BET'
  }

  const explanation =
    grade === 'Optimal'
      ? `Spot-on ${actionLabel(chosenAction)} (${frequencyPct}% GTO freq). ${spot.rationale}`
      : `${grade}: You picked ${actionLabel(chosenAction)} (${frequencyPct}% freq) vs solver's ${actionLabel(spot.bestAction)} (${bestFrequencyPct}% freq, -${evLossBb} BB EV). ${spot.rationale}`

  return {
    grade,
    evLossBb,
    frequencyPct,
    bestAction: spot.bestAction,
    bestFrequencyPct,
    explanation,
  }
}

// ---------------------------------------------------------------------------
// Deterministic live equity versus a canonical villain range
// ---------------------------------------------------------------------------
export interface EquityVsRangeResult {
  wins: number
  ties: number
  losses: number
  samples: number
  winPct: number
  tiePct: number
  equityPct: number
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let x = Math.imul(t ^ (t >>> 15), 1 | t)
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

function rank5(cards: string[]): number[] {
  const vals = cards.map((c) => RANK_TO_VAL[c[0]]).sort((a, b) => b - a)
  const counts = new Map<number, number>()
  vals.forEach((v) => counts.set(v, (counts.get(v) ?? 0) + 1))
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])
  const flush = cards.every((c) => c[1] === cards[0][1])
  const uniq = [...new Set(vals)]
  let straight = 0
  if (uniq.includes(14) && uniq.includes(2) && uniq.includes(3) && uniq.includes(4) && uniq.includes(5)) straight = 5
  else if (uniq.length === 5 && uniq[0] - uniq[4] === 4) straight = uniq[0]
  if (flush && straight) return [8, straight]
  if (groups[0][1] === 4) return [7, groups[0][0], groups[1][0]]
  if (groups[0][1] === 3 && groups[1]?.[1] === 2) return [6, groups[0][0], groups[1][0]]
  if (flush) return [5, ...vals]
  if (straight) return [4, straight]
  if (groups[0][1] === 3) return [3, groups[0][0], ...groups.slice(1).map((g) => g[0]).sort((a, b) => b - a)]
  if (groups[0][1] === 2 && groups[1]?.[1] === 2) return [2, Math.max(groups[0][0], groups[1][0]), Math.min(groups[0][0], groups[1][0]), groups[2][0]]
  if (groups[0][1] === 2) return [1, groups[0][0], ...groups.slice(1).map((g) => g[0]).sort((a, b) => b - a)]
  return [0, ...vals]
}

function bestRank(cards: string[]): number[] {
  let best: number[] = []
  for (let a = 0; a < cards.length - 4; a++) for (let b = a + 1; b < cards.length - 3; b++) for (let c = b + 1; c < cards.length - 2; c++) for (let d = c + 1; d < cards.length - 1; d++) for (let e = d + 1; e < cards.length; e++) {
    const score = rank5([cards[a], cards[b], cards[c], cards[d], cards[e]])
    if (score.some((v, i) => v !== (best[i] ?? -1) ? v > (best[i] ?? -1) : false)) {
      let greater = false
      for (let i = 0; i < score.length; i++) { if (score[i] !== (best[i] ?? -1)) { greater = score[i] > (best[i] ?? -1); break } }
      if (greater) best = score
    }
  }
  return best
}
function compareRanks(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d > 0 ? 1 : -1 }
  return 0
}
function combosForCanonical(code: string): string[][] {
  const r1 = code[0], r2 = code[1], suffix = code[2]
  const suits: PokerSuitShort[] = ['c', 'd', 'h', 's']
  if (r1 === r2) return suits.flatMap((s1, i) => suits.slice(i + 1).map((s2) => [`${r1}${s1}`, `${r2}${s2}`]))
  if (suffix === 's') return suits.map((s) => [`${r1}${s}`, `${r2}${s}`])
  return suits.flatMap((s1) => suits.filter((s2) => s2 !== s1).map((s2) => [`${r1}${s1}`, `${r2}${s2}`]))
}

export function computeEquityVsRange(options: {
  hero: readonly CardInput[]
  board?: readonly CardInput[]
  villainRange: readonly string[] | Record<string, number>
  iterations?: number
  seed?: number
}): EquityVsRangeResult {
  const hero = options.hero.map(normalizeCardCode).filter((c): c is string => !!c).slice(0, 2)
  const board = (options.board ?? []).map(normalizeCardCode).filter((c): c is string => !!c).slice(0, 5)
  if (hero.length !== 2) return { wins: 0, ties: 0, losses: 0, samples: 0, winPct: 0, tiePct: 0, equityPct: 0 }
  const blocked = new Set([...hero, ...board])
  const weights = typeof options.villainRange === 'object' && !Array.isArray(options.villainRange) ? options.villainRange : Object.fromEntries((options.villainRange as readonly string[]).map((h) => [h, 1]))
  const combos: { cards: string[]; weight: number }[] = []
  for (const [code, weight] of Object.entries(weights)) for (const cards of combosForCanonical(code)) if (!cards.some((c) => blocked.has(c))) combos.push({ cards, weight: Math.max(0, weight) })
  if (!combos.length) return { wins: 0, ties: 0, losses: 0, samples: 0, winPct: 0, tiePct: 0, equityPct: 0 }
  const deck = SUIT_TO_INT ? ['c', 'd', 'h', 's'].flatMap((s) => Object.keys(RANK_TO_VAL).map((r) => `${r}${s}`)) : []
  const rng = mulberry32(options.seed ?? 1337)
  const iterations = Math.max(1, Math.min(10000, options.iterations ?? 500))
  let wins = 0, ties = 0, losses = 0
  for (let i = 0; i < iterations; i++) {
    const pick = combos[Math.floor(rng() * combos.length)]
    const used = new Set([...blocked, ...pick.cards])
    const avail = deck.filter((c) => !used.has(c))
    const runout = [...board]
    while (runout.length < 5) runout.push(avail[Math.floor(rng() * avail.length)])
    const h = bestRank([...hero, ...runout]), v = bestRank([...pick.cards, ...runout]), cmp = compareRanks(h, v)
    if (cmp > 0) wins++; else if (cmp < 0) losses++; else ties++
  }
  return { wins, ties, losses, samples: iterations, winPct: round2((wins / iterations) * 100), tiePct: round2((ties / iterations) * 100), equityPct: round2(((wins + ties / 2) / iterations) * 100) }
}
