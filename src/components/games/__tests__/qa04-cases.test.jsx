import React from 'react'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CasesGame, { CaseMultiOpenGrid, CaseReelTile } from '../cases/CasesGame'
import { caseDropOdds, deriveOpenPriceGc } from '../cases/caseEconomy'
import * as opening from '../cases/caseOpening'
import { caseStatsFor, exportInventory, importInventory, resetCases } from '../../../hooks/useCaseCollection'
import { resetScope } from '../../../hooks/useGlobalPnl'
import { resetProgress } from '../../../hooks/useProgress'

// A Node adapter drives actual JSX handlers/effects with a fake clock, not Chrome.
// Layout/resize/DPR, rendered motion, focus, native click/touch and cross-tab
// delivery are not proven here; neither is deployed behavior (#40).
const h = vi.hoisted(() => ({}))

// Same Node-only hook seam as CasesGame.manifest.test.jsx. No DOM/package is
// required; real Cases state, effects, opening, settlement and storage run.
vi.mock('react', async original => {
    const react = await original()
    const next = () => h.cursor++
    const changed = (old, deps) => !old || !deps || !old.deps || deps.length !== old.deps.length
        || deps.some((dep, index) => !Object.is(dep, old.deps[index]))
    const memo = (compute, deps) => {
        const index = next()
        if (changed(h.hooks[index], deps)) h.hooks[index] = { deps, value: compute() }
        return h.hooks[index].value
    }
    const effect = (setup, deps) => {
        const index = next(), old = h.hooks[index]
        if (changed(old, deps)) h.effects.push(() => {
            old?.cleanup?.()
            h.hooks[index] = { deps, cleanup: setup() }
        })
    }
    return {
        ...react,
        useState(initial) {
            const index = next()
            if (!h.hooks[index]) {
                const slot = { value: typeof initial === 'function' ? initial() : initial }
                slot.set = update => {
                    const value = typeof update === 'function' ? update(slot.value) : update
                    if (!Object.is(value, slot.value)) { slot.value = value; h.dirty = true }
                }
                h.hooks[index] = slot
            }
            const { value, set } = h.hooks[index]
            return [value, set]
        },
        useRef(initial) {
            const index = next()
            return h.hooks[index] ||= { current: initial }
        },
        useMemo: memo,
        useCallback: (callback, deps) => memo(() => callback, deps),
        useEffect: effect,
        useLayoutEffect: effect,
    }
})
vi.mock('react-dom', async original => ({ ...await original(), createPortal: children => children }))
vi.mock('react-router-dom', () => ({ useSearchParams: () => [h.params, h.setParams] }))
vi.mock('../../../context/CreditContext', () => ({ useCredits: () => ({ ...h.credits, balance: h.balance / 100 }) }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play() {} }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play() {} }) }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm() {} }))
vi.mock('../../../hooks/useSettings', () => ({ useSettings: () => ({ haptics: false, sfx: false }) }))
vi.mock('../../../utils/haptics', () => ({ haptic() {}, cancelHaptics() {} }))
vi.mock('../resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => ({ ready: true }) }))
vi.mock('../../../utils/fairRng', async original => ({ ...await original(), nextRoll: game => h.roll(game) }))
vi.mock('../primitives', async original => {
    const primitives = await original()
    return {
        ...primitives,
        useRoundMachine: options => (h.machine = primitives.useRoundMachine(options)),
    }
})

const manifest = JSON.parse(readFileSync(new URL('../../../../public/data/cs-cases.json', import.meta.url), 'utf8'))
const caseById = new Map(manifest.map(entry => [entry.id, entry]))

// Frozen QA04 roster: [manifest id, displayed name, opening price in cents,
// pool size]. The highlights are distinct ids within the Souvenir family.
const families = {
    weapon: [
        ['crate-4668', 'X-Ray P250 Package', 370, 1],
        ['crate-4001', 'CS:GO Weapon Case', 283, 18],
        ['crate-4002', 'eSports 2013 Case', 283, 18],
        ['crate-4011', 'Operation Phoenix Weapon Case', 252, 18],
        ['crate-4009', 'Winter Offensive Weapon Case', 252, 18],
        ['crate-4061', 'Chroma Case', 230, 18],
        ['crate-4018', 'Operation Breakout Weapon Case', 230, 18],
        ['crate-4029', 'Operation Vanguard Weapon Case', 230, 18],
        ['crate-4004', 'CS:GO Weapon Case 2', 228, 18],
        ['crate-4010', 'CS:GO Weapon Case 3', 228, 18],
        ['crate-4019', 'eSports 2014 Summer Case', 218, 18],
        ['crate-4091', 'Falchion Case', 216, 18],
        ['crate-4187', 'Operation Wildfire Case', 216, 18],
        ['crate-4186', 'Revolver Case', 216, 18],
        ['crate-4089', 'Chroma 2 Case', 215, 18],
        ['crate-4017', 'Huntsman Weapon Case', 215, 18],
        ['crate-4003', 'Operation Bravo Case', 215, 18],
        ['crate-4005', 'eSports 2013 Winter Case', 214, 18],
        ['crate-4471', 'Clutch Case', 211, 18],
        ['crate-4288', 'Glove Case', 211, 18],
        ['crate-4717', 'Operation Broken Fang Case', 211, 18],
        ['crate-4352', 'Operation Hydra Case', 211, 18],
        ['crate-4846', 'Recoil Case', 211, 18],
        ['crate-4880', 'Revolution Case', 211, 18],
    ],
    souvenir: [
        ['crate-5126_highlight', 'Austin 2025 Train Souvenir Highlight Package', 181, 16],
        ['crate-5126', 'Austin 2025 Train Souvenir Package', 181, 16],
        ['crate-5221_highlight', 'Budapest 2025 Overpass Souvenir Highlight Package', 181, 16],
        ['crate-5221', 'Budapest 2025 Overpass Souvenir Package', 181, 16],
        ['crate-5225_highlight', 'Budapest 2025 Train Souvenir Highlight Package', 181, 16],
        ['crate-5225', 'Budapest 2025 Train Souvenir Package', 181, 16],
        ['crate-4839', 'Antwerp 2022 Ancient Souvenir Package', 164, 18],
        ['crate-4837', 'Antwerp 2022 Dust II Souvenir Package', 164, 18],
        ['crate-4835', 'Antwerp 2022 Inferno Souvenir Package', 164, 18],
        ['crate-4836', 'Antwerp 2022 Mirage Souvenir Package', 164, 18],
        ['crate-4840', 'Antwerp 2022 Nuke Souvenir Package', 164, 18],
        ['crate-4841', 'Antwerp 2022 Vertigo Souvenir Package', 164, 18],
        ['crate-5124_highlight', 'Austin 2025 Ancient Souvenir Highlight Package', 164, 18],
        ['crate-5124', 'Austin 2025 Ancient Souvenir Package', 164, 18],
    ],
    autographs: [
        ['crate-4816', 'Stockholm 2021 Champions Autograph Capsule', 212, 15],
        ['crate-4845', 'Antwerp 2022 Champions Autograph Capsule', 150, 18],
        ['crate-5134', 'Austin 2025 Champions Autograph Capsule', 150, 18],
        ['crate-5233', 'Budapest 2025 Champions Autograph Capsule', 150, 18],
        ['crate-4940', 'Copenhagen 2024 Champions Autograph Capsule', 150, 18],
        ['crate-4903', 'Paris 2023 Champions Autograph Capsule', 150, 18],
        ['crate-4870', 'Rio 2022 Champions Autograph Capsule', 150, 18],
        ['crate-4981', 'Shanghai 2024 Champions Autograph Capsule', 150, 18],
        ['crate-4843', 'Antwerp 2022 Challengers Autograph Capsule', 109, 18],
    ],
    stickers: [
        ['crate-4847', '10 Year Birthday Sticker Capsule', 109, 18],
        ['crate-4744', '2020 RMR Challengers', 109, 18],
        ['crate-4745', '2020 RMR Contenders', 109, 18],
        ['crate-4743', '2020 RMR Legends', 109, 18],
        ['crate-4782', '2021 Community Sticker Capsule', 109, 18],
        ['crate-4905', 'Ambush Sticker Capsule', 109, 18],
        ['crate-4833', 'Antwerp 2022 Challengers Sticker Capsule', 109, 18],
    ],
    music: [
        ['crate-7019', 'Deluge Music Kit Box', 109, 10],
        ['crate-4848', 'Initiators Music Kit Box', 109, 6],
        ['crate-4946', 'Masterminds 2 Music Kit Box', 109, 8],
        ['crate-4696', 'Masterminds Music Kit Box', 109, 7],
        ['crate-4914', 'NIGHTMODE Music Kit Box', 109, 6],
        ['crate-7021', 'StatTrak™ Deluge Music Kit Box', 109, 10],
    ],
}
const variants = Object.entries(families).flatMap(([family, entries]) => entries.map(([id, name, unitCents, itemCount]) => ({ family, id, name, unitCents, itemCount })))
const familyLabels = { weapon: 'Weapon Cases', souvenir: 'Souvenirs', autographs: 'Autographs', stickers: 'Sticker Capsules', music: 'Music Kits' }
const quantities = [[1, 'Single'], [3, 'Multi ×3'], [5, 'Multi ×5'], [10, 'Bulk ×10']]
// Inapplicable: no other row counts, no manual Turbo (it is an Auto cadence),
// no idle/settled Skip, no combined StatTrak+Souvenir. Every family takes all
// four row counts and the same modifiers in this simulator; real CS rules do
// not make sticker/music wear or StatTrak N/A here. X-Ray cannot pick a
// second skin; the range endpoints intentionally select the same item there.
const modes = ['normal', 'Quick', 'Skip', 'Turbo']
const ROLL_LAST = 0.999999
const no = 0.9
// Worked outcomes for the die inputs at each row. The last two rows in this
// cycle are visible starting at ×5; ×10 repeats all five, with new nonces.
const dice = [
    { pick: 0, wearRoll: 0.01, stRoll: 0.03, svRoll: 0.04, wear: 'Factory New', short: 'FN', float: 0.035, statTrak: true, souvenir: false, factor: 1.76 },
    { pick: ROLL_LAST, wearRoll: 0.2, stRoll: no, svRoll: 0.04, wear: 'Minimal Wear', short: 'MW', float: 0.110, statTrak: false, souvenir: true, factor: 1.352 },
    { pick: 0, wearRoll: 0.5, stRoll: no, svRoll: no, wear: 'Field-Tested', short: 'FT', float: 0.265, statTrak: false, souvenir: false, factor: 1 },
    { pick: ROLL_LAST, wearRoll: 0.8, stRoll: no, svRoll: no, wear: 'Well-Worn', short: 'WW', float: 0.415, statTrak: false, souvenir: false, factor: 0.92 },
    { pick: 0, wearRoll: 0.95, stRoll: no, svRoll: no, wear: 'Battle-Scarred', short: 'BS', float: 0.725, statTrak: false, souvenir: false, factor: 0.85 },
]

function scriptRolls(pattern) {
    let row = 0, pickPending = true
    h.pickStamps = []
    h.roll = game => {
        const die = pattern[row % pattern.length]
        const stamp = { nonce: ++h.nonce, clientSeed: 'qa04-client', serverSeedHash: 'qa04-masked-server' }
        if (game === 'cases' && pickPending) {
            pickPending = false
            h.pickStamps.push(stamp)
            return { ...stamp, roll: die.pick }
        }
        if (game === 'cases-jit') { row++; pickPending = true }
        const rolls = {
            'cases': 0.5, 'cases-wear': die.wearRoll, 'cases-float': 0.5, 'cases-st': die.stRoll,
            'cases-sv': die.svRoll, 'cases-jit': 0.5, 'cases-nearmiss': 0.99,
        }
        if (!Object.hasOwn(rolls, game)) throw new Error(`Unexpected Cases RNG role: ${game}`)
        return { ...stamp, roll: rolls[game] }
    }
}

const HISTORY = 'gampo_history_cases'
const stored = key => JSON.parse(localStorage.getItem(key))
const receipts = () => stored(HISTORY) || []
const clockStart = Date.UTC(2025, 0, 1)
let roundId = 0
beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(clockStart)
    const data = new Map()
    vi.stubGlobal('localStorage', {
        getItem: key => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: key => data.delete(key),
    })
    vi.stubGlobal('window', {
        setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {},
        matchMedia: () => ({ matches: h.reducedMotion }),
    })
    vi.stubGlobal('document', { body: {}, documentElement: { classList: { contains: () => false } } })
    resetCases()
    resetProgress()
    resetScope('alltime')
    resetScope('session')
    Object.assign(h, { hooks: [], nonce: 0, balance: 1000000, reducedMotion: false })
    const fetch = vi.fn(async url => {
        if (url === '/data/cs-cases.json') return { ok: true, json: async () => h.manifest }
        if (url === '/data/cs-collection.json') return { ok: true, json: async () => ({ skins: {}, totalSkins: 0 }) }
        throw new Error(`Unexpected offline request: ${url}`)
    })
    vi.stubGlobal('fetch', fetch)
    h.setParams = update => { h.params = update(h.params) }
    h.credits = {
        placeBet: vi.fn(amount => {
            const cents = Math.round(amount * 100)
            if (cents > h.balance) return false
            h.balance -= cents
            return true
        }),
        addWinnings: vi.fn(amount => { h.balance += Math.round(amount * 100) }),
        showToast: vi.fn(),
    }
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++roundId).padStart(12, '0')}`)
    let dropId = 0
    vi.spyOn(Math, 'random').mockImplementation(() => ++dropId / 65536)
    h.opening = vi.spyOn(opening, 'createCaseOpeningRound')
    scriptRolls(dice)
})

afterEach(() => {
    try {
        h.hooks.forEach(slot => slot?.cleanup?.())
    } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    }
})

let tree, panel, stage
function render() {
    for (let pass = 0; pass < 16; pass++) {
        Object.assign(h, { cursor: 0, effects: [], dirty: false })
        tree = CasesGame()
        h.effects.forEach(run => run())
        if (!h.dirty) {
            panel = null
            stage = null
            return
        }
    }
    throw new Error('Cases component did not stabilize')
}
async function mount(id, roster = manifest) {
    h.params = new URLSearchParams({ caseId: id })
    h.manifest = roster
    render()
    await vi.advanceTimersByTimeAsync(0) // manifest fetch + JSON publication
    render()
    expect(openButton().props.disabled).toBe(false)
}
function* nodes(element) {
    if (Array.isArray(element)) {
        for (const child of element) yield* nodes(child)
    } else if (React.isValidElement(element)) {
        yield element
        yield* nodes(element.props.children)
    }
}
function first(root, predicate, label) {
    for (const node of nodes(root)) if (predicate(node)) return node
    throw new Error(`Missing Cases element: ${label}`)
}
const text = node => Array.isArray(node)
    ? node.map(text).join('')
    : React.isValidElement(node)
        ? (typeof node.type === 'function' && node.type.name === 'WearSpectrum'
            ? text(node.type(node.props))
            : text(node.props.children))
        : typeof node === 'string' || typeof node === 'number'
            ? String(node)
            : ''
const hasClass = cls => node => node.props.className?.split(' ').includes(cls) || false
const commands = () => panel ||= tree.props.aside.type(tree.props.aside.props)
const playfield = () => stage ||= first(tree, hasClass('cases-stage'), 'stage')
const control = action => first(commands(), node => node.props['data-case-action'] === action, action)
const button = (root, label) => first(root, node => node.type === 'button' && text(node) === label, label)
const skipButton = () => button(commands(), 'Skip')
const openButton = () => first(commands(), node => node.props['data-game-action']?.startsWith('case-open'), 'Open')
const mobileButton = action => first(tree, node => node.props['data-cases-mobile-action']?.startsWith(action), action)
const getLabel = label => first(commands(), node => node.type === 'label' && text(node).startsWith(label), label)
function field(label, value) {
    const input = first(getLabel(label), node => node.type === 'input' || node.type === 'select', label)
    input.props.onChange({ target: { value, checked: value } })
    render()
}
function click(element) {
    expect(element.props.disabled ?? false, text(element)).toBe(false)
    element.props.onClick()
    render()
}
function advance(ms) {
    vi.advanceTimersByTime(ms)
    render()
}
function metric(root, label) {
    const children = first(root, node => node.type === 'span' && Array.isArray(node.props.children)
        && node.props.children.some(child => child?.type === 'small' && text(child) === label), label)
    return text(first(children, node => node.type === 'strong', label))
}
const gc = cents => `GC ${(cents / 100).toFixed(2)}`
const phase = expected => expect(hasClass(`case-phase-${expected}`)(playfield()), 'Cases phase').toBe(true)
const resultCards = () => Array.from(nodes(playfield())).filter(hasClass('cases-result-card'))
const latestResult = () => h.machine.events.at(-1)
function configureAuto({ speed, count, profit, loss, rare } = {}) {
    click(control('auto-settings'))
    if (speed) field('Speed', speed)
    if (count) click(button(commands(), count))
    if (profit) field('Stop profit', profit)
    if (loss) field('Stop loss', loss)
    if (rare !== undefined) field('Stop on rare', rare)
    click(control('auto-settings'))
}

function expectedDrop(raw, die, unitCents) {
    const item = raw.items[die.pick === ROLL_LAST ? raw.items.length - 1 : 0]
    const valueCents = Math.round(Math.round(item.valueGc * 100) * die.factor)
    const { wear, short: wearShort, float, statTrak, souvenir } = die
    return {
        skinId: item.id, name: item.name, rarity: item.rarity, wear, wearShort, float, statTrak, souvenir,
        variantKey: `${item.id}:${wearShort}:${float.toFixed(3)}:${statTrak ? 'ST' : 'REG'}:${souvenir ? 'SV' : 'STD'}`,
        valueGc: valueCents / 100, openPriceGc: unitCents / 100, profitGc: (valueCents - unitCents) / 100,
    }
}
function checkReelTargets(rows, expected) {
    const root = playfield()
    const grid = rows === 10 ? first(root, node => node.type === CaseMultiOpenGrid, 'bulk grid') : null
    const reels = grid ? grid.type(grid.props) : root
    const layout = first(reels, node => Boolean(node.props['data-case-layout']), 'reel layout')
    expect(layout.props['data-case-layout']).toBe(rows === 10 ? 'multi-grid' : 'stacked-rows')
    const targets = Array.from(nodes(layout)).filter(node => node.type === CaseReelTile && node.props.isPrize)
    expect(targets.map(node => {
        const target = node.type(node.props)
        expect(target.props['data-case-target']).toBe('true')
        return target.props['data-case-outcome-variant']
    })).toEqual(expected.map(drop => drop.variantKey))
}

function verifyOpen(raw, unitCents, rows, mode, expected) {
    const count = h.credits.placeBet.mock.calls.length
    const oldBalance = h.balance
    const totalCents = expected.reduce((sum, drop) => sum + Math.round(drop.valueGc * 100), 0)
    const stakeCents = unitCents * rows
    const profitCents = totalCents - stakeCents
    const skipped = mode === 'Skip'
    const quick = mode === 'Quick'
    const totalTime = quick ? 1920 : 5800 // lid + reel + settle pad
    scriptRolls(dice)
    expect(skipButton().props.disabled).toBe(true)
    if (mode === 'Turbo') {
        click(control('auto-start'))
        advance(359)
        expect(h.credits.placeBet).toHaveBeenCalledTimes(count)
        advance(1)
    } else {
        click(quick ? mobileButton('case-open') : openButton())
    }
    phase('arming')
    expect(h.credits.placeBet).toHaveBeenCalledTimes(count + 1)
    expect(h.credits.placeBet).toHaveBeenLastCalledWith(stakeCents / 100, 'Cases')
    expect(openButton().props.disabled).toBe(true)
    expect(h.credits.addWinnings).toHaveBeenCalledTimes(count)
    expect(h.machine.events[0]).toMatchObject({ type: 'round:start', payload: { stake: stakeCents / 100, rows, caseId: raw.id } })
    advance(90)
    phase('lid')
    advance(330)
    phase('spin')
    if (skipped) {
        click(rows === 10 ? mobileButton('case-skip') : skipButton())
    } else {
        advance(totalTime - 421)
        phase('reveal')
        expect(h.credits.addWinnings).toHaveBeenCalledTimes(count)
        expect(resultCards()).toHaveLength(0)
        advance(1)
    }
    phase('settled')
    expect(skipButton().props.disabled).toBe(true)
    expect(h.credits.addWinnings).toHaveBeenCalledTimes(count + 1)
    expect(h.credits.addWinnings).toHaveBeenLastCalledWith(totalCents / 100, 'Cases return')
    expect(h.balance).toBe(oldBalance + profitCents)
    expect(latestResult()).toMatchObject({
        type: 'round:result', payload: { profit: profitCents / 100, picks: expected.map(drop => drop.skinId), skipped },
    })
    expect(receipts()).toHaveLength(count + 1)
    expect(receipts()[0]).toMatchObject({
        label: `${raw.name} x${rows}`, betAmount: stakeCents / 100, profit: profitCents / 100,
        meta: { picks: expected.map(drop => ({ id: drop.skinId, rarity: drop.rarity, valueGc: drop.valueGc, openPriceGc: drop.openPriceGc, wear: drop.wear, statTrak: drop.statTrak })) },
    })
    expect(stored('gampo_cases_drops_v2').slice(0, rows).reverse()).toMatchObject(expected.map(({ variantKey: _, ...drop }) => ({
        ...drop, caseId: raw.id, caseName: raw.name,
        key: `${drop.skinId}::${drop.wear}::${drop.statTrak ? 'st' : 'reg'}::${drop.souvenir ? 'sv' : 'std'}`,
    })))
    const round = h.opening.mock.results.at(-1).value
    expect(round.outcomes).toMatchObject(expected.map((drop, i) => ({ ...drop, ...h.pickStamps[i] })))
    expect(h.pickStamps).toHaveLength(rows)
    expect(new Set(h.pickStamps.map(stamp => stamp.nonce)).size).toBe(rows)
    checkReelTargets(rows, expected)
    const cards = resultCards()
    expect(cards.map(card => card.props['data-case-outcome-id'])).toEqual(expected.map(drop => drop.skinId))
    expect(cards.map(card => card.props['data-case-outcome-variant'])).toEqual(expected.map(drop => drop.variantKey))
    cards.forEach((card, i) => {
        const drop = expected[i]
        expect(text(card)).toContain(`${drop.wearShort} · ${drop.float.toFixed(3)}`)
        expect(text(card)).toContain(drop.rarity)
        expect(text(card)).toContain(`nonce #${h.pickStamps[i].nonce}`)
        expect(hasClass('stattrak')(card)).toBe(drop.statTrak)
        expect(hasClass('souvenir')(card)).toBe(drop.souvenir)
    })
    const summary = first(playfield(), hasClass('cases-round-summary'), 'round summary')
    expect(metric(summary, 'Rows')).toBe(`${rows}/${rows}`)
    expect(metric(summary, 'Total stake')).toBe(gc(stakeCents))
    expect(metric(summary, 'Total return')).toBe(gc(totalCents))
    if (mode === 'Turbo') {
        expect(metric(commands(), 'Auto left')).toBe('9')
        click(control('auto-stop'))
        expect(metric(commands(), 'Auto left')).toBe('Off')
    }
    if (skipped || mode === 'Turbo') {
        advance(6000)
        expect(h.credits.placeBet).toHaveBeenCalledTimes(count + 1)
        expect(h.credits.addWinnings).toHaveBeenCalledTimes(count + 1)
        expect(receipts()).toHaveLength(count + 1)
    }
    return totalCents
}

describe('QA04 Cases variants', () => {
    it('reconciles the exact 60 unique cases, five browsing families, and 987 pool entries', () => {
        expect(variants).toHaveLength(60)
        expect(manifest).toHaveLength(60)
        expect([...caseById.keys()].sort()).toEqual(variants.map(variant => variant.id).sort())
        const categories = {
            Case: 'weapon', Souvenir: 'souvenir', 'Souvenir Highlight': 'souvenir',
            'Autograph Capsule': 'autographs', 'Sticker Capsule': 'stickers', 'Music Kit Box': 'music',
        }
        const actual = Object.groupBy(manifest, entry => categories[entry.type])
        expect(Object.fromEntries(Object.entries(actual).map(([name, entries]) => [name, entries.length]))).toEqual({ weapon: 24, souvenir: 14, autographs: 9, stickers: 7, music: 6 })
        expect(manifest.filter(entry => entry.type === 'Souvenir Highlight')).toHaveLength(4)
        expect(manifest.flatMap(entry => entry.items)).toHaveLength(987)
    })

    it.each(variants)('$id $name', async ({ id, name, family, unitCents, itemCount }) => {
        const raw = caseById.get(id)
        const { openPriceGc, priceSource, ...unpriced } = raw
        expect(raw.name).toBe(name)
        expect(raw.items).toHaveLength(itemCount)
        expect([openPriceGc, priceSource]).toEqual([unitCents / 100, 'fallback-ev'])
        expect(deriveOpenPriceGc(unpriced)).toEqual({ value: unitCents / 100, source: 'fallback-ev' })
        await mount(id)
        const selection = first(playfield(), node => node.props['aria-label'] === 'Selected case', 'selected case')
        expect(text(selection)).toContain(name)
        expect(text(selection)).toContain(familyLabels[family])
        expect(text(selection)).toContain(`${itemCount} possible drops · EV-based price`)
        const quantitySwitch = first(commands(), node => node.props['aria-label'] === 'Open mode (rows per open)', 'quantity controls')
        expect(Array.from(nodes(quantitySwitch)).filter(node => node.type === 'button').map(text)).toEqual(quantities.map(([, label]) => label))
        configureAuto({ speed: 'turbo', rare: false })
        let wagered = 0, returned = 0
        for (const [rows, label] of quantities) {
            click(button(commands(), label))
            const expected = Array.from({ length: rows }, (_, i) => expectedDrop(raw, dice[i % dice.length], unitCents))
            for (const mode of modes) {
                const quickToggle = control('quick-toggle')
                if (quickToggle.props['aria-pressed'] !== (mode === 'Quick')) click(quickToggle)
                returned += verifyOpen(raw, unitCents, rows, mode, expected)
                wagered += rows * unitCents
            }
        }
        const perCase = caseStatsFor(id)
        expect(perCase).toMatchObject({
            caseId: id, caseName: name, opens: 76, totalWageredGc: wagered / 100,
            totalReturnGc: returned / 100, netGc: (returned - wagered) / 100,
        })
        expect(receipts()).toHaveLength(16)
        expect(stored('gampo_cases_drops_v2')).toHaveLength(76)
        expect(stored('gampo_progress_stats').casesTotalDrops).toBe(76)
        const lifetime = first(playfield(), node => node.props['aria-label'] === `Your ${name} stats`, 'lifetime case stats')
        expect(metric(lifetime, 'Opens')).toBe('76')
        expect(metric(commands(), 'Opened')).toBe('76')
        click(button(commands(), 'History'))
        const history = first(playfield(), hasClass('cases-history'), 'drop history')
        expect(text(first(history, hasClass('cases-history-head'), 'history header'))).toContain('last 76 drops')
        const source = first(history, hasClass('cases-history-case'), 'drop case source')
        expect(text(source)).toBe(name)
    })
})

const regular = dice[2]
const fixtureItem = (id, valueGc, rarity = 'Mil-Spec Grade') => ({ id, name: `Item ${id}`, rarity, valueGc })
const fixture = (id, items, openPriceGc = 2) => ({ id, name: `QA ${id}`, type: 'Case', openPriceGc, items })
const single = (id, valueGc, rarity) => fixture(id, [fixtureItem(`${id}-skin`, valueGc, rarity)])

async function mountAuto(raw, pattern = [regular]) {
    scriptRolls(pattern)
    await mount(raw.id, [raw])
}
function assertStopped(rounds) {
    expect(metric(commands(), 'Auto left')).toBe('Off')
    advance(7000)
    expect(h.credits.placeBet).toHaveBeenCalledTimes(rounds)
    expect(h.credits.addWinnings).toHaveBeenCalledTimes(rounds)
    expect(receipts()).toHaveLength(rounds)
}

describe('QA04 Cases shared rules', () => {
    it('reaches the 10-round Auto cap on Normal with one debit and return per batch', async () => {
        await mountAuto(single('cap', 1))
        click(control('auto-start'))
        expect(metric(commands(), 'Auto left')).toBe('10')
        for (let left = 9; left >= 0; left--) {
            const before = 9 - left
            advance(759)
            expect(h.credits.placeBet).toHaveBeenCalledTimes(before)
            advance(1)
            expect(h.credits.placeBet).toHaveBeenCalledTimes(before + 1)
            advance(5800)
            expect(metric(commands(), 'Auto left')).toBe(left ? String(left) : 'Off')
        }
        expect(metric(commands(), 'Auto P/L')).toBe('GC -10.00')
        assertStopped(10)
    })

    it.each([
        { limit: 'profit', payout: 3, pl: '+GC 2.00' },
        { limit: 'loss', payout: 1, pl: 'GC -2.00' },
    ])('stops at the cumulative $limit limit, not until the second round', async ({ limit, payout, pl }) => {
        await mountAuto(single(limit, payout))
        configureAuto({ [limit]: '2' })
        click(control('auto-start'))
        advance(760)
        advance(5800)
        expect(metric(commands(), 'Auto left')).toBe('9')
        advance(760)
        advance(5800)
        expect(metric(commands(), 'Auto P/L')).toBe(pl)
        assertStopped(2)
    })

    it.each([
        { reason: 'rare', rarity: 'Covert', die: { ...regular, pick: ROLL_LAST } },
        { reason: 'StatTrak', rarity: 'High Grade', die: { ...regular, pick: ROLL_LAST, stRoll: 0.03 } },
    ])('stops on $reason in the third row rather than inspecting only the first drop', async ({ reason, rarity, die }) => {
        const raw = fixture('stop-rare', [fixtureItem('common', 1), fixtureItem('last', 10, rarity)])
        await mountAuto(raw, [regular, regular, die])
        click(button(commands(), 'Multi ×3'))
        click(control('auto-start'))
        advance(760)
        advance(5800)
        expect(receipts()[0].meta.picks.map(pick => [pick.id, pick.rarity, pick.statTrak])).toEqual([
            ['common', 'Mil-Spec Grade', false], ['common', 'Mil-Spec Grade', false], ['last', rarity, reason === 'StatTrak'],
        ])
        assertStopped(1)
    })

    it('stops before an unaffordable next iteration without an attempted second debit', async () => {
        h.balance = 200
        await mountAuto(single('credits', 1))
        click(control('auto-start'))
        advance(760)
        advance(5800)
        expect(h.balance).toBe(100)
        expect(h.credits.showToast).toHaveBeenCalledWith('error', 'Auto stopped', 'Need GC 2.00')
        expect(openButton().props.disabled).toBe(true)
        assertStopped(1)
    })

    it('supports Slow + infinite Auto; a common Souvenir does not stop it and manual Stop still settles the paid round', async () => {
        await mountAuto(single('slow', 1), [{ ...regular, svRoll: 0.04 }])
        configureAuto({ speed: 'slow', count: '∞' })
        click(control('auto-start'))
        advance(1199)
        expect(h.credits.placeBet).not.toHaveBeenCalled()
        advance(1)
        advance(5800)
        expect(metric(commands(), 'Auto left')).toBe('∞')
        expect(stored('gampo_cases_drops_v2')[0]).toMatchObject({ souvenir: true, statTrak: false, rarity: 'Mil-Spec Grade' })
        advance(1200)
        phase('arming')
        expect(h.credits.placeBet).toHaveBeenCalledTimes(2)
        click(control('auto-stop'))
        advance(5800)
        expect(latestResult().payload.skipped).toBe(false)
        assertStopped(2)
    })

    it('combines Quick + Turbo; skipping a paid Auto opening resolves that iteration only', async () => {
        await mountAuto(single('quick-auto', 1))
        configureAuto({ speed: 'turbo', count: '25' })
        click(control('quick-toggle'))
        click(control('auto-start'))
        expect(metric(commands(), 'Auto left')).toBe('25')
        advance(359)
        expect(h.credits.placeBet).not.toHaveBeenCalled()
        advance(1)
        advance(420)
        click(mobileButton('case-skip'))
        expect(latestResult().payload.skipped).toBe(true)
        expect(metric(commands(), 'Auto left')).toBe('24')
        advance(360)
        advance(1919)
        expect(h.credits.addWinnings).toHaveBeenCalledTimes(1)
        advance(1)
        expect(latestResult().payload.skipped).toBe(false)
        expect(metric(commands(), 'Auto left')).toBe('23')
        click(control('auto-stop'))
        assertStopped(2)
    })

    it('arms the selected 50-round Auto preset only at the 500ms hold threshold and can cancel before debiting', async () => {
        await mountAuto(single('hold', 1))
        configureAuto({ count: '50' })
        openButton().props.onMouseDown()
        advance(499)
        expect(metric(commands(), 'Auto left')).toBe('Off')
        expect(h.credits.placeBet).not.toHaveBeenCalled()
        advance(1)
        expect(metric(commands(), 'Auto left')).toBe('50')
        click(control('auto-stop'))
        assertStopped(0)
    })

    it('uses the reduced-motion timer path while keeping Bulk debit and payout invariant', async () => {
        h.reducedMotion = true
        await mountAuto(single('reduced', 3))
        click(button(commands(), 'Bulk ×10'))
        click(openButton())
        advance(363)
        expect(h.credits.addWinnings).not.toHaveBeenCalled()
        advance(1)
        expect(h.credits.placeBet).toHaveBeenCalledExactlyOnceWith(20, 'Cases')
        expect(h.credits.addWinnings).toHaveBeenCalledExactlyOnceWith(30, 'Cases return')
        expect(resultCards()).toHaveLength(10)
        expect(latestResult().payload).toMatchObject({ skipped: false, profit: 10 })
    })

    it('derives and shows the offline fallback stake when the manifest has no usable price', async () => {
        const raw = fixture('ev', [fixtureItem('common', 2), fixtureItem('uncommon', 20, 'Restricted')], 0)
        // 78.92 parts at GC 2 and 15.98 at GC 20: GC 5.031... base EV,
        // divided by 0.92 house-edge pricing gives GC 5.468..., or GC 5.47.
        expect(deriveOpenPriceGc(raw)).toEqual({ value: 5.47, source: 'fallback-ev' })
        expect(deriveOpenPriceGc(single('minimum', 0.5), { 'QA minimum': { median_price: 0.5 } })).toEqual({ value: 1, source: 'csmarket' })
        expect(deriveOpenPriceGc({ items: [{ id: 'bad-price', valueGc: -1, multiplier: 0 }] })).toEqual({ value: 1.09, source: 'fallback-ev' })
        const odds = caseDropOdds(raw)
        expect(odds.map(row => row.label)).toEqual(['Mil-Spec Grade', 'Restricted'])
        expect(odds[0].pct).toBeCloseTo(83.16, 2)
        await mountAuto(raw)
        click(button(commands(), 'Multi ×5'))
        expect(text(openButton())).toContain('GC 27.35')
        click(openButton())
        click(skipButton())
        expect(receipts()[0]).toMatchObject({ betAmount: 27.35, profit: -17.35 })
        expect(h.credits.addWinnings).toHaveBeenCalledExactlyOnceWith(10, 'Cases return')
    })

    it('keeps same-skin provenance separate when the URL changes from Highlight to regular during an accepted open', async () => {
        const highlight = caseById.get('crate-5126_highlight'), regularCase = caseById.get('crate-5126')
        scriptRolls([regular])
        await mount(highlight.id, [highlight, regularCase])
        click(openButton())
        h.params = new URLSearchParams({ caseId: regularCase.id })
        render()
        const selection = () => text(first(playfield(), node => node.props['aria-label'] === 'Selected case', 'selected case'))
        expect(selection()).toContain('Austin 2025 Train Souvenir Highlight Package')
        click(skipButton())
        expect(selection()).toContain('Austin 2025 Train Souvenir Package')
        expect(selection()).not.toContain('Highlight')
        click(openButton())
        click(skipButton())
        expect(stored('gampo_cases_drops_v2')).toMatchObject([
            { skinId: 'skin-bf9a7895026e', caseId: 'crate-5126', caseName: 'Austin 2025 Train Souvenir Package', valueGc: 0.6, openPriceGc: 1.81 },
            { skinId: 'skin-bf9a7895026e', caseId: 'crate-5126_highlight', caseName: 'Austin 2025 Train Souvenir Highlight Package', valueGc: 0.6, openPriceGc: 1.81 },
        ])
        expect(caseStatsFor('crate-5126')).toMatchObject({ opens: 1, netGc: -1.21 })
        expect(caseStatsFor('crate-5126_highlight')).toMatchObject({ opens: 1, netGc: -1.21 })
        expect(JSON.parse(exportInventory()).pokedex['skin-bf9a7895026e::Field-Tested::reg::std']).toMatchObject({ count: 2, totalValueGc: 1.2 })
    })

    it('reconciles 409 lifetime items, 400 retained drops and 200 retained rounds after a single Bulk crossing', async () => {
        const raw = fixture('retention', [fixtureItem('ordinary', 1), fixtureItem('lucky', 50, 'Covert')])
        const common = { skinId: 'ordinary', name: 'Item ordinary', wear: 'Field-Tested', wearShort: 'FT', float: 0.265, rarity: 'Mil-Spec Grade', valueGc: 1, openPriceGc: 2, caseId: raw.id, caseName: raw.name }
        const lucky = { ...common, skinId: 'lucky', name: 'Item lucky', rarity: 'Covert', valueGc: 50 }
        const luckyKey = 'lucky::Field-Tested::reg::std', commonKey = 'ordinary::Field-Tested::reg::std'
        const previous = Array.from({ length: 399 }, (_, i) => {
            const drop = i === 398 ? lucky : common
            return { ...drop, key: i === 398 ? luckyKey : commonKey, dropId: `old-${399 - i}`, ts: clockStart - i - 1 }
        })
        importInventory({
            drops: previous,
            pokedex: {
                [commonKey]: { ...common, count: 398, totalValueGc: 398 },
                [luckyKey]: { ...lucky, count: 1, totalValueGc: 50 },
            },
            caseStats: { [raw.id]: { caseId: raw.id, caseName: raw.name, opens: 399, totalWageredGc: 798, totalReturnGc: 448, netGc: -350, luckiest: lucky } },
        })
        // 104 historical singles (oldest was lucky), 95 ×3 and one ×10.
        const oldRows = [...Array(104).fill(1), ...Array(95).fill(3), 10]
        localStorage.setItem(HISTORY, JSON.stringify(oldRows.map((rows, index) => ({
            id: `old-round-${index}`, label: `${raw.name} x${rows}`, betAmount: rows * 2, profit: index === 0 ? 48 : -rows,
        })).reverse()))
        await mountAuto(raw)
        click(button(commands(), 'Bulk ×10'))
        click(openButton())
        click(skipButton())
        const inventory = JSON.parse(exportInventory())
        expect(inventory.drops).toHaveLength(400)
        expect(inventory.drops.at(-1).dropId).toBe('old-10')
        expect(inventory.drops.some(drop => drop.skinId === 'lucky')).toBe(false)
        expect(inventory.pokedex[luckyKey]).toMatchObject({ count: 1, valueGc: 50 })
        expect(inventory.pokedex[commonKey]).toMatchObject({ count: 408, totalValueGc: 408 })
        expect(caseStatsFor(raw.id)).toMatchObject({ opens: 409, totalWageredGc: 818, totalReturnGc: 458, netGc: -360, luckiest: { skinId: 'lucky', valueGc: 50 } })
        expect(receipts()).toHaveLength(200)
        expect(receipts()[0]).toMatchObject({ label: `${raw.name} x10`, betAmount: 20, profit: -10 })
        expect(receipts().at(-1).id).toBe('old-round-1')
        const lifetime = first(playfield(), node => node.props['aria-label'] === `Your ${raw.name} stats`, 'lifetime case stats')
        expect(metric(lifetime, 'Opens')).toBe('409')
        expect(metric(lifetime, 'Luckiest')).toBe('GC 50.00')
        expect(metric(lifetime, 'Wagered')).toBe('GC 818.00')
        expect(metric(lifetime, 'Net P/L')).toBe('GC -360.00')
        expect(metric(commands(), 'Opened')).toBe('400')
        expect(metric(commands(), 'Spent')).toBe('GC 816.00')
        expect(metric(commands(), 'Profit/Loss')).toBe('GC -408.00')
        click(button(commands(), 'History'))
        expect(text(first(playfield(), hasClass('cases-history-head'), 'retained drop history'))).toContain('last 400 drops')
    })
})
