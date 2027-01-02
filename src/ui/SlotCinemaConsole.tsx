import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BookOpen,
  Flame,
  Grid3X3,
  HelpCircle,
  Infinity as InfinityIcon,
  Maximize2,
  Minimize2,
  Minus,
  Music,
  Plus,
  Repeat,
  RotateCw,
  Search,
  Sliders,
  Sparkles,
  Square,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react'
import {
  audioEngine,
  bgmEngine,
  getAudioMixState,
  playSound,
  setMusicEnabled,
  startAmbientTheme,
  stopAmbientTheme,
  subscribeAudioMix,
} from '../core/audio'
import { openStudioJukebox } from './StudioJukeboxModal'
import { computeHuntSummary, useBonusHuntStore } from '../core/bonusHuntStore'
import { formatCredits, round2 } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../core/oddsModeStore'
import { useWalletStore } from '../core/walletStore'
import {
  STANDALONE_SLOT_IDS,
  slotTemplates,
  type SlotSpinSpeed,
  type SlotTemplateId,
} from '../engines/slot'

export type AutoSpinCount = 10 | 25 | 50 | 100 | 'infinite'

export interface AutoSpinConfig {
  count: AutoSpinCount
  stopOnBonus: boolean
  stopOnBigWin50x: boolean
  stopOnProfitEnabled: boolean
  stopOnProfitGc: number
  stopOnLossEnabled: boolean
  stopOnLossGc: number
}

export const DEFAULT_AUTO_SPIN_CONFIG: AutoSpinConfig = {
  count: 25,
  stopOnBonus: true,
  stopOnBigWin50x: true,
  stopOnProfitEnabled: false,
  stopOnProfitGc: 100,
  stopOnLossEnabled: false,
  stopOnLossGc: 100,
}

export interface SlotCinemaConsoleProps {
  currentSlotId: SlotTemplateId
  accentHex?: string
  balance: number
  lastWin: number
  winPulseKey?: number
  stake: number
  minStake?: number
  maxStake?: number
  onStakeChange: (next: number) => void
  ante: boolean
  anteLabel?: string
  anteMultiplier?: number
  onToggleAnte: () => void
  featureBuyCostGc: number
  featureBuyTierCount?: number
  onOpenFeatureBuy: () => void
  speed: SlotSpinSpeed
  onSelectSpeed: (speed: SlotSpinSpeed) => void
  spinning: boolean
  freeSpinsRemaining: number
  freeSpinsTotal: number
  holdAndWinRespinsLeft?: number | null
  onSpin: () => void
  onSlamStop: () => void
  onOpenPaytable: () => void
  onOpenBonusHunt: () => void
  onSelectSlot?: (slotId: SlotTemplateId) => void
  isFullscreen?: boolean
  onToggleFullscreen?: () => void
  autoActive: boolean
  autoRemaining: number | null
  autoConfig: AutoSpinConfig
  onAutoConfigChange: (next: AutoSpinConfig) => void
  onStartAuto: (config: AutoSpinConfig) => void
  onStopAuto: () => void
}

const ALL_SLOT_IDS: readonly SlotTemplateId[] = [...STANDALONE_SLOT_IDS, 'tome-of-life']
const totalSlotsCount = Object.keys(slotTemplates).length
const AUTO_COUNTS: readonly AutoSpinCount[] = [10, 25, 50, 100, 'infinite']
const STAKE_STEPS = [
  0.5, 1, 2, 5, 10, 20, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000,
  250000, 500000, 1000000, 2500000, 5000000,
]

interface QuickStakeChip {
  label: string
  amount: number
  isPct?: boolean
}

function formatCompactCredits(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  const abs = Math.abs(safe)
  const sign = safe < 0 ? '-' : ''
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2)}B GC`
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(2)}M GC`
  }
  return formatCredits(safe)
}

function getHighRollerQuickStakes(balance: number, minStake: number, maxCap: number): QuickStakeChip[] {
  const rawChips: QuickStakeChip[] =
    balance >= 1_000_000
      ? [
          { label: '1K', amount: 1_000 },
          { label: '10K', amount: 10_000 },
          { label: '50K', amount: 50_000 },
          { label: '100K', amount: 100_000 },
          { label: '1%', amount: Math.max(minStake, Math.round(balance * 0.01)), isPct: true },
          { label: '5%', amount: Math.max(minStake, Math.round(balance * 0.05)), isPct: true },
        ]
      : balance >= 50_000
        ? [
            { label: '100', amount: 100 },
            { label: '1K', amount: 1_000 },
            { label: '5K', amount: 5_000 },
            { label: '25K', amount: 25_000 },
            { label: '1%', amount: Math.max(minStake, Math.round(balance * 0.01)), isPct: true },
            { label: '5%', amount: Math.max(minStake, Math.round(balance * 0.05)), isPct: true },
          ]
        : balance >= 5_000
          ? [
              { label: '10', amount: 10 },
              { label: '50', amount: 50 },
              { label: '250', amount: 250 },
              { label: '1K', amount: 1_000 },
            ]
          : [
              { label: '1', amount: 1 },
              { label: '5', amount: 5 },
              { label: '25', amount: 25 },
              { label: '100', amount: 100 },
            ]

  return rawChips.map((chip) => ({
    ...chip,
    amount: round2(Math.min(maxCap, Math.max(minStake, chip.amount))),
  }))
}

function stepStakeValue(current: number, direction: -1 | 1, min: number, max: number): number {
  if (direction > 0) {
    const next = STAKE_STEPS.find((s) => s > current + 0.001)
    return Math.min(max, next ?? round2(current * 1.5))
  }
  for (let i = STAKE_STEPS.length - 1; i >= 0; i -= 1) {
    if (STAKE_STEPS[i] < current - 0.001) {
      return Math.max(min, STAKE_STEPS[i])
    }
  }
  return Math.max(min, round2(current / 2))
}

export function SlotCinemaConsole({
  currentSlotId,
  accentHex = '#38bdf8',
  balance,
  lastWin,
  winPulseKey = 0,
  stake,
  minStake = 0.5,
  maxStake,
  onStakeChange,
  ante,
  anteLabel = 'Ante',
  anteMultiplier = 1.5,
  onToggleAnte,
  featureBuyCostGc,
  featureBuyTierCount = 3,
  onOpenFeatureBuy,
  speed,
  onSelectSpeed,
  spinning,
  freeSpinsRemaining,
  freeSpinsTotal,
  holdAndWinRespinsLeft = null,
  onSpin,
  onSlamStop,
  onOpenPaytable,
  onOpenBonusHunt,
  onSelectSlot,
  isFullscreen = false,
  onToggleFullscreen,
  autoActive,
  autoRemaining,
  autoConfig,
  onAutoConfigChange,
  onStartAuto,
  onStopAuto,
}: SlotCinemaConsoleProps) {
  const navigate = useNavigate()
  const soundMuted = useWalletStore((s) => s.soundMuted)
  const bgmEnabled = useWalletStore((s) => s.bgmEnabled)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const setAudioPrefs = useWalletStore((s) => s.setAudioPrefs)
  const toggleBgm = useWalletStore((s) => s.toggleBgm)

  const queuedBonuses = useBonusHuntStore((s) => s.queuedBonuses)
  const collectMode = useBonusHuntStore((s) => s.collectMode)
  const huntSummary = useMemo(() => computeHuntSummary(queuedBonuses), [queuedBonuses])
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)

  const [autoOpen, setAutoOpen] = useState(false)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [switcherQuery, setSwitcherQuery] = useState('')
  const [stakeDraft, setStakeDraft] = useState(() => String(stake))
  const [winFlashing, setWinFlashing] = useState(false)
  const [slamRingFlash, setSlamRingFlash] = useState(false)
  const [mixSnapshot, setMixSnapshot] = useState(() => getAudioMixState())

  const autoPopoverRef = useRef<HTMLDivElement>(null)
  const autoMobilePopoverRef = useRef<HTMLDivElement>(null)
  const slamRingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const spinLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const spinLongPressTriggeredRef = useRef(false)

  const musicEnabled = bgmEnabled || mixSnapshot.musicEnabled
  const musicActive = musicEnabled && !soundMuted
  const activeAmbientLabel = musicActive && mixSnapshot.activeTheme ? mixSnapshot.activeTheme : 'off'

  useEffect(() => {
    if (bgmEnabled && !soundMuted) {
      startAmbientTheme(currentSlotId)
    } else {
      stopAmbientTheme()
    }
    setMixSnapshot(getAudioMixState())
  }, [bgmEnabled, currentSlotId, soundMuted])

  useEffect(() => {
    const syncMix = () => setMixSnapshot(getAudioMixState())
    return subscribeAudioMix(syncMix)
  }, [])

  useEffect(() => () => {
    stopAmbientTheme()
    if (slamRingTimerRef.current) clearTimeout(slamRingTimerRef.current)
    if (spinLongPressTimerRef.current) clearTimeout(spinLongPressTimerRef.current)
  }, [])

  useEffect(() => {
    setStakeDraft(String(stake))
  }, [stake])

  useEffect(() => {
    if (lastWin <= 0) {
      setWinFlashing(false)
      return
    }
    setWinFlashing(true)
    const t = setTimeout(() => setWinFlashing(false), 1600)
    return () => clearTimeout(t)
  }, [lastWin, winPulseKey])

  useEffect(() => {
    if (!autoOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAutoOpen(false)
    }
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      const insideDesktop = autoPopoverRef.current?.contains(target) ?? false
      const insideMobile = autoMobilePopoverRef.current?.contains(target) ?? false
      if (!insideDesktop && !insideMobile) {
        setAutoOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onMouseDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onMouseDown)
    }
  }, [autoOpen])

  useEffect(() => {
    if (!switcherOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSwitcherOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [switcherOpen])

  const filteredSlots = useMemo(() => {
    const q = switcherQuery.trim().toLowerCase()
    if (!q) return ALL_SLOT_IDS
    return ALL_SLOT_IDS.filter((id) => {
      const tpl = slotTemplates[id]
      return (
        tpl.title.toLowerCase().includes(q) ||
        tpl.mechanicBadge.toLowerCase().includes(q) ||
        tpl.volatility.toLowerCase().includes(q)
      )
    })
  }, [switcherQuery])

  const effectiveMaxStake = useMemo(
    () => maxStake ?? Math.max(5000, round2(Math.max(minStake, balance))),
    [balance, maxStake, minStake],
  )
  const quickStakes = useMemo(
    () => getHighRollerQuickStakes(balance, minStake, effectiveMaxStake),
    [balance, effectiveMaxStake, minStake],
  )

  const commitStake = (raw: string) => {
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setStakeDraft(String(stake))
      return
    }
    const clamped = round2(Math.min(effectiveMaxStake, Math.max(minStake, parsed)))
    onStakeChange(clamped)
    setStakeDraft(String(clamped))
  }

  const adjustStake = (nextVal: number) => {
    if (spinning || freeSpinsRemaining > 0 || autoActive) return
    playSound('click')
    const clamped = round2(Math.min(effectiveMaxStake, Math.max(minStake, nextVal)))
    onStakeChange(clamped)
  }

  const handleToggleSound = () => {
    const nextMuted = !soundMuted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
    if (nextMuted) {
      stopAmbientTheme()
    } else {
      const mix = getAudioMixState()
      if (bgmEnabled || mix.musicEnabled) {
        startAmbientTheme(currentSlotId)
      }
      playSound('click')
    }
    setMixSnapshot(getAudioMixState())
  }

  const handleToggleBgm = () => {
    const mix = getAudioMixState()
    const nextEnabled = !(bgmEnabled || mix.musicEnabled)
    if (bgmEnabled !== nextEnabled) {
      toggleBgm()
    }
    if (nextEnabled) {
      setMusicEnabled(true)
      bgmEngine.setEnabled(true)
      if (!soundMuted) {
        startAmbientTheme(currentSlotId)
      }
    } else {
      stopAmbientTheme()
      setMusicEnabled(false)
      bgmEngine.setEnabled(false)
    }
    setMixSnapshot(getAudioMixState())
    playSound('click')
  }

  const handlePickSlot = (id: SlotTemplateId) => {
    playSound('click')
    setSwitcherOpen(false)
    if (id === currentSlotId) return
    if (onSelectSlot && id !== 'tome-of-life' && currentSlotId !== 'tome-of-life') {
      onSelectSlot(id)
      return
    }
    navigate(id === 'tome-of-life' ? '/tome-of-life' : `/${id}`)
  }

  const isFreeSpins = freeSpinsRemaining > 0
  const isHoldAndWin = typeof holdAndWinRespinsLeft === 'number'
  const controlsLocked = spinning || isFreeSpins || isHoldAndWin || autoActive
  const freeSpinCurrent = isFreeSpins
    ? Math.max(1, freeSpinsTotal - freeSpinsRemaining + 1)
    : 0
  const freeSpinDenom = Math.max(freeSpinsTotal, freeSpinsRemaining)

  const handlePrimarySpinClick = () => {
    if (spinLongPressTriggeredRef.current) {
      spinLongPressTriggeredRef.current = false
      return
    }
    if (spinning && !isHoldAndWin) {
      triggerHaptic('slamStop')
      setSlamRingFlash(true)
      if (slamRingTimerRef.current) clearTimeout(slamRingTimerRef.current)
      slamRingTimerRef.current = setTimeout(() => {
        slamRingTimerRef.current = null
        setSlamRingFlash(false)
      }, 280)
      onSlamStop()
      return
    }
    triggerHaptic('tap')
    onSpin()
  }

  const clearSpinLongPress = () => {
    if (spinLongPressTimerRef.current) {
      clearTimeout(spinLongPressTimerRef.current)
      spinLongPressTimerRef.current = null
    }
  }

  const handleMobileSpinPointerDown = () => {
    clearSpinLongPress()
    spinLongPressTriggeredRef.current = false
    spinLongPressTimerRef.current = setTimeout(() => {
      spinLongPressTimerRef.current = null
      spinLongPressTriggeredRef.current = true
      triggerHaptic('teasePulse')
      playSound('click')
      if (autoActive) {
        onStopAuto()
      } else if (speed === 'normal') {
        onSelectSpeed('turbo')
      } else if (!spinning && !isFreeSpins && !isHoldAndWin) {
        onStartAuto(autoConfig)
      } else {
        onSelectSpeed('normal')
      }
    }, 450)
  }

  const handleCycleMobileSpeed = () => {
    playSound('click')
    const nextSpeed: SlotSpinSpeed =
      speed === 'normal'
        ? 'turbo'
        : speed === 'turbo'
          ? 'super-turbo'
          : 'normal'
    onSelectSpeed(nextSpeed)
  }

  const autoSpinPopoverContent =
    autoOpen && !autoActive ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Smart auto-spin settings"
        className="fixed inset-x-3 bottom-24 z-50 mx-auto w-[min(320px,calc(100vw-1.5rem))] rounded-2xl border border-white/15 bg-[#0b101e]/98 p-4 shadow-[0_22px_54px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:absolute sm:inset-x-auto sm:bottom-12 sm:right-0 sm:mx-0 sm:w-[min(320px,calc(100vw-2rem))]"
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-300">
              Smart Auto-Spin
            </p>
            <h3 className="text-sm font-black text-white">Auto-Spin Rules</h3>
          </div>
          <button
            type="button"
            onClick={() => setAutoOpen(false)}
            aria-label="Close auto-spin popover"
            className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-3">
          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Number of Spins
          </p>
          <div className="grid grid-cols-5 gap-1.5">
            {AUTO_COUNTS.map((cnt) => (
              <button
                key={String(cnt)}
                type="button"
                onClick={() => {
                  playSound('click')
                  onAutoConfigChange({ ...autoConfig, count: cnt })
                }}
                className={`flex h-8 items-center justify-center rounded-lg border text-xs font-black tabular-nums transition ${
                  autoConfig.count === cnt
                    ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25'
                }`}
              >
                {cnt === 'infinite' ? <InfinityIcon className="h-4 w-4" /> : cnt}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3.5 space-y-2">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-xs">
            <span className="font-semibold text-slate-200">Stop on Bonus</span>
            <input
              type="checkbox"
              checked={autoConfig.stopOnBonus}
              onChange={(e) =>
                onAutoConfigChange({ ...autoConfig, stopOnBonus: e.target.checked })
              }
              className="h-4 w-4 accent-emerald-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-xs">
            <span className="font-semibold text-slate-200">Stop on Big Win ≥ 50×</span>
            <input
              type="checkbox"
              checked={autoConfig.stopOnBigWin50x}
              onChange={(e) =>
                onAutoConfigChange({ ...autoConfig, stopOnBigWin50x: e.target.checked })
              }
              className="h-4 w-4 accent-emerald-400"
            />
          </label>

          <div className="rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-xs">
            <label className="flex cursor-pointer items-center justify-between">
              <span className="font-semibold text-slate-200">Stop on Profit Limit</span>
              <input
                type="checkbox"
                checked={autoConfig.stopOnProfitEnabled}
                onChange={(e) =>
                  onAutoConfigChange({
                    ...autoConfig,
                    stopOnProfitEnabled: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-emerald-400"
              />
            </label>
            {autoConfig.stopOnProfitEnabled && (
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[10px] font-bold text-slate-400">+GC</span>
                <input
                  type="number"
                  min={1}
                  step={10}
                  value={autoConfig.stopOnProfitGc}
                  onChange={(e) =>
                    onAutoConfigChange({
                      ...autoConfig,
                      stopOnProfitGc: Math.max(1, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full rounded-lg border border-white/12 bg-black/50 px-2.5 py-1 text-xs font-bold text-emerald-300 tabular-nums outline-none"
                />
              </div>
            )}
          </div>

          <div className="rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-xs">
            <label className="flex cursor-pointer items-center justify-between">
              <span className="font-semibold text-slate-200">Stop on Loss Limit</span>
              <input
                type="checkbox"
                checked={autoConfig.stopOnLossEnabled}
                onChange={(e) =>
                  onAutoConfigChange({
                    ...autoConfig,
                    stopOnLossEnabled: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-rose-400"
              />
            </label>
            {autoConfig.stopOnLossEnabled && (
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[10px] font-bold text-slate-400">-GC</span>
                <input
                  type="number"
                  min={1}
                  step={10}
                  value={autoConfig.stopOnLossGc}
                  onChange={(e) =>
                    onAutoConfigChange({
                      ...autoConfig,
                      stopOnLossGc: Math.max(1, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full rounded-lg border border-white/12 bg-black/50 px-2.5 py-1 text-xs font-bold text-rose-300 tabular-nums outline-none"
                />
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={spinning || isFreeSpins || isHoldAndWin}
          onClick={() => {
            playSound('click')
            setAutoOpen(false)
            onStartAuto(autoConfig)
          }}
          className="mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 px-4 py-2.5 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-110 disabled:opacity-40"
        >
          <Repeat className="h-3.5 w-3.5" />
          Start Auto-Spin ({autoConfig.count === 'infinite' ? '∞' : autoConfig.count})
        </button>
      </div>
    ) : null

  return (
    <>
      <div
        className="sticky bottom-0 z-30 overflow-x-clip border-t border-white/12 bg-[var(--bg-panel)]/95 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-md sm:px-3 sm:py-1.5 sm:pb-1.5 md:static md:z-auto md:bg-gradient-to-b md:from-[#111829] md:via-[#0a0f1c] md:to-[#060912]"
        aria-label="Slot cinema control console"
      >
        <style>{`
          @keyframes gampoSpinChargeOrbit {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
          @keyframes gampoSlamRingBurst {
            0% { transform: scale(0.92); opacity: 0.95; }
            100% { transform: scale(1.32); opacity: 0; }
          }
        `}</style>
        {/* MOBILE THUMB-ZONE BOTTOM SPIN DECK (< 640px) */}
        <div
          ref={autoMobilePopoverRef}
          data-mobile-thumb-deck="true"
          className="flex flex-col gap-1.5 sm:hidden"
        >
          {/* Compact utility micro-strip (keeps 100% of secondary features accessible on phones) */}
          <div className="flex min-w-0 items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={onOpenPaytable}
                aria-label="Open rules and paytable"
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-1.5 text-[10px] font-bold text-slate-200"
              >
                <BookOpen className="h-3.5 w-3.5 text-amber-300" />
                <span>Info</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  document.dispatchEvent(new CustomEvent('gampo:open-guide', { detail: { tab: 'features' } }))
                }}
                aria-label="Open studio feature guide"
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/12 px-1.5 text-[10px] font-bold text-sky-200"
              >
                <HelpCircle className="h-3.5 w-3.5 text-sky-300" />
                <span>Guide</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  setSwitcherOpen(true)
                }}
                aria-label={`Open ${totalSlotsCount} slots quick switcher`}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-1.5 text-[10px] font-bold text-slate-200"
              >
                <Grid3X3 className="h-3.5 w-3.5 text-sky-300" />
                <span>Slots</span>
              </button>
              <button
                type="button"
                disabled={isFreeSpins || isHoldAndWin}
                onClick={() => {
                  playSound('click')
                  onToggleAnte()
                }}
                aria-pressed={ante}
                className={`inline-flex h-7 min-w-0 items-center gap-0.5 rounded-lg border px-1.5 text-[10px] font-extrabold transition disabled:opacity-40 ${
                  ante
                    ? 'border-amber-400/75 bg-amber-400/20 text-amber-200'
                    : 'border-white/10 bg-white/[0.04] text-slate-300'
                }`}
              >
                <Flame className={`h-3 w-3 shrink-0 ${ante ? 'text-amber-300' : 'text-slate-400'}`} />
                <span className="truncate">{anteLabel}</span>
                <span className="shrink-0 tabular-nums">{anteMultiplier}×</span>
              </button>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={handleToggleSound}
                aria-label={soundMuted ? 'Unmute sound effects' : 'Mute sound effects'}
                aria-pressed={!soundMuted}
                className={`grid h-7 w-7 place-items-center rounded-lg border ${
                  soundMuted
                    ? 'border-white/8 bg-white/[0.02] text-slate-500'
                    : 'border-white/12 bg-white/[0.05] text-slate-200'
                }`}
              >
                {soundMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={handleToggleBgm}
                aria-label={musicEnabled ? 'Disable slot BGM' : 'Enable slot BGM'}
                aria-pressed={musicActive}
                data-ambient-theme={activeAmbientLabel}
                className={`grid h-7 w-7 place-items-center rounded-lg border ${
                  musicActive
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/8 bg-white/[0.02] text-slate-500'
                }`}
              >
                <Music className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  openStudioJukebox()
                }}
                aria-label="Open Studio Jukebox & Audio Mixer"
                title="Studio Jukebox & Audio Mixer"
                className="grid h-7 w-7 place-items-center rounded-lg border border-amber-400/30 bg-amber-400/10 text-amber-300"
              >
                <Sliders className="h-3.5 w-3.5" />
              </button>
              {onToggleFullscreen && (
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    onToggleFullscreen()
                  }}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  aria-pressed={isFullscreen}
                  className="grid h-7 w-7 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-200"
                >
                  {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>
          </div>

          {/* Row 1: Compact Balance + Last Win + (- Stake +) Stepper */}
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-stretch gap-1.5">
            <div className="min-w-0 rounded-xl border border-white/10 bg-[#050811]/90 px-2 py-1.5 shadow-inner">
              <span className="block text-[8px] font-black uppercase tracking-[0.14em] text-slate-400">
                Balance
              </span>
              <span
                title={formatCredits(balance)}
                className="block truncate text-xs font-black text-white tabular-nums"
              >
                {formatCompactCredits(balance)}
              </span>
            </div>

            <div
              className={`min-w-0 rounded-xl border px-2 py-1.5 shadow-inner transition-all duration-300 ${
                winFlashing
                  ? 'border-emerald-400/75 bg-emerald-500/20 shadow-[0_0_16px_rgba(16,185,129,0.3)]'
                  : lastWin > 0
                    ? 'border-amber-400/40 bg-amber-500/10'
                    : 'border-white/10 bg-[#050811]/90'
              }`}
            >
              <span className="block text-[8px] font-black uppercase tracking-[0.14em] text-slate-400">
                Last Win
              </span>
              <span
                title={formatCredits(lastWin)}
                className={`block truncate text-xs font-black tabular-nums ${
                  winFlashing
                    ? 'text-emerald-200'
                    : lastWin > 0
                      ? 'text-amber-300'
                      : 'text-slate-300'
                }`}
              >
                {formatCompactCredits(lastWin)}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-white/12 bg-[#050811]/95 p-1 shadow-inner">
              <button
                type="button"
                disabled={controlsLocked || stake <= minStake}
                onClick={() => adjustStake(stepStakeValue(stake, -1, minStake, effectiveMaxStake))}
                aria-label="Decrease stake"
                className="grid h-7 w-7 place-items-center rounded-lg bg-white/[0.07] text-slate-200 active:scale-95 disabled:opacity-35"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <div className="flex flex-col items-center px-0.5">
                <span className="text-[7.5px] font-black uppercase tracking-[0.14em] text-slate-400">
                  Stake
                </span>
                <input
                  type="number"
                  min={minStake}
                  max={effectiveMaxStake}
                  step="0.5"
                  disabled={controlsLocked}
                  value={stakeDraft}
                  onChange={(e) => setStakeDraft(e.target.value)}
                  onBlur={() => commitStake(stakeDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitStake(stakeDraft)
                      ;(e.target as HTMLInputElement).blur()
                    }
                  }}
                  aria-label="Mobile bet amount in GC"
                  className="w-13 bg-transparent text-center text-[11px] font-black text-white tabular-nums outline-none disabled:opacity-50"
                />
              </div>
              <button
                type="button"
                disabled={controlsLocked || stake >= effectiveMaxStake}
                onClick={() => adjustStake(stepStakeValue(stake, 1, minStake, effectiveMaxStake))}
                aria-label="Increase stake"
                className="grid h-7 w-7 place-items-center rounded-lg bg-white/[0.07] text-slate-200 active:scale-95 disabled:opacity-35"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Adaptive Mobile Quick-Stake Strip (always rendered with fixed height for 0px shift) */}
          <div
            data-high-roller-quick-stakes="mobile"
            role="group"
            aria-label="Quick bet presets"
            className={`grid h-6 w-full gap-1 ${
              quickStakes.length === 6 ? 'grid-cols-6' : 'grid-cols-4'
            }`}
          >
            {quickStakes.map((chip) => {
              const isSelected = Math.abs(stake - chip.amount) < 0.01
              const disabled = controlsLocked || chip.amount > balance
              return (
                <button
                  key={chip.label}
                  type="button"
                  disabled={disabled}
                  title={`Set bet to ${formatCredits(chip.amount)}`}
                  aria-label={`Quick bet ${chip.label} (${formatCredits(chip.amount)})`}
                  onClick={() => adjustStake(chip.amount)}
                  className={`h-6 min-w-0 truncate rounded-lg border px-1 text-[10px] font-black tabular-nums transition active:scale-95 disabled:opacity-35 ${
                    isSelected
                      ? 'border-amber-300/80 bg-amber-400/25 text-amber-200'
                      : chip.isPct
                        ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-300'
                        : 'border-white/10 bg-white/[0.05] text-slate-200'
                  }`}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>

          {/* Row 2: Quick Feature Buy / Auto / Turbo / Hunt pills + Giant Ergonomic Circular SPIN (h-14 w-14) */}
          <div className="flex items-center justify-between gap-2">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={controlsLocked}
                onClick={onOpenFeatureBuy}
                className="inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-xl border border-violet-300/55 bg-gradient-to-r from-violet-600/35 via-fuchsia-600/25 to-amber-500/25 px-2 text-[11px] font-black text-white shadow-[0_0_14px_rgba(168,85,247,0.22)] active:scale-95 disabled:opacity-40"
              >
                <Sparkles className="h-3 w-3 shrink-0 text-amber-300" />
                <span className="truncate">Feature Buy</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  if (autoActive) {
                    onStopAuto()
                  } else {
                    setAutoOpen((v) => !v)
                  }
                }}
                aria-expanded={autoOpen}
                aria-label={autoActive ? 'Stop auto spin' : 'Configure smart auto spin'}
                className={`inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-xl border px-2 text-[11px] font-extrabold active:scale-95 ${
                  autoActive
                    ? 'border-rose-400/70 bg-rose-500/20 text-rose-200'
                    : autoOpen
                      ? 'border-sky-400/65 bg-sky-500/15 text-sky-200'
                      : 'border-white/12 bg-white/[0.05] text-slate-200'
                }`}
              >
                <Repeat className={`h-3 w-3 shrink-0 ${autoActive ? 'animate-spin' : ''}`} />
                <span className="truncate tabular-nums">
                  {autoActive ? `STOP (${autoRemaining === null ? '∞' : autoRemaining})` : 'Auto'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCycleMobileSpeed}
                aria-label={`Spin speed: ${
                  speed === 'super-turbo' || speed === 'instant'
                    ? 'Super Turbo'
                    : speed === 'turbo'
                      ? 'Turbo'
                      : 'Normal'
                }. Tap to cycle`}
                className={`inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-xl border px-2 text-[11px] font-extrabold active:scale-95 ${
                  speed !== 'normal'
                    ? 'border-amber-400/65 bg-amber-400/20 text-amber-200'
                    : 'border-white/12 bg-white/[0.05] text-slate-200'
                }`}
              >
                <Zap className={`h-3 w-3 shrink-0 ${speed !== 'normal' ? 'fill-current text-amber-300' : 'text-slate-400'}`} />
                <span className="truncate">
                  {speed === 'normal'
                    ? 'Normal'
                    : speed === 'turbo'
                      ? 'Turbo'
                      : 'Super Turbo'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  onOpenBonusHunt()
                }}
                aria-label="Open session telemetry and bonus hunt"
                className={`inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-xl border px-2 text-[11px] font-extrabold active:scale-95 ${
                  huntSummary.queuedCount > 0 || collectMode
                    ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
                    : 'border-white/12 bg-white/[0.05] text-slate-200'
                }`}
              >
                <Trophy className="h-3 w-3 shrink-0 text-amber-300" />
                <span className="truncate">Hunt</span>
                {huntSummary.queuedCount > 0 && (
                  <span className="rounded-full bg-amber-400 px-1 py-0.5 text-[9px] font-black leading-none text-slate-950 tabular-nums">
                    {huntSummary.queuedCount}
                  </span>
                )}
              </button>
            </div>

            {/* Giant Ergonomic Circular Mobile SPIN Button (h-14 w-14 thumb target) with Glowing Energy Charge Ring */}
            <div className="relative flex h-[62px] w-[62px] shrink-0 items-center justify-center">
              <svg
                aria-hidden="true"
                viewBox="0 0 68 68"
                className="pointer-events-none absolute inset-0 h-full w-full"
                style={{
                  animation:
                    spinning && !reducedMotion
                      ? 'gampoSpinChargeOrbit 0.85s linear infinite'
                      : undefined,
                }}
              >
                <circle
                  cx="34"
                  cy="34"
                  r="31"
                  fill="none"
                  stroke={spinning ? 'rgba(244,63,94,0.28)' : `${accentHex}38`}
                  strokeWidth="2.5"
                />
                <circle
                  cx="34"
                  cy="34"
                  r="31"
                  fill="none"
                  stroke={
                    isHoldAndWin || isFreeSpins
                      ? '#fde047'
                      : spinning
                        ? '#fb7185'
                        : accentHex
                  }
                  strokeWidth={spinning ? '3.4' : '2.4'}
                  strokeLinecap="round"
                  strokeDasharray={spinning ? '62 132' : '195 0'}
                  opacity={spinning ? 0.96 : 0.58}
                  style={{
                    filter: `drop-shadow(0 0 ${spinning ? '6px' : '3px'} ${
                      isHoldAndWin || isFreeSpins
                        ? '#fde047'
                        : spinning
                          ? '#f43f5e'
                          : accentHex
                    })`,
                  }}
                />
              </svg>
              {slamRingFlash && !reducedMotion && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full border-2 border-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.9)]"
                  style={{ animation: 'gampoSlamRingBurst 260ms ease-out forwards' }}
                />
              )}
              <button
                type="button"
                data-testid="slot-spin-btn-mobile"
                onPointerDown={handleMobileSpinPointerDown}
                onPointerUp={clearSpinLongPress}
                onPointerCancel={clearSpinLongPress}
                onPointerLeave={clearSpinLongPress}
                onContextMenu={(e) => e.preventDefault()}
                onClick={handlePrimarySpinClick}
                aria-label={
                  isHoldAndWin
                    ? `Respin vault (${holdAndWinRespinsLeft} left)`
                    : isFreeSpins
                      ? `Free spin ${freeSpinCurrent} of ${freeSpinDenom}`
                      : spinning
                        ? 'Slam stop reels'
                        : 'Spin reels'
                }
                style={
                  !spinning && !isFreeSpins && !isHoldAndWin
                    ? {
                        boxShadow: `0 0 24px ${accentHex}66, inset 0 1px 1px rgba(255,255,255,0.4)`,
                      }
                    : undefined
                }
                className={`group relative flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full border-2 font-black tracking-wide transition-all duration-150 active:scale-95 ${
                  isHoldAndWin
                    ? 'border-amber-200 bg-gradient-to-b from-amber-300 via-amber-500 to-orange-600 text-slate-950 shadow-[0_0_24px_rgba(251,191,36,0.65)]'
                    : isFreeSpins
                      ? 'border-amber-200 bg-gradient-to-b from-yellow-300 via-amber-400 to-amber-600 text-slate-950 shadow-[0_0_24px_rgba(251,191,36,0.6)]'
                      : spinning
                        ? 'border-rose-300 bg-gradient-to-b from-rose-500 via-red-600 to-rose-800 text-white shadow-[0_0_24px_rgba(244,63,94,0.65)]'
                        : 'border-emerald-200/90 bg-gradient-to-b from-emerald-300 via-emerald-500 to-teal-700 text-slate-950'
                }`}
              >
                {isHoldAndWin ? (
                  <>
                    <RotateCw className="h-4 w-4 animate-spin" />
                    <span className="mt-0.5 text-[8px] font-black uppercase leading-none">
                      RS {holdAndWinRespinsLeft}/3
                    </span>
                  </>
                ) : isFreeSpins ? (
                  <>
                    <span className="text-[8px] font-black uppercase tracking-wider leading-none">
                      FREE
                    </span>
                    <span className="mt-0.5 text-xs font-black leading-none tabular-nums">
                      {freeSpinCurrent}/{freeSpinDenom}
                    </span>
                  </>
                ) : spinning ? (
                  <>
                    <Square className="h-4 w-4 fill-current" />
                    <span className="mt-0.5 text-[9px] font-black uppercase leading-none">STOP</span>
                  </>
                ) : (
                  <>
                    <RotateCw className="h-5 w-5" />
                    <span className="mt-0.5 text-[9px] font-black uppercase leading-none">SPIN</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {autoSpinPopoverContent}
        </div>

        {/* DESKTOP / TABLET FULL CINEMA CONSOLE (>= 640px) */}
        <div className="hidden flex-col gap-1.5 sm:flex xl:flex-row xl:items-center xl:justify-between xl:gap-2">
          {/* LEFT CONTROLS: Rules, Audio/BGM, Jukebox, Bonus Hunt, Slots, Fullscreen */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 xl:justify-start">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onOpenPaytable}
                title="Rules & Paytable"
                aria-label="Open rules and paytable"
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-2 text-[11px] font-bold text-slate-200 transition hover:border-amber-300/45 hover:bg-amber-400/10 hover:text-amber-200"
              >
                <BookOpen className="h-3.5 w-3.5 text-amber-300" />
                <span className="hidden sm:inline">Paytable</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  document.dispatchEvent(new CustomEvent('gampo:open-guide', { detail: { tab: 'features' } }))
                }}
                title="Studio Feature Guide"
                aria-label="Open studio feature guide"
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-sky-400/35 bg-sky-500/12 px-2 text-[11px] font-bold text-sky-200 transition hover:border-sky-300/70 hover:bg-sky-400/22 hover:text-white"
              >
                <HelpCircle className="h-3.5 w-3.5 text-sky-300" />
                <span className="hidden sm:inline">Guide</span>
              </button>

              <button
                type="button"
                onClick={handleToggleSound}
                title={soundMuted ? 'Unmute SFX' : 'Mute SFX'}
                aria-label={soundMuted ? 'Unmute sound effects' : 'Mute sound effects'}
                aria-pressed={!soundMuted}
                className={`grid h-8 w-8 place-items-center rounded-xl border transition ${
                  soundMuted
                    ? 'border-white/8 bg-white/[0.02] text-slate-500 hover:text-slate-200'
                    : 'border-white/12 bg-white/[0.05] text-slate-200 hover:border-white/25 hover:text-white'
                }`}
              >
                {soundMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>

              <button
                type="button"
                onClick={handleToggleBgm}
                title={
                  musicActive
                    ? `Disable Studio Music (${mixSnapshot.activeTheme ?? 'ambient'} bed)`
                    : 'Enable Studio Music & Ambient Bed'
                }
                aria-label={musicEnabled ? 'Disable slot BGM' : 'Enable slot BGM'}
                aria-pressed={musicActive}
                data-ambient-theme={activeAmbientLabel}
                className={`grid h-8 w-8 place-items-center rounded-xl border transition ${
                  musicActive
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.22)]'
                    : 'border-white/8 bg-white/[0.02] text-slate-500 hover:text-slate-200'
                }`}
              >
                <Music className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  openStudioJukebox()
                }}
                title="Studio Jukebox & Audio Mixer"
                aria-label="Open Studio Jukebox & Audio Mixer"
                className="grid h-8 w-8 place-items-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-300 transition hover:border-amber-300/65 hover:bg-amber-400/20 hover:text-amber-200"
              >
                <Sliders className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  onOpenBonusHunt()
                }}
                title="Session Telemetry & Multi-Slot Bonus Hunt"
                aria-label="Open session telemetry and bonus hunt"
                className={`relative inline-flex h-8 items-center gap-1 rounded-xl border px-2 text-[11px] font-extrabold transition ${
                  huntSummary.queuedCount > 0 || collectMode
                    ? 'border-amber-400/55 bg-amber-500/15 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.22)]'
                    : 'border-white/10 bg-white/[0.04] text-slate-200 hover:border-amber-300/40 hover:text-amber-200'
                }`}
              >
                <Trophy className="h-3.5 w-3.5 text-amber-300" />
                <span className="hidden md:inline xl:hidden 2xl:inline">Hunt</span>
                {huntSummary.queuedCount > 0 && (
                  <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[9.5px] font-black leading-none text-slate-950 tabular-nums">
                    {huntSummary.queuedCount}
                  </span>
                )}
                {collectMode && huntSummary.queuedCount === 0 && (
                  <span className="h-2 w-2 animate-pulse rounded-full bg-amber-300" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  setSwitcherOpen(true)
                }}
                title={`Switch between all ${totalSlotsCount} slots`}
                aria-label={`Open ${totalSlotsCount} slots quick switcher`}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-2 text-[11px] font-bold text-slate-200 transition hover:border-sky-400/45 hover:bg-sky-500/10 hover:text-sky-200"
              >
                <Grid3X3 className="h-3.5 w-3.5 text-sky-300" />
                <span className="hidden sm:inline">{totalSlotsCount} Slots</span>
              </button>

              {onToggleFullscreen && (
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    onToggleFullscreen()
                  }}
                  title={isFullscreen ? 'Exit Fullscreen' : 'Cinema Fullscreen'}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  aria-pressed={isFullscreen}
                  className="grid h-8 w-8 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-200 transition hover:border-white/25 hover:bg-white/10 hover:text-white"
                >
                  {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>
          </div>

          {/* CENTER READOUTS, STAKE CLUSTER & INLINE COMPACT VIP STAKES */}
          <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {/* Balance & Last Win Readouts */}
              <div className="grid grid-cols-2 gap-1.5">
                <div className="min-w-[94px] rounded-xl border border-white/10 bg-[#050811]/90 px-2.5 py-0.5 shadow-inner">
                  <span className="block text-[8px] font-black uppercase tracking-[0.16em] text-slate-400">
                    Balance (GC)
                  </span>
                  <span
                    title={formatCredits(balance)}
                    className="block truncate text-xs font-black text-white tabular-nums"
                  >
                    {formatCompactCredits(balance)}
                  </span>
                </div>

                <div
                  className={`min-w-[94px] rounded-xl border px-2.5 py-0.5 shadow-inner transition-all duration-300 ${
                    winFlashing
                      ? 'border-emerald-400/75 bg-emerald-500/20 shadow-[0_0_24px_rgba(16,185,129,0.35)]'
                      : lastWin > 0
                        ? 'border-amber-400/40 bg-amber-500/10'
                        : 'border-white/10 bg-[#050811]/90'
                  }`}
                >
                  <span className="block text-[8px] font-black uppercase tracking-[0.16em] text-slate-400">
                    Last Win (GC)
                  </span>
                  <span
                    title={formatCredits(lastWin)}
                    className={`block truncate text-xs font-black tabular-nums ${
                      winFlashing
                        ? 'text-emerald-200'
                        : lastWin > 0
                          ? 'text-amber-300'
                          : 'text-slate-300'
                    }`}
                  >
                    {formatCompactCredits(lastWin)}
                  </span>
                </div>
              </div>

              {/* Stake Stepper (-, editable GC input, +, 1/2, 2x) */}
              <div className="flex items-center gap-0.5 rounded-xl border border-white/12 bg-[#050811]/95 p-0.5 shadow-inner">
                <button
                  type="button"
                  disabled={controlsLocked || stake <= minStake}
                  onClick={() => adjustStake(stepStakeValue(stake, -1, minStake, effectiveMaxStake))}
                  aria-label="Decrease stake"
                  className="grid h-7 w-7 place-items-center rounded-lg bg-white/[0.06] text-slate-200 transition hover:bg-white/15 disabled:opacity-35"
                >
                  <Minus className="h-3 w-3" />
                </button>

                <div className="flex flex-col items-center px-1">
                  <label
                    htmlFor={`cinema-stake-${currentSlotId}`}
                    className="text-[7.5px] font-black uppercase tracking-[0.18em] text-slate-400 leading-none"
                  >
                    Stake (GC)
                  </label>
                  <input
                    id={`cinema-stake-${currentSlotId}`}
                    type="number"
                    min={minStake}
                    max={effectiveMaxStake}
                    step="0.5"
                    disabled={controlsLocked}
                    value={stakeDraft}
                    onChange={(e) => setStakeDraft(e.target.value)}
                    onBlur={() => commitStake(stakeDraft)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitStake(stakeDraft)
                        ;(e.target as HTMLInputElement).blur()
                      }
                    }}
                    aria-label="Bet amount in GC"
                    className="w-16 bg-transparent text-center text-[11px] font-black text-white tabular-nums outline-none disabled:opacity-50"
                  />
                </div>

                <button
                  type="button"
                  disabled={controlsLocked || stake >= effectiveMaxStake}
                  onClick={() => adjustStake(stepStakeValue(stake, 1, minStake, effectiveMaxStake))}
                  aria-label="Increase stake"
                  className="grid h-7 w-7 place-items-center rounded-lg bg-white/[0.06] text-slate-200 transition hover:bg-white/15 disabled:opacity-35"
                >
                  <Plus className="h-3 w-3" />
                </button>

                <span className="mx-0.5 h-4 w-px bg-white/10" aria-hidden="true" />

                <button
                  type="button"
                  disabled={controlsLocked}
                  onClick={() => adjustStake(round2(stake / 2))}
                  className="h-7 rounded-lg bg-white/[0.05] px-1.5 text-[10.5px] font-extrabold text-slate-300 transition hover:bg-white/15 hover:text-white disabled:opacity-35"
                >
                  ½
                </button>
                <button
                  type="button"
                  disabled={controlsLocked}
                  onClick={() => adjustStake(round2(stake * 2))}
                  className="h-7 rounded-lg bg-white/[0.05] px-1.5 text-[10.5px] font-extrabold text-slate-300 transition hover:bg-white/15 hover:text-white disabled:opacity-35"
                >
                  2×
                </button>
              </div>

              {/* Compact Ante Boost Toggle + Glowing Feature Buy */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isFreeSpins || isHoldAndWin}
                  onClick={() => {
                    playSound('click')
                    onToggleAnte()
                  }}
                  aria-pressed={ante}
                  className={`inline-flex h-8 items-center gap-1 rounded-xl border px-2 text-[11px] font-extrabold transition disabled:opacity-40 ${
                    ante
                      ? 'border-amber-400/75 bg-amber-400/20 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.25)]'
                      : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-amber-300/40 hover:text-white'
                  }`}
                >
                  <Flame className={`h-3.5 w-3.5 ${ante ? 'text-amber-300' : 'text-slate-400'}`} />
                  <span>{anteLabel}</span>
                  <span className="rounded bg-black/40 px-1 py-0.5 text-[9.5px] font-black tabular-nums">
                    {anteMultiplier}×
                  </span>
                </button>

                <button
                  type="button"
                  disabled={controlsLocked}
                  onClick={onOpenFeatureBuy}
                  className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-violet-300/55 bg-gradient-to-r from-violet-600/35 via-fuchsia-600/25 to-amber-500/25 px-2.5 text-[11px] font-black text-white shadow-[0_0_20px_rgba(168,85,247,0.26)] transition hover:border-violet-200/80 hover:brightness-115 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className="whitespace-nowrap">Feature Buy</span>
                  <span
                    title={
                      featureBuyTierCount > 1
                        ? `${featureBuyTierCount} feature tiers from ${formatCredits(featureBuyCostGc)}`
                        : formatCredits(featureBuyCostGc)
                    }
                    className="hidden whitespace-nowrap rounded-md bg-black/45 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200 tabular-nums sm:inline"
                  >
                    {formatCompactCredits(featureBuyCostGc)}
                  </span>
                </button>
              </div>
            </div>

            {/* Inline Compact Quick-Stake Strip right below Stake / Ante / Feature Buy (fixed single row) */}
            <div
              data-high-roller-quick-stakes="desktop"
              role="group"
              aria-label="Quick bet presets"
              className="flex h-[22px] flex-nowrap items-center justify-center gap-1"
            >
              <span className="shrink-0 text-[8.5px] font-black uppercase tracking-[0.14em] text-amber-300/85">
                {balance >= 1_000_000 ? 'VIP Bets' : 'Quick Bets'}
              </span>
              <div className="flex flex-nowrap items-center gap-0.5">
                {quickStakes.map((chip) => {
                  const isSelected = Math.abs(stake - chip.amount) < 0.01
                  const disabled = controlsLocked || chip.amount > balance
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      disabled={disabled}
                      title={`Set bet to ${formatCredits(chip.amount)}`}
                      aria-label={`Quick bet ${chip.label} (${formatCredits(chip.amount)})`}
                      onClick={() => adjustStake(chip.amount)}
                      className={`h-[20px] min-w-[34px] rounded-md border px-1.5 text-[9.5px] font-black leading-none tabular-nums transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-35 ${
                        isSelected
                          ? 'border-amber-300/80 bg-amber-400/22 text-amber-200 shadow-[0_0_10px_rgba(251,191,36,0.22)]'
                          : chip.isPct
                            ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-300 hover:border-emerald-300/75 hover:bg-emerald-500/22'
                            : 'border-white/12 bg-white/[0.05] text-slate-200 hover:border-amber-300/50 hover:bg-white/[0.1] hover:text-white'
                      }`}
                    >
                      {chip.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* RIGHT SPIN CLUSTER: Speed Pills, Smart Auto-Spin Popover, Circular Spin Button */}
          <div className="flex shrink-0 items-center justify-between gap-2 xl:justify-end">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Unified 3-Mode Speed Pills (Normal / Turbo / Super Turbo) */}
              <div
                data-cabinet-speed-strip="true"
                className="inline-flex items-center rounded-xl border border-white/10 bg-[#050811]/90 p-0.5"
                role="group"
                aria-label="Spin speed"
              >
                {(
                  [
                    { id: 'normal' as const, label: 'Normal', active: speed === 'normal' },
                    { id: 'turbo' as const, label: 'Turbo', active: speed === 'turbo' },
                    {
                      id: 'super-turbo' as const,
                      label: 'Super Turbo',
                      active: speed === 'super-turbo' || speed === 'instant',
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-speed-mode={opt.id}
                    onClick={() => onSelectSpeed(opt.id)}
                    aria-pressed={opt.active}
                    className={`inline-flex h-7 items-center gap-0.5 whitespace-nowrap rounded-lg px-2 text-[10.5px] font-extrabold transition ${
                      opt.active
                        ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/55'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {opt.id !== 'normal' && <Zap className="h-3 w-3 fill-current" />}
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Smart Auto-Spin Trigger + Popover */}
              <div ref={autoPopoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    if (autoActive) {
                      onStopAuto()
                    } else {
                      setAutoOpen((v) => !v)
                    }
                  }}
                  aria-expanded={autoOpen}
                  aria-label={autoActive ? 'Stop auto spin' : 'Configure smart auto spin'}
                  className={`inline-flex h-8 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-extrabold transition ${
                    autoActive
                      ? 'border-rose-400/70 bg-rose-500/20 text-rose-200 shadow-[0_0_16px_rgba(244,63,94,0.28)]'
                      : autoOpen
                        ? 'border-sky-400/65 bg-sky-500/15 text-sky-200'
                        : 'border-white/12 bg-white/[0.05] text-slate-200 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <Repeat className={`h-3.5 w-3.5 ${autoActive ? 'animate-spin' : ''}`} />
                  {autoActive ? (
                    <span className="tabular-nums">
                      STOP ({autoRemaining === null ? '∞' : autoRemaining})
                    </span>
                  ) : (
                    <span>Auto</span>
                  )}
                </button>

                {autoSpinPopoverContent}
              </div>
            </div>

            {/* GLOWING CIRCULAR SPIN / STOP / FREE X/Y BUTTON WITH ANIMATED ENERGY CHARGE RING */}
            <div className="relative flex h-[64px] w-[64px] shrink-0 items-center justify-center sm:h-[68px] sm:w-[68px]">
              <svg
                aria-hidden="true"
                viewBox="0 0 74 74"
                data-spin-charge-ring={spinning ? 'charging' : 'ready'}
                className="pointer-events-none absolute inset-0 h-full w-full"
                style={{
                  animation:
                    spinning && !reducedMotion
                      ? 'gampoSpinChargeOrbit 0.85s linear infinite'
                      : undefined,
                }}
              >
                {/* Base ambient track */}
                <circle
                  cx="37"
                  cy="37"
                  r="33.5"
                  fill="none"
                  stroke={
                    isHoldAndWin || isFreeSpins
                      ? 'rgba(253,224,71,0.3)'
                      : spinning
                        ? 'rgba(244,63,94,0.26)'
                        : `${accentHex}34`
                  }
                  strokeWidth="2.6"
                />
                {/* Primary glowing charge arc */}
                <circle
                  cx="37"
                  cy="37"
                  r="33.5"
                  fill="none"
                  stroke={
                    isHoldAndWin || isFreeSpins
                      ? '#fde047'
                      : spinning
                        ? '#fb7185'
                        : accentHex
                  }
                  strokeWidth={spinning ? '3.6' : '2.4'}
                  strokeLinecap="round"
                  strokeDasharray={spinning ? '70 140' : '211 0'}
                  opacity={spinning ? 0.98 : 0.6}
                  style={{
                    filter: `drop-shadow(0 0 ${spinning ? '7px' : '4px'} ${
                      isHoldAndWin || isFreeSpins
                        ? '#fde047'
                        : spinning
                          ? '#f43f5e'
                          : accentHex
                    })`,
                  }}
                />
                {/* Secondary golden-white comet spark opposite arc during active spin */}
                {spinning && (
                  <circle
                    cx="37"
                    cy="37"
                    r="33.5"
                    fill="none"
                    stroke="#fff3bf"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeDasharray="18 192"
                    strokeDashoffset="-105"
                    style={{ filter: 'drop-shadow(0 0 6px #fef08a)' }}
                  />
                )}
              </svg>

              {/* Slam-stop impact shockwave flash */}
              {slamRingFlash && !reducedMotion && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full border-2 border-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.95)]"
                  style={{ animation: 'gampoSlamRingBurst 260ms ease-out forwards' }}
                />
              )}

              <button
                type="button"
                data-testid="slot-spin-btn"
                onClick={handlePrimarySpinClick}
                aria-label={
                  isHoldAndWin
                    ? `Respin vault (${holdAndWinRespinsLeft} left)`
                    : isFreeSpins
                      ? `Free spin ${freeSpinCurrent} of ${freeSpinDenom}`
                      : spinning
                        ? 'Slam stop reels'
                        : 'Spin reels'
                }
                style={
                  !spinning && !isFreeSpins && !isHoldAndWin
                    ? {
                        boxShadow: `0 0 24px ${accentHex}66, inset 0 1px 1px rgba(255,255,255,0.4)`,
                      }
                    : undefined
                }
                className={`group relative flex h-[56px] w-[56px] shrink-0 flex-col items-center justify-center rounded-full border-2 font-black tracking-wide transition-all duration-150 active:scale-95 sm:h-[58px] sm:w-[58px] ${
                  isHoldAndWin
                    ? 'border-amber-200 bg-gradient-to-b from-amber-300 via-amber-500 to-orange-600 text-slate-950 shadow-[0_0_26px_rgba(251,191,36,0.65)]'
                    : isFreeSpins
                      ? 'border-amber-200 bg-gradient-to-b from-yellow-300 via-amber-400 to-amber-600 text-slate-950 shadow-[0_0_28px_rgba(251,191,36,0.6)]'
                      : spinning
                        ? 'border-rose-300 bg-gradient-to-b from-rose-500 via-red-600 to-rose-800 text-white shadow-[0_0_26px_rgba(244,63,94,0.65)]'
                        : 'border-emerald-200/90 bg-gradient-to-b from-emerald-300 via-emerald-500 to-teal-700 text-slate-950 hover:brightness-110'
                }`}
              >
                {isHoldAndWin ? (
                  <>
                    <RotateCw className="h-4 w-4 animate-spin" />
                    <span className="mt-0.5 text-[8.5px] font-black uppercase leading-none">
                      RS {holdAndWinRespinsLeft}/3
                    </span>
                  </>
                ) : isFreeSpins ? (
                  <>
                    <span className="text-[8.5px] font-black uppercase tracking-wider leading-none">
                      FREE
                    </span>
                    <span className="mt-0.5 text-xs font-black leading-none tabular-nums">
                      {freeSpinCurrent}/{freeSpinDenom}
                    </span>
                  </>
                ) : spinning ? (
                  <>
                    <Square className="h-4 w-4 fill-current" />
                    <span className="mt-0.5 text-[9.5px] font-black uppercase leading-none">STOP</span>
                  </>
                ) : (
                  <>
                    <RotateCw className="h-5 w-5 transition-transform duration-300 group-hover:rotate-180" />
                    <span className="mt-0.5 text-[9.5px] font-black uppercase leading-none">SPIN</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* DYNAMIC SLOTS QUICK-SWITCHER DRAWER */}
      {switcherOpen && (
        <div
          className="fixed inset-0 z-[75] flex justify-start bg-black/70 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`${totalSlotsCount} slots quick switcher`}
          onClick={() => setSwitcherOpen(false)}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col border-r border-white/12 bg-gradient-to-b from-[#0d121f] via-[#090d17] to-[#060911] text-slate-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-300">
                    Studio Arcade
                  </p>
                  <span
                    className="rounded-full border px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider"
                    style={{
                      borderColor: `${oddsCfg.accentHex}66`,
                      background: `${oddsCfg.accentHex}1c`,
                      color: oddsCfg.accentHex,
                    }}
                  >
                    {oddsCfg.shortLabel} Odds
                  </span>
                </div>
                <h2 className="text-base font-black text-white">All {totalSlotsCount} Slots</h2>
              </div>
              <button
                type="button"
                onClick={() => setSwitcherOpen(false)}
                aria-label="Close slot switcher"
                className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-white/10 p-3">
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-2">
                <Search className="h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={switcherQuery}
                  onChange={(e) => setSwitcherQuery(e.target.value)}
                  placeholder={`Search ${totalSlotsCount} slots or mechanics...`}
                  className="w-full bg-transparent text-xs text-white placeholder:text-slate-500 outline-none"
                />
              </div>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
              {filteredSlots.map((id) => {
                const tpl = slotTemplates[id]
                const active = id === currentSlotId
                const liveRtpPct = oddsBoostedRtp(tpl.nominalRtpPct, oddsMode)
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handlePickSlot(id)}
                    className={`flex w-full items-center gap-3 rounded-xl border p-2 text-left transition ${
                      active
                        ? 'border-amber-400/65 bg-amber-500/15'
                        : 'border-white/8 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.07]'
                    }`}
                  >
                    <img
                      src={tpl.cover}
                      alt={tpl.title}
                      className="h-12 w-10 shrink-0 rounded-lg object-cover ring-1 ring-white/15"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-black text-white">{tpl.title}</span>
                        <span
                          className="shrink-0 text-[10px] font-extrabold"
                          style={{ color: tpl.atmosphere.accentHex }}
                        >
                          Max {tpl.maxWin}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-1.5">
                        <p className="truncate text-[11px] text-slate-400 tabular-nums">
                          {tpl.mechanicBadge} · {tpl.volatility} ·{' '}
                          <span className="font-bold" style={{ color: oddsCfg.accentHex }}>
                            {liveRtpPct.toFixed(1)}% RTP
                          </span>
                        </p>
                        <span
                          className="shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider"
                          style={{
                            borderColor: `${oddsCfg.accentHex}55`,
                            background: `${oddsCfg.accentHex}18`,
                            color: oddsCfg.accentHex,
                          }}
                        >
                          {oddsCfg.shortLabel}
                        </span>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </aside>
        </div>
      )}
    </>
  )
}
