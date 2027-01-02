import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { GAME_CATALOG } from '../catalog'
import {
  GAME_GUIDES,
  getAllGameGuides,
  getGameGuide,
  type GuideVolatilityLabel,
} from '../gameGuides'
import { walletStore } from '../walletStore'
import { SLOT_TEMPLATES, type SlotTemplateId } from '../../engines/slot/slotTemplates'
import { getRelatedGames } from '../../ui/GamesForYouStrip'

const VALID_VOLATILITY_LABELS = new Set<GuideVolatilityLabel>([
  'Low',
  'Medium',
  'Med-High',
  'High',
  'Extreme',
])

const FLAGSHIP_VIGNETTE_SLUGS = [
  'celestial-princess',
  'moonlight-trinity',
  'vault-rush',
  'river-catcher',
  'dust-rail',
  'storm-banner',
  'bassline-bonus',
  'scarab-spin',
  'bars',
  'blue-samurai',
  'wanted-revelation',
  'gates-ascent',
  'bass-bayou',
  'mummy-cascade',
  'phoenix-megaways',
  'mansion-megaways',
  'ghostblade-strike',
  'iron-fist',
  'coop-cluck',
  'miko-spirit',
  'forge-anvil',
  'gummy-drops',
  'dragons-fortune',
  'zeus-vs-hades',
  'cyber-kitsune',
  'valkyrie-frost',
  'crimson-empress',
  'neon-siren-2099',
  'astral-valkyrie',
  'sakura-phantom',
  'prism-pop',
  'obsidian-shatter',
  'jade-qipao-ways',
  'tome-of-life',
] as const

const FORBIDDEN_BRAND_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(rainbet|csgoroll|roobet|rollbit|bc\.game|shuffle\.com)\b/i,
  /\b(hacksaw|pragmatic\s+play|paperclip\s+gaming|evolution\s+gaming|play'?n\s*go|nolimit\s+city)\b/i,
  /\b(polymarket|kalshi|draftkings|fanduel|monopoly)\b/i,
  /stake\s+(slate|originals|style)|stake-style|stake\/rainbet|stake\.com/i,
]

describe('core/gameGuides', () => {
  it('covers all 102 games in GAME_CATALOG with 3 rich pillars, valid volatility, paytables, and controls', () => {
    expect(GAME_CATALOG).toHaveLength(102)
    const allGuides = getAllGameGuides()
    expect(allGuides).toHaveLength(102)
    expect(Object.keys(GAME_GUIDES)).toHaveLength(102)

    for (const entry of GAME_CATALOG) {
      const guide = getGameGuide(entry.slug)
      expect(guide.slug).toBe(entry.slug)
      expect(guide.title.trim().length).toBeGreaterThan(0)
      expect(guide.studioSubtitle).toMatch(/^GAMPO\s+/)
      expect(guide.backdropUrl.trim().length).toBeGreaterThan(0)
      expect(guide.accentHex).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(guide.secondaryHex).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(guide.maxWin.trim().length).toBeGreaterThan(0)

      expect([1, 2, 3, 4, 5]).toContain(guide.volatilityLevel)
      expect(VALID_VOLATILITY_LABELS.has(guide.volatilityLabel)).toBe(true)

      expect(guide.pillars).toHaveLength(3)
      for (const pillar of guide.pillars) {
        expect(pillar.title.trim().length).toBeGreaterThan(0)
        expect(pillar.tag.trim().length).toBeGreaterThan(0)
        expect(pillar.description.trim().length).toBeGreaterThan(10)
        expect(pillar.visualUrl.trim().length).toBeGreaterThan(0)
      }
      expect(guide.pillars[2].maxWinHighlight?.trim().length).toBeGreaterThan(0)

      expect(guide.paytableRows.length).toBeGreaterThan(0)
      for (const row of guide.paytableRows) {
        expect(row.label.trim().length).toBeGreaterThan(0)
        expect(row.tiers.length).toBeGreaterThan(0)
        for (const tier of row.tiers) {
          expect(tier.label.trim().length).toBeGreaterThan(0)
          expect(Number.isFinite(tier.multiplier)).toBe(true)
          expect(tier.multiplier).toBeGreaterThan(0)
        }
      }

      expect(guide.controls.length).toBeGreaterThan(0)
      for (const ctrl of guide.controls) {
        expect(ctrl.keys.trim().length).toBeGreaterThan(0)
        expect(ctrl.action.trim().length).toBeGreaterThan(0)
      }
    }
  })

  it('wires all 32 SLOT_TEMPLATES with real backdrops, mascots, expanded wild art, and template paytables', () => {
    const templateIds = Object.keys(SLOT_TEMPLATES) as SlotTemplateId[]
    expect(templateIds).toHaveLength(32)

    for (const templateId of templateIds) {
      const lookupSlug = templateId === 'tome-of-life' ? 'tomeoflife' : templateId
      const template = SLOT_TEMPLATES[templateId]
      const guide = getGameGuide(lookupSlug)

      expect(guide.backdropUrl).toBe(`/assets/games/slots/backdrops/${templateId}.webp`)
      expect(guide.pillars[2].visualUrl).toBe(`/assets/games/slots/mascots/${templateId}.webp`)
      expect(guide.pillars[2].isMascotPortrait).toBe(true)
      expect(guide.pillars[2].maxWinHighlight).toBe(template.maxWin)

      if (template.expandedWildAsset) {
        expect(guide.pillars[1].visualUrl).toBe(template.expandedWildAsset)
      }

      expect(guide.paytableRows).toHaveLength(template.symbols.length)
      const rowIcons = new Set(guide.paytableRows.map((row) => row.iconUrl))
      for (const sym of template.symbols) {
        expect(rowIcons.has(sym.asset)).toBe(true)
      }
    }

    // Alias check for tome-of-life -> tomeoflife
    expect(getGameGuide('tome-of-life')).toEqual(getGameGuide('tomeoflife'))
  })

  it('assigns flagship vignette URLs and anime jewel paytables cleanly', () => {
    const publicDir = resolve(process.cwd(), 'public')
    for (const slug of FLAGSHIP_VIGNETTE_SLUGS) {
      const guide = getGameGuide(slug)
      expect(guide.pillars[0].visualUrl).toBe(`/assets/games/slots/vignettes/${slug}-feature.webp`)
      expect(guide.pillars[0].fallbackVisualUrl?.trim().length).toBeGreaterThan(0)
      expect(
        existsSync(resolve(publicDir, guide.pillars[0].visualUrl.replace(/^\//, ''))),
        `Missing vignette asset on disk: ${guide.pillars[0].visualUrl}`,
      ).toBe(true)
    }

    // Verify every guide's backdrop and pillar visual resolves to an existing asset under public/
    for (const guide of getAllGameGuides()) {
      expect(
        existsSync(resolve(publicDir, guide.backdropUrl.replace(/^\//, ''))),
        `Missing backdrop asset for ${guide.slug}: ${guide.backdropUrl}`,
      ).toBe(true)
      for (const pillar of guide.pillars) {
        expect(
          existsSync(resolve(publicDir, pillar.visualUrl.replace(/^\//, ''))),
          `Missing pillar visual for ${guide.slug}: ${pillar.visualUrl}`,
        ).toBe(true)
      }
    }

    const celestial = getGameGuide('celestial-princess')
    expect(celestial.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/celestial-princess.webp')
    expect(celestial.pillars[2].isMascotPortrait).toBe(true)
    expect(celestial.paytableRows.some((r) => r.iconUrl === '/assets/games/slots/celestial/crown.webp')).toBe(true)
    expect(celestial.paytableRows.some((r) => r.iconUrl === '/assets/games/slots/celestial/mult-heart.webp')).toBe(true)

    const trinity = getGameGuide('moonlight-trinity')
    expect(trinity.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/trinity-ruby.webp')
    expect(trinity.pillars[2].isMascotPortrait).toBe(true)
    expect(trinity.paytableRows.some((r) => r.iconUrl === '/assets/games/slots/trinity/wild-moon.webp')).toBe(true)
    expect(trinity.paytableRows.some((r) => r.iconUrl === '/assets/games/slots/trinity/ruby.webp')).toBe(true)

    const dragon = getGameGuide('dragons-fortune')
    expect(dragon.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/dragons-fortune-feature.webp')
    expect(dragon.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/dragons-fortune.webp')
    expect(dragon.pillars[2].isMascotPortrait).toBe(true)
    expect(dragon.maxWin).toBe('12,000×')

    const bacBo = getGameGuide('bac-bo')
    expect(bacBo.title).toBe('Bac Bo Live')
    expect(bacBo.maxWin).toBe('88×')
    expect(bacBo.studioSubtitle).toBe('GAMPO VIP TABLES')
    expect(bacBo.pillars).toHaveLength(3)
    expect(bacBo.paytableRows.length).toBeGreaterThanOrEqual(4)

    const zeusHades = getGameGuide('zeus-vs-hades')
    expect(zeusHades.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/zeus-vs-hades-feature.webp')
    expect(zeusHades.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/zeus-vs-hades.webp')
    expect(zeusHades.pillars[2].isMascotPortrait).toBe(true)
    expect(zeusHades.maxWin).toBe('15,000×')

    const skyBlimp = getGameGuide('sky-blimp')
    expect(skyBlimp.title).toBe('Sky Blimp Live')
    expect(skyBlimp.maxWin).toBe('50,000×')
    expect(skyBlimp.studioSubtitle).toBe('GAMPO LIVE SHOWS')
    expect(skyBlimp.pillars).toHaveLength(3)
    expect(skyBlimp.pillars[2].visualUrl).toBe('/assets/games/hosts/host-gameshow-win.webp')
    expect(skyBlimp.paytableRows.length).toBeGreaterThanOrEqual(4)

    const kitsune = getGameGuide('cyber-kitsune')
    expect(kitsune.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/cyber-kitsune-feature.webp')
    expect(kitsune.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/cyber-kitsune.webp')
    expect(kitsune.pillars[2].isMascotPortrait).toBe(true)
    expect(kitsune.maxWin).toBe('10,000×')

    const valkyrie = getGameGuide('valkyrie-frost')
    expect(valkyrie.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/valkyrie-frost-feature.webp')
    expect(valkyrie.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/valkyrie-frost.webp')
    expect(valkyrie.pillars[2].isMascotPortrait).toBe(true)
    expect(valkyrie.maxWin).toBe('12,500×')

    const crapsLive = getGameGuide('craps-live')
    expect(crapsLive.title).toBe('Craps Live Underground')
    expect(crapsLive.maxWin).toBe('1,000×')
    expect(crapsLive.studioSubtitle).toBe('GAMPO VIP TABLES')
    expect(crapsLive.pillars[2].visualUrl).toBe('/assets/games/hosts/host-roulette-win.webp')
    expect(crapsLive.paytableRows.length).toBeGreaterThanOrEqual(4)

    const skinRoulette = getGameGuide('skin-roulette')
    expect(skinRoulette.title).toBe('CS2 Skin Roulette X14')
    expect(skinRoulette.maxWin).toBe('14×')
    expect(skinRoulette.studioSubtitle).toBe('GAMPO ORIGINALS')
    expect(skinRoulette.pillars[2].visualUrl).toBe('/assets/games/hosts/host-vault-win.webp')
    expect(skinRoulette.paytableRows.length).toBeGreaterThanOrEqual(3)

    const crimsonEmpress = getGameGuide('crimson-empress')
    expect(crimsonEmpress.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/crimson-empress-feature.webp')
    expect(crimsonEmpress.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/crimson-empress.webp')
    expect(crimsonEmpress.pillars[2].isMascotPortrait).toBe(true)
    expect(crimsonEmpress.maxWin).toBe('10,000×')

    const neonSiren = getGameGuide('neon-siren-2099')
    expect(neonSiren.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/neon-siren-2099-feature.webp')
    expect(neonSiren.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/neon-siren-2099.webp')
    expect(neonSiren.pillars[2].isMascotPortrait).toBe(true)
    expect(neonSiren.maxWin).toBe('15,000×')

    const lightningPlinko = getGameGuide('lightning-plinko')
    expect(lightningPlinko.title).toBe('Lightning Plinko Live')
    expect(lightningPlinko.maxWin).toBe('2,500×')
    expect(lightningPlinko.studioSubtitle).toBe('GAMPO LIVE SHOWS')
    expect(lightningPlinko.pillars[2].visualUrl).toBe('/assets/games/hosts/host-gameshow-win.webp')
    expect(lightningPlinko.paytableRows.length).toBeGreaterThanOrEqual(4)

    const speedBlackjack = getGameGuide('speed-blackjack')
    expect(speedBlackjack.title).toBe('Speed Blackjack VIP')
    expect(speedBlackjack.maxWin).toBe('101×')
    expect(speedBlackjack.studioSubtitle).toBe('GAMPO VIP TABLES')
    expect(speedBlackjack.pillars[2].visualUrl).toBe('/assets/games/hosts/host-blackjack-win.webp')
    expect(speedBlackjack.paytableRows.length).toBeGreaterThanOrEqual(4)

    const astralValkyrie = getGameGuide('astral-valkyrie')
    expect(astralValkyrie.title).toBe('Astral Valkyrie')
    expect(astralValkyrie.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/astral-valkyrie-feature.webp')
    expect(astralValkyrie.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/astral-valkyrie.webp')
    expect(astralValkyrie.pillars[2].isMascotPortrait).toBe(true)
    expect(astralValkyrie.maxWin).toBe('12,500×')

    const sakuraPhantom = getGameGuide('sakura-phantom')
    expect(sakuraPhantom.title).toBe('Sakura Phantom')
    expect(sakuraPhantom.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/sakura-phantom-feature.webp')
    expect(sakuraPhantom.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/sakura-phantom.webp')
    expect(sakuraPhantom.pillars[2].isMascotPortrait).toBe(true)
    expect(sakuraPhantom.maxWin).toBe('15,000×')

    const metroRoll = getGameGuide('metro-roll')
    expect(metroRoll.title).toBe('Metro Roll Live')
    expect(metroRoll.maxWin).toBe('2,500×')
    expect(metroRoll.studioSubtitle).toBe('GAMPO LIVE SHOWS')
    expect(metroRoll.pillars[2].visualUrl).toBe('/assets/games/hosts/host-gameshow-win.webp')
    expect(metroRoll.paytableRows.length).toBeGreaterThanOrEqual(4)

    const caseBattles = getGameGuide('case-battles')
    expect(caseBattles.title).toBe('CS2 Case Battles Arena')
    expect(caseBattles.maxWin).toBe('1,000×')
    expect(caseBattles.studioSubtitle).toBe('GAMPO ORIGINALS')
    expect(caseBattles.pillars[2].visualUrl).toBe('/assets/games/hosts/host-vault-win.webp')
    expect(caseBattles.paytableRows.length).toBeGreaterThanOrEqual(4)

    const prismPop = getGameGuide('prism-pop')
    expect(prismPop.title).toBe('Prism Pop')
    expect(prismPop.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/prism-pop-feature.webp')
    expect(prismPop.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/prism-pop.webp')
    expect(prismPop.pillars[2].isMascotPortrait).toBe(true)
    expect(prismPop.maxWin).toBe('15,000×')

    const obsidianShatter = getGameGuide('obsidian-shatter')
    expect(obsidianShatter.title).toBe('Obsidian Shatter')
    expect(obsidianShatter.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/obsidian-shatter-feature.webp')
    expect(obsidianShatter.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/obsidian-shatter.webp')
    expect(obsidianShatter.pillars[2].isMascotPortrait).toBe(true)
    expect(obsidianShatter.maxWin).toBe('20,000×')

    const skinJackpot = getGameGuide('skin-jackpot')
    expect(skinJackpot.title).toBe('CS2 Skin Jackpot')
    expect(skinJackpot.maxWin).toBe('100×')
    expect(skinJackpot.studioSubtitle).toBe('GAMPO ORIGINALS')
    expect(skinJackpot.pillars[2].visualUrl).toBe('/assets/games/hosts/host-vault-win.webp')
    expect(skinJackpot.paytableRows.length).toBeGreaterThanOrEqual(4)

    const skinCoinflip = getGameGuide('skin-coinflip')
    expect(skinCoinflip.title).toBe('CS2 Skin Coinflip')
    expect(skinCoinflip.maxWin).toBe('2×')
    expect(skinCoinflip.studioSubtitle).toBe('GAMPO ORIGINALS')
    expect(skinCoinflip.pillars[2].visualUrl).toBe('/assets/games/hosts/host-vault-win.webp')
    expect(skinCoinflip.paytableRows.length).toBeGreaterThanOrEqual(3)

    const lightningDice = getGameGuide('lightning-dice')
    expect(lightningDice.title).toBe('Lightning Dice Live')
    expect(lightningDice.maxWin).toBe('1,000×')
    expect(lightningDice.studioSubtitle).toBe('GAMPO LIVE SHOWS')
    expect(lightningDice.pillars[2].visualUrl).toBe('/assets/games/hosts/host-gameshow-win.webp')
    expect(lightningDice.paytableRows.length).toBeGreaterThanOrEqual(4)

    const ultimateHoldem = getGameGuide('ultimate-holdem')
    expect(ultimateHoldem.title).toBe("Ultimate Texas Hold'em")
    expect(ultimateHoldem.maxWin).toBe('500×')
    expect(ultimateHoldem.studioSubtitle).toBe('GAMPO VIP TABLES')
    expect(ultimateHoldem.pillars[2].visualUrl).toBe('/assets/games/hosts/host-poker-win.webp')
    expect(ultimateHoldem.paytableRows.length).toBeGreaterThanOrEqual(4)

    const jadeQipao = getGameGuide('jade-qipao-ways')
    expect(jadeQipao.title).toBe('Jade Qipao Ways')
    expect(jadeQipao.pillars[0].visualUrl).toBe('/assets/games/slots/vignettes/jade-qipao-ways-feature.webp')
    expect(jadeQipao.pillars[2].visualUrl).toBe('/assets/games/slots/mascots/jade-qipao-ways.webp')
    expect(jadeQipao.pillars[2].isMascotPortrait).toBe(true)
    expect(jadeQipao.maxWin).toBe('25,000×')

    const mahjongVip = getGameGuide('mahjong-vip')
    expect(mahjongVip.title).toBe('Mahjong VIP')
    expect(mahjongVip.maxWin).toBe('50×')
    expect(mahjongVip.studioSubtitle).toBe('GAMPO VIP TABLES')
    expect(mahjongVip.pillars[2].visualUrl).toBe('/assets/games/hosts/host-mahjong-win.webp')
    expect(mahjongVip.paytableRows.length).toBeGreaterThanOrEqual(4)

    const baccaratSqueeze = getGameGuide('baccarat-squeeze')
    expect(baccaratSqueeze.title).toBe('VIP Baccarat Squeeze')
    expect(baccaratSqueeze.maxWin).toBe('11×')
    expect(baccaratSqueeze.studioSubtitle).toBe('GAMPO VIP TABLES')
    expect(baccaratSqueeze.pillars[2].visualUrl).toBe('/assets/games/hosts/host-baccarat-win.webp')
    expect(baccaratSqueeze.paytableRows.length).toBeGreaterThanOrEqual(4)

    const threeCardPoker = getGameGuide('three-card-poker')
    expect(threeCardPoker.title).toBe('Three Card Poker')
    expect(threeCardPoker.maxWin).toBe('1,000×')
    expect(threeCardPoker.studioSubtitle).toBe('GAMPO VIP TABLES')
    expect(threeCardPoker.pillars[2].visualUrl).toBe('/assets/games/hosts/host-poker-win.webp')
    expect(threeCardPoker.paytableRows.length).toBeGreaterThanOrEqual(4)

    const derbyLive = getGameGuide('derby-live')
    expect(derbyLive.title).toBe('Cyber Derby Live')
    expect(derbyLive.maxWin).toBe('120×')
    expect(derbyLive.studioSubtitle).toBe('GAMPO LIVE SHOWS')
    expect(derbyLive.pillars[2].visualUrl).toBe('/assets/games/hosts/host-gameshow-win.webp')
    expect(derbyLive.paytableRows.length).toBeGreaterThanOrEqual(4)
  })

  it('enforces strict GamPo brand hygiene with zero third-party casino names across all 102 guides', () => {
    const violations: string[] = []

    for (const guide of getAllGameGuides()) {
      const serialized = JSON.stringify(guide)
      for (const pattern of FORBIDDEN_BRAND_PATTERNS) {
        if (pattern.test(serialized)) {
          violations.push(`${guide.slug} matched ${pattern}`)
        }
      }
    }

    expect(violations).toEqual([])
  })

  it('deterministically recommends 8 related games excluding the current game', () => {
    const first = getRelatedGames('celestial-princess', 8)
    const second = getRelatedGames('celestial-princess', 8)

    expect(first).toHaveLength(8)
    expect(first.map((g) => g.slug)).toEqual(second.map((g) => g.slug))
    expect(first.some((g) => g.slug === 'celestial-princess')).toBe(false)
    expect(new Set(first.map((g) => g.slug)).size).toBe(8)
    // Related slot titles should be prioritized first
    expect(first[0].category).toBe('slots')
  })
})

describe('core/walletStore dismissedIntros', () => {
  beforeEach(() => {
    walletStore.getState().resetDismissedIntros()
  })

  it('tracks dismissed intros per game slug and resets cleanly', () => {
    expect(walletStore.getState().dismissedIntros).toEqual([])

    walletStore.getState().setIntroDismissed('celestial-princess', true)
    walletStore.getState().setIntroDismissed('celestial-princess', true)
    walletStore.getState().setIntroDismissed('pulse-markets', true)

    expect(walletStore.getState().dismissedIntros).toEqual([
      'celestial-princess',
      'pulse-markets',
    ])

    walletStore.getState().setIntroDismissed('celestial-princess', false)
    expect(walletStore.getState().dismissedIntros).toEqual(['pulse-markets'])

    walletStore.getState().resetDismissedIntros()
    expect(walletStore.getState().dismissedIntros).toEqual([])
  })
})
