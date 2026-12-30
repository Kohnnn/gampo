// Stake-style Diamonds (Wave 3, plausible mechanic).
//
// Five gem slots reveal in a short sequential suspense. The
// highest-tier match count drives the payout. Mechanic is designed
// rather than copied from Stake; the audit only captured the control
// panel.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { useFunMode, funBoostFactor } from '../../../utils/funMode'
import { rejectedResult } from '../primitives/autoAccounting'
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
import './diamonds.css'
import { useGameBgm } from '../../../audio/useBgm'

const REVEAL_MS = 600

// Gems sorted by descending rarity. The visual catalogue includes Ruby as a
// seventh cut, while the simulator's six weighted outcomes remain unchanged
// so the calibrated RTP math stays transparent and stable.
export const GEMS = [
    { sym: 'diamond', label: 'Diamond', weight: 1 },
    { sym: 'sapphire', label: 'Sapphire', weight: 2 },
    { sym: 'topaz', label: 'Topaz', weight: 3 },
    { sym: 'emerald', label: 'Emerald', weight: 4 },
    { sym: 'amethyst', label: 'Amethyst', weight: 6 },
    { sym: 'citrine', label: 'Citrine', weight: 8 },
]

const COMBO_TIERS = [
    { key: 'five', count: 5, label: '5 of a Kind', tone: 'prism' },
    { key: 'four', count: 4, label: '4 of a Kind', tone: 'violet' },
    { key: 'full-house', count: 3, label: 'Full House', tone: 'gold' },
    { key: 'three', count: 3, label: '3 of a Kind', tone: 'emerald' },
    { key: 'two-pair', count: 2, label: 'Two Pair', tone: 'sapphire' },
    { key: 'pair', count: 2, label: 'Pair', tone: 'ruby' },
]

const GEM_CATALOG = [
    { index: 0, label: 'Diamond' },
    { index: 1, label: 'Sapphire' },
    { index: 3, label: 'Emerald' },
    { index: 6, label: 'Ruby' },
    { index: 4, label: 'Amethyst' },
    { index: 2, label: 'Topaz' },
    { index: 5, label: 'Citrine' },
]

function comboTierForCounts(counts) {
    const ranked = counts.filter(Boolean).sort((a, b) => b - a)
    if (ranked[0] === 5) return 'five'
    if (ranked[0] === 4) return 'four'
    if (ranked[0] === 3 && ranked[1] === 2) return 'full-house'
    if (ranked[0] === 3) return 'three'
    if (ranked.filter(count => count === 2).length >= 2) return 'two-pair'
    if (ranked[0] === 2) return 'pair'
    return null
}

// Raw payout shape per match-count (relative). Calibrated below so realized
// RTP equals DIAMONDS_RTP — previously these raw values gave ~258% RTP because
// a near-certain 2-match paid 1.1x.
export function rawPayoutFor(matchCount, gemIndex) {
    if (matchCount < 2) return 0
    const gemBonus = (5 - gemIndex) * 0.5 // Diamond +2.5, Citrine +0
    if (matchCount === 5) return 80 + gemBonus * 4
    if (matchCount === 4) return 12 + gemBonus * 2
    if (matchCount === 3) return 2.2 + gemBonus * 0.4
    return 1.1 + gemBonus * 0.1
}

export const DIAMONDS_RTP = 0.96
export const GEM_WEIGHTS = [1, 2, 3, 4, 6, 8]

// One-time Monte-Carlo calibration: measure the mean return of the raw shape
// and derive a single scalar that locks RTP to the target. Deterministic via a
// seeded RNG so the scalar is stable across loads.
export const DIAMONDS_SCALE = (() => {
    const total = GEM_WEIGHTS.reduce((s, w) => s + w, 0)
    let seed = 0x9e3779b9
    const rng = () => {
        seed = (Math.imul(seed ^ (seed >>> 15), seed | 1) >>> 0)
        seed ^= seed + Math.imul(seed ^ (seed >>> 7), seed | 61)
        return ((seed ^ (seed >>> 14)) >>> 0) / 4294967296
    }
    const draw = () => {
        const r = rng() * total
        let acc = 0
        for (let i = 0; i < GEM_WEIGHTS.length; i += 1) { acc += GEM_WEIGHTS[i]; if (r < acc) return i }
        return GEM_WEIGHTS.length - 1
    }
    const N = 200000
    let sum = 0
    for (let n = 0; n < N; n += 1) {
        const counts = new Array(GEM_WEIGHTS.length).fill(0)
        for (let d = 0; d < 5; d += 1) counts[draw()] += 1
        let bestIdx = -1, bestCount = 0
        counts.forEach((c, i) => { if (c > bestCount) { bestCount = c; bestIdx = i } })
        sum += rawPayoutFor(bestCount, bestIdx === -1 ? GEM_WEIGHTS.length - 1 : bestIdx)
    }
    const meanReturn = sum / N
    return meanReturn > 0 ? DIAMONDS_RTP / meanReturn : 1
})()

export function payoutFor(matchCount, gemIndex, funBoost = 1) {
    return round2(rawPayoutFor(matchCount, gemIndex) * DIAMONDS_SCALE * funBoost)
}

export function diamondsReturn(betAmount, multiplier) {
    const won = multiplier > 0
    const returnAmount = won ? round2(betAmount * multiplier) : 0
    const profit = round2(returnAmount - betAmount)
    return { won, returnAmount, profit }
}

function pickGem() {
    const total = GEMS.reduce((s, g) => s + g.weight, 0)
    const r = nextRoll('diamonds').roll * total
    let acc = 0
    for (let i = 0; i < GEMS.length; i += 1) {
        acc += GEMS[i].weight
        if (r < acc) return i
    }
    return GEMS.length - 1
}

function GemSvg({ index, label, slot, compact = false }) {
    const shapes = [
        <path d="M50 7 68 18 89 45 72 88 50 96 28 88 11 45 32 18Z" />,
        <path d="M50 5 72 22 86 50 68 78 32 78 14 50 28 22Z" />,
        <path d="M50 7 82 31 72 79 50 93 28 79 18 31Z" />,
        <path d="M50 6 91 42 76 91 24 91 9 42Z" />,
        <path d="M28 12 72 12 91 50 72 88 28 88 9 50Z" />,
        <path d="M50 6 C67 19 80 34 78 55 76 76 61 91 50 95 39 91 24 76 22 55 20 34 33 19 50 6Z" />,
        <path d="M50 6 82 24 91 56 66 92 34 92 9 56 18 24Z" />,
    ]
    const safeIndex = Number.isInteger(index) && index >= 0 && index < shapes.length ? index : 0
    const gradientId = `gem-metal-${safeIndex}-${slot}`
    return <svg className={`gem-svg gem-cut-${safeIndex}${compact ? ' gem-legend-svg' : ''}`} style={compact ? { width: '1.35em', height: '1.35em', verticalAlign: 'middle', marginRight: '0.35em' } : undefined} viewBox="0 0 100 100" role="img" aria-label={label} focusable="false">
        <defs><linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffffff" stopOpacity=".95" /><stop offset=".26" stopColor="currentColor" stopOpacity=".92" /><stop offset=".7" stopColor="currentColor" stopOpacity=".58" /><stop offset="1" stopColor="#09131c" stopOpacity=".72" /></linearGradient></defs>
        <g className="gem-body" fill={`url(#${gradientId})`}>{shapes[safeIndex]}</g>
        <path className="gem-facet gem-facet-a" d="M50 8 50 92 24 78 15 45Z" />
        <path className="gem-facet gem-facet-b" d="M50 8 85 43 72 78 50 92Z" />
        <path className="gem-glint" d="M31 25 42 17 36 47 24 53Z" />
        <circle className="gem-core" cx="50" cy="52" r="4" />
    </svg>
}

function GemPedestal({ index, label, slot, placeholder = false }) {
    return <div className={`gem-pedestal${placeholder ? ' is-placeholder' : ''}`}>
        <span className="gem-light-beam" aria-hidden="true" />
        <GemSvg index={index} slot={slot} label={label} />
        <span className="gem-pedestal-base" aria-hidden="true"><span /></span>
    </div>
}

export default function DiamondsGame() {
    const { schedule } = useCancellableTimeouts()
    useGameBgm('diamonds', 'idle')
    const definition = findGameDefinition('diamonds') || { name: 'Diamonds', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('diamonds')
    const session = useGameSession('diamonds')
    const preloader = useOriginalsPreloader('diamonds')

    const [slots, setSlots] = useState(Array(5).fill(null))
    const [matchedIndex, setMatchedIndex] = useState(null) // gem index that scored
    const [matchedIndices, setMatchedIndices] = useState([])
    const [activeTier, setActiveTier] = useState(null)
    const [running, setRunning] = useState(false)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [selectedStake, setSelectedStake] = useState(5)
    const [toast, setToast] = useState(null)
    const [lastMultiplier, setLastMultiplier] = useState(0)
    const [lastProfit, setLastProfit] = useState(0)
    const inFlightRef = useRef(false)
    const pendingSettleRef = useRef(null)
    useFunMode()
    const funBoost = funBoostFactor(DIAMONDS_RTP)
    const effectiveRtp = DIAMONDS_RTP * funBoost

    useEffect(() => () => {
        const settlePending = pendingSettleRef.current
        if (settlePending) {
            pendingSettleRef.current = null
            inFlightRef.current = false
            settlePending(true)
        }
    }, [])

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.INPUT_LOCK:
                setRunning(true)
                break
            case ROUND_EVENTS.RNG_REVEAL:
                if (Array.isArray(ev.payload?.slots)) setSlots(ev.payload.slots)
                if (Number.isFinite(ev.payload?.matchedIndex)) setMatchedIndex(ev.payload.matchedIndex)
                if (Array.isArray(ev.payload?.matchedIndices)) setMatchedIndices(ev.payload.matchedIndices)
                setActiveTier(ev.payload?.tier || null)
                sfx.play('reveal')
                break
            case ROUND_EVENTS.ROUND_RESULT: {
                const { won, multiplier, profit } = ev.payload || {}
                const netWin = profit > 0
                const netPush = profit === 0
                setLastMultiplier(multiplier || 0)
                setLastProfit(profit || 0)
                setToast({
                    kind: netWin ? 'win' : netPush ? 'push' : 'lose',
                    multiplier: won ? multiplier : null,
                    amount: profit,
                    message: netWin ? 'Diamonds match' : won ? 'Partial return' : 'No match',
                })
                if (netWin) sfx.play('win'); else sfx.play('lose')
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
        if (running || inFlightRef.current) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Diamonds')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        inFlightRef.current = true
        setLastBet(betAmount)
        setToast(null)
        setMatchedIndex(null)
        setMatchedIndices([])
        setActiveTier(null)
        setSlots(Array(5).fill(null))
        playSound('tick')
        sfx.play('click')

        const drawn = Array.from({ length: 5 }, () => pickGem())
        const counts = new Array(GEMS.length).fill(0)
        drawn.forEach(g => { counts[g] += 1 })
        let bestIdx = -1
        let bestCount = 0
        counts.forEach((c, i) => {
            if (c > bestCount || (c === bestCount && i < bestIdx)) {
                bestCount = c
                bestIdx = i
            }
        })
        const multiplier = payoutFor(bestCount, bestIdx === -1 ? GEMS.length - 1 : bestIdx, funBoost)
        const { won, returnAmount, profit } = diamondsReturn(betAmount, multiplier)
        const matchedGemIndex = won ? bestIdx : null
        const comboTier = won ? comboTierForCounts(counts) : null
        const matchedGemIndices = won
            ? counts.reduce((indices, count, index) => {
                const include = comboTier === 'full-house' || comboTier === 'two-pair'
                    ? count >= 2
                    : index === bestIdx
                return include ? [...indices, index] : indices
            }, [])
            : []
        const label = won ? `${bestCount}x ${GEMS[bestIdx].label}` : 'No match'

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { betAmount }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount }, 0)
            api.push(ROUND_EVENTS.RNG_REVEAL, { slots: drawn, matchedIndex: matchedGemIndex, matchedIndices: matchedGemIndices, tier: comboTier }, REVEAL_MS - 80)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won,
                profit,
                multiplier,
                slots: drawn,
                matchCount: bestCount,
                tier: comboTier,
            }, REVEAL_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, REVEAL_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, REVEAL_MS + 220)
        })
        machine.start(events, { autoFinish: false })

        let settled = false
        const settleRound = (background = false) => {
            if (settled) return
            settled = true
            pendingSettleRef.current = null
            inFlightRef.current = false
            if (returnAmount > 0) addWinnings(returnAmount, 'Diamonds return')
            session.record({
                id: crypto.randomUUID(),
                label,
                profit, betAmount, multiplier: won ? multiplier : 0,
                meta: { drawn, bestIdx, bestCount },
            })
            if (background) {
                resolve({ profit })
                return
            }
            if (profit > 0 && multiplier >= 12) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier })
            } else {
                playSound(profit > 0 ? 'win' : profit === 0 ? 'click' : 'loss')
            }
            showToast(profit > 0 ? 'win' : profit === 0 ? 'bet' : 'loss', label, `${profit > 0 ? '+' : ''}${formatCredits(profit)}`)
        }
        pendingSettleRef.current = settleRound

        schedule(() => {
            settleRound(false)
        }, REVEAL_MS)
        schedule(() => resolve({ profit }), REVEAL_MS + 240)
    })

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)
    const matchedCount = Number.isInteger(matchedIndex)
        ? slots.reduce((count, slot) => count + (slot === matchedIndex ? 1 : 0), 0)
        : 0

    return (
        <GameShell
            definition={{ ...definition, rtp: effectiveRtp, houseEdge: 1 - effectiveRtp }}
            balance={balance}
            accent="#6fb6ff"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel="Reveal Gems"
                    onPlay={performPlay}
                    lastBet={lastBet}
                    onStakeChange={setSelectedStake}
                >
                    <p className="bp-hint">Best match across 5 gems pays. Diamond is rarest.</p>
                    {Number.isFinite(lastMultiplier) && lastMultiplier > 0 && (
                        <div className="bp-section">
                            <MultiplierBadge label="Last hit" value={lastMultiplier} state={lastProfit > 0 ? 'win' : 'idle'} size="sm" />
                        </div>
                    )}
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay stats={session.stats} definition={definition} effectiveRtp={effectiveRtp} />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame minHeight={520} maxWidth={840} loading={!preloader.ready} className="diamonds-stage-frame">
                <div className="diamonds-stage">
                    <div className="diamonds-stage-kicker" aria-hidden="true"><span className="diamonds-stage-dot" />FACETED DRAW <span className="diamonds-stage-dot" /></div>
                    <div className="diamonds-spectrum" aria-label="Faceted gem catalogue">
                        {GEM_CATALOG.map((gem, i) => <span key={gem.label} className="diamonds-spectrum-gem"><GemSvg index={gem.index} slot={`spectrum-${i}`} label={gem.label} compact /><span>{gem.label}</span></span>)}
                    </div>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className={`diamonds-row ${Number.isInteger(matchedIndex) ? 'has-match' : ''}`} data-mobile-critical-surface>
                        <svg className="diamond-connectors" viewBox="0 0 500 110" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                            <path className="diamond-arc diamond-arc-top" d="M42 58 C132 5 368 5 458 58" />
                            <path className="diamond-arc diamond-arc-bottom" d="M42 58 C132 111 368 111 458 58" />
                        </svg>
                        {slots.map((g, i) => {
                            const isMatch = matchedIndices.includes(g) || (Number.isInteger(matchedIndex) && g === matchedIndex)
                            return (
                                <div key={i} data-slot={i + 1} data-gem-index={g === null ? undefined : g} className={`diamond-slot ${g !== null ? 'revealed' : ''} ${isMatch ? 'match' : ''}`}>
                                    {g === null
                                        ? <GemPedestal index={[0, 1, 3, 6, 4][i]} slot={`pedestal-${i}`} label="Faceted gem pedestal" placeholder />
                                        : <GemPedestal index={g} slot={i} label={GEMS[g].label} />}
                                </div>
                            )
                        })}
                    </div>
                    <div className="diamonds-tier-ladder" role="list" aria-label="Combo Hand Tier Ladder">
                        <div className="diamonds-tier-heading" role="presentation"><span>COMBO HAND</span><span>RTP-NORMALIZED RETURN</span></div>
                        {COMBO_TIERS.map(tier => {
                            const active = activeTier === tier.key
                            return <div key={tier.key} role="listitem" className={`diamonds-tier tier-${tier.tone}${active ? ' active-tier' : ''}`} data-tier={tier.key} aria-current={active ? 'true' : undefined}>
                                <span className="tier-spark" aria-hidden="true" />
                                <strong>{tier.label}</strong>
                                <span>{tier.count} matching · from {payoutFor(tier.count, GEMS.length - 1, funBoost).toFixed(2)}×</span>
                            </div>
                        })}
                    </div>
                    <table className="diamonds-paytable" aria-label="Gross payout multipliers by gem and match count">
                        <caption>Combo Hand Tier Ladder · Best match pays · RTP-normalized gross return{funBoost !== 1 ? ' · Fun Mode applied' : ''}</caption>
                        <thead><tr><th scope="col">Gem</th>{[2, 3, 4, 5].map(count => <th key={count} scope="col">{count} match</th>)}</tr></thead>
                        <tbody>{GEMS.map((gem, gemIndex) => <tr key={gem.label} className={gemIndex === matchedIndex && matchedCount >= 2 ? 'active-tier' : ''}>
                            <th scope="row"><GemSvg index={gemIndex} slot={`legend-${gemIndex}`} label={gem.label} compact />{gem.label}</th>
                            {[2, 3, 4, 5].map(count => <td key={count} data-gem-index={gemIndex} data-match-count={count} data-active-tier={gemIndex === matchedIndex && count === matchedCount ? 'true' : undefined}>{`${payoutFor(count, gemIndex, funBoost).toFixed(2)}×`}</td>)}
                        </tr>)}</tbody>
                    </table>
                    <ActionLockOverlay active={running} label="Revealing..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('diamonds')} />
            <EducationPanel definition={definition} effectiveRtp={effectiveRtp} betAmount={selectedStake} expectedGrossMultiplier={effectiveRtp} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
