/// <reference types="node" />
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dailyVaultStore } from '../dailyVaultStore'
import {
    DEFAULT_AVATAR_ID,
    DEFAULT_BIO_TAG,
    DEFAULT_DISPLAY_NAME,
    PROFILE_AVATARS,
    PROFILE_STORAGE_KEY,
    TROPHY_CATALOG,
    profileStore,
    sanitizeBioTag,
    sanitizeDisplayName,
    type TrophyCategory,
} from '../profileStore'
import { progressionStore } from '../progressionStore'
import { sprintRaceStore } from '../sprintRaceStore'
import { STARTING_BALANCE, walletStore } from '../walletStore'
import { readStorage } from '../../utils/storage.js'

const PUBLIC_DIR = resolve(process.cwd(), 'public')

function createMemoryStorage() {
    const map = new Map<string, string>()
    return {
        get length() {
            return map.size
        },
        key(index: number) {
            return Array.from(map.keys())[index] ?? null
        },
        getItem(key: string) {
            return map.has(key) ? (map.get(key) ?? null) : null
        },
        setItem(key: string, value: string) {
            map.set(key, String(value))
        },
        removeItem(key: string) {
            map.delete(key)
        },
        clear() {
            map.clear()
        },
    }
}

describe('core/profileStore', () => {
    beforeEach(() => {
        vi.stubGlobal('localStorage', createMemoryStorage())
        walletStore.getState().resetBalance()
        progressionStore.getState().resetProgression()
        dailyVaultStore.getState().resetDailyVault()
        sprintRaceStore.getState().resetSprintRace(Date.UTC(2027, 0, 1, 12, 0, 0))
        profileStore.getState().resetProfile()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('initializes with clean defaults, sanitizes handles & bio tags, and persists via PROFILE_STORAGE_KEY', () => {
        const initial = profileStore.getState()
        expect(initial.displayName).toBe(DEFAULT_DISPLAY_NAME)
        expect(initial.avatarId).toBe(DEFAULT_AVATAR_ID)
        expect(initial.bioTag).toBe(DEFAULT_BIO_TAG)
        expect(initial.claimedTrophyIds).toEqual([])

        // Handle sanitization: trims, collapses spaces, enforces 2..20 chars, falls back if too short
        expect(sanitizeDisplayName('   Ace_High   ')).toBe('Ace_High')
        expect(sanitizeDisplayName('A')).toBe(DEFAULT_DISPLAY_NAME)
        expect(sanitizeDisplayName('!!!')).toBe(DEFAULT_DISPLAY_NAME)
        expect(sanitizeDisplayName('SuperLongPlayerHandle123456789')).toHaveLength(20)

        profileStore.getState().setDisplayName('  Neon   Whale!!  ')
        expect(profileStore.getState().displayName).toBe('Neon Whale')

        profileStore.getState().setBioTag('  Baccarat & Slots Regular \n ')
        expect(profileStore.getState().bioTag).toBe('Baccarat & Slots Regular')
        expect(sanitizeBioTag('   ')).toBe(DEFAULT_BIO_TAG)

        const stored = readStorage<{
            displayName: string
            avatarId: string
            bioTag: string
            claimedTrophyIds: string[]
        } | null>(PROFILE_STORAGE_KEY, null)
        expect(stored).toMatchObject({
            displayName: 'Neon Whale',
            avatarId: 'host-poker',
            bioTag: 'Baccarat & Slots Regular',
            claimedTrophyIds: [],
        })
    })

    it('provides 8 verified local anime portrait avatars and guards against unknown avatar IDs', () => {
        expect(PROFILE_AVATARS).toHaveLength(8)
        const ids = new Set(PROFILE_AVATARS.map((a) => a.id))
        expect(ids.size).toBe(8)

        for (const avatar of PROFILE_AVATARS) {
            expect(avatar.src.startsWith('/assets/games/')).toBe(true)
            expect(avatar.accentHex).toMatch(/^#[0-9a-fA-F]{6}$/)
            const diskPath = resolve(PUBLIC_DIR, avatar.src.replace(/^\//, ''))
            expect(existsSync(diskPath), `Missing profile avatar on disk: ${avatar.src}`).toBe(true)

            profileStore.getState().setAvatarId(avatar.id)
            expect(profileStore.getState().avatarId).toBe(avatar.id)
        }

        const beforeInvalid = profileStore.getState().avatarId
        profileStore.getState().setAvatarId('nonexistent-avatar')
        expect(profileStore.getState().avatarId).toBe(beforeInvalid)
    })

    it('defines exactly 24 unique achievement trophies with 4 per each of the 6 categories', () => {
        expect(TROPHY_CATALOG).toHaveLength(24)

        const ids = new Set(TROPHY_CATALOG.map((t) => t.id))
        expect(ids.size).toBe(24)

        const categories: TrophyCategory[] = ['slots', 'originals', 'tables', 'markets', 'cs2', 'vip']
        for (const cat of categories) {
            const items = TROPHY_CATALOG.filter((t) => t.category === cat)
            expect(items).toHaveLength(4)
        }

        for (const trophy of TROPHY_CATALOG) {
            expect(trophy.title.trim().length).toBeGreaterThan(0)
            expect(trophy.description.trim().length).toBeGreaterThan(0)
            expect(trophy.target).toBeGreaterThan(0)
            expect(trophy.rewardGc).toBeGreaterThan(0)
            expect(trophy.rewardXp).toBeGreaterThan(0)
        }
    })

    it('evaluates deterministic progress across stores and enforces claimTrophy unlock, GC/XP credit, and double-claim protection', () => {
        // Initially locked
        const lockedClaim = profileStore.getState().claimTrophy('slots-reel-ignition')
        expect(lockedClaim.ok).toBe(false)
        expect(lockedClaim.rewardGc).toBe(0)

        // Play 5 slot rounds (unlocks slots-reel-ignition: target 5, reward 500 GC, 50 XP)
        for (let i = 0; i < 5; i += 1) {
            expect(walletStore.getState().placeStake(10, 'slots')).toBe(true)
            expect(walletStore.getState().creditReturn(i < 3 ? 25 : 0, 'slots', { multiplier: i === 0 ? 30 : 2.5 })).toBe(true)
        }

        // Claim 3 Daily Vault days (unlocks vip-daily-safe-keeper: target 3, reward 1500 GC, 125 XP)
        for (let d = 0; d < 3; d += 1) {
            const date = new Date(Date.UTC(2027, 0, 10 + d, 12, 0, 0))
            expect(dailyVaultStore.getState().claimDailyCalendar(date).ok).toBe(true)
        }

        // Deterministic progress check
        const progressFirst = profileStore.getState().getTrophyProgressList()
        const progressSecond = profileStore.getState().getTrophyProgressList()
        expect(progressFirst).toEqual(progressSecond)
        expect(progressFirst).toHaveLength(24)

        const reelIgnition = progressFirst.find((t) => t.id === 'slots-reel-ignition')
        expect(reelIgnition).toMatchObject({
            current: 5,
            target: 5,
            pct: 100,
            unlocked: true,
            claimed: false,
            claimable: true,
        })

        const strike25 = progressFirst.find((t) => t.id === 'slots-25x-strike')
        expect(strike25?.unlocked).toBe(true)
        expect(strike25?.current).toBeGreaterThanOrEqual(30)

        const dailySafe = progressFirst.find((t) => t.id === 'vip-daily-safe-keeper')
        expect(dailySafe?.unlocked).toBe(true)
        expect(dailySafe?.current).toBe(3)

        // Claim unlocked trophy -> credits GC & XP cleanly
        const balBefore = walletStore.getState().balance
        const xpBefore = walletStore.getState().xp
        const vipXpBefore = progressionStore.getState().bonusVipXp

        const claimRes = profileStore.getState().claimTrophy('slots-reel-ignition')
        expect(claimRes).toEqual({
            ok: true,
            trophyId: 'slots-reel-ignition',
            rewardGc: 500,
            rewardXp: 50,
        })
        expect(walletStore.getState().balance).toBe(balBefore + 500)
        expect(walletStore.getState().xp).toBe(xpBefore + 50)
        expect(progressionStore.getState().bonusVipXp).toBe(vipXpBefore + 50)
        expect(profileStore.getState().claimedTrophyIds).toEqual(['slots-reel-ignition'])

        // Double-claim blocked
        const dupRes = profileStore.getState().claimTrophy('slots-reel-ignition')
        expect(dupRes.ok).toBe(false)
        expect(walletStore.getState().balance).toBe(balBefore + 500)

        // Unknown trophy rejected
        expect(profileStore.getState().claimTrophy('not-a-trophy').ok).toBe(false)

        // Profile stats summary
        const stats = profileStore.getState().getProfileStats()
        expect(stats.totalBets).toBe(5)
        expect(stats.totalWagered).toBe(50)
        expect(stats.totalWon).toBe(75)
        expect(stats.netProfit).toBe(25)
        expect(stats.winRatePct).toBe(60)
        expect(stats.bestMultiplier).toBe(30)
        expect(stats.favoriteGameSlug).toBe('slots')
        expect(stats.pnlSeries).toHaveLength(5)
        expect(stats.pnlSeries.at(-1)).toBe(25)
        expect(stats.unlockedCount).toBeGreaterThanOrEqual(3)
        expect(stats.claimedCount).toBe(1)
        expect(stats.totalTrophies).toBe(24)
        expect(walletStore.getState().balance).toBeGreaterThan(STARTING_BALANCE)
    })
})
