import { History } from 'lucide-react'
import { formatCredits, formatMultiplier } from '../core/format'
import type { BetResult } from '../core/types'

export function RecentStrip({ results = [] }: { results?: BetResult[] }) {
  return (
    <section className="rounded-2xl border border-[#2f4553] bg-[#1a2c38] p-3.5">
      <div className="mb-2.5 flex items-center gap-2 text-[11px] font-bold tracking-wider text-[#7f94a8] uppercase">
        <History className="h-3.5 w-3.5 text-[#1475e1]" />
        Recent Practice Rounds
      </div>
      {results.length > 0 ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {results.slice(0, 10).map((r) => (
            <div
              key={r.id}
              className={`min-w-[118px] shrink-0 rounded-xl border px-3 py-2 ${
                r.won
                  ? 'border-[#00e701]/40 bg-[#00e701]/10'
                  : 'border-[#2f4553] bg-[#0f212e]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] text-[#7f94a8]">
                <span className="tabular-nums">{formatMultiplier(r.multiplier)}</span>
                <span className={r.won ? 'font-bold text-[#00e701]' : 'text-[#7f94a8]'}>
                  {r.won ? 'WIN' : 'LOSS'}
                </span>
              </div>
              <p
                className={`mt-0.5 text-xs font-extrabold tabular-nums ${
                  r.won ? 'text-[#00e701]' : 'text-[#b1bad3]'
                }`}
              >
                {r.won ? `+${formatCredits(r.net)}` : formatCredits(r.net)}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-[#7f94a8]">Your recent practice rounds will appear here.</p>
      )}
    </section>
  )
}
