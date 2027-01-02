/// <reference types="node" />
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nextRoll, rotateSeeds } from '../rng'
import {
  allowsStickyWildBonusMode,
  chooseBookSpecialSymbol,
  createSlotGrid,
  evaluateSlot,
  parseSlotMaxWin,
  rollHoldAndWinRespin,
  spinSlot,
  type HoldAndWinCoin,
  type SlotGrid,
} from '../../engines/slot/slotMath'
import {
  SLOT_TEMPLATES,
  STANDALONE_SLOT_IDS,
  type SlotAmbientParticle,
  type SlotCabinetTheme,
  type SlotSignatureMechanic,
  type SlotTemplateId,
} from '../../engines/slot/slotTemplates'

const PUBLIC_DIR = resolve(process.cwd(), 'public')

describe('engines/slot/slotMath', () => {
  const templateIds = Object.keys(SLOT_TEMPLATES) as SlotTemplateId[]

  it('registers all 31 standalone slot templates plus Tome of Life (32 total)', () => {
    expect(STANDALONE_SLOT_IDS).toHaveLength(31)
    expect(templateIds).toHaveLength(32)
    for (const id of STANDALONE_SLOT_IDS) {
      expect(SLOT_TEMPLATES[id]).toBeDefined()
    }
    expect(SLOT_TEMPLATES['tome-of-life']).toBeDefined()
    expect(SLOT_TEMPLATES['zeus-vs-hades'].supportsRealmToggle).toBe(true)
    expect(SLOT_TEMPLATES['zeus-vs-hades'].altBackdropAsset).toBe(
      '/assets/games/slots/backdrops/zeus-vs-hades-hades.webp',
    )
    expect(SLOT_TEMPLATES['zeus-vs-hades'].altMascotAsset).toBe(
      '/assets/games/slots/mascots/zeus-vs-hades-hades.webp',
    )
    expect(SLOT_TEMPLATES['cyber-kitsune'].uniqueTwist).toBe('kitsune-nine-tail-slash')
    expect(SLOT_TEMPLATES['valkyrie-frost'].uniqueTwist).toBe('frost-walking-vault')
    expect(SLOT_TEMPLATES['astral-valkyrie'].uniqueTwist).toBe('astral-eclipse-frames')
    expect(SLOT_TEMPLATES['sakura-phantom'].uniqueTwist).toBe('sakura-blood-moon-xways')
    expect(SLOT_TEMPLATES['prism-pop'].signatureMechanic).toBe('cluster-jumping-wilds')
    expect(SLOT_TEMPLATES['prism-pop'].uniqueTwist).toBe('prism-jumping-clusters')
    expect(SLOT_TEMPLATES['obsidian-shatter'].signatureMechanic).toBe('xbomb-row-shatter')
    expect(SLOT_TEMPLATES['obsidian-shatter'].uniqueTwist).toBe('obsidian-row-shatter')
    expect(SLOT_TEMPLATES['jade-qipao-ways'].signatureMechanic).toBe('gold-plated-ways')
    expect(SLOT_TEMPLATES['jade-qipao-ways'].uniqueTwist).toBe('jade-qipao-gold-ways')
    expect(SLOT_TEMPLATES['jade-qipao-ways'].maxWin).toBe('25,000×')
  })

  it('validates every symbol sprite URL across all 32 slot templates exists on disk with zero atlas strips and zero rankPrefix overrides', () => {
    const atlasStripPattern = /\/slot-rank-[^/]+(?<!-(?:A|K|Q|J|10))\.webp$/
    let totalSymbolsChecked = 0

    for (const templateId of templateIds) {
      const template = SLOT_TEMPLATES[templateId]
      expect((template as { rankPrefix?: string }).rankPrefix).toBeUndefined()
      expect(template.symbols.length).toBeGreaterThanOrEqual(12)
      for (const sym of template.symbols) {
        totalSymbolsChecked += 1
        expect(atlasStripPattern.test(sym.asset), `Atlas strip URL detected: ${sym.asset}`).toBe(false)
        const diskPath = resolve(PUBLIC_DIR, sym.asset.replace(/^\//, ''))
        expect(existsSync(diskPath), `Missing sprite on disk for ${templateId}/${sym.id}: ${sym.asset}`).toBe(true)
      }
      if (templateId !== 'tome-of-life') {
        for (const rankLabel of ['A', 'K', 'Q', 'J', '10'] as const) {
          const rankSym = template.symbols.find((s) => s.label === rankLabel)
          expect(rankSym?.asset, `${templateId} must use dedicated ${rankLabel} rank WebP`).toMatch(
            new RegExp(`/slot-rank-${templateId}-${rankLabel}\\.webp$`),
          )
        }
      }
    }

    expect(totalSymbolsChecked).toBe(32 * 12)
  })

  it('maintains spin invariants across all 21 slot templates', () => {
    for (const templateId of templateIds) {
      const template = SLOT_TEMPLATES[templateId]
      for (let i = 0; i < 8; i += 1) {
        const result = spinSlot(templateId, 10)
        expect(result.stake).toBe(10)
        expect(result.grid).toHaveLength(template.reels)
        for (const reel of result.grid) {
          expect(reel).toHaveLength(template.rows)
        }
        expect(result.totalPayout).toBeGreaterThanOrEqual(0)
        expect(Number.isFinite(result.totalPayout)).toBe(true)
        expect(result.multiplier).toBeGreaterThanOrEqual(template.multiplier)
        expect(result.multiplier).toBeLessThanOrEqual(template.multiplier * 5.5)
        expect(result.fairness.nonce).toBeGreaterThan(0)
        expect(result.mechanicFamily).toBe(template.mechanicFamily)
      }
    }
  })

  it('evaluates 5-of-a-kind payline and wild substitution accurately', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const wild = template.symbols.find((s) => s.kind === 'wild')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const jack = template.symbols.find((s) => s.label === 'J')!

    const grid: SlotGrid = [
      [ten.id, ace.id, jack.id],
      [jack.id, wild.id, ten.id],
      [ten.id, ace.id, jack.id],
      [jack.id, ace.id, ten.id],
      [ten.id, ace.id, jack.id],
    ]

    const evaluation = evaluateSlot('vault-rush', grid, 20)
    expect(evaluation.wins.length).toBeGreaterThanOrEqual(1)
    expect(evaluation.wins[0]).toMatchObject({
      line: 0,
      symbolId: ace.id,
      count: 5,
      amount: 20 * ace.payouts[5],
    })
    expect(evaluation.totalPayout).toBe(20 * ace.payouts[5] * evaluation.multiplier)
  })

  it('handles scatters, free spins, bonus triggers, and caps multiplier symbols', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const scatter = template.symbols.find((s) => s.kind === 'scatter')!
    const bonus = template.symbols.find((s) => s.kind === 'bonus')!
    const mult = template.symbols.find((s) => s.kind === 'multiplier')!
    const ten = template.symbols.find((s) => s.label === '10')!

    const grid: SlotGrid = [
      [scatter.id, bonus.id, mult.id],
      [scatter.id, bonus.id, mult.id],
      [scatter.id, bonus.id, mult.id],
      [scatter.id, ten.id, mult.id],
      [ten.id, ten.id, mult.id],
    ]

    const evaluation = evaluateSlot('vault-rush', grid, 10)
    expect(evaluation.scatterCount).toBe(4)
    expect(evaluation.freeSpinsAwarded).toBe(template.freeSpinCount + 2)
    expect(evaluation.bonusTriggered).toBe(true)
    expect(evaluation.multiplier).toBe(template.multiplier * 5.5)
    expect(evaluation.totalPayout).toBeGreaterThan(0)
  })

  it('evaluates Megaways variable reel heights, waysToWin, and cascades on phoenix-megaways', () => {
    const template = SLOT_TEMPLATES['phoenix-megaways']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const king = template.symbols.find((s) => s.label === 'K')!
    const reelHeights = [3, 4, 3, 2, 5, 4]
    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => (col < 4 && row < 2 ? ace.id : king.id)),
    )

    const evalRes = evaluateSlot('phoenix-megaways', grid, 10, undefined, { reelHeights })
    expect(evalRes.mechanicFamily).toBe('megaways')
    expect(evalRes.waysToWin).toBe(3 * 4 * 3 * 2 * 5 * 4)
    expect(evalRes.wins.length).toBeGreaterThan(0)
    expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
    expect(evalRes.totalPayout).toBeGreaterThan(0)

    const rolled = createSlotGrid('phoenix-megaways')
    expect(rolled.reelHeights).toHaveLength(6)
    for (const h of rolled.reelHeights) {
      expect(h).toBeGreaterThanOrEqual(template.minRows!)
      expect(h).toBeLessThanOrEqual(template.maxRows!)
    }
  })

  it('transforms mystery bonus symbols into matching hero symbols on mansion-megaways', () => {
    const template = SLOT_TEMPLATES['mansion-megaways']
    const bonus = template.symbols.find((s) => s.kind === 'bonus')!
    const hero = template.symbols.find((s) => s.id.endsWith('-hero'))!
    const ten = template.symbols.find((s) => s.label === '10')!
    const reelHeights = [3, 3, 3, 3, 3, 3]
    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => (col < 4 && row === 0 ? bonus.id : ten.id)),
    )

    const evalRes = evaluateSlot('mansion-megaways', grid, 10, undefined, { reelHeights })
    expect(evalRes.mechanicFamily).toBe('megaways')
    expect(evalRes.wins.some((w) => w.symbolId === hero.id && w.count >= 4)).toBe(true)
    expect(evalRes.totalPayout).toBeGreaterThan(0)
  })

  it('evaluates Tumble pay-anywhere cluster grids with cascading steps on gates-ascent and gummy-drops', () => {
    for (const id of ['gates-ascent', 'gummy-drops'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const ten = template.symbols.find((s) => s.label === '10')!
      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => (col < 3 && row < 3 ? ace.id : ten.id)),
      )

      const evalRes = evaluateSlot(id, grid, 10)
      expect(evalRes.mechanicFamily).toBe('tumble')
      expect(evalRes.wins.some((w) => w.symbolId === ace.id && w.count >= 8)).toBe(true)
      expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
      expect(evalRes.cascadeMultiplier).toBeGreaterThanOrEqual(1)
      expect(evalRes.totalPayout).toBeGreaterThan(0)
    }
  })

  it('evaluates 5x4 tumble cascade slots with threshold >= 6 clusters', () => {
    for (const id of ['bassline-bonus', 'mummy-cascade', 'coop-cluck', 'forge-anvil'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const ten = template.symbols.find((s) => s.label === '10')!
      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => (col < 3 && row < 2 ? ace.id : ten.id)),
      )
      const evalRes = evaluateSlot(id, grid, 10)
      expect(evalRes.mechanicFamily).toBe('tumble')
      expect(evalRes.wins.some((w) => w.symbolId === ace.id && w.count >= 6)).toBe(true)
      expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
      expect(evalRes.totalPayout).toBeGreaterThan(0)
    }
  })

  it('expands full wild reels and applies duel multipliers for expanding-wilds templates', () => {
    const template = SLOT_TEMPLATES['wanted-revelation']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const wild = template.symbols.find((s) => s.kind === 'wild')!
    const jack = template.symbols.find((s) => s.label === 'J')!

    const grid: SlotGrid = [
      [ace.id, ace.id, ace.id, jack.id, jack.id],
      [jack.id, wild.id, jack.id, jack.id, jack.id],
      [ace.id, ace.id, ace.id, jack.id, jack.id],
      [jack.id, jack.id, ace.id, jack.id, jack.id],
      [jack.id, jack.id, jack.id, jack.id, jack.id],
    ]

    const evalRes = evaluateSlot('wanted-revelation', grid, 10)
    expect(evalRes.mechanicFamily).toBe('expanding-wilds')
    expect(evalRes.expandedWildReels).toEqual([1])
    expect(evalRes.duelMultipliers).toHaveLength(1)
    expect(evalRes.duelMultipliers[0].column).toBe(1)
    expect(evalRes.duelMultipliers[0].value).toBeGreaterThanOrEqual(2)
    expect(evalRes.totalPayout).toBeGreaterThan(0)

    const stickyRoll = createSlotGrid('wanted-revelation', {
      stickyWildReels: [2],
      guaranteedScatters: 3,
    })
    expect(
      stickyRoll.symbols[2].every(
        (id) => id === wild.id || id === template.symbols.find((s) => s.kind === 'scatter')!.id,
      ),
    ).toBe(true)
    const scatterEval = evaluateSlot('wanted-revelation', stickyRoll.symbols, 10)
    expect(scatterEval.scatterCount).toBeGreaterThanOrEqual(3)
    expect(scatterEval.freeSpinsAwarded).toBeGreaterThanOrEqual(template.freeSpinCount)
  })

  it('expands wild columns across all expanding-wilds titles including blue-samurai and iron-fist', () => {
    for (const id of ['blue-samurai', 'dust-rail', 'storm-banner', 'ghostblade-strike', 'iron-fist', 'miko-spirit'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const wild = template.symbols.find((s) => s.kind === 'wild')!
      const ten = template.symbols.find((s) => s.label === '10')!

      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => {
          if (col === 1 && row === 2) return wild.id
          if (col === 2 && row === 0) return wild.id
          return row === 1 && col <= 3 ? ace.id : ten.id
        }),
      )

      const evalRes = evaluateSlot(id, grid, 10)
      expect(evalRes.expandedWildReels).toEqual([1, 2])
      expect(evalRes.duelMultipliers).toHaveLength(2)
      expect(evalRes.totalPayout).toBeGreaterThan(0)
    }
  })

  it('collects money/vault values across all collector templates when Wild or 3+ Bonus land', () => {
    for (const id of ['vault-rush', 'river-catcher', 'bass-bayou'] as const) {
      const template = SLOT_TEMPLATES[id]
      const bonus = template.symbols.find((s) => s.kind === 'bonus')!
      const wild = template.symbols.find((s) => s.kind === 'wild')!
      const ten = template.symbols.find((s) => s.label === '10')!
      const jack = template.symbols.find((s) => s.label === 'J')!

      const gridWithWild: SlotGrid = [
        [bonus.id, ten.id, jack.id],
        [jack.id, wild.id, ten.id],
        [ten.id, bonus.id, jack.id],
        [jack.id, ten.id, ten.id],
        [ten.id, jack.id, ten.id],
      ]
      const withWildRes = evaluateSlot(id, gridWithWild, 10)
      expect(withWildRes.mechanicFamily).toBe('collector')
      expect(withWildRes.collectedValues).toHaveLength(2)
      expect(withWildRes.collectorTotal).toBeGreaterThan(0)
      expect(withWildRes.totalPayout).toBeGreaterThanOrEqual(withWildRes.collectorTotal)

      const gridNoCollector: SlotGrid = [
        [bonus.id, ten.id, jack.id],
        [jack.id, ten.id, ten.id],
        [ten.id, jack.id, jack.id],
        [jack.id, ten.id, ten.id],
        [ten.id, jack.id, ten.id],
      ]
      const noCollectorRes = evaluateSlot(id, gridNoCollector, 10)
      expect(noCollectorRes.collectedValues).toHaveLength(1)
      expect(noCollectorRes.collectorTotal).toBe(0)
    }
  })

  it('computes scatter anticipationReels for columns following 2 landed scatters', () => {
    const template = SLOT_TEMPLATES['scarab-spin']
    const scatter = template.symbols.find((s) => s.kind === 'scatter')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = [
      [scatter.id, ten.id, ten.id],
      [ten.id, scatter.id, ten.id],
      [ten.id, ten.id, ten.id],
      [ten.id, ten.id, ten.id],
      [ten.id, ten.id, ten.id],
    ]
    const evalRes = evaluateSlot('scarab-spin', grid, 10, undefined, {
      secondChanceRescue: false,
    })
    expect(evalRes.scatterCount).toBe(2)
    expect(evalRes.anticipationReels).toEqual([2, 3, 4])
  })

  it('evaluates tome-of-life 5x3 template with persistent multiplier scaling', () => {
    const template = SLOT_TEMPLATES['tome-of-life']
    expect(template.reels).toBe(5)
    expect(template.rows).toBe(3)
    const ace = template.symbols.find((s) => s.label === 'A')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = [
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
    ]
    const baseEval = evaluateSlot('tome-of-life', grid, 10, undefined, { persistentMultiplier: 1 })
    const boostedEval = evaluateSlot('tome-of-life', grid, 10, undefined, { persistentMultiplier: 3 })
    expect(boostedEval.totalPayout).toBeCloseTo(baseEval.totalPayout * 3, 5)
    expect(boostedEval.effectiveMultiplier).toBe(baseEval.effectiveMultiplier * 3)
  })

  it('returns zero payout on a non-winning grid', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const [a, k, q, j, ten] = template.symbols
    const grid: SlotGrid = [
      [a.id, k.id, q.id],
      [j.id, ten.id, a.id],
      [k.id, q.id, j.id],
      [ten.id, a.id, k.id],
      [q.id, j.id, ten.id],
    ]

    const evaluation = evaluateSlot('vault-rush', grid, 15)
    expect(evaluation.wins).toEqual([])
    expect(evaluation.scatterCount).toBe(0)
    expect(evaluation.freeSpinsAwarded).toBe(0)
    expect(evaluation.bonusTriggered).toBe(false)
    expect(evaluation.totalPayout).toBe(0)
  })

  it('maps all 21 templates to bespoke signatureMechanic, cabinetTheme, ambientParticle, and 3 featureBuyTiers', () => {
    const validMechanics = new Set<SlotSignatureMechanic>([
      'hold-and-win',
      'collector-trail',
      'duel-vs',
      'orb-accumulator',
      'multiplier-spots',
      'katana-xsplit',
      'xnudge-express',
      'roaming-lanterns',
      'thunder-sync',
      'charge-meter',
      'book-expand',
      'megaways-tracker',
      'vegas-wheel',
      'sandstorm-chain',
      'cluster-jumping-wilds',
      'xbomb-row-shatter',
      'gold-plated-ways',
    ])
    const validThemes = new Set<SlotCabinetTheme>([
      'vault-steel',
      'bayou-dock',
      'western-saloon',
      'olympus-marble',
      'rock-equalizer',
      'egypt-sandstone',
      'vegas-chrome',
      'cyber-katana',
      'phoenix-flame',
      'gothic-manor',
      'iron-arena',
      'arcade-coop',
      'dojo-torii',
      'forge-ember',
      'candy-cloud',
      'arcane-tome',
    ])
    const validParticles = new Set<SlotAmbientParticle>([
      'gold-dust',
      'bubbles',
      'embers',
      'lightning-rain',
      'equalizer-bars',
      'sandstorm',
      'neon-grid',
      'petals',
      'candy-sparkles',
      'feathers',
      'arcane-runes',
      'snow-sparks',
    ])

    const expectedMap: Record<SlotTemplateId, [SlotSignatureMechanic, SlotCabinetTheme, SlotAmbientParticle]> = {
      'vault-rush': ['hold-and-win', 'vault-steel', 'gold-dust'],
      'river-catcher': ['collector-trail', 'bayou-dock', 'bubbles'],
      'bass-bayou': ['collector-trail', 'bayou-dock', 'bubbles'],
      'wanted-revelation': ['duel-vs', 'western-saloon', 'gold-dust'],
      'iron-fist': ['duel-vs', 'iron-arena', 'embers'],
      'gates-ascent': ['orb-accumulator', 'olympus-marble', 'lightning-rain'],
      'gummy-drops': ['multiplier-spots', 'candy-cloud', 'candy-sparkles'],
      'coop-cluck': ['multiplier-spots', 'arcade-coop', 'feathers'],
      'blue-samurai': ['katana-xsplit', 'cyber-katana', 'snow-sparks'],
      'ghostblade-strike': ['katana-xsplit', 'cyber-katana', 'snow-sparks'],
      'dust-rail': ['xnudge-express', 'western-saloon', 'embers'],
      'miko-spirit': ['roaming-lanterns', 'dojo-torii', 'petals'],
      'storm-banner': ['thunder-sync', 'olympus-marble', 'lightning-rain'],
      'forge-anvil': ['charge-meter', 'forge-ember', 'embers'],
      'bassline-bonus': ['charge-meter', 'rock-equalizer', 'equalizer-bars'],
      'scarab-spin': ['book-expand', 'egypt-sandstone', 'sandstorm'],
      'tome-of-life': ['book-expand', 'arcane-tome', 'arcane-runes'],
      'phoenix-megaways': ['megaways-tracker', 'phoenix-flame', 'embers'],
      'mansion-megaways': ['megaways-tracker', 'gothic-manor', 'arcane-runes'],
      bars: ['vegas-wheel', 'vegas-chrome', 'neon-grid'],
      'mummy-cascade': ['sandstorm-chain', 'egypt-sandstone', 'sandstorm'],
      'dragons-fortune': ['hold-and-win', 'phoenix-flame', 'gold-dust'],
      'zeus-vs-hades': ['duel-vs', 'olympus-marble', 'lightning-rain'],
      'cyber-kitsune': ['katana-xsplit', 'cyber-katana', 'neon-grid'],
      'valkyrie-frost': ['roaming-lanterns', 'olympus-marble', 'snow-sparks'],
      'crimson-empress': ['hold-and-win', 'phoenix-flame', 'gold-dust'],
      'neon-siren-2099': ['megaways-tracker', 'cyber-katana', 'neon-grid'],
      'astral-valkyrie': ['roaming-lanterns', 'olympus-marble', 'gold-dust'],
      'sakura-phantom': ['megaways-tracker', 'dojo-torii', 'petals'],
      'prism-pop': ['cluster-jumping-wilds', 'candy-cloud', 'candy-sparkles'],
      'obsidian-shatter': ['xbomb-row-shatter', 'forge-ember', 'embers'],
      'jade-qipao-ways': ['gold-plated-ways', 'dojo-torii', 'gold-dust'],
    }

    for (const id of templateIds) {
      const tpl = SLOT_TEMPLATES[id]
      const [expMech, expTheme, expParticle] = expectedMap[id]
      expect(validMechanics.has(tpl.signatureMechanic)).toBe(true)
      expect(validThemes.has(tpl.cabinetTheme)).toBe(true)
      expect(validParticles.has(tpl.ambientParticle)).toBe(true)
      expect(tpl.signatureMechanic).toBe(expMech)
      expect(tpl.cabinetTheme).toBe(expTheme)
      expect(tpl.ambientParticle).toBe(expParticle)
      expect(tpl.mechanicBadge.length).toBeGreaterThan(3)
      expect(tpl.mechanicDescription.length).toBeGreaterThan(15)
      expect(tpl.featureBuyTiers).toHaveLength(3)
      expect(tpl.featureBuyTiers.map((t) => t.id)).toEqual(['boost', 'standard', 'super'])
      for (const tier of tpl.featureBuyTiers) {
        expect(tier.costMultiplier).toBeGreaterThan(1)
        expect(tier.badge.length).toBeGreaterThan(0)
      }
    }
  })

  it('triggers Hold & Win on vault-rush and runs rollHoldAndWinRespin with 3-respin reset and special modifiers', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const bonus = template.symbols.find((s) => s.kind === 'bonus')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = [
      [bonus.id, ten.id, ten.id],
      [ten.id, bonus.id, ten.id],
      [ten.id, ten.id, bonus.id],
      [ten.id, ten.id, ten.id],
      [ten.id, ten.id, ten.id],
    ]

    const evalRes = evaluateSlot('vault-rush', grid, 10, undefined, { featureTier: 'super' })
    expect(evalRes.signatureMechanic).toBe('hold-and-win')
    expect(evalRes.holdAndWin?.triggered).toBe(true)
    expect(evalRes.holdAndWin?.respinsLeft).toBe(3)
    expect(evalRes.holdAndWin?.lockedCoins).toHaveLength(3)
    expect(evalRes.holdAndWin?.lockedCoins[0].modifier).toBe('collector')
    expect(evalRes.holdAndWin?.totalValue).toBeGreaterThan(0)

    // Simulate multiple Hold & Win respin rounds to exercise reset, decrement, completion, and modifiers
    const seenModifiers = new Set<string>()
    let sawReset = false
    let sawDecrement = false
    let sawFinished = false

    for (let run = 0; run < 40; run += 1) {
      let coins: HoldAndWinCoin[] = [
        { col: 0, row: 0, value: 5, modifier: 'coin' },
        { col: 1, row: 1, value: 10, modifier: 'coin' },
        { col: 2, row: 2, value: 5, modifier: 'coin' },
      ]
      let respinsLeft = 3
      let safety = 0
      while (respinsLeft > 0 && safety < 25) {
        safety += 1
        const prevLeft = respinsLeft
        const step = rollHoldAndWinRespin('vault-rush', 10, coins, respinsLeft, `hw-test-${run}-${safety}`)
        for (const nc of step.newCoins) seenModifiers.add(nc.modifier)
        if (step.newCoins.length > 0 && !step.finished) {
          expect(step.respinsLeft).toBe(3)
          sawReset = true
        } else if (step.newCoins.length === 0) {
          expect(step.respinsLeft).toBe(prevLeft - 1)
          sawDecrement = true
        }
        expect(step.totalValue).toBe(step.lockedCoins.reduce((sum, c) => sum + c.value * 10, 0))
        coins = step.lockedCoins
        respinsLeft = step.respinsLeft
        if (step.finished) {
          sawFinished = true
          break
        }
      }
    }

    expect(sawReset).toBe(true)
    expect(sawDecrement).toBe(true)
    expect(sawFinished).toBe(true)
    expect(seenModifiers.has('coin')).toBe(true)
    expect(seenModifiers.has('collector')).toBe(true)
    expect(seenModifiers.has('doubler')).toBe(true)
    expect(seenModifiers.has('payer')).toBe(true)
  })

  it('selects regular Book special symbols and awards non-adjacent expanded reel scatter payouts', () => {
    for (const id of ['scarab-spin', 'tome-of-life'] as const) {
      const template = SLOT_TEMPLATES[id]
      const chosenId = chooseBookSpecialSymbol(id, `book-pick-${id}`)
      const chosenSym = template.symbols.find((s) => s.id === chosenId)
      expect(chosenSym).toBeDefined()
      expect(chosenSym?.kind).toBe('regular')

      const hero = template.symbols.find((s) => s.id.endsWith('-hero'))!
      const ten = template.symbols.find((s) => s.label === '10')!
      // Non-adjacent reels 0, 2, 4 carry hero symbol
      const grid: SlotGrid = [
        [hero.id, ten.id, ten.id],
        [ten.id, ten.id, ten.id],
        [ten.id, hero.id, ten.id],
        [ten.id, ten.id, ten.id],
        [ten.id, ten.id, hero.id],
      ]
      const evalRes = evaluateSlot(id, grid, 10, undefined, {
        freeSpin: true,
        bookSpecialSymbolId: hero.id,
      })
      expect(evalRes.signatureMechanic).toBe('book-expand')
      expect(evalRes.bookSpecialSymbolId).toBe(hero.id)
      expect(evalRes.bookExpandedReels).toEqual([0, 2, 4])
      expect(evalRes.bookScatterPayout).toBe(10 * hero.payouts[3] * 5)
      expect(evalRes.totalPayout).toBeGreaterThanOrEqual(evalRes.bookScatterPayout!)
    }
  })

  it('runs VS duelShowdowns on wanted-revelation and iron-fist with consistent winning multipliers', () => {
    for (const id of ['wanted-revelation', 'iron-fist'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const wild = template.symbols.find((s) => s.kind === 'wild')!
      const jack = template.symbols.find((s) => s.label === 'J')!

      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => {
          if (col === 1 && row === 1) return wild.id
          if (col === 3 && row === 2) return wild.id
          return row === 1 ? ace.id : jack.id
        }),
      )

      const evalRes = evaluateSlot(id, grid, 10, undefined, { featureTier: 'super' })
      expect(evalRes.signatureMechanic).toBe('duel-vs')
      expect(evalRes.duelShowdowns).toHaveLength(2)
      for (let i = 0; i < evalRes.duelShowdowns!.length; i += 1) {
        const duel = evalRes.duelShowdowns![i]
        expect(duel.fighterLeft.length).toBeGreaterThan(0)
        expect(duel.fighterRight.length).toBeGreaterThan(0)
        expect(duel.winningMult).toBe(duel.winnerSide === 'left' ? duel.leftMult : duel.rightMult)
        expect(duel.winningMult).toBeGreaterThanOrEqual(5)
        expect(evalRes.duelMultipliers[i]).toEqual({ column: duel.column, value: duel.winningMult })
      }
    }
  })

  it('marks and doubles multiplierSpots 2x -> 4x -> 8x -> 128x across tumbles and sticky free spins', () => {
    const template = SLOT_TEMPLATES['gummy-drops']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => (col < 3 && row < 3 ? ace.id : ten.id)),
    )

    // First spin marks 9 ace cells at 2x
    const spin1 = evaluateSlot('gummy-drops', grid, 10, undefined, { allowCascades: false })
    expect(spin1.signatureMechanic).toBe('multiplier-spots')
    expect(spin1.multiplierSpots?.['0:0']).toBe(2)
    expect(spin1.multiplierSpots?.['2:2']).toBe(2)

    // Second spin passing previousSpots doubles them to 4x and boosts payout
    const spin2 = evaluateSlot('gummy-drops', grid, 10, undefined, {
      allowCascades: false,
      previousSpots: spin1.multiplierSpots,
    })
    expect(spin2.multiplierSpots?.['0:0']).toBe(4)
    expect(spin2.totalPayout).toBeGreaterThan(spin1.totalPayout)

    // Verify 128x cap when already at 64x and 128x
    const capped = evaluateSlot('gummy-drops', grid, 10, undefined, {
      allowCascades: false,
      previousSpots: { '0:0': 64, '0:1': 128 },
    })
    expect(capped.multiplierSpots?.['0:0']).toBe(128)
    expect(capped.multiplierSpots?.['0:1']).toBe(128)

    // Verify super tier seeds 4x center spots on coop-cluck (only A cluster wins, so 3:2 stays 4x and 1:1 doubles to 8x)
    const coopSyms = SLOT_TEMPLATES['coop-cluck'].symbols
    const coopNonAce = [coopSyms[1].id, coopSyms[2].id, coopSyms[3].id, coopSyms[4].id]
    const coopSuper = evaluateSlot(
      'coop-cluck',
      Array.from({ length: 5 }, (_, c) =>
        Array.from({ length: 4 }, (_, r) =>
          c < 3 && r < 2 ? coopSyms[0].id : coopNonAce[(c * 4 + r) % coopNonAce.length],
        ),
      ),
      10,
      undefined,
      { allowCascades: false, featureTier: 'super' },
    )
    expect(coopSuper.multiplierSpots?.['3:2']).toBe(4)
    expect(coopSuper.multiplierSpots?.['1:1']).toBe(8) // seeded 4x then hit & doubled to 8x
  })

  it('collects Zeus multiplierOrbs and accumulates globalOrbMultiplier on gates-ascent', () => {
    const template = SLOT_TEMPLATES['gates-ascent']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const mult = template.symbols.find((s) => s.kind === 'multiplier')!
    const ten = template.symbols.find((s) => s.label === '10')!

    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => {
        if (col === 5 && (row === 0 || row === 1)) return mult.id
        return col < 3 && row < 3 ? ace.id : ten.id
      }),
    )

    const evalRes = evaluateSlot('gates-ascent', grid, 10, undefined, {
      allowCascades: false,
      freeSpin: true,
      previousGlobalOrbMult: 10,
    })
    expect(evalRes.signatureMechanic).toBe('orb-accumulator')
    expect(evalRes.multiplierOrbs).toHaveLength(2)
    const orbSum = evalRes.multiplierOrbs!.reduce((s, o) => s + o.value, 0)
    expect(orbSum).toBeGreaterThanOrEqual(4)
    for (const orb of evalRes.multiplierOrbs!) {
      expect(orb.color).toMatch(/^#[0-9a-f]{6}$/i)
    }
    expect(evalRes.globalOrbMultiplier).toBe(10 + orbSum)
    expect(evalRes.effectiveMultiplier).toBeGreaterThanOrEqual(Math.min(500, 10 + orbSum))
  })

  it('advances collectorTrail stages (2x / 3x / 10x) and retriggers +10 free spins on river-catcher and bass-bayou', () => {
    const template = SLOT_TEMPLATES['river-catcher']
    const bonus = template.symbols.find((s) => s.kind === 'bonus')!
    const wild = template.symbols.find((s) => s.kind === 'wild')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const jack = template.symbols.find((s) => s.label === 'J')!

    const grid: SlotGrid = [
      [bonus.id, ten.id, jack.id],
      [jack.id, wild.id, ten.id],
      [ten.id, bonus.id, jack.id],
      [jack.id, ten.id, ten.id],
      [ten.id, jack.id, ten.id],
    ]

    // Crossing step 3 -> 4 unlocks Stage 1 (2x) and +10 retriggered spins
    const stage1 = evaluateSlot('river-catcher', grid, 10, undefined, {
      freeSpin: true,
      previousTrailStep: 3,
    })
    expect(stage1.signatureMechanic).toBe('collector-trail')
    expect(stage1.collectorTrail).toMatchObject({
      fishermanHits: 1,
      trailStep: 4,
      stageLevel: 1,
      stageMultiplier: 2,
      retriggeredSpins: 10,
    })
    expect(stage1.freeSpinsAwarded).toBe(10)

    // Crossing step 11 -> 12 unlocks Stage 3 (10x) and +10 retriggered spins
    const stage3 = evaluateSlot('bass-bayou', [
      [SLOT_TEMPLATES['bass-bayou'].symbols.find((s) => s.kind === 'bonus')!.id, SLOT_TEMPLATES['bass-bayou'].symbols[4].id, SLOT_TEMPLATES['bass-bayou'].symbols[3].id],
      [SLOT_TEMPLATES['bass-bayou'].symbols[3].id, SLOT_TEMPLATES['bass-bayou'].symbols.find((s) => s.kind === 'wild')!.id, SLOT_TEMPLATES['bass-bayou'].symbols[4].id],
      [SLOT_TEMPLATES['bass-bayou'].symbols[4].id, SLOT_TEMPLATES['bass-bayou'].symbols[3].id, SLOT_TEMPLATES['bass-bayou'].symbols[4].id],
      [SLOT_TEMPLATES['bass-bayou'].symbols[3].id, SLOT_TEMPLATES['bass-bayou'].symbols[4].id, SLOT_TEMPLATES['bass-bayou'].symbols[4].id],
      [SLOT_TEMPLATES['bass-bayou'].symbols[4].id, SLOT_TEMPLATES['bass-bayou'].symbols[3].id, SLOT_TEMPLATES['bass-bayou'].symbols[4].id],
    ], 10, undefined, {
      freeSpin: true,
      previousTrailStep: 11,
    })
    expect(stage3.collectorTrail?.stageLevel).toBe(3)
    expect(stage3.collectorTrail?.stageMultiplier).toBe(10)
    expect(stage3.collectorTrail?.retriggeredSpins).toBe(10)
  })

  it('produces Katana splitCells (2x / 4x) on blue-samurai and ghostblade-strike', () => {
    for (const id of ['blue-samurai', 'ghostblade-strike'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const wild = template.symbols.find((s) => s.kind === 'wild')!
      const ten = template.symbols.find((s) => s.label === '10')!

      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => {
          if (col === 1 && row === 1) return wild.id
          if (col === 2 && row === 1) return wild.id
          return row === 1 ? ace.id : ten.id
        }),
      )

      const evalRes = evaluateSlot(id, grid, 10)
      expect(evalRes.signatureMechanic).toBe('katana-xsplit')
      expect(evalRes.splitCells!.length).toBeGreaterThanOrEqual(3)
      // Overlap at (1,1) and (2,1) upgrades splitFactor to 4
      expect(evalRes.splitCells!.some((sc) => sc.splitFactor === 4)).toBe(true)
      expect(evalRes.splitCells!.some((sc) => sc.direction === 'diagonal')).toBe(true)
      expect(evalRes.splitCells!.some((sc) => sc.direction === 'horizontal')).toBe(true)
    }
  })

  it('computes xNudge Express nudgeReels steps and multipliers on dust-rail', () => {
    const template = SLOT_TEMPLATES['dust-rail']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const wild = template.symbols.find((s) => s.kind === 'wild')!
    const ten = template.symbols.find((s) => s.label === '10')!

    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => {
        if (col === 1 && row === 2) return wild.id
        return row === 1 ? ace.id : ten.id
      }),
    )

    const standard = evaluateSlot('dust-rail', grid, 10)
    expect(standard.signatureMechanic).toBe('xnudge-express')
    expect(standard.nudgeReels).toEqual([{ column: 1, steps: 2, multiplier: 3 }])
    expect(standard.duelMultipliers).toEqual([{ column: 1, value: 3 }])

    const superEval = evaluateSlot('dust-rail', grid, 10, undefined, { featureTier: 'super' })
    expect(superEval.nudgeReels).toEqual([{ column: 1, steps: 2, multiplier: 5 }])
  })

  it('drifts roamingWilds across spins on miko-spirit and seeds 2 lanterns on super tier', () => {
    const spinSuper = spinSlot('miko-spirit', 10, { featureTier: 'super', freeSpin: true })
    expect(spinSuper.signatureMechanic).toBe('roaming-lanterns')
    expect(spinSuper.roamingWilds!.length).toBeGreaterThanOrEqual(2)

    const prevLanterns = [{ col: 2, row: 1, multiplier: 2 }]
    const nextSpin = spinSlot('miko-spirit', 10, {
      freeSpin: true,
      previousRoamingWilds: prevLanterns,
    })
    expect(nextSpin.roamingWilds!.length).toBeGreaterThanOrEqual(1)
    expect(nextSpin.roamingWilds!.some((w) => w.multiplier >= 3)).toBe(true)
    const drifted = nextSpin.roamingWilds![0]
    expect(Math.abs(drifted.col - 2)).toBeLessThanOrEqual(1)
    expect(Math.abs(drifted.row - 1)).toBeLessThanOrEqual(1)
  })

  it('synchronizes identical adjacent reels on storm-banner (thunder-sync)', () => {
    const freeRoll = createSlotGrid('storm-banner', { freeSpin: true })
    expect(freeRoll.syncedReels).toBeDefined()
    expect(freeRoll.syncedReels!.length).toBeGreaterThanOrEqual(2)
    const [firstCol, secondCol] = freeRoll.syncedReels!
    expect(freeRoll.symbols[secondCol]).toEqual(freeRoll.symbols[firstCol])

    const evalRes = evaluateSlot('storm-banner', freeRoll.symbols, 10, freeRoll.fairness, {
      syncedReels: freeRoll.syncedReels,
    })
    expect(evalRes.signatureMechanic).toBe('thunder-sync')
    expect(evalRes.syncedReels).toEqual(freeRoll.syncedReels)
  })

  it('fills 4-stage chargeMeter and fires modifiers on forge-anvil and bassline-bonus', () => {
    for (const id of ['forge-anvil', 'bassline-bonus'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const ten = template.symbols.find((s) => s.label === '10')!

      // 15 matching aces -> hits Stage 3 (mega-3x3) without cascades; +5 super charge hits Stage 4 (overdrive-5x)
      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => (row < 3 ? ace.id : ten.id)),
      )

      const stage3 = evaluateSlot(id, grid, 10, undefined, { allowCascades: false })
      expect(stage3.signatureMechanic).toBe('charge-meter')
      expect(stage3.chargeMeter).toEqual({
        charge: 15,
        maxCharge: 20,
        stage: 3,
        triggeredModifier: 'mega-3x3',
      })

      const stage4 = evaluateSlot(id, grid, 10, undefined, {
        allowCascades: false,
        featureTier: 'super',
      })
      expect(stage4.chargeMeter).toEqual({
        charge: 20,
        maxCharge: 20,
        stage: 4,
        triggeredModifier: 'overdrive-5x',
      })
      expect(stage4.totalPayout).toBeGreaterThan(stage3.totalPayout)
    }
  })

  it('populates 4-cell topTrackerRow and mysteryRevealedSymbolId on megaways-tracker templates', () => {
    const template = SLOT_TEMPLATES['mansion-megaways']
    const bonus = template.symbols.find((s) => s.kind === 'bonus')!
    const hero = template.symbols.find((s) => s.id.endsWith('-hero'))!
    const ten = template.symbols.find((s) => s.label === '10')!
    const reelHeights = [3, 3, 3, 3, 3, 3]
    // Column 2 has only tens in main reel, so topTrackerRow bridges the 4-reel hero win!
    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => ((col === 0 || col === 1 || col === 3) && row === 0 ? bonus.id : ten.id)),
    )

    const evalRes = evaluateSlot('mansion-megaways', grid, 10, undefined, {
      reelHeights,
      topTrackerRow: [ten.id, bonus.id, ten.id, ten.id],
    })
    expect(evalRes.signatureMechanic).toBe('megaways-tracker')
    expect(evalRes.topTrackerRow).toHaveLength(4)
    expect(evalRes.mysteryRevealedSymbolId).toBe(hero.id)
    expect(evalRes.topTrackerRow![1]).toBe(hero.id)
    expect(evalRes.wins.some((w) => w.symbolId === hero.id && w.count >= 4)).toBe(true)

    const phoenixSpin = spinSlot('phoenix-megaways', 10)
    expect(phoenixSpin.topTrackerRow).toHaveLength(4)
  })

  it('activates overhead neon bonusWheelMultiplier on bars (vegas-wheel)', () => {
    const template = SLOT_TEMPLATES.bars
    const ace = template.symbols.find((s) => s.label === 'A')!
    const wild = template.symbols.find((s) => s.kind === 'wild')!
    const ten = template.symbols.find((s) => s.label === '10')!

    const grid: SlotGrid = [
      [ten.id, ace.id, ten.id],
      [ten.id, wild.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ten.id, ten.id],
    ]

    const evalRes = evaluateSlot('bars', grid, 10, undefined, { featureTier: 'super' })
    expect(evalRes.signatureMechanic).toBe('vegas-wheel')
    expect([5, 8, 10, 15, 25]).toContain(evalRes.bonusWheelMultiplier)
    expect(evalRes.effectiveMultiplier).toBeGreaterThanOrEqual(evalRes.bonusWheelMultiplier!)
  })

  it('rescues a dead spin into a winning tumble cascade when sandstormTriggered fires on mummy-cascade', () => {
    const template = SLOT_TEMPLATES['mummy-cascade']
    const [a, k, q, j, ten] = template.symbols
    const deadGrid: SlotGrid = [
      [a.id, k.id, q.id, j.id],
      [j.id, ten.id, a.id, k.id],
      [k.id, q.id, j.id, ten.id],
      [ten.id, a.id, k.id, q.id],
      [q.id, j.id, ten.id, a.id],
    ]

    const evalRes = evaluateSlot('mummy-cascade', deadGrid, 10, undefined, {
      sandstormTriggered: true,
    })
    expect(evalRes.signatureMechanic).toBe('sandstorm-chain')
    expect(evalRes.sandstormTriggered).toBe(true)
    expect(evalRes.wins.length).toBeGreaterThan(0)
    expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
    expect(evalRes.totalPayout).toBeGreaterThan(0)
    expect(evalRes.uniqueEvent?.twistId).toBe('sarcophagus-rescue')
    expect(evalRes.uniqueEvent?.headline).toBe('SARCOPHAGUS RESCUE!')
  })

  it('assigns 32 distinct uniqueTwist IDs, badges, and descriptions across all 32 templates', () => {
    const allTemplates = Object.values(SLOT_TEMPLATES)
    expect(allTemplates).toHaveLength(32)
    const uniqueTwists = new Set(allTemplates.map((t) => t.uniqueTwist))
    expect(uniqueTwists.size).toBe(32)
    for (const tpl of allTemplates) {
      expect(tpl.uniqueTwistBadge.length).toBeGreaterThan(3)
      expect(tpl.uniqueTwistDesc.length).toBeGreaterThan(15)
    }
  })

  it('runs Astral Valkyrie roaming Eclipse Frames (5x4) and Sakura Phantom Blood Moon xWays (6x4 up to 4,096 ways) within maxWin caps', () => {
    const astralSpin = spinSlot('astral-valkyrie', 10, {
      freeSpin: true,
      featureTier: 'super',
    })
    expect(astralSpin.signatureMechanic).toBe('roaming-lanterns')
    expect(astralSpin.grid).toHaveLength(5)
    expect(astralSpin.grid[0]).toHaveLength(4)
    expect(astralSpin.roamingWilds!.length).toBeGreaterThanOrEqual(2)
    expect(astralSpin.totalPayout).toBeLessThanOrEqual(10 * 12500)

    const sakuraSpin = spinSlot('sakura-phantom', 10, {
      freeSpin: true,
    })
    expect(sakuraSpin.signatureMechanic).toBe('megaways-tracker')
    expect(sakuraSpin.grid).toHaveLength(6)
    expect(sakuraSpin.grid[0]).toHaveLength(4)
    expect(sakuraSpin.topTrackerRow).toHaveLength(4)
    expect(sakuraSpin.waysToWin).toBeGreaterThanOrEqual(64)
    expect(sakuraSpin.waysToWin).toBeLessThanOrEqual(4096)
    expect(sakuraSpin.totalPayout).toBeLessThanOrEqual(10 * 15000)
  })

  it('triggers Cyber Kitsune 9-Tail Plasma Slash and Valkyrie Frost Walking Vault with strict additive caps', () => {
    // Cyber Kitsune: kitsune-nine-tail-slash
    const kitsuneTpl = SLOT_TEMPLATES['cyber-kitsune']
    const kAce = kitsuneTpl.symbols.find((s) => s.label === 'A')!
    const kWild = kitsuneTpl.symbols.find((s) => s.kind === 'wild')!
    const kTen = kitsuneTpl.symbols.find((s) => s.label === '10')!
    const kGrid: SlotGrid = Array.from({ length: kitsuneTpl.reels }, (_, col) =>
      Array.from({ length: kitsuneTpl.rows }, (_, row) => {
        if (col === 1 && row === 1) return kWild.id
        if (col === 2 && row === 1) return kWild.id
        return row === 1 ? kAce.id : kTen.id
      }),
    )
    const kEval = evaluateSlot('cyber-kitsune', kGrid, 10, undefined, { freeSpin: true })
    expect(kEval.signatureMechanic).toBe('katana-xsplit')
    expect(kEval.splitCells!.length).toBeGreaterThanOrEqual(3)
    expect(kEval.uniqueEvent?.twistId).toBe('kitsune-nine-tail-slash')
    expect(kEval.uniqueEvent?.headline).toMatch(/^9-TAIL SLASH /)
    expect(kEval.effectiveMultiplier).toBeLessThanOrEqual(50)
    expect(kEval.totalPayout).toBeLessThanOrEqual(10 * 10000)

    // Valkyrie's Frost Throne: frost-walking-vault
    const frostSpin = spinSlot('valkyrie-frost', 10, {
      freeSpin: true,
      featureTier: 'super',
    })
    expect(frostSpin.signatureMechanic).toBe('roaming-lanterns')
    expect(frostSpin.roamingWilds!.length).toBeGreaterThanOrEqual(2)
    expect(frostSpin.uniqueEvent?.twistId).toBe('frost-walking-vault')
    expect(frostSpin.uniqueEvent?.headline).toMatch(/^FROST VAULT /)
    expect(frostSpin.effectiveMultiplier).toBeLessThanOrEqual(100)
    expect(frostSpin.totalPayout).toBeLessThanOrEqual(10 * 12500)
  })

  it('runs Zeus vs Hades dual-realm Olympus & Hades duels with sticky bonus support and additive caps', () => {
    const tpl = SLOT_TEMPLATES['zeus-vs-hades']
    const ace = tpl.symbols.find((s) => s.label === 'A')!
    const wild = tpl.symbols.find((s) => s.kind === 'wild')!
    const jack = tpl.symbols.find((s) => s.label === 'J')!

    const grid: SlotGrid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => {
        if (col === 1 && row === 2) return wild.id
        if (col === 3 && row === 1) return wild.id
        return row === 2 ? ace.id : jack.id
      }),
    )

    const olympusEval = evaluateSlot('zeus-vs-hades', grid, 10, undefined, {
      realmMode: 'olympus',
      freeSpin: true,
    })
    expect(olympusEval.signatureMechanic).toBe('duel-vs')
    expect(olympusEval.duelShowdowns).toHaveLength(2)
    expect(olympusEval.uniqueEvent?.twistId).toBe('olympus-hades-realm')
    expect(olympusEval.uniqueEvent?.headline).toMatch(/^OLYMPUS CLASH /)
    expect(olympusEval.effectiveMultiplier).toBeLessThanOrEqual(50)
    expect(olympusEval.totalPayout).toBeLessThanOrEqual(10 * 15000)

    const hadesEval = evaluateSlot('zeus-vs-hades', grid, 10, undefined, {
      realmMode: 'hades',
      freeSpin: true,
      featureTier: 'super',
    })
    expect(hadesEval.uniqueEvent?.twistId).toBe('olympus-hades-realm')
    expect(hadesEval.uniqueEvent?.headline).toMatch(/^HADES INFERNO /)
    expect(hadesEval.effectiveMultiplier).toBeLessThanOrEqual(100)
    expect(hadesEval.totalPayout).toBeLessThanOrEqual(10 * 15000)

    expect(allowsStickyWildBonusMode(undefined, undefined, 'zeus-vs-hades', 'hades')).toBe(true)
    expect(allowsStickyWildBonusMode('hades-inferno')).toBe(true)
    expect(allowsStickyWildBonusMode('olympus-clash')).toBe(true)
  })

  it('fires iron-fist ko-combo-uppercut (5x-250x) on koComboRound >= 2 or duel hit', () => {
    const tpl = SLOT_TEMPLATES['iron-fist']
    const ace = tpl.symbols.find((s) => s.label === 'A')!
    const ten = tpl.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => (row === 1 && col < 4 ? ace.id : ten.id)),
    )

    const r1 = evaluateSlot('iron-fist', grid, 10, undefined, { koComboRound: 1 })
    expect(r1.uniqueEvent).toBeUndefined()

    const r2 = evaluateSlot('iron-fist', grid, 10, undefined, { koComboRound: 2 })
    expect(r2.uniqueEvent).toBeDefined()
    expect(r2.uniqueEvent?.twistId).toBe('ko-combo-uppercut')
    expect(r2.uniqueEvent?.headline).toBe('KO UPPERCUT!')
    expect(r2.uniqueEvent?.bonusMultiplier).toBeGreaterThanOrEqual(5)
    expect(r2.uniqueEvent?.bonusMultiplier).toBeLessThanOrEqual(250)
    expect(r2.totalPayout).toBeGreaterThan(r1.totalPayout)
    expect(Number.isFinite(r2.totalPayout)).toBe(true)
  })

  it('clones top premium across twin diagonal columns on ghostblade-strike katana split', () => {
    const tpl = SLOT_TEMPLATES['ghostblade-strike']
    const wild = tpl.symbols.find((s) => s.kind === 'wild')!
    const hero = tpl.symbols.find((s) => s.id.endsWith('-hero'))!
    const ten = tpl.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => (col === 2 && row === 1 ? wild.id : ten.id)),
    )

    const evalRes = evaluateSlot('ghostblade-strike', grid, 10)
    expect(evalRes.uniqueEvent?.twistId).toBe('phantom-twin-clone')
    expect(evalRes.uniqueEvent?.headline).toBe('PHANTOM CLONE!')
    expect((evalRes.uniqueEvent?.affectedCells?.length ?? 0)).toBeGreaterThanOrEqual(2)
    for (const [c, r] of evalRes.uniqueEvent!.affectedCells!) {
      expect(evalRes.grid[c][r]).toBe(hero.id)
    }
  })

  it('spawns synchronized Mystery Mahogany Doors on mansion-megaways with uniqueEvent', () => {
    const tpl = SLOT_TEMPLATES['mansion-megaways']
    const bonus = tpl.symbols.find((s) => s.kind === 'bonus')!
    const hero = tpl.symbols.find((s) => s.id.endsWith('-hero'))!
    const ten = tpl.symbols.find((s) => s.label === '10')!
    const reelHeights = [3, 3, 3, 3, 3, 3]
    const bonusGrid: SlotGrid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => (col < 4 && row === 0 ? bonus.id : ten.id)),
    )

    const bonusEval = evaluateSlot('mansion-megaways', bonusGrid, 10, undefined, { reelHeights })
    expect(bonusEval.uniqueEvent?.twistId).toBe('mansion-mystery-doors')
    expect(bonusEval.uniqueEvent?.headline).toBe('MYSTERY DOORS!')
    expect(bonusEval.mysteryRevealedSymbolId).toBe(hero.id)

    // Spontaneous 3-6 Mystery Mahogany Doors on non-bonus free spin
    let sawSpontaneous = false
    for (let i = 0; i < 25; i += 1) {
      const sp = spinSlot('mansion-megaways', 10, { freeSpin: true })
      if (sp.uniqueEvent?.twistId === 'mansion-mystery-doors' && (sp.uniqueEvent.affectedCells?.length ?? 0) >= 3) {
        sawSpontaneous = true
        expect(sp.mysteryRevealedSymbolId).toBeDefined()
        expect(Number.isFinite(sp.totalPayout)).toBe(true)
        break
      }
    }
    expect(sawSpontaneous).toBe(true)
  })

  it('detonates Colored Sugar Bombs (2x-100x) on gummy-drops winning cluster tumbles', () => {
    const tpl = SLOT_TEMPLATES['gummy-drops']
    const ace = tpl.symbols.find((s) => s.label === 'A')!
    const ten = tpl.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => (col < 3 && row < 3 ? ace.id : ten.id)),
    )

    const evalRes = evaluateSlot('gummy-drops', grid, 10, undefined, { freeSpin: true })
    expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
    expect(evalRes.uniqueEvent?.twistId).toBe('sugar-bomb-detonator')
    expect(evalRes.uniqueEvent?.headline).toBe('SUGAR BOMB!')
    expect(evalRes.uniqueEvent?.bonusMultiplier).toBeGreaterThanOrEqual(2)
    expect(evalRes.uniqueEvent?.bonusMultiplier).toBeLessThanOrEqual(100)
    expect(evalRes.totalPayout).toBeGreaterThan(0)
  })

  it('upgrades low royals (10/J/Q) into Molten Gold premiums on forge-anvil during Free Spins or high charge', () => {
    const tpl = SLOT_TEMPLATES['forge-anvil']
    const ace = tpl.symbols.find((s) => s.label === 'A')!
    const ten = tpl.symbols.find((s) => s.label === '10')!
    const hero = tpl.symbols.find((s) => s.id.endsWith('-hero'))!
    const grid: SlotGrid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => (row < 3 ? ace.id : ten.id)),
    )

    const evalRes = evaluateSlot('forge-anvil', grid, 10, undefined, {
      allowCascades: false,
      freeSpin: true,
    })
    expect(evalRes.uniqueEvent?.twistId).toBe('molten-anvil-upgrade')
    expect(evalRes.uniqueEvent?.headline).toBe('ANVIL FORGE!')
    expect(evalRes.uniqueEvent?.affectedCells?.length).toBe(5)
    for (let col = 0; col < tpl.reels; col += 1) {
      expect(evalRes.grid[col][3]).toBe(hero.id)
    }
    expect(evalRes.totalPayout).toBeGreaterThan(0)
  })

  it('triggers Bayou Gator Hook rescue on bass-bayou when >= 2 Money Fish land without a Fisherman', () => {
    const tpl = SLOT_TEMPLATES['bass-bayou']
    const bonus = tpl.symbols.find((s) => s.kind === 'bonus')!
    const wild = tpl.symbols.find((s) => s.kind === 'wild')!
    const ten = tpl.symbols.find((s) => s.label === '10')!
    const jack = tpl.symbols.find((s) => s.label === 'J')!

    const grid: SlotGrid = [
      [bonus.id, ten.id, jack.id],
      [jack.id, ten.id, ten.id],
      [ten.id, bonus.id, jack.id],
      [jack.id, ten.id, ten.id],
      [ten.id, jack.id, ten.id],
    ]

    let sawGatorHook = false
    for (let i = 0; i < 30; i += 1) {
      const res = evaluateSlot('bass-bayou', grid, 10, undefined, { freeSpin: true })
      if (res.uniqueEvent?.twistId === 'bayou-gator-hook') {
        sawGatorHook = true
        expect(res.uniqueEvent.headline).toBe('GATOR HOOK RESCUE!')
        expect(res.grid[4].includes(wild.id)).toBe(true)
        expect(res.collectorTrail?.rescueTriggered).toBe(true)
        expect(res.collectorTotal).toBeGreaterThan(0)
        expect(res.totalPayout).toBeGreaterThan(0)
        break
      }
    }
    expect(sawGatorHook).toBe(true)
  })

  it('merges roaming lanterns multiplicatively on miko-spirit with lantern-merge-mult uniqueEvent', () => {
    const res = spinSlot('miko-spirit', 10, {
      freeSpin: true,
      featureTier: 'super',
    })
    expect(res.uniqueEvent?.twistId).toBe('lantern-merge-mult')
    expect(res.uniqueEvent?.headline).toBe('LANTERN MERGE!')
    expect(res.uniqueEvent?.bonusMultiplier).toBeGreaterThanOrEqual(4)
    expect(res.uniqueEvent?.bonusMultiplier).toBeLessThanOrEqual(50)
    expect(Number.isFinite(res.totalPayout)).toBe(true)
  })

  it('locks exact chosen Thunder-Synced columns via lockedSyncCols on storm-banner', () => {
    for (const pair of [[0, 1], [1, 2], [2, 3]] as Array<[number, number]>) {
      const rolled = createSlotGrid('storm-banner', { freeSpin: true, lockedSyncCols: pair })
      expect(rolled.syncedReels).toEqual(pair)
      expect(rolled.symbols[pair[1]]).toEqual(rolled.symbols[pair[0]])

      const evalRes = evaluateSlot('storm-banner', rolled.symbols, 10, rolled.fairness, {
        freeSpin: true,
        lockedSyncCols: pair,
      })
      expect(evalRes.syncedReels).toEqual(pair)
      expect(evalRes.uniqueEvent?.twistId).toBe('storm-column-lock')
      expect(evalRes.uniqueEvent?.headline).toBe('STORM COLUMN LOCK!')
    }
  })

  it('honors selectedCarBonus options (engine-wilds, gold-car-mult, safe-sticky) on dust-rail', () => {
    const tpl = SLOT_TEMPLATES['dust-rail']
    const ace = tpl.symbols.find((s) => s.label === 'A')!
    const wild = tpl.symbols.find((s) => s.kind === 'wild')!
    const ten = tpl.symbols.find((s) => s.label === '10')!

    const grid: SlotGrid = Array.from({ length: tpl.reels }, (_, col) =>
      Array.from({ length: tpl.rows }, (_, row) => {
        if (col === 1 && row === 2) return wild.id
        return row === 1 ? ace.id : ten.id
      }),
    )

    const base = evaluateSlot('dust-rail', grid, 10)
    const engine = evaluateSlot('dust-rail', grid, 10, undefined, { selectedCarBonus: 'engine-wilds' })
    const gold = evaluateSlot('dust-rail', grid, 10, undefined, { selectedCarBonus: 'gold-car-mult' })
    const safe = evaluateSlot('dust-rail', grid, 10, undefined, { selectedCarBonus: 'safe-sticky' })

    expect(engine.expandedWildReels.length).toBeGreaterThanOrEqual(2)
    expect(engine.uniqueEvent?.twistId).toBe('heist-car-ladder')
    expect(gold.nudgeReels?.[0].multiplier).toBe(base.nudgeReels![0].multiplier + 2)
    expect(gold.uniqueEvent?.twistId).toBe('heist-car-ladder')
    expect(safe.nudgeReels?.[0].multiplier).toBe(base.nudgeReels![0].multiplier + 3)
    expect(safe.uniqueEvent?.twistId).toBe('heist-car-ladder')
  })

  it('honors chapterMode (radiant-bloom lower threshold & blood-moon 3x Arcane Multiplier) on tome-of-life', () => {
    const tpl = SLOT_TEMPLATES['tome-of-life']
    const ace = tpl.symbols.find((s) => s.label === 'A')!
    const ten = tpl.symbols.find((s) => s.label === '10')!

    // Only 2 reels have rank symbol A -> normally threshold is 3 for ranks, radiant-bloom lowers it to 2!
    const twoReelAceGrid: SlotGrid = [
      [ace.id, ten.id, ten.id],
      [ten.id, ten.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ten.id, ten.id],
      [ten.id, ten.id, ten.id],
    ]
    const defaultEval = evaluateSlot('tome-of-life', twoReelAceGrid, 10, undefined, {
      freeSpin: true,
      bookSpecialSymbolId: ace.id,
    })
    expect(defaultEval.bookExpandedReels).toEqual([])

    const radiantEval = evaluateSlot('tome-of-life', twoReelAceGrid, 10, undefined, {
      freeSpin: true,
      bookSpecialSymbolId: ace.id,
      chapterMode: 'radiant-bloom',
    })
    expect(radiantEval.bookExpandedReels).toEqual([0, 2])
    expect(radiantEval.bookScatterPayout).toBeGreaterThan(0)
    expect(radiantEval.uniqueEvent?.twistId).toBe('arcane-dual-chapter')

    // Blood Moon applies 3x Arcane Multiplier on winning Free Spins
    const winGrid: SlotGrid = [
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
    ]
    const normalFree = evaluateSlot('tome-of-life', winGrid, 10, undefined, {
      freeSpin: true,
      bookSpecialSymbolId: ten.id,
    })
    const bloodMoon = evaluateSlot('tome-of-life', winGrid, 10, undefined, {
      freeSpin: true,
      bookSpecialSymbolId: ten.id,
      chapterMode: 'blood-moon',
    })
    expect(bloodMoon.totalPayout).toBeCloseTo(normalFree.totalPayout * 3, 5)
    expect(bloodMoon.effectiveMultiplier).toBe(normalFree.effectiveMultiplier * 3)
    expect(bloodMoon.uniqueEvent?.twistId).toBe('arcane-dual-chapter')
    expect(bloodMoon.uniqueEvent?.bonusMultiplier).toBe(3)
  })

  it('triggers deterministic Second-Chance Scatter Rescue on 2-scatter base spins with bespoke hero headlines and strict guardrails', () => {
    const headlineCases: ReadonlyArray<[SlotTemplateId, string]> = [
      ['gates-ascent', 'ZEUS THUNDER RESCUE!'],
      ['wanted-revelation', 'OUTLAW DYNAMITE RESCUE!'],
      ['iron-fist', 'IRON KNOCKOUT RESCUE!'],
      ['blue-samurai', 'SHOGUN BLADE RESCUE!'],
      ['ghostblade-strike', 'SHOGUN BLADE RESCUE!'],
      ['vault-rush', 'MASCOT SECOND-CHANCE RESCUE!'],
    ]

    for (const [slotId, expectedHeadline] of headlineCases) {
      const tpl = SLOT_TEMPLATES[slotId]
      const scatter = tpl.symbols.find((s) => s.kind === 'scatter')!
      const wild = tpl.symbols.find((s) => s.kind === 'wild')!
      const regulars = tpl.symbols.filter((s) => s.kind === 'regular')
      // Non-winning 2-scatter base grid (scatters on reels 0 and 1, varied regulars elsewhere)
      const twoScatterGrid: SlotGrid = Array.from({ length: tpl.reels }, (_, col) =>
        Array.from({ length: tpl.rows }, (_, row) => {
          if (col === 0 && row === 0) return scatter.id
          if (col === 1 && row === 1) return scatter.id
          return regulars[(col * 3 + row) % regulars.length].id
        }),
      )

      const fixedFairness = {
        serverSeedHash: `fixed-hash-${slotId}`,
        clientSeed: 'second-chance-determinism',
        nonce: 42,
        roll: 0.123456,
        game: slotId,
        digest: `fixed-digest-${slotId}-42`,
        verifiedAt: 1700000000000,
      }

      const run1 = evaluateSlot(slotId, twoScatterGrid, 10, fixedFairness, {
        oddsMode: 'strict',
        allowCascades: false,
        secondChanceRescue: true,
      })
      const run2 = evaluateSlot(slotId, twoScatterGrid, 10, fixedFairness, {
        oddsMode: 'strict',
        allowCascades: false,
        secondChanceRescue: true,
      })

      expect(run1.secondChanceRescue).toBe(true)
      expect(run1.uniqueEvent?.headline).toBe(expectedHeadline)
      expect(run1.uniqueEvent?.affectedCells).toHaveLength(1)
      const [[rescuedCol, rescuedRow]] = run1.uniqueEvent!.affectedCells!
      // Target cell must lie on a reel that had NO scatter (reels 2..reels-1)
      expect(rescuedCol).toBeGreaterThanOrEqual(2)
      expect(rescuedCol).toBeLessThan(tpl.reels)
      expect([scatter.id, wild.id]).toContain(run1.grid[rescuedCol][rescuedRow])
      expect(run1.totalPayout).toBeLessThanOrEqual(10 * parseSlotMaxWin(tpl.maxWin))

      // Exact determinism for identical grid + fairness receipt
      expect(run2.secondChanceRescue).toBe(true)
      expect(run2.grid).toEqual(run1.grid)
      expect(run2.scatterCount).toBe(run1.scatterCount)
      expect(run2.freeSpinsAwarded).toBe(run1.freeSpinsAwarded)
      expect(run2.uniqueEvent).toEqual(run1.uniqueEvent)
      expect(run2.totalPayout).toBe(run1.totalPayout)

      // Guardrail: NEVER triggers during Free Spins even when forced
      const fsAttempt = evaluateSlot(slotId, twoScatterGrid, 10, fixedFairness, {
        oddsMode: 'strict',
        freeSpin: true,
        secondChanceRescue: true,
      })
      expect(fsAttempt.secondChanceRescue).toBeUndefined()
      expect(fsAttempt.scatterCount).toBe(2)
    }

    // Verify both upgrade branches (3rd Scatter & Wild boost) occur deterministically across nonces
    const gatesTpl = SLOT_TEMPLATES['gates-ascent']
    const gScatter = gatesTpl.symbols.find((s) => s.kind === 'scatter')!
    const gWild = gatesTpl.symbols.find((s) => s.kind === 'wild')!
    const gRegs = gatesTpl.symbols.filter((s) => s.kind === 'regular')
    const gatesTwoScatter: SlotGrid = Array.from({ length: gatesTpl.reels }, (_, col) =>
      Array.from({ length: gatesTpl.rows }, (_, row) => {
        if (col === 0 && row === 0) return gScatter.id
        if (col === 2 && row === 1) return gScatter.id
        return gRegs[(col * 5 + row) % gRegs.length].id
      }),
    )

    let sawThirdScatter = false
    let sawWildBoost = false
    for (let nonce = 1; nonce <= 30; nonce += 1) {
      const f = {
        serverSeedHash: 'branch-check',
        clientSeed: 'second-chance-branches',
        nonce,
        roll: 0.25,
        game: 'gates-ascent',
        digest: `branch-digest-${nonce}`,
        verifiedAt: 1700000000000,
      }
      const res = evaluateSlot('gates-ascent', gatesTwoScatter, 10, f, {
        oddsMode: 'strict',
        allowCascades: false,
        secondChanceRescue: true,
      })
      expect(res.secondChanceRescue).toBe(true)
      const [[c, r]] = res.uniqueEvent!.affectedCells!
      if (res.grid[c][r] === gScatter.id) {
        sawThirdScatter = true
        expect(res.scatterCount).toBe(3)
        expect(res.freeSpinsAwarded).toBeGreaterThanOrEqual(gatesTpl.freeSpinCount)
      } else if (res.grid[c][r] === gWild.id) {
        sawWildBoost = true
        expect(res.scatterCount).toBe(2)
      }
    }
    expect(sawThirdScatter).toBe(true)
    expect(sawWildBoost).toBe(true)

    // Guardrail: preserves an existing uniqueEvent if already set on the base spin
    const fistTpl = SLOT_TEMPLATES['iron-fist']
    const fScatter = fistTpl.symbols.find((s) => s.kind === 'scatter')!
    const fAce = fistTpl.symbols.find((s) => s.label === 'A')!
    const fTen = fistTpl.symbols.find((s) => s.label === '10')!
    const fistWinTwoScatter: SlotGrid = Array.from({ length: fistTpl.reels }, (_, col) =>
      Array.from({ length: fistTpl.rows }, (_, row) => {
        if (col === 0 && row === 0) return fScatter.id
        if (col === 1 && row === 0) return fScatter.id
        return row === 1 && col < 4 ? fAce.id : fTen.id
      }),
    )
    const preserved = evaluateSlot('iron-fist', fistWinTwoScatter, 10, nextRoll('iron-fist-preserve'), {
      oddsMode: 'strict',
      koComboRound: 2,
      secondChanceRescue: true,
    })
    expect(preserved.secondChanceRescue).toBe(true)
    expect(preserved.uniqueEvent?.headline).toBe('KO UPPERCUT!')

    // Guardrail: probability gating scales Strict (~3.5%) <= Balanced (~5%) <= Lucky (~7%) on 2-scatter base spins
    rotateSeeds('second-chance-rate-check')
    let strictHits = 0
    let balancedHits = 0
    let luckyHits = 0
    const samples = 600
    for (let i = 1; i <= samples; i += 1) {
      const f = {
        serverSeedHash: 'rate-hash',
        clientSeed: 'rate-client',
        nonce: i,
        roll: 0.5,
        game: 'gates-ascent',
        digest: `rate-digest-${i}`,
        verifiedAt: 1700000000000,
      }
      if (evaluateSlot('gates-ascent', gatesTwoScatter, 10, f, { oddsMode: 'strict', allowCascades: false }).secondChanceRescue) {
        strictHits += 1
      }
      if (evaluateSlot('gates-ascent', gatesTwoScatter, 10, f, { oddsMode: 'balanced', allowCascades: false }).secondChanceRescue) {
        balancedHits += 1
      }
      if (evaluateSlot('gates-ascent', gatesTwoScatter, 10, f, { oddsMode: 'lucky', allowCascades: false }).secondChanceRescue) {
        luckyHits += 1
      }
    }
    expect(strictHits).toBeGreaterThan(0)
    expect(strictHits / samples).toBeLessThan(0.08)
    expect(luckyHits).toBeGreaterThanOrEqual(balancedHits)
    expect(balancedHits).toBeGreaterThanOrEqual(strictHits)
  })

  it('evaluates jade-qipao-ways 4-5-5-5-4 (2,000 Ways), Gold-Plated->Wild cascade flips, 100% Gold Reel 3 in FS, and 1x->5x / 2x->10x Lantern Trail', () => {
    const tpl = SLOT_TEMPLATES['jade-qipao-ways']
    expect(tpl.reels).toBe(5)
    expect(tpl.rows).toBe(5)
    expect(tpl.freeSpinCount).toBe(10)
    expect(tpl.maxWin).toBe('25,000×')

    const hero = tpl.symbols.find((s) => s.id.endsWith('-hero'))!
    const king = tpl.symbols.find((s) => s.label === 'K')!
    const queen = tpl.symbols.find((s) => s.label === 'Q')!
    const jack = tpl.symbols.find((s) => s.label === 'J')!
    const ten = tpl.symbols.find((s) => s.label === '10')!
    const wild = tpl.symbols.find((s) => s.kind === 'wild')!
    const scatter = tpl.symbols.find((s) => s.kind === 'scatter')!

    // 1. 4-5-5-5-4 = 2,000 Ways mask on createSlotGrid and spinSlot
    const rolled = createSlotGrid('jade-qipao-ways')
    expect(rolled.reelHeights).toEqual([4, 5, 5, 5, 4])
    for (const [gc] of rolled.goldPlatedCells ?? []) {
      expect(gc).toBeGreaterThanOrEqual(1)
      expect(gc).toBeLessThanOrEqual(3)
    }

    // 2. Gold-Plated winning symbol transforms into a glowing Wild for the next cascade without disappearing
    const goldFlipGrid: SlotGrid = [
      [hero.id, king.id, queen.id, jack.id, ten.id],
      [hero.id, ten.id, king.id, queen.id, jack.id],
      [hero.id, jack.id, ten.id, king.id, queen.id],
      [queen.id, king.id, jack.id, ten.id, king.id],
      [king.id, queen.id, jack.id, ten.id, ten.id],
    ]
    const baseEval = evaluateSlot('jade-qipao-ways', goldFlipGrid, 10, undefined, {
      goldPlatedCells: [[1, 0], [2, 0]],
      allowCascades: true,
    })
    expect(baseEval.reelHeights).toEqual([4, 5, 5, 5, 4])
    expect(baseEval.waysToWin).toBe(2000)
    expect(baseEval.wins.length).toBeGreaterThanOrEqual(1)
    expect(baseEval.goldWildFlips?.length).toBeGreaterThanOrEqual(2)
    expect(baseEval.goldWildFlips?.some((f) => f.col === 1 && f.row === 0 && f.step === 1)).toBe(true)
    expect(baseEval.goldWildFlips?.some((f) => f.col === 2 && f.row === 0 && f.step === 1)).toBe(true)
    expect(baseEval.lanternTrail?.ladder).toEqual([1, 2, 3, 5])
    expect(baseEval.lanternTrail?.freeSpinMode).toBe(false)
    if (baseEval.cascades.length >= 2) {
      // On cascade step 2, cells [1,0] and [2,0] must have flipped into Wilds instead of vanishing
      expect(baseEval.cascades[1].grid[1][0]).toBe(wild.id)
      expect(baseEval.cascades[1].grid[2][0]).toBe(wild.id)
      expect(baseEval.cascades[1].cascadeMultiplier).toBe(2)
    }

    // 3. Free Spins: Reel 2 (index 2) is 100% Gold-Plated and Lantern Trail uses [2, 4, 6, 10]
    const fsRoll = createSlotGrid('jade-qipao-ways', { freeSpin: true })
    const fsGoldSet = new Set((fsRoll.goldPlatedCells ?? []).map(([c, r]) => `${c}:${r}`))
    for (let r = 0; r < 5; r += 1) {
      const sym = tpl.symbols.find((s) => s.id === fsRoll.symbols[2][r])!
      if (sym.kind === 'regular') {
        expect(fsGoldSet.has(`2:${r}`)).toBe(true)
      }
    }
    const fsEval = evaluateSlot('jade-qipao-ways', goldFlipGrid, 10, undefined, {
      freeSpin: true,
      allowCascades: true,
    })
    expect(fsEval.lanternTrail?.ladder).toEqual([2, 4, 6, 10])
    expect(fsEval.lanternTrail?.freeSpinMode).toBe(true)
    expect(fsEval.cascades[0].cascadeMultiplier).toBe(2)
    if (fsEval.cascades.length >= 2) {
      expect(fsEval.cascades[1].cascadeMultiplier).toBe(4)
    }

    // 4. Super Bonus (250x): pre-charges 2 Wilds + 100% Gold Reel 2 + 2x Lantern Trail
    const superTier = tpl.featureBuyTiers.find((t) => t.id === 'super')!
    expect(superTier.costMultiplier).toBe(250)
    const superRoll = createSlotGrid('jade-qipao-ways', { featureTier: 'super', guaranteedScatters: 4 })
    let middleWildCount = 0
    for (let c = 1; c <= 3; c += 1) {
      for (let r = 0; r < 5; r += 1) {
        if (superRoll.symbols[c][r] === wild.id) middleWildCount += 1
      }
    }
    expect(middleWildCount).toBeGreaterThanOrEqual(2)

    // 5. 3+ Scatters award 10 Free Spins
    const scatterGrid: SlotGrid = [
      [scatter.id, king.id, queen.id, jack.id, ten.id],
      [ten.id, scatter.id, king.id, queen.id, jack.id],
      [jack.id, ten.id, scatter.id, king.id, queen.id],
      [queen.id, king.id, jack.id, ten.id, king.id],
      [king.id, queen.id, jack.id, ten.id, ten.id],
    ]
    const scatEval = evaluateSlot('jade-qipao-ways', scatterGrid, 10)
    expect(scatEval.scatterCount).toBe(3)
    expect(scatEval.freeSpinsAwarded).toBe(10)
  })
})
