import { useCallback, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles, Eye, Layers, Zap } from 'lucide-react'
import confetti from 'canvas-confetti'
import { GameWorkspace } from '../../ui'
import { nextFloat, nextInt, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

type PackKind = 'common' | 'rare' | 'mythic'
type CardRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'mythic'

interface FoilCard {
  id: string
  name: string
  rarity: CardRarity
  multiplier: number
  revealed: boolean
}

const PACK_CONFIG: Record<
  PackKind,
  {
    title: string
    subtitle: string
    image: string
    expectedMult: number
    accent: string
    gradient: string
    pool: Record<CardRarity, string[]>
  }
> = {
  common: {
    title: 'Chrome Foil Pack',
    subtitle: 'Balanced 5-card holo booster',
    image: '/assets/games/packs/pack-common.webp',
    expectedMult: 1.5,
    accent: '#38bdf8',
    gradient: 'from-sky-500/25 via-slate-900 to-cyan-500/20',
    pool: {
      common: ['Field Sticker', 'Alloy Charm', 'Vector Emblem', 'Tactical Patch'],
      rare: ['Holo Badge', 'Prism Pin', 'Cobalt Foil', 'Circuit Tag'],
      epic: ['Neon Crest', 'Cyber Sigil', 'Pulse Holo'],
      legendary: ['Golden Foil Agent', 'Crown Holo'],
      mythic: ['Prismatic Champion'],
    },
  },
  rare: {
    title: 'Spectrum Holo Pack',
    subtitle: 'High-volatility 5-card collector pack',
    image: '/assets/games/packs/pack-rare.webp',
    expectedMult: 2.2,
    accent: '#a855f7',
    gradient: 'from-purple-500/30 via-slate-900 to-fuchsia-500/25',
    pool: {
      common: ['Quartz Token', 'Dusk Sticker', 'Vapor Patch'],
      rare: ['Rare Agent Card', 'Glove Relic', 'Plasma Foil'],
      epic: ['Ultraviolet Crest', 'Starlight Holo', 'Spectral Finisher'],
      legendary: ['Obsidian Sovereign', 'Solaris Relic'],
      mythic: ['Mythic Astral Crown'],
    },
  },
  mythic: {
    title: 'Apex Mythic Pack',
    subtitle: 'Ultra-rare gold & mythic vault foil',
    image: '/assets/games/packs/pack-mythic.webp',
    expectedMult: 3.5,
    accent: '#ffce00',
    gradient: 'from-amber-400/30 via-slate-900 to-rose-500/25',
    pool: {
      common: ['Gilded Token', 'Ember Patch', 'Vault Seal'],
      rare: ['Gold Souvenir', 'Royal Emblem', 'Aegis Foil'],
      epic: ['Imperial Blade', 'Dragon Crest', 'Phoenix Foil'],
      legendary: ['Champion Sovereign', 'Dragon Lore Foil'],
      mythic: ['★ Mythic Apex Relic'],
    },
  },
}

const RARITY_META: Record<
  CardRarity,
  { label: string; color: string; border: string; bg: string; mult: number; weight: number }
> = {
  common: { label: 'Common', color: '#94a3b8', border: 'border-slate-400/45', bg: 'from-slate-800/95 to-slate-950', mult: 0.12, weight: 52 },
  rare: { label: 'Rare', color: '#38bdf8', border: 'border-sky-400/60', bg: 'from-sky-900/90 to-slate-950', mult: 0.28, weight: 28 },
  epic: { label: 'Epic', color: '#a855f7', border: 'border-purple-400/70', bg: 'from-purple-900/90 to-slate-950', mult: 0.62, weight: 13 },
  legendary: { label: 'Legendary', color: '#ffce00', border: 'border-amber-300/80', bg: 'from-amber-900/85 to-slate-950', mult: 1.55, weight: 5.5 },
  mythic: { label: 'Mythic', color: '#fb7185', border: 'border-rose-400/90', bg: 'from-rose-900/90 to-slate-950', mult: 4.5, weight: 1.5 },
}

const RARITY_KEYS: CardRarity[] = ['common', 'rare', 'epic', 'legendary', 'mythic']

function drawCardRarity(kind: PackKind, index: number): CardRarity {
  const boost = kind === 'mythic' ? 1.35 : kind === 'rare' ? 1.15 : 1
  const weights = RARITY_KEYS.map((r) => (r === 'common' ? RARITY_META[r].weight / boost : RARITY_META[r].weight * boost))
  const total = weights.reduce((sum, w) => sum + w, 0)
  let cursor = nextFloat(`packs:${kind}:rarity:${index}:${Date.now()}`) * total
  for (let i = 0; i < RARITY_KEYS.length; i++) {
    cursor -= weights[i]
    if (cursor <= 0) return RARITY_KEYS[i]
  }
  return 'common'
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-packs') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function PacksGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)

  const [kind, setKind] = useState<PackKind>('rare')
  const [phase, setPhase] = useState<'sealed' | 'tearing' | 'fanning' | 'complete'>('sealed')
  const [cards, setCards] = useState<FoilCard[]>([])
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])

  const lastStakeRef = useRef(10)
  const settledRef = useRef(false)
  const pack = PACK_CONFIG[kind]

  const finalizePack = useCallback(
    (finalCards: FoilCard[], stakeAmount: number) => {
      if (settledRef.current) return { profit: 0, won: false }
      settledRef.current = true
      const totalMult = round2(finalCards.reduce((sum, c) => sum + c.multiplier, 0))
      const payout = round2(stakeAmount * totalMult)
      const net = round2(payout - stakeAmount)
      const won = payout >= stakeAmount
      if (payout > 0) {
        creditReturn(payout, 'packs', { pack: kind, totalMult, cards: finalCards.map((c) => c.rarity) })
      }
      const hasHigh = finalCards.some((c) => c.rarity === 'legendary' || c.rarity === 'mythic')
      playSound(hasHigh || totalMult >= 2.5 ? 'bigwin' : won ? 'win' : 'drop')
      if (hasHigh || totalMult >= 2) {
        confetti({ particleCount: 95, spread: 75, origin: { y: 0.56 } })
      }
      const receipt = nextRoll('packs')
      const result: BetResult = {
        id: `pack-${Date.now()}-${receipt.nonce}`,
        game: 'packs',
        stake: stakeAmount,
        payout,
        net,
        multiplier: totalMult,
        won,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { pack: kind, cards: finalCards.map((c) => `${c.name} (${c.rarity})`) },
      }
      setResults((prev) => [result, ...prev].slice(0, 10))
      setPhase('complete')
      return { profit: net, won }
    },
    [creditReturn, kind],
  )

  const openPack = useCallback(
    (stake: number, instantReveal: boolean): { profit: number; won: boolean } | null => {
      if (phase === 'tearing') return null
      if (!placeStake(stake, 'packs')) return null
      lastStakeRef.current = stake
      settledRef.current = false
      setRoundStake(stake)

      const generated: FoilCard[] = Array.from({ length: 5 }, (_, idx) => {
        const rarity = drawCardRarity(kind, idx)
        const names = PACK_CONFIG[kind].pool[rarity]
        const name = names[nextInt(`packs:name:${idx}:${Date.now()}`, names.length)]
        return {
          id: `card-${Date.now()}-${idx}`,
          name,
          rarity,
          multiplier: RARITY_META[rarity].mult,
          revealed: instantReveal,
        }
      })

      playSound('spin')

      if (instantReveal) {
        setCards(generated)
        return finalizePack(generated, stake)
      }

      setCards(generated)
      setPhase('tearing')
      window.setTimeout(() => {
        setPhase('fanning')
        playSound('deal')
      }, 360)
      return { profit: 0, won: false }
    },
    [finalizePack, kind, phase, placeStake],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      openPack(stake, turboMode)
    },
    [openPack, turboMode],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    const outcome = openPack(stake, true)
    return outcome ?? { profit: 0, won: false }
  }, [openPack])

  const revealCard = (index: number) => {
    if (phase !== 'fanning') return
    setCards((prev) => {
      if (prev[index]?.revealed) return prev
      const next = prev.map((c, i) => (i === index ? { ...c, revealed: true } : c))
      const flipped = next[index]
      playSound(flipped.rarity === 'mythic' || flipped.rarity === 'legendary' ? 'bigwin' : 'flip')
      if (flipped.rarity === 'mythic' || flipped.rarity === 'legendary') {
        confetti({ particleCount: 45, spread: 55, origin: { y: 0.6 } })
      }
      if (next.every((c) => c.revealed)) {
        window.setTimeout(() => finalizePack(next, roundStake), 140)
      }
      return next
    })
  }

  const revealAll = () => {
    if (phase !== 'fanning') return
    const allRevealed = cards.map((c) => ({ ...c, revealed: true }))
    setCards(allRevealed)
    finalizePack(allRevealed, roundStake)
  }

  const revealedSumMult = useMemo(
    () => round2(cards.filter((c) => c.revealed).reduce((sum, c) => sum + c.multiplier, 0)),
    [cards],
  )
  const revealedCount = cards.filter((c) => c.revealed).length
  const isRoundBusy = phase === 'tearing' || phase === 'fanning'

  return (
    <GameWorkspace
      game="packs"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={isRoundBusy}
      expectedMultiplier={pack.expectedMult}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Booster Edition</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(Object.keys(PACK_CONFIG) as PackKind[]).map((item) => (
              <button
                key={item}
                type="button"
                disabled={isRoundBusy}
                onClick={() => {
                  playSound('click')
                  setKind(item)
                  setPhase('sealed')
                  setCards([])
                }}
                className={`rounded-lg border py-2 text-xs font-extrabold capitalize transition ${
                  kind === item
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                } disabled:opacity-40`}
              >
                {item}
              </button>
            ))}
          </div>
          <p className="text-[10px] text-[var(--text-muted)]">
            Each booster fans out 5 shimmering holo cards. Flip individually or tap Reveal All.
          </p>
        </div>
      }
    >
      <div className="mx-auto max-w-4xl space-y-5">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-4 py-3">
          <div>
            <p className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.22em] text-[var(--accent-gold)]">
              <Layers className="h-3.5 w-3.5" /> Holographic Foil Booster
            </p>
            <h2 className="mt-0.5 text-xl font-black text-white">{pack.title}</h2>
          </div>

          <div className="flex items-center gap-2">
            {phase === 'fanning' && (
              <button
                type="button"
                onClick={revealAll}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-black text-[var(--accent-primary-ink)] shadow-[0_6px_18px_rgba(0,231,1,0.28)] transition hover:brightness-110"
              >
                <Eye className="h-3.5 w-3.5" />
                Reveal All ({5 - revealedCount} left)
              </button>
            )}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-1.5 text-right">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Pack Total
              </span>
              <span className="text-base font-black text-[var(--accent-primary)] tabular-nums">
                {formatMultiplier(revealedSumMult)}
              </span>
            </div>
          </div>
        </div>

        {/* Main Interactive Booster / 5-Card Fan Stage */}
        <div
          className={`relative min-h-[340px] overflow-hidden rounded-3xl border border-[var(--border)] bg-gradient-to-br ${pack.gradient} p-5 shadow-2xl`}
        >
          {/* Ambient Holographic Shimmer */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_15%,rgba(255,255,255,0.09),transparent_55%)]"
          />

          <AnimatePresence mode="wait">
            {(phase === 'sealed' || phase === 'tearing') && (
              <motion.div
                key="sealed-pack"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={
                  phase === 'tearing'
                    ? { scale: [1, 1.09, 0.96, 1.15], rotate: [0, -3, 4, 0], opacity: [1, 1, 0.7, 0] }
                    : { opacity: 1, scale: 1 }
                }
                exit={{ opacity: 0, scale: 1.15 }}
                transition={{ duration: 0.35 }}
                className="relative z-10 flex min-h-[300px] flex-col items-center justify-center text-center"
              >
                <div className="relative">
                  <motion.div
                    animate={{ y: [0, -8, 0] }}
                    transition={{ repeat: Infinity, duration: 2.8, ease: 'easeInOut' }}
                    className="relative flex h-56 w-44 flex-col items-center justify-between overflow-hidden rounded-2xl border-2 p-4 shadow-[0_20px_50px_rgba(0,0,0,0.55)]"
                    style={{
                      borderColor: pack.accent,
                      background: `linear-gradient(145deg, rgba(255,255,255,0.14), rgba(15,23,42,0.92) 45%, ${pack.accent}33 100%)`,
                    }}
                  >
                    {/* Foil Tear Strip */}
                    <div className="flex w-full items-center justify-between border-b border-dashed border-white/30 pb-1.5 text-[9px] font-black uppercase tracking-[0.2em] text-white/80">
                      <span>TEAR HERE</span>
                      <Zap className="h-3 w-3 text-[var(--accent-gold)]" />
                    </div>
                    <img
                      src={pack.image}
                      alt={pack.title}
                      className="h-28 w-28 object-contain drop-shadow-[0_10px_22px_rgba(0,0,0,0.6)]"
                      draggable={false}
                    />
                    <div className="w-full rounded-lg bg-black/45 px-2 py-1">
                      <p className="text-[10px] font-black uppercase tracking-wider text-white">{pack.title}</p>
                      <p className="text-[9px] text-white/70">5 Holo Cards Inside</p>
                    </div>
                  </motion.div>
                </div>

                <p className="mt-5 text-sm font-bold text-white">
                  {phase === 'tearing' ? 'Tearing open holographic foil seal…' : 'Place Practice Stake to tear open 5 holo cards'}
                </p>
              </motion.div>
            )}

            {(phase === 'fanning' || phase === 'complete') && (
              <motion.div
                key="fanned-cards"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="relative z-10 flex min-h-[300px] flex-col items-center justify-center gap-5"
              >
                <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-5">
                  {cards.map((card, idx) => {
                    const meta = RARITY_META[card.rarity]
                    const fanAngle = (idx - 2) * 2.5
                    return (
                      <motion.button
                        key={card.id}
                        type="button"
                        onClick={() => revealCard(idx)}
                        initial={turboMode ? { opacity: 1 } : { opacity: 0, y: 30, rotate: fanAngle * 2, scale: 0.85 }}
                        animate={{ opacity: 1, y: card.revealed ? -4 : 0, rotate: card.revealed ? 0 : fanAngle, scale: 1 }}
                        whileHover={!card.revealed ? { y: -10, scale: 1.04 } : undefined}
                        transition={{ type: 'spring', stiffness: 320, damping: 22, delay: turboMode ? 0 : idx * 0.055 }}
                        className="group relative aspect-[0.68] w-full [perspective:900px] focus:outline-none"
                        aria-label={card.revealed ? `${card.name} ${meta.label} ${card.multiplier}x` : `Flip card ${idx + 1}`}
                      >
                        <motion.div
                          animate={{ rotateY: card.revealed ? 0 : 180 }}
                          transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                          style={{ transformStyle: 'preserve-3d' }}
                          className="relative h-full w-full"
                        >
                          {/* FRONT: Revealed Rarity Holo Card */}
                          <div
                            style={{
                              backfaceVisibility: 'hidden',
                              boxShadow: card.revealed ? `0 0 26px ${meta.color}44` : undefined,
                            }}
                            className={`absolute inset-0 flex flex-col items-center justify-between overflow-hidden rounded-2xl border-2 ${meta.border} bg-gradient-to-b ${meta.bg} p-2.5 text-center`}
                          >
                            <span
                              className="rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-slate-950"
                              style={{ backgroundColor: meta.color }}
                            >
                              {meta.label}
                            </span>

                            <div className="relative my-auto flex flex-col items-center">
                              <Sparkles className="h-9 w-9 drop-shadow-lg" style={{ color: meta.color }} />
                              <p className="mt-2 line-clamp-2 text-xs font-extrabold leading-tight text-white">
                                {card.name}
                              </p>
                            </div>

                            <div className="w-full rounded-lg bg-black/50 py-1">
                              <p className="text-sm font-black tabular-nums" style={{ color: meta.color }}>
                                {card.multiplier.toFixed(2)}×
                              </p>
                              <p className="text-[10px] font-bold text-[var(--accent-primary)] tabular-nums">
                                {formatCredits(round2(roundStake * card.multiplier))}
                              </p>
                            </div>
                          </div>

                          {/* BACK: Shimmering Face-Down Foil Card */}
                          <div
                            style={{
                              backfaceVisibility: 'hidden',
                              transform: 'rotateY(180deg)',
                              borderColor: `${pack.accent}aa`,
                            }}
                            className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden rounded-2xl border-2 bg-[linear-gradient(135deg,#132232_0%,#0b141d_50%,#1b2d42_100%)] p-3 shadow-xl"
                          >
                            <div className="pointer-events-none absolute inset-1.5 rounded-xl border border-white/15" />
                            <Sparkles className="h-7 w-7 animate-pulse text-[var(--accent-gold)]" />
                            <span className="mt-2 text-[10px] font-black uppercase tracking-[0.2em] text-white/80">
                              Tap to Flip
                            </span>
                            <span className="mt-1 text-[9px] text-[var(--text-muted)]">Card #{idx + 1}</span>
                          </div>
                        </motion.div>
                      </motion.button>
                    )
                  })}
                </div>

                {phase === 'complete' && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-[var(--accent-primary)]/45 bg-[var(--bg-canvas)]/90 px-5 py-3 text-sm"
                  >
                    <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" />
                    <span className="font-bold text-white">
                      Pack Opened: <strong className="text-[var(--accent-primary)]">{formatMultiplier(revealedSumMult)}</strong>
                    </span>
                    <span className="font-black text-[var(--accent-gold)] tabular-nums">
                      +{formatCredits(round2(roundStake * revealedSumMult))}
                    </span>
                  </motion.div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Rarity Legend */}
        <div className="grid grid-cols-5 gap-1.5 text-center text-[10px]">
          {RARITY_KEYS.map((rk) => (
            <div
              key={rk}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1.5"
            >
              <span className="block font-extrabold uppercase" style={{ color: RARITY_META[rk].color }}>
                {RARITY_META[rk].label}
              </span>
              <span className="font-bold text-white tabular-nums">{RARITY_META[rk].mult.toFixed(2)}×</span>
            </div>
          ))}
        </div>
      </div>
    </GameWorkspace>
  )
}
