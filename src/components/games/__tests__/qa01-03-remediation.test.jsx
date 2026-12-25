import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { shouldHandleShortcut } from '../primitives/BetPanel'
import { isOpenDialogPresent } from '../primitives/HotkeyHelp'
import { nextStepQuote } from '../primitives/autoAccounting'
import EducationPanel from '../../EducationPanel'
import WinPathOverlay from '../primitives/WinPathOverlay'
import { getSlotTemplate } from '../slots/slotFactory'
import { analyzeSettlement } from '../../../sportsbook/sportsbookEducation'
import MyBetsPanel from '../../../sportsbook/components/MyBetsPanel'

describe('Phase 01–03 remediation contracts (#30–#36)', () => {
    it('blocks Shift+Space and open Game tools menu from firing paid shortcuts (QA028)', () => {
        expect(shouldHandleShortcut({ key: ' ', shiftKey: true, repeat: false, defaultPrevented: false, target: null })).toBe(false)
        expect(shouldHandleShortcut({ key: ' ', shiftKey: false, repeat: false, defaultPrevented: false, target: null })).toBe(true)

        const menuEl = {
            getAttribute: () => null,
            ownerDocument: { defaultView: { getComputedStyle: () => ({ display: 'flex', visibility: 'visible', pointerEvents: 'auto', opacity: '1' }) } },
        }
        const fakeDoc = {
            querySelectorAll: selector => (selector.includes('.gt-popover[role="menu"]') ? [menuEl] : []),
        }
        expect(isOpenDialogPresent(fakeDoc)).toBe(true)
    })

    it('rejects probability > 1 in nextStepQuote and prevents GC NaN / 99% fallback in EducationPanel (QA009/QA036)', () => {
        expect(nextStepQuote({ probability: 1.5, payoutMultiplier: 2 })).toBeNull()
        expect(nextStepQuote({ probability: NaN, payoutMultiplier: 2 })).toBeNull()

        const htmlLoading = renderToStaticMarkup(
            <EducationPanel definition={{ name: 'Cases', rtp: null, houseEdge: null }} betAmount={5} />,
        )
        expect(htmlLoading).toContain('Unavailable')
        expect(htmlLoading).not.toContain('99.00%')

        const htmlInvalidProb = renderToStaticMarkup(
            <EducationPanel
                definition={{ name: 'Dino', rtp: 0.99, houseEdge: 0.01 }}
                betAmount={5}
                conditionalDecision={{ probability: NaN, payoutMultiplier: 1.38 }}
            />,
        )
        expect(htmlInvalidProb).not.toContain('NaN')
    })

    it('uses userSpaceOnUse on WinPathOverlay SVG filter so horizontal line wins stay visible (QA005)', () => {
        const html = renderToStaticMarkup(<WinPathOverlay wins={[]} cellPositions={[]} />)
        expect(html).toContain('filterUnits="userSpaceOnUse"')
    })

    it('keeps Bars BELL, CHRY, and COIN on distinct assets post-applyRankArt and lifts Coop token above img (QA022)', () => {
        const bars = getSlotTemplate('bars')
        const bell = bars.symbols.find(s => s.id === 'bell')
        const cherry = bars.symbols.find(s => s.id === 'cherry')
        const coin = bars.symbols.find(s => s.id === 'coin')
        expect(new Set([bell.asset, cherry.asset, coin.asset]).size).toBe(3)

        const slotsCss = readFileSync(fileURLToPath(new URL('../slots/slots.css', import.meta.url)), 'utf8')
        const tokenStart = slotsCss.indexOf('.slot-symbol-token {')
        const tokenBlock = slotsCss.slice(tokenStart, slotsCss.indexOf('}', tokenStart))
        expect(tokenBlock).toContain('z-index: 4;')
    })

    it('keeps Limbo multiplier upright on dark interior backing and fixes CoinFlip & Color Pick CSS (QA003/QA004/QA014)', () => {
        const limboCss = readFileSync(fileURLToPath(new URL('../limbo/limbo.css', import.meta.url)), 'utf8')
        expect(limboCss).toContain('.limbo-ring::after')
        expect(limboCss).toContain('.limbo-ring::before')
        expect(limboCss).not.toMatch(/\.limbo-ring\s*\{[^}]*limboRingSpin/)

        const coinCss = readFileSync(fileURLToPath(new URL('../coinflip/coinflip.css', import.meta.url)), 'utf8')
        expect(coinCss).not.toContain('mix-blend-mode: multiply')
        expect(coinCss).toContain('--coin-spin-end')
        expect(coinCss).toContain('-webkit-backface-visibility: hidden')

        const colorCss = readFileSync(fileURLToPath(new URL('../color/color.css', import.meta.url)), 'utf8')
        expect(colorCss).toContain('#e23d4f 0deg 90deg, #3d7dff 90deg 180deg, #00c781 180deg 270deg, #ffcf5a 270deg 360deg')
        expect(colorCss).toContain('.color-stage-choices')
        expect(colorCss).toContain(':focus-visible')
    })

    it('labels active System 2 tickets conditionally in MyBetsPanel and reviews score-settled legs accurately (QA043)', () => {
        const activeTicket = {
            id: 't-sys2',
            mode: 'system-2',
            status: 'active',
            stake: 15,
            estimatedPayout: 48,
            acceptedAt: Date.now(),
            legs: [
                { selectionId: 's1', label: 'Team A', acceptedOdds: 2.0 },
                { selectionId: 's2', label: 'Team B', acceptedOdds: 2.5 },
                { selectionId: 's3', label: 'Team C', acceptedOdds: 3.0 },
            ],
        }
        const html = renderToStaticMarkup(<MyBetsPanel tickets={[activeTicket]} events={[]} />)
        expect(html).toContain('All legs win: GC 48.00')
        expect(html).not.toContain('Est. GC 48.00')

        const settledTicket = {
            id: 't-sys2-settled',
            mode: 'system-2',
            status: 'settled',
            stake: 15,
            payout: 25,
            profit: 10,
            legs: [
                { selectionId: 's1', label: 'Team A', acceptedOdds: 2.0, status: 'won' },
                { selectionId: 's2', label: 'Team B', acceptedOdds: 2.5, status: 'won' },
                { selectionId: 's3', label: 'Team C', acceptedOdds: 3.0, status: 'lost' },
            ],
        }
        const analysis = analyzeSettlement(settledTicket)
        expect(analysis.legRows.map(r => r.result)).toEqual(['won', 'won', 'lost'])
        expect(analysis.legRows[0].returnRole).toContain('1/2 paid combos')
        expect(analysis.legRows[2].returnRole).toContain('0/2 paid combos')
    })
})
