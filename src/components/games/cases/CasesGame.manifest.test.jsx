import React from 'react'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Cases-local Node adapter: stable setters, dependency-aware hooks, isolated visits.
const h = vi.hoisted(() => ({ active: null, visits: [], preloader: { ready: true }, params: null, env: {} }))
vi.mock('react', async original => {
    const react = await original()
    const memo = (fn, deps) => {
        const visit = h.active, index = visit.cursor++, old = visit.hooks[index]
        if (!old || !deps || deps.some((value, i) => !Object.is(value, old.deps?.[i])) || deps.length !== old.deps?.length) {
            visit.hooks[index] = { value: fn(), deps }
        }
        return visit.hooks[index].value
    }
    const effect = (fn, deps) => {
        const visit = h.active, index = visit.cursor++, old = visit.hooks[index]
        if (!old || !deps || deps.length !== old.deps?.length || deps.some((value, i) => !Object.is(value, old.deps?.[i]))) {
            visit.pending.push(() => {
                old?.cleanup?.()
                const slot = { deps, setup: fn }
                visit.hooks[index] = slot
                slot.cleanup = fn()
            })
        }
    }
    return {
        ...react,
        useState(initial) {
            const visit = h.active, index = visit.cursor++
            if (!visit.hooks[index]) {
                const slot = { value: typeof initial === 'function' ? initial() : initial }
                slot.set = next => {
                    visit.writes++
                    const value = typeof next === 'function' ? next(slot.value) : next
                    if (!Object.is(value, slot.value)) { slot.value = value; visit.dirty = true }
                }
                visit.hooks[index] = slot
            }
            const slot = visit.hooks[index]
            return [slot.value, slot.set]
        },
        useRef(initial) {
            const visit = h.active, index = visit.cursor++
            return visit.hooks[index] ||= { current: initial }
        },
        useMemo: memo,
        useCallback: (fn, deps) => memo(() => fn, deps),
        useEffect: effect,
        useLayoutEffect: effect,
    }
})
vi.mock('react-dom', async original => ({
    ...await original(), createPortal: children => { h.active.portals.push(children); return null },
}))
vi.mock('react-router-dom', () => ({ useSearchParams: () => [h.params, h.env.setSearchParams] }))
vi.mock('../../../context/CreditContext', () => ({ useCredits: () => h.env.credits }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => h.env.audio }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => h.env.sfx }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm() {} }))
vi.mock('../../../hooks/useSettings', () => ({ useSettings: () => ({ haptics: false, sfx: false }) }))
vi.mock('../../../hooks/useCaseCollection', () => ({ useCaseCollection: () => h.env.collection }))
vi.mock('../../../hooks/useCsCollection', () => ({ useCsCollection: () => h.env.catalog }))
vi.mock('../../../hooks/useProgress', async original => ({ ...await original(), recordCaseDrop: (...args) => h.env.progress(...args) }))
vi.mock('../../../hooks/useScrollActionIntoView', () => ({ useScrollActionIntoView() {} }))
vi.mock('../../games/resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => h.preloader }))
vi.mock('../../../utils/haptics', () => ({ haptic() {}, cancelHaptics() {} }))
vi.mock('../../../utils/fairRng', async original => ({
    ...await original(), nextRoll: (...args) => h.env.roll(...args), getProvablyFair: () => null,
    getRecentRolls: () => [], maskSeed: value => value, setClientSeed() {},
}))
vi.mock('../primitives', async original => ({
    ...await original(), useGameSession: () => h.env.session, useRoundMachine: () => h.env.machine,
}))

import CasesGame from './CasesGame'
import { CaseCatalogBrowser, CaseCategorySummary, CaseDropOdds, CaseReelPreview } from './CaseCatalogView'
import CaseInventoryView from './CaseInventoryView'
import { CASE_CATEGORIES } from './caseEconomy'
const CASE_CATEGORY_VALUES = CASE_CATEGORIES.map(entry => entry.value)
import { useCasesManifest } from './useCasesManifest'
import { filterCasesByCategory, normalizeCaseForRuntime, rarityDropWeight } from './caseEconomy'
import * as opening from './caseOpening'

const realCatalog = JSON.parse(readFileSync(new URL('../../../../public/data/cs-cases.json', import.meta.url), 'utf8'))
const fixture = (overrides = {}) => [{
    id: 'case-one', name: 'Test case', items: [{ id: 'skin-one', name: 'Test skin', rarity: 'Mil-Spec Grade', valueGc: 2 }],
    ...overrides,
}]
const response = data => ({ ok: true, json: vi.fn().mockResolvedValue(data) })
const deferred = () => {
    let resolve, reject
    const promise = new Promise((yes, no) => { resolve = yes; reject = no })
    return { promise, resolve, reject }
}

function mount(render = useCasesManifest) {
    const visit = { hooks: [], cursor: 0, pending: [], portals: [], writes: 0, dirty: false, mounted: true }
    visit.render = () => {
        let passes = 0
        do {
            if (++passes > 20) throw new Error('Unbounded Cases rerender')
            h.active = visit; visit.cursor = 0; visit.pending = []; visit.portals = []; visit.dirty = false
            visit.value = render()
            if (h.env.stageNode) {
                const stage = nodes(visit).find(node => node.type === 'div' && node.props.className?.startsWith('cases-stage '))
                stage.ref.current = h.env.stageNode
            }
            visit.pending.splice(0).forEach(effect => effect())
        } while (visit.dirty)
        return visit.value
    }
    visit.cleanup = () => {
        visit.hooks.forEach(slot => { slot?.cleanup?.(); if (slot) slot.cleanup = undefined })
        visit.mounted = false
    }
    visit.replay = () => {
        visit.cleanup(); visit.mounted = true
        h.active = visit
        visit.hooks.forEach(slot => { if (slot?.setup) slot.cleanup = slot.setup() })
        visit.render()
    }
    h.visits.push(visit)
    visit.render()
    return visit
}
async function settle(visit) {
    // Fetch, JSON, publication and finally each receive a microtask turn.
    for (let i = 0; i < 12; i++) await Promise.resolve()
    if (visit.mounted) visit.render()
}
function nodes(visit, root = visit.value, includeReels = true) {
    const found = []
    const walk = node => {
        if (!React.isValidElement(node)) return
        found.push(node)
        if (typeof node.type === 'function' && (
            [CaseCatalogBrowser, CaseCategorySummary, CaseDropOdds, CaseInventoryView, CaseReelPreview].includes(node.type)
            || ['CaseRightPanel', 'CoreStageFrame'].includes(node.type.name)
            || (includeReels && ['CaseMultiOpenGrid', 'CaseReelTile'].includes(node.type.name))
        )) {
            walk(node.type(node.props))
            return
        }
        React.Children.forEach(node.props.children, walk)
        React.Children.forEach(node.props.aside, walk)
        React.Children.forEach(node.props.panel, walk)
    }
    walk(root)
    if (root === visit.value) visit.portals.forEach(walk)
    return found
}
// Selection tests inspect the stage controls and layout, not the reel's tiles.
const allNodes = visit => nodes(visit, visit.value, false)
function find(visit, predicate) {
    const node = nodes(visit).find(predicate)
    expect(node, 'actual Cases control exists').toBeTruthy()
    return node
}
const desktop = visit => find(visit, node => node.type === 'button' && node.props['data-game-action']?.startsWith('case-open'))
const mobile = visit => find(visit, node => node.type === 'button' && Object.hasOwn(node.props, 'data-cases-mobile-open'))
const auto = visit => find(visit, node => node.props['data-case-action'] === 'auto-start')
const retry = visit => {
    const control = nodes(visit, frame(visit).props.loadingNode).find(node => node.type === 'button' && node.props['aria-label'] === 'Retry loading cases')
    expect(control, 'native Retry exists in the visible loading slot').toBeTruthy()
    return control
}
const frame = visit => find(visit, node => node.type?.name === 'CoreStageFrame')
const text = node => React.isValidElement(node) ? React.Children.toArray(node.props.children).map(text).join('') : String(node ?? '')
const witnesses = () => [h.env.credits.placeBet, h.env.credits.addWinnings, h.env.creation, h.env.roll, h.env.machine.start, h.env.session.record, h.env.collection.recordDrop, h.env.progress]
function expectInert() { witnesses().forEach(fn => expect(fn).not.toHaveBeenCalled()) }
function attemptActions(visit) {
    for (const control of [desktop(visit), mobile(visit)]) {
        expect(control.props.disabled).toBe(true)
        control.props.onClick() // Deliberately bypass native disabled protection.
        control.props.onMouseDown()
        control.props.onMouseUp()
        control.props.onMouseDown()
        control.props.onMouseLeave()
        control.props.onTouchStart()
        control.props.onTouchEnd()
        control.props.onMouseDown() // Leave a hold armed if the readiness guard is missing.
    }
    expect(auto(visit).props.disabled).toBe(true)
    auto(visit).props.onClick()
    visit.render()
    expect(visit.value.props.aside.props.isHolding).toBe(false)
    expect(visit.value.props.aside.props.autoOpen).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
}

beforeEach(() => {
    vi.useFakeTimers()
    h.visits = []; h.preloader = { ready: true }; h.params = new URLSearchParams()
    h.env = {
        setSearchParams: vi.fn(), credits: { balance: 1000, placeBet: vi.fn(() => true), addWinnings: vi.fn(), showToast: vi.fn() },
        audio: { play: vi.fn() }, sfx: { play: vi.fn() },
        catalog: { loaded: false, catalog: null, load: vi.fn() },
        collection: { drops: [], pokedex: {}, caseStats: {}, summary: { uniqueVariants: 0 }, recordDrop: vi.fn() },
        session: { history: [], stats: { lastResults: [] }, record: vi.fn() },
        machine: { start: vi.fn(), emit: vi.fn(), finish: vi.fn() }, progress: vi.fn(), roll: vi.fn(() => ({ roll: 0.5 })),
        creation: vi.spyOn(opening, 'createCaseOpeningRound'),
    }
    vi.stubGlobal('window', { setTimeout, clearTimeout, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('document', { body: {}, activeElement: null, documentElement: { classList: { contains: () => false } } })
    vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => {
    h.visits.forEach(visit => { if (visit.mounted) visit.cleanup() })
    vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers()
})

describe('Cases manifest request boundary', () => {
    it.each(['network', 'http', 'json'])('settles %s failure and retries once synchronously before rerender', async kind => {
        const json = vi.fn().mockRejectedValue(new Error('bad JSON'))
        if (kind === 'network') fetch.mockRejectedValueOnce(new Error('offline'))
        else fetch.mockResolvedValueOnce(kind === 'http' ? { ok: false, status: 503, json } : { ok: true, json })
        const visit = mount()
        expect(visit.value).toMatchObject({ cases: null, status: 'loading', error: null })
        const stableRetry = visit.value.retry
        await settle(visit)
        expect(visit.value).toMatchObject({ cases: null, status: 'error' })
        expect(visit.value.error).toBeTruthy()
        if (kind === 'http') expect(json).not.toHaveBeenCalled()
        const pending = deferred()
        fetch.mockReturnValueOnce(pending.promise)
        visit.value.retry(); visit.value.retry()
        expect(fetch).toHaveBeenCalledTimes(2)
        visit.render()
        expect(visit.value).toMatchObject({ cases: null, status: 'loading', error: null })
        expect(visit.value.retry).toBe(stableRetry)
        pending.reject(new Error('still offline')); await settle(visit)
        expect(visit.value.status).toBe('error')
        fetch.mockResolvedValueOnce(response(fixture()))
        visit.value.retry(); await settle(visit)
        expect(visit.value).toMatchObject({ status: 'ready', error: null })
        expect(visit.value.cases).toEqual(fixture().map(value => normalizeCaseForRuntime(value)))
        expect(fetch.mock.calls.map(([url]) => url)).toEqual(Array(3).fill('/data/cs-cases.json'))
    })

    it.each([
        null, {}, [], [null], [true], fixture({ id: '' }), fixture({ id: 3 }), fixture({ name: ' ' }),
        fixture({ items: [] }), fixture({ items: null }), fixture({ items: [null] }),
        fixture({ items: [{ id: 'i', name: '' }] }), fixture({ items: [{ id: [], name: 'Skin' }] }),
        [...fixture(), ...fixture()], fixture({ type: {} }), fixture({ type: [] }), fixture({ type: 1 }),
        fixture({ items: [{ id: 'i', name: 'Skin', rarity: {} }] }), fixture({ items: [{ id: 'i', name: 'Skin', rarity: [] }] }),
        fixture({ items: [{ id: 'i', name: 'Skin', rarity: '__proto__' }] }),
        fixture({ openPriceGc: 1e308 }), fixture({ items: [{ id: 'i', name: 'Skin', valueGc: 1e308 }] }),
    ].map(data => ({ data })))('rejects an unusable roster without publishing partial cases: %j', async ({ data }) => {
        fetch.mockResolvedValueOnce(response(data))
        const visit = mount(); await settle(visit)
        expect(visit.value.status).toBe('error')
        expect(visit.value.cases).toBeNull()
        expect(visit.value.error).toBeTruthy()
    })

    it('contains an exception from the actual normalizer', async () => {
        const data = fixture()
        Object.defineProperty(data[0], 'openPriceGc', { get() { throw new Error('unreadable price') } })
        fetch.mockResolvedValueOnce(response(data))
        const visit = mount(); await settle(visit)
        expect(visit.value.status).toBe('error')
        expect(visit.value.cases).toBeNull()
    })

    it.each([undefined, null, false, true, 0, 7, '', 'Unmapped rarity'])('retains optional rarity fallback %j and missing prices/images', async rarity => {
        const data = fixture({ type: null, items: [{ id: 'i', name: 'Skin', rarity }] })
        fetch.mockResolvedValueOnce(response(data))
        const visit = mount(); await settle(visit)
        expect(visit.value.status).toBe('ready')
        expect(visit.value.cases).toEqual(data.map(value => normalizeCaseForRuntime(value)))
        expect(rarityDropWeight(visit.value.cases[0].items[0])).toBe(12)
    })

    it('preserves all 60 cases and 987 items through the unchanged normalizer', async () => {
        fetch.mockResolvedValueOnce(response(realCatalog))
        const visit = mount(); await settle(visit)
        expect(visit.value.status).toBe('ready')
        expect(visit.value.cases).toEqual(realCatalog.map(value => normalizeCaseForRuntime(value)))
        expect(visit.value.cases).toHaveLength(60)
        expect(visit.value.cases.flatMap(value => value.items)).toHaveLength(987)
    })

    it.each(['resolve', 'reject'])('suppresses stale %s/finally during pending and ready replacements', async outcome => {
        for (const replacementReady of [false, true]) {
            const oldJson = deferred(), nextJson = deferred()
            fetch.mockResolvedValueOnce({ ok: true, json: () => oldJson.promise })
            fetch.mockResolvedValueOnce({ ok: true, json: () => nextJson.promise })
            const visit = mount(); await settle(visit)
            visit.replay(); await settle(visit)
            const requestCount = fetch.mock.calls.length
            if (replacementReady) { nextJson.resolve(fixture({ id: 'new' })); await settle(visit) }
            const writes = visit.writes
            if (outcome === 'resolve') oldJson.resolve(fixture({ id: 'old' }))
            else oldJson.reject(new Error('obsolete JSON'))
            await settle(visit)
            expect(visit.writes).toBe(writes)
            if (!replacementReady) {
                visit.value.retry(); visit.value.retry()
                expect(fetch).toHaveBeenCalledTimes(requestCount)
                expect(visit.value.status).toBe('loading')
                nextJson.resolve(fixture({ id: 'new' })); await settle(visit)
            }
            expect(visit.value.status).toBe('ready')
            expect(visit.value.cases[0].id).toBe('new')
            visit.cleanup()
        }
    })

    it.each(['resolve', 'reject'])('does not publish unmounted %s into a separate re-entry', async outcome => {
        const old = deferred()
        fetch.mockReturnValueOnce(old.promise)
        const first = mount(); first.cleanup()
        fetch.mockResolvedValueOnce(response(fixture({ id: 'new-visit' })))
        const second = mount(); await settle(second)
        const writes = first.writes
        if (outcome === 'resolve') old.resolve(response(fixture({ id: 'old-visit' })))
        else old.reject(new Error('old visit'))
        await settle(second)
        expect(first.writes).toBe(writes)
        first.value.retry()
        expect(fetch).toHaveBeenCalledTimes(2)
        expect(second.value.cases[0].id).toBe('new-visit')
    })
})

describe('Actual Cases controls and visible preparation slot', () => {
    it('renders a local live error while the independent preloader remains pending, with stable pending Retry', async () => {
        h.preloader.ready = false
        fetch.mockRejectedValueOnce(new Error('private exception text'))
        const visit = mount(CasesGame)
        expect(text(frame(visit).props.loadingNode)).toContain('Loading cases…')
        await settle(visit)
        const errorSlot = frame(visit).props.loadingNode
        expect(frame(visit).props.loading).toBe(true)
        expect(errorSlot.props).toMatchObject({ role: 'status', 'aria-live': 'polite' })
        expect(errorSlot.props['aria-busy']).not.toBe(true)
        expect(text(errorSlot)).toContain('Cases are unavailable. Try again.')
        expect(text(errorSlot)).not.toContain('private exception text')
        const pending = deferred(); fetch.mockReturnValueOnce(pending.promise)
        const firstRetry = retry(visit)
        firstRetry.props.onClick(); firstRetry.props.onClick(); visit.render()
        const pendingSlot = frame(visit).props.loadingNode
        expect(pendingSlot.type).toBe(errorSlot.type)
        expect(pendingSlot.props).toMatchObject({ role: 'status', 'aria-live': 'polite', 'aria-busy': true })
        expect(text(pendingSlot)).toContain('Loading cases…')
        expect(retry(visit).type).toBe(firstRetry.type)
        expect(retry(visit).props.disabled).toBe(true)
        expect(fetch).toHaveBeenCalledTimes(2)
        expectInert()
    })

    it.each(['pending', 'error', 'preloader'])('rejects actual desktop/mobile/native/Auto/hold handlers while %s without latent play', async state => {
        const request = deferred()
        h.preloader.ready = state !== 'preloader'
        fetch.mockReturnValueOnce(request.promise)
        const visit = mount(CasesGame)
        if (state === 'error') { request.reject(new Error('offline')); await settle(visit) }
        if (state === 'preloader') { request.resolve(response(fixture())); await settle(visit) }
        attemptActions(visit)
        vi.advanceTimersByTime(2000); visit.render()
        expectInert()
        if (state === 'error') {
            fetch.mockResolvedValueOnce(response(fixture()))
            retry(visit).props.onClick(); visit.render()
            attemptActions(visit)
            vi.advanceTimersByTime(2000); visit.render()
            expectInert()
            await settle(visit)
        } else if (state === 'pending') {
            request.resolve(response(fixture())); await settle(visit)
        }
        h.preloader.ready = true; visit.render()
        vi.advanceTimersByTime(2000); visit.render()
        expectInert()
        expect(auto(visit).props.disabled).toBe(false)
        expect(h.env.catalog.load).not.toHaveBeenCalled()
        expect(h.env.setSearchParams).not.toHaveBeenCalled()
        find(visit, node => node.type === 'button' && node.props.children === 'Inventory').props.onClick()
        visit.render()
        expect(h.env.catalog.load).toHaveBeenCalledTimes(1)
    })

    it('filters inventory drops without hiding unrelated locked skins or changing history filters', async () => {
        const drop = { dropId: 'drop-one', key: 'opened-variant', name: 'Opened skin', rarity: 'Restricted', wearShort: 'FN' }
        h.env.collection.drops = [drop]
        h.env.collection.pokedex = { [drop.key]: { skinId: 'opened' } }
        h.env.collection.summary = { uniqueVariants: 1, activeDrops: 1, archivedDrops: 0, favoriteDrops: 0 }
        h.env.catalog.loaded = true
        h.env.catalog.catalog = {
            totalSkins: 3,
            skins: {
                opened: { id: 'opened', name: 'Opened skin', rarity: { name: 'Restricted' } },
                locked: { id: 'locked', name: 'Locked purple', rarity: { name: 'Restricted' } },
                other: { id: 'other', name: 'Locked pink', rarity: { name: 'Classified' } },
            },
        }
        fetch.mockResolvedValueOnce(response(fixture()))
        const visit = mount(CasesGame); await settle(visit)
        const navigate = label => {
            const switcher = find(visit, node => node.props['aria-label'] === 'Cases view')
            nodes(visit, switcher).find(node => node.type === 'button' && text(node) === label).props.onClick()
            visit.render()
        }
        const rarityChip = label => {
            const group = find(visit, node => node.props['aria-label'] === 'Inventory rarity filters')
            return nodes(visit, group).find(node => node.type === 'button' && text(node).startsWith(label))
        }
        const lockedNames = () => nodes(visit).map(node => node.props['aria-label']).filter(label => label?.startsWith('Locked skin '))

        navigate('Inventory')
        expect(lockedNames()).toEqual(['Locked skin Locked purple', 'Locked skin Locked pink'])
        const search = find(visit, node => node.props['aria-label'] === 'Search inventory')
        search.props.onChange({ target: { value: 'no matching names' } }); visit.render()
        expect(text(find(visit, node => node.props.className === 'cases-empty'))).toBe('No inventory items match those filters.')
        expect(lockedNames()).toEqual(['Locked skin Locked purple', 'Locked skin Locked pink'])
        rarityChip('Classified').props.onClick(); visit.render()
        expect(lockedNames()).toEqual(['Locked skin Locked pink'])

        navigate('History')
        expect(text(find(visit, node => node.props.className === 'cases-history-name'))).toBe('Opened skin')
        const historyFilter = find(visit, node => node.type === 'select' && node.props['aria-label'] === 'Rarity filter')
        historyFilter.props.onChange({ target: { value: 'Restricted' } }); visit.render()
        navigate('Inventory')
        expect(rarityChip('Classified').props.className).toBe('active')
        expect(lockedNames()).toEqual(['Locked skin Locked pink'])
    })

    it.each([false, true])('a deliberate ready %s Open reaches real round creation and the stake boundary', async useMobile => {
        fetch.mockResolvedValueOnce(response(fixture()))
        const visit = mount(CasesGame); await settle(visit)
        const control = useMobile ? mobile(visit) : desktop(visit)
        expect(control.props.disabled).toBe(false)
        control.props.onClick()
        expect(h.env.credits.placeBet).toHaveBeenCalledTimes(1)
        expect(h.env.creation).toHaveBeenCalledTimes(1)
        expect(h.env.roll).toHaveBeenCalled()
        expect(h.env.machine.start).toHaveBeenCalledTimes(1)
        expect(vi.getTimerCount()).toBeGreaterThan(0)
        expect(h.env.session.record).not.toHaveBeenCalled()
        expect(h.env.collection.recordDrop).not.toHaveBeenCalled()
    })

    it.each(['desktop', 'mobile'])('observes real %s hold scheduling and release/leave/touch cancellation', async surface => {
        fetch.mockResolvedValueOnce(response(fixture()))
        const visit = mount(CasesGame); await settle(visit)
        const control = surface === 'desktop' ? desktop : mobile
        for (const [down, up] of [['onMouseDown', 'onMouseUp'], ['onMouseDown', 'onMouseLeave'], ['onTouchStart', 'onTouchEnd']]) {
            control(visit).props[down](); visit.render()
            expect(visit.value.props.aside.props.isHolding).toBe(true)
            expect(vi.getTimerCount()).toBe(1)
            control(visit).props[up](); visit.render()
            expect(visit.value.props.aside.props.isHolding).toBe(false)
            expect(vi.getTimerCount()).toBe(0)
        }
        control(visit).props.onTouchStart(); visit.render()
        vi.advanceTimersByTime(500); visit.render()
        expect(visit.value.props.aside.props.autoOpen).toBe(true)
        expect(vi.getTimerCount()).toBeGreaterThan(0)
        expectInert()
        find(visit, node => node.props['data-case-action'] === 'auto-stop').props.onClick(); visit.render()
        expect(vi.getTimerCount()).toBe(0)
        expectInert()
    })

    it('preserves deliberate ready Start auto scheduling', async () => {
        fetch.mockResolvedValueOnce(response(fixture()))
        const visit = mount(CasesGame); await settle(visit)
        auto(visit).props.onClick(); visit.render()
        expect(visit.value.props.aside.props.autoOpen).toBe(true)
        expect(vi.getTimerCount()).toBe(1)
        expectInert()
        vi.advanceTimersByTime(760); visit.render()
        expect(h.env.credits.placeBet).toHaveBeenCalledTimes(1)
        expect(h.env.machine.start).toHaveBeenCalledTimes(1)
    })

    it('preserves requested/default/invalid selection and later query updates without load-time URL writes', async () => {
        const normalized = realCatalog.map(value => normalizeCaseForRuntime(value))
        const popular = filterCasesByCategory(normalized, 'popular')[0]
        for (const requested of [null, 'crate-4668', 'not-a-case']) {
            h.params = new URLSearchParams(requested ? { caseId: requested } : {})
            fetch.mockRejectedValueOnce(new Error('offline'))
            const visit = mount(CasesGame); await settle(visit)
            fetch.mockResolvedValueOnce(response(realCatalog))
            retry(visit).props.onClick(); await settle(visit)
            const panel = visit.value.props.aside
            expect(panel.props.allCases).toEqual(normalized)
            expect(panel.props.activeCase.id).toBe(requested === 'crate-4668' ? requested : popular.id)
            h.params = new URLSearchParams({ caseId: normalized[1].id }); visit.render()
            expect(visit.value.props.aside.props.activeCase.id).toBe(normalized[1].id)
            expect(h.env.setSearchParams).not.toHaveBeenCalled()
            expect(h.env.catalog.load).not.toHaveBeenCalled()
            visit.cleanup()
        }
    })

    it('keeps hostile-looking names as literal React text', async () => {
        const name = '<img src=x onerror=alert(1)>'
        fetch.mockResolvedValueOnce(response(fixture({ name })))
        const visit = mount(CasesGame); await settle(visit)
        expect(nodes(visit).some(node => node.type === 'strong' && node.props.children === name)).toBe(true)
        expect(nodes(visit).some(node => node.props.dangerouslySetInnerHTML)).toBe(false)
    })

    it('ignores a mid-round deep link and keeps the in-flight round on its case (QA041)', async () => {
        // A back/forward or pasted URL during a spin used to repoint `activeCase`
        // while finishPendingRound still settled the old round's picks, showing
        // one case's drops under another.
        h.params = new URLSearchParams()
        fetch.mockResolvedValueOnce(response(realCatalog))
        const visit = mount(CasesGame); await settle(visit)
        const opened = visit.value.props.aside.props.activeCase.id
        const other = realCatalog.map(value => normalizeCaseForRuntime(value))
            .find(value => value.id !== opened).id
        desktop(visit).props.onClick(); visit.render()
        expect(visit.value.props.aside.props.running, 'round is in flight').toBe(true)
        h.params = new URLSearchParams({ caseId: other }); visit.render()
        expect(visit.value.props.aside.props.activeCase.id, 'selection pinned while spinning').toBe(opened)
        // One real tick: the guard holds while the round is still running, and the
        // effect only re-applies the queued caseId once `running` is false.
        vi.advanceTimersByTime(500); visit.render()
        expect(visit.value.props.aside.props.activeCase.id, 'still pinned mid-round').toBe(opened)
        for (let i = 0; i < 40 && visit.value.props.aside.props.running; i++) {
            vi.advanceTimersByTime(500); visit.render()
        }
        // The round settled and credited without the case ever changing under it;
        // the queued selection then applies on the same render that clears `running`.
        // If it had switched mid-round, finishPendingRound would have shown the old
        // picks under the new case - which the running-state pin above prevents.
        expect(h.env.credits.addWinnings).toHaveBeenCalled()
        expect(visit.value.props.aside.props.activeCase.id, 'queued deep link applied after settle').toBe(other)
        visit.cleanup()
    })

    it('pages a settled result out of the DOM on every selection path (QA041)', async () => {
        // A real round is opened and advanced to settlement, so `results` is
        // genuinely non-empty before the case changes. Without that, "no stale
        // result" would pass trivially and prove nothing.
        const normalized = realCatalog.map(value => normalizeCaseForRuntime(value))
        const stage = visit => find(visit, node => node.type === 'div'
            && String(node.props.className || '').startsWith('cases-stage '))
        const summaryBlocks = visit => allNodes(visit).filter(node =>
            String(node.props?.className || '').split(' ').includes('cases-round-summary'))
        const reels = visit => allNodes(visit).filter(node => node.props['data-case-layout'])
        const findToast = visit => allNodes(visit).find(node => node.type?.name === 'ResultToast')
        const runRound = visit => {
            desktop(visit).props.onClick(); visit.render()
            for (let i = 0; i < 40 && !String(stage(visit).props.className).includes('has-result'); i++) {
                vi.advanceTimersByTime(500); visit.render()
            }
            expect(stage(visit).props.className, 'round settled with a visible result').toContain('has-result')
            expect(summaryBlocks(visit), 'settlement summary must exist before selection').toHaveLength(1)
            expect(reels(visit)).toHaveLength(1)
            expect(findToast(visit)?.props.result?.message, 'settlement toast before selection').toBeTruthy()
        }
        const paths = {
            'direct case click': visit => {
                const panel = visit.value.props.aside
                const target = normalized.find(value => value.id !== panel.props.activeCase.id).id
                panel.props.selectCase(target); visit.render()
            },
            'category selection': visit => {
                const first = visit.value.props.aside.props.activeCase.id
                const toggle = allNodes(visit).find(node => node.type === 'button'
                    && String(node.props.className || '').includes('cases-browser-toggle'))
                if (toggle.props['aria-expanded'] === false) { toggle.props.onClick(); visit.render() }
                const chips = allNodes(visit).filter(node => node.type === 'button'
                    && String(node.props.className || '').includes('cases-category-chip'))
                const pick = chips.find((node, index) => {
                    const firstForCategory = filterCasesByCategory(normalized, CASE_CATEGORY_VALUES[index])[0]
                    return firstForCategory && firstForCategory.id !== first
                })
                expect(pick, 'a chip selecting another case').toBeTruthy()
                pick.props.onClick(); visit.render()
            },
            'URL deep link': visit => {
                const first = visit.value.props.aside.props.activeCase.id
                h.params = new URLSearchParams({ caseId: normalized.find(value => value.id !== first).id })
                visit.render()
            },
            'manifest auto-selection after replay': async visit => {
                fetch.mockResolvedValueOnce(response(realCatalog.filter(value => value.id !== visit.value.props.aside.props.activeCase.id)))
                visit.replay(); await settle(visit)
            },
        }
        for (const [label, act] of Object.entries(paths)) {
            fetch.mockResolvedValueOnce(response(realCatalog))
            const visit = mount(CasesGame); await settle(visit)
            const before = visit.value.props.aside.props.activeCase.id
            runRound(visit)
            const creditsAtSettle = h.env.credits.addWinnings.mock.calls.length
            h.env.credits.placeBet.mockClear()
            await act(visit)
            expect(visit.value.props.aside.props.activeCase.id, `${label}: selection changed`).not.toBe(before)
            expect(stage(visit).props.className, `${label}: stale result stage cleared`).not.toContain('has-result')
            expect(summaryBlocks(visit).length, `${label}: stale summary cleared`).toBe(0)
            expect(reels(visit).length, `${label}: old winner reel cleared`).toBe(0)
            expect(findToast(visit), `${label}: old toast unmounted`).toBeUndefined()
            expect(h.env.credits.placeBet, `${label}: selecting a case charges nothing`).not.toHaveBeenCalled()
            expect(h.env.credits.addWinnings.mock.calls.length, `${label}: settling already credited; selection adds none`)
                .toBe(creditsAtSettle)
            visit.cleanup()
        }
    })

    it('clears a bulk result on a quantity-only change before the next opening (QA041)', async () => {
        fetch.mockResolvedValueOnce(response(fixture()))
        const visit = mount(CasesGame); await settle(visit)
        const choose = label => {
            find(visit, node => node.type === 'button' && text(node) === label).props.onClick()
            visit.render()
        }
        const openAndSkip = () => {
            desktop(visit).props.onClick(); visit.render()
            choose('Skip')
        }
        const summary = () => nodes(visit).find(node => node.props.className === 'cases-round-summary')
        const walletsAndRecords = [h.env.credits.placeBet, h.env.credits.addWinnings, h.env.collection.recordDrop, h.env.session.record]

        choose('Bulk ×10')
        openAndSkip()
        expect(text(summary())).toContain('Rows10/10')
        expect(h.env.collection.recordDrop).toHaveBeenCalledTimes(10)
        expect(h.env.session.record.mock.calls[0][0].label).toBe('Test case x10')
        const counts = walletsAndRecords.map(fn => fn.mock.calls.length)

        choose('Multi ×3')
        expect(summary()).toBeUndefined()
        expect(nodes(visit).some(node => node.props['data-case-layout'] === 'stacked-rows')).toBe(false)
        expect(walletsAndRecords.map(fn => fn.mock.calls.length)).toEqual(counts)

        openAndSkip()
        expect(text(summary())).toContain('Rows3/3')
        expect(h.env.credits.placeBet).toHaveBeenCalledTimes(2)
        expect(h.env.credits.addWinnings).toHaveBeenCalledTimes(2)
        expect(h.env.collection.recordDrop).toHaveBeenCalledTimes(13)
        const winners = nodes(visit).filter(node => node.props['data-case-target'] === 'true')
        expect(winners.map(node => node.props['data-case-outcome-variant'])).toEqual(
            h.env.collection.recordDrop.mock.calls.slice(10).map(([drop]) => drop.variantKey),
        )
        expect(h.env.session.record.mock.calls[1][0].label).toBe('Test case x3')
    })

    it.each([['Multi ×3', 3], ['Bulk ×10', 10]])('lands the displayed %s winners at the resized pointer on Skip (QA039)', async (mode, count) => {
        let width = 104
        h.env.stageNode = {
            querySelector: () => ({ offsetWidth: width, offsetLeft: 0, nextElementSibling: { offsetLeft: width + 4 } }),
        }
        const resize = new EventTarget()
        window.addEventListener = resize.addEventListener.bind(resize)
        window.removeEventListener = resize.removeEventListener.bind(resize)
        let wearRoll = 0
        h.env.roll.mockImplementation(game => ({ roll: game === 'cases-wear' ? (wearRoll++ % 5) * 0.2 : 0.5 }))
        fetch.mockResolvedValueOnce(response(fixture()))
        const visit = mount(CasesGame); await settle(visit)
        const choose = label => {
            find(visit, node => node.type === 'button' && text(node) === label).props.onClick()
            visit.render()
        }
        const tracks = () => nodes(visit).filter(node => node.props.className?.split(' ').includes('cases-carousel-track'))
        const offsets = () => tracks().map(node => Number(node.props.style.transform.match(/^translate\(([-\d.]+)px/)[1]))
        const variants = () => nodes(visit).filter(node => node.props['data-case-target'] === 'true')
            .map(node => node.props['data-case-outcome-variant'])

        choose(mode)
        desktop(visit).props.onClick(); visit.render()
        vi.advanceTimersByTime(420); visit.render()
        expect(offsets()).toEqual(Array(count).fill(-432))
        vi.advanceTimersByTime(180); visit.render()
        width = 92; resize.dispatchEvent(new Event('resize'))
        choose('Skip')
        expect(offsets()).toEqual(Array(count).fill(-2734))
        expect(tracks().map(node => node.props.style.transition)).toEqual(Array(count).fill('none'))
        expect(variants()).toEqual(h.env.collection.recordDrop.mock.calls.map(([drop, provenance]) => {
            expect(provenance).toMatchObject({ caseId: 'case-one', caseName: 'Test case' })
            return drop.variantKey
        }))
        expect(h.env.machine.finish).toHaveBeenCalledWith(expect.objectContaining({ skipped: true }))

        width = 104; resize.dispatchEvent(new Event('resize')); visit.render()
        expect(offsets()).toEqual(Array(count).fill(-3076))
        expect(h.env.credits.placeBet).toHaveBeenCalledTimes(1)
        expect(h.env.credits.addWinnings).toHaveBeenCalledTimes(1)
        expect(h.env.collection.recordDrop).toHaveBeenCalledTimes(count)
    })

    it('reopens a usable case browser after settlement without a reload (QA038)', async () => {
        fetch.mockResolvedValueOnce(response(realCatalog))
        const visit = mount(CasesGame); await settle(visit)
        const stage = () => find(visit, node => node.type === 'div'
            && String(node.props.className || '').startsWith('cases-stage '))
        const toggle = () => allNodes(visit).find(node => node.type === 'button'
            && String(node.props.className || '').includes('cases-browser-toggle'))
        const cards = () => allNodes(visit).filter(node => node.type === 'button'
            && String(node.props.className || '').includes('cases-case-card'))
        const chips = () => allNodes(visit).filter(node => node.type === 'button'
            && String(node.props.className || '').includes('cases-category-chip'))
        desktop(visit).props.onClick(); visit.render()
        for (let i = 0; i < 40 && !String(stage().props.className).includes('has-result'); i++) {
            vi.advanceTimersByTime(500); visit.render()
        }
        expect(stage().props.className, 'settled before reopening the browser').toContain('has-result')
        expect(toggle().props['aria-expanded'], 'browser collapsed by the open').toBe(false)
        for (const round of [1, 2]) {
            toggle().props.onClick(); visit.render()
            expect(toggle().props['aria-expanded'], `round ${round}: expanded`).toBe(true)
            expect(cards().length, `round ${round}: case cards rendered`).toBeGreaterThan(0)
            expect(chips().length, `round ${round}: category chips rendered`).toBeGreaterThan(0)
            for (const control of [...cards(), ...chips()]) {
                expect(control.type, `round ${round}: native button`).toBe('button')
                expect(control.props.disabled, `round ${round}: reachable after settle`).toBe(false)
            }
            toggle().props.onClick(); visit.render()
            expect(toggle().props['aria-expanded'], `round ${round}: collapsed again`).toBe(false)
            expect(cards().length, `round ${round}: cards removed while hidden`).toBe(0)
        }
        visit.cleanup()
    })
})

// QA040 (#29): an accepted round must not lose its return when the player leaves
// mid-reveal. `placeBet` debits at open, and settlement only ever ran from the
// reveal timers, so unmounting after the debit and before the reveal dropped the
// return on the floor. The picks are drawn at open time, so the unmount payout is
// the return already won, not an invented one.
describe('Cases unmount settlement (QA040)', () => {
    const playUntilDebited = async () => {
        fetch.mockResolvedValueOnce(response(fixture()))
        const visit = mount(CasesGame)
        await settle(visit)
        desktop(visit).props.onClick()
        await settle(visit)
        expect(h.env.credits.placeBet, 'a paid opening debited the stake').toHaveBeenCalledTimes(1)
        expect(h.env.credits.addWinnings, 'no return is paid before the reveal lands').not.toHaveBeenCalled()
        return visit
    }

    it('pays the frozen return and records it exactly once', async () => {
        const visit = await playUntilDebited()
        expect(vi.getTimerCount(), 'reveal timers are pending after a paid opening').toBeGreaterThan(0)

        visit.cleanup()

        expect(h.env.credits.addWinnings, 'the debit is matched by one credit').toHaveBeenCalledTimes(1)
        expect(h.env.collection.recordDrop, 'one drop recorded').toHaveBeenCalledTimes(1)
        expect(h.env.progress, 'one lifetime counter write').toHaveBeenCalledTimes(1)
        expect(h.env.session.record, 'one history write').toHaveBeenCalledTimes(1)
        // Teardown settles a round the player never saw finish.
        expect(h.env.machine.finish).toHaveBeenCalledTimes(1)
        expect(h.env.machine.finish.mock.calls[0][0]).toMatchObject({ skipped: true })
    })

    it('retains three selected drops and one batch without replay on same-document remount', async () => {
        const catalog = fixture({ openPriceGc: 2.4 })
        fetch.mockResolvedValue(response(catalog))
        const wear = [0.01, 0.5, 0.99].values()
        h.env.roll.mockImplementation(game => ({ roll: game === 'cases-wear' ? wear.next().value : 0.5 }))
        h.env.credits.placeBet.mockImplementation(stake => { h.env.credits.balance -= stake; return true })
        h.env.credits.addWinnings.mockImplementation(amount => { h.env.credits.balance += amount })
        h.env.collection.recordDrop.mockImplementation((item, provenance) => h.env.collection.drops.push({ ...item, ...provenance }))
        h.env.session.record.mockImplementation(entry => h.env.session.history.push(entry))

        const visit = mount(CasesGame); await settle(visit)
        find(visit, node => node.type === 'button' && text(node) === 'Multi ×3').props.onClick()
        visit.render()
        desktop(visit).props.onClick()
        vi.advanceTimersByTime(420)
        visit.render()
        const selected = nodes(visit).filter(node => node.props['data-case-target'] === 'true')
            .map(node => node.props['data-case-outcome-variant'])
        expect(selected).toEqual(['skin-one:FN:0.035:REG:STD', 'skin-one:FT:0.265:REG:STD', 'skin-one:BS:0.725:REG:STD'])
        expect(h.env.credits.placeBet.mock.calls).toEqual([[7.2, 'Cases']])
        expect(h.env.credits.addWinnings).not.toHaveBeenCalled()
        expect(h.env.session.history).toEqual([])
        const drawsAtAccept = h.env.roll.mock.calls.length

        visit.cleanup()
        const returned = mount(CasesGame); await settle(returned)
        vi.advanceTimersByTime(20000)
        await settle(returned)

        expect(returned.value.props.balance).toBeCloseTo(998.7, 10)
        expect(returned.value.props.aside.props.caseUxStats).toMatchObject({ opened: 3, spent: 7.2, profit: -1.3 })
        expect(nodes(returned).some(node => node.props['data-case-target'] === 'true')).toBe(false)
        expect(h.env.credits.placeBet).toHaveBeenCalledTimes(1)
        expect(h.env.credits.addWinnings.mock.calls).toEqual([[5.9, 'Cases return']])
        expect(h.env.collection.drops.map(({ variantKey, valueGc, caseId }) => [variantKey, valueGc, caseId])).toEqual([
            [selected[0], 2.2, 'case-one'], [selected[1], 2, 'case-one'], [selected[2], 1.7, 'case-one'],
        ])
        expect(h.env.progress.mock.calls.map(([item]) => item.variantKey)).toEqual(selected)
        expect(h.env.session.history).toEqual([expect.objectContaining({ label: 'Test case x3', betAmount: 7.2, profit: -1.3 })])
        expect(h.env.session.history[0].meta.picks.map(({ id, wear, valueGc }) => [id, wear, valueGc])).toEqual([
            ['skin-one', 'Factory New', 2.2], ['skin-one', 'Field-Tested', 2], ['skin-one', 'Battle-Scarred', 1.7],
        ])
        expect(h.env.roll).toHaveBeenCalledTimes(drawsAtAccept)
        expect(h.env.machine.finish).toHaveBeenCalledTimes(1)
    })

    it('does not double-pay when the reveal already landed', async () => {
        const visit = await playUntilDebited()
        vi.advanceTimersByTime(20000)
        await settle(visit)
        expect(h.env.credits.addWinnings, 'the reveal paid once').toHaveBeenCalledTimes(1)
        // A completed reveal is not a skip.
        expect(h.env.machine.finish.mock.calls[0][0]).toMatchObject({ skipped: false })

        visit.cleanup()

        expect(h.env.credits.addWinnings, 'teardown cannot claim a settled round').toHaveBeenCalledTimes(1)
        expect(h.env.session.record, 'history is not written twice').toHaveBeenCalledTimes(1)
    })
})
