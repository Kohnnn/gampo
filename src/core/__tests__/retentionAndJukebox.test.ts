import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    AMBIENCE_SCENES,
    AUDIO_MIX_STORAGE_KEY,
    DEFAULT_AMBIENCE_VOLUME,
    JUKEBOX_MOODS,
    STUDIO_JUKEBOX_TRACKS,
    audioEngine,
    bgmEngine,
    getAmbienceScene,
    getAmbienceVolume,
    getAudioMixState,
    getCurrentStudioTrack,
    getJukeboxMood,
    getStudioShuffle,
    nextStudioTrack,
    prevStudioTrack,
    selectStudioTrack,
    setAmbienceScene,
    setAmbienceVolume,
    setJukeboxMood,
    setMusicEnabled,
    startAmbientTheme,
    stopAmbientTheme,
    subscribeAudioMix,
    toggleStudioShuffle,
    type JukeboxMoodId,
} from '../audio'
import {
    DAILY_CALENDAR_REWARDS,
    DAILY_VAULT_STORAGE_KEY,
    DAILY_WHEEL_TOTAL_WEIGHT,
    DAILY_WHEEL_WEDGES,
    canClaimDailyCalendar,
    canSpinDailyWheel,
    computeNextStreakDay,
    dailyVaultStore,
    getCalendarDayKey,
    hasAnyDailyRewardReady,
    pickWheelWedgeIndex,
} from '../dailyVaultStore'
import { progressionStore } from '../progressionStore'
import {
    RACE_DURATION_MS,
    SPRINT_PODIUM_REWARDS,
    SPRINT_RACE_STORAGE_KEY,
    SPRINT_RIVAL_NAMES,
    bindWalletToSprintRace,
    computeRivalScore,
    getLeaderboard,
    sprintRaceStore,
    unbindWalletFromSprintRace,
} from '../sprintRaceStore'
import {
    CASINO_SKIN_CATALOG,
    STARTING_BALANCE,
    isCasinoSkinUnlocked,
    walletStore,
    type AppSkin,
} from '../walletStore'
import { readStorage } from '../../utils/storage.js'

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

describe('Daily Vault Store (7-Day Calendar & Deterministic Lucky Wheel)', () => {
    beforeEach(() => {
        vi.stubGlobal('localStorage', createMemoryStorage())
        walletStore.getState().resetBalance()
        progressionStore.getState().resetProgression()
        dailyVaultStore.getState().resetDailyVault()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('progresses cleanly across all 7 days with exact GC, VIP XP, and voucher badges, then cycles back to Day 1', () => {
        expect(DAILY_CALENDAR_REWARDS).toHaveLength(7)

        let expectedBalance = STARTING_BALANCE
        let expectedXp = 0

        for (let dayIdx = 0; dayIdx < 7; dayIdx += 1) {
            const date = new Date(Date.UTC(2027, 0, 1 + dayIdx, 12, 0, 0))
            expect(canClaimDailyCalendar(dailyVaultStore.getState(), date)).toBe(true)

            const res = dailyVaultStore.getState().claimDailyCalendar(date)
            const def = DAILY_CALENDAR_REWARDS[dayIdx]

            expect(res.ok).toBe(true)
            expect(res.day).toBe(dayIdx + 1)
            expect(res.rewardGc).toBe(def.gc)
            expect(res.xp).toBe(def.xp)
            if (dayIdx === 3) expect(res.badge).toBe('Bonus Voucher')
            if (dayIdx === 6) expect(res.badge).toBe('Mega Bonus Voucher')

            expectedBalance += def.gc
            expectedXp += def.xp

            expect(walletStore.getState().balance).toBe(expectedBalance)
            expect(walletStore.getState().xp).toBe(expectedXp)
            expect(progressionStore.getState().bonusVipXp).toBe(expectedXp)
            expect(dailyVaultStore.getState().streakDay).toBe(dayIdx + 1)
            expect(dailyVaultStore.getState().totalDaysClaimed).toBe(dayIdx + 1)
            expect(dailyVaultStore.getState().lastClaimDate).toBe(getCalendarDayKey(date))
        }

        // Day 8 wraps cleanly back to Day 1
        const day8 = new Date(Date.UTC(2027, 0, 8, 12, 0, 0))
        const day8Res = dailyVaultStore.getState().claimDailyCalendar(day8)
        expect(day8Res.ok).toBe(true)
        expect(day8Res.day).toBe(1)
        expect(day8Res.rewardGc).toBe(1_000)
        expect(dailyVaultStore.getState().totalDaysClaimed).toBe(8)
    })

    it('guards against double-claiming on the same UTC calendar day and resets streak after a missed day', () => {
        const day1 = new Date(Date.UTC(2027, 2, 10, 8, 0, 0))
        const day1Later = new Date(Date.UTC(2027, 2, 10, 23, 55, 0))

        const first = dailyVaultStore.getState().claimDailyCalendar(day1)
        expect(first.ok).toBe(true)
        expect(first.day).toBe(1)
        expect(canClaimDailyCalendar(dailyVaultStore.getState(), day1Later)).toBe(false)

        const dup = dailyVaultStore.getState().claimDailyCalendar(day1Later)
        expect(dup.ok).toBe(false)
        expect(dup.rewardGc).toBe(0)
        expect(dailyVaultStore.getState().totalDaysClaimed).toBe(1)

        // Consecutive day advances to Day 2
        const day2 = new Date(Date.UTC(2027, 2, 11, 9, 0, 0))
        const second = dailyVaultStore.getState().claimDailyCalendar(day2)
        expect(second.ok).toBe(true)
        expect(second.day).toBe(2)

        // Skip Day 3 -> Day 4 resets streak back to Day 1
        const day4 = new Date(Date.UTC(2027, 2, 13, 9, 0, 0))
        expect(computeNextStreakDay('2027-03-11', 2, '2027-03-13')).toBe(1)
        const resetRes = dailyVaultStore.getState().claimDailyCalendar(day4)
        expect(resetRes.ok).toBe(true)
        expect(resetRes.day).toBe(1)
        expect(resetRes.rewardGc).toBe(1_000)
    })

    it('spins the 8-wedge Daily Lucky Wheel deterministically, credits rewards once per day, and persists state', () => {
        expect(DAILY_WHEEL_WEDGES).toHaveLength(8)
        expect(DAILY_WHEEL_TOTAL_WEIGHT).toBe(100)
        expect(pickWheelWedgeIndex(0)).toBe(0)
        expect(pickWheelWedgeIndex(0.9999)).toBe(7)

        const day = new Date(Date.UTC(2027, 4, 1, 15, 0, 0))
        expect(hasAnyDailyRewardReady(dailyVaultStore.getState(), day)).toBe(true)
        expect(canSpinDailyWheel(dailyVaultStore.getState(), day)).toBe(true)

        const seed = { serverSeed: 'vault-seed-a', clientSeed: 'player-client-1', nonce: 7 }
        const spin1 = dailyVaultStore.getState().spinDailyWheel(day, seed)
        expect(spin1.ok).toBe(true)
        expect(spin1.wedgeIndex).toBeGreaterThanOrEqual(0)
        expect(spin1.wedgeIndex).toBeLessThan(8)
        expect(spin1.wedge).toEqual(DAILY_WHEEL_WEDGES[spin1.wedgeIndex])
        expect(walletStore.getState().balance).toBe(STARTING_BALANCE + spin1.rewardGc)

        // Second spin same day blocked
        expect(canSpinDailyWheel(dailyVaultStore.getState(), day)).toBe(false)
        const spinDup = dailyVaultStore.getState().spinDailyWheel(day, seed)
        expect(spinDup.ok).toBe(false)
        expect(spinDup.rewardGc).toBe(0)

        // Persisted under DAILY_VAULT_STORAGE_KEY
        const persisted = readStorage<{ lastWheelDate: string | null; wheelSpinCount: number } | null>(
            DAILY_VAULT_STORAGE_KEY,
            null,
        )
        expect(persisted?.lastWheelDate).toBe('2027-05-01')
        expect(persisted?.wheelSpinCount).toBe(1)

        // Modal trigger toggles cleanly
        dailyVaultStore.getState().openModal()
        expect(dailyVaultStore.getState().modalOpen).toBe(true)
        dailyVaultStore.getState().closeModal()
        expect(dailyVaultStore.getState().modalOpen).toBe(false)

        // Same seed produces identical wedge outcome on a fresh day
        dailyVaultStore.getState().resetDailyVault()
        const spinReplay = dailyVaultStore.getState().spinDailyWheel(day, seed)
        expect(spinReplay.wedgeIndex).toBe(spin1.wedgeIndex)
        expect(spinReplay.rewardGc).toBe(spin1.rewardGc)
    })
})

describe('AI Sprint Race Store (13-Entry Leaderboard, Overtakes & Podium Claim)', () => {
    const BASE_TIME = Date.UTC(2027, 5, 1, 10, 0, 0)

    beforeEach(() => {
        vi.stubGlobal('localStorage', createMemoryStorage())
        unbindWalletFromSprintRace()
        walletStore.getState().resetBalance()
        progressionStore.getState().resetProgression()
        sprintRaceStore.getState().resetSprintRace(BASE_TIME)
    })

    afterEach(() => {
        unbindWalletFromSprintRace()
        vi.unstubAllGlobals()
    })

    it('renders 13 deterministic leaderboard entries (12 named AI rivals + You) with monotonic rival progression', () => {
        expect(SPRINT_RIVAL_NAMES).toHaveLength(12)
        const state = sprintRaceStore.getState()
        const earlyBoard = getLeaderboard(state, BASE_TIME + 30_000)
        const lateBoard = getLeaderboard(state, BASE_TIME + RACE_DURATION_MS - 30_000)

        expect(earlyBoard).toHaveLength(13)
        expect(lateBoard).toHaveLength(13)
        expect(earlyBoard.filter((e) => e.isPlayer)).toHaveLength(1)
        expect(earlyBoard.find((e) => e.isPlayer)?.name).toBe('You')

        // Sorted descending by score, ranks 1..13, podium prizes on top 3
        for (let i = 0; i < earlyBoard.length; i += 1) {
            expect(earlyBoard[i].rank).toBe(i + 1)
            if (i > 0) {
                expect(earlyBoard[i - 1].score).toBeGreaterThanOrEqual(earlyBoard[i].score)
            }
        }
        expect(earlyBoard[0].prizeGc).toBe(SPRINT_PODIUM_REWARDS[0].prizeGc)
        expect(earlyBoard[1].prizeGc).toBe(SPRINT_PODIUM_REWARDS[1].prizeGc)
        expect(earlyBoard[2].prizeGc).toBe(SPRINT_PODIUM_REWARDS[2].prizeGc)
        expect(earlyBoard[3].prizeGc).toBe(0)

        // Deterministic rival climb from same raceId
        const r0Early = computeRivalScore(state.raceId, 0, 0.1)
        const r0Late = computeRivalScore(state.raceId, 0, 0.9)
        expect(r0Late).toBeGreaterThan(r0Early)
        expect(computeRivalScore(state.raceId, 0, 0.5)).toBe(computeRivalScore(state.raceId, 0, 0.5))
    })

    it('scores player activity, emits overtake events when climbing ranks, rolls expired races, and claims podium rewards', () => {
        const midTime = BASE_TIME + 2 * 60 * 1000

        // Record a huge play so player climbs all the way to Rank 1
        sprintRaceStore.getState().recordRaceActivity(15_000, 35_000, midTime)
        const afterPlay = sprintRaceStore.getState()

        // Formula: Math.round(15000 + Math.max(0, 35000 - 15000) * 0.5) = 25000
        expect(afterPlay.playerScore).toBe(25_000)
        expect(afterPlay.playerWagered).toBe(15_000)
        expect(afterPlay.playerWins).toBe(1)
        expect(afterPlay.previousRank).toBe(1)
        expect(afterPlay.lastOvertakeEvent).not.toBeNull()
        expect(afterPlay.lastOvertakeEvent?.newRank).toBe(1)
        expect(SPRINT_RIVAL_NAMES).toContain(afterPlay.lastOvertakeEvent?.rivalName)

        // Dismiss overtake toast
        sprintRaceStore.getState().dismissOvertakeEvent()
        expect(sprintRaceStore.getState().lastOvertakeEvent).toBeNull()

        // Race expires -> next activity auto-rolls into a new race and preserves claimable 1st-place podium
        const afterEnd = BASE_TIME + RACE_DURATION_MS + 5_000
        const finishedRaceId = afterPlay.raceId
        sprintRaceStore.getState().recordRaceActivity(100, 0, afterEnd)

        const rolled = sprintRaceStore.getState()
        expect(rolled.raceId).not.toBe(finishedRaceId)
        expect(rolled.playerScore).toBe(100)
        expect(rolled.recentFinishedPodium).toMatchObject({
            raceId: finishedRaceId,
            rank: 1,
            prizeGc: 25_000,
            xp: 600,
            claimed: false,
        })

        const balanceBeforeClaim = walletStore.getState().balance
        const xpBeforeClaim = walletStore.getState().xp
        const claim = sprintRaceStore.getState().claimPodiumReward()
        expect(claim).toMatchObject({
            ok: true,
            raceId: finishedRaceId,
            rank: 1,
            prizeGc: 25_000,
            xp: 600,
        })
        expect(walletStore.getState().balance).toBe(balanceBeforeClaim + 25_000)
        expect(walletStore.getState().xp).toBe(xpBeforeClaim + 600)
        expect(progressionStore.getState().bonusVipXp).toBe(600)

        // Double claim prevented
        const dupClaim = sprintRaceStore.getState().claimPodiumReward()
        expect(dupClaim.ok).toBe(false)

        const persisted = readStorage<{ claimedPodiumRaceIds: string[] } | null>(
            SPRINT_RACE_STORAGE_KEY,
            null,
        )
        expect(persisted?.claimedPodiumRaceIds).toContain(finishedRaceId)
    })

    it('idempotently binds walletStore activity to Sprint Race score updates', () => {
        const unsub1 = bindWalletToSprintRace()
        const unsub2 = bindWalletToSprintRace()
        expect(unsub1).toBe(unsub2)

        // Place a 200 GC stake and win back 500 GC -> score = 200 + (500 - 200) * 0.5?
        // Stake fires first (+200), then creditReturn fires (wager=0, return=500 -> +250) -> total +450!
        expect(walletStore.getState().placeStake(200, 'crash')).toBe(true)
        expect(sprintRaceStore.getState().playerScore).toBe(200)

        expect(walletStore.getState().creditReturn(500, 'crash')).toBe(true)
        expect(sprintRaceStore.getState().playerScore).toBe(450)
        expect(sprintRaceStore.getState().playerWagered).toBe(200)
        expect(sprintRaceStore.getState().playerWins).toBe(1)
    })
})

describe('Studio BGM Jukebox (audio.ts)', () => {
    beforeEach(() => {
        vi.stubGlobal('localStorage', createMemoryStorage())
        stopAmbientTheme()
        bgmEngine.stopBgm()
        setMusicEnabled(false)
        setJukeboxMood('auto')
        selectStudioTrack(null)
        if (getStudioShuffle()) toggleStudioShuffle()
        setAmbienceScene('auto')
        setAmbienceVolume(DEFAULT_AMBIENCE_VOLUME)
        stopAmbientTheme()
    })

    afterEach(() => {
        stopAmbientTheme()
        bgmEngine.stopBgm()
        setMusicEnabled(false)
        setJukeboxMood('auto')
        selectStudioTrack(null)
        if (getStudioShuffle()) toggleStudioShuffle()
        setAmbienceScene('auto')
        setAmbienceVolume(DEFAULT_AMBIENCE_VOLUME)
        stopAmbientTheme()
        vi.unstubAllGlobals()
    })

    it('exposes all 6 jukebox moods, persists selected mood in AUDIO_MIX_STORAGE_KEY, and silences BGM cleanly on silent mode', () => {
        const ids = JUKEBOX_MOODS.map((m) => m.id)
        expect(ids).toEqual(['auto', 'lounge', 'arcade', 'anime', 'jazz', 'silent'])
        expect(getJukeboxMood()).toBe('auto')
        expect(audioEngine.getJukeboxMood()).toBe('auto')
        expect(getAudioMixState().jukeboxMood).toBe('auto')

        setMusicEnabled(true)
        const namedMoods: JukeboxMoodId[] = ['lounge', 'arcade', 'anime', 'jazz']
        for (const mood of namedMoods) {
            setJukeboxMood(mood)
            expect(getJukeboxMood()).toBe(mood)
            expect(audioEngine.getJukeboxMood()).toBe(mood)
            expect(getAudioMixState().jukeboxMood).toBe(mood)
            const def = JUKEBOX_MOODS.find((item) => item.id === mood)
            expect(getAudioMixState().activeTheme).toBe(def?.ambientTheme)
            const stored = readStorage<{ jukeboxMood?: JukeboxMoodId } | null>(AUDIO_MIX_STORAGE_KEY, null)
            expect(stored?.jukeboxMood).toBe(mood)
        }

        // Silent mode mutes BGM cleanly while keeping SFX unmuted
        audioEngine.setJukeboxMood('silent')
        expect(getJukeboxMood()).toBe('silent')
        expect(getAudioMixState().muted).toBe(false)
        expect(getAudioMixState().jukeboxMood).toBe('silent')
        startAmbientTheme('olympus')
        // Returning to auto restores per-game soundtrack behavior
        setJukeboxMood('auto')
        expect(getJukeboxMood()).toBe('auto')
    })

    it('manages the 14-track CC0-1.0 studio jukebox catalog, track stepping, shuffle, room ambience scenes, and mix subscriptions', () => {
        expect(STUDIO_JUKEBOX_TRACKS).toHaveLength(14)
        expect(AMBIENCE_SCENES).toHaveLength(5)

        const spy = vi.fn()
        const unsubscribe = subscribeAudioMix(spy)

        setMusicEnabled(true)
        const selected = selectStudioTrack('jade-silk')
        expect(selected.id).toBe('jade-silk')
        expect(getCurrentStudioTrack().id).toBe('jade-silk')
        expect(getAudioMixState().selectedTrackId).toBe('jade-silk')
        expect(getAudioMixState().currentTrackId).toBe('jade-silk')

        // Next and Prev step cleanly through the 14-track catalog
        expect(nextStudioTrack().id).toBe('imperial-flute')
        expect(prevStudioTrack().id).toBe('jade-silk')

        // Shuffle mode persists and skips deterministically
        expect(toggleStudioShuffle()).toBe(true)
        expect(getAudioMixState().shuffle).toBe(true)
        const hopped = nextStudioTrack()
        expect(hopped.id).not.toBe('jade-silk')

        // Room ambience controls persist cleanly
        setAmbienceScene('arena-crowd')
        setAmbienceVolume(0.55)
        expect(getAmbienceScene()).toBe('arena-crowd')
        expect(getAmbienceVolume()).toBe(0.55)
        expect(getAudioMixState().activeAmbienceFile).toBe('/audio/ambience/arena-crowd.wav')

        const stored = readStorage<{
            selectedTrackId?: string | null
            shuffle?: boolean
            ambienceScene?: string
            ambienceVolume?: number
        } | null>(AUDIO_MIX_STORAGE_KEY, null)
        expect(stored).toMatchObject({
            selectedTrackId: hopped.id,
            shuffle: true,
            ambienceScene: 'arena-crowd',
            ambienceVolume: 0.55,
        })

        // Selecting null restores Auto-Match Game
        selectStudioTrack(null)
        expect(getAudioMixState().selectedTrackId).toBeNull()
        expect(spy).toHaveBeenCalled()
        unsubscribe()
    })
})

describe('Unlockable Casino Skins (walletStore.ts)', () => {
    beforeEach(() => {
        walletStore.getState().resetBalance()
        walletStore.getState().setSkin('gampo')
    })

    afterEach(() => {
        walletStore.getState().setSkin('gampo')
    })

    it('catalogs all 5 skins, keeps gampo and obsidian-gold unlocked from level 0, and switches skins cleanly', () => {
        const expectedIds: AppSkin[] = [
            'gampo',
            'obsidian-gold',
            'sakura-neon',
            'emerald-monte',
            'cyber-violet',
        ]
        expect(CASINO_SKIN_CATALOG.map((s) => s.id)).toEqual(expectedIds)

        expect(isCasinoSkinUnlocked('gampo', 0, 0)).toBe(true)
        expect(isCasinoSkinUnlocked('obsidian-gold', 0, 0)).toBe(true)
        expect(isCasinoSkinUnlocked('sakura-neon', 1, 0)).toBe(true)
        expect(isCasinoSkinUnlocked('emerald-monte', 1, 0)).toBe(false)
        expect(isCasinoSkinUnlocked('emerald-monte', 3, 0)).toBe(true)
        expect(isCasinoSkinUnlocked('emerald-monte', 1, 2_500)).toBe(true)
        expect(isCasinoSkinUnlocked('cyber-violet', 1, 0)).toBe(false)
        expect(isCasinoSkinUnlocked('cyber-violet', 5, 0)).toBe(true)

        for (const skinId of expectedIds) {
            walletStore.getState().setSkin(skinId)
            expect(walletStore.getState().skin).toBe(skinId)
        }

        // Unknown values normalize back to gampo
        walletStore.getState().setSkin('nonexistent' as AppSkin)
        expect(walletStore.getState().skin).toBe('gampo')
    })
})
