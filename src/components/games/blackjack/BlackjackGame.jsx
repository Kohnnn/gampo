// Stake/Rainbet-style Blackjack on the shared shell. Single-player vs dealer,
// configurable deck count and S17/H17 rule, basic strategy hint, optional
// insurance, and a 500-hand study runner.
//
// Extracted from the legacy SimulatorGame.jsx (Blackjack section) and reshaped
// to use GameShell + BetPanel + StatsOverlay + HistoryDrawer.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, scoreBlackjackHand } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { dealerUpValue, isSoftHand, recommendBlackjackAction } from '../../../utils/blackjackStrategy'
import { createBlackjackCount, dealCards, observeCards } from './blackjackCount'
import { getBigWinThreshold,
    BetPanel,
    BigWinOverlay,
    GameShell,
    HistoryDrawer,
    RecentResultsStrip,
    StatsOverlay,
    useGameSession,
    MultiplierBadge,
    ResultToast,
    CoreStageFrame,
    ROUND_EVENTS,
    useRoundMachine,
    StageActionButton,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
import CardFace, { CardBack } from '../../ui/CardFace'
import EducationPanel from '../../EducationPanel'
import {
    canDoubleHand,
    canSplitHand,
    canSurrenderHand,
    hasSufficientShoeForAction,
    isBlackjackActionLegal,
    isNaturalBlackjack,
    isSafeBlackjackCreditMutation,
    isSafeBlackjackCreditReturn,
    isSafeBlackjackWager,
    makeBlackjackHand,
    makeBlackjackObligationId,
    nextPlayableHandIndex,
    settleBlackjackHands,
    splitBlackjackHand,
} from './blackjackRules'
import './blackjack.css'
import { useGameBgm } from '../../../audio/useBgm'
import { recordBlackjackAuthorityFinal } from '../../../authority/blackjackLedger'
import confetti from 'canvas-confetti'
import {
    BLACKJACK_ACTIVE_ROUND_KEY,
    BLACKJACK_HISTORY_KEY,
    BLACKJACK_SETTLED_ROUNDS_KEY,
    RANKS,
    SUITS,
    clearSavedBlackjackRound,
    commitBlackjackStorageAtomic,
    inspectSavedBlackjackRound,
    isRoundStillActiveInStorage,
    markRoundSettledInStorage,
    readRawFairNonce,
    writeSavedBlackjackRound,
} from './blackjackRecovery'

export { BLACKJACK_ACTIVE_ROUND_KEY }

// Published basic-strategy outcome split for a single hand vs dealer:
// ~43.3% win, ~8.7% push, ~48.0% loss. We use the win frequency as the
// Probability Lab "win chance"; payoutMultiplier is reconciled from RTP so the
// binary EV model lands at EV ≈ RTP. See EducationPanel usage note below.
const BJ_WIN_FREQUENCY = 0.433

function buildDeck() {
    const out = []
    for (const s of SUITS) for (const r of RANKS) out.push({ rank: r, suit: s })
    return out
}

function buildShoe(decks = 4) {
    const shoe = []
    for (let i = 0; i < decks; i++) shoe.push(...buildDeck())
    for (let i = shoe.length - 1; i > 0; i--) {
        const { roll } = nextRoll('blackjack')
        const j = Math.floor(roll * (i + 1))
        ;[shoe[i], shoe[j]] = [shoe[j], shoe[i]]
    }
    return shoe
}

function suitGlyph(s) {
    if (s === 'H') return '\u2665'
    if (s === 'D') return '\u2666'
    if (s === 'S') return '\u2660'
    if (s === 'C') return '\u2663'
    return s
}

function chipImageFor(amount) {
    const value = Number(amount) || 0
    if (value >= 500) return '/assets/games/chips/chip-500.webp'
    if (value >= 100) return '/assets/games/chips/chip-100.webp'
    if (value >= 25) return '/assets/games/chips/chip-25.webp'
    if (value >= 5) return '/assets/games/chips/chip-5.webp'
    return '/assets/games/chips/chip-1.webp'
}

export default function BlackjackGame() {
    useGameBgm('blackjack', 'idle')
    const definition = findGameDefinition('blackjack') || { name: 'Blackjack', category: 'Tables' }
    const { balance, placeBet, placeBetTransactional, addWinnings, addWinningsTransactional, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('blackjack')
    const session = useGameSession('blackjack')
    const preloader = useOriginalsPreloader('blackjack')

    const initialRecovery = useMemo(() => inspectSavedBlackjackRound(), [])
    const initialSavedRound = initialRecovery.status === 'admitted' ? initialRecovery.round : null
    const [decks, setDecks] = useState(() => initialSavedRound?.decks || 4)
    const [hitsSoft17, setHitsSoft17] = useState(() => Boolean(initialSavedRound?.hitsSoft17))
    const [shoe, setShoe] = useState(() => initialSavedRound?.shoe || [])
    const [hands, setHands] = useState(() => initialSavedRound?.hands || [])
    const [activeHandIndex, setActiveHandIndex] = useState(() => initialSavedRound?.activeHandIndex || 0)
    const [dealer, setDealer] = useState(() => initialSavedRound?.dealer || [])
    const [phase, setPhase] = useState(() => initialSavedRound?.phase || 'idle') // idle | playing | resolving | blocked
    const [activeBet, setActiveBet] = useState(() => initialSavedRound?.activeBet || 0)
    const [originalBet, setOriginalBet] = useState(() => initialSavedRound?.originalBet || 0)
    const [insuranceOffered, setInsuranceOffered] = useState(() => Boolean(initialSavedRound?.insuranceOffered))
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [studyRunning, setStudyRunning] = useState(false)
    const [studyResults, setStudyResults] = useState(null)
    const [lastBet, setLastBet] = useState(() => initialSavedRound?.originalBet || null)
    const [selectedChip, setSelectedChip] = useState(5)
    const [toast, setToast] = useState(null)
    const [outcomeSummary, setOutcomeSummary] = useState(null)
    const [blockedIncident, setBlockedIncident] = useState(() => (
        initialSavedRound?.phase === 'blocked' ? initialSavedRound.blockedIncident : null
    ))
    const [chipSlide, setChipSlide] = useState(null)
    const chipSlideTimer = useRef(null)
    const stageRef = useRef(null)
    const phaseRef = useRef(initialSavedRound?.phase || 'idle')
    const insuranceRef = useRef(initialSavedRound?.insurance || 0)
    const insuranceOfferedRef = useRef(Boolean(initialSavedRound?.insuranceOffered))
    const roundIdRef = useRef(initialSavedRound?.roundId || null)
    const persistedRoundRef = useRef(Boolean(initialSavedRound))
    const preRoundBalanceRef = useRef(
        initialSavedRound
            ? Number((balance + initialSavedRound.activeBet + initialSavedRound.insurance).toFixed(2))
            : null,
    )
    const shoeStartNonceRef = useRef(
        initialSavedRound?.shoeStartNonce
        ?? (initialSavedRound
            ? Math.max(0, (readRawFairNonce() ?? 0) - (initialSavedRound.decks * 52 - 1))
            : null),
    )
    const settledRoundIdsRef = useRef(new Set())
    const executedObligationIdsRef = useRef(new Set())
    const countRef = useRef(createBlackjackCount(4 * 52))
    const { schedule } = useCancellableTimeouts()

    const resetTableToIdle = useCallback(() => {
        roundIdRef.current = null
        persistedRoundRef.current = false
        preRoundBalanceRef.current = null
        phaseRef.current = 'idle'
        insuranceRef.current = 0
        insuranceOfferedRef.current = false
        setPhase('idle')
        setHands([])
        setDealer([])
        setActiveHandIndex(0)
        setActiveBet(0)
        setOriginalBet(0)
        setInsuranceOffered(false)
        setBlockedIncident(null)
    }, [])

    const ensureActiveRoundOwned = useCallback(() => {
        const currentRoundId = roundIdRef.current
        if (!currentRoundId) return true
        if (settledRoundIdsRef.current.has(currentRoundId)) {
            resetTableToIdle()
            showToast('info', 'Blackjack hand already settled', 'This hand was settled in another tab.')
            return false
        }
        if (persistedRoundRef.current && !isRoundStillActiveInStorage(currentRoundId)) {
            settledRoundIdsRef.current.add(currentRoundId)
            resetTableToIdle()
            showToast('info', 'Blackjack hand already settled', 'This hand was settled in another tab.')
            return false
        }
        return true
    }, [resetTableToIdle, showToast])

    // Sync cross-tab settlement immediately so a peer tab holding the same
    // resumed hand returns to idle instead of presenting stale actions.
    useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onStorage = (event) => {
            if (
                event.key !== BLACKJACK_ACTIVE_ROUND_KEY
                && event.key !== BLACKJACK_SETTLED_ROUNDS_KEY
                && event.key !== BLACKJACK_HISTORY_KEY
            ) return
            const currentRoundId = roundIdRef.current
            if (!currentRoundId || !persistedRoundRef.current) return
            if (!isRoundStillActiveInStorage(currentRoundId)) {
                settledRoundIdsRef.current.add(currentRoundId)
                resetTableToIdle()
            }
        }
        window.addEventListener('storage', onStorage)
        return () => window.removeEventListener('storage', onStorage)
    }, [resetTableToIdle])

    const acceptRoundDebit = useCallback((amount, label, txId, snapshot, { isInitialDeal = false } = {}) => {
        if (typeof placeBetTransactional === 'function') {
            const res = placeBetTransactional(amount, label, txId, ({ nextBalance, nextTransactions }) => {
                const atomic = commitBlackjackStorageAtomic({ nextBalance, nextTransactions, snapshot })
                if (!atomic.ok) return atomic
                persistedRoundRef.current = true
                if (isInitialDeal) {
                    preRoundBalanceRef.current = Number((nextBalance + amount).toFixed(2))
                }
                return { ok: true }
            })
            return res?.ok === true
        }
        if (!placeBet(amount, label)) return false
        if (isInitialDeal) {
            preRoundBalanceRef.current = Number(balance.toFixed(2))
        }
        persistedRoundRef.current = writeSavedBlackjackRound(snapshot)
        return true
    }, [balance, placeBet, placeBetTransactional])

    useEffect(() => () => {
        if (chipSlideTimer.current) window.clearTimeout(chipSlideTimer.current)
    }, [])

    const triggerChipSlide = useCallback((amount) => {
        if (chipSlideTimer.current) window.clearTimeout(chipSlideTimer.current)
        setChipSlide({ key: Date.now(), amount })
        chipSlideTimer.current = window.setTimeout(() => setChipSlide(null), 560)
    }, [])

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.STAGE_SELECT:
                if (ev.payload?.kind === 'deal') sfx.play('reveal')
                break
            default:
                break
        }
    }, [sfx])

    const machine = useRoundMachine({ onEvent: handleEvent })

    // Never silently reshuffle mid-hand: callers enforce pre-deal cut-card and
    // per-action shoe reserves, and mandatory dealer draw exhaustion transitions
    // explicitly to `blocked` with preserved liability.
    const drawTop = (sourceShoe) => (
        sourceShoe.length > 0 ? [sourceShoe[0], sourceShoe.slice(1)] : [null, sourceShoe]
    )
    const resetShoe = (deckCount) => {
        countRef.current = createBlackjackCount(deckCount * 52)
        const beforeNonce = readRawFairNonce()
        const freshShoe = buildShoe(deckCount)
        shoeStartNonceRef.current = beforeNonce ?? 0
        return freshShoe
    }
    const ensureShoe = (source) => (source.length < Math.max(decks * 13, 19)) ? resetShoe(decks) : source

    const finishRound = useCallback((finalHands, finalDealer, expectedRoundId = null) => {
        if (expectedRoundId && roundIdRef.current !== expectedRoundId) return
        if (!isBlackjackActionLegal(phaseRef.current, 'settle')) return
        const currentRoundId = roundIdRef.current
        const isPersisted = persistedRoundRef.current
        const settleTxId = makeBlackjackObligationId(currentRoundId, 'settle')
        if (
            currentRoundId
            && (
                settledRoundIdsRef.current.has(currentRoundId)
                || (settleTxId && executedObligationIdsRef.current.has(settleTxId))
                || (isPersisted && !isRoundStillActiveInStorage(currentRoundId))
            )
        ) {
            settledRoundIdsRef.current.add(currentRoundId)
            resetTableToIdle()
            return
        }
        const effectiveInsurance = insuranceRef.current
        countRef.current = observeCards(countRef.current, finalDealer)
        const settlement = settleBlackjackHands(finalHands, finalDealer, effectiveInsurance)
        const creditReturnSafe = settlement.totalReturn === 0
            || (settlement.totalReturn !== null && isSafeBlackjackCreditReturn(balance, settlement.totalReturn))
        if (settlement.arithmeticOverflow || !creditReturnSafe) {
            const acceptedStake = (Number.isFinite(settlement.wagered) ? settlement.wagered : activeBet)
                + (Number.isFinite(effectiveInsurance) ? effectiveInsurance : 0)
            const incident = {
                code: 'ARITHMETIC_RANGE',
                roundId: currentRoundId,
                acceptedStake: Number.isFinite(acceptedStake) ? Number(acceptedStake.toFixed(2)) : 0,
                phase: 'resolving',
                lastValidPhase: 'resolving',
                age: 'unknown',
                recoveryAction: 'void-refund',
            }
            phaseRef.current = 'blocked'
            setPhase('blocked')
            setBlockedIncident(incident)
            if (currentRoundId && isRoundStillActiveInStorage(currentRoundId)) {
                writeSavedBlackjackRound({
                    roundId: currentRoundId,
                    decks,
                    hitsSoft17,
                    shoe,
                    ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
                    hands: finalHands,
                    activeHandIndex,
                    dealer: finalDealer,
                    phase: 'blocked',
                    activeBet: finalHands.reduce((sum, hand) => sum + (hand.wager || 0), 0),
                    originalBet,
                    insurance: effectiveInsurance,
                    insuranceOffered: false,
                    blockedIncident: incident,
                })
            }
            showToast('error', 'Blackjack settlement blocked', 'Arithmetic range exceeded; accepted obligation preserved.')
            return
        }
        const bestMultiplier = settlement.hands.reduce((best, hand) => Math.max(best, hand.result?.multiplier || 0), 0)
        const labels = settlement.hands.map((hand, index) => `H${index + 1} ${hand.result?.label || 'Loss'}`).join(' · ')
        const isAllSurrendered = settlement.hands.length > 0 && settlement.hands.every(h => h.result?.label === 'Surrender')
        let settledCommitted = true
        let failureCode = null
        if (settlement.totalReturn > 0) {
            if (typeof addWinningsTransactional === 'function' && settleTxId && isPersisted) {
                const txResult = addWinningsTransactional(
                    settlement.totalReturn,
                    'Blackjack return',
                    settleTxId,
                    ({ nextBalance, nextTransactions }) => {
                        if (!isRoundStillActiveInStorage(currentRoundId)) {
                            return { ok: false, code: 'already-settled' }
                        }
                        return commitBlackjackStorageAtomic({
                            nextBalance,
                            nextTransactions,
                            clearRoundId: currentRoundId,
                        })
                    },
                )
                settledCommitted = txResult?.ok === true
                failureCode = txResult?.code || null
            } else {
                if (currentRoundId && isPersisted) markRoundSettledInStorage(currentRoundId)
                clearSavedBlackjackRound()
                addWinnings(settlement.totalReturn, 'Blackjack return')
            }
        } else if (currentRoundId && isPersisted && !isRoundStillActiveInStorage(currentRoundId)) {
            settledCommitted = false
            failureCode = 'already-settled'
        } else {
            if (currentRoundId && isPersisted) markRoundSettledInStorage(currentRoundId)
            clearSavedBlackjackRound()
        }
        if (!settledCommitted) {
            if (failureCode === 'already-settled' || failureCode === 'duplicate-transaction') {
                if (currentRoundId) settledRoundIdsRef.current.add(currentRoundId)
                if (settleTxId) executedObligationIdsRef.current.add(settleTxId)
                resetTableToIdle()
            } else {
                showToast('error', 'Blackjack settlement deferred', 'Storage rejected settlement commit; active round preserved.')
            }
            return
        }
        if (currentRoundId) settledRoundIdsRef.current.add(currentRoundId)
        if (settleTxId) executedObligationIdsRef.current.add(settleTxId)
        roundIdRef.current = null
        persistedRoundRef.current = false
        const capturedPreRoundBalance = preRoundBalanceRef.current
        preRoundBalanceRef.current = null
        if (currentRoundId) {
            const totalStake = settlement.wagered + effectiveInsurance
            void recordBlackjackAuthorityFinal({
                roundId: currentRoundId,
                stake: totalStake,
                payout: settlement.totalReturn,
                ...(isAllSurrendered ? { exitKind: 'cashout' } : {}),
                balanceBeforeRound: capturedPreRoundBalance ?? Number((balance + totalStake).toFixed(2)),
                selected: {
                    hands: settlement.hands.map(hand => ({
                        cards: hand.cards,
                        wager: hand.wager,
                        result: hand.result,
                    })),
                    dealer: finalDealer,
                    insurance: effectiveInsurance,
                },
            })
        }
        setHands(settlement.hands)
        setOutcomeSummary(settlement)
        if (typeof document !== 'undefined' && typeof document.createElement === 'function' && settlement.profit > 0 && settlement.hands.some(hand => hand.result?.label === 'Blackjack')) {
            confetti({ particleCount: 48, spread: 64, startVelocity: 30, scalar: 0.8, colors: ['#f6c85f', '#fff1b8', '#d7a943'], disableForReducedMotion: true })
        }
        session.record({
            id: currentRoundId || crypto.randomUUID(),
            label: labels || 'Blackjack',
            profit: settlement.profit,
            betAmount: settlement.wagered + effectiveInsurance,
            multiplier: bestMultiplier,
            meta: {
                hands: settlement.hands.map(hand => hand.result),
                dealerScore: settlement.dealerScore,
                insuranceReturn: settlement.insuranceReturn,
            },
        })
        if (bestMultiplier >= 2.5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit: settlement.profit, multiplier: bestMultiplier })
        } else {
            playSound(settlement.profit >= 0 ? 'win' : 'loss')
        }
        sfx.play(settlement.profit > 0 ? 'win' : settlement.profit === 0 ? 'reveal' : 'lose')
        const toastKind = isAllSurrendered
            ? 'cashout'
            : settlement.profit > 0
                ? 'win'
                : settlement.profit === 0
                    ? 'push'
                    : 'lose'
        setToast({
            kind: toastKind,
            multiplier: bestMultiplier > 0 ? bestMultiplier : null,
            amount: settlement.profit,
            message: labels || 'Blackjack settled',
        })
        machine.finish({ kind: toastKind, profit: settlement.profit, multiplier: bestMultiplier, dealerScore: settlement.dealerScore })
        showToast(settlement.profit >= 0 ? 'win' : settlement.profit === 0 ? 'bet' : 'loss', 'Blackjack settled', `${settlement.profit >= 0 ? '+' : ''}${formatCredits(settlement.profit)}`)
        phaseRef.current = 'idle'
        insuranceRef.current = 0
        insuranceOfferedRef.current = false
        setPhase('idle')
        setActiveBet(0)
        setOriginalBet(0)
        setInsuranceOffered(false)
        setBlockedIncident(null)
    }, [activeBet, activeHandIndex, addWinnings, addWinningsTransactional, balance, decks, hitsSoft17, machine, originalBet, playSound, resetTableToIdle, session, shoe, showToast, sfx])

    const finishDealerAndSettle = useCallback((finalHands, sourceShoe = shoe, expectedRoundId = null) => {
        if (expectedRoundId && roundIdRef.current !== expectedRoundId) return
        const currentRoundId = roundIdRef.current
        if (currentRoundId && persistedRoundRef.current && !isRoundStillActiveInStorage(currentRoundId)) {
            roundIdRef.current = null
            persistedRoundRef.current = false
            phaseRef.current = 'idle'
            insuranceRef.current = 0
            insuranceOfferedRef.current = false
            setPhase('idle')
            setHands([])
            setDealer([])
            setActiveHandIndex(0)
            setActiveBet(0)
            setOriginalBet(0)
            setInsuranceOffered(false)
            setBlockedIncident(null)
            return
        }
        phaseRef.current = 'resolving'
        const effectiveInsurance = insuranceRef.current
        let nextShoe = sourceShoe
        const nextDealer = [...dealer]
        const dealerShouldPlay = finalHands.some(hand => hand.status !== 'surrendered' && scoreBlackjackHand(hand.cards) <= 21)
        const dealerKeepHitting = () => {
            const score = scoreBlackjackHand(nextDealer)
            if (score < 17) return true
            if (score === 17 && hitsSoft17 && isSoftHand(nextDealer)) return true
            return false
        }
        if (dealerShouldPlay) {
            while (dealerKeepHitting()) {
                if (nextShoe.length === 0) {
                    const acceptedStake = Number((finalHands.reduce((sum, hand) => sum + (hand.wager || 0), 0) + effectiveInsurance).toFixed(2))
                    const incident = {
                        code: 'MANDATORY_DRAW_EXHAUSTED',
                        roundId: currentRoundId,
                        acceptedStake,
                        phase: 'resolving',
                        lastValidPhase: 'resolving',
                        age: 'unknown',
                        recoveryAction: 'void-refund',
                    }
                    phaseRef.current = 'blocked'
                    setPhase('blocked')
                    setDealer(nextDealer)
                    setShoe(nextShoe)
                    setBlockedIncident(incident)
                    if (currentRoundId && isRoundStillActiveInStorage(currentRoundId)) {
                        writeSavedBlackjackRound({
                            roundId: currentRoundId,
                            decks,
                            hitsSoft17,
                            shoe: nextShoe,
                            ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
                            hands: finalHands,
                            activeHandIndex,
                            dealer: nextDealer,
                            phase: 'blocked',
                            activeBet: finalHands.reduce((sum, hand) => sum + (hand.wager || 0), 0),
                            originalBet,
                            insurance: effectiveInsurance,
                            insuranceOffered: false,
                            blockedIncident: incident,
                        })
                    }
                    showToast('error', 'Mandatory dealer draw blocked', 'Shoe exhausted before mandatory dealer draw; accepted obligation preserved.')
                    return
                }
                let card
                ;[card, nextShoe] = drawTop(nextShoe)
                if (!card) return
                countRef.current = dealCards(countRef.current, [card])
                nextDealer.push(card)
            }
        }
        setPhase('resolving')
        setDealer(nextDealer)
        setShoe(nextShoe)
        if (currentRoundId && isRoundStillActiveInStorage(currentRoundId)) {
            writeSavedBlackjackRound({
                roundId: currentRoundId,
                decks,
                hitsSoft17,
                shoe: nextShoe,
                ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
                hands: finalHands,
                activeHandIndex,
                dealer: nextDealer,
                phase: 'resolving',
                activeBet: finalHands.reduce((sum, hand) => sum + (hand.wager || 0), 0),
                originalBet,
                insurance: effectiveInsurance,
                insuranceOffered: false,
            })
        }
        schedule(() => finishRound(finalHands, nextDealer, currentRoundId), 220)
    }, [dealer, finishRound, hitsSoft17, schedule, shoe])

    const voidAndRefundBlockedRound = useCallback(() => {
        if (!isBlackjackActionLegal(phaseRef.current, 'void-refund')) return
        if (!ensureActiveRoundOwned()) return
        const incident = blockedIncident
        const currentRoundId = roundIdRef.current || incident?.roundId
        if (!currentRoundId || !incident) return
        const voidObligationId = makeBlackjackObligationId(currentRoundId, 'void-refund')
        if (
            !voidObligationId
            || executedObligationIdsRef.current.has(voidObligationId)
            || settledRoundIdsRef.current.has(currentRoundId)
        ) {
            resetTableToIdle()
            return
        }
        const refundAmount = Number(incident.acceptedStake)
        if (!Number.isFinite(refundAmount) || refundAmount <= 0 || !isSafeBlackjackCreditReturn(balance, refundAmount)) {
            showToast('error', 'Void refund blocked', 'Accepted stake exceeds safe practice-credit range; obligation remains preserved.')
            return
        }
        const isPersisted = persistedRoundRef.current
        let refundCommitted = true
        let failureCode = null
        if (typeof addWinningsTransactional === 'function' && isPersisted) {
            const txResult = addWinningsTransactional(
                refundAmount,
                'Blackjack void refund',
                voidObligationId,
                ({ nextBalance, nextTransactions }) => {
                    if (!isRoundStillActiveInStorage(currentRoundId)) {
                        return { ok: false, code: 'already-settled' }
                    }
                    return commitBlackjackStorageAtomic({
                        nextBalance,
                        nextTransactions,
                        clearRoundId: currentRoundId,
                    })
                },
            )
            refundCommitted = txResult?.ok === true
            failureCode = txResult?.code || null
        } else if (isPersisted && !isRoundStillActiveInStorage(currentRoundId)) {
            refundCommitted = false
            failureCode = 'already-settled'
        } else {
            if (isPersisted) markRoundSettledInStorage(currentRoundId)
            clearSavedBlackjackRound()
            addWinnings(refundAmount, 'Blackjack void refund')
        }
        if (!refundCommitted) {
            if (failureCode === 'already-settled' || failureCode === 'duplicate-transaction') {
                settledRoundIdsRef.current.add(currentRoundId)
                executedObligationIdsRef.current.add(voidObligationId)
                resetTableToIdle()
            } else {
                showToast('error', 'Void refund deferred', 'Storage rejected refund commit; blocked obligation remains preserved.')
            }
            return
        }
        executedObligationIdsRef.current.add(voidObligationId)
        settledRoundIdsRef.current.add(currentRoundId)
        const capturedPreRoundBalance = preRoundBalanceRef.current
        void recordBlackjackAuthorityFinal({
            roundId: currentRoundId,
            stake: refundAmount,
            payout: refundAmount,
            exitKind: 'cancel',
            balanceBeforeRound: capturedPreRoundBalance ?? Number((balance + refundAmount).toFixed(2)),
            selected: {
                voidReason: incident.code,
                recoveryAction: 'void-refund',
                hands: hands.map(hand => ({ cards: hand.cards, wager: hand.wager, status: hand.status })),
                dealer,
                insurance: insuranceRef.current,
            },
        })
        machine.finish({ kind: 'cancel', profit: 0, multiplier: 0, voidReason: incident.code })
        setToast({
            kind: 'cashout',
            multiplier: null,
            amount: 0,
            message: `Round voided (${incident.code}) · Refunded ${formatCredits(refundAmount)}`,
        })
        showToast('info', 'Blackjack round voided', `Refunded accepted stake ${formatCredits(refundAmount)}`)
        resetTableToIdle()
    }, [addWinnings, addWinningsTransactional, balance, blockedIncident, dealer, ensureActiveRoundOwned, hands, machine, resetTableToIdle, showToast])

    const recoveredRef = useRef(false)
    useEffect(() => {
        if (recoveredRef.current) return
        if (initialRecovery.status === 'quarantined') {
            recoveredRef.current = true
            showToast('error', 'Saved Blackjack round quarantined', 'Incomplete or mismatched round data was left unchanged.')
            return
        }
        if (!initialSavedRound) return
        recoveredRef.current = true
        if (initialSavedRound.decks && initialSavedRound.decks !== 4) {
            countRef.current = createBlackjackCount(initialSavedRound.decks * 52)
        }
        if (initialSavedRound.phase === 'blocked') {
            showToast('error', 'Blocked Blackjack obligation restored', 'Accepted stake preserved; explicit void/refund recovery is available.')
        } else if (initialSavedRound.phase === 'playing') {
            showToast('info', 'Blackjack hand restored', 'Resumed your interrupted round with practice credits preserved.')
        } else if (initialSavedRound.phase === 'resolving') {
            schedule(() => {
                const isPendingNatural = initialSavedRound.hands.length === 1 && isNaturalBlackjack(initialSavedRound.hands[0])
                if (isPendingNatural) {
                    finishRound(initialSavedRound.hands, initialSavedRound.dealer, initialSavedRound.roundId)
                    return
                }
                const stillPlayable = nextPlayableHandIndex(initialSavedRound.hands, initialSavedRound.activeHandIndex)
                if (stillPlayable >= 0) {
                    phaseRef.current = 'playing'
                    setActiveHandIndex(stillPlayable)
                    setPhase('playing')
                } else {
                    finishDealerAndSettle(initialSavedRound.hands, initialSavedRound.shoe, initialSavedRound.roundId)
                }
            }, 60)
        }
    }, [finishDealerAndSettle, finishRound, initialRecovery.status, initialSavedRound, schedule, showToast])

    const advanceFromHand = useCallback((nextHands, nextShoe = shoe, afterIndex = activeHandIndex, expectedRoundId = null) => {
        if (expectedRoundId && roundIdRef.current !== expectedRoundId) return
        const currentRoundId = roundIdRef.current
        let nextIndex = nextPlayableHandIndex(nextHands, afterIndex)
        // Selecting a later tab can leave an earlier hand active.
        if (nextIndex < 0 && afterIndex >= 0) nextIndex = nextPlayableHandIndex(nextHands)
        setHands(nextHands)
        const nextTotalBet = nextHands.reduce((sum, hand) => sum + (hand.wager || 0), 0)
        setActiveBet(nextTotalBet)
        if (nextIndex >= 0) {
            phaseRef.current = 'playing'
            setActiveHandIndex(nextIndex)
            setPhase('playing')
            if (currentRoundId && isRoundStillActiveInStorage(currentRoundId)) {
                writeSavedBlackjackRound({
                    roundId: currentRoundId,
                    decks,
                    hitsSoft17,
                    shoe: nextShoe,
                    ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
                    hands: nextHands,
                    activeHandIndex: nextIndex,
                    dealer,
                    phase: 'playing',
                    activeBet: nextTotalBet,
                    originalBet,
                    insurance: insuranceRef.current,
                    insuranceOffered: insuranceOfferedRef.current,
                })
            }
            return
        }
        finishDealerAndSettle(nextHands, nextShoe, currentRoundId)
    }, [activeHandIndex, finishDealerAndSettle, shoe])

    const advanceAfterReveal = (nextHands, nextShoe) => {
        // No other action may change the round while this snapshot is pending.
        const currentRoundId = roundIdRef.current
        phaseRef.current = 'resolving'
        setPhase('resolving')
        schedule(() => advanceFromHand(nextHands, nextShoe, activeHandIndex, currentRoundId), 300)
    }

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (!isBlackjackActionLegal(phaseRef.current, 'deal') || phase !== 'idle' || roundIdRef.current) { resolve({ profit: 0 }); return }
        if (!isSafeBlackjackWager(betAmount) || !isSafeBlackjackCreditMutation(balance, betAmount, betAmount * 2.5)) {
            showToast('error', 'Invalid wager', 'Wager exceeds safe practice-credit range.')
            resolve({ profit: 0 })
            return
        }
        if (betAmount > balance) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve({ profit: 0 })
            return
        }
        let nextShoe = ensureShoe(shoe)
        if (!hasSufficientShoeForAction(nextShoe.length, 'deal')) {
            showToast('error', 'Deal unavailable', 'Remaining shoe does not meet the pre-deal cut-card reserve.')
            resolve({ profit: 0 })
            return
        }
        const initialPlayer = []
        const initialDealer = []
        for (let i = 0; i < 2; i++) {
            let card
            ;[card, nextShoe] = drawTop(nextShoe)
            initialPlayer.push(card)
            ;[card, nextShoe] = drawTop(nextShoe)
            initialDealer.push(card)
        }
        const roundId = `bj-${crypto.randomUUID()}`
        const dealObligationId = makeBlackjackObligationId(roundId, 'deal')
        const initialHands = [makeBlackjackHand({ cards: initialPlayer, wager: betAmount, id: `hand-${Date.now()}` })]
        const isNatural = scoreBlackjackHand(initialPlayer) === 21
        const nextPhase = isNatural ? 'resolving' : 'playing'
        const nextInsuranceOffered = !isNatural && initialDealer[0]?.rank === 'A'
        const roundSnapshot = {
            roundId,
            decks,
            hitsSoft17,
            shoe: nextShoe,
            ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
            hands: initialHands,
            activeHandIndex: 0,
            dealer: initialDealer,
            phase: nextPhase,
            activeBet: betAmount,
            originalBet: betAmount,
            insurance: 0,
            insuranceOffered: nextInsuranceOffered,
        }
        if (!acceptRoundDebit(betAmount, 'Blackjack', dealObligationId, roundSnapshot, { isInitialDeal: true })) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve({ profit: 0 })
            return
        }
        if (dealObligationId) executedObligationIdsRef.current.add(dealObligationId)
        roundIdRef.current = roundId
        phaseRef.current = nextPhase
        insuranceRef.current = 0
        insuranceOfferedRef.current = nextInsuranceOffered
        setBlockedIncident(null)
        setLastBet(betAmount)
        setToast(null)
        playSound('deal')
        sfx.play('click')
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { betAmount, decks, hitsSoft17 }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount }, at: 0 },
            { index: 3, type: ROUND_EVENTS.STAGE_SELECT, payload: { kind: 'deal' }, at: 60 },
        ], { autoFinish: false })
        countRef.current = dealCards(countRef.current, [...initialPlayer, ...initialDealer])
        countRef.current = observeCards(countRef.current, [...initialPlayer, initialDealer[0]])
        setShoe(nextShoe)
        setHands(initialHands)
        setActiveHandIndex(0)
        setDealer(initialDealer)
        setActiveBet(betAmount)
        setOriginalBet(betAmount)
        setOutcomeSummary(null)
        triggerChipSlide(betAmount)
        setInsuranceOffered(nextInsuranceOffered)
        if (isNatural) {
            setPhase('resolving')
            schedule(() => finishRound(initialHands, initialDealer, roundId), 320)
        } else {
            setPhase('playing')
        }
        resolve({ profit: 0 })
    })

    const hit = () => {
        if (phase !== 'playing' || !isBlackjackActionLegal(phaseRef.current, 'hit')) return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!activeHand || activeHand.status !== 'active' || activeHand.isSplitAces) return
        if (!hasSufficientShoeForAction(shoe.length, 'hit')) {
            showToast('error', 'Hit unavailable', 'Remaining shoe must reserve cards for the mandatory dealer draw.')
            return
        }
        playSound('flip')
        let nextShoe = shoe; let card
        ;[card, nextShoe] = drawTop(nextShoe)
        if (!card) return
        const nextCards = [...activeHand.cards, card]
        const nextHand = {
            ...activeHand,
            cards: nextCards,
            status: scoreBlackjackHand(nextCards) > 21 ? 'busted' : 'active',
        }
        const nextHands = hands.map((hand, index) => index === activeHandIndex ? nextHand : hand)
        countRef.current = observeCards(dealCards(countRef.current, [card]), [card])
        setShoe(nextShoe)
        if (roundIdRef.current && isRoundStillActiveInStorage(roundIdRef.current)) {
            writeSavedBlackjackRound({
                roundId: roundIdRef.current,
                decks,
                hitsSoft17,
                shoe: nextShoe,
                ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
                hands: nextHands,
                activeHandIndex,
                dealer,
                phase: nextHand.status === 'busted' ? 'resolving' : 'playing',
                activeBet,
                originalBet,
                insurance: insuranceRef.current,
                insuranceOffered: insuranceOfferedRef.current,
            })
        }
        if (nextHand.status === 'busted') {
            advanceAfterReveal(nextHands, nextShoe)
            return
        }
        setHands(nextHands)
    }

    const stand = () => {
        if (phase !== 'playing' || !isBlackjackActionLegal(phaseRef.current, 'stand')) return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!activeHand || activeHand.status !== 'active') return
        phaseRef.current = 'resolving'
        playSound('click')
        const nextHands = hands.map((hand, index) => index === activeHandIndex ? { ...hand, status: 'standing' } : hand)
        advanceFromHand(nextHands, shoe, activeHandIndex, roundIdRef.current)
    }

    const doubleDown = () => {
        if (phase !== 'playing' || !isBlackjackActionLegal(phaseRef.current, 'double')) return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!canDoubleHand(activeHand)) return
        if (!hasSufficientShoeForAction(shoe.length, 'double')) {
            showToast('error', 'Double unavailable', 'Remaining shoe must reserve cards for the mandatory dealer draw.')
            return
        }
        const currentInsurance = insuranceRef.current
        if (
            !isSafeBlackjackWager(activeBet + activeHand.wager + currentInsurance)
            || !isSafeBlackjackCreditMutation(balance, activeHand.wager, (activeBet + activeHand.wager) * 2 + currentInsurance * 3)
        ) {
            showToast('error', 'Invalid wager', 'Double exceeds safe practice-credit range.')
            return
        }
        const currentRoundId = roundIdRef.current || `bj-${Date.now()}`
        const doubleObligationId = makeBlackjackObligationId(currentRoundId, 'double', activeHand.id)
        if (doubleObligationId && executedObligationIdsRef.current.has(doubleObligationId)) return
        let nextShoe = shoe; let card
        ;[card, nextShoe] = drawTop(nextShoe)
        if (!card) return
        const nextCards = [...activeHand.cards, card]
        const nextHand = {
            ...activeHand,
            cards: nextCards,
            doubled: true,
            wager: activeHand.wager * 2,
            status: scoreBlackjackHand(nextCards) > 21 ? 'busted' : 'standing',
        }
        const nextHands = hands.map((hand, index) => index === activeHandIndex ? nextHand : hand)
        const nextTotalBet = nextHands.reduce((sum, hand) => sum + (hand.wager || 0), 0)
        const snapshot = {
            roundId: currentRoundId,
            decks,
            hitsSoft17,
            shoe: nextShoe,
            ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
            hands: nextHands,
            activeHandIndex,
            dealer,
            phase: 'resolving',
            activeBet: nextTotalBet,
            originalBet,
            insurance: currentInsurance,
            insuranceOffered: insuranceOfferedRef.current,
        }
        if (!acceptRoundDebit(activeHand.wager, 'Blackjack double', doubleObligationId, snapshot)) {
            showToast('error', 'Not enough credits', 'Cannot double')
            return
        }
        if (doubleObligationId) executedObligationIdsRef.current.add(doubleObligationId)
        phaseRef.current = 'resolving'
        playSound('deal')
        countRef.current = observeCards(dealCards(countRef.current, [card]), [card])
        setShoe(nextShoe)
        advanceAfterReveal(nextHands, nextShoe)
    }

    const surrender = () => {
        if (phase !== 'playing' || !isBlackjackActionLegal(phaseRef.current, 'surrender')) return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!canSurrenderHand(activeHand, activeHandIndex, hands)) return
        phaseRef.current = 'resolving'
        playSound('click')
        const nextHands = hands.map((hand, index) => index === activeHandIndex ? { ...hand, status: 'surrendered', surrendered: true } : hand)
        advanceFromHand(nextHands, shoe, activeHandIndex, roundIdRef.current)
    }

    const split = () => {
        if (phase !== 'playing' || !isBlackjackActionLegal(phaseRef.current, 'split')) return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!canSplitHand(activeHand, hands)) return
        if (!hasSufficientShoeForAction(shoe.length, 'split')) {
            showToast('error', 'Split unavailable', 'Remaining shoe must reserve cards for the mandatory dealer draw.')
            return
        }
        const currentInsurance = insuranceRef.current
        if (
            !isSafeBlackjackWager(activeBet + activeHand.wager + currentInsurance)
            || !isSafeBlackjackCreditMutation(balance, activeHand.wager, (activeBet + activeHand.wager) * 2 + currentInsurance * 3)
        ) {
            showToast('error', 'Invalid wager', 'Split exceeds safe practice-credit range.')
            return
        }
        const currentRoundId = roundIdRef.current || `bj-${Date.now()}`
        const splitObligationId = makeBlackjackObligationId(currentRoundId, 'split', activeHand.id)
        if (splitObligationId && executedObligationIdsRef.current.has(splitObligationId)) return
        let nextShoe = shoe
        let firstCard; let secondCard
        ;[firstCard, nextShoe] = drawTop(nextShoe)
        ;[secondCard, nextShoe] = drawTop(nextShoe)
        if (!firstCard || !secondCard) return
        const splitHands = splitBlackjackHand(activeHand, firstCard, secondCard)
        const nextHands = [
            ...hands.slice(0, activeHandIndex),
            ...splitHands,
            ...hands.slice(activeHandIndex + 1),
        ]
        const nextTotalBet = nextHands.reduce((sum, hand) => sum + (hand.wager || 0), 0)
        const snapshot = {
            roundId: currentRoundId,
            decks,
            hitsSoft17,
            shoe: nextShoe,
            ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
            hands: nextHands,
            activeHandIndex,
            dealer,
            phase: 'playing',
            activeBet: nextTotalBet,
            originalBet,
            insurance: currentInsurance,
            insuranceOffered: insuranceOfferedRef.current,
        }
        if (!acceptRoundDebit(activeHand.wager, 'Blackjack split', splitObligationId, snapshot)) {
            showToast('error', 'Not enough credits', 'Cannot split')
            return
        }
        if (splitObligationId) executedObligationIdsRef.current.add(splitObligationId)
        phaseRef.current = 'resolving'
        playSound('deal')
        countRef.current = observeCards(dealCards(countRef.current, [firstCard, secondCard]), [firstCard, secondCard])
        setShoe(nextShoe)
        advanceFromHand(nextHands, nextShoe, activeHandIndex - 1, currentRoundId)
    }

    const takeInsurance = () => {
        if (!insuranceOffered || !insuranceOfferedRef.current || phase !== 'playing' || !isBlackjackActionLegal(phaseRef.current, 'insurance-accept')) return
        if (!ensureActiveRoundOwned()) return
        const cost = originalBet / 2
        if (
            !isSafeBlackjackWager(cost)
            || !isSafeBlackjackWager(activeBet + cost)
            || !isSafeBlackjackCreditMutation(balance, cost, activeBet * 2.5 + cost * 3)
        ) {
            showToast('error', 'Invalid wager', 'Insurance exceeds safe practice-credit range.')
            return
        }
        const currentRoundId = roundIdRef.current || `bj-${Date.now()}`
        const insuranceObligationId = makeBlackjackObligationId(currentRoundId, 'insurance-accept')
        if (insuranceObligationId && executedObligationIdsRef.current.has(insuranceObligationId)) return
        const snapshot = {
            roundId: currentRoundId,
            decks,
            hitsSoft17,
            shoe,
            ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
            hands,
            activeHandIndex,
            dealer,
            phase: 'playing',
            activeBet,
            originalBet,
            insurance: cost,
            insuranceOffered: false,
        }
        if (!acceptRoundDebit(cost, 'Blackjack insurance', insuranceObligationId, snapshot)) {
            showToast('error', 'Not enough credits', 'Cannot insure')
            return
        }
        if (insuranceObligationId) executedObligationIdsRef.current.add(insuranceObligationId)
        insuranceRef.current = cost
        insuranceOfferedRef.current = false
        playSound('click')
        setInsuranceOffered(false)
        showToast('bet', 'Insurance taken', `Side bet ${formatCredits(cost)}`)
    }

    const declineInsurance = () => {
        if (!insuranceOffered || !insuranceOfferedRef.current || phase !== 'playing' || !isBlackjackActionLegal(phaseRef.current, 'insurance-decline')) return
        if (!ensureActiveRoundOwned()) return
        insuranceOfferedRef.current = false
        setInsuranceOffered(false)
        if (roundIdRef.current && isRoundStillActiveInStorage(roundIdRef.current)) {
            writeSavedBlackjackRound({
                roundId: roundIdRef.current,
                decks,
                hitsSoft17,
                shoe,
                ...(shoeStartNonceRef.current !== null ? { shoeStartNonce: shoeStartNonceRef.current } : {}),
                hands,
                activeHandIndex,
                dealer,
                phase: 'playing',
                activeBet,
                originalBet,
                insurance: insuranceRef.current,
                insuranceOffered: false,
            })
        }
    }

    const onDecks = (n) => { setDecks(n); setShoe(resetShoe(n)) }

    const runStudy = (count = 500) => {
        if (studyRunning) return
        setStudyRunning(true)
        const work = () => {
            let local = buildShoe(decks)
            let win = 0, loss = 0, push = 0, bj = 0
            let bankroll = 0
            const startBet = 1
            for (let i = 0; i < count; i++) {
                if (local.length < 26) local = buildShoe(decks)
                const p = [local.shift(), local.shift()]
                const d = [local.shift(), local.shift()]
                let bet = startBet
                while (true) {
                    const score = scoreBlackjackHand(p)
                    if (score >= 21) break
                    const recommendation = recommendBlackjackAction({
                        player: p,
                        dealerCard: d[0],
                        decks,
                        hitsSoft17,
                        available: { double: false, split: false, surrender: false },
                    })
                    if (recommendation.action === 'stand') break
                    p.push(local.shift())
                }
                while (true) {
                    const ds = scoreBlackjackHand(d)
                    if (ds >= 17 && !(ds === 17 && hitsSoft17 && isSoftHand(d))) break
                    d.push(local.shift())
                }
                const ps = scoreBlackjackHand(p)
                const ds = scoreBlackjackHand(d)
                const isBj = p.length === 2 && ps === 21
                if (ps > 21) { loss++; bankroll -= bet }
                else if (ds > 21 || ps > ds) {
                    if (isBj) { bj++; bankroll += bet * 1.5 }
                    else { win++; bankroll += bet }
                } else if (ps === ds) push++
                else { loss++; bankroll -= bet }
            }
            setStudyResults({ count, win, loss, push, bj, bankroll, edge: (bankroll / count) * 100 })
            setStudyRunning(false)
        }
        schedule(work, 30)
    }

    const activeHand = hands[activeHandIndex] || hands[0] || makeBlackjackHand({ cards: [], wager: 0, status: 'idle', id: 'empty' })
    const activeScore = scoreBlackjackHand(activeHand.cards)
    const canSplitActive = canSplitHand(activeHand, hands)
    const canDoubleActive = canDoubleHand(activeHand)
    const canSurrenderActive = canSurrenderHand(activeHand, activeHandIndex, hands)
    const recommendation = recommendBlackjackAction({
        player: activeHand.cards,
        dealerCard: dealer[0],
        decks,
        hitsSoft17,
        available: { hit: activeHand.status === 'active' && !activeHand.isSplitAces, stand: activeHand.status === 'active', split: canSplitActive, double: canDoubleActive, surrender: canSurrenderActive },
    })
    const inRound = phase !== 'idle'
    const hint = inRound ? recommendation.reason : 'Deal a hand to receive guidance.'
    const recentProfit = useMemo(() => session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0), [session.history])
    const hintAction = recommendation.action

    // When a hand is dealt, bring the table/action stage into view so mobile
    // players see the cards and hit/stand controls instead of them landing
    // below the fold. Same class as the Poker action-bar fix.
    useScrollActionIntoView(stageRef, inRound, [inRound], { block: 'nearest' })
    const dealerVisible = dealer[0] ? `${dealer[0].rank}${suitGlyph(dealer[0].suit)} (${dealerUpValue(dealer[0])})` : '—'
    const playerTotalLabel = activeHand.cards.length ? `${activeScore}${isSoftHand(activeHand.cards) ? ' soft' : ''}` : '—'

    // BetPanel owns Space, while the in-hand keys map directly to blackjack
    // actions. Capture the action keys so they cannot be mistaken for stake
    // shortcuts (H/D) while a hand is live.
    useEffect(() => {
        const onKeyDown = (event) => {
            const target = event.target
            if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target?.tagName)) return
            if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || phase !== 'playing') return
            const key = event.key.toLowerCase()
            if (!['h', 's', 'd'].includes(key)) return
            event.preventDefault()
            event.stopPropagation()
            if (key === 'h') hit()
            else if (key === 's') stand()
            else doubleDown()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
    }, [phase, hit, stand, doubleDown])

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#8aceff"
            backdrop="/assets/games/backdrops/backdrop-felt-green.webp"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    fixedBetAmount={selectedChip}
                    runningRound={false}
                    actionLabel="Deal Hand"
                    onPlay={performPlay}
                    disableAuto
                    lastBet={lastBet}
                    playPhase={inRound ? 'in-round' : null}
                    playLabel={phase === 'blocked' ? 'Blocked' : inRound ? 'Stand' : 'Deal Hand'}
                    onPlayPhaseAction={stand}
                    playButtonProps={phase === 'resolving' || phase === 'blocked' ? { disabled: true } : undefined}
                >
                    <div className="bp-section">
                        <label className="bp-label">Chip</label>
                        <div className="bp-row bj-chip-choice-row">
                            {[1, 5, 25, 100, 500].flatMap(value => [
                                <img key={`${value}-chip`} className="bp-chip-option-image" src={chipImageFor(value)} alt="" aria-hidden="true" />,
                                <button key={value} type="button" className={`bp-bet-btn bp-chip-choice ${selectedChip === value ? 'active' : ''}`} disabled={inRound} onClick={() => setSelectedChip(value)} aria-label={`Select ${value} chip`}>{value}</button>,
                            ])}
                        </div>
                    </div>
                    <div className="bp-section">
                        <label className="bp-label">Decks</label>
                        <div className="bp-row">
                            {[1, 2, 4, 6, 8].map(n => (
                                <button key={n} className={`bp-bet-btn ${decks === n ? 'active' : ''}`} disabled={inRound} onClick={() => onDecks(n)}>{n}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-section">
                        <label className="bp-label">Dealer rule</label>
                        <div className="bp-row">
                            <button className={`bp-bet-btn ${!hitsSoft17 ? 'active' : ''}`} disabled={inRound} onClick={() => setHitsSoft17(false)}>S17</button>
                            <button className={`bp-bet-btn ${hitsSoft17 ? 'active' : ''}`} disabled={inRound} onClick={() => setHitsSoft17(true)}>H17</button>
                        </div>
                    </div>
                    <button className="bp-bet-btn" disabled={studyRunning} onClick={() => runStudy(500)}>
                        {studyRunning ? 'Running 500-hand study…' : 'Run 500-hand study'}
                    </button>
                    {studyResults && (
                        <p className="bp-hint">Edge {studyResults.edge.toFixed(2)}% · BJ {studyResults.bj}</p>
                    )}
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay stats={session.stats} definition={definition} />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame minHeight={520} maxWidth={920} loading={!preloader.ready} className="bj-stage-frame" mobileScrollable>
                <div className="bj-stage" ref={stageRef}>
                    <svg className="bj-stage-ornament" viewBox="0 0 920 500" preserveAspectRatio="none" aria-hidden="true">
                        <defs>
                            <linearGradient id="bj-arc-line" x1="0" x2="1">
                                <stop offset="0" stopColor="#f5cf73" stopOpacity="0" />
                                <stop offset=".5" stopColor="#f5cf73" stopOpacity=".72" />
                                <stop offset="1" stopColor="#f5cf73" stopOpacity="0" />
                            </linearGradient>
                            <path id="bj-arc-text-path" d="M 122 350 Q 460 230 798 350" fill="none" />
                        </defs>
                        <ellipse cx="460" cy="350" rx="380" ry="110" fill="none" stroke="url(#bj-arc-line)" strokeWidth="1" />
                        <ellipse cx="460" cy="350" rx="300" ry="80" fill="none" stroke="#f5cf73" strokeOpacity=".2" strokeWidth="1" />
                        <path d="M80 350 Q460 212 840 350" fill="none" stroke="#e4b957" strokeOpacity=".28" strokeWidth="2" strokeDasharray="3 12" />
                        <text className="bj-arc-engraving" aria-hidden="true">
                            <textPath href="#bj-arc-text-path" startOffset="50%" textAnchor="middle">BLACKJACK PAYS 3 TO 2 · DEALER STANDS ON ALL 17s</textPath>
                        </text>
                        <circle cx="460" cy="350" r="7" fill="#e4b957" fillOpacity=".24" />
                    </svg>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <p className="bj-shortcut-hint" aria-hidden="true">Space · Deal / stand &nbsp; H · Hit &nbsp; S · Stand &nbsp; D · Double</p>
                    {chipSlide ? (
                        <span key={chipSlide.key} className="bj-chip-slide" aria-hidden="true">
                            <img src="/assets/games/chips/chip-stack.webp" alt="" />
                            <b>{formatCredits(chipSlide.amount)}</b>
                        </span>
                    ) : null}
                    <div className="bj-shoe" aria-label="Blackjack card shoe">
                        <img src="/assets/games/cards/card-back-lux.webp" alt="" />
                        <span>Shoe</span>
                    </div>
                    <div className="bj-table-status" aria-label="Blackjack table status">
                        <div>
                            <span>Dealer up-card</span>
                            <strong>{dealerVisible}</strong>
                        </div>
                        <div>
                            <span>Player total</span>
                            <strong>{playerTotalLabel}</strong>
                        </div>
                        <div>
                            <span>Rule</span>
                            <strong>{decks} decks · {hitsSoft17 ? 'H17' : 'S17'}</strong>
                        </div>
                        <div className="bj-active-bet">
                            <span>Active bet</span>
                            <strong>{activeBet ? `${formatCredits(activeHand.wager || activeBet)} / ${formatCredits(activeBet)}` : '—'}</strong>
                            <span className="bj-chip-stack" aria-label={activeBet ? `Bet stack ${formatCredits(activeBet)}` : 'Bet stack ready'}>
                                <img className="bj-chip-image bj-chip-image-back" src={chipImageFor(activeBet || 100)} alt="" />
                                <img className="bj-chip-image bj-chip-image-mid" src={chipImageFor(Math.max(5, Math.round((activeBet || 25) / 4)))} alt="" />
                                <img className="bj-chip-image bj-chip-image-front" src={chipImageFor(Math.max(1, Math.round((activeBet || 5) / 20)))} alt="" />
                            </span>
                        </div>
                    </div>
                    <Hand
                        label={`Dealer ${dealer.length && !inRound ? scoreBlackjackHand(dealer) : inRound && dealer[0] ? `(${dealerUpValue(dealer[0])})` : '--'}`}
                        cards={dealer}
                        hideHole={inRound}
                        isDealer
                        emptyHint={phase === 'idle' ? 'Press Deal to start' : null}
                    />
                    {hands.length > 1 && (
                        <div className="bj-hand-tabs" role="tablist" aria-label="Blackjack hands">
                            {hands.map((hand, index) => (
                                <button
                                    key={hand.id}
                                    type="button"
                                    role="tab"
                                    className={index === activeHandIndex ? 'active' : ''}
                                    disabled={phase !== 'playing' || hand.status !== 'active'}
                                    onClick={() => setActiveHandIndex(index)}
                                >
                                    <span>Hand {index + 1}</span>
                                    <strong>{scoreBlackjackHand(hand.cards)}</strong>
                                    <em>{formatCredits(hand.wager)}</em>
                                </button>
                            ))}
                        </div>
                    )}
                    {hands.length ? hands.map((hand, index) => (
                        <Hand
                            key={hand.id}
                            label={`Hand ${index + 1} · ${scoreBlackjackHand(hand.cards)}${isSoftHand(hand.cards) ? ' soft' : ''}`}
                            cards={hand.cards}
                            active={phase === 'playing' && index === activeHandIndex && hand.status === 'active'}
                            status={hand.result?.label || hand.status}
                            wager={hand.wager}
                        />
                    )) : (
                        <Hand
                            label="Player --"
                            cards={[]}
                            emptyHint={phase === 'idle' ? 'Pick decks · S17/H17 · then Deal' : null}
                        />
                    )}
                    <div className="bj-actions" data-mobile-critical-surface>
                        <StageActionButton className={`bj-primary-action ${hintAction === 'hit' ? 'recommended' : ''}`} disabled={phase !== 'playing' || activeHand.status !== 'active' || activeHand.isSplitAces} onClick={hit}>Hit</StageActionButton>
                        <StageActionButton className={`bj-primary-action ${hintAction === 'stand' ? 'recommended' : ''}`} disabled={phase !== 'playing' || activeHand.status !== 'active'} onClick={stand}>Stand</StageActionButton>
                        <StageActionButton variant="secondary" disabled={phase !== 'playing' || !canSplitActive} onClick={split}>Split</StageActionButton>
                        <StageActionButton variant="secondary" disabled={phase !== 'playing' || !canDoubleActive} onClick={doubleDown}>Double</StageActionButton>
                        <StageActionButton variant="danger" disabled={phase !== 'playing' || !canSurrenderActive} onClick={surrender}>Surrender</StageActionButton>
                    </div>
                    {insuranceOffered && (
                        <div className="bj-insurance">
                            <span>Dealer shows Ace · Insurance?</span>
                            <button disabled={phase !== 'playing'} onClick={takeInsurance}>Yes ({formatCredits(originalBet / 2)})</button>
                            <button disabled={phase !== 'playing'} onClick={declineInsurance}>Decline</button>
                        </div>
                    )}
                    {blockedIncident && (
                        <div className="bj-blocked-alert" role="alert" aria-live="assertive">
                            <div className="bj-blocked-alert-copy">
                                <strong>Blocked obligation ({blockedIncident.code})</strong>
                                <span>
                                    Round {blockedIncident.roundId || 'unknown'} · Accepted stake {formatCredits(blockedIncident.acceptedStake)} · Phase {blockedIncident.phase || blockedIncident.lastValidPhase} · Age: {blockedIncident.age}
                                </span>
                                <small>
                                    No terminal outcome was invented and your accepted stake is preserved. You may void this blocked round to refund the accepted practice-credit stake.
                                </small>
                            </div>
                            <button
                                type="button"
                                className="bj-void-refund-btn"
                                disabled={phase !== 'blocked'}
                                onClick={voidAndRefundBlockedRound}
                            >
                                Void Round &amp; Refund Accepted Stake
                            </button>
                        </div>
                    )}
                    <p className="bj-hint">{hint}</p>
                    <div className="bj-meta">
                        <MultiplierBadge label="Bet" value={activeBet || 0} suffix="" size="sm" state={inRound ? 'active' : 'idle'} />
                        {outcomeSummary && (
                            <span className={`bj-outcome-summary ${outcomeSummary.profit >= 0 ? 'pos' : 'neg'}`}>
                                Return {formatCredits(outcomeSummary.totalReturn)} · P/L {outcomeSummary.profit >= 0 ? '+' : ''}{formatCredits(outcomeSummary.profit)}
                            </span>
                        )}
                    </div>
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('blackjack')} />
            {/* Basic-strategy hand-win frequency. Rounds resolve into win/push/
                loss with 3:2 blackjacks, so the engine's true RTP lives in
                blackjackRules/settleBlackjackHands, not a single multiplier. The
                Probability Lab uses a binary EV model, so we surface the standard
                basic-strategy win frequency (~43% of hands win outright, the rest
                push or lose) and reconcile payoutMultiplier from the definition's
                RTP (0.995) so EV ≈ RTP. The constant is the best available
                single-number summary; deriving an exact per-rule figure would
                require simulating settleBlackjackHands across the full hand space. */}
            <EducationPanel
                definition={definition}
                betAmount={5}
                winProbability={BJ_WIN_FREQUENCY}
                payoutMultiplier={(definition?.rtp ?? 0.995) / BJ_WIN_FREQUENCY}
                balance={balance}
                recentProfit={recentProfit}
            />
        </GameShell>
    )
}

function Hand({ label, cards, hideHole = false, isDealer = false, emptyHint = null, emptySlots = 2, active = false, status = null, wager = null }) {
    const isEmpty = cards.length === 0
    return (
        <div className={`bj-hand ${isDealer ? 'bj-dealer-hand' : ''} ${active ? 'active' : ''} ${status ? `status-${String(status).toLowerCase()}` : ''}`} data-mobile-critical-surface>
            <span className="bj-hand-label">
                <span>{label}</span>
                {status && <em className={`bj-callout bj-callout-${String(status).toLowerCase().replace(/\s+/g, '-')}`}>{status}</em>}
                {wager ? <strong>{formatCredits(wager)}</strong> : null}
            </span>
            <div className="bj-hand-row">
                {isEmpty ? (
                    <>
                        {Array.from({ length: emptySlots }, (_, i) => (
                            <CardBack key={i} size="md" />
                        ))}
                        {emptyHint && <span className="bj-hand-hint">{emptyHint}</span>}
                    </>
                ) : cards.map((card, i) => {
                    const hidden = hideHole && i === 1
                    return (
                        <CardFace
                            key={i}
                            rank={card.rank}
                            suit={card.suit}
                            hidden={hidden}
                            dealing
                            className={`bj-card-flight ${isDealer && i === 1 ? 'bj-dealer-hole' : ''}`}
                            size="md"
                        />
                    )
                })}
            </div>
        </div>
    )
}
