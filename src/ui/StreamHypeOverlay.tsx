import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Flame,
  MessageCircle,
  Radio,
  X,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { formatMultiplier, round2 } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import { formatCompactGc } from '../core/progressionStore'
import { useStreamHypeStore, type StreamMessage } from '../core/streamHypeStore'
import { walletStore } from '../core/walletStore'

export interface StreamHypeOverlayProps {
  liveDrawerOpen?: boolean
}

function formatNetGc(net: number): string {
  const rounded = round2(net)
  const prefix = rounded > 0 ? '+' : rounded < 0 ? '-' : ''
  const abs = Math.abs(rounded)
  if (abs >= 10_000) {
    return `${prefix}${formatCompactGc(abs)}`
  }
  return `${prefix}${abs.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 1,
    maximumFractionDigits: 1,
  })} GC`
}

function hypeKindAccent(kind: StreamMessage['kind']): string {
  switch (kind) {
    case 'bigwin':
      return 'border-amber-400/35 bg-amber-500/10'
    case 'streak':
      return 'border-orange-400/35 bg-orange-500/10'
    case 'allin':
      return 'border-rose-400/35 bg-rose-500/10'
    case 'cashout':
      return 'border-emerald-400/25 bg-emerald-500/8'
    default:
      return 'border-white/8 bg-[#0b1017]/82'
  }
}

export function StreamHypeOverlay({ liveDrawerOpen = false }: StreamHypeOverlayProps) {
  const streamMode = useStreamHypeStore((s) => s.streamMode)
  const showCrowdChat = useStreamHypeStore((s) => s.showCrowdChat)
  const showSessionHud = useStreamHypeStore((s) => s.showSessionHud)
  const hudMinimized = useStreamHypeStore((s) => s.hudMinimized)
  const messages = useStreamHypeStore((s) => s.messages)
  const hypeLevel = useStreamHypeStore((s) => s.hypeLevel)
  const sessionStartBalance = useStreamHypeStore((s) => s.sessionStartBalance)
  const sessionPeakMult = useStreamHypeStore((s) => s.sessionPeakMult)
  const sessionStreak = useStreamHypeStore((s) => s.sessionStreak)
  const bestSessionHit = useStreamHypeStore((s) => s.bestSessionHit)
  const toggleCrowdChat = useStreamHypeStore((s) => s.toggleCrowdChat)
  const toggleHudMinimized = useStreamHypeStore((s) => s.toggleHudMinimized)
  const pinBestHitToVault = useStreamHypeStore((s) => s.pinBestHitToVault)

  const balance = walletStore((s) => s.balance)
  const reducedMotion = walletStore((s) => s.reducedMotion)

  const [justPinned, setJustPinned] = useState(false)
  const pinTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (pinTimerRef.current !== null) {
        window.clearTimeout(pinTimerRef.current)
      }
    }
  }, [])

  const sessionNet = useMemo(
    () => round2(balance - sessionStartBalance),
    [balance, sessionStartBalance],
  )

  const visibleMessages = useMemo(() => messages.slice(-4), [messages])

  if (!streamMode) return null

  const netToneClass =
    sessionNet > 0
      ? 'text-[#00e701]'
      : sessionNet < 0
        ? 'text-rose-400'
        : 'text-[var(--text-secondary)]'

  const handlePinBest = () => {
    const ok = pinBestHitToVault()
    if (!ok) return
    playSound('chip')
    setJustPinned(true)
    if (pinTimerRef.current !== null) window.clearTimeout(pinTimerRef.current)
    pinTimerRef.current = window.setTimeout(() => {
      setJustPinned(false)
      pinTimerRef.current = null
    }, 2000)
  }

  const handleToggleChat = () => {
    playSound('click')
    triggerHaptic('tap')
    toggleCrowdChat()
  }

  const handleToggleMinimize = () => {
    playSound('click')
    triggerHaptic('tap')
    toggleHudMinimized()
  }

  const rightOffsetClass = liveDrawerOpen
    ? 'right-2.5 md:right-4 lg:right-[356px]'
    : 'right-2.5 md:right-4'

  return (
    <>
      {/* Reactive Perimeter Ambience Tint when Hype Level >= 2 (honors reducedMotion) */}
      <AnimatePresence>
        {hypeLevel >= 2 && (
          <motion.div
            key={`hype-aura-${hypeLevel}`}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{
              opacity:
                hypeLevel >= 3
                  ? reducedMotion
                    ? 0.45
                    : [0.42, 0.72, 0.42]
                  : reducedMotion
                    ? 0.28
                    : [0.24, 0.44, 0.24],
            }}
            exit={{ opacity: 0 }}
            transition={
              reducedMotion
                ? { duration: 0.2 }
                : { duration: hypeLevel >= 3 ? 2.2 : 3.2, repeat: Infinity, ease: 'easeInOut' }
            }
            className="pointer-events-none fixed inset-0 z-20"
            style={{
              boxShadow:
                hypeLevel >= 3
                  ? 'inset 0 0 88px rgba(245, 196, 81, 0.26), inset 0 0 36px rgba(0, 231, 1, 0.22)'
                  : 'inset 0 0 64px rgba(0, 231, 1, 0.16), inset 0 0 28px rgba(245, 196, 81, 0.12)',
            }}
          />
        )}
      </AnimatePresence>

      {/* Top-Right Non-Blocking Broadcast HUD + Compact Reactive Crowd Chat Ticker (never overlaps Spin or mobile Bet Slip) */}
      <aside
        aria-label="Stream broadcast HUD"
        className={`pointer-events-none fixed top-[60px] z-30 hidden max-w-[calc(100vw-1.25rem)] flex-col-reverse items-end gap-2 transition-[right] duration-200 md:top-[64px] md:flex ${rightOffsetClass}`}
      >
        {/* Reactive Live Crowd Chat Ticker (compact fading feed, 1-click collapsible) */}
        <AnimatePresence>
          {showCrowdChat && !hudMinimized && (
            <motion.div
              key="stream-crowd-chat"
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
              transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
              className="pointer-events-auto w-[min(280px,calc(100vw-1.25rem))] overflow-hidden rounded-xl border border-white/10 bg-[#0d1117]/82 shadow-[0_14px_34px_rgba(0,0,0,0.52)] backdrop-blur-md"
            >
              <div className="flex items-center justify-between border-b border-white/8 px-2.5 py-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="relative flex h-2 w-2">
                    {!reducedMotion && (
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" />
                    )}
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[#00e701]" />
                  </span>
                  <span className="text-[10px] font-black tracking-[0.14em] text-[var(--text-primary)] uppercase">
                    Crowd Chat
                  </span>
                  {hypeLevel >= 2 && (
                    <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-black text-amber-300 uppercase">
                      <Flame className="h-2.5 w-2.5 fill-current" />
                      {hypeLevel >= 3 ? 'MAX' : 'HOT'}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleToggleChat}
                  aria-label="Hide crowd chat"
                  title="Hide crowd chat"
                  className="grid h-5 w-5 place-items-center rounded text-[var(--text-muted)] transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>

              <div className="space-y-1 p-2" aria-live="polite">
                {visibleMessages.map((msg, idx) => {
                  const isOldest = visibleMessages.length >= 4 && idx === 0
                  return (
                    <div
                      key={msg.id}
                      className={`rounded-lg border px-2 py-1 text-[11px] leading-snug transition-opacity ${hypeKindAccent(
                        msg.kind,
                      )} ${isOldest ? 'hidden opacity-65 sm:block' : 'opacity-100'}`}
                    >
                      <span
                        className="mr-1 font-black"
                        style={{ color: msg.userColor }}
                      >
                        @{msg.user}:
                      </span>
                      <span className="font-medium text-slate-100">{msg.text}</span>
                    </div>
                  )
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Collapsible STREAM HUD Pill */}
        {(showSessionHud || showCrowdChat) && (
          <div className="pointer-events-auto max-w-full">
            {hudMinimized ? (
              <button
                type="button"
                onClick={handleToggleMinimize}
                aria-label="Expand Stream HUD"
                title="Expand Stream Broadcast HUD"
                className="inline-flex h-8 min-w-[138px] items-center justify-between gap-1.5 rounded-full border border-emerald-400/40 bg-[#0d1117]/92 px-2.5 text-[11px] font-black text-[var(--text-primary)] shadow-[0_8px_24px_rgba(0,0,0,0.48)] backdrop-blur-md transition hover:border-emerald-400/75"
              >
                <span className="relative flex h-2 w-2 shrink-0">
                  {!reducedMotion && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" />
                  )}
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#00e701]" />
                </span>
                <span className="tracking-wider text-[10px] uppercase">LIVE</span>
                <span className={`font-mono text-[10px] tabular-nums ${netToneClass}`}>
                  {formatNetGc(sessionNet)}
                </span>
                <ChevronUp className="h-3 w-3 text-[var(--text-muted)]" />
              </button>
            ) : showSessionHud ? (
              <div
                className={`flex items-center gap-1.5 rounded-full border bg-[#0d1117]/92 px-2.5 py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.58)] backdrop-blur-md transition sm:gap-2 sm:px-3 ${
                  hypeLevel >= 3
                    ? 'border-amber-400/60 shadow-[0_0_24px_rgba(245,196,81,0.22)]'
                    : hypeLevel >= 2
                      ? 'border-emerald-400/50 shadow-[0_0_18px_rgba(0,231,1,0.18)]'
                      : 'border-[var(--border)]'
                }`}
              >
                {/* Live Broadcast Beacon */}
                <span className="inline-flex shrink-0 items-center gap-1 pr-0.5">
                  <span className="relative flex h-2 w-2">
                    {!reducedMotion && (
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
                    )}
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
                  </span>
                  <span className="hidden text-[10px] font-black tracking-widest text-rose-300 uppercase sm:inline">
                    HUD
                  </span>
                </span>

                {/* Live Session Net */}
                <div className="flex items-baseline gap-1 text-[11px] tabular-nums">
                  <span className="hidden text-[9px] font-bold tracking-wider text-[var(--text-muted)] uppercase sm:inline">
                    NET
                  </span>
                  <span className={`font-mono font-black ${netToneClass}`}>
                    {formatNetGc(sessionNet)}
                  </span>
                </div>

                <span className="h-3 w-px shrink-0 bg-white/12" aria-hidden="true" />

                {/* Session Peak Multiplier */}
                <div className="flex items-baseline gap-1 text-[11px] tabular-nums">
                  <span className="hidden text-[9px] font-bold tracking-wider text-[var(--text-muted)] uppercase sm:inline">
                    PEAK
                  </span>
                  <span className="font-mono font-black text-amber-300">
                    {sessionPeakMult > 0 ? formatMultiplier(sessionPeakMult) : '—'}
                  </span>
                </div>

                {/* Streak Counter */}
                <span className="hidden h-3 w-px shrink-0 bg-white/12 sm:inline-block" aria-hidden="true" />
                <div
                  className="hidden items-center gap-0.5 text-[11px] font-black tabular-nums sm:flex"
                  title="Current win streak"
                >
                  <Flame
                    className={`h-3 w-3 ${
                      sessionStreak >= 2 ? 'fill-orange-400 text-orange-400' : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span
                    className={
                      sessionStreak >= 2 ? 'text-orange-300' : 'text-[var(--text-secondary)]'
                    }
                  >
                    {sessionStreak}
                  </span>
                </div>

                <span className="h-3 w-px shrink-0 bg-white/12" aria-hidden="true" />

                {/* 1-Click Toggle Crowd Chat */}
                <button
                  type="button"
                  onClick={handleToggleChat}
                  aria-label={showCrowdChat ? 'Hide crowd chat' : 'Show crowd chat'}
                  aria-pressed={showCrowdChat}
                  title={showCrowdChat ? 'Hide Crowd Chat' : 'Show Crowd Chat'}
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-full transition ${
                    showCrowdChat
                      ? 'bg-[#00e701]/18 text-[#00e701]'
                      : 'text-[var(--text-muted)] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                </button>

                {/* 1-Click Pin Best Hit to Flex Vault */}
                <button
                  type="button"
                  onClick={handlePinBest}
                  disabled={!bestSessionHit}
                  aria-label={
                    bestSessionHit
                      ? `Pin best hit ${formatMultiplier(bestSessionHit.multiplier)} to Flex Vault`
                      : 'Play a winning round to pin your best hit'
                  }
                  title={
                    bestSessionHit
                      ? `Pin ${bestSessionHit.gameTitle} (${formatMultiplier(bestSessionHit.multiplier)}) to Flex Vault`
                      : 'Land a multiplier hit to pin to Flex Vault'
                  }
                  className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-1.5 text-[10px] font-black transition ${
                    justPinned
                      ? 'bg-emerald-500/25 text-emerald-300'
                      : bestSessionHit
                        ? 'bg-amber-400/15 text-amber-300 hover:bg-amber-400/28'
                        : 'cursor-not-allowed text-[var(--text-muted)]/45'
                  }`}
                >
                  {justPinned ? (
                    <Check className="h-3 w-3 stroke-[3]" />
                  ) : (
                    <BookmarkPlus className="h-3 w-3" />
                  )}
                  <span className="hidden md:inline">{justPinned ? 'Pinned' : 'Pin'}</span>
                </button>

                {/* Minimize HUD */}
                <button
                  type="button"
                  onClick={handleToggleMinimize}
                  aria-label="Minimize Stream HUD"
                  title="Minimize Stream HUD"
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[var(--text-muted)] transition hover:bg-white/10 hover:text-white"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              /* Session HUD disabled in settings, but Crowd Chat enabled -> compact chat toggle pill */
              <button
                type="button"
                onClick={handleToggleChat}
                aria-label={showCrowdChat ? 'Hide crowd chat' : 'Show crowd chat'}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/12 bg-[#0d1117]/90 px-2.5 text-[10px] font-black text-[var(--text-secondary)] shadow-lg backdrop-blur-md transition hover:text-white"
              >
                <Radio className="h-3 w-3 text-[#00e701]" />
                <span>Chat</span>
              </button>
            )}
          </div>
        )}
      </aside>
    </>
  )
}

export default StreamHypeOverlay
