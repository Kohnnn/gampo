import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const fixture = vi.hoisted(() => ({ state: [], refs: [], stateCursor: 0, refCursor: 0, effects: [], outcome: null, fun: false, reduceMotion: false, animations: true, mobile: false, credit: vi.fn(), bet: vi.fn(() => true), record: vi.fn(), dialogOpener: null, resolverArgs: [] }))
vi.mock('react', async () => ({
    ...await vi.importActual('react'),
    useState(initial) {
        const index = fixture.stateCursor++
        if (!(index in fixture.state)) fixture.state[index] = typeof initial === 'function' ? initial() : initial
        return [fixture.state[index], value => { fixture.state[index] = typeof value === 'function' ? value(fixture.state[index]) : value }]
    },
    useRef(initial) { const index = fixture.refCursor++; return fixture.refs[index] ||= { current: initial } },
    useEffect: (effect, dependencies) => fixture.effects.push({ effect, dependencies }),
    useMemo: callback => callback(),
    useCallback: callback => callback,
}))
vi.mock('../../../context/CreditContext', () => ({ useCredits: () => ({ balance: 1000, placeBet: fixture.bet, addWinnings: fixture.credit, showToast: () => {} }) }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play: () => {} }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play: () => {} }) }))
vi.mock('../../../audio/useBgm', () => ({ useBgm: () => {} }))
vi.mock('../../../hooks/useSettings', () => ({ useSettings: () => ({ reduceMotion: fixture.reduceMotion, animations: fixture.animations, haptics: false, quickSpin: false }) }))
vi.mock('../../../hooks/useIsMobileViewport', () => ({ useIsMobileViewport: () => fixture.mobile }))
vi.mock('../../../hooks/useProgress', () => ({ recordFeatureEvent: () => {} }))
vi.mock('../../../utils/gameFeedback', () => ({ FEEDBACK_EVENTS: {}, playFeedback: () => {} }))
vi.mock('../../../utils/funMode', () => ({ FUN_PAYOUT_BOOST: 1.06, useFunMode: () => [fixture.fun], isFunMode: () => fixture.fun }))
vi.mock('../primitives/useNativeDialog', () => ({ default: (_open, _close, opener) => { fixture.dialogOpener = opener; return { current: null } } }))
vi.mock('../primitives', () => {
    const Empty = () => null
    return { Asset: Empty, BigWinOverlay: Empty, GameShell: Empty, HistoryDrawer: Empty, RecentResultsStrip: Empty, StatsOverlay: Empty, useGameSession: () => ({ history: [], stats: { count: 50, wins: 23, returned: 200, wagered: 250, rtp: 0.8 }, record: fixture.record, clear: () => {} }) }
})
vi.mock('./slotFactory', async () => ({
    ...await vi.importActual('./slotFactory'),
    makeInitialGrid: config => Array(config.layout.evaluation === 'megaways' ? config.layout.columnRows.reduce((sum, rows) => sum + rows, 0) : config.layout.rows * config.layout.cols).fill(config.symbols[0]),
    resolveSlotSpin: vi.fn((_config, args) => { fixture.resolverArgs.push(args); return fixture.outcome }),
}))

import SlotsGame from './SlotsGame'
import { SlotMobileBetSheet, SlotMobilePaytable, SlotStageControls } from './SlotControls'
import { SlotCascadeReplay } from './SlotStageEffects'
import EducationPanel from '../../EducationPanel'
import OddsPopup from '../primitives/OddsPopup'
import { SLOT_TEMPLATES, getSlotTemplate, resolveSlotSpin } from './slotFactory'
import StatsOverlay from '../primitives/StatsOverlay'
import WinPathOverlay from '../primitives/WinPathOverlay'
import { buildCascadeTimeline, cascadeTimelineDurationMs } from './slotsMotion'
import { claimEscape, dispatchEscape } from '../../../utils/escapeClaims'

function render(id) {
    fixture.stateCursor = 0; fixture.refCursor = 0; fixture.effects = []
    return SlotsGame({ initialTemplateId: id })
}
// These display modules have no hooks. Expand only them; GameShell and other
// stateful primitives stay shallow so the tests can drive the slot host.
const slotDisplayModules = new Set([SlotMobileBetSheet, SlotMobilePaytable, SlotStageControls, SlotCascadeReplay])

function find(node, predicate) {
    if (!node || typeof node !== 'object') return null
    if (predicate(node)) return node
    if (slotDisplayModules.has(node.type)) return find(node.type(node.props), predicate)
    for (const child of [node.props?.panel, node.props?.aside, node.props?.secondary, ...[node.props?.children, node.children].flat(Infinity)]) {
        const match = find(child, predicate)
        if (match) return match
    }
    return null
}
function autoplayEffect() {
    return fixture.effects.find(entry => entry.dependencies?.includes(5) && entry.dependencies?.includes(1000) && entry.dependencies?.some(value => typeof value === 'function'))
}
function text(node) {
    if (node == null || typeof node === 'boolean') return ''
    if (typeof node !== 'object') return String(node)
    return [node.props?.children].flat(Infinity).map(text).join('')
}

function autoplayStatus(tree) {
    return text(find(tree, node => node.props?.role === 'status' && node.props?.className === 'slot-autoplay-status'))
}

function expectHeaderOdds(tree, title, mode, rtp, edge) {
    const { definition, odds } = tree.props
    const popup = renderToStaticMarkup(<OddsPopup open definition={definition} odds={odds} />)
    expect(popup).toContain(`<h2>${title}</h2>`)
    expect(popup).toContain(`${mode} Mode · Configured nominal RTP`)
    expect(popup).toContain(`<span>RTP</span><strong class="">${rtp}</strong>`)
    expect(popup).toContain(`<span>House edge</span><strong class="">${edge}</strong>`)
}

const isWantedReveal = node => node.props?.className?.includes('is-wanted-poster')

function startAutoplay(id) {
    const tree = render(id)
    find(tree, node => node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: {} })
    find(render(id), node => node.props?.className === 'slot-auto-start').props.onClick()
    return render(id)
}
function filled(symbol, count) { return Array(count).fill(symbol) }

// Use the shipped symbol weights and resolver; only the draws are scripted.
async function fixtureRolls(id, boardAndRefills, tail) {
    const factory = await vi.importActual('./slotFactory')
    const config = factory.getSlotTemplate(id)
    let prefix = 0
    const total = config.symbols.reduce((sum, symbol) => sum + symbol.weight, 0)
    const bySymbol = new Map(config.symbols.map(({ id: symbol, weight }) => {
        const roll = (prefix + weight / 2) / total
        prefix += weight
        return [symbol, roll]
    }))
    const rolls = [...boardAndRefills.map(symbol => bySymbol.get(symbol)), ...tail]
    vi.mocked(resolveSlotSpin).mockImplementationOnce((_config, options) => {
        let cursor = 0
        const settled = factory.resolveSlotSpin(config, { ...options, rng: () => {
            const roll = rolls[cursor++]
            if (roll === undefined) throw new Error(`Unexpected resolver draw ${cursor}: ${id}`)
            return roll
        } })
        expect(cursor).toBe(rolls.length)
        return settled
    })
}

const paidReturn = tree => text(find(tree.props.secondary, node => node.props?.className?.startsWith('slot-result-banner')))
const isRawCollection = node => node.props?.className === 'slot-collect-overlay'

function outcome(id, extra = {}) {
    const config = getSlotTemplate(id)
    return { cells: Array(config.layout.rows * config.layout.cols).fill(config.symbols[0]), wins: [], winningIndexes: [], featureEvents: [], multiplier: 0, cascadeSteps: 0, coinHits: 0, triggeredFreeSpins: 0, ...extra }
}
function wantedRevealOutcome() {
    return outcome('wanted-revelation', {
        mysteryReveal: { id: 'badge', label: 'BADGE' },
        featureEvents: [{ type: 'mystery', label: 'Mystery: BADGE', symbolId: 'badge' }],
    })
}
async function spin(id) {
    let tree = render(id)
    const speed = find(tree, node => node.props?.className === 'in-panel' && typeof node.props?.onChange === 'function')
    if (speed.props.value !== 'instant') {
        speed.props.onChange('instant')
        tree = render(id)
    }
    const settled = find(tree, node => node.props?.['data-slot-action'] === 'spin').props.onClick()
    vi.advanceTimersByTime(0)
    await settled
    return render(id)
}

const cleanups = []
beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
    fixture.state = []; fixture.refs = []; fixture.effects = []; fixture.fun = false; fixture.reduceMotion = false; fixture.animations = true; fixture.mobile = false
    fixture.credit.mockClear(); fixture.bet.mockReset().mockReturnValue(true); fixture.record.mockClear(); fixture.dialogOpener = null
    fixture.resolverArgs = []
    vi.mocked(resolveSlotSpin).mockReset()
})
afterEach(() => {
    try {
        const errors = []
        for (const cleanup of cleanups.splice(0)) {
            try { cleanup() } catch (error) { errors.push(error) }
        }
        if (errors.length) throw new AggregateError(errors, 'Slots effect cleanup failed')
    } finally {
        vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals()
    }
})

describe('settled slot presentation', () => {
    it('reviews the same mounted board in native fullscreen and returns focus on exit', async () => {
        const doc = new EventTarget()
        doc.fullscreenElement = null
        doc.fullscreenEnabled = true
        const opener = { focus: vi.fn(), isConnected: true }
        doc.activeElement = opener
        doc.exitFullscreen = vi.fn(async () => {
            doc.fullscreenElement = null
            doc.dispatchEvent(new Event('fullscreenchange'))
        })
        vi.stubGlobal('document', doc)
        let tree = render('gummy-drops')
        const stage = find(tree, node => node.props?.className?.startsWith('slot-stage-v2'))
        const stageNode = {
            querySelector: () => opener,
            requestFullscreen: vi.fn(async () => {
                doc.fullscreenElement = stageNode
                doc.dispatchEvent(new Event('fullscreenchange'))
            }),
        }
        stage.ref.current = stageNode
        const cleanup = fixture.effects.find(entry => entry.dependencies?.includes(stage.ref)).effect()
        const review = find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Enter reel fullscreen')
        await review.props.onClick()
        tree = render('gummy-drops')
        expect(stageNode.requestFullscreen).toHaveBeenCalledOnce()
        expect(find(tree, node => node.props?.className?.startsWith('slot-stage-v2')).ref.current).toBe(stageNode)
        expect(find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Exit reel fullscreen')).not.toBeNull()
        expect(find(tree, node => node.props?.className === 'slot-mobile-dock')).toBeNull()
        const exit = find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Exit reel fullscreen')
        const cleanupKey = fixture.effects.find(entry => entry.dependencies?.[0] === true && entry.dependencies?.includes(exit.props.onClick)).effect()
        const releaseOverlay = claimEscape(() => true)
        const blockedEscape = new Event('keydown', { cancelable: true })
        Object.defineProperty(blockedEscape, 'key', { value: 'Escape' })
        doc.dispatchEvent(blockedEscape)
        expect(doc.exitFullscreen).not.toHaveBeenCalled()
        releaseOverlay()
        const escape = new Event('keydown', { cancelable: true })
        Object.defineProperty(escape, 'key', { value: 'Escape' })
        doc.dispatchEvent(escape)
        await Promise.resolve()
        expect(doc.exitFullscreen).toHaveBeenCalledOnce()
        expect(escape.defaultPrevented).toBe(true)
        cleanupKey()
        expect(opener.focus).toHaveBeenCalledWith({ preventScroll: true })
        expect(find(render('gummy-drops'), node => node.type === 'button' && node.props?.['aria-label'] === 'Enter reel fullscreen')).not.toBeNull()
        cleanup()
    })

    it('retains settled free-spin, cascade and coin-meter information in secondary content, never over the board', async () => {
        fixture.outcome = outcome('gummy-drops', { triggeredFreeSpins: 6, featureEvents: [
            { type: 'free-spins', freeSpins: 6, indexes: [0, 8, 16] },
            { type: 'cascade', steps: 2, label: '3x cascade chain' },
            { type: 'coin-meter', coinHits: 4, label: 'Collected 4' },
        ] })
        const tree = await spin('gummy-drops')
        const notices = node => node.props?.className === 'slot-feature-callouts'
        const secondary = find(tree.props.secondary, notices)
        expect(secondary).not.toBeNull()
        expect(find(secondary, node => node.props?.className?.includes('type-free-spins'))).not.toBeNull()
        expect(find(secondary, node => node.props?.className?.includes('type-cascade'))).not.toBeNull()
        expect(find(secondary, node => node.props?.className?.includes('type-coin-meter'))).not.toBeNull()
        const counter = find(tree.props.secondary, node => node.props?.totalAwarded > 0)
        expect(counter.props.totalAwarded).toBe(6)
        expect(counter.props.remaining).toBe(6)
        expect(find(tree.props.children, notices)).toBeNull()
    })

    for (const [mode, reduced, animations, duration] of [['normal', false, true, 1500], ['reduced', true, true, 450], ['off', false, false, 450]]) {
        it(`unmounts the Wanted reveal after ${duration}ms in ${mode} motion`, async () => {
            fixture.reduceMotion = reduced; fixture.animations = animations
            fixture.outcome = wantedRevealOutcome()
            await spin('wanted-revelation')
            cleanups.push(fixture.effects.find(entry => entry.dependencies?.[0] === fixture.outcome.mysteryReveal).effect())
            vi.advanceTimersByTime(duration - 1)
            expect(find(render('wanted-revelation'), isWantedReveal)).not.toBeNull()
            vi.advanceTimersByTime(1)
            expect(find(render('wanted-revelation'), isWantedReveal)).toBeNull()
        })
    }

    it('keeps Bass raw prizes separate from credited paid-spin and free-spin returns (QA024)', async () => {
        const id = 'bass-bayou'
        const symbols = ['rod', 'tackle', 'rank-a', 'rank-k', 'rank-q']
        const filler = count => Array.from({ length: count }, (_, index) => symbols[index % symbols.length])
        // A 6× prize plus three 1.1× scatters and no line win: 9.3× raw,
        // 1.60× calibrated, GC 8.00 total at a 5 GC base bet.
        await fixtureRolls(id, ['money', 'tag', 'tag', 'tag', ...filler(11)], [5 / 7])
        let tree = await spin(id)
        const raw = text(find(tree.props.secondary, isRawCollection))
        expect(raw).toContain('Raw collection6.00×')
        expect(raw).toContain('raw bet multipliers, not GC')
        expect(raw).toContain('Added to raw line wins, then payout scaling, caps and rounding determine the total paid return')
        expect(raw).not.toContain('Total paid return')
        expect(raw).not.toMatch(/\bGC\s+\d/)
        expect(text(find(tree, node => node.props?.className === 'money-chip'))).toBe('6.00× raw')
        expect(paidReturn(tree)).toContain('Total paid returnGC 8.00')
        expect(paidReturn(tree)).not.toContain('GC 6.00')
        const stage = find(tree, node => node.props?.className?.startsWith('slot-stage-v2'))
        expect(find(stage, node => node.props?.className?.startsWith('slot-result-banner'))).toBeNull()
        expect(find(stage, isRawCollection)).toBeNull()
        find(tree, node => node.props?.id === 'slot-bet').props.onChange({ target: { value: '9' } })
        tree = render(id)
        expect(paidReturn(tree)).toContain('Total paid returnGC 8.00')
        expect(text(find(tree.props.secondary, isRawCollection))).toContain('Raw collection6.00×')
        find(tree, node => node.props?.id === 'slot-bet').props.onChange({ target: { value: '5' } })

        // A lone 3× prize on the free spin becomes 0.52×, or GC 2.60.
        await fixtureRolls(id, ['money', ...filler(14)], [2 / 7])
        tree = await spin(id)
        expect(text(find(tree.props.secondary, isRawCollection))).toContain('Raw collection3.00×')
        expect(text(find(tree, node => node.props?.className === 'money-chip'))).toBe('3.00× raw')
        expect(paidReturn(tree)).toContain('Total paid returnGC 2.60')
        expect(paidReturn(tree)).toContain('Raw collection 3.00× · not a separate credit')
        expect(text(find(tree, node => node.props?.['aria-label'] === 'Free spin session'))).toContain('CREDITED GC 2.60')
        await vi.runAllTimersAsync()
        expect(fixture.bet.mock.calls).toEqual([[5, 'Bass Bayou Collect spin']])
        expect(fixture.credit.mock.calls).toEqual([[8, 'Bass Bayou Collect return'], [2.6, 'Bass Bayou Collect return']])
        expect(fixture.record).toHaveBeenCalledTimes(2)
        expect(fixture.record).toHaveBeenNthCalledWith(1, expect.objectContaining({ betAmount: 5, profit: 3, meta: expect.objectContaining({ freeSpin: false }) }))
        expect(fixture.record).toHaveBeenNthCalledWith(2, expect.objectContaining({ betAmount: 0, profit: 2.6, meta: expect.objectContaining({ freeSpin: true }) }))
    })

    it('omits the raw collection panel on a winning Bass spin with no prizes (QA024)', async () => {
        const id = 'bass-bayou'
        await fixtureRolls(id, filled('rod', 15), [])
        const tree = await spin(id)
        expect(paidReturn(tree)).toContain('Total paid return')
        expect(find(tree.props.secondary, isRawCollection)).toBeNull()
    })

    it('omits the raw collection panel on a non-collection template (QA024)', async () => {
        const id = 'bars'
        // Supply a positive raw total to distinguish the template guard from the zero-prize guard.
        fixture.outcome = outcome(id, { multiplier: 2, moneyTotal: 6, moneyValues: [{ index: 0, value: 6 }] })
        const tree = await spin(id)
        expect(paidReturn(tree)).toContain('Total paid return')
        expect(find(tree.props.secondary, isRawCollection)).toBeNull()
    })

    it('closes the native autoplay modal from its cancel event', () => {
        let tree = render('mummy-cascade')
        find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: {} })
        tree = render('mummy-cascade')
        const dialog = find(tree, node => node.type === 'dialog' && node.props?.['aria-label'] === 'Autoplay configuration')
        const opener = fixture.dialogOpener
        expect(opener).not.toBeNull()
        expect(opener.current).toEqual({})
        const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() }
        dialog.props.onCancel(event)
        expect(event.preventDefault).toHaveBeenCalledOnce()
        expect(find(render('mummy-cascade'), node => node.type === 'dialog')).toBeNull()
    })

    it('waits for a real zero-additional-cascade board replay before mounting the measured win overlay', async () => {
        const actual = await vi.importActual('./slotFactory')
        const config = actual.getSlotTemplate('phoenix-megaways')
        const positions = actual.getCellPositions(config)
        const rolls = positions.map(({ col }) => [0.01, 0.01, 0.01, 0.3, 0.5, 0.7][col])
        rolls.push(...positions.filter(position => position.col < 3).map(({ col }) => [0.01, 0.06, 0.15][col]))
        fixture.outcome = actual.resolveSlotSpin(config, { rng: () => rolls.shift() ?? 0.5 })
        expect(fixture.outcome.cascadeSteps).toBe(0)
        expect(fixture.outcome.cascadeFrames).toHaveLength(2)
        let tree = await spin('phoenix-megaways')
        expect(find(tree, node => node.props?.className?.includes('cascade-pop'))).not.toBeNull()
        expect(find(tree, node => node.type === WinPathOverlay)).toBeNull()
        const replayMs = cascadeTimelineDurationMs(buildCascadeTimeline(fixture.outcome.cascadeFrames)) + 120
        vi.advanceTimersByTime(replayMs)
        tree = render('phoenix-megaways')
        expect(find(tree, node => node.props?.className?.includes('cascade-pop'))).toBeNull()
        expect(find(tree, node => node.type === WinPathOverlay)).not.toBeNull()
    })

    it('gives the selected template and applied Fun nominal return to the educational surface', () => {
        fixture.fun = true
        const props = find(render('bars'), node => node.type === EducationPanel).props
        expect(props.definition.name).toBe('Bars')
        expect(props.effectiveRtp).toBeCloseTo(1.007, 10)
        expect(props.expectedGrossMultiplier).toBe(props.effectiveRtp)
        expect(props.winProbability).toBeUndefined()
        expect(props.rtpNote).toContain('Fun on')
    })

    it.each(['bars', 'phoenix-megaways'])('does not render the removed fake freeze bar for %s (QA034)', template => {
        const tree = render(template)
        expect(find(tree, node => node.props?.['aria-label'] === 'Freeze columns')).toBeNull()
        expect(text(tree)).not.toContain('Animation only · symbols still change')
    })

    it('exposes each Megaways reel column as a native toggle that cannot start a round', () => {
        const template = 'phoenix-megaways'
        const column = () => find(render(template), node => node.props?.className?.split(' ').includes('slot-megaways-col'))
        const initial = column()
        expect(initial.type).toBe('button')
        expect(initial.props).toMatchObject({ type: 'button', disabled: false, 'aria-label': 'Freeze column 1 reel animation', 'aria-pressed': false })
        initial.props.onClick()
        const frozen = column()
        expect(frozen.props).toMatchObject({ 'aria-label': 'Unfreeze column 1 reel animation', 'aria-pressed': true })
        frozen.props.onClick()
        expect(column().props['aria-label']).toBe('Freeze column 1 reel animation')
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
        expect(fixture.resolverArgs).toHaveLength(0)
    })

    it('does not expose manual column freezes on fixed-grid reels (QA034)', async () => {
        const tree = render('bars')
        expect(find(tree, node => node.props?.['aria-label'] === 'Freeze column 1 reel animation')).toBeNull()
        fixture.outcome = outcome('bars', { multiplier: 1 })
        await spin('bars')
        expect(fixture.resolverArgs).toHaveLength(1)
        expect(fixture.resolverArgs[0]).not.toHaveProperty('lockedCols')
        expect(Object.keys(fixture.resolverArgs[0]).sort()).toEqual([
            'bonusBuy', 'buyTier', 'freeSpin', 'persistentMultiplier', 'stickyWilds',
        ])
    })

    it('clears the Wanted reveal during and after a spin without a new reveal (QA023)', async () => {
        fixture.outcome = wantedRevealOutcome()
        let tree = await spin('wanted-revelation')
        expect(find(tree, isWantedReveal)).not.toBeNull()
        // Observe both phases of the next spin before the old reveal could expire.
        find(tree, node => node.props?.value === 'instant' && typeof node.props?.onChange === 'function').props.onChange('normal')
        tree = render('wanted-revelation')
        fixture.outcome = outcome('wanted-revelation')
        const settled = find(tree, node => node.props?.['data-slot-action'] === 'spin').props.onClick()
        vi.advanceTimersByTime(1)
        tree = render('wanted-revelation')
        const skip = find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Skip animation')
        expect(skip).not.toBeNull()
        expect(find(tree, isWantedReveal)).toBeNull()
        skip.props.onClick()
        await settled
        expect(find(render('wanted-revelation'), isWantedReveal)).toBeNull()
    })

    it('shows the Wanted reveal in the stage header without covering the reels or duplicating the announcement (QA023)', async () => {
        fixture.outcome = wantedRevealOutcome()
        const tree = await spin('wanted-revelation')
        const header = find(tree.props.children, node => node.props?.className === 'slot-stage-header')
        const badge = find(header, isWantedReveal)
        expect(text(badge)).toBe('WANTED BADGE REVEALED')
        expect(find(header, node => node.props?.role === 'status' && find(node, isWantedReveal) === badge)).not.toBeNull()
        const frame = find(tree.props.children, node => node.props?.className?.split(' ').includes('slot-reel-frame-v2'))
        expect(find(frame, isWantedReveal)).toBeNull()
        expect(find(tree.props.secondary, isWantedReveal)).toBeNull()

        const visit = (node, callback) => {
            if (!node || typeof node !== 'object') return
            callback(node)
            for (const child of [node.props?.panel, node.props?.secondary, ...[node.props?.children].flat(Infinity)]) visit(child, callback)
        }
        const announcements = []
        visit(tree, node => {
            if (node.props?.role === 'status' || ['polite', 'assertive'].includes(node.props?.['aria-live'])) {
                const message = text(node)
                if (message.includes('BADGE')) announcements.push(message)
            }
        })
        expect(announcements).toEqual(['WANTED BADGE REVEALED'])
        expect(text(find(tree.props.secondary, node => node.props?.className === 'slot-feature-events'))).toContain('Mystery: BADGE')

        const cells = []
        visit(frame, node => {
            if (node.props?.['data-slot-cell-index'] !== undefined) cells.push(node)
        })
        // 5x4 lines board: every cell still carries its own resolved symbol label.
        expect(cells).toHaveLength(20)
        expect(cells.filter(cell => find(cell, node => node.props?.['data-slot-symbol-label'] !== undefined))).toHaveLength(20)
    })

    it('opens Autoplay as a native dialog with a persistent opener for focus return (QA026)', () => {
        // The dialog element itself is modal (see useNativeDialog.test.js for
        // Escape/Tab/backdrop). What SlotsGame owes the finding is: a real
        // <dialog>, an opener ref that outlives the drawer, and closing that
        // does not start a spin.
        const opener = { focus: vi.fn(), isConnected: true }
        let tree = render('mummy-cascade')
        find(tree, node => node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: opener })
        tree = render('mummy-cascade')
        const dialog = find(tree, node => node.type === 'dialog')
        expect(dialog.props['aria-label']).toBe('Autoplay configuration')
        expect(fixture.dialogOpener.current).toBe(opener)
        dialog.props.onCancel({ preventDefault: vi.fn(), stopPropagation: vi.fn() })
        tree = render('mummy-cascade')
        expect(find(tree, node => node.type === 'dialog')).toBeNull()
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.credit).not.toHaveBeenCalled()
    })

    it('states the autoplay counting policy it actually implements (QA035)', () => {
        // The historical finding was a stop after two rounds. The policy the code
        // enforces — accepted completed rounds, free spins included, busy
        // attempts excluded — is only honest if the dialog says so.
        let tree = render('mummy-cascade')
        find(tree, node => node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: {} })
        tree = render('mummy-cascade')
        const dialog = find(tree, node => node.type === 'dialog')
        const copy = text(find(dialog, node => node.props?.className === 'slot-panel-note'))
        expect(copy).toContain('Counts completed rounds, including free spins')
        expect(copy).toContain('Busy attempts do not count')
    })

    for (const template of [...SLOT_TEMPLATES, { id: undefined, title: 'generic' }]) {
        for (const fun of [false, true]) {
            it(`shares the selected model across every surface: ${template.title}, Fun ${fun}`, () => {
                fixture.fun = fun
                const tree = render(template.id)
                const config = getSlotTemplate(template.id)
                const expected = config.rtpTarget * (fun ? 1.06 : 1)
                const rtp = `${(expected * 100).toFixed(2)}%`
                const edge = `${((1 - expected) * 100).toFixed(2)}%`
                expectHeaderOdds(tree, config.title, fun ? 'Fun' : 'Serious', rtp, edge)
                expect(text(tree.props.panel)).toContain(`Nominal RTP${fun ? ' · Fun' : ''}${rtp}`)
                const education = find(tree, node => node.type === EducationPanel)
                const coach = text(EducationPanel(education.props))
                expect(coach).toContain(`How to Play${config.title}`)
                expect(coach).toContain(`Configured nominal RTP${rtp}`)
                expect(coach).toContain(`House edge${edge}`)
                const aside = find(tree, node => node.props?.aggregateRtpNote)
                const stats = renderToStaticMarkup(<StatsOverlay {...aside.props} />)
                expect(stats).toContain(`<span>Selected nominal RTP</span><strong class="">${rtp}</strong>`)
                expect(stats).toContain(`Selected house edge: ${edge}`)
                expect(stats).not.toContain('data-ev-verdict')
                find(tree, node => node.props?.className === 'slot-panel-info-toggle').props.onClick()
                const info = find(render(template.id), node => node.props?.rtpDisclosure)
                expect(text(info.type(info.props))).toContain(`Configured nominal RTP${rtp}House edge${edge}`)

                fixture.mobile = true
                find(render(template.id), node => node.props?.['aria-label'] === 'View paytable and rules').props.onClick()
                const sheet = find(render(template.id), node => node.props?.['aria-label'] === `${config.title} paytable and rules`)
                const mobileInfo = find(sheet, node => node.type === info.type)
                expect(text(mobileInfo.type(mobileInfo.props))).toContain(`Configured nominal RTP${rtp}House edge${edge}`)
                const renderedUi = `${text(tree.props.panel)} ${text(tree.props.children)}`
                expect(renderedUi).not.toMatch(/Benchmark ·|Benchmarked against|Hacksaw-style|Stake Scarab|Stake Bars|Stake Blue|Big Bass/i)
            })
        }
    }

    it('keeps Gummy tumble subtotals distinct from paid and free-spin credits, including a zero return (QA024)', async () => {
        const id = 'gummy-drops'
        const paySymbols = ['bear', 'heart', 'ring', 'rank-a', 'rank-k', 'rank-q', 'rank-j']
        const filler = except => paySymbols.filter(symbol => symbol !== except).flatMap(symbol => filled(symbol, 7))
        // Bear group pays 7×, the heart refill pays 7.60×, then the
        // landed 100× orbs and five scatters scale to a 0.64× return.
        await fixtureRolls(id, [
            ...filled('bear', 8), ...filler('bear'), ...filled('lollipop', 5), ...filled('orb', 9),
            'heart', ...filled('orb', 15),
        ], filled(0.999, 24))
        let tree = await spin(id)
        const replay = page => text(find(page, node => node.props?.className === 'slot-cascade-mult'))
        expect(replay(tree)).toContain('7.00× raw · not GC')
        expect(replay(tree)).toContain('payout scaling, caps and rounding')
        expect(paidReturn(tree)).toContain('Total paid returnGC 3.20')
        await vi.runAllTimersAsync()
        tree = render(id)
        expect(replay(tree)).toBe('')
        expect(paidReturn(tree)).toContain('Raw tumble subtotal 14.60× · not GC')

        // Exact same three raw groups: 0.32× + 0.80× + 1.50×.
        // Low orbs scale to zero; high orbs scale to 0.17×.
        const freeBoard = [
            ...filled('rank-j', 8), ...filler('rank-j'), ...filled('orb', 14),
            'rank-q', ...filled('orb', 7), 'rank-k', ...filled('orb', 15),
        ]
        await fixtureRolls(id, freeBoard, filled(0, 36))
        tree = await spin(id)
        expect(replay(tree)).toContain('0.32× raw · not GC')
        await vi.runAllTimersAsync()
        tree = render(id)
        expect(paidReturn(tree)).toContain('Total paid returnGC 0.00')
        expect(paidReturn(tree)).toContain('Raw tumble subtotal 2.62× · not GC')
        expect(text(find(tree, node => node.props?.className === 'slot-cascade-overlay'))).not.toContain('paid')
        expect(fixture.credit).toHaveBeenCalledExactlyOnceWith(3.2, 'Gummy Drops return')

        fixture.reduceMotion = true
        await fixtureRolls(id, freeBoard, filled(0.999, 36))
        tree = await spin(id)
        expect(replay(tree)).toBe('')
        expect(paidReturn(tree)).toContain('Total paid returnGC 0.85')
        expect(paidReturn(tree)).toContain('Raw tumble subtotal 2.62× · not GC')
        expect(text(find(tree, node => node.props?.['aria-label'] === 'Free spin session'))).toContain('CREDITED GC 0.85')
        await vi.runAllTimersAsync()
        expect(fixture.bet.mock.calls).toEqual([[5, 'Gummy Drops spin']])
        expect(fixture.credit.mock.calls).toEqual([[3.2, 'Gummy Drops return'], [0.85, 'Gummy Drops return']])
        expect(fixture.record).toHaveBeenCalledTimes(3)
        expect(fixture.record).toHaveBeenNthCalledWith(2, expect.objectContaining({ betAmount: 0, profit: 0, meta: expect.objectContaining({ freeSpin: true }) }))
        expect(fixture.record).toHaveBeenNthCalledWith(3, expect.objectContaining({ betAmount: 0, profit: 0.85, meta: expect.objectContaining({ freeSpin: true }) }))
    })

    for (const mode of ['normal', 'turbo', 'instant']) it(`counts ten accepted Mummy ${mode} rounds including free rounds, waiting through replay`, async () => {
        const id = 'mummy-cascade'
        let tree = render(id)
        find(tree, node => node.props?.value === 'normal' && node.props?.onChange).props.onChange(mode)
        tree = render(id)
        find(tree, node => node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: {} })
        tree = render(id)
        find(tree, node => node.props?.className === 'slot-auto-start').props.onClick()
        const cells = outcome(id).cells
        for (let round = 0; round < 10; round += 1) {
            fixture.outcome = outcome(id, { multiplier: 0.2, cascadeSteps: 1, cascadeFrames: [
                { cells, winCells: [0], stepPayout: 1, stepMultiplier: 1 },
                { cells, winCells: [], stepPayout: 0, stepMultiplier: 2 },
            ], featureEvents: round === 0 ? [{ type: 'free-spins', freeSpins: 20, indexes: [] }] : [] })
            render(id)
            autoplayEffect().effect()
            await vi.advanceTimersByTimeAsync(mode === 'instant' ? 221 : 220)
            if (mode !== 'instant') {
                tree = render(id)
                find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Skip animation').props.onClick()
                await Promise.resolve()
            }
            tree = render(id)
            expect(fixture.credit).toHaveBeenCalledTimes(round + 1)
            // Running is false during replay: readiness must still block a fresh round.
            autoplayEffect().effect()
            await vi.advanceTimersByTimeAsync(250)
            expect(fixture.credit).toHaveBeenCalledTimes(round + 1)
            await vi.advanceTimersByTimeAsync(1000)
        }
        tree = render(id)
        expect(find(tree, node => node.props?.className === 'slot-autoplay-pill')).toBeNull()
        expect(autoplayStatus(tree)).toBe('Autoplay stopped: selected round count completed.')
        expect(find(tree, node => node.props?.totalAwarded === 20).props.remaining).toBe(11)
        expect(fixture.bet).toHaveBeenCalledTimes(1)
        expect(fixture.record).toHaveBeenCalledTimes(10)
        expect(fixture.record.mock.calls.filter(([entry]) => entry.meta.freeSpin)).toHaveLength(9)
    })

    it('stops autoplay on a rejected debit without consuming a round (QA035)', async () => {
        // A rejected bet is not an accepted round: it must end the session, leave
        // the count untouched and pay nothing. The historical finding was the
        // opposite shape — the count draining without rounds behind it.
        fixture.bet.mockReturnValue(false)
        const id = 'mummy-cascade'
        let tree = render(id)
        find(tree, node => node.props?.value === 'normal' && node.props?.onChange).props.onChange('instant')
        tree = render(id)
        find(tree, node => node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: {} })
        tree = render(id)
        find(tree, node => node.props?.className === 'slot-auto-start').props.onClick()
        fixture.outcome = outcome(id, { multiplier: 1 })
        render(id)
        autoplayEffect().effect()
        await vi.advanceTimersByTimeAsync(221)
        tree = render(id)
        expect(fixture.bet).toHaveBeenCalledOnce()
        expect(fixture.bet).toHaveReturnedWith(false)
        expect(fixture.credit).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
        expect(find(tree, node => node.props?.className === 'slot-autoplay-pill')).toBeNull()
        expect(autoplayStatus(tree)).toBe('Autoplay stopped: not enough credits.')
    })

    it('reports an unexpected spin error separately from insufficient credits (QA035)', async () => {
        const id = 'mummy-cascade'
        const reportError = vi.spyOn(console, 'error').mockImplementation(() => {})
        cleanups.push(() => reportError.mockRestore())
        fixture.bet.mockImplementationOnce(() => { throw new Error('Spin failed') })
        startAutoplay(id)
        autoplayEffect().effect()
        await vi.advanceTimersByTimeAsync(220)
        const tree = render(id)
        expect(find(tree, node => node.props?.className === 'slot-autoplay-pill')).toBeNull()
        expect(autoplayStatus(tree)).toBe('Autoplay stopped: a spin error occurred.')
        expect(fixture.record).not.toHaveBeenCalled()
    })

    it('does not accept another spin after resolution throws following a debit (QA035)', async () => {
        const id = 'mummy-cascade'
        const reportError = vi.spyOn(console, 'error').mockImplementation(() => {})
        cleanups.push(() => reportError.mockRestore())
        vi.mocked(resolveSlotSpin).mockImplementationOnce(() => { throw new Error('Outcome resolution failed') })
        fixture.outcome = outcome(id, { multiplier: 1 })
        startAutoplay(id)
        autoplayEffect().effect()
        await vi.advanceTimersByTimeAsync(220)

        const tree = render(id)
        expect(fixture.bet).toHaveBeenCalledOnce()
        expect(fixture.bet).toHaveReturnedWith(true)
        expect(resolveSlotSpin).toHaveBeenCalledOnce()
        expect(autoplayStatus(tree)).toBe('Autoplay stopped: a spin error occurred.')
        find(tree, node => node.props?.['aria-label'] === 'Spin').props.onClick()
        await vi.advanceTimersByTimeAsync(2500)
        expect(fixture.bet).toHaveBeenCalledOnce()
        expect(resolveSlotSpin).toHaveBeenCalledOnce()
        expect(fixture.credit).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
        expect(autoplayStatus(render(id))).toBe('Autoplay stopped: a spin error occurred.')
    })

    it('cancels the queued autoplay spin when Stop is pressed during the gap (QA035)', async () => {
        const id = 'mummy-cascade'
        const message = 'Autoplay stopped: you pressed Stop.'
        fixture.outcome = outcome(id, { multiplier: 1 })
        startAutoplay(id)
        autoplayEffect().effect()
        await vi.advanceTimersByTimeAsync(110)

        const tree = render(id)
        find(tree, node => node.props?.['aria-label'] === 'Stop autoplay').props.onClick()
        expect(autoplayStatus(render(id))).toBe(message)

        await vi.advanceTimersByTimeAsync(2500)
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.credit).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
        expect(autoplayStatus(render(id))).toBe(message)
    })

    it('does not report count completion when a template switch resets active autoplay (QA035)', async () => {
        const id = 'mummy-cascade'
        const nextId = 'bars'
        fixture.outcome = outcome(id)
        startAutoplay(id)
        autoplayEffect().effect()

        // Drive a route template change through the prop, not the disabled selector.
        render(nextId)
        fixture.effects.find(({ dependencies }) => dependencies?.length === 1 && dependencies[0] === nextId).effect()
        const switched = render(nextId)
        expect(switched.props.definition.name).toBe('Bars')
        expect(find(switched, node => node.props?.className === 'slot-autoplay-pill')).not.toBeNull()

        // Both effects belong to the same render; the scheduler still sees active state.
        fixture.effects.find(({ dependencies }) => dependencies?.[0]?.id === nextId && typeof dependencies[1] === 'function').effect()
        autoplayEffect().effect()
        await vi.advanceTimersByTimeAsync(221)

        const tree = render(nextId)
        expect(find(tree, node => node.props?.className === 'slot-autoplay-pill')).toBeNull()
        expect(autoplayStatus(tree)).toBe('')
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
    })

    it.each(['settlement', 'restart'])('keeps the manual stop reason from being overwritten by pending %s (QA035)', async next => {
        const id = 'mummy-cascade'
        fixture.outcome = outcome(id, { multiplier: 1 })
        startAutoplay(id)
        autoplayEffect().effect()
        await vi.advanceTimersByTimeAsync(220)
        let tree = render(id)
        find(tree, node => node.props?.['aria-label'] === 'Stop autoplay').props.onClick()
        tree = render(id)
        expect(autoplayStatus(tree)).toBe('Autoplay stopped: you pressed Stop.')
        expect(fixture.record).not.toHaveBeenCalled()

        // Stop leaves the accepted round's Skip control and settlement intact.
        find(tree, node => node.props?.['aria-label'] === 'Skip animation').props.onClick()
        if (next === 'restart') startAutoplay(id)
        await Promise.resolve()
        tree = render(id)
        expect(fixture.bet).toHaveBeenCalledOnce()
        expect(fixture.record).toHaveBeenCalledOnce()
        if (next === 'restart') {
            expect(autoplayStatus(tree)).toBe('')
            expect(text(find(tree, node => node.props?.className === 'slot-autoplay-pill'))).toContain('10')
        } else {
            expect(autoplayStatus(tree)).toBe('Autoplay stopped: you pressed Stop.')
            find(tree, node => node.props?.['aria-label'] === 'Spin').props.onClick()
            expect(autoplayStatus(render(id))).toBe('')
        }
    })

    it.each([
        ['feature', [0, 1], { multiplier: 10, featureEvents: [{ type: 'free-spins', freeSpins: 4, indexes: [] }] }, 'feature triggered (Free spins).', 4],
        ['net gain limit', [5], { multiplier: 41 }, 'net gain limit reached (GC 200.00).', 0],
    ])('reports the configured %s after an accepted round (QA035)', async (_label, armed, result, message, awarded) => {
        const id = 'mummy-cascade'
        let tree = render(id)
        find(tree, node => node.props?.value === 'normal' && node.props?.onChange).props.onChange('instant')
        tree = render(id)
        find(tree, node => node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: {} })
        tree = render(id)
        const checkboxes = []
        const collect = node => {
            if (!node || typeof node !== 'object') return
            if (node.type === 'input' && node.props?.type === 'checkbox') checkboxes.push(node)
            ;[node.props?.children].flat(Infinity).forEach(collect)
        }
        collect(find(tree, node => node.type === 'dialog'))
        // The feature case also hits the big-win threshold; feature has priority.
        for (const index of armed) checkboxes[index].props.onChange({ target: { checked: true } })
        tree = render(id)
        // The drawer writes React state; the running session reads a ref that a
        // sync effect mirrors into it. Nothing in this harness runs effects
        // automatically, so mirror it explicitly before starting.
        const stops = fixture.state.find(value => value && typeof value === 'object' && 'stopOnFeature' in value)
        fixture.effects.find(entry => entry.dependencies?.length === 1 && entry.dependencies[0] === stops).effect()
        find(tree, node => node.props?.className === 'slot-auto-start').props.onClick()
        fixture.outcome = outcome(id, result)
        render(id)
        autoplayEffect().effect()
        // Settle the instants that finish the round AND let the outcome callback
        // run, so the stop predicate is evaluated before the assertion.
        await vi.advanceTimersByTimeAsync(221)
        await vi.advanceTimersByTimeAsync(0)
        tree = render(id)
        // One accepted round settled, then the stop condition ended the session.
        expect(fixture.credit).toHaveBeenCalledOnce()
        expect(fixture.record).toHaveBeenCalledOnce()
        expect(find(tree, node => node.props?.className === 'slot-autoplay-pill')).toBeNull()
        expect(autoplayStatus(tree)).toBe(`Autoplay stopped: ${message}`)
        // The remaining count is not charged against the player: free spins stay.
        if (awarded) expect(find(tree, node => typeof node.props?.totalAwarded === 'number').props.remaining).toBe(awarded)
    })

    it('does not spend a round on an autoplay attempt that lands while a spin is in flight (QA035)', async () => {
        // The historical early stop: an autoplay tick landing while another spin
        // owns the lock resolves `{skipped:true}` — no debit, no round, no ledger
        // entry. The tick must be retried, not charged against the count.
        const id = 'mummy-cascade'
        let tree = render(id)
        find(tree, node => node.props?.value === 'normal' && node.props?.onChange).props.onChange('turbo')
        tree = render(id)
        find(tree, node => node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: {} })
        tree = render(id)
        find(tree, node => node.props?.className === 'slot-auto-start').props.onClick()
        fixture.outcome = outcome(id, { multiplier: 1 })
        render(id)
        autoplayEffect().effect()
        // Take a manual spin that is still animating when the 220 ms autoplay
        // tick fires (turbo reels are mid-flight well past that point).
        find(render(id), node => node.props?.['data-slot-action'] === 'spin').props.onClick()
        vi.advanceTimersByTime(0)
        await vi.advanceTimersByTimeAsync(220)
        tree = render(id)
        expect(find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Skip animation')).not.toBeNull()
        // Rejected busy attempt: no round spent, no credit booked, no ledger row.
        expect(text(find(tree, node => node.props?.className === 'slot-autoplay-pill'))).toContain('10')
        expect(autoplayStatus(tree)).toBe('')
        expect(fixture.bet).toHaveBeenCalledOnce()
        expect(fixture.record).not.toHaveBeenCalled()

        // Settle the manual round, then let the retried tick run for real.
        find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Skip animation').props.onClick()
        await Promise.resolve()
        expect(fixture.record).toHaveBeenCalledOnce()
        render(id)
        autoplayEffect().effect()
        await vi.advanceTimersByTimeAsync(220)
        tree = render(id)
        find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Skip animation').props.onClick()
        await Promise.resolve()
        tree = render(id)
        expect(text(find(tree, node => node.props?.className === 'slot-autoplay-pill'))).toContain('9')
        expect(fixture.bet).toHaveBeenCalledTimes(2)
    })

    it('updates the selected model immediately after template and mode switches', () => {
        let tree = render()
        find(tree, node => node.props?.id === 'slot-template').props.onChange({ target: { value: 'bars' } })
        fixture.fun = true
        tree = render()
        expect(tree.props.definition.name).toBe('Bars')
        expect(tree.props.definition.rtp).toBeCloseTo(1.007, 12)
        fixture.fun = false
        find(tree, node => node.props?.id === 'slot-template').props.onChange({ target: { value: 'gummy-drops' } })
        expect(render().props.definition.rtp).toBe(0.94)
    })
})

describe('slots manual Spin and Space guard', () => {
    function matches(selectorList, selectors) {
        return selectorList.split(',').some(selector => {
            const [base, excluded] = selector.trim().split(':not(')
            return selectors.includes(base) && (!excluded || !selectors.includes(excluded.slice(0, -1)))
        })
    }

    function spinButton(tree, surface) {
        return find(tree, node => node.props?.['data-slot-action'] === 'spin' && node.props.className.split(' ').includes(surface))
    }

    function expectNoRound() {
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.credit).not.toHaveBeenCalled()
        expect(fixture.resolverArgs).toHaveLength(0)
        expect(fixture.record).not.toHaveBeenCalled()
    }

    function keyboardTarget(tagName, { attributes = {}, selectors = [], parentElement = null, isContentEditable = false } = {}) {
        const target = {
            tagName,
            parentElement,
            isContentEditable,
            getAttribute: name => attributes[name] ?? null,
            closest(selectorList) {
                return matches(selectorList, [tagName.toLowerCase(), ...selectors])
                    ? target
                    : parentElement?.closest(selectorList) ?? null
            },
        }
        return target
    }

    function renderedDialog(node, style = { display: 'flex', opacity: '1' }) {
        const selectors = (node.props.className?.split(/\s+/) ?? []).map(name => `.${name}`)
        if (node.props.role === 'dialog') selectors.push('[role="dialog"]')
        if (node.props['aria-modal'] === 'true') selectors.push('[aria-modal="true"]')
        return {
            selectors,
            getAttribute: name => node.props[name] ?? null,
            ownerDocument: { defaultView: { getComputedStyle: () => style } },
        }
    }

    // The suite runs without a DOM, so `window` is a recording stub. Renders the
    // real component, executes its recorded effects (registering the shipped
    // keydown listener) and presses Space on a real Event — no copy of the guard.
    function mount(prepare, id = 'bars') {
        const listeners = new Map()
        const dialogs = []
        const doc = new EventTarget()
        doc.body = { nodeType: 1 }
        doc.querySelectorAll = selectorList => dialogs.filter(({ selectors }) => matches(selectorList, selectors))
        vi.stubGlobal('document', doc)
        vi.stubGlobal('window', {
            setTimeout: (fn, ms) => setTimeout(fn, ms),
            clearTimeout: id => clearTimeout(id),
            addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) || []), fn]),
            removeEventListener: (type, fn) => listeners.set(type, (listeners.get(type) || []).filter(entry => entry !== fn)),
            dispatchEvent: event => {
                for (const fn of [...(listeners.get(event.type) || [])]) fn(event)
                return !event.defaultPrevented
            },
        })
        fixture.outcome = outcome(id)
        const tree = render(id)
        let refreshShortcut
        for (const [index, entry] of fixture.effects.entries()) {
            const priorListeners = listeners.get('keydown')
            let cleanup = entry.effect()
            if (listeners.get('keydown') !== priorListeners) {
                refreshShortcut = () => {
                    cleanup()
                    cleanup = fixture.effects[index].effect()
                }
            }
            if (typeof cleanup === 'function') cleanups.push(() => cleanup())
        }
        const rerender = () => {
            const nextTree = render(id)
            refreshShortcut()
            return nextTree
        }
        if (prepare) {
            prepare(tree)
            rerender()
        }
        const send = event => {
            for (const fn of [...(listeners.get('keydown') || [])]) fn(event)
            return event
        }
        const press = (as = {}, target = keyboardTarget('DIV')) => send(Object.defineProperties(new Event('keydown', { cancelable: true }), {
            key: { value: ' ' }, code: { value: 'Space' }, target: { value: target },
            repeat: { value: false }, ctrlKey: { value: false }, metaKey: { value: false }, altKey: { value: false }, shiftKey: { value: false },
            ...as,
        }))
        return { press, send, dialogs, rerender }
    }

    it.each([
        ['Game tools button', keyboardTarget('BUTTON')],
        ['icon inside the Mute button', keyboardTarget('svg', { parentElement: keyboardTarget('BUTTON') })],
        ['sidebar summary', keyboardTarget('SUMMARY')],
        ['link', keyboardTarget('A', { attributes: { href: '/hub' }, selectors: ['a[href]'] })],
        ['reel Freeze control', keyboardTarget('DIV', { attributes: { role: 'button' }, selectors: ['[role="button"]'] })],
        ['Spin button', keyboardTarget('BUTTON', { selectors: ['[data-slot-action="spin"]'] })],
    ])('leaves Space to the %s without placing a paid round', (_name, target) => {
        const page = mount()
        const event = page.press({}, target)
        expect(event.defaultPrevented).toBe(false)
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
    })

    it.each([
        ['native Game odds dialog', ['dialog[open]'], { 'aria-label': 'Game odds and probability' }],
        ['Keyboard shortcuts overlay', ['[role="dialog"]', '[aria-modal="true"]', 'dialog[open]'], {
            role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Keyboard shortcuts',
        }],
    ])('blocks playfield Space while the %s is open and restores it on close', (_name, selectors, attributes) => {
        const page = mount()
        page.dialogs.push({ selectors, getAttribute: name => attributes[name] ?? null })
        expect(page.press({}, keyboardTarget('BUTTON')).defaultPrevented).toBe(false)
        expect(page.press().defaultPrevented).toBe(false)
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()

        page.dialogs.pop()
        expect(page.press().defaultPrevented).toBe(true)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(5, 'Bars spin')
    })

    it('spins once from playfield Space with the Volume mixer open but yields to a mixer control', () => {
        const page = mount()
        const selectors = ['[role="dialog"]']
        const mixer = keyboardTarget('DIV', { attributes: { role: 'dialog', 'aria-label': 'Volume mixer' }, selectors })
        mixer.selectors = selectors
        const computedStyle = { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' }
        mixer.ownerDocument = { defaultView: { getComputedStyle: () => computedStyle } }
        page.dialogs.push(mixer)

        document.activeElement = keyboardTarget('BUTTON', { attributes: { 'aria-label': 'Mute music' }, parentElement: mixer })
        expect(page.press({}, document.activeElement).defaultPrevented).toBe(false)
        expect(fixture.bet).not.toHaveBeenCalled()

        document.activeElement = keyboardTarget('DIV')
        const event = page.press({}, document.activeElement)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(5, 'Bars spin')
        expect(event.defaultPrevented).toBe(true)
    })

    it.each([
        ['Adjust Bet', 'Edit bet', 'slot-mobile-bet-sheet-backdrop'],
        ['paytable', 'View paytable and rules', 'slot-mobile-info-backdrop'],
    ])('lets the fullscreen stage Spin above an open %s but not a native modal', async (_label, opener, backdropClass) => {
        fixture.mobile = true
        const page = mount(tree => find(tree, node => node.props?.['aria-label'] === opener).props.onClick())
        document.fullscreenEnabled = true
        let tree = page.rerender()
        const stage = () => tree.props.children
        const fullscreenButton = label => find(stage(), node => node.props?.['aria-label'] === label)
        const backdrop = find(tree.props.secondary, node => node.props?.className === backdropClass)
        page.dialogs.push(renderedDialog(backdrop))
        expect(page.press().defaultPrevented).toBe(false)
        expectNoRound()

        const stageNode = {
            querySelector: () => null,
            querySelectorAll: () => [], // Neither the dock sheet nor the portaled modal is a stage descendant.
            async requestFullscreen() {
                document.fullscreenElement = stageNode
                document.dispatchEvent(new Event('fullscreenchange'))
            },
        }
        stage().ref.current = stageNode
        await fullscreenButton('Enter reel fullscreen').props.onClick()
        tree = page.rerender()
        expect(fullscreenButton('Exit reel fullscreen')).not.toBeNull()
        expect(find(tree.props.secondary, node => node.props?.className === backdropClass)).not.toBeNull()

        const spin = spinButton(stage(), 'slot-control-spin')
        expect(spin.props.disabled).toBe(false)
        page.dialogs.push({ selectors: ['dialog[open]', 'dialog:modal'], getAttribute: () => null })
        spin.props.onClick()
        expect(page.press().defaultPrevented).toBe(false)
        expectNoRound()

        page.dialogs.pop()
        spin.props.onClick()
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(5, 'Bars spin')
        expect(fixture.resolverArgs).toHaveLength(1)
        expect(fixture.record).not.toHaveBeenCalled()
        page.rerender()
        expect(page.press().defaultPrevented).toBe(true)
        expect(fixture.record).toHaveBeenCalledOnce()
        expect(fixture.bet).toHaveBeenCalledOnce()
    })

    it('blocks dock Spin behind the paytable and uses backdrop visibility before the resize hook updates', () => {
        fixture.mobile = true
        const page = mount(tree => {
            find(tree, node => node.props?.['aria-label'] === 'Edit bet').props.onClick()
        })
        let tree = page.rerender()
        const findBackdrop = () => find(tree, node => node.props?.className === 'slot-mobile-info-backdrop')
        find(tree, node => node.props?.className === 'slot-mobile-bet-info').props.onClick()
        tree = page.rerender()
        const backdrop = findBackdrop()
        expect(backdrop).not.toBeNull()
        expect(find(tree, node => node.props?.['aria-label'] === 'Adjust bet')).toBeNull()
        const style = { display: 'flex', opacity: '1' }
        page.dialogs.push(renderedDialog(backdrop, style))
        // The inner dialog still computes display:flex when its backdrop is hidden.
        page.dialogs.push(renderedDialog(find(backdrop, node => node.props?.['aria-label'] === 'Bars paytable and rules')))
        spinButton(tree, 'slot-mobile-spin').props.onClick()
        expect(page.press().defaultPrevented).toBe(false)
        expectNoRound()

        style.display = 'none'
        expect(page.press().defaultPrevented).toBe(true)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(5, 'Bars spin')
        expect(fixture.resolverArgs).toHaveLength(1)

        fixture.mobile = false
        tree = page.rerender()
        expect(findBackdrop()).toBeNull()
        fixture.mobile = true
        tree = page.rerender()
        expect(findBackdrop()).toBeNull()
    })

    it.each([
        ['Adjust Bet', 'Edit bet', 'slot-mobile-bet-sheet-backdrop'],
        ['paytable', 'View paytable and rules', 'slot-mobile-info-backdrop'],
    ])('routes Escape past the CSS-hidden %s before resize cleanup', (_label, opener, backdropClass) => {
        fixture.mobile = true
        const lowerClaim = vi.fn(() => true)
        cleanups.push(claimEscape(lowerClaim))
        // Mount with the sheet open so its actual Escape effect registers above the lower claim.
        find(render('bars'), node => node.props?.['aria-label'] === opener).props.onClick()
        const page = mount()
        const findBackdrop = tree => find(tree, node => node.props?.className === backdropClass)
        const style = { display: 'flex', opacity: '1' }
        page.dialogs.push(renderedDialog(findBackdrop(page.rerender()), style))
        const escape = () => Object.defineProperty(new Event('keydown', { cancelable: true }), 'key', { value: 'Escape' })

        // Model CSS hiding the backdrop before React observes the resize or releases the claim.
        style.display = 'none'
        const duringResize = escape()
        expect(dispatchEscape(duringResize)).toBe(true)
        expect(lowerClaim).toHaveBeenCalledExactlyOnceWith(duringResize)
        expect(findBackdrop(page.rerender())).not.toBeNull()

        style.display = 'flex'
        expect(dispatchEscape(escape())).toBe(true)
        expect(lowerClaim).toHaveBeenCalledOnce()
        expect(findBackdrop(page.rerender())).toBeNull()
    })

    it.each([
        keyboardTarget('INPUT'), keyboardTarget('TEXTAREA'), keyboardTarget('SELECT'),
        keyboardTarget('DIV', { isContentEditable: true }),
        keyboardTarget('SPAN', { parentElement: keyboardTarget('DIV', { attributes: { role: 'textbox' } }) }),
    ])('yields Space to the editable target $tagName', target => {
        const page = mount()
        expect(page.press({}, target).defaultPrevented).toBe(false)
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
    })

    it.each(['ctrlKey', 'metaKey', 'altKey', 'shiftKey'])('yields Space with %s held', modifier => {
        const page = mount()
        expect(page.press({ [modifier]: { value: true } }).defaultPrevented).toBe(false)
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
    })

    it('leaves playfield Space alone while the Autoplay drawer is open', () => {
        const page = mount(tree => {
            find(tree, node => node.type === 'button' && node.props?.['aria-label'] === 'Autoplay').props.onClick({ currentTarget: {} })
        })
        expect(page.press().defaultPrevented).toBe(false)
        expect(fixture.bet).not.toHaveBeenCalled()
    })

    it.each([
        ['dock', 'Adjust bet', 'bars', 'Bars spin', 'slot-mobile-spin', node => node.props?.['aria-label'] === 'Edit bet'],
        ['in-stage', 'Buy bonus tier', 'vault-rush', 'Vault Rush spin', 'slot-control-spin', node => text(node).trim() === 'Buy'],
        ['panel', 'Buy bonus tier', 'vault-rush', 'Vault Rush spin', 'slot-panel-spin', node => text(node).trim() === 'Buy'],
    ])('blocks %s Spin behind %s and restores it on close', (_name, label, id, spinLabel, surface, isOpener) => {
        fixture.mobile = id === 'bars'
        const page = mount(tree => {
            find(tree, node => node.props?.value === 'normal' && node.props.onChange).props.onChange('instant')
            find(tree, node => node.type === 'button' && isOpener(node)).props.onClick()
        }, id)
        const findDialog = tree => find(tree, node => node.props?.role === 'dialog' && node.props?.['aria-label'] === label)
        let tree = page.rerender()
        const picker = find(tree, node => node.props?.role === 'dialog' && node.props?.['aria-label'] === 'Choose bonus volatility')
        if (picker) {
            find(picker, node => node.type === 'button' && text(node).includes('Balanced')).props.onClick()
            tree = page.rerender()
        }
        const dialog = findDialog(tree)
        const layer = renderedDialog(dialog, { display: 'flex', opacity: fixture.mobile ? '0' : '1' })
        if (fixture.mobile) {
            // The Adjust Bet backdrop blocks even in the first frame of its fade-in.
            layer.getAnimations = () => [{ playState: 'running', effect: { getKeyframes: () => [{ opacity: 0 }, { opacity: 1 }] } }]
        }
        page.dialogs.push(layer)
        const spin = spinButton(tree, surface)
        expect(spin.props.disabled).toBe(false)
        // This is the click boundary (shared by pointer and native button activation).
        spin.props.onClick()
        expect(page.press().defaultPrevented).toBe(false)
        expectNoRound()

        find(dialog, node => node.type === 'button' && node.props?.['aria-label'] === 'Close').props.onClick()
        const closedTree = page.rerender()
        expect(findDialog(closedTree)).toBeNull()
        page.dialogs.pop()
        spinButton(closedTree, surface).props.onClick()
        vi.advanceTimersByTime(0)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(5, spinLabel)
        expect(fixture.resolverArgs).toHaveLength(1)
        expect(fixture.record).toHaveBeenCalledOnce()
    })

    it('allows playfield Space with Adjust Bet still mounted but hidden', () => {
        fixture.mobile = true
        const page = mount(tree => {
            find(tree, node => node.props?.['aria-label'] === 'Edit bet').props.onClick()
        })
        const sheet = find(page.rerender(), node => node.props?.['aria-label'] === 'Adjust bet')
        const style = { display: 'flex', opacity: '1' }
        page.dialogs.push(renderedDialog(sheet, style))
        expect(page.press().defaultPrevented).toBe(false)
        expectNoRound()

        style.display = 'none'
        fixture.mobile = false
        page.rerender()
        expect(page.press().defaultPrevented).toBe(true)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(5, 'Bars spin')
    })

    it('arms a selected Buy Bonus tier without a round until Spin is pressed', () => {
        const id = 'vault-rush'
        const page = mount(tree => {
            find(tree, node => node.props?.value === 'normal' && node.props.onChange).props.onChange('instant')
            find(tree, node => node.type === 'button' && text(node).trim() === 'Buy').props.onClick()
        }, id)
        const findBuy = tree => find(tree, node => node.props?.['aria-label'] === 'Buy bonus tier')
        let buy = findBuy(page.rerender())
        if (!buy) {
            const picker = find(page.rerender(), node => node.props?.role === 'dialog' && node.props?.['aria-label'] === 'Choose bonus volatility')
            find(picker, node => node.type === 'button' && text(node).includes('Balanced')).props.onClick()
            buy = findBuy(page.rerender())
        }
        page.dialogs.push(renderedDialog(buy))
        find(buy, node => node.type === 'button' && text(node).startsWith('Lite Buy')).props.onClick()
        const armedTree = page.rerender()
        expect(findBuy(armedTree)).toBeNull()
        expectNoRound()

        page.dialogs.pop()
        const spin = spinButton(armedTree, 'slot-panel-spin')
        expect(text(spin)).toBe('Buy 30x')
        spin.props.onClick()
        vi.advanceTimersByTime(0)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(150, 'Vault Rush bonus buy')
        expect(fixture.resolverArgs).toEqual([expect.objectContaining({ bonusBuy: true, buyTier: expect.objectContaining({ id: 'lite' }) })])
        expect(fixture.record).toHaveBeenCalledOnce()
    })

    it('spins once from playfield Space and ignores held Space after the round settles', async () => {
        const page = mount(tree => {
            find(tree, node => node.props?.value === 'normal' && typeof node.props?.onChange === 'function').props.onChange('instant')
        })
        const event = page.press()
        expect(event.defaultPrevented).toBe(true)
        await vi.advanceTimersByTimeAsync(0)
        expect(fixture.record).toHaveBeenCalledOnce()
        expect(page.press({ repeat: { value: true } }).defaultPrevented).toBe(false)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(5, 'Bars spin')
        expect(fixture.record).toHaveBeenCalledOnce()
    })

    it.each([
        ['dock', 'slot-mobile-spin'],
        ['in-stage', 'slot-control-spin'],
    ])('refuses %s Skip behind the paytable without settling the running spin', (_name, surface) => {
        fixture.mobile = true
        const page = mount()
        fixture.outcome = outcome('bars', { multiplier: 2 })
        spinButton(page.rerender(), 'slot-mobile-spin').props.onClick()
        let tree = page.rerender()
        find(tree, node => node.props?.['aria-label'] === 'View paytable and rules').props.onClick()
        tree = page.rerender()
        const backdrop = find(tree, node => node.props?.className === 'slot-mobile-info-backdrop')
        page.dialogs.push(renderedDialog(backdrop))
        const skip = spinButton(tree, surface)
        expect(skip.props['aria-label'] ?? text(skip)).toMatch(/^Skip/)
        expect(skip.props.disabled).toBe(false)
        skip.props.onClick()
        expect(page.press().defaultPrevented).toBe(false)
        vi.advanceTimersByTime(0)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(5, 'Bars spin')
        expect(fixture.resolverArgs).toHaveLength(1)
        expect(fixture.credit).not.toHaveBeenCalled()
        expect(fixture.record).not.toHaveBeenCalled()
        expect(find(page.rerender(), node => node.props?.['data-slot-spinning'] === 'true')).not.toBeNull()

        find(backdrop, node => node.props?.['aria-label'] === 'Close').props.onClick()
        tree = page.rerender()
        expect(find(tree, node => node.props?.className === 'slot-mobile-info-backdrop')).toBeNull()
        page.dialogs.pop()
        const panel = spinButton(tree, 'slot-panel-spin')
        expect(panel.props.disabled).toBe(true)
        panel.props.onClick()
        expect(fixture.record).not.toHaveBeenCalled()

        spinButton(tree, surface).props.onClick()
        expect(fixture.credit).toHaveBeenCalledExactlyOnceWith(10, 'Bars return')
        expect(fixture.record).toHaveBeenCalledOnce()
        expect(fixture.resolverArgs).toHaveLength(1)
        expect(fixture.bet).toHaveBeenCalledOnce()
    })

    it('leaves a running round alone for a button or open dialog and still allows playfield Space to skip', () => {
        const page = mount(tree => {
            find(tree, node => node.props?.['aria-label'] === 'Spin').props.onClick()
        })
        expect(fixture.bet).toHaveBeenCalledOnce()
        expect(page.press({ repeat: { value: true } }).defaultPrevented).toBe(false)
        expect(page.press({}, keyboardTarget('BUTTON')).defaultPrevented).toBe(false)
        page.dialogs.push({ selectors: ['dialog[open]'], getAttribute: () => null })
        expect(page.press().defaultPrevented).toBe(false)
        expect(fixture.record).not.toHaveBeenCalled()

        page.dialogs.pop()
        expect(page.press().defaultPrevented).toBe(true)
        expect(fixture.record).toHaveBeenCalledOnce()
        expect(fixture.bet).toHaveBeenCalledOnce()
    })

    it('threads Ante Bet through the control, debit and resolver contract', () => {
        const page = mount(tree => {
            find(tree, node => node.props?.value === 'normal' && node.props?.onChange).props.onChange('instant')
            find(tree, node => node.props?.className?.includes('slot-control-ante')).props.onClick()
        }, 'vault-rush')
        const armed = page.rerender()
        const ante = find(armed, node => node.props?.className?.includes('slot-control-ante'))
        expect(ante.props['aria-pressed']).toBe(true)
        expect(text(find(armed, node => node.props?.className === 'slot-control-readout'))).toContain('GC 6.25')
        find(armed, node => node.props?.['data-slot-action'] === 'spin' && node.props?.className?.includes('slot-panel-spin')).props.onClick()
        vi.advanceTimersByTime(0)
        expect(fixture.bet).toHaveBeenCalledExactlyOnceWith(6.25, 'Vault Rush spin')
        expect(fixture.resolverArgs).toEqual([expect.objectContaining({ anteBet: true, anteMultiplier: 1.25 })])
    })

    it('renders Hold & Spin locked values, respins and jackpot tier in the live HUD', async () => {
        fixture.outcome = outcome('vault-rush', {
            multiplier: 4,
            holdAndSpin: {
                lockedIndexes: [
                    { kind: 'coin', label: 'GC 10' },
                    { kind: 'coin', label: 'GC 25' },
                ],
                respinsRemaining: 2,
                respinsTotal: 3,
                jackpot: 'Major',
            },
        })
        const tree = await spin('vault-rush')
        const hold = find(tree.props.secondary, node => node.props?.className === 'slot-hold-and-spin-overlay')
        expect(hold).not.toBeNull()
        expect(text(hold)).toContain('HOLD & SPIN')
        expect(text(hold)).toContain('2 / 3')
        expect(text(hold)).toContain('Major')
        expect(text(hold)).toContain('2 locked')
        expect(find(hold, node => node.props?.['aria-label'] === '2 locked symbols')).not.toBeNull()
    })

    it('renders VS Duel left and right multipliers with the winning highlight payload', async () => {
        fixture.outcome = outcome('wanted-revelation', {
            multiplier: 10,
            duelReels: { leftMult: 2, rightMult: 10, winnerMult: 10 },
        })
        const tree = await spin('wanted-revelation')
        const duel = find(tree.props.secondary, node => node.props?.className === 'slot-duel-reels-overlay')
        expect(duel).not.toBeNull()
        expect(duel.props['aria-label']).toBe('Multiplier duel')
        expect(text(duel)).toContain('2×')
        expect(text(duel)).toContain('10×')
        expect(find(duel, node => node.props?.className === 'winner-multiplier')).not.toBeNull()
        expect(find(tree, node => node.props?.className === 'slot-duel-clash-overlay')).not.toBeNull()
    })

    it('applies Bonus Picker selection before launching the free-spin resolver path', async () => {
        fixture.outcome = outcome('vault-rush', {
            multiplier: 0,
            featureEvents: [{ type: 'free-spins', freeSpins: 3, indexes: [] }],
            triggeredFreeSpins: 3,
        })
        let tree = await spin('vault-rush')
        const picker = find(tree, node => node.props?.role === 'dialog' && node.props?.['aria-label'] === 'Choose bonus volatility')
        expect(picker).not.toBeNull()
        find(picker, node => node.type === 'button' && text(node).includes('Balanced')).props.onClick()
        tree = render('vault-rush')
        expect(find(tree, node => node.props?.role === 'dialog' && node.props?.['aria-label'] === 'Choose bonus volatility')).toBeNull()
        expect(text(tree.props.secondary)).toContain('FREE SPINS')

        fixture.outcome = outcome('vault-rush', { multiplier: 1 })
        await spin('vault-rush')
        expect(fixture.resolverArgs[1]).toEqual(expect.objectContaining({ bonusChoiceId: 'balanced', freeSpin: true }))
    })

    it('keeps the persistent free-spin multiplier visible and increasing across spins', async () => {
        fixture.outcome = outcome('gates-ascent', {
            multiplier: 1,
            featureEvents: [{ type: 'free-spins', freeSpins: 2, indexes: [], persistentMultiplier: 2 }],
            triggeredFreeSpins: 2,
        })
        let tree = await spin('gates-ascent')
        expect(text(find(tree.props.secondary, node => node.props?.className?.includes('slot-pill-persist')))).toContain('2×persistent')
        const picker = find(tree, node => node.props?.role === 'dialog' && node.props?.['aria-label'] === 'Choose bonus volatility')
        if (picker) {
            find(picker, node => node.type === 'button' && text(node).includes('Balanced')).props.onClick()
            tree = render('gates-ascent')
        }
        fixture.outcome = outcome('gates-ascent', { multiplier: 1, cascadeSteps: 1 })
        tree = await spin('gates-ascent')
        expect(text(find(tree.props.secondary, node => node.props?.className?.includes('slot-pill-persist')))).toContain('3×persistent')
        expect(fixture.resolverArgs.at(-1)).toEqual(expect.objectContaining({ freeSpin: true, persistentMultiplier: 1 }))
    })

    it('refuses a repeated key and a press another layer already consumed', () => {
        const page = mount()
        const held = page.press({ repeat: { value: true } })
        expect(fixture.bet).not.toHaveBeenCalled()
        expect(held.defaultPrevented).toBe(false)
        // A layer above slots (an open dialog, the hotkey help) already called
        // preventDefault: the playfield shortcut must yield instead of stacking
        // a second action on the same keystroke.
        const consumed = new Event('keydown', { cancelable: true })
        Object.defineProperties(consumed, {
            key: { value: ' ' }, code: { value: 'Space' }, repeat: { value: false },
            target: { value: { tagName: 'DIV', isContentEditable: false, closest: () => null } },
        })
        consumed.preventDefault()
        page.send(consumed)
        expect(fixture.bet).not.toHaveBeenCalled()
    })
})
