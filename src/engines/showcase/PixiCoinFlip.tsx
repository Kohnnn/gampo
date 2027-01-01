import { useEffect, useRef } from 'react'
import { Assets, Container, Graphics, Sprite, Text, Texture } from 'pixi.js'
import { nextFloat } from '../../core/rng'
import { addTicker, clamp, mountPixiScene } from './pixiShared'

export type CoinFace = 'heads' | 'tails'

export interface PixiCoinFlipProps {
  face?: CoinFace
  spinning?: boolean
  durationMs?: number
  className?: string
  onLand?: (face: CoinFace) => void
}

type CoinSpark = {
  graphic: Graphics
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
}

const HEADS_ASSET = '/assets/games/coin/coin-heads.webp'
const TAILS_ASSET = '/assets/games/coin/coin-tails.webp'

export function PixiCoinFlip({
  face,
  spinning = false,
  durationMs = 1400,
  className,
  onLand,
}: PixiCoinFlipProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const onLandRef = useRef(onLand)
  onLandRef.current = onLand

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    let dispose: (() => void) | undefined

    void mountPixiScene(host, (app, root, width, height, subscribeResize) => {
      const bg = new Graphics()
      const scene = new Container()
      const shadow = new Graphics()
      const aura = new Graphics()
      const rim = new Graphics()
      const coinBody = new Container()
      const fallbackDisk = new Graphics()
      const sparkLayer = new Container()
      const caption = new Text({
        text: '',
        style: { fill: 0xfde68a, fontSize: 13, fontWeight: '800', letterSpacing: 1.8 },
      })
      caption.anchor.set(0.5)

      coinBody.addChild(fallbackDisk)
      root.addChild(bg, scene)
      scene.addChild(shadow, aura, sparkLayer, rim, coinBody, caption)

      const selected: CoinFace = face ?? (nextFloat('coinflip:face') > 0.5 ? 'heads' : 'tails')
      let headsTex: Texture | null = null
      let tailsTex: Texture | null = null
      let coinSprite: Sprite | null = null
      let elapsed = 0
      let landed = !spinning
      let sceneW = width
      let sceneH = height
      let currentScaleX = 1
      let currentFace: CoinFace = selected
      let currentLift = 0

      const sparks: CoinSpark[] = []

      const spawnBurst = (radius: number) => {
        const colors = [0xfef08a, 0xf5c451, 0xfbbf24, 0xffffff]
        for (let i = 0; i < 24; i += 1) {
          const g = new Graphics()
            .circle(0, 0, 1.8 + (i % 3) * 0.9)
            .fill({ color: colors[i % colors.length], alpha: 0.95 })
          sparkLayer.addChild(g)
          const angle = (i / 24) * Math.PI * 2 + (i % 4) * 0.08
          const speed = 60 + (i % 5) * 26
          sparks.push({
            graphic: g,
            x: Math.cos(angle) * radius * 0.55,
            y: Math.sin(angle) * radius * 0.55,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            life: 0,
            maxLife: 0.48 + (i % 4) * 0.09,
          })
        }
      }

      const renderCoin = (rawCos: number, liftY: number, settled: boolean) => {
        const radius = clamp(Math.min(sceneW, sceneH) * 0.3, 52, 86)
        const absCos = Math.abs(rawCos)
        const safeScaleX = Math.max(0.06, absCos)
        const shownFace: CoinFace = settled ? selected : rawCos >= 0 ? 'heads' : 'tails'
        currentScaleX = rawCos
        currentFace = shownFace
        currentLift = liftY

        // Ground shadow shrinks smoothly as coin lifts
        const liftFactor = clamp(1 - Math.abs(liftY) / Math.max(1, sceneH * 0.4), 0.5, 1)
        shadow.clear()
        shadow
          .ellipse(0, radius * 1.06, radius * 0.82 * (0.45 + absCos * 0.55) * liftFactor, radius * 0.16 * liftFactor)
          .fill({ color: 0x000000, alpha: 0.45 * liftFactor })

        // Warm golden aura glow behind the coin
        aura.clear()
        aura
          .circle(0, liftY, radius * (settled ? 1.24 : 1.08))
          .fill({ color: 0xf5c451, alpha: settled ? 0.14 : 0.08 })
        if (settled) {
          aura.circle(0, liftY, radius * 1.15).stroke({ color: 0xf5c451, alpha: 0.55, width: 2 })
        }

        // Metallic 3D coin rim edge (visible thickness during horizontal-axis spin)
        const rimOffset = (1 - absCos) * 11 * (rawCos >= 0 ? -1 : 1)
        rim.clear()
        rim
          .ellipse(rimOffset, liftY, radius * safeScaleX + 2.5, radius + 1.5)
          .fill({ color: 0x926218 })
          .stroke({ color: 0xfef3c7, alpha: 0.65, width: 1.5 })
        rim
          .ellipse(rimOffset * 0.5, liftY, radius * safeScaleX + 1, radius + 0.5)
          .fill({ color: 0xd4a72c, alpha: 0.85 })

        // Bespoke raster sprite (coin-heads.webp / coin-tails.webp) with smooth scaleX 3D spin
        const targetTexture = shownFace === 'heads' ? headsTex : tailsTex
        coinBody.position.set(0, liftY)

        if (targetTexture) {
          if (!coinSprite) {
            coinSprite = new Sprite(targetTexture)
            coinSprite.anchor.set(0.5)
            coinBody.removeChildren()
            coinBody.addChild(coinSprite)
          } else if (coinSprite.texture !== targetTexture) {
            coinSprite.texture = targetTexture
          }
          const baseDiameter = radius * 2
          const scaleY = baseDiameter / Math.max(1, targetTexture.height)
          const scaleX = (baseDiameter / Math.max(1, targetTexture.width)) * safeScaleX
          coinSprite.scale.set(scaleX, scaleY)
          coinSprite.tint = 0xffffff
        } else {
          // Clean metallic fallback while textures load
          fallbackDisk.clear()
          fallbackDisk
            .ellipse(0, 0, radius * safeScaleX, radius)
            .fill({ color: shownFace === 'heads' ? 0xf5c451 : 0xd9a838 })
            .stroke({ color: 0xfef3c7, alpha: 0.85, width: 2 })
          fallbackDisk
            .ellipse(0, 0, radius * safeScaleX * 0.78, radius * 0.78)
            .stroke({ color: 0x926218, alpha: 0.65, width: 2 })
        }

        caption.text = settled ? (selected === 'heads' ? 'HEADS · CROWN' : 'TAILS · CREST') : ''
      }

      void Promise.all([
        Assets.load<Texture>(HEADS_ASSET).catch(() => null),
        Assets.load<Texture>(TAILS_ASSET).catch(() => null),
      ]).then(([hTex, tTex]) => {
        if (cancelled) return
        headsTex = hTex
        tailsTex = tTex
        renderCoin(currentScaleX, currentLift, landed)
      })

      const resize = (w: number, h: number) => {
        sceneW = w
        sceneH = h
        bg.clear().rect(0, 0, w, h).fill({ color: 0x060a0e, alpha: 0.92 })
        bg.circle(w / 2, h * 0.46, Math.min(w, h) * 0.44).fill({ color: 0xf5c451, alpha: 0.045 })
        scene.position.set(w / 2, h * 0.46)
        caption.position.set(0, Math.min(118, h * 0.41))
        renderCoin(currentScaleX, currentLift, landed)
      }

      const unsubscribe = subscribeResize(resize)
      resize(width, height)

      // 5 full flips for heads (cos = +1), 5.5 flips for tails (cos = -1) so face lands naturally
      const totalHalfTurns = selected === 'heads' ? 10 : 11
      const totalAngle = totalHalfTurns * Math.PI

      const removeTicker = addTicker(app, (ticker) => {
        const dt = Math.min(0.05, ticker.deltaMS / 1000)

        for (let i = sparks.length - 1; i >= 0; i -= 1) {
          const sp = sparks[i]
          sp.life += dt
          sp.x += sp.vx * dt
          sp.y += sp.vy * dt
          sp.vx *= 0.93
          sp.vy *= 0.93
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
          // Subtle idle sheen float when not spinning
          if (!spinning) {
            elapsed += ticker.deltaMS
            const floatY = Math.sin(elapsed * 0.0025) * 3.5
            renderCoin(currentFace === 'heads' ? 1 : -1, floatY, true)
          }
          return
        }

        elapsed += ticker.deltaMS
        const t = clamp(elapsed / Math.max(500, durationMs), 0, 1)
        const eased = 1 - Math.pow(1 - t, 3)
        const cosVal = Math.cos(eased * totalAngle)
        const lift = -Math.sin(t * Math.PI) * Math.min(46, sceneH * 0.18)
        renderCoin(cosVal, lift, false)

        if (t >= 1) {
          landed = true
          const radius = clamp(Math.min(sceneW, sceneH) * 0.3, 52, 86)
          renderCoin(selected === 'heads' ? 1 : -1, 0, true)
          spawnBurst(radius)
          onLandRef.current?.(selected)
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
  }, [face, spinning, durationMs])

  return (
    <div
      ref={hostRef}
      className={className}
      style={{ minHeight: 260, width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 16 }}
      aria-label="3D coin flip stage"
    />
  )
}
