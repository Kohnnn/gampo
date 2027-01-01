import { Application, Assets, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react'
import { playSound } from '../../core/audio'
import { getSlotTemplate, type SlotTemplateId } from './slotTemplates'
import { spinSlot, type SlotEvaluation } from './slotMath'

export type SlotSpinSpeed = 'normal' | 'turbo' | 'instant'

export interface PixiSlotCabinetHandle {
  spin: (speed?: SlotSpinSpeed) => void
}

export interface PixiSlotCabinetProps {
  templateId?: SlotTemplateId | string
  stake?: number
  spinSpeed?: SlotSpinSpeed
  onSpinComplete?: (result: SlotEvaluation) => void
  className?: string
  ariaLabel?: string
}

type CellView = {
  container: Container
  panel: Graphics
  mask: Graphics
  label: Text
  art: Sprite
  assetPath?: string
}

type SpinState = {
  result: SlotEvaluation
  elapsed: number
  speed: SlotSpinSpeed
  stopped: boolean[]
  lastCycle: number[]
}

const speedDurations: Record<SlotSpinSpeed, number> = { normal: 1.85, turbo: 0.9, instant: 0 }
const gold = 0xd4a72c
const panelBg = 0x111827
const symbolColor = (index: number) => [0xf5c451, 0x63d7c4, 0xf59e0b, 0x93c5fd, 0xc4b5fd, 0xfda4af][index % 6]

function drawCell(view: CellView, color: number, highlighted: boolean, width: number, height: number) {
  view.panel.clear()
  view.panel.roundRect(0, 0, width, height, 10)
  view.panel.fill({ color: highlighted ? 0x29210d : panelBg, alpha: highlighted ? 0.98 : 0.95 })
  view.panel.stroke({ color: highlighted ? gold : 0x293448, width: highlighted ? 2.5 : 1, alpha: 0.92 })
  view.mask.clear()
  view.mask.roundRect(2, 2, Math.max(4, width - 4), Math.max(4, height - 4), 8)
  view.mask.fill(0xffffff)
  view.label.style.fill = color
}

function createCell(width: number, height: number): CellView {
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
      fontSize: Math.min(28, Math.max(13, height * 0.32)),
      fontWeight: '700',
      fill: 0xffffff,
      align: 'center',
    }),
  })
  label.anchor.set(0.5)
  label.visible = true
  container.addChild(panelGraphic, maskGraphic, art, label)
  const view: CellView = { container, panel: panelGraphic, mask: maskGraphic, label, art }
  drawCell(view, 0xffffff, false, width, height)
  art.position.set(width / 2, height / 2)
  label.position.set(width / 2, height / 2)
  return view
}

export const PixiSlotCabinet = forwardRef<PixiSlotCabinetHandle, PixiSlotCabinetProps>(function PixiSlotCabinet({
  templateId = 'vault-rush',
  stake = 1,
  spinSpeed = 'normal',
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
  const template = getSlotTemplate(templateId)

  useEffect(() => { onCompleteRef.current = onSpinComplete }, [onSpinComplete])
  useEffect(() => { stakeRef.current = stake }, [stake])
  useEffect(() => { speedRef.current = spinSpeed }, [spinSpeed])

  const spin = useCallback((requestedSpeed?: SlotSpinSpeed) => {
    const app = appRef.current
    if (!app || spinRef.current) return
    const speed = requestedSpeed ?? speedRef.current
    const result = spinSlot(template.id, stakeRef.current)
    spinRef.current = {
      result,
      elapsed: 0,
      speed,
      stopped: Array.from({ length: template.reels }, () => speed === 'instant'),
      lastCycle: Array.from({ length: template.reels }, () => -1),
    }
    playSound('spin')
    if (speed === 'instant') {
      spinRef.current.elapsed = speedDurations.instant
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
    const particles = new Container()
    stage.addChild(cabinet, reelLayer, particles)
    const columnViews: CellView[][] = []
    const columnContainers: Container[] = []
    const glow = new Graphics()
    const spotlight = new Graphics()
    const streaks = new Graphics()
    const sparkles = Array.from({ length: 24 }, () => new Graphics())
    const title = new Text({
      text: template.title.toUpperCase(),
      style: new TextStyle({
        fontFamily: 'Arial, sans-serif',
        fontSize: 17,
        fontWeight: '800',
        fill: 0xf5d98b,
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
        fill: 0xf5c451,
        align: 'center',
      }),
    })
    winCounter.anchor.set(0.5, 0)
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
    let height = 420
    let frameX = 20
    let frameY = 58
    let frameW = 600
    let frameH = 310
    let cellW = 100
    let cellH = 86
    const pad = 12
    const gap = 8
    let initialized = false
    let appInitialized = false
    let canvasEl: HTMLCanvasElement | null = null
    let currentGrid: string[][] = spinSlot(template.id, stakeRef.current).grid
    const assetLoads = new Map<string, Promise<Texture>>()
    const loadedTextures = new Map<string, Texture>()

    const fitArt = (cell: CellView, tex: Texture) => {
      const maxW = Math.max(12, cellW - 8)
      const maxH = Math.max(12, cellH - 8)
      const scale = Math.min(maxW / Math.max(1, tex.width), maxH / Math.max(1, tex.height))
      cell.art.scale.set(scale)
      cell.art.position.set(cellW / 2, cellH / 2)
    }

    const applyLoadedTexture = (cell: CellView, tex: Texture) => {
      cell.art.texture = tex
      cell.art.visible = true
      cell.art.alpha = 1
      cell.label.visible = false
      fitArt(cell, tex)
    }

    const setArtwork = (cell: CellView, path: string) => {
      const cached = loadedTextures.get(path)
      if (cached) {
        cell.assetPath = path
        applyLoadedTexture(cell, cached)
        return
      }
      if (cell.assetPath === path) return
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
          applyLoadedTexture(cell, texture)
        })
        .catch(() => {
          if (cancelled || cell.assetPath !== path) return
          cell.art.visible = false
          cell.art.alpha = 0
          cell.label.visible = true
        })
    }

    const resultWinningCell = (result: SlotEvaluation | undefined, column: number, row: number) =>
      result?.winningCells.some(([x, y]) => x === column && y === row) ?? false

    const renderSymbols = (grid: string[][], isSpinning: boolean, stopped: boolean[]) => {
      grid.forEach((column, columnIndex) => {
        if (isSpinning && !stopped[columnIndex]) return
        column.forEach((symbolId, rowIndex) => {
          const symbol = template.symbols.find((item) => item.id === symbolId) ?? template.symbols[rowIndex % template.symbols.length]
          const cell = columnViews[columnIndex]?.[rowIndex]
          if (!cell) return
          const highlight = !isSpinning && stopped.every(Boolean) && resultWinningCell(spinRef.current?.result, columnIndex, rowIndex)
          cell.label.text = symbol.label
          drawCell(cell, symbolColor(rowIndex + columnIndex), Boolean(highlight), cellW, cellH)
          cell.art.position.set(cellW / 2, cellH / 2)
          cell.label.position.set(cellW / 2, cellH / 2)
          setArtwork(cell, symbol.asset)
        })
      })
    }

    const layout = (isResizeEvent = false) => {
      if (cancelled || !app.renderer) return
      if (isResizeEvent && initialized && (host.clientWidth <= 0 || host.clientHeight <= 0)) {
        return
      }
      width = Math.max(320, host.clientWidth || 640)
      height = Math.max(340, host.clientHeight || 420)
      frameW = Math.min(width - 40, 640)
      frameH = Math.min(height - 92, 310)
      frameX = (width - frameW) / 2
      frameY = 58
      cellW = Math.max(36, (frameW - pad * 2 - gap * (template.reels - 1)) / template.reels)
      cellH = Math.max(36, (frameH - pad * 2 - gap * (template.rows - 1)) / template.rows)

      const reusableCabinetChildren = new Set([glow, spotlight, streaks, title, winCounter, disclosure])
      cabinet.removeChildren().forEach((child) => {
        if (!reusableCabinetChildren.has(child as Graphics | Text)) child.destroy({ children: true })
      })
      cabinet.position.set(0, 0)

      const backdrop = new Graphics()
      backdrop.roundRect(6, 6, width - 12, height - 12, 18)
      backdrop.fill({ color: 0x070b14, alpha: 0.98 })
      backdrop.stroke({ color: gold, width: 2, alpha: 0.7 })
      cabinet.addChild(backdrop)

      glow.clear()
      glow.roundRect(frameX, frameY, frameW, frameH, 14)
      glow.fill({ color: 0x071827, alpha: 0.9 })
      glow.stroke({ color: 0x24546e, width: 2, alpha: 0.85 })
      cabinet.addChild(glow)

      spotlight.clear()
      spotlight.roundRect(frameX + 4, frameY + 4, frameW - 8, frameH - 8, 12)
      spotlight.stroke({ color: 0xf5c451, width: 1.5, alpha: 0.25 })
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
        sparkle.fill({ color: index % 2 ? 0xf5c451 : 0x63d7c4, alpha: 0.65 })
        sparkle.alpha = 0.08
        particles.addChild(sparkle)
      })

      title.position.set(width / 2, 14)
      cabinet.addChild(title)
      winCounter.position.set(width / 2, 36)
      cabinet.addChild(winCounter)
      disclosure.style.wordWrapWidth = Math.max(240, width - 48)
      disclosure.position.set(width / 2, Math.min(height - 18, frameY + frameH + (height - (frameY + frameH)) / 2))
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
          const cell = createCell(cellW, cellH)
          cell.container.position.set(0, row * (cellH + gap))
          columnContainer.addChild(cell.container)
          cells.push(cell)
        }
        columnViews.push(cells)
      }

      initialized = true
      app.renderer.resize(width, height)
      renderSymbols(currentGrid, false, Array.from({ length: template.reels }, () => true))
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
          const active = spinRef.current
          if (!active) return
          active.elapsed += tickerArg.deltaTime / 60
          const duration = speedDurations[active.speed]
          const reelTop = frameY + pad
          let allStopped = true

          for (let column = 0; column < template.reels; column += 1) {
            const stopAt = active.speed === 'instant' ? 0 : duration * (0.58 + column * 0.1)
            if (active.elapsed >= stopAt) active.stopped[column] = true
            const columnContainer = columnContainers[column]
            if (columnContainer) {
              const settle = active.stopped[column] ? Math.min(1, Math.max(0, (active.elapsed - stopAt) / 0.24)) : 0
              const overshoot = Math.sin(settle * Math.PI) * (1 - settle) * 0.06
              columnContainer.scale.y = 1 + overshoot
              columnContainer.position.y = reelTop - overshoot * 28
            }
            if (!active.stopped[column]) {
              allStopped = false
              const cycle = Math.floor(active.elapsed * 22 + column * 3)
              if (cycle !== active.lastCycle[column]) {
                active.lastCycle[column] = cycle
                const columnGrid = active.result.grid[column] ?? []
                columnGrid.forEach((_, row) => {
                  const symbol = template.symbols[(cycle + row + column) % template.symbols.length]
                  const cell = columnViews[column]?.[row]
                  if (!cell) return
                  cell.label.text = symbol.label
                  drawCell(cell, symbolColor(cycle + row), false, cellW, cellH)
                  setArtwork(cell, symbol.asset)
                })
              }
            }
          }

          currentGrid = active.result.grid
          renderSymbols(active.result.grid, !allStopped, active.stopped)

          const counterProgress = Math.min(1, Math.max(0, (active.elapsed - duration) / 0.65))
          const easedCounter = 1 - Math.pow(1 - counterProgress, 3)
          winCounter.text = `${(active.result.totalPayout * easedCounter).toFixed(2)} GC`
          const pulse = 0.85 + Math.sin(active.elapsed * 7) * 0.08
          glow.alpha = allStopped ? pulse : 0.92
          spotlight.alpha = allStopped && active.result.totalPayout > 0 ? 0.6 + Math.sin(active.elapsed * 5) * 0.25 : 0.2
          streaks.clear()
          if (!allStopped) {
            for (let stripe = 0; stripe < 8; stripe += 1) {
              const y = frameY + pad + ((active.elapsed * 260 + stripe * 32) % Math.max(1, frameH - pad * 2))
              streaks.rect(frameX + pad, y, frameW - pad * 2, 2)
              streaks.fill({ color: 0x8be9ff, alpha: 0.05 + stripe * 0.008 })
            }
          }
          sparkles.forEach((sparkle, index) => {
            sparkle.alpha = allStopped && active.result.totalPayout > 0 ? 0.2 + (Math.sin(active.elapsed * 4 + index) + 1) * 0.3 : 0.04
          })

          if (allStopped && active.elapsed >= duration + 0.24) {
            columnContainers.forEach((col) => {
              col.scale.y = 1
              col.position.y = reelTop
            })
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
    <div className={className} style={{ position: 'relative', display: 'flex', flexDirection: 'column', width: '100%', minHeight: 380 }}>
      <div ref={hostRef} aria-label={ariaLabel} style={{ flex: 1, width: '100%', minHeight: 380 }} />
    </div>
  )
})

PixiSlotCabinet.displayName = 'PixiSlotCabinet'
