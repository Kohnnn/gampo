// Custom Ball Physics - Deterministic Plinko Ball
// Port from plinko-stake-app/src/game/classes/Ball.ts
// Uses padding system (×10000) for deterministic floating-point math
// x, y, vx, vy are all in PADDED space. Only unpad() when drawing.

const DECIMAL_MULTIPLIER = 10000;
const pad = (n) => n * DECIMAL_MULTIPLIER;
const unpad = (n) => Math.floor(n / DECIMAL_MULTIPLIER);

export class Ball {
    constructor(x, y, radius, color, ctx, obstacles, sinks, onFinish, gravity, hFriction, vFriction, ballImage, onCollidePin) {
        // x, y are already in PADDED space
        this.x = x;
        this.y = y;
        this.radius = radius;       // visual radius (unpadded)
        this.color = color;
        this.vx = 0;
        this.vy = 0;
        this.ctx = ctx;
        this.obstacles = obstacles;  // pins: { id, x (padded), y (padded), radius (unpadded) }
        this.sinks = sinks;          // buckets: { x, y, width, height } (unpadded)
        this.onFinish = onFinish;
        this.onCollidePin = onCollidePin;
        this.ballImage = ballImage;
        this.finished = false;
        // gampo:allow-math-random-visual — DOM id for the ball; payout routed by settle map keyed off this id.
        this.id = Math.random().toString(36).substr(2, 9);

        // Physics constants (configurable per rowCount)
        this.gravity = gravity || pad(0.6);
        this.horizontalFriction = hFriction || 0.4;
        this.verticalFriction = vFriction || 0.8;
        // Keep a short visual-only history for a soft motion trail. Physics
        // and settlement continue to use the padded coordinates above.
        this.trail = [];
    }

    draw() {
        if (this.finished) return;
        const ux = unpad(this.x);
        const uy = unpad(this.y);
        const r = this.radius;

        // The studio raster stays on the canvas so the ball keeps its crisp
        // alpha edge while the procedural glow and trail remain responsive.
        // Tests and non-browser hosts can omit Image entirely, in which case
        // the procedural fallback below still renders the ball.
        const image = this.ballImage;

        if (this.trail.length > 1 && this.ctx) {
            const drawArc = typeof this.ctx.arc === 'function'
            if (drawArc) {
                for (let i = 0; i < this.trail.length; i += 1) {
                    const point = this.trail[i]
                    const progress = (i + 1) / this.trail.length
                    this.ctx.beginPath()
                    this.ctx.arc(point.x, point.y, Math.max(0.8, r * (0.18 + progress * 0.58)), 0, Math.PI * 2)
                    this.ctx.globalAlpha = progress * 0.2
                    this.ctx.fillStyle = this.color || '#ff4d4f'
                    this.ctx.shadowColor = this.color || '#ff4d4f'
                    this.ctx.shadowBlur = 8 * progress
                    this.ctx.fill()
                }
                this.ctx.globalAlpha = 1
                if (typeof this.ctx.moveTo === 'function' && typeof this.ctx.lineTo === 'function' && typeof this.ctx.stroke === 'function') {
                    this.ctx.beginPath()
                    this.ctx.moveTo(this.trail[0].x, this.trail[0].y)
                    for (let i = 1; i < this.trail.length; i += 1) this.ctx.lineTo(this.trail[i].x, this.trail[i].y)
                    this.ctx.globalAlpha = .3
                    this.ctx.strokeStyle = this.color || '#ff4d4f'
                    this.ctx.lineWidth = Math.max(1, r * .45)
                    this.ctx.lineCap = 'round'
                    this.ctx.shadowColor = this.color || '#ff4d4f'
                    this.ctx.shadowBlur = 7
                    this.ctx.stroke()
                    this.ctx.globalAlpha = 1
                    this.ctx.shadowBlur = 0
                }
            }
        }

        {
            if (image && image.complete && image.naturalWidth > 0 && typeof this.ctx.drawImage === 'function') {
                this.ctx.save?.();
                this.ctx.shadowBlur = 12;
                this.ctx.shadowColor = this.color || '#ff4d4f';
                this.ctx.drawImage(image, ux - r, uy - r, r * 2, r * 2);
                this.ctx.restore?.();
                return;
            }
            // Fallback keeps the board visible while the transparent asset is
            // loading and in canvas-only test environments.
            this.ctx.beginPath();
            this.ctx.arc(ux, uy, r, 0, Math.PI * 2);
            const gradient = typeof this.ctx.createRadialGradient === 'function'
                ? this.ctx.createRadialGradient(ux - r * .35, uy - r * .42, .5, ux, uy, r * 1.2)
                : null;
            if (gradient) {
                gradient.addColorStop(0, '#ffffff');
                gradient.addColorStop(.17, this.color || '#ff8c8f');
                gradient.addColorStop(.62, this.color || '#ff4d4f');
                gradient.addColorStop(1, '#4a1018');
            }
            this.ctx.fillStyle = gradient || this.color || '#ff4d4f';
            this.ctx.shadowBlur = 10;
            this.ctx.shadowColor = this.color || '#ff4d4f';
            this.ctx.fill();
            this.ctx.shadowBlur = 0;
            this.ctx.beginPath();
            this.ctx.arc(ux - r * .28, uy - r * .34, Math.max(1, r * .18), 0, Math.PI * 2);
            this.ctx.fillStyle = 'rgba(255,255,255,.82)';
            this.ctx.fill();
            this.ctx.closePath();
        }
    }

    update() {
        if (this.finished) return;

        // Apply gravity (padded)
        this.vy += this.gravity;

        // Update position (padded)
        this.x += this.vx;
        this.y += this.vy;

        // Store unpadded coordinates after integration. Cap the history to
        // avoid unbounded allocations during rapid-fire multi-ball drops.
        this.trail.push({ x: unpad(this.x), y: unpad(this.y) });
        if (this.trail.length > 8) this.trail.shift();

        // Collision with obstacles (pins)
        for (const obstacle of this.obstacles) {
            const dx = this.x - obstacle.x;
            const dy = this.y - obstacle.y;
            const dist = Math.hypot(dx, dy);
            const minDist = pad(this.radius + obstacle.radius);

            if (dist < minDist) {
                const angle = Math.atan2(dy, dx);
                const speed = Math.sqrt(this.vx * this.vx + this.vy * this.vy);

                // Reflect with friction
                this.vx = Math.cos(angle) * speed * this.horizontalFriction;
                this.vy = Math.sin(angle) * speed * this.verticalFriction;

                // Push out to prevent sticking
                const overlap = this.radius + obstacle.radius - unpad(dist);
                this.x += pad(Math.cos(angle) * overlap);
                this.y += pad(Math.sin(angle) * overlap);

                // Notify collision manager for UI animations
                if (this.onCollidePin && obstacle.id) {
                    this.onCollidePin(obstacle.id);
                }
            }
        }

        // Check sinks (buckets) — sinks are in UNPADDED space
        const ux = unpad(this.x);
        const uy = unpad(this.y);

        for (let i = 0; i < this.sinks.length; i++) {
            const sink = this.sinks[i];
            if (
                ux >= sink.x - sink.width / 2 &&
                ux <= sink.x + sink.width / 2 &&
                (uy + this.radius) > (sink.y - sink.height / 2)
            ) {
                this.vx = 0;
                this.vy = 0;
                this.finished = true;
                this.onFinish(i);
                break;
            }
        }

        // Safety floor: if a ball bounces past the outermost sink edges,
        // settle it into the nearest sink instead of falling to +Infinity forever.
        if (!this.finished && this.sinks.length > 0 && (uy + this.radius) > (this.sinks[0].y + this.sinks[0].height)) {
            let nearest = 0;
            let bestDist = Infinity;
            for (let i = 0; i < this.sinks.length; i++) {
                const d = Math.abs(ux - this.sinks[i].x);
                if (d < bestDist) {
                    bestDist = d;
                    nearest = i;
                }
            }
            this.vx = 0;
            this.vy = 0;
            this.finished = true;
            this.onFinish(nearest);
        }
    }

    isFinished() {
        return this.finished;
    }
}

export { pad, unpad, DECIMAL_MULTIPLIER };
export default Ball;
