import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MAHJONG_FAN_LADDER,
  MAHJONG_TILE_CODES,
  canClaimChow,
  canClaimKong,
  canClaimPong,
  createMahjongTile,
  createMahjongWall,
  findWaitingTiles,
  getChowOptions,
  isWinningMahjongHand,
  recommendMahjongDiscard,
  scoreMahjongFan,
  type MahjongMeld,
  type MahjongTileCode,
} from '../../games/tables/MahjongVipGame'

const ROOT = resolve(process.cwd())

function makeMeld(type: MahjongMeld['type'], codes: MahjongTileCode[]): MahjongMeld {
  return {
    type,
    tiles: codes.map((code, idx) => createMahjongTile(code, idx)),
    claimedFrom: 'south',
  }
}

describe('Mahjong VIP wall & tile engine', () => {
  it('builds a complete shuffled 136-tile wall (34 unique tile codes × 4 copies)', () => {
    const wall = createMahjongWall('test-mahjong-wall')
    expect(MAHJONG_TILE_CODES).toHaveLength(34)
    expect(wall).toHaveLength(136)

    const counts = new Map<MahjongTileCode, number>()
    const ids = new Set<string>()
    for (const tile of wall) {
      counts.set(tile.code, (counts.get(tile.code) ?? 0) + 1)
      ids.add(tile.id)
    }

    expect(ids.size).toBe(136)
    expect(counts.size).toBe(34)
    for (const code of MAHJONG_TILE_CODES) {
      expect(counts.get(code)).toBe(4)
    }
  })
})

describe('Mahjong VIP winning hand detection (isWinningMahjongHand)', () => {
  it('detects standard 4-meld + 1-pair concealed winning hands', () => {
    const mixedWin: MahjongTileCode[] = [
      '1m', '2m', '3m',
      '4p', '5p', '6p',
      '7s', '8s', '9s',
      'E', 'E', 'E',
      '5m', '5m',
    ]
    expect(isWinningMahjongHand(mixedWin)).toBe(true)

    const nonWin: MahjongTileCode[] = [
      '1m', '2m', '4m',
      '4p', '5p', '6p',
      '7s', '8s', '9s',
      'E', 'E', 'E',
      '5m', '6m',
    ]
    expect(isWinningMahjongHand(nonWin)).toBe(false)
    expect(isWinningMahjongHand(mixedWin.slice(0, 13))).toBe(false)
  })

  it('detects winning hands combined with open Chow, Pong, and Kong melds', () => {
    const openMelds: MahjongMeld[] = [
      makeMeld('pong', ['R', 'R', 'R']),
      makeMeld('kong', ['9p', '9p', '9p', '9p']),
      makeMeld('chow', ['2s', '3s', '4s']),
    ]
    // Remaining concealed tiles needed: (4 - 3) * 3 + 2 = 5 tiles (1 meld + 1 pair)
    expect(isWinningMahjongHand(['5m', '6m', '7m', 'G', 'G'], openMelds)).toBe(true)
    expect(isWinningMahjongHand(['5m', '6m', '8m', 'G', 'G'], openMelds)).toBe(false)
  })

  it('detects Seven Pairs (Qi Dui) only when fully concealed', () => {
    const sevenPairs: MahjongTileCode[] = [
      '1m', '1m', '3m', '3m', '5p', '5p', '7p', '7p', '2s', '2s', 'E', 'E', 'G', 'G',
    ]
    expect(isWinningMahjongHand(sevenPairs)).toBe(true)

    const brokenPairs: MahjongTileCode[] = [
      '1m', '1m', '3m', '3m', '5p', '5p', '7p', '7p', '2s', '2s', 'E', 'E', 'G', 'R',
    ]
    expect(isWinningMahjongHand(brokenPairs)).toBe(false)
  })

  it('detects Thirteen Orphans (Shi San Yao) with any orphan duplicate', () => {
    const thirteenOrphans: MahjongTileCode[] = [
      '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'R', 'G', 'Wh', 'G',
    ]
    expect(isWinningMahjongHand(thirteenOrphans)).toBe(true)

    const missingOneOrphan: MahjongTileCode[] = [
      '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'R', 'G', '2m', 'G',
    ]
    expect(isWinningMahjongHand(missingOneOrphan)).toBe(false)
  })

  it('rejects impossible hands exceeding 4 copies of a single tile', () => {
    const fiveCopies: MahjongTileCode[] = [
      '1m', '1m', '1m', '1m', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '9s',
    ]
    expect(isWinningMahjongHand(fiveCopies)).toBe(false)
  })
})

describe('Mahjong VIP Tenpai waiting-tile finder (findWaitingTiles)', () => {
  it('finds two-sided (ryanmen) waits accurately', () => {
    const ryanmenTenpai: MahjongTileCode[] = [
      '1m', '2m', '3m',
      '4p', '5p', '6p',
      '7s', '8s', '9s',
      'R', 'R',
      '4m', '5m',
    ]
    expect(findWaitingTiles(ryanmenTenpai)).toEqual(['3m', '6m'])
  })

  it('finds 9-way Pure Flush (Nine Gates) waits and 13-way Thirteen Orphans waits', () => {
    const nineGates13: MahjongTileCode[] = [
      '1m', '1m', '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '9m', '9m',
    ]
    expect(findWaitingTiles(nineGates13)).toEqual([
      '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
    ])

    const thirteenOrphans13: MahjongTileCode[] = [
      '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'R', 'G', 'Wh',
    ]
    expect(findWaitingTiles(thirteenOrphans13)).toEqual([
      '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'R', 'G', 'Wh',
    ])
  })

  it('excludes tiles already held 4 times and respects open melds', () => {
    const openMelds = [makeMeld('pong', ['E', 'E', 'E'])]
    // 10 concealed tiles = 3 melds + 1 wait
    const tenpaiWithOpen: MahjongTileCode[] = [
      '1p', '2p', '3p',
      '5s', '6s', '7s',
      '2m', '2m', '2m',
      '2m', // 4th copy of 2m -> cannot wait on a 5th 2m!
    ]
    expect(findWaitingTiles(tenpaiWithOpen, openMelds)).toEqual([])

    const cleanSingleWait: MahjongTileCode[] = [
      '1p', '2p', '3p',
      '5s', '6s', '7s',
      '2m', '2m', '2m',
      'G',
    ]
    expect(findWaitingTiles(cleanSingleWait, openMelds)).toEqual(['G'])
  })

  it('recommends a Tenpai-forming discard when 1 tile away', () => {
    const hand14: MahjongTileCode[] = [
      '1m', '2m', '3m',
      '4p', '5p', '6p',
      '7s', '8s', '9s',
      'R', 'R',
      '4m', '5m',
      'N', // isolated discard -> dropping N yields 3m/6m Tenpai
    ]
    const advice = recommendMahjongDiscard(hand14)
    expect(advice).not.toBeNull()
    expect(advice?.isTenpaiDiscard).toBe(true)
    expect(advice?.recommendedCode).toBe('N')
    expect(advice?.waitsAfterDiscard).toEqual(['3m', '6m'])
  })
})

describe('Mahjong VIP Pong / Chow / Kong claim validators', () => {
  it('validates Pong claims (2+ matching tiles in concealed hand)', () => {
    expect(canClaimPong(['5m', '5m', '1p', 'G'], '5m')).toBe(true)
    expect(canClaimPong(['5m', '5m', '5m', '1p'], '5m')).toBe(true)
    expect(canClaimPong(['5m', '1p', 'G'], '5m')).toBe(false)
  })

  it('validates Kong claims (3+ matching tiles in concealed hand)', () => {
    expect(canClaimKong(['G', 'G', 'G', '1p'], 'G')).toBe(true)
    expect(canClaimKong(['G', 'G', '1p', '2p'], 'G')).toBe(false)
  })

  it('validates Chow claims for numbered suits only and returns exact sequence pairs', () => {
    const hand: MahjongTileCode[] = ['3m', '4m', '6m', '7m', 'E', 'S', 'R', 'G']
    expect(canClaimChow(hand, '5m')).toBe(true)
    expect(getChowOptions(hand, '5m')).toEqual([
      ['3m', '4m'],
      ['4m', '6m'],
      ['6m', '7m'],
    ])

    // Cross-suit cannot Chow
    expect(canClaimChow(['8m', '9m', '2p'], '1p')).toBe(false)
    // Winds & Dragons can NEVER Chow
    expect(canClaimChow(['E', 'S', 'W', 'N'], 'W')).toBe(false)
    expect(canClaimChow(['R', 'G', 'Wh'], 'G')).toBe(false)
  })
})

describe('Mahjong VIP Fan / Yaku multiplier scoring (2× through 50×)', () => {
  it('exposes the calibrated 2× / 4× / 8× / 16× / 50× payout ladder', () => {
    expect(MAHJONG_FAN_LADDER.map((r) => r.multiplier)).toEqual([50, 16, 8, 4, 2])
  })

  it('scores Chicken Hand / Standard Hu at 2×', () => {
    const hand: MahjongTileCode[] = [
      '1m', '2m', '3m',
      '4p', '5p', '6p',
      '7s', '7s', '7s',
      'E', 'E', 'E',
      '9m', '9m',
    ]
    const res = scoreMahjongFan(hand)
    expect(res.isWin).toBe(true)
    expect(res.multiplier).toBe(2)
  })

  it('scores All Chows (Ping Hu) and Dragon Pong at 4×', () => {
    const allChows: MahjongTileCode[] = [
      '1m', '2m', '3m',
      '4m', '5m', '6m',
      '2p', '3p', '4p',
      '6s', '7s', '8s',
      '9p', '9p',
    ]
    const chowRes = scoreMahjongFan(allChows)
    expect(chowRes.isWin).toBe(true)
    expect(chowRes.multiplier).toBe(4)
    expect(chowRes.tierName).toContain('All Chows')

    const dragonPong: MahjongTileCode[] = [
      '1m', '2m', '3m',
      '4p', '5p', '6p',
      '7s', '8s', '9s',
      'R', 'R', 'R',
      '2m', '2m',
    ]
    const dragonRes = scoreMahjongFan(dragonPong)
    expect(dragonRes.isWin).toBe(true)
    expect(dragonRes.multiplier).toBe(4)
    expect(dragonRes.tierName).toContain('Dragon Pong')
  })

  it('scores All Pongs (Dui Dui Hu) and Half Flush (Hun Yi Se) at 8×', () => {
    const allPongs: MahjongTileCode[] = [
      '1m', '1m', '1m',
      '5p', '5p', '5p',
      '9s', '9s', '9s',
      'W', 'W', 'W',
      '2p', '2p',
    ]
    const pongRes = scoreMahjongFan(allPongs)
    expect(pongRes.isWin).toBe(true)
    expect(pongRes.multiplier).toBe(8)
    expect(pongRes.tierName).toContain('All Pongs')

    const halfFlush: MahjongTileCode[] = [
      '1s', '2s', '3s',
      '4s', '5s', '6s',
      '7s', '8s', '9s',
      'E', 'E', 'E',
      '5s', '5s',
    ]
    const halfRes = scoreMahjongFan(halfFlush)
    expect(halfRes.isWin).toBe(true)
    expect(halfRes.multiplier).toBe(8)
    expect(halfRes.tierName).toContain('Half Flush')
  })

  it('selects highest-value decomposition when a hand splits multiple ways', () => {
    // 2m×3 + 3m×3 + 4m×3 can be 3 chows OR 3 pongs; with 5p×3 + 9s×2, 4 pongs scores 8×!
    const ambiguousHand: MahjongTileCode[] = [
      '2m', '2m', '2m',
      '3m', '3m', '3m',
      '4m', '4m', '4m',
      '5p', '5p', '5p',
      '9s', '9s',
    ]
    const res = scoreMahjongFan(ambiguousHand)
    expect(res.isWin).toBe(true)
    expect(res.multiplier).toBe(8)
    expect(res.tierName).toContain('All Pongs')
  })

  it('scores Seven Pairs (Qi Dui) and Full Flush (Qing Yi Se) at 16×', () => {
    const sevenPairs: MahjongTileCode[] = [
      '1m', '1m', '4m', '4m', '2p', '2p', '8p', '8p', '3s', '3s', 'S', 'S', 'Wh', 'Wh',
    ]
    const spRes = scoreMahjongFan(sevenPairs)
    expect(spRes.isWin).toBe(true)
    expect(spRes.multiplier).toBe(16)
    expect(spRes.tierName).toContain('Seven Pairs')

    const fullFlush: MahjongTileCode[] = [
      '1p', '2p', '3p',
      '2p', '3p', '4p',
      '5p', '6p', '7p',
      '8p', '8p', '8p',
      '9p', '9p',
    ]
    const ffRes = scoreMahjongFan(fullFlush)
    expect(ffRes.isWin).toBe(true)
    expect(ffRes.multiplier).toBe(16)
    expect(ffRes.tierName).toContain('Full Flush')
  })

  it('scores Big Three Dragons and Thirteen Orphans at 50×', () => {
    const bigThreeDragons: MahjongTileCode[] = [
      'R', 'R', 'R',
      'G', 'G', 'G',
      'Wh', 'Wh', 'Wh',
      '1m', '2m', '3m',
      '5p', '5p',
    ]
    const btdRes = scoreMahjongFan(bigThreeDragons)
    expect(btdRes.isWin).toBe(true)
    expect(btdRes.multiplier).toBe(50)
    expect(btdRes.tierName).toBe('Big Three Dragons')

    // Also works when dragons are open melds
    const openDragonMelds: MahjongMeld[] = [
      makeMeld('pong', ['R', 'R', 'R']),
      makeMeld('kong', ['G', 'G', 'G', 'G']),
    ]
    const openBtdRes = scoreMahjongFan(['Wh', 'Wh', 'Wh', '4s', '5s', '6s', '2m', '2m'], openDragonMelds)
    expect(openBtdRes.isWin).toBe(true)
    expect(openBtdRes.multiplier).toBe(50)

    const thirteenOrphans: MahjongTileCode[] = [
      '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'R', 'G', 'Wh', '1m',
    ]
    const orphanRes = scoreMahjongFan(thirteenOrphans)
    expect(orphanRes.isWin).toBe(true)
    expect(orphanRes.multiplier).toBe(50)
    expect(orphanRes.tierName).toBe('Thirteen Orphans')
  })

  it('returns 0× non-win for invalid hands', () => {
    const res = scoreMahjongFan(['1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', 'E', 'S', 'W', 'N'])
    expect(res.isWin).toBe(false)
    expect(res.multiplier).toBe(0)
  })
})

describe('Mahjong VIP compliance & Live2D host guardrails', () => {
  it('enforces zero Math.random(), zero direct localStorage writes, zero flat SVG art, and zero forbidden wording', () => {
    const gameSrc = readFileSync(resolve(ROOT, 'src/games/tables/MahjongVipGame.tsx'), 'utf8')
    const hostSrc = readFileSync(resolve(ROOT, 'src/ui/Live2DTableHost.tsx'), 'utf8')

    expect(gameSrc).not.toMatch(/\bMath\.random\s*\(/)
    expect(hostSrc).not.toMatch(/\bMath\.random\s*\(/)

    expect(gameSrc).not.toMatch(/\blocalStorage\s*\.\s*(setItem|removeItem|clear)\s*\(/)
    expect(hostSrc).not.toMatch(/\blocalStorage\s*\.\s*(setItem|removeItem|clear)\s*\(/)

    // Zero flat SVG game art in MahjongVipGame
    expect(gameSrc).not.toMatch(/<svg[\s>]/i)

    // Zero Practice / Simulator / Demo gameplay wording
    expect(gameSrc).not.toMatch(/\b(practice|simulator|demo)\b/i)

    // Responsive, mobile thumb-dock, out-of-flow banner, and Live2D host wiring
    expect(gameSrc).toContain('hostId="mahjong"')
    expect(gameSrc).toContain('data-mobile-thumb-bar="mahjong-vip-actions"')
    expect(gameSrc).toContain('overflow-x-clip')
    expect(gameSrc).toContain('pointer-events-none absolute inset-x-0 top-2.5')

    // Mei-Ling Emerald-Gold Qipao Live2D Dealer profile in Live2DTableHost
    expect(hostSrc).toContain("'mahjong'")
    expect(hostSrc).toContain("name: 'Mei-Ling'")
    expect(hostSrc).toContain("title: 'Jade Qipao Host'")
    expect(hostSrc).toContain('/assets/games/hosts/host-mahjong-idle.webp?v=2180')
    expect(hostSrc).toContain('/assets/games/hosts/host-mahjong-win.webp?v=2180')
    expect(hostSrc).toContain("accentHex: '#34d399'")
    expect(hostSrc).toContain("secondaryHex: '#f5cf6b'")
    expect(hostSrc).toContain("emblem: '發🀄'")
  })
})
