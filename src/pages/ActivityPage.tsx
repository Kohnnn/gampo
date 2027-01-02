import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Bookmark,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Flame,
  Play,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { classifyWinTier } from '../core/bigWinThresholds'
import { catalogBySlug } from '../core/catalog'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { getFairnessState } from '../core/rng'
import { useWalletStore, type FlexVaultHit } from '../core/walletStore'
import type { GameSlug, LedgerEntry } from '../core/types'
import { BigWinOverlay } from '../ui/BigWinOverlay'

type RoundFilter = 'all' | 'wins' | 'high-mult' | 'grants'

interface LedgerRoundRow {
  id: string
  kind: 'round' | 'grant' | 'other'
  createdAt: number
  gameSlug?: GameSlug
  gameTitle: string
  gameRoute?: string
  stakeGc: number
  returnGc: number
  netGc: number
  multiplier: number
  balanceAfter: number
  nonce: number | null
  meta?: Record<string, unknown>
}

function buildRoundLedger(history: readonly LedgerEntry[]): LedgerRoundRow[] {
  const rows: LedgerRoundRow[] = []
  let pending: {
    id: string
    createdAt: number
    game?: GameSlug
    stakeGc: number
    balanceAfter: number
    meta?: Record<string, unknown>
  } | null = null
  let roundCounter = 0

  const flushPendingLoss = () => {
    if (!pending) return
    roundCounter += 1
    const meta = pending.game ? catalogBySlug[pending.game] : undefined
    const rawNonce = Number(pending.meta?.nonce)
    rows.push({
      id: pending.id,
      kind: 'round',
      createdAt: pending.createdAt,
      gameSlug: pending.game,
      gameTitle: meta?.title ?? pending.game ?? 'Practice Round',
      gameRoute: meta?.route,
      stakeGc: pending.stakeGc,
      returnGc: 0,
      netGc: round2(-pending.stakeGc),
      multiplier: 0,
      balanceAfter: pending.balanceAfter,
      nonce: Number.isFinite(rawNonce) && rawNonce > 0 ? Math.floor(rawNonce) : roundCounter,
      meta: pending.meta,
    })
    pending = null
  }

  for (const entry of history) {
    if (entry.kind === 'stake') {
      flushPendingLoss()
      pending = {
        id: entry.id,
        createdAt: entry.createdAt,
        game: entry.game,
        stakeGc: round2(Math.abs(entry.amount)),
        balanceAfter: entry.balanceAfter,
        meta: entry.meta,
      }
    } else if (entry.kind === 'return') {
      roundCounter += 1
      const slug = entry.game ?? pending?.game
      const stakeGc = pending?.stakeGc ?? 0
      const returnGc = round2(Math.max(0, entry.amount))
      const netGc = round2(returnGc - stakeGc)
      const metaMult = Number(entry.meta?.multiplier)
      const multiplier =
        Number.isFinite(metaMult) && metaMult > 0
          ? round2(metaMult)
          : stakeGc > 0
            ? round2(returnGc / stakeGc)
            : 0
      const rawNonce = Number(entry.meta?.nonce ?? pending?.meta?.nonce)
      const meta = slug ? catalogBySlug[slug] : undefined
      rows.push({
        id: entry.id,
        kind: 'round',
        createdAt: entry.createdAt,
        gameSlug: slug,
        gameTitle: meta?.title ?? slug ?? 'Practice Return',
        gameRoute: meta?.route,
        stakeGc,
        returnGc,
        netGc,
        multiplier,
        balanceAfter: entry.balanceAfter,
        nonce: Number.isFinite(rawNonce) && rawNonce > 0 ? Math.floor(rawNonce) : roundCounter,
        meta: entry.meta,
      })
      pending = null
    } else {
      flushPendingLoss()
      rows.push({
        id: entry.id,
        kind: entry.kind === 'practice-credit' ? 'grant' : 'other',
        createdAt: entry.createdAt,
        gameSlug: entry.game,
        gameTitle:
          entry.kind === 'practice-credit'
            ? entry.meta?.milestoneId
              ? 'Milestone Practice Grant'
              : 'Virtual Practice Grant'
            : entry.kind === 'reset'
              ? 'Balance Reset'
              : 'Ledger Adjustment',
        stakeGc: 0,
        returnGc: round2(Math.max(0, entry.amount)),
        netGc: round2(entry.amount),
        multiplier: 0,
        balanceAfter: entry.balanceAfter,
        nonce: null,
        meta: entry.meta,
      })
    }
  }
  flushPendingLoss()
  return rows.reverse()
}

type VaultDisplayMode = 'vault' | 'top-ledger'

interface DisplayFlexCard extends FlexVaultHit {
  source: 'vault' | 'ledger'
  gameRoute?: string
  coverUrl?: string
  accentHex: string
}

const MASKED_GC = '•••• GC'

export default function ActivityPage() {
  const history = useWalletStore((s) => s.history)
  const flexVaultHits = useWalletStore((s) => s.flexVaultHits)
  const saveHitToFlexVault = useWalletStore((s) => s.saveHitToFlexVault)
  const removeFlexVaultHit = useWalletStore((s) => s.removeFlexVaultHit)

  const [filter, setFilter] = useState<RoundFilter>('all')
  const [gameFilter, setGameFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [inspectedRow, setInspectedRow] = useState<LedgerRoundRow | null>(null)
  const [hideAmounts, setHideAmounts] = useState(false)
  const [vaultMode, setVaultMode] = useState<VaultDisplayMode>('vault')
  const [copiedCardId, setCopiedCardId] = useState<string | null>(null)
  const [replayHit, setReplayHit] = useState<DisplayFlexCard | null>(null)
  const [replaySeq, setReplaySeq] = useState(0)
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyResetRef.current) clearTimeout(copyResetRef.current)
    }
  }, [])

  const fairness = useMemo(() => getFairnessState(), [])
  const allRows = useMemo(() => buildRoundLedger(history), [history])

  const autoTopLedgerCards: DisplayFlexCard[] = useMemo(() => {
    const winningRows = allRows.filter(
      (row) => row.kind === 'round' && row.returnGc > 0 && row.multiplier > 0,
    )
    const sorted = [...winningRows].sort(
      (a, b) => b.multiplier - a.multiplier || b.returnGc - a.returnGc || b.createdAt - a.createdAt,
    )
    return sorted.slice(0, 6).map((row) => {
      const slug = row.gameSlug ?? 'arena'
      const catalogEntry = row.gameSlug ? catalogBySlug[row.gameSlug] : undefined
      const handDetail =
        typeof row.meta?.hand === 'string'
          ? row.meta.hand
          : typeof row.meta?.hitContext === 'string'
            ? row.meta.hitContext
            : row.meta?.freeSpin
              ? 'FREE SPINS FEATURE HIT'
              : row.multiplier >= 25
                ? 'MEGA LEDGER HIT'
                : 'TOP LEDGER WIN'
      const subdetail =
        typeof row.meta?.hitSubdetail === 'string'
          ? row.meta.hitSubdetail
          : row.nonce !== null
            ? `Provably-Fair Nonce #${row.nonce}`
            : undefined
      return {
        id: `ledger-hit-${row.id}`,
        game: slug,
        gameTitle: row.gameTitle,
        multiplier: row.multiplier,
        payoutGc: row.returnGc,
        stakeGc: row.stakeGc,
        hitContext: handDetail,
        hitSubdetail: subdetail,
        savedAt: row.createdAt,
        source: 'ledger',
        gameRoute: catalogEntry?.route ?? row.gameRoute,
        coverUrl: catalogEntry?.cover,
        accentHex: catalogEntry?.accent ?? '#00e701',
      }
    })
  }, [allRows])

  const savedVaultCards: DisplayFlexCard[] = useMemo(
    () =>
      flexVaultHits.map((hit) => {
        const slugStr = String(hit.game)
        const catalogEntry = catalogBySlug[slugStr]
        return {
          ...hit,
          source: 'vault',
          gameRoute: catalogEntry?.route,
          coverUrl: catalogEntry?.cover,
          accentHex: catalogEntry?.accent ?? '#f5c451',
        }
      }),
    [flexVaultHits],
  )

  const showingAutoSurfaced = savedVaultCards.length === 0 || vaultMode === 'top-ledger'
  const displayedFlexCards = showingAutoSurfaced ? autoTopLedgerCards : savedVaultCards

  const formatMaybeMaskedGc = (amount: number, withPlus = false) => {
    if (hideAmounts) return MASKED_GC
    return withPlus ? `+${formatCredits(amount)}` : formatCredits(amount)
  }

  const handleCopyFlexCard = (card: DisplayFlexCard) => {
    const contextPart = card.hitContext ? ` · ${card.hitContext}` : ''
    const amountPart = hideAmounts
      ? `Payout: ${MASKED_GC}`
      : `+${formatCredits(card.payoutGc)}${card.stakeGc > 0 ? ` (Stake ${formatCredits(card.stakeGc)})` : ''}`
    const summary = `✨ GamPo Hit Flex · ${card.gameTitle} · ${card.multiplier.toFixed(2)}×${contextPart} · ${amountPart} (Virtual Practice Credits)`
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(summary).catch(() => {})
    }
    playSound('click')
    setCopiedCardId(card.id)
    if (copyResetRef.current) clearTimeout(copyResetRef.current)
    copyResetRef.current = setTimeout(() => {
      setCopiedCardId(null)
      copyResetRef.current = null
    }, 1800)
  }

  const handleReplayCelebration = (card: DisplayFlexCard) => {
    playSound('win')
    setReplaySeq((n) => n + 1)
    setReplayHit(card)
  }

  const handlePinLedgerCard = (card: DisplayFlexCard) => {
    const saved = saveHitToFlexVault({
      id: card.id,
      game: card.game,
      gameTitle: card.gameTitle,
      multiplier: card.multiplier,
      payoutGc: card.payoutGc,
      stakeGc: card.stakeGc,
      hitContext: card.hitContext,
      hitSubdetail: card.hitSubdetail,
      mascotUrl: card.mascotUrl,
    })
    if (saved) {
      playSound('win', { step: 1 })
      setVaultMode('vault')
    }
  }

  const playedGames = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of allRows) {
      if (row.gameSlug) map.set(row.gameSlug, row.gameTitle)
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]))
  }, [allRows])

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allRows.filter((row) => {
      if (filter === 'wins' && !(row.kind === 'round' && row.returnGc > row.stakeGc && row.returnGc > 0)) {
        return false
      }
      if (filter === 'high-mult' && !(row.kind === 'round' && row.multiplier >= 3)) {
        return false
      }
      if (filter === 'grants' && row.kind !== 'grant') {
        return false
      }
      if (gameFilter !== 'all' && row.gameSlug !== gameFilter) {
        return false
      }
      if (q) {
        const hay = `${row.gameTitle} ${row.gameSlug ?? ''} ${row.nonce ?? ''} ${row.kind}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [allRows, filter, gameFilter, query])

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(filteredRows, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'gampo-provably-fair-ledger.json'
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      {/* Hit Replay & Flex Vault Showcase */}
      <section
        aria-label="Hit Flex Vault and Biggest Wins"
        className="relative overflow-hidden rounded-3xl border border-amber-300/35 bg-[radial-gradient(ellipse_at_top_left,rgba(245,196,81,0.18),transparent_52%),radial-gradient(ellipse_at_bottom_right,rgba(168,85,247,0.16),transparent_55%),var(--bg-panel)] p-5 shadow-[0_22px_56px_rgba(0,0,0,0.46)] sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-300/45 bg-amber-400/15 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">
              <Sparkles className="h-3.5 w-3.5" />
              Hit Replay &amp; Flex Vault
            </div>
            <h1 className="mt-2.5 text-2xl font-black tracking-tight text-white sm:text-3xl">
              ✨ Hit Flex Vault &amp; Biggest Wins
            </h1>
            <p className="mt-1.5 max-w-2xl text-xs leading-5 text-[var(--text-secondary)] sm:text-sm">
              Pin trophy hits from any Big Win celebration, mask GC amounts for clean multiplier
              flex screenshots, copy share cards, or replay full celebrations live on demand.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Privacy Balance-Mask Toggle */}
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setHideAmounts((prev) => !prev)
              }}
              aria-pressed={hideAmounts}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-black transition ${
                hideAmounts
                  ? 'border-[#00e701]/70 bg-[#00e701]/15 text-[#00e701] shadow-[0_0_18px_rgba(0,231,1,0.2)]'
                  : 'border-white/15 bg-[var(--bg-canvas)]/85 text-slate-200 hover:border-amber-300/50 hover:text-white'
              }`}
            >
              {hideAmounts ? (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  <span>Show Amounts</span>
                </>
              ) : (
                <>
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>👁 Hide Amounts</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Vault vs Top Ledger Tabs */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
          <div className="inline-flex items-center gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setVaultMode('vault')
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-black transition ${
                !showingAutoSurfaced
                  ? 'bg-amber-400/20 text-amber-100 ring-1 ring-amber-300/50'
                  : 'text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" />
              <span>Saved Vault</span>
              <span className="rounded-md bg-black/40 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                {savedVaultCards.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setVaultMode('top-ledger')
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-black transition ${
                showingAutoSurfaced
                  ? 'bg-violet-500/20 text-violet-100 ring-1 ring-violet-400/50'
                  : 'text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              <Trophy className="h-3.5 w-3.5" />
              <span>Top Ledger Wins</span>
              <span className="rounded-md bg-black/40 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                {autoTopLedgerCards.length}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-semibold text-[var(--text-muted)]">
            {savedVaultCards.length === 0 && autoTopLedgerCards.length > 0 && (
              <span className="rounded-full border border-violet-400/35 bg-violet-500/12 px-2.5 py-0.5 text-[10px] font-bold text-violet-200">
                Auto-surfaced from your ledger · Click Pin to save permanently
              </span>
            )}
            {hideAmounts && (
              <span className="rounded-full border border-[#00e701]/40 bg-[#00e701]/12 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                Amounts Masked · Multipliers Visible
              </span>
            )}
          </div>
        </div>

        {/* Trophy Cards Grid */}
        {displayedFlexCards.length > 0 ? (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {displayedFlexCards.map((card, index) => {
              const tierSpec = classifyWinTier(card.multiplier)
              const accent = tierSpec?.accentHex ?? card.accentHex
              const alreadySaved = flexVaultHits.some((item) => item.id === card.id)
              const isCopied = copiedCardId === card.id

              return (
                <article
                  key={card.id}
                  className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-white/12 bg-[var(--bg-canvas)]/92 shadow-xl transition hover:border-amber-300/50"
                  style={{
                    boxShadow:
                      index === 0
                        ? `0 0 28px ${accent}26, 0 14px 32px rgba(0,0,0,0.45)`
                        : undefined,
                  }}
                >
                  <div>
                    {/* Game Artwork Banner */}
                    <div className="relative h-28 w-full overflow-hidden bg-slate-950">
                      {card.coverUrl ? (
                        <img
                          src={card.coverUrl}
                          alt={card.gameTitle}
                          loading="lazy"
                          className="h-full w-full object-cover object-center transition duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <div
                          className="h-full w-full"
                          style={{
                            background: `radial-gradient(circle at 30% 25%, ${accent}55, #0b1120 75%)`,
                          }}
                        />
                      )}
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[var(--bg-canvas)] via-black/45 to-black/15" />

                      {/* Rank + Source Pill */}
                      <div className="absolute left-3 top-2.5 flex items-center gap-1.5">
                        <span className="rounded-full border border-amber-300/55 bg-black/75 px-2 py-0.5 font-mono text-[10px] font-black text-amber-200 backdrop-blur-md">
                          #{index + 1} FLEX
                        </span>
                        {tierSpec && (
                          <span
                            className="rounded-full border px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider backdrop-blur-md"
                            style={{
                              borderColor: `${tierSpec.accentHex}88`,
                              backgroundColor: 'rgba(8, 12, 24, 0.78)',
                              color: tierSpec.accentHex,
                            }}
                          >
                            {tierSpec.label}
                          </span>
                        )}
                      </div>

                      {/* Glowing Multiplier Badge (ALWAYS visible even when Hide Amounts is active!) */}
                      <div className="absolute right-3 top-2.5">
                        <span
                          data-testid="flex-card-multiplier"
                          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-xs font-black shadow-lg backdrop-blur-md tabular-nums"
                          style={{
                            borderColor: `${accent}cc`,
                            backgroundColor: 'rgba(6, 10, 22, 0.88)',
                            color: accent,
                            boxShadow: `0 0 14px ${accent}55`,
                          }}
                        >
                          <Flame className="h-3 w-3" />
                          {card.multiplier.toFixed(2)}×
                        </span>
                      </div>

                      {/* Game Title + Optional Heroine Portrait Mini-Badge */}
                      <div className="absolute bottom-2 left-3 right-3 flex items-end justify-between gap-2">
                        <div className="min-w-0">
                          {card.gameRoute ? (
                            <Link
                              to={card.gameRoute}
                              className="block truncate text-base font-black text-white drop-shadow transition hover:text-[#00e701]"
                            >
                              {card.gameTitle}
                            </Link>
                          ) : (
                            <h2 className="truncate text-base font-black text-white drop-shadow">
                              {card.gameTitle}
                            </h2>
                          )}
                          <p className="font-mono text-[10px] text-slate-300/90 tabular-nums">
                            {new Date(card.savedAt).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>

                        {card.mascotUrl && (
                          <img
                            src={card.mascotUrl}
                            alt=""
                            aria-hidden="true"
                            className="h-11 w-11 shrink-0 rounded-full border border-amber-300/60 bg-slate-950/90 object-contain p-0.5 shadow-lg"
                          />
                        )}
                      </div>
                    </div>

                    {/* Hit Context + Payout Figures */}
                    <div className="space-y-2.5 p-4 pb-3">
                      {(card.hitContext || card.hitSubdetail) && (
                        <div className="rounded-xl border border-white/10 bg-black/30 px-3 py-2">
                          {card.hitContext && (
                            <p
                              className="truncate text-[10.5px] font-black uppercase tracking-wider"
                              style={{ color: accent }}
                            >
                              {card.hitContext}
                            </p>
                          )}
                          {card.hitSubdetail && (
                            <p className="mt-0.5 truncate text-[10.5px] text-slate-300/85 tabular-nums">
                              {card.hitSubdetail}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="flex items-end justify-between gap-2">
                        <div>
                          <span className="block text-[9.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            Payout (Practice GC)
                          </span>
                          <strong
                            data-testid="flex-card-payout"
                            className="font-mono text-lg font-black text-[#00e701] tabular-nums"
                          >
                            {formatMaybeMaskedGc(card.payoutGc, true)}
                          </strong>
                        </div>
                        <div className="text-right">
                          <span className="block text-[9.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            Stake
                          </span>
                          <span className="font-mono text-xs font-bold text-slate-300 tabular-nums">
                            {card.stakeGc > 0 ? formatMaybeMaskedGc(card.stakeGc) : '—'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card Actions: Replay Celebration + Copy Flex Card + Pin/Remove */}
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 bg-black/25 px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => handleReplayCelebration(card)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-3 py-1.5 text-[11px] font-black text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.28)] transition hover:brightness-110 active:scale-[0.98]"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>Replay Celebration</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyFlexCard(card)}
                      className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/10 px-2.5 py-1.5 text-[11px] font-bold text-slate-100 transition hover:border-white/35 hover:bg-white/18"
                    >
                      {isCopied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#00e701]" />
                          <span className="text-[#00e701]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Flex Card</span>
                        </>
                      )}
                    </button>

                    {card.source === 'vault' ? (
                      <button
                        type="button"
                        onClick={() => {
                          playSound('click')
                          removeFlexVaultHit(card.id)
                        }}
                        aria-label={`Remove ${card.gameTitle} hit from Flex Vault`}
                        title="Remove from Flex Vault"
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-xl border border-white/10 bg-black/40 text-slate-400 transition hover:border-rose-400/50 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : !alreadySaved ? (
                      <button
                        type="button"
                        onClick={() => handlePinLedgerCard(card)}
                        aria-label={`Pin ${card.gameTitle} hit to Flex Vault`}
                        title="Pin to Flex Vault"
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-xl border border-amber-300/40 bg-amber-400/15 text-amber-200 transition hover:border-amber-300/80 hover:bg-amber-400/25"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="mt-5 flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-[var(--bg-canvas)]/70 px-6 py-10 text-center">
            <Trophy className="h-8 w-8 text-amber-300/80" />
            <h2 className="mt-3 text-base font-black text-white">
              Your Flex Vault is Ready for Big Hits
            </h2>
            <p className="mt-1 max-w-md text-xs leading-5 text-[var(--text-secondary)]">
              Hit a winning round in any arena and tap <strong>Save to Flex Vault</strong> on the
              celebration banner — or build your ledger to auto-surface your highest multipliers
              here.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {[
                { label: 'Celestial Princess 1000', route: '/celestial-princess' },
                { label: '1000× Leverage Arena', route: '/leverage-arena' },
                { label: 'Crash', route: '/crash' },
                { label: 'Plinko', route: '/plinko' },
              ].map((dest) => (
                <Link
                  key={dest.route}
                  to={dest.route}
                  className="rounded-xl border border-white/15 bg-[var(--bg-panel)] px-3 py-1.5 text-xs font-bold text-white transition hover:border-[#00e701]/70 hover:text-[#00e701]"
                >
                  Play {dest.label} →
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Live BigWinOverlay Replay Modal */}
      {replayHit && (
        <BigWinOverlay
          open={true}
          isReplay={true}
          presentationMode="center-modal"
          amount={replayHit.payoutGc}
          multiplier={replayHit.multiplier}
          stakeGc={replayHit.stakeGc}
          gameSlug={String(replayHit.game)}
          gameTitle={replayHit.gameTitle}
          hitContext={replayHit.hitContext}
          hitSubdetail={replayHit.hitSubdetail}
          mascotUrl={replayHit.mascotUrl}
          roundKey={`vault-replay-${replayHit.id}-${replaySeq}`}
          onClose={() => setReplayHit(null)}
        />
      )}

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-[0.22em] text-violet-300">
            <ShieldCheck className="h-4 w-4" />
            Provably-Fair Round Ledger
          </div>
          <h2 className="mt-1.5 text-2xl font-black tracking-tight text-white sm:text-3xl">
            Activity &amp; Nonce Verifier
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Filter every round by wins, high multipliers, or game slug and inspect nonce &amp; return GC.
          </p>
        </div>

        <button
          type="button"
          onClick={exportJson}
          className="inline-flex items-center gap-2 rounded-xl border border-violet-300/40 bg-violet-500/15 px-4 py-2.5 text-xs font-black text-violet-100 transition hover:bg-violet-500/25"
        >
          <Download className="h-4 w-4" />
          Export Ledger JSON
        </button>
      </header>

      {/* Filter Toolbar */}
      <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Quick Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'wins', label: 'Wins' },
                { id: 'high-mult', label: 'High Multipliers (3×+)' },
                { id: 'grants', label: 'Practice Grants' },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-extrabold transition ${
                  filter === pill.id
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                {pill.id === 'high-mult' && <Flame className="h-3.5 w-3.5 text-[var(--accent-gold)]" />}
                {pill.label}
              </button>
            ))}
          </div>

          {/* Search + Game Select */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search game slug or nonce…"
                className="w-52 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] py-1.5 pl-8 pr-3 text-xs text-white outline-none placeholder:text-[var(--text-muted)] focus:border-[#00e701]"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <select
                aria-label="Filter by game"
                value={gameFilter}
                onChange={(e) => setGameFilter(e.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-[#00e701]"
              >
                <option value="all">All Games ({playedGames.length})</option>
                {playedGames.map(([slug, title]) => (
                  <option key={slug} value={slug}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Inline Provably-Fair Nonce Verification Card */}
        {inspectedRow && (
          <div className="rounded-xl border border-[#00e701]/45 bg-[#00e701]/10 p-4 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 font-black text-[#00e701]">
                <CheckCircle2 className="h-4 w-4" />
                <span>Round Verification Receipt · {inspectedRow.gameTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setInspectedRow(null)}
                aria-label="Close verification receipt"
                className="text-[var(--text-secondary)] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg bg-[var(--bg-canvas)]/80 p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Nonce</span>
                <strong className="font-mono text-white">#{inspectedRow.nonce ?? '—'}</strong>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)]/80 p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Client Seed</span>
                <strong className="block truncate font-mono text-white">
                  {fairness.clientSeed || 'local-session'}
                </strong>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)]/80 p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Multiplier</span>
                <strong className="font-mono text-[var(--accent-gold)]">
                  {inspectedRow.multiplier > 0 ? formatMultiplier(inspectedRow.multiplier) : '0.00x'}
                </strong>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)]/80 p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Return GC</span>
                <strong className="font-mono text-[#00e701]">
                  {formatMaybeMaskedGc(inspectedRow.returnGc)}
                </strong>
              </div>
            </div>
          </div>
        )}

        {/* Ledger Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] text-left text-xs">
            <thead className="border-b border-[var(--border)] text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-3 py-3">Time</th>
                <th className="px-3 py-3">Game / Event</th>
                <th className="px-3 py-3 text-right">Stake</th>
                <th className="px-3 py-3 text-right">Multiplier</th>
                <th className="px-3 py-3 text-right">Return GC</th>
                <th className="px-3 py-3 text-right">Balance After</th>
                <th className="px-3 py-3 text-right">Fairness</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]/50">
              {filteredRows.map((row) => {
                const isWin = row.kind === 'round' && row.returnGc > row.stakeGc && row.returnGc > 0
                return (
                  <tr
                    key={row.id}
                    className="text-[var(--text-secondary)] transition hover:bg-[var(--bg-canvas)]/60"
                  >
                    <td className="px-3 py-3 font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {new Date(row.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="px-3 py-3">
                      {row.gameRoute ? (
                        <Link
                          to={row.gameRoute}
                          className="font-bold text-white transition hover:text-[#00e701]"
                        >
                          {row.gameTitle}
                        </Link>
                      ) : (
                        <span className="font-bold text-violet-200">{row.gameTitle}</span>
                      )}
                      {row.gameSlug && (
                        <span className="ml-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                          /{row.gameSlug}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {row.stakeGc > 0 ? formatMaybeMaskedGc(row.stakeGc) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {row.kind === 'round' ? (
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 font-black ${
                            row.multiplier >= 3
                              ? 'bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                              : isWin
                                ? 'bg-[#00e701]/15 text-[#00e701]'
                                : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                          }`}
                        >
                          {formatMultiplier(row.multiplier)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono font-black tabular-nums ${
                        row.returnGc > 0 ? 'text-[#00e701]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {row.returnGc > 0 ? formatMaybeMaskedGc(row.returnGc, true) : hideAmounts ? MASKED_GC : '0 GC'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-white tabular-nums">
                      {formatMaybeMaskedGc(row.balanceAfter)}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {row.nonce !== null ? (
                        <button
                          type="button"
                          onClick={() => setInspectedRow(row)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[10px] font-bold text-slate-200 transition hover:border-[#00e701] hover:text-[#00e701]"
                        >
                          <ShieldCheck className="h-3 w-3" />#{row.nonce}
                        </button>
                      ) : (
                        <span className="text-[10px] text-[var(--text-muted)]">Grant</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          {filteredRows.length === 0 && (
            <div className="py-12 text-center text-xs text-[var(--text-muted)]">
              No ledger entries match your current filters.
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border)] pt-3 text-[11px] text-[var(--text-muted)]">
          <span>
            Showing {filteredRows.length} of {allRows.length} ledger rows
          </span>
          <span>Local provably-fair virtual ledger</span>
        </div>
      </section>
    </main>
  )
}
