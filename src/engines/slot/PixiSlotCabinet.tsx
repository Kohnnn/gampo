import { Application, Assets, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { playSound } from '../../core/audio'
import { getSlotTemplate, type SlotAtmosphere, type SlotTemplateId } from './slotTemplates'
import { spinSlot, type SlotEvaluation, type SpinSlotOptions } from './slotMath'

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
  allStoppedAt: number | null
  postStopElapsed: number
  cascadeBurstPlayed: Set<number>
  cascadeBadgeStep: number
  cascadeBadgeAnim: number
  cascadeBadgeMult: number
  duelSlamPlayed: boolean
  collectPlayed: boolean
  winLinePlayed: boolean
  orbsSpawnedSteps: Set<number>
  hasFlyingOrbs: boolean
  settleTime: number
}

type QueuedSpin = {
  speed?: SlotSpinSpeed
  options?: SpinSlotOptions
}

const speedDurations: Record<SlotSpinSpeed, number> = { normal: 1.75, turbo: 0.72, instant: 0 }
const panelBg = 0x111827
const MULTIPLIER_ORB_VALUES = [2, 5, 10, 25, 50] as const
const symbolColor = (index: number) => [0xf5c451, 0x63d7c4, 0xf59e0b, 0x93c5fd, 0xc4b5fd, 0xfda4af][index % 6]

function hexColor(color: number): string {
  return `#${Math.max(0, Math.min(0xffffff, Math.floor(color))).toString(16).padStart(6, '0')}`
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
        // Incoming symbol drops from above the top frame edge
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

  // Soft atmospheric aura behind the emblem
  const aura = ctx.createRadialGradient(128, 128, 18, 128, 128, 114)
  aura.addColorStop(0, `${glowHex}55`)
  aura.addColorStop(0.65, `${rimHex}1a`)
  aura.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = aura
  ctx.beginPath()
  ctx.arc(128, 128, 114, 0, Math.PI * 2)
  ctx.fill()

  // Chamfered metallic badge backing plate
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

  // Outer metallic bevel border
  const borderGrad = ctx.createLinearGradient(pad, pad, size - pad, size - pad)
  borderGrad.addColorStop(0, hiHex)
  borderGrad.addColorStop(0.45, rimHex)
  borderGrad.addColorStop(1, glowHex)
  ctx.lineWidth = 7
  ctx.strokeStyle = borderGrad
  ctx.stroke()

  // Inner chamfer hairline
  ctx.beginPath()
  ctx.roundRect(pad + 10, pad + 10, w - 20, h - 20, r - 8)
  ctx.lineWidth = 2
  ctx.strokeStyle = `${hiHex}66`
  ctx.stroke()

  // Corner brass rivets for crisp vault/metallic polish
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

  // Crisp high-contrast metallic "10" typography (generous horizontal margin, never clipped)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '900 124px "Arial Black", Impact, Arial, sans-serif'

  // Deep drop shadow
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)'
  ctx.shadowBlur = 16
  ctx.shadowOffsetY = 8
  ctx.lineJoin = 'round'
  ctx.lineWidth = 14
  ctx.strokeStyle = '#120d06'
  ctx.strokeText(label, 126, 134, 178)
  ctx.restore()

  // Rim stroke
  ctx.lineJoin = 'round'
  ctx.lineWidth = 6
  ctx.strokeStyle = rimHex
  ctx.strokeText(label, 126, 134, 178)

  // Multi-stop metallic gradient fill
  const textGrad = ctx.createLinearGradient(0, 68, 0, 194)
  textGrad.addColorStop(0, '#ffffff')
  textGrad.addColorStop(0.22, hiHex)
  textGrad.addColorStop(0.55, rimHex)
  textGrad.addColorStop(0.82, glowHex)
  textGrad.addColorStop(1, hiHex)
  ctx.fillStyle = textGrad
  ctx.fillText(label, 126, 134, 178)

  // Subtle top specular highlight pass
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
    alpha: cascadeGlow || expandedWild ? 0.99 : highlighted ? 0.98 : 0.95,
  })
  view.panel.stroke({
    color: cascadeGlow ? 0xfff3b0 : expandedWild || highlighted ? rimColor : 0x293448,
    width: cascadeGlow ? 3.2 : expandedWild ? 2.6 : highlighted ? 2.4 : 1,
    alpha: cascadeGlow ? 1 : 0.92,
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

  // Keep fallback text hidden by default so textured reels never flash text boxes.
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

  // Brushed-gold Hold & Win sticky coin medallion container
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

function drawStickyCoinMedallion(
  cell: CellView,
  value: number,
  cellW: number,
  cellH: number,
  lockProgress: number,
) {
  const radius = Math.min(21, Math.max(13, Math.min(cellW, cellH) * 0.24))
  const cx = cellW / 2
  const cy = Math.max(radius + 3, cellH - radius - 4)

  cell.coinContainer.visible = true
  cell.coinContainer.position.set(cx, cy)

  const popScale = lockProgress < 1 ? 1 + Math.sin(lockProgress * Math.PI) * 0.28 : 1
  cell.coinContainer.scale.set(popScale)

  cell.coinBg.clear()
  // Soft dark drop halo for contrast over any symbol artwork
  cell.coinBg.circle(0, 1.5, radius + 2.5)
  cell.coinBg.fill({ color: 0x05080f, alpha: 0.72 })

  // Outer brushed-gold beveled rim
  cell.coinBg.circle(0, 0, radius)
  cell.coinBg.fill({ color: 0xf5c84b, alpha: 0.99 })
  cell.coinBg.stroke({ color: 0xfff5c2, width: 1.8, alpha: 0.95 })

  // Inner metallic gold coin face
  cell.coinBg.circle(0, 0, Math.max(4, radius - 3))
  cell.coinBg.fill({ color: 0xd99b1e, alpha: 0.98 })
  cell.coinBg.stroke({ color: 0x7c4a03, width: 1.2, alpha: 0.85 })

  // Top specular gleam crescent
  cell.coinBg.ellipse(0, -radius * 0.34, radius * 0.56, radius * 0.24)
  cell.coinBg.fill({ color: 0xfffbe0, alpha: 0.42 })

  cell.coinText.text = `${value}×`
  cell.coinText.style.fontSize = radius >= 18 ? 11.5 : 9.5
  cell.coinText.position.set(0, 0.5)

  // Metallic lock-in flash ring & diagonal sheen
  cell.coinFlash.clear()
  if (lockProgress < 1) {
    const flashAlpha = Math.max(0, 1 - lockProgress)
    cell.coinFlash.circle(0, 0, radius + lockProgress * radius * 0.95)
    cell.coinFlash.stroke({ color: 0xfff7cc, width: 2.6 * flashAlpha + 0.5, alpha: flashAlpha * 0.92 })
    cell.coinFlash.circle(0, 0, radius)
    cell.coinFlash.fill({ color: 0xffffff, alpha: flashAlpha * 0.52 })
  }
}

export const PixiSlotCabinet = forwardRef<PixiSlotCabinetHandle, PixiSlotCabinetProps>(function PixiSlotCabinet({
  templateId = 'vault-rush',
  stake = 1,
  spinSpeed = 'normal',
  freeSpins = 0,
  globalMultiplier = 1,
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
  const [texturesReady, setTexturesReady] = useState(false)
  const template = getSlotTemplate(templateId)

  useEffect(() => { onCompleteRef.current = onSpinComplete }, [onSpinComplete])
  useEffect(() => { stakeRef.current = stake }, [stake])
  useEffect(() => { speedRef.current = spinSpeed }, [spinSpeed])
  useEffect(() => { freeSpinsRef.current = freeSpins }, [freeSpins])
  useEffect(() => { globalMultRef.current = globalMultiplier }, [globalMultiplier])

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
      allStoppedAt: speed === 'instant' ? 0 : null,
      postStopElapsed: 0,
      cascadeBurstPlayed: new Set<number>(),
      cascadeBadgeStep: -1,
      cascadeBadgeAnim: 0,
      cascadeBadgeMult: 1,
      duelSlamPlayed: false,
      collectPlayed: false,
      winLinePlayed: false,
      orbsSpawnedSteps: new Set<number>(),
      hasFlyingOrbs: false,
      settleTime: speedDurations[speed] + anticipationExtra,
    }
    playSound('slotStart')
  }, [template.id, template.reels])

  const slamStopInternal = useCallback(() => {
    const active = spinRef.current
    if (!active) return
    // Do not interrupt if reels have already stopped and we are in cascade/win settle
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
    const cabinet = new Container()
    const reelClipMask = new Graphics()
    const reelLayer = new Container()
    reelLayer.mask = reelClipMask
    const overlayLayer = new Container()
    const fxLayer = new Container()
    const particles = new Container()
    stage.addChild(cabinet, reelClipMask, reelLayer, overlayLayer, fxLayer, particles)

    const columnViews: CellView[][] = []
    const columnContainers: Container[] = []
    const winLineOverlay = new Graphics()
    const anticipationOverlay = new Graphics()
    const expandedWildLayer = new Container()
    overlayLayer.addChild(winLineOverlay, anticipationOverlay, expandedWildLayer)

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

    const glow = new Graphics()
    const spotlight = new Graphics()
    const streaks = new Graphics()
    const sparkles = Array.from({ length: 24 }, () => new Graphics())
    const burstPool: BurstParticle[] = []
    const flyingOrbs: FlyingMultiplierOrb[] = []

    const atm = template.atmosphere

    const title = new Text({
      text: template.title.toUpperCase(),
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 14,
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
      text: template.mechanicFamily === 'megaways' ? 'WAYS: 46,656' : template.mechanicLabel.toUpperCase(),
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 10,
        fontWeight: '800',
        fill: atm.highlight,
        letterSpacing: 0.8,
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
        fontSize: 10,
        fill: 0x9ca3af,
        align: 'center',
        wordWrap: true,
        wordWrapWidth: 560,
      }),
    })
    disclosure.anchor.set(0.5, 0.5)

    let width = 640
    let height = 436
    let frameX = 12
    let frameY = 48
    let frameW = 616
    let frameH = 364
    let cellW = 110
    let cellH = 108
    const pad = 8
    const gap = 6
    let initialized = false
    let idleClock = 0
    let winImpactPulse = 0
    let settledCascadeBadgeFade = 0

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
      return Math.max(28, (frameH - pad * 2 - gap * (rowsForCol - 1)) / rowsForCol)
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
      // Never flash text box while texture is resolving; only reveal text on true load failure.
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

    const updateTopBadges = (
      leftLabel: string,
      rightLabel: string,
      highlightRight: boolean,
      megawaysGlowPulse = 0,
    ) => {
      leftBadgeText.text = leftLabel
      const leftW = Math.min(200, Math.max(88, leftBadgeText.width + 18))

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
      leftBadgeBg.fill({ color: atm.surface, alpha: 0.94 })
      leftBadgeBg.stroke({
        color: template.mechanicFamily === 'megaways' ? 0xffe57f : atm.rim,
        width: template.mechanicFamily === 'megaways' ? 1.6 : 1.2,
        alpha: template.mechanicFamily === 'megaways' ? 0.95 : 0.65,
      })
      leftBadgeText.style.fill = template.mechanicFamily === 'megaways' ? 0xfff5c2 : atm.highlight
      leftBadgeText.position.set(frameX + 9, 23)

      rightBadgeText.text = rightLabel
      const rightW = Math.min(148, Math.max(66, rightBadgeText.width + 16))
      rightBadgeBg.clear()
      rightBadgeBg.roundRect(frameX + frameW - rightW, 12, rightW, 22, 11)
      rightBadgeBg.fill({ color: highlightRight ? atm.rim : atm.surface, alpha: 0.95 })
      rightBadgeBg.stroke({ color: atm.rim, width: 1.2, alpha: 0.8 })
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
      // Outer golden halo
      cascadeBadgeBg.roundRect(-bw / 2 - 4, -bh / 2 - 4, bw + 8, bh + 8, 19)
      cascadeBadgeBg.fill({ color: atm.rim, alpha: 0.25 })
      // Main pill body
      cascadeBadgeBg.roundRect(-bw / 2, -bh / 2, bw, bh, 15)
      cascadeBadgeBg.fill({ color: 0xffd24d, alpha: 0.98 })
      cascadeBadgeBg.stroke({ color: 0xffffff, width: 2.2, alpha: 0.95 })
      // Inner bottom shadow bevel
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

    const spawnCascadeShatterBurst = (cells: Array<[number, number]>, heights: number[]) => {
      const seen = new Set<string>()
      for (const [col, row] of cells) {
        const key = `${col}:${row}`
        if (seen.has(key)) continue
        seen.add(key)
        const { cx, cy } = getCellCenter(col, row, heights)
        // 10 radial spark particles per shattered winning cell (within 8–12 spec)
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

    const spawnMultiplierOrbsForGrid = (
      grid: string[][],
      heights: number[],
      result: SlotEvaluation,
      stepIndex: number,
      speed: SlotSpinSpeed,
    ): boolean => {
      const multSymbols = new Set(template.symbols.filter((s) => s.kind === 'multiplier').map((s) => s.id))
      if (multSymbols.size === 0) return false

      let spawned = 0
      const targetX = width / 2
      const targetY = 33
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

          const orbContainer = new Container()
          const orbGfx = new Graphics()
          // Fiery outer aura
          orbGfx.circle(0, 0, 26)
          orbGfx.fill({ color: 0xff6b00, alpha: 0.28 })
          orbGfx.circle(0, 0, 21)
          orbGfx.fill({ color: 0xffae00, alpha: 0.48 })
          // Core fiery orb
          orbGfx.circle(0, 0, 17)
          orbGfx.fill({ color: 0xff7a00, alpha: 0.98 })
          orbGfx.stroke({ color: 0xfff5c2, width: 2.4, alpha: 0.98 })
          // Specular highlight
          orbGfx.ellipse(-3, -6, 7.5, 3.8)
          orbGfx.fill({ color: 0xffffff, alpha: 0.55 })

          const orbLabel = new Text({
            text: `${orbValue}×`,
            style: new TextStyle({
              fontFamily: '"Arial Black", Arial, sans-serif',
              fontSize: 12,
              fontWeight: '900',
              fill: 0xffffff,
              stroke: { color: 0x3b1200, width: 3 },
              align: 'center',
            }),
          })
          orbLabel.anchor.set(0.5)
          orbContainer.addChild(orbGfx, orbLabel)
          orbContainer.position.set(cx, cy)
          multiplierOrbsLayer.addChild(orbContainer)

          // Arch sideways & upward so every orb traces a vivid quadratic Bezier arc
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
            delay: spawned * (speed === 'turbo' ? 0.05 : 0.085),
            duration: speed === 'turbo' ? 0.36 : 0.56,
            age: 0,
            trailTimer: 0,
            value: orbValue,
          })
          spawned += 1
        }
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

      // Golden animated connecting payline beams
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

          // Soft outer golden glow beam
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

          // Crisp luminous golden-white core line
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

      // Pulsing golden perimeter frames and node glints on winning cells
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

      // Outer electric-gold glow stroke
      g.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y)
      g.stroke({ color: 0xffc800, width: 5.5, alpha: alpha * 0.42, cap: 'round', join: 'round' })

      // Crisp white-gold lightning core
      g.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y)
      g.stroke({ color: 0xfffbe0, width: 1.8, alpha: alpha * 0.96, cap: 'round', join: 'round' })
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

      // Highlight already-landed scatter symbols with pulsing golden halos during spin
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
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 22)
      const boltTick = Math.floor(elapsed * 24)

      for (const col of activeAnticipationCols) {
        const isPrimary = col === primaryCol
        const intensity = isPrimary ? 1 : 0.58
        const ax = frameX + pad + col * (cellW + gap)

        // Outer electric-gold aura frame
        anticipationOverlay.roundRect(ax - 6, ay - 6, cellW + 12, colH + 12, 16)
        anticipationOverlay.stroke({ color: 0xffb700, width: 6.5, alpha: (0.2 + pulse * 0.28) * intensity })

        // Inner high-voltage electric-gold border + warm fill
        anticipationOverlay.roundRect(ax - 2.5, ay - 2.5, cellW + 5, colH + 5, 13)
        anticipationOverlay.stroke({ color: 0xffe97a, width: 2.8, alpha: (0.72 + pulse * 0.28) * intensity })
        anticipationOverlay.fill({ color: 0xffce00, alpha: (0.06 + pulse * 0.08) * intensity })

        // Crackling electric-gold lightning bolts along left & right rails
        drawLightningBolt(anticipationOverlay, ax - 2, ay + 4, ax - 2, ay + colH - 4, boltTick + col * 13, 6.5, intensity)
        drawLightningBolt(anticipationOverlay, ax + cellW + 2, ay + 4, ax + cellW + 2, ay + colH - 4, boltTick + col * 29 + 7, 6.5, intensity)

        if (isPrimary) {
          // Top & bottom arc flashes + vertical energy scanner beam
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

      const duelCols = new Map<number, number>()
      result.duelMultipliers.forEach((d) => duelCols.set(d.column, d.value))
      const cols = Array.from(new Set([...result.expandedWildReels, ...Array.from(duelCols.keys())]))
      if (cols.length === 0) return

      const expandT = 1 - Math.pow(1 - Math.max(0, Math.min(1, animProgress)), 3)
      const pulse = 0.5 + 0.5 * Math.sin(breathTime * 6)

      for (const col of cols) {
        const duelVal = duelCols.get(col)
        const colX = frameX + pad + col * (cellW + gap)
        const colY = frameY + pad
        const colH = frameH - pad * 2
        const curH = Math.max(28, colH * expandT)
        const curY = colY + (colH - curH) / 2

        // Full-column vertical expansion sweep with glowing border
        const frame = new Graphics()
        // Outer golden-accent aura
        frame.roundRect(colX - 4, curY - 4, cellW + 8, curH + 8, 14)
        frame.stroke({ color: atm.rim, width: 4.5, alpha: 0.28 + pulse * 0.24 })

        // Column body tint & crisp double metallic border
        frame.roundRect(colX - 2, curY - 2, cellW + 4, curH + 4, 12)
        frame.fill({ color: atm.rim, alpha: 0.16 + (1 - expandT) * 0.22 })
        frame.stroke({ color: 0xfff3b0, width: 2.6, alpha: 0.96 })

        // Energy leading-edge flash bars during vertical expansion sweep
        if (expandT < 0.99) {
          const edgeAlpha = Math.max(0, 1 - expandT)
          frame.roundRect(colX - 1, curY - 2, cellW + 2, 7, 3)
          frame.fill({ color: 0xffffff, alpha: 0.92 * edgeAlpha })
          frame.roundRect(colX - 1, curY + curH - 5, cellW + 2, 7, 3)
          frame.fill({ color: 0xffffff, alpha: 0.92 * edgeAlpha })
        }
        expandedWildLayer.addChild(frame)

        // Hacksaw VS · {N}× metallic crest banner across the column center
        if (animProgress >= 0.35) {
          const bannerT = Math.min(1, (animProgress - 0.35) / 0.35)
          const bannerScale = bannerT < 1 ? 1.36 - 0.36 * easeOutBackSubtle(bannerT) : 1
          const crest = new Container()
          crest.position.set(colX + cellW / 2, colY + colH / 2)
          crest.scale.set(bannerScale)

          const bannerW = Math.min(cellW + 8, Math.max(76, cellW - 2))
          const bannerH = 34
          const halfW = bannerW / 2
          const halfH = bannerH / 2
          const cut = 8

          const plate = new Graphics()
          // Dark drop shadow
          plate.poly([
            -halfW + cut, -halfH + 2,
            halfW - cut, -halfH + 2,
            halfW + 1, 2,
            halfW - cut, halfH + 2,
            -halfW + cut, halfH + 2,
            -halfW - 1, 2,
          ])
          plate.fill({ color: 0x05080f, alpha: 0.85 })

          // Brushed metallic dark-steel octagon crest with bright gold double rim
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

          // Inner gold hairline accent
          plate.poly([
            -halfW + cut + 3, -halfH + 3.5,
            halfW - cut - 3, -halfH + 3.5,
            halfW - 4, 0,
            halfW - cut - 3, halfH - 3.5,
            -halfW + cut + 3, halfH - 3.5,
            -halfW + 4, 0,
          ])
          plate.stroke({ color: 0xfff3b0, width: 1.1, alpha: 0.72 })

          const multLabel = new Text({
            text: duelVal !== undefined ? `VS · ${duelVal}×` : 'VS · WILD',
            style: new TextStyle({
              fontFamily: '"Arial Black", Impact, Arial, sans-serif',
              fontSize: bannerW < 88 ? 11.5 : 13,
              fontWeight: '900',
              fill: 0xfff3b0,
              stroke: { color: 0x070b14, width: 3 },
              letterSpacing: 0.6,
              align: 'center',
            }),
          })
          multLabel.anchor.set(0.5)
          crest.addChild(plate, multLabel)
          expandedWildLayer.addChild(crest)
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
      const collectorMap = new Map<string, number>()
      if (!isSpinning && stopped.every(Boolean) && activeResult?.collectedValues.length) {
        activeResult.collectedValues.forEach((c) => collectorMap.set(`${c.column}:${c.row}`, c.value))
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

          const collectedVal = collectorMap.get(cellKey)
          if (collectedVal !== undefined) {
            drawStickyCoinMedallion(cell, collectedVal, cellW, dynamicCellH, coinLockProgress)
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
      frameY = 48
      frameH = Math.max(220, height - frameY - 24)
      frameX = (width - frameW) / 2
      cellW = Math.max(34, (frameW - pad * 2 - gap * (template.reels - 1)) / template.reels)
      cellH = Math.max(32, (frameH - pad * 2 - gap * (template.rows - 1)) / template.rows)

      const reusableCabinetChildren = new Set([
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

      const backdrop = new Graphics()
      backdrop.roundRect(4, 4, width - 8, height - 8, 16)
      backdrop.fill({ color: atm.surfaceDeep, alpha: 0.98 })
      backdrop.stroke({ color: atm.rim, width: 1.8, alpha: 0.72 })
      cabinet.addChild(backdrop)

      glow.clear()
      glow.roundRect(frameX, frameY, frameW, frameH, 12)
      glow.fill({ color: atm.surface, alpha: 0.9 })
      glow.stroke({ color: atm.glow, width: 1.8, alpha: 0.65 })
      cabinet.addChild(glow)

      spotlight.clear()
      spotlight.roundRect(frameX + 3, frameY + 3, frameW - 6, frameH - 6, 10)
      spotlight.stroke({ color: atm.rim, width: 1.4, alpha: 0.28 })
      cabinet.addChild(spotlight)

      streaks.clear()
      cabinet.addChild(streaks)

      // Clip falling cascade symbols cleanly to the inner reel window
      reelClipMask.clear()
      reelClipMask.roundRect(frameX + pad - 3, frameY + pad - 3, frameW - pad * 2 + 6, frameH - pad * 2 + 6, 10)
      reelClipMask.fill(0xffffff)

      particles.removeChildren()
      sparkles.forEach((sparkle, index) => {
        sparkle.clear()
        sparkle.circle(
          frameX + 12 + ((index * 47) % Math.max(24, frameW - 24)),
          frameY + 12 + ((index * 29) % Math.max(24, frameH - 24)),
          1.4 + (index % 3),
        )
        sparkle.fill({ color: index % 2 ? atm.rim : atm.glow, alpha: 0.65 })
        sparkle.alpha = 0.08
        particles.addChild(sparkle)
      })

      title.position.set(width / 2, 7)
      cabinet.addChild(title)
      winCounter.position.set(width / 2, 33)
      cabinet.addChild(winCounter)

      cabinet.addChild(leftBadgeGlow, leftBadgeBg, leftBadgeText, rightBadgeBg, rightBadgeText)

      const defaultLeft =
        template.mechanicFamily === 'megaways'
          ? `WAYS: ${(lastSettledEval?.waysToWin ?? 46656).toLocaleString()}`
          : template.mechanicLabel.toUpperCase()
      const defaultRight =
        freeSpinsRef.current > 0
          ? `FS ${freeSpinsRef.current} · ${globalMultRef.current}×`
          : `${Math.max(1, globalMultRef.current)}× MULT`
      updateTopBadges(defaultLeft, defaultRight, freeSpinsRef.current > 0 || globalMultRef.current > 1, 0.4)

      disclosure.style.wordWrapWidth = Math.max(240, width - 36)
      disclosure.position.set(width / 2, height - 13)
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
        background: 0x030712,
        preference: 'webgl',
        resolution: Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1)),
        autoDensity: true,
      })
      if (cancelled || !host) {
        app.destroy(true, { children: true, texture: false, context: true })
        return
      }

      // Synthesize crisp metallic procedural rank textures for any clipped rank sprites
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

      // CRITICAL: Preload EVERY symbol sprite URL for the active template BEFORE drawing the initial visible reel frame!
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

        // Update radial sparks & trail particles
        for (let i = burstPool.length - 1; i >= 0; i -= 1) {
          const p = burstPool[i]
          p.life += dt
          p.gfx.position.x += p.vx * dt
          p.gfx.position.y += p.vy * dt
          p.vy += p.gravity * dt
          p.gfx.alpha = Math.max(0, 1 - p.life / p.maxLife)
          if (p.life >= p.maxLife) {
            p.gfx.destroy()
            burstPool.splice(i, 1)
          }
        }

        // Update flying fiery multiplier orbs along quadratic Bezier curves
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
            burstPool.push({
              gfx: ember,
              vx: (Math.random() - 0.5) * 26,
              vy: 14 + Math.random() * 18,
              life: 0,
              maxLife: 0.26,
              gravity: 40,
            })
          }

          if (u >= 1) {
            orb.container.destroy({ children: true })
            flyingOrbs.splice(i, 1)
            winImpactPulse = 1.0
            spawnRadialSparks(width / 2, 33, 10, 0xffe57f, 0xff8c00)
            playSound('slotWinLine')
          }
        }

        // Update radiant golden impact pulse around winCounter
        winImpactRing.clear()
        if (winImpactPulse > 0) {
          winImpactPulse = Math.max(0, winImpactPulse - dt * 2.4)
          const inv = 1 - winImpactPulse
          winImpactRing.ellipse(width / 2, 33, 38 + inv * 54, 12 + inv * 16)
          winImpactRing.stroke({ color: 0xffe57f, width: 3.4 * winImpactPulse + 0.5, alpha: winImpactPulse * 0.9 })
          winImpactRing.ellipse(width / 2, 33, 32 + inv * 24, 10 + inv * 8)
          winImpactRing.fill({ color: 0xffc800, alpha: winImpactPulse * 0.28 })
          winCounter.scale.set(1 + winImpactPulse * 0.34)
        } else {
          winCounter.scale.set(1)
        }

        const active = spinRef.current
        if (!active) {
          if (settledCascadeBadgeFade > 0) {
            settledCascadeBadgeFade = Math.max(0, settledCascadeBadgeFade - dt * 0.85)
            cascadeBadgeContainer.alpha = Math.min(1, settledCascadeBadgeFade)
            if (settledCascadeBadgeFade <= 0.01) cascadeBadgeContainer.visible = false
          }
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
              playSound('slotScatter')
            } else {
              playSound('slotStop')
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

        // Compute live glowing Megaways WAYS pill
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
          leftHeaderText = template.mechanicLabel.toUpperCase()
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

        // Post-stop signature mechanics & GPU cascade avalanche physics
        const cascades = active.result.cascades
        const runCascadePhysics = allStopped && cascades.length > 0 && active.speed !== 'instant'
        const turboScale = active.speed === 'turbo' ? 0.65 : 1.0
        const phaseADur = 0.22 * turboScale
        const phaseBDur = 0.26 * turboScale
        const stepCycleDur = phaseBDur + phaseADur

        let totalPostStopDur = active.speed === 'instant' ? 0 : 0.28 * turboScale

        if (allStopped && active.speed !== 'instant') {
          // Trigger Hold & Win sticky coin lock-in sound once
          if (active.result.collectedValues.length > 0 && !active.collectPlayed) {
            active.collectPlayed = true
            playSound('slotCollect')
          }
          if (active.result.collectedValues.length > 0) {
            totalPostStopDur = Math.max(totalPostStopDur, 0.44 * turboScale)
          }

          // Trigger Hacksaw VS expanding duel wild slam once
          if (active.result.duelMultipliers.length > 0 && !active.duelSlamPlayed) {
            active.duelSlamPlayed = true
            playSound('slotSlam')
          }
          if (active.result.duelMultipliers.length > 0) {
            totalPostStopDur = Math.max(totalPostStopDur, 0.52 * turboScale)
          }

          // Trigger win-line sound on non-cascade winning spins
          if (!runCascadePhysics && active.result.totalPayout > 0 && !active.winLinePlayed) {
            active.winLinePlayed = true
            playSound('slotWinLine')
          }

          // Spawn flying multiplier bombs on winning spins (step 0)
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

          // Spawn multiplier orbs if new multiplier symbols dropped in on this cascade step
          if (activeStepIdx > 0 && !inDropPhase && !active.orbsSpawnedSteps.has(activeStepIdx)) {
            active.orbsSpawnedSteps.add(activeStepIdx)
            if (spawnMultiplierOrbsForGrid(step.grid, heights, active.result, activeStepIdx, active.speed)) {
              active.hasFlyingOrbs = true
            }
          }

          // Phase C: Slam bold floating CASCADE 2× -> 3× -> 5× badge on cascade step progression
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
            // Phase B (0.22–0.48s): Physical downward drop with cubic-out + subtle overshoot bounce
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
            // Phase A (0–0.22s): Winning cells pulse up to scale 1.16, glow brightly, then shatter into 8–12 sparks!
            const phaseU = Math.min(1, localT / Math.max(0.01, phaseADur))
            const isFinalStep = activeStepIdx === totalCascades - 1
            const pulseSet = new Set(step.winningCells.map(([c, r]) => `${c}:${r}`))

            if (phaseU >= 0.72 && !active.cascadeBurstPlayed.has(activeStepIdx)) {
              active.cascadeBurstPlayed.add(activeStepIdx)
              spawnCascadeShatterBurst(step.winningCells, heights)
              playSound('slotCascade')
            }

            let pulseScale = 1
            let pulseAlpha = 1
            if (phaseU < 0.72) {
              // Smooth ramp up to scale 1.16 with bright glow
              const rise = phaseU / 0.72
              pulseScale = 1 + 0.16 * Math.sin(rise * (Math.PI / 2))
            } else if (!isFinalStep) {
              // Shatter shrink-out right before Phase B drops replacement symbols
              const shatterU = (phaseU - 0.72) / 0.28
              pulseScale = 1.16 * (1 - shatterU * 0.85)
              pulseAlpha = Math.max(0, 1 - shatterU)
            } else {
              // Final winning cascade step settles cleanly back to 1.0 visible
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

        if (active.hasFlyingOrbs) {
          totalPostStopDur = Math.max(totalPostStopDur, (active.speed === 'turbo' ? 0.54 : 0.82))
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

        sparkles.forEach((sparkle, index) => {
          sparkle.alpha = allStopped && active.result.totalPayout > 0 ? 0.22 + (Math.sin(active.elapsed * 4 + index) + 1) * 0.32 : 0.04
        })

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
    <div className={className} style={{ position: 'relative', width: '100%', minHeight: 380 }}>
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
          className="pointer-events-none absolute inset-0 flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-gradient-to-b from-[#0b1320] via-[#09101b] to-[#060a12] p-4"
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
