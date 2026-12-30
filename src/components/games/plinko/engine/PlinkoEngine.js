// PlinkoEngine - Deterministic Custom Physics (No Matter.js)
// Uses pre-calculated X positions for natural ball trajectories.
// Ball drops at a precise X → physics naturally guides it to the correct bin.

import { Ball, pad } from './Ball';
import { BIN_PAYOUTS } from './constants';
import { loadOutcomes, getCachedOutcomes } from './plinkoOutcomesLoader';
import { clampDpr } from '../frameSize';

const WIDTH = 760;
const HEIGHT = 570;
const PADDING_X = 52;
const PADDING_TOP = 36;
const PADDING_BOTTOM = 28;

function loadRaster(src) {
    if (typeof Image === 'undefined') return null;
    const image = new Image();
    image.decoding = 'async';
    image.src = src;
    return image;
}

// Physics tuning per row count (gravity, hFriction, vFriction)
// QA v4: cranked gravity higher so balls fall faster — players reported the
// physics felt sluggish during autoplay.
const PHYSICS_BY_ROWS = {
    8:  { gravity: pad(0.85), hFriction: 0.4, vFriction: 0.8 },
    9:  { gravity: pad(0.85), hFriction: 0.4, vFriction: 0.8 },
    10: { gravity: pad(0.9),  hFriction: 0.4, vFriction: 0.8 },
    11: { gravity: pad(0.9),  hFriction: 0.4, vFriction: 0.8 },
    12: { gravity: pad(0.95), hFriction: 0.4, vFriction: 0.8 },
    13: { gravity: pad(0.95), hFriction: 0.4, vFriction: 0.8 },
    14: { gravity: pad(1.0),  hFriction: 0.4, vFriction: 0.8 },
    15: { gravity: pad(1.05), hFriction: 0.4, vFriction: 0.8 },
    16: { gravity: pad(1.1),  hFriction: 0.4, vFriction: 0.8 },
};

// Outcomes loaded from pre-generated file (no runtime simulation)

class PlinkoEngine {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.betAmount = options.betAmount || 1;
        this.rowCount = options.rowCount || 16;
        this.riskLevel = options.riskLevel || 'medium';
        this.onBallEnterBin = options.onBallEnterBin || (() => { });
        this.onBalanceChange = options.onBalanceChange || (() => { });
        this.onPegHit = options.onPegHit || (() => { });

        this.balls = [];
        this.pins = [];           // { id, x, y, radius } — x,y in UNPADDED screen coords
        this.paddedPins = [];     // { id, x, y, radius } — x,y in PADDED space for physics
        this.sinks = [];          // { x, y, width, height } — UNPADDED screen coords
        this.pinsLastRowXCoords = [];
        this.pinGrid = [];
        this.pinAnimations = new Map();
        this.impactRings = [];
        this.sparkBursts = [];
        this.bucketAnimations = new Map();
        this.betAmountOfExistingBalls = {};
        this.ballColor = '#ff0000';
        this.ballImage = options.ballImage || loadRaster('/assets/games/plinko/plinko-ball.webp');
        this.pegImage = options.pegImage || loadRaster('/assets/games/plinko/plinko-peg.webp');

        this.animationId = null;

        // Wave 9 lazy outcomes: only the active row count's table is loaded.
        this.outcomesByRow = {};
        this.outcomesReady = false;
        this.outcomesReadyPromise = this._kickOutcomesLoad(this.rowCount);

        // Handle high DPI displays (Retina/4K) for crisp rendering
        this._setupCanvasHDPI();

        // Build board
        this.placePinsAndWalls();
    }

    _kickOutcomesLoad(rowCount) {
        const cached = getCachedOutcomes(rowCount);
        if (cached) {
            this.outcomesByRow[rowCount] = cached;
            this.outcomesReady = true;
            return Promise.resolve(cached);
        }
        return loadOutcomes(rowCount).then(data => {
            if (!data) return null;
            this.outcomesByRow[rowCount] = data;
            this.outcomesReady = true;
            return data;
        }).catch(() => null);
    }

    _setupCanvasHDPI() {
        // QA008: the backing store must track the *rendered* CSS box, not a
        // fixed model size. Model coordinates stay 760x570 (WIDTH/HEIGHT); the
        // context is scaled to fill whatever frame CSS gives us, with DPR as an
        // extra crispness multiplier. Sizing once at mount left the buffer at
        // its mount size after a resize / orientation change, so balls, pegs
        // and buckets drifted outside the visual frame.
        this._applyCanvasSize();
    }

    // Current CSS box of the canvas; falls back to the model size when the
    // element is not laid out yet (hidden tab, headless, pre-paint).
    _cssBox() {
        const el = this.canvas;
        const rect = el?.getBoundingClientRect?.();
        const width = rect?.width > 0 ? rect.width : (el?.clientWidth > 0 ? el.clientWidth : WIDTH);
        const height = rect?.height > 0 ? rect.height : (el?.clientHeight > 0 ? el.clientHeight : HEIGHT);
        return { width, height };
    }

    _applyCanvasSize() {
        const { width, height } = this._cssBox();
        const ratio = clampDpr(window.devicePixelRatio || 1);
        const targetWidth = Math.max(1, Math.round(width * ratio));
        const targetHeight = Math.max(1, Math.round(height * ratio));
        if (this.canvas.width === targetWidth && this.canvas.height === targetHeight) return false;

        // Assigning width/height clears the backing store. Snapshot into an
        // offscreen canvas first so a resize mid-drop does not blink the board.
        let snapshot = null;
        try {
            if (this.canvas.width > 0 && this.canvas.height > 0 && typeof document !== 'undefined' && typeof document.createElement === 'function') {
                const offscreen = document.createElement('canvas');
                offscreen.width = this.canvas.width;
                offscreen.height = this.canvas.height;
                const offCtx = offscreen.getContext?.('2d');
                if (offCtx) {
                    offCtx.drawImage(this.canvas, 0, 0);
                    snapshot = offscreen;
                }
            }
        } catch { snapshot = null; }

        this.canvas.width = targetWidth;
        this.canvas.height = targetHeight;
        this.view = { scaleX: targetWidth / WIDTH, scaleY: targetHeight / HEIGHT };
        this.ctx.setTransform?.(this.view.scaleX, 0, 0, this.view.scaleY, 0, 0);

        if (snapshot) {
            try {
                this.ctx.drawImage(snapshot, 0, 0, WIDTH, HEIGHT);
            } catch { /* detached or tainted canvas: the next frame repaints anyway */ }
        }
        return true;
    }

    // Called by the React host from a ResizeObserver and on DPR changes.
    handleResize() {
        return this._applyCanvasSize();
    }

    static get WIDTH() { return WIDTH; }
    static get HEIGHT() { return HEIGHT; }

    get pinDistanceX() {
        const lastRowPinCount = 3 + this.rowCount - 1;
        return (WIDTH - PADDING_X * 2) / (lastRowPinCount - 1);
    }

    get pinRadius() {
        return Math.max((24 - this.rowCount) / 2, 3);
    }

    get binsWidthPercentage() {
        const lastPinX = this.pinsLastRowXCoords[this.pinsLastRowXCoords.length - 1];
        return (lastPinX - this.pinsLastRowXCoords[0]) / WIDTH;
    }

    // ─── OUTCOMES SYSTEM ─────────────────────────────────────────────────────

    /**
     * Get a valid drop X for a specific bin from pre-generated outcomes
     * Data fetched as static JSON through plinkoOutcomesLoader.js
     */
    _getDropXForBin(binIndex) {
        const rowOutcomes = this.outcomesByRow[this.rowCount] || getCachedOutcomes(this.rowCount);
        // Offset fallback slightly off exact center (WIDTH/2) so a ball never
        // balances infinitely on the center top pin if outcomes fail to load.
        if (!rowOutcomes) return pad(WIDTH / 2 + 1.5);

        const positions = rowOutcomes[binIndex];
        if (!positions || positions.length === 0) return pad(WIDTH / 2 + 1.5);

        // Random pick from valid X positions for this bin
        // The payout bin is selected downstream via nextRoll('plinko') in PlinkoGame.jsx.
        // gampo:allow-math-random-visual — initial drop X is visual jitter only, not the bin.
        return positions[Math.floor(Math.random() * positions.length)];
    }

    // ─── LIFECYCLE ───────────────────────────────────────────────────────────

    start() {
        this.gameLoop();
    }

    stop() {
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
            this.animationId = null;
        }
    }

    gameLoop() {
        // Clear canvas (transparent — uses web page background)
        this.ctx.clearRect(0, 0, WIDTH, HEIGHT);

        // Draw pins
        this.drawPins();
        this.drawBuckets();

        // Update & draw balls
        this.updateBalls();

        // Continue loop
        this.animationId = requestAnimationFrame(() => this.gameLoop());
    }

    triggerPinAnimation(pinId) {
        this.pinAnimations.set(pinId, { frames: 18, maxFrames: 18 });
        const pin = this.pins.find(item => item.id === pinId)
        if (pin) {
            this.impactRings.push({ x: pin.x, y: pin.y, age: 0, maxAge: 18, color: '#67ffd0' })
            for (let i = 0; i < 7; i += 1) {
                const angle = (Math.PI * 2 * i) / 7
                this.sparkBursts.push({ x: pin.x, y: pin.y, vx: Math.cos(angle) * (1.5 + (i % 2) * .55), vy: Math.sin(angle) * (1.5 + (i % 2) * .55), age: 0, maxAge: 14 })
            }
            this.onPegHit(pin)
        }
    }

    // ─── DRAWING ─────────────────────────────────────────────────────────────

    drawPins() {
        const ctx = this.ctx;
        this.pins.forEach(pin => {
            const anim = this.pinAnimations.get(pin.id);
            const hot = anim && anim.frames > 0;
            const progress = hot ? anim.frames / anim.maxFrames : 0;
            const radial = typeof ctx.createRadialGradient === 'function'
                ? ctx.createRadialGradient(pin.x - pin.radius * .35, pin.y - pin.radius * .4, 0.5, pin.x, pin.y, pin.radius * 1.15)
                : null;
            if (radial) {
                if (hot) {
                    radial.addColorStop(0, '#f4fff5');
                    radial.addColorStop(.28, '#8dffbf');
                    radial.addColorStop(.72, '#18c982');
                    radial.addColorStop(1, '#08764f');
                } else {
                    radial.addColorStop(0, '#f0ffff');
                    radial.addColorStop(.25, '#94c9d6');
                    radial.addColorStop(.7, '#3e6a7b');
                    radial.addColorStop(1, '#172c3c');
                }
            }
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, pin.radius, 0, Math.PI * 2);
            ctx.fillStyle = radial || (hot ? '#26d98b' : '#6a9baa');
            ctx.shadowBlur = hot ? 14 * progress : 5;
            ctx.shadowColor = hot ? '#63ffbf' : 'rgba(120, 216, 235, .45)';
            ctx.fill();
            ctx.shadowBlur = 0;
            if (typeof ctx.stroke === 'function') {
                ctx.strokeStyle = hot ? 'rgba(205, 255, 231, .9)' : 'rgba(201, 249, 255, .38)';
                ctx.lineWidth = hot ? 1.25 : .8;
                ctx.stroke();
            }
            // A tiny specular cap makes each peg read as machined metal.
            ctx.beginPath();
            ctx.arc(pin.x - pin.radius * .32, pin.y - pin.radius * .34, Math.max(.7, pin.radius * .22), 0, Math.PI * 2);
            ctx.fillStyle = hot ? 'rgba(255,255,255,.95)' : 'rgba(255,255,255,.68)';
            ctx.fill();
            if (hot && typeof ctx.stroke === 'function') {
                const rippleRadius = pin.radius + (1 - progress) * 24;
                ctx.beginPath();
                ctx.arc(pin.x, pin.y, rippleRadius, 0, Math.PI * 2);
                ctx.globalAlpha = progress * .72;
                ctx.strokeStyle = '#72ffd0';
                ctx.lineWidth = 2.4 * progress;
                ctx.stroke();
                ctx.globalAlpha = 1;
            }
            if (hot && this.pegImage && this.pegImage.complete && this.pegImage.naturalWidth > 0 && typeof ctx.drawImage === 'function') {
                ctx.save?.()
                ctx.globalAlpha = Math.min(1, .2 + progress)
                ctx.drawImage(this.pegImage, pin.x - pin.radius * 1.55, pin.y - pin.radius * 1.55, pin.radius * 3.1, pin.radius * 3.1)
                ctx.restore?.()
            }
        });
        for (const ring of this.impactRings) {
            const progress = ring.age / ring.maxAge
            const radius = 4 + progress * 28
            ctx.beginPath()
            ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2)
            ctx.globalAlpha = (1 - progress) * 0.78
            ctx.strokeStyle = ring.color
            ctx.shadowColor = ring.color
            ctx.shadowBlur = 12 * (1 - progress)
            ctx.lineWidth = Math.max(1, 2.6 * (1 - progress))
            ctx.stroke()
            ctx.globalAlpha = 1
            ctx.shadowBlur = 0
        }
        for (const spark of this.sparkBursts) {
            const progress = spark.age / spark.maxAge
            const x = spark.x + spark.vx * spark.age
            const y = spark.y + spark.vy * spark.age + progress * progress * 7
            ctx.beginPath()
            ctx.arc(x, y, Math.max(.5, 2.2 * (1 - progress)), 0, Math.PI * 2)
            ctx.globalAlpha = (1 - progress) * .9
            ctx.fillStyle = '#d7fff0'
            ctx.shadowColor = '#67ffd0'
            ctx.shadowBlur = 8 * (1 - progress)
            ctx.fill()
            ctx.globalAlpha = 1
            ctx.shadowBlur = 0
        }
    }

    // ─── UPDATE ──────────────────────────────────────────────────────────────

    updateBalls() {
        const toRemove = [];

        this.balls.forEach(ball => {
            ball.update();
            ball.draw();

            // Check for finished balls
            if (ball.isFinished()) {
                toRemove.push(ball);
            }
        });

        // Process finished balls
        toRemove.forEach(ball => this._handleBallFinish(ball));

        // Update pin animations
        this.pinAnimations.forEach((anim, pinId) => {
            if (anim.frames > 0) {
                anim.frames--;
                if (anim.frames === 0) {
                    this.pinAnimations.delete(pinId);
                }
            }
        });
        this.impactRings = this.impactRings.filter(ring => {
            ring.age += 1
            return ring.age < ring.maxAge
        })
        this.sparkBursts = this.sparkBursts.filter(spark => {
            spark.age += 1
            return spark.age < spark.maxAge
        })
        this.bucketAnimations.forEach((anim, index) => {
            anim.frames -= 1
            if (anim.frames <= 0) this.bucketAnimations.delete(index)
        })
    }

    _handleBallFinish(ball) {
        const binIndex = ball.binIndex;
        const payouts = BIN_PAYOUTS[this.rowCount]?.[this.riskLevel];
        this.bucketAnimations.set(binIndex, { frames: 20, maxFrames: 20, multiplier: payouts?.[binIndex] || 1 });

        if (payouts && binIndex >= 0 && binIndex < payouts.length) {
            const betAmount = this.betAmountOfExistingBalls[ball.id] || 0;
            const multiplier = payouts[binIndex];
            const payoutValue = betAmount * multiplier;
            const profit = payoutValue - betAmount;

            this.onBallEnterBin({
                ballId: ball.id,
                betAmount,
                rowCount: this.rowCount,
                binIndex,
                payout: { multiplier, value: payoutValue },
                profit,
                ballType: ball.type
            });

            this.onBalanceChange(payoutValue);
        }

        this.removeBall(ball);
    }

    // ─── PUBLIC API ─────────────────────────────────────────────────────────

    /**
     * Drop a ball to a specific bin. The ball can carry its own color/image
     * so multiple balls of different types can be in flight simultaneously.
     *
     * @param {number} binIndex - The target bin index
     * @param {string} ballType - Identifier ('normal', 'ruby', etc.)
     * @param {object} [opts] - { color, image } per-ball overrides
     * @returns {Ball}
     */
    dropBall(binIndex, ballType, opts = {}) {
        const dropX = this._getDropXForBin(binIndex);
        const startY = pad(0);

        const physics = PHYSICS_BY_ROWS[this.rowCount] || PHYSICS_BY_ROWS[16];
        const ballRadius = this.pinRadius * 2;
        const color = opts.color || this.ballColor;
        const image = opts.image || this.ballImage;

        const ball = new Ball(
            dropX,
            startY,
            ballRadius,
            color,
            this.ctx,
            this.paddedPins,
            this.sinks,
            (finishedBinIndex) => {
                ball.binIndex = finishedBinIndex;
            },
            physics.gravity,
            physics.hFriction,
            physics.vFriction,
            image,
            (pinId) => this.triggerPinAnimation(pinId)
        );

        ball.id = Math.random().toString(36).substr(2, 9); // gampo:allow-math-random-visual — ball DOM id (cosmetic), payout via per-ball settle map.
        ball.type = ballType;
        this.balls.push(ball);
        this.betAmountOfExistingBalls[ball.id] = this.betAmount;

        this.onBalanceChange(-this.betAmount);

        return ball;
    }

    /**
     * Drop ball with random X (for backward compatibility)
     * Note: This doesn't guarantee a specific bin - use dropBall(binIndex) instead
     */
    dropBallRandom() {
        const spawnRange = this.pinDistanceX * 0.8;
        // gampo:allow-math-random-visual — initial drop X jitter only; payout via precomputed outcomes table.
        const startX = pad(WIDTH / 2 + (Math.random() - 0.5) * spawnRange);

        const physics = PHYSICS_BY_ROWS[this.rowCount] || PHYSICS_BY_ROWS[16];
        const ballRadius = this.pinRadius * 2;

        const ball = new Ball(
            startX,
            pad(0),
            ballRadius,
            this.ballColor,
            this.ctx,
            this.paddedPins,
            this.sinks,
            (finishedBinIndex) => {
                ball.binIndex = finishedBinIndex;
            },
            physics.gravity,
            physics.hFriction,
            physics.vFriction,
            this.ballImage
        );

        ball.id = Math.random().toString(36).substr(2, 9); // gampo:allow-math-random-visual — ball DOM id (cosmetic), payout via per-ball settle map.
        this.balls.push(ball);
        this.betAmountOfExistingBalls[ball.id] = this.betAmount;
        this.onBalanceChange(-this.betAmount);

        return ball;
    }

    removeBall(ball) {
        const idx = this.balls.indexOf(ball);
        if (idx > -1) this.balls.splice(idx, 1);
        delete this.betAmountOfExistingBalls[ball.id];
    }

    placePinsAndWalls() {
        this.pins = [];
        this.paddedPins = [];
        this.pinsLastRowXCoords = [];
        this.pinGrid = [];
        this.sinks = [];

        // Create pins
        for (let row = 0; row < this.rowCount; ++row) {
            const rowY = PADDING_TOP + ((HEIGHT - PADDING_TOP - PADDING_BOTTOM) / (this.rowCount - 1)) * row;
            const rowPaddingX = PADDING_X + ((this.rowCount - 1 - row) * this.pinDistanceX) / 2;
            const rowPins = [];

            for (let col = 0; col < 3 + row; ++col) {
                const colX = rowPaddingX + ((WIDTH - rowPaddingX * 2) / (3 + row - 1)) * col;
                const radius = this.pinRadius;

                // Screen coords (unpadded)
                const pinId = `p_${row}_${col}`;
                this.pins.push({ id: pinId, x: colX, y: rowY, radius });
                rowPins.push({ x: colX, y: rowY, radius });

                // Padded coords for physics (include ID for collision callback)
                this.paddedPins.push({ id: pinId, x: pad(colX), y: pad(rowY), radius });

                if (row === this.rowCount - 1) {
                    this.pinsLastRowXCoords.push(colX);
                }
            }
            this.pinGrid.push(rowPins);
        }

        // Create sinks (buckets) — detection zone must be BELOW the last row of pins
        const sinkWidth = this.pinDistanceX;
        const sinkHeight = 20;
        const sinkY = HEIGHT;  // Bottom edge of canvas
        const sinkCount = this.rowCount + 1;
        const sinksStartX = this.pinsLastRowXCoords[0] + sinkWidth / 2;

        for (let i = 0; i < sinkCount; i++) {
            this.sinks.push({
                x: sinksStartX + i * sinkWidth,
                y: sinkY,
                width: sinkWidth,
                height: sinkHeight,
                index: i
            });
        }
    }

    drawBuckets() {
        const ctx = this.ctx
        const count = this.rowCount + 1
        const width = this.pinDistanceX
        const y = HEIGHT - 17
        const start = this.pinsLastRowXCoords[0] + width / 2
        for (let index = 0; index < count; index += 1) {
            const x = start + index * width
            const anim = this.bucketAnimations.get(index)
            const progress = anim ? 1 - anim.frames / anim.maxFrames : 0
            const recoil = anim ? Math.sin(progress * Math.PI) * 5 : 0
            const hitMultiplier = Number(anim?.multiplier || 0)
            const hitColor = hitMultiplier >= 10 ? '#ff6ba8' : hitMultiplier >= 2 ? '#ffd36b' : '#67ffd0'
            const gradient = ctx.createLinearGradient(x - width * 0.44, y - 10 - recoil, x + width * 0.44, y + 10 - recoil)
            gradient.addColorStop(0, '#ecffff')
            gradient.addColorStop(0.18, anim ? hitColor : '#8fa6b8')
            gradient.addColorStop(0.52, '#334c60')
            gradient.addColorStop(1, '#101c2a')
            ctx.save?.()
            ctx.translate?.(0, -recoil)
            ctx.beginPath()
            ctx.roundRect?.(x - width * 0.44, y - 9, width * 0.88, 18, 5)
            if (!ctx.roundRect) ctx.rect(x - width * 0.44, y - 9, width * 0.88, 18)
            ctx.fillStyle = gradient
            ctx.shadowColor = anim ? hitColor : 'rgba(75, 179, 209, .35)'
            ctx.shadowBlur = anim ? 24 : 6
            ctx.fill()
            ctx.strokeStyle = anim ? '#fff8dc' : 'rgba(181,218,232,.45)'
            ctx.lineWidth = 1
            ctx.stroke()
            ctx.restore?.()
        }
    }

    updateRowCount(newRowCount) {
        if (newRowCount === this.rowCount) return;
        // QA v4: report orphan balls before clearing them so React-side settle
        // resolvers don't dangle. Each in-flight ball gets a synthetic finish
        // event with bin 0 / multiplier 0 so the wrapper resolves cleanly.
        for (const ball of this.balls) {
            this.onBallEnterBin?.({
                ballId: ball.id,
                betAmount: this.betAmountOfExistingBalls[ball.id] || 0,
                rowCount: this.rowCount,
                binIndex: 0,
                payout: { multiplier: 0, value: 0 },
                profit: -(this.betAmountOfExistingBalls[ball.id] || 0),
                ballType: ball.type,
                cancelled: true,
            });
        }
        this.removeAllBalls();
        this.rowCount = newRowCount;
        // Wave 9: lazy-load outcomes for the new row count.
        this._kickOutcomesLoad(newRowCount);
        this.placePinsAndWalls();
    }

    updateRiskLevel(riskLevel) {
        this.riskLevel = riskLevel;
    }

    updateBetAmount(betAmount) {
        this.betAmount = betAmount;
    }

    updateBallStyle(color, image) {
        this.ballColor = color;
        this.ballImage = image;
    }

    removeAllBalls() {
        this.balls = [];
        this.betAmountOfExistingBalls = {};
    }

    hasOutstandingBalls() {
        return this.balls.length > 0;
    }
}

export default PlinkoEngine;
