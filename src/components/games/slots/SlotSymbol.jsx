import { SlotSymbolArt } from './slotSymbolArt'

// Compatibility aliases for older presentation consumers. SlotSymbol itself
// never loads these paths. Visible art comes from procedural inline SVG.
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

export default function SlotSymbol({ symbol, templateId }) {
    if (symbol?.barCount) {
        return (
            <span className="slot-bar-token" role="img" aria-label={`${symbol.barCount} BAR${symbol.barCount === 1 ? '' : 'S'}`}>
                {Array.from({ length: symbol.barCount }, (_, index) => <span key={index}>BAR</span>)}
            </span>
        )
    }
    return (
        <span className="slot-symbol-vector" data-slot-symbol={symbol?.id || symbol?.label}>
            <SlotSymbolArt symbol={symbol} templateId={templateId} />
            {symbol?.tokenLabel && <span className="slot-symbol-token">{symbol.tokenLabel}</span>}
            <span className="slot-symbol-a11y-fallback" aria-hidden="true"><strong>{symbol?.label}</strong></span>
        </span>
    )
}
