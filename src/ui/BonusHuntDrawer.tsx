import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  ArrowUpRight,
  BookmarkCheck,
  Check,
  Copy,
  Film,
  Flame,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react'
import { playSound } from '../core/audio'
import {
  bonusHuntStore,
  computeHuntSummary,
  useBonusHuntStore,
  type QueuedBonusEntry,
  type RecordedReplay,
} from '../core/bonusHuntStore'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { slotTemplates, type SlotTemplateId } from '../engines/slot'

export interface BonusHuntDrawerProps {
  open: boolean
  onClose: () => void
  currentSlotId?: SlotTemplateId
  onJumpToSlot?: (slotId: SlotTemplateId, bonusEntry?: QueuedBonusEntry) => void
}

function slotRouteForId(slotId: string): string {
  if (slotId === 'tome-of-life' || slotId === 'tomeoflife') return '/tome-of-life'
  return `/${slotId}`
}

function isKnownSlotId(slotId: string): slotId is SlotTemplateId {
  return Object.prototype.hasOwnProperty.call(slotTemplates, slotId)
}

export function BonusHuntDrawer({
  open,
  onClose,
  currentSlotId,
  onJumpToSlot,
}: BonusHuntDrawerProps) {
  const navigate = useNavigate()

  const collectMode = useBonusHuntStore((s) => s.collectMode)
  const queuedBonuses = useBonusHuntStore((s) => s.queuedBonuses)
  const sessionSpins = useBonusHuntStore((s) => s.sessionSpins)
  const sessionWageredGc = useBonusHuntStore((s) => s.sessionWageredGc)
  const sessionReturnedGc = useBonusHuntStore((s) => s.sessionReturnedGc)
  const sessionPoints = useBonusHuntStore((s) => s.sessionPoints)
  const bestHit = useBonusHuntStore((s) => s.bestHit)
  const replays = useBonusHuntStore((s) => s.replays)
  const setCollectMode = useBonusHuntStore((s) => s.setCollectMode)
  const removeQueuedBonus = useBonusHuntStore((s) => s.removeQueuedBonus)
  const startOpeningHunt = useBonusHuntStore((s) => s.startOpeningHunt)
  const clearHunt = useBonusHuntStore((s) => s.clearHunt)
  const resetSessionTelemetry = useBonusHuntStore((s) => s.resetSessionTelemetry)
  const requestReplay = useBonusHuntStore((s) => s.requestReplay)
  const clearReplays = useBonusHuntStore((s) => s.clearReplays)

  const summary = useMemo(() => computeHuntSummary(queuedBonuses), [queuedBonuses])
  const [activeTab, setActiveTab] = useState<'telemetry' | 'hunt' | 'replays'>(() =>
    summary.queuedCount > 0 || collectMode ? 'hunt' : 'telemetry',
  )
  const [copiedReplayId, setCopiedReplayId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const netGc = round2(sessionReturnedGc - sessionWageredGc)
  const realizedRtpPct = sessionWageredGc > 0 ? (sessionReturnedGc / sessionWageredGc) * 100 : 0

  const sparkline = useMemo(() => {
    const width = 340
    const height = 112
    const padX = 10
    const padY = 12
    if (sessionPoints.length === 0) {
      return {
        width,
        height,
        zeroY: height / 2,
        linePath: '',
        areaPath: '',
        lastX: padX,
        lastY: height / 2,
        minVal: 0,
        maxVal: 0,
        positive: true,
      }
    }

    const values = [0, ...sessionPoints.map((p) => p.netGc)]
    const rawMin = Math.min(...values)
    const rawMax = Math.max(...values)
    const span = Math.max(1, rawMax - rawMin)
    const innerW = width - padX * 2
    const innerH = height - padY * 2

    const toX = (idx: number) =>
      values.length <= 1 ? padX + innerW : padX + (idx / (values.length - 1)) * innerW
    const toY = (val: number) => padY + ((rawMax - val) / span) * innerH

    const coords = values.map((val, idx) => ({ x: toX(idx), y: toY(val) }))
    const linePath = coords
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ')
    const zeroY = toY(0)
    const last = coords[coords.length - 1]
    const areaPath = `${linePath} L ${last.x.toFixed(1)} ${zeroY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`

    return {
      width,
      height,
      zeroY,
      linePath,
      areaPath,
      lastX: last.x,
      lastY: last.y,
      minVal: rawMin,
      maxVal: rawMax,
      positive: values[values.length - 1] >= 0,
    }
  }, [sessionPoints])

  if (!open) return null

  const jumpToEntry = (entry: QueuedBonusEntry) => {
    playSound('click')
    const state = bonusHuntStore.getState()
    const idx = state.queuedBonuses.findIndex((b) => b.id === entry.id)
    if (idx >= 0 && state.queuedBonuses[idx].status !== 'opened') {
      const nextBonuses = state.queuedBonuses.map((b, i) => {
        if (i === idx) return { ...b, status: 'opening' as const }
        if (b.status === 'opening') return { ...b, status: 'queued' as const }
        return b
      })
      bonusHuntStore.setState({
        collectMode: false,
        queuedBonuses: nextBonuses,
        openingIndex: idx,
      })
    }

    onClose()
    if (isKnownSlotId(entry.slotId) && onJumpToSlot && entry.slotId !== 'tome-of-life' && currentSlotId !== 'tome-of-life') {
      onJumpToSlot(entry.slotId, entry)
      return
    }
    if (isKnownSlotId(entry.slotId) && entry.slotId === currentSlotId && onJumpToSlot) {
      onJumpToSlot(entry.slotId, entry)
      return
    }
    navigate(slotRouteForId(entry.slotId))
  }

  const handleOpenNext = () => {
    const existingOpening = queuedBonuses.find((b) => b.status === 'opening')
    const nextEntry = existingOpening ?? startOpeningHunt()
    if (!nextEntry) return
    jumpToEntry(nextEntry)
  }

  const handleJumpBestHit = () => {
    if (!bestHit) return
    playSound('click')
    onClose()
    if (isKnownSlotId(bestHit.slotId) && onJumpToSlot && bestHit.slotId !== 'tome-of-life' && currentSlotId !== 'tome-of-life') {
      onJumpToSlot(bestHit.slotId)
      return
    }
    navigate(slotRouteForId(bestHit.slotId))
  }

  const handleWatchReplay = (replay: RecordedReplay) => {
    playSound('click')
    requestReplay(replay)
    onClose()
    if (isKnownSlotId(replay.slotId) && replay.slotId === currentSlotId) {
      return
    }
    if (
      isKnownSlotId(replay.slotId) &&
      onJumpToSlot &&
      replay.slotId !== 'tome-of-life' &&
      currentSlotId !== 'tome-of-life'
    ) {
      onJumpToSlot(replay.slotId)
      return
    }
    navigate(slotRouteForId(replay.slotId))
  }

  const handleCopyHitCard = (replay: RecordedReplay) => {
    playSound('click')
    const modeSuffix = replay.bonusMode ? ` [${replay.bonusMode}]` : ''
    const summaryText = [
      `GamPo Practice Hit Card — ${replay.slotTitle}${modeSuffix}`,
      `Multiplier: ${formatMultiplier(replay.totalMult)}`,
      `Win: ${formatCredits(replay.totalWinGc)} (Stake: ${formatCredits(replay.stakeGc)})`,
      `Seed: ${replay.seed} · 100% Virtual GC Practice Credits`,
    ].join('\n')
    try {
      void navigator.clipboard?.writeText(summaryText)
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
    setCopiedReplayId(replay.id)
    setTimeout(() => {
      setCopiedReplayId((curr) => (curr === replay.id ? null : curr))
    }, 2000)
  }

  const bestHitTemplate = bestHit && isKnownSlotId(bestHit.slotId) ? slotTemplates[bestHit.slotId] : null

  return (
    <div
      className="fixed inset-0 z-[75] flex justify-end bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Session telemetry and multi-slot bonus hunt"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-white/12 bg-gradient-to-b from-[#0d121f] via-[#090d17] to-[#060911] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="grid h-9 w-9 place-items-center rounded-xl border border-amber-400/35 bg-amber-400/15 text-amber-300">
              {activeTab === 'hunt' ? (
                <Trophy className="h-4 w-4" />
              ) : activeTab === 'replays' ? (
                <Film className="h-4 w-4" />
              ) : (
                <Activity className="h-4 w-4" />
              )}
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-300/90">
                Cinema Command
              </p>
              <h2 className="text-base font-black text-white">Session, Hunt &amp; Replays</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close session and bonus hunt drawer"
            className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/5 text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-3 gap-1.5 border-b border-white/10 bg-black/25 p-2.5">
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setActiveTab('telemetry')
            }}
            className={`flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-extrabold transition ${
              activeTab === 'telemetry'
                ? 'border border-emerald-400/45 bg-emerald-500/15 text-emerald-200 shadow-inner'
                : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" />
            <span>Telemetry</span>
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setActiveTab('hunt')
            }}
            className={`flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-extrabold transition ${
              activeTab === 'hunt'
                ? 'border border-amber-400/45 bg-amber-500/15 text-amber-200 shadow-inner'
                : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Trophy className="h-3.5 w-3.5 shrink-0" />
            <span>Hunt</span>
            {summary.queuedCount > 0 && (
              <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[9.5px] font-black text-slate-950 tabular-nums">
                {summary.queuedCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setActiveTab('replays')
            }}
            className={`flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-extrabold transition ${
              activeTab === 'replays'
                ? 'border border-violet-400/50 bg-violet-500/18 text-violet-200 shadow-inner'
                : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Film className="h-3.5 w-3.5 shrink-0" />
            <span>Replay Hall</span>
            {replays.length > 0 && (
              <span className="rounded-full bg-violet-400 px-1.5 py-0.5 text-[9.5px] font-black text-slate-950 tabular-nums">
                {replays.length}
              </span>
            )}
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {activeTab === 'telemetry' ? (
            <div className="space-y-4">
              {/* Primary KPI Grid */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Session RTP
                  </p>
                  <p className="mt-1 text-lg font-black text-emerald-300 tabular-nums">
                    {realizedRtpPct.toFixed(1)}%
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Total Spins
                  </p>
                  <p className="mt-1 text-lg font-black text-white tabular-nums">
                    {sessionSpins.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Net P/L
                  </p>
                  <p
                    className={`mt-1 truncate text-base font-black tabular-nums ${
                      netGc >= 0 ? 'text-emerald-300' : 'text-rose-400'
                    }`}
                  >
                    {netGc >= 0 ? '+' : ''}
                    {formatCredits(netGc)}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-white/8 bg-black/30 px-3.5 py-2 text-[11px] text-slate-300 tabular-nums">
                <span>
                  Wagered: <strong className="text-white">{formatCredits(sessionWageredGc)}</strong>
                </span>
                <span>
                  Returned: <strong className="text-emerald-300">{formatCredits(sessionReturnedGc)}</strong>
                </span>
              </div>

              {/* Live Profit Sparkline Graph */}
              <div className="rounded-2xl border border-white/10 bg-[#070b14] p-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">
                    Live Profit Curve (Last 120 Spins)
                  </p>
                  <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                    {sessionPoints.length} pts
                  </span>
                </div>

                {sessionPoints.length === 0 ? (
                  <div className="grid h-28 place-items-center rounded-xl border border-dashed border-white/10 text-center text-xs text-slate-400">
                    Spin any slot to plot your live GC net curve.
                  </div>
                ) : (
                  <div>
                    <svg
                      viewBox={`0 0 ${sparkline.width} ${sparkline.height}`}
                      className="h-28 w-full overflow-visible"
                      role="img"
                      aria-label="Live session net profit sparkline"
                    >
                      <defs>
                        <linearGradient id="bh-spark-fill-pos" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10b981" stopOpacity="0.34" />
                          <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
                        </linearGradient>
                        <linearGradient id="bh-spark-fill-neg" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.32" />
                          <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.02" />
                        </linearGradient>
                      </defs>

                      <line
                        x1={8}
                        y1={sparkline.zeroY}
                        x2={sparkline.width - 8}
                        y2={sparkline.zeroY}
                        stroke="rgba(148,163,184,0.28)"
                        strokeWidth={1}
                        strokeDasharray="4 4"
                      />

                      <path
                        d={sparkline.areaPath}
                        fill={sparkline.positive ? 'url(#bh-spark-fill-pos)' : 'url(#bh-spark-fill-neg)'}
                      />
                      <path
                        d={sparkline.linePath}
                        fill="none"
                        stroke={sparkline.positive ? '#34d399' : '#fb7185'}
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle
                        cx={sparkline.lastX}
                        cy={sparkline.lastY}
                        r={4}
                        fill={sparkline.positive ? '#34d399' : '#fb7185'}
                        stroke="#070b14"
                        strokeWidth={2}
                      />
                    </svg>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
                      <span>Peak: {formatCredits(sparkline.maxVal)}</span>
                      <span>Low: {formatCredits(sparkline.minVal)}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Best Hit Replay Card */}
              <div className="rounded-2xl border border-amber-400/30 bg-gradient-to-br from-amber-500/12 via-[#0d1220] to-[#080c15] p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    Best Hit Replay Card
                  </span>
                  {bestHit && (
                    <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-black text-slate-950 tabular-nums">
                      {formatMultiplier(bestHit.multiplier)}
                    </span>
                  )}
                </div>

                {bestHit ? (
                  <div className="mt-3 flex items-center gap-3">
                    {bestHitTemplate?.cover && (
                      <img
                        src={bestHitTemplate.cover}
                        alt={bestHit.slotTitle}
                        className="h-16 w-12 shrink-0 rounded-lg object-cover ring-1 ring-amber-300/40"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-black text-white">{bestHit.slotTitle}</p>
                      <p className="mt-0.5 text-lg font-black text-emerald-300 tabular-nums">
                        {formatCredits(bestHit.winGc)}
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        Stake: {formatCredits(bestHit.stakeGc)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleJumpBestHit}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-amber-300/40 bg-amber-400/15 px-3 py-2 text-xs font-extrabold text-amber-200 transition hover:bg-amber-400/25"
                    >
                      Play
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <p className="mt-2.5 text-xs text-slate-400">
                    Land a winning spin on any slot to record your session best hit card.
                  </p>
                )}
              </div>

              {sessionSpins > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    resetSessionTelemetry()
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Session Telemetry
                </button>
              )}
            </div>
          ) : activeTab === 'hunt' ? (
            <div className="space-y-4">
              {/* Bonus Collect Mode Toggle */}
              <div
                className={`rounded-2xl border p-3.5 transition ${
                  collectMode
                    ? 'border-amber-400/55 bg-amber-500/12 shadow-[0_0_24px_rgba(251,191,36,0.12)]'
                    : 'border-white/10 bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <BookmarkCheck
                        className={`h-4 w-4 ${collectMode ? 'text-amber-300' : 'text-slate-400'}`}
                      />
                      <span className="text-sm font-black text-white">Bonus Collect Mode</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-4 text-slate-300">
                      Bank triggered Free Spins across any of the 21 slots into your hunt queue, then open them back-to-back.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={collectMode}
                    aria-label="Toggle Bonus Collect Mode"
                    onClick={() => {
                      playSound('click')
                      setCollectMode(!collectMode)
                    }}
                    className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition ${
                      collectMode ? 'bg-amber-400' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`block h-5 w-5 rounded-full bg-white shadow transition ${
                        collectMode ? 'translate-x-5' : ''
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Live Hunt Summary Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Collected
                  </p>
                  <p className="mt-0.5 text-base font-black text-white tabular-nums">
                    {summary.totalCount}{' '}
                    <span className="text-[10px] font-semibold text-amber-300">
                      ({summary.queuedCount} left)
                    </span>
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Total Cost
                  </p>
                  <p className="mt-0.5 truncate text-sm font-black text-white tabular-nums">
                    {formatCredits(summary.totalCostGc)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Won So Far
                  </p>
                  <p className="mt-0.5 truncate text-sm font-black text-emerald-300 tabular-nums">
                    {formatCredits(summary.totalWonGc)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Avg × Needed
                  </p>
                  <p className="mt-0.5 text-sm font-black text-amber-300 tabular-nums">
                    {summary.openedCount > 0 && summary.remainingCostGc === 0
                      ? 'BREAK EVEN!'
                      : `${summary.avgXNeeded.toFixed(2)}×`}
                  </p>
                </div>
                <div className="col-span-1 rounded-xl border border-white/10 bg-white/[0.03] p-2.5 sm:col-span-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Realized ROI %
                  </p>
                  <p
                    className={`mt-0.5 text-sm font-black tabular-nums ${
                      summary.realizedRoiPct >= 0 ? 'text-emerald-300' : 'text-rose-400'
                    }`}
                  >
                    {summary.realizedRoiPct >= 0 ? '+' : ''}
                    {summary.realizedRoiPct.toFixed(1)}%
                  </p>
                </div>
              </div>

              {/* Open Next / Open All CTA */}
              {summary.queuedCount > 0 && (
                <button
                  type="button"
                  onClick={handleOpenNext}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 px-4 py-3 text-sm font-black text-slate-950 shadow-[0_0_28px_rgba(251,191,36,0.35)] transition hover:brightness-110 active:scale-[0.99]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  {summary.queuedCount > 1
                    ? `Open Next / Open All Bonuses (${summary.queuedCount})`
                    : 'Open Queued Bonus'}
                </button>
              )}

              {/* Collected Bonuses List */}
              {queuedBonuses.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/12 bg-black/25 p-6 text-center">
                  <Flame className="mx-auto h-7 w-7 text-amber-400/70" />
                  <p className="mt-2 text-sm font-bold text-white">No Bonuses Banked Yet</p>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    Enable <strong className="text-amber-300">Bonus Collect Mode</strong> and hit Free Spins on any slot to stack your Multi-Slot Bonus Hunt.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {queuedBonuses.map((entry, idx) => {
                    const tpl = isKnownSlotId(entry.slotId) ? slotTemplates[entry.slotId] : null
                    const isOpened = entry.status === 'opened'
                    const isOpening = entry.status === 'opening'
                    return (
                      <div
                        key={entry.id}
                        className={`flex items-center gap-3 rounded-xl border p-2.5 transition ${
                          isOpening
                            ? 'border-amber-400/70 bg-amber-500/15'
                            : isOpened
                              ? 'border-emerald-400/25 bg-emerald-500/[0.06]'
                              : 'border-white/10 bg-white/[0.03] hover:border-amber-300/40 hover:bg-white/[0.06]'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={isOpened}
                          onClick={() => jumpToEntry(entry)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
                        >
                          <div className="relative h-12 w-10 shrink-0 overflow-hidden rounded-lg bg-slate-900 ring-1 ring-white/15">
                            {tpl?.cover ? (
                              <img
                                src={tpl.cover}
                                alt={entry.slotTitle}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="grid h-full w-full place-items-center text-[10px] font-black text-slate-400">
                                #{idx + 1}
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-extrabold text-white">
                                {entry.slotTitle}
                              </span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                                  isOpening
                                    ? 'bg-amber-400 text-slate-950'
                                    : isOpened
                                      ? 'bg-emerald-400/20 text-emerald-300'
                                      : 'bg-white/10 text-slate-300'
                                }`}
                              >
                                {entry.status}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                              {entry.freeSpins} FS · {entry.globalMultiplier}× · Stake{' '}
                              {formatCredits(entry.stakeGc)}
                            </p>
                            {isOpened ? (
                              <p className="mt-0.5 text-[11px] font-bold text-emerald-300 tabular-nums">
                                Won {formatCredits(entry.winGc ?? 0)} ({formatMultiplier(entry.multiplier ?? 0)})
                              </p>
                            ) : (
                              <p className="mt-0.5 text-[10px] text-amber-200/80 tabular-nums">
                                Cost {formatCredits(entry.triggerCostGc)} · Click to jump &amp; open
                              </p>
                            )}
                          </div>
                        </button>

                        {!isOpened && (
                          <button
                            type="button"
                            onClick={() => {
                              playSound('click')
                              removeQueuedBonus(entry.id)
                            }}
                            aria-label={`Remove ${entry.slotTitle} bonus from hunt`}
                            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              {queuedBonuses.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    clearHunt()
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-semibold text-slate-400 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear Bonus Hunt
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl border border-violet-400/35 bg-gradient-to-br from-violet-500/14 via-[#0d1220] to-[#080c15] p-3.5">
                <div className="flex items-center gap-2">
                  <Film className="h-4 w-4 text-violet-300" />
                  <h3 className="text-sm font-black text-white">Deterministic Replay Hall</h3>
                </div>
                <p className="mt-1 text-[11px] leading-4 text-slate-300">
                  Every hit ≥ 20× is automatically archived locally (up to 30 hits). Watch any hit live on the slot cabinet with zero GC deducted.
                </p>
              </div>

              {replays.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/12 bg-black/25 p-6 text-center">
                  <Sparkles className="mx-auto h-7 w-7 text-violet-400/70" />
                  <p className="mt-2 text-sm font-bold text-white">No Replays Recorded Yet</p>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    Hit <strong className="text-violet-300">20× or higher</strong> on any slot spin or bonus round to unlock instant Replay Theater playback.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {replays.map((replay) => {
                    const tpl = isKnownSlotId(replay.slotId) ? slotTemplates[replay.slotId] : null
                    const isCopied = copiedReplayId === replay.id
                    return (
                      <div
                        key={replay.id}
                        className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 transition hover:border-violet-400/40"
                      >
                        <div className="flex items-center gap-3">
                          <div className="relative h-14 w-11 shrink-0 overflow-hidden rounded-lg bg-slate-900 ring-1 ring-white/15">
                            {tpl?.cover ? (
                              <img
                                src={tpl.cover}
                                alt={replay.slotTitle}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="grid h-full w-full place-items-center text-[10px] font-black text-violet-300">
                                20×+
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-black text-white">
                                {replay.slotTitle}
                              </span>
                              <span className="shrink-0 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-black text-slate-950 tabular-nums">
                                {formatMultiplier(replay.totalMult)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-sm font-black text-emerald-300 tabular-nums">
                              {formatCredits(replay.totalWinGc)}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400 tabular-nums">
                              <span>Stake {formatCredits(replay.stakeGc)}</span>
                              {replay.bonusMode && (
                                <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-bold text-violet-200">
                                  {replay.bonusMode}
                                </span>
                              )}
                              <span className="truncate text-slate-500">
                                #{replay.seed.slice(0, 8)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="mt-2.5 grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleWatchReplay(replay)}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-3 py-1.5 text-[11px] font-black text-white shadow-md transition hover:brightness-110"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            Watch Replay
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyHitCard(replay)}
                            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-extrabold transition ${
                              isCopied
                                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                                : 'border-white/15 bg-white/[0.05] text-slate-200 hover:border-white/30 hover:bg-white/10'
                            }`}
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-300" />
                                Copied!
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy Hit Card
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {replays.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    clearReplays()
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-semibold text-slate-400 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear Replay Hall
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer disclaimer */}
        <div className="border-t border-white/10 bg-black/35 px-4 py-2.5 text-[10px] text-slate-500">
          100% virtual GC practice credits · Session stats &amp; Bonus Hunt queue persist locally.
        </div>
      </aside>
    </div>
  )
}
