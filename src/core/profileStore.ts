import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { catalogBySlug } from './catalog'
import { dailyVaultStore } from './dailyVaultStore'
import { round2 } from './format'
import { progressionStore } from './progressionStore'
import { sprintRaceStore } from './sprintRaceStore'
import { walletStore } from './walletStore'
import type { GameSlug, LedgerEntry } from './types'

export const PROFILE_STORAGE_KEY = 'gampo_v2_profile'
export const DEFAULT_DISPLAY_NAME = 'HighRoller'
export const DEFAULT_AVATAR_ID = 'host-poker'
export const DEFAULT_BIO_TAG = 'VIP Floor Regular'
export const MIN_DISPLAY_NAME_LENGTH = 2
export const MAX_DISPLAY_NAME_LENGTH = 20
export const MAX_BIO_TAG_LENGTH = 48

export interface ProfileAvatarDef {
    id: string
    label: string
    src: string
    accentHex: string
}

export const PROFILE_AVATARS: readonly ProfileAvatarDef[] = [
    {
        id: 'host-blackjack',
        label: 'Blackjack Host',
        src: '/assets/games/hosts/host-blackjack-win.webp',
        accentHex: '#f5c451',
    },
    {
        id: 'host-roulette',
        label: 'Roulette Host',
        src: '/assets/games/hosts/host-roulette-win.webp',
        accentHex: '#ef4444',
    },
    {
        id: 'host-baccarat',
        label: 'Baccarat Host',
        src: '/assets/games/hosts/host-baccarat-win.webp',
        accentHex: '#10b981',
    },
    {
        id: 'host-poker',
        label: 'Poker Host',
        src: '/assets/games/hosts/host-poker-win.webp',
        accentHex: '#d49b27',
    },
    {
        id: 'host-gameshow',
        label: 'Studio Show Host',
        src: '/assets/games/hosts/host-gameshow-win.webp',
        accentHex: '#ec4899',
    },
    {
        id: 'host-vault',
        label: 'Vault Host',
        src: '/assets/games/hosts/host-vault-win.webp',
        accentHex: '#38bdf8',
    },
    {
        id: 'celestial-princess',
        label: 'Starlight Princess',
        src: '/assets/games/slots/mascots/celestial-princess.webp',
        accentHex: '#f472b6',
    },
    {
        id: 'ghostblade-strike',
        label: 'Ghostblade Ronin',
        src: '/assets/games/slots/mascots/ghostblade-strike.webp',
        accentHex: '#5fd1ff',
    },
] as const

const VALID_AVATAR_IDS = new Set<string>(PROFILE_AVATARS.map((a) => a.id))

export function getProfileAvatarById(avatarId: string): ProfileAvatarDef {
    return PROFILE_AVATARS.find((item) => item.id === avatarId) ?? PROFILE_AVATARS[3]
}

export type TrophyCategory = 'slots' | 'originals' | 'tables' | 'markets' | 'cs2' | 'vip'

export interface TrophyEvalContext {
    history: readonly LedgerEntry[]
    totalWagered: number
    totalWon: number
    level: number
    favorites: readonly GameSlug[]
    recentlyPlayed: readonly GameSlug[]
    bestMultiplierByGame: Readonly<Record<string, number>>
    casesOpenedCount: number
    discoveredSkinIds: readonly string[]
    vipVaultGc: number
    bestMultiplier: number
    totalDaysClaimed: number
    wheelSpinCount: number
    claimedPodiumRaceIds: readonly string[]
    sprintPlayerWagered: number
}

export interface TrophyDef {
    id: string
    title: string
    description: string
    category: TrophyCategory
    icon: string
    target: number
    rewardGc: number
    rewardXp: number
    getProgress: (ctx: TrophyEvalContext) => number
}

export interface TrophyProgressItem {
    id: string
    title: string
    description: string
    category: TrophyCategory
    icon: string
    target: number
    current: number
    pct: number
    rewardGc: number
    rewardXp: number
    unlocked: boolean
    claimed: boolean
    claimable: boolean
}

export interface ClaimTrophyResult {
    ok: boolean
    trophyId: string
    rewardGc: number
    rewardXp: number
    reason?: string
}

export interface ProfileStatsSummary {
    totalBets: number
    totalWagered: number
    totalWon: number
    netProfit: number
    winRatePct: number
    bestMultiplier: number
    favoriteGameSlug: string | null
    pnlSeries: number[]
    unlockedCount: number
    claimedCount: number
    totalTrophies: number
}

const MARKET_SLUGS = new Set<string>(['leverage-arena', 'stock-market-live', 'pulse-markets'])
const CS2_SLUGS = new Set<string>(['cases', 'upgrader', 'roll', 'packs', 'diceduels', 'clucknboom'])
const TABLE_SLUGS = new Set<string>([
    'blackjack',
    'baccarat',
    'poker',
    'war',
    'videopoker',
    'sicbo',
    'roulette',
    'lightning-roulette',
    'dragon-tiger',
    'bac-bo',
])

function isSlotGame(slug?: string): boolean {
    if (!slug) return false
    return catalogBySlug[slug]?.category === 'slots'
}

function isTableGame(slug?: string): boolean {
    if (!slug) return false
    if (TABLE_SLUGS.has(slug)) return true
    return catalogBySlug[slug]?.category === 'tables'
}

function isMarketGame(slug?: string): boolean {
    if (!slug) return false
    return MARKET_SLUGS.has(slug)
}

function isCs2Game(slug?: string): boolean {
    if (!slug) return false
    return CS2_SLUGS.has(slug)
}

function isOriginalGame(slug?: string): boolean {
    if (!slug) return false
    if (isMarketGame(slug) || isCs2Game(slug) || isSlotGame(slug) || isTableGame(slug)) return false
    const cat = catalogBySlug[slug]?.category
    return cat === 'originals' || cat === 'arcade'
}

function countStakesBy(ctx: TrophyEvalContext, predicate: (slug: string) => boolean): number {
    let count = 0
    for (const entry of ctx.history) {
        if (entry.kind === 'stake' && entry.game && predicate(entry.game)) {
            count += 1
        }
    }
    return count
}

function sumWageredBy(ctx: TrophyEvalContext, predicate: (slug: string) => boolean): number {
    let sum = 0
    for (const entry of ctx.history) {
        if (entry.kind === 'stake' && entry.game && predicate(entry.game)) {
            sum += Math.abs(entry.amount)
        }
    }
    return round2(sum)
}

function countWinsBy(ctx: TrophyEvalContext, predicate: (slug: string) => boolean): number {
    let wins = 0
    const lastStakeByGame = new Map<string, number>()
    for (const entry of ctx.history) {
        if (!entry.game || !predicate(entry.game)) continue
        if (entry.kind === 'stake') {
            lastStakeByGame.set(entry.game, Math.abs(entry.amount))
        } else if (entry.kind === 'return' && entry.meta?.rollback !== true) {
            const stake = lastStakeByGame.get(entry.game) ?? 0
            if (entry.amount > stake && entry.amount > 0) {
                wins += 1
            }
            lastStakeByGame.delete(entry.game)
        }
    }
    return wins
}

function countDistinctGamesBy(ctx: TrophyEvalContext, predicate: (slug: string) => boolean): number {
    const distinct = new Set<string>()
    for (const entry of ctx.history) {
        if (entry.kind === 'stake' && entry.game && predicate(entry.game)) {
            distinct.add(entry.game)
        }
    }
    for (const slug of ctx.recentlyPlayed) {
        if (predicate(slug)) distinct.add(slug)
    }
    return distinct.size
}

function bestMultBy(ctx: TrophyEvalContext, predicate: (slug: string) => boolean): number {
    let best = 0
    for (const [slug, mult] of Object.entries(ctx.bestMultiplierByGame)) {
        if (predicate(slug) && Number.isFinite(mult) && mult > best) {
            best = mult
        }
    }
    const lastStakeByGame = new Map<string, number>()
    for (const entry of ctx.history) {
        if (!entry.game || !predicate(entry.game)) continue
        if (entry.kind === 'stake') {
            lastStakeByGame.set(entry.game, Math.abs(entry.amount))
        } else if (entry.kind === 'return' && entry.meta?.rollback !== true) {
            const metaMult = Number(entry.meta?.multiplier)
            const stake = lastStakeByGame.get(entry.game) ?? 0
            const ratio = stake > 0 ? entry.amount / stake : 0
            const m = Number.isFinite(metaMult) && metaMult > 0 ? metaMult : ratio
            if (Number.isFinite(m) && m > best) best = m
            lastStakeByGame.delete(entry.game)
        }
    }
    return round2(best)
}

export const TROPHY_CATALOG: readonly TrophyDef[] = [
    // Slots (4)
    {
        id: 'slots-reel-ignition',
        title: 'Reel Ignition',
        description: 'Spin any slot cabinet 5 times.',
        category: 'slots',
        icon: 'sparkles',
        target: 5,
        rewardGc: 500,
        rewardXp: 50,
        getProgress: (ctx) => countStakesBy(ctx, isSlotGame),
    },
    {
        id: 'slots-cabinet-devotee',
        title: 'Cabinet Devotee',
        description: 'Complete 50 spins across the Slot Studio.',
        category: 'slots',
        icon: 'flame',
        target: 50,
        rewardGc: 2_500,
        rewardXp: 150,
        getProgress: (ctx) => countStakesBy(ctx, isSlotGame),
    },
    {
        id: 'slots-25x-strike',
        title: 'Slot 25× Strike',
        description: 'Land a 25× or higher win multiplier on any slot.',
        category: 'slots',
        icon: 'crown',
        target: 25,
        rewardGc: 5_000,
        rewardXp: 250,
        getProgress: (ctx) => bestMultBy(ctx, isSlotGame),
    },
    {
        id: 'slots-studio-hopper',
        title: 'Studio Hopper',
        description: 'Play 5 different slot titles across the floor.',
        category: 'slots',
        icon: 'compass',
        target: 5,
        rewardGc: 3_000,
        rewardXp: 200,
        getProgress: (ctx) => countDistinctGamesBy(ctx, isSlotGame),
    },

    // Originals (4)
    {
        id: 'originals-arcade-debut',
        title: 'Arcade Debut',
        description: 'Complete 10 rounds in Originals or Arcade games.',
        category: 'originals',
        icon: 'zap',
        target: 10,
        rewardGc: 500,
        rewardXp: 50,
        getProgress: (ctx) => countStakesBy(ctx, isOriginalGame),
    },
    {
        id: 'originals-multiplier-hunter',
        title: 'Multiplier Hunter',
        description: 'Score a 10× or higher multiplier in Originals.',
        category: 'originals',
        icon: 'rocket',
        target: 10,
        rewardGc: 2_000,
        rewardXp: 150,
        getProgress: (ctx) => bestMultBy(ctx, isOriginalGame),
    },
    {
        id: 'originals-floor-explorer',
        title: 'Floor Explorer',
        description: 'Play 6 distinct Originals or Arcade games.',
        category: 'originals',
        icon: 'grid',
        target: 6,
        rewardGc: 2_500,
        rewardXp: 175,
        getProgress: (ctx) => countDistinctGamesBy(ctx, isOriginalGame),
    },
    {
        id: 'originals-volume-pro',
        title: 'Original Volume Pro',
        description: 'Wager 10,000 GC across Originals and Arcade.',
        category: 'originals',
        icon: 'trophy',
        target: 10_000,
        rewardGc: 6_000,
        rewardXp: 300,
        getProgress: (ctx) => sumWageredBy(ctx, isOriginalGame),
    },

    // Tables (4)
    {
        id: 'tables-velvet-seat',
        title: 'Velvet Seat',
        description: 'Play 5 hands or spins at VIP Table games.',
        category: 'tables',
        icon: 'spade',
        target: 5,
        rewardGc: 500,
        rewardXp: 50,
        getProgress: (ctx) => countStakesBy(ctx, isTableGame),
    },
    {
        id: 'tables-salon-winner',
        title: 'Salon Winner',
        description: 'Win 15 settled rounds at VIP Table games.',
        category: 'tables',
        icon: 'award',
        target: 15,
        rewardGc: 3_000,
        rewardXp: 200,
        getProgress: (ctx) => countWinsBy(ctx, isTableGame),
    },
    {
        id: 'tables-connoisseur',
        title: 'Table Connoisseur',
        description: 'Play 4 distinct VIP Table games.',
        category: 'tables',
        icon: 'gem',
        target: 4,
        rewardGc: 2_500,
        rewardXp: 175,
        getProgress: (ctx) => countDistinctGamesBy(ctx, isTableGame),
    },
    {
        id: 'tables-high-stakes-salon',
        title: 'High-Stakes Salon',
        description: 'Wager 15,000 GC across VIP Tables.',
        category: 'tables',
        icon: 'shield',
        target: 15_000,
        rewardGc: 7_500,
        rewardXp: 350,
        getProgress: (ctx) => sumWageredBy(ctx, isTableGame),
    },

    // Markets (4)
    {
        id: 'markets-floor-opening',
        title: 'Floor Opening',
        description: 'Execute 3 positions across Markets & Trading games.',
        category: 'markets',
        icon: 'trending-up',
        target: 3,
        rewardGc: 750,
        rewardXp: 75,
        getProgress: (ctx) => countStakesBy(ctx, isMarketGame),
    },
    {
        id: 'markets-green-candle',
        title: 'Green Candle',
        description: 'Close 5 profitable trades across Markets.',
        category: 'markets',
        icon: 'activity',
        target: 5,
        rewardGc: 2_500,
        rewardXp: 175,
        getProgress: (ctx) => countWinsBy(ctx, isMarketGame),
    },
    {
        id: 'markets-leverage-sniper',
        title: 'Leverage Sniper',
        description: 'Hit a 5× or higher payout multiplier in Markets.',
        category: 'markets',
        icon: 'target',
        target: 5,
        rewardGc: 4_000,
        rewardXp: 250,
        getProgress: (ctx) => bestMultBy(ctx, isMarketGame),
    },
    {
        id: 'markets-desk-volume',
        title: 'Desk Volume King',
        description: 'Wager 20,000 GC across Markets & Trading.',
        category: 'markets',
        icon: 'bar-chart',
        target: 20_000,
        rewardGc: 8_000,
        rewardXp: 400,
        getProgress: (ctx) => sumWageredBy(ctx, isMarketGame),
    },

    // CS2 (4)
    {
        id: 'cs2-armory-unboxer',
        title: 'Armory Unboxer',
        description: 'Open 3 CS2 cases, souvenirs, or capsules.',
        category: 'cs2',
        icon: 'box',
        target: 3,
        rewardGc: 750,
        rewardXp: 75,
        getProgress: (ctx) => ctx.casesOpenedCount,
    },
    {
        id: 'cs2-skin-collector',
        title: 'Skin Collector',
        description: 'Discover 10 unique skins in your CS2 stash.',
        category: 'cs2',
        icon: 'layers',
        target: 10,
        rewardGc: 3_000,
        rewardXp: 200,
        getProgress: (ctx) => ctx.discoveredSkinIds.length,
    },
    {
        id: 'cs2-arena-regular',
        title: 'CS2 Arena Regular',
        description: 'Play 15 rounds across CS2 Arena games.',
        category: 'cs2',
        icon: 'crosshair',
        target: 15,
        rewardGc: 2_500,
        rewardXp: 175,
        getProgress: (ctx) => countStakesBy(ctx, isCs2Game),
    },
    {
        id: 'cs2-covert-collector',
        title: 'Covert Unboxer',
        description: 'Open 15 CS2 containers in total.',
        category: 'cs2',
        icon: 'star',
        target: 15,
        rewardGc: 7_500,
        rewardXp: 350,
        getProgress: (ctx) => ctx.casesOpenedCount,
    },

    // VIP (4)
    {
        id: 'vip-daily-safe-keeper',
        title: 'Daily Safe Keeper',
        description: 'Claim 3 Daily Vault calendar check-ins.',
        category: 'vip',
        icon: 'calendar',
        target: 3,
        rewardGc: 1_500,
        rewardXp: 125,
        getProgress: (ctx) => ctx.totalDaysClaimed,
    },
    {
        id: 'vip-wheel-regular',
        title: 'Wheel Regular',
        description: 'Spin the Daily Lucky Wheel 3 times.',
        category: 'vip',
        icon: 'disc',
        target: 3,
        rewardGc: 2_000,
        rewardXp: 150,
        getProgress: (ctx) => ctx.wheelSpinCount,
    },
    {
        id: 'vip-gc-safe-steward',
        title: 'GC Safe Steward',
        description: 'Hold at least 5,000 GC inside your VIP GC Safe.',
        category: 'vip',
        icon: 'lock',
        target: 5_000,
        rewardGc: 4_000,
        rewardXp: 250,
        getProgress: (ctx) => ctx.vipVaultGc,
    },
    {
        id: 'vip-sprint-podium',
        title: 'Sprint Podium Champ',
        description: 'Claim a Top-3 Sprint Race podium reward.',
        category: 'vip',
        icon: 'medal',
        target: 1,
        rewardGc: 10_000,
        rewardXp: 500,
        getProgress: (ctx) => ctx.claimedPodiumRaceIds.length,
    },
] as const

const TROPHY_BY_ID = new Map<string, TrophyDef>(TROPHY_CATALOG.map((item) => [item.id, item]))

export function sanitizeDisplayName(raw: unknown): string {
    if (typeof raw !== 'string') return DEFAULT_DISPLAY_NAME
    const cleaned = raw
        .replace(/[^\p{L}\p{N}_\-\s.]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_DISPLAY_NAME_LENGTH)
        .trim()
    if (cleaned.length < MIN_DISPLAY_NAME_LENGTH) return DEFAULT_DISPLAY_NAME
    return cleaned
}

export function sanitizeBioTag(raw: unknown): string {
    if (typeof raw !== 'string') return DEFAULT_BIO_TAG
    const cleaned = raw
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_BIO_TAG_LENGTH)
        .trim()
    return cleaned.length > 0 ? cleaned : DEFAULT_BIO_TAG
}

function sanitizeAvatarId(raw: unknown): string {
    if (typeof raw === 'string' && VALID_AVATAR_IDS.has(raw.trim())) {
        return raw.trim()
    }
    return DEFAULT_AVATAR_ID
}

function sanitizeClaimedTrophyIds(raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of raw) {
        if (typeof item !== 'string') continue
        const trimmed = item.trim()
        if (!trimmed || seen.has(trimmed) || !TROPHY_BY_ID.has(trimmed)) continue
        seen.add(trimmed)
        out.push(trimmed)
    }
    return out
}

export function buildTrophyEvalContext(): TrophyEvalContext {
    const wallet = walletStore.getState()
    const progression = progressionStore.getState()
    const dailyVault = dailyVaultStore.getState()
    const sprintRace = sprintRaceStore.getState()

    let bestMultiplier = 0
    for (const val of Object.values(wallet.bestMultiplierByGame)) {
        if (Number.isFinite(val) && val > bestMultiplier) bestMultiplier = val
    }
    for (const relic of progression.unlockedRelics) {
        if (Number.isFinite(relic.multiplier) && relic.multiplier > bestMultiplier) {
            bestMultiplier = relic.multiplier
        }
    }
    for (const hit of wallet.flexVaultHits) {
        if (Number.isFinite(hit.multiplier) && hit.multiplier > bestMultiplier) {
            bestMultiplier = hit.multiplier
        }
    }

    return {
        history: wallet.history,
        totalWagered: wallet.totalWagered,
        totalWon: wallet.totalWon,
        level: wallet.level,
        favorites: wallet.favorites,
        recentlyPlayed: wallet.recentlyPlayed,
        bestMultiplierByGame: wallet.bestMultiplierByGame,
        casesOpenedCount: wallet.casesOpenedCount,
        discoveredSkinIds: wallet.discoveredSkinIds,
        vipVaultGc: progression.vaultBalanceGc,
        bestMultiplier: round2(bestMultiplier),
        totalDaysClaimed: dailyVault.totalDaysClaimed,
        wheelSpinCount: dailyVault.wheelSpinCount,
        claimedPodiumRaceIds: sprintRace.claimedPodiumRaceIds,
        sprintPlayerWagered: sprintRace.playerWagered,
    }
}

export function evaluateTrophyProgress(
    claimedTrophyIds: readonly string[],
    ctx: TrophyEvalContext = buildTrophyEvalContext(),
): TrophyProgressItem[] {
    const claimedSet = new Set(claimedTrophyIds)
    return TROPHY_CATALOG.map((trophy) => {
        const rawProgress = trophy.getProgress(ctx)
        const current = Number.isFinite(rawProgress) ? Math.max(0, round2(rawProgress)) : 0
        const pct = trophy.target > 0 ? Math.min(100, Math.round((current / trophy.target) * 100)) : 100
        const unlocked = current >= trophy.target
        const claimed = claimedSet.has(trophy.id)
        return {
            id: trophy.id,
            title: trophy.title,
            description: trophy.description,
            category: trophy.category,
            icon: trophy.icon,
            target: trophy.target,
            current,
            pct,
            rewardGc: trophy.rewardGc,
            rewardXp: trophy.rewardXp,
            unlocked,
            claimed,
            claimable: unlocked && !claimed,
        }
    })
}

export interface ProfilePersistedState {
    displayName: string
    avatarId: string
    bioTag: string
    claimedTrophyIds: string[]
}

export interface ProfileState extends ProfilePersistedState {
    setDisplayName: (name: string) => void
    setAvatarId: (id: string) => void
    setBioTag: (tag: string) => void
    claimTrophy: (id: string) => ClaimTrophyResult
    getTrophyProgressList: () => TrophyProgressItem[]
    getProfileStats: () => ProfileStatsSummary
    resetProfile: () => void
}

const DEFAULT_PERSISTED: ProfilePersistedState = {
    displayName: DEFAULT_DISPLAY_NAME,
    avatarId: DEFAULT_AVATAR_ID,
    bioTag: DEFAULT_BIO_TAG,
    claimedTrophyIds: [],
}

function loadProfile(): ProfilePersistedState {
    const stored = readStorage<Partial<ProfilePersistedState> | null>(PROFILE_STORAGE_KEY, null)
    if (!stored || typeof stored !== 'object') {
        return { ...DEFAULT_PERSISTED, claimedTrophyIds: [] }
    }
    return {
        displayName: sanitizeDisplayName(stored.displayName),
        avatarId: sanitizeAvatarId(stored.avatarId),
        bioTag: sanitizeBioTag(stored.bioTag),
        claimedTrophyIds: sanitizeClaimedTrophyIds(stored.claimedTrophyIds),
    }
}

function extractPersisted(state: ProfileState): ProfilePersistedState {
    return {
        displayName: state.displayName,
        avatarId: state.avatarId,
        bioTag: state.bioTag,
        claimedTrophyIds: state.claimedTrophyIds,
    }
}

const initialProfile = loadProfile()

export const profileStore = create<ProfileState>((set, get) => ({
    ...initialProfile,

    setDisplayName(name) {
        set({ displayName: sanitizeDisplayName(name) })
    },

    setAvatarId(id) {
        if (typeof id !== 'string' || !VALID_AVATAR_IDS.has(id.trim())) return
        set({ avatarId: id.trim() })
    },

    setBioTag(tag) {
        set({ bioTag: sanitizeBioTag(tag) })
    },

    claimTrophy(id) {
        const trophy = TROPHY_BY_ID.get(id)
        if (!trophy) {
            return {
                ok: false,
                trophyId: id,
                rewardGc: 0,
                rewardXp: 0,
                reason: 'Unknown achievement trophy.',
            }
        }

        const state = get()
        if (state.claimedTrophyIds.includes(trophy.id)) {
            return {
                ok: false,
                trophyId: trophy.id,
                rewardGc: 0,
                rewardXp: 0,
                reason: 'Achievement trophy reward already claimed.',
            }
        }

        const ctx = buildTrophyEvalContext()
        const progress = trophy.getProgress(ctx)
        if (!Number.isFinite(progress) || progress < trophy.target) {
            return {
                ok: false,
                trophyId: trophy.id,
                rewardGc: 0,
                rewardXp: 0,
                reason: 'Achievement trophy requirement not yet reached.',
            }
        }

        const credited = walletStore.getState().claimPracticeCredits(trophy.rewardGc)
        if (!credited) {
            return {
                ok: false,
                trophyId: trophy.id,
                rewardGc: 0,
                rewardXp: 0,
                reason: 'Unable to credit trophy Virtual GC reward.',
            }
        }

        if (trophy.rewardXp > 0) {
            walletStore.getState().addXp(trophy.rewardXp)
            progressionStore.setState((prev) => ({
                bonusVipXp: prev.bonusVipXp + trophy.rewardXp,
            }))
        }

        set({
            claimedTrophyIds: [...state.claimedTrophyIds, trophy.id],
        })

        return {
            ok: true,
            trophyId: trophy.id,
            rewardGc: trophy.rewardGc,
            rewardXp: trophy.rewardXp,
        }
    },

    getTrophyProgressList() {
        return evaluateTrophyProgress(get().claimedTrophyIds)
    },

    getProfileStats() {
        const state = get()
        const wallet = walletStore.getState()
        const ctx = buildTrophyEvalContext()
        const trophies = evaluateTrophyProgress(state.claimedTrophyIds, ctx)

        const countsByGame = new Map<string, number>()
        let stakeCount = 0
        let settledWins = 0
        let runningPnl = 0
        const pnlSeries: number[] = []
        let pendingStakeAmount: number | null = null

        for (const entry of wallet.history) {
            if (entry.kind === 'stake') {
                const amt = Math.abs(entry.amount)
                stakeCount += 1
                runningPnl = round2(runningPnl - amt)
                pendingStakeAmount = amt
                if (entry.game) {
                    countsByGame.set(entry.game, (countsByGame.get(entry.game) ?? 0) + 1)
                }
                pnlSeries.push(runningPnl)
            } else if (entry.kind === 'return' && entry.meta?.rollback !== true) {
                const amt = Math.max(0, entry.amount)
                runningPnl = round2(runningPnl + amt)
                if (pendingStakeAmount !== null) {
                    if (amt > pendingStakeAmount) settledWins += 1
                    pendingStakeAmount = null
                    if (pnlSeries.length > 0) {
                        pnlSeries[pnlSeries.length - 1] = runningPnl
                    } else {
                        pnlSeries.push(runningPnl)
                    }
                } else if (amt > 0) {
                    settledWins += 1
                    pnlSeries.push(runningPnl)
                }
            }
        }

        const totalBets = stakeCount > 0 ? stakeCount : wallet.sessionWins + wallet.sessionLosses
        const wins = stakeCount > 0 ? settledWins : wallet.sessionWins
        const winRatePct = totalBets > 0 ? Math.round((wins / totalBets) * 1000) / 10 : 0

        let favoriteGameSlug: string | null = null
        let topCount = 0
        for (const [slug, count] of countsByGame.entries()) {
            if (count > topCount) {
                topCount = count
                favoriteGameSlug = slug
            }
        }
        if (!favoriteGameSlug) {
            favoriteGameSlug = wallet.favorites[0] ?? wallet.recentlyPlayed[0] ?? null
        }

        const effectiveSeries =
            pnlSeries.length > 0
                ? pnlSeries.slice(-60)
                : wallet.sessionPnlPoints.map((pt) => pt.pnl).slice(-60)

        return {
            totalBets,
            totalWagered: round2(wallet.totalWagered),
            totalWon: round2(wallet.totalWon),
            netProfit: round2(wallet.totalWon - wallet.totalWagered),
            winRatePct,
            bestMultiplier: ctx.bestMultiplier,
            favoriteGameSlug,
            pnlSeries: effectiveSeries,
            unlockedCount: trophies.filter((t) => t.unlocked).length,
            claimedCount: state.claimedTrophyIds.length,
            totalTrophies: TROPHY_CATALOG.length,
        }
    },

    resetProfile() {
        set({
            ...DEFAULT_PERSISTED,
            claimedTrophyIds: [],
        })
    },
}))

profileStore.subscribe((state) => {
    writeStorage(PROFILE_STORAGE_KEY, extractPersisted(state))
})

export const useProfileStore = profileStore
