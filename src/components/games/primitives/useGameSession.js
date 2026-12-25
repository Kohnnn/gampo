// Per-game session state stored in localStorage. History (last 200 results)
// + derived live stats (totals, win rate, biggest hit, RTP, streaks).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { recordPnl } from '../../../hooks/useGlobalPnl'
import { recordRound as recordProgressRound } from '../../../hooks/useProgress'
import { recordMissionRound } from '../../../hooks/useMissions'
import { recordXpRound } from '../../../hooks/useXp'
import { recordGuardRound } from '../../../hooks/useSessionGuard'
import { isAuthorityMigratedGame, recordGameAuthorityFinal } from '../../../authority/gameLedger'

const HISTORY_LIMIT = 200
const CREDIT_KEY = 'gampo_credits'
const mirroredIds = new Set()
let fallbackRoundSeq = 0

function round2(value) {
    return Math.round(value * 100) / 100
}

function readCurrentCredits() {
    try {
        const raw = localStorage.getItem(CREDIT_KEY)
        if (raw === null || raw === '') return null
        const num = Number(raw)
        return Number.isFinite(num) && num >= 0 ? num : null
    } catch {
        return null
    }
}

function readArr(key) {
    try {
        const raw = localStorage.getItem(key)
        if (!raw) return []
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed : []
    } catch { return [] }
}

function writeArr(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value))
    } catch { /* ignore */ }
}

export default function useGameSession(gameId) {
    const key = `gampo_history_${gameId}`
    const [history, setHistory] = useState(() => readArr(key))
    const historyRef = useRef(history)

    const record = useCallback((entry) => {
        // entry: { id, label, profit, betAmount, multiplier?, meta? }
        const next = [{ ...entry, ts: Date.now() }, ...historyRef.current].slice(0, HISTORY_LIMIT)
        historyRef.current = next
        // A deferred receipt may flush during unmount; persistence cannot depend
        // on React running a state updater after the consumer has gone away.
        writeArr(key, next)
        setHistory(next)
        // Mirror to the global PnL aggregator so StatsPanel can show
        // session/game/all-time profit without each game re-implementing it.
        try {
            const mirrorId = `${gameId}:${entry.id || entry.ts || entry.label}`
            if (!mirroredIds.has(mirrorId)) {
                mirroredIds.add(mirrorId)
                if (mirroredIds.size > 1000) mirroredIds.clear()
                recordPnl({
                    gameId,
                    profit: entry.profit,
                    betAmount: entry.betAmount,
                    label: entry.label,
                })
                // Wave 19: also feed the progression system. Achievements
                // unlock and a toast surfaces from the same record path.
                recordProgressRound({
                    gameId,
                    profit: entry.profit,
                    betAmount: entry.betAmount,
                    multiplier: entry.multiplier,
                })
                // Wave 25: also feed the missions/VIP system on every settled round.
                recordMissionRound({
                    gameId,
                    profit: entry.profit,
                    betAmount: entry.betAmount,
                    multiplier: entry.multiplier,
                })
                // XP/level layer: award XP for every settled round (base +
                // wager/win/multiplier bonuses + new-game / daily-first bonuses).
                recordXpRound({
                    gameId,
                    profit: entry.profit,
                    betAmount: entry.betAmount,
                    multiplier: entry.multiplier,
                })
                // Responsible-play guard: track live session totals + tilt so
                // opt-in limits can nudge the player. Informational only.
                recordGuardRound({
                    profit: entry.profit,
                    betAmount: entry.betAmount,
                })
                // Durable Observatory authority mirror for migrated playable routes
                // (Blackjack and Poker settle directly with bespoke round/session boundaries).
                const slotTemplate = gameId === 'slots' && typeof entry.meta?.slotTemplate === 'string'
                    ? entry.meta.slotTemplate
                    : null
                const authorityGameId = slotTemplate && isAuthorityMigratedGame(slotTemplate)
                    ? slotTemplate
                    : gameId
                if (isAuthorityMigratedGame(authorityGameId) && authorityGameId !== 'blackjack' && authorityGameId !== 'poker') {
                    const stake = round2(Number(entry.betAmount))
                    const profit = round2(Number(entry.profit))
                    if (Number.isFinite(stake) && stake >= 0 && Number.isFinite(profit)) {
                        const payout = round2(Math.max(0, stake + profit))
                        const currentCredits = readCurrentCredits()
                        const explicitBefore = Number(entry.meta?.balanceBeforeRound)
                        const balanceBeforeRound = Number.isFinite(explicitBefore) && explicitBefore >= stake
                            ? round2(explicitBefore)
                            : currentCredits !== null
                                ? round2(Math.max(0, currentCredits - profit))
                                : stake
                        const baseId = entry.id || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${++fallbackRoundSeq}`)
                        const roundId = String(baseId).startsWith(`${authorityGameId}-`) ? String(baseId) : `${authorityGameId}-${baseId}`
                        const casesPicks = authorityGameId === 'cases' && Array.isArray(entry.meta?.picks)
                            ? entry.meta.picks.map(p => ({
                                id: typeof p?.id === 'string' ? p.id : '',
                                rarity: typeof p?.rarity === 'string' ? p.rarity : '',
                                valueGc: Number.isFinite(Number(p?.valueGc)) ? round2(Number(p.valueGc)) : 0,
                                wear: typeof p?.wear === 'string' ? p.wear : '',
                                statTrak: Boolean(p?.statTrak),
                            }))
                            : null
                        void recordGameAuthorityFinal({
                            gameId: authorityGameId,
                            roundId,
                            label: authorityGameId,
                            stake,
                            payout,
                            balanceBeforeRound,
                            selected: {
                                gameId: authorityGameId,
                                ...(slotTemplate ? { slotTemplate } : {}),
                                ...(casesPicks ? { picks: casesPicks } : {}),
                                ...(entry.meta?.freeSpin ? { freeSpin: true } : {}),
                                ...(entry.meta?.bonusBuy ? { bonusBuy: true } : {}),
                                label: typeof entry.label === 'string' ? entry.label : '',
                                multiplier: Number.isFinite(Number(entry.multiplier)) ? Number(entry.multiplier) : null,
                            },
                        })
                    }
                }
            }
        } catch { /* ignore */ }
    }, [key, gameId])

    const clear = useCallback(() => {
        historyRef.current = []
        writeArr(key, [])
        setHistory([])
    }, [key])

    const stats = useMemo(() => {
        if (!history.length) {
            return {
                count: 0, wins: 0, losses: 0, pushes: 0,
                wagered: 0, returned: 0, profit: 0, rtp: null,
                biggestWin: 0, biggestLoss: 0,
                streakWin: 0, streakLoss: 0, currentStreak: 0,
                lastResults: [],
            }
        }
        let wins = 0, losses = 0, pushes = 0
        let wagered = 0, returned = 0
        let biggestWin = 0, biggestLoss = 0
        let curStreak = 0, lastDirection = null
        let bestWinStreak = 0, bestLossStreak = 0
        const oldestFirst = [...history].reverse()
        for (const item of oldestFirst) {
            const bet = Math.max(0, Number(item.betAmount) || 0)
            const profit = Number(item.profit) || 0
            wagered += bet
            returned += bet + profit
            if (profit > 0) {
                wins++
                if (profit > biggestWin) biggestWin = profit
            } else if (profit < 0) {
                losses++
                if (profit < biggestLoss) biggestLoss = profit
            } else {
                pushes++
            }
            const dir = profit > 0 ? 'W' : profit < 0 ? 'L' : 'P'
            if (dir === lastDirection) {
                curStreak += 1
            } else {
                curStreak = 1
                lastDirection = dir
            }
            if (dir === 'W' && curStreak > bestWinStreak) bestWinStreak = curStreak
            if (dir === 'L' && curStreak > bestLossStreak) bestLossStreak = curStreak
        }
        return {
            count: history.length,
            wins, losses, pushes,
            wagered, returned,
            profit: returned - wagered,
            rtp: wagered > 0 ? returned / wagered : null,
            biggestWin,
            biggestLoss,
            streakWin: bestWinStreak,
            streakLoss: bestLossStreak,
            currentStreak: { dir: lastDirection, length: curStreak },
            lastResults: history.slice(0, 24),
        }
    }, [history])

    useEffect(() => {
        const onStorage = (e) => {
            if (e.key === key) {
                const next = readArr(key)
                historyRef.current = next
                setHistory(next)
            }
        }
        window.addEventListener('storage', onStorage)
        return () => window.removeEventListener('storage', onStorage)
    }, [key])

    return { history, stats, record, clear }
}
