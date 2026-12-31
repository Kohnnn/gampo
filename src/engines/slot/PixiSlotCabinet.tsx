import { Application, Assets, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js'
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { playSound } from '../../core/audio'
import { formatCredits } from '../../core/format'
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

type CellView = { panel: Graphics; label: Text; art: Sprite; assetPath?: string }

type SpinState = {
  result: SlotEvaluation
  elapsed: number
  speed: SlotSpinSpeed
  stopped: boolean[]
  lastCycle: number[]
}

const speedDurations: Record<SlotSpinSpeed, number> = { normal: 1.85, turbo: 0.9, instant: 0 }
const gold = 0xd4a72c
const panel = 0x111827
const symbolColor = (index: number) => [0xf5c451, 0x63d7c4, 0xf59e0b, 0x93c5fd, 0xc4b5fd, 0xfda4af][index % 6]

function drawCell(view: CellView, color: number, highlighted: boolean, width: number, height: number) {
  view.panel.clear()
  view.panel.roundRect(2, 2, width - 4, height - 4, 8)
  view.panel.fill({ color: highlighted ? 0x29210d : panel, alpha: highlighted ? 0.96 : 0.94 })
  view.panel.stroke({ color: highlighted ? gold : 0x293448, width: highlighted ? 3 : 1, alpha: 0.9 })
  view.label.style.fill = color
}

function createCell(width: number, height: number): CellView {
  const panelGraphic = new Graphics()
  const art = new Sprite(Texture.WHITE)
  art.anchor.set(0.5)
  art.alpha = 0
  const label = new Text({ text: '', style: new TextStyle({
    fontFamily: 'Arial, sans-serif',
    fontSize: Math.min(32, Math.max(14, height * 0.34)),
    fontWeight: '700',
    fill: 0xffffff,
    align: 'center',
  }) })
  label.anchor.set(0.5)
  drawCell({ panel: panelGraphic, label, art }, 0xffffff, false, width, height)
  return { panel: panelGraphic, label, art }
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
  const mountedRef = useRef(true)
  const spinRef = useRef<SpinState | null>(null)
  const onCompleteRef = useRef(onSpinComplete)
  const [running, setRunning] = useState(false)
  const [activeSpeed, setActiveSpeed] = useState<SlotSpinSpeed>(spinSpeed)
  const template = getSlotTemplate(templateId)

  useEffect(() => { onCompleteRef.current = onSpinComplete }, [onSpinComplete])
  useEffect(() => { setActiveSpeed(spinSpeed) }, [spinSpeed])

  const spin = useCallback((requestedSpeed?: SlotSpinSpeed) => {
    const app = appRef.current
    if (!app || spinRef.current) return
    const speed = requestedSpeed ?? activeSpeed
    const result = spinSlot(template.id, stake)
    spinRef.current = {
      result,
      elapsed: 0,
      speed,
      stopped: Array.from({ length: template.reels }, () => speed === 'instant'),
      lastCycle: Array.from({ length: template.reels }, () => -1),
    }
    setRunning(true)
    playSound('spin')
    if (speed === 'instant') {
      spinRef.current.elapsed = speedDurations.instant
    }
  }, [activeSpeed, stake, template.id, template.reels])

  useImperativeHandle(ref, () => ({ spin }), [spin])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    mountedRef.current = true
    let cancelled = false
    const app = new Application()
    appRef.current = app
    const stage = new Container()
    const cabinet = new Container()
    const reelLayer = new Container()
    const particles = new Container()
    stage.addChild(cabinet, reelLayer, particles)
    const columnViews: CellView[][] = []
    const glow = new Graphics()
    const spotlight = new Graphics()
    const streaks = new Graphics()
    const sparkles = Array.from({ length: 24 }, () => new Graphics())
    const title = new Text({ text: template.title.toUpperCase(), style: new TextStyle({
      fontFamily: 'Arial, sans-serif', fontSize: 18, fontWeight: '800', fill: 0xf5d98b, letterSpacing: 2,
    }) })
    const winCounter = new Text({ text: '0.00 GC', style: new TextStyle({
      fontFamily: 'Arial, sans-serif', fontSize: 14, fontWeight: '800', fill: 0xf5c451, align: 'center',
    }) })
    const disclosure = new Text({ text: `${template.rtpDisclosure} Practice credits only.`, style: new TextStyle({
      fontFamily: 'Arial, sans-serif', fontSize: 10, fill: 0x9ca3af, align: 'center', wordWrap: true, wordWrapWidth: 560,
    }) })
    let width = 640
    let height = 420
    let cellWidth = 86
    let cellHeight = 70
    let initialized = false
    let currentGrid: string[][] = spinSlot(template.id, stake).grid
    const assetLoads = new Map<string, Promise<Texture>>()

    const layout = () => {
      width = Math.max(320, host.clientWidth || 640)
      height = Math.max(300, host.clientHeight || 420)
      cellWidth = Math.min(96, Math.max(42, (width - 44) / template.reels))
      cellHeight = Math.min(86, Math.max(42, (height - 120) / template.rows))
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
      glow.roundRect(18, 62, width - 36, template.rows * cellHeight + 18, 14)
      glow.fill({ color: 0x071827, alpha: 0.86 })
      glow.stroke({ color: 0x24546e, width: 2, alpha: 0.85 })
      cabinet.addChild(glow)
      spotlight.clear()
      spotlight.rect(Math.max(18, width - 88), 62, 62, template.rows * cellHeight + 18)
      spotlight.fill({ color: 0xf5c451, alpha: 0.08 })
      cabinet.addChild(spotlight)
      streaks.clear()
      cabinet.addChild(streaks)
      particles.removeChildren()
      sparkles.forEach((sparkle, index) => {
        sparkle.clear()
        sparkle.circle((index * 47) % Math.max(24, width - 28) + 14, 72 + ((index * 29) % Math.max(24, template.rows * cellHeight)), 1.5 + (index % 3))
        sparkle.fill({ color: index % 2 ? 0xf5c451 : 0x63d7c4, alpha: 0.72 })
        particles.addChild(sparkle)
      })
      title.position.set(width / 2 - title.width / 2, 22)
      cabinet.addChild(title)
      winCounter.position.set(width / 2 - 48, 45)
      cabinet.addChild(winCounter)
      disclosure.position.set(width / 2 - disclosure.width / 2, height - 24)
      cabinet.addChild(disclosure)
      reelLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
      columnViews.length = 0
      const totalWidth = template.reels * cellWidth
      const left = (width - totalWidth) / 2
      for (let column = 0; column < template.reels; column++) {
        const columnContainer = new Container()
        columnContainer.position.set(left + column * cellWidth, 72)
        reelLayer.addChild(columnContainer)
        const cells: CellView[] = []
        for (let row = 0; row < template.rows; row++) {
          const cell = createCell(cellWidth, cellHeight)
          cell.panel.position.set(0, row * cellHeight)
          cell.label.position.set(cellWidth / 2, row * cellHeight + cellHeight / 2)
          columnContainer.addChild(cell.panel, cell.art, cell.label)
          cells.push(cell)
        }
        columnViews.push(cells)
      }
      initialized = true
      app.renderer.resize(width, height)
      renderSymbols(currentGrid, false, Array.from({ length: template.reels }, () => true))
    }

    const handleResize = () => layout()
    const setArtwork = (cell: CellView, path: string) => {
      if (cell.assetPath === path) return
      cell.assetPath = path
      const load = assetLoads.get(path) ?? Assets.load<Texture>(path)
      assetLoads.set(path, load)
      void load.then((texture) => {
        if (cancelled) return
        cell.art.texture = texture
        cell.art.alpha = 0.88
        const maxWidth = Math.max(12, cellWidth * 0.72)
        const maxHeight = Math.max(12, cellHeight * 0.72)
        const scale = Math.min(maxWidth / Math.max(1, texture.width), maxHeight / Math.max(1, texture.height))
        cell.art.scale.set(scale)
      }).catch(() => undefined)
    }
    const renderSymbols = (grid: string[][], isSpinning: boolean, stopped: boolean[]) => {
      grid.forEach((column, columnIndex) => {
        if (isSpinning && !stopped[columnIndex]) return
        column.forEach((symbolId, rowIndex) => {
          const symbol = template.symbols.find((item) => item.id === symbolId) ?? template.symbols[rowIndex % template.symbols.length]
          const cell = columnViews[columnIndex]?.[rowIndex]
          if (!cell) return
          const highlight = !isSpinning && stopped.every(Boolean) && resultWinningCell(spinRef.current?.result, columnIndex, rowIndex)
          cell.label.text = symbol.label
          setArtwork(cell, symbol.asset)
          drawCell(cell, symbolColor(rowIndex + columnIndex), Boolean(highlight), cellWidth, cellHeight)
          cell.art.position.set(cellWidth / 2, rowIndex * cellHeight + cellHeight / 2)
          cell.label.position.set(cellWidth / 2, rowIndex * cellHeight + cellHeight / 2)
        })
      })
    }
    const resultWinningCell = (result: SlotEvaluation | undefined, column: number, row: number) => result?.winningCells.some(([x, y]) => x === column && y === row) ?? false

    const init = async () => {
      await app.init({ antialias: true, background: 0x030712, preference: 'webgl', resolution: Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1)), autoDensity: true })
      if (cancelled || !host) { app.destroy(true, { children: true }); return }
      app.stage.addChild(stage)
      host.appendChild(app.canvas)
      app.canvas.setAttribute('aria-label', ariaLabel)
      layout()
      const ticker = (tickerArg: { deltaTime: number }) => {
        if (!initialized) return
        const active = spinRef.current
        if (!active) return
        active.elapsed += tickerArg.deltaTime / 60
        const duration = speedDurations[active.speed]
        let allStopped = true
        for (let column = 0; column < template.reels; column++) {
          const stopAt = active.speed === 'instant' ? 0 : duration * (0.58 + column * 0.1)
          if (active.elapsed >= stopAt) active.stopped[column] = true
          const columnContainer = columnViews[column]?.[0]?.panel.parent
          if (columnContainer) {
            const settle = active.stopped[column] ? Math.min(1, Math.max(0, (active.elapsed - stopAt) / 0.24)) : 0
            const overshoot = Math.sin(settle * Math.PI) * (1 - settle) * 0.08
            columnContainer.scale.y = 1 + overshoot
            columnContainer.position.y = 72 - overshoot * 42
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
                setArtwork(cell, symbol.asset)
                drawCell(cell, symbolColor(cycle + row), false, cellWidth, cellHeight)
              })
            }
          }
        }
        currentGrid = active.result.grid
        renderSymbols(active.result.grid, !allStopped, active.stopped)
        const counterProgress = Math.min(1, Math.max(0, (active.elapsed - duration) / 0.65))
        const easedCounter = 1 - Math.pow(1 - counterProgress, 3)
        winCounter.text = `${(active.result.totalPayout * easedCounter).toFixed(2)} GC`
        const pulse = 0.82 + Math.sin(active.elapsed * 7) * 0.08
        glow.alpha = allStopped ? pulse : 0.9
        spotlight.alpha = allStopped ? 0.34 + Math.sin(active.elapsed * 5) * 0.18 : 0.06
        streaks.clear()
        if (!allStopped) {
          for (let stripe = 0; stripe < 8; stripe++) {
            const y = 76 + ((active.elapsed * 280 + stripe * 32) % Math.max(1, template.rows * cellHeight))
            streaks.rect(22, y, width - 44, 2)
            streaks.fill({ color: 0x8be9ff, alpha: 0.05 + stripe * 0.008 })
          }
        }
        sparkles.forEach((sparkle, index) => { sparkle.alpha = allStopped ? 0.2 + (Math.sin(active.elapsed * 4 + index) + 1) * 0.3 : 0.04 })
        if (allStopped && active.elapsed >= duration + 0.24) {
          spinRef.current = null
          setRunning(false)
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
      mountedRef.current = false
      const internal = app as Application & { __slotObserver?: ResizeObserver; __slotTicker?: (ticker: { deltaTime: number }) => void }
      internal.__slotObserver?.disconnect()
      if (internal.__slotTicker) app.ticker.remove(internal.__slotTicker)
      app.destroy(true, { children: true, texture: false, context: true })
      appRef.current = null
      spinRef.current = null
      if (host) host.replaceChildren()
    }
  }, [ariaLabel, template, stake])

  return (
    <div className={className} style={{ position: 'relative', width: '100%', minHeight: 320 }}>
      <div ref={hostRef} aria-label={ariaLabel} style={{ width: '100%', height: '100%', minHeight: 320 }} />
      <div style={{ position: 'absolute', left: 16, right: 16, bottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, pointerEvents: 'none' }}>
        <span style={{ color: '#9ca3af', fontSize: 11 }}>{formatCredits(stake)} stake</span>
        <div style={{ display: 'flex', gap: 4, pointerEvents: 'auto' }}>
          {(['normal', 'turbo', 'instant'] as const).map((speed) => (
            <button key={speed} type="button" onClick={() => setActiveSpeed(speed)} aria-pressed={activeSpeed === speed} style={{ background: activeSpeed === speed ? '#d4a72c' : '#182235', color: activeSpeed === speed ? '#111827' : '#d1d5db', border: '1px solid #475569', borderRadius: 6, padding: '3px 7px', fontSize: 10 }}>{speed}</button>
          ))}
          <button type="button" disabled={running} onClick={() => spin()} style={{ background: running ? '#374151' : '#10b981', color: '#03120d', border: 0, borderRadius: 7, padding: '4px 12px', fontWeight: 700, fontSize: 11 }}>{running ? 'Spinning…' : 'Spin'}</button>
        </div>
      </div>
    </div>
  )
})

PixiSlotCabinet.displayName = 'PixiSlotCabinet'
