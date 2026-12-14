import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SLOT_TEMPLATES } from './slotFactory'
import { resolveImage } from '../../../utils/assetPaths'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

describe('Slots asset preloading & template path resolution', () => {
    it('resolves every template backdrop and symbol asset to an existing file in public/', () => {
        expect(SLOT_TEMPLATES.length).toBeGreaterThanOrEqual(20)
        for (const tpl of SLOT_TEMPLATES) {
            const rawUrls = [tpl.backdrop, ...(tpl.symbols || []).map(s => s.asset)].filter(Boolean)
            for (const raw of rawUrls) {
                const resolved = resolveImage(raw)
                const diskPath = path.join(ROOT, 'public', resolved.replace(/^\//, ''))
                expect(fs.existsSync(diskPath), `${tpl.id}: ${raw} -> ${resolved}`).toBe(true)
            }
        }
    })

    it('routes SlotsGame preload URLs through resolveImage', () => {
        const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'SlotsGame.jsx'), 'utf8')
        expect(src).toContain('config.symbols || []).map(item => resolveImage(item.asset))')
    })
})
