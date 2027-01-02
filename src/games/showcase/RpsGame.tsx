import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Flame, Hexagon, Scissors, ScrollText, ShieldCheck, Sparkles, Swords, Trophy } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextFloat } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { formatCredits } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

type Choice = 'rock' | 'paper' | 'scissors'
type Outcome = 'idle' | 'win' | 'tie' | 'lose'

const CHOICES: readonly Choice[] = ['rock', 'paper', 'scissors']
const BEATS: Record<Choice, Choice> = { rock: 'scissors', paper: 'rock', scissors: 'paper' }
const CHOICE_META: Record<Choice, { label: string; beatsLabel: string; accent: string; hex: string }> = {
  rock: {
    label: 'Rock',
    beatsLabel: 'Crushes Scissors',
    accent: 'from-amber-400/30 to-amber-600/10 border-amber-300/60 text-amber-200',
    hex: '#fbbf24',
  },
  paper: {
    label: 'Paper',
    beatsLabel: 'Wraps Rock',
    accent: 'from-cyan-400/30 to-cyan-600/10 border-cyan-300/60 text-cyan-200',
    hex: '#22d3ee',
  },
  scissors: {
    label: 'Scissors',
    beatsLabel: 'Cuts Paper',
    accent: 'from-emerald-400/30 to-emerald-600/10 border-emerald-300/60 text-emerald-200',
    hex: '#00e701',
  },
}
const GAME: GameSlug = 'rps'

function SignEmblem({ choice, className = 'h-6 w-6' }: { choice: Choice; className?: string }) {
  if (choice === 'rock') return <Hexagon className={className} />
  if (choice === 'paper') return <ScrollText className={className} />
  return <Scissors className={className} />
}

function drawMetallicCrest(
  ctx: CanvasRenderingContext2D,
  choice: Choice,
  cx: number,
  cy: number,
  radius: number,
  primaryHex: string,
  isWinner: boolean,
  pulse: number,
) {
  ctx.save()
  ctx.translate(cx, cy)

  // Outer energy ring
  const auraRadius = radius * (isWinner ? 1.55 + pulse * 0.16 : 1.28 + pulse * 0.06)
  const aura = ctx.createRadialGradient(0, 0, radius * 0.2, 0, 0, auraRadius)
  aura.addColorStop(0, isWinner ? `${primaryHex}88` : `${primaryHex}38`)
  aura.addColorStop(0.6, isWinner ? `${primaryHex}30` : `${primaryHex}10`)
  aura.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = aura
  ctx.beginPath()
  ctx.arc(0, 0, auraRadius, 0, Math.PI * 2)
  ctx.fill()

  // Obsidian metallic medallion plate
  const plateGrad = ctx.createLinearGradient(-radius, -radius, radius, radius)
  plateGrad.addColorStop(0, '#1e293b')
  plateGrad.addColorStop(0.45, '#0b1320')
  plateGrad.addColorStop(1, '#04070d')
  ctx.fillStyle = plateGrad
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, Math.PI * 2)
  ctx.fill()

  // Beveled metallic rim
  ctx.lineWidth = isWinner ? 3.2 : 2
  ctx.strokeStyle = isWinner ? '#fef08a' : primaryHex
  ctx.shadowColor = primaryHex
  ctx.shadowBlur = isWinner ? 22 : 10
  ctx.stroke()

  // Inner dashed cyber ring
  ctx.shadowBlur = 0
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'
  ctx.lineWidth = 1.2
  ctx.setLineDash([5, 5])
  ctx.beginPath()
  ctx.arc(0, 0, radius * 0.82, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])

  // Glowing metallic energy crest geometry per sign
  ctx.strokeStyle = primaryHex
  ctx.fillStyle = `${primaryHex}2e`
  ctx.lineWidth = 2.6
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.shadowColor = primaryHex
  ctx.shadowBlur = isWinner ? 18 : 10

  const r = radius * 0.52
  if (choice === 'rock') {
    // Faceted 3D hexagonal metallic shield crest
    ctx.beginPath()
    for (let i = 0; i < 6; i += 1) {
      const ang = (Math.PI / 3) * i - Math.PI / 2
      const px = Math.cos(ang) * r
      const py = Math.sin(ang) * r
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    // Inner facet ribs
    ctx.beginPath()
    ctx.moveTo(-r * 0.86, -r * 0.5)
    ctx.lineTo(0, 0)
    ctx.lineTo(r * 0.86, -r * 0.5)
    ctx.moveTo(0, 0)
    ctx.lineTo(0, r)
    ctx.stroke()
    // Specular crown facet
    ctx.fillStyle = 'rgba(255,255,255,0.38)'
    ctx.beginPath()
    ctx.moveTo(0, -r * 0.82)
    ctx.lineTo(r * 0.45, -r * 0.46)
    ctx.lineTo(0, -r * 0.18)
    ctx.lineTo(-r * 0.45, -r * 0.46)
    ctx.closePath()
    ctx.fill()
  } else if (choice === 'paper') {
    // Layered holographic scroll plate crest
    const w = r * 1.15
    const h = r * 1.48
    const fold = r * 0.42
    ctx.beginPath()
    ctx.moveTo(-w / 2, -h / 2)
    ctx.lineTo(w / 2 - fold, -h / 2)
    ctx.lineTo(w / 2, -h / 2 + fold)
    ctx.lineTo(w / 2, h / 2)
    ctx.lineTo(-w / 2, h / 2)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    // Corner fold
    ctx.beginPath()
    ctx.moveTo(w / 2 - fold, -h / 2)
    ctx.lineTo(w / 2 - fold, -h / 2 + fold)
    ctx.lineTo(w / 2, -h / 2 + fold)
    ctx.stroke()
    // Data glyph bars
    ctx.strokeStyle = '#ffffff'
    ctx.globalAlpha = 0.85
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(-w * 0.3, -h * 0.05)
    ctx.lineTo(w * 0.3, -h * 0.05)
    ctx.moveTo(-w * 0.3, h * 0.15)
    ctx.lineTo(w * 0.3, h * 0.15)
    ctx.moveTo(-w * 0.3, h * 0.34)
    ctx.lineTo(w * 0.12, h * 0.34)
    ctx.stroke()
  } else {
    // Twin crossed plasma blades crest
    ctx.beginPath()
    ctx.moveTo(-r * 0.48, r * 0.56)
    ctx.lineTo(r * 0.68, -r * 0.78)
    ctx.moveTo(r * 0.48, r * 0.56)
    ctx.lineTo(-r * 0.68, -r * 0.78)
    ctx.lineWidth = 3.2
    ctx.stroke()
    // Handle rings
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.arc(-r * 0.48, r * 0.58, r * 0.28, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(r * 0.48, r * 0.58, r * 0.28, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    // Pivot core
    ctx.fillStyle = '#fef08a'
    ctx.beginPath()
    ctx.arc(0, -r * 0.08, 3.6, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

/** Animated HTML5 Canvas Neon Cyber-Clash Arena (zero flat SVG drawings) */
function CyberClashCanvas({
  playerChoice,
  rivalChoice,
  outcome,
  round,
  reducedMotion,
}: {
  playerChoice: Choice
  rivalChoice: Choice
  outcome: Outcome
  round: number
  reducedMotion: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const clashStartRef = useRef<number>(0)

  useEffect(() => {
    clashStartRef.current = performance.now()
  }, [round, playerChoice, rivalChoice])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId = 0
    const render = (now: number) => {
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(300, Math.round(rect.width))
      const cssH = Math.max(196, Math.round(rect.height))
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr)
        canvas.height = Math.round(cssH * dpr)
      }

      ctx.save()
      ctx.scale(dpr, dpr)

      const elapsed = Math.max(0, (now - clashStartRef.current) / 1000)
      const clashProgress = round === 0 ? 1 : Math.min(1, elapsed / 0.65)
      const impactFlash = round > 0 && elapsed < 0.72 ? Math.max(0, 1 - elapsed / 0.72) : 0
      const pulse = reducedMotion ? 0.5 : (Math.sin(now * 0.004) + 1) * 0.5

      // Deep cyber-arena backdrop
      const bg = ctx.createRadialGradient(cssW * 0.5, cssH * 0.45, 10, cssW * 0.5, cssH * 0.5, cssW * 0.68)
      if (outcome === 'win') {
        bg.addColorStop(0, 'rgba(0, 231, 1, 0.22)')
        bg.addColorStop(0.55, '#091722')
        bg.addColorStop(1, '#050a12')
      } else if (outcome === 'lose') {
        bg.addColorStop(0, 'rgba(244, 63, 94, 0.22)')
        bg.addColorStop(0.55, '#190b16')
        bg.addColorStop(1, '#060912')
      } else if (outcome === 'tie') {
        bg.addColorStop(0, 'rgba(251, 191, 36, 0.22)')
        bg.addColorStop(0.55, '#151420')
        bg.addColorStop(1, '#060a12')
      } else {
        bg.addColorStop(0, 'rgba(34, 211, 238, 0.14)')
        bg.addColorStop(0.55, '#09131f')
        bg.addColorStop(1, '#040810')
      }
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, cssW, cssH)

      // Perspective cyber floor grid
      const horizonY = cssH * 0.66
      ctx.save()
      ctx.strokeStyle =
        outcome === 'win'
          ? 'rgba(0,231,1,0.16)'
          : outcome === 'lose'
            ? 'rgba(244,63,94,0.16)'
            : 'rgba(34,211,238,0.14)'
      ctx.lineWidth = 1
      for (let row = 0; row <= 4; row += 1) {
        const y = horizonY + ((cssH - horizonY) * (row * row)) / 16
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(cssW, y)
        ctx.stroke()
      }
      for (let col = -5; col <= 5; col += 1) {
        const topX = cssW * 0.5 + col * (cssW * 0.055)
        const botX = cssW * 0.5 + col * (cssW * 0.15)
        ctx.beginPath()
        ctx.moveTo(topX, horizonY)
        ctx.lineTo(botX, cssH)
        ctx.stroke()
      }
      ctx.restore()

      const leftBaseX = cssW * 0.22
      const rightBaseX = cssW * 0.78
      const centerY = cssH * 0.48
      const crestRadius = Math.min(44, Math.max(29, cssW * 0.072))

      // Lunge spring offset during clash
      const lungeOffset =
        round > 0 && !reducedMotion
          ? Math.sin(clashProgress * Math.PI) * Math.min(24, cssW * 0.045)
          : 0

      const leftX = leftBaseX + lungeOffset
      const rightX = rightBaseX - lungeOffset

      // Clash energy beam connecting left & right crests
      const beamColorLeft = outcome === 'win' ? '#00e701' : '#34d399'
      const beamColorRight = outcome === 'lose' ? '#fb7185' : '#fbbf24'
      const beamGrad = ctx.createLinearGradient(leftX, centerY, rightX, centerY)
      beamGrad.addColorStop(0, beamColorLeft)
      beamGrad.addColorStop(0.5, outcome === 'tie' ? '#fef08a' : '#ffffff')
      beamGrad.addColorStop(1, beamColorRight)

      ctx.save()
      ctx.strokeStyle = beamGrad
      ctx.lineWidth = 2.5 + impactFlash * 7
      ctx.globalAlpha = 0.35 + impactFlash * 0.65
      ctx.shadowColor = outcome === 'lose' ? '#f43f5e' : outcome === 'win' ? '#00e701' : '#fbbf24'
      ctx.shadowBlur = 16 + impactFlash * 18
      ctx.beginPath()
      ctx.moveTo(leftX + crestRadius * 0.85, centerY)
      // Jagged plasma energy bolt along clash beam
      const segments = 10
      for (let s = 1; s < segments; s += 1) {
        const t = s / segments
        const bx = leftX + crestRadius * 0.85 + (rightX - leftX - crestRadius * 1.7) * t
        const amp = (impactFlash * 10 + 2.5) * Math.sin(t * Math.PI)
        const by = centerY + Math.sin(now * 0.025 + s * 2.1 + round) * amp
        ctx.lineTo(bx, by)
      }
      ctx.lineTo(rightX - crestRadius * 0.85, centerY)
      ctx.stroke()
      ctx.restore()

      // Center Clash Shockwave Rings & Deterministic Sparks
      const shockColor =
        outcome === 'win' ? '#00e701' : outcome === 'lose' ? '#f43f5e' : '#fbbf24'
      if (impactFlash > 0 && !reducedMotion) {
        ctx.save()
        const ringR = 14 + (1 - impactFlash) * Math.min(96, cssW * 0.16)
        ctx.strokeStyle = shockColor
        ctx.globalAlpha = impactFlash * 0.85
        ctx.lineWidth = 3.2 * impactFlash + 1
        ctx.beginPath()
        ctx.arc(cssW * 0.5, centerY, ringR, 0, Math.PI * 2)
        ctx.stroke()

        ctx.strokeStyle = '#fef08a'
        ctx.globalAlpha = impactFlash * 0.55
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.arc(cssW * 0.5, centerY, ringR * 0.68, 0, Math.PI * 2)
        ctx.stroke()

        // 12 deterministic radial clash sparks
        for (let i = 0; i < 12; i += 1) {
          const angle = ((i * 30 + round * 19) * Math.PI) / 180
          const dist = 16 + (1 - impactFlash) * (46 + (i % 3) * 18)
          const sx = cssW * 0.5 + Math.cos(angle) * dist
          const sy = centerY + Math.sin(angle) * dist
          ctx.fillStyle = i % 2 === 0 ? '#fef08a' : shockColor
          ctx.globalAlpha = impactFlash
          ctx.beginPath()
          ctx.arc(sx, sy, 2.2 + (i % 2), 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }

      // Draw Left (Player) & Right (Rival) Metallic Energy Crests
      drawMetallicCrest(
        ctx,
        playerChoice,
        leftX,
        centerY,
        crestRadius,
        outcome === 'win' ? '#00e701' : '#34d399',
        outcome === 'win',
        pulse,
      )
      drawMetallicCrest(
        ctx,
        rivalChoice,
        rightX,
        centerY,
        crestRadius,
        outcome === 'lose' ? '#f43f5e' : '#fbbf24',
        outcome === 'lose',
        pulse,
      )

      // Center VS Energy Core Medallion
      const coreR = Math.min(26, Math.max(20, cssW * 0.042))
      ctx.save()
      const coreGlow = ctx.createRadialGradient(cssW * 0.5, centerY, 2, cssW * 0.5, centerY, coreR * 1.9)
      coreGlow.addColorStop(0, `${shockColor}70`)
      coreGlow.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = coreGlow
      ctx.beginPath()
      ctx.arc(cssW * 0.5, centerY, coreR * 1.9, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#070e18'
      ctx.strokeStyle = outcome === 'idle' ? 'rgba(251,191,36,0.55)' : shockColor
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.arc(cssW * 0.5, centerY, coreR, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#fef08a'
      ctx.font = `900 ${Math.round(coreR * 0.72)}px Inter, system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('VS', cssW * 0.5, centerY + 1)
      ctx.restore()

      // Side Labels below crests
      ctx.save()
      ctx.textAlign = 'center'
      ctx.font = '800 10px Inter, system-ui, sans-serif'
      ctx.fillStyle = outcome === 'win' ? '#86efac' : '#94a3b8'
      ctx.fillText('YOUR SIGN', leftBaseX, centerY + crestRadius + 18)
      ctx.fillStyle = outcome === 'lose' ? '#fda4af' : '#94a3b8'
      ctx.fillText('HOUSE RIVAL', rightBaseX, centerY + crestRadius + 18)

      ctx.font = '900 13px Inter, system-ui, sans-serif'
      ctx.fillStyle = '#ffffff'
      ctx.fillText(CHOICE_META[playerChoice].label.toUpperCase(), leftBaseX, centerY + crestRadius + 34)
      ctx.fillText(CHOICE_META[rivalChoice].label.toUpperCase(), rightBaseX, centerY + crestRadius + 34)
      ctx.restore()

      ctx.restore()

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(render)
      }
    }

    rafId = window.requestAnimationFrame(render)
    return () => window.cancelAnimationFrame(rafId)
  }, [outcome, playerChoice, reducedMotion, rivalChoice, round])

  return (
    <canvas
      ref={canvasRef}
      aria-label={`Cyber-Clash arena: Your ${CHOICE_META[playerChoice].label} versus Rival ${CHOICE_META[rivalChoice].label}`}
      className="block h-[218px] w-full sm:h-[246px]"
    />
  )
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-rps') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function RpsGame() {
  const [choice, setChoice] = useState<Choice>('rock')
  const [opponent, setOpponent] = useState<Choice>('scissors')
  const [dockStake, setDockStake] = useState(10)
  const [round, setRound] = useState(0)
  const [streak, setStreak] = useState(0)
  const [outcome, setOutcome] = useState<Outcome>('idle')
  const [lastPayout, setLastPayout] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])
  const lastStakeRef = useRef(10)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)

  const multiplier = useMemo(
    () => oddsPayoutMultiplier(Math.min(8, Number((1.8 + streak * 0.35).toFixed(2))), 0.98, oddsMode),
    [oddsMode, streak],
  )

  const onPlay = useCallback(
    (stake: number): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, GAME)) return null
      setBigWin(null)
      lastStakeRef.current = stake
      setDockStake(stake)
      playSound('duel', { volumeScale: 0.65 })
      triggerHaptic('spinKick')
      const winThreshold = oddsWinChance(1 / 3, oddsMode)
      const tieThreshold = Math.min(0.95, winThreshold + 1 / 3)
      const roll = nextFloat('rps:opponent')
      const losingEnemy = BEATS[choice]
      const winningEnemy = CHOICES.find((c) => BEATS[c] === choice) ?? 'rock'
      const enemy: Choice = roll < winThreshold ? losingEnemy : roll < tieThreshold ? choice : winningEnemy
      const nextRound = round + 1
      setOpponent(enemy)
      setRound(nextRound)

      const won = BEATS[choice] === enemy
      const tied = choice === enemy
      const nextOutcome: Outcome = won ? 'win' : tied ? 'tie' : 'lose'
      const payout = Math.round(((won ? stake * multiplier : tied ? stake * 0.25 : 0) + Number.EPSILON) * 100) / 100
      const net = Math.round((payout - stake + Number.EPSILON) * 100) / 100

      if (payout > 0) {
        creditReturn(payout, GAME, { choice, opponent: enemy, streak: won ? streak + 1 : streak })
      }

      const nextStreak = won ? streak + 1 : 0
      setStreak(nextStreak)
      setOutcome(nextOutcome)
      setLastPayout(payout)
      if (won && multiplier >= getBigWinThreshold('rps')) {
        setBigWin({ amount: payout, multiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else {
        playSound(won ? 'win' : tied ? 'click' : 'lose')
        triggerHaptic(won ? 'win' : tied ? 'tap' : 'mineBoom')
      }

      const result: BetResult = {
        id: `rps-${Date.now()}-${nextRound}`,
        game: GAME,
        stake,
        payout,
        net,
        multiplier: payout ? payout / stake : 0,
        won,
        createdAt: Date.now(),
        meta: { choice, opponent: enemy, tied },
      }
      setResults((items) => [result, ...items].slice(0, 8))
      return { profit: net, won }
    },
    [choice, creditReturn, multiplier, oddsMode, placeStake, round, streak],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return onPlay(stake) ?? { profit: 0, won: false }
  }, [onPlay])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake(lastStakeRef.current))
  }, true)

  const outcomeBanner =
    outcome === 'win'
      ? `VICTORY · ${CHOICE_META[choice].beatsLabel.toUpperCase()} · +${lastPayout.toFixed(2)} CR`
      : outcome === 'tie'
        ? `MIRRORED SIGN · 0.25x REFUND (+${lastPayout.toFixed(2)} CR)`
        : outcome === 'lose'
          ? `RIVAL TAKES ROUND · ${CHOICE_META[opponent].beatsLabel.toUpperCase()}`
          : 'SELECT YOUR SIGN & LAUNCH THE DUEL'

  const bannerTone =
    outcome === 'win'
      ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
      : outcome === 'tie'
        ? 'border-gold-400/45 bg-gold-500/15 text-gold-200'
        : outcome === 'lose'
          ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
          : 'border-white/10 bg-white/5 text-slate-300'

  return (
    <GameWorkspace
      game={GAME}
      onPlay={(stake) => onPlay(stake)}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={multiplier}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Your Sign</span>
          <div className="grid grid-cols-3 gap-1.5">
            {CHOICES.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setChoice(item)
                  playSound('click')
                  triggerHaptic('tap')
                }}
                className={`rounded-lg border py-2 text-xs font-extrabold capitalize transition ${
                  choice === item
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {CHOICE_META[item].label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {/* Neon Cyber-Duel RPS Cabinet */}
      <div className="relative mx-auto flex w-full max-w-3xl flex-col gap-4 overflow-x-clip rounded-3xl border-2 border-emerald-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(0,231,1,0.16)_0%,rgba(9,17,26,0.97)_48%,rgba(5,9,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(74,222,128,0.24)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-emerald-400 via-amber-300 to-rose-500"
        />

        {/* Outcome Banner + Recent Outcomes Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-500/12 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-emerald-200">
              <Sparkles className="h-3 w-3 text-emerald-300" />
              Cyber Duel
            </span>
            <motion.div
              key={`rps-banner-${round}`}
              initial={round > 0 && !reducedMotion ? { scale: 0.92 } : false}
              animate={{ scale: 1 }}
              className={`inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-extrabold tracking-wide ${bannerTone}`}
            >
              {outcome === 'win' ? (
                <Trophy className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              ) : outcome === 'tie' ? (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold)]" />
              ) : (
                <Swords className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">{outcomeBanner}</span>
            </motion.div>
          </div>

          <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Animated HTML5 Canvas Neon Cyber-Clash Arena */}
        <motion.div
          key={`rps-arena-pulse-${round}`}
          animate={
            round > 0 && !reducedMotion
              ? outcome === 'win'
                ? { scale: [1, 1.015, 1] }
                : outcome === 'lose'
                  ? { x: [0, -5, 5, -2, 0] }
                  : { scale: 1 }
              : { scale: 1, x: 0 }
          }
          transition={{ duration: 0.34 }}
          className={`relative overflow-hidden rounded-2xl border bg-[#060c15] shadow-xl transition-colors ${
            outcome === 'win'
              ? 'border-[#00e701]/70 shadow-[0_0_32px_rgba(0,231,1,0.28)]'
              : outcome === 'lose'
                ? 'border-rose-500/55 shadow-[0_0_28px_rgba(237,65,99,0.25)]'
                : outcome === 'tie'
                  ? 'border-amber-400/55 shadow-[0_0_24px_rgba(251,191,36,0.22)]'
                  : 'border-white/12'
          }`}
        >
          <CyberClashCanvas
            playerChoice={choice}
            rivalChoice={opponent}
            outcome={outcome}
            round={round}
            reducedMotion={reducedMotion}
          />
          <div className="pointer-events-none absolute inset-x-0 top-2.5 flex items-center justify-between px-3.5 text-[10px] font-black uppercase tracking-[0.18em]">
            <span
              className={`rounded-full border px-2.5 py-0.5 backdrop-blur-sm ${
                outcome === 'win'
                  ? 'border-[#00e701]/70 bg-[#00e701]/20 text-[#86efac]'
                  : 'border-white/12 bg-black/50 text-slate-300'
              }`}
            >
              {outcome === 'win' ? 'VICTOR AURA' : 'CHALLENGER'}
            </span>
            <span className="rounded-full border border-white/12 bg-black/55 px-2.5 py-0.5 text-amber-200/85">
              1/3 Fair Clash
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 backdrop-blur-sm ${
                outcome === 'lose'
                  ? 'border-rose-400/70 bg-rose-500/20 text-rose-200'
                  : 'border-white/12 bg-black/50 text-slate-300'
              }`}
            >
              {outcome === 'lose' ? 'RIVAL SURGE' : 'HOUSE AI'}
            </span>
          </div>
        </motion.div>

        {/* Sign Selector Metallic Emblem Medallions */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          {CHOICES.map((item) => {
            const active = choice === item
            const meta = CHOICE_META[item]
            return (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setChoice(item)
                  playSound('click')
                  triggerHaptic('tap')
                }}
                className={`group flex flex-col items-center rounded-2xl border p-2.5 text-center transition sm:p-3.5 ${
                  active
                    ? `bg-gradient-to-b ${meta.accent} shadow-[0_0_22px_rgba(0,231,1,0.18)]`
                    : 'border-[var(--border)] bg-black/35 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                <div
                  className={`relative flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border-2 transition group-hover:scale-105 sm:h-12 sm:w-12 ${
                    active
                      ? 'border-current bg-[radial-gradient(circle_at_30%_25%,rgba(255,255,255,0.22),rgba(5,10,18,0.92)_72%)] shadow-[0_0_16px_currentColor]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  <SignEmblem choice={item} className="relative z-10 h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <span className="mt-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-primary)] sm:mt-2 sm:text-xs sm:tracking-[0.16em]">
                  {meta.label}
                </span>
                <span className="mt-0.5 hidden text-[10px] text-[var(--text-muted)] sm:block">{meta.beatsLabel}</span>
              </button>
            )
          })}
        </div>

        {/* Streak Multiplier Meter */}
        <div className="rounded-2xl border border-white/10 bg-black/35 p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-[var(--accent-gold)]" />
              <span className="font-bold text-[var(--text-primary)]">Streak Multiplier</span>
              <span className="rounded-full bg-[var(--accent-primary)]/15 px-2 py-0.5 text-[11px] font-bold text-[var(--accent-primary)] tabular-nums">
                {streak} Streak
              </span>
            </div>
            <span className="text-lg font-black text-[var(--accent-gold)] tabular-nums">
              {multiplier.toFixed(2)}× <span className="text-xs font-normal text-[var(--text-muted)]">/ 8.00×</span>
            </span>
          </div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--bg-canvas)]">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[var(--accent-primary)] to-[var(--accent-gold)]"
              initial={false}
              animate={{ width: `${Math.min(100, (multiplier / 8) * 100)}%` }}
              transition={{ type: 'spring', stiffness: 200, damping: 24 }}
            />
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Rock | Paper | Scissors + Duel CTA */}
      <div
        data-mobile-thumb-bar="rps-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1.5">
          {CHOICES.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setChoice(item)
                playSound('click')
                triggerHaptic('tap')
              }}
              className={`min-h-[36px] rounded-xl border px-2 py-1 text-[11px] font-black capitalize transition active:scale-[0.97] ${
                choice === item
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {CHOICE_META[item].label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => onPlay(dockStake)}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <Swords className="h-4 w-4 shrink-0" />
          <span className="truncate">
            Duel {CHOICE_META[choice].label} ({multiplier.toFixed(2)}×) · {formatCredits(dockStake)}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="rps"
        gameTitle="Rock Paper Scissors"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
