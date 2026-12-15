import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import InsightsPage from './InsightsPage.jsx'
import ObservatoryPanel from '../components/observatory/ObservatoryPanel.jsx'

const mockUseGlobalPnl = vi.fn()

vi.mock('../hooks/useGlobalPnl', () => ({
    useGlobalPnl: () => mockUseGlobalPnl(),
}))

describe('InsightsPage & ObservatoryPanel vertical slice', () => {
    beforeEach(() => {
        mockUseGlobalPnl.mockReturnValue({
            history: {
                alltime: [
                    { ts: 1700000000000, gameId: 'blackjack', betAmount: 10, profit: 15, label: 'Natural' },
                ],
                session: [
                    { ts: 1700000000000, gameId: 'blackjack', betAmount: 10, profit: 15, label: 'Natural' },
                ],
            },
            summary: { session: {}, game: {}, alltime: {} },
            currentGameId: 'blackjack',
            reset: vi.fn(),
        })
    })

    it('preserves existing session insights on InsightsPage', () => {
        const html = renderToStaticMarkup(
            <MemoryRouter>
                <InsightsPage />
            </MemoryRouter>
        )
        expect(html).toContain('Your variance, in numbers')
        expect(html).toContain('Realized vs expected return')
    })

    it('renders ObservatoryPanel cleanly in local legacy-partial mode', () => {
        const html = renderToStaticMarkup(
            <MemoryRouter>
                <ObservatoryPanel initialMode="local" />
            </MemoryRouter>
        )
        expect(html).toContain('Observatory Beta')
        expect(html).toContain('Local Blackjack Observations (1)')
        expect(html).toContain('Cross-Game Authority Capabilities')
        expect(html).toContain('partial')
        expect(html).not.toContain('#50/#51/#62')
        expect(html).not.toContain('OBS-03')
    })

    it('renders ObservatoryPanel cleanly in synthetic Blackjack Reference Slice mode', () => {
        const html = renderToStaticMarkup(
            <MemoryRouter>
                <ObservatoryPanel initialMode="reference" />
            </MemoryRouter>
        )
        expect(html).toContain('Blackjack Round Explorer (3 synthetic rounds)')
        expect(html).toContain('bj-ref-1')
        expect(html).toContain('bj-ref-2')
        expect(html).toContain('bj-ref-3')
        expect(html).toContain('balanced')
        expect(html).not.toContain('#50/#51/#62')
        expect(html).not.toContain('OBS-03')
    })
})
