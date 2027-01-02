import { Application, Graphics, MeshPlane, Texture } from 'pixi.js'
import { useEffect, useRef, useState } from 'react'

export interface PixiLive2DMascotProps {
  src: string
  /** Optional expressive Win / Celebrate reaction pose sprite preloaded alongside idle src. */
  winPoseAsset?: string
  alt: string
  mood: 'idle' | 'tease' | 'attack' | 'celebrate' | 'near-miss' | 'win' | 'overdrive'
  accentHex: string
  secondaryHex?: string
  lookTargetX?: number
  lookTargetY?: number
  hypePulseSeq?: number
  /** 0 = calm, 1 = heated, 2 = electric, 3+ = blazing golden overdrive */
  streakLevel?: number
  reducedMotion?: boolean
  compactCameo?: boolean
  className?: string
  onError?: () => void
}

interface SpringScalar {
  pos: number
  vel: number
}

// Anatomical high-precision mesh density for crisp rigid-head isolation & silky hair/wing/skirt curves
const VERTS_X = 14
const VERTS_Y = 18
const GOLD_NUM = 0xffd43b
const CREAM_NUM = 0xfff3bf
const NEARMISS_NUM = 0xf87171
const ELECTRIC_NUM = 0x38bdf8
const DEG_TO_RAD = Math.PI / 180
const MAX_HEAD_SWAY_RAD = 2.2 * DEG_TO_RAD

// Shared module-level decoded image promise cache so switching slots reuses
// already-loaded mascot images with zero re-fetch or decode hitch.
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

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

/**
 * Critically-damped spring integrator (zeta = 1.0 by default, or tunable dampingRatio)
 * using real clamped dt so mood transitions, scale, hop, lean, aura & look-at never snap.
 */
function stepSpring(
  spring: SpringScalar,
  target: number,
  omega: number,
  dt: number,
  dampingRatio = 1.0,
): number {
  const stiffness = omega * omega
  const damping = 2 * dampingRatio * omega
  // Sub-step if dt is large to keep spring unconditionally smooth & stable at 60fps
  const subSteps = dt > 0.02 ? 2 : 1
  const h = dt / subSteps
  for (let i = 0; i < subSteps; i += 1) {
    const accel = (target - spring.pos) * stiffness - spring.vel * damping
    spring.vel += accel * h
    spring.pos += spring.vel * h
  }
  return spring.pos
}

/** Smooth organic dual-harmonic breathing wave normalized cleanly to [-1, 1]. */
function sampleOrganicBreath(phaseTime: number): number {
  return (Math.sin(phaseTime * 1.55) + 0.25 * Math.sin(phaseTime * 0.72)) / 1.25
}

function drawFourPointStar(g: Graphics, cx: number, cy: number, radius: number, color: number, alpha: number) {
  if (alpha <= 0.01 || radius <= 0.3) return
  const inner = radius * 0.32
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

function strokeCleanArc(
  g: Graphics,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  style: { color: number; width: number; alpha: number },
) {
  g.beginPath()
  g.moveTo(cx + Math.cos(startAngle) * r, cy + Math.sin(startAngle) * r)
  g.arc(cx, cy, r, startAngle, endAngle)
  g.stroke(style)
}

function isWinCelebrateMood(mood: PixiLive2DMascotProps['mood']): boolean {
  return mood === 'win' || mood === 'celebrate' || mood === 'overdrive'
}

/** Soft multi-stop feathered radial glow (eliminates harsh circular/boxy edges). */
function drawFeatheredHalo(
  g: Graphics,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: number,
  peakAlpha: number,
  steps = 6,
) {
  if (peakAlpha <= 0.004 || rx <= 1 || ry <= 1) return
  for (let i = steps; i >= 1; i -= 1) {
    const frac = i / steps
    const falloff = (1 - frac * 0.78) * (1 - frac * 0.78)
    g.ellipse(cx, cy, rx * frac, ry * frac)
    g.fill({ color, alpha: (peakAlpha / steps) * (1.25 + falloff * 1.9) })
  }
}

function drawSakuraPetal(
  g: Graphics,
  cx: number,
  cy: number,
  size: number,
  angle: number,
  color: number,
  alpha: number,
) {
  if (alpha <= 0.01) return
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const pts: Array<[number, number]> = [
    [0, -size * 1.05],
    [size * 0.62, -size * 0.42],
    [size * 0.48, size * 0.68],
    [0, size * 0.42],
    [-size * 0.48, size * 0.68],
    [-size * 0.62, -size * 0.42],
  ]
  const poly: number[] = []
  for (let i = 0; i < pts.length; i += 1) {
    const [px, py] = pts[i]
    poly.push(cx + px * cos - py * sin, cy + px * sin + py * cos)
  }
  g.poly(poly)
  g.fill({ color, alpha })
}

function fallbackRigClass(mood: PixiLive2DMascotProps['mood'], allowMotion: boolean): string {
  if (!allowMotion) return ''
  if (mood === 'tease') return 'gampo-mascot-tease'
  if (mood === 'attack') return 'gampo-mascot-attack'
  if (isWinCelebrateMood(mood)) return 'gampo-mascot-celebrate'
  if (mood === 'near-miss') return 'gampo-mascot-nearmiss'
  return 'gampo-mascot-idle'
}

export function PixiLive2DMascot({
  src,
  winPoseAsset,
  alt,
  mood,
  accentHex,
  secondaryHex,
  lookTargetX = 0,
  lookTargetY = 0,
  hypePulseSeq = 0,
  streakLevel = 0,
  reducedMotion = false,
  compactCameo = false,
  className = '',
  onError,
}: PixiLive2DMascotProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [fallback, setFallback] = useState(false)
  const [meshReady, setMeshReady] = useState(false)
  const [winPoseFailed, setWinPoseFailed] = useState(false)

  const safeStreak = Number.isFinite(streakLevel) ? Math.max(0, streakLevel) : 0
  const streakTier = Math.floor(Math.min(4, safeStreak))

  // Live prop refs so state/look/hype/streak updates run at 60fps without rebuilding WebGL
  const moodRef = useRef(mood)
  const accentNumRef = useRef(parseHexColor(accentHex, GOLD_NUM))
  const secondaryNumRef = useRef(parseHexColor(secondaryHex, CREAM_NUM))
  const lookTargetRef = useRef({ x: clamp(lookTargetX, -1, 1), y: clamp(lookTargetY, -1, 1) })
  const hypeSeqRef = useRef(hypePulseSeq)
  const streakLevelRef = useRef(safeStreak)
  const onErrorRef = useRef(onError)

  moodRef.current = mood
  accentNumRef.current = parseHexColor(accentHex, GOLD_NUM)
  secondaryNumRef.current = parseHexColor(secondaryHex, CREAM_NUM)
  lookTargetRef.current = {
    x: clamp(Number.isFinite(lookTargetX) ? lookTargetX : 0, -1, 1),
    y: clamp(Number.isFinite(lookTargetY) ? lookTargetY : 0, -1, 1),
  }
  hypeSeqRef.current = hypePulseSeq
  streakLevelRef.current = safeStreak
  onErrorRef.current = onError

  const prefersReduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const motionDisabled = Boolean(reducedMotion || prefersReduced)
  const hardFallback = Boolean(motionDisabled || !src)
  const useFallback = Boolean(hardFallback || fallback)

  // Reset fallback & ready state whenever texture URL changes
  useEffect(() => {
    setFallback(false)
    setMeshReady(false)
  }, [src])

  useEffect(() => {
    setWinPoseFailed(false)
  }, [winPoseAsset])

  // Keep Pixi lifecycle bound to hardFallback/src so soft WebGL context-loss fallback
  // keeps app.canvas mounted and listening for `webglcontextrestored`.
  useEffect(() => {
    if (hardFallback) return undefined
    const host = hostRef.current
    if (!host || typeof window === 'undefined') return undefined

    let cancelled = false
    let appInited = false
    let isContextLost = false
    let observer: ResizeObserver | null = null
    let visibilityObserver: IntersectionObserver | null = null
    let handleVisibilityChange: (() => void) | null = null
    let boundCanvas: HTMLCanvasElement | null = null
    let handleContextLost: ((event: Event) => void) | null = null
    let handleContextRestored: (() => void) | null = null
    let tickerFn: ((ticker: { deltaTime: number }) => void) | null = null
    const app = new Application()

    const defaultW = compactCameo ? 124 : 216
    const defaultH = compactCameo ? 148 : 340

    const init = async () => {
      try {
        const initW = Math.max(48, Math.floor(host.clientWidth || defaultW))
        const initH = Math.max(48, Math.floor(host.clientHeight || defaultH))

        await app.init({
          width: initW,
          height: initH,
          backgroundAlpha: 0,
          antialias: true,
          resolution: Math.min(2, window.devicePixelRatio || 1),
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

        let isTabHidden = typeof document !== 'undefined' ? document.hidden : false
        let isInViewport = true

        const syncTickerActivity = () => {
          if (cancelled || !appInited) return
          const shouldRun = !isTabHidden && isInViewport && !isContextLost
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

        const canvasEl = app.canvas as HTMLCanvasElement
        boundCanvas = canvasEl

        handleContextLost = (event: Event) => {
          event.preventDefault()
          isContextLost = true
          try {
            if (app.ticker.started) app.ticker.stop()
          } catch {
            // ignore ticker pause errors during context loss
          }
          if (!cancelled) {
            setFallback(true)
          }
        }

        handleContextRestored = () => {
          isContextLost = false
          if (!cancelled) {
            setFallback(false)
            syncTickerActivity()
          }
        }

        canvasEl.addEventListener('webglcontextlost', handleContextLost, false)
        canvasEl.addEventListener('webglcontextrestored', handleContextRestored, false)

        // Reuse shared decoded image promise cache for instant switching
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

        // Optional expressive Win/Celebrate/Overdrive reaction pose MeshPlane (preloaded non-blocking)
        let winPlane: MeshPlane | null = null
        let winBasePositions: Float32Array | null = null
        let winTexW = texW
        let winTexH = texH
        let winFitScale = 1
        let winBasePlaneX = 0
        let winBasePlaneY = 0
        let winDrawW = initW
        let winDrawH = initH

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
        let baseFitScale = 1
        let drawW = initW
        let drawH = initH

        const layoutWinPlane = () => {
          if (!winPlane) return
          const padX = Math.max(6, stageW * (compactCameo ? 0.06 : 0.08))
          const padTop = Math.max(8, stageH * (compactCameo ? 0.07 : 0.1))
          const padBottom = Math.max(3, stageH * 0.025)
          const availW = Math.max(24, stageW - padX * 2)
          const availH = Math.max(24, stageH - padTop - padBottom)
          winFitScale = Math.min(availW / winTexW, availH / winTexH)
          winDrawW = winTexW * winFitScale
          winDrawH = winTexH * winFitScale
          winBasePlaneX = (stageW - winDrawW) * 0.5
          winBasePlaneY = stageH - padBottom - winDrawH
          winPlane.scale.set(winFitScale)
          winPlane.position.set(winBasePlaneX, winBasePlaneY)
        }

        const layoutPlane = (w: number, h: number) => {
          stageW = Math.max(48, Math.floor(w))
          stageH = Math.max(48, Math.floor(h))
          const padX = Math.max(6, stageW * (compactCameo ? 0.06 : 0.08))
          const padTop = Math.max(8, stageH * (compactCameo ? 0.07 : 0.1))
          const padBottom = Math.max(3, stageH * 0.025)
          const availW = Math.max(24, stageW - padX * 2)
          const availH = Math.max(24, stageH - padTop - padBottom)
          baseFitScale = Math.min(availW / texW, availH / texH)
          drawW = texW * baseFitScale
          drawH = texH * baseFitScale
          basePlaneX = (stageW - drawW) * 0.5
          basePlaneY = stageH - padBottom - drawH
          plane.scale.set(baseFitScale)
          plane.position.set(basePlaneX, basePlaneY)
          layoutWinPlane()
        }

        layoutPlane(initW, initH)

        // Preload optional expressive win/celebrate pose texture alongside idle pose
        if (winPoseAsset && winPoseAsset !== src) {
          void loadDecodedMascotImage(winPoseAsset)
            .then((winImg) => {
              if (cancelled || !appInited) return
              const nw = winImg.naturalWidth || winImg.width
              const nh = winImg.naturalHeight || winImg.height
              if (nw <= 0 || nh <= 0) return
              const winTex = Texture.from(winImg)
              const nextWinPlane = new MeshPlane({
                texture: winTex,
                verticesX: VERTS_X,
                verticesY: VERTS_Y,
              })
              nextWinPlane.autoResize = false
              nextWinPlane.alpha = 0
              nextWinPlane.visible = false
              winBasePositions = new Float32Array(nextWinPlane.geometry.positions)
              winTexW = Math.max(1, winTex.width || nw)
              winTexH = Math.max(1, winTex.height || nh)
              winPlane = nextWinPlane
              const planeIdx = app.stage.getChildIndex(plane)
              app.stage.addChildAt(nextWinPlane, Math.max(0, planeIdx + 1))
              layoutWinPlane()
            })
            .catch(() => {
              // Optional win pose asset unavailable — seamlessly stay on idle Live2D rig
            })
        }

        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver((entries) => {
            if (cancelled || !appInited || isContextLost) return
            const rect = entries[0]?.contentRect
            const nextW = Math.max(48, Math.floor(rect?.width || host.clientWidth || defaultW))
            const nextH = Math.max(48, Math.floor(rect?.height || host.clientHeight || defaultH))
            if (nextW === stageW && nextH === stageH) return
            app.renderer.resize(nextW, nextH)
            layoutPlane(nextW, nextH)
          })
          observer.observe(host)
        }

        // Critically-damped spring simulation state (zero abrupt mood pops!)
        let clock = 0
        let breathClock = 0
        let prevMood = moodRef.current
        let moodEnteredAt = 0
        let lastHypeSeq = hypeSeqRef.current
        let hypeTriggeredAt = -10

        const lookXSpring: SpringScalar = { pos: lookTargetRef.current.x, vel: 0 }
        const lookYSpring: SpringScalar = { pos: lookTargetRef.current.y, vel: 0 }
        const scaleSpring: SpringScalar = { pos: 1, vel: 0 }
        const hopSpring: SpringScalar = { pos: 0, vel: 0 }
        const leanSpring: SpringScalar = { pos: 0, vel: 0 }
        const auraSpring: SpringScalar = { pos: 0.35, vel: 0 }
        const waveGainSpring: SpringScalar = { pos: 1, vel: 0 }
        const breathRateSpring: SpringScalar = { pos: 1, vel: 0 }
        const headTiltSpring: SpringScalar = { pos: 0, vel: 0 }
        const wingFlareSpring: SpringScalar = { pos: 0, vel: 0 }
        const winPoseSpring: SpringScalar = { pos: isWinCelebrateMood(moodRef.current) ? 1 : 0, vel: 0 }

        const bokehCount = compactCameo ? 7 : 12
        const sakuraHaloCount = compactCameo ? 6 : 10
        const confettiCount = compactCameo ? 8 : 14

        /**
         * Anatomical Rigid-Head + Soft-Secondary-Motion Vertex Rigging:
         * - Rigid Head & Face Core (v < 0.36 && 0.24 < u < 0.76): ZERO wavy ripple warp!
         *   Pure rigid-body micro rotation around neck pivot (0.5, 0.35) + uniform chest rise lift.
         * - Breathing Upper Torso (0.34 <= v <= 0.56): subtle ±0.6% horizontal chest expansion
         *   synced with dual-harmonic breathing (sin(t*1.55) + 0.25*sin(t*0.72)).
         * - Silky Hair Strands, Wings & Flowing Skirt Hem (u < 0.26 || u > 0.74 || v > 0.56):
         *   smooth phase-lagged secondary-motion flutter reacting dynamically to mood surges.
         */
        const deformMascotMesh = (
          targetPlane: MeshPlane,
          basePos: Float32Array,
          mTexW: number,
          mTexH: number,
          t: number,
          dualBreath: number,
          breathLag: number,
          headAngleRad: number,
          chestLiftFrac: number,
          smoothLookX: number,
          smoothLookY: number,
          waveGain: number,
          wingFlare: number,
          hypeEnv: number,
        ) => {
          const positions = targetPlane.geometry.positions
          const pivotX = mTexW * 0.5
          const pivotY = mTexH * 0.35
          const cosHead = Math.cos(headAngleRad)
          const sinHead = Math.sin(headAngleRad)
          const breath01 = 0.5 + 0.5 * dualBreath
          const headLookDx = smoothLookX * mTexW * 0.015
          const headLookDy = smoothLookY * mTexH * 0.009

          for (let row = 0; row < VERTS_Y; row += 1) {
            const v = row / (VERTS_Y - 1)
            const feetAnchor = 1 - smoothstep(0.87, 0.98, v)

            // Smooth vertical weights
            const headVWeight = 1 - smoothstep(0.36, 0.46, v)
            const uniformLiftWeight = 1 - smoothstep(0.38, 0.88, v)
            const torsoBell =
              v >= 0.34 && v <= 0.56 ? Math.sin(((v - 0.34) / 0.22) * Math.PI) : 0
            const skirtVWeight =
              v > 0.56 ? smoothstep(0.56, 0.82, v) * (1 - smoothstep(0.89, 0.98, v)) : 0
            const wingVWeight =
              v >= 0.26 && v <= 0.72 ? Math.sin(((v - 0.26) / 0.46) * Math.PI) : 0

            for (let col = 0; col < VERTS_X; col += 1) {
              const u = col / (VERTS_X - 1)
              const idx = (row * VERTS_X + col) * 2
              const bx = basePos[idx]
              const by = basePos[idx + 1]

              if (feetAnchor <= 0.0001) {
                positions[idx] = bx
                positions[idx + 1] = by
                continue
              }

              const uFromCenter = u - 0.5
              const absSide = Math.abs(uFromCenter)
              const isRigidHeadCore = v < 0.36 && u > 0.24 && u < 0.76

              // Head rigid-body mask: strictly 1.0 across entire head/face core (v < 0.36, 0.24 < u < 0.76)
              const headUWeight =
                smoothstep(0.18, 0.24, u) * (1 - smoothstep(0.76, 0.82, u))
              const headRigidMask = isRigidHeadCore ? 1 : headVWeight * headUWeight
              // Outer upper hair strands gently inherit head rotation so locks stay anchored to the skull
              const headFollowWeight = isRigidHeadCore
                ? 1
                : headVWeight * (0.58 + 0.42 * headUWeight)

              // 1. Clean rigid-body micro rotation around neck pivot (0.5, 0.35)
              const rx = bx - pivotX
              const ry = by - pivotY
              let dx = (rx * (cosHead - 1) - ry * sinHead) * headFollowWeight
              let dy = (rx * sinHead + ry * (cosHead - 1)) * headFollowWeight

              // 2. Gentle uniform vertical breathing lift (0.6%-1.1% chest rise) + subtle crisp look parallax
              dy -= breath01 * chestLiftFrac * mTexH * uniformLiftWeight
              dx += headLookDx * uniformLiftWeight
              dy += headLookDy * uniformLiftWeight

              // 3. Breathing Upper Torso (0.34 <= v <= 0.56): subtle ±0.6% horizontal chest expansion
              if (!isRigidHeadCore && torsoBell > 0) {
                const torsoMask = torsoBell * (1 - headRigidMask)
                const chestSide = clamp(uFromCenter / 0.26, -1, 1)
                dx += chestSide * torsoMask * dualBreath * mTexW * 0.006
                if (hypeEnv > 0.001) {
                  dx += chestSide * torsoMask * hypeEnv * mTexW * 0.012
                }
              }

              // 4. Silky Hair Strands, Wings & Flowing Skirt Hem (u < 0.26 || u > 0.74 || v > 0.56)
              //    Strictly ZERO inside the Rigid Head & Face Core!
              if (!isRigidHeadCore && (u < 0.26 || u > 0.74 || v > 0.56)) {
                const sideOuter =
                  u < 0.26
                    ? smoothstep(0.26, 0.02, u)
                    : u > 0.74
                      ? smoothstep(0.74, 0.98, u)
                      : 0
                const skirtSideBoost = 0.52 + 0.48 * smoothstep(0.06, 0.38, absSide)
                const secondaryMask =
                  Math.max(sideOuter * feetAnchor, skirtVWeight * skirtSideBoost) *
                  (1 - headRigidMask)

                if (secondaryMask > 0.001) {
                  const sideSign = u < 0.5 ? -1 : 1
                  // Phase-lagged secondary flutter trailing slightly behind torso breath
                  const waveX =
                    0.56 * Math.sin(t * 2.15 - v * 4.2 + sideSign * 0.75) +
                    0.22 * Math.sin(t * 3.55 - v * 6.0 + u * 2.4) +
                    0.42 * breathLag * sideSign
                  const waveY =
                    0.52 * Math.cos(t * 1.95 - v * 3.8 + sideSign * 0.55) -
                    0.34 * breathLag

                  dx += waveX * secondaryMask * waveGain * mTexW * 0.0135
                  dy += waveY * secondaryMask * waveGain * mTexH * 0.0072

                  // Dynamic wing & hair flare on mood surges (tease/attack/celebrate/overdrive/hype)
                  if (sideOuter > 0 && wingVWeight > 0 && Math.abs(wingFlare) > 0.001) {
                    const wingFactor = sideOuter * wingVWeight * feetAnchor
                    dx += sideSign * wingFlare * wingFactor * mTexW * 0.034
                    dy -= wingFlare * wingFactor * mTexH * 0.014
                  }
                }
              }

              positions[idx] = bx + dx
              positions[idx + 1] = by + dy
            }
          }
          targetPlane.geometry.getBuffer('aPosition').update()
        }

        tickerFn = (ticker) => {
          if (cancelled || isContextLost) return
          const dt = clamp((ticker.deltaTime || 1) / 60, 0.001, 0.05)
          clock += dt
          const t = clock

          const curMood = moodRef.current
          const isWinMood = isWinCelebrateMood(curMood)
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
          const hypeEnv = hypeActive
            ? Math.sin((hypeAge / 0.72) * Math.PI) * Math.exp(-hypeAge * 2.1)
            : 0

          const streak = Math.max(0, streakLevelRef.current)
          const streakIntensity = Math.min(3, streak)
          const isOverdrive = streak >= 3 || curMood === 'overdrive'
          const isElectric = streak >= 2

          // Target parameters per mood — all smoothly integrated through critically-damped springs!
          let targetBreathRate = 1.0 + streakIntensity * 0.08
          let targetScale = 1.0
          let targetHop = 0
          let targetLeanX = 0
          let targetAura = 0.34 + streakIntensity * 0.16
          let targetWaveGain = 1.0 + streakIntensity * 0.12
          let targetWingFlare = streakIntensity * 0.14
          let targetMoodTiltRad = 0

          if (curMood === 'tease') {
            targetBreathRate = 1.32 + streakIntensity * 0.06
            targetScale = 1.026
            targetHop = 0.012
            targetLeanX = -0.016
            targetAura = 0.82
            targetWaveGain = 1.75
            targetWingFlare = 0.55
            targetMoodTiltRad = -1.1 * DEG_TO_RAD
          } else if (curMood === 'attack') {
            const strikeCurve =
              moodAge < 0.16
                ? smoothstep(0, 0.16, moodAge)
                : Math.exp(-(moodAge - 0.16) * 3.4)
            targetBreathRate = 1.38
            targetScale = 1.0 + 0.052 * strikeCurve
            targetHop = 0.022 * strikeCurve
            targetLeanX = -0.046 * strikeCurve
            targetAura = 0.95 + 0.25 * strikeCurve
            targetWaveGain = 1.95 + 0.55 * strikeCurve
            targetWingFlare = 0.95 * strikeCurve
            targetMoodTiltRad = -1.8 * DEG_TO_RAD * strikeCurve
          } else if (isWinMood) {
            const celebBounce = 0.5 + 0.5 * Math.sin(t * (curMood === 'overdrive' ? 4.4 : 3.8))
            targetBreathRate = curMood === 'overdrive' ? 1.36 : 1.24
            targetScale = (curMood === 'overdrive' ? 1.042 : 1.028) + celebBounce * 0.012
            targetHop = (compactCameo ? 0.026 : curMood === 'overdrive' ? 0.046 : 0.036) * celebBounce
            targetLeanX = -0.01
            targetAura = curMood === 'overdrive' ? 1.25 : 1.0
            targetWaveGain = curMood === 'overdrive' ? 2.05 : 1.82
            targetWingFlare = curMood === 'overdrive' ? 0.78 : 0.56
            targetMoodTiltRad = 1.0 * DEG_TO_RAD * Math.sin(t * 2.1)
          } else if (curMood === 'near-miss') {
            const recoilEnv = Math.exp(-moodAge * 3.2)
            targetBreathRate = 1.05
            targetScale = 0.988
            targetHop = 0
            targetLeanX = 0.02 * recoilEnv
            targetAura = 0.45
            targetWaveGain = 1.15
            targetWingFlare = -0.18 * recoilEnv
            targetMoodTiltRad = 1.7 * DEG_TO_RAD * recoilEnv
          }

          if (hypeActive) {
            targetScale += hypeEnv * 0.042
            targetHop += hypeEnv * 0.028
            targetAura += hypeEnv * 0.45
            targetWaveGain = Math.max(targetWaveGain, 1.0 + hypeEnv * 1.45)
            targetWingFlare += hypeEnv * 0.65
          }

          // Advance springs (critically damped for silky mood transitions, lightly lively on hop/scale)
          const smoothLookX = clamp(stepSpring(lookXSpring, lookTargetRef.current.x, 8.2, dt, 1.0), -1.1, 1.1)
          const smoothLookY = clamp(stepSpring(lookYSpring, lookTargetRef.current.y, 8.2, dt, 1.0), -1.1, 1.1)
          const smoothBreathRate = stepSpring(breathRateSpring, targetBreathRate, 4.5, dt, 1.0)
          const smoothScale = stepSpring(scaleSpring, targetScale, 11.0, dt, 0.92)
          const smoothHopFrac = Math.max(0, stepSpring(hopSpring, targetHop, 10.5, dt, 0.88))
          const smoothLeanFrac = stepSpring(leanSpring, targetLeanX, 11.5, dt, 0.95)
          const smoothAura = Math.max(0.1, stepSpring(auraSpring, targetAura, 6.2, dt, 1.0))
          const smoothWaveGain = stepSpring(waveGainSpring, targetWaveGain, 6.8, dt, 1.0)
          const smoothWingFlare = stepSpring(wingFlareSpring, targetWingFlare, 10.0, dt, 0.92)

          // Integrate breathing phase smoothly so frequency shifts NEVER cause phase snaps
          breathClock += dt * smoothBreathRate
          const dualBreath = sampleOrganicBreath(breathClock)
          const breathLag = sampleOrganicBreath(breathClock - 0.24)
          const chestLiftFrac = clamp(0.0078 + (smoothAura - 0.34) * 0.0032, 0.006, 0.011)

          // Rigid head angle: ±2.2° organic dual-harmonic sway + subtle pointer/reel look-at tilt
          const targetHeadAngle = clamp(
            dualBreath * MAX_HEAD_SWAY_RAD + smoothLookX * 0.022 + targetMoodTiltRad,
            -4.2 * DEG_TO_RAD,
            4.2 * DEG_TO_RAD,
          )
          const smoothHeadAngle = stepSpring(headTiltSpring, targetHeadAngle, 8.5, dt, 1.0)

          // Smooth alpha-interpolated crossfade to optional winPoseAsset + luminous transition flash
          const targetWinPose = winPlane && isWinMood ? 1 : 0
          const rawWinBlend = clamp(stepSpring(winPoseSpring, targetWinPose, 11.5, dt, 1.0), 0, 1)
          const easedWinAlpha = rawWinBlend * rawWinBlend * (3 - 2 * rawWinBlend)
          const crossfadeFlash = Math.sin(easedWinAlpha * Math.PI)
          const swapPop = 1 + crossfadeFlash * 0.026

          const showIdlePlane = !winPlane || easedWinAlpha < 0.996
          const showWinPlane = Boolean(winPlane && winBasePositions && easedWinAlpha > 0.004)

          plane.visible = showIdlePlane
          plane.alpha = showIdlePlane ? (winPlane ? 1 - easedWinAlpha : 1) : 0
          if (showIdlePlane) {
            deformMascotMesh(
              plane,
              basePositions,
              texW,
              texH,
              t,
              dualBreath,
              breathLag,
              smoothHeadAngle,
              chestLiftFrac,
              smoothLookX,
              smoothLookY,
              smoothWaveGain,
              smoothWingFlare,
              hypeEnv,
            )
          }

          if (winPlane && winBasePositions) {
            winPlane.visible = showWinPlane
            winPlane.alpha = showWinPlane ? easedWinAlpha : 0
            if (showWinPlane) {
              deformMascotMesh(
                winPlane,
                winBasePositions,
                winTexW,
                winTexH,
                t,
                dualBreath,
                breathLag,
                smoothHeadAngle,
                chestLiftFrac,
                smoothLookX,
                smoothLookY,
                smoothWaveGain,
                smoothWingFlare,
                hypeEnv,
              )
            }
          }

          // Smooth spring-driven stage transform (feet stay smoothly grounded with soft buoyant rise)
          const totalScaleMul = smoothScale * swapPop
          const hopPx = smoothHopFrac * stageH
          const leanPx = smoothLeanFrac * stageW
          const popDx = drawW * (totalScaleMul - 1) * 0.5
          const popDy = drawH * (totalScaleMul - 1)
          plane.scale.set(baseFitScale * totalScaleMul)
          plane.position.set(basePlaneX - popDx + leanPx, basePlaneY - popDy - hopPx)

          if (winPlane) {
            const winPopDx = winDrawW * (totalScaleMul - 1) * 0.5
            const winPopDy = winDrawH * (totalScaleMul - 1)
            winPlane.scale.set(winFitScale * totalScaleMul)
            winPlane.position.set(winBasePlaneX - winPopDx + leanPx, winBasePlaneY - winPopDy - hopPx)
          }

          // Layered Feathered Studio Rim-Halo, Floor Glow Pedestal & Airy Starlight Bokeh
          const accentNum = accentNumRef.current
          const secondaryNum = secondaryNumRef.current
          const cx = stageW * 0.5 + leanPx * 0.45
          const cy = stageH * 0.54
          const minDim = Math.min(stageW, stageH)
          const activeBaseX = showWinPlane && easedWinAlpha > 0.5 ? winBasePlaneX : basePlaneX
          const activeBaseY = showWinPlane && easedWinAlpha > 0.5 ? winBasePlaneY : basePlaneY
          const activeDrawW = showWinPlane && easedWinAlpha > 0.5 ? winDrawW : drawW
          const activeDrawH = showWinPlane && easedWinAlpha > 0.5 ? winDrawH : drawH
          const headAnchorX = activeBaseX + activeDrawW * 0.5 + leanPx + smoothLookX * activeDrawW * 0.015
          const headAnchorY = activeBaseY + activeDrawH * 0.2 - hopPx + smoothLookY * activeDrawH * 0.009

          backFx.clear()
          frontFx.clear()

          const auraColor =
            isWinMood || isOverdrive
              ? GOLD_NUM
              : curMood === 'near-miss'
                ? NEARMISS_NUM
                : isElectric
                  ? ELECTRIC_NUM
                  : accentNum
          const auraBreathPulse = 0.94 + 0.06 * dualBreath

          // 1. Soft radial studio rim-halo behind mascot (zero hard disc cutoff!)
          const haloRx = Math.min(stageW * 0.46, activeDrawW * 0.58) * auraBreathPulse * (0.95 + smoothAura * 0.14)
          const haloRy = Math.min(stageH * 0.44, activeDrawH * 0.48) * auraBreathPulse * (0.95 + smoothAura * 0.12)
          drawFeatheredHalo(
            backFx,
            cx,
            cy,
            haloRx,
            haloRy,
            auraColor,
            clamp(0.11 + smoothAura * 0.15, 0.1, 0.34),
            7,
          )
          drawFeatheredHalo(
            backFx,
            cx,
            cy - stageH * 0.04,
            haloRx * 0.62,
            haloRy * 0.58,
            isWinMood || isOverdrive ? CREAM_NUM : secondaryNum,
            clamp(0.08 + smoothAura * 0.12, 0.08, 0.28),
            5,
          )

          // 2. Feathered floor glow pedestal beneath character feet (blends softly into stage!)
          const floorY = stageH * 0.952
          const pedRx = Math.min(stageW * 0.46, activeDrawW * 0.52) * (0.96 + 0.06 * smoothAura)
          const pedRy = Math.max(5, stageH * (compactCameo ? 0.045 : 0.036))
          drawFeatheredHalo(
            backFx,
            cx,
            floorY,
            pedRx,
            pedRy,
            isWinMood || isOverdrive ? GOLD_NUM : auraColor,
            clamp(0.24 + smoothAura * 0.24, 0.22, 0.56),
            6,
          )
          drawFeatheredHalo(
            backFx,
            cx,
            floorY - 1,
            pedRx * 0.56,
            pedRy * 0.48,
            CREAM_NUM,
            clamp(0.16 + smoothAura * 0.16, 0.16, 0.44),
            4,
          )
          // Delicate thin luminous floor ring accent
          backFx.ellipse(cx, floorY, pedRx * 0.72, pedRy * 0.56)
          backFx.stroke({
            color: isWinMood || isOverdrive ? CREAM_NUM : secondaryNum,
            width: 1.1,
            alpha: clamp(0.18 + smoothAura * 0.24, 0.18, 0.52),
          })

          // 3. Luminous crossfade flash aura when morphing between idle & winPoseAsset
          if (crossfadeFlash > 0.02) {
            const flashR = minDim * (0.28 + crossfadeFlash * 0.24)
            drawFeatheredHalo(backFx, cx, cy, flashR, flashR * 1.12, GOLD_NUM, crossfadeFlash * 0.48, 6)
            drawFeatheredHalo(frontFx, cx, cy, flashR * 0.65, flashR * 0.72, CREAM_NUM, crossfadeFlash * 0.22, 4)
            frontFx.circle(cx, cy, minDim * (0.16 + (1 - crossfadeFlash) * 0.3))
            frontFx.stroke({
              color: CREAM_NUM,
              width: 2.2 * crossfadeFlash + 0.4,
              alpha: crossfadeFlash * 0.75,
            })
          }

          // 4. Streak-evolving celestial ring arcs (delicate, clean, never noisy)
          if (streak >= 1 || curMood === 'overdrive') {
            const ringR = minDim * (0.33 + 0.018 * dualBreath)
            backFx.circle(cx, cy, ringR)
            backFx.stroke({
              color: isOverdrive ? GOLD_NUM : isElectric ? ELECTRIC_NUM : accentNum,
              width: isOverdrive ? 2.0 : 1.3,
              alpha: clamp(0.24 + smoothAura * 0.16, 0.2, 0.52),
            })

            if (isElectric || curMood === 'overdrive') {
              const arcCount = isOverdrive ? 5 : 3
              for (let a = 0; a < arcCount; a += 1) {
                const baseAngle = t * (isOverdrive ? 1.85 : 1.35) + (a / arcCount) * Math.PI * 2
                const rOuter = minDim * (0.38 + 0.025 * Math.sin(t * 3.8 + a * 1.9))
                strokeCleanArc(backFx, cx, cy, rOuter, baseAngle, baseAngle + 0.48, {
                  color: a % 2 === 0 ? (isOverdrive ? GOLD_NUM : ELECTRIC_NUM) : CREAM_NUM,
                  width: isOverdrive ? 1.9 : 1.3,
                  alpha: 0.36 + 0.18 * Math.sin(t * 4.6 + a),
                })
              }
            }
          }

          // 5. Golden Crown Arc Halo behind the head for streak >= 2 or Win/Celebrate/Overdrive
          if (streak >= 2 || isWinMood) {
            const haloIntensity = clamp(smoothAura * 0.85, 0.5, 1.0)
            const rMain = Math.max(16, activeDrawW * (compactCameo ? 0.34 : 0.36)) * (0.97 + 0.03 * dualBreath)
            drawFeatheredHalo(backFx, headAnchorX, headAnchorY, rMain * 0.95, rMain * 0.88, GOLD_NUM, 0.16 * haloIntensity, 4)
            strokeCleanArc(backFx, headAnchorX, headAnchorY, rMain, Math.PI * 1.1, Math.PI * 1.9, {
              color: GOLD_NUM,
              width: compactCameo ? 2.0 : 2.6,
              alpha: 0.72 * haloIntensity,
            })
            strokeCleanArc(backFx, headAnchorX, headAnchorY, rMain * 0.87, Math.PI * 1.16, Math.PI * 1.84, {
              color: CREAM_NUM,
              width: compactCameo ? 1.0 : 1.3,
              alpha: 0.58 * haloIntensity,
            })
          }

          // 6. Tease / Attack charging aura rings (soft & clean)
          if (curMood === 'tease' || curMood === 'attack') {
            const isAttack = curMood === 'attack'
            for (let r = 0; r < 2; r += 1) {
              const cycle = (t * (isAttack ? 1.9 : 1.25) + r * 0.5) % 1
              const radius = minDim * (0.16 + (1 - cycle) * 0.32)
              const alpha = Math.sin(cycle * Math.PI) * (isAttack ? 0.55 : 0.42)
              backFx.circle(cx, cy, radius)
              backFx.stroke({
                color: r % 2 === 0 ? accentNum : GOLD_NUM,
                width: isAttack ? 2.0 : 1.5,
                alpha,
              })
            }
          }

          // 7. Delicate floating ambient starlight bokeh particles (clean, airy, never obscuring the face!)
          const activeBokehCount = bokehCount + Math.min(2, Math.floor(streakIntensity)) * 2
          const bokehColor =
            curMood === 'near-miss'
              ? NEARMISS_NUM
              : isWinMood || isOverdrive
                ? GOLD_NUM
                : isElectric
                  ? ELECTRIC_NUM
                  : accentNum
          for (let i = 0; i < activeBokehCount; i += 1) {
            const u1 = deterministicUnit(i * 13.7 + 2.3)
            const u2 = deterministicUnit(i * 29.1 + 6.7)
            const u3 = deterministicUnit(i * 41.3 + 1.9)
            // Keep bokeh gently orbiting the left/right framing edges & lower halo, away from the face core
            const sideSlot = i % 2 === 0 ? 0.08 + u1 * 0.24 : 0.68 + u1 * 0.24
            const speed = (0.14 + u3 * 0.12) * (1 + smoothAura * 0.28)
            const life = (t * speed + u2) % 1
            const px = stageW * sideSlot + Math.sin(t * 1.15 + i * 1.9) * (compactCameo ? 4 : 8)
            const py = stageH * (0.93 - life * 0.82)
            const env = Math.sin(life * Math.PI)
            const twinkle = 0.65 + 0.35 * Math.sin(t * (2.2 + u3 * 1.6) + i * 2.1)
            const alpha = env * twinkle * clamp(0.36 + smoothAura * 0.24, 0.32, 0.72)
            const rad = (compactCameo ? 1.6 : 2.2) + (i % 3) * 0.9

            // Soft translucent bokeh halo + crisp luminous core
            backFx.circle(px, py, rad * 2.6)
            backFx.fill({ color: i % 3 === 0 ? CREAM_NUM : bokehColor, alpha: alpha * 0.18 })
            backFx.circle(px, py, rad * 1.35)
            backFx.fill({ color: i % 3 === 0 ? CREAM_NUM : secondaryNum, alpha: alpha * 0.42 })
            if (i % 3 === 0) {
              drawFourPointStar(backFx, px, py, rad * 1.6, CREAM_NUM, alpha * 0.88)
            } else {
              backFx.circle(px, py, rad * 0.62)
              backFx.fill({ color: CREAM_NUM, alpha: alpha * 0.85 })
            }
          }

          // 8. Win / Celebrate / Overdrive: Graceful rising sakura petals, stars & golden sparkle motes
          if (isWinMood) {
            const swirlRx = Math.min(stageW * 0.43, activeDrawW * 0.54)
            const swirlRy = Math.min(stageH * 0.12, activeDrawH * 0.14)
            for (let s = 0; s < sakuraHaloCount; s += 1) {
              const phase = (s / sakuraHaloCount) * Math.PI * 2
              const life = (t * 0.38 + deterministicUnit(s * 14.3 + 2.7)) % 1
              const orbitAng = t * 1.75 + phase + life * 2.0
              const sx = cx + Math.cos(orbitAng) * swirlRx * (0.8 + 0.2 * Math.sin(life * Math.PI))
              const sy = stageH * (0.88 - life * 0.74) + Math.sin(orbitAng) * swirlRy
              const depthFront = Math.sin(orbitAng) >= 0.25
              const targetGfx = depthFront ? frontFx : backFx
              const sAlpha = Math.sin(life * Math.PI) * (depthFront ? 0.76 : 0.46)
              const pSize = (compactCameo ? 2.4 : 3.6) + (s % 3) * 0.75
              if (s % 3 === 0) {
                drawSakuraPetal(
                  targetGfx,
                  sx,
                  sy,
                  pSize,
                  t * 2.4 + s * 1.3,
                  s % 2 === 0 ? 0xffb3d1 : accentNum,
                  sAlpha,
                )
              } else {
                drawFourPointStar(
                  targetGfx,
                  sx,
                  sy,
                  pSize * 1.15,
                  s % 2 === 0 ? CREAM_NUM : GOLD_NUM,
                  sAlpha,
                )
              }
            }

            for (let i = 0; i < confettiCount; i += 1) {
              const u1 = deterministicUnit(i * 17.3 + 3.1)
              const u2 = deterministicUnit(i * 29.7 + 9.4)
              const life = (t * (0.42 + u1 * 0.34) + u2) % 1
              const px = cx + (u1 - 0.5) * stageW * 0.84 + Math.sin(t * 2.4 + i * 1.4) * (compactCameo ? 5 : 9)
              const py = stageH * (0.94 - life * 0.86)
              const alpha = Math.sin(life * Math.PI) * 0.78
              const r = (compactCameo ? 1.8 : 2.4) + (i % 3) * 0.9
              if (i % 2 === 0) {
                drawFourPointStar(backFx, px, py, r * 1.35, CREAM_NUM, alpha)
              } else {
                const spinX = Math.max(0.28, Math.abs(Math.cos(t * (4.4 + u2 * 2.8) + i)))
                backFx.ellipse(px, py, r * spinX, r)
                backFx.fill({ color: i % 3 === 0 ? accentNum : GOLD_NUM, alpha })
              }
            }
          }

          // 9. Tap-to-Hype clean radial spark burst + soft expanding halo ring
          if (hypeActive) {
            const u = hypeAge / 0.72
            const easeOut = 1 - Math.pow(1 - u, 2.4)
            const fade = Math.max(0, 1 - u)
            frontFx.circle(cx, cy, 12 + easeOut * minDim * 0.42)
            frontFx.stroke({ color: CREAM_NUM, width: 2.2 * fade + 0.5, alpha: fade * 0.82 })

            const sparkCount = compactCameo ? 10 : 14
            for (let i = 0; i < sparkCount; i += 1) {
              const angle = (i / sparkCount) * Math.PI * 2 + (lastHypeSeq % 5) * 0.19
              const reach = (0.26 + deterministicUnit(i * 19.1 + lastHypeSeq) * 0.22) * minDim
              const dist = 12 + easeOut * reach
              const tail = Math.max(6, dist - 12 * fade)
              frontFx.moveTo(cx + Math.cos(angle) * tail, cy + Math.sin(angle) * tail)
              frontFx.lineTo(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist)
              frontFx.stroke({
                color: i % 2 === 0 ? GOLD_NUM : accentNum,
                width: 1.9 * fade + 0.5,
                alpha: fade * 0.9,
              })
            }
          }
        }

        app.ticker.add(tickerFn)

        // Auto-pause WebGL ticker when tab is hidden or mascot container scrolls off-viewport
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
        if (boundCanvas) {
          if (handleContextLost) boundCanvas.removeEventListener('webglcontextlost', handleContextLost)
          if (handleContextRestored) boundCanvas.removeEventListener('webglcontextrestored', handleContextRestored)
          boundCanvas = null
        }
        if (appInited) {
          appInited = false
          try {
            app.destroy(true, { children: true, texture: false })
          } catch {
            // ignore cleanup errors on failed init
          }
        }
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
      if (boundCanvas) {
        if (handleContextLost) {
          boundCanvas.removeEventListener('webglcontextlost', handleContextLost)
        }
        if (handleContextRestored) {
          boundCanvas.removeEventListener('webglcontextrestored', handleContextRestored)
        }
        boundCanvas = null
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
  }, [compactCameo, hardFallback, src, winPoseAsset])

  const winMoodActive = isWinCelebrateMood(mood)
  const hasFallbackWinPose = Boolean(winPoseAsset && winPoseAsset !== src && !winPoseFailed)
  const showCrownHalo = safeStreak >= 2 || winMoodActive
  const fallbackAuraHex =
    winMoodActive || safeStreak >= 3
      ? '#ffd43b'
      : mood === 'near-miss'
        ? '#f87171'
        : safeStreak >= 2
          ? '#38bdf8'
          : accentHex
  const fallbackGlowOpacity = Math.min(0.76, (mood === 'idle' ? 0.34 : 0.56) + Math.min(3, safeStreak) * 0.08)
  const fallbackFilter =
    winMoodActive || safeStreak >= 3
      ? `drop-shadow(0 0 20px rgba(255, 212, 59, 0.82)) drop-shadow(0 0 10px ${accentHex})`
      : mood === 'attack'
        ? `drop-shadow(0 0 22px ${accentHex}) brightness(1.12)`
        : safeStreak >= 2
          ? `drop-shadow(0 0 16px rgba(56, 189, 248, 0.68)) drop-shadow(0 0 8px ${accentHex})`
          : safeStreak >= 1
            ? `drop-shadow(0 0 12px ${accentHex}99) drop-shadow(0 8px 14px rgba(0, 0, 0, 0.52))`
            : `drop-shadow(0 10px 16px rgba(0, 0, 0, 0.48))`

  const renderFallbackStage = (overlay: boolean) => (
    <div
      className={
        overlay
          ? 'pointer-events-none absolute inset-0 flex items-end justify-center overflow-visible'
          : `relative flex h-full w-full items-end justify-center overflow-visible ${className}`
      }
    >
      {/* Feathered Studio Rim-Halo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-[6%] bottom-[6%] top-[10%] rounded-full blur-2xl transition-opacity duration-500"
        style={{
          opacity: fallbackGlowOpacity,
          background: `radial-gradient(circle at 50% 54%, ${fallbackAuraHex}55 0%, ${secondaryHex || accentHex}24 44%, transparent 72%)`,
        }}
      />

      {/* Feathered Floor Glow Pedestal (no harsh dark cutoff!) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-1/2 h-5 w-[82%] -translate-x-1/2 rounded-full blur-md transition-opacity duration-300"
        style={{
          background: `radial-gradient(ellipse at center, ${fallbackAuraHex}88 0%, ${secondaryHex || accentHex}30 55%, transparent 80%)`,
          opacity: winMoodActive ? 0.92 : 0.62,
        }}
      />

      {/* Golden Crown Arc Halo behind head for streak >= 2 or celebrate */}
      {showCrownHalo && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[11%] h-[28%] w-[50%] -translate-x-1/2 rounded-t-full border-t-2 border-x"
          style={{
            borderColor: 'rgba(255, 212, 59, 0.78)',
            boxShadow: '0 -4px 16px rgba(255, 212, 59, 0.45), inset 0 5px 12px rgba(255, 243, 191, 0.28)',
          }}
        />
      )}

      <img
        src={src}
        alt={alt}
        onError={onError}
        className={`relative z-10 max-h-full max-w-full object-contain object-bottom ${fallbackRigClass(mood, !motionDisabled)}`}
        style={{
          filter: fallbackFilter,
          opacity: hasFallbackWinPose && winMoodActive ? 0 : 1,
          transition: 'opacity 260ms ease-out',
        }}
      />
      {hasFallbackWinPose && winPoseAsset && (
        <img
          src={winPoseAsset}
          alt=""
          aria-hidden="true"
          onError={() => setWinPoseFailed(true)}
          className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 mx-auto max-h-full max-w-full object-contain object-bottom ${fallbackRigClass(mood, !motionDisabled)}`}
          style={{
            filter: fallbackFilter,
            opacity: winMoodActive ? 1 : 0,
            transition: 'opacity 260ms ease-out',
          }}
        />
      )}
    </div>
  )

  if (hardFallback) {
    return (
      <div
        data-live2d-mascot="css-fallback"
        data-live2d-mood={mood}
        data-live2d-streak={streakTier}
        className={`relative h-full w-full overflow-visible ${className}`}
      >
        {renderFallbackStage(false)}
      </div>
    )
  }

  return (
    <div
      data-live2d-mascot={useFallback ? 'css-fallback' : 'pixi-mesh'}
      data-live2d-mood={mood}
      data-live2d-streak={streakTier}
      className={`relative h-full w-full overflow-visible ${className}`}
    >
      {/* Crisp immediate placeholder while WebGL mesh texture finishes decoding */}
      {!useFallback && !meshReady && (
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

      {/* Rich GPU CSS fallback during WebGL context loss or init fallback while keeping canvas mounted for recovery */}
      {useFallback && renderFallbackStage(true)}

      <div
        ref={hostRef}
        aria-label={useFallback ? undefined : alt}
        aria-hidden={useFallback ? true : undefined}
        role={useFallback ? undefined : 'img'}
        className="h-full w-full"
        style={{
          opacity: !useFallback && meshReady ? 1 : 0,
          pointerEvents: 'none',
          transition: 'opacity 140ms ease-out',
        }}
      />
    </div>
  )
}
