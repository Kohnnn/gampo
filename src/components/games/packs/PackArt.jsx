import { resolveTierArt } from './packArtSvg'

const PACK_IMAGES = {
    common: '/assets/games/packs/pack-common.webp',
    rare: '/assets/games/packs/pack-rare.webp',
    mythic: '/assets/games/packs/pack-mythic.webp',
}

export function BoosterPackArt({ tier = 'common', id = 'sealed-pack', index = 0 }) {
    const art = resolveTierArt(tier)
    return (
        <div className="packs-art packs-art-pack packs-studio-pack" role="img" aria-label={art.label + ' booster pack'} data-pack-id={id} data-pack-index={index}>
            <img src={PACK_IMAGES[tier] || PACK_IMAGES.common} alt={art.label + ' studio foil booster pack'} loading="eager" decoding="async" />
            <span className="packs-pack-label">{art.label}</span>
            <span className="packs-pack-shine" aria-hidden="true" />
        </div>
    )
}

export function PackCardArt({ item, tier = 'common', id = 'revealed-card', index = 0 }) {
    return <img className="packs-art packs-art-card" src={item?.asset} alt={item?.name || `${tier} prize`} loading="eager" decoding="async" data-pack-id={id} data-pack-index={index} />
}

export default function PackArt(props) {
    return props.revealed ? <PackCardArt {...props} /> : <BoosterPackArt {...props} />
}
