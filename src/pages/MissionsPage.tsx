import { useMemo } from 'react'
import { CheckCircle2, Gift, Target, Trophy } from 'lucide-react'
import { formatCredits } from '../core/format'
import { useWalletStore } from '../core/walletStore'
import type { MissionDef } from '../core/types'

type MissionCard = MissionDef & { period: 'daily' | 'weekly' }
const missionBlueprint: MissionCard[] = [
  { id: 'daily-rounds', period: 'daily', title: 'First steps', description: 'Complete five practice rounds in any game.', target: 5, rewardCredits: 80, rewardXp: 25 },
  { id: 'daily-ledger', period: 'daily', title: 'Observe the ledger', description: 'Create three ledger entries while exploring outcomes.', target: 3, rewardCredits: 60, rewardXp: 20 },
  { id: 'weekly-wager', period: 'weekly', title: 'Steady practice', description: 'Review 250 GC of practice stakes this week.', target: 250, rewardCredits: 160, rewardXp: 70 },
]

export default function MissionsPage() {
  const history = useWalletStore((state) => state.history)
  const claimCredits = useWalletStore((state) => state.claimPracticeCredits)
  const missions = useMemo(() => {
    const rounds = history.filter((entry) => entry.kind === 'stake').length
    const ledger = history.length
    const wagered = history.filter((entry) => entry.kind === 'stake').reduce((sum, entry) => sum + Math.abs(entry.amount), 0)
    return missionBlueprint.map((mission) => ({
      ...mission,
      progress: mission.id === 'daily-rounds' ? rounds : mission.id === 'daily-ledger' ? ledger : wagered,
    }))
  }, [history])
  const claimedRewards = useMemo(() => history.filter((entry) => entry.kind === 'practice-credit').reduce((counts, entry) => counts.set(entry.amount, (counts.get(entry.amount) ?? 0) + 1), new Map<number, number>()), [history])
  const totalReward = missions.reduce((sum, mission) => sum + (mission.rewardCredits ?? 0), 0)

  return (
    <main className="mx-auto w-full max-w-6xl space-y-8 px-4 py-8 text-slate-100 sm:px-6 lg:px-8">
      <header className="rounded-3xl border border-amber-400/20 bg-gradient-to-br from-amber-400/15 via-slate-900 to-slate-950 p-6 shadow-2xl shadow-amber-950/20 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div><p className="mb-2 text-xs font-semibold uppercase tracking-[0.24em] text-amber-300">Practice path</p><h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Missions</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Build a learning streak with short, measurable goals. Every reward is virtual practice credit for the simulator.</p></div>
          <div className="rounded-2xl border border-amber-300/20 bg-slate-950/50 px-4 py-3 text-right"><p className="text-xs text-slate-400">Available mission rewards</p><p className="mt-1 text-xl font-semibold text-amber-200">{formatCredits(totalReward)}</p></div>
        </div>
      </header>
      <section className="space-y-6">
        {(['daily', 'weekly'] as const).map((period) => <div key={period}><div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold capitalize">{period} missions</h2><span className="text-xs uppercase tracking-wider text-slate-500">{period === 'daily' ? 'Refreshes each day' : 'Refreshes each week'}</span></div><div className="grid gap-4 md:grid-cols-2">{missions.filter((mission) => mission.period === period).map((mission) => {
          const progress = Math.min(mission.target, mission.progress ?? 0)
          const complete = progress >= mission.target
          const isClaimed = (claimedRewards.get(mission.rewardCredits ?? 0) ?? 0) > 0
          return <article key={mission.id} className="rounded-2xl border border-white/10 bg-slate-900/70 p-5 shadow-xl shadow-slate-950/30">
            <div className="flex items-start justify-between gap-4"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/15 text-amber-200"><Target size={20} /></div>{complete ? <CheckCircle2 className="text-emerald-300" size={20} /> : <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs text-slate-400">In progress</span>}</div>
            <h2 className="mt-5 text-lg font-semibold">{mission.title}</h2><p className="mt-2 min-h-12 text-sm leading-5 text-slate-400">{mission.description}</p>
            <div className="mt-5"><div className="mb-2 flex justify-between text-xs text-slate-400"><span>{Math.round(progress)} / {mission.target}</span><span>{Math.round((progress / mission.target) * 100)}%</span></div><div className="h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-amber-300 to-orange-500 transition-all" style={{ width: `${(progress / mission.target) * 100}%` }} /></div></div>
            <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4"><div><p className="text-xs text-slate-500">Reward</p><p className="font-medium text-amber-200">{formatCredits(mission.rewardCredits ?? 0)} <span className="text-xs text-slate-500">+{mission.rewardXp} XP</span></p></div><button type="button" disabled={!complete || isClaimed} onClick={() => { claimCredits(mission.rewardCredits ?? 0) }} className="inline-flex items-center gap-2 rounded-xl bg-amber-300 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-40"><Gift size={16} />{isClaimed ? 'Claimed' : 'Claim'}</button></div>
          </article>
        })}</div></div>)}
      </section>
      <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-slate-900/60 p-4 text-sm text-slate-300"><Trophy size={18} className="text-amber-300" /><span>Your progress is calculated from the local practice ledger and stays on this device.</span></div>
    </main>
  )
}
