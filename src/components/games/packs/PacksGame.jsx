// Stake-style Packs (Wave 4 Batch 4A).
//
// Player picks a pack tier (Common / Rare / Mythic). Tier sets:
//   - Stake cost multiplier
//   - The weighted prize pool used for each of the 3 reveal cards
//
// Round opens 3 cards in sequence (220ms stagger). The round pays
// the mean of their three multipliers against the tier-adjusted stake.
//
// Distinct from Cases: Packs uses 3 simultaneous reveals with a tiered
// prize pool (no case carousel, no real CS data).

import { useMemo, useState } from 'react'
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
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import EducationPanel from '../../EducationPanel'
import './packs.css'
import PackArt from './PackArt'
import { notAdmittedResult, rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'

const REVEAL_STAGGER_MS = 220
const PACK_REVEAL_DELAY_MS = 320

const packStake = (amount, cost) => Math.max(1, Math.round(amount * cost * 100) / 100)

function rarityBand(item) {
    if (!item) return 'sealed'
    if (item.mult >= 12) return 'mythic'
    if (item.mult >= 2) return 'gold'
    if (item.mult >= 1) return 'blue'
    if (item.mult > 0) return 'silver'
    return 'bronze'
}

function prizeRarityLabel(item) {
    if (!item) return 'COMMON'
    if (item.mult >= 12) return 'MYTHIC'
    if (item.mult >= 4) return 'EPIC'
    if (item.mult >= 1) return 'RARE'
    return 'COMMON'
}

export const TIERS = {
    common: {
        label: 'Common',
        cost: 1,
        pool: [
            { name: 'Junk Sticker', icon: 'bandage', asset: '/assets/games/mines/gem-blue.webp', color: '#9aa3b3', mult: 0, weight: 30 },
            { name: 'Bronze Coin', icon: 'coin', asset: '/assets/games/coin/coin-heads.webp', color: '#cd7f32', mult: 0.5, weight: 28 },
            { name: 'Silver Coin', icon: 'silver', asset: '/assets/games/diamonds/gem-sapphire.webp', color: '#bdc3c7', mult: 1, weight: 22 },
            { name: 'Gold Coin', icon: 'gold', asset: '/assets/games/diamonds/gem-topaz.webp', color: '#ffd166', mult: 1.6, weight: 14 },
            { name: 'Ruby', icon: 'ruby', asset: '/assets/games/diamonds/gem-ruby.webp', color: '#ff6b6b', mult: 4.32, weight: 5 },
            { name: 'Emerald Charm', icon: 'emerald', asset: '/assets/games/diamonds/gem-emerald.webp', color: '#4cffa6', mult: 12, weight: 1 },
        ],
    },
    rare: {
        label: 'Rare',
        cost: 3,
        pool: [
            { name: 'Bronze Idol', icon: 'idol', asset: '/assets/games/diamonds/gem-amethyst.webp', color: '#cd7f32', mult: 0, weight: 42 },
            { name: 'Silver Idol', icon: 'silver', asset: '/assets/games/diamonds/gem-diamond.webp', color: '#bdc3c7', mult: 0.4, weight: 25 },
            { name: 'Gold Idol', icon: 'gold', asset: '/assets/games/diamonds/gem-topaz.webp', color: '#ffd166', mult: 1, weight: 17 },
            { name: 'Ruby Mask', icon: 'diamond', asset: '/assets/games/diamonds/gem-ruby.webp', color: '#ff6b6b', mult: 2, weight: 9 },
            { name: 'Sapphire Mask', icon: 'sapphire', asset: '/assets/games/diamonds/gem-sapphire.webp', color: '#4cc9f0', mult: 3.5, weight: 4 },
            { name: 'Emerald Mask', icon: 'emerald', asset: '/assets/games/diamonds/gem-emerald.webp', color: '#4cffa6', mult: 6.5, weight: 2 },
            { name: 'Mythic Sigil', icon: 'sigil', asset: '/assets/games/tomeoflife/tome-grimoire.webp', color: '#b478ff', mult: 20, weight: 1 },
        ],
    },
    mythic: {
        label: 'Mythic',
        cost: 8,
        pool: [
            { name: 'Lesser Charm', icon: 'coin', asset: '/assets/games/coin/coin-tails.webp', color: '#bdc3c7', mult: 0, weight: 121 },
            { name: 'Greater Charm', icon: 'gold', asset: '/assets/games/diamonds/gem-topaz.webp', color: '#ffd166', mult: 0.25, weight: 32 },
            { name: 'Heart of Stone', icon: 'stone', asset: '/assets/games/mines/gem-purple.webp', color: '#9aa3b3', mult: 1, weight: 22 },
            { name: 'Heart of Fire', icon: 'flame', asset: '/assets/games/mines/gem-pink.webp', color: '#ff7a7c', mult: 2.5, weight: 12 },
            { name: 'Heart of Stars', icon: 'star', asset: '/assets/games/diamonds/gem-diamond.webp', color: '#ffd166', mult: 4.5, weight: 8 },
            { name: 'Mythic Crown', icon: 'crown', asset: '/assets/games/slots/olympus/gates-ascent-hero.webp', color: '#b478ff', mult: 12, weight: 4 },
            { name: 'Eldritch Crown', icon: 'nebula', asset: '/assets/games/slots/vault/vault-rush-hero.webp', color: '#ff4cfa', mult: 40, weight: 1 },
        ],
    },
}

function weightedPick(pool) {
    const total = pool.reduce((s, p) => s + p.weight, 0)
    const r = nextRoll('packs').roll * total
    let acc = 0
    for (const p of pool) {
        acc += p.weight
        if (r < acc) return p
    }
    return pool[pool.length - 1]
}

// Probability Lab metrics derived directly from a tier's weighted prize pool.
//   - expectedMult: E[single pick multiplier] = Σ p_i · mult_i. Because the
//     round pays mean(3 picks) × stake, the expected return multiple equals
//     this same value, i.e. the tier RTP.
//   - winProbability: P(profit > 0) = P(mean of 3 picks > 1) = P(sum > 3),
//     computed exactly by enumerating the 3-pick distribution over the pool.
export function tierMetrics(pool) {
    const total = pool.reduce((s, p) => s + p.weight, 0)
    const dist = pool.map(p => ({ mult: p.mult, prob: p.weight / total }))
    const expectedMult = dist.reduce((s, d) => s + d.prob * d.mult, 0)
    // Exact enumeration of three independent picks (pool sizes are ≤7, so 7³
    // ≈ 343 combinations — cheap and precise).
    let winProb = 0
    for (const a of dist) {
        for (const b of dist) {
            for (const c of dist) {
                if (a.mult + b.mult + c.mult > 3) winProb += a.prob * b.prob * c.prob
            }
        }
    }
    return { expectedMult, winProbability: winProb }
}

export default function PacksGame() {
    useGameBgm('packs', 'idle')
    const definition = findGameDefinition('packs') || { name: 'Packs', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('packs')
    const session = useGameSession('packs')
    const preloader = useOriginalsPreloader('packs')

    const [tier, setTier] = useState('common')
    const [acceptedPack, setAcceptedPack] = useState(null)
    const running = acceptedPack !== null
    const [revealed, setRevealed] = useState([null, null, null])
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [betAmount, setBetAmount] = useState(5)
    const [toast, setToast] = useState(null)
    const { schedule } = useCancellableTimeouts()

    const machine = useRoundMachine({})

    const tierConf = TIERS[tier]
    // Win odds + expected return for the selected tier, derived from its pool.
    const tierStats = useMemo(() => tierMetrics(tierConf.pool), [tierConf])

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (running) { resolve(rejectedResult('active-obligation')); return }
        if (!Number.isFinite(betAmount) || betAmount <= 0) {
            showToast('error', 'Invalid bet amount', 'Enter a positive, finite amount')
            resolve(notAdmittedResult('invalid-input', { stopAuto: true }))
            return
        }
        const stake = packStake(betAmount, tierConf.cost)
        if (!placeBet(stake, 'Packs')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(stake)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        setLastBet(betAmount)
        setToast(null)
        setRevealed([null, null, null])
        setAcceptedPack({ label: tierConf.label, stake })
        playSound('click')
        sfx.play('click')

        const picks = [weightedPick(tierConf.pool), weightedPick(tierConf.pool), weightedPick(tierConf.pool)]
        const totalMult = picks.reduce((s, p) => s + p.mult, 0) / 3 // mean of three picks vs stake
        const returnAmount = round2(stake * totalMult)
        const profit = round2(returnAmount - stake)

        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { tier, stake }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { stake }, at: 0 },
        ], { autoFinish: false })

        // Stagger reveals.
        picks.forEach((p, i) => {
            schedule(() => {
                setRevealed(prev => {
                    const out = [...prev]
                    out[i] = p
                    return out
                })
                if (typeof document !== 'undefined' && (tier !== 'common' || p.mult >= 2)) {
                    confetti({
                        particleCount: p.mult >= 12 ? 120 : 56,
                        spread: p.mult >= 12 ? 78 : 54,
                        startVelocity: p.mult >= 12 ? 34 : 26,
                        scalar: .85,
                        colors: [p.color, '#ffffff', '#ffd166'],
                        origin: { y: .55 },
                    })
                }
                sfx.play('reveal')
            }, PACK_REVEAL_DELAY_MS + i * REVEAL_STAGGER_MS)
        })

        const totalDelay = PACK_REVEAL_DELAY_MS + picks.length * REVEAL_STAGGER_MS + 320
        schedule(() => {
            if (returnAmount > 0) addWinnings(returnAmount, 'Packs return')
            const bestCardMult = picks.reduce((m, p) => Math.max(m, p.mult || 0), 0)
            const won = profit > 0
            const push = profit === 0
            const totals = `Gross ${formatCredits(returnAmount)} · Net ${profit > 0 ? '+' : ''}${formatCredits(profit)}`
            const best = `Best card ×${bestCardMult.toFixed(2)}`
            const names = picks.map(p => p.name)
            setToast({
                kind: won ? 'win' : push ? 'push' : 'lose',
                multiplier: totalMult,
                amount: profit,
                message: `3-card mean · ${best} · ${totals} · Stake ${formatCredits(stake)}`,
            })
            if (won && totalMult >= 12) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier: totalMult })
            } else {
                playSound(won ? 'win' : push ? 'click' : 'loss')
            }
            sfx.play(won ? 'win' : 'lose')
            session.record({
                id: crypto.randomUUID(),
                label: `${tierConf.label} · ${names.join(', ')}`,
                profit, betAmount: stake, multiplier: totalMult,
                meta: { tier, picks: names },
            })
            machine.finish({ kind: won ? 'win' : push ? 'push' : 'lose', profit, multiplier: totalMult, picks: names })
            showToast(won ? 'win' : push ? 'bet' : 'loss', `Packs ${tierConf.label} · 3-card mean ×${totalMult.toFixed(2)}`, `${totals} · ${best} · Stake ${formatCredits(stake)}`)
            setAcceptedPack(null)
            resolve({ profit })
        }, totalDelay)
    })

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#b478ff"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.webp"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel={`Open ${tierConf.label} (${formatCredits(packStake(betAmount, tierConf.cost))})`}
                    onStakeChange={setBetAmount}
                    ticketStake={({ betAmount: amount }) => packStake(amount, tierConf.cost)}
                    onPlay={performPlay}
                    lastBet={lastBet}
                    disableAuto
                >
                    <div className="bp-bal-line">
                        <span>Tier cost</span>
                        <strong>×{tierConf.cost.toFixed(1)}</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Top reward</span>
                        <strong>×{tierConf.pool.reduce((m, p) => Math.max(m, p.mult), 0).toFixed(0)}</strong>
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
            <CoreStageFrame minHeight={600} maxWidth={760} loading={!preloader.ready} className="packs-stage-frame">
                <div className="packs-stage" data-mobile-critical-surface>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="packs-tier-row">
                        {(['common', 'rare', 'mythic']).map(t => (
                            <button
                                key={t}
                                className={`packs-tier ${tier === t ? 'active' : ''}`}
                                disabled={running}
                                onClick={() => setTier(t)}
                            >
                                <span className="packs-tier-name">{TIERS[t].label}</span>
                                <span className="packs-tier-cost">Cost ×<strong>{TIERS[t].cost.toFixed(1)}</strong></span>
                            </button>
                        ))}
                    </div>
                    <div className={`packs-row ${running ? 'opening' : ''}`} data-opening={running ? 'true' : 'false'}>
                        {revealed.map((r, i) => (
                            <motion.div key={i} initial={r ? { rotateY: 90, scale: .84, opacity: .3 } : false} animate={r ? { rotateY: 0, scale: 1, opacity: 1 } : { rotateY: 0, scale: 1, opacity: 1 }} transition={{ duration: .58, delay: r ? .02 : 0, ease: [.18, .89, .32, 1.15] }} className={`packs-card ${r ? `revealed packs-rarity-${rarityBand(r)}` : 'hidden'}`} style={{ '--rarity': r?.color }} data-pack-state={r ? 'revealed' : 'sealed'} onPointerMove={event => { const rect = event.currentTarget.getBoundingClientRect(); const x = ((event.clientX - rect.left) / rect.width - .5) * 14; const y = ((event.clientY - rect.top) / rect.height - .5) * -14; event.currentTarget.style.setProperty('--tilt-x', `${x.toFixed(2)}deg`); event.currentTarget.style.setProperty('--tilt-y', `${y.toFixed(2)}deg`) }} onPointerLeave={event => { event.currentTarget.style.setProperty('--tilt-x', '0deg'); event.currentTarget.style.setProperty('--tilt-y', '0deg') }}>
                                {r ? (
                                    <>
                                        <span className="packs-aura-beam" aria-hidden="true" />
                                        <div className="packs-card-content">
                                            <span className="packs-rarity-pill">{prizeRarityLabel(r)}</span>
                                            <span className="packs-prize-art-wrap"><PackArt revealed item={r} tier={tier} id={`pack-card-${i}`} index={i} /></span>
                                            <span className="packs-prize-name">{r.name}</span>
                                            <span className="packs-prize-mult">×{r.mult.toFixed(2)}</span>
                                        </div>
                                    </>
                                ) : (
                                    <span className="icon" aria-hidden="true"><PackArt tier={tier} id={`sealed-pack-${i}`} index={i} /></span>
                                )}
                            </motion.div>
                        ))}
                    </div>
                    <div className="packs-paytable">
                        {tierConf.pool.map((p, i) => (
                            <span key={i} style={{ color: p.color }}><img src={p.asset} alt="" aria-hidden="true" /> {p.name} · ×{p.mult.toFixed(2)}</span>
                        ))}
                    </div>
                    <div className="packs-odds-strip" aria-label={`${tierConf.label} probability summary`}>
                        <span><b>EV</b> ×{tierStats.expectedMult.toFixed(2)}</span>
                        <span><b>Win odds</b> {(tierStats.winProbability * 100).toFixed(1)}%</span>
                        <span><b>Reveal</b> 3 cards · mean payout</span>
                    </div>
                    <MultiplierBadge label="Tier" value={tierConf.cost} suffix="" size="sm" state={running ? 'active' : 'idle'} />
                    {acceptedPack && <ActionLockOverlay active label={`Opening ${acceptedPack.label} · Accepted stake ${formatCredits(acceptedPack.stake)}`} />}
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('packs')} />
            {/* Win chance + payout derived from the selected tier's weighted pool
                (see tierMetrics). winProbability = P(mean of 3 picks > 1); the
                expected return multiple equals E[pick mult] = tier RTP, so we
                reconcile payoutMultiplier = expectedMult / winProbability to keep
                EV ≈ RTP in the binary EV model. Replaces the old flat 0.5 / 1.5. */}
            <EducationPanel
                definition={definition}
                betAmount={packStake(betAmount, tierConf.cost)}
                expectedGrossMultiplier={tierStats.expectedMult}
                winProbability={tierStats.winProbability}
                payoutMultiplier={tierStats.winProbability > 0 ? tierStats.expectedMult / tierStats.winProbability : tierStats.expectedMult}
                balance={balance}
                recentProfit={recentProfit}
            />
        </GameShell>
    )
}
