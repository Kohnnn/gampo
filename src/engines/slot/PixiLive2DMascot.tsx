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

const VERTS_X = 10
const VERTS_Y = 14
const GOLD_NUM = 0xffd43b
const CREAM_NUM = 0xfff3bf
const NEARMISS_NUM = 0xf87171
const ELECTRIC_NUM = 0x38bdf8
const BLINK_PERIOD_SEC = 3.8
const BLINK_DURATION_SEC = 0.14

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

function drawSakuraPetal(
  g: Graphics,
  cx: number,
  cy: number,
  size: number,
  angle: number,
  color: number,
  alpha: number,
) {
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

        // Preload optional expressive win/celebrate pose texture alongside idle pose (gracefully ignored if unavailable)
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

        // Simulation state for 60fps Live2D v2 physics & transitions
        let clock = 0
        let prevMood = moodRef.current
        let moodEnteredAt = 0
        let lastHypeSeq = hypeSeqRef.current
        let hypeTriggeredAt = -10
        let smoothLookX = lookTargetRef.current.x
        let smoothLookY = lookTargetRef.current.y
        let lookVelX = 0
        let lookVelY = 0
        let winPoseBlend = isWinCelebrateMood(moodRef.current) ? 1 : 0

        const baseEmberCount = compactCameo ? 8 : 14
        const baseRuneCount = compactCameo ? 5 : 8
        const confettiCount = compactCameo ? 10 : 16
        const sakuraHaloCount = compactCameo ? 8 : 14

        const deformMascotMesh = (
          targetPlane: MeshPlane,
          basePos: Float32Array,
          mTexW: number,
          mTexH: number,
          t: number,
          curMood: PixiLive2DMascotProps['mood'],
          isWinMood: boolean,
          moodAge: number,
          breathCycle: number,
          microNod: number,
          blinkEnv: number,
          waveGain: number,
          teaseWingCoil: number,
          attackLunge: number,
          attackWingSnap: number,
          celebrateHop: number,
          nearMissRecoil: number,
          hypeActive: boolean,
          hypeEnv: number,
          hypeFlex: number,
        ) => {
          const parallaxUnitX = smoothLookX * mTexW * 0.052
          const parallaxUnitY = smoothLookY * mTexH * 0.03
          const positions = targetPlane.geometry.positions
          for (let row = 0; row < VERTS_Y; row += 1) {
            const v = row / (VERTS_Y - 1)
            const grounded = v >= 0.86
            const groundMask = grounded ? 0 : Math.min(1, (0.86 - v) / 0.14)
            const breathBell =
              !grounded && v >= 0.24 && v <= 0.62 ? Math.sin(((v - 0.24) / 0.38) * Math.PI) : 0
            const headWeight = v < 0.32 ? Math.pow(Math.max(0, 1 - v / 0.32), 1.25) : 0
            const headBlend = clamp((0.34 - v) / 0.14, 0, 1)
            const coreParallaxGain = (0.48 + (1.0 - 0.48) * headBlend) * groundMask
            const eyeBandWeight =
              blinkEnv > 0.001 && v >= 0.14 && v <= 0.24 ? Math.sin(((v - 0.14) / 0.1) * Math.PI) : 0
            const eyeCompressDir = (0.19 - v) / 0.05
            const wingVWeight =
              !grounded && v >= 0.3 && v <= 0.72 ? Math.sin(((v - 0.3) / 0.42) * Math.PI) : 0
            const upperBias = Math.pow(Math.max(0, 1 - v), 1.08) * groundMask

            for (let col = 0; col < VERTS_X; col += 1) {
              const u = col / (VERTS_X - 1)
              const idx = (row * VERTS_X + col) * 2
              const bx = basePos[idx]
              const by = basePos[idx + 1]

              if (grounded) {
                positions[idx] = bx
                positions[idx + 1] = by
                continue
              }

              let dx = 0
              let dy = 0
              const uFromCenter = u - 0.5
              const absSide = Math.abs(uFromCenter)

              if (breathBell > 0) {
                dx += uFromCenter * breathBell * breathCycle * mTexW * 0.038
                dy -= breathBell * (0.5 + 0.5 * breathCycle) * mTexH * 0.012
              }
              dx += Math.sin(t * 1.15) * upperBias * mTexW * 0.011

              const outerMask = absSide > 0.2 ? clamp((absSide - 0.2) / 0.24, 0, 1) : 0
              const parallaxGain = coreParallaxGain * (1 - outerMask) + 1.38 * outerMask * groundMask
              dx += parallaxUnitX * parallaxGain
              dy += parallaxUnitY * parallaxGain

              if (headWeight > 0) {
                dy +=
                  uFromCenter * smoothLookX * headWeight * mTexH * 0.028 +
                  microNod * headWeight * mTexH
              }

              if (eyeBandWeight > 0) {
                const eyeFaceMask = Math.max(0, 1 - absSide / 0.32)
                if (eyeFaceMask > 0) {
                  dy += blinkEnv * eyeBandWeight * eyeFaceMask * eyeCompressDir * mTexH * 0.015
                }
              }

              if (absSide > 0.16) {
                const sideNorm = (absSide - 0.16) / 0.34
                const clothFactor = sideNorm * sideNorm * groundMask
                const wave = Math.sin(t * 3.4 - v * 6.0) + 0.45 * Math.sin(t * 5.7 + u * 4.2)
                dx += wave * clothFactor * waveGain * mTexW * 0.018
                dy += Math.cos(t * 3.1 - v * 5.2) * clothFactor * waveGain * mTexH * 0.007
              }

              if (wingVWeight > 0 && (u < 0.25 || u > 0.75)) {
                const isLeadWing = u < 0.25
                const wingHoriz = isLeadWing ? (0.25 - u) / 0.25 : (u - 0.75) / 0.25
                const wingWeight = wingHoriz * wingVWeight * groundMask

                if (teaseWingCoil > 0) {
                  const coilX = isLeadWing ? 0.052 : 0.036
                  const coilY = isLeadWing ? -0.022 : 0.016
                  dx += teaseWingCoil * wingWeight * mTexW * coilX
                  dy += teaseWingCoil * wingWeight * mTexH * coilY
                }
                if (attackWingSnap !== 0) {
                  if (isLeadWing) {
                    dx -= attackWingSnap * wingWeight * mTexW * 0.138
                    dy -= attackWingSnap * wingWeight * mTexH * 0.034
                  } else {
                    dx += attackWingSnap * wingWeight * mTexW * 0.088
                    dy += attackWingSnap * wingWeight * mTexH * 0.022
                  }
                }
              }

              if (curMood === 'tease') {
                dy += upperBias * mTexH * 0.032
                dx += uFromCenter * groundMask * mTexW * 0.026
                dx += Math.sin(t * 44 + v * 9) * groundMask * mTexW * 0.0075
              } else if (curMood === 'attack') {
                dx -= attackLunge * upperBias * mTexW * 0.14
                dy -= attackLunge * Math.sin(v * Math.PI) * groundMask * mTexH * 0.026
                dx += uFromCenter * attackLunge * upperBias * mTexW * 0.042
              } else if (isWinMood) {
                const bounceGain = curMood === 'overdrive' ? 0.044 : 0.038
                const stretch = (celebrateHop - 0.34) * bounceGain
                dy -= stretch * upperBias * mTexH
                dx -= uFromCenter * stretch * 0.85 * groundMask * mTexW
              } else if (curMood === 'near-miss') {
                if (headWeight > 0) {
                  dx += nearMissRecoil * headWeight * mTexW * 0.095
                }
                dy += Math.exp(-moodAge * 2.6) * upperBias * mTexH * 0.018
              }

              if (hypeActive) {
                dx += uFromCenter * (hypeEnv * 0.09 + hypeFlex * 0.032) * groundMask * mTexW
                dy -= hypeEnv * upperBias * mTexH * 0.045
              }

              positions[idx] = bx + dx
              positions[idx + 1] = by + dy
            }
          }
          targetPlane.geometry.getBuffer('aPosition').update()
        }

        tickerFn = (ticker) => {
          if (cancelled || isContextLost) return
          const dt = Math.min(0.05, Math.max(0.001, (ticker.deltaTime || 1) / 60))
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

          const streak = Math.max(0, streakLevelRef.current)
          const streakIntensity = Math.min(3, streak)
          const streakWhole = Math.floor(streakIntensity)

          // Smooth 180ms alpha crossfade between idle pose and expressive Win/Celebrate/Overdrive pose
          const targetWinPose = winPlane && isWinMood ? 1 : 0
          const crossfadeStep = dt / 0.18
          if (winPoseBlend < targetWinPose) {
            winPoseBlend = Math.min(1, winPoseBlend + crossfadeStep)
          } else if (winPoseBlend > targetWinPose) {
            winPoseBlend = Math.max(0, winPoseBlend - crossfadeStep)
          }
          const easedWinAlpha = winPoseBlend * winPoseBlend * (3 - 2 * winPoseBlend)
          const swapPop = 1 + Math.sin(easedWinAlpha * Math.PI) * 0.032

          // Spring-damped head look-tracking toward cursor / active winning reel
          const targetX = lookTargetRef.current.x
          const targetY = lookTargetRef.current.y
          const stiffness = 62
          const damping = 11.5
          lookVelX += ((targetX - smoothLookX) * stiffness - lookVelX * damping) * dt
          lookVelY += ((targetY - smoothLookY) * stiffness - lookVelY * damping) * dt
          smoothLookX = clamp(smoothLookX + lookVelX * dt, -1.15, 1.15)
          smoothLookY = clamp(smoothLookY + lookVelY * dt, -1.15, 1.15)

          // Cloth / hair wave surge multiplier
          let waveGain = 1.0
          if (curMood === 'tease') waveGain = 2.4
          else if (curMood === 'attack') waveGain = 2.55
          else if (isWinMood) waveGain = curMood === 'overdrive' ? 2.62 : 2.42
          else if (curMood === 'near-miss') waveGain = 1.25
          if (hypeActive) {
            const hypeBoost = 1.0 + 1.45 * Math.sin((hypeAge / 0.72) * Math.PI)
            waveGain = Math.max(waveGain, hypeBoost)
          }
          waveGain *= 1 + streakIntensity * 0.14

          // State-specific envelopes computed once per frame
          const breathSpeed =
            (curMood === 'tease' ? 3.4 : isWinMood ? 2.95 : 2.15) + streakIntensity * 0.25
          const breathCycle = Math.sin(t * breathSpeed)
          const microNod = Math.sin(t * 1.85 + 0.6) * 0.009 + Math.sin(t * 3.1) * 0.003

          // Periodic ~3.8s Eye-Blink / Eye-Glow Pulse (140ms crisp envelope)
          const blinkPhase = (t + 1.4) % BLINK_PERIOD_SEC
          const blinkLocal = blinkPhase - (BLINK_PERIOD_SEC - BLINK_DURATION_SEC)
          const blinkEnv =
            blinkLocal > 0 && blinkLocal < BLINK_DURATION_SEC
              ? Math.sin((blinkLocal / BLINK_DURATION_SEC) * Math.PI)
              : 0

          // Tease anticipation coil + Attack weapon/hand snap with spring-damped recoil
          const teaseWingCoil =
            curMood === 'tease' ? Math.min(1, moodAge / 0.22) * (0.88 + 0.12 * Math.sin(t * 16)) : 0

          let attackLunge = 0
          let attackWingSnap = 0
          if (curMood === 'attack') {
            const phase = Math.min(1, moodAge / 0.64)
            attackLunge =
              phase < 0.24
                ? Math.sin((phase / 0.24) * Math.PI * 0.5)
                : Math.cos(((phase - 0.24) / 0.76) * Math.PI * 0.5) * Math.exp(-(phase - 0.24) * 2.4)

            if (moodAge < 0.065) {
              attackWingSnap = -0.36 * Math.sin((moodAge / 0.065) * Math.PI)
            } else {
              const snapAge = moodAge - 0.065
              const strikeRise = Math.sin(Math.min(1, snapAge / 0.105) * Math.PI * 0.5)
              const springRecoil = Math.cos(snapAge * 17.5) * Math.exp(-snapAge * 5.2)
              attackWingSnap = strikeRise * springRecoil
            }
          }

          const celebrateHop = isWinMood
            ? Math.abs(Math.sin(t * (curMood === 'overdrive' ? 6.4 : 5.7)))
            : 0
          const nearMissRecoil =
            curMood === 'near-miss' ? Math.sin(moodAge * 28) * Math.exp(-moodAge * 5) : 0

          let hypeEnv = 0
          let hypeFlex = 0
          if (hypeActive) {
            hypeEnv = Math.sin((hypeAge / 0.72) * Math.PI) * Math.exp(-hypeAge * 2.2)
            hypeFlex = Math.sin(hypeAge * 18) * Math.exp(-hypeAge * 5.2)
          }

          // Crossfade visibility & deform active MeshPlane(s) cleanly
          const showIdlePlane = !winPlane || easedWinAlpha < 0.998
          const showWinPlane = Boolean(winPlane && winBasePositions && easedWinAlpha > 0.002)

          plane.visible = showIdlePlane
          plane.alpha = showIdlePlane ? (winPlane ? 1 - easedWinAlpha : 1) : 0
          if (showIdlePlane) {
            deformMascotMesh(
              plane,
              basePositions,
              texW,
              texH,
              t,
              curMood,
              isWinMood,
              moodAge,
              breathCycle,
              microNod,
              blinkEnv,
              waveGain,
              teaseWingCoil,
              attackLunge,
              attackWingSnap,
              celebrateHop,
              nearMissRecoil,
              hypeActive,
              hypeEnv,
              hypeFlex,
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
                curMood,
                isWinMood,
                moodAge,
                breathCycle,
                microNod,
                blinkEnv,
                waveGain,
                teaseWingCoil,
                attackLunge,
                attackWingSnap,
                celebrateHop,
                nearMissRecoil,
                hypeActive,
                hypeEnv,
                hypeFlex,
              )
            }
          }

          // Whole-plane buoyant bounce during win/celebrate/overdrive (feet stay grounded in all other states)
          const hopAmp = compactCameo ? 0.058 : curMood === 'overdrive' ? 0.076 : 0.068
          const hopPx = isWinMood ? celebrateHop * stageH * hopAmp : 0
          const lungeOffsetPx = curMood === 'attack' ? -attackLunge * stageW * 0.055 : 0
          const popScaleX = baseFitScale * swapPop
          const popDx = (drawW * (swapPop - 1)) * 0.5
          const popDy = drawH * (swapPop - 1)
          plane.scale.set(popScaleX)
          plane.position.set(basePlaneX - popDx + lungeOffsetPx, basePlaneY - popDy - hopPx)

          if (winPlane) {
            const winPopScale = winFitScale * swapPop
            const winPopDx = (winDrawW * (swapPop - 1)) * 0.5
            const winPopDy = winDrawH * (swapPop - 1)
            winPlane.scale.set(winPopScale)
            winPlane.position.set(winBasePlaneX - winPopDx + lungeOffsetPx, winBasePlaneY - winPopDy - hopPx)
          }

          // 7. Layered WebGL Aura VFX (behind & over mesh — 100% deterministic trig/index formulas)
          const accentNum = accentNumRef.current
          const secondaryNum = secondaryNumRef.current
          const cx = stageW * 0.5
          const cy = stageH * 0.56
          const minDim = Math.min(stageW, stageH)
          const activeBaseX = showWinPlane && easedWinAlpha > 0.5 ? winBasePlaneX : basePlaneX
          const activeBaseY = showWinPlane && easedWinAlpha > 0.5 ? winBasePlaneY : basePlaneY
          const activeDrawW = showWinPlane && easedWinAlpha > 0.5 ? winDrawW : drawW
          const activeDrawH = showWinPlane && easedWinAlpha > 0.5 ? winDrawH : drawH
          const headAnchorX = activeBaseX + activeDrawW * 0.5 + lungeOffsetPx + smoothLookX * activeDrawW * 0.052
          const headAnchorY = activeBaseY + activeDrawH * 0.195 - hopPx + smoothLookY * activeDrawH * 0.03

          backFx.clear()
          frontFx.clear()

          // Soft concentric WebGL aura backdrop behind character (evolves with streakLevel)
          const isOverdrive = streak >= 3 || curMood === 'overdrive'
          const isElectric = streak >= 2
          const auraColor =
            isWinMood || isOverdrive
              ? GOLD_NUM
              : curMood === 'near-miss'
                ? NEARMISS_NUM
                : isElectric
                  ? ELECTRIC_NUM
                  : accentNum
          const auraPulse =
            0.88 + 0.12 * Math.sin(t * (curMood === 'tease' ? 6.5 : 2.6 + streakIntensity * 1.15))
          const streakScaleBoost = 1 + streakIntensity * 0.095
          const streakAlphaBoost = streakIntensity * 0.055
          const auraBaseR =
            minDim *
            (curMood === 'attack' ? 0.44 : isWinMood ? 0.43 : 0.36) *
            auraPulse *
            streakScaleBoost

          backFx.circle(cx, cy, auraBaseR)
          backFx.fill({
            color: auraColor,
            alpha: Math.min(0.42, (curMood === 'idle' ? 0.11 : 0.21) + streakAlphaBoost),
          })
          backFx.circle(cx, cy, auraBaseR * 0.66)
          backFx.fill({
            color: isWinMood || isOverdrive ? CREAM_NUM : secondaryNum,
            alpha: Math.min(0.36, (curMood === 'idle' ? 0.09 : 0.17) + streakAlphaBoost * 0.8),
          })

          // Streak-Evolving Overdrive Rings & Corona (1 = heated, 2 = electric, 3+ = blazing golden overdrive)
          if (streak >= 1 || curMood === 'overdrive') {
            const heatedRingR = minDim * (0.31 + 0.03 * Math.sin(t * 4.2))
            backFx.circle(cx, cy, heatedRingR)
            backFx.stroke({
              color: isOverdrive ? GOLD_NUM : isElectric ? ELECTRIC_NUM : accentNum,
              width: isOverdrive ? 2.4 : 1.6,
              alpha: 0.34 + 0.14 * Math.sin(t * 5.0),
            })

            if (isElectric || curMood === 'overdrive') {
              const arcCount = isOverdrive ? 6 : 4
              for (let a = 0; a < arcCount; a += 1) {
                const baseAngle = t * (isOverdrive ? 2.4 : 1.75) + (a / arcCount) * Math.PI * 2
                const rOuter = minDim * (0.36 + 0.045 * Math.sin(t * 6.3 + a * 1.9))
                const span = 0.42
                strokeCleanArc(backFx, cx, cy, rOuter, baseAngle, baseAngle + span, {
                  color: a % 2 === 0 ? (isOverdrive ? GOLD_NUM : ELECTRIC_NUM) : CREAM_NUM,
                  width: isOverdrive ? 2.2 : 1.6,
                  alpha: 0.52 + 0.25 * Math.sin(t * 8.4 + a),
                })
              }
            }

            if (isOverdrive) {
              const rayCount = compactCameo ? 8 : 12
              for (let k = 0; k < rayCount; k += 1) {
                const angle = (k / rayCount) * Math.PI * 2 + t * 0.42
                const innerR = minDim * 0.18
                const outerR = minDim * (0.44 + 0.06 * Math.sin(t * 5.5 + k * 1.3))
                backFx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR)
                backFx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR)
                backFx.stroke({
                  color: k % 2 === 0 ? GOLD_NUM : CREAM_NUM,
                  width: 1.8,
                  alpha: 0.32 + 0.14 * Math.sin(t * 4.8 + k),
                })
              }
            }
          }

          // Golden Crown Arc Halo behind the head when streakLevel >= 2 or Win/Celebrate/Overdrive
          if (streak >= 2 || isWinMood) {
            const haloIntensity = isOverdrive || isWinMood ? 1.0 : 0.78
            const haloR = Math.max(16, activeDrawW * (compactCameo ? 0.34 : 0.36))
            const haloPulse = 0.94 + 0.06 * Math.sin(t * 4.4)
            const rMain = haloR * haloPulse

            backFx.circle(headAnchorX, headAnchorY, rMain * 0.95)
            backFx.fill({ color: GOLD_NUM, alpha: 0.16 * haloIntensity })

            strokeCleanArc(backFx, headAnchorX, headAnchorY, rMain, Math.PI * 1.08, Math.PI * 1.92, {
              color: GOLD_NUM,
              width: compactCameo ? 2.4 : 3.2,
              alpha: 0.85 * haloIntensity,
            })
            strokeCleanArc(backFx, headAnchorX, headAnchorY, rMain * 0.86, Math.PI * 1.14, Math.PI * 1.86, {
              color: CREAM_NUM,
              width: compactCameo ? 1.2 : 1.6,
              alpha: 0.72 * haloIntensity,
            })

            const spikeCount = compactCameo ? 5 : 7
            for (let s = 0; s < spikeCount; s += 1) {
              const frac = spikeCount > 1 ? s / (spikeCount - 1) : 0.5
              const ang = Math.PI * (1.16 + frac * 0.68)
              const centerBoost = 1 - Math.abs(frac - 0.5) * 1.25
              const spikeLen =
                (compactCameo ? 5 : 8) *
                (0.68 + centerBoost * 0.75 + 0.18 * Math.sin(t * 5.2 + s * 1.1))
              const sx0 = headAnchorX + Math.cos(ang) * (rMain * 0.96)
              const sy0 = headAnchorY + Math.sin(ang) * (rMain * 0.96)
              const sx1 = headAnchorX + Math.cos(ang) * (rMain + spikeLen)
              const sy1 = headAnchorY + Math.sin(ang) * (rMain + spikeLen)
              backFx.moveTo(sx0, sy0)
              backFx.lineTo(sx1, sy1)
              backFx.stroke({
                color: s % 2 === 0 ? CREAM_NUM : GOLD_NUM,
                width: centerBoost > 0.5 ? 2.1 : 1.4,
                alpha: 0.82 * haloIntensity,
              })
            }

            drawDiamond(
              backFx,
              headAnchorX,
              headAnchorY - rMain - (compactCameo ? 5 : 8),
              compactCameo ? 2.4 : 3.4,
              compactCameo ? 3.8 : 5.2,
              CREAM_NUM,
              (0.75 + 0.22 * Math.sin(t * 6.0)) * haloIntensity,
            )
          }

          // Win / Celebrate / Overdrive: Soft inset golden spotlight cone + glowing floor disc
          if (isWinMood) {
            const coneTopY = Math.max(4, stageH * 0.04)
            const coneBotY = stageH * 0.94
            const outerTopHalf = Math.min(stageW * 0.11, activeDrawW * 0.22)
            const outerBotHalf = Math.min(stageW * 0.38, activeDrawW * 0.48)
            const innerTopHalf = outerTopHalf * 0.56
            const innerBotHalf = outerBotHalf * 0.62

            backFx.beginPath()
            backFx.poly([
              cx - outerTopHalf,
              coneTopY,
              cx + outerTopHalf,
              coneTopY,
              cx + outerBotHalf,
              coneBotY,
              cx - outerBotHalf,
              coneBotY,
            ])
            backFx.fill({ color: GOLD_NUM, alpha: 0.075 + 0.025 * Math.sin(t * 4.2) })

            backFx.beginPath()
            backFx.poly([
              cx - innerTopHalf,
              coneTopY + stageH * 0.02,
              cx + innerTopHalf,
              coneTopY + stageH * 0.02,
              cx + innerBotHalf,
              coneBotY - stageH * 0.015,
              cx - innerBotHalf,
              coneBotY - stageH * 0.015,
            ])
            backFx.fill({ color: CREAM_NUM, alpha: 0.065 + 0.02 * Math.sin(t * 4.2) })

            backFx.beginPath()
            backFx.ellipse(
              cx,
              stageH * 0.95,
              Math.min(activeDrawW * 0.4, stageW * 0.4),
              Math.max(4, stageH * 0.024),
            )
            backFx.fill({ color: GOLD_NUM, alpha: 0.38 })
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

          // Deterministic rising theme embers / sparks behind character
          const activeEmberCount = baseEmberCount + streakWhole * (compactCameo ? 3 : 5)
          const emberColor =
            curMood === 'near-miss'
              ? NEARMISS_NUM
              : isWinMood || isOverdrive
                ? GOLD_NUM
                : isElectric
                  ? ELECTRIC_NUM
                  : accentNum
          const streakEmberSpeedMul = 1 + streakIntensity * 0.22
          for (let i = 0; i < activeEmberCount; i += 1) {
            const u1 = deterministicUnit(i * 11.9 + 1.7)
            const u2 = deterministicUnit(i * 23.3 + 5.1)
            const speed = ((curMood === 'idle' ? 0.24 : 0.44) + u1 * 0.24) * streakEmberSpeedMul
            const life = (t * speed + u2) % 1
            const px = stageW * (0.14 + u1 * 0.72) + Math.sin(t * 1.9 + i * 1.7) * (compactCameo ? 5 : 9)
            const py = stageH * (0.94 - life * 0.82)
            const alpha =
              Math.sin(life * Math.PI) * Math.min(0.96, (curMood === 'idle' ? 0.68 : 0.88) + streakIntensity * 0.05)
            const rad = (compactCameo ? 1.3 : 1.7) + (i % 3) * 0.8
            backFx.circle(px, py, rad * 2.1)
            backFx.fill({ color: emberColor, alpha: alpha * 0.24 })
            backFx.circle(px, py, rad)
            backFx.fill({ color: i % 4 === 0 ? CREAM_NUM : emberColor, alpha })
          }

          // Orbiting rune diamond glints over/around hero
          const activeRuneCount = baseRuneCount + Math.min(3, streakWhole) * (compactCameo ? 1 : 2)
          const runeSpeedBase = 0.78 + streakIntensity * 0.42
          const orbitRx = Math.min(stageW * 0.36, compactCameo ? 46 : 74)
          const orbitRy = Math.min(stageH * 0.14, compactCameo ? 16 : 32)
          for (let i = 0; i < activeRuneCount; i += 1) {
            const theta = t * (runeSpeedBase + (i % 2) * 0.28) + (i / activeRuneCount) * Math.PI * 2
            const ox = cx + Math.cos(theta) * orbitRx
            const oy = cy - stageH * 0.05 + Math.sin(theta) * orbitRy + Math.sin(i * 2.3) * (compactCameo ? 10 : 16)
            const pulse = Math.min(0.95, 0.38 + streakIntensity * 0.08 + 0.48 * Math.sin(t * 2.9 + i * 1.3))
            const sz = (compactCameo ? 2.1 : 2.8) + (i % 2) * 1.1 + streakIntensity * 0.18
            const targetGfx = Math.sin(theta) > 0 ? frontFx : backFx
            const runeCol = i % 2 === 0 ? emberColor : isOverdrive ? GOLD_NUM : CREAM_NUM
            drawDiamond(targetGfx, ox, oy, sz * 0.75, sz * 1.15, runeCol, pulse)
          }

          // Twin Eye / Visor Specular Glint Flash + Subtle Win Eye-Sparkle Gleam
          const highIntensityEye =
            curMood === 'tease' || curMood === 'attack' || isWinMood || streak >= 2
          const eyeSpread = Math.max(5, activeDrawW * 0.072)
          const leftEyeX = headAnchorX - eyeSpread
          const rightEyeX = headAnchorX + eyeSpread
          const eyeColor =
            isWinMood || isOverdrive
              ? GOLD_NUM
              : isElectric
                ? ELECTRIC_NUM
                : accentNum

          if (highIntensityEye) {
            const steadyGlow =
              (curMood === 'attack' || isWinMood || isOverdrive ? 0.42 : 0.28) +
              0.16 * Math.sin(t * 5.8)
            const eyeDotR = compactCameo ? 2.2 : 3.1
            frontFx.circle(leftEyeX, headAnchorY, eyeDotR * 2.2)
            frontFx.fill({ color: eyeColor, alpha: steadyGlow * 0.45 })
            frontFx.circle(rightEyeX, headAnchorY, eyeDotR * 2.2)
            frontFx.fill({ color: eyeColor, alpha: steadyGlow * 0.45 })
            frontFx.circle(leftEyeX, headAnchorY, eyeDotR * 0.85)
            frontFx.fill({ color: CREAM_NUM, alpha: steadyGlow })
            frontFx.circle(rightEyeX, headAnchorY, eyeDotR * 0.85)
            frontFx.fill({ color: CREAM_NUM, alpha: steadyGlow })

            // Subtle twinkling twin eye-sparkle star gleam during Win / Celebrate / Overdrive
            if (isWinMood) {
              const gleamPulse = 0.45 + 0.55 * Math.sin(t * 8.6)
              const starR = (compactCameo ? 3.2 : 5.2) * (0.65 + 0.35 * gleamPulse)
              drawFourPointStar(frontFx, leftEyeX, headAnchorY, starR, CREAM_NUM, 0.52 + 0.36 * gleamPulse)
              drawFourPointStar(frontFx, rightEyeX, headAnchorY, starR, CREAM_NUM, 0.52 + 0.36 * gleamPulse)
            }
          }

          if (blinkEnv > 0.02) {
            const flashBoost = highIntensityEye ? 1.4 : 0.95
            const glintR = (compactCameo ? 4.4 : 6.8) * blinkEnv * flashBoost
            const glintAlpha = Math.min(0.98, blinkEnv * (highIntensityEye ? 0.96 : 0.72))

            const streakHalf = eyeSpread * (1.55 + 0.35 * blinkEnv)
            frontFx.moveTo(headAnchorX - streakHalf, headAnchorY)
            frontFx.lineTo(headAnchorX + streakHalf, headAnchorY)
            frontFx.stroke({
              color: highIntensityEye ? eyeColor : CREAM_NUM,
              width: (compactCameo ? 1.4 : 2.1) * blinkEnv * flashBoost,
              alpha: glintAlpha * 0.65,
            })

            drawFourPointStar(frontFx, leftEyeX, headAnchorY, glintR, CREAM_NUM, glintAlpha)
            drawFourPointStar(frontFx, rightEyeX, headAnchorY, glintR, CREAM_NUM, glintAlpha)
            if (highIntensityEye) {
              drawFourPointStar(frontFx, leftEyeX, headAnchorY, glintR * 1.35, eyeColor, glintAlpha * 0.45)
              drawFourPointStar(frontFx, rightEyeX, headAnchorY, glintR * 1.35, eyeColor, glintAlpha * 0.45)
            }
          }

          // Pulsing rim specular glint sweep across upper character silhouette
          const glintCycle = (t * 0.55) % 1
          if (glintCycle < 0.32) {
            const gNorm = glintCycle / 0.32
            const gAlpha = Math.sin(gNorm * Math.PI) * (curMood === 'idle' ? 0.58 : 0.85)
            const headY = activeBaseY + activeDrawH * 0.23 - hopPx
            const glintX = activeBaseX + activeDrawW * (0.32 + gNorm * 0.36) + smoothLookX * activeDrawW * 0.04
            drawFourPointStar(
              frontFx,
              glintX,
              headY + smoothLookY * activeDrawH * 0.02,
              (compactCameo ? 4.5 : 7) * Math.sin(gNorm * Math.PI),
              CREAM_NUM,
              gAlpha,
            )
          }

          // Win / Celebrate / Overdrive: Swirling sakura-petal, star & sparkle halo particles + rising gold confetti
          if (isWinMood) {
            const swirlRx = Math.min(stageW * 0.42, activeDrawW * 0.54)
            const swirlRy = Math.min(stageH * 0.14, activeDrawH * 0.16)
            for (let s = 0; s < sakuraHaloCount; s += 1) {
              const phase = (s / sakuraHaloCount) * Math.PI * 2
              const life = (t * 0.46 + deterministicUnit(s * 14.3 + 2.7)) % 1
              const orbitAng = t * 2.25 + phase + life * 2.4
              const sx = cx + Math.cos(orbitAng) * swirlRx * (0.78 + 0.24 * Math.sin(life * Math.PI))
              const sy = stageH * (0.86 - life * 0.74) + Math.sin(orbitAng) * swirlRy
              const depthFront = Math.sin(orbitAng) >= 0
              const targetGfx = depthFront ? frontFx : backFx
              const sAlpha = Math.sin(life * Math.PI) * (depthFront ? 0.94 : 0.55)
              const pSize = (compactCameo ? 2.6 : 4.1) + (s % 3) * 0.95
              if (s % 3 === 0) {
                drawSakuraPetal(
                  targetGfx,
                  sx,
                  sy,
                  pSize,
                  t * 3.1 + s * 1.3,
                  s % 2 === 0 ? 0xffb3d1 : accentNum,
                  sAlpha,
                )
              } else if (s % 3 === 1) {
                drawFourPointStar(
                  targetGfx,
                  sx,
                  sy,
                  pSize * 1.25,
                  s % 2 === 0 ? CREAM_NUM : GOLD_NUM,
                  sAlpha,
                )
              } else {
                targetGfx.circle(sx, sy, pSize * 0.52)
                targetGfx.fill({ color: secondaryNum, alpha: sAlpha * 0.88 })
              }
            }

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
  const fallbackGlowOpacity = Math.min(0.82, (mood === 'idle' ? 0.34 : 0.56) + Math.min(3, safeStreak) * 0.1)
  const fallbackFilter =
    winMoodActive || safeStreak >= 3
      ? `drop-shadow(0 0 22px rgba(255, 212, 59, 0.88)) drop-shadow(0 0 12px ${accentHex})`
      : mood === 'attack'
        ? `drop-shadow(0 0 24px ${accentHex}) brightness(1.15)`
        : safeStreak >= 2
          ? `drop-shadow(0 0 18px rgba(56, 189, 248, 0.72)) drop-shadow(0 0 10px ${accentHex})`
          : safeStreak >= 1
            ? `drop-shadow(0 0 14px ${accentHex}aa) drop-shadow(0 10px 16px rgba(0, 0, 0, 0.72))`
            : `drop-shadow(0 12px 18px rgba(0, 0, 0, 0.72))`

  const renderFallbackStage = (overlay: boolean) => (
    <div
      className={
        overlay
          ? 'pointer-events-none absolute inset-0 flex items-end justify-center overflow-hidden'
          : `relative flex h-full w-full items-end justify-center overflow-hidden ${className}`
      }
    >
      {/* Layered GPU CSS Streak & Mood Aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-[8%] bottom-[4%] top-[10%] rounded-full blur-xl transition-opacity duration-300"
        style={{
          opacity: fallbackGlowOpacity,
          background: `radial-gradient(circle at 50% 56%, ${fallbackAuraHex}66 0%, ${secondaryHex || accentHex}26 48%, transparent 74%)`,
        }}
      />

      {/* Streak Overdrive Orbiting Halo Ring */}
      {safeStreak >= 1 && (
        <div
          aria-hidden="true"
          className={
            motionDisabled
              ? 'pointer-events-none absolute inset-x-[12%] top-[14%] aspect-square rounded-full border'
              : 'gampo-sunbeam-spin pointer-events-none absolute inset-x-[12%] top-[14%] aspect-square rounded-full border border-dashed'
          }
          style={{
            borderColor: `${fallbackAuraHex}99`,
            boxShadow: `0 0 20px ${fallbackAuraHex}55`,
          }}
        />
      )}

      {/* Golden Crown Arc Halo behind head for streak >= 2 or celebrate */}
      {showCrownHalo && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[11%] h-[30%] w-[52%] -translate-x-1/2 rounded-t-full border-t-2 border-x"
          style={{
            borderColor: 'rgba(255, 212, 59, 0.85)',
            boxShadow: '0 -4px 18px rgba(255, 212, 59, 0.55), inset 0 6px 14px rgba(255, 243, 191, 0.35)',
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
          transition: 'opacity 180ms ease-out',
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
            transition: 'opacity 180ms ease-out',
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
        className={`relative h-full w-full overflow-hidden ${className}`}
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
