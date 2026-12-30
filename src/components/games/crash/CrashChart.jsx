// Crash canvas chart with procedural rocket, exhaust, and bust effects.
// Ported from example/stake-originals-clone CrashGame/GameChart.jsx but
// trimmed to GamPo's needs: no antd chrome, no countdown text, accepts a
// `phase` of 'idle' | 'running' | 'crashed' | 'cashed', plus the live
// `multiplier` and `elapsedTime`. Idle uses a ghost curve unless motion is
// suppressed, when a static informative curve is drawn instead.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '../../../hooks/useSettings'

export default function CrashChart({ phase, multiplier, elapsedTime, players = [], target = 2, targetLines = [] }) {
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
            else drawCanvas({ canvas: canvasRef.current, size: sizeRef.current, phase, multiplier, elapsedTime, maxTime, maxMult, target, targetLines, rocketRef, exhaustRef, explosionRef, endpointRef, bustEndpointRef, motionSuppressed, bustDecay: motionSuppressed ? 1.4 : explosionTickRef.current.t })
            if (phase !== 'idle' && !motionSuppressed && players.some(p => p.cashed && multiplier >= p.target && multiplier - p.target < 0.22)) {
                forceRender(v => (v + 1) % 100000)
            }
        }
        redrawRef.current()
    }, [phase, multiplier, elapsedTime, maxTime, maxMult, target, targetLines, motionSuppressed, players])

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
            <span ref={rocketRef} className="crash-rocket" aria-hidden="true" />
            {!motionSuppressed && <span ref={exhaustRef} className="crash-exhaust" aria-hidden="true" />}
            {!motionSuppressed && <span ref={explosionRef} className="crash-explosion" aria-hidden="true" />}
            {livePopups.map((p, index) => (
                <span key={`${p.id}-${p.target}`} className="crash-cash-pop" style={{ left: `${endpoint.x}px`, top: `${endpoint.y}px`, '--pop-index': index, '--pop-color': p.color }}>
                    {p.name} +{(p.bet * (p.cashedAt - 1)).toFixed(2)}
                </span>
            ))}
        </div>
    )
}

function mixColor(a, b, amount) {
    const parse = value => value.match(/\w\w/g).map(part => Number.parseInt(part, 16))
    const aa = parse(a.replace('#', '')), bb = parse(b.replace('#', ''))
    const t = Math.max(0, Math.min(1, amount))
    return `rgb(${Math.round(aa[0] + (bb[0] - aa[0]) * t)}, ${Math.round(aa[1] + (bb[1] - aa[1]) * t)}, ${Math.round(aa[2] + (bb[2] - aa[2]) * t)})`
}

function heatColor(multiplier) {
    const value = Math.max(1, Number(multiplier) || 1)
    if (value <= 2) return mixColor('#39f6a1', '#36d9ff', value - 1)
    if (value <= 4) return mixColor('#36d9ff', '#f6d365', (value - 2) / 2)
    if (value <= 20) return mixColor('#f6d365', '#b56cff', (value - 4) / 16)
    return mixColor('#b56cff', '#ff3b6b', Math.min(1, (value - 20) / 20))
}

function rgbaFromRgb(rgb, alpha) {
    return rgb.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`)
}

function drawCanvas({ canvas, size, phase, multiplier = 1, elapsedTime, maxTime, maxMult, target = 2, targetLines = [], rocketRef, exhaustRef, explosionRef, endpointRef, bustEndpointRef, motionSuppressed = false, bustDecay = 0 }) {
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
    // Altitude grid lines breathe with the flight so the chart keeps a clear
    // sense of lift even when the multiplier is moving slowly.
    ctx.strokeStyle = phase === 'crashed' ? 'rgba(255, 92, 108, 0.12)' : 'rgba(135, 228, 205, 0.1)'
    ctx.lineWidth = 1
    ctx.setLineDash([4, 6])
    ctx.beginPath()
    for (let i = 0; i <= 5; i++) {
        const y = padding.top + (chartH * i) / 5
        ctx.globalAlpha = 0.66 + (Math.sin((elapsedTime || 0) * 1.8 + i) + 1) * 0.08
        ctx.moveTo(padding.left, y)
        ctx.lineTo(width - padding.right, y)
    }
    for (let i = 0; i <= 4; i++) {
        const x = padding.left + (chartW * i) / 4
        ctx.moveTo(x, padding.top)
        ctx.lineTo(x, height - padding.bottom)
    }
    ctx.stroke()
    ctx.globalAlpha = 1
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

    // Dual-bet altitude guides. Each active slot gets its own clean runway
    // line, and a locked green pin is placed on the curve at its cashout.
    const guides = Array.isArray(targetLines) ? targetLines.filter(line => Number(line?.target) > 1) : []
    guides.forEach((line, index) => {
        const lineTarget = Number(line.target)
        const y = Math.max(padding.top + 2, Math.min(height - padding.bottom - 2, multToY(Math.min(maxMult, lineTarget))))
        const color = line.color || (index ? '#d29cff' : '#74ffd2')
        ctx.save?.()
        ctx.setLineDash?.([3, 6])
        ctx.strokeStyle = color
        ctx.globalAlpha = line.active === false ? 0.28 : 0.7
        ctx.lineWidth = line.active === false ? 1 : 1.5
        ctx.beginPath()
        ctx.moveTo(padding.left, y)
        ctx.lineTo(width - padding.right, y)
        ctx.stroke()
        ctx.setLineDash?.([])
        ctx.globalAlpha = line.active === false ? 0.45 : 0.95
        ctx.fillStyle = color
        ctx.font = '800 9px system-ui, sans-serif'
        ctx.textAlign = 'right'
        ctx.fillText(`${line.id || 'BET'} ${lineTarget.toFixed(2)}×`, width - padding.right - 8, y - 5)
        const cashout = Number(line.cashoutAt)
        if (cashout > 1 && elapsedTime > 0) {
            const markerTime = Math.min(elapsedTime, Math.max(0, Math.log(cashout) / 0.1))
            const markerX = timeToX(markerTime)
            const markerY = Math.max(padding.top, multToY(Math.min(maxMult, cashout)))
            ctx.globalCompositeOperation = 'lighter'
            ctx.shadowColor = '#53ffae'
            ctx.shadowBlur = 14
            ctx.fillStyle = '#53ffae'
            ctx.beginPath(); ctx.arc(markerX, markerY, 5, 0, Math.PI * 2); ctx.fill()
            ctx.shadowBlur = 0
            ctx.strokeStyle = '#eafff4'
            ctx.lineWidth = 1.5
            ctx.beginPath(); ctx.moveTo(markerX, markerY - 12); ctx.lineTo(markerX, markerY - 4); ctx.stroke()
            ctx.beginPath(); ctx.moveTo(markerX - 4, markerY - 12); ctx.lineTo(markerX + 4, markerY - 12); ctx.lineTo(markerX, markerY - 17); ctx.closePath(); ctx.fill()
            ctx.globalCompositeOperation = 'source-over'
        }
        ctx.restore?.()
    })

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
    const main      = isCrashed ? '#ff4668' : heatColor(multiplier)
    const glow      = isCrashed ? 'rgba(255,53,82,0.24)' : rgbaFromRgb(main, 0.24)

    // Fill under curve
    const fillGrad = ctx.createLinearGradient(padding.left, height - padding.bottom, pts[numPoints].x, pts[numPoints].y)
    if (isCrashed) {
        fillGrad.addColorStop(0, 'rgba(237,66,69,0.02)')
        fillGrad.addColorStop(0.5, 'rgba(237,66,69,0.22)')
        fillGrad.addColorStop(1, 'rgba(237,66,69,0.5)')
    } else {
        // The under-curve runway intentionally transitions emerald → gold →
        // crimson as altitude increases, matching the live trajectory stroke.
        fillGrad.addColorStop(0, 'rgba(57,246,161,0.03)')
        fillGrad.addColorStop(0.38, 'rgba(57,246,161,0.2)')
        fillGrad.addColorStop(0.68, 'rgba(246,211,101,0.28)')
        fillGrad.addColorStop(1, 'rgba(255,70,104,0.44)')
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
    for (let i = 0; i <= numPoints; i += Math.max(1, Math.floor(numPoints / 18))) {
        const t = (elapsedTime * i) / numPoints
        lineGrad.addColorStop(i / numPoints, isCrashed ? heatColor(Math.max(10, Math.exp(0.1 * t))) : heatColor(Math.exp(0.1 * t)))
    }
    lineGrad.addColorStop(1, isCrashed ? '#ff4668' : main)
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
        const trailCount = 10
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
            const radius = Math.max(1, 3.8 - i * 0.34)
            ctx.globalAlpha = 0.08 + (trailCount - i) * 0.024
            ctx.fillStyle = i % 3 === 0 ? '#fff2a5' : i % 2 ? '#ffc44d' : '#ff704f'
            ctx.beginPath()
            ctx.moveTo(x - radius, y)
            ctx.lineTo(x, y - radius)
            ctx.lineTo(x + radius, y)
            ctx.lineTo(x, y + radius)
            ctx.closePath()
            ctx.fill()
            ctx.beginPath()
            ctx.arc(x + nx * radius * 2, y + ny * radius * 2, Math.max(.6, radius * .38), 0, Math.PI * 2)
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

    // A live orb and cashout halo make the trajectory tip readable against
    // the dark stage, including when the player has locked a payout.
    if (!motionSuppressed && (phase === 'running' || phase === 'cashed') && typeof ctx.createRadialGradient === 'function') {
        const pulse = phase === 'cashed' ? (0.72 + Math.sin(elapsedTime * 8) * 0.18) : 0.46
        const orb = ctx.createRadialGradient(endX, endY, 0, endX, endY, phase === 'cashed' ? 28 : 20)
        orb.addColorStop(0, `rgba(255,255,235,${Math.min(1, pulse + .2)})`)
        orb.addColorStop(.2, rgbaFromRgb(main, Math.min(.9, pulse)))
        orb.addColorStop(1, rgbaFromRgb(main, 0))
        ctx.save?.()
        ctx.globalCompositeOperation = 'lighter'
        ctx.fillStyle = orb
        ctx.beginPath()
        ctx.arc(endX, endY, phase === 'cashed' ? 28 : 20, 0, Math.PI * 2)
        ctx.fill()
        if (phase === 'cashed') {
            ctx.strokeStyle = rgbaFromRgb(main, .62)
            ctx.lineWidth = 2.5
            ctx.beginPath()
            ctx.arc(endX, endY, 18 + Math.sin(elapsedTime * 8) * 5, 0, Math.PI * 2)
            ctx.stroke()
        }
        ctx.restore?.()
    }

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

    // Draw a compact vector rocket directly on the canvas. This keeps the
    // flight stage visually complete at every display density.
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

    // Procedural lifecycle hooks retain the established motion contract while
    // the canvas supplies all visible rocket, exhaust, and blast art.
    if (rocketRef?.current) {
        if (phase === 'running' || phase === 'cashed') {
            rocketRef.current.style.display = 'block'
            rocketRef.current.style.left = `${endX}px`
            rocketRef.current.style.top = `${endY}px`
            rocketRef.current.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`
        } else rocketRef.current.style.display = 'none'
    }
    if (exhaustRef?.current) {
        if (phase === 'running' || phase === 'cashed') {
            exhaustRef.current.style.display = 'block'
            exhaustRef.current.style.left = `${endX}px`
            exhaustRef.current.style.top = `${endY}px`
            exhaustRef.current.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`
        } else exhaustRef.current.style.display = 'none'
    }

    if (isCrashed) {
        const ex = bustEndpointRef?.current || { x: endX, y: endY }
        const t = Math.max(0, Math.min(1, bustDecay / 1.4))
        const radius = 12 + t * Math.max(width, height) * 0.26
        const alpha = Math.max(0, 0.88 - t * 0.88)
        if (typeof ctx.arc === 'function') {
            ctx.save?.()
            ctx.globalCompositeOperation = 'lighter'
            ctx.globalAlpha = alpha
            ctx.strokeStyle = '#ff4768'
            ctx.shadowColor = '#ff294f'
            ctx.shadowBlur = 22
            ctx.lineWidth = 4 - t * 2.4
            ctx.beginPath(); ctx.arc(ex.x, ex.y, radius, 0, Math.PI * 2); ctx.stroke()
            ctx.globalAlpha = alpha * 0.55
            ctx.lineWidth = 1.5
            ctx.beginPath(); ctx.arc(ex.x, ex.y, radius * 0.62, 0, Math.PI * 2); ctx.stroke()
            ctx.globalAlpha = alpha * 0.32
            ctx.lineWidth = 1
            ctx.beginPath(); ctx.arc(ex.x, ex.y, radius * 1.24, 0, Math.PI * 2); ctx.stroke()
            ctx.restore?.()
            ctx.save?.(); ctx.translate?.(ex.x, ex.y - t * 24); ctx.globalAlpha = alpha; ctx.fillStyle = '#ffebc7'; ctx.shadowColor = '#ff3a58'; ctx.shadowBlur = 18
            for (let i = 0; i < 10; i += 1) {
                const theta = i * 0.628 + t * 2
                const distance = 10 + t * 74 + (i % 3) * 8
                const size = Math.max(1, 3 - t * 2)
                ctx.beginPath(); ctx.arc(Math.cos(theta) * distance, Math.sin(theta) * distance, size, 0, Math.PI * 2); ctx.fill()
            }
            ctx.restore?.()
        }
        if (typeof ctx.createRadialGradient === 'function' && typeof ctx.fillRect === 'function') {
            const vignette = ctx.createRadialGradient(ex.x, ex.y, 0, ex.x, ex.y, Math.max(width, height) * 0.78)
            vignette.addColorStop(0, `rgba(255, 40, 70, ${Math.max(0, 0.16 - t * 0.16)})`)
            vignette.addColorStop(0.5, `rgba(160, 18, 44, ${Math.max(0, 0.1 - t * 0.1)})`)
            vignette.addColorStop(1, 'rgba(90, 0, 20, 0)')
            ctx.fillStyle = vignette; ctx.fillRect(0, 0, width, height)
        } else if (typeof ctx.fillRect === 'function') {
            ctx.fillStyle = `rgba(150, 18, 44, ${Math.max(0, 0.08 - t * 0.08)})`
            ctx.fillRect(0, 0, width, height)
        }
        if (explosionRef?.current) {
            explosionRef.current.style.display = 'block'
            explosionRef.current.style.left = `${ex.x}px`
            explosionRef.current.style.top = `${ex.y - 24 * t}px`
            explosionRef.current.style.opacity = Math.max(0, 1 - t * t).toFixed(3)
        }
    } else if (explosionRef?.current) {
        explosionRef.current.style.display = 'none'
        explosionRef.current.style.opacity = ''
    }

}
