import { describe, expect, it } from 'vitest'
import { GAME_CATALOG, catalogBySlug, findGameByRoute, getGame } from '../catalog'
import { ENGINE_FAMILIES, GAME_SLUGS, type GameCategory } from '../types'

const VALID_CATEGORIES = new Set<GameCategory>(['originals', 'slots', 'tables', 'arcade'])
const VALID_ENGINES = new Set<string>(ENGINE_FAMILIES)

describe('core/catalog', () => {
  it('contains all 36 unique games matching GAME_SLUGS', () => {
    expect(GAME_CATALOG).toHaveLength(36)
    expect(GAME_SLUGS).toHaveLength(36)

    const slugs = GAME_CATALOG.map((entry) => entry.slug)
    expect(new Set(slugs).size).toBe(36)
    expect(new Set(slugs)).toEqual(new Set(GAME_SLUGS))
  })

  it('has unique valid routes and resolves routes and aliases via findGameByRoute', () => {
    const routes = GAME_CATALOG.map((entry) => entry.route)
    expect(new Set(routes).size).toBe(36)

    for (const entry of GAME_CATALOG) {
      expect(entry.route.startsWith('/')).toBe(true)
      expect(entry.route).toBe(`/${entry.slug}`)
      expect(getGame(entry.slug)).toEqual(entry)
      expect(catalogBySlug[entry.slug]).toEqual(entry)
      expect(findGameByRoute(entry.route)?.slug).toBe(entry.slug)
      expect(findGameByRoute(`${entry.route}/`)?.slug).toBe(entry.slug)

      for (const alias of entry.aliases) {
        expect(findGameByRoute(`/${alias}`)?.slug).toBe(entry.slug)
      }
    }
  })

  it('provides valid categories, engines, titles, covers, and RTP metadata', () => {
    for (const entry of GAME_CATALOG) {
      expect(entry.title.trim().length).toBeGreaterThan(0)
      expect(entry.subtitle.trim().length).toBeGreaterThan(0)
      expect(entry.probabilitySummary.trim().length).toBeGreaterThan(10)
      expect(VALID_CATEGORIES.has(entry.category)).toBe(true)
      expect(VALID_ENGINES.has(entry.engine)).toBe(true)
      expect(entry.cover.startsWith('/images/')).toBe(true)
      expect(entry.rtpPct).toBeGreaterThan(90)
      expect(entry.rtpPct).toBeLessThan(100)
      expect(entry.houseEdgePct).toBeGreaterThan(0)
      expect(Math.round((entry.rtpPct + entry.houseEdgePct) * 10)).toBe(1000)
    }
  })
})
