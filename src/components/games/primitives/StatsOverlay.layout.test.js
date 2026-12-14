import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const GAMES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('Shared GameShell / StatsOverlay / circular wheel CSS contracts', () => {
    it('stacks .stats-overlay rows vertically and keeps .bp-play out of sticky overlap', () => {
        const primitivesCss = fs.readFileSync(path.join(GAMES_DIR, 'primitives', 'primitives.css'), 'utf8')
        expect(primitivesCss).toMatch(/\.stats-overlay\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s)
        expect(primitivesCss).toMatch(/\.so-card\s*\{[^}]*min-width:\s*0/s)
        expect(primitivesCss).not.toMatch(/\.bp-play\s*\{[^}]*position:\s*sticky/s)
        expect(primitivesCss).toMatch(/@media\s*\(min-width:\s*1560px\)/)
    })

    it('uses solid borders (never square border-image) on circular game wheels/orbs', () => {
        for (const rel of ['wheel/wheel.css', 'color/color.css', 'guess/guess.css', 'roulette/roulette.css']) {
            const css = fs.readFileSync(path.join(GAMES_DIR, rel), 'utf8')
            expect(css, rel).not.toContain('border-image:')
        }
    })
})
