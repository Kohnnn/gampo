import { useCallback, useEffect, useState } from 'react'
import { getProvablyFair, getRecentRolls, maskSeed, setClientSeed } from '../../../utils/fairRng'

/** @typedef {{serverSeed?: string, clientSeed?: string, nonce?: number}} FairnessState */
/** @typedef {{id: string, gameId?: string, nonce: number, roll: number}} FairnessRoll */

/**
 * Cases roll via the synchronous lightweight hash (`hmacRollSync`), so this
 * is a deterministic seed+nonce ledger, not cryptographic verification.
 * @param {{refreshKey: number}} props
 */
export default function CaseFairnessPanel({ refreshKey }) {
    /** @type {[FairnessState | null, import('react').Dispatch<import('react').SetStateAction<FairnessState | null>>]} */
    const [state, setState] = useState(() => {
        try { return getProvablyFair() } catch { return null }
    })
    /** @type {[FairnessRoll[], import('react').Dispatch<import('react').SetStateAction<FairnessRoll[]>>]} */
    const [recent, setRecent] = useState(() => {
        try { return getRecentRolls() } catch { return [] }
    })
    const [seedDraft, setSeedDraft] = useState('')

    const refresh = useCallback(() => {
        try { setState(getProvablyFair()) } catch { /* ignore */ }
        try { setRecent(getRecentRolls()) } catch { /* ignore */ }
    }, [])

    useEffect(() => { refresh() }, [refresh, refreshKey])

    const applySeed = useCallback(() => {
        const next = setClientSeed(seedDraft)
        setSeedDraft('')
        setState(next)
        try { setRecent(getRecentRolls()) } catch { /* ignore */ }
    }, [seedDraft])

    const caseRolls = (recent || []).filter(roll => `${roll.gameId || ''}`.startsWith('cases')).slice(0, 6)

    return (
        <details className="cases-fairness" data-cases-fairness>
            <summary>
                <span>Fairness</span>
                <small>deterministic seed + nonce</small>
            </summary>
            <div className="cases-fairness-body">
                <p className="cases-fairness-note">
                    Each drop is derived from a server seed, your client seed, and an
                    incrementing nonce. Cases use a fast deterministic hash for the live
                    roll — the seeds and nonces below are reproducible, but this panel does
                    not perform cryptographic SHA-256 verification of these specific rolls.
                </p>
                <dl className="cases-fairness-grid">
                    <div>
                        <dt>Server seed (hashed)</dt>
                        <dd>{state?.serverSeed ? maskSeed(state.serverSeed) : '—'}</dd>
                    </div>
                    <div>
                        <dt>Current nonce</dt>
                        <dd>{Number.isFinite(state?.nonce) ? state?.nonce : '—'}</dd>
                    </div>
                </dl>
                <label className="cases-fairness-seed">
                    <span>Client seed</span>
                    <div>
                        <input
                            type="text"
                            value={seedDraft}
                            onChange={e => setSeedDraft(e.target.value)}
                            placeholder={state?.clientSeed || 'client seed'}
                            aria-label="Client seed"
                        />
                        <button type="button" onClick={applySeed} disabled={!seedDraft.trim()} aria-label="Set client seed">
                            Set
                        </button>
                    </div>
                    <em>Active: {state?.clientSeed || '—'}</em>
                </label>
                <div className="cases-fairness-rolls" aria-label="Recent case rolls">
                    <strong>Recent case rolls</strong>
                    {caseRolls.length === 0 ? (
                        <em>No case rolls yet</em>
                    ) : (
                        <ul>
                            {caseRolls.map(roll => (
                                <li key={roll.id}>
                                    <b>#{roll.nonce}</b>
                                    <span>{roll.gameId}</span>
                                    <code>{(Number(roll.roll) || 0).toFixed(6)}</code>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>
        </details>
    )
}
