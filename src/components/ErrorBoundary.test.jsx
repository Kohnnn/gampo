import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ErrorBoundary from './ErrorBoundary'

function createBrowser({ storageFails = false } = {}) {
    let stored = null
    return {
        sessionStorage: {
            getItem: vi.fn(() => {
                if (storageFails) throw new Error('storage unavailable')
                return stored
            }),
            setItem: vi.fn(() => {
                if (storageFails) throw new Error('storage unavailable')
                stored = '1'
            }),
        },
        location: { reload: vi.fn() },
    }
}

afterEach(() => {
    delete globalThis.window
    vi.restoreAllMocks()
})

describe('ErrorBoundary recovery behavior', () => {
    it.each([new Error('Loading chunk 2 failed'), 'Loading chunk 2 failed'])('automatically reloads once for a recognized chunk failure: %s', error => {
        const boundary = new ErrorBoundary({})
        const browser = createBrowser()
        globalThis.window = browser
        vi.spyOn(console, 'error').mockImplementation(() => {})

        boundary.componentDidCatch(error, {})

        expect(browser.location.reload).toHaveBeenCalledTimes(1)
        expect(console.error).not.toHaveBeenCalled()
    })

    it('does not auto-reload ordinary errors and keeps them retryable in place', () => {
        const boundary = new ErrorBoundary({})
        const browser = createBrowser()
        globalThis.window = browser
        const error = new Error('ordinary game error')
        boundary.state = { error }
        boundary.setState = vi.fn()
        vi.spyOn(console, 'error').mockImplementation(() => {})

        boundary.componentDidCatch(error, {})
        boundary.reset()

        expect(browser.location.reload).not.toHaveBeenCalled()
        expect(console.error).toHaveBeenCalledWith('GamePo route error:', error, {})
        expect(boundary.setState).toHaveBeenCalledWith({ error: null })
    })

    it.each([
        ['null', null, 'Unknown error'],
        ['undefined', undefined, 'Unknown error'],
        ['zero', 0, '0'],
        ['false', false, 'false'],
        ['string', 'game data unavailable', 'game data unavailable'],
        ['plain object', { message: 'game state invalid' }, 'game state invalid'],
        ['uncoercible message', { message: Object.create(null) }, 'Unknown error'],
        ['stateful message getter', {
            reads: 0,
            get message() { return ++this.reads <= 2 ? 'initial message' : {} },
        }, 'initial message'],
    ])('renders the fallback for a %s throw and keeps Retry local', (_, thrown, message) => {
        const boundary = new ErrorBoundary({ children: 'game content' })
        boundary.state = ErrorBoundary.getDerivedStateFromError(thrown)
        boundary.setState = vi.fn()

        const html = renderToStaticMarkup(<MemoryRouter>{boundary.render()}</MemoryRouter>)
        expect(html).toContain('This game crashed')
        expect(html).toContain(`<pre class="route-error-msg">${message}</pre>`)
        expect(html).not.toContain('game content')
        boundary.reset()
        expect(boundary.setState).toHaveBeenCalledWith({ error: null })
    })

    it('keeps Retry local when automatic recovery cannot run or was already guarded', () => {
        const boundary = new ErrorBoundary({})
        const error = new Error('Loading chunk 2 failed')
        boundary.state = { error }
        boundary.setState = vi.fn()
        vi.spyOn(console, 'error').mockImplementation(() => {})

        boundary.componentDidCatch(error, {})
        boundary.reset()
        expect(boundary.setState).toHaveBeenCalledWith({ error: null })

        const browser = createBrowser()
        globalThis.window = browser
        boundary.setState.mockClear()
        boundary.componentDidCatch(error, {})
        boundary.reset()

        expect(browser.location.reload).toHaveBeenCalledTimes(1)
        expect(boundary.setState).toHaveBeenCalledWith({ error: null })
    })
})
