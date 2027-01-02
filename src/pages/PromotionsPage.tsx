import { useMemo } from 'react'
import { Award, CalendarClock, Flame, Gift, Sparkles } from 'lucide-react'
import { playSound } from '../core/audio'
import { formatCredits } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import { useWalletStore } from '../core/walletStore'

const panel = 'rounded-2xl border border-white/10 bg-slate-950/70 p-5'

const challenges = [
  {
    id: 'edge',
    title: 'House Edge Explorer',
    description: 'Inspect three game paytables across the floor to compare peak return profiles.',
    reward: 75,
    icon: Flame,
  },
  {
    id: 'streak',
    title: 'Hot Floor Streak',
    description: 'Complete five settled rounds on any game and track your equity curve in Profile.',
    reward: 100,
    icon: Sparkles,
  },
  {
    id: 'ledger',
    title: 'Verified High Roller',
    description: 'Review your live Activity ledger and export a personal session snapshot.',
    reward: 50,
    icon: Award,
  },
]

export default function PromotionsPage() {
  const balance = useWalletStore((s) => s.balance)
  const history = useWalletStore((s) => s.history)
  const claim = useWalletStore((s) => s.claimPracticeCredits)

  const rounds = history.filter((entry) => entry.kind === 'stake').length
  const todayKey = new Date().toDateString()
  const voucherClaimed = history.some(
    (entry) =>
      entry.kind === 'practice-credit' &&
      entry.amount === 100 &&
      new Date(entry.createdAt).toDateString() === todayKey,
  )

  const milestones = useMemo(
    () => [
      { label: 'First Floor Spin', done: rounds >= 1 },
      { label: 'Five-Round Regular', done: rounds >= 5 },
      { label: 'Ten-Round High Roller', done: rounds >= 10 },
    ],
    [rounds],
  )

  const handleClaimVoucher = (amount: number) => {
    const ok = claim(amount)
    if (ok) {
      playSound('win')
      triggerHaptic('cashout')
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl space-y-7 overflow-x-clip px-4 py-8 text-slate-100 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.24em] text-amber-300">
            VIP Promotions &amp; Drops
          </p>
          <h1 className="mt-2 text-3xl font-semibold">Bonus Vouchers &amp; Drops</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">
            Claim instant Virtual GC Bonus Vouchers, daily refill drops, and floor milestone badges.
          </p>
        </div>
        <div className="rounded-xl border border-amber-300/20 bg-amber-300/10 px-4 py-3 text-right">
          <div className="text-xs text-amber-200">Available Balance</div>
          <div className="text-xl font-semibold tabular-nums">{formatCredits(balance)}</div>
        </div>
      </header>

      <section className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="space-y-4">
          {challenges.map(({ id, title, description, reward, icon: Icon }) => (
            <article className={panel} key={id}>
              <div className="flex gap-4">
                <div className="h-fit rounded-xl bg-amber-300/10 p-3">
                  <Icon className="h-5 w-5 text-amber-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">{title}</h2>
                  <p className="mt-1 text-sm text-slate-400">{description}</p>
                  <div className="mt-4 flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-amber-200 tabular-nums">
                      +{formatCredits(reward)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleClaimVoucher(reward)}
                      className="rounded-lg border border-amber-300/30 px-3 py-2 text-xs font-bold text-amber-100 transition hover:bg-amber-300/10"
                    >
                      Claim Bonus Voucher
                    </button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>

        <aside className={`${panel} h-fit`}>
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-cyan-300" />
            <h2 className="font-semibold">Daily GC Voucher</h2>
          </div>
          <p className="mt-3 text-sm text-slate-400">
            Top up your Virtual GC balance with a 1-tap daily Bonus Voucher drop.
          </p>
          <button
            type="button"
            disabled={voucherClaimed}
            onClick={() => handleClaimVoucher(100)}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-300 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Gift className="h-4 w-4" />
            {voucherClaimed ? 'Claimed Today' : 'Claim +100 GC Voucher'}
          </button>
          <p className="mt-3 text-xs text-slate-500">
            Instant Virtual GC credit drops directly to your active balance.
          </p>
        </aside>
      </section>

      <section className={panel}>
        <div className="mb-4 flex items-center gap-2">
          <Award className="h-5 w-5 text-fuchsia-300" />
          <h2 className="font-semibold">Milestone Badges</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {milestones.map((item) => (
            <div
              className={`rounded-xl border p-4 ${
                item.done
                  ? 'border-fuchsia-300/40 bg-fuchsia-300/10'
                  : 'border-white/10 bg-slate-900/50'
              }`}
              key={item.label}
            >
              <div className="text-sm font-medium">{item.label}</div>
              <div className="mt-2 text-xs text-slate-400">
                {item.done ? 'Unlocked' : 'Play more rounds to unlock'}
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}
