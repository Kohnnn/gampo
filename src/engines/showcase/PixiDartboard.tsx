import { useEffect, useRef } from 'react'
import { Assets, Container, Graphics, Sprite, Text, Texture } from 'pixi.js'
import { nextRange } from '../../core/rng'
import { addTicker, clamp, mountPixiScene } from './pixiShared'

export interface PixiDartboardProps {
  throwing?: boolean
  multiplier?: number
  chance?: number
  hitOutcome?: boolean | null
  tierLabel?: string
  className?: string
  onHit?: (multiplier: number) => void
}

type HitSpark = {
  graphic: Graphics
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
}

const BOARD_ASSET = '/assets/games/darts/darts-board.webp'

function drawDartPin(g: Graphics, x: number, y: number, scale: number, angle: number) {
  g.clear()
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const tipX = x
  const tipY = y
  const shaftLen = 36 * scale
  const tailX = tipX - cos * shaftLen
  const tailY = tipY - sin * shaftLen
  const midX = tipX - cos * (shaftLen * 0.52)
  const midY = tipY - sin * (shaftLen * 0.52)
  const perpX = -sin
  const perpY = cos

  // Drop shadow on board
  g.moveTo(tipX + 2, tipY + 4)
    .lineTo(tailX + 7 * scale, tailY + 12 * scale)
    .stroke({ color: 0x000000, alpha: 0.42, width: 4 * scale, cap: 'round' })

  // Steel needle tip
  g.moveTo(tipX, tipY)
    .lineTo(tipX - cos * 9 * scale, tipY - sin * 9 * scale)
    .stroke({ color: 0xe2e8f0, width: 2.2 * scale, cap: 'round' })

  // Knurled gold-brass barrel
  g.moveTo(tipX - cos * 8 * scale, tipY - sin * 8 * scale)
    .lineTo(midX, midY)
    .stroke({ color: 0xf5c451, width: 5.5 * scale, cap: 'round' })

  // Carbon shaft
  g.moveTo(midX, midY)
    .lineTo(tailX, tailY)
    .stroke({ color: 0x1e293b, width: 3.2 * scale, cap: 'round' })

  // Emerald & gold flights
  const f1x = tailX + cos * 11 * scale
  const f1y = tailY + sin * 11 * scale
  const wing = 11 * scale
  g.moveTo(f1x, f1y)
    .lineTo(tailX + perpX * wing, tailY + perpY * wing)
    .lineTo(tailX - cos * 6 * scale, tailY - sin * 6 * scale)
    .lineTo(tailX - perpX * wing, tailY - perpY * wing)
    .closePath()
    .fill({ color: 0x10b981, alpha: 0.95 })
    .stroke({ color: 0xfde68a, width: 1.5 * scale })

  // Impact point glint
  g.circle(tipX, tipY, 3 * scale).fill({ color: 0xfef08a, alpha: 0.95 })
}

export function PixiDartboard({
  throwing = false,
  multiplier = 1,
  chance = 0.58,
  hitOutcome = null,
  tierLabel,
  className,
  onHit,
}: PixiDartboardProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const onHitRef = useRef(onHit)
  onHitRef.current = onHit

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let dispose: (() => void) | undefined
    let cancelled = false

    void mountPixiScene(host, (app, root, width, height, subscribeResize) => {
      const bg = new Graphics()
      const rim = new Graphics()
      const boardLayer = new Container()
      const fallbackBoard = new Graphics()
      const targetOverlay = new Graphics()
      const impact = new Graphics()
      const sparkLayer = new Container()
      const dart = new Graphics()
      const caption = new Text({
        text: '',
        style: { fill: 0xfde68a, fontSize: 13, fontWeight: '800', letterSpacing: 0.5 },
      })
      caption.anchor.set(0.5)

      boardLayer.addChild(fallbackBoard)
      root.addChild(bg, rim, boardLayer, targetOverlay, impact, sparkLayer, dart, caption)

      let boardSprite: Sprite | null = null
      let cx = width / 2
      let cy = height / 2
      let boardRadius = clamp(Math.min(width, height) * 0.41, 90, 154)

      const safeChance = clamp(Number.isFinite(chance) ? chance : 0.58, 0.08, 0.95)
      const hitMultiplier = Math.max(1, Number.isFinite(multiplier) ? multiplier : 1)
      const targetFactor = 0.78 * Math.sqrt(safeChance)

      const drawLayout = (w: number, h: number) => {
        cx = w / 2
        cy = h / 2
        boardRadius = clamp(Math.min(w, h) * 0.41, 86, 154)

        bg.clear().rect(0, 0, w, h).fill({ color: 0x060a10, alpha: 0.95 })
        bg.circle(cx, cy, boardRadius * 1.15).fill({ color: 0xf5c451, alpha: 0.05 })

        // Circular brass rim around the dartboard
        rim.clear()
        rim
          .circle(cx, cy, boardRadius + 10)
          .fill({ color: 0x1c150c })
          .stroke({ color: 0xd4a72c, alpha: 0.95, width: 4 })
        rim.circle(cx, cy, boardRadius + 5).stroke({ color: 0xfef3c7, alpha: 0.35, width: 1.5 })
        rim.circle(cx, cy, boardRadius + 14).stroke({ color: 0x926218, alpha: 0.45, width: 2 })

        // Fallback vector dartboard if raster hasn't resolved yet
        fallbackBoard.clear()
        if (!boardSprite) {
          fallbackBoard.circle(cx, cy, boardRadius).fill({ color: 0x1b1917 }).stroke({ color: 0xd4a72c, width: 2 })
          fallbackBoard.circle(cx, cy, boardRadius * 0.78).fill({ color: 0x0f766e, alpha: 0.55 })
          fallbackBoard.circle(cx, cy, boardRadius * 0.48).fill({ color: 0x7f1d1d, alpha: 0.65 })
          fallbackBoard.circle(cx, cy, boardRadius * 0.14).fill({ color: 0xf5c451 })
        } else {
          boardSprite.position.set(cx, cy)
          const diameter = boardRadius * 2
          const scale = diameter / Math.max(1, boardSprite.texture.width, boardSprite.texture.height)
          boardSprite.scale.set(scale)
        }

        // Translucent glowing target zone overlay matching Easy/Med/Hard/Expert chance
        const zoneRadius = boardRadius * targetFactor
        targetOverlay.clear()
        targetOverlay
          .circle(cx, cy, zoneRadius)
          .fill({ color: 0x34d399, alpha: 0.18 })
          .stroke({ color: 0x6ee7b7, alpha: 0.92, width: 2.5 })
        targetOverlay
          .circle(cx, cy, zoneRadius + 5)
          .stroke({ color: 0xf5c451, alpha: 0.35, width: 1.5 })

        // Subtle aiming crosshairs inside target zone
        const crossLen = Math.min(14, zoneRadius * 0.42)
        targetOverlay
          .moveTo(cx - crossLen, cy)
          .lineTo(cx + crossLen, cy)
          .moveTo(cx, cy - crossLen)
          .lineTo(cx, cy + crossLen)
          .stroke({ color: 0xfef3c7, alpha: 0.45, width: 1.2 })

        caption.position.set(cx, h - 16)
      }

      void Assets.load<Texture>(BOARD_ASSET)
        .then((texture) => {
          if (cancelled || !texture) return
          const sprite = new Sprite(texture)
          sprite.anchor.set(0.5)
          boardSprite = sprite
          boardLayer.removeChildren()
          boardLayer.addChild(sprite)
          drawLayout(app.screen.width, app.screen.height)
        })
        .catch(() => {
          /* Keep clean vector fallback */
        })

      const unsubscribe = subscribeResize(drawLayout)
      drawLayout(width, height)

      // Determine landing target (inside glowing target zone on hit, outside on miss)
      const isHit = hitOutcome !== false
      const impactAngle = nextRange('darts:impact-angle', 0, Math.PI * 2)
      const zoneRadius = boardRadius * targetFactor
      const impactDist = isHit
        ? nextRange('darts:impact-in', 0.08, 0.78) * zoneRadius
        : clamp(zoneRadius + nextRange('darts:impact-out', 10, Math.max(18, boardRadius * 0.92 - zoneRadius)), zoneRadius + 8, boardRadius * 0.92)
      const flightAngle = nextRange('darts:angle', -Math.PI * 0.78, -Math.PI * 0.28)

      const sparks: HitSpark[] = []
      const spawnSparks = (hx: number, hy: number, win: boolean) => {
        const count = win ? 22 : 10
        const palette = win ? [0xfef08a, 0xf5c451, 0x34d399, 0xffffff] : [0x94a3b8, 0xfb7185]
        for (let i = 0; i < count; i += 1) {
          const g = new Graphics()
            .circle(0, 0, win ? 2 + (i % 3) * 0.9 : 1.5)
            .fill({ color: palette[i % palette.length], alpha: 0.95 })
          sparkLayer.addChild(g)
          const a = (i / count) * Math.PI * 2 + (i % 3) * 0.12
          const spd = (win ? 55 : 28) + (i % 5) * 18
          sparks.push({
            graphic: g,
            x: hx,
            y: hy,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            life: 0,
            maxLife: 0.42 + (i % 4) * 0.08,
          })
        }
      }

      let elapsed = 0
      let landed = !throwing
      let impactTimer = 0
      let hitX = cx + Math.cos(impactAngle) * impactDist
      let hitY = cy + Math.sin(impactAngle) * impactDist

      if (!throwing && hitOutcome !== null) {
        drawDartPin(dart, hitX, hitY, 1, flightAngle)
        impact
          .clear()
          .circle(hitX, hitY, 12)
          .stroke({ color: isHit ? 0xfde68a : 0xfb7185, alpha: 0.7, width: 2.5 })
        caption.text = isHit ? `HIT · ${hitMultiplier.toFixed(2)}x` : 'OUTSIDE TARGET'
        caption.style.fill = isHit ? 0xfde68a : 0xfda4af
      } else if (!throwing) {
        caption.text = `${tierLabel ? `${tierLabel.toUpperCase()} · ` : ''}${Math.round(safeChance * 100)}% TARGET ZONE`
        caption.style.fill = 0x6ee7b7
      }

      const removeTicker = addTicker(app, (ticker) => {
        const dt = Math.min(0.05, ticker.deltaMS / 1000)

        // Update golden hit sparks
        for (let i = sparks.length - 1; i >= 0; i -= 1) {
          const sp = sparks[i]
          sp.life += dt
          sp.x += sp.vx * dt
          sp.y += sp.vy * dt
          sp.vx *= 0.94
          sp.vy *= 0.94
          const p = clamp(sp.life / sp.maxLife, 0, 1)
          sp.graphic.position.set(sp.x, sp.y)
          sp.graphic.alpha = 1 - p
          sp.graphic.scale.set(1 - p * 0.5)
          if (p >= 1) {
            sp.graphic.destroy()
            sparks.splice(i, 1)
          }
        }

        if (landed) {
          if (impactTimer > 0 && impactTimer < 0.7) {
            impactTimer += dt
            const p = clamp(impactTimer / 0.65, 0, 1)
            impact
              .clear()
              .circle(hitX, hitY, 8 + p * 34)
              .stroke({ color: isHit ? 0xfde68a : 0xfb7185, alpha: (1 - p) * 0.9, width: 3 * (1 - p) + 0.6 })
          }
          return
        }

        elapsed += ticker.deltaMS
        const t = clamp(elapsed / 720, 0, 1)
        const eased = 1 - Math.pow(1 - t, 3)

        const currentZoneR = boardRadius * targetFactor
        const currentDist = isHit
          ? clamp(impactDist, 4, currentZoneR * 0.84)
          : clamp(impactDist, currentZoneR + 8, boardRadius * 0.92)
        hitX = cx + Math.cos(impactAngle) * currentDist
        hitY = cy + Math.sin(impactAngle) * currentDist

        const startX = hitX - Math.cos(flightAngle) * boardRadius * 2.1
        const startY = hitY - Math.sin(flightAngle) * boardRadius * 2.1 - 36
        const x = startX + (hitX - startX) * eased
        const y = startY + (hitY - startY) * eased - Math.sin(t * Math.PI) * 26
        const scale = 1.65 - eased * 0.65

        drawDartPin(dart, x, y, scale, flightAngle)

        if (t >= 1) {
          landed = true
          impactTimer = 0.01
          drawDartPin(dart, hitX, hitY, 1, flightAngle)
          spawnSparks(hitX, hitY, isHit)
          caption.text = isHit ? `BULLSEYE ZONE · ${hitMultiplier.toFixed(2)}x` : 'MISSED TARGET'
          caption.style.fill = isHit ? 0xfde68a : 0xfda4af
          onHitRef.current?.(isHit ? hitMultiplier : 0)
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
  }, [throwing, multiplier, chance, hitOutcome, tierLabel])

  return (
    <div
      className={`mx-auto aspect-square w-full max-w-[360px] overflow-hidden rounded-2xl border border-gold-400/25 bg-[#060a10] shadow-[0_18px_46px_rgba(0,0,0,0.5)] ${className ?? ''}`}
    >
      <div ref={hostRef} className="h-full w-full" aria-label="Darts target board" />
    </div>
  )
}
