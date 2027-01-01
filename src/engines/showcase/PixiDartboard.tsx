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
  turbo?: boolean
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

function drawDartPin(g: Graphics, x: number, y: number, scale: number, angle: number, heightLift = 0) {
  g.clear()
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const tipX = x
  const tipY = y
  const shaftLen = 38 * scale
  const tailX = tipX - cos * shaftLen
  const tailY = tipY - sin * shaftLen
  const midX = tipX - cos * (shaftLen * 0.52)
  const midY = tipY - sin * (shaftLen * 0.52)
  const perpX = -sin
  const perpY = cos

  // Parabolic flight shadow offset by heightLift
  const shadowOffX = 4 + heightLift * 0.45
  const shadowOffY = 6 + heightLift * 0.72
  g.moveTo(tipX + shadowOffX, tipY + shadowOffY)
    .lineTo(tailX + shadowOffX + 6 * scale, tailY + shadowOffY + 10 * scale)
    .stroke({ color: 0x000000, alpha: Math.max(0.14, 0.46 - heightLift * 0.005), width: 4.5 * scale, cap: 'round' })

  // Steel needle tip
  g.moveTo(tipX, tipY)
    .lineTo(tipX - cos * 9 * scale, tipY - sin * 9 * scale)
    .stroke({ color: 0xf1f5f9, width: 2.3 * scale, cap: 'round' })

  // Knurled gold-brass barrel
  g.moveTo(tipX - cos * 8 * scale, tipY - sin * 8 * scale)
    .lineTo(midX, midY)
    .stroke({ color: 0xffce00, width: 5.8 * scale, cap: 'round' })

  // Carbon shaft
  g.moveTo(midX, midY)
    .lineTo(tailX, tailY)
    .stroke({ color: 0x1e293b, width: 3.4 * scale, cap: 'round' })

  // Vibrant emerald & gold flights
  const f1x = tailX + cos * 12 * scale
  const f1y = tailY + sin * 12 * scale
  const wing = 12 * scale
  g.moveTo(f1x, f1y)
    .lineTo(tailX + perpX * wing, tailY + perpY * wing)
    .lineTo(tailX - cos * 7 * scale, tailY - sin * 7 * scale)
    .lineTo(tailX - perpX * wing, tailY - perpY * wing)
    .closePath()
    .fill({ color: 0x00e701, alpha: 0.96 })
    .stroke({ color: 0xfef08a, width: 1.6 * scale })

  // Impact tip glint
  g.circle(tipX, tipY, 3.2 * scale).fill({ color: 0xfef08a, alpha: 0.95 })
}

export function PixiDartboard({
  throwing = false,
  multiplier = 1,
  chance = 0.58,
  hitOutcome = null,
  tierLabel,
  turbo = false,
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

    const flightDurationMs = turbo ? 220 : 660

    void mountPixiScene(host, (app, root, width, height, subscribeResize) => {
      const bg = new Graphics()
      const rim = new Graphics()
      const boardLayer = new Container()
      const fallbackBoard = new Graphics()
      const targetOverlay = new Graphics()
      const ringFlash = new Graphics()
      const trajectory = new Graphics()
      const impact = new Graphics()
      const sparkLayer = new Container()
      const dart = new Graphics()
      const callout = new Text({
        text: '',
        style: {
          fill: 0x00e701,
          fontSize: 20,
          fontWeight: '900',
          dropShadow: { alpha: 0.9, blur: 8, color: 0x000000, distance: 2 },
        },
      })
      callout.anchor.set(0.5)
      const caption = new Text({
        text: '',
        style: { fill: 0xfde68a, fontSize: 13, fontWeight: '900', letterSpacing: 0.8 },
      })
      caption.anchor.set(0.5)

      boardLayer.addChild(fallbackBoard)
      root.addChild(bg, rim, boardLayer, targetOverlay, ringFlash, trajectory, impact, sparkLayer, dart, callout, caption)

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

        bg.clear().rect(0, 0, w, h).fill({ color: 0x071018, alpha: 0.96 })
        bg.circle(cx, cy, boardRadius * 1.18).fill({ color: 0xffce00, alpha: 0.05 })

        rim.clear()
        rim
          .circle(cx, cy, boardRadius + 10)
          .fill({ color: 0x1a2c38 })
          .stroke({ color: 0xd4a72c, alpha: 0.95, width: 4 })
        rim.circle(cx, cy, boardRadius + 5).stroke({ color: 0xfef3c7, alpha: 0.35, width: 1.5 })
        rim.circle(cx, cy, boardRadius + 14).stroke({ color: 0x2f4553, alpha: 0.6, width: 2 })

        fallbackBoard.clear()
        if (!boardSprite) {
          fallbackBoard.circle(cx, cy, boardRadius).fill({ color: 0x131d26 }).stroke({ color: 0xd4a72c, width: 2 })
          fallbackBoard.circle(cx, cy, boardRadius * 0.78).fill({ color: 0x0f766e, alpha: 0.55 })
          fallbackBoard.circle(cx, cy, boardRadius * 0.48).fill({ color: 0x7f1d1d, alpha: 0.65 })
          fallbackBoard.circle(cx, cy, boardRadius * 0.16).fill({ color: 0xffce00 })
        } else {
          boardSprite.position.set(cx, cy)
          const diameter = boardRadius * 2
          const scale = diameter / Math.max(1, boardSprite.texture.width, boardSprite.texture.height)
          boardSprite.scale.set(scale)
        }

        const zoneRadius = boardRadius * targetFactor
        targetOverlay.clear()
        // Vibrant triple/bullseye highlight rings
        targetOverlay
          .circle(cx, cy, zoneRadius)
          .fill({ color: 0x00e701, alpha: 0.16 })
          .stroke({ color: 0x00e701, alpha: 0.95, width: 2.6 })
        targetOverlay
          .circle(cx, cy, zoneRadius + 5)
          .stroke({ color: 0xffce00, alpha: 0.45, width: 1.6 })
        // Bullseye inner ring highlight
        targetOverlay
          .circle(cx, cy, Math.min(zoneRadius * 0.38, boardRadius * 0.16))
          .stroke({ color: 0xffce00, alpha: 0.75, width: 1.8 })

        const crossLen = Math.min(14, zoneRadius * 0.42)
        targetOverlay
          .moveTo(cx - crossLen, cy)
          .lineTo(cx + crossLen, cy)
          .moveTo(cx, cy - crossLen)
          .lineTo(cx, cy + crossLen)
          .stroke({ color: 0xfef3c7, alpha: 0.55, width: 1.2 })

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
          /* Keep vector fallback */
        })

      const unsubscribe = subscribeResize(drawLayout)
      drawLayout(width, height)

      const isHit = hitOutcome !== false
      const impactAngle = nextRange('darts:impact-angle', 0, Math.PI * 2)
      const zoneRadius = boardRadius * targetFactor
      const impactDist = isHit
        ? nextRange('darts:impact-in', 0.04, 0.76) * zoneRadius
        : clamp(
            zoneRadius + nextRange('darts:impact-out', 10, Math.max(18, boardRadius * 0.92 - zoneRadius)),
            zoneRadius + 8,
            boardRadius * 0.92,
          )
      const flightAngle = nextRange('darts:angle', -Math.PI * 0.76, -Math.PI * 0.28)
      const hitRingLabel =
        isHit && impactDist < boardRadius * 0.16
          ? 'BULLSEYE'
          : isHit && impactDist < boardRadius * 0.52
            ? 'TRIPLE RING'
            : isHit
              ? 'DOUBLE RING'
              : 'MISS'

      const sparks: HitSpark[] = []
      const spawnSparks = (hx: number, hy: number, win: boolean) => {
        const count = win ? 28 : 12
        const palette = win ? [0x00e701, 0xffce00, 0xfef08a, 0xffffff] : [0x94a3b8, 0xed4163]
        for (let i = 0; i < count; i += 1) {
          const g = new Graphics()
            .circle(0, 0, win ? 2.2 + (i % 3) * 0.95 : 1.5)
            .fill({ color: palette[i % palette.length], alpha: 0.96 })
          sparkLayer.addChild(g)
          const a = (i / count) * Math.PI * 2 + (i % 3) * 0.12
          const spd = (win ? 72 : 32) + (i % 5) * 22
          sparks.push({
            graphic: g,
            x: hx,
            y: hy,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            life: 0,
            maxLife: 0.46 + (i % 4) * 0.08,
          })
        }
      }

      let elapsed = 0
      let landed = !throwing
      let impactTimer = 0
      let hitX = cx + Math.cos(impactAngle) * impactDist
      let hitY = cy + Math.sin(impactAngle) * impactDist
      const trailPoints: Array<{ x: number; y: number }> = []

      if (!throwing && hitOutcome !== null) {
        drawDartPin(dart, hitX, hitY, 1, flightAngle, 0)
        impact
          .clear()
          .circle(hitX, hitY, 13)
          .stroke({ color: isHit ? 0x00e701 : 0xed4163, alpha: 0.85, width: 2.5 })
        caption.text = isHit ? `${hitRingLabel} · ${hitMultiplier.toFixed(2)}×` : 'OUTSIDE TARGET'
        caption.style.fill = isHit ? 0x00e701 : 0xfda4af
      } else if (!throwing) {
        caption.text = `${tierLabel ? `${tierLabel.toUpperCase()} · ` : ''}${Math.round(safeChance * 100)}% TARGET ZONE`
        caption.style.fill = 0x6ee7b7
      }

      const removeTicker = addTicker(app, (ticker) => {
        const dt = Math.min(0.05, ticker.deltaMS / 1000)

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
          if (impactTimer > 0 && impactTimer < 0.95) {
            impactTimer += dt
            const p = clamp(impactTimer / 0.9, 0, 1)
            // Dual concentric impact ripple rings
            impact
              .clear()
              .circle(hitX, hitY, 8 + p * 44)
              .stroke({ color: isHit ? 0x00e701 : 0xed4163, alpha: (1 - p) * 0.95, width: 3.6 * (1 - p) + 0.6 })
              .circle(hitX, hitY, 4 + p * 26)
              .stroke({ color: isHit ? 0xffce00 : 0xff8fa3, alpha: (1 - p) * 0.78, width: 2 * (1 - p) + 0.5 })

            // Vibrant triple / bullseye ring flash
            ringFlash.clear()
            if (isHit) {
              const flashR = impactDist < boardRadius * 0.16 ? boardRadius * 0.16 : impactDist
              ringFlash
                .circle(cx, cy, flashR)
                .stroke({ color: 0xffce00, alpha: (1 - p) * 0.92, width: 5.5 * (1 - p) + 1.2 })
                .circle(cx, cy, boardRadius * targetFactor)
                .fill({ color: 0x00e701, alpha: (1 - p) * 0.24 })
            }

            callout.text = isHit ? `+${hitMultiplier.toFixed(2)}×` : 'MISS'
            callout.style.fill = isHit ? 0x00e701 : 0xed4163
            callout.position.set(hitX, hitY - 20 - p * 30)
            callout.alpha = p < 0.7 ? 1 : Math.max(0, 1 - (p - 0.7) / 0.3)
          }
          return
        }

        elapsed += ticker.deltaMS
        const t = clamp(elapsed / flightDurationMs, 0, 1)
        const eased = 1 - Math.pow(1 - t, 3)

        const currentZoneR = boardRadius * targetFactor
        const currentDist = isHit
          ? clamp(impactDist, 4, currentZoneR * 0.84)
          : clamp(impactDist, currentZoneR + 8, boardRadius * 0.92)
        hitX = cx + Math.cos(impactAngle) * currentDist
        hitY = cy + Math.sin(impactAngle) * currentDist

        const startX = hitX - Math.cos(flightAngle) * boardRadius * 2.2
        const startY = hitY - Math.sin(flightAngle) * boardRadius * 2.2 - 44
        const arcLift = Math.sin(t * Math.PI) * 38
        const x = startX + (hitX - startX) * eased
        const y = startY + (hitY - startY) * eased - arcLift
        const scale = 1.75 - eased * 0.75

        trailPoints.push({ x, y })
        if (trailPoints.length > 16) trailPoints.shift()

        trajectory.clear()
        if (trailPoints.length > 1) {
          for (let i = 1; i < trailPoints.length; i += 1) {
            const alpha = (i / trailPoints.length) * 0.72
            trajectory
              .moveTo(trailPoints[i - 1].x, trailPoints[i - 1].y)
              .lineTo(trailPoints[i].x, trailPoints[i].y)
              .stroke({ color: 0xffce00, alpha, width: 1.5 + (i / trailPoints.length) * 2.8 })
          }
        }

        drawDartPin(dart, x, y, scale, flightAngle, arcLift)

        if (t >= 1) {
          landed = true
          impactTimer = 0.01
          trajectory.clear()
          drawDartPin(dart, hitX, hitY, 1, flightAngle, 0)
          spawnSparks(hitX, hitY, isHit)
          caption.text = isHit ? `${hitRingLabel} · ${hitMultiplier.toFixed(2)}×` : 'MISSED TARGET'
          caption.style.fill = isHit ? 0x00e701 : 0xfda4af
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
  }, [throwing, multiplier, chance, hitOutcome, tierLabel, turbo])

  return (
    <div
      className={`mx-auto aspect-square w-full max-w-[360px] overflow-hidden rounded-2xl border border-[var(--border)] bg-[#071018] shadow-[0_18px_46px_rgba(0,0,0,0.5)] ${className ?? ''}`}
    >
      <div ref={hostRef} className="h-full w-full" aria-label="Darts target board" />
    </div>
  )
}
