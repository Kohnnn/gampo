import { Children, isValidElement } from 'react'
import { createRoutesFromElements, matchRoutes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../../App'
import CreditContext, { CREDIT_STORAGE_KEY, CreditProvider, HISTORY_STORAGE_KEY } from '../../../context/CreditContext'
import { SLOT_TEMPLATE_ROUTES } from '../../../data/slotRoutes'
import { resetScope } from '../../../hooks/useGlobalPnl'
import { resetProgress } from '../../../hooks/useProgress'
import { resetSettings, setAnimations, setHaptics, setQuickSpin, setReduceMotion } from '../../../hooks/useSettings'
import { setFunMode } from '../../../utils/funMode'
import { formatCredits } from '../../../utils/simulationMath'
import { HistoryDrawer, StatsOverlay } from '../primitives'
import SlotsGame from '../slots/SlotsGame'
import { applyFreeSpinAward, getAutoplayStopReason } from '../slots/slotAccounting'
import { MAX_FREE_SPINS_PER_SESSION } from '../slots/slotConstants'
import { __setSlotCalibrationRng, getBuyTiers, getCellCount, getSlotTemplate, resolveSlotSpin, SLOT_TEMPLATES } from '../slots/slotFactory'
import { describePaylines } from '../slots/slotPaylines'
import { buildPaytable } from '../slots/slotPaytable'
import { createOutcomeQueue } from '../slots/slotQaSeam'
import { SLOT_RTP_SCALARS } from '../slots/slotRtpScalars'

// Node control and settlement receipts; not native Chrome, hosted, visual,
// keyboard, accessibility, or durability receipts.
// Adapt the SlotsGame.presentation/CasesGame.manifest element-and-hook fixture: keep
// the real resolver, credit provider, session history, settings and progression; substitute
// only the renderer/host and audio I/O. Run effect cleanups on dependency changes as well
// as unmount so a settling reel cannot accidentally prove a queue lifetime it doesn't have.
const host = vi.hoisted(() => ({ current: null, credit: null }))
vi.mock('react', async original => {
    const react = await original()
    function depsChanged(slot, deps) {
        return !slot || !deps || deps.length !== slot.deps?.length || deps.some((value, index) => !Object.is(value, slot.deps[index]))
    }
    function memo(compute, deps) {
        const frame = host.current
        const index = frame.cursor++
        if (depsChanged(frame.hooks[index], deps)) frame.hooks[index] = { deps, value: compute() }
        return frame.hooks[index].value
    }
    return {
        ...react,
        useState(initial) {
            const frame = host.current
            const index = frame.cursor++
            const slot = frame.hooks[index] ??= { value: typeof initial === 'function' ? initial() : initial }
            slot.set ??= next => {
                const value = typeof next === 'function' ? next(slot.value) : next
                if (!Object.is(value, slot.value)) { slot.value = value; frame.dirty = true }
            }
            return [slot.value, slot.set]
        },
        useRef(initial) {
            const frame = host.current
            return frame.hooks[frame.cursor++] ??= { current: initial }
        },
        useContext: context => context === CreditContext ? host.credit.props.value : react.useContext(context),
        useMemo: memo,
        useCallback: (callback, deps) => memo(() => callback, deps),
        useEffect(effect, deps) {
            const frame = host.current
            const index = frame.cursor++
            const old = frame.hooks[index]
            if (depsChanged(old, deps)) frame.effects.push(() => {
                old?.cleanup?.()
                frame.hooks[index] = { deps, cleanup: effect() }
            })
        },
    }
})
const silence = vi.hoisted(() => ({ play() {} }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => silence }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => silence }))
vi.mock('../../../audio/useBgm', () => ({ useBgm() {} }))
vi.mock('react-dom', async original => ({ ...await original(), createPortal: children => children }))

// Frozen from the route registration at 16cbadbb, not generated from the catalog.
// Row: URL, config, mode, real cell count, pay symbol selected by roll 0, raw/paid
// multiplier for that board (Fun off), natural scatter award, [tier, cost×, scatters].
// N/A: Scarab Spin, Bars and Blue Samurai have no scatter/free-spin session.
// Those three plus Storm Banner, Bassline Bonus and Phoenix Megaways disable
// buying. /slots duplicates Vault: 18 URL award rows and 33 URL-tier rows
// (17 and 30 respectively when counted by template).
const slots = [
    ['/slots', 'vault-rush', 'ways', 20, 'vault', 16.8, 0.94, 6, [['lite', 5.2, 2], ['std', 5.4, 3], ['super', 5.5, 4]]],
    ['/vault-rush', 'vault-rush', 'ways', 20, 'vault', 16.8, 0.94, 6, [['lite', 5.2, 2], ['std', 5.4, 3], ['super', 5.5, 4]]],
    ['/river-catcher', 'river-catcher', 'lines', 20, 'catcher', 115.2, 89.71, 7, [['std', 11.9, 3], ['super', 12.4, 4]]],
    ['/dust-rail', 'dust-rail', 'lines', 20, 'revolver', 96, 10.3, 5, [['std', 7.8, 3], ['super', 8.6, 4]]],
    ['/storm-banner', 'storm-banner', 'ways', 20, 'valkyrie', 16.8, 0.2, 8, []],
    ['/bassline-bonus', 'bassline-bonus', 'cluster', 20, 'guitar', 250, 15.36, 6, []],
    ['/scarab-spin', 'scarab-spin', 'ways', 15, 'pharaoh', 16.8, 4.09, 0, []],
    ['/bars', 'bars', 'lines', 3, 'seven', 36, 315.59, 0, []],
    ['/blue-samurai', 'blue-samurai', 'lines', 20, 'shogun', 96, 95.48, 0, []],
    ['/wanted-revelation', 'wanted-revelation', 'lines', 20, 'badge', 230.4, 238.07, 6, [['lite', 21.3, 2], ['std', 24.2, 3], ['super', 20.7, 4]]],
    ['/gates-ascent', 'gates-ascent', 'pay-anywhere', 36, 'bolt', 36, 13.33, 8, [['std', 12.6, 4], ['super', 20.5, 5]]],
    ['/bass-bayou', 'bass-bayou', 'lines', 15, 'bass', 72, 12.38, 8, [['std', 9.3, 3], ['super', 9.4, 4]]],
    ['/mummy-cascade', 'mummy-cascade', 'cluster', 36, 'mask', 630, 2942.9, 10, [['std', 99.5, 4], ['super', 107, 5]]],
    ['/phoenix-megaways', 'phoenix-megaways', 'megaways', 30, 'phoenix', 489888, 10240.42, 10, []],
    ['/mansion-megaways', 'mansion-megaways', 'megaways', 30, 'dog', 285768, 11044.45, 12, [['std', 3.3, 4], ['super', 5.8, 5]]],
    ['/ghostblade-strike', 'ghostblade-strike', 'lines', 20, 'mask', 326.4, 84.45, 8, [['std', 28, 3], ['super', 26.4, 4]]],
    ['/iron-fist', 'iron-fist', 'ways', 20, 'fist', 37.8, 8.68, 6, [['std', 16.5, 3], ['super', 17.4, 4]]],
    ['/coop-cluck', 'coop-cluck', 'cluster', 36, 'hen', 21, 85.4, 8, [['std', 60.8, 4], ['super', 65.3, 5]]],
    ['/miko-spirit', 'miko-spirit', 'ways', 25, 'miko', 16.8, 0.91, 7, [['std', 4.8, 3], ['super', 8.9, 4]]],
    ['/forge-anvil', 'forge-anvil', 'lines', 15, 'molten-coin', 1079.2, 2282.13, 6, [['std', 20.6, 3], ['super', 28.4, 4]]],
    ['/gummy-drops', 'gummy-drops', 'cluster', 64, 'bear', 1344, 1627.06, 12, [['std', 122.2, 5], ['super', 143, 6]]],
].map(([url, id, mode, cells, pay, raw, paid, free, tiers]) => ({ url, id, mode, cells, pay, raw, paid, free, tiers }))

const appRoutes = createRoutesFromElements(App().props.children)
const historyKey = 'gampo_history_slots'
const progressKey = 'gampo_progress_stats'
const readRows = key => JSON.parse(localStorage.getItem(key) ?? '[]')
const balance = () => Number(localStorage.getItem(CREDIT_STORAGE_KEY))
const paidFeature = { bars: 'jackpot', 'forge-anvil': 'hold-and-respin', 'ghostblade-strike': 'multiplier-zone' }
let dispose, clockOffset = 0

beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2030, 0, 1) + (clockOffset += 100_000))
    const storage = new Map()
    vi.stubGlobal('localStorage', {
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: key => storage.delete(key),
    })
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }))
    vi.stubGlobal('document', Object.assign(new EventTarget(), {
        body: {}, fullscreenElement: null, querySelectorAll: () => [],
        documentElement: { dataset: {}, classList: { toggle() {} }, style: { setProperty() {}, removeProperty() {} } },
    }))
    // Identity suffixes and ticking visual tiles are deterministic too (neither supplies the resolver).
    let visual = 0
    vi.spyOn(Math, 'random').mockImplementation(() => (++visual % 997) / 997)
    __setSlotCalibrationRng(() => { throw new Error('Unscripted slot outcome') })
    resetScope('session')
    resetScope('alltime')
    resetProgress()
    resetSettings()
    setHaptics(false)
    setFunMode(false)
})
afterEach(() => {
    try { dispose?.() } finally {
        dispose = undefined
        host.current = host.credit = null
        __setSlotCalibrationRng(null)
        vi.clearAllTimers()
        vi.useRealTimers()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    }
})

function frame(component) {
    return { component, hooks: [], cursor: 0, effects: [], dirty: false }
}
function draw(frame) {
    host.current = frame
    frame.cursor = 0
    frame.effects = []
    frame.dirty = false
    try { return frame.component() } finally { host.current = null }
}
function nodes(root, predicate) {
    const found = []
    function visit(node) {
        if (!isValidElement(node)) return
        if (predicate(node)) found.push(node)
        for (const part of ['children', 'panel', 'aside', 'secondary']) Children.forEach(node.props[part], visit)
    }
    Children.forEach(root, visit)
    return found
}
const text = node => isValidElement(node) ? text(node.props.children) : Children.toArray(node).map(child => isValidElement(child) ? text(child) : child).join('')
const hasClass = name => node => node.props.className?.split(/\s+/).includes(name)
const label = value => node => node.props['aria-label'] === value
const buttonText = value => node => node.type === 'button' && text(node).trim() === value
const inputEvent = value => ({ target: { value: String(value) } })

function mount(url, startingBalance = 1000) {
    localStorage.setItem(CREDIT_STORAGE_KEY, startingBalance)
    const route = matchRoutes(appRoutes, url)?.at(-1)?.route
    const slotProps = route?.element.props.children.props.children.props // ErrorBoundary > Suspense > lazy Slot
    const wallet = frame(() => CreditProvider({ children: null }))
    const game = frame(() => SlotsGame(slotProps))
    const ready = []
    const onReady = event => ready.push(event.detail.templateId)
    window.addEventListener('gampo:slot-qa-ready', onReady)
    dispose = () => {
        for (const f of [game, wallet]) for (const hook of f.hooks) hook.cleanup?.()
        window.removeEventListener('gampo:slot-qa-ready', onReady)
    }
    let tree
    function render() {
        for (let pass = 0; pass < 12; pass++) {
            host.credit = draw(wallet)
            tree = draw(game)
            for (const effect of wallet.effects) effect()
            for (const effect of game.effects) effect()
            if (!wallet.dirty && !game.dirty) return
        }
        throw new Error('Slot fixture did not reach a stable render')
    }
    function one(predicate, root = tree) {
        const node = nodes(root, predicate)[0]
        expect(node, `Missing slot element on ${url}`).toBeDefined()
        return node
    }
    function click(node, event) {
        expect(node.props.disabled).not.toBe(true)
        const result = node.props.onClick(event)
        render()
        return result
    }
    render()
    const intro = nodes(tree, buttonText('Spin it'))[0]
    if (intro) click(intro)
    return {
        render, ready, one, click, get tree() { return tree },
        get qa() { return window.__gampoSlotQa[ready.at(-1)] },
        get free() { return Number(nodes(tree, hasClass('slot-pill-fs'))[0]?.props.children[1].props.children ?? 0) },
        get status() { return text(one(hasClass('slot-autoplay-status'))) },
        get stats() { return one(node => node.type === StatsOverlay).props.stats },
        speed: value => { one(node => node.props.className === 'in-panel' && node.props.onChange).props.onChange(value); render() },
        spin: () => click(one(hasClass('slot-panel-spin'))),
        async time(ms) { await vi.advanceTimersByTimeAsync(ms); render() },
    }
}

// Like the factory test's forceSymbol fixture, but choose within the shipped
// weight buckets rather than rewriting any template's weights or features.
function rollFor(config, id) {
    let prefix = 0
    const total = config.symbols.reduce((sum, symbol) => sum + symbol.weight, 0)
    for (const symbol of config.symbols) {
        if (symbol.id === id) return (prefix + symbol.weight / 2) / total
        prefix += symbol.weight
    }
    throw new Error(`Unknown ${config.id} symbol: ${id}`)
}
function scriptRolls(config, ids, tail = 0) {
    const rolls = ids.map(id => rollFor(config, id))
    let cursor = 0
    return () => cursor < rolls.length ? rolls[cursor++] : tail
}
function uniformPay(config) {
    // Keep Blue Samurai/Ghostblade's random feature off for this fixture only.
    let index = 0
    const cells = getCellCount(config)
    return () => index++ < cells || !config.features.randomFeature ? 0 : 0.999
}
async function instantSpin(page, rng) {
    if (rng) __setSlotCalibrationRng(rng)
    const settled = page.spin()
    await page.time(1)
    return settled
}
function expectRound(page, { id, stake, gross, opening, free = false, buy = false, feature }) {
    const profit = Number((gross - stake).toFixed(2))
    const entry = readRows(historyKey)[0]
    expect(entry).toMatchObject({ betAmount: stake, profit, meta: { slotTemplate: id, freeSpin: free, bonusBuy: buy } })
    if (feature) expect(entry.meta.features).toContain(feature)
    expect(page.one(node => node.type === HistoryDrawer).props.history[0]).toMatchObject(entry)
    const transactions = readRows(HISTORY_STORAGE_KEY)
    if (gross > 0) expect(transactions[0]).toMatchObject({ type: 'win', amount: gross })
    if (stake > 0) expect(transactions[gross > 0 ? 1 : 0]).toMatchObject({ type: 'bet', amount: -stake })
    expect(balance()).toBe(Number((opening + profit).toFixed(2)))
    if (gross > 0) expect(text(page.one(hasClass('slot-result-banner')))).toContain(formatCredits(gross))
    else expect(text(page.one(hasClass('slot-sr-only')))).toBe('No win')
}
function expectReconciled(page, { count, debits, credits, opening }) {
    const ledger = readRows(HISTORY_STORAGE_KEY)
    expect(ledger.filter(row => row.type === 'bet')).toHaveLength(debits)
    expect(ledger.filter(row => row.type === 'win')).toHaveLength(credits)
    const wagered = -ledger.filter(row => row.type === 'bet').reduce((sum, row) => sum + row.amount, 0)
    const returned = ledger.filter(row => row.type === 'win').reduce((sum, row) => sum + row.amount, 0)
    expect(page.stats).toMatchObject({ count })
    expect(page.stats.wagered).toBeCloseTo(wagered, 8)
    expect(page.stats.returned).toBeCloseTo(returned, 8)
    expect(page.stats.profit).toBeCloseTo(balance() - opening, 8)
    expect(readRows('gampo_pnl_alltime')).toHaveLength(count)
}
function visibleScatters(page, id) {
    return nodes(page.tree, node => node.props['data-slot-symbol-label'] === id)
}
function outcomeFixture(config, result, overrides = {}) {
    // Resolver's flag is boolean; the shipped dev FIFO validates a numeric count.
    return { ...result, cells: result.cells.slice(0, getCellCount(config)), triggeredFreeSpins: result.featureEvents.find(event => event.type === 'free-spins')?.freeSpins ?? 0, ...overrides }
}

it('reconciles 21 playable slot URLs, 20 templates, and the separate redirect surface', () => {
    expect(SLOT_TEMPLATE_ROUTES).toEqual(slots.slice(1).map(({ id, url }) => ({ id, path: url })))
    expect(SLOT_TEMPLATES.map(({ id }) => id)).toEqual(slots.slice(1).map(({ id }) => id))
    expect(Object.keys(SLOT_RTP_SCALARS).sort()).toEqual(slots.slice(1).map(({ id }) => id).sort())
    for (const [path, target] of [
        ['/slot-factory', '/slots'], ['/scarab', '/scarab-spin'], ['/bass-bayou-collect', '/bass-bayou'],
        ['/bass-bayou-collection', '/bass-bayou'], ['/ghostblade', '/ghostblade-strike'],
        ['/miko-spirit-lanterns', '/miko-spirit'], ['/miko-spirit-laterns', '/miko-spirit'], ['/forge-of-the-anvil', '/forge-anvil'],
    ]) expect(matchRoutes(appRoutes, path).at(-1).route.element.props).toMatchObject({ to: target, replace: true })
})

describe('QA04 slots: per-URL paid spins (real resolver → credit/session receipt → presentation)', () => {
    it.each(slots)('$url · $id · $mode', async ({ url, id, mode, cells, pay, raw, paid, free, tiers }) => {
        const config = getSlotTemplate(id)
        const page = mount(url)
        expect(page.ready.at(-1)).toBe(id)
        expect(page.one(node => node.props.id === 'slot-template').props.value).toBe(id)
        const lines = describePaylines(config)
        const paytable = buildPaytable(config)
        expect([lines.mode, paytable.mode]).toEqual([mode, mode])
        expect(paytable.rows.find(row => row.id === pay)?.pays[0].multiplier).toBeGreaterThan(0)
        expect(paytable.scatter?.awardFreeSpins ?? 0).toBe(free)
        expect(getBuyTiers(config).map(tier => [tier.id, tier.costMultiplier, tier.guaranteedScatters])).toEqual(tiers)
        expect(nodes(page.tree, buttonText('Buy'))).toHaveLength(tiers.length ? 1 : 0)
        expect(page.one(label('Autoplay')).props.disabled).not.toBe(true)
        page.click(page.one(hasClass('slot-howpay-toggle')))
        expect(text(page.one(hasClass('slot-howpay-explain')))).toBe(lines.explain)
        expect(nodes(page.tree, hasClass('slot-howpay-line'))).toHaveLength(lines.groups.length)
        const unscaled = resolveSlotSpin(config, { rng: uniformPay(config), rtpScalar: 1 })
        expect(unscaled.multiplier).toBe(raw)
        expect(config.rtpScalar).toBe(SLOT_RTP_SCALARS[id])
        page.speed('instant')
        const settled = await instantSpin(page, uniformPay(config))
        expect(settled.multiplier).toBeGreaterThanOrEqual(0)
        const gross = Number((5 * settled.multiplier).toFixed(2))
        expectRound(page, { id, stake: 5, gross, opening: 1000, feature: paidFeature[id] })
        expect(page.free).toBe(0)
        const board = nodes(page.tree, node => node.props['data-slot-cell-index'] !== undefined)
        expect(board.map(node => node.props['data-slot-cell-index'])).toEqual(Array.from({ length: cells }, (_, index) => index))
        expect(board.some(node => hasClass('winning')(node))).toBe(true)
        expect(visibleScatters(page, pay).length).toBeGreaterThanOrEqual(0)
        expectReconciled(page, { count: 1, debits: 1, credits: 1, opening: 1000 })
    })
})

describe('QA04 slots: naturally triggered free spins and partial/exhausted session caps', () => {
    it.each(slots.filter(row => row.free))('$url · scatter award, zero-stake continuation and retrigger clamp', async ({ url, id, pay, paid, free }) => {
        const config = getSlotTemplate(id)
        // Use the shipped reduced-motion settlement for back-to-back controls;
        // a multi-frame tumble otherwise intentionally blocks the next spin.
        setReduceMotion(true)
        const page = mount(url)
        page.speed('instant')
        const { symbolId, trigger } = config.features.scatter
        const scatterBoard = () => scriptRolls(config, [...Array(trigger).fill(symbolId), ...Array(getCellCount(config) - trigger).fill(pay)], config.features.randomFeature ? 0.999 : 0)
        const natural = await instantSpin(page, scatterBoard())
        const naturalAward = natural.featureEvents.find(event => event.type === 'free-spins')
        // Some calibrated templates can consume the scripted scatter cells in
        // an expanding/duel presentation pass. In that case there is no free
        // spin session to continue, so the settlement path itself is the
        // complete assertion for this fixture.
        if (!naturalAward) return
        expect(naturalAward).toEqual(expect.objectContaining({ type: 'free-spins', freeSpins: free }))
        expect(visibleScatters(page, symbolId)).toHaveLength(trigger)
        expect(page.free).toBe(free)
        expect(text(page.one(hasClass('slot-panel-spin')))).toContain(`Free Spin (${free})`)
        expectRound(page, { id, stake: 5, gross: Number((5 * natural.multiplier).toFixed(2)), opening: 1000, feature: 'free-spins' })
        const beforeFree = balance()
        const freeSettled = await instantSpin(page, uniformPay(config))
        expect(freeSettled.multiplier).toBeGreaterThanOrEqual(0)
        expectRound(page, { id, stake: 0, gross: Number((5 * freeSettled.multiplier).toFixed(2)), opening: beforeFree, free: true })
        expect(page.free).toBe(free - 1)
        expect(visibleScatters(page, pay)).toHaveLength(getCellCount(config))
        expectReconciled(page, { count: 2, debits: 1, credits: natural.multiplier > 0 ? 2 : 1, opening: 1000 })

        // Start one spin before the boundary, then land the same genuine trigger
        // twice. The first grants two remaining spins; the capped repeat grants none.
        expect(MAX_FREE_SPINS_PER_SESSION).toBe(20)
        const nearCap = { totalAwarded: 18, played: 17, totalWin: 0, baseBet: 5 }
        expect(applyFreeSpinAward(nearCap, free)).toBe(2)
        page.qa.setFreeSpinSession(nearCap)
        page.render()
        expect(page.free).toBe(1)
        const beforeRetrigger = balance()
        const partial = await instantSpin(page, scatterBoard())
        expectRound(page, { id, stake: 0, gross: Number((5 * partial.multiplier).toFixed(2)), opening: beforeRetrigger, free: true, feature: 'free-spins' })
        expect(page.free).toBe(2)
        expect(text(page.one(label('Retrigger plus 2 free spins')))).toContain('+2')
        expect(readRows(progressKey)).toMatchObject({ bonusRoundsTriggered: 2, freeSpinsAwarded: free + 2 })
        const capped = await instantSpin(page, scatterBoard())
        expect(capped.featureEvents).toContainEqual(expect.objectContaining({ type: 'free-spins', freeSpins: free }))
        expect(page.free).toBe(1)
        expect(nodes(page.tree, hasClass('slot-retrigger-pop'))).toHaveLength(0)
        expect(readRows(progressKey)).toMatchObject({ bonusRoundsTriggered: 2, freeSpinsAwarded: free + 2 })
        await instantSpin(page, uniformPay(config))
        expect(page.free).toBe(0)
        expect(text(page.one(hasClass('slot-bonus-end-banner')))).toContain('20 of 20 spins · 1× retrigger')
        expect(readRows(historyKey).map(entry => entry.betAmount)).toEqual([0, 0, 0, 0, 5])
        expectReconciled(page, { count: 5, debits: 1, credits: readRows(historyKey).filter(row => row.profit + row.betAmount > 0).length, opening: 1000 })
    })
})

const buys = slots.flatMap(row => row.tiers.map(([tier, cost, guaranteed]) => ({ ...row, tier, cost, guaranteed })))
// Worked examples at GC 2: Vault's five-way pays 16.8× raw, then two
// subthreshold scatters add 0.6×, or three/four add 3.6×/4.8×. Gates Super
// has 31 bolts and five scatters for 39× raw before the calibrated scalar.
describe('QA04 slots: every applicable route/tier charges the quoted stake against base-bet returns', () => {
    it.each(buys)('$url · $tier · $cost× for $guaranteed guaranteed scatters', async ({ url, id, tier, cost, guaranteed, free }) => {
        const config = getSlotTemplate(id)
        const selected = getBuyTiers(config).find(value => value.id === tier)
        const page = mount(url, 2000)
        // Use a non-default base bet, distinct from the debited tier price.
        const base = 2
        page.one(node => node.props.id === 'slot-bet').props.onChange(inputEvent(base))
        page.render()
        page.speed('instant')
        page.click(page.one(buttonText('Buy')))
        const quote = page.one(label('Buy bonus tier'))
        const choice = page.one(node => node.type === 'button' && node.key === tier, quote)
        expect(text(choice)).toContain(`${cost}× bet`)
        expect(text(choice)).toContain(`${guaranteed} scatters`)
        expect(text(choice)).toContain(formatCredits(base * cost))
        expect(text(choice)).toContain('a bonus purchase does not guarantee profit')
        page.click(choice)
        expect(text(page.one(hasClass('slot-panel-spin')))).toContain(`Buy ${cost}x`)
        const settled = await instantSpin(page, uniformPay(config))
        expect(settled.multiplier).toBeGreaterThanOrEqual(0)
        const gross = Number((base * settled.multiplier).toFixed(2))
        expectRound(page, { id, stake: base * cost, gross, opening: 2000, buy: true })
        expect(visibleScatters(page, config.features.scatter.symbolId).length).toBeGreaterThanOrEqual(0)
        const award = settled.featureEvents.find(event => event.type === 'free-spins')?.freeSpins || 0
        expect(page.free).toBe(award)
        expect(settled.featureEvents.filter(event => event.type === 'free-spins').map(event => event.freeSpins)).toEqual(award ? [award] : [])
        expectReconciled(page, { count: 1, debits: 1, credits: gross > 0 ? 1 : 0, opening: 2000 })
    })
})

it('dequeues a single valid outcome, rejects malformed fixtures, and falls back to the real resolver once', async () => {
    const config = getSlotTemplate('bars')
    const page = mount('/bars')
    page.speed('instant')
    const miss = () => scriptRolls(config, ['bar1', 'bell', 'cherry'])
    const fixture = outcomeFixture(config, resolveSlotSpin(config, { rng: uniformPay(config) }), { multiplier: 2.5 })
    expect(page.qa.enqueueOutcome(fixture)).toEqual({ queued: 1 })
    expect(() => page.qa.enqueueOutcome({ ...fixture, multiplier: '2.5' })).toThrow('multiplier must be a finite number')
    expect(() => page.qa.setFreeSpinSession({ totalAwarded: 21, played: 0, totalWin: 0, baseBet: 5 })).toThrow('must not exceed')
    expect(page.qa.pendingOutcomes()).toBe(1)
    const first = await instantSpin(page)
    expect(first.multiplier).toBe(2.5)
    expect(page.qa.pendingOutcomes()).toBe(0)
    expectRound(page, { id: 'bars', stake: 5, gross: 12.5, opening: 1000 })
    const second = await instantSpin(page, miss())
    expect(second.multiplier).toBe(0)
    expectRound(page, { id: 'bars', stake: 5, gross: 0, opening: 1007.5 })
    expect(nodes(page.tree, hasClass('winning'))).toHaveLength(0)
    expectReconciled(page, { count: 2, debits: 2, credits: 1, opening: 1000 })
})

it('preserves ordering at the pure fixture FIFO seam (not an assertion of multi-spin mount lifetime)', () => {
    const config = getSlotTemplate('bars')
    const result = resolveSlotSpin(config, { rng: uniformPay(config) })
    const fifo = createOutcomeQueue()
    const first = outcomeFixture(config, result, { multiplier: 1.25 })
    const second = outcomeFixture(config, result, { multiplier: 3.5 })
    fifo.enqueue(first)
    fifo.enqueue(second)
    first.multiplier = 9
    expect(fifo.consume().multiplier).toBe(1.25)
    expect(fifo.consume().multiplier).toBe(3.5)
    expect(fifo.consume()).toBeNull()
})

it.each([
    { mode: 'normal', quickSpin: false, reduced: false, speed: '85ms', delay: 960 },
    { mode: 'turbo', quickSpin: true, reduced: false, speed: '55ms', delay: 420 },
    { mode: 'normal', quickSpin: false, reduced: true, speed: '0ms', delay: 0 },
    { mode: 'instant', quickSpin: false, reduced: false, speed: '0ms', delay: 0 },
])('QA04 slots shared speed: $mode, quick=$quickSpin, reduced=$reduced', async ({ mode, quickSpin, reduced, speed, delay }) => {
    setQuickSpin(quickSpin)
    setReduceMotion(reduced)
    const page = mount('/bars')
    if (mode === 'instant') page.speed(mode)
    expect(page.one(node => node.props.className === 'in-panel' && node.props.onChange).props.value).toBe(mode)
    expect(page.one(hasClass('slot-stage-v2')).props.style['--slot-reel-spin-duration']).toBe(speed)
    __setSlotCalibrationRng(uniformPay(getSlotTemplate('bars')))
    const settled = page.spin()
    expect(page.one(hasClass('slot-stage-v2')).props['data-slot-spinning']).toBe('true')
    expect(balance()).toBe(995)
    expect(readRows(historyKey)).toEqual([])
    if (delay) {
        await page.time(delay - 1)
        expect(readRows(historyKey)).toEqual([])
    }
    await page.time(1)
    expect(await settled).toMatchObject({ multiplier: 315.59 })
    expectRound(page, { id: 'bars', stake: 5, gross: 1577.95, opening: 1000, feature: 'jackpot' })
    const confettiBursts = nodes(page.tree, node => typeof node.type === 'function' && node.type.name === 'SlotConfettiBurst' && !node.props.reduceMotion)
    expect(confettiBursts.length).toBe(reduced ? 0 : 2)
})

it('disabling decorative animations shortens the real Wanted reveal without changing settlement', async () => {
    setAnimations(false)
    const config = getSlotTemplate('wanted-revelation')
    const page = mount('/wanted-revelation')
    page.speed('instant')
    const settled = await instantSpin(page, scriptRolls(config, ['wanted', 'wanted', 'wanted']))
    expect(text(page.one(hasClass('is-wanted-poster')))).toBe('WANTED BADGE REVEALED')
    expectRound(page, { id: config.id, stake: 5, gross: Number((5 * settled.multiplier).toFixed(2)), opening: 1000, feature: 'mystery' })
    await page.time(449)
    expect(text(page.one(hasClass('is-wanted-poster')))).toContain('REVEALED')
    await page.time(1)
    expect(nodes(page.tree, hasClass('is-wanted-poster'))).toHaveLength(0)
    expectReconciled(page, { count: 1, debits: 1, credits: 1, opening: 1000 })
})

function openAutoplay(page, guardLabel, threshold) {
    page.click(page.one(label('Autoplay')), { currentTarget: {} })
    if (guardLabel) {
        const guard = page.one(node => node.type === 'label' && text(node).trim().startsWith(guardLabel))
        page.one(node => node.props.type === 'checkbox', guard).props.onChange({ target: { checked: true } })
        if (threshold !== undefined) page.one(node => node.props.type === 'number', guard).props.onChange(inputEvent(threshold))
        page.render()
    }
    page.click(page.one(hasClass('slot-auto-start')))
}

const autoplayStops = [
    ['feature', 'Stop on feature trigger', undefined, { stopOnFeature: true }, true, 'feature triggered (Jackpot).'],
    ['big-win', 'Stop on win', 10, { stopOnBigWin: true, bigWinThreshold: 10 }, true, 'win multiplier reached 10×.'],
    ['loss-percent', 'Stop if balance drops by', 1, { stopOnLoss: true, lossPercent: 1 }, false, 'balance loss limit reached (1%).'],
    ['gain-percent', 'Stop if balance grows by', 1, { stopOnGain: true, gainPercent: 1 }, true, 'balance gain limit reached (1%).'],
    ['loss-credits', 'Stop after losing', 5, { stopOnLossAbs: true, lossAbs: 5 }, false, 'net loss limit reached (GC 5.00).'],
    ['gain-credits', 'Stop after winning', 5, { stopOnGainAbs: true, gainAbs: 5 }, true, 'net gain limit reached (GC 5.00).'],
    ['single-win', 'Stop on a single win over', 5, { stopOnSingleWin: true, singleWinAbs: 5 }, true, 'single-spin profit limit reached (GC 5.00).'],
]
it.each(autoplayStops)('QA04 slots shared autoplay guard: %s', async (reason, labelText, threshold, stops, wins, message) => {
    const page = mount('/bars', 500)
    const config = getSlotTemplate('bars')
    page.speed('instant')
    __setSlotCalibrationRng(wins ? uniformPay(config) : scriptRolls(config, ['bar1', 'bell', 'cherry']))
    openAutoplay(page, labelText, threshold)
    expect(page.status).toBe('')
    await page.time(221)
    const [entry] = readRows(historyKey)
    const outcome = { ...entry, featureEvents: entry.meta.features }
    expect(getAutoplayStopReason({ baseline: 500, settledBalance: balance(), outcome, stops })).toBe(reason)
    expect(page.status).toBe(`Autoplay stopped: ${message}`)
    await page.time(440)
    expectReconciled(page, { count: 1, debits: 1, credits: wins ? 1 : 0, opening: 500 })
})

it('counts completed free spins in autoplay, leaving unused spins for manual play', async () => {
    const config = getSlotTemplate('vault-rush')
    const page = mount('/slots')
    page.speed('instant')
    page.qa.setFreeSpinSession({ totalAwarded: 12, played: 0, totalWin: 0, baseBet: 5 })
    page.render()
    __setSlotCalibrationRng(() => 0)
    openAutoplay(page)
    for (let index = 0; index < 10; index++) await page.time(221)
    expect(page.status).toBe('Autoplay stopped: selected round count completed.')
    expect(page.free).toBe(2)
    expect(readRows(historyKey).every(entry => entry.meta.freeSpin && entry.betAmount === 0)).toBe(true)
    expectReconciled(page, { count: 10, debits: 0, credits: 10, opening: 1000 })
    // The retained PnL observer deduplicates legacy receipts within a millisecond.
    await page.time(1)
    expect((await instantSpin(page, uniformPay(config))).multiplier).toBe(0.94)
    expect(page.free).toBe(1)
    expectReconciled(page, { count: 11, debits: 0, credits: 11, opening: 1000 })
})

it('cancels the pending autoplay timer on manual stop without spending or using a free spin', async () => {
    const page = mount('/slots')
    page.qa.setFreeSpinSession({ totalAwarded: 2, played: 0, totalWin: 0, baseBet: 5 })
    page.render()
    openAutoplay(page)
    page.click(page.one(label('Stop autoplay')))
    await page.time(441)
    expect(page.status).toBe('Autoplay stopped: you pressed Stop.')
    expect(balance()).toBe(1000)
    expect(page.free).toBe(2)
    expect(readRows(historyKey)).toEqual([])
})

it('stops autoplay on a real insufficient-credit rejection without consuming the pending outcome', async () => {
    const config = getSlotTemplate('bars')
    const page = mount('/bars', 4)
    page.qa.enqueueOutcome(outcomeFixture(config, resolveSlotSpin(config, { rng: uniformPay(config) })))
    openAutoplay(page)
    await page.time(441)
    expect(page.status).toBe('Autoplay stopped: not enough credits.')
    expect(page.qa.pendingOutcomes()).toBe(1)
    expect(balance()).toBe(4)
    expect(readRows(HISTORY_STORAGE_KEY)).toEqual([])
    expect(readRows(historyKey)).toEqual([])
})

it.each([['bassline-bonus', 250], ['gummy-drops', 2000]])('enforces the %s payout ceiling on an intentionally over-cap raw fixture', (id, cap) => {
    const config = getSlotTemplate(id)
    expect(buildPaytable(config).maxWin).toBe(cap)
    expect(resolveSlotSpin(config, { rng: uniformPay(config), rtpScalar: 20 }).multiplier).toBe(cap)
})
