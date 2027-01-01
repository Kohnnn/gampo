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
  durationMs = 1350,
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
      const sheen = new Graphics()
      const sparkLayer = new Container()
      const caption = new Text({
        text: '',
        style: { fill: 0xfde68a, fontSize: 13, fontWeight: '900', letterSpacing: 2.2 },
      })
      caption.anchor.set(0.5)

      coinBody.addChild(fallbackDisk)
      root.addChild(bg, scene)
      scene.addChild(shadow, aura, sparkLayer, rim, coinBody, sheen, caption)

      const selected: CoinFace = face ?? (nextFloat('coinflip:face') > 0.5 ? 'heads' : 'tails')
      let headsTex: Texture | null = null
      let tailsTex: Texture | null = null
      let coinSprite: Sprite | null = null
      let elapsed = 0
      let idleElapsed = 0
      let settleElapsed = 0
      let landed = !spinning
      let sceneW = width
      let sceneH = height
      let currentScaleX = selected === 'heads' ? 1 : -1
      let currentFace: CoinFace = selected
      let currentLift = 0

      const sparks: CoinSpark[] = []

      const spawnBurst = (radius: number, isHeads: boolean) => {
        const colors = isHeads
          ? [0xfef08a, 0xffce00, 0xfbbf24, 0xffffff]
          : [0x67e8f9, 0x22d3ee, 0x38bdf8, 0xffffff]
        for (let i = 0; i < 28; i += 1) {
          const g = new Graphics()
            .circle(0, 0, 1.8 + (i % 3) * 0.95)
            .fill({ color: colors[i % colors.length], alpha: 0.96 })
          sparkLayer.addChild(g)
          const angle = (i / 28) * Math.PI * 2 + (i % 4) * 0.08
          const speed = 68 + (i % 5) * 28
          sparks.push({
            graphic: g,
            x: Math.cos(angle) * radius * 0.58,
            y: Math.sin(angle) * radius * 0.58,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            life: 0,
            maxLife: 0.5 + (i % 4) * 0.1,
          })
        }
      }

      const renderCoin = (rawCos: number, liftY: number, settled: boolean, sheenPhase: number) => {
        const radius = clamp(Math.min(sceneW, sceneH) * 0.31, 56, 90)
        const absCos = Math.abs(rawCos)
        const safeScaleX = Math.max(0.06, absCos)
        const shownFace: CoinFace = settled ? selected : rawCos >= 0 ? 'heads' : 'tails'
        const isHeads = shownFace === 'heads'
        currentScaleX = rawCos
        currentFace = shownFace
        currentLift = liftY

        const accentHex = isHeads ? 0xffce00 : 0x22d3ee
        const rimDark = isHeads ? 0x854d0e : 0x0e7490
        const rimMid = isHeads ? 0xd4a72c : 0x0891b2
        const rimHighlight = isHeads ? 0xfef3c7 : 0xcffafe

        // Dynamic soft floor shadow shrinking as coin lifts
        const liftFactor = clamp(1 - Math.abs(liftY) / Math.max(1, sceneH * 0.42), 0.42, 1)
        shadow.clear()
        shadow
          .ellipse(0, radius * 1.1, radius * 0.84 * (0.42 + absCos * 0.58) * liftFactor, radius * 0.16 * liftFactor)
          .fill({ color: 0x000000, alpha: 0.5 * liftFactor })

        // Gold (Heads) vs Cyan-Platinum (Tails) aura halo
        aura.clear()
        aura
          .circle(0, liftY, radius * (settled ? 1.28 : 1.1))
          .fill({ color: accentHex, alpha: settled ? 0.14 : 0.08 })
        if (settled) {
          aura.circle(0, liftY, radius * 1.14).stroke({ color: accentHex, alpha: 0.62, width: 2.2 })
        }

        // Layered 3D metallic edge rim thickness with milled ridges
        const rimThickness = (1 - absCos) * 14
        const dir = rawCos >= 0 ? -1 : 1
        rim.clear()
        const layers = 4
        for (let l = layers; l >= 1; l -= 1) {
          const offset = (rimThickness * l) / layers * dir
          rim
            .ellipse(offset, liftY, radius * safeScaleX + 2.2, radius + 1.5)
            .fill({ color: l === layers ? rimDark : rimMid, alpha: 0.96 })
        }
        // Bright outer metallic rim edge
        rim
          .ellipse(rimThickness * dir, liftY, radius * safeScaleX + 2.2, radius + 1.5)
          .stroke({ color: rimHighlight, alpha: 0.72, width: 1.4 })

        // Coin face sprite or crisp metallic vector medallion
        const targetTexture = isHeads ? headsTex : tailsTex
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
          // Subtle metallic cyan tint differentiation for Tails vs golden Heads
          coinSprite.tint = isHeads ? 0xfff8dc : 0xdff8ff
        } else {
          fallbackDisk.clear()
          fallbackDisk
            .ellipse(0, 0, radius * safeScaleX, radius)
            .fill({ color: isHeads ? 0xffce00 : 0x22d3ee })
            .stroke({ color: rimHighlight, alpha: 0.9, width: 2.4 })
          fallbackDisk
            .ellipse(0, 0, radius * safeScaleX * 0.78, radius * 0.78)
            .stroke({ color: rimDark, alpha: 0.7, width: 2 })
        }

        // Specular diagonal metallic sheen sweep across coin face
        sheen.clear()
        const sweep = ((sheenPhase % 2.6) / 2.6) * 2.6 - 1.3
        if (Math.abs(sweep) < 0.85 && absCos > 0.35) {
          const sx = sweep * radius * safeScaleX * 0.72
          const stripHalfH = Math.sqrt(Math.max(0, 1 - sweep * sweep)) * radius * 0.82
          if (stripHalfH > 6) {
            sheen
              .moveTo(sx - 10 * safeScaleX, liftY - stripHalfH)
              .lineTo(sx + 10 * safeScaleX, liftY - stripHalfH)
              .lineTo(sx + 2 * safeScaleX, liftY + stripHalfH)
              .lineTo(sx - 18 * safeScaleX, liftY + stripHalfH)
              .closePath()
              .fill({ color: 0xffffff, alpha: (1 - Math.abs(sweep) / 0.85) * 0.34 })
          }
        }

        caption.text = settled ? (selected === 'heads' ? 'HEADS · GOLD CROWN' : 'TAILS · CYAN CREST') : ''
        caption.style.fill = selected === 'heads' ? 0xffce00 : 0x67e8f9
      }

      void Promise.all([
        Assets.load<Texture>(HEADS_ASSET).catch(() => null),
        Assets.load<Texture>(TAILS_ASSET).catch(() => null),
      ]).then(([hTex, tTex]) => {
        if (cancelled) return
        headsTex = hTex
        tailsTex = tTex
        renderCoin(currentScaleX, currentLift, landed, idleElapsed)
      })

      const resize = (w: number, h: number) => {
        sceneW = w
        sceneH = h
        bg.clear().rect(0, 0, w, h).fill({ color: 0x071018, alpha: 0.96 })
        bg.circle(w / 2, h * 0.46, Math.min(w, h) * 0.46).fill({
          color: selected === 'heads' ? 0xffce00 : 0x22d3ee,
          alpha: 0.055,
        })
        scene.position.set(w / 2, h * 0.46)
        caption.position.set(0, Math.min(122, h * 0.42))
        renderCoin(currentScaleX, currentLift, landed, idleElapsed)
      }

      const unsubscribe = subscribeResize(resize)
      resize(width, height)

      // 6 full flips for heads (cos = +1), 6.5 flips for tails (cos = -1)
      const totalHalfTurns = selected === 'heads' ? 12 : 13
      const totalAngle = totalHalfTurns * Math.PI

      const removeTicker = addTicker(app, (ticker) => {
        const dt = Math.min(0.05, ticker.deltaMS / 1000)
        idleElapsed += dt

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
          if (settleElapsed < 0.45) {
            // Cushioned bounce settle on landing
            settleElapsed += dt
            const b = settleElapsed / 0.45
            const bounceY = -Math.abs(Math.sin(b * Math.PI * 2)) * (1 - b) * 14
            renderCoin(selected === 'heads' ? 1 : -1, bounceY, true, idleElapsed * 1.4)
          } else {
            const floatY = Math.sin(idleElapsed * 2.4) * 3.5
            renderCoin(currentFace === 'heads' ? 1 : -1, floatY, true, idleElapsed)
          }
          return
        }

        elapsed += ticker.deltaMS
        const t = clamp(elapsed / Math.max(360, durationMs), 0, 1)
        const eased = 1 - Math.pow(1 - t, 3.2)
        const cosVal = Math.cos(eased * totalAngle)
        const lift = -Math.sin(t * Math.PI) * Math.min(54, sceneH * 0.21)
        renderCoin(cosVal, lift, false, idleElapsed * 3.2)

        if (t >= 1) {
          landed = true
          settleElapsed = 0
          const radius = clamp(Math.min(sceneW, sceneH) * 0.31, 56, 90)
          renderCoin(selected === 'heads' ? 1 : -1, 0, true, 0.2)
          spawnBurst(radius, selected === 'heads')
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
      style={{ minHeight: 268, width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 16 }}
      aria-label="3D metallic coin flip stage"
    />
  )
}
