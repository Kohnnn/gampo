import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(process.cwd())

function readSrc(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8')
}

describe('Zero-drift gameplay popup invariants', () => {
  it('reserves stable scrollbar gutter globally in theme.css', () => {
    const css = readSrc('src/styles/theme.css')
    expect(css).toMatch(/html\s*\{[^}]*scrollbar-gutter:\s*stable/s)
  })

  it('locks CasinoShell quick dock height on non-lobby routes', () => {
    const src = readSrc('src/ui/CasinoShell.tsx')
    expect(src).toContain("location.pathname !== '/'")
    expect(src).toMatch(/className="[^"]*\bh-11\b[^"]*overflow-y-hidden/)
  })

  it('renders GameWorkspace hypeChip out-of-flow and keeps bottom utility bar single-row', () => {
    const src = readSrc('src/ui/GameWorkspace.tsx')
    expect(src).toMatch(/pointer-events-none absolute bottom-\[54px\][^>]*>[\s\S]*?\{hypeChip &&/)
    expect(src).toMatch(/flex h-12 min-h-\[48px\] flex-nowrap items-center justify-between/)
  })

  it('keeps BetDock quick stakes always populated and swaps manual CTA in-place for collect', () => {
    const src = readSrc('src/ui/BetDock.tsx')
    expect(src).not.toContain('if (balance < 5000) return []')
    expect(src).not.toContain('{quickStakes.length > 0 && (')
    expect(src).toContain(') : activeRound && onCashOut ? (')
    expect(src).not.toContain('{activeRound && onCashOut && (')
  })

  it('keeps SlotCinemaConsole quick stakes populated below 5000 GC', () => {
    const src = readSrc('src/ui/SlotCinemaConsole.tsx')
    expect(src).not.toContain('if (balance < 5000) return []')
    expect(src).not.toContain('{quickStakes.length > 0 && (')
  })

  it('keeps Live2DTableHost speech bubble locked to fixed height', () => {
    const src = readSrc('src/ui/Live2DTableHost.tsx')
    expect(src).toMatch(/className="relative flex h-6 items-center overflow-hidden"/)
  })

  it('renders transient game callout banners out-of-flow instead of shifting cards or boards', () => {
    const baccarat = readSrc('src/games/tables/BaccaratGame.tsx')
    expect(baccarat).toMatch(/\{naturalBanner && !squeezing && \([\s\S]{0,420}pointer-events-none absolute/)

    const blackjack = readSrc('src/games/tables/BlackjackGame.tsx')
    expect(blackjack).toMatch(/pointer-events-none absolute inset-x-3 top-14[\s\S]*?sideBetPopWins\.length > 0[\s\S]*?hasNaturalBlackjackBanner/)
    expect(blackjack).toMatch(/insurancePrompt && hands\[0\][\s\S]{0,420}pointer-events-auto absolute/)

    const war = readSrc('src/games/tables/CasinoWarGame.tsx')
    expect(war).toMatch(/\{phase === 'tie' && \([\s\S]{0,420}pointer-events-none absolute/)

    const videoPoker = readSrc('src/games/tables/VideoPokerGame.tsx')
    expect(videoPoker).toMatch(/\{jackpotBanner && \([\s\S]{0,420}pointer-events-none absolute/)

    const plinko = readSrc('src/games/showcase/PlinkoGame.tsx')
    expect(plinko).toMatch(/\{barrageAlert && \([\s\S]{0,240}pointer-events-none absolute/)

    const pixiSlot = readSrc('src/engines/slot/PixiSlotCabinet.tsx')
    expect(pixiSlot).toMatch(/data-left-wing-mechanic-toast="true"[\s\S]{0,240}pointer-events-none absolute/)
  })

  it('renders Live Game Show payout banners out-of-flow over status bars', () => {
    const showFiles = [
      'src/games/showcase/CrazyPachinkoGame.tsx',
      'src/games/showcase/MegaBallGame.tsx',
      'src/games/wheels/CrazyWheelGame.tsx',
      'src/games/wheels/MetropolisTycoonGame.tsx',
    ]
    for (const file of showFiles) {
      const src = readSrc(file)
      expect(src, `${file} should float settled payout ribbon out-of-flow`).toMatch(
        /pointer-events-none absolute inset-x-0 bottom-\[calc\(100%\+6px\)\]/,
      )
    }
  })

  it('keeps Keno orb strip and hover probability strip permanently mounted with fixed height', () => {
    const keno = readSrc('src/games/grids/KenoGame.tsx')
    expect(keno).toMatch(/className="flex h-10 items-center gap-2 rounded-xl border border-amber-400\/20/)
    expect(keno).toMatch(/mb-2 flex h-8 items-center justify-between/)
  })
})
