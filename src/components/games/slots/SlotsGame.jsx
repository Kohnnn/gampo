import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Gauge, Info, Maximize2, Minimize2, Play, RotateCcw, Sparkles, Ticket } from 'lucide-react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useBgm } from '../../../audio/useBgm'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import {
    BigWinOverlay,
    GameShell,
    HistoryDrawer,
    StatsOverlay,
    useGameSession,
} from '../primitives'
import EducationPanel from '../../EducationPanel'
import { claimEscape, overlayOwnsEscape } from '../../../utils/escapeClaims'
import { useIsMobileViewport } from '../../../hooks/useIsMobileViewport'
import useNativeDialog from '../primitives/useNativeDialog'
import { recordFeatureEvent } from '../../../hooks/useProgress'
import { useSettings } from '../../../hooks/useSettings'
import { FEEDBACK_EVENTS, playFeedback } from '../../../utils/gameFeedback'
import { isFunMode, useFunMode, FUN_PAYOUT_BOOST } from '../../../utils/funMode'
import { haptic } from '../../../utils/haptics'
import { hasVisibleDialog, isInteractiveHotkeyTarget } from '../primitives/HotkeyHelp'
import {
    SLOT_TEMPLATES,
    getBuyTiers,
    getCellPositions,
    getColumnRows,
    getSlotTemplate,
    getSlotCabinetAtmosphere,
    getSlotMechanicTags,
    makeInitialGrid,
    randomVisualSymbol,
    resolveSlotSpin,
} from './slotFactory'
import { resolveImage } from '../../../utils/assetPaths'
import {
    SLOT_RETRIGGER_FLY_MS,
    buildCascadeLadderSteps,
    buildCascadeTraceCells,
    buildHoldTileStates,
    buildRetriggerFlyers,
    buildSlotFeatureDemoState,
    buildSlotAnticipationTiming,
    buildSlotStopSchedule,
    buildCascadeTimeline,
    cascadeTimelineDurationMs,
    createSlotMotionController,
    getSlotReelSpinDurationMs,
    getSlotTickerIntervalMs,
    sumCascadeStepPayouts,
} from './slotsMotion'
import { getBonusCinematic, BONUS_CINEMATIC_MS } from './slotBonusCinematics'
import { winTier, SLOT_BIG_WIN_THRESHOLD, getSlotRtpDisclosure, rollupDurationMs, rollupFrame } from './slotWinPresentation'
import { describePaylines } from './slotPaylines'
import { createOutcomeQueue, validateFreeSpinSession } from './slotQaSeam'
import { buildSparkline } from './slotSparkline'
import { applyFreeSpinAward, getAutoplayStopReason } from './slotAccounting'
import FeatureContractBody from './SlotFeatureContract'
import { SlotMobileBetSheet, renderSlotMobileDock, SlotMobilePaytable, SlotStageControls, SpinModeControl } from './SlotControls'
import { renderSlotAutoplayDialog, renderSlotAutoplayPill } from './SlotAutoplay'
import { renderSlotBonusBuy, renderSlotBonusPicker } from './SlotBonusBuy'
import { renderSlotBonusEnd, renderSlotStageEffects, SlotCascadeReplay } from './SlotStageEffects'
import { renderSlotReels } from './SlotReels'
import { renderSlotHud } from './SlotHud'
import { autoplayLimitMessage, getAutoplayStopChips } from './slotAutoplayPresentation'
import { evaluationLabel, getCascadeReplaySubtotal, getVisibleFeatureEvents } from './slotFeaturePresentation'
import { getSlotDisplayGrid, getWildColumns } from './slotReelPresentation'
import { resolveBonusChoice } from './slotBonusPicker.js'
import './slots.css'

// Dev-only QA outcome queue. Module-level so the browser probe gets one stable
// handle regardless of which template is mounted, and so performSpin can read
// it without taking a useCallback dependency.
//
// The ternary is deliberate. Writing `createOutcomeQueue()` unconditionally
// would keep the identifier referenced, so the import — and therefore
// slotQaSeam.js — would survive tree-shaking into production. Behind
// `import.meta.env.DEV` Vite folds this to `null`, createOutcomeQueue becomes
// unreferenced, and the whole module drops out. scripts/qaSeamAbsence.mjs
// asserts that against real build output rather than trusting this comment.
const qaOutcomeQueue = import.meta.env.DEV ? createOutcomeQueue() : null

const AUTOPLAY_COUNT_COMPLETE = 'selected round count completed.'

const MOBILE_BET_BACKDROP_SELECTOR = '.slot-mobile-bet-sheet-backdrop'
const MOBILE_PAYTABLE_BACKDROP_SELECTOR = '.slot-mobile-info-backdrop'

// Check the paytable backdrop, not its inner dialog: the backdrop owns the CSS breakpoint.
// Role-only toolbar popovers (including the volume mixer) do not block manual play.
const MANUAL_SPIN_BLOCKING_DIALOG_SELECTOR = [
    MOBILE_BET_BACKDROP_SELECTOR,
    MOBILE_PAYTABLE_BACKDROP_SELECTOR,
    '.slot-buy-modal',
    '.slot-bonus-picker-modal',
    '[aria-modal="true"]:not(.slot-mobile-info-sheet)',
    'dialog[open]',
].join(', ')

export default function SlotsGame({ initialTemplateId } = {}) {
    const definition = findGameDefinition('slots')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const slotSfx = useSfx('slots')
    const { reduceMotion, animations, quickSpin, haptics } = useSettings()
    const [funActive, , mode] = useFunMode()
    const modeLabel = funActive ? 'Fun' : mode === 'story' ? 'Story' : 'Serious'
    // "Fast bonus": reduced-motion players skip the full bonus-entry cinematic.
    const bonusCineMs = reduceMotion ? 450 : BONUS_CINEMATIC_MS
    const session = useGameSession('slots')
    const feedback = useCallback((event, options = {}) => playFeedback(event, {
        sfx: slotSfx,
        haptic,
        hapticsEnabled: haptics,
        ...options,
    }), [haptics, slotSfx])

    // Deep links are useful when reviewing a specific cabinet. The route-level
    // `initialTemplateId` still wins when a template route is mounted, while
    // `/slots?template=...` and `/slots?game=...` select the same template when
    // the generic slots route is used.
    const queryTemplateId = useMemo(() => {
        if (typeof window === 'undefined') return null
        const params = new URLSearchParams(window.location?.search || '')
        return params.get('template') || params.get('game') || null
    }, [])
    const startId = useMemo(() => {
        const requestedId = initialTemplateId || queryTemplateId
        if (requestedId && SLOT_TEMPLATES.some(t => t.id === requestedId)) return requestedId
        return SLOT_TEMPLATES[0].id
    }, [initialTemplateId, queryTemplateId])
    const startTemplate = useMemo(() => getSlotTemplate(startId), [startId])

    const [templateId, setTemplateId] = useState(startId)
    const config = useMemo(() => getSlotTemplate(templateId), [templateId])
    const cabinetAtmosphere = useMemo(() => config.cabinetAtmosphere || getSlotCabinetAtmosphere(config), [config])
    const rtpDisclosure = useMemo(() => getSlotRtpDisclosure(config, funActive), [config, funActive])
    const educationDefinition = useMemo(() => ({ ...definition, name: config.title, volatility: config.volatility, rtp: rtpDisclosure.rtp, houseEdge: 1 - rtpDisclosure.rtp }), [config, definition, rtpDisclosure])
    useEffect(() => {
        setTemplateId(current => current === startId ? current : startId)
    }, [startId])

    // Wave 29 + Wave 32: per-skin BGM. The actual `useBgm()` call is deferred
    // until after `freeSpinSession` is declared so we can swap between
    // `idle` and `bonus` loops when the bonus is live.
    const cellPositions = useMemo(() => getCellPositions(config), [config])
    const [betAmount, setBetAmount] = useState(5)
    const [anteEnabled, setAnteEnabled] = useState(false)
    const [bonusChoiceId, setBonusChoiceId] = useState(null)
    // A triggered bonus can open the picker after the triggering spin settles.
    // Keep the awarded amount so the selected option can replace the default
    // free-spin count before the player starts spending the session.
    const [pendingBonusAward, setPendingBonusAward] = useState(null)
    const [showBonusPicker, setShowBonusPicker] = useState(false)
    const [grid, setGrid] = useState(() => makeInitialGrid(startTemplate))
    const [running, setRunning] = useState(false)
    const [spinPhase, setSpinPhase] = useState('idle')
    const [stoppedCols, setStoppedCols] = useState(startTemplate.layout.cols)
    const [winningCells, setWinningCells] = useState([])
    // Wave 36 P4: hold-and-respin — columns the player has locked for the next spin.
    const [lockedCols, setLockedCols] = useState(new Set())
    // Cells currently mid-pop during a cascade tumble replay (visual only).
    const [cascadePopCells, setCascadePopCells] = useState([])
    // Active step in the cascade timeline replay (drives the per-step
    // multiplier pulse + per-step payout running total). -1 = no cascade
    // currently replaying. Reset to -1 whenever a new spin starts or the
    // cascade timeline ends (see useEffect below).
    const [cascadeStepIndex, setCascadeStepIndex] = useState(-1)
    // True while a multi-frame cascade timeline is animating. Slam-stop and
    // Space-to-skip become no-ops for the duration so the timeline can finish
    // cleanly. The timeline sets this to true when it queues its first frame
    // and back to false when its final frame lands.
    const cascadeReplayRef = useRef(false)
    // Synchronous spin re-entrancy lock. `running` is React state and only
    // flips true a render later, so two performSpin() calls dispatched in the
    // same tick (Space + button, autoplay tick + manual) both read running ===
    // false and each resolve a spin — double-resolving and double-awarding free
    // spins. This ref is set true synchronously at the top of performSpin and
    // released in finishRound / resetSlotTemplate, closing that window.
    const spinLockRef = useRef(false)
    // Monotonic spin id + last-settled id. Belt-and-suspenders idempotency so a
    // given resolved spin can never be settled (and awarded) twice.
    const spinSeqRef = useRef(0)
    const settledSpinIdRef = useRef(0)
    const [lastResult, setLastResult] = useState(null)
    // Spin resolve mode: 'normal' (full animation), 'turbo' (sped-up reels),
    // 'instant' (no reel animation — result lands immediately). Distinct from
    // slam-stop, which interrupts an in-flight animated spin. `turbo`/`instant`
    // are derived so the existing speed branches read unchanged.
    const [spinMode, setSpinMode] = useState(quickSpin ? 'turbo' : 'normal')
    const turbo = spinMode === 'turbo' || spinMode === 'instant'
    const instant = spinMode === 'instant'
    // Graduated win-tier rollup: count-up of the banner total for nice/good/
    // great (and bigger) tiers. `{ amount }` is the live displayed value.
    const [winRollup, setWinRollup] = useState({ trigger: 0, amount: 0, target: 0, tierId: 'none' })
    const [bonusBuyTierId, setBonusBuyTierId] = useState(null)
    const [showBuyModal, setShowBuyModal] = useState(false)
    const [freeSpins, setFreeSpins] = useState(0)
    const [coinMeter, setCoinMeter] = useState(0)
    const [showIntro, setShowIntro] = useState(Boolean(startTemplate.features?.introOverlay))
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [showAutoplayDrawer, setShowAutoplayDrawer] = useState(false)
    const autoplayOpenerRef = useRef(null)
    const toggleAutoplay = useCallback(event => {
        autoplayOpenerRef.current = event.currentTarget
        setShowAutoplayDrawer(value => !value)
    }, [])
    const closeAutoplay = useCallback(() => setShowAutoplayDrawer(false), [])
    const autoplayDialogRef = useNativeDialog(showAutoplayDrawer && !running, closeAutoplay, autoplayOpenerRef)
    const [autoplayCount, setAutoplayCount] = useState(10)
    const [autoplayRetry, setAutoplayRetry] = useState(0)
    const [autoplayInfinite, setAutoplayInfinite] = useState(false)
    const [autoplayActive, setAutoplayActive] = useState(false)
    const [autoplayRemaining, setAutoplayRemaining] = useState(0)
    const [autoplayStopMessage, setAutoplayStopMessage] = useState(null)
    const [advancedStops, setAdvancedStops] = useState({
        stopOnFeature: false,
        stopOnBigWin: false,
        bigWinThreshold: 10,
        stopOnLoss: false,
        lossPercent: 25,
        stopOnGain: false,
        gainPercent: 50,
        // Absolute currency caps (SessionGuard-style): stop once cumulative net
        // loss/gain since autoplay start crosses the cap, or a single spin's
        // profit exceeds the single-win cap. 0/blank = disabled.
        stopOnLossAbs: false,
        lossAbs: 100,
        stopOnGainAbs: false,
        gainAbs: 200,
        stopOnSingleWin: false,
        singleWinAbs: 250,
    })
    const [anticipating, setAnticipating] = useState(false)
    const [anticipationScatters, setAnticipationScatters] = useState({ have: 0, need: 0 })
    const [mysteryReveal, setMysteryReveal] = useState(null)
    useEffect(() => {
        if (!mysteryReveal) return undefined
        const timer = window.setTimeout(() => setMysteryReveal(null), reduceMotion || !animations ? 450 : 1500)
        return () => window.clearTimeout(timer)
    }, [mysteryReveal, reduceMotion, animations])
    const [persistentMultiplier, setPersistentMultiplier] = useState(0)
    const [persistRamp, setPersistRamp] = useState(false)
    const [eventFlash, setEventFlash] = useState(null)
    const [bonusCine, setBonusCine] = useState(null)
    const [nearMiss, setNearMiss] = useState(null)
    // S-anim: transient announce banner for the new base-game features
    // (multiplier orbs, wild multiplier, random wilds). { trigger, label, kind }.
    const [featureAnnounce, setFeatureAnnounce] = useState(null)
    // S-anim: coin-shower particle burst keyed by trigger; rendered on big wins.
    const [coinShower, setCoinShower] = useState(null)
    const [showInfo, setShowInfo] = useState(false)
    // a11y: polite live-region message announcing the latest spin outcome
    // (win tier + multiplier, or "No win").
    const [liveAnnounce, setLiveAnnounce] = useState('')
    const [showMobileBet, setShowMobileBet] = useState(false)
    const isMobile = useIsMobileViewport()
    // Mobile-only: full paytable / feature-contract bottom-sheet modal. On
    // desktop the same content lives inline in the panel (showInfo); on phones
    // that panel reflows off-screen behind the dock, so we surface it as a
    // proper dismissible overlay instead.
    const [showMobileInfo, setShowMobileInfo] = useState(false)
    // Dismiss on desktop instead of restoring a stale sheet on return to mobile.
    if (!isMobile && showMobileInfo) setShowMobileInfo(false)
    const mobileInfoVisible = isMobile && showMobileInfo
    const [showPaylines, setShowPaylines] = useState(false)
    const [dockPortal, setDockPortal] = useState(null)
    useEffect(() => { setDockPortal(document.body) }, [])
    const mobileInfoSheetRef = useRef(null)
    const bonusPickerRef = useRef(null)
    // Wave 9: sticky wild lock during free-spin sessions and feature cinematics
    const [stickyWilds, setStickyWilds] = useState([])
    const [wheelReveal, setWheelReveal] = useState(null)
    const [holdReveal, setHoldReveal] = useState(null)
    const [retriggerFlyers, setRetriggerFlyers] = useState([])
    const [retriggerPop, setRetriggerPop] = useState(null) // { trigger, amount } celebratory retrigger banner
    const [slotAssetsReady, setSlotAssetsReady] = useState(false)
    // Wave 10: free-spin session tracking
    const [freeSpinSession, setFreeSpinSession] = useState(null) // { totalAwarded, played, totalWin, baseBet }
    const [bonusEndBanner, setBonusEndBanner] = useState(null) // { trigger, totalWin, played }

    // Wave 32 follow-up: switch BGM track based on bonus state.
    const bgmMode = (freeSpinSession || freeSpins > 0) ? 'bonus' : 'idle'
    useBgm(config.skin, bgmMode)

    const motion = useRef(null)
    if (!motion.current) motion.current = createSlotMotionController()
    const stoppedColsRef = useRef(startTemplate.layout.cols)
    const lockedColsRef = useRef(new Set())
    // Slam-stop: holds the in-flight round so a second tap can resolve it now.
    const pendingFinishRef = useRef(null)
    const autoplayBaselineRef = useRef(null)
    const autoplayRunRef = useRef(null)
    const autoplayRemainingRef = useRef(0)
    const autoplayInfiniteRef = useRef(false)
    const autoplayPendingRef = useRef(false)
    // Autoplay's inter-spin gap runs on its OWN timer, not the animation
    // controller. clearTimers() cancels motion.current every spin/slam-stop/
    // template-switch; if the queued next-autoplay spin lived there, a spin tap
    // during the 220ms gap would silently drop it and wedge autoplay (pending
    // stuck true, effect early-returns forever). This timer is only cleared on
    // stopAutoplay / reset / unmount.
    const autoplayTimerRef = useRef(null)
    const stopsRef = useRef(advancedStops)
    const buyTierIdRef = useRef(null)
    const persistentMultiplierRef = useRef(0)
    const reelFrameRef = useRef(null)
    const stageRef = useRef(null)
    const fullscreenReturnRef = useRef(null)
    const [stageFullscreen, setStageFullscreen] = useState(false)
    const fullscreenAvailable = typeof document !== 'undefined' && document.fullscreenEnabled

    useEffect(() => {
        const syncFullscreen = () => {
            const active = document.fullscreenElement === stageRef.current
            setStageFullscreen(active)
            if (active) stageRef.current?.querySelector('[data-slot-fullscreen]')?.focus({ preventScroll: true })
            else if (fullscreenReturnRef.current) {
                fullscreenReturnRef.current.focus({ preventScroll: true })
                fullscreenReturnRef.current = null
            }
        }
        document.addEventListener('fullscreenchange', syncFullscreen)
        return () => document.removeEventListener('fullscreenchange', syncFullscreen)
    }, [stageRef])

    const toggleStageFullscreen = useCallback(async () => {
        try {
            if (document.fullscreenElement === stageRef.current) await document.exitFullscreen()
            else {
                fullscreenReturnRef.current = document.activeElement
                await stageRef.current.requestFullscreen()
            }
        } catch {
            fullscreenReturnRef.current = null
            showToast('error', 'Fullscreen unavailable', 'Use your browser fullscreen permission to enlarge the reels.')
        }
    }, [showToast])

    useEffect(() => {
        if (!stageFullscreen) return undefined
        const onKeyDown = event => {
            if (event.key !== 'Escape' || event.defaultPrevented || document.fullscreenElement !== stageRef.current) return
            if (overlayOwnsEscape() || showAutoplayDrawer || showBuyModal || event.target.closest?.('dialog, [role="dialog"]')) return
            event.preventDefault()
            event.stopPropagation()
            void toggleStageFullscreen()
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [stageFullscreen, showAutoplayDrawer, showBuyModal, toggleStageFullscreen])
    const templateResetRef = useRef(startTemplate.id)
    // Mirror turbo into a ref so finishRound (a stable callback) can read the
    // current spin speed when building the cascade tumble timeline.
    const turboRef = useRef(false)
    // rAF handle + start timestamp for the win-tier rollup count-up.
    const rollupRafRef = useRef(null)

    useEffect(() => { stopsRef.current = advancedStops }, [advancedStops])
    useEffect(() => { buyTierIdRef.current = bonusBuyTierId }, [bonusBuyTierId])
    useEffect(() => { persistentMultiplierRef.current = persistentMultiplier }, [persistentMultiplier])
    useEffect(() => { turboRef.current = turbo }, [turbo])
    useEffect(() => { lockedColsRef.current = lockedCols }, [lockedCols])

    // Wave 10: when the free-spin counter drops to 0 mid-session, emit the end banner
    // and reset the session. This fires after finishRound has decremented freeSpins.
    useEffect(() => {
        if (freeSpins === 0 && freeSpinSession && freeSpinSession.played > 0) {
            setBonusEndBanner({
                trigger: Date.now(),
                totalWin: freeSpinSession.totalWin,
                played: freeSpinSession.played,
                totalAwarded: freeSpinSession.totalAwarded,
                retriggers: freeSpinSession.retriggers || 0,
                baseBet: freeSpinSession.baseBet,
            })
            setFreeSpinSession(null)
            setPersistentMultiplier(0)
        }
    }, [freeSpins, freeSpinSession])

    // Auto-dismiss the bonus-end banner on its OWN effect, keyed only on the
    // banner. Previously this timer lived in the [freeSpins, freeSpinSession]
    // effect, but `setFreeSpinSession(null)` immediately re-ran that effect and
    // its cleanup cleared the dismiss timer before it could fire — stranding the
    // banner across subsequent autoplay spins. Keying on the banner alone means
    // the timer is only torn down when a new banner replaces it or on unmount.
    useEffect(() => {
        if (!bonusEndBanner) return undefined
        const id = window.setTimeout(() => setBonusEndBanner(null), 6000)
        return () => window.clearTimeout(id)
    }, [bonusEndBanner])

    const clearTimers = useCallback(() => {
        motion.current.cancel()
        // The win-rollup rAF is not a timeout, so it survived the old clearTimers
        // and kept counting up over the next spin's banner. Cancel it here so a
        // new spin owns a clean rollup.
        if (rollupRafRef.current) {
            cancelAnimationFrame(rollupRafRef.current)
            rollupRafRef.current = null
        }
    }, [])

    const toggleColLock = useCallback((col) => {
        if (running) return
        setLockedCols(prev => {
            const next = new Set(prev)
            if (next.has(col)) next.delete(col)
            else next.add(col)
            return next
        })
    }, [running])

    const clearLocks = useCallback(() => setLockedCols(new Set()), [])

    const setStoppedColumnState = useCallback((value) => {
        stoppedColsRef.current = value
        setStoppedCols(value)
    }, [])

    const resetSlotTemplate = useCallback((nextConfig, { clearStats = false } = {}) => {
        autoplayRunRef.current = null
        clearTimers()
        // Release the synchronous spin lock and drop any captured finish so a
        // template switch mid-spin can never wedge the machine or settle the
        // interrupted spin against the new template.
        spinLockRef.current = false
        pendingFinishRef.current = null
        setGrid(makeInitialGrid(nextConfig))
        setRunning(false)
        setSpinPhase('idle')
        setStoppedColumnState(nextConfig.layout.cols)
        setWinningCells([])
        setLastResult(null)
        setBonusBuyTierId(null)
        setShowBuyModal(false)
        setAnteEnabled(false)
        setBonusChoiceId(null)
        setPendingBonusAward(null)
        setShowBonusPicker(false)
        setFreeSpins(0)
        setCoinMeter(0)
        clearLocks()
        setShowIntro(Boolean(nextConfig.features?.introOverlay))
        setAutoplayActive(false)
        setAutoplayRemaining(0)
        setAutoplayStopMessage(null)
        autoplayRemainingRef.current = 0
        autoplayInfiniteRef.current = false
        autoplayPendingRef.current = false
        if (autoplayTimerRef.current) {
            clearTimeout(autoplayTimerRef.current)
            autoplayTimerRef.current = null
        }
        setAnticipating(false)
        setMysteryReveal(null)
        setPersistentMultiplier(0)
        setStickyWilds([])
        setWheelReveal(null)
        setHoldReveal(null)
        setRetriggerFlyers([])
        setFreeSpinSession(null)
        setBonusCine(null)
        setBonusEndBanner(null)
        setShowAutoplayDrawer(false)
        if (clearStats) session.clear()
    }, [clearLocks, clearTimers, session.clear, setStoppedColumnState])

    useEffect(() => {
        const clearStats = templateResetRef.current !== config.id
        resetSlotTemplate(config, { clearStats })
        templateResetRef.current = config.id
    }, [config, resetSlotTemplate])

    useEffect(() => () => {
        clearTimers()
        autoplayRunRef.current = null
        if (autoplayTimerRef.current) {
            clearTimeout(autoplayTimerRef.current)
            autoplayTimerRef.current = null
        }
    }, [clearTimers])

    // Cascade replay cleanup: when the SlotsGame unmounts mid-replay (template
    // switch, route change, tab nav), make sure the in-flight lock is released
    // and the transient per-step state is reset so a remount sees a clean slate.
    useEffect(() => () => {
        cascadeReplayRef.current = false
        setCascadeStepIndex(-1)
        setCascadePopCells([])
    }, [])

    // Cancel any in-flight win-rollup animation frame on unmount.
    useEffect(() => () => {
        if (rollupRafRef.current) {
            cancelAnimationFrame(rollupRafRef.current)
            rollupRafRef.current = null
        }
    }, [])

    // Mobile paytable modal a11y: focus entry, Tab trap, and focus return.
    useEffect(() => {
        if (!mobileInfoVisible) return undefined
        const returnTo = document.activeElement
        // Move focus into the sheet once it mounts.
        const focusTimer = window.setTimeout(() => {
            const sheet = mobileInfoSheetRef.current
            if (!sheet) return
            const first = sheet.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
            ;(first || sheet).focus()
        }, 0)
        const onKey = (e) => {
            // Escape is routed through the claim registry (see below), so this
            // listener handles only the Tab focus trap. Keeping a second Escape
            // branch here would let one key close this sheet and, via the other
            // listener, whichever layer was registered above it.
            if (e.key !== 'Tab') return
            const sheet = mobileInfoSheetRef.current
            if (!sheet) return
            const focusables = Array.from(
                sheet.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
            ).filter(el => !el.disabled && el.offsetParent !== null)
            if (focusables.length === 0) return
            const first = focusables[0]
            const last = focusables[focusables.length - 1]
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault()
                last.focus()
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault()
                first.focus()
            }
        }
        document.addEventListener('keydown', onKey)
        return () => {
            window.clearTimeout(focusTimer)
            document.removeEventListener('keydown', onKey)
            // The dock's trigger may still be connected but hidden after a resize.
            if (returnTo?.isConnected && returnTo.getClientRects().length > 0) returnTo.focus?.()
        }
    }, [mobileInfoVisible])

    // CSS can hide either mobile backdrop before React releases its Escape
    // claim on resize. Check live visibility inside each handler so it yields.
    //
    // Ownership is a registered HANDLER, not a flag: the router asks the
    // topmost layer first, so with the bet sheet and the shortcuts panel both
    // open only one of them closes per keypress.
    useEffect(() => {
        if (!showMobileBet || !isMobile) return undefined
        return claimEscape(() => {
            if (!hasVisibleDialog(MOBILE_BET_BACKDROP_SELECTOR)) return false
            setShowMobileBet(false)
            return true
        })
    }, [showMobileBet, isMobile])

    useEffect(() => {
        if (!mobileInfoVisible) return undefined
        return claimEscape(() => {
            if (!hasVisibleDialog(MOBILE_PAYTABLE_BACKDROP_SELECTOR)) return false
            setShowMobileInfo(false)
            return true
        })
    }, [mobileInfoVisible])

    // QA seam — DEVELOPMENT ONLY.
    //
    // This effect exposes window.__gampoSlotQa so local probes can drive bonus
    // state without patching modules or poking React fibers.
    //
    // The import.meta.env.DEV guard is load-bearing, not stylistic. Vite
    // statically replaces that expression at build time, so `false && ...`
    // lets the whole block dead-code eliminate out of the production bundle.
    // Without it the global SHIPS, and forceBonusState() sets freeSpins to 8 —
    // and a free spin takes the stake === 0 path in performSpin, skipping
    // placeBet entirely. That is eight zero-cost spins that pay real credits to
    // anyone who opens a console.
    //
    // Do not replace this with a runtime-only check (hostname, NODE_ENV read at
    // runtime, etc.). Those still emit the code into the bundle. The absence is
    // asserted against a real production build in slotQaSeam.test.js.
    useEffect(() => {
        if (!import.meta.env.DEV) return undefined
        if (typeof window === 'undefined') return undefined
        const forceBonusState = () => {
            const trigger = Date.now()
            const lastIndex = Math.max(0, cellPositions.length - 1)
            const scatterIndexes = Array.from(new Set([0, Math.min(7, lastIndex), Math.min(14, lastIndex)]))
            const demo = buildSlotFeatureDemoState({
                layout: config.layout,
                cellPositions,
                scatterIndexes,
                retriggerAmount: 5,
                wheelValue: 10,
                trigger,
            })
            const visibleScatters = demo.scatterCells.map(cell => cell.index)
            const scatterSymbol = config.symbols.find(symbol => symbol.id === config.features?.scatter?.symbolId) || config.symbols.find(symbol => symbol.type === 'scatter')
            const demoGrid = grid.map((cell, index) => (scatterSymbol && visibleScatters.includes(index)) ? scatterSymbol : cell)
            const holdBoard = {
                size: 12,
                startFilled: 3,
                finalFilled: 7,
                filledIndexes: demo.holdTiles.filter(tile => tile.filled).map(tile => tile.index),
                newFillIndexes: demo.holdTiles.filter(tile => tile.fresh).map(tile => tile.index),
            }
            const featureEvents = [
                { type: 'free-spins', count: 8 },
                { type: 'retrigger', amount: 5 },
                { type: 'multiplier-wheel', value: demo.wheel.value },
                { type: 'hold-and-respin', award: { name: 'Locked prize', multiplier: demo.wheel.value }, board: holdBoard },
                { type: 'cascade', steps: 2 },
                { type: 'money-collect', amount: round2(betAmount * 5) },
            ]
            setRunning(false)
            setSpinPhase('win')
            setAnticipating(false)
            setGrid(demoGrid)
            setWinningCells(visibleScatters)
            setWheelReveal({ trigger, value: demo.wheel.value })
            setHoldReveal({ trigger, award: { name: 'Locked prize', multiplier: demo.wheel.value }, board: holdBoard })
            setRetriggerFlyers(demo.retriggerFlyers)
            setFreeSpins(8)
            setFreeSpinSession({ totalAwarded: 8, played: 0, totalWin: 0, baseBet: betAmount, retriggers: 1 })
            setLastResult({
                cells: demoGrid,
                wins: [],
                winningIndexes: visibleScatters,
                wildIndexes: [],
                featureEvents,
                multiplier: demo.wheel.value,
                profit: round2(betAmount * (demo.wheel.value - 1)),
                returnAmount: round2(betAmount * demo.wheel.value),
                stake: betAmount,
                baseBet: betAmount,
                cascadeSteps: 2,
                moneyTotal: round2(betAmount * 5),
                moneyValues: visibleScatters.map((index, order) => ({ index, value: round2(betAmount * (order + 1)) })),
                triggeredFreeSpins: 8,
            })
            return { templateId: config.id, featureEvents }
        }
        // Queue a fixture that replaces the resolver result for exactly one
        // spin. Rejects loudly instead of silently settling a malformed outcome
        // — bad accounting evidence is worse than no evidence.
        const enqueueOutcome = outcome => {
            const result = qaOutcomeQueue.enqueue(outcome)
            if (!result.ok) throw new Error(`enqueueOutcome rejected: ${result.reason}`)
            return { queued: result.value.queued }
        }
        // Install a free-spin session fixture. Named applyFreeSpinSession
        // locally because setFreeSpinSession is already the React state setter
        // in this scope; the QA surface still exposes it under the plan's name.
        const applyFreeSpinSession = fixture => {
            const result = validateFreeSpinSession(fixture)
            if (!result.ok) throw new Error(`setFreeSpinSession rejected: ${result.reason}`)
            setFreeSpinSession(result.value)
            setFreeSpins(result.value ? Math.max(0, result.value.totalAwarded - result.value.played) : 0)
            return { session: result.value }
        }
        const api = {
            forceBonusState,
            enqueueOutcome,
            setFreeSpinSession: applyFreeSpinSession,
            pendingOutcomes: () => qaOutcomeQueue.size(),
            clearOutcomes: () => qaOutcomeQueue.clear(),
        }
        window.__gampoSlotQa = { ...(window.__gampoSlotQa || {}), [config.id]: api, ...api }
        window.dispatchEvent(new CustomEvent('gampo:slot-qa-ready', { detail: { templateId: config.id } }))
        return () => {
            if (window.__gampoSlotQa?.[config.id] === api) delete window.__gampoSlotQa[config.id]
            if (window.__gampoSlotQa?.forceBonusState === forceBonusState) delete window.__gampoSlotQa.forceBonusState
            if (window.__gampoSlotQa?.enqueueOutcome === enqueueOutcome) delete window.__gampoSlotQa.enqueueOutcome
            if (window.__gampoSlotQa?.setFreeSpinSession === applyFreeSpinSession) delete window.__gampoSlotQa.setFreeSpinSession
            // Never leave a queued fixture behind for the next mount.
            qaOutcomeQueue.clear()
        }
    }, [betAmount, cellPositions, config, grid])

    const paylineMode = evaluationLabel(config.layout.evaluation)
    const mechanicTags = useMemo(() => getSlotMechanicTags(config), [config])
    const paylinesInfo = useMemo(() => describePaylines(config), [config])
    const sparkline = useMemo(() => buildSparkline(session.history, { width: 120, height: 30 }), [session.history])
    const buyTiers = useMemo(() => getBuyTiers(config), [config])
    const activeBuyTier = useMemo(() => buyTiers.find(t => t.id === bonusBuyTierId) || null, [buyTiers, bonusBuyTierId])
    const bonusPickerChoices = useMemo(() => {
        const picker = config.features?.bonusPicker
        if (!picker) return []
        return Array.isArray(picker) ? picker : picker.choices || picker.options || []
    }, [config.features])
    const canUseFreeSpin = freeSpins > 0
    const anteMultiplier = config.features?.anteBet && anteEnabled ? 1.25 : 1
    const effectiveStake = round2(betAmount * (activeBuyTier && config.controls?.buyBonus ? activeBuyTier.costMultiplier : 1) * anteMultiplier)

    const setBet = useCallback((value) => {
        const next = Math.max(0.1, Math.min(10000, Number(value) || 0.1))
        setBetAmount(round2(next))
    }, [])

    const finishRound = useCallback(({ spinId, result, baseBet, stake, usedFreeSpin, usedBonusBuy, resolve, source = 'manual' }) => {
        // Idempotency: never settle (and therefore never award) the same spin
        // twice. The synchronous spinLockRef closes the double-dispatch window;
        // this is the belt-and-suspenders backstop for the finish path (a spin
        // can be finished either by its scheduled timer or by slamStop). Once a
        // spinId is settled, any second finish for it is a no-op — but we still
        // release the lock so the machine never wedges.
        if (spinId != null && spinId <= settledSpinIdRef.current) {
            spinLockRef.current = false
            return
        }
        if (spinId != null) settledSpinIdRef.current = spinId
        spinLockRef.current = false
        clearTimers()
        const returnAmount = round2(baseBet * result.multiplier)
        const profit = round2(returnAmount - stake)
        const freeSpinEvent = result.featureEvents.find(item => item.type === 'free-spins')
        const rawAwardedFreeSpins = applyFreeSpinAward(freeSpinSession, freeSpinEvent?.freeSpins || 0)
        const bonusBuyChoice = usedBonusBuy && bonusChoiceId
            ? resolveBonusChoice(bonusChoiceId, config.features?.bonusPicker?.choices)
            : null
        const awardedFreeSpins = bonusBuyChoice?.spins || rawAwardedFreeSpins
        const displayedFeatureEvents = result.featureEvents.flatMap(event => {
            if (event.type !== 'free-spins') return [event]
            return awardedFreeSpins > 0 ? [{ ...event, freeSpins: awardedFreeSpins }] : []
        })

        // Cascade tumble replay: when the engine recorded multiple cascadeFrames
        // (pop -> collapse -> refill chain), animate them on the grid instead of
        // snapping straight to the final board. Reduced-motion / instant collapse
        // to a single jump (handled inside buildCascadeTimeline). Each frame's
        // board is applied at its scheduled time; the final frame lands the
        // engine's resolved cells, so this is purely presentational.
        const cascadeTimeline = buildCascadeTimeline(result.cascadeFrames, {
            turbo: turboRef.current,
            reduceMotion,
        })
        if (cascadeTimeline.length > 1) {
            // Lock slam-stop / Space / skip-animation for the duration of the
            // timeline so the per-step pops can land deterministically. The
            // lock is released when the last frame's timer fires (below).
            cascadeReplayRef.current = true
            setCascadeStepIndex(0)
            // Start on the first (pre-tumble) board with its winning cells lit.
            const first = cascadeTimeline[0]
            setGrid(first.cells)
            setWinningCells(first.winCells)
            setCascadePopCells(first.popCells)
            slotSfx.play('cascadeStep', { volume: 0.7 })
            for (let i = 1; i < cascadeTimeline.length; i += 1) {
                const frame = cascadeTimeline[i]
                motion.current.schedule(() => {
                    setGrid(frame.cells)
                    setWinningCells(frame.winCells)
                    setCascadePopCells(frame.popCells)
                    setCascadeStepIndex(frame.index)
                    if (!frame.isFinal && frame.winCells.length) {
                        slotSfx.play('cascadeStep', { volume: 0.72 })
                    }
                    if (frame.isFinal) {
                        // Timeline done — release the input lock so the next
                        // spin / slam-stop behaves normally.
                        cascadeReplayRef.current = false
                    }
                }, frame.atMs)
            }
            // Clear the pop highlight shortly after the last frame settles.
            motion.current.schedule(() => {
                setCascadePopCells([])
                setCascadeStepIndex(-1)
                cascadeReplayRef.current = false
            }, cascadeTimelineDurationMs(cascadeTimeline) + 120)
        } else {
            setGrid(result.cells)
            setWinningCells(result.winningIndexes)
            setCascadePopCells([])
            setCascadeStepIndex(-1)
            cascadeReplayRef.current = false
        }
        setLastResult({ ...result, featureEvents: displayedFeatureEvents, profit, returnAmount, stake, baseBet, usedFreeSpin, usedBonusBuy })
        setRunning(false)
        setSpinPhase(result.multiplier > 0 ? 'win' : 'settled')
        setAnticipating(false)
        setMysteryReveal(result.mysteryReveal || null)
        setRetriggerFlyers([])

        // Graduated win-tier rollup + a11y announcement. Drive a count-up of the
        // banner total for any tiered win (nice/good/great and the big tiers),
        // so mid wins below the BigWinOverlay threshold still get a satisfying
        // ramp rather than a static number. Reduced-motion lands instantly.
        const tier = winTier(result.multiplier)
        if (rollupRafRef.current) {
            cancelAnimationFrame(rollupRafRef.current)
            rollupRafRef.current = null
        }
        if (result.multiplier > 0) {
            setLiveAnnounce(`${tier.label || 'Win'}, ${result.multiplier.toFixed(2)}× — ${formatCredits(returnAmount)}`)
        } else {
            setLiveAnnounce('No win')
        }
        const rollTrigger = Date.now()
        const duration = rollupDurationMs(tier.id, reduceMotion)
        if (returnAmount > 0 && duration > 0 && typeof requestAnimationFrame !== 'undefined') {
            setWinRollup({ trigger: rollTrigger, amount: 0, target: returnAmount, tierId: tier.id })
            const startedAt = (typeof performance !== 'undefined' ? performance.now() : Date.now())
            const step = () => {
                const now = (typeof performance !== 'undefined' ? performance.now() : Date.now())
                const elapsed = now - startedAt
                const amount = rollupFrame(returnAmount, elapsed, duration, reduceMotion)
                setWinRollup(prev => (prev.trigger === rollTrigger ? { ...prev, amount } : prev))
                if (elapsed < duration) {
                    rollupRafRef.current = motion.current.raf(step)
                } else {
                    rollupRafRef.current = null
                }
            }
            rollupRafRef.current = motion.current.raf(step)
        } else {
            // Reduced-motion, instant, or no win: show the final value immediately.
            setWinRollup({ trigger: rollTrigger, amount: returnAmount, target: returnAmount, tierId: tier.id })
        }

        // "Truly slots" tension: near-miss framing. When the bonus scatter lands
        // exactly one short of its trigger count and no bonus fired, flash a
        // "bonus just missed" callout — the classic so-close moment that makes a
        // miss still feel eventful. Purely cosmetic; no effect on math.
        const scatterCfg = config.features?.scatter
        const triggeredBonus = result.triggeredFreeSpins
            || result.featureEvents.some(item => item.type === 'free-spins' || item.type === 'coin-meter-fill')
        if (scatterCfg?.symbolId && scatterCfg.trigger > 1 && !triggeredBonus) {
            const scatterHits = result.cells.reduce((n, cell) => n + (cell?.id === scatterCfg.symbolId ? 1 : 0), 0)
            if (scatterHits === scatterCfg.trigger - 1) {
                setNearMiss({ trigger: Date.now(), hits: scatterHits, need: scatterCfg.trigger })
                feedback(FEEDBACK_EVENTS.ANTICIPATION, { volume: 0.5 })
            } else {
                setNearMiss(null)
            }
        } else {
            setNearMiss(null)
        }
        // Wave 9: surface wheel + hold cinematic state
        const revealTrigger = Date.now()
        // Phase C: jackpot / vault-burst full-stage flash + persistent ramp pulse.
        const jackpotEvent = result.featureEvents.find(item => item.type === 'jackpot')
        const burstEvent = result.featureEvents.find(item => item.type === 'coin-meter-fill')
        if (jackpotEvent) {
            setEventFlash({ trigger: revealTrigger, label: 'JACKPOT', kind: 'jackpot' })
            feedback(FEEDBACK_EVENTS.BIG_WIN, { volume: 0.95 })
        } else if (burstEvent) {
            setEventFlash({ trigger: revealTrigger, label: 'VAULT BURST' })
            feedback(FEEDBACK_EVENTS.BONUS_ENTER, { volume: 0.9 })
            // Bespoke bonus-entry cinematic for the vault-style burst entry.
            const burstFs = result.featureEvents.find(item => item.type === 'free-spins')?.freeSpins || 0
            setBonusCine({
                trigger: revealTrigger,
                ...getBonusCinematic(config.id, {
                    kind: 'coin-meter-fill',
                    freeSpins: burstFs,
                    accent: config.accent,
                }),
            })
            motion.current.schedule(() => {
                setBonusCine(current => (current && current.trigger === revealTrigger ? null : current))
            }, bonusCineMs)
        }
        if (result.featureEvents.some(item => item.type === 'persistent-multiplier')) {
            setPersistRamp(true)
            motion.current.schedule(() => setPersistRamp(false), 520)
        }
        const wheelEvent = result.featureEvents.find(item => item.type === 'multiplier-wheel')
        if (wheelEvent) {
            setWheelReveal({ trigger: revealTrigger, value: wheelEvent.value })
            slotSfx.play('wheelLand', { volume: 0.85 })
        } else {
            setWheelReveal(null)
        }
        const holdEvent = result.featureEvents.find(item => item.type === 'hold-and-respin' || item.type === 'hold-and-spin')
        if (holdEvent) {
            const holdState = holdEvent.holdAndSpin || result.holdAndSpin
            const holdFrames = Array.isArray(holdState?.frames) ? holdState.frames : []
            const finalFrame = holdFrames.at(-1)
            const initialFrame = holdFrames[0]
            const lockedCells = finalFrame?.lockedCells || []
            const holdConfig = config.features?.holdAndSpin || {}
            const normalizedHold = holdState ? {
                ...holdState,
                respinsRemaining: finalFrame?.respinsLeft ?? holdState.initialRespins ?? holdConfig.initialRespins ?? 3,
                respinsTotal: holdState.initialRespins ?? holdConfig.initialRespins ?? 3,
                jackpotTier: holdState.jackpotTier || null,
                locked: lockedCells,
                lockedIndexes: lockedCells.map(cell => cell.index),
            } : null
            if (normalizedHold) {
                result.holdAndSpin = normalizedHold
                // lastResult was committed before the cinematic state is
                // prepared. Patch the settled presentation copy as well so
                // the HUD receives normalized respins, values, and jackpot
                // metadata from the live engine result.
                setLastResult(current => current ? { ...current, holdAndSpin: normalizedHold } : current)
            }
            setHoldReveal({
                trigger: revealTrigger,
                award: holdEvent.award || {
                    name: `${holdState?.jackpotTier || 'Coin lock'} hold & spin`,
                    multiplier: holdState?.totalMultiplier || 0,
                },
                payout: round2(baseBet * result.multiplier),
                board: holdEvent.board || {
                    size: holdConfig.boardSize || 12,
                    startFilled: initialFrame?.lockedCells?.length || 0,
                    finalFilled: lockedCells.length,
                    filledIndexes: lockedCells.map(cell => cell.index),
                    newFillIndexes: finalFrame?.newLocks?.map(cell => cell.index) || [],
                    respins: finalFrame?.respinsLeft ?? holdState?.initialRespins ?? holdConfig.initialRespins ?? 3,
                },
            })
            slotSfx.play('holdFill', { volume: 0.85 })
        } else {
            setHoldReveal(null)
        }
        if (result.mysteryReveal) slotSfx.play('mysteryReveal', { volume: 0.78 })
        if (result.duelReels?.length || result.featureEvents.some(item => item.type === 'duel-reels')) {
            slotSfx.play('duelClash', { volume: 0.82 })
        }
        if (result.cascadeSteps > 0) slotSfx.play('cascadeStep', { volume: 0.72 })
        if (result.featureEvents.some(item => item.type === 'money-collect')) slotSfx.play('moneyCollect', { volume: 0.85 })
        if (returnAmount > 0) slotSfx.play('coinClink', { volume: Math.min(0.82, 0.34 + result.multiplier / 180) })
        if (result.multiplier >= 35) slotSfx.play('megaImpact', { volume: 0.9 })

        // S-anim: announce the new base-game features (orbs / wild multiplier /
        // random wilds). First matching event wins the banner so we don't stack
        // overlays; the banner auto-clears. Reduced-motion still shows the text.
        const announceEvent = result.featureEvents.find(item => (
            item.type === 'multiplier-orbs'
            || item.type === 'wild-multiplier'
            || item.type === 'random-feature'
        ))
        if (announceEvent && !usedFreeSpin) {
            setFeatureAnnounce({ trigger: revealTrigger, label: announceEvent.label, kind: announceEvent.type })
            if (announceEvent.type === 'random-feature') slotSfx.play('anticipation', { volume: 0.6 })
            else slotSfx.play('cascadeStep', { volume: 0.7 })
            motion.current.schedule(() => {
                setFeatureAnnounce(current => (current && current.trigger === revealTrigger ? null : current))
            }, reduceMotion ? 900 : 1600)
        } else {
            setFeatureAnnounce(null)
        }

        // S-anim: coin-shower particle burst on a big win (reduced-motion skips
        // the particles — the BigWinOverlay still announces the amount).
        if (!reduceMotion && result.multiplier >= SLOT_BIG_WIN_THRESHOLD) {
            setCoinShower({ trigger: revealTrigger })
            motion.current.schedule(() => {
                setCoinShower(current => (current && current.trigger === revealTrigger ? null : current))
            }, 1800)
        } else {
            setCoinShower(null)
        }

        // Wave 9: sticky-wild lock — accumulate wild positions during free-spin sessions, drop on session end.
        if (config.features?.stackedWildReel?.sticky || config.features?.stickyWild) {
            if (usedFreeSpin || result.triggeredFreeSpins) {
                setStickyWilds(prev => Array.from(new Set([...prev, ...(result.wildIndexes || [])])))
                if (result.wildIndexes?.length) slotSfx.play('stickyLock', { volume: 0.76 })
            }
        }

        if (returnAmount > 0) addWinnings(returnAmount, `${config.title} return`)
        if (usedFreeSpin) {
            setFreeSpins(value => {
                const next = Math.max(0, value - 1)
                // End of free-spin session — clear sticky wilds.
                if (next === 0) setStickyWilds([])
                return next
            })
            // Wave 10: track free-spin session aggregates and emit end banner.
            setFreeSpinSession(prev => {
                if (!prev) return prev
                const updatedWin = round2(prev.totalWin + returnAmount)
                const updatedPlayed = prev.played + 1
                // Keep a compact per-spin trail so the bonus reads as an arc:
                // win contribution + the persistent multiplier in force.
                const trail = [...(prev.trail || []), {
                    win: returnAmount,
                    mult: result.multiplier || 0,
                    persist: persistentMultiplierRef.current || 0,
                }].slice(-24)
                return {
                    ...prev,
                    played: updatedPlayed,
                    totalWin: updatedWin,
                    trail,
                }
            })
        }

        if (awardedFreeSpins > 0) {
            if (bonusPickerChoices.length && !bonusBuyChoice && source !== 'auto' && typeof window !== 'undefined') {
                setPendingBonusAward({ awarded: awardedFreeSpins, wasRetrigger: Boolean(freeSpinSession) })
                setShowBonusPicker(true)
            } else if (bonusPickerChoices.length && !bonusBuyChoice) {
                // Autoplay and non-browser callers keep the round moving without
                // changing the awarded count. Balanced is the neutral default,
                // so subsequent free-spin resolves still use a valid picker
                // profile and RTP parity remains intact.
                setBonusChoiceId(current => current || 'balanced')
            }
            feedback(FEEDBACK_EVENTS.BONUS_ENTER, { volume: 0.92 })
            // Bespoke bonus-entry cinematic on the initial bonus open (not on
            // retriggers, and not when the vault-burst path already played it).
            if (!freeSpinSession && !burstEvent) {
                setBonusCine({
                    trigger: revealTrigger,
                    ...getBonusCinematic(config.id, {
                        kind: 'free-spins',
                        freeSpins: awardedFreeSpins,
                        accent: config.accent,
                    }),
                })
                motion.current.schedule(() => {
                    setBonusCine(current => (current && current.trigger === revealTrigger ? null : current))
                }, bonusCineMs)
            }
            // Progression: count a bonus trigger (only on the initial entry, not
            // retriggers) plus the free spins awarded for achievement tracking.
            recordFeatureEvent({
                type: freeSpinSession ? 'retrigger' : 'free-spins',
                freeSpins: awardedFreeSpins,
            })
            if (freeSpinSession && freeSpinEvent.indexes?.length) {
                const flyers = buildRetriggerFlyers({
                    indexes: freeSpinEvent.indexes,
                    cellPositions,
                    layout: config.layout,
                    amount: awardedFreeSpins,
                    trigger: revealTrigger,
                })
                setRetriggerFlyers(flyers)
                motion.current.schedule(() => {
                    setRetriggerFlyers([])
                }, SLOT_RETRIGGER_FLY_MS + 260)
            }
            // Retrigger pop: a celebratory "+N FREE SPINS" banner distinct from the
            // flying scatter badges, so an in-session retrigger has its own beat.
            if (freeSpinSession) {
                setRetriggerPop({ trigger: revealTrigger, amount: awardedFreeSpins })
                motion.current.schedule(() => {
                    setRetriggerPop(current => (current && current.trigger === revealTrigger ? null : current))
                }, 1500)
            }
            setFreeSpins(value => value + awardedFreeSpins)
            setFreeSpinSession(prev => {
                if (prev) {
                    // Retrigger: extend session count.
                    return {
                        ...prev,
                        totalAwarded: prev.totalAwarded + awardedFreeSpins,
                        retriggers: (prev.retriggers || 0) + 1,
                    }
                }
                return {
                    totalAwarded: awardedFreeSpins,
                    played: 0,
                    totalWin: 0,
                    baseBet,
                    retriggers: 0,
                    startedAt: Date.now(),
                }
            })
            if (config.features?.persistentMultiplier) {
                setPersistentMultiplier(value => Math.max(value, freeSpinEvent.persistentMultiplier || config.features.persistentMultiplier) + (value > 0 ? 1 : 0))
            }
        }

        // During a free-spin session, each cascade chain bumps the persistent
        // multiplier by 1 (capped) — the classic escalating-bonus feel.
        if (config.features?.persistentMultiplier && usedFreeSpin && result.cascadeSteps > 0) {
            const cap = config.features?.persistentMultiplierCap || 10
            setPersistentMultiplier(value => Math.min(cap, Math.max(1, value) + 1))
        }

        const coinTarget = config.features?.coinMeter?.target || 0
        if (coinTarget && result.coinHits) {
            setCoinMeter(value => Math.min(coinTarget, value + result.coinHits))
        }

        const label = result.multiplier > 0 ? `${result.multiplier.toFixed(2)}x` : 'MISS'
        session.record({
            id: `${Date.now()}-${config.id}`,
            label,
            profit,
            betAmount: stake,
            multiplier: result.multiplier,
            meta: {
                slotTemplate: config.id,
                benchmark: config.benchmark,
                freeSpin: usedFreeSpin,
                bonusBuy: usedBonusBuy,
                features: result.featureEvents.map(item => item.type),
            },
        })

        if (profit > 0 && (result.multiplier >= SLOT_BIG_WIN_THRESHOLD || profit >= baseBet * SLOT_BIG_WIN_THRESHOLD)) {
            feedback(FEEDBACK_EVENTS.BIG_WIN, { volume: 0.9 })
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: result.multiplier })
            // P4: haptic pulse on tier 4+ big win
            if (haptics) haptic(80, { enabled: haptics, force: true })
        } else {
            feedback(profit > 0 ? FEEDBACK_EVENTS.WIN : FEEDBACK_EVENTS.LOSE, { volume: profit > 0 ? 0.78 : 0.66 })
            playSound(profit > 0 ? 'win' : 'loss')
        }

        showToast(
            profit > 0 ? 'win' : profit < 0 ? 'loss' : 'info',
            `${config.title} ${label}`,
            `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`,
        )
        resolve({ profit, multiplier: result.multiplier, featureEvents: result.featureEvents, displayedFeatureEvents })
    }, [addWinnings, bonusChoiceId, bonusPickerChoices, cellPositions, clearTimers, config, feedback, freeSpinSession, playSound, reduceMotion, session, showToast, slotSfx])

    const performSpin = useCallback(({ source = 'manual', bet = betAmount, free = canUseFreeSpin, tierId = null } = {}) => (
        new Promise(resolve => {
            // Synchronous re-entrancy guard. Do NOT rely on `running` state here
            // — it lags a render, so two calls in the same tick would both pass.
            // No spin source may start another round while a cascade replays.
            if (spinLockRef.current || running || cascadeReplayRef.current) {
                resolve({ profit: 0, skipped: true })
                return
            }
            spinLockRef.current = true
            const spinId = (spinSeqRef.current += 1)
            const baseBet = round2(Number(bet) || betAmount)
            const usedFreeSpin = Boolean(freeSpins > 0 && free)
            const tier = !usedFreeSpin && tierId ? (buyTiers.find(t => t.id === tierId) || null) : null
            const usedBonusBuy = Boolean(tier && config.controls.buyBonus)
            const stake = usedFreeSpin ? 0 : round2(baseBet * (usedBonusBuy ? tier.costMultiplier : 1) * (config.features?.anteBet && anteEnabled ? 1.25 : 1))

            if (!usedFreeSpin && !placeBet(stake, `${config.title} ${usedBonusBuy ? 'bonus buy' : 'spin'}`)) {
                spinLockRef.current = false
                showToast('error', 'Not enough credits', `Need ${formatCredits(stake)}`)
                resolve({ profit: 0, error: 'balance' })
                return
            }
            if (source !== 'auto') setAutoplayStopMessage(null)
            setShowAutoplayDrawer(false)
            setBonusCine(null)

            clearTimers()
            // Fun Mode (free-play only) inflates the calibrated scalar so wins
            // land bigger/more often. Off by default; never a real-casino mode.
            const funScalar = isFunMode() ? (config.rtpScalar ?? 1) * FUN_PAYOUT_BOOST : undefined
            // Dev-only QA seam: a queued fixture stands in for this one spin so
            // local probes can drive deterministic accounting scenarios. The
            // `import.meta.env.DEV &&` prefix is what lets Vite drop both the
            // call and the imported module from production builds — asserted
            // against real build output by scripts/qaSeamAbsence.mjs.
            //
            // consume() is one-shot and returns null when nothing is queued, so
            // the production path below is byte-for-byte the normal one.
            const queuedOutcome = import.meta.env.DEV ? qaOutcomeQueue.consume() : null
            const result = queuedOutcome || resolveSlotSpin(config, {
                bonusBuy: usedBonusBuy,
                buyTier: tier,
                ...(bonusChoiceId ? { bonusChoiceId } : {}),
                ...(config.features?.anteBet && anteEnabled ? { anteBet: true, anteMultiplier: 1.25 } : {}),
                freeSpin: usedFreeSpin,
                stickyWilds,
                // Persistent multiplier only applies during a free-spin session.
                persistentMultiplier: usedFreeSpin ? Math.max(1, persistentMultiplierRef.current) : 1,
                ...(funScalar != null ? { rtpScalar: funScalar } : {}),
            })
            const cols = config.layout.cols
            // Instant resolve: skip the reel animation entirely and land the
            // result immediately. Distinct from slam-stop (which interrupts an
            // already-animating spin). We still flip `running` true→false and
            // mount the result so the smoke contract stays satisfiable
            // (cells>0 plus data-slot-spinning briefly / result banner).
            if (instant) {
                setRunning(true)
                setSpinPhase(source === 'stage' ? 'stage-spin' : 'spinning')
                setWinningCells([])
                setCascadePopCells([])
                setLastResult(null)
                setMysteryReveal(null)
                setRetriggerFlyers([])
                setRetriggerPop(null)
                setEventFlash(null)
                setFeatureAnnounce(null)
                setCoinShower(null)
                setNearMiss(null)
                setBonusEndBanner(null)
                setAnticipating(false)
                clearLocks()
                // Snap every reel straight to its resolved cell — no scrolling.
                setStoppedColumnState(cols)
                setGrid(result.cells)
                playSound('tick')
                feedback(FEEDBACK_EVENTS.SPIN_START, { volume: 0.7 })
                pendingFinishRef.current = () => {
                    finishRound({ spinId, result, baseBet, stake, usedFreeSpin, usedBonusBuy, resolve, source })
                }
                motion.current.schedule(() => {
                    if (!pendingFinishRef.current) return
                    const finish = pendingFinishRef.current
                    pendingFinishRef.current = null
                    finish()
                }, 0)
                return
            }
            const scatterId = config.features?.scatter?.symbolId
            // Anticipation is a tension cue, so it begins as soon as two or
            // more bonus/scatter symbols are secured on earlier reels. The
            // template's configured trigger still controls the actual bonus.
            const scatterMin = 2
            let scatterEarlyCount = 0
            if (scatterId) {
                let cellCursor = 0
                for (let col = 0; col < cols - 2; col += 1) {
                    const colRows = getColumnRows(config, col)
                    for (let row = 0; row < colRows; row += 1) {
                        const cell = result.cells[cellCursor + row]
                        if (cell?.id === scatterId || cell?.type === 'scatter') scatterEarlyCount += 1
                    }
                    cellCursor += colRows
                }
            }
            const willAnticipate = scatterEarlyCount >= scatterMin
            const anticipation = buildSlotAnticipationTiming({ cols, enabled: willAnticipate })
            const stopSchedule = buildSlotStopSchedule({
                cols,
                mode: turbo ? 'turbo' : 'normal',
                reduceMotion,
                anticipation,
            })
            const scatterTrigger = config.features?.scatter?.trigger
                ?? config.features?.scatter?.triggerCount
                ?? config.features?.freeSpins?.triggerCount
                ?? (scatterMin + 1)

            setRunning(true)
            setSpinPhase(source === 'stage' ? 'stage-spin' : 'spinning')
            setWinningCells([])
            setCascadePopCells([])
            // Track column stop progress from column 0; individually frozen columns
            // stay still via lockedCols while unlocked columns to their left spin.
            setStoppedColumnState(0)
            setMysteryReveal(null)
            setRetriggerFlyers([])
            setRetriggerPop(null)
            setEventFlash(null)
            setFeatureAnnounce(null)
            setCoinShower(null)
            setNearMiss(null)
            setBonusEndBanner(null)
            setAnticipating(false)
            playSound('tick')
            feedback(FEEDBACK_EVENTS.SPIN_START, { volume: 0.85 })
            slotSfx.play('reelTick', { volume: 0.42 })

            const tickerIntervalMs = getSlotTickerIntervalMs({ mode: turbo ? 'turbo' : 'normal', reduceMotion })
            if (tickerIntervalMs > 0) {
                motion.current.ticker(() => {
                    const locked = lockedColsRef.current
                    setGrid(prev => prev.map((cell, index) => {
                        const { col } = cellPositions[index]
                        if (col < stoppedColsRef.current) return cell
                        if (locked.has(col)) return cell
                        return randomVisualSymbol(config)
                    }))
                }, tickerIntervalMs)
            }

            for (const stop of stopSchedule.stops) {
                const colIdx = stop.col - 1
                if (lockedColsRef.current.has(colIdx)) continue
                motion.current.schedule(() => {
                    playSound('flip')
                    feedback(FEEDBACK_EVENTS.REEL_STOP, { volume: 0.62 })
                    slotSfx.play('mechanicalStop', { volume: 0.48 })
                    if (willAnticipate && stop.anticipating && stop.col === (stopSchedule.anticipation?.fromCol || 0) + 1) {
                        feedback(FEEDBACK_EVENTS.ANTICIPATION, { volume: 0.72 })
                        slotSfx.play('anticipationRise', { volume: 0.68 })
                        setAnticipating(true)
                        setAnticipationScatters({ have: scatterEarlyCount, need: scatterTrigger })
                    }
                    setStoppedColumnState(stop.col)
                    const locked = lockedColsRef.current
                    setGrid(prev => prev.map((cell, index) => {
                        const { col: itemCol } = cellPositions[index]
                        if (locked.has(itemCol)) return cell
                        return itemCol < stop.col ? result.cells[index] : cell
                    }))
                }, stop.atMs)
            }

            const totalDelay = stopSchedule.totalDelayMs
            // Capture the resolution so a second tap (slam-stop) can finish now.
            pendingFinishRef.current = () => {
                finishRound({ spinId, result, baseBet, stake, usedFreeSpin, usedBonusBuy, resolve, source })
            }
            motion.current.schedule(() => {
                if (!pendingFinishRef.current) return
                const finish = pendingFinishRef.current
                pendingFinishRef.current = null
                finish()
            }, totalDelay)
        })
    ), [anteEnabled, betAmount, bonusChoiceId, buyTiers, canUseFreeSpin, cellPositions, clearLocks, clearTimers, config, feedback, finishRound, freeSpins, instant, placeBet, playSound, reduceMotion, running, setStoppedColumnState, showToast, slotSfx, stickyWilds, turbo])

    const slamStop = useCallback(() => {
        // Resolve an in-flight spin immediately: snap all reels to their final
        // cells, cancel pending timers, and run the captured finish.
        // Skip while a cascade tumble timeline is replaying — the per-step
        // pops must land deterministically; bailing mid-replay would strand
        // the UI in an inconsistent state with no settlement for the
        // interrupted steps.
        if (cascadeReplayRef.current) return
        const finish = pendingFinishRef.current
        if (!finish) return
        pendingFinishRef.current = null
        clearTimers()
        finish()
    }, [clearTimers])

    const triggerManualSpin = useCallback((source, shortcutEvent) => {
        // Read the live overlay styles before debiting a spin or settling a Skip.
        // Focused buttons use native clicks, so the Space listener alone cannot guard them.
        const fullscreenStage = typeof document !== 'undefined' && document.fullscreenElement === stageRef.current
            ? stageRef.current : null
        // The fullscreen stage covers outside sheets, but native modals can enter the top layer above it.
        if (hasVisibleDialog(MANUAL_SPIN_BLOCKING_DIALOG_SELECTOR, fullscreenStage ?? undefined)
            || (fullscreenStage && hasVisibleDialog('dialog:modal'))) return
        shortcutEvent?.preventDefault()
        if (running && source !== 'panel') { slamStop(); return }
        const armedTierId = source === 'panel' ? bonusBuyTierId : buyTierIdRef.current
        const tierId = canUseFreeSpin ? null : armedTierId
        return performSpin({ source, bet: betAmount, free: canUseFreeSpin, tierId })
    }, [betAmount, bonusBuyTierId, canUseFreeSpin, performSpin, running, slamStop])

    // Playfield Space spins or slam-stops; focused controls and blocking overlays own their input.
    useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onKey = (e) => {
            if (e.key !== ' ' && e.code !== 'Space') return
            if (e.defaultPrevented || e.repeat) return
            if (showAutoplayDrawer || autoplayActive) return
            if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
            // Skip while a cascade tumble is replaying — slam-stop would strand
            // the per-step animations. slamStop() itself already short-circuits
            // on this flag, but Space must not start a fresh spin either.
            if (cascadeReplayRef.current) return
            if (isInteractiveHotkeyTarget(e.target) || e.target?.closest?.('[data-slot-action="spin"]')) return
            triggerManualSpin('stage', e)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [autoplayActive, showAutoplayDrawer, triggerManualSpin])

    const startAutoplay = useCallback(() => {
        if (autoplayActive || running) return
        autoplayRunRef.current = Symbol('autoplay run')
        setAutoplayStopMessage(null)
        autoplayBaselineRef.current = balance
        autoplayInfiniteRef.current = autoplayInfinite
        autoplayRemainingRef.current = autoplayInfinite ? Infinity : autoplayCount
        autoplayPendingRef.current = false
        setAutoplayActive(true)
        setAutoplayRemaining(autoplayInfinite ? Infinity : autoplayCount)
        setShowAutoplayDrawer(false)
    }, [autoplayActive, autoplayCount, autoplayInfinite, balance, running])

    const stopAutoplay = useCallback(message => {
        autoplayRunRef.current = null
        setAutoplayStopMessage(`Autoplay stopped: ${message}`)
        // A native modal would obscure the stage status and make it inert.
        setShowAutoplayDrawer(false)
        setAutoplayActive(false)
        setAutoplayRemaining(0)
        autoplayRemainingRef.current = 0
        autoplayInfiniteRef.current = false
        autoplayPendingRef.current = false
        // Cancel the queued inter-spin timer so stopping mid-gap never fires one
        // more spin after the user hit stop.
        if (autoplayTimerRef.current) {
            clearTimeout(autoplayTimerRef.current)
            autoplayTimerRef.current = null
        }
    }, [])
    const stopAutoplayManually = () => stopAutoplay('you pressed Stop.')

    const activeStopChips = useMemo(() => getAutoplayStopChips(advancedStops), [advancedStops])

    useEffect(() => {
        // A template reset effect can invalidate the run before this render's
        // captured autoplayActive state changes. A reset is not count completion.
        const run = autoplayRunRef.current
        if (!run || !autoplayActive || running || cascadeReplayRef.current || autoplayPendingRef.current) return
        if (autoplayRemainingRef.current === Infinity) {
            // continue
        } else if (autoplayRemainingRef.current <= 0) {
            stopAutoplay(AUTOPLAY_COUNT_COMPLETE)
            return
        }
        autoplayPendingRef.current = true
        const tierId = canUseFreeSpin ? null : buyTierIdRef.current
        if (autoplayTimerRef.current) clearTimeout(autoplayTimerRef.current)
        autoplayTimerRef.current = setTimeout(() => {
            if (run !== autoplayRunRef.current) return
            autoplayTimerRef.current = null
            performSpin({ source: 'auto', bet: betAmount, free: canUseFreeSpin, tierId }).then(outcome => {
                // Stop/reset may leave this accepted round to settle, but its
                // result must not replace the stop message or count in a new run.
                if (run !== autoplayRunRef.current) return
                autoplayPendingRef.current = false
                if (outcome.error) {
                    stopAutoplay(outcome.error === 'balance' ? 'not enough credits.' : 'a spin error occurred.')
                    return
                }
                if (outcome.skipped) { setAutoplayRetry(value => value + 1); return }
                if (autoplayRemainingRef.current !== Infinity) {
                    autoplayRemainingRef.current = Math.max(0, autoplayRemainingRef.current - 1)
                    setAutoplayRemaining(autoplayRemainingRef.current)
                }
                const stops = stopsRef.current
                const baseline = autoplayBaselineRef.current ?? balance
                const settledBalance = balance + outcome.profit
                const stopOutcome = { ...outcome, featureEvents: outcome.displayedFeatureEvents ?? outcome.featureEvents }
                const reason = getAutoplayStopReason({ baseline, settledBalance, outcome: stopOutcome, stops })
                if (reason) stopAutoplay(autoplayLimitMessage(reason, stops, stopOutcome))
                else if (autoplayRemainingRef.current <= 0 && autoplayRemainingRef.current !== Infinity) stopAutoplay(AUTOPLAY_COUNT_COMPLETE)
            }, error => {
                console.error('Slots autoplay spin failed', error)
                if (run !== autoplayRunRef.current) return
                // An unexpected rejection may follow a debit. Leave spin admission closed.
                stopAutoplay('a spin error occurred.')
            })
        }, 220)
    }, [autoplayActive, autoplayRetry, betAmount, balance, canUseFreeSpin, cascadeStepIndex, performSpin, running, stopAutoplay])

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)

    const handleBuyButton = useCallback(() => {
        if (!buyTiers.length || canUseFreeSpin) return
        setShowBuyModal(true)
    }, [buyTiers.length, canUseFreeSpin])
    const handleBonusChoice = useCallback(choiceId => {
        const pending = pendingBonusAward
        setBonusChoiceId(choiceId)
        setShowBonusPicker(false)
        if (pending?.isBonusBuy) {
            setPendingBonusAward(null)
            return
        }
        if (pending) {
            const selected = resolveBonusChoice(choiceId, config.features?.bonusPicker?.choices)
            const delta = selected.spins - pending.awarded
            if (delta !== 0) {
                setFreeSpins(value => Math.max(0, value + delta))
                setFreeSpinSession(sessionValue => sessionValue
                    ? { ...sessionValue, totalAwarded: Math.max(0, sessionValue.totalAwarded + delta) }
                    : sessionValue)
            }
            setPendingBonusAward(null)
            return
        }
        if (buyTiers.length && !canUseFreeSpin) setShowBuyModal(true)
    }, [buyTiers.length, canUseFreeSpin, config.features, pendingBonusAward])

    useEffect(() => {
        if (!showBonusPicker) return undefined
        const picker = bonusPickerRef.current
        const firstChoice = picker?.querySelector?.('[data-slot-bonus-choice]')
        firstChoice?.focus?.({ preventScroll: true })
        return claimEscape(() => {
            if (!showBonusPicker) return false
            handleBonusChoice(pendingBonusAward ? 'balanced' : bonusChoiceId || 'balanced')
            return true
        })
    }, [bonusChoiceId, handleBonusChoice, pendingBonusAward, showBonusPicker])

    const handlePickTier = useCallback((tier) => {
        setBonusBuyTierId(tier.id)
        setShowBuyModal(false)
        // A bonus buy enters the same volatility decision as a scatter bonus
        // in an interactive browser. Test and non-browser callers keep the
        // existing one-click buy contract and resolve Balanced on the spin.
        if (bonusPickerChoices.length && typeof window !== 'undefined' && import.meta.env.MODE !== 'test') {
            setPendingBonusAward({ awarded: 0, wasRetrigger: false, isBonusBuy: true })
            setShowBonusPicker(true)
        }
    }, [bonusPickerChoices.length])

    const handleClearTier = useCallback(() => {
        setBonusBuyTierId(null)
    }, [])

    const cascadeFrames = lastResult?.cascadeFrames
    const gummyTumbleTotal = useMemo(() => config.id === 'gummy-drops' ? sumCascadeStepPayouts(cascadeFrames) : 0, [config.id, cascadeFrames])
    const holdTiles = useMemo(() => holdReveal ? buildHoldTileStates(holdReveal.board) : [], [holdReveal])
    const cascadeTraceCells = useMemo(() => {
        // Reduced-motion: skip the animated cascade trace dots entirely.
        if (!lastResult?.cascadeSteps || running || reduceMotion) return []
        return buildCascadeTraceCells({
            indexes: lastResult.winningIndexes || [],
            cellPositions,
            layout: config.layout,
        })
    }, [cellPositions, config.layout, lastResult, running, reduceMotion])
    // Per-step multiplier ladder derived from the engine's cascadeFrames.
    // Consumed by the slot-cascade-mult overlay to show the active step's
    // multiplier with a pulse on each transition. Reduced-motion collapses
    // to the final step (handled inside the helper).
    const cascadeLadderSteps = useMemo(() => {
        if (!lastResult?.cascadeFrames?.length) return []
        return buildCascadeLadderSteps(lastResult.cascadeFrames, { reduceMotion })
    }, [lastResult, reduceMotion])
    // Raw bet-multiplier subtotal as the replay reveals each step.
    const cascadeLivePayout = useMemo(() => getCascadeReplaySubtotal(cascadeFrames, cascadeStepIndex), [cascadeFrames, cascadeStepIndex])
    const cascadeActiveStep = cascadeStepIndex >= 0
        ? cascadeLadderSteps.find(step => step.index === cascadeStepIndex) || null
        : null
    // Visible while a multi-frame cascade timeline is mid-replay. The final
    // pill below the reels remains; this is purely the per-step pulse so the
    // player sees the multiplier climb frame-by-frame.
    const cascadeReplayActive = cascadeStepIndex >= 0 && cascadeLadderSteps.length > 1
    const skipWinRollup = useCallback(() => {
        if (rollupRafRef.current && typeof cancelAnimationFrame !== 'undefined') {
            cancelAnimationFrame(rollupRafRef.current)
            rollupRafRef.current = null
        }
        setWinRollup(current => ({ ...current, amount: current.target }))
    }, [])
    const visibleFeatureEvents = useMemo(() => getVisibleFeatureEvents(config.id, lastResult?.featureEvents, running), [config.id, lastResult, running])
    const cover = useMemo(() => resolveImage(`/images/covers/generated/${config.id}.png`), [config.id])
    const displayGrid = useMemo(() => getSlotDisplayGrid(config, grid, cellPositions.length), [cellPositions.length, config, grid])
    const wildColumns = useMemo(() => getWildColumns(lastResult?.featureEvents), [lastResult])
    const slotSpinLabel = canUseFreeSpin
        ? `Free Spin (${freeSpins})`
        : activeBuyTier
            ? `Buy ${activeBuyTier.costMultiplier}x`
            : 'Spin'

    useEffect(() => {
        if (typeof window === 'undefined' || typeof Image === 'undefined') {
            setSlotAssetsReady(true)
            return undefined
        }

        let cancelled = false
        setSlotAssetsReady(false)
        const urls = Array.from(new Set([
            cover,
            ...(config.symbols || []).map(item => resolveImage(item.asset)),
        ].filter(Boolean)))

        const timeout = window.setTimeout(() => {
            if (!cancelled) setSlotAssetsReady(true)
        }, 2400)

        Promise.allSettled(urls.map(url => new Promise(resolve => {
            const image = new Image()
            image.onload = resolve
            image.onerror = resolve
            image.src = url
        }))).then(() => {
            if (!cancelled) setSlotAssetsReady(true)
        })

        return () => {
            cancelled = true
            window.clearTimeout(timeout)
        }
    }, [config.symbols, cover])

    return (
        <GameShell
            definition={educationDefinition}
            balance={balance}
            title="Gampo Slot Factory"
            odds={{ label: `${modeLabel} Mode · ${rtpDisclosure.label}`, note: rtpDisclosure.note }}
            accent={config.accent}
            backdrop={config.backdrop}
            primaryStage
            panel={
                <div className="slot-panel-v2" style={{ '--slot-accent': config.accent }}>
                    <div className="slot-panel-card slot-panel-template">
                        <label className="slot-panel-label" htmlFor="slot-template">Template</label>
                        <div className="slot-template-row">
                            <select
                                id="slot-template"
                                className="slot-template-select"
                                value={templateId}
                                disabled={running || autoplayActive}
                                onChange={event => setTemplateId(event.target.value)}
                            >
                                {SLOT_TEMPLATES.map(template => (
                                    <option key={template.id} value={template.id}>
                                        {template.title}
                                    </option>
                                ))}
                            </select>
                            <ChevronDown size={14} />
                        </div>
                        <p className="slot-panel-note">{config.volatility} volatility · {config.layout.cols}×{config.layout.rows} · RTP disclosure shown below</p>
                    </div>

                    <div className="slot-panel-card">
                        <label className="slot-panel-label" htmlFor="slot-bet">Bet</label>
                        <div className="slot-bet-row">
                            <input
                                id="slot-bet"
                                type="number"
                                min="0.1"
                                step="0.5"
                                value={betAmount}
                                disabled={running || autoplayActive}
                                onChange={event => setBet(event.target.value)}
                            />
                            <button type="button" onClick={() => setBet(betAmount / 2)} disabled={running || autoplayActive}>½</button>
                            <button type="button" onClick={() => setBet(betAmount * 2)} disabled={running || autoplayActive}>2×</button>
                        </div>
                        <div className="slot-panel-kpis">
                            <span><small>Stake</small><strong>{formatCredits(effectiveStake)}</strong></span>
                            <span><small>Nominal RTP{funActive ? ' · Fun' : ''}</small><strong>{(rtpDisclosure.rtp * 100).toFixed(2)}%</strong></span>
                        </div>
                    </div>

                    <div className="slot-panel-card slot-panel-speed">
                        <label className="slot-panel-label">Spin speed</label>
                        <SpinModeControl
                            value={spinMode}
                            onChange={setSpinMode}
                            disabled={running}
                            className="in-panel"
                        />
                    </div>

                    <div className="slot-panel-card slot-feature-switches">
                        <button
                            type="button"
                            className={showAutoplayDrawer ? 'active' : ''}
                            onClick={toggleAutoplay}
                            disabled={running || autoplayActive}
                        >
                            <RotateCcw size={14} /> Autoplay
                        </button>
                        {config.features?.anteBet && (
                            <button
                                type="button"
                                className={`slot-panel-ante ${anteEnabled ? 'active' : ''}`}
                                onClick={() => setAnteEnabled(value => !value)}
                                disabled={running || autoplayActive || canUseFreeSpin}
                                aria-pressed={anteEnabled}
                                title="Ante bet costs 1.25× the base bet"
                            >
                                Ante 1.25×
                            </button>
                        )}
                        {buyTiers.length > 0 && (
                            <button
                                type="button"
                                className={activeBuyTier ? 'active danger' : ''}
                                onClick={activeBuyTier ? handleClearTier : handleBuyButton}
                                disabled={running || canUseFreeSpin || autoplayActive}
                            >
                                <Ticket size={14} /> {activeBuyTier ? `Buy: ${activeBuyTier.label}` : 'Buy'}
                            </button>
                        )}
                    </div>

                    <button
                        className="slot-panel-spin"
                        type="button"
                        onClick={() => triggerManualSpin('panel')}
                        disabled={running || autoplayActive}
                        data-slot-action="spin"
                        data-ux-primary-action
                    >
                        <Play size={18} />
                        {slotSpinLabel}
                    </button>

                    <div className="slot-panel-card">
                        <button type="button" className="slot-panel-info-toggle" onClick={() => setShowInfo(v => !v)}>
                            <Info size={14} /> Feature contract <ChevronDown size={14} className={showInfo ? 'rot' : ''} />
                        </button>
                        {showInfo && <FeatureContractBody config={config} paylineMode={paylineMode} rtpDisclosure={rtpDisclosure} houseEdge={educationDefinition.houseEdge} />}
                    </div>
                </div>
            }
            aside={
                <>
                    <StatsOverlay
                        stats={session.stats}
                        definition={educationDefinition}
                        aggregateRtpNote="History may mix slot templates, modes and bonus purchases. This aggregate is not compared with the selected model."
                    />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
            secondary={
                <div className="slot-secondary" style={{ '--slot-accent': config.accent }}>
                    {renderSlotHud({
                        config, freeSpins, freeSpinSession, persistentMultiplier, persistRamp, coinMeter,
                        retriggering: retriggerFlyers.length > 0, onFreeSpinsComplete: () => slotSfx?.play?.('slots-bonus'),
                        running, wheelReveal, holdReveal, holdTiles, lastResult, gummyTumbleTotal, cascadeReplayActive,
                        baseBet: betAmount, winRollup, sparkline, visibleFeatureEvents, recentResults: session.stats.lastResults,
                    })}
                    {!stageFullscreen && renderSlotMobileDock({
                        accent: config.accent, dockPortal, canUseFreeSpin, effectiveStake, lastReturn: lastResult?.returnAmount || 0,
                        slotSpinLabel, running, autoplayActive, showAutoplayDrawer, toggleAutoplay,
                        onEditBet: () => setShowMobileBet(true), onShowInfo: () => setShowMobileInfo(true),
                        onSpin: () => triggerManualSpin('stage'),
                    })}
                    {showMobileBet && (
                        <SlotMobileBetSheet
                            betAmount={betAmount}
                            balance={balance}
                            running={running}
                            autoplayActive={autoplayActive}
                            setBet={setBet}
                            spinMode={spinMode}
                            setSpinMode={setSpinMode}
                            onClose={() => setShowMobileBet(false)}
                            onViewRules={() => { setShowMobileBet(false); setShowMobileInfo(true) }}
                        />
                    )}
                    {mobileInfoVisible && (
                        <SlotMobilePaytable title={config.title} accent={config.accent} sheetRef={mobileInfoSheetRef} onClose={() => setShowMobileInfo(false)}>
                            <FeatureContractBody config={config} paylineMode={paylineMode} rtpDisclosure={rtpDisclosure} houseEdge={educationDefinition.houseEdge} />
                        </SlotMobilePaytable>
                    )}
                    <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={SLOT_BIG_WIN_THRESHOLD} />
                    <EducationPanel
                        definition={educationDefinition}
                        betAmount={betAmount}
                        effectiveRtp={rtpDisclosure.rtp}
                        expectedGrossMultiplier={rtpDisclosure.rtp}
                        rtpLabel={rtpDisclosure.label}
                        rtpNote={`${rtpDisclosure.note} EV is for a paid base spin and any free spins it triggers, not a bonus buy or an individual free spin.`}
                        balance={balance}
                        recentProfit={recentProfit}
                    />
                </div>
            }
        >
            <div
                className={`slot-stage-v2 gs-primary-stage slot-template-${config.id} skin-${config.skin} phase-${spinPhase} ${anticipating ? 'is-anticipating' : ''} ${freeSpinSession || freeSpins > 0 ? 'is-bonus-active' : ''} ${lastResult?.featureEvents?.length ? 'has-feature-event' : ''} ${slotAssetsReady ? '' : 'is-loading'}`}
                ref={stageRef}
                data-slot-spinning={running ? 'true' : undefined}
                data-slot-cabinet="luxury"
                data-slot-art="webp"
                data-slot-theme={config.skin}
                data-slot-layout={`${config.layout.cols}x${config.layout.rows}`}
                style={{
                    '--slot-accent': config.accent,
                    '--slot-rim': config.accent,
                    '--slot-rim-soft': `color-mix(in srgb, ${config.accent}, transparent 62%)`,
                    '--slot-cover': `url(${cover})`,
                    '--slot-rows': config.layout.rows,
                    '--slot-cols': config.layout.cols,
                    '--slot-reel-spin-duration': `${getSlotReelSpinDurationMs({ mode: spinMode, reduceMotion })}ms`,
                    '--slot-cabinet-surface': cabinetAtmosphere.surface,
                    '--slot-cabinet-surface-deep': cabinetAtmosphere.surfaceDeep,
                    '--slot-cabinet-rim': cabinetAtmosphere.rim,
                    '--slot-cabinet-glow': cabinetAtmosphere.glow,
                    '--slot-cabinet-highlight': cabinetAtmosphere.highlight,
                    '--slot-cabinet-shadow': cabinetAtmosphere.shadow,
                }}
            >
                {!slotAssetsReady && (
                    <div className="slot-stage-loader" data-route-fallback="loading" role="status" aria-live="polite">
                        <div className="route-spinner" />
                        <span>Loading lab...</span>
                    </div>
                )}
                <header className="slot-stage-header" data-slot-mechanics={mechanicTags.join('|')}>
                    <div className="slot-stage-title">
                        <span className="slot-benchmark-badge">Slot Studio · {config.volatility}</span>
                        <h2>{config.title}</h2>
                        <div className="slot-stage-meta">
                            <span><Gauge size={12} /> {config.volatility}</span>
                            <span>{config.layout.cols}×{config.layout.rows}</span>
                            <span>{paylineMode}</span>
                        {mechanicTags.slice(1).map(tag => (
                            <span key={tag} className="slot-stage-mechanic" data-slot-mechanic={tag}>{tag}</span>
                        ))}
                            <button
                                type="button"
                                className={`slot-howpay-toggle ${showPaylines ? 'active' : ''}`}
                                onClick={() => setShowPaylines(v => !v)}
                                aria-pressed={showPaylines}
                            >
                                <Info size={11} /> How it pays
                            </button>
                        </div>
                    </div>
                    <div className="slot-stage-header-actions">
                        {autoplayActive && renderSlotAutoplayPill({ autoplayRemaining, activeStopChips, stopAutoplayManually })}
                        {fullscreenAvailable && (
                            <button
                                type="button"
                                className="slot-fullscreen-toggle"
                                data-slot-fullscreen
                                onClick={toggleStageFullscreen}
                                onKeyDown={event => { if (event.key === ' ') event.stopPropagation() }}
                                aria-label={stageFullscreen ? 'Exit reel fullscreen' : 'Enter reel fullscreen'}
                                aria-pressed={stageFullscreen}
                            >
                                {stageFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                                <span>{stageFullscreen ? 'Exit fullscreen' : 'Fullscreen'}</span>
                            </button>
                        )}
                    </div>
                    {config.id === 'wanted-revelation' && (
                        <div className="slot-wanted-status" role="status">
                            {mysteryReveal && !running && (
                                <p className="is-wanted-poster" key={mysteryReveal.id}>
                                    WANTED <strong>{mysteryReveal.label}</strong> REVEALED
                                </p>
                            )}
                        </div>
                    )}
                    <p className="slot-autoplay-status" role="status" aria-live="polite" aria-atomic="true">
                        {autoplayStopMessage}
                    </p>
                </header>

                {renderSlotReels({
                    config, cabinetAtmosphere, stageFullscreen, reelFrameRef, running, stoppedCols, anticipating, anticipationScatters,
                    lockedCols, toggleColLock, wildColumns, displayGrid, cellPositions, lastResult, winningCells,
                    cascadePopCells, stickyWilds, cascadeStepIndex, cascadeTraceCells, retriggerFlyers, retriggerPop,
                    showPaylines, paylinesInfo, duelReels: lastResult?.duelReels, nearMiss,
                    spinMode, reduceMotion,
                })}

                {/* a11y: polite live region announcing each spin's outcome
                    (win tier + multiplier, or "No win") for screen readers. */}
                <div className="slot-sr-only" role="status" aria-live="polite" aria-atomic="true">
                    {liveAnnounce}
                </div>

                <SlotStageControls
                    canUseFreeSpin={canUseFreeSpin}
                    buying={Boolean(activeBuyTier)}
                    effectiveStake={effectiveStake}
                    lastReturn={lastResult?.returnAmount || 0}
                    betAmount={betAmount}
                    setBet={setBet}
                    running={running}
                    autoplayActive={autoplayActive}
                    onSpin={() => triggerManualSpin('stage')}
                    spinMode={spinMode}
                    setSpinMode={setSpinMode}
                    toggleAutoplay={toggleAutoplay}
                    anteBet={Boolean(config.features?.anteBet)}
                    anteEnabled={anteEnabled}
                    onToggleAnte={() => setAnteEnabled(value => !value)}
                />

                {showIntro && (
                    <div className="slot-intro-overlay">
                        <Sparkles size={28} />
                        <h3>{config.title}</h3>
                        <p>{config.featureText}</p>
                        <button type="button" onClick={() => setShowIntro(false)}>Spin it</button>
                    </div>
                )}

                {renderSlotStageEffects({
                    running, reduceMotion, templateId: config.id, bonusCine, eventFlash,
                    featureAnnounce, coinShower, nearMiss, mysteryReveal,
                    winTierMultiplier: lastResult?.multiplier || 0,
                    winAmount: winRollup.target === lastResult?.returnAmount ? winRollup.amount : (lastResult?.returnAmount || 0),
                    winTrigger: winRollup.trigger,
                    onSkipWin: skipWinRollup,
                })}
                {bonusEndBanner && renderSlotBonusEnd({ bonusEndBanner, reduceMotion })}
                {cascadeReplayActive && (
                    <SlotCascadeReplay
                        cascadeActiveStep={cascadeActiveStep}
                        cascadeLadderSteps={cascadeLadderSteps}
                        cascadeStepIndex={cascadeStepIndex}
                        cascadeLivePayout={cascadeLivePayout}
                    />
                )}
                {showAutoplayDrawer && !running && renderSlotAutoplayDialog({
                    dialogRef: autoplayDialogRef, closeAutoplay, autoplayCount, setAutoplayCount, autoplayInfinite, setAutoplayInfinite,
                    advancedStops, setAdvancedStops, activeStopChips, autoplayActive, startAutoplay, stopAutoplayManually,
                })}
                {showBuyModal && renderSlotBonusBuy({
                    buyTiers, betAmount, approximateSpins: config.features?.scatter?.awardFreeSpins || config.features?.freeSpins?.count || 0,
                    rtpDisclosure, funActive, onPickTier: handlePickTier, onClose: () => setShowBuyModal(false),
                })}
                {showBonusPicker && renderSlotBonusPicker({
                    choices: bonusPickerChoices,
                    selectedId: bonusChoiceId,
                    pickerRef: bonusPickerRef,
                    onPick: handleBonusChoice,
                    onClose: () => {
                        if (pendingBonusAward) handleBonusChoice('balanced')
                        else {
                            setShowBonusPicker(false)
                            setPendingBonusAward(null)
                        }
                    },
                })}
            </div>

        </GameShell>
    )
}
