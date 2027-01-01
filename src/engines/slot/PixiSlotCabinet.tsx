import { Application, Assets, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react'
import { playSound } from '../../core/audio'
import { getSlotTemplate, type SlotTemplateId } from './slotTemplates'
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

const speedDurations: Record<SlotSpinSpeed, number> = { normal: 1.75, turbo: 0.82, instant: 0 }
const panelBg = 0x111827
const symbolColor = (index: number) => [0xf5c451, 0x63d7c4, 0xf59e0b, 0x93c5fd, 0xc4b5fd, 0xfda4af][index % 6]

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
  label.visible = true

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
  const spinRef = useRef<SpinState | null>(null)
  const onCompleteRef = useRef(onSpinComplete)
  const stakeRef = useRef(stake)
  const speedRef = useRef<SlotSpinSpeed>(spinSpeed)
  const freeSpinsRef = useRef(freeSpins)
  const globalMultRef = useRef(globalMultiplier)
  const template = getSlotTemplate(templateId)

  useEffect(() => { onCompleteRef.current = onSpinComplete }, [onSpinComplete])
  useEffect(() => { stakeRef.current = stake }, [stake])
  useEffect(() => { speedRef.current = spinSpeed }, [spinSpeed])
  useEffect(() => { freeSpinsRef.current = freeSpins }, [freeSpins])
  useEffect(() => { globalMultRef.current = globalMultiplier }, [globalMultiplier])

  const spin = useCallback((requestedSpeed?: SlotSpinSpeed, options?: SpinSlotOptions) => {
    const app = appRef.current
    if (!app || spinRef.current) return
    const speed = requestedSpeed ?? speedRef.current
    const result = spinSlot(template.id, stakeRef.current, options)
    const anticipationExtra = speed === 'instant' ? 0 : result.anticipationReels.length * (speed === 'turbo' ? 0.22 : 0.42)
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

  useImperativeHandle(ref, () => ({ spin }), [spin])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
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
    const anticipationOverlay = new Graphics()
    const expandedWildLayer = new Container()
    overlayLayer.addChild(anticipationOverlay, expandedWildLayer)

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
        fontSize: 16,
        fontWeight: '800',
        fill: atm.highlight,
        letterSpacing: 2,
      }),
    })
    title.anchor.set(0.5, 0)

    const winCounter = new Text({
      text: '0.00 GC',
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 13,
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
    let height = 430
    let frameX = 20
    let frameY = 58
    let frameW = 600
    let frameH = 316
    let cellW = 100
    let cellH = 86
    const pad = 10
    const gap = 7
    let initialized = false
    let appInitialized = false
    let canvasEl: HTMLCanvasElement | null = null

    const initialEval = spinSlot(template.id, stakeRef.current)
    let currentGrid: string[][] = initialEval.grid
    let currentReelHeights: number[] = initialEval.reelHeights
    let lastSettledEval: SlotEvaluation | null = initialEval
    const assetLoads = new Map<string, Promise<Texture>>()
    const loadedTextures = new Map<string, Texture>()

    const getColumnCellHeight = (colIndex: number, heights: number[]) => {
      const rowsForCol = Math.max(1, heights[colIndex] ?? template.rows)
      return Math.max(28, (frameH - pad * 2 - gap * (rowsForCol - 1)) / rowsForCol)
    }

    const fitArt = (cell: CellView, tex: Texture, w: number, h: number) => {
      const maxW = Math.max(12, w - 8)
      const maxH = Math.max(12, h - 8)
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
      cell.label.visible = true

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
      const leftW = Math.min(185, Math.max(82, leftBadgeText.width + 18))
      leftBadgeBg.clear()
      leftBadgeBg.roundRect(frameX, 16, leftW, 24, 12)
      leftBadgeBg.fill({ color: atm.surface, alpha: 0.92 })
      leftBadgeBg.stroke({ color: atm.rim, width: 1.2, alpha: 0.65 })
      leftBadgeText.position.set(frameX + 9, 28)

      rightBadgeText.text = rightLabel
      const rightW = Math.min(140, Math.max(66, rightBadgeText.width + 18))
      rightBadgeBg.clear()
      rightBadgeBg.roundRect(frameX + frameW - rightW, 16, rightW, 24, 12)
      rightBadgeBg.fill({ color: highlightRight ? atm.rim : atm.surface, alpha: 0.95 })
      rightBadgeBg.stroke({ color: atm.rim, width: 1.2, alpha: 0.8 })
      rightBadgeText.style.fill = highlightRight ? 0x070b14 : atm.highlight
      rightBadgeText.position.set(frameX + frameW - 9, 28)
    }

    const spawnGoldenBurst = (cells: Array<[number, number]>, heights: number[]) => {
      const seen = new Set<string>()
      for (const [col, row] of cells) {
        const key = `${col}:${row}`
        if (seen.has(key)) continue
        seen.add(key)
        const h = getColumnCellHeight(col, heights)
        const cx = frameX + pad + col * (cellW + gap) + cellW / 2
        const cy = frameY + pad + row * (h + gap) + h / 2
        for (let i = 0; i < 6; i++) {
          const angle = (Math.PI * 2 * i) / 6 + (col * 0.4)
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
          const highlight = !isSpinning && stopped.every(Boolean) && winSet.has(`${columnIndex}:${rowIndex}`)
          const isExpandedCol = expandedSet.has(columnIndex)

          cell.label.text = symbol.label
          drawCell(cell, symbolColor(rowIndex + columnIndex), highlight, cellW, dynamicCellH, atm.rim, isExpandedCol)
          cell.art.position.set(cellW / 2, dynamicCellH / 2)
          cell.label.position.set(cellW / 2, dynamicCellH / 2)
          setArtwork(cell, symbol.asset, cellW, dynamicCellH)

          // Collector value pill on money/vault symbols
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

    const layout = (isResizeEvent = false) => {
      if (cancelled || !app.renderer) return
      if (isResizeEvent && initialized && (host.clientWidth <= 0 || host.clientHeight <= 0)) {
        return
      }
      width = Math.max(320, host.clientWidth || 640)
      height = Math.max(360, host.clientHeight || 430)
      frameW = Math.min(width - 36, 680)
      frameH = Math.min(height - 92, 326)
      frameX = (width - frameW) / 2
      frameY = 58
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
      backdrop.roundRect(6, 6, width - 12, height - 12, 18)
      backdrop.fill({ color: atm.surfaceDeep, alpha: 0.98 })
      backdrop.stroke({ color: atm.rim, width: 2, alpha: 0.72 })
      cabinet.addChild(backdrop)

      glow.clear()
      glow.roundRect(frameX, frameY, frameW, frameH, 14)
      glow.fill({ color: atm.surface, alpha: 0.88 })
      glow.stroke({ color: atm.glow, width: 1.8, alpha: 0.62 })
      cabinet.addChild(glow)

      spotlight.clear()
      spotlight.roundRect(frameX + 4, frameY + 4, frameW - 8, frameH - 8, 12)
      spotlight.stroke({ color: atm.rim, width: 1.5, alpha: 0.25 })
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

      title.position.set(width / 2, 12)
      cabinet.addChild(title)
      winCounter.position.set(width / 2, 34)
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

      disclosure.style.wordWrapWidth = Math.max(240, width - 48)
      disclosure.position.set(width / 2, Math.min(height - 16, frameY + frameH + (height - (frameY + frameH)) / 2))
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
      renderExpandedWildOverlays(lastSettledEval, false)
    }

    const handleResize = () => layout(true)

    const init = async () => {
      try {
        await app.init({
          antialias: true,
          background: 0x030712,
          preference: 'webgl',
          resolution: Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1)),
          autoDensity: true,
        })
        appInitialized = true
        if (cancelled || !host) {
          try { app.destroy(true, { children: true }) } catch { /* optional cleanup */ }
          return
        }
        canvasEl = app.canvas
        app.stage.addChild(stage)
        host.appendChild(app.canvas)
        app.canvas.style.display = 'block'
        app.canvas.style.width = '100%'
        app.canvas.style.height = '100%'
        app.canvas.setAttribute('aria-label', ariaLabel)

        // Preload all template symbol assets upfront
        template.symbols.forEach((sym) => {
          if (!assetLoads.has(sym.asset)) {
            const p = Assets.load<Texture>(sym.asset)
            assetLoads.set(sym.asset, p)
            void p.then((tex) => { loadedTextures.set(sym.asset, tex) }).catch(() => undefined)
          }
        })

        layout(false)

        const ticker = (tickerArg: { deltaTime: number }) => {
          if (!initialized || cancelled) return
          const dt = tickerArg.deltaTime / 60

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
          if (!active) return

          active.elapsed += dt
          const duration = speedDurations[active.speed]
          const reelTop = frameY + pad
          const heights = active.result.reelHeights
          const anticipationSet = new Set(active.result.anticipationReels)
          let allStopped = true
          let activeAnticipationCol = -1

          // Clear overlays during spin
          anticipationOverlay.clear()

          for (let column = 0; column < template.reels; column += 1) {
            const extraWait =
              active.speed === 'instant'
                ? 0
                : active.result.anticipationReels.filter((c) => c <= column).length * (active.speed === 'turbo' ? 0.2 : 0.38)
            const stopAt = active.speed === 'instant' ? 0 : duration * (0.54 + column * 0.095) + extraWait
            if (active.elapsed >= stopAt) active.stopped[column] = true

            const columnContainer = columnContainers[column]
            if (columnContainer) {
              const settle = active.stopped[column] ? Math.min(1, Math.max(0, (active.elapsed - stopAt) / 0.22)) : 0
              const overshoot = Math.sin(settle * Math.PI) * (1 - settle) * 0.055
              columnContainer.scale.y = 1 + overshoot
              columnContainer.position.y = reelTop - overshoot * 24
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
                  setArtwork(cell, symbol.asset, cellW, dynH)
                }
              }
            }
          }

          // Draw pulsing anticipation frame around active anticipating reel
          if (activeAnticipationCol >= 0) {
            const ax = frameX + pad + activeAnticipationCol * (cellW + gap) - 3
            const ay = frameY + pad - 3
            const pulseAlpha = 0.55 + Math.sin(active.elapsed * 22) * 0.35
            anticipationOverlay.roundRect(ax, ay, cellW + 6, frameH - pad * 2 + 6, 12)
            anticipationOverlay.stroke({ color: 0x38bdf8, width: 3, alpha: pulseAlpha })
            anticipationOverlay.fill({ color: 0x38bdf8, alpha: 0.08 })
          }

          currentReelHeights = heights

          // Top badge live telemetry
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

          // Handle cascade playback once all reels stop
          const hasCascades = active.result.cascades.length > 1 && active.speed !== 'instant'
          if (allStopped && hasCascades) {
            const stepDur = active.speed === 'turbo' ? 0.36 : 0.58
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
            renderExpandedWildOverlays(active.result, false)
          } else {
            currentGrid = active.result.grid
            renderSymbols(active.result.grid, heights, !allStopped, active.stopped, active.result)
            renderExpandedWildOverlays(active.result, allStopped)
            if (allStopped && active.cascadeSoundPlayed < 0 && active.result.winningCells.length > 0 && active.speed !== 'instant') {
              active.cascadeSoundPlayed = 0
              spawnGoldenBurst(active.result.winningCells, heights)
            }
          }

          const totalCascadeDur = hasCascades
            ? active.result.cascades.length * (active.speed === 'turbo' ? 0.36 : 0.58)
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
      } catch {
        host.dataset.pixiFallback = 'true'
      }
    }
    void init()
    return () => {
      cancelled = true
      const internal = app as Application & { __slotObserver?: ResizeObserver; __slotTicker?: (ticker: { deltaTime: number }) => void }
      internal.__slotObserver?.disconnect()
      internal.__slotObserver = undefined
      if (appInitialized && internal.__slotTicker) {
        try { app.ticker.remove(internal.__slotTicker) } catch { /* ticker already stopped */ }
      }
      internal.__slotTicker = undefined
      if (appInitialized) {
        try { app.destroy(true, { children: true, texture: false, context: true }) } catch { /* optional cleanup */ }
      }
      appRef.current = null
      spinRef.current = null
      try { canvasEl?.remove() } catch { /* already detached */ }
      canvasEl = null
      if (host) host.replaceChildren()
    }
  }, [ariaLabel, template])

  return (
    <div className={className} style={{ position: 'relative', display: 'flex', flexDirection: 'column', width: '100%', minHeight: 400 }}>
      <div ref={hostRef} aria-label={ariaLabel} style={{ flex: 1, width: '100%', minHeight: 400 }} />
    </div>
  )
})

PixiSlotCabinet.displayName = 'PixiSlotCabinet'
