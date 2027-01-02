import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeftRight,
  AudioLines,
  Bomb,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Cpu,
  Crown,
  Disc3,
  Download,
  Gauge,
  KeyRound,
  Lock,
  MessageCircle,
  Music,
  Palette,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Smartphone,
  Sparkles,
  Swords,
  Tv,
  Upload,
  Vibrate,
  Volume2,
  VolumeX,
  Waves,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import {
  AMBIENCE_SCENES,
  JUKEBOX_MOODS,
  audioEngine,
  getAmbienceScene,
  getAmbienceVolume,
  getCurrentStudioTrack,
  getJukeboxMood,
  getStudioShuffle,
  nextStudioTrack,
  playSound,
  prevStudioTrack,
  setAmbienceScene,
  setAmbienceVolume,
  setBgmVolume as setAudioBgmVolume,
  setJukeboxMood,
  setMasterVolume as setAudioMasterVolume,
  setMusicEnabled as setAudioMusicEnabled,
  setSfxVolume as setAudioSfxVolume,
  subscribeAudioMix,
  toggleStudioShuffle,
  type AmbienceSceneId,
  type AudioEvent,
  type JukeboxMoodId,
  type StudioJukeboxTrack,
} from '../core/audio'
import { openStudioJukebox } from '../ui/StudioJukeboxModal'
import {
  isHapticsSupported,
  triggerHaptic,
  useHapticsStore,
} from '../core/haptics'
import { useStreamHypeStore } from '../core/streamHypeStore'
import {
  bonusHuntStore,
  type BestHitRecord,
  type QueuedBonusEntry,
  type RecordedReplay,
  type SessionSpinPoint,
} from '../core/bonusHuntStore'
import { formatCredits, round2 } from '../core/format'
import {
  ODDS_MODES,
  oddsModeStore,
  oddsSlotWeightModifiers,
  type OddsMode,
} from '../core/oddsModeStore'
import {
  PERF_TIER_MODES,
  isPwaStandalone,
  resolvePerfProfile,
  usePerfTierStore,
  type PerfTierMode,
} from '../core/perfTierStore'
import {
  formatCompactGc,
  getVipTierById,
  getVipTierForWagered,
  progressionStore,
  type UnlockedRelic,
  type VipTierId,
} from '../core/progressionStore'
import { getFairnessState, rotateSeeds } from '../core/rng'
import type {
  AchievementDef,
  CaseDrop,
  GameSlug,
  LedgerEntry,
  MissionDef,
  VipRank,
} from '../core/types'
import {
  CASINO_SKIN_CATALOG,
  DEFAULT_BGM_VOLUME,
  DEFAULT_PINNED_GAMES,
  DEFAULT_SFX_VOLUME,
  STARTING_BALANCE,
  applySkinToDocument,
  isCasinoSkinUnlocked,
  walletStore,
  type AppSkin,
  type SessionPnlPoint,
} from '../core/walletStore'

const panel = 'rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-[var(--shadow-sm)]'

interface SfxPadDef {
  id: string
  label: string
  detail: string
  event: AudioEvent
  icon: LucideIcon
  accentClass: string
}

const SFX_TEST_PADS: readonly SfxPadDef[] = [
  {
    id: 'reel-spin',
    label: 'Reel Spin',
    detail: 'Cabinet motor',
    event: 'slotStart',
    icon: Disc3,
    accentClass: 'hover:border-sky-400/60 hover:bg-sky-500/12 text-sky-300',
  },
  {
    id: 'thunder-strike',
    label: 'Thunder Strike',
    detail: 'Olympus bolt',
    event: 'slotThunder',
    icon: Zap,
    accentClass: 'hover:border-cyan-400/60 hover:bg-cyan-500/12 text-cyan-300',
  },
  {
    id: 'katana-slash',
    label: 'Katana Slash',
    detail: 'xSplit steel',
    event: 'slotKatanaSlash',
    icon: Swords,
    accentClass: 'hover:border-indigo-400/60 hover:bg-indigo-500/12 text-indigo-300',
  },
  {
    id: 'coin-shower',
    label: 'Coin Shower',
    detail: 'GC payout cascade',
    event: 'slotCoinShower',
    icon: Coins,
    accentClass: 'hover:border-emerald-400/60 hover:bg-emerald-500/12 text-emerald-300',
  },
  {
    id: 'c4-detonate',
    label: 'C4 Detonate',
    detail: 'Tactical blast',
    event: 'c4Boom',
    icon: Bomb,
    accentClass: 'hover:border-rose-400/60 hover:bg-rose-500/12 text-rose-300',
  },
  {
    id: 'jackpot-fanfare',
    label: 'Jackpot Fanfare',
    detail: 'Grand brass hit',
    event: 'slotJackpot',
    icon: Crown,
    accentClass: 'hover:border-amber-400/60 hover:bg-amber-500/12 text-amber-300',
  },
]

// ---------------------------------------------------------------------------
// Cross-Device Save Sync Code (GAMPO1-<FNV1A_HEX>-<BASE64>)
// Pure official Zustand store snapshot serializer & validator.
// Zero raw browser storage access.
// ---------------------------------------------------------------------------

const SYNC_PREFIX = 'GAMPO1'
const VALID_VIP_RANKS = new Set<VipRank>([
  'bronze',
  'silver',
  'gold',
  'platinum',
  'diamond',
  'obsidian',
])
const VALID_ODDS_MODES = new Set<OddsMode>(['strict', 'balanced', 'lucky'])
const VALID_LEDGER_KINDS = new Set<LedgerEntry['kind']>([
  'stake',
  'return',
  'practice-credit',
  'reset',
  'adjustment',
])

interface WalletSyncSnapshot {
  balance: number
  totalWagered: number
  totalWon: number
  xp: number
  level: number
  vipRank: VipRank
  history: LedgerEntry[]
  missions: MissionDef[]
  achievements: AchievementDef[]
  soundMuted: boolean
  bgmMuted: boolean
  bgmEnabled: boolean
  volume: number
  sfxVolume: number
  bgmVolume: number
  reducedMotion: boolean
  skin: AppSkin
  turboMode: boolean
  favorites: GameSlug[]
  pinnedGames: GameSlug[]
  claimedMilestones: string[]
  sessionStatsStartedAt: number
  sessionPnlPoints: SessionPnlPoint[]
  sessionStaked: number
  sessionProfit: number
  sessionWins: number
  sessionLosses: number
  caseInventory: CaseDrop[]
  dailyCaseClaims: Record<string, string>
  discoveredSkinIds: string[]
  casesOpenedCount: number
  totalCaseSpentGc: number
  totalCaseReturnGc: number
  bestPullDrop: CaseDrop | null
}

interface ProgressionSyncSnapshot {
  claimedRakebackWagered: number
  totalRakebackClaimedGc: number
  lastDailyReloadAt: number | null
  dailyReloadCount: number
  lastWeeklyBoostAt: number | null
  weeklyBoostCount: number
  lastMonthlyBoostAt: number | null
  monthlyBoostCount: number
  vaultBalanceGc: number
  claimedTierBonuses: VipTierId[]
  claimedMissions: Record<string, string>
  claimedWeeklyMissions: Record<string, string>
  claimedLifetimeMissions: string[]
  claimedBadges: string[]
  boostedChestIds: string[]
  lastPracticeRainAt: number | null
  practiceRainCount: number
  totalRewardsClaimedGc: number
  streakDays: number
  lastStreakClaimDay: string | null
  totalStreakClaims: number
  bonusVipXp: number
  unlockedRelics: UnlockedRelic[]
  awardedMilestoneKeys: string[]
}

interface BonusHuntSyncSnapshot {
  collectMode: boolean
  huntTargetCostGc: number
  queuedBonuses: QueuedBonusEntry[]
  openingIndex: number | null
  sessionSpins: number
  sessionWageredGc: number
  sessionReturnedGc: number
  sessionPoints: SessionSpinPoint[]
  bestHit: BestHitRecord | null
  replays: RecordedReplay[]
}

interface ProfileSyncPayloadV1 {
  v: 1
  exportedAt: number
  wallet: WalletSyncSnapshot
  progression: ProgressionSyncSnapshot
  oddsMode: OddsMode
  bonusHunt: BonusHuntSyncSnapshot
}

type SyncParseResult =
  | {
      ok: true
      payload: ProfileSyncPayloadV1
      summaryLabel: string
      tierName: string
      roundCount: number
      relicCount: number
    }
  | { ok: false; error: string }

function fnv1aHex32(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0')
}

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function decodeBase64ToUtf8(base64: string): string {
  const normalized = base64.replace(/-/g, '+').replace(/_/g, '/')
  const remainder = normalized.length % 4
  const padded = remainder === 0 ? normalized : `${normalized}${'='.repeat(4 - remainder)}`
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val)
}

function safeNonNegNum(val: unknown, fallback = 0): number {
  const num = Number(val)
  return Number.isFinite(num) && num >= 0 ? round2(num) : fallback
}

function safeFiniteNum(val: unknown, fallback = 0): number {
  const num = Number(val)
  return Number.isFinite(num) ? round2(num) : fallback
}

function safeNonNegInt(val: unknown, fallback = 0): number {
  const num = Number(val)
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : fallback
}

function safeNullableTs(val: unknown): number | null {
  if (val === null || val === undefined) return null
  const num = Number(val)
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null
}

function safeUnitClamp(val: unknown, fallback: number): number {
  const num = Number(val)
  return Number.isFinite(num) ? Math.min(1, Math.max(0, num)) : fallback
}

function safeStringArray(val: unknown, maxLen: number): string[] {
  if (!Array.isArray(val)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of val) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (out.length >= maxLen) break
  }
  return out
}

function safeStringRecord(val: unknown): Record<string, string> {
  if (!isPlainRecord(val)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(val)) {
    if (typeof k === 'string' && typeof v === 'string' && k.trim()) {
      out[k] = v
    }
  }
  return out
}

function createProfileSyncCode(): { code: string; bytes: number } {
  const w = walletStore.getState()
  const p = progressionStore.getState()
  const oddsMode = oddsModeStore.getState().mode
  const h = bonusHuntStore.getState()

  const payload: ProfileSyncPayloadV1 = {
    v: 1,
    exportedAt: Date.now(),
    wallet: {
      balance: w.balance,
      totalWagered: w.totalWagered,
      totalWon: w.totalWon,
      xp: w.xp,
      level: w.level,
      vipRank: w.vipRank,
      history: w.history.slice(-500),
      missions: w.missions,
      achievements: w.achievements,
      soundMuted: w.soundMuted,
      bgmMuted: w.bgmMuted,
      bgmEnabled: w.bgmEnabled,
      volume: w.volume,
      sfxVolume: w.sfxVolume,
      bgmVolume: w.bgmVolume,
      reducedMotion: w.reducedMotion,
      skin: w.skin,
      turboMode: w.turboMode,
      favorites: w.favorites,
      pinnedGames: w.pinnedGames,
      claimedMilestones: w.claimedMilestones,
      sessionStatsStartedAt: w.sessionStatsStartedAt,
      sessionPnlPoints: w.sessionPnlPoints.slice(-120),
      sessionStaked: w.sessionStaked,
      sessionProfit: w.sessionProfit,
      sessionWins: w.sessionWins,
      sessionLosses: w.sessionLosses,
      caseInventory: w.caseInventory,
      dailyCaseClaims: w.dailyCaseClaims,
      discoveredSkinIds: w.discoveredSkinIds.slice(0, 5000),
      casesOpenedCount: w.casesOpenedCount,
      totalCaseSpentGc: w.totalCaseSpentGc,
      totalCaseReturnGc: w.totalCaseReturnGc,
      bestPullDrop: w.bestPullDrop,
    },
    progression: {
      claimedRakebackWagered: p.claimedRakebackWagered,
      totalRakebackClaimedGc: p.totalRakebackClaimedGc,
      lastDailyReloadAt: p.lastDailyReloadAt,
      dailyReloadCount: p.dailyReloadCount,
      lastWeeklyBoostAt: p.lastWeeklyBoostAt,
      weeklyBoostCount: p.weeklyBoostCount,
      lastMonthlyBoostAt: p.lastMonthlyBoostAt,
      monthlyBoostCount: p.monthlyBoostCount,
      vaultBalanceGc: p.vaultBalanceGc,
      claimedTierBonuses: p.claimedTierBonuses,
      claimedMissions: p.claimedMissions,
      claimedWeeklyMissions: p.claimedWeeklyMissions,
      claimedLifetimeMissions: p.claimedLifetimeMissions,
      claimedBadges: p.claimedBadges,
      boostedChestIds: p.boostedChestIds,
      lastPracticeRainAt: p.lastPracticeRainAt,
      practiceRainCount: p.practiceRainCount,
      totalRewardsClaimedGc: p.totalRewardsClaimedGc,
      streakDays: p.streakDays,
      lastStreakClaimDay: p.lastStreakClaimDay,
      totalStreakClaims: p.totalStreakClaims,
      bonusVipXp: p.bonusVipXp,
      unlockedRelics: p.unlockedRelics,
      awardedMilestoneKeys: p.awardedMilestoneKeys,
    },
    oddsMode,
    bonusHunt: {
      collectMode: h.collectMode,
      huntTargetCostGc: h.huntTargetCostGc,
      queuedBonuses: h.queuedBonuses,
      openingIndex: h.openingIndex,
      sessionSpins: h.sessionSpins,
      sessionWageredGc: h.sessionWageredGc,
      sessionReturnedGc: h.sessionReturnedGc,
      sessionPoints: h.sessionPoints.slice(-120),
      bestHit: h.bestHit,
      replays: h.replays.slice(0, 30),
    },
  }

  const json = JSON.stringify(payload)
  const b64 = encodeUtf8ToBase64(json)
  const checksum = fnv1aHex32(b64)
  const code = `${SYNC_PREFIX}-${checksum}-${b64}`
  return { code, bytes: code.length }
}

function parseAndValidateSyncCode(rawInput: string): SyncParseResult {
  const compact = rawInput.replace(/\s+/g, '')
  if (!compact) {
    return { ok: false, error: 'Paste a GAMPO1 sync code first.' }
  }

  const firstDash = compact.indexOf('-')
  const secondDash = firstDash > 0 ? compact.indexOf('-', firstDash + 1) : -1
  if (firstDash === -1 || secondDash === -1) {
    return {
      ok: false,
      error: 'Invalid sync code structure. Expected GAMPO1-<checksum>-<base64>.',
    }
  }

  const prefix = compact.slice(0, firstDash)
  const checksum = compact.slice(firstDash + 1, secondDash)
  const b64Payload = compact.slice(secondDash + 1)

  if (prefix !== SYNC_PREFIX) {
    return {
      ok: false,
      error: `Unsupported sync prefix "${prefix}". Only ${SYNC_PREFIX} codes are accepted.`,
    }
  }

  if (!/^[0-9A-Fa-f]{8}$/.test(checksum)) {
    return {
      ok: false,
      error: 'Invalid checksum segment. Expected an 8-character FNV-1a hex checksum.',
    }
  }

  if (!b64Payload || !/^[A-Za-z0-9+/=_-]+$/.test(b64Payload)) {
    return {
      ok: false,
      error: 'Sync payload contains unexpected characters outside Base64 encoding.',
    }
  }

  const computedChecksum = fnv1aHex32(b64Payload)
  if (computedChecksum !== checksum.toUpperCase()) {
    return {
      ok: false,
      error: 'FNV-1a integrity checksum mismatch. Ensure the complete code was copied without truncation.',
    }
  }

  let decodedJson: string
  try {
    decodedJson = decodeBase64ToUtf8(b64Payload)
  } catch {
    return { ok: false, error: 'Failed to decode Base64 profile payload.' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(decodedJson)
  } catch {
    return { ok: false, error: 'Decoded sync payload is not valid JSON.' }
  }

  if (!isPlainRecord(parsed) || parsed.v !== 1) {
    return { ok: false, error: 'Unsupported sync payload schema version.' }
  }

  if (
    !isPlainRecord(parsed.wallet) ||
    !isPlainRecord(parsed.progression) ||
    !isPlainRecord(parsed.bonusHunt)
  ) {
    return {
      ok: false,
      error: 'Sync payload is missing required wallet, progression, or bonus hunt sections.',
    }
  }

  if (typeof parsed.oddsMode !== 'string' || !VALID_ODDS_MODES.has(parsed.oddsMode as OddsMode)) {
    return { ok: false, error: 'Sync payload contains an invalid Floor Odds Mode.' }
  }

  const rw = parsed.wallet
  const rp = parsed.progression
  const rb = parsed.bonusHunt

  if (
    typeof rw.balance !== 'number' ||
    !Number.isFinite(rw.balance) ||
    rw.balance < 0 ||
    typeof rw.totalWagered !== 'number' ||
    !Number.isFinite(rw.totalWagered) ||
    rw.totalWagered < 0
  ) {
    return {
      ok: false,
      error: 'Wallet snapshot failed numeric validation for balance or wager volume.',
    }
  }

  const sanitizedHistory: LedgerEntry[] = Array.isArray(rw.history)
    ? rw.history
        .filter(
          (e): e is LedgerEntry =>
            isPlainRecord(e) &&
            typeof e.id === 'string' &&
            typeof e.kind === 'string' &&
            VALID_LEDGER_KINDS.has(e.kind as LedgerEntry['kind']) &&
            Number.isFinite(Number(e.amount)) &&
            Number.isFinite(Number(e.balanceAfter)) &&
            Number.isFinite(Number(e.createdAt)),
        )
        .slice(-500)
    : []

  const sanitizedSessionPnl: SessionPnlPoint[] = Array.isArray(rw.sessionPnlPoints)
    ? rw.sessionPnlPoints
        .filter(
          (pt): pt is SessionPnlPoint =>
            isPlainRecord(pt) &&
            Number.isFinite(Number(pt.t)) &&
            Number.isFinite(Number(pt.pnl)) &&
            Number.isFinite(Number(pt.staked)),
        )
        .map((pt) => ({
          t: Number(pt.t),
          pnl: round2(Number(pt.pnl)),
          staked: safeNonNegNum(pt.staked),
          won: Boolean(pt.won),
        }))
        .slice(-120)
    : []

  const sanitizedCaseInventory: CaseDrop[] = Array.isArray(rw.caseInventory)
    ? rw.caseInventory.filter(
        (d): d is CaseDrop =>
          isPlainRecord(d) &&
          typeof d.id === 'string' &&
          typeof d.caseId === 'string' &&
          Number.isFinite(Number(d.createdAt)),
      )
    : []

  const rawBestPull = rw.bestPullDrop
  const sanitizedBestPull: CaseDrop | null =
    isPlainRecord(rawBestPull) &&
    typeof rawBestPull.id === 'string' &&
    typeof rawBestPull.caseId === 'string' &&
    Number.isFinite(Number(rawBestPull.createdAt))
      ? (rawBestPull as unknown as CaseDrop)
      : null

  const bgmEnabled = typeof rw.bgmEnabled === 'boolean' ? rw.bgmEnabled : false
  const walletSnap: WalletSyncSnapshot = {
    balance: safeNonNegNum(rw.balance, STARTING_BALANCE),
    totalWagered: safeNonNegNum(rw.totalWagered, 0),
    totalWon: safeNonNegNum(rw.totalWon, 0),
    xp: safeNonNegNum(rw.xp, 0),
    level: Math.max(1, safeNonNegInt(rw.level, 1)),
    vipRank:
      typeof rw.vipRank === 'string' && VALID_VIP_RANKS.has(rw.vipRank as VipRank)
        ? (rw.vipRank as VipRank)
        : 'bronze',
    history: sanitizedHistory,
    missions: Array.isArray(rw.missions) ? (rw.missions as MissionDef[]) : [],
    achievements: Array.isArray(rw.achievements) ? (rw.achievements as AchievementDef[]) : [],
    soundMuted: typeof rw.soundMuted === 'boolean' ? rw.soundMuted : false,
    bgmMuted: typeof rw.bgmMuted === 'boolean' ? rw.bgmMuted : !bgmEnabled,
    bgmEnabled,
    volume: safeUnitClamp(rw.volume, 0.65),
    sfxVolume: safeUnitClamp(rw.sfxVolume, DEFAULT_SFX_VOLUME),
    bgmVolume: safeUnitClamp(rw.bgmVolume, DEFAULT_BGM_VOLUME),
    reducedMotion: typeof rw.reducedMotion === 'boolean' ? rw.reducedMotion : false,
    skin:
      typeof rw.skin === 'string' && CASINO_SKIN_CATALOG.some((item) => item.id === rw.skin)
        ? (rw.skin as AppSkin)
        : 'gampo',
    turboMode: typeof rw.turboMode === 'boolean' ? rw.turboMode : false,
    favorites: safeStringArray(rw.favorites, 64) as GameSlug[],
    pinnedGames:
      Array.isArray(rw.pinnedGames) && rw.pinnedGames.length > 0
        ? (safeStringArray(rw.pinnedGames, 16) as GameSlug[])
        : [...DEFAULT_PINNED_GAMES],
    claimedMilestones: safeStringArray(rw.claimedMilestones, 500),
    sessionStatsStartedAt: safeNonNegInt(rw.sessionStatsStartedAt, 0),
    sessionPnlPoints: sanitizedSessionPnl,
    sessionStaked: safeNonNegNum(rw.sessionStaked, 0),
    sessionProfit: safeFiniteNum(rw.sessionProfit, 0),
    sessionWins: safeNonNegInt(rw.sessionWins, 0),
    sessionLosses: safeNonNegInt(rw.sessionLosses, 0),
    caseInventory: sanitizedCaseInventory,
    dailyCaseClaims: safeStringRecord(rw.dailyCaseClaims),
    discoveredSkinIds: safeStringArray(rw.discoveredSkinIds, 5000),
    casesOpenedCount: safeNonNegInt(rw.casesOpenedCount, 0),
    totalCaseSpentGc: safeNonNegNum(rw.totalCaseSpentGc, 0),
    totalCaseReturnGc: safeNonNegNum(rw.totalCaseReturnGc, 0),
    bestPullDrop: sanitizedBestPull,
  }

  const sanitizedTierBonuses: VipTierId[] = Array.isArray(rp.claimedTierBonuses)
    ? Array.from(
        new Set(
          rp.claimedTierBonuses.filter(
            (id): id is VipTierId => typeof id === 'string' && getVipTierById(id) !== null,
          ),
        ),
      )
    : []

  const sanitizedRelics: UnlockedRelic[] = Array.isArray(rp.unlockedRelics)
    ? rp.unlockedRelics
        .filter(
          (item): item is UnlockedRelic =>
            isPlainRecord(item) &&
            typeof item.id === 'string' &&
            (item.tier === 'mega' || item.tier === 'super' || item.tier === 'epic'),
        )
        .map((item) => ({
          id: item.id,
          tier: item.tier,
          relicTitle: typeof item.relicTitle === 'string' && item.relicTitle ? item.relicTitle : 'Trophy Relic',
          gameSlug: typeof item.gameSlug === 'string' ? item.gameSlug : 'slots',
          gameTitle: typeof item.gameTitle === 'string' ? item.gameTitle : 'Floor Game',
          multiplier: safeNonNegNum(item.multiplier, 0),
          payoutGc: safeNonNegNum(item.payoutGc, 0),
          bonusGc: safeNonNegNum(item.bonusGc, 0),
          bonusVipXp: safeNonNegInt(item.bonusVipXp, 0),
          unlockedAt: safeNullableTs(item.unlockedAt) ?? Date.now(),
        }))
        .slice(0, 40)
    : []

  const progressionSnap: ProgressionSyncSnapshot = {
    claimedRakebackWagered: safeNonNegNum(rp.claimedRakebackWagered, 0),
    totalRakebackClaimedGc: safeNonNegNum(rp.totalRakebackClaimedGc, 0),
    lastDailyReloadAt: safeNullableTs(rp.lastDailyReloadAt),
    dailyReloadCount: safeNonNegInt(rp.dailyReloadCount, 0),
    lastWeeklyBoostAt: safeNullableTs(rp.lastWeeklyBoostAt),
    weeklyBoostCount: safeNonNegInt(rp.weeklyBoostCount, 0),
    lastMonthlyBoostAt: safeNullableTs(rp.lastMonthlyBoostAt),
    monthlyBoostCount: safeNonNegInt(rp.monthlyBoostCount, 0),
    vaultBalanceGc: safeNonNegNum(rp.vaultBalanceGc, 0),
    claimedTierBonuses: sanitizedTierBonuses,
    claimedMissions: safeStringRecord(rp.claimedMissions),
    claimedWeeklyMissions: safeStringRecord(rp.claimedWeeklyMissions),
    claimedLifetimeMissions: safeStringArray(rp.claimedLifetimeMissions, 64),
    claimedBadges: safeStringArray(rp.claimedBadges, 64),
    boostedChestIds: safeStringArray(rp.boostedChestIds, 40),
    lastPracticeRainAt: safeNullableTs(rp.lastPracticeRainAt),
    practiceRainCount: safeNonNegInt(rp.practiceRainCount, 0),
    totalRewardsClaimedGc: safeNonNegNum(rp.totalRewardsClaimedGc, 0),
    streakDays: Math.min(7, safeNonNegInt(rp.streakDays, 0)),
    lastStreakClaimDay:
      typeof rp.lastStreakClaimDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rp.lastStreakClaimDay)
        ? rp.lastStreakClaimDay
        : null,
    totalStreakClaims: safeNonNegInt(rp.totalStreakClaims, 0),
    bonusVipXp: safeNonNegInt(rp.bonusVipXp, 0),
    unlockedRelics: sanitizedRelics,
    awardedMilestoneKeys: safeStringArray(rp.awardedMilestoneKeys, 60),
  }

  const sanitizedQueued: QueuedBonusEntry[] = Array.isArray(rb.queuedBonuses)
    ? rb.queuedBonuses
        .filter(
          (b): b is QueuedBonusEntry =>
            isPlainRecord(b) &&
            typeof b.id === 'string' &&
            Boolean(b.id.trim()) &&
            typeof b.slotId === 'string' &&
            Boolean(b.slotId.trim()) &&
            Number.isFinite(Number(b.stakeGc)) &&
            Number(b.stakeGc) > 0 &&
            Number.isFinite(Number(b.freeSpins)) &&
            Number(b.freeSpins) > 0,
        )
        .map((b) => {
          const status: QueuedBonusEntry['status'] =
            b.status === 'queued' || b.status === 'opening' || b.status === 'opened'
              ? b.status
              : 'queued'
          const stakeGc = round2(Number(b.stakeGc))
          const entry: QueuedBonusEntry = {
            id: b.id.trim(),
            slotId: b.slotId.trim(),
            slotTitle:
              typeof b.slotTitle === 'string' && b.slotTitle.trim() ? b.slotTitle.trim() : b.slotId.trim(),
            stakeGc,
            freeSpins: Math.max(1, Math.floor(Number(b.freeSpins))),
            globalMultiplier:
              Number.isFinite(Number(b.globalMultiplier)) && Number(b.globalMultiplier) > 0
                ? round2(Number(b.globalMultiplier))
                : 1,
            triggerCostGc: safeNonNegNum(b.triggerCostGc, round2(stakeGc * 100)),
            collectedAt: safeNullableTs(b.collectedAt) ?? Date.now(),
            status,
          }
          if (status === 'opened' && Number.isFinite(Number(b.winGc)) && Number(b.winGc) >= 0) {
            entry.winGc = round2(Number(b.winGc))
            entry.multiplier =
              Number.isFinite(Number(b.multiplier)) && Number(b.multiplier) >= 0
                ? round2(Number(b.multiplier))
                : round2(entry.winGc / stakeGc)
          }
          return entry
        })
    : []

  const rawOpeningIndex = rb.openingIndex
  const openingIndex =
    typeof rawOpeningIndex === 'number' &&
    Number.isInteger(rawOpeningIndex) &&
    rawOpeningIndex >= 0 &&
    rawOpeningIndex < sanitizedQueued.length
      ? rawOpeningIndex
      : null

  const sanitizedHuntPoints: SessionSpinPoint[] = Array.isArray(rb.sessionPoints)
    ? rb.sessionPoints
        .filter(
          (pt): pt is SessionSpinPoint =>
            isPlainRecord(pt) &&
            typeof pt.slotId === 'string' &&
            Number.isFinite(Number(pt.spin)) &&
            Number.isFinite(Number(pt.netGc)),
        )
        .slice(-120)
    : []

  const rawBestHit = rb.bestHit
  const sanitizedBestHit: BestHitRecord | null =
    isPlainRecord(rawBestHit) &&
    typeof rawBestHit.slotId === 'string' &&
    Number.isFinite(Number(rawBestHit.winGc))
      ? (rawBestHit as unknown as BestHitRecord)
      : null

  const sanitizedReplays: RecordedReplay[] = Array.isArray(rb.replays)
    ? rb.replays
        .filter(
          (rep): rep is RecordedReplay =>
            isPlainRecord(rep) &&
            typeof rep.id === 'string' &&
            typeof rep.slotId === 'string' &&
            typeof rep.seed === 'string',
        )
        .slice(0, 30)
    : []

  const bonusHuntSnap: BonusHuntSyncSnapshot = {
    collectMode: typeof rb.collectMode === 'boolean' ? rb.collectMode : false,
    huntTargetCostGc: safeNonNegNum(rb.huntTargetCostGc, 0),
    queuedBonuses: sanitizedQueued,
    openingIndex,
    sessionSpins: safeNonNegInt(rb.sessionSpins, 0),
    sessionWageredGc: safeNonNegNum(rb.sessionWageredGc, 0),
    sessionReturnedGc: safeNonNegNum(rb.sessionReturnedGc, 0),
    sessionPoints: sanitizedHuntPoints,
    bestHit: sanitizedBestHit,
    replays: sanitizedReplays,
  }

  const tier = getVipTierForWagered(walletSnap.totalWagered, progressionSnap.bonusVipXp)
  const summaryLabel = `${tier.name} · ${formatCompactGc(walletSnap.balance)}`

  return {
    ok: true,
    payload: {
      v: 1,
      exportedAt: safeNullableTs(parsed.exportedAt) ?? Date.now(),
      wallet: walletSnap,
      progression: progressionSnap,
      oddsMode: parsed.oddsMode as OddsMode,
      bonusHunt: bonusHuntSnap,
    },
    summaryLabel,
    tierName: tier.name,
    roundCount: walletSnap.history.filter((e) => e.kind === 'return').length,
    relicCount: progressionSnap.unlockedRelics.length,
  }
}

export default function SettingsPage() {
  const soundMuted = walletStore((s) => s.soundMuted)
  const bgmEnabled = walletStore((s) => s.bgmEnabled)
  const volume = walletStore((s) => s.volume)
  const sfxVolume = walletStore((s) => s.sfxVolume)
  const bgmVolume = walletStore((s) => s.bgmVolume)
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const activeSkin = walletStore((s) => s.skin)
  const level = walletStore((s) => s.level)
  const turboMode = walletStore((s) => s.turboMode)
  const balance = walletStore((s) => s.balance)
  const totalWagered = walletStore((s) => s.totalWagered)
  const historyCount = walletStore((s) => s.history.length)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)
  const setSkin = walletStore((s) => s.setSkin)
  const setTurboMode = walletStore((s) => s.setTurboMode)
  const resetBalance = walletStore((s) => s.resetBalance)
  const oddsMode = oddsModeStore((s) => s.mode)
  const setOddsMode = oddsModeStore((s) => s.setMode)

  const hapticsEnabled = useHapticsStore((s) => s.enabled)
  const setHapticsEnabled = useHapticsStore((s) => s.setEnabled)
  const hapticsHardwareSupported = useMemo(() => isHapticsSupported(), [])

  const perfMode = usePerfTierStore((s) => s.mode)
  const setPerfMode = usePerfTierStore((s) => s.setMode)
  const canInstallPwa = usePerfTierStore((s) => s.canInstallPwa)
  const pwaInstalled = usePerfTierStore((s) => s.pwaInstalled)
  const triggerPwaInstall = usePerfTierStore((s) => s.triggerPwaInstall)
  const standalonePwa = useMemo(() => isPwaStandalone(), [])

  const streamMode = useStreamHypeStore((s) => s.streamMode)
  const showCrowdChat = useStreamHypeStore((s) => s.showCrowdChat)
  const showSessionHud = useStreamHypeStore((s) => s.showSessionHud)
  const sessionStartBalance = useStreamHypeStore((s) => s.sessionStartBalance)
  const sessionPeakMult = useStreamHypeStore((s) => s.sessionPeakMult)
  const sessionStreak = useStreamHypeStore((s) => s.sessionStreak)
  const setStreamMode = useStreamHypeStore((s) => s.setStreamMode)
  const setShowCrowdChat = useStreamHypeStore((s) => s.setShowCrowdChat)
  const setShowSessionHud = useStreamHypeStore((s) => s.setShowSessionHud)
  const resetStreamSession = useStreamHypeStore((s) => s.resetSession)

  const bonusVipXp = progressionStore((s) => s.bonusVipXp)
  const vaultBalanceGc = progressionStore((s) => s.vaultBalanceGc)
  const unlockedRelicsCount = progressionStore((s) => s.unlockedRelics.length)
  const queuedBonusesCount = bonusHuntStore((s) => s.queuedBonuses.length)

  const [seed, setSeed] = useState(() => getFairnessState().clientSeed)
  const [clientSeed, setClientSeed] = useState('')
  const [resetOpen, setResetOpen] = useState(false)
  const [activePadId, setActivePadId] = useState<string | null>(null)
  const [buzzPulse, setBuzzPulse] = useState(false)
  const [jukeboxMood, setLocalJukeboxMood] = useState<JukeboxMoodId>(() => getJukeboxMood())
  const [ambienceVolume, setLocalAmbienceVolume] = useState<number>(() => getAmbienceVolume())
  const [ambienceScene, setLocalAmbienceScene] = useState<AmbienceSceneId>(() => getAmbienceScene())
  const [currentStudioTrack, setCurrentStudioTrack] = useState<StudioJukeboxTrack>(() => getCurrentStudioTrack())
  const [shuffleOn, setShuffleOn] = useState<boolean>(() => getStudioShuffle())
  const [pwaTipVisible, setPwaTipVisible] = useState(false)
  const [viewportTick, setViewportTick] = useState(0)
  const padTimerRef = useRef<number | null>(null)
  const buzzTimerRef = useRef<number | null>(null)

  // Cross-Device Save Sync Code state
  const [syncRevision, setSyncRevision] = useState(0)
  const [copiedSync, setCopiedSync] = useState(false)
  const [restoreInput, setRestoreInput] = useState('')
  const [restoreFeedback, setRestoreFeedback] = useState<
    { tone: 'success' | 'error'; message: string; detail?: string } | null
  >(null)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const syncAudio = () => {
      setLocalJukeboxMood(getJukeboxMood())
      setLocalAmbienceVolume(getAmbienceVolume())
      setLocalAmbienceScene(getAmbienceScene())
      setCurrentStudioTrack(getCurrentStudioTrack())
      setShuffleOn(getStudioShuffle())
    }
    syncAudio()
    return subscribeAudioMix(syncAudio)
  }, [])

  useEffect(() => {
    return () => {
      if (padTimerRef.current !== null) window.clearTimeout(padTimerRef.current)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      if (buzzTimerRef.current !== null) window.clearTimeout(buzzTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (perfMode !== 'auto') return
    const onResize = () => setViewportTick((t) => t + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [perfMode])

  const perfProfile = useMemo(() => {
    void viewportTick
    return resolvePerfProfile(perfMode)
  }, [perfMode, viewportTick])

  const currentVipTier = useMemo(
    () => getVipTierForWagered(totalWagered, bonusVipXp),
    [totalWagered, bonusVipXp],
  )
  const profileSummaryBadge = `${currentVipTier.name} · ${formatCompactGc(balance)}`

  const exportedSync = useMemo(() => {
    void syncRevision
    void balance
    void totalWagered
    void historyCount
    void bonusVipXp
    void vaultBalanceGc
    void unlockedRelicsCount
    void queuedBonusesCount
    void oddsMode
    return createProfileSyncCode()
  }, [
    syncRevision,
    balance,
    totalWagered,
    historyCount,
    bonusVipXp,
    vaultBalanceGc,
    unlockedRelicsCount,
    queuedBonusesCount,
    oddsMode,
  ])

  const handleCopySyncCode = async () => {
    const fresh = createProfileSyncCode()
    setSyncRevision((r) => r + 1)
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(fresh.code)
      } else {
        const helper = document.createElement('textarea')
        helper.value = fresh.code
        helper.setAttribute('readonly', '')
        helper.style.position = 'fixed'
        helper.style.opacity = '0'
        document.body.appendChild(helper)
        helper.select()
        document.execCommand('copy')
        document.body.removeChild(helper)
      }
      playSound('win')
      setCopiedSync(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedSync(false)
        copyTimerRef.current = null
      }, 2400)
    } catch {
      playSound('click')
      setRestoreFeedback({
        tone: 'error',
        message: 'Clipboard permission was blocked. Select and copy the code manually from the box above.',
      })
    }
  }

  const handleRestoreSyncCode = () => {
    const result = parseAndValidateSyncCode(restoreInput)
    if (!result.ok) {
      playSound('click')
      setRestoreFeedback({
        tone: 'error',
        message: result.error,
      })
      return
    }

    const { wallet, progression, oddsMode: nextOddsMode, bonusHunt } = result.payload

    // Hydrate all four stores via official Zustand APIs (triggers sanctioned persistence automatically)
    walletStore.setState({
      ...wallet,
      toasts: walletStore.getState().toasts,
    })
    progressionStore.setState({
      ...progression,
      pendingToasts: [],
      activeChestReward: null,
    })
    oddsModeStore.getState().setMode(nextOddsMode)
    bonusHuntStore.setState({
      ...bonusHunt,
      pendingReplay: null,
    })

    // Sync runtime audio & skin preferences
    applySkinToDocument(wallet.skin)
    audioEngine.setVolume(wallet.volume)
    audioEngine.setMuted(wallet.soundMuted)

    walletStore.getState().pushToast({
      id: `sync-restore-${Date.now().toString(36)}`,
      title: 'Profile Restored',
      message: `Synced ${result.summaryLabel} across all local stores.`,
      tone: 'success',
      createdAt: Date.now(),
    })

    playSound('win')
    setRestoreInput('')
    setSyncRevision((r) => r + 1)
    setRestoreFeedback({
      tone: 'success',
      message: `Verified & restored ${result.summaryLabel}!`,
      detail: `Hydrated wallet, VIP progression (${result.relicCount} relics), ${nextOddsMode} odds mode, and bonus hunt queue.`,
    })
  }

  const updateMasterVolume = (value: number) => {
    setAudioMasterVolume(value)
  }

  const updateSfxVolume = (value: number) => {
    setAudioSfxVolume(value)
  }

  const updateBgmVolume = (value: number) => {
    setAudioBgmVolume(value)
  }

  const updateAmbienceVolume = (value: number) => {
    setLocalAmbienceVolume(value)
    setAmbienceVolume(value)
  }

  const handleSelectAmbienceScene = (scene: AmbienceSceneId) => {
    playSound('click')
    triggerHaptic('tap')
    setLocalAmbienceScene(scene)
    setAmbienceScene(scene)
  }

  const handleSelectJukeboxMood = (mood: JukeboxMoodId) => {
    playSound('click')
    triggerHaptic('tap')
    if (mood !== 'silent' && !bgmEnabled) {
      setAudioMusicEnabled(true)
    }
    setJukeboxMood(mood)
    setLocalJukeboxMood(mood)
  }

  const handleInstallPwa = async () => {
    playSound('click')
    triggerHaptic('tap')
    if (canInstallPwa) {
      const outcome = await triggerPwaInstall()
      if (outcome === 'accepted') {
        setPwaTipVisible(false)
      } else if (outcome === 'unavailable') {
        setPwaTipVisible(true)
      }
      return
    }
    setPwaTipVisible((prev) => !prev)
  }

  const handleTestBuzz = () => {
    if (!hapticsEnabled) {
      setHapticsEnabled(true)
    }
    triggerHaptic('bigWin')
    playSound('slotJackpot')
    setBuzzPulse(true)
    if (buzzTimerRef.current !== null) window.clearTimeout(buzzTimerRef.current)
    buzzTimerRef.current = window.setTimeout(() => {
      setBuzzPulse(false)
      buzzTimerRef.current = null
    }, 650)
  }

  const triggerTestPad = (pad: SfxPadDef) => {
    if (soundMuted) {
      setAudioPrefs({ soundMuted: false })
      audioEngine.setMuted(false)
    }
    playSound(pad.event)
    setActivePadId(pad.id)
    if (padTimerRef.current !== null) window.clearTimeout(padTimerRef.current)
    padTimerRef.current = window.setTimeout(() => {
      setActivePadId(null)
      padTimerRef.current = null
    }, 360)
  }

  const rotate = () => {
    const next = rotateSeeds(clientSeed)
    setSeed(next.clientSeed)
    setClientSeed('')
  }

  const effectiveSfxPct = soundMuted ? 0 : Math.round(volume * sfxVolume * 100)
  const effectiveBgmPct = soundMuted || !bgmEnabled ? 0 : Math.round(volume * bgmVolume * 100)
  const syncSizeKb = (exportedSync.bytes / 1024).toFixed(1)

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 overflow-x-hidden px-4 py-8 text-[var(--text-primary)] sm:px-6">
      <header>
        <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[var(--accent-primary)]">
          Control Center
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight">Settings</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Tune Floor Odds Mode, mix studio audio buses, transfer your profile between PC and Phone, and manage your deterministic client seed.
        </p>
      </header>

      {/* Floor Odds Mode 3-Segment Radio Card */}
      <section className={`${panel} relative overflow-hidden`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[var(--accent-gold)]/75 to-transparent"
        />
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/12 text-[var(--accent-gold)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">Floor Odds Mode</h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Virtual GC volatility tuning · Provably-fair deterministic rolls stay verifiable in every mode
              </p>
            </div>
          </div>
          <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
            Virtual GC
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label="Floor Odds Mode"
          className="grid gap-3 sm:grid-cols-3"
        >
          {ODDS_MODES.map((cfg) => {
            const selected = oddsMode === cfg.id
            const isDefault = cfg.id === 'strict'
            const slotMods = oddsSlotWeightModifiers(cfg.id)
            const winLiftPct = Number(((cfg.winBoost - 1) * 100).toFixed(1))
            const payoutLiftPct = Number(((cfg.payoutBoost - 1) * 100).toFixed(1))
            const winLiftLabel =
              cfg.winBoost > 1 ? `+${winLiftPct}% win lift` : '1.00× win odds'
            const payoutLiftLabel =
              cfg.payoutBoost > 1 ? `+${payoutLiftPct}% payout` : '1.00× payout'
            const rtpCapLabel =
              cfg.id === 'strict'
                ? `≤ ${(cfg.maxRtp * 100).toFixed(0)}% Baseline`
                : `≤ ${(cfg.maxRtp * 100).toFixed(1)}%`

            return (
              <button
                key={cfg.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  playSound('click')
                  setOddsMode(cfg.id as OddsMode)
                }}
                className={`group relative flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${
                  selected
                    ? 'bg-[var(--bg-canvas)] shadow-[0_0_24px_rgba(0,0,0,0.35)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 hover:border-white/25 hover:bg-[var(--bg-canvas)]'
                }`}
                style={
                  selected
                    ? {
                        borderColor: cfg.accentHex,
                        boxShadow: `0 0 22px ${cfg.accentHex}24`,
                      }
                    : undefined
                }
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex flex-wrap items-center gap-1.5 text-xs font-black tracking-wide"
                      style={{ color: selected ? cfg.accentHex : 'var(--text-primary)' }}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: cfg.accentHex }}
                      />
                      {cfg.label}
                      {isDefault && (
                        <span className="rounded-full border border-sky-400/45 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.12em] text-sky-300">
                          Default
                        </span>
                      )}
                    </span>
                    <span
                      className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                        selected ? 'border-transparent text-[#04150a]' : 'border-[var(--border)]'
                      }`}
                      style={selected ? { backgroundColor: cfg.accentHex } : undefined}
                    >
                      {selected && <Check className="h-3 w-3 stroke-[3]" />}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-[var(--text-muted)]">
                    {cfg.subtitle}
                  </p>
                </div>

                <dl className="mt-3 space-y-1 border-t border-[var(--border)]/70 pt-2.5 text-[11px] tabular-nums">
                  <div className="flex items-center justify-between">
                    <dt className="text-[var(--text-muted)]">Win chance</dt>
                    <dd className="font-extrabold text-[var(--text-primary)]">{winLiftLabel}</dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[var(--text-muted)]">Payout lift</dt>
                    <dd className="font-extrabold text-[var(--text-primary)]">{payoutLiftLabel}</dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[var(--text-muted)]">RTP cap</dt>
                    <dd className="font-extrabold" style={{ color: cfg.accentHex }}>
                      {rtpCapLabel}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[var(--text-muted)]">Slot bonus</dt>
                    <dd className="font-extrabold text-[var(--text-secondary)]">
                      ~{slotMods.bonusCadenceTarget} spins
                    </dd>
                  </div>
                </dl>
              </button>
            )
          })}
        </div>
      </section>

      {/* Studio Audio Mixer + Interactive SFX Test Pad */}
      <section className={`${panel} relative overflow-hidden`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[var(--accent-primary)]/70 to-transparent"
        />

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)]">
              <Sliders className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">Studio Audio Mixer</h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                44.1 kHz Stereo · Independent Master, SFX &amp; Ambient BGM Buses
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !soundMuted
              setAudioPrefs({ soundMuted: next })
              audioEngine.setMuted(next)
              if (!next) playSound('click')
            }}
            aria-pressed={soundMuted}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-extrabold transition ${
              soundMuted
                ? 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 text-[var(--accent-danger)]'
                : 'border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
            }`}
          >
            {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            {soundMuted ? 'All Audio Muted' : 'Audio Active'}
          </button>
        </div>

        {/* 3 Independent Bus Sliders */}
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-4">
          {/* Master Volume */}
          <label className="block">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                <Volume2 className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                Master Volume
              </span>
              <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs font-black text-[var(--accent-primary)] tabular-nums">
                {Math.round(volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Master Volume"
              min="0"
              max="1"
              step="0.01"
              value={volume}
              onChange={(event) => updateMasterVolume(Number(event.target.value))}
              className="mt-2.5 w-full accent-[var(--accent-primary)]"
            />
          </label>

          {/* SFX Volume */}
          <label className="block border-t border-[var(--border)]/60 pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
                SFX Volume
                <span className="text-[10px] font-semibold normal-case tracking-normal text-[var(--text-muted)]">
                  (effective {effectiveSfxPct}%)
                </span>
              </span>
              <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
                {Math.round(sfxVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="SFX Volume"
              min="0"
              max="1"
              step="0.01"
              value={sfxVolume}
              onChange={(event) => updateSfxVolume(Number(event.target.value))}
              className="mt-2.5 w-full accent-[var(--accent-gold)]"
            />
          </label>

          {/* Music Volume (Ambient BGM) */}
          <div className="border-t border-[var(--border)]/60 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="bgm-volume-slider"
                className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]"
              >
                <Music className="h-3.5 w-3.5 text-[var(--accent-secondary)]" />
                Music Volume
                <span className="text-[10px] font-semibold normal-case tracking-normal text-[var(--text-muted)]">
                  (effective {effectiveBgmPct}%)
                </span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={bgmEnabled}
                  onClick={() => {
                    playSound('click')
                    setAudioMusicEnabled(!bgmEnabled)
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-extrabold transition ${
                    bgmEnabled
                      ? 'border-[var(--accent-secondary)]/55 bg-[var(--accent-secondary)]/15 text-[var(--accent-secondary-hover)]'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {bgmEnabled ? 'Music On' : 'Music Off'}
                </button>
                <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs font-black text-[var(--accent-secondary-hover)] tabular-nums">
                  {Math.round(bgmVolume * 100)}%
                </span>
              </div>
            </div>
            <input
              id="bgm-volume-slider"
              type="range"
              aria-label="Music Volume"
              min="0"
              max="1"
              step="0.01"
              value={bgmVolume}
              onChange={(event) => updateBgmVolume(Number(event.target.value))}
              className="mt-2.5 w-full accent-[var(--accent-secondary)]"
            />
          </div>

          {/* Room Ambience Volume + Scene Selector */}
          <div className="border-t border-[var(--border)]/60 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="ambience-volume-slider"
                className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]"
              >
                <Waves className="h-3.5 w-3.5 text-sky-300" />
                Room Ambience
              </label>
              <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs font-black text-sky-300 tabular-nums">
                {Math.round(ambienceVolume * 100)}%
              </span>
            </div>
            <input
              id="ambience-volume-slider"
              type="range"
              aria-label="Room Ambience Volume"
              min="0"
              max="1"
              step="0.01"
              value={ambienceVolume}
              onChange={(event) => updateAmbienceVolume(Number(event.target.value))}
              className="mt-2.5 w-full accent-sky-400"
            />
            <div
              role="radiogroup"
              aria-label="Room ambience scene"
              className="mt-2.5 flex flex-wrap gap-1.5"
            >
              {AMBIENCE_SCENES.map((scene) => {
                const selected = ambienceScene === scene.id
                return (
                  <button
                    key={scene.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    title={scene.subtitle}
                    onClick={() => handleSelectAmbienceScene(scene.id)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-extrabold transition ${
                      selected
                        ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.18)]'
                        : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {scene.label}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Studio BGM Jukebox Selector */}
        <div className="mt-5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                Studio BGM Jukebox
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Choose a global lounge mood or let each game room drive its own soundtrack.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-md border border-sky-400/35 bg-sky-500/12 px-2 py-0.5 text-[10px] font-black uppercase text-sky-300">
                {jukeboxMood}
              </span>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  openStudioJukebox()
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/55 bg-amber-400/15 px-2.5 py-1 text-[11px] font-black text-amber-200 transition hover:bg-amber-400/25"
              >
                <Sliders className="h-3 w-3" />
                Open Studio Jukebox &amp; Mixer
              </button>
            </div>
          </div>

          {/* Active CC0 Studio Track Card + Quick Transport */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-400/25 bg-[var(--bg-canvas)]/90 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full shadow-[0_0_8px_currentColor]"
                style={{
                  backgroundColor: currentStudioTrack.accentHex,
                  color: currentStudioTrack.accentHex,
                }}
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-black text-white">
                  {currentStudioTrack.title}
                </p>
                <p className="truncate text-[10.5px] font-semibold text-[var(--text-muted)]">
                  {currentStudioTrack.genre} · {currentStudioTrack.bpm} BPM · {currentStudioTrack.artist}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  prevStudioTrack()
                }}
                aria-label="Previous studio track"
                title="Previous track"
                className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:border-amber-400/45 hover:text-amber-200"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  nextStudioTrack()
                }}
                aria-label="Next studio track"
                title="Next track"
                className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:border-amber-400/45 hover:text-amber-200"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  toggleStudioShuffle()
                }}
                aria-label={shuffleOn ? 'Disable shuffle' : 'Enable shuffle'}
                aria-pressed={shuffleOn}
                title={shuffleOn ? 'Shuffle On' : 'Shuffle Off'}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-extrabold transition ${
                  shuffleOn
                    ? 'border-amber-400/65 bg-amber-400/18 text-amber-200'
                    : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                }`}
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span>Shuffle</span>
              </button>
            </div>
          </div>

          <div
            role="radiogroup"
            aria-label="Studio BGM Jukebox mood"
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {JUKEBOX_MOODS.map((mood) => {
              const selected = jukeboxMood === mood.id
              return (
                <button
                  key={mood.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handleSelectJukeboxMood(mood.id)}
                  className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition ${
                    selected
                      ? 'border-sky-400/70 bg-sky-500/15 text-white shadow-[0_0_16px_rgba(56,189,248,0.16)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-black text-white">{mood.label}</p>
                    <p className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                      {mood.subtitle}
                    </p>
                  </div>
                  <span
                    className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                      selected
                        ? 'border-sky-300 bg-sky-400 text-slate-950'
                        : 'border-[var(--border)]'
                    }`}
                  >
                    {selected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Interactive 6-Pad Studio SFX Test Pad */}
        <div className="mt-5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                SFX Test Pad
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Click any pad to audition remastered 44.1 kHz studio SFX at your current mixer levels.
              </p>
            </div>
            <span className="hidden rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--text-muted)] sm:inline">
              6 STUDIO STEMS
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {SFX_TEST_PADS.map((pad) => {
              const Icon = pad.icon
              const isFiring = activePadId === pad.id
              return (
                <button
                  key={pad.id}
                  type="button"
                  onClick={() => triggerTestPad(pad)}
                  className={`group flex items-center gap-2.5 rounded-xl border bg-[var(--bg-canvas)] px-3 py-2.5 text-left transition active:scale-[0.98] ${
                    isFiring
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 shadow-[0_0_18px_rgba(0,231,1,0.22)]'
                      : `border-[var(--border)] ${pad.accentClass}`
                  }`}
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-[var(--bg-panel)] transition group-hover:scale-105">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-extrabold text-[var(--text-primary)]">
                      {pad.label}
                    </span>
                    <span className="block truncate text-[10px] font-medium text-[var(--text-muted)]">
                      {pad.detail}
                    </span>
                  </span>
                  <Play className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-60 transition group-hover:opacity-100" />
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* Unlockable Casino Skin Gallery */}
      <section className={`${panel} relative overflow-hidden`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-amber-400/75 to-transparent"
        />
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-400/40 bg-amber-400/12 text-amber-300">
              <Palette className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">
                Unlockable Casino Skin Gallery
              </h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Switch your casino floor palette live · Unlock prestige skins via VIP Level or Wager Volume
              </p>
            </div>
          </div>
          <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[10px] font-black text-[var(--text-secondary)] tabular-nums">
            LV {level} · {formatCompactGc(totalWagered)} Vol
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CASINO_SKIN_CATALOG.map((skin) => {
            const unlocked = isCasinoSkinUnlocked(skin.id, level, totalWagered)
            const selected = activeSkin === skin.id
            const unlockText =
              skin.unlockLevel <= 0
                ? 'Unlocked by default'
                : skin.unlockWageredGc > 0
                  ? `LV ${skin.unlockLevel} or ${skin.unlockWageredGc.toLocaleString('en-US')} GC volume`
                  : `Unlocks at LV ${skin.unlockLevel}`

            return (
              <button
                key={skin.id}
                type="button"
                disabled={!unlocked}
                aria-pressed={selected}
                onClick={() => {
                  if (!unlocked) return
                  setSkin(skin.id)
                  playSound('chip')
                  triggerHaptic('tap')
                }}
                className={`flex flex-col justify-between rounded-2xl border p-3.5 text-left transition ${
                  selected
                    ? 'bg-[var(--bg-canvas)] shadow-[0_0_24px_rgba(0,0,0,0.35)]'
                    : unlocked
                      ? 'border-[var(--border)] bg-[var(--bg-canvas)]/75 hover:border-white/25 hover:bg-[var(--bg-canvas)]'
                      : 'cursor-not-allowed border-[var(--border)]/70 bg-[var(--bg-canvas)]/45 opacity-75'
                }`}
                style={
                  selected
                    ? {
                        borderColor: skin.accentHex,
                        boxShadow: `0 0 22px ${skin.accentHex}28`,
                      }
                    : undefined
                }
              >
                <div>
                  {/* Live Skin Swatch Preview Strip */}
                  <div
                    className="relative mb-3 flex h-12 items-center justify-between overflow-hidden rounded-xl border px-3"
                    style={{
                      backgroundColor: skin.swatchHex,
                      borderColor: `${skin.accentHex}55`,
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-5 w-5 rounded-full border-2 border-white/25 shadow-sm"
                        style={{ backgroundColor: skin.accentHex }}
                      />
                      <span className="text-[11px] font-black tracking-tight text-white">
                        {skin.name}
                      </span>
                    </div>
                    {selected ? (
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-black uppercase text-slate-950"
                        style={{ backgroundColor: skin.accentHex }}
                      >
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                        Active
                      </span>
                    ) : !unlocked ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[9px] font-black uppercase text-slate-200">
                        <Lock className="h-2.5 w-2.5" />
                        Locked
                      </span>
                    ) : null}
                  </div>

                  <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
                    {skin.tagline}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-white/8 pt-2 text-[10px] font-bold">
                  <span className="text-[var(--text-muted)]">{unlockText}</span>
                  <span
                    className="font-black uppercase"
                    style={{ color: unlocked ? skin.accentHex : 'var(--text-muted)' }}
                  >
                    {selected ? 'Applied' : unlocked ? 'Apply' : 'Locked'}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </section>

      {/* Device Performance & Compaction + PWA Install */}
      <section className={`${panel} relative overflow-hidden border-sky-400/25`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-sky-400/80 to-transparent"
        />

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-sky-400/40 bg-sky-500/12 text-sky-300">
              <Cpu className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">
                Device Performance &amp; Compaction
              </h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Tune canvas DPR cap, frame pacing, shader blur, and compact mobile mascot layout
              </p>
            </div>
          </div>

          <span
            className="rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.14em]"
            style={{
              borderColor:
                perfProfile.resolvedTier === 'ultra'
                  ? 'rgba(0, 231, 1, 0.45)'
                  : perfProfile.resolvedTier === 'balanced'
                    ? 'rgba(56, 189, 248, 0.45)'
                    : 'rgba(245, 196, 81, 0.45)',
              backgroundColor:
                perfProfile.resolvedTier === 'ultra'
                  ? 'rgba(0, 231, 1, 0.12)'
                  : perfProfile.resolvedTier === 'balanced'
                    ? 'rgba(56, 189, 248, 0.12)'
                    : 'rgba(245, 196, 81, 0.12)',
              color:
                perfProfile.resolvedTier === 'ultra'
                  ? '#00e701'
                  : perfProfile.resolvedTier === 'balanced'
                    ? '#38bdf8'
                    : '#f5c451',
            }}
          >
            Active: {perfProfile.resolvedTier}
          </span>
        </div>

        {/* 4-Tier Selector */}
        <div
          role="radiogroup"
          aria-label="Device Performance Tier"
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
        >
          {PERF_TIER_MODES.map((opt) => {
            const selected = perfMode === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setPerfMode(opt.id as PerfTierMode)
                }}
                className={`flex flex-col justify-between rounded-xl border p-3 text-left transition ${
                  selected
                    ? 'bg-[var(--bg-canvas)] shadow-[0_0_20px_rgba(0,0,0,0.32)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 hover:border-white/25 hover:bg-[var(--bg-canvas)]'
                }`}
                style={
                  selected
                    ? {
                        borderColor: opt.accentHex,
                        boxShadow: `0 0 18px ${opt.accentHex}24`,
                      }
                    : undefined
                }
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className="inline-flex items-center gap-1.5 text-xs font-black tracking-wide"
                    style={{ color: selected ? opt.accentHex : 'var(--text-primary)' }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: opt.accentHex }}
                    />
                    {opt.shortLabel}
                  </span>
                  <span
                    className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                      selected ? 'border-transparent text-[#04150a]' : 'border-[var(--border)]'
                    }`}
                    style={selected ? { backgroundColor: opt.accentHex } : undefined}
                  >
                    {selected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                  </span>
                </div>
                <p className="mt-1.5 text-[10px] leading-snug text-[var(--text-muted)]">
                  {opt.subtitle}
                </p>
              </button>
            )
          })}
        </div>

        {/* Resolved Profile Telemetry */}
        <dl className="mt-3.5 grid grid-cols-2 gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3 text-xs tabular-nums sm:grid-cols-4">
          <div className="rounded-lg border border-white/5 bg-[var(--bg-panel)]/70 px-2.5 py-2">
            <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              DPR cap
            </dt>
            <dd className="mt-0.5 font-mono text-sm font-black text-[var(--text-primary)]">
              {perfProfile.maxDpr}×
            </dd>
          </div>
          <div className="rounded-lg border border-white/5 bg-[var(--bg-panel)]/70 px-2.5 py-2">
            <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Target FPS
            </dt>
            <dd className="mt-0.5 font-mono text-sm font-black text-[var(--text-primary)]">
              {perfProfile.targetFps} FPS
              <span className="ml-1 text-[10px] font-semibold text-[var(--text-muted)]">
                ({perfProfile.idleFps} idle)
              </span>
            </dd>
          </div>
          <div className="rounded-lg border border-white/5 bg-[var(--bg-panel)]/70 px-2.5 py-2">
            <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Mobile Compact Mascot
            </dt>
            <dd className="mt-0.5 text-sm font-black text-sky-300">
              {perfProfile.compactMobileMascot ? 'Compact' : 'Full'}
            </dd>
          </div>
          <div className="rounded-lg border border-white/5 bg-[var(--bg-panel)]/70 px-2.5 py-2">
            <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Blur Shaders
            </dt>
            <dd
              className={`mt-0.5 text-sm font-black ${
                perfProfile.enableBlurFilters ? 'text-[#00e701]' : 'text-amber-300'
              }`}
            >
              {perfProfile.enableBlurFilters ? 'Enabled' : 'Disabled'}
            </dd>
          </div>
        </dl>

        {/* Native PWA Install Action Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)]/75 pt-4">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-emerald-400/40 bg-emerald-500/12 text-[#00e701]">
              <Download className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold leading-tight">Install GamPo App (PWA)</h3>
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                Full-screen home screen or desktop dock launch with fast shell asset caching
              </p>
            </div>
          </div>

          {pwaInstalled || standalonePwa ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/45 bg-[#00e701]/12 px-3 py-1.5 text-xs font-black text-[#00e701]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {standalonePwa ? 'Running Standalone' : 'App Installed'}
            </span>
          ) : canInstallPwa ? (
            <button
              type="button"
              onClick={handleInstallPwa}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black text-[#04180b] transition hover:brightness-110"
            >
              <Download className="h-3.5 w-3.5" />
              Install GamPo App (PWA)
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                Browser-Managed
              </span>
              <button
                type="button"
                onClick={handleInstallPwa}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-white/25"
              >
                <Download className="h-3.5 w-3.5" />
                Install Guide
              </button>
            </div>
          )}
        </div>

        {pwaTipVisible && !pwaInstalled && !standalonePwa && (
          <p className="mt-3 rounded-xl border border-white/10 bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
            <strong>iOS Safari:</strong> tap Share → <em>Add to Home Screen</em>.{' '}
            <strong>Android Chrome / Desktop:</strong> open the browser menu and choose{' '}
            <em>Install GamPo</em>.
          </p>
        )}
      </section>

      {/* Tactile Haptics / Phone Vibration */}
      <section className={`${panel} relative overflow-hidden`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-emerald-400/75 to-transparent"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-emerald-400/35 bg-emerald-500/12 text-emerald-300">
              <Vibrate className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">
                Tactile Haptics / Phone Vibration
              </h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Spin kicks, scatter teases, mine detonations, and big-win vibration bursts on mobile &amp; haptic devices
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTestBuzz}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-extrabold transition active:scale-[0.97] ${
                buzzPulse
                  ? 'border-amber-400 bg-amber-400/20 text-amber-200 shadow-[0_0_16px_rgba(245,196,81,0.35)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:border-amber-400/60 hover:text-amber-200'
              }`}
            >
              <Vibrate className={`h-3.5 w-3.5 ${buzzPulse ? 'animate-bounce' : ''}`} />
              {buzzPulse ? 'Buzzing!' : 'Test Buzz'}
            </button>

            <button
              type="button"
              aria-pressed={hapticsEnabled}
              onClick={() => {
                const next = !hapticsEnabled
                setHapticsEnabled(next)
                playSound('click')
                if (next) triggerHaptic('tap')
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-extrabold transition ${
                hapticsEnabled
                  ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {hapticsEnabled ? 'Vibration On' : 'Vibration Off'}
            </button>
          </div>
        </div>

        <p className="mt-3 text-[11px] text-[var(--text-muted)]">
          {reducedMotion
            ? 'Note: Reduced motion is currently enabled, which automatically pauses hardware vibration pulses.'
            : hapticsHardwareSupported
              ? 'Vibration API detected on this device — tactile patterns fire live across slots, grids, wheels, and cash-outs.'
              : 'Desktop browser detected — preference is saved and activates automatically on phones and vibration-capable devices.'}
        </p>
      </section>

      {/* Stream Broadcast Mode */}
      <section className={`${panel} relative overflow-hidden`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-rose-400/75 to-transparent"
        />
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-rose-400/35 bg-rose-500/12 text-rose-300">
              <Radio className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">Stream Broadcast Mode</h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Reactive live crowd chat ticker, floating Session Stream HUD, and hype perimeter aura
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-pressed={streamMode}
            onClick={() => {
              playSound('click')
              triggerHaptic('tap')
              setStreamMode(!streamMode)
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-extrabold transition ${
              streamMode
                ? 'border-rose-400/55 bg-rose-500/15 text-rose-200'
                : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${streamMode ? 'bg-rose-500' : 'bg-[var(--text-muted)]'}`}
            />
            {streamMode ? 'Broadcast On' : 'Broadcast Off'}
          </button>
        </div>

        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-3.5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <MessageCircle className="h-4 w-4 shrink-0 text-[#00e701]" />
              <div>
                <div className="text-xs font-bold text-[var(--text-primary)]">Crowd Chat</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Compact translucent crowd reactions to streaks, teases, and big multiplier hits.
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={!streamMode}
              aria-pressed={showCrowdChat}
              onClick={() => {
                playSound('click')
                setShowCrowdChat(!showCrowdChat)
              }}
              className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                showCrowdChat
                  ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
              }`}
            >
              {showCrowdChat ? 'Visible' : 'Hidden'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-[var(--border)]/60 pt-3">
            <div className="flex items-center gap-2.5">
              <Tv className="h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <div className="text-xs font-bold text-[var(--text-primary)]">Session HUD</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Floating Session Net GC, Peak ×, Streak meter, and 1-click Pin Best Hit pill.
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={!streamMode}
              aria-pressed={showSessionHud}
              onClick={() => {
                playSound('click')
                setShowSessionHud(!showSessionHud)
              }}
              className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                showSessionHud
                  ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
              }`}
            >
              {showSessionHud ? 'Visible' : 'Hidden'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-3 text-[11px] tabular-nums">
            <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
              <span>
                Session Net:{' '}
                <strong
                  className={
                    balance - sessionStartBalance >= 0 ? 'text-[#00e701]' : 'text-rose-400'
                  }
                >
                  {balance - sessionStartBalance >= 0 ? '+' : ''}
                  {formatCredits(round2(balance - sessionStartBalance))}
                </strong>
              </span>
              <span>
                Peak: <strong className="text-amber-300">{sessionPeakMult > 0 ? `${sessionPeakMult.toFixed(1)}×` : '—'}</strong>
              </span>
              <span>
                Streak: <strong className="text-orange-300">{sessionStreak}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                resetStreamSession()
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              Reset Session
            </button>
          </div>
        </div>
      </section>

      {/* Playback Speed & Motion */}
      <section className={panel}>
        <div className="mb-5 flex items-center gap-2">
          <AudioLines className="h-5 w-5 text-[var(--accent-secondary)]" />
          <h2 className="text-lg font-extrabold">Playback &amp; Motion</h2>
        </div>
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-bold">Instant / Turbo mode</div>
              <div className="text-xs text-[var(--text-muted)]">
                Accelerate animations and auto-round cadence across game workspaces.
              </div>
            </div>
            <button
              type="button"
              aria-pressed={turboMode}
              onClick={() => {
                playSound('click')
                setTurboMode(!turboMode)
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition ${
                turboMode
                  ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Zap className={`h-3.5 w-3.5 ${turboMode ? 'fill-current' : ''}`} />
              {turboMode ? 'Turbo On' : 'Standard'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-bold">Reduced motion</div>
              <div className="text-xs text-[var(--text-muted)]">
                Use calmer transitions and odometer stepping throughout the labs.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAudioPrefs({ reducedMotion: !reducedMotion })}
              className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                reducedMotion
                  ? 'border-[var(--accent-secondary)]/50 bg-[var(--accent-secondary)]/15 text-[var(--accent-secondary-hover)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {reducedMotion ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>
      </section>

      {/* Cross-Device Profile Sync Code (PC ↔ Phone) */}
      <section className={`${panel} relative overflow-hidden border-sky-400/30`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-sky-400/80 to-transparent"
        />

        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-sky-400/40 bg-sky-500/12 text-sky-300">
              <ArrowLeftRight className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold leading-tight">
                Cross-Device Profile Sync Code
              </h2>
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Transfer your Virtual GC profile between Desktop and Phone in 2 seconds
              </p>
            </div>
          </div>

          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-black tabular-nums"
            style={{
              borderColor: `${currentVipTier.accent}60`,
              backgroundColor: `${currentVipTier.accent}18`,
              color: currentVipTier.accent,
            }}
          >
            <Smartphone className="h-3.5 w-3.5" />
            {profileSummaryBadge}
          </span>
        </div>

        <p className="text-xs leading-5 text-[var(--text-secondary)]">
          Bundles your Virtual GC wallet, VIP progression &amp; relics, Floor Odds Mode,
          and Bonus Hunt queue into a checksum-verified{' '}
          <code className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
            GAMPO1
          </code>{' '}
          transfer string. Zero accounts or servers required.
        </p>

        {/* Export Sync Code Block */}
        <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#00e701]" />
              <span className="text-xs font-black uppercase tracking-wider text-white">
                Export Sync Code
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
              <span>Vault {formatCompactGc(vaultBalanceGc)}</span>
              <span>·</span>
              <span>{unlockedRelicsCount} relics</span>
              <span>·</span>
              <span>{queuedBonusesCount} queued</span>
              <span>·</span>
              <span className="font-mono text-sky-300">{syncSizeKb} KB</span>
            </div>
          </div>

          <div className="max-h-20 overflow-y-auto break-all rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)] select-all">
            {exportedSync.code}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setSyncRevision((r) => r + 1)
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Snapshot
            </button>

            <button
              type="button"
              onClick={handleCopySyncCode}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-4 py-2 text-xs font-black text-[#04180b] transition hover:brightness-110"
            >
              {copiedSync ? (
                <>
                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                  Copied Sync Code!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Sync Code
                </>
              )}
            </button>
          </div>
        </div>

        {/* Restore Sync Code Block */}
        <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label
              htmlFor="gampo-restore-sync-input"
              className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-wider text-white"
            >
              <Upload className="h-4 w-4 text-sky-300" />
              Restore Sync Code
            </label>
            <span className="text-[10px] font-semibold text-[var(--text-muted)]">
              FNV-1a verified before hydrating stores
            </span>
          </div>

          <textarea
            id="gampo-restore-sync-input"
            value={restoreInput}
            onChange={(event) => {
              setRestoreInput(event.target.value)
              if (restoreFeedback) setRestoreFeedback(null)
            }}
            rows={3}
            placeholder="Paste GAMPO1-<checksum>-<base64> code from your other device..."
            className="w-full resize-none break-all rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-sky-400"
          />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-muted)]">
              Validates prefix, FNV-1a checksum &amp; field types before overwriting.
            </span>
            <button
              type="button"
              onClick={handleRestoreSyncCode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/15 px-4 py-2 text-xs font-black text-sky-200 transition hover:bg-sky-500/25"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Verify &amp; Restore Profile
            </button>
          </div>

          {restoreFeedback && (
            <div
              role="status"
              className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                restoreFeedback.tone === 'success'
                  ? 'border-[#00e701]/45 bg-[#00e701]/12 text-[#00e701]'
                  : 'border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/12 text-rose-300'
              }`}
            >
              {restoreFeedback.tone === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="font-black">{restoreFeedback.message}</p>
                {restoreFeedback.detail && (
                  <p className="mt-0.5 text-[11px] opacity-90">{restoreFeedback.detail}</p>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Client Seed */}
      <section className={panel}>
        <div className="mb-4 flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-[var(--accent-gold)]" />
          <h2 className="text-lg font-extrabold">Client Seed</h2>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">
          The client seed participates in deterministic roll verification. Rotate it when you want a fresh sequence.
        </p>
        <div className="mt-4 break-all rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2.5 font-mono text-xs text-[var(--text-secondary)]">
          {seed}
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            value={clientSeed}
            onChange={(event) => setClientSeed(event.target.value)}
            placeholder="Optional custom seed"
            className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent-secondary)]"
          />
          <button
            type="button"
            onClick={rotate}
            className="gampo-cta-primary inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-extrabold"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Rotate Seed
          </button>
        </div>
      </section>

      {/* Virtual GC Balance Reset */}
      <section className={`${panel} border-[var(--accent-danger)]/30`}>
        <div className="mb-4 flex items-center gap-2">
          <Gauge className="h-5 w-5 text-[var(--accent-danger)]" />
          <h2 className="text-lg font-extrabold">Virtual GC Balance</h2>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">
          Reset your local Virtual GC balance and ledger to the starting allocation.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-[var(--text-secondary)] tabular-nums">
            Current <strong className="text-[var(--text-primary)]">{formatCredits(balance)}</strong>{' '}
            <span className="text-[var(--text-muted)]">· start {formatCredits(STARTING_BALANCE)}</span>
          </div>
          {resetOpen ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  resetBalance()
                  setResetOpen(false)
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-danger)] px-3 py-2 text-xs font-bold text-white"
              >
                <Check className="h-4 w-4" />
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setResetOpen(false)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="rounded-lg border border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/10 px-3 py-2 text-xs font-bold text-[var(--accent-danger)] transition hover:bg-[var(--accent-danger)]/20"
            >
              Reset Balance
            </button>
          )}
        </div>
      </section>

      <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-4 text-xs text-[var(--text-muted)]">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#00e701]" />
          <span>
            <strong className="text-[var(--text-primary)]">Virtual Currency Notice:</strong> GamPo
            operates exclusively on Virtual GC — no real money is ever wagered, paid out, or at risk.
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Volume2 className="h-3.5 w-3.5 shrink-0" />
          <span>Preferences are saved automatically to your local player profile.</span>
        </div>
      </div>
    </main>
  )
}
