import { useState } from 'react'
import { SlotSymbolArt } from './slotSymbolArt'

// Compatibility aliases for older presentation consumers. The factory now
// supplies verified transparent WebP paths on every symbol definition. These
// aliases keep legacy callers useful while the component always prefers a
// raster asset when one is available.
const THEME_SYMBOL_ART = Object.freeze({
    'vault-rush': {
        vault: '/assets/games/slots/vault/vault-rush-hero.webp',
        diamond: '/assets/games/slots/vault/vault-rush-mid1.webp',
        watch: '/assets/games/slots/vault/vault-rush-mid2.webp',
        cash: '/assets/games/slots/vault/vault-rush-mid2.webp',
    },
    'river-catcher': {
        catcher: '/assets/games/slots/catcher/river-catcher-hero.webp',
        pearl: '/assets/games/slots/catcher/river-catcher-mid1.webp',
        bait: '/assets/games/slots/catcher/river-catcher-mid2.webp',
        rod: '/assets/games/slots/catcher/river-catcher-mid2.webp',
    },
    'dust-rail': {
        revolver: '/assets/games/slots/western/dust-rail-hero.webp',
        skull: '/assets/games/slots/western/dust-rail-mid1.webp',
        train: '/assets/games/slots/western/dust-rail-mid2.webp',
        gold: '/assets/games/slots/western/dust-rail-mid2.webp',
    },
    'storm-banner': {
        valkyrie: '/assets/games/slots/mythic/storm-banner-hero.webp',
        hammer: '/assets/games/slots/mythic/storm-banner-mid1.webp',
        wing: '/assets/games/slots/mythic/storm-banner-mid2.webp',
        ice: '/assets/games/slots/mythic/storm-banner-mid2.webp',
    },
})

export function getSlotSymbolAsset(symbol, templateId) {
    return THEME_SYMBOL_ART[templateId]?.[symbol?.id] || symbol?.asset
}

function normalizeSymbolId(symbol) {
    return String(symbol?.id || symbol?.label || 'symbol')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
}

function getSymbolType(symbol) {
    return String(symbol?.type || (String(symbol?.label || '').toUpperCase() === 'BONUS' ? 'scatter' : 'pay')).toLowerCase()
}

function isSlotWebpAsset(asset) {
    return typeof asset === 'string'
        && /^\/assets\/games\/slots\/.+\.webp(?:\?.*)?$/i.test(asset)
}

function badgeLabel(symbol, type) {
    if (type === 'wild') return 'WILD'
    if (type === 'scatter') return String(symbol?.label || '').toUpperCase() === 'SCAT' ? 'SCATTER' : 'BONUS'
    return ''
}

export default function SlotSymbol({ symbol, templateId }) {
    const symbolType = getSymbolType(symbol)
    const symbolId = normalizeSymbolId(symbol)
    const [assetFailed, setAssetFailed] = useState(false)
    if (symbol?.barCount) {
        return (
            <span className={`slot-bar-token slot-bar-token--${symbol.barCount}`} data-slot-symbol-type="bar" data-slot-symbol-id={symbolId} role="img" aria-label={`${symbol.barCount} BAR${symbol.barCount === 1 ? '' : 'S'}`}>
                {Array.from({ length: symbol.barCount }, (_, index) => <span key={index}>BAR</span>)}
            </span>
        )
    }
    const asset = assetFailed ? '' : getSlotSymbolAsset(symbol, templateId)
    const badge = badgeLabel(symbol, symbolType)
    return (
        <span
            className={`slot-symbol-vector slot-symbol-vector--${symbolType} slot-symbol-vector--${symbolId} ${isSlotWebpAsset(asset) ? 'has-slot-webp' : 'has-slot-fallback'}`}
            data-slot-symbol={symbol?.id || symbol?.label}
            data-slot-symbol-id={symbolId}
            data-slot-symbol-type={symbolType}
            data-slot-symbol-asset={isSlotWebpAsset(asset) ? asset : undefined}
        >
            {isSlotWebpAsset(asset) ? (
                <img
                    className="slot-symbol-image"
                    src={asset}
                    alt={symbol?.label || symbol?.id || 'slot symbol'}
                    loading="eager"
                    decoding="async"
                    draggable="false"
                    onError={() => setAssetFailed(true)}
                />
            ) : (
                <SlotSymbolArt symbol={symbol} templateId={templateId} forceFallback={assetFailed} />
            )}
            {badge && <span className={`slot-symbol-badge slot-symbol-badge--${symbolType}`} aria-hidden="true">{badge}</span>}
            {symbol?.tokenLabel && <span className="slot-symbol-token">{symbol.tokenLabel}</span>}
            <span className="slot-symbol-a11y-fallback" aria-hidden="true"><strong>{symbol?.label}</strong></span>
        </span>
    )
}
