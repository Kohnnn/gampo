import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { verifyRoll } from './rng'
import type { OddsMode } from './oddsModeStore'
import {
  evaluateSlot,
  parseSlotMaxWin,
  type SlotEvaluation,
  type SlotGrid,
} from '../engines/slot/slotMath'
import {
  getSlotTemplate,
  SLOT_TEMPLATES,
  type SlotTemplate,
  type SlotTemplateId,
} from '../engines/slot/slotTemplates'

export const SPIN_REPLAY_STORAGE_KEY = 'gampo_v2_spin_replays_v1'
export const SPIN_REPLAY_MIN_MULT = 10
export const MAX_STORED_SPIN_REPLAYS = 40

export type SpinReplayBetMode =
  | 'base'
  | 'ante'
  | 'boost'
  | 'standard'
  | 'super'
  | 'free-spin'

export interface SpinReplaySnapshot {
  grid: SlotGrid
  reelHeights: number[]
  effectiveMultiplier: number
  totalPayout: number
  waysToWin?: number
  freeSpinsAwarded?: number
  bonusWheelMultiplier?: number
  topTrackerRow?: string[]
  syncedReels?: number[]
}

export interface SpinReplayRecord {
  id: string
  slotId: SlotTemplateId
  clientSeed: string
  serverSeedHash: string
  nonce: number
  stake: number
  betMode: SpinReplayBetMode
  oddsMode: OddsMode
  winMultiplier: number
  totalPayout: number
  timestamp: number
  snapshot?: SpinReplaySnapshot
}

export interface RecordSpinReplayInput {
  id?: string
  slotId: SlotTemplateId | string
  clientSeed: string
  serverSeedHash: string
  nonce: number
  stake: number
  betMode?: SpinReplayBetMode
  oddsMode?: OddsMode
  winMultiplier: number
  totalPayout: number
  timestamp?: number
  snapshot?: SpinReplaySnapshot
}

export interface SpinReplayState {
  replays: SpinReplayRecord[]
  activeReplayId: string | null
  recordNotableSpin: (input: RecordSpinReplayInput) => SpinReplayRecord | null
  getReplayById: (id: string) => SpinReplayRecord | undefined
  getLatestReplayForSlot: (slotId: SlotTemplateId | string) => SpinReplayRecord | undefined
  setActiveReplayId: (id: string | null) => void
  removeReplay: (id: string) => void
  clearReplays: () => void
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function isValidSlotId(value: unknown): value is SlotTemplateId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SLOT_TEMPLATES, value)
}

function isValidOddsMode(value: unknown): value is OddsMode {
  return value === 'strict' || value === 'balanced' || value === 'lucky'
}

function isValidBetMode(value: unknown): value is SpinReplayBetMode {
  return (
    value === 'base' ||
    value === 'ante' ||
    value === 'boost' ||
    value === 'standard' ||
    value === 'super' ||
    value === 'free-spin'
  )
}

let replaySeq = 0

export function createDeterministicReplayId(
  slotId: string,
  serverSeedHash: string,
  clientSeed: string,
  nonce: number,
): string {
  const rollHex = Math.floor(
    verifyRoll(serverSeedHash || 'seed', clientSeed || 'client', Math.max(0, Math.floor(nonce)), `replay-id:${slotId}`) *
      0xffffffff,
  )
    .toString(36)
    .padStart(6, '0')
  return `rep-${slotId}-${Math.max(0, Math.floor(nonce))}-${rollHex}`
}

function sanitizeSnapshot(raw: unknown): SpinReplaySnapshot | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Partial<SpinReplaySnapshot>
  if (!Array.isArray(rec.grid) || rec.grid.length === 0) return undefined
  const grid: SlotGrid = []
  for (const col of rec.grid) {
    if (!Array.isArray(col) || !col.every((cell) => typeof cell === 'string')) return undefined
    grid.push([...col])
  }
  const reelHeights =
    Array.isArray(rec.reelHeights) &&
    rec.reelHeights.every((h) => typeof h === 'number' && Number.isFinite(h) && h > 0)
      ? rec.reelHeights.map((h) => Math.floor(h))
      : grid.map((col) => col.length)
  const effectiveMultiplier =
    typeof rec.effectiveMultiplier === 'number' && Number.isFinite(rec.effectiveMultiplier) && rec.effectiveMultiplier > 0
      ? round2(rec.effectiveMultiplier)
      : 1
  const totalPayout =
    typeof rec.totalPayout === 'number' && Number.isFinite(rec.totalPayout) && rec.totalPayout >= 0
      ? round2(rec.totalPayout)
      : 0

  return {
    grid,
    reelHeights,
    effectiveMultiplier,
    totalPayout,
    ...(typeof rec.waysToWin === 'number' && Number.isFinite(rec.waysToWin) && rec.waysToWin > 0
      ? { waysToWin: Math.floor(rec.waysToWin) }
      : {}),
    ...(typeof rec.freeSpinsAwarded === 'number' && Number.isFinite(rec.freeSpinsAwarded) && rec.freeSpinsAwarded >= 0
      ? { freeSpinsAwarded: Math.floor(rec.freeSpinsAwarded) }
      : {}),
    ...(typeof rec.bonusWheelMultiplier === 'number' && Number.isFinite(rec.bonusWheelMultiplier) && rec.bonusWheelMultiplier > 0
      ? { bonusWheelMultiplier: round2(rec.bonusWheelMultiplier) }
      : {}),
    ...(Array.isArray(rec.topTrackerRow) && rec.topTrackerRow.every((s) => typeof s === 'string')
      ? { topTrackerRow: [...rec.topTrackerRow] }
      : {}),
    ...(Array.isArray(rec.syncedReels) && rec.syncedReels.every((c) => typeof c === 'number' && Number.isFinite(c) && c >= 0)
      ? { syncedReels: rec.syncedReels.map((c) => Math.floor(c)) }
      : {}),
  }
}

function sanitizeStoredReplays(raw: unknown): SpinReplayRecord[] {
  if (!Array.isArray(raw)) return []
  const out: SpinReplayRecord[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<SpinReplayRecord>
    if (typeof rec.id !== 'string' || !rec.id.trim()) continue
    if (!isValidSlotId(rec.slotId)) continue
    if (typeof rec.clientSeed !== 'string' || !rec.clientSeed.trim()) continue
    if (typeof rec.serverSeedHash !== 'string' || !rec.serverSeedHash.trim()) continue
    const nonce = Number(rec.nonce)
    const stake = Number(rec.stake)
    const winMultiplier = Number(rec.winMultiplier)
    const totalPayout = Number(rec.totalPayout)
    const timestamp = Number(rec.timestamp)
    if (
      !Number.isFinite(nonce) ||
      nonce < 0 ||
      !Number.isFinite(stake) ||
      stake <= 0 ||
      !Number.isFinite(winMultiplier) ||
      winMultiplier < SPIN_REPLAY_MIN_MULT ||
      !Number.isFinite(totalPayout) ||
      totalPayout <= 0 ||
      !Number.isFinite(timestamp) ||
      timestamp < 0
    ) {
      continue
    }
    const snapshot = sanitizeSnapshot(rec.snapshot)
    out.push({
      id: rec.id.trim(),
      slotId: rec.slotId,
      clientSeed: rec.clientSeed.trim(),
      serverSeedHash: rec.serverSeedHash.trim(),
      nonce: Math.floor(nonce),
      stake: round2(stake),
      betMode: isValidBetMode(rec.betMode) ? rec.betMode : 'base',
      oddsMode: isValidOddsMode(rec.oddsMode) ? rec.oddsMode : 'strict',
      winMultiplier: round2(winMultiplier),
      totalPayout: round2(totalPayout),
      timestamp: Math.floor(timestamp),
      ...(snapshot ? { snapshot } : {}),
    })
    if (out.length >= MAX_STORED_SPIN_REPLAYS) break
  }
  return out
}

function loadInitialReplays(): SpinReplayRecord[] {
  const stored = readStorage<unknown>(SPIN_REPLAY_STORAGE_KEY, [])
  return sanitizeStoredReplays(stored)
}

function pickWeightedSymbolDeterministic(template: SlotTemplate, roll: number): string {
  const total = template.symbols.reduce((sum, sym) => sum + sym.weight, 0)
  let cursor = Math.min(0.999999999, Math.max(0, roll)) * total
  for (const sym of template.symbols) {
    cursor -= sym.weight
    if (cursor <= 0) return sym.id
  }
  return template.symbols[template.symbols.length - 1].id
}

/**
 * Pure, seed-deterministic spin replay reconstruction.
 * Replays NEVER mutate live wallet balance or live fairness state.
 * When a verified snapshot is attached, restores exact grid & payout;
 * otherwise deterministically reconstructs the exact grid from (serverSeedHash, clientSeed, nonce, slotId)
 * via `verifyRoll` in `src/core/rng.ts`.
 */
export function buildDeterministicReplayEvaluation(record: SpinReplayRecord): SlotEvaluation {
  const template = getSlotTemplate(record.slotId)
  const safeStake = Number.isFinite(record.stake) && record.stake > 0 ? record.stake : 1
  const maxCap = safeStake * parseSlotMaxWin(template.maxWin)

  const replayFairness = {
    serverSeedHash: record.serverSeedHash,
    clientSeed: record.clientSeed,
    nonce: record.nonce,
    roll: verifyRoll(record.serverSeedHash, record.clientSeed, record.nonce, `slot:${template.id}:replay:root`),
    game: template.id,
    digest: `${record.serverSeedHash.slice(0, 16)}:${record.nonce}`,
    verifiedAt: record.timestamp,
  }

  let grid: SlotGrid
  let reelHeights: number[]

  if (record.snapshot?.grid && record.snapshot.grid.length === template.reels) {
    grid = record.snapshot.grid.map((col) => [...col])
    reelHeights =
      record.snapshot.reelHeights?.length === template.reels
        ? [...record.snapshot.reelHeights]
        : grid.map((col) => col.length)
  } else {
    reelHeights = Array.from({ length: template.reels }, (_, col) => {
      if (template.signatureMechanic === 'xbomb-row-shatter') {
        return record.betMode === 'super' ? (template.maxRows ?? 6) : (template.minRows ?? 3)
      }
      if (template.minRows && template.maxRows && template.maxRows > template.minRows) {
        const span = template.maxRows - template.minRows + 1
        const r = verifyRoll(record.serverSeedHash, record.clientSeed, record.nonce, `slot:${template.id}:height:${col}`)
        return template.minRows + Math.min(span - 1, Math.floor(r * span))
      }
      return template.rows
    })

    grid = Array.from({ length: template.reels }, (_, col) => {
      const activeH = Math.min(reelHeights[col] ?? template.rows, template.rows)
      return Array.from({ length: template.rows }, (_, row) => {
        if (row >= activeH) return template.symbols[0].id
        const r = verifyRoll(
          record.serverSeedHash,
          record.clientSeed,
          record.nonce,
          `slot:${template.id}:cell:${col}:${row}`,
        )
        return pickWeightedSymbolDeterministic(template, r)
      })
    })
  }

  const featureTier =
    record.betMode === 'super'
      ? 'super'
      : record.betMode === 'standard'
        ? 'standard'
        : record.betMode === 'boost' || record.betMode === 'ante'
          ? 'boost'
          : undefined

  const evaluated = evaluateSlot(template.id, grid, safeStake, replayFairness, {
    reelHeights,
    allowCascades: false,
    freeSpin: record.betMode === 'free-spin',
    featureTier,
    oddsMode: record.oddsMode,
    topTrackerRow: record.snapshot?.topTrackerRow,
    syncedReels: record.snapshot?.syncedReels,
    secondChanceRescue: false,
  })

  const clampedPayout = Math.min(
    maxCap,
    round2(record.snapshot?.totalPayout ?? record.totalPayout ?? evaluated.totalPayout),
  )

  return {
    ...evaluated,
    totalPayout: clampedPayout,
    effectiveMultiplier: record.snapshot?.effectiveMultiplier ?? Math.max(evaluated.effectiveMultiplier, record.winMultiplier),
    waysToWin: record.snapshot?.waysToWin ?? evaluated.waysToWin,
    freeSpinsAwarded: record.snapshot?.freeSpinsAwarded ?? evaluated.freeSpinsAwarded,
    bonusWheelMultiplier: record.snapshot?.bonusWheelMultiplier ?? evaluated.bonusWheelMultiplier,
  }
}

export const spinReplayStore = create<SpinReplayState>((set, get) => ({
  replays: loadInitialReplays(),
  activeReplayId: null,

  recordNotableSpin(input) {
    if (!isValidSlotId(input.slotId)) return null
    const stake = Number(input.stake)
    const totalPayout = Number(input.totalPayout)
    const winMultiplier =
      Number.isFinite(input.winMultiplier) && input.winMultiplier > 0
        ? round2(input.winMultiplier)
        : stake > 0
          ? round2(totalPayout / stake)
          : 0

    if (!Number.isFinite(stake) || stake <= 0) return null
    if (!Number.isFinite(totalPayout) || totalPayout <= 0) return null
    if (winMultiplier < SPIN_REPLAY_MIN_MULT) return null

    const clientSeed = String(input.clientSeed || 'default-client').trim()
    const serverSeedHash = String(input.serverSeedHash || 'default-server-hash').trim()
    const nonce = Math.max(0, Math.floor(Number(input.nonce) || 0))
    const timestamp = Number.isFinite(input.timestamp) && (input.timestamp ?? 0) > 0
      ? Math.floor(input.timestamp!)
      : Date.now()

    const baseId =
      typeof input.id === 'string' && input.id.trim()
        ? input.id.trim()
        : createDeterministicReplayId(input.slotId, serverSeedHash, clientSeed, nonce)

    const existing = get().replays
    const duplicateIdx = existing.findIndex((r) => r.id === baseId)
    const id = duplicateIdx >= 0 ? `${baseId}-${++replaySeq}` : baseId

    const record: SpinReplayRecord = {
      id,
      slotId: input.slotId,
      clientSeed,
      serverSeedHash,
      nonce,
      stake: round2(stake),
      betMode: isValidBetMode(input.betMode) ? input.betMode : 'base',
      oddsMode: isValidOddsMode(input.oddsMode) ? input.oddsMode : 'strict',
      winMultiplier,
      totalPayout: round2(totalPayout),
      timestamp,
      ...(input.snapshot ? { snapshot: sanitizeSnapshot(input.snapshot) } : {}),
    }

    const next = [record, ...existing.filter((r) => r.id !== record.id)].slice(0, MAX_STORED_SPIN_REPLAYS)
    set({ replays: next })
    writeStorage(SPIN_REPLAY_STORAGE_KEY, next)
    return record
  },

  getReplayById(id) {
    if (!id || typeof id !== 'string') return undefined
    const needle = id.trim()
    return get().replays.find((r) => r.id === needle)
  },

  getLatestReplayForSlot(slotId) {
    if (!isValidSlotId(slotId)) return undefined
    return get().replays.find((r) => r.slotId === slotId)
  },

  setActiveReplayId(id) {
    set({ activeReplayId: id })
  },

  removeReplay(id) {
    const next = get().replays.filter((r) => r.id !== id)
    set({
      replays: next,
      activeReplayId: get().activeReplayId === id ? null : get().activeReplayId,
    })
    writeStorage(SPIN_REPLAY_STORAGE_KEY, next)
  },

  clearReplays() {
    set({ replays: [], activeReplayId: null })
    writeStorage(SPIN_REPLAY_STORAGE_KEY, [])
  },
}))

export const useSpinReplayStore = spinReplayStore

export function recordNotableSpinReplay(input: RecordSpinReplayInput): SpinReplayRecord | null {
  return spinReplayStore.getState().recordNotableSpin(input)
}

export function getSpinReplayById(id: string): SpinReplayRecord | undefined {
  return spinReplayStore.getState().getReplayById(id)
}
