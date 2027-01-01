import { Application, Container, type Ticker } from 'pixi.js'

export type SceneResize = (width: number, height: number, dpr: number) => void
export type SceneSetup = (
  app: Application,
  root: Container,
  width: number,
  height: number,
  subscribeResize: (listener: SceneResize) => () => void,
) => (() => void) | void

/** Mount a Pixi v8 scene into a host element with DPR-aware resize and full cleanup. */
export async function mountPixiScene(host: HTMLDivElement, setup: SceneSetup): Promise<() => void> {
  const app = new Application()
  let disposed = false
  let initialized = false
  let hasInitialLayout = false
  let sceneCleanup: (() => void) | undefined
  let resizeObserver: ResizeObserver | undefined
  let canvasEl: HTMLCanvasElement | undefined
  const resizeListeners = new Set<SceneResize>()

  const safeDestroy = () => {
    try {
      app.ticker?.stop()
    } catch {
      /* already stopped */
    }
    if (initialized) {
      try {
        app.destroy({ removeView: true }, { children: true, texture: false, textureSource: false, context: true })
      } catch {
        /* already destroyed */
      }
    }
    try {
      canvasEl?.remove()
    } catch {
      /* already detached */
    }
    canvasEl = undefined
  }

  try {
    const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
    const initWidth = Math.max(1, host.clientWidth || 320)
    const initHeight = Math.max(1, host.clientHeight || 260)
    await app.init({
      antialias: true,
      autoDensity: true,
      backgroundAlpha: 0,
      resolution: dpr,
      preference: 'webgl',
      width: initWidth,
      height: initHeight,
    })
    initialized = true
    if (disposed) {
      safeDestroy()
      return () => undefined
    }
    canvasEl = app.canvas
    host.appendChild(app.canvas)
    app.canvas.style.width = '100%'
    app.canvas.style.height = '100%'
    app.canvas.style.display = 'block'
    const root = new Container()
    app.stage.addChild(root)
    const resize = (isObserverCallback = false) => {
      if (disposed || !app.renderer) return
      const rawW = host.clientWidth
      const rawH = host.clientHeight
      if (isObserverCallback && hasInitialLayout && (rawW <= 0 || rawH <= 0)) {
        return
      }
      const width = Math.max(1, rawW || initWidth)
      const height = Math.max(1, rawH || initHeight)
      const currentDpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      app.renderer.resize(width, height)
      hasInitialLayout = true
      resizeListeners.forEach((listener) => listener(width, height, currentDpr))
    }
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => resize(true))
      resizeObserver.observe(host)
    }
    resize(false)
    sceneCleanup =
      setup(app, root, app.screen.width, app.screen.height, (listener) => {
        resizeListeners.add(listener)
        return () => resizeListeners.delete(listener)
      }) ?? undefined
  } catch {
    host.dataset.pixiFallback = 'true'
    safeDestroy()
  }

  return () => {
    disposed = true
    resizeObserver?.disconnect()
    resizeObserver = undefined
    resizeListeners.clear()
    try {
      sceneCleanup?.()
    } catch {
      /* visual cleanup is best effort */
    }
    sceneCleanup = undefined
    safeDestroy()
  }
}

export function addTicker(app: Application, callback: (ticker: Ticker) => void): () => void {
  app.ticker.add(callback)
  return () => {
    try {
      app.ticker.remove(callback)
    } catch {
      /* ticker already destroyed */
    }
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
