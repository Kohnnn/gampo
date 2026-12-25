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
    isNaturalBlackjack,
    isSafeBlackjackWager,
    makeBlackjackHand,
    nextPlayableHandIndex,
    settleBlackjackHands,
    splitBlackjackHand,
} from './blackjackRules'
import './blackjack.css'
import { useGameBgm } from '../../../audio/useBgm'
import { recordBlackjackAuthorityFinal } from '../../../authority/blackjackLedger'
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
    const [phase, setPhase] = useState(() => initialSavedRound?.phase || 'idle') // idle | playing | resolving
    const [activeBet, setActiveBet] = useState(() => initialSavedRound?.activeBet || 0)
    const [originalBet, setOriginalBet] = useState(() => initialSavedRound?.originalBet || 0)
    const [insurance, setInsurance] = useState(() => initialSavedRound?.insurance || 0)
    const [insuranceOffered, setInsuranceOffered] = useState(() => Boolean(initialSavedRound?.insuranceOffered))
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [studyRunning, setStudyRunning] = useState(false)
    const [studyResults, setStudyResults] = useState(null)
    const [lastBet, setLastBet] = useState(() => initialSavedRound?.originalBet || null)
    const [toast, setToast] = useState(null)
    const [outcomeSummary, setOutcomeSummary] = useState(null)
    const [blockedIncident, setBlockedIncident] = useState(null)
    const [chipSlide, setChipSlide] = useState(null)
    const chipSlideTimer = useRef(null)
    const stageRef = useRef(null)
    const phaseRef = useRef(initialSavedRound?.phase || 'idle')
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
    const countRef = useRef(createBlackjackCount(4 * 52))
    const { schedule } = useCancellableTimeouts()

    const resetTableToIdle = useCallback(() => {
        roundIdRef.current = null
        persistedRoundRef.current = false
        preRoundBalanceRef.current = null
        phaseRef.current = 'idle'
        insuranceOfferedRef.current = false
        setPhase('idle')
        setHands([])
        setDealer([])
        setActiveHandIndex(0)
        setActiveBet(0)
        setOriginalBet(0)
        setInsurance(0)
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

    const drawTop = (sourceShoe) => {
        const active = sourceShoe.length > 0 ? sourceShoe : resetShoe(decks)
        return [active[0], active.slice(1)]
    }
    const resetShoe = (deckCount) => {
        countRef.current = createBlackjackCount(deckCount * 52)
        const beforeNonce = readRawFairNonce()
        const freshShoe = buildShoe(deckCount)
        shoeStartNonceRef.current = beforeNonce ?? 0
        return freshShoe
    }
    const ensureShoe = (source) => (source.length < Math.max(decks * 13, 19)) ? resetShoe(decks) : source

    const finishRound = useCallback((finalHands, finalDealer) => {
        const currentRoundId = roundIdRef.current
        const isPersisted = persistedRoundRef.current
        if (currentRoundId && (settledRoundIdsRef.current.has(currentRoundId) || (isPersisted && !isRoundStillActiveInStorage(currentRoundId)))) {
            settledRoundIdsRef.current.add(currentRoundId)
            resetTableToIdle()
            return
        }
        countRef.current = observeCards(countRef.current, finalDealer)
        const settlement = settleBlackjackHands(finalHands, finalDealer, insurance)
        if (settlement.arithmeticOverflow) {
            phaseRef.current = 'resolving'
            setPhase('resolving')
            setBlockedIncident({
                code: 'ARITHMETIC_RANGE',
                roundId: currentRoundId,
                acceptedStake: (Number.isFinite(settlement.wagered) ? settlement.wagered : activeBet) + (Number.isFinite(insurance) ? insurance : 0),
                phase: 'resolving',
                age: 'unknown',
            })
            showToast('error', 'Blackjack settlement blocked', 'Arithmetic range exceeded; accepted obligation preserved.')
            return
        }
        const bestMultiplier = settlement.hands.reduce((best, hand) => Math.max(best, hand.result?.multiplier || 0), 0)
        const labels = settlement.hands.map((hand, index) => `H${index + 1} ${hand.result?.label || 'Loss'}`).join(' · ')
        const settleTxId = currentRoundId ? `${currentRoundId}:settle` : null
        let settledCommitted = true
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
            } else {
                if (currentRoundId && isPersisted) markRoundSettledInStorage(currentRoundId)
                clearSavedBlackjackRound()
                addWinnings(settlement.totalReturn, 'Blackjack return')
            }
        } else if (currentRoundId && isPersisted && !isRoundStillActiveInStorage(currentRoundId)) {
            settledCommitted = false
        } else {
            if (currentRoundId && isPersisted) markRoundSettledInStorage(currentRoundId)
            clearSavedBlackjackRound()
        }
        if (!settledCommitted) {
            if (currentRoundId) settledRoundIdsRef.current.add(currentRoundId)
            resetTableToIdle()
            return
        }
        if (currentRoundId) settledRoundIdsRef.current.add(currentRoundId)
        roundIdRef.current = null
        persistedRoundRef.current = false
        const capturedPreRoundBalance = preRoundBalanceRef.current
        preRoundBalanceRef.current = null
        if (currentRoundId) {
            const totalStake = settlement.wagered + insurance
            void recordBlackjackAuthorityFinal({
                roundId: currentRoundId,
                stake: totalStake,
                payout: settlement.totalReturn,
                balanceBeforeRound: capturedPreRoundBalance ?? Number((balance + totalStake).toFixed(2)),
                selected: {
                    hands: settlement.hands.map(hand => ({
                        cards: hand.cards,
                        wager: hand.wager,
                        result: hand.result,
                    })),
                    dealer: finalDealer,
                    insurance,
                },
            })
        }
        setHands(settlement.hands)
        setOutcomeSummary(settlement)
        session.record({
            id: currentRoundId || crypto.randomUUID(),
            label: labels || 'Blackjack',
            profit: settlement.profit,
            betAmount: settlement.wagered + insurance,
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
        setToast({
            kind: settlement.profit > 0 ? 'win' : settlement.profit === 0 ? 'push' : 'lose',
            multiplier: bestMultiplier > 0 ? bestMultiplier : null,
            amount: settlement.profit,
            message: labels || 'Blackjack settled',
        })
        machine.finish({ kind: settlement.profit > 0 ? 'win' : settlement.profit === 0 ? 'push' : 'lose', profit: settlement.profit, multiplier: bestMultiplier, dealerScore: settlement.dealerScore })
        showToast(settlement.profit >= 0 ? 'win' : settlement.profit === 0 ? 'bet' : 'loss', 'Blackjack settled', `${settlement.profit >= 0 ? '+' : ''}${formatCredits(settlement.profit)}`)
        phaseRef.current = 'idle'
        insuranceOfferedRef.current = false
        setPhase('idle')
        setActiveBet(0)
        setOriginalBet(0)
        setInsurance(0)
        setInsuranceOffered(false)
        setBlockedIncident(null)
    }, [addWinnings, addWinningsTransactional, balance, insurance, machine, playSound, resetTableToIdle, session, showToast, sfx])

    const finishDealerAndSettle = useCallback((finalHands, sourceShoe = shoe) => {
        if (roundIdRef.current && persistedRoundRef.current && !isRoundStillActiveInStorage(roundIdRef.current)) {
            roundIdRef.current = null
            persistedRoundRef.current = false
            phaseRef.current = 'idle'
            insuranceOfferedRef.current = false
            setPhase('idle')
            setHands([])
            setDealer([])
            setActiveHandIndex(0)
            setActiveBet(0)
            setOriginalBet(0)
            setInsurance(0)
            setInsuranceOffered(false)
            setBlockedIncident(null)
            return
        }
        phaseRef.current = 'resolving'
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
                    const acceptedStake = finalHands.reduce((sum, hand) => sum + (hand.wager || 0), 0) + insurance
                    phaseRef.current = 'resolving'
                    setPhase('resolving')
                    setDealer(nextDealer)
                    setShoe(nextShoe)
                    setBlockedIncident({
                        code: 'MANDATORY_DRAW_EXHAUSTED',
                        roundId: roundIdRef.current,
                        acceptedStake,
                        phase: 'resolving',
                        age: 'unknown',
                    })
                    showToast('error', 'Mandatory dealer draw blocked', 'Shoe exhausted before mandatory dealer draw; accepted obligation preserved.')
                    return
                }
                let card
                ;[card, nextShoe] = drawTop(nextShoe)
                countRef.current = dealCards(countRef.current, [card])
                nextDealer.push(card)
            }
        }
        setPhase('resolving')
        setDealer(nextDealer)
        setShoe(nextShoe)
        if (roundIdRef.current && isRoundStillActiveInStorage(roundIdRef.current)) {
            writeSavedBlackjackRound({
                roundId: roundIdRef.current,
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
                insurance,
                insuranceOffered: false,
            })
        }
        schedule(() => finishRound(finalHands, nextDealer), 220)
    }, [dealer, finishRound, hitsSoft17, schedule, shoe])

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
        if (initialSavedRound.phase === 'playing') {
            showToast('info', 'Blackjack hand restored', 'Resumed your interrupted round with practice credits preserved.')
        } else if (initialSavedRound.phase === 'resolving') {
            schedule(() => {
                const isPendingNatural = initialSavedRound.hands.length === 1 && isNaturalBlackjack(initialSavedRound.hands[0])
                if (isPendingNatural) {
                    finishRound(initialSavedRound.hands, initialSavedRound.dealer)
                    return
                }
                const stillPlayable = nextPlayableHandIndex(initialSavedRound.hands, initialSavedRound.activeHandIndex)
                if (stillPlayable >= 0) {
                    phaseRef.current = 'playing'
                    setActiveHandIndex(stillPlayable)
                    setPhase('playing')
                } else {
                    finishDealerAndSettle(initialSavedRound.hands, initialSavedRound.shoe)
                }
            }, 60)
        }
    }, [finishDealerAndSettle, finishRound, initialRecovery.status, initialSavedRound, schedule, showToast])

    const advanceFromHand = useCallback((nextHands, nextShoe = shoe, afterIndex = activeHandIndex) => {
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
            if (roundIdRef.current && isRoundStillActiveInStorage(roundIdRef.current)) {
                writeSavedBlackjackRound({
                    roundId: roundIdRef.current,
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
                    insurance,
                    insuranceOffered,
                })
            }
            return
        }
        finishDealerAndSettle(nextHands, nextShoe)
    }, [activeHandIndex, finishDealerAndSettle, shoe])

    const advanceAfterReveal = (nextHands, nextShoe) => {
        // No other action may change the round while this snapshot is pending.
        phaseRef.current = 'resolving'
        setPhase('resolving')
        schedule(() => advanceFromHand(nextHands, nextShoe), 300)
    }

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (phase !== 'idle' || phaseRef.current !== 'idle' || roundIdRef.current) { resolve({ profit: 0 }); return }
        if (!isSafeBlackjackWager(betAmount)) {
            showToast('error', 'Invalid wager', 'Wager exceeds safe practice-credit range.')
            resolve({ profit: 0 })
            return
        }
        let nextShoe = ensureShoe(shoe)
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
        if (!acceptRoundDebit(betAmount, 'Blackjack', `${roundId}:deal`, roundSnapshot, { isInitialDeal: true })) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve({ profit: 0 })
            return
        }
        roundIdRef.current = roundId
        phaseRef.current = nextPhase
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
        setInsurance(0)
        setInsuranceOffered(nextInsuranceOffered)
        if (isNatural) {
            setPhase('resolving')
            schedule(() => finishRound(initialHands, initialDealer), 320)
        } else {
            setPhase('playing')
        }
        resolve({ profit: 0 })
    })

    const hit = () => {
        if (phase !== 'playing' || phaseRef.current !== 'playing') return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!activeHand || activeHand.status !== 'active' || activeHand.isSplitAces) return
        if (shoe.length < 1) {
            showToast('error', 'Hit unavailable', 'No cards remaining in the active shoe.')
            return
        }
        playSound('flip')
        let nextShoe = shoe; let card
        ;[card, nextShoe] = drawTop(nextShoe)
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
                insurance,
                insuranceOffered,
            })
        }
        if (nextHand.status === 'busted') {
            advanceAfterReveal(nextHands, nextShoe)
            return
        }
        setHands(nextHands)
    }

    const stand = () => {
        if (phase !== 'playing' || phaseRef.current !== 'playing') return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!activeHand || activeHand.status !== 'active') return
        phaseRef.current = 'resolving'
        playSound('click')
        const nextHands = hands.map((hand, index) => index === activeHandIndex ? { ...hand, status: 'standing' } : hand)
        advanceFromHand(nextHands, shoe)
    }

    const doubleDown = () => {
        if (phase !== 'playing' || phaseRef.current !== 'playing') return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!canDoubleHand(activeHand)) return
        if (shoe.length < 1) {
            showToast('error', 'Double unavailable', 'No cards remaining in the active shoe.')
            return
        }
        if (!isSafeBlackjackWager(activeBet + activeHand.wager + insurance)) {
            showToast('error', 'Invalid wager', 'Double exceeds safe practice-credit range.')
            return
        }
        let nextShoe = shoe; let card
        ;[card, nextShoe] = drawTop(nextShoe)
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
            roundId: roundIdRef.current || `bj-${Date.now()}`,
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
            insurance,
            insuranceOffered,
        }
        if (!acceptRoundDebit(activeHand.wager, 'Blackjack double', `${snapshot.roundId}:double:${activeHand.id}`, snapshot)) {
            showToast('error', 'Not enough credits', 'Cannot double')
            return
        }
        phaseRef.current = 'resolving'
        playSound('deal')
        countRef.current = observeCards(dealCards(countRef.current, [card]), [card])
        setShoe(nextShoe)
        advanceAfterReveal(nextHands, nextShoe)
    }

    const surrender = () => {
        if (phase !== 'playing' || phaseRef.current !== 'playing') return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!canSurrenderHand(activeHand, activeHandIndex, hands)) return
        phaseRef.current = 'resolving'
        playSound('click')
        const nextHands = hands.map((hand, index) => index === activeHandIndex ? { ...hand, status: 'surrendered', surrendered: true } : hand)
        advanceFromHand(nextHands, shoe)
    }

    const split = () => {
        if (phase !== 'playing' || phaseRef.current !== 'playing') return
        if (!ensureActiveRoundOwned()) return
        const activeHand = hands[activeHandIndex]
        if (!canSplitHand(activeHand, hands)) return
        if (shoe.length < 2) {
            showToast('error', 'Split unavailable', 'Insufficient cards remaining in the active shoe.')
            return
        }
        if (!isSafeBlackjackWager(activeBet + activeHand.wager + insurance)) {
            showToast('error', 'Invalid wager', 'Split exceeds safe practice-credit range.')
            return
        }
        let nextShoe = shoe
        let firstCard; let secondCard
        ;[firstCard, nextShoe] = drawTop(nextShoe)
        ;[secondCard, nextShoe] = drawTop(nextShoe)
        const splitHands = splitBlackjackHand(activeHand, firstCard, secondCard)
        const nextHands = [
            ...hands.slice(0, activeHandIndex),
            ...splitHands,
            ...hands.slice(activeHandIndex + 1),
        ]
        const nextTotalBet = nextHands.reduce((sum, hand) => sum + (hand.wager || 0), 0)
        const snapshot = {
            roundId: roundIdRef.current || `bj-${Date.now()}`,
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
            insurance,
            insuranceOffered,
        }
        if (!acceptRoundDebit(activeHand.wager, 'Blackjack split', `${snapshot.roundId}:split:${activeHand.id}`, snapshot)) {
            showToast('error', 'Not enough credits', 'Cannot split')
            return
        }
        phaseRef.current = 'resolving'
        playSound('deal')
        countRef.current = observeCards(dealCards(countRef.current, [firstCard, secondCard]), [firstCard, secondCard])
        setShoe(nextShoe)
        advanceFromHand(nextHands, nextShoe, activeHandIndex - 1)
    }

    const takeInsurance = () => {
        if (!insuranceOffered || !insuranceOfferedRef.current || phase !== 'playing' || phaseRef.current !== 'playing') return
        if (!ensureActiveRoundOwned()) return
        const cost = originalBet / 2
        if (!isSafeBlackjackWager(cost) || !isSafeBlackjackWager(activeBet + cost)) {
            showToast('error', 'Invalid wager', 'Insurance exceeds safe practice-credit range.')
            return
        }
        const snapshot = {
            roundId: roundIdRef.current || `bj-${Date.now()}`,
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
        if (!acceptRoundDebit(cost, 'Blackjack insurance', `${snapshot.roundId}:insurance`, snapshot)) {
            showToast('error', 'Not enough credits', 'Cannot insure')
            return
        }
        insuranceOfferedRef.current = false
        playSound('click')
        setInsurance(cost)
        setInsuranceOffered(false)
        showToast('bet', 'Insurance taken', `Side bet ${formatCredits(cost)}`)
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

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#8aceff"
            backdrop="/assets/games/backdrops/backdrop-felt-green.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={false}
                    actionLabel="Deal Hand"
                    onPlay={performPlay}
                    disableAuto
                    lastBet={lastBet}
                    playPhase={inRound ? 'in-round' : null}
                    playLabel={inRound ? 'Stand' : 'Deal Hand'}
                    onPlayPhaseAction={stand}
                    playButtonProps={phase === 'resolving' ? { disabled: true } : undefined}
                >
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
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    {chipSlide ? (
                        <span key={chipSlide.key} className="bj-chip-slide" aria-hidden="true">
                            {formatCredits(chipSlide.amount)}
                        </span>
                    ) : null}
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
                        <div>
                            <span>Active bet</span>
                            <strong>{activeBet ? `${formatCredits(activeHand.wager || activeBet)} / ${formatCredits(activeBet)}` : '—'}</strong>
                        </div>
                    </div>
                    <Hand
                        label={`Dealer ${dealer.length && !inRound ? scoreBlackjackHand(dealer) : inRound && dealer[0] ? `(${dealerUpValue(dealer[0])})` : '--'}`}
                        cards={dealer}
                        hideHole={inRound}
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
                            <button disabled={phase !== 'playing'} onClick={() => { insuranceOfferedRef.current = false; setInsuranceOffered(false) }}>Decline</button>
                        </div>
                    )}
                    {blockedIncident && (
                        <div className="bj-blocked-alert" role="alert" aria-live="assertive">
                            <strong>Blocked obligation ({blockedIncident.code})</strong>
                            <span>
                                {' '}Round {blockedIncident.roundId || 'unknown'} · Accepted stake {formatCredits(blockedIncident.acceptedStake)} · Phase {blockedIncident.phase} · Age: {blockedIncident.age}
                            </span>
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

function Hand({ label, cards, hideHole = false, emptyHint = null, emptySlots = 2, active = false, status = null, wager = null }) {
    const isEmpty = cards.length === 0
    return (
        <div className={`bj-hand ${active ? 'active' : ''} ${status ? `status-${String(status).toLowerCase()}` : ''}`} data-mobile-critical-surface>
            <span className="bj-hand-label">
                <span>{label}</span>
                {status && <em>{status}</em>}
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
                            size="md"
                        />
                    )
                })}
            </div>
        </div>
    )
}
