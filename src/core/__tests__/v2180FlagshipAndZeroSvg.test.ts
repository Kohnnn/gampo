import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(process.cwd())

function readProjectFile(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8')
}

function collectTsFiles(dirPath: string): string[] {
  const results: string[] = []
  const stack: string[] = [dirPath]

  while (stack.length > 0) {
    const current = stack.pop()!
    if (!existsSync(current)) continue
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
        results.push(fullPath)
      }
    }
  }

  return results.sort()
}

const SVG_TAG_RE = new RegExp('<' + 'svg\\b', 'i')
const UNSEEDED_RNG_RE = new RegExp(['Math', 'random'].join('\\.'))

const FLAGSHIP_ARENAS = [
  'src/games/curves/CrashGame.tsx',
  'src/games/grids/MinesGame.tsx',
  'src/games/curves/LeverageArenaGame.tsx',
  'src/games/curves/PulseMarketsGame.tsx',
  'src/games/showcase/PlinkoGame.tsx',
  'src/games/showcase/CaseBattlesGame.tsx',
  'src/games/showcase/SkinJackpotGame.tsx',
] as const

const REQUIRED_WEBP_ASSETS = [
  // Hosts
  'public/assets/games/hosts/host-mahjong-idle.webp',
  'public/assets/games/hosts/host-mahjong-win.webp',
  // Mascots
  'public/assets/games/slots/mascots/jade-qipao-ways.webp',
  'public/assets/games/slots/mascots/jade-qipao-ways-win.webp',
  'public/assets/games/slots/mascots/jade-qipao-ways-wild-splash.webp',
  'public/assets/games/slots/mascots/obsidian-shatter-win.webp',
  // Backdrops
  'public/assets/games/slots/backdrops/jade-qipao-ways.webp',
  // Obsidian Shatter Symbols
  'public/assets/games/slots/obsidian/obsidian-shatter-scatter.webp',
  'public/assets/games/slots/obsidian/obsidian-shatter-bonus.webp',
  'public/assets/games/slots/obsidian/obsidian-shatter-mid1.webp',
  'public/assets/games/slots/obsidian/obsidian-shatter-mid2.webp',
  // Jade Qipao Ways Symbols
  'public/assets/games/slots/qipao/jade-qipao-ways-hero.webp',
  'public/assets/games/slots/qipao/jade-qipao-ways-wild.webp',
  'public/assets/games/slots/qipao/jade-qipao-ways-scatter.webp',
  'public/assets/games/slots/qipao/jade-qipao-ways-bonus.webp',
  'public/assets/games/slots/qipao/jade-qipao-ways-mid1.webp',
  'public/assets/games/slots/qipao/jade-qipao-ways-mid2.webp',
  'public/assets/games/slots/qipao/jade-qipao-ways-mid3.webp',
  'public/assets/games/slots/qipao/slot-rank-jade-qipao-ways-A.webp',
  'public/assets/games/slots/qipao/slot-rank-jade-qipao-ways-K.webp',
  'public/assets/games/slots/qipao/slot-rank-jade-qipao-ways-Q.webp',
  'public/assets/games/slots/qipao/slot-rank-jade-qipao-ways-J.webp',
  'public/assets/games/slots/qipao/slot-rank-jade-qipao-ways-10.webp',
  // Covers
  'public/assets/games/covers/mahjong-vip.webp',
  'public/assets/games/covers/jade-qipao-ways.webp',
  'public/assets/games/covers/derby-live.webp',
  'public/assets/games/covers/baccarat-squeeze.webp',
  'public/assets/games/covers/three-card-poker.webp',
  'public/assets/games/covers/mines.webp',
  'public/assets/games/covers/crash.webp',
  'public/assets/games/covers/plinko.webp',
  'public/assets/games/covers/limbo.webp',
  'public/assets/games/covers/dice.webp',
  'public/assets/games/covers/hilo.webp',
  'public/assets/games/covers/tarot.webp',
  'public/assets/games/covers/diamonds.webp',
  'public/assets/games/covers/tower.webp',
  'public/assets/games/covers/keno.webp',
  'public/assets/games/covers/bars.webp',
  'public/assets/games/covers/gummy-drops.webp',
  'public/assets/games/covers/blue-samurai.webp',
] as const

describe('v2.18.0 Flagship Live2D Hosts, Synergy VFX & Zero-SVG Guardrails', () => {
  it('contains zero inline vector markup across all src/games and src/engines TypeScript files', () => {
    const files = [
      ...collectTsFiles(resolve(ROOT, 'src/games')),
      ...collectTsFiles(resolve(ROOT, 'src/engines')),
    ]
    expect(files.length).toBeGreaterThan(20)

    const offending = files
      .filter((absPath) => SVG_TAG_RE.test(readFileSync(absPath, 'utf8')))
      .map((absPath) => relative(ROOT, absPath))

    expect(offending).toEqual([])
  })

  it('mounts Live2DTableHost with valid hostId, reactive mood, and callout across all 7 flagship arenas', () => {
    for (const relPath of FLAGSHIP_ARENAS) {
      const src = readProjectFile(relPath)

      expect(src, `${relPath} must import Live2DTableHost`).toMatch(
        /import\s*\{[^}]*\bLive2DTableHost\b[^}]*\}\s*from\s*['"][^'"]*Live2DTableHost['"]/,
      )

      const jsxMatch = src.match(/<Live2DTableHost\b[\s\S]*?\/>/)
      expect(jsxMatch, `${relPath} must render <Live2DTableHost ... />`).not.toBeNull()

      const tag = jsxMatch![0]
      expect(tag, `${relPath} must use valid hostId ('gameshow' or 'vault')`).toMatch(
        /\bhostId=(?:\{['"](gameshow|vault)['"]\}|["'](gameshow|vault)["'])/,
      )
      expect(tag, `${relPath} must bind reactive mood prop`).toMatch(/\bmood=\{[^}]+\}/)
      expect(tag, `${relPath} must bind reactive callout prop`).toMatch(/\bcallout=\{[^}]+\}/)
    }
  })

  it('wires PixiSlotCabinet heroine synergy attacks for all three signature VFX presets with zero unseeded RNG', () => {
    const src = readProjectFile('src/engines/slot/PixiSlotCabinet.tsx')

    expect(src).toMatch(
      /\b(?:function\s+spawnHeroineSynergyAttack|const\s+spawnHeroineSynergyAttack\s*=|spawnHeroineSynergyAttack\s*=\s*(?:useCallback|async)?)/,
    )
    expect(src).toMatch(/\bspawnHeroineSynergyAttack\s*\(/)
    expect(src).toMatch(/['"]jade-fan-sweep['"]/)
    expect(src).toMatch(/['"]prism-laser-cascade['"]/)
    expect(src).toMatch(/['"]obsidian-crystal-shockwave['"]/)
    expect(UNSEEDED_RNG_RE.test(src)).toBe(false)
  })

  it('verifies all flagship host, mascot, backdrop, symbol, and cover .webp assets exist and exceed 2048 bytes', () => {
    const missingOrSmall: string[] = []

    for (const relPath of REQUIRED_WEBP_ASSETS) {
      const absPath = resolve(ROOT, relPath)
      if (!existsSync(absPath)) {
        missingOrSmall.push(`${relPath} (missing)`)
        continue
      }
      const size = statSync(absPath).size
      if (size <= 2048) {
        missingOrSmall.push(`${relPath} (${size} bytes)`)
      }
    }

    expect(missingOrSmall).toEqual([])
  })
})
