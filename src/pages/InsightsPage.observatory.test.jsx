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

    it('renders ObservatoryPanel cleanly in Live Authority mode when database is absent', () => {
        const html = renderToStaticMarkup(
            <MemoryRouter>
                <ObservatoryPanel
                    initialMode="authority"
                    authoritySnapshot={{
                        hasDatabase: false,
                        storageError: null,
                        meta: null,
                        wallet: null,
                        operations: [],
                        rounds: [],
                        finals: [],
                    }}
                />
            </MemoryRouter>
        )
        expect(html).toContain('Live Authority (0)')
        expect(html).toContain('Blackjack Round Explorer (0 live rounds)')
        expect(html).toContain('No durable Blackjack rounds recorded in this browser yet.')
        expect(html).not.toContain('#50/#51/#62')
        expect(html).not.toContain('OBS-03')
    })

    it('renders ObservatoryPanel cleanly in Live Authority mode with settled rounds', () => {
        const html = renderToStaticMarkup(
            <MemoryRouter>
                <ObservatoryPanel
                    initialMode="authority"
                    authoritySnapshot={{
                        hasDatabase: true,
                        storageError: null,
                        meta: { id: 'current', epoch: 'e1', nextSequence: 1, writerSessionId: 'bj-live' },
                        wallet: { id: 'current', balance: 1005, revision: 1 },
                        operations: [
                            {
                                id: 'e1\u0000bj-round-1',
                                sequence: 0,
                                revision: 1,
                                roundId: 'e1:round:bj-round-1',
                                result: {
                                    kind: 'committed',
                                    milestone: 'settled-result',
                                    sequence: 0,
                                    revision: 1,
                                    value: {
                                        operationId: 'bj-round-1',
                                        roundId: 'e1:round:bj-round-1',
                                        exitKind: 'win',
                                        stake: 5,
                                        payout: 10,
                                        profit: 5,
                                        balanceAfter: 1005,
                                    },
                                },
                            },
                        ],
                        rounds: [{ id: 'e1:round:bj-round-1', status: 'win', exitKind: 'win', revision: 1 }],
                        finals: [{ id: 'e1:round:bj-round-1:win', roundId: 'e1:round:bj-round-1', exitKind: 'win' }],
                    }}
                />
            </MemoryRouter>
        )
        expect(html).toContain('Live Authority (1)')
        expect(html).toContain('Blackjack Round Explorer (1 live rounds)')
        expect(html).toContain('e1:round:bj-round-1')
        expect(html).toContain('balanced')
        expect(html).not.toContain('#50/#51/#62')
        expect(html).not.toContain('OBS-03')
    })
})
