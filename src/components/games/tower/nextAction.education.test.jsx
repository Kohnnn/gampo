import { Children, isValidElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import EducationPanel from '../../EducationPanel'
import DinoGame from '../dino/DinoGame'
import TowerGame from './TowerGame'

const fixture = vi.hoisted(() => ({ state: [], cursor: 0, draw: vi.fn(), credit: vi.fn() }))
vi.mock('react', async original => ({
    ...await original(),
    useState(initial) {
        const index = fixture.cursor++
        if (!(index in fixture.state)) fixture.state[index] = initial
        return [fixture.state[index], value => {
            fixture.state[index] = typeof value === 'function' ? value(fixture.state[index]) : value
        }]
    },
    useEffect() {},
    useRef: initial => ({ current: initial }),
    useCallback: callback => callback,
}))
vi.mock('../../../context/CreditContext', () => ({ useCredits: () => ({
    balance: 100, placeBet: () => true, addWinnings: fixture.credit, showToast() {},
}) }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play() {} }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play() {} }) }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm() {} }))
vi.mock('../../../utils/fairRng', () => ({ nextRoll: fixture.draw }))
vi.mock('../../../utils/scheduling', () => ({ useCancellableTimeouts: () => ({ schedule() {} }) }))
vi.mock('../resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => ({ ready: true }) }))
vi.mock('../primitives', async original => ({
    ...await original(),
    useGameSession: () => ({ history: [], stats: {} }),
    useRoundMachine: () => ({ start() {} }),
}))

function render(Game) {
    fixture.cursor = 0
    return Game()
}
function find(node, match) {
    if (!isValidElement(node)) return
    if (match(node)) return node
    for (const child of Children.toArray(node.props.children)) {
        const found = find(child, match)
        if (found) return found
    }
}
const coach = game => renderToStaticMarkup(find(game, node => node.type === EducationPanel))

beforeEach(() => {
    fixture.state = []
    fixture.draw.mockReset().mockImplementation(() => { throw new Error('Unexpected extra step') })
    fixture.credit.mockClear()
})

it.each([
    { Game: TowerGame, name: 'Tower', action: 'climb', roll: 0.699, channel: 'tower', chance: '70.00%', first: '13.70 · 1.37×', next: '18.80 · 1.88×', banked: '13.70', ev: '-0.54' },
    { Game: DinoGame, name: 'Dino', action: 'jump', roll: 0.719, channel: 'dino', chance: '72.00%', first: '13.80 · 1.38×', next: '18.90 · 1.89×', banked: '13.80', ev: '-0.19' },
])('$name renders the first quote and the alternative after one controlled safe step', async ({ Game, action, roll, channel, chance, first, next, banked, ev }) => {
    let tree = render(Game)
    tree.props.panel.props.onStakeChange(10)
    tree = render(Game)
    const opening = coach(tree)
    expect(opening).toContain(`RTP per ${action}`)
    expect(opening).toContain('not a whole round')
    expect(opening).toContain(`<span>Next action success</span><strong>${chance}</strong>`)
    expect(opening).toContain(`GC ${first}`)
    expect(opening).not.toContain('Cashout now')

    await tree.props.panel.props.onPlay({ betAmount: 10 })
    tree = render(Game)
    expect(coach(tree)).toContain(`GC ${first}`)
    fixture.draw.mockReturnValueOnce({ roll })
    const step = find(tree, node => typeof node.props.onClick === 'function' && String(node.props.children).toLowerCase().startsWith(action))
    expect(step.props.disabled).toBe(false)
    step.props.onClick()
    expect(fixture.draw).toHaveBeenCalledExactlyOnceWith(channel)
    expect(fixture.credit).not.toHaveBeenCalled()

    const conditional = coach(render(Game))
    expect(conditional).toContain(`<span>Next action success</span><strong>${chance}</strong>`)
    expect(conditional).toContain(`GC ${next}`)
    expect(conditional).toContain(`<span>Cashout now</span><strong>GC ${banked}</strong>`)
    expect(conditional).toContain(`<span>EV vs cashout</span><strong class="negative">GC ${ev}</strong>`)
})
