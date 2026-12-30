// Lightweight Dino engine — canvas + atlas sprite. Standalone (no Phaser) and
// designed to be driven from the betting wrapper which calls jump()/cashOut().
//
// Lifecycle:
//   const engine = new DinoEngine(canvas, opts)
//   engine.start()                 // begins idle loop with looping demo run
//   engine.beginRun()              // starts a real betting run
//   engine.jump()                  // input from outside (player tries to clear next obstacle)
//   engine.die()                   // forces death (cashout-on-fail flow)
//   engine.stop()                  // cancel RAF
//
// Outputs callbacks `onStep` (cleared an obstacle) and `onDie` (failed) so the
// React wrapper can settle the round through CreditContext.

import { FRAMES, RUN_CYCLE, IDLE_CYCLE, BIRD_CYCLE, CACTI, loadAtlas } from './atlas'

const CYBER_DINO_SRC = '/assets/games/dino/dino-cyber.webp'

const W = 600
const H = 200
const GROUND_Y = 160
const PLAYER_X = 60
const GRAVITY = 1500            // px/s^2
const JUMP_VY = -540            // px/s
const RUN_FPS = 10
const BIRD_FPS = 8

// World state shape: { phase, x, y, vy, frame, frameTimer, obstacles, scroll, speed }

export default class DinoEngine {
    constructor(canvas, opts = {}) {
        this.canvas = canvas
        this.ctx = canvas.getContext('2d')
        this.opts = opts
        this.atlas = loadAtlas()
        this.cyberDino = new Image()
        this.cyberDino.src = CYBER_DINO_SRC
        this.raf = 0
        this.last = 0
        this.demoMode = true
        this.world = createWorld()
        this.onStep = opts.onStep || (() => {})
        this.onDie = opts.onDie || (() => {})
        this.setupHDPI()
    }

    setupHDPI() {
        const dpr = window.devicePixelRatio || 1
        this.canvas.width  = W * dpr
        this.canvas.height = H * dpr
        this.canvas.style.width = '100%'
        this.canvas.style.height = 'auto'
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    start() {
        this.last = performance.now()
        const loop = (ts) => {
            const dt = Math.min(0.05, (ts - this.last) / 1000)
            this.last = ts
            this.update(dt)
            this.draw()
            this.raf = requestAnimationFrame(loop)
        }
        this.raf = requestAnimationFrame(loop)
    }

    stop() {
        cancelAnimationFrame(this.raf)
        this.raf = 0
    }

    beginRun(speed = 280) {
        this.demoMode = false
        this.world = createWorld()
        this.world.phase = 'running'
        this.world.speed = speed
        this.world.scrollSpeed = speed
        this.world.skyScroll = 0
        // Pre-spawn a couple of obstacles ahead.
        spawnObstacle(this.world, W + 200)
    }

    endRun() {
        this.demoMode = true
        this.world = createWorld()
    }

    jump(strength = 1.0) {
        const w = this.world
        if (w.phase !== 'running') return
        if (w.y < GROUND_Y) return // already in air
        w.vy = JUMP_VY * strength
    }

    // Caller can force death (used when survival roll fails).
    die() {
        const w = this.world
        if (w.phase !== 'running') return
        w.phase = 'dead'
        w.vy = 0
        spawnCrashBurst(w)
    }

    update(dt) {
        const w = this.world

        // Animate frame timer
        w.frameTimer += dt
        const fps = (w.phase === 'running' || this.demoMode) ? RUN_FPS : 4
        if (w.frameTimer > 1 / fps) {
            w.frame = (w.frame + 1) % 2
            w.frameTimer = 0
        }
        // Bird wing flap
        w.birdFrameTimer += dt
        if (w.birdFrameTimer > 1 / BIRD_FPS) {
            w.birdFrame = (w.birdFrame + 1) % 2
            w.birdFrameTimer = 0
        }

        if (this.demoMode) {
            // Idle demo: scroll ground, bob the dino slightly, spawn occasional cactus.
            w.scroll = (w.scroll + dt * 220) % FRAMES.ground.w
            w.skyScroll = (w.skyScroll + dt * 38) % 600
            w.demoSpawnTimer += dt
            // gampo:allow-math-random-sim — idle attract-loop spawn cadence, no stake in play.
            if (w.demoSpawnTimer > 2.5 + Math.random() * 1.5) {
                w.demoSpawnTimer = 0
                spawnObstacle(w, W + 120)
            }
            for (const o of w.obstacles) o.x -= 220 * dt
            w.obstacles = w.obstacles.filter(o => o.x > -100)
            updateParticles(w, dt)
            return
        }

        if (w.phase === 'dead') {
            // Decelerate scroll for a smooth halt.
            w.scrollSpeed = Math.max(0, w.scrollSpeed - 600 * dt)
            w.scroll = (w.scroll + dt * w.scrollSpeed) % FRAMES.ground.w
            w.skyScroll = (w.skyScroll + dt * w.scrollSpeed * 0.12) % 600
            // Apply gravity to make the dino fall if it was airborne.
            w.vy += GRAVITY * dt
            w.y = Math.min(GROUND_Y, w.y + w.vy * dt)
            updateParticles(w, dt)
            return
        }

        // running
        w.scroll = (w.scroll + dt * w.scrollSpeed) % FRAMES.ground.w
        w.skyScroll = (w.skyScroll + dt * w.scrollSpeed * 0.16) % 600
        w.vy += GRAVITY * dt
        w.y = Math.min(GROUND_Y, w.y + w.vy * dt)
        if (w.y >= GROUND_Y) { w.y = GROUND_Y; w.vy = 0 }

        // Fine sparks are cosmetic and follow the dino's forward stride.
        if (w.phase === 'running' && Math.sin(w.skyScroll * .21) > .62) {
            const sparkPhase = w.skyScroll * .13
            w.particles.push({ kind: 'trail', x: PLAYER_X + 8, y: GROUND_Y - 8 - (Math.sin(sparkPhase) + 1) * 6, vx: -110 - (Math.cos(sparkPhase) + 1) * 40, vy: -8 - (Math.sin(sparkPhase * .7) + 1) * 12, life: .32, maxLife: .32, size: 1 + (Math.sin(sparkPhase * 1.3) + 1) })
        }

        // Move obstacles, detect cleared (passed PLAYER_X without collision)
        for (const o of w.obstacles) {
            o.x -= w.speed * dt
            if (!o.cleared && o.x + getFrame(o.kind).w / o.scale < PLAYER_X) {
                o.cleared = true
                this.onStep()
            }
        }
        w.obstacles = w.obstacles.filter(o => o.x > -160)

        updateParticles(w, dt)

        // Auto-spawn the next obstacle ahead. Spacing depends on speed.
        w.spawnTimer += dt
        // gampo:allow-math-random-visual — obstacle spacing jitter; the run outcome is nextRoll-driven.
        const spacing = 1.0 + Math.random() * 0.9
        if (w.spawnTimer > spacing) {
            w.spawnTimer = 0
            spawnObstacle(w, W + 80)
        }

        // Gradually accelerate
        w.speed = Math.min(620, w.speed + dt * 14)
        w.scrollSpeed = w.speed
    }

    draw() {
        const ctx = this.ctx
        const w = this.world
        ctx.clearRect(0, 0, W, H)

        // Synthwave horizon layers stay cosmetic. The betting wrapper owns all
        // risk decisions, while this backdrop gives every run a readable sense
        // of forward motion even before the atlas image has loaded.
        const sky = ctx.createLinearGradient(0, 0, 0, H)
        sky.addColorStop(0, '#160d36')
        sky.addColorStop(0.48, '#5d214f')
        sky.addColorStop(0.72, '#d45f49')
        sky.addColorStop(1, '#100b20')
        ctx.fillStyle = sky
        ctx.fillRect(0, 0, W, H)
        drawParallaxSky(ctx, w)
        const sun = ctx.createRadialGradient(450, 70, 8, 450, 70, 64)
        sun.addColorStop(0, 'rgba(255,238,175,.95)')
        sun.addColorStop(.35, 'rgba(255,173,104,.58)')
        sun.addColorStop(1, 'rgba(255,112,83,0)')
        ctx.fillStyle = sun
        ctx.beginPath(); ctx.arc(450, 70, 64, 0, Math.PI * 2); ctx.fill()
        ctx.strokeStyle = 'rgba(255,206,132,.22)'
        ctx.lineWidth = 1
        for (let y = 82; y < 145; y += 9) {
            const spread = (y - 82) * 2.7
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
            ctx.beginPath(); ctx.moveTo(300, 82); ctx.lineTo(300 - spread, 145); ctx.stroke()
            ctx.beginPath(); ctx.moveTo(300, 82); ctx.lineTo(300 + spread, 145); ctx.stroke()
        }
        // Two dune silhouettes create a slower parallax layer behind the run.
        ctx.fillStyle = 'rgba(31,14,47,.82)'
        ctx.beginPath(); ctx.moveTo(0, 141); ctx.quadraticCurveTo(110, 98, 230, 140); ctx.quadraticCurveTo(360, 104, 600, 139); ctx.lineTo(600, 180); ctx.lineTo(0, 180); ctx.fill()
        ctx.fillStyle = 'rgba(9,12,26,.9)'
        ctx.beginPath(); ctx.moveTo(0, 153); ctx.quadraticCurveTo(120, 118, 280, 153); ctx.quadraticCurveTo(420, 124, 600, 151); ctx.lineTo(600, 180); ctx.lineTo(0, 180); ctx.fill()

        // Sky / horizon line
        ctx.fillStyle = 'rgba(255,255,255,0.04)'
        ctx.fillRect(0, GROUND_Y + 22, W, 1)

        // Parallax cloud layer (Phase F game-feel) — slower than the ground.
        const cloud = FRAMES.cloud
        if (cloud) {
            const cs = (w.scroll * 0.4) % (cloud.w + 200)
            ctx.globalAlpha = 0.55
            for (let cx = -cs; cx < W; cx += cloud.w + 220) {
                ctx.drawImage(this.atlas, cloud.x, cloud.y, cloud.w, cloud.h, cx, 28, cloud.w * 0.9, cloud.h * 0.9)
            }
            for (let cx = -cs + 110; cx < W; cx += cloud.w + 280) {
                ctx.drawImage(this.atlas, cloud.x, cloud.y, cloud.w, cloud.h, cx, 60, cloud.w * 0.7, cloud.h * 0.7)
            }
            ctx.globalAlpha = 1
        }

        // Ground (tiled by scrolling source x)
        const ground = FRAMES.ground
        const sx = Math.floor(w.scroll) % ground.w
        ctx.drawImage(this.atlas, ground.x + sx, ground.y, Math.min(ground.w - sx, W), ground.h, 0, GROUND_Y + 18, Math.min(ground.w - sx, W), ground.h)
        if (sx + W > ground.w) {
            const remainder = sx + W - ground.w
            ctx.drawImage(this.atlas, ground.x, ground.y, remainder, ground.h, ground.w - sx, GROUND_Y + 18, remainder, ground.h)
        }

        // Obstacles
        for (const o of w.obstacles) {
            if (o.kind === 'laser' || o.kind === 'meteor') {
                drawEnergyObstacle(ctx, o, w)
                continue
            }
            const f = getFrame(o.kind)
            const dw = f.w / o.scale
            const dh = f.h / o.scale
            let dy = GROUND_Y + 24 - dh
            if (o.kind.startsWith('bird-')) {
                const frameName = BIRD_CYCLE[w.birdFrame]
                const bf = FRAMES[frameName]
                dy = o.flightY
                ctx.save()
                ctx.shadowColor = '#ff5e8a'
                ctx.shadowBlur = 12
                ctx.fillStyle = 'rgba(255,94,138,.28)'
                ctx.fillRect(o.x + 8, dy + bf.h / o.scale * .48, bf.w / o.scale - 16, 2)
                ctx.restore()
                ctx.drawImage(this.atlas, bf.x, bf.y, bf.w, bf.h, o.x, dy, bf.w / o.scale, bf.h / o.scale)
            } else {
                ctx.save()
                ctx.shadowColor = '#6dffdd'
                ctx.shadowBlur = 10
                ctx.fillStyle = 'rgba(109,255,221,.18)'
                ctx.fillRect(o.x + 4, dy + 4, Math.max(2, dw - 8), Math.max(2, dh - 8))
                ctx.restore()
                ctx.drawImage(this.atlas, f.x, f.y, f.w, f.h, o.x, dy, dw, dh)
            }
        }

        // Player frame selection. The studio cyber-T-Rex is used for all live
        // gameplay frames, while the atlas remains the graceful loading fallback.
        let frameName
        if (this.demoMode) frameName = IDLE_CYCLE[w.frame]
        else if (w.phase === 'dead') frameName = 'dino-dead'
        else if (w.y < GROUND_Y) frameName = 'dino-start'
        else frameName = RUN_CYCLE[w.frame]
        const pf = FRAMES[frameName]
        const cyberReady = this.cyberDino.complete && this.cyberDino.naturalWidth > 0
        const ph = cyberReady ? 78 : pf.h / 1.6
        const pw = cyberReady ? 146 : pf.w / 1.6
        const drawY = w.y - ph + 24

        // Motion-blur trail when airborne (Phase F game-feel).
        if (!this.demoMode && w.phase === 'running' && w.y < GROUND_Y - 4) {
            ctx.globalAlpha = 0.32
            drawPlayer(ctx, this, cyberReady, pf, PLAYER_X - 8, drawY + 4, pw, ph, w)
            ctx.globalAlpha = 0.18
            drawPlayer(ctx, this, cyberReady, pf, PLAYER_X - 16, drawY + 8, pw, ph, w)
            ctx.globalAlpha = 1
        }

        drawPlayer(ctx, this, cyberReady, pf, PLAYER_X, drawY, pw, ph, w)
        drawParticles(ctx, w)
    }
}

function createWorld() {
    return {
        phase: 'idle',
        x: PLAYER_X, y: GROUND_Y, vy: 0,
        frame: 0, frameTimer: 0,
        birdFrame: 0, birdFrameTimer: 0,
        scroll: 0, scrollSpeed: 220,
        speed: 0,
        obstacles: [],
        spawnTimer: 0,
        demoSpawnTimer: 1.5,
        skyScroll: 0,
        particles: [],
    }
}

function spawnObstacle(w, x) {
    // Obstacle shape/height is cosmetic: the dino run's stake outcome is decided by
    // nextRoll in DinoGame.jsx, not by which sprite happens to spawn.
    // gampo:allow-math-random-visual — obstacle kind mix (58% cactus / 16% bird / 26% energy), cosmetic only.
    const roll = Math.random()
    const useBird = w.phase === 'running' && roll < 0.16
    if (w.phase === 'running' && roll >= 0.16 && roll < 0.42) {
        w.obstacles.push({ kind: roll < 0.29 ? 'laser' : 'meteor', x, scale: 1, flightY: GROUND_Y - 54 - ((x * .17) % 28), cleared: false, phase: (x * .013) % (Math.PI * 2) })
        return
    }
    if (useBird) {
        // gampo:allow-math-random-visual — bird flight height jitter, purely a sprite offset.
        const flightY = GROUND_Y - 30 - Math.random() * 30
        w.obstacles.push({ kind: 'bird-1', x, scale: 1.1, flightY, cleared: false })
    } else {
        // gampo:allow-math-random-visual — which cactus sprite is drawn, cosmetic only.
        const kind = CACTI[Math.floor(Math.random() * CACTI.length)]
        w.obstacles.push({ kind, x, scale: 1.4, cleared: false })
    }
}

function getFrame(kind) {
    return FRAMES[kind] || FRAMES['cactus-small-1']
}

function drawParallaxSky(ctx, w) {
    const offset = w.skyScroll || 0
    ctx.save()
    ctx.globalAlpha = .48
    ctx.strokeStyle = 'rgba(127,255,235,.24)'
    ctx.lineWidth = 1
    for (let i = -1; i < 8; i += 1) {
        const x = ((i * 112 - offset * .36) % 760 + 760) % 760 - 80
        ctx.beginPath(); ctx.moveTo(x, 18); ctx.lineTo(x - 38, 108); ctx.stroke()
    }
    ctx.globalAlpha = .7
    for (let i = 0; i < 18; i += 1) {
        const x = ((i * 79 - offset * .18) % 680 + 680) % 680
        const y = 18 + ((i * 23) % 64)
        ctx.fillStyle = i % 3 === 0 ? '#ffd878' : '#86fff0'
        ctx.fillRect(x, y, i % 4 === 0 ? 2 : 1, 1)
    }
    ctx.restore()
}

function drawEnergyObstacle(ctx, o, w) {
    const pulse = .78 + Math.sin((w.skyScroll || 0) * .08 + (o.phase || 0)) * .18
    ctx.save()
    if (o.kind === 'laser') {
        const y = o.flightY || GROUND_Y - 48
        ctx.shadowColor = '#ff4fce'; ctx.shadowBlur = 18
        ctx.strokeStyle = `rgba(255,88,215,${pulse})`; ctx.lineWidth = 5
        ctx.beginPath(); ctx.moveTo(o.x, y); ctx.lineTo(o.x + 40, y - 9); ctx.stroke()
        ctx.strokeStyle = 'rgba(255,240,255,.92)'; ctx.lineWidth = 1.5
        ctx.beginPath(); ctx.moveTo(o.x + 2, y); ctx.lineTo(o.x + 39, y - 9); ctx.stroke()
        ctx.fillStyle = '#ffb7ee'; ctx.beginPath(); ctx.arc(o.x + 4, y, 4, 0, Math.PI * 2); ctx.fill()
    } else {
        const y = o.flightY || GROUND_Y - 70
        const r = 13 + Math.sin((w.skyScroll || 0) * .05 + (o.phase || 0)) * 2
        ctx.shadowColor = '#ff9f45'; ctx.shadowBlur = 22
        const g = ctx.createRadialGradient(o.x + r, y + r, 2, o.x + r, y + r, r)
        g.addColorStop(0, '#fff3b0'); g.addColorStop(.35, '#ffb84c'); g.addColorStop(1, 'rgba(255,76,66,0)')
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(o.x + r, y + r, r, 0, Math.PI * 2); ctx.fill()
        ctx.strokeStyle = 'rgba(255,229,156,.8)'; ctx.lineWidth = 2
        ctx.beginPath(); ctx.arc(o.x + r, y + r, r * .56, 0, Math.PI * 2); ctx.stroke()
    }
    ctx.restore()
}

function drawPlayer(ctx, engine, cyberReady, frame, x, y, pw, ph, w) {
    const tilt = w.phase === 'dead' ? .32 : Math.max(-.18, Math.min(.18, -w.vy / 3000))
    const stride = w.phase === 'running' && w.y >= GROUND_Y - 1 ? Math.sin(w.frameTimer * 70) * .025 : 0
    ctx.save()
    ctx.translate(x + pw * .5, y + ph)
    ctx.rotate(tilt + stride)
    ctx.translate(-pw * .5, -ph)
    if (cyberReady) {
        ctx.drawImage(engine.cyberDino, 0, 0, engine.cyberDino.naturalWidth, engine.cyberDino.naturalHeight, 0, 0, pw, ph)
    } else {
        ctx.drawImage(engine.atlas, frame.x, frame.y, frame.w, frame.h, 0, 0, pw, ph)
    }
    ctx.restore()
}

function updateParticles(w, dt) {
    for (const p of w.particles) {
        p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 110 * dt
    }
    w.particles = w.particles.filter(p => p.life > 0)
}

function drawParticles(ctx, w) {
    for (const p of w.particles) {
        const alpha = Math.max(0, p.life / p.maxLife)
        ctx.save(); ctx.globalAlpha = alpha
        ctx.fillStyle = p.kind === 'crash' ? '#ffb86a' : '#7dffe5'
        ctx.shadowColor = p.kind === 'crash' ? '#ff584f' : '#60ffe5'; ctx.shadowBlur = 8
        ctx.fillRect(p.x, p.y, p.size, p.size)
        ctx.restore()
    }
}

function spawnCrashBurst(w) {
    for (let i = 0; i < 28; i += 1) {
        const angle = (i / 28) * Math.PI * 2
        const speed = 45 + (i % 7) * 22
        w.particles.push({ kind: 'crash', x: PLAYER_X + 46, y: w.y - 40, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 20, life: .7 + (i % 5) * .12, maxLife: 1.3, size: 1 + (i % 3) })
    }
}
