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

    it('keeps 769px..1559px desktop game shells scrollable without crushing .gs-layout rows or /cases categories', () => {
        const primitivesCss = fs.readFileSync(path.join(GAMES_DIR, 'primitives', 'primitives.css'), 'utf8')
        expect(primitivesCss).toMatch(/@media\s*\(min-width:\s*769px\)\s*and\s*\(max-width:\s*1559px\)\s*\{[\s\S]*\.game-shell\[data-primary-stage\]\s*\.gs-layout/)
        expect(primitivesCss).toMatch(/@media\s*\(min-width:\s*769px\)\s*and\s*\(max-width:\s*1559px\)\s*\{[\s\S]*grid-template-rows:\s*auto auto;/)
        const casesCss = fs.readFileSync(path.join(GAMES_DIR, 'cases', 'cases.css'), 'utf8')
        expect(casesCss).toMatch(/@container\s*\(max-width:\s*740px\)\s*\{[\s\S]*\.cases-category-row/)
    })

    it('places /cases @container (max-width: 740px) after desktop columns and keeps [data-primary-stage] panel scrollable at 769px..1559px', () => {
        const casesCss = fs.readFileSync(path.join(GAMES_DIR, 'cases', 'cases.css'), 'utf8')
        const desktopIdx = casesCss.indexOf('repeat(4, minmax(122px, 1fr))')
        const containerIdx = casesCss.indexOf('@container (max-width: 740px)')
        expect(desktopIdx).toBeGreaterThan(-1)
        expect(containerIdx).toBeGreaterThan(desktopIdx)
        const primitivesCss = fs.readFileSync(path.join(GAMES_DIR, 'primitives', 'primitives.css'), 'utf8')
        expect(primitivesCss).toMatch(/@media\s*\(min-width:\s*769px\)\s*and\s*\(max-height:\s*920px\)/)
        expect(primitivesCss).toMatch(/@media\s*\(min-width:\s*769px\)\s*and\s*\(max-width:\s*1559px\)[\s\S]*\.game-shell\[data-primary-stage\]\s*\.gs-panel[\s\S]*overflow-y:\s*auto/)
    })

    it('places compact @media (min-width: 769px) and (max-height: 920px) .bp-play rule after base .bp-play', () => {
        const primitivesCss = fs.readFileSync(path.join(GAMES_DIR, 'primitives', 'primitives.css'), 'utf8')
        const basePlayIdx = primitivesCss.indexOf('.bp-play {')
        const compactIdx = primitivesCss.lastIndexOf('@media (min-width: 769px) and (max-height: 920px)')
        expect(basePlayIdx).toBeGreaterThan(-1)
        expect(compactIdx).toBeGreaterThan(basePlayIdx)
        expect(primitivesCss.slice(compactIdx)).toMatch(/\.bp-play\s*\{/ )
    })
})
