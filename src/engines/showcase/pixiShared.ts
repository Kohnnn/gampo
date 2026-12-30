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
  let sceneCleanup: (() => void) | undefined
  let resizeObserver: ResizeObserver | undefined
  const resizeListeners = new Set<SceneResize>()

  try {
    const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
    await app.init({
      antialias: true,
      autoDensity: true,
      backgroundAlpha: 0,
      resolution: dpr,
      preference: 'webgl',
      width: Math.max(1, host.clientWidth),
      height: Math.max(1, host.clientHeight),
    })
    if (disposed) {
      app.destroy({ removeView: true }, { children: true, texture: false, textureSource: false, context: true })
      return () => undefined
    }
    host.appendChild(app.canvas)
    app.canvas.style.width = '100%'
    app.canvas.style.height = '100%'
    app.canvas.style.display = 'block'
    const root = new Container()
    app.stage.addChild(root)
    const resize = () => {
      const width = Math.max(1, host.clientWidth)
      const height = Math.max(1, host.clientHeight)
      const currentDpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      app.renderer.resize(width, height)
      resizeListeners.forEach((listener) => listener(width, height, currentDpr))
    }
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(host)
    resize()
    sceneCleanup = setup(app, root, app.screen.width, app.screen.height, (listener) => {
      resizeListeners.add(listener)
      return () => resizeListeners.delete(listener)
    }) ?? undefined
  } catch {
    app.destroy({ removeView: true }, { children: true, texture: false, textureSource: false, context: true })
  }

  return () => {
    disposed = true
    resizeObserver?.disconnect()
    resizeObserver = undefined
    resizeListeners.clear()
    try { sceneCleanup?.() } catch { /* visual cleanup is best effort */ }
    try { app.ticker.stop() } catch { /* already stopped */ }
    try { app.destroy({ removeView: true }, { children: true, texture: false, textureSource: false, context: true }) } catch { /* already destroyed */ }
  }
}

export function addTicker(app: Application, callback: (ticker: Ticker) => void): () => void {
  app.ticker.add(callback)
  return () => app.ticker.remove(callback)
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
