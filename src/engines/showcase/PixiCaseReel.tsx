import { useEffect, useRef } from 'react'
import { Graphics, Text } from 'pixi.js'
import { nextInt } from '../../core/rng'
import { addTicker, clamp, mountPixiScene } from './pixiShared'

export interface CaseReelItem {
  id: string
  label: string
  rarity?: string
  color?: number
  image?: string
  valueGc?: number
}

export interface PixiCaseReelProps {
  items?: CaseReelItem[]
  spinning?: boolean
  selectedIndex?: number
  durationMs?: number
  compact?: boolean
  height?: number
  accentHex?: string
  seatLabel?: string
  className?: string
  onDrop?: (item: CaseReelItem) => void
}

const defaults: CaseReelItem[] = [
  { id: 'common', label: 'Mil-Spec Finish', rarity: 'rare', color: 0x38bdf8, valueGc: 1.4 },
  { id: 'epic', label: 'Restricted Finish', rarity: 'epic', color: 0xa855f7, valueGc: 3.4 },
  { id: 'legendary', label: 'Classified Finish', rarity: 'legendary', color: 0xd32ce6, valueGc: 11 },
  { id: 'mythic', label: 'Covert Finish', rarity: 'mythic', color: 0xeb4b4b, valueGc: 32 },
]

export function PixiCaseReel({
  items = defaults,
  spinning = false,
  selectedIndex,
  durationMs = 2600,
  compact = false,
  height,
  seatLabel,
  className,
  onDrop,
}: PixiCaseReelProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const onDropRef = useRef(onDrop)
  onDropRef.current = onDrop

  const resolvedHeight = height ?? (compact ? 132 : 210)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    const source = items.length ? items : defaults
    let dispose: (() => void) | undefined
    let cancelled = false

    const selected = clamp(
      Number.isFinite(selectedIndex) ? Math.floor(selectedIndex as number) : nextInt('case-reel:drop', source.length),
      0,
      source.length - 1,
    )

    // Pre-build a deterministic visual strip so the reel scrolls cleanly across 28 tiles
    // and decelerates directly onto `selected` at center index 0.
    const totalScrollTiles = Math.max(18, Math.min(34, source.length * 2 + 12))
    const strip: CaseReelItem[] = Array.from({ length: totalScrollTiles + 16 }, (_, idx) => {
      if (idx === totalScrollTiles) return source[selected]
      return source[(idx * 7 + selected + 3) % source.length]
    })

    void mountPixiScene(host, (app, root, width, heightPx, subscribeResize) => {
      const bg = new Graphics()
      const reelMask = new Graphics()
      const reelFrame = new Graphics()
      const reelStrip = new Graphics()
      const needle = new Graphics()
      const glowBar = new Graphics()
      const caption = new Text({
        text: '',
        style: {
          fill: 0xfef08a,
          fontSize: compact ? 11 : 13,
          fontWeight: '700',
        },
      })
      caption.anchor.set(0.5)

      reelStrip.mask = reelMask
      root.addChild(bg, reelFrame, reelMask, reelStrip, glowBar, needle, caption)

      let curW = Math.max(1, width)
      let curH = Math.max(1, heightPx)
      let elapsed = 0
      let done = !spinning
      const tileW = compact ? 102 : 126
      const tileH = compact ? 74 : 104
      const gap = 8
      const stride = tileW + gap
      const startOffset = spinning ? 0 : totalScrollTiles * stride
      let currentOffset = startOffset

      const draw = (w: number, h: number) => {
        if (w <= 0 || h <= 0) return
        curW = w
        curH = h
        const cy = compact ? h * 0.48 : h * 0.46
        const viewport = Math.max(180, w - 16)
        const boxH = tileH + 22

        bg.clear().roundRect(0, 0, w, h, 14).fill({ color: 0x0f212e, alpha: 0.98 })

        reelFrame
          .clear()
          .roundRect((w - viewport) / 2, cy - boxH / 2, viewport, boxH, 12)
          .fill({ color: 0x132634, alpha: 0.98 })
          .stroke({ color: 0x2f4553, width: 1.5, alpha: 0.95 })

        reelMask
          .clear()
          .roundRect((w - viewport) / 2 + 2, cy - boxH / 2 + 2, viewport - 4, boxH - 4, 10)
          .fill({ color: 0xffffff })

        reelStrip.removeChildren().forEach((child) => child.destroy())
        reelStrip.clear()

        const centerX = w / 2
        const halfVisible = Math.ceil(viewport / stride / 2) + 2
        const centerTileIdx = Math.round(currentOffset / stride)
        const minIdx = Math.max(0, centerTileIdx - halfVisible)
        const maxIdx = Math.min(strip.length - 1, centerTileIdx + halfVisible)

        for (let i = minIdx; i <= maxIdx; i++) {
          const entry = strip[i]
          const x = centerX + i * stride - currentOffset
          const tint = entry.color ?? 0x38bdf8
          const isWinnerTile = done && i === totalScrollTiles

          reelStrip
            .roundRect(x - tileW / 2, cy - tileH / 2, tileW, tileH, 10)
            .fill({ color: 0x1a2c38, alpha: 0.96 })
            .stroke({ color: tint, width: isWinnerTile ? 2.5 : 1.5, alpha: isWinnerTile ? 1 : 0.72 })

          // Rarity glow accent bar at bottom of tile
          reelStrip
            .roundRect(x - tileW / 2 + 4, cy + tileH / 2 - 7, tileW - 8, 4, 2)
            .fill({ color: tint, alpha: 0.95 })

          // Subtle top rarity wash
          reelStrip
            .roundRect(x - tileW / 2 + 2, cy - tileH / 2 + 2, tileW - 4, tileH * 0.34, 8)
            .fill({ color: tint, alpha: isWinnerTile ? 0.28 : 0.14 })

          const labelText = new Text({
            text: entry.label.length > 22 ? `${entry.label.slice(0, 20)}…` : entry.label,
            style: {
              fill: 0xffffff,
              fontSize: compact ? 10 : 11,
              fontWeight: '700',
              align: 'center',
              wordWrap: true,
              wordWrapWidth: tileW - 14,
            },
          })
          labelText.anchor.set(0.5)
          labelText.position.set(x, cy - (compact ? 6 : 8))
          reelStrip.addChild(labelText)

          if (typeof entry.valueGc === 'number') {
            const valText = new Text({
              text: `${entry.valueGc.toFixed(1)} GC`,
              style: {
                fill: 0x00e701,
                fontSize: compact ? 9 : 10,
                fontWeight: '800',
              },
            })
            valText.anchor.set(0.5)
            valText.position.set(x, cy + tileH / 2 - (compact ? 17 : 20))
            reelStrip.addChild(valText)
          }
        }

        // Center selector needle & vertical laser line
        const winnerColor = done ? (source[selected]?.color ?? 0x00e701) : 0xf5c451
        needle
          .clear()
          .moveTo(centerX, cy - boxH / 2 - 3)
          .lineTo(centerX, cy + boxH / 2 + 3)
          .stroke({ color: winnerColor, width: 2.5, alpha: 0.95 })
          .moveTo(centerX, cy - boxH / 2 + 6)
          .lineTo(centerX - 8, cy - boxH / 2 - 7)
          .lineTo(centerX + 8, cy - boxH / 2 - 7)
          .closePath()
          .fill({ color: winnerColor })
          .moveTo(centerX, cy + boxH / 2 - 6)
          .lineTo(centerX - 8, cy + boxH / 2 + 7)
          .lineTo(centerX + 8, cy + boxH / 2 + 7)
          .closePath()
          .fill({ color: winnerColor })

        glowBar
          .clear()
          .rect((w - viewport) / 2, cy - boxH / 2, viewport, 2)
          .fill({ color: winnerColor, alpha: done ? 0.65 : 0.25 })

        caption.position.set(w / 2, h - (compact ? 11 : 16))
        if (done && source[selected]) {
          const item = source[selected]
          caption.text = seatLabel
            ? `${seatLabel}: ${item.label}${item.valueGc ? ` · ${item.valueGc.toFixed(2)} GC` : ''}`
            : `${item.label}${item.valueGc ? ` · ${item.valueGc.toFixed(2)} GC` : ''}`
        } else if (seatLabel) {
          caption.text = `${seatLabel} · Spinning…`
        } else {
          caption.text = ''
        }
      }

      const unsubscribe = subscribeResize(draw)
      draw(width, heightPx)

      const removeTicker = addTicker(app, (ticker) => {
        if (done) return
        elapsed += ticker.deltaMS
        const safeDuration = Math.max(350, durationMs)
        const t = clamp(elapsed / safeDuration, 0, 1)
        const ease = 1 - Math.pow(1 - t, 3.6)
        currentOffset = ease * (totalScrollTiles * stride)
        draw(curW, curH)
        glowBar.alpha = 0.25 + Math.sin(elapsed / 95) * 0.2
        if (t >= 1) {
          done = true
          currentOffset = totalScrollTiles * stride
          draw(curW, curH)
          onDropRef.current?.(source[selected])
        }
      })

      return () => {
        unsubscribe()
        removeTicker()
      }
    }).then((cleanup) => {
      if (cancelled) cleanup()
      else dispose = cleanup
    })

    return () => {
      cancelled = true
      dispose?.()
    }
  }, [items, spinning, selectedIndex, durationMs, compact, seatLabel])

  return (
    <div
      ref={hostRef}
      className={className}
      style={{ minHeight: resolvedHeight, height: resolvedHeight, width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 14 }}
      aria-label={seatLabel ? `${seatLabel} case opening reel` : 'Case opening reel'}
    />
  )
}
