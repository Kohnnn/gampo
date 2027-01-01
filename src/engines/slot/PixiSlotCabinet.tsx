import { Application, Assets, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { playSound } from '../../core/audio'
import { getSlotTemplate, type SlotAtmosphere, type SlotTemplateId } from './slotTemplates'
import { spinSlot, type SlotEvaluation, type SpinSlotOptions } from './slotMath'

export type SlotSpinSpeed = 'normal' | 'turbo' | 'instant'

export interface PixiSlotCabinetHandle {
  spin: (speed?: SlotSpinSpeed, options?: SpinSlotOptions) => void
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
  badgeBg: Graphics
  badgeText: Text
  art: Sprite
  assetPath?: string
}

type BurstParticle = {
  gfx: Graphics
  vx: number
  vy: number
  life: number
  maxLife: number
}

type SpinState = {
  result: SlotEvaluation
  elapsed: number
  speed: SlotSpinSpeed
  stopped: boolean[]
  lastCycle: number[]
  cascadeIndex: number
  cascadeElapsed: number
  cascadeSoundPlayed: number
  settleTime: number
}

type QueuedSpin = {
  speed?: SlotSpinSpeed
  options?: SpinSlotOptions
}

const speedDurations: Record<SlotSpinSpeed, number> = { normal: 1.75, turbo: 0.72, instant: 0 }
const panelBg = 0x111827
const symbolColor = (index: number) => [0xf5c451, 0x63d7c4, 0xf59e0b, 0x93c5fd, 0xc4b5fd, 0xfda4af][index % 6]

function hexColor(color: number): string {
  return `#${Math.max(0, Math.min(0xffffff, Math.floor(color))).toString(16).padStart(6, '0')}`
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
) {
  view.panel.clear()
  view.panel.roundRect(0, 0, width, height, 10)
  view.panel.fill({
    color: expandedWild ? 0x2d2109 : highlighted ? 0x29210d : panelBg,
    alpha: expandedWild ? 0.98 : highlighted ? 0.98 : 0.95,
  })
  view.panel.stroke({
    color: expandedWild || highlighted ? rimColor : 0x293448,
    width: expandedWild ? 2.6 : highlighted ? 2.4 : 1,
    alpha: 0.92,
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

  const badgeBg = new Graphics()
  badgeBg.visible = false
  const badgeText = new Text({
    text: '',
    style: new TextStyle({
      fontFamily: 'Arial, sans-serif',
      fontSize: 10,
      fontWeight: '800',
      fill: 0x070b14,
      align: 'center',
    }),
  })
  badgeText.anchor.set(0.5)
  badgeText.visible = false

  container.addChild(panelGraphic, maskGraphic, art, label, badgeBg, badgeText)
  const view: CellView = { container, panel: panelGraphic, mask: maskGraphic, label, badgeBg, badgeText, art }
  drawCell(view, 0xffffff, false, width, height, rimColor)
  art.position.set(width / 2, height / 2)
  label.position.set(width / 2, height / 2)
  return view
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
      lastCycle: Array.from({ length: template.reels }, () => -1),
      cascadeIndex: 0,
      cascadeElapsed: 0,
      cascadeSoundPlayed: -1,
      settleTime: speedDurations[speed] + anticipationExtra,
    }
    playSound('spin')
    if (speed === 'instant') {
      spinRef.current.elapsed = 0
    }
  }, [template.id, template.reels])

  useImperativeHandle(ref, () => ({ spin: startSpinInternal }), [startSpinInternal])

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
    const reelLayer = new Container()
    const overlayLayer = new Container()
    const particles = new Container()
    stage.addChild(cabinet, reelLayer, overlayLayer, particles)

    const columnViews: CellView[][] = []
    const columnContainers: Container[] = []
    const winLineOverlay = new Graphics()
    const anticipationOverlay = new Graphics()
    const expandedWildLayer = new Container()
    overlayLayer.addChild(winLineOverlay, anticipationOverlay, expandedWildLayer)

    const glow = new Graphics()
    const spotlight = new Graphics()
    const streaks = new Graphics()
    const sparkles = Array.from({ length: 24 }, () => new Graphics())
    const burstPool: BurstParticle[] = []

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
    winCounter.anchor.set(0.5, 0)

    const leftBadgeBg = new Graphics()
    const leftBadgeText = new Text({
      text: template.mechanicFamily === 'megaways' ? 'MEGAWAYS' : template.mechanicLabel.toUpperCase(),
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

    const initialEval = spinSlot(template.id, stakeRef.current)
    let currentGrid: string[][] = initialEval.grid
    let currentReelHeights: number[] = initialEval.reelHeights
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

    const updateTopBadges = (leftLabel: string, rightLabel: string, highlightRight: boolean) => {
      leftBadgeText.text = leftLabel
      const leftW = Math.min(185, Math.max(82, leftBadgeText.width + 16))
      leftBadgeBg.clear()
      leftBadgeBg.roundRect(frameX, 12, leftW, 22, 11)
      leftBadgeBg.fill({ color: atm.surface, alpha: 0.92 })
      leftBadgeBg.stroke({ color: atm.rim, width: 1.2, alpha: 0.65 })
      leftBadgeText.position.set(frameX + 8, 23)

      rightBadgeText.text = rightLabel
      const rightW = Math.min(140, Math.max(66, rightBadgeText.width + 16))
      rightBadgeBg.clear()
      rightBadgeBg.roundRect(frameX + frameW - rightW, 12, rightW, 22, 11)
      rightBadgeBg.fill({ color: highlightRight ? atm.rim : atm.surface, alpha: 0.95 })
      rightBadgeBg.stroke({ color: atm.rim, width: 1.2, alpha: 0.8 })
      rightBadgeText.style.fill = highlightRight ? 0x070b14 : atm.highlight
      rightBadgeText.position.set(frameX + frameW - 8, 23)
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

    const drawScatterAnticipation = (
      activeAnticipationCol: number,
      grid: string[][],
      heights: number[],
      stopped: boolean[],
      elapsed: number,
    ) => {
      anticipationOverlay.clear()
      const scatterSym = template.symbols.find((s) => s.kind === 'scatter')

      // Highlight already-landed scatter symbols with golden-violet halos during spin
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
                width: 2.6 + scatterPulse,
                alpha: 0.55 + scatterPulse * 0.4,
              })
            }
          }
        }
      }

      if (activeAnticipationCol < 0) return

      const ax = frameX + pad + activeAnticipationCol * (cellW + gap)
      const ay = frameY + pad
      const colH = frameH - pad * 2
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 20)

      // Outer anticipation glow frame
      anticipationOverlay.roundRect(ax - 5, ay - 5, cellW + 10, colH + 10, 15)
      anticipationOverlay.stroke({ color: 0xffce00, width: 5, alpha: 0.18 + pulse * 0.24 })

      // Crisp inner anticipation frame glow
      anticipationOverlay.roundRect(ax - 2.5, ay - 2.5, cellW + 5, colH + 5, 13)
      anticipationOverlay.stroke({ color: 0x38bdf8, width: 2.8, alpha: 0.65 + pulse * 0.35 })
      anticipationOverlay.fill({ color: 0x38bdf8, alpha: 0.06 + pulse * 0.07 })

      // Vertical scanner beam sweeping down the anticipating reel
      const sweepY = ay + ((elapsed * 320) % Math.max(12, colH - 18))
      anticipationOverlay.roundRect(ax + 2, sweepY, cellW - 4, 14, 7)
      anticipationOverlay.fill({ color: 0xffce00, alpha: 0.18 + pulse * 0.14 })
    }

    const spawnGoldenBurst = (cells: Array<[number, number]>, heights: number[]) => {
      const seen = new Set<string>()
      for (const [col, row] of cells) {
        const key = `${col}:${row}`
        if (seen.has(key)) continue
        seen.add(key)
        const { cx, cy } = getCellCenter(col, row, heights)
        for (let i = 0; i < 6; i++) {
          const angle = (Math.PI * 2 * i) / 6 + col * 0.4
          const speed = 35 + (i % 3) * 28
          const g = new Graphics()
          g.circle(0, 0, 2 + (i % 3))
          g.fill({ color: i % 2 === 0 ? atm.rim : atm.glow, alpha: 0.95 })
          g.position.set(cx, cy)
          particles.addChild(g)
          burstPool.push({
            gfx: g,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 22,
            life: 0,
            maxLife: 0.55 + (i % 3) * 0.12,
          })
        }
      }
    }

    const renderExpandedWildOverlays = (result: SlotEvaluation | null, show: boolean) => {
      expandedWildLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      if (!show || !result || result.expandedWildReels.length === 0) return

      for (const col of result.expandedWildReels) {
        const duel = result.duelMultipliers.find((d) => d.column === col)
        const colX = frameX + pad + col * (cellW + gap)
        const colY = frameY + pad
        const colH = frameH - pad * 2

        const frame = new Graphics()
        frame.roundRect(colX - 2, colY - 2, cellW + 4, colH + 4, 12)
        frame.fill({ color: atm.rim, alpha: 0.14 })
        frame.stroke({ color: atm.rim, width: 2.5, alpha: 0.95 })
        expandedWildLayer.addChild(frame)

        const pillW = Math.min(cellW - 8, 84)
        const pill = new Graphics()
        pill.roundRect(colX + (cellW - pillW) / 2, colY + colH / 2 - 14, pillW, 28, 14)
        pill.fill({ color: atm.rim, alpha: 0.96 })
        pill.stroke({ color: 0x070b14, width: 1.5, alpha: 0.85 })
        expandedWildLayer.addChild(pill)

        const multLabel = new Text({
          text: duel ? `WILD ${duel.value}×` : 'EXPAND WILD',
          style: new TextStyle({
            fontFamily: 'Arial, sans-serif',
            fontSize: 11,
            fontWeight: '900',
            fill: 0x070b14,
            align: 'center',
          }),
        })
        multLabel.anchor.set(0.5)
        multLabel.position.set(colX + cellW / 2, colY + colH / 2)
        expandedWildLayer.addChild(multLabel)
      }
    }

    const renderSymbols = (
      grid: string[][],
      heights: number[],
      isSpinning: boolean,
      stopped: boolean[],
      activeResult: SlotEvaluation | null,
      activeWinningCells?: Array<[number, number]>,
      dropOffset = 0,
    ) => {
      const winList = activeWinningCells ?? activeResult?.winningCells ?? []
      const winSet = new Set(winList.map(([x, y]) => `${x}:${y}`))
      const expandedSet = new Set(!isSpinning && stopped.every(Boolean) ? (activeResult?.expandedWildReels ?? []) : [])
      const collectorMap = new Map<string, number>()
      if (!isSpinning && stopped.every(Boolean) && activeResult?.collectedValues.length) {
        activeResult.collectedValues.forEach((c) => collectorMap.set(`${c.column}:${c.row}`, c.value))
      }

      for (let columnIndex = 0; columnIndex < template.reels; columnIndex++) {
        if (isSpinning && !stopped[columnIndex]) continue
        const colCells = columnViews[columnIndex]
        if (!colCells) continue
        const activeRows = Math.min(heights[columnIndex] ?? template.rows, colCells.length)
        const dynamicCellH = getColumnCellHeight(columnIndex, heights)
        const column = grid[columnIndex] ?? []

        for (let rowIndex = 0; rowIndex < colCells.length; rowIndex++) {
          const cell = colCells[rowIndex]
          if (rowIndex >= activeRows) {
            cell.container.visible = false
            continue
          }
          cell.container.visible = true
          cell.container.position.set(0, rowIndex * (dynamicCellH + gap) - dropOffset)

          const symbolId = column[rowIndex]
          const symbol = template.symbols.find((item) => item.id === symbolId) ?? template.symbols[rowIndex % template.symbols.length]
          const highlight = !isSpinning && stopped.every(Boolean) && showSettledWinPulse && winSet.has(`${columnIndex}:${rowIndex}`)
          const isExpandedCol = expandedSet.has(columnIndex)

          cell.label.text = symbol.label
          drawCell(cell, symbolColor(rowIndex + columnIndex), highlight, cellW, dynamicCellH, atm.rim, isExpandedCol)
          cell.art.position.set(cellW / 2, dynamicCellH / 2)
          cell.label.position.set(cellW / 2, dynamicCellH / 2)
          setArtwork(cell, getSymbolTextureKey(symbol), cellW, dynamicCellH)

          const collectedVal = collectorMap.get(`${columnIndex}:${rowIndex}`)
          if (collectedVal !== undefined) {
            cell.badgeText.text = `${collectedVal}×`
            const bw = Math.max(30, cell.badgeText.width + 10)
            cell.badgeBg.clear()
            cell.badgeBg.roundRect(cellW - bw - 4, dynamicCellH - 20, bw, 16, 8)
            cell.badgeBg.fill({ color: atm.rim, alpha: 0.96 })
            cell.badgeBg.visible = true
            cell.badgeText.position.set(cellW - bw / 2 - 4, dynamicCellH - 12)
            cell.badgeText.visible = true
          } else {
            cell.badgeBg.visible = false
            cell.badgeText.visible = false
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

      title.position.set(width / 2, 8)
      cabinet.addChild(title)
      winCounter.position.set(width / 2, 26)
      cabinet.addChild(winCounter)

      cabinet.addChild(leftBadgeBg, leftBadgeText, rightBadgeBg, rightBadgeText)

      const defaultLeft =
        template.mechanicFamily === 'megaways'
          ? `${(lastSettledEval?.waysToWin ?? 46656).toLocaleString()} WAYS`
          : template.mechanicLabel.toUpperCase()
      const defaultRight =
        freeSpinsRef.current > 0
          ? `FS ${freeSpinsRef.current} · ${globalMultRef.current}×`
          : `${Math.max(1, globalMultRef.current)}× MULT`
      updateTopBadges(defaultLeft, defaultRight, freeSpinsRef.current > 0 || globalMultRef.current > 1)

      disclosure.style.wordWrapWidth = Math.max(240, width - 36)
      disclosure.position.set(width / 2, height - 13)
      cabinet.addChild(disclosure)

      reelLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      columnViews.length = 0
      columnContainers.length = 0

      for (let column = 0; column < template.reels; column += 1) {
        const columnContainer = new Container()
        columnContainer.position.set(frameX + pad + column * (cellW + gap), frameY + pad)
        reelLayer.addChild(columnContainer)
        columnContainers.push(columnContainer)
        const cells: CellView[] = []
        for (let row = 0; row < template.rows; row += 1) {
          const cell = createCell(cellW, cellH, atm.rim)
          cell.container.position.set(0, row * (cellH + gap))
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
      renderExpandedWildOverlays(lastSettledEval, showSettledWinPulse)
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
        const dt = tickerArg.deltaTime / 60
        idleClock += dt

        // Update golden burst particles
        for (let i = burstPool.length - 1; i >= 0; i--) {
          const p = burstPool[i]
          p.life += dt
          p.gfx.position.x += p.vx * dt
          p.gfx.position.y += p.vy * dt
          p.vy += 120 * dt
          p.gfx.alpha = Math.max(0, 1 - p.life / p.maxLife)
          if (p.life >= p.maxLife) {
            p.gfx.destroy()
            burstPool.splice(i, 1)
          }
        }

        const active = spinRef.current
        if (!active) {
          if (showSettledWinPulse && lastSettledEval && lastSettledEval.totalPayout > 0) {
            drawWinLinePulses(lastSettledEval, currentReelHeights, idleClock)
            spotlight.alpha = 0.52 + Math.sin(idleClock * 4.5) * 0.22
          }
          return
        }

        active.elapsed += dt
        const duration = speedDurations[active.speed]
        const reelTop = frameY + pad
        const heights = active.result.reelHeights
        const anticipationSet = new Set(active.result.anticipationReels)
        let allStopped = true
        let activeAnticipationCol = -1

        winLineOverlay.clear()

        for (let column = 0; column < template.reels; column += 1) {
          const extraWait =
            active.speed === 'instant'
              ? 0
              : active.result.anticipationReels.filter((c) => c <= column).length * (active.speed === 'turbo' ? 0.16 : 0.38)
          const stopAt = active.speed === 'instant' ? 0 : duration * (0.54 + column * 0.095) + extraWait
          const wasStopped = active.stopped[column]
          if (active.elapsed >= stopAt) active.stopped[column] = true
          if (!wasStopped && active.stopped[column] && active.speed !== 'instant') {
            playSound('tick')
          }

          const columnContainer = columnContainers[column]
          if (columnContainer) {
            const settle = active.stopped[column] ? Math.min(1, Math.max(0, (active.elapsed - stopAt) / 0.24)) : 0
            const overshoot = Math.sin(settle * Math.PI) * (1 - settle) * 0.065
            columnContainer.scale.y = 1 + overshoot
            columnContainer.position.y = reelTop + (active.stopped[column] ? -overshoot * 22 : Math.sin(active.elapsed * 32 + column) * 3)
          }

          if (!active.stopped[column]) {
            allStopped = false
            if (anticipationSet.has(column) && (column === 0 || active.stopped[column - 1])) {
              activeAnticipationCol = column
            }
            const cycle = Math.floor(active.elapsed * (anticipationSet.has(column) ? 28 : 22) + column * 3)
            if (cycle !== active.lastCycle[column]) {
              active.lastCycle[column] = cycle
              const activeRows = heights[column] ?? template.rows
              const dynH = getColumnCellHeight(column, heights)
              const colCells = columnViews[column] ?? []
              for (let row = 0; row < colCells.length; row++) {
                const cell = colCells[row]
                if (row >= activeRows) {
                  cell.container.visible = false
                  continue
                }
                cell.container.visible = true
                cell.container.position.set(0, row * (dynH + gap))
                const symbol = template.symbols[(cycle + row + column) % template.symbols.length]
                cell.label.text = symbol.label
                cell.badgeBg.visible = false
                cell.badgeText.visible = false
                drawCell(cell, symbolColor(cycle + row), false, cellW, dynH, atm.rim)
                setArtwork(cell, getSymbolTextureKey(symbol), cellW, dynH)
              }
            }
          }
        }

        drawScatterAnticipation(
          activeAnticipationCol,
          active.result.grid,
          heights,
          active.stopped,
          active.elapsed,
        )

        currentReelHeights = heights
        showSettledWinPulse = allStopped

        const waysText =
          template.mechanicFamily === 'megaways'
            ? `${active.result.waysToWin.toLocaleString()} WAYS`
            : active.result.cascades.length > 1 && allStopped
              ? `CASCADE ${active.result.cascades[Math.min(active.cascadeIndex, active.result.cascades.length - 1)]?.cascadeMultiplier ?? 1}×`
              : active.result.collectorTotal > 0 && allStopped
                ? `COLLECT +${active.result.collectorTotal.toFixed(0)}`
                : active.result.duelMultipliers.length > 0 && allStopped
                  ? `DUEL ${active.result.duelMultipliers.reduce((s, d) => s + d.value, 0)}×`
                  : template.mechanicLabel.toUpperCase()

        const rightText =
          freeSpinsRef.current > 0
            ? `FS ${freeSpinsRef.current} · ${Math.max(1, globalMultRef.current)}×`
            : `${active.result.effectiveMultiplier.toFixed(active.result.effectiveMultiplier % 1 === 0 ? 0 : 1)}× MULT`
        updateTopBadges(waysText, rightText, allStopped && (active.result.totalPayout > 0 || freeSpinsRef.current > 0))

        const hasCascades = active.result.cascades.length > 1 && active.speed !== 'instant'
        if (allStopped && hasCascades) {
          const stepDur = active.speed === 'turbo' ? 0.32 : 0.58
          active.cascadeElapsed += dt
          const targetIdx = Math.min(active.result.cascades.length - 1, Math.floor(active.cascadeElapsed / stepDur))
          if (targetIdx !== active.cascadeIndex || active.cascadeSoundPlayed < 0) {
            active.cascadeIndex = targetIdx
            if (active.cascadeSoundPlayed !== targetIdx) {
              active.cascadeSoundPlayed = targetIdx
              const step = active.result.cascades[targetIdx]
              if (step) {
                spawnGoldenBurst(step.winningCells, heights)
                playSound('win')
              }
            }
          }
          const step = active.result.cascades[active.cascadeIndex]
          const localPhase = (active.cascadeElapsed % stepDur) / stepDur
          const dropOffset = active.cascadeIndex > 0 ? Math.max(0, (1 - Math.min(1, localPhase * 3.5)) * 22) : 0
          currentGrid = step.grid
          renderSymbols(step.grid, heights, false, active.stopped, active.result, step.winningCells, dropOffset)
          drawWinLinePulses(active.result, heights, active.elapsed, step.winningCells)
          renderExpandedWildOverlays(active.result, false)
        } else {
          currentGrid = active.result.grid
          renderSymbols(active.result.grid, heights, !allStopped, active.stopped, active.result)
          if (allStopped && active.result.totalPayout > 0) {
            drawWinLinePulses(active.result, heights, active.elapsed)
          }
          renderExpandedWildOverlays(active.result, allStopped)
          if (allStopped && active.cascadeSoundPlayed < 0 && active.result.winningCells.length > 0 && active.speed !== 'instant') {
            active.cascadeSoundPlayed = 0
            spawnGoldenBurst(active.result.winningCells, heights)
          }
        }

        const totalCascadeDur = hasCascades
          ? active.result.cascades.length * (active.speed === 'turbo' ? 0.32 : 0.58)
          : 0
        const finishAt = active.speed === 'instant' ? 0 : active.settleTime + 0.24 + totalCascadeDur

        const counterProgress = finishAt <= 0 ? 1 : Math.min(1, Math.max(0, (active.elapsed - active.settleTime * 0.85) / 0.55))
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

        if (allStopped && active.elapsed >= finishAt) {
          columnContainers.forEach((col) => {
            col.scale.y = 1
            col.position.y = reelTop
          })
          anticipationOverlay.clear()
          lastSettledEval = active.result
          showSettledWinPulse = active.result.totalPayout > 0
          if (showSettledWinPulse) {
            drawWinLinePulses(active.result, heights, idleClock)
          } else {
            winLineOverlay.clear()
          }
          winCounter.text = `${active.result.totalPayout.toFixed(2)} GC`
          spinRef.current = null
          playSound(active.result.totalPayout > 0 ? 'win' : 'lose')
          onCompleteRef.current?.(active.result)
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
