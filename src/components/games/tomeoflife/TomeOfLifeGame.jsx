// Stake-style Tome of Life (Wave 4 Batch 4B).
//
// 3-page progressive reveal. Symbols Sun / Moon / Star / Skull. Sun and
// Moon advance the round and add to the running multiplier; Star
// doubles the next page; Skull busts. Player can cash out after page 1
// or page 2 to lock partial winnings; reaching page 3 auto-resolves.
//
// Distinct from any other game in the catalog: per-page reveal with a
// wild that affects only the *next* draw.

import { useCallback, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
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
    ActionLockOverlay,
    CoreStageFrame,
    ROUND_EVENTS,
    useRoundMachine,
    StageActionButton,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import EducationPanel from '../../EducationPanel'
import './tomeoflife.css'
import { rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'
import { TomeCabinetArt, TomeSymbolArt } from './TomeArt'

const REVEAL_DELAY_MS = 380
const PAGE_COUNT = 3

// Symbol values are calibrated so OPTIMAL play (cash out whenever the current
// accumulated multiple beats the expected value of reading on) returns 0.96
// RTP. Weights: Sun 38%, Moon 26%, Star 14%, Skull 22%. Sun and Moon add their
// face value; Skull busts the round; Star doubles the next page only.
// (Previously Sun 1.4 / Moon 2.2 made optimal play ~226% RTP — every reachable
// state was +EV. Values were solved via a cash-out DP against the 0.96 target.)
export const SYMBOLS = [
    { id: 'sun', icon: 'sun', name: 'Sun', value: 0.6, weight: 38, effect: 'add' },
    { id: 'moon', icon: 'moon', name: 'Moon', value: 0.93, weight: 26, effect: 'add' },
    { id: 'star', icon: 'star', name: 'Star', value: 0, weight: 14, effect: 'double' },
    { id: 'skull', icon: 'skull', name: 'Skull', value: 0, weight: 22, effect: 'bust' },
]

export function symbolEffect(symbol) {
    return symbol.effect === 'bust' ? 'Bust' : symbol.effect === 'double'
        ? '×2 next Sun/Moon · no stacking' : `+${symbol.value.toFixed(2)}×`
}

function pickSymbol() {
    const total = SYMBOLS.reduce((s, x) => s + x.weight, 0)
    const r = nextRoll('tomeoflife').roll * total
    let acc = 0
    for (const x of SYMBOLS) {
        acc += x.weight
        if (r < acc) return x
    }
    return SYMBOLS[SYMBOLS.length - 1]
}

export default function TomeOfLifeGame() {
    useGameBgm('tomeoflife', 'idle')
    const definition = findGameDefinition('tomeoflife') || { name: 'Tome of Life', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('tomeoflife')
    const session = useGameSession('tomeoflife')
    const preloader = useOriginalsPreloader('tomeoflife')

    const [phase, setPhase] = useState('idle') // idle | playing | busted | cashed
    const [pageIndex, setPageIndex] = useState(0)
    const [pages, setPages] = useState([null, null, null])
    const [running, setRunning] = useState(false) // mid-reveal
    const [stake, setStake] = useState(0)
    const [selectedStake, setSelectedStake] = useState(5)
    const [settledResult, setSettledResult] = useState(null)
    const [accumMult, setAccumMult] = useState(0) // sum of completed page contributions
    const [pendingDouble, setPendingDouble] = useState(false) // Star wild armed
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const { schedule, cancelAll } = useCancellableTimeouts()
    const settledRef = useRef(false)
    const prefersReducedMotion = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

    const machine = useRoundMachine({})

    const inRound = phase === 'playing'

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (inRound || running) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Tome of Life')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        cancelAll?.()
        settledRef.current = false
        setLastBet(betAmount)
        setStake(betAmount)
        setSettledResult(null)
        setPageIndex(0)
        setPages([null, null, null])
        setAccumMult(0)
        setPendingDouble(false)
        setToast(null)
        playSound('click')
        sfx.play('click')
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { betAmount }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount }, at: 0 },
        ], { autoFinish: false })
        setPhase('playing')
        setRunning(true)
        // Auto-reveal page 0 immediately so the player has feedback.
        schedule(() => revealPage(0, betAmount, 0, false), REVEAL_DELAY_MS)
        resolve({ profit: 0 })
    })

    const revealPage = (idx, currentStake, currentAccum, currentPendingDouble) => {
        const pick = pickSymbol()
        const contribution = pick.effect === 'add' ? pick.value * (currentPendingDouble ? 2 : 1) : 0
        setPages(prev => {
            const out = [...prev]
            out[idx] = { ...pick, contribution }
            return out
        })
        setRunning(false)
        sfx.play('reveal')

        if (pick.effect === 'bust') {
            if (settledRef.current) return
            settledRef.current = true
            cancelAll?.()
            // Bust the round.
            sfx.play('lose')
            playSound('explode')
            setSettledResult({ multiplier: 0, returnAmount: 0, profit: -currentStake, state: 'bust' })
            setPendingDouble(false)
            setToast({ kind: 'lose', amount: -currentStake, message: `Skull on page ${idx + 1}` })
            session.record({
                id: crypto.randomUUID(),
                label: `Skull page ${idx + 1}`,
                profit: -currentStake, betAmount: currentStake, multiplier: 0,
                meta: { pageIndex: idx + 1 },
            })
            machine.finish({ kind: 'bust', profit: -currentStake, multiplier: 0, pageIndex: idx + 1 })
            showToast('loss', 'Tome bust', `-${formatCredits(currentStake)}`)
            setPhase('busted')
            schedule(() => setPhase('idle'), 1200)
            return
        }

        if (pick.effect === 'double') {
            // Star consumes this page and arms one double; consecutive Stars do not stack.
            setPendingDouble(idx < PAGE_COUNT - 1)
            advanceOrFinish(idx, currentAccum, true, currentStake)
            return
        }

        // Sun or Moon: add to accum, applying pending double from prior Star.
        // contribution is also retained on the revealed page for truthful display.
        const nextAccum = currentAccum + contribution
        setAccumMult(nextAccum)
        setPendingDouble(false)
        advanceOrFinish(idx, nextAccum, false, currentStake)
    }

    const advanceOrFinish = (idx, currentAccum, justSetPendingDouble, currentStake) => {
        if (idx >= PAGE_COUNT - 1) {
            // Last page reached: update Pages readout to 3 / 3 and auto cashout.
            setPageIndex(PAGE_COUNT)
            finishRound(currentAccum, idx + 1, currentStake)
            return
        }
        // Mid-round; player can choose to read next or cash out.
        setPageIndex(idx + 1)
    }

    const readNextPage = () => {
        if (!inRound || running) return
        if (pageIndex >= PAGE_COUNT) return
        // If the current page is null we must reveal it first.
        const idx = pageIndex
        if (pages[idx] !== null) return
        setRunning(true)
        sfx.play('click')
        schedule(() => revealPage(idx, stake, accumMult, pendingDouble), REVEAL_DELAY_MS)
    }

    const cashOut = useCallback(() => {
        if (!inRound || running) return
        if (accumMult <= 0) return
        finishRound(accumMult, pageIndex, stake)
    }, [inRound, running, accumMult, pageIndex, stake])

    const finishRound = (mult, page, currentStake) => {
        if (settledRef.current) return
        settledRef.current = true
        cancelAll?.()
        // Round the paid return once; present the gross multiplier actually credited.
        const totalReturn = round2(currentStake * mult)
        const profit = round2(totalReturn - currentStake)
        const settledMultiplier = currentStake > 0 ? totalReturn / currentStake : 0
        const breakEven = profit === 0
        setSettledResult({ multiplier: settledMultiplier, returnAmount: totalReturn, profit, state: profit > 0 ? 'win' : totalReturn > 0 ? 'idle' : 'bust' })
        setPendingDouble(false)
        addWinnings(totalReturn, 'Tome of Life return')
        setToast({
            kind: breakEven ? 'push' : totalReturn > 0 ? 'cashout' : 'lose',
            multiplier: settledMultiplier,
            amount: profit,
            message: breakEven ? 'Break-even' : totalReturn > 0 ? 'Cashed out' : 'No payout',
        })
        if (mult >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: mult })
        } else if (profit > 0) {
            playSound('win')
        } else {
            playSound(breakEven ? 'click' : 'loss')
        }
        if (profit > 0 && page >= 2 && !prefersReducedMotion && typeof window !== 'undefined') {
            confetti({
                particleCount: page >= PAGE_COUNT ? 128 : 88,
                spread: page >= PAGE_COUNT ? 84 : 70,
                startVelocity: 34,
                origin: { y: 0.6 },
                colors: ['#f3c96c', '#9ff4bf', '#d9b6ff'],
            })
        }
        if (!breakEven) sfx.play(profit > 0 ? 'win' : 'lose')
        session.record({
            id: crypto.randomUUID(),
            label: `${settledMultiplier.toFixed(2)}× page ${page}`,
            profit, betAmount: currentStake, multiplier: settledMultiplier,
            meta: { pageReached: page },
        })
        machine.finish({ kind: profit > 0 ? 'cashed' : 'lose', profit, multiplier: settledMultiplier, pageReached: page })
        showToast(
            breakEven ? 'bet' : profit > 0 ? 'win' : 'loss',
            breakEven ? 'Tome break-even' : `Tome ${settledMultiplier.toFixed(2)}×`,
            `${profit > 0 ? '+' : ''}${formatCredits(profit)}`,
        )
        setPhase('cashed')
        schedule(() => setPhase('idle'), 1200)
    }

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ffd166"
            backdrop="/assets/games/backdrops/backdrop-parchment.webp"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel="Place Bet"
                    onPlay={performPlay}
                    disableAuto
                    lastBet={lastBet}
                    onStakeChange={setSelectedStake}
                    playPhase={inRound && !running && accumMult > 0 ? 'in-round' : null}
                    playLabel={inRound && !running && accumMult > 0 ? `Cashout ${accumMult.toFixed(2)}×` : 'Place Bet'}
                    onPlayPhaseAction={cashOut}
                >
                    <div className="bp-bal-line">
                        <span>Pages</span>
                        <strong>{pageIndex} / {PAGE_COUNT}</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Pending double</span>
                        <strong>{pendingDouble ? 'YES' : 'no'}</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Top reach</span>
                        <strong>{(Math.max(...SYMBOLS.map(symbol => symbol.value)) * PAGE_COUNT).toFixed(2)}×</strong>
                    </div>
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay stats={session.stats} definition={definition} />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame minHeight={620} maxWidth={760} loading={!preloader.ready} className="tome-stage-frame">
                <div className="tome-stage tome-game">
                    {bigWin.trigger > 0 && <span key={bigWin.trigger} className="tome-win-flash" aria-hidden="true" />}
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="tome-manuscript-header">
                        <TomeCabinetArt />
                        <div className="tome-manuscript-title">
                            <span>ILLUMINATED ARCHIVE · VOL. III</span>
                            <strong>TOME OF LIFE</strong>
                            <small>Read the runes. Choose your fate.</small>
                        </div>
                    </div>
                    <div className={`tome-pages-stage ${pendingDouble ? 'wild-armed' : ''} ${pages.some(Boolean) ? 'has-reveals' : ''}`} data-mobile-critical-surface>
                        <svg className="tome-payline-overlay" viewBox="0 0 430 200" aria-hidden="true" focusable="false">
                            <path className="tome-payline-shadow" d="M62 102 C132 50 212 154 284 94 S360 72 396 102" />
                            <path className="tome-payline-trace" d="M62 102 C132 50 212 154 284 94 S360 72 396 102" />
                            <circle className="tome-payline-node" cx="62" cy="102" r="4" />
                            <circle className="tome-payline-node" cx="214" cy="112" r="4" />
                            <circle className="tome-payline-node" cx="366" cy="94" r="4" />
                        </svg>
                        <div className="tome-pages">
                            {pages.map((p, idx) => {
                            const isActive = inRound && idx === pageIndex && p === null
                            const isRevealed = p !== null
                            let effectText
                            if (p?.effect === 'add') effectText = `+${p.contribution.toFixed(2)}×`
                            else if (p?.effect === 'bust') effectText = 'Bust'
                            else if (p?.effect === 'double') {
                                const nextPage = pages[idx + 1]
                                if (nextPage) effectText = nextPage.effect === 'add' ? `Doubled ${nextPage.name}` : 'No bonus applied'
                                else effectText = inRound && idx < PAGE_COUNT - 1 ? '×2 next Sun/Moon' : 'No next page'
                            }
                            const cls = [
                                isActive ? 'active' : '',
                                isRevealed ? 'revealed' : '',
                                p?.id === 'skull' ? 'skull' : '',
                                p?.id === 'star' ? 'star' : '',
                                p?.id === 'star' ? 'wild' : '',
                            ].join(' ')
                            return (
                                <motion.div
                                    key={`${idx}-${p?.id || 'hidden'}`}
                                    className={`tome-page motion-spring ${cls}`}
                                    initial={prefersReducedMotion ? false : { opacity: 0.35, rotateY: -88, y: 12, scale: 0.94 }}
                                    animate={prefersReducedMotion ? { opacity: 1, rotateY: 0, y: isActive ? -6 : 0, scale: isActive ? 1.025 : 1 } : { opacity: 1, rotateY: 0, y: isActive ? -6 : 0, scale: isActive ? 1.025 : 1 }}
                                    transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 25, mass: 0.72 }}
                                >
                                    {p ? (
                                        <>
                                            <div className="tome-symbol-wrap">
                                                <TomeSymbolArt symbol={p.id} index={idx} />
                                                {p.id === 'star' && <span className="tome-wild-burst" aria-hidden="true" />}
                                            </div>
                                            <span className="tome-name">{p.name}</span>
                                            <span className="tome-mult">{effectText}</span>
                                        </>
                                    ) : (
                                        <>
                                            <div className="tome-symbol-wrap">
                                                <span className="tome-symbol">{idx === pageIndex && inRound ? '?' : '·'}</span>
                                                <TomeSymbolArt symbol="mystery" index={idx} />
                                            </div>
                                            <span className="tome-name">Page {idx + 1}</span>
                                        </>
                                    )}
                                </motion.div>
                            )
                            })}
                        </div>
                        <div className="tome-wild-atmosphere" aria-hidden="true">
                            <span>WILD BOOK</span>
                            <strong>×2 ARMED</strong>
                        </div>
                    </div>
                    <div className="tome-actions">
                        <StageActionButton disabled={!inRound || running || pageIndex >= PAGE_COUNT} onClick={readNextPage}>
                            {settledResult ? 'Reading complete' : `Read page ${pageIndex + 1}`}
                        </StageActionButton>
                    </div>
                    <div className="tome-paytable">
                        {SYMBOLS.map(symbol => <span key={symbol.id}><TomeSymbolArt symbol={symbol.id} index={`paytable-${symbol.id}`} />{`${symbol.name} ${symbolEffect(symbol)}`}</span>)}
                    </div>
                    {inRound || settledResult ? <MultiplierBadge label={inRound ? 'Accum' : 'Result'} value={inRound ? accumMult : settledResult.multiplier} state={inRound ? 'active' : settledResult.state} size="md" /> : <p className="bp-hint">Place a bet to reveal the first page.</p>}
                    {!inRound && settledResult && <dl className="tome-result" aria-label="Settled gross return and net result">
                        <div><dt>Gross multiplier</dt><dd>{settledResult.multiplier.toFixed(2)}×</dd></div>
                        <div><dt>Gross return</dt><dd>{formatCredits(settledResult.returnAmount)}</dd></div>
                        <div><dt>{settledResult.profit < 0 ? 'Net loss' : settledResult.profit > 0 ? 'Net profit' : 'Break-even'}</dt><dd>{formatCredits(settledResult.profit)}</dd></div>
                    </dl>}
                    <ActionLockOverlay active={running} label="Reading..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('tomeoflife')} />
            <EducationPanel definition={definition} betAmount={inRound ? stake : selectedStake} rtpNote={`Nominal RTP assumes optimal cashout decisions. ${SYMBOLS.map(symbol => `${symbol.name}: ${symbolEffect(symbol)}`).join('; ')}. Star consumes a page and cannot help after the final page.`} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
