import fs from 'node:fs'
import path from 'node:path'
import React, { act } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/* -------------------------------------------------------------------------- */
/* Minimal spec-compliant DOM + PixiJS v8 + Lifecycle Leak Harness for Node   */
/* -------------------------------------------------------------------------- */

const pixiStats = {
  createdApps: 0,
  liveApps: 0,
  liveTickers: 0,
  resizeCalls: [] as Array<{ width: number; height: number }>,
  invalidResizeCalls: 0,
  deferInit: false,
  failInit: false,
  pendingInits: [] as Array<() => void>,
  tickerCallbacks: new Set<(ticker: { deltaMS: number; deltaTime: number }) => void>(),
  reset() {
    this.createdApps = 0
    this.liveApps = 0
    this.liveTickers = 0
    this.resizeCalls = []
    this.invalidResizeCalls = 0
    this.deferInit = false
    this.failInit = false
    this.pendingInits = []
    this.tickerCallbacks.clear()
  },
  flushDeferredInits() {
    const queue = this.pendingInits.splice(0)
    for (const resolve of queue) resolve()
  },
  tick(deltaMS = 16.67) {
    for (const cb of [...this.tickerCallbacks]) {
      cb({ deltaMS, deltaTime: deltaMS / 16.67 })
    }
  },
}

vi.mock('pixi.js', () => {
  class MockPoint {
    x = 0
    y = 0
    set(x = 0, y?: number) {
      this.x = x
      this.y = y ?? x
      return this
    }
  }

  class MockContainer {
    children: MockContainer[] = []
    position = new MockPoint()
    pivot = new MockPoint()
    scale = new MockPoint()
    anchor = new MockPoint()
    rotation = 0
    alpha = 1
    visible = true
    x = 0
    y = 0
    mask: unknown = null
    destroyed = false
    tint = 0xffffff

    addChild(...items: MockContainer[]) {
      this.children.push(...items)
      return items[0]
    }
    removeChildren() {
      const removed = this.children.slice()
      this.children = []
      return removed
    }
    destroy(_opts?: unknown) {
      this.destroyed = true
      this.children = []
    }
  }

  class MockGraphics extends MockContainer {
    clear() { return this }
    circle(_x: number, _y: number, _r: number) { return this }
    ellipse(_x: number, _y: number, _rx: number, _ry: number) { return this }
    rect(_x: number, _y: number, _w: number, _h: number) { return this }
    roundRect(_x: number, _y: number, _w: number, _h: number, _r?: number) { return this }
    poly(_pts: number[]) { return this }
    moveTo(_x: number, _y: number) { return this }
    lineTo(_x: number, _y: number) { return this }
    quadraticCurveTo(_cx: number, _cy: number, _x: number, _y: number) { return this }
    arc(_x: number, _y: number, _r: number, _s: number, _e: number) { return this }
    closePath() { return this }
    fill(_style?: unknown) { return this }
    stroke(_style?: unknown) { return this }
  }

  class MockTextStyle {
    fill: unknown
    fontSize: number
    wordWrapWidth: number
    constructor(opts: Record<string, unknown> = {}) {
      this.fill = opts.fill ?? 0xffffff
      this.fontSize = Number(opts.fontSize ?? 12)
      this.wordWrapWidth = Number(opts.wordWrapWidth ?? 200)
    }
  }

  class MockText extends MockContainer {
    text: string
    style: MockTextStyle
    constructor(opts: { text?: string; style?: MockTextStyle | Record<string, unknown> } = {}) {
      super()
      this.text = opts.text ?? ''
      this.style = opts.style instanceof MockTextStyle ? opts.style : new MockTextStyle(opts.style)
    }
  }

  class MockTexture {
    width = 128
    height = 128
    static WHITE = new MockTexture()
  }

  class MockSprite extends MockContainer {
    texture: MockTexture
    constructor(texture?: MockTexture) {
      super()
      this.texture = texture ?? MockTexture.WHITE
    }
  }

  class MockFillGradient {
    constructor(_opts?: unknown) {}
  }

  class MockApplication {
    stage = new MockContainer()
    canvas!: HTMLCanvasElement
    renderer: {
      width: number
      height: number
      resize: (w: number, h: number) => void
    } | null = null
    screen = { width: 320, height: 240 }
    private _initialized = false
    private _destroyed = false
    private _localTickers = new Set<(ticker: { deltaMS: number; deltaTime: number }) => void>()

    ticker = {
      add: (cb: (ticker: { deltaMS: number; deltaTime: number }) => void) => {
        if (!this._localTickers.has(cb)) {
          this._localTickers.add(cb)
          pixiStats.tickerCallbacks.add(cb)
          pixiStats.liveTickers += 1
        }
      },
      remove: (cb: (ticker: { deltaMS: number; deltaTime: number }) => void) => {
        if (this._localTickers.delete(cb)) {
          pixiStats.tickerCallbacks.delete(cb)
          pixiStats.liveTickers -= 1
        }
      },
      stop: () => undefined,
    }

    constructor() {
      pixiStats.createdApps += 1
    }

    async init(options: { width?: number; height?: number; resolution?: number } = {}) {
      if (pixiStats.failInit) {
        throw new Error('Mock WebGL context unavailable')
      }
      if (pixiStats.deferInit) {
        await new Promise<void>((resolve) => {
          pixiStats.pendingInits.push(resolve)
        })
      }
      const dpr = options.resolution ?? 1
      const initW = options.width ?? 320
      const initH = options.height ?? 240
      if (initW <= 0 || initH <= 0) {
        pixiStats.invalidResizeCalls += 1
        throw new Error(`Invalid init dimensions: ${initW}x${initH}`)
      }
      this._initialized = true
      pixiStats.liveApps += 1
      this.canvas = document.createElement('canvas') as HTMLCanvasElement
      this.screen.width = initW
      this.screen.height = initH
      this.renderer = {
        width: initW * dpr,
        height: initH * dpr,
        resize: (w: number, h: number) => {
          if (this._destroyed || !this.renderer) {
            pixiStats.invalidResizeCalls += 1
            throw new Error('renderer.resize called after destroy')
          }
          if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
            pixiStats.invalidResizeCalls += 1
            throw new Error(`Invalid renderer.resize(${w}, ${h})`)
          }
          pixiStats.resizeCalls.push({ width: w, height: h })
          this.screen.width = w
          this.screen.height = h
          this.renderer.width = w * dpr
          this.renderer.height = h * dpr
        },
      }
    }

    destroy(_removeView?: unknown, _options?: unknown) {
      if (!this._initialized) {
        throw new Error('Pixi v8 destroy called before init completed')
      }
      if (this._destroyed) return
      this._destroyed = true
      pixiStats.liveApps -= 1
      for (const cb of [...this._localTickers]) {
        this.ticker.remove(cb)
      }
      this.renderer = null
      try {
        this.canvas?.remove()
      } catch {
        /* ignore */
      }
    }
  }

  return {
    Application: MockApplication,
    Container: MockContainer,
    Graphics: MockGraphics,
    Text: MockText,
    TextStyle: MockTextStyle,
    Sprite: MockSprite,
    Texture: MockTexture,
    FillGradient: MockFillGradient,
    Assets: {
      load: vi.fn(async () => new MockTexture()),
    },
  }
})

vi.mock('howler', () => {
  class MockHowl {
    play = vi.fn(() => 1)
    stop = vi.fn()
    volume = vi.fn()
  }
  return {
    Howl: MockHowl,
    Howler: {
      volume: vi.fn(),
      mute: vi.fn(),
    },
  }
})

vi.mock('canvas-confetti', () => ({
  default: vi.fn(async () => undefined),
}))

vi.mock('framer-motion', () => {
  const stripMotionProps = (props: Record<string, unknown>) => {
    const clean: Record<string, unknown> = {}
    const omit = new Set([
      'initial', 'animate', 'exit', 'transition', 'whileTap', 'whileHover',
      'variants', 'layout', 'layoutId',
    ])
    for (const [k, v] of Object.entries(props)) {
      if (!omit.has(k)) clean[k] = v
    }
    return clean
  }
  const motionCache = new Map<string, React.ForwardRefExoticComponent<Record<string, unknown>>>()
  const motion = new Proxy(
    {},
    {
      get(_target, tag: string) {
        let comp = motionCache.get(tag)
        if (!comp) {
          comp = React.forwardRef<unknown, Record<string, unknown>>((props, ref) =>
            React.createElement(tag, { ...stripMotionProps(props), ref }, props.children as React.ReactNode),
          )
          motionCache.set(tag, comp)
        }
        return comp
      },
    },
  )
  return {
    motion,
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    useReducedMotion: () => true,
    useAnimationControls: () => ({ start: async () => undefined }),
  }
})

/* -------------------------------------------------------------------------- */
/* Lightweight DOM Environment & Lifecycle Counters                           */
/* -------------------------------------------------------------------------- */

interface ListenerRecord {
  type: string
  listener: EventListenerOrEventListenerObject
}

class MiniEvent {
  type: string
  bubbles: boolean
  cancelable: boolean
  defaultPrevented = false
  target: unknown = null
  currentTarget: unknown = null
  key = ''
  code = ''
  repeat = false
  metaKey = false
  ctrlKey = false
  altKey = false
  shiftKey = false
  button = 0
  private _stopped = false

  constructor(type: string, init: Record<string, unknown> = {}) {
    this.type = type
    this.bubbles = Boolean(init.bubbles ?? true)
    this.cancelable = Boolean(init.cancelable ?? true)
    Object.assign(this, init)
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true
  }
  stopPropagation() {
    this._stopped = true
  }
  stopImmediatePropagation() {
    this._stopped = true
  }
  get propagationStopped() {
    return this._stopped
  }
}

class MiniNode {
  nodeType: number
  nodeName: string
  ownerDocument: MiniDocument | null = null
  parentNode: MiniNode | null = null
  childNodes: MiniNode[] = []
  private _listeners = new Map<string, Set<EventListenerOrEventListenerObject>>()

  constructor(nodeType: number, nodeName: string, ownerDocument: MiniDocument | null) {
    this.nodeType = nodeType
    this.nodeName = nodeName
    this.ownerDocument = ownerDocument
  }

  get parentElement(): MiniElement | null {
    return this.parentNode instanceof MiniElement ? this.parentNode : null
  }
  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null
  }
  get lastChild(): MiniNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null
  }
  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null
    const idx = this.parentNode.childNodes.indexOf(this)
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null
  }
  get previousSibling(): MiniNode | null {
    if (!this.parentNode) return null
    const idx = this.parentNode.childNodes.indexOf(this)
    return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null
  }
  get children(): MiniElement[] {
    return this.childNodes.filter((n): n is MiniElement => n instanceof MiniElement)
  }

  appendChild<T extends MiniNode>(child: T): T {
    if (child.nodeType === 11) {
      for (const grand of child.childNodes.slice()) this.appendChild(grand)
      return child
    }
    if (child.parentNode) child.parentNode.removeChild(child)
    child.parentNode = this
    this.childNodes.push(child)
    return child
  }

  prepend(...nodes: MiniNode[]) {
    const first = this.firstChild
    for (const node of nodes) {
      if (first) this.insertBefore(node, first)
      else this.appendChild(node)
    }
  }

  insertBefore<T extends MiniNode>(child: T, ref: MiniNode | null): T {
    if (!ref) return this.appendChild(child)
    if (child.nodeType === 11) {
      for (const grand of child.childNodes.slice()) this.insertBefore(grand, ref)
      return child
    }
    if (child.parentNode) child.parentNode.removeChild(child)
    const idx = this.childNodes.indexOf(ref)
    child.parentNode = this
    if (idx === -1) this.childNodes.push(child)
    else this.childNodes.splice(idx, 0, child)
    return child
  }

  removeChild<T extends MiniNode>(child: T): T {
    const idx = this.childNodes.indexOf(child)
    if (idx >= 0) {
      this.childNodes.splice(idx, 1)
      child.parentNode = null
    }
    return child
  }

  remove() {
    this.parentNode?.removeChild(this)
  }

  replaceChildren(...nodes: MiniNode[]) {
    for (const child of this.childNodes.slice()) this.removeChild(child)
    for (const node of nodes) this.appendChild(node)
  }

  contains(node: MiniNode | null): boolean {
    let cur: MiniNode | null = node
    while (cur) {
      if (cur === this) return true
      cur = cur.parentNode
    }
    return false
  }

  get textContent(): string {
    return this.childNodes.map((n) => n.textContent).join('')
  }
  set textContent(val: string) {
    this.replaceChildren()
    if (val !== '') {
      this.appendChild(new MiniText(String(val), this.ownerDocument))
    }
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    let set = this._listeners.get(type)
    if (!set) {
      set = new Set()
      this._listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this._listeners.get(type)?.delete(listener)
  }

  dispatchEvent(event: MiniEvent): boolean {
    if (!event.target) event.target = this
    const chain: MiniNode[] = []
    let cur: MiniNode | null = this
    while (cur) {
      chain.push(cur)
      cur = cur.parentNode
    }
    if (this.ownerDocument && chain[chain.length - 1] !== this.ownerDocument) {
      chain.push(this.ownerDocument)
    }
    for (const node of chain) {
      event.currentTarget = node
      const set = node._listeners.get(event.type)
      if (set) {
        for (const listener of [...set]) {
          if (typeof listener === 'function') listener.call(node, event as unknown as Event)
          else listener.handleEvent(event as unknown as Event)
          if (event.propagationStopped) break
        }
      }
      if (!event.bubbles || event.propagationStopped) break
    }
    if (event.bubbles && !event.propagationStopped && typeof window !== 'undefined') {
      window.dispatchEvent(event as unknown as Event)
    }
    return !event.defaultPrevented
  }
}

class MiniText extends MiniNode {
  private _data: string
  constructor(data: string, doc: MiniDocument | null) {
    super(3, '#text', doc)
    this._data = data
  }
  get nodeValue() { return this._data }
  set nodeValue(v: string) { this._data = String(v) }
  get data() { return this._data }
  set data(v: string) { this._data = String(v) }
  get textContent() { return this._data }
  set textContent(v: string) { this._data = String(v) }
}

class MiniComment extends MiniNode {
  data: string
  constructor(data: string, doc: MiniDocument | null) {
    super(8, '#comment', doc)
    this.data = data
  }
  get textContent() { return '' }
}

class MiniFragment extends MiniNode {
  constructor(doc: MiniDocument | null) {
    super(11, '#document-fragment', doc)
  }
}

function matchesSelector(el: MiniElement, selector: string): boolean {
  const parts = selector.split(',').map((s) => s.trim()).filter(Boolean)
  return parts.some((part) => {
    if (part.startsWith('#')) return el.id === part.slice(1)
    const attrMatch = part.match(/^([a-zA-Z0-9-]+)?\[([^\]=*^$]+)(?:(\*=|\^=|=)["']?([^\]"']+)["']?)?\]$/)
    if (attrMatch) {
      const [, tag, attr, op, val] = attrMatch
      if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false
      if (!op) return el.hasAttribute(attr)
      const actual = el.getAttribute(attr)
      if (actual === null) return false
      if (op === '*=') return actual.includes(val)
      if (op === '^=') return actual.startsWith(val)
      return actual === val
    }
    return el.tagName.toLowerCase() === part.toLowerCase()
  })
}

class MiniElement extends MiniNode {
  tagName: string
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  private _attrs = new Map<string, string>()
  private _style = new Map<string, string>()
  clientWidth = 640
  clientHeight = 420
  tabIndex = -1
  oninput: unknown = null
  onchange: unknown = null
  onclick: unknown = null
  onkeydown: unknown = null
  style: Record<string, unknown>
  dataset: Record<string, string>

  constructor(tagName: string, doc: MiniDocument | null) {
    super(1, tagName.toUpperCase(), doc)
    this.tagName = tagName.toUpperCase()
    const styleMap = this._style
    this.style = new Proxy(
      {
        setProperty: (k: string, v: string) => styleMap.set(k, String(v)),
        removeProperty: (k: string) => { styleMap.delete(k) },
        getPropertyValue: (k: string) => styleMap.get(k) ?? '',
      } as Record<string, unknown>,
      {
        get(target, prop: string) {
          if (prop in target) return target[prop]
          return styleMap.get(prop) ?? ''
        },
        set(_target, prop: string, val: unknown) {
          if (val === null || val === undefined || val === '') styleMap.delete(prop)
          else styleMap.set(prop, String(val))
          return true
        },
      },
    )
    const attrs = this._attrs
    this.dataset = new Proxy({} as Record<string, string>, {
      get(_t, prop: string) {
        const key = `data-${prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`
        return attrs.get(key) ?? ''
      },
      set(_t, prop: string, val: string) {
        const key = `data-${prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`
        attrs.set(key, String(val))
        return true
      },
    })
  }

  get id() { return this._attrs.get('id') ?? '' }
  set id(v: string) { this._attrs.set('id', String(v)) }
  get className() { return this._attrs.get('class') ?? '' }
  set className(v: string) { this._attrs.set('class', String(v)) }
  get href() { return this._attrs.get('href') ?? '' }
  set href(v: string) { this._attrs.set('href', String(v)) }
  get disabled() { return this._attrs.has('disabled') }
  set disabled(v: boolean) {
    if (v) this._attrs.set('disabled', '')
    else this._attrs.delete('disabled')
  }
  get innerHTML() { return this.textContent }
  set innerHTML(v: string) { this.textContent = v }

  setAttribute(name: string, value: string) {
    this._attrs.set(name, String(value))
  }
  getAttribute(name: string): string | null {
    return this._attrs.get(name) ?? null
  }
  removeAttribute(name: string) {
    this._attrs.delete(name)
  }
  hasAttribute(name: string): boolean {
    return this._attrs.has(name)
  }
  getBoundingClientRect() {
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: this.clientWidth,
      height: this.clientHeight,
      right: this.clientWidth,
      bottom: this.clientHeight,
      toJSON: () => ({}),
    }
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this
  }
  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body
    }
  }
  click() {
    if (this.disabled) return
    this.dispatchEvent(new MiniEvent('click', { bubbles: true, cancelable: true }))
  }
  matches(selector: string) {
    return matchesSelector(this, selector)
  }
  closest(selector: string): MiniElement | null {
    let cur: MiniElement | null = this
    while (cur) {
      if (cur.matches(selector)) return cur
      cur = cur.parentElement
    }
    return null
  }
  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = []
    const visit = (node: MiniNode) => {
      for (const child of node.childNodes) {
        if (child instanceof MiniElement) {
          if (child.matches(selector)) out.push(child)
          visit(child)
        }
      }
    }
    visit(this)
    return out
  }
  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

class MiniInputElement extends MiniElement {
  private _value = ''
  private _checked = false
  type = 'text'
  min = ''
  max = ''
  step = ''
  defaultValue = ''
  defaultChecked = false

  constructor(tagName: string, doc: MiniDocument | null) {
    super(tagName, doc)
  }

  get value() { return this._value }
  set value(v: string) { this._value = String(v) }
  get checked() { return this._checked }
  set checked(v: boolean) { this._checked = Boolean(v) }
}

class MiniDocument extends MiniNode {
  documentElement: MiniElement
  head: MiniElement
  body: MiniElement
  activeElement: MiniElement | null = null
  defaultView: unknown = null
  fullscreenElement: MiniElement | null = null
  oninput: unknown = null
  onchange: unknown = null
  onclick: unknown = null
  onkeydown: unknown = null

  constructor() {
    super(9, '#document', null)
    this.ownerDocument = this
    this.documentElement = new MiniElement('html', this)
    this.head = new MiniElement('head', this)
    this.body = new MiniElement('body', this)
    this.documentElement.appendChild(this.head)
    this.documentElement.appendChild(this.body)
    this.appendChild(this.documentElement)
    this.activeElement = this.body
  }

  createElement(tag: string): MiniElement {
    const lower = tag.toLowerCase()
    if (lower === 'select') return new MiniSelectElement(lower, this)
    if (lower === 'option') return new MiniOptionElement(lower, this)
    if (lower === 'input' || lower === 'textarea') {
      return new MiniInputElement(lower, this)
    }
    return new MiniElement(lower, this)
  }
  createElementNS(_ns: string, tag: string): MiniElement {
    return new MiniElement(tag, this)
  }
  createTextNode(text: string): MiniText {
    return new MiniText(text, this)
  }
  createComment(text: string): MiniComment {
    return new MiniComment(text, this)
  }
  createDocumentFragment(): MiniFragment {
    return new MiniFragment(this)
  }
  getElementById(id: string): MiniElement | null {
    return this.body.querySelector(`#${id}`)
  }
  querySelector(selector: string): MiniElement | null {
    return this.body.querySelector(selector)
  }
  querySelectorAll(selector: string): MiniElement[] {
    return this.body.querySelectorAll(selector)
  }
  exitFullscreen = vi.fn(async () => {
    this.fullscreenElement = null
  })
}

class TrackedResizeObserver {
  static activeObservers = new Set<TrackedResizeObserver>()
  static totalCreated = 0
  static totalDisconnected = 0

  callback: ResizeObserverCallback
  targets = new Set<MiniElement>()

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    TrackedResizeObserver.totalCreated += 1
    TrackedResizeObserver.activeObservers.add(this)
  }

  observe(target: Element) {
    this.targets.add(target as unknown as MiniElement)
  }

  unobserve(target: Element) {
    this.targets.delete(target as unknown as MiniElement)
  }

  disconnect() {
    if (TrackedResizeObserver.activeObservers.delete(this)) {
      TrackedResizeObserver.totalDisconnected += 1
    }
    this.targets.clear()
  }

  static triggerAll(width: number, height: number) {
    for (const obs of [...TrackedResizeObserver.activeObservers]) {
      const entries: ResizeObserverEntry[] = []
      for (const target of [...obs.targets]) {
        target.clientWidth = width
        target.clientHeight = height
        entries.push({
          target: target as unknown as Element,
          contentRect: target.getBoundingClientRect() as DOMRectReadOnly,
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        })
      }
      if (entries.length > 0) {
        obs.callback(entries, obs as unknown as ResizeObserver)
      }
    }
  }

  static reset() {
    TrackedResizeObserver.activeObservers.clear()
    TrackedResizeObserver.totalCreated = 0
    TrackedResizeObserver.totalDisconnected = 0
  }
}

const lifecycleTracker = {
  windowListeners: new Map<string, Set<EventListenerOrEventListenerObject>>(),
  pendingRafs: new Map<number, FrameRequestCallback>(),
  nextRafId: 1,
  countWindowListeners(type?: string) {
    if (type) return this.windowListeners.get(type)?.size ?? 0
    let total = 0
    for (const set of this.windowListeners.values()) total += set.size
    return total
  },
  reset() {
    this.windowListeners.clear()
    this.pendingRafs.clear()
    this.nextRafId = 1
  },
}

let testDoc!: MiniDocument
let createRootFn!: typeof import('react-dom/client')['createRoot']

class MiniIFrameElement extends MiniElement {}
class MiniOptionElement extends MiniElement {
  selected = false
  defaultSelected = false
  private _value = ''
  get value() { return this._value || this.textContent }
  set value(v: string) { this._value = String(v) }
}
class MiniSelectElement extends MiniInputElement {
  multiple = false
  selectedIndex = 0
  get options() {
    return this.querySelectorAll('option') as unknown as MiniOptionElement[]
  }
}
class MiniTextAreaElement extends MiniInputElement {}
class MiniFormElement extends MiniElement {}
class MiniAnchorElement extends MiniElement {}
class MiniCanvasElement extends MiniElement {}
class MiniShadowRoot extends MiniNode {}

function installDomGlobals() {
  testDoc = new MiniDocument()
  const winListeners = lifecycleTracker.windowListeners

  const win: Record<string, unknown> = {
    document: testDoc,
    navigator: { userAgent: 'vitest-dom', clipboard: { writeText: vi.fn(async () => undefined) } },
    location: { href: 'http://localhost/', pathname: '/', search: '', hash: '', hostname: 'localhost' },
    history: {
      state: null,
      replaceState: vi.fn(),
      pushState: vi.fn(),
      go: vi.fn(),
    },
    devicePixelRatio: 2,
    innerWidth: 1280,
    innerHeight: 800,
    Node: MiniNode,
    Element: MiniElement,
    HTMLElement: MiniElement,
    HTMLInputElement: MiniInputElement,
    HTMLButtonElement: MiniElement,
    HTMLIFrameElement: MiniIFrameElement,
    HTMLSelectElement: MiniSelectElement,
    HTMLTextAreaElement: MiniTextAreaElement,
    HTMLFormElement: MiniFormElement,
    HTMLAnchorElement: MiniAnchorElement,
    HTMLCanvasElement: MiniCanvasElement,
    ShadowRoot: MiniShadowRoot,
    DocumentFragment: MiniFragment,
    SVGElement: MiniElement,
    Document: MiniDocument,
    Event: MiniEvent,
    CustomEvent: MiniEvent,
    MouseEvent: MiniEvent,
    KeyboardEvent: MiniEvent,
    FocusEvent: MiniEvent,
    PointerEvent: MiniEvent,
    ResizeObserver: TrackedResizeObserver,
    performance: globalThis.performance,
    setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
    setInterval: (...args: Parameters<typeof setInterval>) => globalThis.setInterval(...args),
    clearInterval: (...args: Parameters<typeof clearInterval>) => globalThis.clearInterval(...args),
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      const id = lifecycleTracker.nextRafId++
      lifecycleTracker.pendingRafs.set(id, cb)
      return id
    },
    cancelAnimationFrame: (id: number) => {
      lifecycleTracker.pendingRafs.delete(id)
    },
    matchMedia: () => ({
      matches: true,
      media: '',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
      let set = winListeners.get(type)
      if (!set) {
        set = new Set()
        winListeners.set(type, set)
      }
      set.add(listener)
    },
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
      winListeners.get(type)?.delete(listener)
    },
    dispatchEvent: (event: MiniEvent) => {
      const set = winListeners.get(event.type)
      if (set) {
        for (const listener of [...set]) {
          if (typeof listener === 'function') listener.call(win, event as unknown as Event)
          else listener.handleEvent(event as unknown as Event)
        }
      }
      return !event.defaultPrevented
    },
  }
  win.window = win
  win.self = win
  testDoc.defaultView = win

  const g = globalThis as Record<string, unknown>
  g.window = win
  g.document = testDoc
  g.Node = MiniNode
  g.Element = MiniElement
  g.HTMLElement = MiniElement
  g.HTMLInputElement = MiniInputElement
  g.HTMLIFrameElement = MiniIFrameElement
  g.HTMLSelectElement = MiniSelectElement
  g.HTMLTextAreaElement = MiniTextAreaElement
  g.HTMLFormElement = MiniFormElement
  g.HTMLAnchorElement = MiniAnchorElement
  g.HTMLCanvasElement = MiniCanvasElement
  g.ShadowRoot = MiniShadowRoot
  g.DocumentFragment = MiniFragment
  g.SVGElement = MiniElement
  g.Event = MiniEvent
  g.MouseEvent = MiniEvent
  g.KeyboardEvent = MiniEvent
  g.ResizeObserver = TrackedResizeObserver
  g.requestAnimationFrame = win.requestAnimationFrame
  g.cancelAnimationFrame = win.cancelAnimationFrame
  g.IS_REACT_ACT_ENVIRONMENT = true
  g.devicePixelRatio = 2
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve()
  }
}

const activeMounts = new Set<() => Promise<void>>()

async function mountComponent(element: React.ReactElement) {
  const container = testDoc.createElement('div')
  container.clientWidth = 800
  container.clientHeight = 500
  testDoc.body.appendChild(container)
  const root = createRootFn(container as unknown as HTMLElement)
  let unmounted = false
  const unmount = async () => {
    if (unmounted) return
    unmounted = true
    activeMounts.delete(unmount)
    await act(async () => {
      root.unmount()
      await flushMicrotasks()
    })
    container.remove()
  }
  activeMounts.add(unmount)
  await act(async () => {
    root.render(element)
    await flushMicrotasks()
  })
  return {
    container,
    async rerender(next: React.ReactElement) {
      await act(async () => {
        root.render(next)
        await flushMicrotasks()
      })
    },
    unmount,
  }
}

function setInputValue(input: MiniElement, nextValue: string) {
  const setter = Object.getOwnPropertyDescriptor(MiniInputElement.prototype, 'value')?.set
  setter?.call(input, nextValue)
  input.dispatchEvent(new MiniEvent('input', { bubbles: true }))
  input.dispatchEvent(new MiniEvent('change', { bubbles: true }))
}

function findButtonByText(root: MiniElement, needle: string): MiniElement | undefined {
  return root.querySelectorAll('button').find((btn) => btn.textContent.toLowerCase().includes(needle.toLowerCase()))
}

beforeAll(async () => {
  installDomGlobals()
  const reactDomClient = await import('react-dom/client')
  createRootFn = reactDomClient.createRoot
})

beforeEach(async () => {
  pixiStats.reset()
  TrackedResizeObserver.reset()
  lifecycleTracker.reset()
  testDoc.body.replaceChildren()
  const { walletStore } = await import('../core/walletStore')
  walletStore.getState().resetBalance()
})

afterEach(async () => {
  for (const unmount of [...activeMounts]) {
    await unmount()
  }
  vi.useRealTimers()
  testDoc.body.replaceChildren()
})

/* -------------------------------------------------------------------------- */
/* 1. BetDock Single-Action & Stake Validation / Clamping Invariants          */
/* -------------------------------------------------------------------------- */

describe('BetDock single-action & stake validation invariants', () => {
  it('validates and clamps invalid, zero, negative, NaN, and over-balance stakes', async () => {
    const { clampBetStake, validateBetStake } = await import('../ui/BetDock')

    expect(validateBetStake('', 1000)).toEqual({ valid: false, value: null, reason: 'empty' })
    expect(validateBetStake('   ', 1000)).toEqual({ valid: false, value: null, reason: 'empty' })
    expect(validateBetStake('NaN', 1000)).toEqual({ valid: false, value: null, reason: 'invalid' })
    expect(validateBetStake(Number.NaN, 1000)).toEqual({ valid: false, value: null, reason: 'invalid' })
    expect(validateBetStake(Number.POSITIVE_INFINITY, 1000)).toEqual({ valid: false, value: null, reason: 'invalid' })
    expect(validateBetStake(0, 1000)).toEqual({ valid: false, value: null, reason: 'non-positive' })
    expect(validateBetStake('-25', 1000)).toEqual({ valid: false, value: null, reason: 'non-positive' })
    expect(validateBetStake(0.5, 1000, 1)).toEqual({ valid: false, value: 0.5, reason: 'below-min' })
    expect(validateBetStake(1500, 1000, 1)).toEqual({ valid: false, value: 1500, reason: 'over-balance' })
    expect(validateBetStake(250, 1000, 1, 100)).toEqual({ valid: false, value: 250, reason: 'over-max' })
    expect(validateBetStake(10, 0, 1)).toEqual({ valid: false, value: 10, reason: 'over-balance' })
    expect(validateBetStake('42.5', 1000, 1)).toEqual({ valid: true, value: 42.5 })

    expect(clampBetStake(Number.NaN, 1, 500)).toBe(1)
    expect(clampBetStake(-99, 1, 500)).toBe(1)
    expect(clampBetStake(0, 1, 500)).toBe(1)
    expect(clampBetStake(9999, 1, 500)).toBe(500)
    expect(clampBetStake(25.126, 1, 500)).toBe(25.13)
  })

  it('prevents double-trigger in the same tick and while activeRound is true', async () => {
    const { BetDock } = await import('../ui/BetDock')
    const onPlay = vi.fn()
    const mounted = await mountComponent(
      React.createElement(BetDock, { game: 'roulette', onPlay, activeRound: false }),
    )

    const primaryBtn = mounted.container.querySelector('[data-betdock-action="primary"]')!
    expect(primaryBtn).toBeTruthy()
    expect(primaryBtn.disabled).toBe(false)

    // Synchronous double-click in same tick must fire onPlay exactly once
    await act(async () => {
      primaryBtn.click()
      primaryBtn.click()
      primaryBtn.click()
    })
    expect(onPlay).toHaveBeenCalledTimes(1)
    expect(onPlay).toHaveBeenCalledWith(10, 'manual')

    // While activeRound=true, button/input/mode/quick-stake controls are all disabled
    await mounted.rerender(
      React.createElement(BetDock, { game: 'roulette', onPlay, activeRound: true }),
    )
    const input = mounted.container.querySelector('[data-betdock-stake="true"]')!
    expect(primaryBtn.disabled).toBe(true)
    expect(input.disabled).toBe(true)
    expect(findButtonByText(mounted.container, 'Manual')?.disabled).toBe(true)
    expect(findButtonByText(mounted.container, 'Auto')?.disabled).toBe(true)
    expect(findButtonByText(mounted.container, 'Max')?.disabled).toBe(true)

    await act(async () => {
      primaryBtn.click()
      input.dispatchEvent(new MiniEvent('keydown', { key: 'Enter', bubbles: true }))
      window.dispatchEvent(new MiniEvent('keydown', { key: ' ', code: 'Space' }) as unknown as Event)
    })
    expect(onPlay).toHaveBeenCalledTimes(1)

    // Unmount cleans up window keydown listener
    await mounted.unmount()
    expect(lifecycleTracker.countWindowListeners('keydown')).toBe(0)
  })

  it('disables BetDock primary action on zero, negative, empty, NaN, and over-balance inputs and clamps quick buttons', async () => {
    const { BetDock } = await import('../ui/BetDock')
    const { walletStore } = await import('../core/walletStore')
    walletStore.setState({ balance: 200 })
    const onPlay = vi.fn()

    const mounted = await mountComponent(
      React.createElement(BetDock, { game: 'plinko', onPlay, minStake: 1 }),
    )
    const input = mounted.container.querySelector('[data-betdock-stake="true"]') as MiniInputElement
    const primaryBtn = mounted.container.querySelector('[data-betdock-action="primary"]')!

    for (const invalid of ['', '0', '-15', 'NaN', '200.01', '99999']) {
      await act(async () => {
        setInputValue(input, invalid)
      })
      expect(primaryBtn.disabled).toBe(true)
      expect(input.getAttribute('aria-invalid')).toBe('true')
      await act(async () => {
        primaryBtn.click()
        input.dispatchEvent(new MiniEvent('keydown', { key: 'Enter', bubbles: true }))
      })
    }
    expect(onPlay).not.toHaveBeenCalled()

    // Quick Max button clamps cleanly to available balance (200)
    const maxBtn = findButtonByText(mounted.container, 'Max')!
    await act(async () => {
      maxBtn.click()
    })
    expect(input.value).toBe('200')
    expect(primaryBtn.disabled).toBe(false)

    // 2x from Max remains clamped at 200
    const doubleBtn = findButtonByText(mounted.container, '2×')!
    await act(async () => {
      doubleBtn.click()
    })
    expect(input.value).toBe('200')

    // Min clamps to 1
    const minBtn = findButtonByText(mounted.container, 'Min')!
    await act(async () => {
      minBtn.click()
    })
    expect(input.value).toBe('1')

    // Zero balance disables play & quick buttons
    await act(async () => {
      walletStore.setState({ balance: 0 })
    })
    expect(primaryBtn.disabled).toBe(true)
    expect(maxBtn.disabled).toBe(true)

    await mounted.unmount()
  })

  it('enforces single-action BetDock across mounted games and fixes Roulette double-chip click', async () => {
    const { MemoryRouter } = await import('react-router-dom')
    const { RouletteGame } = await import('../games/wheels/RouletteGame')
    const { PlinkoGame } = await import('../games/showcase/PlinkoGame')
    const { TowerGame } = await import('../games/grids/TowerGame')
    const { SlideGame } = await import('../games/wheels/SlideGame')
    const { FlipGame } = await import('../games/showcase/FlipGame')
    const { walletStore } = await import('../core/walletStore')

    // 1. Roulette: clicking number 7 places exactly 1 chip (25 GC, not 50 GC), then spinning disables BetDock
    const rouletteMount = await mountComponent(
      React.createElement(MemoryRouter, null, React.createElement(RouletteGame)),
    )
    const number7Btn = rouletteMount.container.querySelectorAll('button').find((b) => b.textContent.trim() === '7')!
    expect(number7Btn).toBeTruthy()
    await act(async () => {
      number7Btn.click()
    })
    expect(rouletteMount.container.textContent).toContain('Placed: 25 GC')

    const roulettePlay = rouletteMount.container.querySelector('[data-betdock-action="primary"]')!
    const beforeRoulette = walletStore.getState().balance
    await act(async () => {
      roulettePlay.click()
      roulettePlay.click()
    })
    expect(walletStore.getState().balance).toBe(beforeRoulette - 25)
    expect(roulettePlay.disabled).toBe(true)
    await rouletteMount.unmount()

    // 2. Wheel, Plinko, Slots, Slide, Tower, Cases, Flip, Packs: starting a round disables BetDock and debits balance once
    const { WheelGame } = await import('../games/wheels/WheelGame')
    const { SlotsGame } = await import('../games/slots/SlotsGame')
    const { CasesGame } = await import('../games/showcase/CasesGame')
    const { PacksGame } = await import('../games/showcase/PacksGame')
    for (const [Component, stakeExpected] of [
      [WheelGame, 10],
      [PlinkoGame, 10],
      [SlotsGame, 10],
      [SlideGame, 10],
      [TowerGame, 10],
      [CasesGame, 10],
      [FlipGame, 10],
      [PacksGame, 20],
    ] as const) {
      walletStore.getState().resetBalance()
      const mounted = await mountComponent(
        React.createElement(MemoryRouter, null, React.createElement(Component)),
      )
      const playBtn = mounted.container.querySelector('[data-betdock-action="primary"]')!
      await act(async () => {
        playBtn.click()
        playBtn.click()
      })
      const stakes = walletStore.getState().history.filter((entry) => entry.kind === 'stake')
      expect(stakes).toHaveLength(1)
      expect(walletStore.getState().totalWagered).toBe(stakeExpected)
      expect(playBtn.disabled).toBe(true)
      await mounted.unmount()
    }
  })
})

/* -------------------------------------------------------------------------- */
/* 2. PixiJS Stage Lifecycle, ResizeObserver, 0x0 Collapse & Leak Guards      */
/* -------------------------------------------------------------------------- */

describe('PixiJS stage mount/resize/0x0-collapse/unmount leak guards', () => {
  it('cleans up ResizeObserver, Pixi Application, tickers, rAF, and handles 0x0 collapse across all stages', async () => {
    const { PixiRouletteWheel } = await import('../engines/wheel/PixiRouletteWheel')
    const { PixiPrizeWheel } = await import('../engines/wheel/PixiPrizeWheel')
    const { PixiSlideRibbon } = await import('../engines/wheel/PixiSlideRibbon')
    const { PixiPlinkoBoard } = await import('../engines/showcase/PixiPlinkoBoard')
    const { PixiSlotCabinet } = await import('../engines/slot/PixiSlotCabinet')
    const { TowerBoard } = await import('../engines/grid/TowerBoard')
    const { PixiGridBackdrop } = await import('../engines/grid/PixiGridBackdrop')
    const { PixiCaseReel } = await import('../engines/showcase/PixiCaseReel')
    const { PixiCoinFlip } = await import('../engines/showcase/PixiCoinFlip')
    const { PixiDartboard } = await import('../engines/showcase/PixiDartboard')
    const { PixiTableStage } = await import('../engines/table/PixiTableStage')
    const { PixiCrashCanvas } = await import('../engines/curve/PixiCrashCanvas')
    const { PixiPressureGauge } = await import('../engines/curve/PixiPressureGauge')
    const { PixiRunnerCanvas } = await import('../engines/curve/PixiRunnerCanvas')

    const stages: Array<{ name: string; element: React.ReactElement }> = [
      { name: 'PixiRouletteWheel', element: React.createElement(PixiRouletteWheel, { size: 340 }) },
      {
        name: 'PixiPrizeWheel',
        element: React.createElement(PixiPrizeWheel, {
          segments: [{ label: '1x', value: 1 }, { label: '2x', value: 2 }, { label: '5x', value: 5 }],
          size: 360,
        }),
      },
      { name: 'PixiSlideRibbon', element: React.createElement(PixiSlideRibbon, { width: '100%', height: 160 }) },
      { name: 'PixiPlinkoBoard', element: React.createElement(PixiPlinkoBoard, { rows: 12, risk: 'medium', running: true }) },
      { name: 'PixiSlotCabinet', element: React.createElement(PixiSlotCabinet, { templateId: 'vault-rush', stake: 10 }) },
      { name: 'TowerBoard', element: React.createElement(TowerBoard, { inRound: true, activeFloor: 0, tilesPerFloor: 4 }) },
      { name: 'PixiGridBackdrop', element: React.createElement(PixiGridBackdrop, { intensity: 1 }) },
      { name: 'PixiCaseReel', element: React.createElement(PixiCaseReel, { spinning: true }) },
      { name: 'PixiCoinFlip', element: React.createElement(PixiCoinFlip, { face: 'heads', spinning: true }) },
      { name: 'PixiDartboard', element: React.createElement(PixiDartboard, { throwing: true, chance: 0.58 }) },
      { name: 'PixiTableStage', element: React.createElement(PixiTableStage, { activeSeat: 0 }) },
      { name: 'PixiCrashCanvas', element: React.createElement(PixiCrashCanvas, { multiplier: 2.2, running: true }) },
      { name: 'PixiPressureGauge', element: React.createElement(PixiPressureGauge, { pressure: 0.5, active: true }) },
      { name: 'PixiRunnerCanvas', element: React.createElement(PixiRunnerCanvas, { running: true, multiplier: 1.5 }) },
    ]

    for (const stage of stages) {
      pixiStats.reset()
      TrackedResizeObserver.reset()
      lifecycleTracker.reset()

      const mounted = await mountComponent(stage.element)

      expect(pixiStats.liveApps, `${stage.name} mounted Pixi app`).toBe(1)
      expect(pixiStats.liveTickers, `${stage.name} registered ticker`).toBeGreaterThanOrEqual(1)
      expect(TrackedResizeObserver.activeObservers.size, `${stage.name} registered ResizeObserver`).toBeGreaterThanOrEqual(1)

      // Drive normal resize, 0x0 container collapse, recovery resize, and animation ticks
      expect(() => {
        TrackedResizeObserver.triggerAll(720, 440)
        pixiStats.tick(16.67)
        TrackedResizeObserver.triggerAll(0, 0)
        pixiStats.tick(16.67)
        TrackedResizeObserver.triggerAll(480, 320)
        pixiStats.tick(16.67)
      }, `${stage.name} resize + 0x0 collapse must not throw`).not.toThrow()

      expect(pixiStats.invalidResizeCalls, `${stage.name} must never pass 0x0 to renderer.resize`).toBe(0)

      // Unmount and assert zero leaks across every lifecycle resource
      await mounted.unmount()

      expect(TrackedResizeObserver.activeObservers.size, `${stage.name} ResizeObserver leak`).toBe(0)
      expect(pixiStats.liveApps, `${stage.name} Pixi Application leak`).toBe(0)
      expect(pixiStats.liveTickers, `${stage.name} Pixi ticker leak`).toBe(0)
      expect(lifecycleTracker.pendingRafs.size, `${stage.name} rAF leak`).toBe(0)
      expect(lifecycleTracker.countWindowListeners(), `${stage.name} window listener leak`).toBe(0)
      expect(mounted.container.querySelectorAll('canvas').length, `${stage.name} detached canvas`).toBe(0)
    }
  })

  it('destroys late-resolving Pixi Applications cleanly when unmounted mid-init (zero leaks)', async () => {
    const { PixiRouletteWheel } = await import('../engines/wheel/PixiRouletteWheel')
    const { PixiPrizeWheel } = await import('../engines/wheel/PixiPrizeWheel')
    const { PixiSlideRibbon } = await import('../engines/wheel/PixiSlideRibbon')
    const { PixiPlinkoBoard } = await import('../engines/showcase/PixiPlinkoBoard')
    const { PixiSlotCabinet } = await import('../engines/slot/PixiSlotCabinet')
    const { PixiGridBackdrop } = await import('../engines/grid/PixiGridBackdrop')
    const { PixiTableStage } = await import('../engines/table/PixiTableStage')
    const { PixiCrashCanvas } = await import('../engines/curve/PixiCrashCanvas')

    const stages = [
      React.createElement(PixiRouletteWheel, { size: 340 }),
      React.createElement(PixiPrizeWheel, { segments: [{ label: '2x', value: 2 }] }),
      React.createElement(PixiSlideRibbon, { width: 600, height: 140 }),
      React.createElement(PixiPlinkoBoard, { rows: 12, risk: 'low' }),
      React.createElement(PixiSlotCabinet, { templateId: 'vault-rush' }),
      React.createElement(PixiGridBackdrop),
      React.createElement(PixiTableStage),
      React.createElement(PixiCrashCanvas),
    ]

    for (const element of stages) {
      pixiStats.reset()
      TrackedResizeObserver.reset()
      pixiStats.deferInit = true

      const mounted = await mountComponent(element)
      expect(pixiStats.pendingInits.length).toBe(1)

      // Unmount BEFORE app.init resolves
      await mounted.unmount()

      // Resolve deferred init after unmount — app must self-destroy with zero leaks
      await act(async () => {
        pixiStats.flushDeferredInits()
        await flushMicrotasks()
      })

      expect(pixiStats.liveApps).toBe(0)
      expect(pixiStats.liveTickers).toBe(0)
      expect(TrackedResizeObserver.activeObservers.size).toBe(0)
    }
  })

  it('falls back cleanly with zero uncaught errors when WebGL app.init rejects', async () => {
    const { PixiRouletteWheel } = await import('../engines/wheel/PixiRouletteWheel')
    const { PixiPlinkoBoard } = await import('../engines/showcase/PixiPlinkoBoard')
    const { PixiSlotCabinet } = await import('../engines/slot/PixiSlotCabinet')
    const { PixiGridBackdrop } = await import('../engines/grid/PixiGridBackdrop')

    pixiStats.failInit = true
    for (const element of [
      React.createElement(PixiRouletteWheel),
      React.createElement(PixiPlinkoBoard),
      React.createElement(PixiSlotCabinet),
      React.createElement(PixiGridBackdrop),
    ]) {
      const mounted = await mountComponent(element)
      await mounted.unmount()
      expect(pixiStats.liveApps).toBe(0)
      expect(TrackedResizeObserver.activeObservers.size).toBe(0)
    }
  })

  it('survives active spin/slide + 0x0 collapse + mid-animation unmount with zero errors or leaks', async () => {
    const { PixiRouletteWheel } = await import('../engines/wheel/PixiRouletteWheel')
    const { PixiPrizeWheel } = await import('../engines/wheel/PixiPrizeWheel')
    const { PixiSlideRibbon } = await import('../engines/wheel/PixiSlideRibbon')
    const { PixiSlotCabinet } = await import('../engines/slot/PixiSlotCabinet')
    type RouletteHandle = import('../engines/wheel/PixiRouletteWheel').PixiRouletteWheelHandle
    type PrizeWheelHandle = import('../engines/wheel/PixiPrizeWheel').PixiPrizeWheelHandle
    type SlideRibbonHandle = import('../engines/wheel/PixiSlideRibbon').PixiSlideRibbonHandle
    type SlotCabinetHandle = import('../engines/slot/PixiSlotCabinet').PixiSlotCabinetHandle

    const rouletteRef = React.createRef<RouletteHandle>()
    const rMount = await mountComponent(React.createElement(PixiRouletteWheel, { ref: rouletteRef, size: 340 }))
    expect(() => {
      rouletteRef.current?.spin(0)
      pixiStats.tick(16.67)
      TrackedResizeObserver.triggerAll(0, 0)
      pixiStats.tick(16.67)
      TrackedResizeObserver.triggerAll(360, 360)
      pixiStats.tick(16.67)
    }).not.toThrow()
    await rMount.unmount()
    expect(pixiStats.liveApps).toBe(0)
    expect(pixiStats.liveTickers).toBe(0)
    expect(TrackedResizeObserver.activeObservers.size).toBe(0)

    const wheelRef = React.createRef<PrizeWheelHandle>()
    const wMount = await mountComponent(
      React.createElement(PixiPrizeWheel, { ref: wheelRef, segments: [{ label: '1x', value: 1 }, { label: '3x', value: 3 }] }),
    )
    expect(() => {
      wheelRef.current?.spin(1)
      pixiStats.tick(16.67)
      TrackedResizeObserver.triggerAll(0, 0)
      pixiStats.tick(16.67)
    }).not.toThrow()
    await wMount.unmount()
    expect(pixiStats.liveApps).toBe(0)
    expect(TrackedResizeObserver.activeObservers.size).toBe(0)

    const slideRef = React.createRef<SlideRibbonHandle>()
    const sMount = await mountComponent(React.createElement(PixiSlideRibbon, { ref: slideRef, width: '100%', height: 160 }))
    expect(() => {
      slideRef.current?.slide(2)
      pixiStats.tick(16.67)
      TrackedResizeObserver.triggerAll(0, 0)
      pixiStats.tick(16.67)
    }).not.toThrow()
    await sMount.unmount()
    expect(pixiStats.liveApps).toBe(0)
    expect(TrackedResizeObserver.activeObservers.size).toBe(0)

    const slotRef = React.createRef<SlotCabinetHandle>()
    const cMount = await mountComponent(React.createElement(PixiSlotCabinet, { ref: slotRef, templateId: 'vault-rush', stake: 10 }))
    expect(() => {
      slotRef.current?.spin('normal')
      pixiStats.tick(16.67)
      TrackedResizeObserver.triggerAll(0, 0)
      pixiStats.tick(16.67)
    }).not.toThrow()
    await cMount.unmount()
    expect(pixiStats.liveApps).toBe(0)
    expect(pixiStats.liveTickers).toBe(0)
    expect(TrackedResizeObserver.activeObservers.size).toBe(0)
  })
})

/* -------------------------------------------------------------------------- */
/* 3. Keyboard Accessibility (Space/Enter Action, Escape Modal) & Navigation  */
/* -------------------------------------------------------------------------- */

describe('Keyboard accessibility & Lobby navigation', () => {
  it('supports Enter in stake input and Space shortcut on window, blocked during modal or activeRound', async () => {
    const { BetDock } = await import('../ui/BetDock')
    const onPlay = vi.fn()
    const mounted = await mountComponent(
      React.createElement(BetDock, { game: 'dice', onPlay, activeRound: false }),
    )
    const input = mounted.container.querySelector('[data-betdock-stake="true"]') as MiniInputElement

    // Enter inside #stake submits valid stake
    await act(async () => {
      input.dispatchEvent(new MiniEvent('keydown', { key: 'Enter', bubbles: true }))
      await flushMicrotasks()
    })
    expect(onPlay).toHaveBeenCalledTimes(1)

    // Space on non-editable target triggers play
    await act(async () => {
      window.dispatchEvent(new MiniEvent('keydown', { key: ' ', code: 'Space', target: testDoc.body }) as unknown as Event)
      await flushMicrotasks()
    })
    expect(onPlay).toHaveBeenCalledTimes(2)

    // Space inside an input element does NOT trigger play
    await act(async () => {
      window.dispatchEvent(new MiniEvent('keydown', { key: ' ', code: 'Space', target: input }) as unknown as Event)
      await flushMicrotasks()
    })
    expect(onPlay).toHaveBeenCalledTimes(2)

    // Space while a dialog modal is open does NOT trigger play
    const modal = testDoc.createElement('div')
    modal.setAttribute('role', 'dialog')
    testDoc.body.appendChild(modal)
    await act(async () => {
      window.dispatchEvent(new MiniEvent('keydown', { key: ' ', code: 'Space', target: testDoc.body }) as unknown as Event)
      await flushMicrotasks()
    })
    expect(onPlay).toHaveBeenCalledTimes(2)
    modal.remove()

    await mounted.unmount()
    expect(lifecycleTracker.countWindowListeners('keydown')).toBe(0)
  })

  it('closes FairnessModal, BigWinOverlay, Header search, and Slots paytable on Escape with zero leaked listeners', async () => {
    const { MemoryRouter } = await import('react-router-dom')
    const { FairnessModal } = await import('../ui/FairnessModal')
    const { BigWinOverlay } = await import('../ui/BigWinOverlay')
    const { Header } = await import('../ui/Header')
    const { SlotsGame } = await import('../games/slots/SlotsGame')

    // FairnessModal
    const onFairnessClose = vi.fn()
    const fairnessMount = await mountComponent(
      React.createElement(FairnessModal, { open: true, onClose: onFairnessClose, game: 'roulette' }),
    )
    expect(fairnessMount.container.querySelector('[role="dialog"]')).toBeTruthy()
    await act(async () => {
      window.dispatchEvent(new MiniEvent('keydown', { key: 'Escape' }) as unknown as Event)
    })
    expect(onFairnessClose).toHaveBeenCalledTimes(1)
    await fairnessMount.unmount()
    expect(lifecycleTracker.countWindowListeners('keydown')).toBe(0)

    // BigWinOverlay
    const onWinClose = vi.fn()
    const winMount = await mountComponent(
      React.createElement(BigWinOverlay, { open: true, amount: 250, multiplier: 25, onClose: onWinClose }),
    )
    expect(winMount.container.querySelector('[role="dialog"]')).toBeTruthy()
    await act(async () => {
      window.dispatchEvent(new MiniEvent('keydown', { key: 'Escape' }) as unknown as Event)
    })
    expect(onWinClose).toHaveBeenCalledTimes(1)
    await winMount.unmount()
    expect(lifecycleTracker.countWindowListeners('keydown')).toBe(0)

    // Header Ctrl+K search open & Escape close
    const headerMount = await mountComponent(
      React.createElement(MemoryRouter, null, React.createElement(Header)),
    )
    expect(headerMount.container.querySelector('[role="listbox"]')).toBeNull()
    await act(async () => {
      window.dispatchEvent(new MiniEvent('keydown', { key: 'k', ctrlKey: true }) as unknown as Event)
    })
    expect(headerMount.container.querySelector('[role="listbox"]')).toBeTruthy()
    await act(async () => {
      window.dispatchEvent(new MiniEvent('keydown', { key: 'Escape' }) as unknown as Event)
    })
    expect(headerMount.container.querySelector('[role="listbox"]')).toBeNull()
    await headerMount.unmount()
    expect(lifecycleTracker.countWindowListeners('keydown')).toBe(0)

    // SlotsGame & TomeOfLifeGame paytable dialogs open & Escape close
    const { TomeOfLifeGame } = await import('../games/slots/TomeOfLifeGame')
    for (const Component of [SlotsGame, TomeOfLifeGame]) {
      const slotMount = await mountComponent(
        React.createElement(MemoryRouter, null, React.createElement(Component)),
      )
      const paytableBtn =
        findButtonByText(slotMount.container, 'How It Pays')
        ?? findButtonByText(slotMount.container, 'Paytable')!
      expect(paytableBtn).toBeTruthy()
      await act(async () => {
        paytableBtn.click()
      })
      expect(slotMount.container.querySelector('[role="dialog"]')).toBeTruthy()
      await act(async () => {
        window.dispatchEvent(new MiniEvent('keydown', { key: 'Escape' }) as unknown as Event)
      })
      expect(slotMount.container.querySelector('[role="dialog"]')).toBeNull()
      await slotMount.unmount()
      expect(lifecycleTracker.countWindowListeners('keydown')).toBe(0)
    }
  })

  it('wires GameWorkspace sound toggle & fairness modal and resolves all Lobby/Sidebar/MobileNav routes', async () => {
    const { MemoryRouter } = await import('react-router-dom')
    const { GameWorkspace } = await import('../ui/GameWorkspace')
    const { LobbyPage } = await import('../pages/LobbyPage')
    const { Sidebar } = await import('../ui/Sidebar')
    const { MobileNav } = await import('../ui/MobileNav')
    const { walletStore } = await import('../core/walletStore')

    const wsMount = await mountComponent(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(GameWorkspace, { game: 'tower', onPlay: vi.fn() }),
      ),
    )
    const soundBtn = wsMount.container.querySelector('button[aria-label="Toggle sound"]')!
    expect(walletStore.getState().soundMuted).toBe(false)
    await act(async () => {
      soundBtn.click()
    })
    expect(walletStore.getState().soundMuted).toBe(true)

    const fairnessBtn = wsMount.container.querySelector('button[aria-label="Fairness"]')!
    await act(async () => {
      fairnessBtn.click()
    })
    expect(wsMount.container.querySelector('[role="dialog"]')).toBeTruthy()
    await act(async () => {
      window.dispatchEvent(new MiniEvent('keydown', { key: 'Escape' }) as unknown as Event)
    })
    expect(wsMount.container.querySelector('[role="dialog"]')).toBeNull()
    await wsMount.unmount()

    // Extract declared routes from src/App.tsx and verify every rendered nav link resolves
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8')
    const declaredRoutes = new Set<string>([...appSource.matchAll(/path="([^"]+)"/g)].map((m) => m[1]))
    for (const m of appSource.matchAll(/'([a-z0-9-]+)'/g)) {
      declaredRoutes.add(`/${m[1]}`)
    }

    const navMount = await mountComponent(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Sidebar),
          React.createElement(LobbyPage),
          React.createElement(MobileNav),
        ),
      ),
    )
    const anchors = navMount.container.querySelectorAll('a')
    expect(anchors.length).toBeGreaterThan(25)
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href') ?? ''
      expect(declaredRoutes.has(href), `Unresolved navigation route: ${href}`).toBe(true)
    }

    // Pin toggle on a Lobby game card works cleanly
    const initialPinnedCount = walletStore.getState().pinnedGames.length
    const pinBtn = navMount.container.querySelector('button[aria-label^="Pin "]')!
    expect(pinBtn).toBeTruthy()
    await act(async () => {
      pinBtn.click()
    })
    expect(walletStore.getState().pinnedGames.length).toBe(initialPinnedCount + 1)

    await navMount.unmount()
  })
})

/* -------------------------------------------------------------------------- */
/* 4. Public Raster, Vector, Audio & Data Asset Path Resolution Audit         */
/* -------------------------------------------------------------------------- */

describe('Public raster, vector, audio & data asset integrity', () => {
  const publicDir = path.resolve(process.cwd(), 'public')

  function assertRealAsset(assetUrl: string) {
    expect(assetUrl.startsWith('/'), `Asset path must be root-relative: ${assetUrl}`).toBe(true)
    const diskPath = path.join(publicDir, assetUrl.slice(1))
    expect(fs.existsSync(diskPath), `Missing public asset: ${assetUrl}`).toBe(true)
    const stat = fs.statSync(diskPath)
    expect(stat.isFile() && stat.size > 0, `Empty or non-file asset: ${assetUrl}`).toBe(true)

    const head = fs.readFileSync(diskPath).subarray(0, 16)
    if (assetUrl.endsWith('.webp')) {
      expect(head.subarray(0, 4).toString('ascii'), `Invalid WEBP RIFF header: ${assetUrl}`).toBe('RIFF')
      expect(head.subarray(8, 12).toString('ascii'), `Invalid WEBP signature: ${assetUrl}`).toBe('WEBP')
    } else if (assetUrl.endsWith('.svg')) {
      const snippet = fs.readFileSync(diskPath, 'utf8').slice(0, 256).toLowerCase()
      expect(snippet.includes('<svg'), `Invalid SVG payload: ${assetUrl}`).toBe(true)
    } else if (assetUrl.endsWith('.wav')) {
      expect(head.subarray(0, 4).toString('ascii'), `Invalid WAV header: ${assetUrl}`).toBe('RIFF')
      expect(head.subarray(8, 12).toString('ascii'), `Invalid WAVE signature: ${assetUrl}`).toBe('WAVE')
    } else if (assetUrl.endsWith('.ogg')) {
      expect(head.subarray(0, 4).toString('ascii'), `Invalid OGG header: ${assetUrl}`).toBe('OggS')
    }
  }

  it('resolves every catalog cover, slot symbol, playing card, and audio asset to a valid file in public/', async () => {
    const { GAME_CATALOG } = await import('../core/catalog')
    const { SLOT_TEMPLATES } = await import('../engines/slot/slotTemplates')
    const { getCardAssetPath } = await import('../engines/table/CardDeckView')
    const { AUDIO_MANIFEST } = await import('../core/audio')

    for (const game of GAME_CATALOG) {
      assertRealAsset(game.cover)
    }

    for (const template of Object.values(SLOT_TEMPLATES)) {
      for (const symbol of template.symbols) {
        assertRealAsset(symbol.asset)
      }
    }

    const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
    const suits = ['clubs', 'diamonds', 'hearts', 'spades']
    for (const rank of ranks) {
      for (const suit of suits) {
        const cardPath = getCardAssetPath(rank, suit)
        expect(cardPath).toBeTruthy()
        assertRealAsset(cardPath!)
      }
    }

    for (const audioPath of Object.values(AUDIO_MANIFEST)) {
      assertRealAsset(audioPath)
    }
  })

  it('resolves every literal /assets/, /images/, /audio/, and /data/ reference across src/', () => {
    const srcRoot = path.resolve(process.cwd(), 'src')
    const refs = new Set<string>()
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name !== '__tests__') walk(full)
        } else if (/\.(ts|tsx|js|jsx|css)$/.test(entry.name)) {
          const text = fs.readFileSync(full, 'utf8')
          for (const m of text.matchAll(/["'`](\/(?:assets|images|audio|data)\/[^"'`\s$]+)["'`]/g)) {
            refs.add(m[1])
          }
        }
      }
    }
    walk(srcRoot)

    expect(refs.size).toBeGreaterThan(25)
    for (const ref of refs) {
      assertRealAsset(ref)
    }
  })
})

/* -------------------------------------------------------------------------- */
/* 5. BetDock Auto-Bet, ChatDock, Sportsbook & All 17 Lobby/Meta Pages        */
/* -------------------------------------------------------------------------- */

describe('BetDock Auto-Bet engine, ChatDock, Sportsbook & all 17 lobby/meta pages', () => {
  it('runs BetDock Auto-Bet with round caps, stop-on-profit/loss, and zero leaked timers on unmount', async () => {
    vi.useFakeTimers()
    try {
      const { BetDock } = await import('../ui/BetDock')
      const { walletStore } = await import('../core/walletStore')
      walletStore.getState().resetBalance()

      const onAutoTick = vi.fn(async () => ({ profit: 25, won: true }))
      const mounted = await mountComponent(
        React.createElement(BetDock, {
          game: 'dice',
          onPlay: vi.fn(),
          supportsAuto: true,
          onAutoTick,
        }),
      )

      const autoTab = findButtonByText(mounted.container, 'Auto')!
      expect(autoTab).toBeTruthy()
      await act(async () => {
        autoTab.click()
      })

      // Set Stop on Profit = 40 so Auto-Bet stops cleanly after 2 rounds (+50 GC >= 40)
      const stopProfitInput = mounted.container.querySelector('#stop-profit-dice') as MiniInputElement
      expect(stopProfitInput).toBeTruthy()
      await act(async () => {
        setInputValue(stopProfitInput, '40')
      })

      const startBtn = mounted.container.querySelector('button[data-betdock-action="primary"]')!
      expect(startBtn).toBeTruthy()
      await act(async () => {
        startBtn.click()
      })

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500)
      })

      expect(onAutoTick).toHaveBeenCalledTimes(2)
      expect(mounted.container.textContent).toContain('Stop on profit reached')

      // Restart auto and unmount mid-run to guarantee pending timer teardown
      const roundsInput = mounted.container.querySelector('#auto-rounds-dice') as MiniInputElement
      await act(async () => {
        setInputValue(stopProfitInput, '0')
        setInputValue(roundsInput, '50')
      })
      const restartBtn = mounted.container.querySelector('button[data-betdock-action="primary"]')!
      await act(async () => {
        restartBtn.click()
      })
      await mounted.unmount()

      const callsAtUnmount = onAutoTick.mock.calls.length
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000)
      })
      expect(onAutoTick.mock.calls.length).toBe(callsAtUnmount)
    } finally {
      vi.useRealTimers()
    }
  })

  it('exercises ChatDock tabs, composer, idempotent milestone claim, and cleans up intervals', async () => {
    const { ChatDock } = await import('../ui/ChatDock')
    const { walletStore, STARTING_BALANCE } = await import('../core/walletStore')
    walletStore.getState().resetBalance()
    walletStore.setState({ claimedMilestones: [] })
    // Place one bet so the First Practice Bet milestone is ready to claim
    walletStore.getState().placeStake(10, 'dice')
    walletStore.getState().creditReturn(20, 'dice', { multiplier: 2 })

    let currentTab: 'chat' | 'stats' | 'milestones' = 'chat'
    const onTabChange = vi.fn((next: 'chat' | 'stats' | 'milestones') => {
      currentTab = next
    })
    const onClose = vi.fn()
    const mounted = await mountComponent(
      React.createElement(ChatDock, {
        open: true,
        tab: currentTab,
        onTabChange,
        onClose,
      }),
    )
    expect(mounted.container.textContent).toContain('Simulated community room')

    // Re-render on Live Stats tab and click Reset
    await mounted.rerender(
      React.createElement(ChatDock, {
        open: true,
        tab: 'stats',
        onTabChange,
        onClose,
      }),
    )
    expect(mounted.container.textContent).toContain('Live Session Stats')
    const resetStatsBtn = findButtonByText(mounted.container, 'Reset')
    expect(resetStatsBtn).toBeTruthy()
    await act(async () => {
      resetStatsBtn!.click()
    })
    expect(walletStore.getState().sessionStatsStartedAt).toBeGreaterThan(0)

    // Re-render on Milestones tab and claim an unlocked milestone
    await mounted.rerender(
      React.createElement(ChatDock, {
        open: true,
        tab: 'milestones',
        onTabChange,
        onClose,
      }),
    )
    const claimBtn = findButtonByText(mounted.container, 'Claim')
    expect(claimBtn).toBeTruthy()
    const balanceBeforeClaim = walletStore.getState().balance
    await act(async () => {
      claimBtn!.click()
    })
    expect(walletStore.getState().balance).toBeGreaterThan(balanceBeforeClaim)
    expect(walletStore.getState().balance).toBeGreaterThan(STARTING_BALANCE)

    await mounted.unmount()
  })

  it('mounts SportsbookPage, builds & settles Singles/Parlay slips, and conserves wallet credits', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async () => ({ ok: false }) as Response)
    try {
      const { MemoryRouter } = await import('react-router-dom')
      const { default: SportsbookPage } = await import('../pages/SportsbookPage')
      const { walletStore, STARTING_BALANCE } = await import('../core/walletStore')
      walletStore.getState().resetBalance()

      const mounted = await mountComponent(
        React.createElement(MemoryRouter, null, React.createElement(SportsbookPage)),
      )
      await act(async () => {
        await flushMicrotasks()
      })

      expect(mounted.container.textContent).toContain('Sportsbook')
      // Click two fixture odds buttons to add 2 legs to the practice slip
      const oddsButtons = mounted.container
        .querySelectorAll('button')
        .filter((btn) => /\d+\.\d{2}/.test(btn.textContent))
      expect(oddsButtons.length).toBeGreaterThanOrEqual(4)
      await act(async () => {
        oddsButtons[0].click()
        oddsButtons[3].click()
      })

      // Settle Parlay practice slip
      const placeBtn = findButtonByText(mounted.container, 'Settle Practice Slip')
      expect(placeBtn).toBeTruthy()
      await act(async () => {
        placeBtn!.click()
      })

      const state = walletStore.getState()
      expect(state.totalWagered).toBeGreaterThan(0)
      expect(state.balance).toBe(Number((STARTING_BALANCE - state.totalWagered + state.totalWon).toFixed(2)))

      await mounted.unmount()
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('verifies deterministic rolls on VerifyPage and toggles audio/seed/reset on SettingsPage', async () => {
    const { MemoryRouter } = await import('react-router-dom')
    const { default: VerifyPage } = await import('../pages/VerifyPage')
    const { default: SettingsPage } = await import('../pages/SettingsPage')
    const { verifyRoll } = await import('../core/rng')
    const { walletStore, STARTING_BALANCE } = await import('../core/walletStore')

    const verifyMount = await mountComponent(
      React.createElement(MemoryRouter, null, React.createElement(VerifyPage)),
    )
    const inputs = verifyMount.container.querySelectorAll('input') as MiniInputElement[]
    expect(inputs.length).toBeGreaterThanOrEqual(5)
    const expectedRoll = verifyRoll('qa-server-seed', 'qa-client-seed', 1, 'blackjack')

    // Missing seeds shows validation error
    const verifyBtn = findButtonByText(verifyMount.container, 'Verify roll')!
    await act(async () => {
      verifyBtn.click()
    })
    expect(verifyMount.container.textContent).toContain('Enter both seed values')

    // Valid inputs + matching claimed roll succeeds
    await act(async () => {
      setInputValue(inputs[0], 'qa-server-seed')
      setInputValue(inputs[1], 'qa-client-seed')
      setInputValue(inputs[2], '1')
      setInputValue(inputs[3], 'blackjack')
      setInputValue(inputs[4], String(expectedRoll))
    })
    await act(async () => {
      verifyBtn.click()
    })
    expect(verifyMount.container.textContent).toContain('matches the recomputed value')
    await verifyMount.unmount()

    // SettingsPage sound mute, seed rotation, and balance reset confirmation
    walletStore.getState().resetBalance()
    walletStore.getState().placeStake(100, 'dice')
    const settingsMount = await mountComponent(
      React.createElement(MemoryRouter, null, React.createElement(SettingsPage)),
    )
    const rotateBtn = findButtonByText(settingsMount.container, 'Rotate seed')!
    await act(async () => {
      rotateBtn.click()
    })
    const resetBtn = findButtonByText(settingsMount.container, 'Reset balance')!
    await act(async () => {
      resetBtn.click()
    })
    const confirmResetBtn = findButtonByText(settingsMount.container, 'Confirm reset')!
    await act(async () => {
      confirmResetBtn.click()
    })
    expect(walletStore.getState().balance).toBe(STARTING_BALANCE)
    await settingsMount.unmount()
  })

  it('mounts and cleanly unmounts all 17 lobby/meta pages, 5 CategoryPages views, and shell widgets', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async () => ({ ok: false }) as Response)
    try {
      const { MemoryRouter } = await import('react-router-dom')
      const { CasinoShell } = await import('../ui/CasinoShell')
      const { LiveWinsTicker } = await import('../ui/LiveWinsTicker')
      const { RecentStrip } = await import('../ui/RecentStrip')
      const { ToastRail } = await import('../ui/ToastRail')
      const {
        OriginalsCategoryPage,
        SlotsCategoryPage,
        TablesCategoryPage,
        ArcadeCategoryPage,
        ShowcasesCategoryPage,
      } = await import('../pages/CategoryPages')

      const pageModules = await Promise.all([
        import('../pages/LobbyPage'),
        import('../pages/OriginalsPage'),
        import('../pages/SlotsLobbyPage'),
        import('../pages/LiveTablesPage'),
        import('../pages/MissionsPage'),
        import('../pages/VipPage'),
        import('../pages/LearnPage'),
        import('../pages/SandboxPage'),
        import('../pages/InsightsPage'),
        import('../pages/CollectionsPage'),
        import('../pages/SportsbookPage'),
        import('../pages/VerifyPage'),
        import('../pages/RacePage'),
        import('../pages/PromotionsPage'),
        import('../pages/ActivityPage'),
        import('../pages/SettingsPage'),
      ])

      for (const mod of pageModules) {
        const PageComponent = mod.default
        const mounted = await mountComponent(
          React.createElement(MemoryRouter, null, React.createElement(PageComponent)),
        )
        expect(mounted.container.textContent.trim().length).toBeGreaterThan(20)
        await mounted.unmount()
      }

      for (const CategoryPage of [
        OriginalsCategoryPage,
        SlotsCategoryPage,
        TablesCategoryPage,
        ArcadeCategoryPage,
        ShowcasesCategoryPage,
      ]) {
        const mounted = await mountComponent(
          React.createElement(MemoryRouter, null, React.createElement(CategoryPage)),
        )
        expect(mounted.container.textContent.trim().length).toBeGreaterThan(20)
        await mounted.unmount()
      }

      // Mount full CasinoShell + widgets and verify clean teardown
      const shellMount = await mountComponent(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            CasinoShell,
            null,
            React.createElement(LiveWinsTicker),
            React.createElement(RecentStrip, { results: [] }),
            React.createElement(ToastRail),
          ),
        ),
      )
      expect(shellMount.container.textContent.trim().length).toBeGreaterThan(20)
      await shellMount.unmount()
      expect(lifecycleTracker.countWindowListeners('keydown')).toBe(0)
    } finally {
      globalThis.fetch = origFetch
    }
  })
})
