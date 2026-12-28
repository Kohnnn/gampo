// Crash canvas chart with rocket / exhaust / explosion overlays.
// Ported from example/stake-originals-clone CrashGame/GameChart.jsx but
// trimmed to GamPo's needs: no antd chrome, no countdown text, accepts a
// `phase` of 'idle' | 'running' | 'crashed' | 'cashed', plus the live
// `multiplier` and `elapsedTime`. Idle uses a ghost curve unless motion is
// suppressed, when a static informative curve is drawn instead.

import { useEffect, useMemo, useRef, useState } from 'react'
import { resolveImage } from '../../../utils/assetPaths'
import { useSettings } from '../../../hooks/useSettings'

// Resolved at module scope: the build prunes raster originals once their WebP
// sibling ships, so the literal `.png` path no longer exists on disk.
const ROCKET_SRC    = resolveImage('/images/spaceship.png')
const EXHAUST_SRC   = '/images/exhaust/exhaust02_preview.gif'
const EXPLOSION_SRC = '/images/explosions/normal_explosion.gif'

export default function CrashChart({ phase, multiplier, elapsedTime, players = [], target = 2 }) {
    const { reduceMotion, animations } = useSettings()
    const [osReduced, setOsReduced] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches))
    const motionSuppressed = reduceMotion || !animations || osReduced
    const canvasRef = useRef(null)
    const rocketRef = useRef(null)
    const exhaustRef = useRef(null)
    const explosionRef = useRef(null)
    const sizeRef = useRef({ width: 0, height: 0, dpr: 1 })
    const endpointRef = useRef({ x: 0, y: 0, angle: 0 })
    const bustEndpointRef = useRef(null)
    const ghostTickRef = useRef({ raf: 0, t: 0 })
    const explosionTickRef = useRef({ raf: 0, t: 0 })
    const redrawRef = useRef(() => {})
    const [, forceRender] = useState(0)

    const maxTime = useMemo(() => Math.max(elapsedTime + 2, 8), [elapsedTime])
    const maxMult = useMemo(() => Math.max(multiplier * 1.3, 2), [multiplier])

    // Keep one observer; multiplier updates must not reset the backing store.
    useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas) return
        const redraw = () => {
            const { width, height, dpr } = sizeRef.current
            canvas.width = Math.max(1, Math.round(width * dpr))
            canvas.height = Math.max(1, Math.round(height * dpr))
            redrawRef.current()
        }
        const observer = new ResizeObserver(entries => {
            for (const entry of entries) {
                const dpr = window.devicePixelRatio || 1
                sizeRef.current = { width: entry.contentRect.width, height: entry.contentRect.height, dpr }
                redraw()
            }
        })
        observer.observe(canvas)
        const rect = canvas.getBoundingClientRect()
        sizeRef.current = { width: rect.width, height: rect.height, dpr: window.devicePixelRatio || 1 }
        redraw()
        return () => observer.disconnect()
    }, [])

    useEffect(() => {
        const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
        if (!query) return
        setOsReduced(query.matches)
        const update = event => setOsReduced(event.matches)
        if (query.addEventListener) query.addEventListener('change', update)
        else query.addListener?.(update)
        return () => {
            if (query.removeEventListener) query.removeEventListener('change', update)
            else query.removeListener?.(update)
        }
    }, [])
    useEffect(() => {
        redrawRef.current = () => {
            if (phase === 'idle') {
                if (rocketRef.current) rocketRef.current.style.display = 'none'
                if (exhaustRef.current) exhaustRef.current.style.display = 'none'
                if (explosionRef.current) explosionRef.current.style.display = 'none'
                drawCanvas({ canvas: canvasRef.current, size: sizeRef.current, phase: 'idle', multiplier: Math.exp(0.4), elapsedTime: 4, maxTime: 8, maxMult: 4 })
            }
            else drawCanvas({ canvas: canvasRef.current, size: sizeRef.current, phase, multiplier, elapsedTime, maxTime, maxMult, target, rocketRef, exhaustRef, explosionRef, endpointRef, bustEndpointRef, motionSuppressed, bustDecay: motionSuppressed ? 1.4 : explosionTickRef.current.t })
            if (phase !== 'idle' && !motionSuppressed && players.some(p => p.cashed && multiplier >= p.target && multiplier - p.target < 0.22)) {
                forceRender(v => (v + 1) % 100000)
            }
        }
        redrawRef.current()
    }, [phase, multiplier, elapsedTime, maxTime, maxMult, target, motionSuppressed, players])

    useEffect(() => {
        if (phase !== 'idle' || motionSuppressed) {
            cancelAnimationFrame(ghostTickRef.current.raf)
            ghostTickRef.current.raf = 0
            redrawRef.current()
            return
        }
        const start = performance.now()
        const step = () => {
            const t = ((performance.now() - start) / 1000) % 6
            ghostTickRef.current.t = t
            drawCanvas({ canvas: canvasRef.current, size: sizeRef.current, phase: 'idle', multiplier: Math.exp(0.1 * t), elapsedTime: t, maxTime: 8, maxMult: 4 })
            ghostTickRef.current.raf = requestAnimationFrame(step)
        }
        ghostTickRef.current.raf = requestAnimationFrame(step)
        return () => { cancelAnimationFrame(ghostTickRef.current.raf); ghostTickRef.current.raf = 0 }
    }, [phase, motionSuppressed])

    useEffect(() => {
        if (phase !== 'crashed') {
            cancelAnimationFrame(explosionTickRef.current.raf)
            explosionTickRef.current.raf = 0
            explosionTickRef.current.t = 0
            return
        }
        if (endpointRef.current) bustEndpointRef.current = { ...endpointRef.current, lockedFor: 'crash' }
        if (motionSuppressed) {
            cancelAnimationFrame(explosionTickRef.current.raf)
            explosionTickRef.current.raf = 0
            drawCanvas({ canvas: canvasRef.current, size: sizeRef.current, phase: 'crashed', multiplier, elapsedTime, maxTime, maxMult, rocketRef, exhaustRef, explosionRef, endpointRef, bustEndpointRef, motionSuppressed: true, bustDecay: 1.4 })
            return
        }
        const start = performance.now()
        const step = () => {
            const t = (performance.now() - start) / 1000
            explosionTickRef.current.t = t
            drawCanvas({ canvas: canvasRef.current, size: sizeRef.current, phase: 'crashed', multiplier, elapsedTime, maxTime, maxMult, rocketRef, exhaustRef, explosionRef, endpointRef, bustEndpointRef, motionSuppressed: false, bustDecay: t })
            if (t < 1.4) explosionTickRef.current.raf = requestAnimationFrame(step)
            else explosionTickRef.current.raf = 0
        }
        explosionTickRef.current.raf = requestAnimationFrame(step)
        return () => { cancelAnimationFrame(explosionTickRef.current.raf); explosionTickRef.current.raf = 0 }
        // Multiplier/time are final on entry; preference changes restart only this decoration.
    }, [phase, motionSuppressed])

    useEffect(() => {
        if (phase === 'idle') bustEndpointRef.current = null
    }, [phase])
    const endpoint = endpointRef.current
    const livePopups = !motionSuppressed && phase !== 'idle' ? players.filter(p => p.cashed && multiplier >= p.target && multiplier - p.target < 0.22) : []

    return (
        <div className="crash-chart-wrap">
            <canvas ref={canvasRef} className="crash-canvas" />
            <img ref={rocketRef} src={ROCKET_SRC} alt="" className="crash-rocket" />
            {!motionSuppressed && <img ref={exhaustRef} src={EXHAUST_SRC} alt="" className="crash-exhaust" />}
            {!motionSuppressed && <img ref={explosionRef} src={EXPLOSION_SRC} alt="" className="crash-explosion" />}
            {livePopups.map((p, index) => (
                <span key={`${p.id}-${p.target}`} className="crash-cash-pop" style={{ left: `${endpoint.x}px`, top: `${endpoint.y}px`, '--pop-index': index, '--pop-color': p.color }}>
                    {p.name} +{(p.bet * (p.cashedAt - 1)).toFixed(2)}
                </span>
            ))}
        </div>
    )
}

function drawCanvas({ canvas, size, phase, multiplier = 1, elapsedTime, maxTime, maxMult, target = 2, rocketRef, exhaustRef, explosionRef, endpointRef, bustEndpointRef, motionSuppressed = false, bustDecay = 0 }) {
    if (!canvas) return
    const { width, height, dpr } = size
    if (!width || !height) return
    const ctx = canvas.getContext('2d')
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    const padding = { left: 50, right: 24, top: 36, bottom: 40 }
    const chartW = width - padding.left - padding.right
    const chartH = height - padding.top - padding.bottom

    const timeToX = t => padding.left + (t / maxTime) * chartW
    const multToY = m => height - padding.bottom - ((m - 1) / (maxMult - 1)) * chartH

    // Grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'
    ctx.lineWidth = 1
    ctx.setLineDash([4, 6])
    ctx.beginPath()
    for (let i = 0; i <= 5; i++) {
        const y = padding.top + (chartH * i) / 5
        ctx.moveTo(padding.left, y)
        ctx.lineTo(width - padding.right, y)
    }
    for (let i = 0; i <= 4; i++) {
        const x = padding.left + (chartW * i) / 4
        ctx.moveTo(x, padding.top)
        ctx.lineTo(x, height - padding.bottom)
    }
    ctx.stroke()
    ctx.setLineDash([])

    // Axis labels
    ctx.fillStyle = 'rgba(255,255,255,0.45)'
    ctx.font = '11px system-ui, sans-serif'
    ctx.textAlign = 'right'
    for (let i = 0; i <= 5; i++) {
        const v = 1 + ((maxMult - 1) * (5 - i)) / 5
        ctx.fillText(`${v.toFixed(1)}×`, padding.left - 6, padding.top + (chartH * i) / 5 + 4)
    }
    ctx.textAlign = 'center'
    const xStep = Math.max(1, Math.ceil(maxTime / 4))
    for (let s = xStep; s <= Math.ceil(maxTime); s += xStep) {
        ctx.fillText(`${s}s`, timeToX(s), height - padding.bottom + 16)
    }
    // Hairline ticks keep the canvas axes legible against the dark stage.
    ctx.strokeStyle = 'rgba(156, 200, 255, 0.32)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let i = 0; i <= 5; i++) {
        const y = padding.top + (chartH * i) / 5
        ctx.moveTo(padding.left - 4, y)
        ctx.lineTo(padding.left, y)
    }
    for (let s = xStep; s <= Math.ceil(maxTime); s += xStep) {
        const x = timeToX(s)
        ctx.moveTo(x, height - padding.bottom)
        ctx.lineTo(x, height - padding.bottom + 4)
    }
    ctx.stroke()

    // Auto-cashout target marker. It stays inside the chart even when the
    // selected target is larger than the current axis range.
    const safeTarget = Number.isFinite(Number(target)) ? Math.max(1, Number(target)) : 2
    const targetY = Math.max(padding.top + 2, Math.min(height - padding.bottom - 2, multToY(Math.min(maxMult, safeTarget))))
    ctx.save?.()
    ctx.setLineDash?.([6, 7])
    ctx.strokeStyle = phase === 'crashed' ? 'rgba(255, 111, 112, 0.5)' : 'rgba(93, 243, 190, 0.52)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(padding.left, targetY)
    ctx.lineTo(width - padding.right, targetY)
    ctx.stroke()
    ctx.setLineDash?.([])
    ctx.fillStyle = phase === 'crashed' ? '#ff8b8d' : '#8affcf'
    ctx.textAlign = 'left'
    ctx.font = '700 10px system-ui, sans-serif'
    ctx.fillText(`AUTO ${safeTarget.toFixed(2)}×`, padding.left + 8, targetY - 6)
    ctx.restore?.()

    // Curve
    if (elapsedTime <= 0) return
    const numPoints = Math.min(180, Math.max(40, Math.floor(elapsedTime * 22)))
    const pts = new Array(numPoints + 1)
    for (let i = 0; i <= numPoints; i++) {
        const t = (elapsedTime * i) / numPoints
        const m = Math.pow(Math.E, 0.1 * t)
        pts[i] = { x: timeToX(t), y: Math.max(padding.top, multToY(m)) }
    }

    const isIdle    = phase === 'idle'
    const isCrashed = phase === 'crashed'
    const climbRatio = Math.max(0, Math.min(1, (multiplier - 1) / Math.max(1, maxMult - 1)))
    const main      = isCrashed ? '#ed4245' : climbRatio > 0.76 ? '#ffd166' : climbRatio > 0.42 ? '#36e6d0' : '#5be38f'
    const glow      = isCrashed ? 'rgba(237,66,69,0.18)' : climbRatio > 0.76 ? 'rgba(255,209,102,0.2)' : climbRatio > 0.42 ? 'rgba(54,230,208,0.2)' : 'rgba(91,227,143,0.2)'

    // Fill under curve
    const fillGrad = ctx.createLinearGradient(padding.left, height - padding.bottom, pts[numPoints].x, pts[numPoints].y)
    if (isCrashed) {
        fillGrad.addColorStop(0, 'rgba(237,66,69,0.02)')
        fillGrad.addColorStop(0.5, 'rgba(237,66,69,0.22)')
        fillGrad.addColorStop(1, 'rgba(237,66,69,0.5)')
    } else {
        fillGrad.addColorStop(0, 'rgba(255,165,0,0.02)')
        fillGrad.addColorStop(0.6, 'rgba(255,180,50,0.32)')
        fillGrad.addColorStop(1, 'rgba(255,200,80,0.55)')
    }
    ctx.beginPath()
    ctx.moveTo(padding.left, height - padding.bottom)
    for (const p of pts) ctx.lineTo(p.x, p.y)
    ctx.lineTo(pts[numPoints].x, height - padding.bottom)
    ctx.closePath()
    ctx.globalAlpha = isIdle ? 0.35 : 1
    ctx.fillStyle = fillGrad
    ctx.fill()

    // Glow stroke
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i <= numPoints; i++) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.strokeStyle = glow
    ctx.lineWidth = 12
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.shadowColor = main
    ctx.shadowBlur = 10
    ctx.stroke()

    // Main stroke
    ctx.shadowBlur = 0
    const lineGrad = ctx.createLinearGradient(padding.left, 0, pts[numPoints].x, 0)
    if (isCrashed) {
        lineGrad.addColorStop(0, '#f7931a')
        lineGrad.addColorStop(0.7, '#ed4245')
        lineGrad.addColorStop(1, '#ed4245')
    } else {
        lineGrad.addColorStop(0, '#45d483')
        lineGrad.addColorStop(0.42, '#36e6d0')
        lineGrad.addColorStop(0.78, '#ffd166')
        lineGrad.addColorStop(1, '#fff7d6')
    }
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i <= numPoints; i++) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.strokeStyle = lineGrad
    ctx.lineWidth = isIdle ? 2 : 4
    ctx.stroke()
    ctx.globalAlpha = 1

    if (isIdle) return

    // Canvas-only thrust flecks keep the rocket feeling physical without
    // adding DOM particles. The points are deterministic from the endpoint,
    // so resize and reduced-motion redraws remain stable and cheap.
    if (!isCrashed && !motionSuppressed && pts.length > 2) {
        const trailCount = 6
        for (let i = trailCount; i >= 1; i -= 1) {
            const source = pts[Math.max(0, numPoints - i * 2)]
            const prev = pts[Math.max(0, numPoints - i * 2 - 2)]
            const dx = source.x - prev.x
            const dy = source.y - prev.y
            const length = Math.hypot(dx, dy) || 1
            const nx = -dx / length
            const ny = -dy / length
            const jitter = ((i * 17 + Math.floor(elapsedTime * 10)) % 7) - 3
            const x = source.x + nx * (8 + i * 3) + ny * jitter
            const y = source.y + ny * (8 + i * 3) - nx * jitter
            const radius = Math.max(1, 3.5 - i * 0.45)
            ctx.globalAlpha = 0.06 + (trailCount - i) * 0.025
            ctx.fillStyle = i % 2 ? '#ffe680' : '#f7931a'
            ctx.beginPath()
            ctx.moveTo(x - radius, y)
            ctx.lineTo(x, y - radius)
            ctx.lineTo(x + radius, y)
            ctx.lineTo(x, y + radius)
            ctx.closePath()
            ctx.fill()
        }
        ctx.globalAlpha = 1
    }

    // Endpoint angle
    let angle = 0
    if (numPoints >= 2) {
        const a = pts[Math.max(0, numPoints - 10)]
        const b = pts[numPoints]
        angle = Math.atan2(b.y - a.y, b.x - a.x)
    }
    const endX = pts[numPoints].x
    const endY = pts[numPoints].y
    if (endpointRef?.current) endpointRef.current = { x: endX, y: endY, angle }

    // Small deterministic sparks at the live tip add a sense of velocity
    // without introducing DOM particles or extra animation loops.
    if (!isCrashed && !motionSuppressed) {
        const phaseTick = elapsedTime * 9
        for (let i = 0; i < 5; i += 1) {
            const theta = phaseTick * 0.12 + i * 1.256
            const distance = 10 + ((i * 7 + Math.floor(phaseTick)) % 8)
            const sparkX = endX + Math.cos(theta) * distance
            const sparkY = endY + Math.sin(theta) * distance
            const size = 1.2 + (i % 2) * 0.8
            ctx.globalAlpha = 0.16 + ((i + Math.floor(phaseTick)) % 3) * 0.08
            ctx.fillStyle = i % 2 ? '#ffe680' : '#ffffff'
            ctx.beginPath()
            ctx.moveTo(sparkX, sparkY - size)
            ctx.lineTo(sparkX + size, sparkY)
            ctx.lineTo(sparkX, sparkY + size)
            ctx.lineTo(sparkX - size, sparkY)
            ctx.closePath()
            ctx.fill()
        }
        ctx.globalAlpha = 1
    }

    // Draw a compact vector rocket directly on the canvas as a reliable
    // fallback beneath the optional sprite. This keeps the flight stage
    // visually complete when a raster asset is still loading.
    if (!isCrashed && typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function') {
        ctx.save?.()
        ctx.translate?.(endX, endY)
        ctx.rotate?.(angle)
        ctx.translate?.(0, -18)
        ctx.fillStyle = main
        ctx.strokeStyle = 'rgba(255,255,255,0.82)'
        ctx.lineWidth = 1.4
        ctx.beginPath()
        ctx.moveTo(0, -13)
        ctx.lineTo(7, 7)
        ctx.lineTo(0, 4)
        ctx.lineTo(-7, 7)
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = '#eaffff'
        ctx.beginPath()
        ctx.moveTo(0, -6)
        ctx.lineTo(2.5, -1)
        ctx.lineTo(-2.5, -1)
        ctx.closePath()
        ctx.fill()
        ctx.restore?.()
    }

    // Position rocket / exhaust / explosion
    if (rocketRef?.current) {
        if (phase === 'running' || phase === 'cashed') {
            rocketRef.current.style.display = 'block'
            rocketRef.current.style.left = `${endX}px`
            rocketRef.current.style.top  = `${endY}px`
            rocketRef.current.style.transform = `translate(-50%, -50%) rotate(${angle}rad) rotate(90deg)`
        } else {
            rocketRef.current.style.display = 'none'
        }
    }
    if (exhaustRef?.current) {
        if (phase === 'running' || phase === 'cashed') {
            exhaustRef.current.style.display = 'block'
            exhaustRef.current.style.left = `${endX}px`
            exhaustRef.current.style.top  = `${endY}px`
            exhaustRef.current.style.transform = `translate(-50%, -50%) rotate(${angle}rad) rotate(90deg) translate(0px, 80px)`
        } else {
            exhaustRef.current.style.display = 'none'
        }
    }
    if (explosionRef?.current) {
        if (phase === 'crashed') {
            const ex = bustEndpointRef?.current || { x: endX, y: endY }
            // Animate explosion: grow scale + drift up + fade out so the
            // canvas doesn't appear frozen after bust.
            const t = Math.max(0, Math.min(1, bustDecay / 1.4))
            const scale = 1 + 0.6 * t
            const drift = 24 * t
            const alpha = Math.max(0, 1 - t * t)
            explosionRef.current.style.display = 'block'
            explosionRef.current.style.left = `${ex.x}px`
            explosionRef.current.style.top  = `${ex.y - drift}px`
            explosionRef.current.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)})`
            explosionRef.current.style.opacity = alpha.toFixed(3)
        } else {
            explosionRef.current.style.display = 'none'
            explosionRef.current.style.opacity = ''
        }
    }
}
