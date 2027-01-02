import { Application, Graphics, MeshPlane, Texture } from 'pixi.js'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { sampleAudioSpectrum } from '../../core/audio'
import { resolvePerfProfile, usePerfTierStore } from '../../core/perfTierStore'

export interface PixiLive2DMascotProps {
  src: string
  /** Optional expressive Win / Celebrate reaction pose sprite preloaded alongside idle src. */
  winPoseAsset?: string
  alt: string
  mood: 'idle' | 'tease' | 'attack' | 'celebrate' | 'near-miss' | 'win' | 'overdrive'
  /** Awakened Hyper/Eclipse aura boost when the cabinet enters Bonus / Free Spins stage mode. */
  awakened?: boolean
  accentHex: string
  secondaryHex?: string
  lookTargetX?: number
  lookTargetY?: number
  hypePulseSeq?: number
  /** 0 = calm, 1 = heated, 2 = electric, 3+ = blazing golden overdrive */
  streakLevel?: number
  reducedMotion?: boolean
  compactCameo?: boolean
  /**
   * Enable smooth viewport pointer gaze tracking when lookTargetX/Y are neutral (0, 0).
   * Defaults to `!compactCameo` so full heroines naturally follow the cursor while yielding
   * immediately to explicit scatter/reel look targets.
   */
  enablePointerTracking?: boolean
  /** Optional standalone tap/click-to-hype convenience when not wrapped in a parent button. */
  interactiveHype?: boolean
  className?: string
  onError?: () => void
}

interface SpringScalar {
  pos: number
  vel: number
}

interface OpaqueBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

const FALLBACK_OPAQUE_BOUNDS: OpaqueBounds = {
  minX: 0.1,
  maxX: 0.9,
  minY: 0.04,
  maxY: 0.96,
}

const OPAQUE_BOUNDS_CACHE = new Map<string, OpaqueBounds>()

function measureOpaqueBounds(img: HTMLImageElement, url: string): OpaqueBounds {
  const cached = OPAQUE_BOUNDS_CACHE.get(url)
  if (cached) return cached

  if (typeof document === 'undefined') {
    OPAQUE_BOUNDS_CACHE.set(url, FALLBACK_OPAQUE_BOUNDS)
    return FALLBACK_OPAQUE_BOUNDS
  }

  try {
    const sampleSize = 128
    const canvas = document.createElement('canvas')
    canvas.width = sampleSize
    canvas.height = sampleSize
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) || canvas.getContext('2d')
    if (!ctx) {
      OPAQUE_BOUNDS_CACHE.set(url, FALLBACK_OPAQUE_BOUNDS)
      return FALLBACK_OPAQUE_BOUNDS
    }
    ctx.clearRect(0, 0, sampleSize, sampleSize)
    ctx.drawImage(img, 0, 0, sampleSize, sampleSize)
    const imageData = ctx.getImageData(0, 0, sampleSize, sampleSize)
    const { data } = imageData

    let minPxX = sampleSize
    let maxPxX = -1
    let minPxY = sampleSize
    let maxPxY = -1

    for (let y = 0; y < sampleSize; y += 1) {
      const rowOffset = y * sampleSize * 4
      for (let x = 0; x < sampleSize; x += 1) {
        const alpha = data[rowOffset + x * 4 + 3]
        if (alpha > 18) {
          if (x < minPxX) minPxX = x
          if (x > maxPxX) maxPxX = x
          if (y < minPxY) minPxY = y
          if (y > maxPxY) maxPxY = y
        }
      }
    }

    if (maxPxX < minPxX || maxPxY < minPxY) {
      OPAQUE_BOUNDS_CACHE.set(url, FALLBACK_OPAQUE_BOUNDS)
      return FALLBACK_OPAQUE_BOUNDS
    }

    let minX = minPxX / sampleSize
    let maxX = (maxPxX + 1) / sampleSize
    let minY = minPxY / sampleSize
    let maxY = (maxPxY + 1) / sampleSize

    if (maxX - minX < 0.28) {
      const cx = (minX + maxX) * 0.5
      minX = clamp(cx - 0.14, 0, 1 - 0.28)
      maxX = minX + 0.28
    }
    if (maxY - minY < 0.35) {
      const cy = (minY + maxY) * 0.5
      minY = clamp(cy - 0.175, 0, 1 - 0.35)
      maxY = minY + 0.35
    }

    const bounds: OpaqueBounds = {
      minX: clamp(minX, 0, 1),
      maxX: clamp(maxX, 0, 1),
      minY: clamp(minY, 0, 1),
      maxY: clamp(maxY, 0, 1),
    }
    OPAQUE_BOUNDS_CACHE.set(url, bounds)
    return bounds
  } catch {
    OPAQUE_BOUNDS_CACHE.set(url, FALLBACK_OPAQUE_BOUNDS)
    return FALLBACK_OPAQUE_BOUNDS
  }
}

// Live2D Rig 3.0: High-resolution anatomical mesh density for distortion-free 2.5D head turns,
// silk inertia physics, 2.5D elemental depth particles, hover/touch micro-reactions & beat-synced rim sheen
const VERTS_X = 16
const VERTS_Y = 22
const GOLD_NUM = 0xffd43b
const CREAM_NUM = 0xfff3bf
const NEARMISS_NUM = 0xf87171
const ELECTRIC_NUM = 0x38bdf8
const FLAME_NUM = 0xff7a2f
const DEG_TO_RAD = Math.PI / 180
const MAX_HEAD_SWAY_RAD = 2.6 * DEG_TO_RAD
const IDLE_GLINT_INTERVAL_SEC = 7.5
const WIN_GLINT_INTERVAL_SEC = 3.4
const GLINT_SWEEP_DURATION_SEC = 0.88
const BLINK_SHIMMER_CYCLE_SEC = 3.8
const WAND_CHARGE_MOTE_COUNT = 12
const MAX_ACTIVE_EMOTES = 16

type EmoteKind = 'sparkle-burst' | 'lightning-chevron' | 'crown-crest' | 'flame-wisp'

interface FloatingEmote {
  kind: EmoteKind
  bornAt: number
  lifetime: number
  uAnchor: number
  vAnchor: number
  driftX: number
  driftY: number
  swayFreq: number
  swayPhase: number
  scale: number
  color: number
  secondaryColor: number
  side: -1 | 1
}

// Perimeter catchlight anchors strictly around crown, wand & aura edges (face core stays 100% unobstructed)
const CATCHLIGHT_ANCHORS: ReadonlyArray<{
  ux: number
  uy: number
  speed: number
  phase: number
  scale: number
}> = [
  { ux: 0.27, uy: 0.05, speed: 2.35, phase: 0.4, scale: 1.08 },
  { ux: 0.74, uy: 0.06, speed: 2.65, phase: 2.1, scale: 0.96 },
  { ux: 0.08, uy: 0.29, speed: 3.05, phase: 1.25, scale: 1.12 },
  { ux: 0.92, uy: 0.33, speed: 2.5, phase: 3.7, scale: 1.0 },
  { ux: 0.13, uy: 0.59, speed: 2.2, phase: 4.85, scale: 0.88 },
  { ux: 0.88, uy: 0.63, speed: 2.85, phase: 0.95, scale: 0.92 },
]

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

/** Smooth organic 3-harmonic breathing wave normalized cleanly to [-1, 1] for velvety chest rise. */
function sampleOrganicBreath(phaseTime: number): number {
  return (
    Math.sin(phaseTime * 1.48) +
    0.26 * Math.sin(phaseTime * 0.72 + 0.35) +
    0.09 * Math.cos(phaseTime * 2.18)
  ) / 1.35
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

function normalizeMascotMood(
  mood: PixiLive2DMascotProps['mood'],
  awakened?: boolean,
): 'idle' | 'tease' | 'attack' | 'celebrate' | 'near-miss' | 'win' | 'overdrive' {
  if (awakened && mood === 'idle') return 'overdrive'
  return mood
}

function isWinCelebrateMood(mood: PixiLive2DMascotProps['mood']): boolean {
  return mood === 'win' || mood === 'celebrate' || mood === 'overdrive'
}

function isGodRayMood(mood: PixiLive2DMascotProps['mood']): boolean {
  return mood === 'tease' || mood === 'attack' || isWinCelebrateMood(mood)
}

function isGlintSurgeMood(mood: PixiLive2DMascotProps['mood']): boolean {
  return mood === 'attack' || isWinCelebrateMood(mood)
}

function isChargeEmitterMood(mood: PixiLive2DMascotProps['mood']): boolean {
  return mood === 'tease' || mood === 'attack' || mood === 'overdrive'
}

function isEmoteBurstMood(mood: PixiLive2DMascotProps['mood']): boolean {
  return mood === 'tease' || mood === 'attack' || mood === 'celebrate' || mood === 'overdrive'
}

/** Rig 2.5 Layer 1: Delicate vector anime emote burst shapes near crown/shoulder perimeter */
function drawEmoteSparkleBurst(
  g: Graphics,
  cx: number,
  cy: number,
  r: number,
  color: number,
  coreColor: number,
  alpha: number,
  rot: number,
) {
  if (alpha <= 0.01 || r <= 0.5) return
  drawFeatheredHalo(g, cx, cy, r * 1.45, r * 1.45, color, alpha * 0.34, 3)

  // 8-point crisp anime star-burst (cardinal + diagonal rays rotated gently)
  const pts: number[] = []
  const rays = 8
  for (let i = 0; i < rays * 2; i += 1) {
    const ang = rot + (i / (rays * 2)) * Math.PI * 2
    const rad = i % 2 === 0 ? (i % 4 === 0 ? r * 1.15 : r * 0.72) : r * 0.24
    pts.push(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad)
  }
  g.poly(pts)
  g.fill({ color, alpha: alpha * 0.92 })

  // White-cream inner diamond core
  drawFourPointStar(g, cx, cy, r * 0.58, coreColor, alpha)

  // Twin flanking tiny accent pips
  const pipDist = r * 1.12
  g.circle(cx + Math.cos(rot + 0.7) * pipDist, cy + Math.sin(rot + 0.7) * pipDist, Math.max(1, r * 0.16))
  g.fill({ color: coreColor, alpha: alpha * 0.85 })
  g.circle(cx - Math.cos(rot + 0.7) * pipDist, cy - Math.sin(rot + 0.7) * pipDist, Math.max(0.9, r * 0.13))
  g.fill({ color, alpha: alpha * 0.78 })
}

function drawEmoteLightningChevron(
  g: Graphics,
  cx: number,
  cy: number,
  r: number,
  color: number,
  coreColor: number,
  alpha: number,
  side: -1 | 1,
) {
  if (alpha <= 0.01 || r <= 0.5) return
  drawFeatheredHalo(g, cx, cy, r * 1.3, r * 1.3, color, alpha * 0.3, 3)

  // Sharp jagged anime electric lightning bolt
  const s = side
  g.poly([
    cx + s * r * 0.26,
    cy - r * 1.05,
    cx - s * r * 0.52,
    cy + r * 0.06,
    cx + s * r * 0.04,
    cy + r * 0.06,
    cx - s * r * 0.24,
    cy + r * 1.05,
    cx + s * r * 0.54,
    cy - r * 0.08,
    cx - s * r * 0.04,
    cy - r * 0.08,
  ])
  g.fill({ color, alpha: alpha * 0.94 })
  g.stroke({ color: coreColor, width: Math.max(0.9, r * 0.13), alpha: alpha * 0.92 })

  // Crisp flanking electric chevron arc
  const chevX = cx + s * r * 0.76
  g.beginPath()
  g.moveTo(chevX - s * r * 0.24, cy - r * 0.44)
  g.lineTo(chevX + s * r * 0.16, cy)
  g.lineTo(chevX - s * r * 0.24, cy + r * 0.44)
  g.stroke({ color: coreColor, width: Math.max(1.1, r * 0.16), alpha: alpha * 0.85 })
}

function drawEmoteCrownCrest(
  g: Graphics,
  cx: number,
  cy: number,
  r: number,
  color: number,
  coreColor: number,
  alpha: number,
) {
  if (alpha <= 0.01 || r <= 0.5) return
  drawFeatheredHalo(g, cx, cy, r * 1.4, r * 1.2, GOLD_NUM, alpha * 0.34, 3)

  // Radiant 3-peak anime crown silhouette
  g.poly([
    cx - r * 0.82,
    cy + r * 0.56,
    cx - r * 0.94,
    cy - r * 0.32,
    cx - r * 0.38,
    cy + r * 0.08,
    cx,
    cy - r * 0.78,
    cx + r * 0.38,
    cy + r * 0.08,
    cx + r * 0.94,
    cy - r * 0.32,
    cx + r * 0.82,
    cy + r * 0.56,
  ])
  g.fill({ color: GOLD_NUM, alpha: alpha * 0.95 })
  g.stroke({ color: coreColor, width: Math.max(0.9, r * 0.12), alpha: alpha * 0.92 })

  // Crown base band + jewel pips at each peak
  g.roundRect(cx - r * 0.78, cy + r * 0.46, r * 1.56, r * 0.24, r * 0.1)
  g.fill({ color, alpha: alpha * 0.9 })
  g.circle(cx, cy - r * 0.88, Math.max(1.1, r * 0.17))
  g.fill({ color: coreColor, alpha })
  g.circle(cx - r * 0.96, cy - r * 0.4, Math.max(0.9, r * 0.13))
  g.fill({ color: coreColor, alpha: alpha * 0.9 })
  g.circle(cx + r * 0.96, cy - r * 0.4, Math.max(0.9, r * 0.13))
  g.fill({ color: coreColor, alpha: alpha * 0.9 })
}

function drawEmoteFlameWisp(
  g: Graphics,
  cx: number,
  cy: number,
  r: number,
  color: number,
  coreColor: number,
  alpha: number,
  phase: number,
) {
  if (alpha <= 0.01 || r <= 0.5) return
  drawFeatheredHalo(g, cx, cy, r * 1.35, r * 1.5, color, alpha * 0.32, 3)

  const sway = Math.sin(phase) * r * 0.24
  // Outer stylized curved flame tongue
  g.poly([
    cx + sway,
    cy - r * 1.12,
    cx + r * 0.58 + sway * 0.3,
    cy - r * 0.12,
    cx + r * 0.66,
    cy + r * 0.54,
    cx,
    cy + r * 0.92,
    cx - r * 0.66,
    cy + r * 0.54,
    cx - r * 0.52 + sway * 0.2,
    cy - r * 0.2,
  ])
  g.fill({ color, alpha: alpha * 0.92 })

  // Bright inner core flame
  g.poly([
    cx + sway * 0.55,
    cy - r * 0.56,
    cx + r * 0.32,
    cy + r * 0.22,
    cx,
    cy + r * 0.66,
    cx - r * 0.32,
    cy + r * 0.22,
  ])
  g.fill({ color: coreColor, alpha: alpha * 0.95 })

  // Detached rising ember pip
  g.circle(cx + sway * 1.15, cy - r * 1.34, Math.max(0.9, r * 0.15))
  g.fill({ color: GOLD_NUM, alpha: alpha * 0.85 })
}

/**
 * Rig 2.5 Layer 2: Concentrated Wand / Weapon Charge Emitter at upper weapon/hand zone (u ~ 0.78, v ~ 0.28).
 * Renders a swirling orbital energy vortex of 12 luminous motes + pulsing core aura with 3D depth split.
 */
function drawWandChargeEmitter(
  backGfx: Graphics,
  frontGfx: Graphics,
  wx: number,
  wy: number,
  baseRadius: number,
  t: number,
  chargeIntensity: number,
  primaryColor: number,
  secondaryColor: number,
  isAttack: boolean,
  isOverdrive: boolean,
  compactCameo: boolean,
) {
  if (chargeIntensity <= 0.015 || baseRadius <= 4) return

  const pulseRate = isAttack ? 9.2 : isOverdrive ? 7.4 : 5.4
  const corePulse = 0.84 + 0.16 * Math.sin(t * pulseRate)
  const coreR = baseRadius * (isAttack ? 0.56 : 0.46) * corePulse

  // Pulsing multi-stop feathered core aura (back + front glow)
  drawFeatheredHalo(
    backGfx,
    wx,
    wy,
    baseRadius * 1.35 * corePulse,
    baseRadius * 1.35 * corePulse,
    isOverdrive ? GOLD_NUM : primaryColor,
    0.32 * chargeIntensity,
    5,
  )
  drawFeatheredHalo(
    frontGfx,
    wx,
    wy,
    coreR * 1.25,
    coreR * 1.25,
    CREAM_NUM,
    0.38 * chargeIntensity,
    4,
  )

  // Counter-rotating arcane charge ring segments around weapon tip
  const ringR1 = baseRadius * (0.72 + 0.08 * Math.sin(t * 4.8))
  const ringR2 = baseRadius * (0.98 + 0.06 * Math.cos(t * 3.9))
  for (let seg = 0; seg < 3; seg += 1) {
    const a1 = t * (isAttack ? 3.8 : 2.5) + (seg / 3) * Math.PI * 2
    strokeCleanArc(frontGfx, wx, wy, ringR1, a1, a1 + 0.72, {
      color: seg % 2 === 0 ? CREAM_NUM : primaryColor,
      width: compactCameo ? 1.15 : 1.55,
      alpha: 0.62 * chargeIntensity,
    })
    const a2 = -t * (isAttack ? 2.9 : 1.95) + (seg / 3) * Math.PI * 2
    strokeCleanArc(backGfx, wx, wy, ringR2, a2, a2 + 0.55, {
      color: isOverdrive ? GOLD_NUM : secondaryColor,
      width: compactCameo ? 0.95 : 1.25,
      alpha: 0.46 * chargeIntensity,
    })
  }

  // Radiant spinning core star + white-hot focal orb
  drawFourPointStar(
    frontGfx,
    wx,
    wy,
    coreR * (isAttack ? 0.96 : 0.78),
    isOverdrive ? GOLD_NUM : primaryColor,
    0.72 * chargeIntensity,
  )
  drawFourPointStar(frontGfx, wx, wy, coreR * 0.54, 0xffffff, 0.92 * chargeIntensity)
  frontGfx.circle(wx, wy, Math.max(1.8, coreR * 0.24))
  frontGfx.fill({ color: 0xffffff, alpha: 0.94 * chargeIntensity })

  // 12 swirling orbital luminous energy motes spiraling inward & orbiting the weapon core
  const tilt = -0.44
  const cosTilt = Math.cos(tilt)
  const sinTilt = Math.sin(tilt)
  const spinSpeed = isAttack ? 5.1 : isOverdrive ? 4.3 : 3.25

  for (let m = 0; m < WAND_CHARGE_MOTE_COUNT; m += 1) {
    const uSeed = deterministicUnit(m * 17.3 + 4.1)
    const phase = (m / WAND_CHARGE_MOTE_COUNT) * Math.PI * 2
    const spiralLife = (t * (0.78 + uSeed * 0.42) + uSeed) % 1
    // Spirals smoothly inward toward the core then refreshes at outer rim
    const orbitScale = (1.16 - spiralLife * 0.78) * (isAttack ? 0.92 : 1.04)
    const angle = t * spinSpeed * (m % 2 === 0 ? 1 : -0.84) + phase + spiralLife * 3.4
    const rx = baseRadius * (0.72 + (m % 3) * 0.22) * orbitScale
    const ry = rx * (0.48 + (m % 2) * 0.18)

    const lx = Math.cos(angle) * rx
    const ly = Math.sin(angle) * ry
    const mx = wx + lx * cosTilt - ly * sinTilt
    const my = wy + lx * sinTilt + ly * cosTilt

    // Short curved comet tail trailing slightly behind orbital angle
    const tailAng = angle - (m % 2 === 0 ? 0.36 : -0.32)
    const tlx = Math.cos(tailAng) * rx * 1.03
    const tly = Math.sin(tailAng) * ry * 1.03
    const tx = wx + tlx * cosTilt - tly * sinTilt
    const ty = wy + tlx * sinTilt + tly * cosTilt

    const depthFront = Math.sin(angle) >= -0.1
    const targetGfx = depthFront ? frontGfx : backGfx
    const env = Math.sin(spiralLife * Math.PI)
    const moteAlpha = clamp(env * (depthFront ? 0.94 : 0.56) * chargeIntensity, 0, 0.96)
    if (moteAlpha <= 0.02) continue

    const moteColor =
      m % 4 === 0
        ? CREAM_NUM
        : m % 3 === 0
          ? isOverdrive
            ? GOLD_NUM
            : ELECTRIC_NUM
          : m % 2 === 0
            ? primaryColor
            : secondaryColor
    const moteR = (compactCameo ? 1.5 : 2.25) + (m % 3) * 0.55

    // Luminous comet streak
    targetGfx.beginPath()
    targetGfx.moveTo(tx, ty)
    targetGfx.lineTo(mx, my)
    targetGfx.stroke({ color: moteColor, width: moteR * 0.95, alpha: moteAlpha * 0.55 })

    // Soft halo + crisp star/orb tip
    targetGfx.circle(mx, my, moteR * 2.1)
    targetGfx.fill({ color: moteColor, alpha: moteAlpha * 0.22 })
    if (m % 3 === 0) {
      drawFourPointStar(targetGfx, mx, my, moteR * 1.65, 0xffffff, moteAlpha)
    } else {
      targetGfx.circle(mx, my, moteR * 0.78)
      targetGfx.fill({ color: 0xffffff, alpha: moteAlpha * 0.95 })
    }
  }
}

/**
 * Rig 2.5 Layer 3a: Subtle ~3.8s periodic natural organic eye-area catchlight gleam pulse +
 * crisp twin specular catchlight glints along the upper eye/crown zone on blink-open & excitement spikes.
 * Uses razor-tiny translucent hairline pin-glints so the heroine's face stays 100% crisp & unobstructed.
 */
function drawEyeCatchlightBlinkShimmer(
  frontGfx: Graphics,
  liveX: number,
  liveY: number,
  liveW: number,
  liveH: number,
  headTurnX: number,
  turnY: number,
  smoothHeadAngle: number,
  shimmerEnv: number,
  blinkOpenSparkle: number,
  excitementGlow: number,
  accentColor: number,
  compactCameo: boolean,
) {
  const crownSpikes = clamp(Math.max(blinkOpenSparkle, excitementGlow * 0.85), 0, 1)
  if (shimmerEnv <= 0.02 && crownSpikes <= 0.02) return

  const pivotX = liveX + liveW * 0.5
  const pivotY = liveY + liveH * 0.35
  const cosH = Math.cos(smoothHeadAngle)
  const sinH = Math.sin(smoothHeadAngle)
  const baseEyeSpan = liveW * 0.072
  const eyeCenterY = liveY + liveH * 0.195 + turnY * liveH * 0.008

  // Twin ultra-delicate pure-white eye catchlight pin-glints (micro scale, soft translucent gleam)
  if (shimmerEnv > 0.02) {
    for (let side = -1; side <= 1; side += 2) {
      const rawX = liveX + liveW * 0.5 + side * baseEyeSpan + headTurnX * liveW * 0.016
      const rawY = eyeCenterY
      const rx = rawX - pivotX
      const ry = rawY - pivotY
      const gx = pivotX + rx * cosH - ry * sinH
      const gy = pivotY + rx * sinH + ry * cosH

      const pinR = (compactCameo ? 1.3 : 2.15) * (0.72 + 0.35 * shimmerEnv)
      frontGfx.circle(gx, gy, pinR * 1.65)
      frontGfx.fill({ color: CREAM_NUM, alpha: shimmerEnv * 0.13 })
      drawFourPointStar(frontGfx, gx, gy, pinR, 0xffffff, shimmerEnv * 0.42)
    }

    // Subtle lateral temple/cheek rim catchlight accents outside face core (u = 0.24 / 0.76)
    for (let side = -1; side <= 1; side += 2) {
      const rimX = liveX + liveW * (side < 0 ? 0.23 : 0.77) + headTurnX * liveW * 0.01
      const rimY = liveY + liveH * 0.185
      const rimR = (compactCameo ? 1.5 : 2.3) * (0.7 + 0.3 * shimmerEnv)
      drawFourPointStar(frontGfx, rimX, rimY, rimR * 1.25, accentColor, shimmerEnv * 0.22)
      drawFourPointStar(frontGfx, rimX, rimY, rimR * 0.78, 0xffffff, shimmerEnv * 0.38)
    }
  }

  // Crisp twin subtle specular catchlight glints along the upper eye/crown zone on blink-open & excitement spikes
  if (crownSpikes > 0.02) {
    for (let side = -1; side <= 1; side += 2) {
      const rawCrownX =
        liveX + liveW * (side < 0 ? 0.34 : 0.66) + headTurnX * liveW * 0.018
      const rawCrownY = liveY + liveH * 0.108 + turnY * liveH * 0.006
      const rx = rawCrownX - pivotX
      const ry = rawCrownY - pivotY
      const gx = pivotX + rx * cosH - ry * sinH
      const gy = pivotY + rx * sinH + ry * cosH

      const glintR = (compactCameo ? 2.1 : 3.4) * (0.68 + 0.42 * crownSpikes)
      drawFeatheredHalo(
        frontGfx,
        gx,
        gy,
        glintR * 1.45,
        glintR * 1.45,
        accentColor,
        crownSpikes * 0.22,
        3,
      )
      drawFourPointStar(frontGfx, gx, gy, glintR * 1.12, CREAM_NUM, crownSpikes * 0.52)
      drawFourPointStar(frontGfx, gx, gy, glintR * 0.68, 0xffffff, crownSpikes * 0.88)
    }
  }
}

/**
 * Rig 2.5 Layer 3b: Foreground / Background depth-layered floating magic dust responding to `smoothLookX` parallax.
 * Background dust shifts OPPOSITE to foreground dust for genuine 2.5D camera parallax depth,
 * while foreground dust strictly frames the outer perimeter & lower hem so the face stays 100% unobstructed.
 */
function drawParallaxDepthMotes(
  backGfx: Graphics,
  frontGfx: Graphics,
  stageW: number,
  stageH: number,
  t: number,
  smoothLookX: number,
  smoothLookY: number,
  smoothAura: number,
  primaryColor: number,
  secondaryColor: number,
  isWinMood: boolean,
  isOverdrive: boolean,
  compactCameo: boolean,
  particleScale: number,
) {
  if (particleScale <= 0) return
  const bgCount = Math.max(2, Math.round((compactCameo ? 5 : 9) * particleScale))
  const fgCount = Math.max(2, Math.round((compactCameo ? 4 : 8) * particleScale))
  const tintColor = isWinMood || isOverdrive ? GOLD_NUM : primaryColor

  // Far Background Depth Dust (shifts OPPOSITE to smoothLookX/Y)
  for (let i = 0; i < bgCount; i += 1) {
    const u1 = deterministicUnit(i * 19.7 + 31.3)
    const u2 = deterministicUnit(i * 37.1 + 11.9)
    const u3 = deterministicUnit(i * 53.3 + 5.7)
    const depth = 0.55 + u3 * 0.75
    const life = (t * (0.09 + u3 * 0.08) + u2) % 1
    const baseX = stageW * (0.08 + u1 * 0.84) + Math.sin(t * 0.75 + i * 2.3) * (compactCameo ? 5 : 10)
    const baseY = stageH * (0.94 - life * 0.86)
    // Opposite-phase parallax shift for far background camera depth
    const px = baseX - smoothLookX * stageW * 0.056 * depth
    const py = baseY - smoothLookY * stageH * 0.03 * depth
    const env = Math.sin(life * Math.PI)
    const twinkle = 0.62 + 0.38 * Math.sin(t * (1.5 + u1 * 1.4) + i * 1.7)
    const alpha = env * twinkle * clamp(0.18 + smoothAura * 0.14, 0.14, 0.38)
    if (alpha <= 0.01) continue

    const rad = (compactCameo ? 2.4 : 3.6) * (0.75 + u3 * 0.6)
    backGfx.circle(px, py, rad * 2.1)
    backGfx.fill({ color: i % 2 === 0 ? tintColor : secondaryColor, alpha: alpha * 0.24 })
    backGfx.circle(px, py, rad)
    backGfx.fill({ color: i % 3 === 0 ? CREAM_NUM : tintColor, alpha: alpha * 0.55 })
  }

  // Near Foreground Depth Dust (shifts WITH smoothLookX/Y — opposite to background dust!)
  // Constrained cleanly to left/right framing edges & lower foreground so face core stays 100% clear.
  for (let i = 0; i < fgCount; i += 1) {
    const u1 = deterministicUnit(i * 23.9 + 67.1)
    const u2 = deterministicUnit(i * 43.7 + 19.3)
    const u3 = deterministicUnit(i * 61.1 + 8.3)
    const depth = 0.7 + u3 * 0.65
    const life = (t * (0.16 + u3 * 0.11) + u2) % 1
    const isLowerCorridor = i % 3 === 2
    const baseU = isLowerCorridor
      ? 0.14 + u1 * 0.72
      : i % 2 === 0
        ? 0.05 + u1 * 0.17
        : 0.78 + u1 * 0.17
    const baseV = isLowerCorridor ? 0.96 - life * 0.28 : 0.92 - life * 0.78
    const baseX = stageW * baseU + Math.cos(t * 1.1 + i * 2.1) * (compactCameo ? 4 : 8)
    const baseY = stageH * baseV
    // Same-sign foreground parallax shift (opposite to background dust!)
    const px = baseX + smoothLookX * stageW * 0.072 * depth
    const py = baseY + smoothLookY * stageH * 0.038 * depth
    const env = Math.sin(life * Math.PI)
    const twinkle = 0.58 + 0.42 * Math.sin(t * (2.6 + u1 * 1.8) + i * 2.9)
    const alpha = env * twinkle * clamp(0.32 + smoothAura * 0.24, 0.26, 0.68)
    if (alpha <= 0.01) continue

    const rad = (compactCameo ? 1.55 : 2.3) + (i % 3) * 0.65
    const moteColor = i % 3 === 0 ? CREAM_NUM : i % 2 === 0 ? tintColor : secondaryColor
    frontGfx.circle(px, py, rad * 2.2)
    frontGfx.fill({ color: moteColor, alpha: alpha * 0.18 })
    if (i % 2 === 0) {
      drawFourPointStar(frontGfx, px, py, rad * 1.55, 0xffffff, alpha * 0.92)
    } else {
      // Tiny diamond dust glint
      frontGfx.poly([
        px,
        py - rad * 1.25,
        px + rad * 0.82,
        py,
        px,
        py + rad * 1.25,
        px - rad * 0.82,
        py,
      ])
      frontGfx.fill({ color: moteColor, alpha: alpha * 0.86 })
    }
  }
}

/** Rig 3.0: Shimmering tumbling diamond / prism shard with faceted specular highlight */
function drawPrismShard(
  g: Graphics,
  cx: number,
  cy: number,
  size: number,
  angle: number,
  spinPhase: number,
  color: number,
  alpha: number,
) {
  if (alpha <= 0.01 || size <= 0.4) return
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const widthScale = 0.32 + 0.68 * Math.abs(Math.cos(spinPhase))
  const rx = size * 0.68 * widthScale
  const ry = size * 1.18
  const pts: Array<[number, number]> = [
    [0, -ry],
    [rx, 0],
    [0, ry],
    [-rx, 0],
  ]
  const poly: number[] = []
  for (let i = 0; i < pts.length; i += 1) {
    const [px, py] = pts[i]
    poly.push(cx + px * cos - py * sin, cy + px * sin + py * cos)
  }
  g.poly(poly)
  g.fill({ color, alpha: alpha * 0.82 })

  // Bright upper-left specular prism facet
  const topX = cx + -ry * -sin
  const topY = cy + -ry * cos
  const leftX = cx + -rx * cos
  const leftY = cy + -rx * sin
  g.poly([cx, cy, topX, topY, leftX, leftY])
  g.fill({ color: 0xffffff, alpha: alpha * 0.56 })
}

/**
 * Rig 3.0: 2.5D Depth-Layered Floating Elemental Particles (`backFx` + `frontFx`).
 * Deterministic cherry/jade petals, glowing golden embers & shimmering diamond/prism shards
 * tinted to `accentNum` & `secondaryNum` with opposite-sign 2.5D spatial parallax from `smoothLookX`/`smoothLookY`.
 * Strictly shields the Rigid Head & Face Core (v < 0.36, 0.24 < u < 0.76) from any foreground occlusion.
 */
function drawElementalDepthParticles(
  backGfx: Graphics,
  frontGfx: Graphics,
  stageW: number,
  stageH: number,
  liveX: number,
  liveY: number,
  liveW: number,
  liveH: number,
  t: number,
  smoothLookX: number,
  smoothLookY: number,
  smoothAura: number,
  beatEnv: number,
  primaryColor: number,
  secondaryColor: number,
  isWinMood: boolean,
  isOverdrive: boolean,
  compactCameo: boolean,
  particleScale: number,
) {
  if (particleScale <= 0) return

  const bgCount = Math.max(2, Math.round((compactCameo ? 6 : 11) * particleScale))
  const fgCount = Math.max(2, Math.round((compactCameo ? 5 : 9) * particleScale))
  const energyGain = 1 + clamp(beatEnv * 0.45 + (isWinMood || isOverdrive ? 0.28 : 0), 0, 0.85)
  const safeLiveW = Math.max(1, liveW)
  const safeLiveH = Math.max(1, liveH)

  // 1. Far Background Elemental Depth Layer (`backFx`) — slower, softer, INVERSE 2.5D parallax
  for (let i = 0; i < bgCount; i += 1) {
    const u1 = deterministicUnit(i * 31.7 + 109.3)
    const u2 = deterministicUnit(i * 47.3 + 211.7)
    const u3 = deterministicUnit(i * 71.9 + 53.1)
    const kind = i % 3 // 0 = cherry/jade petal, 1 = glowing golden ember, 2 = diamond/prism shard
    const depth = 0.52 + u3 * 0.72
    const speed = (kind === 1 ? 0.115 : 0.078) + u3 * 0.062
    const life = (t * speed + u2) % 1
    const driftAmp = (compactCameo ? 7 : 15) * (kind === 0 ? 1.25 : 0.8)
    const baseX = stageW * (0.06 + u1 * 0.88) + Math.sin(t * (0.68 + u1 * 0.45) + i * 2.17) * driftAmp
    const baseY = kind === 0 ? stageH * (0.08 + life * 0.86) : stageH * (0.94 - life * 0.86)
    const px = baseX - smoothLookX * stageW * 0.068 * depth
    const py = baseY - smoothLookY * stageH * 0.036 * depth

    const env = Math.sin(life * Math.PI)
    const shimmer = 0.68 + 0.32 * Math.sin(t * (1.8 + u1 * 1.6) + i * 2.4)
    const alpha = clamp(env * shimmer * (0.24 + smoothAura * 0.15) * energyGain, 0, 0.56)
    if (alpha <= 0.015) continue

    const size = (compactCameo ? 2.6 : 4.1) * (0.76 + u3 * 0.52)
    if (kind === 0) {
      const petalColor = i % 2 === 0 ? primaryColor : secondaryColor
      backGfx.circle(px, py, size * 1.65)
      backGfx.fill({ color: petalColor, alpha: alpha * 0.16 })
      drawSakuraPetal(backGfx, px, py, size, t * (0.9 + u3 * 0.7) + i * 1.7, petalColor, alpha * 0.82)
    } else if (kind === 1) {
      const emberColor = isOverdrive || i % 2 === 0 ? GOLD_NUM : primaryColor
      backGfx.circle(px, py, size * 2.05)
      backGfx.fill({ color: emberColor, alpha: alpha * 0.2 })
      backGfx.circle(px, py, size * 0.95)
      backGfx.fill({ color: emberColor, alpha: alpha * 0.62 })
      backGfx.circle(px, py, size * 0.44)
      backGfx.fill({ color: CREAM_NUM, alpha: alpha * 0.9 })
    } else {
      const prismColor = isWinMood || isOverdrive ? GOLD_NUM : i % 2 === 0 ? secondaryColor : primaryColor
      backGfx.circle(px, py, size * 1.75)
      backGfx.fill({ color: prismColor, alpha: alpha * 0.15 })
      drawPrismShard(
        backGfx,
        px,
        py,
        size * 0.92,
        t * 0.65 + i * 1.3,
        t * (2.1 + u1 * 1.4) + i,
        prismColor,
        alpha * 0.85,
      )
    }
  }

  // 2. Near Foreground Elemental Depth Layer (`frontFx`) — crisper, POSITIVE 2.5D parallax, lower/outer silhouette ONLY
  for (let i = 0; i < fgCount; i += 1) {
    const u1 = deterministicUnit(i * 37.9 + 317.1)
    const u2 = deterministicUnit(i * 59.3 + 149.7)
    const u3 = deterministicUnit(i * 83.1 + 29.3)
    const kind = i % 3 // 0 = petal, 1 = golden ember, 2 = diamond/prism shard
    const depth = 0.72 + u3 * 0.68
    const speed = (kind === 1 ? 0.165 : 0.125) + u3 * 0.085
    const life = (t * speed + u2) % 1

    // Constrain foreground lanes strictly to outer left/right silhouette edges or lower hem corridor
    const isLowerHem = i % 3 === 1
    const baseU = isLowerHem
      ? 0.12 + u1 * 0.76
      : i % 2 === 0
        ? 0.04 + u1 * 0.15
        : 0.81 + u1 * 0.15
    const baseV = isLowerHem
      ? 0.95 - life * 0.25
      : kind === 0
        ? 0.18 + life * 0.76
        : 0.94 - life * 0.74
    const driftAmp = (compactCameo ? 4.5 : 9.5) * (kind === 0 ? 1.15 : 0.72)
    const baseX = stageW * baseU + Math.cos(t * (1.05 + u1 * 0.6) + i * 2.5) * driftAmp
    const baseY = stageH * baseV
    const px = baseX + smoothLookX * stageW * 0.082 * depth
    const py = baseY + smoothLookY * stageH * 0.044 * depth

    // Hard Face Core Occlusion Guard: never draw foreground particles over Rigid Head & Face Core!
    const normU = (px - liveX) / safeLiveW
    const normV = (py - liveY) / safeLiveH
    if (normV < 0.4 && normU > 0.21 && normU < 0.79) continue

    const env = Math.sin(life * Math.PI)
    const shimmer = 0.64 + 0.36 * Math.sin(t * (2.5 + u1 * 1.9) + i * 2.7)
    const alpha = clamp(env * shimmer * (0.36 + smoothAura * 0.22) * energyGain, 0, 0.82)
    if (alpha <= 0.02) continue

    const size = (compactCameo ? 2.15 : 3.5) * (0.78 + u3 * 0.48)
    if (kind === 0) {
      const petalColor = i % 2 === 0 ? primaryColor : secondaryColor
      frontGfx.circle(px, py, size * 1.5)
      frontGfx.fill({ color: petalColor, alpha: alpha * 0.16 })
      drawSakuraPetal(frontGfx, px, py, size, -t * (1.2 + u3 * 0.85) + i * 1.9, petalColor, alpha * 0.88)
    } else if (kind === 1) {
      const emberColor = isOverdrive || i % 2 === 0 ? GOLD_NUM : primaryColor
      frontGfx.circle(px, py, size * 2.15)
      frontGfx.fill({ color: emberColor, alpha: alpha * 0.22 })
      frontGfx.circle(px, py, size * 0.9)
      frontGfx.fill({ color: emberColor, alpha: alpha * 0.78 })
      frontGfx.circle(px, py, size * 0.46)
      frontGfx.fill({ color: 0xffffff, alpha: alpha * 0.95 })
    } else {
      const prismColor = isWinMood || isOverdrive ? CREAM_NUM : i % 2 === 0 ? primaryColor : secondaryColor
      frontGfx.circle(px, py, size * 1.7)
      frontGfx.fill({ color: prismColor, alpha: alpha * 0.18 })
      drawPrismShard(
        frontGfx,
        px,
        py,
        size,
        -t * 0.85 + i * 1.15,
        t * (2.8 + u2 * 1.7) + i * 1.4,
        prismColor,
        alpha * 0.92,
      )
    }
  }
}

/**
 * Rig 3.0: Dynamic Beat-Synced Studio Rim-Light Edge Sweep rendered on `backFx`
 * behind the heroine's silhouette. Low-bass energy (`beatEnv`), excitement moods
 * (`tease`, `attack`, `celebrate`, `overdrive`), and hover/touch flares drive a luminous
 * AAA gacha-studio rim sheen hugging the silhouette without harsh edges.
 */
function drawBeatSyncedStudioRimSheen(
  backGfx: Graphics,
  liveX: number,
  liveY: number,
  liveW: number,
  liveH: number,
  t: number,
  beatEnv: number,
  smoothLookX: number,
  interactionFlare: number,
  hypeEnv: number,
  curMood: PixiLive2DMascotProps['mood'],
  primaryColor: number,
  secondaryColor: number,
  compactCameo: boolean,
) {
  const moodBase =
    curMood === 'overdrive'
      ? 1.0
      : curMood === 'attack'
        ? 0.92
        : curMood === 'celebrate' || curMood === 'win'
          ? 0.84
          : curMood === 'tease'
            ? 0.68
            : curMood === 'near-miss'
              ? 0.28
              : 0.2
  const rimEnergy = clamp(
    moodBase * (0.76 + 0.24 * Math.sin(t * 2.4)) +
      beatEnv * 0.78 +
      interactionFlare * 0.42 +
      hypeEnv * 0.55,
    0,
    1.45,
  )
  if (rimEnergy <= 0.04 || liveW <= 12 || liveH <= 12) return

  const rimCx = liveX + liveW * 0.5 + smoothLookX * liveW * 0.018
  const rimCy = liveY + liveH * 0.47
  const beatExpand = 1 + beatEnv * 0.085 + interactionFlare * 0.045 + hypeEnv * 0.06
  const rimRx = liveW * 0.44 * beatExpand
  const rimRy = liveH * 0.44 * beatExpand
  const isGoldMood = curMood === 'overdrive' || curMood === 'celebrate' || curMood === 'win'
  const rimColor = isGoldMood ? GOLD_NUM : curMood === 'near-miss' ? NEARMISS_NUM : primaryColor
  const rimSecondary = isGoldMood ? CREAM_NUM : secondaryColor

  // Soft feathered silhouette back-bloom that breathes with bass beats & hover/touch flare
  drawFeatheredHalo(
    backGfx,
    rimCx,
    rimCy - liveH * 0.04,
    rimRx * 1.18,
    rimRy * 1.06,
    rimColor,
    clamp(0.08 + rimEnergy * 0.14, 0.06, 0.3),
    5,
  )

  // Sweeping twin studio rim-light specular edge arcs flanking left & right silhouette edges
  const arcR = Math.min(liveW * 0.48, liveH * 0.46) * beatExpand
  const sweepOsc = Math.sin(t * (curMood === 'overdrive' || curMood === 'attack' ? 2.6 : 1.55)) * 0.36
  const edgeSpan = 0.72 + clamp(beatEnv * 0.38 + interactionFlare * 0.22, 0, 0.52)
  const rightCenter = -0.18 + sweepOsc
  const leftCenter = Math.PI + 0.18 - sweepOsc

  const outerWidth = (compactCameo ? 3.2 : 5.2) * (0.85 + beatEnv * 0.5 + interactionFlare * 0.25)
  const coreWidth = (compactCameo ? 1.15 : 1.85) * (0.9 + beatEnv * 0.35)
  const outerAlpha = clamp(0.14 + rimEnergy * 0.24, 0.1, 0.52)
  const coreAlpha = clamp(0.22 + rimEnergy * 0.34, 0.16, 0.72)

  // Right studio edge gleam
  strokeCleanArc(backGfx, rimCx, rimCy, arcR, rightCenter - edgeSpan * 0.5, rightCenter + edgeSpan * 0.5, {
    color: rimColor,
    width: outerWidth,
    alpha: outerAlpha,
  })
  strokeCleanArc(backGfx, rimCx, rimCy, arcR * 0.985, rightCenter - edgeSpan * 0.34, rightCenter + edgeSpan * 0.34, {
    color: CREAM_NUM,
    width: coreWidth,
    alpha: coreAlpha,
  })

  // Left studio edge gleam (harmonized secondary tint)
  strokeCleanArc(backGfx, rimCx, rimCy, arcR, leftCenter - edgeSpan * 0.5, leftCenter + edgeSpan * 0.5, {
    color: rimSecondary,
    width: outerWidth * 0.92,
    alpha: outerAlpha * 0.9,
  })
  strokeCleanArc(backGfx, rimCx, rimCy, arcR * 0.985, leftCenter - edgeSpan * 0.34, leftCenter + edgeSpan * 0.34, {
    color: CREAM_NUM,
    width: coreWidth * 0.92,
    alpha: coreAlpha * 0.88,
  })

  // Bass-synced upper-shoulder halo flash arc when beat or excitement spikes
  if (beatEnv > 0.08 || interactionFlare > 0.15 || moodBase >= 0.65) {
    const crestAlpha = clamp((beatEnv * 0.55 + interactionFlare * 0.36 + (moodBase >= 0.65 ? 0.22 : 0)) * 0.72, 0, 0.68)
    strokeCleanArc(backGfx, rimCx, rimCy - liveH * 0.06, arcR * 0.92, Math.PI * 1.18, Math.PI * 1.82, {
      color: isGoldMood ? GOLD_NUM : rimColor,
      width: (compactCameo ? 1.8 : 2.8) * (0.85 + beatEnv * 0.45),
      alpha: crestAlpha * 0.55,
    })
    strokeCleanArc(backGfx, rimCx, rimCy - liveH * 0.06, arcR * 0.9, Math.PI * 1.24, Math.PI * 1.76, {
      color: CREAM_NUM,
      width: compactCameo ? 0.9 : 1.25,
      alpha: crestAlpha * 0.8,
    })
  }
}

/** Soft low-alpha rotating volumetric studio god-ray fan behind the mascot (never obscures character). */
function drawVolumetricGodRays(
  g: Graphics,
  cx: number,
  cy: number,
  rayLen: number,
  t: number,
  intensity: number,
  primaryColor: number,
  secondaryColor: number,
  compactCameo: boolean,
  isOverdrive: boolean,
) {
  if (intensity <= 0.01 || rayLen <= 8) return
  const rayCount = compactCameo ? 5 : 7
  const spinRate = isOverdrive ? 0.32 : 0.19
  for (let r = 0; r < rayCount; r += 1) {
    const baseAngle = t * spinRate + (r / rayCount) * Math.PI * 2
    const pulse = 0.72 + 0.28 * Math.sin(t * 2.15 + r * 1.67)
    const reach = rayLen * (0.86 + 0.14 * Math.cos(t * 1.4 + r * 2.3))
    const color = r % 2 === 0 ? primaryColor : secondaryColor

    // Wide feathered outer fan wedge
    const outerHalf = compactCameo ? 0.165 : 0.145
    g.poly([
      cx,
      cy,
      cx + Math.cos(baseAngle - outerHalf) * reach,
      cy + Math.sin(baseAngle - outerHalf) * reach,
      cx + Math.cos(baseAngle + outerHalf) * reach,
      cy + Math.sin(baseAngle + outerHalf) * reach,
    ])
    g.fill({ color, alpha: 0.032 * intensity * pulse })

    // Softer inner luminous core beam
    const innerHalf = outerHalf * 0.46
    const innerReach = reach * 0.92
    g.poly([
      cx,
      cy,
      cx + Math.cos(baseAngle - innerHalf) * innerReach,
      cy + Math.sin(baseAngle - innerHalf) * innerReach,
      cx + Math.cos(baseAngle + innerHalf) * innerReach,
      cy + Math.sin(baseAngle + innerHalf) * innerReach,
    ])
    g.fill({ color: CREAM_NUM, alpha: 0.052 * intensity * pulse })
  }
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
  awakened = false,
  accentHex,
  secondaryHex,
  lookTargetX = 0,
  lookTargetY = 0,
  hypePulseSeq = 0,
  streakLevel = 0,
  reducedMotion = false,
  compactCameo = false,
  enablePointerTracking = !compactCameo,
  interactiveHype = false,
  className = '',
  onError,
}: PixiLive2DMascotProps) {
  const perfMode = usePerfTierStore((s) => s.mode)
  const perfProfile = resolvePerfProfile(perfMode)
  const perfProfileRef = useRef(perfProfile)
  perfProfileRef.current = perfProfile

  const resolvedMood = normalizeMascotMood(mood, awakened)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [fallback, setFallback] = useState(false)
  const [meshReady, setMeshReady] = useState(false)
  const [winPoseFailed, setWinPoseFailed] = useState(false)
  const [internalHypeSeq, setInternalHypeSeq] = useState(0)

  const safeStreak = Number.isFinite(streakLevel) ? Math.max(0, streakLevel) : 0
  const streakTier = Math.floor(Math.min(4, safeStreak + (awakened ? 1 : 0)))
  const effectiveHypeSeq = hypePulseSeq + internalHypeSeq

  // Live prop refs so state/look/hype/streak updates run at 60fps without rebuilding WebGL
  const moodRef = useRef(resolvedMood)
  const accentNumRef = useRef(parseHexColor(accentHex, GOLD_NUM))
  const secondaryNumRef = useRef(parseHexColor(secondaryHex, CREAM_NUM))
  const lookTargetRef = useRef({ x: clamp(lookTargetX, -1, 1), y: clamp(lookTargetY, -1, 1) })
  const pointerLookRef = useRef({ x: 0, y: 0, active: false, lastSampleMs: 0 })
  const hoverTouchRef = useRef({
    hovered: false,
    touchPulseSeq: 0,
    lastPointerSide: 1 as -1 | 1,
  })
  const enablePointerTrackingRef = useRef(enablePointerTracking)
  const hypeSeqRef = useRef(effectiveHypeSeq)
  const streakLevelRef = useRef(safeStreak + (awakened ? 1 : 0))
  const onErrorRef = useRef(onError)

  moodRef.current = resolvedMood
  accentNumRef.current = parseHexColor(accentHex, GOLD_NUM)
  secondaryNumRef.current = parseHexColor(secondaryHex, CREAM_NUM)
  lookTargetRef.current = {
    x: clamp(Number.isFinite(lookTargetX) ? lookTargetX : 0, -1, 1),
    y: clamp(Number.isFinite(lookTargetY) ? lookTargetY : 0, -1, 1),
  }
  enablePointerTrackingRef.current = enablePointerTracking
  hypeSeqRef.current = effectiveHypeSeq
  streakLevelRef.current = safeStreak
  onErrorRef.current = onError

  const prefersReduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const motionDisabled = Boolean(reducedMotion || prefersReduced)
  const hardFallback = Boolean(motionDisabled || !src)
  const useFallback = Boolean(hardFallback || fallback)

  // Passive viewport pointer gaze listener (ref-throttled, zero React re-renders!)
  useEffect(() => {
    if (!enablePointerTracking || motionDisabled || typeof window === 'undefined') {
      pointerLookRef.current = { x: 0, y: 0, active: false, lastSampleMs: 0 }
      return undefined
    }

    const handlePointerMove = (event: PointerEvent) => {
      const now = performance.now()
      if (now - pointerLookRef.current.lastSampleMs < 32) return
      pointerLookRef.current.lastSampleMs = now

      const el = hostRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return

      const centerX = rect.left + rect.width * 0.5
      const centerY = rect.top + rect.height * 0.5
      const spanX = Math.max(220, window.innerWidth * 0.42)
      const spanY = Math.max(180, window.innerHeight * 0.38)
      pointerLookRef.current.x = clamp((event.clientX - centerX) / spanX, -1, 1)
      pointerLookRef.current.y = clamp((event.clientY - centerY) / spanY, -1, 1)
      pointerLookRef.current.active = true
    }

    const handlePointerReset = () => {
      pointerLookRef.current.x = 0
      pointerLookRef.current.y = 0
      pointerLookRef.current.active = false
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('blur', handlePointerReset)
    document.addEventListener('mouseleave', handlePointerReset)

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('blur', handlePointerReset)
      document.removeEventListener('mouseleave', handlePointerReset)
    }
  }, [enablePointerTracking, motionDisabled])

  // Rig 3.0: Passive hover / touch micro-reaction listeners on hostRef (zero React re-renders!)
  // Uses nearest interactive button ancestor when wrapped inside a hype button so pointer-events-none
  // framing wrappers still trigger silky hair impulse, warm rim flare & catchlight pulse without blocking clicks.
  useEffect(() => {
    if (motionDisabled || typeof window === 'undefined') {
      hoverTouchRef.current.hovered = false
      return undefined
    }
    const host = hostRef.current
    if (!host) return undefined

    const targetEl: HTMLElement = (host.closest('button, [role="button"]') as HTMLElement | null) ?? host

    const resolveSide = (event: PointerEvent): -1 | 1 => {
      const rect = targetEl.getBoundingClientRect()
      if (rect.width <= 0) return 1
      return event.clientX < rect.left + rect.width * 0.5 ? -1 : 1
    }

    const handlePointerEnter = (event: PointerEvent) => {
      hoverTouchRef.current.lastPointerSide = resolveSide(event)
      hoverTouchRef.current.hovered = true
    }

    const handlePointerLeave = () => {
      hoverTouchRef.current.hovered = false
    }

    const handlePointerDown = (event: PointerEvent) => {
      hoverTouchRef.current.lastPointerSide = resolveSide(event)
      hoverTouchRef.current.touchPulseSeq += 1
    }

    targetEl.addEventListener('pointerenter', handlePointerEnter, { passive: true })
    targetEl.addEventListener('pointerleave', handlePointerLeave, { passive: true })
    targetEl.addEventListener('pointerdown', handlePointerDown, { passive: true })

    return () => {
      targetEl.removeEventListener('pointerenter', handlePointerEnter)
      targetEl.removeEventListener('pointerleave', handlePointerLeave)
      targetEl.removeEventListener('pointerdown', handlePointerDown)
      hoverTouchRef.current.hovered = false
    }
  }, [motionDisabled, hardFallback, src])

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
    let glintFxNode: Graphics | null = null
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
          antialias: perfProfileRef.current.resolvedTier !== 'lite',
          resolution: Math.min(perfProfileRef.current.maxDpr, window.devicePixelRatio || 1),
          autoDensity: true,
        })
        app.ticker.maxFPS = perfProfileRef.current.targetFps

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
        const idleBounds = measureOpaqueBounds(loadedImg, src)
        const idleContentWFrac = Math.max(0.28, idleBounds.maxX - idleBounds.minX)
        const idleContentHFrac = Math.max(0.35, idleBounds.maxY - idleBounds.minY)
        const idleContentCenterX = (idleBounds.minX + idleBounds.maxX) * 0.5
        const idleContentBottom = idleBounds.maxY

        const backFx = new Graphics()
        const glintMask = new Graphics()
        const glintFx = new Graphics()
        glintFx.mask = glintMask
        glintFx.visible = false
        glintFxNode = glintFx
        const frontFx = new Graphics()
        app.stage.addChild(backFx, plane, glintMask, glintFx, frontFx)

        // Optional expressive Win/Celebrate/Overdrive reaction pose MeshPlane (preloaded non-blocking)
        let winPlane: MeshPlane | null = null
        let winBasePositions: Float32Array | null = null
        let winBounds: OpaqueBounds = FALLBACK_OPAQUE_BOUNDS
        let winTexW = texW
        let winTexH = texH
        let winFitScale = 1
        let winBasePlaneX = 0
        let winBasePlaneY = 0
        let winVisDrawW = initW
        let winVisDrawH = initH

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
        let visDrawW = initW
        let visDrawH = initH

        const layoutWinPlane = () => {
          if (!winPlane) return
          const padX = Math.max(2, stageW * (compactCameo ? 0.02 : 0.015))
          const padTop = Math.max(4, stageH * (compactCameo ? 0.03 : 0.025))
          const padBottom = Math.max(2, stageH * 0.01)
          const availW = Math.max(24, stageW - padX * 2)
          const availH = Math.max(24, stageH - padTop - padBottom)
          const winWFrac = Math.max(0.28, winBounds.maxX - winBounds.minX)
          const winHFrac = Math.max(0.35, winBounds.maxY - winBounds.minY)
          const winCenterX = (winBounds.minX + winBounds.maxX) * 0.5
          const winBottom = winBounds.maxY
          const scaleByH = availH / (winTexH * winHFrac)
          const scaleByW = (availW * (compactCameo ? 1.06 : 1.16)) / (winTexW * winWFrac)
          winFitScale = Math.min(scaleByH, scaleByW)
          winVisDrawW = winTexW * winWFrac * winFitScale
          winVisDrawH = winTexH * winHFrac * winFitScale
          winBasePlaneX = stageW * 0.5 - winTexW * winCenterX * winFitScale
          winBasePlaneY = stageH - padBottom - winTexH * winBottom * winFitScale
          winPlane.scale.set(winFitScale)
          winPlane.position.set(winBasePlaneX, winBasePlaneY)
        }

        const layoutPlane = (w: number, h: number) => {
          stageW = Math.max(48, Math.floor(w))
          stageH = Math.max(48, Math.floor(h))
          const padX = Math.max(2, stageW * (compactCameo ? 0.02 : 0.015))
          const padTop = Math.max(4, stageH * (compactCameo ? 0.03 : 0.025))
          const padBottom = Math.max(2, stageH * 0.01)
          const availW = Math.max(24, stageW - padX * 2)
          const availH = Math.max(24, stageH - padTop - padBottom)
          const scaleByH = availH / (texH * idleContentHFrac)
          const scaleByW = (availW * (compactCameo ? 1.06 : 1.16)) / (texW * idleContentWFrac)
          baseFitScale = Math.min(scaleByH, scaleByW)
          visDrawW = texW * idleContentWFrac * baseFitScale
          visDrawH = texH * idleContentHFrac * baseFitScale
          basePlaneX = stageW * 0.5 - texW * idleContentCenterX * baseFitScale
          basePlaneY = stageH - padBottom - texH * idleContentBottom * baseFitScale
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
              winBounds = measureOpaqueBounds(winImg, winPoseAsset)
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

        // Critically-damped primary springs + velocity-coupled secondary physics inertia springs
        let clock = 0
        let breathClock = 0
        let beatEnv = 0
        let prevMood = moodRef.current
        let moodEnteredAt = 0
        let lastHypeSeq = hypeSeqRef.current
        let hypeTriggeredAt = -10
        let glintTriggeredAt = isGlintSurgeMood(moodRef.current) ? 0.12 : -10
        let glintPeakAlpha = isGlintSurgeMood(moodRef.current) ? 0.24 : 0.16
        let nextIdleGlintAt = 2.6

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
        const godRaySpring: SpringScalar = { pos: isGodRayMood(moodRef.current) ? 0.72 : 0, vel: 0 }
        const winPoseSpring: SpringScalar = { pos: isWinCelebrateMood(moodRef.current) ? 1 : 0, vel: 0 }

        // Rig 3.0: Hover / touch micro-reaction spring & touch pulse timestamp (pure ref state, zero re-renders)
        const hoverSpring: SpringScalar = { pos: hoverTouchRef.current.hovered ? 1 : 0, vel: 0 }
        let wasHovered = hoverTouchRef.current.hovered
        let touchPulseAt = -10
        let lastTouchPulseSeq = hoverTouchRef.current.touchPulseSeq

        // Live2D Rig 2.0/2.5: 2.5D torso follow-through + velocity-coupled secondary silk physics (zeta = 0.72)
        const torsoTurnXSpring: SpringScalar = { pos: 0, vel: 0 }
        const hairLagXSpring: SpringScalar = { pos: 0, vel: 0 }
        const hairLagYSpring: SpringScalar = { pos: 0, vel: 0 }
        const skirtSwaySpring: SpringScalar = { pos: 0, vel: 0 }

        // Live2D Rig 2.5: Wand/weapon charge emitter spring & floating anime emote burst pool
        const chargeEmitterSpring: SpringScalar = {
          pos: isChargeEmitterMood(moodRef.current) ? 0.82 : 0,
          vel: 0,
        }
        const activeEmotes: FloatingEmote[] = []
        let emoteSpawnSeq = 0
        let lastSustainedEmoteAt = -10

        const spawnEmoteBurst = (
          burstSource: PixiLive2DMascotProps['mood'] | 'hype',
          nowSec: number,
          count: number,
        ) => {
          const accentColor = accentNumRef.current
          const secondaryColor = secondaryNumRef.current
          const kinds: readonly EmoteKind[] =
            burstSource === 'tease'
              ? ['lightning-chevron', 'sparkle-burst', 'lightning-chevron']
              : burstSource === 'attack'
                ? ['lightning-chevron', 'flame-wisp', 'sparkle-burst', 'flame-wisp']
                : burstSource === 'celebrate'
                  ? ['crown-crest', 'sparkle-burst', 'crown-crest', 'sparkle-burst']
                  : burstSource === 'overdrive'
                    ? ['crown-crest', 'flame-wisp', 'lightning-chevron', 'sparkle-burst']
                    : ['sparkle-burst', 'crown-crest', 'lightning-chevron', 'flame-wisp']

          for (let i = 0; i < count; i += 1) {
            emoteSpawnSeq += 1
            const u1 = deterministicUnit(emoteSpawnSeq * 17.7 + 3.1)
            const u2 = deterministicUnit(emoteSpawnSeq * 31.3 + 9.7)
            const u3 = deterministicUnit(emoteSpawnSeq * 47.9 + 2.3)
            const side: -1 | 1 = (emoteSpawnSeq + i) % 2 === 0 ? 1 : -1
            const kind = kinds[(emoteSpawnSeq + i) % kinds.length]
            // Strictly upper-left / upper-right crown-shoulder perimeter (face core stays 100% clear)
            const uAnchor = side > 0 ? 0.77 + u1 * 0.14 : 0.09 + u1 * 0.14
            const vAnchor = 0.06 + u2 * 0.2
            const color =
              kind === 'crown-crest'
                ? GOLD_NUM
                : kind === 'flame-wisp'
                  ? FLAME_NUM
                  : kind === 'lightning-chevron'
                    ? burstSource === 'attack'
                      ? ELECTRIC_NUM
                      : accentColor
                    : i % 2 === 0
                      ? GOLD_NUM
                      : accentColor

            if (activeEmotes.length >= MAX_ACTIVE_EMOTES) {
              activeEmotes.shift()
            }
            activeEmotes.push({
              kind,
              bornAt: nowSec + i * 0.055,
              lifetime: 1.04 + u3 * 0.18,
              uAnchor,
              vAnchor,
              driftX: side * (10 + u1 * 18) * (compactCameo ? 0.65 : 1),
              driftY: (28 + u2 * 22) * (compactCameo ? 0.65 : 1),
              swayFreq: 3.4 + u3 * 2.4,
              swayPhase: u1 * Math.PI * 2,
              scale: (compactCameo ? 0.72 : 1.0) * (0.86 + u2 * 0.34),
              color,
              secondaryColor: kind === 'crown-crest' || kind === 'flame-wisp' ? CREAM_NUM : secondaryColor,
              side,
            })
          }
        }

        if (isEmoteBurstMood(moodRef.current)) {
          spawnEmoteBurst(moodRef.current, 0.05, compactCameo ? 3 : 4)
        }

        const bokehCount = compactCameo ? 7 : 12
        const sakuraHaloCount = compactCameo ? 6 : 10
        const confettiCount = compactCameo ? 8 : 14

        /**
         * Live2D Rig 2.0 Anatomical Vertex Rigging:
         * - Rigid Head & Face Core (v < 0.36 && 0.24 < u < 0.76): 100% FREE of wavy jelly warp!
         *   Pure rigid-body micro rotation around neck pivot (0.5, 0.35), uniform breathing lift,
         *   and smooth monotonic 2.5D horizontal/vertical perspective foreshortening.
         * - True 2.5D Perspective Depth Turn (headTurnX / torsoTurnX):
         *   Foreground face/torso cylindrical foreshortening + opposite-phase parallax on outer wings/back-hair.
         * - Natural Organic Shoulder/Arm & Upper Torso Breathing (0.34 <= v <= 0.58):
         *   Subtle ±0.6% chest expansion + natural shoulder rise & micro-sway synced to dual-harmonic breathing.
         * - Velocity-Coupled Secondary Physics Inertia Chain (u < 0.26 || u > 0.74 || v > 0.56):
         *   Damped inertia springs (hairLagX, hairLagY, skirtSway) with progressive vertical phase delay
         *   so hair tails, wings, sleeves & flowing skirt hem physically lag, flare at apex, and settle.
         */
        const deformMascotMesh = (
          targetPlane: MeshPlane,
          basePos: Float32Array,
          mTexW: number,
          mTexH: number,
          bounds: OpaqueBounds,
          t: number,
          breathPhase: number,
          dualBreath: number,
          breathLag: number,
          beatVal: number,
          headAngleRad: number,
          chestLiftFrac: number,
          smoothLookX: number,
          smoothLookY: number,
          headTurnX: number,
          torsoTurnX: number,
          turnY: number,
          waveGain: number,
          wingFlare: number,
          hypeEnv: number,
          hairLagX: number,
          hairLagXVel: number,
          hairLagY: number,
          hairLagYVel: number,
          skirtSway: number,
          skirtSwayVel: number,
        ) => {
          const positions = targetPlane.geometry.positions
          const bWFrac = Math.max(0.28, bounds.maxX - bounds.minX)
          const bHFrac = Math.max(0.35, bounds.maxY - bounds.minY)
          const bCenterX = (bounds.minX + bounds.maxX) * 0.5
          const pivotX = mTexW * bCenterX
          const pivotY = mTexH * (bounds.minY + bHFrac * 0.35)
          const cosHead = Math.cos(headAngleRad)
          const sinHead = Math.sin(headAngleRad)
          const breath01 = 0.5 + 0.5 * dualBreath
          const hipSwayPhase = Math.sin(breathPhase * 0.74 + Math.PI * 0.65)
          const headLookDx = smoothLookX * mTexW * bWFrac * 0.014
          const headLookDy = smoothLookY * mTexH * bHFrac * 0.0085

          for (let row = 0; row < VERTS_Y; row += 1) {
            const rawV = row / (VERTS_Y - 1)
            const v = clamp((rawV - bounds.minY) / bHFrac, 0, 1)
            const feetAnchor = 1 - smoothstep(0.87, 0.98, v)

            // Smooth vertical weights normalized to the visible opaque character bounds
            const headVWeight = 1 - smoothstep(0.36, 0.46, v)
            const uniformLiftWeight = 1 - smoothstep(0.38, 0.88, v)
            const headToTorsoBlend = smoothstep(0.36, 0.54, v)
            const activeTurnX = headTurnX * (1 - headToTorsoBlend) + torsoTurnX * headToTorsoBlend
            const turnVWeight = 1 - smoothstep(0.74, 0.95, v)
            const torsoBell =
              v >= 0.34 && v <= 0.56 ? Math.sin(((v - 0.34) / 0.22) * Math.PI) : 0
            const shoulderBell =
              v >= 0.36 && v <= 0.58 ? Math.sin(((v - 0.36) / 0.22) * Math.PI) : 0
            const hipBell =
              v >= 0.54 && v <= 0.74 ? Math.sin(((v - 0.54) / 0.2) * Math.PI) : 0
            const skirtVWeight =
              v > 0.56 ? smoothstep(0.56, 0.82, v) * (1 - smoothstep(0.89, 0.98, v)) : 0
            const wingVWeight =
              v >= 0.26 && v <= 0.72 ? Math.sin(((v - 0.26) / 0.46) * Math.PI) : 0

            // Progressive vertical phase delay along v for velocity-coupled inertia chain
            const hairTauV = v * 0.052
            const delayedHairX = clamp(hairLagX - hairLagXVel * hairTauV, -1.6, 1.6)
            const delayedHairY = clamp(hairLagY - hairLagYVel * hairTauV, -1.6, 1.6)
            const delayedSkirtX = clamp(skirtSway - skirtSwayVel * (v * 0.072), -1.6, 1.6)
            const hairVertReach = smoothstep(0.12, 0.68, v)

            for (let col = 0; col < VERTS_X; col += 1) {
              const rawU = col / (VERTS_X - 1)
              const u = clamp((rawU - bounds.minX) / bWFrac, 0, 1)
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
              const sideSign = u < 0.5 ? -1 : 1
              const isRigidHeadCore = v < 0.36 && u > 0.24 && u < 0.76

              // Head rigid-body mask: strictly 1.0 across entire head/face core (v < 0.36, 0.24 < u < 0.76)
              const headUWeight =
                smoothstep(0.18, 0.24, u) * (1 - smoothstep(0.76, 0.82, u))
              const headRigidMask = isRigidHeadCore ? 1 : headVWeight * headUWeight
              // Outer upper hair strands gently inherit head rotation so locks stay anchored to the skull
              const headFollowWeight = isRigidHeadCore
                ? 1
                : headVWeight * (0.58 + 0.42 * headUWeight)

              // 1. Clean rigid-body micro rotation around neck pivot
              const rx = bx - pivotX
              const ry = by - pivotY
              let dx = (rx * (cosHead - 1) - ry * sinHead) * headFollowWeight
              let dy = (rx * sinHead + ry * (cosHead - 1)) * headFollowWeight

              // 2. Gentle uniform vertical breathing lift (0.6%-1.1% chest rise) + subtle crisp look parallax
              dy -= breath01 * chestLiftFrac * mTexH * bHFrac * uniformLiftWeight
              dx += headLookDx * uniformLiftWeight
              dy += headLookDy * uniformLiftWeight

              // 3. True 2.5D Perspective Depth Turn (distortion-free monotonic cylindrical foreshortening)
              const fgTurnMask = isRigidHeadCore
                ? 1
                : smoothstep(0.16, 0.24, u) * (1 - smoothstep(0.76, 0.84, u))
              if (fgTurnMask > 0.001) {
                const domeProfile = 0.25 - absSide * absSide
                dx += domeProfile * activeTurnX * mTexW * bWFrac * 0.022 * fgTurnMask * turnVWeight
                dy += domeProfile * turnY * mTexH * bHFrac * 0.011 * headVWeight * fgTurnMask
              }
              if (!isRigidHeadCore && (u < 0.22 || u > 0.78)) {
                const backParallaxMask =
                  u < 0.22 ? smoothstep(0.22, 0.06, u) : smoothstep(0.78, 0.94, u)
                dx += -activeTurnX * mTexW * bWFrac * 0.018 * backParallaxMask * feetAnchor
                dy += -turnY * mTexH * bHFrac * 0.0075 * backParallaxMask * headVWeight * feetAnchor
              }

              // 4. Breathing Upper Torso (0.34 <= v <= 0.56) + Natural Shoulder/Arm Rise & Micro-Sway (0.36 <= v <= 0.58)
              if (!isRigidHeadCore && torsoBell > 0) {
                const torsoMask = torsoBell * (1 - headRigidMask)
                const chestSide = clamp(uFromCenter / 0.26, -1, 1)
                dx += chestSide * torsoMask * dualBreath * mTexW * bWFrac * 0.006
                if (hypeEnv > 0.001) {
                  dx += chestSide * torsoMask * hypeEnv * mTexW * bWFrac * 0.012
                }
              }
              if (!isRigidHeadCore && shoulderBell > 0) {
                const shoulderOuter =
                  smoothstep(0.1, 0.28, absSide) * (1 - smoothstep(0.42, 0.5, absSide))
                const shoulderMask = shoulderBell * shoulderOuter * (1 - headRigidMask)
                if (shoulderMask > 0.001) {
                  const armMicroSway = Math.sin(breathPhase * 0.85 + sideSign * 0.45)
                  dy -= shoulderMask * breath01 * mTexH * bHFrac * 0.0062
                  dx +=
                    sideSign *
                    shoulderMask *
                    (dualBreath * 0.0046 + armMicroSway * 0.0022) *
                    mTexW *
                    bWFrac
                }
              }

              // 4b. Supple Hip Weight-Shift Sway (0.54 <= v <= 0.74) gently out-of-phase with chest breath & synced to beatEnv
              if (!isRigidHeadCore && hipBell > 0) {
                const hipMask = hipBell * (1 - headRigidMask) * feetAnchor
                const hipAmp = 0.0072 + beatVal * 0.006 + Math.min(0.0045, hypeEnv * 0.0045)
                const hipCoreWeight = 0.65 + 0.35 * (1 - smoothstep(0.28, 0.5, absSide))
                dx += hipSwayPhase * hipMask * hipCoreWeight * mTexW * bWFrac * hipAmp
                dy += hipSwayPhase * uFromCenter * hipMask * mTexH * bHFrac * (0.0042 + beatVal * 0.0032)
              }

              // 5. Silky Hair Strands, Fairy Wings, Sleeves & Flowing Skirt Hem (u < 0.26 || u > 0.74 || v > 0.56)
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
                  // Phase-lagged secondary organic flutter trailing torso breath
                  const waveX =
                    0.56 * Math.sin(t * 2.15 - v * 4.2 + sideSign * 0.75) +
                    0.22 * Math.sin(t * 3.55 - v * 6.0 + u * 2.4) +
                    0.42 * breathLag * sideSign
                  const waveY =
                    0.52 * Math.cos(t * 1.95 - v * 3.8 + sideSign * 0.55) -
                    0.34 * breathLag

                  dx += waveX * secondaryMask * waveGain * mTexW * bWFrac * 0.0135
                  dy += waveY * secondaryMask * waveGain * mTexH * bHFrac * 0.0072

                  // Velocity-coupled secondary physics inertia: hair tails, wings & sleeves lag behind & flare at apex
                  if (sideOuter > 0) {
                    const hairReach = sideOuter * hairVertReach * (1 - headRigidMask) * feetAnchor
                    const apexFlare =
                      Math.max(0, delayedHairY) * 0.85 + Math.abs(delayedHairX) * 0.24
                    dx += delayedHairX * hairReach * mTexW * bWFrac * 0.036
                    dy -= delayedHairY * hairReach * mTexH * bHFrac * 0.026
                    dx += sideSign * apexFlare * hairReach * mTexW * bWFrac * 0.024
                  }

                  // Flowing skirt hem inertia sway + buoyant flare on hop apex/landing
                  if (skirtVWeight > 0) {
                    const skirtReach = skirtVWeight * skirtSideBoost * (1 - headRigidMask) * feetAnchor
                    dx += delayedSkirtX * skirtReach * mTexW * bWFrac * 0.034
                    dy -= delayedHairY * skirtReach * mTexH * bHFrac * 0.022
                    dx += sideSign * Math.max(0, delayedHairY) * skirtReach * mTexW * bWFrac * 0.028
                  }

                  // Dynamic wing & hair flare on mood surges (tease/attack/celebrate/overdrive/hype)
                  if (sideOuter > 0 && wingVWeight > 0 && Math.abs(wingFlare) > 0.001) {
                    const wingFactor = sideOuter * wingVWeight * feetAnchor
                    dx += sideSign * wingFlare * wingFactor * mTexW * bWFrac * 0.034
                    dy -= wingFlare * wingFactor * mTexH * bHFrac * 0.014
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
          const perf = perfProfileRef.current
          const desiredFps = curMood === 'idle' ? perf.idleFps : perf.targetFps
          if (app.ticker.maxFPS !== desiredFps) {
            app.ticker.maxFPS = desiredFps
          }
          const isWinMood = isWinCelebrateMood(curMood)
          if (curMood !== prevMood) {
            prevMood = curMood
            moodEnteredAt = t
            if (isGlintSurgeMood(curMood)) {
              glintTriggeredAt = t
              glintPeakAlpha = curMood === 'overdrive' ? 0.28 : 0.24
              nextIdleGlintAt = t + IDLE_GLINT_INTERVAL_SEC
            }
            if (isEmoteBurstMood(curMood)) {
              const baseCount = compactCameo ? 3 : 5
              const scaledCount = Math.max(1, Math.round(baseCount * perf.particleScale))
              spawnEmoteBurst(curMood, t, scaledCount)
              lastSustainedEmoteAt = t
            }
            // Excited elastic hop impulse when reacting to wins, celebrates, overdrives, or teases
            if (isWinMood) {
              hopSpring.vel = Math.max(hopSpring.vel, compactCameo ? 0.34 : 0.56)
            } else if (curMood === 'tease' || curMood === 'attack') {
              hopSpring.vel = Math.max(hopSpring.vel, compactCameo ? 0.20 : 0.32)
            }
          }
          const moodAge = Math.max(0, t - moodEnteredAt)

          // Gentle sustained single-emote refresh during extended overdrive/celebrate/tease
          if (
            (curMood === 'overdrive' || curMood === 'celebrate' || curMood === 'tease') &&
            t - lastSustainedEmoteAt >= (curMood === 'overdrive' ? 1.15 : 1.45)
          ) {
            spawnEmoteBurst(curMood, t, 1)
            lastSustainedEmoteAt = t
          }

          if (hypeSeqRef.current !== lastHypeSeq) {
            lastHypeSeq = hypeSeqRef.current
            hypeTriggeredAt = t
            glintTriggeredAt = t
            glintPeakAlpha = 0.28
            nextIdleGlintAt = t + IDLE_GLINT_INTERVAL_SEC
            hopSpring.vel = Math.max(hopSpring.vel, compactCameo ? 0.32 : 0.52)
            spawnEmoteBurst('hype', t, compactCameo ? 3 : 5)
          }
          const hypeAge = t - hypeTriggeredAt
          const hypeActive = hypeAge >= 0 && hypeAge < 0.72
          const hypeEnv = hypeActive
            ? Math.sin((hypeAge / 0.72) * Math.PI) * Math.exp(-hypeAge * 2.1)
            : 0

          // Rig 3.0: Interactive hover / touch micro-reaction (silky hair/sleeve impulse, warm rim flare & catchlight pulse)
          const isHoveredNow = hoverTouchRef.current.hovered
          const pointerSide = hoverTouchRef.current.lastPointerSide
          if (isHoveredNow && !wasHovered) {
            hairLagXSpring.vel += pointerSide * (compactCameo ? 1.15 : 1.75)
            skirtSwaySpring.vel += pointerSide * (compactCameo ? 0.65 : 1.05)
            touchPulseAt = t
          }
          wasHovered = isHoveredNow

          if (hoverTouchRef.current.touchPulseSeq !== lastTouchPulseSeq) {
            lastTouchPulseSeq = hoverTouchRef.current.touchPulseSeq
            touchPulseAt = t
            hairLagXSpring.vel += pointerSide * (compactCameo ? 1.65 : 2.35)
            hairLagYSpring.vel += compactCameo ? 0.62 : 0.95
            skirtSwaySpring.vel += pointerSide * (compactCameo ? 0.95 : 1.45)
          }
          const smoothHover = clamp(stepSpring(hoverSpring, isHoveredNow ? 1 : 0, 10.5, dt, 0.92), 0, 1.12)
          const touchPulseAge = t - touchPulseAt
          const touchPulseEnv =
            touchPulseAge >= 0 && touchPulseAge < 0.56
              ? Math.sin((touchPulseAge / 0.56) * Math.PI) * Math.exp(-touchPulseAge * 2.3)
              : 0
          const interactionFlare = clamp(smoothHover * 0.72 + touchPulseEnv * 1.0, 0, 1.15)

          // Periodic diagonal silk specular sheen: every ~3.4s during win/overdrive, ~7.5s subtle idle shimmer
          if (t >= nextIdleGlintAt && t - glintTriggeredAt >= GLINT_SWEEP_DURATION_SEC) {
            glintTriggeredAt = t
            glintPeakAlpha = isWinMood ? (curMood === 'overdrive' ? 0.25 : 0.21) : 0.16
            nextIdleGlintAt = t + (isWinMood ? WIN_GLINT_INTERVAL_SEC : IDLE_GLINT_INTERVAL_SEC)
          }

          const streak = Math.max(0, streakLevelRef.current)
          const streakIntensity = Math.min(3, streak)
          const isOverdrive = streak >= 3 || curMood === 'overdrive'
          const isElectric = streak >= 2
          const isCutInSurge = curMood === 'attack' || isOverdrive || hypeActive

          // Music beat-synced subtle bounce, silk flutter & rim-halo aura envelope
          if (!motionDisabled && perf.resolvedTier !== 'lite') {
            const spectrum = sampleAudioSpectrum(16)
            const bass =
              spectrum.length >= 4
                ? clamp((spectrum[0] + spectrum[1] + spectrum[2] + spectrum[3]) / (4 * 255), 0, 1)
                : 0
            beatEnv += (bass - beatEnv) * (bass > beatEnv ? 0.32 : 0.08)
          } else {
            beatEnv *= 0.85
          }

          // Target parameters per mood — all smoothly integrated through critically-damped springs!
          let targetBreathRate = 1.0 + streakIntensity * 0.08
          let targetScale = 1.0
          let targetHop = 0
          let targetLeanX = 0
          let targetAura = 0.34 + streakIntensity * 0.16
          let targetWaveGain = 1.0 + streakIntensity * 0.12
          let targetWingFlare = streakIntensity * 0.14
          let targetMoodTiltRad = 0
          let targetGodRay = 0

          if (curMood === 'tease') {
            targetBreathRate = 1.32 + streakIntensity * 0.06
            targetScale = 1.032
            targetHop = 0.012
            targetLeanX = -0.016
            targetAura = 0.82
            targetWaveGain = 1.75
            targetWingFlare = 0.55
            targetMoodTiltRad = -1.1 * DEG_TO_RAD
            targetGodRay = 0.62
          } else if (curMood === 'attack') {
            const strikeCurve =
              moodAge < 0.16
                ? smoothstep(0, 0.16, moodAge)
                : Math.exp(-(moodAge - 0.16) * 2.6)
            targetBreathRate = 1.4
            // Full-Body Trigger Cut-In Surge (+16%–19% on full heroines)
            targetScale = 1.0 + (compactCameo ? 0.12 : 0.18) * strikeCurve
            targetHop = 0.024 * strikeCurve
            targetLeanX = -0.048 * strikeCurve
            targetAura = 1.05 + 0.35 * strikeCurve
            targetWaveGain = 2.05 + 0.65 * strikeCurve
            targetWingFlare = 1.05 * strikeCurve
            targetMoodTiltRad = -1.9 * DEG_TO_RAD * strikeCurve
            targetGodRay = 0.84 + 0.24 * strikeCurve
          } else if (isWinMood) {
            // Excited joyful double-hop cadence with spring bounce peak
            const hopCycle = t * (curMood === 'overdrive' ? 4.8 : 4.1)
            const celebBounce = Math.pow(0.5 + 0.5 * Math.sin(hopCycle), 1.35)
            const entryPop = moodAge < 0.52 ? Math.sin((moodAge / 0.52) * Math.PI) * 0.022 : 0
            targetBreathRate = curMood === 'overdrive' ? 1.38 : 1.26
            targetScale =
              curMood === 'overdrive'
                ? (compactCameo ? 1.11 : 1.158) + celebBounce * (compactCameo ? 0.026 : 0.032)
                : (compactCameo ? 1.04 : 1.065) + celebBounce * 0.022
            targetHop =
              (compactCameo ? 0.028 : curMood === 'overdrive' ? 0.052 : 0.042) * celebBounce +
              entryPop
            targetLeanX = -0.012
            targetAura = curMood === 'overdrive' ? 1.36 : 1.06
            targetWaveGain = curMood === 'overdrive' ? 2.25 : 1.9
            targetWingFlare = curMood === 'overdrive' ? 0.92 : 0.64
            targetMoodTiltRad = 1.35 * DEG_TO_RAD * Math.sin(t * 2.35)
            targetGodRay = curMood === 'overdrive' ? 1.05 : 0.88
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
            targetScale = Math.max(targetScale, 1.0 + hypeEnv * (compactCameo ? 0.12 : 0.175))
            targetHop += hypeEnv * 0.03
            targetAura += hypeEnv * 0.52
            targetWaveGain = Math.max(targetWaveGain, 1.0 + hypeEnv * 1.55)
            targetWingFlare += hypeEnv * 0.72
            targetGodRay = Math.max(targetGodRay, hypeEnv * 0.82)
          }

          // Music beat-synced buoyant hop, subtle scale pulse, silk wave gain & rim-halo pulse
          targetHop += beatEnv * 0.009
          targetScale = Math.min(targetScale + beatEnv * 0.014, compactCameo ? 1.15 : 1.195)
          targetWaveGain += beatEnv * 0.34 + interactionFlare * 0.22
          // Warm hover / touch micro-reaction rim-light flare (+0.22 aura bloom) + bass aura pulse
          targetAura += beatEnv * 0.14 + clamp(smoothHover * 0.16 + touchPulseEnv * 0.22, 0, 0.26)
          targetWingFlare += touchPulseEnv * 0.18 + smoothHover * 0.08

          // Smoothly blend explicit lookTargetX/Y (priority for scatter/reel snaps!) with passive pointer gaze
          const propLookX = lookTargetRef.current.x
          const propLookY = lookTargetRef.current.y
          const hasExplicitLook = Math.abs(propLookX) > 0.001 || Math.abs(propLookY) > 0.001
          const ptrLook = pointerLookRef.current
          const desiredLookX = hasExplicitLook
            ? propLookX
            : enablePointerTrackingRef.current && ptrLook.active
              ? ptrLook.x * 0.82
              : 0
          const desiredLookY = hasExplicitLook
            ? propLookY
            : enablePointerTrackingRef.current && ptrLook.active
              ? ptrLook.y * 0.72
              : 0
          const lookOmega = hasExplicitLook ? 9.2 : 6.4

          // Advance primary springs (critically damped for silky mood transitions, lively bounce on hop/scale)
          const smoothLookX = clamp(stepSpring(lookXSpring, desiredLookX, lookOmega, dt, 1.0), -1.1, 1.1)
          const smoothLookY = clamp(stepSpring(lookYSpring, desiredLookY, lookOmega, dt, 1.0), -1.1, 1.1)
          const smoothBreathRate = stepSpring(breathRateSpring, targetBreathRate, 4.5, dt, 1.0)
          const smoothScale = stepSpring(scaleSpring, targetScale, 11.2, dt, 0.88)
          const smoothHopFrac = Math.max(0, stepSpring(hopSpring, targetHop, 11.4, dt, 0.76))
          const smoothLeanFrac = stepSpring(leanSpring, targetLeanX, 11.5, dt, 0.95)
          const smoothAura = Math.max(0.1, stepSpring(auraSpring, targetAura, 6.2, dt, 1.0))
          const smoothWaveGain = stepSpring(waveGainSpring, targetWaveGain, 6.8, dt, 1.0)
          const smoothWingFlare = stepSpring(wingFlareSpring, targetWingFlare, 10.0, dt, 0.92)
          const smoothGodRay = clamp(stepSpring(godRaySpring, targetGodRay, 5.2, dt, 1.0), 0, 1.1)
          const targetChargeIntensity =
            curMood === 'attack'
              ? 1.0
              : curMood === 'overdrive'
                ? 0.96
                : curMood === 'tease'
                  ? 0.82
                  : 0
          const smoothChargeEmitter = clamp(
            stepSpring(chargeEmitterSpring, targetChargeIntensity, 8.5, dt, 1.0),
            0,
            1.15,
          )

          // Integrate breathing phase smoothly so frequency shifts NEVER cause phase snaps
          breathClock += dt * smoothBreathRate
          const dualBreath = sampleOrganicBreath(breathClock)
          const breathLag = sampleOrganicBreath(breathClock - 0.24)
          const chestLiftFrac = clamp(0.0078 + (smoothAura - 0.34) * 0.0032, 0.006, 0.011)

          // Live2D Rig 2.5: Subtle periodic natural ~3.8s organic eye-area catchlight blink-shimmer cadence
          const blinkCycle = (t + 1.15) % BLINK_SHIMMER_CYCLE_SEC
          const microBlinkEnv =
            blinkCycle < 0.36 ? Math.sin((blinkCycle / 0.36) * Math.PI) : 0
          const blinkOpenSparkle =
            blinkCycle >= 0.16 && blinkCycle < 0.56
              ? Math.sin(((blinkCycle - 0.16) / 0.4) * Math.PI)
              : 0
          const excitementGlow = clamp(
            Math.max(
              isEmoteBurstMood(curMood)
                ? 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(t * 4.2), 2)
                : hypeActive
                  ? hypeEnv
                  : 0,
              touchPulseEnv * 0.92 + smoothHover * 0.28,
            ),
            0,
            1,
          )

          // Rigid head angle: ±2.6° gentle organic multi-harmonic head-tilt sway + pointer/reel look-at tilt + micro-blink nod
          const gentleTiltSway =
            dualBreath * MAX_HEAD_SWAY_RAD +
            0.55 * DEG_TO_RAD * Math.sin(breathClock * 0.62 + 0.9)
          const targetHeadAngle = clamp(
            gentleTiltSway +
              smoothLookX * 0.024 +
              targetMoodTiltRad +
              microBlinkEnv * 0.28 * DEG_TO_RAD,
            -4.6 * DEG_TO_RAD,
            4.6 * DEG_TO_RAD,
          )
          const smoothHeadAngle = stepSpring(headTiltSpring, targetHeadAngle, 8.5, dt, 1.0)

          // Live2D Rig 2.0: 2.5D headTurnX & damped torsoTurnX follow-through
          const turnX = clamp(smoothLookX * 0.85 + Math.sin(breathClock * 0.55) * 0.22, -1, 1)
          const turnY = clamp(smoothLookY * 0.75, -1, 1)
          const headTurnX = turnX
          const torsoTurnX = clamp(stepSpring(torsoTurnXSpring, turnX * 0.72, 5.4, dt, 1.0), -1, 1)

          // Live2D Rig 2.0: Velocity-coupled secondary physics inertia chain (dampingRatio = 0.72 for silky bounce!)
          const targetHairLagX = clamp(-leanSpring.vel * 0.58 - headTiltSpring.vel * 0.44, -1.25, 1.25)
          const targetHairLagY = clamp(-hopSpring.vel * 0.9, -1.25, 1.25)
          const targetSkirtSway = clamp(
            -leanSpring.vel * 0.82 - headTiltSpring.vel * 0.24 + smoothLookX * 0.06,
            -1.25,
            1.25,
          )
          const hairLagX = clamp(stepSpring(hairLagXSpring, targetHairLagX, 9.2, dt, 0.72), -1.45, 1.45)
          const hairLagY = clamp(stepSpring(hairLagYSpring, targetHairLagY, 9.8, dt, 0.72), -1.45, 1.45)
          const skirtSway = clamp(stepSpring(skirtSwaySpring, targetSkirtSway, 7.6, dt, 0.72), -1.45, 1.45)

          // Smooth alpha-interpolated crossfade to optional winPoseAsset + luminous transition flash
          const targetWinPose = winPlane && (isWinMood || curMood === 'attack' || hypeActive) ? 1 : 0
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
              idleBounds,
              t,
              breathClock,
              dualBreath,
              breathLag,
              beatEnv,
              smoothHeadAngle,
              chestLiftFrac,
              smoothLookX,
              smoothLookY,
              headTurnX,
              torsoTurnX,
              turnY,
              smoothWaveGain,
              smoothWingFlare,
              hypeEnv,
              hairLagX,
              hairLagXSpring.vel,
              hairLagY,
              hairLagYSpring.vel,
              skirtSway,
              skirtSwaySpring.vel,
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
                winBounds,
                t,
                breathClock,
                dualBreath,
                breathLag,
                beatEnv,
                smoothHeadAngle,
                chestLiftFrac,
                smoothLookX,
                smoothLookY,
                headTurnX,
                torsoTurnX,
                turnY,
                smoothWaveGain,
                smoothWingFlare,
                hypeEnv,
                hairLagX,
                hairLagXSpring.vel,
                hairLagY,
                hairLagYSpring.vel,
                skirtSway,
                skirtSwaySpring.vel,
              )
            }
          }

          // Smooth spring-driven stage transform anchored on opaque character center/feet with head-top bounds guard
          const totalScaleMul = smoothScale * swapPop
          const hopPx = smoothHopFrac * stageH
          const leanPx = smoothLeanFrac * stageW
          const minHeadTopY = Math.max(2, stageH * 0.012)

          const idleLiveScale = baseFitScale * totalScaleMul
          const idlePopDx = texW * idleContentCenterX * baseFitScale * (totalScaleMul - 1)
          const idlePopDy = texH * idleContentBottom * baseFitScale * (totalScaleMul - 1)
          const rawIdlePlaneY = basePlaneY - idlePopDy - hopPx
          const rawIdleHeadTopY = rawIdlePlaneY + texH * idleBounds.minY * idleLiveScale
          const idleHeadGuardShift = rawIdleHeadTopY < minHeadTopY ? minHeadTopY - rawIdleHeadTopY : 0
          const finalIdlePlaneX = basePlaneX - idlePopDx + leanPx
          const finalIdlePlaneY = rawIdlePlaneY + idleHeadGuardShift
          plane.scale.set(idleLiveScale)
          plane.position.set(finalIdlePlaneX, finalIdlePlaneY)

          let finalWinPlaneX = winBasePlaneX
          let finalWinPlaneY = winBasePlaneY
          let winLiveScale = winFitScale * totalScaleMul
          if (winPlane) {
            const winCenterX = (winBounds.minX + winBounds.maxX) * 0.5
            const winBottom = winBounds.maxY
            winLiveScale = winFitScale * totalScaleMul
            const winPopDx = winTexW * winCenterX * winFitScale * (totalScaleMul - 1)
            const winPopDy = winTexH * winBottom * winFitScale * (totalScaleMul - 1)
            const rawWinPlaneY = winBasePlaneY - winPopDy - hopPx
            const rawWinHeadTopY = rawWinPlaneY + winTexH * winBounds.minY * winLiveScale
            const winHeadGuardShift = rawWinHeadTopY < minHeadTopY ? minHeadTopY - rawWinHeadTopY : 0
            finalWinPlaneX = winBasePlaneX - winPopDx + leanPx
            finalWinPlaneY = rawWinPlaneY + winHeadGuardShift
            winPlane.scale.set(winLiveScale)
            winPlane.position.set(finalWinPlaneX, finalWinPlaneY)
          }

          // Layered Feathered Studio Rim-Halo, Floor Glow Pedestal & Airy Starlight Bokeh
          const accentNum = accentNumRef.current
          const secondaryNum = secondaryNumRef.current
          const cx = stageW * 0.5 + leanPx * 0.45
          const cy = stageH * 0.54
          const minDim = Math.min(stageW, stageH)
          const useWinMetrics = showWinPlane && easedWinAlpha > 0.5
          const activeDrawW = useWinMetrics ? winVisDrawW : visDrawW
          const activeDrawH = useWinMetrics ? winVisDrawH : visDrawH
          const liveW = activeDrawW * totalScaleMul
          const liveH = activeDrawH * totalScaleMul
          const liveX = useWinMetrics
            ? finalWinPlaneX + winTexW * winBounds.minX * winLiveScale
            : finalIdlePlaneX + texW * idleBounds.minX * idleLiveScale
          const liveY = useWinMetrics
            ? finalWinPlaneY + winTexH * winBounds.minY * winLiveScale
            : finalIdlePlaneY + texH * idleBounds.minY * idleLiveScale
          const headAnchorX = liveX + liveW * 0.5 + smoothLookX * liveW * 0.015
          const headAnchorY = liveY + liveH * 0.2 + smoothLookY * liveH * 0.009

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

          // 1a. Rig 3.0: Dynamic Beat-Synced Studio Rim-Light Edge Sweep behind silhouette
          drawBeatSyncedStudioRimSheen(
            backFx,
            liveX,
            liveY,
            liveW,
            liveH,
            t,
            beatEnv,
            smoothLookX,
            interactionFlare,
            hypeEnv,
            curMood,
            accentNum,
            secondaryNum,
            compactCameo,
          )

          // 1b. Volumetric Studio God-Ray Fan behind mascot during tease/attack/celebrate/win/overdrive
          if (smoothGodRay > 0.015) {
            const rayLen = Math.min(stageW * 0.66, stageH * 0.58)
            drawVolumetricGodRays(
              backFx,
              cx,
              cy - stageH * 0.08,
              rayLen,
              t,
              smoothGodRay,
              isWinMood || isOverdrive ? GOLD_NUM : auraColor,
              secondaryNum,
              compactCameo,
              isOverdrive,
            )
          }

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

          // 6. Tease / Attack / Cut-In Surge charging aura rings & lightning arcs
          if (curMood === 'tease' || isCutInSurge) {
            const isAttack = curMood === 'attack'
            const ringCount = isCutInSurge ? 3 : 2
            for (let r = 0; r < ringCount; r += 1) {
              const cycle = (t * (isAttack || isOverdrive ? 2.1 : 1.35) + r / ringCount) % 1
              const radius = minDim * (0.16 + (1 - cycle) * 0.36)
              const alpha = Math.sin(cycle * Math.PI) * (isCutInSurge ? 0.62 : 0.42)
              backFx.circle(cx, cy, radius)
              backFx.stroke({
                color: r % 2 === 0 ? accentNum : GOLD_NUM,
                width: isCutInSurge ? 2.3 : 1.5,
                alpha,
              })
            }

            // Crisp twin energy/lightning surge arcs flanking the silhouette during cut-in surge
            if (isCutInSurge && !compactCameo) {
              const boltColor = isOverdrive ? GOLD_NUM : isAttack ? ELECTRIC_NUM : accentNum
              for (let side = -1; side <= 1; side += 2) {
                const segs = 5
                const startX = cx + side * activeDrawW * 0.42
                const startY = stageH * 0.86
                backFx.beginPath()
                backFx.moveTo(startX, startY)
                for (let k = 1; k <= segs; k += 1) {
                  const frac = k / segs
                  const jag = Math.sin(t * 18 + k * 2.7 + side * 1.4) * activeDrawW * 0.065
                  const bx = cx + side * activeDrawW * (0.44 - frac * 0.1) + jag
                  const by = stageH * (0.86 - frac * 0.7)
                  backFx.lineTo(bx, by)
                }
                backFx.stroke({
                  color: boltColor,
                  width: 2.0,
                  alpha: 0.42 + 0.22 * Math.sin(t * 11 + side),
                })
              }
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

          // 8. Win / Celebrate / Overdrive / Cut-In Surge: Graceful rising sakura petals, stars & golden sparkle motes
          if (isWinMood || isCutInSurge) {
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

          // 9. Diagonal Silk Specular Glint Sweep (masked cleanly to visible opaque character silhouette, low alpha 0.14–0.28)
          const glintAge = t - glintTriggeredAt
          const glintActive = glintAge >= 0 && glintAge < GLINT_SWEEP_DURATION_SEC

          if (glintActive) {
            const gp = clamp(glintAge / GLINT_SWEEP_DURATION_SEC, 0, 1)
            const gpEased = gp * gp * (3 - 2 * gp)
            const gEnv = Math.sin(gp * Math.PI)
            const peakA = clamp(glintPeakAlpha, 0.14, 0.28)
            const sweepT = -0.34 + gpEased * 1.68
            const slant = liveW * 0.34
            const bandW = Math.max(8, liveW * 0.135)
            const topCx = liveX + sweepT * liveW + slant
            const botCx = liveX + sweepT * liveW - slant
            const topY = liveY - liveH * 0.04
            const botY = liveY + liveH * 1.04

            glintMask.clear()
            // Clean anatomical silhouette clip mask (separate solid fills prevent any overlap hole)
            glintMask.ellipse(
              liveX + liveW * 0.5,
              liveY + liveH * 0.22,
              liveW * 0.34,
              liveH * 0.22,
            )
            glintMask.fill({ color: 0xffffff, alpha: 1 })
            glintMask.roundRect(
              liveX + liveW * 0.1,
              liveY + liveH * 0.18,
              liveW * 0.8,
              liveH * 0.8,
              Math.max(8, liveW * 0.32),
            )
            glintMask.fill({ color: 0xffffff, alpha: 1 })

            glintFx.visible = true
            glintFx.clear()

            // Outer feathered silk sheen ribbon
            const outerW = bandW * 1.7
            glintFx.poly([
              topCx - outerW,
              topY,
              topCx + outerW,
              topY,
              botCx + outerW,
              botY,
              botCx - outerW,
              botY,
            ])
            glintFx.fill({
              color: isWinMood || isOverdrive ? GOLD_NUM : secondaryNum,
              alpha: peakA * gEnv * 0.32,
            })

            // Core diagonal silk specular ribbon
            glintFx.poly([
              topCx - bandW,
              topY,
              topCx + bandW,
              topY,
              botCx + bandW,
              botY,
              botCx - bandW,
              botY,
            ])
            glintFx.fill({ color: CREAM_NUM, alpha: peakA * gEnv * 0.68 })

            // Crisp translucent highlight thread
            const threadW = bandW * 0.32
            const threadShift = bandW * 0.16
            glintFx.poly([
              topCx + threadShift - threadW,
              topY,
              topCx + threadShift + threadW,
              topY,
              botCx + threadShift + threadW,
              botY,
              botCx + threadShift - threadW,
              botY,
            ])
            glintFx.fill({ color: 0xffffff, alpha: peakA * gEnv * 0.92 })
          } else if (glintFx.visible) {
            glintFx.visible = false
            glintFx.clear()
          }

          // 10. Delicate Twinkling 4-Point Catchlight Stars around crown/wand/aura edges (face 100% unobstructed!)
          const catchlightCount = compactCameo ? 4 : CATCHLIGHT_ANCHORS.length
          const glintBoost = glintActive ? 0.22 * Math.sin((glintAge / GLINT_SWEEP_DURATION_SEC) * Math.PI) : 0
          const touchCatchlightBoost = touchPulseEnv * 0.52 + smoothHover * 0.18
          for (let c = 0; c < catchlightCount; c += 1) {
            const anchor = CATCHLIGHT_ANCHORS[c]
            const cxStar =
              liveX +
              anchor.ux * liveW +
              Math.sin(t * 1.1 + anchor.phase) * (compactCameo ? 1.5 : 3.2) +
              headTurnX * liveW * 0.01
            const cyStar =
              liveY +
              anchor.uy * liveH +
              Math.cos(t * 1.25 + anchor.phase) * (compactCameo ? 1.2 : 2.6)
            const wave = 0.5 + 0.5 * Math.sin(t * anchor.speed + anchor.phase)
            const sparkle = wave * wave * wave
            const blinkBoost = c < 2 ? microBlinkEnv * 0.36 : microBlinkEnv * 0.12
            const starAlpha = clamp(
              (0.14 + sparkle * 0.54 + blinkBoost + glintBoost + touchCatchlightBoost) *
                (isWinMood || isOverdrive ? 1.22 : 0.92),
              0,
              0.96,
            )
            if (starAlpha > 0.06) {
              const starR =
                (compactCameo ? 2.1 : 3.4) *
                anchor.scale *
                (0.68 + 0.45 * sparkle + blinkBoost * 0.35 + touchPulseEnv * 0.38)
              const starColor =
                c % 2 === 0 ? CREAM_NUM : isWinMood || isOverdrive ? GOLD_NUM : accentNum
              drawFourPointStar(frontFx, cxStar, cyStar, starR * 1.35, starColor, starAlpha * 0.32)
              drawFourPointStar(frontFx, cxStar, cyStar, starR, 0xffffff, starAlpha * 0.92)
            }
          }

          // 11. Tap-to-Hype clean radial spark burst + soft expanding halo ring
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

          // 12. Live2D Rig 3.0 Layer A: 2.5D Depth-Layered Floating Elemental Particles + Parallax Magic Dust
          //     Disabled when motionDisabled or (compactCameo && perf.resolvedTier === 'lite'); scaled by perf.particleScale.
          const allowDepthParticles = !motionDisabled && !(compactCameo && perf.resolvedTier === 'lite')
          if (allowDepthParticles) {
            drawParallaxDepthMotes(
              backFx,
              frontFx,
              stageW,
              stageH,
              t,
              smoothLookX,
              smoothLookY,
              smoothAura,
              accentNum,
              secondaryNum,
              isWinMood,
              isOverdrive,
              compactCameo,
              perf.particleScale,
            )
            drawElementalDepthParticles(
              backFx,
              frontFx,
              stageW,
              stageH,
              liveX,
              liveY,
              liveW,
              liveH,
              t,
              smoothLookX,
              smoothLookY,
              smoothAura,
              beatEnv,
              accentNum,
              secondaryNum,
              isWinMood,
              isOverdrive,
              compactCameo,
              perf.particleScale,
            )
          }

          // 13. Live2D Rig 2.5 Layer B: Wand / Weapon Charge Emitter (12 orbital motes + pulsing core aura)
          if (smoothChargeEmitter > 0.02) {
            const wandX = clamp(
              liveX + liveW * 0.78 + headTurnX * liveW * 0.014,
              stageW * 0.14,
              stageW * 0.91,
            )
            const wandY = clamp(
              liveY + liveH * 0.28 - dualBreath * liveH * 0.008,
              stageH * 0.12,
              stageH * 0.62,
            )
            const chargeBaseRadius = clamp(
              minDim * (compactCameo ? 0.145 : 0.135),
              14,
              compactCameo ? 24 : 34,
            )
            drawWandChargeEmitter(
              backFx,
              frontFx,
              wandX,
              wandY,
              chargeBaseRadius,
              t,
              smoothChargeEmitter,
              accentNum,
              secondaryNum,
              curMood === 'attack',
              isOverdrive,
              compactCameo,
            )
          }

          // 14. Live2D Rig 2.5 Layer C: Subtle ~3.8s Organic Eye-Area Catchlight Gleam Pulse + Blink-Open/Excitement Crown Glints
          drawEyeCatchlightBlinkShimmer(
            frontFx,
            liveX,
            liveY,
            liveW,
            liveH,
            headTurnX,
            turnY,
            smoothHeadAngle,
            microBlinkEnv,
            blinkOpenSparkle,
            excitementGlow,
            isWinMood || isOverdrive ? GOLD_NUM : accentNum,
            compactCameo,
          )

          // 15. Live2D Rig 2.5 Layer D: Floating Anime Emote Burst Reactions (~1.1s upper crown/shoulder drift)
          for (let i = activeEmotes.length - 1; i >= 0; i -= 1) {
            const em = activeEmotes[i]
            const age = t - em.bornAt
            if (age < 0) continue
            if (age >= em.lifetime) {
              activeEmotes.splice(i, 1)
              continue
            }
            const progress = clamp(age / em.lifetime, 0, 1)
            const popIn =
              progress < 0.18
                ? smoothstep(0, 0.18, progress) * 1.16
                : progress < 0.34
                  ? 1.16 - 0.16 * smoothstep(0.18, 0.34, progress)
                  : 1.0
            const fadeOut = 1 - smoothstep(0.64, 1.0, progress)
            const alpha = clamp(smoothstep(0, 0.1, progress) * fadeOut, 0, 0.96)
            if (alpha <= 0.015) continue

            const easeRise = 1 - Math.pow(1 - progress, 1.9)
            const baseX = liveX + em.uAnchor * liveW + em.driftX * easeRise
            const swayX = Math.sin(age * em.swayFreq + em.swayPhase) * (compactCameo ? 3.2 : 5.5)
            const ex = clamp(baseX + swayX, stageW * 0.07, stageW * 0.93)
            const ey = clamp(liveY + em.vAnchor * liveH - em.driftY * easeRise, stageH * 0.04, stageH * 0.85)
            const er = (compactCameo ? 6.2 : 9.4) * em.scale * popIn

            if (em.kind === 'sparkle-burst') {
              drawEmoteSparkleBurst(frontFx, ex, ey, er, em.color, em.secondaryColor, alpha, t * 1.9 + em.swayPhase)
            } else if (em.kind === 'lightning-chevron') {
              drawEmoteLightningChevron(frontFx, ex, ey, er, em.color, em.secondaryColor, alpha, em.side)
            } else if (em.kind === 'crown-crest') {
              drawEmoteCrownCrest(frontFx, ex, ey, er, em.color, em.secondaryColor, alpha)
            } else {
              drawEmoteFlameWisp(frontFx, ex, ey, er, em.color, em.secondaryColor, alpha, t * 7.2 + em.swayPhase)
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
        if (glintFxNode) {
          glintFxNode.mask = null
          glintFxNode = null
        }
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

  const handleInteractiveHype = () => {
    if (!interactiveHype) return
    setInternalHypeSeq((prev) => prev + 1)
  }

  const interactiveWrapperProps = interactiveHype
    ? {
        role: 'button' as const,
        tabIndex: 0,
        onClick: handleInteractiveHype,
        onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            handleInteractiveHype()
          }
        },
      }
    : {}

  if (hardFallback) {
    return (
      <div
        data-live2d-mascot="css-fallback"
        data-live2d-rig="3.0"
        data-live2d-mood={mood}
        data-live2d-streak={streakTier}
        {...interactiveWrapperProps}
        className={`relative h-full w-full overflow-visible ${interactiveHype ? 'cursor-pointer' : ''} ${className}`}
      >
        {renderFallbackStage(false)}
      </div>
    )
  }

  return (
    <div
      data-live2d-mascot={useFallback ? 'css-fallback' : 'pixi-mesh'}
      data-live2d-rig="3.0"
      data-live2d-mood={mood}
      data-live2d-streak={streakTier}
      {...interactiveWrapperProps}
      className={`relative h-full w-full overflow-visible ${interactiveHype ? 'cursor-pointer' : ''} ${className}`}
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
          transition: 'opacity 140ms ease-out',
        }}
      />
    </div>
  )
}
