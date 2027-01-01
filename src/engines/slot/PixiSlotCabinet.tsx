import { Application, Assets, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { playSound } from '../../core/audio'
import {
  getSlotTemplate,
  type SlotAtmosphere,
  type SlotCabinetTheme,
  type SlotTemplateId,
} from './slotTemplates'
import {
  spinSlot,
  type HoldAndWinCoin,
  type HoldAndWinState,
  type RoamingWild,
  type SlotEvaluation,
  type SpinSlotOptions,
} from './slotMath'

export type SlotSpinSpeed = 'normal' | 'turbo' | 'instant'

export interface PixiSlotCabinetHandle {
  spin: (speed?: SlotSpinSpeed, options?: SpinSlotOptions) => void
  slamStop: () => void
}

export interface PixiSlotCabinetProps {
  templateId?: SlotTemplateId | string
  stake?: number
  spinSpeed?: SlotSpinSpeed
  freeSpins?: number
  globalMultiplier?: number
  holdAndWinState?: HoldAndWinState | null
  bookSpecialSymbolId?: string | null
  activeSpots?: Record<string, number> | null
  collectorTrailStep?: number
  globalOrbMultiplier?: number
  roamingWilds?: RoamingWild[] | null
  onSpinComplete?: (result: SlotEvaluation) => void
  className?: string
  ariaLabel?: string
}

type CellView = {
  container: Container
  panel: Graphics
  mask: Graphics
  label: Text
  coinContainer: Container
  coinBg: Graphics
  coinFlash: Graphics
  coinText: Text
  art: Sprite
  assetPath?: string
}

type BurstParticle = {
  gfx: Graphics
  vx: number
  vy: number
  life: number
  maxLife: number
  gravity: number
  isCoin?: boolean
  spinPhase?: number
  spinSpeed?: number
}

type AmbientParticle = {
  gfx: Graphics
  x: number
  y: number
  vx: number
  vy: number
  size: number
  phase: number
  speed: number
  baseAlpha: number
}

type FlyingMultiplierOrb = {
  container: Container
  p0x: number
  p0y: number
  p1x: number
  p1y: number
  p2x: number
  p2y: number
  delay: number
  duration: number
  age: number
  trailTimer: number
  value: number
}

type CascadeVisualState = {
  pulseCells: Set<string>
  pulseScale: number
  pulseAlpha: number
  dropOffsets: Map<string, number>
}

type SpinState = {
  result: SlotEvaluation
  elapsed: number
  speed: SlotSpinSpeed
  stopped: boolean[]
  stopTimes: number[]
  slammed: boolean
  lastCycle: number[]
  anticipationPlayedCols: Set<number>
  scatterSoundCols: Set<number>
  scatterSoundCount: number
  allStoppedAt: number | null
  postStopElapsed: number
  cascadeBurstPlayed: Set<number>
  cascadeBadgeStep: number
  cascadeBadgeAnim: number
  cascadeBadgeMult: number
  duelSlamPlayed: boolean
  collectPlayed: boolean
  winLinePlayed: boolean
  signatureSfxPlayed: boolean
  coinFountainSpawned: boolean
  orbsSpawnedSteps: Set<number>
  hasFlyingOrbs: boolean
  settleTime: number
}

type QueuedSpin = {
  speed?: SlotSpinSpeed
  options?: SpinSlotOptions
}

type CabinetCornerStyle =
  | 'rivet'
  | 'dock'
  | 'saloon'
  | 'column'
  | 'equalizer'
  | 'chevron'
  | 'marquee'
  | 'cyber'
  | 'flame'
  | 'gothic'
  | 'hazard'
  | 'arcade'
  | 'torii'
  | 'forge'
  | 'candy'
  | 'arcane'

type CabinetThemeSpec = {
  backdropGradient: string
  vignette: string
  bezelColor: number
  trimColor: number
  innerAccent: number
  cornerStyle: CabinetCornerStyle
}

const CABINET_THEME_STYLES: Record<SlotCabinetTheme, CabinetThemeSpec> = {
  'vault-steel': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #1e334b 0%, #0d1624 58%, #060a12 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 45%, rgba(4, 8, 16, 0.82) 100%)',
    bezelColor: 0x1d2b3d,
    trimColor: 0xf5c84b,
    innerAccent: 0x94a3b8,
    cornerStyle: 'rivet',
  },
  'bayou-dock': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #164038 0%, #0b201c 58%, #050f0d 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 45%, rgba(4, 16, 13, 0.84) 100%)',
    bezelColor: 0x1c352f,
    trimColor: 0x65e0b0,
    innerAccent: 0xffd24d,
    cornerStyle: 'dock',
  },
  'western-saloon': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #4a2a19 0%, #24130b 58%, #0e0704 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(16, 8, 4, 0.86) 100%)',
    bezelColor: 0x3b2214,
    trimColor: 0xf6a141,
    innerAccent: 0xffe3a1,
    cornerStyle: 'saloon',
  },
  'olympus-marble': {
    backdropGradient: 'radial-gradient(ellipse at 50% 20%, #2a3a54 0%, #141c2c 55%, #070b14 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 46%, rgba(6, 10, 20, 0.82) 100%)',
    bezelColor: 0x263142,
    trimColor: 0xfbcd5b,
    innerAccent: 0x9dd7ff,
    cornerStyle: 'column',
  },
  'rock-equalizer': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #3a154b 0%, #190c26 56%, #090512 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 45%, rgba(10, 4, 18, 0.84) 100%)',
    bezelColor: 0x2a1238,
    trimColor: 0xff5fb7,
    innerAccent: 0x4cc9f0,
    cornerStyle: 'equalizer',
  },
  'egypt-sandstone': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #4a3019 0%, #23160c 58%, #0e0905 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(14, 9, 4, 0.85) 100%)',
    bezelColor: 0x362417,
    trimColor: 0xffcf5a,
    innerAccent: 0x55d79b,
    cornerStyle: 'chevron',
  },
  'vegas-chrome': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #4b182d 0%, #230c18 58%, #0d050a 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(14, 4, 10, 0.84) 100%)',
    bezelColor: 0x331624,
    trimColor: 0xffd166,
    innerAccent: 0xff6b6b,
    cornerStyle: 'marquee',
  },
  'cyber-katana': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #113452 0%, #091a2d 56%, #040b14 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 45%, rgba(3, 9, 18, 0.84) 100%)',
    bezelColor: 0x10253a,
    trimColor: 0x4cc9f0,
    innerAccent: 0x9ce8ff,
    cornerStyle: 'cyber',
  },
  'phoenix-flame': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #521f0e 0%, #280d06 58%, #100503 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(16, 4, 2, 0.85) 100%)',
    bezelColor: 0x3a170c,
    trimColor: 0xff6b3a,
    innerAccent: 0xffbd54,
    cornerStyle: 'flame',
  },
  'gothic-manor': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #311d4d 0%, #170d26 58%, #090512 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(8, 4, 16, 0.86) 100%)',
    bezelColor: 0x241738,
    trimColor: 0xa47cff,
    innerAccent: 0xe28aff,
    cornerStyle: 'gothic',
  },
  'iron-arena': {
    backdropGradient: 'radial-gradient(ellipse at 50% 25%, #442b20 0%, #20130e 58%, #0c0705 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(12, 7, 5, 0.86) 100%)',
    bezelColor: 0x31231c,
    trimColor: 0xff7b3a,
    innerAccent: 0xffbb62,
    cornerStyle: 'hazard',
  },
  'arcade-coop': {
    backdropGradient: 'radial-gradient(ellipse at 50% 24%, #4a341b 0%, #24190d 58%, #0e0a05 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 45%, rgba(14, 9, 4, 0.82) 100%)',
    bezelColor: 0x382817,
    trimColor: 0xffd166,
    innerAccent: 0xff9d4d,
    cornerStyle: 'arcade',
  },
  'dojo-torii': {
    backdropGradient: 'radial-gradient(ellipse at 50% 24%, #471d3c 0%, #210e20 58%, #0c050d 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(12, 5, 13, 0.84) 100%)',
    bezelColor: 0x34172f,
    trimColor: 0xff8db4,
    innerAccent: 0xd59bff,
    cornerStyle: 'torii',
  },
  'forge-ember': {
    backdropGradient: 'radial-gradient(ellipse at 50% 24%, #4b2314 0%, #23100a 58%, #0e0604 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(14, 5, 3, 0.85) 100%)',
    bezelColor: 0x341b13,
    trimColor: 0xffae44,
    innerAccent: 0xff633b,
    cornerStyle: 'forge',
  },
  'candy-cloud': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #471d4d 0%, #230f2b 58%, #0e0614 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 46%, rgba(14, 6, 20, 0.80) 100%)',
    bezelColor: 0x36193f,
    trimColor: 0xff66c4,
    innerAccent: 0x65e7ff,
    cornerStyle: 'candy',
  },
  'arcane-tome': {
    backdropGradient: 'radial-gradient(ellipse at 50% 22%, #311a54 0%, #160c29 58%, #080412 100%)',
    vignette: 'radial-gradient(circle at 50% 50%, transparent 44%, rgba(8, 4, 18, 0.85) 100%)',
    bezelColor: 0x24153d,
    trimColor: 0xc084fc,
    innerAccent: 0xf5d0fe,
    cornerStyle: 'arcane',
  },
}

const speedDurations: Record<SlotSpinSpeed, number> = { normal: 1.75, turbo: 0.72, instant: 0 }
const panelBg = 0x0e1524
const MULTIPLIER_ORB_VALUES = [2, 5, 10, 25, 50] as const
const VEGAS_WHEEL_WEDGES = [2, 3, 5, 8, 10, 15, 25] as const
const AMBIENT_COUNT = 28
const symbolColor = (index: number) => [0xf5c451, 0x63d7c4, 0xf59e0b, 0x93c5fd, 0xc4b5fd, 0xfda4af][index % 6]

function hexColor(color: number): string {
  return `#${Math.max(0, Math.min(0xffffff, Math.floor(color))).toString(16).padStart(6, '0')}`
}

function parseHexToNum(hex: string, fallback: number): number {
  const clean = hex.replace('#', '')
  const parsed = Number.parseInt(clean, 16)
  return Number.isFinite(parsed) ? parsed : fallback
}

function deterministicUnit(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return s - Math.floor(s)
}

function getColumnHeights(result: SlotEvaluation): number[] {
  return (result as SlotEvaluation & { columnHeights?: number[] }).columnHeights ?? result.reelHeights
}

/** Cubic-out with subtle overshoot bounce (~4.5%) for cascade avalanche drops. */
function easeOutBackSubtle(t: number): number {
  const u = Math.max(0, Math.min(1, t))
  const c1 = 1.15
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2)
}

function computeCascadeDropMap(
  prevWinningCells: Array<[number, number]>,
  heights: number[],
  reels: number,
  defaultRows: number,
  getColCellH: (col: number, h: number[]) => number,
  gap: number,
): Map<string, number> {
  const removed = new Set(prevWinningCells.map(([c, r]) => `${c}:${r}`))
  const drops = new Map<string, number>()

  for (let col = 0; col < reels; col += 1) {
    const activeH = heights[col] ?? defaultRows
    const dynH = getColCellH(col, heights)
    const rowStride = dynH + gap
    const survivors: number[] = []
    for (let row = 0; row < activeH; row += 1) {
      if (!removed.has(`${col}:${row}`)) survivors.push(row)
    }
    const missing = activeH - survivors.length
    if (missing <= 0) continue

    for (let newRow = 0; newRow < activeH; newRow += 1) {
      if (newRow < missing) {
        drops.set(`${col}:${newRow}`, (missing + 0.65) * rowStride)
      } else {
        const oldRow = survivors[newRow - missing]
        const fallRows = newRow - oldRow
        if (fallRows > 0) {
          drops.set(`${col}:${newRow}`, fallRows * rowStride)
        }
      }
    }
  }
  return drops
}

function createProceduralRankTexture(label: string, atm: SlotAtmosphere): Texture {
  if (typeof document === 'undefined') return Texture.WHITE
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return Texture.WHITE

  const rimHex = hexColor(atm.rim)
  const glowHex = hexColor(atm.glow)
  const hiHex = hexColor(atm.highlight)
  const deepHex = hexColor(atm.surfaceDeep)

  ctx.clearRect(0, 0, size, size)

  const aura = ctx.createRadialGradient(128, 128, 18, 128, 128, 114)
  aura.addColorStop(0, `${glowHex}55`)
  aura.addColorStop(0.65, `${rimHex}1a`)
  aura.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = aura
  ctx.beginPath()
  ctx.arc(128, 128, 114, 0, Math.PI * 2)
  ctx.fill()

  const r = 30
  const pad = 26
  const w = size - pad * 2
  const h = size - pad * 2
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(pad, pad, w, h, r)
  const plateGrad = ctx.createLinearGradient(0, pad, 0, size - pad)
  plateGrad.addColorStop(0, '#243247')
  plateGrad.addColorStop(0.5, deepHex)
  plateGrad.addColorStop(1, '#080e17')
  ctx.fillStyle = plateGrad
  ctx.fill()

  const borderGrad = ctx.createLinearGradient(pad, pad, size - pad, size - pad)
  borderGrad.addColorStop(0, hiHex)
  borderGrad.addColorStop(0.45, rimHex)
  borderGrad.addColorStop(1, glowHex)
  ctx.lineWidth = 7
  ctx.strokeStyle = borderGrad
  ctx.stroke()

  ctx.beginPath()
  ctx.roundRect(pad + 10, pad + 10, w - 20, h - 20, r - 8)
  ctx.lineWidth = 2
  ctx.strokeStyle = `${hiHex}66`
  ctx.stroke()

  const rivetInset = pad + 20
  for (const [rx, ry] of [
    [rivetInset, rivetInset],
    [size - rivetInset, rivetInset],
    [rivetInset, size - rivetInset],
    [size - rivetInset, size - rivetInset],
  ]) {
    ctx.beginPath()
    ctx.arc(rx, ry, 5, 0, Math.PI * 2)
    ctx.fillStyle = rimHex
    ctx.fill()
    ctx.beginPath()
    ctx.arc(rx - 1.5, ry - 1.5, 1.8, 0, Math.PI * 2)
    ctx.fillStyle = hiHex
    ctx.fill()
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '900 124px "Arial Black", Impact, Arial, sans-serif'

  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)'
  ctx.shadowBlur = 16
  ctx.shadowOffsetY = 8
  ctx.lineJoin = 'round'
  ctx.lineWidth = 14
  ctx.strokeStyle = '#120d06'
  ctx.strokeText(label, 126, 134, 178)
  ctx.restore()

  ctx.lineJoin = 'round'
  ctx.lineWidth = 6
  ctx.strokeStyle = rimHex
  ctx.strokeText(label, 126, 134, 178)

  const textGrad = ctx.createLinearGradient(0, 68, 0, 194)
  textGrad.addColorStop(0, '#ffffff')
  textGrad.addColorStop(0.22, hiHex)
  textGrad.addColorStop(0.55, rimHex)
  textGrad.addColorStop(0.82, glowHex)
  textGrad.addColorStop(1, hiHex)
  ctx.fillStyle = textGrad
  ctx.fillText(label, 126, 134, 178)

  ctx.save()
  ctx.beginPath()
  ctx.rect(pad + 12, pad + 12, w - 24, h * 0.42)
  ctx.clip()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
  ctx.fillText(label, 126, 131, 178)
  ctx.restore()
  ctx.restore()

  return Texture.from(canvas)
}

function drawCell(
  view: CellView,
  color: number,
  highlighted: boolean,
  width: number,
  height: number,
  rimColor: number,
  expandedWild = false,
  cascadeGlow = false,
) {
  view.panel.clear()
  view.panel.roundRect(0, 0, width, height, 10)
  view.panel.fill({
    color: cascadeGlow ? 0x3a2c0c : expandedWild ? 0x2d2109 : highlighted ? 0x29210d : panelBg,
    alpha: cascadeGlow || expandedWild ? 0.96 : highlighted ? 0.94 : 0.84,
  })
  view.panel.stroke({
    color: cascadeGlow ? 0xfff3b0 : expandedWild || highlighted ? rimColor : 0x2a3750,
    width: cascadeGlow ? 3.2 : expandedWild ? 2.6 : highlighted ? 2.4 : 1,
    alpha: cascadeGlow ? 1 : 0.9,
  })
  view.mask.clear()
  view.mask.roundRect(2, 2, Math.max(4, width - 4), Math.max(4, height - 4), 8)
  view.mask.fill(0xffffff)
  view.label.style.fill = color
  view.label.style.fontSize = Math.min(26, Math.max(11, height * 0.3))
}

function createCell(width: number, height: number, rimColor: number): CellView {
  const container = new Container()
  const panelGraphic = new Graphics()
  const maskGraphic = new Graphics()
  const art = new Sprite(Texture.WHITE)
  art.anchor.set(0.5)
  art.visible = false
  art.alpha = 0
  art.mask = maskGraphic

  const label = new Text({
    text: '',
    style: new TextStyle({
      fontFamily: 'Arial, sans-serif',
      fontSize: Math.min(26, Math.max(11, height * 0.3)),
      fontWeight: '700',
      fill: 0xffffff,
      align: 'center',
    }),
  })
  label.anchor.set(0.5)
  label.visible = false

  const coinContainer = new Container()
  coinContainer.visible = false
  const coinBg = new Graphics()
  const coinFlash = new Graphics()
  const coinText = new Text({
    text: '',
    style: new TextStyle({
      fontFamily: '"Arial Black", Arial, sans-serif',
      fontSize: 11,
      fontWeight: '900',
      fill: 0x1a0f00,
      align: 'center',
    }),
  })
  coinText.anchor.set(0.5)
  coinContainer.addChild(coinBg, coinText, coinFlash)

  container.addChild(panelGraphic, maskGraphic, art, label, coinContainer)
  const view: CellView = {
    container,
    panel: panelGraphic,
    mask: maskGraphic,
    label,
    coinContainer,
    coinBg,
    coinFlash,
    coinText,
    art,
  }
  drawCell(view, 0xffffff, false, width, height, rimColor)
  art.position.set(width / 2, height / 2)
  label.position.set(width / 2, height / 2)
  container.pivot.set(width / 2, height / 2)
  return view
}

function coinStyleForModifier(modifier?: HoldAndWinCoin['modifier']): {
  outer: number
  inner: number
  rim: number
  textColor: number
  tag: string
} {
  switch (modifier) {
    case 'collector':
      return { outer: 0x34d399, inner: 0x059669, rim: 0xd1fae5, textColor: 0x022c22, tag: 'COL ' }
    case 'doubler':
      return { outer: 0xc084fc, inner: 0x7e22ce, rim: 0xf3e8ff, textColor: 0xffffff, tag: '×2 ' }
    case 'payer':
      return { outer: 0x38bdf8, inner: 0x0284c7, rim: 0xe0f2fe, textColor: 0x082f49, tag: '+' }
    case 'mini':
      return { outer: 0x60a5fa, inner: 0x1d4ed8, rim: 0xdbeafe, textColor: 0xffffff, tag: 'MINI ' }
    case 'minor':
      return { outer: 0xa78bfa, inner: 0x5b21b6, rim: 0xede9fe, textColor: 0xffffff, tag: 'MIN ' }
    case 'major':
      return { outer: 0xfb7185, inner: 0xbe123c, rim: 0xffe4e6, textColor: 0xffffff, tag: 'MAJ ' }
    case 'grand':
      return { outer: 0xfef08a, inner: 0xd97706, rim: 0xffffff, textColor: 0x1c0f00, tag: 'GRAND ' }
    default:
      return { outer: 0xf5c84b, inner: 0xd99b1e, rim: 0xfff5c2, textColor: 0x1a0f00, tag: '' }
  }
}

function drawStickyCoinMedallion(
  cell: CellView,
  value: number,
  cellW: number,
  cellH: number,
  lockProgress: number,
  modifier?: HoldAndWinCoin['modifier'],
) {
  const radius = Math.min(24, Math.max(14, Math.min(cellW, cellH) * 0.27))
  const cx = cellW / 2
  const cy = Math.max(radius + 3, cellH - radius - 4)
  const palette = coinStyleForModifier(modifier)

  cell.coinContainer.visible = true
  cell.coinContainer.position.set(cx, cy)

  const popScale = lockProgress < 1 ? 1 + Math.sin(lockProgress * Math.PI) * 0.28 : 1
  cell.coinContainer.scale.set(popScale)

  cell.coinBg.clear()
  cell.coinBg.circle(0, 1.5, radius + 2.5)
  cell.coinBg.fill({ color: 0x05080f, alpha: 0.78 })

  cell.coinBg.circle(0, 0, radius)
  cell.coinBg.fill({ color: palette.outer, alpha: 0.99 })
  cell.coinBg.stroke({ color: palette.rim, width: 1.9, alpha: 0.96 })

  cell.coinBg.circle(0, 0, Math.max(4, radius - 3))
  cell.coinBg.fill({ color: palette.inner, alpha: 0.98 })
  cell.coinBg.stroke({ color: 0x090d16, width: 1.1, alpha: 0.55 })

  cell.coinBg.ellipse(0, -radius * 0.34, radius * 0.56, radius * 0.24)
  cell.coinBg.fill({ color: 0xffffff, alpha: 0.38 })

  cell.coinText.text = modifier === 'grand' ? 'GRAND' : `${palette.tag}${value}×`
  cell.coinText.style.fill = palette.textColor
  cell.coinText.style.fontSize = cell.coinText.text.length > 5 ? 8.5 : radius >= 18 ? 11 : 9.5
  cell.coinText.position.set(0, 0.5)

  cell.coinFlash.clear()
  if (lockProgress < 1) {
    const flashAlpha = Math.max(0, 1 - lockProgress)
    cell.coinFlash.circle(0, 0, radius + lockProgress * radius * 0.95)
    cell.coinFlash.stroke({ color: palette.rim, width: 2.6 * flashAlpha + 0.5, alpha: flashAlpha * 0.92 })
    cell.coinFlash.circle(0, 0, radius)
    cell.coinFlash.fill({ color: 0xffffff, alpha: flashAlpha * 0.5 })
  }
}

function drawThemedCabinetBezel(
  g: Graphics,
  spec: CabinetThemeSpec,
  width: number,
  height: number,
  frameX: number,
  frameY: number,
  frameW: number,
  frameH: number,
) {
  g.clear()
  // Outer translucent cabinet housing bezel so widescreen backdrop peeks around edges
  g.roundRect(4, 4, width - 8, height - 8, 16)
  g.fill({ color: spec.bezelColor, alpha: 0.42 })
  g.stroke({ color: spec.trimColor, width: 2.2, alpha: 0.82 })

  // Inner metallic hairline
  g.roundRect(8, 8, width - 16, height - 16, 13)
  g.stroke({ color: spec.innerAccent, width: 1, alpha: 0.36 })

  const cs = spec.cornerStyle
  const corners: Array<[number, number, number, number]> = [
    [14, 14, 1, 1],
    [width - 14, 14, -1, 1],
    [14, height - 14, 1, -1],
    [width - 14, height - 14, -1, -1],
  ]

  if (cs === 'rivet' || cs === 'forge' || cs === 'dock') {
    for (const [cx, cy] of corners) {
      g.circle(cx, cy, 4.2)
      g.fill({ color: spec.trimColor, alpha: 0.9 })
      g.circle(cx - 1, cy - 1, 1.5)
      g.fill({ color: 0xffffff, alpha: 0.7 })
    }
  } else if (cs === 'cyber' || cs === 'hazard') {
    for (const [cx, cy, dx, dy] of corners) {
      g.moveTo(cx, cy + dy * 14)
      g.lineTo(cx, cy)
      g.lineTo(cx + dx * 18, cy)
      g.stroke({ color: spec.trimColor, width: 2.6, alpha: 0.95 })
    }
  } else if (cs === 'column') {
    // Classical fluted marble-gold columns flanking the reel bay
    const colW = Math.max(4, Math.min(10, frameX - 10))
    if (colW >= 4) {
      g.roundRect(frameX - colW - 4, frameY + 2, colW, frameH - 4, 3)
      g.fill({ color: spec.innerAccent, alpha: 0.28 })
      g.stroke({ color: spec.trimColor, width: 1.2, alpha: 0.75 })
      g.roundRect(frameX + frameW + 4, frameY + 2, colW, frameH - 4, 3)
      g.fill({ color: spec.innerAccent, alpha: 0.28 })
      g.stroke({ color: spec.trimColor, width: 1.2, alpha: 0.75 })
    }
  } else if (cs === 'marquee') {
    // Vegas marquee chase bulbs along top and bottom border
    const bulbCount = Math.max(8, Math.floor((width - 40) / 36))
    for (let i = 0; i <= bulbCount; i += 1) {
      const bx = 20 + (i / bulbCount) * (width - 40)
      g.circle(bx, 6, 2.2)
      g.fill({ color: i % 2 === 0 ? spec.trimColor : spec.innerAccent, alpha: 0.92 })
      g.circle(bx, height - 6, 2.2)
      g.fill({ color: i % 2 === 0 ? spec.innerAccent : spec.trimColor, alpha: 0.85 })
    }
  } else if (cs === 'torii') {
    // Torii crimson-pink roof bar across top
    g.roundRect(10, 3, width - 20, 4.5, 2)
    g.fill({ color: spec.trimColor, alpha: 0.85 })
    for (const [cx, cy] of corners) {
      g.rect(cx - 3, cy - 3, 6, 6)
      g.stroke({ color: spec.innerAccent, width: 1.5, alpha: 0.85 })
    }
  } else if (cs === 'gothic' || cs === 'arcane') {
    // Pointed diamond arcane corner seals
    for (const [cx, cy] of corners) {
      g.poly([cx, cy - 6, cx + 6, cy, cx, cy + 6, cx - 6, cy])
      g.fill({ color: spec.trimColor, alpha: 0.78 })
      g.stroke({ color: spec.innerAccent, width: 1.2, alpha: 0.9 })
    }
  } else {
    // Saloon, equalizer, chevron, flame, arcade, candy decorative corner pips
    for (const [cx, cy, dx, dy] of corners) {
      g.circle(cx, cy, 3.5)
      g.fill({ color: spec.trimColor, alpha: 0.88 })
      g.moveTo(cx + dx * 6, cy)
      g.lineTo(cx + dx * 16, cy)
      g.moveTo(cx, cy + dy * 6)
      g.lineTo(cx, cy + dy * 14)
      g.stroke({ color: spec.innerAccent, width: 1.4, alpha: 0.65 })
    }
  }
}

function spotHeatPalette(mult: number): { bg: number; stroke: number; text: number } {
  if (mult >= 64) return { bg: 0xbe123c, stroke: 0xfef08a, text: 0xffffff }
  if (mult >= 16) return { bg: 0x9333ea, stroke: 0xf5d0fe, text: 0xffffff }
  if (mult >= 8) return { bg: 0xd97706, stroke: 0xfef08a, text: 0x1a0f00 }
  if (mult >= 4) return { bg: 0xec4899, stroke: 0xfbcfe8, text: 0xffffff }
  return { bg: 0x0284c7, stroke: 0xbae6fd, text: 0xffffff }
}

export const PixiSlotCabinet = forwardRef<PixiSlotCabinetHandle, PixiSlotCabinetProps>(function PixiSlotCabinet({
  templateId = 'vault-rush',
  stake = 1,
  spinSpeed = 'normal',
  freeSpins = 0,
  globalMultiplier = 1,
  holdAndWinState = null,
  bookSpecialSymbolId = null,
  activeSpots = null,
  collectorTrailStep = 0,
  globalOrbMultiplier = 0,
  roamingWilds = null,
  onSpinComplete,
  className,
  ariaLabel = 'Pixi slot cabinet',
}, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const readyRef = useRef(false)
  const queuedSpinRef = useRef<QueuedSpin | null>(null)
  const spinRef = useRef<SpinState | null>(null)
  const onCompleteRef = useRef(onSpinComplete)
  const stakeRef = useRef(stake)
  const speedRef = useRef<SlotSpinSpeed>(spinSpeed)
  const freeSpinsRef = useRef(freeSpins)
  const globalMultRef = useRef(globalMultiplier)
  const holdAndWinPropRef = useRef<HoldAndWinState | null>(holdAndWinState)
  const bookSpecialPropRef = useRef<string | null>(bookSpecialSymbolId)
  const activeSpotsPropRef = useRef<Record<string, number> | null>(activeSpots)
  const trailStepPropRef = useRef<number>(collectorTrailStep)
  const globalOrbPropRef = useRef<number>(globalOrbMultiplier)
  const roamingWildsPropRef = useRef<RoamingWild[] | null>(roamingWilds)

  const [texturesReady, setTexturesReady] = useState(false)
  const [backdropLoaded, setBackdropLoaded] = useState(false)
  const [backdropFailed, setBackdropFailed] = useState(false)
  const template = getSlotTemplate(templateId)
  const themeSpec = CABINET_THEME_STYLES[template.cabinetTheme] ?? CABINET_THEME_STYLES['vault-steel']
  const backdropUrl = `/assets/games/slots/backdrops/${template.id}.webp`

  useEffect(() => {
    setBackdropLoaded(false)
    setBackdropFailed(false)
  }, [backdropUrl])

  useEffect(() => { onCompleteRef.current = onSpinComplete }, [onSpinComplete])
  useEffect(() => { stakeRef.current = stake }, [stake])
  useEffect(() => { speedRef.current = spinSpeed }, [spinSpeed])
  useEffect(() => { freeSpinsRef.current = freeSpins }, [freeSpins])
  useEffect(() => { globalMultRef.current = globalMultiplier }, [globalMultiplier])
  useEffect(() => { holdAndWinPropRef.current = holdAndWinState }, [holdAndWinState])
  useEffect(() => { bookSpecialPropRef.current = bookSpecialSymbolId }, [bookSpecialSymbolId])
  useEffect(() => { activeSpotsPropRef.current = activeSpots }, [activeSpots])
  useEffect(() => { trailStepPropRef.current = collectorTrailStep }, [collectorTrailStep])
  useEffect(() => { globalOrbPropRef.current = globalOrbMultiplier }, [globalOrbMultiplier])
  useEffect(() => { roamingWildsPropRef.current = roamingWilds }, [roamingWilds])

  const startSpinInternal = useCallback((requestedSpeed?: SlotSpinSpeed, options?: SpinSlotOptions) => {
    const app = appRef.current
    if (!app || spinRef.current) return
    if (!readyRef.current) {
      queuedSpinRef.current = { speed: requestedSpeed, options }
      return
    }
    const speed = requestedSpeed ?? speedRef.current
    const result = spinSlot(template.id, stakeRef.current, options)
    const anticipationExtra = speed === 'instant' ? 0 : result.anticipationReels.length * (speed === 'turbo' ? 0.18 : 0.42)
    spinRef.current = {
      result,
      elapsed: 0,
      speed,
      stopped: Array.from({ length: template.reels }, () => speed === 'instant'),
      stopTimes: Array.from({ length: template.reels }, () => (speed === 'instant' ? 0 : -1)),
      slammed: false,
      lastCycle: Array.from({ length: template.reels }, () => -1),
      anticipationPlayedCols: new Set<number>(),
      scatterSoundCols: new Set<number>(),
      scatterSoundCount: 0,
      allStoppedAt: speed === 'instant' ? 0 : null,
      postStopElapsed: 0,
      cascadeBurstPlayed: new Set<number>(),
      cascadeBadgeStep: -1,
      cascadeBadgeAnim: 0,
      cascadeBadgeMult: 1,
      duelSlamPlayed: false,
      collectPlayed: false,
      winLinePlayed: false,
      signatureSfxPlayed: false,
      coinFountainSpawned: false,
      orbsSpawnedSteps: new Set<number>(),
      hasFlyingOrbs: false,
      settleTime: speedDurations[speed] + anticipationExtra,
    }
    playSound('slotStart')
  }, [template.id, template.reels])

  const slamStopInternal = useCallback(() => {
    const active = spinRef.current
    if (!active) return
    if (active.stopped.every(Boolean)) return

    active.slammed = true
    for (let col = 0; col < active.stopped.length; col += 1) {
      if (!active.stopped[col]) {
        active.stopped[col] = true
        active.stopTimes[col] = active.elapsed
      }
    }
    active.allStoppedAt = active.elapsed
    active.postStopElapsed = 0
    active.settleTime = active.elapsed
    playSound('slotSlam')
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      spin: startSpinInternal,
      slamStop: slamStopInternal,
    }),
    [slamStopInternal, startSpinInternal],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    readyRef.current = false
    queuedSpinRef.current = null
    setTexturesReady(false)

    const app = new Application()
    appRef.current = app

    const stage = new Container()
    const ambientLayer = new Container()
    const cabinet = new Container()
    const reelClipMask = new Graphics()
    const reelLayer = new Container()
    reelLayer.mask = reelClipMask
    const overlayLayer = new Container()
    const signatureLayer = new Container()
    const fxLayer = new Container()
    const particles = new Container()
    stage.addChild(ambientLayer, cabinet, reelClipMask, reelLayer, overlayLayer, signatureLayer, fxLayer, particles)

    const columnViews: CellView[][] = []
    const columnContainers: Container[] = []
    const winLineOverlay = new Graphics()
    const anticipationOverlay = new Graphics()
    const expandedWildLayer = new Container()
    overlayLayer.addChild(winLineOverlay, anticipationOverlay, expandedWildLayer)

    const signatureGfx = new Graphics()
    const signatureCards = new Container()
    const topTrackerContainer = new Container()
    signatureLayer.addChild(signatureGfx, signatureCards, topTrackerContainer)

    const multiplierOrbsLayer = new Container()
    const winImpactRing = new Graphics()
    const cascadeBadgeContainer = new Container()
    cascadeBadgeContainer.visible = false
    const cascadeBadgeBg = new Graphics()
    const cascadeBadgeText = new Text({
      text: 'CASCADE 2×',
      style: new TextStyle({
        fontFamily: '"Arial Black", Impact, Arial, sans-serif',
        fontSize: 15,
        fontWeight: '900',
        fill: 0x0b0f18,
        letterSpacing: 1.2,
        align: 'center',
      }),
    })
    cascadeBadgeText.anchor.set(0.5)
    cascadeBadgeContainer.addChild(cascadeBadgeBg, cascadeBadgeText)
    fxLayer.addChild(winImpactRing, multiplierOrbsLayer, cascadeBadgeContainer)

    const bezelGfx = new Graphics()
    const glow = new Graphics()
    const spotlight = new Graphics()
    const streaks = new Graphics()
    const ambientPool: AmbientParticle[] = []
    const burstPool: BurstParticle[] = []
    const flyingOrbs: FlyingMultiplierOrb[] = []

    const atm = template.atmosphere
    const spec = CABINET_THEME_STYLES[template.cabinetTheme] ?? CABINET_THEME_STYLES['vault-steel']

    const title = new Text({
      text: template.title.toUpperCase(),
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 13.5,
        fontWeight: '800',
        fill: atm.highlight,
        letterSpacing: 1.8,
      }),
    })
    title.anchor.set(0.5, 0)

    const winCounter = new Text({
      text: '0.00 GC',
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 12.5,
        fontWeight: '800',
        fill: atm.rim,
        align: 'center',
      }),
    })
    winCounter.anchor.set(0.5, 0.5)

    const leftBadgeGlow = new Graphics()
    const leftBadgeBg = new Graphics()
    const leftBadgeText = new Text({
      text: template.mechanicFamily === 'megaways' ? 'WAYS: 46,656' : template.mechanicBadge,
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 10,
        fontWeight: '800',
        fill: atm.highlight,
        letterSpacing: 0.7,
      }),
    })
    leftBadgeText.anchor.set(0, 0.5)

    const rightBadgeBg = new Graphics()
    const rightBadgeText = new Text({
      text: '1× MULT',
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 10,
        fontWeight: '800',
        fill: 0x070b14,
        letterSpacing: 0.6,
      }),
    })
    rightBadgeText.anchor.set(1, 0.5)

    const disclosure = new Text({
      text: `${template.rtpDisclosure} Practice credits only.`,
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 9.5,
        fill: 0x9ca3af,
        align: 'center',
        wordWrap: true,
        wordWrapWidth: 560,
      }),
    })
    disclosure.anchor.set(0.5, 0.5)

    const hasTopStripMechanic =
      template.signatureMechanic === 'megaways-tracker' ||
      template.signatureMechanic === 'collector-trail' ||
      template.signatureMechanic === 'charge-meter' ||
      template.signatureMechanic === 'hold-and-win' ||
      template.signatureMechanic === 'book-expand'

    let width = 640
    let height = 436
    let frameX = 12
    let frameY = hasTopStripMechanic ? 76 : 48
    let frameW = 616
    let frameH = 336
    let cellW = 110
    let cellH = 100
    const pad = 8
    const gap = 6
    let initialized = false
    let idleClock = 0
    let winImpactPulse = 0
    let settledCascadeBadgeFade = 0
    let shakeTime = 0
    let shakeDuration = 0.25
    let shakeIntensity = 0
    let lastSignatureKey = ''

    const triggerShake = (intensity: number, duration = 0.26) => {
      shakeIntensity = Math.max(shakeIntensity, intensity)
      shakeDuration = Math.max(0.12, duration)
      shakeTime = shakeDuration
    }

    const initialEval = spinSlot(template.id, stakeRef.current)
    let currentGrid: string[][] = initialEval.grid
    let currentReelHeights: number[] = getColumnHeights(initialEval)
    let lastSettledEval: SlotEvaluation | null = initialEval
    let showSettledWinPulse = false

    const assetLoads = new Map<string, Promise<Texture>>()
    const loadedTextures = new Map<string, Texture>()
    const proceduralTextures: Texture[] = []

    const getSymbolTextureKey = (symbol: (typeof template.symbols)[number]) =>
      symbol.proceduralRank ? `procedural:${template.id}:${symbol.id}` : symbol.asset

    const getColumnCellHeight = (colIndex: number, heights: number[]) => {
      const rowsForCol = Math.max(1, heights[colIndex] ?? template.rows)
      return Math.max(26, (frameH - pad * 2 - gap * (rowsForCol - 1)) / rowsForCol)
    }

    const getCellCenter = (col: number, row: number, heights: number[]) => {
      const dynH = getColumnCellHeight(col, heights)
      const cx = frameX + pad + col * (cellW + gap) + cellW / 2
      const cy = frameY + pad + row * (dynH + gap) + dynH / 2
      return { cx, cy, dynH }
    }

    const fitArt = (cell: CellView, tex: Texture, w: number, h: number) => {
      const maxW = Math.max(12, w - 6)
      const maxH = Math.max(12, h - 6)
      const scale = Math.min(maxW / Math.max(1, tex.width), maxH / Math.max(1, tex.height))
      cell.art.scale.set(scale)
      cell.art.position.set(w / 2, h / 2)
    }

    const applyLoadedTexture = (cell: CellView, tex: Texture, w: number, h: number) => {
      cell.art.texture = tex
      cell.art.visible = true
      cell.art.alpha = 1
      cell.label.visible = false
      fitArt(cell, tex, w, h)
    }

    const setArtwork = (cell: CellView, path: string, w: number, h: number) => {
      const cached = loadedTextures.get(path)
      if (cached) {
        cell.assetPath = path
        applyLoadedTexture(cell, cached, w, h)
        return
      }
      if (cell.assetPath === path) {
        cell.art.position.set(w / 2, h / 2)
        cell.label.position.set(w / 2, h / 2)
        return
      }
      cell.assetPath = path
      cell.art.visible = false
      cell.art.alpha = 0
      cell.label.visible = false

      const load = assetLoads.get(path) ?? Assets.load<Texture>(path)
      assetLoads.set(path, load)
      void load
        .then((texture) => {
          loadedTextures.set(path, texture)
          if (cancelled || cell.assetPath !== path) return
          applyLoadedTexture(cell, texture, w, h)
        })
        .catch(() => {
          if (cancelled || cell.assetPath !== path) return
          cell.art.visible = false
          cell.art.alpha = 0
          cell.label.visible = true
        })
    }

    const buildAmbientParticles = () => {
      ambientLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      ambientPool.length = 0
      const mode = template.ambientParticle

      for (let i = 0; i < AMBIENT_COUNT; i += 1) {
        const g = new Graphics()
        const u1 = deterministicUnit(i * 17 + 3)
        const u2 = deterministicUnit(i * 31 + 11)
        const u3 = deterministicUnit(i * 47 + 23)
        let x = u1 * width
        let y = u2 * height
        let vx = 0
        let vy = 0
        let size = 2 + u3 * 3
        let baseAlpha = 0.22 + u3 * 0.34

        if (mode === 'gold-dust') {
          g.circle(0, 0, size * 0.65)
          g.fill({ color: i % 2 === 0 ? 0xfde68a : atm.rim, alpha: 0.9 })
          vx = (u3 - 0.5) * 14
          vy = -8 - u2 * 14
        } else if (mode === 'bubbles') {
          const r = 2.5 + u3 * 5
          g.circle(0, 0, r)
          g.stroke({ color: 0x99f6e4, width: 1.2, alpha: 0.8 })
          g.circle(-r * 0.3, -r * 0.3, Math.max(0.8, r * 0.25))
          g.fill({ color: 0xffffff, alpha: 0.7 })
          vx = (u3 - 0.5) * 10
          vy = -18 - u1 * 24
          size = r
        } else if (mode === 'embers') {
          g.circle(0, 0, 1.8 + u3 * 2.4)
          g.fill({ color: i % 3 === 0 ? 0xfff3b0 : i % 2 === 0 ? 0xff7b29 : 0xffb703, alpha: 0.95 })
          vx = (u1 - 0.5) * 20
          vy = -26 - u3 * 36
        } else if (mode === 'lightning-rain') {
          g.moveTo(0, 0)
          g.lineTo(-4, 14 + u3 * 12)
          g.stroke({ color: i % 4 === 0 ? 0xffffff : 0x7dd3fc, width: 1.3, alpha: 0.82 })
          vx = -42
          vy = 190 + u3 * 90
          baseAlpha = 0.24 + u2 * 0.28
        } else if (mode === 'equalizer-bars') {
          if (i < 16) {
            const barW = Math.max(8, (width - 40) / 16 - 4)
            g.roundRect(0, -28, barW, 28, 3)
            g.fill({ color: i % 2 === 0 ? 0xff5fb7 : 0x4cc9f0, alpha: 0.65 })
            x = 20 + i * ((width - 40) / 16)
            y = height - 10
            baseAlpha = 0.35
          } else {
            g.circle(0, 0, 2.2)
            g.fill({ color: i % 2 === 0 ? 0xff80c8 : 0x7dd3fc, alpha: 0.9 })
            vx = (u1 - 0.5) * 14
            vy = -16 - u3 * 16
          }
        } else if (mode === 'sandstorm') {
          g.roundRect(0, 0, 12 + u3 * 24, 1.6, 1)
          g.fill({ color: i % 2 === 0 ? 0xf6c453 : 0xfde68a, alpha: 0.72 })
          vx = 85 + u3 * 90
          vy = 8 + (u2 - 0.5) * 14
        } else if (mode === 'neon-grid') {
          g.poly([0, -4, 4, 0, 0, 4, -4, 0])
          g.stroke({ color: i % 2 === 0 ? 0xffd166 : 0xff6b6b, width: 1.3, alpha: 0.88 })
          vx = (u1 - 0.5) * 16
          vy = -12 - u3 * 16
        } else if (mode === 'petals') {
          g.ellipse(0, 0, 5 + u3 * 2.5, 2.6)
          g.fill({ color: i % 2 === 0 ? 0xffa6c9 : 0xffdce8, alpha: 0.88 })
          vx = 18 + u3 * 16
          vy = 22 + u1 * 18
        } else if (mode === 'candy-sparkles') {
          g.poly([0, -4.5, 1.3, -1.3, 4.5, 0, 1.3, 1.3, 0, 4.5, -1.3, 1.3, -4.5, 0, -1.3, -1.3])
          g.fill({ color: i % 3 === 0 ? 0xff66c4 : i % 3 === 1 ? 0x65e7ff : 0xfef08a, alpha: 0.92 })
          vx = (u1 - 0.5) * 12
          vy = -14 - u3 * 18
        } else if (mode === 'feathers') {
          g.ellipse(0, 0, 6, 2.2)
          g.fill({ color: i % 2 === 0 ? 0xfff1bd : 0xffd166, alpha: 0.82 })
          vx = (u1 - 0.5) * 14
          vy = 16 + u3 * 14
        } else if (mode === 'arcane-runes') {
          g.poly([0, -5, 4, 0, 0, 5, -4, 0])
          g.stroke({ color: i % 2 === 0 ? 0xc084fc : 0xf5d0fe, width: 1.4, alpha: 0.88 })
          vx = (u1 - 0.5) * 8
          vy = -10 - u3 * 12
        } else {
          // snow-sparks
          g.moveTo(-3.5, 0)
          g.lineTo(3.5, 0)
          g.moveTo(0, -3.5)
          g.lineTo(0, 3.5)
          g.stroke({ color: i % 2 === 0 ? 0xd4ecff : 0x5fd1ff, width: 1.2, alpha: 0.9 })
          vx = 14 + (u1 - 0.5) * 14
          vy = 20 + u3 * 24
        }

        g.position.set(x, y)
        g.alpha = baseAlpha
        ambientLayer.addChild(g)
        ambientPool.push({
          gfx: g,
          x,
          y,
          vx,
          vy,
          size,
          phase: u1 * Math.PI * 2,
          speed: 1.2 + u3 * 2.4,
          baseAlpha,
        })
      }
    }

    const updateAmbientParticles = (dt: number, clock: number, boosted: boolean) => {
      const mode = template.ambientParticle
      const boostMul = boosted ? 1.55 : 1.0
      for (let i = 0; i < ambientPool.length; i += 1) {
        const p = ambientPool[i]
        if (mode === 'equalizer-bars' && i < 16) {
          const wave = 0.25 + 0.75 * Math.abs(Math.sin(clock * (2.6 + p.speed) + p.phase))
          p.gfx.scale.y = (0.3 + wave * 1.15) * (boosted ? 1.25 : 1)
          p.gfx.alpha = p.baseAlpha * (0.65 + wave * 0.5)
          continue
        }

        p.x += (p.vx + Math.sin(clock * p.speed + p.phase) * 8) * dt * boostMul
        p.y += p.vy * dt * boostMul

        if (p.x < -16) p.x = width + 14
        if (p.x > width + 16) p.x = -14
        if (p.y < -16) p.y = height + 14
        if (p.y > height + 16) p.y = -14

        p.gfx.position.set(p.x, p.y)
        if (mode === 'petals' || mode === 'feathers' || mode === 'arcane-runes') {
          p.gfx.rotation = Math.sin(clock * p.speed + p.phase) * 0.9
        }
        const twinkle = 0.55 + 0.45 * Math.sin(clock * (p.speed * 1.7) + p.phase)
        p.gfx.alpha = Math.min(0.95, p.baseAlpha * twinkle * (boosted ? 1.35 : 1))
      }
    }

    const updateTopBadges = (
      leftLabel: string,
      rightLabel: string,
      highlightRight: boolean,
      megawaysGlowPulse = 0,
    ) => {
      leftBadgeText.text = leftLabel
      const leftW = Math.min(215, Math.max(88, leftBadgeText.width + 18))

      leftBadgeGlow.clear()
      if (template.mechanicFamily === 'megaways') {
        const glowAlpha = 0.24 + megawaysGlowPulse * 0.32
        leftBadgeGlow.roundRect(frameX - 3, 9, leftW + 6, 28, 14)
        leftBadgeGlow.stroke({ color: atm.glow, width: 3.2, alpha: glowAlpha })
        leftBadgeGlow.roundRect(frameX - 1, 11, leftW + 2, 24, 12)
        leftBadgeGlow.fill({ color: atm.rim, alpha: 0.12 + megawaysGlowPulse * 0.12 })
      }

      leftBadgeBg.clear()
      leftBadgeBg.roundRect(frameX, 12, leftW, 22, 11)
      leftBadgeBg.fill({ color: atm.surface, alpha: 0.92 })
      leftBadgeBg.stroke({
        color: template.mechanicFamily === 'megaways' ? 0xffe57f : atm.rim,
        width: template.mechanicFamily === 'megaways' ? 1.6 : 1.2,
        alpha: template.mechanicFamily === 'megaways' ? 0.95 : 0.65,
      })
      leftBadgeText.style.fill = template.mechanicFamily === 'megaways' ? 0xfff5c2 : atm.highlight
      leftBadgeText.position.set(frameX + 9, 23)

      rightBadgeText.text = rightLabel
      const rightW = Math.min(160, Math.max(68, rightBadgeText.width + 16))
      rightBadgeBg.clear()
      rightBadgeBg.roundRect(frameX + frameW - rightW, 12, rightW, 22, 11)
      rightBadgeBg.fill({ color: highlightRight ? atm.rim : atm.surface, alpha: 0.94 })
      rightBadgeBg.stroke({ color: atm.rim, width: 1.2, alpha: 0.85 })
      rightBadgeText.style.fill = highlightRight ? 0x070b14 : atm.highlight
      rightBadgeText.position.set(frameX + frameW - 8, 23)
    }

    const updateCascadeBadge = (multiplier: number, animAge: number, alphaOverride = 1) => {
      cascadeBadgeContainer.visible = alphaOverride > 0.02
      if (!cascadeBadgeContainer.visible) return

      cascadeBadgeText.text = `CASCADE ${multiplier}×`
      const bw = Math.max(132, cascadeBadgeText.width + 32)
      const bh = 30
      cascadeBadgeBg.clear()
      cascadeBadgeBg.roundRect(-bw / 2 - 4, -bh / 2 - 4, bw + 8, bh + 8, 19)
      cascadeBadgeBg.fill({ color: atm.rim, alpha: 0.25 })
      cascadeBadgeBg.roundRect(-bw / 2, -bh / 2, bw, bh, 15)
      cascadeBadgeBg.fill({ color: 0xffd24d, alpha: 0.98 })
      cascadeBadgeBg.stroke({ color: 0xffffff, width: 2.2, alpha: 0.95 })
      cascadeBadgeBg.roundRect(-bw / 2 + 2, -bh / 2 + 2, bw - 4, bh - 4, 13)
      cascadeBadgeBg.stroke({ color: 0x9a5b00, width: 1.2, alpha: 0.55 })

      const popT = Math.min(1, animAge / 0.24)
      const scale = popT < 1 ? 1.42 - 0.42 * easeOutBackSubtle(popT) : 1
      cascadeBadgeContainer.position.set(frameX + frameW / 2, frameY + 24)
      cascadeBadgeContainer.scale.set(scale)
      cascadeBadgeContainer.alpha = alphaOverride
    }

    const spawnRadialSparks = (cx: number, cy: number, count: number, colorA: number, colorB: number) => {
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + ((i % 3) - 1) * 0.14
        const spd = 65 + (i % 4) * 34
        const g = new Graphics()
        const r = 2 + (i % 3) * 0.9
        g.circle(0, 0, r)
        g.fill({ color: i % 3 === 0 ? 0xffffff : i % 2 === 0 ? colorA : colorB, alpha: 0.98 })
        g.position.set(cx, cy)
        particles.addChild(g)
        burstPool.push({
          gfx: g,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd - 36,
          life: 0,
          maxLife: 0.42 + (i % 4) * 0.08,
          gravity: 190,
        })
      }
    }

    const spawnCoinFountain = (count = 28) => {
      const originX = width / 2
      const originY = frameY + frameH - 12
      for (let i = 0; i < count; i += 1) {
        const spread = (deterministicUnit(i * 19 + 5) - 0.5) * 2
        const vx = spread * 210
        const vy = -(260 + deterministicUnit(i * 37 + 9) * 180)
        const coin = new Graphics()
        const radius = 6 + (i % 3) * 1.5
        coin.circle(0, 0, radius)
        coin.fill({ color: 0xf5c84b, alpha: 0.98 })
        coin.stroke({ color: 0xfff7cc, width: 1.5, alpha: 0.95 })
        coin.circle(0, 0, radius * 0.62)
        coin.stroke({ color: 0xb45309, width: 1.1, alpha: 0.85 })
        coin.position.set(originX + spread * 42, originY)
        particles.addChild(coin)
        burstPool.push({
          gfx: coin,
          vx,
          vy,
          life: 0,
          maxLife: 1.05 + deterministicUnit(i * 13 + 7) * 0.45,
          gravity: 540,
          isCoin: true,
          spinPhase: i * 0.7,
          spinSpeed: 8 + (i % 5) * 2.4,
        })
      }
    }

    const spawnCascadeShatterBurst = (cells: Array<[number, number]>, heights: number[]) => {
      const seen = new Set<string>()
      for (const [col, row] of cells) {
        const key = `${col}:${row}`
        if (seen.has(key)) continue
        seen.add(key)
        const { cx, cy } = getCellCenter(col, row, heights)
        spawnRadialSparks(cx, cy, 10, atm.rim, atm.glow)
      }
    }

    const spawnGoldenBurst = (cells: Array<[number, number]>, heights: number[]) => {
      const seen = new Set<string>()
      for (const [col, row] of cells) {
        const key = `${col}:${row}`
        if (seen.has(key)) continue
        seen.add(key)
        const { cx, cy } = getCellCenter(col, row, heights)
        spawnRadialSparks(cx, cy, 8, atm.rim, atm.glow)
      }
    }

    const spawnWingedOrb = (
      cx: number,
      cy: number,
      orbValue: number,
      colorNum: number,
      delay: number,
      duration: number,
    ) => {
      const targetX = width / 2
      const targetY = 33
      const orbContainer = new Container()
      const orbGfx = new Graphics()

      // Golden wing flourishes on left & right of multiplier orb
      orbGfx.poly([-14, -2, -29, -12, -24, 2, -28, 8, -14, 5])
      orbGfx.fill({ color: 0xfff3b0, alpha: 0.85 })
      orbGfx.poly([14, -2, 29, -12, 24, 2, 28, 8, 14, 5])
      orbGfx.fill({ color: 0xfff3b0, alpha: 0.85 })

      orbGfx.circle(0, 0, 24)
      orbGfx.fill({ color: colorNum, alpha: 0.28 })
      orbGfx.circle(0, 0, 17)
      orbGfx.fill({ color: colorNum, alpha: 0.96 })
      orbGfx.stroke({ color: 0xfff7cc, width: 2.3, alpha: 0.98 })
      orbGfx.ellipse(-3, -6, 7, 3.5)
      orbGfx.fill({ color: 0xffffff, alpha: 0.55 })

      const orbLabel = new Text({
        text: `${orbValue}×`,
        style: new TextStyle({
          fontFamily: '"Arial Black", Arial, sans-serif',
          fontSize: orbValue >= 100 ? 10.5 : 12,
          fontWeight: '900',
          fill: 0xffffff,
          stroke: { color: 0x1e0b00, width: 3 },
          align: 'center',
        }),
      })
      orbLabel.anchor.set(0.5)
      orbContainer.addChild(orbGfx, orbLabel)
      orbContainer.position.set(cx, cy)
      multiplierOrbsLayer.addChild(orbContainer)

      const bowDir = cx < targetX ? -1 : 1
      const p1x = Math.max(28, Math.min(width - 28, (cx + targetX) * 0.5 + bowDir * 78))
      const p1y = Math.max(16, Math.min(cy, targetY) - 42)

      flyingOrbs.push({
        container: orbContainer,
        p0x: cx,
        p0y: cy,
        p1x,
        p1y,
        p2x: targetX,
        p2y: targetY,
        delay,
        duration,
        age: 0,
        trailTimer: 0,
        value: orbValue,
      })
    }

    const spawnMultiplierOrbsForGrid = (
      grid: string[][],
      heights: number[],
      result: SlotEvaluation,
      stepIndex: number,
      speed: SlotSpinSpeed,
    ): boolean => {
      // Dedicated Zeus winged multiplier orbs when produced by slotMath.ts
      if (stepIndex === 0 && result.multiplierOrbs && result.multiplierOrbs.length > 0) {
        let hasMassiveOrb = false
        result.multiplierOrbs.forEach((orb, idx) => {
          const { cx, cy } = getCellCenter(orb.col, orb.row, heights)
          const colorNum = parseHexToNum(orb.color, 0xfbbf24)
          if (orb.value >= 25) hasMassiveOrb = true
          spawnWingedOrb(
            cx,
            cy,
            orb.value,
            colorNum,
            idx * (speed === 'turbo' ? 0.055 : 0.095),
            speed === 'turbo' ? 0.38 : 0.58,
          )
        })
        playSound('slotOrbFly', { step: result.multiplierOrbs.length })
        if (hasMassiveOrb) {
          playSound('slotThunder')
          triggerShake(5.5, 0.28)
        }
        return true
      }

      const multSymbols = new Set(template.symbols.filter((s) => s.kind === 'multiplier').map((s) => s.id))
      if (multSymbols.size === 0) return false

      let spawned = 0
      for (let col = 0; col < template.reels; col += 1) {
        const activeH = Math.min(heights[col] ?? template.rows, grid[col]?.length ?? template.rows)
        for (let row = 0; row < activeH; row += 1) {
          if (!multSymbols.has(grid[col]?.[row] ?? '')) continue
          const { cx, cy } = getCellCenter(col, row, heights)
          const seed = Math.abs(result.fairness.nonce + col * 17 + row * 31 + stepIndex * 11)
          const poolOffset = result.effectiveMultiplier >= 10 ? 2 : result.effectiveMultiplier >= 4 ? 1 : 0
          const valIdx = Math.min(
            MULTIPLIER_ORB_VALUES.length - 1,
            poolOffset + (seed % (MULTIPLIER_ORB_VALUES.length - poolOffset)),
          )
          const orbValue = MULTIPLIER_ORB_VALUES[valIdx]
          spawnWingedOrb(
            cx,
            cy,
            orbValue,
            0xff7a00,
            spawned * (speed === 'turbo' ? 0.05 : 0.085),
            speed === 'turbo' ? 0.36 : 0.56,
          )
          spawned += 1
        }
      }
      if (spawned > 0) {
        playSound('slotOrbFly', { step: stepIndex })
      }
      return spawned > 0
    }

    const drawWinLinePulses = (
      result: SlotEvaluation | null,
      heights: number[],
      pulseTime: number,
      activeCellsOverride?: Array<[number, number]>,
    ) => {
      winLineOverlay.clear()
      if (!result) return

      const pulse = 0.5 + 0.5 * Math.sin(pulseTime * 6.5)
      const winsToDraw = result.wins.slice(0, 6)

      for (const win of winsToDraw) {
        const byCol = new Map<number, Array<{ cx: number; cy: number }>>()
        for (const [col, row] of win.cells) {
          const pt = getCellCenter(col, row, heights)
          const bucket = byCol.get(col) ?? []
          bucket.push({ cx: pt.cx, cy: pt.cy })
          byCol.set(col, bucket)
        }
        const orderedCols = Array.from(byCol.keys()).sort((a, b) => a - b)
        if (orderedCols.length >= 2) {
          const anchors = orderedCols.map((col) => {
            const pts = byCol.get(col)!
            const avgY = pts.reduce((sum, p) => sum + p.cy, 0) / pts.length
            return { cx: pts[0].cx, cy: avgY }
          })

          winLineOverlay.moveTo(anchors[0].cx, anchors[0].cy)
          for (let i = 1; i < anchors.length; i += 1) {
            winLineOverlay.lineTo(anchors[i].cx, anchors[i].cy)
          }
          winLineOverlay.stroke({
            color: 0xffce00,
            width: 7.5 + pulse * 2.5,
            alpha: 0.16 + pulse * 0.16,
            cap: 'round',
            join: 'round',
          })

          winLineOverlay.moveTo(anchors[0].cx, anchors[0].cy)
          for (let i = 1; i < anchors.length; i += 1) {
            winLineOverlay.lineTo(anchors[i].cx, anchors[i].cy)
          }
          winLineOverlay.stroke({
            color: 0xfff3b0,
            width: 2.4,
            alpha: 0.72 + pulse * 0.25,
            cap: 'round',
            join: 'round',
          })
        }
      }

      const highlightCells = activeCellsOverride ?? result.winningCells
      const seenCells = new Set<string>()
      for (const [col, row] of highlightCells) {
        const key = `${col}:${row}`
        if (seenCells.has(key)) continue
        seenCells.add(key)
        const { cx, cy, dynH } = getCellCenter(col, row, heights)
        const x = frameX + pad + col * (cellW + gap)
        const y = frameY + pad + row * (dynH + gap)

        winLineOverlay.roundRect(x - 1.5, y - 1.5, cellW + 3, dynH + 3, 11)
        winLineOverlay.stroke({
          color: 0xffce00,
          width: 2.4 + pulse * 1.4,
          alpha: 0.48 + pulse * 0.44,
        })

        winLineOverlay.circle(cx, cy, 4 + pulse * 2.2)
        winLineOverlay.fill({ color: 0xfff3b0, alpha: 0.22 + pulse * 0.26 })
      }
    }

    const drawLightningBolt = (
      g: Graphics,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      seed: number,
      amplitude: number,
      alpha: number,
      outerColor = 0xffc800,
      coreColor = 0xfffbe0,
    ) => {
      const segments = 9
      const dx = x2 - x1
      const dy = y2 - y1
      const len = Math.max(1, Math.hypot(dx, dy))
      const nx = -dy / len
      const ny = dx / len

      const pts: Array<{ x: number; y: number }> = [{ x: x1, y: y1 }]
      for (let i = 1; i < segments; i += 1) {
        const t = i / segments
        const jitter = Math.sin(seed * 12.9898 + i * 78.233) * amplitude
        pts.push({
          x: x1 + dx * t + nx * jitter,
          y: y1 + dy * t + ny * jitter,
        })
      }
      pts.push({ x: x2, y: y2 })

      g.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y)
      g.stroke({ color: outerColor, width: 5.2, alpha: alpha * 0.42, cap: 'round', join: 'round' })

      g.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y)
      g.stroke({ color: coreColor, width: 1.8, alpha: alpha * 0.96, cap: 'round', join: 'round' })
    }

    const drawScatterAnticipation = (
      activeAnticipationCols: number[],
      primaryCol: number,
      grid: string[][],
      heights: number[],
      stopped: boolean[],
      elapsed: number,
    ) => {
      anticipationOverlay.clear()
      const scatterSym = template.symbols.find((s) => s.kind === 'scatter')

      if (scatterSym) {
        const scatterPulse = 0.5 + 0.5 * Math.sin(elapsed * 14)
        for (let col = 0; col < template.reels; col += 1) {
          if (!stopped[col]) continue
          const activeH = Math.min(heights[col] ?? template.rows, grid[col]?.length ?? template.rows)
          for (let row = 0; row < activeH; row += 1) {
            if (grid[col]?.[row] === scatterSym.id) {
              const dynH = getColumnCellHeight(col, heights)
              const sx = frameX + pad + col * (cellW + gap)
              const sy = frameY + pad + row * (dynH + gap)
              anticipationOverlay.roundRect(sx - 2, sy - 2, cellW + 4, dynH + 4, 11)
              anticipationOverlay.stroke({
                color: 0xffce00,
                width: 2.8 + scatterPulse,
                alpha: 0.6 + scatterPulse * 0.38,
              })
            }
          }
        }
      }

      if (activeAnticipationCols.length === 0) return

      const ay = frameY + pad
      const colH = frameH - pad * 2
      // Heartbeat double-pulse cadence on reel anticipation
      const beatCycle = (elapsed * 2.6) % 1
      const heartbeat =
        beatCycle < 0.16
          ? Math.sin((beatCycle / 0.16) * Math.PI)
          : beatCycle > 0.24 && beatCycle < 0.42
            ? Math.sin(((beatCycle - 0.24) / 0.18) * Math.PI) * 0.8
            : 0
      const pulse = 0.45 + heartbeat * 0.55
      const boltTick = Math.floor(elapsed * 24)

      // Subtle whole-frame heartbeat aura
      anticipationOverlay.roundRect(frameX - 3, frameY - 3, frameW + 6, frameH + 6, 15)
      anticipationOverlay.stroke({ color: 0xffce00, width: 3 + heartbeat * 3, alpha: 0.22 + heartbeat * 0.45 })

      for (const col of activeAnticipationCols) {
        const isPrimary = col === primaryCol
        const intensity = isPrimary ? 1 : 0.58
        const ax = frameX + pad + col * (cellW + gap)

        anticipationOverlay.roundRect(ax - 6, ay - 6, cellW + 12, colH + 12, 16)
        anticipationOverlay.stroke({ color: 0xffb700, width: 6.5, alpha: (0.2 + pulse * 0.32) * intensity })

        anticipationOverlay.roundRect(ax - 2.5, ay - 2.5, cellW + 5, colH + 5, 13)
        anticipationOverlay.stroke({ color: 0xffe97a, width: 2.8, alpha: (0.72 + pulse * 0.28) * intensity })
        anticipationOverlay.fill({ color: 0xffce00, alpha: (0.06 + pulse * 0.09) * intensity })

        drawLightningBolt(anticipationOverlay, ax - 2, ay + 4, ax - 2, ay + colH - 4, boltTick + col * 13, 6.5, intensity)
        drawLightningBolt(anticipationOverlay, ax + cellW + 2, ay + 4, ax + cellW + 2, ay + colH - 4, boltTick + col * 29 + 7, 6.5, intensity)

        if (isPrimary) {
          drawLightningBolt(anticipationOverlay, ax + 4, ay - 2, ax + cellW - 4, ay - 2, boltTick + 41, 4, 0.92)
          drawLightningBolt(anticipationOverlay, ax + 4, ay + colH + 2, ax + cellW - 4, ay + colH + 2, boltTick + 53, 4, 0.92)

          const sweepY = ay + ((elapsed * 340) % Math.max(12, colH - 18))
          anticipationOverlay.roundRect(ax + 2, sweepY, cellW - 4, 14, 7)
          anticipationOverlay.fill({ color: 0xffe57f, alpha: 0.24 + pulse * 0.16 })
        }
      }
    }

    const renderExpandedWildOverlays = (
      result: SlotEvaluation | null,
      show: boolean,
      animProgress = 1,
      breathTime = 0,
    ) => {
      expandedWildLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      if (!show || !result) return

      const showdownMap = new Map<number, NonNullable<SlotEvaluation['duelShowdowns']>[number]>()
      result.duelShowdowns?.forEach((d) => showdownMap.set(d.column, d))
      const nudgeMap = new Map<number, NonNullable<SlotEvaluation['nudgeReels']>[number]>()
      result.nudgeReels?.forEach((n) => nudgeMap.set(n.column, n))
      const duelCols = new Map<number, number>()
      result.duelMultipliers.forEach((d) => duelCols.set(d.column, d.value))

      const cols = Array.from(
        new Set([
          ...result.expandedWildReels,
          ...Array.from(duelCols.keys()),
          ...Array.from(showdownMap.keys()),
          ...Array.from(nudgeMap.keys()),
        ]),
      )
      if (cols.length === 0) return

      const expandT = 1 - Math.pow(1 - Math.max(0, Math.min(1, animProgress)), 3)
      const pulse = 0.5 + 0.5 * Math.sin(breathTime * 6)

      for (const col of cols) {
        const showdown = showdownMap.get(col)
        const nudge = nudgeMap.get(col)
        const duelVal = duelCols.get(col)
        const colX = frameX + pad + col * (cellW + gap)
        const colY = frameY + pad
        const colH = frameH - pad * 2
        const curH = Math.max(28, colH * expandT)
        const curY = colY + (colH - curH) / 2

        const frame = new Graphics()
        frame.roundRect(colX - 4, curY - 4, cellW + 8, curH + 8, 14)
        frame.stroke({ color: atm.rim, width: 4.5, alpha: 0.28 + pulse * 0.24 })
        frame.roundRect(colX - 2, curY - 2, cellW + 4, curH + 4, 12)
        frame.fill({ color: showdown ? 0x260c0c : atm.rim, alpha: showdown ? 0.28 : 0.16 + (1 - expandT) * 0.22 })
        frame.stroke({ color: 0xfff3b0, width: 2.6, alpha: 0.96 })

        if (expandT < 0.99) {
          const edgeAlpha = Math.max(0, 1 - expandT)
          frame.roundRect(colX - 1, curY - 2, cellW + 2, 7, 3)
          frame.fill({ color: 0xffffff, alpha: 0.92 * edgeAlpha })
          frame.roundRect(colX - 1, curY + curH - 5, cellW + 2, 7, 3)
          frame.fill({ color: 0xffffff, alpha: 0.92 * edgeAlpha })
        }

        // xNudge Express vertical rail tracks & chevrons
        if (nudge) {
          frame.moveTo(colX + 6, colY + 8)
          frame.lineTo(colX + 6, colY + colH - 8)
          frame.moveTo(colX + cellW - 6, colY + 8)
          frame.lineTo(colX + cellW - 6, colY + colH - 8)
          frame.stroke({ color: 0xffe3a1, width: 2, alpha: 0.65 })
          for (let s = 0; s < 3; s += 1) {
            const cy = colY + 26 + s * ((colH - 52) / 2)
            frame.moveTo(colX + cellW / 2 - 10, cy + 5)
            frame.lineTo(colX + cellW / 2, cy - 5)
            frame.lineTo(colX + cellW / 2 + 10, cy + 5)
            frame.stroke({ color: 0xf6c453, width: 2.2, alpha: 0.45 + pulse * 0.45 })
          }
        }
        expandedWildLayer.addChild(frame)

        // Full VS Duel Showdown Card (Wanted Revelation & Iron Fist)
        if (showdown && animProgress >= 0.3) {
          const bannerT = Math.min(1, (animProgress - 0.3) / 0.35)
          const bannerScale = bannerT < 1 ? 1.32 - 0.32 * easeOutBackSubtle(bannerT) : 1
          const card = new Container()
          card.position.set(colX + cellW / 2, colY + colH / 2)
          card.scale.set(bannerScale)

          const bw = Math.min(cellW + 8, Math.max(82, cellW - 2))
          const bh = 74
          const plate = new Graphics()
          plate.roundRect(-bw / 2, -bh / 2, bw, bh, 11)
          plate.fill({ color: 0x111521, alpha: 0.96 })
          plate.stroke({ color: 0xf6a141, width: 2.4, alpha: 0.98 })

          // Highlight winning half
          const leftWon = showdown.winnerSide === 'left'
          plate.roundRect(-bw / 2 + 3, leftWon ? -bh / 2 + 3 : 2, bw - 6, bh / 2 - 5, 7)
          plate.fill({ color: 0xf59e0b, alpha: 0.24 + pulse * 0.14 })
          plate.stroke({ color: 0xfff3b0, width: 1.5, alpha: 0.9 })

          // Center VS divider
          plate.moveTo(-bw / 2 + 6, 0)
          plate.lineTo(bw / 2 - 6, 0)
          plate.stroke({ color: 0xff6b6b, width: 1.6, alpha: 0.85 })

          const topTxt = new Text({
            text: `${showdown.fighterLeft.slice(0, 6)} ${showdown.leftMult}×`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: bw < 92 ? 9 : 10,
              fontWeight: '900',
              fill: leftWon ? 0xfff3b0 : 0x94a3b8,
              align: 'center',
            }),
          })
          topTxt.anchor.set(0.5)
          topTxt.position.set(0, -19)

          const vsPill = new Text({
            text: `VS · ${showdown.winningMult}×`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 9.5,
              fontWeight: '900',
              fill: 0xff6b6b,
              stroke: { color: 0x05080f, width: 3 },
            }),
          })
          vsPill.anchor.set(0.5)
          vsPill.position.set(0, 0)

          const botTxt = new Text({
            text: `${showdown.fighterRight.slice(0, 6)} ${showdown.rightMult}×`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: bw < 92 ? 9 : 10,
              fontWeight: '900',
              fill: !leftWon ? 0xfff3b0 : 0x94a3b8,
              align: 'center',
            }),
          })
          botTxt.anchor.set(0.5)
          botTxt.position.set(0, 19)

          card.addChild(plate, topTxt, vsPill, botTxt)
          expandedWildLayer.addChild(card)
          continue
        }

        // Standard Expanding Wild / xNudge Crest
        if (animProgress >= 0.35) {
          const bannerT = Math.min(1, (animProgress - 0.35) / 0.35)
          const bannerScale = bannerT < 1 ? 1.36 - 0.36 * easeOutBackSubtle(bannerT) : 1
          const crest = new Container()
          crest.position.set(colX + cellW / 2, colY + colH / 2)
          crest.scale.set(bannerScale)

          const bannerW = Math.min(cellW + 8, Math.max(76, cellW - 2))
          const bannerH = nudge ? 42 : 34
          const halfW = bannerW / 2
          const halfH = bannerH / 2
          const cut = 8

          const plate = new Graphics()
          plate.poly([
            -halfW + cut, -halfH + 2,
            halfW - cut, -halfH + 2,
            halfW + 1, 2,
            halfW - cut, halfH + 2,
            -halfW + cut, halfH + 2,
            -halfW - 1, 2,
          ])
          plate.fill({ color: 0x05080f, alpha: 0.85 })

          plate.poly([
            -halfW + cut, -halfH,
            halfW - cut, -halfH,
            halfW, 0,
            halfW - cut, halfH,
            -halfW + cut, halfH,
            -halfW, 0,
          ])
          plate.fill({ color: 0x161d2b, alpha: 0.98 })
          plate.stroke({ color: atm.rim, width: 2.6, alpha: 0.98 })

          const labelStr = nudge
            ? `xNUDGE +${nudge.steps}\n${nudge.multiplier}× WILD`
            : duelVal !== undefined
              ? `WILD · ${duelVal}×`
              : 'WILD REEL'

          const multLabel = new Text({
            text: labelStr,
            style: new TextStyle({
              fontFamily: '"Arial Black", Impact, Arial, sans-serif',
              fontSize: nudge ? 9.5 : bannerW < 88 ? 11 : 12.5,
              fontWeight: '900',
              fill: 0xfff3b0,
              stroke: { color: 0x070b14, width: 3 },
              letterSpacing: 0.5,
              align: 'center',
            }),
          })
          multLabel.anchor.set(0.5)
          crest.addChild(plate, multLabel)
          expandedWildLayer.addChild(crest)
        }
      }
    }

    const renderTopTrackerBar = (trackerRow: string[] | undefined, mysteryRevealed: boolean) => {
      topTrackerContainer.removeChildren().forEach((child) => child.destroy({ children: true }))
      if (template.signatureMechanic !== 'megaways-tracker') return

      const barY = 42
      const barH = 28
      const startCol = 1
      const barX = frameX + pad + startCol * (cellW + gap)
      const barW = 4 * cellW + 3 * gap

      const bg = new Graphics()
      bg.roundRect(barX - 4, barY - 2, barW + 8, barH + 4, 9)
      bg.fill({ color: atm.surfaceDeep, alpha: 0.92 })
      bg.stroke({
        color: mysteryRevealed ? 0xe28aff : atm.rim,
        width: mysteryRevealed ? 2.2 : 1.4,
        alpha: 0.92,
      })
      topTrackerContainer.addChild(bg)

      const row = trackerRow ?? []
      for (let i = 0; i < 4; i += 1) {
        const cx = barX + i * (cellW + gap)
        const cellG = new Graphics()
        cellG.roundRect(cx, barY, cellW, barH, 6)
        cellG.fill({ color: mysteryRevealed ? 0x3b1d5a : panelBg, alpha: 0.92 })
        cellG.stroke({ color: mysteryRevealed ? 0xf5d0fe : atm.glow, width: 1, alpha: 0.65 })
        topTrackerContainer.addChild(cellG)

        const symId = row[i]
        const sym = template.symbols.find((s) => s.id === symId) ?? template.symbols[i % template.symbols.length]
        const texKey = getSymbolTextureKey(sym)
        const tex = loadedTextures.get(texKey)
        if (tex) {
          const sp = new Sprite(tex)
          sp.anchor.set(0.5)
          const sc = Math.min((cellW - 8) / Math.max(1, tex.width), (barH - 4) / Math.max(1, tex.height))
          sp.scale.set(sc)
          sp.position.set(cx + cellW / 2, barY + barH / 2)
          topTrackerContainer.addChild(sp)
        } else {
          const txt = new Text({
            text: sym.label,
            style: new TextStyle({
              fontFamily: 'Arial, sans-serif',
              fontSize: 10,
              fontWeight: '800',
              fill: atm.highlight,
            }),
          })
          txt.anchor.set(0.5)
          txt.position.set(cx + cellW / 2, barY + barH / 2)
          topTrackerContainer.addChild(txt)
        }
      }

      const tag = new Text({
        text: mysteryRevealed ? 'MYSTERY REVEAL!' : 'TOP TRACKER · UP TO 117,649 WAYS',
        style: new TextStyle({
          fontFamily: 'Arial, sans-serif',
          fontSize: 8.5,
          fontWeight: '800',
          fill: mysteryRevealed ? 0xf5d0fe : atm.highlight,
          letterSpacing: 0.8,
        }),
      })
      tag.anchor.set(0.5, 0)
      tag.position.set(barX + barW / 2, barY + barH + 1)
      topTrackerContainer.addChild(tag)
    }

    const renderSignatureOverlays = (
      result: SlotEvaluation | null,
      heights: number[],
      allStopped: boolean,
      clock: number,
      postStopElapsed: number,
    ) => {
      signatureGfx.clear()
      const sig = template.signatureMechanic
      const pulse = 0.5 + 0.5 * Math.sin(clock * 6)

      // Build lightweight deterministic signature key for text cards so we only rebuild card containers when data changes
      const hwState = holdAndWinPropRef.current ?? result?.holdAndWin ?? null
      const spotsMap = activeSpotsPropRef.current ?? result?.multiplierSpots ?? null
      const bookSymId = bookSpecialPropRef.current ?? result?.bookSpecialSymbolId ?? null
      const trailStep = Math.max(trailStepPropRef.current, result?.collectorTrail?.trailStep ?? 0)
      const orbGlobal = Math.max(globalOrbPropRef.current, result?.globalOrbMultiplier ?? 0)
      const lanterns = roamingWildsPropRef.current ?? result?.roamingWilds ?? []
      const charge = result?.chargeMeter
      const wheelMult = allStopped ? result?.bonusWheelMultiplier : undefined
      const sandstorm = Boolean(allStopped && result?.sandstormTriggered)

      const nextKey = [
        sig,
        allStopped ? '1' : '0',
        hwState ? `${hwState.triggered}:${hwState.respinsLeft}:${hwState.lockedCoins.length}:${hwState.totalValue.toFixed(0)}` : '',
        spotsMap ? Object.entries(spotsMap).map(([k, v]) => `${k}=${v}`).join(',') : '',
        bookSymId ?? '',
        result?.bookExpandedReels?.join(',') ?? '',
        trailStep,
        result?.collectorTrail?.rescueType ?? '',
        orbGlobal,
        lanterns.map((l) => `${l.col}:${l.row}:${l.multiplier}`).join(','),
        result?.splitCells?.map((s) => `${s.col}:${s.row}:${s.splitFactor}`).join(',') ?? '',
        result?.syncedReels?.join(',') ?? '',
        charge ? `${charge.charge}:${charge.stage}:${charge.triggeredModifier ?? ''}` : '',
        wheelMult ?? '',
        sandstorm ? '1' : '0',
        result?.topTrackerRow?.join(',') ?? '',
        result?.mysteryRevealedSymbolId ?? '',
      ].join('|')

      const rebuildCards = nextKey !== lastSignatureKey
      if (rebuildCards) {
        lastSignatureKey = nextKey
        signatureCards.removeChildren().forEach((c) => c.destroy({ children: true }))
        renderTopTrackerBar(result?.topTrackerRow, Boolean(allStopped && result?.mysteryRevealedSymbolId))
      }

      // 1. HOLD & WIN VAULT HUD (Vault Rush)
      if (sig === 'hold-and-win') {
        const barY = 44
        const barW = Math.min(frameW, 420)
        const barX = frameX + (frameW - barW) / 2
        const activeHw = Boolean(hwState?.triggered)
        const respins = hwState?.respinsLeft ?? 0
        const lockedCount = hwState?.lockedCoins.length ?? 0
        const totalCells = template.reels * template.rows
        const isGrand = activeHw && lockedCount >= totalCells

        signatureGfx.roundRect(barX, barY, barW, 24, 12)
        signatureGfx.fill({ color: activeHw ? 0x2c1f08 : atm.surfaceDeep, alpha: 0.92 })
        signatureGfx.stroke({
          color: isGrand ? 0xfef08a : activeHw ? 0xf5c84b : atm.rim,
          width: activeHw ? 2 : 1.2,
          alpha: activeHw ? 0.96 : 0.55,
        })

        // 3 Respin indicator pips on right side of bar
        for (let i = 0; i < 3; i += 1) {
          const lit = activeHw ? i < respins : true
          const px = barX + barW - 58 + i * 18
          signatureGfx.circle(px, barY + 12, 5.5)
          signatureGfx.fill({ color: lit ? 0xf5c84b : 0x1e293b, alpha: lit ? 0.98 : 0.75 })
          signatureGfx.stroke({ color: 0xfff5c2, width: 1, alpha: lit ? 0.9 : 0.3 })
        }

        if (rebuildCards) {
          const hudText = new Text({
            text: isGrand
              ? 'GRAND VAULT FULL · 5,000×!'
              : activeHw
                ? `HOLD & WIN · ${respins}/3 RESPINS · ${lockedCount}/${totalCells} COINS`
                : 'LOCK 3+ VAULT COINS FOR 3-RESPIN HOLD & WIN',
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 9.5,
              fontWeight: '900',
              fill: activeHw ? 0xfff3b0 : atm.highlight,
              letterSpacing: 0.5,
            }),
          })
          hudText.anchor.set(0, 0.5)
          hudText.position.set(barX + 12, barY + 12)
          signatureCards.addChild(hudText)
        }
      }

      // 2. FISHERMAN 12-STEP COLLECTOR TRAIL (River Catcher, Bass Bayou)
      if (sig === 'collector-trail') {
        const barY = 44
        const barW = Math.min(frameW - 8, 460)
        const barX = frameX + (frameW - barW) / 2
        const segW = (barW - 24) / 12

        signatureGfx.roundRect(barX, barY, barW, 24, 10)
        signatureGfx.fill({ color: atm.surfaceDeep, alpha: 0.92 })
        signatureGfx.stroke({ color: atm.glow, width: 1.3, alpha: 0.72 })

        for (let step = 0; step < 12; step += 1) {
          const sx = barX + 12 + step * segW
          const filled = step < trailStep
          const isMilestone = step === 3 || step === 7 || step === 11
          signatureGfx.roundRect(sx + 1, barY + 5, Math.max(4, segW - 3), 14, 3)
          signatureGfx.fill({
            color: filled ? (isMilestone ? 0xffd24d : 0x34d399) : 0x162421,
            alpha: filled ? 0.95 : 0.85,
          })
          if (isMilestone) {
            signatureGfx.stroke({ color: 0xffd24d, width: 1.2, alpha: 0.85 })
          }
        }

        // Floating collect beams from caught fish to win counter
        if (allStopped && result && result.collectorTotal > 0 && result.collectedValues.length > 0) {
          for (const item of result.collectedValues) {
            const { cx, cy } = getCellCenter(item.column, item.row, heights)
            signatureGfx.moveTo(cx, cy)
            signatureGfx.lineTo(width / 2, 33)
            signatureGfx.stroke({ color: 0x65e0b0, width: 2.2 + pulse * 1.4, alpha: 0.35 + pulse * 0.35 })
            signatureGfx.circle(cx, cy, 5 + pulse * 3)
            signatureGfx.fill({ color: 0xffd24d, alpha: 0.4 + pulse * 0.35 })
          }
        }

        if (rebuildCards) {
          const milestones: Array<[number, string]> = [[3, '2×'], [7, '3×'], [11, '10×']]
          for (const [idx, lbl] of milestones) {
            const mx = barX + 12 + idx * segW + segW / 2
            const mt = new Text({
              text: lbl,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 8.5,
                fontWeight: '900',
                fill: trailStep > idx ? 0x051510 : 0xffd24d,
              }),
            })
            mt.anchor.set(0.5)
            mt.position.set(mx, barY + 12)
            signatureCards.addChild(mt)
          }
          if (allStopped && result?.collectorTrail?.rescueTriggered) {
            const rescueLbl = result.collectorTrail.rescueType === 'dynamite' ? 'DYNAMITE RESCUE!' : 'HOOK RESCUE!'
            const badge = new Text({
              text: rescueLbl,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 13,
                fontWeight: '900',
                fill: 0xfff3b0,
                stroke: { color: 0x052e16, width: 4 },
              }),
            })
            badge.anchor.set(0.5)
            badge.position.set(frameX + frameW / 2, frameY + 26)
            signatureCards.addChild(badge)
          }
        }
      }

      // 3. MULTIPLIER SPOTS (Gummy Drops, Coop Cluck)
      if (sig === 'multiplier-spots' && spotsMap) {
        for (const [key, mult] of Object.entries(spotsMap)) {
          const [cStr, rStr] = key.split(':')
          const col = Number(cStr)
          const row = Number(rStr)
          if (!Number.isFinite(col) || !Number.isFinite(row)) continue
          const dynH = getColumnCellHeight(col, heights)
          const x = frameX + pad + col * (cellW + gap)
          const y = frameY + pad + row * (dynH + gap)
          const pal = spotHeatPalette(mult)

          signatureGfx.roundRect(x + 1, y + 1, cellW - 2, dynH - 2, 9)
          signatureGfx.fill({ color: pal.bg, alpha: 0.16 + pulse * 0.08 })
          signatureGfx.stroke({ color: pal.stroke, width: 2, alpha: 0.72 + pulse * 0.25 })

          const pillW = mult >= 100 ? 34 : 28
          signatureGfx.roundRect(x + cellW - pillW - 3, y + 3, pillW, 15, 6)
          signatureGfx.fill({ color: pal.bg, alpha: 0.96 })
          signatureGfx.stroke({ color: pal.stroke, width: 1.2, alpha: 0.95 })

          if (rebuildCards) {
            const st = new Text({
              text: `${mult}×`,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 9,
                fontWeight: '900',
                fill: pal.text,
              }),
            })
            st.anchor.set(0.5)
            st.position.set(x + cellW - pillW / 2 - 3, y + 10.5)
            signatureCards.addChild(st)
          }
        }
      }

      // 4. KATANA xSPLIT SLASH TRAILS (Blue Samurai, Ghostblade Strike)
      if (sig === 'katana-xsplit' && allStopped && result?.splitCells?.length) {
        for (const sc of result.splitCells) {
          const dynH = getColumnCellHeight(sc.col, heights)
          const x = frameX + pad + sc.col * (cellW + gap)
          const y = frameY + pad + sc.row * (dynH + gap)

          if (sc.direction === 'diagonal') {
            signatureGfx.moveTo(x + 4, y + dynH - 4)
            signatureGfx.lineTo(x + cellW - 4, y + 4)
          } else {
            signatureGfx.moveTo(x + 3, y + dynH / 2)
            signatureGfx.lineTo(x + cellW - 3, y + dynH / 2)
          }
          signatureGfx.stroke({ color: 0x38bdf8, width: 6, alpha: 0.35 + pulse * 0.25, cap: 'round' })
          if (sc.direction === 'diagonal') {
            signatureGfx.moveTo(x + 4, y + dynH - 4)
            signatureGfx.lineTo(x + cellW - 4, y + 4)
          } else {
            signatureGfx.moveTo(x + 3, y + dynH / 2)
            signatureGfx.lineTo(x + cellW - 3, y + dynH / 2)
          }
          signatureGfx.stroke({ color: 0xffffff, width: 2, alpha: 0.96, cap: 'round' })

          signatureGfx.roundRect(x + 3, y + 3, 28, 16, 5)
          signatureGfx.fill({ color: 0x0ea5e9, alpha: 0.96 })
          signatureGfx.stroke({ color: 0xe0f2fe, width: 1.2, alpha: 0.95 })

          if (rebuildCards) {
            const spTxt = new Text({
              text: `×${sc.splitFactor}`,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 9.5,
                fontWeight: '900',
                fill: 0xffffff,
              }),
            })
            spTxt.anchor.set(0.5)
            spTxt.position.set(x + 17, y + 11)
            signatureCards.addChild(spTxt)
          }
        }
      }

      // 5. ROAMING SPIRIT LANTERNS (Miko Spirit)
      if (sig === 'roaming-lanterns' && lanterns.length > 0) {
        const bob = Math.sin(clock * 4.2) * 3.5
        for (const lantern of lanterns) {
          const { cx, cy, dynH } = getCellCenter(lantern.col, lantern.row, heights)
          const ly = cy + bob
          signatureGfx.circle(cx, ly, Math.min(cellW, dynH) * 0.36)
          signatureGfx.fill({ color: 0xff8db4, alpha: 0.16 + pulse * 0.1 })
          signatureGfx.stroke({ color: 0xffe6f0, width: 2, alpha: 0.88 })

          signatureGfx.roundRect(cx - 18, ly + dynH * 0.18, 36, 15, 7)
          signatureGfx.fill({ color: 0xbe185d, alpha: 0.95 })
          signatureGfx.stroke({ color: 0xffe6f0, width: 1.1, alpha: 0.9 })

          if (rebuildCards) {
            const lt = new Text({
              text: `🏮${lantern.multiplier}×`,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 9,
                fontWeight: '900',
                fill: 0xfff5f8,
              }),
            })
            lt.anchor.set(0.5)
            lt.position.set(cx, cy + dynH * 0.18 + 7.5)
            signatureCards.addChild(lt)
          }
        }
      }

      // 6. THUNDER SYNC RAILS (Storm Banner)
      if (sig === 'thunder-sync' && result?.syncedReels && result.syncedReels.length >= 2) {
        const minCol = Math.min(...result.syncedReels)
        const maxCol = Math.max(...result.syncedReels)
        const sx1 = frameX + pad + minCol * (cellW + gap) - 3
        const sx2 = frameX + pad + maxCol * (cellW + gap) + cellW + 3
        const sy1 = frameY + pad - 3
        const sy2 = frameY + frameH - pad + 3
        const boltSeed = Math.floor(clock * 20)

        signatureGfx.roundRect(sx1, sy1, sx2 - sx1, sy2 - sy1, 12)
        signatureGfx.stroke({ color: 0x58b8ff, width: 3.5, alpha: 0.5 + pulse * 0.4 })
        drawLightningBolt(signatureGfx, sx1 + 4, sy1, sx2 - 4, sy1, boltSeed, 4.5, 0.92, 0x58b8ff, 0xe8f7ff)
        drawLightningBolt(signatureGfx, sx1 + 4, sy2, sx2 - 4, sy2, boltSeed + 17, 4.5, 0.92, 0x58b8ff, 0xe8f7ff)

        if (rebuildCards) {
          const syncTxt = new Text({
            text: `⚡ SYNCED ×${result.syncedReels.length}`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 10.5,
              fontWeight: '900',
              fill: 0xe8f7ff,
              stroke: { color: 0x071323, width: 3.5 },
            }),
          })
          syncTxt.anchor.set(0.5)
          syncTxt.position.set((sx1 + sx2) / 2, sy1 + 12)
          signatureCards.addChild(syncTxt)
        }
      }

      // 7. 4-STAGE CHARGE METER (Bassline Bonus, Forge Anvil)
      if (sig === 'charge-meter') {
        const barY = 44
        const barW = Math.min(frameW - 8, 460)
        const barX = frameX + (frameW - barW) / 2
        const fillPct = charge ? Math.min(1, charge.charge / Math.max(1, charge.maxCharge)) : 0
        const stageLabels = ['WILD', 'UPGR', '3×3', '5× OD']

        signatureGfx.roundRect(barX, barY, barW, 24, 11)
        signatureGfx.fill({ color: atm.surfaceDeep, alpha: 0.92 })
        signatureGfx.stroke({ color: atm.rim, width: 1.4, alpha: 0.78 })

        if (fillPct > 0) {
          signatureGfx.roundRect(barX + 3, barY + 3, Math.max(12, (barW - 6) * fillPct), 18, 8)
          signatureGfx.fill({ color: atm.rim, alpha: 0.85 })
        }

        for (let s = 1; s <= 4; s += 1) {
          const mx = barX + (barW * s) / 4
          if (s < 4) {
            signatureGfx.moveTo(mx, barY + 2)
            signatureGfx.lineTo(mx, barY + 22)
            signatureGfx.stroke({ color: 0x0b0f18, width: 1.6, alpha: 0.75 })
          }
        }

        if (rebuildCards) {
          stageLabels.forEach((lbl, idx) => {
            const reached = (charge?.stage ?? 0) >= idx + 1
            const st = new Text({
              text: lbl,
              style: new TextStyle({
                fontFamily: '"Arial Black", Arial, sans-serif',
                fontSize: 9,
                fontWeight: '900',
                fill: reached ? 0x0b0f18 : atm.highlight,
              }),
            })
            st.anchor.set(0.5)
            st.position.set(barX + ((idx + 0.5) * barW) / 4, barY + 12)
            signatureCards.addChild(st)
          })
        }
      }

      // 8. BOOK SPECIAL EXPANDING SYMBOL (Scarab Spin, Tome of Life)
      if (sig === 'book-expand') {
        const barY = 44
        const barW = Math.min(frameW - 8, 420)
        const barX = frameX + (frameW - barW) / 2
        const specialSym = bookSymId ? template.symbols.find((s) => s.id === bookSymId) : null

        signatureGfx.roundRect(barX, barY, barW, 24, 11)
        signatureGfx.fill({ color: specialSym ? 0x2a183b : atm.surfaceDeep, alpha: 0.92 })
        signatureGfx.stroke({ color: specialSym ? 0xf5c84b : atm.rim, width: specialSym ? 1.8 : 1.2, alpha: 0.85 })

        if (allStopped && result?.bookExpandedReels?.length) {
          const sweep = Math.min(1, postStopElapsed / 0.35 + 0.25)
          for (const col of result.bookExpandedReels) {
            const cx = frameX + pad + col * (cellW + gap)
            const ch = (frameH - pad * 2) * sweep
            signatureGfx.roundRect(cx - 2, frameY + pad, cellW + 4, ch, 11)
            signatureGfx.fill({ color: atm.rim, alpha: 0.2 + pulse * 0.14 })
            signatureGfx.stroke({ color: 0xfff3b0, width: 2.8, alpha: 0.96 })
          }
        }

        if (rebuildCards) {
          const txt = new Text({
            text: specialSym
              ? `BOOK SPECIAL EXPANDING SYMBOL: ${specialSym.label}`
              : 'LAND 3+ BOOKS TO UNLOCK SPECIAL EXPANDING SYMBOL',
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 9.5,
              fontWeight: '900',
              fill: specialSym ? 0xfff3b0 : atm.highlight,
              letterSpacing: 0.6,
            }),
          })
          txt.anchor.set(0.5)
          txt.position.set(barX + barW / 2, barY + 12)
          signatureCards.addChild(txt)
        }
      }

      // 9. ORB ACCUMULATOR GLOBAL PILL (Gates Ascent)
      if (sig === 'orb-accumulator' && orbGlobal > 0) {
        const px = frameX + frameW / 2
        const py = frameY + 16
        signatureGfx.roundRect(px - 74, py - 11, 148, 22, 11)
        signatureGfx.fill({ color: 0x291c08, alpha: 0.94 })
        signatureGfx.stroke({ color: 0xfbcd5b, width: 1.8, alpha: 0.95 })
        if (rebuildCards) {
          const ot = new Text({
            text: `⚡ ORB TOTAL · ${orbGlobal}×`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 10.5,
              fontWeight: '900',
              fill: 0xfff8d4,
            }),
          })
          ot.anchor.set(0.5)
          ot.position.set(px, py)
          signatureCards.addChild(ot)
        }
      }

      // 10. VEGAS BONUS MULTIPLIER WHEEL (Bars)
      if (sig === 'vegas-wheel' && wheelMult && allStopped) {
        const cx = frameX + frameW / 2
        const cy = frameY + frameH / 2
        const r = Math.min(72, Math.min(frameW, frameH) * 0.25)
        const spinPhase = Math.max(0, 1 - postStopElapsed / 0.52)
        const rot = spinPhase * spinPhase * Math.PI * 5

        signatureGfx.circle(cx, cy, r + 8)
        signatureGfx.fill({ color: 0x09040b, alpha: 0.88 })
        signatureGfx.stroke({ color: 0xffd166, width: 3.5, alpha: 0.96 })

        const count = VEGAS_WHEEL_WEDGES.length
        for (let i = 0; i < count; i += 1) {
          const a0 = rot + (i / count) * Math.PI * 2
          const a1 = rot + ((i + 1) / count) * Math.PI * 2
          signatureGfx.moveTo(cx, cy)
          signatureGfx.arc(cx, cy, r, a0, a1)
          signatureGfx.closePath()
          signatureGfx.fill({ color: i % 2 === 0 ? 0x3b1224 : 0x591834, alpha: 0.94 })
          signatureGfx.stroke({ color: 0xffd166, width: 1.2, alpha: 0.72 })
        }

        // Top pointer triangle
        signatureGfx.poly([cx, cy - r + 4, cx - 7, cy - r - 11, cx + 7, cy - r - 11])
        signatureGfx.fill({ color: 0xfff0bc, alpha: 0.98 })

        // Center winning badge
        signatureGfx.circle(cx, cy, r * 0.45)
        signatureGfx.fill({ color: 0xffd166, alpha: 0.98 })
        signatureGfx.stroke({ color: 0xffffff, width: 2, alpha: 0.95 })

        if (rebuildCards) {
          const wt = new Text({
            text: `WHEEL\n${wheelMult}×`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 13,
              fontWeight: '900',
              fill: 0x1a0812,
              align: 'center',
            }),
          })
          wt.anchor.set(0.5)
          wt.position.set(cx, cy)
          signatureCards.addChild(wt)
        }
      }

      // 11. SANDSTORM CHAIN SWEEP (Mummy Cascade)
      if (sig === 'sandstorm-chain' && sandstorm) {
        const sweepX = frameX + ((clock * 420) % Math.max(1, frameW))
        for (let i = 0; i < 6; i += 1) {
          const sy = frameY + 24 + i * ((frameH - 48) / 5)
          signatureGfx.moveTo(frameX + 12, sy)
          signatureGfx.bezierCurveTo(
            frameX + frameW * 0.35, sy - 16 + Math.sin(clock * 8 + i) * 10,
            frameX + frameW * 0.65, sy + 16 - Math.sin(clock * 8 + i) * 10,
            frameX + frameW - 12, sy,
          )
          signatureGfx.stroke({ color: 0xffb35b, width: 3.5, alpha: 0.25 + pulse * 0.22 })
        }
        signatureGfx.roundRect(sweepX - 28, frameY + 6, 56, frameH - 12, 16)
        signatureGfx.fill({ color: 0xf57c4a, alpha: 0.08 })

        if (rebuildCards) {
          const st = new Text({
            text: 'SANDSTORM CHAIN RESCUE!',
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 12.5,
              fontWeight: '900',
              fill: 0xffe0a4,
              stroke: { color: 0x1c0d05, width: 4 },
            }),
          })
          st.anchor.set(0.5)
          st.position.set(frameX + frameW / 2, frameY + 24)
          signatureCards.addChild(st)
        }
      }
    }

    const renderSymbols = (
      grid: string[][],
      heights: number[],
      isSpinning: boolean,
      stopped: boolean[],
      activeResult: SlotEvaluation | null,
      activeWinningCells?: Array<[number, number]>,
      cascadeVis?: CascadeVisualState,
      coinLockProgress = 1,
    ) => {
      const winList = activeWinningCells ?? activeResult?.winningCells ?? []
      const winSet = new Set(winList.map(([x, y]) => `${x}:${y}`))
      const expandedSet = new Set(!isSpinning && stopped.every(Boolean) ? (activeResult?.expandedWildReels ?? []) : [])

      const collectorMap = new Map<string, { value: number; modifier?: HoldAndWinCoin['modifier'] }>()
      const liveHw = holdAndWinPropRef.current ?? activeResult?.holdAndWin
      if (liveHw && liveHw.lockedCoins.length > 0 && (!isSpinning || Boolean(holdAndWinPropRef.current))) {
        liveHw.lockedCoins.forEach((c) => collectorMap.set(`${c.col}:${c.row}`, { value: c.value, modifier: c.modifier }))
      } else if (!isSpinning && stopped.every(Boolean) && activeResult?.collectedValues.length) {
        activeResult.collectedValues.forEach((c) => collectorMap.set(`${c.column}:${c.row}`, { value: c.value }))
      }

      for (let columnIndex = 0; columnIndex < template.reels; columnIndex += 1) {
        if (isSpinning && !stopped[columnIndex]) continue
        const colCells = columnViews[columnIndex]
        if (!colCells) continue
        const activeRows = Math.min(heights[columnIndex] ?? template.rows, colCells.length)
        const dynamicCellH = getColumnCellHeight(columnIndex, heights)
        const column = grid[columnIndex] ?? []

        for (let rowIndex = 0; rowIndex < colCells.length; rowIndex += 1) {
          const cell = colCells[rowIndex]
          if (rowIndex >= activeRows) {
            cell.container.visible = false
            continue
          }
          cell.container.visible = true
          const cellKey = `${columnIndex}:${rowIndex}`
          const dropPx = cascadeVis?.dropOffsets.get(cellKey) ?? 0
          const isPulseCell = Boolean(cascadeVis?.pulseCells.has(cellKey))

          cell.container.pivot.set(cellW / 2, dynamicCellH / 2)
          cell.container.position.set(cellW / 2, rowIndex * (dynamicCellH + gap) + dynamicCellH / 2 - dropPx)
          cell.container.scale.set(isPulseCell ? (cascadeVis?.pulseScale ?? 1) : 1)
          cell.container.alpha = isPulseCell ? (cascadeVis?.pulseAlpha ?? 1) : 1

          const symbolId = column[rowIndex]
          const symbol = template.symbols.find((item) => item.id === symbolId) ?? template.symbols[rowIndex % template.symbols.length]
          const highlight = !isSpinning && stopped.every(Boolean) && showSettledWinPulse && winSet.has(cellKey)
          const isExpandedCol = expandedSet.has(columnIndex)

          cell.label.text = symbol.label
          drawCell(
            cell,
            symbolColor(rowIndex + columnIndex),
            highlight,
            cellW,
            dynamicCellH,
            atm.rim,
            isExpandedCol,
            isPulseCell,
          )
          cell.art.position.set(cellW / 2, dynamicCellH / 2)
          cell.label.position.set(cellW / 2, dynamicCellH / 2)
          setArtwork(cell, getSymbolTextureKey(symbol), cellW, dynamicCellH)

          const collectedItem = collectorMap.get(cellKey)
          if (collectedItem !== undefined) {
            drawStickyCoinMedallion(cell, collectedItem.value, cellW, dynamicCellH, coinLockProgress, collectedItem.modifier)
          } else {
            cell.coinContainer.visible = false
          }
        }
      }
    }

    const layout = () => {
      width = Math.max(320, host.clientWidth || 640)
      height = Math.max(340, host.clientHeight || 436)
      frameW = Math.max(260, Math.min(width - 24, 880))
      frameY = hasTopStripMechanic ? 76 : 48
      frameH = Math.max(210, height - frameY - 24)
      frameX = (width - frameW) / 2
      cellW = Math.max(34, (frameW - pad * 2 - gap * (template.reels - 1)) / template.reels)
      cellH = Math.max(30, (frameH - pad * 2 - gap * (template.rows - 1)) / template.rows)

      const reusableCabinetChildren = new Set([
        bezelGfx,
        glow,
        spotlight,
        streaks,
        title,
        winCounter,
        leftBadgeGlow,
        leftBadgeBg,
        leftBadgeText,
        rightBadgeBg,
        rightBadgeText,
        disclosure,
      ])
      cabinet.removeChildren().forEach((child) => {
        if (!reusableCabinetChildren.has(child as Graphics | Text)) child.destroy({ children: true })
      })
      cabinet.position.set(0, 0)

      drawThemedCabinetBezel(bezelGfx, spec, width, height, frameX, frameY, frameW, frameH)
      cabinet.addChild(bezelGfx)

      glow.clear()
      glow.roundRect(frameX, frameY, frameW, frameH, 12)
      glow.fill({ color: atm.surfaceDeep, alpha: 0.78 })
      glow.stroke({ color: atm.glow, width: 1.8, alpha: 0.7 })
      cabinet.addChild(glow)

      spotlight.clear()
      spotlight.roundRect(frameX + 3, frameY + 3, frameW - 6, frameH - 6, 10)
      spotlight.stroke({ color: atm.rim, width: 1.4, alpha: 0.28 })
      cabinet.addChild(spotlight)

      streaks.clear()
      cabinet.addChild(streaks)

      reelClipMask.clear()
      reelClipMask.roundRect(frameX + pad - 3, frameY + pad - 3, frameW - pad * 2 + 6, frameH - pad * 2 + 6, 10)
      reelClipMask.fill(0xffffff)

      buildAmbientParticles()

      title.position.set(width / 2, 7)
      cabinet.addChild(title)
      winCounter.position.set(width / 2, 32)
      cabinet.addChild(winCounter)
      cabinet.addChild(leftBadgeGlow, leftBadgeBg, leftBadgeText, rightBadgeBg, rightBadgeText)

      const defaultLeft =
        template.mechanicFamily === 'megaways'
          ? `WAYS: ${(lastSettledEval?.waysToWin ?? 46656).toLocaleString()}`
          : template.mechanicBadge
      const defaultRight =
        freeSpinsRef.current > 0
          ? `FS ${freeSpinsRef.current} · ${globalMultRef.current}×`
          : `${Math.max(1, globalMultRef.current)}× MULT`
      updateTopBadges(defaultLeft, defaultRight, freeSpinsRef.current > 0 || globalMultRef.current > 1, 0.4)

      disclosure.style.wordWrapWidth = Math.max(240, width - 36)
      disclosure.position.set(width / 2, height - 12)
      cabinet.addChild(disclosure)

      reelLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      columnViews.length = 0
      columnContainers.length = 0

      const maxRowSlots = Math.max(template.rows, template.maxRows ?? template.rows)
      for (let column = 0; column < template.reels; column += 1) {
        const columnContainer = new Container()
        columnContainer.position.set(frameX + pad + column * (cellW + gap), frameY + pad)
        reelLayer.addChild(columnContainer)
        columnContainers.push(columnContainer)
        const cells: CellView[] = []
        for (let row = 0; row < maxRowSlots; row += 1) {
          const cell = createCell(cellW, cellH, atm.rim)
          cell.container.position.set(cellW / 2, row * (cellH + gap) + cellH / 2)
          columnContainer.addChild(cell.container)
          cells.push(cell)
        }
        columnViews.push(cells)
      }

      lastSignatureKey = ''
      initialized = true
      app.renderer.resize(width, height)
      renderSymbols(
        currentGrid,
        currentReelHeights,
        false,
        Array.from({ length: template.reels }, () => true),
        lastSettledEval,
      )
      renderExpandedWildOverlays(lastSettledEval, showSettledWinPulse, 1, idleClock)
      renderSignatureOverlays(lastSettledEval, currentReelHeights, true, idleClock, 1)
      if (showSettledWinPulse && lastSettledEval && lastSettledEval.totalPayout > 0) {
        drawWinLinePulses(lastSettledEval, currentReelHeights, idleClock)
      } else {
        winLineOverlay.clear()
      }
    }

    const handleResize = () => {
      if (initialized) layout()
    }

    const init = async () => {
      await app.init({
        antialias: true,
        backgroundAlpha: 0,
        preference: 'webgl',
        resolution: Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1)),
        autoDensity: true,
      })
      if (cancelled || !host) {
        app.destroy(true, { children: true, texture: false, context: true })
        return
      }

      for (const sym of template.symbols) {
        if (sym.proceduralRank) {
          const key = getSymbolTextureKey(sym)
          if (!loadedTextures.has(key)) {
            const tex = createProceduralRankTexture(sym.label, atm)
            loadedTextures.set(key, tex)
            proceduralTextures.push(tex)
          }
        }
      }

      const uniqueUrls = Array.from(
        new Set(template.symbols.filter((sym) => !sym.proceduralRank).map((sym) => sym.asset)),
      )
      await Promise.allSettled(
        uniqueUrls.map(async (url) => {
          const load = assetLoads.get(url) ?? Assets.load<Texture>(url)
          assetLoads.set(url, load)
          const texture = await load
          loadedTextures.set(url, texture)
          return texture
        }),
      )

      if (cancelled || !host) {
        app.destroy(true, { children: true, texture: false, context: true })
        return
      }

      app.stage.addChild(stage)
      host.appendChild(app.canvas)
      app.canvas.style.display = 'block'
      app.canvas.style.width = '100%'
      app.canvas.style.height = '100%'
      app.canvas.setAttribute('aria-label', ariaLabel)

      layout()
      readyRef.current = true
      setTexturesReady(true)

      if (queuedSpinRef.current) {
        const queued = queuedSpinRef.current
        queuedSpinRef.current = null
        startSpinInternal(queued.speed, queued.options)
      }

      const ticker = (tickerArg: { deltaTime: number }) => {
        if (!initialized) return
        const dt = Math.min(0.05, tickerArg.deltaTime / 60)
        idleClock += dt

        // Deterministic damped camera micro-shake
        if (shakeTime > 0) {
          shakeTime = Math.max(0, shakeTime - dt)
          const decay = shakeTime / Math.max(0.01, shakeDuration)
          const amp = shakeIntensity * decay
          stage.position.set(
            Math.sin(idleClock * 84) * amp,
            Math.cos(idleClock * 97) * amp * 0.72,
          )
          if (shakeTime <= 0) {
            shakeIntensity = 0
            stage.position.set(0, 0)
          }
        }

        const active = spinRef.current
        updateAmbientParticles(dt, idleClock, Boolean(active || showSettledWinPulse || freeSpinsRef.current > 0))

        // Update radial sparks, orb trails & celebratory coin fountain particles
        for (let i = burstPool.length - 1; i >= 0; i -= 1) {
          const p = burstPool[i]
          p.life += dt
          p.gfx.position.x += p.vx * dt
          p.gfx.position.y += p.vy * dt
          p.vy += p.gravity * dt
          if (p.isCoin && p.spinSpeed) {
            p.spinPhase = (p.spinPhase ?? 0) + p.spinSpeed * dt
            p.gfx.scale.x = Math.max(0.22, Math.abs(Math.cos(p.spinPhase)))
          }
          p.gfx.alpha = Math.max(0, 1 - Math.pow(p.life / p.maxLife, 1.4))
          if (p.life >= p.maxLife) {
            p.gfx.destroy()
            burstPool.splice(i, 1)
          }
        }

        // Update flying winged multiplier orbs along quadratic Bezier curves
        for (let i = flyingOrbs.length - 1; i >= 0; i -= 1) {
          const orb = flyingOrbs[i]
          orb.age += dt
          if (orb.age < orb.delay) {
            const charge = 0.88 + Math.sin(orb.age * 28) * 0.14
            orb.container.scale.set(charge)
            continue
          }
          const u = Math.min(1, (orb.age - orb.delay) / orb.duration)
          const t = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2
          const omt = 1 - t
          const bx = omt * omt * orb.p0x + 2 * omt * t * orb.p1x + t * t * orb.p2x
          const by = omt * omt * orb.p0y + 2 * omt * t * orb.p1y + t * t * orb.p2y
          orb.container.position.set(bx, by)

          const flyScale = u < 0.2 ? 0.8 + (u / 0.2) * 0.44 : 1.24 - ((u - 0.2) / 0.8) * 0.42
          orb.container.scale.set(flyScale)

          orb.trailTimer += dt
          if (orb.trailTimer >= 0.032 && u < 0.94) {
            orb.trailTimer = 0
            const ember = new Graphics()
            ember.circle(0, 0, 2.5)
            ember.fill({ color: 0xffc83d, alpha: 0.9 })
            ember.position.set(bx, by)
            particles.addChild(ember)
            const trailJitter = Math.sin(idleClock * 97 + i * 19 + orb.age * 43)
            burstPool.push({
              gfx: ember,
              vx: trailJitter * 14,
              vy: 14 + Math.abs(Math.cos(idleClock * 71 + i * 13)) * 18,
              life: 0,
              maxLife: 0.26,
              gravity: 40,
            })
          }

          if (u >= 1) {
            orb.container.destroy({ children: true })
            flyingOrbs.splice(i, 1)
            winImpactPulse = 1.0
            spawnRadialSparks(width / 2, 32, 10, 0xffe57f, 0xff8c00)
            playSound('slotWinLine', { step: Math.min(8, Math.floor(Math.log2(Math.max(1, orb.value)))) })
          }
        }

        winImpactRing.clear()
        if (winImpactPulse > 0) {
          winImpactPulse = Math.max(0, winImpactPulse - dt * 2.4)
          const inv = 1 - winImpactPulse
          winImpactRing.ellipse(width / 2, 32, 38 + inv * 54, 12 + inv * 16)
          winImpactRing.stroke({ color: 0xffe57f, width: 3.4 * winImpactPulse + 0.5, alpha: winImpactPulse * 0.9 })
          winImpactRing.ellipse(width / 2, 32, 32 + inv * 24, 10 + inv * 8)
          winImpactRing.fill({ color: 0xffc800, alpha: winImpactPulse * 0.28 })
          winCounter.scale.set(1 + winImpactPulse * 0.34)
        } else {
          winCounter.scale.set(1)
        }

        if (!active) {
          if (settledCascadeBadgeFade > 0) {
            settledCascadeBadgeFade = Math.max(0, settledCascadeBadgeFade - dt * 0.85)
            cascadeBadgeContainer.alpha = Math.min(1, settledCascadeBadgeFade)
            if (settledCascadeBadgeFade <= 0.01) cascadeBadgeContainer.visible = false
          }
          // Live-update Hold & Win locked coins when controlled interactively from SlotsGame
          if (holdAndWinPropRef.current) {
            renderSymbols(
              currentGrid,
              currentReelHeights,
              false,
              Array.from({ length: template.reels }, () => true),
              lastSettledEval,
              undefined,
              undefined,
              1,
            )
            winCounter.text = `${holdAndWinPropRef.current.totalValue.toFixed(2)} GC`
          }
          renderSignatureOverlays(lastSettledEval, currentReelHeights, true, idleClock, 1)

          if (showSettledWinPulse && lastSettledEval) {
            if (lastSettledEval.totalPayout > 0) {
              drawWinLinePulses(lastSettledEval, currentReelHeights, idleClock)
              spotlight.alpha = 0.52 + Math.sin(idleClock * 4.5) * 0.22
            }
            if (lastSettledEval.duelMultipliers.length > 0 || lastSettledEval.expandedWildReels.length > 0) {
              renderExpandedWildOverlays(lastSettledEval, true, 1, idleClock)
            }
          }
          if (template.mechanicFamily === 'megaways') {
            const megPulse = 0.5 + 0.5 * Math.sin(idleClock * 3.4)
            const waysLabel = `WAYS: ${(lastSettledEval?.waysToWin ?? 46656).toLocaleString()}`
            const rightText =
              freeSpinsRef.current > 0
                ? `FS ${freeSpinsRef.current} · ${Math.max(1, globalMultRef.current)}×`
                : `${Math.max(1, globalMultRef.current)}× MULT`
            updateTopBadges(waysLabel, rightText, freeSpinsRef.current > 0 || globalMultRef.current > 1, megPulse)
          }
          return
        }

        active.elapsed += dt
        const duration = speedDurations[active.speed]
        const reelTop = frameY + pad
        const heights = getColumnHeights(active.result)
        const anticipationSet = new Set(active.result.anticipationReels)
        const scatterSym = template.symbols.find((s) => s.kind === 'scatter')
        let allStopped = true
        let primaryAnticipationCol = -1
        const activeAnticipationCols: number[] = []

        winLineOverlay.clear()

        for (let column = 0; column < template.reels; column += 1) {
          const extraWait =
            active.speed === 'instant'
              ? 0
              : active.result.anticipationReels.filter((c) => c <= column).length * (active.speed === 'turbo' ? 0.16 : 0.38)
          const scheduledStopAt = active.speed === 'instant' ? 0 : duration * (0.54 + column * 0.095) + extraWait
          const wasStopped = active.stopped[column]
          if (!wasStopped && active.elapsed >= scheduledStopAt) {
            active.stopped[column] = true
            active.stopTimes[column] = active.elapsed
          }
          if (!wasStopped && active.stopped[column] && active.speed !== 'instant' && !active.slammed) {
            const activeH = Math.min(heights[column] ?? template.rows, active.result.grid[column]?.length ?? template.rows)
            const hasScatter = Boolean(
              scatterSym && active.result.grid[column]?.slice(0, activeH).includes(scatterSym.id),
            )
            if (hasScatter && !active.scatterSoundCols.has(column)) {
              active.scatterSoundCols.add(column)
              playSound('slotScatter', { step: active.scatterSoundCount })
              active.scatterSoundCount += 1
            } else {
              playSound('slotStop', { pan: ((column / Math.max(1, template.reels - 1)) - 0.5) * 0.45 })
            }
          }

          const stopAt = active.stopTimes[column] >= 0 ? active.stopTimes[column] : scheduledStopAt
          const columnContainer = columnContainers[column]
          if (columnContainer) {
            const settleDur = active.slammed ? 0.18 : 0.24
            const settle = active.stopped[column] ? Math.min(1, Math.max(0, (active.elapsed - stopAt) / settleDur)) : 0
            const bounceAmp = active.slammed ? 0.095 : 0.065
            const overshoot = Math.sin(settle * Math.PI) * (1 - settle) * bounceAmp
            columnContainer.scale.y = 1 + overshoot
            columnContainer.position.y =
              reelTop + (active.stopped[column] ? -overshoot * (active.slammed ? 26 : 22) : Math.sin(active.elapsed * 32 + column) * 3)
          }

          if (!active.stopped[column]) {
            allStopped = false
            if (anticipationSet.has(column)) {
              const prevStopped = column === 0 || active.stopped[column - 1]
              if (prevStopped && primaryAnticipationCol < 0) {
                primaryAnticipationCol = column
                if (!active.anticipationPlayedCols.has(column) && active.speed !== 'instant') {
                  active.anticipationPlayedCols.add(column)
                  playSound('slotAnticipation')
                }
              }
              if (primaryAnticipationCol >= 0) {
                activeAnticipationCols.push(column)
              }
            }

            const cycle = Math.floor(active.elapsed * (anticipationSet.has(column) ? 28 : 22) + column * 3)
            if (cycle !== active.lastCycle[column]) {
              active.lastCycle[column] = cycle
              const activeRows = heights[column] ?? template.rows
              const dynH = getColumnCellHeight(column, heights)
              const colCells = columnViews[column] ?? []
              for (let row = 0; row < colCells.length; row += 1) {
                const cell = colCells[row]
                if (row >= activeRows) {
                  cell.container.visible = false
                  continue
                }
                cell.container.visible = true
                cell.container.pivot.set(cellW / 2, dynH / 2)
                cell.container.position.set(cellW / 2, row * (dynH + gap) + dynH / 2)
                cell.container.scale.set(1)
                cell.container.alpha = 1
                const symbol = template.symbols[(cycle + row + column) % template.symbols.length]
                cell.label.text = symbol.label
                cell.coinContainer.visible = false
                drawCell(cell, symbolColor(cycle + row), false, cellW, dynH, atm.rim)
                setArtwork(cell, getSymbolTextureKey(symbol), cellW, dynH)
              }
            }
          }
        }

        if (allStopped) {
          if (active.allStoppedAt === null) {
            active.allStoppedAt = active.elapsed
          }
          active.postStopElapsed += dt
          anticipationOverlay.clear()
        } else {
          drawScatterAnticipation(
            activeAnticipationCols,
            primaryAnticipationCol,
            active.result.grid,
            heights,
            active.stopped,
            active.elapsed,
          )
        }

        currentReelHeights = heights
        showSettledWinPulse = allStopped

        let leftHeaderText: string
        if (template.mechanicFamily === 'megaways') {
          if (allStopped) {
            leftHeaderText = `WAYS: ${active.result.waysToWin.toLocaleString()}`
          } else {
            let liveWays = 1
            for (let c = 0; c < template.reels; c += 1) {
              if (active.stopped[c]) {
                liveWays *= heights[c] ?? template.rows
              } else {
                const span = (template.maxRows ?? 6) - (template.minRows ?? 2) + 1
                liveWays *= (template.minRows ?? 2) + ((Math.floor(active.elapsed * 18 + c * 5)) % span)
              }
            }
            leftHeaderText = `WAYS: ${liveWays.toLocaleString()}`
          }
        } else if (active.result.cascades.length > 0 && allStopped) {
          leftHeaderText = `CASCADE ${active.cascadeBadgeMult}×`
        } else if (active.result.collectorTotal > 0 && allStopped) {
          leftHeaderText = `COLLECT +${active.result.collectorTotal.toFixed(0)}`
        } else if (active.result.duelMultipliers.length > 0 && allStopped) {
          leftHeaderText = `VS · ${active.result.duelMultipliers.reduce((s, d) => s + d.value, 0)}×`
        } else {
          leftHeaderText = template.mechanicBadge
        }

        const rightText =
          freeSpinsRef.current > 0
            ? `FS ${freeSpinsRef.current} · ${Math.max(1, globalMultRef.current)}×`
            : `${active.result.effectiveMultiplier.toFixed(active.result.effectiveMultiplier % 1 === 0 ? 0 : 1)}× MULT`
        updateTopBadges(
          leftHeaderText,
          rightText,
          allStopped && (active.result.totalPayout > 0 || freeSpinsRef.current > 0),
          0.5 + 0.5 * Math.sin(active.elapsed * 10),
        )

        const cascades = active.result.cascades
        const runCascadePhysics = allStopped && cascades.length > 0 && active.speed !== 'instant'
        const turboScale = active.speed === 'turbo' ? 0.65 : 1.0
        const phaseADur = 0.22 * turboScale
        const phaseBDur = 0.26 * turboScale
        const stepCycleDur = phaseBDur + phaseADur

        let totalPostStopDur = active.speed === 'instant' ? 0 : 0.28 * turboScale

        if (allStopped && active.speed !== 'instant') {
          if (active.result.collectedValues.length > 0 && !active.collectPlayed) {
            active.collectPlayed = true
            playSound('slotCollect')
          }
          if (active.result.collectedValues.length > 0) {
            totalPostStopDur = Math.max(totalPostStopDur, 0.44 * turboScale)
          }

          if (active.result.duelMultipliers.length > 0 && !active.duelSlamPlayed) {
            active.duelSlamPlayed = true
            if (active.result.duelShowdowns && active.result.duelShowdowns.length > 0) {
              playSound('slotDuelShot')
              triggerShake(6, 0.3)
            } else {
              playSound('slotSlam')
              triggerShake(4, 0.22)
            }
          }
          if (active.result.duelMultipliers.length > 0) {
            totalPostStopDur = Math.max(totalPostStopDur, 0.54 * turboScale)
          }

          // Trigger signature mechanic bespoke SFX & camera micro-shake once per spin
          if (!active.signatureSfxPlayed) {
            active.signatureSfxPlayed = true
            const res = active.result
            if (res.splitCells && res.splitCells.length > 0) {
              playSound('slotKatanaSlash', { step: Math.min(6, res.splitCells.length) })
              triggerShake(5.5, 0.26)
            }
            if (res.nudgeReels && res.nudgeReels.length > 0) {
              playSound('slotNudge', { step: res.nudgeReels[0].steps })
              triggerShake(3.5, 0.2)
            }
            if (res.syncedReels && res.syncedReels.length >= 2) {
              playSound('slotThunder')
              triggerShake(5, 0.26)
            }
            if (res.chargeMeter && res.chargeMeter.stage > 0) {
              playSound('slotMeterCharge', { step: res.chargeMeter.stage })
            }
            if (res.bookExpandedReels && res.bookExpandedReels.length > 0) {
              playSound('slotBookFlip', { step: res.bookExpandedReels.length })
              triggerShake(4, 0.24)
            }
            if (res.mysteryRevealedSymbolId) {
              playSound('slotMystery')
            }
            if (res.bonusWheelMultiplier) {
              playSound('slotWheelLand')
            }
            if (res.sandstormTriggered) {
              playSound('slotMystery')
              triggerShake(5, 0.28)
            }
            if (res.multiplierSpots && Object.keys(res.multiplierSpots).length > 0 && res.totalPayout > 0) {
              const peak = Math.max(...Object.values(res.multiplierSpots))
              playSound('slotSpotDouble', { step: Math.min(8, Math.floor(Math.log2(Math.max(2, peak)))) })
            }
            if (res.holdAndWin?.triggered) {
              playSound('slotHoldFill', { step: res.holdAndWin.lockedCoins.length })
            }
          }

          if (active.result.bonusWheelMultiplier) {
            totalPostStopDur = Math.max(totalPostStopDur, 0.65 * turboScale)
          }
          if (active.result.bookExpandedReels && active.result.bookExpandedReels.length > 0) {
            totalPostStopDur = Math.max(totalPostStopDur, 0.52 * turboScale)
          }

          if (!runCascadePhysics && active.result.totalPayout > 0 && !active.winLinePlayed) {
            active.winLinePlayed = true
            playSound('slotWinLine')
          }

          // Celebratory gold coin fountain + jackpot/coin shower SFX on >= 10x hits
          if (
            !active.coinFountainSpawned &&
            active.result.stake > 0 &&
            (active.result.totalPayout >= active.result.stake * 10 || active.result.jackpotDrop)
          ) {
            active.coinFountainSpawned = true
            const multRatio = active.result.totalPayout / active.result.stake
            spawnCoinFountain(multRatio >= 25 ? 36 : 24)
            triggerShake(multRatio >= 25 ? 7 : 4.5, 0.34)
            if (active.result.jackpotDrop || multRatio >= 50) {
              playSound('slotJackpot')
            } else {
              playSound('slotCoinShower')
            }
          }

          if (active.result.totalPayout > 0 && !active.orbsSpawnedSteps.has(0)) {
            active.orbsSpawnedSteps.add(0)
            const initialGrid = cascades.length > 0 ? cascades[0].grid : active.result.grid
            if (spawnMultiplierOrbsForGrid(initialGrid, heights, active.result, 0, active.speed)) {
              active.hasFlyingOrbs = true
            }
          }
        }

        const coinLockProgress = Math.min(1, active.postStopElapsed / (0.38 * turboScale))
        const duelAnimProgress = Math.min(1, active.postStopElapsed / (0.32 * turboScale))

        if (runCascadePhysics) {
          const t = active.postStopElapsed
          const totalCascades = cascades.length
          totalPostStopDur = Math.max(
            totalPostStopDur,
            phaseADur + (totalCascades - 1) * stepCycleDur + 0.22 * turboScale,
          )

          let activeStepIdx = 0
          let inDropPhase = false
          let localT = t

          if (t < phaseADur) {
            activeStepIdx = 0
            inDropPhase = false
            localT = t
          } else if (totalCascades > 1) {
            const afterFirst = t - phaseADur
            const rawStep = 1 + Math.floor(afterFirst / stepCycleDur)
            if (rawStep < totalCascades) {
              activeStepIdx = rawStep
              const rem = afterFirst - (rawStep - 1) * stepCycleDur
              if (rem < phaseBDur) {
                inDropPhase = true
                localT = rem
              } else {
                inDropPhase = false
                localT = rem - phaseBDur
              }
            } else {
              activeStepIdx = totalCascades - 1
              inDropPhase = false
              localT = phaseADur
            }
          } else {
            activeStepIdx = 0
            inDropPhase = false
            localT = phaseADur
          }

          const step = cascades[activeStepIdx]
          currentGrid = step.grid

          if (activeStepIdx > 0 && !inDropPhase && !active.orbsSpawnedSteps.has(activeStepIdx)) {
            active.orbsSpawnedSteps.add(activeStepIdx)
            if (spawnMultiplierOrbsForGrid(step.grid, heights, active.result, activeStepIdx, active.speed)) {
              active.hasFlyingOrbs = true
            }
          }

          if (activeStepIdx > 0 || totalCascades === 1) {
            if (active.cascadeBadgeStep !== activeStepIdx) {
              active.cascadeBadgeStep = activeStepIdx
              active.cascadeBadgeAnim = 0
              active.cascadeBadgeMult = step.cascadeMultiplier
            } else {
              active.cascadeBadgeAnim += dt
            }
            updateCascadeBadge(step.cascadeMultiplier, active.cascadeBadgeAnim, 1)
          } else {
            cascadeBadgeContainer.visible = false
          }

          if (inDropPhase && activeStepIdx > 0) {
            const prevStep = cascades[activeStepIdx - 1]
            const rawDrops = computeCascadeDropMap(
              prevStep.winningCells,
              heights,
              template.reels,
              template.rows,
              getColumnCellHeight,
              gap,
            )
            const animatedDrops = new Map<string, number>()
            for (const [key, maxDropPx] of rawDrops.entries()) {
              const colIdx = Number(key.split(':')[0]) || 0
              const colDelay = colIdx * 0.014 * turboScale
              const u = Math.max(0, Math.min(1, (localT - colDelay) / Math.max(0.05, phaseBDur - colDelay)))
              const eased = easeOutBackSubtle(u)
              animatedDrops.set(key, maxDropPx * (1 - eased))
            }
            renderSymbols(step.grid, heights, false, active.stopped, active.result, [], {
              pulseCells: new Set<string>(),
              pulseScale: 1,
              pulseAlpha: 1,
              dropOffsets: animatedDrops,
            }, coinLockProgress)
            winLineOverlay.clear()
          } else {
            const phaseU = Math.min(1, localT / Math.max(0.01, phaseADur))
            const isFinalStep = activeStepIdx === totalCascades - 1
            const pulseSet = new Set(step.winningCells.map(([c, r]) => `${c}:${r}`))

            if (phaseU >= 0.72 && !active.cascadeBurstPlayed.has(activeStepIdx)) {
              active.cascadeBurstPlayed.add(activeStepIdx)
              spawnCascadeShatterBurst(step.winningCells, heights)
              playSound('slotCascade', { step: activeStepIdx })
              if (activeStepIdx >= 2) triggerShake(3.2, 0.16)
            }

            let pulseScale = 1
            let pulseAlpha = 1
            if (phaseU < 0.72) {
              const rise = phaseU / 0.72
              pulseScale = 1 + 0.16 * Math.sin(rise * (Math.PI / 2))
            } else if (!isFinalStep) {
              const shatterU = (phaseU - 0.72) / 0.28
              pulseScale = 1.16 * (1 - shatterU * 0.85)
              pulseAlpha = Math.max(0, 1 - shatterU)
            } else {
              const settleU = (phaseU - 0.72) / 0.28
              pulseScale = 1.16 - 0.16 * settleU
              pulseAlpha = 1
            }

            renderSymbols(
              step.grid,
              heights,
              false,
              active.stopped,
              active.result,
              step.winningCells,
              {
                pulseCells: pulseSet,
                pulseScale,
                pulseAlpha,
                dropOffsets: new Map<string, number>(),
              },
              coinLockProgress,
            )
            drawWinLinePulses(active.result, heights, active.elapsed, step.winningCells)
          }
          renderExpandedWildOverlays(active.result, false)
        } else {
          if (!allStopped) {
            cascadeBadgeContainer.visible = false
          }
          currentGrid = active.result.grid
          renderSymbols(
            active.result.grid,
            heights,
            !allStopped,
            active.stopped,
            active.result,
            undefined,
            undefined,
            coinLockProgress,
          )
          if (allStopped && active.result.totalPayout > 0) {
            drawWinLinePulses(active.result, heights, active.elapsed)
          }
          renderExpandedWildOverlays(active.result, allStopped, duelAnimProgress, active.elapsed)
          if (
            allStopped &&
            !active.cascadeBurstPlayed.has(0) &&
            active.result.winningCells.length > 0 &&
            active.speed !== 'instant'
          ) {
            active.cascadeBurstPlayed.add(0)
            spawnGoldenBurst(active.result.winningCells, heights)
          }
        }

        renderSignatureOverlays(active.result, heights, allStopped, active.elapsed, active.postStopElapsed)

        if (active.hasFlyingOrbs) {
          totalPostStopDur = Math.max(totalPostStopDur, active.speed === 'turbo' ? 0.54 : 0.82)
        }

        const counterProgress =
          active.speed === 'instant'
            ? 1
            : allStopped
              ? Math.min(1, active.postStopElapsed / Math.max(0.25, totalPostStopDur * 0.9))
              : 0
        const easedCounter = 1 - Math.pow(1 - counterProgress, 3)
        winCounter.text = `${(active.result.totalPayout * easedCounter).toFixed(2)} GC`

        const pulse = 0.85 + Math.sin(active.elapsed * 7) * 0.08
        glow.alpha = allStopped ? pulse : 0.92
        spotlight.alpha = allStopped && active.result.totalPayout > 0 ? 0.65 + Math.sin(active.elapsed * 5) * 0.25 : 0.2

        streaks.clear()
        if (!allStopped) {
          for (let stripe = 0; stripe < 8; stripe += 1) {
            const y = frameY + pad + ((active.elapsed * 260 + stripe * 32) % Math.max(1, frameH - pad * 2))
            streaks.rect(frameX + pad, y, frameW - pad * 2, 2)
            streaks.fill({ color: atm.glow, alpha: 0.05 + stripe * 0.008 })
          }
        }

        const readyToFinish =
          allStopped &&
          (active.speed === 'instant' || (active.postStopElapsed >= totalPostStopDur && flyingOrbs.length === 0))

        if (readyToFinish) {
          columnContainers.forEach((col) => {
            col.scale.y = 1
            col.position.y = reelTop
          })
          anticipationOverlay.clear()
          lastSettledEval = active.result
          showSettledWinPulse = active.result.totalPayout > 0 || active.result.duelMultipliers.length > 0
          settledCascadeBadgeFade = cascadeBadgeContainer.visible ? 1.4 : 0

          if (active.result.cascades.length > 0) {
            currentGrid = active.result.cascades[active.result.cascades.length - 1].grid
          } else {
            currentGrid = active.result.grid
          }
          renderSymbols(
            currentGrid,
            heights,
            false,
            Array.from({ length: template.reels }, () => true),
            active.result,
            active.result.cascades.length > 0
              ? active.result.cascades[active.result.cascades.length - 1].winningCells
              : active.result.winningCells,
            undefined,
            1,
          )
          renderExpandedWildOverlays(active.result, showSettledWinPulse, 1, idleClock)
          renderSignatureOverlays(active.result, heights, true, idleClock, totalPostStopDur)

          if (active.result.totalPayout > 0) {
            drawWinLinePulses(active.result, heights, idleClock)
          } else {
            winLineOverlay.clear()
          }
          winCounter.text = `${active.result.totalPayout.toFixed(2)} GC`
          const finishedResult = active.result
          spinRef.current = null
          playSound(finishedResult.totalPayout > 0 ? 'win' : 'lose')
          onCompleteRef.current?.(finishedResult)
        }
      }

      app.ticker.add(ticker)
      const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null
      observer?.observe(host)
      ;(app as Application & { __slotObserver?: ResizeObserver; __slotTicker?: typeof ticker }).__slotObserver = observer ?? undefined
      ;(app as Application & { __slotObserver?: ResizeObserver; __slotTicker?: typeof ticker }).__slotTicker = ticker
    }
    void init()
    return () => {
      cancelled = true
      readyRef.current = false
      queuedSpinRef.current = null
      const internal = app as Application & { __slotObserver?: ResizeObserver; __slotTicker?: (ticker: { deltaTime: number }) => void }
      internal.__slotObserver?.disconnect()
      if (internal.__slotTicker) app.ticker.remove(internal.__slotTicker)
      flyingOrbs.forEach((orb) => {
        try { orb.container.destroy({ children: true }) } catch { /* ignore */ }
      })
      flyingOrbs.length = 0
      burstPool.forEach((p) => {
        try { p.gfx.destroy() } catch { /* ignore */ }
      })
      burstPool.length = 0
      ambientPool.length = 0
      proceduralTextures.forEach((tex) => {
        try { tex.destroy(true) } catch { /* ignore */ }
      })
      app.destroy(true, { children: true, texture: false, context: true })
      appRef.current = null
      spinRef.current = null
      if (host) host.replaceChildren()
    }
  }, [ariaLabel, startSpinInternal, template])

  const shimmerCols = template.reels
  const shimmerRows = Math.min(template.rows, 5)

  return (
    <div
      className={className}
      style={{
        position: 'relative',
        width: '100%',
        minHeight: 380,
        background: themeSpec.backdropGradient,
        overflow: 'hidden',
      }}
    >
      {/* Widescreen themed backdrop image with smooth crossfade & graceful fallback */}
      {!backdropFailed && (
        <img
          src={backdropUrl}
          alt=""
          aria-hidden="true"
          onLoad={() => setBackdropLoaded(true)}
          onError={() => setBackdropFailed(true)}
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover transition-opacity duration-500"
          style={{ opacity: backdropLoaded ? 0.44 : 0 }}
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: themeSpec.vignette }}
      />

      <div
        ref={hostRef}
        aria-label={ariaLabel}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          opacity: texturesReady ? 1 : 0,
          transition: 'opacity 180ms ease-out',
        }}
      />
      {!texturesReady && (
        <div
          role="status"
          aria-label={`Loading ${template.title} cabinet textures`}
          className="pointer-events-none absolute inset-0 flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-gradient-to-b from-[#0b1320]/90 via-[#09101b]/90 to-[#060a12]/90 p-4"
        >
          <div className="flex items-center justify-between">
            <div className="h-5 w-28 animate-pulse rounded-full bg-slate-800/90" />
            <div className="h-4 w-36 animate-pulse rounded-full bg-slate-700/80" />
            <div className="h-5 w-20 animate-pulse rounded-full bg-slate-800/90" />
          </div>
          <div
            className="my-3 grid flex-1 gap-2 rounded-xl border border-slate-700/50 bg-[#0d1624]/90 p-3"
            style={{ gridTemplateColumns: `repeat(${shimmerCols}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: shimmerCols * shimmerRows }, (_, idx) => (
              <div
                key={idx}
                className="animate-pulse rounded-lg border border-slate-700/40 bg-gradient-to-br from-slate-800/85 via-slate-700/50 to-slate-900/90"
                style={{ animationDelay: `${(idx % shimmerCols) * 90}ms` }}
              />
            ))}
          </div>
          <div className="mx-auto h-3 w-64 animate-pulse rounded-full bg-slate-800/80" />
        </div>
      )}
    </div>
  )
})

PixiSlotCabinet.displayName = 'PixiSlotCabinet'
