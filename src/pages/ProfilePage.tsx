import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import confetti from 'canvas-confetti'
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Award,
  BarChart3,
  Box,
  Calendar,
  Check,
  CheckCircle2,
  Coins,
  Compass,
  Crosshair,
  Crown,
  Disc,
  Edit3,
  Flame,
  Gamepad2,
  Gem,
  Gift,
  Grid,
  Layers,
  Lock,
  Medal,
  Percent,
  Rocket,
  Shield,
  Spade,
  Sparkles,
  Star,
  Target,
  TrendingUp,
  Trophy,
  Vault,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { catalogBySlug } from '../core/catalog'
import { useDailyVaultStore } from '../core/dailyVaultStore'
import { formatCredits, formatMultiplier, formatPct, round2 } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import {
  MAX_BIO_TAG_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  PROFILE_AVATARS,
  getProfileAvatarById,
  useProfileStore,
  type TrophyCategory,
  type TrophyProgressItem,
} from '../core/profileStore'
import {
  computePendingRakeback,
  formatCompactGc,
  getVipProgress,
  useProgressionStore,
} from '../core/progressionStore'
import { useSprintRaceStore } from '../core/sprintRaceStore'
import { useWalletStore } from '../core/walletStore'

type TrophyFilter = 'all' | TrophyCategory

const TROPHY_CATEGORY_TABS: ReadonlyArray<{ id: TrophyFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'slots', label: 'Slots' },
  { id: 'originals', label: 'Originals' },
  { id: 'tables', label: 'Tables' },
  { id: 'markets', label: 'Markets' },
  { id: 'cs2', label: 'CS2' },
  { id: 'vip', label: 'VIP' },
]

const CATEGORY_ACCENT: Record<TrophyCategory, string> = {
  slots: '#f5c451',
  originals: '#00e701',
  tables: '#ef4444',
  markets: '#22d3ee',
  cs2: '#c084fc',
  vip: '#38bdf8',
}

function TrophyIcon({ icon, color }: { icon: string; color: string }) {
  const cls = 'h-4 w-4 shrink-0'
  const style = { color }
  switch (icon) {
    case 'sparkles':
      return <Sparkles className={cls} style={style} />
    case 'flame':
      return <Flame className={cls} style={style} />
    case 'crown':
      return <Crown className={cls} style={style} />
    case 'compass':
      return <Compass className={cls} style={style} />
    case 'zap':
      return <Zap className={cls} style={style} />
    case 'rocket':
      return <Rocket className={cls} style={style} />
    case 'grid':
      return <Grid className={cls} style={style} />
    case 'trophy':
      return <Trophy className={cls} style={style} />
    case 'spade':
      return <Spade className={cls} style={style} />
    case 'award':
      return <Award className={cls} style={style} />
    case 'gem':
      return <Gem className={cls} style={style} />
    case 'shield':
      return <Shield className={cls} style={style} />
    case 'trending-up':
      return <TrendingUp className={cls} style={style} />
    case 'activity':
      return <Activity className={cls} style={style} />
    case 'target':
      return <Target className={cls} style={style} />
    case 'bar-chart':
      return <BarChart3 className={cls} style={style} />
    case 'box':
      return <Box className={cls} style={style} />
    case 'layers':
      return <Layers className={cls} style={style} />
    case 'crosshair':
      return <Crosshair className={cls} style={style} />
    case 'star':
      return <Star className={cls} style={style} />
    case 'calendar':
      return <Calendar className={cls} style={style} />
    case 'disc':
      return <Disc className={cls} style={style} />
    case 'lock':
      return <Lock className={cls} style={style} />
    case 'medal':
      return <Medal className={cls} style={style} />
    default:
      return <Trophy className={cls} style={style} />
  }
}

function formatTrophyMetric(item: TrophyProgressItem): string {
  const clamped = Math.min(item.current, item.target)
  if (item.target >= 1_000) {
    return `${formatCompactGc(clamped, false)} / ${formatCompactGc(item.target, false)}`
  }
  const curLabel = Number.isInteger(clamped) ? String(clamped) : clamped.toFixed(1)
  return `${curLabel} / ${item.target}`
}

function PnlEquityCurve({ series }: { series: readonly number[] }) {
  const width = 600
  const height = 130
  const padX = 14
  const padY = 14

  const points = series.length > 1 ? series : series.length === 1 ? [0, series[0]] : [0, 0]
  const minVal = Math.min(0, ...points)
  const maxVal = Math.max(0, ...points)
  const span = Math.max(1, maxVal - minVal)

  const coords = points.map((val, idx) => {
    const x =
      padX + (idx / Math.max(1, points.length - 1)) * (width - padX * 2)
    const y =
      height - padY - ((val - minVal) / span) * (height - padY * 2)
    return { x, y, val }
  })

  const zeroY = height - padY - ((0 - minVal) / span) * (height - padY * 2)
  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ')
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`

  const latest = points[points.length - 1] ?? 0
  const isPositive = latest >= 0
  const strokeHex = isPositive ? '#00e701' : '#fb7185'
  const lastCoord = coords[coords.length - 1]

  return (
    <div className="space-y-2.5">
      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-3">
        <svg
          viewBox="0 0 600 130"
          className="h-auto w-full"
          role="img"
          aria-label="Lifetime Net PnL Equity Curve"
        >
          <defs>
            <linearGradient id="profile-pnl-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeHex} stopOpacity="0.34" />
              <stop offset="100%" stopColor={strokeHex} stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Subtle Horizontal Grid Lines */}
          <line
            x1={padX}
            y1={padY}
            x2={width - padX}
            y2={padY}
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1"
          />
          <line
            x1={padX}
            y1={zeroY}
            x2={width - padX}
            y2={zeroY}
            stroke="rgba(255,255,255,0.18)"
            strokeDasharray="4 4"
            strokeWidth="1"
          />
          <line
            x1={padX}
            y1={height - padY}
            x2={width - padX}
            y2={height - padY}
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1"
          />

          {/* Shaded Equity Fill */}
          <path d={areaPath} fill="url(#profile-pnl-fill)" />

          {/* Glowing Equity Curve Line */}
          <path
            d={linePath}
            fill="none"
            stroke={strokeHex}
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Current Point Beacon */}
          {lastCoord && (
            <>
              <circle cx={lastCoord.x} cy={lastCoord.y} r="7" fill={strokeHex} opacity="0.22" />
              <circle
                cx={lastCoord.x}
                cy={lastCoord.y}
                r="3.8"
                fill={strokeHex}
                stroke="#090d16"
                strokeWidth="1.5"
              />
            </>
          )}
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold tabular-nums">
        <span className="text-[var(--text-muted)]">
          {series.length > 0
            ? `Last ${series.length} settled round${series.length === 1 ? '' : 's'}`
            : 'Play rounds on the floor to chart your live PnL curve'}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[var(--text-muted)]">
            Low:{' '}
            <strong className="font-mono text-rose-300">
              {minVal < 0 ? formatCompactGc(minVal) : formatCompactGc(0)}
            </strong>
          </span>
          <span className="text-[var(--text-muted)]">
            Peak:{' '}
            <strong className="font-mono text-[#00e701]">
              {maxVal > 0 ? `+${formatCompactGc(maxVal)}` : formatCompactGc(0)}
            </strong>
          </span>
          <span className="text-[var(--text-muted)]">
            Current:{' '}
            <strong className={`font-mono ${isPositive ? 'text-[#00e701]' : 'text-rose-400'}`}>
              {latest > 0 ? '+' : ''}
              {formatCompactGc(latest)}
            </strong>
          </span>
        </div>
      </div>
    </div>
  )
}

export function ProfilePage() {
  const displayName = useProfileStore((s) => s.displayName)
  const avatarId = useProfileStore((s) => s.avatarId)
  const bioTag = useProfileStore((s) => s.bioTag)
  const claimedTrophyIds = useProfileStore((s) => s.claimedTrophyIds)
  const setDisplayName = useProfileStore((s) => s.setDisplayName)
  const setAvatarId = useProfileStore((s) => s.setAvatarId)
  const setBioTag = useProfileStore((s) => s.setBioTag)
  const claimTrophy = useProfileStore((s) => s.claimTrophy)
  const getTrophyProgressList = useProfileStore((s) => s.getTrophyProgressList)
  const getProfileStats = useProfileStore((s) => s.getProfileStats)

  const balance = useWalletStore((s) => s.balance)
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const totalWon = useWalletStore((s) => s.totalWon)
  const level = useWalletStore((s) => s.level)
  const xp = useWalletStore((s) => s.xp)
  const history = useWalletStore((s) => s.history)
  const favorites = useWalletStore((s) => s.favorites)
  const recentlyPlayed = useWalletStore((s) => s.recentlyPlayed)
  const bestMultiplierByGame = useWalletStore((s) => s.bestMultiplierByGame)
  const casesOpenedCount = useWalletStore((s) => s.casesOpenedCount)
  const discoveredSkinIds = useWalletStore((s) => s.discoveredSkinIds)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const vaultBalanceGc = useProgressionStore((s) => s.vaultBalanceGc)
  const bonusVipXp = useProgressionStore((s) => s.bonusVipXp)
  const prestigeRank = useProgressionStore((s) => s.prestigeRank)
  const claimedRakebackWagered = useProgressionStore((s) => s.claimedRakebackWagered)
  const totalRakebackClaimedGc = useProgressionStore((s) => s.totalRakebackClaimedGc)
  const unlockedRelicsCount = useProgressionStore((s) => s.unlockedRelics.length)
  const depositToVault = useProgressionStore((s) => s.depositToVault)
  const withdrawFromVault = useProgressionStore((s) => s.withdrawFromVault)
  const claimRakeback = useProgressionStore((s) => s.claimRakeback)

  const totalDaysClaimed = useDailyVaultStore((s) => s.totalDaysClaimed)
  const wheelSpinCount = useDailyVaultStore((s) => s.wheelSpinCount)
  const claimedPodiumRaceIds = useSprintRaceStore((s) => s.claimedPodiumRaceIds)

  const [editingIdentity, setEditingIdentity] = useState(false)
  const [nameDraft, setNameDraft] = useState(displayName)
  const [bioDraft, setBioDraft] = useState(bioTag)
  const [safeAmountInput, setSafeAmountInput] = useState('')
  const [activeCategory, setActiveCategory] = useState<TrophyFilter>('all')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [feedback, setFeedback] = useState<{ text: string; tone: 'success' | 'info' } | null>(null)

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!editingIdentity) {
      setNameDraft(displayName)
      setBioDraft(bioTag)
    }
  }, [displayName, bioTag, editingIdentity])

  const activeAvatar = useMemo(() => getProfileAvatarById(avatarId), [avatarId])

  const vipProgress = useMemo(
    () => getVipProgress(totalWagered, bonusVipXp),
    [totalWagered, bonusVipXp],
  )

  const rakeback = useMemo(
    () =>
      computePendingRakeback(
        totalWagered,
        claimedRakebackWagered,
        bonusVipXp,
        prestigeRank,
      ),
    [totalWagered, claimedRakebackWagered, bonusVipXp, prestigeRank],
  )
  const effectiveRakebackPct = round2(rakeback.rate * 100)

  const trophies = useMemo(() => {
    void history
    void totalWagered
    void totalWon
    void level
    void favorites
    void recentlyPlayed
    void bestMultiplierByGame
    void casesOpenedCount
    void discoveredSkinIds
    void vaultBalanceGc
    void unlockedRelicsCount
    void totalDaysClaimed
    void wheelSpinCount
    void claimedPodiumRaceIds
    void claimedTrophyIds
    return getTrophyProgressList()
  }, [
    history,
    totalWagered,
    totalWon,
    level,
    favorites,
    recentlyPlayed,
    bestMultiplierByGame,
    casesOpenedCount,
    discoveredSkinIds,
    vaultBalanceGc,
    unlockedRelicsCount,
    totalDaysClaimed,
    wheelSpinCount,
    claimedPodiumRaceIds,
    claimedTrophyIds,
    getTrophyProgressList,
  ])

  const stats = useMemo(() => {
    void history
    void totalWagered
    void totalWon
    void level
    void favorites
    void recentlyPlayed
    void bestMultiplierByGame
    void casesOpenedCount
    void discoveredSkinIds
    void vaultBalanceGc
    void unlockedRelicsCount
    void totalDaysClaimed
    void wheelSpinCount
    void claimedPodiumRaceIds
    void claimedTrophyIds
    return getProfileStats()
  }, [
    history,
    totalWagered,
    totalWon,
    level,
    favorites,
    recentlyPlayed,
    bestMultiplierByGame,
    casesOpenedCount,
    discoveredSkinIds,
    vaultBalanceGc,
    unlockedRelicsCount,
    totalDaysClaimed,
    wheelSpinCount,
    claimedPodiumRaceIds,
    claimedTrophyIds,
    getProfileStats,
  ])

  const favoriteGame = stats.favoriteGameSlug ? catalogBySlug[stats.favoriteGameSlug] : null
  const claimableTrophies = useMemo(() => trophies.filter((t) => t.claimable), [trophies])
  const filteredTrophies = useMemo(
    () =>
      activeCategory === 'all'
        ? trophies
        : trophies.filter((t) => t.category === activeCategory),
    [trophies, activeCategory],
  )

  const levelXpFloor = Math.max(0, (level - 1) * 250)
  const levelXpSpan = 250
  const levelXpProgressPct = Math.min(
    100,
    Math.max(0, Math.round((((xp - levelXpFloor) % levelXpSpan + levelXpSpan) % levelXpSpan) / levelXpSpan * 100)),
  )

  const fireCelebration = (big = false) => {
    playSound(big ? 'bigwin' : 'win')
    triggerHaptic(big ? 'bigWin' : 'win')
    if (!reducedMotion) {
      confetti({
        particleCount: big ? 95 : 55,
        spread: big ? 84 : 66,
        origin: { y: 0.55 },
        colors: ['#00e701', '#f5c451', activeAvatar.accentHex, '#38bdf8'],
      })
    }
  }

  const handleSaveIdentity = () => {
    playSound('click')
    triggerHaptic('tap')
    setDisplayName(nameDraft)
    setBioTag(bioDraft)
    setEditingIdentity(false)
    setFeedback({ text: 'Passport identity updated.', tone: 'success' })
  }

  const handleSelectAvatar = (id: string) => {
    playSound('chip')
    triggerHaptic('tap')
    setAvatarId(id)
  }

  const handleLockSafe = (amountGc: number) => {
    const res = depositToVault(amountGc, Date.now())
    if (res.ok) {
      playSound('cashout')
      triggerHaptic('cashout')
      setSafeAmountInput('')
      setFeedback({
        text: `Locked ${formatCredits(res.amountGc)} into your GC Safe Stash.`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Enter a valid Virtual GC amount to lock.', tone: 'info' })
    }
  }

  const handleMoveToBalance = (amountGc: number) => {
    const res = withdrawFromVault(amountGc, Date.now())
    if (res.ok) {
      playSound('cashout')
      triggerHaptic('cashout')
      setSafeAmountInput('')
      setFeedback({
        text: `Moved ${formatCredits(res.amountGc)} from GC Safe to Playing Balance.`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'No GC available inside your safe yet.', tone: 'info' })
    }
  }

  const handleClaimRakeback = () => {
    const res = claimRakeback(Date.now())
    if (res.ok) {
      triggerHaptic('cashout')
      playSound('win')
      if (!reducedMotion) {
        confetti({
          particleCount: 65,
          spread: 72,
          origin: { y: 0.5 },
          colors: ['#00e701', '#f5c451', '#38bdf8'],
        })
      }
      setFeedback({
        text: `Claimed +${formatCredits(res.amountGc)} VIP Rakeback straight into your balance!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Play rounds to build live VIP Rakeback.', tone: 'info' })
    }
  }

  const handleClaimTrophy = (trophy: TrophyProgressItem) => {
    const res = claimTrophy(trophy.id)
    if (res.ok) {
      fireCelebration(trophy.rewardGc >= 4000)
      setFeedback({
        text: `Trophy "${trophy.title}" claimed: +${formatCredits(res.rewardGc)} & +${res.rewardXp} VIP XP!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Trophy not ready yet.', tone: 'info' })
    }
  }

  const parsedSafeInput = Number(safeAmountInput)
  const pulseDotActive = Math.floor(nowMs / 1000) % 2 === 0

  return (
    <main className="mx-auto w-full max-w-6xl min-w-0 space-y-6 overflow-x-clip px-3 py-4 text-[var(--text-primary)] sm:px-6 sm:py-6 lg:px-8">
      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs font-bold ${
            feedback.tone === 'success'
              ? 'border-[#00e701]/50 bg-[#00e701]/12 text-[#00e701]'
              : 'border-sky-400/40 bg-sky-500/12 text-sky-200'
          }`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss notification"
            className="shrink-0 rounded p-0.5 opacity-80 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ====================================================================
          1. PASSPORT HERO CARD (Avatar, Editable Handle/Bio, VIP & Lifetime Stats)
          ==================================================================== */}
      <section
        aria-label="Player Passport Hero"
        className="relative overflow-hidden rounded-3xl border border-amber-400/35 bg-[radial-gradient(ellipse_at_top_left,rgba(245,196,81,0.18),transparent_52%),radial-gradient(ellipse_at_bottom_right,rgba(0,231,1,0.12),transparent_55%),var(--bg-panel)] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.48)] sm:p-6"
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          {/* Avatar + Identity */}
          <div className="flex min-w-0 flex-1 flex-col gap-4 sm:flex-row sm:items-center">
            <div className="relative mx-auto h-24 w-24 shrink-0 sm:mx-0 sm:h-28 sm:w-28">
              <div
                className="h-full w-full overflow-hidden rounded-3xl border-2 bg-[var(--bg-canvas)] p-1 shadow-xl"
                style={{
                  borderColor: activeAvatar.accentHex,
                  boxShadow: `0 0 28px ${activeAvatar.accentHex}44`,
                }}
              >
                <img
                  src={activeAvatar.src}
                  alt={activeAvatar.label}
                  className="h-full w-full rounded-2xl object-cover object-top"
                />
              </div>
              <span
                className="absolute -bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/20 bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10px] font-black text-white shadow"
                style={{ color: vipProgress.current.accent }}
              >
                LV {level}
              </span>
            </div>

            <div className="min-w-0 flex-1 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/45 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-200">
                  <Crown className="h-3 w-3" />
                  Player Passport
                </span>
                <Link
                  to="/vip"
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider transition hover:brightness-110"
                  style={{
                    borderColor: `${vipProgress.current.accent}66`,
                    backgroundColor: `${vipProgress.current.accent}1a`,
                    color: vipProgress.current.accent,
                  }}
                >
                  {vipProgress.current.name}
                  <ArrowRight className="h-2.5 w-2.5" />
                </Link>
              </div>

              {editingIdentity ? (
                <div className="mt-2.5 space-y-2 rounded-2xl border border-white/15 bg-[var(--bg-canvas)]/90 p-3 text-left">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Player Handle
                      </span>
                      <input
                        type="text"
                        value={nameDraft}
                        maxLength={MAX_DISPLAY_NAME_LENGTH}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveIdentity()
                          if (e.key === 'Escape') setEditingIdentity(false)
                        }}
                        aria-label="Edit display name"
                        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1.5 text-sm font-black text-white outline-none focus:border-[#00e701]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Bio Tag
                      </span>
                      <input
                        type="text"
                        value={bioDraft}
                        maxLength={MAX_BIO_TAG_LENGTH}
                        onChange={(e) => setBioDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveIdentity()
                          if (e.key === 'Escape') setEditingIdentity(false)
                        }}
                        aria-label="Edit bio tag"
                        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs font-bold text-white outline-none focus:border-[#00e701]"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingIdentity(false)}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveIdentity}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#00e701] px-3.5 py-1.5 text-xs font-black text-[#04180b] hover:brightness-110"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2">
                  <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                    <h1 className="truncate text-2xl font-black tracking-tight text-white sm:text-3xl">
                      {displayName}
                    </h1>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        setEditingIdentity(true)
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[var(--bg-canvas)]/80 px-2.5 py-1 text-[11px] font-bold text-[var(--text-secondary)] transition hover:border-[#00e701]/60 hover:text-white"
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </button>
                  </div>
                  <p className="mt-0.5 text-xs font-semibold text-[var(--text-secondary)]">
                    {bioTag}
                  </p>
                </div>
              )}

              {/* VIP Tier & XP Progress Bar */}
              <div className="mt-3 max-w-md space-y-1.5 sm:mx-0">
                <div className="flex items-center justify-between gap-2 text-[11px] font-bold tabular-nums">
                  <span style={{ color: vipProgress.current.accent }}>
                    {vipProgress.current.name} → {vipProgress.next.name}
                  </span>
                  <span className="font-mono text-[var(--text-secondary)]">
                    {vipProgress.progressPct.toFixed(1).replace(/\.0$/, '')}% · XP {xp.toLocaleString('en-US')}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-canvas)] ring-1 ring-white/10">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.max(2, vipProgress.progressPct || levelXpProgressPct)}%`,
                      background: `linear-gradient(90deg, ${vipProgress.current.accent}, #00e701)`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 8-Portrait Anime Avatar Picker Grid */}
          <div className="w-full lg:w-[340px] lg:shrink-0">
            <div className="mb-1.5 flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
              <span>Select Passport Avatar</span>
              <span style={{ color: activeAvatar.accentHex }}>{activeAvatar.label}</span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {PROFILE_AVATARS.map((avatar) => {
                const selected = avatar.id === activeAvatar.id
                return (
                  <button
                    key={avatar.id}
                    type="button"
                    aria-pressed={selected}
                    title={avatar.label}
                    onClick={() => handleSelectAvatar(avatar.id)}
                    className={`group relative aspect-square overflow-hidden rounded-xl border bg-[var(--bg-canvas)] p-0.5 transition active:scale-95 ${
                      selected
                        ? 'ring-2 ring-white/60'
                        : 'border-[var(--border)] opacity-75 hover:border-white/40 hover:opacity-100'
                    }`}
                    style={
                      selected
                        ? {
                            borderColor: avatar.accentHex,
                            boxShadow: `0 0 14px ${avatar.accentHex}55`,
                          }
                        : undefined
                    }
                  >
                    <img
                      src={avatar.src}
                      alt={avatar.label}
                      loading="lazy"
                      className="h-full w-full rounded-lg object-cover object-top transition-transform duration-200 group-hover:scale-105"
                    />
                    {selected && (
                      <span
                        className="absolute bottom-1 right-1 grid h-4 w-4 place-items-center rounded-full text-[#04180b]"
                        style={{ backgroundColor: avatar.accentHex }}
                      >
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Lifetime Stats 6-KPI Strip */}
        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div
            title={formatCredits(stats.totalWagered)}
            className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3"
          >
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Total Wagered
            </span>
            <strong className="mt-1 block truncate font-mono text-base font-black text-white tabular-nums">
              {formatCompactGc(stats.totalWagered)}
            </strong>
            <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
              {stats.totalBets.toLocaleString('en-US')} bets
            </span>
          </div>

          <div
            title={formatCredits(stats.netProfit)}
            className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3"
          >
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Net PnL
            </span>
            <strong
              className={`mt-1 block truncate font-mono text-base font-black tabular-nums ${
                stats.netProfit >= 0 ? 'text-[#00e701]' : 'text-rose-400'
              }`}
            >
              {stats.netProfit > 0 ? '+' : ''}
              {formatCompactGc(stats.netProfit)}
            </strong>
            <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
              Won {formatCompactGc(stats.totalWon)}
            </span>
          </div>

          <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Win Rate
            </span>
            <strong className="mt-1 block truncate font-mono text-base font-black text-sky-300 tabular-nums">
              {stats.winRatePct.toFixed(1)}%
            </strong>
            <span className="text-[10px] text-[var(--text-muted)]">Settled rounds</span>
          </div>

          <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Best Multiplier
            </span>
            <strong className="mt-1 block truncate font-mono text-base font-black text-[var(--accent-gold)] tabular-nums">
              {stats.bestMultiplier > 0 ? formatMultiplier(stats.bestMultiplier) : '—'}
            </strong>
            <span className="text-[10px] text-[var(--text-muted)]">Peak hit</span>
          </div>

          <div className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Favorite Game
            </span>
            {favoriteGame ? (
              <Link
                to={favoriteGame.route}
                className="mt-1 block truncate text-sm font-black transition hover:underline"
                style={{ color: favoriteGame.accent }}
              >
                {favoriteGame.title}
              </Link>
            ) : (
              <Link
                to="/"
                className="mt-1 block truncate text-sm font-black text-white/75 hover:text-white"
              >
                Explore Floor →
              </Link>
            )}
            <span className="text-[10px] text-[var(--text-muted)]">Most played</span>
          </div>

          <div className="min-w-0 rounded-2xl border border-amber-400/35 bg-amber-400/10 p-3">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-amber-300">
              Trophies
            </span>
            <strong className="mt-1 block truncate font-mono text-base font-black text-amber-200 tabular-nums">
              {stats.unlockedCount} / {stats.totalTrophies}
            </strong>
            <span className="text-[10px] text-amber-200/80 tabular-nums">
              {stats.claimedCount} claimed
            </span>
          </div>
        </div>
      </section>

      {/* ====================================================================
          2. LIVE TICKING VIP RAKEBACK STRIP
          ==================================================================== */}
      <section
        aria-label="Live Ticking VIP Rakeback"
        className="relative overflow-hidden rounded-2xl border border-[#00e701]/40 bg-[linear-gradient(115deg,rgba(0,231,1,0.14),rgba(56,189,248,0.08),transparent),var(--bg-panel)] p-4 shadow-[0_14px_36px_rgba(0,0,0,0.4)] sm:p-5"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-[#00e701]/45 bg-[#00e701]/15 text-[#00e701]">
              <Percent className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/45 bg-[#00e701]/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                  <span
                    className={`h-1.5 w-1.5 rounded-full bg-[#00e701] transition-opacity ${
                      pulseDotActive ? 'opacity-100' : 'opacity-40'
                    }`}
                  />
                  Live VIP Rakeback
                </span>
                <span className="rounded-md bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10px] font-black text-amber-300 tabular-nums">
                  Active Rate {formatPct(effectiveRakebackPct)} (5%–25% Tiers)
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Every Virtual GC wager accrues instant uncapped rakeback. Lifetime claimed:{' '}
                <strong className="font-mono text-white tabular-nums">
                  {formatCredits(totalRakebackClaimedGc)}
                </strong>
                .
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
            <div className="rounded-xl border border-[#00e701]/35 bg-[var(--bg-canvas)]/90 px-4 py-2 text-right">
              <span className="block text-[9.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Claimable Now
              </span>
              <strong
                data-testid="profile-rakeback-counter"
                className="font-mono text-xl font-black text-[#00e701] tabular-nums"
              >
                {formatCredits(rakeback.rakebackGc)}
              </strong>
            </div>

            <button
              type="button"
              disabled={rakeback.rakebackGc < 0.01}
              onClick={handleClaimRakeback}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-[#00e701] px-5 py-2.5 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_24px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Coins className="h-4 w-4" />
              Claim Rakeback
            </button>
          </div>
        </div>
      </section>

      {/* ====================================================================
          3. PERSONAL GC SAFE (TILT-LOCK STASH) + LIFETIME PNL EQUITY CURVE
          ==================================================================== */}
      <div className="grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
        {/* Personal GC Safe */}
        <section
          aria-label="Personal GC Safe"
          className="flex flex-col justify-between rounded-3xl border border-amber-400/35 bg-[radial-gradient(ellipse_at_top_left,rgba(245,196,81,0.12),transparent_55%),var(--bg-panel)] p-4 shadow-lg sm:p-5"
        >
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-amber-300/45 bg-amber-400/15 text-amber-300">
                  <Vault className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
                    Tilt-Lock Stash
                  </p>
                  <h2 className="text-lg font-black text-white">Personal GC Safe</h2>
                </div>
              </div>
              <Link
                to="/vip"
                className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-secondary)] hover:text-white"
              >
                VIP Vault →
              </Link>
            </div>

            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              Ring-fence Virtual GC wins away from your active table balance. Instant zero-fee transfers keep your bankroll disciplined.
            </p>

            {/* Playing Balance vs GC Safe Stash */}
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl border border-[#00e701]/30 bg-[var(--bg-canvas)]/90 p-3">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Playing Balance
                </span>
                <strong className="mt-1 block truncate font-mono text-lg font-black text-[#00e701] tabular-nums">
                  {formatCredits(balance)}
                </strong>
              </div>
              <div className="rounded-2xl border border-amber-400/40 bg-amber-400/10 p-3">
                <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  <Lock className="h-3 w-3" />
                  GC Safe Stash
                </span>
                <strong className="mt-1 block truncate font-mono text-lg font-black text-amber-200 tabular-nums">
                  {formatCredits(vaultBalanceGc)}
                </strong>
              </div>
            </div>

            {/* Amount Input + Quick Chips */}
            <div className="mt-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                  Transfer Amount (GC)
                </span>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { label: '25%', ratio: 0.25 },
                      { label: '50%', ratio: 0.5 },
                      { label: 'Max', ratio: 1 },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        playSound('click')
                        triggerHaptic('tap')
                        const source = balance > 0 ? balance : vaultBalanceGc
                        const amt = chip.ratio === 1 ? source : round2(source * chip.ratio)
                        setSafeAmountInput(amt > 0 ? String(amt) : '')
                      }}
                      className="rounded-lg border border-amber-300/35 bg-amber-400/12 px-2.5 py-1 font-mono text-[11px] font-black text-amber-200 transition hover:border-amber-300 hover:bg-amber-400/20"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="number"
                min={0}
                step="any"
                value={safeAmountInput}
                onChange={(e) => setSafeAmountInput(e.target.value)}
                placeholder="Enter Virtual GC amount…"
                aria-label="Personal GC Safe transfer amount"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-2.5 font-mono text-sm font-bold text-white outline-none placeholder:text-[var(--text-muted)] focus:border-amber-400/70"
              />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={balance <= 0}
              onClick={() => {
                const amt =
                  Number.isFinite(parsedSafeInput) && parsedSafeInput > 0
                    ? parsedSafeInput
                    : round2(balance * 0.25)
                handleLockSafe(amt)
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-black uppercase tracking-wider text-[#1a1203] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ArrowDownToLine className="h-4 w-4 shrink-0" />
              Lock into Safe
            </button>
            <button
              type="button"
              disabled={vaultBalanceGc <= 0}
              onClick={() => {
                const amt =
                  Number.isFinite(parsedSafeInput) && parsedSafeInput > 0
                    ? parsedSafeInput
                    : vaultBalanceGc
                handleMoveToBalance(amt)
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#00e701]/60 bg-[#00e701]/15 px-4 py-2.5 text-xs font-black uppercase tracking-wider text-[#00e701] transition hover:bg-[#00e701]/25 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ArrowUpFromLine className="h-4 w-4 shrink-0" />
              Move to Balance
            </button>
          </div>
        </section>

        {/* Lifetime PnL Equity Curve */}
        <section
          aria-label="Lifetime PnL Equity Curve"
          className="flex flex-col justify-between rounded-3xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-lg sm:p-5"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-sky-400/40 bg-sky-500/12 text-sky-300">
                <TrendingUp className="h-5 w-5" />
              </span>
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-300">
                  Performance Chart
                </p>
                <h2 className="text-lg font-black text-white">Lifetime PnL Equity Curve</h2>
              </div>
            </div>
            <Link
              to="/activity"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-secondary)] hover:text-white"
            >
              Full Ledger →
            </Link>
          </div>

          <PnlEquityCurve series={stats.pnlSeries} />
        </section>
      </div>

      {/* ====================================================================
          4. 24-TROPHY ACHIEVEMENT CABINET
          ==================================================================== */}
      <section
        aria-label="24-Trophy Achievement Cabinet"
        className="space-y-4 rounded-3xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-xl sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/12 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">
              <Trophy className="h-3.5 w-3.5" />
              Achievement Cabinet
            </div>
            <h2 className="mt-1.5 text-xl font-black tracking-tight text-white sm:text-2xl">
              24-Trophy Passport Collection
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Unlock golden trophies across Slots, Originals, Tables, Markets, CS2 Arena, and VIP milestones for instant Virtual GC &amp; VIP XP payouts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-1.5 font-mono text-xs font-black text-amber-200 tabular-nums">
              {stats.unlockedCount} / {stats.totalTrophies} Unlocked
            </span>
            {claimableTrophies.length > 0 && (
              <span className="rounded-xl bg-[#00e701] px-3 py-1.5 font-mono text-xs font-black text-[#04180b] tabular-nums">
                {claimableTrophies.length} Ready to Claim
              </span>
            )}
          </div>
        </div>

        {/* Category Filter Chips */}
        <div
          role="tablist"
          aria-label="Filter trophies by category"
          className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap"
        >
          {TROPHY_CATEGORY_TABS.map((tab) => {
            const active = activeCategory === tab.id
            const tabItems =
              tab.id === 'all'
                ? trophies
                : trophies.filter((t) => t.category === tab.id)
            const unlockedInTab = tabItems.filter((t) => t.unlocked).length
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setActiveCategory(tab.id)
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-black transition ${
                  active
                    ? 'border-amber-300/75 bg-amber-400/20 text-amber-100 shadow-sm'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                  {unlockedInTab}/{tabItems.length}
                </span>
              </button>
            )
          })}
        </div>

        {/* Trophy Cards Grid */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredTrophies.map((trophy) => {
            const catAccent = CATEGORY_ACCENT[trophy.category]
            const isGoldUnlocked = trophy.unlocked
            return (
              <article
                key={trophy.id}
                className={`flex min-w-0 flex-col justify-between rounded-2xl border p-4 transition ${
                  trophy.claimed
                    ? 'border-emerald-400/45 bg-gradient-to-b from-emerald-500/10 to-[var(--bg-canvas)]'
                    : trophy.claimable
                      ? 'border-amber-400/80 bg-gradient-to-b from-amber-400/18 via-amber-500/8 to-[var(--bg-canvas)] shadow-[0_0_24px_rgba(245,196,81,0.2)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/90'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${
                          isGoldUnlocked
                            ? 'border-amber-300/70 bg-amber-400/20 shadow-[0_0_14px_rgba(245,196,81,0.3)]'
                            : 'border-white/10 bg-[var(--bg-panel)]'
                        }`}
                      >
                        <TrophyIcon
                          icon={trophy.icon}
                          color={isGoldUnlocked ? '#f5c451' : catAccent}
                        />
                      </span>
                      <div className="min-w-0">
                        <span
                          className="block text-[9.5px] font-black uppercase tracking-wider"
                          style={{ color: catAccent }}
                        >
                          {trophy.category}
                        </span>
                        <h3 className="truncate text-sm font-black text-white">
                          {trophy.title}
                        </h3>
                      </div>
                    </div>

                    {trophy.claimed ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Claimed
                      </span>
                    ) : trophy.claimable ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-black uppercase text-[#1a1203]">
                        <Sparkles className="h-3 w-3" />
                        Unlocked
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                        {trophy.pct}%
                      </span>
                    )}
                  </div>

                  <p className="mt-2 min-h-[32px] text-xs leading-snug text-[var(--text-secondary)]">
                    {trophy.description}
                  </p>

                  {/* Progress Bar */}
                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between text-[10.5px] font-bold tabular-nums">
                      <span className="text-[var(--text-muted)]">
                        {formatTrophyMetric(trophy)}
                      </span>
                      <span
                        className="font-mono"
                        style={{ color: isGoldUnlocked ? '#f5c451' : catAccent }}
                      >
                        {trophy.pct}%
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-panel)] ring-1 ring-white/10">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${trophy.pct}%`,
                          background: trophy.claimed
                            ? 'linear-gradient(90deg, #10b981, #00e701)'
                            : isGoldUnlocked
                              ? 'linear-gradient(90deg, #f5c451, #fde047)'
                              : `linear-gradient(90deg, ${catAccent}, #f5c451)`,
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Reward & Claim Action */}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/8 pt-3">
                  <div className="min-w-0 font-mono text-[11px] tabular-nums">
                    <strong className="block font-black text-[var(--accent-gold)]">
                      +{formatCredits(trophy.rewardGc)}
                    </strong>
                    <span className="text-[10px] font-bold text-sky-300">
                      +{trophy.rewardXp} VIP XP
                    </span>
                  </div>

                  {trophy.claimable ? (
                    <button
                      type="button"
                      onClick={() => handleClaimTrophy(trophy)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#00c74d] to-[#00e701] px-3 py-2 text-xs font-black text-[#04180b] shadow-[0_0_18px_rgba(0,231,1,0.34)] transition hover:brightness-110 active:scale-[0.98]"
                    >
                      <Gift className="h-3.5 w-3.5" />
                      Claim +{formatCompactGc(trophy.rewardGc)}
                    </button>
                  ) : trophy.claimed ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Collected
                    </span>
                  ) : (
                    <Link
                      to={
                        trophy.category === 'slots'
                          ? '/slots-lobby'
                          : trophy.category === 'tables'
                            ? '/live'
                            : trophy.category === 'markets'
                              ? '/pulse-markets'
                              : trophy.category === 'cs2'
                                ? '/cases'
                                : trophy.category === 'vip'
                                  ? '/vip'
                                  : '/originals'
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
                    >
                      <Gamepad2 className="h-3 w-3" />
                      Play →
                    </Link>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      </section>
    </main>
  )
}

export default ProfilePage
