/**
 * Geometry helpers for the Packs inline SVG cards. Shapes use no external
 * assets so the reveal stays crisp at every card size.
 */
export const TIER_ART = {
    common: { label: 'COMMON', accent: '#9aa3b3', edge: '#e0e6ef', dark: '#263040', mid: '#526176' },
    rare: { label: 'RARE', accent: '#62d8ff', edge: '#d9f8ff', dark: '#082c46', mid: '#17608a' },
    epic: { label: 'EPIC', accent: '#d27cff', edge: '#ffe4ff', dark: '#32134e', mid: '#6f2b9c' },
    legendary: { label: 'LEGENDARY', accent: '#ffcf69', edge: '#fff2b0', dark: '#4a270b', mid: '#a76520' },
    mythic: { label: 'MYTHIC', accent: '#ff5af5', edge: '#ffe2ff', dark: '#3b0b4c', mid: '#8f299b' },
}

export function resolveTierArt(tier = 'common') {
    return TIER_ART[tier] || TIER_ART.common
}

/** Shared micro-foil geometry keeps each tier's pack surface metallic while
 * allowing the prismatic Mythic treatment to read at small card sizes. */
export function foilPatternSpec(tier = 'common') {
    const art = resolveTierArt(tier)
    return {
        size: tier === 'mythic' ? 14 : tier === 'rare' ? 16 : 18,
        edge: art.edge,
        accent: art.accent,
        opacity: tier === 'mythic' ? .24 : .18,
    }
}

/** Return a deterministic SVG-safe identifier for React's inline definitions. */
export function svgId(prefix = 'pack') {
    return String(prefix).replace(/[^a-z0-9_-]/gi, '-').toLowerCase()
}
