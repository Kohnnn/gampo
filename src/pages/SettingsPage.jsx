import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Settings as SettingsIcon, Palette, Maximize2, Eye, Download, Upload, RotateCcw, Volume2, ShieldCheck, Zap, Sparkles, Film } from 'lucide-react'
import { useSettings } from '../hooks/useSettings'
import { useLocalSave } from '../hooks/useLocalSave'
import { useSessionGuard } from '../hooks/useSessionGuard'
import { useOnboarding } from '../hooks/useOnboarding'
import { useReduceMotion } from '../components/fx'
import { useCredits } from '../context/CreditContext'
import { getProvablyFair, maskSeed, rotateSeeds, setClientSeed } from '../utils/fairRng'
import { formatCredits } from '../utils/simulationMath'
import { useFunMode } from '../utils/funMode'
import AudioSettings from '../components/AudioSettings'
import '../styles/settings.css'

const settingsPolishCss = `
.settings-page[data-polish="aaa"] { max-width: 980px; gap: 18px; }
.settings-page[data-polish="aaa"] .settings-hero,
.settings-page[data-polish="aaa"] .settings-card { border-color: rgba(123, 183, 215, .2); background: linear-gradient(145deg, rgba(17, 36, 51, .96), rgba(7, 17, 27, .94)); box-shadow: 0 14px 36px rgba(0, 0, 0, .2), inset 0 1px rgba(255, 255, 255, .04); }
.settings-page[data-polish="aaa"] .settings-hero { background: radial-gradient(circle at 88% 0%, color-mix(in srgb, var(--accent, #00e701), transparent 90%), transparent 48%), linear-gradient(145deg, rgba(13, 30, 43, .98), rgba(18, 38, 53, .94)); }
.settings-page[data-polish="aaa"] .settings-kicker { padding: 5px 9px; border: 1px solid color-mix(in srgb, var(--accent, #00e701), transparent 65%); border-radius: 999px; background: color-mix(in srgb, var(--accent, #00e701), transparent 90%); }
.settings-page[data-polish="aaa"] .settings-card { min-width: 0; }
.settings-page[data-polish="aaa"] .settings-card h2 { letter-spacing: .01em; }
.settings-page[data-polish="aaa"] .settings-switch { min-width: 0; padding: 6px 0; }
.settings-page[data-polish="aaa"] .settings-switch-label { min-width: 0; }
.settings-page[data-polish="aaa"] .settings-switch-label small { line-height: 1.4; }
.settings-page[data-polish="aaa"] .settings-audio-row { padding: 7px 8px; border: 1px solid rgba(255,255,255,.06); border-radius: 10px; background: rgba(0,0,0,.18); }
.settings-credit-balance { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 13px 14px; border: 1px solid color-mix(in srgb, var(--accent, #00e701), transparent 72%); border-radius: 12px; background: rgba(0, 0, 0, .24); }
.settings-credit-balance span { color: var(--text-muted, #909cb0); font-size: 11px; font-weight: 900; letter-spacing: .06em; text-transform: uppercase; }
.settings-credit-balance strong { color: var(--accent-green, #00e701); font-size: 24px; font-weight: 950; font-variant-numeric: tabular-nums; }
.settings-seed-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
.settings-seed-value { min-width: 0; padding: 10px 12px; border: 1px solid rgba(255,255,255,.09); border-radius: 10px; background: rgba(0,0,0,.24); }
.settings-seed-value span { display: block; color: var(--text-muted, #909cb0); font-size: 10px; font-weight: 900; letter-spacing: .06em; text-transform: uppercase; }
.settings-seed-value code { display: block; margin-top: 5px; overflow: hidden; color: var(--text-primary, #fff); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.settings-seed-input { width: 100%; min-width: 0; min-height: 40px; box-sizing: border-box; padding: 0 12px; border: 1px solid rgba(255,255,255,.12); border-radius: 10px; background: rgba(0,0,0,.3); color: var(--text-primary, #fff); font: 800 13px ui-monospace, SFMono-Regular, Menlo, monospace; }
.settings-seed-input:focus-visible { outline: 2px solid var(--accent, #00e701); outline-offset: 2px; }
.settings-page[data-polish="aaa"] .settings-danger { color: var(--accent-red, #ff5562); }
.settings-page[data-polish="aaa"] .settings-danger:hover { color: #fff; }
.settings-page[data-polish="aaa"] .settings-btn:hover { border-color: color-mix(in srgb, var(--accent, #00e701), transparent 45%); transform: translateY(-1px); }
@media (max-width: 600px) { .settings-seed-grid { grid-template-columns: 1fr; } .settings-credit-balance strong { font-size: 21px; } .settings-page[data-polish="aaa"] .settings-hero, .settings-page[data-polish="aaa"] .settings-card { padding: 15px; } }
`

export default function SettingsPage() {
    const settings = useSettings()
    const credits = useCredits()
    const { exportSave, importSave } = useLocalSave()
    const guard = useSessionGuard()
    const onboarding = useOnboarding()
    const [, setReduceMotionFx] = useReduceMotion()
    const [, setFunMode, funModeState] = useFunMode()
    const fileRef = useRef(null)
    const [notice, setNotice] = useState(null)
    const [fairness, setFairness] = useState(() => getProvablyFair())
    const [clientSeedDraft, setClientSeedDraft] = useState(() => getProvablyFair().clientSeed)

    const onReduceMotion = (value) => {
        settings.setReduceMotion(value) // persists in gampo_settings_v1 + applies class
        setReduceMotionFx(value)          // keep the legacy fx hook key in sync
    }

    const onExport = () => {
        try {
            const json = exportSave()
            const count = JSON.parse(json).keyCount
            setNotice({ tone: 'ok', text: `Exported ${count} saved items to a JSON file.` })
        } catch (err) {
            setNotice({ tone: 'err', text: err.message || 'Could not export your save.' })
        }
    }

    const onPickFile = () => fileRef.current?.click()

    const onSaveClientSeed = () => {
        const next = setClientSeed(clientSeedDraft)
        setFairness(next)
        setClientSeedDraft(next.clientSeed)
        setNotice({ tone: 'ok', text: 'Client seed saved for future local rolls.' })
    }

    const onRotateSeeds = () => {
        const next = rotateSeeds(clientSeedDraft)
        setFairness(next)
        setClientSeedDraft(next.clientSeed)
        setNotice({ tone: 'ok', text: 'Fairness seeds rotated. The previous server seed remains available for review.' })
    }

    const onFile = async (e) => {
        const file = e.target.files?.[0]
        if (!file) return
        try {
            const result = await importSave(file, {
                reload: false,
                confirmRemoval: (removedKeys, addedKeys) => window.confirm(`Replace saved data?\nRemoved keys: ${removedKeys.join(', ') || '(none)'}\nAdded keys: ${addedKeys.join(', ') || '(none)'}`),
            })
            if (result.declined) {
                setNotice({ tone: 'ok', text: 'Import cancelled. Your save was not changed.' })
                return
            }
            setNotice({ tone: 'ok', text: `Restored ${result.restored} items. Reloading…` })
            setTimeout(() => { if (typeof window !== 'undefined') window.location.reload() }, 900)
        } catch (err) {
            setNotice({ tone: 'err', text: err.message || 'Could not import that file.' })
        } finally {
            e.target.value = ''
        }
    }

    return (
        <div className="settings-page" data-ux-surface="stage" data-polish="aaa">
            <style>{settingsPolishCss}</style>
            <section className="settings-hero" data-ux-surface="stage">
                <span className="settings-kicker"><SettingsIcon size={18} /> Settings</span>
                <h1>Audio, gameplay, appearance &amp; save data</h1>
                <p>Tune sound, Fun Mode, the look, accessibility, and back up your local progress. Everything stays on this device.</p>
                <div className="settings-hero-actions">
                    <button type="button" className="settings-btn primary" onClick={onExport} data-ux-primary-action>
                        <Download size={15} /> Export save
                    </button>
                    <button type="button" className="settings-btn" onClick={onPickFile}>
                        <Upload size={15} /> Import
                    </button>
                </div>
            </section>

            <div className="settings-sections">
                <section className="settings-card" data-ux-surface="controls">
                    <h2><Palette size={16} /> Accent theme</h2>
                    <p className="settings-help">Recolours buttons and highlights across the app.</p>
                    <div className="settings-accents" role="radiogroup" aria-label="Accent theme">
                        {settings.accentThemes.map(t => (
                            <button
                                key={t.id}
                                type="button"
                                role="radio"
                                aria-checked={settings.accent === t.id}
                                className={`settings-accent ${settings.accent === t.id ? 'active' : ''}`}
                                style={{ '--swatch': t.value }}
                                onClick={() => settings.setAccent(t.id)}
                            >
                                <span className="settings-accent-dot" />
                                <span>{t.name}</span>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="settings-card" data-ux-surface="controls">
                    <h2><Sparkles size={16} /> Practice credits</h2>
                    <p className="settings-help">Manage the local learning balance used by the practice tables. These credits are synthetic and stay on this device.</p>
                    <div className="settings-credit-balance">
                        <span>Current balance</span>
                        <strong>{formatCredits(credits.balance)}</strong>
                    </div>
                    <div className="settings-actions">
                        <button type="button" className="settings-btn" onClick={() => { credits.grantPracticeCredits(100); setNotice({ tone: 'ok', text: 'Added 100 practice credits.' }) }}>Add 100 credits</button>
                        <button
                            type="button"
                            className="settings-reset settings-danger"
                            onClick={() => {
                                if (window.confirm('Reset your practice balance to the starter amount?')) {
                                    credits.resetBalance()
                                    setNotice({ tone: 'ok', text: 'Practice credits reset to the starter balance.' })
                                }
                            }}
                        >
                            <RotateCcw size={13} /> Reset to starter balance
                        </button>
                    </div>
                </section>

                <section className="settings-card" data-ux-surface="controls">
                    <h2><ShieldCheck size={16} /> Fairness seeds</h2>
                    <p className="settings-help">Inspect and rotate the browser-local seed pair used to make practice rolls reproducible. This is an educational control, not a server guarantee.</p>
                    <div className="settings-seed-grid">
                        <div className="settings-seed-value"><span>Active server seed</span><code>{maskSeed(fairness.serverSeed)}</code></div>
                        <div className="settings-seed-value"><span>Previous server seed</span><code>{fairness.previousServerSeed ? maskSeed(fairness.previousServerSeed) : 'None yet'}</code></div>
                    </div>
                    <label className="settings-field">
                        <span>Client seed</span>
                        <input className="settings-seed-input" value={clientSeedDraft} onChange={e => setClientSeedDraft(e.target.value)} aria-label="Client seed" />
                    </label>
                    <div className="settings-actions">
                        <button type="button" className="settings-btn" onClick={onSaveClientSeed}>Save client seed</button>
                        <button type="button" className="settings-btn primary" onClick={onRotateSeeds}>Rotate seeds</button>
                    </div>
                    <p className="settings-help">Nonce {fairness.nonce}. Rotating reveals the previous seed in the local fairness drawer.</p>
                </section>

                <section className="settings-card" data-ux-surface="controls">
                    <h2><Maximize2 size={16} /> Density</h2>
                    <p className="settings-help">Compact tightens spacing — handy on small screens.</p>
                    <div className="settings-toggle-group" role="radiogroup" aria-label="UI density">
                        {settings.densities.map(d => (
                            <button
                                key={d.id}
                                type="button"
                                role="radio"
                                aria-checked={settings.density === d.id}
                                className={`settings-seg ${settings.density === d.id ? 'active' : ''}`}
                                onClick={() => settings.setDensity(d.id)}
                            >
                                <strong>{d.name}</strong>
                                <small>{d.detail}</small>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="settings-card" data-ux-surface="controls">
                    <h2><Eye size={16} /> Accessibility</h2>
                    <label className="settings-switch">
                        <input
                            type="checkbox"
                            checked={settings.reduceMotion}
                            onChange={e => onReduceMotion(e.target.checked)}
                        />
                        <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
                        <span className="settings-switch-label">
                            <strong>Reduce motion</strong>
                            <small>Disables non-essential animations, particles, and screen shake.</small>
                        </span>
                    </label>
                    <label className="settings-switch">
                        <input
                            type="checkbox"
                            checked={settings.haptics}
                            onChange={e => settings.setHaptics(e.target.checked)}
                        />
                        <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
                        <span className="settings-switch-label">
                            <strong>Haptics</strong>
                            <small>Vibration feedback on supported mobile devices. Off when reduce motion is on.</small>
                        </span>
                    </label>
                    <label className="settings-switch">
                        <input
                            type="checkbox"
                            checked={settings.animations}
                            onChange={e => settings.setAnimations(e.target.checked)}
                        />
                        <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
                        <span className="settings-switch-label">
                            <strong><Film size={13} style={{ verticalAlign: '-2px' }} /> Animations</strong>
                            <small>Master switch for decorative animations and looping effects. Independent of reduce motion.</small>
                        </span>
                    </label>
                    <p className="settings-help">
                        <Volume2 size={13} style={{ verticalAlign: '-2px' }} /> Audio, Fun Mode &amp; gameplay toggles are grouped below.
                    </p>
                    <button
                        type="button"
                        className="settings-reset"
                        onClick={() => { onboarding.resetOnboarding(); setNotice({ tone: 'ok', text: 'Welcome intro will show on your next page load.' }) }}
                    >
                        <RotateCcw size={13} /> Replay welcome intro
                    </button>
                </section>

                <section className="settings-card" data-ux-surface="controls">
                    <h2><Zap size={16} /> Gameplay</h2>
                    <label className="settings-switch">
                        <input
                            type="checkbox"
                            checked={settings.quickSpin}
                            onChange={e => settings.setQuickSpin(e.target.checked)}
                        />
                        <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
                        <span className="settings-switch-label">
                            <strong>Quick spin</strong>
                            <small>Faster spins/rounds by default (slots open in turbo). You can still change speed per game.</small>
                        </span>
                    </label>
                    <div className="settings-mode-field">
                        <span className="settings-switch-label">
                            <strong><Sparkles size={13} style={{ verticalAlign: '-2px' }} /> Play personality</strong>
                            <small>Fun is the default free-play luck boost. Story keeps standard odds with richer flavour. Serious keeps the plainest experience.</small>
                        </span>
                        <div className="settings-mode-segment" role="radiogroup" aria-label="Play personality">
                            {[
                                ['fun', 'Fun'],
                                ['story', 'Story'],
                                ['serious', 'Serious'],
                            ].map(([value, label]) => (
                                <button
                                    key={value}
                                    type="button"
                                    role="radio"
                                    aria-checked={funModeState === value}
                                    className={funModeState === value ? 'is-active' : ''}
                                    onClick={() => setFunMode(value)}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>
                </section>

                <AudioSettings />

                <section className="settings-card" data-ux-surface="controls">
                    <h2><ShieldCheck size={16} /> Responsible play (optional)</h2>
                    <p className="settings-help">
                        Set limits for a play session. These are responsible-play nudges — virtual balance
                        only, nothing is ever blocked. A gentle banner appears when you approach a limit
                        or start chasing losses.
                    </p>
                    <label className="settings-switch">
                        <input
                            type="checkbox"
                            checked={guard.limits.enabled}
                            onChange={e => guard.setSessionLimits({ enabled: e.target.checked })}
                        />
                        <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
                        <span className="settings-switch-label">
                            <strong>Enable session limits</strong>
                            <small>Track loss, budget, rounds, and time for the current sitting.</small>
                        </span>
                    </label>
                    {guard.limits.enabled && (
                        <div className="settings-limit-grid">
                            <label className="settings-field">
                                <span>Loss limit (GC)</span>
                                <input type="number" min="0" value={guard.limits.lossLimit} onChange={e => guard.setSessionLimits({ lossLimit: e.target.value })} placeholder="0 = off" />
                            </label>
                            <label className="settings-field">
                                <span>Wager budget (GC)</span>
                                <input type="number" min="0" value={guard.limits.wagerLimit} onChange={e => guard.setSessionLimits({ wagerLimit: e.target.value })} placeholder="0 = off" />
                            </label>
                            <label className="settings-field">
                                <span>Round limit</span>
                                <input type="number" min="0" value={guard.limits.roundLimit} onChange={e => guard.setSessionLimits({ roundLimit: e.target.value })} placeholder="0 = off" />
                            </label>
                            <label className="settings-field">
                                <span>Time limit (min)</span>
                                <input type="number" min="0" value={guard.limits.minutesLimit} onChange={e => guard.setSessionLimits({ minutesLimit: e.target.value })} placeholder="0 = off" />
                            </label>
                        </div>
                    )}
                    {guard.limits.enabled && (
                        <button type="button" className="settings-reset settings-danger" onClick={() => guard.resetSessionGuard()}>
                            <RotateCcw size={13} /> Reset this session's counters
                        </button>
                    )}
                </section>

                <section className="settings-card" data-ux-surface="controls">
                    <h2><Download size={16} /> Save data</h2>
                    <p className="settings-help">
                        No account needed. Export your progress (credits, XP, achievements,
                        collections, settings) to a file, and import it on any device or browser.
                    </p>
                    <div className="settings-actions">
                        <button type="button" className="settings-btn primary" onClick={onExport}>
                            <Download size={15} /> Export save file
                        </button>
                        <button type="button" className="settings-btn" onClick={onPickFile}>
                            <Upload size={15} /> Import save file
                        </button>
                        <input
                            ref={fileRef}
                            type="file"
                            accept="application/json,.json"
                            onChange={onFile}
                            style={{ display: 'none' }}
                            aria-hidden="true"
                            tabIndex={-1}
                        />
                    </div>
                    {notice && (
                        <p className={`settings-notice ${notice.tone}`} role="status">{notice.text}</p>
                    )}
                    <button
                        type="button"
                        className="settings-reset settings-danger"
                        onClick={() => { settings.resetSettings(); setReduceMotionFx(false); setNotice({ tone: 'ok', text: 'Display settings reset to defaults.' }) }}
                    >
                        <RotateCcw size={13} /> Reset display settings
                    </button>
                </section>
            </div>

            <footer className="settings-foot">
                <Link to="/">← Back to lobby</Link>
            </footer>
        </div>
    )
}
