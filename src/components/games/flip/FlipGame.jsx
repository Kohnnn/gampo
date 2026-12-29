// Stake-style Flip game (Wave 3, separate from /coinflip).
//
// Single coin, side pick (Heads / Tails), full deterministic round
// driven by the round event machine.

import { useCallback, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { nextRoll } from '../../../utils/fairRng'
import { getBigWinThreshold,
    BetPanel,
    BigWinOverlay,
    GameShell,
    HistoryDrawer,
    RecentResultsStrip,
    StatsOverlay,
    useGameSession,
    SegmentedModeTabs,
    MultiplierBadge,
    ResultToast,
    ActionLockOverlay,
    CoreStageFrame,
    ROUND_EVENTS,
    buildEvents,
    useRoundMachine,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import EducationPanel from '../../EducationPanel'
import './flip.css'
import { rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'

const FLIP_DURATION_MS = 760
const PAYOUT = 1.96 // ~2% house edge per Stake-style fair-coin product

export default function FlipGame() {
    useGameBgm('flip', 'idle')
    const definition = findGameDefinition('flip') || { name: 'Flip', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('flip')
    const session = useGameSession('flip')
    const preloader = useOriginalsPreloader('flip')

    const [side, setSide] = useState('heads')
    const [showSide, setShowSide] = useState('heads')
    const [running, setRunning] = useState(false)
    const [, setLastResult] = useState(null) // 'heads' | 'tails' | null
    const [lastWon, setLastWon] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [spinning, setSpinning] = useState(false)
    const { schedule } = useCancellableTimeouts()

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.INPUT_LOCK:
                setRunning(true)
                setSpinning(true)
                break
            case ROUND_EVENTS.RNG_REVEAL:
                if (ev.payload?.side) setShowSide(ev.payload.side)
                sfx.play('reveal')
                break
            case ROUND_EVENTS.ROUND_RESULT: {
                const { won, profit, multiplier, side: revealed } = ev.payload || {}
                setLastResult(revealed)
                setLastWon(!!won)
                setSpinning(false)
                setToast({
                    kind: won ? 'win' : 'lose',
                    multiplier: won ? multiplier : null,
                    amount: profit,
                    message: won ? 'Heads up!' : 'Wrong side',
                })
                if (won) sfx.play('win'); else sfx.play('lose')
                break
            }
            case ROUND_EVENTS.INPUT_UNLOCK:
                setRunning(false)
                break
            default:
                break
        }
    }, [sfx])

    const machine = useRoundMachine({ onEvent: handleEvent })

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (running) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Flip')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        setLastBet(betAmount)
        setToast(null)
        setLastWon(null)
        playSound('click')
        sfx.play('click')

        const { roll } = nextRoll('flip')
        const revealed = roll < 0.5 ? 'heads' : 'tails'
        const won = revealed === side
        const returnAmount = won ? round2(betAmount * PAYOUT) : 0
        const profit = round2(returnAmount - betAmount)

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { side }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, side }, 0)
            api.push(ROUND_EVENTS.RNG_REVEAL, { side: revealed }, FLIP_DURATION_MS - 80)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won,
                profit,
                multiplier: PAYOUT,
                side: revealed,
                pick: side,
            }, FLIP_DURATION_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, FLIP_DURATION_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, FLIP_DURATION_MS + 240)
        })
        machine.start(events, { autoFinish: false })

        if (returnAmount > 0) addWinnings(returnAmount, 'Flip return')
        if (won && PAYOUT >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: PAYOUT })
        } else {
            playSound(won ? 'win' : 'loss')
        }
        session.record({
            id: crypto.randomUUID(),
            label: `${revealed === 'heads' ? 'H' : 'T'} ${won ? 'win' : 'miss'}`,
            profit, betAmount, multiplier: won ? PAYOUT : 0,
            meta: { side, revealed },
        })
        showToast(won ? 'win' : 'loss', won ? 'Flip win' : 'Flip miss', `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)

        schedule(() => resolve({ profit }), FLIP_DURATION_MS + 260)
    })

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)
    const winStreak = (() => {
        let count = 0
        for (const item of session.history) {
            if ((item.profit || 0) <= 0) break
            count += 1
        }
        return count
    })()

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ffd166"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel="Flip"
                    onPlay={performPlay}
                    lastBet={lastBet}
                >
                    <div className="bp-section">
                        <label className="bp-label">Side</label>
                        <SegmentedModeTabs
                            options={[
                                { value: 'heads', label: 'Heads' },
                                { value: 'tails', label: 'Tails' },
                            ]}
                            value={side}
                            onChange={s => !running && setSide(s)}
                            size="md"
                        />
                    </div>
                    <div className="bp-bal-line">
                        <span>Win chance</span>
                        <strong>50.00%</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Multiplier</span>
                        <strong>{PAYOUT.toFixed(2)}×</strong>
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
            <CoreStageFrame minHeight={520} maxWidth={840} loading={!preloader.ready} className="flip-stage-frame">
                <div className="flip-stage" data-mobile-critical-surface>
                    <div className="flip-stage-head">
                        <div>
                            <span className="flip-kicker">FAIR COIN · 50 / 50</span>
                            <strong>{running ? 'Reveal in progress' : lastWon === true ? 'Payout confirmed' : lastWon === false ? 'Round missed' : 'Choose your side'}</strong>
                        </div>
                        <span className={`flip-status-badge ${running ? 'running' : lastWon === true ? 'win' : lastWon === false ? 'loss' : 'idle'}`}>{running ? 'LIVE' : 'READY'}</span>
                    </div>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="flip-coin-wrap">
                        <svg className="flip-crest-art" viewBox="0 0 180 180" aria-hidden="true"><defs><radialGradient id="flip-crest"><stop stopColor="#fff4a6"/><stop offset=".45" stopColor="#e4ac31"/><stop offset="1" stopColor="#623d0a"/></radialGradient></defs><circle cx="90" cy="90" r="78" fill="none" stroke="url(#flip-crest)" strokeWidth="4"/><path d="M90 30 108 64l38 5-28 27 7 39-35-18-35 18 7-39-28-27 38-5Z" fill="none" stroke="#ffe9a1" strokeOpacity=".72" strokeWidth="3"/></svg>
                        <div className={`flip-coin ${showSide} ${spinning ? 'spin' : ''}`} aria-label={`Coin showing ${showSide}`}>
                            <span>{showSide === 'heads' ? 'H' : 'T'}</span>
                        </div>
                    </div>
                    <div className="flip-side-row">
                        <button className={`flip-side-chip ${side === 'heads' ? 'active' : ''}`} disabled={running} onClick={() => setSide('heads')}>Heads</button>
                        <button className={`flip-side-chip ${side === 'tails' ? 'active' : ''}`} disabled={running} onClick={() => setSide('tails')}>Tails</button>
                    </div>
                    <div className="flip-meta">
                        <MultiplierBadge label="Multiplier" value={PAYOUT} state={running ? 'active' : lastWon === true ? 'win' : lastWon === false ? 'bust' : 'idle'} size="sm" />
                        <svg className="flip-streak-meter" viewBox="0 0 128 42" role="img" aria-label={`Win streak ${winStreak}`}>
                            <path className="flip-streak-flame" d="M14 34C7 25 14 16 24 13c-2 6 1 8 4 10 0-10 8-17 15-21-1 8 6 11 8 18 3-3 5-7 4-12 12 10 13 21 4 26-8 6-28 7-41 0Z" />
                            <text x="71" y="25">STREAK {winStreak}</text>
                        </svg>
                    </div>
                    <ActionLockOverlay active={running} label="Flipping..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('flip')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={0.5} payoutMultiplier={PAYOUT} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
