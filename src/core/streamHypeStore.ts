import { create } from 'zustand'
import { readStorage, writeStorage } from '../utils/storage.js'
import { catalogBySlug, getGame } from './catalog'
import { formatMultiplier, round2 } from './format'
import { triggerHaptic } from './haptics'
import { getOddsModeConfig, oddsModeStore } from './oddsModeStore'
import { walletStore } from './walletStore'
import type { GameSlug, LedgerEntry } from './types'

export const STREAM_HYPE_STORAGE_KEY = 'gampo_v2_stream_hype'

const MAX_STREAM_MESSAGES = 14

export type StreamEventKind = 'tease' | 'bigwin' | 'cashout' | 'allin' | 'streak' | 'spin'

export interface StreamMessage {
  id: string
  user: string
  userColor: string
  badge?: string
  text: string
  kind: StreamEventKind
  game?: string
  mult?: number
  amount?: number
  createdAt: number
}

export interface StreamEventInput {
  kind: StreamEventKind
  game?: string
  mult?: number
  amount?: number
  stake?: number
  streak?: number
}

export interface BestSessionHit {
  gameSlug: string
  gameTitle: string
  multiplier: number
  payoutGc: number
  stakeGc: number
  recordedAt: number
}

interface PersistedStreamPrefs {
  streamMode?: boolean
  showCrowdChat?: boolean
  showSessionHud?: boolean
}

interface ViewerPersona {
  handle: string
  color: string
  badge?: string
}

const STREAM_VIEWERS: readonly ViewerPersona[] = [
  { handle: 'Kuroha', color: '#34d399', badge: 'VIP' },
  { handle: 'Vega', color: '#f5c451', badge: 'OG' },
  { handle: 'Sable', color: '#38bdf8' },
  { handle: 'Nyx', color: '#f472b6', badge: 'MOD' },
  { handle: 'Orion', color: '#a78bfa' },
  { handle: 'Juno', color: '#fb923c', badge: 'VIP' },
  { handle: 'Kestrel', color: '#22d3ee' },
  { handle: 'Miko', color: '#fb7185' },
  { handle: 'Cipher', color: '#4ade80' },
  { handle: 'Nova', color: '#facc15', badge: 'OG' },
  { handle: 'Helios', color: '#60a5fa' },
  { handle: 'Vipera', color: '#c084fc' },
]

function loadInitialPrefs(): Required<PersistedStreamPrefs> {
  const stored = readStorage<PersistedStreamPrefs | null>(STREAM_HYPE_STORAGE_KEY, null)
  if (!stored || typeof stored !== 'object') {
    return {
      streamMode: true,
      showCrowdChat: false,
      showSessionHud: true,
    }
  }
  return {
    streamMode: typeof stored.streamMode === 'boolean' ? stored.streamMode : true,
    showCrowdChat: typeof stored.showCrowdChat === 'boolean' ? stored.showCrowdChat : false,
    showSessionHud: typeof stored.showSessionHud === 'boolean' ? stored.showSessionHud : true,
  }
}

function persistPrefs(prefs: Required<PersistedStreamPrefs>): void {
  writeStorage(STREAM_HYPE_STORAGE_KEY, prefs)
}

function deterministicHash(seed: number, salt = 0): number {
  let x = ((seed ^ 0x9e3779b9) + Math.imul(salt + 1, 0x85ebca6b)) >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0
  return (x ^ (x >>> 16)) >>> 0
}

let streamSeq = 1

function nextStreamId(prefix = 'sh'): string {
  streamSeq += 1
  return `${prefix}-${Date.now().toString(36)}-${streamSeq.toString(36)}`
}

function resolveGameLabel(game?: string): string {
  if (!game) return 'Studio'
  const entry = catalogBySlug[game]
  if (entry) return entry.title
  return game
    .split('-')
    .map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : ''))
    .join(' ')
}

function formatCompactAmount(amount?: number): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return ''
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)}M GC`
  if (amount >= 10_000) return `${(amount / 1_000).toFixed(1)}K GC`
  return `${Math.round(amount).toLocaleString('en-US')} GC`
}

function buildReactionLine(
  input: StreamEventInput,
  seed: number,
  oddsLabel: string,
): { text: string; viewer: ViewerPersona } {
  const viewer = STREAM_VIEWERS[deterministicHash(seed, 3) % STREAM_VIEWERS.length]
  const gameTitle = resolveGameLabel(input.game)
  const multStr =
    typeof input.mult === 'number' && Number.isFinite(input.mult) && input.mult > 0
      ? formatMultiplier(input.mult)
      : ''
  const amtStr = formatCompactAmount(input.amount)
  const pick = deterministicHash(seed, 7)

  if (input.kind === 'bigwin') {
    const templates = [
      `WWWWW ${multStr || 'MEGA'} HIT!! 🔥`,
      `OHHH STAY HOT!! ${multStr} on ${gameTitle}! ⚡`,
      `PIN THAT TO FLEX VAULT! ${amtStr ? `+${amtStr}` : multStr} 🏆`,
      `${oddsLabel.toUpperCase()} MODE DIFF!! ${multStr} 🚀`,
      `CLIP IT!! ${gameTitle} JUST WENT NUCLEAR ${multStr} 🔥`,
      `CHAT GOING INSANE FOR THAT ${multStr} SCORE!! ✨`,
    ]
    return { viewer, text: templates[pick % templates.length] }
  }

  if (input.kind === 'streak') {
    const count = Math.max(2, Math.floor(input.streak ?? 3))
    const templates = [
      `${count}× WIN STREAK?! CHAT GOING WILD 🔥`,
      `OHHH STAY HOT!! ${count} IN A ROW ON ${gameTitle.toUpperCase()}! ⚡`,
      `HEATER ALERT!! ${count}× STREAK UNSTOPPABLE 🎯`,
      `${oddsLabel.toUpperCase()} MODE DIFF — ${count} STRAIGHT HITS! 💎`,
    ]
    return { viewer, text: templates[pick % templates.length] }
  }

  if (input.kind === 'allin') {
    const templates = [
      `MAX SEND!! ${amtStr || 'FULL STACK'} ON ${gameTitle.toUpperCase()} 😱`,
      `NO FEAR!! SENDING IT ON ${gameTitle} 🚀`,
      `EVERYBODY WATCH THIS ROUND!! 🔥`,
      `ICE IN THE VEINS!! FULL GC COMMIT ⚡`,
    ]
    return { viewer, text: templates[pick % templates.length] }
  }

  if (input.kind === 'cashout') {
    const templates = [
      `CLEAN EXIT ${multStr}${amtStr ? ` (+${amtStr})` : ''}! 👏`,
      `CLUTCH TIMING ON ${gameTitle} ${multStr} 💚`,
      `SECURED THE BAG!! ${multStr || amtStr} ✨`,
      `DISCIPLINED LOCK-IN!! ${multStr} 🎯`,
      `NICE HIT! ${oddsLabel.toUpperCase()} MODE PAYING ${multStr} 🔥`,
    ]
    return { viewer, text: templates[pick % templates.length] }
  }

  if (input.kind === 'tease') {
    const templates = [
      `SO CLOSE ON ${gameTitle.toUpperCase()}!! NEXT ONE SENDS 👀`,
      `OHHH THAT TEASE!! RUN IT RIGHT BACK 🔥`,
      `ONE TICK AWAY!! STAY LOCKED IN ⚡`,
      `WARMING UP THE ENGINE ON ${gameTitle} 🎯`,
    ]
    return { viewer, text: templates[pick % templates.length] }
  }

  const spinTemplates = [
    `LOCKED IN ON ${gameTitle} — LET'S SEE A MULTIPLIER! ✨`,
    `STUDIO LIVE ON ${gameTitle.toUpperCase()} 🎬`,
    `GOOD VIBES IN THE LAB — DROP A BIG ONE! 🔥`,
    `${oddsLabel.toUpperCase()} ODDS ARMED · SPINNING ${gameTitle} ⚡`,
  ]
  return { viewer, text: spinTemplates[pick % spinTemplates.length] }
}

function createInitialMessages(): StreamMessage[] {
  const now = Date.now()
  return [
    {
      id: 'sh-boot-1',
      user: 'Kuroha',
      userColor: '#34d399',
      badge: 'VIP',
      text: 'Broadcast studio live — virtual GC practice feed armed! 🔥',
      kind: 'spin',
      createdAt: now - 4000,
    },
    {
      id: 'sh-boot-2',
      user: 'Vega',
      userColor: '#f5c451',
      badge: 'OG',
      text: 'Hit a big multiplier to light up the crowd & pin to Flex Vault! ⚡',
      kind: 'cashout',
      createdAt: now - 1500,
    },
  ]
}

export interface StreamHypeState {
  streamMode: boolean
  showCrowdChat: boolean
  showSessionHud: boolean
  hudMinimized: boolean
  messages: StreamMessage[]
  hypeLevel: 0 | 1 | 2 | 3
  sessionStartBalance: number
  sessionPeakMult: number
  sessionWagered: number
  sessionStreak: number
  bestSessionHit: BestSessionHit | null
  lastEventAt: number
  setStreamMode: (enabled: boolean) => void
  toggleStreamMode: () => void
  setShowCrowdChat: (show: boolean) => void
  toggleCrowdChat: () => void
  setShowSessionHud: (show: boolean) => void
  toggleSessionHud: () => void
  setHudMinimized: (minimized: boolean) => void
  toggleHudMinimized: () => void
  pushEvent: (input: StreamEventInput) => void
  resetSession: () => void
  pinBestHitToVault: () => boolean
}

const initialPrefs = loadInitialPrefs()

export const streamHypeStore = create<StreamHypeState>((set, get) => ({
  streamMode: initialPrefs.streamMode,
  showCrowdChat: initialPrefs.showCrowdChat,
  showSessionHud: initialPrefs.showSessionHud,
  hudMinimized: true,
  messages: createInitialMessages(),
  hypeLevel: 0,
  sessionStartBalance: walletStore.getState().balance,
  sessionPeakMult: 0,
  sessionWagered: 0,
  sessionStreak: 0,
  bestSessionHit: null,
  lastEventAt: Date.now(),

  setStreamMode(enabled) {
    const next = Boolean(enabled)
    const state = get()
    set({ streamMode: next })
    persistPrefs({
      streamMode: next,
      showCrowdChat: state.showCrowdChat,
      showSessionHud: state.showSessionHud,
    })
  },

  toggleStreamMode() {
    const state = get()
    const next = !state.streamMode
    set({ streamMode: next })
    persistPrefs({
      streamMode: next,
      showCrowdChat: state.showCrowdChat,
      showSessionHud: state.showSessionHud,
    })
  },

  setShowCrowdChat(show) {
    const next = Boolean(show)
    const state = get()
    set({ showCrowdChat: next })
    persistPrefs({
      streamMode: state.streamMode,
      showCrowdChat: next,
      showSessionHud: state.showSessionHud,
    })
  },

  toggleCrowdChat() {
    const state = get()
    const next = !state.showCrowdChat
    set({ showCrowdChat: next, hudMinimized: false })
    persistPrefs({
      streamMode: state.streamMode,
      showCrowdChat: next,
      showSessionHud: state.showSessionHud,
    })
  },

  setShowSessionHud(show) {
    const next = Boolean(show)
    const state = get()
    set({ showSessionHud: next })
    persistPrefs({
      streamMode: state.streamMode,
      showCrowdChat: state.showCrowdChat,
      showSessionHud: next,
    })
  },

  toggleSessionHud() {
    const state = get()
    const next = !state.showSessionHud
    set({ showSessionHud: next })
    persistPrefs({
      streamMode: state.streamMode,
      showCrowdChat: state.showCrowdChat,
      showSessionHud: next,
    })
  },

  setHudMinimized(minimized) {
    set({ hudMinimized: Boolean(minimized) })
  },

  toggleHudMinimized() {
    set((state) => ({ hudMinimized: !state.hudMinimized }))
  },

  pushEvent(input) {
    const now = Date.now()
    const oddsCfg = getOddsModeConfig(oddsModeStore.getState().mode)
    const seed =
      streamSeq * 31 +
      Math.round((input.mult ?? 1) * 100) +
      Math.round(input.amount ?? 0) +
      (input.game ? input.game.length * 17 : 0)

    const { viewer, text } = buildReactionLine(input, seed, oddsCfg.shortLabel)
    const msg: StreamMessage = {
      id: nextStreamId('msg'),
      user: viewer.handle,
      userColor: viewer.color,
      badge: viewer.badge,
      text,
      kind: input.kind,
      game: input.game,
      mult: input.mult,
      amount: input.amount,
      createdAt: now,
    }

    const nextMessages: StreamMessage[] = [msg]

    // On huge hits (>= 10×), add an instant second crowd follow-up reaction
    if (input.kind === 'bigwin' && typeof input.mult === 'number' && input.mult >= 10) {
      const follow = buildReactionLine(
        { ...input, kind: 'bigwin' },
        seed + 97,
        oddsCfg.shortLabel,
      )
      const secondViewer =
        follow.viewer.handle === viewer.handle
          ? STREAM_VIEWERS[(STREAM_VIEWERS.indexOf(viewer) + 2) % STREAM_VIEWERS.length]
          : follow.viewer
      nextMessages.push({
        id: nextStreamId('msg'),
        user: secondViewer.handle,
        userColor: secondViewer.color,
        badge: secondViewer.badge,
        text:
          input.mult >= 25
            ? 'PIN THAT TO FLEX VAULT RIGHT NOW!! 🏆🔥'
            : `${oddsCfg.shortLabel.toUpperCase()} MODE DIFF!! STAY HOT! 🔥`,
        kind: 'bigwin',
        game: input.game,
        mult: input.mult,
        amount: input.amount,
        createdAt: now + 1,
      })
    }

    set((state) => {
      const mult = typeof input.mult === 'number' && Number.isFinite(input.mult) ? input.mult : 0
      const streak = typeof input.streak === 'number' ? input.streak : state.sessionStreak

      let nextHype = state.hypeLevel
      if (input.kind === 'bigwin' && mult >= 20) nextHype = 3
      else if (input.kind === 'bigwin' || mult >= 8 || streak >= 4) {
        nextHype = Math.max(state.hypeLevel, 2) as 0 | 1 | 2 | 3
      } else if (input.kind === 'streak' || input.kind === 'allin' || mult >= 2.5) {
        nextHype = Math.max(state.hypeLevel, 1) as 0 | 1 | 2 | 3
      } else if (input.kind === 'tease' && state.hypeLevel > 0) {
        nextHype = Math.max(0, state.hypeLevel - 1) as 0 | 1 | 2 | 3
      }

      const nextPeak = mult > state.sessionPeakMult ? round2(mult) : state.sessionPeakMult
      let nextBest = state.bestSessionHit
      if (
        mult > 0 &&
        input.game &&
        (!nextBest || mult > nextBest.multiplier)
      ) {
        const entry = getGame(input.game)
        nextBest = {
          gameSlug: entry.slug,
          gameTitle: entry.title,
          multiplier: round2(mult),
          payoutGc: round2(input.amount ?? 0),
          stakeGc: round2(input.stake ?? (mult > 0 && input.amount ? input.amount / mult : 0)),
          recordedAt: now,
        }
      }

      const merged = [...state.messages, ...nextMessages].slice(-MAX_STREAM_MESSAGES)
      return {
        messages: merged,
        hypeLevel: nextHype,
        sessionPeakMult: nextPeak,
        bestSessionHit: nextBest,
        lastEventAt: now,
      }
    })
  },

  resetSession() {
    const balance = walletStore.getState().balance
    set({
      sessionStartBalance: balance,
      sessionPeakMult: 0,
      sessionWagered: 0,
      sessionStreak: 0,
      bestSessionHit: null,
      hypeLevel: 0,
      messages: createInitialMessages(),
      lastEventAt: Date.now(),
    })
  },

  pinBestHitToVault() {
    const state = get()
    const best = state.bestSessionHit
    if (!best) return false

    const saved = walletStore.getState().saveHitToFlexVault({
      game: best.gameSlug as GameSlug,
      gameTitle: best.gameTitle,
      multiplier: best.multiplier,
      payoutGc: best.payoutGc,
      stakeGc: best.stakeGc,
      hitContext: 'Stream Session Peak',
      hitSubdetail: `${formatMultiplier(best.multiplier)} highlight pinned from Stream HUD`,
    })

    if (!saved) return false

    triggerHaptic('cashout')
    walletStore.getState().pushToast({
      id: nextStreamId('pin'),
      title: 'Pinned to Flex Vault',
      message: `${best.gameTitle} · ${formatMultiplier(best.multiplier)} saved to Activity Vault.`,
      tone: 'success',
      durationMs: 2800,
    })

    const pinMsg: StreamMessage = {
      id: nextStreamId('msg'),
      user: 'Sable',
      userColor: '#38bdf8',
      text: `LOCKED ${formatMultiplier(best.multiplier)} ON ${best.gameTitle.toUpperCase()} INTO FLEX VAULT! 🏆`,
      kind: 'bigwin',
      game: best.gameSlug,
      mult: best.multiplier,
      amount: best.payoutGc,
      createdAt: Date.now(),
    }

    set((prev) => ({
      messages: [...prev.messages, pinMsg].slice(-MAX_STREAM_MESSAGES),
      lastEventAt: Date.now(),
    }))
    return true
  },
}))

export const useStreamHypeStore = streamHypeStore

export function pushStreamEvent(input: StreamEventInput): void {
  streamHypeStore.getState().pushEvent(input)
}

// ---------------------------------------------------------------------------
// Automatic Wallet Ledger Subscription (Lights up Stream HUD for EVERY game)
// ---------------------------------------------------------------------------

let lastProcessedLedgerId: string | null =
  walletStore.getState().history.at(-1)?.id ?? null
let lastStakeByGame = new Map<string, number>()
let spinCadenceCounter = 0

function processLedgerEntry(entry: LedgerEntry): void {
  const store = streamHypeStore.getState()

  if (entry.kind === 'reset') {
    lastStakeByGame.clear()
    streamHypeStore.setState({
      sessionStartBalance: entry.balanceAfter,
      sessionStreak: 0,
      hypeLevel: 0,
    })
    return
  }

  if (entry.kind === 'stake') {
    const stakeAbs = round2(Math.abs(entry.amount))
    if (!Number.isFinite(stakeAbs) || stakeAbs <= 0) return

    const game = entry.game ?? 'slots'
    lastStakeByGame.set(game, stakeAbs)
    spinCadenceCounter += 1

    const balanceBefore = round2(entry.balanceAfter + stakeAbs)
    const isAllIn =
      stakeAbs >= Math.max(50, balanceBefore * 0.65) &&
      entry.balanceAfter <= stakeAbs * 0.35

    streamHypeStore.setState((prev) => ({
      sessionWagered: round2(prev.sessionWagered + stakeAbs),
    }))

    if (isAllIn) {
      triggerHaptic('allIn')
      store.pushEvent({
        kind: 'allin',
        game,
        amount: stakeAbs,
        stake: stakeAbs,
      })
    } else if (spinCadenceCounter % 5 === 1 && Date.now() - store.lastEventAt > 8000) {
      store.pushEvent({
        kind: 'spin',
        game,
        stake: stakeAbs,
      })
    }
    return
  }

  if (entry.kind === 'return') {
    if (entry.meta?.rollback === true) return

    const game = entry.game ?? 'slots'
    const stake = lastStakeByGame.get(game) ?? 0
    const payout = round2(Math.max(0, entry.amount))
    const metaMult = Number(entry.meta?.multiplier)
    const mult =
      Number.isFinite(metaMult) && metaMult > 0
        ? round2(metaMult)
        : stake > 0 && payout > 0
          ? round2(payout / stake)
          : 0

    const isNetWin = payout > 0 && (stake <= 0 ? mult >= 1 : payout >= stake)

    if (isNetWin) {
      const nextStreak = streamHypeStore.getState().sessionStreak + 1
      const gameInfo = getGame(game)

      streamHypeStore.setState((prev) => {
        const nextPeak = mult > prev.sessionPeakMult ? mult : prev.sessionPeakMult
        const shouldUpdateBest =
          mult > 0 && (!prev.bestSessionHit || mult > prev.bestSessionHit.multiplier)
        const nextHype: 0 | 1 | 2 | 3 =
          mult >= 20 || nextStreak >= 6
            ? 3
            : mult >= 8 || nextStreak >= 4
              ? 2
              : mult >= 2.5 || nextStreak >= 2
                ? 1
                : prev.hypeLevel

        return {
          sessionStreak: nextStreak,
          sessionPeakMult: nextPeak,
          hypeLevel: nextHype,
          bestSessionHit: shouldUpdateBest
            ? {
                gameSlug: gameInfo.slug,
                gameTitle: gameInfo.title,
                multiplier: mult,
                payoutGc: payout,
                stakeGc: stake > 0 ? stake : mult > 0 ? round2(payout / mult) : 0,
                recordedAt: entry.createdAt,
              }
            : prev.bestSessionHit,
        }
      })

      if (mult >= 8) {
        store.pushEvent({
          kind: 'bigwin',
          game,
          mult,
          amount: payout,
          stake,
          streak: nextStreak,
        })
      } else if (nextStreak >= 3) {
        store.pushEvent({
          kind: 'streak',
          game,
          mult,
          amount: payout,
          stake,
          streak: nextStreak,
        })
      } else if (mult >= 1.5 || payout >= 50) {
        store.pushEvent({
          kind: 'cashout',
          game,
          mult,
          amount: payout,
          stake,
          streak: nextStreak,
        })
      }
    } else {
      const prevStreak = streamHypeStore.getState().sessionStreak
      streamHypeStore.setState((prev) => ({
        sessionStreak: 0,
        hypeLevel: Math.max(0, prev.hypeLevel - 1) as 0 | 1 | 2 | 3,
      }))
      if (prevStreak >= 2 || stake >= 100) {
        store.pushEvent({
          kind: 'tease',
          game,
          stake,
        })
      }
    }
  }
}

walletStore.subscribe((state) => {
  const history = state.history
  if (history.length === 0) {
    lastProcessedLedgerId = null
    return
  }

  const latestId = history[history.length - 1]?.id ?? null
  if (latestId === lastProcessedLedgerId) return

  let startIdx = 0
  if (lastProcessedLedgerId !== null) {
    const foundIdx = history.findIndex((entry) => entry.id === lastProcessedLedgerId)
    startIdx = foundIdx >= 0 ? foundIdx + 1 : Math.max(0, history.length - 1)
  } else {
    startIdx = Math.max(0, history.length - 1)
  }

  lastProcessedLedgerId = latestId

  for (let i = startIdx; i < history.length; i += 1) {
    processLedgerEntry(history[i])
  }
})
