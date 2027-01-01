/// <reference types="node" />
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GAME_CATALOG, catalogBySlug, findGameByRoute, getGame } from '../catalog'
import { ENGINE_FAMILIES, GAME_SLUGS, type GameCategory } from '../types'
import { STANDALONE_SLOT_IDS } from '../../engines/slot/slotTemplates'

const VALID_CATEGORIES = new Set<GameCategory>(['originals', 'slots', 'tables', 'arcade'])
const VALID_ENGINES = new Set<string>(ENGINE_FAMILIES)
const PUBLIC_DIR = resolve(process.cwd(), 'public')

describe('core/catalog', () => {
  it('contains all 56 unique catalog titles covering all 36 core GAME_SLUGS and all 20 standalone slots', () => {
    expect(GAME_CATALOG).toHaveLength(56)
    expect(GAME_SLUGS).toHaveLength(36)
    expect(STANDALONE_SLOT_IDS).toHaveLength(20)

    const slugs = GAME_CATALOG.map((entry) => entry.slug)
    expect(new Set(slugs).size).toBe(56)

    for (const coreSlug of GAME_SLUGS) {
      expect(catalogBySlug[coreSlug]).toBeDefined()
    }

    for (const slotId of STANDALONE_SLOT_IDS) {
      const entry = catalogBySlug[slotId]
      expect(entry).toBeDefined()
      expect(entry.category).toBe('slots')
      expect(entry.engine).toBe('slot')
      expect(entry.route).toBe(`/${slotId}`)
      expect(findGameByRoute(`/${slotId}`)?.slug).toBe(slotId)
    }
  })

  it('has unique valid routes and resolves routes and aliases via findGameByRoute', () => {
    const routes = GAME_CATALOG.map((entry) => entry.route)
    expect(new Set(routes).size).toBe(GAME_CATALOG.length)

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
      const validCover =
        entry.cover.startsWith('/images/') || entry.cover.startsWith('/assets/games/covers/')
      expect(validCover).toBe(true)
      expect(entry.rtpPct).toBeGreaterThan(90)
      expect(entry.rtpPct).toBeLessThan(100)
      expect(entry.houseEdgePct).toBeGreaterThan(0)
      expect(Math.round((entry.rtpPct + entry.houseEdgePct) * 10)).toBe(1000)
    }
  })

  it('verifies all 34 dedicated PNG covers in catalog.ts exist on disk under public/', () => {
    const dedicatedEntries = GAME_CATALOG.filter((entry) =>
      entry.cover.startsWith('/assets/games/covers/'),
    )
    expect(dedicatedEntries).toHaveLength(34)

    for (const entry of dedicatedEntries) {
      const diskPath = resolve(PUBLIC_DIR, entry.cover.replace(/^\//, ''))
      expect(existsSync(diskPath), `Missing dedicated cover for ${entry.slug}: ${entry.cover}`).toBe(true)
    }
  })

  it('verifies every cover across all 56 catalog titles exists on disk under public/', () => {
    for (const entry of GAME_CATALOG) {
      const diskPath = resolve(PUBLIC_DIR, entry.cover.replace(/^\//, ''))
      expect(existsSync(diskPath), `Missing cover for ${entry.slug}: ${entry.cover}`).toBe(true)
    }
  })
})
