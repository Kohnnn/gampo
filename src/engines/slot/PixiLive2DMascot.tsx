import { Application, Graphics, MeshPlane, Texture } from 'pixi.js'
import { useEffect, useRef, useState } from 'react'

export interface PixiLive2DMascotProps {
  src: string
  alt: string
  mood: 'idle' | 'tease' | 'attack' | 'celebrate' | 'near-miss'
  accentHex: string
  secondaryHex?: string
  lookTargetX?: number
  lookTargetY?: number
  hypePulseSeq?: number
  reducedMotion?: boolean
  compactCameo?: boolean
  className?: string
  onError?: () => void
}

const VERTS_X = 10
const VERTS_Y = 14
const GOLD_NUM = 0xffd43b
const CREAM_NUM = 0xfff3bf
const NEARMISS_NUM = 0xf87171

// Shared module-level decoded image promise cache so switching slots or opening BigWinOverlay
// reuses already-loaded mascot images with zero re-fetch or decode hitch.
const DECODED_IMAGE_CACHE = new Map<string, Promise<HTMLImageElement>>()

function loadDecodedMascotImage(url: string): Promise<HTMLImageElement> {
  const cached = DECODED_IMAGE_CACHE.get(url)
  if (cached) return cached

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => resolve(img))
          .catch(() => resolve(img))
      } else {
        resolve(img)
      }
    }
    img.onerror = () => {
      DECODED_IMAGE_CACHE.delete(url)
      reject(new Error(`Mascot texture failed to load: ${url}`))
    }
    img.src = url
  })

  DECODED_IMAGE_CACHE.set(url, promise)
  return promise
}

function isCoarseOrMobileViewport(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768)
}

function parseHexColor(hex: string | undefined, fallback: number): number {
  if (!hex) return fallback
  const clean = hex.trim().replace(/^#/, '')
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean
  const parsed = Number.parseInt(normalized, 16)
  return Number.isFinite(parsed) ? parsed & 0xffffff : fallback
}

function deterministicUnit(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453123
  return s - Math.floor(s)
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function drawFourPointStar(g: Graphics, cx: number, cy: number, radius: number, color: number, alpha: number) {
  const inner = radius * 0.34
  g.poly([
    cx,
    cy - radius,
    cx + inner,
    cy - inner,
    cx + radius,
    cy,
    cx + inner,
    cy + inner,
    cx,
    cy + radius,
    cx - inner,
    cy + inner,
    cx - radius,
    cy,
    cx - inner,
    cy - inner,
  ])
  g.fill({ color, alpha })
}

function drawDiamond(g: Graphics, cx: number, cy: number, rx: number, ry: number, color: number, alpha: number) {
  g.poly([cx, cy - ry, cx + rx, cy, cx, cy + ry, cx - rx, cy])
  g.fill({ color, alpha })
}

export function PixiLive2DMascot({
  src,
  alt,
  mood,
  accentHex,
  secondaryHex,
  lookTargetX = 0,
  lookTargetY = 0,
  hypePulseSeq = 0,
  reducedMotion = false,
  compactCameo = false,
  className = '',
  onError,
}: PixiLive2DMascotProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [fallback, setFallback] = useState(false)
  const [meshReady, setMeshReady] = useState(false)

  // Live prop refs so state/look/hype updates run at 60fps without rebuilding WebGL
  const moodRef = useRef(mood)
  const accentNumRef = useRef(parseHexColor(accentHex, GOLD_NUM))
  const secondaryNumRef = useRef(parseHexColor(secondaryHex, CREAM_NUM))
  const lookTargetRef = useRef({ x: clamp(lookTargetX, -1, 1), y: clamp(lookTargetY, -1, 1) })
  const hypeSeqRef = useRef(hypePulseSeq)
  const onErrorRef = useRef(onError)

  moodRef.current = mood
  accentNumRef.current = parseHexColor(accentHex, GOLD_NUM)
  secondaryNumRef.current = parseHexColor(secondaryHex, CREAM_NUM)
  lookTargetRef.current = {
    x: clamp(Number.isFinite(lookTargetX) ? lookTargetX : 0, -1, 1),
    y: clamp(Number.isFinite(lookTargetY) ? lookTargetY : 0, -1, 1),
  }
  hypeSeqRef.current = hypePulseSeq
  onErrorRef.current = onError

  const prefersReduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const useFallback = Boolean(reducedMotion || prefersReduced || fallback || !src)

  // Reset fallback & ready state whenever texture URL changes
  useEffect(() => {
    setFallback(false)
    setMeshReady(false)
  }, [src])

  useEffect(() => {
    if (useFallback) return undefined
    const host = hostRef.current
    if (!host || typeof window === 'undefined') return undefined

    let cancelled = false
    let appInited = false
    let observer: ResizeObserver | null = null
    let visibilityObserver: IntersectionObserver | null = null
    let handleVisibilityChange: (() => void) | null = null
    let tickerFn: ((ticker: { deltaTime: number }) => void) | null = null
    const app = new Application()

    const defaultW = compactCameo ? 124 : 216
    const defaultH = compactCameo ? 148 : 340

    const init = async () => {
      try {
        const initW = Math.max(48, Math.floor(host.clientWidth || defaultW))
        const initH = Math.max(48, Math.floor(host.clientHeight || defaultH))
        const dpr = window.devicePixelRatio || 1
        const maxResolution = isCoarseOrMobileViewport() ? 1.5 : 2

        await app.init({
          width: initW,
          height: initH,
          backgroundAlpha: 0,
          antialias: true,
          resolution: Math.min(dpr, maxResolution),
          autoDensity: true,
        })

        if (cancelled) {
          try {
            app.destroy(true, { children: true, texture: false })
          } catch {
            // ignore cleanup errors on aborted init
          }
          return
        }
        appInited = true

        // Reuse shared decoded image promise cache for instant switching & BigWinOverlay cameos
        const loadedImg = await loadDecodedMascotImage(src)

        if (cancelled) return

        const naturalW = loadedImg.naturalWidth || loadedImg.width
        const naturalH = loadedImg.naturalHeight || loadedImg.height
        if (naturalW <= 0 || naturalH <= 0) {
          throw new Error(`Invalid mascot texture dimensions for ${src}`)
        }

        const texture = Texture.from(loadedImg)
        const plane = new MeshPlane({
          texture,
          verticesX: VERTS_X,
          verticesY: VERTS_Y,
        })
        plane.autoResize = false

        const basePositions = new Float32Array(plane.geometry.positions)
        const texW = Math.max(1, texture.width || naturalW)
        const texH = Math.max(1, texture.height || naturalH)

        const backFx = new Graphics()
        const frontFx = new Graphics()
        app.stage.addChild(backFx, plane, frontFx)

        const canvasEl = app.canvas as HTMLCanvasElement
        canvasEl.style.width = '100%'
        canvasEl.style.height = '100%'
        canvasEl.style.display = 'block'
        canvasEl.style.pointerEvents = 'none'
        host.innerHTML = ''
        host.appendChild(canvasEl)

        let stageW = initW
        let stageH = initH
        let basePlaneX = 0
        let basePlaneY = 0
        let drawW = initW
        let drawH = initH

        const layoutPlane = (w: number, h: number) => {
          stageW = Math.max(48, Math.floor(w))
          stageH = Math.max(48, Math.floor(h))
          const padX = Math.max(6, stageW * (compactCameo ? 0.06 : 0.08))
          const padTop = Math.max(8, stageH * (compactCameo ? 0.07 : 0.1))
          const padBottom = Math.max(3, stageH * 0.025)
          const availW = Math.max(24, stageW - padX * 2)
          const availH = Math.max(24, stageH - padTop - padBottom)
          const fitScale = Math.min(availW / texW, availH / texH)
          drawW = texW * fitScale
          drawH = texH * fitScale
          basePlaneX = (stageW - drawW) * 0.5
          basePlaneY = stageH - padBottom - drawH
          plane.scale.set(fitScale)
          plane.position.set(basePlaneX, basePlaneY)
        }

        layoutPlane(initW, initH)

        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver((entries) => {
            if (cancelled || !appInited) return
            const rect = entries[0]?.contentRect
            const nextW = Math.max(48, Math.floor(rect?.width || host.clientWidth || defaultW))
            const nextH = Math.max(48, Math.floor(rect?.height || host.clientHeight || defaultH))
            if (nextW === stageW && nextH === stageH) return
            app.renderer.resize(nextW, nextH)
            layoutPlane(nextW, nextH)
          })
          observer.observe(host)
        }

        // Simulation state for 60fps Live2D physics & transitions
        let clock = 0
        let prevMood = moodRef.current
        let moodEnteredAt = 0
        let lastHypeSeq = hypeSeqRef.current
        let hypeTriggeredAt = -10
        let smoothLookX = lookTargetRef.current.x
        let smoothLookY = lookTargetRef.current.y
        let lookVelX = 0
        let lookVelY = 0

        const emberCount = compactCameo ? 8 : 14
        const runeCount = compactCameo ? 5 : 8
        const confettiCount = compactCameo ? 10 : 16

        tickerFn = (ticker) => {
          if (cancelled) return
          const dt = Math.min(0.05, Math.max(0.001, (ticker.deltaTime || 1) / 60))
          clock += dt
          const t = clock

          const curMood = moodRef.current
          if (curMood !== prevMood) {
            prevMood = curMood
            moodEnteredAt = t
          }
          const moodAge = Math.max(0, t - moodEnteredAt)

          if (hypeSeqRef.current !== lastHypeSeq) {
            lastHypeSeq = hypeSeqRef.current
            hypeTriggeredAt = t
          }
          const hypeAge = t - hypeTriggeredAt
          const hypeActive = hypeAge >= 0 && hypeAge < 0.72

          // Spring-damped head look-tracking toward cursor / active winning reel
          const targetX = lookTargetRef.current.x
          const targetY = lookTargetRef.current.y
          const stiffness = 62
          const damping = 11.5
          lookVelX += ((targetX - smoothLookX) * stiffness - lookVelX * damping) * dt
          lookVelY += ((targetY - smoothLookY) * stiffness - lookVelY * damping) * dt
          smoothLookX = clamp(smoothLookX + lookVelX * dt, -1.15, 1.15)
          smoothLookY = clamp(smoothLookY + lookVelY * dt, -1.15, 1.15)

          // Cloth / hair wave surge multiplier (2.4x during tease, attack, celebrate, or hype!)
          let waveGain = 1.0
          if (curMood === 'tease') waveGain = 2.4
          else if (curMood === 'attack') waveGain = 2.55
          else if (curMood === 'celebrate') waveGain = 2.42
          else if (curMood === 'near-miss') waveGain = 1.25
          if (hypeActive) {
            const hypeBoost = 1.0 + 1.45 * Math.sin((hypeAge / 0.72) * Math.PI)
            waveGain = Math.max(waveGain, hypeBoost)
          }

          // State-specific envelopes computed once per frame
          const breathCycle = Math.sin(t * (curMood === 'tease' ? 3.4 : curMood === 'celebrate' ? 2.85 : 2.15))
          const microNod = Math.sin(t * 1.85 + 0.6) * 0.009 + Math.sin(t * 3.1) * 0.003

          let attackLunge = 0
          if (curMood === 'attack') {
            const phase = Math.min(1, moodAge / 0.64)
            attackLunge =
              phase < 0.24
                ? Math.sin((phase / 0.24) * Math.PI * 0.5)
                : Math.cos(((phase - 0.24) / 0.76) * Math.PI * 0.5) * Math.exp(-(phase - 0.24) * 2.4)
          }

          const celebrateHop = curMood === 'celebrate' ? Math.abs(Math.sin(t * 5.6)) : 0
          const nearMissRecoil =
            curMood === 'near-miss' ? Math.sin(moodAge * 28) * Math.exp(-moodAge * 5) : 0

          let hypeEnv = 0
          let hypeFlex = 0
          if (hypeActive) {
            hypeEnv = Math.sin((hypeAge / 0.72) * Math.PI) * Math.exp(-hypeAge * 2.2)
            hypeFlex = Math.sin(hypeAge * 18) * Math.exp(-hypeAge * 5.2)
          }

          // Deform 10x14 MeshPlane vertices in place
          const positions = plane.geometry.positions
          for (let row = 0; row < VERTS_Y; row += 1) {
            const v = row / (VERTS_Y - 1)
            // Zone 1: Grounded feet (v >= 0.86) remain strictly anchored (dx = 0, dy = 0)
            const grounded = v >= 0.86
            const groundMask = grounded ? 0 : Math.min(1, (0.86 - v) / 0.14)

            // Zone 2: Ribcage breathing bell (v: 0.28..0.58 with smooth shoulders)
            const breathBell =
              !grounded && v >= 0.24 && v <= 0.62 ? Math.sin(((v - 0.24) / 0.38) * Math.PI) : 0

            // Zone 3: Head tilt & live look-tracking (v < 0.30)
            const headWeight = v < 0.32 ? Math.pow(Math.max(0, 1 - v / 0.32), 1.25) : 0
            const neckWeight = !grounded && v < 0.46 ? Math.max(0, 1 - v / 0.46) * 0.28 : 0

            const upperBias = Math.pow(Math.max(0, 1 - v), 1.08) * groundMask

            for (let col = 0; col < VERTS_X; col += 1) {
              const u = col / (VERTS_X - 1)
              const idx = (row * VERTS_X + col) * 2
              const bx = basePositions[idx]
              const by = basePositions[idx + 1]

              if (grounded) {
                positions[idx] = bx
                positions[idx + 1] = by
                continue
              }

              let dx = 0
              let dy = 0
              const uFromCenter = u - 0.5

              // 2. Ribcage breathing (organic chest inflation + gentle shoulder rise + subtle torso sway)
              if (breathBell > 0) {
                dx += uFromCenter * breathBell * breathCycle * texW * 0.038
                dy -= breathBell * (0.5 + 0.5 * breathCycle) * texH * 0.012
              }
              dx += Math.sin(t * 1.15) * upperBias * texW * 0.011

              // 3. Head tilt & live look-tracking + natural micro-nod
              if (headWeight > 0) {
                dx += smoothLookX * headWeight * texW * 0.052
                dy +=
                  smoothLookY * headWeight * texH * 0.03 +
                  uFromCenter * smoothLookX * headWeight * texH * 0.028 +
                  microNod * headWeight * texH
              }
              if (neckWeight > 0) {
                dx += smoothLookX * neckWeight * texW * 0.02
              }

              // 4. Cloth / hair / cloak wave physics (|u - 0.5| > 0.16)
              const absSide = Math.abs(uFromCenter)
              if (absSide > 0.16) {
                const sideNorm = (absSide - 0.16) / 0.34
                const clothFactor = sideNorm * sideNorm * groundMask
                const wave = Math.sin(t * 3.4 - v * 6.0) + 0.45 * Math.sin(t * 5.7 + u * 4.2)
                dx += wave * clothFactor * waveGain * texW * 0.018
                dy += Math.cos(t * 3.1 - v * 5.2) * clothFactor * waveGain * texH * 0.007
              }

              // 5. Expressive state deformations
              if (curMood === 'tease') {
                // Coiled anticipation crouch + rapid energy quiver
                dy += upperBias * texH * 0.032
                dx += uFromCenter * groundMask * texW * 0.026
                dx += Math.sin(t * 44 + v * 9) * groundMask * texW * 0.0075
              } else if (curMood === 'attack') {
                // Forward arm/weapon lunge toward reels (dx < 0) + squash/stretch + spring recoil
                dx -= attackLunge * upperBias * texW * 0.14
                dy -= attackLunge * Math.sin(v * Math.PI) * groundMask * texH * 0.026
                dx += uFromCenter * attackLunge * upperBias * texW * 0.042
              } else if (curMood === 'celebrate') {
                // Victory squash & stretch synchronized with energetic hop-bounce
                const stretch = (celebrateHop - 0.35) * 0.036
                dy -= stretch * upperBias * texH
                dx -= uFromCenter * stretch * 0.85 * groundMask * texW
              } else if (curMood === 'near-miss') {
                // Quick horizontal head-shake recoil + subtle shoulder droop
                if (headWeight > 0) {
                  dx += nearMissRecoil * headWeight * texW * 0.095
                }
                dy += Math.exp(-moodAge * 2.6) * upperBias * texH * 0.018
              }

              // Click-to-hype crisp flex swell
              if (hypeActive) {
                dx += uFromCenter * (hypeEnv * 0.09 + hypeFlex * 0.032) * groundMask * texW
                dy -= hypeEnv * upperBias * texH * 0.045
              }

              positions[idx] = bx + dx
              positions[idx + 1] = by + dy
            }
          }

          plane.geometry.getBuffer('aPosition').update()

          // Whole-plane hop offset during celebrate (feet stay grounded in all other states)
          const hopPx = curMood === 'celebrate' ? celebrateHop * stageH * (compactCameo ? 0.055 : 0.068) : 0
          const lungeOffsetPx = curMood === 'attack' ? -attackLunge * stageW * 0.055 : 0
          plane.position.set(basePlaneX + lungeOffsetPx, basePlaneY - hopPx)

          // 6. Layered WebGL Aura VFX (behind & over mesh — 100% deterministic trig/index formulas)
          const accentNum = accentNumRef.current
          const secondaryNum = secondaryNumRef.current
          const cx = stageW * 0.5
          const cy = stageH * 0.56
          const minDim = Math.min(stageW, stageH)

          backFx.clear()
          frontFx.clear()

          // Soft concentric WebGL aura backdrop behind character
          const auraColor =
            curMood === 'celebrate'
              ? GOLD_NUM
              : curMood === 'near-miss'
                ? NEARMISS_NUM
                : accentNum
          const auraPulse = 0.88 + 0.12 * Math.sin(t * (curMood === 'tease' ? 6.5 : 2.6))
          const auraBaseR = minDim * (curMood === 'attack' ? 0.44 : curMood === 'celebrate' ? 0.42 : 0.36) * auraPulse
          backFx.circle(cx, cy, auraBaseR)
          backFx.fill({ color: auraColor, alpha: curMood === 'idle' ? 0.11 : 0.2 })
          backFx.circle(cx, cy, auraBaseR * 0.66)
          backFx.fill({ color: curMood === 'celebrate' ? CREAM_NUM : secondaryNum, alpha: curMood === 'idle' ? 0.09 : 0.16 })

          // Celebrate: Golden spotlight cone + glowing floor disc
          if (curMood === 'celebrate') {
            backFx.poly([
              cx - stageW * 0.14,
              0,
              cx + stageW * 0.14,
              0,
              cx + stageW * 0.46,
              stageH * 0.96,
              cx - stageW * 0.46,
              stageH * 0.96,
            ])
            backFx.fill({ color: GOLD_NUM, alpha: 0.16 + 0.05 * Math.sin(t * 4.2) })

            backFx.poly([
              cx - stageW * 0.08,
              0,
              cx + stageW * 0.08,
              0,
              cx + stageW * 0.3,
              stageH * 0.94,
              cx - stageW * 0.3,
              stageH * 0.94,
            ])
            backFx.fill({ color: CREAM_NUM, alpha: 0.12 })

            backFx.ellipse(cx, stageH * 0.955, drawW * 0.42, Math.max(4, stageH * 0.025))
            backFx.fill({ color: GOLD_NUM, alpha: 0.42 })
          }

          // Tease / Attack: Charging aura rings + inward energy streaks
          if (curMood === 'tease' || curMood === 'attack') {
            const isAttack = curMood === 'attack'
            const ringCount = isAttack ? 3 : 2
            for (let r = 0; r < ringCount; r += 1) {
              const cycle = (t * (isAttack ? 2.2 : 1.4) + r / ringCount) % 1
              const radius = minDim * (0.14 + (1 - cycle) * 0.34)
              const alpha = Math.sin(cycle * Math.PI) * (isAttack ? 0.72 : 0.56)
              backFx.circle(cx, cy, radius)
              backFx.stroke({
                color: r % 2 === 0 ? accentNum : GOLD_NUM,
                width: isAttack ? 2.4 : 1.8,
                alpha,
              })
            }

            const streamCount = compactCameo ? 10 : isAttack ? 18 : 14
            for (let i = 0; i < streamCount; i += 1) {
              const angle = (i / streamCount) * Math.PI * 2 + Math.sin(t * 1.5 + i) * 0.12
              const progress = (t * (isAttack ? 2.4 : 1.55) + deterministicUnit(i * 13.7 + 2.1)) % 1
              const maxDist = minDim * 0.48
              const head = maxDist * (1 - progress)
              const tail = Math.min(maxDist, head + (isAttack ? 18 : 12))
              const alpha = Math.sin(progress * Math.PI) * (isAttack ? 0.9 : 0.68)
              backFx.moveTo(cx + Math.cos(angle) * tail, cy + Math.sin(angle) * tail)
              backFx.lineTo(cx + Math.cos(angle) * head, cy + Math.sin(angle) * head)
              backFx.stroke({
                color: i % 3 === 0 ? CREAM_NUM : accentNum,
                width: isAttack ? 2 : 1.4,
                alpha,
              })
            }
          }

          // Deterministic rising theme embers behind character
          const emberColor = curMood === 'near-miss' ? NEARMISS_NUM : curMood === 'celebrate' ? GOLD_NUM : accentNum
          for (let i = 0; i < emberCount; i += 1) {
            const u1 = deterministicUnit(i * 11.9 + 1.7)
            const u2 = deterministicUnit(i * 23.3 + 5.1)
            const speed = (curMood === 'idle' ? 0.24 : 0.44) + u1 * 0.24
            const life = (t * speed + u2) % 1
            const px = stageW * (0.14 + u1 * 0.72) + Math.sin(t * 1.9 + i * 1.7) * (compactCameo ? 5 : 9)
            const py = stageH * (0.94 - life * 0.82)
            const alpha = Math.sin(life * Math.PI) * (curMood === 'idle' ? 0.68 : 0.88)
            const rad = (compactCameo ? 1.3 : 1.7) + (i % 3) * 0.8
            backFx.circle(px, py, rad * 2.1)
            backFx.fill({ color: emberColor, alpha: alpha * 0.24 })
            backFx.circle(px, py, rad)
            backFx.fill({ color: i % 4 === 0 ? CREAM_NUM : emberColor, alpha })
          }

          // Orbiting rune diamond glints over/around hero
          const orbitRx = Math.min(stageW * 0.36, compactCameo ? 46 : 74)
          const orbitRy = Math.min(stageH * 0.14, compactCameo ? 16 : 32)
          for (let i = 0; i < runeCount; i += 1) {
            const theta = t * (0.78 + (i % 2) * 0.28) + (i / runeCount) * Math.PI * 2
            const ox = cx + Math.cos(theta) * orbitRx
            const oy = cy - stageH * 0.05 + Math.sin(theta) * orbitRy + Math.sin(i * 2.3) * (compactCameo ? 10 : 16)
            const pulse = 0.38 + 0.5 * Math.sin(t * 2.9 + i * 1.3)
            const sz = (compactCameo ? 2.1 : 2.8) + (i % 2) * 1.1
            const targetGfx = Math.sin(theta) > 0 ? frontFx : backFx
            drawDiamond(targetGfx, ox, oy, sz * 0.75, sz * 1.15, i % 2 === 0 ? emberColor : CREAM_NUM, pulse)
          }

          // Pulsing rim / eye specular glint sweep across upper character silhouette
          const glintCycle = (t * 0.55) % 1
          if (glintCycle < 0.32) {
            const gNorm = glintCycle / 0.32
            const gAlpha = Math.sin(gNorm * Math.PI) * (curMood === 'idle' ? 0.58 : 0.85)
            const headY = basePlaneY + drawH * 0.23 - hopPx
            const glintX = basePlaneX + drawW * (0.32 + gNorm * 0.36) + smoothLookX * drawW * 0.04
            drawFourPointStar(
              frontFx,
              glintX,
              headY + smoothLookY * drawH * 0.02,
              (compactCameo ? 4.5 : 7) * Math.sin(gNorm * Math.PI),
              CREAM_NUM,
              gAlpha,
            )
          }

          // Celebrate: Rising golden sparkle confetti over character
          if (curMood === 'celebrate') {
            for (let i = 0; i < confettiCount; i += 1) {
              const u1 = deterministicUnit(i * 17.3 + 3.1)
              const u2 = deterministicUnit(i * 29.7 + 9.4)
              const life = (t * (0.52 + u1 * 0.44) + u2) % 1
              const px = cx + (u1 - 0.5) * stageW * 0.82 + Math.sin(t * 3.2 + i * 1.4) * (compactCameo ? 6 : 10)
              const py = stageH * (0.94 - life * 0.88)
              const alpha = Math.sin(life * Math.PI) * 0.94
              const r = (compactCameo ? 2.1 : 2.8) + (i % 3) * 1.2
              if (i % 3 === 0) {
                drawFourPointStar(frontFx, px, py, r * 1.45, CREAM_NUM, alpha)
              } else {
                const spinX = Math.max(0.24, Math.abs(Math.cos(t * (5.2 + u2 * 3.4) + i)))
                frontFx.ellipse(px, py, r * spinX, r)
                frontFx.fill({ color: i % 2 === 0 ? GOLD_NUM : accentNum, alpha })
                frontFx.stroke({ color: CREAM_NUM, width: 0.8, alpha: alpha * 0.85 })
              }
            }
          }

          // Tap-to-Hype deterministic radial spark burst + expanding shockwave ring
          if (hypeActive) {
            const u = hypeAge / 0.72
            const easeOut = 1 - Math.pow(1 - u, 2.4)
            const fade = Math.max(0, 1 - u)
            frontFx.circle(cx, cy, 10 + easeOut * minDim * 0.44)
            frontFx.stroke({ color: CREAM_NUM, width: 2.4 * fade + 0.6, alpha: fade * 0.88 })

            const sparkCount = compactCameo ? 12 : 18
            for (let i = 0; i < sparkCount; i += 1) {
              const angle = (i / sparkCount) * Math.PI * 2 + (lastHypeSeq % 5) * 0.19
              const reach = (0.28 + deterministicUnit(i * 19.1 + lastHypeSeq) * 0.24) * minDim
              const dist = 10 + easeOut * reach
              const tail = Math.max(6, dist - 14 * fade)
              frontFx.moveTo(cx + Math.cos(angle) * tail, cy + Math.sin(angle) * tail)
              frontFx.lineTo(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist)
              frontFx.stroke({
                color: i % 2 === 0 ? GOLD_NUM : accentNum,
                width: 2.1 * fade + 0.6,
                alpha: fade,
              })
            }
          }
        }

        app.ticker.add(tickerFn)

        // Auto-pause WebGL ticker when tab is hidden or mascot container scrolls off-viewport
        let isTabHidden = typeof document !== 'undefined' ? document.hidden : false
        let isInViewport = true

        const syncTickerActivity = () => {
          if (cancelled || !appInited) return
          const shouldRun = !isTabHidden && isInViewport
          try {
            if (shouldRun) {
              if (!app.ticker.started) app.ticker.start()
            } else if (app.ticker.started) {
              app.ticker.stop()
            }
          } catch {
            // ignore ticker state transitions during teardown
          }
        }

        if (typeof document !== 'undefined') {
          handleVisibilityChange = () => {
            isTabHidden = document.hidden
            syncTickerActivity()
          }
          document.addEventListener('visibilitychange', handleVisibilityChange)
        }

        if (typeof IntersectionObserver !== 'undefined') {
          visibilityObserver = new IntersectionObserver(
            (entries) => {
              const entry = entries[0]
              if (!entry) return
              isInViewport = entry.isIntersecting
              syncTickerActivity()
            },
            { threshold: 0.01 },
          )
          visibilityObserver.observe(host)
        }

        syncTickerActivity()
        setMeshReady(true)
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : ''
          if (msg.includes('Mascot texture') || msg.includes('Invalid mascot texture')) {
            onErrorRef.current?.()
          }
          setFallback(true)
        }
      }
    }

    void init()

    return () => {
      cancelled = true
      observer?.disconnect()
      visibilityObserver?.disconnect()
      if (handleVisibilityChange && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
      if (appInited) {
        if (tickerFn) {
          try {
            app.ticker.remove(tickerFn)
          } catch {
            // ignore
          }
        }
        try {
          app.destroy(true, { children: true, texture: false })
        } catch {
          // ignore
        }
      }
    }
  }, [compactCameo, src, useFallback])

  if (useFallback) {
    return (
      <div className={`relative flex items-end justify-center overflow-hidden ${className}`}>
        <img
          src={src}
          alt={alt}
          onError={onError}
          className="max-h-full max-w-full object-contain object-bottom"
          style={{
            filter:
              mood === 'celebrate'
                ? `drop-shadow(0 0 22px rgba(255, 212, 59, 0.85)) drop-shadow(0 0 12px ${accentHex})`
                : mood === 'attack'
                  ? `drop-shadow(0 0 24px ${accentHex}) brightness(1.15)`
                  : `drop-shadow(0 12px 18px rgba(0, 0, 0, 0.72))`,
          }}
        />
      </div>
    )
  }

  return (
    <div
      data-live2d-mascot="pixi-mesh"
      data-live2d-mood={mood}
      className={`relative h-full w-full overflow-visible ${className}`}
    >
      {/* Crisp immediate placeholder while WebGL mesh texture finishes decoding */}
      {!meshReady && (
        <img
          src={src}
          alt={alt}
          onError={() => {
            onErrorRef.current?.()
            setFallback(true)
          }}
          className="pointer-events-none absolute inset-0 m-auto max-h-full max-w-full object-contain object-bottom opacity-90"
        />
      )}
      <div
        ref={hostRef}
        aria-label={alt}
        role="img"
        className="h-full w-full"
        style={{ opacity: meshReady ? 1 : 0, transition: 'opacity 140ms ease-out' }}
      />
    </div>
  )
}
