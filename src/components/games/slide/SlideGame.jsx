// Stake-style Slide (Wave 3, plausible mechanic).
//
// Player picks a target window width on a 0-100 track. The marker
// slides to a uniform-random landing point. Hitting inside the target
// pays a multiplier inversely proportional to the window width.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { clamp, formatCredits, round2 } from '../../../utils/simulationMath'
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
import './slide.css'
import { rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'

const TRAVEL_MS = 720
const HOUSE_EDGE = 0.04
const SLIDE_LADDER = [1.05, 1.25, 1.55, 1.95, 2.55, 3.4, 4.6, 6.2]

function multiplierRarity(value) {
    if (value >= 6) return 'mythic'
    if (value >= 4) return 'legendary'
    if (value >= 2.5) return 'epic'
    if (value >= 1.6) return 'rare'
    return 'common'
}

export default function SlideGame() {
    useGameBgm('slide', 'idle')
    const definition = findGameDefinition('slide') || { name: 'Slide', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('slide')
    const session = useGameSession('slide')
    const preloader = useOriginalsPreloader('slide')

    const [targetWidth, setTargetWidth] = useState(30) // 5..80
    const [targetCenter, setTargetCenter] = useState(50) // 0..100
    const [marker, setMarker] = useState(50)
    const [running, setRunning] = useState(false)
    const [lastWon, setLastWon] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const markerPositionRef = useRef(marker)
    const markerFrameRef = useRef(null)
    const markerTickRef = useRef(-1)
    const { schedule } = useCancellableTimeouts()

    useEffect(() => {
        markerPositionRef.current = marker
    }, [marker])

    const animateMarkerTo = useCallback((destination, duration = TRAVEL_MS) => {
        if (markerFrameRef.current !== null && typeof window !== 'undefined' && window.cancelAnimationFrame) {
            window.cancelAnimationFrame(markerFrameRef.current)
        }
        const target = clamp(Number(destination) || 0, 0, 100)
        const from = clamp(markerPositionRef.current, 0, 100)
        const startedAt = { value: null }
        markerTickRef.current = Math.floor(from / 10)

        const step = (timestamp) => {
            if (startedAt.value === null) startedAt.value = timestamp
            const progress = Math.min(1, Math.max(0, (timestamp - startedAt.value) / duration))
            // Exponential deceleration gives the needle a physical rail stop.
            const decay = 1 - Math.exp(-6 * progress)
            const normalized = decay / (1 - Math.exp(-6))
            const next = from + (target - from) * normalized
            markerPositionRef.current = next
            setMarker(next)

            const tile = Math.floor(next / 10)
            if (tile !== markerTickRef.current) {
                markerTickRef.current = tile
                playSound('tick')
                sfx.play('tick', { volume: 0.16 })
            }
            if (progress < 1 && typeof window !== 'undefined' && window.requestAnimationFrame) {
                markerFrameRef.current = window.requestAnimationFrame(step)
            } else {
                markerPositionRef.current = target
                setMarker(target)
                markerFrameRef.current = null
            }
        }

        if (typeof window !== 'undefined' && window.requestAnimationFrame) {
            markerFrameRef.current = window.requestAnimationFrame(step)
        } else {
            markerPositionRef.current = target
            setMarker(target)
        }
    }, [playSound, sfx])

    useEffect(() => () => {
        if (markerFrameRef.current !== null && typeof window !== 'undefined' && window.cancelAnimationFrame) {
            window.cancelAnimationFrame(markerFrameRef.current)
        }
    }, [])

    const winChance = useMemo(() => Math.max(0.05, Math.min(0.95, targetWidth / 100)), [targetWidth])
    const payout = useMemo(() => Math.max(1.05, ((1 - HOUSE_EDGE) / winChance)), [winChance])
    const left = clamp(targetCenter - targetWidth / 2, 0, 100 - targetWidth)
    const right = left + targetWidth

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.INPUT_LOCK:
                setRunning(true)
                break
            case ROUND_EVENTS.RNG_REVEAL:
                if (Number.isFinite(ev.payload?.position)) {
                    sfx.play('reveal')
                }
                break
            case ROUND_EVENTS.ROUND_RESULT: {
                const { won, multiplier, profit } = ev.payload || {}
                setLastWon(!!won)
                setToast({
                    kind: won ? 'win' : 'lose',
                    multiplier: won ? multiplier : null,
                    amount: profit,
                    message: won ? 'Slide hit' : 'Slide miss',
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
    }, [animateMarkerTo, sfx])

    const machine = useRoundMachine({ onEvent: handleEvent })

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (running) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Slide')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        setLastBet(betAmount)
        setLastWon(null)
        setToast(null)
        playSound('click')
        sfx.play('click')

        const { roll } = nextRoll('slide')
        const position = Math.round(roll * 1000) / 10 // 0..100 with 0.1 precision
        const won = position >= left && position <= right
        const returnAmount = won ? round2(betAmount * payout) : 0
        const profit = round2(returnAmount - betAmount)
        animateMarkerTo(position, TRAVEL_MS)

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { left, right }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, targetWidth, targetCenter }, 0)
            api.push(ROUND_EVENTS.RNG_REVEAL, { position }, TRAVEL_MS - 80)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won,
                profit,
                multiplier: payout,
                position,
                left,
                right,
            }, TRAVEL_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, TRAVEL_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, TRAVEL_MS + 220)
        })
        machine.start(events, { autoFinish: false })

        if (returnAmount > 0) addWinnings(returnAmount, 'Slide return')
        if (won && payout >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: payout })
        } else {
            playSound(won ? 'win' : 'loss')
        }
        session.record({
            id: crypto.randomUUID(),
            label: `${won ? 'Hit' : 'Miss'} ${position.toFixed(1)}`,
            profit, betAmount, multiplier: won ? payout : 0,
            meta: { position, left, right, targetWidth, targetCenter },
        })
        showToast(won ? 'win' : 'loss', won ? 'Slide hit' : 'Slide miss', `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)

        schedule(() => resolve({ profit }), TRAVEL_MS + 240)
    })

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#4cc9f0"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel="Slide"
                    onPlay={performPlay}
                    lastBet={lastBet}
                >
                    <div className="bp-section">
                        <label className="bp-label" htmlFor="slide-target-width">Target width: {targetWidth}%</label>
                        <input id="slide-target-width" type="range" min="5" max="80" step="1" value={targetWidth} disabled={running} onChange={e => setTargetWidth(Number(e.target.value))} className="dice-slider" />
                    </div>
                    <div className="bp-section">
                        <label className="bp-label" htmlFor="slide-target-center">Target center: {targetCenter}</label>
                        <input id="slide-target-center" type="range" min="0" max="100" step="1" value={targetCenter} disabled={running} onChange={e => setTargetCenter(Number(e.target.value))} className="dice-slider" />
                    </div>
                    <div className="bp-bal-line">
                        <span>Hit chance</span>
                        <strong>{(winChance * 100).toFixed(0)}%</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Payout</span>
                        <strong>{payout.toFixed(2)}×</strong>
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
            <CoreStageFrame minHeight={520} maxWidth={840} loading={!preloader.ready} className="slide-stage-frame">
                <div className="slide-stage">
                    <svg className="slide-hero-art" viewBox="0 0 760 156" role="img" aria-label="Illuminated casino tumbler rail">
                        <defs>
                            <linearGradient id="slide-metal" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#94a8af"/><stop offset=".32" stopColor="#1d3037"/><stop offset=".55" stopColor="#0a151b"/><stop offset="1" stopColor="#516970"/></linearGradient>
                            <linearGradient id="slide-crystal" x1="0" x2="1"><stop stopColor="#d9fff2"/><stop offset=".25" stopColor="#57f3c1"/><stop offset=".7" stopColor="#0aa978"/><stop offset="1" stopColor="#d8fff4"/></linearGradient>
                            <filter id="slide-glow"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
                        </defs>
                        <path d="M38 82 Q380 18 722 82 Q380 146 38 82Z" fill="url(#slide-metal)" stroke="#b3e5dc" strokeOpacity=".34" strokeWidth="2"/>
                        <path d="M55 82 Q380 39 705 82 Q380 125 55 82Z" fill="#08151c" stroke="#3ee9bb" strokeOpacity=".55" strokeWidth="2"/>
                        {[0,1,2,3,4,5,6,7,8].map(i => <rect key={i} className="slide-ribbon-tile" x={90 + i * 72} y={68 - Math.abs(4-i)*1.2} width="48" height="28" rx="8" fill="url(#slide-crystal)" opacity={i === 4 ? 1 : .64} filter="url(#slide-glow)"/>)}
                        <path d="M380 38 L380 126" stroke="#ffd86a" strokeWidth="3" filter="url(#slide-glow)"/><path d="M380 38 L369 57 L391 57Z" fill="#ffe9a1"/>
                    </svg>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className={`slide-track ${lastWon === true ? 'win-pulse' : ''}`} data-mobile-critical-surface data-physics="exponential-deceleration">
                        <div className="slide-target" style={{ left: `${left}%`, width: `${right - left}%` }} />
                        <div className="slide-target-band" style={{ left: `${left}%`, width: `${right - left}%` }} aria-hidden="true"><span>TARGET WINDOW · {payout.toFixed(2)}×</span></div>
                        <div className="slide-pointer" aria-hidden="true"><span /></div>
                        <div className={`slide-marker ${lastWon === true ? 'win' : lastWon === false ? 'lose' : ''}`} style={{ left: `${marker}%` }} />
                    </div>
                    <div className="slide-rule">
                        <span>0</span><span>25</span><span>50</span><span>75</span><span>100</span>
                    </div>
                    <MultiplierBadge label="Payout" value={payout} state={running ? 'active' : lastWon === true ? 'win' : lastWon === false ? 'bust' : 'idle'} size="sm" />
                    <div className="slide-ladder" aria-label="Practice multiplier ladder">
                        {SLIDE_LADDER.map((value) => {
                            const active = Math.abs(value - payout) < 0.2
                            return <span key={value} data-rarity={multiplierRarity(value)} className={`${active ? 'active' : ''} ${lastWon === true && active ? 'winning-tile' : ''}`}>{value.toFixed(2)}×</span>
                        })}
                    </div>
                    <div className="slide-roll-pills" aria-live="polite" aria-label="Recent slide rolls">
                        {(session.stats.lastResults || []).slice(0, 6).map((item, index) => {
                            const value = Number(item.multiplier)
                            const won = Number(item.profit) > 0
                            return <span key={`${item.ts || 'roll'}-${index}`} className={won ? 'win' : 'loss'}>{Number.isFinite(value) && value > 0 ? `${value.toFixed(2)}×` : won ? 'HIT' : 'MISS'}</span>
                        })}
                        {!session.stats.lastResults?.length && <span className="empty">Recent rolls appear here</span>}
                    </div>
                    <ActionLockOverlay active={running} label="Sliding..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('slide')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={winChance} payoutMultiplier={payout} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
