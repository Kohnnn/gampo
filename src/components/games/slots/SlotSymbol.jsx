import Asset from '../primitives/Asset'

// Early slot templates originally recycled generic icons from the classic,
// cyber, and mythic packs. Keep the override table local to presentation so
// the economy-owned slot factory can continue to describe symbols and payouts
// without knowing about the art files.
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
    const image = <Asset src={getSlotSymbolAsset(symbol, templateId)} alt={symbol?.label} fallback={<strong>{symbol?.label}</strong>} />
    return (
        <>
            {image}
            {symbol?.tokenLabel && <span className="slot-symbol-token">{symbol.tokenLabel}</span>}
        </>
    )
}
