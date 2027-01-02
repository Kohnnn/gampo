/// <reference types="node" />
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GAME_CATALOG, catalogBySlug, findGameByRoute, getGame } from '../catalog'
import { resolveAmbientProfile, resolveAmbientTheme, resolveGameBgmFolder } from '../audio'
import { ENGINE_FAMILIES, GAME_SLUGS, type AppliedSticker, type CaseDrop, type GameCategory } from '../types'
import { walletStore } from '../walletStore'
import { STANDALONE_SLOT_IDS } from '../../engines/slot/slotTemplates'

const VALID_CATEGORIES = new Set<GameCategory>(['originals', 'slots', 'tables', 'arcade'])
const VALID_ENGINES = new Set<string>(ENGINE_FAMILIES)
const PUBLIC_DIR = resolve(process.cwd(), 'public')
const SRC_DIR = resolve(process.cwd(), 'src')

const FORBIDDEN_BRAND_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(rainbet|csgoroll)\b/i,
  /stake\s+(slate|originals|style)|stake-style|stake\/rainbet/i,
]

function collectSourceFiles(targetPath: string, excludeBasenames = new Set<string>()): string[] {
  if (!existsSync(targetPath)) return []
  const st = statSync(targetPath)
  if (!st.isDirectory()) {
    return [targetPath]
  }
  const files: string[] = []
  for (const entry of readdirSync(targetPath)) {
    if (excludeBasenames.has(entry)) continue
    const full = join(targetPath, entry)
    const entryStat = statSync(full)
    if (entryStat.isDirectory()) {
      files.push(...collectSourceFiles(full, excludeBasenames))
    } else if (/\.(ts|tsx|css|js|jsx)$/.test(entry)) {
      files.push(full)
    }
  }
  return files
}

describe('core/catalog', () => {
  it('contains all 102 unique catalog titles covering all 102 GAME_SLUGS, all 31 standalone slots, and Wave 10–14 + Wave 3E + v2.16.0 flagships', () => {
    expect(GAME_CATALOG).toHaveLength(102)
    expect(GAME_SLUGS).toHaveLength(102)
    expect(STANDALONE_SLOT_IDS).toHaveLength(31)

    const slugs = GAME_CATALOG.map((entry) => entry.slug)
    expect(new Set(slugs).size).toBe(102)

    for (const coreSlug of GAME_SLUGS) {
      expect(catalogBySlug[coreSlug]).toBeDefined()
    }

    const flagshipExpectations = [
      { slug: 'bonus-battles', category: 'slots', engine: 'slot', rtpPct: 96.4, maxWin: '15,000×' },
      { slug: 'crazy-wheel', category: 'originals', engine: 'wheel', rtpPct: 96.6, maxWin: '2,500×' },
      { slug: 'leverage-arena', category: 'originals', engine: 'curve', rtpPct: 97.5, maxWin: '1,000×' },
      { slug: 'pulse-markets', category: 'originals', engine: 'curve', rtpPct: 96.5, maxWin: '200×' },
      { slug: 'lightning-roulette', category: 'tables', engine: 'wheel', rtpPct: 97.1, maxWin: '1,000×' },
    ] as const
    for (const expected of flagshipExpectations) {
      const entry = catalogBySlug[expected.slug]
      expect(entry).toBeDefined()
      expect(entry.category).toBe(expected.category)
      expect(entry.engine).toBe(expected.engine)
      expect(entry.route).toBe(`/${expected.slug}`)
      expect(entry.rtpPct).toBe(expected.rtpPct)
      expect(entry.maxWin).toBe(expected.maxWin)
      expect(findGameByRoute(`/${expected.slug}`)?.slug).toBe(expected.slug)
    }

    const wave6LiveGameShowExpectations = [
      {
        slug: 'metropolis-tycoon',
        title: 'Metropolis Tycoon Live',
        category: 'originals',
        engine: 'wheel',
        cover: '/assets/games/covers/metropolis-tycoon.webp',
        rtpPct: 96.2,
        maxWin: '10,000×',
        maxMult: 10000,
      },
      {
        slug: 'bankers-vault',
        title: "Banker's Vault",
        category: 'originals',
        engine: 'showcase',
        cover: '/assets/games/covers/bankers-vault.webp',
        rtpPct: 96.3,
        maxWin: '500×',
        maxMult: 500,
      },
      {
        slug: 'funky-disco',
        title: 'Funky Disco 64',
        category: 'originals',
        engine: 'wheel',
        cover: '/assets/games/covers/funky-disco.webp',
        rtpPct: 96.1,
        maxWin: '5,000×',
        maxMult: 5000,
      },
      {
        slug: 'aviator-jetx',
        title: 'Aviator JetX Pro',
        category: 'originals',
        engine: 'curve',
        cover: '/assets/games/covers/aviator-jetx.webp',
        rtpPct: 96.5,
        maxWin: '10,000×',
        maxMult: 10000,
      },
    ] as const
    for (const expected of wave6LiveGameShowExpectations) {
      const entry = catalogBySlug[expected.slug]
      expect(entry).toBeDefined()
      expect(entry.title).toBe(expected.title)
      expect(entry.category).toBe(expected.category)
      expect(entry.engine).toBe(expected.engine)
      expect(entry.route).toBe(`/${expected.slug}`)
      expect(entry.cover).toBe(expected.cover)
      expect(entry.rtpPct).toBe(expected.rtpPct)
      expect(entry.maxWin).toBe(expected.maxWin)
      expect(entry.maxMult).toBe(expected.maxMult)
      expect(entry.badge).toBe('NEW')
      expect(entry.isNew).toBe(true)
      expect(findGameByRoute(`/${expected.slug}`)?.slug).toBe(expected.slug)
    }

    const wave9Expectations = [
      {
        slug: 'celestial-princess',
        title: 'Celestial Princess 1000',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/celestial-princess.webp',
        rtpPct: 96.5,
        houseEdgePct: 3.5,
        maxWin: '15,000×',
        maxMult: 15000,
        ambientTheme: 'olympus',
        bgmFolder: 'olympus',
      },
      {
        slug: 'moonlight-trinity',
        title: 'Moonlight Trinity',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/moonlight-trinity.webp',
        rtpPct: 96.5,
        houseEdgePct: 3.5,
        maxWin: '5,000×',
        maxMult: 5000,
        ambientTheme: 'spirit',
        bgmFolder: 'spirit',
      },
      {
        slug: 'crazy-pachinko',
        title: 'Crazy Pachinko Live',
        category: 'originals',
        engine: 'showcase',
        cover: '/assets/games/covers/crazy-pachinko.webp',
        rtpPct: 96.1,
        houseEdgePct: 3.9,
        maxWin: '10,000×',
        maxMult: 10000,
        ambientTheme: 'disco',
        bgmFolder: 'games/plinko',
      },
      {
        slug: 'mega-ball',
        title: 'Mega Ball 100× Live',
        category: 'originals',
        engine: 'showcase',
        cover: '/assets/games/covers/mega-ball.webp',
        rtpPct: 96.2,
        houseEdgePct: 3.8,
        maxWin: '10,000×',
        maxMult: 10000,
        ambientTheme: 'lounge',
        bgmFolder: 'games/keno',
      },
      {
        slug: 'dragon-tiger',
        title: 'Dragon Tiger VIP',
        category: 'tables',
        engine: 'table',
        cover: '/assets/games/covers/dragon-tiger.webp',
        rtpPct: 96.3,
        houseEdgePct: 3.7,
        maxWin: '51×',
        maxMult: 51,
        ambientTheme: 'shrine',
        bgmFolder: 'games/baccarat',
      },
      {
        slug: 'stock-market-live',
        title: 'Stock Market Live',
        category: 'originals',
        engine: 'curve',
        cover: '/assets/games/covers/stock-market-live.webp',
        rtpPct: 96.5,
        houseEdgePct: 3.5,
        maxWin: '1,000×',
        maxMult: 1000,
        ambientTheme: 'space',
        bgmFolder: 'games/crash',
      },
    ] as const
    for (const expected of wave9Expectations) {
      const entry = catalogBySlug[expected.slug]
      expect(entry).toBeDefined()
      expect(entry.title).toBe(expected.title)
      expect(entry.category).toBe(expected.category)
      expect(entry.engine).toBe(expected.engine)
      expect(entry.route).toBe(`/${expected.slug}`)
      expect(entry.cover).toBe(expected.cover)
      expect(entry.rtpPct).toBe(expected.rtpPct)
      expect(entry.houseEdgePct).toBe(expected.houseEdgePct)
      expect(entry.maxWin).toBe(expected.maxWin)
      expect(entry.maxMult).toBe(expected.maxMult)
      expect(entry.badge).toBe('NEW')
      expect(entry.isNew).toBe(true)
      expect(findGameByRoute(`/${expected.slug}`)?.slug).toBe(expected.slug)
      expect(resolveAmbientTheme(expected.slug)).toBe(expected.ambientTheme)
      expect(resolveAmbientProfile(expected.slug).theme).toBe(expected.ambientTheme)
      expect(resolveGameBgmFolder(expected.slug)).toBe(expected.bgmFolder)
    }

    for (const slotId of STANDALONE_SLOT_IDS) {
      const entry = catalogBySlug[slotId]
      expect(entry).toBeDefined()
      expect(entry.category).toBe('slots')
      expect(entry.engine).toBe('slot')
      expect(entry.route).toBe(`/${slotId}`)
      expect(findGameByRoute(`/${slotId}`)?.slug).toBe(slotId)
    }

    const dragon = catalogBySlug['dragons-fortune']
    expect(dragon).toBeDefined()
    expect(dragon.title).toBe("Dragon's Fortune")
    expect(dragon.category).toBe('slots')
    expect(dragon.route).toBe('/dragons-fortune')
    expect(dragon.cover).toBe('/assets/games/covers/dragons-fortune.webp')
    expect(dragon.rtpPct).toBe(96.4)
    expect(dragon.maxWin).toBe('12,000×')
    expect(dragon.volatility).toBe('High')
    expect(dragon.isNew).toBe(true)
    expect(dragon.recommended).toBe(true)

    const bacBo = catalogBySlug['bac-bo']
    expect(bacBo).toBeDefined()
    expect(bacBo.title).toBe('Bac Bo Live')
    expect(bacBo.category).toBe('tables')
    expect(bacBo.engine).toBe('table')
    expect(bacBo.route).toBe('/bac-bo')
    expect(bacBo.cover).toBe('/assets/games/covers/bac-bo.webp')
    expect(bacBo.rtpPct).toBe(98.8)
    expect(bacBo.maxWin).toBe('88×')
    expect(bacBo.volatility).toBe('Medium')
    expect(bacBo.isNew).toBe(true)
    expect(bacBo.recommended).toBe(true)
    expect(findGameByRoute('/bac-bo')?.slug).toBe('bac-bo')

    const zeusHades = catalogBySlug['zeus-vs-hades']
    expect(zeusHades).toBeDefined()
    expect(zeusHades.title).toBe('Zeus vs Hades: Inferno & Olympus')
    expect(zeusHades.category).toBe('slots')
    expect(zeusHades.engine).toBe('slot')
    expect(zeusHades.route).toBe('/zeus-vs-hades')
    expect(zeusHades.cover).toBe('/assets/games/covers/zeus-vs-hades.webp')
    expect(zeusHades.rtpPct).toBe(96.4)
    expect(zeusHades.maxWin).toBe('15,000×')
    expect(zeusHades.isNew).toBe(true)
    expect(zeusHades.recommended).toBe(true)
    expect(findGameByRoute('/zeus-vs-hades')?.slug).toBe('zeus-vs-hades')

    const skyBlimp = catalogBySlug['sky-blimp']
    expect(skyBlimp).toBeDefined()
    expect(skyBlimp.title).toBe('Sky Blimp Live')
    expect(skyBlimp.category).toBe('originals')
    expect(skyBlimp.route).toBe('/sky-blimp')
    expect(skyBlimp.cover).toBe('/assets/games/covers/sky-blimp.webp')
    expect(skyBlimp.maxWin).toBe('50,000×')
    expect(skyBlimp.isNew).toBe(true)
    expect(skyBlimp.recommended).toBe(true)
    expect(findGameByRoute('/sky-blimp')?.slug).toBe('sky-blimp')

    const wave12Expectations = [
      {
        slug: 'cyber-kitsune',
        title: 'Cyber Kitsune 10,000×',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/cyber-kitsune.webp',
        rtpPct: 96.4,
        houseEdgePct: 3.6,
        maxWin: '10,000×',
        volatility: 'High',
        ambientTheme: 'cyber-tokyo',
        bgmFolder: 'cyber',
      },
      {
        slug: 'valkyrie-frost',
        title: "Valkyrie's Frost Throne",
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/valkyrie-frost.webp',
        rtpPct: 96.3,
        houseEdgePct: 3.7,
        maxWin: '12,500×',
        volatility: 'Very High',
        ambientTheme: 'mythic-olympus',
        bgmFolder: 'mythic',
      },
      {
        slug: 'craps-live',
        title: 'Craps Live Underground',
        category: 'tables',
        engine: 'table',
        cover: '/assets/games/covers/craps-live.webp',
        rtpPct: 98.6,
        houseEdgePct: 1.4,
        maxWin: '1,000×',
        volatility: 'Medium',
        ambientTheme: 'macau-velvet',
        bgmFolder: 'games/dice',
      },
      {
        slug: 'skin-roulette',
        title: 'CS2 Skin Roulette X14',
        category: 'originals',
        engine: 'wheel',
        cover: '/assets/games/covers/skin-roulette.webp',
        rtpPct: 93.3,
        houseEdgePct: 6.7,
        maxWin: '14×',
        volatility: 'Medium',
        ambientTheme: 'neon-showtime',
        bgmFolder: 'games/roulette',
      },
    ] as const
    for (const expected of wave12Expectations) {
      const entry = catalogBySlug[expected.slug]
      expect(entry).toBeDefined()
      expect(entry.title).toBe(expected.title)
      expect(entry.category).toBe(expected.category)
      expect(entry.engine).toBe(expected.engine)
      expect(entry.route).toBe(`/${expected.slug}`)
      expect(entry.cover).toBe(expected.cover)
      expect(entry.rtpPct).toBe(expected.rtpPct)
      expect(entry.houseEdgePct).toBe(expected.houseEdgePct)
      expect(entry.maxWin).toBe(expected.maxWin)
      expect(entry.volatility).toBe(expected.volatility)
      expect(entry.isNew).toBe(true)
      expect(entry.recommended).toBe(true)
      expect(findGameByRoute(`/${expected.slug}`)?.slug).toBe(expected.slug)
      expect(resolveAmbientTheme(expected.slug)).toBe(expected.ambientTheme)
      expect(resolveGameBgmFolder(expected.slug)).toBe(expected.bgmFolder)
    }

    const wave13Expectations = [
      {
        slug: 'crimson-empress',
        title: 'Crimson Empress',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/crimson-empress.webp',
        rtpPct: 96.4,
        houseEdgePct: 3.6,
        maxWin: '10,000×',
        volatility: 'High',
      },
      {
        slug: 'neon-siren-2099',
        title: 'Neon Siren 2099',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/neon-siren-2099.webp',
        rtpPct: 96.5,
        houseEdgePct: 3.5,
        maxWin: '15,000×',
        volatility: 'Very High',
      },
      {
        slug: 'lightning-plinko',
        title: 'Lightning Plinko Live',
        category: 'originals',
        engine: 'showcase',
        cover: '/assets/games/covers/lightning-plinko.webp',
        rtpPct: 97.2,
        houseEdgePct: 2.8,
        maxWin: '2,500×',
        volatility: 'Very High',
      },
      {
        slug: 'speed-blackjack',
        title: 'Speed Blackjack VIP',
        category: 'tables',
        engine: 'table',
        cover: '/assets/games/covers/speed-blackjack.webp',
        rtpPct: 98.5,
        houseEdgePct: 1.5,
        maxWin: '101×',
        volatility: 'Low',
      },
    ] as const
    for (const expected of wave13Expectations) {
      const entry = catalogBySlug[expected.slug]
      expect(entry).toBeDefined()
      expect(entry.title).toBe(expected.title)
      expect(entry.category).toBe(expected.category)
      expect(entry.engine).toBe(expected.engine)
      expect(entry.route).toBe(`/${expected.slug}`)
      expect(entry.cover).toBe(expected.cover)
      expect(entry.rtpPct).toBe(expected.rtpPct)
      expect(entry.houseEdgePct).toBe(expected.houseEdgePct)
      expect(entry.maxWin).toBe(expected.maxWin)
      expect(entry.volatility).toBe(expected.volatility)
      expect(entry.isNew).toBe(true)
      expect(entry.recommended).toBe(true)
      expect(findGameByRoute(`/${expected.slug}`)?.slug).toBe(expected.slug)
    }

    const wave14Expectations = [
      {
        slug: 'astral-valkyrie',
        title: 'Astral Valkyrie',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/astral-valkyrie.webp',
        rtpPct: 96.4,
        houseEdgePct: 3.6,
        maxWin: '12,500×',
        volatility: 'Very High',
        aliases: ['astralvalkyrie', 'astral'],
      },
      {
        slug: 'sakura-phantom',
        title: 'Sakura Phantom',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/sakura-phantom.webp',
        rtpPct: 96.5,
        houseEdgePct: 3.5,
        maxWin: '15,000×',
        volatility: 'Very High',
        aliases: ['sakuraphantom', 'blood-moon'],
      },
      {
        slug: 'metro-roll',
        title: 'Metro Roll Live',
        category: 'originals',
        engine: 'wheel',
        cover: '/assets/games/covers/metro-roll.webp',
        rtpPct: 96.3,
        houseEdgePct: 3.7,
        maxWin: '2,500×',
        volatility: 'Very High',
        aliases: ['metroroll', 'monopoly-live', 'metro-roll-live'],
      },
      {
        slug: 'case-battles',
        title: 'CS2 Case Battles Arena',
        category: 'originals',
        engine: 'showcase',
        cover: '/assets/games/covers/case-battles.webp',
        rtpPct: 95.8,
        houseEdgePct: 4.2,
        maxWin: '1,000×',
        volatility: 'High',
        aliases: ['casebattles', 'cs2-battles', 'cs2-case-battles'],
      },
    ] as const
    for (const expected of wave14Expectations) {
      const entry = catalogBySlug[expected.slug]
      expect(entry).toBeDefined()
      expect(entry.title).toBe(expected.title)
      expect(entry.category).toBe(expected.category)
      expect(entry.engine).toBe(expected.engine)
      expect(entry.route).toBe(`/${expected.slug}`)
      expect(entry.cover).toBe(expected.cover)
      expect(entry.rtpPct).toBe(expected.rtpPct)
      expect(entry.houseEdgePct).toBe(expected.houseEdgePct)
      expect(entry.maxWin).toBe(expected.maxWin)
      expect(entry.volatility).toBe(expected.volatility)
      expect(entry.isNew).toBe(true)
      expect(entry.recommended).toBe(true)
      expect(findGameByRoute(`/${expected.slug}`)?.slug).toBe(expected.slug)
      for (const alias of expected.aliases) {
        expect(findGameByRoute(`/${alias}`)?.slug).toBe(expected.slug)
      }
    }

    const wave3eExpectations = [
      {
        slug: 'prism-pop',
        title: 'Prism Pop',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/prism-pop.webp',
        rtpPct: 96.1,
        houseEdgePct: 3.9,
        maxWin: '15,000×',
        volatility: 'Very High',
        aliases: ['prismpop', 'jumping-wilds'],
      },
      {
        slug: 'obsidian-shatter',
        title: 'Obsidian Shatter',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/obsidian-shatter.webp',
        rtpPct: 96.2,
        houseEdgePct: 3.8,
        maxWin: '20,000×',
        volatility: 'Very High',
        aliases: ['obsidianshatter', 'xbomb-shatter'],
      },
      {
        slug: 'skin-jackpot',
        title: 'CS2 Skin Jackpot',
        category: 'originals',
        engine: 'showcase',
        cover: '/assets/games/covers/skin-jackpot.webp',
        rtpPct: 96.5,
        houseEdgePct: 3.5,
        maxWin: '100×',
        volatility: 'Very High',
        aliases: ['skinjackpot', 'cs2-jackpot', 'jackpot'],
      },
      {
        slug: 'skin-coinflip',
        title: 'CS2 Skin Coinflip',
        category: 'originals',
        engine: 'showcase',
        cover: '/assets/games/covers/skin-coinflip.webp',
        rtpPct: 98.0,
        houseEdgePct: 2.0,
        maxWin: '2×',
        volatility: 'High',
        aliases: ['skincoinflip', 'cs2-coinflip'],
      },
      {
        slug: 'lightning-dice',
        title: 'Lightning Dice Live',
        category: 'tables',
        engine: 'table',
        cover: '/assets/games/covers/lightning-dice.webp',
        rtpPct: 96.0,
        houseEdgePct: 4.0,
        maxWin: '1,000×',
        volatility: 'Very High',
        aliases: ['lightningdice', 'dice-tower-live'],
      },
      {
        slug: 'ultimate-holdem',
        title: "Ultimate Texas Hold'em",
        category: 'tables',
        engine: 'table',
        cover: '/assets/games/covers/ultimate-holdem.webp',
        rtpPct: 97.8,
        houseEdgePct: 2.2,
        maxWin: '500×',
        volatility: 'Medium',
        aliases: ['ultimateholdem', 'uth', 'texas-holdem'],
      },
    ] as const
    for (const expected of wave3eExpectations) {
      const entry = catalogBySlug[expected.slug]
      expect(entry).toBeDefined()
      expect(entry.title).toBe(expected.title)
      expect(entry.category).toBe(expected.category)
      expect(entry.engine).toBe(expected.engine)
      expect(entry.route).toBe(`/${expected.slug}`)
      expect(entry.cover).toBe(expected.cover)
      expect(entry.rtpPct).toBe(expected.rtpPct)
      expect(entry.houseEdgePct).toBe(expected.houseEdgePct)
      expect(entry.maxWin).toBe(expected.maxWin)
      expect(entry.volatility).toBe(expected.volatility)
      expect(entry.isNew).toBe(true)
      expect(entry.recommended).toBe(true)
      expect(findGameByRoute(`/${expected.slug}`)?.slug).toBe(expected.slug)
      for (const alias of expected.aliases) {
        expect(findGameByRoute(`/${alias}`)?.slug).toBe(expected.slug)
      }
    }

    const v216Expectations = [
      {
        slug: 'jade-qipao-ways',
        title: 'Jade Qipao Ways',
        category: 'slots',
        engine: 'slot',
        cover: '/assets/games/covers/jade-qipao-ways.webp',
        rtpPct: 96.4,
        houseEdgePct: 3.6,
        maxWin: '25,000×',
        volatility: 'Very High',
        aliases: ['jadeqipao', 'qipao-ways', 'mahjong-ways'],
        ambientTheme: 'shrine',
        bgmFolder: 'spirit',
      },
      {
        slug: 'mahjong-vip',
        title: 'Mahjong VIP',
        category: 'tables',
        engine: 'table',
        cover: '/assets/games/covers/mahjong-vip.webp',
        rtpPct: 96.2,
        houseEdgePct: 3.8,
        maxWin: '50×',
        volatility: 'Medium',
        aliases: ['mahjong', 'mahjongvip', 'macau-mahjong'],
        ambientTheme: 'macau-velvet',
        bgmFolder: 'games/baccarat',
      },
      {
        slug: 'baccarat-squeeze',
        title: 'VIP Baccarat Squeeze',
        category: 'tables',
        engine: 'table',
        cover: '/assets/games/covers/baccarat-squeeze.webp',
        rtpPct: 98.9,
        houseEdgePct: 1.1,
        maxWin: '11×',
        volatility: 'Low',
        aliases: ['baccaratsqueeze', 'squeeze-baccarat'],
        ambientTheme: 'macau-velvet',
        bgmFolder: 'games/baccarat',
      },
      {
        slug: 'three-card-poker',
        title: 'Three Card Poker',
        category: 'tables',
        engine: 'table',
        cover: '/assets/games/covers/three-card-poker.webp',
        rtpPct: 97.9,
        houseEdgePct: 2.1,
        maxWin: '1,000×',
        volatility: 'Med-High',
        aliases: ['threecardpoker', '3-card-poker', '3cp'],
        ambientTheme: 'macau-velvet',
        bgmFolder: 'games/poker',
      },
      {
        slug: 'derby-live',
        title: 'Cyber Derby Live',
        category: 'originals',
        engine: 'curve',
        cover: '/assets/games/covers/derby-live.webp',
        rtpPct: 96.0,
        houseEdgePct: 4.0,
        maxWin: '120×',
        volatility: 'High',
        aliases: ['derbylive', 'cyber-derby', 'horse-racing'],
        ambientTheme: 'neon-showtime',
        bgmFolder: 'games/crash',
      },
    ] as const
    for (const expected of v216Expectations) {
      const entry = catalogBySlug[expected.slug]
      expect(entry).toBeDefined()
      expect(entry.title).toBe(expected.title)
      expect(entry.category).toBe(expected.category)
      expect(entry.engine).toBe(expected.engine)
      expect(entry.route).toBe(`/${expected.slug}`)
      expect(entry.cover).toBe(expected.cover)
      expect(entry.rtpPct).toBe(expected.rtpPct)
      expect(entry.houseEdgePct).toBe(expected.houseEdgePct)
      expect(entry.maxWin).toBe(expected.maxWin)
      expect(entry.volatility).toBe(expected.volatility)
      expect(entry.isNew).toBe(true)
      expect(entry.recommended).toBe(true)
      expect(findGameByRoute(`/${expected.slug}`)?.slug).toBe(expected.slug)
      expect(resolveAmbientTheme(expected.slug)).toBe(expected.ambientTheme)
      expect(resolveGameBgmFolder(expected.slug)).toBe(expected.bgmFolder)
      for (const alias of expected.aliases) {
        expect(findGameByRoute(`/${alias}`)?.slug).toBe(expected.slug)
      }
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

  it('verifies all 102 dedicated WebP covers in catalog.ts and all 32 widescreen slot backdrops exist on disk under public/', () => {
    const dedicatedEntries = GAME_CATALOG.filter((entry) =>
      entry.cover.startsWith('/assets/games/covers/'),
    )
    expect(dedicatedEntries).toHaveLength(102)

    for (const entry of dedicatedEntries) {
      expect(entry.cover.endsWith('.webp'), `Expected WebP cover for ${entry.slug}: ${entry.cover}`).toBe(true)
      const diskPath = resolve(PUBLIC_DIR, entry.cover.replace(/^\//, ''))
      expect(existsSync(diskPath), `Missing dedicated cover for ${entry.slug}: ${entry.cover}`).toBe(true)
    }

    const backdropIds = [...STANDALONE_SLOT_IDS, 'tome-of-life']
    expect(backdropIds).toHaveLength(32)
    for (const slotId of backdropIds) {
      const backdropPath = resolve(PUBLIC_DIR, `assets/games/slots/backdrops/${slotId}.webp`)
      expect(existsSync(backdropPath), `Missing widescreen backdrop for ${slotId}`).toBe(true)
      const mascotPath = resolve(PUBLIC_DIR, `assets/games/slots/mascots/${slotId}.webp`)
      expect(existsSync(mascotPath), `Missing flanking hero mascot for ${slotId}`).toBe(true)
    }
  })

  it('verifies every cover across all 102 catalog titles exists on disk under public/', () => {
    for (const entry of GAME_CATALOG) {
      const diskPath = resolve(PUBLIC_DIR, entry.cover.replace(/^\//, ''))
      expect(existsSync(diskPath), `Missing cover for ${entry.slug}: ${entry.cover}`).toBe(true)
    }
  })

  it('enforces brand hygiene with zero third-party casino brand references across pages, chrome, theme, catalog, store, and games', () => {
    const targets: string[] = [
      ...collectSourceFiles(resolve(SRC_DIR, 'pages')),
      ...collectSourceFiles(
        resolve(SRC_DIR, 'ui'),
        new Set(['LiveWinsTicker.tsx', 'GamePortraitCard.tsx']),
      ),
      resolve(SRC_DIR, 'core/catalog.ts'),
      resolve(SRC_DIR, 'core/walletStore.ts'),
      resolve(SRC_DIR, 'styles/theme.css'),
      ...collectSourceFiles(resolve(SRC_DIR, 'games/wheels')),
      ...collectSourceFiles(resolve(SRC_DIR, 'games/curves')),
      ...collectSourceFiles(resolve(SRC_DIR, 'games/grids')),
      resolve(SRC_DIR, 'games/showcase/UpgraderGame.tsx'),
      resolve(SRC_DIR, 'games/showcase/PlinkoGame.tsx'),
    ]

    const violations: string[] = []
    for (const filePath of targets) {
      const content = readFileSync(filePath, 'utf8')
      const lines = content.split('\n')
      lines.forEach((line, idx) => {
        for (const pattern of FORBIDDEN_BRAND_PATTERNS) {
          if (pattern.test(line)) {
            violations.push(`${filePath}:${idx + 1} matched ${pattern}: ${line.trim()}`)
          }
        }
      })
    }

    expect(violations).toEqual([])
  })

  it('supports single native GamPo skin, stash stats, lock/favorite, sticker crafting, and bulk sell in walletStore', () => {
    walletStore.getState().resetBalance()
    expect(walletStore.getState().skin).toBe('gampo')
    walletStore.getState().toggleSkin()
    expect(walletStore.getState().skin).toBe('gampo')

    const rifleDrop: CaseDrop = {
      id: 'drop-ak-1',
      caseId: 'case-kilowatt',
      rarity: 'classified',
      label: 'AK-47 | Redline',
      value: 145.5,
      createdAt: 1000,
      meta: { skinId: 'skin-ak-redline', itemKind: 'weapon' },
    }
    const stickerDrop: CaseDrop = {
      id: 'drop-stk-1',
      caseId: 'capsule-stockholm',
      rarity: 'restricted',
      label: 'Sticker | Crown (Foil)',
      value: 320.25,
      createdAt: 1001,
      meta: { skinId: 'stk-crown-foil', itemKind: 'sticker', image: '/images/casino-chip.svg' },
    }
    const lockedDrop: CaseDrop = {
      id: 'drop-awp-1',
      caseId: 'case-kilowatt',
      rarity: 'covert',
      label: 'AWP | Dragon Lore',
      value: 950,
      createdAt: 1002,
      meta: { skinId: 'skin-awp-dlore', itemKind: 'weapon' },
    }

    walletStore.getState().addCaseDrop(rifleDrop)
    walletStore.getState().addCaseDrop(stickerDrop)
    walletStore.getState().addCaseDrop(lockedDrop)
    walletStore.getState().recordContainerOpen(50, [rifleDrop, stickerDrop])

    let state = walletStore.getState()
    expect(state.casesOpenedCount).toBe(2)
    expect(state.totalCaseSpentGc).toBe(50)
    expect(state.totalCaseReturnGc).toBe(465.75)
    expect(state.bestPullDrop?.id).toBe('drop-stk-1')
    expect(state.discoveredSkinIds).toContain('skin-ak-redline')
    expect(state.discoveredSkinIds).toContain('AK-47 | Redline')
    expect(state.discoveredSkinIds).toContain('stk-crown-foil')

    // Lock & favorite toggles
    walletStore.getState().toggleDropLock('drop-awp-1')
    walletStore.getState().toggleDropFavorite('drop-ak-1')
    state = walletStore.getState()
    expect(state.caseInventory.find((d) => d.id === 'drop-awp-1')?.meta?.locked).toBe(true)
    expect(state.caseInventory.find((d) => d.id === 'drop-ak-1')?.meta?.favorite).toBe(true)

    // Sticker application removes sticker drop and attaches AppliedSticker
    expect(walletStore.getState().applyStickerToDrop('drop-stk-1', 'drop-stk-1')).toBe(false)
    expect(walletStore.getState().applyStickerToDrop('drop-ak-1', 'drop-awp-1')).toBe(false)
    expect(walletStore.getState().applyStickerToDrop('drop-ak-1', 'drop-stk-1')).toBe(true)

    state = walletStore.getState()
    expect(state.caseInventory.some((d) => d.id === 'drop-stk-1')).toBe(false)
    const crafted = state.caseInventory.find((d) => d.id === 'drop-ak-1')
    const stickers = crafted?.meta?.appliedStickers as AppliedSticker[]
    expect(stickers).toHaveLength(1)
    expect(stickers[0]).toMatchObject({
      id: 'stk-crown-foil',
      name: 'Sticker | Crown (Foil)',
      image: '/images/casino-chip.svg',
      valueGc: 320.25,
    })

    // Bulk sell respects locked drops and credits balance + return ledger entry
    const balanceBeforeSell = state.balance
    const sold = walletStore.getState().bulkSellDrops(['drop-ak-1', 'drop-awp-1'])
    expect(sold).toEqual({ soldCount: 1, totalGc: 145.5 })

    state = walletStore.getState()
    expect(state.balance).toBe(balanceBeforeSell + 145.5)
    expect(state.caseInventory.map((d) => d.id)).toEqual(['drop-awp-1'])
    expect(state.history.at(-1)).toMatchObject({
      kind: 'return',
      amount: 145.5,
      game: 'cases',
    })

    walletStore.getState().resetBalance()
  })
})
