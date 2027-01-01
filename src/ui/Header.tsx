import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  Command,
  Crown,
  Menu,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { GAME_CATALOG, getGame } from '../core/catalog'
import { formatCredits } from '../core/format'
import { STARTING_BALANCE, walletStore, type AppSkin } from '../core/walletStore'
import { audioEngine, playSound } from '../core/audio'
import type { LedgerEntry } from '../core/types'

export interface HeaderProps {
  onFairness?: () => void
  onToggleSidebar?: () => void
  sidebarOpen?: boolean
  onToggleChat?: () => void
  chatOpen?: boolean
  chatUnread?: number
  skin?: AppSkin
}

function GamPoEmblemSvg() {
  return (
    <svg
      viewBox="0 0 36 36"
      className="h-8 w-8 shrink-0"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="gampo-emblem-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--accent-primary)" />
          <stop offset="55%" stopColor="var(--accent-highlight)" />
          <stop offset="100%" stopColor="var(--accent-gold)" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="32" height="32" rx="9" fill="var(--bg-canvas)" stroke="url(#gampo-emblem-grad)" strokeWidth="2" />
      <path
        d="M18 7.5L26.5 16L18 28.5L9.5 16L18 7.5Z"
        fill="url(#gampo-emblem-grad)"
        fillOpacity="0.22"
        stroke="var(--accent-primary)"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <circle cx="18" cy="16.5" r="3" fill="var(--accent-primary)" />
    </svg>
  )
}

function GcCoinBadge({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  const cls = size === 'lg'
    ? 'h-7 w-7 text-[11px]'
    : 'h-5 w-5 text-[9px]'
  return (
    <span
      className={`inline-grid shrink-0 place-items-center rounded-full border border-[var(--accent-gold)]/70 bg-gradient-to-br from-[#ffce00] to-[#d49b27] font-black tracking-tight text-[#0f212e] shadow-sm ${cls}`}
      aria-hidden="true"
    >
      GC
    </span>
  )
}

function ledgerLabel(entry: LedgerEntry): string {
  if (entry.kind === 'stake') {
    return entry.game ? `${getGame(entry.game)?.title ?? entry.game} stake` : 'Practice stake'
  }
  if (entry.kind === 'return') {
    return entry.game ? `${getGame(entry.game)?.title ?? entry.game} return` : 'Practice return'
  }
  if (entry.kind === 'practice-credit') {
    return entry.meta?.milestoneId ? 'Milestone grant' : 'Practice grant'
  }
  if (entry.kind === 'reset') return 'Balance reset'
  return 'Adjustment'
}

export function Header({
  onFairness,
  onToggleSidebar,
  sidebarOpen,
  onToggleChat,
  chatOpen = false,
  chatUnread = 0,
  skin: skinProp,
}: HeaderProps = {}) {
  const navigate = useNavigate()
  const location = useLocation()

  const balance = walletStore((s) => s.balance)
  const vipRank = walletStore((s) => s.vipRank)
  const level = walletStore((s) => s.level)
  const soundMuted = walletStore((s) => s.soundMuted)
  const history = walletStore((s) => s.history)
  const storeSkin = walletStore((s) => s.skin)
  const setSkin = walletStore((s) => s.setSkin)
  const toggleSkin = walletStore((s) => s.toggleSkin)
  const claimPracticeCredits = walletStore((s) => s.claimPracticeCredits)
  const resetBalance = walletStore((s) => s.resetBalance)
  const setAudioPrefs = walletStore((s) => s.setAudioPrefs)

  const activeSkin = skinProp ?? storeSkin

  const [emblemFailed, setEmblemFailed] = useState(false)
  const prevBalanceRef = useRef(balance)
  const [flash, setFlash] = useState<'up' | 'down' | null>(null)

  const [walletOpen, setWalletOpen] = useState(false)
  const [customGrant, setCustomGrant] = useState('1000')
  const [walletNotice, setWalletNotice] = useState('')

  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const searchContainerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (balance !== prevBalanceRef.current) {
      const direction = balance > prevBalanceRef.current ? 'up' : 'down'
      setFlash(direction)
      prevBalanceRef.current = balance
      const timer = window.setTimeout(() => setFlash(null), 700)
      return () => window.clearTimeout(timer)
    }
  }, [balance])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
        window.setTimeout(() => searchInputRef.current?.focus(), 0)
      } else if (event.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false)
          setActiveIndex(0)
        } else if (walletOpen) {
          setWalletOpen(false)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [searchOpen, walletOpen])

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (
        searchContainerRef.current
        && !searchContainerRef.current.contains(event.target as Node)
      ) {
        setSearchOpen(false)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [])

  useEffect(() => {
    setSearchOpen(false)
    setActiveIndex(0)
  }, [location.pathname])

  const results = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return GAME_CATALOG.slice(0, 8)
    return GAME_CATALOG.filter((game) =>
      `${game.title} ${game.subtitle} ${game.category} ${game.engine} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(term),
    ).slice(0, 10)
  }, [query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  const toggleSound = () => {
    const nextMuted = !soundMuted
    setAudioPrefs({ soundMuted: nextMuted })
    audioEngine.setMuted(nextMuted)
    if (!nextMuted) playSound('click')
  }

  const handleSelectSkin = (next: AppSkin) => {
    if (next === activeSkin) return
    playSound('click')
    setSkin(next)
  }

  const handleToggleSkin = () => {
    playSound('click')
    toggleSkin()
  }

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!results.length) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSearchOpen(true)
      setActiveIndex((idx) => (idx + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((idx) => (idx - 1 + results.length) % results.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const selected = results[activeIndex]
      if (selected) {
        setQuery('')
        setSearchOpen(false)
        navigate(selected.route)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setSearchOpen(false)
    }
  }

  const handleQuickGrant = (amount: number) => {
    if (claimPracticeCredits(amount)) {
      playSound('chip')
      setWalletNotice(`Granted +${amount.toLocaleString('en-US')} GC practice credits.`)
    }
  }

  const handleCustomGrant = () => {
    const parsed = Math.floor(Number(customGrant))
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setWalletNotice('Enter a positive practice-credit amount.')
      return
    }
    const capped = Math.min(parsed, 1_000_000)
    if (claimPracticeCredits(capped)) {
      playSound('chip')
      setWalletNotice(`Granted +${capped.toLocaleString('en-US')} GC practice credits.`)
      setCustomGrant('1000')
    }
  }

  const handleReset = () => {
    resetBalance()
    playSound('click')
    setWalletNotice(`Practice balance reset to ${STARTING_BALANCE.toLocaleString('en-US')} GC.`)
  }

  const recentLedger = useMemo(() => [...history].reverse().slice(0, 10), [history])

  return (
    <>
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-panel)]/95 px-3 shadow-[0_4px_20px_rgba(0,0,0,0.32)] backdrop-blur-md sm:px-5">
        {/* Left: Sidebar toggle + GamPo Brand */}
        <div className="flex shrink-0 items-center gap-2">
          {onToggleSidebar && (
            <button
              type="button"
              onClick={() => {
                playSound('click')
                onToggleSidebar()
              }}
              aria-label="Toggle navigation sidebar"
              aria-expanded={sidebarOpen}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}
          <Link
            to="/"
            className="group flex shrink-0 items-center gap-2.5 rounded-lg py-1 pr-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            aria-label="GamPo Lobby"
          >
            {emblemFailed ? (
              <GamPoEmblemSvg />
            ) : (
              <img
                src="/assets/games/brand/gampo-emblem.png"
                alt="GamPo emblem"
                width={32}
                height={32}
                onError={() => setEmblemFailed(true)}
                className="h-8 w-8 rounded-lg object-contain"
              />
            )}
            <div className="flex items-center gap-2">
              <span className="text-lg font-extrabold tracking-tight text-[var(--text-primary)] transition group-hover:text-[var(--accent-primary)]">
                Gam<span className="text-[var(--accent-primary)]">Po</span>
              </span>
              <span
                className={`rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-[var(--text-secondary)] uppercase ${
                  chatOpen ? 'hidden 2xl:inline-block' : 'hidden sm:inline-block'
                }`}
              >
                Practice
              </span>
            </div>
          </Link>
        </div>

        {/* Center: Stake / Rainbet Practice Wallet Pill */}
        <div className="flex shrink-0 items-center">
          <div
            className={`inline-flex items-stretch overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] shadow-inner transition ${
              flash === 'up'
                ? 'balance-flash-up border-[var(--accent-primary)]'
                : flash === 'down'
                  ? 'balance-flash-down border-[var(--accent-danger)]'
                  : ''
            }`}
          >
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setWalletNotice('')
                setWalletOpen(true)
              }}
              aria-label={`Practice balance ${formatCredits(balance)}. Open practice credits modal.`}
              className="flex items-center gap-2 px-3 py-2 text-left transition hover:bg-[var(--bg-panel)]"
            >
              <span
                className={`tabular-nums text-sm font-bold tracking-tight transition-colors ${
                  flash === 'up'
                    ? 'text-[var(--accent-primary)]'
                    : flash === 'down'
                      ? 'text-[var(--accent-danger)]'
                      : 'text-[var(--text-primary)]'
                }`}
              >
                {balance.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
              <GcCoinBadge />
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                setWalletNotice('')
                setWalletOpen(true)
              }}
              aria-label="Grant practice credits"
              title="Practice Credits & Refill"
              className="flex items-center gap-1 bg-[var(--accent-secondary)] px-3 py-2 text-xs font-bold text-white transition hover:bg-[var(--accent-secondary-hover)] active:scale-[0.98]"
            >
              <Plus className="h-4 w-4 stroke-[2.6]" />
              <span className="hidden sm:inline">Credits</span>
            </button>
          </div>
        </div>

        {/* Right: Skin Switcher, Instant Game Search, Audio, ChatDock Toggle, VIP, Settings */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {/* Crisp 1-click Skin Switcher Pill (Stake / Rainbet) — responsive so it never collides with ChatDock */}
          <div
            role="group"
            aria-label="Theme skin switcher"
            className={`items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5 ${
              chatOpen ? 'hidden 2xl:inline-flex' : 'hidden md:inline-flex'
            }`}
          >
            <button
              type="button"
              onClick={() => handleSelectSkin('stake')}
              aria-pressed={activeSkin === 'stake'}
              title="Switch to Stake Slate skin"
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-bold transition ${
                activeSkin === 'stake'
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-[#00e701]" aria-hidden="true" />
              <span>Stake</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectSkin('rainbet')}
              aria-pressed={activeSkin === 'rainbet'}
              title="Switch to Rainbet Midnight skin"
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-bold transition ${
                activeSkin === 'rainbet'
                  ? 'bg-[#7c3aed]/25 text-[var(--text-primary)] ring-1 ring-[#7c3aed]/60'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-[#7c3aed]" aria-hidden="true" />
              <span>Rainbet</span>
            </button>
          </div>

          {/* Compact 1-click skin toggle pill when narrow or ChatDock is open */}
          <button
            type="button"
            onClick={handleToggleSkin}
            aria-label={`Switch theme skin (current: ${activeSkin === 'stake' ? 'Stake' : 'Rainbet'})`}
            title={`Skin: ${activeSkin === 'stake' ? 'Stake Slate' : 'Rainbet Midnight'} (click to toggle)`}
            className={`h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2 text-[11px] font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] ${
              chatOpen ? 'inline-flex 2xl:hidden' : 'inline-flex md:hidden'
            }`}
          >
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: activeSkin === 'stake' ? '#00e701' : '#7c3aed' }}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">
              {activeSkin === 'stake' ? 'Stake' : 'Rainbet'}
            </span>
          </button>

          {/* Instant game search */}
          <div ref={searchContainerRef} className="relative">
            <div
              className={`items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 transition focus-within:border-[var(--accent-secondary)] ${
                chatOpen ? 'hidden 2xl:flex' : 'hidden xl:flex'
              }`}
            >
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onFocus={() => setSearchOpen(true)}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setSearchOpen(true)
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search games…"
                aria-label="Search games"
                className="w-32 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] 2xl:w-44"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="inline-flex items-center gap-0.5 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                  <Command className="h-2.5 w-2.5" />K
                </kbd>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setSearchOpen((prev) => !prev)
                window.setTimeout(() => searchInputRef.current?.focus(), 0)
              }}
              aria-label="Search games"
              title="Search games (Ctrl+K)"
              className={`h-9 w-9 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] ${
                chatOpen ? 'grid 2xl:hidden' : 'grid xl:hidden'
              }`}
            >
              <Search className="h-4 w-4" />
            </button>

            {searchOpen && (
              <div
                role="listbox"
                aria-label="Game search results"
                className="absolute right-0 top-12 z-50 w-[min(360px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_18px_44px_rgba(0,0,0,0.55)]"
              >
                <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2.5 xl:hidden">
                  <Search className="h-4 w-4 text-[var(--text-muted)]" />
                  <input
                    autoFocus
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder={`Search all ${GAME_CATALOG.length} games…`}
                    className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                  />
                  <button
                    type="button"
                    onClick={() => setSearchOpen(false)}
                    aria-label="Close search"
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="max-h-80 overflow-y-auto p-1.5">
                  {results.length > 0 ? (
                    results.map((game, index) => (
                      <Link
                        key={game.slug}
                        to={game.route}
                        role="option"
                        aria-selected={index === activeIndex}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => {
                          setQuery('')
                          setSearchOpen(false)
                        }}
                        className={`flex items-center gap-3 rounded-lg px-2.5 py-2 transition ${
                          index === activeIndex
                            ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <img
                          src={game.cover}
                          alt=""
                          className="h-9 w-7 shrink-0 rounded bg-[var(--bg-canvas)] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-[var(--text-primary)]">{game.title}</p>
                          <p className="truncate text-[11px] text-[var(--text-muted)]">{game.subtitle}</p>
                        </div>
                        <span className="shrink-0 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-primary)] tabular-nums">
                          {game.rtpPct.toFixed(1)}%
                        </span>
                      </Link>
                    ))
                  ) : (
                    <p className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                      No games matching &ldquo;{query}&rdquo;
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Audio toggle */}
          <button
            type="button"
            onClick={toggleSound}
            aria-label={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
            title={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
            className={`grid h-9 w-9 place-items-center rounded-lg transition ${
              soundMuted
                ? 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          {/* ChatDock toggle */}
          {onToggleChat && (
            <button
              type="button"
              onClick={() => {
                playSound('click')
                onToggleChat()
              }}
              aria-label={chatOpen ? 'Close community dock' : 'Open community dock'}
              aria-pressed={chatOpen}
              title="Chat, Live Stats & Milestones"
              className={`relative grid h-9 w-9 place-items-center rounded-lg transition ${
                chatOpen
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--accent-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              {chatUnread > 0 && !chatOpen && (
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--accent-primary)] px-1 text-[9px] font-black text-[var(--accent-primary-ink)]">
                  {chatUnread > 9 ? '9+' : chatUnread}
                </span>
              )}
              {chatOpen && (
                <span className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)]" />
              )}
            </button>
          )}

          {/* VIP Rank Pill */}
          <Link
            to="/vip"
            title={`VIP Club · ${vipRank} Level ${level}`}
            className={`items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-bold capitalize text-[var(--text-primary)] transition hover:border-[var(--accent-gold)]/50 hover:bg-[var(--bg-surface-hover)] ${
              chatOpen ? 'hidden xl:inline-flex' : 'hidden lg:inline-flex'
            }`}
          >
            <Crown className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
            <span>{vipRank}</span>
            <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] tabular-nums">
              LV {level}
            </span>
          </Link>

          {/* Optional fairness button */}
          {onFairness && (
            <button
              type="button"
              onClick={onFairness}
              aria-label="Verify fairness"
              title="Verify Provable Fairness"
              className="hidden h-9 w-9 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent-primary)] sm:grid"
            >
              <ShieldCheck className="h-4 w-4" />
            </button>
          )}

          {/* Settings Link */}
          <Link
            to="/settings"
            aria-label="Settings"
            title="Settings"
            className={`grid h-9 w-9 place-items-center rounded-lg transition ${
              location.pathname.startsWith('/settings')
                ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings className="h-4 w-4" />
          </Link>
        </div>
      </header>

      {/* Practice Credits Modal */}
      {walletOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Practice Credits Wallet"
          onClick={(event) => {
            if (event.target === event.currentTarget) setWalletOpen(false)
          }}
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-panel)] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <GcCoinBadge size="lg" />
                <div>
                  <h2 className="text-base font-bold text-[var(--text-primary)]">Practice Credits</h2>
                  <p className="text-[11px] text-[var(--text-muted)]">Educational virtual balance manager</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWalletOpen(false)}
                aria-label="Close practice credits modal"
                className="grid h-8 w-8 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              {/* Current Balance Card */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Practice Balance
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-primary)]/10 px-2 py-0.5 text-[10px] font-bold text-[var(--accent-primary)]">
                    <Sparkles className="h-3 w-3" /> Virtual GC
                  </span>
                </div>
                <p className="mt-1.5 text-3xl font-extrabold text-[var(--text-primary)] tabular-nums">
                  {formatCredits(balance)}
                </p>
                <p className="mt-2 text-[11px] leading-4 text-[var(--text-muted)]">
                  Virtual practice credits only. No real money, accounts, or payouts.
                </p>
              </div>

              {/* Quick Refill Buttons */}
              <div>
                <p className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">Quick Refill</p>
                <div className="grid grid-cols-3 gap-2">
                  {[500, 2500, 10000].map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      onClick={() => handleQuickGrant(amount)}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent-primary)] tabular-nums"
                    >
                      +{amount.toLocaleString('en-US')} GC
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom Grant */}
              <div>
                <label htmlFor="custom-practice-grant" className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]">
                  Custom Grant Amount
                </label>
                <div className="flex gap-2">
                  <div className="flex flex-1 items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 focus-within:border-[var(--accent-secondary)]">
                    <input
                      id="custom-practice-grant"
                      type="number"
                      min={1}
                      max={1000000}
                      value={customGrant}
                      onChange={(event) => setCustomGrant(event.target.value)}
                      className="w-full bg-transparent py-2.5 text-sm font-bold text-[var(--text-primary)] outline-none tabular-nums"
                    />
                    <span className="text-xs font-bold text-[var(--accent-gold)]">GC</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCustomGrant}
                    className="stake-cta-primary rounded-lg px-4 py-2.5 text-xs font-extrabold whitespace-nowrap"
                  >
                    Grant Practice Credits
                  </button>
                </div>
              </div>

              {/* Reset Balance */}
              <button
                type="button"
                onClick={handleReset}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--accent-danger)]/60 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Balance to {STARTING_BALANCE.toLocaleString('en-US')} GC
              </button>

              {walletNotice && (
                <p className="rounded-lg border border-[var(--accent-primary)]/30 bg-[var(--accent-primary)]/10 px-3 py-2 text-xs font-medium text-[var(--accent-primary)]">
                  {walletNotice}
                </p>
              )}

              {/* Recent Practice Ledger */}
              <div className="border-t border-[var(--border)] pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Recent Practice Ledger
                  </h3>
                  <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                    {history.length} total
                  </span>
                </div>
                {recentLedger.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 py-5 text-center text-xs text-[var(--text-muted)]">
                    No practice rounds recorded yet.
                  </p>
                ) : (
                  <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                    {recentLedger.map((entry) => {
                      const positive = entry.amount >= 0
                      return (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between rounded-lg bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[var(--text-primary)]">
                              {ledgerLabel(entry)}
                            </p>
                            <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                              {new Date(entry.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 font-bold tabular-nums ${
                              positive ? 'text-[var(--accent-primary)]' : 'text-[var(--accent-danger)]'
                            }`}
                          >
                            {positive ? '+' : ''}
                            {formatCredits(entry.amount)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
