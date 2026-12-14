import { Component } from 'react'
import { Link } from 'react-router-dom'
import { recoverLazyChunk } from './lazyChunkRecovery'

const UNKNOWN_ERROR = 'Unknown error'

function routeErrorText(error) {
    if (error == null) return UNKNOWN_ERROR
    if (typeof error !== 'object' && typeof error !== 'function') return String(error) || UNKNOWN_ERROR
    try {
        const message = error.message
        if (typeof message === 'string' && message) return message
        const name = error.name
        if (typeof name === 'string' && name) return name
    } catch {
        // A thrown value can have getters that throw in turn.
    }
    return UNKNOWN_ERROR
}

export default class ErrorBoundary extends Component {
    constructor(props) {
        super(props)
        this.state = { error: null }
    }

    static getDerivedStateFromError(error) {
        return { error: error ?? UNKNOWN_ERROR }
    }

    componentDidCatch(error, info) {
        if (!recoverLazyChunk(routeErrorText(error))) console.error('GamePo route error:', error, info)
    }

    reset = () => {
        if (!recoverLazyChunk(routeErrorText(this.state.error))) this.setState({ error: null })
    }

    render() {
        if (this.state.error !== null) {
            return (
                <section className="route-error">
                    <h1>This game crashed</h1>
                    <p>The game component threw an error and was prevented from blanking the rest of the app.</p>
                    <pre className="route-error-msg">{routeErrorText(this.state.error)}</pre>
                    <div className="not-found-actions">
                        <button className="bp-bet-btn active" onClick={this.reset}>Retry</button>
                        <Link className="bp-bet-btn" to="/">Back to lobby</Link>
                    </div>
                </section>
            )
        }
        return this.props.children
    }
}
