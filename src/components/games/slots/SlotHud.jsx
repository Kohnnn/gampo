import { Flame, Sparkles, Ticket, TrendingUp } from 'lucide-react'
import { formatCredits } from '../../../utils/simulationMath'
import { RecentResultsStrip } from '../primitives'
import { winTier } from './slotWinPresentation'
import { FEATURE_LABELS } from './slotFeaturePresentation'
import FreeSpinCounter from './FreeSpinCounter'

/** @typedef {{ totalAwarded: number, totalWin: number, retriggers: number, trail?: { win: number, mult: number }[] }} FreeSpinSession */
/** @typedef {{ trigger: number, value: number }} WheelReveal */
/** @typedef {{ trigger: number, award: { name: string, multiplier: number }, board: { size: number, startFilled: number, finalFilled: number, respins?: number } }} HoldReveal */
/** @typedef {{ multiplier: number, returnAmount: number, moneyTotal?: number, moneyValues?: { index: number, value: number }[], cascadeSteps?: number, featureEvents?: import('./slotFeaturePresentation').SlotFeatureEvent[] }} SettledPresentation */

/**
 * Render secondary feature and settlement readouts. Raw multipliers never stand in for credited return.
 * @param {{
 *     config: import('./slotFeaturePresentation').SlotTemplate, freeSpins: number, freeSpinSession: FreeSpinSession | null,
 *     persistentMultiplier: number, persistRamp: boolean, coinMeter: number, retriggering: boolean,
 *     onFreeSpinsComplete: () => void, running: boolean, wheelReveal: WheelReveal | null, holdReveal: HoldReveal | null,
 *     holdTiles: ReturnType<typeof import('./slotsMotion').buildHoldTileStates>,
 *     lastResult: SettledPresentation | null, baseBet: number, gummyTumbleTotal: number, cascadeReplayActive: boolean,
 *     winRollup: { amount: number, target: number },
 *     sparkline: ReturnType<typeof import('./slotSparkline').buildSparkline>,
 *     visibleFeatureEvents: import('./slotFeaturePresentation').SlotFeatureEvent[],
 *     recentResults: import('react').ComponentProps<typeof RecentResultsStrip>['results'],
 * }} props
 */
export function renderSlotHud({
    config, freeSpins, freeSpinSession, persistentMultiplier, persistRamp, coinMeter, retriggering, onFreeSpinsComplete,
    running, wheelReveal, holdReveal, holdTiles, lastResult, baseBet = 0, gummyTumbleTotal, cascadeReplayActive, winRollup, sparkline, visibleFeatureEvents, recentResults,
}) {
    const meterTarget = config.features?.coinMeter?.target || 0
    const meterPercent = meterTarget ? Math.round((coinMeter / meterTarget) * 100) : 0
    const cascadeSteps = lastResult?.cascadeSteps || 0
    const moneyTotal = lastResult?.moneyTotal || 0
    const payoutBet = Number(lastResult?.baseBet || baseBet) || 0
    const holdFrames = Array.isArray(lastResult?.holdAndSpin?.frames)
        ? lastResult.holdAndSpin.frames
        : []
    const holdCurrentRespin = Number(lastResult?.holdAndSpin?.respinsRemaining ?? lastResult?.holdAndSpin?.remaining ?? holdFrames.at(-1)?.respinsLeft ?? 0)
    const holdTotalRespins = Number(lastResult?.holdAndSpin?.respinsTotal ?? lastResult?.holdAndSpin?.initialRespins ?? 3)
    const holdCollected = Number(lastResult?.holdAndSpin?.potTotal ?? lastResult?.holdAndSpin?.runningTotal ?? holdFrames.at(-1)?.potTotal ?? holdFrames.at(-1)?.runningTotal ?? 0)
    const tumbleChainLength = Math.max(0, cascadeSteps + 1)
    const featureBadges = [
        freeSpins > 0 && { id: 'free-spins', label: `${freeSpins} free spins`, tone: 'free-spins' },
        config.layout?.evaluation === 'megaways' && { id: 'megaways', label: 'Megaways', tone: 'ways' },
        config.layout?.evaluation === 'cluster' && { id: 'cluster', label: 'Cluster pays', tone: 'cluster' },
        config.features?.holdAndSpin && { id: 'hold-and-spin', label: 'Hold & spin', tone: 'hold' },
        config.features?.holdAndRespin && { id: 'hold-and-respin', label: 'Hold & respin', tone: 'hold' },
        config.features?.duelReels && { id: 'duel-reels', label: 'Duel reels', tone: 'duel' },
        config.features?.cascade && { id: 'cascade', label: 'Tumble cascade', tone: 'cascade' },
        config.features?.anteBet && { id: 'ante-bet', label: `Ante ${config.features.anteBet.costMultiplier || 1.25}×`, tone: 'ante' },
    ].filter(Boolean)
    const holdLocked = Array.isArray(lastResult?.holdAndSpin?.locked)
        ? lastResult.holdAndSpin.locked
        : (Array.isArray(lastResult?.holdAndSpin?.lockedIndexes) ? lastResult.holdAndSpin.lockedIndexes : [])
    return (
        <>
            <div className="slot-stage-pills">
                {freeSpins > 0 && (
                    <div className={`slot-pill slot-pill-fs ${retriggering ? 'is-retriggering' : ''}`}>
                        <Ticket size={14} />
                        <strong>{freeSpins}</strong>
                        <small>free spins</small>
                    </div>
                )}
                {persistentMultiplier > 0 && (
                    <div className={`slot-pill slot-pill-mult slot-pill-persist ${persistRamp ? 'is-ramping' : ''}`}>
                        <TrendingUp size={14} />
                        <strong>{persistentMultiplier}×</strong>
                        <small>persistent</small>
                    </div>
                )}
                {meterTarget > 0 && (
                    <div className={`slot-pill slot-pill-meter ${meterPercent >= 80 && meterPercent < 100 ? 'is-near-full' : ''} ${meterPercent >= 100 ? 'is-full' : ''}`}>
                        <Sparkles size={14} />
                        <strong>{coinMeter}/{meterTarget}</strong>
                        <small>coins</small>
                        <span className="slot-pill-fill" style={{ width: `${meterPercent}%` }} />
                    </div>
                )}
                {cascadeSteps > 0 && (
                    <div className="slot-pill slot-pill-cascade">
                        <Flame size={14} />
                        <strong>×{cascadeSteps + 1}</strong>
                        <small>cascade</small>
                    </div>
                )}
            </div>
            {featureBadges.length > 0 && (
                <div className="slot-mechanic-rail" aria-label="Active slot mechanics" role="list">
                    {featureBadges.map(badge => (
                        <span
                            key={badge.id}
                            className={`slot-mechanic-badge tone-${badge.tone}`}
                            data-slot-mechanic={badge.id}
                            role="listitem"
                        >
                            <i aria-hidden="true" />
                            {badge.label}
                        </span>
                    ))}
                </div>
            )}
            <FreeSpinCounter
                totalAwarded={freeSpinSession?.totalAwarded || 0}
                remaining={freeSpins}
                onComplete={onFreeSpinsComplete}
                persistentMultiplier={persistentMultiplier}
            />
            {wheelReveal && !running && (
                <div className="slot-wheel-overlay" key={`wheel-${wheelReveal.trigger}`}>
                    <span>Multiplier wheel</span>
                    <div className="slot-wheel-disc" aria-hidden>
                        <i className="slot-wheel-pointer" />
                        <strong>{wheelReveal.value}×</strong>
                    </div>
                    <em>added to spin</em>
                </div>
            )}
            {freeSpinSession && (
                <div className="slot-bonus-banner-strip" aria-label="Free spin session" data-free-spins-remaining={freeSpins}>
                    <span>FREE SPINS</span>
                    <strong>{freeSpinSession.totalAwarded - freeSpins}/{freeSpinSession.totalAwarded}</strong>
                    <small>{freeSpins} remaining</small>
                    <em>CREDITED {formatCredits(freeSpinSession.totalWin)}</em>
                    {freeSpinSession.retriggers > 0 && <i>+{freeSpinSession.retriggers} retrigger</i>}
                    {freeSpinSession.trail?.length > 0 && (
                        <div className="slot-fs-trail" aria-hidden>
                            {freeSpinSession.trail.map((step, i) => (
                                <span
                                    key={i}
                                    className={`slot-fs-trail-step ${step.win > 0 ? 'hit' : 'miss'}`}
                                    title={step.win > 0 ? `${formatCredits(step.win)} (${step.mult.toFixed(1)}×)` : 'no win'}
                                    style={{ '--bar': `${Math.min(100, Math.max(8, (step.mult || 0) * 8))}%` }}
                                />
                            ))}
                            {persistentMultiplier > 0 && (
                                <em className="slot-fs-trail-persist">×{persistentMultiplier}</em>
                            )}
                        </div>
                    )}
                </div>
            )}
            {lastResult?.holdAndSpin && !running && (
                <div className="slot-hold-and-spin-overlay" role="status" aria-label="Hold and spin respins">
                    <header><strong>HOLD &amp; SPIN</strong><span>{lastResult.holdAndSpin.respinsRemaining ?? lastResult.holdAndSpin.remaining ?? 0} / {lastResult.holdAndSpin.respinsTotal ?? 3}</span></header>
                    <div className="slot-hold-respin-counter" aria-label={`Respin counter ${holdCurrentRespin} of ${holdTotalRespins}`}>
                        {(holdFrames.length > 0 ? holdFrames : [{ respinsLeft: holdCurrentRespin }]).map((frame, index) => {
                            const count = Number(frame?.respinCounter ?? frame?.respinsLeft ?? holdCurrentRespin)
                            const reset = Boolean(frame?.counterReset || frame?.newLocks?.length)
                            return (
                                <span key={`respin-${index}`} className={reset ? 'is-reset' : ''}>
                                    {reset ? 'RESET!' : count}
                                </span>
                            )
                        })}
                    </div>
                    <div className="slot-hold-collected-meter" style={{ '--hold-meter': `${Math.min(1, holdLocked.length / Math.max(1, Number(lastResult.holdAndSpin.boardSize || 12)))}` }} aria-label={`Collected value ${holdCollected.toFixed(2)} times bet`}>
                        <span>COLLECTED</span>
                        <strong>{holdCollected.toFixed(2)}×</strong>
                    </div>
                    <div className="slot-hold-jackpot-meter" aria-label="Jackpot meter">
                        {['Mini', 'Minor', 'Major', 'Grand'].map(label => <span key={label} className={lastResult.holdAndSpin.jackpot === label || lastResult.holdAndSpin.jackpotTier === label ? 'active' : ''}>{label}</span>)}
                    </div>
                    <div className="slot-hold-locked-frames" aria-label={`${holdLocked.length} locked symbols`}>
                        {holdLocked.map((locked, index) => (
                            <span key={`${locked}-${index}`} className={`slot-hold-locked-frame ${locked?.kind || locked?.type || ''}`} aria-label={locked?.label || `Locked symbol ${index + 1}`}>
                                <span aria-hidden="true">{locked?.value != null ? `${Number(locked.value).toFixed(2)}×` : '●'}</span>
                            </span>
                        ))}
                    </div>
                    <div className="slot-hold-coins" aria-hidden="true">{holdLocked.length} locked</div>
                    {lastResult.returnAmount != null && <div className="slot-hold-payout">Total paid return {formatCredits(lastResult.returnAmount)}</div>}
                </div>
            )}
            {lastResult?.duelReels && !running && (
                <div className="slot-duel-reels-overlay" role="status" aria-label="Multiplier duel">
                    {(Array.isArray(lastResult.duelReels) ? lastResult.duelReels : [lastResult.duelReels]).map((duel, index) => {
                        const left = duel.leftMult ?? duel.leftMultiplier ?? 1
                        const right = duel.rightMult ?? duel.rightMultiplier ?? 1
                        const winner = duel.winnerMult ?? duel.winnerMultiplier ?? Math.max(left, right)
                        return (
                            <span className="slot-duel-reel-result" key={`${duel.col ?? index}-${index}`}>
                                <strong>REEL {Number(duel.col ?? index) + 1}</strong>
                                <span className={left === winner ? 'winner' : ''}>{left}×</span>
                                <b>VS</b>
                                <span className={right === winner ? 'winner' : ''}>{right}×</span>
                                <em className="winner-multiplier">{winner}×</em>
                            </span>
                        )
                    })}
                </div>
            )}

            {holdReveal && !running && (
                <div className="slot-hold-overlay" key={`hold-${holdReveal.trigger}`}>
                    <header>
                        <span>Hold &amp; Respin</span>
                        <strong>{holdReveal.award.name}</strong>
                        <em>{holdReveal.award.multiplier}×</em>
                    </header>
                    <div className="slot-hold-board">
                        {holdTiles.map(tile => (
                            <div
                                key={tile.index}
                                className={`slot-hold-slot ${tile.filled ? 'filled' : ''} ${tile.fresh ? 'new-fill' : ''}`}
                                style={{ animationDelay: `${tile.delayMs}ms` }}
                            />
                        ))}
                    </div>
                    <div className="slot-hold-meta">
                        <span>{holdReveal.board.startFilled} → {holdReveal.board.finalFilled} / {holdReveal.board.size}</span>
                        <span>{holdReveal.board.respins} respins</span>
                    </div>
                    {holdReveal.payout != null && <div className="slot-hold-payout">Total paid return {formatCredits(holdReveal.payout)}</div>}
                </div>
            )}

            {/* Raw money-symbol values are pre-scalar multipliers, not
                independently credited GC. The result banner owns paid GC. */}
            {moneyTotal > 0 && !running && (config.id === 'bass-bayou' || config.skin === 'bayou') && (
                <div className="slot-collect-overlay" key={`collect-${lastResult?.multiplier ?? 0}`}>
                    <span>Raw collection</span>
                    <strong>{moneyTotal.toFixed(2)}×</strong>
                    <em>{lastResult?.moneyValues?.length || 0} prize symbols · raw bet multipliers, not GC</em>
                    <small>Added to raw line wins, then payout scaling, caps and rounding determine the total paid return.</small>
                </div>
            )}

            {/* Wave 20: gummy/bassline cluster cascade ladder — show the
                cascade ladder on the side when at least 2 cascades happen. */}
            {cascadeSteps >= 2 && !running && (
                <div className="slot-cascade-overlay" key={`cascade-${cascadeSteps}`}>
                    <span>Cascade chain</span>
                    <strong>{cascadeSteps + 1}</strong>
                    <em>raw win steps</em>
                </div>
            )}
            {tumbleChainLength > 1 && !running && (config.layout?.evaluation === 'cluster' || config.layout?.evaluation === 'pay-anywhere' || config.features?.cascade) && (
                <div className="slot-tumble-chain" role="status" aria-label={`${tumbleChainLength - 1} tumble steps`}>
                    <span>TUMBLE</span>
                    {Array.from({ length: tumbleChainLength }, (_, index) => {
                        const multiplier = index + 1
                        return <b key={`tumble-${multiplier}`} className={index === tumbleChainLength - 1 ? 'is-current' : ''}>×{multiplier}</b>
                    })}
                </div>
            )}
            {lastResult && !running && (lastResult.multiplier > 0 || gummyTumbleTotal > 0) && (() => {
                // Use the live rollup amount only while it's tracking THIS
                // result (matched by target); otherwise show the final total.
                const rollupActive = winRollup.target === lastResult.returnAmount && winRollup.amount < winRollup.target
                const shownWin = rollupActive ? winRollup.amount : lastResult.returnAmount
                const tier = winTier(lastResult.multiplier)
                const headline = lastResult.multiplier >= 50
                    ? 'MEGA WIN'
                    : lastResult.multiplier >= 8
                        ? 'BIG WIN'
                        : tier.label
                            ? tier.label.toUpperCase()
                            : (lastResult.winBreakdown?.some(win => win.kind === 'scatter') ? 'BONUS WIN' : 'LINE WIN')
                return (
                    <div
                        className={`slot-result-banner ${config.features?.darkWinOverlay ? 'dark' : ''} tier-${tier.id} ${rollupActive ? 'is-rolling' : ''}`}
                        role="status"
                        aria-live="polite"
                        aria-label={`Total paid return ${formatCredits(shownWin)}, ${lastResult.multiplier.toFixed(2)} times the bet`}
                        data-win-multiplier={lastResult.multiplier}
                        data-win-label={headline}
                        data-win-rollup={rollupActive ? 'active' : 'settled'}
                    >
                        <i className={`slot-win-tier slot-win-tier--headline ${tier.id === 'none' ? 'is-standard' : ''}`}>{headline}</i>
                        <span>Total paid return</span>
                        <strong>{formatCredits(shownWin)}</strong>
                        <em>{lastResult.multiplier.toFixed(2)}×</em>
                        {moneyTotal > 0 && <i className="result-money">Raw collection {moneyTotal.toFixed(2)}× · not a separate credit</i>}
                        {gummyTumbleTotal > 0 && !cascadeReplayActive && <i className="result-money">Raw tumble subtotal {gummyTumbleTotal.toFixed(2)}× · not GC</i>}
                    </div>
                )
            })()}
            {lastResult?.winBreakdown?.length > 0 && !running && (
                <div className="slot-win-breakdown" aria-label="Winning symbols and payouts" role="list">
                    {lastResult.winBreakdown.slice(0, 6).map((win, index) => (
                        <span className={`slot-win-breakdown-item kind-${win.kind || 'line'}`} key={`${win.lineIndex ?? index}-${win.symbolId || 'feature'}`} role="listitem" data-win-kind={win.kind || 'line'}>
                            <strong>{win.kind === 'scatter' ? 'Scatter' : win.kind === 'cluster' ? 'Cluster' : win.kind === 'ways' ? 'Ways' : win.kind === 'hold_and_spin' ? 'Hold & spin' : win.kind === 'duel' ? 'Duel' : 'Line'}</strong>
                            {win.symbolId && <small>{win.symbolId}</small>}
                            <em
                                title={`${Number(win.paidPayout ?? win.rawPayout ?? win.multiplier).toFixed(2)}× scaled multiplier`}
                                data-win-multiplier={win.paidPayout ?? win.rawPayout ?? win.multiplier}
                            >
                                {payoutBet > 0
                                    ? formatCredits(payoutBet * Number(win.paidPayout ?? win.rawPayout ?? win.multiplier))
                                    : `${Number(win.paidPayout ?? win.rawPayout ?? win.multiplier).toFixed(2)}×`}
                            </em>
                        </span>
                    ))}
                </div>
            )}
            {visibleFeatureEvents.length > 0 && (
                <div className="slot-feature-callouts" aria-live="polite">
                    {visibleFeatureEvents.map((event, index) => (
                        <span key={`${event.type}-${index}`} className={`slot-feature-callout type-${event.type}`}>
                            <em>{FEATURE_LABELS[event.type] || event.type}</em>
                            <strong>{event.label || (event.freeSpins ? `+${event.freeSpins} spins` : 'Feature hit')}</strong>
                        </span>
                    ))}
                </div>
            )}

            {lastResult?.featureEvents?.length > 0 && !running && (
                <div className="slot-feature-events">
                    {lastResult.featureEvents.map((event, index) => (
                        <span key={`${event.type}-${index}`}>
                            <strong>{FEATURE_LABELS[event.type] || event.type}</strong>
                            {event.label}
                        </span>
                    ))}
                </div>
            )}
            <div className="slot-stage-foot">
                {sparkline.points.length > 1 && (
                    <div className={`slot-bankroll-spark ${sparkline.net >= 0 ? 'pos' : 'neg'}`} title="Session net profit trail">
                        <svg viewBox="0 0 120 30" preserveAspectRatio="none" aria-hidden>
                            <line x1="0" y1={sparkline.zeroY} x2="120" y2={sparkline.zeroY} className="slot-spark-zero" />
                            <path d={sparkline.path} className="slot-spark-line" fill="none" />
                        </svg>
                        <div className="slot-bankroll-spark-meta">
                            <small>Session</small>
                            <strong>{sparkline.net >= 0 ? '+' : ''}{formatCredits(sparkline.net)}</strong>
                        </div>
                    </div>
                )}
                <RecentResultsStrip results={recentResults} mode="multiplier" />
            </div>
        </>
    )
}
